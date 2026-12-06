# Tasks

- [x] Align head-retry-v2 with mobile: five bounded exponential-jitter plans across update-ref/verify-head, including accepted uploads; complete-block deduplication protects new syncs after exhaustion/lost response. Continuous-race regressions pass.

- [x] Distinguish HTTP 409/422 and sanitized failure phases; safely re-plan proven concurrent HEAD updates at most 3 times for API/SSH, retaining snapshot/conflict protection. Current synthetic GitHub API and real Git/local SSH races pass.

This is the sole development task list. Other documents record contracts and validation evidence.

- [x] Daily Log TUI: add, edit, insert, confirmed delete, task toggle and atomic persistence.
- [x] Scriptable path/add/list commands using the shared journal lock.
- [x] Integrate latest main into shared-journal and retain the original Token/SSH sync features.
- [x] Align daily/monthly/collection storage and sync paths with mobile main; safely migrate local flat TXT files.
- [x] Regress R01–R15 using temporary data, including mobile engine fixtures, private API simulation and real Git with simulated SSH.
- [x] Add strict Rust/JS/TUI CI checks and Linux ARM64 test artifact job.
- [x] Execute isolated ARM64 acceptance on physical DevTerm A06 (2026-12-06, final fixed binary dfee7cf): 46 JS/SSH regressions, original TUI and 7 real SSH/mobile-adapter network scenarios pass; final 14-case rapid-input suite and two 100-iteration controls pass. Preserve original failure evidence in bujolite-test-data/REPORT.md.
- [x] Fix D11 with owner-approved, Unix-only crossterm =0.28.1 use-dev-tty: two independent 100-iteration exact-byte controls pass on DevTerm and macOS; final dfee7cf push/PR Linux x64, ARM64, macOS and Windows CI all pass. Existing package versions/checksums unchanged; only filedescriptor 0.8.3 and thiserror/thiserror-impl 1.0.69 added, licenses/checksums/RustSec/OSV reviewed. See updated REPORT.md.
- [ ] Complete physical screen/font, hardware keyboard, CJK IME composition and actual network-disconnect checks; long-line wrapping remains unimplemented. See DEVICE-ACCEPTANCE.md for the three-item manual checklist.
- [x] Reuse the passing 3a2a2c7 ARM64 push-CI binary, verify ZIP/binary checksums and static AArch64 format, and document Cargo-free isolated installation; this is historical preparation; newer physical-device results and the D11 blocker are in bujolite-test-data/DEVICE-ACCEPTANCE.md.
- [ ] Integrate DevTerm Toolkit Bujo mode through CLI; verify save-before-print and print-failure behavior while preserving plain typewriter mode.
- [x] Run live mobile/CLI sync and real SSH authentication against disposable private repositories; verify isolated Simulator UI/Unicode round trips. Normal-build Simulator credential restart recovery also passed; physical DevTerm display/IME checks and D11 remain open in REPORT.md.
- [ ] Evaluate CLI Monthly Log and Collections editing/lifecycle UI; currently sync-only.
- [ ] Evaluate CLI conflict-resolution UI; preserve current file-level conflict reporting and manual resolution.
- [ ] Design a separately reviewed remote flat-path migration with backup; current sync refuses legacy remote paths.
- [ ] Evaluate a verified local migration fallback for filesystems without hard-link support.
- [ ] Evaluate printing support.
- [x] Regress current mobile/CLI adapters with synthetic integration fixtures; align PR #8 collection safety, persist first-sync pairing and block cross-transport root reuse. See docs/cross-client-validation.md; later real-network evidence supersedes this historical local-only limit.
- [x] Run real-network Token/SSH acceptance and two-repository isolation against synthetic private remotes; fix and regress SSH remote-head revalidation. Newer DevTerm SSH results supersede this historical limit; physical display/IME and Toolkit remain unverified.
- [x] Fix BUG-03 deleted offline collection rename chains in shared sync, with persisted filesystem and real-Git/simulated-SSH regressions; retain remote edit/collision and explicit-resolution protection.
