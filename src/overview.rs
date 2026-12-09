const ESCAPE: &str = "\\ ";

fn legacy_body(body: &str) -> Option<&str> {
    [". ", "x ", "o ", "- ", "* ", "> ", "< "]
        .into_iter()
        .find_map(|marker| {
            let text = body.strip_prefix(marker)?;
            Some(if matches!(marker, ". " | "x " | "o " | "- ") {
                text.strip_prefix("* ").unwrap_or(text)
            } else {
                text
            })
        })
}

pub fn decode(body: &str) -> &str {
    body.strip_prefix(ESCAPE)
        .filter(|literal| legacy_body(literal).is_some() || literal.starts_with(ESCAPE))
        .or_else(|| legacy_body(body))
        .unwrap_or(body)
}

pub fn text(file: &str, day: u32) -> String {
    let prefix = format!("{day:02} ");
    file.lines()
        .filter_map(|line| line.strip_prefix(&prefix))
        .map(decode)
        .filter(|body| !body.trim().is_empty())
        .collect::<Vec<_>>()
        .join(" / ")
}

pub fn replace(file: &str, day: u32, body: &str) -> String {
    let prefix = format!("{day:02} ");
    let matches = file.lines().filter_map(|line| line.strip_prefix(&prefix));
    let existing: Vec<_> = matches.collect();
    if !body.is_empty() && existing.len() == 1 && decode(existing[0]) == body {
        return file.to_owned();
    }
    let encoded = if body.starts_with(ESCAPE) || legacy_body(body).is_some() {
        format!("{prefix}{ESCAPE}{body}")
    } else {
        format!("{prefix}{body}")
    };
    let mut output = String::new();
    let mut found = false;
    for line in file.split_inclusive('\n') {
        if line.starts_with(&prefix) {
            if !found && !body.is_empty() {
                output.push_str(&encoded);
                if line.ends_with("\r\n") {
                    output.push_str("\r\n");
                } else if line.ends_with('\n') {
                    output.push('\n');
                }
            }
            found = true;
        } else {
            output.push_str(line);
        }
    }
    if !found && !body.is_empty() {
        if !output.is_empty() && !output.ends_with('\n') {
            output.push('\n');
        }
        output.push_str(&encoded);
        output.push('\n');
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_legacy_rows_and_rewrites_one_slot_preserving_other_bytes() {
        let month = "01 o * 中文\r\n-- . task\r\n\r\n01 x 日本語\n02 other";
        assert_eq!(text(month, 1), "中文 / 日本語");
        let updated = replace(month, 1, "- literal");
        assert_eq!(updated, "01 \\ - literal\r\n-- . task\r\n\r\n02 other");
        assert_eq!(text(&updated, 1), "- literal");
        assert_eq!(replace(&updated, 1, ""), "-- . task\r\n\r\n02 other");
        assert_eq!(
            replace(month, 3, "\\ escape"),
            format!("{month}\n03 \\ \\ escape\n")
        );
        assert_eq!(text("03 > legacy\n04 >literal", 3), "legacy");
        assert_eq!(text("03 > legacy\n04 >literal", 4), ">literal");
    }
}
