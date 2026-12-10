use chrono::Utc;
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension, Result};
use std::path::Path;
use std::sync::Arc;
use uuid::Uuid;

use super::blob::BlobStore;
use super::model::{Clip, ClipFilter, ClipType, StorageStats};

/// Library kinds: one stored type, "capture" for images, PDFs and recordings, or "words" for
/// text and code together (the Library's Text view).
pub(crate) fn valid_kind(kind: &str) -> bool {
    matches!(kind, "text" | "image" | "link" | "code" | "file" | "video" | "capture" | "words")
}

/// The SQL test for a kind bound at parameter `n`; a NULL kind matches everything.
pub(crate) fn kind_condition(n: usize) -> String {
    format!("(?{n} IS NULL OR clip_type = ?{n} OR (?{n} = 'capture' AND clip_type IN ('image','file','video')) OR (?{n} = 'words' AND clip_type IN ('text','code')))")
}

/// SQL condition: the text bound to `?param` occurs in any of `columns`, literally and
/// ignoring case. Queries of three or more characters use the trigram index (Unicode case
/// folding, no scan of clip text); shorter ones, which a trigram cannot match, scan with
/// ASCII case folding as before.
pub(crate) fn search_condition(param: usize, columns: &[&str]) -> String {
    let scan = columns.iter()
        .map(|column| format!("instr(lower(COALESCE({column}, '')), lower(?{param})) > 0"))
        .collect::<Vec<_>>()
        .join(" OR ");
    // A quoted FTS5 string is a literal phrase; doubling quotes escapes them.
    format!(
        "(CASE WHEN length(?{param}) >= 3 THEN search_key IN (SELECT rowid FROM clips_search WHERE clips_search MATCH          '{{{cols}}} : \"' || replace(?{param}, '\"', '\"\"') || '\"') ELSE ({scan}) END)",
        cols = columns.join(" "),
    )
}

/// Deleted rows are zeroed (`secure_delete`), the search index drops deleted text at once
/// (FTS5 `secure-delete`), and freed pages can be returned to the file system
/// (incremental auto-vacuum). Switching an older file to incremental vacuum rebuilds it once.
fn prepare_real_deletion(conn: &Connection) -> Result<()> {
    conn.execute("INSERT INTO clips_search(clips_search, rank) VALUES('secure-delete', 1)", [])?;
    let mode: i64 = conn.query_row("PRAGMA auto_vacuum", [], |row| row.get(0))?;
    if mode != 2 {
        conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL; VACUUM;")?;
    }
    Ok(())
}

/// After deleting clips: return freed pages to the file system and fold the write-ahead
/// log back into the database, so deleted text does not linger in `clips.db-wal`.
fn release_deleted(conn: &Connection) {
    if let Ok(mut statement) = conn.prepare("PRAGMA incremental_vacuum") {
        if let Ok(mut rows) = statement.query([]) {
            while let Ok(Some(_)) = rows.next() {}
        }
    }
    let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
}

/// Files of the recordings named by the rows matching `condition`, read before those rows
/// are deleted.
fn recordings_named(conn: &Connection, condition: &str, values: impl rusqlite::Params) -> Result<Vec<String>> {
    let mut statement = conn.prepare(&format!(
        "SELECT DISTINCT media_path FROM clips WHERE clip_type = 'video' AND media_path IS NOT NULL AND ({condition})"
    ))?;
    let paths = statement.query_map(values, |row| row.get(0))?.collect::<Result<_>>();
    paths
}

/// Of `paths`, the files no remaining Clip names, after rows were deleted.
fn unclaimed(conn: &Connection, paths: Vec<String>) -> Vec<std::path::PathBuf> {
    paths
        .into_iter()
        .filter(|path| conn.query_row("SELECT COUNT(*) FROM clips WHERE media_path = ?1", params![path], |row| row.get::<_, i64>(0)).is_ok_and(|count| count == 0))
        .map(std::path::PathBuf::from)
        .collect()
}

pub(crate) fn remove_upgrade_backups(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with("clips.db.before-v") && name.ends_with(".bak") {
            let _ = super::erase::shred_file(&entry.path());
        }
    }
}

/// A finished recording to add to the Library.
pub struct NewVideo<'a> {
    pub path: &'a Path,
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
    pub bytes: u64,
    pub poster_png: Option<&'a [u8]>,
    pub source_app: Option<&'a str>,
    pub source_title: Option<&'a str>,
}

pub struct Database {
    pub(super) conn: Arc<Mutex<Connection>>,
    /// A second, read-only connection for the list, counts and image lookups. With WAL it
    /// never waits for a save, a delete or Empty Trash on `conn`.
    reader: Arc<Mutex<Connection>>,
    blob_store: BlobStore,
    /// Off by default: window titles can name private documents and chats.
    save_titles: std::sync::atomic::AtomicBool,
}

impl Database {
    pub fn new<P: AsRef<Path>>(db_path: P, blob_dir: P) -> Result<Self> {
        let blob_store = BlobStore::new(blob_dir)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;

        let mut conn = Connection::open(db_path.as_ref())?;

        // Performance PRAGMAs
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA temp_store = MEMORY;
             PRAGMA cache_size = -8192;
             PRAGMA secure_delete = ON;",
        )?;

        // Versioned schema: see storage/migrations.rs for the rules.
        let found = super::migrations::migrate(&mut conn, super::migrations::MIGRATIONS, db_path.as_ref().parent())?;
        prepare_real_deletion(&conn)?;
        // An upgrade backup is kept for one run; a later start that needed no upgrade removes it.
        if found == super::migrations::latest(super::migrations::MIGRATIONS) {
            if let Some(dir) = db_path.as_ref().parent() {
                remove_upgrade_backups(dir);
            }
        }

        let reader = Connection::open_with_flags(
            db_path.as_ref(),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        reader.execute_batch("PRAGMA temp_store = MEMORY; PRAGMA cache_size = -4096;")?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
            reader: Arc::new(Mutex::new(reader)),
            blob_store,
            save_titles: std::sync::atomic::AtomicBool::new(false),
        };

