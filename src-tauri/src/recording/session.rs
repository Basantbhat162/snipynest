//! The app's one recording, from Start to the saved Clip (ADR 0036): the countdown, the
//! recording bar (its own small window, made at Start and closed at Stop), the frame around
//! the area, and what Stop does (the file becomes a video Clip and the Capture toast shows it).
use super::{Options, Recorder, Status};
use crate::screen_capture::ScreenRect;
use crate::storage::db::NewVideo;
use parking_lot::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const BAR: &str = "recording-bar";
/// The recording bar's window, in logical pixels: the card plus a margin for its shadow.
const BAR_SIZE: (f64, f64) = (456.0, 64.0);

#[derive(Default)]
enum Phase {
    #[default]
    Idle,
    /// Waiting out the countdown (`left` seconds) before recording starts.
    Counting { token: u64, left: u32 },
    /// The recorder is starting (about a third of a second).
    Starting { token: u64 },
    Recording(Recorder),
    /// Stop was pressed; the file is being finished.
    Stopping,
}

struct Frame(super::border::Border);
// The frame's windows are only touched on the UI thread; the handle just travels there.
unsafe impl Send for Frame {}

#[derive(Default)]
pub struct State {
    phase: Mutex<Phase>,
    token: AtomicU64,
    frame: Mutex<Option<Frame>>,
    tray_item: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
}

#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BarStatus {
    /// "idle", "countdown", "starting", "recording" or "stopping".
    pub phase: &'static str,
    pub countdown: u32,
    #[serde(flatten)]
    pub recorder: Option<Status>,
}

fn state(app: &AppHandle) -> &State {
    app.state::<State>().inner()
}

/// True from Start until the recording is saved or discarded.
pub fn busy(app: &AppHandle) -> bool {
    !matches!(*state(app).phase.lock(), Phase::Idle)
}

pub fn status(app: &AppHandle) -> BarStatus {
    match &*state(app).phase.lock() {
        Phase::Idle => BarStatus { phase: "idle", ..Default::default() },
        Phase::Counting { left, .. } => BarStatus { phase: "countdown", countdown: *left, recorder: None },
        Phase::Starting { .. } => BarStatus { phase: "starting", ..Default::default() },
        Phase::Recording(recorder) => BarStatus { phase: "recording", countdown: 0, recorder: Some(recorder.status()) },
        Phase::Stopping => BarStatus { phase: "stopping", ..Default::default() },
    }
}

/// The tray's Record item, so its words can follow the recording.
pub fn set_tray_item(app: &AppHandle, item: tauri::menu::MenuItem<tauri::Wry>) {
    *state(app).tray_item.lock() = Some(item);
}

fn changed(app: &AppHandle) {
    let recording = busy(app);
    // Cloned out first: from another thread, set_text waits for the UI thread, which may be
    // waiting for this lock in its own call.
    let item = state(app).tray_item.lock().clone();
    if let Some(item) = item {
        let _ = item.set_text(if recording { "Stop recording" } else { "Record screen" });
    }
    let _ = app.emit_to(BAR, "recording-changed", status(app));
}

fn report(app: &AppHandle, message: impl Into<String>) {
    let _ = app.emit("capture-error", serde_json::json!({ "message": message.into() }));
}

/// The shortcut, the tray and the single key: start a recording by choosing an area (the snip
/// screen opens in Record mode), or stop the one running.
pub fn toggle(app: &AppHandle) {
    let idle = matches!(*state(app).phase.lock(), Phase::Idle);
    if idle {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(message) = crate::region_capture::start_mode(app.clone(), crate::region_capture::Mode::Record).await {
                report(&app, message);
            }
        });
    } else {
        stop(app);
    }
}

