// Runs commands on this machine or in a Docker container, each in its own process group,
// with timeouts and cancellation. Also what a harness needs inside a container (mounts,
// logins, credentials), the check that a model is reachable there, and `bench sandbox build`.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isObj } from "./catalog";
import { TOOL_DIR } from "./config";
import type { Harness } from "./types";

const OUTPUT_LIMIT = 64 * 1024;

export interface ProcResult {
  exit_code: number | null;
  signal: string | null;
  timed_out: boolean;
  cancelled: boolean;
  duration_ms: number;
}

export interface SpawnOptions {
  cwd: string;
  /** Added to this process's environment. An undefined value removes the variable. */
  env?: Record<string, string | undefined>;
  /** Written to stdin, then stdin closes. Without it, stdin is /dev/null. */
  stdin?: string;
  timeout_ms: number;
  signal?: AbortSignal;
  onStdout?: (chunk: Buffer) => void;
  onStderr?: (chunk: Buffer) => void;
  /** Called once when a timeout or an abort stops the process, for example to kill its container. */
  onStop?: () => void;
}

function killGroup(pid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(-pid, sig);
  } catch {
    // The group is already gone.
  }
}

/**
 * Runs argv in its own process group. A timeout or an abort sends SIGTERM to the
 * group, then SIGKILL after 5 seconds. When the main process exits, the rest of
 * the group (servers or watchers that the agent left behind) gets SIGKILL.
 */
