// Re-run only what failed (a common test-runner option): the saved tests whose
// most recent run didn't pass, from the run folders; the CLI's --last-failed and the app's "Run failed".
//   node --test cli/last-failed.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { after, describe, it } from "node:test";
import { markSignInOk } from "./accounts.ts";
import { savedPathFor, slugOf, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import type { PlanStep } from "./app/contracts.ts";
import { createApp, type AppHost, type AppItem } from "./app/wire.ts";
import { lastDidntPass, lastRunOf, pickLastFailed } from "./last-failed.ts";
import { colors } from "./term.ts";
import { runSuite, runTestCommand, TEST_EXIT, TEST_OPTIONS } from "./test-command.ts";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-last-failed-"));
  dirs.push(d);
  return d;
};

const SITE = "https://shop.example.test/";
/** A run folder as the CLI and the app write it: runs/<slug of the goal>/<stamp>/result.json (and app-run.json). */
function run(outDir: string, goal: string, stamp: string, verdict: string, o: { url?: string; startedAt?: string; stopped?: string; meta?: Record<string, unknown> } = {}) {
  const dir = join(outDir, "runs", slugOf(goal), stamp);
  mkdirSync(dir, { recursive: true });
  const startedAt = o.startedAt ?? `2026-11-${stamp.slice(0, 2)}T10:00:00.000Z`;
  writeFileSync(join(dir, "result.json"), JSON.stringify({ goal, url: o.url ?? SITE, verdict, steps: [{ n: 1, title: "Look", intent: "Look", check: { kind: "text_visible", text: "Shop" }, verdict: verdict === "pass" ? "passed" : "failed", actions: [], ms: 100 }], passed: verdict === "pass" ? 1 : 0, ms: 1000, startedAt, actions: 1, friction: [], ...(o.stopped ? { stopped: o.stopped } : {}) }));
  if (o.meta) writeFileSync(join(dir, "app-run.json"), JSON.stringify(o.meta));
}
function save(testsDir: string, goal: string, o: { url?: string; text?: string } = {}) {
  const url = o.url ?? SITE;
  const file = savedPathFor(testsDir, goal, url);
  writeSaved(file, { goal, url, steps: [{ title: "Look", intent: "Look", check: { kind: "text_visible", text: o.text ?? "Shop" }, actions: [] }] });
  return file;
}
function sink() {
  const w = new Writable({ write(chunk, _e, done) { w.text += String(chunk); done(); } }) as unknown as NodeJS.WriteStream & { text: string };
  w.text = "";
  return w;
}

