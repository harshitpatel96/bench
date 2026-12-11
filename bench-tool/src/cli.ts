#!/usr/bin/env bun
// The bench command. See README.md for every command and flag.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { benchmarkSelected, copyTree, loadCatalog, matchesAny } from "./catalog";
import { UserError, workRoot } from "./config";
import { listAgents, listHarnesses, listModels, ompDefaultModel } from "./discover";
import { type Validated, validateExperiment } from "./experiment";
import { MODEL_PLACEHOLDER, initDir, initRoot } from "./init";
import {
  type Summary,
  buildSummary,
  createResultsDir,
  criterionMeans,
  listResults,
  loadSummary,
  publicSubject,
  resolveRun,
  writeJson,
  writeResolvedExperiment,
} from "./results";
import { newRecord, runQueue } from "./runner";
import { type Place, buildImages, dockerAvailable } from "./sandbox";
import { type Benchmark, HARNESSES, type Harness, type RunPlan, type RunRecord, type RunStatus, type Selectors } from "./types";
import { bar, barChart, bold, dim, fmtDelta, fmtDuration, fmtScore, header, heatMap, plural, runsNote, section, table } from "./tui";
import { startUiServer } from "./ui/server";
import { type LocatedProblem, locateProblems } from "./ui/yaml";
import { captureDiff, installHidden, prepareWorkFolder, runChecks } from "./workspace";

class UsageError extends UserError {}

const USAGE = `usage:
  bench run <experiment.yaml> [selectors] [--parallel N] [--dry-run] [--include-disabled] [--json]
  bench list [selectors] [--json]
  bench validate [benchmark ...] [--json]
  bench check <experiment.yaml> [selectors] [--include-disabled] [--json]
  bench results [experiment] [--json]
  bench show <run> [--by benchmark|subject|criterion] [--json]
  bench compare <run> <run> [...] [--json]
  bench sandbox build
  bench harnesses [--json]
  bench models <harness> [--json]
  bench agents <harness> [--json]
  bench ui [--port 7420] [--host 127.0.0.1] [--open]
  bench init [path] [--name N] [--force]

selectors (AND across kinds, OR within one; repeat a flag for several):
  --area <area>  --level <level>  --test <benchmark-id or glob>  --subject <label>  --tag <tag>

<run> is a results folder, <experiment>/<timestamp>, or <experiment> for its latest run.`;

const VALUE_FLAGS = ["area", "level", "test", "subject", "tag", "parallel", "by", "port", "host", "name"];
const BOOL_FLAGS = ["dry-run", "include-disabled", "json", "help", "open", "force"];
const SELECTOR_FLAGS = ["area", "level", "test", "subject", "tag"];

interface Args {
  positional: string[];
  values: Record<string, string[]>;
  bools: Record<string, true>;
}

function parseArgs(argv: string[], allowed: string[]): Args {
  const out: Args = { positional: [], values: {}, bools: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      out.positional.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = a.slice(2, eq < 0 ? undefined : eq);
    if (!allowed.includes(name) && name !== "help") throw new UsageError(`unknown flag --${name}`);
    if (BOOL_FLAGS.includes(name)) {
      if (eq >= 0) throw new UsageError(`--${name} takes no value`);
      out.bools[name] = true;
    } else if (VALUE_FLAGS.includes(name)) {
      const value = eq >= 0 ? a.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "") throw new UsageError(`--${name} needs a value`);
      (out.values[name] ??= []).push(value);
    }
  }
  return out;
}

function selectors(args: Args): Selectors {
  return {
    area: args.values.area ?? [],
    level: args.values.level ?? [],
    test: args.values.test ?? [],
    subject: args.values.subject ?? [],
    tag: args.values.tag ?? [],
  };
}

function printJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

