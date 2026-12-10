import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { MONO, formatTime } from "./ui.js";

export const SEARCH_SOURCE_KEY = "pixel-hq.music-search.source";
export const SEARCH_STATE_KEY = "pixel-hq.music-search";
export const SEARCH_LIMIT = 8;

export function normalizePlayableUrl(raw) {
  const text = (raw || "").trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (!/\s/.test(text) && /^(?:www\.)?(?:youtube\.com\/|youtu\.be\/|music\.youtube\.com\/|soundcloud\.com\/)/i.test(text)) {
    return `https://${text}`;
  }
  return null;
}

export const PRESETS = [
  { id: "somafm-chill", title: "SomaFM Groove Salad", desc: "Ambient & Downtempo", url: "https://ice2.somafm.com/groovesalad-128-mp3", tag: "Direct MP3" },
  { id: "nightwave", title: "Nightwave Plaza", desc: "Vaporwave & City Pop", url: "https://radio.plaza.one/mp3", tag: "Direct MP3" },
  { id: "defcon", title: "SomaFM DEF CON", desc: "Hacker Chiptune & Beats", url: "https://ice1.somafm.com/defcon-128-mp3", tag: "Direct MP3" },
  { id: "dronezone", title: "SomaFM Drone Zone", desc: "Ambient Space & Focus", url: "https://ice6.somafm.com/dronezone-128-mp3", tag: "Direct MP3" },
];

export function renderSearchResults(self, t, music) {
    const isPlaying = Boolean(music.playing);
    const results = Array.isArray(self.searchResults) ? self.searchResults : [];
    const sourceLabel = self.searchSource === "soundcloud" ? "SOUNDCLOUD" : "YOUTUBE";
    const headerText = self.searching
      ? `SEARCHING ${sourceLabel}...`
      : `SEARCH RESULTS (${results.length}) · ${sourceLabel}`;

    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(4)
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
              .child(headerText)
          )
          .child(
            div()
              .id("btn-clear-search")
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
              .on_click((_e, cx) => self.clearSearch(cx))
              .child("× CLEAR")
          )
      )
      .when(self.searching, (el) =>
        el.child(
          h_flex()
            .w_full()
            .p(12)
            .bg("#11111b")
            .border_1()
            .border_color("#313244")
            .items_center()
            .gap(8)
            .child(svg("mods/company-music/hourglass.svg").size(12).text_color("#cdd6f4"))
            .child(div().text_size(10.5).text_color("#cdd6f4").child(`Searching ${sourceLabel}...`))
        )
      )
      .when(!self.searching && results.length === 0, (el) =>
        el.child(
          h_flex()
            .w_full()
            .p(12)
            .bg("#11111b")
            .border_1()
            .border_color("#313244")
            .items_center()
            .child(
              div()
                .text_size(10.5)
                .text_color(t.dim)
                .child("No songs found. Try another keyword or switch YT / SC.")
            )
        )
      )
      .when(!self.searching && results.length > 0, (el) =>
        el.child(
          v_flex()
            .id("search-results-list")
            .flex_1()
            .min_h(0)
            .min_w(0)
            .w_full()
            .gap(4)
            .overflow_y_scrollbar()
            .children(
              results.map((item, idx) => {
                const active = music.url === item.url;
                const selected = self.selectedSearchIdx === idx;
                const isSc = item.source === "soundcloud";
                const badgeText = isSc ? "SC" : "YT";
                const badgeColor = isSc ? "#fab387" : "#f38ba8";
                const subtitle = item.uploader || (isSc ? "SoundCloud" : "YouTube");
                const durText = item.isLive ? "LIVE" : item.duration > 0 ? formatTime(item.duration) : "";

                return h_flex()
                  .id(`search-row-${idx}-${item.id}`)
                  .w_full()
                  .h(38)
                  .px(8)
                  .gap(7)
                  .items_center()
                  .justify_between()
                  .bg(active ? "#313244" : selected ? "#26283a" : "#11111b")
                  .border_1()
                  .border_color(active ? "#89b4fa" : selected ? "#cba6f7" : "#313244")
                  .cursor_pointer()
                  .hover((s) => s.border_color("#89b4fa"))
                  .on_click((_e, cx) => {
                    self.selectedSearchIdx = idx;
                    self.play(item.url, item.title, cx);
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
                          .flex_shrink_0()
                          .bg(`${badgeColor}22`)
                          .border_1()
                          .border_color(`${badgeColor}55`)
                          .text_size(8)
                          .font_family(MONO)
                          .font_bold()
                          .text_color(badgeColor)
                          .child(badgeText)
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
                              .text_color(active ? "#89b4fa" : selected ? "#ffffff" : t.foreground)
                              .truncate()
                              .child(item.title)
                          )
                          .child(
                            div()
                              .text_size(8.5)
                              .font_family(MONO)
                              .text_color(t.dim)
                              .truncate()
                              .child(subtitle)
                          )
                      )
                  )
                  .child(
                    h_flex()
                      .gap(6)
                      .items_center()
                      .flex_shrink_0()
                      .when(Boolean(durText), (right) =>
                        right.child(
                          div()
                            .px(4)
                            .py(0.5)
                            .bg(item.isLive ? "#f38ba822" : "#181825")
                            .border_1()
                            .border_color(item.isLive ? "#f38ba855" : "#313244")
                            .text_size(8)
                            .font_family(MONO)
                            .font_bold()
                            .text_color(item.isLive ? "#f38ba8" : t.dim)
                            .child(durText)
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
                      )
                  );
              })
            )
        )
      );
}
