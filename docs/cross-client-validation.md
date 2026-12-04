# Cross-client validation — 2026-12-04

Full T01–T14 results, reset verification and device checklist: [test repository report](https://github.com/wjianbo/bujolite-test-data/blob/main/REPORT.md). Uses `codex/shared-journal` with mobile `codex/collection-sync-regression` and synthetic test-data/main. No production journal access or Toolkit printing.

## Fixes

The CLI engine now matches PR #8's collection safety behavior: baseline-based deletion, rename dependencies, snapshot revalidation, missing-history conflict handling, and tombstone cleanup. The Node store reads and clears `.renamed` alongside `.deleted` markers. CLI collection lifecycle UI is still not implemented.

Both clients persist the existing repository binding before a first transfer, preventing cross-repository upload following a failed first sync. CLI roots refuse switching Token/SSH or proceeding when both transport state files exist. The transports use incompatible identity keys; retaining a single authoritative binding is safer than automatically inferring an identity migration. Use fresh roots, never remove state to bypass the check. Paths, schema and authentication environment variables are unchanged.

## Checks

The default cargo executable was x86_64 and could not run on this ARM64 host. An existing ARM64 toolchain worked using `PATH=/tmp/bujolite-cargo/bin:$PATH CARGO_HOME=/tmp/bujolite-cargo RUSTUP_HOME=/tmp/bujolite-rustup` for each cargo command. Rust 1.100.1; Node v24.11.1.

- `cargo fmt --all -- --check`: passed.
- `cargo clippy --all-targets --all-features -- -D warnings`: passed.
- `cargo test --all-features`: 3 passed (one unit, two command integration tests).
- `cargo build --release`: passed; tests below rerun against the rebuilt executable.
- `node --test tests/*.cjs`: 13 passed, none skipped. Includes real Git object/push operations through a simulated SSH executable and isolated temporary bare repository. Three new safety tests fail against pre-fix CLI modules.
- `python3 tests/tui.py`: R01/R02 passed.
- `git diff --check`: passed.
- Test repository: `node --test reset.test.cjs integration.test.cjs`: 11 passed, none skipped; current sibling adapters, fresh temporary CLI roots and mocked Expo filesystem/API. Historical R14 mobile fixture remains pinned to d128585 and is not evidence of current native behavior.

## Previous run limits (historical)

Real GitHub SSH authentication failed host-key verification; no host trust was changed. No repository-scoped token was provisioned to clients. Live Token/SSH equivalence and switching between two real disposable repositories remain unverified release gates. Real mobile editing/sync and DevTerm hardware/IME remain unverified. Toolkit/printing T13 is excluded. Do not interpret mock/private-API tests or the passing TUI test as live authentication or hardware certification.

## Real-network continuation and SSH correction

Live T01–T12/T14 now exercise the current sibling mobile adapter and rebuilt CLI against only the two private synthetic repositories. A dedicated fine-grained PAT is loaded from a protected external file; no gh credentials are used. Token and strict-host-verified SSH content transfer, real SSH writes, both directions of repository-switch rejection, pending draft/deletion-marker retention and unchanged remote heads are recorded in [the current REPORT.md](https://github.com/wjianbo/bujolite-test-data/blob/main/REPORT.md), which supersedes the historical authentication blocker above.

SSH previously returned the clone's original HEAD for every ref read. This incorrectly rejected a successful mixed upload/download after its own push and failed to detect another writer advancing the real remote before downloads/removals. It now reads `git ls-remote origin refs/heads/BRANCH` for each ref check; if the initial ref has already moved beyond the cloned commit it fails closed. The regression uses actual Git and a simulated SSH executable, independent offline appends, and a remote collection revival during another client's snapshot read. Substituting the old SSH module fails. A real-GitHub race in the live runner also advances the remote after cloning, verifies stale removal is rejected without local loss, then retries and pulls the revived text.

Rust format/Clippy/tests, rebuilt release, 13 JS tests and TUI checks pass locally. This remains separate from physical DevTerm/IME/Toolkit certification; printing stays excluded. The live runner and per-scenario commit evidence are in the test-data repository.

## Native round trips and pushed fix — 2026-12-05

The real Expo Simulator app and rebuilt CLI now pass both-direction Unicode append checks, with exactly one entry per append. Native repository A→B switching reports the expected pairing error and preserves all local state plus both remote HEADs. Data survives a normal Simulator build upgrade/restart. The earlier unsigned build's Keychain warning was isolated to that test artifact: a normal build using the unchanged project configuration saved credentials and synced after app restart without re-entry or warning. Test credentials were then cleared through the app UI, with all journal/baseline hashes unchanged, before stopping the app and restoring the synthetic remote.

The fix b0e6655 was pushed through the explicitly authorized SSH development branch. Push run 47366474034 and PR run 47366481902 both completed Linux and ARM64 jobs successfully. Full run links, exact code hashes, final native status and remaining device checks are in the current central REPORT.md.
