"""Windows ConPTY smoke test using only ctypes and disposable synthetic data."""
import ctypes as c
from ctypes import wintypes as w
import datetime
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import time

if sys.platform != 'win32' or len(sys.argv) != 2:
    raise SystemExit('Usage on Windows: python tests/windows_tui.py PATH_TO_BUJO_EXE')
binary = pathlib.Path(sys.argv[1]).resolve(strict=True)
k = c.WinDLL('kernel32', use_last_error=True)

class Coord(c.Structure):
    _fields_ = [('X', c.c_short), ('Y', c.c_short)]

class Startup(c.Structure):
    _fields_ = [('cb', w.DWORD), ('lpReserved', w.LPWSTR), ('lpDesktop', w.LPWSTR),
                ('lpTitle', w.LPWSTR), ('dwX', w.DWORD), ('dwY', w.DWORD),
                ('dwXSize', w.DWORD), ('dwYSize', w.DWORD), ('dwXCountChars', w.DWORD),
                ('dwYCountChars', w.DWORD), ('dwFillAttribute', w.DWORD),
                ('dwFlags', w.DWORD), ('wShowWindow', w.WORD), ('cbReserved2', w.WORD),
                ('lpReserved2', c.POINTER(c.c_byte)), ('hStdInput', w.HANDLE),
                ('hStdOutput', w.HANDLE), ('hStdError', w.HANDLE)]

class StartupEx(c.Structure):
    _fields_ = [('StartupInfo', Startup), ('lpAttributeList', c.c_void_p)]

class ProcessInfo(c.Structure):
    _fields_ = [('hProcess', w.HANDLE), ('hThread', w.HANDLE),
                ('dwProcessId', w.DWORD), ('dwThreadId', w.DWORD)]

def bind(name, args, result=w.BOOL):
    fn = getattr(k, name)
    fn.argtypes, fn.restype = args, result
    return fn

pipe = bind('CreatePipe', [c.POINTER(w.HANDLE), c.POINTER(w.HANDLE), c.c_void_p, w.DWORD])
close = bind('CloseHandle', [w.HANDLE])
create_console = bind('CreatePseudoConsole', [Coord, w.HANDLE, w.HANDLE, w.DWORD, c.POINTER(w.HANDLE)], c.c_long)
resize = bind('ResizePseudoConsole', [w.HANDLE, Coord], c.c_long)
close_console = bind('ClosePseudoConsole', [w.HANDLE], None)
initialize = bind('InitializeProcThreadAttributeList', [c.c_void_p, w.DWORD, w.DWORD, c.POINTER(c.c_size_t)])
update = bind('UpdateProcThreadAttribute', [c.c_void_p, w.DWORD, c.c_size_t, c.c_void_p, c.c_size_t, c.c_void_p, c.c_void_p])
delete = bind('DeleteProcThreadAttributeList', [c.c_void_p], None)
create_process = bind('CreateProcessW', [w.LPCWSTR, w.LPWSTR, c.c_void_p, c.c_void_p, w.BOOL, w.DWORD, c.c_void_p, w.LPCWSTR, c.POINTER(StartupEx), c.POINTER(ProcessInfo)])
read = bind('ReadFile', [w.HANDLE, c.c_void_p, w.DWORD, c.POINTER(w.DWORD), c.c_void_p])
write = bind('WriteFile', [w.HANDLE, c.c_void_p, w.DWORD, c.POINTER(w.DWORD), c.c_void_p])
wait = bind('WaitForSingleObject', [w.HANDLE, w.DWORD], w.DWORD)
exit_code = bind('GetExitCodeProcess', [w.HANDLE, c.POINTER(w.DWORD)])
terminate = bind('TerminateProcess', [w.HANDLE, w.UINT])

def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())

