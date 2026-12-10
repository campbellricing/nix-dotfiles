import { appHome, exec, readTextFile, window, writeTextFile } from "herdr";

export const SETUP_KEY = "pixel-hq.music-setup";
export const INSTALL_TIMEOUT = 600000;
export const DEPENDENCY_CHECK_TIMEOUT = 16000;
export const INSTALL_EXIT_MARKER = "PIXEL_HQ_INSTALL_EXIT=";
export const INSTALLER_NAMES = { macos: "Homebrew", linux: "system package manager", windows: "WinGet" };
export const DEPENDENCIES = { python: "has_python", ffmpeg: "has_player", "yt-dlp": "has_ytdlp" };
export const WINDOWS_PACKAGES = {
  python: ["Python.Python.3.13", "--scope", "user"],
  ffmpeg: ["Gyan.FFmpeg"],
  "yt-dlp": ["yt-dlp.yt-dlp"]
};
export const PYTHON_INSTALLER_URL = "https://www.python.org/ftp/python/3.13.5/python-3.13.5-amd64.exe";
export const FFMPEG_ARCHIVE_URL = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
export const YTDLP_EXE_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
export const PLAYER_START_ERROR = "Could not start audio player. Verify Python, ffplay or mpv is installed.";
export const CHECK_ERROR = "Python is available, but MusicBox could not check the audio engine. Try Re-check or manual setup.";
export const LINUX_INSTALL = String.raw`
as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"
  elif [ "$PIXEL_HQ_INTERACTIVE" = 1 ]; then sudo "$@"
  else sudo -n "$@"
  fi
}
manager=
for candidate in apt-get dnf pacman; do
  if command -v "$candidate" >/dev/null; then
    manager=$candidate
    break
  fi
done
if [ -z "$manager" ]; then
  printf 'No supported package manager found. Install the dependencies with your distribution package manager.\n'
  exit 1
fi
install_system() {
  package=$1
  case "$manager:$package" in
    apt-get:python|dnf:python) package=python3 ;;
    dnf:ffmpeg) package=mpv ;;
  esac
  printf 'Installing %s with %s\n' "$package" "$manager"
  case "$manager" in
    apt-get) as_root apt-get install -y "$package" ;;
    dnf) as_root dnf install -y "$package" ;;
    pacman) as_root pacman -S --needed --noconfirm "$package" ;;
  esac
}
if [ "$manager" = apt-get ]; then as_root apt-get update || exit $?; fi
status=0
for package do
  install_system "$package" || status=$?
done
exit "$status"`;

export function missingPackages(deps) {
  if (deps?.has_python === false) return ["python"];
  return Object.keys(DEPENDENCIES).filter((name) => deps?.[DEPENDENCIES[name]] === false);
}

export function dependencyStatusMessage(deps) {
  if (!deps?.has_python) return "Python 3.7 or later was not found. Click Auto-Install.";
  if (deps.has_player === false) return "FFplay or MPV could not start or was not found. Click Auto-Install.";
  if (deps.check_error || deps.has_player === null || deps.has_ytdlp === null) return deps.check_error || CHECK_ERROR;
  if (deps.has_ytdlp === false) return "Audio engine is ready. Install yt-dlp for YouTube and SoundCloud.";
  return "Python, the audio player, and yt-dlp are already available.";
}

export function wingetCommand(name) {
  return `winget install --exact --id ${WINDOWS_PACKAGES[name].join(" ")}`;
}

export function powerShellArgs(script) {
  return ["-NoProfile", "-NonInteractive", "-Command", script];
}

