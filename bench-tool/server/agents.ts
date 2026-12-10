// Discovers harnesses, their models, and their agents/profiles for the subject builder.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { UserError } from "./catalog";
import type { Harness } from "./types";
export { type Harness };
export interface ModelOption {
  id: string;
  label: string;
  description?: string;
}

export interface AgentOption {
  id: string;
  name: string;
  description?: string;
  source: "user" | "project" | "plugin";
  /** The agent's definition file, when it has one. */
  file?: string;
}

export interface HarnessInfo {
  harness: Harness;
  label: string;
  models: ModelOption[];
  models_error?: string;
  agents: AgentOption[];
  agent_kind: "agent" | "profile";
  supports_instructions: boolean;
}

const CLAUDE_DIR = path.join(os.homedir(), ".claude");
const KIRO_DIR = path.join(os.homedir(), ".kiro");
const CODEX_DIR = process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
const OMP_DIR = path.join(os.homedir(), ".omp");

const CACHE_TTL = 60_000;
let cache: { at: number; list: HarnessInfo[] } | null = null;

/** Reads `name` and `description` from YAML front matter. */
function frontMatter(file: string): { name?: string; description?: string } {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8").slice(0, 16_000);
  } catch {
    return {};
  }
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^(name|description):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

/** Agents defined as Markdown files. The id is the front matter name, or the file name without .md. */
function mdAgents(dir: string, source: AgentOption["source"], prefix = ""): AgentOption[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".md"));
  } catch {
    return [];
  }
  return names.map((n) => {
    const file = path.join(dir, n);
    const fm = frontMatter(file);
    const name = fm.name || n.replace(/\.md$/, "");
    return { id: `${prefix}${name}`, name, description: fm.description, source, file };
  });
}

function jsonAgents(dir: string, source: AgentOption["source"]): AgentOption[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const out: AgentOption[] = [];
  for (const n of names) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
      const name = typeof d.name === "string" && d.name ? d.name : n.replace(/\.json$/, "");
      out.push({ id: name, name, description: typeof d.description === "string" ? d.description : undefined, source });
    } catch {
      // Skip invalid JSON.
    }
  }
  return out;
}

/** Agents of Claude Code plugins that are enabled. */
function pluginAgents(): AgentOption[] {
  let enabled: Record<string, boolean> = {};
  let installed: Record<string, { scope?: string; projectPath?: string; installPath?: string }[]> = {};
  try {
    enabled = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, "settings.json"), "utf8")).enabledPlugins ?? {};
  } catch {
    // No settings file.
  }
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, "plugins", "installed_plugins.json"), "utf8"));
    installed = raw.plugins ?? raw;
  } catch {
    return [];
  }
  const out: AgentOption[] = [];
  for (const [key, installs] of Object.entries(installed)) {
    if (enabled[key] === false) continue;
    const plugin = key.split("@")[0];
    const install = (Array.isArray(installs) ? installs : []).find((i) => i.installPath);
    if (!install?.installPath) continue;
    out.push(...mdAgents(path.join(install.installPath, "agents"), "plugin", `${plugin}:`));
  }
  return out;
}

function codexProfiles(): AgentOption[] {
  const out: AgentOption[] = [];
  // Check config.toml for [profiles.<name>] sections
  try {
    const text = fs.readFileSync(path.join(CODEX_DIR, "config.toml"), "utf8");
    for (const m of text.matchAll(/^\[profiles\.(?:"([^"]+)"|([\w-]+))\]\s*$/gm)) {
      const name = m[1] ?? m[2];
      out.push({ id: name, name, description: "Codex profile from config.toml", source: "user" });
    }
  } catch {
    // No config file.
  }
  // $CODEX_HOME/<name>.config.toml files, layered with --profile.
  try {
    for (const n of fs.readdirSync(CODEX_DIR).filter((x) => x.endsWith(".config.toml"))) {
      const name = n.replace(/\.config\.toml$/, "");
      if (!out.some((a) => a.id === name)) {
        out.push({ id: name, name, description: `Codex profile from ${n}`, source: "user" });
      }
    }
  } catch {
    // No Codex home folder.
  }
  return out;
}

function claudeModels(): ModelOption[] {
  const out: ModelOption[] = [
    { id: "haiku", label: "Haiku (the newest)", description: "An alias for the newest Haiku model" },
    { id: "sonnet", label: "Sonnet (the newest)", description: "An alias for the newest Sonnet model" },
    { id: "opus", label: "Opus (the newest)", description: "An alias for the newest Opus model" },
  ];
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, "settings.json"), "utf8"));
    const own = settings?.model;
    if (typeof own === "string" && own) {
      out.unshift({ id: own, label: own, description: "The model of your Claude Code settings" });
    }
  } catch {
    // No settings.
  }
  return out;
}

