// The YAML side of the experiment sheet: a writer that turns the sheet's document into an
// experiment file, and a locator that finds the line of a path such as `tests[2].benchmark`.
import { type Obj, type Problem, isObj } from "../catalog";

const WIDTH = 100;
const TOP_ORDER = ["name", "description", "parallel", "repeats", "defaults", "tests"];
const SETTINGS_ORDER = ["subjects", "judges"];
const TEST_ORDER = ["benchmark", "enabled", "repeats", "subjects", "judges"];
const SUBJECT_ORDER = ["label", "harness", "model", "agent", "thinking", "args", "command", "env"];

/** What a mapping or list holds, which decides key order and flow style. */
type Kind = "top" | "settings" | "tests" | "test" | "subjects" | "subject" | "roles" | "role" | "plain";

const ORDER: Partial<Record<Kind, string[]>> = { top: TOP_ORDER, settings: SETTINGS_ORDER, test: TEST_ORDER, subject: SUBJECT_ORDER };

function childKind(kind: Kind, key: string): Kind {
  if (kind === "top") return key === "defaults" ? "settings" : key === "tests" ? "tests" : "plain";
  if (kind === "settings" || kind === "test") return key === "subjects" || key === "judges" ? "subjects" : key === "roles" ? "roles" : "plain";
  if (kind === "roles") return "role";
  return "plain";
}

function ordered(obj: Obj, first: readonly string[] = []): [string, unknown][] {
  const keys = [...first.filter((k) => k in obj), ...Object.keys(obj).filter((k) => !first.includes(k))];
  return keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]);
}

function isScalar(v: unknown): boolean {
  return v === null || typeof v !== "object";
}

const plainChecked = new Map<string, boolean>();

