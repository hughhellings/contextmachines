// Turn a test off without deleting it (a turned-off test is left out of suite and PR runs but can still
// be run by hand): the app's switch, its saved file, and every run that leaves it out.
//   node --test cli/turn-off.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { after, describe, it } from "node:test";
import { markSignInOk } from "./accounts.ts";
import { readSaved, savedPathFor, slugOf, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import type { PlanStep } from "./app/contracts.ts";
import { createApp, type AppHost, type AppItem } from "./app/wire.ts";
import { colors } from "./term.ts";
import { runSuite, suiteSummary, TEST_EXIT } from "./test-command.ts";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-turn-off-"));
  dirs.push(d);
  return d;
};
const SITE = "https://shop.example.test/";

function save(testsDir: string, goal: string, o: { text?: string; disabled?: boolean } = {}) {
  const file = savedPathFor(testsDir, goal, SITE);
  writeSaved(file, { goal, url: SITE, steps: [{ title: "Look", intent: "Look", check: { kind: "text_visible", text: o.text ?? "Shop" }, actions: [] }], ...(o.disabled !== undefined ? { disabled: o.disabled } : {}) });
  return file;
}
function sink() {
  const w = new Writable({ write(chunk, _e, done) { w.text += String(chunk); done(); } }) as unknown as NodeJS.WriteStream & { text: string };
  w.text = "";
  return w;
}

describe("a saved test's file", () => {
  it("writes and reads disabled: true; false clears it; a save that doesn't say keeps the file's own", () => {
    const testsDir = join(tmp(), "tests");
    const file = save(testsDir, "Open the cart", { disabled: true });
    assert.equal(JSON.parse(readFileSync(file, "utf8")).disabled, true);
    assert.equal(readSaved(file).disabled, true);
    // A run that passed (or healed) saves it again without saying: it stays off.
    save(testsDir, "Open the cart");
    assert.equal(readSaved(file).disabled, true);
    save(testsDir, "Open the cart", { disabled: false });
    assert.equal(readSaved(file).disabled, undefined);
    assert.equal("disabled" in JSON.parse(readFileSync(file, "utf8")), false);
    // Anything but true is not off.
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), disabled: "yes" }));
    assert.equal(readSaved(file).disabled, undefined);
  });
});

describe("contextmachines test (the suite) and turned-off tests", () => {
  const opts = (outDir: string, out: NodeJS.WriteStream, said: string[], more: Record<string, unknown> = {}) => ({ outDir, testsDir: join(outDir, "tests"), vars: {}, mask: (w: string) => w, ai: undefined, out, c: colors(false), json: false, signedOut: true, minutes: 1, maxActions: 5, allowHosts: [], headed: false, usage: (w: string) => (said.push(w), 2), couldNot: (w: string) => (said.push(w), 3), ...more });

  it("leaves a turned-off test out, says so, and counts it apart (it doesn't change the exit)", async () => {
    const outDir = join(tmp(), "contextmachines");
    const testsDir = join(outDir, "tests");
    // It types a value not given, so it ends "couldn't run" before a browser opens: enough to see it was picked.
    save(testsDir, "Search for mugs", { text: "{needle}" });
    save(testsDir, "Open the cart", { disabled: true });
    const out = sink();
    const said: string[] = [];
    const exit = await runSuite(opts(outDir, out, said));
    assert.equal(exit, TEST_EXIT.couldNot, `${said.join("\n")}\n${out.text}`);
    assert.match(out.text, /1 saved test .*· 1 turned off/);
    assert.match(out.text, /Search for mugs/, "named by its goal");
    assert.match(out.text, /1 turned off/);
    assert.match(out.text, /Turned off {2}1 test \(open-the-cart\)/);
    assert.doesNotMatch(out.text, /open-the-cart.*passed/);
  });

  it("with every test turned off: nothing runs, said plainly, never a pass line", async () => {
    const outDir = join(tmp(), "contextmachines");
    save(join(outDir, "tests"), "Open the cart", { disabled: true });
    save(join(outDir, "tests"), "Open the shop", { disabled: true });
    const out = sink();
    const said: string[] = [];
    const exit = await runSuite(opts(outDir, out, said));
    assert.equal(exit, TEST_EXIT.pass, said.join("\n"));
    assert.match(out.text, /Nothing run: 2 tests turned off\. Run one by name to run it anyway\./);
    assert.doesNotMatch(out.text, /passed|✓/);
  });

  it("--last-failed leaves a turned-off test out too, even one whose last run failed", async () => {
    const outDir = join(tmp(), "contextmachines");
    save(join(outDir, "tests"), "Open the cart", { disabled: true });
    const dir = join(outDir, "runs", slugOf("Open the cart"), "12-a");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "result.json"), JSON.stringify({ goal: "Open the cart", url: SITE, verdict: "fail", steps: [], passed: 0, ms: 1, startedAt: "2026-11-12T10:00:00.000Z", actions: 0, friction: [] }));
    const out = sink();
    const said: string[] = [];
    assert.equal(await runSuite(opts(outDir, out, said, { lastFailed: true })), TEST_EXIT.pass, said.join("\n"));
    assert.match(out.text, /Nothing run: 1 test turned off/);
  });

  it("the summary line says turned off apart from not run", () => {
    assert.equal(suiteSummary({ passed: 2, failed: 0, notSure: 0, blocked: 0, couldNot: 0, off: 1 }), "2 passed · 0 failed · 0 not sure · 1 turned off");
  });
});

