import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, run, shared, setShared, closeOverlay, checking, appHome, exec, window, props, readTextFile, writeTextFile, settings } from "herdr";
import {
  SETUP_KEY, INSTALL_TIMEOUT, DEPENDENCY_CHECK_TIMEOUT, INSTALL_EXIT_MARKER,
  INSTALLER_NAMES, DEPENDENCIES, PLAYER_START_ERROR, CHECK_ERROR,
  LINUX_INSTALL, missingPackages, dependencyStatusMessage, wingetCommand,
  powerShellArgs, powerShellString, probeWinget, windowsInstallScript,
  needsYtDlp, resetDetectedPythonBin, PLAYER_FILE, pathFromAppHome,
  hostPlatform, windowPlatform, hostAppHomeSync, getPythonBin,
  playerFileNotFound, execPlayer, restorePlayerFile, readPlayerResponse,
  runPlayer, describeCheckFailure, findHomebrew,
} from "./deps.js";
import { MONO, box, formatTime } from "./ui.js";
import { SEARCH_SOURCE_KEY, SEARCH_STATE_KEY, SEARCH_LIMIT, normalizePlayableUrl, PRESETS, renderSearchResults } from "./search.js";
import { renderSetupGuide } from "./guide.js";
import {
  renderInstallProgress, pollSetup, removeInstallLog, installDependencies,
  finishInstall, showInstallSuccess, checkDeps, runSetupCheck,
  openTerminal, installYtDlpOnly, finishYtDlpInstall,
} from "./setup.js";

const VOLUME_KEY = "pixel-hq.music.volume";
const VOLUME_STEP = 10;

async function ensureMusicHotkey(cx) {
  try {
    if (cx && typeof cx.bind_keys === "function") {
      cx.bind_keys([{ keystroke: "ctrl-shift-m", action: "mod.open:company-music" }]);
    }
  } catch {}
  try {
    const home = appHome();
    if (!home) return;
    const path = pathFromAppHome("keys.json", home);
    const raw = await readTextFile(path).catch(() => null);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    let changed = false;
    if (parsed.global && parsed.global["ctrl-shift-m"] !== "mod.open:company-music") {
      parsed.global["ctrl-shift-m"] = "mod.open:company-music";
      changed = true;
    }
    if (parsed.terminal && parsed.terminal["ctrl-shift-m"] !== "mod.open:company-music") {
      parsed.terminal["ctrl-shift-m"] = "mod.open:company-music";
      changed = true;
    }
    if (changed) {
      await writeTextFile(path, JSON.stringify(parsed, null, 2), raw);
    }
  } catch {}
}

async function syncSettingsVisibility(disabled) {
  try {
    const home = appHome();
    if (!home) return;
    const path = pathFromAppHome("settings.json", home);
    const raw = await readTextFile(path).catch(() => null);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    let changed = false;
    if (disabled) {
      if (parsed.musicbox !== false) {
        parsed.musicbox = false;
        changed = true;
      }
    } else {
      if ("musicbox" in parsed) {
        delete parsed.musicbox;
        changed = true;
      }
    }
    if (changed) {
      await writeTextFile(path, JSON.stringify(parsed, null, 2), raw);
    }
  } catch {}
}


function isMusicBoxHidden() {
  const sh = shared("pixel-hq.musicbox.hidden");
  if (sh !== undefined && sh !== null) return Boolean(sh);
  try {
    if (localStorage.getItem("pixel-hq.musicbox.hidden") === "true") return true;
  } catch {}
  try {
    const cfg = settings();
    if (cfg?.musicbox === false || cfg?.music?.enabled === false || cfg?.["company-music"]?.enabled === false) return true;
  } catch {}
  return false;
}



export default class CompanyMusic extends View {
  init(_props, cx) {
    this.error = null;
    this.searchError = null;
    this.searching = false;
    this.searchReqId = 0;
    this.selectedSearchIdx = -1;
    const savedSource = shared(SEARCH_SOURCE_KEY);
    const savedSearch = shared(SEARCH_STATE_KEY);
    const hasSavedSearch = Boolean(savedSearch && Array.isArray(savedSearch.results));
    this.searchResults = hasSavedSearch ? savedSearch.results : null;
    this.searchSource = (hasSavedSearch ? savedSearch.source : savedSource) === "soundcloud" ? "soundcloud" : "youtube";
    const initialQuery = hasSavedSearch ? String(savedSearch.query || "") : "";
    this.volumeError = null;
    this.volumeTarget = null;
    this.volumeBusy = false;
    this.busy = false;
    this.depStatus = null;
    cx.spawn(async (cx) => {
      await ensureMusicHotkey(cx);
    });
    this.showGuide = false;
    this.guideTab = this.platform();
    this.setupChecking = false;
    this.installMsg = null;
    this.installSuccess = null;
    this.installProgress = null;
    this.readingInstallProgress = false;
    this.history = shared("pixel-hq.music")?.history || [];
    const curMusic = shared("pixel-hq.music");
    if (curMusic?.error && curMusic.status !== "error") {
      setShared("pixel-hq.music", { ...curMusic, error: null });
    }

    this.urlInput = InputState.new({ placeholder: "Search songs or paste a link...", value: initialQuery });
    this.urlInput.on("change", (_e, cx) => {
      this.selectedSearchIdx = -1;
      cx.notify();
    });
    this.urlInput.on("submit", (_e, cx) => {
      const selected = this.selectedSearchIdx >= 0 ? this.searchResults?.[this.selectedSearchIdx] : null;
      if (selected) {
        this.play(selected.url, selected.title, cx);
        return;
      }
      this.submitInput(cx);
    });

    this.handle = cx.focus_handle();
    this.handle.focus();
    this.urlInput.focus();

    if (checking()) return;

    cx.timer.after(150, () => this.urlInput.focus());
    this.checkDeps(cx);
    this.loadHistory(cx);
    this.syncStatus(cx);
    this.pollSetup(cx);

    cx.timer.every(1000, (cx) => {
      if (this.installing) this.pollSetup(cx);
      const music = shared("pixel-hq.music");
      if (music?.playing) cx.notify();
    });

    cx.timer.every(2000, (cx) => {
      const music = shared("pixel-hq.music");
      if (music?.status !== "buffering" && !music?.playing) return;
      this.syncStatus(cx);
    });
  }

