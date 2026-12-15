// Settings: the global settings.json beside projects.json (log retention), and a project's
// optional `logs: { retention_days }` and `standings: { min_share }` in its bench.yaml, written
// in place so that the rest of the file, comments included, stays as it is. See
// docs/design/logs-usage.md and docs/design/standings.md.
import fs from "node:fs";
import path from "node:path";
import { isObj } from "./catalog";
import { UserError } from "./config";
import { configDir } from "./projects";
import { ROOT_FILE, type RootConfig, readRootConfig } from "./root";

export const DEFAULT_RETENTION_DAYS = 7;
/** The default standings.min_share: half the project's benchmarks to rank. */
export const DEFAULT_MIN_SHARE = 0.5;

/** Days to keep logs: a whole number of at least 1, or null for keep forever. */
export type RetentionDays = number | null;

export interface GlobalSettings {
  log_retention_days: RetentionDays;
}

export function settingsFile(): string {
  return path.join(configDir(), "settings.json");
}

/** A retention value from a user: a whole number of at least 1, or null. Throws a UserError otherwise. */
export function retentionDays(v: unknown, what = "retention days"): RetentionDays {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new UserError(`${what} must be a whole number of at least 1, or null to keep logs forever`);
  return v;
}

/** settings.json; the defaults when it does not exist. Throws a UserError when it cannot be read. */
export function readSettings(): GlobalSettings {
  const file = settingsFile();
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { log_retention_days: DEFAULT_RETENTION_DAYS };
    throw new UserError(`cannot read ${file}: ${(e as Error).message}`);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new UserError(`${file} is not valid JSON: ${(e as Error).message}`);
  }
  if (!isObj(doc)) throw new UserError(`${file} must be a JSON object`);
  return { log_retention_days: doc.log_retention_days === undefined ? DEFAULT_RETENTION_DAYS : retentionDays(doc.log_retention_days, `${file}: log_retention_days`) };
}

/** Writes settings.json through a temporary file, keeping keys it does not know. */
export function writeSettings(s: GlobalSettings): GlobalSettings {
  const file = settingsFile();
  let doc: Record<string, unknown> = {};
  try {
    const old: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (isObj(old)) doc = old;
  } catch {
    // No file yet, or one that is replaced.
  }
  doc.log_retention_days = retentionDays(s.log_retention_days, "log_retention_days");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return { log_retention_days: doc.log_retention_days as RetentionDays };
}

/** The retention that applies to a root: its bench.yaml override when the key is there, else the global one. */
export function effectiveRetention(cfg: Pick<RootConfig, "retention_days">, global = readSettings()): RetentionDays {
  return cfg.retention_days !== undefined ? cfg.retention_days : global.log_retention_days;
}

// ---- bench.yaml: one `<section>.<key>` setting, in place ----

/** The project settings bench writes into bench.yaml. */
export type ProjectSetting = { section: "logs"; key: "retention_days" } | { section: "standings"; key: "min_share" };
export const RETENTION: ProjectSetting = { section: "logs", key: "retention_days" };
export const MIN_SHARE: ProjectSetting = { section: "standings", key: "min_share" };

/** The text after a YAML value: a ` # comment`, or nothing. */
function trailingComment(rest: string): string {
  const m = /\s+#.*$/.exec(rest);
  return m ? m[0] : "";
}

function isBlankOrComment(line: string): boolean {
  return !line.trim() || line.trimStart().startsWith("#");
}

/**
 * `text` (a bench.yaml) with `<section>.<key>` set to `value`, or removed with `undefined`.
 * Every other line stays as it was. A block mapping is edited in place; a flow mapping on the
 * section line is rewritten with the same keys; without the section it is added at the end.
 */
