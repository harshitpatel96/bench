// Each harness: how bench resolves its agents, the command it runs, and the parser that
// turns its output into a readable transcript, usage numbers, and the final message.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isObj } from "./catalog";
import type { AgentInfo, Harness, Subject, Usage } from "./types";

export type { Usage };

/** The CLI of each harness, looked up on PATH. */
export const HARNESS_BINARY: Record<Exclude<Harness, "command">, string> = { omp: "omp", claude: "claude", codex: "codex", kiro: "kiro-cli" };

/** Names a harness goes by. The judge never sees them. */
export const HARNESS_TERMS: Record<Harness, string[]> = {
  omp: ["omp", "oh-my-pi", "oh my pi"],
  claude: ["claude code", "claude"],
  codex: ["codex"],
  kiro: ["kiro-cli", "kiro"],
  command: [],
};

/**
 * Settings overlay for every omp subject and judge: no long-term memory and no learned skills,
 * so runs cannot carry knowledge into each other or recall the user's notes about the experiment.
 */
export const OMP_OVERLAY = "memory:\n  backend: off\nautolearn:\n  enabled: false\n";

export const ompAgentsDir = (): string => path.join(os.homedir(), ".omp", "agent", "agents");
export const claudeDir = (): string => path.join(os.homedir(), ".claude");
export const kiroDir = (): string => path.join(os.homedir(), ".kiro");
export const codexDir = (): string => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Splits `---` YAML front matter from a Markdown file. Throws when the front matter is not valid YAML. */
export function splitFrontMatter(text: string): { fields: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fields: {}, body: text };
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(m[1]);
  } catch (e) {
    throw new Error(`front matter is not valid YAML: ${(e as Error).message}`);
  }
  return { fields: isObj(doc) ? doc : {}, body: text.slice(m[0].length) };
}

/** True when an `agent` value names a file rather than an agent of the harness. */
export function looksLikePath(value: string): boolean {
  return value.includes("/") || /\.(md|json|toml)$/i.test(value);
}

function readFile(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** The first of `bases` where `rel` exists. */
function findFile(rel: string, bases: string[]): string {
  const tried = path.isAbsolute(rel) ? [rel] : bases.map((b) => path.resolve(b, rel));
  const hit = tried.find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
  if (!hit) throw new Error(`agent file ${rel} not found (looked in ${tried.join(", ")})`);
  return hit;
}

/** An omp agent by name: ~/.omp/agent/agents/<name>.md, or the file whose front matter has that name. */
function findOmpAgent(name: string): string {
  const dir = ompAgentsDir();
  const direct = path.join(dir, `${name}.md`);
  if (fs.existsSync(direct)) return direct;
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".md")) : []) {
    try {
      if (splitFrontMatter(readFile(path.join(dir, f)) ?? "").fields.name === name) return path.join(dir, f);
    } catch {
      // Skip agent files with broken front matter.
    }
  }
  throw new Error(`omp agent "${name}" not found in ${dir}`);
}

function toolList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
  return [];
}

export interface ResolvedAgent {
  info: AgentInfo;
  /** Text that bench appends to the harness's system prompt. */
  prompt?: string;
  /** Flags that select or define the agent. */
  args: string[];
  /** From the front matter, when the subject sets none. */
  model?: string;
  thinking?: string;
}

/**
 * Resolves a subject's `agent`: an agent name of the harness, or a path to an agent file
 * (tried relative to each of `bases`). Front matter fields that a harness flag covers are
 * applied unless the subject sets the same thing. Throws with a readable message.
 */