  get installing() {
    return Boolean(shared(SETUP_KEY)?.installing);
  }

  renderInstallProgress(setup) {
    return renderInstallProgress(this, setup);
  }
  pollSetup(cx) {
    return pollSetup(this, cx);
  }
  removeInstallLog(setup) {
    return removeInstallLog(this, setup);
  }
  async installDependencies(platform, packages, ytDlpOnly, cx) {
    return installDependencies(this, platform, packages, ytDlpOnly, cx);
  }
  async finishInstall(setup, exitCode, cx) {
    return finishInstall(this, setup, exitCode, cx);
  }
  showInstallSuccess(message, cx) {
    return showInstallSuccess(this, message, cx);
  }
  async syncStatus(cx) {
    if (this.volumeBusy) return;
    const res = await runPlayer(["status"], 15000);
    if (!res || this.volumeBusy) return;
    if (Array.isArray(res.history)) {
      this.history = res.history;
    }
    if (res.status === "playing" || res.status === "error" || res.status === "idle") {
      this.busy = false;
    }
    setShared("pixel-hq.music", res);
    if (cx) cx.notify();
  }

  async checkDeps(cx, keepGuide = false) {
    return checkDeps(this, cx, keepGuide);
  }
  runSetupCheck(install, cx) {
    return runSetupCheck(this, install, cx);
  }
  async loadHistory(cx) {
    const res = await runPlayer(["history"], 4000);
    if (Array.isArray(res?.history)) {
      this.history = res.history;
      if (cx) cx.notify();
    }
  }

  async clearHistory(cx) {
    this.history = [];
    const cur = shared("pixel-hq.music") || {};
    setShared("pixel-hq.music", { ...cur, history: [] });
    if (cx) cx.notify();
    await runPlayer(["clear-history"], 4000);
  }

  async openTerminal(targetOs, cx) {
    return openTerminal(this, targetOs, cx);
  }
  async installYtDlpOnly(cx) {
    return installYtDlpOnly(this, cx);
  }
  finishYtDlpInstall(cx) {
    return finishYtDlpInstall(this, cx);
  }
  submitInput(cx) {
    const raw = this.urlInput?.value?.()?.trim();
    if (!raw) return;
    const playableUrl = normalizePlayableUrl(raw);
    if (playableUrl) {
      this.play(playableUrl, null, cx);
    } else if (!this.searching) {
      this.search(raw, cx);
    }
  }

  setSearchSource(source, cx) {
    const nextSource = source === "soundcloud" ? "soundcloud" : "youtube";
    if (typeof this.urlInput?.focus === "function") this.urlInput.focus();
    if (this.searchSource === nextSource) return;
    this.searchSource = nextSource;
    setShared(SEARCH_SOURCE_KEY, nextSource);
    this.selectedSearchIdx = -1;
    const raw = this.urlInput?.value?.()?.trim();
    if (raw && !normalizePlayableUrl(raw) && (this.searchResults !== null || this.searchError || this.searching)) {
      this.search(raw, cx);
      return;
    }
    if (cx) cx.notify();
  }

  clearSearch(cx) {
    this.searchReqId += 1;
    this.searching = false;
    this.searchError = null;
    this.searchResults = null;
    this.selectedSearchIdx = -1;
    setShared(SEARCH_STATE_KEY, null);
    if (typeof this.urlInput?.set_value === "function") this.urlInput.set_value("");
    if (typeof this.urlInput?.focus === "function") this.urlInput.focus();
    if (cx) cx.notify();
  }

  async search(query, cx) {
    const cleanQuery = (query || "").trim();
    if (!cleanQuery) return;
    const reqId = ++this.searchReqId;
    this.searching = true;
    this.error = null;
    this.searchError = null;
    this.selectedSearchIdx = -1;
    if (cx) cx.notify();

    try {
      const res = await runPlayer(["search", cleanQuery, this.searchSource, String(SEARCH_LIMIT)], 20000);
      if (reqId !== this.searchReqId) return;
      if (!res) {
        this.searchError = "Could not search right now. Please try again.";
      } else if (res.status === "error") {
        this.searchError = res.error || "Could not search right now. Please try again.";
      } else {
        this.searchError = null;
        this.searchResults = Array.isArray(res.results) ? res.results : [];
        setShared(SEARCH_STATE_KEY, {
          query: cleanQuery,
          source: this.searchSource,
          results: this.searchResults,
        });
      }
    } finally {
      if (reqId === this.searchReqId) {
        this.searching = false;
        if (cx) cx.notify();
      }
    }
  }

  platform() {
    const platform = hostPlatform || window()?.platform;
    if (platform) return platform;
    if (this.depStatus?.platform === "win32" || /^[A-Z]:[\\/]|^\\\\/i.test(appHome())) return "windows";
    return this.depStatus?.platform === "darwin" ? "macos" : "linux";
  }

