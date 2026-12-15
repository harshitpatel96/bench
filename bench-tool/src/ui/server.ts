// `bench ui`: one Bun server for the JSON API under /api/ and the static web app in ui/.
// Every request must name a loopback host in its Host header (DNS rebinding), and every write
// must carry `X-Bench: 1` (cross-site form posts). The port is not checked: port forwarders such as
// Tern and Herdr shift a taken local port (7420 → 17420), and the host name alone blocks rebinding.
// See docs/design/ui-api.md.
import fs from "node:fs";
import path from "node:path";
import { TOOL_DIR, UserError } from "../config";
import { readProjects } from "../projects";
import { HttpError, handleApi, json, realInside } from "./api";
import { startCleanup } from "./logs-api";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function fileResponse(file: string, status = 200): Response {
  const ext = path.extname(file).toLowerCase();
  return new Response(Bun.file(file), {
    status,
    headers: {
      "content-type": MIME[ext] ?? "application/octet-stream",
      // The app has no build step and no hashed names: html, js, and css revalidate on every load.
      "cache-control": [".html", ".js", ".mjs", ".css"].includes(ext) ? "no-cache" : "max-age=300",
      "x-content-type-options": "nosniff",
    },
  });
}

function notFound(message: string, status = 404): Response {
  return new Response(`${message}\n`, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });
}

/**
 * A file of ui/ by its URL path, at its own address only. `/` (the Projects page), `/settings`,
 * and every `/p/<id>/...` page get index.html; an id that is not listed gets it with status 404, so the
 * app can say so. Any other path that is not a file is a 404.
 */
function serveStatic(uiDir: string, pathname: string): Response {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return notFound("bad percent-encoding in the path", 400);
  }
  if (rel.includes("\0") || rel.includes("\\")) return notFound("bad path", 400);
  rel = path.posix.normalize(rel).replace(/^\/+/, "");
  if (rel.split("/").some((p) => p.startsWith("."))) return notFound(`not found: /${rel}`);
  const page = /^p\/([^/]+)(?:\/|$)/.exec(rel);
  if (rel === "" || rel === "settings" || page) {
    const index = path.join(uiDir, "index.html");
    if (!fs.existsSync(index)) return notFound(`${index} is missing`);
    const known = !page || readProjects().some((p) => p.id === page[1]);
    return fileResponse(index, known ? 200 : 404);
  }
  let file: string | null = null;
  try {
    file = realInside(uiDir, path.join(uiDir, rel));
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404) return notFound("the path leaves ui/", 403);
  }
  if (file && fs.statSync(file).isFile()) return fileResponse(file);
  return notFound(`not found: /${rel}`);
}

/** The request handler, apart from the socket, so that tests can call it with a Request. */
export function createHandler(opts: { port: number; uiDir?: string }): (req: Request) => Promise<Response> {
  const hosts: Record<string, true> = { localhost: true, "127.0.0.1": true, "[::1]": true };
  const uiDir = opts.uiDir ?? path.join(TOOL_DIR, "ui");
  return async (req) => {
    const host = (req.headers.get("host") ?? "").toLowerCase();
    const name = /^(\[[^\]]*\]|[^:]*)(?::\d+)?$/.exec(host)?.[1] ?? "";
    if (!Object.hasOwn(hosts, name)) return json({ error: `Host ${JSON.stringify(host)} is not allowed; open http://127.0.0.1:${opts.port}/` }, 403);
    const read = req.method === "GET" || req.method === "HEAD";
    if (!read && req.headers.get("x-bench") !== "1") return json({ error: "a write needs the header X-Bench: 1" }, 403);
    const url = new URL(req.url);
    try {
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return await handleApi(req, url);
      return read ? serveStatic(uiDir, url.pathname) : json({ error: `${req.method} is not allowed on ${url.pathname}` }, 405);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
      if (e instanceof UserError) return json({ error: e.message }, 400);
      console.error(e);
      return json({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  };
}

/**
 * Starts the server and the log cleanup of every listed project (now, then hourly); returns its
 * URL. Throws a UserError when the port is taken.
 */
export function startUiServer(opts: { port: number; host: string; uiDir?: string }): string {
  let handle: (req: Request) => Promise<Response> = async () => json({ error: "starting" }, 503);
  let port: number;
  try {
    port = Bun.serve({
      port: opts.port,
      hostname: opts.host,
      // Launch waits up to 60 s for `bench run` to make its results folder.
      idleTimeout: 120,
      maxRequestBodySize: 8 * 1024 * 1024,
      fetch: (req) => handle(req),
    }).port!;
  } catch (e) {
    throw new UserError(`cannot listen on ${opts.host}:${opts.port}: ${(e as Error).message}`);
  }
  handle = createHandler({ port, uiDir: opts.uiDir });
  startCleanup();
  const shown = opts.host === "0.0.0.0" || opts.host === "::" ? "127.0.0.1" : opts.host.includes(":") ? `[${opts.host}]` : opts.host;
  return `http://${shown}:${port}/`;
}