/** True when `s` can stand unquoted and reads back as the same string. */
function plainOk(s: string, flow: boolean): boolean {
  if (!s || s !== s.trim() || /[\x00-\x1f\x7f]/.test(s)) return false;
  if (/^[?:,[\]{}#&*!|>'"%@`]/.test(s) || /^-(\s|$)/.test(s) || s.includes(": ") || s.includes(" #") || s.endsWith(":")) return false;
  if (flow && /[,[\]{}:#]/.test(s)) return false;
  const id = `${flow ? "f" : "b"}${s}`;
  let ok = plainChecked.get(id);
  if (ok === undefined) {
    try {
      ok = flow ? Bun.deepEquals(Bun.YAML.parse(`[${s}]`), [s]) : Bun.deepEquals(Bun.YAML.parse(`k: ${s}`), { k: s });
    } catch {
      ok = false;
    }
    if (plainChecked.size > 10_000) plainChecked.clear();
    plainChecked.set(id, ok);
  }
  return ok;
}

function scalar(v: unknown, flow: boolean): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return String(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : Number.isNaN(v) ? ".nan" : v > 0 ? ".inf" : "-.inf";
  const s = String(v);
  return plainOk(s, flow) ? s : JSON.stringify(s);
}

function key(k: string, flow: boolean): string {
  return /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/.test(k) && plainOk(k, flow) ? k : JSON.stringify(k);
}

function flow(v: unknown, order?: readonly string[]): string {
  if (Array.isArray(v)) return v.length ? `[${v.map((x) => flow(x)).join(", ")}]` : "[]";
  if (isObj(v)) {
    const entries = ordered(v, order);
    return entries.length ? `{ ${entries.map(([k, x]) => `${key(k, true)}: ${flow(x)}`).join(", ")} }` : "{}";
  }
  return scalar(v, true);
}

/** A multi-line string as a literal block (`|`, `|-`, `|+`) under `head`, or null when it would not read back the same. */
function literal(head: string, s: string, indent: number): string[] | null {
  if (!s.includes("\n") || /[\r\x00-\x08\x0b-\x1f\x7f]/.test(s) || /^[ \n]/.test(s)) return null;
  const trailing = s.length - s.replace(/\n+$/, "").length;
  const body = (trailing ? s.slice(0, -1) : s).split("\n");
  const chomp = trailing === 0 ? "-" : trailing === 1 ? "" : "+";
  const pad = " ".repeat(indent + 2);
  const lines = body.map((l) => (l ? pad + l : ""));
  try {
    if (!Bun.deepEquals(Bun.YAML.parse(`k: |${chomp}\n${lines.map((l) => l.slice(indent)).join("\n")}\n`), { k: s })) return null;
  } catch {
    return null;
  }
  return [`${head} |${chomp}`, ...lines];
}

function scalarLines(head: string, v: unknown, indent: number): string[] {
  return (typeof v === "string" && literal(head, v, indent)) || [`${head} ${scalar(v, false)}`];
}

function blockMap(obj: Obj, kind: Kind, indent: number): string[] {
  return ordered(obj, ORDER[kind]).flatMap(([k, v]) => entry(key(k, false), v, childKind(kind, k), indent));
}

function entry(k: string, v: unknown, kind: Kind, indent: number): string[] {
  const head = `${" ".repeat(indent)}${k}:`;
  if (kind === "role") kind = Array.isArray(v) ? "subjects" : "subject";
  if (Array.isArray(v)) {
    if (v.length === 0) return [`${head} []`];
    if (kind === "plain" && v.every(isScalar) && `${head} ${flow(v)}`.length <= WIDTH) return [`${head} ${flow(v)}`];
    return [head, ...blockSeq(v, kind === "tests" ? "test" : kind === "subjects" ? "subject" : "plain", indent + 2)];
  }
  if (isObj(v)) {
    if (Object.keys(v).length === 0) return [`${head} {}`];
    const short = kind === "subject" ? flow(v, SUBJECT_ORDER) : kind === "plain" && Object.values(v).every(isScalar) ? flow(v) : null;
    if (short !== null && `${head} ${short}`.length <= WIDTH) return [`${head} ${short}`];
    return [head, ...blockMap(v, kind, indent + 2)];
  }
  return scalarLines(head, v, indent);
}

/** Puts `- ` in front of the first line of a nested block that starts at `indent + 2`. */
function dashed(lines: string[], indent: number): string[] {
  return [`${" ".repeat(indent)}- ${lines[0].slice(indent + 2)}`, ...lines.slice(1)];
}

function blockSeq(items: unknown[], kind: Kind, indent: number): string[] {
  const pad = " ".repeat(indent);
  return items.flatMap((item) => {
    if (isObj(item)) {
      if (Object.keys(item).length === 0) return [`${pad}- {}`];
      if (kind === "subject" && `${pad}- ${flow(item, SUBJECT_ORDER)}`.length <= WIDTH) return [`${pad}- ${flow(item, SUBJECT_ORDER)}`];
      return dashed(blockMap(item, kind, indent + 2), indent);
    }
    if (Array.isArray(item)) {
      if (item.length === 0) return [`${pad}- []`];
      if (item.every(isScalar) && `${pad}- ${flow(item)}`.length <= WIDTH) return [`${pad}- ${flow(item)}`];
      return dashed(blockSeq(item, "plain", indent + 2), indent);
    }
    return scalarLines(`${pad}-`, item, indent);
  });
}

/**
 * The experiment YAML for the sheet's document. Key order: name, description, parallel,
 * repeats, defaults (subjects, judges, then the rest), tests; unknown keys follow in document
 * order. Subjects and judges are flow mappings when they fit in 100 columns. No comments.
 */
export function renderExperiment(doc: unknown): string {
  if (!isObj(doc)) throw new Error("the document must be a mapping");
  const out: string[] = [];
  for (const [k, v] of ordered(doc, TOP_ORDER)) {
    const lines = entry(key(k, false), v, childKind("top", k), 0);
    if (lines.length > 1 && out.length) out.push("");
    out.push(...lines);
  }
  return `${out.join("\n")}\n`;
}

// ---- Locator ----

/** A node of the document: the line of its key or list item, and its children. */
interface Node {
  line: number;
  map?: Map<string, Node>;
  seq?: Node[];
}

interface Line {
  no: number;
  indent: number;
  text: string;
}

/** The text before a comment: `#` at the start or after a space, outside quotes. */
function stripComment(s: string): string {
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (quote === '"' && c === "\\") i++;
      else if (c === quote) {
        if (quote === "'" && s[i + 1] === "'") i++;
        else quote = null;
      }
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s[{,]/.test(s[i - 1]))) quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i);
  }
  return s;
}

function isItem(t: string): boolean {
  return t === "-" || t.startsWith("- ");
}

/** `key: rest` at the start of a block line, or null. */
function splitKey(t: string): { key: string; rest: string } | null {
  let m = /^"((?:[^"\\]|\\.)*)"\s*:(?:\s+|$)/.exec(t) ?? /^'((?:[^']|'')*)'\s*:(?:\s+|$)/.exec(t);
  if (m) return { key: t[0] === '"' ? unquote(m[1]) : m[1].replaceAll("''", "'"), rest: t.slice(m[0].length) };
  if (/^[[{"'?|>&*!%@`#-]/.test(t) && !/^-[^\s]/.test(t)) return null;
  m = /^(.*?)\s*:(?:\s+|$)/.exec(t);
  return m && m[1] ? { key: m[1], rest: t.slice(m[0].length) } : null;
}

function unquote(s: string): string {
  try {
    return JSON.parse(`"${s}"`);
  } catch {
    return s;
  }
}

/** True when the brackets of a flow collection that starts the text are closed. */
function flowClosed(s: string): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (quote === '"' && c === "\\") i++;
      else if (c === quote) quote = null;
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(s[i - 1]))) quote = c;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth <= 0) return true;
    }
  }
  return false;
}

