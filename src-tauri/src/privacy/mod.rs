//! Decides whether a clipboard copy may be stored, before anything is written to disk.
//!
//! Order of checks: a one-time "ignore next copy", then ignored apps (password managers
//! are always ignored) and window-title words, then secret detection for text. The
//! producer privacy markers (`CanIncludeInClipboardHistory`, `ExcludeClipboardContent…`)
//! are honoured earlier, while the clipboard is read (clipboard/win32.rs).

pub mod secrets;

use std::sync::atomic::{AtomicBool, Ordering};

/// Apps whose copies are never stored, whatever the settings say. Names are executable
/// file names, compared without case.
pub const PASSWORD_MANAGERS: &[&str] = &[
    "1password.exe",
    "bitwarden.exe",
    "keepass.exe",
    "keepassxc.exe",
    "dashlane.exe",
    "keeperpasswordmanager.exe",
    "lastpass.exe",
    "protonpass.exe",
    "proton pass.exe",
    "enpass.exe",
    "roboform.exe",
    "nordpass.exe",
    "credentialuibroker.exe",
];

/// Why a copy was not stored. Only this reason reaches the interface, never the content.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Skip {
    /// The user asked to ignore the next copy.
    Once,
    /// The copy came from an ignored app or a window whose title holds an ignored word.
    IgnoredSource,
    /// The text looks like a password, key or token.
    Secret(secrets::SecretKind),
}

impl Skip {
    pub fn reason(self) -> &'static str {
        match self {
            Skip::Once => "once",
            Skip::IgnoredSource => "ignored",
            Skip::Secret(_) => "secret",
        }
    }
}

/// What the privacy check needs to know about one copy.
pub struct Copy<'a> {
    pub app: Option<&'a str>,
    pub title: Option<&'a str>,
    pub text: Option<&'a str>,
}

/// The privacy settings, as stored in preferences.
pub struct Rules<'a> {
    pub ignored_apps: &'a [String],
    pub ignored_title_words: &'a [String],
    pub secret_allowed_apps: &'a [String],
}

/// Set by "Ignore next copy"; the next copy clears it.
static SKIP_NEXT: AtomicBool = AtomicBool::new(false);

pub fn ignore_next_copy(on: bool) {
    SKIP_NEXT.store(on, Ordering::SeqCst);
}

pub fn ignoring_next_copy() -> bool {
    SKIP_NEXT.load(Ordering::SeqCst)
}

/// Returns why the copy must not be stored, or `None` when it may be.
pub fn check(copy: &Copy, rules: &Rules) -> Option<Skip> {
    if SKIP_NEXT.swap(false, Ordering::SeqCst) {
        return Some(Skip::Once);
    }
    check_rules(copy, rules)
}

fn check_rules(copy: &Copy, rules: &Rules) -> Option<Skip> {
    if app_listed(copy.app, PASSWORD_MANAGERS.iter().copied())
        || app_listed(copy.app, rules.ignored_apps.iter().map(String::as_str))
        || title_has_word(copy.title, rules.ignored_title_words)
    {
        return Some(Skip::IgnoredSource);
    }
    if app_listed(copy.app, rules.secret_allowed_apps.iter().map(String::as_str)) {
        return None;
    }
    copy.text.and_then(secrets::detect).map(Skip::Secret)
}

/// Normalises an app name typed by the user or read from Windows: no case, no ".exe".
pub fn app_key(name: &str) -> String {
    let name = name.trim().to_lowercase();
    name.strip_suffix(".exe").map(str::to_string).unwrap_or(name)
}

fn app_listed<'a>(app: Option<&str>, list: impl IntoIterator<Item = &'a str>) -> bool {
    let Some(app) = app else { return false };
    let app = app_key(app);
    list.into_iter().any(|entry| !entry.trim().is_empty() && app_key(entry) == app)
}

