//! Recognises copied text that looks like a credential, so it is never stored.
//!
//! Only the kind of secret is reported. Callers must not log, display or keep the text.
//! The checks favour precision: provider key formats, private keys, tokens and
//! `password = value` assignments are matched anywhere in the text; a lone random-looking
//! token is matched only when the whole copy is that token.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SecretKind {
    /// A key in a known provider format, such as a cloud or API key.
    ProviderKey,
    /// A PEM or PuTTY private key.
    PrivateKey,
    /// A signed token (JWT) or a lone random-looking token.
    Token,
    /// A password: in an assignment, a connection string or a URL, or a lone strong password.
    Password,
}

/// Text past this length is not scanned further; a copy that large is rarely a credential
/// and scanning it would delay saving.
const SCAN_LIMIT: usize = 1024 * 1024;

pub fn detect(text: &str) -> Option<SecretKind> {
    let text = head(text, SCAN_LIMIT);
    if private_key(text) {
        return Some(SecretKind::PrivateKey);
    }
    if provider_key(text) {
        return Some(SecretKind::ProviderKey);
    }
    if jwt(text) {
        return Some(SecretKind::Token);
    }
    if url_password(text) || assigned_password(text) {
        return Some(SecretKind::Password);
    }
    lone_token(text.trim())
}

