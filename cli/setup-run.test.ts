// Setup steps for real (like test fixtures): the app's run with a Before and an After, on a local site
// that keeps records, with a real browser and a scripted AI. Before makes the record, the test sees it,
// After deletes it; a Before that doesn't pass leaves the test BLOCKED TEST_SETUP_FAILED and After not run.
//   node --test cli/setup-run.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { PlannedStep } from "../packages/scanner/src/tester/types.ts";
import type { Ai } from "./ai.ts";
import { GOAL_JUDGE_SYSTEM } from "../packages/scanner/src/tester/judge.ts";
import { ACT_SYSTEM, PLAN_SYSTEM } from "./test-command.ts";
import { startUi, type UiServer } from "./ui-server.ts";

let site: Server;
let siteUrl = "";
const records = new Set<string>();
const esc = (s: string) => s.replace(/[<>&"]/g, "");
const pageOf = (body: string) => `<!doctype html><html><head><title>Notes</title></head><body>${body}</body></html>`;

function startSite(): Promise<void> {
  site = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const html = (s: string) => res.writeHead(200, { "content-type": "text/html" }).end(s);
    if (url.pathname === "/make") {
      const name = esc(url.searchParams.get("name") ?? "").trim();
      if (name) records.add(name);
      return res.writeHead(303, { location: "/" }).end();
    }
    if (url.pathname === "/remove") {
      records.delete(esc(url.searchParams.get("name") ?? ""));
      return res.writeHead(303, { location: "/" }).end();
    }
    if (url.pathname === "/") {
      const list = records.size ? `<ul>${[...records].map((r) => `<li>Note ${r} <form action="/remove"><input type="hidden" name="name" value="${r}"><button>Remove ${r}</button></form></li>`).join("")}</ul>` : `<p>No notes yet</p>`;
      return html(pageOf(`<h1>Notes</h1>${list}<form action="/make"><label>Name <input name="name"></label> <button>Save</button></form><a href="/about">About</a>`));
    }
    if (url.pathname === "/about") return html(pageOf(`<h1>About</h1><a href="/">Notes</a>`));
    res.writeHead(404).end();
  });
  return new Promise((done) => site.listen(0, "127.0.0.1", () => {
    siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    done();
  }));
}

type Move = { click: string; role?: string } | { fill: string; value: string } | "done";
const step = (title: string, text: string, intent = title): PlannedStep => ({ title, intent, check: { kind: "text_visible", text } }) as PlannedStep;

const MAKE = "Make a note called Alpha if there isn't one";
const SEE = "See the note Alpha in the list";
const REMOVE = "Remove the note Alpha";
const MAKE_BAD = "Make a note called Beta";
const SEE_BAD = "See the note Beta in the list";
const REMOVE_BAD = "Remove the note Beta";
const FLAKY = "See the note Gamma in the list";
const PLANS: Record<string, { steps: PlannedStep[]; moves: Record<number, Move[]> }> = {
  // Fails the first time (Gamma isn't there yet; it only looks), and Gamma is there when it's planned again.
  [FLAKY]: { steps: [step("See Gamma", "Note Gamma")], moves: { 1: [] } },
  [MAKE]: { steps: [step("Add the note Alpha", "Note Alpha", "Type Alpha into Name and press Save")], moves: { 1: [{ fill: "Name", value: "Alpha" }, { click: "Save", role: "button" }] } },
  [SEE]: { steps: [step("See Alpha", "Note Alpha")], moves: { 1: [] } },
  [REMOVE]: { steps: [step("Remove Alpha", "No notes yet")], moves: { 1: [{ click: "Remove Alpha", role: "button" }] } },
  // A Before that never makes its record: it opens About and stops, so its check can't pass.
  [MAKE_BAD]: { steps: [step("Add the note Beta", "Note Beta", "Type Beta into Name and press Save")], moves: { 1: [{ click: "About" }] } },
  [SEE_BAD]: { steps: [step("See Beta", "Note Beta")], moves: { 1: [] } },
  [REMOVE_BAD]: { steps: [step("Remove Beta", "No notes yet")], moves: { 1: [] } },
};

