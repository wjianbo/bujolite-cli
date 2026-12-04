pub fn display(line: &str) -> String {
    for (prefix, symbol) in [
        (". ", "• "),
        ("x ", "× "),
        ("o ", "○ "),
        ("- ", "– "),
        ("* ", "★ "),
    ] {
        if let Some(body) = line.strip_prefix(prefix) {
            return format!("{symbol}{body}");
        }
    }
    line.to_owned()
}

pub fn toggle(line: &str) -> Option<String> {
    if let Some(body) = line.strip_prefix(". ") {
        Some(format!("x {body}"))
    } else {
        line.strip_prefix("x ").map(|body| format!(". {body}"))
    }
}

pub fn continuation(line: &str) -> String {
    match line.as_bytes().get(..2) {
        Some(b"o ") => "o ",
        Some(b"- ") => "- ",
        Some(b"* ") => "* ",
        _ => ". ",
    }
    .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_and_toggle() {
        assert_eq!(display(". 中文 日本語"), "• 中文 日本語");
        assert_eq!(toggle(". 中文").as_deref(), Some("x 中文"));
        assert_eq!(toggle("x 中文").as_deref(), Some(". 中文"));
        assert_eq!(toggle("- note"), None);
        assert_eq!(continuation("x done"), ". ");
    }
}
