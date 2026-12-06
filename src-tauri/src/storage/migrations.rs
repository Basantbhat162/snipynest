//! Ordered, versioned schema changes for `clips.db`.
//!
//! The schema version lives in SQLite's `PRAGMA user_version`. Step `n` upgrades version
//! `n - 1` to `n` inside one transaction, so a failure leaves the previous version intact.
//! Databases from 1.x report version 0; the baseline step only creates what is missing, so
//! existing history is adopted unchanged.
//!
//! Rules for new steps:
//! - Append. Never edit, reorder or remove a released step.
//! - Keep each step additive where possible (new tables, columns with defaults, indexes).
//! - Keep data paths and legacy identifiers (`com.omnicopy.app`, `OmniCopy`) unchanged.
//!
//! Before upgrading a database that already holds a versioned schema, a consistent copy is
//! written beside it as `clips.db.before-v<N>.bak`, so an unexpected failure is recoverable.
use rusqlite::{Connection, Result};
use std::path::Path;

pub struct Migration {
    pub version: u32,
    pub name: &'static str,
    pub sql: &'static str,
}

const BASELINE: &str = "
    CREATE TABLE IF NOT EXISTS clips (
        id TEXT PRIMARY KEY,
        hash TEXT NOT NULL,
        clip_type TEXT NOT NULL,
        text_content TEXT,
        char_count INTEGER NOT NULL DEFAULT 0,
        byte_size INTEGER NOT NULL DEFAULT 0,
        dimensions TEXT,
        source_app TEXT,
        source_title TEXT,
        created_at TEXT NOT NULL,
        is_pinned INTEGER NOT NULL DEFAULT 0,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT,
        thumbnail TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_clips_hash ON clips(hash);
    CREATE INDEX IF NOT EXISTS idx_clips_created ON clips(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_clips_type ON clips(clip_type);
    CREATE INDEX IF NOT EXISTS idx_clips_pinned ON clips(is_pinned);
    CREATE INDEX IF NOT EXISTS idx_clips_deleted ON clips(is_deleted);
    CREATE INDEX IF NOT EXISTS idx_clips_history_order ON clips(is_deleted, is_pinned DESC, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_clips_capture_order ON clips(is_deleted, created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS image_aliases (original_hash TEXT PRIMARY KEY, normalized_hash TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_image_aliases_normalized ON image_aliases(normalized_hash);
    CREATE VIRTUAL TABLE IF NOT EXISTS clips_fts USING fts5(
        id UNINDEXED,
        text_content,
        source_app,
        source_title
    );
";

/// Every schema step, in order. `version` must equal its position plus one.
pub const MIGRATIONS: &[Migration] = &[Migration { version: 1, name: "baseline", sql: BASELINE }];

pub fn latest(migrations: &[Migration]) -> u32 {
    migrations.last().map_or(0, |step| step.version)
}

pub fn current_version(conn: &Connection) -> Result<u32> {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
}

/// The error shown when an older SnipyNest opens history written by a newer one.
pub fn newer_schema_message(found: u32, supported: u32) -> String {
    format!(
        "This clipboard history was saved by a newer SnipyNest (schema {found}; this version understands {supported}). \
         Install the newer SnipyNest to keep using it. Nothing was changed."
    )
}

/// Brings `conn` to the latest version. Returns the version it started from.
/// `backup_dir` names where `clips.db` lives; `None` (in-memory or tests) skips the copy.
pub fn migrate(conn: &mut Connection, migrations: &[Migration], backup_dir: Option<&Path>) -> Result<u32> {
    debug_assert!(migrations.iter().enumerate().all(|(index, step)| step.version as usize == index + 1));
    let start = current_version(conn)?;
    let target = latest(migrations);
    if start > target {
        return Err(rusqlite::Error::ToSqlConversionFailure(newer_schema_message(start, target).into()));
    }
    if start == target {
        return Ok(start);
    }
    if start >= 1 {
        if let Some(dir) = backup_dir {
            let copy = dir.join(format!("clips.db.before-v{target}.bak"));
            let _ = std::fs::remove_file(&copy);
            conn.execute("VACUUM INTO ?1", [copy.to_string_lossy()])?;
        }
    }
    for step in migrations.iter().filter(|step| step.version > start) {
        let transaction = conn.transaction()?;
        transaction.execute_batch(step.sql)?;
        // user_version is stored in the database header, so it commits with the step.
        transaction.pragma_update(None, "user_version", step.version)?;
        transaction.commit()?;
    }
    Ok(start)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    fn temp_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("snipynest-migrate-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn steps_are_numbered_in_order() {
        for (index, step) in MIGRATIONS.iter().enumerate() {
            assert_eq!(step.version as usize, index + 1, "{}", step.name);
        }
    }

    #[test]
    fn fresh_database_reaches_latest_version() {
        let mut conn = Connection::open_in_memory().unwrap();
        assert_eq!(migrate(&mut conn, MIGRATIONS, None).unwrap(), 0);
        assert_eq!(current_version(&conn).unwrap(), latest(MIGRATIONS));
        // Running again is a no-op.
        assert_eq!(migrate(&mut conn, MIGRATIONS, None).unwrap(), latest(MIGRATIONS));
    }

    #[test]
    fn unversioned_1x_history_is_adopted_unchanged() {
        let mut conn = Connection::open_in_memory().unwrap();
        // A 1.x database: tables exist, user_version is 0.
        conn.execute_batch(BASELINE).unwrap();
        conn.execute(
            "INSERT INTO clips (id,hash,clip_type,text_content,created_at) VALUES ('legacy','h','text','kept','2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        migrate(&mut conn, MIGRATIONS, None).unwrap();
        let text: String = conn.query_row("SELECT text_content FROM clips WHERE id='legacy'", [], |r| r.get(0)).unwrap();
        assert_eq!(text, "kept");
        assert_eq!(current_version(&conn).unwrap(), 1);
    }

    #[test]
    fn upgrades_back_up_first_and_a_failed_step_keeps_the_previous_version() {
        let dir = temp_dir();
        let path = dir.join("clips.db");
        let mut conn = Connection::open(&path).unwrap();
        migrate(&mut conn, MIGRATIONS, Some(&dir)).unwrap();
        conn.execute("INSERT INTO settings (key,value) VALUES ('k','v')", []).unwrap();
        // No copy is made for a fresh database.
        assert!(!dir.join("clips.db.before-v1.bak").exists());

        let good = Migration { version: 2, name: "add column", sql: "ALTER TABLE settings ADD COLUMN note TEXT;" };
        let bad = Migration { version: 3, name: "broken", sql: "ALTER TABLE missing_table ADD COLUMN x TEXT;" };
        let steps = [Migration { version: 1, name: "baseline", sql: BASELINE }, good, bad];
        assert!(migrate(&mut conn, &steps, Some(&dir)).is_err());
        // Step 2 committed; step 3 rolled back as a whole.
        assert_eq!(current_version(&conn).unwrap(), 2);
        let backup = Connection::open(dir.join("clips.db.before-v3.bak")).unwrap();
        assert_eq!(current_version(&backup).unwrap(), 1);
        let value: String = backup.query_row("SELECT value FROM settings WHERE key=?1", params!["k"], |r| r.get(0)).unwrap();
        assert_eq!(value, "v");
        drop((conn, backup));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn newer_history_is_refused_without_changes() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", 99).unwrap();
        let error = migrate(&mut conn, MIGRATIONS, None).unwrap_err().to_string();
        assert!(error.contains("newer SnipyNest"), "{error}");
        assert_eq!(current_version(&conn).unwrap(), 99);
    }
}
