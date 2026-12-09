//! The Library window (label "main"): a normal, resizable window with a taskbar button.
//! It replaces the right-docked History sidebar and its Peek and Pinned modes (ADR 0027).
//! It opens on the display under the pointer, remembers its size and place, and never
//! hides on its own when it loses focus.
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use super::position::{active_monitor_work_area, monitor_work_area_at, MonitorBounds};

pub const LABEL: &str = "main";
const FILE: &str = "library-window.json";
/// Logical size of a first opening, before the user has resized the window.
const DEFAULT_SIZE: (f64, f64) = (1100., 720.);
/// Space kept free around a default window on a small display, in logical pixels.
const MARGIN: f64 = 24.;

/// A window rectangle in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Bounds {
    fn center(self) -> (i32, i32) {
        (self.x + self.width / 2, self.y + self.height / 2)
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Saved {
    bounds: Bounds,
    #[serde(default)]
    maximized: bool,
}

fn contains(area: MonitorBounds, (x, y): (i32, i32)) -> bool {
    x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height
}

/// Keeps a rectangle inside a display's work area, shrinking it only when it is larger.
pub fn clamp(area: MonitorBounds, b: Bounds) -> Bounds {
    let width = b.width.min(area.width).max(1);
    let height = b.height.min(area.height).max(1);
    Bounds {
        x: b.x.clamp(area.x, area.x + area.width - width),
        y: b.y.clamp(area.y, area.y + area.height - height),
        width,
        height,
    }
}

/// The default rectangle: 1100 × 720 logical pixels, centred, smaller on small displays.
pub fn default_bounds(area: MonitorBounds) -> Bounds {
    let s = area.scale_factor;
    let width = ((DEFAULT_SIZE.0 * s) as i32).min(area.width - (2. * MARGIN * s) as i32).max(1);
    let height = ((DEFAULT_SIZE.1 * s) as i32).min(area.height - (2. * MARGIN * s) as i32).max(1);
    Bounds {
        x: area.x + (area.width - width) / 2,
        y: area.y + (area.height - height) / 2,
        width,
        height,
    }
}

/// Where the Library opens on `target`, the display under the pointer.
/// `current` is where the window is now and `from` the display it is on. A window already
/// on `target` stays where it is; one on another display keeps its logical size and is
/// centred on `target`.
pub fn placement(target: MonitorBounds, current: Option<(Bounds, MonitorBounds)>) -> Bounds {
    match current {
        Some((b, _)) if contains(target, b.center()) => clamp(target, b),
        Some((b, from)) => {
            let ratio = target.scale_factor / from.scale_factor.max(0.1);
            let width = (b.width as f64 * ratio).round() as i32;
            let height = (b.height as f64 * ratio).round() as i32;
            clamp(
                target,
                Bounds {
                    x: target.x + (target.width - width) / 2,
                    y: target.y + (target.height - height) / 2,
                    width,
                    height,
                },
            )
        }
        None => default_bounds(target),
    }
}

fn bounds_of(window: &WebviewWindow) -> Option<Bounds> {
    let position = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    Some(Bounds { x: position.x, y: position.y, width: size.width as i32, height: size.height as i32 })
}

/// Places the window's outer rectangle (frame and title bar included), the same rectangle
/// `bounds_of` reads. Setting the inner size instead grew the window by its frame each time,
/// so its bottom slid under the taskbar.
fn apply(window: &WebviewWindow, b: Bounds) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
    let Ok(hwnd) = window.hwnd() else { return };
    // Moving first lets Windows rescale the window for the target display's DPI.
    let _ = window.set_position(tauri::PhysicalPosition::new(b.x, b.y));
    unsafe {
        SetWindowPos(hwnd.0 as _, std::ptr::null_mut(), b.x, b.y, b.width, b.height, SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

fn editor_expanded(app: &AppHandle) -> bool {
    app.state::<crate::AppState>().editor_expanded.load(Ordering::Relaxed)
}

/// Moves a hidden, normal-state Library onto the display under the pointer.
fn place(window: &WebviewWindow) {
    if window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let target = active_monitor_work_area();
    let Some(current) = bounds_of(window) else { return };
    let from = monitor_work_area_at(current.center());
    if !contains(target, current.center()) {
        // Crossing displays: move first, so Windows rescales the window for the new DPI.
        let moved = placement(target, Some((current, from)));
        let _ = window.set_position(tauri::PhysicalPosition::new(moved.x, moved.y));
    }
    if let Some(now) = bounds_of(window) {
        let fitted = clamp(target, now);
        if fitted != now {
            apply(window, fitted);
        }
    }
}

/// Restores the saved rectangle at startup, if it is still on a connected display.
pub fn restore(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else { return };
    restore_window_bounds(app, &window);
}

/// Puts the window where the user left it as a window: after start, or after being a panel.
pub fn restore_window_bounds(app: &AppHandle, window: &WebviewWindow) {
    let path = app.state::<crate::AppState>().data_dir.join(FILE);
    let saved = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok());
    match saved {
        Some(saved) => {
            let area = monitor_work_area_at(saved.bounds.center());
            if contains(area, saved.bounds.center()) {
                apply(window, clamp(area, saved.bounds));
            } else {
                apply(window, default_bounds(active_monitor_work_area()));
            }
            if saved.maximized {
                let _ = window.maximize();
            }
        }
        None => apply(window, default_bounds(active_monitor_work_area())),
    }
}

/// Saves the rectangle so the next start opens the Library where it was left.
fn save(app: &AppHandle, window: &WebviewWindow) {
    if super::panel::dressed() || window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) || editor_expanded(app) {
        return;
    }
    let path = app.state::<crate::AppState>().data_dir.join(FILE);
    let maximized = window.is_maximized().unwrap_or(false);
    // A maximized window keeps the rectangle it restores to.
    let bounds = if maximized {
        std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok())
            .map(|saved| saved.bounds)
    } else {
        bounds_of(window)
    };
    if let Some(bounds) = bounds {
        if let Ok(bytes) = serde_json::to_vec(&Saved { bounds, maximized }) {
            let _ = std::fs::write(path, bytes);
        }
    }
}

