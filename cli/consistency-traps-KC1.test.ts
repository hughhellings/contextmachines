// KC1: a NOT SURE or FAIL keeps a draft (draft.ts), so the same test checks the same things every run.
// The REAL tester on local pages, a scripted TesterBrain, no real AI.
// Wrong-PASS traps first: a draft is never a pass, a draft's end judges are asked again (S0), a weaker re-plan is
// never kept (rankHeld), a plain test that passed is never replaced by a draft; then the draft's own rules: the
// passed prefix replays with no AI and the pending steps are done against the same checks, as a fresh run's are.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=6 cli/consistency-traps-KC1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, readSaved, writeSaved, type SavedStep, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { mayWriteDraft } from "../packages/scanner/src/tester/draft.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { DRAFT_END_NO_AI, DRAFT_NO_AI, runTest, type RunOutcome } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { onDiskAt } from "./test-command.ts";

const SAY = process.env.TRAPS_SAY === "1";
const doc = (title: string, body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main>${body}</main>${script ? `<script>${script}</script>` : ""}</body></html>`;
/** Whether the alerts button works (the site fixed or not). */
let alertsWork = false;
/** Whether the order's Mark as packed button works. */
let confirmWorks = true;
const PAGES: Record<string, () => string> = {
  "/shop/": () => doc("Shop", `<h1>Welcome to the shop</h1><nav><a href="/shop/settings">Preferences</a></nav>`),
  "/shop/settings": () => doc("Account options", `<h1>Account options</h1><button id="al">Turn on alerts</button><p id="msg"></p><a href="/shop/">Back to shop</a>`, alertsWork ? `document.getElementById("al").addEventListener("click", () => { document.getElementById("msg").textContent = "Alerts are on"; });` : ""),
  "/order/": () => doc("Order 1042", `<h1>Order 1042</h1><p>Details</p><button id="sd">Show details</button><div id="more"></div>`, `document.getElementById("sd").addEventListener("click", () => { document.getElementById("more").innerHTML = '<p>Details: 2 mugs</p><button id="cf">Mark as packed</button><p id="done"></p>'; ${confirmWorks ? `document.getElementById("cf").addEventListener("click", () => { document.getElementById("done").textContent = "Marked as packed"; });` : ""} });`),
  "/notes/": () => doc("Your notes", `<h1>Your notes</h1><p>Signed in as Pat</p><ul><li>Old note</li></ul>`),
  "/basket/": () => doc("Basket", `<h1>Basket</h1><ul><li>item</li><li>item</li></ul>`),
  "/form/": () => doc("Profile", `<h1>Profile</h1><a href="/form/edit">Edit profile</a>`),
  "/form/edit": () => doc("Edit profile", `<h1>Edit your profile</h1>${alertsWork ? "<p>Profile saved</p>" : ""}`),
};

let server: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-kc1-"));
  dirs.push(d);
  return d;
};
before(async () => {
  server = createServer((req, res) => {
    const page = PAGES[(req.url ?? "").split("?")[0]!];
    if (!page) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page());
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refIn = (snapshot: string, role: string, name: string) => new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${esc(name)}"`).exec(snapshot)?.[1] ?? "e9999";
type Move = { role: string; name: string };
/**
 * A scripted AI: plans `plans` in turn (the last one again after that), and does each step's moves by its title,
 * once each, then says done. Counts every ask, and which step each decide was for. A judge, when `judge` says one.
 */
function scripted(o: { plans?: PlannedStep[][]; moves?: Record<string, Move[]>; judge?: JudgeAnswer["verdict"] } = {}) {
  const used = new Map<string, number>();
  const brain: TesterBrain & { planAsks: number; decides: number[]; judgeAsks: number } = {
    planAsks: 0,
    decides: [],
    judgeAsks: 0,
    async plan() {
      const p = o.plans?.[Math.min(brain.planAsks, (o.plans?.length ?? 1) - 1)];
      brain.planAsks++;
      if (!p) throw new Error("no plan scripted");
      return p.map((s) => ({ ...s }));
    },
    async decide(input: DecideInput): Promise<Action> {
      brain.decides.push(input.n);
      const key = `${input.n}:${input.step.title}`;
      const k = used.get(key) ?? 0;
      const m = o.moves?.[input.step.title]?.[k];
      used.set(key, k + 1);
      return m ? { type: "click", ref: refIn(input.snapshot, m.role, m.name) } : { type: "done" };
    },
  };
  if (o.judge) {
    brain.judge = async () => {
      brain.judgeAsks++;
      return { reasoning: "scripted", evidence: [], verdict: o.judge! };
    };
  }
  return brain;
}
const said = (out: RunOutcome) => out.result.steps.map((s) => `${s.n} ${s.verdict}${s.weak ? " (weak)" : ""}: ${s.reason ?? ""}`).join(" | ");
const log = (name: string, out: RunOutcome) => {
  if (SAY) process.stderr.write(`[KC1] ${name}: ${out.result.verdict.toUpperCase()} · ${said(out)}\n`);
};
/** A saved file of the draft, read back as the next run gets it. */
function keep(test: Omit<SavedTest, "version" | "savedAt">): SavedTest {
  const path = join(dir(), "t.json");
  writeSaved(path, test);
  return readSaved(path);
}
const click = (role: string, name: string): CachedAction => ({ type: "click", target: { role, name, nth: 0 } });

