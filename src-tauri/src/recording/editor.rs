//! The video editor's commands (ADR 0038): export an edited copy, cancel it, save one frame
//! as a picture, and open the editor from the toast. The editor itself is a modal in the
//! Library window; the original file is only read until the person chooses Replace.
use super::edit::{self, VideoEdit};
use super::{encode, export, ComGuard};
use crate::storage::db::NewVideo;
use crate::storage::Clip;
use parking_lot::Mutex;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// The running export's Cancel switch. One export at a time.
static EXPORT: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

pub fn exporting() -> bool {
    EXPORT.lock().is_some()
}

/// Clears the running export when it ends, however it ends.
struct Running;

impl Drop for Running {
    fn drop(&mut self) {
        *EXPORT.lock() = None;
    }
}

#[derive(Clone, serde::Serialize)]
struct Progress<'a> {
    id: &'a str,
    fraction: f64,
}

#[derive(Debug, serde::Serialize)]
pub struct Exported {
    pub clip: Clip,
    /// Something the person should know, such as the original staying in place.
    pub notice: Option<String>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoDetails {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub duration_ms: u64,
    pub has_audio: bool,
}

fn source_of(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    app.state::<crate::AppState>()
        .db
        .video_file(id)
        .map_err(|error| error.to_string())?
        .filter(|path| path.is_file())
        .ok_or_else(|| "The video file was moved or deleted.".to_string())
}

/// Size, frame rate, length and whether there is sound, read from the file.
#[tauri::command]
pub async fn get_video_details(app: AppHandle, id: String) -> Result<VideoDetails, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = source_of(&app, &id)?;
        let _com = ComGuard::new();
        let info = export::probe(&source)?;
        Ok(VideoDetails { width: info.size.0, height: info.size.1, fps: info.fps, duration_ms: info.duration_ms, has_audio: export::has_audio(&source) })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Exports the edited copy. Returns nothing when the person cancelled it.
#[tauri::command]
pub async fn export_video(app: AppHandle, id: String, edit: VideoEdit, replace: bool) -> Result<Option<Exported>, String> {
    let cancel = {
        let mut slot = EXPORT.lock();
        if slot.is_some() {
            return Err("Another export is still running.".into());
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *slot = Some(cancel.clone());
        cancel
    };
    let running = Running;
    tauri::async_runtime::spawn_blocking(move || {
        let _running = running;
        let started = Instant::now();
        let result = run_export(&app, &id, &edit, replace, &cancel);
        crate::perf::mark_with("video-export", "finished", || format!("ms={},ok={},replace={replace}", started.elapsed().as_millis(), result.is_ok()));
        result
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn cancel_video_export() {
    if let Some(cancel) = EXPORT.lock().as_ref() {
        cancel.store(true, Ordering::SeqCst);
    }
}

fn run_export(app: &AppHandle, id: &str, edit: &VideoEdit, replace: bool, cancel: &AtomicBool) -> Result<Option<Exported>, String> {
    let source = source_of(app, id)?;
    let _com = ComGuard::new();
    let info = export::probe(&source)?;
    let hardware = encode::hardware_encoder_available();
    let plan = edit::plan(edit, info.size, info.duration_ms, !hardware)?;
    let folder = source.parent().ok_or("The video has no folder.")?.to_path_buf();
    let working = edit::working_name(&folder, &uuid::Uuid::new_v4().to_string());
    let mut last = Instant::now() - Duration::from_secs(1);
    let mut report = |fraction: f64| {
        // Ten updates a second are plenty for a progress bar.
        if fraction >= 1.0 || last.elapsed() >= Duration::from_millis(100) {
            last = Instant::now();
            let _ = app.emit_to("main", "video-export-progress", Progress { id, fraction });
        }
    };
    let result = export::export(&source, &working, &plan, info.fps, hardware, cancel, &mut report);
    if let Err(error) = result {
        let _ = std::fs::remove_file(&working);
        if cancel.load(Ordering::SeqCst) {
            return Ok(None);
        }
        return Err(format!("The export failed: {error}"));
    }
    let (path, notice) = if replace { replace_original(&source, &working)? } else { (save_new(&source, &working)?, None) };
    let (width, height, _) = encode::video_format(&path).unwrap_or((plan.output.0, plan.output.1, 0));
    let duration_ms = encode::duration(&path).map(|units| (units / 10_000).max(0) as u64).unwrap_or((plan.length / 10_000) as u64);
    let bytes = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
    let poster = export::poster_png(&path);
    let clip = app
        .state::<crate::AppState>()
        .db
        .insert_video(&NewVideo {
            path: &path,
            width,
            height,
            duration_ms,
            bytes,
            poster_png: poster.as_deref(),
            source_app: Some("SnipyNest"),
            source_title: Some("Edited recording"),
        })
        .map_err(|error| format!("The edit was saved to {}, but the Library couldn't add it: {error}", path.display()))?;
    let _ = app.emit("new-clip", &clip);
    Ok(Some(Exported { clip, notice }))
}

fn save_new(source: &Path, working: &Path) -> Result<PathBuf, String> {
    let path = edit::edited_name(source, |path| path.exists());
    std::fs::rename(working, &path).map_err(|error| {
        let _ = std::fs::remove_file(working);
        format!("The edited video couldn't be saved: {error}")
    })?;
    Ok(path)
}

/// The original goes to the Recycle Bin and the edit takes its name. If Windows refuses
/// either step, both videos are kept and the edit is saved as a new file.
fn replace_original(source: &Path, working: &Path) -> Result<(PathBuf, Option<String>), String> {
    if crate::storage::recycle::recycle(&[source.to_path_buf()]) == 0 || source.exists() {
        let path = save_new(source, working)?;
        return Ok((path, Some("Windows couldn't move the original to the Recycle Bin, so it was kept. The edit was saved as a new video.".into())));
    }
    if std::fs::rename(working, source).is_ok() {
        return Ok((source.to_path_buf(), None));
    }
    let path = save_new(source, working)?;
    Ok((path, Some("The original is in the Recycle Bin. The edit was saved under a new name because the old one couldn't be reused.".into())))
}

/// Adds the picture at `at_ms` to the Library as an image.
#[tauri::command]
pub async fn save_video_frame(app: AppHandle, id: String, at_ms: u64) -> Result<Clip, String> {
    let handle = app.clone();
    let clip = tauri::async_runtime::spawn_blocking(move || {
        let source = source_of(&handle, &id)?;
        let _com = ComGuard::new();
        let picture = export::picture_at(&source, at_ms as i64 * 10_000)?;
        let png = export::png(image::DynamicImage::ImageRgba8(picture))?;
        handle.state::<crate::AppState>().db.insert_image(&png, Some("SnipyNest"), Some("Frame from a recording")).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())??;
    let _ = app.emit("new-clip", &clip);
    Ok(clip)
}

/// Opens the Library with the video editor on `clip`. Call on the main thread.
pub fn open_editor(app: &AppHandle, clip: &Clip) -> Result<(), String> {
    app.emit_to("main", "video-edit-request", clip).map_err(|error| error.to_string())?;
    crate::window::library::show(app)
}

/// Removes exports that never finished (SnipyNest closed during one) from `folder`.
pub fn remove_leftovers(folder: &Path) {
    if !exporting() {
        remove_unfinished(folder);
    }
}

fn remove_unfinished(folder: &Path) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_str().is_some_and(edit::is_export_leftover) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_unfinished_exports_are_removed() {
        let folder = std::env::temp_dir().join(format!("snipynest-leftovers-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        for name in [".export-a.mp4", ".recording-b.mp4", "SnipyNest 2026-12-10 (edited).mp4", ".export-notes.txt"] {
            std::fs::write(folder.join(name), b"x").unwrap();
        }
        remove_unfinished(&folder);
        let mut left: Vec<String> = std::fs::read_dir(&folder).unwrap().flatten().map(|entry| entry.file_name().to_string_lossy().to_string()).collect();
        left.sort();
        assert_eq!(left, vec![".export-notes.txt", ".recording-b.mp4", "SnipyNest 2026-12-10 (edited).mp4"]);
        let _ = std::fs::remove_dir_all(folder);
    }

    #[test]
    fn a_second_export_waits_for_the_first() {
        let first = Arc::new(AtomicBool::new(false));
        *EXPORT.lock() = Some(first.clone());
        assert!(exporting());
        cancel_video_export();
        assert!(first.load(Ordering::SeqCst), "Cancel reaches the running export");
        drop(Running);
        assert!(!exporting());
    }
}
