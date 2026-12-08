//! Destination/clipboard guards around one paste dispatch. Never retries input or elevates.
//!
//! Which keys paste depends on the destination (ADR 0025): ordinary apps take Ctrl+V,
//! terminals take Ctrl+Shift+V or Shift+Insert for text and Alt+V for images (what Claude
//! Code expects), and a per-app override in Settings wins over both.
use serde::{Deserialize, Serialize};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED, HANDLE, HWND},
    Security::{GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel, TOKEN_MANDATORY_LABEL, TOKEN_QUERY},
    System::{
        DataExchange::GetClipboardSequenceNumber,
        Threading::{AttachThreadInput, GetCurrentProcess, GetCurrentProcessId, GetCurrentThreadId, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION},
    },
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

/// The kind of window a paste goes to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    App,
    /// Windows Terminal (PowerShell, cmd, WSL tabs).
    WindowsTerminal,
    /// The classic console host (conhost), where PowerShell's line editor reads Ctrl+V.
    Console,
    /// Git Bash and other mintty windows.
    Mintty,
    /// Other terminal apps (Alacritty, WezTerm, Tabby and similar).
    Terminal,
}

impl Target {
    pub fn is_terminal(self) -> bool {
        self != Target::App
    }
}

/// Classifies a window from its class name and executable name (any case, with ".exe").
pub fn target_kind(class: &str, process: &str) -> Target {
    let process = crate::privacy::app_key(process);
    match class {
        "CASCADIA_HOSTING_WINDOW_CLASS" => Target::WindowsTerminal,
        "ConsoleWindowClass" => Target::Console,
        "mintty" => Target::Mintty,
        _ => match process.as_str() {
            "windowsterminal" | "windowsterminalpreview" => Target::WindowsTerminal,
            "mintty" => Target::Mintty,
            "alacritty" | "wezterm-gui" | "tabby" | "hyper" | "warp" | "kitty" | "fluent-terminal" | "terminus" => Target::Terminal,
            _ => Target::App,
        },
    }
}

/// A key chord that pastes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Keys {
    CtrlV,
    CtrlShiftV,
    ShiftInsert,
    AltV,
}

impl Keys {
    pub fn label(self) -> &'static str {
        match self {
            Keys::CtrlV => "Ctrl+V",
            Keys::CtrlShiftV => "Ctrl+Shift+V",
            Keys::ShiftInsert => "Shift+Insert",
            Keys::AltV => "Alt+V",
        }
    }
    fn chord(self) -> (&'static [u16], u16) {
        match self {
            Keys::CtrlV => (&[VK_CONTROL], 0x56),
            Keys::CtrlShiftV => (&[VK_CONTROL, VK_SHIFT], 0x56),
            Keys::ShiftInsert => (&[VK_SHIFT], VK_INSERT),
            Keys::AltV => (&[VK_MENU], 0x56),
        }
    }
}

/// What the clip is, as far as pasting is concerned.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Content {
    Text,
    Image,
    /// A PDF or other file.
    File,
}

/// How images reach a terminal: Alt+V (Claude Code attaches the clipboard image) or the
/// image file's path typed as text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TerminalImages {
    #[default]
    AltV,
    Path,
}

/// Keys chosen for one app in Settings.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasteOverride {
    pub app: String,
    pub text: Keys,
    pub image: Keys,
}

/// What to put on the clipboard and which keys to press.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Plan {
    /// Copy the clip as it is and press these keys.
    Clip(Keys),
    /// Copy the stored file's path as text and press these keys.
    Path(Keys),
}

impl Plan {
    pub fn keys(self) -> Keys {
        match self {
            Plan::Clip(keys) | Plan::Path(keys) => keys,
        }
    }
}

fn text_keys(target: Target) -> Keys {
    match target {
        Target::App => Keys::CtrlV,
        // PowerShell's line editor and conhost both paste on Shift+Insert.
        Target::Console | Target::Mintty => Keys::ShiftInsert,
        Target::WindowsTerminal | Target::Terminal => Keys::CtrlShiftV,
    }
}

