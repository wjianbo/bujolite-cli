"""R01/R02: exercise actual terminal event handling against a temporary journal."""
import datetime
import fcntl
import os
import pathlib
import pty
import select
import subprocess
import struct
import termios
import tempfile
import time

with tempfile.TemporaryDirectory(prefix="bujo-tui-") as root:
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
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
        first = today.replace(day=1)
        archive = pathlib.Path(root) / f"{first.year}/future.txt"
        archive.parent.mkdir(parents=True, exist_ok=True)
        archived = f"{first.month:02} - legacy archive\n"
        archive.write_text(archived, encoding="utf-8")
        current_month = pathlib.Path(root) / first.strftime("%Y/%m/monthly.txt")
        current_month.parent.mkdir(parents=True, exist_ok=True)
        summary = "01 o dated summary\r\n\r\n"
        current_month.write_bytes(summary.encode())
        target = current_month
        normalized_summary = summary.replace("\r\n", "\n")
        os.write(master, "fa未来 日本語\r".encode())
        expect(normalized_summary + "-- . 未来 日本語\n")
        os.write(master, b"\x1b")
        time.sleep(0.15)
        os.write(master, b"* ")
        expect(normalized_summary + "-- x * 未来 日本語\n")
        os.write(master, b"e edited\r")
        expect(normalized_summary + "-- x * 未来 日本語 edited\n")
        assert current_month.read_bytes() == (summary + "-- x * 未来 日本語 edited\n").encode()
        os.write(master, b"dn")
        time.sleep(0.15)
        expect(normalized_summary + "-- x * 未来 日本語 edited\n")
        os.write(master, b"dy")
        expect(normalized_summary)

        # Advance to January of next year, then add a record there.
        for _ in range(13 - first.month):
            os.write(master, b"\x1b[C")
            time.sleep(0.08)
            drain()
        target = pathlib.Path(root) / f"{first.year + 1}/01/monthly.txt"
        os.write(master, b"aNew year\r")
        expect("-- . New year\n")
        assert current_month.read_bytes() == summary.encode()
        assert archive.read_text(encoding="utf-8") == archived
        assert not (archive.parent.parent / f"{first.year + 1}/future.txt").exists()
        os.write(master, b"\x1b")
        time.sleep(0.15)
        os.write(master, b"t")
        time.sleep(0.1)
        assert (pathlib.Path(root) / today.strftime("%Y/%m/%d.txt")).read_text() == ""
        print("Yearly Log TUI add/edit/delete/toggle/star, date summary and cross-year isolation: PASS")
        # Global search opens a Collection line in the context of the original file.
        collection = pathlib.Path(root) / "collections" / "Search notes.txt"
        collection.parent.mkdir()
        content = "- Neighboring note\n. 中文 日本語 MIXED [x]\n"
        collection.write_text(content, encoding="utf-8")

        def expect_screen(text):
            data = bytearray()
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                if select.select([master], [], [], 0.1)[0]:
                    data.extend(os.read(master, 65536))
                    if text.encode("utf-8") in data:
                        return
            raise AssertionError(f"Expected terminal text {text!r}; got {data!r}")

        target = current_month
        slot = today.strftime("%d")
        other_slot = "02" if slot == "01" else "01"
        preserved = f"{other_slot} - Other day\r\n-- x * task\r\n"
        old_overview = "LegacyOverview 過去の予定"
        target.write_bytes((f"{slot} o * {old_overview}\r\n" + preserved).encode())
        drain()
        os.write(master, b"m")
        expect_screen("LegacyOverview")
        os.write(master, b"* ")
        time.sleep(0.1)
        assert target.read_bytes() == (f"{slot} o * {old_overview}\r\n" + preserved).encode()
        os.write(master, b"e" + b"\x7f" * len(old_overview) + "- Monthly 中文\r".encode())
        expect(f"{slot} \\ - Monthly 中文\n" + preserved.replace("\r\n", "\n"))
        os.write(master, b"\r")
        expect_screen("Monthly")
        os.write(master, b"o" + b"\x7f" * len("- Monthly 中文") + "Daily 日本語\r".encode())
        expect(f"{slot} Daily 日本語\n" + preserved.replace("\r\n", "\n"))
        os.write(master, b"m")
        expect_screen("Daily")
        os.write(master, b"e" + b"\x7f" * len("Daily 日本語") + b"\x1b")
        time.sleep(0.15)
        assert target.read_bytes() == (f"{slot} Daily 日本語\r\n" + preserved).encode()
        os.write(master, b"e" + b"\x7f" * len("Daily 日本語") + b"\r")
        expect(preserved.replace("\r\n", "\n"))
        os.write(master, b"\r")
        time.sleep(0.15)
        assert (pathlib.Path(root) / today.strftime("%Y/%m/%d.txt")).read_bytes() == b""
        print("Monthly and Daily TUI share one plain-text overview and preserve Bullet entries: PASS")

        os.write(master, "/日本語 mixed [x]".encode())
        expect_screen("Collection · Search notes")
        os.write(master, b"\r")
        expect_screen("collections/Search notes.txt")
        os.write(master, b"\x1b")
        time.sleep(0.15)
        os.write(master, b"\x1b")
        time.sleep(0.15)
        assert collection.read_text(encoding="utf-8") == content
        print("Global search TUI literal CJK matching and original row navigation: PASS")
        os.write(master, b"q")
        assert proc.wait(timeout=5) == 0
        print("R01/R02 TUI add/edit/delete/cancel/toggle: PASS")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        os.close(master)