/** Reads and validates an experiment file with the command's selectors, as the UI's validate does. */
async function validateFile(file: string, args: Args, probe: boolean): Promise<{ v: Validated; located: LocatedProblem[] }> {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw new UserError(`cannot read experiment file ${file}`);
  }
  const v = await validateExperiment(text, file, loadCatalog(), { selectors: selectors(args), includeDisabled: args.bools["include-disabled"] === true, probe });
  return { v, located: locateProblems(text, v.problems.items) };
}

/** Errors, then warnings, one per line with the file line and the code. */
function problemLines(file: string, v: Validated, located: LocatedProblem[]): string[] {
  const out: string[] = [];
  for (const [severity, mark, noun] of [["error", "✗", "error"], ["warning", "!", "warning"]] as const) {
    const items = v.problems.items.map((p, i) => ({ p, line: located[i].line })).filter((x) => x.p.severity === severity);
    if (!items.length) continue;
    out.push(`${mark} ${plural(items.length, noun)}:`);
    for (const { p, line } of items) out.push(`  ${line ? `${file}:${line}: ` : ""}${p.text.replaceAll("\n", "\n  ")}  ${dim(`[${p.code}]`)}`);
  }
  return out;
}

function planRow(p: RunPlan): string[] {
  const steps = p.steps.map((s) => `${s.role}:${s.subjects.map((x) => x.label).join(",")}`).join(" → ");
  return [p.benchmark.id, p.subject.label, `r${p.repeat}`, steps, p.sandbox, p.judge_sandbox, p.test.judges.map((j) => j.label).join(",") || "—", `${p.timeout_sec}s`];
}

function planJson(p: RunPlan) {
  return {
    key: p.key,
    benchmark: p.benchmark.id,
    subject: publicSubject(p.subject),
    repeat: p.repeat,
    steps: p.steps.map((s) => ({ step: s.index, role: s.role, prompt: s.prompt, subjects: s.subjects.map((x) => x.label) })),
    sandbox: p.sandbox,
    image: p.image,
    judge_sandbox: p.judge_sandbox,
    judges: p.test.judges.map((j) => j.label),
    timeout_sec: p.timeout_sec,
    retries: p.test.retries,
    scoring: p.test.scoring,
  };
}

const STATUS_MARK: Record<RunStatus, string> = { queued: "·", running: "…", done: "✓", failed: "✗", timeout: "⏱", cancelled: "⊘" };

function finishLine(rec: RunRecord): string {
  const parts = [
    `${STATUS_MARK[rec.status]} ${rec.status.padEnd(9)}`,
    rec.benchmark,
    rec.subject,
    `r${rec.repeat}`,
    `score ${fmtScore(rec.score)}`,
    dim(`(checks ${fmtScore(rec.checks_score)} · judge ${fmtScore(rec.judge_score)}${rec.judge_spread !== null ? ` ±${fmtScore(rec.judge_spread)}` : ""})`),
    fmtDuration(rec.duration_ms),
  ];
  const err = rec.error ? `\n    ${dim(rec.error.split("\n")[0])}` : "";
  return parts.join("  ") + err;
}

function subjectTable(s: Summary): string {
  return table(
    ["subject", " runs", " scored", " score", " checks", " judge", " spread"],
    s.subjects.map((m) => [m.label, String(m.runs), String(m.scored), fmtScore(m.score), fmtScore(m.checks), fmtScore(m.judge), fmtScore(m.spread)]),
  );
}