export function spawnGroup(argv: string[], opts: SpawnOptions): Promise<ProcResult> {
  const started = Date.now();
  const { promise, resolve } = Promise.withResolvers<ProcResult>();
  const child = spawn(argv[0], argv.slice(1), {
    cwd: opts.cwd,
    env: Object.fromEntries(Object.entries({ ...process.env, ...opts.env }).filter(([, v]) => v !== undefined)),
    detached: true,
    stdio: [opts.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  let timedOut = false;
  let cancelled = false;
  let stopped = false;
  let killTimer: Timer | undefined;
  const stop = () => {
    if (stopped || child.pid === undefined || child.exitCode !== null) return;
    stopped = true;
    opts.onStop?.();
    killGroup(child.pid, "SIGTERM");
    killTimer = setTimeout(() => child.pid !== undefined && killGroup(child.pid, "SIGKILL"), 5000);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, opts.timeout_ms);
  const onAbort = () => {
    cancelled = true;
    stop();
  };
  if (opts.signal?.aborted) onAbort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });

  child.stdout!.on("data", (c: Buffer) => opts.onStdout?.(c));
  child.stderr!.on("data", (c: Buffer) => opts.onStderr?.(c));
  if (opts.stdin !== undefined) {
    child.stdin!.on("error", () => {});
    child.stdin!.end(opts.stdin);
  }

  let exitCode: number | null = null;
  let exitSignal: string | null = null;
  child.on("exit", (code, sig) => {
    exitCode = code;
    exitSignal = sig;
    if (child.pid !== undefined) killGroup(child.pid, "SIGKILL");
  });
  const finish = (code: number | null, sig: string | null) => {
    clearTimeout(timer);
    clearTimeout(killTimer);
    opts.signal?.removeEventListener("abort", onAbort);
    resolve({ exit_code: code, signal: sig, timed_out: timedOut, cancelled, duration_ms: Date.now() - started });
  };
  child.on("close", () => finish(exitCode, exitSignal));
  child.on("error", (e) => {
    opts.onStderr?.(Buffer.from(`${e.message}\n`));
    finish(127, null);
  });
  return promise;
}

export interface Mount {
  host: string;
  container: string;
  readonly: boolean;
}

/** Where a command runs: on this machine, or in a container that sees only its mounts. */
export type Place =
  | { kind: "host" }
  | {
      kind: "docker";
      image: string;
      /** Host folder mounted at /work, the container's working directory. */
      workdir: string;
      /** Host folder mounted writable as the container's $HOME (the same path as on the host). */
      home: string;
      mounts: Mount[];
    };

export const CONTAINER_WORKDIR = "/work";
export const CONTAINER_BIN = "/opt/bench/bin";
const CONTAINER_PATH = `${CONTAINER_BIN}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`;

/** The path under which a process in `place` sees `hostPath`. */
export function visiblePath(place: Place, hostPath: string): string {
  if (place.kind === "host") return hostPath;
  const all: Mount[] = [
    { host: place.workdir, container: CONTAINER_WORKDIR, readonly: false },
    ...place.mounts,
    { host: place.home, container: os.homedir(), readonly: false },
  ];
  for (const m of all) {
    const rel = path.relative(m.host, hostPath);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return path.posix.join(m.container, rel);
  }
  throw new Error(`${hostPath} is not mounted in the container`);
}

export interface ExecRequest {
  argv: string[];
  /** Host working folder. In docker it must be `place.workdir` or inside it. */
  cwd: string;
  /** On the host: added to this process's environment (undefined removes). In docker: the container's only extra variables. */
  env: Record<string, string | undefined>;
  stdin?: string;
  timeout_ms: number;
  signal?: AbortSignal;
  onStdout?: (chunk: Buffer) => void;
  onStderr?: (chunk: Buffer) => void;
}

/** Runs a command in `place`. In docker, the container is killed on timeout or abort. */
export function execIn(place: Place, req: ExecRequest): Promise<ProcResult> {
  if (place.kind === "host") return spawnGroup(req.argv, req);
  const name = `bench-${randomBytes(6).toString("hex")}`;
  const user = os.userInfo();
  const passEnv: Record<string, string> = {};
  const argv = ["docker", "run", "--rm", "--init", "--name", name, "--network", "host", "--user", `${user.uid}:${user.gid}`];
  if (req.stdin !== undefined) argv.push("-i");
  argv.push("-w", visiblePath(place, req.cwd));
  argv.push("-v", `${place.workdir}:${CONTAINER_WORKDIR}`);
  argv.push("-v", `${place.home}:${os.homedir()}`);
  for (const m of place.mounts) argv.push("-v", `${m.host}:${m.container}${m.readonly ? ":ro" : ""}`);
  argv.push("-e", `HOME=${os.homedir()}`, "-e", `USER=${user.username}`, "-e", `PATH=${CONTAINER_PATH}`, "-e", "LANG=C.UTF-8");
  // Values travel in the docker client's environment, not on its command line, so `ps` does not show them.
  for (const [k, v] of Object.entries(req.env)) {
    if (v === undefined || k === "HOME" || k === "PATH") continue;
    passEnv[k] = v;
    argv.push("-e", k);
  }
  argv.push(place.image, ...req.argv);
  return spawnGroup(argv, {
    ...req,
    env: passEnv,
    onStop: () => {
      spawn("docker", ["kill", name], { stdio: "ignore" }).on("error", () => {});
    },
  });
}

/** Runs a shell command in `place` and returns its result with the last 64 KiB of combined output. */
export async function runShell(
  place: Place,
  cmd: string,
  cwd: string,
  env: Record<string, string>,
  timeout_ms: number,
  signal?: AbortSignal,
): Promise<ProcResult & { output: string }> {
  const chunks: Buffer[] = [];
  let size = 0;
  const keep = (c: Buffer) => {
    chunks.push(c);
    size += c.length;
    while (size - chunks[0].length > OUTPUT_LIMIT) size -= chunks.shift()!.length;
  };
  const res = await execIn(place, { argv: ["bash", "-c", cmd], cwd, env, timeout_ms, signal, onStdout: keep, onStderr: keep });
  let output = Buffer.concat(chunks).toString("utf8");
  if (output.length > OUTPUT_LIMIT) output = `[earlier output cut]\n${output.slice(-OUTPUT_LIMIT)}`;
  if (res.timed_out) output += `\n[timed out after ${Math.round(timeout_ms / 1000)} s]`;
  return { ...res, output };
}

let dockerState: { ok: boolean; at: number } | undefined;

/** True when the docker CLI can reach a daemon. Checked again when the last check is 30 s old, for `bench ui`. */
export function dockerAvailable(): boolean {
  if (dockerState === undefined || Date.now() - dockerState.at > 30_000) {
    dockerState = { ok: spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], { stdio: "ignore", timeout: 15_000 }).status === 0, at: Date.now() };
  }
  return dockerState.ok;
}

