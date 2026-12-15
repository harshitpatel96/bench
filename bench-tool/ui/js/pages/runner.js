// Run / edit (runner.html, runner-editor.html): pick an experiment file, edit it as a sheet or as
// YAML (one document: the sheet edits the raw `doc`, the server renders it to YAML and validates
// it), the subject editor fed by the harnesses, the add-test catalogue, the Execute rail, and the
// live dot grid of a running experiment.
import { api } from "../api.js";
import { dotGrid } from "../charts.js";
import { bmHref, clock, color, count, duration, esc, html, isNum, isoStamp, levelRank, money, num, shortDate, stampLabel, swatch, tip } from "../format.js";
import { costSplit, costStat, empty, fig, header, planText, statline } from "../parts.js";
import { defLabel, defTh } from "../glossary.js";
import { getRoot } from "../root.js";
import { t, tf } from "../theme.js";
import { base, inHref } from "../project.js";
import { actionButtons, installActions } from "../retry.js";

const NEW_TEMPLATE = `name: new-experiment
description: ""
parallel: 0
repeats: 1

defaults:
  subjects:
    - { label: subject-1, harness: omp }
  judges:
    - { label: judge-1, harness: omp }
  sandbox: none

tests: []
`;

const ENGINE = { parallel: 0, repeats: 1, sandbox: "none", judge_sandbox: "auto", image: "bench-sandbox:base", timeout_multiplier: 1, retries: 0, scoring: { checks: 0.5, judge: 0.5 } };
const TEST_OVERRIDES = ["repeats", "subjects", "roles", "judges", "sandbox", "image", "judge_sandbox", "timeout_multiplier", "retries", "scoring", "env"];
const TOP_KEYS = ["name", "description", "parallel", "repeats", "defaults", "tests"];
const DEFAULT_KEYS = ["subjects", "roles", "judges", "sandbox", "image", "judge_sandbox", "timeout_multiplier", "retries", "scoring", "env"];

// ---- the raw document: paths like "defaults.subjects[2].model" ----
function parsePath(p) {
  return p.split(".").flatMap((seg) => seg.split(/\[(\d+)\]/).filter(Boolean).map((s) => (/^\d+$/.test(s) ? Number(s) : s)));
}
function getAt(doc, p) {
  return parsePath(p).reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), doc);
}
function setAt(doc, p, value) {
  const ks = parsePath(p);
  let o = doc;
  ks.slice(0, -1).forEach((k, i) => {
    if (o[k] === null || typeof o[k] !== "object") o[k] = typeof ks[i + 1] === "number" ? [] : {};
    o = o[k];
  });
  o[ks.at(-1)] = value;
}
function delAt(doc, p) {
  const ks = parsePath(p);
  const parent = ks.slice(0, -1).reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), doc);
  if (!parent || typeof parent !== "object") return;
  if (Array.isArray(parent)) parent.splice(ks.at(-1), 1);
  else delete parent[ks.at(-1)];
}

/** The engine's label for a subject without one: <harness>-<model without provider>[+<agent>]. */
function defaultLabel(s) {
  const agent = s.agent && s.agent !== "none" ? String(s.agent).split("/").pop().replace(/\.md$/, "") : null;
  const model = s.model ? String(s.model).split("/").pop() : s.harness === "command" && s.command?.length ? String(s.command[0]).split("/").pop() : "default";
  return `${s.harness}-${model}${agent ? `+${agent}` : ""}`.replace(/[^A-Za-z0-9._+-]+/g, "-");
}
const labelOf = (s) => (s && typeof s === "object" ? s.label ?? (s.harness ? defaultLabel(s) : "?") : "?");
const asList = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []);

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const closest = (x, options) => options.map((o) => [o, editDistance(String(x), String(o))]).sort((p, q) => p[1] - q[1]).find(([, dist]) => dist <= Math.max(2, String(x).length / 3))?.[0] ?? null;

export async function render(main, ctx) {
  const from = ctx.query.get("from");
  if (from) {
    const mode = ctx.query.get("mode");
    if (mode !== "retry" && mode !== "rerun") throw new Error(`mode must be retry or rerun, not "${mode}"`);
    return editor(main, ctx, null, { ref: from, mode });
  }
  const file = ctx.query.get("file");
  if (!file) return picker(main, ctx);
  return editor(main, ctx, file);
}

// ---- the experiment picker ----
async function picker(main, ctx) {
  ctx.title("run");
  const [list, rows, root] = await Promise.all([api.experiments(), api.results(), getRoot()]);
  const dir = `${root?.experiments ?? "experiments"}/`;
  let pasted = "";
  const draw = () => ctx.patch(html`${header({ kicker: t("runner.kicker", "Run"), title: t("runner.pickTitle", "Pick an experiment"), meta: html`files in <span class="mono">${dir}</span>${root ? html` of <span class="mono" title="${root.path}">${root.name}</span>` : ""} · open one to edit it as a sheet or as YAML, then run it`, takeaway: list.length ? html`${count(list.length, "experiment file")}; ${count(list.filter((x) => x.problems).length, "file")} with errors.` : html`No experiment files yet — start a new one below.` })}
<div class="grid" style="margin-top:26px">
${fig({ title: t("runner.files", "Experiment files"), span: 8, body: list.length ? html`<table class="bt"><thead><tr><th>File</th><th>Description</th><th class="num">Tests</th>${defTh("fileProblems", "Problems")}<th>Last run</th><th class="num">Changed</th></tr></thead><tbody>${list.map((x) => {
    const last = x.last_run ? rows.find((r) => r.ref === x.last_run) : null;
    return html`<tr><td class="nowrap"><a href="${base()}/run?file=${encodeURIComponent(x.file)}"><b>${x.name ?? x.file}</b></a><br><span class="small mono">${x.file}</span></td><td class="small" style="white-space:normal">${x.description ?? ""}</td><td class="num">${x.tests}</td><td class="nowrap">${x.problems || x.warnings ? counts(x.problems, x.warnings ?? 0) : html`<span class="ok">✓</span>`}</td><td class="small">${x.last_run ? html`<a href="${base()}/e/${x.last_run}">${stampLabel(x.last_run.split("/")[1])}</a>${last?.status === "running" ? html` <span class="live"></span>live` : ""}` : "—"}</td><td class="num small">${shortDate(isoStamp(x.mtime))}</td></tr>`;
  })}</tbody></table>` : empty(`${dir} has no .yaml files.`) })}
${fig({ title: t("runner.start", "Start another"), span: 4, body: html`<div class="field" style="margin-top:10px"><span class="k">New</span><button class="btn ghost" data-act="new">New experiment from a template</button></div>
<div class="field"><span class="k">Paste YAML</span><textarea data-act-input="paste" placeholder="name: my-experiment&#10;defaults: …">${pasted}</textarea></div>
<div class="field"><span class="k">Or upload a file</span><label class="dropzone" data-drop="1">Drop a .yaml file here, or <u>choose one</u><input type="file" accept=".yaml,.yml,text/yaml" data-act-file="upload" hidden></label></div>
<button class="btn" data-act="open-pasted"${pasted.trim() ? "" : " disabled"}>Open in the editor</button>` })}
</div>`);
  draw();
  const openText = (text) => {
    sessionStorage.setItem("bench.draft", text);
    ctx.navigate(inHref("/run?file=__new__"));
  };
  const onClick = (e) => {
    const act = e.target.closest?.("[data-act]")?.dataset.act;
    if (act === "new") openText(NEW_TEMPLATE);
    if (act === "open-pasted" && pasted.trim()) openText(pasted);
  };
  const onInput = (e) => {
    if (e.target.dataset?.actInput !== "paste") return;
    const had = !!pasted.trim();
    pasted = e.target.value;
    if (had !== !!pasted.trim()) main.querySelector('[data-act="open-pasted"]').disabled = !pasted.trim();
  };
  const readFile = (f) => f && f.text().then(openText);
  const onChange = (e) => {
    if (e.target.dataset?.actFile === "upload") readFile(e.target.files[0]);
  };
  const onDrag = (e) => {
    const zone = e.target.closest?.("[data-drop]");
    if (!zone) return;
    e.preventDefault();
    zone.classList.toggle("over", e.type === "dragover");
    if (e.type === "drop") readFile(e.dataTransfer.files[0]);
  };
  main.addEventListener("click", onClick);
  main.addEventListener("input", onInput);
  main.addEventListener("change", onChange);
  for (const ev of ["dragover", "dragleave", "drop"]) main.addEventListener(ev, onDrag);
  ctx.onLeave(() => {
    main.removeEventListener("click", onClick);
    main.removeEventListener("input", onInput);
    main.removeEventListener("change", onChange);
    for (const ev of ["dragover", "dragleave", "drop"]) main.removeEventListener(ev, onDrag);
  });
  ctx.setRedraw(draw);
}

// ---- the editor ----
/**
 * The editor. With `from` ({ ref, mode }) it edits the snapshot of that experiment run for Edit and
 * retry or Edit and rerun: the check and the launch carry `from`, Revert goes back to the snapshot,
 * and the file in experiments/ changes only when "Also save these edits" is ticked.
 */
