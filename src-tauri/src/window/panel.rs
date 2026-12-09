//! The Library as a side panel (ADR 0029): the same window as the Library, dressed as a
//! borderless panel along the right or left edge of the display under the pointer.
//!
//! - It hides when the user clicks into another app, unless "Keep open" is on; then it stays
//!   on top, and "Push windows aside" reserves its strip of the screen like the taskbar does
//!   (a Windows application desktop toolbar), so maximized windows end where it begins.
//! - "Open as a window" turns it back into the normal Library window until it is next hidden.
//! - The editor opens in a large centred window and docks back when it closes.
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use windows_sys::Win32::Foundation::{POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows_sys::Win32::UI::Shell::{SHAppBarMessage, ABE_LEFT, ABE_RIGHT, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, APPBARDATA};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, WM_APP};

use super::library::Bounds;
use super::position::{active_monitor_work_area, monitor_work_area_at, MonitorBounds};

pub const MIN_WIDTH: u16 = 320;
pub const MAX_WIDTH: u16 = 600;
pub const DEFAULT_WIDTH: u16 = 380;
/// Space between the panel and the screen edges, in logical pixels, so it reads as a panel
/// floating over the desktop rather than a strip glued to it.
const GAP: f64 = 8.;
/// The message Windows sends about the reserved strip. Nothing needs it yet: the strip is set
/// again each time the panel is shown or resized.
const APPBAR_MESSAGE: u32 = WM_APP + 0x62;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Left,
    Right,
}

impl Side {
    pub fn parse(value: &str) -> Side {
        if value == "left" { Side::Left } else { Side::Right }
    }
}

/// What the Library window is right now, sent to the page so it draws the matching layout.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub panel: bool,
    pub side: Side,
    pub keep_open: bool,
    pub push_aside: bool,
    pub width: u16,
}

/// "Open as a window" from the panel: the Library is a window until it is next hidden.
static AS_WINDOW: AtomicBool = AtomicBool::new(false);
/// The window is dressed as a panel (no frame, no taskbar button).
static DRESSED: AtomicBool = AtomicBool::new(false);
/// The window that holds a reserved strip of the screen, or 0.
static APPBAR: AtomicIsize = AtomicIsize::new(0);

pub fn layout(app: &AppHandle) -> Layout {
    let state = app.state::<crate::AppState>();
    let preferences = state.preferences.read();
    Layout {
        panel: preferences.library_layout == "panel" && !AS_WINDOW.load(Ordering::Relaxed),
        side: Side::parse(&preferences.panel_side),
        keep_open: preferences.panel_keep_open,
        push_aside: preferences.panel_keep_open && preferences.panel_push_aside,
        width: preferences.panel_width.clamp(MIN_WIDTH, MAX_WIDTH),
    }
}

/// True while the Library window is dressed as a panel.
pub fn dressed() -> bool {
    DRESSED.load(Ordering::Relaxed)
}

/// The panel's rectangle in a display's work area: the full height less a small gap, against
/// one edge. Widths are logical pixels; the result is physical.
pub fn bounds(area: MonitorBounds, side: Side, width: u16) -> Bounds {
    let scale = area.scale_factor;
    let gap = (GAP * scale).round() as i32;
    let width = ((width.clamp(MIN_WIDTH, MAX_WIDTH) as f64 * scale).round() as i32)
        .min(area.width - 2 * gap)
        .max(1);
    let height = (area.height - 2 * gap).max(1);
    let x = match side {
        Side::Right => area.x + area.width - gap - width,
        Side::Left => area.x + gap,
    };
    Bounds { x, y: area.y + gap, width, height }
}

/// The strip of a display a pushed-aside panel asks Windows to reserve: the panel and its gaps.
pub fn strip(monitor: RECT, side: Side, panel_width_px: i32, gap_px: i32) -> RECT {
    let width = panel_width_px + 2 * gap_px;
    match side {
        Side::Right => RECT { left: monitor.right - width, ..monitor },
        Side::Left => RECT { right: monitor.left + width, ..monitor },
    }
}

