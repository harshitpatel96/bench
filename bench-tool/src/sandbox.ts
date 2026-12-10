// Runs commands on this machine or in a Docker container, each in its own process group,
// with timeouts and cancellation. Also the per-harness mounts for `sandbox: docker`, and
// `bench sandbox build`.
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

let dockerState: boolean | undefined;

/** True when the docker CLI can reach a daemon. Checked once per process. */
export function dockerAvailable(): boolean {
  dockerState ??= spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], { stdio: "ignore", timeout: 15_000 }).status === 0;
  return dockerState;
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

/**
 * Prepares `scratch` (a fresh folder outside the work folder) for one container: a writable
 * home, passwd and group entries for this user, and the read-only mounts of `harness`'s CLI
 * and config. Returns the mounts besides /work and the home.
 *
 * omp: the binary at /opt/bench/bin/omp; ~/.omp/agent/config.yml, ~/.omp/agent/agents/, and
 * ~/.omp/natives/ read-only at their own paths; models.yml with its keys resolved, read-only.
 * Everything else omp writes (agent.db, logs, caches) lands in the scratch home. Sessions,
 * memory, skills, MCP servers, and the rest of ~/.omp stay out of the container.
 */
export function prepareContainer(harness: Harness | null, scratch: string): { home: string; mounts: Mount[] } {
  const home = path.join(scratch, "home");
  const etc = path.join(scratch, "etc");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(etc, { recursive: true });
  const user = os.userInfo();
  fs.writeFileSync(path.join(etc, "passwd"), `root:x:0:0:root:/root:/bin/bash\n${user.username}:x:${user.uid}:${user.gid}:${user.username}:${os.homedir()}:/bin/bash\n`);
  fs.writeFileSync(path.join(etc, "group"), `root:x:0:\n${user.username}:x:${user.gid}:\n`);
  const mounts: Mount[] = [
    { host: path.join(etc, "passwd"), container: "/etc/passwd", readonly: true },
    { host: path.join(etc, "group"), container: "/etc/group", readonly: true },
  ];
  if (harness === "omp") {
    const bin = Bun.which("omp");
    if (!bin) throw new Error("omp is not on PATH, so it cannot be mounted into the container");
    mounts.push({ host: fs.realpathSync(bin), container: `${CONTAINER_BIN}/omp`, readonly: true });
    const src = path.join(os.homedir(), ".omp");
    fs.mkdirSync(path.join(home, ".omp", "agent"), { recursive: true });
    for (const rel of ["natives", "agent/config.yml", "agent/agents"]) {
      if (fs.existsSync(path.join(src, rel))) mounts.push({ host: path.join(src, rel), container: path.join(src, rel), readonly: true });
    }
    const models = resolvedOmpModels();
    if (models !== null) {
      const file = path.join(scratch, "omp-models.yml");
      fs.writeFileSync(file, models, { mode: 0o600 });
      mounts.push({ host: file, container: path.join(src, "agent", "models.yml"), readonly: true });
    }
  }
  return { home, mounts };
}
