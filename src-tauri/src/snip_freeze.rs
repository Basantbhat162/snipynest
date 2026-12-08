//! The frozen desktop, shown at once while the snip overlay loads.
//!
//! Screen snip captures the desktop, then the overlay's WebView has to receive, decode and
//! lay out that frame before it can show: on a large desktop that takes longer than the
//! capture itself. These plain native windows, one per display at its own pixel size, paint
//! the captured pixels straight away, so the screen freezes the moment the capture ends. The
//! overlay then appears on top of them, and they close a moment later. Escape cancels.
//!
//! Every function here runs on the main (UI) thread, which owns these windows.
use crate::screen_capture::{CaptureFrame, ScreenRect};
use parking_lot::Mutex;
use std::sync::{Arc, OnceLock};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

struct Freeze {
    frame: Arc<CaptureFrame>,
    /// The desktop position of the frame's top-left pixel.
    origin: (i32, i32),
    windows: Vec<isize>,
}

static STATE: Mutex<Option<Freeze>> = Mutex::new(None);
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
const CLASS: &str = "SnipyNestSnipFreeze";

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain(std::iter::once(0)).collect() }

fn register_class() -> Result<(), String> {
    static REGISTERED: OnceLock<bool> = OnceLock::new();
    let ok = *REGISTERED.get_or_init(|| unsafe {
        let name = wide(CLASS);
        let class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            style: 0,
            lpfnWndProc: Some(window_proc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: windows_sys::Win32::System::LibraryLoader::GetModuleHandleW(std::ptr::null()),
            hIcon: std::ptr::null_mut(),
            hCursor: LoadCursorW(std::ptr::null_mut(), IDC_CROSS),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: name.as_ptr(),
            hIconSm: std::ptr::null_mut(),
        };
        // The class name is copied by Windows, so `name` may be dropped afterwards.
        RegisterClassExW(&class) != 0
    });
    if ok { Ok(()) } else { Err("Windows could not prepare the snip freeze window".into()) }
}

/// Draws `width` x `height` pixels of `frame`, starting at (`x`, `y`) in the frame, at the
/// top-left of `hdc`. Parts outside the frame are left untouched.
fn paint_part(hdc: HDC, frame: &CaptureFrame, x: i32, y: i32, width: i32, height: i32) -> bool {
    unsafe {
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = frame.width;
        info.bmiHeader.biHeight = -frame.height;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        // StretchDIBits counts the source row from the bottom of the image, even for a
        // top-down DIB (checked by the test below).
        StretchDIBits(
            hdc, 0, 0, width, height, x, frame.height - y - height, width, height,
            frame.pixels().as_ptr() as _, &info, DIB_RGB_COLORS, SRCCOPY,
        ) != 0
    }
}

unsafe extern "system" fn window_proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        WM_ERASEBKGND => 1,
        WM_PAINT => {
            let mut paint: PAINTSTRUCT = std::mem::zeroed();
            let hdc = BeginPaint(hwnd, &mut paint);
            let mut bounds: RECT = std::mem::zeroed();
            GetWindowRect(hwnd, &mut bounds);
            if let Some(freeze) = STATE.lock().as_ref() {
                paint_part(hdc, &freeze.frame, bounds.left - freeze.origin.0, bounds.top - freeze.origin.1, bounds.right - bounds.left, bounds.bottom - bounds.top);
            }
            EndPaint(hwnd, &paint);
            0
        }
        WM_KEYDOWN if wparam == windows_sys::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE as usize => {
            if let Some(app) = APP.get() { crate::region_capture::cancel(app); }
            0
        }
        _ => DefWindowProcW(hwnd, message, wparam, lparam),
    }
}

/// Shows `frame` (captured at `desktop`) on each display in `displays` (desktop coordinates),
/// and gives keyboard focus to the first one. Replaces any freeze already showing.
pub fn show(app: &tauri::AppHandle, frame: Arc<CaptureFrame>, desktop: ScreenRect, displays: &[ScreenRect]) -> Result<(), String> {
    let _ = APP.set(app.clone());
    close();
    register_class()?;
    let class = wide(CLASS);
    let title = wide("SnipyNest Screen snip");
    let mut windows = Vec::with_capacity(displays.len());
    *STATE.lock() = Some(Freeze { frame, origin: (desktop.x, desktop.y), windows: Vec::new() });
    for display in displays {
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class.as_ptr(), title.as_ptr(), WS_POPUP,
                display.x, display.y, display.width, display.height,
                std::ptr::null_mut(), std::ptr::null_mut(),
                windows_sys::Win32::System::LibraryLoader::GetModuleHandleW(std::ptr::null()),
                std::ptr::null(),
            )
        };
        if hwnd.is_null() { continue; }
        unsafe {
            let disabled: i32 = 1;
            windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute(
                hwnd, windows_sys::Win32::Graphics::Dwm::DWMWA_TRANSITIONS_FORCEDISABLED as _,
                &disabled as *const _ as _, std::mem::size_of_val(&disabled) as u32,
            );
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            UpdateWindow(hwnd);
        }
        windows.push(hwnd as isize);
    }
    if windows.is_empty() {
        *STATE.lock() = None;
        return Err("Windows could not show the frozen screen".into());
    }
    unsafe { SetForegroundWindow(windows[0] as HWND); }
    if let Some(freeze) = STATE.lock().as_mut() { freeze.windows = windows; }
    Ok(())
}

/// Closes the freeze windows and releases the frame they hold.
pub fn close() {
    let ended = STATE.lock().take();
    if let Some(freeze) = ended {
        for hwnd in freeze.windows { unsafe { DestroyWindow(hwnd as HWND); } }
    }
}

/// Closes the freeze once the overlay has had time to present its first frame on top.
pub fn close_soon(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(120));
        let _ = app.run_on_main_thread(close);
    });
}

pub fn is_showing() -> bool { STATE.lock().is_some() }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_display_paints_its_own_part_of_the_desktop_frame() {
        // A 4 x 3 frame whose pixel (x, y) is (x, y, 7). Paint the 2 x 2 part at (1, 1).
        let pixels: Vec<u8> = (0..3).flat_map(|y| (0..4).flat_map(move |x| [x as u8, y as u8, 7, 0])).collect();
        let frame = CaptureFrame::from_bgra(4, 3, pixels).unwrap();
        unsafe {
            let screen = GetDC(std::ptr::null_mut());
            let memory = CreateCompatibleDC(screen);
            let mut info: BITMAPINFO = std::mem::zeroed();
            info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = 2;
            info.bmiHeader.biHeight = -2;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            info.bmiHeader.biCompression = BI_RGB;
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
            let previous = SelectObject(memory, bitmap as _);
            assert!(paint_part(memory, &frame, 1, 1, 2, 2));
            GdiFlush();
            let out = std::slice::from_raw_parts(bits as *const u8, 16).to_vec();
            SelectObject(memory, previous);
            DeleteObject(bitmap as _);
            DeleteDC(memory);
            ReleaseDC(std::ptr::null_mut(), screen);
            let at = |x: usize, y: usize| (out[(y * 2 + x) * 4], out[(y * 2 + x) * 4 + 1], out[(y * 2 + x) * 4 + 2]);
            assert_eq!(at(0, 0), (1, 1, 7), "top-left is frame pixel (1, 1)");
            assert_eq!(at(1, 0), (2, 1, 7));
            assert_eq!(at(0, 1), (1, 2, 7));
            assert_eq!(at(1, 1), (2, 2, 7));
        }
    }
}
