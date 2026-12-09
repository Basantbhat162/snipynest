//! Clicks and keys for the video (ADR 0037): which presses to show, for how long, and the
//! low-level hooks that report them. Only shortcuts (with Ctrl, Alt or Windows) and special
//! keys are ever shown; plain typing never is, so a password typed during a recording does
//! not appear in it. Nothing here is stored or logged: the state holds the last few presses
//! and the label being shown.
use parking_lot::Mutex;
use std::cell::RefCell;
use std::sync::Arc;

/// How long a ring stays after the button is released, fading out.
pub const CLICK_MS: i64 = 400;
/// How long a key label stays after the last press; it fades out over the last `FADE_MS`.
pub const KEY_MS: i64 = 1200;
pub const FADE_MS: i64 = 200;
/// A press with no release (the release went to a window above the hook) is dropped after this.
const STUCK_MS: i64 = 5000;
const MAX_CLICKS: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Button {
    Left,
    Right,
    Middle,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Modifiers {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub win: bool,
    /// The right Alt key, which many keyboard layouts use (as AltGr) to type characters.
    pub alt_gr: bool,
}

fn key_name(vk: u32) -> Option<String> {
    Some(match vk {
        0x41..=0x5A | 0x30..=0x39 => char::from_u32(vk)?.to_string(),
        0x60..=0x69 => format!("Num {}", vk - 0x60),
        0x0D => "Enter".into(),
        0x09 => "Tab".into(),
        0x1B => "Esc".into(),
        0x20 => "Space".into(),
        0x08 => "Backspace".into(),
        0x2E => "Delete".into(),
        0x2D => "Insert".into(),
        0x24 => "Home".into(),
        0x23 => "End".into(),
        0x21 => "Page Up".into(),
        0x22 => "Page Down".into(),
        0x25 => "←".into(),
        0x26 => "↑".into(),
        0x27 => "→".into(),
        0x28 => "↓".into(),
        0x2C => "Print Screen".into(),
        0x70..=0x87 => format!("F{}", vk - 0x6F),
        0xBA => ";".into(),
        0xBB => "=".into(),
        0xBC => ",".into(),
        0xBD => "-".into(),
        0xBE => ".".into(),
        0xBF => "/".into(),
        0xC0 => "`".into(),
        0xDB => "[".into(),
        0xDC => "\\".into(),
        0xDD => "]".into(),
        0xDE => "'".into(),
        0x6A => "Num *".into(),
        0x6B => "Num +".into(),
        0x6D => "Num -".into(),
        0x6E => "Num .".into(),
        0x6F => "Num /".into(),
        _ => return None,
    })
}

/// Keys that type a character (letters, digits, punctuation, the number pad).
fn types_text(vk: u32) -> bool {
    matches!(vk, 0x20 | 0x30..=0x39 | 0x41..=0x5A | 0x60..=0x6F | 0xBA..=0xC0 | 0xDB..=0xDE)
}

/// Keys worth showing on their own (or with Shift): they move, confirm or cancel, never type.
fn special(vk: u32) -> bool {
    matches!(vk, 0x0D | 0x09 | 0x1B | 0x21..=0x28 | 0x70..=0x87)
}

fn is_modifier(vk: u32) -> bool {
    matches!(vk, 0x10 | 0x11 | 0x12 | 0x5B | 0x5C | 0xA0..=0xA5)
}

/// The label for a key pressed with `modifiers`, or None when it must not be shown.
pub fn key_label(vk: u32, modifiers: Modifiers) -> Option<String> {
    if is_modifier(vk) {
        return None;
    }
    // AltGr (and Alt with the number pad, for Alt codes) types characters.
    if modifiers.alt_gr && types_text(vk) {
        return None;
    }
    if modifiers.alt && !modifiers.ctrl && !modifiers.win && (0x60..=0x69).contains(&vk) {
        return None;
    }
    let shortcut = modifiers.ctrl || modifiers.alt || modifiers.win;
    if !shortcut && !special(vk) {
        return None;
    }
    let name = key_name(vk)?;
    let mut parts: Vec<&str> = Vec::new();
    if modifiers.win {
        parts.push("Win");
    }
    if modifiers.ctrl {
        parts.push("Ctrl");
    }
    if modifiers.alt {
        parts.push("Alt");
    }
    if modifiers.shift {
        parts.push("Shift");
    }
    parts.push(&name);
    Some(parts.join(" + "))
}

#[derive(Clone, Debug)]
struct Click {
    x: i32,
    y: i32,
    button: Button,
    down: i64,
    up: Option<i64>,
}

#[derive(Clone, Debug)]
struct Label {
    text: String,
    count: u32,
    at: i64,
}

/// A ring to draw: where (desktop pixels), its colour, how opaque (0 to 1) and how far it
/// has grown (0 to 1).
#[derive(Clone, Debug, PartialEq)]
pub struct Ring {
    pub x: i32,
    pub y: i32,
    pub button: Button,
    pub alpha: f32,
    pub grow: f32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Shapes {
    pub rings: Vec<Ring>,
    /// The key label and how opaque it is.
    pub label: Option<(String, f32)>,
}

impl Shapes {
    pub fn is_empty(&self) -> bool {
        self.rings.is_empty() && self.label.is_none()
    }
}

/// The last few presses. Times are milliseconds on one clock.
#[derive(Default)]
pub struct InputState {
    clicks: Vec<Click>,
    label: Option<Label>,
    held: [bool; 8],
    /// The key held down now, so its auto-repeat is not counted as more presses.
    down: Option<u32>,
}

impl InputState {
    fn modifiers(&self) -> Modifiers {
        let h = &self.held;
        Modifiers { shift: h[0] || h[1], ctrl: h[2] || h[3], alt: h[4] || h[5], win: h[6] || h[7], alt_gr: h[5] }
    }

    pub fn mouse(&mut self, button: Button, down: bool, x: i32, y: i32, at: i64) {
        if down {
            if self.clicks.len() >= MAX_CLICKS {
                self.clicks.remove(0);
            }
            self.clicks.push(Click { x, y, button, down: at, up: None });
        } else if let Some(click) = self.clicks.iter_mut().rev().find(|click| click.button == button && click.up.is_none()) {
            click.up = Some(at);
        }
    }

    pub fn key(&mut self, vk: u32, down: bool, injected: bool, at: i64) {
        // SnipyNest's own paste keys and other programs' synthetic keys are not the person's.
        if injected {
            return;
        }
        let slot = match vk {
            0xA0 | 0x10 => Some(0),
            0xA1 => Some(1),
            0xA2 | 0x11 => Some(2),
            0xA3 => Some(3),
            0xA4 | 0x12 => Some(4),
            0xA5 => Some(5),
            0x5B => Some(6),
            0x5C => Some(7),
            _ => None,
        };
        if let Some(slot) = slot {
            self.held[slot] = down;
            return;
        }
        if !down {
            if self.down == Some(vk) {
                self.down = None;
            }
            return;
        }
        if self.down == Some(vk) {
            return;
        }
        self.down = Some(vk);
        let Some(text) = key_label(vk, self.modifiers()) else { return };
        match &mut self.label {
            Some(label) if label.text == text && at - label.at < KEY_MS => {
                label.count += 1;
                label.at = at;
            }
            _ => self.label = Some(Label { text, count: 1, at }),
        }
    }

    /// What to draw at `at`. `animate` is false when Windows animations are off: rings then
    /// appear at full size and only fade.
    pub fn shapes(&mut self, at: i64, animate: bool) -> Shapes {
        self.clicks.retain(|click| match click.up {
            Some(up) => at - up < CLICK_MS,
            None => at - click.down < STUCK_MS,
        });
        if self.label.as_ref().is_some_and(|label| at - label.at >= KEY_MS) {
            self.label = None;
        }
        let rings = self
            .clicks
            .iter()
            .map(|click| {
                let alpha = match click.up {
                    Some(up) => 1.0 - ((at - up) as f32 / CLICK_MS as f32).clamp(0.0, 1.0),
                    None => 1.0,
                };
                let grow = if animate { ((at - click.down) as f32 / CLICK_MS as f32).clamp(0.0, 1.0) } else { 1.0 };
                Ring { x: click.x, y: click.y, button: click.button, alpha, grow }
            })
            .collect();
        let label = self.label.as_ref().map(|label| {
            let age = at - label.at;
            let alpha = if age <= KEY_MS - FADE_MS { 1.0 } else { 1.0 - ((age - (KEY_MS - FADE_MS)) as f32 / FADE_MS as f32).clamp(0.0, 1.0) };
            let text = if label.count > 1 { format!("{} ×{}", label.text, label.count) } else { label.text.clone() };
            (text, alpha)
        });
        Shapes { rings, label }
    }
}

/// The newest hooks' state, so live tests can add presses without touching the real mouse.
#[cfg(test)]
pub static ACTIVE: Mutex<Option<Arc<Mutex<InputState>>>> = parking_lot::const_mutex(None);

thread_local! {
    static TARGET: RefCell<Option<Arc<Mutex<InputState>>>> = const { RefCell::new(None) };
}

fn now_ms() -> i64 {
    super::recorder::now() / 10_000
}

mod hooks {
    use super::*;
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    pub unsafe extern "system" fn mouse(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            let event = &*(lparam as *const MSLLHOOKSTRUCT);
            let press = match wparam as u32 {
                WM_LBUTTONDOWN => Some((Button::Left, true)),
                WM_LBUTTONUP => Some((Button::Left, false)),
                WM_RBUTTONDOWN => Some((Button::Right, true)),
                WM_RBUTTONUP => Some((Button::Right, false)),
                WM_MBUTTONDOWN => Some((Button::Middle, true)),
                WM_MBUTTONUP => Some((Button::Middle, false)),
                _ => None,
            };
            if let Some((button, down)) = press {
                TARGET.with(|target| {
                    if let Some(state) = target.borrow().as_ref() {
                        state.lock().mouse(button, down, event.pt.x, event.pt.y, now_ms());
                    }
                });
            }
        }
        CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
    }

    pub unsafe extern "system" fn keyboard(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            let event = &*(lparam as *const KBDLLHOOKSTRUCT);
            let down = matches!(wparam as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            let injected = event.flags & LLKHF_INJECTED != 0;
            TARGET.with(|target| {
                if let Some(state) = target.borrow().as_ref() {
                    state.lock().key(event.vkCode, down, injected, now_ms());
                }
            });
        }
        CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
    }
}

/// The mouse and keyboard hooks, on their own thread, for as long as this lives. Each event
/// only updates `InputState`, so the hooks return at once.
pub struct Hooks {
    pub state: Arc<Mutex<InputState>>,
    thread: u32,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl Hooks {
    pub fn start() -> Option<Self> {
        use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
        use windows_sys::Win32::System::Threading::GetCurrentThreadId;
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        let state = Arc::new(Mutex::new(InputState::default()));
        let shared = state.clone();
        let (ready, started) = std::sync::mpsc::channel();
        let handle = std::thread::Builder::new()
            .name("snipynest-recording-input".into())
            .spawn(move || unsafe {
                let mut msg: MSG = std::mem::zeroed();
                PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
                TARGET.with(|target| *target.borrow_mut() = Some(shared));
                let module = GetModuleHandleW(std::ptr::null());
                let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(hooks::mouse), module, 0);
                let keyboard = SetWindowsHookExW(WH_KEYBOARD_LL, Some(hooks::keyboard), module, 0);
                let ok = !mouse.is_null() && !keyboard.is_null();
                let _ = ready.send(if ok { Some(GetCurrentThreadId()) } else { None });
                if ok {
                    while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                        DispatchMessageW(&msg);
                    }
                }
                if !mouse.is_null() {
                    UnhookWindowsHookEx(mouse);
                }
                if !keyboard.is_null() {
                    UnhookWindowsHookEx(keyboard);
                }
                TARGET.with(|target| *target.borrow_mut() = None);
            })
            .ok()?;
        match started.recv() {
            Ok(Some(thread)) => {
                #[cfg(test)]
                {
                    *ACTIVE.lock() = Some(state.clone());
                }
                Some(Self { state, thread, handle: Some(handle) })
            }
            _ => {
                let _ = handle.join();
                None
            }
        }
    }
}

