import { agents, terminals, spaces, settings, window, appHome, exec, checking } from "herdr";
import { load } from "./figures.js";

export async function setupOpenCode(self, cx) {
  self.lastSetupOpenCodeAttempt = Date.now();
  if (self.isBusy(/opencode/)) {
    self.pendingSetupOpenCode = true;
    return;
  }
  const src = `${appHome()}/mods/company-agents/opencode-status.js`;
  const had = localStorage.getItem("oc-plugin") ? "1" : "0";
  // Exit codes: 0 added, 3 no OpenCode folder, 4 nothing to do, 5 updated to this mod's newer version of its own plugin.
  // Never touches a file that is not this plugin, and respects a plugin the person deleted.
  const sh = 'D="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"; [ -d "$D" ] || exit 3; T="$D/plugins/opencode-status.js"; '
    + 'if [ -e "$T" ]; then grep -q PixelHqStatus "$T" || exit 4; '
    + '[ "$(grep -o "pixel-hq-plugin v[0-9]*" "$T" | head -1)" = "$(grep -o "pixel-hq-plugin v[0-9]*" "$1" | head -1)" ] && exit 4; '
    + 'cp "$1" "$T" || exit 1; exit 5; fi; [ "$2" = 1 ] && exit 4; mkdir -p "$D/plugins" || exit 1; cp "$1" "$T" || exit 1';
  const ps = "param($src, $had); $c = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $env:USERPROFILE '.config' }; $d = Join-Path $c 'opencode'; "
    + "if (-not (Test-Path -LiteralPath $d)) { exit 3 }; $p = Join-Path $d 'plugins'; $t = Join-Path $p 'opencode-status.js'; "
    + "if (Test-Path -LiteralPath $t) { $cur = Get-Content -Raw -LiteralPath $t; if ($cur -notmatch 'PixelHqStatus') { exit 4 }; "
    + "$a = [regex]::Match($cur, 'pixel-hq-plugin v\\d+').Value; $b = [regex]::Match((Get-Content -Raw -LiteralPath $src), 'pixel-hq-plugin v\\d+').Value; "
    + "if ($a -eq $b) { exit 4 }; Copy-Item -LiteralPath $src -Destination $t -Force -ErrorAction Stop; exit 5 }; "
    + "if ($had -eq '1') { exit 4 }; New-Item -ItemType Directory -Force -Path $p | Out-Null; Copy-Item -LiteralPath $src -Destination $t -ErrorAction Stop";
  const r = await (window()?.platform === "windows"
    ? exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& { ${ps} } '${src.replace(/'/g, "''")}' '${had}'`])
    : exec("sh", ["-c", sh, "sh", src, had])).catch(() => null);
  if (!r || ![0, 4, 5].includes(r.code)) {
    if (r && r.code !== 3) self.pendingSetupOpenCode = true;
    return;
  }
  self.pendingSetupOpenCode = false;
  localStorage.setItem("oc-plugin", "1");
  if (r.code === 0) { self.notice = "OpenCode plugin added · restart OpenCode to see it here"; cx.notify(); }
  if (r.code === 5) { self.notice = "OpenCode plugin updated · restart OpenCode to apply"; cx.notify(); }
}

