mod commands;
mod journal;
mod overview;
mod search;
mod search_screen;
mod storage;

use chrono::{Datelike, Days, Local, Months, NaiveDate};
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

#[derive(Clone, Copy, PartialEq)]
enum View {
    Daily,
    Monthly,
    Yearly,
}

#[derive(Clone, Copy)]
enum EditTarget {
    Entry(usize),
    Insert(usize),
    Overview(NaiveDate),
}

struct Draft {
    text: String,
    target: EditTarget,
}

struct Log {
    entries: Vec<String>,
    calendar: Vec<(NaiveDate, String)>,
    overview: String,
}

impl Log {
    fn load(date: NaiveDate, view: View) -> io::Result<Self> {
        let month = storage::read_month(date.year(), date.month())?;
        let mut log = Self {
            entries: Vec::new(),
            calendar: Vec::new(),
            overview: String::new(),
        };
        match view {
            View::Daily => {
                log.entries = storage::load(date)?;
                log.overview = overview::text(&month, date.day());
            }
            View::Monthly => {
                log.entries = storage::month_entries(&month);
                log.calendar = (1..=31)
                    .map_while(|day| date.with_day(day))
                    .map(|day| (day, overview::text(&month, day.day())))
                    .collect();
            }
            View::Yearly => log.entries = storage::month_entries(&month),
        }
        Ok(log)
    }

    fn initial_selection(&self, date: NaiveDate) -> ListState {
        ListState::default().with_selected(if !self.calendar.is_empty() {
            Some(date.day0() as usize)
        } else {
            (!self.entries.is_empty()).then_some(0)
        })
    }

    fn save_entries(&self, date: NaiveDate, view: View) -> io::Result<()> {
        if view == View::Daily {
            storage::save(date, &self.entries)
        } else {
            storage::save_month(date.year(), date.month(), &self.entries)
        }
    }

    fn save_overview(&mut self, date: NaiveDate, body: String) -> io::Result<()> {
        storage::save_overview(date, &body)?;
        if let Some((_, saved)) = self.calendar.get_mut(date.day0() as usize) {
            *saved = body;
        } else {
            self.overview = body;
        }
        Ok(())
    }

    fn len(&self) -> usize {
        self.calendar.len() + self.entries.len()
    }
}

