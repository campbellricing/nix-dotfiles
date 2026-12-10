import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { agents, terminals, panes, spaces, run, shared, setShared, closeOverlay, props } from "herdr";
import { box, clean, leadPanes, title, SORTS, sortOf, activityAll, dayKey, freshDay, duration, progOf } from "./helpers.js";
import { figureFor, load } from "./figures.js";
import { speciesOf } from "./duck.js";
import { getPixelHqChangelog } from "./updater.js";

export function sortMenu(self, t) {
  const on = sortOf().id;
  return div()
    .relative()
    .w(200)
    .children(box("#45475a", "#181825", "#11111b"))
    .child(
      v_flex()
        .relative()
        .p(6)
        .font_family("JetBrains Mono")
        .text_size(11)
        .child(
          h_flex()
            .px(6)
            .pt(2)
            .pb(4)
            .border_b(1)
            .border_color("#313244")
            .justify_between()
            .items_center()
            .child(div().font_bold().text_size(10).text_color(t.dim).child("SORT AGENTS"))
            .child(
              h_flex()
                .relative()
                .h(20)
                .px(6)
                .items_center()
                .justify_center()
                .cursor_pointer()
                .children(box("#45475a", "#313244", "#11111b"))
                .hover((s) => s.text_color("#ffffff"))
                .on_click(() => closeOverlay(props().overlay))
                .child(div().font_family("JetBrains Mono").text_size(8.5).font_bold().text_color("#a6adc8").child("ESC"))
            )
        )
        .child(
          v_flex()
            .py(2)
            .gap(2)
            .children(
              SORTS.map((s) =>
                h_flex()
                  .id(`sort-${s.id}`)
                  .h(28)
                  .px(8)
                  .gap(8)
                  .items_center()
                  .cursor_pointer()
                  .text_color(t.foreground)
                  .hover((el) => el.bg("#313244"))
                  .on_click(() => {
                    setShared("agents.sort", s.id);
                    closeOverlay(props().overlay);
                  })
                  .child(svg(`mods/company-agents/${s.icon}.svg`).size(13).flex_none().text_color(t.muted))
                  .child(div().flex_1().child(s.label.toUpperCase()))
                  .when(s.id === on, (el) => el.child(div().size(6).bg(t.accent)))
              )
            )
        )
    );
}

export function needsYou(self, t) {
  const now = Date.now();
  const raw = shared("pixel-hq.changed");
  const changed = raw && typeof raw === "object" ? raw : {};
  const stamp = (a) => changed[a.address]?.at ?? null;
  const waiting = agents()
    .filter((a) => a.status === "blocked")
    .sort((a, b) => {
      const [sa, sb] = [stamp(a), stamp(b)];
      if (sa !== null && sb !== null) return sa - sb;
      if (sa !== null) return -1;
      if (sb !== null) return 1;
      return a.seq - b.seq;
    });
  const mono = "JetBrains Mono";
  const paneList = panes();
  const leads = leadPanes(paneList);
  const tabs = new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
  const tabCounts = new Map();
  for (const a of waiting) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
  const nameOf = (a) => {
    const tab = tabs.get(a.tab);
    const many = (tabCounts.get(a.tab) ?? 0) > 1;
    const label = tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (clean(a.title) || a.program?.name || a.tab_name || a.address);
    return /^\d+$/.test(label) ? (a.program?.name || label) : label;
  };
  const h = Math.min(440, Math.max(150, 52 + waiting.length * 56));
  return div()
    .relative()
    .w(340)
    .h(h)
    .children(box("#45475a", "#181825", "#11111b"))
    .child(
      v_flex()
        .relative()
        .size_full()
        .p(8)
        .gap(6)
        .font_family(mono)
        .child(
          h_flex()
            .h(28)
            .px(6)
            .pb(4)
            .border_b(1)
            .border_color("#313244")
            .items_center()
            .justify_between()
            .child(
              h_flex().gap(6).items_center()
                .child(div().font_family(mono).font_bold().text_size(11).text_color("#f9e2af").child("NEEDS YOU"))
                .when(waiting.length > 0, (el) => el.child(div().text_size(9.5).text_color(t.dim).child(`(${waiting.length})`)))
            )
            .child(
              h_flex()
                .relative()
                .h(20)
                .px(6)
                .items_center()
                .justify_center()
                .cursor_pointer()
                .children(box("#45475a", "#313244", "#11111b"))
                .hover((s) => s.text_color("#ffffff"))
                .on_click(() => closeOverlay(props()?.overlay))
                .child(div().text_size(9).font_bold().text_color("#a6adc8").child("ESC"))
            )
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .gap(4)
            .when(waiting.length === 0, (el) => el.child(div().px(10).py(18).text_size(11.5).text_color(t.dim).child("All hands on deck. Nobody needs you right now.")))
            .children(waiting.map((a) => {
              const at = stamp(a);
              const name = nameOf(a);
              const sub = [a.space_name, a.program?.name, at ? `waiting ${duration(now - at)}` : null].filter(Boolean).join(" · ");
              return h_flex()
                .id(`ny-${a.address}`)
                .relative()
                .h(50)
                .px(6)
                .gap(8)
                .items_center()
                .cursor_pointer()
                .children(box("#313244", "#1e1e2e", "#11111b"))
                .hover((s) => s.bg("#313244"))
                .on_click(() => {
                  run("pane.focus", { pane: a.pane });
                  closeOverlay(props()?.overlay);
                })
                .child(div().flex_none().child(figureFor(a.space_name, "blocked", 34, at ? Math.max(0, now - at) : 0, speciesOf(progOf(a)))))
                .child(v_flex().flex_1().min_w(0).gap(1)
                  .child(div().truncate().font_family(mono).font_bold().text_size(11.5).text_color(t.foreground).child(name))
                  .child(div().truncate().font_family(mono).text_size(9.5).text_color(t.muted).child(sub)))
                .child(div().flex_none().font_family(mono).font_bold().text_size(12).text_color("#89b4fa").child("→"));
            }))
        )
    );
}

