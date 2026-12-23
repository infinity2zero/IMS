mod backup;
mod books;
mod challans;
mod invoices;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use tauri_plugin_dialog::DialogExt;
use sqlx::{Connection, Executor, SqliteConnection, sqlite::SqliteConnectOptions};
use std::{fs, path::PathBuf, time::Duration};
use tauri::Manager;

fn database_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("vishwakarma.db"))
}

pub(crate) async fn connect(path: &std::path::Path) -> Result<SqliteConnection, String> {
    connect_with(path, true).await
}

pub(crate) async fn connect_with(path: &std::path::Path, create: bool) -> Result<SqliteConnection, String> {
    SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(create)
            .busy_timeout(Duration::from_secs(5))
            .foreign_keys(true),
    )
    .await
    .map_err(|e| e.to_string())
}

pub(crate) async fn apply_migrations(db: &mut SqliteConnection) -> Result<(), String> {
    let mut tx = db
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|e| e.to_string())?;
    (&mut *tx)
        .execute(include_str!("../migrations/001_init.sql"))
        .await
        .map_err(|e| e.to_string())?;
    for (table, column, definition) in [
        ("settings", "onboarded", "INTEGER NOT NULL DEFAULT 0"),
        ("shop_profile", "gst_state", "TEXT NOT NULL DEFAULT '24'"),
        (
            "shop_profile",
            "default_gst_rate_bp",
            "INTEGER NOT NULL DEFAULT 1800",
        ),
    ] {
        let exists: i64 = sqlx::query_scalar(&format!(
            "SELECT count(*) FROM pragma_table_info('{table}') WHERE name = ?"
        ))
        .bind(column)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        if exists == 0 {
            sqlx::query(&format!(
                "ALTER TABLE {table} ADD COLUMN {column} {definition}"
            ))
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
        }
    }
    (&mut *tx)
        .execute(include_str!("../migrations/002_workspace.sql"))
        .await
        .map_err(|e| e.to_string())?;
    (&mut *tx)
        .execute(include_str!("../migrations/003_books.sql"))
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn prepare_database(app: tauri::AppHandle) -> Result<String, String> {
    let path = database_path(&app)?;
    fs::create_dir_all(path.parent().ok_or("Missing database directory")?)
        .map_err(|e| e.to_string())?;
    if !path.exists() {
        let seed = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("vishwakarma.db");
        if seed.exists() {
            let staging = path.with_extension("seed.tmp");
            fs::copy(seed, &staging).map_err(|e| e.to_string())?;
            fs::rename(staging, &path).map_err(|e| e.to_string())?;
        }
    }
    let mut db = connect(&path).await?;
    apply_migrations(&mut db).await?;
    Ok(format!(
        "sqlite:{}",
        path.file_name().unwrap().to_string_lossy()
    ))
}

fn export_filename(filename: &str) -> Result<String, String> {
    let name = filename.trim();
    if name.len() > 80
        || !name.ends_with(".xlsx")
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err("The export file name is not valid.".into());
    }
    Ok(name.to_string())
}

