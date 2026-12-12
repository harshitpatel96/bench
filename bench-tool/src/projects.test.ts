import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addProblems, addProject, configDir, projectId, projectStatus, projectsFile, readProjects, removeProject, rootAt } from "./projects";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-projects-test-")));
const home = path.join(tmp, "home");
const saved = { HOME: process.env.HOME, BENCH_CONFIG_DIR: process.env.BENCH_CONFIG_DIR, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };

function root(rel: string, yaml = ""): string {
  const dir = path.join(home, rel);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "bench.yaml"), yaml);
  return dir;
}

beforeAll(() => {
  process.env.HOME = home;
  process.env.BENCH_CONFIG_DIR = path.join(tmp, "config");
  fs.mkdirSync(home, { recursive: true });
});

afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("the project list", () => {
  test("lives in $BENCH_CONFIG_DIR, else $XDG_CONFIG_HOME/bench, else ~/.config/bench", () => {
    expect(projectsFile()).toBe(path.join(tmp, "config", "projects.json"));
    delete process.env.BENCH_CONFIG_DIR;
    process.env.XDG_CONFIG_HOME = path.join(tmp, "xdg");
    expect(configDir()).toBe(path.join(tmp, "xdg", "bench"));
    delete process.env.XDG_CONFIG_HOME;
    expect(configDir()).toBe(path.join(home, ".config", "bench"));
    process.env.BENCH_CONFIG_DIR = path.join(tmp, "config");
  });

  test("ids: the name made URL-safe, with -2, -3 on a collision", () => {
    expect(projectId("My Evals!", [])).toBe("my-evals");
    expect(projectId("--", [])).toBe("project");
    expect(projectId("Evals", ["evals"])).toBe("evals-2");
    expect(projectId("evals", ["evals", "evals-2"])).toBe("evals-3");
  });

  test("add takes the bench.yaml name by default, returns a listed root as it is, and writes atomically", () => {
    expect(readProjects()).toEqual([]);
    const a = root("a", "name: Alpha\n");
    const b = root("b", "name: alpha\n");
    expect(addProject(a)).toEqual({ project: { id: "alpha", name: "Alpha", path: a }, added: true });
    expect(addProject(b).project.id).toBe("alpha-2");
    expect(addProject(path.join(a, "."), "Other name")).toEqual({ project: { id: "alpha", name: "Alpha", path: a }, added: false });
    expect(readProjects().map((p) => p.id)).toEqual(["alpha", "alpha-2"]);
    expect(fs.readdirSync(path.join(tmp, "config"))).toEqual(["projects.json"]);
  });

  test("guards: absolute, exists (or its parent, for init), inside home, not inside or containing a listed project", () => {
    const list = readProjects();
    expect(addProblems("relative", list)).toEqual(["relative is not an absolute path"]);
    expect(addProblems(path.join(home, "nope"), list)).toEqual([`${path.join(home, "nope")} does not exist`]);
    expect(addProblems(path.join(home, "nope"), list, { planned: true })).toEqual([]);
    expect(addProblems(path.join(home, "nope", "deeper"), list, { planned: true })).toEqual([`neither ${path.join(home, "nope", "deeper")} nor its parent folder exists`]);
    expect(addProblems(tmp, list)[0]).toContain("is not inside the home folder");
    const inner = root("a/inner");
    expect(addProblems(inner, list)).toEqual([`${inner} is inside the listed project "Alpha" (${path.join(home, "a")})`]);
    const outer = path.join(home, "outer");
    root("outer/c", "name: c\n");
    addProject(path.join(outer, "c"));
    fs.writeFileSync(path.join(outer, "bench.yaml"), "");
    expect(addProblems(outer, readProjects())).toEqual([`${outer} contains the listed project "c" (${path.join(outer, "c")})`]);
    expect(() => addProject(outer)).toThrow("contains the listed project");
  });

  test("a symlink to a listed root is that root", () => {
    fs.symlinkSync(path.join(home, "a"), path.join(home, "link"));
    expect(addProject(path.join(home, "link")).added).toBe(false);
    expect(rootAt(path.join(home, "link"))).toBe(path.join(home, "a"));
  });

  test("status: ok, missing folder, invalid bench.yaml; remove keeps the files", () => {
    expect(projectStatus({ id: "a", name: "a", path: path.join(home, "a") })).toEqual({ status: "ok", problem: null });
    expect(projectStatus({ id: "x", name: "x", path: path.join(home, "gone") }).status).toBe("missing");
    fs.writeFileSync(path.join(home, "b", "bench.yaml"), "colour: red\n");
    expect(projectStatus({ id: "b", name: "b", path: path.join(home, "b") })).toMatchObject({ status: "invalid" });
    fs.rmSync(path.join(home, "b", "bench.yaml"));
    expect(projectStatus({ id: "b", name: "b", path: path.join(home, "b") })).toEqual({ status: "invalid", problem: `${path.join(home, "b")} has no bench.yaml` });
    expect(removeProject("alpha-2").path).toBe(path.join(home, "b"));
    expect(fs.existsSync(path.join(home, "b"))).toBe(true);
    expect(() => removeProject("alpha-2")).toThrow('no project "alpha-2"');
  });
});