async function editor(main, ctx, file, from = null) {
  const isNew = file === "__new__";
  const S = {
    path: isNew ? null : file,
    newPath: "experiments/new-experiment.yaml",
    text: "",
    saved: "",
    v: null,
    tab: "sheet",
    panel: null,
    draft: null,
    combo: false,
    cat: { area: null, level: null, picked: new Set() },
    exec: { area: "", levels: new Set(), test: "", subjects: new Set(), tags: new Set(), parallel: null, includeDisabled: false },
    note: null,
    launching: false,
    live: null,
    liveRef: null,
    gen: 0,
    // The run gate: the inputs the latest validation answered (vKey) and whether one is due or in flight.
    vKey: null,
    checking: false,
    expDir: "experiments",
    from,
    // From mode: the experiment file the run came from, and whether a launch also saves the edits to it.
    source: null,
    alsoSave: false,
    // Check models: the latest pre-flight answer, for the inputs it was asked about (key).
    probe: null,
    probing: false,
  };
  if (from) {
    const e = await api.editable(from.ref);
    S.text = e.text;
    S.saved = e.text;
    S.source = e.source;
    const sel = e.selectors ?? {};
    S.exec.area = sel.area?.[0] ?? "";
    S.exec.levels = new Set(sel.level ?? []);
    S.exec.test = (sel.test ?? []).join(",");
    S.exec.subjects = new Set(sel.subject ?? []);
    S.exec.tags = new Set(sel.tag ?? []);
    S.exec.includeDisabled = !!e.include_disabled;
    S.exec.parallel = e.parallel;
  } else if (isNew) {
    S.text = sessionStorage.getItem("bench.draft") ?? NEW_TEMPLATE;
    S.saved = null;
  } else {
    const f = await api.experimentFile(file);
    S.text = f.text;
    S.saved = f.text;
  }
  const [harnesses, catalog, rows, root] = await Promise.all([api.harnesses(), api.benchmarks(), api.results(), getRoot()]);
  S.rows = rows;
  S.expDir = root?.experiments ?? "experiments";
  S.newPath = `${S.expDir}/new-experiment.yaml`;
  const models = new Map();
  const agents = new Map();
  const loadHarness = async (h) => {
    if (!h) return;
    const jobs = [];
    if (!models.has(h)) jobs.push(api.models(h).then((m) => models.set(h, m)).catch((e) => models.set(h, { models: [], error: e.message })));
    if (!agents.has(h)) jobs.push(api.agents(h).then((a) => agents.set(h, a)).catch(() => agents.set(h, [])));
    await Promise.all(jobs);
  };
  S.v = await api.validate(inputs(S));
  S.vKey = inputKey(S);
  if (isNew && S.v.doc?.name) S.newPath = `${S.expDir}/${S.v.doc.name}.yaml`;
  ctx.title(`run · ${S.v.doc?.name ?? file}`);
  const bmById = new Map(catalog.benchmarks.map((b) => [b.id, b]));
  // The harnesses of the file's subjects, for the model and agent dropdowns.
  for (const s of [...asList(S.v.doc?.defaults?.subjects), ...asList(S.v.doc?.defaults?.judges)]) await loadHarness(s?.harness);

  // Focus and caret survive a redraw.
  const draw = () => {
    const a = document.activeElement;
    const key = a && main.contains(a) ? a.dataset.path ?? a.dataset.subj ?? a.dataset.exec ?? (a.id === "yaml" ? "#yaml" : null) : null;
    const sel = key && "selectionStart" in a ? [a.selectionStart, a.selectionEnd] : null;
    const scroller = main.querySelector(".yed");
    const scroll = scroller ? [scroller.scrollTop, scroller.scrollLeft] : null;
    ctx.patch(page(S, { harnesses, catalog, bmById, models, agents }));
    // Dev check: the sheet shows every problem the server returned somewhere, or this says which it lost.
    if (shown) {
      const lost = sheetProblems(S.v).filter((p) => !shown.has(problemKey(p)));
      if (lost.length) console.error("runner: problems the sheet does not show:", lost.map((p) => `${p.path || "(no path)"}: ${p.message}`));
    }
    const nextScroller = main.querySelector(".yed");
    if (scroll && nextScroller) [nextScroller.scrollTop, nextScroller.scrollLeft] = scroll;
    if (!key) return;
    const el = key === "#yaml" ? main.querySelector("#yaml") : main.querySelector(`[data-path="${CSS.escape(key)}"],[data-subj="${CSS.escape(key)}"],[data-exec="${CSS.escape(key)}"]`);
    if (el) {
      el.focus();
      if (sel && "setSelectionRange" in el) try { el.setSelectionRange(...sel); } catch {}
    }
  };
  ctx.setRedraw(draw);
  ctx.onLeave(installActions(main, ctx));
  ctx.setGuard(() => (S.saved === null || S.text !== S.saved ? "This experiment has unsaved changes. Leave anyway?" : null));

  // Every change (source, sheet, selectors, parallel, disabled tests) re-validates, debounced. The
  // sheet's doc is rendered to YAML first. Only the newest request's answer is kept (S.gen).
  let timer = null;
  let pendingDoc = null;
  /** Says "checking" in the tab bar and on the Run button without a full redraw (typing keeps its caret). */
  const markChecking = () => {
    S.checking = true;
    const st = main.querySelector("#vstate");
    if (st) {
      st.className = "small muted";
      st.textContent = "checking…";
    }
    const btn = main.querySelector("#runbtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = t("runner.checking", "Checking…");
    }
  };
  const failed = (err) => {
    S.checking = false;
    S.note = { msg: `The server could not check the file: ${err.message}`, bad: true };
    draw();
  };
  const revalidate = (now = false) => {
    markChecking();
    clearTimeout(timer);
    const run = async () => {
      const g = ++S.gen;
      try {
        if (pendingDoc) {
          const { text } = await api.render(pendingDoc);
          if (g !== S.gen) return;
          S.text = text;
          pendingDoc = null;
        }
        const key = inputKey(S);
        const v = await api.validate(inputs(S));
        if (g !== S.gen) return;
        S.v = withProbe(S, v);
        S.vKey = key;
        S.checking = false;
        draw();
      } catch (err) {
        if (g === S.gen) failed(err);
      }
    };
    if (now) return run();
    timer = setTimeout(run, 350);
  };
  /** Text changed (Source tab, revert): it is the document now. */
  const fromText = (text, now = false) => {
    S.text = text;
    pendingDoc = null;
    return revalidate(now);
  };
  /** The sheet changed the doc: render it to YAML, then validate. */
  const fromDoc = (doc, now = false) => {
    S.v = { ...S.v, doc };
    pendingDoc = doc;
    return revalidate(now);
  };
  const doc = () => structuredClone(S.v.doc ?? {});
  const flash = (msg, bad = false) => {
    S.note = { msg, bad };
    draw();
  };

  const onInput = (e) => {
    const el = e.target;
    if (el.id === "yaml") {
      fromText(el.value);
      // Keep the backdrop and gutter in step while the server answers.
      syncSource(main, el.value);
      return;
    }
    if (el.dataset.path) {
      const d = doc();
      const raw = el.value;
      const typed = el.dataset.type === "number" ? (raw.trim() === "" ? undefined : Number(raw)) : raw === "" && el.dataset.optional ? undefined : raw;
      if (typed === undefined || (el.dataset.type === "number" && Number.isNaN(typed))) delAt(d, el.dataset.path);
      else setAt(d, el.dataset.path, typed);
      fromDoc(d);
      return;
    }
    if (el.dataset.subj) {
      S.draft[el.dataset.subj] = el.value;
      if (el.dataset.subj === "model") {
        S.combo = true;
        draw();
      }
      return;
    }
    if (el.dataset.exec === "newPath") {
      S.newPath = el.value;
      return;
    }
    if (el.dataset.exec) {
      if (el.dataset.exec === "parallel") S.exec.parallel = el.value.trim() === "" ? null : Number(el.value);
      if (el.dataset.exec === "test") S.exec.test = el.value;
      revalidate();
      draw();
    }
  };
  const onChange = async (e) => {
    const el = e.target;
    if (el.dataset.exec === "area") {
      S.exec.area = el.value;
      revalidate();
      draw();
    }
    if (el.dataset.subj && el.tagName === "SELECT") {
      S.draft[el.dataset.subj] = el.value;
      if (el.dataset.subj === "harness") {
        await loadHarness(el.value);
        const list = models.get(el.value)?.models ?? [];
        if (S.draft.model && list.length && !list.some((m) => m.id === S.draft.model)) S.draft.model = "";
        S.draft.agent = "none";
        S.draft.thinking = "";
      }
      if (el.dataset.subj === "model" || el.dataset.subj === "harness") {
        const m = (models.get(S.draft.harness)?.models ?? []).find((x) => x.id === S.draft.model);
        if (S.draft.thinking && m?.thinking && !m.thinking.includes(S.draft.thinking)) S.draft.thinking = "";
      }
      draw();
    }
  };
  const onFocus = (e) => {
    if (e.target.dataset?.subj === "model" && !S.combo) {
      S.combo = true;
      draw();
    }
  };
  const onClick = async (e) => {
    const btn = e.target.closest?.("[data-act]");
    if (!btn) {
      if (S.combo && !e.target.closest?.(".combo")) {
        S.combo = false;
        draw();
      }
      return;
    }
    const a = btn.dataset;
    const d = doc();
    switch (a.act) {
      case "tab":
        S.tab = a.v;
        draw();
        if (a.v === "source" && a.line) gotoLine(main, Number(a.line));
        break;
      case "focus-problem":
        focusProblem(a.path ?? null, a.line ? Number(a.line) : null);
        break;
      case "set":
        setAt(d, a.path, a.type === "bool" ? a.v === "true" : a.v);
        fromDoc(d, true);
        break;
      case "unset":
        delAt(d, a.path);
        fromDoc(d, true);
        break;
      case "rename-key": {
        const v = getAt(d, a.from);
        delAt(d, a.from);
        setAt(d, a.to, v);
        fromDoc(d, true);
        break;
      }
      case "toggle-enabled": {
        const tst = d.tests[Number(a.i)];
        if (tst.enabled === false) delete tst.enabled;
        else tst.enabled = false;
        fromDoc(d, true);
        break;
      }
      case "reset-test": {
        const tst = d.tests[Number(a.i)];
        for (const k of TEST_OVERRIDES) delete tst[k];
        fromDoc(d, true);
        break;
      }
      case "remove-test":
        d.tests.splice(Number(a.i), 1);
        fromDoc(d, true);
        break;
      case "edit-test":
        S.panel = { kind: "test", i: Number(a.i) };
        draw();
        break;
      case "edit-subject":
      case "add-subject": {
        const listPath = a.list;
        const list = asList(getAt(d, listPath));
        const i = a.act === "add-subject" ? null : Number(a.i);
        const cur = i === null ? { harness: "omp" } : { ...list[i] };
        S.draft = { harness: cur.harness ?? "omp", model: cur.model ?? "", agent: cur.agent ?? "none", thinking: cur.thinking ?? "", label: cur.label ?? "", args: (cur.args ?? []).join(" "), command: (cur.command ?? []).join(" "), _orig: cur };
        S.panel = { kind: "subject", list: listPath, i, judge: /judges$/.test(listPath) };
        S.combo = false;
        await loadHarness(S.draft.harness);
        draw();
        break;
      }
      case "remove-subject": {
        const list = asList(getAt(d, a.list));
        list.splice(Number(a.i), 1);
        // A role with no one left goes, and a roles mapping with no role left goes too (the defaults apply again).
        const role = /^(.*\.roles)\.[^.[\]]+$/.exec(a.list);
        if (role && !list.length) {
          delAt(d, a.list);
          if (!Object.keys(getAt(d, role[1]) ?? {}).length) delAt(d, role[1]);
        } else setAt(d, a.list, list);
        fromDoc(d, true);
        break;
      }
      case "role-use": {
        // { label: x } alone names a subject of the same test: that subject plays the role in every run.
        const list = asList(getAt(d, a.list));
        if (!list.some((s) => s && Object.keys(s).length === 1 && s.label === a.label)) list.push({ label: a.label });
        setAt(d, a.list, list);
        fromDoc(d, true);
        break;
      }
      case "role-unset":
        delAt(d, a.path);
        if (!Object.keys(getAt(d, a.path.replace(/\.[^.]+$/, "")) ?? {}).length) delAt(d, a.path.replace(/\.[^.]+$/, ""));
        fromDoc(d, true);
        break;
      case "use-defaults":
        delAt(d, a.path);
        fromDoc(d, true);
        break;
      case "override-list": {
        // Subjects and judges are lists; roles is a mapping of role → list, copied whole.
        const src = getAt(d, a.from);
        setAt(d, a.path, structuredClone(src && typeof src === "object" && !Array.isArray(src) && a.path.endsWith(".roles") ? src : asList(src)));
        fromDoc(d, true);
        break;
      }
      case "combo-pick":
        S.draft.model = a.v;
        S.combo = false;
        {
          const m = (models.get(S.draft.harness)?.models ?? []).find((x) => x.id === a.v);
          if (S.draft.thinking && m?.thinking && !m.thinking.includes(S.draft.thinking)) S.draft.thinking = "";
        }
        draw();
        break;
      case "subj-save": {
        const p = S.panel;
        const o = { ...S.draft._orig };
        const put = (k, v) => {
          if (v === "" || v === null || v === undefined || (Array.isArray(v) && !v.length)) delete o[k];
          else o[k] = v;
        };
        put("label", S.draft.label.trim());
        put("harness", S.draft.harness);
        put("model", S.draft.harness === "command" ? "" : S.draft.model.trim());
        put("agent", S.draft.agent === "none" ? "" : S.draft.agent);
        put("thinking", S.draft.thinking);
        put("args", S.draft.args.trim() ? S.draft.args.trim().split(/\s+/) : []);
        put("command", S.draft.harness === "command" && S.draft.command.trim() ? S.draft.command.trim().split(/\s+/) : []);
        const list = asList(getAt(d, p.list));
        if (p.i === null) list.push(o);
        else list[p.i] = o;
        setAt(d, p.list, list);
        S.panel = p.list.startsWith("tests[") ? { kind: "test", i: Number(/^tests\[(\d+)\]/.exec(p.list)[1]) } : null;
        S.draft = null;
        fromDoc(d, true);
        break;
      }
      case "panel-close":
        S.panel = S.panel?.back ?? (S.panel?.kind === "subject" && S.panel.list.startsWith("tests[") ? { kind: "test", i: Number(/^tests\[(\d+)\]/.exec(S.panel.list)[1]) } : null);
        S.draft = null;
        S.combo = false;
        draw();
        break;
      case "open-catalog":
        S.panel = { kind: "catalog" };
        S.cat.picked = new Set();
        draw();
        break;
      case "cat-area":
        S.cat.area = a.v;
        S.cat.level = null;
        draw();
        break;
      case "cat-level":
        S.cat.level = a.v;
        draw();
        break;
      case "cat-pick":
        if (S.cat.picked.has(a.v)) S.cat.picked.delete(a.v);
        else S.cat.picked.add(a.v);
        draw();
        break;
      case "cat-add":
        d.tests = Array.isArray(d.tests) ? d.tests : [];
        for (const id of S.cat.picked) d.tests.push({ benchmark: id });
        S.panel = null;
        fromDoc(d, true);
        break;
      case "chip": {
        const set = S.exec[a.set];
        if (set.has(a.v)) set.delete(a.v);
        else set.add(a.v);
        revalidate();
        draw();
        break;
      }
      case "also-save":
        S.alsoSave = btn.checked;
        draw();
        break;
      case "exec-disabled":
        S.exec.includeDisabled = !S.exec.includeDisabled;
        revalidate();
        draw();
        break;
      case "revert":
        if (S.saved !== null) await fromText(S.saved, true);
        break;
      case "save":
        await save();
        break;
      case "run":
        await launch();
        break;
      case "probe":
        await probe();
        break;
      case "cancel-run":
        if (S.liveRef && confirm(`Stop ${S.liveRef}? Active runs are stopped; the rest are marked cancelled.`)) {
          try {
            await api.cancel(S.liveRef);
            flash(`Sent the stop signal to ${S.liveRef}.`);
          } catch (err) {
            flash(err.message, true);
          }
        }
        break;
    }
  };

  async function save() {
    const target = S.path ?? S.newPath.trim();
    const dir = S.expDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`^${dir}/[^/]+\\.ya?ml$`).test(target)) return flash(`Save as ${S.expDir}/<name>.yaml`, true);
    try {
      await api.save(target, S.text, S.path === null);
      S.saved = S.text;
      if (S.path === null) {
        S.path = target;
        sessionStorage.removeItem("bench.draft");
        history.replaceState(null, "", inHref(`/run?file=${encodeURIComponent(target)}`));
      }
      flash(`Saved ${target}${problemCount(S.v) ? `, with ${problemCount(S.v)}` : ""}.`);
    } catch (err) {
      flash(err.message, true);
    }
  }

  /** Check models: one tiny call per distinct harness × model on the server; failures show on their subject or judge rows. */
  async function probe() {
    S.probing = true;
    draw();
    try {
      const key = inputKey(S);
      const out = await api.probe(inputs(S));
      // The probe repeats the other problems of the check; only its own model failures are new here.
      S.probe = { key, results: out.results ?? [], problems: (out.problems ?? []).filter((p) => p.code === "model-unreachable") };
      if (!S.probe.results.length) S.note = { msg: out.errors ? "The models are checked once nothing else is wrong: fix the errors first." : "There is no model to check: command subjects are not called.", bad: !!out.errors };
      else if (S.probe.results.every((r) => r.ok)) S.note = { msg: `Every model answered (${count(S.probe.results.length, "model")}).`, bad: false };
      if (key === inputKey(S)) S.v = withProbe(S, S.v);
    } catch (err) {
      S.note = { msg: `The model check failed: ${err.message}`, bad: true };
    }
    S.probing = false;
    draw();
  }

  async function launch() {
    if (!gate(S).ok) return;
    // From mode never saves on its own: the edit goes as text, and to the source file only when asked.
    if (!S.from && (S.path === null || S.text !== S.saved)) {
      await save();
      if (S.text !== S.saved) return;
    }
    S.launching = true;
    draw();
    try {
      const body = S.from ? { text: S.text, ...inputs(S, false), revision: S.v.revision, ...(S.alsoSave && S.source ? { save: true } : {}) } : { path: S.path, ...inputs(S, false), revision: S.v.revision };
      const out = await api.launch(body);
      if (S.from) {
        // Retry and rerun go to the live experiment run page (the same folder for a retry).
        S.saved = S.text;
        ctx.navigate(inHref(`/e/${out.ref}`));
        return;
      }
      S.liveRef = out.ref;
      S.note = { msg: `Started ${out.ref} (pid ${out.pid}).`, bad: false };
      await pollLive();
    } catch (err) {
      const why = err.body?.problems?.filter((p) => severity(p) === "error").map((p) => p.message).join("; ");
      // Every refusal is a 409: stale means the file or the options changed since the check; else it has errors.
      S.note = { msg: err.status === 409 ? (err.body?.stale ? `Not started: the file or the selection changed since the last check, so it was checked again${why ? ` — ${why}` : "."}` : `Not started: ${why || err.message}`) : err.message, bad: true };
      if (err.status === 409) {
        // The server's pre-flight refused: its model-unreachable problems show like a Check models answer.
        const unreachable = (err.body?.problems ?? []).filter((p) => p.code === "model-unreachable");
        if (unreachable.length) S.probe = { key: inputKey(S), results: [], problems: unreachable };
        S.launching = false;
        await revalidate(true);
        return;
      }
    }
    S.launching = false;
    draw();
  }

  /** Live view: the running experiment run of this file (or the one just launched). */
  async function pollLive() {
    const name = S.v.doc?.name;
    if (!S.liveRef) {
      S.rows = await api.results();
      S.liveRef = S.rows.find((r) => r.experiment === name && r.status === "running")?.ref ?? null;
    }
    if (!S.liveRef) {
      S.live = null;
      return;
    }
    const [live, rep] = await Promise.all([api.live(), api.report(S.liveRef).catch(() => null)]);
    S.live = { runs: live.runs.filter((r) => r.ref === S.liveRef), rep };
    if (rep && !rep.live && !live.runs.some((r) => r.ref === S.liveRef)) S.live.done = true;
  }
  await pollLive();
  draw();
  let tick = 0;
  ctx.every(2000, async () => {
    tick++;
    if (!S.liveRef && tick % 5) return;
    await pollLive();
    draw();
  });

  main.addEventListener("input", onInput);
  main.addEventListener("change", onChange);
  main.addEventListener("click", onClick);
  main.addEventListener("focusin", onFocus);
  /**
   * Shows a problem: in the source view (or with no path) its YAML line; else its place in the
   * sheet (the nearest rendered ancestor, or "Not shown in the sheet"), scrolled to and flashed.
   */
  function focusProblem(path, line) {
    if (path === null || (S.tab === "source" && isNum(line))) {
      if (!isNum(line)) return;
      S.tab = "source";
      S.panel = null;
      draw();
      gotoLine(main, line);
      return;
    }
    // A test's roles are edited in its test editor: open it there. A problem of the test already open stays in it.
    const tm = /^tests\[(\d+)\](\.roles\b)?/.exec(path);
    const inEditor = tm && (tm[2] || (S.panel?.kind === "test" && S.panel.i === Number(tm[1])));
    if (inEditor) {
      if (S.tab !== "sheet" || S.panel?.kind !== "test" || S.panel.i !== Number(tm[1])) {
        S.tab = "sheet";
        S.panel = { kind: "test", i: Number(tm[1]) };
        draw();
      }
    } else if (S.tab !== "sheet" || S.panel) {
      S.tab = "sheet";
      S.panel = null;
      draw();
    }
    // The nearest place on screen: in the test editor the deepest [data-anchor] on the path, in the sheet its placement.
    const ks = path.split(/(?=[.[])/).filter(Boolean);
    const deepest = () => {
      for (let n = ks.length; n > 0; n--) {
        const hit = main.querySelector(`[data-anchor="${CSS.escape(ks.slice(0, n).join(""))}"]`);
        if (hit) return hit;
      }
      return null;
    };
    const el = inEditor ? deepest() : main.querySelector(`[data-anchor="${CSS.escape(placeOf(sheetAnchors(S.v.doc), sheetPath(S.v.doc, path)) ?? "")}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.querySelector("input,select")?.focus({ preventScroll: true });
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1600);
  }

  ctx.onLeave(() => {
    clearTimeout(timer);
    main.removeEventListener("input", onInput);
    main.removeEventListener("change", onChange);
    main.removeEventListener("click", onClick);
    main.removeEventListener("focusin", onFocus);
  });
}

function gotoLine(main, line) {
  const ta = main.querySelector("#yaml");
  if (!ta) return;
  const lines = ta.value.split("\n");
  const start = lines.slice(0, line - 1).reduce((a, l) => a + l.length + 1, 0);
  ta.focus();
  ta.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
  const yed = main.querySelector(".yed");
  if (yed) yed.scrollTop = Math.max(0, (line - 6) * 12.5 * 1.66);
}

/** Resizes the source textarea and its backdrop to the text while the server is answering. */
function syncSource(main, text) {
  const lines = text.split("\n");
  const ta = main.querySelector("#yaml");
  const back = main.querySelector(".yed .back");
  const gut = main.querySelector(".yed .gut");
  if (!ta || !back || !gut) return;
  const size = sourceSize(lines);
  ta.style.height = size.h;
  ta.style.width = size.w;
  if (gut.children.length !== lines.length) gut.innerHTML = lines.map((_, i) => `<span>${i + 1}</span>`).join("");
  if (back.children.length !== lines.length) back.innerHTML = lines.map(() => "<span> </span>").join("");
}
/** Textarea size for the text; `widest` (characters) covers the messages shown after lines. */
function sourceSize(lines, widest = 0) {
  return { h: `calc(${lines.length} * 12.5px * 1.66 + 16px)`, w: `max(100%, calc(${Math.max(...lines.map((l) => l.length), widest, 20)}ch + 24px))` };
}

// ---- the run gate: the server's validation of exactly these inputs decides ----
/** What validate and launch are asked about: the text, the Execute rail's selectors, parallel, disabled tests, and `from` in retry or rerun mode. */
function inputs(S, withText = true) {
  const ex = S.exec;
  const selectors = {};
  if (ex.area) selectors.area = [ex.area];
  if (ex.levels.size) selectors.level = [...ex.levels];
  if (ex.test.trim()) selectors.test = ex.test.split(",").map((s) => s.trim()).filter(Boolean);
  if (ex.subjects.size) selectors.subject = [...ex.subjects];
  if (ex.tags.size) selectors.tag = [...ex.tags];
  return { ...(withText ? { text: S.text } : {}), selectors, include_disabled: ex.includeDisabled, ...(isNum(ex.parallel) ? { parallel: ex.parallel } : {}), ...(S.from ? { from: S.from } : {}) };
}
/** The runs a launch does: a retry runs the again and re-judged ones; anything else, the selected runs. */
const launchRuns = (S) => (S.from?.mode === "retry" ? (S.v.plan?.again ?? 0) + (S.v.plan?.rejudged ?? 0) : S.v.plan?.runs ?? 0);
const inputKey = (S) => JSON.stringify(inputs(S));
const severity = (p) => (p.severity === "warning" ? "warning" : "error");
/** A validation with the latest Check models failures added, while they answer the same inputs; any edit drops them until the next check. */
function withProbe(S, v) {
  if (!S.probe?.problems.length || S.probe.key !== inputKey(S)) return v;
  const problems = [...(v.problems ?? []).filter((p) => p.code !== "model-unreachable"), ...S.probe.problems];
  return { ...v, problems, errors: problems.filter((p) => severity(p) === "error").length };
}
const errorsOf = (v) => (isNum(v?.errors) ? v.errors : (v?.problems ?? []).filter((p) => severity(p) === "error").length);
const warningsOf = (v) => (isNum(v?.warnings) ? v.warnings : (v?.problems ?? []).filter((p) => severity(p) === "warning").length);
/** "2 errors and 1 warning", or "". */
function problemCount(v) {
  const e = errorsOf(v);
  const w = warningsOf(v);
  return [e ? count(e, "error") : "", w ? count(w, "warning") : ""].filter(Boolean).join(" and ");
}
/** Whether Run may start, and why not: the latest answer covers the current inputs, has no errors, and selects runs. */
function gate(S) {
  if (S.launching) return { ok: false, why: t("runner.starting", "Starting…") };
  if (S.checking || S.vKey !== inputKey(S) || !S.v?.revision) return { ok: false, why: t("runner.checking", "Checking…") };
  const e = errorsOf(S.v);
  const only = (code) => e && (S.v.problems ?? []).every((p) => severity(p) !== "error" || p.code === code);
  if (only("nothing-to-retry")) return { ok: false, why: t("runner.nothingToRetry", "Nothing to retry: every run is done") };
  if (only("no-runs") || (!e && !launchRuns(S))) return { ok: false, why: t("runner.noRuns", "No runs match the selection") };
  if (e) return { ok: false, why: e === 1 ? t("runner.fix1", "Fix 1 error to run") : tf("runner.fixN", "Fix {n} errors to run", { n: e }) };
  return { ok: true };
}

// ---- drawing ----
function page(S, env) {
  const { v } = S;
  shown = null;
  const d = v.doc;
  const problems = v.problems ?? [];
  const errs = problems.filter((p) => severity(p) === "error");
  const nErr = errorsOf(v);
  const nWarn = warningsOf(v);
  const dirty = S.saved === null || S.text !== S.saved;
  const name = d?.name ?? "untitled";
  const runs = v.plan?.runs ?? 0;
  const parallel = isNum(S.exec.parallel) ? S.exec.parallel : Number(d?.parallel ?? 0);
  // The server's estimate covers the selected runs at this parallel.
  const estCost = v.estimate?.cost_usd ?? null;
  const estWall = v.estimate?.wall_ms ?? null;
  const subjLabels = [...new Set([...asList(d?.defaults?.subjects), ...(Array.isArray(d?.tests) ? d.tests : []).flatMap((x) => asList(x?.subjects))].map(labelOf))];
  for (const l of subjLabels) color(l);
  const liveP = S.live?.runs?.length ? liveProgress(S.live.runs) : null;

  const warnText = nWarn ? html`; ${count(nWarn, "warning")} ${nWarn === 1 ? "does" : "do"} not hold it` : "";
  const pl = v.plan ?? {};
  const takeaway = nErr
    ? html`<b>${count(nErr, "error")}</b> ${nErr === 1 ? "holds" : "hold"} the run: ${errs.slice(0, 3).map((p, i) => html`${i ? "; " : ""}${clip(p.message.split("\n")[0], 90)}`)}${errs.length > 3 ? "; …" : ""}${nWarn ? html` · ${count(nWarn, "warning")}` : ""}.`
    : S.from
      ? html`${S.from.mode === "retry" ? t("action.retry", "Retry") : t("action.rerun", "Rerun")}: <b>${planText(S.from.mode, pl)}</b>${warnText}.`
      : html`Ready: <b>${count(runs, "run")}</b> selected${v.estimate?.basis ? html`, estimated from ${count(v.estimate.basis, "past run")}` : ""}${warnText}.`;
  const plan = S.from?.mode === "retry"
    ? [
        { k: t("plan.again", "Again"), def: "again", v: pl.again ?? 0, small: `of ${pl.total ?? 0}` },
        { k: t("plan.rejudged", "Re-judged"), def: "rejudged", v: pl.rejudged ?? 0 },
        { k: t("plan.kept", "Kept"), def: "kept", v: pl.kept ?? 0 },
        { k: t("plan.dropped", "Dropped"), def: "dropped", v: pl.dropped ? html`<span class="crim">${pl.dropped}</span>` : 0 },
      ]
    : [{ k: S.from ? t("action.rerun", "Rerun") : t("runner.planned", "Planned"), def: S.from ? "rerun" : "planned", v: runs, small: runs === 1 ? t("word.run", "run") : t("word.runs", "runs") }];
  const stats = statline([
    ...plan,
    { ...costStat(t("runner.estCost", "Estimated cost"), estCost, v.estimate?.subject_cost_usd ?? null, v.estimate?.judge_cost_usd ?? null), def: "estCost", small: v.estimate?.basis ? "" : "no history" },
    { k: t("runner.estWall", "Estimated wall"), def: "estWall", v: isNum(estWall) ? duration(estWall) : "—", small: `at parallel ${parallel || 1}` },
    { k: t("runner.problems", "Problems"), def: "problems", v: counts(nErr, nWarn), style: "font-size:19px" },
    ...(S.from ? [] : [{ k: t("stat.live", "Live now"), def: "live", v: liveP ? html`<span class="crim">${liveP.finished}</span>` : t("phrase.none", "none"), small: liveP ? `of ${liveP.total} · ${S.liveRef.split("/")[1]}` : "" }]),
  ]);

  const meta = S.from
    ? html`${S.from.mode === "retry" ? "results go back into the same folder: runs that are done and unchanged are kept" : "results go to a new folder; the original stays as it is"} · edits here apply to this ${S.from.mode} only${S.source ? html`, unless you also save them to <span class="mono">${S.source}</span>` : ""} · the server checks every change`
    : html`<span class="mono">${S.path ?? "a new file, not saved yet"}</span> · the sheet and the source are one document — edit either, both move · the server checks every change, and only a clean check can run`;
  let left;
  if (S.panel?.kind === "subject") left = subjectEditor(S, env);
  else if (S.panel?.kind === "catalog") left = catalogue(S, env);
  else if (S.panel?.kind === "test") left = testEditor(S, env);
  else left = sheetAndSource(S, env);

  const [fexp, fts] = S.from?.ref.split("/") ?? [];
  const head = S.from
    ? { kicker: S.from.mode === "retry" ? t("action.retry", "Retry") : t("action.rerun", "Rerun"), title: html`${S.from.mode === "retry" ? t("action.editRetry", "Edit and retry") : t("action.editRerun", "Edit and rerun")} — <a href="${base()}/e/${S.from.ref}">${fexp} · ${stampLabel(fts)}</a>` }
    : { kicker: t("runner.kicker", "Run"), title: html`${t("runner.compose", "Compose")} — ${name}` };
  return html`${header({ ...head, meta, takeaway })}${stats}
<div class="grid">
<div style="grid-column:span 8;min-width:0">${left}
${saveBar(S, dirty, nErr)}</div>
<div style="grid-column:span 4;min-width:0">${executeRail(S, env, { runs, estCost, estWall, parallel, subjLabels, dirty })}${liveFig(S)}</div>
</div>`;
}

/** "2 errors · 1 warning", errors red, warnings amber; "no problems" when clean. */
function counts(nErr, nWarn) {
  if (!nErr && !nWarn) return html`<span class="counts"><span class="ok">${t("runner.clean", "no problems")}</span></span>`;
  return html`<span class="counts">${nErr ? html`<span class="e">${count(nErr, "error")}</span>` : count(0, "error")} · ${nWarn ? html`<span class="w">${count(nWarn, "warning")}</span>` : count(0, "warning")}</span>`;
}

function saveBar(S, dirty, nErr) {
  const note = S.note ? html`<span class="small ${S.note.bad ? "neg" : "pos"}">${S.note.msg}</span>` : null;
  if (S.from) {
    // From mode: Revert goes back to the snapshot; the file changes only with the box ticked, at launch.
    const what = S.from.mode === "retry" ? "retry" : "rerun";
    return html`<div class="savebar">${note ?? html`<span class="small">${dirty ? `Edited; these edits apply to this ${what}.` : `The snapshot of ${S.from.ref}, as it ran.`}</span>`}
${S.source ? html`<label class="small check"><input type="checkbox" data-act="also-save"${S.alsoSave ? " checked" : ""}> ${tf("runner.alsoSave", "Also save these edits to {file}", { file: S.source })}</label>` : ""}
<button class="btn ghost" data-act="revert"${dirty ? "" : " disabled"}>${t("runner.revertSnapshot", "Revert to the snapshot")}</button></div>`;
  }
  // Saving with errors is allowed (a draft); the button says what it saves.
  const save = `${S.path ? "Save" : "Save file"}${nErr ? ` (${count(nErr, "error")})` : ""}`;
  return html`<div class="savebar">${note ?? html`<span class="small">${dirty ? (S.path ? "Unsaved changes." : "Not saved yet.") : "Saved; the file and the sheet agree."}</span>`}
${S.path === null ? html`<span class="newpath"><span class="small">Save as</span><input data-exec="newPath" value="${S.newPath}" spellcheck="false"></span>` : ""}
${S.path !== null ? html`<button class="btn ghost" data-act="revert"${dirty ? "" : " disabled"}>Revert</button>` : ""}<button class="btn" data-act="save"${dirty ? "" : " disabled"}>${save}</button></div>`;
}

/** Problems whose path is `p` or lies under it. */
function under(problems, p) {
  return problems.filter((x) => x.path === p || x.path.startsWith(`${p}.`) || x.path.startsWith(`${p}[`));
}

/** " err" when any problem is an error, " warn" when all are warnings, else "". */
function sevClass(list) {
  return list.some((p) => severity(p) === "error") ? " err" : list.length ? " warn" : "";
}

/** The messages under a control: errors first; the line link opens the source there. Records each on the sheet's tally. */
function proofs(list) {
  for (const p of list) shown?.add(problemKey(p));
  return sortProblems(list).map((p) => html`<span class="proof${severity(p) === "warning" ? " warn" : ""}">${p.message}${isNum(p.line) ? html` <button class="linkbtn quiet small" data-act="focus-problem" data-line="${p.line}">(line ${p.line})</button>` : ""}</span>`);
}

const sortProblems = (list) => [...list].sort((a, b) => (severity(a) === "error" ? 0 : 1) - (severity(b) === "error" ? 0 : 1));

/**
 * Where a problem shows in the sheet. The server names the resolved test (`tests[1].subjects[0].model`);
 * a test without its own subjects or judges shows them from the defaults, so the problem goes there.
 */
function sheetPath(doc, path) {
  const m = /^tests\[(\d+)\]\.(subjects|judges)(.*)$/.exec(path);
  if (!m) return path;
  const tst = doc?.tests?.[Number(m[1])];
  return tst && typeof tst === "object" && !(m[2] in tst) ? `defaults.${m[2]}${m[3]}` : path;
}

/** The problems with sheet paths; one inherited problem reported for several tests shows once. */
function sheetProblems(v) {
  const seen = new Set();
  return (v.problems ?? []).map((p) => ({ ...p, path: sheetPath(v.doc, p.path) })).filter((p) => {
    const k = `${p.path}\u0000${p.message}`;
    return !seen.has(k) && seen.add(k);
  });
}

/** At most n characters, cut at a word, with an ellipsis. */
function clip(s, n) {
  return s.length <= n ? s : `${s.slice(0, s.lastIndexOf(" ", n) > n / 2 ? s.lastIndexOf(" ", n) : n)}…`;
}

function sheetAndSource(S, env) {
  const { v } = S;
  const problems = v.problems ?? [];
  const nErr = errorsOf(v);
  const nWarn = warningsOf(v);
  const state = S.checking ? html`<span id="vstate" class="small muted" style="margin-left:auto;align-self:center">checking…</span>` : html`<span id="vstate" style="margin-left:auto;align-self:center" class="small">${counts(nErr, nWarn)}</span>`;
  const tabs = html`<div class="tabs"><button class="${S.tab === "sheet" ? "active" : ""}" data-act="tab" data-v="sheet">${t("runner.sheet", "Sheet")}</button><button class="${S.tab === "source" ? "active" : ""}" data-act="tab" data-v="source">${t("runner.source", "Source · YAML")}</button>${state}</div>`;
  const body = S.tab === "source" ? sourceView(S) : sheetView(S, env);
  const group = (sev, key, label) => {
    const ps = problems.filter((p) => severity(p) === sev);
    return ps.length
      ? html`<div class="grp">${defLabel(key, `${label} · ${ps.length}`)}</div>${ps.map((p) => html`<div class="proof go${sev === "warning" ? " warn" : ""}" data-act="focus-problem" data-path="${p.path}"${isNum(p.line) ? html` data-line="${p.line}"` : ""} title="${S.tab === "source" ? "go to the line" : "go to the field"}">${p.path ? html`<span class="mono small">${p.path}</span> — ` : ""}${p.message}${isNum(p.line) ? html` <span class="small">(line ${p.line})</span>` : ""}</div>`)}`
      : "";
  };
  const list = problems.length ? html`<div class="plist">${group("error", "errors", t("runner.errors", "Errors"))}${group("warning", "warnings", t("runner.warnings", "Warnings"))}</div>` : "";
  return html`${tabs}${body}${list}`;
}

function sourceView(S) {
  const lines = S.text.split("\n");
  const at = new Map();
  for (const p of sortProblems(S.v.problems ?? [])) if (isNum(p.line)) at.set(p.line, [...(at.get(p.line) ?? []), p]);
  const cls = (n) => (at.has(n) ? (at.get(n).some((p) => severity(p) === "error") ? "bad" : "warn") : "");
  const mark = (p) => `${severity(p) === "error" ? "✗" : "!"} ${esc(p.message)}`;
  // The message sits after the line's text in the backdrop, which mirrors the text in transparent ink.
  const msgLen = (n) => at.get(n).reduce((a, p) => a + p.message.length + 5, 0);
  const size = sourceSize(lines, Math.max(0, ...lines.map((l, i) => (at.has(i + 1) ? l.length + 3 + msgLen(i + 1) : 0))));
  return html`<div class="yed"><div class="gut">${lines.map((_, i) => (at.has(i + 1) ? html`<span class="${cls(i + 1)}" data-tip="${at.get(i + 1).map(mark).join("<br>")}">${cls(i + 1) === "bad" ? "✗" : "!"}${i + 1}</span>` : html`<span>${i + 1}</span>`))}</div><div class="area"><div class="back">${lines.map((l, i) => html`<span class="${cls(i + 1)}">${at.has(i + 1) ? html`${l}<span class="msg">${at.get(i + 1).map((p) => `${severity(p) === "error" ? "✗" : "!"} ${p.message}`).join(" · ")}</span>` : " "}</span>`)}</div><textarea id="yaml" spellcheck="false" wrap="off" style="height:${size.h};width:${size.w}">${S.text}</textarea></div></div>
<div class="small" style="margin-top:8px">Edits here are checked as you type; the sheet follows once the YAML parses. ✗ marks a line with an error, ! a warning.</div>`;
}

/** A control's problems: `problems` is a list (the test editor: the path and under it) or the sheet's anchor lookup. */
function pick(problems, path) {
  return typeof problems === "function" ? problems(path) : under(problems, path);
}

/** A sheet input bound to a doc path; inherited values show as an italic placeholder. */
function field(S, label, path, { type = "text", span = 1, inherit, problems, hint } = {}) {
  const val = getAt(S.v.doc, path);
  const own = val !== undefined && val !== null;
  const ps = pick(problems, path);
  const reset = own && inherit !== undefined && path.startsWith("tests[");
  return html`<div class="field${sevClass(ps)}${own ? "" : " inh"}" data-anchor="${path}" style="${span > 1 ? `grid-column:span ${span}` : ""}"><span class="k">${label}${reset ? html`<button class="linkbtn reset" data-act="unset" data-path="${path}" title="back to the default">reset</button><span class="dag">†</span>` : ""}</span><input data-path="${path}" data-type="${type}"${type === "number" ? ' inputmode="decimal"' : ""} data-optional="1" value="${own ? val : ""}" placeholder="${inherit ?? ""}" spellcheck="false">${hint ? html`<span class="hint">${hint}</span>` : ""}${proofs(ps)}</div>`;
}

/**
 * A choice bound to a doc path. `unset` names the choice that removes the key (the inherited
 * value, e.g. "inherit" on a test or "auto" for the judge sandbox); `inherit` says what it means.
 */
function toggle(S, label, path, options, inherit, problems, unset = null) {
  const val = getAt(S.v.doc, path);
  const ps = pick(problems, path);
  const override = val !== undefined && path.startsWith("tests[");
  // With an unset choice (auto, inherit), the hint names what unset means; without one it names the default.
  return html`<div class="field${sevClass(ps)}" data-anchor="${path}"><span class="k">${label}${override ? html`<span class="dag">†</span>` : ""}</span><span class="toggle">${unset ? html`<button class="${val === undefined ? "on" : ""}" data-act="unset" data-path="${path}">${unset} (${inherit})</button> / ` : ""}${options.map((o, i) => html`${i ? " / " : ""}<button class="${val === o ? "on" : ""}" data-act="set" data-path="${path}" data-v="${o}">${o}</button>`)}${!unset && val === undefined ? html`<span class="inh">${inherit}</span>` : ""}</span>${proofs(ps)}</div>`;
}

function subjectRows(S, env, listPath, list, problems, { judge = false, noun = judge ? "a judge" : "a subject" } = {}) {
  const ix = (i) => `${listPath}[${i}]`;
  return html`<table class="bt"><thead><tr><th>Label</th><th>Harness</th><th>Model</th><th>Agent</th><th>Thinking</th><th></th></tr></thead><tbody>${list.map((s, i) => {
    const ps = pick(problems, ix(i));
    const bad = (k) => under(ps, `${ix(i)}.${k}`);
    const cell = (k, body) => html`<td class="${bad(k).length ? (sevClass(bad(k)) === " err" ? "neg" : "warnc") : ""}">${body}</td>`;
    const label = labelOf(s);
    const info = { harness: s?.harness, model: s?.model, agent: s?.agent && s.agent !== "none" ? { name: s.agent } : null, thinking: s?.thinking };
    // `{ label: x }` alone names a subject of the same test (a role played by that subject in every run).
    if (s && typeof s === "object" && Object.keys(s).length === 1 && typeof s.label === "string") {
      return html`<tr data-anchor="${ix(i)}"><td style="white-space:nowrap"><b>${s.label}</b></td><td colspan="4" class="small${ps.length ? " neg" : ""}">the test's subject <b>${s.label}</b>, in every run</td><td class="nowrap"><button class="linkbtn quiet" data-act="remove-subject" data-list="${listPath}" data-i="${i}">remove</button></td></tr>${ps.length ? html`<tr><td></td><td colspan="5" style="border-bottom:1px solid var(--rule-soft)">${proofs(ps)}</td></tr>` : ""}`;
    }
    return html`<tr data-anchor="${ix(i)}"><td style="white-space:nowrap">${judge ? "" : swatch(label, info)}<b>${label}</b>${s?.label ? "" : html` <span class="small muted">(default)</span>`}</td>${cell("harness", s?.harness ?? html`<span class="neg">—</span>`)}${cell("model", s?.model ? html`<span class="mono">${s.model}</span>` : html`<span class="zero">harness default</span>`)}${cell("agent", html`<span class="small">${s?.agent && s.agent !== "none" ? s.agent : "base agent (none)"}</span>`)}${cell("thinking", html`<span class="small">${s?.thinking ?? "—"}</span>`)}<td class="nowrap"><button class="linkbtn" data-act="edit-subject" data-list="${listPath}" data-i="${i}">edit</button> · <button class="linkbtn quiet" data-act="remove-subject" data-list="${listPath}" data-i="${i}">remove</button></td></tr>${ps.length ? html`<tr><td></td><td colspan="5" style="border-bottom:1px solid var(--rule-soft)">${proofs(ps)} <button class="linkbtn small" data-act="edit-subject" data-list="${listPath}" data-i="${i}">Open the editor.</button></td></tr>` : ""}`;
  })}</tbody></table><div style="margin-top:8px"><button class="linkbtn" data-act="add-subject" data-list="${listPath}">+ add ${noun}</button></div>`;
}

/** The places the sheet renders problems at: its controls, its tables and their rows, and the tests section. */
function sheetAnchors(d) {
  const out = new Set(["name", "description", "repeats", "parallel", "defaults.sandbox", "defaults.judge_sandbox", "defaults.image", "defaults.timeout_multiplier", "defaults.retries", "defaults.scoring", "defaults.subjects", "defaults.judges", "tests"]);
  asList(d?.defaults?.subjects).forEach((_, i) => out.add(`defaults.subjects[${i}]`));
  asList(d?.defaults?.judges).forEach((_, i) => out.add(`defaults.judges[${i}]`));
  if (Array.isArray(d?.tests)) d.tests.forEach((_, i) => out.add(`tests[${i}]`));
  return out;
}

/** The nearest rendered ancestor of a (sheet) path, or null: then it goes in "Not shown in the sheet". */
function placeOf(anchors, path) {
  const ks = String(path ?? "").split(/(?=[.[])/).filter(Boolean);
  for (let n = ks.length; n > 0; n--) {
    const p = ks.slice(0, n).join("");
    if (anchors.has(p)) return p;
  }
  return null;
}

/** Sheet problems by anchor, and the ones no anchor takes. */
function placement(d, problems) {
  const anchors = sheetAnchors(d);
  const by = new Map();
  const unshown = [];
  for (const p of problems) {
    const a = placeOf(anchors, p.path);
    if (a === null) unshown.push(p);
    else by.set(a, [...(by.get(a) ?? []), p]);
  }
  return { at: (a) => by.get(a) ?? [], unshown };
}

/** Keys of the problems the last sheet render showed (the dev check reads it); null outside the sheet. */
let shown = null;
const problemKey = (p) => `${p.path}\u0000${p.message}`;

function sheetView(S, env) {
  const d = S.v.doc;
  const problems = sheetProblems(S.v);
  if (!d || typeof d !== "object") return empty(html`The source is not a valid YAML mapping, so there is no sheet to show. <button class="linkbtn" data-act="tab" data-v="source">Fix it in the Source tab →</button>`);
  shown = new Set();
  const P = placement(d, problems);
  const at = P.at;
  const defaults = d.defaults ?? {};
  const hasComments = /^\s*#/m.test(S.text);
  const sc = defaults.scoring;
  const tests = Array.isArray(d.tests) ? d.tests : [];
  // An unknown key a rename would fix gets a rename button.
  const rename = (p) => {
    const m = /^(?:(defaults)\.)?([A-Za-z_][\w-]*)$/.exec(p.path);
    if (!m) return "";
    const known = m[1] ? DEFAULT_KEYS : TOP_KEYS;
    const near = known.includes(m[2]) ? null : closest(m[2], known);
    return near ? html` <button class="linkbtn small" data-act="rename-key" data-from="${p.path}" data-to="${m[1] ? `defaults.${near}` : near}">rename it to ${near}</button>` : "";
  };
  const unshown = P.unshown.length
    ? html`<div class="field${sevClass(P.unshown)} unshown" data-anchor=""><span class="k">${t("runner.unshown", "Not shown in the sheet")}</span>${sortProblems(P.unshown).map((p) => html`<div>${proofs([p])}${p.path ? html` <span class="mono small">${p.path}</span>` : ""}${rename(p)}${isNum(p.line) ? "" : html` <button class="linkbtn quiet small" data-act="tab" data-v="source">open the YAML</button>`}</div>`)}</div>`
    : "";
  const section = (anchor, title, sub, style) => {
    const ps = at(anchor);
    return html`<div class="figtitle${sevClass(ps)}" data-anchor="${anchor}" style="${style}">${title} <span class="small" style="text-transform:none;letter-spacing:0">${sub}</span></div>${ps.length ? html`<div class="secproofs">${proofs(ps)}${anchor === "tests" ? html` <button class="linkbtn" data-act="open-catalog">+ Add tests</button>` : ""}</div>` : ""}`;
  };
  return html`${hasComments ? html`<div class="small" style="margin:-6px 0 12px">The file has comments; editing the sheet rewrites the YAML without them.</div>` : ""}${unshown}
<div class="frow" style="margin-bottom:4px">${field(S, "Name", "name", { problems: at })}${field(S, "Description", "description", { span: 2, problems: at })}${field(S, "Repeats", "repeats", { type: "number", inherit: ENGINE.repeats, problems: at })}</div>
<div class="frow" style="margin-bottom:10px">
${field(S, "Parallel", "parallel", { type: "number", inherit: "0 — one at a time", problems: at })}
${toggle(S, "Sandbox", "defaults.sandbox", ["none", "docker"], "none (default)", at)}
${toggle(S, "Judge sandbox", "defaults.judge_sandbox", ["none", "docker"], "docker when it can", at, "auto")}
${field(S, "Image", "defaults.image", { inherit: ENGINE.image, problems: at })}
${field(S, "Timeout ×", "defaults.timeout_multiplier", { type: "number", inherit: ENGINE.timeout_multiplier, problems: at })}
${field(S, "Retries", "defaults.retries", { type: "number", inherit: ENGINE.retries, problems: at })}
<div class="field${sevClass(at("defaults.scoring"))}" data-anchor="defaults.scoring" style="grid-column:span 2"><span class="k">Scoring — checks · judge</span><span style="display:flex;gap:14px"><input data-path="defaults.scoring.checks" data-type="number" data-optional="1" value="${sc?.checks ?? ""}" placeholder="0.5" style="width:80px"><input data-path="defaults.scoring.judge" data-type="number" data-optional="1" value="${sc?.judge ?? ""}" placeholder="0.5" style="width:80px"></span>${proofs(at("defaults.scoring"))}</div>
</div>
${section("defaults.subjects", "Default subjects", "— each test runs once per subject", "margin:14px 0 8px")}
${subjectRows(S, env, "defaults.subjects", asList(defaults.subjects), at)}
${section("defaults.judges", html`Judges <span class="blind">${t("badge.blind", "blind")}</span>`, "— identities stripped before judging; several make a panel", "margin:20px 0 8px")}
${subjectRows(S, env, "defaults.judges", asList(defaults.judges), at, { judge: true })}
${section("tests", "Tests", "— ● enabled ○ disabled · † overrides the defaults, reset restores inheritance · names open the benchmark page", "margin:20px 0 8px")}
${testsTable(S, env, tests, defaults, at)}
<div style="margin-top:12px"><button class="btn ghost" data-act="open-catalog">+ Add tests — browse the catalogue</button></div>`;
}

function testsTable(S, env, tests, defaults, problems) {
  if (!tests.length) return empty(html`No tests yet. <button class="linkbtn" data-act="open-catalog">Browse the catalogue →</button>`);
  const inh = (x) => html`<span class="zero">${x}</span>`;
  const ovr = (x) => html`${x}<span class="dag">†</span>`;
  return html`<table class="bt"><thead><tr><th></th><th>Benchmark</th><th>Sandbox</th><th>Judge sb.</th><th class="num">Timeout</th><th>Overrides</th><th></th></tr></thead><tbody>${tests.map((tst, i) => {
    const ps = pick(problems, `tests[${i}]`);
    const id = String(tst?.benchmark ?? "");
    const known = env.bmById.has(id);
    const on = tst?.enabled !== false;
    const over = TEST_OVERRIDES.filter((k) => tst && k in tst);
    const sb = "sandbox" in (tst ?? {}) ? ovr(tst.sandbox) : inh(defaults.sandbox ?? ENGINE.sandbox);
    const jsb = "judge_sandbox" in (tst ?? {}) ? ovr(tst.judge_sandbox) : inh(defaults.judge_sandbox ?? ENGINE.judge_sandbox);
    const tm = "timeout_multiplier" in (tst ?? {}) ? ovr(`×${tst.timeout_multiplier}`) : inh(`×${defaults.timeout_multiplier ?? ENGINE.timeout_multiplier}`);
    const overText = over.length ? ovr(over.map((k) => (k === "subjects" ? `subjects: ${asList(tst.subjects).map(labelOf).join(", ")}` : k === "roles" ? `roles: ${Object.keys(tst.roles ?? {}).join(", ")}` : k === "timeout_multiplier" ? `timeout ×${tst[k]}` : k)).join(", ")) : inh("inherits");
    const near = known ? null : closest(id, [...env.bmById.keys()]);
    return html`<tr class="${on ? "" : "off"}${ps.length ? (sevClass(ps) === " err" ? " rowerr" : " rowwarn") : ""}" data-anchor="tests[${i}]"><td style="text-align:center"><button class="ena ${on ? "ok" : "zero"}" data-act="toggle-enabled" data-i="${i}" title="${on ? "enabled — click to disable" : "disabled — click to enable"}">${on ? "●" : "○"}</button></td><td>${known ? html`<a class="bm" href="${bmHref(id)}">${id}</a>` : html`<span class="neg"><b>${id || "(no benchmark)"}</b></span>`}</td><td>${sb}</td><td>${jsb}</td><td class="num">${tm}</td><td class="small">${overText}</td><td class="nowrap">${over.length ? html`<button class="linkbtn" data-act="reset-test" data-i="${i}">reset</button> · ` : ""}<button class="linkbtn" data-act="edit-test" data-i="${i}">edit</button> · <button class="linkbtn quiet" data-act="remove-test" data-i="${i}">remove</button></td></tr>${ps.length ? html`<tr><td></td><td colspan="6" style="border-bottom:1px solid var(--rule-soft)">${proofs(ps)}${!known && near ? html`<span class="proof warn">closest benchmark: <a class="bm" href="${bmHref(near)}">${near}</a></span>` : ""}</td></tr>` : ""}`;
  })}</tbody></table>`;
}

function testEditor(S, env) {
  const d = S.v.doc ?? {};
  const i = S.panel.i;
  const tst = d.tests?.[i];
  if (!tst) return empty(html`That test is gone. <button class="linkbtn" data-act="panel-close">Back to the sheet</button>`);
  const problems = S.v.problems ?? [];
  const p = `tests[${i}]`;
  const defaults = d.defaults ?? {};
  const list = (key, judge) => {
    const own = key in tst;
    const from = `defaults.${key}`;
    return own
      ? html`${subjectRows(S, env, `${p}.${key}`, asList(tst[key]), problems, { judge })}<div class="small" style="margin-top:6px">This test has its own ${key}<span class="dag">†</span>. <button class="linkbtn" data-act="use-defaults" data-path="${p}.${key}">Use the defaults instead</button></div>`
      : html`<div class="small">Inherits ${count(asList(defaults[key]).length, judge ? "judge" : "subject")}: ${asList(defaults[key]).map(labelOf).join(", ") || "none"}. <button class="linkbtn" data-act="override-list" data-path="${p}.${key}" data-from="${from}">Give this test its own ${key}</button></div>`;
  };
  const bm = env.bmById.get(String(tst.benchmark));
  return html`<div class="fig" data-anchor="${p}"><div class="figtitle">Test editor — ${p}</div><div class="figsub">${bm ? html`<a class="bm" href="${bmHref(bm.id)}">${bm.id}</a> · ${bm.title}` : html`<span class="neg">${tst.benchmark}</span> is not in the catalogue`} · empty fields inherit the defaults</div>
<div class="frow" style="margin-top:12px">${field(S, "Benchmark", `${p}.benchmark`, { span: 2, problems })}
<div class="field"><span class="k">Enabled</span><span class="toggle"><button class="${tst.enabled !== false ? "on" : ""}" data-act="unset" data-path="${p}.enabled">yes</button> / <button class="${tst.enabled === false ? "on" : ""}" data-act="set" data-type="bool" data-path="${p}.enabled" data-v="false">no</button></span></div>
${field(S, "Repeats", `${p}.repeats`, { type: "number", inherit: d.repeats ?? ENGINE.repeats, problems })}</div>
<div class="frow">${toggle(S, "Sandbox", `${p}.sandbox`, ["none", "docker"], `${defaults.sandbox ?? ENGINE.sandbox}`, problems, "inherit")}${toggle(S, "Judge sandbox", `${p}.judge_sandbox`, ["none", "docker"], `${defaults.judge_sandbox ?? ENGINE.judge_sandbox}`, problems, "inherit")}${field(S, "Timeout ×", `${p}.timeout_multiplier`, { type: "number", inherit: defaults.timeout_multiplier ?? ENGINE.timeout_multiplier, problems })}${field(S, "Retries", `${p}.retries`, { type: "number", inherit: defaults.retries ?? ENGINE.retries, problems })}</div>
<div class="frow">${field(S, "Image", `${p}.image`, { span: 2, inherit: defaults.image ?? bm?.sandbox_image ?? ENGINE.image, problems })}</div>
<div class="figtitle" style="margin:14px 0 8px">Subjects</div>${list("subjects", false)}
<div class="figtitle" style="margin:18px 0 8px">Judges</div>${list("judges", true)}
${rolesSection(S, env, tst, p, bm, defaults, problems)}
${proofs(problems.filter((x) => x.path === p))}
<div style="display:flex;gap:14px;margin-top:18px"><button class="btn" data-act="panel-close">Done</button></div></div>`;
}

/**
 * The test's roles: for a benchmark with steps, who plays each role after the first. The first
 * step's role is the subjects; a later role is played by its own subject (or list, one after the
 * other) in every run. Problems at `<test>.roles.<role>` show on that role.
 */
function rolesSection(S, env, tst, p, bm, defaults, problems) {
  const steps = (bm?.steps ?? []).map((s) => s.role);
  const first = steps[0];
  const later = [...new Set(steps.slice(1).filter((r) => r !== first))];
  const own = "roles" in tst && tst.roles && typeof tst.roles === "object";
  const roles = own ? tst.roles : defaults.roles && typeof defaults.roles === "object" ? defaults.roles : {};
  const extra = own ? Object.keys(tst.roles).filter((r) => !later.includes(r)) : [];
  if (!later.length && !extra.length && !under(problems, `${p}.roles`).length) return "";
  const inherited = !own && Object.keys(roles).length > 0;
  const subjects = asList(tst.subjects ?? defaults.subjects).map(labelOf);
  const rolePath = (r) => `${p}.roles.${r}`;
  const role = (r) => {
    const list = asList(roles[r]);
    const at = rolePath(r);
    const ps = under(problems, at);
    const mine = problems.filter((x) => x.path === at);
    const users = list.filter((s) => s && Object.keys(s).length === 1 && typeof s.label === "string").map((s) => s.label);
    const head = list.length ? html`${count(list.length, "subject")}${list.length > 1 ? " — one after the other" : ""}` : html`<span class="neg">${t("runner.roleNeeds", "needs a subject")}</span>`;
    const body = inherited
      ? html`<div class="small">${list.map(labelOf).join(", ")} <span class="zero">(from defaults.roles)</span></div>`
      : html`${list.length ? subjectRows(S, env, at, list, problems, { noun: `a ${r}` }) : html`<div><button class="linkbtn" data-act="add-subject" data-list="${at}">+ add a ${r}</button></div>`}
<div class="small" style="margin-top:6px">${subjects.filter((l) => !users.includes(l)).map((l, k) => html`${k ? " · " : ""}<button class="linkbtn" data-act="role-use" data-list="${at}" data-label="${l}">use ${l}</button>`)}${subjects.length ? html` <span class="zero">— the same subject in every run</span>` : ""}</div>`;
    return html`<div class="field role${sevClass(ps)}" data-anchor="${at}"><span class="k">${r} <span style="text-transform:none;letter-spacing:0" class="small">— ${head}</span></span>${proofs(mine)}${body}</div>`;
  };
  const stray = (r) => html`<div class="field role${sevClass(under(problems, rolePath(r)))}" data-anchor="${rolePath(r)}"><span class="k">${r}</span>${proofs(under(problems, rolePath(r)))}<div class="small">${later.length ? `not a later role of this benchmark (its later roles: ${later.join(", ")})` : "this benchmark has one step, so it has no other roles"} · <button class="linkbtn" data-act="role-unset" data-path="${rolePath(r)}">remove ${r}</button></div></div>`;
  return html`<div class="figtitle" style="margin:18px 0 6px" data-anchor="${p}.roles">Roles <span class="small" style="text-transform:none;letter-spacing:0">— steps: ${steps.join(" → ")}</span></div>
<div class="small" style="margin-bottom:10px">${first ? tf("runner.rolesWhy", "{first} is played by the subjects; each later role needs its own subject, the same for every subject run, so only the {first} differs.", { first }) : ""}${inherited ? html` These come from <span class="mono">defaults.roles</span>. <button class="linkbtn" data-act="override-list" data-path="${p}.roles" data-from="defaults.roles">Give this test its own roles</button>` : own && defaults.roles ? html` This test's roles replace <span class="mono">defaults.roles</span>. <button class="linkbtn" data-act="use-defaults" data-path="${p}.roles">Use the defaults instead</button>` : ""}</div>
${proofs(problems.filter((x) => x.path === `${p}.roles`))}
${later.map(role)}${extra.map(stray)}`;
}

function subjectEditor(S, env) {
  const p = S.panel;
  const dr = S.draft;
  const ml = env.models.get(dr.harness);
  const list = ml?.models ?? [];
  const q = dr.model.trim().toLowerCase();
  const matching = list.filter((m) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  // Nothing matches what is typed (a misspelling): show the whole list, the closest first.
  const near0 = matching.length ? null : closest(dr.model, list.map((m) => m.id));
  const shown = (matching.length ? matching : [...list].sort((a, b) => (b.id === near0) - (a.id === near0))).slice(0, 40);
  const listed = !dr.model || !list.length || list.some((m) => m.id === dr.model);
  const near = !listed ? closest(dr.model, list.map((m) => m.id)) : null;
  const model = list.find((m) => m.id === dr.model);
  const thinkingLevels = model?.thinking ?? [...new Set(list.flatMap((m) => m.thinking ?? []))];
  const ags = env.agents.get(dr.harness) ?? [];
  const where = p.i === null ? `${p.list} · new` : `${p.list}[${p.i}]`;
  const hInfo = env.harnesses.find((h) => h.harness === dr.harness);
  return html`<div class="grid" style="grid-template-columns:minmax(0,5fr) minmax(0,3fr)"><div class="fig"><div class="figtitle">${p.judge ? "Judge" : "Subject"} editor — ${where}</div><div class="figsub">every list below is read from the harness${listed ? "" : html`; <span class="neg">\`${dr.model}\` is not in it</span>`}</div>
<div class="field"><span class="k">Harness</span><select data-subj="harness">${env.harnesses.map((h) => html`<option value="${h.harness}"${h.harness === dr.harness ? " selected" : ""}>${h.harness}${h.installed ? (/\d+(\.\d+)+/.exec(h.version ?? "") ? ` — ${/\d+(\.\d+)+/.exec(h.version)[0]}` : "") : " — not installed"}</option>`)}</select><span class="hint">${hInfo && !hInfo.installed ? html`<span class="neg">${dr.harness} is not on PATH here</span> · ` : ""}switching the harness replaces the model, agent, and thinking lists below</span></div>
${dr.harness === "command"
    ? html`<div class="field"><span class="k">Command</span><input data-subj="command" value="${dr.command}" placeholder="my-agent --model {model} {prompt_file}" spellcheck="false"><span class="hint">argv split on spaces; placeholders {model} {prompt} {prompt_file} {workdir} {run_dir}</span></div>`
    : html`<div class="field combo${listed ? "" : " err"}"><span class="k">Model</span><input data-subj="model" value="${dr.model}" placeholder="the harness default" autocomplete="off" spellcheck="false">${!listed ? html`<span class="proof">\`${dr.harness}\` reports no model \`${dr.model}\`${near ? html` — closest: <button class="linkbtn" data-act="combo-pick" data-v="${near}">${near}</button>` : ""}</span>` : ""}
${S.combo ? html`<div class="listopen">${shown.length ? shown.map((m, k) => html`<div class="opt${m.id === dr.model || (k === 0 && !listed && m.id === near) ? " hov" : ""}" data-act="combo-pick" data-v="${m.id}" title="${m.name}${m.thinking ? ` · thinking ${m.thinking.join("/")}` : ""}"><span class="pt">${m.id === dr.model || (k === 0 && !listed && m.id === near) ? "☞" : ""}</span><span class="mono">${m.id}</span><span class="nm">${m.name !== m.id ? m.name.replace(/\s*\(.*\)$/, "") : ""}${m.context_window ? ` · ${Math.round(m.context_window / 1000)}k` : ""}</span></div>`) : html`<div class="opt"><span class="pt"></span><span class="small">${list.length ? "no model matches" : ml?.error ? `the listing failed: ${ml.error}` : "this harness lists no models"}</span></div>`}<div class="cap">${list.length} models reported by <span class="mono">${dr.harness}</span>${ml?.cached ? " · cached listing" : " · read just now"}${list.length > shown.length ? ` · showing ${shown.length}, type to filter` : ""}</div></div>` : ""}</div>`}
<div class="field"><span class="k">Agent</span><select data-subj="agent">${ags.map((a) => html`<option value="${a.id}"${a.id === dr.agent ? " selected" : ""}>${a.id === "none" ? "base agent (none)" : a.id}${a.source !== "base" && a.source !== "user" ? ` (${a.source})` : ""}</option>`)}${dr.agent && !ags.some((a) => a.id === dr.agent) ? html`<option value="${dr.agent}" selected>${dr.agent} (a file path)</option>` : ""}</select><span class="hint">installed agents of <span class="mono">${dr.harness}</span>, after the base agent</span></div>
<div class="field"><span class="k">Thinking</span><select data-subj="thinking"><option value="">harness default</option>${thinkingLevels.map((x) => html`<option value="${x}"${x === dr.thinking ? " selected" : ""}>${x}</option>`)}${dr.thinking && !thinkingLevels.includes(dr.thinking) ? html`<option value="${dr.thinking}" selected>${dr.thinking} (not listed)</option>` : ""}</select><span class="hint">${model ? html`levels <span class="mono">${model.id}</span> supports` : "levels the harness reports"}</span></div>
<div class="field"><span class="k">Label</span><input data-subj="label" value="${dr.label}" placeholder="${defaultLabel({ harness: dr.harness, model: dr.model || null, agent: dr.agent, command: dr.command ? dr.command.split(/\s+/) : null })}" spellcheck="false"><span class="hint">short name in results and charts; empty takes the default shown</span></div>
<div class="field"><span class="k">Extra arguments</span><input data-subj="args" value="${dr.args}" placeholder="none" spellcheck="false"></div>
<div style="display:flex;gap:14px;margin-top:16px"><button class="btn ghost" data-act="panel-close">Cancel</button><button class="btn" data-act="subj-save">Save ${p.judge ? "judge" : "subject"}</button></div></div>
<div class="fig"><div class="figtitle">What the harness offers</div><div class="figsub">${dr.harness}${hInfo?.binary ? html` · <span class="mono">${hInfo.binary}</span>` : ""}</div><table class="bt"><tbody><tr><td class="small">Models</td><td>${list.length}</td></tr><tr><td class="small">Agents</td><td>${ags.length}</td></tr><tr><td class="small">Thinking</td><td class="small">${thinkingLevels.join(" · ") || "—"}</td></tr></tbody></table></div></div>`;
}

function catalogue(S, env) {
  const inFile = new Set((Array.isArray(S.v.doc?.tests) ? S.v.doc.tests : []).map((x) => x?.benchmark));
  const all = env.catalog.benchmarks;
  const areas = [...new Set(all.map((b) => b.area))];
  const area = S.cat.area ?? areas[0];
  const levels = [...new Set(all.filter((b) => b.area === area).map((b) => b.level))];
  const level = S.cat.level && levels.includes(S.cat.level) ? S.cat.level : levels[0];
  const shown = all.filter((b) => b.area === area && b.level === level);
  const n = S.cat.picked.size;
  return html`<div class="fig"><div class="figtitle">Add tests — the catalogue</div><div class="figsub">area → level → benchmark · title, tags, and the README's first line · ids open the benchmark page${env.catalog.errors?.length ? html` · <span class="neg">${count(env.catalog.errors.length, "broken benchmark")} not listed</span>` : ""}</div>
<div class="cat"><div class="col">${areas.map((a) => html`<div class="it${a === area ? " sel" : ""}" data-act="cat-area" data-v="${a}"><span>${a}</span><span class="n">${all.filter((b) => b.area === a).length}</span></div>`)}</div>
<div class="col">${levels.map((l) => html`<div class="it${l === level ? " sel" : ""}" data-act="cat-level" data-v="${l}"><span>${l}</span><span class="n">${all.filter((b) => b.area === area && b.level === l).length}</span></div>`)}</div>
<div class="col">${shown.map((b) => {
    const there = inFile.has(b.id);
    const on = S.cat.picked.has(b.id);
    return html`<div class="bo${there ? " dis" : ""}">${there ? html`<span class="bx off" title="already in the file">✓</span>` : html`<button class="bx${on ? "" : " off"}" data-act="cat-pick" data-v="${b.id}" aria-pressed="${on}">${on ? "☑" : "☐"}</button>`}<div><b style="font-size:13px" class="mono"><a class="bm" href="${bmHref(b.id)}">${b.id}</a></b>${there ? html` <span class="small">in the file</span>` : ""}<br>${b.title}<div class="meta2">${b.summary}</div><div class="small" style="margin-top:3px;letter-spacing:.08em;text-transform:uppercase">${b.tags.join(" · ")}${b.steps.length > 1 ? ` · ${b.steps.map((s) => s.role).join(" → ")}` : ""}</div></div></div>`;
  })}</div></div>
<div style="display:flex;align-items:center;margin-top:16px;gap:16px"><span class="small"><b>${n} selected</b>${n ? html` (${[...S.cat.picked].join(", ")})` : ""} — added tests inherit every default until overridden</span><button class="btn ghost" style="margin-left:auto" data-act="panel-close">Cancel</button><button class="btn" data-act="cat-add"${n ? "" : " disabled"}>Add ${count(n, "test")}</button></div></div>`;
}

function executeRail(S, env, { runs, estCost, estWall, parallel, subjLabels, dirty }) {
  const d = S.v.doc ?? {};
  const ids = (Array.isArray(d.tests) ? d.tests : []).map((x) => String(x?.benchmark ?? "")).filter(Boolean);
  const areas = [...new Set(ids.map((x) => x.split("/")[0]))];
  const levels = [...new Set(ids.map((x) => x.split("/")[1]))].sort((a, b) => levelRank(a) - levelRank(b));
  const tags = [...new Set(ids.flatMap((x) => env.bmById.get(x)?.tags ?? []))].sort();
  const g = gate(S);
  const n = launchRuns(S);
  const label = !g.ok ? g.why : S.from ? `${S.from.mode === "retry" ? t("action.retry", "Retry") : t("action.rerun", "Rerun")} ${count(n, "run")}` : dirty ? `Save, then run — ${count(runs, "run")}` : `Run — ${count(runs, "run")}`;
  const chips = (set, values, render = (x) => x) => html`<span class="chips${S.exec[set].size ? "" : " all"}">${values.map((x) => html`<button class="${S.exec[set].has(x) ? "on" : ""}" data-act="chip" data-set="${set}" data-v="${x}">${render(x)}</button>`)}</span>`;
  return fig({
    title: t("runner.execute", "Execute"),
    body: html`<div class="frow" style="grid-template-columns:1fr 1fr;margin-top:10px">
<div class="field"><span class="k">Area</span><select data-exec="area"><option value="">all areas</option>${areas.map((a) => html`<option${S.exec.area === a ? " selected" : ""}>${a}</option>`)}</select></div>
<div class="field"><span class="k">Levels</span>${levels.length ? chips("levels", levels) : html`<span class="small">—</span>`}<span class="hint">none picked = every level</span></div>
<div class="field"><span class="k">Test glob</span><input data-exec="test" value="${S.exec.test}" placeholder="coding/*/csv-*" spellcheck="false"></div>
<div class="field"><span class="k">Parallel</span><input data-exec="parallel" inputmode="numeric" value="${S.exec.parallel ?? ""}" placeholder="${d.parallel ?? 0} (from the file)"></div>
<div class="field" style="grid-column:span 2"><span class="k">Subjects</span>${subjLabels.length ? chips("subjects", subjLabels, (l) => html`<span class="sw" style="background:${color(l)}"></span>${l}`) : html`<span class="small">—</span>`}<span class="hint">none picked = every subject</span></div>
${tags.length ? html`<div class="field" style="grid-column:span 2"><span class="k">Tags</span>${chips("tags", tags)}</div>` : ""}
<div class="field" style="grid-column:span 2"><span class="k">Disabled tests</span><span class="toggle"><button class="${S.exec.includeDisabled ? "" : "on"}" data-act="exec-disabled">skip</button> / <button class="${S.exec.includeDisabled ? "on" : ""}" data-act="exec-disabled">include</button></span></div>
</div>
<button class="btn why" id="runbtn" data-act="run" style="width:100%"${g.ok ? "" : " disabled"}>${label}</button>
<div class="figcap" style="margin-top:8px">${count(runs, "run")} · ${isNum(estCost) || isNum(estWall) ? `~${isNum(estCost) ? money(estCost) : "$—"} · ~${isNum(estWall) ? duration(estWall) : "—"}` : "no past runs to estimate from"}${parallel ? ` · parallel ${parallel}` : " · one at a time"}${warningsOf(S.v) && g.ok ? html` · <span class="counts"><span class="w">${count(warningsOf(S.v), "warning")}</span></span>, not blocking` : ""}</div>
${probeRow(S)}
${railProblems(S)}`,
  });
}

/** Check models: the button, then each harness × model the last check called, while it answers the current inputs. */
function probeRow(S) {
  const res = S.probe && S.probe.key === inputKey(S) ? S.probe.results : [];
  return html`<div class="probe"><button class="btn ghost" data-act="probe"${S.probing ? " disabled" : ""}>${defLabel("checkModels", S.probing ? t("runner.probing", "Checking models…") : t("runner.probe", "Check models"))}</button>${res.length ? html`<div class="small">${res.map((r) => html`<div class="${r.ok ? "ok" : "bad"}" title="${r.message ?? ""}">${r.ok ? "✓" : "✗"} <span class="mono">${r.harness} · ${r.model ?? "default model"}</span>${r.cached ? html` <span class="muted">${t("runner.probeCached", "cached")}</span>` : ""}</div>`)}</div>` : ""}</div>`;
}

/** Every error, then the warnings (three, the rest folded): each opens its place in the sheet, or its line in the source. */
function railProblems(S) {
  const ps = S.v.problems ?? [];
  const item = (p) => html`<div class="proof go${severity(p) === "warning" ? " warn" : ""}" data-act="focus-problem" data-path="${p.path}"${isNum(p.line) ? html` data-line="${p.line}"` : ""}>${p.message}${p.path ? html` <span class="mono small">${p.path}</span>` : ""}</div>`;
  const errs = ps.filter((p) => severity(p) === "error");
  const warns = ps.filter((p) => severity(p) === "warning");
  if (!errs.length && !warns.length) return "";
  return html`<div class="raillist">${errs.length ? html`<div class="grp">${defLabel("errors", `${t("runner.errors", "Errors")} · ${errs.length}`)}</div>${errs.map(item)}` : ""}${warns.length ? html`<div class="grp">${defLabel("warnings", `${t("runner.warnings", "Warnings")} · ${warns.length}`)}</div>${warns.slice(0, 3).map(item)}${warns.length > 3 ? html`<details class="more"><summary>${count(warns.length - 3, "more warning")}</summary>${warns.slice(3).map(item)}</details>` : ""}` : ""}</div>`;
}

function liveProgress(runs) {
  const finished = runs.filter((r) => ["done", "failed", "timeout", "cancelled"].includes(r.status)).length;
  return { total: runs.length, finished };
}

function liveFig(S) {
  if (!S.liveRef) return fig({ title: t("runner.live", "Live"), style: "margin-top:30px", body: empty(html`No run of <b>${S.v.doc?.name ?? "this experiment"}</b> is going. Press Run and its progress appears here.`) });
  const live = S.live;
  const runs = live?.runs ?? [];
  const rep = live?.rep;
  const info = (l) => rep?.subject_info?.[l] ?? null;
  const p = liveProgress(runs);
  const active = runs.filter((r) => r.status === "running");
  const scoreOf = new Map((rep?.runs ?? []).map((r) => [r.key, r]));
  const recent = runs
    .filter((r) => ["done", "failed", "timeout", "cancelled"].includes(r.status))
    .map((r) => ({ r, at: rep?.run_finished?.[r.key] ?? null }))
    .sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")))
    .slice(0, 5);
  const spent = rep?.cost_usd;
  const etaMs = p.finished && rep?.started_at ? ((Date.now() - Date.parse(rep.started_at)) / p.finished) * (p.total - p.finished) : null;
  const state = (r) => (r.status === "done" ? "done" : ["failed", "timeout"].includes(r.status) ? "failed" : r.status === "running" ? "running" : r.status === "cancelled" ? "cancelled" : "queued");
  const grid = dotGrid(runs.map((r) => ({
    state: state(r),
    tip: r.status === "running" ? tip(r.subject, info(r.subject), `${esc(r.benchmark.split("/").pop())} · r${r.repeat} · ${esc(r.step ?? "starting")} ${clock(r.elapsed_ms)}${isNum(r.timeout_ms) ? ` of ${clock(r.timeout_ms)}` : ""}${r.last_line ? `<br><span style="font-family:var(--font-mono)">${esc(r.last_line)}</span>` : ""}`) : null,
    title: `${r.benchmark} · ${r.subject} · r${r.repeat} · ${r.status}`,
  })));
  const done = live?.done || (rep && !rep.live);
  return fig({
    title: html`${t("runner.live", "Live")} — <a href="${base()}/e/${S.liveRef}">${S.liveRef.split("/")[1]}</a>`,
    style: "margin-top:30px",
    // Once it ends cancelled or failed: Retry, or Edit and retry.
    tools: !done ? html`<button class="btn ghost" data-act="cancel-run" style="margin-left:auto;padding:4px 12px;font-size:10.5px">Cancel</button>` : rep?.retryable ? html`<span style="margin-left:auto">${actionButtons(S.liveRef, ["retry", "edit-retry"], { small: true })}</span>` : "",
    sub: html`${p.finished} of ${p.total}${isNum(spent) ? html` · spent ${money(spent)}${costSplit(rep.subject_cost_usd, rep.judge_cost_usd) ? ` (${costSplit(rep.subject_cost_usd, rep.judge_cost_usd)})` : ""}` : ""}${isNum(etaMs) && !done ? html` · eta ${duration(etaMs)}` : ""}${rep?.parallel ? ` · parallel ${rep.parallel}` : ""}${done ? html` · <b>${rep?.status ?? "finished"}</b>` : " · hover a red ring"}`,
    body: html`${runs.length ? grid : empty("Waiting for the run's first summary…")}
<table class="bt" style="margin-top:14px"><thead><tr><th>Active now</th>${defTh("liveElapsed", "Elapsed", "num")}</tr></thead><tbody>${active.length ? active.map((r) => html`<tr><td><span class="live"></span><a class="bm" href="${bmHref(r.benchmark)}">${r.benchmark.split("/").pop()}</a> · ${swatch(r.subject, info(r.subject))}<a href="${base()}/e/${S.liveRef}/r/${r.key}">${r.subject} · r${r.repeat}</a>${r.step ? html` <span class="small">${r.step}</span>` : ""}</td><td class="num small">${clock(r.elapsed_ms)}</td></tr>`) : html`<tr><td colspan="2" class="small">nothing running</td></tr>`}</tbody></table>
<table class="bt" style="margin-top:16px"><thead><tr><th>Lately finished</th>${defTh("liveScore", "Score", "num")}</tr></thead><tbody>${recent.length ? recent.map(({ r }) => {
      const s = scoreOf.get(r.key);
      return html`<tr><td style="white-space:nowrap"><a class="bm" href="${bmHref(r.benchmark)}">${r.benchmark.split("/").pop()}</a> · ${swatch(r.subject, info(r.subject))}<a href="${base()}/e/${S.liveRef}/r/${r.key}">${r.subject} · r${r.repeat}</a></td><td class="num">${r.status === "done" ? html`<b>${num(s?.score)}</b>` : html`<span class="bad">✗ ${t(`status.${r.status}`, r.status)}</span>`}</td></tr>`;
    }) : html`<tr><td colspan="2" class="small">none yet</td></tr>`}</tbody></table>`,
  });
}
