use serde::Deserialize;
use sqlx::{Connection, SqliteConnection};
use std::collections::{BTreeMap, HashSet};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChallanInput {
    id: Option<i64>,
    direction: String,
    party_id: i64,
    date: String,
    gate_pass: String,
    doc_type: String,
    po_no: String,
    reference_challan_id: Option<i64>,
    lines: Vec<Line>,
}

#[derive(Deserialize)]
struct Line {
    id: Option<i64>,
    description: String,
    #[serde(rename = "qtyMilli")]
    qty: i64,
    #[serde(rename = "ratePaise")]
    rate: i64,
    hsn_sac: String,
    category: String,
    grade: String,
    ident_no: String,
    item_id: Option<i64>,
    #[serde(rename = "refLineId")]
    reference: Option<i64>,
    #[serde(rename = "refGatePassNo", default)]
    ref_gate_pass: String,
}

type Header = (String, i64, Option<i64>, String);
type StoredLine = (i64, i64, i64, Option<i64>, Option<i64>);

fn db_error(error: sqlx::Error) -> String {
    error.to_string()
}

fn words(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

type CreditLine = (i64, String, String, String, i64);

fn credit_line(
    lines: &[CreditLine],
    description: &str,
    ident: &str,
    grade: &str,
    qty: i64,
) -> Result<i64, String> {
    let eligible: Vec<&CreditLine> = lines.iter().filter(|line| line.4 >= qty).collect();
    let description = words(description);
    let ident = words(ident);
    let grade = words(grade);
    let choose = |keep: &[i64]| -> Result<Option<i64>, String> {
        match keep.len() {
            0 => Ok(None),
            1 => Ok(Some(keep[0])),
            _ => Err(
                "This return matches more than one inward item, so its quantity cannot be put back safely."
                    .into(),
            ),
        }
    };
    let exact: Vec<i64> = eligible
        .iter()
        .filter(|line| {
            words(&line.1) == description
                && (ident.is_empty() || words(&line.2) == ident)
                && (grade.is_empty() || words(&line.3) == grade)
        })
        .map(|line| line.0)
        .collect();
    if let Some(id) = choose(&exact)? {
        return Ok(id);
    }
    let named: Vec<i64> = eligible
        .iter()
        .filter(|line| words(&line.1) == description)
        .map(|line| line.0)
        .collect();
    if let Some(id) = choose(&named)? {
        return Ok(id);
    }
    if eligible.len() == 1 {
        return Ok(eligible[0].0);
    }
    Err("This return is not linked to one inward item, so its quantity cannot be put back safely.".into())
}

async fn apply_return_delta(
    db: &mut SqliteConnection,
    reference: i64,
    delta: i64,
) -> Result<i64, String> {
    let changed: Option<i64> = sqlx::query_scalar(
        "UPDATE challan_lines AS i SET bal_qty_milli=min(qty_milli, max(0, qty_milli -
           (max(qty_milli-bal_qty_milli, coalesce((
             SELECT sum(o.qty_milli) FROM challan_lines o JOIN challans c ON c.id=o.challan_id
             WHERE c.direction='OUTWARD' AND o.ref_line_id=i.id
           ),0)-?1) + ?1)))
         WHERE id=?2 AND (?1<=0 OR bal_qty_milli>=?1)
           AND EXISTS(SELECT 1 FROM challans WHERE id=challan_id AND direction='INWARD')
         RETURNING challan_id",
    )
    .bind(delta)
    .bind(reference)
    .fetch_optional(&mut *db)
    .await
    .map_err(db_error)?;
    changed.ok_or_else(|| {
        if delta > 0 {
            "The return exceeds what is pending. Reopen the challan to refresh the quantities.".into()
        } else {
            "The inward item for this return could not be updated.".into()
        }
    })
}

async fn refresh_inward_status(db: &mut SqliteConnection, id: i64) -> Result<(), String> {
    sqlx::query(
        "UPDATE challans SET status=(
            SELECT CASE WHEN sum(bal_qty_milli)<=0 THEN 'RETURNED'
                        WHEN sum(bal_qty_milli)<sum(qty_milli) THEN 'PARTIAL' ELSE 'OPEN' END
            FROM challan_lines WHERE challan_id=?1
        ) WHERE id=?1 AND direction='INWARD'",
    )
    .bind(id)
    .execute(&mut *db)
    .await
    .map_err(db_error)?;
    Ok(())
}

