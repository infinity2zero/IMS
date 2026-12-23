use serde::Deserialize;
use sqlx::{Connection, SqliteConnection};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayRecord {
    employee_id: i64,
    status: String,
    minutes: i64,
    notes: String,
}

fn db_error(error: sqlx::Error) -> String {
    error.to_string()
}

fn valid_date(date: &str) -> bool {
    if date.len() != 10 {
        return false;
    }
    let parts: Vec<&str> = date.split('-').collect();
    if parts.len() != 3 {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) = (
        parts[0].parse::<i32>(),
        parts[1].parse::<u32>(),
        parts[2].parse::<u32>(),
    ) else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    day >= 1 && day <= days
}

pub fn wage_paise(minutes: i64, hourly_rate_paise: i64) -> i64 {
    (minutes * hourly_rate_paise + 30) / 60
}

pub async fn save_day(
    db: &mut SqliteConnection,
    date: String,
    records: Vec<DayRecord>,
) -> Result<(), String> {
    if !valid_date(&date) {
        return Err("Enter a valid attendance date.".into());
    }
    if records.is_empty() {
        return Err("Add an active employee before saving attendance.".into());
    }
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let db = &mut *tx;
    for record in records {
        if !matches!(
            record.status.as_str(),
            "PRESENT" | "HALF_DAY" | "OVERTIME" | "ABSENT" | "LEAVE"
        ) {
            return Err("Choose a valid attendance status.".into());
        }
        let minutes = if record.status == "ABSENT" || record.status == "LEAVE" {
            0
        } else {
            record.minutes
        };
        if !(0..=1440).contains(&minutes) {
            return Err("Hours must be between 0 and 24.".into());
        }
        let rate: Option<i64> = sqlx::query_scalar(
            "SELECT hourly_rate_paise FROM employees WHERE id=? AND status='ACTIVE'",
        )
        .bind(record.employee_id)
        .fetch_optional(&mut *db)
        .await
        .map_err(db_error)?;
        let Some(rate) = rate else {
            return Err("Attendance can be saved only for an active employee.".into());
        };
        sqlx::query(
            "INSERT INTO attendance(employee_id, date, status, minutes, wage_paise, notes)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(employee_id, date) DO UPDATE SET
               status=excluded.status, minutes=excluded.minutes, wage_paise=excluded.wage_paise, notes=excluded.notes",
        )
        .bind(record.employee_id)
        .bind(&date)
        .bind(&record.status)
        .bind(minutes)
        .bind(wage_paise(minutes, rate))
        .bind(record.notes.trim())
        .execute(&mut *db)
        .await
        .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::Executor;

    #[test]
    fn a_saved_day_stores_the_wage_and_keeps_it_when_the_rate_changes() {
        tauri::async_runtime::block_on(async {
            let mut db = SqliteConnection::connect(":memory:").await.unwrap();
            db.execute(include_str!("../migrations/003_books.sql"))
                .await
                .unwrap();
            db.execute(
                "INSERT INTO employees(id, name, hourly_rate_paise, shift_minutes) VALUES (1, 'Ravi', 10000, 480)",
            )
            .await
            .unwrap();
            save_day(
                &mut db,
                "2026-12-21".into(),
                vec![DayRecord {
                    employee_id: 1,
                    status: "PRESENT".into(),
                    minutes: 480,
                    notes: "".into(),
                }],
            )
            .await
            .unwrap();
            let wage: i64 = sqlx::query_scalar("SELECT wage_paise FROM attendance WHERE employee_id=1")
                .fetch_one(&mut db)
                .await
                .unwrap();
            assert_eq!(wage, 80_000);
            db.execute("UPDATE employees SET hourly_rate_paise=20000 WHERE id=1")
                .await
                .unwrap();
            let kept: i64 = sqlx::query_scalar("SELECT wage_paise FROM attendance WHERE employee_id=1")
                .fetch_one(&mut db)
                .await
                .unwrap();
            assert_eq!(kept, 80_000);
            assert!(save_day(&mut db, "2026-02-31".into(), vec![]).await.is_err());
            db.execute(include_str!("../migrations/003_books.sql"))
                .await
                .unwrap();
            let kept_after_reapply: i64 =
                sqlx::query_scalar("SELECT wage_paise FROM attendance WHERE employee_id=1")
                    .fetch_one(&mut db)
                    .await
                    .unwrap();
            assert_eq!(kept_after_reapply, 80_000);
        });
    }
}
