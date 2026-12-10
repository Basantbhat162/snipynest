use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    pub capture_paused: bool,
    pub trash_retention_days: u16,
    pub start_at_login: bool,
    pub snip_shortcut: String,
    pub history_shortcut: String,
    pub quick_capture_shortcut: String,
    pub quick_clipboard_shortcut: String,
    pub replace_win_v: bool,
    pub exclude_taskbar: bool,
    pub single_key_enabled: bool,
    /// No longer used: single keys stay on or off as the person left them. Kept so older
    /// settings still read.
    pub single_key_resume: bool,
    pub single_key_bindings: Vec<crate::keyboard::Binding>,
    pub pad_mode: String,
    pub pad_privacy: bool,
    pub hide_during_drag: bool,
    pub capture_sound: bool,
    pub sound_volume: u8,
    pub pad_hide_seconds: u16,
    pub pad_on_history_close: bool,
    /// Window titles can hold private details (a document or chat name), so they are
    /// stored only when the user turns this on. The app name is always stored.
    pub save_window_titles: bool,
    /// Apps whose copies are never stored, besides the built-in password managers.
    pub ignored_apps: Vec<String>,
    /// Copies from windows whose title holds one of these words are never stored.
    pub ignored_title_words: Vec<String>,
    /// Apps where text that looks like a password or key is stored anyway.
    pub secret_allowed_apps: Vec<String>,
    /// How images reach a terminal: Alt+V (Claude Code) or the image file's path.
    pub terminal_images: crate::paste::TerminalImages,
    /// Paste keys chosen for particular apps; they win over the automatic choice.
    pub paste_overrides: Vec<crate::paste::PasteOverride>,
    /// How the Library opens: "panel" (docked to a screen edge) or "window".
    pub library_layout: String,
    /// The edge the panel docks to: "right" or "left".
    pub panel_side: String,
    /// The panel stays open (and on top) while you work in other apps.
    pub panel_keep_open: bool,
    /// A kept-open panel reserves its strip of the screen, so other windows make room.
    pub panel_push_aside: bool,
    /// Panel width in logical pixels, 320 to 600.
    pub panel_width: u16,
    /// Global shortcut that starts a screen recording (and stops one); empty when unset.
    /// Unset by default: every common combination is taken by another app somewhere.
    pub record_shortcut: String,
    /// Recording frame rate: 30 or 60.
    pub record_fps: u32,
    /// Recording quality: "standard" or "high" (a higher bit rate).
    pub record_quality: String,
    /// Where recordings are saved; empty means `Videos\SnipyNest`.
    pub record_folder: String,
    /// A 3-2-1 countdown before recording starts.
    pub record_countdown: bool,
    /// The sound switches as they were last left on the recording bar.
    pub record_system_audio: bool,
    pub record_mic: bool,
    /// Clicks and keys drawn into recordings (shortcuts and special keys only, ADR 0037).
    pub record_input: bool,
    /// Open the video editor when a recording is saved, instead of the toast.
    pub record_open_editor: bool,
    /// Add videos the Companion saves to Downloads\SnipyNest to the Library (ADR 0039).
    pub record_watch_downloads: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            capture_paused: false,
            trash_retention_days: 30,
            start_at_login: false,
            snip_shortcut: "Ctrl+Shift+S".into(),
            history_shortcut: "Ctrl+Shift+V".into(),
            quick_capture_shortcut: "Ctrl+Alt+S".into(),
            quick_clipboard_shortcut: "Ctrl+Alt+V".into(),
            replace_win_v: false,
            exclude_taskbar: true,
            single_key_enabled: false,
            single_key_resume: false,
            single_key_bindings: Vec::new(),
            pad_mode: "arrival".into(),
            pad_privacy: false,
            hide_during_drag: false,
            capture_sound: true,
            sound_volume: 70,
            pad_hide_seconds: 8,
            pad_on_history_close: true,
            save_window_titles: false,
            ignored_apps: Vec::new(),
            ignored_title_words: Vec::new(),
            secret_allowed_apps: Vec::new(),
            terminal_images: crate::paste::TerminalImages::AltV,
            paste_overrides: Vec::new(),
            library_layout: "panel".into(),
            panel_side: "right".into(),
            panel_keep_open: false,
            panel_push_aside: false,
            panel_width: crate::window::panel::DEFAULT_WIDTH,
            record_shortcut: String::new(),
            record_fps: 30,
            record_quality: "standard".into(),
            record_folder: String::new(),
            record_countdown: true,
            record_system_audio: false,
            record_mic: false,
            record_input: false,
            record_open_editor: false,
            record_watch_downloads: true,
        }
    }
}
/// Stored settings after loading: what loaded, and the settings that could not be read and
/// were reset or tidied (empty when everything loaded as saved).
#[derive(Debug)]
pub struct Loaded {
    pub preferences: Preferences,
    pub repaired: Vec<String>,
}

