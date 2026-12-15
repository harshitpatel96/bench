// Scores, and the blind LLM judge. A judge sees the task, the rubric, the judge notes, the
// change, the output files, the check results, and the agent's final message with every name
// of the subject scrubbed out. It works in an opaque copy of the final work folder.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { workRoot } from "./config";
import { HARNESS_TERMS } from "./harness";
import { runSubject } from "./subject";
import type { Benchmark, Criterion, CriterionScore, JudgeResult, Sandbox, Scoring, Subject } from "./types";
import { blindCopy, type CheckRun } from "./workspace";

const DIFF_LIMIT = 60_000;
const OUTPUT_LIMIT = 40_000;
const FINAL_LIMIT = 8_000;
const REDACTED = "[redacted]";

/** Word parts of model ids and labels that name nothing in particular. */
const GENERIC: Record<string, true> = {
  agent: true, base: true, chat: true, default: true, global: true, gpu: true, high: true, instruct: true,
  judge: true, latest: true, low: true, max: true, medium: true, mini: true, model: true, preview: true, xhigh: true,
};

/**
 * Every string that could tell a judge which subject did the work: labels, harness names,
 * model ids and their parts (provider, name, family such as "qwen" or "claude"), and agent
 * names. Longest first, so a full model id is replaced before its parts.
 */
export function identityTerms(subjects: Subject[]): string[] {
  const terms = new Set<string>();
  const addParts = (s: string) => {
    for (const tok of s.split(/[/.:_+\-\s]+/)) {
      const word = /^[a-z]+/i.exec(tok)?.[0] ?? "";
      if (word.length >= 3 && !GENERIC[word.toLowerCase()]) terms.add(word);
    }
  };
  for (const s of subjects) {
    terms.add(s.label);
    addParts(s.label);
    for (const t of HARNESS_TERMS[s.harness]) terms.add(t);
    if (s.model) {
      terms.add(s.model);
      for (const part of s.model.split("/")) terms.add(part);
      addParts(s.model);
    }
    if (s.agent) {
      terms.add(s.agent.name);
      addParts(s.agent.name);
      if (s.agent.source) terms.add(path.basename(s.agent.source).replace(/\.[^.]+$/, ""));
    }
  }
  return [...terms].filter((t) => t.trim().length >= 2).sort((a, b) => b.length - a.length);
}

/** Replaces each term (case-insensitive, as a whole word) with [redacted]. */
export function scrub(text: string, terms: string[]): string {
  if (terms.length === 0) return text;
  const alt = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text.replace(new RegExp(`(?<![A-Za-z0-9])(?:${alt})(?![A-Za-z0-9])`, "gi"), REDACTED);
}