/** Runs a CLI that lists models, without blocking the server. Returns its stdout. */
async function listCommand(argv: string[]): Promise<string> {
  const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), 20_000);
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0) throw new Error(`${argv.join(" ")} exited with code ${code}: ${stderr.trim().split("\n").pop() ?? ""}`);
    return stdout;
  } finally {
    clearTimeout(timer);
  }
}

async function kiroModels(): Promise<{ models: ModelOption[]; error?: string }> {
  const fallback = { id: "default", label: "Default", description: "The Kiro default model" };
  try {
    const list = JSON.parse(await listCommand(["kiro-cli", "chat", "--list-models", "--format", "json"])).models ?? [];
    const models = list.map((x: { model_id: string; model_name?: string; description?: string }) => ({
      id: String(x.model_id),
      label: String(x.model_name ?? x.model_id),
      description: x.description,
    }));
    return { models: [fallback, ...models] };
  } catch (e) {
    return { models: [fallback], error: (e as Error).message };
  }
}

async function ompModels(): Promise<{ models: ModelOption[]; error?: string }> {
  const fallback = { id: "default", label: "Default", description: "The omp default model" };
  try {
    const list = JSON.parse(await listCommand(["omp", "models", "--json"])).models ?? [];
    const models = list.map((x: { id: string; selector?: string; name?: string }) => ({
      id: String(x.selector ?? x.id),
      label: String(x.name ?? x.selector ?? x.id),
    }));
    return { models: [fallback, ...models] };
  } catch (e) {
    return { models: [fallback], error: (e as Error).message };
  }
}

function codexModels(): ModelOption[] {
  // On Bedrock, openai.gpt-5.4 is known to work; config.toml default does not.
  return [
    { id: "openai.gpt-5.4", label: "GPT-5.4", description: "Known to work on Bedrock" },
    { id: "default", label: "Default", description: "The model from your Codex config" },
  ];
}

export async function harnessOptions(): Promise<HarnessInfo[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL) return cache.list;

  const claudeAgents = [...mdAgents(path.join(CLAUDE_DIR, "agents"), "user"), ...pluginAgents()];
  const kiroAgents = jsonAgents(path.join(KIRO_DIR, "agents"), "user");
  const ompAgents = mdAgents(path.join(OMP_DIR, "agent", "agents"), "user");

  const [kiro, omp] = await Promise.all([kiroModels(), ompModels()]);

  const list: HarnessInfo[] = [
    {
      harness: "claude",
      label: "Claude Code",
      models: claudeModels(),
      agents: claudeAgents,
      agent_kind: "agent",
      supports_instructions: true,
    },
    {
      harness: "kiro",
      label: "Kiro",
      models: kiro.models,
      models_error: kiro.error,
      agents: kiroAgents,
      agent_kind: "agent",
      supports_instructions: false,
    },
    {
      harness: "codex",
      label: "Codex",
      models: codexModels(),
      agents: codexProfiles(),
      agent_kind: "profile",
      supports_instructions: false,
    },
    {
      harness: "omp",
      label: "omp",
      models: omp.models,
      models_error: omp.error,
      agents: ompAgents,
      agent_kind: "agent",
      supports_instructions: true,
    },
  ];

  cache = { at: Date.now(), list };
  return list;
}

export interface ComposeInput {
  harness: Harness;
  model: string;
  agent?: string;
  instructions?: string;
  extra_args?: string[];
  name?: string;
  id?: string;
}

export interface ComposeOutput {
  id: string;
  yaml: string;
  instructions_file: string | null;
}

