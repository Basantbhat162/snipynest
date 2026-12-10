use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

pub fn is_native_visible(window: &WebviewWindow) -> bool {
    window.hwnd().is_ok_and(|hwnd| unsafe {
        IsWindowVisible(hwnd.0 as _) != 0 && IsIconic(hwnd.0 as _) == 0
    })
}

/// The caption styles that make Windows draw a title bar.
const FRAME_STYLES: isize = (WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX) as isize;

/// The style a borderless popup should have: `style` without any caption parts.
pub fn bare_style(style: isize) -> isize {
    (style & !FRAME_STYLES) | WS_POPUP as isize
}

/// Makes a borderless window a plain popup. The window library keeps caption and system-menu
/// styles on undecorated windows and hides the title bar itself; a tool window with those
/// styles still shows a small "SnipyNest Capture Pad" title bar with a close button while it
/// is moved or activated. Without them Windows has no title bar to draw.
pub fn strip_frame(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    unsafe {
        let h = hwnd.0 as _;
        let style = GetWindowLongPtrW(h, GWL_STYLE);
        let bare = bare_style(style);
        if bare != style {
            SetWindowLongPtrW(h, GWL_STYLE, bare);
            SetWindowPos(
                h,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            );
        }
    }
}

/// Keeps a transparent borderless popup free of any Windows caption for its whole life.
///
/// The toast is transparent around its card, so whatever Windows once painted into the
/// window itself shows through there. A caption painted while Tao's caption styles were still
/// set (or put back by a later style update) stayed visible as a light "SnipyNest Capture Pad"
/// strip behind the card. This subclass refuses caption styles, never paints the frame, and
/// erases the window to transparent black so nothing old can show.
pub fn keep_bare(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    unsafe {
        windows_sys::Win32::UI::Shell::SetWindowSubclass(hwnd.0 as _, Some(bare_popup_proc), BARE_SUBCLASS, 0);
    }
    strip_frame(window);
    clear_surface(window);
}
const BARE_SUBCLASS: usize = 0x5350_4E42;
unsafe extern "system" fn bare_popup_proc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    message: u32,
    wparam: usize,
    lparam: isize,
    _id: usize,
    _data: usize,
) -> isize {
    use windows_sys::Win32::Graphics::Gdi::{FillRect, GetStockObject, BLACK_BRUSH};
    use windows_sys::Win32::UI::Shell::DefSubclassProc;
    match message {
        WM_STYLECHANGING if wparam as i32 == GWL_STYLE => {
            let change = &mut *(lparam as *mut STYLESTRUCT);
            change.styleNew = bare_style(change.styleNew as isize) as u32;
            0
        }
        // -1 tells Windows not to repaint the (absent) frame on activation.
        WM_NCACTIVATE => DefSubclassProc(hwnd, message, wparam, -1),
        WM_NCPAINT => 0,
        WM_ERASEBKGND => {
            let mut rect = std::mem::zeroed();
            if GetClientRect(hwnd, &mut rect) != 0 {
                // GDI black has zero alpha: fully transparent in this window.
                FillRect(wparam as _, &rect, GetStockObject(BLACK_BRUSH) as _);
            }
            1
        }
        _ => DefSubclassProc(hwnd, message, wparam, lparam),
    }
}
fn clear_surface(window: &WebviewWindow) {
    if let Ok(hwnd) = window.hwnd() {
        redraw_bare(hwnd.0 as isize);
    }
}
fn redraw_bare(hwnd: isize) {
    use windows_sys::Win32::Graphics::Gdi::{RedrawWindow, RDW_ERASE, RDW_ERASENOW, RDW_FRAME, RDW_INVALIDATE, RDW_UPDATENOW};
    unsafe {
        if IsWindowVisible(hwnd as _) != 0 {
            RedrawWindow(hwnd as _, std::ptr::null(), std::ptr::null_mut(), RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ERASENOW | RDW_UPDATENOW);
        }
    }
}