#[tauri::command]
async fn save_export(app: tauri::AppHandle, filename: String, contents: String) -> Result<String, String> {
    let name = export_filename(&filename)?;
    let bytes = STANDARD
        .decode(contents.trim())
        .map_err(|_| "The workbook could not be saved.".to_string())?;
    if bytes.len() < 4 || &bytes[..2] != b"PK" {
        return Err("The workbook could not be saved.".into());
    }
    let mut picker = app
        .dialog()
        .file()
        .set_title("Save workbook")
        .set_file_name(&name)
        .add_filter("Excel workbook", &["xlsx"]);
    if let Ok(dir) = app.path().download_dir() {
        picker = picker.set_directory(dir);
    }
    let Some(picked) = picker.blocking_save_file() else {
        return Ok(String::new());
    };
    let mut path = picked.simplified().into_path().map_err(|error| error.to_string())?;
    if path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_none_or(|ext| !ext.eq_ignore_ascii_case("xlsx"))
    {
        path.set_extension("xlsx");
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    fs::write(&path, bytes).map_err(|error| error.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command]
async fn backup_database(app: tauri::AppHandle) -> Result<String, String> {
    let live = database_path(&app)?;
    let mut db = connect_with(&live, false).await?;
    let day: String = sqlx::query_scalar("SELECT date('now','localtime')")
        .fetch_one(&mut db)
        .await
        .map_err(|error| error.to_string())?;
    drop(db);
    let name = format!("Vishwakarma_{day}.db");
    let mut picker = app
        .dialog()
        .file()
        .set_title("Save backup")
        .set_file_name(&name)
        .add_filter("SQLite backup", &["db"]);
    if let Ok(dir) = app.path().download_dir() {
        picker = picker.set_directory(dir);
    }
    let Some(picked) = picker.blocking_save_file() else {
        return Ok(String::new());
    };
    let mut path = picked.simplified().into_path().map_err(|error| error.to_string())?;
    if path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_none_or(|ext| !ext.eq_ignore_ascii_case("db"))
    {
        path.set_extension("db");
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    backup::write_backup(&live, &path).await?;
    Ok(path.display().to_string())
}

#[tauri::command]
async fn restore_database(app: tauri::AppHandle, owner_pin: String) -> Result<String, String> {
    let live = database_path(&app)?;
    let mut picker = app
        .dialog()
        .file()
        .set_title("Restore backup")
        .add_filter("SQLite backup", &["db"]);
    if let Ok(dir) = app.path().download_dir() {
        picker = picker.set_directory(dir);
    }
    let Some(picked) = picker.blocking_pick_file() else {
        return Ok(String::new());
    };
    let path = picked.simplified().into_path().map_err(|error| error.to_string())?;
    backup::restore_books(&live, &path, &owner_pin).await?;
    Ok(path.display().to_string())
}

#[tauri::command]
fn print_preview(webview: tauri::Webview) -> Result<(), String> {
    webview.print().map_err(|error| error.to_string())
}

#[tauri::command]
async fn save_challan(app: tauri::AppHandle, input: challans::ChallanInput) -> Result<i64, String> {
    let mut db = connect(&database_path(&app)?).await?;
    challans::save(&mut db, input).await
}

#[tauri::command]
async fn delete_challan(app: tauri::AppHandle, id: i64) -> Result<(), String> {
    let mut db = connect(&database_path(&app)?).await?;
    challans::delete(&mut db, id).await
}

#[tauri::command]
async fn create_invoice(app: tauri::AppHandle, input: invoices::InvoiceInput) -> Result<i64, String> {
    let mut db = connect(&database_path(&app)?).await?;
    invoices::create(&mut db, input).await
}

#[tauri::command]
async fn delete_invoice(app: tauri::AppHandle, id: i64) -> Result<(), String> {
    let mut db = connect(&database_path(&app)?).await?;
    invoices::delete(&mut db, id).await
}

#[tauri::command]
async fn update_invoice_date(app: tauri::AppHandle, id: i64, date: String) -> Result<(), String> {
    let mut db = connect(&database_path(&app)?).await?;
    invoices::update_date(&mut db, id, date).await
}

#[tauri::command]
async fn save_attendance(
    app: tauri::AppHandle,
    date: String,
    records: Vec<books::DayRecord>,
) -> Result<(), String> {
    let mut db = connect(&database_path(&app)?).await?;
    books::save_day(&mut db, date, records).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            prepare_database,
            save_challan,
            delete_challan,
            create_invoice,
            delete_invoice,
            update_invoice_date,
            save_export,
            backup_database,
            restore_database,
            save_attendance,
            print_preview
        ])
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                window.set_resizable(true)?;
                window.set_maximizable(true)?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
