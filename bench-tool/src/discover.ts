// What each harness offers on this machine: whether its CLI is installed, its models (with
// thinking levels where the harness reports them), and its installed agents. The data source
// of `bench harnesses|models|agents` and of the experiment editor's dropdowns.
import fs from "node:fs";
import path from "node:path";
import { cacheRoot } from "./config";
import { HARNESS_BINARY, claudeDir, codexDir, kiroDir, ompAgentsDir, splitFrontMatter } from "./harness";
import { HARNESSES, type Harness } from "./types";

const TTL_MS = 10 * 60_000;

export interface HarnessInfo {
  harness: Harness;
  installed: boolean;
  /** Path of the CLI on PATH. */
  binary: string | null;
  version: string | null;
}

export interface ModelInfo {
  /** The value for a subject's `model`. */
  id: string;
  name: string;
  provider: string | null;
  context_window: number | null;
  /** Values for a subject's `thinking`. Null when the model takes none or the harness does not say. */
  thinking: string[] | null;
  images: boolean | null;
}

export interface ModelList {
  harness: Harness;
  models: ModelInfo[];
  /** Why the harness's own listing failed; the list then holds only what bench knows without it. */
  error: string | null;
  cached: boolean;
}

export interface AgentEntry {
  /** The value for a subject's `agent`. */
  id: string;
  name: string;
  description: string | null;
  source: "base" | "user" | "plugin" | "profile";
  file: string | null;
  /** From the agent's front matter. */
  model: string | null;
  thinking: string | null;
}

/** Reads `<cache>/<key>.json` when younger than the TTL; otherwise computes and stores it. */
async function cached<T>(key: string, compute: () => Promise<T>): Promise<{ value: T; cached: boolean }> {
  const file = path.join(cacheRoot(), `${key}.json`);
  try {
    if (Date.now() - fs.statSync(file).mtimeMs < TTL_MS) return { value: JSON.parse(fs.readFileSync(file, "utf8")) as T, cached: true };
  } catch {
    // No cache yet.
  }
  const value = await compute();
  fs.mkdirSync(cacheRoot(), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
  return { value, cached: false };
}

/** Runs a listing command with a time limit. Returns stdout; throws with the last stderr line on failure. */
async function capture(argv: string[], timeout_ms = 30_000): Promise<string> {
  const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), timeout_ms);
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0) throw new Error(`${argv.join(" ")} exited with code ${code}: ${stderr.trim().split("\n").pop() ?? ""}`);
    return stdout;
  } finally {
    clearTimeout(timer);
  }
}

export async function listHarnesses(): Promise<HarnessInfo[]> {
  return Promise.all(
    HARNESSES.map(async (harness): Promise<HarnessInfo> => {
      if (harness === "command") return { harness, installed: true, binary: null, version: null };
      const binary = Bun.which(HARNESS_BINARY[harness]);
      if (!binary) return { harness, installed: false, binary: null, version: null };
      const { value: version } = await cached(`version-${harness}`, async () => {
        try {
          return (await capture([binary, "--version"], 20_000)).trim().split("\n")[0] || null;
        } catch {
          return null;
        }
      });
      return { harness, installed: true, binary, version };
    }),
  );
}

const CLAUDE_EFFORT = ["low", "medium", "high", "xhigh", "max"];
const CODEX_EFFORT = ["minimal", "low", "medium", "high", "xhigh"];
const KIRO_EFFORT = ["low", "medium", "high", "xhigh", "max"];

const model = (id: string, name: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  name,
  provider: null,
  context_window: null,
  thinking: null,
  images: null,
  ...extra,
});

async function ompModels(): Promise<ModelInfo[]> {
  const doc = JSON.parse(await capture(["omp", "models", "--json"])) as { models?: Record<string, unknown>[] };
  return (doc.models ?? [])
    .filter((m) => (m.kind ?? "chat") === "chat")
    .map((m) =>
      model(String(m.selector ?? `${m.provider}/${m.id}`), String(m.name ?? m.id), {
        provider: typeof m.provider === "string" ? m.provider : null,
        context_window: typeof m.contextWindow === "number" ? m.contextWindow : null,
        thinking: Array.isArray(m.thinking) ? m.thinking.map(String) : null,
        images: Array.isArray(m.input) ? m.input.includes("image") : null,
      }),
    );
}

function claudeModels(): ModelInfo[] {
  const out = ["fable", "opus", "sonnet", "haiku"].map((a) => model(a, `${a} (alias for the newest ${a} model)`, { provider: "anthropic", thinking: CLAUDE_EFFORT }));
  try {
    const own = JSON.parse(fs.readFileSync(path.join(claudeDir(), "settings.json"), "utf8"))?.model;
    if (typeof own === "string" && own && !out.some((m) => m.id === own)) out.unshift(model(own, `${own} (your Claude Code settings)`, { thinking: CLAUDE_EFFORT }));
  } catch {
    // No settings file.
  }
  return out;
}

function codexModels(): ModelInfo[] {
  const out = [model("openai.gpt-5.4", "GPT-5.4 (known to work on Bedrock)", { provider: "openai", thinking: CODEX_EFFORT })];
  try {
    const own = /^model\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(codexDir(), "config.toml"), "utf8"))?.[1];
    if (own && !out.some((m) => m.id === own)) out.push(model(own, `${own} (your Codex config)`, { thinking: CODEX_EFFORT }));
  } catch {
    // No config file.
  }
  return out;
}