describe("picking the tests whose last run didn't pass", () => {
  it("takes the newest run of each saved test: FAIL, NOT SURE, BLOCKED and stopped are picked; PASS, FLAKY and never run are not", () => {
    const outDir = join(tmp(), "contextmachines");
    const testsDir = join(outDir, "tests");
    const runsDir = join(outDir, "runs");
    const goals = { fixed: "Open the cart", broke: "Search for mugs", unsure: "Check the about page", blocked: "Sign up for news", stopped: "Open the deals", flaky: "Open the help page", never: "Open the shop" };
    const t = Object.fromEntries(Object.entries(goals).map(([k, g]) => [k, { file: save(testsDir, g), saved: { goal: g } }])) as Record<keyof typeof goals, { file: string; saved: { goal: string } }>;
    run(outDir, goals.fixed, "10-a", "fail");
    run(outDir, goals.fixed, "12-a", "pass"); // fixed since: not picked
    run(outDir, goals.broke, "10-a", "pass");
    run(outDir, goals.broke, "12-a", "fail"); // broke since: picked
    run(outDir, goals.unsure, "11-a", "not_sure");
    run(outDir, goals.blocked, "11-a", "blocked");
    run(outDir, goals.stopped, "11-a", "pass", { stopped: "stopped by you" });
    run(outDir, goals.flaky, "11-a", "pass", { meta: { verdict: "flaky" } });
    const { failed, neverRun } = pickLastFailed(Object.values(t), runsDir, { testsDir });
    assert.deepEqual(failed.map((f) => f.saved.goal), [goals.broke, goals.unsure, goals.blocked, goals.stopped]);
    assert.equal(neverRun, 1);
    assert.equal(failed.find((f) => f.saved.goal === goals.stopped)!.last.word, "cancelled");
  });

  it("only counts runs of the same goal on the test's own site (or the --url address the suite moves it to)", () => {
    const outDir = join(tmp(), "contextmachines");
    const testsDir = join(outDir, "tests");
    const runsDir = join(outDir, "runs");
    const goal = "Search for mugs";
    const file = save(testsDir, goal);
    // Another site's run of the same goal, and a goal with the same slug, are not this test's.
    run(outDir, goal, "12-a", "fail", { url: "https://other.example.test/" });
    run(outDir, "Search for mugs!", "13-a", "fail");
    assert.equal(lastRunOf(runsDir, file, { goal }, { testsDir }), undefined);
    run(outDir, goal, "11-a", "pass");
    assert.equal(lastRunOf(runsDir, file, { goal }, { testsDir })!.word, "pass");
    // A preview address given with --url: its runs count.
    run(outDir, goal, "14-a", "fail", { url: "https://preview-42.example.test/" });
    assert.equal(lastRunOf(runsDir, file, { goal }, { testsDir, origin: "https://preview-42.example.test/" })!.word, "fail");
    // A result.json that can't be read is skipped, never a crash.
    mkdirSync(join(runsDir, slugOf(goal), "15-a"), { recursive: true });
    writeFileSync(join(runsDir, slugOf(goal), "15-a", "result.json"), "{ not json");
    assert.equal(lastRunOf(runsDir, file, { goal }, { testsDir })!.word, "pass");
  });

  it("the app's last run: anything but PASS or FLAKY didn't pass; no run, or one still going, isn't counted", () => {
    assert.equal(lastDidntPass(undefined), false);
    assert.equal(lastDidntPass({ status: "completed", verdict: "pass" }), false);
    assert.equal(lastDidntPass({ status: "completed", verdict: "flaky" }), false);
    assert.equal(lastDidntPass({ status: "running" }), false);
    for (const verdict of ["fail", "not_sure", "blocked"]) assert.equal(lastDidntPass({ status: "completed", verdict }), true, verdict);
    for (const status of ["cancelled", "error", "interrupted"]) assert.equal(lastDidntPass({ status }), true, status);
  });
});

