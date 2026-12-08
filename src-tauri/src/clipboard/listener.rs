use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::System::DataExchange::{
    AddClipboardFormatListener, GetClipboardSequenceNumber, RemoveClipboardFormatListener,
};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, KillTimer,
    PostMessageW, RegisterClassW, SetTimer, TranslateMessage, MSG, WM_CLIPBOARDUPDATE, WM_HOTKEY,
    WM_TIMER, WM_USER, WNDCLASSW, WS_OVERLAPPED,
};

use super::win32::{read_clipboard_sequence, ClipboardItem};

const WM_UPDATE_SHORTCUTS: u32 = WM_USER + 102;
const WM_RECOVER_LISTENER: u32 = WM_USER + 103;
/// Sent by a second launch of SnipyNest: open the Library in the running one.
pub const WM_SHOW_LIBRARY: u32 = WM_USER + 104;
// Power/display broadcasts are sent directly to WndProc, not returned by GetMessage.
// Forward them to the ordinary message loop so recovery cannot re-enter clipboard work.
unsafe extern "system" fn listener_proc(
    hwnd: HWND,
    message: u32,
    wparam: usize,
    lparam: isize,
) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{WM_DISPLAYCHANGE, WM_POWERBROADCAST};
    if (message == WM_POWERBROADCAST && matches!(wparam, 7 | 18)) || message == WM_DISPLAYCHANGE {
        PostMessageW(hwnd, WM_RECOVER_LISTENER, 0, 0);
        if message == WM_POWERBROADCAST {
            return 1;
        }
    }
    DefWindowProcW(hwnd, message, wparam, lparam)
}
type ShortcutRequest = (
    String,
    String,
    String,
    std::sync::mpsc::Sender<Result<(), String>>,
    Arc<parking_lot::Mutex<bool>>,
);
/// Keys that may be a shortcut on their own: they don't type a character. Letters and numbers
/// still need Ctrl or Alt. Spaces and case don't matter ("Page Up", "pageup", "PgUp").
fn named_key(name: &str) -> Option<u32> {
    let name: String = name.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_ascii_lowercase();
    Some(match name.as_str() {
        "home" => 0x24,
        "end" => 0x23,
        "pageup" | "pgup" => 0x21,
        "pagedown" | "pgdn" => 0x22,
        "insert" | "ins" => 0x2D,
        "printscreen" | "prtsc" | "prtscn" => 0x2C,
        "pause" => 0x13,
        "scrolllock" => 0x91,
        f if f.len() >= 2 && f.starts_with('f') => match f[1..].parse::<u32>() {
            Ok(n @ 1..=24) => 0x6F + n,
            _ => return None,
        },
        _ => return None,
    })
}

pub fn parse_shortcut(value: &str) -> Result<(u32, u32), String> {
    let mut modifiers = MOD_NOREPEAT;
    let mut key = None;
    let mut named = false;
    for part in value.split('+') {
        let part = part.trim().to_ascii_lowercase();
        let found = match part.as_str() {
            "ctrl" => { modifiers |= MOD_CONTROL; continue; }
            "shift" => { modifiers |= MOD_SHIFT; continue; }
            "alt" => { modifiers |= MOD_ALT; continue; }
            k if k.len() == 1 && k.as_bytes()[0].is_ascii_alphanumeric() => (k.as_bytes()[0].to_ascii_uppercase() as u32, false),
            k => match named_key(k) {
                Some(code) => (code, true),
                None => return Err("Use a letter or number with Ctrl or Alt, or a key such as Home, Page Up, F8 or Print Screen".into()),
            },
        };
        if key.is_some() {
            return Err("Use one key in a shortcut, plus Ctrl, Shift or Alt".into());
        }
        key = Some(found.0);
        named = found.1;
    }
    let key = key.ok_or("A shortcut needs a key, not only Ctrl, Shift or Alt")?;
    if !named && modifiers & (MOD_CONTROL | MOD_ALT) == 0 {
        return Err("A letter or number needs Ctrl or Alt".into());
    }
    Ok((modifiers, key))
}

/// What each registered global shortcut does, in hotkey-id order 1, 2 and 4.
pub const SHORTCUT_LABELS: [&str; 3] = ["Screen snip", "History", "Quick monitor capture"];

