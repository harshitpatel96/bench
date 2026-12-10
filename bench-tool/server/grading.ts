// Scores: rubric math, and the LLM judge that grades a finished run.
import fs from "node:fs";
import path from "node:path";
import { JUDGE_TIMEOUT_SEC } from "./config";
import { runSubject } from "./subject";
import type { CheckResult, Criterion, CriterionScore, Judgement, SubjectDef, TaskDef } from "./types";

const DIFF_LIMIT = 60_000;
const OUTPUT_LIMIT = 40_000;
const FINAL_LIMIT = 8_000;

/**
 * 0 to 100 from 1-5 scores, weighted by the rubric. Criteria without a score are
 * left out. Null when nothing is scored.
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

function cut(text: string, limit: number, where: string): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n[cut at ${limit} characters; the full text is in ${where}]`;
}

function readIf(file: string): string {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

function judgePrompt(task: TaskDef, runDir: string, outputs: string[], checks: CheckResult[], base: string): string {
  const diff = readIf(path.join(runDir, "diff.patch"));
  const stat = readIf(path.join(runDir, "diff.stat")).trim();
  const final = readIf(path.join(runDir, "final.md")).trim();
  const rubric = task.rubric
    .map((c) => `- \`${c.id}\`: ${c.name} (weight ${c.weight})${c.guide ? `\n  ${c.guide.replaceAll("\n", "\n  ")}` : ""}`)
    .join("\n");
  const checkLines = checks.length
    ? checks
        .map((c) => {
          const head = `- ${c.passed ? "PASS" : "FAIL"} ${c.name} (weight ${c.weight}, exit ${c.exit_code})`;
          return c.passed ? head : `${head}\n\n\`\`\`\n${c.output.trimEnd().split("\n").slice(-30).join("\n")}\n\`\`\``;
        })
        .join("\n")
    : "This task has no automated checks.";
  const outputText = outputs.length
    ? outputs
        .map((rel) => `### ${rel}\n\n\`\`\`\`\n${cut(readIf(path.join(runDir, "outputs", rel)), OUTPUT_LIMIT, `repo/${rel}`)}\n\`\`\`\``)
        .join("\n\n")
    : task.outputs.length
      ? `The agent wrote none of the expected output files (${task.outputs.join(", ")}).`
      : "This task has no output files besides the code change.";
  const example = JSON.stringify({
    criteria: task.rubric.map((c) => ({ id: c.id, score: 3, rationale: "Specific evidence, with file and line." })),
    summary: "Overall assessment: the most important strength and the most important weakness.",
  });

  return `You grade the work of an AI coding agent on a benchmark task. You did not do the work. Be strict, fair, and specific. Grade only what you can see.

## The task the agent got

${task.prompt}

## What you have

- \`./repo\`: the agent's final work folder, a git repo. \`git -C repo diff ${base}\` shows its change. Hidden files that the agent never saw (for example tests) were copied in after it stopped.
- \`./bench/diff.patch\`: the agent's full change.
- Below: the change, the output files, the automated check results, and the agent's final message.

Read files in \`./repo\` or run its tests when the diff is not enough. Do not change \`./repo\`.

## Grader notes (the agent never saw these)

${task.judge_notes || "None."}

## Rubric

Score each criterion with an integer from 1 to 5: 5 = excellent, 4 = good with small issues, 3 = acceptable with clear problems, 2 = poor, 1 = failed or missing.

${rubric}

## Automated checks

${checkLines}

## The change

\`\`\`
${stat || "(no files changed)"}
\`\`\`

\`\`\`diff
${cut(diff, DIFF_LIMIT, "bench/diff.patch")}
\`\`\`

## Output files

${outputText}

## The agent's final message

${cut(final, FINAL_LIMIT, "the transcript") || "(none)"}

## How to answer

Write your grade as JSON to \`./judgement.json\`, and print the same JSON as your final message. Use each criterion id exactly once:

${example}
`;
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

function parseVerdict(raw: unknown, rubric: Criterion[]): { scores: CriterionScore[]; summary: string } {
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
  return { scores: rubric.map((c) => byId.get(c.id)!), summary: String(doc.summary ?? "") };
}

/**
 * Grades a finished run with `judge`. Reads the run's artifacts from `runDir` and its
 * final repo from `runDir/repo`. Writes judge artifacts to `runDir/judge/`.
 */
export async function judgeRun(opts: {
  task: TaskDef;
  judge: SubjectDef;
  runDir: string;
  base: string;
  checks: CheckResult[];
  signal?: AbortSignal;
}): Promise<Judgement> {
  const { task, judge, runDir } = opts;
  const judgeDir = path.join(runDir, "judge");
  const work = path.join(judgeDir, "work");
  fs.rmSync(judgeDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(work, "bench"), { recursive: true });
  const repo = path.join(runDir, "repo");
  if (fs.existsSync(repo)) fs.cpSync(repo, path.join(work, "repo"), { recursive: true });
  if (fs.existsSync(path.join(runDir, "diff.patch"))) fs.copyFileSync(path.join(runDir, "diff.patch"), path.join(work, "bench", "diff.patch"));
  const outputsDir = path.join(runDir, "outputs");
  const outputs = fs.existsSync(outputsDir) ? (fs.readdirSync(outputsDir, { recursive: true, withFileTypes: true }) as fs.Dirent[]) : [];
  const outputPaths = outputs.filter((d) => d.isFile()).map((d) => path.relative(outputsDir, path.join(d.parentPath, d.name))).sort();

  const started = Date.now();
  const res = await runSubject({
    subject: judge,
    prompt: judgePrompt(task, runDir, outputPaths, opts.checks, opts.base),
    cwd: work,
    outDir: judgeDir,
    timeout_ms: JUDGE_TIMEOUT_SEC * 1000,
    signal: opts.signal,
  });
  const base: Judgement = {
    judge_subject_id: judge.id,
    status: "failed",
    scores: [],
    summary: "",
    score: null,
    error: null,
    cost_usd: res.usage.cost_usd,
    created_at: started,
  };
  fs.rmSync(path.join(work, "repo"), { recursive: true, force: true });
  if (res.proc.cancelled) return { ...base, error: "cancelled" };
  if (res.proc.timed_out) return { ...base, error: `the judge timed out after ${JUDGE_TIMEOUT_SEC} s` };
  try {
    const file = path.join(work, "judgement.json");
    let raw: unknown = null;
    if (fs.existsSync(file)) {
      try {
        raw = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        raw = jsonFromText(fs.readFileSync(file, "utf8"));
      }
    }
    raw ??= jsonFromText(res.final_message) ?? jsonFromText(readIf(path.join(judgeDir, "transcript.txt")));
    const { scores, summary } = parseVerdict(raw, task.rubric);
    const score = rubricScore(task.rubric, Object.fromEntries(scores.map((s) => [s.id, s.score])));
    return { ...base, status: "done", scores, summary, score };
  } catch (e) {
    const exit = res.proc.exit_code === 0 ? "" : ` (judge exit code ${res.proc.exit_code})`;
    return { ...base, error: `${(e as Error).message}${exit}` };
  }
}