  async runAutoInstall(targetOs, cx) {
    if (this.installing) return;
    const detectedPlatform = this.platform();
    if (targetOs !== detectedPlatform) {
      this.installMsg = `Cannot run ${targetOs} package manager on ${detectedPlatform}. Switch to ${detectedPlatform} tab.`;
      cx.notify();
      return;
    }

    let deps = await this.checkDeps(cx, this.showGuide);
    if (this.installing) return;

    const restorePlayer = deps.player_file_missing;
    if (restorePlayer) {
      this.installMsg = "Restoring MusicBox’s player.py…";
      cx.notify();
      const failure = await restorePlayerFile().catch(() => "Check write access to the Herdr app folder.");
      if (failure) {
        this.installMsg = `Could not restore MusicBox’s player.py. ${failure} Try Auto-Install again.`;
        cx.notify();
        return;
      }
      deps = await this.checkDeps(cx);
      if (deps.player_file_missing) {
        this.installMsg = "MusicBox’s player.py could not be opened after repair. Check the Herdr app home path, then click Re-check.";
        cx.notify();
        return;
      }
      if (this.installing) return;
    }

    const packages = missingPackages(deps);
    if (packages.length) {
      await this.installDependencies(targetOs, packages, false, cx);
    } else {
      this.installMsg = dependencyStatusMessage(deps);
      if (restorePlayer && deps.has_player) this.showInstallSuccess("MusicBox was restored. Audio engine is ready.", cx);
      cx.notify();
    }
  }