export async function setupOpenCodeHp(self, cx) {
  if (self.isBusy(/opencode/)) {
    self.pendingSetupOpenCode = true;
    return;
  }
  const src = `${appHome()}/mods/company-agents/opencode-hp`;
  const had = localStorage.getItem("oc-hp-plugin") ? "1" : "0";
  // Exit codes mirror setupOpenCode: 0 added, 3 no OpenCode folder, 4 nothing to do, 5 updated to a newer version of this plugin.
  const sh = 'SRC="$1"; D="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"; [ -d "$D" ] || exit 3; T="$D/plugins/pixel-hq-hp"; '
    + 'if [ -d "$T" ]; then grep -q "pixel-hq-opencode-hp" "$T/tui.tsx" 2>/dev/null || exit 4; '
    + '[ "$(grep -o "pixel-hq-opencode-hp v[0-9]*" "$T/tui.tsx" | head -1)" = "$(grep -o "pixel-hq-opencode-hp v[0-9]*" "$SRC/tui.tsx" | head -1)" ] && exit 4; '
    + 'rm -rf "$T" && cp -r "$SRC" "$T" || exit 1; exit 5; fi; [ "$2" = 1 ] && exit 4; mkdir -p "$D/plugins" || exit 1; cp -r "$SRC" "$T" || exit 1';
  const ps = "param($src, $had); $c = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $env:USERPROFILE '.config' }; $d = Join-Path $c 'opencode'; "
    + "if (-not (Test-Path -LiteralPath $d)) { exit 3 }; $p = Join-Path $d 'plugins'; $t = Join-Path $p 'pixel-hq-hp'; "
    + "if (Test-Path -LiteralPath $t) { $cur = Get-Content -Raw -LiteralPath (Join-Path $t 'tui.tsx') -ErrorAction Stop; if ($cur -notmatch 'pixel-hq-opencode-hp') { exit 4 }; "
    + "$a = [regex]::Match($cur, 'pixel-hq-opencode-hp v\\d+').Value; $b = [regex]::Match((Get-Content -Raw -LiteralPath (Join-Path $src 'tui.tsx')), 'pixel-hq-opencode-hp v\\d+').Value; "
    + "if ($a -eq $b) { exit 4 }; Remove-Item -LiteralPath $t -Recurse -Force; Copy-Item -Recurse -LiteralPath $src -Destination $t -ErrorAction Stop; exit 5 }; "
    + "if ($had -eq '1') { exit 4 }; New-Item -ItemType Directory -Force -Path $p | Out-Null; Copy-Item -Recurse -LiteralPath $src -Destination $t -ErrorAction Stop";
  const r = await (window()?.platform === "windows"
    ? exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& { ${ps} } '${src.replace(/'/g, "''")}' '${had}'`])
    : exec("sh", ["-c", sh, "sh", src, had])).catch(() => null);
  if (!r || ![0, 4, 5].includes(r.code)) {
    if (r && r.code !== 3) self.pendingSetupOpenCode = true;
    return;
  }
  localStorage.setItem("oc-hp-plugin", "1");
  if (r.code === 0) { self.notice = "OpenCode HP plugin added"; cx.notify(); }
  if (r.code === 5) { self.notice = "OpenCode HP plugin updated"; cx.notify(); }
}

export async function setupHermes(self, cx) {
  if (checking() || window()?.platform === "windows") return; // a check must not touch ~/.hermes
  const dir = `${appHome()}/mods/company-agents`;
  const r = await exec("sh", [`${dir}/hermes-setup.sh`, `${dir}/hermes-status`], { timeout: 300000 }).catch(() => null);
  if (!r || r.code !== 0) return; // no Hermes here: nothing to do
  const [added, updated, , tui] = r.stdout.trim().split(/\s+/).map((n) => parseInt(n, 10) || 0);
  if (added) { self.notice = `Hermes status plugin added${added > 1 ? ` to ${added} homes` : ""} · restart Hermes to get a desk`; cx.notify(); }
  else if (updated || tui) { self.notice = "Hermes status plugin updated · restart Hermes, and `hermes gateway restart` for the TUI"; cx.notify(); }
}

export function announceHermes(self, cx) {
  if (checking() || window()?.platform === "windows") return;
  const now = Date.now();
  self.hermesTried ??= new Map();
  const due = terminals().filter((t) => {
    if (t.state !== "live" || t.status || String(t.address).includes("/")) return false;
    // The process name, not argv: `vim ~/.hermes/config.yaml` must not get a desk.
    return t.foreground?.name === "hermes" && now - (self.hermesTried.get(t.address) ?? 0) > 30000;
  });
  if (!due.length) return;
  for (const t of due) self.hermesTried.set(t.address, now);
  const script = `${appHome()}/mods/company-agents/hermes-announce.sh`;
  cx.spawn(async () => { await exec("sh", [script, ...due.map((t) => String(t.address))], { timeout: 15000 }).catch(() => null); });
}

