use chrono::NaiveDate;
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
    let root = root()?;
    let legacy = root.join(format!("{date}.txt"));
    let target = root.join(date.format("%Y/%m/%d.txt").to_string());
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

pub fn future_path(year: u16) -> io::Result<PathBuf> {
    if !(1..=9999).contains(&year) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "Invalid year"));
    }
    Ok(root()?.join(format!("{year:04}/future.txt")))
}

pub fn load_future(year: u16) -> io::Result<Vec<String>> {
    load_path(future_path(year)?)
}

pub fn save_future(year: u16, lines: &[String]) -> io::Result<()> {
    save_path(future_path(year)?, lines)
}

fn load_path(path: PathBuf) -> io::Result<Vec<String>> {
    match fs::read_to_string(path) {
        Ok(s) => Ok(s
            .lines()
            .filter(|line| !line.is_empty())
            .map(str::to_owned)
            .collect()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e),
    }
}

pub fn save(date: NaiveDate, lines: &[String]) -> io::Result<()> {
    save_path(path(date)?, lines)
}

fn save_path(path: PathBuf, lines: &[String]) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("Invalid journal path"))?;
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    for line in lines {
        writeln!(file, "{line}")?;
    }
    file.as_file().sync_all()?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}