fn show_quiet(window: &WebviewWindow) {
    if window.label() == "capture-pad" {
        strip_frame(window);
    }
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            ShowWindow(hwnd.0 as _, SW_SHOWNOACTIVATE);
            if window.label() == "capture-pad" {
                SetWindowPos(
                    hwnd.0 as _,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }
    // After showing: Windows doesn't paint a hidden window, so erasing it earlier left the
    // stale caption strip in place (reproduced in a debug build, December 8).
    if window.label() == "capture-pad" {
        clear_surface(window);
        // The strip is painted again 20-160 ms after the first show (measured), behind the
        // page, so erase once more while the toast settles. RedrawWindow may be called from
        // any thread; it sends the paint messages to the window's own thread.
        if let Ok(hwnd) = window.hwnd() {
            let hwnd = hwnd.0 as isize;
            std::thread::spawn(move || {
                for wait in [120, 300, 700] {
                    std::thread::sleep(std::time::Duration::from_millis(wait));
                    redraw_bare(hwnd);
                }
            });
        }
    }
}

pub struct DragPresentation {
    windows: Vec<(WebviewWindow, isize, bool)>,
}
impl DragPresentation {
    pub fn begin(app: &AppHandle) -> Self {
        let mut windows = Vec::new();
        let hide = app
            .state::<crate::AppState>()
            .preferences
            .read()
            .hide_during_drag;
        for label in ["main", "capture-pad"] {
            if let Some(window) = app.get_webview_window(label) {
                if !is_native_visible(&window) {
                    continue;
                }
                if let Ok(hwnd) = window.hwnd() {
                    unsafe {
                        let h = hwnd.0 as _;
                        let style = GetWindowLongPtrW(h, GWL_EXSTYLE);
                        SetWindowLongPtrW(
                            h,
                            GWL_EXSTYLE,
                            style | WS_EX_LAYERED as isize | WS_EX_TRANSPARENT as isize,
                        );
                        let faded = !hide
                            && label == "main"
                            && SetLayeredWindowAttributes(h, 0, 30, LWA_ALPHA) != 0;
                        if !faded {
                            ShowWindow(h, SW_HIDE);
                        }
                        windows.push((window, style, !faded));
                    }
                }
            }
        }
        Self { windows }
    }
}
impl Drop for DragPresentation {
    fn drop(&mut self) {
        for (window, style, hidden) in &self.windows {
            if let Ok(hwnd) = window.hwnd() {
                unsafe {
                    SetLayeredWindowAttributes(hwnd.0 as _, 0, 255, LWA_ALPHA);
                    SetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE, *style);
                }
            }
            if *hidden {
                show_quiet(window);
            }
        }
    }
}

pub fn ensure_pad(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window("capture-pad") {
        return Ok(window);
    }
    let pad = WebviewWindowBuilder::new(app, "capture-pad", WebviewUrl::App("index.html".into()))
        .title("SnipyNest Capture Pad")
        .inner_size(super::PAD_WIDTH, super::PAD_HEIGHT)
        .resizable(false)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .build()
        .map_err(|e| e.to_string())?;
    if let Ok(hwnd) = pad.hwnd() {
        unsafe {
            let h = hwnd.0 as _;
            let style = GetWindowLongPtrW(h, GWL_EXSTYLE);
            SetWindowLongPtrW(
                h,
                GWL_EXSTYLE,
                (style | WS_EX_TOOLWINDOW as isize) & !(WS_EX_APPWINDOW as isize),
            );
            // Debug builds can opt out so the toast can be screenshotted while testing.
            if !(cfg!(debug_assertions) && std::env::var_os("SNIPYNEST_DEV_CAPTURABLE").is_some()) {
                SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE);
            }
        }
    }
    keep_bare(&pad);
    reset_pad_position(&pad);
    let position_path = app
        .state::<crate::AppState>()
        .data_dir
        .join("pad-position.json");
    if let Ok(bytes) = std::fs::read(position_path) {
        if let Ok((x, y)) = serde_json::from_slice::<(i32, i32)>(&bytes) {
            let _ = pad.set_position(tauri::PhysicalPosition::new(x, y));
            let _ = settle_capture_pad(app.clone());
        }
    }
    Ok(pad)
}
fn reset_pad_position(pad: &WebviewWindow) {
    place_pad(pad, super::active_monitor_work_area(), false);
}
fn place_pad(pad: &WebviewWindow, area: super::MonitorBounds, preserve: bool) {
    let previous = if preserve {
        pad.outer_position()
            .ok()
            .zip(pad.outer_size().ok())
            .map(|(p, s)| (p.x, p.y, s.width, s.height))
    } else {
        None
    };
    // On another display, keep the corner the user chose instead of jumping to the default.
    let (x, y, width, height) = match previous {
        Some(p) if !centre_inside(p, area) => {
            let from = super::monitor_work_area_at((p.0 + p.2 as i32 / 2, p.1 + p.3 as i32 / 2));
            super::pad_follow_placement(from, area, p)
        }
        _ => super::pad_placement(area, previous),
    };
    // Crossing to a display with another scale resizes the window on the way, so size first
    // and place again afterwards.
    let _ = pad.set_size(tauri::PhysicalSize::new(width, height));
    let _ = pad.set_position(tauri::PhysicalPosition::new(x, y));
    let _ = pad.set_size(tauri::PhysicalSize::new(width, height));
    let _ = pad.set_position(tauri::PhysicalPosition::new(x, y));
}
fn centre_inside(p: (i32, i32, u32, u32), area: super::MonitorBounds) -> bool {
    let (cx, cy) = (p.0 + p.2 as i32 / 2, p.1 + p.3 as i32 / 2);
    cx >= area.x && cx < area.x + area.width && cy >= area.y && cy < area.y + area.height
}