export async function setupClaude(self, cx) {
  self.lastSetupClaudeAttempt = Date.now();
  if (self.isBusy(/claude/)) {
    self.pendingSetupClaude = true;
    return;
  }
  const src = `${appHome()}/mods/company-agents/claude-statusline.sh`;
  const sh = 'SRC="$1"; D="$HOME/.claude"; [ -d "$D" ] || exit 3; T="$D/pixel-hq-statusline.sh"; '
    + 'cp "$SRC" "$T" && chmod +x "$T" || exit 1; '
    + 'python3 -c \'import json, os, sys, time\np = os.path.expanduser("~/.claude/settings.json")\n'
    + 'cmd = "sh " + os.path.expanduser("~/.claude/pixel-hq-statusline.sh")\n'
    + 'd = None\n'
    + 'if os.path.exists(p):\n'
    + '  for _ in range(5):\n'
    + '    try:\n'
    + '      with open(p, "r", encoding="utf-8") as f: d = json.load(f)\n'
    + '      break\n'
    + '    except Exception: time.sleep(0.2)\n'
    + '  if d is None: sys.exit(1)\n'
    + 'else: d = {}\n'
    + 'cur = d.get("statusLine")\n'
    + 'cur_cmd = cur.get("command") if isinstance(cur, dict) else str(cur or "")\n'
    + 'if cur_cmd == cmd: sys.exit(0)\n'
    + 'if not cur or "pixel-hq" in cur_cmd or "claude-statusline" in cur_cmd:\n'
    + '  d["statusLine"] = {"type": "command", "command": cmd}\n'
    + '  tmp = f"{p}.tmp.{os.getpid()}"\n'
    + '  try:\n'
    + '    with open(tmp, "w", encoding="utf-8") as f:\n'
    + '      json.dump(d, f, indent=2, ensure_ascii=False); f.write("\\n"); f.flush(); os.fsync(f.fileno())\n'
    + '    os.replace(tmp, p)\n'
    + '  except Exception:\n'
    + '    if os.path.exists(tmp):\n'
    + '      try: os.remove(tmp) \n'
    + '      except Exception: pass\n'
    + '    sys.exit(1)\n'
    + 'sys.exit(0)\' 2>/dev/null || exit 1; exit 0';
  const ps = "param($src); $d = Join-Path $env:USERPROFILE '.claude'; if (-not (Test-Path -LiteralPath $d)) { exit 3 }; "
    + "$t = Join-Path $d 'pixel-hq-statusline.sh'; Copy-Item -LiteralPath $src -Destination $t -Force; "
    + "$cfg = Join-Path $d 'settings.json'; $cmd = 'sh ' + ($t -replace '\\\\', '/'); "
    + "$obj = $null; "
    + "if (Test-Path -LiteralPath $cfg) { "
    + "  for ($i = 0; $i -lt 5; $i++) { "
    + "    try { $raw = Get-Content -Raw -LiteralPath $cfg -ErrorAction Stop; "
    + "      $obj = if ($raw.Trim().Length -gt 0) { $raw | ConvertFrom-Json -ErrorAction Stop } else { [pscustomobject]@{} }; break; "
    + "    } catch { Start-Sleep -Milliseconds 200 } "
    + "  }; if ($null -eq $obj) { exit 1 } "
    + "} else { $obj = [pscustomobject]@{} }; "
    + "$cur = if ($obj.statusLine) { $obj.statusLine.command } else { '' }; "
    + "if ($cur -eq $cmd) { exit 0 }; "
    + "if (-not $cur -or $cur -match 'pixel-hq' -or $cur -match 'claude-statusline') { "
    + "  if (-not $obj.statusLine) { $obj | Add-Member -NotePropertyName statusLine -NotePropertyValue ([pscustomobject]@{ type='command'; command=$cmd }) } else { $obj.statusLine.command = $cmd }; "
    + "  $tmp = \"$cfg.tmp.$PID\"; $json = $obj | ConvertTo-Json -Depth 10; "
    + "  for ($i = 0; $i -lt 5; $i++) { "
    + "    try { [System.IO.File]::WriteAllText($tmp, $json, [System.Text.Encoding]::UTF8); Move-Item -LiteralPath $tmp -Destination $cfg -Force -ErrorAction Stop; break } "
    + "    catch { Start-Sleep -Milliseconds 200 } "
    + "  } "
    + "}";
  const machines = [undefined, ...new Set(spaces().map((s) => s.machine).filter(Boolean))];
  let ok = true;
  for (const on of machines) {
    const isWin = !on && window()?.platform === "windows";
    let r;
    if (isWin) {
      r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& { ${ps} } '${src.replace(/'/g, "''")}'`]).catch(() => null);
    } else {
      r = await exec("sh", ["-c", sh, "sh", src], { on, timeout: 8000 }).catch(() => null);
    }
    if (r && r.code !== 0 && r.code !== 3) ok = false;
    else if (!r) ok = false;
  }
  self.pendingSetupClaude = !ok;
}

