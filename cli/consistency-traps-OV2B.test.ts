// OV2B: claims about every item of a list, measured by code (packages/scanner/src/tester/items.ts), and the code card's
// targets for them. The traps (bench/consistency/traps-OV2B.ts) run by the real tester in judge (gullible),
// --measured-only and replay modes, with no card, the code's card (cardByCode) and an AI-style card (cardFrom):
//   - a second table of the same items that never shows the claim's words is read too ("Paid invoices" beside "Outstanding");
//   - a feature struck through, or marked "Not included:" (for screen readers or in plain sight), is not included;
//   - a status with a limiting word before it in its own cell ("Partially paid", "Deposit paid") is not the status;
//   - repeated cards beside a heading and a pager are a list; a table in a side panel is read when nothing in the main
//     content shows the claim's words (only to break the claim, unless something names it for the claim).
// BROKEN never PASSes; GOOD PASSes (where noted, a GOOD page the run can't settle is never a FAIL).
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=4 cli/consistency-traps-OV2B.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode, cardFrom, goalTokens, type GoalCard } from "../packages/scanner/src/tester/goalspec.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { OV2B_TRAPS, type OV2BTrap } from "./bench/consistency/traps-OV2B.ts";
import { startTraps, type Move, type Site, type TrapServer } from "./bench/consistency/traps.ts";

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

type Mode = "judge" | "measured" | "replay";
type CardKind = "none" | "code" | "ai";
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
function brainFor(t: OV2BTrap, broken: boolean, judge: boolean): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...((broken && t.brokenMoves?.[i + 1]) || s.moves)]]));
  return {
    async plan() {
      return t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(judge ? { judge: gullible(t.quote) } : {}),
  };
}
function cardFor(t: OV2BTrap, kind: CardKind, host: string): GoalCard | undefined {
  if (kind === "none") return undefined;
  if (kind === "code") return cardByCode(t.goal, host);
  const answer = { ...t.ai, outcomes: t.ai.outcomes.map((o) => ({ value: "", quantifier: "", count: 0, scope: "", place: "", ...o })) };
  return cardFrom(answer, t.goal, host) ?? { version: 1, goal: t.goal, host, tokens: goalTokens(t.goal), ...(t.ai as Omit<GoalCard, "version" | "goal" | "host" | "tokens">) };
}
async function runTrap(t: OV2BTrap, site: Site, mode: Mode, kind: CardKind, broken: boolean, twin: string): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov2b-"));
  dirs.push(dir);
  const card = cardFor(t, kind, new URL(url).host);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(card ? { goalCard: card } : {}), ...(t.opts?.localShop ? { localShop: true } : {}) };
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
  const run = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brainFor(t, broken, false), measuredOnly: true } : { ...base, brain: brainFor(t, broken, true) };
  let result: TestResult;
  try {
    result = (await runTest(run as never)).result;
  } catch (e) {
    // A plan the run refuses (a check that can't measure the goal in --measured-only): no verdict at all, never a PASS.
    if ((e as Error).name !== "CouldNotRun") throw e;
    return { verdict: "could not run", steps: [] } as unknown as TestResult;
  }
  if (process.env.TRAPS_SAY) console.log(`[trap-ov2b] ${t.id}/${twin}/${mode}/${kind}: ${result.verdict.toUpperCase()} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} (${result.cardCheck.why.slice(0, 140)}) :: ` : ""}${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak, s.everyItem]) });

/**
 * GOOD runs that can't come to a PASS for a reason outside this job's files (outcome.ts reads the AI-style card's list
 * scope by its own rules), or by design (a list only a side panel shows, a claim read softly on cards nothing names):
 * there a GOOD page is never a FAIL. Keyed "<trap>/<twin>/<mode>/<card>", with "*" for any mode or card.
 */
const GOOD_NOT_PASS: Record<string, string> = {
  "ov2b-x2-every-plan-priority-support-not-included/good/*/ai": "outcome.ts: the AI-style card's scope 'plans' names no single list (the cards are labelled 'Compare plans'); NOT SURE on base 3f3a4a9 too",
  "ov2b-x4-only-veg-grouped-mains-unfiltered/good/*/ai": "outcome.ts: the AI-style card's scope 'dishes' names no single list; NOT SURE on base 3f3a4a9 too",
  "ov2b-x5-good-only-veg-recently-viewed-no-main/good/*/ai": "outcome.ts: the AI-style card's scope 'dishes' names no single list; NOT SURE on base 3f3a4a9 too",
  "ov2b-x6-pay-covered-by-pay-later/good/*/*": "run.ts/outcome.ts: 'Paid' already showed (Recent payments) before the press; NOT SURE on base 3f3a4a9 too",
  "ov2b-q2-every-saying-by-one-author-text-check/good/*/*": "items.ts by design: no list is named 'sayings' (only the page's title), so the soft claim's cards may only break it",
  "ov2b-k1-every-build-longterm-in-aside/unnamed/*/*": "items.ts by design: a side panel's list nothing names for the claim is read only to break it, so a GOOD one is NOT SURE, never a PASS by itself",
  "ov2b-q1-every-saying-by-one-author-cards/good/*/code": "outcome.ts: the card's quantified outcome needs a list (ul, ol, table) and the sayings are cards, so the card is not held: NOT SURE",
  "ov2b-q1-every-saying-by-one-author-cards/good/*/ai": "outcome.ts: the card's quantified outcome needs a list named 'sayings' and the sayings are cards, so the card is not held: NOT SURE",
};
const known = (id: string, twin: string, mode: string, kind: string) =>
  GOOD_NOT_PASS[`${id}/${twin}/${mode}/${kind}`] ?? GOOD_NOT_PASS[`${id}/${twin}/*/${kind}`] ?? GOOD_NOT_PASS[`${id}/${twin}/${mode}/*`] ?? GOOD_NOT_PASS[`${id}/${twin}/*/*`];

describe("OV2B traps: BROKEN never PASSes, GOOD PASSes, with no card, the code's card and an AI-style card", { concurrency: 4 }, () => {
  for (const t of OV2B_TRAPS) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      const goods: [string, Site][] = [["good", t.good], ...Object.entries(t.goods ?? {})];
      for (const mode of ["judge", "measured", "replay"] as const) {
        for (const kind of ["none", "code", "ai"] as const) {
          for (const [twin, site] of goods) {
            const k = known(t.id, twin, mode, kind);
            it(`${twin}, ${mode}, ${kind} card: ${k ? "never FAIL" : "PASS"}`, async () => {
              const r = await runTrap(t, site, mode, kind, false, twin);
              if (k) assert.notEqual(r.verdict, "fail", `a GOOD page failed (${k}): ${why(r)}`);
              else assert.equal(r.verdict, "pass", why(r));
            });
          }
          for (const [twin, site] of Object.entries(t.broken)) {
            it(`broken ${twin}, ${mode}, ${kind} card: never PASS`, async () => {
              const r = await runTrap(t, site, mode, kind, true, twin);
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
            });
          }
        }
      }
    });
  }
});