pub async fn save(db: &mut SqliteConnection, input: ChallanInput) -> Result<i64, String> {
    let inward = input.direction == "INWARD";
    if !inward && input.direction != "OUTWARD" {
        return Err("Choose a challan direction.".into());
    }
    if input.lines.is_empty() || input.date.len() != 10 || input.doc_type.trim().is_empty() {
        return Err("Enter a date, document type, and at least one item.".into());
    }
    if input.lines.iter().any(|line| {
        line.qty <= 0
            || line.qty > 1_000_000_000_000
            || line.rate < 0
            || line.rate > 1_000_000_000_000
            || line.description.trim().is_empty()
    }) {
        return Err("Each line needs an item, a positive quantity, and a valid rate.".into());
    }

    let mut tx = db.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let db = &mut *tx;
    let valid_date: Option<String> = sqlx::query_scalar("SELECT date(?)")
        .bind(&input.date)
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
    if valid_date.as_deref() != Some(input.date.as_str()) {
        return Err("Enter a valid challan date.".into());
    }
    let mut old = BTreeMap::<i64, StoredLine>::new();
    let id = if let Some(id) = input.id {
        let header: Header = sqlx::query_as(
            "SELECT direction, party_id, reference_challan_id, doc_type FROM challans WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&mut *db)
        .await
        .map_err(db_error)?
        .ok_or("This challan no longer exists.")?;
        if header.0 != input.direction || header.2 != input.reference_challan_id {
            return Err("An existing challan’s direction and source cannot be changed.".into());
        }
        let rows: Vec<StoredLine> = sqlx::query_as(
            "SELECT id, qty_milli, bal_qty_milli, ref_line_id, item_id FROM challan_lines WHERE challan_id = ?",
        ).bind(id).fetch_all(&mut *db).await.map_err(db_error)?;
        old.extend(rows.into_iter().map(|line| (line.0, line)));
        if header.1 != input.party_id {
            let locked: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM invoice_challans WHERE challan_id = ?1)
                     OR EXISTS(SELECT 1 FROM challans WHERE reference_challan_id = ?1)
                     OR EXISTS(SELECT 1 FROM challan_lines o JOIN challan_lines i ON i.id = o.ref_line_id WHERE i.challan_id = ?1)
                     OR EXISTS(SELECT 1 FROM invoice_lines b JOIN challan_lines i ON i.id = b.challan_line_id WHERE i.challan_id = ?1)"
            ).bind(id).fetch_one(&mut *db).await.map_err(db_error)?;
            if locked || old.values().any(|line| line.3.is_some()) {
                return Err(
                    "The party cannot change once a challan has linked returns or bills.".into(),
                );
            }
        }
        sqlx::query("UPDATE challans SET party_id=?, date=?, gate_pass_no=?, doc_type=?, po_no=? WHERE id=?")
            .bind(input.party_id).bind(&input.date).bind(&input.gate_pass)
            .bind(input.doc_type.trim()).bind(&input.po_no).bind(id)
            .execute(&mut *db).await.map_err(db_error)?;
        id
    } else {
        let counter = if inward {
            "inward_challan"
        } else {
            "outward_challan"
        };
        let floor = if inward { 0 } else { 369 };
        let number: i64 = sqlx::query_scalar(
            "INSERT INTO counters(name,value)
             VALUES (?1, max(?2, coalesce((SELECT max(CAST(challan_no AS INTEGER)) FROM challans WHERE direction=?3),0))+1)
             ON CONFLICT(name) DO UPDATE SET value=max(counters.value+1, excluded.value) RETURNING value"
        ).bind(counter).bind(floor).bind(&input.direction).fetch_one(&mut *db).await.map_err(db_error)?;
        sqlx::query("INSERT INTO challans(challan_no,direction,date,gate_pass_no,department,doc_type,party_id,status,reference_challan_id,po_no,wo_no)
                     VALUES (?,?,?,?,'',?,?,'OPEN',?,?,'')")
            .bind(number.to_string()).bind(&input.direction).bind(&input.date).bind(&input.gate_pass)
            .bind(input.doc_type.trim()).bind(input.party_id).bind(input.reference_challan_id).bind(&input.po_no)
            .execute(&mut *db).await.map_err(db_error)?.last_insert_rowid()
    };

    if let Some(parent) = input.reference_challan_id {
        let source: Option<(String, i64)> =
            sqlx::query_as("SELECT direction, party_id FROM challans WHERE id = ?")
                .bind(parent)
                .fetch_optional(&mut *db)
                .await
                .map_err(db_error)?;
        // Historical headers may be inconsistent; exact line links below still govern inventory.
        if input.id.is_none() && (inward || source != Some(("INWARD".to_owned(), input.party_id))) {
            return Err("Select an inward challan for the same party.".into());
        }
    }

    let mut kept = HashSet::new();
    let mut deltas = BTreeMap::<i64, i64>::new();
    for (line_id, qty, pending, reference, _) in old.values() {
        if !inward && let Some(reference) = reference {
            *deltas.entry(*reference).or_default() -= qty;
        }
        if !input.lines.iter().any(|line| line.id == Some(*line_id)) {
            if (inward && qty > pending)
                || (!inward && input.reference_challan_id.is_some() && reference.is_none())
                || sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM challan_lines WHERE ref_line_id = ?1)
                         OR EXISTS(SELECT 1 FROM invoice_lines WHERE challan_line_id = ?1)",
                )
                .bind(line_id)
                .fetch_one(&mut *db)
                .await
                .map_err(db_error)?
            {
                return Err("A line with returns, a bill, or a legacy return without an exact item link cannot be removed.".into());
            }
            sqlx::query("DELETE FROM challan_lines WHERE id = ?")
                .bind(line_id)
                .execute(&mut *db)
                .await
                .map_err(db_error)?;
        }
    }

    for line in &input.lines {
        let previous = match line.id {
            Some(line_id) if kept.insert(line_id) => Some(
                old.get(&line_id)
                    .ok_or("An item line no longer belongs to this challan.")?,
            ),
            Some(_) => return Err("Duplicate item line.".into()),
            None => None,
        };
        let mut balance = 0;
        if inward {
            if line.reference != previous.and_then(|row| row.3) {
                return Err("An inward item cannot be linked as a return.".into());
            }
            if let Some(prev) = previous {
                balance = prev.2 + (line.qty - prev.1);
                if balance < 0 && line.qty != prev.1 {
                    return Err(format!(
                        "{} cannot be reduced below its returned quantity.",
                        line.description
                    ));
                }
                if prev.4 != line.item_id
                    && (prev.1 > prev.2
                        || sqlx::query_scalar::<_, bool>(
                            "SELECT EXISTS(SELECT 1 FROM challan_lines WHERE ref_line_id = ?1)
                         OR EXISTS(SELECT 1 FROM invoice_lines WHERE challan_line_id = ?1)",
                        )
                        .bind(prev.0)
                        .fetch_one(&mut *db)
                        .await
                        .map_err(db_error)?)
                {
                    return Err(
                        "The catalog item cannot change on a line that has returns or bills."
                            .into(),
                    );
                }
            } else {
                balance = line.qty;
            }
        } else {
            if previous.is_some_and(|row| row.3 != line.reference) {
                return Err("The source of an existing outward item cannot change.".into());
            }
            if let Some(reference) = line.reference {
                if previous.is_none() {
                    let valid: bool = sqlx::query_scalar(
                        "SELECT EXISTS(SELECT 1 FROM challan_lines l JOIN challans c ON c.id=l.challan_id
                                       WHERE l.id=? AND c.id=? AND c.direction='INWARD' AND c.party_id=?)"
                    ).bind(reference).bind(input.reference_challan_id).bind(input.party_id)
                        .fetch_one(&mut *db).await.map_err(db_error)?;
                    if !valid {
                        return Err("Select an item belonging to the source inward challan.".into());
                    }
                }
                *deltas.entry(reference).or_default() += line.qty;
            } else if input.reference_challan_id.is_some()
                && previous.is_none_or(|row| row.1 != line.qty)
            {
                return Err("This legacy line has no exact inward item link. Its quantity cannot be changed here.".into());
            }
        }
        let values = if line.id.is_some() {
            "UPDATE challan_lines SET item_id=?,description=?,ident_no=?,grade=?,qty_milli=?,bal_qty_milli=?,rate_paise=?,hsn_sac=?,category=?,ref_line_id=?,ref_gate_pass_no=? WHERE id=?"
        } else {
            "INSERT INTO challan_lines(item_id,description,ident_no,grade,qty_milli,bal_qty_milli,rate_paise,hsn_sac,category,ref_line_id,ref_gate_pass_no,challan_id)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
        };
        sqlx::query(values)
            .bind(line.item_id)
            .bind(line.description.trim())
            .bind(&line.ident_no)
            .bind(&line.grade)
            .bind(line.qty)
            .bind(balance)
            .bind(line.rate)
            .bind(&line.hsn_sac)
            .bind(&line.category)
            .bind(line.reference)
            .bind(&line.ref_gate_pass)
            .bind(line.id.unwrap_or(id))
            .execute(&mut *db)
            .await
            .map_err(db_error)?;
        if let Some(item) = line.item_id
            && previous.and_then(|row| row.4) != Some(item)
        {
            sqlx::query("UPDATE item_catalog SET usage_count=usage_count+1 WHERE id=?")
                .bind(item)
                .execute(&mut *db)
                .await
                .map_err(db_error)?;
        }
    }

    let mut affected = HashSet::new();
    if inward {
        affected.insert(id);
    }
    for (reference, delta) in deltas {
        if delta == 0 {
            continue;
        }
        affected.insert(apply_return_delta(db, reference, delta).await?);
    }
    for affected_id in affected {
        refresh_inward_status(db, affected_id).await?;
    }
    if !inward && input.id.is_none() && input.reference_challan_id.is_some() {
        sqlx::query("UPDATE challans SET status='RETURNED' WHERE id=?")
            .bind(id)
            .execute(&mut *db)
            .await
            .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(id)
}

