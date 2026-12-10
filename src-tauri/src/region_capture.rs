//! One transient, in-memory screen selection. No clipboard/history write until an explicit action.
use base64::Engine;
use parking_lot::Mutex;
use tauri::{Emitter, Manager};
use std::sync::Arc;
use crate::{screen_capture::{CaptureGuard, CaptureFrame, capture_frame, desktop_rect, desktop_monitors, ScreenRect}, AppState};

/// What the snip screen is for: a picture, or choosing the area of a recording.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Snip,
    Record,
}

struct Session {
    id: String,
    frame: Arc<CaptureFrame>,
    screens: Vec<ScreenRect>,
    /// The desktop position of the frame's top-left pixel.
    origin: (i32, i32),
    /// Windows' number for each display, in `screens` order (0 when unknown).
    numbers: Vec<u32>,
    mode: Mode,
    active: Arc<std::sync::atomic::AtomicBool>,
    copying: Arc<std::sync::atomic::AtomicBool>,
    _guard: CaptureGuard,
}
#[derive(Default)]
pub struct RegionState(Mutex<Option<Session>>, std::sync::atomic::AtomicUsize);
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot { id: String, screens: Vec<ScreenRect>, mode: Mode, recording: bool, sound: Sound, main: MainDisplay, numbers: Vec<u32> }
/// Where the Windows main display's top-left corner is in the frame (Windows puts it at 0,0 of
/// the desktop), so the Display menu can name it "Main".
#[derive(Clone, Copy, serde::Serialize)]
pub struct MainDisplay { x: i32, y: i32 }
/// The Record bar's switches as they were last left (sound, and clicks and keys).
#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sound { system_audio: bool, mic: bool, input: bool }
fn last_sound(app: &tauri::AppHandle) -> Sound {
    let preferences = app.state::<crate::AppState>().inner().preferences.read();
    Sound { system_audio: preferences.record_system_audio, mic: preferences.record_mic, input: preferences.record_input }
}

/// True while a snip is on screen (from the frozen screen until it is copied or cancelled).
pub fn active(app: &tauri::AppHandle) -> bool {
    app.state::<RegionState>().0.lock().is_some()
}

pub fn cancel(app: &tauri::AppHandle) {
    let ended = app.state::<RegionState>().0.lock().take();
    if let Some(session) = ended {
        session.active.store(false, std::sync::atomic::Ordering::SeqCst);
        if let Some(window) = app.get_webview_window("capture-overlay") { let _ = window.hide(); }
        let _ = app.emit_to("capture-overlay", "region-cleared", &session.id);
    }
    crate::snip_freeze::close();
    crate::window::library::restore_after_capture(app);
}

pub async fn start(app: tauri::AppHandle) -> Result<(), String> {
    start_mode(app, Mode::Snip).await
}