/// Starts recording `region` (physical desktop pixels) after the countdown, if it is on.
/// `input` draws clicks and keys into the video (ADR 0037).
pub fn begin(app: &AppHandle, region: ScreenRect, system_audio: bool, mic: bool, input: bool) -> Result<(), String> {
    let countdown = app.state::<crate::AppState>().inner().preferences.read().record_countdown;
    let token = {
        let mut phase = state(app).phase.lock();
        if !matches!(*phase, Phase::Idle) {
            return Err("A recording is already running.".into());
        }
        let token = state(app).token.fetch_add(1, Ordering::SeqCst) + 1;
        *phase = Phase::Counting { token, left: if countdown { 3 } else { 0 } };
        token
    };
    remember_choices(app, system_audio, mic, input);
    let app = app.clone();
    std::thread::Builder::new()
        .name("snipynest-recording-start".into())
        .spawn(move || run(app, token, region, system_audio, mic, input))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// The Start bar's switches are the next recording's defaults.
fn remember_choices(app: &AppHandle, system_audio: bool, mic: bool, input: bool) {
    let state = app.state::<crate::AppState>();
    let mut preferences = state.preferences.write();
    if preferences.record_system_audio == system_audio && preferences.record_mic == mic && preferences.record_input == input {
        return;
    }
    preferences.record_system_audio = system_audio;
    preferences.record_mic = mic;
    preferences.record_input = input;
    let _ = state.db.save_preferences(&preferences);
    let _ = app.emit("preferences-changed", preferences.clone());
}

fn current(app: &AppHandle, token: u64) -> bool {
    match &*state(app).phase.lock() {
        Phase::Counting { token: t, .. } | Phase::Starting { token: t } => *t == token,
        _ => false,
    }
}

fn run(app: AppHandle, token: u64, region: ScreenRect, system_audio: bool, mic: bool, input: bool) {
    show_ui(&app, region);
    // Cancelled before the bar appeared: its Cancel ran first, so close what just opened.
    if !current(&app, token) {
        end_ui(&app);
        return;
    }
    changed(&app);
    let countdown = matches!(*state(&app).phase.lock(), Phase::Counting { left, .. } if left > 0);
    if countdown {
        for left in (1..=3).rev() {
            if let Phase::Counting { token: t, left: shown } = &mut *state(&app).phase.lock() {
                if *t == token {
                    *shown = left;
                }
            }
            changed(&app);
            for _ in 0..10 {
                std::thread::sleep(Duration::from_millis(100));
                if !current(&app, token) {
                    return;
                }
            }
        }
    } else {
        // The snip screen has just closed: let it leave the display before the first frame.
        std::thread::sleep(Duration::from_millis(200));
    }
    {
        let mut phase = state(&app).phase.lock();
        if !matches!(*phase, Phase::Counting { token: t, .. } if t == token) {
            return;
        }
        *phase = Phase::Starting { token };
    }
    changed(&app);
    let options = {
        let shared = app.state::<crate::AppState>();
        let preferences = shared.preferences.read();
        preferences.recordings_folder().map(|folder| Options {
            region,
            fps: preferences.record_fps,
            high_quality: preferences.record_quality == "high",
            system_audio,
            mic,
            cursor: true,
            folder,
            show_input: input,
        })
    };
    let Some(options) = options else {
        if end_if_ours(&app, token) {
            report(&app, "SnipyNest couldn't find your Videos folder. Choose a recordings folder in Settings.");
        }
        return;
    };
    crate::perf::mark("record", "starting");
    let started = Recorder::start(options);
    crate::perf::mark_with("record", "started", || format!("ok={}", started.is_ok()));
    let mut phase = state(&app).phase.lock();
    match started {
        Ok(recorder) if matches!(*phase, Phase::Starting { token: t } if t == token) => {
            *phase = Phase::Recording(recorder);
        }
        // Discarded while starting.
        Ok(recorder) => {
            drop(phase);
            recorder.discard();
            return;
        }
        Err(message) => {
            drop(phase);
            if end_if_ours(&app, token) {
                report(&app, message);
            }
            return;
        }
    }
    drop(phase);
    changed(&app);
}

/// A start that failed: back to idle, unless it was cancelled meanwhile (and another
/// recording may have begun, whose bar and frame must stay). True when it was still ours.
fn end_if_ours(app: &AppHandle, token: u64) -> bool {
    {
        let mut phase = state(app).phase.lock();
        if !matches!(*phase, Phase::Starting { token: t } if t == token) {
            return false;
        }
        *phase = Phase::Idle;
    }
    end_ui(app);
    changed(app);
    true
}

/// Ends the recording and saves it, or cancels a countdown.
pub fn stop(app: &AppHandle) {
    let recorder = {
        let mut phase = state(app).phase.lock();
        match std::mem::take(&mut *phase) {
            Phase::Recording(recorder) => {
                *phase = Phase::Stopping;
                recorder
            }
            Phase::Counting { .. } | Phase::Starting { .. } => {
                // Nothing recorded yet: Stop here is Cancel.
                drop(phase);
                end_ui(app);
                changed(app);
                return;
            }
            other => {
                *phase = other;
                return;
            }
        }
    };
    end_ui(app);
    changed(app);
    let app = app.clone();
    std::thread::spawn(move || {
        let finished = recorder.stop();
        *state(&app).phase.lock() = Phase::Idle;
        changed(&app);
        match finished {
            Ok(finished) => save(&app, finished),
            Err(message) => report(&app, format!("The recording couldn't be saved: {message}")),
        }
    });
}

/// Ends the recording and deletes it, or cancels a countdown.
pub fn discard(app: &AppHandle) {
    let recorder = {
        let mut phase = state(app).phase.lock();
        match std::mem::take(&mut *phase) {
            Phase::Recording(recorder) => {
                *phase = Phase::Stopping;
                Some(recorder)
            }
            Phase::Counting { .. } | Phase::Starting { .. } => None,
            other => {
                *phase = other;
                return;
            }
        }
    };
    end_ui(app);
    changed(app);
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some(recorder) = recorder {
            recorder.discard();
            *state(&app).phase.lock() = Phase::Idle;
        }
        changed(&app);
    });
}

