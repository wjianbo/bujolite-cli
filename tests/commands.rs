use std::process::{Command, Output};

fn run(root: &std::path::Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_bujo"))
        .env("BUJOLITE_DIR", root)
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn append_list_and_validate() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let date = "2026-12-03";
    let path = root.join("2026/12/03.txt");
    for entry in [". 中文 日本語", "- --help", "> migrated", "< scheduled"] {
        assert!(run(root, &["add", "--date", date, "--", entry])
            .status
            .success());
    }
    let before = std::fs::read_to_string(&path).unwrap();
    for entry in ["", ". ", "x", "a\nb", "a\rb"] {
        assert!(!run(root, &["add", "--date", date, "--", entry])
            .status
            .success());
    }
    assert!(!run(root, &["add", "--date", "2026-02-30", "--", "note"])
        .status
        .success());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), before);
    let output = run(root, &["list", "--date", date, "--json"]);
    assert!(output.status.success());
    let rows: Vec<String> = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(
        rows,
        vec![". 中文 日本語", "- --help", "> migrated", "< scheduled"]
    );
    let output = run(root, &["path"]);
    assert!(output.status.success());
    assert_eq!(
        String::from_utf8(output.stdout).unwrap().trim_end(),
        root.to_str().unwrap()
    );
    let lock = std::fs::OpenOptions::new()
        .write(true)
        .open(root.join(".bujolite.lock"))
        .unwrap();
    lock.try_lock().unwrap();
    assert!(!run(root, &["add", "--date", date, "--", "blocked"])
        .status
        .success());
    let blocked = run(root, &["sync"]);
    assert!(!blocked.status.success());
    assert!(String::from_utf8_lossy(&blocked.stderr).contains("Unable to lock"));
    assert_eq!(std::fs::read_to_string(path).unwrap(), before);
}

#[test]
fn legacy_migration_is_idempotent_and_conflicts_preserve_both() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let legacy = root.join("2026-12-04.txt");
    let target = root.join("2026/12/04.txt");
    std::fs::write(&legacy, ". 中文\r\n\r\nx 日本語\r\n").unwrap();
    for _ in 0..2 {
        let output = run(root, &["list", "--date", "2026-12-04", "--json"]);
        assert!(output.status.success());
        assert_eq!(
            serde_json::from_slice::<Vec<String>>(&output.stdout).unwrap(),
            [". 中文", "x 日本語"]
        );
        assert!(!legacy.exists());
    }
    let original = std::fs::read(&target).unwrap();
    std::fs::write(&legacy, "- different\n").unwrap();
    assert!(
        !run(root, &["add", "--date", "2026-12-04", "--", ". unsafe"])
            .status
            .success()
    );
    assert_eq!(std::fs::read(&target).unwrap(), original);
    assert_eq!(std::fs::read_to_string(&legacy).unwrap(), "- different\n");
}

#[test]
fn global_search_uses_literal_multilingual_matching_and_preserves_local_files() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let fixtures = [
        ("2026/12/03.txt", ". * 中文 日本語 ENGLISH [x]\r\n\r\n. * 中文 日本語 ENGLISH [x]\r\n"),
        ("2026/12/monthly.txt", "03 o 中文 日本語 english [x]\n-- - 中文 日本語 English [x]\n99 - 中文 日本語 English [x]\n"),
        ("2027/future.txt", "03 . 中文 日本語 english [x]\n"),
        ("collections/Notebook.txt", "- 中文 日本語 English [x]\n"),
        ("collections/Removed.txt.deleted", "- 中文 日本語 English [x]\n"),
        ("collections/Moving.txt.renaming", "- 中文 日本語 English [x]\n"),
        ("2026-12-03.txt", ". * 中文 日本語 ENGLISH [x]\r\n\r\n. * 中文 日本語 ENGLISH [x]\r\n"),
        ("2026-12-04.txt", "> 中文 日本語 English [x]\n"),
        ("2026/13/02.txt", ". 中文 日本語 English [x]\n"),
        (".github-sync-state.json", "中文 日本語 English [x]"),
    ];
    for (name, text) in fixtures {
        let path = root.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    let output = run(root, &["search", "--", " 中文 日本語 eNgLiSh [x] "]);
    assert!(output.status.success(), "{:?}", output);
    assert_eq!(
        std::str::from_utf8(&output.stdout)
            .unwrap()
            .lines()
            .collect::<Vec<_>>(),
        [
            "2026/12/monthly.txt:1\tMonthly\t2026-12-03\t中文 日本語 english [x]",
            "2026/12/monthly.txt:2\tFuture\t2026-12\t中文 日本語 English [x]",
            "2026/12/03.txt:1\tDaily\t2026-12-03\t中文 日本語 ENGLISH [x]",
            "2026/12/03.txt:3\tDaily\t2026-12-03\t中文 日本語 ENGLISH [x]",
            "2026-12-04.txt:1\tDaily\t2026-12-04\t中文 日本語 English [x]",
            "2027/future.txt:1\tFuture\t2027-03\t中文 日本語 english [x]",
            "collections/Notebook.txt:1\tCollection\tNotebook\t中文 日本語 English [x]",
        ]
    );
    assert!(run(root, &["search", "English .*"]).stdout.is_empty());
    assert!(!run(root, &["search", "--", " "]).status.success());
    for (name, text) in fixtures {
        assert_eq!(std::fs::read(root.join(name)).unwrap(), text.as_bytes());
    }
    assert!(!root.join(".bujolite.lock").exists());
    assert!(!root.join("2026/12/04.txt").exists());
    let missing = root.join("absent");
    assert!(run(&missing, &["search", "anything"]).status.success());
    assert!(!missing.exists());
}

#[test]
fn mobile_indentation_round_trips_through_daily_and_shared_yearly_month_files() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let date = "2026-12-03";
    let rows = [". Parent", "  . * 中文", "    o 予定"];
    for entry in rows {
        assert!(run(root, &["add", "--date", date, "--", entry])
            .status
            .success());
        assert!(run(
            root,
            &["future", "add", "--year", "2026", "--month", "12", "--", entry]
        )
        .status
        .success());
    }
    for invalid in [
        " . single space",
        "\t. tab",
        "   x odd spaces",
        "  plain text",
    ] {
        assert!(!run(
            root,
            &["future", "add", "--year", "2026", "--month", "12", "--", invalid]
        )
        .status
        .success());
    }
    assert_eq!(
        std::fs::read_to_string(root.join("2026/12/03.txt")).unwrap(),
        ". Parent\n  . * 中文\n    o 予定\n"
    );
    assert_eq!(
        std::fs::read_to_string(root.join("2026/12/monthly.txt")).unwrap(),
        "-- . Parent\n--   . * 中文\n--     o 予定\n"
    );
    assert_eq!(
        serde_json::from_slice::<Vec<String>>(
            &run(root, &["list", "--date", date, "--json"]).stdout
        )
        .unwrap(),
        rows
    );
}
