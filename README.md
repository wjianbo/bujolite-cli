# BujoLite CLI

Less app. More journal.

A lightweight, plain-text bullet journal for your terminal. Early experimental version, built in Rust with Ratatui.

## Run from source

Install a current stable Rust toolchain (https://rustup.rs), then:

```sh
cargo run
# or install the bujo command
cargo install --path .
bujo
```

Press **a** to add a line, **Enter** to save and continue, **Esc** to cancel. Use **e** to edit a selected entry, **d** to delete it (**y** to confirm, **n** or **Esc** to cancel), **Space** to toggle a task, **Up/Down** to select, **Left/Right** to change date, **t** to return to today, **q** to quit. Entries are saved immediately on submission.

## File format

UTF-8 text, one file per day (YYYY-MM-DD.txt):

```text
. Read a book
x Make coffee
o Tennis practice
- A thought
* Important
```

Set BUJOLITE_DIR to choose the journal folder. Otherwise the platform-local data directory under bujolite/journal is used. Do not run multiple writers against the same journal simultaneously.

## Status

Experimental MVP. Terminal fonts and external IMEs determine CJK display and input; native Rime integration, wrapping long entries, printing, synchronization, and mobile integration are not implemented yet. 

MIT licensed.
