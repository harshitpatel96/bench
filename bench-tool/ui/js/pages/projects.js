// Projects (the page at /): every benchmark root on this machine's list, with a summary per
// project, Remove per row, and Add project. Add previews on the server as you type (debounced,
// the newest answer wins, like the run gate) and stays off until the preview of exactly what is on
// screen is clean.
import { api } from "../api.js";
import { count, html, money, num, shortDate, sum } from "../format.js";
import { defTh } from "../glossary.js";
import { empty, fig, header, statline } from "../parts.js";
import { forgetProjects, getProjects } from "../root.js";
import { t, tf } from "../theme.js";

export async function render(main, ctx) {
  ctx.title(t("projects.title", "Projects"));
  let list = await getProjects();
  // Add project: what is on screen, and the latest preview of it.
  const A = { path: "", name: "", nameTouched: false, create: false, preview: null, checking: false, gen: 0, adding: false, error: null };
  let timer = null;

  const draw = () => ctx.patch(page(list, A));
  draw();
  ctx.setRedraw(draw);

  /** The preview answers for exactly the path and name on screen, and nothing is pending. */
  const current = () => !A.checking && A.preview?.input === A.path.trim();
  const ready = () => {
    const p = A.preview;
    return current() && A.path.trim() && !p.problems.length && !p.listed && (!p.create || A.create) && !A.adding;
  };
  /** The preview block and the Add button, redrawn in place so the fields keep their caret. */
  const drawAdd = () => {
    const box = main.querySelector("#addprev");
    if (box) box.innerHTML = String(previewBlock(A, current()));
    const btn = main.querySelector("#addbtn");
    if (btn) {
      btn.disabled = !ready();
      btn.textContent = addLabel(A, current());
    }
    const nm = main.querySelector('[data-add="name"]');
    if (nm && !A.nameTouched && nm.value !== A.name) nm.value = A.name;
    main.querySelector('[data-add="path"]')?.closest(".field").classList.toggle("err", current() && A.preview.problems.length > 0);
  };
  const preview = (now = false) => {
    clearTimeout(timer);
    A.checking = true;
    drawAdd();
    const run = async () => {
      const g = ++A.gen;
      const path = A.path.trim();
      if (!path) {
        A.checking = false;
        A.preview = null;
        drawAdd();
        return;
      }
      try {
        const p = await api.projectPreview({ path, ...(A.nameTouched && A.name.trim() ? { name: A.name.trim() } : {}) });
        if (g !== A.gen) return;
        A.preview = p;
        A.checking = false;
        if (!A.nameTouched) A.name = p.name;
        drawAdd();
      } catch (err) {
        if (g !== A.gen) return;
        A.checking = false;
        A.preview = { input: path, problems: [err.message], files: [], listed: null, create: false };
        drawAdd();
      }
    };
    if (now) return run();
    timer = setTimeout(run, 350);
  };

  const onInput = (e) => {
    const k = e.target.dataset?.add;
    if (k === "path") {
      A.path = e.target.value;
      preview();
    } else if (k === "name") {
      A.name = e.target.value;
      A.nameTouched = e.target.value.trim() !== "";
      preview();
    }
  };
  const onChange = (e) => {
    if (e.target.dataset?.add === "create") {
      A.create = e.target.checked;
      drawAdd();
    }
  };
  const onClick = async (e) => {
    const b = e.target.closest?.("[data-act]");
    if (!b) return;
    if (b.dataset.act === "remove") {
      const p = list.projects.find((x) => x.id === b.dataset.id);
      if (!p || !confirm(tf("projects.removeAsk", "Remove “{name}” from the list?\n\nThe folder {path} and its results stay on disk; add it again any time.", { name: p.name, path: p.path }))) return;
      try {
        await api.projectRemove(p.id);
      } catch (err) {
        alert(err.message);
      }
      forgetProjects();
      list = await getProjects();
      draw();
    }
    if (b.dataset.act === "add" && ready()) {
      A.adding = true;
      drawAdd();
      try {
        const out = await api.projectAdd({ path: A.path.trim(), name: A.name.trim() || undefined, create: A.preview.create });
        forgetProjects();
        ctx.navigate(`/p/${encodeURIComponent(out.project.id)}/`);
      } catch (err) {
        A.adding = false;
        A.preview = { ...A.preview, problems: err.body?.problems?.length ? err.body.problems : [err.message] };
        drawAdd();
      }
    }
  };
  main.addEventListener("input", onInput);
  main.addEventListener("change", onChange);
  main.addEventListener("click", onClick);
  ctx.onLeave(() => {
    clearTimeout(timer);
    main.removeEventListener("input", onInput);
    main.removeEventListener("change", onChange);
    main.removeEventListener("click", onClick);
  });
  ctx.every(5000, async () => {
    if (!list.projects.some((p) => p.live_runs)) return;
    forgetProjects();
    list = await getProjects();
    draw();
  });
}