/// A person-facing name for a stored setting, for the notice after a repair.
fn setting_name(key: &str) -> String {
    match key {
        "snipShortcut" => "Screen snip shortcut",
        "historyShortcut" => "Library shortcut",
        "quickCaptureShortcut" => "Quick monitor capture shortcut",
        "quickClipboardShortcut" => "Clipboard shortcut",
        "singleKeyBindings" | "singleKeyEnabled" => "Single keys",
        "pasteOverrides" => "Paste keys",
        "terminalImages" => "Terminal images",
        "ignoredApps" => "Ignored apps",
        "ignoredTitleWords" => "Ignored window words",
        "secretAllowedApps" => "Apps allowed to save secrets",
        "padMode" | "padHideSeconds" => "Capture toast",
        "trashRetentionDays" => "Keep deleted clips",
        "soundVolume" => "Sound volume",
        "libraryLayout" | "panelSide" | "panelWidth" => "Library layout",
        "recordShortcut" => "Record screen shortcut",
        "recordFps" | "recordQuality" | "recordFolder" => "Recording",
        other => other,
    }
    .to_string()
}

impl Preferences {
    /// Reads stored settings one by one onto the defaults. A setting that no longer reads (an
    /// old value, a removed option, one bad list entry) is reset or tidied on its own and
    /// named in `repaired`; it never costs the other settings.
    pub fn load_stored(json: &str) -> Loaded {
        use serde_json::Value;
        let mut repaired = Vec::new();
        let stored = match serde_json::from_str::<Value>(json) {
            Ok(Value::Object(map)) => map,
            _ => return Loaded { preferences: Self::default(), repaired: vec!["All settings".into()] },
        };
        let legacy = !stored.contains_key("quickClipboardShortcut");
        let Ok(Value::Object(mut merged)) = serde_json::to_value(Self::default()) else {
            return Loaded { preferences: Self::default(), repaired: vec!["All settings".into()] };
        };
        for (key, mut value) in stored {
            // Settings that no longer exist are dropped quietly.
            if !merged.contains_key(&key) {
                continue;
            }
            // Lists keep every entry that still reads.
            if let Value::Array(items) = &mut value {
                if key == "singleKeyBindings" {
                    // Browser actions were removed in 2.1: they go without a "couldn't be read" notice.
                    items.retain(|item| !item.get("action").and_then(Value::as_str).is_some_and(|action| crate::keyboard::REMOVED_ACTIONS.contains(&action)));
                }
                let before = items.len();
                match key.as_str() {
                    "singleKeyBindings" => items.retain(|item| serde_json::from_value::<crate::keyboard::Binding>(item.clone()).is_ok()),
                    "pasteOverrides" => items.retain(|item| serde_json::from_value::<crate::paste::PasteOverride>(item.clone()).is_ok()),
                    _ => {}
                }
                if items.len() != before {
                    repaired.push(setting_name(&key));
                }
            }
            let previous = merged.insert(key.clone(), value);
            if serde_json::from_value::<Self>(Value::Object(merged.clone())).is_err() {
                if let Some(previous) = previous {
                    merged.insert(key.clone(), previous);
                }
                repaired.push(setting_name(&key));
            }
        }
        let mut preferences: Self = serde_json::from_value(Value::Object(merged)).unwrap_or_default();
        if legacy {
            let occupied: Vec<_> = [&preferences.snip_shortcut, &preferences.history_shortcut, &preferences.quick_capture_shortcut]
                .into_iter().filter_map(|key| crate::clipboard::listener::parse_shortcut(key).ok()).collect();
            for candidate in ["Ctrl+Alt+V", "Alt+Shift+C", "Ctrl+Alt+H", "Alt+Shift+Q"] {
                if !occupied.contains(&crate::clipboard::listener::parse_shortcut(candidate).unwrap()) {
                    preferences.quick_clipboard_shortcut = candidate.into();
                    break;
                }
            }
        }
        preferences.repair(&mut repaired);
        if preferences.validate().is_err() {
            return Loaded { preferences: Self::default(), repaired: vec!["All settings".into()] };
        }
        repaired.dedup();
        Loaded { preferences, repaired }
    }