        Ok(db)
    }

    /// Whether new clips keep the source window's title. Turning it off also removes the
    /// titles already stored, so the setting means what it says.
    pub fn set_save_window_titles(&self, on: bool) -> Result<usize> {
        self.save_titles.store(on, std::sync::atomic::Ordering::SeqCst);
        if on {
            return Ok(0);
        }
        let conn = self.conn.lock();
        let cleared = conn.execute("UPDATE clips SET source_title = NULL WHERE source_title IS NOT NULL", [])?;
        if cleared > 0 {
            release_deleted(&conn);
        }
        Ok(cleared)
    }

    /// Erase all data: every clip (Trash included) and every stored image, preview and PDF.
    /// The database file is rebuilt so no deleted page remains; settings are kept.
    /// Returns the number of clips and files removed.
    pub fn erase_all(&self) -> Result<(usize, usize)> {
        let conn = self.conn.lock();
        let recordings = recordings_named(&conn, "1 = 1", [])?;
        let clips = conn.execute("DELETE FROM clips", [])?;
        // Picture hashes too: they would still tell which pictures were once saved.
        conn.execute_batch("DELETE FROM image_aliases; DELETE FROM pdf_pictures;")?;
        conn.execute("INSERT INTO clips_search(clips_search) VALUES('optimize')", [])?;
        conn.execute_batch("VACUUM;")?;
        release_deleted(&conn);
        // Files go while the lock is held, so a copy arriving now cannot lose its image.
        let files = self.blob_store.erase_all().map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        let recordings = unclaimed(&conn, recordings);
        drop(conn);
        // Recordings are the person's own files: they go to the Recycle Bin, not the shredder.
        let recycled = super::recycle::recycle(&recordings);
        Ok((clips, files + recycled))
    }

    fn title_to_store<'a>(&self, title: Option<&'a str>) -> Option<&'a str> {
        title.filter(|_| self.save_titles.load(std::sync::atomic::Ordering::SeqCst))
    }

    /// Insert or update a text clip (deduplicated by SHA-256)
    pub fn insert_text(
        &self,
        text: &str,
        clip_type: ClipType,
        source_app: Option<&str>,
        source_title: Option<&str>,
    ) -> Result<Clip> {
        let source_title = self.title_to_store(source_title);
        if text.trim().is_empty() || text.len() > 4 * 1024 * 1024 {
            return Err(rusqlite::Error::InvalidQuery);
        }

        let trimmed = text;

        let hash = BlobStore::compute_hash(trimmed.as_bytes());
        let conn = self.conn.lock();

        // Check if identical active clip exists recently
        let existing: Option<String> = conn
            .query_row(
                "SELECT id FROM clips WHERE hash = ?1 AND is_deleted = 0 ORDER BY created_at DESC LIMIT 1",
                params![hash],
                |row| row.get(0),
            )
            .ok();

        let now = Utc::now().to_rfc3339();

        if let Some(existing_id) = existing {
            // Bump timestamp of existing clip to top of history
            conn.execute(
                "UPDATE clips SET created_at = ?1, source_app = ?3, source_title = ?4 WHERE id = ?2",
                params![now, existing_id, source_app, source_title],
            )?;

            drop(conn);
            return self
                .get_clip(&existing_id)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows);
        }

        let id = Uuid::new_v4().to_string();
        let char_count = trimmed.chars().count();
        let byte_size = trimmed.len();

        conn.execute(
            "INSERT INTO clips (
                id, hash, clip_type, text_content, char_count, byte_size,
                dimensions, source_app, source_title, created_at, is_pinned,
                is_deleted, deleted_at, thumbnail
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9, 0, 0, NULL, NULL)",
            params![
                id,
                hash,
                clip_type.as_str(),
                trimmed,
                char_count,
                byte_size,
                source_app,
                source_title,
                now
            ],
        )?;

        Ok(Clip {
            id,
            hash,
            clip_type,
            text_content: Some(trimmed.to_string()),
            char_count,
            byte_size,
            dimensions: None,
            source_app: source_app.map(|s| s.to_string()),
            source_title: source_title.map(|s| s.to_string()),
            created_at: now,
            is_pinned: false,
            is_deleted: false,
            deleted_at: None,
            thumbnail: None,
            file_path: None,
            duration_ms: None,
        })
    }

    /// Insert or update an image clip (deduplicated by SHA-256)
    pub fn insert_image(
        &self,
        bytes: &[u8],
        source_app: Option<&str>,
        source_title: Option<&str>,
    ) -> Result<Clip> {
        let source_title = self.title_to_store(source_title);
        // Exact clipboard restores need no PNG encode, thumbnail or blob write.
        let input_hash=BlobStore::compute_hash(bytes);
        let existing={
            let conn=self.conn.lock();
            conn.query_row("SELECT id FROM clips WHERE clip_type='image' AND is_deleted=0 AND (hash=?1 OR hash IN (SELECT normalized_hash FROM image_aliases WHERE original_hash=?1)) ORDER BY created_at DESC LIMIT 1",params![input_hash],|row|row.get::<_,String>(0)).optional()?
        };
        if let Some(id)=existing {
            if self.get_clip(&id)?.is_some_and(|clip|!clip.is_deleted && clip.file_path.is_some()) &&
                self.conn.lock().execute("UPDATE clips SET created_at=?1,source_app=?2,source_title=?3 WHERE id=?4 AND is_deleted=0",params![Utc::now().to_rfc3339(),source_app,source_title,id])?==1 {
                return self.get_clip(&id)?.ok_or(rusqlite::Error::QueryReturnedNoRows);
            }
        }
        let (hash, dimensions, thumbnail) = self
            .blob_store
            .save_image(bytes)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;

        let conn = self.conn.lock();

        // Old image blobs retain their original hash/path. Remember normalized
        // identities separately rather than rewriting originals or deleting history.
        let mut existing: Option<String> = conn
            .query_row(
                "SELECT id FROM clips WHERE clip_type='image' AND is_deleted=0 AND (hash=?1 OR hash IN (SELECT original_hash FROM image_aliases WHERE normalized_hash=?1)) ORDER BY created_at DESC LIMIT 1",
                params![hash],
                |row| row.get(0),
            )
            .ok();

        // Never hold the history connection while reading/decoding legacy blobs.
        drop(conn);
        if existing.is_none() {
            let candidates = {
                let conn=self.conn.lock();
                let mut query = conn.prepare("SELECT id,hash FROM clips WHERE clip_type='image' AND is_deleted=0 AND dimensions=?1 AND hash NOT IN (SELECT original_hash FROM image_aliases) ORDER BY created_at DESC LIMIT 64")?;
                let rows = query.query_map(params![dimensions], |row| Ok((row.get::<_, String>(0)?,row.get::<_, String>(1)?)))?;
                rows.collect::<Result<Vec<_>>>()?
            };
            for (id, original_hash) in candidates {
                let normalized = std::fs::read(self.blob_store.get_blob_path(&original_hash)).ok().and_then(|bytes| {
                    let image = super::blob::decode_image(&bytes).ok()?.into_rgba8();
                    let mut png = std::io::Cursor::new(Vec::new());
                    image.write_to(&mut png, image::ImageFormat::Png).ok()?;
                    Some(BlobStore::compute_hash(png.get_ref()))
                });
                if let Some(normalized) = normalized {
                    self.conn.lock().execute("INSERT OR REPLACE INTO image_aliases VALUES (?1,?2)", params![original_hash, normalized])?;
                    if normalized == hash { existing = Some(id); break; }
                }
            }
        }

        let conn=self.conn.lock();
        if let Some(id)=existing.as_ref() {
            if !conn.query_row("SELECT EXISTS(SELECT 1 FROM clips WHERE id=?1 AND is_deleted=0)",params![id],|row|row.get::<_,bool>(0))? {existing=None;}
        }
        // The picture of a saved Companion PDF, copied again by another app: the PDF comes
        // to the top; the picture is not saved a second time.
        if existing.is_none() {
            let pdf: Option<String> = conn.query_row(
                "SELECT c.id FROM pdf_pictures p JOIN clips c ON c.hash=p.pdf_hash AND c.clip_type='file' AND c.is_deleted=0 WHERE p.image_hash=?1 ORDER BY c.created_at DESC LIMIT 1",
                params![hash], |row| row.get(0)).optional()?;
            if let Some(id) = pdf {
                let unused = !conn.query_row("SELECT EXISTS(SELECT 1 FROM clips WHERE hash=?1)", params![hash], |row| row.get::<_, bool>(0))?;
                conn.execute("UPDATE clips SET created_at=?1 WHERE id=?2", params![Utc::now().to_rfc3339(), id])?;
                drop(conn);
                if unused { let _ = self.blob_store.delete_blob(&hash); }
                return self.get_clip(&id)?.ok_or(rusqlite::Error::QueryReturnedNoRows);
            }
        }
        if input_hash!=hash {conn.execute("INSERT OR REPLACE INTO image_aliases VALUES (?1,?2)",params![input_hash,hash])?;}
        // Its stored PNG is already normalized: say so, or the next image of the same size
        // decodes and re-encodes it to find out.
        conn.execute("INSERT OR IGNORE INTO image_aliases VALUES (?1,?1)",params![hash])?;
        // An editor can save concurrently with clipboard ingestion.
        if existing.is_none() {existing=conn.query_row("SELECT id FROM clips WHERE clip_type='image' AND is_deleted=0 AND hash=?1 ORDER BY created_at DESC LIMIT 1",params![hash],|row|row.get(0)).optional()?;}
        let now = Utc::now().to_rfc3339();

        if let Some(existing_id) = existing {
            // Bump timestamp
            conn.execute(
                "UPDATE clips SET created_at = ?1, source_app = ?3, source_title = ?4 WHERE id = ?2",
                params![now, existing_id, source_app, source_title],
            )?;

            drop(conn);
            return self
                .get_clip(&existing_id)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows);
        }

        let id = Uuid::new_v4().to_string();
        let byte_size = std::fs::metadata(self.blob_store.get_blob_path(&hash))
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?
            .len() as usize;

        conn.execute(
            "INSERT INTO clips (
                id, hash, clip_type, text_content, char_count, byte_size,
                dimensions, source_app, source_title, created_at, is_pinned,
                is_deleted, deleted_at, thumbnail
            ) VALUES (?1, ?2, 'image', NULL, 0, ?3, ?4, ?5, ?6, ?7, 0, 0, NULL, ?8)",
            params![
                id,
                hash,
                byte_size,
                dimensions,
                source_app,
                source_title,
                now,
                thumbnail
            ],
        )?;

        let file_path = Some(
            self.blob_store
                .get_blob_path(&hash)
                .to_string_lossy()
                .to_string(),
        );

        Ok(Clip {
            id,
            hash,
            clip_type: ClipType::Image,
            text_content: None,
            char_count: 0,
            byte_size,
            dimensions,
            source_app: source_app.map(|s| s.to_string()),
            source_title: source_title.map(|s| s.to_string()),
            created_at: now,
            is_pinned: false,
            is_deleted: false,
            deleted_at: None,
            thumbnail,
            file_path,
            duration_ms: None,
        })
    }

    /// Remembers the picture that came with a saved PDF, so a later copy of that picture by
    /// another app brings the PDF back instead of saving the picture as a new clip.
    pub fn remember_pdf_picture(&self, pdf_hash: &str, png: &[u8]) -> Result<()> {
        let image_hash = BlobStore::normalized_hash(png).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        self.conn.lock().execute("INSERT OR REPLACE INTO pdf_pictures VALUES (?1,?2)", params![image_hash, pdf_hash])?;
        Ok(())
    }

    /// Store PDFs from the explicit Companion clipboard format, never filesystem paths.
    pub fn insert_pdf(
        &self,
        bytes: &[u8],
        preview: Option<&[u8]>,
        source_app: Option<&str>,
        source_title: Option<&str>,
    ) -> Result<Clip> {
        let source_title = self.title_to_store(source_title);
        use base64::Engine;
        let thumbnail = preview.and_then(|png| {
            let image = super::blob::decode_image(png).ok()?.thumbnail(384, 384);
            let mut output = std::io::Cursor::new(Vec::new());
            image.write_to(&mut output, image::ImageFormat::Png).ok()?;
            Some(format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(output.into_inner())
            ))
        });
        let hash = self
            .blob_store
            .save_pdf(bytes)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        let conn = self.conn.lock();
        let existing: Option<String> = conn
            .query_row(
                "SELECT id FROM clips WHERE hash=?1 AND clip_type='file' AND is_deleted=0 LIMIT 1",
                params![hash],
                |row| row.get(0),
            )
            .optional()?;
        let id = existing
            .clone()
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let now = Utc::now().to_rfc3339();
        if existing.is_some() {
            conn.execute(
                "UPDATE clips SET created_at=?1, source_app=?2, source_title=?3 WHERE id=?4",
                params![now, source_app, source_title, id],
            )?;
        } else {
            conn.execute("INSERT INTO clips (id,hash,clip_type,text_content,byte_size,source_app,source_title,created_at,thumbnail) VALUES (?1,?2,'file','Webpage.pdf',?3,?4,?5,?6,?7)", params![id, hash, bytes.len(), source_app, source_title, now, thumbnail])?;
        }
        drop(conn);
        self.get_clip(&id)?
            .ok_or(rusqlite::Error::QueryReturnedNoRows)
    }

    /// Adds a recording kept at `video.path` (or brings an existing Clip for that file back to
    /// the top). The file stays where it is; the Clip names it, its size, length and a poster.
    pub fn insert_video(&self, video: &NewVideo) -> Result<Clip> {
        use base64::Engine;
        use sha2::{Digest, Sha256};
        let path = video.path.to_string_lossy().to_string();
        let name = video.path.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_else(|| path.clone());
        // An identity for the recording, not its contents: hashing a long video would cost
        // seconds of disk reads for nothing.
        let hash = format!("{:x}", Sha256::new().chain_update(b"video\0").chain_update(path.as_bytes()).chain_update(video.bytes.to_le_bytes()).chain_update(video.duration_ms.to_le_bytes()).finalize());
        let thumbnail = video.poster_png.and_then(|png| {
            let image = super::blob::decode_image(png).ok()?.thumbnail(384, 384);
            let mut output = std::io::Cursor::new(Vec::new());
            image.write_to(&mut output, image::ImageFormat::Png).ok()?;
            Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(output.into_inner())))
        });
        let dimensions = format!("{}x{}", video.width, video.height);
        let source_title = self.title_to_store(video.source_title);
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock();
        let existing: Option<String> = conn
            .query_row("SELECT id FROM clips WHERE clip_type='video' AND is_deleted=0 AND media_path=?1 LIMIT 1", params![path], |row| row.get(0))
            .optional()?;
        let id = existing.clone().unwrap_or_else(|| Uuid::new_v4().to_string());
        if existing.is_some() {
            conn.execute(
                "UPDATE clips SET hash=?1, byte_size=?2, dimensions=?3, created_at=?4, thumbnail=COALESCE(?5, thumbnail), duration_ms=?6, source_app=?7, source_title=?8 WHERE id=?9",
                params![hash, video.bytes as i64, dimensions, now, thumbnail, video.duration_ms as i64, video.source_app, source_title, id],
            )?;
        } else {
            conn.execute(
                "INSERT INTO clips (id, hash, clip_type, text_content, char_count, byte_size, dimensions, source_app, source_title, created_at, thumbnail, media_path, duration_ms)
                 VALUES (?1, ?2, 'video', ?3, 0, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![id, hash, name, video.bytes as i64, dimensions, video.source_app, source_title, now, thumbnail, path, video.duration_ms as i64],
            )?;
        }
        drop(conn);
        self.get_clip(&id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
    }

    /// Whether any video Clip (in Trash too) names this file.
    pub fn knows_video_file(&self, path: &std::path::Path) -> Result<bool> {
        self.reader
            .lock()
            .query_row("SELECT 1 FROM clips WHERE clip_type = 'video' AND media_path = ?1 LIMIT 1", params![path.to_string_lossy()], |_| Ok(()))
            .optional()
            .map(|found| found.is_some())
    }

    /// The file of a video Clip (in Trash too), for playback; `None` for other Clips.
    pub fn video_file(&self, id: &str) -> Result<Option<std::path::PathBuf>> {
        self.reader
            .lock()
            .query_row("SELECT media_path FROM clips WHERE id = ?1 AND clip_type = 'video'", params![id], |row| row.get::<_, Option<String>>(0))
            .optional()
            .map(|path| path.flatten().map(std::path::PathBuf::from))
    }

    /// Query clips with search and filters
    /// One page of the list: no previews and no file checks (images load through `snipy:`).
    pub fn query_clips(&self, filter: &ClipFilter) -> Result<Vec<Clip>> {
        self.list(filter, false)
    }

    /// The list with stored previews and file paths, for arrival checks at startup.
    pub fn query_clips_with_previews(&self, filter: &ClipFilter) -> Result<Vec<Clip>> {
        self.list(filter, true)
    }

    fn list(&self, filter: &ClipFilter, previews: bool) -> Result<Vec<Clip>> {
        let conn = self.reader.lock();

        let is_trash = filter.trash_only.unwrap_or(false);
        let limit = filter.limit.unwrap_or(50).clamp(1, 200);
        let offset = filter.offset.unwrap_or(0);

        let clip_type = filter.clip_type.as_deref().filter(|t| *t != "all");
        if clip_type.is_some_and(|t| !valid_kind(t)) {
            return Err(rusqlite::Error::InvalidQuery);
        }
        let search = filter
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let order = if clip_type == Some("capture") { "created_at DESC, id DESC" } else { "is_pinned DESC, created_at DESC, id DESC" };
        let query = format!(
            "SELECT id, hash, clip_type, substr(text_content, 1, 4096), char_count, byte_size,
                    dimensions, source_app, source_title, created_at, is_pinned,
                    is_deleted, deleted_at, {thumbnail}, duration_ms, media_path
             FROM clips WHERE is_deleted = ?1
                AND {kind}
                AND (?3 = 0 OR is_pinned = 1)
                AND (?4 IS NULL OR {search})
             ORDER BY {order} LIMIT ?5 OFFSET ?6",
            kind = kind_condition(2),
            search = search_condition(4, &["text_content", "source_app", "source_title"]),
            thumbnail = if previews { "thumbnail" } else { "NULL" },
        );

        let mut stmt = conn.prepare(&query)?;
        let clip_iter = stmt.query_map(
            params![
                is_trash,
                clip_type,
                filter.pinned_only.unwrap_or(false),
                search,
                limit as i64,
                i64::try_from(offset).map_err(|_| rusqlite::Error::InvalidQuery)?
            ],
            |row| {
                let clip_type_str: String = row.get(2)?;
                let clip_type = ClipType::from_str(&clip_type_str);
                let hash: String = row.get(1)?;
                let file_path = if previews && clip_type == ClipType::Video {
                    row.get::<_, Option<String>>(15)?.filter(|path| Path::new(path).is_file())
                } else if previews && matches!(clip_type, ClipType::Image | ClipType::File) {
                    let p = if clip_type == ClipType::File {
                        self.blob_store.get_pdf_path(&hash)
                    } else {
                        self.blob_store.get_blob_path(&hash)
                    };
                    if p.exists() {
                        Some(p.to_string_lossy().to_string())
                    } else {
                        None
                    }
                } else {
                    None
                };

                Ok(Clip {
                    id: row.get(0)?,
                    hash,
                    clip_type,
                    text_content: row.get(3)?,
                    char_count: row.get(4)?,
                    byte_size: row.get(5)?,
                    dimensions: row.get(6)?,
                    source_app: row.get(7)?,
                    source_title: row.get(8)?,
                    created_at: row.get(9)?,
                    is_pinned: row.get::<_, i32>(10)? == 1,
                    is_deleted: row.get::<_, i32>(11)? == 1,
                    deleted_at: row.get(12)?,
                    thumbnail: row.get(13)?,
                    file_path,
                    duration_ms: row.get::<_, Option<i64>>(14)?.map(|ms| ms.max(0) as u64),
                })
            },
        )?;

        let mut clips = Vec::new();
        for clip in clip_iter {
            clips.push(clip?);
        }

        Ok(clips)
    }

    /// How many clips match a filter, without loading them: the Library's header count.
    pub fn count_clips(&self, filter: &ClipFilter) -> Result<usize> {
        let conn = self.reader.lock();
        let clip_type = filter.clip_type.as_deref().filter(|t| *t != "all");
        if clip_type.is_some_and(|t| !valid_kind(t)) {
            return Err(rusqlite::Error::InvalidQuery);
        }
        let search = filter.search.as_deref().map(str::trim).filter(|s| !s.is_empty());
        conn.query_row(
            &format!(
                "SELECT COUNT(*) FROM clips WHERE is_deleted = ?1 AND {kind}
                    AND (?3 = 0 OR is_pinned = 1) AND (?4 IS NULL OR {search})",
                kind = kind_condition(2),
                search = search_condition(4, &["text_content", "source_app", "source_title"]),
            ),
            params![filter.trash_only.unwrap_or(false), clip_type, filter.pinned_only.unwrap_or(false), search],
            |row| row.get(0),
        )
    }

    /// Position in the unfiltered History order, without loading preceding payloads.
    pub fn locate_clip(&self, id: &str, trash: bool) -> Result<Option<usize>> {
        let conn = self.reader.lock();
        conn.query_row(
            "SELECT (SELECT COUNT(*) FROM clips c WHERE c.is_deleted=t.is_deleted AND
             (c.is_pinned>t.is_pinned OR (c.is_pinned=t.is_pinned AND
             (c.created_at>t.created_at OR (c.created_at=t.created_at AND c.id>t.id)))))
             FROM clips t WHERE t.id=?1 AND t.is_deleted=?2",
            params![id, trash], |row| row.get(0),
        ).optional()
    }

    /// Type and hash only, for the media protocol: no text, paths or previews.
    pub fn media_source(&self, id: &str) -> Result<Option<(ClipType, String)>> {
        self.reader
            .lock()
            .query_row("SELECT clip_type, hash FROM clips WHERE id = ?1", params![id], |row| {
                Ok((ClipType::from_str(&row.get::<_, String>(0)?), row.get(1)?))
            })
            .optional()
    }

    /// The preview stored when the Clip was captured (a PNG data URL), including in Trash.
    pub fn stored_thumbnail(&self, id: &str) -> Result<Option<String>> {
        self.reader
            .lock()
            .query_row("SELECT thumbnail FROM clips WHERE id = ?1", params![id], |row| row.get(0))
            .optional()
            .map(Option::flatten)
    }

    /// Retrieve a single clip by ID
    pub fn get_clip(&self, id: &str) -> Result<Option<Clip>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, hash, clip_type, text_content, char_count, byte_size,
                    dimensions, source_app, source_title, created_at, is_pinned,
                    is_deleted, deleted_at, thumbnail, duration_ms, media_path
             FROM clips WHERE id = ?1",
        )?;

        let clip = stmt
            .query_row(params![id], |row| {
                let clip_type_str: String = row.get(2)?;
                let clip_type = ClipType::from_str(&clip_type_str);
                let hash: String = row.get(1)?;
                let file_path = if clip_type == ClipType::Video {
                    // The recording itself, while it is still where it was saved.
                    row.get::<_, Option<String>>(15)?.filter(|path| Path::new(path).is_file())
                } else if matches!(clip_type, ClipType::Image | ClipType::File) {
                    let p = if clip_type == ClipType::File {
                        self.blob_store.get_pdf_path(&hash)
                    } else {
                        self.blob_store.get_blob_path(&hash)
                    };
                    if p.exists() {
                        Some(p.to_string_lossy().to_string())
                    } else {
                        None
                    }
                } else {
                    None
                };

                Ok(Clip {
                    id: row.get(0)?,
                    hash,
                    clip_type,
                    text_content: row.get(3)?,
                    char_count: row.get(4)?,
                    byte_size: row.get(5)?,
                    dimensions: row.get(6)?,
                    source_app: row.get(7)?,
                    source_title: row.get(8)?,
                    created_at: row.get(9)?,
                    is_pinned: row.get::<_, i32>(10)? == 1,
                    is_deleted: row.get::<_, i32>(11)? == 1,
                    deleted_at: row.get(12)?,
                    thumbnail: row.get(13)?,
                    file_path,
                    duration_ms: row.get::<_, Option<i64>>(14)?.map(|ms| ms.max(0) as u64),
                })
            })
            .optional()?;

        Ok(clip)
    }

    /// Toggle pinned status of a clip
    pub fn toggle_pin(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE clips SET is_pinned = CASE WHEN is_pinned = 1 THEN 0 ELSE 1 END WHERE id = ?1",
            params![id],
        )?;

        let is_pinned: i32 = conn.query_row(
            "SELECT is_pinned FROM clips WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )?;

        Ok(is_pinned == 1)
    }

    /// Soft-delete clip to Trash
    pub fn move_to_trash(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE clips SET is_deleted = 1, deleted_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    }

    /// Restore clip from Trash
    pub fn restore_from_trash(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE clips SET is_deleted = 0, deleted_at = NULL WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }

    /// Permanently delete clip and purge blob if unreferenced
    pub fn delete_permanently(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock();
        let recordings = recordings_named(&conn, "id = ?1", params![id])?;
        let hash: Option<String> = conn
            .query_row("SELECT hash FROM clips WHERE id = ?1", params![id], |row| {
                row.get(0)
            })
            .ok();

        conn.execute("DELETE FROM clips WHERE id = ?1", params![id])?;

        if let Some(h) = hash {
            // Check if any other clip shares this hash
            let count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM clips WHERE hash = ?1",
                params![h],
                |row| row.get(0),
            )?;

            if count == 0 {
                let _ = self.blob_store.delete_blob(&h);
            }
        }
        let recordings = unclaimed(&conn, recordings);
        release_deleted(&conn);
        drop(conn);
        super::recycle::recycle(&recordings);

        Ok(())
    }

    /// Empty entire Trash in batched transaction
    pub fn empty_trash(&self) -> Result<usize> {
        let conn = self.conn.lock();
        let recordings = recordings_named(&conn, "is_deleted = 1", [])?;

        // 1. Identify unreferenced image hashes
        let mut unreferenced_hashes_stmt = conn.prepare(
            "SELECT DISTINCT hash FROM clips
             WHERE is_deleted = 1
               AND hash NOT IN (SELECT hash FROM clips WHERE is_deleted = 0)",
        )?;
        let unreferenced_hashes: Vec<String> = unreferenced_hashes_stmt
            .query_map([], |row| row.get(0))?
            .filter_map(Result::ok)
            .collect();
        drop(unreferenced_hashes_stmt);

        // 3. Batched atomic deletion from SQLite within transaction
        conn.execute("BEGIN IMMEDIATE TRANSACTION", [])?;
        let res = (|| -> Result<usize> {
            let count = conn.execute("DELETE FROM clips WHERE is_deleted = 1", [])?;
            Ok(count)
        })();

        match res {
            Ok(count) => {
                conn.execute("COMMIT", [])?;
                for hash in &unreferenced_hashes {
                    let _ = self.blob_store.delete_blob(hash);
                }
                let recordings = unclaimed(&conn, recordings);
                release_deleted(&conn);
                drop(conn);
                super::recycle::recycle(&recordings);
                Ok(count)
            }
            Err(e) => {
                let _ = conn.execute("ROLLBACK", []);
                Err(e)
            }
        }
    }

    /// Prune trash items older than specified retention days (default 30 days)
    pub fn prune_old_trash(&self, retention_days: i64) -> Result<usize> {
        let cutoff = (Utc::now() - chrono::Duration::days(retention_days)).to_rfc3339();
        let conn = self.conn.lock();
        let recordings = recordings_named(&conn, "is_deleted = 1 AND deleted_at IS NOT NULL AND deleted_at < ?1", params![cutoff])?;

        // Find candidate unreferenced hashes to remove
        let mut hashes_stmt = conn.prepare(
            "SELECT DISTINCT hash FROM clips
             WHERE is_deleted = 1 AND deleted_at IS NOT NULL AND deleted_at < ?1
               AND hash NOT IN (
                 SELECT hash FROM clips
                 WHERE is_deleted = 0 OR (is_deleted = 1 AND (deleted_at IS NULL OR deleted_at >= ?1))
               )",
        )?;
        let unreferenced_hashes: Vec<String> = hashes_stmt
            .query_map(params![cutoff], |row| row.get(0))?
            .filter_map(Result::ok)
            .collect();
        drop(hashes_stmt);

        conn.execute("BEGIN IMMEDIATE TRANSACTION", [])?;
        let res = (|| -> Result<usize> {

            let count = conn.execute(
                "DELETE FROM clips WHERE is_deleted = 1 AND deleted_at IS NOT NULL AND deleted_at < ?1",
                params![cutoff],
            )?;
            Ok(count)
        })();

        match res {
            Ok(count) => {
                conn.execute("COMMIT", [])?;
                for hash in &unreferenced_hashes {
                    let _ = self.blob_store.delete_blob(hash);
                }
                let recordings = unclaimed(&conn, recordings);
                release_deleted(&conn);
                drop(conn);
                super::recycle::recycle(&recordings);
                Ok(count)
            }
            Err(e) => {
                let _ = conn.execute("ROLLBACK", []);
                Err(e)
            }
        }
    }

    /// Retrieve database storage statistics
    pub fn get_stats(&self) -> Result<StorageStats> {
        let conn = self.reader.lock();

        // One pass. Text counts text, links and code; images and PDFs are counted separately.
        let (total_clips, text_clips, link_clips, image_clips, file_clips, video_clips, pinned_clips, trash_clips, total_bytes) = conn.query_row(
            "SELECT COALESCE(SUM(is_deleted = 0), 0),
                    COALESCE(SUM(is_deleted = 0 AND clip_type NOT IN ('image', 'file', 'video')), 0),
                    COALESCE(SUM(is_deleted = 0 AND clip_type = 'link'), 0),
                    COALESCE(SUM(is_deleted = 0 AND clip_type = 'image'), 0),
                    COALESCE(SUM(is_deleted = 0 AND clip_type = 'file'), 0),
                    COALESCE(SUM(is_deleted = 0 AND clip_type = 'video'), 0),
                    COALESCE(SUM(is_deleted = 0 AND is_pinned = 1), 0),
                    COALESCE(SUM(is_deleted = 1), 0),
                    COALESCE(SUM(byte_size), 0)
             FROM clips",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?)),
        )?;

        Ok(StorageStats {
            total_clips,
            text_clips,
            link_clips,
            image_clips,
            file_clips,
            video_clips,
            pinned_clips,
            trash_clips,
            total_bytes,
        })
    }

    pub fn get_blob_store(&self) -> &BlobStore {
        &self.blob_store
    }

    pub fn load_preferences(&self) -> Result<crate::preferences::Preferences> {
        Ok(self.load_preferences_checked()?.preferences)
    }

    /// Loads the stored settings, repairing any that no longer read. Before a repaired copy can
    /// replace them, the stored text is kept once as `preferences_backup`.
    pub fn load_preferences_checked(&self) -> Result<crate::preferences::Loaded> {
        let value: Option<String> = self
            .conn
            .lock()
            .query_row(
                "SELECT value FROM settings WHERE key = 'preferences'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        let Some(json) = value else {
            return Ok(crate::preferences::Loaded { preferences: Default::default(), repaired: Vec::new() });
        };
        let loaded = crate::preferences::Preferences::load_stored(&json);
        if !loaded.repaired.is_empty() {
            self.conn.lock().execute(
                "INSERT INTO settings(key, value) VALUES ('preferences_backup', ?1) ON CONFLICT(key) DO NOTHING",
                params![json],
            )?;
        }
        Ok(loaded)
    }

    pub fn save_preferences(&self, preferences: &crate::preferences::Preferences) -> Result<()> {
        preferences.validate().map_err(|e| {
            rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::other(e)))
        })?;
        let value = serde_json::to_string(preferences)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        self.conn.lock().execute("INSERT INTO settings(key, value) VALUES ('preferences', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![value])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn repaired_preferences_keep_the_stored_original_as_a_backup() {
        let dir=test_directory();
        let db=Database::new(dir.join("clips.db"),dir.join("blobs")).unwrap();
        let original=r#"{"snipShortcut":"Page Up","padMode":"sometimes"}"#;
        db.conn.lock().execute("INSERT INTO settings(key,value) VALUES ('preferences',?1)", [original]).unwrap();
        let loaded=db.load_preferences_checked().unwrap();
        assert_eq!(loaded.preferences.snip_shortcut,"Page Up");
        db.save_preferences(&loaded.preferences).unwrap();
        // A second repair never replaces the first backup.
        db.conn.lock().execute("UPDATE settings SET value='{\"padMode\":\"never\"}' WHERE key='preferences'", []).unwrap();
        db.load_preferences_checked().unwrap();
        let backup:String=db.conn.lock().query_row("SELECT value FROM settings WHERE key='preferences_backup'",[],|row|row.get(0)).unwrap();
        assert_eq!(backup,original);
        drop(db);let _=std::fs::remove_dir_all(dir);
    }
    #[test]
    fn legacy_preferences_keep_custom_shortcuts_and_paused_capture_when_quick_default_conflicts() {
        let dir=test_directory();
        let db=Database::new(dir.join("clips.db"),dir.join("blobs")).unwrap();
        db.conn.lock().execute("INSERT INTO settings(key,value) VALUES ('preferences',?1)", [r#"{"historyShortcut":"Ctrl+Alt+V","capturePaused":true,"startAtLogin":true}"#]).unwrap();
        let prefs=db.load_preferences().unwrap();
        assert!(prefs.capture_paused&&prefs.start_at_login);
        assert_eq!(prefs.history_shortcut,"Ctrl+Alt+V");
        assert_ne!(prefs.quick_clipboard_shortcut,prefs.history_shortcut);
        assert!(!prefs.replace_win_v);
        drop(db);let _=std::fs::remove_dir_all(dir);
    }

    fn test_directory() -> std::path::PathBuf {
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-data")
            .join(Uuid::new_v4().to_string())
    }

    fn file_contains(path: &std::path::Path, needle: &[u8]) -> bool {
        std::fs::read(path).map(|bytes| bytes.windows(needle.len()).any(|window| window == needle)).unwrap_or(false)
    }

    #[test]
    fn deleted_text_leaves_no_bytes_in_the_database_or_its_log() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let marker = "synthetic-erase-marker-QX7";
        let clip = db.insert_text(&format!("{marker} in a note"), ClipType::Text, None, None).unwrap();
        db.insert_text("a clip that stays", ClipType::Text, None, None).unwrap();
        db.move_to_trash(&clip.id).unwrap();
        db.empty_trash().unwrap();
        for file in ["test.db", "test.db-wal"] {
            assert!(!file_contains(&dir.join(file), marker.as_bytes()), "{file} still holds deleted text");
        }
        let mode: i64 = db.conn.lock().query_row("PRAGMA auto_vacuum", [], |row| row.get(0)).unwrap();
        assert_eq!(mode, 2, "incremental auto-vacuum");
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn erase_all_removes_every_clip_and_image_but_keeps_settings() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let mut preferences = crate::preferences::Preferences::default();
        preferences.ignored_apps = vec!["Signal.exe".into()];
        db.save_preferences(&preferences).unwrap();
        let marker = "synthetic-erase-all-marker-ZK4";
        db.insert_text(marker, ClipType::Text, None, None).unwrap();
        let trashed = db.insert_text("in the trash", ClipType::Text, None, None).unwrap();
        db.move_to_trash(&trashed.id).unwrap();
        let mut png = Vec::new();
        image::RgbaImage::from_pixel(8, 8, image::Rgba([200, 30, 30, 255])).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        db.insert_image(&png, None, None).unwrap();
        let (clips, files) = db.erase_all().unwrap();
        assert_eq!(clips, 3);
        assert!(files >= 1);
        assert_eq!(db.get_stats().unwrap().total_clips + db.get_stats().unwrap().trash_clips, 0);
        assert_eq!(std::fs::read_dir(dir.join("blobs")).unwrap().count(), 0);
        for file in ["test.db", "test.db-wal"] {
            assert!(!file_contains(&dir.join(file), marker.as_bytes()), "{file} still holds erased text");
        }
        assert_eq!(db.load_preferences().unwrap().ignored_apps, vec!["Signal.exe".to_string()]);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn upgrade_backups_are_shredded_on_the_next_start_that_needs_no_upgrade() {
        let dir = test_directory();
        drop(Database::new(&dir.join("clips.db"), &dir.join("blobs")).unwrap());
        let backup = dir.join("clips.db.before-v9.bak");
        std::fs::write(&backup, b"synthetic backup").unwrap();
        drop(Database::new(&dir.join("clips.db"), &dir.join("blobs")).unwrap());
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn window_titles_are_stored_only_when_turned_on_and_turning_off_removes_them() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let hidden = db.insert_text("first", ClipType::Text, Some("notepad.exe"), Some("Salary review.txt")).unwrap();
        assert_eq!(hidden.source_title, None);
        assert_eq!(hidden.source_app.as_deref(), Some("notepad.exe"));
        db.set_save_window_titles(true).unwrap();
        let kept = db.insert_text("second", ClipType::Text, Some("notepad.exe"), Some("Notes.txt")).unwrap();
        assert_eq!(kept.source_title.as_deref(), Some("Notes.txt"));
        assert_eq!(db.set_save_window_titles(false).unwrap(), 1);
        assert_eq!(db.get_clip(&kept.id).unwrap().unwrap().source_title, None);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn history_previews_are_bounded_but_full_clip_text_is_preserved() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let full = "雪".repeat(9000);
        let clip = db.insert_text(&full, ClipType::Text, None, None).unwrap();
        let preview = db.query_clips(&ClipFilter::default()).unwrap();
        assert_eq!(
            preview[0].text_content.as_ref().unwrap().chars().count(),
            4096
        );
        assert_eq!(preview[0].char_count, 9000);
        assert_eq!(
            db.get_clip(&clip.id)
                .unwrap()
                .unwrap()
                .text_content
                .as_deref(),
            Some(full.as_str())
        );
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_pdf_captures_picture_copied_again_by_another_app_is_not_saved_twice() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let encode = |image: image::DynamicImage| { let mut out = std::io::Cursor::new(Vec::new()); image.write_to(&mut out, image::ImageFormat::Png).unwrap(); out.into_inner() };
        let picture = image::RgbaImage::from_fn(40, 30, |x, y| image::Rgba([(x * 6) as u8, (y * 8) as u8, 90, 255]));
        let png = encode(image::DynamicImage::ImageRgba8(picture.clone()));
        let pdf = db.insert_pdf(b"%PDF-1.4\nsynthetic page\n%%EOF\n", Some(&png), Some("brave.exe"), None).unwrap();
        db.remember_pdf_picture(&pdf.hash, &png).unwrap();
        // A terminal re-copies it as a bitmap: same pixels, no alpha, other bytes.
        let again = encode(image::DynamicImage::ImageRgb8(image::DynamicImage::ImageRgba8(picture).into_rgb8()));
        let clip = db.insert_image(&again, Some("WindowsTerminal.exe"), None).unwrap();
        assert_eq!(clip.id, pdf.id, "the PDF comes back to the top");
        assert_eq!(clip.source_app.as_deref(), Some("brave.exe"));
        let images = db.query_clips(&ClipFilter { clip_type: Some("image".into()), search: None, pinned_only: None, trash_only: None, limit: None, offset: None }).unwrap();
        assert!(images.is_empty(), "no second clip for the same picture");
        // A different picture is still saved.
        let other = encode(image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(40, 30, image::Rgba([1, 2, 3, 255]))));
        assert_eq!(db.insert_image(&other, None, None).unwrap().clip_type, ClipType::Image);
        db.erase_all().unwrap();
        let left: i64 = db.conn.lock().query_row("SELECT (SELECT COUNT(*) FROM pdf_pictures) + (SELECT COUNT(*) FROM image_aliases)", [], |row| row.get(0)).unwrap();
        assert_eq!(left, 0, "Erase all leaves no picture hashes");
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn pdf_capture_survives_query_drag_dedup_and_trash_without_sharing_originals() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let bytes = b"%PDF-1.4\nsynthetic document\n%%EOF\n";
        assert!(db.insert_pdf(b"invalid", None, None, None).is_err());
        let pdf = db.insert_pdf(bytes, None, Some("Companion"), None).unwrap();
        assert_eq!(pdf.clip_type, ClipType::File);
        let original = pdf.file_path.clone().unwrap();
        assert_eq!(std::fs::read(&original).unwrap(), bytes);
        assert_eq!(db.insert_pdf(bytes, None, None, None).unwrap().id, pdf.id);
        db.insert_text("pinned", ClipType::Text, None, None)
            .map(|c| db.toggle_pin(&c.id).unwrap())
            .unwrap();
        let clips = db
            .query_clips_with_previews(&ClipFilter {
                clip_type: Some("capture".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(clips.len(), 1);
        assert_eq!(clips[0].file_path.as_deref(), Some(original.as_str()));
        let stager = crate::drag_drop::DragDropStager::new(dir.join("stage"));
        let (paths, text) = stager
            .prepare_native_selection(&db, &[pdf.id.clone()])
            .unwrap();
        assert!(text.is_none());
        assert_eq!(paths[0].extension().unwrap(), "pdf");
        assert_eq!(std::fs::read(&paths[0]).unwrap(), bytes);
        std::fs::write(&paths[0], b"external edit").unwrap();
        assert_eq!(std::fs::read(&original).unwrap(), bytes);
        assert!(crate::drag_drop::native::prepare_payload(&paths, None).is_ok());
        db.move_to_trash(&pdf.id).unwrap();
        assert!(stager
            .prepare_native_selection(&db, &[pdf.id.clone()])
            .is_err());
        db.delete_permanently(&pdf.id).unwrap();
        assert!(!std::path::Path::new(&original).exists());
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn preferences_survive_restart_and_reject_invalid_retention() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let prefs = crate::preferences::Preferences {
            capture_paused: true,
            trash_retention_days: 90,
            start_at_login: false,
            ..Default::default()
        };
        db.save_preferences(&prefs).unwrap();
        assert!(db
            .save_preferences(&crate::preferences::Preferences {
                trash_retention_days: 0,
                ..prefs.clone()
            })
            .is_err());
        drop(db);
        let reopened = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        assert_eq!(reopened.load_preferences().unwrap(), prefs);
        drop(reopened);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn locating_a_search_result_matches_history_order_across_pages_pins_and_trash() {
        let dir=test_directory();
        let db=Database::new(&dir.join("test.db"),&dir.join("blobs")).unwrap();
        for i in 0..205 {
            let clip=db.insert_text(&format!("Synthetic clip {i}"),ClipType::Text,None,None).unwrap();
            db.conn.lock().execute("UPDATE clips SET created_at='2026-01-01T00:00:00Z' WHERE id=?1",params![clip.id]).unwrap();
            if i%31==0 {db.toggle_pin(&clip.id).unwrap();}
            if i%17==0 {db.move_to_trash(&clip.id).unwrap();}
        }
        for trash in [false,true] {
            let mut all=db.query_clips(&ClipFilter{trash_only:Some(trash),limit:Some(200),..Default::default()}).unwrap();
            all.extend(db.query_clips(&ClipFilter{trash_only:Some(trash),limit:Some(200),offset:Some(200),..Default::default()}).unwrap());
            for (index,clip) in all.iter().enumerate(){
                assert_eq!(db.locate_clip(&clip.id,trash).unwrap(),Some(index));
                assert_eq!(db.locate_clip(&clip.id,!trash).unwrap(),None);
            }
        }
        assert_eq!(db.locate_clip("missing",false).unwrap(),None);
        drop(db);std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn text_preserves_whitespace_and_searches_literal_punctuation() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let clip = db
            .insert_text("  50%_done\n", ClipType::Code, None, None)
            .unwrap();
        assert_eq!(clip.text_content.as_deref(), Some("  50%_done\n"));
        db.insert_text("50percentXdone", ClipType::Text, None, None)
            .unwrap();
        let matches = db
            .query_clips(&ClipFilter {
                search: Some("%_".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].id, clip.id);
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn filter_cannot_escape_its_type_and_recopied_clip_updates_source() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let clip = db
            .insert_text("note", ClipType::Text, Some("Old"), None)
            .unwrap();
        let updated = db
            .insert_text("note", ClipType::Text, Some("New"), Some("Title"))
            .unwrap();
        assert_eq!(updated.id, clip.id);
        assert_eq!(updated.source_app.as_deref(), Some("New"));
        assert!(db
            .query_clips(&ClipFilter {
                clip_type: Some("text' OR 1=1 --".into()),
                ..Default::default()
            })
            .is_err());
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn test_insert_and_deduplicate_text() {
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();

        let clip1 = db
            .insert_text("Hello World", ClipType::Text, Some("TestApp"), None)
            .unwrap();
        let clip2 = db
            .insert_text("Hello World", ClipType::Text, Some("TestApp"), None)
            .unwrap();

        assert_eq!(clip1.id, clip2.id);
        assert_eq!(clip1.hash, clip2.hash);

        let clips = db.query_clips(&ClipFilter::default()).unwrap();
        assert_eq!(clips.len(), 1);

        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn test_pin_toggle() {
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();

        let clip = db
            .insert_text("Pinned Note", ClipType::Text, None, None)
            .unwrap();
        assert!(!clip.is_pinned);

        let is_pinned = db.toggle_pin(&clip.id).unwrap();
        assert!(is_pinned);

        let updated = db.get_clip(&clip.id).unwrap().unwrap();
        assert!(updated.is_pinned);

        let is_unpinned = db.toggle_pin(&clip.id).unwrap();
        assert!(!is_unpinned);

        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn identical_rgb_and_rgba_clipboard_images_share_one_clip() {
        use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
        use std::io::Cursor;
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();
        let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(37, 23, Rgb([19, 71, 203])));
        let mut rgb = Cursor::new(Vec::new());
        let mut rgba = Cursor::new(Vec::new());
        image.write_to(&mut rgb, ImageFormat::Png).unwrap();
        DynamicImage::ImageRgba8(image.to_rgba8()).write_to(&mut rgba, ImageFormat::Png).unwrap();
        assert_ne!(rgb.get_ref(), rgba.get_ref());
        let first = db.insert_image(rgb.get_ref(), Some("Lightshot.exe"), None).unwrap();
        let second = db.insert_image(rgba.get_ref(), Some("WindowsTerminal.exe"), None).unwrap();
        assert_eq!(first.id, second.id, "a terminal clipboard rewrite must not duplicate identical pixels");
        assert_eq!(db.query_clips(&ClipFilter::default()).unwrap().len(), 1);
        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn legacy_rgb_original_is_reused_without_rewriting_its_blob_or_id() {
        use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
        use std::io::Cursor;
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();
        let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(37, 23, Rgb([11, 43, 91])));
        let mut rgb = Cursor::new(Vec::new());
        image.write_to(&mut rgb, ImageFormat::Png).unwrap();
        let first = db.insert_image(rgb.get_ref(), Some("Lightshot.exe"), None).unwrap();
        // Seed the pre-normalization representation used by existing installations.
        let legacy_hash = BlobStore::compute_hash(rgb.get_ref());
        let original = db.blob_store.get_blob_path(&legacy_hash);
        std::fs::write(&original, rgb.get_ref()).unwrap();
        db.conn.lock().execute("UPDATE clips SET hash=?1 WHERE id=?2", params![legacy_hash, first.id]).unwrap();
        let mut rgba = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image.to_rgba8()).write_to(&mut rgba, ImageFormat::Png).unwrap();
        let second = db.insert_image(rgba.get_ref(), Some("WindowsTerminal.exe"), None).unwrap();
        assert_eq!(first.id, second.id);
        assert_eq!(legacy_hash, second.hash);
        assert_eq!(std::fs::read(original).unwrap(), *rgb.get_ref());
        assert_eq!(db.query_clips(&ClipFilter::default()).unwrap().len(), 1);
        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn test_trash_and_restore() {
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();

        let clip = db
            .insert_text("Temporary note", ClipType::Text, None, None)
            .unwrap();

        // Move to trash
        db.move_to_trash(&clip.id).unwrap();

        // Query active clips - should be empty
        let active = db
            .query_clips(&ClipFilter {
                trash_only: Some(false),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(active.len(), 0);

        // Query trash clips - should contain it
        let trash = db
            .query_clips(&ClipFilter {
                trash_only: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(trash.len(), 1);
        assert_eq!(trash[0].id, clip.id);

        // Restore
        db.restore_from_trash(&clip.id).unwrap();
        let restored = db
            .query_clips(&ClipFilter {
                trash_only: Some(false),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(restored.len(), 1);

        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn search_is_literal_unicode_case_insensitive_and_follows_edits_and_deletes() {
        let root = test_directory();
        let db = Database::new(&root.join("test.db"), &root.join("blobs")).unwrap();
        db.set_save_window_titles(true).unwrap(); // titles are searched when they are kept
        let ecole = db.insert_text("Rendez-vous à l'ÉCOLE demain", ClipType::Text, Some("Notes".into()), Some("Plan".into())).unwrap();
        let quote = db.insert_text(r#"say "hi" (100%_done)"#, ClipType::Text, None, None).unwrap();
        let search = |q: &str| db.query_clips(&ClipFilter { search: Some(q.into()), ..Default::default() }).unwrap()
            .into_iter().map(|clip| clip.id).collect::<Vec<_>>();
        assert_eq!(search("école"), vec![ecole.id.clone()], "Unicode case folding");
        assert_eq!(search("ndez-v"), vec![ecole.id.clone()], "mid-word substring with punctuation");
        assert_eq!(search("plan"), vec![ecole.id.clone()], "source title");
        assert_eq!(search(r#""hi""#), vec![quote.id.clone()], "quotes are literal");
        assert_eq!(search("%_d"), vec![quote.id.clone()], "LIKE wildcards are literal");
        assert_eq!(search("hi"), vec![quote.id.clone()], "short queries still scan");
        db.delete_permanently(&quote.id).unwrap();
        assert!(search(r#""hi""#).is_empty(), "deleted clips leave the index");
        let next = db.insert_text("another école note", ClipType::Text, None, None).unwrap();
        let mut found = search("ÉCOLE");
        found.sort();
        let mut expected = vec![ecole.id, next.id];
        expected.sort();
        assert_eq!(found, expected);
        drop(db);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_recording_is_a_capture_kept_in_its_own_folder_and_counted_as_a_video() {
        let dir = test_directory();
        let db = Database::new(dir.join("clips.db"), dir.join("blobs")).unwrap();
        let file = dir.join("SnipyNest 2026-12-10 10-00-00.mp4");
        std::fs::write(&file, b"synthetic video").unwrap();
        let poster = image_png(64, 36, [10, 20, 30, 255]);
        let video = |duration_ms| NewVideo { path: &file, width: 1280, height: 720, duration_ms, bytes: 15, poster_png: Some(&poster), source_app: Some("SnipyNest"), source_title: Some("Screen recording") };
        let clip = db.insert_video(&video(1500)).unwrap();
        assert_eq!(clip.clip_type, ClipType::Video);
        assert_eq!(clip.file_path.as_deref(), Some(file.to_string_lossy().as_ref()));
        assert_eq!((clip.duration_ms, clip.dimensions.as_deref(), clip.byte_size), (Some(1500), Some("1280x720"), 15));
        assert_eq!(clip.text_content.as_deref(), Some("SnipyNest 2026-12-10 10-00-00.mp4"));
        assert!(clip.thumbnail.as_deref().is_some_and(|url| url.starts_with("data:image/png;base64,")));
        // The same file again is the same Clip, brought to the top.
        assert_eq!(db.insert_video(&video(1600)).unwrap().id, clip.id);
        for kind in ["video", "capture"] {
            let listed = db.query_clips(&ClipFilter { clip_type: Some(kind.into()), ..Default::default() }).unwrap();
            assert_eq!(listed.iter().map(|clip| clip.id.as_str()).collect::<Vec<_>>(), vec![clip.id.as_str()], "{kind}");
            assert_eq!(listed[0].duration_ms, Some(1600));
        }
        assert!(db.query_clips(&ClipFilter { clip_type: Some("words".into()), ..Default::default() }).unwrap().is_empty());
        let stats = db.get_stats().unwrap();
        assert_eq!((stats.video_clips, stats.text_clips, stats.image_clips, stats.total_clips), (1, 0, 0, 1));
        assert_eq!(db.video_file(&clip.id).unwrap(), Some(file.clone()));
        // Search finds it by its file name; the clipboard popup leaves it out.
        assert_eq!(db.query_clips(&ClipFilter { search: Some("2026-12-10".into()), ..Default::default() }).unwrap().len(), 1);
        assert!(db.quick_clips("", None, false, 0).unwrap().is_empty());
        // A moved or deleted file leaves the Clip without a path.
        std::fs::remove_file(&file).unwrap();
        assert!(db.get_clip(&clip.id).unwrap().unwrap().file_path.is_none());
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_recordings_file_is_released_only_when_no_clip_names_it() {
        let dir = test_directory();
        let db = Database::new(dir.join("clips.db"), dir.join("blobs")).unwrap();
        let (kept, gone) = (dir.join("kept.mp4"), dir.join("gone.mp4"));
        let add = |path: &Path| db.insert_video(&NewVideo { path, width: 64, height: 64, duration_ms: 100, bytes: 1, poster_png: None, source_app: None, source_title: None }).unwrap();
        assert!(!db.knows_video_file(&kept).unwrap());
        let first = add(&kept);
        db.move_to_trash(&first.id).unwrap();
        // A browser recording in Trash is not added again by the Downloads watcher (ADR 0039).
        assert!(db.knows_video_file(&kept).unwrap());
        assert!(!db.knows_video_file(&gone).unwrap());
        let _second = add(&kept); // the same file added again while the first is in Trash
        let third = add(&gone);
        db.move_to_trash(&third.id).unwrap();
        let conn = db.conn.lock();
        let named = recordings_named(&conn, "is_deleted = 1", []).unwrap();
        assert_eq!(named.len(), 2);
        conn.execute("DELETE FROM clips WHERE is_deleted = 1", []).unwrap();
        assert_eq!(unclaimed(&conn, named), vec![gone.clone()], "kept.mp4 is still a Clip");
        drop(conn);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn stats_count_pdfs_separately_from_text() {
        let root = test_directory();
        let db = Database::new(&root.join("test.db"), &root.join("blobs")).unwrap();
        db.insert_text("plain words", ClipType::Text, None, None).unwrap();
        db.insert_text("https://example.com", ClipType::Link, None, None).unwrap();
        db.insert_pdf(b"%PDF-1.4\nsynthetic\n%%EOF\n", None, None, None).unwrap();
        let stats = db.get_stats().unwrap();
        assert_eq!((stats.total_clips, stats.text_clips, stats.image_clips, stats.file_clips), (3, 2, 0, 1));
        drop(db);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn library_views_count_and_list_the_same_clips() {
        let root = test_directory();
        let db = Database::new(&root.join("test.db"), &root.join("blobs")).unwrap();
        db.insert_text("plain words", ClipType::Text, None, None).unwrap();
        let code = db.insert_text("let x = 1;", ClipType::Code, None, None).unwrap();
        db.insert_text("https://example.com", ClipType::Link, None, None).unwrap();
        let gone = db.insert_text("old words", ClipType::Text, None, None).unwrap();
        db.toggle_pin(&code.id).unwrap();
        db.move_to_trash(&gone.id).unwrap();
        let filter = |kind: Option<&str>, search: Option<&str>, pinned: bool, trash: bool| ClipFilter {
            clip_type: kind.map(str::to_string),
            search: search.map(str::to_string),
            pinned_only: Some(pinned),
            trash_only: Some(trash),
            ..Default::default()
        };
        for (f, expected) in [
            (filter(None, None, false, false), 3),
            (filter(Some("words"), None, false, false), 2),
            (filter(Some("link"), None, false, false), 1),
            (filter(None, None, true, false), 1),
            (filter(None, None, false, true), 1),
            (filter(Some("words"), Some("words"), false, false), 1),
        ] {
            assert_eq!(db.count_clips(&f).unwrap(), expected, "{f:?}");
            assert_eq!(db.query_clips(&f).unwrap().len(), expected, "{f:?}");
        }
        let text_view = db.query_clips(&filter(Some("words"), None, false, false)).unwrap();
        assert!(text_view.iter().all(|clip| matches!(clip.clip_type, ClipType::Text | ClipType::Code)));
        assert!(db.count_clips(&filter(Some("everything"), None, false, false)).is_err());
        let stats = db.get_stats().unwrap();
        assert_eq!((stats.text_clips, stats.link_clips), (3, 1));
        // "Move all that match to Trash" in the Text view takes text and code, not links.
        let batch = db.prepare_batch(Some(filter(Some("words"), None, false, false)), vec![], true).unwrap();
        assert_eq!(batch.count, 2);
        drop(db);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn test_search_filter() {
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();

        db.insert_text("Quick brown fox", ClipType::Text, None, None)
            .unwrap();
        db.insert_text("Lazy sleeping dog", ClipType::Text, None, None)
            .unwrap();

        let search_fox = db
            .query_clips(&ClipFilter {
                search: Some("fox".to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(search_fox.len(), 1);
        assert_eq!(
            search_fox[0].text_content.as_deref(),
            Some("Quick brown fox")
        );

        let search_dog = db
            .query_clips(&ClipFilter {
                search: Some("dog".to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(search_dog.len(), 1);

        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn test_batched_empty_trash() {
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();

        let clip1 = db
            .insert_text("Trash item 1", ClipType::Text, None, None)
            .unwrap();
        let clip2 = db
            .insert_text("Trash item 2", ClipType::Text, None, None)
            .unwrap();
        let _keep = db
            .insert_text("Keep this active", ClipType::Text, None, None)
            .unwrap();

        db.move_to_trash(&clip1.id).unwrap();
        db.move_to_trash(&clip2.id).unwrap();

        let purged = db.empty_trash().unwrap();
        assert_eq!(purged, 2);

        let trash_clips = db
            .query_clips(&ClipFilter {
                trash_only: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(trash_clips.len(), 0);

        let active_clips = db
            .query_clips(&ClipFilter {
                trash_only: Some(false),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(active_clips.len(), 1);

        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn test_prune_old_trash() {
        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();

        let clip = db
            .insert_text("Old trash item", ClipType::Text, None, None)
            .unwrap();
        db.move_to_trash(&clip.id).unwrap();

        // Artificially age the deleted_at timestamp to 35 days ago
        let old_date = (Utc::now() - chrono::Duration::days(35)).to_rfc3339();
        db.conn
            .lock()
            .execute(
                "UPDATE clips SET deleted_at = ?1 WHERE id = ?2",
                params![old_date, clip.id],
            )
            .unwrap();

        let pruned = db.prune_old_trash(30).unwrap();
        assert_eq!(pruned, 1);

        let remaining = db
            .query_clips(&ClipFilter {
                trash_only: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(remaining.len(), 0);

        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    #[test]
    fn test_image_clip_file_path() {
        use image::ImageFormat;
        use std::io::Cursor;

        let temp_dir = test_directory();
        let db = Database::new(&temp_dir.join("test.db"), &temp_dir.join("blobs")).unwrap();

        let img = image::RgbaImage::new(10, 10);
        let mut png_bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .unwrap();

        let clip = db
            .insert_image(&png_bytes, Some("test.exe"), Some("Test Capture"))
            .unwrap();
        assert!(clip.file_path.is_some());
        let file_path = clip.file_path.unwrap();
        assert!(std::path::Path::new(&file_path).exists());

        // The arrival seed keeps file paths (the list itself leaves them out)
        let clips = db
            .query_clips_with_previews(&ClipFilter {
                clip_type: Some("image".to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(clips.len(), 1);
        assert_eq!(clips[0].file_path.as_deref(), Some(file_path.as_str()));

        // Test get_clip preserves file_path
        let fetched = db.get_clip(&clip.id).unwrap().unwrap();
        assert_eq!(fetched.file_path.as_deref(), Some(file_path.as_str()));

        drop(db);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    fn image_png(width: u32, height: u32, colour: [u8; 4]) -> Vec<u8> {
        let mut png = Vec::new();
        image::RgbaImage::from_pixel(width, height, image::Rgba(colour)).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        png
    }

    #[test]
    fn list_reads_leave_previews_and_paths_out() {
        // 2.0.0 read up to 200 base64 previews and checked 200 files on every refresh, only to
        // throw them away: the list loads images through the snipy: protocol.
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        db.insert_image(&image_png(40, 30, [10, 120, 90, 255]), None, None).unwrap();
        let listed = db.query_clips(&ClipFilter::default()).unwrap();
        assert!(listed[0].thumbnail.is_none() && listed[0].file_path.is_none());
        let seeded = db.query_clips_with_previews(&ClipFilter::default()).unwrap();
        assert!(seeded[0].thumbnail.is_some(), "arrival checks still get previews");
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_new_image_is_never_decoded_again_when_the_next_one_arrives() {
        // 2.0.0 left new images out of image_aliases, so each same-size arrival (every full-
        // screen snip) decoded and re-encoded the previous one: 0.3-1.5 s per snip.
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let first = db.insert_image(&image_png(40, 30, [10, 120, 90, 255]), None, None).unwrap();
        let remembered: bool = db.conn.lock().query_row("SELECT EXISTS(SELECT 1 FROM image_aliases WHERE original_hash=?1 AND normalized_hash=?1)", params![first.hash], |row| row.get(0)).unwrap();
        assert!(remembered);
        let second = db.insert_image(&image_png(40, 30, [200, 20, 20, 255]), None, None).unwrap();
        assert_ne!(first.id, second.id);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_list_never_waits_for_a_save() {
        let dir = test_directory();
        let db = std::sync::Arc::new(Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap());
        db.insert_text("waiting", ClipType::Text, None, None).unwrap();
        let writing = db.conn.lock(); // a long save holds the write connection
        let reader = db.clone();
        let (done, finished) = std::sync::mpsc::channel();
        std::thread::spawn(move || { let _ = done.send((reader.query_clips(&ClipFilter::default()).map(|c| c.len()), reader.count_clips(&ClipFilter::default()))); });
        let (listed, counted) = finished.recv_timeout(std::time::Duration::from_secs(2)).expect("the list waited for the save");
        assert_eq!((listed.unwrap(), counted.unwrap()), (1, 1));
        drop(writing);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Measurement, not a check: `cargo test --release -- --ignored --nocapture same_size_snip`.
    #[test]
    #[ignore]
    fn same_size_snip_save_time() {
        let dir = test_directory();
        let db = Database::new(&dir.join("test.db"), &dir.join("blobs")).unwrap();
        let frame = |seed: u8| {
            let image = image::RgbaImage::from_fn(3840, 2160, |x, y| image::Rgba([(x as u8).wrapping_add(seed), (y as u8) ^ seed, ((x ^ y) as u8).wrapping_mul(seed), 255]));
            let mut png = Vec::new();
            image.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
            png
        };
        db.insert_image(&frame(1), None, None).unwrap();
        let (mut now, mut before) = (Vec::new(), Vec::new());
        for round in 0..6u8 {
            let old_way = round % 2 == 1;
            if old_way {
                // As 2.0.0 stored it: the previous image without its alias row.
                let previous: String = db.conn.lock().query_row("SELECT hash FROM clips ORDER BY created_at DESC LIMIT 1", [], |r| r.get(0)).unwrap();
                db.conn.lock().execute("DELETE FROM image_aliases WHERE original_hash=?1", params![previous]).unwrap();
            }
            let png = frame(round + 2);
            let started = std::time::Instant::now();
            db.insert_image(&png, None, None).unwrap();
            let took = started.elapsed().as_millis();
            if old_way { before.push(took) } else { now.push(took) }
        }
        now.sort(); before.sort();
        println!("4K snip save, median of 3: {} ms now, {} ms as in 2.0.0 ({now:?} / {before:?})", now[1], before[1]);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }
}
