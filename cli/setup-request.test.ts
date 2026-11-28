// Test data set up through the app's own server (project tools such as seed_expenses / reset_expenses):
// a Before/After that is an HTTP request, declared in the test or the project file, or read from a goal's
// leading clauses when the project declares a tool for them (or a local site documents the endpoint).
// Same origin only; on a non-local host only what the project file declares; the log never has the body.
// Our own small local site (records kept in memory), a real browser and a scripted AI for the app's run.
//   node --test cli/setup-request.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { PlannedStep } from "../packages/scanner/src/tester/types.ts";
import type { Ai } from "./ai.ts";
import { GOAL_JUDGE_SYSTEM } from "../packages/scanner/src/tester/judge.ts";
import { ACT_SYSTEM, PLAN_SYSTEM, runTestCommand } from "./test-command.ts";
import { startUi, type UiServer } from "./ui-server.ts";
import { clausesOf, documentedTools, goalSetupRequests, parseRequestWords, readProjectTools, requestRefusal, requestsOfWords, runSetupRequest, toolsFromConfig, toolsFromOpenApi, type ProjectTool } from "./setup-request.ts";
import { primeLocalHost } from "../packages/scanner/src/tester/act.ts";
// A .test name is local only once looked up (act.ts primeLocalHost): this one resolves nowhere, so nothing can be sent there.
await primeLocalHost("http://app.test/");

let site: Server;
let siteUrl = "";
let records: string[] = [];
const hits: { method: string; path: string; body: string }[] = [];
let documented = false;
const OPENAPI = { openapi: "3.0.0", paths: { "/api/seed": { post: { operationId: "seedNotes", summary: "Seed N notes", requestBody: { content: { "application/json": { schema: { properties: { count: { type: "integer" } } } } } } } }, "/api/reset": { post: { operationId: "resetNotes" } }, "/api/notes/{id}": { delete: { operationId: "deleteNote" } } } };

function startSite(): Promise<void> {
  site = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (url.pathname.startsWith("/api/") || url.pathname === "/openapi.json") hits.push({ method: req.method ?? "", path: url.pathname, body });
      const json = (status: number, o: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o));
      if (url.pathname === "/openapi.json") return documented ? json(200, OPENAPI) : json(404, { error: "not found" });
      if (url.pathname === "/api/reset" && req.method === "POST") {
        records = [];
        return json(200, { ok: true });
      }
      if (url.pathname === "/api/seed" && req.method === "POST") {
        const o = JSON.parse(body || "{}") as { count?: number; name?: string };
        if (o.name) records.push(o.name);
        for (let i = 0; i < (o.count ?? 0); i++) records.push(`Seeded ${records.length + 1}`);
        return json(200, { total: records.length });
      }
      if (url.pathname === "/api/broken") return json(500, { error: "boom" });
      if (url.pathname === "/") {
        return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><title>Notes</title></head><body><h1>Notes</h1>${records.length ? `<ul>${records.map((r) => `<li>Note ${r.replace(/[<>&"]/g, "")}</li>`).join("")}</ul>` : "<p>No notes yet</p>"}</body></html>`);
      }
      json(404, { error: "not found" });
    });
  });
  return new Promise((done) => site.listen(0, "127.0.0.1", () => {
    siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    done();
  }));
}

const TOOLS: ProjectTool[] = toolsFromConfig([
  { name: "seed_notes", method: "post", path: "/api/seed", body: { count: "{count}" }, description: "Seed N notes" },
  { name: "reset_notes", method: "POST", path: "/api/reset" },
  { name: "bad", method: "TRACE", path: "/x" },
  { name: "offsite", method: "GET", path: "https://elsewhere.example/x" },
]);

