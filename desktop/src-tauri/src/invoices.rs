use serde::Deserialize;
use sqlx::{Connection, SqliteConnection};
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceInput {
    party_id: i64,
    date: String,
    challan_ids: Vec<i64>,
    rates: Vec<RateInput>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RateInput {
    challan_line_id: i64,
    rate_paise: i64,
}

type Header = (String, String, i64, String, bool);
type StoredLine = (i64, String, String, String, i64, String, String, String, String);

fn db_error(error: sqlx::Error) -> String {
    error.to_string()
}

#[cfg(test)]
fn contains_word(haystack: &str, needle: &str) -> bool {
    let haystack = haystack.as_bytes();
    let needle = needle.as_bytes();
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    let mut index = 0;
    while index + needle.len() <= haystack.len() {
        if haystack[index..index + needle.len()].eq_ignore_ascii_case(needle) {
            let before = index == 0 || !haystack[index - 1].is_ascii_alphanumeric();
            let after = index + needle.len();
            let after_ok = after == haystack.len() || !haystack[after].is_ascii_alphanumeric();
            if before && after_ok {
                return true;
            }
        }
        index += 1;
    }
    false
}

#[cfg(test)]
fn normalize_state(code: &str) -> &str {
    if code == "25" { "26" } else { code }
}

#[cfg(test)]
fn address_state(address: &str) -> Option<&'static str> {
    const STATES: &[(&str, &[&str])] = &[
        ("03", &["punjab"]),
        ("06", &["haryana"]),
        ("07", &["delhi"]),
        ("08", &["rajasthan"]),
        ("09", &["uttar pradesh", "u.p"]),
        ("10", &["bihar"]),
        ("19", &["west bengal", "bengal"]),
        ("23", &["madhya pradesh", "m.p"]),
        ("24", &["gujarat", "umbergaon", "vapi", "valsad"]),
        ("26", &["dadra", "daman", "silvassa", "diu"]),
        ("27", &["maharashtra", "mumbai", "taloja", "thane", "pune", "palghar"]),
        ("29", &["karnataka"]),
        ("32", &["kerala"]),
        ("33", &["tamil nadu"]),
        ("36", &["telangana"]),
        ("37", &["andhra"]),
    ];
    STATES.iter().find_map(|(code, words)| {
        words.iter().any(|word| contains_word(address, word)).then_some(*code)
    })
}

#[cfg(test)]
fn intra_state(gstin: &str, address: &str, shop_state: &str) -> bool {
    let gstin = gstin.trim();
    let destination = if gstin.len() >= 2 && gstin.as_bytes()[..2].iter().all(u8::is_ascii_digit) {
        Some(normalize_state(&gstin[..2]).to_owned())
    } else {
        address_state(address).map(|code| normalize_state(code).to_owned())
    };
    destination.is_none_or(|code| code == normalize_state(shop_state))
}

fn line_taxable(qty_milli: i64, rate_paise: i64) -> i64 {
    (qty_milli * rate_paise + 500) / 1000
}

fn tax_on(taxable_paise: i64, rate_bp: i64) -> i64 {
    (taxable_paise * rate_bp + 5_000) / 10_000
}