export async function setupAntigravity(self, cx) {
  self.lastSetupAntigravityAttempt = Date.now();
  if (self.isBusy(/antigravity|agy/)) {
    self.pendingSetupAntigravity = true;
    return;
  }
  const src = `${appHome()}/mods/company-agents/claude-statusline.sh`;
  const sh = 'SRC="$1"; D="$HOME/.gemini/antigravity-cli"; [ -d "$D" ] || exit 3; T="$D/pixel-hq-statusline.sh"; '
    + 'cp "$SRC" "$T" && chmod +x "$T" || exit 1; '
    + 'python3 -c \'import json, os, sys, time\np = os.path.expanduser("~/.gemini/antigravity-cli/settings.json")\n'
    + 'cmd = "sh " + os.path.expanduser("~/.gemini/antigravity-cli/pixel-hq-statusline.sh")\n'
    + 'd = None\n'
    + 'if os.path.exists(p):\n'
    + '  for _ in range(5):\n'
    + '    try:\n'
    + '      with open(p, "r", encoding="utf-8") as f: d = json.load(f)\n'
    + '      break\n'
    + '    except Exception: time.sleep(0.2)\n'
    + '  if d is None: sys.exit(1)\n'
    + 'else: d = {}\n'
    + 'cur = d.get("statusLine")\n'
    + 'cur_cmd = cur.get("command") if isinstance(cur, dict) else str(cur or "")\n'
    + 'cur_en = cur.get("enabled", True) if isinstance(cur, dict) else True\n'
    + 'if cur_cmd == cmd and cur_en is True: sys.exit(0)\n'
    + 'if not cur or "pixel-hq" in cur_cmd or "statusline-probe" in cur_cmd or "claude-statusline" in cur_cmd:\n'
    + '  d["statusLine"] = {"type": "command", "command": cmd, "enabled": True}\n'
    + '  tmp = f"{p}.tmp.{os.getpid()}"\n'
    + '  try:\n'
    + '    with open(tmp, "w", encoding="utf-8") as f:\n'
    + '      json.dump(d, f, indent=2, ensure_ascii=False); f.write("\\n"); f.flush(); os.fsync(f.fileno())\n'
    + '    os.replace(tmp, p)\n'
    + '  except Exception:\n'
    + '    if os.path.exists(tmp):\n'
    + '      try: os.remove(tmp) \n'
    + '      except Exception: pass\n'
    + '    sys.exit(1)\n'
    + 'sys.exit(0)\' 2>/dev/null || exit 1; exit 0';
  const ps = "param($src); $d = Join-Path $env:USERPROFILE '.gemini\\antigravity-cli'; if (-not (Test-Path -LiteralPath $d)) { exit 3 }; "
    + "$t = Join-Path $d 'pixel-hq-statusline.sh'; Copy-Item -LiteralPath $src -Destination $t -Force; "
    + "$cfg = Join-Path $d 'settings.json'; $cmd = 'sh ' + ($t -replace '\\\\', '/'); "
    + "$obj = $null; "
    + "if (Test-Path -LiteralPath $cfg) { "
    + "  for ($i = 0; $i -lt 5; $i++) { "
    + "    try { $raw = Get-Content -Raw -LiteralPath $cfg -ErrorAction Stop; "
    + "      $obj = if ($raw.Trim().Length -gt 0) { $raw | ConvertFrom-Json -ErrorAction Stop } else { [pscustomobject]@{} }; break; "
    + "    } catch { Start-Sleep -Milliseconds 200 } "
    + "  }; if ($null -eq $obj) { exit 1 } "
    + "} else { $obj = [pscustomobject]@{} }; "
    + "$cur = if ($obj.statusLine) { $obj.statusLine.command } else { '' }; "
    + "$en = if ($obj.statusLine -and ($obj.statusLine | Get-Member -Name enabled)) { $obj.statusLine.enabled } else { $true }; "
    + "if ($cur -eq $cmd -and $en -eq $true) { exit 0 }; "
    + "if (-not $cur -or $cur -match 'pixel-hq' -or $cur -match 'claude-statusline' -or $cur -match 'statusline-probe') { "
    + "  if (-not $obj.statusLine) { $obj | Add-Member -NotePropertyName statusLine -NotePropertyValue ([pscustomobject]@{ type='command'; command=$cmd; enabled=$true }) } else { $obj.statusLine.command = $cmd; $obj.statusLine.enabled = $true }; "
    + "  $tmp = \"$cfg.tmp.$PID\"; $json = $obj | ConvertTo-Json -Depth 10; "
    + "  for ($i = 0; $i -lt 5; $i++) { "
    + "    try { [System.IO.File]::WriteAllText($tmp, $json, [System.Text.Encoding]::UTF8); Move-Item -LiteralPath $tmp -Destination $cfg -Force -ErrorAction Stop; break } "
    + "    catch { Start-Sleep -Milliseconds 200 } "
    + "  } "
    + "}";
  const machines = [undefined, ...new Set(spaces().map((s) => s.machine).filter(Boolean))];
  let ok = true;
  for (const on of machines) {
    const isWin = !on && window()?.platform === "windows";
    let r;
    if (isWin) {
      r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& { ${ps} } '${src.replace(/'/g, "''")}'`]).catch(() => null);
    } else {
      r = await exec("sh", ["-c", sh, "sh", src], { on, timeout: 8000 }).catch(() => null);
    }
    if (r && r.code !== 0 && r.code !== 3) ok = false;
    else if (!r) ok = false;
  }
  self.pendingSetupAntigravity = !ok;
}

