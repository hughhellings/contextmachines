/**
 * A standalone dev server for the app shell: the page, /events and the data API, on 127.0.0.1 and a
 * free port. It is for the shell's tests and screenshots; the app mounts the same pieces inside
 * ui-server.ts. Locked down the way ui-server is:
 * - 127.0.0.1 only; every request needs the token (?t= on GETs, x-cm-token on asks);
 * - the Host header must be this server's own (DNS rebinding);
 * - POSTs need the x-cm-token header, a JSON body and, when sent, this page's own Origin;
 * - the page runs one script under a nonce and the CSP allows nothing else; no GET starts work.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Handlers, LiveEvent, ScreenModule } from "../../contracts.ts";
import { appPage, orderScreens } from "./page.ts";

export interface ShellServer {
  url: string;
  port: number;
  token: string;
  emit(e: LiveEvent): void;
  close(): Promise<void>;
}

const BODY_MAX = 64 * 1024;

export function tokenOk(given: unknown, token: string): boolean {
  if (typeof given !== "string" || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Find the handler for a request: "METHOD /api/x/:id" keys matched segment by segment. */
export function matchRoute(handlers: Handlers, method: string, path: string): { key: string; params: Record<string, string> } | null {
  const segs = path.split("/").filter(Boolean);
  const m = method === "HEAD" ? "GET" : method;
  let best: { key: string; params: Record<string, string>; score: number } | null = null;
  for (const key of Object.keys(handlers)) {
    const sp = key.indexOf(" ");
    if (key.slice(0, sp) !== m) continue;
    const ps = key.slice(sp + 1).split("/").filter(Boolean);
    if (ps.length !== segs.length) continue;
    const params: Record<string, string> = {};
    let score = 0;
    let ok = true;
    for (let i = 0; i < ps.length; i++) {
      const want = ps[i]!;
      const got = segs[i]!;
      if (want.startsWith(":")) {
        try { params[want.slice(1)] = decodeURIComponent(got); } catch { ok = false; break; }
        score += 1;
      } else if (want === got) score += 3;
      else { ok = false; break; }
    }
    if (ok && (!best || score > best.score)) best = { key, params, score };
  }
  return best ? { key: best.key, params: best.params } : null;
}

/**
 * The run screens' modules, when present: the run folder's index.ts (a screens.ts there is read
 * first, if one is added) exporting `screens` (or any ScreenModule exports). Missing or broken: none, and the shell's
 * own screens stand in.
 */
export async function loadRunScreens(dir = join(dirname(fileURLToPath(import.meta.url)), "..", "run")): Promise<ScreenModule[]> {
  const out: ScreenModule[] = [];
  const isScreen = (v: unknown): v is ScreenModule => !!v && typeof v === "object" && typeof (v as ScreenModule).render === "function" && Array.isArray((v as ScreenModule).routes) && typeof (v as ScreenModule).id === "string";
  for (const name of ["screens.ts", "index.ts"]) {
    const f = join(dir, name);
    if (!existsSync(f)) continue;
    try {
      const mod = (await import(pathToFileURL(f).href)) as Record<string, unknown>;
      // The run screens export runScreens (routes) and runOverlays (routes: [], mounted once).
      const named = [mod.runScreens, mod.screens, mod.runOverlays, mod.overlays].filter(Array.isArray).flat();
      const list = named.length ? named : Object.values(mod);
      for (const v of list) if (isScreen(v) && !out.some((s) => s.id === v.id)) out.push(v);
      if (out.length) return out;
    } catch (e) {
      console.error(`Couldn't load ${f}: ${(e as Error).message}`);
    }
  }
  // No index: any file in the folder that exports screen modules, test and server files left out.
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".ts") || /\.test\.ts$|^(serve|server|fake|fixtures?)\b/i.test(name)) continue;
    try {
      const mod = (await import(pathToFileURL(join(dir, name)).href)) as Record<string, unknown>;
      for (const v of Object.values(mod)) if (isScreen(v) && !out.some((s) => s.id === v.id)) out.push(v);
    } catch (e) {
      console.error(`Couldn't load ${name}: ${(e as Error).message}`);
    }
  }
  return out;
}