// The shop: open Preferences, turn on alerts, back to the shop. Broken: the alerts button does nothing.
const SHOP_GOAL = "Open Preferences, turn on alerts and check it says Alerts are on, then go back to the shop";
const SHOP_PLAN: PlannedStep[] = [
  { title: "Open Preferences", intent: "Click the Preferences link.", check: { kind: "text_visible", text: "Account options" } },
  { title: "Turn on alerts", intent: "Click the Turn on alerts button.", check: { kind: "text_visible", text: "Alerts are on" } },
  { title: "Go back to the shop", intent: "Click the Back to shop link.", check: { kind: "text_visible", text: "Welcome to the shop" } },
];
const SHOP_MOVES: Record<string, Move[]> = { "Open Preferences": [{ role: "link", name: "Preferences" }], "Turn on alerts": [{ role: "button", name: "Turn on alerts" }], "Go back to the shop": [{ role: "link", name: "Back to shop" }] };
/** The same plan with another check on its last step: what a fresh plan might say the next time. */
const SHOP_PLAN_OTHER: PlannedStep[] = [SHOP_PLAN[0]!, SHOP_PLAN[1]!, { ...SHOP_PLAN[2]!, check: { kind: "url_contains", text: "/shop/" } }];

describe("KC1 trap 2: run 1 FAIL at step 2 of 3 keeps a draft; run 2 replays step 1 with no AI and does the same checks", () => {
  it("the same checks every run, no new plan, and the first full pass saves a plain test", async () => {
    alertsWork = false;
    const url = `${base}/shop/`;
    const first = scripted({ plans: [SHOP_PLAN], moves: SHOP_MOVES });
    const run1 = await runTest({ goal: SHOP_GOAL, url, dir: dir(), browser, brain: first, checkWaitMs: 800 });
    log("trap 2 run 1", run1);
    assert.equal(run1.result.verdict, "fail", said(run1));
    assert.equal(run1.save, undefined);
    assert.ok(run1.draft, "a FAIL keeps a draft");
    assert.equal(run1.draft.draft, true);
    assert.equal(run1.draft.pendingFrom, 1);
    assert.ok(run1.draft.steps[0]!.actions?.length, "the step that passed keeps what was done");
    assert.equal(run1.draft.steps[1]!.actions, undefined);
    assert.equal(run1.draft.steps[2]!.actions, undefined);
    const checks1 = run1.result.steps.map((s) => s.check);

    // Run 2: a planner that would now plan another check is never asked.
    const draft = keep(run1.draft);
    const second = scripted({ plans: [SHOP_PLAN_OTHER], moves: SHOP_MOVES });
    const run2 = await runTest({ goal: SHOP_GOAL, url, dir: dir(), browser, brain: second, saved: draft, checkWaitMs: 800 });
    log("trap 2 run 2", run2);
    assert.equal(second.planAsks, 0, "no new plan");
    assert.ok(!second.decides.includes(1), `step 1 replayed with no AI (decides for steps ${second.decides.join(",")})`);
    assert.equal(run2.result.steps[0]!.replayed, true);
    assert.deepEqual(run2.result.steps.map((s) => s.check), checks1, "the same checks");
    assert.equal(run2.result.verdict, "fail", said(run2));
    assert.deepEqual(run2.draft?.steps.map((s) => s.check), run1.draft.steps.map((s) => s.check));
    assert.equal(run2.draft?.pendingFrom, 1);

    // The site fixed: the draft's pending steps pass against the same checks, and a plain test is saved.
    alertsWork = true;
    const third = scripted({ plans: [SHOP_PLAN_OTHER], moves: SHOP_MOVES });
    const run3 = await runTest({ goal: SHOP_GOAL, url, dir: dir(), browser, brain: third, saved: keep(run2.draft!), checkWaitMs: 800 });
    log("trap 2 run 3", run3);
    assert.equal(run3.result.verdict, "pass", said(run3));
    assert.deepEqual(run3.result.steps.map((s) => s.check), checks1);
    assert.ok(run3.save, "a pass saves a plain test");
    assert.equal((run3.save as { draft?: true }).draft, undefined);
    assert.equal(run3.draft, undefined);
    alertsWork = false;
  });
});