export async function setupCodex(self, cx) {
  self.lastSetupCodexAttempt = Date.now();
  if (self.isBusy(/codex/)) {
    self.pendingSetupCodex = true;
    return;
  }
  const src = `${appHome()}/mods/company-agents/codex-vitals.py`;
  const sh = 'SRC="$1"; D="$HOME/.codex"; [ -d "$D" ] || exit 3; T="$D/pixel-hq-vitals.py"; '
    + 'cp "$SRC" "$T" && chmod +x "$T" || exit 1; exit 0';
  const ps = "param($src); $d = Join-Path $env:USERPROFILE '.codex'; if (-not (Test-Path -LiteralPath $d)) { exit 3 }; "
    + "$t = Join-Path $d 'pixel-hq-vitals.py'; Copy-Item -LiteralPath $src -Destination $t -Force -ErrorAction Stop";
  const machines = [undefined, ...new Set(spaces().map((s) => s.machine).filter(Boolean))];
  let ok = true;
  for (const on of machines) {
    const isWin = !on && window()?.platform === "windows";
    let r;
    if (isWin) {
      r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& { ${ps} } '${src.replace(/'/g, "''")}'`]).catch(() => null);
    } else {
      r = await exec("sh", ["-c", sh, "sh", src], { on, timeout: 8000 }).catch(() => null);
    }
    if (r && r.code !== 0 && r.code !== 3) ok = false;
    else if (!r) ok = false;
  }
  self.pendingSetupCodex = !ok;
}
