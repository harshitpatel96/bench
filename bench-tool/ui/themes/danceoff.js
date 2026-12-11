// Dance-off set pieces: the final-two card, the star of the show, a missed-step flag, the judges' table.
import { plural } from "/js/format.js";
import { versusCard } from "./versus.js";

export const slots = {
  versus: (d, h) =>
    versusCard(d, h, {
      title: "The final two",
      sub: (winner, wins, played) => `head-to-head across ${played === 1 ? "one routine" : `all ${played} routines`} · ${wins}–${played - wins}`,
      belt: "✦ Star of the show",
      emblem: h.html`<svg width="110" height="110" viewBox="0 0 110 110" role="img"><circle cx="55" cy="55" r="48" style="fill:none;stroke:var(--accent);stroke-width:2;stroke-dasharray:4 6"/><text x="55" y="63" text-anchor="middle" font-size="24" font-weight="700" style="fill:var(--link);font-family:var(--font-sans)">vs</text></svg>`,
      h2h: "routines won",
      best: "signature move",
    }),
  "hero-badge": (_d, { html }) => html`<span class="th-mark" style="color:var(--link)" title="Star of the show">✦</span>`,
  "failed-badge": ({ runs }, { html }) => html`<span class="th-badge" title="${runs.map((r) => `r${r.repeat} ${r.status}`).join(", ")}">missed step</span>`,
  "panel-badge": ({ judges }, { html }) => (judges.length > 1 ? html`<span class="th-badge" style="background:var(--link)">${judges.length} paddles up</span>` : ""),
};
