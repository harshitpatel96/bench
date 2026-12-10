// Command line tools. `bun server/cli.ts validate [task-id ...]` proves that each task is
// sound: setup works, the checks fail on the untouched fixture, and they pass on reference/.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyTree, loadSubjects, loadTasks } from "./catalog";
import type { CheckResult, TaskDef } from "./types";
import { captureDiff, installHidden, prepareRepo, runChecks } from "./workspace";

function tail(text: string, lines: number): string {
  return text.trimEnd().split("\n").slice(-lines).map((l) => `      ${l}`).join("\n");
}

async function checksOn(task: TaskDef, repo: string, overlay?: string): Promise<CheckResult[]> {
  const base = await prepareRepo(task, repo);
  if (overlay) copyTree(overlay, repo);
  captureDiff(repo, base); // stages the change, as a real run does before checks
  installHidden(task, repo);
  return runChecks(task, repo, base);
}

async function validateTask(task: TaskDef): Promise<{ problems: string[]; notes: string[] }> {
  const problems: string[] = [];
  const notes: string[] = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `agent-bench-validate-${task.id}-`));
  try {
    const base = await checksOn(task, path.join(tmp, "fixture"));
    const passed = base.filter((r) => r.passed).length;
    notes.push(`fixture: ${passed}/${base.length} checks pass`);
    if (base.length > 0 && passed === base.length) problems.push("every check passes on the untouched fixture, so the checks prove nothing");
    const reference = path.join(task.dir, "reference");
    if (fs.existsSync(reference)) {
      const ref = await checksOn(task, path.join(tmp, "reference"), reference);
      notes.push(`reference: ${ref.filter((r) => r.passed).length}/${ref.length} checks pass`);
      for (const r of ref.filter((r) => !r.passed)) {
        problems.push(`check "${r.id}" fails on reference/ (exit ${r.exit_code}):\n${tail(r.output, 15)}`);
      }
    } else if (task.checks.length > 0) {
      notes.push("no reference/ folder, so nothing proves that the checks can pass");
    }
  } catch (e) {
    problems.push((e as Error).message);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { problems, notes };
}

async function validate(ids: string[]): Promise<number> {
  const { tasks, errors } = loadTasks();
  const subjects = loadSubjects();
  let bad = 0;
  for (const e of [...errors, ...subjects.errors]) {
    console.log(`✗ ${e.path}\n    ${e.error}`);
    bad++;
  }
  for (const id of ids.filter((id) => !tasks.some((t) => t.id === id))) {
    console.log(`✗ ${id}: no such task`);
    bad++;
  }
  const selected = ids.length > 0 ? tasks.filter((t) => ids.includes(t.id)) : tasks;
  for (const task of selected) {
    const { problems, notes } = await validateTask(task);
    console.log(`${problems.length ? "✗" : "✓"} ${task.category}/${task.id}  (${notes.join("; ")})`);
    for (const p of problems) console.log(`    ${p}`);
    if (problems.length) bad++;
  }
  console.log(`\n${selected.length} tasks, ${subjects.subjects.length} subjects, ${bad} with problems`);
  return bad ? 1 : 0;
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "validate") {
  process.exit(await validate(args));
} else {
  console.log("usage: bun server/cli.ts validate [task-id ...]");
  process.exit(2);
}
