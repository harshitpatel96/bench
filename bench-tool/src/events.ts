// The run log: one normalized event list per run (and per judge), built from each harness's raw
// stream (omp JSON events, claude stream-json, codex JSON, kiro stream-json), falling back to
// plain lines for `command` subjects and to transcript.md when raw.jsonl is gone. Live runs are
// read again from the start on each call, and only the events after the caller's byte offset
// are returned, so a page polls for new events only.
import fs from "node:fs";
import path from "node:path";
import { eventUsage } from "./harness";
import type { Harness, RunRecord, Usage } from "./types";

interface EventBase {
  /** Step of the benchmark, from 1; 0 for a judge. */
  step: number;
  role: string;
  /** Who played it: the subject or role player's label, or the judge's. */
  label: string;
  /** Turn of the conversation, from 1. */
  turn: number;
  /** Milliseconds since the stream started, or null when the harness gives no times. */
  at_ms: number | null;
}

export type RunEvent = EventBase &
  (
    | { kind: "prompt" | "message" | "thinking"; text: string }
    | { kind: "tool_call"; id: string | null; name: string; args: unknown; result: string; truncated: boolean; is_error: boolean; ms: number | null }
    | { kind: "error"; message: string; retrying: boolean; waited_ms: number | null }
    | ({ kind: "usage"; context_tokens: number | null } & Omit<Usage, "peak_context_tokens">)
    | { kind: "end"; status: string | null }
  );

/** An event without its common fields; one member per kind. */
type EventBody = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, keyof EventBase> : never) : never;

export interface ReadEventsResult {
  events: RunEvent[];
  /** Pass it back as `after` to get only the events that came since. */
  offset: number;
  /** The stream is finished: the run (or judge) ended. */
  done: boolean;
}

const RESULT_LIMIT = 4000;

type Json = Record<string, any>;

/** One stream to read: a raw.jsonl (or its transcript.md) with who played it. */
interface Source {
  dir: string;
  step: number;
  role: string;
  label: string;
  harness: Harness | null;
  /** Rate-limit waits before this stream's attempt, from run.json. */
  waits: { at: string; waited_ms: number; message: string }[];
}

function readJson(file: string): Json | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The subject streams of a run in step order: steps/<n>-<role>-<label>/ for multi-step runs, else the run folder itself. */
function subjectSources(runDir: string, rec: RunRecord | null): Source[] {
  const waits = (rec?.rate_limited ?? []).filter((w) => w.who === "subject");
  const stepsDir = path.join(runDir, "steps");
  if (!fs.existsSync(stepsDir)) {
    const step = rec?.steps[0];
    return [{ dir: runDir, step: 1, role: step?.role ?? "agent", label: step?.label ?? rec?.subject ?? "", harness: step?.harness ?? rec?.subject_info?.harness ?? null, waits }];
  }
  const known = (rec?.steps ?? []).filter((s) => s.dir !== ".");
  const listed = new Set(known.map((s) => path.basename(s.dir)));
  const live = fs
    .readdirSync(stepsDir)
    .filter((n) => !listed.has(n) && /^\d+-/.test(n))
    .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
  const sources: Source[] = known.map((s) => ({ dir: path.join(runDir, s.dir), step: s.step, role: s.role, label: s.label, harness: s.harness, waits: [] }));
  for (const n of live) {
    const [, step, rest] = /^(\d+)-(.*)$/.exec(n)!;
    const dash = rest.indexOf("-");
    sources.push({ dir: path.join(stepsDir, n), step: Number(step), role: dash < 0 ? rest : rest.slice(0, dash), label: dash < 0 ? "" : rest.slice(dash + 1), harness: null, waits: [] });
  }
  if (sources.length) sources[0].waits = waits;
  return sources;
}

function cut(s: string): { text: string; truncated: boolean } {
  return s.length > RESULT_LIMIT ? { text: s.slice(0, RESULT_LIMIT), truncated: true } : { text: s, truncated: false };
}

function textOf(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((b) => (b && typeof b === "object" && typeof b.text === "string" ? b.text : typeof b === "string" ? b : "")).join("\n");
  if (typeof v === "object") {
    const o = v as Json;
    if (o.content !== undefined) return textOf(o.content);
    if (typeof o.message === "string") return o.message;
    return JSON.stringify(o);
  }
  return String(v);
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const blocks = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((b) => b && typeof b === "object") : []);

