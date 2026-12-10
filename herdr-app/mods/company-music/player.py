import errno
import gzip
import os
import re
import sys
import json
import time
import shutil
import signal
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request
import subprocess
import tempfile
from contextlib import contextmanager

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

WIN_DETACHED_PROCESS = 0x00000008
WIN_CREATE_NO_WINDOW = 0x08000000
WIN_CREATE_BREAKAWAY_FROM_JOB = 0x01000000
ERROR_ACCESS_DENIED = 5
# CREATE_BREAKAWAY_FROM_JOB lets the player outlive the app, but Windows rejects it with
# ERROR_ACCESS_DENIED when the surrounding job object (a terminal, sandbox, or policy) does not
# allow breakaway. Without a fallback every spawn fails and MusicBox reports ffplay/yt-dlp as missing.
_breakaway_allowed = True

def get_subprocess_kwargs(**kwargs):
    kwargs["close_fds"] = True
    if sys.platform == "win32":
        flags = kwargs.get("creationflags", 0) | WIN_DETACHED_PROCESS | WIN_CREATE_NO_WINDOW
        if _breakaway_allowed:
            flags |= WIN_CREATE_BREAKAWAY_FROM_JOB
        kwargs["creationflags"] = flags
        startupinfo = kwargs.get("startupinfo")
        if startupinfo is None:
            startupinfo = subprocess.STARTUPINFO()
            startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            startupinfo.wShowWindow = 0
        kwargs["startupinfo"] = startupinfo
    return kwargs

def breakaway_denied(error, kwargs):
    return (
        sys.platform == "win32"
        and isinstance(error, PermissionError)
        and getattr(error, "winerror", None) == ERROR_ACCESS_DENIED
        and bool(kwargs.get("creationflags", 0) & WIN_CREATE_BREAKAWAY_FROM_JOB)
    )

def spawn_cmd(launch, *args, **kwargs):
    global _breakaway_allowed
    final = get_subprocess_kwargs(**kwargs)
    try:
        return launch(*args, **final)
    except PermissionError as error:
        if not breakaway_denied(error, final):
            raise
        _breakaway_allowed = False
        log_debug("Job object refused CREATE_BREAKAWAY_FROM_JOB; spawning without it")
        return launch(*args, **get_subprocess_kwargs(**kwargs))

def run_cmd(*args, **kwargs):
    return spawn_cmd(subprocess.run, *args, **kwargs)

def popen_cmd(*args, **kwargs):
    return spawn_cmd(subprocess.Popen, *args, **kwargs)

CACHE_DIR = os.environ.get("PIXEL_HQ_CACHE_DIR") or os.path.expanduser("~/.cache/pixel-hq/music")
STATE_FILE = os.path.join(CACHE_DIR, "state.json")
QUEUE_FILE = os.path.join(CACHE_DIR, "queue.json")
PREFETCH_PID_FILE = os.path.join(CACHE_DIR, "prefetch.pid")
HISTORY_FILE = os.path.join(CACHE_DIR, "history.json")
COOKIES_FILE = os.path.join(CACHE_DIR, "cookies.txt")
SC_CLIENT_ID_FILE = os.path.join(CACHE_DIR, "sc_client_id.txt")
LOG_FILE = os.path.join(CACHE_DIR, "player.log")
TOOLS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "tools")

def log_debug(msg):
    try:
        ensure_cache_dir()
        ts = time.strftime("%Y-%m-%d %H:%M:%S")
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(f"[{ts}] [{os.getpid()}] {msg}\n")
    except Exception:
        pass

def set_cache_dir(new_dir):
    global CACHE_DIR, STATE_FILE, QUEUE_FILE, PREFETCH_PID_FILE, HISTORY_FILE, COOKIES_FILE, SC_CLIENT_ID_FILE, LOG_FILE
    CACHE_DIR = new_dir
    STATE_FILE = os.path.join(CACHE_DIR, "state.json")
    QUEUE_FILE = os.path.join(CACHE_DIR, "queue.json")
    PREFETCH_PID_FILE = os.path.join(CACHE_DIR, "prefetch.pid")
    HISTORY_FILE = os.path.join(CACHE_DIR, "history.json")
    COOKIES_FILE = os.path.join(CACHE_DIR, "cookies.txt")
    SC_CLIENT_ID_FILE = os.path.join(CACHE_DIR, "sc_client_id.txt")
    LOG_FILE = os.path.join(CACHE_DIR, "player.log")

DEFAULT_VOLUME = 100
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

def read_volume():
    try:
        with open(os.path.join(CACHE_DIR, "volume.json"), encoding="utf-8") as file:
            volume = json.load(file)
        if type(volume) is int and 0 <= volume <= 100:
            return volume
    except (OSError, ValueError):
        pass
    return DEFAULT_VOLUME

def write_volume(volume):
    ensure_cache_dir()
    file = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=CACHE_DIR, delete=False)
    try:
        with file:
            json.dump(volume, file)
        os.replace(file.name, os.path.join(CACHE_DIR, "volume.json"))
    except OSError:
        os.unlink(file.name)
        raise

@contextmanager
def playback_lock(blocking):
    ensure_cache_dir()
    with open(os.path.join(CACHE_DIR, "playback.lock"), "a+b") as file:
        if sys.platform == "win32":
            import msvcrt
            while True:
                try:
                    msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError as error:
                    if error.errno != errno.EACCES:
                        raise
                    if not blocking:
                        yield False
                        return
                    time.sleep(0.05)
        else:
            import fcntl
            flags = fcntl.LOCK_EX if blocking else fcntl.LOCK_EX | fcntl.LOCK_NB
            try:
                fcntl.flock(file, flags)
            except BlockingIOError:
                yield False
                return
        yield True

def ffplay_volume_port(player_bin):
    try:
        result = run_cmd([player_bin, "-filters"], capture_output=True, encoding="utf-8", errors="replace", timeout=2)
        filter_rows = (line.split() for line in result.stdout.splitlines())
        filters = {columns[1] for columns in filter_rows if len(columns) >= 2}
        if result.returncode or not {"azmq", "asetnsamples"} <= filters:
            return None
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            return listener.getsockname()[1]
    except (OSError, subprocess.SubprocessError):
        return None

def read_zmtp_frame(reader):
    header = reader.read(2)
    if len(header) != 2 or header[0] & 2:
        raise ValueError("Expected a short ZMTP frame")
    body = reader.read(header[1])
    if len(body) != header[1]:
        raise ValueError("Incomplete ZMTP frame")
    return header[0], body

def set_ffplay_volume(port, volume):
    if type(port) is not int or not 1 <= port <= 65535:
        return False
    signature = b"\xff" + bytes(7) + b"\x01\x7f"
    greeting = signature + b"\x03\x00" + b"NULL".ljust(20, b"\0") + bytes(32)
    ready = b"\x05READY\x0bSocket-Type\x00\x00\x00\x03REQ"
    command = f"volume@musicbox volume {volume / 100:.2f}".encode("ascii")
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4) as connection, connection.makefile("rb") as reader:
            connection.sendall(greeting + bytes((4, len(ready))) + ready)
            peer_greeting = reader.read(64)
            if peer_greeting[10:11] != b"\x03" or peer_greeting[12:32] != greeting[12:32]:
                return False
            flags, peer_ready = read_zmtp_frame(reader)
            if flags != 4 or not peer_ready.startswith(b"\x05READY"):
                return False
            connection.sendall(bytes((1, 0, 0, len(command))) + command)
            if read_zmtp_frame(reader) != (1, b""):
                return False
            flags, reply = read_zmtp_frame(reader)
            return flags == 0 and reply.startswith(b"0 ")
    except (OSError, ValueError):
        return False

def player_process_state(proc, stream_url, volume):
    state = {
        "pid": proc.pid,
        "streamUrl": stream_url,
        "volume": volume,
        "volumePort": getattr(proc, "volume_port", None),
    }
    if sys.platform == "darwin":
        state["processStarted"] = mac_player_start(proc.pid)
    return state