function cut(text: string, limit: number, where: string): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n[cut at ${limit} characters; the full text is in ${where}]`;
}

export interface JudgeInput {
  benchmark: Benchmark;
  base: string;
  diff: string;
  stat: string;
  /** Output files the agent wrote, relative to the work folder. */
  outputs: { path: string; text: string }[];
  checks: CheckRun[];
  /** The final message of each subject invocation, in order. Scrubbed here. */
  finals: { step: number; role: string; text: string }[];
  /** From identityTerms over every subject of the run. */
  terms: string[];
}

/** The judge's prompt. Holds nothing that names the subject, its harness, model, or agent. */
export function judgePrompt(input: JudgeInput): string {
  const { benchmark: bm, base } = input;
  const multi = bm.steps.length > 1;
  const task = multi
    ? `## The tasks the agents got, in order\n\n${bm.steps.map((s, i) => `### Step ${i + 1} (${s.role})\n\n${s.text}`).join("\n\n")}`
    : `## The task the agent got\n\n${bm.steps[0].text}`;
  const rubric = bm.rubric
    .map((c) => `- \`${c.id}\`: ${c.name} (weight ${c.weight})${c.guide ? `\n  ${c.guide.replaceAll("\n", "\n  ")}` : ""}`)
    .join("\n");
  const checkLines = input.checks.length
    ? input.checks
        .map((c) => {
          const head = `- ${c.passed ? "PASS" : "FAIL"} ${c.name} (weight ${c.weight}, exit ${c.exit_code})`;
          return c.passed ? head : `${head}\n\n\`\`\`\n${c.output.trimEnd().split("\n").slice(-30).join("\n")}\n\`\`\``;
        })
        .join("\n")
    : "This benchmark has no automated checks.";
  const outputText = input.outputs.length
    ? input.outputs.map((o) => `### ${o.path}\n\n\`\`\`\`\n${cut(o.text, OUTPUT_LIMIT, `repo/${o.path}`)}\n\`\`\`\``).join("\n\n")
    : bm.outputs.length
      ? `The agent wrote none of the expected output files (${bm.outputs.join(", ")}).`
      : "This benchmark has no output files besides the code change.";
  const finals = input.finals.map((f) => ({ ...f, text: cut(scrub(f.text.trim(), input.terms), FINAL_LIMIT, "the transcript") || "(none)" }));
  const finalText = multi
    ? finals.map((f) => `### Step ${f.step} (${f.role})\n\n${f.text}`).join("\n\n")
    : (finals[0]?.text ?? "(none)");
  const example = JSON.stringify({
    criteria: bm.rubric.map((c) => ({ id: c.id, score: 3, rationale: "Specific evidence, with file and line." })),
    summary: "Overall assessment: the most important strength and the most important weakness.",
  });

  return `You grade the work of an AI coding agent on a benchmark task. You did not do the work. Be strict, fair, and specific. Grade only what you can see. You are not told who or what did the work; do not guess.

${task}

## What you have

- \`./repo\`: the final work folder, a git repo. \`git -C repo diff ${base}\` shows the change. Hidden files that the agent never saw (for example tests) were copied in after it stopped.
- \`./bench/diff.patch\`: the full change.
- Below: the change, the output files, the automated check results, and the agent's final message.

Read files in \`./repo\` or run its tests when the diff is not enough. Do not change \`./repo\`.

## Grader notes (the agent never saw these)

${bm.judge_notes || "None."}

## Rubric

Score each criterion with an integer from 1 to 5: 5 = excellent, 4 = good with small issues, 3 = acceptable with clear problems, 2 = poor, 1 = failed or missing.

${rubric}

## Automated checks

${checkLines}

## The change

\`\`\`
${input.stat.trim() || "(no files changed)"}
\`\`\`

\`\`\`diff
${cut(input.diff, DIFF_LIMIT, "bench/diff.patch")}
\`\`\`

## Output files

${outputText}

## The agent's final message

${finalText}

## How to answer

Write your grade as JSON to \`./judgement.json\`, and print the same JSON as your final message. Use each criterion id exactly once:

${example}
`;
}

/**
 * 0 to 100 from 1-5 scores, weighted by the rubric. Criteria without a score are left out.
 * Null when nothing is scored.
 */
export function rubricScore(rubric: Criterion[], scores: Record<string, number>): number | null {
  let total = 0;
  let weight = 0;
  for (const c of rubric) {
    const s = scores[c.id];
    if (s === undefined) continue;
    total += c.weight * ((s - 1) / 4) * 100;
    weight += c.weight;
  }
  return weight ? total / weight : null;
}

/** The panel's score (mean of the judges that scored) and spread (highest minus lowest, with two or more). */
export function panelScore(judges: Pick<JudgeResult, "score">[]): { score: number | null; spread: number | null } {
  const scores = judges.map((j) => j.score).filter((s): s is number => s !== null);
  if (scores.length === 0) return { score: null, spread: null };
  return {
    score: scores.reduce((a, b) => a + b, 0) / scores.length,
    spread: scores.length > 1 ? Math.max(...scores) - Math.min(...scores) : null,
  };
}

/** Weighted mean of the checks and judge scores. When one is missing, the other is the score. */
export function finalScore(checks: number | null, judge: number | null, scoring: Scoring): number | null {
  if (checks === null) return judge;
  if (judge === null) return checks;
  const w = scoring.checks + scoring.judge;
  return w > 0 ? (scoring.checks * checks + scoring.judge * judge) / w : null;
}