/// Pause or resume. Ignored unless recording.
pub fn pause(app: &AppHandle, paused: bool) {
    if let Phase::Recording(recorder) = &*state(app).phase.lock() {
        recorder.pause(paused);
    }
    changed(app);
}

/// Turns system sound, the mic, and clicks and keys on or off while recording.
pub fn set_sources(app: &AppHandle, system_audio: bool, mic: bool, input: bool) {
    if let Phase::Recording(recorder) = &*state(app).phase.lock() {
        recorder.set_sources(system_audio, mic);
        recorder.set_input(input);
    }
    changed(app);
}

/// Quitting SnipyNest: the recording running is finished and saved first, and one being
/// finished is given up to 5 s to complete.
pub fn finish_for_exit(app: &AppHandle) {
    let recorder = {
        let mut phase = state(app).phase.lock();
        match std::mem::replace(&mut *phase, Phase::Stopping) {
            Phase::Recording(recorder) => recorder,
            other => {
                *phase = other;
                drop(phase);
                for _ in 0..50 {
                    if !matches!(*state(app).phase.lock(), Phase::Stopping) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                return;
            }
        }
    };
    end_ui(app);
    if let Ok(finished) = recorder.stop() {
        save_clip(app, &finished, "Screen recording");
    }
    *state(app).phase.lock() = Phase::Idle;
}

fn save_clip(app: &AppHandle, finished: &super::Finished, title: &str) -> Option<crate::storage::Clip> {
    let state = app.state::<crate::AppState>();
    match state.db.insert_video(&NewVideo {
        path: &finished.path,
        width: finished.width,
        height: finished.height,
        duration_ms: finished.duration_ms,
        bytes: finished.bytes,
        poster_png: finished.poster_png.as_deref(),
        source_app: Some("SnipyNest"),
        source_title: Some(title),
    }) {
        Ok(clip) => {
            let _ = app.emit("new-clip", &clip);
            Some(clip)
        }
        Err(error) => {
            report(app, format!("The recording was saved to {}, but the Library couldn't add it: {error}", finished.path.display()));
            None
        }
    }
}

fn save(app: &AppHandle, finished: super::Finished) {
    crate::perf::mark_with("record", "saved", || format!("ms={},bytes={},dropped={},software={}", finished.duration_ms, finished.bytes, finished.dropped_frames, finished.software));
    if let Some(notice) = &finished.notice {
        report(app, notice.clone());
    }
    let Some(clip) = save_clip(app, &finished, "Screen recording") else { return };
    let handle = app.clone();
    let open_editor = app.state::<crate::AppState>().preferences.read().record_open_editor;
    let _ = app.run_on_main_thread(move || {
        if open_editor {
            if let Err(error) = super::editor::open_editor(&handle, &clip) {
                report(&handle, error);
            }
        } else {
            crate::window::image_arrived(&handle, &clip, crate::window::active_monitor_work_area(), false);
        }
    });
}

/// Recordings left by a crash, found when SnipyNest starts: finished into MP4s and added.
pub fn recover_leftovers(app: &AppHandle) {
    let Some(folder) = app.state::<crate::AppState>().preferences.read().recordings_folder() else { return };
    super::editor::remove_leftovers(&folder);
    for path in super::recover(&folder) {
        let _com = super::ComGuard::new();
        let (width, height, _) = super::encode::video_format(&path).unwrap_or((0, 0, 0));
        let duration_ms = super::encode::duration(&path).map(|units| (units / 10_000).max(0) as u64).unwrap_or(0);
        let bytes = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
        let finished = super::Finished { path, width, height, duration_ms, bytes, poster_png: None, software: false, dropped_frames: 0, notice: None };
        save_clip(app, &finished, "Recovered recording");
    }
}

/// Where the bar goes: centred under the area if there is room on its display, else above
/// it, else at the top of the display. All in physical pixels.
pub fn bar_position(region: ScreenRect, work: ScreenRect, bar: (i32, i32), gap: i32) -> (i32, i32) {
    let (width, height) = bar;
    let x = (region.x + region.width / 2 - width / 2).clamp(work.x, (work.x + work.width - width).max(work.x));
    let below = region.y + region.height + gap;
    let above = region.y - gap - height;
    let y = if below + height <= work.y + work.height {
        below
    } else if above >= work.y {
        above
    } else {
        work.y + gap
    };
    (x, y)
}

fn show_ui(app: &AppHandle, region: ScreenRect) {
    let (sent, done) = std::sync::mpsc::channel();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let centre = (region.x + region.width / 2, region.y + region.height / 2);
        let work = crate::window::monitor_work_area_at(centre);
        let display = crate::screen_capture::monitor_at(centre, false).unwrap_or(region);
        if let Some(frame) = super::border::Border::show(region, display, work.scale_factor) {
            if let Some(old) = handle.state::<State>().frame.lock().replace(Frame(frame)) {
                old.0.close();
            }
        }
        if let Err(error) = open_bar(&handle, region, work) {
            report(&handle, format!("The recording bar couldn't open: {error}. Stop with the tray icon."));
        }
        let _ = sent.send(());
    });
    let _ = done.recv_timeout(Duration::from_secs(5));
}