fn run(terminal: &mut DefaultTerminal, root: &std::path::Path) -> io::Result<()> {
    let mut search: Option<search_screen::SearchScreen> = None;
    let mut date = Local::now().date_naive();
    let mut view = View::Daily;
    let mut before_yearly = (view, date);
    let mut log = Log::load(date, view)?;
    let mut state = log.initial_selection(date);
    let mut draft: Option<Draft> = None;
    let mut pending_delete: Option<EditTarget> = None;
    let mut next_draw = Instant::now();
    loop {
        // Crossterm's Unix TTY source skips buffered input for a zero-length poll.
        let until_draw = next_draw.saturating_duration_since(Instant::now());
        if until_draw.is_zero() || !event::poll(until_draw)? {
            terminal.draw(|f| {
                if let Some(search) = search.as_mut() {
                    search.draw(f);
                } else {
                    draw(
                        f,
                        (view, date),
                        &log,
                        &mut state,
                        draft.as_ref(),
                        pending_delete.is_some(),
                    );
                }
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
                        KeyCode::Esc => draft = None,
                        KeyCode::Backspace => {
                            if let Some((i, _)) = input.text.grapheme_indices(true).next_back() {
                                input.text.truncate(i);
                            }
                        }
                        KeyCode::Enter => {
                            let value = input.text.trim_end().to_owned();
                            if let EditTarget::Overview(day) = input.target {
                                log.save_overview(day, value)?;
                                draft = None;
                                continue;
                            }
                            if journal::is_empty_entry(&value) {
                                draft = None;
                                continue;
                            }
                            if view != View::Daily && !journal::is_marked_entry(&value) {
                                continue;
                            }
                            match input.target {
                                EditTarget::Entry(index) => {
                                    log.entries[index] = value;
                                    draft = None;
                                }
                                EditTarget::Insert(index) => {
                                    input.text = journal::continuation(&value);
                                    log.entries.insert(index, value);
                                    state.select(Some(log.calendar.len() + index));
                                    input.target = EditTarget::Insert(index + 1);
                                }
                                EditTarget::Overview(_) => unreachable!(),
                            }
                            log.save_entries(date, view)?;
                        }
                        KeyCode::Char(c)
                            if !key
                                .modifiers
                                .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
                        {
                            input.text.push(c);
                        }
                        _ => {}
                    }
                    continue;
                }
                if let Some(target) = pending_delete {
                    if key.kind == KeyEventKind::Press {
                        match key.code {
                            KeyCode::Char('y') => {
                                match target {
                                    EditTarget::Entry(index) => {
                                        log.entries.remove(index);
                                        log.save_entries(date, view)?;
                                        state.select(
                                            log.len()
                                                .checked_sub(1)
                                                .map(|last| (log.calendar.len() + index).min(last)),
                                        );
                                    }
                                    EditTarget::Overview(day) => {
                                        log.save_overview(day, String::new())?
                                    }
                                    EditTarget::Insert(_) => unreachable!(),
                                }
                                pending_delete = None;
                            }
                            KeyCode::Char('n') | KeyCode::Esc => pending_delete = None,
                            _ => {}
                        }
                    }
                    continue;
                }

                let selected = state.selected();
                let selected_day = selected.and_then(|index| log.calendar.get(index));
                let selected_entry =
                    selected.and_then(|index| index.checked_sub(log.calendar.len()));
                let next_view = match key.code {
                    KeyCode::Char('/') => {
                        search = Some(search_screen::SearchScreen::new(root));
                        None
                    }
                    KeyCode::Char('m') if view == View::Monthly => {
                        Some((View::Daily, selected_day.map_or(date, |(day, _)| *day)))
                    }
                    KeyCode::Char('m') => Some((View::Monthly, date)),
                    KeyCode::Enter => selected_day.map(|(day, _)| (View::Daily, *day)),
                    KeyCode::Char('f') if view == View::Yearly => Some(before_yearly),
                    KeyCode::Char('f') => {
                        before_yearly = (view, date);
                        let today = Local::now().date_naive();
                        Some((View::Yearly, today.with_day(1).unwrap_or(today)))
                    }
                    KeyCode::Char('d') if key.kind == KeyEventKind::Press => {
                        pending_delete = selected_day
                            .filter(|(_, text)| !text.is_empty())
                            .map(|(day, _)| EditTarget::Overview(*day))
                            .or_else(|| selected_entry.map(EditTarget::Entry));
                        None
                    }
                    KeyCode::Char('q') => break,
                    KeyCode::Char('a') => {
                        let index = selected_entry.map_or(log.entries.len(), |i| i + 1);
                        draft = Some(Draft {
                            text: if view == View::Daily {
                                String::new()
                            } else {
                                ". ".to_owned()
                            },
                            target: EditTarget::Insert(index),
                        });
                        None
                    }
                    KeyCode::Char('e') => {
                        draft = if let Some((day, text)) = selected_day {
                            Some(Draft {
                                text: text.clone(),
                                target: EditTarget::Overview(*day),
                            })
                        } else {
                            selected_entry.map(|index| Draft {
                                text: log.entries[index].clone(),
                                target: EditTarget::Entry(index),
                            })
                        };
                        None
                    }
                    KeyCode::Char('o') if view == View::Daily && !log.overview.is_empty() => {
                        draft = Some(Draft {
                            text: log.overview.clone(),
                            target: EditTarget::Overview(date),
                        });
                        None
                    }
                    KeyCode::Char(' ' | '*') => {
                        if let Some(index) = selected_entry {
                            let entry = &log.entries[index];
                            let value = if key.code == KeyCode::Char('*') {
                                journal::toggle_importance(entry)
                            } else {
                                journal::toggle(entry)
                            };
                            if let Some(value) = value {
                                log.entries[index] = value;
                                log.save_entries(date, view)?;
                            }
                        }
                        None
                    }
                    KeyCode::Down | KeyCode::Char('j') => {
                        if log.len() > 0 {
                            state.select(Some(selected.map_or(0, |i| (i + 1).min(log.len() - 1))));
                        }
                        None
                    }
                    KeyCode::Up | KeyCode::Char('k') => {
                        if log.len() > 0 {
                            state.select(Some(selected.unwrap_or(0).saturating_sub(1)));
                        }
                        None
                    }
                    KeyCode::Tab if view == View::Monthly && !log.entries.is_empty() => {
                        state.select(Some(if selected_day.is_some() {
                            log.calendar.len()
                        } else {
                            date.day0() as usize
                        }));
                        None
                    }
                    KeyCode::Left | KeyCode::Right => {
                        let active_date = selected_day.map_or(date, |(day, _)| *day);
                        let next = match (view, key.code) {
                            (View::Daily, KeyCode::Left) => date.checked_sub_days(Days::new(1)),
                            (View::Daily, _) => date.checked_add_days(Days::new(1)),
                            (_, KeyCode::Left) => active_date.checked_sub_months(Months::new(1)),
                            (_, _) => active_date.checked_add_months(Months::new(1)),
                        };
                        next.map(|next| (view, next))
                    }
                    KeyCode::Char('t') => Some((View::Daily, Local::now().date_naive())),
                    _ => None,
                };
                if let Some((next, day)) = next_view {
                    view = next;
                    date = day;
                    log = Log::load(date, view)?;
                    state = log.initial_selection(date);
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn draw(
    f: &mut Frame,
    (view, date): (View, NaiveDate),
    log: &Log,
    state: &mut ListState,
    draft: Option<&Draft>,
    confirming_delete: bool,
) {
    let [header, mut body, footer] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Min(0),
        Constraint::Length(1),
    ])
    .areas(f.area());
    let title = match view {
        View::Daily => date.to_string(),
        View::Monthly => date.format("%Y-%m").to_string(),
        View::Yearly => format!("{} YEAR / {:02}", date.year(), date.month()),
    };
    f.render_widget(
        Paragraph::new(format!("BUJOLITE  /  {title}")).style(
            Style::default()
                .fg(Color::Green)
                .add_modifier(Modifier::BOLD),
        ),
        header,
    );

    let overview_draft = draft.and_then(|input| match input.target {
        EditTarget::Overview(day) => Some((day, input.text.as_str())),
        _ => None,
    });
    if view == View::Daily
        && (!log.overview.is_empty() || overview_draft.is_some())
        && body.height > 0
    {
        let text = overview_draft.map_or(log.overview.as_str(), |(_, text)| text);
        let summary = journal::wrap(text, body.width, body.height, overview_draft.is_some(), 0);
        let height = body.height.min(summary.lines().count() as u16);
        let [area, _, rest] = Layout::vertical([
            Constraint::Length(height),
            Constraint::Length(u16::from(body.height > height)),
            Constraint::Min(0),
        ])
        .areas(body);
        f.render_widget(
            Paragraph::new(summary).style(Style::default().add_modifier(Modifier::BOLD)),
            area,
        );
        body = rest;
    }

    let entry_width = body.width.saturating_sub(2);
    let mut items: Vec<ListItem> = log
        .calendar
        .iter()
        .map(|(day, text)| {
            let input = overview_draft.filter(|(active, _)| active == day);
            let summary = journal::wrap(
                input.map_or(text.as_str(), |(_, value)| value),
                entry_width,
                body.height,
                input.is_some(),
                3,
            );
            ListItem::new(format!("{:02} {summary}", day.day()))
        })
        .collect();
    items.extend(log.entries.iter().map(|text| {
        let item = ListItem::new(journal::display(text, entry_width, body.height, false));
        if text.starts_with("x ") {
            item.style(Style::default().add_modifier(Modifier::DIM))
        } else {
            item
        }
    }));
    let mut editing_state = state.clone();
    if let Some(input) = draft {
        let item = ListItem::new(journal::display(
            &input.text,
            entry_width,
            body.height,
            true,
        ))
        .style(Style::default().fg(Color::Green));
        match input.target {
            EditTarget::Entry(index) => items[log.calendar.len() + index] = item,
            EditTarget::Insert(index) => {
                let position = log.calendar.len() + index;
                items.insert(position, item);
                editing_state.select(Some(position));
            }
            EditTarget::Overview(_) => {}
        }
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
    } else if overview_draft.is_some() {
        "Enter save (empty deletes)  Esc cancel"
    } else if draft.is_some() {
        "Enter save • Esc cancel • Backspace erase"
    } else {
        match view {
            View::Daily if !log.overview.is_empty() => "o edit overview  m month  a add  e edit  d delete  ←→ date  / search",
            View::Daily => "a add  e edit  d delete  Space done  * star  ↑↓ select  ←→ date  / search  m month  f yearly  t today  q quit",
            View::Monthly => "e edit  Enter open day  Tab tasks  a add bullet  ←→ month  / search  f yearly",
            View::Yearly => "a add  e edit  d delete  Space done  * star  ←→ month  / search  f back  m month  t today  q quit",
        }
    };
    f.render_widget(
        Paragraph::new(help).style(Style::default().add_modifier(Modifier::DIM)),
        footer,
    );
}