/// Opens the snip screen, for a picture or to choose what to record.
pub async fn start_mode(app: tauri::AppHandle, mode: Mode) -> Result<(), String> {
    if mode == Mode::Record && crate::recording::session::busy(&app) {
        return Err("A recording is already running. Stop it with the recording bar first.".into());
    }
    let guard = CaptureGuard::begin()?;
    // A snip that fails before its session starts gives the Library back; after that,
    // cancel() does, however the session ends.
    let mut restore = crate::window::library::RestoreAfterCapture::new(&app);
    let state = app.state::<AppState>();
    if state.native_drag_active.load(std::sync::atomic::Ordering::Relaxed)
        || state.window_move_active.load(std::sync::atomic::Ordering::Relaxed)
        || state.interaction_active.load(std::sync::atomic::Ordering::Relaxed) {
        return Err("Finish the current edit or drag before starting an area capture".into());
    }
    let (send, receive) = std::sync::mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let result = (|| {
            let mut pointer = windows_sys::Win32::Foundation::POINT { x: 0, y: 0 };
            if unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut pointer) } == 0 { return Err("Windows could not locate the pointer".to_string()); }
            let rect = desktop_rect()?;
            let mut displays=desktop_monitors(rect);
            displays.sort_by_key(|screen| !(pointer.x>=screen.x && pointer.x<screen.x+screen.width && pointer.y>=screen.y && pointer.y<screen.y+screen.height));
            let mut screens=displays.clone();
            for screen in &mut screens {screen.x-=rect.x;screen.y-=rect.y;}
            let overlay = handle.get_webview_window("capture-overlay").ok_or("Area capture window is unavailable")?;
            crate::window::motion::disable_transitions(&overlay)?;
            // Moving or resizing a hidden window still costs a layout pass; skip it when the
            // desktop layout is unchanged since the last snip.
            let position = tauri::PhysicalPosition::new(rect.x, rect.y);
            let size = tauri::PhysicalSize::new(rect.width as u32, rect.height as u32);
            if overlay.outer_position().ok() != Some(position) { overlay.set_position(position).map_err(|e| e.to_string())?; }
            if overlay.inner_size().ok() != Some(size) { overlay.set_size(size).map_err(|e| e.to_string())?; }
            // Only a visible SnipyNest window needs the compositor to catch up before capture.
            let covered = ["main", "capture-pad", crate::quick_clipboard::LABEL].iter().any(|label| handle.get_webview_window(label).is_some_and(|window| window.is_visible().unwrap_or(false)));
            crate::quick_clipboard::dismiss(&handle, None)?;
            crate::window::library::hide_for_capture(&handle)?;
            crate::window::hide_pad_native(&handle)?;
            Ok::<_, String>((rect,screens,displays,covered))
        })();
        let _ = send.send(result);
    }).map_err(|e| e.to_string())?;
    let (rect,screens,displays,covered) = tauri::async_runtime::spawn_blocking(move || receive.recv()).await.map_err(|e| e.to_string())?.map_err(|_| "Area capture preparation stopped")??;
    let numbers = crate::screen_capture::display_numbers(&displays);
    crate::perf::mark("snip", "prepared");
    let frame = tauri::async_runtime::spawn_blocking(move || {
        // A just-hidden SnipyNest window must leave the composed desktop before it freezes.
        // Waiting for two compositions replaces the old fixed 40 ms sleep, and nothing waits
        // when no SnipyNest window was showing.
        if covered {
            for _ in 0..2 {
                if unsafe { windows_sys::Win32::Graphics::Dwm::DwmFlush() } < 0 {
                    // Composition unavailable (for example some remote sessions): fall back.
                    std::thread::sleep(std::time::Duration::from_millis(40));
                    break;
                }
            }
        }
        crate::perf::mark_with("snip", "settled", || format!("covered={covered}"));
        capture_frame(rect)
    }).await.map_err(|e| e.to_string())??;
    crate::perf::mark_with("snip", "captured", || format!("px={}x{}", rect.width, rect.height));
    let id = uuid::Uuid::new_v4().to_string();
    restore.disarm();
    let frame = Arc::new(frame);
    *app.state::<RegionState>().0.lock() = Some(Session { id: id.clone(), frame: frame.clone(), screens: screens.clone(), origin: (rect.x, rect.y), numbers: numbers.clone(), mode, active:Arc::new(std::sync::atomic::AtomicBool::new(true)), copying:Arc::new(std::sync::atomic::AtomicBool::new(false)), _guard: guard });
    // Freeze the screen now; the overlay replaces the freeze when it has drawn the frame.
    // A freeze that cannot show only costs the head start, never the snip.
    let (sent, shown) = std::sync::mpsc::channel();
    let freeze_app = app.clone();
    let freeze_id = id.clone();
    let _ = app.run_on_main_thread(move || {
        let current = freeze_app.state::<RegionState>().0.lock().as_ref().is_some_and(|session| session.id == freeze_id);
        let _ = sent.send(current && crate::snip_freeze::show(&freeze_app, frame, rect, &displays).is_ok());
    });
    let frozen = tauri::async_runtime::spawn_blocking(move || shown.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false)).await.unwrap_or(false);
    crate::perf::mark_with("snip", "frozen", || format!("shown={frozen}"));
    let recording = crate::recording::session::busy(&app);
    if let Err(error) = app.emit_to("capture-overlay", "region-start", &Snapshot { id: id.clone(), screens, mode, recording, sound: last_sound(&app), main: MainDisplay { x: -rect.x, y: -rect.y }, numbers: numbers.clone() }) { cancel(&app); return Err(error.to_string()); }
    crate::perf::mark("snip", "event_sent");
    // A failed WebView load cannot retain the screenshot/capture reservation forever.
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(15));
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let pending = handle.state::<RegionState>().0.lock().as_ref().is_some_and(|session| session.id == id);
            if pending && handle.get_webview_window("capture-overlay").is_some_and(|window| !window.is_visible().unwrap_or(false)) { cancel(&handle); }
        });
    });
    Ok(())
}

fn require_overlay(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "capture-overlay" { return Err("This action belongs to area capture".into()); }
    Ok(())
}

#[tauri::command]
pub fn get_region_capture_snapshot(window: tauri::WebviewWindow, state: tauri::State<'_, RegionState>) -> Result<Option<Snapshot>, String> {
    require_overlay(&window)?;
    let recording = crate::recording::session::busy(window.app_handle());
    Ok(state.0.lock().as_ref().map(|session| Snapshot { id: session.id.clone(), screens:session.screens.clone(), mode: session.mode, recording, sound: last_sound(window.app_handle()), main: MainDisplay { x: -session.origin.0, y: -session.origin.1 }, numbers: session.numbers.clone() }))
}