/// The panel inside a reserved strip.
pub fn inside(strip: RECT, side: Side, panel_width_px: i32, gap_px: i32) -> Bounds {
    let x = match side {
        Side::Right => strip.right - gap_px - panel_width_px,
        Side::Left => strip.left + gap_px,
    };
    Bounds { x, y: strip.top + gap_px, width: panel_width_px, height: (strip.bottom - strip.top - 2 * gap_px).max(1) }
}

/// The display under a point and its work area (the display less the taskbar).
fn monitor_rect(point: (i32, i32)) -> Option<(RECT, RECT)> {
    unsafe {
        let monitor = MonitorFromPoint(POINT { x: point.0, y: point.1 }, MONITOR_DEFAULTTONEAREST);
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        (!monitor.is_null() && GetMonitorInfoW(monitor, &mut info) != 0).then_some((info.rcMonitor, info.rcWork))
    }
}

/// Keeps a reserved strip off a taskbar along the top or bottom: Windows 11 trims a side
/// strip only against side bars, so a bottom taskbar would cover the panel's end.
pub fn within_work_area(mut strip: RECT, work: RECT) -> RECT {
    strip.top = strip.top.max(work.top);
    strip.bottom = strip.bottom.min(work.bottom);
    strip
}

fn hwnd_of(window: &WebviewWindow) -> Option<isize> {
    window.hwnd().ok().map(|hwnd| hwnd.0 as isize)
}

fn appbar_data(hwnd: isize) -> APPBARDATA {
    let mut data: APPBARDATA = unsafe { std::mem::zeroed() };
    data.cbSize = std::mem::size_of::<APPBARDATA>() as u32;
    data.hWnd = hwnd as _;
    data.uCallbackMessage = APPBAR_MESSAGE;
    data
}

/// Reserves the strip and returns the panel's place inside what Windows granted.
fn reserve(hwnd: isize, point: (i32, i32), side: Side, panel_width_px: i32, gap_px: i32) -> Option<Bounds> {
    let (monitor, work) = monitor_rect(point)?;
    let mut data = appbar_data(hwnd);
    unsafe {
        if APPBAR.load(Ordering::Relaxed) != hwnd {
            if SHAppBarMessage(ABM_NEW, &mut data) == 0 {
                return None;
            }
            APPBAR.store(hwnd, Ordering::Relaxed);
        }
        data.uEdge = if side == Side::Right { ABE_RIGHT } else { ABE_LEFT };
        data.rc = strip(monitor, side, panel_width_px, gap_px);
        SHAppBarMessage(ABM_QUERYPOS, &mut data);
        // Windows may move the strip off the taskbar or another bar; keep the asked width.
        let width = panel_width_px + 2 * gap_px;
        if side == Side::Right { data.rc.left = data.rc.right - width } else { data.rc.right = data.rc.left + width }
        data.rc = within_work_area(data.rc, work);
        SHAppBarMessage(ABM_SETPOS, &mut data);
        Some(inside(data.rc, side, panel_width_px, gap_px))
    }
}

/// Gives the reserved strip back, so maximized windows use the whole display again.
pub fn release() {
    let hwnd = APPBAR.swap(0, Ordering::Relaxed);
    if hwnd != 0 {
        let mut data = appbar_data(hwnd);
        unsafe {
            SHAppBarMessage(ABM_REMOVE, &mut data);
        }
    }
}

fn apply(window: &WebviewWindow, b: Bounds) {
    // Moving first lets Windows rescale the window for a display with another DPI; the size
    // and place are then set for that display.
    let _ = window.set_position(tauri::PhysicalPosition::new(b.x, b.y));
    let _ = window.set_size(tauri::PhysicalSize::new(b.width as u32, b.height as u32));
    let _ = window.set_position(tauri::PhysicalPosition::new(b.x, b.y));
}

/// Dresses the window as a panel, or back as a normal window.
fn dress(window: &WebviewWindow, panel: bool, keep_open: bool) {
    if panel {
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        }
        let _ = window.set_fullscreen(false);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(MIN_WIDTH as f64, 300.)));
        let _ = window.set_decorations(false);
        let _ = window.set_resizable(false);
        let _ = window.set_skip_taskbar(true);
        let _ = window.set_always_on_top(keep_open);
        super::strip_frame(window);
    } else {
        let _ = window.set_always_on_top(false);
        let _ = window.set_skip_taskbar(false);
        let _ = window.set_resizable(true);
        let _ = window.set_decorations(true);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(660., 440.)));
    }
    round_corners(window, panel);
    DRESSED.store(panel, Ordering::Relaxed);
}

