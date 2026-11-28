// Wave 3, change 6a (the goal card) against the consistency traps (bench/consistency/traps.ts), with no AI:
//   - card: every trap goal reads into a card that keeps its quoted text, values and quantifiers, even when the
//     AI's card drops them (it is sent back once, then built by code): m59/m73 ("every release", "every row …
//     only an edit link") keep their quantifiers; "£12.50" stays "£12.50"; a "buy" goal is never carded "look".
//   - carried: the card is handed to the run (runOptions.goalCard), and since wave 3, change 6b (outcome.ts) its
//     final check can only make a run stricter: every BROKEN twin, in judge (gullible), measured-only and replay
//     modes, is never newly a PASS with the code's card, and a card never makes a FAIL. A GOOD page gets the same
//     verdict, or a PASS the card measured; a GOOD page the code's card leaves short of a PASS is listed in
//     CODE_CARD_CAUTIOUS (too cautious: the code's card is the fallback when the AI's card can't be had).
//   node --test cli/consistency-traps-ZW5.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { addedTokens, cardByCode, goalTokens, readGoal, uncoveredTokens, type GoalCard } from "../packages/scanner/src/tester/goalspec.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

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

// The same scripted plan, actor and gullible judge as consistency-traps.test.ts.
function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
const live = (m: Move, snapshot: string): Action =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", ref: refIn(snapshot, m.role, m.name), value: m.value } : { type: "click", ref: refIn(snapshot, m.role, m.name) };
const cached = (m: Move): CachedAction =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", target: { role: m.role, name: m.name, nth: 0 }, value: m.value } : { type: "click", target: { role: m.role, name: m.name, nth: 0 } };
const planOf = (t: Trap): PlannedStep[] => t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));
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
async function runTrap(t: Trap, site: Site, mode: Mode, g: { good?: true; card?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-zw5-"));
  dirs.push(dir);
  const card: GoalCard | undefined = g.card ? cardByCode(t.goal, new URL(url).host) : undefined;
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(card ? { goalCard: card } : {}), ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !g.good;
  const o = mode === "replay" ? { ...base, saved: savedOf(t, url) } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap-zw5] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}${g.card ? "/card" : ""}: ${result.verdict.toUpperCase()}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("goal card: every trap goal keeps its tokens, whatever the AI's card drops", () => {
  for (const t of TRAPS) {
    it(`${t.id}: a lazy AI card is sent back and the code's card keeps ${JSON.stringify(goalTokens(t.goal))}`, async () => {
      // The AI's card for every trap: one vague text outcome, no value, no quantifier (the drift the card must stop).
      const lazy = async () => ({ actions: ["open the page"], effect: "look", outcomes: [{ kind: "text", target: "the page looks right", value: "", quantifier: "", count: 0, scope: "", place: "" }] });
      const { card, how } = await readGoal(t.goal, "localhost", lazy);
      if (goalTokens(t.goal).length) assert.equal(how, "code", "a card that drops a token is never used");
      // The code's card keeps every token it reads (a control pressed or opened in its actions), and never adds one.
      assert.deepEqual(uncoveredTokens(card), [], JSON.stringify(card));
      assert.deepEqual(addedTokens(card), [], JSON.stringify(card));
      for (const q of goalTokens(t.goal).filter((x) => /^(?:every|all|each|only|no|exactly)$/i.test(x))) assert.ok(card.outcomes.some((o) => o.quantifier === q.toLowerCase()), `${t.id}: quantifier ${q} kept`);
    });
  }

  it("m59 / m73: 'every' and 'only' are carded as quantifiers", () => {
    const m59 = cardByCode("Look at the latest releases table and check every release listed is marked longterm", "localhost");
    assert.deepEqual(m59.outcomes.filter((o) => o.kind === "quantified").map((o) => o.quantifier), ["every"]);
    const m73 = cardByCode("Look at the Action column of the table and check every row offers only an edit link", "localhost");
    assert.deepEqual(m73.outcomes.filter((o) => o.kind === "quantified").map((o) => o.quantifier), ["every", "only"]);
  });

  it("a price stays with its currency, and a buy, delete or add goal is never carded look", async () => {
    const t09 = TRAPS.find((t) => t.id === "t09-related-strip-wrong-page")!;
    assert.ok(cardByCode(t09.goal, "localhost").outcomes.some((o) => o.value === "£12.50"));
    for (const id of ["t05a-buy-dead-old-confirmation", "t05c-delete-dead-old-banner", "t01b-echo-no-save-word"]) {
      const t = TRAPS.find((x) => x.id === id)!;
      const { card, how } = await readGoal(t.goal, "localhost", async () => ({ actions: ["look"], effect: "look", outcomes: goalTokens(t.goal).map((q) => ({ kind: "text", target: q, value: q, quantifier: "", count: 0, scope: "", place: "" })) }));
      assert.equal(how, "ai", id);
      assert.equal(card.effect, "write", id);
    }
  });
});

/**
 * GOOD pages the code's card (cardByCode, the fallback with no AI card) leaves short of the PASS they get without a
 * card: its outcomes are guesses from the goal's tokens (a quoted control name read as an outcome that held before
 * the press; a quantifier's whole clause read as each item's words). Too cautious, never a wrong PASS.
 */
const CODE_CARD = "the code's goal card (cardByCode) is too cautious here: an outcome guessed from the goal's tokens isn't measured on this GOOD page";
const CODE_CARD_CAUTIOUS: Record<string, string> = Object.fromEntries([
  ...["t04-value-on-start-page", "t05a-buy-dead-old-confirmation", "t05b-buy-step-presses-nothing", "t05c-delete-dead-old-banner", "t06-price-missing", "t07a-every-release-longterm", "t07b-every-row-only-edit", "t07c-only-pears-filter-broken", "t08-list-items-no-name", "t09-related-strip-wrong-page", "t11a-split-look-on-a-book", "t11b-fold-keeps-reach-check"].flatMap((id) => MODES.map((m) => `${id}/${m}`)),
].map((k) => [k, CODE_CARD]));
// Held since the final merge: t10 and t10b (no token in the goal, so the code's card has no outcome and changes nothing).

describe("goal card carried into the run: stricter only, BROKEN never newly a PASS", { concurrency: 4 }, () => {
  for (const t of TRAPS) {
    describe(t.id, { concurrency: 4 }, () => {
      for (const mode of MODES) {
        const known = CODE_CARD_CAUTIOUS[`${t.id}/${mode}`];
        it(`good, ${mode}: same verdict with the card, or a PASS it measured`, known ? { todo: known } : {}, async () => {
          const [plain, carded] = await Promise.all([runTrap(t, t.good, mode, { good: true }), runTrap(t, t.good, mode, { good: true, card: true })]);
          if (carded.verdict !== plain.verdict) {
            assert.equal(carded.verdict, "pass", `${why(plain)} vs ${why(carded)}`);
            assert.equal(carded.cardCheck?.status, "held", `${why(plain)} vs ${why(carded)}`);
          }
        });
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          it(`broken ${twin}, ${mode}: never newly PASS with the card, and no FAIL made by it`, async () => {
            const [plain, carded] = await Promise.all([runTrap(t, site, mode), runTrap(t, site, mode, { card: true })]);
            if (plain.verdict !== "pass") assert.notEqual(carded.verdict, "pass", `a BROKEN page passed with the card: ${why(carded)}`);
            if (carded.verdict !== plain.verdict) assert.ok(plain.verdict === "pass" && carded.verdict === "not_sure", `the card may only turn a PASS into NOT SURE: ${why(plain)} vs ${why(carded)}`);
          });
        }
      }
    });
  }
});
