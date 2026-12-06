"""R01/R02: exercise actual terminal event handling against a temporary journal."""
import datetime
import os
import pathlib
import pty
import select
import subprocess
import tempfile
import time

with tempfile.TemporaryDirectory(prefix="bujo-tui-") as root:
    master, slave = pty.openpty()
    env = dict(os.environ, BUJOLITE_DIR=root, TERM="xterm-256color")
    proc = subprocess.Popen([os.environ.get("BUJO_BIN", "target/debug/bujo")], stdin=slave, stdout=slave, stderr=slave, env=env)
    os.close(slave)
    target = pathlib.Path(root) / datetime.date.today().strftime("%Y/%m/%d.txt")

    def drain():
        while select.select([master], [], [], 0)[0]:
            os.read(master, 65536)

    def expect(text):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            drain()
            if target.exists() and target.read_text() == text:
                return
            if proc.poll() is not None:
                raise AssertionError(f"TUI exited: {proc.returncode}")
            time.sleep(0.02)
        raise AssertionError(f"Expected {text!r}; got {target.read_text() if target.exists() else 'missing'!r}")

    try:
        time.sleep(0.3)
        drain()
        os.write(master, "a. 中文 日本語 English\r".encode())
        expect(". 中文 日本語 English\n")
        os.write(master, b"\x1b")
        time.sleep(0.1)
        os.write(master, b" ")
        expect("x 中文 日本語 English\n")
        os.write(master, b" ")
        expect(". 中文 日本語 English\n")
        os.write(master, b"e edited\r")
        expect(". 中文 日本語 English edited\n")
        os.write(master, b"dn")
        time.sleep(0.1)
        expect(". 中文 日本語 English edited\n")
        os.write(master, b"dy")
        expect("")

        # Future Log: preserve other months and cross a year boundary.
        today = datetime.date.today()
        first = (today.replace(day=28) + datetime.timedelta(days=4)).replace(day=1)
        annual = pathlib.Path(root) / f"{first.year}/future.txt"
        annual.parent.mkdir(parents=True, exist_ok=True)
        other = first.month % 12 + 1
        original = f"{other:02} - untouched\n"
        annual.write_text(original, encoding="utf-8")
        target = annual
        prefix = f"{first.month:02} "
        os.write(master, "fa未来 日本語\r".encode())
        expect(original + prefix + ". 未来 日本語\n")
        os.write(master, b"\x1b")
        time.sleep(0.15)
        os.write(master, b" ")
        expect(original + prefix + "x 未来 日本語\n")
        os.write(master, b"e edited\r")
        expect(original + prefix + "x 未来 日本語 edited\n")
        os.write(master, b"dn")
        time.sleep(0.15)
        expect(original + prefix + "x 未来 日本語 edited\n")
        os.write(master, b"dy")
        expect(original)
        # Advance to January of next year, then add a record there.
        for _ in range(13 - first.month):
            os.write(master, b"\x1b[C")
            time.sleep(0.08)
            drain()
        target = pathlib.Path(root) / f"{first.year + 1}/future.txt"
        os.write(master, b"aNew year\r")
        expect("01 . New year\n")
        assert annual.read_text(encoding="utf-8") == original
        os.write(master, b"\x1b")
        time.sleep(0.15)
        os.write(master, b"t")
        time.sleep(0.1)
        assert (pathlib.Path(root) / today.strftime("%Y/%m/%d.txt")).read_text() == ""
        print("Future Log TUI add/edit/delete/toggle, month isolation and year navigation: PASS")
        os.write(master, b"q")
        assert proc.wait(timeout=5) == 0
        print("R01/R02 TUI add/edit/delete/cancel/toggle: PASS")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        os.close(master)