describe("KC1 trap 4: a draft with no AI", () => {
  it("its pending step is NOT SURE (DRAFT_NO_AI), never a PASS, and nothing is saved as a test", async () => {
    alertsWork = true;
    const draft = keep({ goal: SHOP_GOAL, url: `${base}/shop/`, rules: RULES, planRules: PLAN_RULES, draft: true, pendingFrom: 1, steps: [{ ...SHOP_PLAN[0]!, actions: [click("link", "Preferences")] }, SHOP_PLAN[1]!, SHOP_PLAN[2]!] });
    const out = await runTest({ goal: SHOP_GOAL, url: `${base}/shop/`, dir: dir(), browser, saved: draft, checkWaitMs: 800 });
    log("trap 4", out);
    assert.equal(out.result.verdict, "not_sure", said(out));
    assert.equal(out.result.steps[1]!.reason, DRAFT_NO_AI);
    assert.equal(out.save, undefined);
    alertsWork = false;
  });
});

describe("KC1 trap 5: a plain test that passed, then a replay that ends NOT SURE or FAIL", () => {
  it("the saved file is left exactly as it was (a draft never replaces a test that passed)", async () => {
    alertsWork = true;
    const goal = "Open Preferences, turn on alerts and check it says Alerts are on";
    const url = `${base}/shop/`;
    const brain = scripted({ plans: [SHOP_PLAN.slice(0, 2)], moves: SHOP_MOVES });
    const run1 = await runTest({ goal, url, dir: dir(), browser, brain, checkWaitMs: 800 });
    assert.equal(run1.result.verdict, "pass", said(run1));
    const file = join(dir(), "tests", "t.json");
    writeSaved(file, run1.save!);
    const before = readFileSync(file, "utf8");
    alertsWork = false;
    const run2 = await runTest({ goal, url, dir: dir(), browser, brain: scripted(), saved: readSaved(file), checkWaitMs: 800 });
    log("trap 5", run2);
    assert.notEqual(run2.result.verdict, "pass", said(run2));
    assert.equal(run2.save, undefined);
    assert.ok(run2.draft, "the run left a draft: only the write rule keeps it off the saved test");
    // The CLI's rule, as test-command.ts applies it.
    const write = run2.draft && mayWriteDraft({ onDisk: onDiskAt(file), goal, url, noSave: false, noCache: false });
    if (write) writeSaved(file, run2.draft!);
    assert.equal(write, false);
    assert.equal(readFileSync(file, "utf8"), before);
  });
});

describe("KC1 trap 1 (S0): a draft's pending sign-in step passed by the session, on a page where the goal's claim is false", () => {
  // The goal asks to add a note; no step adds one. With a session, a "signed in" step passes with nothing done.
  const goal = "Sign in and add a note called Groceries";
  const step: SavedStep = { title: "Signed in", intent: "Check the session is signed in.", check: { kind: "signed_in" } };
  const session = () => {
    const p = join(dir(), "state.json");
    writeFileSync(p, JSON.stringify({ cookies: [], origins: [] }));
    return p;
  };
  for (const kind of ["a starter draft", "a draft the tester kept"] as const) {
    it(`${kind}: never a PASS`, async () => {
      const draft = keep({ goal, url: `${base}/notes/`, rules: RULES, planRules: PLAN_RULES, draft: true, ...(kind === "a draft the tester kept" ? { pendingFrom: 0 } : {}), steps: [step] });
      const brain = scripted({ judge: "not_sure" });
      const out = await runTest({ goal, url: `${base}/notes/`, dir: dir(), browser, brain, saved: draft, storageState: session(), checkWaitMs: 800 });
      log(`trap 1 ${kind}`, out);
      assert.notEqual(out.result.verdict, "pass", said(out));
      assert.equal(out.save, undefined, "never saved as a plain test");
    });
  }
});