fn head(text: &str, limit: usize) -> &str {
    if text.len() <= limit {
        return text;
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn private_key(text: &str) -> bool {
    (text.contains("-----BEGIN ") && text.contains("PRIVATE KEY-----"))
        || text.contains("PuTTY-User-Key-File-")
}

fn alnum(c: u8) -> bool {
    c.is_ascii_alphanumeric()
}
fn base64url(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'-' || c == b'_'
}
fn upper_digit(c: u8) -> bool {
    c.is_ascii_uppercase() || c.is_ascii_digit()
}
fn word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}
fn slack(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'-'
}
fn sendgrid(c: u8) -> bool {
    base64url(c) || c == b'.'
}
fn base64(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'+' || c == b'/' || c == b'='
}

/// Prefix, the characters allowed after it, and how many of them a real key has at least.
const PROVIDERS: &[(&str, fn(u8) -> bool, usize)] = &[
    ("AIza", base64url, 35),         // Google API key
    ("GOCSPX-", base64url, 24),      // Google OAuth client secret
    ("AKIA", upper_digit, 16),       // AWS access key ID
    ("ASIA", upper_digit, 16),       // AWS temporary access key ID
    ("ghp_", alnum, 36),             // GitHub tokens
    ("gho_", alnum, 36),
    ("ghu_", alnum, 36),
    ("ghs_", alnum, 36),
    ("ghr_", alnum, 36),
    ("github_pat_", word, 50),
    ("glpat-", base64url, 20),       // GitLab
    ("xoxb-", slack, 20),            // Slack
    ("xoxa-", slack, 20),
    ("xoxp-", slack, 20),
    ("xoxr-", slack, 20),
    ("xoxs-", slack, 20),
    ("xoxe-", slack, 20),
    ("xapp-", slack, 20),
    ("sk_live_", alnum, 20),         // Stripe
    ("rk_live_", alnum, 20),
    ("sk_test_", alnum, 20),
    ("sk-ant-", base64url, 32),      // Anthropic
    ("sk-proj-", base64url, 32),     // OpenAI
    ("sk-", base64url, 40),
    ("npm_", alnum, 36),             // npm
    ("hf_", alnum, 30),              // Hugging Face
    ("SG.", sendgrid, 60),           // SendGrid
    ("AccountKey=", base64, 40),     // Azure storage connection string
    ("SharedAccessKey=", base64, 40),
];

fn provider_key(text: &str) -> bool {
    let bytes = text.as_bytes();
    PROVIDERS.iter().any(|(prefix, allowed, min)| {
        text.match_indices(prefix).any(|(at, _)| {
            // The prefix must start a token, so "TASKIA..." or "desk-..." do not match.
            let boundary = at == 0 || !alnum(bytes[at - 1]);
            boundary && bytes[at + prefix.len()..].iter().take_while(|c| allowed(**c)).count() >= *min
        })
    })
}

/// Three base64url segments, the first two starting with an encoded `{"`.
fn jwt(text: &str) -> bool {
    let bytes = text.as_bytes();
    text.match_indices("eyJ").any(|(at, _)| {
        if at > 0 && base64url(bytes[at - 1]) {
            return false;
        }
        let mut cursor = at;
        for (index, needs_object) in [true, true, false].into_iter().enumerate() {
            if needs_object && !bytes[cursor..].starts_with(b"eyJ") {
                return false;
            }
            let run = bytes[cursor..].iter().take_while(|c| base64url(**c)).count();
            if run < 10 {
                return false;
            }
            cursor += run;
            if index < 2 {
                if bytes.get(cursor) != Some(&b'.') {
                    return false;
                }
                cursor += 1;
            }
        }
        true
    })
}

/// `scheme://user:password@host`, as in database and broker connection strings.
fn url_password(text: &str) -> bool {
    text.match_indices("://").any(|(at, _)| {
        let authority: &str = text[at + 3..]
            .split(|c: char| c == '/' || c == '?' || c == '#' || c.is_whitespace())
            .next()
            .unwrap_or("");
        match authority.rfind('@') {
            Some(end) => authority[..end]
                .split_once(':')
                .is_some_and(|(user, password)| !user.is_empty() && !password.is_empty() && !password.starts_with('$')),
            None => false,
        }
    })
}

const KEYWORDS: &[&str] = &[
    "password", "passwd", "pwd", "passphrase", "secret", "api_key", "apikey", "api-key",
    "access_key", "access_token", "auth_token", "client_secret", "private_key", "token",
];

/// `password = value`, `"apiKey": "value"`, `DB_PASSWORD=value` and the like, where the
/// value looks like a credential rather than a reference, placeholder or type name.
fn assigned_password(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    KEYWORDS.iter().any(|keyword| {
        lower.match_indices(keyword).any(|(at, _)| {
            let mut i = at + keyword.len();
            // The name may continue: SECRET_KEY, apiKeyProd, password2.
            while i < bytes.len() && word(bytes[i]) {
                i += 1;
            }
            while i < bytes.len() && matches!(bytes[i], b'"' | b'\'' | b' ' | b'\t') {
                i += 1;
            }
            if i >= bytes.len() || !matches!(bytes[i], b'=' | b':') {
                return false;
            }
            i += 1;
            if bytes.get(i) == Some(&b'>') {
                i += 1; // Ruby and PHP `=>`
            }
            while i < bytes.len() && matches!(bytes[i], b'"' | b'\'' | b'`' | b' ' | b'\t') {
                i += 1;
            }
            let rest = &text[i..];
            let value: &str = rest
                .split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '`' | ';' | ',' | '&'))
                .next()
                .unwrap_or("");
            credential_value(value)
        })
    })
}

fn credential_value(value: &str) -> bool {
    let len = value.chars().count();
    if !(8..=200).contains(&len) {
        return false;
    }
    // References, template variables and calls: process.env.KEY, ${KEY}, {{key}}, %s, get().
    if value.starts_with(['$', '{', '%', '<', '[', '*'])
        || value.contains('(')
        || value.chars().all(|c| c.is_alphabetic() || matches!(c, '.' | '_' | '-'))
    {
        return false;
    }
    let first = value.chars().next().unwrap_or(' ');
    !value.chars().all(|c| c == first)
}

