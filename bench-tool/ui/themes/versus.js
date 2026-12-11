// The top-two versus card and its tale of the tape, shared by the themes that fill slot:versus.
// A theme passes its own words and emblem; the card's look comes from its --vs-* tokens.
//   versusCard(data, h, { title, sub, belt, emblem, h2h, best, cost })
//   sub: (winner, wins, played) => string · emblem: an inline <svg> or text (html``)
import { money, num, signed, tip } from "/js/format.js";

export function versusCard({ a, b, headToHead, levels, bestLine }, { html }, w) {
  const [wa, wb] = headToHead;
  const side = (s, cls, belt) => html`<div class="vs-cor ${cls}" data-tip="${tip(s.label, s.info, `final <b>${num(s.score)}</b>`)}">
<span class="vs-who">${s.label}</span><span class="vs-mod">${s.info?.model ?? s.info?.harness ?? ""}</span>
<span class="vs-big" style="color:var(--vs-${cls}-score,${s.color})">${num(s.score)}</span>
${s.prev !== null && s.prev !== undefined ? html`<span class="vs-dl${s.score - s.prev < 0 ? " neg" : ""}">${signed(s.score - s.prev)} vs prior</span>` : ""}
${belt ? html`<span class="vs-belt">${w.belt}</span>` : ""}</div>`;
  const line = (c) => (c ? `${c.criterion} ${c.mean.toFixed(1)}/5` : "—");
  const winner = wa > wb ? a.label : wb > wa ? b.label : null;
  return html`<div class="vs-wrap"><div class="figtitle"><span class="fno">★</span>${w.title}</div>
<div class="figsub">${w.sub(winner, Math.max(wa, wb), wa + wb)}</div>
<div class="vs-card">${side(a, "a", true)}<div class="vs-mid">${w.emblem}</div>${side(b, "b", false)}</div>
<table class="vs-tape"><tbody>
<tr><td class="l">${wa}–${wb} benchmarks</td><td class="k">${w.h2h}</td><td class="r">${wb}–${wa}</td></tr>
${levels.map((lv) => html`<tr><td class="l">${num(lv.a)}</td><td class="k">${lv.name}</td><td class="r">${num(lv.b)}</td></tr>`)}
<tr><td class="l">${line(bestLine[0])}</td><td class="k">${w.best}</td><td class="r">${line(bestLine[1])}</td></tr>
<tr><td class="l">${money(a.cost)}</td><td class="k">${w.cost ?? "cost / suite"}</td><td class="r">${money(b.cost)}</td></tr>
</tbody></table></div>`;
}