export function powerShellString(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function probeWinget() {
  const script = "if (Get-Command winget -CommandType Application -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }";
  const result = await exec("powershell.exe", powerShellArgs(script), { on: null, timeout: 10000 }).catch(() => null);
  return result?.code === 0;
}

export function windowsInstallScript(logPath, toolsPath, packages, useWinget) {
  const commands = packages.map((name) => {
    if (useWinget) {
      const target = WINDOWS_PACKAGES[name].map(powerShellString).join(", ");
      return `  $code = Invoke-Installer 'winget' ($wingetArgs + @(${target}))\n  if ($code -ne 0) { $status = $code }`;
    }
    return `  $code = Invoke-DirectDownload '${name}'\n  if ($code -ne 0) { $status = $code }`;
  }).join("\n");
  const installer = useWinget ? `
$wingetArgs = @('install', '--exact', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity', '--id')
function Invoke-Installer($command, [string[]]$arguments) {
  if (-not (Get-Command $command -CommandType Application -ErrorAction SilentlyContinue)) {
    $log.WriteLine('Command unavailable: ' + $command)
    return 1
  }
  $log.WriteLine('Running ' + $command + ' ' + ($arguments -join ' '))
  & $command @arguments 2>&1 | ForEach-Object {
    $line = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { [string]$_ }
    if ($line) { $log.WriteLine($line) }
  }
  return $LASTEXITCODE
}` : `
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$tools = ${powerShellString(toolsPath)}
New-Item -ItemType Directory -Force -Path $tools | Out-Null
function Invoke-Download($url, $target) {
  $log.WriteLine('Downloading ' + $url + ' -> ' + $target)
  try {
    Invoke-WebRequest -Uri $url -OutFile $target -UseBasicParsing
    return 0
  } catch {
    $log.WriteLine([string]$_)
    return 1
  }
}
function Invoke-DirectDownload($name) {
  try {
    if ($name -eq 'yt-dlp') {
      $target = Join-Path $tools 'yt-dlp.exe'
      $code = Invoke-Download ${powerShellString(YTDLP_EXE_URL)} $target
      if ($code -ne 0) { return $code }
      & $target --version | ForEach-Object { $log.WriteLine([string]$_) }
      return $LASTEXITCODE
    }
    if ($name -eq 'ffmpeg') {
      $zip = Join-Path $env:TEMP 'pixelhq-ffmpeg.zip'
      $code = Invoke-Download ${powerShellString(FFMPEG_ARCHIVE_URL)} $zip
      if ($code -ne 0) { return $code }
      $dir = Join-Path $env:TEMP 'pixelhq-ffmpeg'
      Expand-Archive -Force -Path $zip -DestinationPath $dir
      $ffplay = Get-ChildItem -Path $dir -Recurse -Filter 'ffplay.exe' | Select-Object -First 1
      $ffmpeg = Get-ChildItem -Path $dir -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
      if (-not $ffplay) { $log.WriteLine('ffplay.exe not found in the FFmpeg archive'); return 1 }
      Copy-Item $ffplay.FullName (Join-Path $tools 'ffplay.exe') -Force
      if ($ffmpeg) { Copy-Item $ffmpeg.FullName (Join-Path $tools 'ffmpeg.exe') -Force }
      return 0
    }
    if ($name -eq 'python') {
      $installer = Join-Path $env:TEMP 'pixelhq-python-installer.exe'
      $code = Invoke-Download ${powerShellString(PYTHON_INSTALLER_URL)} $installer
      if ($code -ne 0) { return $code }
      $process = Start-Process -FilePath $installer -ArgumentList '/quiet', 'InstallAllUsers=0', 'PrependPath=1', 'Include_launcher=1', 'Include_test=0' -Wait -PassThru
      $log.WriteLine('Python installer exit code: ' + $process.ExitCode)
      if ($process.ExitCode -ne 0 -and $env:LOCALAPPDATA) {
        $pythonExe = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe'
        if (Test-Path -LiteralPath $pythonExe -PathType Leaf) { $log.WriteLine('Python executable found despite installer exit code'); return 0 }
      }
      return $process.ExitCode
    }
    $log.WriteLine('Unknown package: ' + $name)
    return 1
  } catch {
    $log.WriteLine([string]$_)
    return 1
  }
}`;
  return `
$log = [System.IO.StreamWriter]::new(${powerShellString(logPath)}, $false, [System.Text.UTF8Encoding]::new($false))
$log.AutoFlush = $true
${installer}
$status = 0
try {
${commands}
} catch {
  $log.WriteLine([string]$_)
  $status = 1
} finally {
  $log.WriteLine('${INSTALL_EXIT_MARKER}' + $status)
  $log.Dispose()
}
exit $status`;
}

export function needsYtDlp(error) {
  return typeof error === "string" && (error.startsWith("yt-dlp is required") || error.startsWith("Music search needs yt-dlp."));
}

export let detectedPythonBin = null;
export const PLAYER_FILE = "mods/company-music/player.py";
export const PLAYER_BLOB = "6b81c19eb0bd40ebbf83374f8b4ebceacfa0ffca";
export const PLAYER_RECOVERY_FILE = `pixel-hq/musicbox/${PLAYER_BLOB}/player.py`;

export function pathFromAppHome(path, home = appHome()) {
  if (/^[a-z]:[\\/]|^\\\\/i.test(home)) {
    return `${home.replace(/[\\/]+$/, "")}/${path}`.replace(/\//g, "\\");
  }
  return `${home.replace(/\/+$/, "")}/${path}`;
}

// exec() runs in herdr-core's environment, which is not always the window's OS: with WSL active
// the window reports "windows" while python, ffplay and every path used by exec() live in the distro.
export let hostPlatform = null;
export const hostHomes = new Map();

export function windowPlatform() {
  const platform = window()?.platform;
  if (platform) return platform;
  return /^[A-Z]:[\\/]|^\\\\/i.test(appHome()) ? "windows" : null;
}

export async function detectHostPlatform() {
  if (hostPlatform) return hostPlatform;
  const result = await exec("uname", ["-s"], { on: null, timeout: 4000 }).catch(() => null);
  const kernel = result?.code === 0 ? result.stdout.trim() : "";
  const detected = kernel === "Linux" ? "linux" : kernel === "Darwin" ? "macos" : windowPlatform();
  if (detected) hostPlatform = detected;
  return detected;
}

// appHome() is a Windows path under WSL; programs run by exec() need it as a Linux path.
export function wslMountPath(home) {
  return `/mnt/${home[0].toLowerCase()}/${home.slice(3).replace(/\\/g, "/")}`;
}

export function isWindowsPath(path) {
  return /^[a-z]:[\\/]/i.test(path);
}

// Synchronous: usable once detectHostPlatform() has run, which every dependency check does first.
export function hostAppHomeSync() {
  const home = appHome();
  if (!isWindowsPath(home) || hostPlatform === "windows" || !hostPlatform) return home;
  return hostHomes.get(home) || wslMountPath(home);
}

export async function hostAppHome() {
  const home = appHome();
  if (!isWindowsPath(home) || await detectHostPlatform() === "windows") return home;
  if (!hostHomes.has(home)) {
    const result = await exec("wslpath", ["-u", home], { on: null, timeout: 4000 }).catch(() => null);
    hostHomes.set(home, (result?.code === 0 && result.stdout.trim()) || wslMountPath(home));
  }
  return hostHomes.get(home);
}

export async function hostPathFromAppHome(path) {
  return pathFromAppHome(path, await hostAppHome());
}

export async function windowsPythonPaths() {
  const script = await readTextFile(pathFromAppHome("mods/company-music/find-python.ps1")).catch(() => null);
  if (!script) return [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { on: null, timeout: 15000 }).catch(() => null);
    if (result?.code === 0) return result.stdout?.trim().split(/\r?\n/).filter(Boolean) ?? [];
  }
  return [];
}

export async function probePython(candidates, isWindows) {
  const platformCheck = isWindows ? " and sys.platform == 'win32'" : "";
  const script = `import sys; sys.stdout.write('PIXEL_HQ_PYTHON' if sys.version_info >= (3, 7)${platformCheck} else '')`;
  for (const bin of candidates) {
    const result = await exec(bin, ["-c", script], { on: null, timeout: 4000 }).catch(() => null);
    if (result?.code === 0 && result.stdout?.trim().endsWith("PIXEL_HQ_PYTHON")) return bin;
  }
  return null;
}

export function windowsAbsolutePythonPaths() {
  const home = appHome().replace(/[\\/]+\.config[\\/]+herdr-app[\\/]*$/i, "");
  if (!home || home === appHome()) return [];
  return ["313", "312", "311", "310", "39"].flatMap((version) => [
    `${home}\\AppData\\Local\\Programs\\Python\\Python${version}\\python.exe`,
    `C:\\Program Files\\Python${version}\\python.exe`,
  ]);
}

export async function getPythonBin() {
  if (detectedPythonBin) return detectedPythonBin;
  const platform = await detectHostPlatform();
  const isWin = platform === "windows";
  const isMac = platform === "macos";
  const candidates = isWin ? ["python", "py", "python3"] : ["python3", "python"];
  if (isMac) candidates.unshift("/opt/homebrew/bin/python3", "/usr/local/bin/python3");
  detectedPythonBin = await probePython(candidates, isWin);
  if (!detectedPythonBin && isWin) {
    detectedPythonBin = await probePython(windowsAbsolutePythonPaths(), true);
  }
  if (!detectedPythonBin && isWin) {
    detectedPythonBin = await probePython(await windowsPythonPaths(), true);
  }
  return detectedPythonBin;
}

export function playerFileNotFound(result) {
  return /can't open file[^\r\n]*\[Errno 2\]/i.test(result?.stderr || "");
}

export function isCompletePlayerSource(source) {
  return source?.startsWith("import ") && source.includes("\ndef cmd_check():") &&
    source.trimEnd().endsWith('if __name__ == "__main__":\n    main()');
}

export async function execPlayer(bin, args, timeout) {
  const options = { on: null, timeout };
  const result = await exec(bin, [await hostPathFromAppHome(PLAYER_FILE), ...args], options);
  if (!playerFileNotFound(result)) return result;
  if (!isCompletePlayerSource(await readTextFile(pathFromAppHome(PLAYER_RECOVERY_FILE)).catch(() => null))) return result;
  return exec(bin, [await hostPathFromAppHome(PLAYER_RECOVERY_FILE), ...args], options);
}

export async function restorePlayerFile() {
  const target = pathFromAppHome(PLAYER_RECOVERY_FILE);
  const previous = await readTextFile(target);
  if (isCompletePlayerSource(previous)) return;
  const response = await fetch(`https://api.github.com/repos/bnhan2710/pixel-hq/git/blobs/${PLAYER_BLOB}`, {
    headers: { Accept: "application/vnd.github.raw+json", "User-Agent": "Pixel-HQ-Updater" },
  }).catch(() => null);
  if (!response) return "Could not reach GitHub.";
  if (!response.ok) return `GitHub returned HTTP ${response.status}.`;
  const source = await response.text();
  if (!isCompletePlayerSource(source)) {
    return "GitHub returned an invalid player file.";
  }
  try {
    await writeTextFile(target, source, previous);
  } catch (error) {
    if (await readTextFile(target) !== source) throw error;
  }
}

export function readPlayerResponse(result) {
  if (!result?.stdout) return null;
  try {
    return JSON.parse(result.stdout.trim().split("\n").pop());
  } catch {
    return null;
  }
}

export async function runPlayer(args, timeout = 15000) {
  const bin = await getPythonBin();
  return bin ? readPlayerResponse(await execPlayer(bin, args, timeout).catch(() => null)) : null;
}

export function describeCheckFailure(result) {
  if (/timed out|timeout|took longer than/i.test(String(result?.error || ""))) {
    return `The MusicBox dependency check timed out after ${DEPENDENCY_CHECK_TIMEOUT / 1000} seconds. Click Re-check.`;
  }
  if (/can't open file/i.test(result?.stderr || "")) {
    if (/\[Errno (13|1)\]/i.test(result.stderr)) {
      return "Python does not have permission to read MusicBox’s player.py. Check the file permissions, then click Re-check.";
    }
    return "Python could not open MusicBox’s player.py. Check the Herdr app home path, then click Re-check.";
  }
  if (Number.isInteger(result?.code) && result.code !== 0) {
    const reason = result.stderr?.trim().split(/\r?\n/).pop()?.match(/^(\w*(?:Error|Exception)):/)?.[1];
    const detail = reason ? `${reason}, exit code ${result.code}` : `exit code ${result.code}`;
    return `MusicBox’s dependency check failed (${detail}). Click Re-check.`;
  }
  return result?.error ? "MusicBox could not start the dependency check with the detected Python. Click Re-check." : CHECK_ERROR;
}

export async function findHomebrew() {
  for (const bin of ["/opt/homebrew/bin/brew", "/usr/local/bin/brew", "brew"]) {
    const result = await exec(bin, ["--version"], { timeout: 4000 }).catch(() => null);
    if (result?.code === 0) return bin;
  }
  return null;
}

export function resetDetectedPythonBin() {
  detectedPythonBin = null;
}
