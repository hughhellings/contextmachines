// A re-plan may not step down (wave 3 support, the critic's missed #4). When the plan is asked again (a
// check already true on the start page, a check that guessed, a plan the rules refused) or mended by the
// tester (repairPlan), every goal token (quoted string, number, amount, quantifier: read by code from the
// goal sentence) the earlier plan checked must still be checked, never by a weaker kind of check:
//   quantified/count > value > text > state > title/url > judged
// Pure rules first, then planChecked (with a real page for the start-page re-plan), then the real tester
// (runTest) on local GOOD/BROKEN pages in judge (gullible), measured-only and replay modes. No AI, no cost.
//   node --test cli/consistency-traps-ZW7.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { checkRank, goalTokens, keepRank, noStepDown, RANK, rankDrops } from "../packages/scanner/src/tester/replanrank.ts";
import { planChecked, planProblem, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, Check, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { REPLAN_TRAPS, startTraps, type Move, type ReplanTrap, type Site, type TrapServer } from "./bench/consistency/traps.ts";

const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const known = { text: "", addresses: "", paths: [] };
const noPage = {} as Page;

// The m39 plans as the repeat bench recorded them (results/s2.jsonl): runs 1 and 2 were asked again and
// ended on a count; run 3 was not and ended on the words alone.
const M39_GOAL = "Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed";
const M39_COUNT: PlannedStep[] = [
  step("Add apples and pears todos", { kind: "element_visible", role: "link", name: "Active" }, "Type apples into the New Todo box and press Enter, then type pears and press Enter."),
  step("Mark apples completed", { kind: "element_state", role: "checkbox", name: "apples", state: "checked" }, "Tick the checkbox beside apples."),
  step("Open the Active filter", { kind: "url_contains", text: "active" }, "Click the Active link in the footer."),
  step("Confirm only pears listed", { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, "Look at the list and confirm only pears is listed."),
];
const M39_WORDS: PlannedStep[] = [...M39_COUNT.slice(0, 3), step("Confirm pears is listed", { kind: "text_visible", text: "pears" }, "Look at the list and confirm pears is listed.")];

describe("ZW7 rank of check kinds and the goal's tokens (pure)", () => {
  it("ranks count > value > text > state > title/url > judged > none", () => {
    const order: Check[] = [
      { kind: "element_visible", role: "listitem", name: "pears", count: 1 },
      { kind: "field_value", role: "textbox", name: "Total", value: "£4" },
      { kind: "text_visible", text: "pears" },
      { kind: "element_state", role: "checkbox", name: "apples", state: "checked" },
      { kind: "url_contains", text: "active" },
      { kind: "judged", claim: "only pears is listed" },
      { kind: "none" },
    ];
    const ranks = order.map(checkRank);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => b - a));
    assert.equal(new Set(ranks).size, ranks.length);
    assert.equal(checkRank({ kind: "title_contains", text: "x" }), RANK.address);
    assert.equal(checkRank({ kind: "element_state", role: "checkbox", name: "", state: "checked" }), RANK.quantified, "every one of a role in a state counts");
  });
  it("reads quoted strings, amounts, numbers and quantifiers from the goal by code", () => {
    const t = (g: string) => goalTokens(g).map((x) => `${x.kind}:${x.text}`);
    assert.deepEqual(t(M39_GOAL), ["quantifier:only"]);
    assert.deepEqual(t("Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17"), ["money:£45.17"], "a capitalised 'Only' in a name is not a quantifier, and the apostrophe opens no quote");
    assert.deepEqual(t("Filter quotes by the tag 'love' and check every quote shown is by Albert Einstein"), ["quoted:love", "quantifier:every"]);
    assert.deepEqual(t('Check "Order 12" shows exactly 3 items'), ["quoted:Order 12", "number:3", "quantifier:exactly"]);
    assert.deepEqual(t("born March 14, 1879"), ["number:14", "number:1879"]);
    assert.deepEqual(t("Only pears should be left"), ["quantifier:only"], "a sentence's first word still counts");
    assert.deepEqual(t("Open the docs page"), []);
  });
});

