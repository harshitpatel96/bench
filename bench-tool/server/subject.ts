// Runs one subject (an agent under test, or the judge) with a prompt in a folder, and
// writes its prompt, raw output, readable transcript, and final message to `outDir`.
import fs from "node:fs";
import path from "node:path";
import { BENCH_ROOT } from "./config";
import { createParser } from "./harness";
import type { SubjectDef, Usage } from "./types";
import { type ProcResult, spawnGroup } from "./workspace";

/**
 * Variables that the shell running this server may have, and that would make a
 * nested CLI think it runs inside another agent session.
 */
const SESSION_VARS = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "OMPCODE",
  "PI_SESSION_FILE",
  "PI_SESSION_ID",
  "PI_TERMINAL_OWNER_PID",
  "PI_TOOL_CALL_ID",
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

export async function runSubject(opts: {
  subject: SubjectDef;
  prompt: string;
  cwd: string;
  outDir: string;
  timeout_ms: number;
  signal?: AbortSignal;
}): Promise<SubjectResult> {
  const { subject, prompt, cwd, outDir } = opts;
  fs.mkdirSync(outDir, { recursive: true });
  const promptFile = path.join(outDir, "prompt.md");
  fs.writeFileSync(promptFile, prompt);
  const vars: Record<string, string> = {
    model: subject.model,
    prompt,
    prompt_file: promptFile,
    workdir: cwd,
    run_dir: outDir,
    bench_root: BENCH_ROOT,
  };
  const argv = subject.command.map((arg) =>
    arg.replace(/\{(model|prompt|prompt_file|workdir|run_dir|bench_root)\}/g, (_, name: string) => vars[name]),
  );
  const promptInArgs = subject.command.some((a) => a.includes("{prompt}") || a.includes("{prompt_file}"));

  const parser = createParser(subject.harness);
  const stdoutFd = fs.openSync(path.join(outDir, "stdout.log"), "w");
  const stderrFd = fs.openSync(path.join(outDir, "stderr.log"), "w");
  const transcriptFd = fs.openSync(path.join(outDir, "transcript.txt"), "w");
  const stdoutLines = lineSplitter((line) => {
    const text = parser.line(line);
    if (text !== null) fs.writeSync(transcriptFd, `${text}\n`);
  });
  const env: Record<string, string | undefined> = {
    ...Object.fromEntries(SESSION_VARS.map((k) => [k, undefined])),
    ...subject.env,
    BENCH_WORKDIR: cwd,
    BENCH_RUN_DIR: outDir,
    BENCH_PROMPT_FILE: promptFile,
    BENCH_MODEL: subject.model,
    BENCH_ROOT,
  };
  let proc: ProcResult;
  try {
    proc = await spawnGroup(argv, {
      cwd,
      env,
      stdin: promptInArgs ? undefined : prompt,
      timeout_ms: opts.timeout_ms,
      signal: opts.signal,
      onStdout: (c) => {
        fs.writeSync(stdoutFd, c);
        stdoutLines.push(c);
      },
      onStderr: (c) => fs.writeSync(stderrFd, c),
    });
    stdoutLines.end();
  } finally {
    fs.closeSync(stdoutFd);
    fs.closeSync(stderrFd);
    fs.closeSync(transcriptFd);
  }
  const { final_message, ...usage } = parser.result();
  fs.writeFileSync(path.join(outDir, "final.md"), final_message);
  return { proc, usage, final_message };
}
