//! Developer-only inspection, read-only SQL explorer, Web Inspector trigger,
//! and isolated development database reset commands.
//!
//! Every command enforces two independent boundaries:
//! 1. `app.config().identifier == "com.medialogger.dev"`
//! 2. `#[cfg(debug_assertions)]` (release builds return an immediate error)
//! In addition, filesystem and SQLite paths are canonicalized against
//! `appLocalDataDir` with symlink rejection and an explicit guard forbidding
//! `com.medialogger.data` anywhere in the path.

use serde::Serialize;
use serde_json::Value as JsonValue;
use tauri::{AppHandle, State};
use tauri_plugin_sql::DbInstances;

use crate::DEVELOPMENT_IDENTIFIER;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugOpenDevtoolsResult {
    supported: bool,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugTableCount {
    table: String,
    row_count: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugDatabaseInspection {
    database_path: String,
    exists: bool,
    db_bytes: u64,
    wal_bytes: u64,
    shm_bytes: u64,
    schema_version: i64,
    expected_schema_version: i64,
    journal_mode: String,
    page_size: i64,
    page_count: i64,
    freelist_count: i64,
    quick_check_ok: bool,
    quick_check_detail: String,
    entries_fts_count: i64,
    tables: Vec<DebugTableCount>,
    fixture_image_files: usize,
    local_image_files: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugReadonlyQueryResult {
    columns: Vec<String>,
    rows: Vec<Vec<JsonValue>>,
    row_count: usize,
    truncated: bool,
    elapsed_ms: u128,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugResetDatabaseResult {
    mode: String,
    rows_removed: u64,
    fixture_images_removed: usize,
    backup_path: Option<String>,
    elapsed_ms: u128,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugBackupInfo {
    file_name: String,
    path: String,
    size_bytes: u64,
    created_at_unix: u64,
    reason: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugBackupResult {
    backup: DebugBackupInfo,
    pruned_count: usize,
    elapsed_ms: u128,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugRestoreBackupResult {
    backup_file_name: String,
    safety_backup_path: String,
    rows_restored: u64,
    elapsed_ms: u128,
}

fn ensure_development_app(app: &AppHandle) -> Result<(), String> {
    if app.config().identifier != DEVELOPMENT_IDENTIFIER {
        return Err(
            "Debug commands are available only in the isolated development build".to_string(),
        );
    }
    Ok(())
}

#[tauri::command]
pub fn debug_open_devtools(app: AppHandle) -> Result<DebugOpenDevtoolsResult, String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::open_devtools(&app)
    }
}

#[tauri::command]
pub async fn debug_inspect_database(app: AppHandle) -> Result<DebugDatabaseInspection, String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::inspect_database(&app).await
    }
}

#[tauri::command]
pub async fn debug_query_readonly(
    app: AppHandle,
    sql: String,
    max_rows: Option<usize>,
) -> Result<DebugReadonlyQueryResult, String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        let _ = (sql, max_rows);
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::query_readonly(&app, sql, max_rows).await
    }
}

#[tauri::command]
pub async fn debug_reset_dev_database(
    app: AppHandle,
    mode: String,
    database_url: String,
    instances: State<'_, DbInstances>,
) -> Result<DebugResetDatabaseResult, String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        let _ = (mode, database_url, instances);
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::reset_dev_database(&app, mode, database_url, &instances).await
    }
}

#[tauri::command]
pub async fn debug_backup_dev_database(
    app: AppHandle,
    database_url: String,
    instances: State<'_, DbInstances>,
) -> Result<DebugBackupResult, String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        let _ = (database_url, instances);
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::backup_dev_database_command(&app, database_url, &instances).await
    }
}

#[tauri::command]
pub async fn debug_list_dev_backups(app: AppHandle) -> Result<Vec<DebugBackupInfo>, String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::list_dev_backups(&app)
    }
}

#[tauri::command]
pub async fn debug_restore_dev_backup(
    app: AppHandle,
    file_name: String,
    database_url: String,
    instances: State<'_, DbInstances>,
) -> Result<DebugRestoreBackupResult, String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        let _ = (file_name, database_url, instances);
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::restore_dev_backup(&app, file_name, database_url, &instances).await
    }
}

#[tauri::command]
pub async fn debug_delete_dev_backup(app: AppHandle, file_name: String) -> Result<(), String> {
    ensure_development_app(&app)?;

    #[cfg(not(debug_assertions))]
    {
        let _ = file_name;
        Err("Debug commands are disabled in release builds".to_string())
    }

    #[cfg(debug_assertions)]
    {
        implementation::delete_dev_backup(&app, file_name).await
    }
}

