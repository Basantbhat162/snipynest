//! The optional Record screen shortcut, on its own registration thread (hotkey ID 803). It is
//! unset by default; an empty shortcut registers nothing.
use std::sync::{mpsc, Arc};
use parking_lot::Mutex;
use windows_sys::Win32::{System::Threading::GetCurrentThreadId, UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*}};

const ID: i32 = 803;
const APPLY: u32 = WM_APP + 90;
type Request = (String, mpsc::Sender<Result<(), String>>, Arc<Mutex<bool>>);

pub struct Service {
    sender: mpsc::Sender<Request>,
    thread: u32,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl Service {
    pub fn start(callback: impl Fn() + Send + 'static) -> Result<Self, String> {
        let (sender, requests) = mpsc::channel::<Request>();
        let (ready, started) = mpsc::channel();
        let handle = std::thread::spawn(move || unsafe {
            let mut msg: MSG = std::mem::zeroed();
            PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
            let _ = ready.send(GetCurrentThreadId());
            let mut current: Option<(u32, u32)> = None;
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                if msg.message == APPLY {
                    while let Ok((shortcut, reply, pending)) = requests.try_recv() {
                        if !*pending.lock() {
                            continue;
                        }
                        let result = (|| {
                            let next = if shortcut.trim().is_empty() { None } else { Some(crate::clipboard::listener::parse_shortcut(&shortcut)?) };
                            if next == current {
                                return Ok(());
                            }
                            if current.is_some() {
                                UnregisterHotKey(std::ptr::null_mut(), ID);
                            }
                            if let Some(keys) = next {
                                if RegisterHotKey(std::ptr::null_mut(), ID, keys.0 | MOD_NOREPEAT, keys.1) == 0 {
                                    if let Some(old) = current {
                                        RegisterHotKey(std::ptr::null_mut(), ID, old.0 | MOD_NOREPEAT, old.1);
                                    }
                                    return Err(format!("{} is already used by another app. Choose another Record screen shortcut.", shortcut.trim()));
                                }
                            }
                            current = next;
                            Ok(())
                        })();
                        let _ = reply.send(result);
                    }
                } else if msg.message == WM_HOTKEY && msg.wParam == ID as usize {
                    callback();
                }
            }
            if current.is_some() {
                UnregisterHotKey(std::ptr::null_mut(), ID);
            }
        });
        let thread = started.recv().map_err(|_| "The Record screen shortcut service could not start")?;
        Ok(Self { sender, thread, handle: Some(handle) })
    }

    /// Registers `shortcut` in place of the current one; an empty one just releases it.
    /// On failure the previous shortcut stays registered.
    pub fn apply(&self, shortcut: &str) -> Result<(), String> {
        if !shortcut.trim().is_empty() {
            crate::clipboard::listener::parse_shortcut(shortcut)?;
        }
        let (sent, received) = mpsc::channel();
        let pending = Arc::new(Mutex::new(true));
        self.sender.send((shortcut.into(), sent, pending.clone())).map_err(|_| "The Record screen shortcut service stopped")?;
        if unsafe { PostThreadMessageW(self.thread, APPLY, 0, 0) } == 0 {
            *pending.lock() = false;
            return Err("The Record screen shortcut service is unavailable".into());
        }
        match received.recv_timeout(std::time::Duration::from_secs(3)) {
            Ok(result) => result,
            Err(_) => {
                *pending.lock() = false;
                received.try_recv().unwrap_or_else(|_| Err("Registering the Record screen shortcut timed out".into()))
            }
        }
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        unsafe { PostThreadMessageW(self.thread, WM_QUIT, 0, 0) };
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_taken_shortcut_keeps_the_previous_one_and_empty_releases_it() {
        let first = super::Service::start(|| {}).unwrap();
        let second = super::Service::start(|| {}).unwrap();
        let free = ["Ctrl+Alt+Shift+7", "Ctrl+Alt+Shift+8", "Ctrl+Alt+Shift+9"].into_iter().find(|key| first.apply(key).is_ok()).expect("an unused test shortcut");
        assert!(second.apply(free).is_err(), "Windows gives a shortcut to one owner");
        assert!(first.apply("").is_ok());
        assert!(second.apply(free).is_ok(), "released by the empty shortcut");
        assert!(second.apply("").is_ok());
        assert!(second.apply("Ctrl+Nonsense").is_err());
    }
}
