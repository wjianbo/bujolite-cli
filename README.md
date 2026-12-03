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

## Scriptable commands

```sh
bujo path
bujo add -- ". Read a book"
bujo add --date 2026-12-03 -- "- 中文 日本語"
bujo list --date 2026-12-03 --json
```

Dates default to local today. Pass one entry after `--`; markers are stored as supplied. Add exits successfully only after saving; list prints a JSON array. Both use the existing journal lock, so quit the TUI before calling them. See [shared journal format](docs/shared-journal.md).

## GitHub sync

Create a **separate private GitHub data repository** and initialize it with a README. Create a fine-grained personal access token restricted to that repository, with **Contents: Read and write**. Use the same repository on mobile and CLI. Journal files are stored as `journal/YYYY-MM-DD.txt` on its default branch.

Build BujoLite with Rust 1.89 or newer. The `bujo sync` command also requires Node.js 22 or newer. Quit the journal UI before syncing.

### DevTerm with SSH

Set the SSH URL of your **private data repository**. SSH does not report repository visibility, so check that the repository is private in GitHub before syncing. Git uses your existing SSH key and Git commit identity.

```bash
export BUJOLITE_GITHUB_SSH=git@github.com:OWNER/PRIVATE-JOURNAL.git
bujo sync
```

You can add the export to `~/.bashrc`. CLI SSH mode needs Git and takes precedence when the variable is set. Mobile still uses a token. SSH and API keep separate local sync history, so review any conflicting days on the first run after switching methods.

### DevTerm with a token

Unset `BUJOLITE_GITHUB_SSH` if previously set. In Bash:

```bash
export BUJOLITE_GITHUB_REPO=owner/private-journal
read -rsp "GitHub token: " BUJOLITE_GITHUB_TOKEN; echo
export BUJOLITE_GITHUB_TOKEN
bujo sync
unset BUJOLITE_GITHUB_TOKEN
```

You can keep writing offline. When both sides append to the same previously synced day, sync combines their additions. For overlapping edits, both copies stay in place and sync reports the date. Compare the local file and the GitHub copy, then use the same chosen or combined text in both to resolve it. An empty day is saved as an empty file. Removing a file outside BujoLite does not propagate a deletion.

## Status

Experimental MVP. Terminal fonts and external IMEs determine CJK display and input; native Rime integration, wrapping long entries, and printing are not implemented yet.

MIT licensed.