/// Shows the Library in front, on the display under the pointer when it was hidden.
pub fn show(app: &AppHandle) -> Result<(), String> {
    let _ = crate::quick_clipboard::dismiss(app, None);
    let window = app.get_webview_window(LABEL).ok_or("The Library window is unavailable")?;
    let _ = super::hide_pad_native(app);
    let hidden = !window.is_visible().unwrap_or(false);
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    if !super::panel::show(app, &window) && hidden && !editor_expanded(app) {
        place(&window);
    }
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    // Messages from startup (settings repaired, a key refused) are shown the first time the
    // Library is on screen, so they are never shown to a hidden window and lost.
    let notices: Vec<String> = std::mem::take(&mut *app.state::<crate::AppState>().startup_notices.lock());
    if !notices.is_empty() {
        let _ = app.emit_to(LABEL, "capture-error", serde_json::json!({ "message": notices.join(" ") }));
    }
    Ok(())
}

/// Hides the Library. It keeps running in the tray, and the next opening restores it.
pub fn hide(app: &AppHandle) -> Result<(), String> {
    let window = app.get_webview_window(LABEL).ok_or("The Library window is unavailable")?;
    if window.is_visible().unwrap_or(false) {
        save(app, &window);
    }
    crate::commands::hide_history_window(&window)?;
    super::panel::hidden();
    super::history_closed(app);
    crate::keyboard::end_recording(app, None);
    Ok(())
}

/// The Library shortcut and the tray icon: hide it when it is in front, otherwise bring it there.
pub fn toggle(app: &AppHandle) {
    // The Library shortcut does nothing during a snip: the Library would cover the snip, and
    // the snip hides it again when it ends anyway.
    if crate::region_capture::active(app) {
        return;
    }
    let Some(window) = app.get_webview_window(LABEL) else { return };
    let visible = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false);
    // "In front" is the window you are using, or a kept-open panel beside your work. A panel
    // left showing behind other windows (it did not get to hide) is brought forward, so the
    // shortcut never seems to do nothing.
    let kept_open = super::panel::dressed() && super::panel::kept_open(app);
    let front = visible && (window.is_focused().unwrap_or(false) || kept_open);
    if front && !editor_expanded(app) {
        let _ = hide(app);
    } else {
        let _ = show(app);
    }
}

