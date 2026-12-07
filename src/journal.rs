pub fn display(line: &str) -> String {
    for (prefix, symbol) in [
        (". ", "•"),
        ("x ", "×"),
        ("o ", "○"),
        ("- ", "–"),
        ("* ", "★"),
    ] {
        if let Some(body) = line.strip_prefix(prefix) {
            if let Some(content) = body.strip_prefix("* ").filter(|_| prefix != "* ") {
                return format!("{symbol} ★ {content}");
            }
            return format!("{symbol} {body}");
        }
    }
    line.to_owned()
}

pub fn toggle_importance(line: &str) -> Option<String> {
    [". ", "x ", "o ", "- "].into_iter().find_map(|prefix| {
        let body = line.strip_prefix(prefix)?;
        Some(match body.strip_prefix("* ") {
            Some(content) => format!("{prefix}{content}"),
            None => format!("{prefix}* {body}"),
        })
    })
}

pub fn is_empty_entry(line: &str) -> bool {
    let text = line.trim();
    text.is_empty()
        || [
            ".", "x", "o", "-", "*", ">", "<", ". *", "x *", "o *", "- *",
        ]
        .contains(&text)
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

    #[test]
    fn importance_survives_task_state_and_literal_legacy_markers() {
        assert_eq!(display("x * 中文"), "× ★ 中文");
        assert_eq!(toggle(". * 中文").as_deref(), Some("x * 中文"));
        assert_eq!(toggle_importance("x * 中文").as_deref(), Some("x 中文"));
        assert_eq!(toggle_importance("- note").as_deref(), Some("- * note"));
        assert_eq!(toggle_importance("* legacy"), None);
        assert!(is_empty_entry(". * "));
    }
}
