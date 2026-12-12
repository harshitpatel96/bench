// `bench service`: the central bench UI as a user service, a systemd user unit on Linux and a
// launchd agent on macOS. The unit and plist text and the commands come from pure functions, so
// tests check them without installing anything.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOOL_DIR, UserError } from "./config";

export const SERVICE_PORT = 7420;
export const UNIT_NAME = "bench-ui";
export const PLIST_LABEL = "dev.bench.ui";

export type Platform = "linux" | "darwin";
export type ServiceAction = "install" | "uninstall" | "start" | "stop" | "restart" | "status" | "logs";
export const SERVICE_ACTIONS: readonly ServiceAction[] = ["install", "uninstall", "start", "stop", "restart", "status", "logs"];

export interface ServiceSpec {
  /** Absolute path of bun. */
  bun: string;
  /** Absolute path of cli.ts. */
  cli: string;
  port: number;
  /** The PATH and HOME of the shell that ran install: systemd and launchd start services with a bare PATH. */
  path: string;
  home: string;
}

/** The spec of this machine: this bun, this cli.ts, and the current PATH and HOME. */
export function currentSpec(): ServiceSpec {
  return { bun: process.execPath, cli: path.join(TOOL_DIR, "src", "cli.ts"), port: SERVICE_PORT, path: process.env.PATH ?? "", home: os.homedir() };
}

export function servicePlatform(p: string = process.platform): Platform {
  if (p === "linux" || p === "darwin") return p;
  throw new UserError(`bench service supports Linux (systemd) and macOS (launchd), not ${p}`);
}

/** Where the unit or plist goes. */
export function serviceFile(platform: Platform, home: string): string {
  return platform === "linux" ? path.join(home, ".config", "systemd", "user", `${UNIT_NAME}.service`) : path.join(home, "Library", "LaunchAgents", `${PLIST_LABEL}.plist`);
}

export function launchdLog(home: string): string {
  return path.join(home, "Library", "Logs", "bench-ui.log");
}

