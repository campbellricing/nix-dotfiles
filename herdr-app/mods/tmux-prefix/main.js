// Tmux-style Ctrl+S prefix. keys.json can only bind single chords, so this
// mod owns the second keystroke: ctrl-s opens it (keys.json), it grabs focus,
// reads the next key itself, runs the matching command, then closes.
//
// Normal mode: h/j/k/l/arrows pane.go, " / % split down/right, c/n/p/1-9 tabs,
//              & close tab, , rename tab, $ rename space, ( / ) prev/next space,
//              x close pane, z zoom, ] paste, ? help, : palette, w/b sidebar,
//              e files panel, d changes panel, s floor switcher,
//              ctrl-h/j/k/l(+arrows) resize (repeatable ~500ms),
//              ctrl-s again sends a literal Ctrl+S (tmux's own send-prefix).
// Anything unmapped just closes, matching tmux swallowing an unbound key
// after the prefix. (Copy-mode was tried and dropped: cursor/yank didn't
// work reliably, not worth iterating on blind.)

import { View } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, props, closeOverlay, focused, spaces, layout, theme } from "herdr";

const RESIZE_REPEAT_MS = 500;
const RESIZE_PX = 5; // matches the user's tmux `resize-pane -L/-D/-U/-R 5`
const RESIZE_DIRS = { h: "left", j: "down", k: "up", l: "right", left: "left", down: "down", up: "up", right: "right" };
const NAV_DIRS = RESIZE_DIRS;

