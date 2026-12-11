// Rap battle set pieces: the head-to-head card with its VS sticker, the mic, a choke flag, the scorecards.
import { versusCard } from "./versus.js";

export const slots = {
  versus: (d, h) =>
    versusCard(d, h, {
      title: "Head to head — final round",
      sub: (winner, wins, played) => `${played} rounds, ${wins}–${played - wins}${winner ? " · the mic hit the floor" : ""}`,
      belt: "Mic drop",
      emblem: h.html`<span style="display:inline-block;background:var(--paper);color:var(--ink);font:900 30px var(--font-display);padding:6px 16px;border:3px solid var(--accent);transform:rotate(-3deg)">VS</span>`,
      h2h: "rounds taken",
      best: "best line",
    }),
  "hero-badge": (_d, { html }) => html`<span class="th-badge" title="Holding the mic">on the mic</span>`,
  "failed-badge": ({ runs }, { html }) => html`<span class="th-badge" title="${runs.map((r) => `r${r.repeat} ${r.status}`).join(", ")}">choked</span>`,
  "panel-badge": ({ judges }, { html }) => (judges.length > 1 ? html`<span class="th-badge" style="background:var(--ink);color:var(--paper)">${judges.length} scorecards</span>` : ""),
};
