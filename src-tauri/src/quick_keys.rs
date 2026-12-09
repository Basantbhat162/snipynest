//! Quick Clipboard's own registration thread; Windows reservations are reported, never silently saved.
//!
//! Win+V: once Windows' own Win+V is switched off (`win_v::turn_off_windows_win_v`), Win+V is
//! registered like any other hotkey: no keyboard hook, no Start menu, no race with Windows'
//! panel, and it works with an administrator window in front. Until Explorer has let go of it,
//! the low-level hook stands in.
use std::sync::{atomic::{AtomicBool, Ordering}, mpsc, Arc};
use parking_lot::Mutex;
use windows_sys::Win32::{System::Threading::GetCurrentThreadId, UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*}};
type Request = (String, bool, mpsc::Sender<Result<(), String>>, Arc<Mutex<bool>>);
const WIN_V: i32 = 802;
pub struct Service {
    pub error: Arc<Mutex<Option<String>>>,
    /// True while Win+V is a registered hotkey rather than the stand-in hook.
    native_win_v: Arc<AtomicBool>,
    sender: mpsc::Sender<Request>,
    thread: u32,
    handle: Option<std::thread::JoinHandle<()>>,
}
impl Service {
    pub fn start(callback: impl Fn() + Send + 'static) -> Result<Self, String> {
        let error=Arc::new(Mutex::new(None));
        let thread_error=error.clone();
        let native_win_v=Arc::new(AtomicBool::new(false));
        let native=native_win_v.clone();
        let (sender, requests) = mpsc::channel::<Request>();
        let (ready, started) = mpsc::channel();
        let handle = std::thread::spawn(move || unsafe {
            let mut msg: MSG = std::mem::zeroed();
            PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
            let _ = ready.send(GetCurrentThreadId());
            let mut current: Option<(u32,u32)> = None;
            let mut win_v = false;
            let mut hook = std::ptr::null_mut();
            // Takes Win+V as a hotkey when Windows has let go of it; otherwise the hook stands in.
            let claim = |hook: &mut HHOOK| -> Result<(), String> {
                if RegisterHotKey(std::ptr::null_mut(), WIN_V, MOD_WIN | MOD_NOREPEAT, 0x56) != 0 {
                    crate::win_v::remove(*hook); *hook = std::ptr::null_mut();
                    native.store(true, Ordering::Relaxed);
                    return Ok(());
                }
                if hook.is_null() { *hook = crate::win_v::install(GetCurrentThreadId())?; }
                Ok(())
            };
            let release = |hook: &mut HHOOK| {
                if native.swap(false, Ordering::Relaxed) { UnregisterHotKey(std::ptr::null_mut(), WIN_V); }
                crate::win_v::remove(*hook); *hook = std::ptr::null_mut();
            };
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                if msg.message == WM_APP + 86 {
                    while let Ok((shortcut, takeover, reply, pending)) = requests.try_recv() {
                        let pending = pending.lock();
                        if !*pending { continue; }
                        let next = crate::clipboard::listener::parse_shortcut(&shortcut);
                        let result = next.and_then(|next| {
                            if current != Some(next) {
                                if current.is_some() { UnregisterHotKey(std::ptr::null_mut(), 801); }
                                if RegisterHotKey(std::ptr::null_mut(), 801, next.0 | MOD_NOREPEAT, next.1) == 0 {
                                    if let Some(old) = current { RegisterHotKey(std::ptr::null_mut(), 801, old.0 | MOD_NOREPEAT, old.1); }
                                    return Err("Quick Clipboard shortcut is already used. Choose another shortcut.".into());
                                }
                            }
                            if takeover != win_v {
                                if takeover {
                                    if let Err(error) = claim(&mut hook) {
                                        UnregisterHotKey(std::ptr::null_mut(), 801);
                                        if let Some(old) = current { RegisterHotKey(std::ptr::null_mut(), 801, old.0 | MOD_NOREPEAT, old.1); }
                                        return Err(error);
                                    }
                                }
                                if !takeover { release(&mut hook); }
                            }
                            current = Some(next); win_v = takeover; Ok(())
                        });
                        *thread_error.lock()=result.as_ref().err().cloned();
                        let _ = reply.send(result);
                    }
                } else if msg.message == WM_APP+88 && win_v && !native.load(Ordering::Relaxed) {
                    // After sleep or a hook Windows dropped for being slow: hook again, or
                    // take the hotkey if Explorer has let go of Win+V meanwhile.
                    crate::win_v::remove(hook); hook = std::ptr::null_mut();
                    if let Err(error) = claim(&mut hook) { win_v=false; *thread_error.lock()=Some(error); }
                } else if msg.message == WM_APP+89 && win_v && !native.load(Ordering::Relaxed) {
                    let _ = claim(&mut hook);
                } else if (msg.message == WM_HOTKEY && (msg.wParam == 801 || msg.wParam == WIN_V as usize)) || (msg.message == WM_APP+87 && win_v) {
                    callback();
                }
            }
            UnregisterHotKey(std::ptr::null_mut(), 801);
            release(&mut hook);
        });
        Ok(Self { error, native_win_v, sender, thread: started.recv().map_err(|_| "Quick Clipboard keyboard service could not start")?, handle: Some(handle) })
    }
    pub fn apply(&self, shortcut: &str, win_v: bool) -> Result<(), String> {
        crate::clipboard::listener::parse_shortcut(shortcut)?;
        let (sent, received) = mpsc::channel();
        let pending = Arc::new(Mutex::new(true));
        self.sender.send((shortcut.into(), win_v, sent, pending.clone())).map_err(|_| "Quick Clipboard keyboard service stopped")?;
        if unsafe { PostThreadMessageW(self.thread, WM_APP + 86, 0, 0) } == 0 { *pending.lock() = false; return Err("Quick Clipboard keyboard service is unavailable".into()); }
        match received.recv_timeout(std::time::Duration::from_secs(3)) {
            Ok(result) => result,
            Err(_) => { *pending.lock() = false; received.try_recv().unwrap_or_else(|_| Err("Quick Clipboard shortcut registration timed out".into())) }
        }
    }
    pub fn resumed(&self) { unsafe { PostThreadMessageW(self.thread,WM_APP+88,0,0); } }
    /// Tries to take Win+V as a hotkey again, after Explorer restarted without it.
    pub fn claim_win_v(&self) { unsafe { PostThreadMessageW(self.thread,WM_APP+89,0,0); } }
    /// True while Win+V is a registered hotkey (Windows' own panel is off).
    pub fn win_v_is_ours(&self) -> bool { self.native_win_v.load(Ordering::Relaxed) }
}
/// Switches Windows' own Win+V off (on) or gives it back (off), on a worker thread. Explorer
/// is restarted when it holds Win+V: always when the person turned the setting on, and at
/// startup only when the switch was just written (an upgrade from 2.0), never in a loop.
pub fn hand_over_win_v(app: tauri::AppHandle, on: bool, person_asked: bool) {
    use tauri::{Emitter, Manager};
    std::thread::spawn(move || {
        let state = app.state::<crate::AppState>();
        let tell = |message: &str| { let _ = app.emit("capture-error", serde_json::json!({ "message": message })); };
        if !on {
            if crate::win_v::give_back_windows_win_v() {
                if let Err(error) = crate::win_v::restart_explorer(|| {}) { tell(&format!("Win+V returns to Windows after you sign out and in again. ({error})")); }
            }
            return;
        }
        let added = match crate::win_v::turn_off_windows_win_v() {
            Ok(added) => added,
            Err(error) => { tell(&format!("Windows' own Win+V could not be switched off: {error}")); return; }
        };
        if state.quick_keys.win_v_is_ours() || !(added || person_asked) { return; }
        let claim = || for _ in 0..20 {
            state.quick_keys.claim_win_v();
            std::thread::sleep(std::time::Duration::from_millis(150));
            if state.quick_keys.win_v_is_ours() { break; }
        };
        if let Err(error) = crate::win_v::restart_explorer(claim) {
            tell(&format!("Win+V works fully after you sign out and in again. ({error})"));
        }
    });
}
impl Drop for Service {
    fn drop(&mut self) {
        unsafe { PostThreadMessageW(self.thread, WM_QUIT, 0, 0); }
        if let Some(handle) = self.handle.take() { let _ = handle.join(); }
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn native_quick_shortcut_conflicts_roll_back_and_drop_releases_registration() {
        let a=super::Service::start(||{}).unwrap();
        let b=super::Service::start(||{}).unwrap();
        let c=super::Service::start(||{}).unwrap();
        let mut keys=Vec::new();
        for key in ["Ctrl+Alt+7","Ctrl+Alt+8","Ctrl+Alt+9","Ctrl+Alt+0"] {
            if a.apply(key,false).is_ok(){keys.push(key);break;}
        }
        for key in ["Ctrl+Alt+7","Ctrl+Alt+8","Ctrl+Alt+9","Ctrl+Alt+0"] {
            if !keys.contains(&key)&&b.apply(key,false).is_ok(){keys.push(key);break;}
        }
        assert_eq!(keys.len(),2,"Two unused test shortcuts are required");
        assert!(b.apply(keys[0],false).is_err());
        assert!(c.apply(keys[1],false).is_err(),"The previous assignment must survive a conflict");
        drop(b);assert!(c.apply(keys[1],false).is_ok());
        drop(a);assert!(c.apply(keys[0],false).is_ok());
    }
}
