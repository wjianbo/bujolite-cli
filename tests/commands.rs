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
