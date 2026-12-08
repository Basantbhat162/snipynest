use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE};
use windows_sys::Win32::System::Threading::CreateMutexW;
use windows_sys::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, FindWindowW, PostMessageW, ASFW_ANY};

/// Acquired before opening storage or registering listeners. The handle remains
/// owned for the entire application lifetime; second launches have no side effects.
pub struct InstanceGuard(HANDLE);
impl Drop for InstanceGuard {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

pub fn acquire_instance(background: bool) -> Result<Option<InstanceGuard>, String> {
    // A debug build with its own data folder may run beside the installed app.
    let separate = cfg!(debug_assertions) && std::env::var_os("OMNICOPY_DATA_DIR").is_some();
    let lock = if separate { "Local\\com.omnicopy.app.dev\0" } else { "Local\\com.omnicopy.app\0" };
    let name: Vec<u16> = lock.encode_utf16().collect();
    let class: Vec<u16> = "OmniCopyClipboardListenerClass\0".encode_utf16().collect();
    unsafe {
        // Right after an update the old copy may still be closing: wait for it (up to 5 s)
        // rather than quit and leave nothing running.
        for attempt in 0..25 {
            let mutex = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
            if mutex.is_null() {
                return Err(format!(
                    "Could not initialize the application lock (Windows error {})",
                    GetLastError()
                ));
            }
            if GetLastError() != ERROR_ALREADY_EXISTS {
                return Ok(Some(InstanceGuard(mutex)));
            }
            CloseHandle(mutex);
            // A running SnipyNest opens its Library the usual way (panel or window).
            let running = FindWindowW(class.as_ptr(), std::ptr::null());
            if !running.is_null() {
                if !background {
                    AllowSetForegroundWindow(ASFW_ANY);
                    PostMessageW(running, crate::clipboard::listener::WM_SHOW_LIBRARY, 0, 0);
                }
                return Ok(None);
            }
            if attempt < 24 {
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
        }
        Ok(None)
    }
}
