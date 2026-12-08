//! Removes what the browser-key connection (2.0 and earlier) left on the PC. That connection
//! is gone in 2.1: browser captures use the browser's own shortcuts. Runs at every start, off
//! the startup path; once nothing is left it costs a few file and registry checks.
//! Only our own entries are touched: a registry key is deleted only when it points at our
//! own `host.json`, and only file names SnipyNest itself wrote are deleted.
use std::path::{Path, PathBuf};

const HOST: &str = "com.snipynest.companion";
const VENDORS: [&str; 3] = [r"Google\Chrome", r"Microsoft\Edge", r"BraveSoftware\Brave-Browser"];

/// Whether a browser's registration points at our manifest (paths compare case-insensitively).
pub fn points_at(registered: &str, manifest: &Path) -> bool {
    registered.trim().eq_ignore_ascii_case(&manifest.to_string_lossy())
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

fn registered(key: &str) -> Option<String> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let key = wide(key);
    let mut buffer = [0u16; 1024];
    let mut size = (buffer.len() * 2) as u32;
    let status = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), std::ptr::null(), RRF_RT_REG_SZ, std::ptr::null_mut(), buffer.as_mut_ptr() as _, &mut size) };
    (status == 0).then(|| String::from_utf16_lossy(&buffer[..(size as usize / 2).saturating_sub(1)]))
}

/// Deletes the generated files: endpoint.json, host.json and each version's helper copy.
/// Anything else in the folder stays, and so does the folder then.
pub fn remove_files(folder: &Path) {
    for name in ["endpoint.json", "host.json"] {
        let _ = std::fs::remove_file(folder.join(name));
    }
    if let Ok(entries) = std::fs::read_dir(folder) {
        for entry in entries.flatten() {
            let path: PathBuf = entry.path();
            if path.is_dir() {
                let _ = std::fs::remove_file(path.join("SnipyNestBrowserHost.exe"));
                let _ = std::fs::remove_dir(&path);
            }
        }
    }
    let _ = std::fs::remove_dir(folder);
}

pub fn remove_browser_connection(data_dir: &Path) {
    use windows_sys::Win32::System::Registry::{RegDeleteKeyW, HKEY_CURRENT_USER};
    let folder = data_dir.join("browser-control");
    let manifest = folder.join("host.json");
    for vendor in VENDORS {
        let key = format!(r"Software\{vendor}\NativeMessagingHosts\{HOST}");
        if registered(&key).is_some_and(|value| points_at(&value, &manifest)) {
            unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, wide(&key).as_ptr()) };
        }
    }
    if folder.exists() {
        remove_files(&folder);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_our_own_registration_and_generated_files_are_removed() {
        let manifest = Path::new(r"C:\Users\someone\AppData\Roaming\omnicopy\OmniCopy\data\browser-control\host.json");
        assert!(points_at(r"c:\users\someone\appdata\roaming\omnicopy\omnicopy\data\browser-control\host.json", manifest));
        assert!(!points_at(r"C:\Program Files\Other\host.json", manifest));

        let folder = std::env::temp_dir().join(format!("snipynest-cleanup-{}", uuid::Uuid::new_v4())).join("browser-control");
        std::fs::create_dir_all(folder.join("2.0.0")).unwrap();
        std::fs::create_dir_all(folder.join("1.9.0")).unwrap();
        for file in ["endpoint.json", "host.json", "2.0.0/SnipyNestBrowserHost.exe", "1.9.0/SnipyNestBrowserHost.exe", "1.9.0/notes.txt"] {
            std::fs::write(folder.join(file), b"synthetic").unwrap();
        }
        remove_files(&folder);
        assert!(!folder.join("host.json").exists() && !folder.join("2.0.0").exists());
        assert!(folder.join("1.9.0/notes.txt").exists(), "a file SnipyNest did not write stays");
        assert!(!folder.join("1.9.0/SnipyNestBrowserHost.exe").exists());
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }
}