#[tauri::command]
pub async fn get_region_capture_frame(window: tauri::WebviewWindow, state: tauri::State<'_, RegionState>, id: String) -> Result<tauri::ipc::Response, String> {
    require_overlay(&window)?;
    let frame = state.0.lock().as_ref().filter(|s| s.id == id).map(|s| s.frame.clone()).ok_or("This area capture has ended")?;
    let bytes = frame.bmp().to_vec();
    crate::perf::mark_with("snip", "frame_served", || format!("bytes={}", bytes.len()));
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn show_region_capture(window: tauri::WebviewWindow, state: tauri::State<'_, RegionState>, id: String) -> Result<(), String> {
    require_overlay(&window)?;
    if !state.0.lock().as_ref().is_some_and(|session| session.id == id) { return Err("This area capture has ended".into()); }
    window.show().map_err(|e| e.to_string())?;
    let focused = window.set_focus().map_err(|e| e.to_string());
    crate::snip_freeze::close_soon(window.app_handle());
    crate::perf::mark("snip", "shown");
    focused
}

#[tauri::command]
pub fn cancel_region_capture(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    require_overlay(&window)?;
    if app.state::<RegionState>().0.lock().as_ref().is_some_and(|session| session.id == id) { cancel(&app); }
    Ok(())
}

#[tauri::command]
pub fn finish_region_capture(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, clip_id: Option<String>) -> Result<(), String> {
    require_overlay(&window)?;
    if !app.state::<RegionState>().0.lock().as_ref().is_some_and(|session| session.id == id) { return Err("This area capture has ended".into()); }
    cancel(&app);
    if let Some(id) = clip_id {
        if let Some(clip) = app.state::<AppState>().db.get_clip(&id).map_err(|e| e.to_string())? {
            crate::window::image_arrived(&app, &clip, crate::window::active_monitor_work_area(), false);
        }
    }
    Ok(())
}

/// Record mode's Start: the snip screen closes and the chosen area (frame pixels) is recorded.
#[tauri::command]
pub fn start_recording(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, selection: ScreenRect, system_audio: bool, mic: bool, input: bool) -> Result<(), String> {
    require_overlay(&window)?;
    let origin = app.state::<RegionState>().0.lock().as_ref().filter(|session| session.id == id).map(|session| session.origin).ok_or("This area capture has ended")?;
    if selection.width < crate::recording::plan::MIN_SIDE as i32 || selection.height < crate::recording::plan::MIN_SIDE as i32 {
        return Err("Choose an area of at least 32 × 32 pixels to record.".into());
    }
    if crate::recording::session::busy(&app) {
        return Err("A recording is already running.".into());
    }
    let region = ScreenRect { x: selection.x + origin.0, y: selection.y + origin.1, width: selection.width, height: selection.height };
    cancel(&app);
    crate::recording::session::begin(&app, region, system_audio, mic, input)
}

/// What Copy publishes: the selected frame pixels (no decode needed), or the editor's PNG.
enum CopySource {
    Selection { width: u32, height: u32, bgra: Vec<u8> },
    Encoded(Vec<u8>),
}

#[tauri::command]
pub async fn copy_region_capture(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, data_base64: Option<String>, selection: Option<ScreenRect>) -> Result<(), String> {
    require_overlay(&window)?;
    let (frame, copying) = {
        let state=app.state::<RegionState>();let current=state.0.lock();
        let session=current.as_ref().filter(|s|s.id==id).ok_or("This area capture has ended")?;
        (session.frame.clone(),session.copying.clone())
    };
    if copying.swap(true,std::sync::atomic::Ordering::SeqCst){return Err("Copy is already running".into());}
    crate::perf::mark_with("snip_copy", "start", || (if selection.is_some() {"kind=selection"} else {"kind=annotated"}).to_string());
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        struct Attempt(Arc<std::sync::atomic::AtomicBool>);
        impl Drop for Attempt{fn drop(&mut self){self.0.store(false,std::sync::atomic::Ordering::SeqCst);}}
        let _attempt=Attempt(copying);
        // Cheap preparation happens while the overlay is still up, so a bad request keeps it open.
        let source = if let Some(selection) = selection {
            CopySource::Selection { width: selection.width as u32, height: selection.height as u32, bgra: frame.crop_bgra(selection)? }
        } else {
            let data = data_base64.ok_or("The capture has no image")?;
            if data.len() > crate::storage::blob::MAX_ENCODED_IMAGE_BYTES * 4 / 3 + 128 { return Err("Image exceeds the 64 MiB limit".into()); }
            CopySource::Encoded(base64::engine::general_purpose::STANDARD.decode(data.split_once("base64,").map_or(data.as_str(), |(_, value)| value)).map_err(|e| e.to_string())?)
        };
        drop(frame);
        // The selection is final: close the overlay first, then encode and publish. Ending the
        // session here also decides a race with Escape: whichever ends it first wins.
        let monitor = crate::window::active_monitor_work_area();
        let close_handle = handle.clone();
        let (sent, ended) = std::sync::mpsc::channel();
        handle.run_on_main_thread(move || {
            let current = close_handle.state::<RegionState>().0.lock().as_ref().is_some_and(|s|s.id==id);
            if current { cancel(&close_handle); }
            let _ = sent.send(current);
        }).map_err(|e| e.to_string())?;
        if !ended.recv_timeout(std::time::Duration::from_secs(2)).map_err(|_| "The capture window did not respond. Try Copy again.")? {
            return Err("Copy was cancelled.".into());
        }
        crate::perf::mark("snip_copy", "overlay_hidden");
        let report = |message: &str| { let _ = handle.emit("capture-error", serde_json::json!({"message": message})); };
        let (png, copied) = match source {
            CopySource::Selection { width, height, bgra } => {
                let png = match crate::screen_capture::png_from_bgra(width, height, &bgra, true) {
                    Ok(png) => png,
                    Err(error) => { report(&format!("The area could not be copied: {error}")); return Ok(()); }
                };
                crate::perf::mark_with("snip_copy", "png_ready", || format!("bytes={}", png.len()));
                let copied = crate::clipboard::win32::set_clipboard_pixels_if(&png, width, height, &bgra, || true);
                (png, copied)
            }
            CopySource::Encoded(png) => {
                let copied = crate::clipboard::win32::set_clipboard_image(&png);
                (png, copied)
            }
        };
        crate::perf::mark_with("snip_copy", "clipboard_written", || format!("copied={copied}"));
        let paused = handle.state::<AppState>().capture_paused.load(std::sync::atomic::Ordering::Relaxed);
        if !paused {
            archive(handle.clone(), png, monitor, copied);
        }
        // History keeps the capture when the clipboard is busy, unless capture is paused.
        if !copied {
            report(if paused {
                "The clipboard was busy, so the area was not copied. Take the Screen snip again."
            } else {
                "The clipboard was busy, so the area was not copied. It was saved to history; copy it from there."
            });
        }
        Ok::<_, String>(())
    }).await.map_err(|e| e.to_string())?
}

