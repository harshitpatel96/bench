// The project list of the central bench UI: projects.json in the bench config folder. Each entry
// names one benchmarks root. The CLI (`bench projects`, `bench init`) and the UI's Add and Remove
// share this code. Writes go to a temporary file renamed into place.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isObj } from "./catalog";
import { UserError } from "./config";
import { ROOT_FILE, findRoot, readRootConfig } from "./root";

export interface Project {
  id: string;
  name: string;
  /** The benchmarks root: the absolute, real folder that holds bench.yaml. */
  path: string;
}

export type ProjectStatus = "ok" | "missing" | "invalid";

/** `$HOME` as it is now (os.homedir() keeps the value the process started with), else the account's home. */
export function homeDir(): string {
  return process.env.HOME || os.homedir();
}

/** `$BENCH_CONFIG_DIR`, else `$XDG_CONFIG_HOME/bench`, else `~/.config/bench`, on Linux and macOS alike. */
export function configDir(): string {
  if (process.env.BENCH_CONFIG_DIR) return path.resolve(process.env.BENCH_CONFIG_DIR);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(homeDir(), ".config"), "bench");
}

export function projectsFile(): string {
  return path.join(configDir(), "projects.json");
}

function isProject(v: unknown): v is Project {
  return isObj(v) && typeof v.id === "string" && typeof v.name === "string" && typeof v.path === "string";
}

/** The listed projects; none when projects.json does not exist. Throws a UserError when it cannot be read. */
export function readProjects(): Project[] {
  const file = projectsFile();
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new UserError(`cannot read ${file}: ${(e as Error).message}`);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new UserError(`${file} is not valid JSON: ${(e as Error).message}`);
  }
  const list = isObj(doc) ? doc.projects : undefined;
  if (!Array.isArray(list) || !list.every(isProject)) throw new UserError(`${file} must be { "projects": [{ "id", "name", "path" }, ...] }`);
  return list.map(({ id, name, path: p }) => ({ id, name, path: p }));
}

export function writeProjects(list: Project[]): void {
  const file = projectsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ projects: list }, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/** The name made URL-safe: lowercase `[a-z0-9-]`; on a collision with `taken`, `-2`, `-3`, ... */
export function projectId(name: string, taken: Iterable<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** `ok`, `missing` (no folder), or `invalid` (no bench.yaml, or one with problems), with the problem. */
export function projectStatus(p: Project): { status: ProjectStatus; problem: string | null } {
  if (!fs.statSync(p.path, { throwIfNoEntry: false })?.isDirectory()) return { status: "missing", problem: `${p.path} does not exist` };
  if (!fs.existsSync(path.join(p.path, ROOT_FILE))) return { status: "invalid", problem: `${p.path} has no ${ROOT_FILE}` };
  try {
    readRootConfig(p.path);
  } catch (e) {
    return { status: "invalid", problem: (e as Error).message };
  }
  return { status: "ok", problem: null };
}

/** `~` and `~/…` become the home folder. */
export function expandHome(p: string): string {
  return p === "~" ? homeDir() : p.startsWith("~/") ? path.join(homeDir(), p.slice(2)) : p;
}

function inside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** The real path of `p`; for a folder that does not exist yet, its parent's real path joined with its name. */
function realOrPlanned(p: string): string | null {
  try {
    return fs.realpathSync(p);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(p)), path.basename(p));
    } catch {
      return null;
    }
  }
}

/**
 * Why `dir` cannot be added, or [] when it can: absolute, exists (with `planned`, for init: its
 * parent exists), inside the home folder after realpath, and neither inside nor containing a
 * listed project. A folder that is already listed is fine: adding returns that project.
 */
export function addProblems(dir: string, list: Project[], opts: { planned?: boolean } = {}): string[] {
  if (!path.isAbsolute(dir)) return [`${dir} is not an absolute path`];
  const exists = fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;
  if (!exists && !(opts.planned && fs.statSync(path.dirname(dir), { throwIfNoEntry: false })?.isDirectory())) {
    return [opts.planned ? `neither ${dir} nor its parent folder exists` : `${dir} does not exist`];
  }
  const real = realOrPlanned(dir)!;
  const home = fs.realpathSync(homeDir());
  const out: string[] = [];
  if (!inside(real, home) || real === home) out.push(`${real} is not inside the home folder ${home}`);
  for (const p of list) {
    if (p.path === real) return out;
    if (inside(real, p.path)) out.push(`${real} is inside the listed project "${p.name}" (${p.path})`);
    else if (inside(p.path, real)) out.push(`${real} contains the listed project "${p.name}" (${p.path})`);
  }
  return out;
}

/** The root found at or above `start` (bench.yaml there or in its benchmarks/ child), or null; never the bench-tool fallback. */
export function rootAt(start: string): string | null {
  const found = findRoot(start, {});
  return found.found === "walk" ? fs.realpathSync(found.dir) : null;
}

/** The listed project whose root is `dir` (compared after realpath), or null. */
export function listedAt(dir: string, list = readProjects()): Project | null {
  const real = realOrPlanned(dir);
  return list.find((p) => p.path === real) ?? null;
}

/**
 * Adds the root at `root` (a folder with bench.yaml) under `name`, default its bench.yaml name.
 * Returns the listed project when it is already there. Throws a UserError naming every guard that fails.
 */
export function addProject(root: string, name?: string): { project: Project; added: boolean } {
  const list = readProjects();
  const problems = addProblems(root, list);
  if (problems.length) throw new UserError(`cannot add ${root}:\n  ${problems.join("\n  ")}`);
  const real = fs.realpathSync(root);
  const hit = list.find((p) => p.path === real);
  if (hit) return { project: hit, added: false };
  if (!fs.existsSync(path.join(real, ROOT_FILE))) throw new UserError(`${real} has no ${ROOT_FILE}; run "bench init" there first`);
  const shown = name?.trim() || readRootConfig(real).name;
  const project = { id: projectId(shown, list.map((p) => p.id)), name: shown, path: real };
  writeProjects([...list, project]);
  return { project, added: true };
}

/** Takes a project off the list; never touches its files. Throws a UserError for an unknown id. */
export function removeProject(id: string): Project {
  const list = readProjects();
  const hit = list.find((p) => p.id === id);
  if (!hit) throw new UserError(`no project "${id}"${list.length ? ` (listed: ${list.map((p) => p.id).join(", ")})` : "; the list is empty"}`);
  writeProjects(list.filter((p) => p !== hit));
  return hit;
}
