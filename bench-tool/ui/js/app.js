// The client router and page lifecycle: one page module per screen, timers that stop when the
// page is left, the theme switcher, and the screenshot hooks of the mockups (?goto=<id>, ?demo=tooltip).
// "/" is the Projects page; every other screen lives under /p/<id>/ (project.js holds the id).
import { ApiError } from "./api.js";
import { defTip } from "./glossary.js";
import { getProjects, getRoot } from "./root.js";
import { esc, resetColors } from "./format.js";
import { tabs } from "./parts.js";
import { inHref, projectId, setProject } from "./project.js";
import { activeTheme, loadTheme, setTheme, t, tf, themeChoices } from "./theme.js";
import { hideTooltip, installTooltip, pinTooltip } from "./tooltip.js";

/** Screens inside a project, matched against the address after /p/<id>. */
const ROUTES = [
  { re: /^\/$/, page: "home", nav: "home" },
  { re: /^\/e\/([^/]+)\/([^/]+)\/r\/(.+)$/, page: "run", nav: "home", keys: ["exp", "ts", "key"] },
  { re: /^\/e\/([^/]+)\/([^/]+)\/?$/, page: "experiment", nav: "home", keys: ["exp", "ts"] },
  { re: /^\/compare\/?$/, page: "compare", nav: "compare" },
  { re: /^\/b\/([^/]+)\/([^/]+)\/([^/]+)\/?$/, page: "benchmark", nav: "home", keys: ["area", "level", "id"] },
  { re: /^\/run\/?$/, page: "runner", nav: "run" },
  // Logs and retention: the Experiment page and the project's settings (the global ones live at /settings).
  { re: /^\/x\/([^/]+)\/?$/, page: "xp", nav: "home", keys: ["name"] },
  { re: /^\/settings\/?$/, page: "settings", nav: "projsettings" },
];
/** Where the switcher keeps you: the same screen type when every project has it, else the project's home. */
const SWITCH_TO = { home: "/", compare: "/compare", runner: "/run", settings: "/settings" };

const main = document.getElementById("main");
let current = null; // { cleanups: [], guard: () => string|null }
let seq = 0;
let shown = null; // the route on screen

