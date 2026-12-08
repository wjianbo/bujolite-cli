mod commands;
mod journal;
mod search;
mod search_screen;
mod storage;

use chrono::{Datelike, Days, Local};
use ratatui::crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use ratatui::{
    layout::{Constraint, Layout},
    style::{Color, Modifier, Style},
    widgets::{HighlightSpacing, List, ListItem, ListState, Paragraph},
    DefaultTerminal, Frame,
};
use std::{
    io,
    time::{Duration, Instant},
};
use unicode_segmentation::UnicodeSegmentation;

fn main() -> io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if matches!(args.first().map(String::as_str), Some("--help" | "-h")) {
        println!("BujoLite CLI\nUsage: bujo [sync | path | add [--date YYYY-MM-DD] -- TEXT | list [--date YYYY-MM-DD] --json]\n\n  bujo future add --year YYYY --month MM -- TEXT\n  bujo future list --year YYYY --json\n  bujo search -- QUERY\nBUJOLITE_DIR sets the journal directory.");
        return Ok(());
    }
    let root = storage::root()?;
    let command = commands::parse(&args)?;
    if matches!(&command, commands::Command::Path) {
        println!("{}", root.display());
        return Ok(());
    }
    if let commands::Command::Search(query) = &command {
        use std::io::Write;
        let sources = search::scan(&root)?;
        let mut out = io::stdout().lock();
        for found in search::find(&sources, query) {
            writeln!(
                out,
                "{}:{}\t{}\t{}\t{}",
                found.source.path,
                found.line,
                found.kind(),
                found.label(),
                found.text
            )?;
        }
        return Ok(());
    }
    std::fs::create_dir_all(&root)?;
    let lock = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join(".bujolite.lock"))?;
    lock.try_lock()
        .map_err(|error| io::Error::other(format!("Unable to lock the journal: {error}")))?;
    if matches!(&command, commands::Command::Sync) {
        let status = std::process::Command::new("node")
            .arg("-e")
            .arg(concat!(
                include_str!("github-sync.js"),
                include_str!("github-sync-ssh.js"),
                include_str!("github-sync-store.js"),
                include_str!("github-sync-cli.js")
            ))
            .arg(root)
            .status()
            .map_err(|error| {
                io::Error::other(format!("Sync needs Node.js 22 or newer: {error}"))
            })?;
        drop(lock);
        std::process::exit(status.code().unwrap_or(1));
    }
    if commands::execute(command)? {
        return Ok(());
    }
    let mut terminal = ratatui::try_init()?;
    let result = run(&mut terminal, &root);
    ratatui::restore();
    result
}

