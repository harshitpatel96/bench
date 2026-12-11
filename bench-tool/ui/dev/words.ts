// The vocabulary a theme may rename: every t("key", "fallback"), tf("key", "fallback", …), and
// count(n, "key", one, many) in ui/js, plus the shell's [data-word] labels and the level names.
//   bun bench-tool/ui/dev/words.ts            print each theme's missing and unknown keys
//   bun bench-tool/ui/dev/words.ts --write    rewrite themes/broadsheet.json's words (the defaults)
import fs from "node:fs";
import path from "node:path";

const UI = path.resolve(import.meta.dir, "..");
const words = new Map<string, string>();
const str = String.raw`"((?:[^"\\]|\\.)*)"`;
const files = [path.join(UI, "js"), path.join(UI, "js", "pages")].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith(".js")).map((f) => path.join(d, f)));
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(new RegExp(String.raw`\bt[f]?\(${str},\s*${str}`, "g"))) if (!m[1].includes("${")) words.set(m[1], JSON.parse(`"${m[2]}"`));
  for (const m of src.matchAll(new RegExp(String.raw`\bcount\([^,]+,\s*${str}(?:,\s*${str})?(?:,\s*${str})?\)`, "g"))) {
    const one = m[2] ?? m[1];
    words.set(`word.${m[1]}`, one);
    words.set(`word.${m[1]}s`, m[3] ?? `${one}s`);
  }
}
for (const m of fs.readFileSync(path.join(UI, "index.html"), "utf8").matchAll(/data-word="([^"]+)"[^>]*>([^<]*)</g)) words.set(m[1], m[2]);
for (const level of ["easy", "medium", "hard", "very-hard", "short-horizon", "long-horizon"]) {
  words.set(`level.${level}`, level);
  words.set(`level.${level}.mark`, level.split("-").map((p) => p[0].toUpperCase()).join(""));
}
for (const s of ["queued", "running", "done", "failed", "timeout", "cancelled"]) if (!words.has(`status.${s}`)) words.set(`status.${s}`, s);

const sorted = Object.fromEntries([...words].sort(([a], [b]) => a.localeCompare(b)));
const themesDir = path.join(UI, "themes");
if (process.argv.includes("--write")) {
  const file = path.join(themesDir, "broadsheet.json");
  const def = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, `${JSON.stringify({ ...def, words: sorted }, null, 2)}\n`);
  console.log(`broadsheet.json: ${words.size} words`);
}
for (const f of fs.readdirSync(themesDir).filter((x) => x.endsWith(".json") && x !== "index.json")) {
  const def = JSON.parse(fs.readFileSync(path.join(themesDir, f), "utf8"));
  const have = Object.keys(def.words ?? {});
  const unknown = have.filter((k) => !words.has(k));
  const missing = [...words.keys()].filter((k) => !have.includes(k));
  console.log(`${f}: ${have.length} words${unknown.length ? `; unknown: ${unknown.join(", ")}` : ""}${f !== "broadsheet.json" ? `; ${missing.length} fall back to Broadsheet` : missing.length ? `; missing: ${missing.join(", ")}` : ""}`);
}
