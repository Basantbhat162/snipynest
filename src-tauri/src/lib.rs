pub mod legacy_cleanup;
pub mod clipboard;
pub mod commands;
pub mod drag_drop;
pub mod keyboard;
pub mod image_pdf;
pub mod lifecycle;
pub mod media;
pub mod preferences;
pub mod privacy;
pub mod quick_keys;
pub mod record_key;
pub mod win_v;
pub mod quick_clipboard;
pub mod paste;
pub mod perf;
pub mod recording;
pub mod region_capture;
pub mod save_as;
pub mod screen_capture;
pub mod snip_freeze;
pub mod sound;
pub mod storage;
pub mod window;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use directories::ProjectDirs;
use parking_lot::RwLock;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};

use clipboard::ClipboardListener;
use drag_drop::DragDropStager;
use storage::{ClipType, Database};

pub struct AppState {
    pub data_dir: PathBuf,
    pub editor_expanded: Arc<AtomicBool>,
    pub pad_unread: std::sync::atomic::AtomicUsize,
    pub image_arrivals: Arc<parking_lot::Mutex<clipboard::arrival::ImageArrivals>>,
    pub db: Arc<Database>,
    pub stager: Arc<DragDropStager>,
    pub interaction_active: Arc<AtomicBool>,
    pub native_drag_active: Arc<AtomicBool>,
    pub window_move_active: Arc<AtomicBool>,
    pub capture_paused: Arc<AtomicBool>,
    pub preferences: Arc<RwLock<preferences::Preferences>>,
    pub _listener: Arc<RwLock<Option<ClipboardListener>>>,
    pub single_keys: keyboard::Service,
    pub quick_keys: quick_keys::Service,
    pub record_keys: record_key::Service,
    /// Messages from startup (repaired settings, refused keys) shown once in the Library.
    pub startup_notices: parking_lot::Mutex<Vec<String>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _instance =
        match lifecycle::acquire_instance(std::env::args().any(|arg| arg == "--background")) {
            Ok(Some(guard)) => guard,
            Ok(None) => return,
            Err(error) => {
                eprintln!("{error}");
                return;
            }
        };
    let data_dir = if cfg!(debug_assertions) {
        std::env::var_os("OMNICOPY_DATA_DIR").map(PathBuf::from)
    } else {
        None
    }
    .unwrap_or_else(|| {
        ProjectDirs::from("com", "omnicopy", "OmniCopy")
            .map(|dirs| dirs.data_dir().to_path_buf())
            .unwrap_or_else(|| PathBuf::from("data"))
    });

    let _ = std::fs::create_dir_all(&data_dir);
    let db_path = data_dir.join("clips.db");
    let blob_dir = data_dir.join("blobs");

