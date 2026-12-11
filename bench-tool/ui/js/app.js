// The client router and page lifecycle: one page module per screen, timers that stop when the
// page is left, the theme switcher, and the screenshot hooks of the mockups (?goto=<id>, ?demo=tooltip).
import { ApiError } from "./api.js";
import { defTip } from "./glossary.js";
import { getRoot } from "./root.js";
import { esc, resetColors } from "./format.js";
import { tabs } from "./parts.js";
import { activeTheme, loadTheme, setTheme, t, themeChoices } from "./theme.js";
import { hideTooltip, installTooltip, pinTooltip } from "./tooltip.js";

const ROUTES = [
  { re: /^\/$/, page: "home", nav: "home" },
  { re: /^\/e\/([^/]+)\/([^/]+)\/r\/(.+)$/, page: "run", nav: "home", keys: ["exp", "ts", "key"] },
  { re: /^\/e\/([^/]+)\/([^/]+)\/?$/, page: "experiment", nav: "home", keys: ["exp", "ts"] },
  { re: /^\/compare\/?$/, page: "compare", nav: "compare" },
  { re: /^\/b\/([^/]+)\/([^/]+)\/([^/]+)\/?$/, page: "benchmark", nav: "home", keys: ["area", "level", "id"] },
  { re: /^\/run\/?$/, page: "runner", nav: "run" },
];

const main = document.getElementById("main");
let current = null; // { cleanups: [], guard: () => string|null }
let seq = 0;

function match(pathname) {
  for (const r of ROUTES) {
    const m = r.re.exec(pathname);
    if (m) return { ...r, params: Object.fromEntries((r.keys ?? []).map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

function leave() {
  if (!current) return;
  for (const fn of current.cleanups) fn();
  current = null;
}

/** Replaces the page body, keeping which <details id=…> were open. */
function patch(html) {
  const open = new Set([...main.querySelectorAll("details[id]")].filter((d) => d.open).map((d) => d.id));
  const closed = new Set([...main.querySelectorAll("details[id]")].filter((d) => !d.open).map((d) => d.id));
  main.innerHTML = String(html);
  for (const d of main.querySelectorAll("details[id]")) {
    if (open.has(d.id)) d.open = true;
    else if (closed.has(d.id)) d.open = false;
  }
}

function showError(e) {
  const msg = e instanceof ApiError ? `${e.message}` : `${e?.message ?? e}`;
  main.innerHTML = `<div class="kicker">Error</div><h1>That page could not be drawn</h1><div class="errbox"><b>✗</b> ${esc(msg)}</div><p class="small"><a href="/">Back to the experiments</a></p>`;
  if (!(e instanceof ApiError)) console.error(e);
}

function afterRender(url) {
  const goto = url.searchParams.get("goto") ?? (url.hash ? url.hash.slice(1) : null);
  if (goto) {
    const el = document.getElementById(goto);
    if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24);
  }
  if (url.searchParams.get("demo") === "tooltip") pinTooltip(main.querySelector("[data-demo]") ?? main.querySelector("[data-tip]"));
}

async function route(push) {
  const url = new URL(location.href);
  const r = match(url.pathname);
  leave();
  hideTooltip();
  resetColors();
  tabs.clear();
  const my = ++seq;
  const state = { cleanups: [], guard: null, redraw: null };
  current = state;
  for (const a of document.querySelectorAll(".masthead nav a")) a.classList.toggle("active", r?.nav === a.dataset.nav);
  if (!r) {
    document.title = "bench — not found";
    main.innerHTML = `<div class="kicker">Not found</div><h1>No page at ${esc(url.pathname)}</h1><p class="small" style="margin-top:12px"><a href="/">Back to the experiments</a></p>`;
    return;
  }
  if (!push) main.innerHTML = '<div class="loading">Loading…</div>';
  const ctx = {
    params: r.params,
    query: url.searchParams,
    hash: url.hash,
    /** True while this page is still the one on screen. */
    get live() {
      return current === state && my === seq;
    },
    patch: (h) => {
      if (current === state) patch(h);
    },
    title: (t) => {
      document.title = `bench — ${t}`;
    },
    /** Runs fn every ms while this page is on screen and the tab is visible. */
    every(ms, fn) {
      const id = setInterval(() => {
        if (!document.hidden && current === state) fn();
      }, ms);
      state.cleanups.push(() => clearInterval(id));
    },
    onLeave: (fn) => state.cleanups.push(fn),
    /** A page that can lose work sets a guard returning a question, or null. */
    setGuard: (fn) => {
      state.guard = fn;
    },
    /** A page that can draw again from the data it holds (after a theme switch) registers how. */
    setRedraw: (fn) => {
      state.redraw = fn;
    },
    navigate,
    error: showError,
  };
  try {
    // Pages load on first visit (the route picks the module), so the shell stays small without a build step.
    const mod = await import(`./pages/${r.page}.js`);
    if (current !== state) return;
    await mod.render(main, ctx);
    if (current === state) afterRender(url);
  } catch (e) {
    if (current === state) showError(e);
  }
}

/** Client navigation to a same-origin path. */
export function navigate(href, { replace = false } = {}) {
  const q = current?.guard?.();
  if (q && !confirm(q)) return;
  const url = new URL(href, location.href);
  if (url.pathname === location.pathname && url.search === location.search && url.hash) {
    history.pushState(null, "", url);
    const el = document.getElementById(url.hash.slice(1));
    if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24);
    return;
  }
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  window.scrollTo(0, 0);
  route(false);
}

document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.("a[href]");
  if (a) {
    const href = a.getAttribute("href");
    if (!href.startsWith("/") || href.startsWith("/api/") || a.target || a.hasAttribute("download")) return;
    e.preventDefault();
    navigate(href);
    return;
  }
  const tb = e.target.closest?.("[data-tabbtn]");
  if (tb) {
    const group = tb.dataset.tabbtn;
    const id = tb.dataset.pane;
    for (const p of document.querySelectorAll(`[data-tabgroup="${group}"]`)) p.classList.toggle("active", p.id === id);
    for (const b of document.querySelectorAll(`[data-tabbtn="${group}"]`)) b.classList.toggle("active", b === tb);
    tabs.set(group, id);
    document.dispatchEvent(new CustomEvent("bench:tab", { detail: { group, id } }));
    return;
  }
  const cell = e.target.closest?.("[data-href]");
  if (cell) {
    e.preventDefault();
    navigate(cell.getAttribute("data-href"));
  }
});