export function imageExists(image: string): boolean {
  return spawnSync("docker", ["image", "inspect", image], { stdio: "ignore", timeout: 15_000 }).status === 0;
}

/** Harnesses whose CLI bench can mount into a container. */
export const DOCKER_HARNESSES: readonly Harness[] = ["omp", "command"];

export const SANDBOX_IMAGES = [
  { tag: "bench-sandbox:base", file: "base.Dockerfile" },
  { tag: "bench-sandbox:python", file: "python.Dockerfile" },
] as const;

/** `bench sandbox build`: builds the images in order, since python builds on base. */
export async function buildImages(onLine: (line: string) => void): Promise<boolean> {
  const dir = path.join(TOOL_DIR, "docker");
  for (const img of SANDBOX_IMAGES) {
    onLine(`building ${img.tag} from docker/${img.file}`);
    const res = await spawnGroup(["docker", "build", "-t", img.tag, "-f", path.join(dir, img.file), dir], {
      cwd: dir,
      timeout_ms: 30 * 60_000,
      onStdout: (c) => process.stdout.write(c),
      onStderr: (c) => process.stderr.write(c),
    });
    if (res.exit_code !== 0) {
      onLine(`docker build of ${img.tag} failed with exit code ${res.exit_code}`);
      return false;
    }
  }
  return true;
}

let ompModels: string | null | undefined;

/**
 * ~/.omp/agent/models.yml with every `apiKey: "!<command>"` replaced by the command's output,
 * run on this machine. The container then needs neither the key commands nor the files they read.
 */
function resolvedOmpModels(): string | null {
  if (ompModels !== undefined) return ompModels;
  const file = path.join(os.homedir(), ".omp", "agent", "models.yml");
  ompModels = null;
  if (!fs.existsSync(file)) return null;
  const doc = Bun.YAML.parse(fs.readFileSync(file, "utf8"));
  if (isObj(doc) && isObj(doc.providers)) {
    for (const p of Object.values(doc.providers)) {
      if (!isObj(p) || typeof p.apiKey !== "string" || !p.apiKey.startsWith("!")) continue;
      const res = spawnSync("bash", ["-c", p.apiKey.slice(1)], { encoding: "utf8", timeout: 30_000 });
      if (res.status === 0 && res.stdout.trim()) p.apiKey = res.stdout.trim();
    }
  }
  ompModels = Bun.YAML.stringify(doc, null, 2);
  return ompModels;
}

/** Built-in omp providers that sign requests with the AWS default credential chain (`omp token` says `<authenticated>`). */
const OMP_AWS_PROVIDERS = ["amazon-bedrock", "bedrock-mantle"];
/** Where the omp logins wait in the container's home until `omp auth import` takes them in. */
const LOGINS_FILE = ".bench-omp-logins.json";
const IMPORT_LOGINS = `f="$HOME/${LOGINS_FILE}"; if [ -f "$f" ]; then omp auth import "$f" >/dev/null 2>"$f.err" || { echo "bench: omp auth import failed:" >&2; cat "$f.err" >&2; }; rm -f "$f" "$f.err"; fi; exec "$@"`;

/** Runs a command on this machine and collects its output. */
async function capture(argv: string[], timeout_ms = 30_000): Promise<{ code: number | null; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const res = await spawnGroup(argv, {
    cwd: os.homedir(),
    timeout_ms,
    onStdout: (c) => (stdout += c.toString("utf8")),
    onStderr: (c) => (stderr += c.toString("utf8")),
  });
  return { code: res.exit_code, stdout, stderr };
}

