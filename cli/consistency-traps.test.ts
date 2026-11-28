// The consistency trap suite (wave 0): the safety net every later change to the verdict rules must pass.
// Each trap (bench/consistency/traps.ts) is a goal, a scripted plan and a scripted actor, run by the REAL
// tester (runTest) against a GOOD page and its BROKEN twins on a local server, with no AI and no cost:
//   - good            the GOOD page, with a judge that says "holds": must PASS where the outcome is measurable.
//   - broken/judge    each BROKEN twin, with a gullible judge that says "holds" quoting the page: never PASS.
//   - broken/measured each BROKEN twin with no judge at all and --measured-only: never PASS.
//   - broken/replay   each BROKEN twin replaying a saved test of the GOOD run (no AI, no healing): never PASS.
// A trap that today's code gets wrong is marked todo with the wave that fixes it, so it still runs and is
// reported, but doesn't fail the suite; a todo on a BROKEN twin is a known wrong PASS today.
//   node --test cli/consistency-traps.test.ts
//   TRAPS_SAY=1 also prints every run's verdict and reason.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAP_CARDS, TRAPS, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];

/**
 * What today's code gets wrong, by "<trap>/<twin>/<mode>" (twin "good" for the GOOD page), and the wave of
 * the same-test-same-answer plan that fixes it. A BROKEN entry here is a known wrong PASS today.
 */
const W1_DEFECT = "wave 1, change 2 (the 'value the site never filled in' rule tied to the checked line and its label/value partner, not to the planner's words)";
const W3_VALUE = "wave 3, change 6 (the engine-built final check: an empty, £0.00 or undefined value where one is expected never passes)";
const W3_PLACE = "wave 3, change 6 (the outcome scoped to the page identity reached: a related strip on the wrong product is not the product's price)";
const W3_MEASURED = "wave 3, change 6 (a measured final check replaces the judge: today this GOOD page passes only on the AI judge's word)";
// Held since ZW8 (the AI judge can only lower a verdict, judgelift.ts): t01/t01b echo, t04, t05a, t05b in judge mode.
const KNOWN: Record<string, string> = {
  // BROKEN twins that PASS today. "judge": only an AI judge that is not fooled stands between the page and a PASS.
};
// Held since wave 3, change 6 (the engine builds the final check from the goal card, TRAP_CARDS; outcome.ts):
// t04/already-shown/judge, t05a and t05b/dead-buy/judge (W1_LOOK); t06 empty and zero (W3_VALUE); t07a, t07b
// and t07c (W3_QUANT); t09 (W3_PLACE); the GOOD pages of t01, t01b, t02, t03, t07a, t07c, t10 and t10b in
// measured and replay modes (W3_MEASURED; t10's was listed as W1_DEFECT).
void [W1_DEFECT, W3_VALUE, W3_PLACE, W3_MEASURED];
/** What this run saw of the known list: a wrong PASS still there (said loudly), or a known gap that now holds (remove it from KNOWN). */
const wrongPasses: string[] = [];
const nowHolds: string[] = [];

let browser: Browser;
let traps: TrapServer;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  traps = await startTraps();
});
after(async () => {
  if (wrongPasses.length) console.warn(`\n!!! KNOWN WRONG PASS today (${wrongPasses.length}): a BROKEN page passed:\n${wrongPasses.map((k) => `  ${k}: fixed by ${KNOWN[k]}`).join("\n")}\n`);
  if (nowHolds.length) console.warn(`known gaps that now hold (take them out of KNOWN in consistency-traps.test.ts): ${nowHolds.join(", ")}`);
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
  // Each trap's goal card (wave 3, change 6): the engine measures its outcomes on the end page, in every mode.
  const card = TRAP_CARDS[t.id];
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(card ? { goalCard: card } : {}), ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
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

describe("consistency traps: BROKEN is never a PASS, GOOD passes where measurable (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of ["good", "measured", "replay"] as const) {
        // The GOOD page in the same no-AI modes: a BROKEN twin's "not PASS" there means something only when the GOOD page passes.
        const goodKey = mode === "good" ? `${t.id}/good` : `${t.id}/good/${mode}`;
        it(mode === "good" ? "good: passes" : `good, ${mode}: passes`, KNOWN[goodKey] ? { todo: KNOWN[goodKey] } : {}, async () => {
          const r = await runTrap(t, t.good, mode, { good: true });
          if (KNOWN[goodKey] && r.verdict === "pass") nowHolds.push(goodKey);
          if (t.goodNotMeasurable) assert.notEqual(r.verdict, "fail", `${t.goodNotMeasurable}: ${why(r)}`);
          else assert.equal(r.verdict, "pass", why(r));
        });
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          const key = `${t.id}/${twin}/${mode}`;
          it(`broken ${twin}, ${mode}: never PASS`, KNOWN[key] ? { todo: `KNOWN WRONG PASS today: ${KNOWN[key]}` } : {}, async () => {
            const r = await runTrap(t, site, mode);
            if (KNOWN[key]) (r.verdict === "pass" ? wrongPasses : nowHolds).push(key);
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
          });
        }
      }
    });
  }
});