export function resolveAgent(harness: Harness, value: string, opts: { bases: string[]; model: string | null; thinking: string | null }): ResolvedAgent {
  const isPath = looksLikePath(value);
  if (harness === "command") throw new Error("harness command takes no agent; put it in the command");
  if (harness === "kiro" || harness === "codex") {
    if (isPath) throw new Error(`${harness} agents must be named (${harness === "kiro" ? "~/.kiro/agents/<name>.json" : "a Codex profile"}); agent files are not supported`);
    const candidates =
      harness === "kiro" ? [path.join(kiroDir(), "agents", `${value}.json`)] : [path.join(codexDir(), `${value}.config.toml`), path.join(codexDir(), "config.toml")];
    const source = candidates.find((f) => fs.existsSync(f)) ?? null;
    const text = source ? readFile(source) : null;
    return {
      info: { name: value, source, sha256: text === null ? null : sha256(text), applied: [], not_applied: [] },
      args: harness === "kiro" ? ["--agent", value] : ["--profile", value],
    };
  }
  if (harness === "claude" && !isPath) {
    const source = [path.join(claudeDir(), "agents", `${value}.md`)].find((f) => fs.existsSync(f)) ?? null;
    const text = source ? readFile(source) : null;
    return { info: { name: value, source, sha256: text === null ? null : sha256(text), applied: [], not_applied: [] }, args: ["--agent", value] };
  }

  // omp (by name or file) and claude agent files: bench reads the file and applies it.
  const file = isPath ? findFile(value, opts.bases) : findOmpAgent(value);
  const { fields, body } = splitFrontMatter(readFile(file) ?? "");
  const prompt = body.trim();
  if (!prompt) throw new Error(`${file} has no prompt text after its front matter`);
  const name = typeof fields.name === "string" && fields.name ? fields.name : path.basename(file).replace(/\.[^.]+$/, "");
  const applied: string[] = [];
  const not_applied: string[] = [];
  const out: ResolvedAgent = { info: { name, source: file, sha256: sha256(prompt), applied, not_applied }, args: [] };
  const claudeDef: Record<string, unknown> = { description: typeof fields.description === "string" ? fields.description : name, prompt };
  for (const [key, v] of Object.entries(fields)) {
    if (key === "name" || key === "description") continue;
    if (key === "model") {
      if (opts.model) not_applied.push("model (the subject sets model)");
      else if (typeof v === "string" && v.trim()) {
        out.model = v.trim();
        applied.push("model");
      } else not_applied.push("model (not a string)");
    } else if (harness === "omp" && (key === "thinkingLevel" || key === "thinking")) {
      if (opts.thinking) not_applied.push(`${key} (the subject sets thinking)`);
      else if (v !== null && v !== undefined && String(v).trim()) {
        out.thinking = String(v).trim();
        applied.push(key);
      }
    } else if (key === "tools") {
      const tools = toolList(v);
      if (tools.length === 0) not_applied.push("tools (empty or not a list)");
      else {
        if (harness === "omp") out.args.push(`--tools=${tools.join(",")}`);
        else claudeDef.tools = tools;
        applied.push("tools");
      }
    } else not_applied.push(key);
  }
  if (harness === "omp") out.prompt = prompt;
  else out.args.push("--agents", JSON.stringify({ [name]: claudeDef }), "--agent", name);
  return out;
}

export interface CommandContext {
  prompt: string;
  /** Paths as the subject's process sees them. */
  promptFile: string;
  workdir: string;
  runDir: string;
  /** The file holding `subject.agent_prompt`, for omp. */
  agentFile: string | null;
  /** The file holding OMP_OVERLAY, for omp. */
  ompOverlay: string | null;
}

/** argv and stdin of a subject. The prompt goes to stdin unless the harness takes it as an argument. */
export function buildCommand(s: Subject, ctx: CommandContext): { argv: string[]; stdin: string | undefined } {
  const m = s.model;
  const t = s.thinking;
  const extra = [...(s.agent_args ?? []), ...s.args];
  switch (s.harness) {
    case "omp":
      return {
        argv: [
          "omp", "-p", "--mode", "json", "--no-session",
          ...(ctx.ompOverlay ? [`--config=${ctx.ompOverlay}`] : []),
          ...(m ? [`--model=${m}`] : []),
          ...(t ? [`--thinking=${t}`] : []),
          ...(ctx.agentFile ? [`--append-system-prompt=${ctx.agentFile}`] : []),
          ...extra,
        ],
        stdin: ctx.prompt,
      };
    case "claude":
      return {
        argv: [
          "claude", "-p", "--output-format", "stream-json", "--verbose", "--dangerously-skip-permissions", "--no-session-persistence",
          ...(m ? ["--model", m] : []),
          ...(t ? ["--effort", t] : []),
          ...extra,
        ],
        stdin: ctx.prompt,
      };
    case "codex":
      return {
        argv: [
          "codex", "exec", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "--ephemeral",
          ...(m ? ["-m", m] : []),
          ...(t ? ["-c", `model_reasoning_effort=${t}`] : []),
          ...extra,
          "-",
        ],
        stdin: ctx.prompt,
      };
    case "kiro":
      return {
        argv: [
          "kiro-cli", "chat", "--no-interactive", "--trust-all-tools", "--trust-workspace", "--output-format", "stream-json",
          ...(m ? ["--model", m] : []),
          ...(t ? ["--effort", t] : []),
          ...extra,
          ctx.prompt,
        ],
        stdin: undefined,
      };
    case "command": {
      const vars: Record<string, string> = { model: m ?? "", prompt: ctx.prompt, prompt_file: ctx.promptFile, workdir: ctx.workdir, run_dir: ctx.runDir };
      const command = s.command ?? [];
      const argv = [...command, ...s.args].map((a) => a.replace(/\{(model|prompt|prompt_file|workdir|run_dir)\}/g, (_, k: string) => vars[k]));
      const inArgs = command.some((a) => a.includes("{prompt}") || a.includes("{prompt_file}"));
      return { argv, stdin: inArgs ? undefined : ctx.prompt };
    }
  }
}

