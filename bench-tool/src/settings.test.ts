import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { UserError } from "./config";
import { readRootConfig } from "./root";
import { DEFAULT_RETENTION_DAYS, MIN_SHARE, RETENTION, effectiveRetention, readSettings, setYamlSetting, settingsFile, writeProjectSetting, writeSettings } from "./settings";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-settings-test-")));
const saved = process.env.BENCH_CONFIG_DIR;

beforeAll(() => {
  process.env.BENCH_CONFIG_DIR = path.join(tmp, "config");
});

afterAll(() => {
  if (saved === undefined) delete process.env.BENCH_CONFIG_DIR;
  else process.env.BENCH_CONFIG_DIR = saved;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("global settings.json", () => {
  test("defaults to 7 days without a file, sits beside projects.json, and keeps null", () => {
    expect(readSettings()).toEqual({ log_retention_days: DEFAULT_RETENTION_DAYS });
    expect(settingsFile()).toBe(path.join(tmp, "config", "settings.json"));
    writeSettings({ log_retention_days: 3 });
    expect(readSettings()).toEqual({ log_retention_days: 3 });
    writeSettings({ log_retention_days: null });
    expect(readSettings()).toEqual({ log_retention_days: null });
    expect(JSON.parse(fs.readFileSync(settingsFile(), "utf8"))).toEqual({ log_retention_days: null });
  });

  test("refuses days that are not whole numbers of at least 1", () => {
    for (const bad of [0, -1, 1.5, "7"]) expect(() => writeSettings({ log_retention_days: bad as number })).toThrow(UserError);
    fs.writeFileSync(settingsFile(), JSON.stringify({ log_retention_days: "x" }));
    expect(() => readSettings()).toThrow(/log_retention_days/);
    writeSettings({ log_retention_days: 7 });
  });

  test("the project override wins when the key is there, null included", () => {
    expect(effectiveRetention({}, { log_retention_days: 7 })).toBe(7);
    expect(effectiveRetention({ retention_days: 2 }, { log_retention_days: 7 })).toBe(2);
    expect(effectiveRetention({ retention_days: null }, { log_retention_days: 7 })).toBeNull();
    expect(effectiveRetention({}, { log_retention_days: null })).toBeNull();
  });
});

describe("bench.yaml logs.retention_days", () => {
  const base = "# The root.\nname: b   # shown\nresults: experiment-runs\n";

  test("adds the key at the end and keeps every other line", () => {
    expect(setYamlSetting(base, RETENTION, 5)).toBe(`${base}logs:\n  retention_days: 5\n`);
    expect(setYamlSetting("name: b", RETENTION, null)).toBe("name: b\nlogs:\n  retention_days: null\n");
    expect(setYamlSetting(base, RETENTION, undefined)).toBe(base);
  });

  test("edits a block mapping in place, comment and indent kept, and removes it", () => {
    const text = `${base}logs:\n    # how long\n    retention_days: 3   # days\nimage: x\n`;
    expect(setYamlSetting(text, RETENTION, 10)).toBe(`${base}logs:\n    # how long\n    retention_days: 10   # days\nimage: x\n`);
    expect(setYamlSetting(text, RETENTION, undefined)).toBe(`${base}image: x\n`);
    expect(setYamlSetting(`${base}logs:\n\n# next\nimage: x\n`, RETENTION, 4)).toBe(`${base}logs:\n  retention_days: 4\n\n# next\nimage: x\n`);
  });

  test("rewrites a flow mapping on the logs line", () => {
    expect(setYamlSetting("logs: { retention_days: 3 } # c\nname: b\n", RETENTION, null)).toBe("logs: { retention_days: null } # c\nname: b\n");
    expect(setYamlSetting("logs: { retention_days: 3 }\nname: b\n", RETENTION, undefined)).toBe("name: b\n");
  });

  test("writeProjectSetting round-trips the retention through readRootConfig", () => {
    const dir = path.join(tmp, "root");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "bench.yaml"), base);
    expect(readRootConfig(dir).retention_days).toBeUndefined();
    expect(writeProjectSetting(dir, RETENTION, 14).retention_days).toBe(14);
    expect(fs.readFileSync(path.join(dir, "bench.yaml"), "utf8")).toBe(`${base}logs:\n  retention_days: 14\n`);
    expect(writeProjectSetting(dir, RETENTION, null).retention_days).toBeNull();
    expect(writeProjectSetting(dir, RETENTION, undefined).retention_days).toBeUndefined();
    expect(fs.readFileSync(path.join(dir, "bench.yaml"), "utf8")).toBe(base);
    expect(() => writeProjectSetting(dir, RETENTION, 0)).toThrow(UserError);
    expect(readRootConfig(dir).name).toBe("b");
  });

  test("bench.yaml refuses bad logs settings", () => {
    const dir = path.join(tmp, "bad");
    fs.mkdirSync(dir, { recursive: true });
    for (const bad of ["logs:\n  retention_days: 0\n", "logs:\n  keep: 1\n", "logs: 3\n"]) {
      fs.writeFileSync(path.join(dir, "bench.yaml"), bad);
      expect(() => readRootConfig(dir)).toThrow(UserError);
    }
  });

  test("standings.min_share sits beside the retention, keeps it, and is checked", () => {
    const dir = path.join(tmp, "share");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "bench.yaml"), `${base}logs:\n  retention_days: 3\n`);
    expect(readRootConfig(dir).min_share).toBeUndefined();
    const cfg = writeProjectSetting(dir, MIN_SHARE, 0.3);
    expect([cfg.min_share, cfg.retention_days]).toEqual([0.3, 3]);
    expect(fs.readFileSync(path.join(dir, "bench.yaml"), "utf8")).toBe(`${base}logs:\n  retention_days: 3\nstandings:\n  min_share: 0.3\n`);
    expect(() => writeProjectSetting(dir, MIN_SHARE, 1.5)).toThrow(UserError);
    expect(writeProjectSetting(dir, MIN_SHARE, undefined).min_share).toBeUndefined();
    for (const bad of ["standings:\n  min_share: 0\n", "standings:\n  min_share: 2\n", "standings:\n  other: 1\n"]) {
      fs.writeFileSync(path.join(dir, "bench.yaml"), bad);
      expect(() => readRootConfig(dir)).toThrow(UserError);
    }
  });
});