/** The goals the scripted AI was asked to plan, in order, and what the test's planner was told. */
const planned: string[] = [];
const told: string[] = [];
function fakeAi(): Ai {
  const left = new Map(Object.entries(PLANS).map(([goal, p]) => [goal, Object.fromEntries(Object.entries(p.moves).map(([n, m]) => [n, [...m]]))]));
  const refOf = (snapshot: string, name: string, role = "\\w+") => new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot)?.[1] ?? "e9999";
  return {
    via: "a scripted AI",
    async ask(system: string, question: string) {
      const goal = /^Goal(?: of the whole test)?: (.*)$/m.exec(question)?.[1] ?? "";
      if (system.startsWith(PLAN_SYSTEM)) {
        planned.push(goal);
        told.push(question);
        if (goal === FLAKY && planned.filter((g) => g === FLAKY).length >= 2) records.add("Gamma");
        return { text: JSON.stringify({ steps: PLANS[goal]?.steps.map((s) => ({ ...s, check: { text: "", role: "", name: "", ...s.check } })) ?? [] }) };
      }
      if (system.startsWith(ACT_SYSTEM)) {
        const n = Number(/^Step (\d+) of/m.exec(question)?.[1]);
        const move = left.get(goal)?.[n]?.shift() ?? "done";
        const snapshot = question.slice(question.indexOf("<page_snapshot"));
        const base = { ref: "", value: "", key: "", direction: "", url: "", ms: 0, why: "" };
        const a = move === "done" ? { action: "done" } : "click" in move ? { action: "click", ref: refOf(snapshot, move.click, move.role) } : { action: "fill", ref: refOf(snapshot, move.fill), value: move.value };
        return { text: JSON.stringify({ ...base, ...a }) };
      }
      if (system.startsWith(GOAL_JUDGE_SYSTEM.slice(0, 60))) {
        const claim = /^Claim: (.*)$/m.exec(question)?.[1] ?? "";
        const evidence = claim.includes("Remove") ? "No notes yet" : `Note ${/Alpha|Beta/.exec(claim)?.[0] ?? ""}`;
        return { text: JSON.stringify({ reasoning: "The page shows it.", evidence: [evidence], verdict: question.includes(evidence) ? "holds" : "fails" }) };
      }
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

/** Every event of the job that runs `goal`, until it ends (the stream may replay an earlier job's first). */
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

const dirs: string[] = [];
let ui: UiServer;
let pid = "";
before(async () => {
  await startSite();
  const d = mkdtempSync(join(tmpdir(), "cm-setup-run-"));
  dirs.push(d);
  const outDir = join(d, "cm");
  ui = await startUi({ outDir, testsDir: join(outDir, "tests"), ai: fakeAi(), vars: {}, mask: (s) => s, allowHosts: [], headed: false, maxActions: 25, checkWaitMs: 1500, projectDir: d } as Parameters<typeof startUi>[0]);
  const made = await call(ui, "/api/projects", { url: siteUrl });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  pid = (made.body.project as { id: string }).id;
});
after(async () => {
  await ui?.close().catch(() => {});
  await new Promise<void>((done) => site.close(() => done()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Each test of the job by its goal: its result's verdict and code, or "not run". */
function outcomes(events: Record<string, unknown>[]): Record<string, string> {
  const job = events.find((e) => e.type === "job") as { tests: { id: string; goal: string; area: string }[] };
  const out: Record<string, string> = {};
  for (const t of job.tests) {
    const r = events.find((e) => e.type === "result" && e.id === t.id) as { result: { verdict: string; code?: string } } | undefined;
    const notRun = events.find((e) => e.type === "notrun" && e.id === t.id);
    out[t.goal] = r ? `${r.result.verdict}${r.result.code ? ` ${r.result.code}` : ""}` : notRun ? "not run" : "?";
  }
  return out;
}

describe("a run with a setup, for real", () => {
  it("asks once on an address not marked yours, then: Before makes the record, the test sees it, After removes it", async () => {
    const asked = await call(ui, "/api/runs", { projectId: pid, goal: SEE, before: MAKE, after: REMOVE, source: "manual" });
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    assert.match(String(asked.body.error), /^SETUP_NOT_CONFIRMED: /);
    assert.equal((await call(ui, "/api/setup-ok", { projectId: pid })).status, 200);
    const ended = untilJobEnd(ui, SEE);
    const res = await call(ui, "/api/runs", { projectId: pid, goal: SEE, before: MAKE, after: REMOVE, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const events = await ended;
    const job = events.find((e) => e.type === "job") as { tests: { goal: string; area: string }[] };
    assert.deepEqual(job.tests.map((t) => [t.goal, t.area]), [[MAKE, "Setup before the test"], [SEE, ""], [REMOVE, "Clean-up after the test"]]);
    const reasons = events.filter((e) => e.type === "result").map((e) => (e as { result: { steps: { verdict: string; reason?: string }[] } }).result.steps.map((s) => [s.verdict, s.reason]));
    assert.deepEqual(outcomes(events), { [MAKE]: "pass", [SEE]: "pass", [REMOVE]: "pass" }, JSON.stringify(reasons));
    assert.equal(records.size, 0, "After removed what Before made");
    // The test's planner was told what the setup did.
    const seeAsk = told[planned.indexOf(SEE)] ?? "";
    assert.match(seeAsk, /The setup before this test has already been done and passed: "Make a note called Alpha/);
  });
  it("a Before that doesn't pass: the test is BLOCKED TEST_SETUP_FAILED and never run; After isn't run", async () => {
    // The last job's browser closes just after its end: wait until the app takes a run again.
    for (let i = 0; i < 50; i++) {
      const r = await call(ui, "/api/stop", {});
      if (r.status === 200 && r.body.stopped === false) break;
      await new Promise((d) => setTimeout(d, 100));
    }
    const ended = untilJobEnd(ui, SEE_BAD);
    const at = planned.length;
    const res = await call(ui, "/api/runs", { projectId: pid, goal: SEE_BAD, before: MAKE_BAD, after: REMOVE_BAD, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const events = await ended;
    const got = outcomes(events);
    assert.notEqual(got[MAKE_BAD], "pass");
    assert.equal(got[SEE_BAD], "blocked TEST_SETUP_FAILED");
    assert.equal(got[REMOVE_BAD], "not run");
    // Only the setup was planned (once, or again after its step failed): the test and its After never ran.
    assert.ok(planned.slice(at).length >= 1 && planned.slice(at).every((g) => g === MAKE_BAD), JSON.stringify(planned.slice(at)));
  });

  it("a FAIL that changed nothing is tried once more; a pass then is FLAKY, never PASS", async () => {
    for (let i = 0; i < 50; i++) {
      const r = await call(ui, "/api/stop", {});
      if (r.status === 200 && r.body.stopped === false) break;
      await new Promise((d) => setTimeout(d, 100));
    }
    const ended = untilJobEnd(ui, FLAKY);
    const res = await call(ui, "/api/runs", { projectId: pid, goal: FLAKY, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const events = await ended;
    records.delete("Gamma");
    const result = events.find((e) => e.type === "result") as { result: { verdict: string }; flaky?: string };
    assert.equal(result.result.verdict, "pass");
    assert.match(String(result.flaky), /failed, then passed on try 2/);
    assert.ok(events.some((e) => e.type === "ev" && /Try 1 ended (FAIL|NOT SURE) and changed nothing/.test(String((e.e as { words?: string }).words))));
    const runs = events.filter((e) => e.type === "run").map((e) => (e.summary as { verdict?: string }).verdict);
    assert.equal(runs.length, 2, JSON.stringify(runs));
    assert.equal(runs.at(-1), "flaky");
    assert.notEqual(runs[0], "pass");
  });

  it("a group: its setup once first, its tests in order, a stop at the first that doesn't pass, its clean-up last", async () => {
    for (let i = 0; i < 50; i++) {
      const r = await call(ui, "/api/stop", {});
      if (r.status === 200 && r.body.stopped === false) break;
      await new Promise((d) => setTimeout(d, 100));
    }
    const card = (id: string, text: string) => ({ id, title: `See ${text}`, intent: `Look at the list for ${text}`, check: { kind: "text_visible", text }, kind: "assert", checkMode: "measured", enabled: true });
    const mk = async (name: string, goal: string, text: string) => ((await call(ui, `/api/projects/${pid}/tests`, { name, goal, steps: [card("c1", text)], origin: "describe" })).body.test as { id: string }).id;
    const ids = [await mk("One", "Check note Alpha is listed", "Note Alpha"), await mk("Two", "Check note Zeta is listed", "Note Zeta"), await mk("Three", "Check note Alpha is still listed", "Note Alpha")];
    const g = await call(ui, `/api/projects/${pid}/groups`, { name: "Notes", testIds: ids, before: MAKE, after: REMOVE, stopOnFail: true });
    const gid = (g.body.group as { id: string }).id;
    assert.equal((await call(ui, "/api/setup-ok", { projectId: pid })).status, 200);
    // Waits for this job by one of its own tests: the stream may first replay an earlier job with the same setup.
    const ended = untilJobEnd(ui, "Check note Alpha is still listed");
    const res = await call(ui, "/api/runs", { projectId: pid, groupId: gid, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const got = outcomes(await ended);
    assert.equal(got[MAKE], "pass", JSON.stringify(got));
    assert.equal(got["Check note Alpha is listed"], "pass", JSON.stringify(got));
    assert.notEqual(got["Check note Zeta is listed"], "pass", JSON.stringify(got));
    assert.equal(got["Check note Alpha is still listed"], "not run", JSON.stringify(got));
    assert.equal(got[REMOVE], "pass", JSON.stringify(got));
    assert.equal(records.size, 0, "the group's clean-up removed what its setup made");
  });
});