/// Windows 11 rounds a borderless window's corners only when asked; the panel asks, the
/// normal window goes back to the default.
fn round_corners(window: &WebviewWindow, round: bool) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DEFAULT, DWMWCP_ROUND};
    if let Some(hwnd) = hwnd_of(window) {
        let preference = if round { DWMWCP_ROUND } else { DWMWCP_DEFAULT };
        unsafe {
            DwmSetWindowAttribute(hwnd as _, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &preference as *const _ as _, std::mem::size_of_val(&preference) as u32);
        }
    }
}

/// The display a panel belongs to: the one it is on while it shows, otherwise the one under
/// the pointer.
fn anchor_point(window: &WebviewWindow) -> (i32, i32) {
    if window.is_visible().unwrap_or(false) && dressed() {
        if let (Ok(p), Ok(s)) = (window.outer_position(), window.outer_size()) {
            return (p.x + s.width as i32 / 2, p.y + s.height as i32 / 2);
        }
    }
    let area = active_monitor_work_area();
    (area.x + area.width / 2, area.y + area.height / 2)
}

/// Places a dressed panel: in its reserved strip when it pushes windows aside, otherwise
/// against the edge of the work area.
pub fn place(window: &WebviewWindow, layout: Layout) {
    let point = anchor_point(window);
    let area = monitor_work_area_at(point);
    let b = bounds(area, layout.side, layout.width);
    if layout.push_aside {
        if let Some(hwnd) = hwnd_of(window) {
            let gap = (GAP * area.scale_factor).round() as i32;
            if let Some(granted) = reserve(hwnd, point, layout.side, b.width, gap) {
                apply(window, granted);
                return;
            }
        }
    } else {
        release();
    }
    apply(window, b);
}

/// Tells the page which layout to draw.
pub fn announce(app: &AppHandle, layout: Layout) {
    let _ = app.emit_to(super::library::LABEL, "library-layout", layout);
}

/// Shows the Library as a panel, or as a window after "Open as a window".
/// Returns false when the Library should open as a normal window.
pub fn show(app: &AppHandle, window: &WebviewWindow) -> bool {
    let layout = layout(app);
    announce(app, layout);
    if !layout.panel {
        if dressed() {
            release();
            dress(window, false, false);
            super::library::restore_window_bounds(app, window);
        }
        return false;
    }
    if !dressed() || window.is_always_on_top().unwrap_or(false) != layout.keep_open {
        dress(window, true, layout.keep_open);
    }
    if !app.state::<crate::AppState>().editor_expanded.load(Ordering::Relaxed) {
        place(window, layout);
    }
    true
}

/// Called when the Library hides: the strip is given back and the next opening is a panel
/// again, even after "Open as a window".
pub fn hidden() {
    release();
    AS_WINDOW.store(false, Ordering::Relaxed);
}

/// Applies changed panel settings to a showing Library.
pub fn relayout(app: &AppHandle) {
    let Some(window) = app.get_webview_window(super::library::LABEL) else { return };
    let layout = layout(app);
    announce(app, layout);
    if !window.is_visible().unwrap_or(false) || app.state::<crate::AppState>().editor_expanded.load(Ordering::Relaxed) {
        if !layout.push_aside {
            release();
        }
        return;
    }
    if layout.panel {
        dress(&window, true, layout.keep_open);
        place(&window, layout);
    } else if dressed() {
        release();
        dress(&window, false, false);
        super::library::restore_window_bounds(app, &window);
    }
}

