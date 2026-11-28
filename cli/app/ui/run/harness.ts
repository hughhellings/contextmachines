/**
 * Test harness for the run screens: a small stand-in for the shell. It serves one page on 127.0.0.1
 * under a nonce CSP (as ui-server does), inlines each module's real `render` with
 * Function.prototype.toString (as the shell will), and gives it a ScreenCtx whose API answers from a
 * fixture and whose event stream is fed by the test (window.__emit). Every API call is recorded.
 * Test-only: nothing here ships.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Project, ScreenModule } from "../../contracts.ts";
import type { RunLiveEvent } from "./ext.ts";

const here = dirname(fileURLToPath(import.meta.url));
const uiPageSrc = readFileSync(join(here, "../../../ui-page.ts"), "utf8");

/** The current web view's colour tokens (light and dark), taken from ui-page.ts so the screens are seen in the real colours. */
export const TOKENS = (() => {
  const css = /const CSS = `([\s\S]*?)`;/.exec(uiPageSrc)?.[1] ?? "";
  return css.slice(0, css.indexOf("* { box-sizing"));
})();
/** The current web view's icons (our own SVG markup), from ui-page.ts. */
export const ICONS_SRC = /const ICONS = (\{[\s\S]*?\n\});/.exec(uiPageSrc)?.[1] ?? "{}";

export type ApiAnswer = unknown | ((params: Record<string, string>, body: unknown) => { status: number; body: unknown } | unknown);

export interface Fixture {
  /** The hash path to open: "/p/prj_1/tests/new". */
  route: string;
  project?: Project;
  /** Keyed by the contract's route key ("GET /api/runs/:id"). A value is the ok body (without ok), or a function. */
  api: Record<string, ApiAnswer>;
  /** Events said before the page opened (the server's replay). */
  history?: RunLiveEvent[];
  /** Files served at fileUrl(runId, name): "<runId>/<name>" → bytes. */
  files?: Record<string, { type: string; bytes: Buffer }>;
}

export interface Call {
  key: string;
  params: Record<string, string>;
  body: unknown;
}

export interface Harness {
  url: string;
  calls: Call[];
  fx: Fixture;
  close(): Promise<void>;
}

const BASE_CSS = `
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { height: 100%; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; overflow-x: hidden; }
button, input, select, textarea { font: inherit; color: inherit; }
.ico { display: inline-flex; width: 16px; height: 16px; flex: none; }
.ico svg { width: 100%; height: 100%; }
.h-pill { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 700; letter-spacing: .03em; border-radius: 6px; padding: 1px 7px; white-space: nowrap; }
.h-pill.pass { background: var(--passbg); color: var(--pass); }
.h-pill.fail { background: var(--failbg); color: var(--fail); }
.h-pill.blocked, .h-pill.not_sure, .h-pill.flaky { background: var(--warnbg); color: var(--warn); }
.h-pill.status { background: var(--soft); color: var(--muted); border: 1px solid var(--line); }
.h-pill .j { font-weight: 500; text-transform: lowercase; }
#toast { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); background: var(--primary); color: var(--primaryfg); border-radius: 8px; padding: 8px 14px; font-size: 13px; z-index: 50; }
#app { min-height: 100vh; }
`;