async function cmdRun(args: Args): Promise<number> {
  const [file] = args.positional;
  if (!file || args.positional.length > 1) throw new UsageError("bench run takes one experiment file");
  const parallelFlag = args.values.parallel?.at(-1);
  if (parallelFlag !== undefined && (!Number.isInteger(Number(parallelFlag)) || Number(parallelFlag) < 0)) throw new UsageError("--parallel takes a whole number, 0 or more");
  const sel = selectors(args);
  const includeDisabled = args.bools["include-disabled"] === true;
  // A dry run skips the Docker model probes, which take seconds.
  const { v, located } = await validateFile(file, args, !args.bools["dry-run"]);
  const lines = problemLines(file, v, located);
  if (lines.length) console.error(lines.join("\n"));
  if (!v.problems.empty) throw new UserError(`cannot start ${file}: ${plural(v.problems.list.length, "error")}`);
  const exp = v.experiment!;
  const plans = v.selected;
  const parallel = parallelFlag === undefined ? exp.parallel : Number(parallelFlag);

  if (args.bools["dry-run"]) {
    if (args.bools.json) printJson({ experiment: exp.name, parallel, runs: plans.map(planJson) });
    else {
      console.log(`${bold(exp.name)}: ${plural(plans.length, "run")}, ${parallel || 1} at a time\n`);
      console.log(table(["benchmark", "subject", "repeat", "steps", "sandbox", "judge sandbox", "judges", " timeout"], plans.map(planRow)));
    }
    return 0;
  }

  const { dir, stamp } = createResultsDir(exp.name);
  writeResolvedExperiment(dir, exp, plans, { selectors: sel, include_disabled: includeDisabled, parallel });
  const meta = { experiment: exp.name, timestamp: stamp, dir, status: "running" as Summary["status"], started_at: new Date().toISOString(), finished_at: null as string | null, parallel, pid: process.pid };
  const records = new Map<string, RunRecord>();
  const save = (pending: RunStatus) => writeJson(path.join(dir, "summary.json"), buildSummary(meta, plans, records, pending));
  save("queued");
  console.log(`${bold(exp.name)}: ${plural(plans.length, "run")}, ${parallel || 1} at a time → ${dir}`);

  const ac = new AbortController();
  let interrupts = 0;
  const onSigint = () => {
    interrupts++;
    if (interrupts > 1) process.exit(130);
    console.error("\ncancelling: stopping active runs (Ctrl-C again to quit at once)");
    ac.abort();
  };
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigint);
  try {
    await runQueue(plans, {
      parallel,
      resultsDir: dir,
      signal: ac.signal,
      onStart: (p) => {
        records.set(p.key, { ...newRecord(p), status: "running", started_at: new Date().toISOString() });
        save("queued");
      },
      onFinish: (_p, rec) => {
        records.set(rec.key, rec);
        save("queued");
        console.log(finishLine(rec));
      },
    });
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigint);
    meta.status = ac.signal.aborted ? "cancelled" : "done";
    meta.finished_at = new Date().toISOString();
    save("cancelled");
  }
  const summary = loadSummary(dir);
  console.log(`\n${subjectTable(summary)}\n${section("Score by subject")}\n${barChart(summary.subjects.map((m) => ({ label: m.label, value: m.score, note: runsNote(m) })))}`);
  console.log(`\n${dim(`bench show ${path.relative(process.cwd(), dir) || dir}`)}`);
  return ac.signal.aborted ? 130 : 0;
}

function cmdList(args: Args): number {
  if (args.positional.length) throw new UsageError("bench list takes only selectors");
  const sel = selectors(args);
  if (sel.subject.length) throw new UsageError("--subject selects subjects of an experiment; bench list shows benchmarks");
  const catalog = loadCatalog();
  const list = catalog.benchmarks.filter((b) => benchmarkSelected(b, sel));
  const errors = catalog.errors.filter((e) => !sel.test.length || matchesAny(e.id, sel.test));
  if (args.bools.json) {
    printJson({
      root: catalog.root,
      benchmarks: list.map((b) => ({
        id: b.id,
        area: b.area,
        level: b.level,
        title: b.title,
        tags: b.tags,
        timeout_sec: b.timeout_sec,
        steps: b.steps.map((s) => ({ role: s.role, prompt: s.prompt })),
        checks: b.checks.map((c) => ({ id: c.id, name: c.name, weight: c.weight })),
        rubric: b.rubric.map((c) => ({ id: c.id, name: c.name, weight: c.weight })),
        image: b.image,
      })),
      errors,
    });
    return errors.length ? 1 : 0;
  }
  console.log(table(["benchmark", "level", "title", "tags", " steps", " checks"], list.map((b) => [b.id, b.level, b.title, b.tags.join(", "), String(b.steps.length), String(b.checks.length)])));
  for (const e of errors) console.log(`✗ ${e.id}\n    ${e.problems.join("\n    ")}`);
  console.log(dim(`\n${plural(list.length, "benchmark")} in ${catalog.root}${errors.length ? `, ${errors.length} with problems` : ""}`));
  return errors.length ? 1 : 0;
}