with tempfile.TemporaryDirectory(prefix='bujo-conpty-') as directory:
    root = pathlib.Path(directory)
    target = root / datetime.date.today().strftime('%Y/%m/%d.txt')
    rin, win, rout, wout, console = [w.HANDLE() for _ in range(5)]
    check(pipe(c.byref(rin), c.byref(win), None, 0))
    check(pipe(c.byref(rout), c.byref(wout), None, 0))
    assert create_console(Coord(80, 24), rin, wout, 0, c.byref(console)) == 0
    output = bytearray()
    def drain():
        buf, count = c.create_string_buffer(65536), w.DWORD()
        while read(rout, buf, len(buf), c.byref(count), None) and count.value:
            output.extend(buf.raw[:count.value])
    reader = threading.Thread(target=drain, daemon=True)
    reader.start()
    size = c.c_size_t()
    initialize(None, 1, 0, c.byref(size))
    attributes = c.create_string_buffer(size.value)
    check(initialize(attributes, 1, 0, c.byref(size)))
    check(update(attributes, 0, 0x00020016, console, c.sizeof(console), None, None))
    startup = StartupEx()
    startup.StartupInfo.cb = c.sizeof(startup)
    # A console-attached CI parent can otherwise donate its own standard
    # handles instead of allowing ConPTY to initialize the child's handles.
    startup.StartupInfo.dwFlags = 0x00000100  # STARTF_USESTDHANDLES
    startup.StartupInfo.hStdInput = w.HANDLE(-1)
    startup.StartupInfo.hStdOutput = w.HANDLE(-1)
    startup.StartupInfo.hStdError = w.HANDLE(-1)
    startup.lpAttributeList = c.cast(attributes, c.c_void_p)
    info = ProcessInfo()
    env = {key: value for key, value in os.environ.items() if not key.startswith(('BUJOLITE_', 'GH_TOKEN', 'GITHUB_TOKEN'))}
    env['BUJOLITE_DIR'] = directory
    block = c.create_unicode_buffer('\0'.join(key + '=' + value for key, value in sorted(env.items())) + '\0\0')
    command = c.create_unicode_buffer(subprocess.list2cmdline([str(binary)]))
    try:
        check(create_process(str(binary), command, None, None, False, 0x00080000 | 0x00000400,
                             block, directory, c.byref(startup), c.byref(info)))
        close(rin); rin = w.HANDLE()
        close(wout); wout = w.HANDLE()
        deadline = time.monotonic() + 10
        while b'BUJOLITE' not in output and time.monotonic() < deadline:
            time.sleep(.02)
        assert b'BUJOLITE' in output, 'ConPTY did not capture startup (%d bytes)' % len(output)
        def send(text):
            data = text.encode('utf8')
            count = w.DWORD()
            check(write(win, data, len(data), c.byref(count), None))
            assert count.value == len(data)
            time.sleep(.15)
        def expect(text):
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                if target.exists() and target.read_text(encoding='utf8') == text:
                    return
                time.sleep(.02)
            raise AssertionError('ConPTY persisted bytes differ from expected synthetic content')
        send('a. Windows 中文 日本語\r')
        text = '. Windows 中文 日本語\n'
        expect(text)
        send('\x1b'); send(' ')
        expect('x Windows 中文 日本語\n')
        send(' '); send('e edited\r')
        text = '. Windows 中文 日本語 edited\n'
        expect(text)
        send('e cancelled'); send('\x1b'); expect(text)
        send('dn'); expect(text)
        send('dy'); expect('')
        long = '- Windows resize 中文 日本語 ' + 'abcdef中文' * 35
        send('a' + long)
        assert resize(console, Coord(100, 20)) == 0
        send('\r'); expect(long + '\n')
        send('\x1b'); send('q')
        assert wait(info.hProcess, 10000) == 0
        status = w.DWORD()
        check(exit_code(info.hProcess, c.byref(status)))
        assert status.value == 0
        print('Windows ConPTY startup/Unicode/add/edit/cancel/toggle/delete/resize/Enter: PASS')
    finally:
        if info.hProcess:
            if wait(info.hProcess, 0) != 0:
                terminate(info.hProcess, 1)
                wait(info.hProcess, 5000)
            close(info.hThread)
            close(info.hProcess)
        delete(attributes)
        close(win)
        close_console(console)
        for handle in [rin, wout]:
            if handle:
                close(handle)
        reader.join(timeout=5)
        close(rout)
