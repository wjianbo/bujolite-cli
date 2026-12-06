"""Opt-in device acceptance. Uses only an explicit binary and a new child directory."""
import datetime, fcntl, hashlib, json, os, pathlib, pty, select, signal, struct, subprocess, sys, termios, time

if len(sys.argv) != 3:
    raise SystemExit("Usage: python3 tests/device_acceptance.py ABSOLUTE_BINARY EXISTING_TEST_BASE")

binary = pathlib.Path(sys.argv[1]).resolve(strict=True)
base = pathlib.Path(sys.argv[2]).resolve(strict=True)
root = base / 'offline-pty-ctty'
root.mkdir(mode=0o700)  # refuse accidental reuse
result = {'schema': 1, 'binary_sha256': hashlib.sha256(binary.read_bytes()).hexdigest(), 'root': str(root), 'tests': []}
env = {k:v for k,v in os.environ.items() if not k.startswith(('BUJOLITE_', 'GH_TOKEN', 'GITHUB_TOKEN'))}
env.update(BUJOLITE_DIR=str(root), TERM='xterm-256color', LANG='C.UTF-8', LC_ALL='C.UTF-8')
today = datetime.date.today()
target = root / today.strftime('%Y/%m/%d.txt')
transcript = bytearray()
proc = None
master = None

def command(*args):
    return subprocess.run([str(binary), *args], env=env, capture_output=True, timeout=15)

def mark(name, **detail):
    result['tests'].append({'id': name, 'status': 'pass', **detail})
    print(name + ': PASS', flush=True)

def start():
    global master, proc
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 20, 80, 0, 0))
    def setup_terminal():
        os.setsid()
        fcntl.ioctl(0, termios.TIOCSCTTY, 0)
    proc = subprocess.Popen([str(binary)], stdin=slave, stdout=slave, stderr=slave, env=env, preexec_fn=setup_terminal)
    os.close(slave)
    time.sleep(.5)
    drain()
    assert proc.poll() is None, 'TUI failed to start'

def drain():
    while select.select([master], [], [], 0)[0]:
        try:
            data = os.read(master, 65536)
        except OSError:
            break
        if not data: break
        transcript.extend(data)

def send(data):
    os.write(master, data.encode() if isinstance(data,str) else data)
    time.sleep(.12)
    drain()

def expect(text):
    until = time.monotonic() + 30
    while time.monotonic() < until:
        drain()
        if target.exists() and target.read_text() == text: return
        assert proc.poll() is None, 'TUI exited unexpectedly'
        time.sleep(.03)
    raise AssertionError('Persisted text differs: ' + repr(target.read_text() if target.exists() else None))

def wait_for_exit(timeout=5):
    deadline = time.monotonic() + timeout
    while proc.poll() is None and time.monotonic() < deadline:
        drain()
        time.sleep(.01)
    if proc.poll() is None:
        raise subprocess.TimeoutExpired(str(binary), timeout)
    return proc.returncode

def stop(kill=False):
    if kill: proc.kill()
    else: send('q')
    assert wait_for_exit() == (-signal.SIGKILL if kill else 0)
    drain()
    os.close(master)

try:
    assert command('--help').returncode == 0
    assert command('path').stdout.decode().strip() == str(root)
    mark('D01-start-path')
    start()
    assert b'BUJOLITE' in transcript
    mark('D02-tui-start-80x20')
    for args in [('add','--','. must be blocked'), ('list','--json'), ('sync',)]:
        r = command(*args)
        assert r.returncode != 0 and b'Unable to lock' in r.stderr
    mark('D03-lock-blocks-add-list-sync')
    send('a. 中文 日本語 English\r')
    first = '. 中文 日本語 English\n'
    expect(first)
    send('连续入力\r')
    both = first + '. 连续入力\n'
    expect(both)
    send(b'\x1b')
    mark('D04-add-continuous-unicode')
    send('a- cancelled new draft')
    send(b'\x1b')
    expect(both)
    send('e cancelled edit')
    send(b'\x1b')
    expect(both)
    mark('D05-cancel-new-and-existing')
    send('e edited\r')
    both = first + '. 连续入力 edited\n'
    expect(both)
    mark('D06-edit-in-place')
    send(' ')
    expect(first + 'x 连续入力 edited\n')
    send(' ')
    expect(both)
    mark('D07-task-toggle-both-directions')
    send('dn')
    expect(both)
    send('d')
    send(b'\x1b')
    expect(both)
    send('dy')
    expect(first)
    mark('D08-delete-confirm-and-two-cancels')
    send('a- tail\r')
    expect(first + '- tail\n')
    send(b'\x1b')
    send(b'\x1b[A')
    send('a- inserted\r')
    text = first + '- inserted\n- tail\n'
    expect(text)
    send(b'\x1b')
    mark('D09-inline-insert-order')
    send('a- cafe\u0301')
    send(b'\x7f')
    send('日\r')
    text = first + '- inserted\n- caf日\n- tail\n'
    expect(text)
    send(b'\x1b')
    mark('D10-grapheme-backspace')
    long = '- 长行日本語' + 'abcdef中文' * 35
    send('a' + long)
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', 24, 128, 0, 0))
    time.sleep(.2)
    send('\r')
    text = first + '- inserted\n- caf日\n' + long + '\n- tail\n'
    expect(text)
    send(b'\x1b')
    mark('D11-long-line-and-resize-data', physical_wrapping='not verified; current UI does not wrap')
    send(b'\x1b[D')
    send('t')
    time.sleep(.2)
    expect(text)
    stop()
    listed = command('list','--json')
    assert listed.returncode == 0 and json.loads(listed.stdout) == text.splitlines()
    mark('D12-date-today-normal-restart-persistence')
    start()
    send('a. before process kill\r')
    persisted = text.splitlines()
    persisted.insert(1, '. before process kill')
    text = '\n'.join(persisted) + '\n'
    expect(text)
    stop(kill=True)
    assert json.loads(command('list','--json').stdout) == persisted
    start()
    stop()
    mark('D13-sigkill-restart-lock-release-persistence', scope='process kill; no device reboot or power loss')
    invalid = command('add','--date','2026-02-30','--','bad')
    assert invalid.returncode != 0 and target.read_text() == text
    for value in ['', '.', 'a\nb', 'a\rb']:
        assert command('add','--',value).returncode != 0
    mark('D14-invalid-input-preserves-file')
    result['status'] = 'pass'
except Exception as error:
    result['status'] = 'fail'
    result['error'] = str(error)
    raise
finally:
    if proc is not None and proc.poll() is None:
        proc.send_signal(signal.SIGCONT)
        proc.kill()
        try:
            wait_for_exit()
        except subprocess.TimeoutExpired:
            result['cleanup_error'] = 'Test child did not exit within bounded cleanup'
    (base/'offline-result-ctty.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    (base/'offline-pty-ctty.ansi').write_bytes(transcript)