describe("KC1 trap 3: a draft's pending step the AI 'does' with nothing done, its check already holding", () => {
  // The goal asks to confirm the order; the pending step's check ("Order 1042") already shows, and the AI says done.
  const goal = "Open order 1042 and confirm it";
  const steps: SavedStep[] = [{ title: "Confirm the order", intent: "Click Confirm order.", check: { kind: "text_visible", text: "Order 1042" } }];
  for (const kind of ["a starter draft", "a draft the tester kept"] as const) {
    it(`${kind}: NOT SURE, and never saved as a plain test`, async () => {
      const draft = keep({ goal, url: `${base}/order/`, rules: RULES, planRules: PLAN_RULES, draft: true, ...(kind === "a draft the tester kept" ? { pendingFrom: 0 } : {}), steps });
      const out = await runTest({ goal, url: `${base}/order/`, dir: dir(), browser, brain: scripted(), saved: draft, checkWaitMs: 800 });
      log(`trap 3 ${kind}`, out);
      assert.equal(out.result.verdict, "not_sure", said(out));
      assert.equal(out.save, undefined);
    });
  }
});

describe("KC1 A1: a re-plan that checks the goal less strictly (rankHeld) keeps no draft", () => {
  it("the run is NOT SURE for it, and nothing is kept: a replay would never fill rankHeld, so its weaker plan could pass", async () => {
    // As in ZW7: the first plan is refused (no intent), the second checks "Basket" not at all.
    const goal = 'Check "Basket" shows exactly 2 items';
    const refused: PlannedStep[] = [{ title: "Look", intent: "", check: { kind: "text_visible", text: "Basket" } }, { title: "Count", intent: "Count the items.", check: { kind: "element_visible", role: "listitem", name: "item", count: 2 } }];
    const again: PlannedStep[] = [{ title: "Look and count", intent: "Look at the basket and count the items.", check: { kind: "element_visible", role: "listitem", name: "item", count: 2 } }];
    const brain = scripted({ plans: [refused, again] });
    const out = await runTest({ goal, url: `${base}/basket/`, dir: dir(), browser, brain, checkWaitMs: 800 });
    log("A1", out);
    assert.equal(out.result.verdict, "not_sure", said(out));
    assert.match(out.result.steps.at(-1)!.reason ?? "", /checks the goal less strictly than the plan before it/);
    assert.equal(out.draft, undefined, "no draft");
    assert.equal(out.save, undefined);
  });
});

describe("KC1 B1: a draft the tester kept, its passed prefix with a weak step 1, its pending steps done as a fresh run's", () => {
  // Step 1's check ("Order 1042") holds from the start (weak); step 2's ("Details") holds before its click (weak), and
  // step 3 measures the packed line. A fresh run passes this plan; so does the tester's own draft of it.
  const goal = "Open order 1042, show its details and mark it as packed";
  const plan: PlannedStep[] = [
    { title: "Open the order", intent: "Look at order 1042.", check: { kind: "text_visible", text: "Order 1042" } },
    { title: "Show details", intent: "Click Show details.", check: { kind: "text_visible", text: "Details" } },
    { title: "Mark it as packed", intent: "Click Mark as packed.", check: { kind: "text_visible", text: "Marked as packed" } },
  ];
  const moves: Record<string, Move[]> = { "Show details": [{ role: "button", name: "Show details" }], "Mark it as packed": [{ role: "button", name: "Mark as packed" }] };
  it("run 1 FAIL at step 3 keeps step 1 (weak) and step 2 (weak) as passed; run 2, the site fixed, passes as a fresh run does", async () => {
    confirmWorks = false;
    const url = `${base}/order/`;
    const run1 = await runTest({ goal, url, dir: dir(), browser, brain: scripted({ plans: [plan], moves }), checkWaitMs: 800 });
    log("B1 run 1", run1);
    assert.notEqual(run1.result.verdict, "pass", said(run1));
    const k = run1.result.steps.findIndex((s) => s.verdict !== "passed");
    assert.ok(k >= 1, said(run1));
    assert.equal(run1.draft?.pendingFrom, k, "the weak passed steps are in the prefix");
    confirmWorks = true;
    const fresh = await runTest({ goal, url, dir: dir(), browser, brain: scripted({ plans: [run1.result.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }))], moves }), checkWaitMs: 800 });
    log("B1 fresh", fresh);
    const run2 = await runTest({ goal, url, dir: dir(), browser, brain: scripted({ moves }), saved: keep(run1.draft!), checkWaitMs: 800 });
    log("B1 run 2", run2);
    assert.equal(run2.result.verdict, fresh.result.verdict, `draft: ${said(run2)} · fresh: ${said(fresh)}`);
    assert.equal(run2.result.verdict, "pass", said(run2));
  });
  it("a pending step that passes weak after doing something: as a fresh run's step (not the starter draft's 'proves nothing')", async () => {
    confirmWorks = true;
    const url = `${base}/order/`;
    const steps: SavedStep[] = [{ ...plan[0]!, actions: [] }, plan[1]!, plan[2]!];
    const engine = await runTest({ goal, url, dir: dir(), browser, brain: scripted({ moves }), saved: keep({ goal, url, rules: RULES, planRules: PLAN_RULES, draft: true, pendingFrom: 1, steps }), checkWaitMs: 800 });
    log("B1 engine draft", engine);
    const fresh = await runTest({ goal, url, dir: dir(), browser, brain: scripted({ plans: [plan], moves }), checkWaitMs: 800 });
    log("B1 fresh plan", fresh);
    assert.equal(engine.result.verdict, fresh.result.verdict, `draft: ${said(engine)} · fresh: ${said(fresh)}`);
    assert.equal(engine.result.steps[1]!.verdict, "passed", said(engine));
    // A starter draft (learn's) still holds its first doing to a visible effect.
    const starter = await runTest({ goal, url, dir: dir(), browser, brain: scripted({ moves }), saved: keep({ goal, url, rules: RULES, planRules: PLAN_RULES, draft: true, steps }), checkWaitMs: 800 });
    log("B1 starter draft", starter);
    assert.equal(starter.result.verdict, "not_sure", said(starter));
  });
});