export function setYamlSetting(text: string, { section, key }: ProjectSetting, value: number | null | undefined): string {
  const shown = value === null ? "null" : String(value);
  const topKey = new RegExp(`^${section}\\s*:(.*)$`);
  const childKey = new RegExp(`^(\\s+)${key}\\s*:(.*)$`);
  const lines = text.split("\n");
  const top = lines.findIndex((l) => topKey.test(l));
  if (top < 0) {
    if (value === undefined) return text;
    const body = text === "" || text.endsWith("\n") ? text : `${text}\n`;
    return `${body}${section}:\n  ${key}: ${shown}\n`;
  }
  const rest = topKey.exec(lines[top])![1];
  const inline = rest.replace(/\s+#.*$/, "").trim();
  if (inline) {
    // A flow mapping such as `logs: { retention_days: 3 }`.
    let doc: unknown;
    try {
      doc = Bun.YAML.parse(inline);
    } catch {
      doc = undefined;
    }
    if (!isObj(doc)) throw new UserError(`${ROOT_FILE}: ${section} must be a mapping`);
    const next: Record<string, unknown> = { ...doc };
    if (value === undefined) delete next[key];
    else next[key] = value;
    const parts = Object.entries(next).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
    if (!parts.length) {
      lines.splice(top, 1);
      return lines.join("\n");
    }
    lines[top] = `${section}: { ${parts.join(", ")} }${trailingComment(rest)}`;
    return lines.join("\n");
  }
  // A block mapping: its children are the indented lines after it.
  let end = top + 1;
  while (end < lines.length && (isBlankOrComment(lines[end]) || /^\s/.test(lines[end]))) end++;
  // Blank lines and comments just before the next key belong to that key.
  while (end > top + 1 && isBlankOrComment(lines[end - 1])) end--;
  const children = lines.slice(top + 1, end);
  const at = children.findIndex((l) => childKey.test(l));
  if (value === undefined) {
    if (at < 0) return text;
    lines.splice(top + 1 + at, 1);
    if (!children.some((l, i) => i !== at && !isBlankOrComment(l))) lines.splice(top, 1 + children.length - 1);
    return lines.join("\n");
  }
  if (at >= 0) {
    const [, indent, after] = childKey.exec(children[at])!;
    lines[top + 1 + at] = `${indent}${key}: ${shown}${trailingComment(after)}`;
  } else {
    const indent = /^(\s+)/.exec(children.find((l) => !isBlankOrComment(l)) ?? "")?.[1] ?? "  ";
    lines.splice(top + 1, 0, `${indent}${key}: ${shown}`);
  }
  return lines.join("\n");
}

/** A standings.min_share from a user: a number above 0 and at most 1. Throws a UserError otherwise. */
export function minShare(v: unknown, what = "min_share"): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 1) throw new UserError(`${what} must be a number above 0 and at most 1`);
  return v;
}

/**
 * Sets or removes (undefined) one project setting in the bench.yaml of the root at `dir`, then
 * reads the file back: the new value must be there and every other setting the same, else the
 * file is left untouched and a UserError says why.
 */
export function writeProjectSetting(dir: string, setting: ProjectSetting, value: number | null | undefined): RootConfig {
  if (value !== undefined) setting.key === "retention_days" ? retentionDays(value) : minShare(value);
  const { section, key } = setting;
  const file = path.join(dir, ROOT_FILE);
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const before = readRootConfig(dir);
  const next = setYamlSetting(text, setting, value);
  const after = (() => {
    let doc: unknown;
    try {
      doc = Bun.YAML.parse(next.trim() ? next : "{}");
    } catch (e) {
      throw new UserError(`${file}: the edit would not be valid YAML (${(e as Error).message}); edit ${section}.${key} by hand`);
    }
    return doc;
  })();
  const was: unknown = text.trim() ? Bun.YAML.parse(text) : {};
  const strip = (d: unknown) => {
    if (!isObj(d)) return d;
    const { [section]: sec, ...rest } = d;
    const s = isObj(sec) ? Object.fromEntries(Object.entries(sec).filter(([k]) => k !== key)) : sec;
    return { ...rest, ...(s === undefined || (isObj(s) && !Object.keys(s).length) ? {} : { [section]: s }) };
  };
  const sec = isObj(after) ? after[section] : undefined;
  const got = isObj(sec) && Object.hasOwn(sec, key) ? sec[key] : undefined;
  if (got !== value || JSON.stringify(strip(after)) !== JSON.stringify(strip(was))) {
    throw new UserError(`${file}: could not set ${section}.${key} without changing other settings; edit it by hand`);
  }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, next);
  fs.renameSync(tmp, file);
  try {
    return readRootConfig(dir, before.found);
  } catch (e) {
    fs.writeFileSync(file, text);
    throw e;
  }
}
