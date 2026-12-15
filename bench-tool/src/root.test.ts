import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Problems, loadCatalog } from "./catalog";
import { TOOL_DIR } from "./config";
import { findRoot, parseRootConfig, readRootConfig } from "./root";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-root-test-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function write(file: string, text = ""): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

describe("finding the root", () => {
  write(path.join(tmp, "walk", "bench.yaml"), "name: walk\n");
  fs.mkdirSync(path.join(tmp, "walk", "a", "b"), { recursive: true });
  write(path.join(tmp, "walk", "a", "inner", "bench.yaml"));
  fs.mkdirSync(path.join(tmp, "walk", "a", "inner", "deep"), { recursive: true });
  write(path.join(tmp, "project", "benchmarks", "bench.yaml"));
  fs.mkdirSync(path.join(tmp, "project", "src"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "nowhere"), { recursive: true });

  test("$BENCH_ROOT wins over a bench.yaml above the working folder", () => {
    expect(findRoot(path.join(tmp, "walk", "a"), { BENCH_ROOT: path.join(tmp, "project") })).toEqual({ dir: path.join(tmp, "project"), found: "env" });
  });

  test("walks up to the nearest folder with bench.yaml", () => {
    expect(findRoot(path.join(tmp, "walk", "a", "b"), {})).toEqual({ dir: path.join(tmp, "walk"), found: "walk" });
    expect(findRoot(path.join(tmp, "walk", "a", "inner", "deep"), {})).toEqual({ dir: path.join(tmp, "walk", "a", "inner"), found: "walk" });
  });

  test("a folder whose benchmarks/ child has bench.yaml finds that child", () => {
    expect(findRoot(path.join(tmp, "project"), {})).toEqual({ dir: path.join(tmp, "project", "benchmarks"), found: "walk" });
    expect(findRoot(path.join(tmp, "project", "src"), {})).toEqual({ dir: path.join(tmp, "project", "benchmarks"), found: "walk" });
  });

  test("without one, the parent of bench-tool", () => {
    expect(findRoot(path.join(tmp, "nowhere"), {})).toEqual({ dir: path.resolve(TOOL_DIR, ".."), found: "fallback" });
  });
});

describe("bench.yaml", () => {
  test("defaults: the folder name, results/, experiments/, no image", () => {
    const p = new Problems();
    expect(parseRootConfig("", "/x/my-evals", p)).toEqual({ dir: "/x/my-evals", name: "my-evals", results: "results", experiments: "experiments", image: null, file: "/x/my-evals/bench.yaml" });
    expect(p.list).toEqual([]);
  });

  test("is checked strictly", () => {
    const p = new Problems();
    parseRootConfig("name: [a]\nresults: ../out\nexperiments: .hidden\nimage: img:1\ncolour: red\n", "/x", p);
    expect(p.list).toEqual([
      'top level: unknown key "colour" (known: name, results, experiments, image, logs, standings)',
      'results: "../out" must be one folder name inside the root, not a path or a hidden folder',
      'experiments: ".hidden" must be one folder name inside the root, not a path or a hidden folder',
      "name: must be a string",
    ]);
    const same = new Problems();
    parseRootConfig("results: runs\nexperiments: runs\n", "/x", same);
    expect(same.list).toEqual(['experiments: must differ from results ("runs")']);
  });

  test("a root without bench.yaml keeps the old layout; a bad one throws with every problem", () => {
    fs.mkdirSync(path.join(tmp, "legacy"), { recursive: true });
    expect(readRootConfig(path.join(tmp, "legacy"))).toMatchObject({ results: "experiment-runs", experiments: "experiments", file: null });
    write(path.join(tmp, "bad", "bench.yaml"), "result: x\n");
    expect(() => readRootConfig(path.join(tmp, "bad"))).toThrow('unknown key "result"');
  });

  test("the results and experiments folders, dot-folders, and bench-tool are not areas", () => {
    const r = path.join(tmp, "areas");
    write(path.join(r, "bench.yaml"), "results: out\nexperiments: exps\nimage: my-image:1\n");
    for (const d of ["out/e/x", "exps/x/y", ".cache/a/b", "bench-tool/src/x", "node_modules/a/b"]) fs.mkdirSync(path.join(r, d), { recursive: true });
    fs.mkdirSync(path.join(r, "coding", "easy"), { recursive: true });
    const c = loadCatalog(r);
    expect(c.errors).toEqual([]);
    expect(c.image).toBe("my-image:1");
  });
});
