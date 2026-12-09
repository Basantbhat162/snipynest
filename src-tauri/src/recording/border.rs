//! A thin red frame around the area being recorded, so the person can see what the video
//! holds. Four strips sit just outside the area (inside it at a display's edge), let every
//! click through, and are left out of every capture, so they never appear in the video.
use crate::screen_capture::ScreenRect;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::CreateSolidBrush;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const CLASS: &str = "SnipyNestRecordingFrame";

pub struct Border {
    strips: Vec<isize>,
}

unsafe extern "system" fn frame_proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        // Clicks go to whatever is under the frame.
        WM_NCHITTEST => HTTRANSPARENT as LRESULT,
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        _ => DefWindowProcW(hwnd, message, wparam, lparam),
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// The four strips around `region`, `thickness` wide, kept on `display`: a strip that would
/// leave the display is drawn just inside the region instead.
pub fn strips(region: ScreenRect, display: ScreenRect, thickness: i32) -> [ScreenRect; 4] {
    let t = thickness;
    let (left, top, right, bottom) = (region.x, region.y, region.x + region.width, region.y + region.height);
    let outside_left = left - t >= display.x;
    let outside_top = top - t >= display.y;
    let outside_right = right + t <= display.x + display.width;
    let outside_bottom = bottom + t <= display.y + display.height;
    let x0 = if outside_left { left - t } else { left };
    let x1 = if outside_right { right + t } else { right };
    let y_top = if outside_top { top - t } else { top };
    let y_bottom = if outside_bottom { bottom } else { bottom - t };
    let side_top = if outside_top { top } else { top + t };
    let side_bottom = if outside_bottom { bottom } else { bottom - t };
    [
        ScreenRect { x: x0, y: y_top, width: x1 - x0, height: t },
        ScreenRect { x: x0, y: y_bottom, width: x1 - x0, height: t },
        ScreenRect { x: if outside_left { left - t } else { left }, y: side_top, width: t, height: (side_bottom - side_top).max(0) },
        ScreenRect { x: if outside_right { right } else { right - t }, y: side_top, width: t, height: (side_bottom - side_top).max(0) },
    ]
}

impl Border {
    /// Shows the frame. Call on the UI thread, which keeps the strips' messages flowing.
    pub fn show(region: ScreenRect, display: ScreenRect, scale: f64) -> Option<Self> {
        let class = wide(CLASS);
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            let mut info: WNDCLASSW = std::mem::zeroed();
            if GetClassInfoW(instance, class.as_ptr(), &mut info) == 0 {
                info.lpfnWndProc = Some(frame_proc);
                info.hInstance = instance;
                info.lpszClassName = class.as_ptr();
                // #E81123, the red of Windows' own recording indicators.
                info.hbrBackground = CreateSolidBrush(0x0023_11E8);
                info.hCursor = LoadCursorW(std::ptr::null_mut(), IDC_ARROW);
                if RegisterClassW(&info) == 0 {
                    return None;
                }
            }
            let thickness = (2.0 * scale).round().max(2.0) as i32;
            let mut handles = Vec::with_capacity(4);
            for strip in strips(region, display, thickness) {
                if strip.width <= 0 || strip.height <= 0 {
                    continue;
                }
                let hwnd = CreateWindowExW(
                    WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED,
                    class.as_ptr(),
                    std::ptr::null(),
                    WS_POPUP,
                    strip.x,
                    strip.y,
                    strip.width,
                    strip.height,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    instance,
                    std::ptr::null(),
                );
                if hwnd.is_null() {
                    continue;
                }
                SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
                SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
                ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                handles.push(hwnd as isize);
            }
            Some(Self { strips: handles })
        }
    }

    /// Removes the frame. Call on the UI thread.
    pub fn close(self) {
        for hwnd in self.strips {
            unsafe { DestroyWindow(hwnd as HWND) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DISPLAY: ScreenRect = ScreenRect { x: 0, y: 0, width: 1920, height: 1080 };

    #[test]
    fn the_frame_sits_outside_the_area() {
        let [top, bottom, left, right] = strips(ScreenRect { x: 100, y: 100, width: 400, height: 300 }, DISPLAY, 3);
        assert_eq!(top, ScreenRect { x: 97, y: 97, width: 406, height: 3 });
        assert_eq!(bottom, ScreenRect { x: 97, y: 400, width: 406, height: 3 });
        assert_eq!(left, ScreenRect { x: 97, y: 100, width: 3, height: 300 });
        assert_eq!(right, ScreenRect { x: 500, y: 100, width: 3, height: 300 });
    }

    #[test]
    fn at_a_display_edge_the_frame_moves_inside_the_area() {
        let [top, bottom, left, right] = strips(DISPLAY, DISPLAY, 3);
        for strip in [top, bottom, left, right] {
            assert!(strip.x >= 0 && strip.y >= 0 && strip.x + strip.width <= 1920 && strip.y + strip.height <= 1080, "{strip:?}");
        }
        assert_eq!(top, ScreenRect { x: 0, y: 0, width: 1920, height: 3 });
        assert_eq!(bottom, ScreenRect { x: 0, y: 1077, width: 1920, height: 3 });
        assert_eq!(left, ScreenRect { x: 0, y: 3, width: 3, height: 1074 });
        assert_eq!(right, ScreenRect { x: 1917, y: 3, width: 3, height: 1074 });
    }
}
