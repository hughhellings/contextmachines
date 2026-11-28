/**
 * The shell's tests that need no browser: the page build, the router helpers, the dev server's locks,
 * and the fake data's rules. Run: node --test cli/app/ui/shell/*.test.ts
 */
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { fakeHandlers, seedState } from "./fake.ts";
import { appPage, fnSource, orderScreens, SHELL_SCREENS } from "./page.ts";
import { loadRunScreens, matchRoute, startShellServer } from "./serve.ts";
import { readAddress } from "./start.ts";
import { TOKENS_CSS } from "./style.ts";

const SCRATCH = process.env.SHELL_SCRATCH || join(tmpdir(), "cm-shell-work");
mkdirSync(SCRATCH, { recursive: true });

function raw(port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port, method: o.method || "GET", path: o.path, headers: o.headers }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode || 0, body: b, headers: res.headers }));
    });
    r.on("error", reject);
    if (o.body) r.write(o.body);
    r.end();
  });
}

test("tokens match the current web view's colours and font", () => {
  const page = readFileSync(new URL("../../../ui-page.ts", import.meta.url), "utf8");
  for (const line of TOKENS_CSS.split("\n").filter((l) => l.includes("--bg:"))) {
    const bg = /--bg: (#[0-9a-f]+)/.exec(line)![1]!;
    assert.ok(page.includes(`--bg: ${bg}`), `ui-page has --bg ${bg}`);
  }
  for (const t of ["--fg: #18181b", "--fail: #dc2626", "--pass: #4ade80", "--primary: #f4f4f5"]) assert.ok(TOKENS_CSS.includes(t) && page.includes(t), t);
});

test("readAddress takes localhost, 127.0.0.1, staging and production, and refuses credentials", () => {
  const ok = (s: string) => { const r = readAddress(s); assert.ok(!("error" in r), s); return r as Exclude<typeof r, { error: string }>; };
  assert.deepEqual([ok("localhost:3000").url, ok("localhost:3000").kind], ["http://localhost:3000/", "local"]);
  assert.equal(ok("127.0.0.1:8080/app").url, "http://127.0.0.1:8080/app");
  assert.equal(ok("shop.test").kind, "local");
  assert.equal(ok("staging.acme.com").kind, "staging");
  assert.equal(ok("acme-dev.vercel.app").kind, "production");
  assert.deepEqual([ok("acme.com").url, ok("acme.com").kind], ["https://acme.com/", "production"]);
  assert.equal(ok("https://acme.com/x?token=abc&q=1#h").url, "https://acme.com/x?q=1");
  assert.ok("error" in readAddress("https://bob:pw@shop.example.com"));
  assert.ok("error" in readAddress("javascript:alert(1)"));
  assert.ok("error" in readAddress("ftp://acme.com"));
  assert.ok("error" in readAddress("hello"));
  assert.ok("error" in readAddress(""));
});

test("the page inlines every screen by its source, under the nonce, with no inline handlers", () => {
  const html = appPage({ token: "t0k", nonce: "N0NCE" });
  assert.equal((html.match(/<script/g) || []).length, 1);
  assert.ok(html.includes('<script nonce="N0NCE">'));
  assert.ok(!/\son[a-z]+=/i.test(html.replace(/<script[\s\S]*<\/script>/, "")), "no on*= attributes");
  for (const s of SHELL_SCREENS) assert.ok(html.includes(JSON.stringify(s.id)), s.id);
  // The script parses as JavaScript (types were stripped when Node loaded the modules).
  const js = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(html)![1]!;
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!/https?:\/\/(?!127\.0\.0\.1|localhost|www\.w3\.org)/.test(js.replace(/"[^"\n]*"|'[^'\n]*'/g, "")), "loads nothing from the web");
});

test("fnSource inlines methods, functions and arrows", () => {
  const o = { render(a: number) { return a + 1; } };
  assert.equal(new Function("return " + fnSource(o.render))()(1), 2);
  assert.equal(new Function("return " + fnSource(function f(a: number) { return a * 2; }))()(2), 4);
  assert.equal(new Function("return " + fnSource((a: number) => a - 1))()(2), 1);
});

test("screens from another module come first and win the route", () => {
  const mine = { id: "run-runs", routes: ["/p/:pid/runs" as const], css: "", render() {} };
  const all = orderScreens([mine]);
  assert.equal(all.find((s) => s.routes.includes("/p/:pid/runs"))!.id, "run-runs");
});

test("loadRunScreens reads a module folder's screens and skips test and server files", async () => {
  const dir = mkdtempSync(join(SCRATCH, "runscreens-"));
  try {
    writeFileSync(join(dir, "result.ts"), `export const resultScreen = { id: "run-result", routes: ["/p/:pid/runs/:rid"], css: "", render(root) { root.textContent = "Result"; } };\n`);
    writeFileSync(join(dir, "serve.ts"), `throw new Error("must not load");\n`);
    writeFileSync(join(dir, "x.test.ts"), `throw new Error("must not load");\n`);
    const got = await loadRunScreens(dir);
    assert.deepEqual(got.map((s) => s.id), ["run-result"]);
    assert.deepEqual(await loadRunScreens(join(dir, "missing")), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("matchRoute prefers literal segments and maps HEAD to GET", () => {
  const h = fakeHandlers(seedState());
  assert.deepEqual(matchRoute(h, "GET", "/api/projects/prj_1/runs"), { key: "GET /api/projects/:id/runs", params: { id: "prj_1" } });
  assert.equal(matchRoute(h, "HEAD", "/api/projects")!.key, "GET /api/projects");
  assert.equal(matchRoute(h, "POST", "/api/projects/p/delete")!.key, "POST /api/projects/:id/delete");
  assert.equal(matchRoute(h, "GET", "/api/nope"), null);
});

test("the dev server is locked down like ui-server", async () => {
  const state = seedState();
  const s = await startShellServer({ handlers: fakeHandlers(state), withRunLane: false });
  try {
    const host = `127.0.0.1:${s.port}`;
    const t = s.token;
    assert.equal((await raw(s.port, { path: "/", headers: { host } })).status, 403, "no token");
    assert.equal((await raw(s.port, { path: "/?t=" + t, headers: { host: "evil.example:" + s.port } })).status, 421, "wrong host");
    const page = await raw(s.port, { path: "/?t=" + t, headers: { host } });
    assert.equal(page.status, 200);
    const csp = String(page.headers["content-security-policy"]);
    const nonce = /nonce-([^']+)'/.exec(csp)![1]!;
    assert.ok(page.body.includes(`nonce="${nonce}"`));
    assert.ok(csp.includes("default-src 'none'") && csp.includes("frame-ancestors 'none'"));
    const json = { host, "content-type": "application/json", "x-cm-token": t };
    assert.equal((await raw(s.port, { method: "POST", path: "/api/projects?t=" + t, headers: { host, "content-type": "application/json" }, body: "{}" })).status, 403, "POST needs the header");
    assert.equal((await raw(s.port, { method: "POST", path: "/api/projects", headers: { ...json, "content-type": "text/plain" }, body: "{}" })).status, 415);
    assert.equal((await raw(s.port, { method: "POST", path: "/api/projects", headers: { ...json, origin: "https://evil.example" }, body: '{"url":"https://a.com"}' })).status, 403);
    assert.equal((await raw(s.port, { method: "POST", path: "/api/projects", headers: json, body: "[1]" })).status, 400);
    assert.equal((await raw(s.port, { method: "DELETE", path: "/api/projects", headers: json })).status, 405);
    assert.equal((await raw(s.port, { method: "POST", path: "/api/projects", headers: json, body: "x".repeat(70_000) })).status, 400, "too big");
    // No GET starts work: a GET to a start route is not a route at all.
    assert.equal((await raw(s.port, { path: "/api/runs", headers: { host, "x-cm-token": t } })).status, 404);
    assert.equal((await raw(s.port, { path: "/api/explore", headers: { host, "x-cm-token": t } })).status, 404);
    assert.equal(state.started.length, 0);
    const made = await raw(s.port, { method: "POST", path: "/api/projects", headers: json, body: '{"url":"http://localhost:3000/","kind":"local"}' });
    assert.equal(made.status, 201);
    assert.equal(JSON.parse(made.body).project.envs[0].kind, "local");
  } finally {
    await s.close();
  }
});

test("fake data keeps the contract's rules: 4,000 characters, owned set by the server, AI none on schedules", async () => {
  const state = seedState();
  const h = fakeHandlers(state);
  const pid = state.projects[0]!.id;
  const long = await h["POST /api/projects/:id"]!({ id: pid }, { instructions: "x".repeat(4001) });
  assert.equal(long.status, 400);
  const envs = state.projects[0]!.envs.map((e) => ({ ...e }));
  envs.push({ id: "env_new", name: "Prod", url: "https://prod.example.com/", kind: "production", owned: true, signInOk: true });
  const r = await h["POST /api/projects/:id"]!({ id: pid }, { envs });
  assert.ok(r.body.ok);
  assert.equal(state.projects[0]!.envs.find((e) => e.id === "env_new")!.owned, false, "the page can't make a host owned");
  const sc = await h["POST /api/projects/:id/schedules"]!({ id: pid }, { preset: "daily", timeZone: "Europe/London", target: { all: true }, enabled: true });
  assert.ok(sc.body.ok && sc.body.schedule.ai === "none");
  const bad = await h["POST /api/projects/:id/schedules"]!({ id: pid }, { preset: "daily", timeZone: "Mars/Base", target: { all: true }, enabled: true });
  assert.equal(bad.status, 400);
});
