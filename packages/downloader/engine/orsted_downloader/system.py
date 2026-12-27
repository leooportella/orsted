import contextlib
import os
import signal
import subprocess
import tempfile
import time

WINDOWS = os.name == "nt"
QUIET = {"creationflags": 0x08000000} if WINDOWS else {}

if WINDOWS:
    import ctypes
    import msvcrt
    from ctypes import wintypes

    K = ctypes.WinDLL("kernel32", use_last_error=True)
    K.CreateJobObjectW.restype = K.OpenProcess.restype = K.GetCurrentProcess.restype = wintypes.HANDLE
    K.CreateJobObjectW.argtypes = [wintypes.LPVOID, wintypes.LPCWSTR]
    K.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    K.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    K.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
    K.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD]
    K.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    K.CloseHandle.argtypes = [wintypes.HANDLE]

    class Limits(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("flags", wintypes.DWORD), ("c", ctypes.c_size_t), ("d", ctypes.c_size_t), ("e", wintypes.DWORD), ("f", ctypes.c_size_t), ("g", wintypes.DWORD), ("h", wintypes.DWORD), ("io", ctypes.c_uint64 * 6), ("m", ctypes.c_size_t * 4)]

    def group():
        h = K.CreateJobObjectW(None, None)
        if not h:
            return None
        i = Limits(flags=0x2000)
        K.SetInformationJobObject(h, 9, ctypes.byref(i), ctypes.sizeof(i))
        return h

    OWN = None


def guard():
    global OWN
    if WINDOWS:
        OWN = group()
        if OWN:
            K.AssignProcessToJobObject(OWN, K.GetCurrentProcess())


def lead():
    if not WINDOWS:
        os.setpgid(0, 0)


class Child:
    def __init__(self, args, **k):
        self.p = subprocess.Popen(args, **QUIET, **k)
        self.job = None
        if WINDOWS:
            self.job = group()
            if self.job:
                K.AssignProcessToJobObject(self.job, wintypes.HANDLE(int(self.p._handle)))

    def end(self):
        if WINDOWS:
            job, self.job = self.job, None
            if job:
                K.TerminateJobObject(job, 1)
                K.CloseHandle(job)
            with contextlib.suppress(OSError):
                self.p.kill()
            return
        for target in (os.killpg, os.kill):
            with contextlib.suppress(OSError):
                target(self.p.pid, signal.SIGKILL)


def alive(pid):
    if not WINDOWS:
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
        except PermissionError:
            return True
    h = K.OpenProcess(0x1000, False, pid)
    if not h:
        return ctypes.get_last_error() == 5
    try:
        code = wintypes.DWORD()
        return bool(K.GetExitCodeProcess(h, ctypes.byref(code))) and code.value == 259
    finally:
        K.CloseHandle(h)


@contextlib.contextmanager
def lock(path):
    with open(path, "a+b" if WINDOWS else "w") as f:
        if WINDOWS:
            until = time.monotonic() + 30
            while True:
                try:
                    f.seek(0)
                    msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if time.monotonic() > until:
                        raise
                    time.sleep(0.03)
            try:
                yield
            finally:
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX)
            yield


def swap(source, target):
    for wait in (0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.0) if WINDOWS else ():
        try:
            return os.replace(source, target)
        except PermissionError:
            time.sleep(wait)
    os.replace(source, target)


def erase(path):
    for wait in (0.05, 0.2, 0.5, 1.0) if WINDOWS else ():
        try:
            return os.unlink(path)
        except FileNotFoundError:
            return None
        except PermissionError:
            time.sleep(wait)
    with contextlib.suppress(OSError):
        os.unlink(path)


@contextlib.contextmanager
def scratch(suffix):
    fd, path = tempfile.mkstemp(suffix=suffix)
    os.close(fd)
    try:
        yield path
    finally:
        erase(path)


def writable(folder):
    if not os.path.isdir(folder):
        return False
    if not WINDOWS:
        return os.access(folder, os.W_OK | os.X_OK)
    try:
        path = os.path.join(folder, f".orsted-{os.getpid()}-{time.monotonic_ns()}")
        os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        erase(path)
        return True
    except OSError:
        return False


def downloads(home):
    if WINDOWS and home == os.path.expanduser("~"):
        import uuid
        out = ctypes.c_wchar_p()
        ident = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("374de290-123f-4565-9164-39c4925e467b").bytes_le)
        shell = ctypes.WinDLL("shell32")
        if shell.SHGetKnownFolderPath(ctypes.byref(ident), 0, None, ctypes.byref(out)) == 0 and out.value:
            path = out.value
            ctypes.WinDLL("ole32").CoTaskMemFree(ctypes.cast(out, ctypes.c_void_p))
            return path
    return os.path.join(home, "Downloads")


def program(name):
    return name + ".exe" if WINDOWS else name
