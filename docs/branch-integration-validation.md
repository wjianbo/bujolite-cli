# Branch integration validation — 2026-12-04

## Inputs and branch ancestry

Repository: `wjianbo/bujolite-cli`. Initial checkout: clean `main`; no uncommitted user changes to stash or overwrite. Fetched `origin --prune` before integration.

| Ref | Fetched commit | Relationship to main before integration |
| --- | --- | --- |
| main | `d7d2f6b` | current base |
| codex/github-journal-sync | `0e5c41f` | 2 ahead, 1 behind |
| codex/shared-journal | `deeaad3` | 9 ahead, 1 behind |

`github-journal-sync` is an ancestor of `shared-journal`, including both `344f228` (Token synchronization) and `0e5c41f` (SSH transport). No cherry-pick or duplicate sync engine is necessary. Integrated on the existing `codex/shared-journal` branch. The only merge conflict was `src/storage.rs`: retain shared-journal's public `root()` and main's nested daily paths and collision-safe migration. Keep main's change as a merge parent. No force push, branch deletion, old PR closure or PR merge into main was performed.

## Compatibility reference and effective feature retention

Mobile reference: fetched `wjianbo/bujolite` latest main, `d128585bf05364f8ba64eb3e60ce0c6ca3dcba65`. Inspected `github-sync.js`, `mobile-sync.ts`, `src/services/journalStorage.ts`, `src/utils/journal.ts`, and monthly documentation through `git show`; mobile working tree was not changed. The fixed mobile engine fixture is test-only, with provenance in `tests/fixtures/README.md`.

The actual mobile format is line-based UTF-8 TXT, not Markdown. Daily, monthly and collection paths and entry formats are documented in `shared-journal.md`. No mobile protocol changes or `.md` conversion were made.

| Original effective behavior | Integrated implementation/evidence |
| --- | --- |
| Offline daily editing, insert, task toggle, confirmed delete | Existing TUI retained; PTY regression exercises actual event handling and saved files |
| Token private-repository GitHub API sync | Retained with private visibility, tree/mode checks and repository pairing |
| Append merge, file-level conflicts, empty days, no implicit daily deletion | Mobile-compatible merge used by both transports; two-client regression |
| Non-forced updates and failed-sync baseline preservation | API `force:false`; ordinary Git push; failure/retry tests |
| Git over SSH with existing identity | Real Git clone/object/index/commit/push through temporary fake SSH endpoint; key configuration remains external |
| Node runtime embedded in bujo; shared CLI lock | Actual compiled `bujo sync` tested against disposable Git transport; lock contention covers add and sync |
| Noninteractive path/add/list and Unicode | Retained; command integration tests and PTY regression |

Updates needed for mobile main: replace obsolete flat remote daily paths with nested daily/monthly paths, include Collections and mobile tombstones, and adapt Node filesystem I/O to nested paths. Token and SSH share `syncWithRepository`; SSH only adapts object transport. Explicit collection deletion now removes the Git index entry. Local daily/monthly migration retains conflicting originals. Old remote flat paths are rejected before write operations. Rust reads ignore empty lines like mobile. Rust formatting and two existing strict-Clippy findings were corrected. `Cargo.lock` pins the application dependency resolution.

## R01–R15 regression results

All automated scenarios below passed locally with synthetic content only. R13–R15 have explicit real-device/service limitations; passing these fixtures is not a claim of live hardware validation.

| ID | Scenario and evidence | Result / boundary |
| --- | --- | --- |
| R01 | `tests/tui.py`: actual PTY add, edit, delete, cancel delete; inspect persisted bytes | PASS |
| R02 | PTY `. task` → `x task` → `. task`; marker unit tests preserve notes | PASS; migrated/scheduled remain text |
| R03 | Rust daily and Node daily/monthly flat migration, repeat run, conflicting destination retains both files | PASS; hard-link filesystem required |
| R04 | Chinese/Japanese/English, emoji, quotes, backslash, `&`, `<`, `>`, CRLF, all seven markers | PASS; physical IME/font rendering unverified |
| R05 | Empty remote first upload and empty second client first download | PASS via simulated API |
| R06 | Two clients modify persisted files offline then sync | PASS via simulated API |
| R07 | Independent dates transfer without overwriting each other | PASS via simulated API |
| R08 | Both append to same baseline day; merge preserves both tails; retry does not duplicate | PASS via simulated API |
| R09 | Both edit same baseline content; return conflict, retain local and remote | PASS |
| R10 | Clear-day versus edit conflicts; missing daily restored; missing remote conflicts; collection tombstone delete versus edit conflicts | PASS |
| R11 | Network exception during ref update leaves baseline/local intact; retry succeeds | PASS via injected failure |
| R12 | HTTP 409/422 update rejection and Git pre-receive refusal retain local/baseline; retry succeeds | PASS via mock API and real local Git |
| R13 | Real Git clone/push, daily/monthly/collection transfer, tombstone index removal, auth-denied propagation, retry; compiled bujo sync entry point | PASS with fake SSH executable; real GitHub key/known-host authentication unverified |
| R14 | CLI and unchanged mobile-main sync engine fixture transfer daily/monthly/collections in both directions; exact nested paths and Token header checked | PASS fixture-level; physical mobile and live GitHub interoperation unverified |
| R15 | Shared root path/add/list, CLI lock contention including sync, adapter ignores independent typewriter log and retains metadata | PASS filesystem/CLI contract; actual Toolkit/printer/DevTerm integration unverified |