export default class TmuxPrefix extends View {
  init(_props, cx) {
    const f = focused();
    this.pane = f?.pane ?? null;
    this.terminal = f?.terminal ?? null;
    this.mode = "normal"; // "normal" | "resize"
    this.label = "PREFIX";
    this.repeatTimer = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  // Just closes: for actions that move focus themselves (pane.go, splits,
  // tab.new/next/prev/select, tab.close, pane.close, space.next/prev, ...) —
  // restoring focus to the stale pre-action pane/terminal here would undo
  // what the action just did (and error on a pane/terminal that
  // tab.close/pane.close just removed).
  closeQuiet() {
    if (this.repeatTimer) this.repeatTimer.cancel();
    closeOverlay(props().overlay);
  }

  // For genuine no-ops (unmapped key, cancel, resize-mode exit): nothing
  // happened, so hand keyboard focus back to the pane/terminal we captured
  // on open.
  closeRestoring() {
    this.closeQuiet();
    this.refocusTerminal();
  }

  refocusTerminal() {
    if (this.terminal) run("pane.focus", { terminal: this.terminal });
    else if (this.pane) run("pane.focus", { pane: this.pane });
  }

  act(name, args) {
    run(name, args);
    this.closeQuiet();
  }

  newTabAtEnd(cx) {
    const space = spaces().find((space) => space.id === focused()?.space);
    if (!space) return this.act("tab.new");
    const existing = new Set(space.tabs.map((tab) => tab.id));
    // Background creation appends natively. Commands apply after this
    // callback, so wait for the new tab before selecting it.
    this.mode = "creating";
    run("tab.new", { space: space.id, focus: false });
    let attempts = 0;
    const selectNew = () => {
      const updated = spaces().find((candidate) => candidate.id === space.id);
      const tab = updated?.tabs.find((candidate) => !existing.has(candidate.id));
      if (tab) {
        run("tab.select", { id: tab.id });
        this.closeQuiet();
      } else if (++attempts < 200 && updated) {
        this.repeatTimer = cx.timer.after(25, selectNew);
      } else {
        this.closeRestoring();
      }
    };
    this.repeatTimer = cx.timer.after(25, selectNew);
  }

  // Finds a node by id in the layout tree `layout()` returns (same shape as
  // layouts/*.json: { id, hidden?, active?, children? }).
  findNode(node, id) {
    if (!node || typeof node !== "object") return null;
    if (node.id === id) return node;
    for (const child of node.children ?? []) {
      const found = this.findNode(child, id);
      if (found) return found;
    }
    return null;
  }

  // Files/Changes share one "panel" node as tabs of the "panel-body" stack
  // (confirmed in the active "pixel-hq" layout, fields per AGENTS.md: a
  // stack's active child, and a node's shown/hidden, are both persisted
  // "click" state layout() reflects back). VS-Code-activity-bar behavior:
  // closed -> open on this tab; open on this tab -> close; open on the
  // other tab -> just switch, stay open. A blind layout.toggle would close
  // the panel even when we only meant to switch tabs.
  actPanel(child) {
    const tree = layout();
    const panelOpen = !this.findNode(tree, "panel")?.hidden;
    const activeChild = this.findNode(tree, "panel-body")?.active;
    if (panelOpen && activeChild === child) {
      run("layout.hide", { id: "panel" });
    } else {
      run("layout.select", { stack: "panel-body", child });
      if (!panelOpen) run("layout.show", { id: "panel" });
    }
    this.closeQuiet();
  }

  // Clipboard-adjacent terminal ops (paste, send_key) seem to need the
  // target terminal to hold real keyboard focus at call time, unlike
  // structural pane/tab actions — so refocus first, then run the command.
  actOnTerminal(name, args) {
    this.closeRestoring();
    run(name, args);
  }

  sendPrefix() {
    this.actOnTerminal("terminal.send_key", { keys: "ctrl-s", terminal: this.terminal });
  }

  enterResize(direction, cx) {
    this.mode = "resize";
    this.label = "RESIZE";
    run("pane.resize", { direction, px: RESIZE_PX });
    this.armRepeat(cx);
    cx.notify();
  }

  armRepeat(cx) {
    if (this.repeatTimer) this.repeatTimer.cancel();
    this.repeatTimer = cx.timer.after(RESIZE_REPEAT_MS, () => this.closeRestoring());
  }

  handleNormal(e, cx) {
    if (e.key === "escape") return this.closeRestoring();
    if (e.modifiers.control) {
      if (e.key === "s") return this.sendPrefix();
      if (RESIZE_DIRS[e.key]) return this.enterResize(RESIZE_DIRS[e.key], cx);
      return this.closeRestoring();
    }
    const k = e.key_char ?? e.key;
    if (NAV_DIRS[k]) return this.act("pane.go", { direction: NAV_DIRS[k] });
    if (k === '"') return this.act("pane.split", { direction: "down" });
    if (k === "%") return this.act("pane.split", { direction: "right" });
    if (k === "c") return this.newTabAtEnd(cx);
    if (k === "n") return this.act("tab.next");
    if (k === "p") return this.act("tab.prev");
    if (/^[1-9]$/.test(k)) return this.act("tab.select", { index: Number(k) });
    if (k === "&") return this.act("tab.close");
    if (k === ",") return this.act("tab.rename");
    if (k === "$") return this.act("space.rename");
    if (k === "(") return this.act("space.prev");
    if (k === ")") return this.act("space.next");
    if (k === "x") return this.act("pane.close");
    if (k === "z") return this.act("pane.zoom");
    if (k === "]") return this.actOnTerminal("terminal.paste", { terminal: this.terminal });
    if (k === "?") return this.act("app.help");
    if (k === ":") return this.act("app.palette");
    if (k === "w" || k === "b") return this.act("layout.toggle", { id: "sidebar" });
    if (k === "e") return this.actPanel("files");
    if (k === "d") return this.actPanel("changes");
    if (k === "s") return this.act("mod.open", { name: "company-switcher" });
    return this.closeRestoring(); // unmapped: swallow, like tmux
  }

  handleResize(e, cx) {
    if (e.modifiers.control && RESIZE_DIRS[e.key]) {
      run("pane.resize", { direction: RESIZE_DIRS[e.key], px: RESIZE_PX });
      this.armRepeat(cx);
      cx.notify();
    } else {
      this.closeRestoring();
    }
  }

  render() {
    const t = theme();
    return h_flex()
      .id("tmux-prefix")
      .track_focus(this.handle)
      .size_full()
      .items_center()
      .justify_center()
      .rounded(6)
      .bg(t.popover)
      .border_1()
      .border_color(t.accent)
      .text_size(11)
      .font_semibold()
      .text_color(t.accent)
      .on_key_down((e, cx) => {
        cx.stop_propagation();
        if (this.mode === "creating") return;
        if (this.mode === "resize") this.handleResize(e, cx);
        else this.handleNormal(e, cx);
      })
      .child(this.label);
  }
}
