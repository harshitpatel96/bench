import { afterAll, describe, expect, test } from "bun:test";
import { lingerNote, plistText, serviceCommands, serviceFile, unitText } from "./service";
import { probeUi, uiAddress } from "./uiclient";

const spec = { bun: "/opt/bun/bin/bun", cli: "/home/me/my tools/bench-tool/src/cli.ts", port: 7420, path: "/usr/bin:/home/me/.local/bin:/bin", home: "/home/me" };

describe("the user service", () => {
  test("the systemd unit runs bench ui in the foreground with the recorded PATH and HOME, and leaves runs alive", () => {
    const unit = unitText(spec);
    expect(unit).toContain('ExecStart=/opt/bun/bin/bun "/home/me/my tools/bench-tool/src/cli.ts" ui --foreground --port 7420\n');
    expect(unit).toContain("Environment=PATH=/usr/bin:/home/me/.local/bin:/bin\n");
    expect(unit).toContain("Environment=HOME=/home/me\n");
    expect(unit).toContain("Restart=on-failure\n");
    expect(unit).toContain("KillMode=process\n");
    expect(unit).toContain("WantedBy=default.target\n");
    expect(unitText({ ...spec, path: "/a b:/100%" })).toContain('Environment="PATH=/a b:/100%%"\n');
  });

  test("the launchd plist keeps the service alive, logs to ~/Library/Logs, and escapes its strings", () => {
    const plist = plistText({ ...spec, path: "/usr/bin:/a&b" });
    expect(plist).toContain("<string>dev.bench.ui</string>");
    expect(plist).toContain("<string>/opt/bun/bin/bun</string>\n    <string>/home/me/my tools/bench-tool/src/cli.ts</string>\n    <string>ui</string>\n    <string>--foreground</string>\n    <string>--port</string>\n    <string>7420</string>");
    expect(plist).toContain("<key>PATH</key>\n    <string>/usr/bin:/a&amp;b</string>");
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
    expect(plist).toContain("<key>AbandonProcessGroup</key>\n  <true/>");
    expect(plist).toContain("<string>/home/me/Library/Logs/bench-ui.log</string>");
  });

  test("files and commands per platform", () => {
    expect(serviceFile("linux", "/home/me")).toBe("/home/me/.config/systemd/user/bench-ui.service");
    expect(serviceFile("darwin", "/Users/me")).toBe("/Users/me/Library/LaunchAgents/dev.bench.ui.plist");
    const opts = { uid: 501, file: "/Users/me/Library/LaunchAgents/dev.bench.ui.plist", home: "/Users/me" };
    expect(serviceCommands("linux", "install", opts).map((c) => c.argv.join(" "))).toEqual(["systemctl --user daemon-reload", "systemctl --user enable bench-ui", "systemctl --user restart bench-ui"]);
    expect(serviceCommands("linux", "logs", opts)[0].argv).toEqual(["journalctl", "--user", "-u", "bench-ui", "-n", "200", "--no-pager"]);
    expect(serviceCommands("darwin", "install", opts).map((c) => c.argv.join(" "))).toEqual(["launchctl bootout gui/501/dev.bench.ui", `launchctl bootstrap gui/501 ${opts.file}`]);
    expect(serviceCommands("darwin", "restart", opts)[0].argv).toEqual(["launchctl", "kickstart", "-k", "gui/501/dev.bench.ui"]);
    expect(serviceCommands("darwin", "logs", opts)[0].argv).toEqual(["tail", "-n", "200", "/Users/me/Library/Logs/bench-ui.log"]);
  });

  test("status says when lingering is off", () => {
    expect(lingerNote("Linger=yes\n", "me")).toBeNull();
    expect(lingerNote("Linger=no\n", "me")).toContain("loginctl enable-linger me");
    expect(lingerNote("", "me")).toContain("lingering is off");
  });
});

describe("bench ui, step 1", () => {
  const bench = Bun.serve({ port: 7462, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true, service: "bench-ui", version: "9.9.9" }) });
  const other = Bun.serve({ port: 7463, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true }) });
  afterAll(() => {
    bench.stop(true);
    other.stop(true);
  });

  test("finds a bench UI on the port, and nothing else", async () => {
    expect(await probeUi(7462)).toEqual({ ok: true, service: "bench-ui", version: "9.9.9" });
    expect(await probeUi(7463)).toBeNull();
    // A port that was free a moment ago: nothing answers there.
    const gone = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
    const free = gone.port!;
    gone.stop(true);
    expect(await probeUi(free, 300)).toBeNull();
  });

  test("its address: this project's page when the root is listed, else the Projects page with the hint", () => {
    const root = { dir: "/home/me/evals", name: "evals", results: "results", experiments: "experiments", image: null, file: "/home/me/evals/bench.yaml", found: "walk" as const };
    const list = [{ id: "my-evals", name: "evals", path: "/home/me/evals" }];
    expect(uiAddress("http://127.0.0.1:7420/", root, list)).toEqual({ url: "http://127.0.0.1:7420/p/my-evals/", hint: null });
    expect(uiAddress("http://127.0.0.1:7420/", root, [])).toEqual({ url: "http://127.0.0.1:7420/", hint: 'bench: this project is not in the bench UI; run "bench projects add" to list it' });
    expect(uiAddress("http://127.0.0.1:7420/", { ...root, found: "fallback" }, list)).toEqual({ url: "http://127.0.0.1:7420/", hint: null });
    expect(uiAddress("http://127.0.0.1:7420/", null, list)).toEqual({ url: "http://127.0.0.1:7420/", hint: null });
  });
});