/// Moves a visible toast to the display the pointer is on, like the Windows notification
/// area does. Polls the pointer five times a second; cheap, and only acts on a change.
pub fn follow_pointer(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(200));
        let Some(pad) = app.get_webview_window("capture-pad") else { continue };
        if !is_native_visible(&pad) {
            continue;
        }
        let state = app.state::<crate::AppState>();
        if state.native_drag_active.load(Ordering::Relaxed)
            || state.window_move_active.load(Ordering::Relaxed)
            || super::pad_timer::interacting()
        {
            continue;
        }
        let area = super::active_monitor_work_area();
        // Read the rectangle natively: no round trip to the UI thread five times a second.
        let Ok(hwnd) = pad.hwnd() else { continue };
        let mut rect: windows_sys::Win32::Foundation::RECT = unsafe { std::mem::zeroed() };
        if unsafe { GetWindowRect(hwnd.0 as _, &mut rect) } == 0 {
            continue;
        }
        let current = (rect.left, rect.top, (rect.right - rect.left).max(0) as u32, (rect.bottom - rect.top).max(0) as u32);
        if centre_inside(current, area) {
            continue;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(pad) = handle.get_webview_window("capture-pad") {
                if is_native_visible(&pad) {
                    place_pad(&pad, area, true);
                }
            }
        });
    });
}
/// A new image or PDF capture was saved. `copied` says whether it is also on the clipboard,
/// so the Capture toast can say "Copied" or "Saved".
pub fn image_arrived(app: &AppHandle, clip: &crate::storage::Clip, monitor: super::MonitorBounds, copied: bool) {
    let state = app.state::<crate::AppState>();
    if !matches!(
        clip.clip_type,
        crate::storage::ClipType::Image | crate::storage::ClipType::File | crate::storage::ClipType::Video
    ) {
        return;
    }
    state.pad_unread.fetch_add(1, Ordering::Relaxed);
    if state.preferences.read().capture_sound {
        crate::sound::play(state.preferences.read().sound_volume);
    }
    let _ = app.emit("pad-updated", serde_json::json!({ "copied": copied }));
    super::pad_timer::arrival(app, monitor);
}

/// Whether the Library already shows a new capture, so the toast would only repeat it: it is
/// the window in use, or a kept-open panel beside your work. A Library left open behind other
/// windows (2.0.0 skipped the toast for any visible Library) does not count.
fn library_shows_it(visible: bool, foreground: bool, kept_open_panel: bool) -> bool {
    visible && (foreground || kept_open_panel)
}

// Returns false only while a native interaction temporarily prevents placement.
pub fn present_arrival(app: &AppHandle, monitor: super::MonitorBounds) -> bool {
    let state = app.state::<crate::AppState>();
    let covered = app.get_webview_window("main").is_some_and(|w| {
        let foreground = w.hwnd().is_ok_and(|hwnd| unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } == hwnd.0 as _);
        library_shows_it(is_native_visible(&w), foreground, super::panel::dressed() && super::panel::kept_open(app))
    });
    if state.preferences.read().pad_mode == "off" || covered {
        return true;
    }
    if state.native_drag_active.load(Ordering::Relaxed)
        || state.window_move_active.load(Ordering::Relaxed)
    {
        return false;
    }
    match ensure_pad(app) {
        Ok(pad) => {
            place_pad(&pad, monitor, true);
            show_quiet(&pad);
            super::pad_timer::restart(app);
        }
        Err(error) => {
            let _ = app.emit("capture-error", serde_json::json!({"message":format!("Image saved, but Capture Pad could not open: {error}")}));
        }
    }
    true
}