const lastLine = (s: string): string => s.trim().split("\n").pop() ?? "";

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

interface AuthExport {
  version: unknown;
  credentials: { provider: string; credential: Record<string, unknown> }[];
}

/** The output of `omp auth export`, or null when it has no credentials list. */
function parseAuthExport(text: string): AuthExport | null {
  const doc = parseJson(text);
  if (!isObj(doc) || !Array.isArray(doc.credentials)) return null;
  const credentials = doc.credentials.flatMap((c) => (isObj(c) && typeof c.provider === "string" && isObj(c.credential) ? [{ provider: c.provider, credential: c.credential }] : []));
  return { version: doc.version, credentials };
}

/**
 * This machine's omp logins (`omp auth export`) for a container: each OAuth access token is
 * refreshed here first when it would expire within `validForMs`, and every refresh token is
 * blanked, so the container can use a login but never refresh it. A refresh in the container
 * could rotate the refresh token and log this machine out.
 */
async function ompLogins(validForMs: number, notes: string[]): Promise<string | null> {
  const read = async (): Promise<AuthExport | null> => {
    const r = await capture(["omp", "auth", "export"]);
    if (r.code !== 0) {
      notes.push(`omp auth export failed: ${lastLine(r.stderr)}`);
      return null;
    }
    const doc = parseAuthExport(r.stdout);
    if (!doc) notes.push("omp auth export printed no credentials list");
    return doc;
  };
  const stale = (d: AuthExport) => {
    const seen: Record<string, number> = {};
    const deadline = Date.now() + validForMs;
    return d.credentials.flatMap((c) => {
      const account = (seen[c.provider] = (seen[c.provider] ?? 0) + 1);
      const exp = c.credential.expires;
      return c.credential.type === "oauth" && typeof exp === "number" && exp < deadline ? [{ provider: c.provider, account, expires: exp }] : [];
    });
  };
  let doc = await read();
  if (!doc || doc.credentials.length === 0) return null;
  const old = stale(doc);
  if (old.length) {
    for (const s of old) {
      const r = await capture(["omp", "token", s.provider, "--force-refresh", "--account", String(s.account)]);
      if (r.code !== 0) notes.push(`could not refresh the ${s.provider} login on this machine: ${lastLine(r.stderr)}`);
    }
    doc = (await read()) ?? doc;
    for (const s of stale(doc)) {
      notes.push(`the ${s.provider} login expires at ${new Date(s.expires).toISOString()}, within this container's time limit, and the container cannot refresh it`);
    }
  }
  for (const c of doc.credentials) if (c.credential.type === "oauth" && typeof c.credential.refresh === "string") c.credential.refresh = "";
  return JSON.stringify(doc);
}

/** AWS credentials of this machine's default chain, as environment variables for a container. */
async function awsEnv(notes: string[]): Promise<Record<string, string>> {
  if (!Bun.which("aws")) {
    notes.push("the aws CLI is not on PATH, so no AWS credentials reach the container");
    return {};
  }
  const r = await capture(["aws", "configure", "export-credentials", "--format", "process"]);
  const c = r.code === 0 ? parseJson(r.stdout) : null;
  if (!isObj(c) || typeof c.AccessKeyId !== "string" || typeof c.SecretAccessKey !== "string") {
    notes.push(`aws configure export-credentials failed: ${lastLine(r.stderr) || "no credentials"}`);
    return {};
  }
  const env: Record<string, string> = { AWS_ACCESS_KEY_ID: c.AccessKeyId, AWS_SECRET_ACCESS_KEY: c.SecretAccessKey, AWS_EC2_METADATA_DISABLED: "true" };
  if (typeof c.SessionToken === "string") env.AWS_SESSION_TOKEN = c.SessionToken;
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || (await capture(["aws", "configure", "get", "region"])).stdout.trim();
  if (region) env.AWS_REGION = env.AWS_DEFAULT_REGION = region;
  return env;
}