    /// Brings each setting back inside what `validate` accepts, keeping as much as possible.
    fn repair(&mut self, repaired: &mut Vec<String>) {
        let defaults = Self::default();
        let mut note = |name: &str| {
            let name = name.to_string();
            if !repaired.contains(&name) {
                repaired.push(name);
            }
        };
        if self.sound_volume > 100 {
            self.sound_volume = 100;
            note("Sound volume");
        }
        if ![0, 3, 5, 8, 15, 30].contains(&self.pad_hide_seconds) {
            self.pad_hide_seconds = defaults.pad_hide_seconds;
            note("Capture toast");
        }
        if !["arrival", "always", "off"].contains(&self.pad_mode.as_str()) {
            self.pad_mode = defaults.pad_mode.clone();
            note("Capture toast");
        }
        if !(1..=365).contains(&self.trash_retention_days) {
            self.trash_retention_days = self.trash_retention_days.clamp(1, 365);
            note("Keep deleted clips");
        }
        if !["panel", "window"].contains(&self.library_layout.as_str()) {
            self.library_layout = defaults.library_layout.clone();
            note("Library layout");
        }
        if !["right", "left"].contains(&self.panel_side.as_str()) {
            self.panel_side = defaults.panel_side.clone();
            note("Library layout");
        }
        let (min, max) = (crate::window::panel::MIN_WIDTH, crate::window::panel::MAX_WIDTH);
        if !(min..=max).contains(&self.panel_width) {
            self.panel_width = self.panel_width.clamp(min, max);
            note("Library layout");
        }
        if ![30, 60].contains(&self.record_fps) {
            self.record_fps = defaults.record_fps;
            note("Recording");
        }
        if !["standard", "high"].contains(&self.record_quality.as_str()) {
            self.record_quality = defaults.record_quality.clone();
            note("Recording");
        }
        if valid_record_folder(&self.record_folder).is_err() {
            self.record_folder.clear();
            note("Recording");
        }
        for (name, list) in [
            ("Ignored apps", &mut self.ignored_apps),
            ("Ignored window words", &mut self.ignored_title_words),
            ("Apps allowed to save secrets", &mut self.secret_allowed_apps),
        ] {
            if crate::privacy::validate_list(name, list).is_err() {
                list.retain(|entry| !entry.trim().is_empty() && entry.chars().count() <= 100);
                list.truncate(100);
                note(name);
            }
        }
        if crate::paste::validate_overrides(&self.paste_overrides).is_err() {
            self.paste_overrides.retain(|entry| !entry.app.trim().is_empty() && entry.app.chars().count() <= 100);
            self.paste_overrides.truncate(50);
            note("Paste keys");
        }
        // Global shortcuts: an unreadable or duplicate one goes back to its default, or the
        // first spare alternative.
        use crate::clipboard::listener::parse_shortcut;
        let mut taken: Vec<(u32, u32)> = Vec::new();
        let slots: [(&str, &mut String, &[&str]); 4] = [
            ("Screen snip shortcut", &mut self.snip_shortcut, &["Ctrl+Shift+S", "Ctrl+Alt+Shift+S"]),
            ("Library shortcut", &mut self.history_shortcut, &["Ctrl+Shift+V", "Ctrl+Alt+H"]),
            ("Quick monitor capture shortcut", &mut self.quick_capture_shortcut, &["Ctrl+Alt+S", "Ctrl+Alt+Shift+M"]),
            ("Clipboard shortcut", &mut self.quick_clipboard_shortcut, &["Ctrl+Alt+V", "Alt+Shift+C", "Ctrl+Alt+H", "Alt+Shift+Q"]),
        ];
        for (name, value, fallbacks) in slots {
            match parse_shortcut(value) {
                Ok(keys) if !taken.contains(&keys) => taken.push(keys),
                _ => {
                    if let Some((spelling, keys)) = fallbacks.iter().filter_map(|f| parse_shortcut(f).ok().map(|k| (*f, k))).find(|(_, k)| !taken.contains(k)) {
                        *value = spelling.to_string();
                        taken.push(keys);
                    }
                    note(name);
                }
            }
        }
        // The Record screen shortcut is optional: an unreadable or taken one is unset.
        if !self.record_shortcut.trim().is_empty() {
            match parse_shortcut(&self.record_shortcut) {
                Ok(keys) if !taken.contains(&keys) => taken.push(keys),
                _ => {
                    self.record_shortcut.clear();
                    note("Record screen shortcut");
                }
            }
        }
        // Single keys: keep each key once, never one a global shortcut already uses alone.
        let before = self.single_key_bindings.len();
        let mut seen = std::collections::HashSet::new();
        self.single_key_bindings.retain(|binding| match crate::keyboard::key_code(&binding.key) {
            Ok(code) => !taken.iter().any(|keys| bare(*keys) == Some(code)) && seen.insert(code),
            Err(_) => false,
        });
        self.single_key_bindings.truncate(6);
        if self.single_key_bindings.len() != before {
            note("Single keys");
        }
        if self.single_key_enabled && self.single_key_bindings.is_empty() {
            self.single_key_enabled = false;
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        crate::keyboard::validate(&self.single_key_bindings)?;
        if self.single_key_enabled && self.single_key_bindings.is_empty() {
            return Err("Assign a key before enabling single-key mode".into());
        }
        if self.sound_volume > 100 {
            return Err("Sound volume must be between 0 and 100".into());
        }
        if ![0, 3, 5, 8, 15, 30].contains(&self.pad_hide_seconds) {
            return Err("Choose a supported Pad hide delay".into());
        }
        crate::privacy::validate_list("Ignored apps", &self.ignored_apps)?;
        crate::privacy::validate_list("Ignored window words", &self.ignored_title_words)?;
        crate::privacy::validate_list("Apps allowed to save secrets", &self.secret_allowed_apps)?;
        crate::paste::validate_overrides(&self.paste_overrides)?;
        if !(1..=365).contains(&self.trash_retention_days) {
            return Err("Trash retention must be between 1 and 365 days".into());
        }
        if !["panel", "window"].contains(&self.library_layout.as_str()) {
            return Err("Choose how the Library opens: side panel or window".into());
        }
        if !["right", "left"].contains(&self.panel_side.as_str()) {
            return Err("The panel docks on the right or the left".into());
        }
        if !(crate::window::panel::MIN_WIDTH..=crate::window::panel::MAX_WIDTH).contains(&self.panel_width) {
            return Err("Panel width must be between 320 and 600".into());
        }
        if !["arrival", "always", "off"].contains(&self.pad_mode.as_str()) {
            return Err("Invalid Capture Pad mode".into());
        }
        if ![30, 60].contains(&self.record_fps) {
            return Err("Recordings run at 30 or 60 frames a second".into());
        }
        if !["standard", "high"].contains(&self.record_quality.as_str()) {
            return Err("Choose Standard or High recording quality".into());
        }
        valid_record_folder(&self.record_folder)?;
        let mut shortcuts = vec![
            ("Screen snip", &self.snip_shortcut),
            ("History", &self.history_shortcut),
            ("Quick monitor capture", &self.quick_capture_shortcut),
            ("Quick Clipboard", &self.quick_clipboard_shortcut),
        ];
        if !self.record_shortcut.trim().is_empty() {
            shortcuts.push(("Record screen", &self.record_shortcut));
        }
        let mut parsed = Vec::with_capacity(shortcuts.len());
        for (label, value) in shortcuts {
            let keys = crate::clipboard::listener::parse_shortcut(value).map_err(|error| format!("{label} shortcut: {error}"))?;
            if let Some((other, _)) = parsed.iter().find(|(_, existing)| *existing == keys) {
                return Err(format!("{other} and {label} both use {}. Give each a different shortcut.", value.trim()));
            }
            parsed.push((label, keys));
        }
        // A key used alone by a global shortcut can't also be a single key: Windows gives each
        // key to one owner, and the second registration fails.
        for binding in &self.single_key_bindings {
            let code = crate::keyboard::key_code(&binding.key)?;
            if let Some((label, _)) = parsed.iter().find(|(_, keys)| bare(*keys) == Some(code)) {
                return Err(format!("{} is the {label} shortcut and a single key. Use it for one of them.", crate::keyboard::display_name(&binding.key)));
            }
        }
        Ok(())
    }
}

/// An empty folder (the default, `Videos\SnipyNest`) or a full path of reasonable length.
fn valid_record_folder(folder: &str) -> Result<(), String> {
    if folder.is_empty() {
        return Ok(());
    }
    if folder.chars().count() > 240 || !std::path::Path::new(folder).is_absolute() {
        return Err("Choose a recordings folder with a full path, such as D:\\Videos".into());
    }
    Ok(())
}

impl Preferences {
    /// The folder recordings are saved in.
    pub fn recordings_folder(&self) -> Option<std::path::PathBuf> {
        if self.record_folder.is_empty() {
            crate::recording::default_folder()
        } else {
            Some(std::path::PathBuf::from(&self.record_folder))
        }
    }

