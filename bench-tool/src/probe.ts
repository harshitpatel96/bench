// The pre-flight model check: one tiny call per distinct (harness, model) among the players of
// some runs, so that a model the harness cannot reach (expired credentials, a wrong id) stops
// the launch instead of failing every run. A reachable model is remembered for 10 minutes in the
// cache folder, so `bench run` and the UI share it; a failure is never cached, so a fix shows at
// the next check.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Problems } from "./catalog";
import { cacheRoot } from "./config";
import { HARNESS_BINARY } from "./harness";
import { runSubject } from "./subject";
import type { Harness, RunPlan, Subject } from "./types";

export const PROBE_PROMPT = "Reply with exactly: ok";
const PROBE_TIMEOUT_MS = 60_000;
const CACHE_MS = 10 * 60_000;

export interface ModelProbe {
  harness: Harness;
  model: string | null;
  ok: boolean;
  /** The harness's own error when the call failed. */
  message: string | null;
  cached: boolean;
}

interface CacheEntry {
  at: number;
  ok: boolean;
  message: string | null;
}

const cacheFile = () => path.join(cacheRoot(), "model-probes.json");

function readCache(): Record<string, CacheEntry> {
  try {
    return JSON.parse(fs.readFileSync(cacheFile(), "utf8")) as Record<string, CacheEntry>;
  } catch {
    return {};
  }
}

function writeCache(key: string, entry: CacheEntry): void {
  const all = readCache();
  const now = Date.now();
  for (const [k, v] of Object.entries(all)) if (now - v.at >= CACHE_MS) delete all[k];
  all[key] = entry;
  fs.mkdirSync(cacheRoot(), { recursive: true });
  const part = `${cacheFile()}.${process.pid}.tmp`;
  fs.writeFileSync(part, JSON.stringify(all));
  fs.renameSync(part, cacheFile());
}

function readText(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** One tiny call to `s`'s model on this machine; the harness's error line when it fails. */
async function callModel(s: Subject): Promise<{ ok: boolean; message: string | null }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bench-probe-"));
  try {
    const work = path.join(tmp, "work");
    const out = path.join(tmp, "out");
    fs.mkdirSync(work);
    fs.mkdirSync(out);
    const res = await runSubject({
      subject: s,
      prompt: PROBE_PROMPT,
      cwd: work,
      outDir: out,
      scratch: path.join(tmp, "scratch"),
      sandbox: { kind: "none" },
      judge: true,
      title: "Model check",
      timeout_ms: PROBE_TIMEOUT_MS,
    });
    if (res.proc.timed_out) return { ok: false, message: `no reply within ${PROBE_TIMEOUT_MS / 1000} s` };
    if (res.proc.exit_code === 0 && res.final_message.trim()) return { ok: true, message: null };
    const error = readText(path.join(out, "transcript.md")).split("\n").find((l) => l.startsWith("! error: "))?.slice("! error: ".length);
    const stderr = readText(path.join(out, "stderr.log")).split("\n").map((l) => l.trim()).filter(Boolean).at(-1);
    return { ok: false, message: error ?? stderr ?? (res.proc.exit_code === 0 ? "the model gave an empty reply" : `exited with code ${res.proc.exit_code}`) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Calls each distinct (harness, model) among the subjects and judges of `plans` once (a reachable
 * one is remembered for 10 minutes) and adds a `model-unreachable` error at the first player of
 * each that fails. `command` players and harnesses that are not on PATH (preflight reports
 * those) are skipped.
 */
export async function probeModels(plans: RunPlan[], problems: Problems): Promise<ModelProbe[]> {
  const players = new Map<string, { s: Subject; who: string; path: string }>();
  const add = (s: Subject, who: string, at: string) => {
    if (s.harness === "command" || !Bun.which(HARNESS_BINARY[s.harness])) return;
    const key = JSON.stringify([s.harness, s.model]);
    if (!players.has(key)) players.set(key, { s, who, path: `${at}.${s.model ? "model" : "harness"}` });
  };
  for (const p of plans) {
    const t = p.test;
    for (const st of p.steps) {
      for (const s of st.subjects) {
        const own = t.subjects.findIndex((x) => x.label === s.label);
        if (own >= 0) add(s, `subject "${s.label}"`, `tests[${t.index}].subjects[${own}]`);
        else add(s, `${st.role} "${s.label}"`, `tests[${t.index}].roles.${st.role}[${Math.max(0, (t.roles[st.role] ?? []).findIndex((x) => x.label === s.label))}]`);
      }
    }
    t.judges.forEach((j, k) => add(j, `judge "${j.label}"`, `tests[${t.index}].judges[${k}]`));
  }
  const cache = readCache();
  const now = Date.now();
  const results = await Promise.all(
    [...players].map(async ([key, { s }]): Promise<ModelProbe> => {
      const hit = cache[key];
      if (hit?.ok && now - hit.at < CACHE_MS) return { harness: s.harness, model: s.model, ok: true, message: null, cached: true };
      const r = await callModel(s);
      if (r.ok) writeCache(key, { at: Date.now(), ...r });
      return { harness: s.harness, model: s.model, ...r, cached: false };
    }),
  );
  [...players.values()].forEach(({ s, who, path: at }, i) => {
    const r = results[i];
    if (!r.ok) problems.add("", `${who} (${s.harness}${s.model ? `, ${s.model}` : ""}) cannot reach its model: ${r.message}`, at, "model-unreachable");
  });
  return results;
}