export function workloadView(self, t) {
  const act = activityAll(terminals());
  const load = (x) => x.interns.length + x.jobs;
  const rows = agents().map((a) => ({ a, x: act.get(a.address) })).filter(({ x }) => x && load(x) > 0).sort((p, q) => load(q.x) - load(p.x));
  const total = rows.reduce((n, { x }) => n + load(x), 0);
  const mono = "JetBrains Mono";
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const h = Math.min(440, Math.max(150, 52 + rows.length * 56));
  return div()
    .relative()
    .w(340)
    .h(h)
    .children(box("#45475a", "#181825", "#11111b"))
    .child(
      v_flex()
        .relative()
        .size_full()
        .p(8)
        .gap(6)
        .font_family(mono)
        .child(
          h_flex()
            .h(28)
            .px(6)
            .pb(4)
            .border_b(1)
            .border_color("#313244")
            .items_center()
            .justify_between()
            .child(
              h_flex().gap(6).items_center()
                .child(div().font_family(mono).font_bold().text_size(11).text_color("#a6e3a1").child("SERVER RACK"))
                .when(rows.length > 0, (el) => el.child(div().text_size(9.5).text_color(t.dim).child(`(${total} running)`)))
            )
            .child(
              h_flex()
                .relative()
                .h(20)
                .px(6)
                .items_center()
                .justify_center()
                .cursor_pointer()
                .children(box("#45475a", "#313244", "#11111b"))
                .hover((s) => s.text_color("#ffffff"))
                .on_click(() => closeOverlay(props()?.overlay))
                .child(div().text_size(9).font_bold().text_color("#a6adc8").child("ESC"))
            )
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .gap(4)
            .when(rows.length === 0, (el) => el.child(div().px(10).py(18).text_size(11.5).text_color(t.dim).child("Quiet: no sub-agents or shell jobs running.")))
            .children(rows.map(({ a, x }) => {
              const parts = [x.interns.length ? plural(x.interns.length, "sub-agent") : null, x.jobs ? `${plural(x.jobs, "shell job")}${x.long ? ` (${x.long} over a minute)` : ""}` : null].filter(Boolean).join(" · ");
              return h_flex().id(`wl-${a.address}`).relative().h(52).px(6).gap(8).items_center().cursor_pointer()
                .children(box("#313244", "#1e1e2e", "#11111b"))
                .hover((st) => st.bg("#313244"))
                .on_click(() => { run("agent.focus", { terminal: a.address }); closeOverlay(props().overlay); })
                .child(div().flex_none().child(figureFor(a.space_name, a.status, 34, 0, speciesOf(progOf(a)))))
                .child(v_flex().flex_1().min_w(0).gap(1)
                  .child(div().truncate().font_family(mono).font_bold().text_size(11.5).text_color(t.foreground).child([a.space_name, a.program?.name].filter(Boolean).join(" · ")))
                  .child(div().truncate().font_family(mono).text_size(9.5).text_color(t.muted).child(parts)))
                .child(div().flex_none().font_family(mono).font_bold().text_size(12).text_color("#89b4fa").child("→"));
            }))
        )
    );
}