fn open_bar(app: &AppHandle, region: ScreenRect, work: crate::window::MonitorBounds) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let scale = work.scale_factor;
    let size = ((BAR_SIZE.0 * scale).round() as i32, (BAR_SIZE.1 * scale).round() as i32);
    let area = ScreenRect { x: work.x, y: work.y, width: work.width, height: work.height };
    let (x, y) = bar_position(region, area, size, (4.0 * scale).round() as i32);
    let bar = match app.get_webview_window(BAR) {
        Some(bar) => bar,
        None => {
            let bar = WebviewWindowBuilder::new(app, BAR, WebviewUrl::App("index.html".into()))
                .title("SnipyNest recording")
                .inner_size(BAR_SIZE.0, BAR_SIZE.1)
                .resizable(false)
                .decorations(false)
                .shadow(false)
                .transparent(true)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .focused(false)
                .build()
                .map_err(|error| error.to_string())?;
            if let Ok(hwnd) = bar.hwnd() {
                unsafe {
                    let h = hwnd.0 as _;
                    let style = GetWindowLongPtrW(h, GWL_EXSTYLE);
                    SetWindowLongPtrW(h, GWL_EXSTYLE, (style | WS_EX_TOOLWINDOW as isize) & !(WS_EX_APPWINDOW as isize));
                    // Never in the video, even when it sits over the recorded area.
                    if !(cfg!(debug_assertions) && std::env::var_os("SNIPYNEST_DEV_CAPTURABLE").is_some()) {
                        SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE);
                    }
                }
            }
            crate::window::keep_bare(&bar);
            bar
        }
    };
    let _ = bar.set_size(tauri::PhysicalSize::new(size.0 as u32, size.1 as u32));
    let _ = bar.set_position(tauri::PhysicalPosition::new(x, y));
    if let Ok(hwnd) = bar.hwnd() {
        unsafe {
            ShowWindow(hwnd.0 as _, SW_SHOWNOACTIVATE);
            SetWindowPos(hwnd.0 as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
    Ok(())
}

/// Closes the bar (its WebView goes with it, so nothing stays loaded) and the frame.
fn end_ui(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(frame) = handle.state::<State>().frame.lock().take() {
            frame.0.close();
        }
        if let Some(bar) = handle.get_webview_window(BAR) {
            let _ = bar.destroy();
        }
    });
}

