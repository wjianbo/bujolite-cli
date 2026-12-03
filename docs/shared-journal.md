# Shared journal format v1

This contract preserves the existing mobile and CLI text format on the github-journal-sync branches. DevTerm is an optional frontend, not a second storage engine.

## Storage

- Local journal root: `BUJOLITE_DIR` on CLI; otherwise platform local data directory `bujolite/journal` (typically `~/.local/share/bujolite/journal` on Linux). Mobile uses its sandbox `journal/` directory.
- One UTF-8 text file per local calendar day: `YYYY-MM-DD.txt`. Remote paths are `journal/YYYY-MM-DD.txt` in a separate private repository.
- One entry per physical line. Writers emit LF, including a final LF for nonempty days; readers accept CRLF. No BOM. Empty day is an empty file, not a removed file. Blank lines are not entries; preserve existing nonblank unmarked lines. No persistent entry IDs or timestamps in v1; order is significant.
- Markers followed by ASCII space: `. ` task, `x ` completed, `o ` event, `- ` note, `* ` important, `> ` migrated, `< ` scheduled. Preserve unknown or unmarked text; glyphs are display-only. Do not write marker-only entries or embedded CR/LF.

## Proposed CLI integration (not implemented by this document)

- `bujo path`: print resolved local root.
- `bujo add --date YYYY-MM-DD -- TEXT`: append one entry, using the same journal lock and atomic save as TUI. Date defaults to local today. Success only after persistence; nonzero exit on failure. Pass text as an argv element, never via shell interpolation.
- `bujo list --date YYYY-MM-DD --json`: return an ordered JSON array of entry strings; no terminal UI. Date defaults to local today.
- DevTerm Bujo mode calls CLI for persistence before printing; plain typewriter mode retains its existing independent log. Do not append the same entry to both stores. If persistence fails, keep the draft and do not print. If printing fails after persistence, report that the entry is saved; do not automatically append again.
- Existing typewriter logs are not silently imported or removed. Explicit migration and backup are separate work.

## Concurrency and sync

Use the existing `.bujolite.lock` for all CLI access, including sync. A running TUI may prevent another writer from acquiring the lock; report the failure rather than bypassing it. Sync uses the existing private-repository protocol; do not introduce a second sync engine. Concurrent append merge and conflicting edits follow existing sync behavior; overlapping edits require manual resolution. Preserve empty files to propagate clearing a day. Do not claim per-entry conflict resolution or stable IDs.

## Acceptance tests for subsequent implementation

- Unicode Chinese/Japanese and all markers round-trip across mobile, CLI and DevTerm.
- Explicit date and default local date, custom root and default root.
- Reject empty, marker-only and multiline input without changing existing files.
- Lock contention, failed save and failed print do not silently lose or duplicate entries.
- Existing daily files remain readable without migration; normal typewriter mode remains unchanged.
- Test append, edit, toggle, delete/empty day and overlapping edits across devices with a disposable private test repository before using real data.
