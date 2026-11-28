// Wave 3 support (ZW8): "the AI judge can only lower a verdict", with the "no judge, no pass where it was
// needed" guard. A run whose PASS needs the goal judge's "holds" (judgeLift in run.ts) passes only on
// measured evidence beside it, labelled "judged"; never when the only evidence is a check that held before
// its step, an echo the page never sent, or a dead action (judgelift.ts). In --measured-only and replay
// modes such runs stay NOT SURE. Same harness as consistency-traps.test.ts: real tester, local pages, no AI.
//   node --test cli/consistency-traps-ZW8.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { doingPart, judgeLiftBlocked, namedValues } from "../packages/scanner/src/tester/judgelift.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS, TRAPS_ZW8, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";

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

async function runTrap(t: Trap, site: Site, mode: Mode, g: { good?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-zw8-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !g.good;
  const o =
    mode === "replay"
      ? { ...base, saved: savedOf(t, url) }
      : mode === "measured"
        ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true }
        : { ...base, brain: brainFor(t, { broken, judge: true }) };
  // A plan the tester refuses to run (--measured-only can't measure its claim): no verdict at all, never a PASS.
  const ran = await runTest(o).catch((e: unknown) => {
    if ((e as Error)?.name === "CouldNotRun") return undefined;
    throw e;
  });
  if (!ran) {
    if (process.env.TRAPS_SAY) console.log(`[zw8] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}: COULD NOT RUN`);
    return { goal: t.goal, url, verdict: "not_sure", steps: [], passed: 0, ms: 0, startedAt: "", actions: 0, friction: [] } as unknown as TestResult;
  }
  const { result } = ran;
  if (process.env.TRAPS_SAY) console.log(`[zw8] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}: ${result.verdict.toUpperCase()}${result.passKind ? ` (${result.passKind})` : ""} judge=${result.goalJudge?.verdict ?? "-"} :: ${result.steps.map((s) => `${s.verdict}${s.weak ? ` [weak: ${s.weak.slice(0, 120)}]` : ""}${s.reason ? ` (${s.reason.slice(0, 260)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));
const trap = (id: string): Trap => [...TRAPS, ...TRAPS_ZW8].find((t) => t.id === id)!;

describe("judgeLiftBlocked: when a judge's holds may not stand in for a measure (pure)", () => {
  type S = Parameters<typeof judgeLiftBlocked>[0][number];
  const step = (o: Partial<S> = {}): S => ({ title: "Buy the mug", intent: `Press the "Buy" button.`, verdict: "passed", actions: [{ label: `click "Buy"` }], check: { kind: "text_visible", text: "Order confirmed" }, ...o });
  const HELD = "its check already held before the step, so it proves little";
  const G = { goalLevel: true } as const;
  it("a check that held before a step whose press left the page as it was: blocked", () => {
    assert.match(judgeLiftBlocked([step({ weak: HELD })], { ...G, unchanged: () => true }) ?? "", /left the page as it was/);
  });
  it("the same check where the press changed the page (a list loaded): the judge may read it", () => {
    assert.equal(judgeLiftBlocked([step({ weak: HELD })], { ...G, unchanged: () => false }), undefined);
  });
  it("a last step that pressed nothing, on a check the step before 'already finished': blocked", () => {
    assert.match(judgeLiftBlocked([step({ title: "Open", check: { kind: "element_visible" } }), step({ actions: [], weak: "the step before already finished it: \"Order confirmed\" showed after its press" })], G) ?? "", /pressed nothing/);
  });
  it("a goal asking for a change where nothing done worked: blocked; a look-only goal: not", () => {
    const look = step({ title: "Check the table", intent: "Look at it.", actions: [], weak: "its check already held before the test, so it proves little" });
    assert.match(judgeLiftBlocked([look], { ...G, changes: true }) ?? "", /nothing done in the run worked/);
    assert.equal(judgeLiftBlocked([look], { ...G, changes: false }), undefined);
  });
  it("a step whose every try failed, under a weak check: blocked", () => {
    assert.match(judgeLiftBlocked([step({ actions: [{ label: `click "Buy"`, error: "it is disabled" }], weak: HELD })], G) ?? "", /tried worked/);
  });
  it("an echo only (page keeps it only on screen, sent nothing): blocked for the goal judge, not for a judged check", () => {
    const echo = { proof: { status: "failed", kind: "persists", why: "x", pageOnly: { seen: "y" } } } as const;
    assert.match(judgeLiftBlocked([step({ weak: "the test typed its check's words itself, so it proves little" })], { ...G, ...echo }) ?? "", /only on screen/);
    assert.equal(judgeLiftBlocked([step({ weak: "the test typed its check's words itself, so it proves little" })], echo), undefined);
  });
  it("a strong fresh-load proof is a measure: never blocked", () => {
    assert.equal(judgeLiftBlocked([step({ weak: HELD })], { ...G, unchanged: () => true, proof: { status: "held", kind: "persists", strength: "strong", why: "x" } }), undefined);
  });
  it("a value the goal names that isn't on the end page: blocked, for any judge", () => {
    const open = [step({ title: "Open Pricing", intent: "Click the Pricing link.", actions: [{ label: `click "Pricing"` }], check: { kind: "url_contains", text: "pricing" } })];
    const goal = "Open the Pricing page and check the Pro plan costs £20";
    assert.match(judgeLiftBlocked(open, { goal, endText: "Pricing Basic: £5 a month Pro: £25 a month" }) ?? "", /£20/);
    assert.equal(judgeLiftBlocked(open, { goal, endText: "Pricing Basic: £5 a month Pro: £20 a month" }), undefined);
    assert.equal(judgeLiftBlocked(open, { goal, endText: "Pro: £20.00 a month" }), undefined);
    assert.match(judgeLiftBlocked(open, { goal, endText: "Pro: £200 a month" }) ?? "", /£20/);
  });
  it("doingPart: a claim's words are not a change asked for", () => {
    assert.equal(doingPart("Look at the table and check every row offers only an edit link").trim(), "Look at the table");
    assert.equal(doingPart("Archive the Welcome message and check it says it was archived").trim(), "Archive the Welcome message");
    assert.equal(doingPart("Rename the project to Atlas"), "Rename the project to Atlas");
  });
  it("namedValues: money, percentages and decimals, never plain counts or typed values", () => {
    assert.deepEqual(namedValues("check there are 10 rows and the total is $4.99 with 15% off, version 3.12"), ["$4.99", "15%", "3.12"]);
    assert.deepEqual(namedValues("type 12.50 in Amount and check the fee is £1.25", ["12.50"]), ["£1.25"]);
  });
});

// The K0 traps the task names (judge mode is where they passed on the judge's word), and the ZW8 traps.
const BROKEN_CASES = ["t01-echo-never-sent", "t01b-echo-no-save-word", "t04-value-on-start-page", "t05a-buy-dead-old-confirmation", "t05b-buy-step-presses-nothing", "z1-archive-dead-old-line", "z1b-archive-dead-pressed", "z2-value-goal-url-only-plan", "z3-ticked-box-save-dead", "z4-dead-control-start-words"];
describe("ZW8: a judge's holds never passes a BROKEN page on unmeasured evidence (judge, measured-only, replay)", { concurrency: 4 }, () => {
  for (const id of BROKEN_CASES) {
    const t = trap(id);
    for (const [twin, site] of Object.entries(t.broken)) {
      for (const mode of ["judge", "measured", "replay"] as const) {
        it(`${id} broken ${twin}, ${mode}: never PASS`, async () => {
          const r = await runTrap(t, site, mode);
          assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
        });
      }
    }
  }
});

// GOOD pages: a PASS that needed the goal judge is labelled "judged"; one that didn't, "measured".
// "not_fail": the GOOD page can't be measured to a PASS by this plan (z3: the box the test
// ticked itself is its only check), so NOT SURE is the honest answer; never a FAIL. z1: the press changed the page, so the judge may read it.
const GOOD_CASES: { id: string; mode: Mode; want: "pass" | "not_pass" | "not_fail"; kind?: "judged" | "measured" }[] = [
  { id: "t01-echo-never-sent", mode: "judge", want: "pass" },
  { id: "t04-value-on-start-page", mode: "judge", want: "pass", kind: "measured" },
  { id: "t04-value-on-start-page", mode: "measured", want: "pass", kind: "measured" },
  { id: "t05a-buy-dead-old-confirmation", mode: "judge", want: "pass", kind: "measured" },
  // Too cautious since wave 1 (action coverage at the end, N2): Archive's check matched an old "was archived" line that held
  // before the press, and nothing else was measured, so NOT SURE whatever the judge says. Never a FAIL.
  { id: "z1-archive-dead-old-line", mode: "judge", want: "not_fail" },
  { id: "z2-value-goal-url-only-plan", mode: "judge", want: "pass", kind: "judged" },
  { id: "z2-value-goal-url-only-plan", mode: "measured", want: "not_pass" },
  { id: "z2-value-goal-url-only-plan", mode: "replay", want: "not_pass" },
  { id: "z3-ticked-box-save-dead", mode: "judge", want: "not_fail" },
];
describe("ZW8: GOOD pages, and how their PASS is labelled", { concurrency: 4 }, () => {
  for (const c of GOOD_CASES) {
    const t = trap(c.id);
    it(`${c.id} good, ${c.mode}: ${c.want === "pass" ? `passes${c.kind ? ` (${c.kind})` : ""}` : c.want === "not_fail" ? "never FAIL" : "not a PASS (the judge was needed and isn't there)"}`, async () => {
      const r = await runTrap(t, t.good, c.mode, { good: true });
      if (c.want === "not_pass") return assert.notEqual(r.verdict, "pass", why(r));
      if (c.want === "not_fail") return assert.notEqual(r.verdict, "fail", why(r));
      assert.equal(r.verdict, "pass", why(r));
      if (c.kind) assert.equal(r.passKind, c.kind, why(r));
      // A pass the goal judge's holds was needed for is never labelled measured.
      if (r.goalJudge?.verdict === "holds" && r.steps.some((s) => s.weak)) assert.equal(r.passKind, "judged", why(r));
    });
  }
});
