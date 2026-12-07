//! Windows 11 appearance: the system accent colour, and Mica behind the History window.
//!
//! Mica needs Windows 11 (build 22000+) and transparency effects turned on. Otherwise the
//! window keeps its solid background, so text never sits over an unblurred desktop.
use tauri::WebviewWindow;
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

fn read_dword(root: HKEY, key: &str, name: &str) -> Option<u32> {
    let (key, name) = (wide(key), wide(name));
    let mut value = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(root, key.as_ptr(), name.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), &mut value as *mut u32 as _, &mut size)
    };
    (status == 0).then_some(value)
}

fn read_string(root: HKEY, key: &str, name: &str) -> Option<String> {
    let (key, name) = (wide(key), wide(name));
    let mut buffer = [0u16; 64];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    let status = unsafe {
        RegGetValueW(root, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buffer.as_mut_ptr() as _, &mut size)
    };
    if status != 0 {
        return None;
    }
    let end = buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..end]))
}

/// `AccentColor` is stored as 0xAABBGGRR.
pub fn accent_hex(abgr: u32) -> String {
    let [r, g, b, _] = abgr.to_le_bytes();
    format!("#{r:02x}{g:02x}{b:02x}")
}

pub fn mica_supported(build: Option<u32>, transparency: Option<u32>) -> bool {
    build.is_some_and(|build| build >= 22000) && transparency != Some(0)
}

/// The Windows accent colour as `#rrggbb`, or `None` when Windows does not report one.
#[tauri::command]
pub fn system_accent_color() -> Option<String> {
    read_dword(HKEY_CURRENT_USER, "Software\\Microsoft\\Windows\\DWM", "AccentColor").map(accent_hex)
}

/// Matches the native window to the app theme and applies Mica where it is safe.
/// Returns the material in use: "mica" or "solid".
#[tauri::command]
pub fn set_window_appearance(window: WebviewWindow, dark: bool) -> Result<&'static str, String> {
    use tauri::window::{Effect, EffectsBuilder};
    window.set_theme(Some(if dark { tauri::Theme::Dark } else { tauri::Theme::Light })).map_err(|e| e.to_string())?;
    // Only the History window is transparent; other windows keep their solid backgrounds.
    if window.label() != "main" {
        return Ok("solid");
    }
    let build = read_string(HKEY_LOCAL_MACHINE, "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", "CurrentBuildNumber")
        .and_then(|build| build.trim().parse().ok());
    let transparency = read_dword(HKEY_CURRENT_USER, "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "EnableTransparency");
    if !mica_supported(build, transparency) {
        let _ = window.set_effects(None);
        return Ok("solid");
    }
    match window.set_effects(EffectsBuilder::new().effect(Effect::Mica).build()) {
        Ok(()) => Ok("mica"),
        Err(_) => Ok("solid"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accent_is_read_from_abgr() {
        // Windows default blue #0078d4 is stored as 0xffd47800.
        assert_eq!(accent_hex(0xffd4_7800), "#0078d4");
    }

    #[test]
    fn mica_needs_windows_11_and_transparency() {
        assert!(mica_supported(Some(22631), None));
        assert!(mica_supported(Some(22000), Some(1)));
        assert!(!mica_supported(Some(19045), Some(1)), "Windows 10");
        assert!(!mica_supported(Some(22631), Some(0)), "transparency effects off");
        assert!(!mica_supported(None, Some(1)));
    }
}
