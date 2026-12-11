// Themes: visual tokens (CSS custom properties under [data-theme]), a word list, and optional
// set-piece slots. A theme is files only:
//   ui/css/themes/<id>.css   every token, under [data-theme="<id>"]
//   ui/themes/<id>.json      { "id", "name", "words": { key: text }, "slots": true? }
//   ui/themes/<id>.js        optional, when "slots" is true: export const slots = { "<slot>": (data, h) => html }
//   ui/themes/index.json     [{ "id", "name", "hidden"? }] — the switcher lists the ones not hidden
// index.html applies the stored theme before first paint; this module loads its words and slots.
import { html, raw } from "./format.js";

const STORE = "bench.theme";
export const DEFAULT_THEME = "broadsheet";

let words = {};
let slots = {};
let index = [];
let cache = null;

export const activeTheme = () => document.documentElement.dataset.theme || DEFAULT_THEME;

/** A user-visible word as the active theme names it. */
export function t(key, fallback) {
  return words[key] ?? fallback;
}

/** t() with {name} placeholders filled from vars. */
export function tf(key, fallback, vars) {
  return t(key, fallback).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** Loads the theme list and the active theme's words and slots. An unknown id falls back to the default. */
export async function loadTheme() {
  index = await getJson("/themes/index.json");
  let id = activeTheme();
  if (!/^[a-z0-9-]+$/.test(id) || !index.some((x) => x.id === id)) {
    id = DEFAULT_THEME;
    applyCss(id);
  }
  const def = await getJson(`/themes/${id}.json`);
  words = def.words ?? {};
  // The theme is chosen at run time from themes/index.json, so its slot module is loaded by URL.
  slots = def.slots ? ((await import(`/themes/${id}.js`)).slots ?? {}) : {};
  resetTokens();
}

function applyCss(id) {
  document.documentElement.dataset.theme = id;
  const link = document.getElementById("theme-css");
  if (link) link.href = `/css/themes/${id}.css`;
}

/** Switches theme: swaps the stylesheet, waits for it, loads words and slots. */
export async function setTheme(id) {
  localStorage.setItem(STORE, id);
  const link = document.getElementById("theme-css");
  const loaded = Promise.withResolvers();
  link.addEventListener("load", loaded.resolve, { once: true });
  link.addEventListener("error", loaded.resolve, { once: true });
  applyCss(id);
  await loaded.promise;
  await loadTheme();
}

/** Themes for the switcher: the visible ones, plus the active one when it is hidden. */
export function themeChoices() {
  return index.filter((x) => !x.hidden || x.id === activeTheme());
}

/**
 * A set-piece slot. Themes may fill it; Broadsheet does not, so it renders nothing.
 * Inline slots: hero-badge (beside the leader), failed-badge (on a failed run), panel-badge (on the
 * judge panel). Block slot: versus (a full-width card above the experiment's Fig 1).
 * A filler is `(data, { html, raw }) => html`…``; html`` escapes interpolated values.
 */
const BLOCK_SLOTS = new Set(["versus"]);

export function slot(name, data) {
  const fn = slots[name];
  if (!fn) return "";
  const out = fn(data, { html, raw });
  if (!out) return "";
  return BLOCK_SLOTS.has(name) ? html`<div class="slot" data-slot="${name}">${out}</div>` : html`<span class="slot" data-slot="${name}">${out}</span>`;
}

function parseColor(s) {
  const v = s.trim();
  let m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16));
  m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (m) return m[1].split(/[ ,/]+/).slice(0, 3).map(Number);
  return null;
}

/** Token values of the active theme, read once per render. */
export function themeTokens() {
  if (cache) return cache;
  const cs = getComputedStyle(document.documentElement);
  const get = (n) => cs.getPropertyValue(n).trim();
  const subjects = [];
  for (let i = 1; i <= 8; i++) {
    const c = get(`--subject-${i}`);
    if (c) subjects.push(c);
  }
  const rgb = (n, fb) => parseColor(get(n)) ?? fb;
  cache = {
    subjects: subjects.length ? subjects : ["#555"],
    seq: [rgb("--seq-0", [216, 168, 78]), rgb("--seq-mid", [206, 196, 149]), rgb("--seq-1", [85, 119, 79])],
    seqMid: Number(get("--seq-mid-at")) || 0.45,
    div: [rgb("--div-neg", [180, 101, 79]), rgb("--div-zero", [240, 235, 223]), rgb("--div-pos", [111, 143, 95])],
    cellDark: { fg: get("--cell-dark-ink"), sub: get("--cell-dark-sub") },
    cellLight: { fg: get("--cell-light-ink"), sub: get("--cell-light-sub") },
    darkFrom: Number(get("--cell-dark-from")) || 0.625,
    divDarkFrom: Number(get("--div-dark-from")) || 0.8,
  };
  return cache;
}

export function resetTokens() {
  cache = null;
}
