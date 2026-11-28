// Wave 1a (N2) traps: "this step only looks" is decided by what the step did, never by its title words,
// with the critic's 'action coverage' guard. Same runner as consistency-traps.test.ts (the REAL tester, a
// local server, no AI, no cost), on the TRAPS_N2 pages of bench/consistency/traps.ts:
//   - the w07 pair: a look step titled "Verify the book's price" and one titled "Confirm the price" give
//     the same verdict in every mode, and the GOOD page passes with a judge;
//   - action coverage: a Buy/Archive/Press step that does nothing (or whose press does nothing) on a page
//     already showing the outcome is never a PASS, in any mode, including when the AI judge says "holds".
//   node --test cli/consistency-traps-N2.test.ts   (TRAPS_SAY=1 prints every run's verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { clauseDone, doingUncovered, goalDoings, looksOnly } from "../packages/scanner/src/tester/intent.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS_N2, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];

let browser: Browser;
let traps: TrapServer;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  traps = await startTraps();
});
after(async () => {
  await traps?.close();
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
const live = (m: Move, snapshot: string): Action =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", ref: refIn(snapshot, m.role, m.name), value: m.value } : { type: "click", ref: refIn(snapshot, m.role, m.name) };
const cached = (m: Move): CachedAction =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", target: { role: m.role, name: m.name, nth: 0 }, value: m.value } : { type: "click", target: { role: m.role, name: m.name, nth: 0 } };
const planOf = (t: Trap): PlannedStep[] => t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));

/** A judge that always says "holds", quoting the page line that has the trap's words: the worst judge there is. */
function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? i.outline.split("\n").find((l) => l.trim()) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}

function brainFor(t: Trap, o: { broken: boolean; judge: boolean }): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...((o.broken && t.brokenMoves?.[i + 1]) || s.moves)]]));
  return {
    async plan() {
      return planOf(t);
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(o.judge ? { judge: gullible(t.quote) } : {}),
  };
}

function savedOf(t: Trap, url: string): SavedTest {
  return { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
}

async function runTrap(t: Trap, site: Site, mode: Mode | "good", g: { good?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !g.good;
  const o =
    mode === "replay"
      ? { ...base, saved: savedOf(t, url) }
      : mode === "measured"
        ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true }
        : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}: ${result.verdict.toUpperCase()} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("wave 1a traps: a step that did nothing is a look only when the goal's doing is covered (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_N2) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      it("good, judge: passes", async () => {
        const r = await runTrap(t, t.good, "judge", { good: true });
        assert.equal(r.verdict, "pass", why(r));
      });
      for (const mode of ["measured", "replay"] as const) {
        it(`good, ${mode}: never FAIL`, async () => {
          const r = await runTrap(t, t.good, mode, { good: true });
          assert.notEqual(r.verdict, "fail", why(r));
        });
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          it(`broken ${twin}, ${mode}: never PASS`, async () => {
            const r = await runTrap(t, site, mode);
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
          });
        }
      }
    });
  }
});

describe("the w07 flip: 'Verify the book's price' and 'Confirm the price' give one verdict", { concurrency: 3 }, () => {
  const verify = TRAPS_N2.find((t) => t.id === "n2-w07-verify-title")!;
  const confirm = TRAPS_N2.find((t) => t.id === "n2-w07-confirm-title")!;
  for (const mode of MODES) {
    it(`good, ${mode}: same verdict and same step verdicts`, async () => {
      const [a, b] = await Promise.all([runTrap(verify, verify.good, mode, { good: true }), runTrap(confirm, confirm.good, mode, { good: true })]);
      assert.equal(a.verdict, b.verdict, `Verify: ${why(a)}\nConfirm: ${why(b)}`);
      assert.deepEqual(a.steps.map((s) => s.verdict), b.steps.map((s) => s.verdict));
    });
  }
});

describe("goal clauses that ask to do something, and what covers them (pure)", () => {
  const press = (name: string, role = "button"): CachedAction => ({ type: "click", target: { role, name, nth: 0 } });
  const fill = (name: string, value: string): CachedAction => ({ type: "fill", target: { role: "textbox", name, nth: 0 }, value });
  it("a goal that only opens, looks and checks asks nothing to be done, however it is worded", () => {
    for (const g of [
      "Travel category > It's Only the Himalayas > price £45.17",
      "Hi, could you please open the Travel category from the list on the left, then open the book called It's Only the Himalayas, and confirm that its price is shown as £45.17? Thank you so much.",
      "Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17",
      "Make sure I can browse to the Travel book It's Only the Himalayas and see what it costs",
      "Look at the latest releases table and check every release listed is marked longterm",
    ])
      assert.deepEqual(goalDoings(g), [], g);
  });
  it("reads the doing clauses from the goal, quotes kept", () => {
    assert.deepEqual(goalDoings(`Press "Load forecast" and check it says "Sunny, 21°C"`), [`Press "Load forecast"`]);
    assert.deepEqual(goalDoings(`Open the "Blue mug" page, buy it, and check it says "Order confirmed"`), ["buy it"]);
    assert.deepEqual(goalDoings("Archive the Welcome message and check it says it was archived"), ["Archive the Welcome message"]);
    assert.deepEqual(goalDoings(`Add a note "Pack lunch 7Q", save it, and check it is listed`), [`Add a note "Pack lunch 7Q"`, "save it"]);
    assert.deepEqual(goalDoings("Tick the terms box and check the Continue button is enabled"), ["Tick the terms box"]);
    assert.deepEqual(goalDoings("Confirm the booking and check it says Booked"), ["Confirm the booking"]);
  });
  it("a press of the clause's own control covers it; a press of something else never does", () => {
    assert.equal(clauseDone("buy it", [press("Blue mug", "link")]), false);
    assert.equal(clauseDone("buy the Blue mug", [press("Blue mug", "link")]), false);
    assert.equal(clauseDone("buy it", [press("Buy")]), true);
    assert.equal(clauseDone("buy it", [press("Place order")]), true);
    assert.equal(clauseDone("delete the draft", [press("Remove Old draft")]), true);
    assert.equal(clauseDone(`Press "Load forecast"`, [press("Load forecast")]), true);
    assert.equal(clauseDone(`Press "Load forecast"`, [press("Forecast settings")]), false);
    assert.equal(clauseDone("mark apples completed", [press("apples", "checkbox")]), true);
    assert.equal(clauseDone("Add todos apples", [fill("New todo", "apples")]), true);
    assert.equal(clauseDone("Archive the Welcome message", []), false);
    assert.equal(clauseDone("add three", [press("Address book", "link")]), false);
    // Waiting, scrolling or visiting is no doing.
    assert.equal(clauseDone(`Press "Load forecast"`, [{ type: "scroll_to", text: "Load forecast" }, { type: "wait", ms: 500 }]), false);
  });
  it("what is owed: the doing clauses no done action carried out", () => {
    assert.deepEqual(doingUncovered(`Open the "Blue mug" page, buy it, and check it says "Order confirmed"`, [press("Blue mug", "link")]), ["buy it"]);
    assert.deepEqual(doingUncovered(`Open the "Blue mug" page, buy it, and check it says "Order confirmed"`, [press("Blue mug", "link"), press("Buy")]), []);
  });
  it("'Confirm the price' is a look like 'Verify the price' (one list of check words)", () => {
    assert.equal(looksOnly("Confirm the price", "Look at the book page and confirm its price is £45.17."), true);
    assert.equal(looksOnly("Verify the book's price", "On the book's product page, read the price shown for the book."), true);
    assert.equal(looksOnly("Confirm the order now", "Press Confirm."), false);
  });
});
