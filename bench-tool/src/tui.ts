// Tables, bar charts, and heat maps for the terminal. Colors only on a TTY without NO_COLOR.
import type { Mean, Summary } from "./results";

export function useColor(): boolean {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return true;
  return process.stdout.isTTY === true;
}

const ESC = "\x1b[";
function paint(text: string, codes: string): string {
  return useColor() ? `${ESC}${codes}m${text}${ESC}0m` : text;
}
export const dim = (s: string): string => paint(s, "2");
export const bold = (s: string): string => paint(s, "1");

const width = (s: string): number => Bun.stringWidth(s);
function pad(s: string, w: number, align: "l" | "r"): string {
  const fill = " ".repeat(Math.max(0, w - width(s)));
  return align === "r" ? fill + s : s + fill;
}

/** An aligned table. Columns whose header starts with a space are right-aligned. */
export function table(headers: string[], rows: string[][]): string {
  const align = headers.map((h) => (h.startsWith(" ") ? "r" : "l") as "l" | "r");
  const hs = headers.map((h) => h.trim());
  const widths = hs.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i] ?? ""))));
  const line = (cells: string[]) => cells.map((c, i) => pad(c, widths[i], align[i])).join("  ").trimEnd();
  return [bold(line(hs)), ...rows.map(line)].join("\n");
}

export function fmtScore(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : n.toFixed(1);
}

export function fmtDelta(n: number | null): string {
  if (n === null) return "—";
  const s = `${n > 0 ? "+" : ""}${n.toFixed(1)}`;
  return n > 0.05 ? paint(s, "32") : n < -0.05 ? paint(s, "31") : s;
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];

/** A bar of `value` out of 100, `cells` characters wide, in eighths of a character. */
export function bar(value: number | null, cells = 30): string {
  if (value === null) return " ".repeat(cells);
  const eighths = Math.round((Math.max(0, Math.min(100, value)) / 100) * cells * 8);
  const text = "█".repeat(Math.floor(eighths / 8)) + EIGHTHS[eighths % 8];
  return paint(text, `38;5;${scoreBg(value)}`) + " ".repeat(cells - width(text));
}

/** 256-color code from red (0) to green (100). */
function scoreBg(value: number): number {
  return [160, 202, 214, 148, 70][Math.min(4, Math.floor(value / 20))];
}

/** Labelled horizontal bars of 0-100 values. */
export function barChart(items: { label: string; value: number | null; note?: string }[], cells = 30): string {
  const w = Math.max(...items.map((i) => width(i.label)), 1);
  return items.map((i) => `  ${pad(i.label, w, "l")}  ${bar(i.value, cells)} ${pad(fmtScore(i.value), 5, "r")}${i.note ? `  ${dim(i.note)}` : ""}`).join("\n");
}

const SHADES = ["  ", "░░", "▒▒", "▓▓", "██"];

/** A cell of the heat map: colored background on a color terminal, shade blocks otherwise. */
function heatCell(value: number | null, w: number): string {
  if (value === null) return pad("·", w, "r");
  const num = value.toFixed(0);
  if (useColor()) {
    const bg = scoreBg(value);
    return `${ESC}48;5;${bg};38;5;16m${pad(num, w, "r")} ${ESC}0m`;
  }
  return pad(`${SHADES[Math.min(4, Math.floor(value / 20))]} ${num}`, w, "r");
}

/** Rows × columns of 0-100 scores. Long column labels become letters, with a legend. */
export function heatMap(rows: string[], cols: string[], value: (row: string, col: string) => number | null): string {
  const short = cols.some((c) => width(c) > 12);
  const heads = short ? cols.map((_, i) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : "")) : cols;
  const rw = Math.max(...rows.map(width), 1);
  const cw = Math.max(6, ...heads.map(width));
  const out = [`  ${pad("", rw, "l")}  ${heads.map((h) => pad(h, cw, "r") + (useColor() ? " " : "")).join(" ")}`];
  for (const r of rows) out.push(`  ${pad(r, rw, "l")}  ${cols.map((c) => heatCell(value(r, c), cw)).join(" ")}`);
  if (short) out.push("", ...cols.map((c, i) => `  ${dim(`${heads[i]} = ${c}`)}`));
  if (!useColor()) out.push("", dim(`  ${SHADES.map((s, i) => `${s === "  " ? "  " : s} ${i * 20}-${i === 4 ? 100 : i * 20 + 19}`).join("   ")}`));
  return out.join("\n");
}

export function runsNote(m: Mean): string {
  return m.scored === m.runs ? plural(m.runs, "run") : `${m.scored}/${m.runs} runs scored`;
}

export function header(s: Summary): string {
  const counts = Object.entries(s.counts)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ");
  return `${bold(`${s.experiment} · ${s.timestamp}`)} · ${s.status} · ${plural(s.runs.length, "run")} (${counts})\n${dim(s.dir)}`;
}

/** A section title. */
export function section(title: string): string {
  return `\n${bold(title)}`;
}

/** "1 run", "2 runs". */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