fn archive(app: tauri::AppHandle, png: Vec<u8>, monitor: crate::window::MonitorBounds, copied: bool) {
    use std::sync::atomic::Ordering;
    let weight = png.len();
    if app.state::<RegionState>().1.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |used| used.checked_add(weight).filter(|n| *n <= 64 * 1024 * 1024)).is_err() {
        let _ = app.emit("capture-error", serde_json::json!({"message":"Image copied. History queue is full; this capture was not archived."}));
        return;
    }
    type Job=(tauri::AppHandle,Vec<u8>,crate::window::MonitorBounds,bool);
    static QUEUE:std::sync::OnceLock<std::sync::mpsc::SyncSender<Job>>=std::sync::OnceLock::new();
    let sender=QUEUE.get_or_init(||{
        let (sender,receiver)=std::sync::mpsc::sync_channel::<Job>(2);
        std::thread::spawn(move||while let Ok((app,png,monitor,copied))=receiver.recv(){
            archive_one(app,png,monitor,copied);
        });
        sender
    });
    if sender.try_send((app.clone(),png,monitor,copied)).is_err(){
        app.state::<RegionState>().1.fetch_sub(weight,Ordering::SeqCst);
        let _=app.emit("capture-error",serde_json::json!({"message":"Image copied. History queue is full; this capture was not archived."}));
    }
}
fn archive_one(app:tauri::AppHandle,png:Vec<u8>,monitor:crate::window::MonitorBounds,copied:bool){
        let weight=png.len();
        let state = app.state::<AppState>();
        let result = state.db.insert_image(&png, Some("SnipyNest"), Some("Area capture"));
        app.state::<RegionState>().1.fetch_sub(weight, std::sync::atomic::Ordering::SeqCst);
        match result {
            Ok(clip) => {
                state.image_arrivals.lock().should_notify(&clip.hash, None);
                let _ = app.emit("new-clip", &clip);
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || crate::window::image_arrived(&handle, &clip, monitor, copied));
            }
            Err(error) => { let _ = app.emit("capture-error", serde_json::json!({"message":format!("Image copied, but history could not save it: {error}")})); }
        }
}