/// Never paste with one of SnipyNest's own global shortcuts. Windows hands a registered hotkey
/// to its owner even when the keys are synthesized, so with History on Ctrl+Shift+V (the
/// default) a paste into Windows Terminal opened History and the terminal got nothing.
/// Terminals also paste on Shift+Insert, so that is used instead.
pub fn avoid_shortcuts(plan: Plan, shortcuts: &[&str]) -> Plan {
    let taken = |keys: Keys| shortcuts.iter().any(|shortcut| same_chord(keys.label(), shortcut));
    if !taken(plan.keys()) || plan.keys() == Keys::AltV {
        return plan;
    }
    let Some(keys) = [Keys::ShiftInsert, Keys::CtrlShiftV, Keys::CtrlV].into_iter().find(|keys| !taken(*keys)) else {
        return plan;
    };
    match plan {
        Plan::Clip(_) => Plan::Clip(keys),
        Plan::Path(_) => Plan::Path(keys),
    }
}
fn same_chord(a: &str, b: &str) -> bool {
    use crate::clipboard::listener::parse_shortcut;
    match (parse_shortcut(a), parse_shortcut(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => a.replace(' ', "").eq_ignore_ascii_case(&b.replace(' ', "")),
    }
}

pub fn plan(target: Target, app: Option<&str>, content: Content, images: TerminalImages, overrides: &[PasteOverride]) -> Plan {
    let chosen = app.and_then(|app| {
        let app = crate::privacy::app_key(app);
        overrides.iter().find(|entry| crate::privacy::app_key(&entry.app) == app)
    });
    if let Some(entry) = chosen {
        return match content {
            Content::Text => Plan::Clip(entry.text),
            Content::Image | Content::File => Plan::Clip(entry.image),
        };
    }
    match (content, target.is_terminal()) {
        (Content::Text, _) => Plan::Clip(text_keys(target)),
        (_, false) => Plan::Clip(Keys::CtrlV),
        // A terminal cannot take a file from the clipboard; type its path instead.
        (Content::File, true) => Plan::Path(text_keys(target)),
        (Content::Image, true) => match images {
            TerminalImages::AltV => Plan::Clip(Keys::AltV),
            TerminalImages::Path => Plan::Path(text_keys(target)),
        },
    }
}

/// Checks a list of overrides from Settings.
pub fn validate_overrides(overrides: &[PasteOverride]) -> Result<(), String> {
    if overrides.len() > 50 {
        return Err("Paste keys: keep the list to 50 apps or fewer.".into());
    }
    if overrides.iter().any(|entry| entry.app.trim().is_empty() || entry.app.chars().count() > 100) {
        return Err("Paste keys: give each app a name of 100 characters or fewer.".into());
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Destination {
    pub hwnd: usize,
    pub process: u32,
    pub thread: u32,
    pub target: Target,
}

impl Destination {
    pub fn current() -> Option<Self> {
        unsafe {
            let hwnd = GetForegroundWindow();
            let mut process = 0;
            let thread = GetWindowThreadProcessId(hwnd, &mut process);
            if hwnd.is_null() || process == 0 || process == GetCurrentProcessId() {
                return None;
            }
            let target = target_kind(&class_name(hwnd), process_name(process).as_deref().unwrap_or(""));
            Some(Self { hwnd: hwnd as usize, process, thread, target })
        }
    }
    pub fn exists(self) -> bool {
        unsafe {
            let mut process = 0;
            let thread = GetWindowThreadProcessId(self.hwnd as HWND, &mut process);
            IsWindow(self.hwnd as HWND) != 0 && process == self.process && thread == self.thread
        }
    }
    /// The destination's executable name, for per-app paste keys.
    pub fn app(self) -> Option<String> {
        process_name(self.process)
    }
}

fn class_name(hwnd: HWND) -> String {
    let mut buffer = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
    String::from_utf16_lossy(&buffer[..len.max(0) as usize])
}

fn process_name(process: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process);
        if handle.is_null() {
            return None;
        }
        let mut buffer = [0u16; 1024];
        let mut size = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut size) != 0;
        CloseHandle(handle);
        if !ok {
            return None;
        }
        let path = String::from_utf16_lossy(&buffer[..size as usize]);
        std::path::Path::new(&path).file_name().map(|name| name.to_string_lossy().into_owned())
    }
}