window.addEventListener("popstate", () => route(false));
window.addEventListener("beforeunload", (e) => {
  if (current?.guard?.()) e.preventDefault();
});

/** The shell's own words ([data-word]) in the active theme's vocabulary. */
function applyWords() {
  for (const el of document.querySelectorAll("[data-word]")) {
    el.dataset.default ??= el.textContent;
    el.textContent = t(el.dataset.word, el.dataset.default);
  }
  const pick = document.getElementById("theme-pick");
  pick.innerHTML = themeChoices().map((x) => `<option value="${esc(x.id)}"${x.id === activeTheme() ? " selected" : ""}>${esc(x.name)}</option>`).join("");
  pick.closest(".themer").hidden = themeChoices().length < 2;
}

/** The project root in the masthead (its name; the path on hover) and the results folder in the footer. */
async function applyRoot() {
  const r = await getRoot();
  if (!r) return;
  const el = document.getElementById("root");
  el.textContent = r.name;
  el.className = "root has-def";
  el.setAttribute("data-tip", `${defTip("root", t("masthead.root", "Project root"))}<br><span class="mono small">${esc(r.path)}</span>`);
  document.getElementById("foot-root").textContent = `bench — ${r.name}/${r.results}/`;
}

document.getElementById("theme-pick").addEventListener("change", async (e) => {
  await setTheme(e.target.value);
  applyWords();
  applyRoot();
  hideTooltip();
  resetColors();
  if (current?.redraw) current.redraw();
  else route(false);
});

installTooltip();
await loadTheme();
applyWords();
applyRoot();
route(false);