pub async fn create(db: &mut SqliteConnection, input: InvoiceInput) -> Result<i64, String> {
    if input.challan_ids.is_empty() || input.challan_ids.len() > 50 {
        return Err("Choose at least one returned challan for this bill.".into());
    }
    if input.challan_ids.len() != input.challan_ids.iter().collect::<HashSet<_>>().len() {
        return Err("Each challan can be added to the bill once.".into());
    }
    let mut rates = HashMap::new();
    for rate in &input.rates {
        if rate.rate_paise < 0 || rate.rate_paise > 1_000_000_000_000 {
            return Err("Enter a valid rate for every item.".into());
        }
        if rates.insert(rate.challan_line_id, rate.rate_paise).is_some() {
            return Err("Each item can have one rate.".into());
        }
    }

    let mut tx = db.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let db = &mut *tx;
    let valid_date: Option<String> = sqlx::query_scalar("SELECT date(?)")
        .bind(&input.date)
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
    if valid_date.as_deref() != Some(input.date.as_str()) {
        return Err("Enter a valid bill date.".into());
    }
    let shop: Option<(String, i64)> = sqlx::query_as(
        "SELECT coalesce(gst_state,'24'), coalesce(default_gst_rate_bp,1800) FROM shop_profile WHERE id=1",
    )
    .fetch_optional(&mut *db)
    .await
    .map_err(db_error)?;
    let Some((_shop_state, rate_bp)) = shop else {
        return Err("Set up the shop before creating a bill.".into());
    };
    if !(0..=10_000).contains(&rate_bp) {
        return Err("The shop GST rate is not valid.".into());
    }
    let party_exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM parties WHERE id=?)")
        .bind(input.party_id)
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
    if !party_exists {
        return Err("Choose a party for this bill.".into());
    }

    let mut lines = Vec::<StoredLine>::new();
    for challan_id in &input.challan_ids {
        let header: Option<Header> = sqlx::query_as(
            "SELECT direction, status, party_id, challan_no,
                    EXISTS(SELECT 1 FROM invoice_challans ic WHERE ic.challan_id=challans.id)
             FROM challans WHERE id=?",
        )
        .bind(challan_id)
        .fetch_optional(&mut *db)
        .await
        .map_err(db_error)?;
        let Some((direction, status, party_id, number, billed)) = header else {
            return Err("A selected challan no longer exists.".into());
        };
        if direction != "INWARD" || status != "RETURNED" || party_id != input.party_id {
            return Err(format!("Challan {number} is not a returned inward challan for this party."));
        }
        if billed {
            return Err(format!("Challan {number} is already on a bill."));
        }
        let rows: Vec<StoredLine> = sqlx::query_as(
            "SELECT id, description, coalesce(ident_no,''), coalesce(grade,''), qty_milli,
                    coalesce(hsn_sac,''), coalesce(category,''),
                    (SELECT challan_no FROM challans WHERE id=challan_lines.challan_id),
                    coalesce((SELECT gate_pass_no FROM challans WHERE id=challan_lines.challan_id),'')
             FROM challan_lines WHERE challan_id=? ORDER BY id",
        )
        .bind(challan_id)
        .fetch_all(&mut *db)
        .await
        .map_err(db_error)?;
        if rows.is_empty() {
            return Err(format!("Challan {number} has no items to bill."));
        }
        if rows.iter().any(|line| line.4 <= 0) {
            return Err(format!("Challan {number} has an item without a quantity."));
        }
        lines.extend(rows);
    }
    if lines.len() != rates.len() || lines.iter().any(|line| !rates.contains_key(&line.0)) {
        return Err("The bill items do not match the selected challans.".into());
    }

    let mut taxable = 0_i64;
    for line in &lines {
        let amount = line_taxable(line.4, rates[&line.0]);
        taxable = taxable.checked_add(amount).ok_or("The bill total is too large.")?;
    }
    if taxable <= 0 {
        return Err("Enter a rate so the bill has a taxable value.".into());
    }
    let tax = tax_on(taxable, rate_bp);
    let grand = taxable.checked_add(tax).ok_or("The bill total is too large.")?;

    let number: i64 = sqlx::query_scalar(
        "INSERT INTO counters(name,value)
         VALUES ('invoice', max(48, coalesce((SELECT max(CAST(invoice_no AS INTEGER)) FROM invoices),0))+1)
         ON CONFLICT(name) DO UPDATE SET value=max(counters.value+1, excluded.value)
         RETURNING value",
    )
    .fetch_one(&mut *db)
    .await
    .map_err(db_error)?;
    let inserted = sqlx::query(
        "INSERT INTO invoices(invoice_no,date,party_id,taxable_paise,gst_rate_bp,tax_paise,grand_paise,payment_status,payment_date)
         VALUES (?,?,?,?,?,?,?,'PENDING',NULL)",
    )
    .bind(number.to_string())
    .bind(&input.date)
    .bind(input.party_id)
    .bind(taxable)
    .bind(rate_bp)
    .bind(tax)
    .bind(grand)
    .execute(&mut *db)
    .await
    .map_err(|error| {
        let text = error.to_string();
        if text.contains("UNIQUE") {
            "That invoice number is already used.".into()
        } else {
            text
        }
    })?;
    let invoice_id = inserted.last_insert_rowid();
    for challan_id in &input.challan_ids {
        sqlx::query("INSERT INTO invoice_challans(invoice_id,challan_id) VALUES (?,?)")
            .bind(invoice_id)
            .bind(challan_id)
            .execute(&mut *db)
            .await
            .map_err(db_error)?;
    }
    for line in &lines {
        sqlx::query(
            "INSERT INTO invoice_lines(invoice_id,challan_line_id,description,hsn_sac,category,qty_milli,rate_paise,taxable_paise,ident_no,grade,gate_pass_no,challan_no)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(invoice_id)
        .bind(line.0)
        .bind(&line.1)
        .bind(&line.5)
        .bind(&line.6)
        .bind(line.4)
        .bind(rates[&line.0])
        .bind(line_taxable(line.4, rates[&line.0]))
        .bind(&line.2)
        .bind(&line.3)
        .bind(&line.8)
        .bind(&line.7)
        .execute(&mut *db)
        .await
        .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(invoice_id)
}

pub async fn delete(db: &mut SqliteConnection, id: i64) -> Result<(), String> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let db = &mut *tx;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM invoices WHERE id=?)")
        .bind(id)
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
    if !exists {
        return Err("This bill no longer exists.".into());
    }
    for table in ["invoice_payments", "invoice_lines", "invoice_challans"] {
        sqlx::query(&format!("DELETE FROM {table} WHERE invoice_id=?"))
            .bind(id)
            .execute(&mut *db)
            .await
            .map_err(db_error)?;
    }
    sqlx::query("DELETE FROM invoices WHERE id=?")
        .bind(id)
        .execute(&mut *db)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(())
}