fn title_has_word(title: Option<&str>, words: &[String]) -> bool {
    let Some(title) = title else { return false };
    let title = title.to_lowercase();
    words
        .iter()
        .map(|word| word.trim().to_lowercase())
        .any(|word| !word.is_empty() && title.contains(&word))
}

/// Checks a list typed in Settings: at most 100 entries of at most 100 characters.
pub fn validate_list(label: &str, entries: &[String]) -> Result<(), String> {
    if entries.len() > 100 {
        return Err(format!("{label}: keep the list to 100 entries or fewer."));
    }
    if entries.iter().any(|entry| entry.trim().is_empty()) {
        return Err(format!("{label}: remove the empty entry."));
    }
    if entries.iter().any(|entry| entry.chars().count() > 100) {
        return Err(format!("{label}: each entry must be 100 characters or fewer."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules<'a>(apps: &'a [String], words: &'a [String], allowed: &'a [String]) -> Rules<'a> {
        Rules { ignored_apps: apps, ignored_title_words: words, secret_allowed_apps: allowed }
    }
    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| item.to_string()).collect()
    }
    const PASSWORD: &str = "DB_PASSWORD=Tr0ub4dor&3x";

    #[test]
    fn password_managers_are_always_ignored() {
        let none = Vec::new();
        for app in ["1Password.exe", "KeePassXC.exe", "Bitwarden.exe", "CredentialUIBroker.exe"] {
            let copy = Copy { app: Some(app), title: None, text: Some("plain words") };
            assert_eq!(check_rules(&copy, &rules(&none, &none, &none)), Some(Skip::IgnoredSource), "{app}");
        }
    }

    #[test]
    fn user_rules_match_apps_without_case_or_exe_and_title_words_anywhere() {
        let apps = strings(&["Signal"]);
        let words = strings(&["Bank"]);
        let none = Vec::new();
        let from = |app, title| Copy { app: Some(app), title: Some(title), text: Some("hello") };
        assert_eq!(check_rules(&from("signal.EXE", "Chat"), &rules(&apps, &words, &none)), Some(Skip::IgnoredSource));
        assert_eq!(check_rules(&from("msedge.exe", "My bank - Statements"), &rules(&apps, &words, &none)), Some(Skip::IgnoredSource));
        assert_eq!(check_rules(&from("notepad.exe", "Notes"), &rules(&apps, &words, &none)), None);
    }

    #[test]
    fn secrets_are_skipped_unless_the_app_is_allowed() {
        let none = Vec::new();
        let allowed = strings(&["Code.exe"]);
        let from = |app| Copy { app: Some(app), title: None, text: Some(PASSWORD) };
        assert!(matches!(check_rules(&from("msedge.exe"), &rules(&none, &none, &none)), Some(Skip::Secret(_))));
        assert_eq!(check_rules(&from("code.exe"), &rules(&none, &none, &allowed)), None);
        // Allowing secrets never overrides an ignored app.
        let ignored = strings(&["code"]);
        assert_eq!(check_rules(&from("code.exe"), &rules(&ignored, &none, &allowed)), Some(Skip::IgnoredSource));
    }

    #[test]
    fn ignore_next_copy_skips_exactly_one_copy() {
        let none = Vec::new();
        let copy = Copy { app: Some("notepad.exe"), title: None, text: Some("hello") };
        ignore_next_copy(true);
        assert!(ignoring_next_copy());
        assert_eq!(check(&copy, &rules(&none, &none, &none)), Some(Skip::Once));
        assert_eq!(check(&copy, &rules(&none, &none, &none)), None);
        assert!(!ignoring_next_copy());
    }

    #[test]
    fn lists_are_bounded_and_have_no_blank_entries() {
        assert!(validate_list("Ignored apps", &strings(&["Signal.exe"])).is_ok());
        assert!(validate_list("Ignored apps", &strings(&[" "])).is_err());
        assert!(validate_list("Ignored apps", &vec!["a".to_string(); 101]).is_err());
        assert!(validate_list("Ignored apps", &["a".repeat(101)]).is_err());
    }
}
