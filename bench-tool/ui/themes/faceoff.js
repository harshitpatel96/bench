// Face-off set pieces: centre-ice versus card, first-star mark, penalty flag, refs badge.
import { plural } from "/js/format.js";
import { versusCard } from "./versus.js";

export const slots = {
  versus: (d, h) =>
    versusCard(d, h, {
      title: "The face-off — top seeds",
      sub: (winner, wins, played) => (winner ? `${winner} wins ${wins} of ${plural(played, "head-to-head draw")}` : `level after ${plural(played, "draw")}`),
      belt: "★ First star",
      emblem: h.html`<svg width="150" height="150" viewBox="0 0 150 150" role="img"><circle cx="75" cy="75" r="66" style="fill:none;stroke:var(--accent);stroke-width:3"/><circle cx="75" cy="75" r="6" style="fill:var(--accent)"/><text x="75" y="118" text-anchor="middle" font-size="15" font-weight="800" style="fill:var(--ink);font-family:var(--font-sans)">VS</text></svg>`,
      h2h: "head-to-head",
      best: "best sheet line",
    }),
  "hero-badge": (_d, { html }) => html`<span class="th-mark" title="First star">★</span>`,
  "failed-badge": ({ runs }, { html }) => html`<span class="th-badge" title="${runs.map((r) => `r${r.repeat} ${r.status}`).join(", ")}">penalty</span>`,
  "panel-badge": ({ judges }, { html }) => (judges.length > 1 ? html`<span class="th-badge" style="background:var(--badge-ink);color:var(--ink)">${judges.length} refs</span>` : ""),
};
