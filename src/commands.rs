use crate::storage;
use chrono::{Local, NaiveDate};
use std::io;

#[derive(Debug, PartialEq)]
pub enum Command {
    Tui,
    Sync,
    Path,
    Search(String),
    Add(NaiveDate, String),
    List(NaiveDate),
    YearlyAdd(i32, u32, String),
    YearlyList(i32),
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

pub fn parse(args: &[String]) -> io::Result<Command> {
    let Some(first) = args.first().map(String::as_str) else {
        return Ok(Command::Tui);
    };
    match first {
        "sync" if args.len() == 1 => return Ok(Command::Sync),
        "path" if args.len() == 1 => return Ok(Command::Path),
        "search" => match &args[1..] {
            [query] | [_, query] if args.len() == 2 || args[1] == "--" => {
                if query.trim().is_empty() || query.contains(['\r', '\n', '\0']) {
                    return Err(invalid("Expected one nonempty search query"));
                }
                return Ok(Command::Search(query.clone()));
            }
            _ => return Err(invalid("Usage: bujo search -- QUERY")),
        },
        "future" => return parse_yearly(&args[1..]),
        "add" | "list" => (),
        _ => return Err(invalid("Unknown command or arguments; see bujo --help")),
    }
    let mut rest = &args[1..];
    let mut date = Local::now().date_naive();
    if rest.first().map(String::as_str) == Some("--date") {
        let value = rest.get(1).ok_or_else(|| invalid("Missing date"))?;
        date = NaiveDate::parse_from_str(value, "%Y-%m-%d")
            .map_err(|_| invalid("Expected YYYY-MM-DD"))?;
        if date.format("%Y-%m-%d").to_string() != *value || value.len() != 10 {
            return Err(invalid("Expected YYYY-MM-DD"));
        }
        rest = &rest[2..];
    }
    match (first, rest) {
        ("add", [separator, text]) if separator == "--" => {
            let value = text.trim_end();
            if text.contains(['\r', '\n', '\0']) || crate::journal::is_empty_entry(value) {
                return Err(invalid("Expected one nonempty entry, not a bare marker"));
            }
            Ok(Command::Add(date, value.to_owned()))
        }
        ("list", [flag]) if flag == "--json" => Ok(Command::List(date)),
        _ => Err(invalid("See bujo --help")),
    }
}

fn parse_yearly(args: &[String]) -> io::Result<Command> {
    let year = |value: &str| -> io::Result<i32> {
        let n = value.parse::<i32>().map_err(|_| invalid("Expected YYYY"))?;
        if value.len() != 4 || format!("{n:04}") != value || !(1..=9999).contains(&n) {
            return Err(invalid("Expected YYYY"));
        }
        Ok(n)
    };
    match args {
        [action, flag, value, json] if action == "list" && flag == "--year" && json == "--json" => {
            Ok(Command::YearlyList(year(value)?))
        }
        [action, flag, value, month_flag, month, separator, text]
            if action == "add"
                && flag == "--year"
                && month_flag == "--month"
                && separator == "--" =>
        {
            let m = month
                .parse::<u32>()
                .map_err(|_| invalid("Expected month 01–12"))?;
            if !(1..=12).contains(&m) || format!("{m:02}") != *month {
                return Err(invalid("Expected month 01–12"));
            }
            let body = text.trim_end();
            if text.contains(['\r', '\n', '\0']) || !crate::journal::is_marked_entry(body) {
                return Err(invalid("Expected one marked entry"));
            }
            Ok(Command::YearlyAdd(year(value)?, m, body.to_owned()))
        }
        _ => Err(invalid("See bujo --help")),
    }
}

// Called while main holds the journal lock.
pub fn execute(command: Command) -> io::Result<bool> {
    match command {
        Command::Add(date, text) => {
            let mut lines = storage::load(date)?;
            lines.push(text);
            storage::save(date, &lines)?;
            Ok(true)
        }
        Command::List(date) => write_list(&storage::load(date)?),
        Command::YearlyAdd(year, month, text) => {
            let mut lines = storage::load_month(year, month)?;
            lines.push(text);
            storage::save_month(year, month, &lines)?;
            Ok(true)
        }
        Command::YearlyList(year) => {
            let mut lines = Vec::new();
            for month in 1..=12 {
                lines.extend(
                    storage::load_month(year, month)?
                        .into_iter()
                        .map(|entry| format!("{month:02} {entry}")),
                );
            }
            write_list(&lines)
        }
        Command::Tui => Ok(false),
        _ => Err(invalid("Command must be handled before execution")),
    }
}

fn write_list(lines: &[String]) -> io::Result<bool> {
    use std::io::Write;

    let stdout = io::stdout();
    let mut out = stdout.lock();
    serde_json::to_writer(&mut out, lines).map_err(io::Error::other)?;
    writeln!(out)?;
    Ok(true)
}