function page(list, A) {
  const ps = list.projects;
  const ok = ps.filter((p) => p.status === "ok");
  const broken = ps.filter((p) => p.status !== "ok");
  const live = sum(ok.map((p) => p.live_runs)) ?? 0;
  const exp30 = sum(ok.map((p) => p.last_30_days.experiment_runs)) ?? 0;
  const runs30 = sum(ok.map((p) => p.last_30_days.runs)) ?? 0;
  const spend30 = sum(ok.map((p) => p.last_30_days.cost_usd));
  const newest = ok.filter((p) => p.latest_run).sort((a, b) => b.latest_run.timestamp.localeCompare(a.latest_run.timestamp))[0];

  const bits = [];
  if (newest) bits.push(html`latest: <b>${newest.name}</b> ${shortDate(newest.latest_run.timestamp)}${newest.latest_run.best_subject ? html`, ${newest.latest_run.best_subject} leads at <b>${num(newest.latest_run.score)}</b>` : ""}`);
  if (live) bits.push(html`${count(live, "experiment run")} live`);
  if (broken.length) bits.push(html`<span class="neg">${count(broken.length, "project")} ${broken.length === 1 ? "needs" : "need"} attention</span>`);
  const takeaway = ps.length
    ? html`${count(ps.length, "project")} on this machine${bits.length ? html`; ${bits.map((b, i) => html`${i ? "; " : ""}${b}`)}` : ""}.`
    : html`No projects yet. Make one with <span class="mono">bench init</span>, or add a folder below.`;
  const stats = statline([
    { k: t("projects.stat.count", "Projects"), def: "projects", v: ps.length, small: broken.length ? `${broken.length} not ok` : "" },
    { k: t("stat.live", "Live now"), def: "projectsLive", v: live ? html`<span class="crim">${live}</span>` : t("phrase.none", "none") },
    { k: t("stat.runs30", "Experiment runs · 30 d"), def: "projectExpRuns30", v: exp30, small: runs30 ? count(runs30, "run") : "" },
    { k: t("stat.spend30", "Spend · 30 d"), def: "projectSpend30", v: money(spend30) },
  ]);

  const table = ps.length
    ? html`<div class="wrapx"><table class="bt projects"><thead><tr><th>${t("projects.col.name", "Project")}</th><th>${t("projects.col.path", "Path")}</th><th class="num">${t("projects.col.benchmarks", "Benchmarks")}</th><th class="num">${t("projects.col.experiments", "Experiments")}</th>${defTh("projectLatest", t("projects.col.latest", "Latest run"))}<th>${t("projects.col.live", "Live")}</th><th>${t("projects.col.status", "Status")}</th><th></th></tr></thead><tbody>${ps.map(row)}</tbody></table></div>`
    : empty(html`No project is on the list yet. In a terminal, <span class="mono">bench init ~/my-benchmarks</span> creates a benchmarks root with an example benchmark and experiment and adds it here; <span class="mono">bench projects add &lt;path&gt;</span> adds a root that already exists. Or use <b>Add project</b> below.`);

  return html`${header({ kicker: t("projects.kicker", "bench"), title: t("projects.title", "Projects"), meta: html`<span class="mono small">${list.config}</span> · one bench UI for every benchmarks root on this machine`, takeaway })}${stats}
<div class="grid">${fig({ title: t("projects.list", "Every project"), span: 12, body: table })}
${fig({ title: t("projects.add", "Add project"), span: 12, id: "add", sub: "a folder with bench.yaml is added as it is; a folder without one can be set up with bench init's files", body: addForm(A) })}</div>`;
}

