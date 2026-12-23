use crate::{apply_migrations, connect_with};
use sha2::{Digest, Sha256};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut value = path.as_os_str().to_os_string();
    value.push(suffix);
    PathBuf::from(value)
}

fn sql_path(path: &Path) -> Result<String, String> {
    let text = path.to_str().ok_or("The backup path is not valid.")?;
    Ok(text.replace('\'', "''"))
}

fn same_file(left: &Path, right: &Path) -> bool {
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => left == right,
        _ => left == right,
    }
}

fn pin_hash(pin: &str) -> String {
    let digest = Sha256::digest(format!("vishwakarma:{pin}").as_bytes());
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

async fn open_readonly(path: &Path) -> Result<SqliteConnection, String> {
    SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(false)
            .read_only(true)
            .busy_timeout(Duration::from_secs(5))
            .foreign_keys(true),
    )
    .await
    .map_err(|error| error.to_string())
}

async fn table_count(db: &mut SqliteConnection, name: &str) -> Result<i64, String> {
    sqlx::query_scalar("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?")
        .bind(name)
        .fetch_one(db)
        .await
        .map_err(|error| error.to_string())
}

async fn validate_books(path: &Path) -> Result<(), String> {
    let mut db = open_readonly(path).await.map_err(|_| "That file is not a Vishwakarma backup.".to_string())?;
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&mut db)
        .await
        .map_err(|_| "That file is not a Vishwakarma backup.".to_string())?;
    if integrity != "ok" {
        return Err("That backup file is damaged.".into());
    }
    for table in ["parties", "challans", "invoices", "settings", "shop_profile"] {
        if table_count(&mut db, table).await? != 1 {
            return Err("That file is not a Vishwakarma backup.".into());
        }
    }
    Ok(())
}

async fn owner_pin_matches(live: &Path, owner_pin: &str) -> Result<(), String> {
    let pin = owner_pin.trim();
    if pin.len() < 4 {
        return Err("Enter the owner PIN.".into());
    }
    let mut db = connect_with(live, false).await?;
    let stored: Option<String> = sqlx::query_scalar("SELECT owner_pin_hash FROM settings WHERE id=1")
        .fetch_optional(&mut db)
        .await
        .map_err(|error| error.to_string())?;
    drop(db);
    match stored {
        Some(hash) if hash == pin_hash(pin) => Ok(()),
        Some(_) => Err("That owner PIN does not match.".into()),
        None => Err("Set the owner PIN before restoring a backup.".into()),
    }
}

fn clear_sidecars(path: &Path) {
    let _ = fs::remove_file(sidecar(path, "-wal"));
    let _ = fs::remove_file(sidecar(path, "-shm"));
}

pub async fn write_backup(live: &Path, dest: &Path) -> Result<(), String> {
    if same_file(dest, live) {
        return Err("Choose a different file from the live books.".into());
    }
    let staging = dest.with_extension("backup.tmp");
    if staging.exists() {
        fs::remove_file(&staging).map_err(|error| error.to_string())?;
    }
    let mut db = connect_with(live, false).await?;
    let vacuum = format!("VACUUM INTO '{}'", sql_path(&staging)?);
    if let Err(error) = sqlx::query(&vacuum).execute(&mut db).await {
        let _ = fs::remove_file(&staging);
        return Err(error.to_string());
    }
    drop(db);
    if let Err(error) = validate_books(&staging).await {
        let _ = fs::remove_file(&staging);
        return Err(error);
    }
    if dest.exists() {
        fs::remove_file(dest).map_err(|error| error.to_string())?;
    }
    fs::rename(&staging, dest).map_err(|error| error.to_string())?;
    Ok(())
}

