// Showdown set pieces: the title-match card, the champion's belt mark, a DQ flag, the judges' badge.
import { plural } from "/js/format.js";
import { versusCard } from "./versus.js";

export const slots = {
  versus: (d, h) =>
    versusCard(d, h, {
      title: "Title match — tale of the tape",
      sub: (winner, wins, played) => (winner ? `champion vs no. 1 contender · ${plural(played, "fall")}, ${wins}–${played - wins}` : `${plural(played, "fall")}, dead even`),
      belt: "◆ Champion ◆",
      emblem: h.html`<div style="font:800 46px var(--font-display);color:var(--accent);transform:skewX(-4deg)">VS</div><div style="width:128px;margin:10px auto 0;height:3px;background:var(--ink);box-shadow:0 7px 0 var(--rope),0 14px 0 var(--accent)"></div>`,
      h2h: "falls",
      best: "finisher",
    }),
  "hero-badge": (_d, { html }) => html`<span class="th-mark" style="color:var(--accent)" title="Champion">◆</span>`,
  "failed-badge": ({ runs }, { html }) => html`<span class="th-badge" style="background:var(--rope);color:var(--ink)" title="${runs.map((r) => `r${r.repeat} ${r.status}`).join(", ")}">DQ</span>`,
  "panel-badge": ({ judges }, { html }) => (judges.length > 1 ? html`<span class="th-badge">${judges.length} judges at ringside</span>` : ""),
};