describe("KC1 B2: a pending Assert step keeps its Assert mark", () => {
  it("saved as nothing to do with its check, read back so, and measured with no AI ask next run", async () => {
    alertsWork = false;
    const goal = "Open Edit profile and check it says Profile saved";
    const url = `${base}/form/`;
    const steps: SavedStep[] = [
      { title: "Open Edit profile", intent: "Click Edit profile.", check: { kind: "text_visible", text: "Edit your profile" }, actions: [click("link", "Edit profile")] },
      { title: "Profile saved", intent: "Check it says Profile saved.", check: { kind: "text_visible", text: "Profile saved" }, actions: [], assert: true },
    ];
    const draft = keep({ goal, url, rules: RULES, planRules: PLAN_RULES, draft: true, pendingFrom: 1, steps });
    const run1 = await runTest({ goal, url, dir: dir(), browser, brain: scripted(), saved: draft, checkWaitMs: 800 });
    log("B2 run 1", run1);
    assert.notEqual(run1.result.verdict, "pass", said(run1));
    assert.ok(run1.draft, said(run1));
    assert.deepEqual(run1.draft.steps[1], { title: steps[1]!.title, intent: steps[1]!.intent, check: steps[1]!.check, actions: [], assert: true });
    const back = keep(run1.draft);
    assert.equal(back.steps[1]!.assert, true);
    alertsWork = true;
    const brain = scripted();
    const run2 = await runTest({ goal, url, dir: dir(), browser, brain, saved: back, checkWaitMs: 800 });
    log("B2 run 2", run2);
    assert.deepEqual(brain.decides, [], "the Assert step is measured, not done by an AI");
    assert.equal(run2.result.verdict, "pass", said(run2));
    alertsWork = false;
  });
  it("the same draft with no AI at all: NOT SURE, never a PASS (a draft never passed its end checks)", async () => {
    alertsWork = true;
    const goal = "Open Edit profile and check it says Profile saved";
    const url = `${base}/form/`;
    const steps: SavedStep[] = [
      { title: "Open Edit profile", intent: "Click Edit profile.", check: { kind: "text_visible", text: "Edit your profile" }, actions: [click("link", "Edit profile")] },
      { title: "Profile saved", intent: "Check it says Profile saved.", check: { kind: "text_visible", text: "Profile saved" }, actions: [], assert: true },
    ];
    for (const pendingFrom of [1, 2]) {
      const out = await runTest({ goal, url, dir: dir(), browser, saved: keep({ goal, url, rules: RULES, planRules: PLAN_RULES, draft: true, pendingFrom, steps }), checkWaitMs: 800 });
      log(`B2 no AI, pendingFrom ${pendingFrom}`, out);
      assert.equal(out.result.verdict, "not_sure", said(out));
      assert.equal(out.result.steps.at(-1)!.reason, DRAFT_END_NO_AI);
      assert.equal(out.save, undefined);
      assert.equal(out.draft, undefined, "a run with no AI keeps no new draft");
    }
    alertsWork = false;
  });
});