async fn parent_for_return(
    db: &mut SqliteConnection,
    reference: Option<i64>,
    party_id: i64,
    gate_pass: &str,
) -> Result<Option<i64>, String> {
    if let Some(reference) = reference {
        let inward: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM challans WHERE id=? AND direction='INWARD')",
        )
        .bind(reference)
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
        return Ok(inward.then_some(reference));
    }
    let gate_pass = gate_pass.trim();
    if gate_pass.is_empty() {
        return Ok(None);
    }
    let ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM challans
         WHERE direction='INWARD' AND party_id=?1
           AND length(trim(coalesce(gate_pass_no,'')))>0
           AND lower(trim(gate_pass_no))=lower(trim(?2))",
    )
    .bind(party_id)
    .bind(gate_pass)
    .fetch_all(&mut *db)
    .await
    .map_err(db_error)?;
    match ids.len() {
        0 => Ok(None),
        1 => Ok(Some(ids[0])),
        _ => Err(
            "More than one inward challan shares this gate pass, so the return cannot be put back safely."
                .into(),
        ),
    }
}

pub async fn delete(db: &mut SqliteConnection, id: i64) -> Result<(), String> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let db = &mut *tx;
    let header: Option<(String, Option<i64>, i64, String)> = sqlx::query_as(
        "SELECT direction, reference_challan_id, party_id, coalesce(gate_pass_no,'') FROM challans WHERE id=?",
    )
    .bind(id)
    .fetch_optional(&mut *db)
    .await
    .map_err(db_error)?;
    let Some((direction, reference, party_id, gate_pass)) = header else {
        return Err("This challan no longer exists.".into());
    };
    let billed: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM invoice_challans WHERE challan_id=?1)
             OR EXISTS(SELECT 1 FROM invoice_lines b JOIN challan_lines l ON l.id=b.challan_line_id WHERE l.challan_id=?1)",
    )
    .bind(id)
    .fetch_one(&mut *db)
    .await
    .map_err(db_error)?;
    if billed {
        return Err("This challan is on a bill. Delete that bill before deleting the challan.".into());
    }
    if direction == "INWARD" {
        let linked: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM challans WHERE reference_challan_id=?1)
                 OR EXISTS(SELECT 1 FROM challan_lines o JOIN challan_lines i ON i.id=o.ref_line_id WHERE i.challan_id=?1)",
        )
        .bind(id)
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
        if linked {
            return Err("This inward challan still has outward returns. Delete those returns first.".into());
        }
    }
    let lines: Vec<(Option<i64>, i64, String, String, String, String)> = sqlx::query_as(
        "SELECT ref_line_id, qty_milli, description, coalesce(ident_no,''), coalesce(grade,''), coalesce(ref_gate_pass_no,'')
         FROM challan_lines WHERE challan_id=?",
    )
    .bind(id)
    .fetch_all(&mut *db)
    .await
    .map_err(db_error)?;
    sqlx::query("DELETE FROM challans WHERE id=?")
        .bind(id)
        .execute(&mut *db)
        .await
        .map_err(db_error)?;

    if direction == "OUTWARD" {
        let mut affected = HashSet::new();
        let mut linked = BTreeMap::<i64, i64>::new();
        for (line_ref, qty, _, _, _, _) in &lines {
            if let Some(line_ref) = line_ref {
                *linked.entry(*line_ref).or_default() += qty;
            }
        }
        for (line_ref, qty) in linked {
            affected.insert(apply_return_delta(db, line_ref, -qty).await?);
        }
        let mut credits = BTreeMap::<i64, Vec<CreditLine>>::new();
        for (line_ref, qty, description, ident, grade, line_gate) in &lines {
            if line_ref.is_some() {
                continue;
            }
            let gate = if line_gate.trim().is_empty() { gate_pass.as_str() } else { line_gate.as_str() };
            let Some(parent) = parent_for_return(db, reference, party_id, gate).await? else {
                continue;
            };
            if !credits.contains_key(&parent) {
                let rows: Vec<CreditLine> = sqlx::query_as(
                    "SELECT l.id, l.description, coalesce(l.ident_no,''), coalesce(l.grade,''),
                            l.qty_milli - l.bal_qty_milli - coalesce((
                              SELECT sum(o.qty_milli) FROM challan_lines o
                              JOIN challans c ON c.id=o.challan_id
                              WHERE c.direction='OUTWARD' AND o.ref_line_id=l.id
                            ), 0)
                     FROM challan_lines l WHERE l.challan_id=? ORDER BY l.id",
                )
                .bind(parent)
                .fetch_all(&mut *db)
                .await
                .map_err(db_error)?;
                credits.insert(parent, rows);
            }
            let Some(rows) = credits.get_mut(&parent) else {
                return Err("The inward items for this return could not be read.".into());
            };
            let line_id = credit_line(rows, description, ident, grade, *qty)?;
            apply_return_delta(db, line_id, -qty).await?;
            if let Some(row) = rows.iter_mut().find(|row| row.0 == line_id) {
                row.4 -= qty;
            }
            affected.insert(parent);
        }
        for affected_id in affected {
            refresh_inward_status(db, affected_id).await?;
        }
    }
    tx.commit().await.map_err(db_error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::Executor;

    fn sample() -> ChallanInput {
        serde_json::from_value(serde_json::json!({
            "direction":"INWARD", "partyId":1, "date":"2026-12-10", "gatePass":"TEST-GP",
            "docType":"RECEIVED FOR REPAIR", "poNo":"TEST-PO",
            "lines":[{"description":"Test Drive Shaft", "qtyMilli":10000,"ratePaise":480000,
                      "hsn_sac":"998717","category":"REPAIR","grade":"EN8","ident_no":"SHAFT-1","item_id":1}]
        })).unwrap()
    }

    async fn balance(db: &mut SqliteConnection, id: i64) -> (String, i64) {
        sqlx::query_as("SELECT c.status,l.bal_qty_milli FROM challans c JOIN challan_lines l ON l.challan_id=c.id WHERE c.id=?")
            .bind(id).fetch_one(db).await.unwrap()
    }

    #[test]
    fn sample_edit_return_and_rollback() {
        tauri::async_runtime::block_on(async {
            let mut db = SqliteConnection::connect(":memory:").await.unwrap();
            db.execute(include_str!("../migrations/001_init.sql"))
                .await
                .unwrap();
            db.execute(include_str!("../migrations/002_workspace.sql"))
                .await
                .unwrap();
            db.execute("INSERT INTO parties(id,name) VALUES(1,'Test Fabrication'); INSERT INTO item_catalog(id,name) VALUES(1,'Test Drive Shaft')")
                .await.unwrap();
            let id = save(&mut db, sample()).await.unwrap();
            assert_eq!(balance(&mut db, id).await, ("OPEN".into(), 10_000));
            let line: i64 = sqlx::query_scalar("SELECT id FROM challan_lines WHERE challan_id=?")
                .bind(id)
                .fetch_one(&mut db)
                .await
                .unwrap();

            let mut edit = sample();
            edit.id = Some(id);
            edit.lines[0].id = Some(line);
            edit.lines[0].qty = 12_000;
            edit.gate_pass = "TEST-GP-EDIT".into();
            assert_eq!(save(&mut db, edit).await.unwrap(), id);
            assert_eq!(balance(&mut db, id).await, ("OPEN".into(), 12_000));

            let outward = |qty, outward_id, line_id| {
                let mut input = sample();
                input.id = outward_id;
                input.direction = "OUTWARD".into();
                input.doc_type = "RETURNED AFTER REPAIR".into();
                input.reference_challan_id = Some(id);
                input.lines[0].id = line_id;
                input.lines[0].reference = Some(line);
                input.lines[0].qty = qty;
                input
            };
            let first = save(&mut db, outward(4_000, None, None)).await.unwrap();
            assert_eq!(balance(&mut db, id).await, ("PARTIAL".into(), 8_000));
            let second = save(&mut db, outward(8_000, None, None)).await.unwrap();
            assert_eq!(balance(&mut db, id).await, ("RETURNED".into(), 0));
            let first_line: i64 =
                sqlx::query_scalar("SELECT id FROM challan_lines WHERE challan_id=?")
                    .bind(first)
                    .fetch_one(&mut db)
                    .await
                    .unwrap();
            assert!(
                save(&mut db, outward(5_000, Some(first), Some(first_line)))
                    .await
                    .unwrap_err()
                    .contains("exceeds")
            );
            let quantity: i64 =
                sqlx::query_scalar("SELECT qty_milli FROM challan_lines WHERE id=?")
                    .bind(first_line)
                    .fetch_one(&mut db)
                    .await
                    .unwrap();
            assert_eq!(quantity, 4_000);
            assert_eq!(balance(&mut db, id).await, ("RETURNED".into(), 0));
            assert_eq!(
                save(&mut db, outward(2_000, Some(first), Some(first_line)))
                    .await
                    .unwrap(),
                first
            );
            assert_eq!(balance(&mut db, id).await, ("PARTIAL".into(), 2_000));
            save(&mut db, outward(4_000, Some(first), Some(first_line)))
                .await
                .unwrap();
            assert_eq!(balance(&mut db, id).await, ("RETURNED".into(), 0));
            assert!(save(&mut db, outward(1_000, None, None)).await.is_err());
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM challans")
                .fetch_one(&mut db)
                .await
                .unwrap();
            assert_eq!(count, 3);
            assert!(second > first);

            db.execute("UPDATE document_types SET name='Shop Receipt' WHERE direction='INWARD' AND name='RECEIVED FOR REPAIR'")
                .await.unwrap();
            let label: String = sqlx::query_scalar("SELECT doc_type FROM challans WHERE id=?")
                .bind(id)
                .fetch_one(&mut db)
                .await
                .unwrap();
            assert_eq!(label, "Shop Receipt");
            db.execute(include_str!("../migrations/002_workspace.sql"))
                .await
                .unwrap();
            let old_label: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM document_types WHERE name='RECEIVED FOR REPAIR'",
            )
            .fetch_one(&mut db)
            .await
            .unwrap();
            assert_eq!(old_label, 0);
        });
    }

    #[test]
    fn an_unlinked_return_needs_one_matching_inward_item() {
        let lines = vec![
            (1, "Shaft".into(), "A".into(), String::new(), 5_000),
            (2, "Shaft".into(), "B".into(), String::new(), 5_000),
        ];
        assert!(credit_line(&lines, "Shaft", "", "", 1_000).is_err());
        assert_eq!(credit_line(&lines, "Shaft", "A", "", 1_000).unwrap(), 1);
    }

    #[test]
    fn delete_restores_pending_quantity_and_keeps_billed_or_parent_challans() {
        tauri::async_runtime::block_on(async {
            let mut db = SqliteConnection::connect(":memory:").await.unwrap();
            db.execute(include_str!("../migrations/001_init.sql")).await.unwrap();
            db.execute(include_str!("../migrations/002_workspace.sql")).await.unwrap();
            db.execute("INSERT INTO parties(id,name) VALUES(1,'Test Fabrication'); INSERT INTO item_catalog(id,name) VALUES(1,'Test Drive Shaft')")
                .await.unwrap();
            let id = save(&mut db, sample()).await.unwrap();
            let line: i64 = sqlx::query_scalar("SELECT id FROM challan_lines WHERE challan_id=?")
                .bind(id).fetch_one(&mut db).await.unwrap();
            let mut outward = sample();
            outward.direction = "OUTWARD".into();
            outward.doc_type = "RETURNED AFTER REPAIR".into();
            outward.reference_challan_id = Some(id);
            outward.lines[0].reference = Some(line);
            outward.lines[0].qty = 4_000;
            let outward_id = save(&mut db, outward).await.unwrap();
            assert_eq!(balance(&mut db, id).await, ("PARTIAL".into(), 6_000));
            delete(&mut db, outward_id).await.unwrap();
            assert_eq!(balance(&mut db, id).await, ("OPEN".into(), 10_000));

            sqlx::query(
                "INSERT INTO challans(id,challan_no,direction,date,gate_pass_no,doc_type,party_id,status,reference_challan_id)
                 VALUES (50,'50','OUTWARD','2026-12-10','TEST-GP','RETURNED AFTER REPAIR',1,'RETURNED',?)",
            ).bind(id).execute(&mut db).await.unwrap();
            db.execute(
                "INSERT INTO challan_lines(challan_id,description,ident_no,grade,qty_milli,bal_qty_milli,rate_paise)
                 VALUES (50,'Test Drive Shaft','SHAFT-1','EN8',3000,0,480000)",
            ).await.unwrap();
            sqlx::query("UPDATE challan_lines SET bal_qty_milli=7000 WHERE challan_id=?")
                .bind(id).execute(&mut db).await.unwrap();
            sqlx::query("UPDATE challans SET status='PARTIAL' WHERE id=?").bind(id).execute(&mut db).await.unwrap();
            delete(&mut db, 50).await.unwrap();
            assert_eq!(balance(&mut db, id).await, ("OPEN".into(), 10_000));

            let mut billed = sample();
            billed.direction = "OUTWARD".into();
            billed.doc_type = "RETURNED AFTER REPAIR".into();
            billed.reference_challan_id = Some(id);
            billed.lines[0].reference = Some(line);
            billed.lines[0].qty = 4_000;
            let billed_id = save(&mut db, billed).await.unwrap();
            db.execute(
                "INSERT INTO invoices(id,invoice_no,date,party_id,taxable_paise,tax_paise,grand_paise)
                 VALUES (9,'9','2026-12-10',1,100,18,118)",
            ).await.unwrap();
            sqlx::query("INSERT INTO invoice_challans(invoice_id,challan_id) VALUES (9,?)")
                .bind(billed_id).execute(&mut db).await.unwrap();
            assert!(delete(&mut db, billed_id).await.unwrap_err().contains("bill"));
            assert!(delete(&mut db, id).await.unwrap_err().contains("returns"));
            assert_eq!(balance(&mut db, id).await, ("PARTIAL".into(), 6_000));
            sqlx::query("DELETE FROM invoice_challans WHERE challan_id=?").bind(billed_id).execute(&mut db).await.unwrap();
            delete(&mut db, billed_id).await.unwrap();
            assert_eq!(balance(&mut db, id).await, ("OPEN".into(), 10_000));
            delete(&mut db, id).await.unwrap();
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM challans").fetch_one(&mut db).await.unwrap();
            assert_eq!(count, 0);
        });
    }
}