/// A plain message naming every shortcut Windows refused, so the person knows which one to
/// change. `kept` says the previous shortcuts stay active (a failed change in Settings).
pub fn conflict_message(failed: &[(&str, &str)], kept: bool) -> Option<String> {
    let names: Vec<String> = failed.iter().map(|(label, keys)| format!("{keys} ({label})")).collect();
    let list = match names.as_slice() {
        [] => return None,
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    };
    let verb = if failed.len() == 1 { "is" } else { "are" };
    let tail = if kept {
        "Your previous shortcuts were kept. Choose a different combination in Settings > Shortcuts."
    } else {
        "Choose a different combination in Settings > Shortcuts, or use the tray menu."
    };
    Some(format!("{list} {verb} already used by another app. {tail}"))
}

const WM_STOP_LISTENER: u32 = WM_USER + 101;

pub struct ClipboardListener {
    updates: std::sync::mpsc::Sender<ShortcutRequest>,
    pub shortcut_error: Arc<parking_lot::Mutex<Option<String>>>,
    running: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
    window_hwnd: Arc<parking_lot::Mutex<Option<isize>>>,
}

impl ClipboardListener {
    pub fn start<F, H>(
        on_clip: F,
        on_hotkey: H,
        paused: Arc<AtomicBool>,
        snip: String,
        history: String,
        quick: String,
    ) -> Self
    where
        F: Fn(ClipboardItem, (i32, i32)) + Send + 'static,
        H: Fn(usize) + Send + 'static,
    {
        let running = Arc::new(AtomicBool::new(true));
        let running_clone = running.clone();
        let window_hwnd = Arc::new(parking_lot::Mutex::new(None));
        let window_hwnd_clone = window_hwnd.clone();

        let (updates, receiver) = std::sync::mpsc::channel::<ShortcutRequest>();
        let shortcut_error = Arc::new(parking_lot::Mutex::new(None));
        let error_in_thread = shortcut_error.clone();
        // Clipboard decoding must not block the hotkey/message thread. Signals coalesce;
        // the worker snapshots the current sequence, never a stale queued payload.
        let (snapshots, snapshot_requests) = std::sync::mpsc::sync_channel::<(i32, i32)>(1);
        let reader_running = running.clone();
        let recover_requested = Arc::new(AtomicBool::new(false));
        let recover_reader = recover_requested.clone();
        let initial_sequence = unsafe { GetClipboardSequenceNumber() };
        let reader = thread::spawn(move || {
            let mut gate = super::arrival::SequenceGate::new(initial_sequence);
            let mut cursor = (0, 0);
            loop {
                // A failed read is tried again on the gate's schedule (50 ms rising to 400 ms),
                // not only at the next clipboard message or 500 ms timer tick.
                let request = match gate.retry_in(std::time::Instant::now()) {
                    Some(wait) => match snapshot_requests.recv_timeout(wait) {
                        Ok(next) => Some(next),
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => None,
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                    },
                    None => match snapshot_requests.recv() { Ok(next) => Some(next), Err(_) => break },
                };
                if let Some(next) = request { cursor = next; }
                if !reader_running.load(Ordering::Relaxed) {
                    break;
                }
                if recover_reader.swap(false, Ordering::SeqCst) {
                    gate.resume();
                }
                let sequence = unsafe { GetClipboardSequenceNumber() };
                if gate.attempt(sequence, paused.load(Ordering::Relaxed)) {
                    if let Some(item) = read_clipboard_sequence(sequence) {
                        gate.completed();
                        on_clip(item, cursor);
                    }
                }
            }
        });
        let handle = thread::spawn(move || {
            // Stored shortcuts are validated on save; fall back to the defaults rather than
            // stopping the listener if a stored value is ever unreadable.
            let mut current = [
                parse_shortcut(&snip).unwrap_or((MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 'S' as u32)),
                parse_shortcut(&history).unwrap_or((MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 'V' as u32)),
                parse_shortcut(&quick).unwrap_or((MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 'S' as u32)),
            ];
            let mut names = [snip, history, quick];
            while running_clone.load(Ordering::Relaxed) {
                unsafe {
                    let hinstance = GetModuleHandleW(std::ptr::null());
                    let class_name: Vec<u16> =
                        "OmniCopyClipboardListenerClass\0".encode_utf16().collect();

                    let wc = WNDCLASSW {
                        style: 0,
                        lpfnWndProc: Some(listener_proc),
                        cbClsExtra: 0,
                        cbWndExtra: 0,
                        hInstance: hinstance,
                        hIcon: std::ptr::null_mut(),
                        hCursor: std::ptr::null_mut(),
                        hbrBackground: std::ptr::null_mut(),
                        lpszMenuName: std::ptr::null(),
                        lpszClassName: class_name.as_ptr(),
                    };

                    RegisterClassW(&wc);

                    let hwnd = CreateWindowExW(
                        0,
                        class_name.as_ptr(),
                        std::ptr::null(),
                        WS_OVERLAPPED,
                        0,
                        0,
                        0,
                        0,
                        std::ptr::null_mut(),
                        std::ptr::null_mut(),
                        hinstance,
                        std::ptr::null_mut(),
                    );

                    if hwnd.is_null() {
                        *error_in_thread.lock() = Some(
                            "Clipboard listener is restarting. Use the tray while it recovers."
                                .into(),
                        );
                        std::thread::sleep(std::time::Duration::from_millis(500));
                        continue;
                    }

                    *window_hwnd_clone.lock() = Some(hwnd as isize);

                    // Register listener with Windows OS
                    if AddClipboardFormatListener(hwnd) == 0 {
                        *error_in_thread.lock() = Some("Clipboard notifications are unavailable; checking for changes periodically.".into());
                    }
                    // Event delivery is primary. A cheap sequence check recovers lost notifications
                    // after sleep/resume and retries a clipboard temporarily locked by another app.
                    if SetTimer(hwnd, 1, 500, None) == 0 {
                        RemoveClipboardFormatListener(hwnd);
                        DestroyWindow(hwnd);
                        *window_hwnd_clone.lock() = None;
                        std::thread::sleep(std::time::Duration::from_millis(500));
                        continue;
                    }
                    let mut refused = Vec::new();
                    for (index, (modifiers, key)) in current.iter().enumerate() {
                        if RegisterHotKey(hwnd, [1, 2, 4][index], *modifiers, *key) == 0 {
                            refused.push((SHORTCUT_LABELS[index], names[index].as_str()));
                        }
                    }
                    if let Some(message) = conflict_message(&refused, false) {
                        *error_in_thread.lock() = Some(message);
                    }
                    let fallback = (MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, 0x56);
                    if !current.contains(&fallback) {
                        RegisterHotKey(hwnd, 3, fallback.0, fallback.1);
                    }

                    let mut msg: MSG = std::mem::zeroed();

                    // Blocking message loop; timer checks metadata only when content is unchanged.
                    while running_clone.load(Ordering::Relaxed)
                        && GetMessageW(&mut msg, hwnd, 0, 0) > 0
                    {
                        if msg.message == WM_STOP_LISTENER {
                            break;
                        }

                        if msg.message == WM_UPDATE_SHORTCUTS {
                            while let Ok((snip, history, quick, reply, pending)) =
                                receiver.try_recv()
                            {
                                let pending = pending.lock();
                                if !*pending {
                                    continue;
                                }
                                let next = parse_shortcut(&snip).and_then(|a| {
                                    parse_shortcut(&history)
                                        .and_then(|b| parse_shortcut(&quick).map(|c| [a, b, c]))
                                });
                                let result = next.and_then(|next| {
                                    UnregisterHotKey(hwnd, 1);
                                    UnregisterHotKey(hwnd, 2);
                                    UnregisterHotKey(hwnd, 3);
                                    UnregisterHotKey(hwnd, 4);
                                    let registered = [
                                        RegisterHotKey(hwnd, 1, next[0].0, next[0].1) != 0,
                                        RegisterHotKey(hwnd, 2, next[1].0, next[1].1) != 0,
                                        RegisterHotKey(hwnd, 4, next[2].0, next[2].1) != 0,
                                    ];
                                    let requested = [snip.as_str(), history.as_str(), quick.as_str()];
                                    let refused: Vec<(&str, &str)> = (0..3)
                                        .filter(|index| !registered[*index])
                                        .map(|index| (SHORTCUT_LABELS[index], requested[index]))
                                        .collect();
                                    if refused.is_empty() {
                                        current = next;
                                        names = [snip.clone(), history.clone(), quick.clone()];
                                        *error_in_thread.lock() = None;
                                        Ok(())
                                    } else {
                                        UnregisterHotKey(hwnd, 1);
                                        UnregisterHotKey(hwnd, 2);
                                        UnregisterHotKey(hwnd, 4);
                                        RegisterHotKey(hwnd, 1, current[0].0, current[0].1);
                                        RegisterHotKey(hwnd, 2, current[1].0, current[1].1);
                                        RegisterHotKey(hwnd, 4, current[2].0, current[2].1);
                                        Err(conflict_message(&refused, true).unwrap_or_default())
                                    }
                                });
                                if !current.contains(&fallback) {
                                    RegisterHotKey(hwnd, 3, fallback.0, fallback.1);
                                }
                                let _ = reply.send(result);
                            }
                        }
                        if msg.message == WM_RECOVER_LISTENER {
                            RemoveClipboardFormatListener(hwnd);
                            if AddClipboardFormatListener(hwnd) == 0 {
                                *error_in_thread.lock() = Some("Clipboard notifications are unavailable; checking for changes periodically.".into());
                            }
                            if SetTimer(hwnd, 1, 500, None) == 0 {
                                break;
                            }
                            recover_requested.store(true, Ordering::SeqCst);
                            on_hotkey(0); // Reconcile Pad timers/geometry without replaying old content.
                        }
                        if msg.message == WM_HOTKEY {
                            on_hotkey(msg.wParam);
                        }
                        if msg.message == WM_SHOW_LIBRARY {
                            on_hotkey(5);
                        }

                        if msg.message == WM_CLIPBOARDUPDATE
                            || msg.message == WM_TIMER
                            || msg.message == WM_RECOVER_LISTENER
                        {
                            let mut cursor = windows_sys::Win32::Foundation::POINT { x: 0, y: 0 };
                            windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut cursor);
                            let _ = snapshots.try_send((cursor.x, cursor.y));
                        }

                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }

                    UnregisterHotKey(hwnd, 1);
                    UnregisterHotKey(hwnd, 2);
                    UnregisterHotKey(hwnd, 3);
                    UnregisterHotKey(hwnd, 4);
                    KillTimer(hwnd, 1);
                    RemoveClipboardFormatListener(hwnd);
                    DestroyWindow(hwnd);
                    *window_hwnd_clone.lock() = None;
                }
                if running_clone.load(Ordering::Relaxed) {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                }
            }
            drop(snapshots);
            let _ = reader.join();
        });