/// A whole copy that is one random-looking token: an API key in an unknown format, or a
/// generated password. Words, identifiers, file names, links, hashes and IDs do not match.
fn lone_token(token: &str) -> Option<SecretKind> {
    let len = token.chars().count();
    if !(12..=200).contains(&len) || token.chars().any(char::is_whitespace) || !token.is_ascii() {
        return None;
    }
    if token.contains("://") || token.contains('\\') || token.starts_with('/') || looks_like_email(token) {
        return None;
    }
    let bytes = token.as_bytes();
    let upper = bytes.iter().filter(|c| c.is_ascii_uppercase()).count();
    let lower = bytes.iter().filter(|c| c.is_ascii_lowercase()).count();
    let digits = bytes.iter().filter(|c| c.is_ascii_digit()).count();
    if upper == 0 || lower == 0 || digits == 0 {
        return None;
    }
    let entropy = shannon(bytes);
    // Letter-to-digit changes: random strings switch often, names such as Report2024 rarely.
    let switches = bytes.windows(2).filter(|w| w[0].is_ascii_digit() != w[1].is_ascii_digit()).count();
    // Upper-to-lower changes: random strings change case often, words only at their start.
    let case_switches = bytes
        .windows(2)
        .filter(|w| w[0].is_ascii_alphabetic() && w[1].is_ascii_alphabetic() && w[0].is_ascii_uppercase() != w[1].is_ascii_uppercase())
        .count();
    let key_chars = bytes.iter().all(|c| base64url(*c) || matches!(c, b'+' | b'/' | b'=' | b'.' | b'~'));
    if len >= 20 && key_chars && switches >= (len / 8).max(4) && case_switches >= len / 6 && entropy >= 3.8 {
        return Some(SecretKind::Token);
    }
    let symbols = bytes.iter().filter(|c| !c.is_ascii_alphanumeric() && !matches!(c, b'.' | b'_' | b'-' | b'/' | b':' | b'@')).count();
    let longest_letters = bytes
        .split(|c| !c.is_ascii_alphabetic())
        .map(<[u8]>::len)
        .max()
        .unwrap_or(0);
    if len <= 64 && symbols >= 1 && digits >= 2 && upper >= 2 && lower >= 2 && longest_letters <= 5 && entropy >= 3.3 {
        return Some(SecretKind::Password);
    }
    None
}

fn looks_like_email(token: &str) -> bool {
    token.split_once('@').is_some_and(|(name, domain)| !name.is_empty() && domain.contains('.') && !domain.contains('@'))
}