Additional negative checks: invalid CLI text/date, invalid repository/SSH URL, public repository, truncated tree, wrong pairing and path traversal fail safely. Tests use temporary directories only. SSH test creates its own bare repository, author identity, Git config and fake SSH binary; it does not contact GitHub or use real keys. No real notes repository was read or modified.

## Required checks

Local host: macOS ARM64. The pre-existing Intel Rust executable could not run; an isolated ARM64 stable toolchain was installed under `/tmp` without replacing user tools. Rust 1.100.1, Node.js 24.11.1.

| Command | Local result |
| --- | --- |
| `cargo fmt --all -- --check` | PASS |
| `cargo clippy --all-targets --all-features -- -D warnings` | PASS |
| `cargo test --all-features` | PASS: 1 unit + 2 integration tests |
| `cargo build --release` | PASS: `target/release/bujo` (macOS ARM64) |
| `node --test tests/*.cjs` | PASS: 10 tests, no skips |
| `python3 tests/tui.py` | PASS: actual TUI add/edit/delete/cancel/toggle |
| `git diff --check` | PASS |

## Actions and ARM64 test artifact

Existing multiplatform preview workflow remains available; it publishes previews only for main pushes or explicit workflow dispatch. It is not dispatched by this integration. Updated Rust CI runs all requested checks, JavaScript regressions and PTY regression. A separate `devterm` job uses native `ubuntu-24.04-arm`, builds/tests `aarch64-unknown-linux-musl`, exercises the release TUI and embedded SSH sync, and uploads `bujo-linux-arm64-<commit>` with the binary plus `SHA256SUMS`. This workflow does not publish a release or install Cargo on DevTerm.

Remote validation at implementation commit `5dcc685588acbe6d4504d16bf4396a6d8da98104`:

- [Push CI run 47309157943](https://github.com/wjianbo/bujolite-cli/actions/runs/47309157943): **success**, both `test` and `devterm` jobs.
- [PR CI run 47309202455](https://github.com/wjianbo/bujolite-cli/actions/runs/47309202455): **success**, both jobs on the PR merge revision.
- [Linux ARM64 artifact](https://github.com/wjianbo/bujolite-cli/actions/runs/47309157943/artifacts/15828102727): `bujo-linux-arm64-5dcc685588acbe6d4504d16bf4396a6d8da98104` (binary and `SHA256SUMS`; subject to Actions retention).
- Downloaded binary verified locally: ELF 64-bit ARM aarch64, **statically linked**. SHA256: `e8f7b0a3dfb81139b45658cccd9fc0059925089653b593bf5b60fb04a1cde32f`. `shasum -a 256 -c SHA256SUMS` passed.
- [Replacement PR #2](https://github.com/wjianbo/bujolite-cli/pull/2) targets main and references [old draft PR #1](https://github.com/wjianbo/bujolite-cli/pull/1). GitHub reported `MERGEABLE` / `CLEAN`, all four push/PR job checks successful. PR #1 stays open and draft; PR #2 is not merged. This evidence is for the implementation commit; subsequent report-only commits do not change the runtime.

Hardware testing and live private-GitHub authentication remain separate from this build evidence.

## Remaining scope

The sole task list is [todo.md](../todo.md). Relevant limits include CLI monthly/collection editing, conflict editor, remote flat-path migration, filesystems without hard links, actual Toolkit printing, physical DevTerm CJK behavior, live dedicated-private-repository and SSH-key validation. No new product features beyond compatibility fixes were added to address those gaps.