/// "Open as a window" from the panel, or back to the panel.
#[tauri::command]
pub fn set_library_as_window(app: AppHandle, as_window: bool) -> Result<(), String> {
    AS_WINDOW.store(as_window, Ordering::Relaxed);
    // Change the frame while the window is hidden. Changed on screen, Windows repainted the
    // old frame around the new panel ("Back to the panel" showed a white edge and a shifted
    // panel) and the switch was visibly slow.
    if let Some(window) = app.get_webview_window(super::library::LABEL) {
        if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
            crate::commands::hide_history_window(&window)?;
            return super::library::show(&app);
        }
    }
    relayout(&app);
    if let Some(window) = app.get_webview_window(super::library::LABEL) {
        let _ = window.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn get_library_layout(app: AppHandle) -> Layout {
    layout(&app)
}

/// Saves panel settings chosen in the panel itself and applies them at once.
#[tauri::command]
pub async fn set_panel_options(app: AppHandle, side: Option<String>, keep_open: Option<bool>, push_aside: Option<bool>, width: Option<u16>) -> Result<Layout, String> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || save_panel_options(worker, side, keep_open, push_aside, width))
        .await
        .map_err(|e| e.to_string())?
}

/// Saving runs on a worker thread; only the move itself runs on the UI thread.
fn save_panel_options(app: AppHandle, side: Option<String>, keep_open: Option<bool>, push_aside: Option<bool>, width: Option<u16>) -> Result<Layout, String> {
    let state = app.state::<crate::AppState>();
    let saved = {
        let mut preferences = state.preferences.write();
        let mut next = preferences.clone();
        if let Some(side) = side {
            next.panel_side = if side == "left" { "left".into() } else { "right".into() };
        }
        if let Some(keep) = keep_open {
            next.panel_keep_open = keep;
        }
        if let Some(push) = push_aside {
            next.panel_push_aside = push;
            // Pushing windows aside only makes sense while the panel stays open.
            if push {
                next.panel_keep_open = true;
            }
        }
        if let Some(width) = width {
            next.panel_width = width.clamp(MIN_WIDTH, MAX_WIDTH);
        }
        next.validate()?;
        state.db.save_preferences(&next).map_err(|e| e.to_string())?;
        *preferences = next.clone();
        next
    };
    let _ = app.emit("preferences-changed", &saved);
    let handle = app.clone();
    app.run_on_main_thread(move || relayout(&handle)).map_err(|e| e.to_string())?;
    Ok(layout(&app))
}

/// Live width while the panel's inner edge is dragged; `set_panel_options` saves the end.
/// The panel only moves here: asking Explorer for a new strip makes it move every maximized
/// window, which on each mouse move froze both apps. The strip is reserved once, at the end.
#[tauri::command]
pub fn resize_panel(app: AppHandle, width: u16) -> Result<(), String> {
    let window = app.get_webview_window(super::library::LABEL).ok_or("The Library window is unavailable")?;
    if !dressed() {
        return Ok(());
    }
    let mut layout = layout(&app);
    layout.width = width.clamp(MIN_WIDTH, MAX_WIDTH);
    let area = monitor_work_area_at(anchor_point(&window));
    let b = bounds(area, layout.side, layout.width);
    // A pushed-aside panel sits in its own strip, outside the work area: keep its outer edge.
    if layout.push_aside {
        if let (Ok(p), Ok(s)) = (window.outer_position(), window.outer_size()) {
            let x = if layout.side == Side::Right { p.x + s.width as i32 - b.width } else { p.x };
            apply(&window, Bounds { x, y: p.y, width: b.width, height: s.height as i32 });
            return Ok(());
        }
    }
    apply(&window, b);
    Ok(())
}

/// The editor opens in a large window centred on the panel's display and docks back after.
pub fn editor_mode(app: &AppHandle, window: &WebviewWindow, expanded: bool) {
    let point = anchor_point(window);
    if expanded {
        let area = monitor_work_area_at(point);
        let s = area.scale_factor;
        let margin = (24. * s).round() as i32;
        let width = ((1200. * s).round() as i32).min(area.width - 2 * margin).max(1);
        let height = ((820. * s).round() as i32).min(area.height - 2 * margin).max(1);
        let _ = window.set_always_on_top(false);
        apply(window, Bounds { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height });
    } else {
        let layout = layout(app);
        let _ = window.set_always_on_top(layout.keep_open);
        place(window, layout);
    }
}

