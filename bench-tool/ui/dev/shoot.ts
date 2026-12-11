// Screenshots of the UI in headless Chromium over CDP, with every console error, page exception,
// and failed request reported per shot.
//   bun bench-tool/ui/dev/shoot.ts --base http://127.0.0.1:7462 --out bench-tool/ui/dev/shots shots.json
// shots.json: [{ "name": "home", "path": "/", "width": 1600, "actions": [{ "hover": "css" }, { "click": "css" }, { "type": "text" }, { "wait": 500 }, { "eval": "js" }, { "scrollTo": "css" }] }]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface Action { hover?: string; click?: string; type?: string; wait?: number; eval?: string; scrollTo?: string; key?: string }
interface Shot { name: string; path: string; width?: number; height?: number; actions?: Action[]; full?: boolean }

const arg = (k: string, d: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const base = arg("--base", "http://127.0.0.1:7462");
const outDir = path.resolve(arg("--out", path.join(import.meta.dir, "shots")));
const shots: Shot[] = JSON.parse(fs.readFileSync(process.argv.at(-1)!, "utf8"));
const chrome = fs.readdirSync(path.join(os.homedir(), ".cache/ms-playwright")).filter((d) => d.startsWith("chromium_headless_shell")).sort().map((d) => path.join(os.homedir(), ".cache/ms-playwright", d, "chrome-headless-shell-linux-arm64/chrome-headless-shell")).find((f) => fs.existsSync(f))!;
const port = 9400 + Math.floor(Math.random() * 400);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "bench-shoot-"));
const proc = Bun.spawn([chrome, "--headless", `--remote-debugging-port=${port}`, "--window-size=1600,1000", "--force-prefers-reduced-motion", "--no-sandbox", "--hide-scrollbars", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
fs.mkdirSync(outDir, { recursive: true });

async function targets(): Promise<{ type: string; webSocketDebuggerUrl: string }[]> {
  for (let i = 0; i < 100; i++) {
    try {
      return await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    } catch {
      await Bun.sleep(100);
    }
  }
  throw new Error("chrome did not start");
}

const page = (await targets()).find((t) => t.type === "page")!;
const ws = new WebSocket(page.webSocketDebuggerUrl);
const opened = Promise.withResolvers<void>();
ws.addEventListener("open", () => opened.resolve(), { once: true });
await opened.promise;
let id = 0;
const pending = new Map<number, (v: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
const problems: string[] = [];
let loaded = false;
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(String(ev.data));
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)!(m);
    pending.delete(m.id);
    return;
  }
  const p = m.params;
  if (m.method === "Page.loadEventFired") loaded = true;
  // Leaving a page with unsaved edits asks first; the next shot's navigation accepts.
  if (m.method === "Page.javascriptDialogOpening") void send("Page.handleJavaScriptDialog", { accept: true });
  if (m.method === "Runtime.exceptionThrown") problems.push(`exception: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
  if (m.method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "warning" || p.type === "assert")) problems.push(`console.${p.type}: ${p.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(" ")}`);
  // Chrome logs a blocked leave prompt when the shooter navigates away from unsaved edits: the shooter's doing, not the page's.
  if (m.method === "Log.entryAdded" && p.entry.level === "error" && !/'beforeunload' confirmation panel/.test(p.entry.text)) problems.push(`log: ${p.entry.text} ${p.entry.url ?? ""}`);
  if (m.method === "Network.responseReceived" && p.response.status >= 400) problems.push(`HTTP ${p.response.status} ${p.response.url}`);
  if (m.method === "Network.loadingFailed" && !p.canceled) problems.push(`request failed: ${p.errorText}`);
});
function send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const n = ++id;
  ws.send(JSON.stringify({ id: n, method, params }));
  const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
  pending.set(n, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
  return promise;
}
async function evaluate<T>(expression: string): Promise<T> {
  const r = (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { text: string } };
  if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.text} in ${expression.slice(0, 80)}`);
  return r.result.value;
}
async function center(sel: string): Promise<{ x: number; y: number }> {
  const c = await evaluate<{ x: number; y: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!c) throw new Error(`no element ${sel}`);
  return c;
}
async function settle(): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await evaluate<boolean>("document.readyState === 'complete' && !document.querySelector('#main .loading')")) break;
    await Bun.sleep(100);
  }
  await Bun.sleep(400);
}

await Promise.all(["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"].map((m) => send(m)));
let failed = 0;
for (const shot of shots) {
  problems.length = 0;
  await send("Emulation.setDeviceMetricsOverride", { width: shot.width ?? 1600, height: shot.height ?? 1000, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  loaded = false;
  await send("Page.navigate", { url: base + shot.path });
  for (let i = 0; i < 150 && !loaded; i++) await Bun.sleep(100);
  await settle();
  try {
    for (const a of shot.actions ?? []) {
      if (a.wait) await Bun.sleep(a.wait);
      if (a.eval) {
        const v = await evaluate<unknown>(a.eval);
        if (v !== undefined && v !== null) console.log(`    eval → ${typeof v === "string" ? v : JSON.stringify(v)}`);
      }
      if (a.scrollTo) await evaluate(`document.querySelector(${JSON.stringify(a.scrollTo)}).scrollIntoView({block:'start'}); window.scrollBy(0,-24)`);
      if (a.hover) {
        const c = await center(a.hover);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y });
      }
      if (a.click) {
        const c = await center(a.click);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y });
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: c.x, y: c.y, button: "left", clickCount: 1 });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: c.x, y: c.y, button: "left", clickCount: 1 });
        await settle();
      }
      if (a.type) await send("Input.insertText", { text: a.type });
      if (a.key) await send("Input.dispatchKeyEvent", { type: "keyDown", key: a.key, code: a.key });
    }
  } catch (e) {
    problems.push(`action failed: ${(e as Error).message}`);
  }
  await Bun.sleep(250);
  const shotParams: Record<string, unknown> = { format: "png" };
  if (shot.full) shotParams.captureBeyondViewport = true;
  const { data } = (await send("Page.captureScreenshot", shotParams)) as { data: string };
  const file = path.join(outDir, `${shot.name}.png`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  const overflow = await evaluate<number>("document.documentElement.scrollWidth - window.innerWidth");
  if (overflow > 0) problems.push(`horizontal overflow: ${overflow}px`);
  const bad = await evaluate<string[]>("[...document.querySelectorAll('#main *')].filter(e => e.children.length === 0 && /\\b(NaN|undefined|null|\\[object Object\\])\\b/.test(e.textContent)).slice(0, 5).map(e => e.textContent.trim().slice(0, 80))");
  for (const b of bad) problems.push(`suspicious text: ${b}`);
  console.log(`${problems.length ? "✗" : "✓"} ${shot.name} ${shot.path} → ${path.relative(process.cwd(), file)}`);
  for (const p of problems) console.log(`    ${p}`);
  if (problems.length) failed++;
}
ws.close();
proc.kill();
fs.rmSync(profile, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