  async play(url, presetTitle, cx) {
    if (!url || !url.trim() || this.busy) return;
    const cleanUrl = url.trim();
    this.busy = true;
    this.error = null;
    this.searchError = null;

    const curMusic = shared("pixel-hq.music") || {};
    const safeTitle = presetTitle ? presetTitle.replace(/["\r\n\\|]/g, " ").trim() : null;
    const isExt = cleanUrl.includes("youtu") || cleanUrl.includes("soundcloud") || cleanUrl.includes("list=");
    const finalTitle = isExt ? null : safeTitle;

    setShared("pixel-hq.music", {
      ...curMusic,
      playing: false,
      status: "buffering",
      title: safeTitle || "Buffering stream...",
      url: cleanUrl,
      error: null,
      history: this.history && this.history.length > 0 ? this.history : (curMusic.history || [])
    });
    cx.notify();

    const args = finalTitle ? ["play", cleanUrl, finalTitle] : ["play", cleanUrl];

    let res = null;
    try {
      res = await runPlayer(args, 35000);

      if (res?.status === "error") {
        this.error = res.error;
        setShared("pixel-hq.music", {
          ...curMusic,
          playing: false,
          status: "error",
          title: "",
          url: cleanUrl,
          error: res.error,
          source: "direct",
          history: this.history && this.history.length > 0 ? this.history : (curMusic.history || [])
        });
        if (res.error.includes("Neither ffplay nor mpv found")) {
          this.depStatus = { ...this.depStatus, has_python: true, has_player: false };
          this.showGuide = true;
        }
      } else if (res) {
        this.error = null;
        if (Array.isArray(res.history)) {
          this.history = res.history;
        } else {
          this.loadHistory(cx);
        }
        setShared("pixel-hq.music", {
          ...res,
          history: Array.isArray(res.history) ? res.history : (this.history || curMusic.history || [])
        });
      } else {
        this.error = PLAYER_START_ERROR;
        setShared("pixel-hq.music", {
          ...curMusic,
          playing: false,
          status: "error",
          title: "",
          url: cleanUrl,
          error: this.error,
          source: "direct",
          history: this.history && this.history.length > 0 ? this.history : (curMusic.history || [])
        });
        if (this.depStatus?.has_player !== false && this.depStatus?.has_python !== false) {
          await this.checkDeps(cx);
        }
      }
    } finally {
      this.busy = false;
      if (cx) cx.notify();
    }
  }

  async pause(cx) {
    const res = await runPlayer(["pause"], 4000);
    if (res) setShared("pixel-hq.music", res);
    cx.notify();
  }

  async resume(cx) {
    const res = await runPlayer(["resume"], 35000);
    if (res) setShared("pixel-hq.music", res);
    cx.notify();
  }

  volumeLevel() {
    return this.volumeTarget ?? shared(VOLUME_KEY) ?? this.depStatus?.volume ?? 100;
  }

  changeVolume(step, cx) {
    const current = this.volumeLevel();
    const target = Math.min(100, Math.max(0, current + step));
    if (current === target) return;
    this.volumeTarget = target;
    this.volumeError = null;
    cx.notify();
    if (this.volumeBusy) return;
    this.volumeBusy = true;
    cx.spawn((cx) => this.flushVolume(cx));
  }

  async flushVolume(cx) {
    try {
      let sent;
      do {
        sent = this.volumeTarget;
        const res = await runPlayer(["volume", String(sent)], 35000);
        if (Number.isInteger(res?.volume)) setShared(VOLUME_KEY, res.volume);
        if (!res || res.status === "error") {
          this.volumeError = res?.error || "Could not change the volume.";
          break;
        }
        if (res.playing) setShared("pixel-hq.music", res);
      } while (this.volumeTarget !== sent);
    } finally {
      this.volumeBusy = false;
      this.volumeTarget = null;
      cx.notify();
    }
  }

  renderVolume() {
    const level = this.volumeLevel();
    const button = (label, step, atLimit, title) =>
      h_flex()
        .id(step < 0 ? "btn-volume-down" : "btn-volume-up")
        .relative()
        .w(24)
        .h(24)
        .items_center()
        .justify_center()
        .children(box("#45475a", "#313244", "#11111b"))
        .text_size(13)
        .font_bold()
        .text_color(atLimit ? "#6c7086" : "#cdd6f4")
        .tooltip(title)
        .when(!atLimit, (el) =>
          el.cursor_pointer().hover((s) => s.text_color("#ffffff"))
            .on_click((_e, cx) => this.changeVolume(step, cx))
        )
        .child(label);

    return h_flex()
      .flex_shrink_0()
      .gap(4)
      .items_center()
      .child(div().text_size(8.5).font_bold().text_color("#a6adc8").child("VOL"))
      .child(button("−", -VOLUME_STEP, level === 0, "Decrease volume"))
      .child(
        h_flex()
          .gap(2)
          .children(Array.from({ length: 10 }, (_, index) =>
            div().w(5).h(10).bg(level > index * VOLUME_STEP ? "#89b4fa" : "#313244")
          ))
      )
      .child(button("+", VOLUME_STEP, level === 100, "Increase volume"))
      .child(div().w(30).text_size(9.5).font_bold().text_color("#cdd6f4").child(`${level}%`));
  }

  async stop(cx) {
    if (this.actionBusy) return;
    this.actionBusy = true;
    try {
      const res = await runPlayer(["stop"], 4000);
      if (res) setShared("pixel-hq.music", res);
      this.error = null;
      if (cx) cx.notify();
    } finally {
      this.actionBusy = false;
    }
  }

  async next(cx) {
    if (this.actionBusy) return;
    this.actionBusy = true;
    try {
      const res = await runPlayer(["next"], 20000);
      if (res) setShared("pixel-hq.music", res);
      if (cx) cx.notify();
    } finally {
      this.actionBusy = false;
    }
  }

  async prev(cx) {
    if (this.actionBusy) return;
    this.actionBusy = true;
    try {
      const res = await runPlayer(["prev"], 20000);
      if (res) setShared("pixel-hq.music", res);
      if (cx) cx.notify();
    } finally {
      this.actionBusy = false;
    }
  }

  renderSetupGuide(t) {
    return renderSetupGuide(this, t);
  }
  renderSearchResults(t, music) {
    return renderSearchResults(this, t, music);
  }
  render() {
    const t = theme();
    if (this.showGuide) {
      return this.renderSetupGuide(t);
    }

    const setup = shared(SETUP_KEY);
    const installMsg = setup?.logPath ? setup.msg : this.installMsg || setup?.msg;
    const music = shared("pixel-hq.music") ?? { playing: false, status: "idle", title: "", url: "" };
    const isPlaying = Boolean(music.playing);
    const isBuffering = music.status === "buffering" || this.busy;
    const isPaused = music.status === "paused";
    const currentTitle = music.title || (isPlaying ? "Audio Stream" : "No stream playing");

    const nowSec = Math.floor(Date.now() / 1000);
    const pauseElapsed = Number(music.elapsed || 0);
    const liveElapsed = isPlaying && music.startTime
      ? pauseElapsed + Math.max(0, nowSec - music.startTime)
      : Number(music.currentElapsed || pauseElapsed);
    const dur = Number(music.duration || 0);
    const percent = dur > 0 ? Math.min(100, Math.max(0, Math.round((liveElapsed / dur) * 100))) : 0;

    const missingPlayer = Boolean(this.depStatus && !this.depStatus.has_player);
    const missingYtDlp = Boolean(this.depStatus && !this.depStatus.has_ytdlp);
    const rawError = this.error || this.searchError || music.error;
    const isStalePlayerError = Boolean(this.depStatus?.has_player && rawError && rawError.includes("Neither ffplay nor mpv"));
    const isStaleYtDlpError = this.depStatus?.has_ytdlp && needsYtDlp(rawError);
    const activeError = this.volumeError || ((isStalePlayerError || isStaleYtDlpError) ? null : rawError);
    const needsSetupGuide = missingPlayer || activeError === PLAYER_START_ERROR;
    const showYtDlpInstall = !this.depStatus?.has_ytdlp && (needsYtDlp(activeError) ||
      activeError?.startsWith("Could not install yt-dlp.") || activeError?.startsWith("yt-dlp installation timed out."));
    const isMusicHidden = isMusicBoxHidden();
    const inputVal = this.urlInput?.value?.()?.trim() || "";
    const isUrlInput = Boolean(normalizePlayableUrl(inputVal));
    const showSearchPanel = this.searching || this.searchResults !== null;
    const actionLabel = this.searching
      ? "SEARCHING..."
      : this.busy
      ? "STARTING..."
      : isUrlInput || !inputVal
      ? "PLAY"
      : "SEARCH";
    const actionDisabled = this.searching || this.busy;

    return v_flex()
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          closeOverlay(props()?.overlay);
          cx.stop_propagation();
          return;
        }
        const list = this.searchResults;
        if (Array.isArray(list) && list.length > 0) {
          if (e.key === "down" || e.key === "arrow_down") {
            this.selectedSearchIdx = (this.selectedSearchIdx + 1) % list.length;
            cx.stop_propagation();
            cx.notify();
            return;
          }
          if (e.key === "up" || e.key === "arrow_up") {
            this.selectedSearchIdx = this.selectedSearchIdx <= 0 ? list.length - 1 : this.selectedSearchIdx - 1;
            cx.stop_propagation();
            cx.notify();
            return;
          }
        }
      })
      .size_full()
      .min_h(0)
      .relative()
      .children(box("#45475a", "#181825", "#11111b"))
      .child(
        v_flex()
          .relative()
          .size_full()
          .min_h(0)
          .p(12)
          .gap(8)
          .font_family(MONO)
          .text_color(t.foreground)
          .child(
            h_flex()
              .w_full()
              .pb(6)
              .border_b(1)
              .border_color("#313244")
              .items_center()
              .justify_between()
              .child(
                h_flex()
                  .gap(8)
                  .items_center()
                  .child(svg("mods/company-status/boombox.svg").size(15))
                  .child(div().font_family(MONO).font_bold().text_size(12).text_color("#89b4fa").child("PIXEL MUSICBOX"))
                  .child(
                    div()
                      .px(5)
                      .py(1)
                      .bg("#313244")
                      .border_1()
                      .border_color("#45475a")
                      .text_size(9)
                      .font_family(MONO)
                      .text_color("#a6adc8")
                      .child("AUDIO ONLY")
                  )
                  .when(missingPlayer, (el) =>
                    el.child(
                      div()
                        .px(5)
                        .py(1)
                        .bg("#f38ba833")
                        .border_1()
                        .border_color("#f38ba866")
                        .text_size(9)
                        .font_family(MONO)
                        .text_color("#f38ba8")
                        .cursor_pointer()
                        .hover((s) => s.bg("#f38ba855"))
                        .on_click((_e, cx) => {
                          this.showGuide = true;
                          cx.notify();
                        })
                        .child("SETUP GUIDE")
                    )
                  )
              )
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(
                    div()
                      .id("btn-toggle-status-bar")
                      .cursor_pointer()
                      .px(6)
                      .py(2)
                      .border_1()
                      .border_color("#45475a")
                      .text_size(9.5)
                      .font_family(MONO)
                      .font_bold()
                      .bg(isMusicHidden ? "#45475a" : "#313244")
                      .text_color(isMusicHidden ? "#f9e2af" : t.dim)
                      .hover((s) => s.bg(t.hover).text_color(t.foreground))
                      .tooltip(isMusicHidden ? "Show on status bar" : "Hide MusicBox from status bar")
                      .on_click((_e, cx) => {
                        const nextVal = !isMusicBoxHidden();
                        try {
                          if (nextVal) {
                            localStorage.setItem("pixel-hq.musicbox.hidden", "true");
                          } else {
                            localStorage.removeItem("pixel-hq.musicbox.hidden");
                          }
                        } catch {}
                        setShared("pixel-hq.musicbox.hidden", nextVal);
                        cx.spawn(async () => {
                          await syncSettingsVisibility(nextVal);
                        });
                        cx.notify();
                      })
                      .child(isMusicHidden ? "STATUS: HIDDEN" : "STATUS: SHOWN")
                  )
                  .child(
                    h_flex()
                      .relative()
                      .h(22)
                      .px(8)
                      .pt(2)
                      .pb(4)
                      .items_center()
                      .cursor_pointer()
                      .children(box("#45475a", "#313244", "#11111b"))
                      .hover((s) => s.text_color("#ffffff"))
                      .on_click(() => closeOverlay(props()?.overlay))
                      .child(
                        div()
                          .text_size(9.5)
                          .font_family(MONO)
                          .font_bold()
                          .text_color("#a6adc8")
                          .child("ESC"),
                      ),
                  )
              )
          )
      .when(isMusicHidden, (el) =>
        el.child(
          h_flex()
            .w_full()
            .px(8)
            .py(3)
            .bg("#f9e2af15")
            .border_1()
            .border_color("#f9e2af33")
            .items_center()
            .gap(6)
            .child(div().text_size(10).child("💡"))
            .child(div().text_size(9.5).text_color("#f9e2af").child("MusicBox hidden from status bar. Reopen with Ctrl + Shift + M"))
        )
      )
      .child(
        v_flex()
          .gap(5)
          .w_full()
          .child(
            h_flex()
              .w_full()
              .gap(6)
              .items_center()
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .h(28)
                  .px(7)
                  .flex()
                  .items_center()
                  .bg("#11111b")
                  .border_1()
                  .border_color("#313244")
                  .child(Input.new(this.urlInput).font_family(MONO).text_size(11).size_full().text_color(t.foreground))
              )
              .child(
                h_flex()
                  .gap(2)
                  .items_center()
                  .flex_shrink_0()
                  .children(
                    ["youtube", "soundcloud"].map((src) => {
                      const active = this.searchSource === src;
                      const label = src === "youtube" ? "YT" : "SC";
                      const accent = src === "youtube" ? "#f38ba8" : "#fab387";
                      return h_flex()
                        .id(`btn-source-${src}`)
                        .h(28)
                        .px(7)
                        .items_center()
                        .justify_center()
                        .cursor_pointer()
                        .bg(active ? `${accent}22` : "#11111b")
                        .border_1()
                        .border_color(active ? accent : "#313244")
                        .text_size(9.5)
                        .font_family(MONO)
                        .font_bold()
                        .text_color(active ? accent : "#6c7086")
                        .hover((s) => s.text_color("#cdd6f4").border_color(accent))
                        .tooltip(src === "youtube" ? "YouTube" : "SoundCloud")
                        .on_click((_e, cx) => this.setSearchSource(src, cx))
                        .child(label);
                    })
                  )
              )
              .child(
                h_flex()
                  .id("btn-play-custom")
                  .relative()
                  .h(28)
                  .px(10)
                  .flex_shrink_0()
                  .items_center()
                  .cursor_pointer()
                  .children(box(actionDisabled ? "#45475a" : "#89b4fa", actionDisabled ? "#313244" : "#89b4fa", "#11111b"))
                  .hover((s) => s.opacity(0.88))
                  .on_click((_e, cx) => this.submitInput(cx))
                  .child(
                    h_flex()
                      .gap(5)
                      .items_center()
                      .child(svg(`mods/company-music/${this.searching || this.busy ? "hourglass" : isUrlInput || !inputVal ? "play" : "search"}.svg`).size(12).text_color(actionDisabled ? "#cdd6f4" : "#11111b"))
                      .child(
                        div()
                          .font_bold()
                          .font_family(MONO)
                          .text_size(10)
                          .text_color(actionDisabled ? "#cdd6f4" : "#11111b")
                          .child(actionLabel),
                      ),
                  ),
              )
          )
      )
      .when(Boolean(this.installSuccess), (el) =>
        el.child(
          h_flex()
            .w_full()
            .px(8)
            .py(5)
            .bg("#a6e3a122")
            .border_1()
            .border_color("#a6e3a155")
            .gap(6)
            .items_center()
            .child(div().text_size(10).child("✓"))
            .child(div().font_bold().text_size(10).text_color("#a6e3a1").child(this.installSuccess))
        )
      )
      .when(Boolean(activeError || this.installing), (el) =>
        el.child(
          v_flex()
            .w_full()
            .px(8)
            .py(6)
            .bg(this.installing ? "#f9e2af1a" : "#f38ba822")
            .border_1()
            .border_color(this.installing ? "#f9e2af44" : "#f38ba855")
            .gap(4)
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .child(svg(`mods/company-music/${this.installing ? "hourglass" : "warning"}.svg`).size(12).text_color(this.installing ? "#f9e2af" : "#f38ba8"))
                .child(div().font_bold().text_size(10.5).text_color(this.installing ? "#f9e2af" : "#f38ba8").child(this.installing ? "INSTALLING AUDIO EXTRACTOR..." : this.searchError && !this.error && !music.error ? "SEARCH NOTICE" : "AUDIO PLAYER ERROR"))
                .child(div().flex_1())
                .when(Boolean(showYtDlpInstall || this.installing), (headEl) =>
                  headEl.child(
                    div()
                      .when(this.installing, (b) =>
                        b
                          .px(6)
                          .py(1)
                          .bg("#313244")
                          .border_1()
                          .border_color("#45475a")
                          .text_size(9.5)
                          .font_bold()
                          .text_color("#f9e2af")
                          .child("INSTALLING...")
                      )
                      .when(!this.installing, (b) =>
                        b
                          .cursor_pointer()
                          .px(6)
                          .py(1)
                          .bg("#89b4fa22")
                          .border_1()
                          .border_color("#89b4fa55")
                          .text_size(9.5)
                          .font_bold()
                          .text_color("#89b4fa")
                          .hover((s) => s.bg("#89b4fa44"))
                          .on_click((_e, cx) => cx.spawn((cx) => this.installYtDlpOnly(cx)))
                          .child("INSTALL YT-DLP")
                      )
                  )
                )
                .when(needsSetupGuide && !this.installing, (headEl) =>
                  headEl.child(
                    div()
                      .cursor_pointer()
                      .px(6)
                      .py(1)
                      .bg("#f38ba833")
                      .border_1()
                      .border_color("#f38ba866")
                      .text_size(9.5)
                      .font_bold()
                      .text_color("#f38ba8")
                      .hover((s) => s.bg("#f38ba855"))
                      .on_click((_e, cx) => {
                        this.showGuide = true;
                        cx.notify();
                      })
                      .child("SETUP GUIDE →")
                  )
                )
            )
            .when(this.installing, (bodyEl) =>
              bodyEl.child(
                v_flex()
                  .w_full()
                  .gap(3)
                  .child(div().text_size(10).text_color("#f9e2af").child(installMsg || "Installing yt-dlp..."))
                  .when(Boolean(setup?.logPath), (row) => row.child(this.renderInstallProgress(setup)))
              )
            )
            .when(!this.installing, (bodyEl) =>
              bodyEl.child(div().text_size(10).text_color("#eba0ac").child(activeError || ""))
            )
        )
      )
      .child(
        v_flex()
          .w_full()
          .p(8)
          .bg("#0a0e14")
          .border_1()
          .border_color("#24273a")
          .gap(6)
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(
                    h_flex().gap(6).items_center()
                      .child(svg("mods/company-music/dot.svg").size(11).text_color("#585b70"))
                      .child(div().w(64).h(2).bg("#585b70"))
                      .child(svg("mods/company-music/dot.svg").size(11).text_color("#585b70"))
                  )
              )
              .child(
                div()
                  .px(6)
                  .py(1)
                  .border_1()
                  .border_color(
                    isPlaying
                      ? "#a6e3a1"
                      : isBuffering
                      ? "#f9e2af"
                      : isPaused
                      ? "#cba6f7"
                      : "#313244"
                  )
                  .text_size(8.5)
                  .font_family(MONO)
                  .font_bold()
                  .bg(
                    isPlaying
                      ? "#a6e3a122"
                      : isBuffering
                      ? "#f9e2af22"
                      : isPaused
                      ? "#cba6f722"
                      : "#181825"
                  )
                  .text_color(
                    isPlaying
                      ? "#a6e3a1"
                      : isBuffering
                      ? "#f9e2af"
                      : isPaused
                      ? "#cba6f7"
                      : "#6c7086"
                  )
                  .child(
                    h_flex().gap(4).items_center()
                      .child(svg(`mods/company-music/${isPlaying ? "dot" : isBuffering ? "hourglass" : isPaused ? "pause" : "stop"}.svg`).size(10))
                      .child(isPlaying ? "PLAYING [STEREO]" : isBuffering ? "BUFFERING..." : isPaused ? "PAUSED" : "STANDBY")
                  )
              )
          )
          .child(
            v_flex()
              .w_full()
              .gap(1)
              .child(div().text_size(8.5).font_bold().font_family(MONO).text_color(isPlaying ? "#a6e3a1" : t.dim).child("AUDIO OUTPUT // DECK A"))
              .child(div().font_bold().font_family(MONO).text_size(11.5).text_color(isPlaying ? "#a6e3a1" : "#cdd6f4").truncate().child(currentTitle))
          )
          .child(
            v_flex()
              .w_full()
              .gap(4)
              .child(
                div()
                  .w_full()
                  .h(6)
                  .bg("#11111b")
                  .border_1()
                  .border_color("#313244")
                  .overflow_hidden()
                  .child(
                    div()
                      .h_full()
                      .bg(isPlaying ? "#a6e3a1" : "#585b70")
                      .w(`${Math.max(2, percent)}%`)
                  )
              )
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .justify_between()
                  .child(
                    h_flex()
                      .gap(6)
                      .items_center()
                      .child(
                        div()
                          .text_size(9)
                          .font_family(MONO)
                          .font_bold()
                          .text_color(isPlaying ? "#a6e3a1" : t.dim)
                          .child(
                            dur > 0
                              ? `TAPE TIME: ${formatTime(liveElapsed)} / ${formatTime(dur)}`
                              : `LIVE STREAM: ${formatTime(liveElapsed)}`
                          )
                      )
                  )
                  .child(
                    h_flex()
                      .gap(2)
                      .items_center()
                      .children(
                        [3, 5, 8, 12, 10, 6, 9, 11, 7, 4].map((h, idx) =>
                          div()
                            .w(2)
                            .h(isPlaying ? h : 2)
                            .bg(isPlaying ? (idx > 7 ? "#f38ba8" : idx > 5 ? "#f9e2af" : "#a6e3a1") : "#313244")
                        )
                      )
                  )
              )
          )
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .pt(2)
              .when(isPlaying || isPaused, (el) =>
                el.child(
                  h_flex()
                    .relative()
                    .h(24)
                    .px(8)
                    .items_center()
                    .cursor_pointer()
                    .children(box("#45475a", "#313244", "#11111b"))
                    .hover((s) => s.text_color("#ffffff"))
                    .tooltip("Previous track / station")
                    .on_click((_e, cx) => this.prev(cx))
                    .child(
                      h_flex().gap(4).items_center()
                        .child(svg("mods/company-music/prev.svg").size(11).text_color("#cdd6f4"))
                        .child(div().text_size(9.5).font_family(MONO).font_bold().text_color("#cdd6f4").child("PREV")),
                    ),
                ),
              )
              .when(isPlaying, (el) =>
                el.child(
                  h_flex()
                    .relative()
                    .h(24)
                    .px(9)
                    .items_center()
                    .cursor_pointer()
                    .children(box("#45475a", "#313244", "#11111b"))
                    .hover((s) => s.text_color("#ffffff"))
                    .on_click((_e, cx) => this.pause(cx))
                    .child(
                      h_flex().gap(4).items_center()
                        .child(svg("mods/company-music/pause.svg").size(11).text_color("#cdd6f4"))
                        .child(div().text_size(9.5).font_family(MONO).font_bold().text_color("#cdd6f4").child("PAUSE")),
                    ),
                ),
              )
              .when(isPaused, (el) =>
                el.child(
                  h_flex()
                    .relative()
                    .h(24)
                    .px(9)
                    .items_center()
                    .cursor_pointer()
                    .children(box("#a6e3a1", "#a6e3a122", "#11111b"))
                    .hover((s) => s.text_color("#ffffff"))
                    .on_click((_e, cx) => this.resume(cx))
                    .child(
                      h_flex().gap(4).items_center()
                        .child(svg("mods/company-music/play.svg").size(11).text_color("#a6e3a1"))
                        .child(div().text_size(9.5).font_family(MONO).font_bold().text_color("#a6e3a1").child("RESUME")),
                    ),
                ),
              )
              .when(isPlaying || isPaused || isBuffering, (el) =>
                el.child(
                  h_flex()
                    .relative()
                    .h(24)
                    .px(9)
                    .items_center()
                    .cursor_pointer()
                    .children(box("#f38ba8", "#f38ba822", "#11111b"))
                    .hover((s) => s.text_color("#ffffff"))
                    .on_click((_e, cx) => this.stop(cx))
                    .child(
                      h_flex().gap(4).items_center()
                        .child(svg("mods/company-music/stop.svg").size(11).text_color("#11111b"))
                        .child(div().text_size(9.5).font_family(MONO).font_bold().text_color("#f38ba8").child("STOP")),
                    ),
                ),
              )
              .when(isPlaying || isPaused, (el) =>
                el.child(
                  h_flex()
                    .relative()
                    .h(24)
                    .px(8)
                    .items_center()
                    .cursor_pointer()
                    .children(box("#45475a", "#313244", "#11111b"))
                    .hover((s) => s.text_color("#ffffff"))
                    .tooltip("Next track / station")
                    .on_click((_e, cx) => this.next(cx))
                    .child(
                      h_flex().gap(4).items_center()
                        .child(svg("mods/company-music/next.svg").size(11).text_color("#cdd6f4"))
                        .child(div().text_size(9.5).font_family(MONO).font_bold().text_color("#cdd6f4").child("NEXT")),
                    ),
                ),
              )
              .child(div().flex_1())
              .child(this.renderVolume())
          )
      )
      .when(showSearchPanel, (el) => el.child(this.renderSearchResults(t, music)))
      .when(!showSearchPanel && Boolean(this.history && this.history.length > 0), (el) =>
        el.child(
          v_flex()
            .gap(4)
            .w_full()
            .child(
              h_flex()
                .w_full()
                .items_center()
                .justify_between()
                .child(
                  div()
                    .font_family(MONO)
                    .text_size(9.5)
                    .font_bold()
                    .text_color(t.dim)
                    .child(`RECENTLY PLAYED (${this.history.length})`)
                )
                .child(
                  div()
                    .cursor_pointer()
                    .px(5)
                    .py(1)
                    .bg("#313244")
                    .border_1()
                    .border_color("#45475a")
                    .text_size(9)
                    .font_family(MONO)
                    .font_bold()
                    .text_color("#a6adc8")
                    .hover((s) => s.bg(t.hover))
                    .on_click((_e, cx) => this.clearHistory(cx))
                    .child("× CLEAR")
                )
            )
            .child(
              v_flex()
                .w_full()
                .gap(3)
                .max_h(120)
                .overflow_y_scrollbar()
                .children(
                  this.history.map((h) => {
                    const active = music.url === h.url;
                    const isMedia = h.url.includes("youtube.com") || h.url.includes("youtu.be") || h.url.includes("soundcloud.com");
                    const icon = isMedia ? "🎬" : "📻";
                    const badgeText = h.url.includes("soundcloud") ? "SOUNDCLOUD" : isMedia ? "YOUTUBE" : "DIRECT";
                    const badgeColor = isMedia ? "#f38ba8" : "#89b4fa";

                    return h_flex()
                      .id(h.url)
                      .w_full()
                      .h(32)
                      .px(8)
                      .gap(7)
                      .items_center()
                      .justify_between()
                      .bg(active ? "#313244" : "#11111b")
                      .border_1()
                      .border_color(active ? "#89b4fa" : "#313244")
                      .cursor_pointer()
                      .hover((s) => s.border_color("#89b4fa"))
                      .on_click((_e, cx) => {
                        this.urlInput.set_value(h.url);
                        this.play(h.url, isMedia ? null : h.title, cx);
                      })
                      .child(
                        h_flex()
                          .gap(6)
                          .items_center()
                          .min_w(0)
                          .flex_1()
                          .child(
                            div()
                              .px(4)
                              .py(0.5)
                              .bg(`${badgeColor}22`)
                              .border_1()
                              .border_color(`${badgeColor}55`)
                              .text_size(8)
                              .font_family(MONO)
                              .font_bold()
                              .text_color(badgeColor)
                              .child(`${icon} ${badgeText}`)
                          )
                          .child(
                            v_flex()
                              .gap(1)
                              .min_w(0)
                              .flex_1()
                              .child(
                                div()
                                  .font_bold()
                                  .text_size(10.5)
                                  .text_color(active ? "#89b4fa" : t.foreground)
                                  .truncate()
                                  .child(h.title || h.url)
                              )
                              .child(
                                div()
                                  .text_size(8.5)
                                  .font_family(MONO)
                                  .text_color(t.dim)
                                  .truncate()
                                  .child(h.url)
                              )
                          )
                      )
                      .child(
                        div()
                          .px(5)
                          .py(1)
                          .bg(active && isPlaying ? "#a6e3a122" : "#181825")
                          .border_1()
                          .border_color(active && isPlaying ? "#a6e3a1" : "#313244")
                          .text_size(8.5)
                          .font_family(MONO)
                          .font_bold()
                          .text_color(active && isPlaying ? "#a6e3a1" : "#cdd6f4")
                          .child(h_flex().gap(3).items_center().child(svg(`mods/company-music/${active && isPlaying ? "dot" : "play"}.svg`).size(9)).child(div().child(active && isPlaying ? "PLAYING" : "PLAY")))
                      );
                  })
                )
            )
        )
      )
      .when(!showSearchPanel, (el) =>
        el.child(
          v_flex()
            .gap(5)
            .w_full()
            .child(
              h_flex()
                .w_full()
                .items_center()
                .justify_between()
                .child(
                  div()
                    .font_family(MONO)
                    .text_size(9.5)
                    .font_bold()
                    .text_color("#89b4fa")
                    .child("SYNTHESIZER SOUND BANKS // DIRECT STREAM")
                )
            )
            .children(
              PRESETS.map((p, idx) => {
                const active = music.url === p.url;
                return h_flex()
                  .id(p.id)
                  .w_full()
                  .h(32)
                  .px(8)
                  .gap(8)
                  .items_center()
                  .justify_between()
                  .bg(active ? "#313244" : "#11111b")
                  .border_1()
                  .border_color(active ? "#89b4fa" : "#313244")
                  .cursor_pointer()
                  .hover((s) => s.border_color(active ? "#89b4fa" : "#585b70"))
                  .on_click((_e, cx) => this.play(p.url, p.title, cx))
                  .child(
                    h_flex()
                      .gap(8)
                      .items_center()
                      .min_w(0)
                      .child(
                        div()
                          .px(4)
                          .py(1)
                          .bg(active ? "#89b4fa33" : "#181825")
                          .border_1()
                          .border_color(active ? "#89b4fa" : "#45475a")
                          .font_family(MONO)
                          .font_bold()
                          .text_size(8.5)
                          .text_color(active ? "#89b4fa" : "#a6adc8")
                          .child(`0${idx + 1}`)
                      )
                      .when(active, (el) => el.child(svg("mods/company-music/play.svg").size(10).text_color("#89b4fa")))
                      .child(div().font_bold().font_family(MONO).text_size(10.5).text_color(active ? "#89b4fa" : t.foreground).truncate().child(p.title))
                      .child(div().text_size(9).font_family(MONO).text_color(t.dim).child(`· ${p.desc}`))
                  )
                  .child(
                    div()
                      .px(6)
                      .py(1.5)
                      .bg(active ? "#89b4fa22" : "#181825")
                      .border_1()
                      .border_color(active ? "#89b4fa" : "#313244")
                      .text_size(8.5)
                      .font_family(MONO)
                      .font_bold()
                      .text_color(active ? "#89b4fa" : "#6c7086")
                      .child(h_flex().gap(3).items_center().when(active && isPlaying, (el) => el.child(svg("mods/company-music/dot.svg").size(9))).child(div().child(active && isPlaying ? "ON AIR" : p.tag)))
                  );
              })
            )
        )
      )
  );
  }
}