/** A systemd value: `%` doubled, and double quotes around anything with a space, quote, or backslash. */
function systemdQuote(v: string): string {
  const s = v.replaceAll("%", "%%");
  return /[\s"\\]/.test(s) ? `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"` : s;
}

/** The systemd user unit. KillMode=process: runs started from the UI live in the unit's cgroup and must outlive a restart. */
export function unitText(s: ServiceSpec): string {
  return `[Unit]
Description=bench UI: the central web UI of the bench benchmarks, http://127.0.0.1:${s.port}/
After=network.target

[Service]
Type=simple
ExecStart=${[s.bun, s.cli, "ui", "--foreground", "--port", String(s.port)].map(systemdQuote).join(" ")}
Environment=${systemdQuote(`PATH=${s.path}`)}
Environment=${systemdQuote(`HOME=${s.home}`)}
WorkingDirectory=${systemdQuote(s.home)}
Restart=on-failure
RestartSec=2
KillMode=process

[Install]
WantedBy=default.target
`;
}

function xml(v: string): string {
  return v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** The launchd agent. AbandonProcessGroup: runs started from the UI must outlive a restart. */
export function plistText(s: ServiceSpec): string {
  const args = [s.bun, s.cli, "ui", "--foreground", "--port", String(s.port)].map((a) => `    <string>${xml(a)}</string>`).join("\n");
  const log = xml(launchdLog(s.home));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${PLIST_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(s.path)}</string>
    <key>HOME</key>
    <string>${xml(s.home)}</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>${xml(s.home)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>AbandonProcessGroup</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${log}</string>
  <key>StandardErrorPath</key>
  <string>${log}</string>
</dict>
</plist>
`;
}

/**
 * The commands of one action, in order, after install has written the file (or before uninstall
 * removes it). `allowFail` marks a command whose failure is fine, such as unloading an agent
 * that is not loaded.
 */
export function serviceCommands(platform: Platform, action: ServiceAction, opts: { uid: number; file: string; home: string }): { argv: string[]; allowFail?: boolean }[] {
  if (platform === "linux") {
    const ctl = (...a: string[]) => ({ argv: ["systemctl", "--user", ...a] });
    switch (action) {
      case "install":
        return [ctl("daemon-reload"), ctl("enable", UNIT_NAME), ctl("restart", UNIT_NAME)];
      case "uninstall":
        return [{ ...ctl("disable", "--now", UNIT_NAME), allowFail: true }];
      case "start":
      case "stop":
      case "restart":
        return [ctl(action, UNIT_NAME)];
      case "status":
        return [{ ...ctl("status", "--no-pager", UNIT_NAME), allowFail: true }];
      case "logs":
        return [{ argv: ["journalctl", "--user", "-u", UNIT_NAME, "-n", "200", "--no-pager"] }];
    }
  }
  const domain = `gui/${opts.uid}`;
  const target = `${domain}/${PLIST_LABEL}`;
  switch (action) {
    case "install":
      return [{ argv: ["launchctl", "bootout", target], allowFail: true }, { argv: ["launchctl", "bootstrap", domain, opts.file] }];
    case "uninstall":
      return [{ argv: ["launchctl", "bootout", target], allowFail: true }];
    case "start":
      return [{ argv: ["launchctl", "bootstrap", domain, opts.file], allowFail: true }, { argv: ["launchctl", "kickstart", target] }];
    case "stop":
      return [{ argv: ["launchctl", "bootout", target] }];
    case "restart":
      return [{ argv: ["launchctl", "kickstart", "-k", target] }];
    case "status":
      return [{ argv: ["launchctl", "print", target], allowFail: true }];
    case "logs":
      return [{ argv: ["tail", "-n", "200", launchdLog(opts.home)] }];
  }
}

/** The note `status` adds on Linux when lingering is off: the service then stops at logout. */
export function lingerNote(lingerOutput: string, user: string): string | null {
  return /^Linger=yes\s*$/m.test(lingerOutput)
    ? null
    : `! lingering is off for ${user}: the bench UI stops when you log out. Keep it running with: loginctl enable-linger ${user}`;
}

export function serviceInstalled(platform: Platform = servicePlatform(), home = os.homedir()): boolean {
  return fs.existsSync(serviceFile(platform, home));
}

function run(argv: string[], allowFail = false, inherit = true): { code: number; out: string } {
  const r = Bun.spawnSync(argv, { stdin: "ignore", stdout: inherit ? "inherit" : "pipe", stderr: inherit ? "inherit" : "pipe" });
  const out = inherit ? "" : `${r.stdout?.toString() ?? ""}${r.stderr?.toString() ?? ""}`;
  if (r.exitCode !== 0 && !allowFail) throw new UserError(`${argv.join(" ")} exited with code ${r.exitCode}${out ? `: ${out.trim()}` : ""}`);
  return { code: r.exitCode ?? -1, out };
}

/** Runs one `bench service` action on this machine. */
export function runService(action: ServiceAction): number {
  const platform = servicePlatform();
  const spec = currentSpec();
  const file = serviceFile(platform, spec.home);
  if (action !== "install" && !fs.existsSync(file)) throw new UserError(`the bench UI service is not installed (${file}); run "bench service install"`);
  if (action === "install") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (platform === "darwin") fs.mkdirSync(path.dirname(launchdLog(spec.home)), { recursive: true });
    fs.writeFileSync(file, platform === "linux" ? unitText(spec) : plistText(spec));
    console.log(`wrote ${file} (PATH and HOME of this shell recorded; run install again after a PATH change)`);
  }
  let code = 0;
  for (const c of serviceCommands(platform, action, { uid: process.getuid?.() ?? 0, file, home: spec.home })) code = run(c.argv, c.allowFail).code;
  if (action === "uninstall") {
    fs.rmSync(file, { force: true });
    if (platform === "linux") run(["systemctl", "--user", "daemon-reload"], true);
    console.log(`removed ${file}`);
  }
  if (action === "status" && platform === "linux") {
    const user = os.userInfo().username;
    const note = lingerNote(run(["loginctl", "show-user", user, "-p", "Linger"], true, false).out, user);
    if (note) console.log(note);
  }
  if (action === "install" || action === "start" || action === "restart") console.log(`bench UI: http://127.0.0.1:${spec.port}/`);
  return action === "status" ? code : 0;
}