#[cfg(debug_assertions)]
mod implementation {
    use super::{
        DEVELOPMENT_IDENTIFIER, DebugBackupInfo, DebugBackupResult, DebugDatabaseInspection,
        DebugOpenDevtoolsResult, DebugReadonlyQueryResult, DebugResetDatabaseResult,
        DebugRestoreBackupResult, DebugTableCount, debug_backup_dev_database,
        debug_delete_dev_backup, debug_inspect_database, debug_list_dev_backups,
        debug_open_devtools, debug_query_readonly, debug_reset_dev_database,
        debug_restore_dev_backup,
    };
    use serde_json::{Number as JsonNumber, Value as JsonValue};
    use sqlx::{
        Column, Connection, Row, SqlitePool, TypeInfo, ValueRef,
        sqlite::{SqliteConnectOptions, SqlitePoolOptions, SqliteRow},
    };
    use std::fs;
    use std::path::{Component, Path, PathBuf};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager, State};
    use tauri_plugin_sql::{DbInstances, DbPool};

    const DATABASE_FILENAME: &str = "media_logger.db";
    const FIXTURE_PREFIX: &str = "__media_logger_perf_fixture_v1__";
    const DEFAULT_MAX_ROWS: usize = 200;
    const HARD_MAX_ROWS: usize = 500;
    const QUERY_TIMEOUT: Duration = Duration::from_secs(3);
    const BACKUP_DIR_NAME: &str = "backups";
    const BACKUP_FILE_PREFIX: &str = "dev-backup-";
    const BACKUP_FILE_SUFFIX: &str = ".db";
    const BACKUP_RETENTION: usize = 12;

    const APPLICATION_TABLES: [&str; 12] = [
        "entries",
        "profiles",
        "profile_avg_history",
        "hidden_profiles",
        "collections",
        "collection_eras",
        "collection_items",
        "award_templates",
        "award_years",
        "award_categories",
        "award_winners",
        "backlog_items",
    ];

    // One lock serializes every destructive or snapshotting development
    // operation — resets, restores, manual backups AND fixture seeding (which
    // shares this lock through perf_fixture). Without a single lock a seed's
    // image writes can be wiped mid-flight by a reset's fixture cleanup, and
    // pruning in one operation can delete the backup another operation is
    // actively restoring.
    pub(crate) static DEV_DATA_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    struct ValidatedDevPaths {
        root: PathBuf,
        database: PathBuf,
    }

    pub(super) fn open_devtools(app: &AppHandle) -> Result<DebugOpenDevtoolsResult, String> {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "Main application window is unavailable".to_string())?;

        #[cfg(target_os = "windows")]
        {
            let _ = window;
            Ok(DebugOpenDevtoolsResult {
                supported: false,
                message:
                    "Programmatic WebView2 DevTools opening is not exposed on Windows; press F12 or Ctrl+Shift+I in the window."
                        .to_string(),
            })
        }

        #[cfg(not(target_os = "windows"))]
        {
            window.open_devtools();
            Ok(DebugOpenDevtoolsResult {
                supported: true,
                message: "Opened Web Inspector for the main window.".to_string(),
            })
        }
    }

    fn reject_symlink_dir(path: &Path, label: &str) -> Result<(), String> {
        let metadata = fs::symlink_metadata(path)
            .map_err(|error| format!("Failed to inspect {label}: {error}"))?;
        if metadata.file_type().is_symlink() || !metadata.file_type().is_dir() {
            return Err(format!("{label} must be a regular directory, not a symlink"));
        }
        Ok(())
    }

    fn resolve_dev_paths(app: &AppHandle) -> Result<ValidatedDevPaths, String> {
        if app.config().identifier != DEVELOPMENT_IDENTIFIER {
            return Err("Active bundle identifier is not com.medialogger.dev".to_string());
        }

        let requested_root = app
            .path()
            .app_local_data_dir()
            .map_err(|error| format!("Failed to resolve development data directory: {error}"))?;
        fs::create_dir_all(&requested_root)
            .map_err(|error| format!("Failed to prepare development data directory: {error}"))?;
        reject_symlink_dir(&requested_root, "development data directory")?;
        let root = fs::canonicalize(&requested_root)
            .map_err(|error| format!("Failed to canonicalize development data directory: {error}"))?;

        if root.file_name().and_then(|name| name.to_str()) != Some(DEVELOPMENT_IDENTIFIER)
            || root
                .components()
                .any(|part| part.as_os_str() == "com.medialogger.data")
        {
            return Err(
                "Resolved appLocalDataDir does not belong exclusively to com.medialogger.dev"
                    .to_string(),
            );
        }

        let database = root.join(DATABASE_FILENAME);
        Ok(ValidatedDevPaths { root, database })
    }

    fn validate_existing_db_file(path: &Path) -> Result<PathBuf, String> {
        let metadata = fs::symlink_metadata(path)
            .map_err(|_| "Development database file has not been initialized yet".to_string())?;
        if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
            return Err("Development database must be a regular, non-symlink file".to_string());
        }
        fs::canonicalize(path)
            .map_err(|error| format!("Failed to canonicalize development database: {error}"))
    }

    fn validate_database_url(database_url: &str, expected: &Path) -> Result<(), String> {
        let raw_path = database_url
            .strip_prefix("sqlite:")
            .ok_or_else(|| "Database URL must start with sqlite:".to_string())?;
        if raw_path.is_empty() || raw_path.contains('?') || raw_path.contains('#') {
            return Err("Database URL must be a plain sqlite: path".to_string());
        }
        let supplied = PathBuf::from(raw_path);
        if !supplied.is_absolute()
            || supplied
                .components()
                .any(|part| matches!(part, Component::CurDir | Component::ParentDir))
        {
            return Err("Database path must be absolute and normalized".to_string());
        }
        let expected_canonical = validate_existing_db_file(expected)?;
        let supplied_canonical = validate_existing_db_file(&supplied)?;
        if supplied_canonical != expected_canonical || supplied != expected {
            return Err(
                "Supplied database URL does not match the development database".to_string(),
            );
        }
        Ok(())
    }

    async fn open_readonly_pool(db_path: &Path) -> Result<SqlitePool, String> {
        let canonical = validate_existing_db_file(db_path)?;
        let options = SqliteConnectOptions::new()
            .filename(&canonical)
            .read_only(true)
            .create_if_missing(false)
            .busy_timeout(Duration::from_secs(2))
            .pragma("query_only", "ON");
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .acquire_timeout(Duration::from_secs(2))
            .connect_with(options)
            .await
            .map_err(|error| format!("Failed to open read-only SQLite connection: {error}"))?;

        let query_only: i64 = sqlx::query_scalar("PRAGMA query_only")
            .fetch_one(&pool)
            .await
            .map_err(|error| format!("Failed to verify read-only SQLite state: {error}"))?;
        if query_only != 1 {
            pool.close().await;
            return Err("SQLite connection failed query_only verification".to_string());
        }
        Ok(pool)
    }

    fn file_len_or_zero(path: &Path) -> u64 {
        fs::symlink_metadata(path)
            .ok()
            .filter(|meta| meta.file_type().is_file() && !meta.file_type().is_symlink())
            .map(|meta| meta.len())
            .unwrap_or(0)
    }

    fn count_image_files(root: &Path) -> (usize, usize) {
        let images_dir = root.join("assets").join("images");
        let Ok(entries) = fs::read_dir(&images_dir) else {
            return (0, 0);
        };
        let mut total = 0_usize;
        let mut fixture = 0_usize;
        for entry in entries.flatten() {
            if let Ok(ft) = entry.file_type()
                && ft.is_file()
                && !ft.is_symlink()
            {
                total += 1;
                if entry
                    .file_name()
                    .to_str()
                    .is_some_and(|name| name.starts_with(FIXTURE_PREFIX))
                {
                    fixture += 1;
                }
            }
        }
        (total, fixture)
    }

    pub(super) async fn inspect_database(
        app: &AppHandle,
    ) -> Result<DebugDatabaseInspection, String> {
        let paths = resolve_dev_paths(app)?;
        let expected_schema_version = crate::database::DATABASE_SCHEMA_VERSION;
        let (local_image_files, fixture_image_files) = count_image_files(&paths.root);

        if !paths.database.exists() {
            return Ok(DebugDatabaseInspection {
                database_path: paths.database.display().to_string(),
                exists: false,
                db_bytes: 0,
                wal_bytes: 0,
                shm_bytes: 0,
                schema_version: 0,
                expected_schema_version,
                journal_mode: "uninitialized".to_string(),
                page_size: 0,
                page_count: 0,
                freelist_count: 0,
                quick_check_ok: true,
                quick_check_detail: "Database file has not been created yet".to_string(),
                entries_fts_count: 0,
                tables: Vec::new(),
                fixture_image_files,
                local_image_files,
            });
        }

        let wal_path = PathBuf::from(format!("{}-wal", paths.database.display()));
        let shm_path = PathBuf::from(format!("{}-shm", paths.database.display()));
        let db_bytes = file_len_or_zero(&paths.database);
        let wal_bytes = file_len_or_zero(&wal_path);
        let shm_bytes = file_len_or_zero(&shm_path);

        let pool = open_readonly_pool(&paths.database).await?;
        let result = async {
            let schema_version: i64 = sqlx::query_scalar("PRAGMA user_version")
                .fetch_one(&pool)
                .await
                .unwrap_or(0);
            let journal_mode: String = sqlx::query_scalar("PRAGMA journal_mode")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|_| "unknown".to_string());
            let page_size: i64 = sqlx::query_scalar("PRAGMA page_size")
                .fetch_one(&pool)
                .await
                .unwrap_or(0);
            let page_count: i64 = sqlx::query_scalar("PRAGMA page_count")
                .fetch_one(&pool)
                .await
                .unwrap_or(0);
            let freelist_count: i64 = sqlx::query_scalar("PRAGMA freelist_count")
                .fetch_one(&pool)
                .await
                .unwrap_or(0);
            let quick_check_detail: String = sqlx::query_scalar("PRAGMA quick_check(1)")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|error| format!("error: {error}"));
            let quick_check_ok = quick_check_detail.eq_ignore_ascii_case("ok");

            let mut tables = Vec::with_capacity(APPLICATION_TABLES.len());
            for table in APPLICATION_TABLES {
                let query = format!("SELECT COUNT(*) FROM {table}");
                let row_count: i64 = sqlx::query_scalar(&query)
                    .fetch_one(&pool)
                    .await
                    .unwrap_or(-1);
                tables.push(DebugTableCount {
                    table: table.to_string(),
                    row_count,
                });
            }

            let entries_fts_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM entries_fts")
                .fetch_one(&pool)
                .await
                .unwrap_or(-1);

            Ok::<DebugDatabaseInspection, String>(DebugDatabaseInspection {
                database_path: paths.database.display().to_string(),
                exists: true,
                db_bytes,
                wal_bytes,
                shm_bytes,
                schema_version,
                expected_schema_version,
                journal_mode,
                page_size,
                page_count,
                freelist_count,
                quick_check_ok,
                quick_check_detail,
                entries_fts_count,
                tables,
                fixture_image_files,
                local_image_files,
            })
        }
        .await;

        pool.close().await;
        result
    }

    fn strip_leading_sql_comments(mut input: &str) -> &str {
        loop {
            input = input.trim_start();
            if let Some(rest) = input.strip_prefix("--") {
                input = match rest.find('\n') {
                    Some(pos) => &rest[pos + 1..],
                    None => "",
                };
            } else if let Some(rest) = input.strip_prefix("/*") {
                input = match rest.find("*/") {
                    Some(pos) => &rest[pos + 2..],
                    None => "",
                };
            } else {
                return input;
            }
        }
    }

    fn has_multiple_statements(sql: &str) -> bool {
        let bytes = sql.as_bytes();
        let mut index = 0;
        let mut in_single = false;
        let mut in_double = false;
        let mut saw_semicolon = false;

        while index < bytes.len() {
            let ch = bytes[index];
            if !in_single && !in_double {
                if ch == b'-' && bytes.get(index + 1) == Some(&b'-') {
                    index += 2;
                    while index < bytes.len() && bytes[index] != b'\n' {
                        index += 1;
                    }
                    continue;
                }
                if ch == b'/' && bytes.get(index + 1) == Some(&b'*') {
                    index += 2;
                    while index + 1 < bytes.len()
                        && !(bytes[index] == b'*' && bytes[index + 1] == b'/')
                    {
                        index += 1;
                    }
                    index = (index + 2).min(bytes.len());
                    continue;
                }
                if ch == b'\'' {
                    in_single = true;
                } else if ch == b'"' {
                    in_double = true;
                } else if ch == b';' {
                    saw_semicolon = true;
                } else if saw_semicolon && !ch.is_ascii_whitespace() {
                    return true;
                }
            } else if in_single && ch == b'\'' {
                if bytes.get(index + 1) == Some(&b'\'') {
                    index += 2;
                    continue;
                }
                in_single = false;
            } else if in_double && ch == b'"' {
                if bytes.get(index + 1) == Some(&b'"') {
                    index += 2;
                    continue;
                }
                in_double = false;
            }
            index += 1;
        }
        false
    }

    fn validate_readonly_sql(raw: &str) -> Result<String, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Enter a SQL query to run".to_string());
        }
        if trimmed.len() > 16_384 {
            return Err("SQL query exceeds the 16 KiB limit".to_string());
        }
        if has_multiple_statements(trimmed) {
            return Err("Run one read-only SQL statement at a time".to_string());
        }

        let leading = strip_leading_sql_comments(trimmed);
        let first_word = leading
            .split(|ch: char| ch.is_whitespace() || ch == '(')
            .next()
            .unwrap_or("")
            .to_ascii_uppercase();
        if !matches!(first_word.as_str(), "SELECT" | "WITH" | "EXPLAIN" | "PRAGMA") {
            return Err(
                "Read-only SQL explorer accepts SELECT, WITH, EXPLAIN, and read-only PRAGMA statements only"
                    .to_string(),
            );
        }
        if first_word == "PRAGMA" {
            if leading.contains('=') {
                return Err(
                    "Mutating PRAGMA assignments are disabled in the read-only SQL explorer"
                        .to_string(),
                );
            }
            if let Some(paren_idx) = leading.find('(') {
                let pragma_header = leading[..paren_idx].trim();
                let pragma_name = pragma_header
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if !matches!(
                    pragma_name.as_str(),
                    "table_info"
                        | "table_xinfo"
                        | "index_list"
                        | "index_info"
                        | "index_xinfo"
                        | "foreign_key_list"
                        | "quick_check"
                        | "integrity_check"
                        | "compile_options"
                ) {
                    return Err(
                        "Only read-only inspection PRAGMAs (table_info, index_list, foreign_key_list, quick_check) may pass arguments"
                            .to_string(),
                    );
                }
            }
        }
        Ok(trimmed.trim_end_matches(';').trim().to_string())
    }

    fn decode_sqlite_cell(row: &SqliteRow, index: usize) -> JsonValue {
        if let Ok(raw) = row.try_get_raw(index) {
            if raw.is_null() {
                return JsonValue::Null;
            }
            let type_info = raw.type_info();
            let type_name = type_info.name();
            match type_name {
                "INTEGER" | "INT" | "BOOLEAN" => {
                    if let Ok(value) = row.try_get::<i64, _>(index) {
                        return JsonValue::Number(JsonNumber::from(value));
                    }
                }
                "REAL" | "FLOAT" | "NUMERIC" => {
                    if let Ok(value) = row.try_get::<f64, _>(index)
                        && let Some(num) = JsonNumber::from_f64(value)
                    {
                        return JsonValue::Number(num);
                    }
                }
                "BLOB" => {
                    if let Ok(bytes) = row.try_get::<Vec<u8>, _>(index) {
                        return JsonValue::String(format!("<blob {} bytes>", bytes.len()));
                    }
                }
                _ => {}
            }
        }

        if let Ok(value) = row.try_get::<String, _>(index) {
            return JsonValue::String(value);
        }
        if let Ok(value) = row.try_get::<i64, _>(index) {
            return JsonValue::Number(JsonNumber::from(value));
        }
        if let Ok(value) = row.try_get::<f64, _>(index)
            && let Some(num) = JsonNumber::from_f64(value)
        {
            return JsonValue::Number(num);
        }
        if let Ok(bytes) = row.try_get::<Vec<u8>, _>(index) {
            return JsonValue::String(format!("<blob {} bytes>", bytes.len()));
        }
        JsonValue::Null
    }

    pub(super) async fn query_readonly(
        app: &AppHandle,
        sql: String,
        max_rows: Option<usize>,
    ) -> Result<DebugReadonlyQueryResult, String> {
        let validated_sql = validate_readonly_sql(&sql)?;
        let limit = max_rows
            .unwrap_or(DEFAULT_MAX_ROWS)
            .clamp(1, HARD_MAX_ROWS);
        let paths = resolve_dev_paths(app)?;
        let pool = open_readonly_pool(&paths.database).await?;

        let started = Instant::now();
        let query_future = sqlx::query(&validated_sql).fetch_all(&pool);
        let fetched = tokio::time::timeout(QUERY_TIMEOUT, query_future).await;
        let elapsed_ms = started.elapsed().as_millis();

        let rows_raw = match fetched {
            Ok(Ok(rows)) => rows,
            Ok(Err(error)) => {
                pool.close().await;
                return Err(format!("SQLite error: {error}"));
            }
            Err(_) => {
                pool.close().await;
                return Err("Query timed out after 3 seconds".to_string());
            }
        };
        pool.close().await;

        let columns = rows_raw
            .first()
            .map(|row| {
                row.columns()
                    .iter()
                    .map(|col| col.name().to_string())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        let truncated = rows_raw.len() > limit;
        let mut rows = Vec::with_capacity(rows_raw.len().min(limit));
        for row in rows_raw.iter().take(limit) {
            let mut decoded = Vec::with_capacity(columns.len());
            for index in 0..columns.len() {
                decoded.push(decode_sqlite_cell(row, index));
            }
            rows.push(decoded);
        }

        Ok(DebugReadonlyQueryResult {
            columns,
            row_count: rows.len(),
            rows,
            truncated,
            elapsed_ms,
        })
    }

    async fn loaded_sqlite_pool(
        instances: &State<'_, DbInstances>,
        database_url: &str,
    ) -> Result<SqlitePool, String> {
        let databases = instances.0.read().await;
        match databases.get(database_url) {
            Some(DbPool::Sqlite(pool)) => Ok(pool.clone()),
            #[allow(unreachable_patterns)]
            Some(_) => Err("Loaded development database is not SQLite".to_string()),
            None => Err("Development database is not loaded yet".to_string()),
        }
    }

    // ------------------------------------------------------------------
    // Safety backups
    //
    // Every destructive debug action (fixture seeding, database resets and
    // restores) must snapshot the live database first. Snapshots are taken
    // with SQLite's own `VACUUM INTO`, which produces a transactionally
    // consistent copy even while the database is in WAL mode and other
    // connections hold it open — a raw file copy cannot guarantee that.
    // ------------------------------------------------------------------

    fn backups_dir_for(root: &Path) -> Result<PathBuf, String> {
        let dir = root.join(BACKUP_DIR_NAME);
        if dir.exists() {
            reject_symlink_dir(&dir, "development backups directory")?;
        } else {
            fs::create_dir_all(&dir)
                .map_err(|error| format!("Failed to create backups directory: {error}"))?;
        }
        let canonical = fs::canonicalize(&dir)
            .map_err(|error| format!("Failed to canonicalize backups directory: {error}"))?;
        if !canonical.starts_with(root) {
            return Err("Backups directory escapes the development data root".to_string());
        }
        Ok(canonical)
    }

    fn sanitize_backup_reason(reason: &str) -> String {
        let cleaned: String = reason
            .chars()
            .map(|ch| {
                if ch.is_ascii_alphanumeric() {
                    ch.to_ascii_lowercase()
                } else {
                    '-'
                }
            })
            .collect::<String>()
            .split('-')
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("-");
        let trimmed: String = cleaned.chars().take(24).collect();
        if trimmed.is_empty() {
            return "manual".to_string();
        }
        let mut result = trimmed.trim_end_matches('-').to_string();
        // The filename parser treats a trailing purely numeric segment as a
        // same-second collision counter, so a reason must never end in one —
        // truncation could otherwise manufacture exactly that shape.
        let trailing_numeric = result
            .rsplit('-')
            .next()
            .is_some_and(|last| !last.is_empty() && last.chars().all(|ch| ch.is_ascii_digit()));
        if trailing_numeric {
            result.push('x');
        }
        result
    }

    /// Parses `dev-backup-YYYYMMDD-HHMMSS-reason[-collision].db` names.
    /// Returns (unix-seconds, collision counter, reason). The stamp is UTC —
    /// the same clock used when the file is written.
    fn parse_backup_file_name(file_name: &str) -> Option<(u64, u32, String)> {
        let stem = file_name.strip_prefix(BACKUP_FILE_PREFIX)?;
        let stem = stem.strip_suffix(BACKUP_FILE_SUFFIX)?;
        let mut parts = stem.splitn(3, '-');
        let date = parts.next()?;
        let time = parts.next()?;
        let remainder = parts.next().unwrap_or("");
        if date.len() != 8 || time.len() != 6 {
            return None;
        }
        let stamp = format!("{date}{time}");
        let naive = chrono::NaiveDateTime::parse_from_str(&stamp, "%Y%m%d%H%M%S").ok()?;
        // A trailing purely numeric segment is the same-second collision
        // counter, not part of the reason.
        let segments: Vec<&str> = remainder.split('-').collect();
        let mut collision = 1_u32;
        let mut reason_segments: &[&str] = &segments;
        if segments.len() > 1 {
            if let Ok(counter) = segments[segments.len() - 1].parse::<u32>() {
                if !segments[segments.len() - 1].is_empty() && counter >= 2 {
                    collision = counter;
                    reason_segments = &segments[..segments.len() - 1];
                }
            }
        }
        let reason = if reason_segments.is_empty() {
            "manual".to_string()
        } else {
            reason_segments.join("-")
        };
        Some((naive.and_utc().timestamp().max(0) as u64, collision, reason))
    }

    fn scan_backups(dir: &Path) -> Result<Vec<DebugBackupInfo>, String> {
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut backups = Vec::new();
        let entries = fs::read_dir(dir)
            .map_err(|error| format!("Failed to scan backups directory: {error}"))?;
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if !file_type.is_file() || file_type.is_symlink() {
                continue;
            }
            let Some(file_name) = entry.file_name().to_str().map(|name| name.to_string()) else {
                continue;
            };
            let Some((created_at_unix, _collision, reason)) = parse_backup_file_name(&file_name)
            else {
                continue;
            };
            let size_bytes = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
            // A zero-byte file is never a valid snapshot — it is the ghost a
            // failed ATTACH leaves behind (SQLite creates missing attach
            // targets as empty databases). Delete it on sight rather than
            // letting litter accumulate invisibly forever.
            if size_bytes == 0 {
                let _ = fs::remove_file(entry.path());
                continue;
            }
            backups.push(DebugBackupInfo {
                file_name,
                path: entry.path().display().to_string(),
                size_bytes,
                created_at_unix,
                reason,
            });
        }
        backups.sort_by(|a, b| {
            let key = |name: &str| {
                parse_backup_file_name(name)
                    .map(|(unix, collision, _)| (unix, collision))
                    .unwrap_or((0, 0))
            };
            key(&b.file_name).cmp(&key(&a.file_name))
        });
        Ok(backups)
    }

    /// Deletes backups beyond the retention count, newest-first. Anything in
    /// `protected` is never pruned — critically, the file currently being
    /// restored, which is by definition the user's chosen recovery point.
    fn prune_backups(dir: &Path, protected: &[&Path]) -> Result<usize, String> {
        let backups = scan_backups(dir)?;
        let protected_canonical: Vec<PathBuf> = protected
            .iter()
            .filter_map(|path| fs::canonicalize(path).ok())
            .collect();
        let mut pruned = 0_usize;
        for backup in backups.iter().skip(BACKUP_RETENTION) {
            let canonical = fs::canonicalize(&backup.path).unwrap_or_else(|_| PathBuf::from(&backup.path));
            if protected_canonical.iter().any(|path| *path == canonical) {
                continue;
            }
            if fs::remove_file(&backup.path).is_ok() {
                pruned += 1;
            }
        }
        Ok(pruned)
    }

    fn sql_string_literal(path: &Path) -> Result<String, String> {
        let raw = path
            .to_str()
            .ok_or_else(|| "Backup path is not valid UTF-8".to_string())?;
        Ok(raw.replace('\'', "''"))
    }

    /// Builds a `file:` URI for SQLite URI filenames with conservative
    /// percent-encoding (unreserved characters plus `/` pass through).
    /// Single quotes cannot appear: `'` is percent-encoded, so the result is
    /// safe to embed in a SQL string literal.
    fn sqlite_file_uri(path: &Path, query: &str) -> Result<String, String> {
        let raw = path
            .to_str()
            .ok_or_else(|| "Backup path is not valid UTF-8".to_string())?;
        let mut encoded = String::with_capacity(raw.len() + 16);
        encoded.push_str("file:");
        for byte in raw.bytes() {
            match byte {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => {
                    encoded.push(byte as char)
                }
                _ => encoded.push_str(&format!("%{byte:02X}")),
            }
        }
        if !query.is_empty() {
            encoded.push('?');
            encoded.push_str(query);
        }
        Ok(encoded)
    }

    /// Snapshots the database behind `pool` into `backups_dir` using SQLite's
    /// backup API (`VACUUM INTO`). Returns the backup metadata plus how many
    /// expired backups were pruned. `protected` paths are exempt from pruning
    /// for the duration of this snapshot — pass the restore target when the
    /// snapshot precedes a restore so the recovery point can never be deleted
    /// out from under the operation. Files are stamped in UTC so filename,
    /// display time and retention ordering all share one clock.
    pub(crate) async fn snapshot_database(
        pool: &SqlitePool,
        backups_dir: &Path,
        reason: &str,
        protected: &[&Path],
    ) -> Result<(DebugBackupInfo, usize), String> {
        let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S");
        let reason_part = sanitize_backup_reason(reason);
        let mut file_name = format!("{BACKUP_FILE_PREFIX}{stamp}-{reason_part}{BACKUP_FILE_SUFFIX}");
        let mut target = backups_dir.join(&file_name);
        // Two snapshots inside the same second must never overwrite each other.
        for collision in 2..=99 {
            if !target.exists() {
                break;
            }
            file_name = format!(
                "{BACKUP_FILE_PREFIX}{stamp}-{reason_part}-{collision}{BACKUP_FILE_SUFFIX}"
            );
            target = backups_dir.join(&file_name);
        }

        let literal = sql_string_literal(&target)?;
        sqlx::query(&format!("VACUUM INTO '{literal}'"))
            .execute(pool)
            .await
            .map_err(|error| format!("VACUUM INTO snapshot failed: {error}"))?;

        let metadata = fs::symlink_metadata(&target)
            .map_err(|error| format!("Snapshot file missing after VACUUM INTO: {error}"))?;
        if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
            return Err("Snapshot target is not a regular file".to_string());
        }
        if metadata.len() == 0 {
            let _ = fs::remove_file(&target);
            return Err("Snapshot file is empty; refusing to keep it".to_string());
        }

        let created_at_unix = parse_backup_file_name(&file_name)
            .map(|(unix, _collision, _reason)| unix)
            .unwrap_or_else(|| {
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|duration| duration.as_secs())
                    .unwrap_or(0)
            });
        let pruned = prune_backups(backups_dir, protected)?;

        Ok((
            DebugBackupInfo {
                file_name,
                path: target.display().to_string(),
                size_bytes: metadata.len(),
                created_at_unix,
                reason: reason_part,
            },
            pruned,
        ))
    }

    pub(super) async fn backup_dev_database_command(
        app: &AppHandle,
        database_url: String,
        instances: &State<'_, DbInstances>,
    ) -> Result<DebugBackupResult, String> {
        let _guard = DEV_DATA_LOCK.lock().await;
        let started = Instant::now();
        let paths = resolve_dev_paths(app)?;
        validate_database_url(&database_url, &paths.database)?;
        validate_existing_db_file(&paths.database)?;
        let pool = loaded_sqlite_pool(instances, &database_url).await?;
        let backups_dir = backups_dir_for(&paths.root)?;

        let (backup, pruned_count) = snapshot_database(&pool, &backups_dir, "manual", &[]).await?;
        Ok(DebugBackupResult {
            backup,
            pruned_count,
            elapsed_ms: started.elapsed().as_millis(),
        })
    }

    pub(super) fn list_dev_backups(app: &AppHandle) -> Result<Vec<DebugBackupInfo>, String> {
        let paths = resolve_dev_paths(app)?;
        let backups_dir = backups_dir_for(&paths.root)?;
        scan_backups(&backups_dir)
    }

    fn resolve_backup_file(backups_dir: &Path, file_name: &str) -> Result<PathBuf, String> {
        if file_name.is_empty()
            || file_name.contains('/')
            || file_name.contains('\\')
            || file_name.contains("..")
            || !file_name.starts_with(BACKUP_FILE_PREFIX)
            || !file_name.ends_with(BACKUP_FILE_SUFFIX)
        {
            return Err("Invalid backup file name".to_string());
        }
        let candidate = backups_dir.join(file_name);
        let metadata = fs::symlink_metadata(&candidate)
            .map_err(|_| "Backup file does not exist".to_string())?;
        if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
            return Err("Backup file must be a regular, non-symlink file".to_string());
        }
        let canonical = fs::canonicalize(&candidate)
            .map_err(|error| format!("Failed to canonicalize backup file: {error}"))?;
        if !canonical.starts_with(backups_dir) {
            return Err("Backup file escapes the backups directory".to_string());
        }
        Ok(canonical)
    }

    pub(super) async fn delete_dev_backup(app: &AppHandle, file_name: String) -> Result<(), String> {
        // Serialized with every other snapshot/destructive operation: without
        // the lock a delete could remove a backup mid-restore (ATTACH would
        // silently recreate it as an empty ghost).
        let _guard = DEV_DATA_LOCK.lock().await;
        let paths = resolve_dev_paths(app)?;
        let backups_dir = backups_dir_for(&paths.root)?;
        let target = resolve_backup_file(&backups_dir, &file_name)?;
        fs::remove_file(&target).map_err(|error| format!("Failed to delete backup: {error}"))
    }

    /// Restores a snapshot by copying its rows into the live database inside
    /// one transaction. A file swap would require closing every pooled
    /// connection (the frontend's included); copying rows through ATTACH keeps
    /// all connection lifecycles untouched and rolls back cleanly on any
    /// mismatch.
    pub(super) async fn restore_dev_backup(
        app: &AppHandle,
        file_name: String,
        database_url: String,
        instances: &State<'_, DbInstances>,
    ) -> Result<DebugRestoreBackupResult, String> {
        let _guard = DEV_DATA_LOCK.lock().await;
        let started = Instant::now();
        let paths = resolve_dev_paths(app)?;
        validate_database_url(&database_url, &paths.database)?;
        validate_existing_db_file(&paths.database)?;
        let pool = loaded_sqlite_pool(instances, &database_url).await?;
        let backups_dir = backups_dir_for(&paths.root)?;
        let backup_file = resolve_backup_file(&backups_dir, &file_name)?;

        // A backup hardlinked to (or otherwise aliasing) the live database
        // file would be emptied by the restore's own DELETEs before the copy
        // reads it — refuse any identity overlap outright.
        let live_canonical = fs::canonicalize(&paths.database)
            .map_err(|error| format!("Failed to canonicalize live database: {error}"))?;
        if backup_file == live_canonical {
            return Err("Refusing to restore: backup file is the live database".to_string());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let backup_meta = fs::metadata(&backup_file)
                .map_err(|error| format!("Failed to inspect backup file: {error}"))?;
            let live_meta = fs::metadata(&live_canonical)
                .map_err(|error| format!("Failed to inspect live database: {error}"))?;
            if backup_meta.ino() == live_meta.ino() && backup_meta.dev() == live_meta.dev() {
                return Err(
                    "Refusing to restore: backup file is the same inode as the live database"
                        .to_string(),
                );
            }
        }

        // A restore is itself destructive: snapshot the current state first or
        // refuse to proceed. The restore target is protected from pruning so
        // the user's chosen recovery point can never be deleted mid-restore.
        let (safety_backup, _) =
            snapshot_database(&pool, &backups_dir, "pre-restore", &[backup_file.as_path()]).await?;

        // ATTACH DATABASE is scoped to one SQLite connection, so the attach,
        // schema validation, the entire copy transaction and DETACH must all
        // run on a single pinned connection — statements routed through the
        // pool would land on different connections and the transaction would
        // never see the backup database.
        let mut conn = pool
            .acquire()
            .await
            .map_err(|error| format!("Failed to acquire database connection: {error}"))?;

        // Read-only attach: the restore never writes to the backup, and a
        // read-only connection makes it impossible to journal or modify a
        // corrupt snapshot during validation. The file: URI needs percent-
        // encoding for spaces ("Application Support") and other URI specials.
        let backup_uri = sqlite_file_uri(&backup_file, "mode=ro")?;
        sqlx::query(&format!("ATTACH DATABASE '{backup_uri}' AS backup_db"))
            .execute(&mut *conn)
            .await
            .map_err(|error| format!("Failed to attach backup database: {error}"))?;

        let attach_result: Result<(u64,), String> = async {
            // Validate the snapshot is a Media Logger database with the full
            // table set BEFORE touching the live data.
            let table_rows = sqlx::query(
                "SELECT name FROM backup_db.sqlite_master WHERE type = 'table'",
            )
            .fetch_all(&mut *conn)
            .await
            .map_err(|error| format!("Failed to inspect backup schema: {error}"))?;
            let backup_tables: std::collections::HashSet<String> = table_rows
                .iter()
                .filter_map(|row| row.try_get::<String, _>("name").ok())
                .collect();
            let missing: Vec<&str> = APPLICATION_TABLES
                .iter()
                .copied()
                .filter(|table| !backup_tables.contains(*table))
                .collect();
            if !missing.is_empty() {
                return Err(format!(
                    "Backup is missing application tables ({}); refusing to restore",
                    missing.join(", ")
                ));
            }

            // Column order in INSERT … SELECT must match exactly; schema drift
            // is only ever forward (migrations bump user_version), so compare
            // versions up front for a clear error instead of an opaque
            // column-count failure mid-transaction.
            let backup_version: i64 = sqlx::query_scalar("PRAGMA backup_db.user_version")
                .fetch_one(&mut *conn)
                .await
                .map_err(|error| format!("Failed to read backup schema version: {error}"))?;
            let live_version: i64 = sqlx::query_scalar("PRAGMA user_version")
                .fetch_one(&mut *conn)
                .await
                .map_err(|error| format!("Failed to read live schema version: {error}"))?;
            if backup_version != live_version {
                return Err(format!(
                    "Backup schema version {backup_version} does not match the current \
                     application schema {live_version}; restore of cross-version backups \
                     is not supported"
                ));
            }

            let mut tx = conn
                .begin_with("BEGIN IMMEDIATE")
                .await
                .map_err(|error| format!("Failed to begin restore transaction: {error}"))?;

            let tx_result: Result<u64, String> = async {
                sqlx::query("PRAGMA defer_foreign_keys = ON")
                    .execute(&mut *tx)
                    .await
                    .map_err(|error| format!("Failed to defer foreign keys: {error}"))?;

                // Children first on the way out, parents first on the way in.
                for table in [
                    "profile_avg_history",
                    "hidden_profiles",
                    "profiles",
                    "award_winners",
                    "award_categories",
                    "award_years",
                    "award_templates",
                    "collection_items",
                    "collection_eras",
                    "collections",
                    "backlog_items",
                    "entries",
                ] {
                    sqlx::query(&format!("DELETE FROM {table}"))
                        .execute(&mut *tx)
                        .await
                        .map_err(|error| format!("Failed to clear {table}: {error}"))?;
                }

                let mut rows_restored = 0_u64;
                for table in APPLICATION_TABLES {
                    let result = sqlx::query(&format!(
                        "INSERT INTO main.{table} SELECT * FROM backup_db.{table}"
                    ))
                    .execute(&mut *tx)
                    .await
                    .map_err(|error| {
                        format!(
                            "Failed to restore {table} (schema drift between backup and \
                             current version is not auto-migrated): {error}"
                        )
                    })?;
                    rows_restored += result.rows_affected();
                }

                // AUTOINCREMENT high-water marks must follow the data or new
                // inserts could collide with restored ids.
                sqlx::query("DELETE FROM main.sqlite_sequence")
                    .execute(&mut *tx)
                    .await
                    .map_err(|error| format!("Failed to clear sqlite_sequence: {error}"))?;
                sqlx::query(
                    "INSERT INTO main.sqlite_sequence SELECT * FROM backup_db.sqlite_sequence",
                )
                .execute(&mut *tx)
                .await
                .map_err(|error| format!("Failed to restore sqlite_sequence: {error}"))?;

                sqlx::query("INSERT INTO entries_fts(entries_fts) VALUES('rebuild')")
                    .execute(&mut *tx)
                    .await
                    .map_err(|error| format!("Failed to rebuild entries_fts: {error}"))?;

                Ok(rows_restored)
            }
            .await;

            match tx_result {
                Ok(rows) => {
                    tx.commit()
                        .await
                        .map_err(|error| format!("Failed to commit restore: {error}"))?;
                    Ok((rows,))
                }
                Err(error) => {
                    let _ = tx.rollback().await;
                    Err(error)
                }
            }
        }
        .await;

        let _ = sqlx::query("DETACH DATABASE backup_db")
            .execute(&mut *conn)
            .await;
        drop(conn);
        let (rows_restored,) = attach_result?;
        let _ = sqlx::query("PRAGMA optimize").execute(&pool).await;

        Ok(DebugRestoreBackupResult {
            backup_file_name: file_name,
            safety_backup_path: safety_backup.path,
            rows_restored,
            elapsed_ms: started.elapsed().as_millis(),
        })
    }

    fn remove_fixture_images(root: &Path) -> Result<usize, String> {
        let images_dir = root.join("assets").join("images");
        if !images_dir.exists() {
            return Ok(0);
        }
        reject_symlink_dir(&root.join("assets"), "development assets")?;
        reject_symlink_dir(&images_dir, "development images")?;
        let canonical_images = fs::canonicalize(&images_dir)
            .map_err(|error| format!("Failed to validate development images dir: {error}"))?;
        if !canonical_images.starts_with(root) {
            return Err("Development images path escapes appLocalDataDir".to_string());
        }

        let entries = fs::read_dir(&canonical_images)
            .map_err(|error| format!("Failed to scan development images: {error}"))?;
        let mut removed = 0_usize;
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_file() || ft.is_symlink() {
                continue;
            }
            if entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.starts_with(FIXTURE_PREFIX))
                && fs::remove_file(entry.path()).is_ok()
            {
                removed += 1;
            }
        }
        Ok(removed)
    }

    pub(super) async fn reset_dev_database(
        app: &AppHandle,
        mode: String,
        database_url: String,
        instances: &State<'_, DbInstances>,
    ) -> Result<DebugResetDatabaseResult, String> {
        let _guard = DEV_DATA_LOCK.lock().await;
        let normalized_mode = mode.trim().to_ascii_lowercase();
        if !matches!(normalized_mode.as_str(), "synthetic_only" | "wipe_all") {
            return Err("Reset mode must be 'synthetic_only' or 'wipe_all'".to_string());
        }

        let started = Instant::now();
        let paths = resolve_dev_paths(app)?;
        validate_database_url(&database_url, &paths.database)?;
        let pool = loaded_sqlite_pool(instances, &database_url).await?;

        // No rows are deleted before a consistent snapshot exists on disk.
        // If the backup cannot be written the reset refuses to run at all.
        let backups_dir = backups_dir_for(&paths.root)?;
        let reason = format!("pre-reset-{normalized_mode}");
        // NOTE on ordering: the snapshot is deliberately taken before the
        // write transaction begins. BEGIN IMMEDIATE-first would deadlock in
        // rollback-journal mode (the VACUUM INTO reader would block behind
        // our own write lock). The residual gap — a mutation committed in the
        // milliseconds between snapshot and BEGIN would not appear in the
        // backup — is inherent to snapshotting a live database and accepted:
        // the destructive lock already excludes every other bulk operation.
        let (backup, _pruned) = snapshot_database(&pool, &backups_dir, &reason, &[]).await?;
        let backup_path = Some(backup.path);

        let mut tx = pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|error| format!("Failed to begin reset transaction: {error}"))?;

        let tx_result: Result<u64, String> = async {
            let mut rows_removed = 0_u64;

            if normalized_mode == "wipe_all" {
                for table in [
                    "profile_avg_history",
                    "hidden_profiles",
                    "profiles",
                    "award_winners",
                    "award_categories",
                    "award_years",
                    "award_templates",
                    "collection_items",
                    "collection_eras",
                    "collections",
                    "backlog_items",
                    "entries",
                ] {
                    let query = format!("DELETE FROM {table}");
                    let res = sqlx::query(&query)
                        .execute(&mut *tx)
                        .await
                        .map_err(|error| format!("Failed to clear {table}: {error}"))?;
                    rows_removed += res.rows_affected();
                }

                sqlx::query(
                    "DELETE FROM sqlite_sequence WHERE name IN ('entries','collections','collection_items','collection_eras','award_templates','award_categories','backlog_items')",
                )
                .execute(&mut *tx)
                .await
                .map_err(|error| format!("Failed to reset sqlite_sequence: {error}"))?;
            } else {
                let statements = [
                    "DELETE FROM profile_avg_history WHERE source = 'performance_fixture'",
                    "DELETE FROM hidden_profiles WHERE hidden_date = '2026-01-02T12:00:00Z' AND name IN ('Director 39', 'Performer 69', 'Artist 34')",
                    "DELETE FROM profiles WHERE image_url LIKE '%__media_logger_perf_fixture_v1__%'",
                    "DELETE FROM award_winners WHERE credited_person LIKE 'Fixture Person %' OR media_id IN (SELECT id FROM entries WHERE image_url LIKE '%__media_logger_perf_fixture_v1__%' OR name LIKE 'Performance Fixture Entry %')",
                    "DELETE FROM award_categories WHERE created_date = '2026-01-01T10:00:00Z'",
                    "DELETE FROM award_years WHERE created_date = '2026-01-01T10:00:00Z' AND NOT EXISTS (SELECT 1 FROM award_categories WHERE award_categories.year = award_years.year)",
                    "DELETE FROM award_templates WHERE created_date = '2026-01-01T10:00:00Z' AND NOT EXISTS (SELECT 1 FROM award_categories WHERE award_categories.template_id = award_templates.id)",
                    "DELETE FROM collection_items WHERE collection_id IN (SELECT id FROM collections WHERE name LIKE 'Performance Collection %') OR media_id IN (SELECT id FROM entries WHERE image_url LIKE '%__media_logger_perf_fixture_v1__%' OR name LIKE 'Performance Fixture Entry %')",
                    "DELETE FROM collection_eras WHERE collection_id IN (SELECT id FROM collections WHERE name LIKE 'Performance Collection %')",
                    "DELETE FROM collections WHERE name LIKE 'Performance Collection %'",
                    "DELETE FROM backlog_items WHERE name LIKE 'Performance Backlog Item %' OR image_url LIKE '%__media_logger_perf_fixture_v1__%' OR image_url LIKE 'https://example.invalid/performance-cover-%'",
                    "DELETE FROM entries WHERE image_url LIKE '%__media_logger_perf_fixture_v1__%' OR name LIKE 'Performance Fixture Entry %'",
                ];
                for sql in statements {
                    let res = sqlx::query(sql)
                        .execute(&mut *tx)
                        .await
                        .map_err(|error| format!("Failed to clear synthetic data: {error}"))?;
                    rows_removed += res.rows_affected();
                }
            }

            sqlx::query("INSERT INTO entries_fts(entries_fts) VALUES('rebuild')")
                .execute(&mut *tx)
                .await
                .map_err(|error| format!("Failed to rebuild entries_fts: {error}"))?;

            Ok(rows_removed)
        }
        .await;

        let rows_removed = match tx_result {
            Ok(count) => count,
            Err(error) => {
                let _ = tx.rollback().await;
                return Err(error);
            }
        };

        tx.commit()
            .await
            .map_err(|error| format!("Failed to commit reset transaction: {error}"))?;

        let _ = sqlx::query("PRAGMA optimize").execute(&pool).await;

        let root_for_cleanup = paths.root.clone();
        let fixture_images_removed =
            tauri::async_runtime::spawn_blocking(move || remove_fixture_images(&root_for_cleanup))
                .await
                .map_err(|error| format!("Fixture image cleanup worker failed: {error}"))??;

        Ok(DebugResetDatabaseResult {
            mode: normalized_mode,
            rows_removed,
            fixture_images_removed,
            backup_path,
            elapsed_ms: started.elapsed().as_millis(),
        })
    }

    #[allow(dead_code)]
    fn command_symbol_check() {
        let _ = (
            debug_open_devtools,
            debug_inspect_database,
            debug_query_readonly,
            debug_reset_dev_database,
            debug_backup_dev_database,
            debug_list_dev_backups,
            debug_restore_dev_backup,
            debug_delete_dev_backup,
        );
    }
}

// Shared with the fixture generator: the seeder snapshots the live database
// before it deletes a single row, using this exact engine. Returns the
// snapshot path plus how many expired backups were pruned.
#[cfg(debug_assertions)]
pub(crate) async fn snapshot_database_before_write(
    pool: &sqlx::SqlitePool,
    backups_dir: &std::path::Path,
    reason: &str,
) -> Result<(String, usize), String> {
    let (backup, pruned) = implementation::snapshot_database(pool, backups_dir, reason, &[]).await?;
    Ok((backup.path, pruned))
}

// The fixture seeder shares the single destructive-operation lock so a seed
// can never interleave with a reset, restore or concurrent snapshot prune.
#[cfg(debug_assertions)]
pub(crate) use implementation::DEV_DATA_LOCK as dev_data_lock;
