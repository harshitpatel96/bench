// Shapes shared by the catalog, the experiment loader, the runner, and the results.

export const HARNESSES = ["omp", "claude", "codex", "kiro", "command"] as const;
export type Harness = (typeof HARNESSES)[number];

export type Sandbox = "none" | "docker";

/** An automated check that runs in the work folder after the agent finishes. */
export interface CheckDef {
  id: string;
  name: string;
  /** Shell command, run with `bash -c` in the work folder. */
  run: string;
  weight: number;
  timeout_sec: number;
}

/** One rubric line: a `## <id>: <name> (weight <n>)` heading of rubric.md. */
export interface Criterion {
  id: string;
  name: string;
  weight: number;
  /** The `Measures:` line under the heading: one sentence on what the line measures. Null without one. */
  description: string | null;
  /** The text under the heading: what a 5 and a 1 look like. */
  guide: string;
}

export interface WorkspaceCopy {
  /** Path inside the benchmark folder. */
  from: string;
  /** Path inside the work folder; "." is its root. */
  to: string;
}

export interface Step {
  role: string;
  /** Path of the prompt file inside the benchmark folder. */
  prompt: string;
  /** The prompt text. */
  text: string;
}

export interface Benchmark {
  /** `<area>/<level>/<name>`. */
  id: string;
  area: string;
  level: string;
  name: string;
  /** Absolute path of the benchmark folder. */
  dir: string;
  title: string;
  tags: string[];
  timeout_sec: number;
  workspace: WorkspaceCopy[];
  setup: string[];
  outputs: string[];
  steps: Step[];
  checks: CheckDef[];
  /** `sandbox.image` of benchmark.yaml. */
  image: string | null;
  /** `validate.start_must_fail` of benchmark.yaml: `bench validate` wants a check to fail on the untouched start. */
  start_must_fail: boolean;
  rubric: Criterion[];
  judge_notes: string;
}

/** The agent of a subject, as resolved before the run. */
export interface AgentInfo {
  /** The agent's name, as the harness knows it. */
  name: string;
  /** The agent file that was read, or null when the harness resolves the name itself and no file was found. */
  source: string | null;
  /** sha256 of the prompt text that bench applies, or of the agent file that the harness loads. */
  sha256: string | null;
  /** Front matter fields that bench turned into harness flags. */
  applied: string[];
  /** Front matter fields that no harness flag covers. */
  not_applied: string[];
}

/** An agent under test, a role player, or a judge, with defaults resolved. */
export interface Subject {
  label: string;
  harness: Harness;
  /** The model given to the harness, or null for the harness default. */
  model: string | null;
  agent: AgentInfo | null;
  thinking: string | null;
  args: string[];
  /** argv of a `harness: command` subject. */
  command: string[] | null;
  env: Record<string, string>;
  /** The agent prompt that bench appends (omp agents, claude agent files). Not written to results. */
  agent_prompt?: string;
  /** Extra harness flags from the agent front matter (omp `--tools=`, claude `--agents` JSON). Not written to results. */
  agent_args?: string[];
}

export interface Scoring {
  checks: number;
  judge: number;
}

/** A test of an experiment with the defaults applied. */
export interface Test {
  /** Position in the experiment's `tests`, from 0. */
  index: number;
  benchmark: string;
  enabled: boolean;
  repeats: number;
  subjects: Subject[];
  roles: Record<string, Subject[]>;
  judges: Subject[];
  sandbox: Sandbox;
  image: string | null;
  /** null: docker when Docker is available and supports the judge's harness, else none. */
  judge_sandbox: Sandbox | null;
  timeout_multiplier: number;
  retries: number;
  scoring: Scoring;
  env: Record<string, string>;
}

export interface Experiment {
  name: string;
  description: string;
  parallel: number;
  file: string;
  tests: Test[];
}

export interface Selectors {
  area: string[];
  level: string[];
  test: string[];
  subject: string[];
  tag: string[];
}

export interface PlannedStep {
  index: number;
  role: string;
  prompt: string;
  text: string;
  subjects: Subject[];
}