/// The mandatory integrity level of a process token (for example 0x2000 medium, 0x3000 high).
unsafe fn integrity(process: HANDLE) -> Result<u32, u32> {
    let mut token = std::ptr::null_mut();
    if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 {
        return Err(GetLastError());
    }
    let mut buffer = [0u64; 16]; // aligned room for TOKEN_MANDATORY_LABEL and its SID
    let mut needed = 0;
    let ok = GetTokenInformation(token, TokenIntegrityLevel, buffer.as_mut_ptr().cast(), std::mem::size_of_val(&buffer) as u32, &mut needed) != 0;
    CloseHandle(token);
    if !ok {
        return Err(GetLastError());
    }
    let label = &*(buffer.as_ptr() as *const TOKEN_MANDATORY_LABEL);
    let sid = label.Label.Sid;
    let count = *GetSidSubAuthorityCount(sid);
    if count == 0 {
        return Err(0);
    }
    Ok(*GetSidSubAuthority(sid, u32::from(count) - 1))
}

/// Whether Windows will drop SnipyNest's keys for this process (UIPI): it runs at a higher
/// integrity level, typically "as administrator". A token we may not even read is treated
/// as higher, because that is what an elevated process looks like from a normal one.
pub fn runs_above_us(process: u32) -> bool {
    unsafe {
        let Ok(ours) = integrity(GetCurrentProcess()) else { return false };
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process);
        if handle.is_null() {
            return GetLastError() == ERROR_ACCESS_DENIED;
        }
        let theirs = integrity(handle);
        CloseHandle(handle);
        match theirs {
            Ok(level) => level > ours,
            Err(code) => code == ERROR_ACCESS_DENIED,
        }
    }
}

pub const ELEVATED: &str = "This app runs as administrator, so Windows blocks SnipyNest from pasting into it. The Clip is copied; press Ctrl+V.";

pub trait Adapter {
    fn destination_exists(&self) -> bool;
    /// Brings the destination to the front and waits briefly until Windows agrees.
    fn bring_to_front(&mut self) -> bool;
    fn sequence(&self) -> u32;
    fn modifiers_released(&self) -> bool;
    fn elevated(&self) -> bool;
    fn dispatch(&mut self, keys: Keys) -> bool;
}

/// Final gate is used by the real Windows adapter and deterministic race tests.
pub fn dispatch_once(adapter: &mut impl Adapter, sequence: u32, keys: Keys) -> Result<(), &'static str> {
    if !adapter.destination_exists() { return Err("The original app closed. The Clip is copied; paste it manually."); }
    if adapter.elevated() { return Err(ELEVATED); }
    if !adapter.bring_to_front() { return Err("Windows did not return focus to the original app. The Clip is copied; paste it manually."); }
    if !adapter.modifiers_released() { return Err("Release the shortcut keys, then paste the copied Clip manually."); }
    if sequence == 0 || adapter.sequence() != sequence { return Err("The clipboard changed. Automatic paste was cancelled."); }
    if !adapter.dispatch(keys) { return Err("Windows blocked paste input. The Clip is copied; paste it manually."); }
    Ok(())
}

pub fn keys_released() -> bool {
    [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_RETURN, VK_LBUTTON, 0x56]
        .iter().all(|key| unsafe { GetAsyncKeyState(i32::from(*key)) } >= 0)
}

/// How long to wait for the destination to become the foreground window.
const FOCUS_WAIT: std::time::Duration = std::time::Duration::from_millis(150);

pub struct WindowsAdapter(pub Destination);

