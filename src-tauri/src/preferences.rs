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
        }
    }
}
impl Preferences {
    pub(crate) fn from_stored_json(json: &str) -> Result<Self, serde_json::Error> {
        let value: serde_json::Value = serde_json::from_str(json)?;
        let legacy = value.get("quickClipboardShortcut").is_none();
        let mut preferences: Self = serde_json::from_value(value)?;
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
        Ok(preferences)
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
        let shortcuts = [
            ("Screen snip", &self.snip_shortcut),
            ("History", &self.history_shortcut),
            ("Quick monitor capture", &self.quick_capture_shortcut),
            ("Quick Clipboard", &self.quick_clipboard_shortcut),
        ];
        let mut parsed = Vec::with_capacity(shortcuts.len());
        for (label, value) in shortcuts {
            let keys = crate::clipboard::listener::parse_shortcut(value).map_err(|error| format!("{label} shortcut: {error}"))?;
            if let Some((other, _)) = parsed.iter().find(|(_, existing)| *existing == keys) {
                return Err(format!("{other} and {label} both use {}. Give each a different shortcut.", value.trim()));
            }
            parsed.push((label, keys));
        }
        Ok(())
    }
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