/** Which harness wrote a stream, from the types of its events. */
function detect(ev: Json): Harness | null {
  const t = str(ev.type);
  if (["session", "agent_start", "turn_start", "message_start", "message_end", "tool_execution_start"].includes(t)) return "omp";
  if (t === "system" || t === "assistant" || t === "user" || (t === "result" && "total_cost_usd" in ev)) return "claude";
  if (t.startsWith("thread.") || t.startsWith("turn.") || t.startsWith("item.")) return "codex";
  if (t === "sessionUpdate" || t === "runFinished") return "kiro";
  return null;
}

/**
 * Turns one stream into events, each with the byte position where its line ends, so a caller
 * can ask for the events after a position. Keeps the state a harness needs across lines: the
 * turn, the first time stamp, and tool calls waiting for their result.
 */
class StreamParser {
  readonly out: { pos: number; ev: RunEvent }[] = [];
  private harness: Harness | null;
  private turn = 1;
  private t0: number | null = null;
  private pending = new Map<string, { name: string; args: unknown; at: number | null }>();
  private claudeMessage: string | null = null;
  private kiroText = "";

  constructor(private readonly src: Source) {
    this.harness = src.harness === "command" ? null : src.harness;
  }

  private base(at: number | null): EventBase {
    return { step: this.src.step, role: this.src.role, label: this.src.label, turn: this.turn, at_ms: at === null || this.t0 === null ? null : Math.max(0, at - this.t0) };
  }

  private push(pos: number, at: number | null, ev: EventBody): void {
    this.out.push({ pos, ev: { ...this.base(at), ...ev } as RunEvent });
  }

  private toolResult(pos: number, id: string, result: unknown, isError: boolean, at: number | null, fallbackName = "tool"): void {
    const call = this.pending.get(id);
    this.pending.delete(id);
    const { text, truncated } = cut(textOf(result));
    const ms = at !== null && call?.at != null ? Math.max(0, at - call.at) : null;
    this.push(pos, at, { kind: "tool_call", id, name: call?.name ?? fallbackName, args: call?.args ?? null, result: text, truncated, is_error: isError, ms });
  }

  private usage(pos: number, at: number | null, ev: Json): void {
    const u = this.harness ? eventUsage(this.harness, ev) : null;
    if (!u) return;
    const { peak_context_tokens, ...rest } = u;
    this.push(pos, at, { kind: "usage", ...rest, context_tokens: peak_context_tokens });
  }

  line(raw: string, pos: number): void {
    let ev: Json | null = null;
    if (raw.trimStart().startsWith("{")) {
      try {
        ev = JSON.parse(raw);
      } catch {
        ev = null;
      }
    }
    if (!ev || typeof ev !== "object") {
      if (raw.trim()) this.push(pos, null, { kind: "message", text: raw });
      return;
    }
    this.harness ??= detect(ev);
    switch (this.harness) {
      case "omp":
        return this.omp(ev, pos);
      case "claude":
        return this.claude(ev, pos);
      case "codex":
        return this.codex(ev, pos);
      case "kiro":
        return this.kiro(ev, pos);
      default:
        this.push(pos, null, { kind: "message", text: raw });
    }
  }

  private omp(ev: Json, pos: number): void {
    switch (ev.type) {
      case "session":
        this.t0 ??= Date.parse(str(ev.timestamp)) || null;
        return;
      case "turn_start":
        if (this.out.some((e) => e.ev.kind !== "prompt")) this.turn++;
        return;
      case "message_end": {
        const m: Json = ev.message ?? {};
        const at = num(m.timestamp);
        this.t0 ??= at;
        if (m.role === "assistant") {
          for (const b of blocks(m.content)) {
            if (b.type === "thinking") this.push(pos, at, { kind: "thinking", text: str(b.thinking) || str(b.text) });
            else if (b.type === "text" && str(b.text)) this.push(pos, at, { kind: "message", text: str(b.text) });
            else if (b.type === "toolCall") this.pending.set(str(b.id), { name: str(b.name) || "tool", args: b.arguments ?? null, at: num(m.completedAt) ?? at });
          }
          if (m.stopReason === "error") this.push(pos, at, { kind: "error", message: str(m.errorMessage) || "error", retrying: false, waited_ms: null });
          this.usage(pos, at, ev);
        } else if (m.role === "toolResult") {
          this.toolResult(pos, str(m.toolCallId), m.content, m.isError === true, at, str(m.toolName) || "tool");
        }
        return;
      }
      case "agent_end":
        this.push(pos, null, { kind: "end", status: null });
        return;
    }
  }