impl WindowsAdapter {
    fn focused(&self) -> bool {
        unsafe { GetForegroundWindow() as usize == self.0.hwnd }
    }
    fn wait_for_focus(&self, until: std::time::Instant) -> bool {
        while std::time::Instant::now() < until {
            if self.focused() {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        self.focused()
    }
}

impl Adapter for WindowsAdapter {
    fn destination_exists(&self) -> bool { self.0.exists() }
    fn bring_to_front(&mut self) -> bool {
        let hwnd = self.0.hwnd as HWND;
        unsafe {
            SetForegroundWindow(hwnd);
            if self.wait_for_focus(std::time::Instant::now() + FOCUS_WAIT / 2) {
                return true;
            }
            // One retry with our input queue joined to the destination's, which Windows
            // accepts when a plain request is refused. Detached again at once.
            let ours = GetCurrentThreadId();
            let attached = ours != self.0.thread && AttachThreadInput(ours, self.0.thread, 1) != 0;
            SetForegroundWindow(hwnd);
            BringWindowToTop(hwnd);
            if attached {
                AttachThreadInput(ours, self.0.thread, 0);
            }
        }
        self.wait_for_focus(std::time::Instant::now() + FOCUS_WAIT / 2)
    }
    fn sequence(&self) -> u32 { unsafe { GetClipboardSequenceNumber() } }
    fn modifiers_released(&self) -> bool { keys_released() }
    fn elevated(&self) -> bool { runs_above_us(self.0.process) }
    fn dispatch(&mut self, keys: Keys) -> bool {
        let (modifiers, key) = keys.chord();
        let input = |key: u16, flags| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: key, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
        // Insert is an extended key; without the flag some apps read it as numpad 0.
        let key_flags = if key == VK_INSERT { KEYEVENTF_EXTENDEDKEY } else { 0 };
        let mut sequence: Vec<INPUT> = modifiers.iter().map(|modifier| input(*modifier, 0)).collect();
        sequence.push(input(key, key_flags));
        sequence.push(input(key, key_flags | KEYEVENTF_KEYUP));
        sequence.extend(modifiers.iter().rev().map(|modifier| input(*modifier, KEYEVENTF_KEYUP)));
        unsafe {
            let count = SendInput(sequence.len() as u32, sequence.as_ptr(), std::mem::size_of::<INPUT>() as i32);
            if count != sequence.len() as u32 && count > 0 {
                // Release only injected keys after a partial dispatch. Never resend paste.
                let releases: Vec<INPUT> = sequence.iter().skip(modifiers.len() + 1).copied().collect();
                SendInput(releases.len() as u32, releases.as_ptr(), std::mem::size_of::<INPUT>() as i32);
            }
            count == sequence.len() as u32
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fake { exists: bool, focused: bool, sequence: u32, released: bool, elevated: bool, sent: Vec<Keys> }
    impl Adapter for Fake {
        fn destination_exists(&self) -> bool { self.exists }
        fn bring_to_front(&mut self) -> bool { self.focused }
        fn sequence(&self) -> u32 { self.sequence }
        fn modifiers_released(&self) -> bool { self.released }
        fn elevated(&self) -> bool { self.elevated }
        fn dispatch(&mut self, keys: Keys) -> bool { self.sent.push(keys); true }
    }
    fn ready() -> Fake { Fake { exists: true, focused: true, sequence: 7, released: true, elevated: false, sent: Vec::new() } }

    #[test]
    fn a_changed_clipboard_focus_held_modifier_or_elevated_app_never_receives_input() {
        for failure in 0..5 {
            let mut os = ready();
            match failure {
                0 => os.exists = false,
                1 => os.focused = false,
                2 => os.sequence = 8,
                3 => os.released = false,
                _ => os.elevated = true,
            }
            assert!(dispatch_once(&mut os, 7, Keys::CtrlV).is_err());
            assert!(os.sent.is_empty());
        }
        let mut os = ready();
        os.elevated = true;
        assert_eq!(dispatch_once(&mut os, 7, Keys::CtrlV), Err(ELEVATED));
        let mut os = ready();
        assert!(dispatch_once(&mut os, 7, Keys::AltV).is_ok());
        assert_eq!(os.sent, vec![Keys::AltV]);
    }

    #[test]
    fn a_paste_never_uses_one_of_our_own_shortcuts() {
        let ours = ["Ctrl+Shift+S", "Ctrl+Shift+V", "Ctrl+Alt+S", "Ctrl+Alt+V"];
        // Windows Terminal text would be Ctrl+Shift+V: History's default shortcut.
        assert_eq!(avoid_shortcuts(Plan::Clip(Keys::CtrlShiftV), &ours), Plan::Clip(Keys::ShiftInsert));
        assert_eq!(avoid_shortcuts(Plan::Path(Keys::CtrlShiftV), &ours), Plan::Path(Keys::ShiftInsert));
        // Nothing taken: unchanged.
        assert_eq!(avoid_shortcuts(Plan::Clip(Keys::CtrlShiftV), &["Ctrl+Shift+H"]), Plan::Clip(Keys::CtrlShiftV));
        assert_eq!(avoid_shortcuts(Plan::Clip(Keys::CtrlV), &ours), Plan::Clip(Keys::CtrlV));
        // Spelling and case do not matter.
        assert_eq!(avoid_shortcuts(Plan::Clip(Keys::CtrlShiftV), &["shift + ctrl + v"]), Plan::Clip(Keys::ShiftInsert));
        // Alt+V attaches an image in Claude Code; there is no other key for that.
        assert_eq!(avoid_shortcuts(Plan::Clip(Keys::AltV), &["Alt+V"]), Plan::Clip(Keys::AltV));
    }
    #[test]
    fn windows_are_classified_by_class_then_executable() {
        assert_eq!(target_kind("CASCADIA_HOSTING_WINDOW_CLASS", "WindowsTerminal.exe"), Target::WindowsTerminal);
        assert_eq!(target_kind("ConsoleWindowClass", "powershell.exe"), Target::Console);
        assert_eq!(target_kind("mintty", "mintty.exe"), Target::Mintty);
        assert_eq!(target_kind("SomeHost", "WindowsTerminalPreview.exe"), Target::WindowsTerminal);
        assert_eq!(target_kind("Window Class", "WezTerm-GUI.exe"), Target::Terminal);
        assert_eq!(target_kind("Chrome_WidgetWin_1", "Code.exe"), Target::App);
        assert_eq!(target_kind("Notepad", "notepad.exe"), Target::App);
    }

    #[test]
    fn keys_follow_the_destination_and_the_clip() {
        use Content::*;
        let none: &[PasteOverride] = &[];
        let alt = TerminalImages::AltV;
        let table = [
            (Target::App, Text, Plan::Clip(Keys::CtrlV)),
            (Target::App, Image, Plan::Clip(Keys::CtrlV)),
            (Target::App, File, Plan::Clip(Keys::CtrlV)),
            (Target::WindowsTerminal, Text, Plan::Clip(Keys::CtrlShiftV)),
            (Target::WindowsTerminal, Image, Plan::Clip(Keys::AltV)),
            (Target::WindowsTerminal, File, Plan::Path(Keys::CtrlShiftV)),
            (Target::Console, Text, Plan::Clip(Keys::ShiftInsert)),
            (Target::Console, Image, Plan::Clip(Keys::AltV)),
            (Target::Mintty, Text, Plan::Clip(Keys::ShiftInsert)),
            (Target::Terminal, Text, Plan::Clip(Keys::CtrlShiftV)),
        ];
        for (target, content, expected) in table {
            assert_eq!(plan(target, None, content, alt, none), expected, "{target:?} {content:?}");
        }
        assert_eq!(plan(Target::Console, None, Image, TerminalImages::Path, none), Plan::Path(Keys::ShiftInsert));
    }

    #[test]
    fn an_app_override_wins_for_that_app_only() {
        let overrides = [PasteOverride { app: "Code".into(), text: Keys::CtrlV, image: Keys::AltV }];
        assert_eq!(plan(Target::App, Some("code.EXE"), Content::Image, TerminalImages::AltV, &overrides), Plan::Clip(Keys::AltV));
        assert_eq!(plan(Target::App, Some("code.exe"), Content::Text, TerminalImages::AltV, &overrides), Plan::Clip(Keys::CtrlV));
        assert_eq!(plan(Target::App, Some("notepad.exe"), Content::Image, TerminalImages::AltV, &overrides), Plan::Clip(Keys::CtrlV));
        assert!(validate_overrides(&overrides).is_ok());
        assert!(validate_overrides(&[PasteOverride { app: " ".into(), text: Keys::CtrlV, image: Keys::CtrlV }]).is_err());
    }

    #[test]
    fn settings_store_keys_in_plain_words() {
        assert_eq!(serde_json::to_string(&Keys::CtrlShiftV).unwrap(), "\"ctrl-shift-v\"");
        assert_eq!(serde_json::from_str::<TerminalImages>("\"path\"").unwrap(), TerminalImages::Path);
    }

    #[test]
    fn this_process_is_not_above_itself() {
        assert!(!runs_above_us(std::process::id()));
    }
}
