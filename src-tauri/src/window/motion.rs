//! Utility surfaces have no native entry/exit transitions. Never change system preferences.
pub fn disable_transitions(window: &tauri::WebviewWindow) -> Result<(), String> {
    set_transitions(window, false)
}

/// Turns Windows' open and close animation for one window off or back on.
pub fn set_transitions(window: &tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    let disabled: i32 = i32::from(!enabled);
    let result = unsafe {
        windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute(
            hwnd.0 as _, windows_sys::Win32::Graphics::Dwm::DWMWA_TRANSITIONS_FORCEDISABLED as _,
            &disabled as *const _ as _, std::mem::size_of_val(&disabled) as u32,
        )
    };
    if result < 0 { Err(format!("Windows could not disable capture transitions ({result:#x})")) } else { Ok(()) }
}

/// The clipboard popup: no taskbar or Alt+Tab entry, no open/close animation, and the
/// rounded corners Windows 11 gives its own flyouts. Failures leave a working square window.
pub fn prepare_popup(window: &tauri::WebviewWindow) {
    let _ = disable_transitions(window);
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as windows_sys::Win32::Foundation::HWND;
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW};
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (style | WS_EX_TOOLWINDOW as isize) & !(WS_EX_APPWINDOW as isize));
        let round: i32 = windows_sys::Win32::Graphics::Dwm::DWMWCP_ROUND;
        windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute(
            hwnd, windows_sys::Win32::Graphics::Dwm::DWMWA_WINDOW_CORNER_PREFERENCE as _,
            &round as *const _ as _, std::mem::size_of_val(&round) as u32,
        );
    }
}