describe("the app: the switch, and the runs that leave a turned-off test out", () => {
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
    const test = async (goal: string, k: number) => ((await call("POST", `/api/projects/${pid}/tests`, { name: goal, goal, steps: [look(`s${k}`)], origin: "describe" })).body.test as { id: string; file: string }).id;
    return { app, call, pid, ran, outDir, dir, test };
  }

  it("POST /api/tests/:id { disabled } turns it off and on, writes it to its file, and refuses anything but true or false", async () => {
    const r = await rig();
    const id = await r.test("Open the cart", 1);
    const off = await r.call("POST", `/api/tests/${id}`, { disabled: true });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    const t = off.body.test as { disabled?: boolean; file: string };
    assert.equal(t.disabled, true);
    assert.equal(readSaved(join(r.dir, t.file)).disabled, true);
    const listed = (await r.call("GET", `/api/projects/${r.pid}/tests`)).body.tests as { id: string; disabled?: boolean }[];
    assert.equal(listed.find((x) => x.id === id)!.disabled, true);
    assert.equal((await r.call("POST", `/api/tests/${id}`, { disabled: "yes" })).status, 400);
    // Editing something else leaves it off.
    assert.equal(((await r.call("POST", `/api/tests/${id}`, { name: "Cart" })).body.test as { disabled?: boolean }).disabled, true);
    const on = await r.call("POST", `/api/tests/${id}`, { disabled: false });
    assert.equal((on.body.test as { disabled?: boolean }).disabled, undefined);
    assert.equal(readSaved(join(r.dir, t.file)).disabled, undefined);
  });

  it("Run all leaves it out and says how many; run on its own, it still runs", async () => {
    const r = await rig();
    const cart = await r.test("Open the cart", 1);
    await r.test("Search for mugs", 2);
    await r.call("POST", `/api/tests/${cart}`, { disabled: true });
    const all = await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    assert.equal(all.status, 202, JSON.stringify(all.body));
    assert.equal(all.body.off, 1);
    assert.deepEqual(r.ran[0]!.map((i) => i.goal), ["Search for mugs"]);
    const alone = await r.call("POST", "/api/runs", { projectId: r.pid, testId: cart, source: "manual" });
    assert.equal(alone.status, 202, JSON.stringify(alone.body));
    assert.equal(alone.body.off, undefined);
    assert.deepEqual(r.ran[1]!.map((i) => i.goal), ["Open the cart"]);
    // Every test off: Run all says so, nothing starts.
    const mugs = ((await r.call("GET", `/api/projects/${r.pid}/tests`)).body.tests as { id: string; goal: string }[]).find((t) => t.goal === "Search for mugs")!.id;
    await r.call("POST", `/api/tests/${mugs}`, { disabled: true });
    const none = await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    assert.equal(none.status, 400);
    assert.match(String(none.body.error), /Every test here is turned off/);
    assert.equal(r.ran.length, 2);
  });

  it("a group leaves it out (and refuses when every test in it is off)", async () => {
    const r = await rig();
    const a = await r.test("Open the cart", 1);
    const b = await r.test("Search for mugs", 2);
    const g = await r.call("POST", `/api/projects/${r.pid}/groups`, { name: "Shop", testIds: [a, b] });
    const gid = (g.body.group as { id: string }).id;
    await r.call("POST", `/api/tests/${a}`, { disabled: true });
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, groupId: gid, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(res.body.off, 1);
    assert.deepEqual(r.ran[0]!.map((i) => i.goal), ["Search for mugs"]);
    await r.call("POST", `/api/tests/${b}`, { disabled: true });
    const none = await r.call("POST", "/api/runs", { projectId: r.pid, groupId: gid, source: "manual" });
    assert.equal(none.status, 400);
    assert.match(String(none.body.error), /Every test in that group is turned off/);
  });

  it("Run failed leaves it out, even when its last run failed", async () => {
    const r = await rig();
    const cart = await r.test("Open the cart", 1);
    const mugs = await r.test("Search for mugs", 2);
    for (const [goal, id] of [["Open the cart", cart], ["Search for mugs", mugs]] as const) {
      const dir = join(r.outDir, "runs", slugOf(goal), "12-a");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "result.json"), JSON.stringify({ goal, url: SITE, verdict: "fail", steps: [], passed: 0, ms: 1, startedAt: "2026-11-12T10:00:00.000Z", actions: 0, friction: [] }));
      writeFileSync(join(dir, "app-run.json"), JSON.stringify({ testId: id }));
    }
    await r.call("POST", `/api/tests/${cart}`, { disabled: true });
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, failed: true, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(res.body.off, 1);
    assert.deepEqual(r.ran[0]!.map((i) => i.goal), ["Search for mugs"]);
  });

  it("a schedule never runs it, even one made for that test alone", async () => {
    const r = await rig();
    const cart = await r.test("Open the cart", 1);
    await r.test("Search for mugs", 2);
    await r.call("POST", `/api/tests/${cart}`, { disabled: true });
    r.app.data.scheduler.save(r.pid, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    await r.app.data.scheduler.tick(new Date("2026-11-18T10:00:05Z"));
    assert.deepEqual(r.ran[0]!.map((i) => i.goal), ["Search for mugs"]);
    r.app.data.store.data.schedules = [];
    const s = r.app.data.scheduler.save(r.pid, { preset: "hourly", timeZone: "UTC", target: { test: cart } });
    await r.app.data.scheduler.tick(new Date("2026-11-18T11:00:05Z"));
    assert.equal(r.ran.length, 1);
    const kept = r.app.data.store.data.schedules.find((x) => x.id === s.id) as { lastError?: string };
    assert.match(String(kept.lastError), /turned off: it wasn't run/);
  });
});