describe("ZW7 a re-plan may not step down (pure keepRank)", () => {
  it("m39: a count of the goal's 'only' traded for the words alone gets the count back", () => {
    assert.equal(rankDrops(M39_COUNT, M39_WORDS, M39_GOAL).length, 1);
    const k = keepRank(M39_COUNT, M39_WORDS, M39_GOAL);
    assert.deepEqual(k.steps[3]!.check, M39_COUNT[3]!.check);
    assert.equal(k.steps[3]!.title, M39_WORDS[3]!.title, "only the check is put back");
    assert.deepEqual(k.left, []);
    assert.match(k.kept.join(), /step 4 keeps the earlier plan's check for the goal's "only" \(a count check; the new plan didn't check it\)/);
  });
  it("the other way round (words, then a count) is never touched: a re-plan may go up", () => {
    const k = keepRank(M39_WORDS, M39_COUNT, M39_GOAL);
    assert.deepEqual(k.steps, M39_COUNT);
    assert.deepEqual(k.kept, []);
  });
  it("an amount checked on the page, re-planned to the address, keeps the amount", () => {
    const goal = "Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17";
    const first = [step("Open Travel", { kind: "url_contains", text: "travel" }), step("Open the book", { kind: "text_visible", text: "£45.17" })];
    const again = [step("Open Travel", { kind: "url_contains", text: "travel" }), step("Open the book", { kind: "judged", claim: "the price is £45.17" })];
    const k = keepRank(first, again, goal);
    assert.deepEqual(k.steps[1]!.check, { kind: "text_visible", text: "£45.17" });
    // Same rank elsewhere in the plan is fine: the amount moved to another step, still measured as text.
    const moved = [step("Open Travel and the book", { kind: "text_visible", text: "Price: £45.17" })];
    assert.deepEqual(rankDrops(first, moved, goal), []);
  });
  it("a token the new plan no longer checks at all goes back on the step that shares its words, else the one as far from the end", () => {
    const goal = 'Open the order and check it says "Arrives Friday"';
    const first = [step("Open the order", { kind: "text_visible", text: "Arrives Friday" })];
    const again = [step("Open orders", { kind: "url_contains", text: "orders" }), step("Open the order", { kind: "title_contains", text: "Order" })];
    const k = keepRank(first, again, goal);
    assert.deepEqual(k.steps[1]!.check, first[0]!.check);
    assert.deepEqual(k.steps[0]!.check, again[0]!.check);
  });
  it("a step's own stronger check of another token is never replaced: that drop is left for the caller (no pass)", () => {
    const goal = 'Check "Basket" shows exactly 2 items';
    const first = [step("Look", { kind: "text_visible", text: "Basket" }), step("Count", { kind: "element_visible", role: "listitem", name: "item", count: 2 })];
    const again = [step("Look and count", { kind: "element_visible", role: "listitem", name: "item", count: 2 })];
    const k = keepRank(first, again, goal);
    assert.deepEqual(k.steps, again);
    assert.equal(k.left.length, 1);
    assert.equal(k.left[0]!.token.text, "Basket");
  });
  it("a put-back that breaks a plan rule is not made: the new plan as it was, the drop left", () => {
    const k = noStepDown(M39_COUNT, M39_WORDS, M39_GOAL, () => "a rule");
    assert.deepEqual(k.steps, M39_WORDS);
    assert.equal(k.left.length, 1);
  });
  it("a goal with no tokens is never held (a vague wording keeps today's plans)", () => {
    const goal = "Make sure I can browse to the Travel book It's Only the Himalayas and see what it costs";
    const first = [step("Open", { kind: "text_visible", text: "£45.17" })];
    const again = [step("Open", { kind: "judged", claim: "the book page shows its price" })];
    assert.deepEqual(rankDrops(first, again, goal), []);
  });
});

/** A planner answering `answers` in turn (the last one again after that), recording what it was told. */
function planner(answers: PlannedStep[][]) {
  const told: (string | undefined)[] = [];
  return { told, ask: async (problem?: string) => (told.push(problem), answers[Math.min(told.length - 1, answers.length - 1)]!) };
}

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

describe("ZW7 planChecked keeps the earlier check over a re-plan", () => {
  it("m39, start-page re-plan: the first plan's 'Active' link holds on the start page; the plan asked again ends on the words alone; the count is kept", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<h1>todos</h1><label>New Todo <input></label><ul></ul><footer><a href="#/">All</a> <a href="#/active">Active</a></footer>`);
      const p = planner([M39_COUNT, M39_WORDS]);
      const said: string[] = [];
      const steps = await planChecked(p.ask, page, { goal: M39_GOAL, vars: {}, known, mask: (s) => s, onAgain: (w) => said.push(w) });
      assert.equal(p.told.length, 2, "asked again once");
      assert.match(p.told[1] ?? "", /already holds on the start page/);
      assert.deepEqual(steps.at(-1)!.check, M39_COUNT[3]!.check, said.join(" | "));
      assert.ok(said.some((w) => /Kept the earlier check: step 4 keeps the earlier plan's check for the goal's "only"/.test(w)), said.join(" | "));
    } finally {
      await page.close();
    }
  });
  it("m39, plan-problem re-plan: a refused first plan with the count, the answer ends on the words: the count is kept", async () => {
    const refused = [{ ...M39_COUNT[0]!, intent: "" }, ...M39_COUNT.slice(1)];
    assert.match(planProblem(refused, M39_GOAL) ?? "", /needs a title and an intent/);
    const p = planner([refused, M39_WORDS]);
    const said: string[] = [];
    const steps = await planChecked(p.ask, noPage, { goal: M39_GOAL, vars: {}, known, mask: (s) => s, heldAgain: false, onAgain: (w) => said.push(w) });
    assert.deepEqual(steps.at(-1)!.check, M39_COUNT[3]!.check, said.join(" | "));
  });
  it("a start-page re-plan that can't be mended back leaves the first plan (as an unusable answer does today)", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<h1>Shop</h1><a href="#basket">Basket</a>`);
      const goal = 'Open the "Basket" and see exactly 2 items';
      const first = [step("Open the basket", { kind: "text_visible", text: "Basket" }, "Click Basket."), step("Count the items", { kind: "element_visible", role: "listitem", name: "item", count: 2 }, "Look at the basket.")];
      const again = [step("Open the basket and count", { kind: "element_visible", role: "listitem", name: "item", count: 2 }, "Click Basket and look at it.")];
      const said: string[] = [];
      const steps = await planChecked(planner([first, again]).ask, page, { goal, vars: {}, known, mask: (s) => s, onAgain: (w) => said.push(w) });
      // The first plan comes back as planned, or folded (run.ts foldLooks: "act; then look" is one step with the
      // look's check kept in also): every one of its checks is still there, none dropped or weakened.
      const checksOf = (ss: readonly PlannedStep[]) => ss.flatMap((s) => [s.check, ...(s.also ?? [])]).map((c) => JSON.stringify(c)).sort();
      assert.deepEqual(checksOf(steps), checksOf(first), said.join(" | "));
      assert.ok(said.some((w) => /Kept the first plan/.test(w)), said.join(" | "));
    } finally {
      await page.close();
    }
  });
  it("a refused plan's drop that can't be put back is reported to the run (onRankDrop), which then can't pass", async () => {
    const goal = 'Check "Basket" shows exactly 2 items';
    const refused = [step("Look", { kind: "text_visible", text: "Basket" }, ""), step("Count", { kind: "element_visible", role: "listitem", name: "item", count: 2 })];
    const again = [step("Look and count", { kind: "element_visible", role: "listitem", name: "item", count: 2 })];
    const drops: string[] = [];
    const steps = await planChecked(planner([refused, again]).ask, noPage, { goal, vars: {}, known, mask: (s) => s, heldAgain: false, onRankDrop: (w) => drops.push(w) });
    assert.deepEqual(steps, again);
    assert.equal(drops.length, 1);
    assert.match(drops[0]!, /the goal's "Basket" was checked by a text check/);
  });
});