/// Saves the rectangle before SnipyNest quits from the tray.
pub fn before_exit(app: &AppHandle) {
    super::panel::release();
    if let Some(window) = app.get_webview_window(LABEL) {
        if window.is_visible().unwrap_or(false) {
            save(app, &window);
        }
    }
}

static HIDDEN_FOR_CAPTURE: AtomicBool = AtomicBool::new(false);

/// Hides a showing Library so a capture does not include it. Call on the UI thread.
pub fn hide_for_capture(app: &AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(LABEL) else { return Ok(()) };
    crate::keyboard::end_recording(app, None);
    if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
        HIDDEN_FOR_CAPTURE.store(true, Ordering::SeqCst);
        // Without this Windows fades the Library out over about 200 ms, and the frozen screen,
        // taken two compositions later, still showed it under the snip.
        let _ = super::motion::set_transitions(&window, false);
        crate::commands::hide_history_window(&window)?;
    }
    Ok(())
}

/// Shows the Library again after a capture that hid it ends, however it ends.
pub fn restore_after_capture(app: &AppHandle) {
    if HIDDEN_FOR_CAPTURE.swap(false, Ordering::SeqCst) {
        if let Some(window) = app.get_webview_window(LABEL) {
            let _ = window.show();
            let _ = super::motion::set_transitions(&window, true);
        }
    }
}

/// Calls [`restore_after_capture`] when dropped, unless disarmed: covers every early return.
pub struct RestoreAfterCapture(Option<AppHandle>);

impl RestoreAfterCapture {
    pub fn new(app: &AppHandle) -> Self {
        Self(Some(app.clone()))
    }
    pub fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for RestoreAfterCapture {
    fn drop(&mut self) {
        if let Some(app) = self.0.take() {
            restore_after_capture(&app);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(x: i32, width: i32, height: i32, scale: f64) -> MonitorBounds {
        MonitorBounds { x, y: 0, width, height, scale_factor: scale }
    }

    #[test]
    fn first_opening_is_centred_at_the_default_size() {
        let b = placement(area(0, 1920, 1040, 1.0), None);
        assert_eq!(b, Bounds { x: 410, y: 160, width: 1100, height: 720 });
    }

    #[test]
    fn small_displays_get_a_smaller_window_with_a_margin() {
        let b = default_bounds(area(0, 1366, 728, 1.25));
        assert_eq!((b.width, b.height), (1306, 668));
        assert_eq!((b.x, b.y), (30, 30));
    }

    #[test]
    fn a_window_on_the_target_display_stays_where_the_user_left_it() {
        let target = area(0, 1920, 1040, 1.0);
        let left = Bounds { x: 100, y: 50, width: 900, height: 600 };
        assert_eq!(placement(target, Some((left, target))), left);
    }

    #[test]
    fn a_window_partly_off_its_display_is_pulled_back_inside() {
        let target = area(0, 1920, 1040, 1.0);
        let off = Bounds { x: 1300, y: 700, width: 900, height: 600 };
        assert_eq!(placement(target, Some((off, target))), Bounds { x: 1020, y: 440, width: 900, height: 600 });
    }

    #[test]
    fn crossing_to_a_display_with_another_scale_keeps_the_logical_size() {
        let from = area(0, 1920, 1040, 1.0);
        let target = area(1920, 2560, 1400, 1.5);
        let b = placement(target, Some((Bounds { x: 100, y: 100, width: 1000, height: 600 }, from)));
        assert_eq!((b.width, b.height), (1500, 900));
        assert_eq!((b.x, b.y), (1920 + 530, 250));
    }

    #[test]
    fn a_window_larger_than_the_display_shrinks_to_fit() {
        let target = area(0, 1280, 680, 1.0);
        let b = clamp(target, Bounds { x: -50, y: -10, width: 2000, height: 1200 });
        assert_eq!(b, Bounds { x: 0, y: 0, width: 1280, height: 680 });
    }
}