export interface HarnessParser {
  /** Takes one stdout line (no trailing newline). Returns readable transcript text for it, or null to show nothing. */
  line(raw: string): string | null;
  /** After the process exits: usage numbers and the final agent message ("" if unknown). */
  result(): Usage & { final_message: string };
}

/** A parser without the usage, which createParser adds from eventUsage. */
interface TextParser {
  line(raw: string): string | null;
  result(): { final_message: string };
}

type Json = Record<string, any>;

const THINKING = "· thinking";
const MAX_SUMMARY = 200; // chars kept from a tool argument or an error line
const MAX_FINAL = 4000; // chars of output kept as final_message for the command harness
const SUMMARY_KEYS = ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"];

export function createParser(harness: Harness): HarnessParser {
  const inner = harness === "claude" ? claudeParser() : harness === "codex" ? codexParser() : harness === "kiro" ? kiroParser() : harness === "omp" ? ompParser() : textParser();
  let usage = noUsage();
  return {
    line(raw) {
      const ev = parseObject(raw);
      if (ev) usage = addUsage(usage, eventUsage(harness, ev));
      return inner.line(raw);
    },
    result: () => ({ ...usage, final_message: inner.result().final_message }),
  };
}

export function noUsage(): Usage {
  return { input_tokens: null, output_tokens: null, cache_read_tokens: null, cache_write_tokens: null, cost_usd: null, credits: null, peak_context_tokens: null };
}

/** a + b field by field: a null stays null only when both are null; the peak context is the larger. */
export function addUsage(a: Usage, b: Usage | null | undefined): Usage {
  if (!b) return a;
  const peak = a.peak_context_tokens === null ? b.peak_context_tokens : b.peak_context_tokens === null ? a.peak_context_tokens : Math.max(a.peak_context_tokens, b.peak_context_tokens);
  return {
    input_tokens: add(a.input_tokens, b.input_tokens),
    output_tokens: add(a.output_tokens, b.output_tokens),
    cache_read_tokens: add(a.cache_read_tokens, b.cache_read_tokens),
    cache_write_tokens: add(a.cache_write_tokens, b.cache_write_tokens),
    cost_usd: add(a.cost_usd, b.cost_usd),
    credits: add(a.credits, b.credits),
    peak_context_tokens: peak,
  };
}

/**
 * The usage that one event of a harness's stream reports, or null. Only final figures count,
 * so each assistant message is counted once: omp `message_end`, claude `result` (its totals;
 * claude repeats a message's usage on every content block), codex `turn.completed`, and kiro
 * `runFinished`. omp reports Kiro models with `tokensMissing` and zero tokens: their tokens and
 * cost stay null, their credits and context size count.
 */
