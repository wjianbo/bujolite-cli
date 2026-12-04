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

## Unverified

Real GitHub SSH authentication failed host-key verification; no host trust was changed. No repository-scoped token was provisioned to clients. Live Token/SSH equivalence and switching between two real disposable repositories remain unverified release gates. Real mobile editing/sync and DevTerm hardware/IME remain unverified. Toolkit/printing T13 is excluded. Do not interpret mock/private-API tests or the passing TUI test as live authentication or hardware certification.
