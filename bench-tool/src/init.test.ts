import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOOL_DIR } from "./config";
import { MODEL_PLACEHOLDER, initDir, initRoot } from "./init";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-init-test-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const CLI = path.join(TOOL_DIR, "src", "cli.ts");

/** The CLI with a project list of its own; `extra` overrides the environment, such as HOME. */
function bench(args: string[], cwd: string, extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, BENCH_CONFIG_DIR: path.join(tmp, "config"), ...extra };
  delete env.BENCH_ROOT;
  const r = Bun.spawnSync([process.execPath, CLI, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}` };
}

describe("bench init", () => {
  test("a missing or empty folder, or one named benchmarks, is the root; any other gets benchmarks/", () => {
    fs.mkdirSync(path.join(tmp, "empty"));
    fs.mkdirSync(path.join(tmp, "proj", "benchmarks"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "proj", "main.py"), "");
    fs.writeFileSync(path.join(tmp, "proj", "benchmarks", "notes.md"), "");
    expect(initDir(path.join(tmp, "missing"))).toBe(path.join(tmp, "missing"));
    expect(initDir(path.join(tmp, "empty"))).toBe(path.join(tmp, "empty"));
    expect(initDir(path.join(tmp, "proj"))).toBe(path.join(tmp, "proj", "benchmarks"));
    expect(initDir(path.join(tmp, "proj", "benchmarks"))).toBe(path.join(tmp, "proj", "benchmarks"));
  });

  test("writes the root files and the sample benchmark; refuses an existing bench.yaml without --force", () => {
    const dir = path.join(tmp, "fresh");
    const r = initRoot(dir, { name: "fresh", model: MODEL_PLACEHOLDER });
    expect(r.kept).toEqual([]);
    for (const f of ["bench.yaml", "README.md", ".gitignore", "results/.gitkeep", "experiments/example.yaml", "example/easy/hello-fix/rubric.md", "example/easy/hello-fix/reference/textstats.py"]) {
      expect(fs.existsSync(path.join(dir, f))).toBe(true);
    }
    expect(fs.readFileSync(path.join(dir, "experiments", "example.yaml"), "utf8")).toContain(`model: "${MODEL_PLACEHOLDER}"`);
    fs.writeFileSync(path.join(dir, "README.md"), "mine");
    expect(() => initRoot(dir, { name: "again", model: MODEL_PLACEHOLDER })).toThrow("exists; pass --force");
    const forced = initRoot(dir, { name: "again", model: MODEL_PLACEHOLDER, force: true });
    expect(forced.written).toEqual(["bench.yaml"]);
    expect(forced.kept).toContain("README.md");
    expect(fs.readFileSync(path.join(dir, "README.md"), "utf8")).toBe("mine");
    expect(fs.readFileSync(path.join(dir, "bench.yaml"), "utf8")).toContain('name: "again"');
  });

  test("into an existing project: benchmarks/ is found from the project, and validate and check pass", () => {
    const proj = path.join(tmp, "app");
    fs.mkdirSync(path.join(proj, "src"), { recursive: true });
    fs.writeFileSync(path.join(proj, "src", "main.py"), "");
    const init = bench(["init"], proj);
    expect(init.out).toContain("next steps");
    expect(init.code).toBe(0);
    expect(fs.readFileSync(path.join(proj, "benchmarks", "bench.yaml"), "utf8")).toContain('name: "app"');
    expect(bench(["init"], proj).code).toBe(1);

    // From the project root and from inside the sample benchmark: the same root.
    const list = bench(["list", "--json"], path.join(proj, "src"));
    expect(JSON.parse(list.out).benchmarks.map((b: { id: string }) => b.id)).toEqual(["example/easy/hello-fix"]);
    const validate = bench(["validate", "example/easy/hello-fix"], path.join(proj, "benchmarks", "example"));
    expect(validate.out).toContain("start: 1/2 checks pass");
    expect(validate.out).toContain("reference: 2/2 checks pass");
    expect(validate.code).toBe(0);
    const check = bench(["check", "experiments/example.yaml"], path.join(proj, "benchmarks"));
    expect(check.out).toContain("✓ experiments/example.yaml: 1 test, 1 run selected");
    expect(check.code).toBe(0);
  }, 120_000);

  test("init lists the new root in the bench UI; projects lists and removes it, and add finds it from inside", () => {
    const home = path.join(tmp, "home");
    const env = { HOME: home };
    fs.mkdirSync(path.join(home, "work"), { recursive: true });
    const init = bench(["init", "work", "--name", "My Work"], home, env);
    expect(init.code).toBe(0);
    expect(init.out).toContain('listed in the bench UI as "my-work"');
    const list = JSON.parse(bench(["projects", "--json"], home, env).out);
    expect(list.projects).toEqual([{ id: "my-work", name: "My Work", path: path.join(home, "work"), status: "ok", problem: null }]);
    expect(bench(["projects", "add"], path.join(home, "work", "example", "easy"), env).out).toContain('already listed: "my-work"');
    const removed = bench(["projects", "remove", "my-work"], home, env);
    expect(removed.out).toContain("its files in");
    expect(fs.existsSync(path.join(home, "work", "bench.yaml"))).toBe(true);
    expect(bench(["projects", "add", "work", "--name", "again"], home, env).out).toContain('added "again"');
    // Outside the home folder, init still works and says why the root is not listed.
    const outside = bench(["init", path.join(tmp, "outside")], tmp, env);
    expect(outside.code).toBe(0);
    expect(outside.out).toContain("not listed in the bench UI");
  }, 60_000);
});