        Self {
            updates,
            shortcut_error,
            running,
            handle: Some(handle),
            window_hwnd,
        }
    }

    pub fn update_shortcuts(
        &self,
        snip: String,
        history: String,
        quick: String,
    ) -> Result<(), String> {
        parse_shortcut(&snip)?;
        parse_shortcut(&history)?;
        parse_shortcut(&quick)?;
        let hwnd = self
            .window_hwnd
            .lock()
            .ok_or("Shortcut listener is not ready")?;
        let (send, receive) = std::sync::mpsc::channel();
        let pending = Arc::new(parking_lot::Mutex::new(true));
        self.updates
            .send((snip, history, quick, send, pending.clone()))
            .map_err(|_| "Shortcut listener stopped")?;
        if unsafe { PostMessageW(hwnd as HWND, WM_UPDATE_SHORTCUTS, 0, 0) } == 0 {
            *pending.lock() = false;
            return Err("Shortcut listener is unavailable".into());
        }
        match receive.recv_timeout(std::time::Duration::from_secs(3)) {
            Ok(result) => result,
            Err(_) => {
                // Synchronize with registration so a timed-out queued request cannot apply later.
                *pending.lock() = false;
                receive.try_recv().unwrap_or_else(|_| {
                    Err("Shortcut update timed out; previous bindings retained".into())
                })
            }
        }
    }
    pub fn stop(&mut self) {
        self.running.store(false, Ordering::Relaxed);
        if let Some(raw_hwnd) = *self.window_hwnd.lock() {
            unsafe {
                let hwnd = raw_hwnd as HWND;
                PostMessageW(hwnd, WM_STOP_LISTENER, 0, 0);
            }
        }
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for ClipboardListener {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod shortcut_tests {
    use super::*;
    #[test]
    fn power_and_display_broadcasts_queue_recovery_without_clipboard_access() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            PeekMessageW, SendMessageW, UnregisterClassW, PM_REMOVE, WM_DISPLAYCHANGE,
            WM_POWERBROADCAST,
        };
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            let name: Vec<u16> = "SnipyNestRecoveryRegressionClass\0"
                .encode_utf16()
                .collect();
            let class = WNDCLASSW {
                lpfnWndProc: Some(listener_proc),
                hInstance: instance,
                lpszClassName: name.as_ptr(),
                ..std::mem::zeroed()
            };
            assert_ne!(RegisterClassW(&class), 0);
            let hwnd = CreateWindowExW(
                0,
                name.as_ptr(),
                std::ptr::null(),
                WS_OVERLAPPED,
                0,
                0,
                0,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                instance,
                std::ptr::null(),
            );
            assert!(!hwnd.is_null());
            let mut message: MSG = std::mem::zeroed();
            let mut results = Vec::new();
            for (event, value) in [
                (WM_POWERBROADCAST, 18),
                (WM_POWERBROADCAST, 7),
                (WM_DISPLAYCHANGE, 0),
            ] {
                SendMessageW(hwnd, event, value, 0);
                results.push(
                    PeekMessageW(
                        &mut message,
                        hwnd,
                        WM_RECOVER_LISTENER,
                        WM_RECOVER_LISTENER,
                        PM_REMOVE,
                    ) != 0,
                );
            }
            SendMessageW(hwnd, WM_POWERBROADCAST, 4, 0);
            let suspend_queued = PeekMessageW(
                &mut message,
                hwnd,
                WM_RECOVER_LISTENER,
                WM_RECOVER_LISTENER,
                PM_REMOVE,
            ) != 0;
            DestroyWindow(hwnd);
            UnregisterClassW(name.as_ptr(), instance);
            assert_eq!(results, vec![true, true, true]);
            assert!(!suspend_queued);
        }
    }
    #[test]
    fn validates_bindings() {
        assert_eq!(parse_shortcut("Ctrl+Shift+S").unwrap().1, 0x53);
        assert!(parse_shortcut("S").is_err());
        assert!(parse_shortcut("Shift+S").is_err());
        assert!(parse_shortcut("Ctrl+S+V").is_err());
        assert!(parse_shortcut("Ctrl+Shift").is_err());
        // Keys that don't type may stand alone (the owner uses Home and Page Up).
        assert_eq!(parse_shortcut("Home").unwrap(), (MOD_NOREPEAT, 0x24));
        assert_eq!(parse_shortcut("Page Up").unwrap(), (MOD_NOREPEAT, 0x21));
        assert_eq!(parse_shortcut("pgup").unwrap(), parse_shortcut("PageUp").unwrap());
        assert_eq!(parse_shortcut("Print Screen").unwrap().1, 0x2C);
        assert_eq!(parse_shortcut("F8").unwrap().1, 0x77);
        assert_eq!(parse_shortcut("Ctrl+Shift+F24").unwrap(), (MOD_NOREPEAT | MOD_CONTROL | MOD_SHIFT, 0x87));
        assert!(parse_shortcut("F25").is_err());
        assert!(parse_shortcut("Home+End").is_err());
        assert!(parse_shortcut("Space").is_err());
    }
}

#[cfg(test)]
mod conflict_tests {
    use super::conflict_message;

    #[test]
    fn conflicts_name_each_refused_shortcut() {
        assert_eq!(conflict_message(&[], false), None);
        assert_eq!(
            conflict_message(&[("Screen snip", "Ctrl+Shift+S")], true).unwrap(),
            "Ctrl+Shift+S (Screen snip) is already used by another app. Your previous shortcuts were kept. Choose a different combination in Settings > Shortcuts."
        );
        let both = conflict_message(&[("Screen snip", "Ctrl+Shift+S"), ("History", "Ctrl+Shift+V"), ("Quick monitor capture", "Ctrl+Alt+S")], false).unwrap();
        assert!(both.starts_with("Ctrl+Shift+S (Screen snip), Ctrl+Shift+V (History) and Ctrl+Alt+S (Quick monitor capture) are already used"), "{both}");
        assert!(both.ends_with("or use the tray menu."));
    }
}