/** The route of an address: the Projects page at "/", a project screen under /p/<id>/, else null. Sets the project. */
function match(pathname) {
  if (pathname === "/") {
    setProject(null);
    return { page: "projects", nav: "projects", params: {} };
  }
  if (/^\/settings\/?$/.test(pathname)) {
    setProject(null);
    return { page: "settings", nav: "settings", params: {} };
  }
  const pm = /^\/p\/([^/]+)(\/.*)?$/.exec(pathname);
  setProject(pm ? decodeURIComponent(pm[1]) : null);
  if (!pm) return null;
  const rest = pm[2] ?? "/";
  for (const r of ROUTES) {
    const m = r.re.exec(rest);
    if (m) return { ...r, params: Object.fromEntries((r.keys ?? []).map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

/** Back from an error: the project's home inside a project, else the Projects page. */
const backLink = () => (projectId() ? `<a href="${esc(inHref("/"))}">${esc(t("phrase.backProject", "Back to the project"))}</a>` : `<a href="/">${esc(t("phrase.backProjects", "Back to the projects"))}</a>`);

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
  main.innerHTML = `<div class="kicker">Error</div><h1>That page could not be drawn</h1><div class="errbox"><b>✗</b> ${esc(msg)}</div><p class="small">${backLink()}</p>`;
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
  shown = r;
  leave();
  hideTooltip();
  resetColors();
  tabs.clear();
  const my = ++seq;
  const state = { cleanups: [], guard: null, redraw: null };
  current = state;
  applyShell();
  if (!r) {
    document.title = "bench — not found";
    main.innerHTML = `<div class="kicker">Not found</div><h1>No page at ${esc(url.pathname)}</h1><p class="small" style="margin-top:12px">${backLink()}</p>`;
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
    // A project screen needs a listed project whose folder is ok; else say so, without asking its API.
    const id = projectId();
    if (id) {
      const { projects } = await getProjects();
      if (current !== state) return;
      const p = projects.find((x) => x.id === id);
      if (!p || p.status !== "ok") return notProject(id, p);
    }
    // Pages load on first visit (the route picks the module), so the shell stays small without a build step.
    const mod = await import(`./pages/${r.page}.js`);
    if (current !== state) return;
    await mod.render(main, ctx);
    if (current === state) afterRender(url);
  } catch (e) {
    if (current === state) showError(e);
  }
}

/** The page for an id not on the list, or a listed project whose folder is missing or invalid. */
function notProject(id, p) {
  document.title = `bench — ${id}`;
  const title = p ? tf("phrase.projectBroken", "Project “{id}” is {status}", { id: p.name, status: t(`projects.status.${p.status}`, p.status) }) : tf("phrase.noProject", "No project “{id}”", { id });
  const msg = p ? `${esc(p.problem)}<br><span class="mono small">${esc(p.path)}</span>` : esc(t("phrase.noProjectWhy", "This id is not on the project list. It may have been removed, or the address is mistyped."));
  const fix = p ? esc(t("phrase.projectFix", "Restore the folder (or its bench.yaml), or remove the project from the list on the Projects page.")) : "";
  main.innerHTML = `<div class="kicker">${esc(t("projects.kicker", "bench"))}</div><h1>${esc(title)}</h1><div class="errbox"><b>✗</b> ${msg}</div>${fix ? `<p class="small">${fix}</p>` : ""}<p class="small"><a href="/">${esc(t("phrase.backProjects", "Back to the projects"))}</a></p>`;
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

/**
 * The masthead for the route on screen. In a project: its nav links (prefixed), the root badge (the
 * name; the path on hover), the project switcher, and the results folder in the footer. On the
 * Projects page: only the Projects link.
 */
function applyShell() {
  const id = projectId();
  for (const a of document.querySelectorAll(".masthead nav a")) {
    a.classList.toggle("active", shown?.nav === a.dataset.nav);
    if (a.dataset.to) {
      a.hidden = !id;
      a.setAttribute("href", inHref(a.dataset.to));
    }
  }
  const badge = document.getElementById("root");
  const pick = document.getElementById("proj-pick");
  const foot = document.getElementById("foot-root");
  if (!id) {
    badge.textContent = "";
    badge.removeAttribute("data-tip");
    pick.closest(".projpick").hidden = true;
    document.getElementById("proj-settings").hidden = true;
    foot.textContent = "bench — projects";
    return;
  }
  badge.textContent = "";
  const projSet = document.getElementById("proj-settings");
  projSet.hidden = false;
  projSet.setAttribute("href", inHref("/settings"));
  projSet.classList.toggle("active", shown?.page === "settings");
  foot.textContent = "bench";
  getProjects().then(({ projects }) => {
    if (projectId() !== id) return;
    pick.innerHTML = projects.map((p) => `<option value="${esc(p.id)}"${p.id === id ? " selected" : ""}>${esc(p.name)}</option>`).join("");
    pick.closest(".projpick").hidden = projects.length < 2;
    // Only a project whose folder is ok has a root to read.
    if (projects.find((p) => p.id === id)?.status !== "ok") return;
    getRoot().then((r) => {
      if (projectId() !== id || !r) return;
      badge.textContent = r.name;
      badge.className = "root has-def";
      badge.setAttribute("data-tip", `${defTip("root", t("masthead.root", "Project root"))}<br><span class="mono small">${esc(r.path)}</span>`);
      foot.textContent = `bench — ${r.name}/${r.results}/`;
    });
  }, () => {
    pick.closest(".projpick").hidden = true;
  });
}

document.getElementById("proj-pick").addEventListener("change", (e) => {
  const to = SWITCH_TO[shown?.page] ?? "/";
  navigate(`/p/${encodeURIComponent(e.target.value)}${to}`);
  // A navigation the page's guard refused leaves the old project on screen.
  if (e.target.value !== projectId()) e.target.value = projectId();
});

document.getElementById("theme-pick").addEventListener("change", async (e) => {
  await setTheme(e.target.value);
  applyWords();
  applyShell();
  hideTooltip();
  resetColors();
  if (current?.redraw) current.redraw();
  else route(false);
});

installTooltip();
await loadTheme();
applyWords();
route(false);