impl Drop for Hooks {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW(self.thread, windows_sys::Win32::UI::WindowsAndMessaging::WM_QUIT, 0, 0) };
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// Whether Windows animations are on (Settings › Accessibility › Visual effects).
pub fn animations_on() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION};
    let mut on: i32 = 1;
    unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &mut on as *mut i32 as *mut _, 0) };
    on != 0
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONE: Modifiers = Modifiers { ctrl: false, alt: false, shift: false, win: false, alt_gr: false };
    const CTRL: Modifiers = Modifiers { ctrl: true, ..NONE };

    #[test]
    fn typing_is_never_shown_and_shortcuts_are() {
        for vk in [0x41, 0x5A, 0x30, 0x39, 0x20, 0xBE, 0x60, 0x08, 0x2E] {
            assert_eq!(key_label(vk, NONE), None, "{vk:#x} alone types text");
            assert_eq!(key_label(vk, Modifiers { shift: true, ..NONE }), None, "{vk:#x} with Shift types text");
        }
        assert_eq!(key_label(0x43, CTRL).as_deref(), Some("Ctrl + C"));
        assert_eq!(key_label(0x53, Modifiers { win: true, shift: true, ..NONE }).as_deref(), Some("Win + Shift + S"));
        assert_eq!(key_label(0x09, Modifiers { alt: true, ..NONE }).as_deref(), Some("Alt + Tab"));
        assert_eq!(key_label(0xDC, CTRL).as_deref(), Some("Ctrl + \\"));
        assert_eq!(key_label(0x74, NONE).as_deref(), Some("F5"));
        assert_eq!(key_label(0x0D, NONE).as_deref(), Some("Enter"));
        assert_eq!(key_label(0x27, Modifiers { shift: true, ..NONE }).as_deref(), Some("Shift + →"));
        assert_eq!(key_label(0x11, CTRL), None, "a modifier alone is not a press");
    }

    #[test]
    fn characters_typed_with_altgr_or_alt_codes_stay_hidden() {
        let alt_gr = Modifiers { ctrl: true, alt: true, alt_gr: true, ..NONE };
        assert_eq!(key_label(0x51, alt_gr), None, "AltGr+Q types @ on a German keyboard");
        assert_eq!(key_label(0x0D, alt_gr).as_deref(), Some("Ctrl + Alt + Enter"), "AltGr with a key that types nothing is a shortcut");
        assert_eq!(key_label(0x61, Modifiers { alt: true, ..NONE }), None, "Alt+Num 1 is an Alt code");
        assert_eq!(key_label(0x31, Modifiers { alt: true, ..NONE }).as_deref(), Some("Alt + 1"));
    }

    #[test]
    fn a_shortcut_pressed_again_counts_and_a_held_key_does_not() {
        let mut state = InputState::default();
        state.key(0xA2, true, false, 0); // left Ctrl down
        state.key(0x5A, true, false, 10);
        state.key(0x5A, true, false, 40); // auto-repeat
        state.key(0x5A, false, false, 60);
        state.key(0x5A, true, false, 300);
        state.key(0x5A, false, false, 320);
        assert_eq!(state.shapes(400, true).label, Some(("Ctrl + Z ×2".into(), 1.0)));
        state.key(0xA2, false, false, 500);
        state.key(0x5A, true, false, 600); // plain Z after Ctrl was let go: typing
        assert_eq!(state.shapes(700, true).label.map(|l| l.0), Some("Ctrl + Z ×2".into()), "typing never replaces or adds a label");
        state.key(0x5A, false, false, 650);
        // SnipyNest's own Ctrl+V is synthetic and not shown.
        state.key(0xA2, true, true, 700);
        state.key(0x56, true, true, 710);
        assert_eq!(state.shapes(720, true).label.map(|l| l.0), Some("Ctrl + Z ×2".into()));
    }

    #[test]
    fn labels_fade_out_and_go() {
        let mut state = InputState::default();
        state.key(0x0D, true, false, 1000);
        assert_eq!(state.shapes(1000 + KEY_MS - FADE_MS, true).label.map(|l| l.1), Some(1.0));
        let (_, alpha) = state.shapes(1000 + KEY_MS - FADE_MS / 2, true).label.unwrap();
        assert!((alpha - 0.5).abs() < 0.01, "{alpha}");
        assert!(state.shapes(1000 + KEY_MS, true).label.is_none());
        assert!(state.shapes(1000 + KEY_MS + 10, true).is_empty());
    }

    #[test]
    fn a_ring_grows_while_held_and_fades_after_release() {
        let mut state = InputState::default();
        state.mouse(Button::Left, true, 50, 60, 0);
        let ring = &state.shapes(CLICK_MS / 2, true).rings[0];
        assert_eq!((ring.x, ring.y, ring.button, ring.alpha), (50, 60, Button::Left, 1.0));
        assert!((ring.grow - 0.5).abs() < 0.01);
        assert_eq!(state.shapes(CLICK_MS / 2, false).rings[0].grow, 1.0, "no growing when Windows animations are off");
        assert_eq!(state.shapes(3000, true).rings[0].alpha, 1.0, "held down: fully shown");
        state.mouse(Button::Left, false, 52, 60, 3000);
        assert!((state.shapes(3000 + CLICK_MS / 4, true).rings[0].alpha - 0.75).abs() < 0.01);
        assert!(state.shapes(3000 + CLICK_MS, true).rings.is_empty());
    }

    #[test]
    fn a_release_that_never_came_and_too_many_clicks_are_bounded() {
        let mut state = InputState::default();
        state.mouse(Button::Right, true, 0, 0, 0);
        assert!(state.shapes(STUCK_MS, true).rings.is_empty(), "a lost release does not leave a ring forever");
        for index in 0..20 {
            state.mouse(Button::Left, true, index, 0, 10_000 + index as i64);
        }
        let rings = state.shapes(10_030, true).rings;
        assert_eq!(rings.len(), MAX_CLICKS);
        assert_eq!(rings.last().unwrap().x, 19);
    }
}