/** One run of the matrix: a test, one subject, one repeat. */
export interface RunPlan {
  /** `<benchmark with / as __>/<label>/r<n>`, the run's folder under runs/. */
  key: string;
  test: Test;
  benchmark: Benchmark;
  subject: Subject;
  /** From 1. */
  repeat: number;
  steps: PlannedStep[];
  sandbox: Sandbox;
  image: string;
  judge_sandbox: Sandbox;
  /** Limit of each subject invocation, timeout_multiplier applied. */
  timeout_sec: number;
}

/** `judge_failed`: the subject and checks finished, but every judge failed; the run has no score. */
export type RunStatus = "queued" | "running" | "done" | "failed" | "timeout" | "cancelled" | "judge_failed";

/**
 * Tokens and spend as a harness reports them, summed over assistant messages (each counted
 * once). Null where the harness does not report it, never 0 for "unknown". `input_tokens`
 * leaves out cache reads and writes. `credits`: Kiro credits. `peak_context_tokens`: the largest
 * context a message reported, for harnesses that report context size but no token counts.
 */
export interface Usage {
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  cost_usd: number | null;
  credits: number | null;
  peak_context_tokens: number | null;
}

/** One wait after a rate limit, before the same attempt or judge call is tried again. */
export interface RateLimitWait {
  at: string;
  waited_ms: number;
  message: string;
  /** "subject", or "judge <label>". */
  who: string;
}

export interface CheckResult {
  id: string;
  name: string;
  passed: boolean;
  exit_code: number | null;
  duration_ms: number;
  weight: number;
}

export interface CriterionScore {
  id: string;
  /** 1 to 5. */
  score: number;
  rationale: string;
}

export interface JudgeResult {
  label: string;
  harness: Harness;
  model: string | null;
  status: "done" | "failed" | "cancelled";
  error: string | null;
  /** 0 to 100, weighted by the rubric. */
  score: number | null;
  criteria: CriterionScore[];
  summary: string;
  sandbox: Sandbox;
  duration_ms: number;
  cost_usd: number | null;
  /** Missing in run.json written before bench recorded it. */
  usage?: Usage;
}

/** One subject invocation inside a run. */
export interface StepRecord {
  step: number;
  role: string;
  label: string;
  harness: Harness;
  model: string | null;
  agent: AgentInfo | null;
  exit_code: number | null;
  timed_out: boolean;
  duration_ms: number;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  /** Missing in run.json written before bench recorded it. */
  usage?: Usage;
  /** Folder of this step's files, relative to the run folder ("." for a one-step run). */
  dir: string;
}

/** run.json */
export interface RunRecord {
  key: string;
  benchmark: string;
  subject: string;
  repeat: number;
  test: number;
  status: RunStatus;
  error: string | null;
  attempts: number;
  /** Why earlier attempts were retried. */
  retried: string[];
  started_at: string | null;
  finished_at: string | null;
  /** Wall time of the subject steps. */
  duration_ms: number | null;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  sandbox: Sandbox;
  image: string | null;
  judge_sandbox: Sandbox;
  work_dir: string | null;
  base_commit: string | null;
  subject_info: Subject;
  steps: StepRecord[];
  outputs: string[];
  checks: CheckResult[];
  checks_score: number | null;
  judges: JudgeResult[];
  judge_score: number | null;
  /** Highest minus lowest judge score, with two or more judges. */
  judge_spread: number | null;
  score: number | null;
  /** planHash of the run's plan: what a retry compares. Missing in runs written before bench recorded it. */
  plan_hash?: string;
  /** The subject steps' usage, summed. Missing in run.json written before bench recorded it. */
  usage?: Usage;
  /** Every judge's usage, summed. */
  judge_usage?: Usage;
  /** Waits after rate limits, subjects and judges. */
  rate_limited?: RateLimitWait[];
  /** Set once the run's logs (raw streams, transcripts, stderr, work folder) are deleted. */
  logs_deleted?: LogsDeleted;
}

/** When and by whom an experiment run's or a run's logs were deleted. */
export interface LogsDeleted {
  at: string;
  by: "retention" | "user";
}