fn run(terminal: &mut DefaultTerminal, root: &std::path::Path) -> io::Result<()> {
    let mut search: Option<search_screen::SearchScreen> = None;
    let mut date = Local::now().date_naive();
    let mut yearly = false;
    let mut daily_date = date;
    let mut lines = storage::load(date)?;
    let mut state = ListState::default();
    if !lines.is_empty() {
        state.select(Some(0));
    }
    let mut draft: Option<String> = None;
    let mut edit: Option<usize> = None;
    let mut insert_at = lines.len();
    let mut pending_delete = None;
    let mut next_draw = Instant::now();
    loop {
        // Wait briefly for input between frames. Crossterm's Unix TTY source
        // skips even buffered input for a zero-length poll.
        let until_draw = next_draw.saturating_duration_since(Instant::now());
        if until_draw.is_zero() || !event::poll(until_draw)? {
            terminal.draw(|f| {
                if let Some(search) = search.as_mut() {
                    search.draw(f);
                    return;
                }
                draw(
                    f,
                    if yearly {
                        format!("{} YEAR / {:02}", date.year(), date.month())
                    } else {
                        date.to_string()
                    },
                    &lines,
                    &mut state,
                    draft.as_deref().map(|text| (text, edit, insert_at)),
                    pending_delete.is_some(),
                    yearly,
                )
            })?;
            next_draw = Instant::now() + Duration::from_millis(16);
        }
        match event::read()? {
            Event::Key(key) if key.kind != KeyEventKind::Release => {
                if key.modifiers.contains(KeyModifiers::CONTROL) && key.code == KeyCode::Char('c') {
                    break;
                }
                if let Some(screen) = search.as_mut() {
                    if !screen.handle(key) {
                        search = None;
                    }
                    continue;
                }
                if let Some(input) = draft.as_mut() {
                    match key.code {
                        KeyCode::Esc => {
                            draft = None;
                            edit = None;
                        }
                        KeyCode::Backspace => {
                            if let Some((i, _)) = input.grapheme_indices(true).next_back() {
                                input.truncate(i);
                            }
                        }
                        KeyCode::Enter => {
                            let value = input.trim_end().to_owned();
                            if journal::is_empty_entry(&value) {
                                draft = None;
                                edit = None;
                                continue;
                            }
                            if yearly && !journal::is_marked_entry(&value) {
                                continue;
                            }
                            if let Some(i) = edit.take() {
                                lines[i] = value;
                                draft = None;
                            } else {
                                let prefix = journal::continuation(&value);
                                lines.insert(insert_at, value);
                                state.select(Some(insert_at));
                                insert_at += 1;
                                draft = Some(prefix);
                            }
                            save_view(date, yearly, &lines)?;
                        }
                        KeyCode::Char(c)
                            if !key
                                .modifiers
                                .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
                        {
                            input.push(c)
                        }
                        _ => {}
                    }
                    continue;
                }
                if let Some(index) = pending_delete {
                    if key.kind == KeyEventKind::Press {
                        match key.code {
                            KeyCode::Char('y') => {
                                lines.remove(index);
                                save_view(date, yearly, &lines)?;
                                state
                                    .select(lines.len().checked_sub(1).map(|last| index.min(last)));
                                pending_delete = None;
                            }
                            KeyCode::Char('n') | KeyCode::Esc => pending_delete = None,
                            _ => {}
                        }
                    }
                    continue;
                }
                match key.code {
                    KeyCode::Char('/') => search = Some(search_screen::SearchScreen::new(root)),
                    KeyCode::Char('f') => {
                        if yearly {
                            date = daily_date;
                        } else {
                            daily_date = date;
                            let today = Local::now().date_naive();
                            date = today.with_day(1).unwrap_or(today);
                        }
                        yearly = !yearly;
                        lines = load_view(date, yearly)?;
                        state = ListState::default();
                        if !lines.is_empty() {
                            state.select(Some(0));
                        }
                    }
                    KeyCode::Char('d') if key.kind == KeyEventKind::Press => {
                        pending_delete = state.selected();
                    }
                    KeyCode::Char('q') => break,
                    KeyCode::Char('a') => {
                        insert_at = state.selected().map_or(lines.len(), |i| i + 1);
                        draft = Some(if yearly {
                            ". ".to_owned()
                        } else {
                            String::new()
                        });
                    }
                    KeyCode::Char('e') => {
                        if let Some(i) = state.selected() {
                            edit = Some(i);
                            draft = Some(lines[i].clone());
                        }
                    }
                    KeyCode::Char(' ' | '*') => {
                        if let Some(i) = state.selected() {
                            let value = match key.code {
                                KeyCode::Char('*') => journal::toggle_importance(&lines[i]),
                                _ => journal::toggle(&lines[i]),
                            };
                            if let Some(value) = value {
                                lines[i] = value;
                                save_view(date, yearly, &lines)?;
                            }
                        }
                    }
                    KeyCode::Down | KeyCode::Char('j') => {
                        if !lines.is_empty() {
                            state.select(Some(
                                state.selected().map_or(0, |i| (i + 1).min(lines.len() - 1)),
                            ));
                        }
                    }
                    KeyCode::Up | KeyCode::Char('k') => {
                        if !lines.is_empty() {
                            state.select(Some(state.selected().unwrap_or(0).saturating_sub(1)));
                        }
                    }
                    KeyCode::Left | KeyCode::Right | KeyCode::Char('t') => {
                        if key.code == KeyCode::Char('t') {
                            yearly = false;
                        }
                        date = match key.code {
                            KeyCode::Left if yearly => date
                                .checked_sub_months(chrono::Months::new(1))
                                .unwrap_or(date),
                            KeyCode::Right if yearly => date
                                .checked_add_months(chrono::Months::new(1))
                                .unwrap_or(date),
                            KeyCode::Left => date.checked_sub_days(Days::new(1)).unwrap_or(date),
                            KeyCode::Right => date.checked_add_days(Days::new(1)).unwrap_or(date),
                            _ => Local::now().date_naive(),
                        };
                        lines = load_view(date, yearly)?;
                        state = ListState::default();
                        if !lines.is_empty() {
                            state.select(Some(0));
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn load_view(date: chrono::NaiveDate, yearly: bool) -> io::Result<Vec<String>> {
    if yearly {
        storage::load_month(date.year(), date.month())
    } else {
        storage::load(date)
    }
}

fn save_view(date: chrono::NaiveDate, yearly: bool, lines: &[String]) -> io::Result<()> {
    if yearly {
        storage::save_month(date.year(), date.month(), lines)
    } else {
        storage::save(date, lines)
    }
}

fn draw(
    f: &mut Frame,
    date: String,
    lines: &[String],
    state: &mut ListState,
    draft: Option<(&str, Option<usize>, usize)>,
    confirming_delete: bool,
    yearly: bool,
) {
    let [header, body, footer] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Min(0),
        Constraint::Length(1),
    ])
    .areas(f.area());
    f.render_widget(
        Paragraph::new(format!("BUJOLITE  /  {date}")).style(
            Style::default()
                .fg(Color::Green)
                .add_modifier(Modifier::BOLD),
        ),
        header,
    );
    let entry_width = body.width.saturating_sub(2);
    let mut items: Vec<ListItem> = lines
        .iter()
        .map(|s| {
            let item = ListItem::new(journal::display(s, entry_width, body.height, false));
            if s.starts_with("x ") {
                item.style(Style::default().add_modifier(Modifier::DIM))
            } else {
                item
            }
        })
        .collect();
    let mut editing_state = state.clone();
    if let Some((text, edit, insert_at)) = draft {
        let index = edit.unwrap_or(insert_at);
        let item = ListItem::new(journal::display(text, entry_width, body.height, true))
            .style(Style::default().fg(Color::Green));
        if edit.is_some() {
            items[index] = item;
        } else {
            items.insert(index, item);
        }
        editing_state.select(Some(index));
    }
    let list = List::new(items)
        .highlight_symbol("› ")
        .highlight_spacing(HighlightSpacing::Always)
        .highlight_style(Style::default().add_modifier(Modifier::REVERSED));
    if draft.is_some() {
        f.render_stateful_widget(list, body, &mut editing_state);
    } else {
        f.render_stateful_widget(list, body, state);
    }
    let help = if confirming_delete {
        "Delete selected entry?  y yes  n cancel"
    } else if draft.is_some() {
        "Enter save • Esc cancel • Backspace erase"
    } else if yearly {
        "a add  e edit  d delete  Space done  * star  ←→ month  / search  f day  t today  q quit"
    } else {
        "a add  e edit  d delete  Space done  * star  ↑↓ select  ←→ date  / search  f yearly  t today  q quit"
    };
    f.render_widget(
        Paragraph::new(help).style(Style::default().add_modifier(Modifier::DIM)),
        footer,
    );
}
