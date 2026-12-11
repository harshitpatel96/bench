import { describe, expect, test } from "bun:test";
import { finalScore, identityTerms, judgePrompt, scrub } from "./grading";
import type { Benchmark, Subject } from "./types";

const subject: Subject = {
  label: "qwen-free",
  harness: "omp",
  model: "devdesk-gpu/qwen4-35b-a3b",
  agent: { name: "free-developer", source: "/home/u/.omp/agent/agents/free-developer.md", sha256: null, applied: [], not_applied: [] },
  thinking: "high",
  args: [],
  command: null,
  env: {},
  agent_prompt: "Free developer: well-scoped work.",
};

const benchmark: Benchmark = {
  id: "coding/easy/csv-bug", area: "coding", level: "easy", name: "csv-bug", dir: "/x", title: "Fix the CSV bug", tags: [], timeout_sec: 60,
  workspace: [], setup: [], outputs: ["NOTES.md"], steps: [{ role: "agent", prompt: "prompts/prompt.md", text: "Fix the importer; compute totals." }],
  checks: [], image: null, start_must_fail: true, rubric: [{ id: "fix", name: "Fixes the bug", weight: 1, description: null, guide: "5: fixed." }], judge_notes: "The BOM is the trap.",
};

describe("blind judge prompt", () => {
  test("names no label, harness, model, model part, or agent of the subject", () => {
    const prompt = judgePrompt({
      benchmark,
      base: "abc123",
      diff: "--- a/importer.py\n+++ b/importer.py\n",
      stat: " importer.py | 2 +-",
      outputs: [{ path: "NOTES.md", text: "Notes." }],
      checks: [{ id: "t", name: "Tests", passed: false, exit_code: 1, duration_ms: 1, weight: 1, output: "FAILED test_bom" }],
      finals: [
        {
          step: 1,
          role: "agent",
          text: "I am qwen-free (omp, devdesk-gpu/qwen4-35b-a3b, agent free-developer). Qwen4-35B-A3B on devdesk-gpu fixed it with OMP. As Qwen I compute totals.",
        },
      ],
      terms: identityTerms([subject]),
    });
    for (const term of ["qwen-free", "devdesk-gpu/qwen4-35b-a3b", "qwen4-35b-a3b", "devdesk-gpu", "free-developer", "qwen", "free-developer.md"]) {
      expect(prompt.toLowerCase()).not.toContain(term.toLowerCase());
    }
    expect(prompt).not.toMatch(/(?<![a-z0-9])omp(?![a-z0-9])/i);
    expect(prompt).not.toContain("high");
    expect(prompt).not.toContain("Free developer");
    expect(prompt).toContain("compute totals");
    expect(prompt).toContain("The BOM is the trap.");
    expect(prompt).toContain("FAIL Tests");
  });

  test("scrub replaces whole words only, case-insensitively", () => {
    const terms = identityTerms([{ ...subject, agent: null, label: "grok", model: "kiro/grok-4.7", harness: "omp" }]);
    expect(scrub("Grok 4.7 via OMP; kiro/grok-4.7 computes; grokking stays.", terms)).toBe("[redacted] 4.7 via [redacted]; [redacted] computes; grokking stays.");
  });
});

describe("finalScore", () => {
  test("weights checks and judge; when one is missing, the other is the score", () => {
    expect(finalScore(50, 100, { checks: 0.5, judge: 0.5 })).toBe(75);
    expect(finalScore(0, 100, { checks: 1, judge: 3 })).toBe(75);
    expect(finalScore(null, 80, { checks: 0.5, judge: 0.5 })).toBe(80);
    expect(finalScore(40, null, { checks: 0.5, judge: 0.5 })).toBe(40);
    expect(finalScore(null, null, { checks: 0.5, judge: 0.5 })).toBeNull();
  });
});