/** The stand-in shell: builds ctx and mounts the screen for the current hash. Plain JS, run under the nonce. */
const SHELL_JS = String.raw`
"use strict";
const ICONS = __ICONS__;
const LISTENERS = new Map();
const HISTORY = __HISTORY__.slice();
window.__emit = (e) => { HISTORY.push(e); for (const fn of (LISTENERS.get(e.type) || [])) fn(e); };
window.__history = HISTORY;
const ui = {
  el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = String(text); return e; },
  icon(name, cls) { const s = document.createElement("span"); s.className = "ico" + (cls ? " " + cls : ""); s.innerHTML = ICONS[name] || ""; return s; },
  clock(s, fine) { s = Math.max(0, s || 0); const m = Math.floor(s / 60); const r = s - m * 60; return m + ":" + (fine ? r.toFixed(1).padStart(4, "0") : String(Math.floor(r)).padStart(2, "0")); },
  ago(iso) { const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + "m ago" : s < 86400 ? Math.floor(s / 3600) + "h ago" : Math.floor(s / 86400) + "d ago"; },
  pill(v, o) {
    const W = { pass: "PASS", fail: "FAIL", blocked: "BLOCKED", not_sure: "NOT SURE", flaky: "FLAKY", queued: "Queued", running: "Running", completed: "Completed", cancelled: "Cancelled", error: "Error", interrupted: "Interrupted", skipped_busy: "Skipped (busy)" };
    const verdict = ["pass", "fail", "blocked", "not_sure", "flaky"].includes(v);
    const p = ui.el("span", "h-pill " + (verdict ? v : "status"), W[v] || v);
    p.dataset.v = v;
    if (o && o.judged) p.append(ui.el("span", "j", " · judged"));
    return p;
  },
  toast(words) { let t = document.getElementById("toast"); if (!t) { t = ui.el("div"); t.id = "toast"; t.setAttribute("role", "status"); document.body.append(t); } t.textContent = words; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 2500); },
};
const api = {
  async call(key, params, body) {
    window.__calls = (window.__calls || 0) + 1;
    try {
      const r = await fetch("/__api", { method: "POST", headers: { "content-type": "application/json", "x-cm-token": __TOKEN__ }, body: JSON.stringify({ key, params: params || {}, body: body === undefined ? null : body }) });
      return await r.json();
    } catch (e) { return { ok: false, error: "The app isn't answering." }; }
  },
  fileUrl(runId, name) { return "/files/" + encodeURIComponent(runId) + "/" + encodeURIComponent(name); },
};
const events = {
  on(type, fn) { if (!LISTENERS.has(type)) LISTENERS.set(type, new Set()); LISTENERS.get(type).add(fn); return () => LISTENERS.get(type).delete(fn); },
  history() { return HISTORY; },
  connected() { return true; },
};
function match(pattern, path) {
  const a = pattern.split("/"), b = path.split("/");
  if (a.length !== b.length) return null;
  const p = {};
  for (let i = 0; i < a.length; i++) { if (a[i].startsWith(":")) p[a[i].slice(1)] = decodeURIComponent(b[i]); else if (a[i] !== b[i]) return null; }
  return p;
}
function current() {
  const h = location.hash.replace(/^#/, "") || "/";
  const [path, q] = h.split("?");
  for (const m of MODULES) for (const r of m.routes) { const p = match(r, path); if (p) return { route: r, params: p, query: new URLSearchParams(q || ""), module: m }; }
  return { route: "/", params: {}, query: new URLSearchParams(q || ""), module: null };
}
const routeFns = new Set();
const router = {
  current() { const c = current(); return { route: c.route, params: c.params, query: c.query }; },
  go(path) { location.hash = "#" + path; },
  href(path) { return "#" + path; },
  onChange(fn) { routeFns.add(fn); return () => routeFns.delete(fn); },
};
const root = document.getElementById("app");
const overlayRoot = document.getElementById("overlays");
let cleanup = null;
let shownPath = null;
function mount() {
  const c = current();
  const path = (location.hash.replace(/^#/, "") || "/").split("?")[0];
  if (path === shownPath && c.module) { for (const fn of routeFns) fn(); return; }
  shownPath = path;
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  routeFns.clear();
  root.replaceChildren();
  if (!c.module) { root.textContent = "No screen here"; return; }
  const ctx = { api, router, events, ui, params: c.params, project: __PROJECT__, narrow: innerWidth < 768 };
  const r = c.module.render(root, ctx);
  if (typeof r === "function") cleanup = r;
}
for (const o of OVERLAYS) { const r = ui.el("div"); r.dataset.overlay = o.id; overlayRoot.append(r); o.render(r, { api, router, events, ui, params: {}, project: __PROJECT__, narrow: innerWidth < 768 }); }
window.addEventListener("hashchange", mount);
mount();
`;

/** One page: the modules' css and render sources, inlined. */
export function page(mods: ScreenModule[], fx: Fixture, token: string, nonce: string): string {
  const screens = mods.filter((m) => m.routes.length);
  const overlays = mods.filter((m) => !m.routes.length);
  const modSrc = (m: ScreenModule) => `{ id: ${JSON.stringify(m.id)}, routes: ${JSON.stringify(m.routes)}, render: (${m.render.toString()}) }`;
  const json = (v: unknown) => JSON.stringify(v ?? null).replace(/</g, "\\u003c");
  const js = SHELL_JS.replace("__ICONS__", () => ICONS_SRC)
    .replace("__HISTORY__", () => json(fx.history ?? []))
    .replace("__TOKEN__", () => json(token))
    .replaceAll("__PROJECT__", () => json(fx.project));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>harness</title>
<style>${TOKENS}${BASE_CSS}${mods.map((m) => m.css).join("\n")}</style></head>
<body><div id="app"></div><div id="overlays"></div>
<script nonce="${nonce}">
const MODULES = [${screens.map(modSrc).join(",")}];
const OVERLAYS = [${overlays.map(modSrc).join(",")}];
${js}
</script></body></html>`;
}

export async function startHarness(mods: ScreenModule[], fx: Fixture): Promise<Harness> {
  const token = randomBytes(16).toString("hex");
  const calls: Call[] = [];
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "POST" && u.pathname === "/__api") {
      if (req.headers["x-cm-token"] !== token) return res.writeHead(403).end();
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const { key, params, body } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Call;
        calls.push({ key, params, body });
        const a = fx.api[key];
        let status = 200;
        let out: unknown;
        if (a === undefined) {
          status = 404;
          out = { ok: false, error: `No fixture for ${key}` };
        } else {
          const v = typeof a === "function" ? (a as (p: Record<string, string>, b: unknown) => unknown)(params, body) : a;
          if (v && typeof v === "object" && "status" in v && "body" in v) {
            status = (v as { status: number }).status;
            out = (v as { body: unknown }).body;
          } else out = { ok: true, ...(v as object) };
        }
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(out));
      });
      return;
    }
    const f = /^\/files\/([^/]+)\/([^/]+)$/.exec(u.pathname);
    if (f) {
      const file = fx.files?.[`${decodeURIComponent(f[1]!)}/${decodeURIComponent(f[2]!)}`];
      if (!file) return res.writeHead(404).end();
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
      const size = file.bytes.length;
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = Math.min(range[1] && range[2] ? Number(range[2]) : size - 1, size - 1);
        res.writeHead(206, { "content-type": file.type, "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) });
        return res.end(file.bytes.subarray(start, end + 1));
      }
      return res.writeHead(200, { "content-type": file.type, "accept-ranges": "bytes", "content-length": String(size) }).end(file.bytes);
    }
    if (u.pathname === "/") {
      const nonce = randomBytes(16).toString("base64");
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      });
      return res.end(page(mods, fx, token, nonce));
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/#${fx.route}`,
    calls,
    fx,
    close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}
