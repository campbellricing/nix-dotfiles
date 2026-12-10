import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { agents, terminals, focused, run, shared, setShared, openOverlay, props, window, layout, exec, readTextFile, hc } from "herdr";
import { speciesOf, mood } from "./duck.js";

export const openFigures = (space) => openOverlay({ mod: "company-agents", kind: "dialog", frame: "none", width: 860, height: 640, props: { figures: true, ...(space ? { space } : {}) } });

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export const notch = (c, [l, r, t, b]) => [
  div().absolute().left(l + 2).right(r + 2).top(t).bottom(b).bg(c),
  div().absolute().left(l).right(r).top(t + 2).bottom(b + 2).bg(c),
];
export const box = (frame, fill, shadow) => [
  ...notch(shadow, [2, 0, 2, 0]),
  ...notch(frame, [0, 2, 0, 2]),
  ...notch(fill, [2, 4, 2, 4]),
];

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
export const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
export function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

export const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

export function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

export function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
export const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
export const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
export const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
export const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
export const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

// How much is going on at each desk, from any agent that reports it: Hermes through its plugin, Claude Code through a hook
// (see README). Interns: running sub-agents (agent.threads) plus the live child terminals the agent started with `hc run`
// (each in its own species and mood). Runners and the server rack: shell work (agent.jobs: commands in flight plus background
// processes). A job turns amber past a minute: agent.jobs_long says how many, or agent.jobs_started lists start times (ms)
// for reporters that only run when a job starts or ends.
export function activityAll(all) {
  return new Map(all.map((k) => {
    const labels = k.labels ?? {};
    const n = (v) => { const x = Number.parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
    const kids = all.filter((c) => c.parent === k.address && c.state === "live");
    const interns = [
      ...Array.from({ length: Math.min(n(labels["agent.threads"]), 50) }, () => ({ status: "working", species: speciesOf(progOf(k)) })),
      ...kids.map((c) => ({ status: String(c.status?.state ?? c.status ?? "idle"), species: speciesOf(progOf(c)) })),
    ];
    const jobs = Math.min(n(labels["agent.jobs"]), 99);
    const now = Date.now();
    const aged = String(labels["agent.jobs_started"] ?? "").split(",").filter((t) => { const ms = Number(t); return ms > 0 && now - ms > 60000; }).length;
    return [k.address, { interns, jobs, long: Math.min(jobs, Math.max(n(labels["agent.jobs_long"]), aged)) }];
  }));
}

// Today, for the plant and the clock: tasks shipped (an agent going from working to idle or done), time agents spent working, and
// where. Kept by the office copy in localStorage and shared ("pixel-hq.today") for the clock's popup; it starts over each day.
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const freshDay = () => ({ day: dayKey(), shipped: 0, workMs: 0, bySpace: {} });

export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export function thinBar(t, pct, color, width) {
  const fill = pct > 0 ? Math.max(2, Math.round((width * pct) / 100)) : 0;
  return div().w(width).h(3).flex_none().bg(t.border)
    .child(div().h_full().bg(color).w(fill));
}
export const hpColor = (t, pct) => (pct >= 80 ? t.ansi1 : pct >= 60 ? t.ansi3 : t.ansi2);
export const spColor = (t, left) => (left <= 10 ? t.ansi1 : left <= 30 ? t.ansi3 : "#89b4fa");
export const modelOf = (ctx) => (ctx.model ? [ctx.model, ctx.effort].filter(Boolean).join(" · ") : ctx.effort ? `effort ${ctx.effort}` : "");
export const vitalsTip = (ctx) => [ctx.pct != null ? `Context ${ctx.pct}% used` : null, ctx.quota != null ? `${ctx.quota}% of the quota window left` : null, modelOf(ctx)].filter(Boolean).join(" · ");
export function vitalsBars(t, ctx, id, width) {
  return v_flex().id(id).gap(2)
    .when(ctx.pct != null, (el) => el.child(thinBar(t, ctx.pct, hpColor(t, ctx.pct), width)))
    .when(ctx.quota != null, (el) => el.child(thinBar(t, ctx.quota, spColor(t, ctx.quota), width)));
}

// Reads the Antigravity transcript for a workspace: the last conversation the CLI logged for it, then the last
// usage line with token counts. Pure file reads through the mod's own file API, so it behaves the same on every
// platform (the former lsof-based path needed sh and Unix).
export const homeDir = () => process.env.HOME ?? process.env.USERPROFILE ?? "";
export const agyHome = () => process.env.AGY_HOME ?? `${homeDir()}/.gemini/antigravity-cli`;
export const AGY_NAME = /^(antigravity|agy)(-cli)?$/;
export const hasIdentity = (value, pattern) => {
  if (!Array.isArray(value)) return pattern.test(String(value).trim().toLowerCase().replace(/[\s_]+/g, "-"));
  const command = String(value[0] ?? "").trim().toLowerCase().split(/[\\/]/).pop().replace(/\.(js|mjs|cjs|py|exe|cmd)$/, "");
  if (pattern.test(command)) return true;
  return value.some((arg, argIndex) => String(arg).trim().split(/\s+/).some((piece, pieceIndex) => {
    const token = piece.toLowerCase();
    // Extensionless "-cli" paths outside the command position may be data directories.
    const isCommand = argIndex === 0 && pieceIndex === 0;
    if (!isCommand && /[\\/]/.test(token) && /-cli$/.test(token)) return false;
    const name = token.split(/[\\/]/).pop().replace(/\.(js|mjs|cjs|py|exe|cmd)$/, "");
    return pattern.test(name);
  }));
};
export const GEMINI_NAME = /^gemini(-cli)?$/;
export const hasGeminiIdentity = (value) => hasIdentity(value, GEMINI_NAME) || (Array.isArray(value) && value.some((arg) => String(arg).split(/\s+/).some((token) =>
  /^@google\/gemini-cli$/i.test(token) || /(^|[\\/])@google[\\/]gemini-cli[\\/].*\.(js|mjs|cjs)$/i.test(token)
)));
export const detectProgramFamily = (pool) => {
  for (const item of pool) {
    if (!item) continue;
    const s = (Array.isArray(item) ? item.join(" ") : String(item)).toLowerCase();
    // Hermes first: it can run on a Claude or Codex model, and its argv may name one.
    if (/hermes/.test(s)) return "hermes";
    if (/claude/.test(s)) return "claude";
    if (hasIdentity(item, AGY_NAME)) return "antigravity";
    if (/opencode/.test(s)) return "opencode";
    if (/codex/.test(s)) return "codex";
  }
  // Existing families keep precedence across every field, including model labels.
  if (pool.some((item) => item && hasGeminiIdentity(item))) return "gemini";
  return null;
};
// Herdr can supply fresh terminal objects with the same identity fields on each render.
export const programFamilies = new Map();
export const progOf = (a) => {
  const fg = a?.foreground;
  const fgArgv = Array.isArray(fg?.argv) ? fg.argv : [];
  const argv = Array.isArray(a?.argv) ? a.argv : [];
  const pool = [
    a?.program?.key,
    a?.program?.name,
    a?.agent,
    a?.report?.app,
    a?.status?.app,
    a?.app,
    fg?.name,
    a?.name,
    a?.title,
    fgArgv,
    argv,
    a?.labels?.["codex.model"] ? "codex" : null,
    a?.labels?.["claude.model"] ? "claude" : null,
    a?.labels?.["agy.model"] ? "antigravity" : null,
  ];
  const key = JSON.stringify(pool);
  let family = programFamilies.get(key);
  if (family === undefined) {
    family = detectProgramFamily(pool);
    if (programFamilies.size >= 256) programFamilies.clear();
    programFamilies.set(key, family);
  }
  return family ?? String(a?.program?.key ?? a?.program?.name ?? a?.agent ?? fg?.name ?? a?.name ?? a?.title ?? "");
};

export const CODEX_VITALS_PY = `import glob, json, os, subprocess, sys, time
pid_str = sys.argv[1].strip() if len(sys.argv) > 1 else ""
cwd = sys.argv[2].strip() if len(sys.argv) > 2 else ""
home = os.environ.get("CODEX_HOME") or os.path.expanduser("~/.codex")
sessions_dir = os.path.join(home, "sessions")
fpath = None
if pid_str and pid_str.isdigit():
  try:
    r = subprocess.run(["lsof", "-p", str(pid_str), "-Fn"], capture_output=True, text=True, timeout=2)
    if r.returncode == 0:
      for line in r.stdout.splitlines():
        if line.startswith("n") and "/rollout-" in line and line.endswith(".jsonl"):
          cand = line[1:].strip()
          if os.path.isfile(cand):
            fpath = cand
            break
  except Exception: pass
if not fpath and os.path.isdir(sessions_dir):
  files = glob.glob(os.path.join(sessions_dir, "**", "rollout-*.jsonl"), recursive=True)
  if files:
    files.sort(key=lambda x: os.path.getmtime(x), reverse=True)
    if cwd:
      norm_cwd = cwd.replace('\\\\', '/').rstrip('/')
      for cand in files[:40]:
        try:
          with open(cand, "r", encoding="utf-8") as f:
            first = f.readline()
            if f'"cwd":"{cwd}"' in first or f'"cwd": "{cwd}"' in first or norm_cwd in first.replace('\\\\\\\\', '/'):
              fpath = cand
              break
        except Exception: pass
    if not fpath:
      fpath = files[0]
model = None
token_ev = None
if fpath and os.path.isfile(fpath):
  for _ in range(3):
    try:
      with open(fpath, "r", encoding="utf-8") as f:
        for line in f:
          if '"model":' in line:
            try:
              d = json.loads(line)
              p = d.get("payload") or {}
              m = p.get("model") or (p.get("thread_settings") or {}).get("model") or ((p.get("state") or {}).get("collaboration_mode") or {}).get("model")
              if m and isinstance(m, str): model = m
            except Exception: pass
          if '"type":"token_count"' in line:
            try: token_ev = json.loads(line)
            except Exception: pass
      if token_ev and model: break
    except Exception: pass
    time.sleep(0.05)
if not model:
  cfg = os.path.join(home, "config.toml")
  if os.path.isfile(cfg):
    try:
      for line in open(cfg, "r", encoding="utf-8"):
        s = line.strip()
        if s.startswith("model =") or s.startswith("model="):
          model = s.split("=", 1)[1].strip().strip('"').strip("'")
          break
    except Exception: pass
pct = None
quota = None
if token_ev:
  info = (token_ev.get("payload") or {}).get("info") or {}
  used = (info.get("last_token_usage") or {}).get("total_tokens") or (info.get("total_token_usage") or {}).get("total_tokens") or 0
  win = info.get("model_context_window") or 0
  if win > 0:
    pct = max(0, min(100, round(used * 100 / win)))
  rl = (token_ev.get("payload") or {}).get("rate_limits") or {}
  primary = rl.get("primary") or {}
  used_pct = primary.get("used_percent")
  if isinstance(used_pct, (int, float)) and 0 <= used_pct <= 100:
    quota = max(0, min(100, round(100 - used_pct)))
print(json.dumps({"pct": pct, "model": model or "codex", "quota": quota}))
`;

export const AGY_VITALS_PY = `import json, os, sys
cwd = sys.argv[1] if len(sys.argv) > 1 else ""
home = os.environ.get("AGY_HOME") or os.path.expanduser("~/.gemini/antigravity-cli")
hist = os.path.join(home, "history.jsonl")
if os.path.exists(hist):
  cid = None
  needle = f'"workspace":"{cwd}"'
  needle_sp = f'"workspace": "{cwd}"'
  try:
    for line in open(hist, "r", encoding="utf-8"):
      if needle in line or needle_sp in line:
        try:
          d = json.loads(line)
          if d.get("conversationId"): cid = d["conversationId"]
        except Exception: pass
  except Exception: pass
  if cid:
    tp = os.path.join(home, "brain", cid, ".system_generated", "logs", "transcript.jsonl")
    if os.path.exists(tp):
      last = None
      try:
        for line in open(tp, "r", encoding="utf-8"):
          if '"input_tokens":' in line:
            try: last = json.loads(line)
            except Exception: pass
        if last:
          used = int(last.get("input_tokens") or 0) + int(last.get("cache_read_tokens") or 0)
          pct = max(0, min(100, round(used * 100 / 1000000)))
          print(json.dumps({"pct": pct, "model": last.get("model") or "agy"}))
      except Exception: pass
`;

export const agyTranscriptVitals = async (cwd, machine) => {
  if (!cwd) return null;
  if (machine) {
    try {
      const r = await exec("python3", ["-c", AGY_VITALS_PY, cwd], { on: machine, timeout: 6000 }).catch(() => null);
      if (r?.code === 0 && r.stdout) {
        const ev = JSON.parse(r.stdout.trim().split("\n").pop());
        if (ev && typeof ev.pct === "number") return ev;
      }
    } catch {}
    return null;
  }
  let hist;
  try { hist = await readTextFile(`${agyHome()}/history.jsonl`); } catch { return null; }
  const needle = `"workspace":${JSON.stringify(cwd)}`;
  let conversationId = null;
  for (const line of String(hist).split("\n")) {
    if (!line.includes(needle)) continue;
    const m = line.match(/"conversationId":"([^"]+)"/);
    if (m) conversationId = m[1];
  }
  if (!conversationId) return null;
  let transcript;
  try { transcript = await readTextFile(`${agyHome()}/brain/${conversationId}/.system_generated/logs/transcript.jsonl`); } catch { return null; }
  const lines = String(transcript).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"input_tokens":')) continue;
    try {
      const ev = JSON.parse(lines[i]);
      const used = (Number(ev?.input_tokens) || 0) + (Number(ev?.cache_read_tokens) || 0);
      if (!(used > 0)) return null;
      return { pct: Math.max(0, Math.min(100, Math.round((used * 100) / 1000000))), model: ev?.model ?? "agy" };
    } catch { return null; }
  }
  return null;
};