#[tauri::command]
pub fn show_capture_pad(app: AppHandle) -> Result<(), String> {
    let pad = ensure_pad(&app)?;
    place_pad(&pad, super::active_monitor_work_area(), true);
    // A toast shown again starts fresh: no "Moved to Trash" left over from last time.
    let _ = app.emit("pad-shown", ());
    show_quiet(&pad);
    super::pad_timer::restart(&app);
    Ok(())
}
#[tauri::command]
pub fn reset_capture_pad(app: AppHandle) -> Result<(), String> {
    let pad = ensure_pad(&app)?;
    reset_pad_position(&pad);
    let _ = app.emit("pad-shown", ());
    show_quiet(&pad);
    super::pad_timer::restart(&app);
    Ok(())
}
#[tauri::command]
pub async fn dismiss_capture_pad(app: AppHandle) -> Result<(), String> {
    let (send, receive) = std::sync::mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = send.send(hide_pad_native(&handle));
    })
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || receive.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "Pad close did not complete".to_string())?
}

/// Pad is shown with ShowWindow, so hide with the same native visibility owner.
/// Framework hide can be skipped when its cached visibility is still false.
pub fn hide_pad_native(app: &AppHandle) -> Result<(), String> {
    super::pad_timer::dismissed();
    let pad = app
        .get_webview_window("capture-pad")
        .ok_or("Capture Pad is unavailable")?;
    let hwnd = pad.hwnd().map_err(|e| e.to_string())?.0 as _;
    // Gone at once, so a snip never freezes a fading toast.
    let _ = super::motion::disable_transitions(&pad);
    unsafe {
        ShowWindow(hwnd, SW_HIDE);
        if IsWindowVisible(hwnd) != 0 {
            return Err("Windows did not hide Capture Pad. Try the tray reset.".into());
        }
    }
    Ok(())
}
#[tauri::command]
pub fn open_from_pad(app: AppHandle, quick_crop_id: Option<String>, video_id: Option<String>) -> Result<(), String> {
    crate::quick_clipboard::dismiss(&app, None)?;
    if let Some(id) = video_id.as_ref() {
        let clip = app
            .state::<crate::AppState>()
            .db
            .get_clip(id)
            .map_err(|e| e.to_string())?
            .filter(|clip| !clip.is_deleted && clip.clip_type == crate::storage::ClipType::Video)
            .ok_or("The recording is no longer in the Library")?;
        app.emit_to("main", "video-edit-request", clip)
            .map_err(|e| e.to_string())?;
    }
    if let Some(id) = quick_crop_id.as_ref() {
        let clip = app
            .state::<crate::AppState>()
            .db
            .get_clip(id)
            .map_err(|e| e.to_string())?
            .filter(|clip| !clip.is_deleted && clip.clip_type == crate::storage::ClipType::Image)
            .ok_or("The image is no longer available for cropping")?;
        app.emit("quick-crop-request", clip)
            .map_err(|e| e.to_string())?;
    }
    let _ = hide_pad_native(&app);
    app.state::<crate::AppState>()
        .pad_unread
        .store(0, Ordering::Relaxed);
    super::library::show(&app)?;
    let _ = app.emit("pad-read", ());
    Ok(())
}
#[tauri::command]
pub fn get_pad_unread(app: AppHandle) -> usize {
    app.state::<crate::AppState>()
        .pad_unread
        .load(Ordering::Relaxed)
}