/** The provider part of an omp model selector, or null for a bare pattern. */
function ompProvider(model: string | null): string | null {
  return model?.includes("/") ? model.slice(0, model.indexOf("/")) : null;
}

export interface Container {
  /** Host folder mounted writable as the container's $HOME. */
  home: string;
  mounts: Mount[];
  /** Extra environment for the harness (AWS credentials). */
  env: Record<string, string>;
  /** Puts the harness's argv behind the steps it needs first (omp: importing the logins). */
  wrap: (argv: string[]) => string[];
  /** What could not be handed over, for the run's stderr.log and the preflight. */
  notes: string[];
}

/**
 * Prepares `scratch` (a fresh folder outside the work folder) for one container: a writable
 * home, passwd and group entries for this user, and what `harness` needs to reach `model`.
 *
 * omp gets, read-only: the binary at /opt/bench/bin/omp; ~/.omp/agent/config.yml,
 * ~/.omp/agent/agents/, and ~/.omp/natives/ at their own paths; models.yml with its
 * `!command` keys resolved here. Its logins from `omp auth export` (OAuth providers such as
 * kiro, and stored API keys) are imported into the scratch home before omp starts, with
 * refresh tokens removed. A model of an AWS-chain provider (amazon-bedrock, bedrock-mantle)
 * also gets this machine's AWS credentials as environment variables. Everything else omp
 * writes lands in the scratch home; sessions, memory, skills, MCP servers, browser profiles,
 * and the rest of ~/.omp stay out.
 */
export async function prepareContainer(harness: Harness | null, scratch: string, opts: { model?: string | null; validForMs?: number } = {}): Promise<Container> {
  const home = path.join(scratch, "home");
  const etc = path.join(scratch, "etc");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(etc, { recursive: true });
  const user = os.userInfo();
  fs.writeFileSync(path.join(etc, "passwd"), `root:x:0:0:root:/root:/bin/bash\n${user.username}:x:${user.uid}:${user.gid}:${user.username}:${os.homedir()}:/bin/bash\n`);
  fs.writeFileSync(path.join(etc, "group"), `root:x:0:\n${user.username}:x:${user.gid}:\n`);
  const box: Container = {
    home,
    mounts: [
      { host: path.join(etc, "passwd"), container: "/etc/passwd", readonly: true },
      { host: path.join(etc, "group"), container: "/etc/group", readonly: true },
    ],
    env: {},
    wrap: (argv) => argv,
    notes: [],
  };
  if (harness !== "omp") return box;
  const bin = Bun.which("omp");
  if (!bin) throw new Error("omp is not on PATH, so it cannot be mounted into the container");
  box.mounts.push({ host: fs.realpathSync(bin), container: `${CONTAINER_BIN}/omp`, readonly: true });
  const src = path.join(os.homedir(), ".omp");
  fs.mkdirSync(path.join(home, ".omp", "agent"), { recursive: true });
  for (const rel of ["natives", "agent/config.yml", "agent/agents"]) {
    if (fs.existsSync(path.join(src, rel))) box.mounts.push({ host: path.join(src, rel), container: path.join(src, rel), readonly: true });
  }
  const models = resolvedOmpModels();
  if (models !== null) {
    const file = path.join(scratch, "omp-models.yml");
    fs.writeFileSync(file, models, { mode: 0o600 });
    box.mounts.push({ host: file, container: path.join(src, "agent", "models.yml"), readonly: true });
  }
  const logins = await ompLogins(opts.validForMs ?? 60_000, box.notes);
  if (logins !== null) {
    fs.writeFileSync(path.join(home, LOGINS_FILE), logins, { mode: 0o600 });
    box.wrap = (argv) => ["sh", "-c", IMPORT_LOGINS, "sh", ...argv];
  }
  const provider = ompProvider(opts.model ?? null);
  if (provider && OMP_AWS_PROVIDERS.includes(provider)) box.env = await awsEnv(box.notes);
  return box;
}