fn from_bar(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != BAR {
        return Err("This action belongs to the recording bar".into());
    }
    Ok(())
}

// The bar's commands are async so they run off the UI thread: Stop closes the bar's own
// WebView, which must not happen inside that WebView's message callback.
#[tauri::command]
pub async fn get_recording_status(window: tauri::WebviewWindow) -> Result<BarStatus, String> {
    from_bar(&window)?;
    Ok(status(window.app_handle()))
}

#[tauri::command]
pub async fn pause_recording(window: tauri::WebviewWindow, paused: bool) -> Result<(), String> {
    from_bar(&window)?;
    pause(window.app_handle(), paused);
    Ok(())
}

#[tauri::command]
pub async fn set_recording_sources(window: tauri::WebviewWindow, system_audio: bool, mic: bool, input: bool) -> Result<(), String> {
    from_bar(&window)?;
    set_sources(window.app_handle(), system_audio, mic, input);
    Ok(())
}

#[tauri::command]
pub async fn stop_recording(window: tauri::WebviewWindow) -> Result<(), String> {
    from_bar(&window)?;
    stop(window.app_handle());
    Ok(())
}

#[tauri::command]
pub async fn discard_recording(window: tauri::WebviewWindow) -> Result<(), String> {
    from_bar(&window)?;
    discard(window.app_handle());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORK: ScreenRect = ScreenRect { x: 0, y: 0, width: 1920, height: 1040 };

    #[test]
    fn the_bar_sits_under_the_area_then_above_it_then_at_the_top() {
        let bar = (392, 64);
        assert_eq!(bar_position(ScreenRect { x: 600, y: 100, width: 400, height: 300 }, WORK, bar, 4), (604, 404));
        assert_eq!(bar_position(ScreenRect { x: 600, y: 700, width: 400, height: 300 }, WORK, bar, 4), (604, 632));
        assert_eq!(bar_position(ScreenRect { x: 0, y: 0, width: 1920, height: 1080 }, WORK, bar, 4), (764, 4));
        // Kept on the display at its sides.
        assert_eq!(bar_position(ScreenRect { x: 0, y: 100, width: 100, height: 100 }, WORK, bar, 4).0, 0);
        assert_eq!(bar_position(ScreenRect { x: 1880, y: 100, width: 40, height: 100 }, WORK, bar, 4).0, 1920 - 392);
    }
}
