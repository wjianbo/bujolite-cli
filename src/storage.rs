use chrono::{Datelike, NaiveDate};
use std::{
    fs,
    io::{self, Write},
    path::PathBuf,
};

pub fn root() -> io::Result<PathBuf> {
    std::env::var_os("BUJOLITE_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::data_local_dir().map(|p| p.join("bujolite").join("journal")))
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Set BUJOLITE_DIR"))
}

fn path(date: NaiveDate) -> io::Result<PathBuf> {
    migrate_flat(
        &format!("{date}.txt"),
        &date.format("%Y/%m/%d.txt").to_string(),
    )
}

fn migrate_flat(flat: &str, nested: &str) -> io::Result<PathBuf> {
    let root = root()?;
    let legacy = root.join(flat);
    let target = root.join(nested);
    if legacy.exists() {
        if target.exists() {
            if fs::read(&legacy)? != fs::read(&target)? {
                return Err(io::Error::other("Conflicting legacy journal file"));
            }
        } else {
            fs::create_dir_all(
                target
                    .parent()
                    .ok_or_else(|| io::Error::other("Invalid journal path"))?,
            )?;
            fs::hard_link(&legacy, &target)?;
        }
        fs::remove_file(&legacy)?;
    }
    Ok(target)
}

pub fn load(date: NaiveDate) -> io::Result<Vec<String>> {
    load_path(path(date)?)
}

fn month_path(year: i32, month: u32) -> io::Result<PathBuf> {
    if !(1..=9999).contains(&year) || !(1..=12).contains(&month) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "Invalid month"));
    }
    migrate_flat(
        &format!("{year:04}-{month:02}.txt"),
        &format!("{year:04}/{month:02}/monthly.txt"),
    )
}

pub fn load_month(year: i32, month: u32) -> io::Result<Vec<String>> {
    Ok(month_entries(&read_month(year, month)?))
}

pub fn read_month(year: i32, month: u32) -> io::Result<String> {
    read_text(&month_path(year, month)?)
}

pub fn month_entries(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| line.strip_prefix("-- ").map(str::to_owned))
        .collect()
}

pub fn save_overview(date: NaiveDate, body: &str) -> io::Result<()> {
    let path = month_path(date.year(), date.month())?;
    let original = read_text(&path)?;
    let updated = crate::overview::replace(&original, date.day(), body);
    if updated != original {
        write_atomic(path, &updated)?;
    }
    Ok(())
}

pub fn save_month(year: i32, month: u32, entries: &[String]) -> io::Result<()> {
    let path = month_path(year, month)?;
    let original = read_text(&path)?;
    let mut updated = String::new();
    let mut replacements = entries.iter();
    for line in original.split_inclusive('\n') {
        if line.starts_with("-- ") {
            if let Some(replacement) = replacements.next() {
                let ending = if line.ends_with("\r\n") {
                    "\r\n"
                } else if line.ends_with('\n') {
                    "\n"
                } else {
                    ""
                };
                updated.push_str("-- ");
                updated.push_str(replacement);
                updated.push_str(ending);
            }
        } else {
            updated.push_str(line);
        }
    }
    for replacement in replacements {
        if !updated.is_empty() && !updated.ends_with('\n') {
            updated.push('\n');
        }
        updated.push_str("-- ");
        updated.push_str(replacement);
        updated.push('\n');
    }
    if updated != original {
        write_atomic(path, &updated)?;
    }
    Ok(())
}

fn load_path(path: PathBuf) -> io::Result<Vec<String>> {
    Ok(read_text(&path)?
        .lines()
        .filter(|line| !line.is_empty())
        .map(str::to_owned)
        .collect())
}

fn read_text(path: &std::path::Path) -> io::Result<String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e),
    }
}

pub fn save(date: NaiveDate, lines: &[String]) -> io::Result<()> {
    let mut text = lines.join("\n");
    if !lines.is_empty() {
        text.push('\n');
    }
    write_atomic(path(date)?, &text)
}

fn write_atomic(path: PathBuf, text: &str) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("Invalid journal path"))?;
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(text.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}