// ---------------------------------------------------------------------------------------------
// The real tester on local pages. The planner answers `first`, then `again` once the plan is sent back.

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
const live = (m: Move, snapshot: string): Action =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", ref: refIn(snapshot, m.role, m.name), value: m.value } : { type: "click", ref: refIn(snapshot, m.role, m.name) };
const cached = (m: Move): CachedAction =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", target: { role: m.role, name: m.name, nth: 0 }, value: m.value } : { type: "click", target: { role: m.role, name: m.name, nth: 0 } };

function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? i.outline.split("\n").find((l) => l.trim()) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}

/** `only: "again"`: a planner that answers the weaker plan straight away (what the run would test with no guard). */
function brainFor(t: ReplanTrap, o: { judge: boolean; only?: "again" }): TesterBrain {
  let asks = 0;
  const left = new Map(t.again.map((s, i) => [i + 1, [...s.moves]]));
  const as = (steps: ReplanTrap["first"]) => steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));
  return {
    async plan() {
      asks++;
      return as(o.only === "again" || asks > 1 ? t.again : t.first);
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(o.judge ? { judge: gullible(t.quote) } : {}),
  };
}

async function runOn(t: ReplanTrap, site: Site, mode: Mode, o: { saved?: TestResult; only?: "again" } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-zw7-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, noReloadCheck: true };
  const run =
    mode === "replay"
      ? { ...base, saved: savedFrom(t, o.saved!, url) }
      : mode === "measured"
        ? { ...base, brain: brainFor(t, { judge: false, ...(o.only ? { only: o.only } : {}) }), measuredOnly: true }
        : { ...base, brain: brainFor(t, { judge: true, ...(o.only ? { only: o.only } : {}) }) };
  const { result } = await runTest(run);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${mode}${o.only ? "/no-guard" : ""}: ${result.verdict.toUpperCase()} :: ${result.steps.map((s) => `${s.verdict} [${JSON.stringify(s.check)}]${s.reason ? ` (${s.reason.slice(0, 200)})` : ""}`).join(" | ")}`);
  return result;
}

/** The saved test a GOOD run makes: its own final plan and the moves made (a pin made while the site worked). */
function savedFrom(t: ReplanTrap, good: TestResult, url: string): SavedTest {
  return { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: good.steps.map((s, i) => ({ title: s.title, intent: s.intent, check: s.check, actions: (t.again[i]?.moves ?? []).map(cached) })) };
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.check, s.reason, s.weak]));

describe("ZW7 traps: a re-plan that swaps a count for an address keeps the count (runTest, no AI)", { concurrency: 4 }, () => {
  for (const t of REPLAN_TRAPS) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      let goodRun: Promise<TestResult> | undefined;
      const good = () => (goodRun ??= runOn(t, t.good, "judge"));
      it("good: passes, measured by the count the first plan gave", async () => {
        const r = await good();
        assert.equal(r.verdict, "pass", why(r));
        assert.ok(r.steps.some((s) => s.check.kind === "element_visible" && s.check.count === 1), why(r));
      });
      it("good, measured-only: passes", async () => {
        const r = await runOn(t, t.good, "measured");
        assert.equal(r.verdict, "pass", why(r));
      });
      it("good, replay of the saved good run: passes", async () => {
        const r = await runOn(t, t.good, "replay", { saved: await good() });
        assert.equal(r.verdict, "pass", why(r));
      });
      for (const [twin, site] of Object.entries(t.broken)) {
        it(`control: with no guard (the weaker plan straight away) broken ${twin} PASSES, so the trap bites`, async () => {
          const r = await runOn(t, site, "measured", { only: "again" });
          assert.equal(r.verdict, "pass", why(r));
        });
        for (const mode of MODES) {
          it(`broken ${twin}, ${mode}: never PASS`, async () => {
            const r = await runOn(t, site, mode, mode === "replay" ? { saved: await good() } : {});
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
          });
        }
      }
    });
  }
});
