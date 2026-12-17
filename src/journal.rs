use ratatui::text::Span;
use unicode_segmentation::UnicodeSegmentation;

const GUTTER_WIDTH: usize = 4;

fn split_indent(line: &str) -> (&str, &str) {
    let spaces = line.bytes().take_while(|&byte| byte == b' ').count();
    if spaces % 2 == 0
        && matches!(
            line.as_bytes().get(spaces..spaces + 2),
            Some(b". " | b"x " | b"o " | b"- " | b"* " | b"> " | b"< ")
        )
    {
        line.split_at(spaces)
    } else {
        ("", line)
    }
}

fn display_parts(line: &str) -> (&str, &str, &str) {
    if let Some(body) = line.strip_prefix("* ") {
        return ("★", " ", body);
    }
    for (prefix, bullet) in [
        (". ", "•"),
        ("x ", "×"),
        ("o ", "○"),
        ("- ", "–"),
        ("> ", ">"),
        ("< ", "<"),
    ] {
        if let Some(body) = line.strip_prefix(prefix) {
            let starred_body = body
                .strip_prefix("* ")
                .filter(|_| matches!(prefix, ". " | "x " | "o " | "- "));
            return match starred_body {
                Some(body) => ("★", bullet, body),
                None => (" ", bullet, body),
            };
        }
    }
    (" ", " ", line)
}

pub fn entry_body(line: &str) -> &str {
    display_parts(split_indent(line).1).2
}

pub fn display(line: &str, width: u16, height: u16, editing: bool) -> String {
    let (indent, line) = split_indent(line);
    let (star, bullet, body) = display_parts(line);
    // Match mobile's six-level visual cap without changing stored bytes.
    let indent = &indent[..indent
        .len()
        .min(12)
        .min(usize::from(width).saturating_sub(GUTTER_WIDTH + 2))];
    let text_width = usize::from(width)
        .saturating_sub(GUTTER_WIDTH + indent.len())
        .max(1);
    let mut result = format!("{indent}{star} {bullet} ");
    let mut column = 0;
    let mut rows = 1;
    let text = body.graphemes(true).chain(editing.then_some("▏"));
    for grapheme in text {
        let grapheme_width = Span::raw(grapheme).width();
        if column > 0 && column + grapheme_width > text_width {
            if rows >= height {
                break;
            }
            result.push('\n');
            result.push_str(indent);
            result.push_str("    ");
            column = 0;
            rows += 1;
        }
        result.push_str(grapheme);
        column += grapheme_width;
    }
    result
}

pub fn toggle_importance(line: &str) -> Option<String> {
    let (indent, line) = split_indent(line);
    [". ", "x ", "o ", "- "].into_iter().find_map(|prefix| {
        let body = line.strip_prefix(prefix)?;
        Some(match body.strip_prefix("* ") {
            Some(content) => format!("{indent}{prefix}{content}"),
            None => format!("{indent}{prefix}* {body}"),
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

pub fn is_marked_entry(line: &str) -> bool {
    matches!(
        split_indent(line).1.as_bytes().get(..2),
        Some(b". " | b"x " | b"o " | b"- " | b"* " | b"> " | b"< ")
    ) && !is_empty_entry(line)
}

pub fn toggle(line: &str) -> Option<String> {
    let (indent, line) = split_indent(line);
    if let Some(body) = line.strip_prefix(". ") {
        Some(format!("{indent}x {body}"))
    } else {
        line.strip_prefix("x ")
            .map(|body| format!("{indent}. {body}"))
    }
}

pub fn continuation(line: &str) -> String {
    let (indent, line) = split_indent(line);
    let marker = match line.as_bytes().get(..2) {
        Some(b"o ") => "o ",
        Some(b"- ") => "- ",
        Some(b"* ") => "* ",
        _ => ". ",
    };
    format!("{indent}{marker}")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_and_toggle() {
        assert_eq!(display(". 中文 日本語", 80, 20, false), "  • 中文 日本語");
        assert_eq!(toggle(". 中文").as_deref(), Some("x 中文"));
        assert_eq!(toggle("x 中文").as_deref(), Some(". 中文"));
        assert_eq!(toggle("- note"), None);
        assert_eq!(continuation("x done"), ". ");
    }

    #[test]
    fn importance_survives_task_state_and_literal_legacy_markers() {
        assert_eq!(display("x * 中文", 80, 20, false), "★ × 中文");
        assert_eq!(toggle(". * 中文").as_deref(), Some("x * 中文"));
        assert_eq!(toggle_importance("x * 中文").as_deref(), Some("x 中文"));
        assert_eq!(toggle_importance("- note").as_deref(), Some("- * note"));
        assert_eq!(toggle_importance("* legacy"), None);
        assert!(is_empty_entry(". * "));
    }

    #[test]
    fn mobile_indentation_keeps_markers_stars_and_hanging_wrap() {
        assert_eq!(
            display("  x * 中文日本", 10, 20, false),
            "  ★ × 中文\n      日本"
        );
        assert_eq!(toggle("  . * 中文").as_deref(), Some("  x * 中文"));
        assert_eq!(toggle_importance("  x * 中文").as_deref(), Some("  x 中文"));
        assert_eq!(continuation("    o 予定"), "    o ");
        assert_eq!(entry_body("  . * 中文"), "中文");
        for literal in [" . literal", "\t. literal", "   x literal", "  unmarked"] {
            assert!(!is_marked_entry(literal));
            assert_eq!(entry_body(literal), literal);
            assert_eq!(toggle(literal), None);
        }
    }

    #[test]
    fn fixed_gutters_and_unicode_hanging_wrap() {
        assert_eq!(display(". 中文日本", 8, 20, false), "  • 中文\n    日本");
        assert_eq!(display("o * 中文日本", 8, 20, false), "★ ○ 中文\n    日本");
        assert_eq!(
            display("- * cafe\u{301}!", 8, 20, true),
            "★ – cafe\u{301}\n    !▏"
        );
        assert_eq!(display("* legacy", 80, 20, false), "★   legacy");
        assert_eq!(display("plain text", 80, 20, false), "    plain text");
        assert_eq!(display("x * ", 80, 20, true), "★ × ▏");
    }
}