function kebab(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** For example "Claude Code · sonnet · reviewer". A plugin agent shows its own name, not the plugin prefix. */
function autoName(harness: Harness, model: string, agent?: string): string {
  const harnessLabel = { claude: "Claude Code", kiro: "Kiro", codex: "Codex", omp: "omp", text: "text" }[harness];
  const parts = [harnessLabel];
  if (model && model !== "default") parts.push(model);
  if (agent) parts.push(agent.split(":").pop()!);
  return parts.join(" · ");
}

/** Composes a subject YAML from the builder inputs. */
export function composeSubject(input: ComposeInput, existingIds: string[]): ComposeOutput {
  const harness = input.harness;
  const model = input.model || "default";
  const agent = input.agent?.trim() || undefined;
  const instructions = input.instructions?.trim() || undefined;
  const extraArgs = input.extra_args?.filter((a) => a.trim()) ?? [];

  let command: string[];
  let notes = "";
  let instructionsFile: string | null = null;
  let id = input.id?.trim();
  let name = input.name?.trim();

  // Build command based on harness
  if (harness === "claude") {
    command = ["claude", "-p", "--output-format", "stream-json", "--verbose", "--dangerously-skip-permissions", "--no-session-persistence"];
    if (model && model !== "default") {
      command.push("--model", "{model}");
    }
    if (agent) {
      command.push("--agent", agent);
    }
    if (instructions) {
      instructionsFile = `{bench_root}/subjects/prompts/{id}.md`;
      command.push("--append-system-prompt-file", instructionsFile);
    }
    notes = `Agent: ${agent || "(none)"}`;
    if (instructions) notes += ", with custom instructions";
  } else if (harness === "kiro") {
    command = ["kiro-cli", "chat", "--no-interactive", "--trust-all-tools", "--trust-workspace", "--output-format", "stream-json"];
    if (model && model !== "default") {
      command.push("--model", "{model}");
    }
    if (agent) {
      command.push("--agent", agent);
    }
    notes = `Agent: ${agent || "(none)"}`;
  } else if (harness === "codex") {
    command = ["codex", "exec", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "--ephemeral"];
    if (model && model !== "default") {
      command.push("-m", "{model}");
    }
    if (agent) {
      command.push("--profile", agent);
    }
    command.push("-");
    notes = `Profile: ${agent || "(default)"}`;
  } else if (harness === "omp") {
    command = ["omp", "-p", "--mode", "json", "--no-session"];
    if (model && model !== "default") {
      command.push("--model={model}");
    }
    if (agent) {
      const file = mdAgents(path.join(OMP_DIR, "agent", "agents"), "user").find((a) => a.id === agent)?.file;
      if (!file) throw new UserError(`omp agent "${agent}" was not found in ${path.join(OMP_DIR, "agent", "agents")}`);
      command.push(`--append-system-prompt=${file}`);
      notes = `Agent: ${agent}`;
    } else {
      notes = "No agent";
    }
    if (instructions) {
      instructionsFile = `{bench_root}/subjects/prompts/{id}.md`;
      command.push(`--append-system-prompt=${instructionsFile}`);
      notes += ", with custom instructions";
    }
    command.push("{prompt}");
  } else {
    throw new UserError(`unknown harness "${harness}"`);
  }

  // Add extra args
  command.push(...extraArgs);

  // Generate name and id
  if (!name) name = autoName(harness, model, agent);
  if (!id) id = kebab(name);

  // Ensure unique id
  let finalId = id;
  let i = 2;
  while (existingIds.includes(finalId)) {
    finalId = `${id}-${i}`;
    i++;
  }

  // Build YAML - replace {id} in command with final id
  const yamlCommand = command.map(arg => arg.replace(/{id}/g, finalId));
  // Format command as YAML array
  const commandYaml = yamlCommand.map(arg => `  - ${JSON.stringify(arg)}`).join("\n");
  const yamlLines: string[] = [
    `name: ${JSON.stringify(name)}`,
    `harness: ${harness}`,
    `model: ${JSON.stringify(model)}`,
    `command:`,
    commandYaml,
    `env: {}`,
    `notes: ${JSON.stringify(notes)}`,
  ];
  const yaml = yamlLines.join("\n") + "\n";

  // Update instructions_file placeholder with actual id
  if (instructionsFile) {
    instructionsFile = instructionsFile.replace("{id}", finalId);
  }

  return { id: finalId, yaml, instructions_file: instructionsFile };
}
