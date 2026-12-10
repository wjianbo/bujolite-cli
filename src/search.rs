use chrono::NaiveDate;
use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[derive(Clone, Copy)]
enum Log {
    Daily,
    Monthly,
    Future,
    Collection,
}

impl Log {
    fn name(self) -> &'static str {
        match self {
            Self::Daily => "Daily",
            Self::Monthly => "Monthly",
            Self::Future => "Future",
            Self::Collection => "Collection",
        }
    }
}

pub struct Source {
    pub path: String,
    lines: Vec<String>,
    log: Log,
    label: String,
    archive: bool,
}

#[derive(Clone, Copy)]
pub struct Match<'a> {
    pub source: &'a Source,
    pub line: usize,
    log: Log,
    date: &'a str,
    day: Option<&'a str>,
    pub text: &'a str,
}

impl Match<'_> {
    pub fn kind(&self) -> &'static str {
        self.log.name()
    }

    pub fn still_matches(&self, lines: &[String]) -> bool {
        lines.get(self.line - 1) == self.source.lines.get(self.line - 1)
    }

    pub fn label(&self) -> String {
        self.day.map_or_else(
            || self.date.to_owned(),
            |day| format!("{}-{day}", self.date),
        )
    }
}

fn files(dir: &Path) -> io::Result<Vec<(String, bool)>> {
    let list = match fs::read_dir(dir) {
        Ok(list) => list,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut names = Vec::new();
    for entry in list {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() || kind.is_file() {
            if let Ok(name) = entry.file_name().into_string() {
                names.push((name, kind.is_dir()));
            }
        }
    }
    names.sort();
    Ok(names)
}

fn digits(text: &str, count: usize) -> bool {
    text.len() == count && text.bytes().all(|b| b.is_ascii_digit())
}

fn collection(name: &str) -> bool {
    (1..=80).contains(&name.len())
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b' ' | b'_' | b'-'))
}

fn date_key(text: &str) -> bool {
    NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .is_ok_and(|date| text.len() == 10 && !text.starts_with("0000") && date.to_string() == text)
}

fn source(path: String, key: &str, lines: Vec<String>) -> Option<Source> {
    let (log, label, archive) = if let Some(name) = key.strip_prefix("collections/") {
        if !collection(name) {
            return None;
        }
        (Log::Collection, name.to_owned(), false)
    } else if let Some(year) = key.strip_suffix("-future") {
        if !date_key(&format!("{year}-01-01")) {
            return None;
        }
        (Log::Future, year.to_owned(), true)
    } else if date_key(key) {
        (Log::Daily, key.to_owned(), false)
    } else if date_key(&format!("{key}-01")) {
        (Log::Monthly, key.to_owned(), false)
    } else {
        return None;
    };
    Some(Source {
        path,
        lines,
        log,
        label,
        archive,
    })
}

fn candidates(root: &Path) -> io::Result<Vec<(String, String)>> {
    let mut paths = Vec::new();
    for (name, dir) in files(root)? {
        if !dir {
            if let Some(key) = name.strip_suffix(".txt") {
                paths.push((name.clone(), key.to_owned()));
            }
        } else if name == "collections" {
            for (file, dir) in files(&root.join(&name))? {
                if !dir {
                    if let Some(key) = file.strip_suffix(".txt") {
                        paths.push((format!("{name}/{file}"), format!("collections/{key}")));
                    }
                }
            }
        } else if digits(&name, 4) {
            for (month, dir) in files(&root.join(&name))? {
                if !dir && month == "future.txt" {
                    paths.push((format!("{name}/{month}"), format!("{name}-future")));
                } else if dir && digits(&month, 2) {
                    for (file, dir) in files(&root.join(&name).join(&month))? {
                        if !dir {
                            if let Some(day) = file.strip_suffix(".txt") {
                                let key = if day == "monthly" {
                                    format!("{name}-{month}")
                                } else if digits(day, 2) {
                                    format!("{name}-{month}-{day}")
                                } else {
                                    continue;
                                };
                                paths.push((format!("{name}/{month}/{file}"), key));
                            }
                        }
                    }
                }
            }
        }
    }
    // Canonical paths precede flat copies. Keep both if their contents differ.
    paths.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then_with(|| b.0.contains('/').cmp(&a.0.contains('/')))
    });
    Ok(paths)
}

pub fn scan(root: &Path) -> io::Result<Vec<Source>> {
    let mut sources: Vec<Source> = Vec::new();
    for (path, key) in candidates(root)? {
        let Some(mut next) = source(path, &key, Vec::new()) else {
            continue;
        };
        next.lines = read(root, &next.path)?;
        if sources.last().is_some_and(|prev| {
            prev.path.contains('/')
                && !next.path.contains('/')
                && prev.label == next.label
                && prev.lines == next.lines
                && prev.archive == next.archive
        }) {
            continue;
        }
        sources.push(next);
    }
    Ok(sources)
}

pub fn read(root: &Path, relative: &str) -> io::Result<Vec<String>> {
    let path: PathBuf = root.join(relative);
    let text = fs::read_to_string(&path)
        .map_err(|e| io::Error::new(e.kind(), format!("{relative}: {e}")))?;
    Ok(text.lines().map(str::to_owned).collect())
}

fn fold(text: &str) -> String {
    // Lowercase each scalar, independent of its neighbors and system locale.
    text.chars()
        .flat_map(char::to_lowercase)
        .map(|ch| if ch == 'ς' { 'σ' } else { ch })
        .collect()
}

pub fn find<'a>(sources: &'a [Source], query: &str) -> Vec<Match<'a>> {
    let query = fold(query.trim());
    if query.is_empty() {
        return Vec::new();
    }
    sources
        .iter()
        .flat_map(|source| {
            let query = &query;
            source
                .lines
                .iter()
                .enumerate()
                .filter_map(move |(index, line)| {
                    let date = source.label.as_str();
                    let mut day = None;
                    let mut log = source.log;
                    let mut content = line.as_str();
                    if source.archive {
                        if let Some((month, entry)) = content.split_once(' ') {
                            if digits(month, 2) && ("01"..="12").contains(&month) {
                                day = Some(month);
                                content = entry;
                            }
                        }
                    } else if matches!(log, Log::Monthly) {
                        let (prefix, entry) = content.split_once(' ')?;
                        if prefix == "--" {
                            log = Log::Future;
                        } else if digits(prefix, 2) && date_key(&format!("{date}-{prefix}")) {
                            day = Some(prefix);
                        } else {
                            return None;
                        }
                        content = entry;
                    }
                    let text = if matches!(log, Log::Monthly) {
                        crate::overview::decode(content)
                    } else {
                        crate::journal::entry_body(content)
                    };
                    fold(text).contains(query).then_some(Match {
                        source,
                        line: index + 1,
                        log,
                        date,
                        day,
                        text,
                    })
                })
        })
        .collect()
}