  private claude(ev: Json, pos: number): void {
    switch (ev.type) {
      case "assistant": {
        const m: Json = ev.message ?? {};
        const id = str(m.id) || null;
        if (id && this.claudeMessage !== null && id !== this.claudeMessage) this.turn++;
        if (id) this.claudeMessage = id;
        for (const b of blocks(m.content)) {
          if (b.type === "thinking") this.push(pos, null, { kind: "thinking", text: str(b.thinking) });
          else if (b.type === "text" && str(b.text)) this.push(pos, null, { kind: "message", text: str(b.text) });
          else if (b.type === "tool_use") this.pending.set(str(b.id), { name: str(b.name) || "tool", args: b.input ?? null, at: null });
        }
        return;
      }
      case "user":
        for (const b of blocks(ev.message?.content)) {
          if (b.type === "tool_result") this.toolResult(pos, str(b.tool_use_id), b.content, b.is_error === true, null);
        }
        return;
      case "result": {
        const failed = ev.is_error === true || (ev.subtype !== undefined && ev.subtype !== "success");
        if (failed) this.push(pos, null, { kind: "error", message: str(ev.result) || str(ev.subtype) || "error", retrying: false, waited_ms: null });
        this.usage(pos, null, ev);
        this.push(pos, null, { kind: "end", status: str(ev.subtype) || null });
        return;
      }
    }
  }

  private codex(ev: Json, pos: number): void {
    switch (ev.type) {
      case "turn.started":
        if (this.out.some((e) => e.ev.kind !== "prompt")) this.turn++;
        return;
      case "item.completed": {
        const item: Json = ev.item ?? {};
        const id = str(item.id) || null;
        switch (item.type) {
          case "agent_message":
            if (str(item.text)) this.push(pos, null, { kind: "message", text: str(item.text) });
            return;
          case "reasoning":
            this.push(pos, null, { kind: "thinking", text: str(item.text) });
            return;
          case "command_execution": {
            const { text, truncated } = cut(str(item.aggregated_output));
            this.push(pos, null, { kind: "tool_call", id, name: "bash", args: { command: item.command }, result: text, truncated, is_error: item.status === "failed" || (num(item.exit_code) ?? 0) !== 0, ms: null });
            return;
          }
          case "file_change":
            this.push(pos, null, { kind: "tool_call", id, name: "edit", args: { changes: item.changes }, result: "", truncated: false, is_error: item.status === "failed", ms: null });
            return;
          default:
            return;
        }
      }
      case "turn.completed":
        this.usage(pos, null, ev);
        return;
      case "turn.failed":
        this.push(pos, null, { kind: "error", message: str(ev.error?.message) || "turn failed", retrying: false, waited_ms: null });
        return;
      case "error":
        this.push(pos, null, { kind: "error", message: str(ev.message) || "error", retrying: false, waited_ms: null });
        return;
    }
  }

  private kiro(ev: Json, pos: number): void {
    const update: Json = ev.type === "sessionUpdate" ? (ev.data?.update ?? {}) : {};
    const flush = () => {
      if (this.kiroText.trim()) this.push(pos, null, { kind: "message", text: this.kiroText });
      this.kiroText = "";
    };
    if (update.sessionUpdate === "agent_message_chunk") {
      this.kiroText += str(update.content?.text);
      return;
    }
    if (update.sessionUpdate === "tool_call") {
      flush();
      this.turn++;
      this.pending.set(str(update.toolCallId), { name: str(update.title) || "tool", args: update.rawInput ?? null, at: null });
      return;
    }
    if (update.sessionUpdate === "tool_call_update" && (update.status === "completed" || update.status === "failed")) {
      flush();
      this.toolResult(pos, str(update.toolCallId), update.rawOutput, update.status === "failed", null);
      return;
    }
    if (ev.type === "runFinished") {
      flush();
      const d: Json = ev.data ?? {};
      if (d.status && d.status !== "success") this.push(pos, null, { kind: "error", message: `run ${d.status}`, retrying: false, waited_ms: null });
      this.usage(pos, null, ev);
      this.push(pos, null, { kind: "end", status: str(d.status) || null });
    }
  }
}

