// The run log: the Log tab of the run page. Events come from GET …/runs/<key>/log as
// { step, role, label, turn, at_ms, kind, … } (kind: prompt, message, thinking, tool_call, error,
// usage, end), the subject's in one list and each judge's in its own lane. The view is a DOM node
// the page re-attaches after every redraw, so expanded tool calls and scroll survive a re-patch.
// Big logs draw progressively (PAGE events at a time) and tool bodies are built on first open.
import { api } from "./api.js";
import { esc, isNum } from "./format.js";
import { t, tf } from "./theme.js";

const PAGE = 200;
const POLL_MS = 1500;
const TEXT_CAP = 6000;
const PROMPT_CAP = 1200; // a prompt (a judge's especially) is long and already in prompt.md
const ARG_CAP = 20000;

/** 0:02 · 1:34 · 1:02:03 from ms since the stream started; "" when the harness gives no time. */
export function stamp(ms) {
  if (!isNum(ms) || ms < 0) return "";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** "3.0k chars" */
const chars = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** A tool call's arguments on one line: {path: "pricing/calculate.ts", content: "…"}. */
export function argLine(args) {
  if (args === null || args === undefined) return "";
  if (typeof args === "string") return clip(args.split("\n")[0], 160) + (args.includes("\n") ? " …" : "");
  if (typeof args !== "object") return String(args);
  const short = (v) => {
    if (typeof v === "string") {
      const first = v.split("\n")[0];
      return first.length > 60 || v.includes("\n") ? `"${clip(first, 50)}${first.length > 50 ? "" : "…"}"` : JSON.stringify(v);
    }
    if (Array.isArray(v)) return v.length ? "[…]" : "[]";
    if (v && typeof v === "object") return Object.keys(v).length ? "{…}" : "{}";
    return JSON.stringify(v);
  };
  const body = Object.entries(args).map(([k, v]) => `${k}: ${short(v)}`).join(", ");
  return `{${clip(body, 160)}}`;
}

function clip(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Events → display groups: a prompt, or one turn of one player of one step. */
function groupKey(e) {
  return `${e.step ?? 1}\u0000${e.label ?? ""}\u0000${e.kind === "prompt" ? "p" : e.turn ?? 0}`;
}

/** One lane (the subject, or one judge): its events, grouped as they arrive. */
function lane(id, title) {
  return { id, title, events: [], groups: [], offset: 0, done: false, error: null, deleted: null };
}

function addEvents(L, events) {
  for (const e of events) {
    const i = L.events.length;
    L.events.push(e);
    const k = groupKey(e);
    const last = L.groups.at(-1);
    const tail = e.kind === "usage" || e.kind === "end";
    // Usage right after the prompt belongs to the first reply: it waits for the next group.
    if (tail && last?.kind === "prompt") (L.pending ??= []).push(i);
    // A usage or end event joins the group before it; anything else starts a group on a new key.
    // A turn longer than a page (a command subject's stdout is one turn) goes on in a new group, so it draws progressively too.
    else if (last && last.idx.length < PAGE && (last.key === k || (tail && last.step === (e.step ?? 1)))) last.idx.push(i);
    else {
      L.groups.push({ key: k, step: e.step ?? 1, label: e.label ?? null, role: e.role ?? null, kind: e.kind, idx: [...(L.pending ?? []), i], gid: `${L.id}g${L.groups.length}` });
      L.pending = null;
    }
  }
}

const USAGE = ["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_usd", "credits"];

/** Summed usage of some events; a field stays null when no event reports it. */
export function sumUsage(events) {
  const out = Object.fromEntries(USAGE.map((k) => [k, null]));
  out.peak_context_tokens = null;
  for (const e of events) {
    if (e.kind !== "usage") continue;
    for (const k of USAGE) if (isNum(e[k])) out[k] = (out[k] ?? 0) + e[k];
    if (isNum(e.context_tokens)) out.peak_context_tokens = Math.max(out.peak_context_tokens ?? 0, e.context_tokens);
  }
  return out;
}

/** Counts of a lane: turns (subject turns, not the prompt), tool calls, errors. */
export function laneCounts(L) {
  let turns = 0;
  let tools = 0;
  let errors = 0;
  const keys = new Set();
  for (const g of L.groups) if (g.kind !== "prompt" && g.idx.some((i) => ["message", "thinking", "tool_call"].includes(L.events[i].kind))) keys.add(g.key);
  turns = keys.size;
  for (const e of L.events) {
    if (e.kind === "tool_call") tools++;
    if (e.kind === "error") errors++;
  }
  return { turns, tools, errors };
}

/** The last error of a lane and how many errors carried the same message. */
export function lastError(L) {
  const errs = L.events.filter((e) => e.kind === "error");
  const last = errs.at(-1);
  if (!last) return null;
  const norm = (m) => String(m ?? "").trim().slice(0, 160);
  return { message: last.message, times: errs.filter((e) => norm(e.message) === norm(last.message)).length, retries: errs.filter((e) => e.retrying).length };
}

/**
 * The log view of one run. `onChange` is called after new events arrive (the page redraws its
 * stat strip and banner); `onDone` once the subject's log is complete.
 */
export function createLog({ ref, key, judges = [], steps = [], onChange = () => {}, onDone = () => {} }) {
  const subject = lane("s", null);
  const judgeLanes = new Map();
  let judgeList = judges;
  const open = new Set(); // ids of opened tool calls and thinking blocks
  const full = new Set(); // ids of long texts shown whole
  let drawn = 0; // subject groups drawn
  let following = true;
  let timer = null;
  let doneFired = false;

  const el = document.createElement("div");
  el.className = "rl";
  el.innerHTML = `<nav class="rl-jump"><div class="rl-jt">${esc(t("log.jump", "Jump to"))}</div><div class="rl-items"></div></nav><div class="rl-main"><div class="rl-tl"></div><div class="rl-more"></div><div class="rl-judges"></div></div>`;
  const items = el.querySelector(".rl-items");
  const tl = el.querySelector(".rl-tl");
  const more = el.querySelector(".rl-more");
  const jl = el.querySelector(".rl-judges");

  const ev = (L, i) => L.events[i];
  const evId = (L, i) => `${L.id}e${i}`;
  const stepTitle = (g) => {
    const s = steps.find((x) => x.step === g.step && (!g.label || x.label === g.label)) ?? steps.find((x) => x.step === g.step);
    const role = g.role ?? s?.role ?? "agent";
    const who = g.label ?? s?.label ?? "";
    return `${t("log.step", "Step")} ${g.step} — ${role}${who ? ` (${who})` : ""}`;
  };

  // ---- drawing ----
  const textBlock = (id, text, cls, cap = TEXT_CAP) => {
    const s = String(text ?? "");
    const whole = full.has(id) || s.length <= cap;
    return `<div class="${cls}">${esc(whole ? s : s.slice(0, cap))}${whole ? "" : `… <button class="linkbtn" data-rl="full" data-id="${id}">${esc(tf("log.showAll", "show all {n} chars", { n: chars(s.length) }))}</button>`}</div>`;
  };

  const toolBody = (e) => {
    const parts = [];
    const a = e.args;
    if (a && typeof a === "object" && !Array.isArray(a)) {
      const rest = {};
      for (const [k, v] of Object.entries(a)) {
        if (typeof v === "string" && (v.includes("\n") || v.length > 100)) parts.push(`<div class="rl-ak">${esc(k)}</div><pre>${esc(v.length > ARG_CAP ? `${v.slice(0, ARG_CAP)}\n…` : v)}</pre>`);
        else rest[k] = v;
      }
      if (Object.keys(rest).length) parts.unshift(`<pre>${esc(JSON.stringify(rest, null, 2))}</pre>`);
    } else if (a !== null && a !== undefined) {
      const s = typeof a === "string" ? a : JSON.stringify(a, null, 2);
      parts.push(`<pre>${esc(s.length > ARG_CAP ? `${s.slice(0, ARG_CAP)}\n…` : s)}</pre>`);
    }
    const res = String(e.result ?? "");
    if (res) parts.push(`<div class="rl-ak">${esc(t("log.result", "result"))}</div><pre class="rl-res${e.is_error ? " err" : ""}">${esc(res)}${e.truncated ? `\n${esc(t("log.cut", "… (cut at 4000 chars)"))}` : ""}</pre>`);
    return parts.join("");
  };

  const toolFoot = (e) => {
    const bits = [`<span class="rl-x">${esc(e.is_error ? t("log.error", "error") : t("log.ok", "ok"))}</span>`];
    if (e.result !== undefined && e.result !== null) bits.push(`${chars(String(e.result).length)}${e.truncated ? "+" : ""} ${esc(t("log.chars", "chars"))}`);
    if (isNum(e.ms)) bits.push(`${Math.round(e.ms)}ms`);
    return `<div class="rl-tres${e.is_error ? " err" : ""}">${bits.join(" · ")}</div>`;
  };

  const eventHtml = (L, i) => {
    const e = ev(L, i);
    const id = evId(L, i);
    switch (e.kind) {
      case "prompt":
        return textBlock(id, e.text, "rl-msg", PROMPT_CAP);
      case "message":
        return textBlock(id, e.text, "rl-msg");
      case "thinking":
        return `<details class="rl-think" data-id="${id}"${open.has(id) ? " open" : ""}><summary>${esc(t("log.thinking", "thinking"))}</summary>${textBlock(id, e.text, "rl-tt")}</details>`;
      case "tool_call": {
        const on = open.has(id);
        return `<div class="rl-tool${on ? " open" : ""}${e.is_error ? " err" : ""}" data-id="${id}"><div class="rl-th" data-rl="tool"><span class="nm">${esc(e.name ?? "tool")}</span><span class="args">${esc(argLine(e.args))}</span><span class="exp">${on ? `▾ ${esc(t("log.collapse", "collapse"))}` : `▸ ${esc(t("log.expand", "expand"))}`}</span></div><div class="rl-tb">${on ? toolBody(e) : ""}</div>${on || e.is_error ? toolFoot(e) : ""}</div>`;
      }
      case "error":
        if (e.retrying && isNum(e.waited_ms)) return `<div class="rl-wait"><b>${esc(t("log.rateWait", "Rate limited"))}</b> — ${esc(tf("log.waited", "waited {s} s, then tried again", { s: Math.round(e.waited_ms / 1000) }))}<div class="small">${esc(e.message ?? "")}</div></div>`;
        return `<div class="rl-err"><b>${esc(e.retrying ? t("log.errRetry", "Error, retrying") : t("log.errStop", "Error"))}:</b> ${esc(e.message ?? "")}</div>`;
      case "end":
        return e.status && e.status !== "done" ? `<div class="rl-end small">${esc(tf("log.ended", "ended: {status}", { status: e.status }))}</div>` : "";
      default:
        return "";
    }
  };

  const groupMeta = (L, g) => {
    const first = ev(L, g.idx[0]);
    const u = sumUsage(g.idx.map((i) => ev(L, i)));
    const bits = [];
    const at = stamp(first.at_ms);
    if (at) bits.push(`<b>${at}</b>`);
    const tok = isNum(u.input_tokens) || isNum(u.output_tokens) ? (u.input_tokens ?? 0) + (u.output_tokens ?? 0) : null;
    if (isNum(tok)) bits.push(`${tok.toLocaleString()} ${esc(t("log.tokens", "tokens"))}`);
    if (isNum(u.credits)) bits.push(`${u.credits.toFixed(2)} ${esc(t("log.credits", "credits"))}`);
    if (isNum(u.cost_usd) && u.cost_usd > 0) bits.push(`$${u.cost_usd.toFixed(3)}`);
    return bits.join(" · ");
  };

  const groupHtml = (L, g, n) => {
    const evs = g.idx.map((i) => ev(L, i));
    const bad = evs.some((e) => e.kind === "error" && !(e.retrying && isNum(e.waited_ms)));
    const wait = evs.some((e) => e.kind === "error" && e.retrying && isNum(e.waited_ms));
    const who = g.kind === "prompt" ? "prompt" : L.id === "s" ? g.role ?? "agent" : "judge";
    const cls = g.kind === "prompt" ? "prompt" : L.id === "s" ? "agent" : "judge";
    return `<div class="rl-g${bad ? " bad" : wait ? " wait" : ""}" id="${g.gid}"><span class="rl-n">${L.id === "s" ? "#" : "J"}${n}</span><div class="rl-gh"><span class="who ${cls}">${esc(who)}</span><span class="m">${groupMeta(L, g)}</span></div><div class="rl-gb">${g.idx.map((i) => eventHtml(L, i)).join("")}</div></div>`;
  };

  /** Appends subject groups [drawn, upTo) to the timeline, opening step sections as needed. */
  const drawSubject = (upTo) => {
    let html = "";
    let sec = tl.lastElementChild;
    let secKey = sec?.dataset.k ?? null;
    const flush = () => {
      if (html && sec) sec.insertAdjacentHTML("beforeend", html);
      html = "";
    };
    for (; drawn < Math.min(upTo, subject.groups.length); drawn++) {
      const g = subject.groups[drawn];
      const k = `${g.step}\u0000${g.label ?? ""}`;
      if (k !== secKey) {
        flush();
        tl.insertAdjacentHTML("beforeend", `<section class="rl-step" data-k="${esc(k)}"><div class="rl-st">${esc(stepTitle(g))}</div></section>`);
        sec = tl.lastElementChild;
        secKey = k;
      }
      html += groupHtml(subject, g, drawn + 1);
    }
    flush();
  };

  /** Redraws one drawn group in place (new events joined it). */
  const redrawGroup = (L, gi, n) => {
    const g = L.groups[gi];
    const node = el.querySelector(`#${g.gid}`);
    if (node) node.outerHTML = groupHtml(L, g, n);
  };

  const drawMore = () => {
    const left = subject.groups.length - drawn;
    if (left <= 0) {
      more.innerHTML = "";
      return;
    }
    const evLeft = subject.groups.slice(drawn).reduce((a, g) => a + g.idx.length, 0);
    more.innerHTML = `<button class="btn ghost" data-rl="more">${esc(tf("log.more", "Show more — {n} events left", { n: evLeft }))}</button> <button class="linkbtn quiet" data-rl="all">${esc(t("log.all", "show all"))}</button>`;
  };

  /** Groups drawn so the first `budget` events show. */
  const groupsFor = (from, budget) => {
    let n = 0;
    let i = from;
    while (i < subject.groups.length && n < budget) n += subject.groups[i++].idx.length;
    return i;
  };

  /** Draws every group, a page at a time between frames, so a huge log never blocks the page. */
  let drawingAll = null;
  const drawAll = () =>
    (drawingAll ??= (async () => {
      while (drawn < subject.groups.length) {
        drawSubject(groupsFor(drawn, PAGE * 2));
        drawMore();
        await new Promise((r) => setTimeout(r, 0));
      }
      drawingAll = null;
    })());

  const jumpHtml = () => {
    const secOf = (g) => `${g.step}\u0000${g.label ?? ""}`;
    const multi = new Set(subject.groups.map(secOf)).size > 1;
    const rows = subject.groups.map((g, i) => {
      const head = multi && (i === 0 || secOf(subject.groups[i - 1]) !== secOf(g)) ? `<div class="rl-jstep">${esc(`${t("log.step", "Step")} ${g.step}${g.label ? ` · ${g.label}` : ""}`)}</div>` : "";
      const evs = g.idx.map((x) => ev(subject, x));
      const errs = evs.filter((e) => e.kind === "error" && !(e.retrying && isNum(e.waited_ms)));
      const waits = evs.filter((e) => e.kind === "error" && e.retrying && isNum(e.waited_ms));
      const tools = [...new Set(evs.filter((e) => e.kind === "tool_call").map((e) => e.name))];
      const toolBad = evs.some((e) => e.kind === "tool_call" && e.is_error);
      let what;
      if (g.kind === "prompt") what = t("log.prompt", "Prompt");
      else if (errs.length) what = `${t("log.errStop", "Error")}${/\b(429|403|5\d\d)\b/.exec(errs.at(-1).message ?? "") ? ` (${/\b(429|403|5\d\d)\b/.exec(errs.at(-1).message)[1]})` : ""}`;
      else if (waits.length) what = t("log.rateWait", "Rate limited");
      else if (tools.length) what = clip(tools.join(", "), 26);
      else if (evs.some((e) => e.kind === "message")) what = t("log.message", "message");
      else if (evs.some((e) => e.kind === "thinking")) what = t("log.thinking", "thinking");
      else what = evs[0]?.kind ?? "";
      const cls = errs.length || toolBad ? " err" : waits.length ? " wait" : "";
      return `${head}<a class="rl-ji${cls}" href="#${g.gid}" data-rl="jump" data-g="${i}"><span class="n">${i + 1}</span>${esc(what)}<span class="t">${stamp(evs[0]?.at_ms)}</span></a>`;
    });
    const js = [...judgeLanes.values()].map((L, i) => `<a class="rl-ji j${L.events.length ? "" : " quiet"}" href="#rl-${L.id}" data-rl="jumpj"><span class="n">J${i + 1}</span>${esc(L.title)}</a>`);
    return rows.join("") + (js.length ? `<div class="rl-jsep"></div>${js.join("")}` : "");
  };

  const drawJudges = () => {
    jl.innerHTML = [...judgeLanes.values()].map((L) => {
      const j = judgeList.find((x) => x.label === L.title) ?? {};
      const head = `<div class="rl-st judge" id="rl-${L.id}">${esc(t("log.judge", "Judge"))} — ${esc(L.title)}${j.model ? ` (${esc(j.model)})` : ""}</div>`;
      let body;
      if (L.events.length) body = L.groups.map((g, i) => groupHtml(L, g, i + 1)).join("");
      else if (j.status === "failed" || j.error) body = `<div class="rl-g bad"><span class="rl-n">J</span><div class="rl-gh"><span class="who judge">${esc(L.title)}</span><span class="m">${esc(t("log.failed", "failed"))}${isNum(j.duration_ms) ? ` · ${(j.duration_ms / 1000).toFixed(1)}s` : ""}</span></div><div class="rl-gb"><div class="rl-err"><b>${esc(t("log.judgeFailed", "Judge failed"))}:</b> ${esc(j.error ?? "")}</div></div></div>`;
      else if (L.error) body = `<div class="empty">${esc(L.error)}</div>`;
      else body = `<div class="empty">${esc(L.done ? t("log.judgeEmpty", "This judge's log has no events.") : t("log.judgeWait", "The judge has not started."))}</div>`;
      return `<section class="rl-step rl-jlane">${head}${body}</section>`;
    }).join("");
  };

  const drawStatus = () => {
    if (subject.deleted) return; // the page draws the expired state
    let note = "";
    if (subject.error) note = `<div class="errbox"><b>✗</b> ${esc(tf("log.readFail", "The log could not be read: {msg}", { msg: subject.error }))}</div>`;
    else if (subject.done && !subject.events.length) note = `<div class="empty">${esc(t("log.none", "This run's log has no events."))}</div>`;
    else if (!subject.done && !subject.events.length) note = `<div class="empty">${esc(t("log.waiting", "Waiting for the first events…"))}</div>`;
    let n = el.querySelector(".rl-note");
    if (!note) return n?.remove();
    if (!n) {
      n = document.createElement("div");
      n.className = "rl-note";
      tl.before(n);
    }
    n.innerHTML = note;
  };

  // ---- data ----
  const fetchLane = async (L, judge) => {
    try {
      const r = await api.log(ref, key, { after: L.offset, judge });
      L.error = null;
      const before = L.groups.length;
      const lastBefore = L.groups.at(-1);
      const lastLen = lastBefore?.idx.length ?? 0;
      addEvents(L, r.events ?? []);
      L.offset = r.offset ?? L.offset;
      L.done = !!r.done;
      if (r.logs_deleted) L.deleted = r.logs_deleted;
      return { grew: (r.events ?? []).length > 0, before, touchedLast: !!lastBefore && lastBefore.idx.length !== lastLen };
    } catch (e) {
      L.error = e.message;
      // A live log keeps trying a few times; a log that cannot be read at all stops.
      L.fails = (L.fails ?? 0) + 1;
      if (L.fails >= 4 || !L.events.length) L.done = true;
      return { grew: false, before: L.groups.length, touchedLast: false };
    }
  };

  const pollSubject = async () => {
    const r = await fetchLane(subject, undefined);
    if (r.touchedLast && r.before - 1 < drawn) redrawGroup(subject, r.before - 1, r.before);
    if (drawn === 0 && !subject.events.length) drawStatus();
    // The first page (the whole log, in chunks, when following), then whatever arrives while following or while everything is drawn.
    const caughtUp = drawn >= r.before;
    if (r.before === 0 && !following) drawSubject(groupsFor(0, PAGE));
    else if (following || caughtUp) await drawAll();
    drawMore();
    drawStatus();
    if (r.grew) items.innerHTML = jumpHtml();
    if (r.grew && following && !subject.done) scrollEnd();
    if (r.grew || subject.done) onChange();
    if (subject.done && !doneFired) {
      doneFired = true;
      onDone();
    }
  };

  const pollJudges = async () => {
    for (const j of judgeList) if (!judgeLanes.has(j.label)) judgeLanes.set(j.label, lane(`j${judgeLanes.size}`, j.label));
    const pending = [...judgeLanes.values()].filter((L) => !L.done);
    if (!pending.length) return false;
    await Promise.all(pending.map((L) => fetchLane(L, L.title)));
    drawJudges();
    items.innerHTML = jumpHtml();
    onChange();
    return [...judgeLanes.values()].some((L) => !L.done);
  };

  const scrollEnd = () => {
    const last = tl.lastElementChild?.lastElementChild;
    if (last) window.scrollTo(0, last.getBoundingClientRect().bottom + window.scrollY - window.innerHeight + 40);
  };

  // ---- interaction ----
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-rl]");
    if (!b || !el.contains(b)) return;
    const act = b.dataset.rl;
    if (act === "tool") {
      const box = b.closest(".rl-tool");
      const id = box.dataset.id;
      const [L, i] = locate(id);
      const on = !open.has(id);
      if (on) open.add(id);
      else open.delete(id);
      box.outerHTML = eventHtml(L, i);
    } else if (act === "full") {
      full.add(b.dataset.id);
      const [L, i] = locate(b.dataset.id);
      const host = b.closest(".rl-think") ?? b.closest(".rl-msg");
      host.outerHTML = eventHtml(L, i);
    } else if (act === "more") {
      drawSubject(groupsFor(drawn, PAGE));
      drawMore();
    } else if (act === "all") {
      drawAll();
    } else if (act === "jump") {
      e.preventDefault();
      setFollowing(false);
      const gi = Number(b.dataset.g);
      if (gi >= drawn) {
        drawSubject(gi + 1);
        drawMore();
      }
      el.querySelector(`#${subject.groups[gi].gid}`)?.scrollIntoView({ block: "start" });
    } else if (act === "jumpj") {
      e.preventDefault();
      setFollowing(false);
      el.querySelector(b.getAttribute("href"))?.scrollIntoView({ block: "start" });
    }
  });
  // Thinking blocks remember whether they are open.
  el.addEventListener("toggle", (e) => {
    const d = e.target;
    if (!d.classList?.contains("rl-think")) return;
    if (d.open) open.add(d.dataset.id);
    else open.delete(d.dataset.id);
  }, true);
  // Scrolling up stops following the end.
  const onWheel = (e) => {
    if (e.deltaY < 0 && following && !subject.done) setFollowing(false);
  };
  window.addEventListener("wheel", onWheel, { passive: true });

  function locate(id) {
    const m = /^(s|j\d+)e(\d+)$/.exec(id);
    const L = m[1] === "s" ? subject : [...judgeLanes.values()].find((x) => x.id === m[1]);
    return [L, Number(m[2])];
  }

  function setFollowing(on) {
    following = on;
    for (const c of document.querySelectorAll("[data-follow]")) c.checked = on;
    if (on) drawAll().then(scrollEnd);
  }

  return {
    el,
    subject,
    judgeLanes,
    get following() {
      return following;
    },
    setFollowing,
    /** Puts the view where the page's placeholder is. */
    mount(placeholder) {
      if (placeholder && placeholder !== el) placeholder.replaceWith(el);
    },
    /** Judges known from the latest run record; their lanes load once the subject is done. */
    setJudges(list) {
      judgeList = list ?? [];
    },
    /** Loads the log; while it is not complete, polls for the events after the last offset. */
    async start(ctx, live) {
      const stop = () => {
        clearTimeout(timer);
        timer = null;
      };
      ctx.onLeave(() => {
        stop();
        window.removeEventListener("wheel", onWheel);
      });
      following = !!live;
      await pollSubject();
      if (!live) {
        if (subject.done) await pollJudges();
        return;
      }
      const tick = async () => {
        if (!ctx.live) return stop();
        if (!document.hidden) {
          if (!subject.done) await pollSubject();
          else if (!(await pollJudges())) return stop();
        }
        timer = setTimeout(tick, POLL_MS);
      };
      timer = setTimeout(tick, POLL_MS);
    },
    /** Loads the judges' lanes again (once the run record says judging finished). */
    async reloadJudges(list) {
      judgeList = list ?? judgeList;
      judgeLanes.clear();
      await pollJudges();
    },
  };
}