    /// Every global shortcut in use, for paste keys to stay clear of.
    pub fn global_shortcuts(&self) -> Vec<&str> {
        let mut keys = vec![self.snip_shortcut.as_str(), self.history_shortcut.as_str(), self.quick_capture_shortcut.as_str(), self.quick_clipboard_shortcut.as_str()];
        if !self.record_shortcut.trim().is_empty() {
            keys.push(self.record_shortcut.as_str());
        }
        keys
    }
}

/// The key of a shortcut pressed alone (no Ctrl, Shift or Alt), as a Windows key code.
fn bare((modifiers, key): (u32, u32)) -> Option<u32> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{MOD_ALT, MOD_CONTROL, MOD_SHIFT};
    (modifiers & (MOD_ALT | MOD_CONTROL | MOD_SHIFT) == 0).then_some(key)
}

/// Changes only OmniCopy's own per-user Run value, after explicit user opt-in.
pub fn set_start_at_login(enabled: bool) -> Result<(), String> {
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegSetValueExW, HKEY_CURRENT_USER,
        KEY_SET_VALUE, REG_SZ,
    };
    let key_path: Vec<u16> = "Software\\Microsoft\\Windows\\CurrentVersion\\Run\0"
        .encode_utf16()
        .collect();
    let name: Vec<u16> = "SnipyNest\0".encode_utf16().collect();
    let command = if enabled {
        Some(format!(
            "\"{}\" --background",
            std::env::current_exe()
                .map_err(|e| e.to_string())?
                .display()
        ))
    } else {
        None
    };
    unsafe {
        let mut key = std::ptr::null_mut();
        let result = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            key_path.as_ptr(),
            0,
            std::ptr::null(),
            0,
            KEY_SET_VALUE,
            std::ptr::null(),
            &mut key,
            std::ptr::null_mut(),
        );
        if result != 0 {
            return Err(format!(
                "Windows could not open startup settings (error {})",
                result
            ));
        }
        let result = if let Some(command) = command {
            let bytes: Vec<u8> = command
                .encode_utf16()
                .chain(Some(0))
                .flat_map(u16::to_le_bytes)
                .collect();
            RegSetValueExW(
                key,
                name.as_ptr(),
                0,
                REG_SZ,
                bytes.as_ptr(),
                bytes.len() as u32,
            )
        } else {
            RegDeleteValueW(key, name.as_ptr())
        };
        if result == 0 || result == 2 {
            let legacy: Vec<u16> = "OmniCopy\0".encode_utf16().collect();
            RegDeleteValueW(key, legacy.as_ptr());
        }
        RegCloseKey(key);
        if result != 0 && result != 2 {
            Err(format!(
                "Windows could not update startup settings (error {})",
                result
            ))
        } else {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_unreadable_setting_never_resets_the_others() {
        // 2.0.0 lost every setting when a single stored value no longer read.
        let loaded = Preferences::load_stored(r#"{"snipShortcut":"Page Up","historyShortcut":"Home","padMode":"sometimes","terminalImages":"carrier-pigeon","ignoredApps":["KeePass.exe",""],"panelWidth":9000,"captureSound":false,"retiredOption":1}"#);
        let p = &loaded.preferences;
        assert_eq!((p.snip_shortcut.as_str(), p.history_shortcut.as_str()), ("Page Up", "Home"));
        assert!(!p.capture_sound);
        assert_eq!(p.ignored_apps, vec!["KeePass.exe".to_string()]);
        assert_eq!(p.pad_mode, "arrival");
        assert_eq!(p.terminal_images, crate::paste::TerminalImages::AltV);
        assert_eq!(p.panel_width, crate::window::panel::MAX_WIDTH);
        for name in ["Capture toast", "Terminal images", "Ignored apps", "Library layout"] {
            assert!(loaded.repaired.iter().any(|r| r == name), "{name} missing from {:?}", loaded.repaired);
        }
        assert!(p.validate().is_ok());
    }
    #[test]
    fn recording_settings_are_checked_and_repaired() {
        let mut p = Preferences::default();
        assert_eq!((p.record_shortcut.as_str(), p.record_fps, p.record_quality.as_str(), p.record_countdown, p.record_system_audio, p.record_mic), ("", 30, "standard", true, false, false));
        assert!(p.validate().is_ok());
        assert_eq!(p.global_shortcuts().len(), 4, "an unset Record shortcut is not a shortcut");
        p.record_fps = 45;
        assert!(p.validate().is_err());
        p.record_fps = 60;
        p.record_quality = "ultra".into();
        assert!(p.validate().is_err());
        p.record_quality = "high".into();
        p.record_folder = r"relative\videos".into();
        assert!(p.validate().is_err());
        p.record_folder = r"D:\Videos".into();
        assert!(p.validate().is_ok());
        p.record_shortcut = p.snip_shortcut.clone();
        assert!(p.validate().unwrap_err().contains("Record screen"));
        p.record_shortcut = "Ctrl+Alt+R".into();
        assert!(p.validate().is_ok());
        assert!(p.global_shortcuts().contains(&"Ctrl+Alt+R"), "paste keys stay clear of it");
        // Stored values that can't be used are reset, one notice for the group.
        let loaded = Preferences::load_stored(r#"{"recordShortcut":"Ctrl+Shift+S","recordFps":24,"recordQuality":"best","recordFolder":"videos","recordCountdown":false,"recordMic":true}"#);
        let p = &loaded.preferences;
        assert_eq!((p.record_shortcut.as_str(), p.record_fps, p.record_quality.as_str(), p.record_folder.as_str()), ("", 30, "standard", ""));
        assert!(!p.record_countdown && p.record_mic, "the usable ones are kept");
        assert!(p.record_watch_downloads, "browser recordings are added unless switched off");
        assert!(!Preferences::load_stored(r#"{"recordWatchDownloads":false}"#).preferences.record_watch_downloads);
        assert!(loaded.repaired.iter().any(|name| name == "Record screen shortcut"), "{:?}", loaded.repaired);
        assert!(loaded.repaired.iter().any(|name| name == "Recording"), "{:?}", loaded.repaired);
        assert!(p.validate().is_ok());
    }
    #[test]
    fn a_recordings_folder_on_another_drive_is_kept() {
        let loaded = Preferences::load_stored(r#"{"snipShortcut":"Ctrl+Alt+Shift+F9","historyShortcut":"Ctrl+Alt+Shift+F10","quickCaptureShortcut":"Ctrl+Alt+Shift+F11","quickClipboardShortcut":"Ctrl+Alt+Shift+F12","recordFolder":"F:\\Recordings\\SnipyNest","captureSound":false}"#);
        assert_eq!(loaded.preferences.record_folder, r"F:\Recordings\SnipyNest", "{:?}", loaded.repaired);
        assert!(loaded.repaired.is_empty(), "{:?}", loaded.repaired);
        // A folder name holding a control character (here a tab) is not a usable path.
        let broken = Preferences::load_stored(r#"{"recordFolder":"F:\tmp"}"#);
        assert_eq!(broken.preferences.record_folder, "");
        assert!(broken.repaired.iter().any(|name| name == "Recording"));
    }
    #[test]
    fn single_keys_survive_except_unreadable_or_shared_ones() {
        let loaded = Preferences::load_stored(r#"{"snipShortcut":"Page Up","singleKeyEnabled":true,"singleKeyResume":false,"singleKeyBindings":[{"key":"PageUp","action":"snip"},{"key":"F8","action":"teleport"},{"key":"Home","action":"history"}]}"#);
        let p = &loaded.preferences;
        // Page Up is the snip shortcut, so it can't also be a single key; the unknown action goes.
        assert_eq!(p.single_key_bindings, vec![crate::keyboard::Binding { key: "Home".into(), action: crate::keyboard::Action::History }]);
        assert!(p.single_key_enabled, "single keys stay on as the person left them");
        assert!(loaded.repaired.iter().any(|r| r == "Single keys"));
    }
    #[test]
    fn browser_single_keys_from_2_0_are_dropped_quietly_and_the_rest_stay() {
        let loaded = Preferences::load_stored(r#"{"singleKeyEnabled":true,"singleKeyBindings":[{"key":"F2","action":"browserFull"},{"key":"F3","action":"browserPdf"},{"key":"End","action":"snip"}],"theme":"dark"}"#);
        assert_eq!(loaded.preferences.single_key_bindings, vec![crate::keyboard::Binding { key: "End".into(), action: crate::keyboard::Action::Snip }]);
        assert!(loaded.preferences.single_key_enabled);
        assert!(loaded.repaired.is_empty(), "no notice for a feature that was removed: {:?}", loaded.repaired);
    }
    #[test]
    fn a_key_cannot_be_both_a_shortcut_and_a_single_key() {
        let preferences = Preferences {
            history_shortcut: "Home".into(),
            single_key_bindings: vec![crate::keyboard::Binding { key: "Home".into(), action: crate::keyboard::Action::Snip }],
            ..Preferences::default()
        };
        let error = preferences.validate().unwrap_err();
        assert!(error.contains("Home") && error.contains("History"), "{error}");
        // A shortcut with Ctrl is a different key for Windows.
        let preferences = Preferences { history_shortcut: "Ctrl+Home".into(), ..preferences };
        assert!(preferences.validate().is_ok());
    }
    #[test]
    fn unreadable_text_falls_back_to_defaults_and_says_so() {
        let loaded = Preferences::load_stored("{not json");
        assert_eq!(loaded.preferences, Preferences::default());
        assert_eq!(loaded.repaired, vec!["All settings".to_string()]);
        assert!(Preferences::load_stored(&serde_json::to_string(&Preferences::default()).unwrap()).repaired.is_empty());
    }
    #[test]
    fn old_preferences_receive_quick_capture_default() {
        let preferences: Preferences = serde_json::from_str("{}").unwrap();
        assert_eq!(preferences.quick_capture_shortcut, "Ctrl+Alt+S");
        assert!(preferences.exclude_taskbar);
        assert!(!preferences.single_key_enabled && !preferences.single_key_resume);
        assert!(preferences.single_key_bindings.is_empty());
        assert!(!preferences.save_window_titles, "window titles are off unless the user turns them on");
        assert!(preferences.ignored_apps.is_empty() && preferences.secret_allowed_apps.is_empty());
        assert_eq!(preferences.terminal_images, crate::paste::TerminalImages::AltV, "images reach Claude Code in a terminal with Alt+V");
        assert!(preferences.paste_overrides.is_empty());
        assert!(preferences.validate().is_ok());
    }
    #[test]
    fn quick_capture_cannot_reuse_history_shortcut() {
        let mut preferences = Preferences::default();
        preferences.quick_capture_shortcut = preferences.history_shortcut.clone();
        assert_eq!(
            preferences.validate().unwrap_err(),
            "History and Quick monitor capture both use Ctrl+Shift+V. Give each a different shortcut."
        );
    }
    #[test]
    fn duplicate_detection_ignores_spelling_and_names_the_bad_field() {
        let mut preferences = Preferences::default();
        preferences.quick_clipboard_shortcut = "shift + ctrl + s".into();
        assert!(preferences.validate().unwrap_err().starts_with("Screen snip and Quick Clipboard both use"));
        preferences.quick_clipboard_shortcut = "Shift+Q".into();
        assert_eq!(preferences.validate().unwrap_err(), "Quick Clipboard shortcut: A letter or number needs Ctrl or Alt");
    }
}