/** Finds the last JSON object with a "criteria" list in free text. */
function jsonFromText(text: string): unknown {
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const candidates = [...fenced.reverse(), start >= 0 && end > start ? text.slice(start, end + 1) : ""];
  for (const c of candidates) {
    try {
      const v = JSON.parse(c);
      if (v && Array.isArray(v.criteria)) return v;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

export function parseVerdict(raw: unknown, rubric: Criterion[]): { criteria: CriterionScore[]; summary: string } {
  const doc = raw as { criteria?: unknown; summary?: unknown } | null;
  if (!doc || !Array.isArray(doc.criteria)) throw new Error("the judge gave no JSON with a criteria list");
  const byId = new Map<string, CriterionScore>();
  for (const item of doc.criteria as { id?: unknown; score?: unknown; rationale?: unknown }[]) {
    if (typeof item?.id !== "string") continue;
    const score = Number(item.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) throw new Error(`score for "${item.id}" is not an integer from 1 to 5`);
    byId.set(item.id, { id: item.id, score, rationale: String(item.rationale ?? "") });
  }
  const missing = rubric.filter((c) => !byId.has(c.id)).map((c) => c.id);
  if (missing.length) throw new Error(`the judge left out: ${missing.join(", ")}`);
  return { criteria: rubric.map((c) => byId.get(c.id)!), summary: String(doc.summary ?? "") };
}

function readIf(file: string): string {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

/**
 * Runs one judge in a blind copy of the final work folder at an opaque path under
 * $BENCH_WORK, on this machine or in a container. Writes `<judgesDir>/<label>.json` and the
 * judge's own transcript to `<judgesDir>/<label>/`.
 */
export async function runJudge(opts: {
  judge: Subject;
  prompt: string;
  rubric: Criterion[];
  work: string;
  base: string;
  diff: string;
  judgesDir: string;
  sandbox: Sandbox;
  image: string;
  timeout_ms: number;
  signal?: AbortSignal;
}): Promise<JudgeResult> {
  const { judge } = opts;
  const root = path.join(workRoot(), randomBytes(8).toString("hex"));
  const jwork = path.join(root, "work");
  const outDir = path.join(opts.judgesDir, judge.label);
  const result: JudgeResult = {
    label: judge.label,
    harness: judge.harness,
    model: judge.model,
    status: "failed",
    error: null,
    score: null,
    criteria: [],
    summary: "",
    sandbox: opts.sandbox,
    duration_ms: 0,
    cost_usd: null,
  };
  try {
    blindCopy(opts.work, opts.base, path.join(jwork, "repo"));
    fs.mkdirSync(path.join(jwork, "bench"), { recursive: true });
    fs.writeFileSync(path.join(jwork, "bench", "diff.patch"), opts.diff);
    const res = await runSubject({
      subject: judge,
      prompt: opts.prompt,
      cwd: jwork,
      outDir,
      scratch: path.join(root, "scratch"),
      sandbox: opts.sandbox === "docker" ? { kind: "docker", image: opts.image } : { kind: "none" },
      judge: true,
      title: `Judge ${judge.label}`,
      timeout_ms: opts.timeout_ms,
      signal: opts.signal,
    });
    result.duration_ms = res.proc.duration_ms;
    result.cost_usd = res.usage.cost_usd;
    result.usage = res.usage;
    if (res.proc.cancelled) {
      result.status = "cancelled";
      result.error = "cancelled";
    } else if (res.proc.timed_out) {
      result.error = `the judge timed out after ${Math.round(opts.timeout_ms / 1000)} s`;
    } else {
      const file = path.join(jwork, "judgement.json");
      let raw: unknown = null;
      if (fs.existsSync(file)) {
        try {
          raw = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {
          raw = jsonFromText(fs.readFileSync(file, "utf8"));
        }
      }
      raw ??= jsonFromText(res.final_message) ?? jsonFromText(readIf(path.join(outDir, "transcript.md")));
      try {
        const verdict = parseVerdict(raw, opts.rubric);
        result.criteria = verdict.criteria;
        result.summary = verdict.summary;
        result.score = rubricScore(opts.rubric, Object.fromEntries(verdict.criteria.map((s) => [s.id, s.score])));
        result.status = "done";
      } catch (e) {
        const exit = res.proc.exit_code === 0 ? "" : ` (judge exit code ${res.proc.exit_code})`;
        result.error = `${(e as Error).message}${exit}`;
      }
    }
  } catch (e) {
    result.error = (e as Error).message;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  fs.mkdirSync(opts.judgesDir, { recursive: true });
  fs.writeFileSync(path.join(opts.judgesDir, `${judge.label}.json`), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}
