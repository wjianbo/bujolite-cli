"""Repeated Unix controlling-PTY resize/input regression; synthetic data only."""
import argparse
import array
import datetime
import fcntl
import hashlib
import json
import os
import pathlib
import pty
import re
import select
import signal
import struct
import subprocess
import termios
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('binary', type=lambda p: pathlib.Path(p).resolve(strict=True))
parser.add_argument('base', type=lambda p: pathlib.Path(p).resolve(strict=True))
parser.add_argument('--repeat', type=int, default=30)
args = parser.parse_args()
if not 1 <= args.repeat <= 1000:
    parser.error('--repeat must be between 1 and 1000')
root = args.base / 'resize-journal'
root.mkdir(mode=0o700)  # refuse reuse
result = {'schema': 1, 'binary_sha256': hashlib.sha256(args.binary.read_bytes()).hexdigest(),
          'root': str(root), 'iterations': [], 'requested': args.repeat}
env = {k: v for k, v in os.environ.items() if not k.startswith(('BUJOLITE_', 'GH_TOKEN', 'GITHUB_TOKEN'))}
env.update(BUJOLITE_DIR=str(root), TERM='xterm-256color')
target = root / datetime.date.today().strftime('%Y/%m/%d.txt')
master, slave = pty.openpty()
slave_name = os.ttyname(slave)
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 20, 80, 0, 0))

def setup_terminal():
    os.setsid()
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)

proc = subprocess.Popen([str(args.binary)], stdin=slave, stdout=slave, stderr=slave,
                        env=env, preexec_fn=setup_terminal)
os.close(slave)
transcript = bytearray()

def drain():
    while select.select([master], [], [], 0)[0]:
        try:
            data = os.read(master, 65536)
        except OSError:
            break
        if not data:
            break
        transcript.extend(data)
        del transcript[:-65536]

def pump(seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        drain()
        time.sleep(.005)

def cancel_editor():
    # Esc followed too quickly by 'a' can legitimately be decoded as Alt-a.
    # Acknowledge the rendered idle footer before starting the next draft.
    transcript.clear()
    os.write(master, b'\x1b')
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        pump(.01)
        plain = re.sub(rb'\x1b\[[0-?]*[ -/]*[@-~]', b'', bytes(transcript))
        if b'a add' in plain:
            return
    raise AssertionError('Idle footer did not acknowledge Esc cancellation')

def expect(text):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        drain()
        if target.exists() and target.read_text() == text:
            return
        if proc.poll() is not None:
            raise AssertionError('TUI exited: ' + str(proc.returncode))
        time.sleep(.005)
    # Observe, but do not consume, pending terminal input on failure.
    fd = os.open(slave_name, os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
    try:
        pending = array.array('i', [0])
        fcntl.ioctl(fd, termios.FIONREAD, pending, True)
        result['pending_input_bytes'] = pending[0]
    finally:
        os.close(fd)
    result['expected_sha256'] = hashlib.sha256(text.encode()).hexdigest()
    result['actual_sha256'] = hashlib.sha256(target.read_bytes()).hexdigest() if target.exists() else None
    raise AssertionError('Submission did not persist exact expected bytes within 8 seconds')

try:
    pump(.5)
    assert b'BUJOLITE' in transcript
    os.write(master, b'a. warmup\r')
    text = '. warmup\n'
    expect(text)
    cancel_editor()
    for i in range(args.repeat):
        # Alternate the original D11-sized burst and bursts larger than 1 KiB.
        payload = '- resize %03d 中文 日本語 ' % i + 'abcdef中文' * (35 if i % 2 == 0 else 140)
        start = time.monotonic()
        os.write(master, ('a' + payload).encode())
        pump(.01)
        if i % 2 == 0:
            # Queue resize and Enter while only our test child is stopped. This
            # exercises a single readiness batch without timing assumptions.
            proc.send_signal(signal.SIGSTOP)
            waited, status = os.waitpid(proc.pid, os.WUNTRACED)
            assert waited == proc.pid and os.WIFSTOPPED(status)
        rows, cols = (24, 128) if i % 2 == 0 else (16, 60)
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        os.write(master, b'\r')
        if i % 2 == 0:
            proc.send_signal(signal.SIGCONT)
        text += payload + '\n'
        result['phase'] = 'submit'
        expect(text)
        result['phase'] = 'cancel-ack'
        cancel_editor()
        result['iterations'].append({'iteration': i + 1, 'bytes': len(payload.encode()),
                                     'rows': rows, 'columns': cols,
                                     'queued_while_stopped': i % 2 == 0,
                                     'seconds': round(time.monotonic() - start, 4), 'status': 'pass'})
    os.write(master, b'q')
    deadline = time.monotonic() + 5
    while proc.poll() is None and time.monotonic() < deadline:
        pump(.01)
    assert proc.poll() == 0, 'TUI did not exit cleanly'
    listed = subprocess.run([str(args.binary), 'list', '--json'], env=env,
                            capture_output=True, timeout=10, check=True)
    assert json.loads(listed.stdout) == text.splitlines()
    result['status'] = 'pass'
    print('D11 resize/input/Enter exact-byte persistence: %d/%d PASS' % (args.repeat, args.repeat))
except BaseException as error:
    result['status'] = 'fail'
    result['error'] = str(error)
    result['actual_tail'] = target.read_text()[-240:] if target.exists() else None
    print(json.dumps(result, ensure_ascii=False), flush=True)
    raise
finally:
    if proc.poll() is None:
        proc.send_signal(signal.SIGCONT)
        proc.kill()
        deadline = time.monotonic() + 5
        while proc.poll() is None and time.monotonic() < deadline:
            pump(.01)
    drain()
    os.close(master)
    (args.base / 'resize-result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    if result.get('status') != 'pass':
        (args.base / 'resize-failure.ansi').write_bytes(transcript)