interface Validation {
  id: string;
  ok: boolean;
  problems: string[];
  /** Not failures: rubric lines without a `Measures:` line. */
  warnings: string[];
  notes: string[];
}

function tail(text: string, lines: number): string {
  return text.trimEnd().split("\n").slice(-lines).map((l) => `      ${l}`).join("\n");
}

async function validateBenchmark(bm: Benchmark): Promise<Validation> {
  const problems: string[] = [];
  const notes: string[] = [];
  const warnings = bm.rubric.filter((c) => c.description === null).map((c) => `rubric line "${c.id}" has no "Measures:" line, so the UI has no definition to show for it`);
  const host: Place = { kind: "host" };
  const tmp = path.join(workRoot(), `validate-${randomBytes(6).toString("hex")}`);
  const checksOn = async (name: string, overlay?: string) => {
    const work = path.join(tmp, name);
    const vars = { BENCH_WORKDIR: work, BENCH_BENCHMARK_DIR: bm.dir };
    const base = await prepareWorkFolder(bm, work, host, vars);
    if (overlay) copyTree(overlay, work);
    captureDiff(work, base);
    installHidden(bm, work);
    return runChecks(bm, work, base, host, vars, path.join(tmp, `${name}-checks`));
  };
  try {
    const start = await checksOn("start");
    const passed = start.filter((r) => r.passed).length;
    notes.push(`start: ${passed}/${start.length} checks pass`);
    if (start.length > 0 && passed === start.length && bm.start_must_fail) {
      problems.push("every check passes on the untouched start, so the checks prove nothing (set validate.start_must_fail: false if that is by design)");
    }
    const reference = path.join(bm.dir, "reference");
    if (fs.existsSync(reference)) {
      const ref = await checksOn("reference", reference);
      notes.push(`reference: ${ref.filter((r) => r.passed).length}/${ref.length} checks pass`);
      for (const r of ref.filter((x) => !x.passed)) problems.push(`check "${r.id}" fails on reference/ (exit ${r.exit_code}):\n${tail(r.output, 15)}`);
    } else if (bm.checks.length > 0) {
      notes.push("no reference/, so nothing proves the checks can pass");
    }
  } catch (e) {
    problems.push((e as Error).message);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { id: bm.id, ok: problems.length === 0, problems, warnings, notes };
}

async function cmdValidate(args: Args): Promise<number> {
  const catalog = loadCatalog();
  const ids = args.positional;
  const results: Validation[] = [];
  for (const id of ids) {
    if (!catalog.benchmarks.some((b) => matchesAny(b.id, [id])) && !catalog.errors.some((e) => matchesAny(e.id, [id]))) {
      results.push({ id, ok: false, problems: ["no such benchmark"], warnings: [], notes: [] });
    }
  }
  for (const e of catalog.errors.filter((x) => !ids.length || matchesAny(x.id, ids))) results.push({ id: e.id, ok: false, problems: e.problems, warnings: [], notes: [] });
  const selected = catalog.benchmarks.filter((b) => !ids.length || matchesAny(b.id, ids));
  for (const bm of selected) {
    const v = await validateBenchmark(bm);
    results.push(v);
    if (!args.bools.json) {
      console.log(`${v.ok ? "✓" : "✗"} ${v.id}  ${dim(`(${v.notes.join("; ")})`)}`);
      for (const p of v.problems) console.log(`    ${p}`);
      for (const w of v.warnings) console.log(`    ! ${w}`);
    }
  }
  const bad = results.filter((r) => !r.ok).length;
  if (args.bools.json) printJson({ ok: bad === 0, results });
  else {
    for (const r of results.filter((x) => !x.ok && !selected.some((b) => b.id === x.id))) console.log(`✗ ${r.id}\n    ${r.problems.join("\n    ")}`);
    const warned = results.filter((r) => r.warnings.length).length;
    console.log(dim(`\n${selected.length} benchmarks checked, ${bad} with problems${warned ? `, ${warned} with warnings` : ""}`));
  }
  return bad ? 1 : 0;
}

async function cmdCheck(args: Args): Promise<number> {
  const [file] = args.positional;
  if (!file || args.positional.length > 1) throw new UsageError("bench check takes one experiment file");
  const { v, located } = await validateFile(file, args, true);
  const exp = v.experiment;
  const plans = v.selected;
  const errors = v.problems.list.length;
  if (args.bools.json) {
    printJson({
      file,
      ok: errors === 0,
      errors,
      warnings: v.problems.warnings.length,
      problems: located.map((p, i) => ({ ...p, text: v.problems.items[i].text })),
      runs: plans.length,
      tests: exp?.tests.map((t) => ({
        index: t.index,
        benchmark: t.benchmark,
        enabled: t.enabled,
        subjects: t.subjects.map(publicSubject),
        judges: t.judges.map((j) => j.label),
        runs: plans.filter((p) => p.test.index === t.index).length,
      })),
    });
    return errors ? 1 : 0;
  }
  const lines = problemLines(file, v, located);
  if (errors || !exp) {
    console.log(`✗ ${file}\n${lines.join("\n")}`);
    return 1;
  }
  console.log(`✓ ${file}: ${plural(exp.tests.length, "test")}, ${plural(plans.length, "run")} selected`);
  console.log(table(["test", "benchmark", "enabled", "subjects", "judges", " runs"], exp.tests.map((t) => [String(t.index), t.benchmark, t.enabled ? "yes" : "no", t.subjects.map((s) => s.label).join(", "), t.judges.map((j) => j.label).join(", ") || "—", String(plans.filter((p) => p.test.index === t.index).length)])));
  if (lines.length) console.log(lines.join("\n"));
  return 0;
}

function cmdResults(args: Args): number {
  if (args.positional.length > 1) throw new UsageError("bench results takes at most one experiment name");
  const list = listResults(args.positional[0]);
  if (args.bools.json) {
    printJson(
      list.map((r) => ({
        experiment: r.experiment,
        timestamp: r.timestamp,
        dir: r.dir,
        status: r.summary.status,
        counts: r.summary.counts,
        runs: r.summary.runs.length,
        subjects: r.summary.subjects,
        benchmarks: r.summary.benchmarks,
      })),
    );
    return 0;
  }
  if (list.length === 0) {
    console.log("no experiment runs yet");
    return 0;
  }
  console.log(
    table(
      ["run", "status", " runs", " done", " mean score", "best subject"],
      list.map((r) => {
        const s = r.summary;
        const best = [...s.subjects].filter((m) => m.score !== null).sort((a, b) => b.score! - a.score!)[0];
        return [`${r.experiment}/${r.timestamp}`, s.status, String(s.runs.length), String(s.counts.done ?? 0), fmtScore(meanScore(s)), best ? `${best.label} (${fmtScore(best.score)})` : "—"];
      }),
    ),
  );
  return 0;
}

function meanScore(s: Summary): number | null {
  const v = s.runs.map((r) => r.score).filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function cmdShow(args: Args): number {
  if (args.positional.length !== 1) throw new UsageError("bench show takes one <run>");
  const by = args.values.by?.at(-1);
  if (by !== undefined && !["benchmark", "subject", "criterion"].includes(by)) throw new UsageError("--by takes benchmark, subject, or criterion");
  const s = loadSummary(resolveRun(args.positional[0]));
  const criteria = criterionMeans(s);
  if (args.bools.json) {
    printJson({ ...s, criteria });
    return 0;
  }
  const out: string[] = [header(s)];
  const labels = s.subjects.map((m) => m.label);
  const cell = (b: string, l: string) => s.cells.find((c) => c.benchmark === b && c.subject === l)?.score ?? null;
  if (by === undefined || by === "subject") {
    out.push(section("Score by subject"), barChart(s.subjects.map((m) => ({ label: m.label, value: m.score, note: runsNote(m) }))));
    if (by === "subject") out.push("", subjectTable(s));
  }
  if (by === undefined || by === "benchmark") {
    out.push(section("Score by benchmark"), barChart(s.benchmarks.map((m) => ({ label: m.id, value: m.score, note: runsNote(m) }))));
    out.push(section("Benchmark × subject"), heatMap(s.benchmarks.map((b) => b.id), labels, cell));
    if (by === "benchmark") {
      out.push(
        "",
        table(
          ["benchmark", " runs", " score", " checks", " judge", " spread"],
          s.benchmarks.map((m) => [m.id, String(m.runs), fmtScore(m.score), fmtScore(m.checks), fmtScore(m.judge), fmtScore(m.spread)]),
        ),
      );
    }
  }
  if (by === "criterion") {
    for (const b of s.benchmarks) {
      out.push(section(`${b.id}: judge score per rubric line (1-5)`));
      for (const c of s.rubrics[b.id] ?? []) {
        const rows = criteria.filter((x) => x.benchmark === b.id && x.criterion === c.id);
        out.push(`  ${c.id}: ${c.name} ${dim(`(weight ${c.weight})`)}`);
        const w = Math.max(...rows.map((r) => r.subject.length), 1);
        for (const r of rows) {
          out.push(`    ${r.subject.padEnd(w)}  ${bar(r.mean === null ? null : ((r.mean - 1) / 4) * 100, 25)} ${r.mean === null ? "  —" : r.mean.toFixed(2)}`);
        }
      }
    }
  }
  if (by === undefined) {
    out.push(
      section("Runs"),
      table(
        ["benchmark", "subject", "repeat", "status", " score", " checks", " judge", " spread", " time"],
        s.runs.map((r) => [r.benchmark, r.subject, `r${r.repeat}`, r.status, fmtScore(r.score), fmtScore(r.checks_score), fmtScore(r.judge_score), fmtScore(r.judge_spread), fmtDuration(r.duration_ms)]),
      ),
    );
    const failed = s.runs.filter((r) => r.error);
    if (failed.length) out.push(section("Errors"), ...failed.map((r) => `  ${r.benchmark} ${r.subject} r${r.repeat}: ${dim(r.error!.split("\n")[0])}`));
  }
  console.log(out.join("\n"));
  return 0;
}

function cmdCompare(args: Args): number {
  if (args.positional.length < 2) throw new UsageError("bench compare takes two or more <run>s");
  const runs = args.positional.map((ref) => {
    const dir = resolveRun(ref);
    return { ref, dir, summary: loadSummary(dir) };
  });
  const names = runs.map((_, i) => String.fromCharCode(65 + i));
  const labels = [...new Set(runs.flatMap((r) => r.summary.subjects.map((s) => s.label)))];
  const ids = [...new Set(runs.flatMap((r) => r.summary.benchmarks.map((b) => b.id)))];
  const delta = (a: number | null, b: number | null) => (a === null || b === null ? null : b - a);
  const rowsFor = <T extends { score: number | null }>(key: string, pick: (s: Summary) => T | undefined) => {
    const scores = runs.map((r) => pick(r.summary)?.score ?? null);
    return { key, scores, deltas: scores.slice(1).map((s) => delta(scores[0], s)) };
  };
  const subjects = labels.map((l) => rowsFor(l, (s) => s.subjects.find((x) => x.label === l)));
  const benchmarks = ids.map((id) => rowsFor(id, (s) => s.benchmarks.find((x) => x.id === id)));
  if (args.bools.json) {
    printJson({
      runs: runs.map((r, i) => ({ name: names[i], ref: r.ref, dir: r.dir, experiment: r.summary.experiment, timestamp: r.summary.timestamp, status: r.summary.status })),
      subjects: subjects.map((r) => ({ label: r.key, scores: r.scores, deltas: r.deltas })),
      benchmarks: benchmarks.map((r) => ({ id: r.key, scores: r.scores, deltas: r.deltas })),
    });
    return 0;
  }
  const heads = [...names.map((n) => ` ${n}`), ...names.slice(1).map((n) => ` Δ ${n}−A`)];
  const render = (rows: typeof subjects) => rows.map((r) => [r.key, ...r.scores.map(fmtScore), ...r.deltas.map(fmtDelta)]);
  const out = [
    bold(`Comparing ${runs.length} experiment runs`),
    ...runs.map((r, i) => `  ${names[i]}  ${r.summary.experiment}/${r.summary.timestamp}  ${dim(`${r.summary.status}, ${plural(r.summary.runs.length, "run")}`)}`),
    section("Score by subject"),
    table(["subject", ...heads], render(subjects)),
    "",
    ...subjects.flatMap((r) => [`  ${r.key}`, barChart(r.scores.map((v, i) => ({ label: `  ${names[i]}`, value: v })), 30)]),
    section("Score by benchmark"),
    table(["benchmark", ...heads], render(benchmarks)),
  ];
  console.log(out.join("\n"));
  return 0;
}

async function cmdSandbox(args: Args): Promise<number> {
  if (args.positional[0] !== "build" || args.positional.length !== 1) throw new UsageError("usage: bench sandbox build");
  if (!dockerAvailable()) throw new UserError("Docker is not available (`docker info` fails)");
  const ok = await buildImages((line) => console.log(bold(line)));
  return ok ? 0 : 1;
}

function harnessArg(args: Args, cmd: string): Harness {
  const h = args.positional[0];
  if (args.positional.length !== 1 || !h) throw new UsageError(`usage: bench ${cmd} <harness>  (${HARNESSES.join(", ")})`);
  if (!(HARNESSES as readonly string[]).includes(h)) throw new UsageError(`unknown harness "${h}" (${HARNESSES.join(", ")})`);
  return h as Harness;
}

async function cmdHarnesses(args: Args): Promise<number> {
  const list = await listHarnesses();
  if (args.bools.json) printJson(list);
  else console.log(table(["harness", "installed", "version", "binary"], list.map((h) => [h.harness, h.installed ? "yes" : "no", h.version ?? "—", h.binary ?? "—"])));
  return 0;
}

async function cmdModels(args: Args): Promise<number> {
  const res = await listModels(harnessArg(args, "models"));
  if (args.bools.json) printJson(res);
  else {
    console.log(table(["model", "name", " context", "thinking", "images"], res.models.map((m) => [m.id, m.name, m.context_window ? String(m.context_window) : "—", m.thinking?.join(",") || "—", m.images === null ? "—" : m.images ? "yes" : "no"])));
    if (res.error) console.log(`! ${res.error}`);
  }
  return res.error && res.models.length === 0 ? 1 : 0;
}

function cmdAgents(args: Args): number {
  const list = listAgents(harnessArg(args, "agents"));
  if (args.bools.json) printJson(list);
  else console.log(table(["agent", "source", "model", "thinking", "description"], list.map((a) => [a.id, a.source, a.model ?? "—", a.thinking ?? "—", (a.description ?? "").slice(0, 70)])));
  return 0;
}

async function cmdUi(args: Args): Promise<number> {
  if (args.positional.length) throw new UsageError("bench ui takes no arguments");
  const port = Number(args.values.port?.at(-1) ?? 7420);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError("--port takes a port number");
  const url = startUiServer({ port, host: args.values.host?.at(-1) ?? "127.0.0.1" });
  console.log(`bench ui: ${url}  (Ctrl-C stops the UI; runs started from it keep going)`);
  if (args.bools.open) {
    try {
      Bun.spawn([process.platform === "darwin" ? "open" : "xdg-open", url], { stdio: ["ignore", "ignore", "ignore"] }).unref();
    } catch {
      console.error(`bench: could not open a browser; visit ${url}`);
    }
  }
  return new Promise<number>(() => {});
}

async function cmdInit(args: Args): Promise<number> {
  if (args.positional.length > 1) throw new UsageError("bench init takes at most one path");
  const dir = initDir(args.positional[0] ?? ".");
  const name = args.values.name?.at(-1) ?? path.basename(path.basename(dir) === "benchmarks" ? path.dirname(dir) : dir);
  const omp = await listModels("omp");
  // The model omp already runs with by default, when omp lists it; else one that reports thinking levels; else the first listed.
  const preferred = ompDefaultModel();
  const model = (omp.models.find((m) => m.id === preferred) ?? omp.models.find((m) => m.thinking?.length) ?? omp.models[0])?.id ?? MODEL_PLACEHOLDER;
  const r = initRoot(dir, { name, model, force: args.bools.force === true });
  const rel = path.relative(process.cwd(), dir) || ".";
  console.log(`${bold(name)}: benchmarks root at ${dir}`);
  for (const f of r.written) console.log(`  + ${f}`);
  for (const f of r.kept) console.log(dim(`  = ${f} (exists, kept)`));
  console.log(`
next steps:
  cd ${rel}
  ${model === MODEL_PLACEHOLDER ? "set both `model:` lines in experiments/example.yaml (see `bench models omp`)" : `check the model in experiments/example.yaml (${model}); \`bench models omp\` lists the others`}
  bench validate example/easy/hello-fix   # the sample benchmark's checks fail on the start and pass on reference/
  bench check experiments/example.yaml
  bench run experiments/example.yaml
  bench ui`);
  return 0;
}

const COMMANDS: Record<string, { flags: string[]; run: (a: Args) => number | Promise<number> }> = {
  run: { flags: [...SELECTOR_FLAGS, "parallel", "dry-run", "include-disabled", "json"], run: cmdRun },
  list: { flags: [...SELECTOR_FLAGS, "json"], run: cmdList },
  validate: { flags: ["json"], run: cmdValidate },
  check: { flags: [...SELECTOR_FLAGS, "include-disabled", "json"], run: cmdCheck },
  results: { flags: ["json"], run: cmdResults },
  show: { flags: ["by", "json"], run: cmdShow },
  compare: { flags: ["json"], run: cmdCompare },
  sandbox: { flags: [], run: cmdSandbox },
  harnesses: { flags: ["json"], run: cmdHarnesses },
  models: { flags: ["json"], run: cmdModels },
  agents: { flags: ["json"], run: cmdAgents },
  ui: { flags: ["port", "host", "open"], run: cmdUi },
  init: { flags: ["name", "force"], run: cmdInit },
};

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(USAGE);
    return cmd ? 0 : 2;
  }
  const spec = COMMANDS[cmd];
  if (!spec) throw new UsageError(`unknown command "${cmd}"`);
  const args = parseArgs(rest, spec.flags);
  if (args.bools.help) {
    console.log(USAGE);
    return 0;
  }
  return spec.run(args);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) {
    console.error(`bench: ${e.message}\n\n${USAGE}`);
    process.exitCode = 2;
  } else if (e instanceof UserError) {
    console.error(`bench: ${e.message}`);
    process.exitCode = 1;
  } else throw e;
}
