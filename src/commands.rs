use crate::storage;
use chrono::{Local, NaiveDate};
use std::io;

#[derive(Debug, PartialEq)]
pub enum Command {
    Tui,
    Sync,
    Path,
    Add(NaiveDate, String),
    List(NaiveDate),
    FutureAdd(u16, u8, String),
    FutureList(u16),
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
        "future" => return parse_future(&args[1..]),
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
            if text.contains(['\r', '\n', '\0'])
                || value.trim().is_empty()
                || [".", "x", "o", "-", "*", "<", ">"].contains(&value.trim())
            {
                return Err(invalid("Expected one nonempty entry, not a bare marker"));
            }
            Ok(Command::Add(date, value.to_owned()))
        }
        ("list", [flag]) if flag == "--json" => Ok(Command::List(date)),
        _ => Err(invalid("See bujo --help")),
    }
}

fn parse_future(args: &[String]) -> io::Result<Command> {
    let year = |value: &str| -> io::Result<u16> {
        let n = value.parse::<u16>().map_err(|_| invalid("Expected YYYY"))?;
        if value.len() != 4 || format!("{n:04}") != value || n == 0 {
            return Err(invalid("Expected YYYY"));
        }
        Ok(n)
    };
    match args {
        [action, flag, value, json] if action == "list" && flag == "--year" && json == "--json" => {
            Ok(Command::FutureList(year(value)?))
        }
        [action, flag, value, month_flag, month, separator, text]
            if action == "add"
                && flag == "--year"
                && month_flag == "--month"
                && separator == "--" =>
        {
            let m = month
                .parse::<u8>()
                .map_err(|_| invalid("Expected month 01–12"))?;
            if !(1..=12).contains(&m) || format!("{m:02}") != *month {
                return Err(invalid("Expected month 01–12"));
            }
            let body = text.trim_end();
            if text.contains(['\r', '\n', '\0'])
                || !matches!(
                    body.as_bytes().get(..2),
                    Some(b". " | b"x " | b"o " | b"- " | b"* ")
                )
                || body.get(2..).is_none_or(|s| s.trim().is_empty())
            {
                return Err(invalid("Expected one marked entry"));
            }
            Ok(Command::FutureAdd(year(value)?, m, body.to_owned()))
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
        Command::List(date) => {
            let lines = storage::load(date)?;
            let stdout = io::stdout();
            let mut out = stdout.lock();
            serde_json::to_writer(&mut out, &lines).map_err(io::Error::other)?;
            use std::io::Write;
            writeln!(out)?;
            Ok(true)
        }
        Command::FutureAdd(year, month, text) => {
            let mut lines = storage::load_future(year)?;
            lines.push(format!("{month:02} {text}"));
            storage::save_future(year, &lines)?;
            Ok(true)
        }
        Command::FutureList(year) => {
            let lines = storage::load_future(year)?;
            let stdout = io::stdout();
            let mut out = stdout.lock();
            serde_json::to_writer(&mut out, &lines).map_err(io::Error::other)?;
            use std::io::Write;
            writeln!(out)?;
            Ok(true)
        }
        Command::Tui => Ok(false),
        _ => Err(invalid("Command must be handled before execution")),
    }
}