/** The events of one source, positions counted from `base`, with the bytes of complete lines it holds. */
function sourceEvents(src: Source, base: number): { events: { pos: number; ev: RunEvent }[]; bytes: number } {
  const p = new StreamParser(src);
  const prompt = (() => {
    try {
      return fs.readFileSync(path.join(src.dir, "prompt.md"), "utf8");
    } catch {
      return null;
    }
  })();
  if (prompt !== null) p.out.push({ pos: base + 0.5, ev: { step: src.step, role: src.role, label: src.label, turn: 1, at_ms: 0, kind: "prompt", text: prompt } });
  for (const w of src.waits) {
    p.out.push({ pos: base + 0.5, ev: { step: src.step, role: src.role, label: src.label, turn: 1, at_ms: null, kind: "error", message: w.message, retrying: true, waited_ms: w.waited_ms } });
  }
  let buf: Buffer | null = null;
  try {
    buf = fs.readFileSync(path.join(src.dir, "raw.jsonl"));
  } catch {
    buf = null;
  }
  if (!buf) {
    // No raw stream (logs of an old or a command run): the transcript, one message per line.
    let text = "";
    try {
      text = fs.readFileSync(path.join(src.dir, "transcript.md"), "utf8");
    } catch {
      text = "";
    }
    const lines = text.split("\n");
    let at = 0;
    for (const l of lines) {
      at += Buffer.byteLength(l) + 1;
      if (l.trim()) p.out.push({ pos: base + at, ev: { step: src.step, role: src.role, label: src.label, turn: 1, at_ms: null, kind: "message", text: l } });
    }
    return { events: p.out, bytes: text ? Buffer.byteLength(text) : 0 };
  }
  // Only complete lines: a live stream's last line may still be half written.
  const end = buf.lastIndexOf(0x0a) + 1;
  let start = 0;
  while (start < end) {
    const nl = buf.indexOf(0x0a, start);
    p.line(buf.subarray(start, nl).toString("utf8"), base + nl + 1);
    start = nl + 1;
  }
  return { events: p.out, bytes: end };
}

/**
 * The normalized events of a run folder (`<results>/<exp>/<ts>/runs/<key>`): its subject
 * streams in step order (only `step` with that option), or with `judge` that judge's stream.
 * `after` is the offset of an earlier call; only events since then come back. Missing files
 * give no events, never an error.
 */
export function readEvents(runDir: string, opts: { judge?: string; step?: number; after?: number } = {}): ReadEventsResult {
  const rec = readJson(path.join(runDir, "run.json")) as RunRecord | null;
  const after = opts.after ?? 0;
  const runEnded = rec !== null && rec.status !== "queued" && rec.status !== "running";
  let sources: Source[];
  let done: boolean;
  if (opts.judge !== undefined) {
    const label = opts.judge;
    const judge = rec?.judges.find((j) => j.label === label);
    const waits = (rec?.rate_limited ?? []).filter((w) => w.who === `judge ${label}`);
    sources = [{ dir: path.join(runDir, "judges", label), step: 0, role: "judge", label, harness: judge?.harness ?? null, waits }];
    done = runEnded || fs.existsSync(path.join(runDir, "judges", `${label}.json`));
  } else {
    sources = subjectSources(runDir, rec).filter((s) => opts.step === undefined || s.step === opts.step);
    done = runEnded;
  }
  const events: RunEvent[] = [];
  let base = 0;
  for (const src of sources) {
    const { events: evs, bytes } = sourceEvents(src, base);
    for (const e of evs) if (after === 0 || e.pos > after) events.push(e.ev);
    base += bytes;
  }
  return { events, offset: Math.max(base, after), done };
}
