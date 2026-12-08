//! Decides whether copied text is a link, code or plain text.
//!
//! Code needs several independent signals. A single brace, or a word such as "const"
//! or "fn " in a sentence, is not enough: prose, addresses and chat messages contain them.
use crate::storage::ClipType;

const LINE_STARTS: [&str; 34] = [
    "fn ", "pub fn ", "let ", "const ", "var ", "function ", "def ", "class ", "import ", "from ",
    "export ", "return ", "if (", "if(", "for (", "for(", "while (", "#include", "#define", "using ",
    "package ", "public ", "private ", "protected ", "static ", "async ", "await ", "struct ",
    "impl ", "enum ", "interface ", "type ", "SELECT ", "<?php",
];
const OPERATORS: [&str; 9] = ["=>", "->", "::", "==", "!=", "&&", "||", "+=", "</"];

fn line_signals(line: &str) -> usize {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return 0;
    }
    let mut score = 0;
    if LINE_STARTS.iter().any(|start| trimmed.starts_with(start)) {
        score += 1;
    }
    if trimmed.ends_with(';') || trimmed.ends_with('{') || trimmed == "}" || trimmed == "};" || trimmed.ends_with("):") {
        score += 1;
    }
    if OPERATORS.iter().any(|operator| trimmed.contains(operator)) {
        score += 1;
    }
    if trimmed.starts_with('<') && trimmed.ends_with('>') {
        score += 1;
    }
    if trimmed.starts_with("//") || trimmed.starts_with("/*") || (trimmed.starts_with('#') && !trimmed.starts_with("# ")) {
        score += 1;
    }
    // A call or assignment shape: name(...) or name = value.
    if trimmed.contains("(") && trimmed.contains(")") && !trimmed.contains(". ") {
        score += usize::from(trimmed.split('(').next().is_some_and(|name| {
            let name = name.trim_end();
            !name.is_empty() && name.chars().last().is_some_and(|c| c.is_alphanumeric() || c == '_') && !name.contains(' ')
                || name.ends_with(" =")
        }));
    }
    score
}

fn looks_like_json(text: &str) -> bool {
    let trimmed = text.trim();
    ((trimmed.starts_with('{') && trimmed.ends_with('}')) || (trimmed.starts_with('[') && trimmed.ends_with(']')))
        && trimmed.contains('"')
        && (trimmed.contains("\":") || trimmed.starts_with('['))
}

pub fn classify_text(text: &str) -> ClipType {
    let candidate = text.trim();
    if (candidate.starts_with("http://") || candidate.starts_with("https://"))
        && !candidate.chars().any(char::is_whitespace)
    {
        return ClipType::Link;
    }
    if looks_like_json(candidate) {
        return ClipType::Code;
    }
    let lines: Vec<&str> = candidate.lines().filter(|line| !line.trim().is_empty()).collect();
    if lines.is_empty() {
        return ClipType::Text;
    }
    let signals: Vec<usize> = lines.iter().map(|line| line_signals(line)).collect();
    let code_lines = signals.iter().filter(|score| **score >= 1).count();
    let strong_lines = signals.iter().filter(|score| **score >= 2).count();
    let indented = lines.iter().filter(|line| line.starts_with("    ") || line.starts_with('\t')).count();
    let is_code = if lines.len() == 1 {
        // One line must look like a statement on its own, such as `let x = f(y);`.
        strong_lines == 1 && (candidate.ends_with(';') || candidate.ends_with('{') || candidate.ends_with(')'))
            && !candidate.ends_with('.')
    } else {
        strong_lines >= 1 && code_lines * 2 >= lines.len()
            || strong_lines >= 2 && (code_lines + indented) * 3 >= lines.len()
    };
    if is_code { ClipType::Code } else { ClipType::Text }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_needs_several_signals() {
        for code in [
            "fn main() {\n    println!(\"hi\");\n}",
            "const total = items.reduce((sum, x) => sum + x, 0);",
            "def area(r):\n    return 3.14 * r * r",
            "SELECT id, name FROM users WHERE active = 1;",
            "{\"name\": \"SnipyNest\", \"version\": 2}",
            "#include <stdio.h>\nint main(void) {\n  return 0;\n}",
            "<div class=\"card\">\n  <span>{title}</span>\n</div>",
        ] {
            assert_eq!(classify_text(code), ClipType::Code, "{code}");
        }
    }

    #[test]
    fn prose_with_code_words_or_braces_stays_text() {
        for text in [
            "Please keep this const in mind for the meeting.",
            "The fn key is next to Ctrl.",
            "Use {name} as a placeholder in the template.",
            "Meeting notes:\n- review the budget\n- book the room (Tuesday)\n- send the summary.",
            "Hi team, the build is green. Let's ship it tomorrow!",
            "Call me at 555-0100 (office) or email later.",
            "Shipping address\n12 Example Street\nSpringfield",
        ] {
            assert_eq!(classify_text(text), ClipType::Text, "{text}");
        }
    }

    #[test]
    fn links_are_single_urls() {
        assert_eq!(classify_text("  https://example.com/a?b=c  "), ClipType::Link);
        assert_eq!(classify_text("see https://example.com now"), ClipType::Text);
    }
}
