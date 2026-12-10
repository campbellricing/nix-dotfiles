"""Read resumable local Claude, Codex, and Gemini sessions for one project."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from uuid import UUID

READ_BYTES = 262144


def read_json(path):
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def session_uuid(value):
    try:
        return str(UUID(value))
    except (ValueError, AttributeError, TypeError):
        return None


def local_path(value):
    return Path(value) if isinstance(value, str) and Path(value).is_absolute() else None


def records_under(directory):
    records = {}
    for file in directory.glob("*/*/local_*.json"):
        value = read_json(file)
        local_id = value.get("sessionId")
        folder = local_path(value.get("worktreePath")) or local_path(value.get("cwd"))
        if local_id != file.stem or not folder:
            continue
        origin = local_path(value.get("originCwd")) or folder
        link = value.get("spawnedFrom")
        title = value.get("title")
        parent = link.get("sessionId") if isinstance(link, dict) else None
        records[local_id] = {
            "cliId": session_uuid(value.get("cliSessionId")),
            "title": title.strip() if isinstance(title, str) and title.strip() else folder.name,
            "folder": folder,
            "origin": origin,
            "parent": parent if isinstance(parent, str) else None,
            "archived": bool(value.get("isArchived")),
        }
    return records


def json_lines(path, end=False):
    try:
        with path.open("rb") as file:
            if end:
                offset = max(0, path.stat().st_size - READ_BYTES)
                file.seek(offset)
                if offset:
                    file.readline(READ_BYTES)
            data = file.read(READ_BYTES)
    except OSError:
        return []
    rows = []
    for line in data.splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict):
            rows.append(row)
    return rows


def project_folders(folders):
    roots = set()
    for value in folders:
        folder = local_path(value)
        if not folder or not folder.is_dir():
            continue
        try:
            result = subprocess.run(
                ["git", "-C", str(folder), "worktree", "list", "--porcelain", "-z"],
                capture_output=True, text=True, timeout=1.5,
            )
            worktrees = [Path(field[9:]) for field in result.stdout.split("\0")
                         if result.returncode == 0 and field.startswith("worktree ")]
        except (OSError, subprocess.TimeoutExpired):
            worktrees = []
        roots.update(root.resolve() for root in (worktrees or [folder]))
    return roots


def is_in_project(folder, roots):
    if not folder:
        return False
    real = folder.resolve()
    return any(real == root or (root != Path.home() and root in real.parents) for root in roots)


def title_text(value):
    if not isinstance(value, str):
        return None
    text = " ".join(value.split())
    if not text or text.startswith(("<system-reminder", "<side-sessions-event", "<local-command")):
        return None
    return text[:118] + ("…" if len(text) > 118 else "")


def message_text(value):
    if isinstance(value, str):
        return title_text(value)
    if isinstance(value, list):
        return next((title for part in value if isinstance(part, dict)
                     if (title := title_text(part.get("text")))), None)
    return None


def date_number(value, fallback):
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except (ValueError, OSError, OverflowError):
            pass
    return fallback


def make_row(provider, cli_id, folder, title, path=None, updated=None, parent_id=None, local_id=None):
    try:
        timestamp = path.stat().st_mtime if path is not None else 0
    except OSError:
        return None
    return {
        "id": f"{provider}:{cli_id or local_id}",
        "cliId": cli_id,
        "provider": provider,
        "title": title_text(title) or folder.name or f"{provider} session",
        "folder": str(folder),
        "updated": date_number(updated, timestamp),
        "available": path is not None and folder.is_dir(),
        "terminal": None,
        "active": False,
        "children": [],
        "_log": str(path.resolve()) if path is not None else None,
        "_parent": f"{provider}:{parent_id}" if parent_id else None,
    }


def claude_rows(config, desktop_dir, roots):
    projects = config / "projects"
    aliases = {re.sub(r"[^A-Za-z0-9]", "-", str(root)): root for root in roots}
    records = records_under(desktop_dir)
    desktop = {key: record for key, record in records.items()
               if not record["archived"] and (is_in_project(record["folder"], roots)
                                              or is_in_project(record["origin"], roots))}
    by_cli_id = {record["cliId"]: record for record in desktop.values() if record["cliId"]}
    archived = {record["cliId"] for record in records.values() if record["archived"]} - by_cli_id.keys()

    def parent_id(record):
        parent = record["parent"] if record else None
        return (desktop[parent]["cliId"] or parent) if parent in desktop else None

    for record in by_cli_id.values():
        folder = record["folder"]
        aliases[re.sub(r"[^A-Za-z0-9]", "-", str(folder))] = folder
    paths = {}
    for store in projects.glob("*"):
        if not store.is_dir():
            continue
        if any(store.name == key or store.name.startswith(key + "-")
               or (len(key) > 200 and store.name.startswith(key[:200])) for key in aliases):
            for path in store.glob("*.jsonl"):
                paths[path] = aliases.get(store.name)
        elif by_cli_id:
            # Desktop records can refer to a log kept under a previous working directory.
            for path in store.glob("*.jsonl"):
                if path.stem in by_cli_id:
                    paths[path] = None
    copies = Counter(path.stem for path in paths)
    for path, guessed in paths.items():
        cli_id = session_uuid(path.stem)
        if not cli_id or cli_id in archived:
            continue
        saved = by_cli_id.get(cli_id)
        head = json_lines(path)
        if not head:
            continue
        recorded = next((folder for row in head if (folder := local_path(row.get("cwd")))), None)
        folder = saved["folder"] if saved else recorded or guessed
        if not folder or (saved is None and not is_in_project(folder, roots)):
            continue
        recent = json_lines(path, end=True)
        custom = next((row.get("customTitle") for row in reversed(head + recent)
                       if row.get("type") == "custom-title" and title_text(row.get("customTitle"))), None)
        user = next((label for row in head if row.get("type") == "user"
                     and not row.get("isSidechain") and not row.get("isMeta")
                     if (label := message_text((row.get("message") or {}).get("content")
                                               if isinstance(row.get("message"), dict) else None))), None)
        title = custom or (saved["title"] if saved else None) or user or "Claude session"
        row = make_row("claude", cli_id, folder, title, path, parent_id=parent_id(saved))
        # Claude resolves the requested ID in the original project first.
        # Multiple fallback logs without that location cannot be resumed safely.
        if row and copies[path.stem] > 1 and path.parent.name != re.sub(r"[^A-Za-z0-9]", "-", str(folder)):
            row["available"] = False
        yield row

    # Keep the Desktop family visible even when a member's CLI transcript is missing.
    family = set()
    for key, record in desktop.items():
        if record["parent"] in desktop and record["parent"] != key:
            family.update((key, record["parent"]))
    for key in family:
        record = desktop[key]
        yield make_row("claude", record["cliId"], record["folder"], record["title"],
                       parent_id=parent_id(record), local_id=key)


def codex_metadata(path):
    # Codex puts session_meta in the first line of a rollout. Read that line
    # before spending time on conversation events from unrelated projects.
    try:
        with path.open("rb") as file:
            row = json.loads(file.readline(READ_BYTES))
    except (OSError, ValueError):
        return {}
    if isinstance(row, dict) and row.get("type") == "session_meta" and isinstance(row.get("payload"), dict):
        return row["payload"]
    return {}


def codex_rows(config, roots):
    names = {}
    try:
        with (config / "session_index.jsonl").open("rb") as index:
            for line in index:
                try:
                    item = json.loads(line)
                    uid = session_uuid(item.get("id")) if isinstance(item, dict) else None
                    if uid:
                        names[uid] = item
                except ValueError:
                    continue
    except OSError:
        pass
    for path in (config / "sessions").glob("*/*/*/rollout-*.jsonl"):
        meta = codex_metadata(path)
        folder = local_path(meta.get("cwd"))
        cli_id = session_uuid(meta.get("id") or meta.get("session_id"))
        source = meta.get("source")
        if not cli_id or not is_in_project(folder, roots) or (isinstance(source, dict) and "subagent" in source):
            continue
        named = names.get(cli_id, {})
        title = named.get("thread_name")
        if not title:
            title = next((title_text(row["payload"].get("message")) for row in json_lines(path)
                          if row.get("type") == "event_msg" and isinstance(row.get("payload"), dict)
                          and row["payload"].get("type") == "user_message"), None)
        yield make_row("codex", cli_id, folder, title or "Codex session", path, named.get("updated_at"))


def gemini_metadata(path):
    if path.suffix == ".jsonl":
        rows = json_lines(path)
        meta = next((dict(row) for row in rows if "sessionId" in row), {})
        for row in json_lines(path, end=True):
            changed = row.get("$set")
            if isinstance(changed, dict):
                meta.update({key: changed[key] for key in ("summary", "lastUpdated") if key in changed})
        messages = rows
    else:
        try:
            with path.open("rb") as file:
                raw = file.read(READ_BYTES).decode("utf-8", errors="replace")
            try:
                meta = json.loads(raw)
            except ValueError:
                # Long legacy files put the metadata before the messages array.
                prefix = re.split(r'"messages"\s*:', raw, maxsplit=1)[0]
                meta = json.loads(prefix.rstrip().rstrip(",") + "}")
        except (OSError, ValueError):
            return {}, None
        if not isinstance(meta, dict):
            return {}, None
        messages = meta.get("messages") or []
    first_user = next((title for msg in messages if isinstance(msg, dict) and msg.get("type") == "user"
                       if (title := message_text(msg.get("content")))), None)
    return meta, first_user


def gemini_home_folder(home):
    return Path(os.environ.get("GEMINI_CLI_HOME") or home).expanduser()


def gemini_rows(config, roots, sandbox=None):
    temp = config / "tmp"
    if not temp.is_dir():
        return
    directories = {}
    registry = read_json(config / "projects.json").get("projects")
    if isinstance(registry, dict):
        for folder, slug in registry.items():
            folder = local_path(folder)
            if is_in_project(folder, roots) and isinstance(slug, str) and re.fullmatch(r"[a-zA-Z0-9-]+", slug):
                directories[temp / slug] = folder
    for entry in temp.iterdir():
        if not entry.is_dir():
            continue
        try:
            with (entry / ".project_root").open("r", encoding="utf-8") as marker:
                folder = local_path(marker.read(4096).strip())
        except (OSError, UnicodeError):
            continue
        if is_in_project(folder, roots):
            directories[entry] = folder
    for folder in roots:
        directories.setdefault(temp / hashlib.sha256(str(folder).encode()).hexdigest(), folder)

    for directory, folder in directories.items():
        for path in (directory / "chats").glob("session-*.json*"):
            if path.suffix not in (".json", ".jsonl"):
                continue
            meta, first_user = gemini_metadata(path)
            cli_id = session_uuid(meta.get("sessionId"))
            if cli_id and meta.get("kind") != "subagent":
                title = meta.get("summary") or first_user or "Gemini session"
                row = make_row("gemini", cli_id, folder, title, path, meta.get("lastUpdated"))
                if row and sandbox:
                    row["geminiSandbox"] = sandbox
                yield row


def gemini_session_marker(home, address):
    if isinstance(address, str) and re.fullmatch(r"t[a-z0-9]+", address):
        return home / ".cache/pixel-hq/gemini-sessions" / f"{address}.json"
    return None


def record_gemini_session(payload, home, address, pid):
    marker = gemini_session_marker(home, address)
    cli_id = session_uuid(payload.get("session_id"))
    if marker is None or not cli_id or payload.get("hook_event_name") != "SessionStart":
        return
    marker.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", dir=marker.parent, delete=False) as file:
            temporary = Path(file.name)
            json.dump({"sessionId": cli_id, "pid": pid}, file)
        temporary.replace(marker)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def resume_argument(provider, argv):
    marker = "resume" if provider == "codex" else "--resume"
    for index, arg in enumerate(argv or []):
        candidate = argv[index + 1] if arg in (marker, "-r") and index + 1 < len(argv) else None
        if isinstance(arg, str) and arg.startswith("--resume="):
            candidate = arg.partition("=")[2]
        if cli_id := session_uuid(candidate):
            return cli_id
    return None


def gemini_session_in_terminal(term, home):
    marker = gemini_session_marker(home, term.get("address"))
    pid = term.get("pid")
    if marker is not None and isinstance(pid, int) and pid > 0:
        record = read_json(marker)
        hook_pid = record.get("pid")
        cli_id = session_uuid(record.get("sessionId"))
        if cli_id and isinstance(hook_pid, int) and hook_pid > 0:
            # The hook runs inside Gemini. For Seatbelt, the foreground job can
            # be its launcher, with the Gemini process in the same group.
            try:
                if pid == hook_pid or os.getpgid(pid) == os.getpgid(hook_pid):
                    return cli_id
            except OSError:
                pass
    return resume_argument("gemini", term.get("argv"))


def find_gemini_terminal(request, home):
    folder = local_path(request["folder"])
    roots = {folder.resolve()} if folder else set()
    matching = []
    uncertain = False
    for term in request["live"]:
        cli_id = gemini_session_in_terminal(term, home)
        if cli_id == request["cliId"]:
            matching.append(term["address"])
        elif not cli_id:
            terminal_folder = local_path(term.get("folder"))
            if not terminal_folder or not roots or is_in_project(terminal_folder, roots):
                uncertain = True
    focused = request.get("focused")
    return {"terminal": focused if focused in matching else next(iter(matching), None),
            "uncertain": uncertain}


def running_sessions(terminals, rows, claude_config, focused, gemini_home):
    logs = {row["_log"]: row["id"] for row in rows if row["_log"] is not None}
    available = {row["id"] for row in rows}
    lsof = shutil.which("lsof") or "/usr/sbin/lsof"

    def lookup(term):
        provider = term.get("provider")
        pid = term.get("pid")
        address = term.get("address")
        if provider not in ("claude", "codex", "gemini") or not isinstance(address, str):
            return None

        def identity(value):
            return f"{provider}:{value}" if (value := session_uuid(value)) else None

        if provider == "claude" and isinstance(pid, int):
            key = identity(read_json(claude_config / "sessions" / f"{pid}.json").get("sessionId"))
            if key in available:
                return key, address

        if provider == "gemini":
            key = identity(gemini_session_in_terminal(term, gemini_home))
            return (key, address) if key in available else None

        key = identity(resume_argument(provider, term.get("argv")))
        if key in available:
            return key, address

        if isinstance(pid, int) and provider == "codex":
            try:
                opened = subprocess.run(
                    [lsof, "-a", "-p", str(pid), "-Fn"], capture_output=True, text=True, timeout=1.25
                )
                for line in opened.stdout.splitlines():
                    if line.startswith("n/") and line[1:] in logs:
                        key = logs[line[1:]]
                        if key.startswith(provider + ":"):
                            return key, address
            except (OSError, ValueError, subprocess.TimeoutExpired):
                pass
        return None

    live = {}
    if terminals and rows:
        with ThreadPoolExecutor(max_workers=min(8, len(terminals))) as pool:
            for item in pool.map(lookup, terminals):
                if item:
                    key, address = item
                    if key not in live or address == focused:
                        live[key] = address
    return live


def nested_rows(rows):
    """Keep one row per session, promoting children when their parent is missing."""
    parents = {}
    for key, row in rows.items():
        parent = row.pop("_parent", None)
        if parent in rows and parent != key:
            parents[key] = parent

    # A malformed link must not remove an entire group from the root list.
    for key in tuple(parents):
        seen = {key}
        parent = parents.get(key)
        while parent is not None:
            if parent in seen:
                parents.pop(key, None)
                break
            seen.add(parent)
            parent = parents.get(parent)

    roots = []
    for row in sorted(rows.values(), key=lambda item: item["updated"], reverse=True):
        parent = parents.get(row["id"])
        if parent:
            rows[parent]["children"].append(row)
        else:
            roots.append(row)

    def latest(row):
        return max(row["updated"], max(map(latest, row["children"]), default=0))

    return sorted(roots, key=latest, reverse=True)


def load_sessions(request, home):
    roots = project_folders(request["folders"])
    if not roots:
        return []
    claude = Path(os.environ.get("CLAUDE_CONFIG_DIR") or home / ".claude").expanduser()
    codex = Path(os.environ.get("CODEX_HOME") or home / ".codex").expanduser()
    gemini_home = gemini_home_folder(home)
    desktop = home / "Library/Application Support/Claude/claude-code-sessions"
    rows = {}
    providers = (
        claude_rows(claude, desktop, roots),
        codex_rows(codex, roots),
        gemini_rows(gemini_home / ".gemini", roots),
        gemini_rows(gemini_home / ".cache/.gemini", roots, sandbox="sandbox-exec"),
    )
    for source in providers:
        try:
            for row in source:
                if not row:
                    continue
                old = rows.get(row["id"])
                if old is None or (row["available"], row["updated"]) > (old["available"], old["updated"]):
                    rows[row["id"]] = row
        except OSError:
            # A disappearing or unreadable store must not hide other histories.
            continue
    live = running_sessions(request.get("live") or [], list(rows.values()), claude, request.get("focused"), gemini_home)
    for key, row in rows.items():
        row.pop("_log")
        row["terminal"] = live.get(key)
        row["active"] = row["terminal"] is not None and row["terminal"] == request.get("focused")
    return nested_rows(rows)


if __name__ == "__main__":
    home = Path.home()
    if sys.argv[1] == "--gemini-start":
        if address := os.environ.get("HC_TERMINAL_ID"):
            try:
                payload = json.load(sys.stdin)
                if isinstance(payload, dict):
                    record_gemini_session(payload, gemini_home_folder(home), address, os.getppid())
            except (OSError, ValueError):
                pass
    elif sys.argv[1] == "--gemini-live":
        print(json.dumps(find_gemini_terminal(json.loads(sys.argv[2]), gemini_home_folder(home))))
    else:
        print(json.dumps(load_sessions(json.loads(sys.argv[1]), home), ensure_ascii=False))
