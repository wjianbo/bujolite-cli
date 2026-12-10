# Shared journal contract

Verified against `wjianbo/bujolite` main at `d128585bf05364f8ba64eb3e60ce0c6ca3dcba65` on 2026-12-04. The mobile protocol is unchanged. CLI and DevTerm are frontends for the same text store.

## Format and paths

The current format is UTF-8 **TXT**, not Markdown. No `.md` conversion or new entry schema is introduced. Writers emit LF and a final newline for nonempty files; readers accept CRLF. Blank lines are not entries. Unmarked text, unknown markers and Chinese/Japanese/English content are preserved. There are no persistent entry IDs or timestamps; order is significant.

| Log | CLI path relative to `BUJOLITE_DIR` | Private GitHub repository path |
| --- | --- | --- |
| Daily | `YYYY/MM/DD.txt` | `journal/YYYY/MM/DD.txt` |
| Monthly | `YYYY/MM/monthly.txt` | `journal/YYYY/MM/monthly.txt` |
| Collection | `collections/Books.txt` | `collections/Books.txt` |

Mobile stores these local paths inside its sandbox's `journal/` directory. CLI defaults to the platform-local data directory under `bujolite/journal` (usually `~/.local/share/bujolite/journal` on Linux).

Daily/collection markers followed by ASCII space: `. ` task, `x ` completed, `o ` event, `- ` note, `* ` important, `> ` migrated, `< ` scheduled. Glyphs are display-only. CLI Space toggles `. ` and `x ` only; other states remain text. Monthly lines prepend a two-digit day or `--`, e.g. `04 o Appointment` or `-- . Read a book`. Collection names follow mobile's `[a-zA-Z0-9][a-zA-Z0-9 _-]{0,79}` restriction; contents can be Unicode.

Daily and Monthly in the TUI both edit the same `DD text` overview record in `YYYY/MM/monthly.txt`. Regular Daily entries remain in `YYYY/MM/DD.txt`. Undated monthly entries keep their `-- ` prefix and Bullet syntax. The scriptable `list --json` and `future list` commands keep their existing output.

Legacy dated Bullet records display their bodies. When a date has several historical records, both clients join the bodies with ` / ` and consolidate them on save. New overview text that begins with a legacy marker prefix or the backslash-space escape prefix is stored with an extra backslash and space. Sync transfers those bytes between the clients.

## Migration and persistence

Daily access migrates a local flat `YYYY-MM-DD.txt` to its nested path. Sync also migrates flat monthly `YYYY-MM.txt` files. Migration publishes a hard link without replacing an existing destination, compares bytes before removing the source in the Node adapter, and accepts an already identical destination. Conflicting destinations fail and retain both versions. Repeating migration is safe. Filesystems without hard-link support fail with the source retained; a portable copy fallback remains future work.

Rust daily saves and Node downloads/state saves use a temporary file in the destination filesystem and rename it into place. An empty log is an empty file and can sync; missing daily/monthly files are not deletion requests. Existing remote flat `journal/YYYY-MM-DD.txt` or `journal/YYYY-MM.txt` paths cause an explicit error before upload/download. Those flat daily/monthly paths require a separate, backed-up migration.

## Commands and DevTerm integration boundary

- `bujo path` prints the resolved local root.
- `bujo add [--date YYYY-MM-DD] -- TEXT` appends exactly one nonempty entry; date defaults to local today. It succeeds only after persistence. Reject embedded CR/LF/NUL and bare markers.
- `bujo list [--date YYYY-MM-DD] --json` returns an ordered JSON string array.
- `bujo sync` uses Node.js 22+ and optional Git/SSH. A single embedded sync engine handles both transports.

All reads/writes/migrations and sync acquire `.bujolite.lock` through the CLI. `path` only reports the path. A running TUI may block another command; quit it first. Direct external writers do not honor this lock automatically.

Set the same `BUJOLITE_DIR` in the CLI and DevTerm Toolkit. Toolkit should call the CLI with separate argv elements, save before printing, and keep drafts on save failure. If printing fails after saving, report saved status and do not append again. Plain typewriter logs remain independent; they are not silently imported. Actual Toolkit wiring, printer behavior and DevTerm hardware validation remain unverified.

## Sync and conflict behavior

Token mode requires an initialized private GitHub repository, default branch, and Contents read/write permission. API visibility, truncated trees, unsupported blob modes and repository/branch pairing are checked. Authentication lives in environment variables, never the sync state. SSH accepts `git@github.com:owner/repository.git`, uses installed Git, an existing key/known-host entry and Git author identity, and disables interactive authentication. SSH cannot establish repository visibility; verify privacy before configuring it.

Both transports use the same mobile-compatible three-way merge and non-forced ref update. Local state is `{key, days: {logicalName: {sha, text}}}`; logical daily/monthly names remain flat within metadata only. Token state is `.github-sync-state.json`; SSH uses `.github-ssh-sync-state.json` with a transport-specific repository key. A root refuses to switch transports when the other state file exists (including when both files exist). Use separate fresh roots even for the same repository. The initial repository binding is persisted before any upload/download; a failed first sync retains that binding. Never delete state files to bypass it.

Independent appends to a previously synced log can merge. Different appends to the same overview date, overlapping edits, and deletion-versus-edit conflicts retain both versions and return exit code 2. CLI reports names. Compare both files and put the chosen text in both copies, then sync again. Missing daily files are restored from remote. Missing remote history is reported as a conflict. Empty files propagate explicit clearing.

Collections follow mobile's deletion tombstone protocol: `collections/NAME.txt.deleted` contains the prior content. An unchanged remote collection can then be deleted; an edited remote conflicts. Remote collection deletion removes an unchanged local collection. Normal missing files never imply intentional local deletion. SSH removes index entries for explicit collection deletions. This preserves the mobile lifecycle without adding CLI lifecycle commands.

Failed network requests or rejected ref updates leave the existing baseline unadvanced; a first attempt may have already persisted an empty baseline to bind the root. Retry against the current remote; never force a push. Downloads recheck local contents before replacing them. SSH also queries the actual remote branch with `git ls-remote` before downloads/removals; the clone HEAD is not treated as current remote state. Conflicts are file-level; v1 does not promise per-entry merge semantics or hardware/client UI validation.

## Regression evidence

See [branch-integration-validation.md](branch-integration-validation.md) for the R01–R15 matrix, source commits, commands, build evidence and remaining limitations. Only synthetic fixtures and temporary repositories are used by automated tests.

## Unified logs and legacy Future Log

Use the matching mobile release when a repository contains `journal/YYYY/future.txt`. First sync and back up all old clients' outstanding changes. The upgraded CLI and mobile import the archive into `journal/YYYY/MM/monthly.txt` as `-- ` entries, keeping dated summaries and duplicate entries. The non-forced migration commit publishes the monthly updates and a reserved `journal/0000-00.txt` record together. Leave it and the original annual archive in place. Older clients reject the reserved path before syncing. Unpublished legacy edits discovered after the import are retained locally. Back them up, apply the intended differences to the appropriate canonical months, then restore the local archive to match the remote before retrying with the existing baseline.

Use `. * Task`, `x * Done`, `o * Event` or `- * Note` for independent importance. In the Daily and Yearly TUI views, press `*` to toggle importance on the selected entry and Space to toggle completion. The historical standalone `* ` marker is still readable. Edit a dated overview from either the CLI Monthly or Daily view, or from the mobile app. The overview is plain text; the importance toggle applies to Bullet entries, not overview text.