export function todayView(self, t) {
  const raw = shared("pixel-hq.today");
  const d = raw && raw.day === dayKey() ? raw : freshDay();
  const top = Object.entries(d.bySpace ?? {}).sort((p, q) => q[1] - p[1])[0];
  const list = agents();
  const mono = "JetBrains Mono";
  const hm = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`; };
  const day = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date().getDay()];
  const line = (label, value) => h_flex().justify_between().px(10).py(4)
    .child(div().text_size(11.5).text_color(t.muted).child(label))
    .child(div().text_size(12).font_family(mono).font_bold().text_color(t.foreground).child(value));
  return div()
    .relative()
    .w(300)
    .children(box("#45475a", "#181825", "#11111b"))
    .child(
      v_flex()
        .relative()
        .p(8)
        .gap(4)
        .font_family(mono)
        .child(
          h_flex()
            .h(28)
            .px(6)
            .pb(4)
            .border_b(1)
            .border_color("#313244")
            .items_center()
            .justify_between()
            .child(
              h_flex().gap(6).items_center()
                .child(div().font_family(mono).font_bold().text_size(11).text_color("#f9e2af").child("TODAY STATS"))
                .child(div().text_size(9.5).text_color(t.dim).child(`${day} ${d.day}`))
            )
            .child(
              h_flex()
                .relative()
                .h(20)
                .px(6)
                .items_center()
                .justify_center()
                .cursor_pointer()
                .children(box("#45475a", "#313244", "#11111b"))
                .hover((s) => s.text_color("#ffffff"))
                .on_click(() => closeOverlay(props()?.overlay))
                .child(div().text_size(9).font_bold().text_color("#a6adc8").child("ESC"))
            )
        )
        .child(
          v_flex().gap(2).pt(2)
            .child(line("Tasks shipped", String(d.shipped)))
            .child(line("Time agents worked", hm(d.workMs)))
            .child(line("Busiest floor", top ? `${top[0]} · ${hm(top[1])}` : "none yet"))
            .child(line("Working now", String(list.filter((a) => a.status === "working").length)))
            .child(line("Waiting on you", String(list.filter((a) => a.status === "blocked").length)))
        )
    );
}

export function changelog(self, t) {
  const log = getPixelHqChangelog(self.installedRelease, shared("pixel-hq.new-version"), shared("pixel-hq.updated"));
  const entries = log?.entries ?? [];
  return div().id("changelog").relative().size_full()
    .children(box(t.raised, t.chrome, t.surface))
    .child(v_flex().relative().size_full()
      .child(h_flex().flex_none().items_center().justify_between().gap(16).px(16).py(12)
        .border_b(1).border_color(t.raised).font_family("JetBrains Mono")
        .child(v_flex().gap(6)
          .child(div().font_bold().text_size(15).text_color(t.foreground).child("PIXEL HQ CHANGELOG"))
          .child(div().font_bold().text_size(12).text_color(t.accent).child(log?.label ?? "Loading release notes…")))
        .child(div().id("changelog-close").relative().cursor_pointer().px(12).py(7).children(box("#45475a", "#181825", "#11111b")).text_size(11).text_color(t.muted)
          .hover(s => s.text_color(t.foreground)).on_click(() => closeOverlay(props()?.overlay)).child("CLOSE")))
      .child(v_flex().id("changelog-entries").flex_1().min_h(0).overflow_y_scrollbar().p(16)
        .child(v_flex().w_full().gap(12)
          .when(Boolean(log && !entries.length), el =>
            el.child(div().text_size(12).text_color(t.muted).child("No release notes published for this update.")))
          .children(entries.map(({ version, notes }) =>
            v_flex().relative().flex_none().gap(8).p(14).children(box("#45475a", "#151622", "#11111b"))
              .when(entries.length > 1, el => el.child(div().font_bold().text_size(12).text_color(t.accent).child(`v${version}`)))
              .child(TextView.markdown(`release-notes-${version}`, notes || "No release notes published.").raw_html(false).scrollable(false))
          )))));
}
