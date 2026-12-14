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

Press **a** to add a line, **Enter** to save and continue, **Esc** to cancel. Use **e** to edit a selected entry, **d** to delete it (**y** to confirm, **n** or **Esc** to cancel), **Space** to toggle a task, **`*`** to toggle importance, **Up/Down** to select, **Left/Right** to change date, **t** to return to today, **q** to quit. Entries are saved immediately on submission.

## File format

UTF-8 TXT (not Markdown), one file per day at `YYYY/MM/DD.txt` under the journal root:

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

## Global search

Press **/** and type to search all local Daily, Monthly, Yearly/Future, and Collection entries. Use **Up/Down** to select a result, **Enter** to see it in its original file, and **Esc** to go back. Search uses literal, case-insensitive text matching, including Chinese and Japanese. It works offline and opens the source in a read-only view.

For scripts, run `bujo search -- "your query"`. Each result includes its relative file path, one-based line number, log, date or collection, and matching text. No matches produce no output.

## Yearly Log

```sh
bujo future add --year 2027 --month 03 -- ". Prepare documents"
bujo future list --year 2027 --json
```

The historical future command name remains available for scripts. It edits the undated entries in YYYY/MM/monthly.txt and lists them in month order, keeping the two-digit month prefix in JSON. Dated Calendar summaries stay in the same month file. Press **f** in the TUI to switch between Daily Log and Yearly Log. Yearly Log opens at the current month. Left/Right changes the month, including across years. Press **f** again to restore the previous daily date, or **t** to return to today. The legacy Future Log archive is imported on the first successful sync with the upgraded clients. See the [shared journal contract](docs/shared-journal.md#unified-logs-and-legacy-future-log) for the upgrade order.

## GitHub sync

Create a **separate private GitHub data repository** and initialize it with a README. Create a fine-grained personal access token restricted to that repository, with **Contents: Read and write**. Use the same repository on mobile and CLI. Daily files are stored as `journal/YYYY/MM/DD.txt` on its default branch. Monthly files use `journal/YYYY/MM/monthly.txt`; collections use `collections/NAME.txt`. CLI sync preserves both formats, and the Yearly Log editor updates the undated monthly entries.

Build BujoLite with current stable Rust (the file lock requires at least Rust 1.89). The `bujo sync` command also requires Node.js 22 or newer. Quit the journal UI before syncing.

### DevTerm with SSH

Set the SSH URL of your **private data repository**. SSH does not report repository visibility, so check that the repository is private in GitHub before syncing. Git uses your existing SSH key, known-host entry and Git commit identity. Authentication is non-interactive; configure SSH before syncing.

```bash
export BUJOLITE_GITHUB_SSH=git@github.com:OWNER/PRIVATE-JOURNAL.git
bujo sync
```

CLI SSH mode needs Git and takes precedence when the variable is set. Mobile still uses a token. Use separate local roots for SSH and API: switching transports in a paired root is refused. For acceptance testing, keep environment exports in the disposable test shell instead of adding them to `~/.bashrc`.

### DevTerm with a token

Unset `BUJOLITE_GITHUB_SSH` if previously set. In Bash:

```bash
export BUJOLITE_GITHUB_REPO=owner/private-journal
read -rsp "GitHub token: " BUJOLITE_GITHUB_TOKEN; echo
export BUJOLITE_GITHUB_TOKEN
bujo sync
unset BUJOLITE_GITHUB_TOKEN
```

You can keep writing offline. When both sides append to the same previously synced day, sync combines their additions. For overlapping edits, both copies stay in place and sync reports the date. Compare the local file and the GitHub copy, then use the same chosen or combined text in both to resolve it. An empty day is saved as an empty file. Removing a daily file outside BujoLite does not propagate a deletion. Collection deletion follows the mobile tombstone protocol. Local flat TXT files migrate safely to nested paths; conflicting destinations fail with both copies retained. Remote legacy paths are refused and require a separately reviewed migration.

## DevTerm installation and upgrades

On Linux aarch64, run from the CLI checkout with curl, Python 3 and standard GNU utilities:

```sh
sh scripts/install-devterm.sh
```

The default preview is pinned to `2c84220`. To install another compatible preview, pass its full 40-character commit SHA. The installer checks the GitHub release SHA-256 digest and Yearly Log marker before replacing `~/.local/bin/bujo`. It prints the backup path when upgrading and skips identical builds. To roll back, copy the printed backup over the executable. Keep `~/.local/bin` on PATH. Installation never runs sync. Review the [upgrade order](docs/shared-journal.md#unified-logs-and-legacy-future-log) before syncing.

## DevTerm test build

The **Rust CI / devterm** job produces `bujo-linux-arm64-<commit>` containing a static Linux ARM64 `bujo-linux-arm64` binary and `SHA256SUMS`. Download it from the matching [Actions run](https://github.com/wjianbo/bujolite-cli/actions/workflows/ci.yml). On DevTerm ARM64, extract it and run:

```sh
sha256sum -c SHA256SUMS
chmod +x bujo-linux-arm64
BUJOLITE_DIR=/path/to/disposable-journal ./bujo-linux-arm64
```

Cargo is not required on DevTerm. Daily editing is standalone; sync additionally needs Node.js 22+, and SSH mode needs Git and configured credentials. For DevTerm Toolkit, use the same `BUJOLITE_DIR` and the scriptable commands; actual Toolkit/printer integration and hardware CJK rendering remain future work. This build targets ARM64, not 32-bit ARM or RISC-V DevTerm models.

The current fixed ARM64 binary, authenticated download link, checksums and physical-device results are in [device acceptance](https://github.com/wjianbo/bujolite-test-data/blob/codex/devterm-a06-acceptance/DEVICE-ACCEPTANCE.md). DevTerm automated editing, persistence, sync and repeated resize/input checks pass; physical screen, keyboard/IME and system-wide disconnect checks remain manual. Use a new temporary data root, never a data-repository clone or the existing default journal directory.

## Validation

```sh
cargo fmt --all -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --all-features
cargo build --release
node --test tests/*.cjs
python3 tests/tui.py
python3 tests/device_acceptance.py target/debug/bujo "$(mktemp -d)"
python3 tests/resize.py target/debug/bujo "$(mktemp -d)" --repeat 100
# Windows native ConPTY smoke test (in place of Unix PTY scripts):
# python tests/windows_tui.py target/release/bujo.exe
git diff --check
```

Tests use disposable directories, a simulated private GitHub API and a temporary bare Git repository behind a fake SSH transport. See the [integration report](docs/branch-integration-validation.md) for R01–R15 coverage and limits.

## Status

Experimental MVP. Terminal fonts and external IMEs determine CJK display and input; native Rime integration, wrapping long entries, and printing are not implemented yet.

MIT licensed.

### Safe repository and transport changes

A local root stays paired with its original repository and branch, including after an interrupted first sync. Use a fresh temporary `BUJOLITE_DIR` for a different test repository. Token and SSH maintain different identities: switching transports in the same root is refused, even for the same URL owner/name. Preserve both sync state and deletion/rename markers; deleting metadata is not a safe reset. The private repository clone is not a CLI data directory. See [cross-client validation](docs/cross-client-validation.md).

### Concurrent synchronization

HTTP errors identify the status and failure stage; `BujoLite sync diagnostic:` JSON on stderr contains sanitized status/stage/request ID/attempt/HEAD-change information, never response bodies or note text. HTTP 409 and 422 are distinguished. A proven remote HEAD race at non-force ref update is re-planned up to five total attempts (exponential equal jitter: 250–499/500–999/1000–1999/2000–3999 ms), after rechecking captured local bytes and delete/rename intent. The SSH adapter fetches the fresh commit into its disposable clone before re-planning. Both read-only and post-upload download preflight races retry before applying files; confirmed uploads form in-memory merge bases without modifying raw local snapshot guards. Unchanged-HEAD rejection, permissions/validation errors and uncertain network responses stop safely; explicit conflict resolutions are not replayed. Complete append blocks already present at any remote line boundary are deduplicated after a failed call/restart, including when peers added later records. Real content conflicts remain conflicts. No file format, baseline schema or Token/SSH pairing change.

For the precise retry boundary and safe diagnostic feedback, see [the mobile sync guide](https://github.com/wjianbo/bujolite/blob/codex/collection-sync-regression/docs/sync-retries.md). Physical DevTerm retesting is still required.

Unix builds enable Crossterm 0.28.1’s `use-dev-tty` feature to keep pending input observable when resize and keyboard events arrive together. Windows retains its native console event source. The Unix acceptance and resize scripts require an explicit binary and a fresh test base; they never use the default journal directory.

For the prepared A06 acceptance kit, copy `scripts/devterm-manual.sh` to its top directory (alongside `fixed-dfee7cf/` and the isolated Node directory). Run it with Bash in a new physical-device terminal. It checks the pinned binary, creates a fresh journal for each session, and offers offline TUI, allowlisted synthetic-repository SSH sync, and the manual checklist. `--check` is read-only. It must be executed, not sourced; its environment ends when it exits. The device already has the short launcher `bash ~/bujolite-a06-check.sh`.
