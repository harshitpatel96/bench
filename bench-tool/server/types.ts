// Shared shapes for the catalog (tasks, subjects), runs, and the HTTP API.

/** An automated check that runs in the work folder after the agent finishes. */
export interface CheckDef {
  id: string;
  name: string;
  /** Shell command, run with `bash -c` in the work folder. */
  run: string;
  weight: number;
  timeout_sec: number;
}

/** One rubric line. The LLM judge and the human both score it from 1 to 5. */
export interface Criterion {
  id: string;
  name: string;
  weight: number;
  /** What a 5 and a 1 look like. The judge and the rating form show it. */
  guide: string;
}

export interface TaskDef {
  /** Folder name: tasks/<category>/<id>/. Unique across categories. */
  id: string;
  /** Parent folder name, for example code, docs, review. */
  category: string;
  title: string;
  tags: string[];
  /** Sent to the subject as its prompt. */
  prompt: string;
  timeout_sec: number;
  /** Shell commands run in the work folder after the base commit, with BENCH_TASK_DIR set. */
  setup: string[];
  /** Files (relative paths or globs) that the agent must write. Saved as artifacts. */
  outputs: string[];
  checks: CheckDef[];
  rubric: Criterion[];
  /** Private to the judge: ground truth, planted bugs, facts the docs must state. */
  judge_notes: string;
  /** Absolute path of the task folder. */
  dir: string;
}

/** Which output parser reads the subject's stdout. */
export type Harness = "claude" | "codex" | "kiro" | "omp" | "text";

/** A thing under test: a harness + model + agent, or a workflow script. */
export interface SubjectDef {
  /** File name without .yaml: subjects/<id>.yaml. */
  id: string;
  name: string;
  harness: Harness;
  /** Display label, and the value of {model} in the command. */
  model: string;
  /**
   * argv. Placeholders: {model} {prompt} {prompt_file} {workdir} {run_dir} {bench_root}.
   * Without {prompt} or {prompt_file}, the prompt goes to stdin.
   */
  command: string[];
  env: Record<string, string>;
  notes: string;
  /** The New batch form selects this subject as the judge by default. */
  default_judge: boolean;
  file: string;
}

export interface CatalogError {
  path: string;
  error: string;
}

export type RunStatus =
  | "queued"
  | "preparing"
  | "running"
  | "checking"
  | "judging"
  | "done"
  | "failed"
  | "timeout"
  | "cancelled";

export const ACTIVE_STATUSES: readonly RunStatus[] = ["queued", "preparing", "running", "checking", "judging"];

export type Verdict = "accept" | "minor-edits" | "major-edits" | "reject";

export interface CheckResult {
  id: string;
  name: string;
  passed: boolean;
  exit_code: number | null;
  /** Combined stdout and stderr, cut to 64 KiB. */
  output: string;
  duration_ms: number;
  weight: number;
}

export interface CriterionScore {
  id: string;
  /** 1 to 5. */
  score: number;
  rationale: string;
}

export interface Judgement {
  judge_subject_id: string;
  status: "pending" | "done" | "failed";
  scores: CriterionScore[];
  summary: string;
  /** 0 to 100, weighted by the rubric. */
  score: number | null;
  error: string | null;
  cost_usd: number | null;
  created_at: number;
}

export interface Rating {
  /** Criterion id to 1..5. Missing criteria are not rated. */
  scores: Record<string, number>;
  verdict: Verdict | null;
  notes: string;
  /** 0 to 100 from `scores`, weighted by the rubric. */
  score: number | null;
  updated_at: number;
}

/** Usage numbers that a harness parser reads from the subject's output. */
export interface Usage {
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
}

export interface RunSummary {
  id: string;
  batch_id: string;
  batch_label: string;
  task_id: string;
  task_title: string;
  category: string;
  subject_id: string;
  subject_name: string;
  repeat_index: number;
  status: RunStatus;
  error: string | null;
  exit_code: number | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  /** Agent time only, without checks and judging. */
  duration_ms: number | null;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  /** 0 to 100: weighted share of passed checks. Null when the task has no checks. */
  checks_score: number | null;
  judge_score: number | null;
  human_score: number | null;
  verdict: Verdict | null;
  judge_status: "none" | Judgement["status"];
  judge_subject_id: string | null;
  /** The subject's time limit, from the task. */
  timeout_sec: number;
  /** What an active run does now, for example the last transcript line. Null when the run is not active. */
  activity: string | null;
}

export interface RunDetail extends RunSummary {
  prompt: string;
  /** Snapshots taken when the run was queued. */
  task: TaskDef;
  subject: SubjectDef;
  checks: CheckResult[];
  judgement: Judgement | null;
  rating: Rating | null;
  /** Paths relative to the run folder, readable with GET /api/runs/:id/artifact?path=. */
  artifacts: string[];
}

export interface BatchSummary {
  id: string;
  label: string;
  created_at: number;
  judge_subject_id: string | null;
  repeats: number;
  counts: Partial<Record<RunStatus, number>>;
  /** When the first run started. */
  started_at: number | null;
  /** When the last run finished. */
  finished_at: number | null;
  /** Mean wall time of a finished run (done, failed, timeout), from start to finish, checks and judge included. */
  mean_run_ms: number | null;
}

/** A finished run for charts. `score` is the leaderboard score: human_score ?? judge_score. */
export interface ChartRun extends RunSummary {
  score: number | null;
}

/** One rubric line of one finished run, with the judge's and the owner's 1-5 score. */
export interface ChartCriterion {
  run_id: string;
  subject_id: string;
  task_id: string;
  category: string;
  criterion_id: string;
  criterion_name: string;
  weight: number;
  judge: number | null;
  human: number | null;
}

export interface ChartsResponse {
  runs: ChartRun[];
  criteria: ChartCriterion[];
}