function row(p) {
  const name = p.status === "ok" ? html`<a href="/p/${encodeURIComponent(p.id)}/"><b>${p.name}</b></a>` : html`<b>${p.name}</b>`;
  const path = html`<span class="mono small path" title="${p.path}">${p.path}</span>`;
  const remove = html`<button class="linkbtn quiet" data-act="remove" data-id="${p.id}">${t("projects.remove", "Remove")}</button>`;
  if (p.status !== "ok") {
    return html`<tr class="off"><td class="nowrap">${name}</td><td>${path}</td><td class="num muted">—</td><td class="num muted">—</td><td class="muted">—</td><td></td><td style="white-space:normal"><span class="proof">${t(`projects.status.${p.status}`, p.status)}: ${p.problem}</span></td><td class="nowrap">${remove}</td></tr>`;
  }
  const r = p.latest_run;
  const latest = r ? html`<a href="/p/${encodeURIComponent(p.id)}/e/${r.ref}">${shortDate(r.timestamp)}</a>${r.best_subject ? html` · ${r.best_subject} <b>${num(r.score)}</b>` : ""}` : html`<span class="muted">${t("projects.noRuns", "no runs yet")}</span>`;
  return html`<tr><td class="nowrap">${name}</td><td>${path}</td><td class="num">${p.benchmarks}</td><td class="num">${p.experiments}</td><td class="nowrap">${latest}</td><td>${p.live_runs ? html`<span class="live" title="${count(p.live_runs, "experiment run")} live"></span>` : ""}</td><td><span class="ok">${t("projects.status.ok", "ok")}</span></td><td class="nowrap">${remove}</td></tr>`;
}

function addForm(A) {
  return html`<div class="frow" style="grid-template-columns:2fr 1fr auto;align-items:end;margin-top:10px">
<div class="field"><span class="k">${t("projects.path", "Path")}</span><input data-add="path" value="${A.path}" placeholder="~/Workspace/my-project — the benchmarks root, or the folder to create it in" spellcheck="false" autocomplete="off"></div>
<div class="field"><span class="k">${t("projects.name", "Name")}</span><input data-add="name" value="${A.name}" placeholder="from bench.yaml, else the folder" spellcheck="false" autocomplete="off"><span class="hint">shown in the list; the address uses a URL-safe id</span></div>
<div class="field"><button class="btn" id="addbtn" data-act="add" disabled>${addLabel(A, false)}</button></div>
</div><div id="addprev">${previewBlock(A, false)}</div>`;
}

function addLabel(A, current) {
  if (A.adding) return t("projects.adding", "Adding…");
  if (A.checking) return t("runner.checking", "Checking…");
  if (!current || !A.path.trim()) return t("projects.addBtn", "Add project");
  const p = A.preview;
  if (p.listed) return t("projects.listed", "Already listed");
  if (p.problems.length) return tf("projects.fix", "Fix the path to add", {});
  if (p.create && !A.create) return t("projects.tick", "Tick “Create these files” to add");
  return p.create ? t("projects.createAdd", "Create and add") : t("projects.addBtn", "Add project");
}

/** What Add would do with what is on screen. */
function previewBlock(A, current) {
  const p = A.preview;
  if (!A.path.trim()) return html`<div class="small muted">Type a path to see what Add would do.</div>`;
  if (!current) return html`<div class="small muted">checking…</div>`;
  if (p.problems.length) return html`<div>${p.problems.map((m) => html`<span class="proof" style="display:block">${m}</span>`)}</div>`;
  if (p.listed) return html`<div class="small">Already on the list as <a href="/p/${encodeURIComponent(p.listed.id)}/"><b>${p.listed.name}</b></a>.</div>`;
  const id = p.id ? html` · address <span class="mono">/p/${p.id}/</span>` : "";
  if (!p.create) return html`<div class="small"><span class="ok">✓</span> Found a benchmarks root at <span class="mono">${p.root}</span>; it will be added as <b>${A.name.trim() || p.name}</b>${id}. Its files are not changed.</div>`;
  return html`<div class="small"><span class="proof warn" style="display:inline">No benchmarks root at <span class="mono">${p.path}</span>.</span> Add will create <span class="mono">${p.init_dir}/</span> with ${count(p.files.length, "file")}${id}:</div>
<ul class="mono small filelist">${p.files.map((f) => html`<li>${f}</li>`)}</ul>
<label class="small check"><input type="checkbox" data-add="create"${A.create ? " checked" : ""}> ${t("projects.createFiles", "Create these files")}</label>`;
}
