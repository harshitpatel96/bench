// Starts one subject (an agent under test, a role player, or a judge) with a prompt in a
// folder, on this machine or in a container, and saves its prompt, raw output, readable
// transcript, and final message.
import fs from "node:fs";
import path from "node:path";
import { OMP_OVERLAY, type Usage, buildCommand, createParser } from "./harness";
import { type Container, type Place, type ProcResult, execIn, prepareContainer, visiblePath } from "./sandbox";
import type { Subject } from "./types";

/**
 * Variables that the shell running bench may have, and that would make a nested CLI think
 * it runs inside another agent session.
 */
const SESSION_VARS = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "OMPCODE",
  "OMP_BASH_SESSION",
  "PI_SESSION_FILE",
  "PI_SESSION_ID",
  "PI_TERMINAL_OWNER_PID",
  "PI_TOOL_CALL_ID",
  "PI_TOUCH_ID",
  "PI_TOUCH_SOCK",
  "PI_TOUCH_SYNC",
];

export interface SubjectResult {
  proc: ProcResult;
  usage: Usage;
  final_message: string;
}

/** Splits a byte stream into lines and calls `onLine` for each complete line. */
function lineSplitter(onLine: (line: string) => void): { push(chunk: Buffer): void; end(): void } {
  const decoder = new TextDecoder();
  let rest = "";
  return {
    push(chunk) {
      const parts = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = parts.pop()!;
      for (const p of parts) onLine(p);
    },
    end() {
      rest += decoder.decode();
      if (rest) onLine(rest);
      rest = "";
    },
  };
}

export interface RunSubjectOptions {
  subject: Subject;
  prompt: string;
  /** Host folder the subject works in. */
  cwd: string;
  /** Gets prompt.md, transcript.md, raw.jsonl, stderr.log, final.md, and agent-prompt.md. */
  outDir: string;
  /** Fresh scratch folder outside `cwd` for the prompt, agent, and container files. Removed afterwards. */
  scratch: string;
  sandbox: { kind: "none" } | { kind: "docker"; image: string };
  /** A judge: no BENCH_* variables at all, so nothing names the run, subject, or model. */
  judge: boolean;
  /** First line of transcript.md. */
  title: string;
  timeout_ms: number;
  signal?: AbortSignal;
}

export async function runSubject(opts: RunSubjectOptions): Promise<SubjectResult> {
  const { subject, prompt, cwd, outDir, scratch } = opts;
  const io = path.join(scratch, "io");
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(io, { recursive: true });
  fs.writeFileSync(path.join(outDir, "prompt.md"), prompt);
  fs.writeFileSync(path.join(io, "prompt.md"), prompt);
  if (subject.agent_prompt !== undefined) {
    fs.writeFileSync(path.join(io, "agent-prompt.md"), subject.agent_prompt);
    fs.writeFileSync(path.join(outDir, "agent-prompt.md"), subject.agent_prompt);
  }
  if (subject.harness === "omp") fs.writeFileSync(path.join(io, "omp-overlay.yml"), OMP_OVERLAY);

  let place: Place = { kind: "host" };
  let container: Container | null = null;
  if (opts.sandbox.kind === "docker") {
    // The logins must outlive the subject's time limit, plus a margin for startup.
    container = await prepareContainer(subject.harness, path.join(scratch, "box"), { model: subject.model, validForMs: opts.timeout_ms + 120_000 });
    place = {
      kind: "docker",
      image: opts.sandbox.image,
      workdir: cwd,
      home: container.home,
      mounts: [...container.mounts, { host: io, container: "/bench", readonly: false }],
    };
  }
  const seen = (p: string) => visiblePath(place, p);
  const command = buildCommand(subject, {
    prompt,
    promptFile: seen(path.join(io, "prompt.md")),
    workdir: seen(cwd),
    runDir: seen(io),
    agentFile: subject.agent_prompt !== undefined ? seen(path.join(io, "agent-prompt.md")) : null,
    ompOverlay: subject.harness === "omp" ? seen(path.join(io, "omp-overlay.yml")) : null,
  });
  const argv = container ? container.wrap(command.argv) : command.argv;
  const stdin = command.stdin;

  const env: Record<string, string | undefined> = {};
  if (place.kind === "host") {
    for (const k of SESSION_VARS) env[k] = undefined;
    for (const k of Object.keys(process.env)) if (k.startsWith("BENCH_")) env[k] = undefined;
  }
  Object.assign(env, container?.env, subject.env);
  if (!opts.judge) {
    Object.assign(env, {
      BENCH_WORKDIR: seen(cwd),
      BENCH_PROMPT_FILE: seen(path.join(io, "prompt.md")),
      BENCH_RUN_DIR: seen(io),
      ...(subject.model ? { BENCH_MODEL: subject.model } : {}),
    });
  }

  const parser = createParser(subject.harness);
  const rawFd = fs.openSync(path.join(outDir, "raw.jsonl"), "w");
  const stderrFd = fs.openSync(path.join(outDir, "stderr.log"), "w");
  for (const note of container?.notes ?? []) fs.writeSync(stderrFd, `bench: ${note}\n`);
  const transcriptFd = fs.openSync(path.join(outDir, "transcript.md"), "w");
  fs.writeSync(transcriptFd, `# ${opts.title}\n\n`);
  const lines = lineSplitter((line) => {
    const text = parser.line(line);
    if (text !== null) fs.writeSync(transcriptFd, `${text}\n`);
  });
  let proc: ProcResult;
  try {
    proc = await execIn(place, {
      argv,
      cwd,
      env,
      stdin,
      timeout_ms: opts.timeout_ms,
      signal: opts.signal,
      onStdout: (c) => {
        fs.writeSync(rawFd, c);
        lines.push(c);
      },
      onStderr: (c) => fs.writeSync(stderrFd, c),
    });
    lines.end();
  } finally {
    fs.closeSync(rawFd);
    fs.closeSync(stderrFd);
    fs.closeSync(transcriptFd);
  }
  const { final_message, ...usage } = parser.result();
  fs.writeFileSync(path.join(outDir, "final.md"), final_message);
  // Files a `command` subject wrote to {run_dir}.
  for (const name of fs.readdirSync(io)) {
    if (["prompt.md", "agent-prompt.md", "omp-overlay.yml"].includes(name)) continue;
    fs.cpSync(path.join(io, name), path.join(outDir, "run_dir", name), { recursive: true });
  }
  fs.rmSync(scratch, { recursive: true, force: true });
  return { proc, usage, final_message };
}