def spawn_player_process(player_bin, stream_url, ua, start_seconds=0, volume=None):
    if volume is None:
        volume = read_volume()
    is_ffplay = "ffplay" in os.path.basename(player_bin).lower()
    volume_port = ffplay_volume_port(player_bin) if is_ffplay else None
    if is_ffplay:
        args = [
            player_bin,
            "-nodisp",
            "-autoexit",
            "-volume", "100" if volume_port else str(volume),
            "-loglevel", "quiet",
            "-reconnect", "1",
            "-reconnect_streamed", "1",
            "-reconnect_delay_max", "5",
            "-reconnect_on_network_error", "1",
            "-user_agent", ua
        ]
        if volume_port:
            endpoint = rf"tcp\\://127.0.0.1\\:{volume_port}"
            audio_filter = f"asetnsamples=n=256:p=0,azmq=b={endpoint},volume@musicbox={volume / 100:.2f}"
            args.extend(["-af", audio_filter])
        if start_seconds > 0:
            args.extend(["-ss", str(start_seconds)])
        args.append(stream_url)
    else:
        args = [player_bin, "--no-video", "--really-quiet", f"--user-agent={ua}", f"--volume={volume}"]
        if start_seconds > 0:
            args.extend([f"--start={start_seconds}"])
        args.append(stream_url)

    env = os.environ.copy()
    env["SDL_VIDEODRIVER"] = "dummy"

    try:
        proc = popen_cmd(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            env=env,
            start_new_session=True if sys.platform != "win32" else False
        )
        proc.volume_port = volume_port
        return proc, None
    except Exception as e:
        return None, str(e)
POOL_SIZE = 1
MAX_HISTORY = 3

DEFAULT_PRESETS = [
    {"title": "SomaFM Groove Salad", "url": "https://ice2.somafm.com/groovesalad-128-mp3"},
    {"title": "Nightwave Plaza", "url": "https://radio.plaza.one/mp3"},
    {"title": "SomaFM DEF CON", "url": "https://ice1.somafm.com/defcon-128-mp3"},
    {"title": "SomaFM Drone Zone", "url": "https://ice6.somafm.com/dronezone-128-mp3"},
]

def ensure_cache_dir():
    try:
        os.makedirs(CACHE_DIR, mode=0o700, exist_ok=True)
        if sys.platform != "win32":
            os.chmod(CACHE_DIR, 0o700)
    except OSError:
        pass

def validate_url(raw_url):
    if not isinstance(raw_url, str):
        return False, "URL must be a string."
    url = raw_url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        return False, "Only http:// and https:// URLs are allowed."
    if any(c in url for c in ("\r", "\n", "\0", "\t")):
        return False, "URL contains illegal characters."
    return True, url

def is_valid_player_proc(pid):
    if not pid or pid <= 0:
        return False
    if sys.platform.startswith("linux"):
        exe_path = f"/proc/{pid}/exe"
        try:
            target = os.path.realpath(exe_path)
            base = os.path.basename(target).lower()
            if base in ("ffplay", "mpv"):
                return True
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            pass
        cmd_path = f"/proc/{pid}/cmdline"
        try:
            with open(cmd_path, "rb") as f:
                parts = [p.decode("utf-8", errors="ignore").strip().lower() for p in f.read().split(b"\x00") if p]
                if parts:
                    base0 = os.path.basename(parts[0])
                    if base0 in ("ffplay", "mpv"):
                        return True
                    if base0 in ("python", "python3", "sh", "bash", "dash", "env") and len(parts) > 1:
                        target_arg = parts[1]
                        if base0 == "env" and target_arg in ("python", "python3", "sh", "bash") and len(parts) > 2:
                            target_arg = parts[2]
                        base_script = os.path.basename(target_arg)
                        if base_script in ("ffplay", "mpv"):
                            return True
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            return False
        return False
    elif sys.platform == "win32":
        try:
            import ctypes
            PROCESS_QUERY_LIMITED_INFORMATION = 0x1400
            h = ctypes.windll.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not h:
                return False
            exit_code = ctypes.c_ulong()
            if ctypes.windll.kernel32.GetExitCodeProcess(h, ctypes.byref(exit_code)):
                ctypes.windll.kernel32.CloseHandle(h)
                STILL_ACTIVE = 259
                if exit_code.value != STILL_ACTIVE:
                    return False
            else:
                ctypes.windll.kernel32.CloseHandle(h)
                return False
            return True
        except Exception:
            try:
                os.kill(pid, 0)
                return True
            except OSError:
                return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False

def read_state():
    if not os.path.exists(STATE_FILE):
        return None
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None

def write_state(data):
    ensure_cache_dir()
    tmp_file = f"{STATE_FILE}.tmp.{os.getpid()}"
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
        fd = os.open(tmp_file, flags, 0o600)
        with open(fd, "w", encoding="utf-8") as f:
            json.dump(data, f)
        os.replace(tmp_file, STATE_FILE)
        if sys.platform != "win32":
            try:
                os.chmod(STATE_FILE, 0o600)
            except OSError:
                pass
    except Exception:
        if os.path.exists(tmp_file):
            try:
                os.remove(tmp_file)
            except OSError:
                pass

def clear_state():
    if os.path.exists(STATE_FILE):
        try:
            os.remove(STATE_FILE)
        except OSError:
            pass