async fn vacuum_into(source: &Path, dest: &Path) -> Result<(), String> {
    if dest.exists() {
        fs::remove_file(dest).map_err(|error| error.to_string())?;
    }
    let mut db = open_readonly(source).await?;
    let vacuum = format!("VACUUM INTO '{}'", sql_path(dest)?);
    sqlx::query(&vacuum)
        .execute(&mut db)
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub async fn restore_books(live: &Path, backup: &Path, owner_pin: &str) -> Result<PathBuf, String> {
    if same_file(backup, live) {
        return Err("Choose a backup file, not the live books.".into());
    }
    owner_pin_matches(live, owner_pin).await?;
    validate_books(backup).await?;

    let safety = live
        .parent()
        .ok_or("Missing database directory")?
        .join("vishwakarma-before-restore.db");
    write_backup(live, &safety).await?;

    let staging = live.with_extension("restore.tmp");
    if let Err(error) = vacuum_into(backup, &staging).await {
        let _ = fs::remove_file(&staging);
        return Err(error);
    }
    if let Err(error) = validate_books(&staging).await {
        let _ = fs::remove_file(&staging);
        return Err(error);
    }

    clear_sidecars(live);
    if live.exists() {
        fs::remove_file(live).map_err(|error| error.to_string())?;
    }
    if let Err(error) = fs::rename(&staging, live) {
        let _ = fs::copy(&safety, live);
        return Err(error.to_string());
    }
    clear_sidecars(live);

    let mut db = connect_with(live, false).await?;
    if let Err(error) = apply_migrations(&mut db).await {
        drop(db);
        let _ = fs::copy(&safety, live);
        return Err(error);
    }
    Ok(safety)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connect;

    async fn seed(path: &Path, party: &str, pin: &str) {
        let mut db = connect(path).await.unwrap();
        db.execute(include_str!("../migrations/001_init.sql"))
            .await
            .unwrap();
        sqlx::query("INSERT INTO parties(name) VALUES (?)")
            .bind(party)
            .execute(&mut db)
            .await
            .unwrap();
        sqlx::query("UPDATE settings SET owner_pin_hash=? WHERE id=1")
            .bind(pin_hash(pin))
            .execute(&mut db)
            .await
            .unwrap();
    }

    #[test]
    fn a_backup_copy_keeps_the_books_and_leaves_the_live_file() {
        tauri::async_runtime::block_on(async {
            let dir = std::env::temp_dir().join(format!("vishwakarma-backup-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            let live = dir.join("live.db");
            let dest = dir.join("Vishwakarma_2026-12-21.db");
            seed(&live, "Backup Party", "OWN1").await;
            write_backup(&live, &dest).await.unwrap();
            let mut copy = connect_with(&dest, false).await.unwrap();
            let name: String = sqlx::query_scalar("SELECT name FROM parties WHERE name='Backup Party'")
                .fetch_one(&mut copy)
                .await
                .unwrap();
            assert_eq!(name, "Backup Party");
            let mut live_db = connect_with(&live, false).await.unwrap();
            let kept: i64 = sqlx::query_scalar("SELECT count(*) FROM parties WHERE name='Backup Party'")
                .fetch_one(&mut live_db)
                .await
                .unwrap();
            assert_eq!(kept, 1);
            assert!(write_backup(&live, &live).await.unwrap_err().contains("different file"));
            let _ = fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn restore_replaces_the_live_books_and_keeps_a_safety_copy() {
        tauri::async_runtime::block_on(async {
            let dir = std::env::temp_dir().join(format!("vishwakarma-restore-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            let live = dir.join("vishwakarma.db");
            let backup = dir.join("Vishwakarma_2026-12-21.db");
            seed(&live, "Live Party", "OWN1").await;
            seed(&backup, "Backup Party", "OWN1").await;
            {
                let mut db = connect(&backup).await.unwrap();
                db.execute(include_str!("../migrations/003_books.sql"))
                    .await
                    .unwrap();
                sqlx::query("INSERT INTO expenses(date, category, amount_paise) VALUES ('2026-12-21', 'Freight', 25000)")
                    .execute(&mut db)
                    .await
                    .unwrap();
            }
            assert!(restore_books(&live, &backup, "NOPE").await.unwrap_err().contains("does not match"));
            let safety = restore_books(&live, &backup, "OWN1").await.unwrap();
            let mut restored = connect_with(&live, false).await.unwrap();
            let party: String = sqlx::query_scalar("SELECT name FROM parties WHERE name='Backup Party'")
                .fetch_one(&mut restored)
                .await
                .unwrap();
            assert_eq!(party, "Backup Party");
            let expenses: i64 = sqlx::query_scalar("SELECT count(*) FROM expenses")
                .fetch_one(&mut restored)
                .await
                .unwrap();
            assert_eq!(expenses, 1);
            let mut kept = connect_with(&safety, false).await.unwrap();
            let previous: String = sqlx::query_scalar("SELECT name FROM parties WHERE name='Live Party'")
                .fetch_one(&mut kept)
                .await
                .unwrap();
            assert_eq!(previous, "Live Party");
            assert!(restore_books(&live, &live, "OWN1").await.unwrap_err().contains("live books"));
            let junk = dir.join("notes.db");
            fs::write(&junk, b"not a database").unwrap();
            assert!(restore_books(&live, &junk, "OWN1").await.unwrap_err().contains("not a Vishwakarma backup"));
            let _ = fs::remove_dir_all(&dir);
        });
    }
}