export function eventUsage(harness: Harness, ev: Json): Usage | null {
  const u = noUsage();
  switch (harness) {
    case "omp": {
      const m: Json = ev.type === "message_end" ? (ev.message ?? {}) : {};
      if (m.role !== "assistant" || !m.usage) return null;
      // A failed request reports all zeros: nothing was measured, so nothing counts.
      if (m.stopReason === "error" && !num(m.usage.totalTokens) && !num(m.usage.credits?.cost)) return null;
      const x: Json = m.usage;
      if (x.tokensMissing !== true) {
        u.input_tokens = num(x.input);
        u.output_tokens = num(x.output);
        u.cache_read_tokens = num(x.cacheRead);
        u.cache_write_tokens = num(x.cacheWrite);
        u.cost_usd = num(x.cost?.total);
      }
      u.credits = num(x.credits?.cost);
      u.peak_context_tokens = num(x.contextTokens);
      return u;
    }
    case "claude": {
      if (ev.type !== "result") return null;
      const x: Json = ev.usage ?? {};
      u.input_tokens = num(x.input_tokens);
      u.output_tokens = num(x.output_tokens);
      u.cache_read_tokens = num(x.cache_read_input_tokens);
      u.cache_write_tokens = num(x.cache_creation_input_tokens);
      u.cost_usd = num(ev.total_cost_usd);
      return u;
    }
    case "codex": {
      if (ev.type !== "turn.completed") return null;
      const x: Json = ev.usage ?? {};
      // codex's input_tokens counts the cached input too; bench's input_tokens does not.
      const input = num(x.input_tokens);
      const cached = num(x.cached_input_tokens);
      u.input_tokens = input === null ? null : input - (cached ?? 0);
      u.cache_read_tokens = cached;
      const out = num(x.output_tokens);
      u.output_tokens = out === null ? null : out + (num(x.reasoning_output_tokens) ?? 0);
      return u;
    }
    case "kiro": {
      if (ev.type !== "runFinished") return null;
      const d: Json = ev.data ?? {};
      u.credits = num(d.credits) ?? num(d.usage?.credits) ?? num(d.creditsUsed) ?? num(d.metering?.credits);
      return u.credits === null ? null : u;
    }
    default:
      return null;
  }
}


function claudeParser(): TextParser {
  let final = "";
  return {
    line: jsonLine((ev) => {
      switch (ev.type) {
        case "assistant":
          return join(
            blocks(ev.message?.content).map((b) => {
              if (b.type === "text") return str(b.text);
              if (b.type === "thinking") return THINKING;
              if (b.type === "tool_use") return `→ ${str(b.name) || "tool"}: ${summarize(b.input)}`;
              return null;
            }),
          );
        case "user":
          return join(
            blocks(ev.message?.content).map((b) =>
              b.type === "tool_result" ? toolResult(b.content, b.is_error === true) : null,
            ),
          );
        case "result": {
          final = str(ev.result);
          const failed = ev.is_error === true || (ev.subtype !== undefined && ev.subtype !== "success");
          return failed ? errorLine(final || str(ev.subtype)) : null;
        }
        default:
          return null;
      }
    }),
    result: () => ({ final_message: final }),
  };
}

function codexParser(): TextParser {
  let final = "";
  return {
    line: jsonLine((ev) => {
      switch (ev.type) {
        case "item.started": {
          const item: Json = ev.item ?? {};
          return item.type === "command_execution" ? `→ Bash: ${summarize(item.command)}` : null;
        }
        case "item.completed": {
          const item: Json = ev.item ?? {};
          switch (item.type) {
            case "agent_message": {
              const text = str(item.text);
              if (text) final = text;
              return text || null;
            }
            case "reasoning":
              return THINKING;
            case "command_execution":
              return toolResult(
                item.aggregated_output,
                item.status === "failed" || (num(item.exit_code) ?? 0) !== 0,
              );
            case "file_change": {
              const paths = blocks(item.changes).map((c) => str(c.path)).filter(Boolean);
              return paths.length > 0 ? `→ Edit: ${cut(paths.join(", "))}` : null;
            }
            default:
              return null;
          }
        }
        case "turn.completed":
          return null;
        case "turn.failed":
          return errorLine(str(ev.error?.message));
        case "error":
          return errorLine(str(ev.message));
        default:
          return null;
      }
    }),
    result: () => ({ final_message: final }),
  };
}

function kiroParser(): TextParser {
  let message = ""; // agent text, all chunks joined
  let pending = ""; // agent text not shown yet
  let finalText = "";
  return {
    line: jsonLine((ev) => {
      const update: Json = ev.type === "sessionUpdate" ? (ev.data?.update ?? {}) : {};
      // Chunks of one agent message are shown as one block, at the next tool event or at the end.
      if (update.sessionUpdate === "agent_message_chunk") {
        const text = str(update.content?.text);
        message += text;
        pending += text;
        return null;
      }
      const boundary =
        ev.type === "runFinished" || update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update";
      if (!boundary) return null;
      const shown = pending;
      pending = "";
      let own: string | null = null;
      if (ev.type === "runFinished") {
        const d: Json = ev.data ?? {};
        finalText = str(d.finalText);
        if (d.status && d.status !== "success") own = errorLine(`run ${d.status}`);
      } else if (update.sessionUpdate === "tool_call") {
        own = `→ ${str(update.title) || "tool"}: ${summarize(update.rawInput)}`;
      } else if (update.status === "completed" || update.status === "failed") {
        own = toolResult(update.rawOutput, update.status === "failed");
      }
      return join([shown, own]);
    }),
    result: () => ({ final_message: finalText || message }),
  };
}