/** Reads a flow collection (`{ … }`, `[ … ]`), which may span lines; `lines[i]` is the line of `s[i]`. */
class FlowReader {
  private i = 0;
  constructor(
    private readonly s: string,
    private readonly lines: number[],
  ) {}

  private ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }

  value(into: Node): void {
    this.ws();
    const c = this.s[this.i];
    if (c === "{") {
      this.i++;
      into.map = new Map();
      this.entries(into.map);
    } else if (c === "[") {
      this.i++;
      into.seq = [];
      this.items(into.seq);
    } else this.scalar();
  }

  private entries(map: Map<string, Node>): void {
    for (;;) {
      this.ws();
      if (this.i >= this.s.length) return;
      const c = this.s[this.i];
      if (c === "}" || c === "]") {
        this.i++;
        return;
      }
      if (c === ",") {
        this.i++;
        continue;
      }
      const child: Node = { line: this.lines[this.i] };
      const k = this.scalar();
      this.ws();
      if (this.s[this.i] === ":") {
        this.i++;
        this.value(child);
      }
      map.set(k, child);
    }
  }

  private items(seq: Node[]): void {
    for (;;) {
      this.ws();
      if (this.i >= this.s.length) return;
      const c = this.s[this.i];
      if (c === "]" || c === "}") {
        this.i++;
        return;
      }
      if (c === ",") {
        this.i++;
        continue;
      }
      const child: Node = { line: this.lines[this.i] };
      this.value(child);
      this.ws();
      if (this.s[this.i] === ":") {
        // A single-pair mapping inside a flow list, `[a: 1]`: its value has no path of its own here.
        this.i++;
        this.value({ line: child.line });
      }
      seq.push(child);
    }
  }

  private scalar(): string {
    const { s } = this;
    const q = s[this.i];
    if (q === '"' || q === "'") {
      let end = this.i + 1;
      for (; end < s.length; end++) {
        if (q === '"' && s[end] === "\\") end++;
        else if (q === "'" && s[end] === "'" && s[end + 1] === "'") end++;
        else if (s[end] === q) break;
      }
      const raw = s.slice(this.i + 1, end);
      this.i = end + 1;
      return q === '"' ? unquote(raw) : raw.replaceAll("''", "'");
    }
    const start = this.i;
    while (this.i < s.length) {
      const c = s[this.i];
      if (",[]{}".includes(c)) break;
      if (c === ":" && (this.i + 1 >= s.length || /[\s,[\]{}]/.test(s[this.i + 1]))) break;
      this.i++;
    }
    if (this.i === start && this.i < s.length && !",]}".includes(s[this.i])) this.i++;
    return s.slice(start, this.i).trim();
  }
}

/** Reads the block structure of a YAML text line by line: indentation, keys, `- ` items. */
class BlockReader {
  private p = 0;
  constructor(private readonly lines: Line[]) {}

  root(): Node {
    const root: Node = { line: 1 };
    if (this.lines.length) this.node(this.lines[0].indent, root);
    return root;
  }

  /** The block node at the current line, whose indentation is `indent`. */
  private node(indent: number, into: Node): void {
    const ln = this.lines[this.p];
    if (isItem(ln.text)) this.seq(indent, into);
    else if (splitKey(ln.text)) this.map(indent, into);
    else {
      this.p++;
      this.value(ln, ln.text, indent, into, false);
    }
  }

  private map(indent: number, into: Node): void {
    into.map = new Map();
    while (this.p < this.lines.length) {
      const ln = this.lines[this.p];
      if (ln.indent !== indent || isItem(ln.text)) return;
      const k = splitKey(ln.text);
      if (!k) return;
      this.p++;
      const child: Node = { line: ln.no };
      into.map.set(k.key, child);
      this.value(ln, k.rest, indent, child, true);
    }
  }