describe("reading a setup request", () => {
  it("a Before written as one request: method, path, JSON body", () => {
    assert.deepEqual(parseRequestWords('POST /api/seed {"count":2}'), { method: "POST", path: "/api/seed", body: { count: 2 } });
    assert.deepEqual(parseRequestWords("delete /api/notes/3"), { method: "DELETE", path: "/api/notes/3" });
    assert.equal(parseRequestWords("make a note called 'CM test'"), undefined);
    assert.equal(parseRequestWords("POST /api/seed {not json"), undefined);
    assert.equal(parseRequestWords("POST //evil.example/x"), undefined);
  });
  it("the project file's tools: bad entries (an unknown method, a full address) are left out", () => {
    assert.deepEqual(TOOLS.map((t) => [t.name, t.method, t.declared]), [["seed_notes", "POST", true], ["reset_notes", "POST", true]]);
  });
  it("reads a project file's tools from its folder; none when there's no file", () => {
    const d = mkdtempSync(join(tmpdir(), "cm-setup-req-"));
    try {
      assert.deepEqual(readProjectTools(d), []);
      writeFileSync(join(d, "contextmachines.config.json"), JSON.stringify({ url: "http://127.0.0.1:1/", tools: [{ name: "reset_notes", method: "POST", path: "/api/reset" }] }));
      assert.equal(readProjectTools(d)[0]?.path, "/api/reset");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it("splits a goal into clauses outside quotes", () => {
    assert.deepEqual(clausesOf('reset all notes, seed exactly 2 notes, reload the page, then delete "Note 1, the first" and confirm').map((c) => c.text), ["reset all notes", "seed exactly 2 notes", "reload the page", 'delete "Note 1, the first" and confirm']);
  });
});

describe("a goal's leading setup clauses", () => {
  it("become the declared tools' requests, numbers filled in; the rest of the goal stays in its own words", () => {
    const got = goalSetupRequests('reset all notes, seed exactly 2 notes, reload the page, then delete "Seeded 1" and confirm', TOOLS);
    assert.deepEqual(got?.requests.map((r) => r.request), [{ method: "POST", path: "/api/reset", declared: true }, { method: "POST", path: "/api/seed", body: { count: 2 }, declared: true }]);
    assert.equal(got?.rest, 'reload the page, then delete "Seeded 1" and confirm');
    assert.deepEqual(goalSetupRequests("seed four notes, then filter to Travel", TOOLS)?.requests[0]?.request.body, { count: 4 });
  });
  it("only leading clauses with a setup verb (or 'via the API'): the flow under test is never done by a request", () => {
    const withAdd = [...TOOLS, ...toolsFromConfig([{ name: "add_note", method: "POST", path: "/api/seed", body: { name: "x" } }])];
    assert.equal(goalSetupRequests("add a note, then check it is listed", withAdd), undefined);
    assert.ok(goalSetupRequests("add a note via the API, then check it is listed", withAdd));
    assert.equal(goalSetupRequests("open the notes, then reset all notes", TOOLS), undefined, "not a leading clause");
  });
  it("nothing when every clause is setup (nothing left to test), a number is missing, or no tool fits", () => {
    assert.equal(goalSetupRequests("reset all notes, seed 2 notes", TOOLS), undefined);
    assert.equal(goalSetupRequests("seed some notes, then look at them", TOOLS), undefined);
    assert.equal(goalSetupRequests("reset all invoices, then look at them", TOOLS), undefined);
    assert.equal(goalSetupRequests("reset all notes, then look", []), undefined);
  });
  it("a Before's words naming the project's tools are requests; words that aren't stay words", () => {
    assert.deepEqual(requestsOfWords("reset all notes, then seed 3 notes", TOOLS)?.map((r) => r.body ?? null), [null, { count: 3 }]);
    assert.equal(requestsOfWords("make a note called 'CM test'", TOOLS), undefined);
    assert.equal(requestsOfWords('POST /api/seed {"count":1}', TOOLS)?.[0]?.declared, true);
    assert.equal(requestsOfWords('POST /api/other {"count":1}', TOOLS)?.[0]?.declared, false);
  });
});

describe("traps: a request never stands in for the flow under test", () => {
  it("a goal that only clears and then checks is testing the clearing, not setting up", () => {
    assert.equal(goalSetupRequests("reset all notes, then check no notes are listed", TOOLS), undefined);
    assert.equal(goalSetupRequests("clear all notes, then verify the list is empty", [...TOOLS, ...toolsFromConfig([{ name: "clear_notes", method: "POST", path: "/api/reset" }])]), undefined);
    assert.ok(goalSetupRequests("reset all notes via the API, then check no notes are listed", TOOLS), "said via the API");
    assert.ok(goalSetupRequests("seed 2 notes, then check both are listed", TOOLS), "seeding then checking is a test of the list");
    assert.ok(goalSetupRequests("reset all notes, then check the empty message, then add a note", TOOLS), "more than a check is left");
  });
  it("a one-word tool name ('reset') is not enough on its own: it needs 'via the API'", () => {
    const generic = toolsFromConfig([{ name: "reset", method: "POST", path: "/api/reset" }]);
    assert.equal(goalSetupRequests("reset your password, then sign in", generic), undefined);
    assert.equal(requestsOfWords("reset your password", generic), undefined);
    assert.ok(goalSetupRequests("reset via the API, then sign in", generic));
  });
  it("several requests written out, one after '; ' or per line; a JSON body with commas stays whole", () => {
    assert.deepEqual(requestsOfWords('POST /api/reset; POST /api/seed {"count":2,"kind":"a"}', TOOLS), [{ method: "POST", path: "/api/reset", declared: true }, { method: "POST", path: "/api/seed", body: { count: 2, kind: "a" }, declared: true }]);
    assert.equal(requestsOfWords("POST /api/reset\nPOST /api/x {bad", TOOLS), undefined);
  });
});

describe("where a setup request may go", () => {
  it("only the test's own origin", () => {
    assert.match(String(requestRefusal("http://127.0.0.1:4000/", { method: "GET", path: "//evil.example/x" })), /own site/);
    assert.equal(requestRefusal("http://127.0.0.1:4000/app", { method: "POST", path: "/api/seed" }), undefined);
  });
  it("on a host that isn't local or a test one, only what the project file declares", () => {
    assert.match(String(requestRefusal("https://shop.example.com/", { method: "POST", path: "/api/seed" })), /project file .*declares/);
    assert.equal(requestRefusal("https://shop.example.com/", { method: "POST", path: "/api/seed", declared: true }), undefined);
    assert.equal(requestRefusal("http://app.test/", { method: "POST", path: "/api/seed" }), undefined);
  });
  it("documented endpoints are looked for on a local host only, and paths with a slot are left out", async () => {
    let fetched = 0;
    const counting = (async () => {
      fetched++;
      throw new Error("no");
    }) as unknown as typeof fetch;
    assert.deepEqual(await documentedTools("https://shop.example.com/", counting), []);
    assert.equal(fetched, 0);
    assert.deepEqual(toolsFromOpenApi(OPENAPI).map((t) => [t.name, t.path, t.declared]), [["seedNotes", "/api/seed", false], ["resetNotes", "/api/reset", false]]);
  });
});

const dirs: string[] = [];
before(async () => {
  await startSite();
});
after(async () => {
  await new Promise<void>((done) => site.close(() => done()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("sending a setup request", () => {
  it("logs method, path and status, never the body", async () => {
    hits.length = 0;
    const o = await runSetupRequest(siteUrl, { method: "POST", path: "/api/seed?token=abc", body: { name: "secret-body-value" } });
    assert.equal(o.ok, true);
    assert.equal(o.line, "POST /api/seed?… → 200");
    assert.doesNotMatch(JSON.stringify(o), /secret-body-value|abc/);
    assert.equal(hits[0]?.body, JSON.stringify({ name: "secret-body-value" }));
    const bad = await runSetupRequest(siteUrl, { method: "POST", path: "/api/broken" });
    assert.equal(bad.ok, false);
    assert.equal(bad.line, "POST /api/broken → 500");
    records = [];
  });
  it("a goal whose setup request fails is BLOCKED TEST_SETUP_FAILED before the browser opens (--json)", async () => {
    const d = mkdtempSync(join(tmpdir(), "cm-setup-req-cli-"));
    dirs.push(d);
    writeFileSync(join(d, "contextmachines.config.json"), JSON.stringify({ tools: [{ name: "seed_notes", method: "POST", path: "/api/broken", body: { count: "{count}" } }] }));
    const cwd = process.cwd();
    const write = process.stdout.write.bind(process.stdout);
    const errWrite = process.stderr.write.bind(process.stderr);
    let out = "";
    let err = "";
    process.chdir(d);
    process.stdout.write = ((s: string, ...more: unknown[]) => (typeof s === "string" && s.startsWith('{"ok"') ? ((out += s), true) : (write as (...a: unknown[]) => boolean)(s, ...more))) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => ((err += s), true)) as typeof process.stderr.write;
    let code: number;
    try {
      code = await runTestCommand(["seed 2 notes, then see the notes listed", "--url", siteUrl, "--json", "--out", join(d, "cm")], { help: () => "" });
    } finally {
      process.stdout.write = write;
      process.stderr.write = errWrite;
      process.chdir(cwd);
    }
    const said = JSON.parse(out.trim().split("\n").at(-1)!) as { verdict: string; code: string };
    assert.deepEqual([said.verdict, said.code], ["blocked", "TEST_SETUP_FAILED"]);
    assert.equal(code, 4);
    assert.match(err, /Setup request: POST \/api\/broken → 500/);
    assert.doesNotMatch(err, /"count"/);
  });
  it("a local site's documented endpoint is used for a goal's setup words; with none documented, nothing is sent", async () => {
    documented = true;
    const docs = await documentedTools(siteUrl);
    const got = goalSetupRequests("reset all notes via the API, seed 2 notes via the API, then look at them", docs);
    assert.deepEqual(got?.requests.map((r) => [r.request.path, r.request.body ?? null, r.request.declared]), [["/api/reset", null, false], ["/api/seed", { count: 2 }, false]]);
    // Only documented, not declared: the goal must say it goes through the API.
    assert.equal(goalSetupRequests("reset all notes, seed 2 notes, then look at them", docs), undefined);
    documented = false;
    assert.deepEqual(await documentedTools(siteUrl), []);
  });
});

// The app's run: a Before that is a request makes the records with no browser, the test sees them, the After request removes them.
const SEE = "See the note Seeded 1 in the list";
const step = (title: string, text: string): PlannedStep => ({ title, intent: title, check: { kind: "text_visible", text } }) as PlannedStep;
function fakeAi(): Ai {
  return {
    via: "a scripted AI",
    async ask(system: string, question: string) {
      if (system.startsWith(PLAN_SYSTEM)) return { text: JSON.stringify({ steps: [{ ...step("See Seeded 1", "Note Seeded 1"), check: { text: "Note Seeded 1", role: "", name: "", kind: "text_visible" } }] }) };
      if (system.startsWith(ACT_SYSTEM)) return { text: JSON.stringify({ action: "done", ref: "", value: "", key: "", direction: "", url: "", ms: 0, why: "" }) };
      if (system.startsWith(GOAL_JUDGE_SYSTEM.slice(0, 60))) return { text: JSON.stringify({ reasoning: "The page shows it.", evidence: ["Note Seeded 1"], verdict: question.includes("Note Seeded 1") ? "holds" : "fails" }) };
      throw new Error(`unexpected ask: ${system.slice(0, 60)}`);
    },
  } as unknown as Ai;
}
function call(ui: UiServer, path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: ui.port, method: "POST", path, headers: { host: `127.0.0.1:${ui.port}`, "content-type": "application/json", "x-cm-token": ui.token } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
function untilJobEnd(ui: UiServer, goal: string, ms = 120_000): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const seen: Record<string, unknown>[] = [];
    const timer = setTimeout(() => (req.destroy(), reject(new Error(`no jobEnd in ${ms}ms; saw ${seen.map((e) => e.type).join(", ")}`))), ms);
    const req = request({ host: "127.0.0.1", port: ui.port, path: `/events?t=${ui.token}`, headers: { host: `127.0.0.1:${ui.port}` } }, (res) => {
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        buf += c;
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const data = buf.slice(0, i).split("\n").find((l) => l.startsWith("data: "));
          buf = buf.slice(i + 2);
          if (!data) continue;
          const e = JSON.parse(data.slice(6)) as Record<string, unknown>;
          if (e.type === "job") seen.length = 0;
          seen.push(e);
          const job = seen.find((x) => x.type === "job") as { tests?: { goal: string }[] } | undefined;
          if (e.type === "jobEnd" && job?.tests?.some((t) => t.goal === goal)) {
            clearTimeout(timer);
            req.destroy();
            resolve(seen);
          }
        }
      });
    });
    req.on("error", () => {});
    req.end();
  });
}
function outcomes(events: Record<string, unknown>[]): Record<string, string> {
  const job = events.find((e) => e.type === "job") as { tests: { id: string; goal: string }[] };
  const out: Record<string, string> = {};
  for (const t of job.tests) {
    const r = events.find((e) => e.type === "result" && e.id === t.id) as { result: { verdict: string; code?: string } } | undefined;
    const notRun = events.find((e) => e.type === "notrun" && e.id === t.id);
    out[t.goal] = r ? `${r.result.verdict}${r.result.code ? ` ${r.result.code}` : ""}` : notRun ? "not run" : "?";
  }
  return out;
}

describe("the app's run with request setup steps", () => {
  let ui: UiServer;
  let pid = "";
  before(async () => {
    const d = mkdtempSync(join(tmpdir(), "cm-setup-req-ui-"));
    dirs.push(d);
    const outDir = join(d, "cm");
    ui = await startUi({ outDir, testsDir: join(outDir, "tests"), ai: fakeAi(), vars: {}, mask: (s) => s, allowHosts: [], headed: false, maxActions: 25, checkWaitMs: 1500, projectDir: d } as Parameters<typeof startUi>[0]);
    const made = await call(ui, "/api/projects", { url: siteUrl });
    pid = (made.body.project as { id: string }).id;
    assert.equal((await call(ui, "/api/setup-ok", { projectId: pid })).status, 200);
  });
  after(async () => {
    await ui?.close().catch(() => {});
  });
  it("Before POST seeds, the test sees it, After POST resets; a failing Before request blocks the test and skips After", async () => {
    records = [];
    hits.length = 0;
    const ended = untilJobEnd(ui, SEE);
    const res = await call(ui, "/api/runs", { projectId: pid, goal: SEE, before: 'POST /api/seed {"count":1}', after: "POST /api/reset", source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const got = outcomes(await ended);
    assert.deepEqual(got, { 'POST /api/seed {"count":1}': "pass", [SEE]: "pass", "POST /api/reset": "pass" });
    assert.deepEqual(hits.map((h) => `${h.method} ${h.path}`), ["POST /api/seed", "POST /api/reset"]);
    assert.deepEqual(records, []);

    for (let i = 0; i < 50; i++) {
      const r = await call(ui, "/api/stop", {});
      if (r.status === 200 && r.body.stopped === false) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    hits.length = 0;
    const ended2 = untilJobEnd(ui, "POST /api/broken");
    await call(ui, "/api/runs", { projectId: pid, goal: SEE, before: "POST /api/broken", after: "POST /api/reset", source: "manual" });
    const got2 = outcomes(await ended2);
    assert.deepEqual(got2, { "POST /api/broken": "blocked TEST_SETUP_FAILED", [SEE]: "blocked TEST_SETUP_FAILED", "POST /api/reset": "not run" });
    assert.deepEqual(hits.map((h) => `${h.method} ${h.path}`), ["POST /api/broken"]);
  });
});
