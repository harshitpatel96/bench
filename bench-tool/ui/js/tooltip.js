// The shared tooltip: any element with data-tip (HTML) shows it at once on hover and it follows
// the cursor, flipping at the viewport edge. `?demo=tooltip` pins it on the [data-demo] mark.
let tipEl = null;
let pinned = false;

function place(x, y) {
  let left = x + 14;
  let top = y + 14;
  if (left + tipEl.offsetWidth > innerWidth - 8) left = x - tipEl.offsetWidth - 10;
  if (top + tipEl.offsetHeight > innerHeight - 8) top = y - tipEl.offsetHeight - 10;
  tipEl.style.left = `${Math.max(4, left)}px`;
  tipEl.style.top = `${Math.max(4, top)}px`;
}

export function installTooltip() {
  tipEl = document.querySelector(".tip");
  document.addEventListener("mouseover", (e) => {
    if (pinned) return;
    const el = e.target.closest?.("[data-tip]");
    if (el) {
      tipEl.innerHTML = el.getAttribute("data-tip");
      tipEl.style.display = "block";
      place(e.clientX, e.clientY);
    } else tipEl.style.display = "none";
  });
  document.addEventListener("mousemove", (e) => {
    if (!pinned && tipEl.style.display === "block") place(e.clientX, e.clientY);
  });
  document.addEventListener("scroll", () => {
    if (!pinned) tipEl.style.display = "none";
  }, { passive: true });
}

/** Hides the tooltip; called on every navigation. */
export function hideTooltip() {
  pinned = false;
  if (tipEl) tipEl.style.display = "none";
}

/** Pins the tooltip under `el` (the screenshot demo hook). */
export function pinTooltip(el) {
  if (!el) return;
  pinned = true;
  const r = el.getBoundingClientRect();
  tipEl.innerHTML = el.getAttribute("data-tip");
  tipEl.style.display = "block";
  tipEl.style.left = `${r.left + r.width * 0.6}px`;
  tipEl.style.top = `${r.bottom + 10}px`;
}