describe("contextmachines test --last-failed", () => {
  it("is in the flag help", () => {
    assert.ok(TEST_OPTIONS.some(([flag, says]) => flag === "--last-failed" && /last run didn't pass/.test(says) && /never run/.test(says)));
  });

  it("goes with no goal only, and not with suggested tasks", async () => {
    const outDir = join(tmp(), "contextmachines");
    const said: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string) => (said.push(String(s)), true)) as typeof process.stderr.write;
    try {
      assert.equal(await runTestCommand(["open the cart", "--last-failed", "--out", outDir, "--url", SITE], { help: () => "" }), TEST_EXIT.usage);
      assert.equal(await runTestCommand(["--last-failed", "--all", "--out", outDir, "--url", SITE], { help: () => "" }), TEST_EXIT.usage);
    } finally {
      process.stderr.write = write;
    }
    assert.match(said.join(""), /--last-failed runs the saved tests whose last run didn't pass: run it with no goal/);
    assert.match(said.join(""), /--last-failed runs saved tests: --all doesn't go with it/);
  });

  it("with none failed: says so plainly and exits 0, running nothing", async () => {
    const outDir = join(tmp(), "contextmachines");
    const testsDir = join(outDir, "tests");
    save(testsDir, "Open the cart");
    save(testsDir, "Open the shop");
    run(outDir, "Open the cart", "12-a", "pass");
    const out = sink();
    const said: string[] = [];
    const exit = await runSuite({ lastFailed: true, outDir, testsDir, vars: {}, mask: (w) => w, ai: undefined, out, c: colors(false), json: false, signedOut: true, minutes: 1, maxActions: 5, allowHosts: [], headed: false, usage: (w) => (said.push(w), 2), couldNot: (w) => (said.push(w), 3) });
    assert.equal(exit, TEST_EXIT.pass, said.join("\n"));
    assert.match(out.text, /Nothing to run again: none of the 2 saved tests failed on its last run \(1 never run yet\)/);
    assert.doesNotMatch(out.text, /PASS/);
  });

  it("runs only the tests whose last run didn't pass", async () => {
    const outDir = join(tmp(), "contextmachines");
    const testsDir = join(outDir, "tests");
    save(testsDir, "Open the cart");
    // It types a value not given, so it ends "couldn't run" before any browser opens: enough to see it was picked.
    save(testsDir, "Search for mugs", { text: "{needle}" });
    run(outDir, "Open the cart", "12-a", "pass");
    run(outDir, "Search for mugs", "12-a", "fail");
    const out = sink();
    const said: string[] = [];
    const exit = await runSuite({ lastFailed: true, outDir, testsDir, vars: {}, mask: (w) => w, ai: undefined, out, c: colors(false), json: false, signedOut: true, minutes: 1, maxActions: 5, allowHosts: [], headed: false, usage: (w) => (said.push(w), 2), couldNot: (w) => (said.push(w), 3) });
    assert.equal(exit, TEST_EXIT.couldNot, `${said.join("\n")}\n${out.text}`);
    assert.match(out.text, /1 saved test .*whose last run didn't pass \(of 2\)/);
    assert.match(out.text, /Search for mugs/);
    assert.doesNotMatch(out.text, /Open the cart/);
  });
});

describe("the app's Run failed", () => {
  const look = (id: string): PlanStep => ({ id, title: "See the shop", intent: "Look at the shop", check: { kind: "text_visible", text: "Shop" }, kind: "assert", checkMode: "measured", enabled: true });
  async function rig() {
    const dir = tmp();
    const outDir = join(dir, "contextmachines");
    const ran: AppItem[][] = [];
    const host = {
      outDir, projectDir: dir, ai: undefined, vars: {}, mask: (s: string) => s, allowHosts: [], headed: false,
      emit: () => {}, busy: () => false, stop: async () => false, run: (items: AppItem[]) => void ran.push(items), begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
      viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1",
      accountsView: () => ({ ok: true, host: "shop.example.test", accounts: [] }),
    } as unknown as AppHost;
    markSignInOk(outDir, "shop.example.test");
    const app = createApp(host);
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await app.data.dispatch(method, path, body);
      return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
    };
    const made = await call("POST", "/api/projects", { name: "Shop", url: SITE });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const pid = (made.body.project as { id: string }).id;
    const test = async (goal: string, k: number) => ((await call("POST", `/api/projects/${pid}/tests`, { name: goal, goal, steps: [look(`s${k}`)], origin: "describe" })).body.test as { id: string }).id;
    return { call, pid, ran, outDir, test };
  }

  it("POST /api/runs { failed: true } runs only the tests whose last run didn't pass; with none, it says so", async () => {
    const r = await rig();
    const none = await r.call("POST", "/api/runs", { projectId: r.pid, failed: true, source: "manual" });
    assert.equal(none.status, 400);
    assert.match(String(none.body.error), /No test's last run failed/);
    const cart = await r.test("Open the cart", 1);
    const mugs = await r.test("Search for mugs", 2);
    await r.test("Open the shop", 3); // never run: left out
    run(r.outDir, "Open the cart", "12-a", "pass", { meta: { testId: cart } });
    run(r.outDir, "Search for mugs", "11-a", "pass", { meta: { testId: mugs } });
    run(r.outDir, "Search for mugs", "12-a", "not_sure", { meta: { testId: mugs } });
    const listed = await r.call("GET", `/api/projects/${r.pid}/tests`);
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const tests = listed.body.tests as { goal: string; last?: { status: string; verdict?: string } }[];
    assert.equal(tests.filter((t) => lastDidntPass(t.last)).length, 1, JSON.stringify(tests.map((t) => [t.goal, t.last?.verdict])));
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, failed: true, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.deepEqual(r.ran[0]!.map((i) => i.goal), ["Search for mugs"]);
  });
});
