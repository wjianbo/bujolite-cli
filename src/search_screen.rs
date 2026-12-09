use crate::{journal, search};
use ratatui::{
    crossterm::event::{KeyCode, KeyEvent, KeyModifiers},
    layout::{Constraint, Layout},
    style::{Modifier, Style},
    widgets::{HighlightSpacing, List, ListItem, ListState, Paragraph},
    Frame,
};
use std::path::{Path, PathBuf};
use unicode_segmentation::UnicodeSegmentation;

pub struct SearchScreen {
    root: PathBuf,
    sources: Vec<search::Source>,
    error: Option<String>,
    query: String,
    results: ListState,
    original: Option<(String, Vec<String>, ListState)>,
}

impl SearchScreen {
    pub fn new(root: &Path) -> Self {
        let (sources, error) = match search::scan(root) {
            Ok(sources) => (sources, None),
            Err(error) => (Vec::new(), Some(error.to_string())),
        };
        Self {
            root: root.to_owned(),
            sources,
            error,
            query: String::new(),
            results: ListState::default(),
            original: None,
        }
    }

    pub fn handle(&mut self, key: KeyEvent) -> bool {
        if let Some((_, lines, state)) = self.original.as_mut() {
            match key.code {
                KeyCode::Esc => self.original = None,
                KeyCode::Up | KeyCode::Char('k') => select(state, lines.len(), false),
                KeyCode::Down | KeyCode::Char('j') => select(state, lines.len(), true),
                _ => {}
            }
            return true;
        }
        match key.code {
            KeyCode::Esc => return false,
            KeyCode::Up | KeyCode::Down => {
                let count = search::find(&self.sources, &self.query).len();
                select(&mut self.results, count, key.code == KeyCode::Down);
            }
            KeyCode::Enter => {
                let Some(index) = self.results.selected() else {
                    return true;
                };
                let matches = search::find(&self.sources, &self.query);
                let Some(found) = matches.get(index) else {
                    return true;
                };
                match search::read(&self.root, &found.source.path) {
                    Ok(lines) if found.still_matches(&lines) => {
                        let state = ListState::default().with_selected(Some(found.line - 1));
                        self.original = Some((found.source.path.clone(), lines, state));
                    }
                    _ => {
                        self.error = Some(
                            "Source changed or could not be read. Reopen search to refresh.".into(),
                        )
                    }
                }
            }
            KeyCode::Backspace => {
                if let Some((index, _)) = self.query.grapheme_indices(true).next_back() {
                    self.query.truncate(index);
                    self.reset_selection();
                }
            }
            KeyCode::Char(ch)
                if !key
                    .modifiers
                    .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
            {
                self.query.push(ch);
                self.reset_selection();
            }
            _ => {}
        }
        true
    }

    fn reset_selection(&mut self) {
        self.results = ListState::default()
            .with_selected((!search::find(&self.sources, &self.query).is_empty()).then_some(0));
    }

    pub fn draw(&mut self, frame: &mut Frame) {
        let [header, body, footer] = Layout::vertical([
            Constraint::Length(1),
            Constraint::Min(0),
            Constraint::Length(1),
        ])
        .areas(frame.area());
        let width = body.width.saturating_sub(2);
        let (title, items, state, help) = if let Some((path, lines, state)) = self.original.as_mut()
        {
            (
                path.to_owned(),
                lines
                    .iter()
                    .map(|line| {
                        let display = if path.ends_with("/monthly.txt") {
                            if let Some(entry) = line.strip_prefix("-- ") {
                                journal::display(entry, width, body.height, false)
                            } else if let Some((day, entry)) =
                                line.split_once(' ').filter(|(day, _)| {
                                    day.len() == 2 && day.bytes().all(|byte| byte.is_ascii_digit())
                                })
                            {
                                let text = journal::wrap(
                                    crate::overview::decode(entry),
                                    width,
                                    body.height,
                                    false,
                                    3,
                                );
                                format!("{day} {text}")
                            } else {
                                line.clone()
                            }
                        } else {
                            journal::display(line, width, body.height, false)
                        };
                        ListItem::new(display)
                    })
                    .collect::<Vec<_>>(),
                state,
                "↑↓ navigate  Esc results",
            )
        } else {
            let matches = search::find(&self.sources, &self.query);
            let mut items: Vec<_> = matches
                .iter()
                .map(|found| {
                    let text = format!("{} · {}  {}", found.kind(), found.label(), found.text);
                    ListItem::new(journal::display(&text, width, body.height, false))
                })
                .collect();
            if let Some(error) = &self.error {
                frame.render_widget(
                    Paragraph::new(error.as_str()).wrap(ratatui::widgets::Wrap { trim: true }),
                    body,
                );
                items.clear();
            } else if items.is_empty() && !self.query.trim().is_empty() {
                items.push(ListItem::new("No matching entries"));
            }
            (
                format!("Search: {}", self.query),
                items,
                &mut self.results,
                "Type to search  ↑↓ select  Enter open  Esc close",
            )
        };
        frame.render_widget(
            Paragraph::new(title).style(Style::default().add_modifier(Modifier::BOLD)),
            header,
        );
        if !items.is_empty() {
            frame.render_stateful_widget(
                List::new(items)
                    .highlight_symbol("› ")
                    .highlight_spacing(HighlightSpacing::Always)
                    .highlight_style(Style::default().add_modifier(Modifier::REVERSED)),
                body,
                state,
            );
        }
        frame.render_widget(Paragraph::new(help), footer);
    }
}

fn select(state: &mut ListState, count: usize, forward: bool) {
    if count == 0 {
        return;
    }
    let index = state.selected().unwrap_or(0);
    state.select(Some(if forward {
        (index + 1).min(count - 1)
    } else {
        index.saturating_sub(1)
    }));
}