/** Why a harness cannot reach its model in a container, and what to do about it. */
export interface ProbeFailure {
  reason: string;
  fix: string;
  /** Running it on this machine instead (sandbox none) would get past the problem. */
  host_works: boolean;
}

/** True when `omp models --json` output lists `model`: its exact selector, or a bare pattern that a selector contains. */
export function ompListsModel(listing: string, model: string): boolean {
  const doc = parseJson(listing);
  const models = isObj(doc) && Array.isArray(doc.models) ? doc.models.filter(isObj) : [];
  const ids = models.map((m) => (typeof m.selector === "string" ? m.selector : `${m.provider}/${m.id}`));
  if (model.includes("/")) return ids.includes(model);
  const p = model.toLowerCase();
  return ids.some((id) => id.toLowerCase().includes(p));
}

const probeCache = new Map<string, { at: number; result: ProbeFailure | null }>();
let hostListing: { at: number; text: string } | undefined;

/**
 * Checks, without a model call, that `harness` can reach `model` inside a container of
 * `image` set up as a real run sets it up: omp must list the model there (and an AWS-chain
 * provider must get credentials); a command's program must exist in the image. Null when it
 * can. Results are kept for a minute.
 */
export async function probeContainer(harness: Harness, model: string | null, image: string, command: string[] | null): Promise<ProbeFailure | null> {
  if (harness !== "omp" && harness !== "command") return null;
  const key = JSON.stringify([harness, model, image, command?.[0] ?? null]);
  const hit = probeCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.result;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bench-probe-"));
  const work = path.join(scratch, "work");
  fs.mkdirSync(work);
  let result: ProbeFailure | null = null;
  try {
    const box = await prepareContainer(harness, path.join(scratch, "box"), { model });
    const place: Place = { kind: "docker", image, workdir: work, home: box.home, mounts: box.mounts };
    let stdout = "";
    let stderr = "";
    const argv = harness === "omp" ? box.wrap(["omp", "models", "--json"]) : ["sh", "-c", 'command -v "$0"', command?.[0] ?? "sh"];
    const res = await execIn(place, {
      argv,
      cwd: work,
      env: box.env,
      timeout_ms: 120_000,
      onStdout: (c) => (stdout += c.toString("utf8")),
      onStderr: (c) => (stderr += c.toString("utf8")),
    });
    const notes = box.notes.length ? ` (${box.notes.join("; ")})` : "";
    if (harness === "command") {
      if (res.exit_code !== 0) result = { reason: `"${command?.[0]}" is not in the image ${image}`, fix: "use an image that has it (image:)", host_works: true };
    } else if (res.exit_code !== 0) {
      result = { reason: `omp failed in the container (exit ${res.exit_code}): ${lastLine(stderr) || "no output"}${notes}`, fix: "check the image (bench sandbox build)", host_works: true };
    } else if (model && !ompListsModel(stdout, model)) {
      if (!hostListing || Date.now() - hostListing.at > 60_000) hostListing = { at: Date.now(), text: (await capture(["omp", "models", "--json"], 60_000)).stdout };
      const provider = ompProvider(model) ?? "<provider>";
      result = ompListsModel(hostListing.text, model)
        ? { reason: `omp lists it on this machine but not in the container, so the ${provider} login does not reach the container${notes}`, fix: `log in again on this machine (omp login ${provider})`, host_works: true }
        : { reason: "omp does not list it on this machine either", fix: "use a model id from `bench models omp`", host_works: false };
    } else if (OMP_AWS_PROVIDERS.includes(ompProvider(model) ?? "") && !box.env.AWS_ACCESS_KEY_ID) {
      result = { reason: `it needs AWS credentials, and none reach the container${notes}`, fix: "make `aws configure export-credentials` work on this machine", host_works: true };
    }
  } catch (e) {
    result = { reason: (e as Error).message, fix: "check Docker and the image", host_works: true };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  probeCache.set(key, { at: Date.now(), result });
  return result;
}