def read_queue():
    if not os.path.exists(QUEUE_FILE):
        return None
    try:
        with open(QUEUE_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None

def write_queue(data):
    ensure_cache_dir()
    tmp_file = f"{QUEUE_FILE}.tmp.{os.getpid()}"
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
        fd = os.open(tmp_file, flags, 0o600)
        with open(fd, "w", encoding="utf-8") as f:
            json.dump(data, f)
        os.replace(tmp_file, QUEUE_FILE)
        if sys.platform != "win32":
            try:
                os.chmod(QUEUE_FILE, 0o600)
            except OSError:
                pass
    except Exception:
        if os.path.exists(tmp_file):
            try:
                os.remove(tmp_file)
            except OSError:
                pass

def read_prefetch_pid():
    try:
        with open(PREFETCH_PID_FILE, "r", encoding="utf-8") as f:
            pid = int(f.read().strip())
        return pid if pid > 0 else None
    except (OSError, ValueError):
        return None

def is_prefetch_worker(pid):
    args = [sys.executable, os.path.abspath(__file__), "prefetch"]
    try:
        if sys.platform.startswith("linux"):
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                return f.read() == b"\0".join(map(os.fsencode, args)) + b"\0"
        result = run_cmd(["/bin/ps", "-ww", "-p", str(pid), "-o", "args="],
                         capture_output=True, text=True, timeout=3)
        if result.returncode != 0:
            return False
        commands = [" ".join(args)]
        if sys.platform == "darwin":
            # Framework builds can exec Python.app after launch.
            framework = os.path.realpath(os.path.join(sys.base_prefix, "Resources/Python.app/Contents/MacOS/Python"))
            commands.append(" ".join([framework, *args[1:]]))
        return result.stdout.strip() in commands
    except (OSError, ValueError, subprocess.SubprocessError):
        return False

def kill_prefetch_worker():
    pid = read_prefetch_pid()
    if pid is not None:
        try:
            if sys.platform == "win32":
                run_cmd(["taskkill", "/F", "/PID", str(pid)], capture_output=True, timeout=2)
            elif is_prefetch_worker(pid):
                os.kill(pid, signal.SIGKILL)
        except (OSError, subprocess.SubprocessError):
            pass
    try:
        os.remove(PREFETCH_PID_FILE)
    except OSError:
        pass

def clear_queue():
    kill_prefetch_worker()
    if os.path.exists(QUEUE_FILE):
        try:
            os.remove(QUEUE_FILE)
        except OSError:
            pass

def suspend_process(pid):
    if not pid or pid <= 0:
        return False
    if sys.platform == "win32":
        try:
            import ctypes
            PROCESS_SUSPEND_RESUME = 0x0800
            handle = ctypes.windll.kernel32.OpenProcess(PROCESS_SUSPEND_RESUME, False, pid)
            if handle:
                try:
                    res = ctypes.windll.ntdll.NtSuspendProcess(handle)
                    return res == 0
                finally:
                    ctypes.windll.kernel32.CloseHandle(handle)
        except Exception:
            return False
        return False
    else:
        try:
            os.kill(pid, signal.SIGSTOP)
            return True
        except OSError:
            return False

def resume_process(pid):
    if not pid or pid <= 0:
        return False
    if sys.platform == "win32":
        try:
            import ctypes
            PROCESS_SUSPEND_RESUME = 0x0800
            handle = ctypes.windll.kernel32.OpenProcess(PROCESS_SUSPEND_RESUME, False, pid)
            if handle:
                try:
                    res = ctypes.windll.ntdll.NtResumeProcess(handle)
                    return res == 0
                finally:
                    ctypes.windll.kernel32.CloseHandle(handle)
        except Exception:
            return False
        return False
    else:
        try:
            os.kill(pid, signal.SIGCONT)
            return True
        except OSError:
            return False

def mac_player_start(pid, legacy_url=None):
    try:
        if os.getpgid(pid) != pid:
            return None
        result = run_cmd(
            ["/bin/ps", "-ww", "-p", str(pid), "-o", "ucomm=", "-o", "lstart=", "-o", "args="],
            capture_output=True, text=True, timeout=3, env={**os.environ, "LC_ALL": "C", "TZ": "UTC"},
        )
    except (OSError, subprocess.SubprocessError):
        return None
    fields = result.stdout.split(maxsplit=6)
    if result.returncode != 0 or len(fields) != 7:
        return None
    name, *started, command = fields
    if name not in ("ffplay", "mpv"):
        return None
    if legacy_url:
        command = command.rstrip()
        executable, _, args = command.partition(" -")
        if os.path.basename(executable) != name or not command.endswith(" " + legacy_url):
            return None
        if name == "ffplay":
            if not args.startswith("nodisp -autoexit -volume ") or f" -user_agent {USER_AGENT} " not in args:
                return None
        elif not args.startswith(f"-no-video --really-quiet --user-agent={USER_AGENT} --volume="):
            return None
    return " ".join(started)

def is_current_player(state):
    pid = state.get("pid")
    if not pid or not state.get("url"):
        return False
    if sys.platform != "darwin":
        return is_valid_player_proc(pid)
    expected = state.get("processStarted")
    if expected:
        return mac_player_start(pid) == expected
    return mac_player_start(pid, state.get("streamUrl") or state["url"]) is not None

def stop_process(state, is_paused=False):
    if not is_current_player(state):
        return
    pid = state["pid"]
    if is_paused:
        resume_process(pid)
    if sys.platform != "win32":
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            return
        deadline = time.time() + 1.2
        while time.time() < deadline:
            if not is_current_player(state):
                return
            time.sleep(0.08)
        if is_current_player(state):
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
    else:
        try:
            run_cmd(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True, timeout=3)
        except Exception:
            pass

def stop_current_player(keep_queue=False):
    kill_prefetch_worker()
    current = read_state()
    if current:
        stop_process(current, current.get("status") == "paused")
    if not keep_queue:
        clear_queue()
        clear_state()

def path_candidates(name):
    path = os.environ.get("PATH", os.defpath)
    for directory in path.split(os.pathsep):
        candidate = shutil.which(name, path=directory or os.curdir)
        if candidate:
            yield candidate

def find_runnable(candidates, budget=4, command_timeout=3):
    deadline = time.monotonic() + budget
    checked = set()
    for candidate, version_arg in candidates:
        command = candidate if isinstance(candidate, list) else [candidate]
        key = (os.path.normcase(os.path.abspath(command[0])), *command[1:])
        if key in checked:
            continue
        checked.add(key)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            result = run_cmd([*command, version_arg], capture_output=True, timeout=min(command_timeout, remaining))
            if result.returncode == 0 and result.stdout.strip():
                return candidate
        except (OSError, subprocess.SubprocessError):
            pass
    return None

def player_candidates():
    for name in ("ffplay", "mpv"):
        yield from path_candidates(name)
    if sys.platform == "win32":
        locations = [
            os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Links\ffplay.exe"),
            os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Links\mpv.exe"),
            r"C:\Program Files\ffmpeg\bin\ffplay.exe",
            r"C:\ProgramData\chocolatey\bin\ffplay.exe",
            os.path.expanduser(r"~\scoop\shims\ffplay.exe"),
            os.path.join(TOOLS_DIR, "ffplay.exe"),
            os.path.join(TOOLS_DIR, "mpv.exe"),
        ]
        yield from (path for path in locations if os.path.isfile(path))
        winget_pkgs = os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Packages")
        for root, _dirs, files in os.walk(winget_pkgs):
            if "ffplay.exe" in files:
                yield os.path.join(root, "ffplay.exe")
    elif sys.platform == "darwin":
        locations = ("/opt/homebrew/bin/ffplay", "/usr/local/bin/ffplay", "/opt/homebrew/bin/mpv", "/usr/local/bin/mpv")
        yield from (path for path in locations if os.path.isfile(path))

def find_player_bin():
    return find_runnable(
        (path, "--version" if os.path.basename(path).lower() in ("mpv", "mpv.exe") else "-version")
        for path in player_candidates()
    )

def ytdlp_candidates():
    yield from path_candidates("yt-dlp")
    exe_name = "yt-dlp.exe" if sys.platform == "win32" else "yt-dlp"
    script_folder = "Scripts" if sys.platform == "win32" else "bin"
    locations = [os.path.join(os.path.dirname(sys.executable), script_folder, exe_name)]
    try:
        import site
        if getattr(site, "USER_BASE", None):
            locations.append(os.path.join(site.USER_BASE, script_folder, exe_name))
    except ImportError:
        pass
    if sys.platform == "win32":
        locations.extend((
            os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Links\yt-dlp.exe"),
            os.path.expanduser(r"~\scoop\shims\yt-dlp.exe"),
            os.path.join(TOOLS_DIR, exe_name),
        ))
    elif sys.platform == "darwin":
        locations.extend(("/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp"))
    yield from (path for path in locations if os.path.isfile(path))
    if sys.platform == "win32":
        local_py = os.path.expanduser(r"~\AppData\Local\Programs\Python")
        try:
            for entry in os.listdir(local_py):
                candidate = os.path.join(local_py, entry, "Scripts", exe_name)
                if os.path.isfile(candidate):
                    yield candidate
        except OSError:
            pass
    yield [sys.executable, "-m", "yt_dlp"]

def find_ytdlp_bin():
    return find_runnable(((candidate, "--version") for candidate in ytdlp_candidates()), budget=10, command_timeout=6)

def is_extractor_url(url):
    u = url.lower()
    return "youtube.com" in u or "youtu.be" in u or "soundcloud.com" in u

def extract_stream_info(url):
    yt_dlp = find_ytdlp_bin()
    if not yt_dlp:
        return None, None, 0, "yt-dlp is required for YouTube and SoundCloud streams. Install via pip install yt-dlp or your package manager."
    clean_url = url
    if "youtube.com/watch" in clean_url and "&list=" in clean_url:
        try:
            parsed = urllib.parse.urlparse(clean_url)
            qs = urllib.parse.parse_qs(parsed.query)
            if "v" in qs:
                clean_url = f"{parsed.scheme}://{parsed.netloc}{parsed.path}?v={qs['v'][0]}"
        except Exception:
            pass
    cmd = yt_dlp if isinstance(yt_dlp, list) else [yt_dlp]
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    extra_args = []
    if os.path.isfile(COOKIES_FILE):
        extra_args.extend(["--cookies", COOKIES_FILE])
    try:
        r = run_cmd(
            [*cmd, "--encoding", "utf-8", "--no-warnings", "--no-playlist", *extra_args, "--extractor-args", "youtube:player_client=ios,android,web", "-f", "ba/b", "--print", "%(title)s", "--print", "%(duration)s", "-g", clean_url],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            timeout=22
        )
        if r.returncode == 0 and r.stdout.strip():
            lines = [line.strip() for line in r.stdout.strip().splitlines() if line.strip()]
            stream_url = next((line for line in reversed(lines) if line.startswith("http://") or line.startswith("https://")), None)
            if stream_url:
                non_url = [l for l in lines if not (l.startswith("http://") or l.startswith("https://"))]
                duration = 0
                title_parts = []
                for l in non_url:
                    if duration == 0 and (l.isdigit() or (l.replace(".", "", 1).isdigit() and "." in l)):
                        try:
                            duration = int(float(l))
                            continue
                        except Exception:
                            pass
                    title_parts.append(l)
                title = " ".join(title_parts).strip() if title_parts else derive_direct_title(url)
                return title, stream_url, duration, None
        err_msg = r.stderr.strip() if r.stderr else ""
        if "Sign in to confirm you're not a bot" in err_msg or "Sign in to confirm you’re not a bot" in err_msg:
            log_debug(f"cmd_extract_stream_info bot_check: {err_msg}")
            return None, None, 0, "YouTube anti-bot challenge: YouTube temporarily blocked this IP due to continuous playback ('Sign in to confirm you're not a bot'). You can switch networks/VPN or wait 30-60 minutes."
        log_debug(f"cmd_extract_stream_info error: returncode={r.returncode}, stderr={err_msg}")
        if "requested format is not available" in err_msg.lower():
            return None, None, 0, "This video’s audio stream is unavailable. Try again or choose another video."
    except subprocess.TimeoutExpired:
        log_debug("cmd_extract_stream_info timed out")
        return None, None, 0, "Opening the audio stream took too long. Try again."
    except Exception as e:
        log_debug(f"cmd_extract_stream_info exception: {e}")

    return None, None, 0, "Could not open the audio stream. Try again or choose another track."

def derive_direct_title(url):
    try:
        parsed = urllib.parse.urlparse(url)
        path = parsed.path.rstrip("/")
        name = os.path.basename(path)
        if name:
            clean = os.path.splitext(name)[0].replace("-", " ").replace("_", " ")
            if clean:
                return clean.title()
        if parsed.netloc:
            return parsed.netloc
    except Exception:
        pass
    return "Audio Stream"

def is_playlist_url(url):
    u = url.lower()
    return ("youtube.com" in u or "youtu.be" in u) and ("list=" in u)

def extract_video_id(url):
    try:
        parsed = urllib.parse.urlparse(url)
        netloc = parsed.netloc.lower()
        if "youtube.com" in netloc or "youtu.be" in netloc:
            if "youtu.be" in netloc:
                path = parsed.path.strip("/")
                if path:
                    return path.split("/")[0].split("?")[0]
            qs = urllib.parse.parse_qs(parsed.query)
            if "v" in qs and qs["v"]:
                return qs["v"][0]
            path = parsed.path.strip("/").split("/")
            if len(path) >= 2 and path[0] in ("shorts", "embed", "v"):
                return path[1]
    except Exception:
        pass
    return None

def extract_playlist_items(url, limit=25):
    yt_dlp = find_ytdlp_bin()
    if not yt_dlp:
        return []
    cmd = yt_dlp if isinstance(yt_dlp, list) else [yt_dlp]
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    extra_args = []
    if os.path.isfile(COOKIES_FILE):
        extra_args.extend(["--cookies", COOKIES_FILE])
    try:
        r = run_cmd(
            [*cmd, "--encoding", "utf-8", "--no-warnings", "--flat-playlist", "--playlist-end", str(limit), *extra_args, "--print", "%(id)s\t%(title)s\t%(duration)s", url],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            timeout=18
        )
        items = []
        if r.returncode == 0 and r.stdout.strip():
            for line in r.stdout.strip().splitlines():
                parts = line.split("\t")
                if len(parts) >= 2 and parts[0].strip():
                    v_id = parts[0].strip()
                    t = parts[1].strip() or "YouTube Track"
                    d_str = parts[2].strip() if len(parts) > 2 else ""
                    dur = 0
                    try:
                        if d_str and d_str != "NA":
                            dur = int(float(d_str))
                    except Exception:
                        pass
                    items.append({
                        "id": v_id,
                        "title": t,
                        "duration": dur,
                        "url": f"https://www.youtube.com/watch?v={v_id}",
                        "stream_url": None,
                        "resolved_at": 0
                    })
        return items
    except Exception:
        return []

def launch_prefetch_worker():
    pid = read_prefetch_pid()
    if pid is not None:
        if sys.platform == "win32":
            if pid == os.getpid():
                return
            try:
                os.kill(pid, 0)
                return
            except OSError:
                pass
        elif is_prefetch_worker(pid):
            return
    kill_prefetch_worker()
    py = sys.executable
    if sys.platform == "win32" and py.lower().endswith("python.exe"):
        pyw = py[:-4] + "w.exe"
        if os.path.isfile(pyw):
            py = pyw
    script = os.path.abspath(__file__)
    args = [py, script, "prefetch"]
    try:
        ensure_cache_dir()
        proc = popen_cmd(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            start_new_session=True if sys.platform != "win32" else False
        )
        with open(PREFETCH_PID_FILE, "w", encoding="utf-8") as f:
            f.write(str(proc.pid))
    except Exception:
        pass

def cmd_prefetch():
    idle_count = 0
    while True:
        queue = read_queue()
        if not queue:
            break

        if queue.get("needs_expansion") and queue.get("playlist_url"):
            p_url = queue["playlist_url"]
            full_items = extract_playlist_items(p_url, limit=25)
            q_fresh = read_queue()
            if q_fresh and q_fresh.get("needs_expansion"):
                if full_items:
                    cur_items = q_fresh.get("items", [])
                    cur_id = cur_items[0]["id"] if cur_items else None
                    matched_idx = 0
                    if cur_id:
                        for idx, it in enumerate(full_items):
                            if it["id"] == cur_id:
                                matched_idx = idx
                                if cur_items:
                                    full_items[idx] = cur_items[0]
                                break
                    q_fresh["items"] = full_items
                    q_fresh["current_index"] = matched_idx
                    q_fresh["needs_expansion"] = False
                    write_queue(q_fresh)

                    st = read_state()
                    if st and st.get("playing"):
                        title = full_items[matched_idx].get("title") or "YouTube Track"
                        st["playlist"] = {
                            "index": matched_idx + 1,
                            "total": len(full_items)
                        }
                        st["title"] = f"[{matched_idx + 1}/{len(full_items)}] {title}"
                        write_state(st)
                        update_history_title(p_url, f"Playlist: {title}")
                else:
                    q_fresh["needs_expansion"] = False
                    write_queue(q_fresh)
            queue = read_queue()
            if not queue:
                break

        if not queue.get("items"):
            break

        cur_idx = queue.get("current_index", 0)
        items = queue.get("items", [])
        now = int(time.time())

        target_indices = list(range(cur_idx + 1, min(len(items), cur_idx + 1 + POOL_SIZE)))
        for idx in target_indices:
            q_now = read_queue()
            if not q_now or q_now.get("current_index") != cur_idx:
                break
            it = q_now["items"][idx]
            if it.get("stream_url") and (now - it.get("resolved_at", 0) < 14400):
                continue
            time.sleep(3)
            ext_title, ext_stream, ext_dur, err = extract_stream_info(it["url"])
            if ext_stream:
                q_update = read_queue()
                if not q_update or q_update.get("current_index") != cur_idx:
                    break
                q_update["items"][idx]["stream_url"] = ext_stream
                q_update["items"][idx]["resolved_at"] = int(time.time())
                if ext_title:
                    q_update["items"][idx]["title"] = ext_title
                if ext_dur:
                    q_update["items"][idx]["duration"] = ext_dur
                write_queue(q_update)

        time.sleep(2)
        current = read_state()
        if not current:
            idle_count += 1
            if idle_count > 5:
                break
            continue
        idle_count = 0

    return {"status": "ok"}

def cmd_play_queue_index(index, start_seconds=0):
    queue = read_queue()
    if not queue or not queue.get("items") or index < 0 or index >= len(queue["items"]):
        return {"status": "error", "error": "Invalid queue index", "playing": False}

    stop_current_player(keep_queue=True)

    item = queue["items"][index]
    queue["current_index"] = index
    write_queue(queue)

    stream_url = item.get("stream_url")
    title = item.get("title") or "YouTube Track"
    url = item.get("url")
    duration = item.get("duration", 0)
    now = int(time.time())

    write_state({
        "pid": None,
        "startTime": now,
        "elapsed": start_seconds,
        "duration": duration,
        "currentElapsed": start_seconds,
        "url": url,
        "title": f"[{index + 1}/{len(queue['items'])}] {title}",
        "status": "buffering",
        "playing": False,
        "source": "youtube",
        "playlist": {
            "index": index + 1,
            "total": len(queue["items"])
        },
        "history": read_history()
    })

    if not stream_url or (now - item.get("resolved_at", 0) >= 14400):
        ext_title, ext_stream, ext_dur, err = extract_stream_info(url)
        if err or not ext_stream:
            clear_queue()
            clear_state()
            return {"status": "error", "error": err or "Failed to extract stream", "playing": False}
        stream_url = ext_stream
        if ext_title:
            title = ext_title
        if ext_dur:
            duration = ext_dur
        queue = read_queue()
        if queue and index < len(queue["items"]):
            queue["items"][index]["stream_url"] = stream_url
            queue["items"][index]["title"] = title
            queue["items"][index]["duration"] = duration
            queue["items"][index]["resolved_at"] = int(time.time())
            write_queue(queue)

    player_bin = find_player_bin()
    if not player_bin:
        clear_queue()
        clear_state()
        return {"status": "error", "error": "Neither ffplay nor mpv found. Install ffmpeg or mpv to enable playback.", "playing": False}

    volume = read_volume()
    proc, err = spawn_player_process(player_bin, stream_url, USER_AGENT, start_seconds=start_seconds, volume=volume)
    if err or not proc:
        clear_queue()
        clear_state()
        return {"status": "error", "error": f"Failed to start player process: {err}", "playing": False}

    display_title = f"[{index + 1}/{len(queue['items'])}] {title}"
    state = {
        **player_process_state(proc, stream_url, volume),
        "startTime": int(time.time()),
        "elapsed": start_seconds,
        "duration": duration,
        "currentElapsed": start_seconds,
        "url": url,
        "title": display_title,
        "status": "playing",
        "playing": True,
        "source": "youtube",
        "playlist": {
            "index": index + 1,
            "total": len(queue["items"])
        },
        "history": read_history()
    }
    write_state(state)
    launch_prefetch_worker()
    return state

def read_history():
    if not os.path.exists(HISTORY_FILE):
        return []
    try:
        with open(HISTORY_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            if isinstance(data, list):
                return data[:MAX_HISTORY]
            return []
    except Exception:
        return []

def write_history(data):
    ensure_cache_dir()
    tmp_file = f"{HISTORY_FILE}.tmp.{os.getpid()}"
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
        fd = os.open(tmp_file, flags, 0o600)
        with open(fd, "w", encoding="utf-8") as f:
            json.dump(data[:MAX_HISTORY], f)
        os.replace(tmp_file, HISTORY_FILE)
        if sys.platform != "win32":
            try:
                os.chmod(HISTORY_FILE, 0o600)
            except OSError:
                pass
    except Exception:
        if os.path.exists(tmp_file):
            try:
                os.remove(tmp_file)
            except OSError:
                pass

def clear_history():
    if os.path.exists(HISTORY_FILE):
        try:
            os.remove(HISTORY_FILE)
        except OSError:
            pass

def add_history(url, title=None, item_type=None):
    if not url:
        return
    if not item_type:
        if is_playlist_url(url):
            item_type = "playlist"
        elif is_extractor_url(url):
            item_type = "youtube"
        else:
            item_type = "direct"
    if not title:
        title = derive_direct_title(url) or "Audio Stream"

    current = read_history()
    filtered = [item for item in current if item.get("url") != url]
    entry = {
        "url": url,
        "title": title,
        "type": item_type,
        "played_at": int(time.time())
    }
    updated = [entry] + filtered
    write_history(updated[:MAX_HISTORY])

def update_history_title(url, title):
    if not url or not title:
        return
    current = read_history()
    updated = False
    for item in current:
        if item.get("url") == url:
            item["title"] = title
            updated = True
            break
    if updated:
        write_history(current)

def cmd_play(url, preset_title=None):
    valid, res = validate_url(url)
    if not valid:
        return {"status": "error", "error": res, "playing": False, "history": read_history()}

    if is_playlist_url(res):
        add_history(res, preset_title or "YouTube Playlist", "playlist")
        stop_current_player(keep_queue=False)
        write_state({
            "pid": None,
            "startTime": int(time.time()),
            "url": res,
            "title": "Buffering stream...",
            "status": "buffering",
            "playing": False,
            "source": "youtube",
            "history": read_history()
        })
        video_id = extract_video_id(res)
        init_items = extract_playlist_items(res, limit=25)
        if init_items:
            first_url = init_items[0]["url"]
            video_id = init_items[0]["id"]
            first_title = init_items[0]["title"]
            first_dur = init_items[0]["duration"]
        elif video_id:
            first_url = f"https://www.youtube.com/watch?v={video_id}"
            first_title = "YouTube Track"
            first_dur = 0
            init_items = [{
                "id": video_id,
                "title": first_title,
                "duration": first_dur,
                "url": first_url,
                "stream_url": None,
                "resolved_at": 0
            }]
        else:
            first_url = res
            first_title = "YouTube Track"
            first_dur = 0
            init_items = []

        ext_title, ext_stream, ext_dur, err = extract_stream_info(first_url)
        if err or not ext_stream:
            clear_state()
            return {"status": "error", "error": err or "Failed to extract stream", "playing": False, "history": read_history()}

        if init_items:
            init_items[0]["stream_url"] = ext_stream
            if ext_title:
                init_items[0]["title"] = ext_title
            if ext_dur:
                init_items[0]["duration"] = ext_dur
            init_items[0]["resolved_at"] = int(time.time())

        player_bin = find_player_bin()
        if not player_bin:
            clear_state()
            return {"status": "error", "error": "Neither ffplay nor mpv found. Install ffmpeg or mpv to enable playback.", "playing": False, "history": read_history()}

        volume = read_volume()
        proc, err = spawn_player_process(player_bin, ext_stream, USER_AGENT, volume=volume)
        if err or not proc:
            clear_state()
            return {"status": "error", "error": f"Failed to start player process: {err}", "playing": False, "history": read_history()}

        queue_data = {
            "playlist_url": res,
            "current_index": 0,
            "items": init_items if init_items else [{
                "id": video_id or "track-1",
                "title": ext_title or "YouTube Track",
                "duration": ext_dur or 0,
                "url": first_url,
                "stream_url": ext_stream,
                "resolved_at": int(time.time())
            }],
            "needs_expansion": False
        }
        write_queue(queue_data)

        display_title = ext_title or (init_items[0]["title"] if init_items else "YouTube Track")
        total_count = len(init_items) if init_items else 1
        state = {
            **player_process_state(proc, ext_stream, volume),
            "startTime": int(time.time()),
            "elapsed": 0,
            "duration": ext_dur or (init_items[0]["duration"] if init_items else 0),
            "currentElapsed": 0,
            "url": first_url,
            "title": f"[1/{total_count}] {display_title}",
            "status": "playing",
            "playing": True,
            "source": "youtube",
            "playlist": {
                "index": 1,
                "total": total_count
            },
            "history": read_history()
        }
        write_state(state)
        update_history_title(res, f"Playlist: {display_title}")
        launch_prefetch_worker()
        return state

    item_type = "youtube" if is_extractor_url(res) else "direct"
    init_title = preset_title or (derive_direct_title(res) if item_type == "direct" else "YouTube Track")
    add_history(res, init_title, item_type)

    stop_current_player(keep_queue=False)

    write_state({
        "pid": None,
        "startTime": int(time.time()),
        "url": res,
        "title": preset_title or "Buffering stream...",
        "status": "buffering",
        "playing": False,
        "source": item_type,
        "history": read_history()
    })

    player_bin = find_player_bin()
    if not player_bin:
        clear_state()
        return {"status": "error", "error": "Neither ffplay nor mpv found. Install ffmpeg or mpv to enable playback.", "playing": False, "history": read_history()}

    source = "direct"
    title = preset_title
    stream_url = res
    duration = 0

    if is_extractor_url(res):
        source = "youtube" if "youtu" in res.lower() else "soundcloud"
        ext_title, ext_stream, ext_dur, err = extract_stream_info(res)
        if err:
            clear_state()
            return {"status": "error", "error": err, "playing": False, "history": read_history()}
        stream_url = ext_stream
        title = ext_title or title or derive_direct_title(res)
        if ext_dur:
            duration = ext_dur
        if ext_title:
            update_history_title(res, ext_title)
    else:
        if not title:
            title = derive_direct_title(res)
            update_history_title(res, title)

    volume = read_volume()
    proc, err = spawn_player_process(player_bin, stream_url, USER_AGENT, volume=volume)
    if err or not proc:
        clear_state()
        return {"status": "error", "error": f"Failed to start player process: {err}", "playing": False, "history": read_history()}

    state = {
        **player_process_state(proc, stream_url, volume),
        "startTime": int(time.time()),
        "elapsed": 0,
        "duration": duration,
        "currentElapsed": 0,
        "url": res,
        "title": title,
        "status": "playing",
        "playing": True,
        "source": source,
        "history": read_history()
    }
    write_state(state)
    return state

def restart_at_volume(current, volume):
    player_bin = find_player_bin()
    if not player_bin:
        return None, "Install ffplay or mpv to change the volume."

    stream_url = current.get("streamUrl") or current.get("url")
    if not stream_url:
        return None, "Restart the stream to change its volume."
    if not current.get("streamUrl") and is_extractor_url(stream_url):
        _, stream_url, _, error = extract_stream_info(stream_url)
        if not stream_url or error:
            return None, error or "Could not resolve the stream."

    now = int(time.time())
    paused = current["status"] == "paused"
    elapsed = current.get("elapsed", 0)
    if not paused:
        elapsed += max(0, now - current.get("startTime", now))
    duration = current.get("duration", 0)
    seek = min(elapsed, max(0, duration - 1)) if duration > 0 else 0
    proc, error = spawn_player_process(player_bin, stream_url, USER_AGENT, start_seconds=seek, volume=volume)
    if not proc:
        return None, f"Could not change the player volume: {error}"

    stop_process(current, paused)
    updated = {
        **current,
        **player_process_state(proc, stream_url, volume),
        "startTime": now,
        "elapsed": seek if duration > 0 else elapsed,
        "currentElapsed": seek if duration > 0 else elapsed,
        "status": "playing",
        "playing": True,
        "history": read_history(),
    }
    write_state(updated)
    return updated, None

def cmd_volume(raw_volume):
    try:
        volume = int(raw_volume)
    except (TypeError, ValueError):
        return {"status": "error", "error": "Volume must be an integer from 0 to 100."}
    if not 0 <= volume <= 100:
        return {"status": "error", "error": "Volume must be an integer from 0 to 100."}

    old_volume = read_volume()
    if old_volume == volume:
        return {"status": "ok", "volume": volume}
    try:
        write_volume(volume)
    except OSError:
        return {"status": "error", "error": "Could not save the volume setting."}

    current = read_state()
    if current and current.get("status") == "playing" and is_current_player(current):
        if set_ffplay_volume(current.get("volumePort"), volume):
            current["volume"] = volume
            write_state(current)
            return current
        updated, error = restart_at_volume(current, volume)
        if error:
            try:
                write_volume(old_volume)
            except OSError:
                return {"status": "error", "volume": volume, "error": f"{error} Saved for the next stream."}
            return {"status": "error", "error": error}
        return updated
    return {"status": "ok", "volume": volume}

def cmd_pause():
    current = read_state()
    if not current or not current.get("pid"):
        return {"status": "idle", "playing": False, "title": "", "url": "", "elapsed": 0, "duration": 0, "currentElapsed": 0, "history": read_history()}
    pid = current["pid"]
    if not is_current_player(current):
        clear_state()
        return {"status": "idle", "playing": False, "title": "", "url": "", "elapsed": 0, "duration": 0, "currentElapsed": 0, "history": read_history()}

    suspend_process(pid)
    now = int(time.time())
    start = current.get("startTime", now)
    current["elapsed"] = current.get("elapsed", 0) + max(0, now - start)
    current["startTime"] = now
    current["currentElapsed"] = current["elapsed"]
    current["status"] = "paused"
    current["playing"] = False
    current["history"] = read_history()
    write_state(current)
    return current

def cmd_resume():
    current = read_state()
    if not current or not current.get("pid"):
        return {"status": "idle", "playing": False, "title": "", "url": "", "elapsed": 0, "duration": 0, "currentElapsed": 0, "history": read_history()}
    pid = current["pid"]
    if not is_current_player(current):
        clear_state()
        return {"status": "idle", "playing": False, "title": "", "url": "", "elapsed": 0, "duration": 0, "currentElapsed": 0, "history": read_history()}

    volume = read_volume()
    if current.get("volume", DEFAULT_VOLUME) != volume:
        updated, error = restart_at_volume(current, volume)
        return {**current, "error": error} if error else updated

    resume_process(pid)
    current["startTime"] = int(time.time())
    current["status"] = "playing"
    current["playing"] = True
    current["history"] = read_history()
    write_state(current)
    return current

def cmd_stop():
    stop_current_player(keep_queue=False)
    return {"status": "idle", "playing": False, "title": "", "url": "", "source": "direct", "elapsed": 0, "duration": 0, "currentElapsed": 0, "history": read_history()}

def cmd_status():
    current = read_state()
    if not current:
        return {"status": "idle", "playing": False, "title": "", "url": "", "source": "direct", "elapsed": 0, "duration": 0, "currentElapsed": 0, "history": read_history()}

    status = current.get("status")
    if status == "error":
        return current
    if status == "buffering":
        if int(time.time()) - current.get("startTime", 0) <= 35:
            current["currentElapsed"] = current.get("elapsed", 0)
            current["history"] = read_history()
            return current

    if status == "paused" and is_current_player(current):
        current["currentElapsed"] = current.get("elapsed", 0)
        current["history"] = read_history()
        return current

    if status == "playing" and current.get("pid"):
        now = int(time.time())
        base = current.get("elapsed", 0)
        dur = current.get("duration", 0)
        current_elapsed = base + max(0, now - current.get("startTime", now))
        current["currentElapsed"] = current_elapsed
        current["history"] = read_history()

        if is_current_player(current):
            return current

        is_expired = dur > 0 and current_elapsed >= dur + 1.5

        is_completed = is_expired or (dur > 0 and current_elapsed >= max(15, min(dur - 3, int(dur * 0.95)))) or (dur == 0 and current_elapsed >= 15)

        queue = read_queue()
        if queue and queue.get("items"):
            cur_idx = queue.get("current_index", 0)
            items = queue.get("items", [])
            if is_completed:
                if cur_idx + 1 < len(items):
                    res = cmd_play_queue_index(cur_idx + 1)
                    res["history"] = read_history()
                    return res
                else:
                    clear_queue()
            else:
                retry_count = current.get("retry_count", 0)
                if retry_count < 1 and cur_idx < len(items):
                    current["retry_count"] = retry_count + 1
                    items[cur_idx]["stream_url"] = None
                    items[cur_idx]["resolved_at"] = 0
                    queue["items"] = items
                    write_queue(queue)
                    res = cmd_play_queue_index(cur_idx, start_seconds=current_elapsed)
                    res["retry_count"] = retry_count + 1
                    write_state(res)
                    return res
                else:
                    clear_queue()
        elif dur > 0 and current_elapsed + 3 < dur:
            current.update(pid=None, status="error", playing=False, error="The audio stream stopped unexpectedly. Try playing it again.")
            write_state(current)
            return current

    clear_state()
    return {"status": "idle", "playing": False, "title": "", "url": "", "source": "direct", "elapsed": 0, "duration": 0, "currentElapsed": 0, "history": read_history()}

def cmd_next():
    queue = read_queue()
    if queue and queue.get("items"):
        if queue.get("needs_expansion") and queue.get("playlist_url"):
            full_items = extract_playlist_items(queue["playlist_url"], limit=25)
            if full_items:
                cur_items = queue.get("items", [])
                cur_id = cur_items[0]["id"] if cur_items else None
                matched_idx = 0
                if cur_id:
                    for idx, it in enumerate(full_items):
                        if it["id"] == cur_id:
                            matched_idx = idx
                            if cur_items:
                                full_items[idx] = cur_items[0]
                            break
                queue["items"] = full_items
                queue["current_index"] = matched_idx
            queue["needs_expansion"] = False
            write_queue(queue)
        cur_idx = queue.get("current_index", 0)
        items = queue.get("items", [])
        if cur_idx + 1 < len(items):
            return cmd_play_queue_index(cur_idx + 1)
        else:
            return cmd_play_queue_index(0)

    current = read_state()
    cur_url = current.get("url") if current else None
    idx = -1
    for i, p in enumerate(DEFAULT_PRESETS):
        if p["url"] == cur_url:
            idx = i
            break
    next_idx = (idx + 1) % len(DEFAULT_PRESETS)
    return cmd_play(DEFAULT_PRESETS[next_idx]["url"], DEFAULT_PRESETS[next_idx]["title"])

def cmd_prev():
    queue = read_queue()
    if queue and queue.get("items"):
        if queue.get("needs_expansion") and queue.get("playlist_url"):
            full_items = extract_playlist_items(queue["playlist_url"], limit=25)
            if full_items:
                cur_items = queue.get("items", [])
                cur_id = cur_items[0]["id"] if cur_items else None
                matched_idx = 0
                if cur_id:
                    for idx, it in enumerate(full_items):
                        if it["id"] == cur_id:
                            matched_idx = idx
                            if cur_items:
                                full_items[idx] = cur_items[0]
                            break
                queue["items"] = full_items
                queue["current_index"] = matched_idx
            queue["needs_expansion"] = False
            write_queue(queue)
        cur_idx = queue.get("current_index", 0)
        if cur_idx > 0:
            return cmd_play_queue_index(cur_idx - 1)
        else:
            return cmd_play_queue_index(0)

    current = read_state()
    cur_url = current.get("url") if current else None
    idx = 0
    for i, p in enumerate(DEFAULT_PRESETS):
        if p["url"] == cur_url:
            idx = i
            break
    prev_idx = (idx - 1) % len(DEFAULT_PRESETS)
    return cmd_play(DEFAULT_PRESETS[prev_idx]["url"], DEFAULT_PRESETS[prev_idx]["title"])

def cmd_toggle():
    current = read_state()
    if not current or current.get("status") == "idle":
        return cmd_play(DEFAULT_PRESETS[0]["url"], DEFAULT_PRESETS[0]["title"])
    if current.get("status") == "paused":
        return cmd_resume()
    if current.get("status") == "playing":
        return cmd_pause()
    return current

def check_dependency(name, finder):
    try:
        return finder(), None
    except (OSError, RuntimeError) as exc:
        reason = type(exc).__name__
        log_debug(f"Could not check {name} ({reason})")
        return None, f"Could not check {name} ({reason})."

def cmd_check():
    player_bin, player_error = check_dependency("the audio player", find_player_bin)
    yt_dlp, extractor_error = check_dependency("yt-dlp", find_ytdlp_bin)
    return {
        "status": "ok",
        "has_player": None if player_error else bool(player_bin),
        "player": player_bin,
        "has_ytdlp": None if extractor_error else bool(yt_dlp),
        "check_error": " ".join(error for error in (player_error, extractor_error) if error),
        "volume": read_volume(),
        "platform": sys.platform
    }

def parse_search_duration(raw_duration):
    if raw_duration is None or raw_duration == "" or raw_duration == "NA":
        return 0
    try:
        val = int(float(raw_duration))
        return val if val >= 0 else 0
    except (TypeError, ValueError):
        return 0

def normalize_search_entry(entry, source):
    if not isinstance(entry, dict):
        return None
    title = (entry.get("title") or "").strip()
    if not title:
        return None
    entry_id = str(entry.get("id") or "").strip()
    ie_key = str(entry.get("ie_key") or "").strip().lower()
    raw_url = str(entry.get("url") or "").strip()
    webpage_url = str(entry.get("webpage_url") or "").strip()

    if source == "youtube":
        if ie_key == "youtubetab":
            return None
        candidate = webpage_url or raw_url
        low = candidate.lower()
        if any(seg in low for seg in ("/channel/", "/@", "/user/", "/c/", "/playlist", "music.youtube.com/browse/")):
            return None
        if ("youtube.com/watch" in low and "v=" in low) or "youtu.be/" in low:
            url = candidate
        elif ie_key == "youtube" and entry_id:
            url = f"https://www.youtube.com/watch?v={entry_id}"
        else:
            return None
    else:
        if ie_key in ("soundcloudplaylist", "soundcloudset"):
            return None
        url = webpage_url or raw_url
        low = url.lower()
        if not (low.startswith("http://") or low.startswith("https://")) or "/sets/" in low:
            return None
        if ie_key and ie_key != "soundcloud":
            return None

    uploader = str(entry.get("channel") or entry.get("uploader") or "").strip()
    return {
        "id": entry_id or url,
        "title": title,
        "url": url,
        "duration": parse_search_duration(entry.get("duration")),
        "isLive": entry.get("live_status") == "is_live",
        "uploader": uploader,
        "source": source,
    }

def parse_duration_text(txt):
    if not txt:
        return 0
    parts = [p for p in str(txt).strip().split(":") if p.isdigit()]
    if len(parts) == 2:
        return int(parts[0]) * 60 + int(parts[1])
    if len(parts) == 3:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    return 0

def certifi_ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return None

def read_http_response(resp):
    raw = resp.read()
    if "gzip" in (resp.headers.get("Content-Encoding") or "").lower():
        raw = gzip.decompress(raw)
    return raw.decode("utf-8", errors="replace")

def fetch_http_text(url, data=None, headers=None, timeout=8):
    req_headers = {
        "User-Agent": USER_AGENT,
        "Accept-Encoding": "gzip",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return read_http_response(resp)
    except urllib.error.URLError as e:
        if isinstance(getattr(e, "reason", None), ssl.SSLCertVerificationError):
            ctx = certifi_ssl_context()
            if ctx is not None:
                with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                    return read_http_response(resp)
        raise

def extract_yt_runs_text(node):
    if not isinstance(node, dict):
        return ""
    if "simpleText" in node:
        return str(node.get("simpleText") or "")
    runs = node.get("runs")
    if isinstance(runs, list):
        return "".join(str(r.get("text") or "") for r in runs if isinstance(r, dict))
    return ""

def search_youtube_fast(query, limit=8):
    try:
        payload = json.dumps({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20250101.00.00",
                    "hl": "en",
                    "gl": "US",
                }
            },
            "query": query,
            "params": "EgIQAQ==",
        }).encode("utf-8")
        raw = fetch_http_text(
            "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
            data=payload,
            headers={"Content-Type": "application/json"},
            timeout=8,
        )
        data = json.loads(raw)
    except Exception as e:
        log_debug(f"search_youtube_fast error: {e}")
        return None, str(e)

    if not isinstance(data, dict) or "contents" not in data:
        return None, "Unexpected response"

    sections = (
        data.get("contents", {})
        .get("twoColumnSearchResultsRenderer", {})
        .get("primaryContents", {})
        .get("sectionListRenderer", {})
        .get("contents", [])
    )
    results = []
    seen_urls = set()
    for sec in sections:
        if not isinstance(sec, dict):
            continue
        items = sec.get("itemSectionRenderer", {}).get("contents", [])
        for item in items:
            if not isinstance(item, dict):
                continue
            vr = item.get("videoRenderer") or item.get("richItemRenderer", {}).get("content", {}).get("videoRenderer")
            if not isinstance(vr, dict):
                continue
            vid = str(vr.get("videoId") or "").strip()
            title = extract_yt_runs_text(vr.get("title")).strip()
            if not vid or not title:
                continue
            url = f"https://www.youtube.com/watch?v={vid}"
            if url in seen_urls:
                continue
            seen_urls.add(url)
            dur_txt = extract_yt_runs_text(vr.get("lengthText")).strip()
            badges = vr.get("badges") if isinstance(vr.get("badges"), list) else []
            is_live = (not dur_txt) or any(
                "LIVE" in str(b.get("metadataBadgeRenderer", {}).get("style") or "").upper()
                for b in badges if isinstance(b, dict)
            )
            uploader = (
                extract_yt_runs_text(vr.get("ownerText"))
                or extract_yt_runs_text(vr.get("longBylineText"))
            ).strip()
            results.append({
                "id": vid,
                "title": title,
                "url": url,
                "duration": 0 if is_live else parse_duration_text(dur_txt),
                "isLive": is_live,
                "uploader": uploader,
                "source": "youtube",
            })
            if len(results) >= limit:
                return results, None
    return results, None

def read_sc_client_id():
    try:
        if os.path.isfile(SC_CLIENT_ID_FILE):
            with open(SC_CLIENT_ID_FILE, "r", encoding="utf-8") as f:
                cid = f.read().strip()
            if re.fullmatch(r"[a-zA-Z0-9]{20,40}", cid):
                return cid
    except OSError:
        pass
    return None

def write_sc_client_id(cid):
    ensure_cache_dir()
    tmp_file = f"{SC_CLIENT_ID_FILE}.tmp.{os.getpid()}"
    try:
        fd = os.open(tmp_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with open(fd, "w", encoding="utf-8") as f:
            f.write(cid)
        os.replace(tmp_file, SC_CLIENT_ID_FILE)
        if sys.platform != "win32":
            try:
                os.chmod(SC_CLIENT_ID_FILE, 0o600)
            except OSError:
                pass
    except OSError:
        if os.path.exists(tmp_file):
            try:
                os.remove(tmp_file)
            except OSError:
                pass

def fetch_sc_client_id():
    html = fetch_http_text("https://soundcloud.com", timeout=8)
    scripts = re.findall(r'src="(https://a-v2\.sndcdn\.com/assets/[^"]+\.js)"', html)
    for script_url in reversed(scripts[-6:]):
        js_text = fetch_http_text(script_url, timeout=8)
        match = re.search(r'client_id\s*:\s*"([a-zA-Z0-9]{20,40})"', js_text)
        if match:
            cid = match.group(1)
            write_sc_client_id(cid)
            return cid
    return None

def search_soundcloud_fast(query, limit=8):
    try:
        client_id = read_sc_client_id() or fetch_sc_client_id()
    except Exception as e:
        log_debug(f"sc client_id error: {e}")
        return None, str(e)
    if not client_id:
        return None, "Unavailable"

    encoded_q = urllib.parse.quote(query)
    raw = None
    for attempt in range(2):
        api_url = f"https://api-v2.soundcloud.com/search/tracks?q={encoded_q}&client_id={client_id}&limit={min(20, limit + 4)}"
        try:
            raw = fetch_http_text(api_url, timeout=8)
            break
        except urllib.error.HTTPError as e:
            if e.code in (401, 403) and attempt == 0:
                try:
                    client_id = fetch_sc_client_id()
                    if client_id:
                        continue
                except Exception as refresh_err:
                    return None, str(refresh_err)
            log_debug(f"search_soundcloud_fast http error: {e}")
            return None, str(e)
        except Exception as e:
            log_debug(f"search_soundcloud_fast error: {e}")
            return None, str(e)

    if not raw:
        return None, "Empty response"

    try:
        data = json.loads(raw)
    except ValueError as e:
        return None, str(e)

    results = []
    seen_urls = set()
    for item in data.get("collection") or []:
        if not isinstance(item, dict) or item.get("policy") == "BLOCK":
            continue
        title = str(item.get("title") or "").strip()
        url = str(item.get("permalink_url") or "").strip()
        if not title or not (url.startswith("http://") or url.startswith("https://")) or url in seen_urls:
            continue
        seen_urls.add(url)
        dur_ms = item.get("duration")
        duration = int(float(dur_ms) // 1000) if isinstance(dur_ms, (int, float)) and dur_ms > 0 else 0
        user_obj = item.get("user") if isinstance(item.get("user"), dict) else {}
        uploader = str(user_obj.get("username") or "").strip()
        results.append({
            "id": str(item.get("id") or url),
            "title": title,
            "url": url,
            "duration": duration,
            "isLive": False,
            "uploader": uploader,
            "source": "soundcloud",
        })
        if len(results) >= limit:
            break
    return results, None

def search_tracks_ytdlp(query, source="youtube", limit=8):
    yt_dlp = find_ytdlp_bin()
    if not yt_dlp:
        return [], "Music search needs yt-dlp. Click Install to continue."

    cmd = yt_dlp if isinstance(yt_dlp, list) else [yt_dlp]
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    extra_args = []
    if os.path.isfile(COOKIES_FILE):
        extra_args.extend(["--cookies", COOKIES_FILE])

    fetch_limit = min(max(limit + 4, 10), 16)
    prefix = "scsearch" if source == "soundcloud" else "ytsearch"
    target = f"{prefix}{fetch_limit}:{query}"

    try:
        r = run_cmd(
            [*cmd, "--encoding", "utf-8", "--no-warnings", "--flat-playlist", "--dump-single-json", *extra_args, target],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            timeout=18,
        )
    except subprocess.TimeoutExpired:
        log_debug(f"cmd_search timeout for source={source}")
        return [], "Search timed out. Please try again."
    except Exception as e:
        log_debug(f"cmd_search exception: {e}")
        return [], "Could not search right now. Please try again."

    if r.returncode == 0:
        if not (r.stdout and r.stdout.strip()):
            return [], None
        try:
            payload = json.loads(r.stdout)
        except ValueError as e:
            log_debug(f"cmd_search json parse error: {e}")
            return [], "Could not read search results. Please try again."
        raw_entries = payload.get("entries") or []
        results = []
        seen_urls = set()
        for entry in raw_entries:
            item = normalize_search_entry(entry, source)
            if not item or item["url"] in seen_urls:
                continue
            seen_urls.add(item["url"])
            results.append(item)
            if len(results) >= limit:
                break
        return results, None

    err_msg = r.stderr.strip() if r.stderr else ""
    if "Sign in to confirm you're not a bot" in err_msg or "Sign in to confirm you’re not a bot" in err_msg:
        log_debug(f"cmd_search bot_check: {err_msg}")
        return [], "YouTube temporarily limited requests. Try SoundCloud or wait a moment."
    log_debug(f"cmd_search error: returncode={r.returncode}, stderr={err_msg}")
    return [], "Could not search right now. Please try again."

def search_tracks(query, source="youtube", limit=8):
    if source == "soundcloud":
        results, err = search_soundcloud_fast(query, limit)
    else:
        results, err = search_youtube_fast(query, limit)
    if err is None and results is not None:
        return results, None
    return search_tracks_ytdlp(query, source, limit)

def cmd_search(raw_query, raw_source="youtube", raw_limit=8):
    if not isinstance(raw_query, str):
        return {"status": "error", "error": "Enter a song name or artist to search.", "results": []}
    clean_query = raw_query
    for ch in ("\r", "\n", "\0", "\t"):
        clean_query = clean_query.replace(ch, " ")
    clean_query = clean_query.strip()[:200].strip()
    if not clean_query:
        return {"status": "error", "error": "Enter a song name or artist to search.", "results": []}

    source = "soundcloud" if isinstance(raw_source, str) and raw_source.strip().lower() == "soundcloud" else "youtube"
    try:
        limit = max(1, min(15, int(raw_limit)))
    except (TypeError, ValueError):
        limit = 8

    results, err = search_tracks(clean_query, source, limit)
    if err:
        return {"status": "error", "error": err, "query": clean_query, "source": source, "results": []}
    return {"status": "ok", "query": clean_query, "source": source, "results": results}

def run_action(action):
    if action == "play":
        url = sys.argv[2] if len(sys.argv) > 2 else ""
        preset = sys.argv[3] if len(sys.argv) > 3 else None
        out = cmd_play(url, preset)
    elif action == "search":
        query = sys.argv[2] if len(sys.argv) > 2 else ""
        source = sys.argv[3] if len(sys.argv) > 3 else "youtube"
        limit = sys.argv[4] if len(sys.argv) > 4 else 8
        out = cmd_search(query, source, limit)
    elif action == "prefetch":
        out = cmd_prefetch()
    elif action == "pause":
        out = cmd_pause()
    elif action == "resume":
        out = cmd_resume()
    elif action == "volume":
        out = cmd_volume(sys.argv[2] if len(sys.argv) > 2 else None)
    elif action == "stop":
        out = cmd_stop()
    elif action == "next":
        out = cmd_next()
    elif action == "prev":
        out = cmd_prev()
    elif action == "toggle":
        out = cmd_toggle()
    elif action == "status":
        out = cmd_status()
    elif action == "check":
        out = cmd_check()
    elif action == "history":
        out = {"status": "ok", "history": read_history()}
    elif action == "clear-history":
        clear_history()
        out = {"status": "ok", "history": []}
    else:
        out = {"status": "error", "error": f"Unknown action: {action}", "playing": False}

    return out

def main():
    action = sys.argv[1].lower() if len(sys.argv) > 1 else "status"
    if action in ("play", "pause", "resume", "volume", "stop", "next", "prev", "toggle", "status"):
        with playback_lock(blocking=action != "status") as locked:
            out = run_action(action) if locked else None
    else:
        out = run_action(action)

    if out:
        out.pop("streamUrl", None)
        out.pop("volumePort", None)
        out.pop("processStarted", None)
    json.dump(out, sys.stdout, ensure_ascii=True)
    sys.stdout.write("\n")
    sys.stdout.flush()

if __name__ == "__main__":
    main()
