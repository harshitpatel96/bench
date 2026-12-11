// Checks every theme in themes/index.json: its css defines each custom property the shared CSS and
// theme.js read without a fallback, its json exists with a name, and its slot fillers have known names.
//   bun bench-tool/ui/dev/check-themes.ts
import fs from "node:fs";
import path from "node:path";

const UI = path.resolve(import.meta.dir, "..");
const SLOTS = ["versus", "hero-badge", "failed-badge", "panel-badge"];
const shared = fs.readFileSync(path.join(UI, "css", "bench.css"), "utf8");
const needed = new Set([...shared.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]));
for (const m of fs.readFileSync(path.join(UI, "js", "theme.js"), "utf8").matchAll(/get\("(--[\w-]+)"\)/g)) needed.add(m[1]);
for (let i = 1; i <= 8; i++) needed.add(`--subject-${i}`);

const index: { id: string; name: string }[] = JSON.parse(fs.readFileSync(path.join(UI, "themes", "index.json"), "utf8"));
let bad = 0;
for (const { id, name } of index) {
  const css = fs.readFileSync(path.join(UI, "css", "themes", `${id}.css`), "utf8");
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const missing = [...needed].filter((v) => !defined.has(v));
  const def = JSON.parse(fs.readFileSync(path.join(UI, "themes", `${id}.json`), "utf8"));
  const problems = [...(missing.length ? [`missing tokens: ${missing.join(", ")}`] : []), ...(def.id !== id ? [`json id is ${def.id}`] : []), ...(!def.name ? ["json has no name"] : [])];
  if (def.slots) {
    // Theme scripts import /js/format.js by its URL, so they load in the browser only; read their slot names from the text.
    const src = fs.readFileSync(path.join(UI, "themes", `${id}.js`), "utf8");
    const names = [...src.matchAll(/^ {2}(?:"([\w-]+)"|(\w+)):\s/gm)].map((m) => m[1] ?? m[2]);
    const unknown = names.filter((n) => !SLOTS.includes(n));
    if (!names.length) problems.push("slots: true but no slot fillers found");
    if (unknown.length) problems.push(`unknown slots: ${unknown.join(", ")}`);
  }
  console.log(`${problems.length ? "✗" : "✓"} ${id} (${name})${problems.length ? `: ${problems.join("; ")}` : ""}`);
  if (problems.length) bad++;
}
process.exit(bad ? 1 : 0);
