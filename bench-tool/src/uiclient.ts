// What `bench ui` does before it serves anything itself: find a bench UI that already answers on
// the port, and the address of this project's page on it.
import type { Project } from "./projects";
import type { RootConfig } from "./root";

export interface Health {
  ok: true;
  service: "bench-ui";
  version: string;
}

/** The health of the bench UI on 127.0.0.1:`port`, or null when nothing answers or something other than a bench UI does. */
export async function probeUi(port: number, timeoutMs = 1500): Promise<Health | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const h: unknown = await res.json();
    if (typeof h !== "object" || h === null || !("service" in h) || h.service !== "bench-ui" || !("ok" in h) || h.ok !== true) return null;
    return { ok: true, service: "bench-ui", version: "version" in h && typeof h.version === "string" ? h.version : "" };
  } catch {
    return null;
  }
}

/** Waits up to `timeoutMs` for the bench UI on `port` to answer. */
export async function waitForUi(port: number, timeoutMs = 15_000): Promise<Health | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = await probeUi(port, 1000);
    if (h) return h;
    await Bun.sleep(250);
  }
  return null;
}

export const NOT_LISTED_HINT = 'bench: this project is not in the bench UI; run "bench projects add" to list it';

/**
 * The address to show for a running bench UI: this project's page when the current root is
 * listed, else the Projects page, with the hint when the current root is a real root (not the
 * bench-tool fallback) that is not listed.
 */
export function uiAddress(base: string, root: RootConfig | null, list: Project[]): { url: string; hint: string | null } {
  const real = root && root.file && root.found !== "fallback" ? root : null;
  const hit = real ? list.find((p) => p.path === real.dir) : undefined;
  if (hit) return { url: `${base}p/${encodeURIComponent(hit.id)}/`, hint: null };
  return { url: base, hint: real ? NOT_LISTED_HINT : null };
}