pub async fn update_date(db: &mut SqliteConnection, id: i64, date: String) -> Result<(), String> {
    let valid_date: Option<String> = sqlx::query_scalar("SELECT date(?)")
        .bind(&date)
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
    if valid_date.as_deref() != Some(date.as_str()) {
        return Err("Enter a valid bill date.".into());
    }
    let changed = sqlx::query("UPDATE invoices SET date=? WHERE id=?")
        .bind(&date)
        .bind(id)
        .execute(&mut *db)
        .await
        .map_err(db_error)?;
    if changed.rows_affected() == 0 {
        return Err("This bill no longer exists.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::{Connection, Executor};

    async fn open() -> SqliteConnection {
        let mut db = SqliteConnection::connect(":memory:").await.unwrap();
        db.execute(include_str!("../migrations/001_init.sql")).await.unwrap();
        db.execute(include_str!("../migrations/002_workspace.sql")).await.unwrap();
        db.execute(
            "ALTER TABLE shop_profile ADD COLUMN gst_state TEXT NOT NULL DEFAULT '24';
             ALTER TABLE shop_profile ADD COLUMN default_gst_rate_bp INTEGER NOT NULL DEFAULT 1800;",
        )
        .await
        .unwrap();
        db.execute(
            "INSERT INTO parties(id,name,gst_no,address) VALUES
               (1,'Gujarat Works','24ABCDE1234F1Z5','Umbergaon, Gujarat'),
               (2,'Mumbai Works','27ABCDE1234F1Z5','Taloja, Maharashtra');
             INSERT INTO challans(id,challan_no,direction,date,gate_pass_no,doc_type,party_id,status) VALUES
               (1,'491','INWARD','2026-12-07','GP','RECEIVED FOR REPAIR',1,'RETURNED'),
               (2,'100','INWARD','2026-12-01','GP2','RECEIVED FOR REPAIR',1,'PARTIAL'),
               (3,'370','OUTWARD','2026-12-08','OUT','RETURNED AFTER REPAIR',1,'RETURNED');
             INSERT INTO challan_lines(id,challan_id,description,qty_milli,bal_qty_milli,rate_paise,hsn_sac) VALUES
               (20,1,'Test Drive Shaft',10000,0,13000,'998717'),
               (21,2,'Open Shaft',1000,1000,1000,'998717'),
               (22,3,'Returned Shaft',4000,0,13000,'998717');",
        )
        .await
        .unwrap();
        db
    }

    fn bill(challan: i64, line: i64, rate: i64) -> InvoiceInput {
        InvoiceInput {
            party_id: 1,
            date: "2026-12-11".into(),
            challan_ids: vec![challan],
            rates: vec![RateInput { challan_line_id: line, rate_paise: rate }],
        }
    }

    #[test]
    fn a_returned_challan_becomes_a_pending_bill_without_changing_its_quantity() {
        tauri::async_runtime::block_on(async {
            let mut db = open().await;
            assert!(intra_state("24ABCDE1234F1Z5", "Mumbai", "24"));
            assert!(!intra_state("27ABCDE1234F1Z5", "Umbergaon", "24"));
            assert!(intra_state("", "Plot 1, Umbergaon", "24"));
            assert_eq!(line_taxable(10_000, 13_000), 130_000);
            assert_eq!(tax_on(130_000, 1_800), 23_400);

            let id = create(&mut db, bill(1, 20, 13_000)).await.unwrap();
            let invoice: (String, i64, i64, i64, String) = sqlx::query_as(
                "SELECT invoice_no, taxable_paise, tax_paise, grand_paise, payment_status FROM invoices WHERE id=?",
            )
            .bind(id)
            .fetch_one(&mut db)
            .await
            .unwrap();
            assert_eq!(invoice, ("49".into(), 130_000, 23_400, 153_400, "PENDING".into()));
            let linked: i64 = sqlx::query_scalar("SELECT count(*) FROM invoice_challans WHERE invoice_id=? AND challan_id=1")
                .bind(id).fetch_one(&mut db).await.unwrap();
            assert_eq!(linked, 1);
            let line: (i64, i64, i64) = sqlx::query_as(
                "SELECT qty_milli, rate_paise, taxable_paise FROM invoice_lines WHERE invoice_id=?",
            )
            .bind(id).fetch_one(&mut db).await.unwrap();
            assert_eq!(line, (10_000, 13_000, 130_000));
            let challan: (String, i64) = sqlx::query_as(
                "SELECT c.status, l.bal_qty_milli FROM challans c JOIN challan_lines l ON l.challan_id=c.id WHERE c.id=1",
            )
            .fetch_one(&mut db).await.unwrap();
            assert_eq!(challan, ("RETURNED".into(), 0));
            let payments: i64 = sqlx::query_scalar("SELECT count(*) FROM invoice_payments").fetch_one(&mut db).await.unwrap();
            assert_eq!(payments, 0);

            assert!(create(&mut db, bill(1, 20, 13_000)).await.unwrap_err().contains("already on a bill"));
            assert!(create(&mut db, bill(2, 21, 1_000)).await.unwrap_err().contains("not a returned"));
            assert!(create(&mut db, bill(3, 22, 13_000)).await.unwrap_err().contains("not a returned"));
            db.execute(
                "INSERT INTO challans(id,challan_no,direction,date,doc_type,party_id,status) VALUES
                   (4,'492','INWARD','2026-12-07','RECEIVED FOR REPAIR',1,'RETURNED');
                 INSERT INTO challan_lines(id,challan_id,description,qty_milli,bal_qty_milli,rate_paise) VALUES
                   (23,4,'Unpriced Shaft',10000,0,0);",
            )
            .await
            .unwrap();
            assert!(create(&mut db, bill(4, 23, 0)).await.unwrap_err().contains("taxable"));

            db.execute("INSERT INTO invoices(invoice_no,date,party_id,taxable_paise,tax_paise,grand_paise) VALUES ('135','2026-12-01',2,1,0,1)")
                .await.unwrap();
            db.execute("UPDATE challans SET status='RETURNED' WHERE id=2; UPDATE challan_lines SET bal_qty_milli=0, qty_milli=1000 WHERE id=21")
                .await.unwrap();
            let mut mumbai = bill(2, 21, 1_000);
            mumbai.party_id = 1;
            let next = create(&mut db, mumbai).await.unwrap();
            let number: String = sqlx::query_scalar("SELECT invoice_no FROM invoices WHERE id=?").bind(next).fetch_one(&mut db).await.unwrap();
            assert_eq!(number, "136");
            let tax: i64 = sqlx::query_scalar("SELECT tax_paise FROM invoices WHERE id=?").bind(next).fetch_one(&mut db).await.unwrap();
            assert_eq!(tax, tax_on(1_000, 1_800));
        });
    }

    #[test]
    fn deleting_a_bill_removes_its_receipts_and_leaves_the_challan() {
        tauri::async_runtime::block_on(async {
            let mut db = open().await;
            let id = create(&mut db, bill(1, 20, 13_000)).await.unwrap();
            sqlx::query("INSERT INTO invoice_payments(invoice_id, amount_paise, paid_on) VALUES (?, 10000, '2026-12-11')")
                .bind(id).execute(&mut db).await.unwrap();
            let counter: i64 = sqlx::query_scalar("SELECT value FROM counters WHERE name='invoice'")
                .fetch_one(&mut db).await.unwrap();
            delete(&mut db, id).await.unwrap();
            for table in ["invoices", "invoice_lines", "invoice_challans", "invoice_payments"] {
                let count: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table}"))
                    .fetch_one(&mut db).await.unwrap();
                assert_eq!(count, 0, "{table}");
            }
            let challan: (String, i64) = sqlx::query_as(
                "SELECT c.status, l.bal_qty_milli FROM challans c JOIN challan_lines l ON l.challan_id=c.id WHERE c.id=1",
            )
            .fetch_one(&mut db).await.unwrap();
            assert_eq!(challan, ("RETURNED".into(), 0));
            let kept: i64 = sqlx::query_scalar("SELECT value FROM counters WHERE name='invoice'")
                .fetch_one(&mut db).await.unwrap();
            assert_eq!(kept, counter);
            let again = create(&mut db, bill(1, 20, 13_000)).await.unwrap();
            let number: String = sqlx::query_scalar("SELECT invoice_no FROM invoices WHERE id=?")
                .bind(again).fetch_one(&mut db).await.unwrap();
            assert_eq!(number, "50");
            assert!(delete(&mut db, 999).await.unwrap_err().contains("no longer exists"));
        });
    }

    #[test]
    fn changing_a_bill_date_leaves_its_number_lines_and_receipts() {
        tauri::async_runtime::block_on(async {
            let mut db = open().await;
            let id = create(&mut db, bill(1, 20, 13_000)).await.unwrap();
            sqlx::query("INSERT INTO invoice_payments(invoice_id, amount_paise, paid_on) VALUES (?, 10000, '2026-12-11')")
                .bind(id).execute(&mut db).await.unwrap();
            update_date(&mut db, id, "2026-11-02".into()).await.unwrap();
            let row: (String, String, i64, i64, String) = sqlx::query_as(
                "SELECT invoice_no, date, taxable_paise, grand_paise, payment_status FROM invoices WHERE id=?",
            )
            .bind(id).fetch_one(&mut db).await.unwrap();
            assert_eq!(row, ("49".into(), "2026-11-02".into(), 130_000, 153_400, "PENDING".into()));
            let lines: i64 = sqlx::query_scalar("SELECT count(*) FROM invoice_lines WHERE invoice_id=?").bind(id).fetch_one(&mut db).await.unwrap();
            let receipt: (i64, String) = sqlx::query_as("SELECT amount_paise, paid_on FROM invoice_payments WHERE invoice_id=?")
                .bind(id).fetch_one(&mut db).await.unwrap();
            assert_eq!(lines, 1);
            assert_eq!(receipt, (10_000, "2026-12-11".into()));
            assert!(update_date(&mut db, id, "2026-02-31".into()).await.unwrap_err().contains("valid bill date"));
            assert!(update_date(&mut db, 999, "2026-11-02".into()).await.unwrap_err().contains("no longer exists"));
            let kept: String = sqlx::query_scalar("SELECT date FROM invoices WHERE id=?").bind(id).fetch_one(&mut db).await.unwrap();
            assert_eq!(kept, "2026-11-02");
        });
    }
}