/// Bits per character of the token's own character distribution.
fn shannon(bytes: &[u8]) -> f64 {
    let mut counts = [0usize; 256];
    for byte in bytes {
        counts[*byte as usize] += 1;
    }
    let len = bytes.len() as f64;
    counts
        .iter()
        .filter(|count| **count > 0)
        .map(|count| {
            let p = *count as f64 / len;
            -p * p.log2()
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    // Test keys are assembled at run time from harmless parts, so the source holds no
    // string that a secret scanner would report.
    fn key(prefix: &[&str], body: &str, repeat: usize) -> String {
        format!("{}{}", prefix.concat(), body.repeat(repeat))
    }

    #[test]
    fn provider_formats_are_found_anywhere_in_the_text() {
        let samples = [
            key(&["AI", "za"], "Sy7kQ2mX9pLw", 3),
            key(&["GOC", "SPX-"], "k7Qm2Xp9Lw4Z", 2),
            key(&["AK", "IA"], "Q7M2X9PL", 2),
            key(&["gh", "p_"], "a7Qm2Xp9Lw4Z", 3),
            key(&["github", "_pat_"], "11AB7Qm2Xp9_", 5),
            key(&["xo", "xb-"], "1234-5678-ab", 2),
            key(&["sk", "_live_"], "4eC39HqLyjWDarjt", 2),
            key(&["sk-", "ant-"], "api03-Qm2Xp9Lw4Z", 3),
            key(&["sk-", "proj-"], "Qm2Xp9Lw4Z7k", 3),
            key(&["n", "pm_"], "Qm2Xp9Lw4Z7k", 3),
        ];
        for sample in samples {
            assert_eq!(detect(&sample), Some(SecretKind::ProviderKey), "bare key");
            let in_config = format!("const settings = {{\n  region: 'eu',\n  key: \"{sample}\"\n}};");
            assert_eq!(detect(&in_config), Some(SecretKind::ProviderKey), "key inside code");
        }
    }

    #[test]
    fn prefixes_inside_other_words_or_too_short_are_not_keys() {
        for text in ["TASKIA support ticket", "a desk-lamp and a sk-8 board", "ghp_short", "Notes about AIza keys"] {
            assert_eq!(detect(text), None, "{text}");
        }
    }

    #[test]
    fn private_keys_and_tokens_are_found() {
        let pem = format!("-----BEGIN {}PRIVATE KEY-----\nMIIEvQIBADAN\n-----END PRIVATE KEY-----", "RSA ");
        assert_eq!(detect(&pem), Some(SecretKind::PrivateKey));
        let jwt = format!("Authorization: Bearer {}.{}.{}", key(&["ey", "J"], "hbGciOiJIUzI1", 1), key(&["ey", "J"], "zdWIiOiIxMjM0", 1), "SflKxwRJSMeKKF2QT4fwpMeJf36P");
        assert_eq!(detect(&jwt), Some(SecretKind::Token));
    }

    #[test]
    fn passwords_in_assignments_and_connection_strings_are_found() {
        for text in [
            "DB_PASSWORD=Tr0ub4dor&3x",
            "password: \"c0rrect-H0rse\"",
            "\"apiKey\": \"9f8e7d6c5b4a3f2e\"",
            "client_secret = 'Zx81Lq0Pw2'",
            "postgres://admin:S3cr3tPass@db.example.com:5432/app",
            "Server=tcp:sql.example.com;User ID=app;Password=Hx7$kQ2!mP9z;",
        ] {
            assert_eq!(detect(text), Some(SecretKind::Password), "{text}");
        }
    }

    #[test]
    fn references_placeholders_and_prose_are_not_passwords() {
        for text in [
            "password: string;",
            "const token = getToken(user);",
            "apiKey: process.env.API_KEY",
            "password=${DB_PASSWORD}",
            "secret: {{ secrets.deploy }}",
            "password = None",
            "password: ********",
            "Forgot your password? Reset it from the sign-in page.",
            "https://example.com/reset?token=",
            "https://user@example.com/repo.git",
            "postgres://admin:$PASSWORD@db/app",
        ] {
            assert_eq!(detect(text), None, "{text}");
        }
    }

    #[test]
    fn lone_random_tokens_and_generated_passwords_are_found() {
        assert_eq!(detect("  q7Wm2Kx9Lp4Zr8Tn3Vb6Yc1  "), Some(SecretKind::Token));
        assert_eq!(detect("xK9#mP2$vL5@nQ8"), Some(SecretKind::Password));
    }

    #[test]
    fn everyday_copies_are_not_secrets() {
        for text in [
            "Hello, can we move the design review to Thursday?",
            "getUserAccountBalanceForMonth2024",
            "MyReport_2024-final.v2.docx",
            "a3f5c9e1b7d2468091ab3cde45f67890a1b2c3d4", // commit hash: hex only
            "550e8400-e29b-41d4-a716-446655440000",     // UUID
            "C:\\Users\\Public\\Documents\\Report2024.xlsx",
            "https://github.com/tauri-apps/tauri/issues/5889",
            "first.last2024@example.com",
            "Q3-2024_Report#2",
            "iPhone15ProMax",
            "SELECT id, name FROM users WHERE created_at > '2024-01-01';",
            "14 MG Road, Ashok Nagar, Bengaluru 560001",
        ] {
            assert_eq!(detect(text), None, "{text}");
        }
    }

    #[test]
    fn very_long_text_is_scanned_only_up_to_the_limit() {
        let mut text = "word ".repeat(SCAN_LIMIT / 5 + 10);
        text.push_str(&key(&["gh", "p_"], "a7Qm2Xp9Lw4Z", 3));
        assert_eq!(detect(&text), None);
        assert_eq!(head("añb", 2), "a");
    }
}
