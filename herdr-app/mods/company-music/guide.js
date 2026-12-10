import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared, closeOverlay, props } from "herdr";
import { SETUP_KEY, missingPackages, wingetCommand } from "./deps.js";
import { MONO, box } from "./ui.js";

export function renderSetupGuide(self, t) {
    const isWindows = self.guideTab === "windows";
    const isMac = self.guideTab === "macos";
    const isLinux = self.guideTab === "linux";

    const detectedPlatform = self.platform();
    const isCurrentOsTab = self.guideTab === detectedPlatform;

    const pmLabel = isWindows ? (self.depStatus?.has_winget === false ? "direct download" : "winget") : isMac ? "brew" : "package manager";

    const setup = shared(SETUP_KEY);
    const isInstalling = Boolean(setup?.installing);
    const isChecking = self.setupChecking && !isInstalling;
    const setupBusy = isChecking || isInstalling;
    const showAutoInstall = setupBusy || !self.depStatus?.check_error || self.depStatus?.player_file_missing || missingPackages(self.depStatus).length > 0;
    const installMsg = setup?.logPath ? setup.msg : self.installMsg || setup?.msg;

    const copyBtn = (cmd, label) => {
      const isCopied = self.copiedCmd === cmd;
      return h_flex()
        .relative()
        .h(22)
        .px(8)
        .items_center()
        .children(box(isCopied ? "#a6e3a1" : "#45475a", isCopied ? "#a6e3a122" : "#313244", "#11111b"))
        .cursor_pointer()
        .hover((s) => s.text_color("#ffffff"))
        .on_click((_e, cx) => {
          cx.write_to_clipboard(cmd);
          self.copiedCmd = cmd;
          cx.notify();
          cx.timer.after(2000, () => {
            if (self.copiedCmd === cmd) {
              self.copiedCmd = null;
              cx.notify();
            }
          });
        })
        .child(
          div()
            .font_family(MONO)
            .font_bold()
            .text_size(9)
            .text_color(isCopied ? "#a6e3a1" : "#cdd6f4")
            .child(isCopied ? "COPIED" : label || "COPY"),
        );
    };

    const cmdBox = (cmd) =>
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .p(6)
        .bg("#181825")
        .border_1()
        .border_color("#45475a")
        .child(div().font_family(MONO).text_size(11).text_color("#a6e3a1").child(cmd))
        .child(copyBtn(cmd));

    return v_flex()
      .track_focus(self.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          closeOverlay(props()?.overlay);
          cx.stop_propagation();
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
          .p(12)
          .gap(10)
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
                  .child(
                    v_flex()
                      .gap(1)
                      .child(div().font_family(MONO).font_bold().text_size(12).text_color("#cdd6f4").child("AUDIO ENGINE SETUP"))
                      .child(div().text_size(9.5).text_color(t.dim).child("Requires Python and either FFplay or MPV"))
                  )
              )
              .child(
                h_flex()
                  .relative()
                  .h(22)
                  .px(8)
                  .items_center()
                  .cursor_pointer()
                  .children(box("#45475a", "#313244", "#11111b"))
                  .hover((s) => s.text_color("#ffffff"))
                  .on_click(() => closeOverlay(props()?.overlay))
                  .child(
                    div()
                      .text_size(9.5)
                      .font_bold()
                      .font_family(MONO)
                      .text_color("#a6adc8")
                      .child("ESC"),
                  ),
              ),
          )
      .child(
        h_flex()
          .w_full()
          .p(3)
          .bg("#11111b")
          .border_1()
          .border_color("#313244")
          .gap(4)
          .child(
            h_flex()
              .flex_1()
              .h(28)
              .items_center()
              .justify_center()
              .when(isMac, (el) => el.bg("#313244").border_1().border_color("#cba6f7"))
              .cursor_pointer()
              .text_size(11)
              .font_semibold()
              .text_color(isMac ? "#cba6f7" : t.dim)
              .on_click((_e, cx) => {
                self.guideTab = "macos";
                cx.notify();
              })
              .child("macOS (brew)")
          )
          .child(
            h_flex()
              .flex_1()
              .h(28)
              .items_center()
              .justify_center()
              .when(isWindows, (el) => el.bg("#313244").border_1().border_color("#89b4fa"))
              .cursor_pointer()
              .text_size(11)
              .font_semibold()
              .text_color(isWindows ? "#89b4fa" : t.dim)
              .on_click((_e, cx) => {
                self.guideTab = "windows";
                cx.notify();
              })
              .child("Windows (winget)")
          )
          .child(
            h_flex()
              .flex_1()
              .h(28)
              .items_center()
              .justify_center()
              .when(isLinux, (el) => el.bg("#313244").border_1().border_color("#a6e3a1"))
              .cursor_pointer()
              .text_size(11)
              .font_semibold()
              .text_color(isLinux ? "#a6e3a1" : t.dim)
              .on_click((_e, cx) => {
                self.guideTab = "linux";
                cx.notify();
              })
              .child("Linux")
          )
      )
      .child(
        v_flex()
          .w_full()
          .flex_1()
          .p(12)
          .bg("#11111b")
          .border_1()
          .border_color("#313244")
          .gap(10)
          .when(isWindows, (el) =>
            el
              .child(
                v_flex()
                  .gap(4)
                  .child(div().font_bold().text_size(11.5).text_color("#89b4fa").child("1. Required: Audio Engine (Direct Streams & Radio)"))
                  .child(div().text_size(10.5).text_color(t.muted).child(self.depStatus?.has_winget === false ? "WinGet was not found on this PC. Click Auto-Install above to download Python and FFmpeg directly instead:" : "Install Python and FFmpeg (includes ffplay) with WinGet:"))
                  .child(cmdBox(wingetCommand("python")))
                  .child(cmdBox(wingetCommand("ffmpeg")))
                  .child(div().text_size(9.5).text_color(t.dim).child("Or with Chocolatey: choco install ffmpeg · Or Scoop: scoop install ffmpeg"))
              )
              .child(
                v_flex()
                  .gap(4)
                  .child(div().font_bold().text_size(11.5).text_color("#cba6f7").child("2. Optional: Extractor (YouTube & SoundCloud)"))
                  .child(div().text_size(10.5).text_color(t.muted).child("yt-dlp is required only for extracting YouTube and SoundCloud streams:"))
                  .child(cmdBox(wingetCommand("yt-dlp")))
              )
          )
          .when(isMac, (el) =>
            el
              .child(
                v_flex()
                  .gap(4)
                  .child(div().font_bold().text_size(11.5).text_color("#cba6f7").child("1. Required: Audio Engine (Direct Streams & Radio)"))
                  .child(div().text_size(10.5).text_color(t.muted).child("Install Python and FFmpeg with Homebrew:"))
                  .child(cmdBox("brew install python ffmpeg"))
              )
              .child(
                v_flex()
                  .gap(4)
                  .child(div().font_bold().text_size(11.5).text_color("#89b4fa").child("2. Optional: Extractor (YouTube & SoundCloud)"))
                  .child(div().text_size(10.5).text_color(t.muted).child("Install yt-dlp via Homebrew:"))
                  .child(cmdBox("brew install yt-dlp"))
              )
          )
          .when(isLinux, (el) =>
            el
              .child(
                v_flex()
                  .gap(4)
                  .child(div().font_bold().text_size(11.5).text_color("#a6e3a1").child("1. Required: Audio Engine (Direct Streams & Radio)"))
                  .child(cmdBox("sudo apt install python3 ffmpeg"))
                  .child(cmdBox("sudo dnf install python3 mpv"))
                  .child(cmdBox("sudo pacman -S python ffmpeg"))
              )
              .child(
                v_flex()
                  .gap(4)
                  .child(div().font_bold().text_size(11.5).text_color("#89b4fa").child("2. Optional: Extractor (YouTube & SoundCloud)"))
                  .child(div().text_size(10.5).text_color(t.muted).child("Install yt-dlp with your distribution's package manager."))
              )
          )
      )
      .child(
        v_flex()
          .w_full()
          .gap(8)
          .when(Boolean(installMsg), (el) =>
            el.child(
              v_flex()
                .w_full()
                .px(10)
                .py(6)
                .bg("#f9e2af22")
                .border_1()
                .border_color("#f9e2af44")
                .gap(6)
                .child(div().w_full().whitespace_normal().text_size(10.5).font_medium().text_color("#f9e2af").child(installMsg))
                .when(Boolean(setup?.logPath), (row) => row.child(self.renderInstallProgress(setup)))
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
                  .when(showAutoInstall, (row) => row.child(
                    div()
                      .id("music-setup-auto-install")
                      .h(28)
                      .px(10)
                      .when(isCurrentOsTab && !setupBusy, (el) =>
                        el
                          .bg("#89b4fa")
                          .text_color("#11111b")
                          .cursor_pointer()
                          .hover((s) => s.opacity(0.88))
                          .on_click((_e, cx) => self.runSetupCheck(true, cx))
                      )
                      .when(!isCurrentOsTab || setupBusy, (el) =>
                        el
                          .bg("#313244")
                          .border_1()
                          .border_color("#45475a")
                          .text_color(t.dim)
                          .when(!isCurrentOsTab, (button) => button.tooltip(`Switch to the ${detectedPlatform} tab to auto-install`))
                      )
                      .flex()
                      .items_center()
                      .gap(6)
                      .font_bold()
                      .text_size(11)
                      .child(svg(`mods/company-music/${isInstalling || isChecking ? "hourglass" : "bolt"}.svg`).size(12))
                      .child(isInstalling ? `Installing (${pmLabel})...` : isChecking ? "Working…" : `Auto-Install (${pmLabel})`)
                  ))
                  .child(
                    div()
                      .id("music-setup-open-terminal")
                      .h(28)
                      .px(9)
                      .when(isCurrentOsTab && !setupBusy, (el) =>
                        el
                          .bg("#313244")
                          .border_1()
                          .border_color("#45475a")
                          .text_color("#cdd6f4")
                          .cursor_pointer()
                          .hover((s) => s.bg("#45475a"))
                          .on_click((_e, cx) => self.openTerminal(self.guideTab, cx))
                      )
                      .when(!isCurrentOsTab || setupBusy, (el) =>
                        el
                          .bg("#24273a")
                          .border_1()
                          .border_color("#313244")
                          .text_color(t.dim)
                      )
                      .flex()
                      .items_center()
                      .text_size(11)
                      .font_semibold()
                      .child(isWindows ? "🖥️ Open PowerShell" : "🖥️ Open Terminal")
                  )
                  .child(
                    div()
                      .id("music-setup-recheck")
                      .h(28)
                      .px(9)
                      .bg("#313244")
                      .border_1()
                      .border_color("#45475a")
                      .flex()
                      .items_center()
                      .text_size(11)
                      .font_semibold()
                      .text_color(setupBusy ? t.dim : "#cdd6f4")
                      .when(!setupBusy, (el) =>
                        el.cursor_pointer()
                          .hover((s) => s.bg("#45475a"))
                          .on_click((_e, cx) => self.runSetupCheck(false, cx)))
                      .child("🔄 Re-check")
                  )
              )
              .child(
                div()
                  .px(6)
                  .py(4)
                  .border_1()
                  .border_color("#313244")
                  .text_size(10.5)
                  .font_family(MONO)
                  .text_color(t.dim)
                  .when(!isChecking, (el) => el.cursor_pointer()
                    .hover((s) => s.text_color(t.foreground))
                    .on_click((_e, cx) => {
                      self.showGuide = false;
                      cx.notify();
                    }))
                  .child(self.depStatus?.has_player ? "Continue →" : "Skip →")
              )
          )
      )
  );
}
