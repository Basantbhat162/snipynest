use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::clipboard::win32::{set_clipboard_image, set_clipboard_text};
use crate::storage::{Clip, ClipFilter, ClipType, StorageStats};
use crate::AppState;

pub fn hide_history_window(window: &WebviewWindow) -> Result<(), String> {
    // Synchronize the framework state and also cover native reactivation paths.
    window.hide().map_err(|e| e.to_string())?;
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            windows_sys::Win32::UI::WindowsAndMessaging::ShowWindow(
                hwnd.0 as _,
                windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE,
            );
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn prepare_clip_batch(
    state: State<'_, AppState>,
    filter: Option<ClipFilter>,
    ids: Vec<String>,
    include_pinned: bool,
) -> Result<crate::storage::batch::ClipBatch, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db.prepare_batch(filter, ids, include_pinned)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn trash_clip_batch(state: State<'_, AppState>, token: String) -> Result<usize, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.trash_batch(&token).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn undo_clip_batch(state: State<'_, AppState>, token: String) -> Result<usize, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.undo_batch(&token).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// The Library's header count for the current view and search.
#[tauri::command]
pub async fn count_clips(state: State<'_, AppState>, filter: ClipFilter) -> Result<usize, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.count_clips(&filter).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_clips(state: State<'_, AppState>, filter: ClipFilter) -> Result<Vec<Clip>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let started = crate::perf::now_ms();
        let clips = db.query_clips(&filter).map_err(|e| e.to_string())?;
        crate::perf::mark_with("history", "query_done", || format!(
            "rows={},thumb_bytes={},query_ms={:.1}",
            clips.len(),
            clips.iter().filter_map(|clip| clip.thumbnail.as_ref()).map(String::len).sum::<usize>(),
            crate::perf::now_ms() - started,
        ));
        // Images load through the `snipy:` protocol; the WebView needs neither inline
        // base64 previews nor on-disk paths.
        Ok(clips.into_iter().map(|clip| Clip { thumbnail: None, file_path: None, ..clip }).collect())
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn locate_clip_in_history(state: State<'_, AppState>, id: String, trash: bool) -> Result<Option<usize>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.locate_clip(&id, trash).map_err(|e|e.to_string())).await.map_err(|e|e.to_string())?
}

/// Runs database work on a worker thread. A synchronous command runs on the UI thread, so a
/// slow disk or a long Empty Trash would freeze every SnipyNest window ("Not responding").
async fn off_ui<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_clip_by_id(state: State<'_, AppState>, id: String) -> Result<Option<Clip>, String> {
    let db = state.db.clone();
    off_ui(move || db.get_clip(&id).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn open_clip_file(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clip = db
            .get_clip(&id)
            .map_err(|e| e.to_string())?
            .ok_or("Capture no longer exists")?;
        if clip.is_deleted || !matches!(clip.clip_type, ClipType::File | ClipType::Video) {
            return Err("Only an available PDF capture or recording can be opened".into());
        }
        // A recording opens as it is, in the person's video player.
        if clip.clip_type == ClipType::Video {
            let path = clip.file_path.ok_or("The recording's file was moved or deleted")?;
            return app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string());
        }
        // Open an independent staged copy: PDF applications must never edit the original blob.
        let state = app.state::<AppState>();
        let paths = state
            .stager
            .prepare_drag_files(&db, &[id])
            .map_err(|e| e.to_string())?;
        app.opener()
            .open_path(paths[0].to_string_lossy().as_ref(), None::<&str>)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Shows a recording's file selected in File Explorer.
#[tauri::command]
pub async fn show_clip_file(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = db.video_file(&id).map_err(|e| e.to_string())?.ok_or("Only a recording can be shown in its folder")?;
        if !path.is_file() {
            return Err("The recording's file was moved or deleted".into());
        }
        app.opener().reveal_item_in_dir(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn toggle_clip_pin(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    let db = state.db.clone();
    off_ui(move || db.toggle_pin(&id).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn trash_clip(app: AppHandle, window: tauri::WebviewWindow, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.clone();
    off_ui(move || db.move_to_trash(&id).map_err(|e| e.to_string())).await?;
    clips_changed_elsewhere(&app, &window);
    Ok(())
}

#[tauri::command]
pub async fn restore_clip(app: AppHandle, window: tauri::WebviewWindow, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.clone();
    off_ui(move || db.restore_from_trash(&id).map_err(|e| e.to_string())).await?;
    clips_changed_elsewhere(&app, &window);
    Ok(())
}

/// A clip deleted or restored in one window: the Library and the clipboard popup reload their
/// lists. The window that made the change has already updated itself, so it is not told.
fn clips_changed_elsewhere(app: &AppHandle, window: &tauri::WebviewWindow) {
    for label in [crate::window::library::LABEL, crate::quick_clipboard::LABEL] {
        if window.label() != label {
            let _ = app.emit_to(label, "clips-changed", ());
        }
    }
}

#[tauri::command]
pub async fn delete_clip_permanently(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.clone();
    off_ui(move || db.delete_permanently(&id).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn empty_trash(state: State<'_, AppState>) -> Result<usize, String> {
    let db = state.db.clone();
    off_ui(move || db.empty_trash().map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn get_storage_stats(state: State<'_, AppState>) -> Result<StorageStats, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_stats().map_err(|e|e.to_string())).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn copy_clip_to_clipboard(
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, String> {
    let db = state.db.clone();
    let stager = state.stager.clone();
    tauri::async_runtime::spawn_blocking(move || copy_stored_clip(&db, &stager, &id))
        .await.map_err(|e| e.to_string())?
}

pub(crate) fn copy_stored_clip(db: &crate::storage::Database, stager: &crate::drag_drop::DragDropStager, id: &str) -> Result<bool, String> {
    copy_stored_clip_if(db, stager, id, || true)
}
pub(crate) fn copy_stored_clip_if(db: &crate::storage::Database, stager: &crate::drag_drop::DragDropStager, id: &str, allowed: impl Fn() -> bool) -> Result<bool, String> {
        if let Some(clip) = db.get_clip(&id).map_err(|e| e.to_string())? {
            if clip.is_deleted { return Err("This Clip is in Trash".into()); }
            match clip.clip_type {
                ClipType::File => {
                    let paths = stager
                        .prepare_drag_files(&db, &[clip.id])
                        .map_err(|e| e.to_string())?;
                    return Ok(crate::clipboard::win32::set_clipboard_file_if(
                        paths.first().ok_or("The PDF is missing")?,
                        allowed,
                    ));
                }
                // The recording's own file, as File Explorer copies it.
                ClipType::Video => {
                    let path = clip.file_path.ok_or("The recording's file was moved or deleted")?;
                    return Ok(crate::clipboard::win32::set_clipboard_file_if(std::path::Path::new(&path), allowed));
                }
                ClipType::Image => {
                    let path = db.get_blob_store().get_blob_path(&clip.hash);
                    if path.exists() {
                        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
                        return Ok(crate::clipboard::win32::set_clipboard_image_if(&bytes, allowed));
                    }
                }
                _ => {
                    if let Some(text) = clip.text_content {
                        return Ok(crate::clipboard::win32::set_clipboard_text_if(&text, allowed));
                    }
                }
            }
        }
        Ok(false)
}

#[tauri::command]
pub async fn copy_selected_text(state:State<'_,AppState>, ids:Vec<String>)->Result<bool,String> {
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let text=crate::storage::selection::text_for_copy(&db,&ids)?;
        Ok(set_clipboard_text(&text))
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn copy_image_base64_to_clipboard(data_base64: String) -> Result<bool, String> {
    if data_base64.len() > crate::storage::blob::MAX_ENCODED_IMAGE_BYTES * 4 / 3 + 128 {
        return Err("Image payload exceeds the 64 MB limit".into());
    }
    let clean_b64 = if let Some(idx) = data_base64.find("base64,") {
        &data_base64[idx + 7..]
    } else {
        &data_base64
    };

    let bytes = BASE64.decode(clean_b64).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || set_clipboard_image(&bytes))
        .await
        .map_err(|e| e.to_string())
}

const EDITOR_SOURCE: &str = "SnipyNest Annotator";

/// The title of an edited copy: where the original came from, kept across repeated edits.
fn edited_title(app: Option<&str>, title: Option<&str>) -> String {
    match (app, title) {
        (Some(EDITOR_SOURCE), Some(title)) => title.to_string(),
        (Some(app), _) if app != EDITOR_SOURCE && !app.trim().is_empty() => format!("Edited from {app}"),
        _ => "Annotated Capture".to_string(),
    }
}

#[tauri::command]
pub async fn save_annotated_image(
    app: AppHandle,
    state: State<'_, AppState>,
    data_base64: String,
    original_id: Option<String>,
) -> Result<Clip, String> {
    let db = state.db.clone();
    let clip = tauri::async_runtime::spawn_blocking(move || {
        // Saves a new clip, so the original stays in history. The copy keeps the
        // original's source so it reads as "edited from" that app.
        let original = original_id.as_deref().and_then(|id| db.get_clip(id).ok().flatten());
        if data_base64.len() > crate::storage::blob::MAX_ENCODED_IMAGE_BYTES * 4 / 3 + 128 {
            return Err("Image payload exceeds the 64 MB limit".into());
        }
        let clean_b64 = if let Some(idx) = data_base64.find("base64,") {
            &data_base64[idx + 7..]
        } else {
            &data_base64
        };

        let bytes = BASE64.decode(clean_b64).map_err(|e| e.to_string())?;
        let title = edited_title(original.as_ref().and_then(|o| o.source_app.as_deref()), original.as_ref().and_then(|o| o.source_title.as_deref()));
        db.insert_image(
            &bytes,
            Some(EDITOR_SOURCE),
            Some(&title),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("new-clip", &clip);
    Ok(clip)
}

#[tauri::command]
pub async fn save_image_pdf(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>, data_base64: String) -> Result<Clip, String> {
    let db = state.db.clone();
    let arrivals = state.image_arrivals.clone();
    let clip = tauri::async_runtime::spawn_blocking(move || {
        if data_base64.len() > crate::storage::blob::MAX_ENCODED_IMAGE_BYTES * 4 / 3 + 128 {
            return Err("Image payload exceeds the 64 MB limit".into());
        }
        let bytes = BASE64.decode(data_base64.split_once("base64,").map_or(data_base64.as_str(), |(_, value)| value)).map_err(|e| e.to_string())?;
        let pdf = crate::image_pdf::from_png(&bytes)?;
        let clip = db.insert_pdf(&pdf, Some(&bytes), Some("SnipyNest Annotator"), Some("Edited capture PDF")).map_err(|e| e.to_string())?;
        arrivals.lock().should_notify(&clip.hash, None);
        Ok::<_, String>(clip)
    }).await.map_err(|e| e.to_string())??;
    let _ = app.emit("new-clip", &clip);
    if window.label() != "capture-overlay" {
        let handle = app.clone();
        let arrival = clip.clone();
        app.run_on_main_thread(move || {
            crate::window::image_arrived(&handle, &arrival, crate::window::active_monitor_work_area(), false);
        }).map_err(|e| e.to_string())?;
    }
    Ok(clip)
}

#[tauri::command]
pub async fn start_native_drag(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    clip_ids: Vec<String>,
) -> Result<bool, String> {
    if state.native_drag_active.swap(true, Ordering::SeqCst) {
        return Err("A native interaction is already active".into());
    }
    crate::perf::mark_with("drag", "command_received", || format!("clips={}", clip_ids.len()));
    let busy = state.native_drag_active.clone();
    let db = state.db.clone();
    let stager = state.stager.clone();
    let stager_for_drag = stager.clone();
    let prepared = tauri::async_runtime::spawn_blocking(move || {
        let (paths, text) = stager.prepare_native_selection(&db, &clip_ids)?;
        crate::perf::mark("drag", "staged");
        let payload = match crate::drag_drop::native::prepare_payload(&paths, text) {
            Ok(payload) => payload,
            Err(error) => {
                stager.discard_session(&paths);
                return Err(error);
            }
        };
        // The small cached thumbnail of the first image rides under the cursor.
        let thumbnail = clip_ids.first()
            .and_then(|id| db.get_clip(id).ok().flatten())
            .filter(|clip| clip.clip_type == crate::storage::ClipType::Image)
            .and_then(|clip| db.get_blob_store().thumbnail_png(&clip.hash, crate::storage::blob::ThumbSize::Small).ok());
        let payload = match thumbnail { Some(png) => payload.with_image(&png), None => payload };
        Ok::<_, String>((paths, payload))
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|result| result);
    let (paths, payload) = match prepared {
        Ok(prepared) => prepared,
        Err(error) => {
            busy.store(false, Ordering::SeqCst);
            return Err(error);
        }
    };
    // A drag out of the clipboard popup closes it as the drag begins, like a paste does, so
    // the app under it is in view and takes the drop.
    if window.label() == crate::quick_clipboard::LABEL {
        let _ = crate::quick_clipboard::dismiss(&app, None);
    }
    let app_for_drag = app.clone();
    let reset_on_error = busy.clone();
    let (send, receive) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let unread_before = app_for_drag
            .state::<AppState>()
            .pad_unread
            .load(Ordering::Relaxed);
        crate::perf::mark("drag", "payload_ready");
        let presentation = crate::window::DragPresentation::begin(&app_for_drag);
        crate::perf::mark("drag", "drag_loop_begin");
        let result = crate::drag_drop::native::start_drag(payload);
        crate::perf::mark_with("drag", "drag_loop_end", || format!("dropped={}", matches!(result, Ok(true))));
        drop(presentation);
        if !matches!(result, Ok(true)) {
            stager_for_drag.discard_session(&paths);
        } else {
            // A drop target may read the files after the drop (an upload, a slow copy), so
            // a dropped session is shredded after a grace period instead of at once.
            let stager = stager_for_drag.clone();
            let dropped = paths.clone();
            std::thread::spawn(move || {
                std::thread::sleep(crate::drag_drop::DROP_GRACE);
                stager.discard_session(&dropped);
            });
        }
        // Expired sessions are swept after the drag, off the path that starts it.
        let sweeper = stager_for_drag.clone();
        std::thread::spawn(move || sweeper.cleanup_old_sessions(crate::drag_drop::DROP_GRACE));
        busy.store(false, Ordering::SeqCst);
        let state = app_for_drag.state::<AppState>();
        if state.pad_unread.load(Ordering::Relaxed) > unread_before
            && state.preferences.read().pad_mode != "off"
        {
            let _ = crate::window::show_capture_pad(app_for_drag.clone());
        }
        let _ = send.send(result.clone());
        let payload = match result {
            Ok(dropped) => serde_json::json!({ "dropped": dropped }),
            Err(error) => serde_json::json!({ "dropped": false, "error": error }),
        };
        let _ = app_for_drag.emit("native-drag-end", payload);
    })
    .map_err(|error| {
        reset_on_error.store(false, Ordering::SeqCst);
        error.to_string()
    })?;
    tauri::async_runtime::spawn_blocking(move || receive.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "Drag completion channel closed".to_string())?
}

#[tauri::command]
pub async fn export_clips_with_picker(
    app: AppHandle,
    state: State<'_, AppState>,
    clip_ids: Vec<String>,
) -> Result<Option<usize>, String> {
    if clip_ids.is_empty() {
        return Err("Select clips to export".into());
    }
    if state.native_drag_active.swap(true, Ordering::SeqCst) {
        return Err("A native interaction is already active".into());
    }
    let db = state.db.clone();
    let stager = state.stager.clone();
    let busy = state.native_drag_active.clone();
    let reset_on_error = busy.clone();
    let owner = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    let (send, receive) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let result = crate::drag_drop::native::choose_folder(owner);
        busy.store(false, Ordering::SeqCst);
        let _ = send.send(result);
    })
    .map_err(|error| {
        reset_on_error.store(false, Ordering::SeqCst);
        error.to_string()
    })?;
    let folder = tauri::async_runtime::spawn_blocking(move || receive.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "Folder picker closed unexpectedly".to_string())??;
    if let Some(folder) = folder {
        tauri::async_runtime::spawn_blocking(move || {
            stager
                .export_clips_to_dir(&db, &clip_ids, &folder)
                .map(Some)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    } else {
        Ok(None)
    }
}

/// The Library's own Escape and its "hide" action. Closing with X goes through CloseRequested.
#[tauri::command]
pub fn hide_library(app: AppHandle) -> Result<(), String> {
    crate::window::library::hide(&app)
}

#[tauri::command]
pub fn set_interaction_active(state: State<'_, AppState>, active: bool) {
    state.interaction_active.store(active, Ordering::Relaxed);
}

#[tauri::command]
pub async fn capture_screen(app: AppHandle) -> Result<(), String> {
    crate::perf::mark("snip", "start");
    crate::region_capture::start(app).await
}

#[tauri::command]
pub fn get_preferences(state: State<'_, AppState>) -> crate::preferences::Preferences {
    state.preferences.read().clone()
}

#[tauri::command]
pub async fn update_preferences(
    app: AppHandle,
    preferences: crate::preferences::Preferences,
) -> Result<crate::preferences::Preferences, String> {
    tauri::async_runtime::spawn_blocking(move || update_preferences_inner(app, preferences))
        .await
        .map_err(|e| e.to_string())?
}

fn restore_single_keys(
    app: &AppHandle,
    state: &AppState,
    current: &mut crate::preferences::Preferences,
) {
    if state
        .single_keys
        .apply(current.single_key_enabled, &current.single_key_bindings)
        .is_err()
    {
        // A failed rollback must not leave newly assigned keys silently reserved. The saved
        // setting stays as the person chose it; the next start or Save tries again.
        let _ = state.single_keys.apply(false, &[]);
        let _ = (app, current);
    }
}
fn update_preferences_inner(
    app: AppHandle,
    preferences: crate::preferences::Preferences,
) -> Result<crate::preferences::Preferences, String> {
    preferences.validate()?;
    let previous = app.state::<AppState>().preferences.read().clone();
    let changed = previous.quick_clipboard_shortcut != preferences.quick_clipboard_shortcut || previous.replace_win_v != preferences.replace_win_v
        || app.state::<AppState>().quick_keys.error.lock().is_some();
    if changed { app.state::<AppState>().quick_keys.apply(&preferences.quick_clipboard_shortcut, preferences.replace_win_v)?; }
    let turned = previous.replace_win_v != preferences.replace_win_v;
    let result = update_preferences_core(app.clone(), preferences);
    if result.is_err() && changed {
        if let Err(error) = app.state::<AppState>().quick_keys.apply(&previous.quick_clipboard_shortcut, previous.replace_win_v) {
            return Err(format!("Settings were not saved. Quick Clipboard shortcut could not be restored: {error}"));
        }
    }
    if let (Ok(saved), true) = (&result, turned) { crate::quick_keys::hand_over_win_v(app.clone(), saved.replace_win_v, true); }
    result
}

fn update_preferences_core(
    app: AppHandle,
    preferences: crate::preferences::Preferences,
) -> Result<crate::preferences::Preferences, String> {
    let state = app.state::<AppState>();
    preferences.validate()?;
    let mut current = state.preferences.write();
    state.single_keys.cancel_recording();
    let bindings_changed = current.snip_shortcut != preferences.snip_shortcut
        || current.history_shortcut != preferences.history_shortcut
        || current.quick_capture_shortcut != preferences.quick_capture_shortcut;
    // The Record screen shortcut is released first, so it can swap with another shortcut.
    let record_changed = current.record_shortcut != preferences.record_shortcut;
    if record_changed {
        state.record_keys.apply("")?;
    }
    let restore_record = |current: &crate::preferences::Preferences| {
        if record_changed {
            let _ = state.record_keys.apply(&current.record_shortcut);
        }
    };
    if bindings_changed {
        if let Some(listener) = state._listener.read().as_ref() {
            if let Err(error) = listener.update_shortcuts(
                preferences.snip_shortcut.clone(),
                preferences.history_shortcut.clone(),
                preferences.quick_capture_shortcut.clone(),
            ) {
                restore_record(&current);
                return Err(error);
            }
        }
    }
    if record_changed {
        if let Err(error) = state.record_keys.apply(&preferences.record_shortcut) {
            if bindings_changed {
                if let Some(listener) = state._listener.read().as_ref() {
                    let _ = listener.update_shortcuts(current.snip_shortcut.clone(), current.history_shortcut.clone(), current.quick_capture_shortcut.clone());
                }
            }
            restore_record(&current);
            return Err(error);
        }
    }
    let keys_changed = current.single_key_enabled != preferences.single_key_enabled
        || current.single_key_bindings != preferences.single_key_bindings
        || state.single_keys.is_armed() != preferences.single_key_enabled;
    if keys_changed {
        if let Err(error) = state.single_keys.apply(
            preferences.single_key_enabled,
            &preferences.single_key_bindings,
        ) {
            if bindings_changed {
                if let Some(listener) = state._listener.read().as_ref() {
                    let _ = listener.update_shortcuts(
                        current.snip_shortcut.clone(),
                        current.history_shortcut.clone(),
                        current.quick_capture_shortcut.clone(),
                    );
                }
            }
            restore_record(&current);
            return Err(error);
        }
    }
    if current.start_at_login != preferences.start_at_login {
        if let Err(error) = crate::preferences::set_start_at_login(preferences.start_at_login) {
            if keys_changed {
                restore_single_keys(&app, &state, &mut current);
            }
            if bindings_changed {
                if let Some(listener) = state._listener.read().as_ref() {
                    let _ = listener.update_shortcuts(
                        current.snip_shortcut.clone(),
                        current.history_shortcut.clone(),
                        current.quick_capture_shortcut.clone(),
                    );
                }
            }
            restore_record(&current);
            return Err(error);
        }
    }
    if let Err(error) = state.db.save_preferences(&preferences) {
        if keys_changed {
            restore_single_keys(&app, &state, &mut current);
        }
        if bindings_changed {
            if let Some(listener) = state._listener.read().as_ref() {
                let _ = listener.update_shortcuts(
                    current.snip_shortcut.clone(),
                    current.history_shortcut.clone(),
                    current.quick_capture_shortcut.clone(),
                );
            }
        }
        if current.start_at_login != preferences.start_at_login {
            let _ = crate::preferences::set_start_at_login(current.start_at_login);
        }
        restore_record(&current);
        return Err(error.to_string());
    }
    state
        .capture_paused
        .store(preferences.capture_paused, Ordering::Relaxed);
    if current.save_window_titles != preferences.save_window_titles {
        if let Err(error) = state.db.set_save_window_titles(preferences.save_window_titles) {
            let _ = app.emit("capture-error", serde_json::json!({"message":format!("Settings saved, but stored window titles could not be removed: {error}")}));
        }
    }
    *current = preferences.clone();
    drop(current);
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        crate::window::panel::relayout(&handle);
        let mode = handle.state::<AppState>().preferences.read().pad_mode.clone();
        let result = match mode.as_str() {
            "off" if handle.get_webview_window("capture-pad").is_some() => crate::window::hide_pad_native(&handle),
            "always" => crate::window::show_capture_pad(handle.clone()),
            _ => Ok(()),
        };
        if let Err(error) = result {
            let _ = handle.emit("capture-error", serde_json::json!({"message":format!("Settings saved, but Capture Pad could not update: {error}")}));
        }
    }) {
        let _ = app.emit("capture-error", serde_json::json!({"message":format!("Settings saved, but Capture Pad could not update: {error}")}));
    }
    // The browser-recordings watcher follows its switch.
    crate::recording::downloads::sync(&app);
    let _ = app.emit("preferences-changed", &preferences);
    Ok(preferences)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EraseSummary {
    pub clips: usize,
    pub files: usize,
    /// Whether the WebView's cache, local storage and editor drafts were cleared too.
    pub browser_data_cleared: bool,
}

/// Settings › Privacy › Erase all data: clips, Trash, images, upgrade backups, dragged
/// files, editor drafts and the WebView's cache and storage. Settings are kept.
#[tauri::command]
pub async fn erase_all_data(app: AppHandle) -> Result<EraseSummary, String> {
    let state = app.state::<AppState>();
    let db = state.db.clone();
    let stager = state.stager.clone();
    let data_dir = state.data_dir.clone();
    let arrivals = state.image_arrivals.clone();
    let (clips, files) = tauri::async_runtime::spawn_blocking(move || {
        crate::privacy::ignore_next_copy(false);
        let erased = db.erase_all().map_err(|e| format!("History could not be erased: {e}"))?;
        stager.cleanup_old_sessions(std::time::Duration::ZERO);
        crate::storage::db::remove_upgrade_backups(&data_dir);
        *arrivals.lock() = Default::default();
        Ok::<_, String>(erased)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.pad_unread.store(0, Ordering::Relaxed);
    // One profile serves every window; clearing it removes drafts (IndexedDB), the web
    // cache and local storage such as the theme choice.
    let browser_data_cleared = app
        .webview_windows()
        .values()
        .map(|window| window.clear_all_browsing_data().is_ok())
        .fold(true, |all, ok| all && ok);
    let _ = crate::window::hide_pad_native(&app);
    let _ = app.emit("ignore-next-copy", false);
    let _ = app.emit("pad-read", ());
    let _ = app.emit("pad-updated", ());
    let _ = app.emit("history-erased", ());
    Ok(EraseSummary { clips, files, browser_data_cleared })
}

/// "Ignore next copy": the next clipboard change is not stored. Calling it again with
/// `false` cancels it. Returns whether the next copy will be ignored.
#[tauri::command]
pub fn ignore_next_copy(app: AppHandle, on: bool) -> bool {
    crate::privacy::ignore_next_copy(on);
    let _ = app.emit("ignore-next-copy", on);
    on
}

#[tauri::command]
pub fn ignoring_next_copy() -> bool {
    crate::privacy::ignoring_next_copy()
}

/// Pauses or resumes saving copies, from the clipboard popup. Same effect as the setting.
#[tauri::command]
pub async fn set_capture_paused(app: AppHandle, paused: bool) -> Result<bool, String> {
    off_ui(move || {
        let state = app.state::<AppState>();
        let mut current = state.preferences.write();
        if current.capture_paused != paused {
            let mut next = current.clone();
            next.capture_paused = paused;
            state.db.save_preferences(&next).map_err(|e| e.to_string())?;
            state.capture_paused.store(paused, Ordering::Relaxed);
            *current = next;
            let _ = app.emit("preferences-changed", &*current);
        }
        Ok(paused)
    }).await
}

/// The web address a link Clip holds, when it is one a browser should open.
pub fn openable_link(text: &str) -> Option<&str> {
    let text = text.trim();
    let lower = text.get(..8).unwrap_or(text).to_ascii_lowercase();
    let web = lower.starts_with("https://") || lower.starts_with("http://");
    (web && text.len() <= 4096 && !text.chars().any(|c| c.is_whitespace() || c.is_control())).then_some(text)
}

/// Opens a link Clip in the default browser. Only http and https addresses are opened.
#[tauri::command]
pub fn open_clip_link(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let clip = state.db.get_clip(&id).map_err(|e| e.to_string())?.ok_or("This Clip no longer exists")?;
    let text = clip.text_content.unwrap_or_default();
    let url = openable_link(&text).ok_or("Only web links can be opened")?;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

pub fn toggle_window_visibility(window: &WebviewWindow) {
    crate::window::library::toggle(window.app_handle());
}

#[tauri::command]
pub fn get_interaction_status(state: State<'_, AppState>) -> bool {
    state.native_drag_active.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn get_shortcut_error(state: State<'_, AppState>) -> Option<String> {
    if let Some(error)=state.quick_keys.error.lock().clone(){return Some(error);}
    state
        ._listener
        .read()
        .as_ref()
        .and_then(|l| l.shortcut_error.lock().clone())
}

#[cfg(test)]
mod link_tests {
    #[test]
    fn only_plain_web_links_open() {
        assert_eq!(super::openable_link(" https://example.com/a?b=1 "), Some("https://example.com/a?b=1"));
        assert_eq!(super::openable_link("HTTP://example.com"), Some("HTTP://example.com"));
        for text in ["file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "ms-settings:", "https://a.example/ b", "https://a\nb", "example.com"] {
            assert_eq!(super::openable_link(text), None, "{text}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn edited_copies_name_their_source_and_keep_it_across_edits() {
        assert_eq!(edited_title(Some("Paint"), Some("drawing.png")), "Edited from Paint");
        assert_eq!(edited_title(Some(EDITOR_SOURCE), Some("Edited from Paint")), "Edited from Paint");
        assert_eq!(edited_title(None, None), "Annotated Capture");
        assert_eq!(edited_title(Some(" "), None), "Annotated Capture");
    }
}