static MAXIMIZED_BEFORE_EDITOR: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// Enlarge the existing host: the document never unmounts and no cross-WebView copy can lose undo.
// The Library is already a normal window, so "window" maximizes it and "inline" puts it back.
#[tauri::command]
pub fn set_editor_mode(app: AppHandle, mode: String) -> Result<(), String> {
    if !["inline", "window", "fullscreen"].contains(&mode.as_str()) {
        return Err("Invalid editor mode".into());
    }
    let w = app
        .get_webview_window("main")
        .ok_or("Editor window missing")?;
    let expanded = mode != "inline";
    let was_expanded = app
        .state::<crate::AppState>()
        .editor_expanded
        .swap(expanded, Ordering::Relaxed);
    if super::panel::dressed() {
        // A panel's editor opens in a large centred window and docks back when it closes.
        w.set_fullscreen(mode == "fullscreen").map_err(|e| e.to_string())?;
        if mode != "fullscreen" {
            super::panel::editor_mode(&app, &w, expanded);
        }
        return Ok(());
    }
    if expanded && !was_expanded {
        MAXIMIZED_BEFORE_EDITOR.store(w.is_maximized().unwrap_or(false), Ordering::Relaxed);
    }
    w.set_fullscreen(mode == "fullscreen").map_err(|e| e.to_string())?;
    if mode == "window" {
        w.maximize().map_err(|e| e.to_string())?;
    } else if mode == "inline" && !MAXIMIZED_BEFORE_EDITOR.load(Ordering::Relaxed) {
        w.unmaximize().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn settle_capture_pad(app: AppHandle) -> Result<(), String> {
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    let pad = app.get_webview_window("capture-pad").ok_or("Pad missing")?;
    let position = pad.outer_position().map_err(|e| e.to_string())?;
    let size = pad.outer_size().map_err(|e| e.to_string())?;
    let mut x = position.x;
    let mut y = position.y;
    if let Ok(hwnd) = pad.hwnd() {
        unsafe {
            let monitor = MonitorFromWindow(hwnd.0 as _, MONITOR_DEFAULTTONEAREST);
            let mut info: MONITORINFO = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(monitor, &mut info) != 0 {
                let rect = info.rcWork;
                let max_x = (rect.right - size.width as i32).max(rect.left);
                let max_y = (rect.bottom - size.height as i32).max(rect.top);
                x = x.clamp(rect.left, max_x);
                y = y.clamp(rect.top, max_y);
                let threshold = (24.0 * pad.scale_factor().unwrap_or(1.0)) as i32;
                if x - rect.left < threshold {
                    x = rect.left;
                } else if max_x - x < threshold {
                    x = max_x;
                }
                if y - rect.top < threshold {
                    y = rect.top;
                } else if max_y - y < threshold {
                    y = max_y;
                }
            }
        }
    }
    if x != position.x || y != position.y {
        pad.set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    }
    std::fs::write(
        app.state::<crate::AppState>()
            .data_dir
            .join("pad-position.json"),
        serde_json::to_vec(&(x, y)).unwrap(),
    )
    .map_err(|e| e.to_string())
}

pub fn history_closed(app: &AppHandle) {
    let state = app.state::<crate::AppState>();
    if !state.preferences.read().pad_on_history_close
        || state.preferences.read().pad_mode == "off"
        || state.native_drag_active.load(Ordering::Relaxed)
        || state.window_move_active.load(Ordering::Relaxed)
        || state.editor_expanded.load(Ordering::Relaxed)
    {
        return;
    }
    if state
        .db
        .query_clips(&crate::storage::ClipFilter {
            clip_type: Some("image".into()),
            limit: Some(1),
            ..Default::default()
        })
        .map_or(false, |clips| !clips.is_empty())
    {
        let _ = show_capture_pad(app.clone());
    }
}

/// Called on the UI thread after sleep/resume or display topology changes.
/// Do not replay history, rewrite the clipboard or clear an active native-operation guard.
pub fn recover_after_resume(app: &AppHandle) {
    app.state::<crate::AppState>().quick_keys.resumed();
    let _ = crate::quick_clipboard::dismiss(app, None);
    for label in ["main", "capture-pad"] {
        if let Some(window) = app.get_webview_window(label) {
            if let Ok(hwnd) = window.hwnd() {
                unsafe {
                    PostMessageW(hwnd.0 as _, WM_CANCELMODE, 0, 0);
                }
            }
        }
    }
    if let Some(pad) = app.get_webview_window("capture-pad") {
        let state = app.state::<crate::AppState>();
        if !state.native_drag_active.load(Ordering::Relaxed)
            && !state.window_move_active.load(Ordering::Relaxed)
        {
            let _ = settle_capture_pad(app.clone());
            if is_native_visible(&pad) {
                show_quiet(&pad);
            }
        }
    }
    super::pad_timer::resumed(app);
    let _ = app.emit("pad-updated", ());
}

#[cfg(test)]
mod frame_tests {
    use super::*;

    #[test]
    fn the_toast_shows_unless_the_library_is_in_use_or_kept_open() {
        assert!(!library_shows_it(true, false, false), "a Library behind other windows");
        assert!(!library_shows_it(false, false, false));
        assert!(library_shows_it(true, true, false));
        assert!(library_shows_it(true, false, true));
    }

    #[test]
    fn a_borderless_popup_keeps_no_caption_styles() {
        // The style Windows reported for the toast: clip siblings, caption, system menu,
        // minimise and maximise boxes.
        let toast = 0x04CB_0000_isize;
        let bare = bare_style(toast);
        assert_eq!(bare & (WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_THICKFRAME) as isize, 0);
        assert_eq!(bare & WS_CLIPSIBLINGS as isize, WS_CLIPSIBLINGS as isize);
        assert_eq!(bare & WS_POPUP as isize, WS_POPUP as isize);
        assert_eq!(bare_style(bare), bare);
    }
}
