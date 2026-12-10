// One parser per harness. Each parser sees the output one line at a time.

import type { Harness, Usage } from "./types";

export interface HarnessParser {
  /** Takes one stdout line (no trailing newline). Returns readable transcript text for it, or null to show nothing. */
  line(raw: string): string | null;
  /** After the process exits: usage numbers and the final agent message ("" if unknown). */
  result(): Usage & { final_message: string };
}

type Json = Record<string, any>;

const THINKING = "· thinking";
const MAX_SUMMARY = 200; // chars kept from a tool argument or an error line
const MAX_FINAL = 4000; // chars of output kept as final_message for the text harness
const SUMMARY_KEYS = ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"];

export function createParser(harness: Harness): HarnessParser {
  switch (harness) {
    case "claude":
      return claudeParser();
    case "codex":
      return codexParser();
    case "kiro":
      return kiroParser();
    case "omp":
      return ompParser();
    default:
      return textParser();
  }
}

function claudeParser(): HarnessParser {
  const usage = none();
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
          const u = ev.usage;
          usage.cost_usd = num(ev.total_cost_usd);
          const input = num(u?.input_tokens);
          if (input !== null) {
            usage.input_tokens = input + (num(u.cache_creation_input_tokens) ?? 0) + (num(u.cache_read_input_tokens) ?? 0);
          }
          usage.output_tokens = num(u?.output_tokens);
          final = str(ev.result);
          const failed = ev.is_error === true || (ev.subtype !== undefined && ev.subtype !== "success");
          return failed ? errorLine(final || str(ev.subtype)) : null;
        }
        default:
          return null;
      }
    }),
    result: () => ({ ...usage, final_message: final }),
  };
}

function codexParser(): HarnessParser {
  const usage = none();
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
        case "turn.completed": {
          // input_tokens already counts cached input, so cached_input_tokens is not added.
          const u: Json = ev.usage ?? {};
          usage.input_tokens = add(usage.input_tokens, num(u.input_tokens));
          usage.output_tokens = add(usage.output_tokens, num(u.output_tokens));
          return null;
        }
        case "turn.failed":
          return errorLine(str(ev.error?.message));
        case "error":
          return errorLine(str(ev.message));
        default:
          return null;
      }
    }),
    result: () => ({ ...usage, final_message: final }),
  };
}

function kiroParser(): HarnessParser {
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
    // Kiro reports credits, not tokens or USD, so usage stays null.
    result: () => ({ ...none(), final_message: finalText || message }),
  };
}

function ompParser(): HarnessParser {
  const usage = none();
  let final = "";
  return {
    line: jsonLine((ev) => {
      switch (ev.type) {
        case "message_end": {
          const m: Json = ev.message ?? {};
          if (m.role !== "assistant") return null;
          const u = m.usage;
          if (u) {
            const input = num(u.input);
            usage.cost_usd = add(usage.cost_usd, num(u.cost?.total));
            usage.input_tokens = add(
              usage.input_tokens,
              input === null ? null : input + (num(u.cacheRead) ?? 0) + (num(u.cacheWrite) ?? 0),
            );
            usage.output_tokens = add(usage.output_tokens, num(u.output));
          }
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
    result: () => ({ ...usage, final_message: final }),
  };
}

// Every line passes through unchanged. The final message is the tail of the output.
function textParser(): HarnessParser {
  let tail = "";
  let seen = false;
  return {
    line(raw) {
      tail += (seen ? "\n" : "") + raw;
      seen = true;
      if (tail.length > 2 * MAX_FINAL) tail = tail.slice(-MAX_FINAL);
      return raw;
    },
    result: () => ({ ...none(), final_message: tail.slice(-MAX_FINAL) }),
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

const none = (): Usage => ({ cost_usd: null, input_tokens: null, output_tokens: null });
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const blocks = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((b) => b && typeof b === "object") : []);