/// Whether the panel stays open beside other apps ("Keep open").
pub fn kept_open(app: &AppHandle) -> bool {
    layout(app).keep_open
}

/// Whether the window that now has focus belongs to SnipyNest (its popup, a Save dialog).
fn foreground_is_ours() -> bool {
    unsafe {
        let foreground = GetForegroundWindow();
        if foreground.is_null() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(foreground, &mut pid);
        pid == std::process::id()
    }
}

/// The panel lost focus: unless it is kept open, hide it once focus has settled in another
/// app. Focus moving to SnipyNest's own windows or dialogs, a drag, a window move or the
/// editor never hides it.
pub fn focus_lost(app: &AppHandle) {
    let state = app.state::<crate::AppState>();
    if !dressed()
        || layout(app).keep_open
        || state.editor_expanded.load(Ordering::Relaxed)
        || state.interaction_active.load(Ordering::Relaxed)
        || state.native_drag_active.load(Ordering::Relaxed)
        || state.window_move_active.load(Ordering::Relaxed)
    {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(90));
        if foreground_is_ours() {
            return;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(window) = handle.get_webview_window(super::library::LABEL) else { return };
            let state = handle.state::<crate::AppState>();
            if !dressed()
                || !window.is_visible().unwrap_or(false)
                || window.is_focused().unwrap_or(false)
                || layout(&handle).keep_open
                || state.native_drag_active.load(Ordering::Relaxed)
                || state.editor_expanded.load(Ordering::Relaxed)
            {
                return;
            }
            let _ = super::library::hide(&handle);
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_pushed_aside_strip_stops_at_a_bottom_taskbar() {
        let strip = RECT { left: 1520, top: 0, right: 1920, bottom: 1080 };
        let work = RECT { left: 0, top: 0, right: 1920, bottom: 1032 };
        let kept = within_work_area(strip, work);
        assert_eq!((kept.left, kept.top, kept.right, kept.bottom), (1520, 0, 1920, 1032));
        // A taskbar at the top.
        let work = RECT { left: 0, top: 48, right: 1920, bottom: 1080 };
        assert_eq!(within_work_area(strip, work).top, 48);
    }

    fn area(x: i32, width: i32, height: i32, scale: f64) -> MonitorBounds {
        MonitorBounds { x, y: 0, width, height, scale_factor: scale }
    }

    #[test]
    fn the_panel_runs_the_full_height_of_the_work_area_against_its_edge() {
        let right = bounds(area(0, 1920, 1040, 1.0), Side::Right, 380);
        assert_eq!(right, Bounds { x: 1920 - 8 - 380, y: 8, width: 380, height: 1024 });
        let left = bounds(area(0, 1920, 1040, 1.0), Side::Left, 380);
        assert_eq!((left.x, left.width), (8, 380));
    }

    #[test]
    fn width_follows_the_display_scale_and_stays_within_limits() {
        let b = bounds(area(1920, 2560, 1400, 1.5), Side::Right, 380);
        assert_eq!(b.width, 570);
        assert_eq!(b.x, 1920 + 2560 - 12 - 570);
        assert_eq!(bounds(area(0, 1920, 1040, 1.0), Side::Right, 9000).width, 600);
        assert_eq!(bounds(area(0, 1920, 1040, 1.0), Side::Right, 10).width, 320);
    }

    #[test]
    fn a_narrow_display_gets_a_panel_that_fits() {
        let b = bounds(area(-390, 390, 800, 1.0), Side::Left, 380);
        assert_eq!((b.x, b.width), (-382, 374));
    }

    #[test]
    fn the_reserved_strip_holds_the_panel_and_its_gaps() {
        let monitor = RECT { left: 0, top: 0, right: 1920, bottom: 1080 };
        let s = strip(monitor, Side::Right, 380, 8);
        assert_eq!((s.left, s.right), (1524, 1920));
        assert_eq!(inside(s, Side::Right, 380, 8), Bounds { x: 1532, y: 8, width: 380, height: 1064 });
        let l = strip(monitor, Side::Left, 380, 8);
        assert_eq!((l.left, l.right), (0, 396));
        assert_eq!(inside(l, Side::Left, 380, 8).x, 8);
    }
}