    let db = match Database::new(&db_path, &blob_dir) {
        Ok(db) => Arc::new(db),
        Err(error) => fatal_startup_error(&format!(
            "SnipyNest could not open its clipboard history.

{error}"
        )),
    };
    let mut startup_notices = Vec::new();
    let mut settings_read = true;
    let mut preferences = match db.load_preferences_checked() {
        Ok(loaded) => {
            if !loaded.repaired.is_empty() {
                // Save the repaired copy now; the stored original is kept as a backup.
                let _ = db.save_preferences(&loaded.preferences);
                startup_notices.push(format!(
                    "Some settings couldn’t be read and were reset: {}. Check them in Settings.",
                    loaded.repaired.join(", ")
                ));
            }
            loaded.preferences
        }
        Err(error) => {
            // The settings table itself is unreadable: run with defaults but never save over it.
            eprintln!("Preferences could not be read; using defaults: {error}");
            startup_notices.push("Settings couldn’t be read, so SnipyNest is using its defaults for now.".into());
            settings_read = false;
            Default::default()
        }
    };
    let capture_paused = Arc::new(AtomicBool::new(preferences.capture_paused));
    let shared_preferences = Arc::new(RwLock::new(preferences.clone()));
    let preferences_for_worker = shared_preferences.clone();
    // Housekeeping waits until the app is up: on a busy PC it must not delay the first
    // window or the shortcuts. Titles are off by default, so new clips never get one meanwhile.
    {
        let db = db.clone();
        let cleanup_dir = data_dir.clone();
        let (titles, retention) = (preferences.save_window_titles, i64::from(preferences.trash_retention_days));
        if titles { let _ = db.set_save_window_titles(true); }
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(8));
            // Never empty Trash by a default the person may not have chosen.
            if settings_read { let _ = db.prune_old_trash(retention); }
            legacy_cleanup::remove_browser_connection(&cleanup_dir);
            if !titles {
                if let Err(error) = db.set_save_window_titles(false) {
                    eprintln!("Stored window titles could not be removed: {error}");
                }
            }
        });
    }
    let stager = Arc::new(DragDropStager::new(data_dir.join("drops")));
    stager.cleanup_old_sessions(std::time::Duration::ZERO);
    let interaction_active = Arc::new(AtomicBool::new(false));
    let native_drag_active = Arc::new(AtomicBool::new(false));
    let listener_holder = Arc::new(RwLock::new(None));

    let image_arrivals = Arc::new(parking_lot::Mutex::new(
        clipboard::arrival::ImageArrivals::default(),
    ));
    let arrivals_for_worker = image_arrivals.clone();
    let db_for_listener = db.clone();
    let app_handle_holder = Arc::new(RwLock::new(None::<AppHandle>));
    let app_handle_for_listener = app_handle_holder.clone();
    let app_handle_for_hotkey = app_handle_holder.clone();
    let (capture_sender, capture_receiver) =
        std::sync::mpsc::sync_channel::<(clipboard::ClipboardItem, window::MonitorBounds)>(8);
    let pending_bytes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let bytes_for_worker = pending_bytes.clone();
    let app_for_queue_errors = app_handle_holder.clone();

    // Snapshot clipboard events promptly; encoding and SQLite work live on an
    // event-driven worker with a strict 64 MB pending payload budget.
    std::thread::spawn(move || {
        let arrivals = arrivals_for_worker;
        // Seed fingerprints only: restoring recent history after restart stays quiet.
        if let Ok(clips) = db_for_listener.query_clips_with_previews(&storage::ClipFilter {
            clip_type: Some("image".into()),
            limit: Some(64),
            ..Default::default()
        }) {
            for (index,clip) in clips.iter().rev().enumerate() {
                arrivals.lock().should_notify_preview(&clip.hash, None, if index>=clips.len().saturating_sub(16) {clip.thumbnail.as_deref()} else {None});
            }
        }
        while let Ok((item, monitor)) = capture_receiver.recv() {
            let marked = item.marked;
            let weight = item.pdf.as_ref().map_or(0, |pdf| pdf.len())
                + item.text.as_ref().map_or(0, |text| text.len())
                + item.image_png.as_ref().map_or(0, |image| image.len());
            // Privacy comes before any write: a skipped copy never reaches the database.
            let skipped = {
                let preferences = preferences_for_worker.read();
                privacy::check(
                    &privacy::Copy { app: item.source_app.as_deref(), title: item.source_title.as_deref(), text: item.text.as_deref() },
                    &privacy::Rules {
                        ignored_apps: &preferences.ignored_apps,
                        ignored_title_words: &preferences.ignored_title_words,
                        secret_allowed_apps: &preferences.secret_allowed_apps,
                    },
                )
            };
            if let Some(skip) = skipped {
                drop(item);
                bytes_for_worker.fetch_sub(weight, Ordering::Relaxed);
                if let Some(app) = app_handle_for_listener.read().as_ref() {
                    let _ = app.emit("clip-skipped", serde_json::json!({ "reason": skip.reason() }));
                    if skip == privacy::Skip::Once {
                        let _ = app.emit("ignore-next-copy", false);
                    }
                }
                continue;
            }
            let mut pdf_picture = None;
            let inserted = if let Some(pdf) = item.pdf {
                let saved = db_for_listener.insert_pdf(
                    &pdf,
                    item.image_png.as_deref(),
                    item.source_app.as_deref(),
                    item.source_title.as_deref(),
                );
                if let (Ok(clip), Some(png)) = (&saved, item.image_png) {
                    pdf_picture = Some((clip.hash.clone(), png));
                }
                saved
            } else if let Some(text) = item.text {
                let clip_type = crate::clipboard::classify::classify_text(&text);

                db_for_listener.insert_text(
                    &text,
                    clip_type,
                    item.source_app.as_deref(),
                    item.source_title.as_deref(),
                )
            } else if let Some(image_bytes) = item.image_png {
                db_for_listener.insert_image(
                    &image_bytes,
                    item.source_app.as_deref(),
                    item.source_title.as_deref(),
                )
            } else {
                bytes_for_worker.fetch_sub(weight, Ordering::Relaxed);
                continue;
            };
            bytes_for_worker.fetch_sub(weight, Ordering::Relaxed);
            if let Some(app) = app_handle_for_listener.read().as_ref() {
                match inserted {
                    Ok(mut clip) => {
                        if let Some(text) = clip.text_content.as_mut() {
                            *text = text.chars().take(4096).collect();
                        }
                        let toast = matches!(clip.clip_type, ClipType::Image | ClipType::File)
                            && arrivals
                                .lock()
                                .should_notify_marked(&clip.hash, clip.source_app.as_deref(), if clip.clip_type==ClipType::Image {clip.thumbnail.as_deref()} else {None}, marked);
                        crate::perf::mark_with("arrival", if toast { "toast" } else { "saved_quietly" }, || format!("type={:?},app={}", clip.clip_type, clip.source_app.as_deref().unwrap_or("-")));
                        if toast {
                            let app2 = app.clone();
                            let arrival = clip.clone();
                            let _ = app.run_on_main_thread(move || {
                                window::image_arrived(&app2, &arrival, monitor, true)
                            });
                        }
                        let _ = app.emit("new-clip", clip);
                    }
                    Err(error) => {
                        let _ = app.emit("capture-error", serde_json::json!({"message": format!("Clipboard capture could not be saved: {}", error)}));
                    }
                }
            }
            // After the toast: encoding a long page's picture takes a moment. The next copy
            // waits in the queue, so a re-copy of this picture is always checked against it.
            if let Some((hash, png)) = pdf_picture {
                let _ = db_for_listener.remember_pdf_picture(&hash, &png);
            }
        }
    });
    let listener = ClipboardListener::start(
        move |item, cursor| {
            let weight = item.pdf.as_ref().map_or(0, |pdf| pdf.len())
                + item.text.as_ref().map_or(0, |text| text.len())
                + item.image_png.as_ref().map_or(0, |image| image.len());
            // Big captures in a row (full-page shots) wait up to 5 s for the ones before them
            // to be saved, instead of being refused at once as in 2.0.0.
            let reserve = || pending_bytes
                .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |used| {
                    used.checked_add(weight)
                        .filter(|total| *total <= 64 * 1024 * 1024)
                })
                .is_ok();
            let mut reserved = reserve();
            for _ in 0..100 {
                if reserved || weight > 64 * 1024 * 1024 { break; }
                std::thread::sleep(std::time::Duration::from_millis(50));
                reserved = reserve();
            }
            let monitor = window::monitor_work_area_at(cursor);
            let queued = reserved && {
                let mut job = Some((item, monitor));
                let mut sent = false;
                for _ in 0..100 {
                    match capture_sender.try_send(job.take().unwrap()) {
                        Ok(()) => { sent = true; break; }
                        Err(std::sync::mpsc::TrySendError::Full(back)) => { job = Some(back); std::thread::sleep(std::time::Duration::from_millis(50)); }
                        Err(std::sync::mpsc::TrySendError::Disconnected(_)) => break,
                    }
                }
                sent
            };
            if !queued {
                if reserved {
                    pending_bytes.fetch_sub(weight, Ordering::Relaxed);
                }
                if let Some(app) = app_for_queue_errors.read().as_ref() {
                    let _ = app.emit("capture-error", serde_json::json!({"message": "Clipboard capture queue is full. Copy the item again after saving finishes."}));
                }
            }
        },
        move |action| {
            // Global hotkey toggles OmniCopy sidebar from anywhere in Windows
            if let Some(app) = app_handle_for_hotkey.read().as_ref() {
                let app2 = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if action == 0 {
                        window::recover_after_resume(&app2);
                    } else if action == 5 {
                        let _ = window::library::show(&app2);
                    } else if action == 4 {
                        tauri::async_runtime::spawn(async move {
                            if let Err(error) = screen_capture::capture_monitor(app2.clone()).await
                            {
                                let _ = app2
                                    .emit("capture-error", serde_json::json!({"message":error}));
                            }
                        });
                    } else if action == 1 {
                        tauri::async_runtime::spawn(async move {
                            if let Err(error) = commands::capture_screen(app2.clone()).await {
                                let _ = app2
                                    .emit("capture-error", serde_json::json!({"message":error}));
                            }
                        });
                    } else if let Some(window) = app2.get_webview_window("main") {
                        commands::toggle_window_visibility(&window);
                    }
                });
            }
        },
        capture_paused.clone(),
        preferences.snip_shortcut.clone(),
        preferences.history_shortcut.clone(),
        preferences.quick_capture_shortcut.clone(),
    );

    *listener_holder.write() = Some(listener);

    let app_for_keys = app_handle_holder.clone();
    let single_keys = keyboard::Service::start(move |action| {
        if let Some(app) = app_for_keys.read().as_ref() {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let result = match action {
                    keyboard::Action::Snip => commands::capture_screen(app.clone()).await,
                    keyboard::Action::Snapshot => {
                        screen_capture::capture_monitor(app.clone()).await
                    }
                    keyboard::Action::Record => {
                        recording::session::toggle(&app);
                        Ok(())
                    }
                    keyboard::Action::History => {
                        let app2 = app.clone();
                        app.run_on_main_thread(move || {
                            if let Some(window) = app2.get_webview_window("main") {
                                commands::toggle_window_visibility(&window);
                            }
                        })
                        .map_err(|e| e.to_string())
                    }
                };
                if let Err(message) = result {
                    let _ = app.emit("capture-error", serde_json::json!({"message":message}));
                }
            });
        }
    })
    .expect("Keyboard service unavailable");
    // Single keys stay as the person left them. If Windows refuses one now (another app holds
    // it), the setting is kept and the person is told, instead of it being switched off.
    if let Err(error) = single_keys.apply(
        preferences.single_key_enabled,
        &preferences.single_key_bindings,
    ) {
        eprintln!("Single keys: {error}");
        startup_notices.push(format!("Single keys aren’t active: {error}"));
    }

    let app_for_quick = app_handle_holder.clone();
    let quick_keys = quick_keys::Service::start(move || {
        if let Some(app) = app_for_quick.read().as_ref() {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Err(message) = quick_clipboard::toggle(&handle) { let _ = handle.emit("capture-error", serde_json::json!({"message":message})); }
            });
        }
    }).expect("Quick Clipboard keyboard service unavailable");
    if let Err(error) = quick_keys.apply(&preferences.quick_clipboard_shortcut, preferences.replace_win_v) {
        preferences.replace_win_v = false;
        // Keep a usable fallback if Win+V is reserved. Never change a user's history shortcut.
        let _ = quick_keys.apply(&preferences.quick_clipboard_shortcut, false);
        *quick_keys.error.lock()=Some(error.clone());
        eprintln!("Quick Clipboard shortcut: {error}");
    }
    let app_for_record = app_handle_holder.clone();
    let record_keys = record_key::Service::start(move || {
        if let Some(app) = app_for_record.read().as_ref() {
            recording::session::toggle(app);
        }
    }).expect("Record screen shortcut service unavailable");
    // Kept as the person set it; if another app holds it now, they are told.
    if let Err(error) = record_keys.apply(&preferences.record_shortcut) {
        eprintln!("Record screen shortcut: {error}");
        startup_notices.push(format!("The Record screen shortcut isn’t active: {error}"));
    }
    let media_db = db.clone();
    let state = AppState {
        startup_notices: parking_lot::Mutex::new(startup_notices),
        quick_keys,
        record_keys,
        single_keys,
        data_dir,
        editor_expanded: Arc::new(AtomicBool::new(false)),
        pad_unread: std::sync::atomic::AtomicUsize::new(0),
        image_arrivals,
        db,
        stager,
        interaction_active,
        native_drag_active,
        window_move_active: Arc::new(AtomicBool::new(false)),
        capture_paused,
        preferences: {
            // Start-up may have turned keys off above; the worker shares the same settings.
            *shared_preferences.write() = preferences;
            shared_preferences
        },
        _listener: listener_holder,
    };

    media::register(tauri::Builder::default(), media_db)
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .manage(region_capture::RegionState::default())
        .manage(quick_clipboard::State::default())
        .manage(recording::session::State::default())
        .setup(move |app| {
            let app_handle = app.handle().clone();
            window::pad_timer::initialize(app_handle.clone());
            window::follow_pointer(app_handle.clone());
            if app.state::<AppState>().preferences.read().start_at_login {
                let _ = preferences::set_start_at_login(true);
            }
            *app_handle_holder.write() = Some(app_handle.clone());
            if app.state::<AppState>().preferences.read().replace_win_v {
                quick_keys::hand_over_win_v(app_handle.clone(), true, false);
            }

            // Create System Tray Menu
            let toggle_item = MenuItem::with_id(app, "toggle", "Open Library", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit SnipyNest", true, None::<&str>)?;
            let snip_item = MenuItem::with_id(app, "snip", "Screen snip", true, None::<&str>)?;
            let record_item = MenuItem::with_id(app, "record", "Record screen", true, None::<&str>)?;
            recording::session::set_tray_item(app.handle(), record_item.clone());
            let quick_item = MenuItem::with_id(app, "quick", "Quick Clipboard", true, None::<&str>)?;
            let pad_item = MenuItem::with_id(app, "pad", "Show Capture Pad", true, None::<&str>)?;
            let ignore_item = MenuItem::with_id(app, "ignore-next", "Ignore next copy", true, None::<&str>)?;
            let reset_item =
                MenuItem::with_id(app, "reset-pad", "Reset Pad position", true, None::<&str>)?;
            let disarm_item = MenuItem::with_id(
                app,
                "disarm-keys",
                "Disable single-key mode",
                true,
                None::<&str>,
            )?;
            let menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &quick_item,
                    &snip_item,
                    &record_item,
                    &ignore_item,
                    &pad_item,
                    &reset_item,
                    &disarm_item,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::new();
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "quick" => { let _ = quick_clipboard::from_tray(app); }
                    "toggle" => {
                        if let Some(window) = app.get_webview_window("main") {
                            commands::toggle_window_visibility(&window);
                        }
                    }
                    "snip" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Err(error) = commands::capture_screen(app.clone()).await {
                                let _ =
                                    app.emit("capture-error", serde_json::json!({"message":error}));
                            }
                        });
                    }
                    "record" => recording::session::toggle(app),
                    "pad" => {
                        let _ = window::show_capture_pad(app.clone());
                    }
                    "ignore-next" => {
                        commands::ignore_next_copy(app.clone(), true);
                    }
                    "reset-pad" => {
                        let _ = window::reset_capture_pad(app.clone());
                    }
                    "quit" => {
                        // A recording running is finished and kept before SnipyNest closes.
                        recording::session::finish_for_exit(app);
                        window::library::before_exit(app);
                        app.exit(0);
                    }
                    "disarm-keys" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            let _ = keyboard::disarm_now(app);
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button,
                        button_state,
                        ..
                    } => {
                        if button == tauri::tray::MouseButton::Left
                            && button_state == tauri::tray::MouseButtonState::Up
                        {
                            let app = tray.app_handle();
                            if let Some(window) = app.get_webview_window("main") {
                                commands::toggle_window_visibility(&window);
                            }
                        }
                    }
                    TrayIconEvent::DoubleClick { button, .. } => {
                        if button == tauri::tray::MouseButton::Left {
                            let app = tray.app_handle();
                            let _ = window::library::show(app);
                        }
                    }
                    _ => {}
                })
                .build(app)?;

            // Configure Main Window
            if let Some(window) = app.get_webview_window("main") {
                // The Library is a normal window: taskbar button, Alt+Tab, Snap and the
                // place it was left in (ADR 0027).
                window::library::restore(app.handle());
                if !std::env::args().any(|arg| arg == "--background") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }

            if let Some(popup) = app.get_webview_window(quick_clipboard::LABEL) {
                window::prepare_popup(&popup);
            }
            let _ = window::ensure_pad(app.handle());
            if app.state::<AppState>().preferences.read().pad_mode == "always" {
                let _ = window::show_capture_pad(app.handle().clone());
            }
            // Recordings cut off by a crash or power loss are finished and added, once the
            // app is up (like the rest of start-up housekeeping). Then browser recordings are
            // watched for (ADR 0039).
            let recover = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(8));
                recording::session::recover_leftovers(&recover);
                recording::downloads::sync(&recover);
            });
            Ok(())
        })
        .on_window_event(move |window, event| {
            if window.label() == "capture-overlay" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    region_capture::cancel(window.app_handle());
                }
                if let tauri::WindowEvent::Focused(false) = event {
                    if !window::has_native_focus(window) {
                        region_capture::cancel(window.app_handle());
                    }
                }
                return;
            }
            if window.label() == "capture-pad" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window::hide_pad_native(window.app_handle());
                }
                return;
            }
            if window.label() == quick_clipboard::LABEL {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); let _ = quick_clipboard::dismiss(window.app_handle(), None); }
                    // Clicking anywhere else closes the popup, like the Windows clipboard.
                    // Focus taken back while the shortcut is still held is not a click elsewhere.
                    tauri::WindowEvent::Focused(false) if quick_clipboard::just_opened(window.app_handle()) => { let _ = window.set_focus(); }
                    tauri::WindowEvent::Focused(false) if quick_clipboard::active(window.app_handle()) && !window::has_native_focus(window) => { let _ = quick_clipboard::dismiss(window.app_handle(), None); }
                    _ => {}
                }
                return;
            }
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::Focused(false) = event {
                window::panel::focus_lost(window.app_handle());
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window
                    .state::<AppState>()
                    .interaction_active
                    .load(Ordering::Relaxed)
                {
                    let _ = window.emit("editor-close-request", ());
                } else {
                    // X hides the Library; SnipyNest keeps running in the tray.
                    let _ = window::library::hide(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            window::appearance::system_accent_color,
            window::appearance::set_window_appearance,
            perf::perf_enabled,
            perf::perf_mark,
            quick_clipboard::get_quick_session,
            quick_clipboard::dismiss_quick_clipboard,
            quick_clipboard::open_quick_workspace,
            quick_clipboard::get_quick_clips,
            quick_clipboard::paste_quick_clip,
            region_capture::get_region_capture_snapshot,
            region_capture::get_region_capture_frame,
            region_capture::show_region_capture,
            region_capture::cancel_region_capture,
            region_capture::copy_region_capture,
            region_capture::finish_region_capture,
            region_capture::start_recording,
            recording::session::get_recording_status,
            recording::session::pause_recording,
            recording::session::set_recording_sources,
            recording::editor::get_video_details,
            recording::editor::export_video,
            recording::editor::cancel_video_export,
            recording::editor::save_video_frame,
            recording::session::stop_recording,
            recording::session::discard_recording,
            commands::show_clip_file,
            keyboard::disarm,
            keyboard::single_key_status,
            keyboard::begin_key_recording,
            keyboard::finish_key_recording,
            commands::prepare_clip_batch,
            commands::trash_clip_batch,
            commands::undo_clip_batch,
            sound::preview_capture_sound,
            window::pad_timer::set_pad_interacting,
            window::move_utility_window,
            window::settle_capture_pad,
            window::show_capture_pad,
            window::reset_capture_pad,
            window::dismiss_capture_pad,
            window::open_from_pad,
            window::get_pad_unread,
            save_as::save_clip_as,
            window::panel::get_library_layout,
            window::panel::set_library_as_window,
            window::panel::set_panel_options,
            window::panel::resize_panel,
            window::set_editor_mode,
            commands::get_shortcut_error,
            commands::get_interaction_status,
            commands::get_clips,
            commands::locate_clip_in_history,
            commands::get_clip_by_id,
            commands::open_clip_file,
            commands::toggle_clip_pin,
            commands::trash_clip,
            commands::restore_clip,
            commands::delete_clip_permanently,
            commands::empty_trash,
            commands::get_storage_stats,
            commands::copy_clip_to_clipboard,
            commands::copy_selected_text,
            commands::copy_image_base64_to_clipboard,
            commands::save_annotated_image,
            commands::save_image_pdf,
            commands::hide_library,
            commands::count_clips,
            commands::set_interaction_active,
            commands::start_native_drag,
            commands::export_clips_with_picker,
            commands::capture_screen,
            screen_capture::capture_monitor,
            commands::get_preferences,
            commands::update_preferences,
            commands::ignore_next_copy,
            commands::erase_all_data,
            commands::ignoring_next_copy,
            commands::set_capture_paused,
            commands::open_clip_link,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Startup failures happen before any window exists, and release builds abort on panic
/// without output. Tell the person what happened, then exit without touching their data.
fn fatal_startup_error(message: &str) -> ! {
    eprintln!("{message}");
    let text: Vec<u16> = message.encode_utf16().chain(std::iter::once(0)).collect();
    let title: Vec<u16> = "SnipyNest".encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            windows_sys::Win32::UI::WindowsAndMessaging::MB_ICONERROR
                | windows_sys::Win32::UI::WindowsAndMessaging::MB_OK,
        );
    }
    std::process::exit(1)
}
