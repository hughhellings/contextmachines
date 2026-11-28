// Planning and the app's tests: Suggest tests, a refused plan sent back once, the last step's guessed
// check, a generated sign-in test, the Tests list under ui --out, Assert cards. Scripted AIs on
// 127.0.0.1; no AI, no network.
//   node --test cli/app/engine/engine-planning.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../../../packages/scanner/src/tester/record.ts";
import { draftProvesNothing, runTest } from "../../../packages/scanner/src/tester/run.ts";
import { planTest, toCards } from "../../../packages/scanner/src/tester/plan.ts";
import { CouldNotRun, type PlannedStep, type TesterBrain } from "../../../packages/scanner/src/tester/types.ts";
import type { Ai } from "../../ai.ts";
import type { PlanStep } from "../contracts.ts";
import { startUi } from "../../ui-server.ts";
import { signedInFirst } from "../wire.ts";
import { History } from "../data/history.ts";
import { AppStore, OUT_DIRS } from "../data/projects.ts";
import { Tests } from "../data/tests.ts";
import { result as resultFx } from "../data/fixtures.ts";

let browser: Browser;
before(async () => { browser = await launch(); });

const dirs: string[] = [];
const servers: Server[] = [];
const tmp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
async function site(pages: (path: string) => string | undefined): Promise<string> {
  const s = createServer((req, res) => {
    const html = pages(req.url ?? "/");
    if (html === undefined) { res.statusCode = 404; return res.end("no"); }
    res.setHeader("content-type", "text/html"); res.end(html);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
}
after(async () => {
  await browser?.close();
  for (const s of servers) s.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("the app: Suggest tests", () => {
  it("POST /api/suggest with a project reaches the app's handler, not the classic one", async () => {
    const url = await site(() => `<!doctype html><meta charset="utf-8"><title>Garden shop</title><main><h1>Garden shop</h1><a href="/pricing">Pricing</a><a href="/about">About</a></main>`);
    const ai = { via: "a scripted AI", async ask() { return { text: JSON.stringify({ tasks: [{ goal: "Open the pricing page and see the prices", area: "pricing" }, { goal: "Open the About page", area: "about" }] }) }; } } as unknown as Ai;
    const dir = tmp("cm-ffb-suggest-");
    const ui = await startUi({ outDir: join(dir, "contextmachines"), testsDir: join(dir, "contextmachines", "tests"), projectDir: dir, ai, vars: {}, mask: (s) => s, allowHosts: [], headed: false, maxActions: 5 });
    try {
      const json = { "content-type": "application/json", "x-cm-token": ui.token };
      const made = await fetch(`${ui.origin}/api/projects`, { method: "POST", headers: json, body: JSON.stringify({ url }) });
      const pid = ((await made.json()) as { project: { id: string } }).project.id;
      const r = await fetch(`${ui.origin}/api/suggest`, { method: "POST", headers: json, body: JSON.stringify({ projectId: pid }) });
      const body = (await r.json()) as { tasks?: { goal: string }[]; error?: string };
      assert.equal(r.status, 200, JSON.stringify(body));
      assert.deepEqual(body.tasks?.map((t) => t.goal), ["Open the pricing page and see the prices", "Open the About page"]);
      // The classic page's { url } call still works (it starts its own job: 202).
      const classic = await fetch(`${ui.origin}/api/suggest`, { method: "POST", headers: json, body: JSON.stringify({ url }) });
      assert.equal(classic.status, 202);
    } finally {
      await ui.close();
    }
  });
});

describe("planning: a refused plan, or a check that holds at the start, is sent back once", () => {
  const home = `<!doctype html><meta charset="utf-8"><title>Garden shop</title><main><h1>Garden shop</h1><a href="/pricing">Pricing</a></main>`;
  const pricing = `<!doctype html><meta charset="utf-8"><title>Pricing</title><main><h1>Pricing</h1><p>Team plan: $12 a month</p></main>`;
  const pages = (p: string) => (p === "/pricing" ? pricing : home);
  const good: PlannedStep[] = [{ title: "Open Pricing", intent: "Click the Pricing link", check: { kind: "text_visible", text: "$12 a month" } }];
  const noCheck: PlannedStep[] = [{ title: "Open Pricing", intent: "Click the Pricing link", check: { kind: "none" } }];
  const heldAtStart: PlannedStep[] = [{ title: "Open Pricing", intent: "Click the Pricing link", check: { kind: "text_visible", text: "Garden shop" } }];
  const scripted = (plans: PlannedStep[][], problems: (string | undefined)[]): TesterBrain => ({
    async plan(_g, _u, _given, _start, problem) { problems.push(problem); return plans[Math.min(problems.length - 1, plans.length - 1)]!; },
    async decide(i) { const r = /\[(e\d+)\] link "Pricing"/.exec(i.snapshot)?.[1]; return r && !i.url.endsWith("/pricing") ? { type: "click", ref: r } : { type: "done" }; },
  });
  it("the terminal's run (runTest): a refused plan gets one more ask with the reason, and the run goes on", async () => {
    const url = await site(pages);
    const problems: (string | undefined)[] = [];
    const out = await runTest({ url, goal: "See the Team plan's price", dir: tmp("cm-ffb-replan-"), browser, brain: scripted([noCheck, good], problems), checkWaitMs: 1000 });
    assert.equal(out.result.verdict, "pass", JSON.stringify(out.result.steps.map((s) => s.reason)));
    assert.equal(problems.length, 2);
    assert.match(problems[1]!, /can't be used: the last step must have a real check/);
  });
  it("a second refused plan still ends the run (CouldNotRun), after 2 asks", async () => {
    const url = await site(pages);
    const problems: (string | undefined)[] = [];
    await assert.rejects(runTest({ url, goal: "See the Team plan's price", dir: tmp("cm-ffb-replan2-"), browser, brain: scripted([noCheck], problems), checkWaitMs: 1000 }), (e: unknown) => e instanceof CouldNotRun && /plan wasn't usable/.test(e.message));
    assert.equal(problems.length, 2);
  });
  it("the app's planner (planTest): a refused plan is asked again too", async () => {
    const url = await site(pages);
    const problems: (string | undefined)[] = [];
    const out = await planTest({ url, goal: "See the Team plan's price", browser, brain: scripted([noCheck, good], problems) });
    assert.equal(out.asks, 2);
    assert.deepEqual(out.steps.map((s) => s.check), [good[0]!.check]);
  });
  it("the app's planner: a check that already holds on the start page is flagged on its card, with no second ask", async () => {
    const url = await site(pages);
    const problems: (string | undefined)[] = [];
    const out = await planTest({ url, goal: "See the Team plan's price", browser, brain: scripted([heldAtStart, good], problems) });
    assert.equal(out.asks, 1);
    assert.match(out.steps[0]!.warning ?? "", /already holds on the start page/);
  });
  it("the reason a draft's step proves nothing reads as a sentence", () => {
    assert.equal(draftProvesNothing(true, "its check already held before the step, so it proves little", "the address contains \"/notes\""), "this step ran, but its check (the address contains \"/notes\") proves nothing: it already held before the step; the draft is kept: change this step's check to something that only shows once the step is done (like a confirmation message), and run it again");
    assert.match(draftProvesNothing(false, undefined, "x"), /^this step did nothing, and its check measured only what was there before it, so it proves nothing; /);
    assert.match(draftProvesNothing(false, "the test typed its check's words itself, so it proves little", "x"), /^this step did nothing, and its check \(x\) proves nothing: the test typed/);
  });
});

describe("the last step's guessed check: going back off the right page (fx-dupes)", () => {
  it("before going back, the second opinion looks at the page the step's action led to", async () => {
    const url = await site((p) => p === "/modal-open"
      ? `<!doctype html><meta charset="utf-8"><title>File</title><main><h1>You opened the shared file</h1><p>Opened from the dialog: report.pdf is open.</p></main>`
      : `<!doctype html><meta charset="utf-8"><title>Files</title><main><h1>Files</h1><section aria-label="Shared file"><p>Shared file: report.pdf</p><a href="/modal-open">Open</a></section></main>`);
    let judged = 0;
    const brain: TesterBrain = {
      async plan() { return [{ title: "Click the dialog's Open", intent: "In the Shared file dialog, click its Open", check: { kind: "url_contains", text: "report" } }]; },
      async decide(i) {
        if (i.url.includes("/modal-open")) return { type: "back" };
        const refs = [...i.snapshot.matchAll(/\[(e\d+)\] link "Open"/g)].map((m) => m[1]!);
        return refs.length ? { type: "click", ref: refs.at(-1)! } : { type: "stuck", why: "no Open" };
      },
      async judge(j) { judged++; return j.outline.includes("report.pdf is open") ? { reasoning: "The shared file opened.", evidence: ["report.pdf is open"], verdict: "holds" } : { reasoning: "Still the file list.", evidence: [], verdict: "fails" }; },
    };
    const out = await runTest({ url: `${url}dupes`, goal: "Open the dialog's \"Open\"", dir: tmp("cm-ffb-back-"), browser, brain, checkWaitMs: 500 });
    assert.equal(out.result.verdict, "pass", JSON.stringify({ judged, steps: out.result.steps.map((s) => [s.verdict, s.reason, s.actions.map((a) => a.label)]) }));
    assert.equal(judged, 2, "one second opinion, asked twice");
    assert.equal(out.result.steps[0]!.judged?.by, "second opinion");
    assert.ok(!out.result.steps[0]!.actions.some((a) => /back/i.test(a.label)), "it went back");
  });
});

describe("the app: a generated sign-in test (two Login cards)", () => {
  const card = (c: Partial<PlanStep> & Pick<PlanStep, "id" | "title" | "kind" | "check">): PlanStep => ({ intent: c.title, checkMode: "measured", enabled: true, ...c });
  it("the cards that open and fill the sign-in page are passed over; the last one checks signed in", () => {
    const cards = [
      card({ id: "s1", title: "Open the sign in page", kind: "login", check: { kind: "url_contains", text: "/login" }, accountLabel: "admin" }),
      card({ id: "s2", title: "Sign in with the admin account", kind: "login", check: { kind: "url_contains", text: "/login" }, accountLabel: "admin" }),
      card({ id: "s3", title: "Check the dashboard says Welcome back", kind: "assert", check: { kind: "text_visible", text: "Welcome back" } }),
    ];
    const r = signedInFirst(cards, "admin");
    assert.deepEqual([...r.skipped], [0]);
    assert.deepEqual(r.cards.map((c) => c.enabled), [false, true, true]);
    assert.deepEqual(r.cards[1]!.check, { kind: "signed_in" });
    assert.deepEqual(r.cards[2]!.check, cards[2]!.check);
    // A login card whose check is about the app, not the sign-in page, keeps it.
    const kept = signedInFirst([card({ id: "s1", title: "Sign in", kind: "login", check: { kind: "text_visible", text: "Dashboard" }, accountLabel: "admin" })], "admin");
    assert.deepEqual(kept.cards[0]!.check, { kind: "text_visible", text: "Dashboard" });
  });
});

describe("the app with ui --out: the Tests list knows its runs", () => {
  it("a run of a test saved under the --out folder belongs to that test", () => {
    const projectDir = tmp("cm-ffb-outp-");
    const out = tmp("cm-ffb-out-");
    OUT_DIRS.set(projectDir, out);
    try {
      const store = new AppStore(join(tmp("cm-ffb-app-"), "app"));
      const p = store.createProject({ url: "http://127.0.0.1:4000", dir: projectDir });
      const history = new History(store);
      const tests = new Tests(store, history);
      const t = tests.create(p.id, { name: "Pricing shows Team price", goal: "See the Team price", steps: [{ title: "Team price shows", intent: "Look at the prices", check: { kind: "text_visible", text: "$12 a month" }, kind: "assert" }] });
      assert.ok(t.file && !t.file.startsWith("contextmachines/"), `the test file is under --out: ${t.file}`);
      const run = join(out, "runs", "see-the-team-price", "20261117-100000");
      mkdirSync(run, { recursive: true });
      writeFileSync(join(run, "result.json"), JSON.stringify(resultFx({ goal: "See the Team price", url: "http://127.0.0.1:4000/" })));
      const listed = tests.list(p.id).find((x) => x.id === t.id)!;
      assert.equal(listed.last?.verdict, "pass", "the Tests list says Not run yet");
    } finally {
      OUT_DIRS.delete(projectDir);
    }
  });
});

describe("the app: an Assert card never carries actions", () => {
  it("a planned check step that also says to click is an Act card; one that only looks stays Assert", () => {
    const kinds = toCards([
      { title: "Check it shows in the notes list", intent: "Click the Notes link and look for 'Tomato plan'", check: { kind: "text_visible", text: "Tomato plan" } },
      { title: "Check the plans are listed", intent: "Look for the 'Open source' plan", check: { kind: "text_visible", text: "Open source" } },
      { title: "Verify the total", intent: "See that the basket total is $12", check: { kind: "text_visible", text: "$12" } },
    ]).map((c) => c.kind);
    assert.deepEqual(kinds, ["act", "assert", "assert"]);
  });
});