async function kiroModels(): Promise<ModelInfo[]> {
  const doc = JSON.parse(await capture(["kiro-cli", "chat", "--list-models", "--format", "json"])) as { models?: Record<string, unknown>[] };
  return (doc.models ?? []).map((m) => model(String(m.model_id), String(m.model_name ?? m.model_id), { thinking: KIRO_EFFORT }));
}

/** omp's own default model (`modelRoles.default` in ~/.omp/agent/config.yml), or null. The model the user already runs omp with. */
export function ompDefaultModel(): string | null {
  try {
    const doc = Bun.YAML.parse(fs.readFileSync(path.join(path.dirname(ompAgentsDir()), "config.yml"), "utf8")) as { modelRoles?: { default?: unknown } } | null;
    const v = doc?.modelRoles?.default;
    return typeof v === "string" && v.trim() ? v.trim().replace(/:[a-z]+$/, "") : null;
  } catch {
    return null;
  }
}

/** The models a harness offers, from its own listing where it has one. Cached for 10 minutes. */
export async function listModels(harness: Harness): Promise<ModelList> {
  if (harness === "command") return { harness, models: [], error: null, cached: false };
  if (harness === "claude") return { harness, models: claudeModels(), error: null, cached: false };
  if (harness === "codex") return { harness, models: codexModels(), error: null, cached: false };
  try {
    const { value, cached: hit } = await cached(`models-${harness}`, harness === "omp" ? ompModels : kiroModels);
    return { harness, models: value, error: null, cached: hit };
  } catch (e) {
    return { harness, models: [], error: (e as Error).message, cached: false };
  }
}

function mdAgents(dir: string, source: AgentEntry["source"], prefix = ""): AgentEntry[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".md")).sort();
  } catch {
    return [];
  }
  return names.map((n) => {
    const file = path.join(dir, n);
    let fields: Record<string, unknown> = {};
    try {
      fields = splitFrontMatter(fs.readFileSync(file, "utf8")).fields;
    } catch {
      // Broken front matter: list the agent by file name.
    }
    const name = typeof fields.name === "string" && fields.name ? fields.name : n.replace(/\.md$/, "");
    const thinking = fields.thinkingLevel ?? fields.thinking;
    return {
      id: `${prefix}${name}`,
      name,
      description: typeof fields.description === "string" ? fields.description : null,
      source,
      file,
      model: typeof fields.model === "string" ? fields.model : null,
      thinking: thinking === undefined || thinking === null ? null : String(thinking),
    };
  });
}

/** Agents of the Claude Code plugins that are enabled. */
function pluginAgents(): AgentEntry[] {
  let enabled: Record<string, boolean> = {};
  let installed: Record<string, { installPath?: string }[]> = {};
  try {
    enabled = JSON.parse(fs.readFileSync(path.join(claudeDir(), "settings.json"), "utf8")).enabledPlugins ?? {};
  } catch {
    // No settings file.
  }
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(claudeDir(), "plugins", "installed_plugins.json"), "utf8"));
    installed = raw.plugins ?? raw;
  } catch {
    return [];
  }
  return Object.entries(installed).flatMap(([key, installs]) => {
    if (enabled[key] === false) return [];
    const install = (Array.isArray(installs) ? installs : []).find((i) => i.installPath);
    return install?.installPath ? mdAgents(path.join(install.installPath, "agents"), "plugin", `${key.split("@")[0]}:`) : [];
  });
}

function kiroAgents(): AgentEntry[] {
  const dir = path.join(kiroDir(), "agents");
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
      const name = typeof d.name === "string" && d.name ? d.name : n.replace(/\.json$/, "");
      return [{ id: name, name, description: typeof d.description === "string" ? d.description : null, source: "user" as const, file: path.join(dir, n), model: typeof d.model === "string" ? d.model : null, thinking: null }];
    } catch {
      return [];
    }
  });
}

function codexProfiles(): AgentEntry[] {
  const out: AgentEntry[] = [];
  const add = (name: string, file: string, description: string) => {
    if (!out.some((a) => a.id === name)) out.push({ id: name, name, description, source: "profile", file, model: null, thinking: null });
  };
  const config = path.join(codexDir(), "config.toml");
  try {
    for (const m of fs.readFileSync(config, "utf8").matchAll(/^\[profiles\.(?:"([^"]+)"|([\w-]+))\]\s*$/gm)) add(m[1] ?? m[2], config, "Codex profile from config.toml");
  } catch {
    // No config file.
  }
  try {
    for (const n of fs.readdirSync(codexDir()).filter((x) => x.endsWith(".config.toml"))) add(n.replace(/\.config\.toml$/, ""), path.join(codexDir(), n), `Codex profile from ${n}`);
  } catch {
    // No Codex home.
  }
  return out;
}

const BASE: AgentEntry = {
  id: "none",
  name: "none",
  description: "The harness's own default agent, with no extra prompt",
  source: "base",
  file: null,
  model: null,
  thinking: null,
};

/** The agents a subject can name for `harness`, after the synthetic "none" base entry. */
export function listAgents(harness: Harness): AgentEntry[] {
  switch (harness) {
    case "omp":
      return [BASE, ...mdAgents(ompAgentsDir(), "user")];
    case "claude":
      return [BASE, ...mdAgents(path.join(claudeDir(), "agents"), "user"), ...pluginAgents()];
    case "kiro":
      return [BASE, ...kiroAgents()];
    case "codex":
      return [BASE, ...codexProfiles()];
    case "command":
      return [BASE];
  }
}