export async function startShellServer(o: { handlers: Handlers; screens?: ScreenModule[]; port?: number; token?: string; withRunLane?: boolean }): Promise<ShellServer> {
  const token = o.token ?? randomBytes(32).toString("hex");
  const others = o.screens ?? (o.withRunLane === false ? [] : await loadRunScreens());
  const screens = orderScreens(others);
  const log: LiveEvent[] = [];
  const clients = new Set<ServerResponse>();
  let port = 0;

  const refuse = (res: ServerResponse, status: number, words: string) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify({ ok: false, error: words }));
  };

  async function body(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > BODY_MAX) throw new Error("too big");
      chunks.push(c as Buffer);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    return text ? JSON.parse(text) : {};
  }

  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return refuse(res, 421, "Wrong host.");
      const u = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      const method = req.method || "GET";
      if (method !== "GET" && method !== "HEAD" && method !== "POST") return refuse(res, 405, "Only GET, HEAD and POST.");
      // Run files carry the token in their path, as ui-server's /files/<token>/<runId>/<name>. This dev server has none.
      const file = /^\/files\/([^/]+)\/[^/]+\/[^/]+$/.exec(u.pathname);
      if (file && method !== "POST") return refuse(res, tokenOk(decodeURIComponent(file[1]!), token) ? 404 : 403, tokenOk(decodeURIComponent(file[1]!), token) ? "No run files in the dev server." : "Wrong token.");
      const given = req.headers["x-cm-token"] ?? u.searchParams.get("t");
      if (!tokenOk(given, token)) return refuse(res, 403, "This page needs its token. Open the address the app printed.");
      if (method === "POST") {
        if (!tokenOk(req.headers["x-cm-token"], token)) return refuse(res, 403, "A change needs the token in the x-cm-token header.");
        if (!String(req.headers["content-type"] || "").startsWith("application/json")) return refuse(res, 415, "JSON only.");
        const origin = req.headers.origin;
        if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) return refuse(res, 403, "Wrong origin.");
      }
      if (u.pathname === "/" && method !== "POST") {
        const nonce = randomBytes(16).toString("base64");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        });
        return res.end(method === "HEAD" ? undefined : appPage({ token, nonce, screens }));
      }
      if (u.pathname === "/events" && method === "GET") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        for (const e of log) res.write(`data: ${JSON.stringify(e)}\n\n`);
        clients.add(res);
        req.on("close", () => clients.delete(res));
        return;
      }
      if (u.pathname.startsWith("/api/")) {
        const m = matchRoute(o.handlers, method, u.pathname);
        if (!m) return refuse(res, 404, "No such ask.");
        let b: unknown;
        if (method === "POST") {
          try { b = await body(req); } catch { return refuse(res, 400, "The ask wasn't JSON, or was too big."); }
          if (!b || typeof b !== "object" || Array.isArray(b)) return refuse(res, 400, "The ask must be a JSON object.");
        }
        const h = (o.handlers as Record<string, (p: unknown, b: unknown) => Promise<{ status: number; body: unknown }>>)[m.key]!;
        const out = await h(m.params, b);
        res.writeHead(out.status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return res.end(method === "HEAD" ? undefined : JSON.stringify(out.body));
      }
      return refuse(res, 404, "Not found.");
    } catch (e) {
      console.error(e);
      if (!res.headersSent) refuse(res, 500, "Something went wrong in the app.");
      else res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(o.port ?? 0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/?t=${token}`,
    port,
    token,
    emit(e) {
      log.push(e);
      for (const c of clients) c.write(`data: ${JSON.stringify(e)}\n\n`);
    },
    close: () => new Promise<void>((resolve) => { for (const c of clients) c.end(); server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

// `node cli/app/ui/shell/serve.ts`: the shell on the fake data, to look at by hand.
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const { fakeHandlers, seedState } = await import("./fake.ts");
  const s = await startShellServer({ handlers: fakeHandlers(seedState({ ai: !process.argv.includes("--no-ai") })) });
  console.log(s.url);
}