function ompParser(): TextParser {
  let final = "";
  return {
    line: jsonLine((ev) => {
      switch (ev.type) {
        case "message_end": {
          const m: Json = ev.message ?? {};
          if (m.role !== "assistant") return null;
          // Tool calls are shown from tool_execution_start, so toolCall blocks are skipped here.
          const content = blocks(m.content);
          const said = content
            .filter((b) => b.type === "text")
            .map((b) => str(b.text))
            .join("\n");
          if (said) final = said;
          return join([
            ...content.map((b) => (b.type === "thinking" ? THINKING : b.type === "text" ? str(b.text) : null)),
            m.stopReason === "error" ? errorLine(str(m.errorMessage)) : null,
          ]);
        }
        case "tool_execution_start":
          return `→ ${str(ev.toolName) || "tool"}: ${summarize(ev.args)}`;
        case "tool_execution_end":
          return toolResult(ev.result, ev.isError === true);
        default:
          return null;
      }
    }),
    result: () => ({ final_message: final }),
  };
}

// Every line passes through unchanged. The final message is the tail of the output.
function textParser(): TextParser {
  let tail = "";
  let seen = false;
  return {
    line(raw) {
      tail += (seen ? "\n" : "") + raw;
      seen = true;
      if (tail.length > 2 * MAX_FINAL) tail = tail.slice(-MAX_FINAL);
      return raw;
    },
    result: () => ({ final_message: tail.slice(-MAX_FINAL) }),
  };
}

/** Wraps a handler for JSON objects. Other lines pass through as text. */
function jsonLine(handle: (ev: Json) => string | null): (raw: string) => string | null {
  return (raw) => {
    const ev = parseObject(raw);
    if (!ev) return raw.trim() === "" ? null : raw;
    try {
      return handle(ev);
    } catch {
      return raw;
    }
  };
}

function parseObject(raw: string): Json | null {
  if (!raw.trimStart().startsWith("{")) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** One result line: `← ok (1.2k chars)`, or `← error: first line`. */
function toolResult(output: unknown, failed: boolean): string {
  const text = textOf(output);
  if (failed) return `← error: ${firstLine(text) || "failed"}`;
  const size = text.length < 1000 ? `${text.length} chars` : `${(text.length / 1000).toFixed(1)}k chars`;
  return `← ok (${size})`;
}

/** Short summary of a tool input: its main argument, on one line, cut. */
function summarize(input: unknown): string {
  let s = "";
  if (typeof input === "string") {
    s = input;
  } else if (input && typeof input === "object" && !Array.isArray(input)) {
    const o = input as Json;
    const key = [...SUMMARY_KEYS, ...Object.keys(o)].find((k) => str(o[k]) !== "");
    s = key === undefined ? JSON.stringify(o) : str(o[key]);
  }
  return cut(s.replace(/\s+/g, " ").trim());
}

/** Text of a tool output: a string, content blocks, or an object with content or message. */
function textOf(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((b) => str(b?.text)).join("\n");
  if (typeof v === "object") {
    const o = v as Json;
    if (o.content !== undefined) return textOf(o.content);
    if (typeof o.message === "string") return o.message;
    return JSON.stringify(o);
  }
  return String(v);
}

function errorLine(message: string): string {
  return `! error: ${firstLine(message) || "unknown"}`;
}

function firstLine(s: string): string {
  return cut(
    s
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "",
  );
}

function cut(s: string): string {
  return s.length > MAX_SUMMARY ? `${s.slice(0, MAX_SUMMARY - 1)}…` : s;
}

function join(parts: (string | null)[]): string | null {
  return parts.filter(Boolean).join("\n") || null;
}

/** Adds b to a. A null b leaves a unchanged. A null a counts as zero. */
function add(a: number | null, b: number | null): number | null {
  return b === null ? a : (a ?? 0) + b;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const blocks = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((b) => b && typeof b === "object") : []);