  private seq(indent: number, into: Node): void {
    into.seq = [];
    while (this.p < this.lines.length) {
      const ln = this.lines[this.p];
      if (ln.indent !== indent || !isItem(ln.text)) return;
      const child: Node = { line: ln.no };
      into.seq.push(child);
      const rest = ln.text.slice(1).trimStart();
      if (!rest) {
        this.p++;
        this.nested(indent, child, false);
      } else if (isItem(rest) || splitKey(rest)) {
        // `- key: value`: a mapping (or list) whose column is that of `key`.
        const col = indent + ln.text.length - rest.length;
        this.lines[this.p] = { no: ln.no, indent: col, text: rest };
        this.node(col, child);
      } else {
        this.p++;
        this.value(ln, rest, indent, child, false);
      }
    }
  }

  /** The value after `key:` or `- ` on line `ln`: nothing (a nested block follows), a flow collection, or a scalar. */
  private value(ln: Line, rest: string, indent: number, into: Node, inMap: boolean): void {
    if (!rest) return this.nested(indent, into, inMap);
    if (rest[0] === "{" || rest[0] === "[") {
      let text = rest;
      const nos = Array.from({ length: rest.length + 1 }, () => ln.no);
      while (!flowClosed(text) && this.p < this.lines.length) {
        const next = this.lines[this.p++];
        text += ` ${next.text}`;
        nos.push(...Array.from({ length: next.text.length + 1 }, () => next.no));
      }
      new FlowReader(text, nos).value(into);
      return;
    }
    // A scalar, a block scalar (`|`, `>`), or a multi-line plain scalar: deeper lines belong to it.
    while (this.p < this.lines.length && this.lines[this.p].indent > indent) this.p++;
  }

  private nested(indent: number, into: Node, inMap: boolean): void {
    const next = this.lines[this.p];
    if (next && (next.indent > indent || (inMap && next.indent === indent && isItem(next.text)))) this.node(next.indent, into);
  }
}

function parsePath(p: string): (string | number)[] | null {
  const out: (string | number)[] = [];
  const re = /\.?([^.[\]]+)|\[(\d+)\]/y;
  for (let m = re.exec(p); m; m = re.exec(p)) {
    out.push(m[2] !== undefined ? Number(m[2]) : m[1]);
    if (re.lastIndex === p.length) return out;
  }
  return null;
}

/**
 * A function that gives the 1-based line of a path such as `tests[2].benchmark` or
 * `defaults.subjects[0].model` in `text`, by walking it by indentation and key names, flow
 * mappings and lists included. Null when the path is not in the text. `[0]` of a single
 * mapping where a list is allowed (`roles: { reviewer: { label: x } }`) is that mapping.
 */
export function lineLocator(text: string): (path: string) => number | null {
  let root: Node;
  try {
    const lines: Line[] = [];
    text.split(/\r?\n/).forEach((raw, i) => {
      const indent = /^ */.exec(raw)![0].length;
      const body = stripComment(raw.slice(indent)).trimEnd();
      if (body && body !== "---" && body !== "..." && !body.startsWith("%")) lines.push({ no: i + 1, indent, text: body });
    });
    root = new BlockReader(lines).root();
  } catch {
    return () => null;
  }
  return (p) => {
    const segs = p ? parsePath(p) : null;
    if (!segs) return null;
    let node = root;
    let line: number | null = null;
    for (const s of segs) {
      if (typeof s === "string") {
        const next = node.map?.get(s);
        if (!next) return null;
        node = next;
      } else if (node.seq) {
        const next = node.seq[s];
        if (!next) return null;
        node = next;
      } else if (!(node.map && s === 0)) return null;
      line = node.line;
    }
    return line;
  };
}

export interface LocatedProblem {
  path: string;
  message: string;
  line: number | null;
  severity: Problem["severity"];
  code: string;
}

/** Each problem with the line of its path; a test's value that comes from `defaults` has the line of the default. */
export function locateProblems(text: string, items: Problem[]): LocatedProblem[] {
  const locate = lineLocator(text);
  return items.map((p) => {
    const inherited = /^tests\[\d+\]\.(.+)$/.exec(p.path);
    const line = locate(p.path) ?? (inherited ? locate(`defaults.${inherited[1]}`) : null);
    return { path: p.path, message: p.message, line, severity: p.severity, code: p.code };
  });
}
