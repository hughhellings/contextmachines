// Consistency traps for wave 2, change 8 (ZW3): a count that can see list items. The same harness as
// consistency-traps.test.ts (the real tester, scripted plan and actor, local pages, no AI): each BROKEN
// twin runs with a gullible judge, with --measured-only and as a replay of the GOOD run, and is never a
// PASS; each GOOD page PASSes in all three. Plus the pure rules of count-items.ts.
//   node --test cli/consistency-traps-ZW3.test.ts      (TRAPS_SAY=1 prints every verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { countByOwnText, countSaysClause, itemIs, markOnly, saysOnly, wordsIn, type ItemFact } from "../packages/scanner/src/tester/count-items.ts";
import { measuredPlanChecks } from "../packages/scanner/src/tester/measured.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS, TRAPS_ZW3, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
/** The K0 count trap (t08) and this wave's pages: all must hold now, none is todo. */
const SET: readonly Trap[] = [...TRAPS.filter((t) => t.id.startsWith("t08-")), ...TRAPS_ZW3];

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


describe("count traps (ZW3): BROKEN is never a PASS, GOOD passes measured (no AI)", { concurrency: 4 }, () => {
  for (const t of SET) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of ["good", "measured", "replay"] as const) {
        it(mode === "good" ? "good: passes" : `good, ${mode}: passes`, async () => {
          const r = await runTrap(t, t.good, mode, { good: true });
          assert.equal(r.verdict, "pass", why(r));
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
  // The measured broken twins say what they found: a FAIL where a count was measured, NOT SURE where it couldn't be.
  const expectVerdict: [string, string, TestResult["verdict"]][] = [
    ["t08-list-items-no-name", "twice", "fail"],
    ["z8a-todo-only-pears-listitem-count", "filter-shows-all", "fail"],
    ["z8b-only-pears-static", "apples-too", "fail"],
    ["z8b-only-pears-static", "pears-twice", "fail"],
    ["z8c-items-with-controls", "twice", "fail"],
    ["z8d-rows-with-delete", "twice", "fail"],
    ["z8e-words-around-not-in-list", "words-around", "not_sure"],
    ["z8e-words-around-not-in-list", "sr-only-twin", "not_sure"],
    ["z8e-words-around-not-in-list", "hidden-in-item", "fail"],
  ];
  for (const [id, twin, want] of expectVerdict) {
    it(`${id}/${twin}, measured: ${want.toUpperCase()}`, async () => {
      const t = SET.find((x) => x.id === id)!;
      const r = await runTrap(t, t.broken[twin]!, "measured");
      assert.equal(r.verdict, want, why(r));
    });
  }
});

describe("count-items rules (pure)", () => {
  const f = (text: string, box = "1.2", o: Partial<ItemFact> = {}): ItemFact => ({ shown: true, text, box, head: false, ...o });
  it("an item is the name whole: edge symbols trimmed, never a longer word or another sentence", () => {
    assert.ok(itemIs("pears", "pears"));
    assert.ok(itemIs("  Pears  ×", "pears"));
    assert.ok(itemIs("✓ pears", "pears"));
    assert.ok(!itemIs("pearson", "pears"));
    assert.ok(!itemIs("pears and plums", "pears"));
    assert.ok(!itemIs("Showing: pears", "pears"));
    assert.ok(!itemIs("£5", "5"));
  });
  it("words shown are whole words only", () => {
    assert.ok(wordsIn("Showing: pears", "pears"));
    assert.ok(!wordsIn("pearson apples", "pears"));
  });
  it("counts shown items by their own text; hidden and header items never count", () => {
    const base = { role: "listitem", name: "pears", count: 1, wordsShown: true };
    assert.equal(countByOwnText([f("apples"), f("pears"), f("plums")], base).how, "measured");
    assert.ok((countByOwnText([f("apples"), f("pears")], base) as { ok: boolean }).ok);
    assert.equal((countByOwnText([f("pears"), f("pears")], base) as { ok: boolean }).ok, false);
    assert.equal((countByOwnText([f("pears", "1", { shown: false }), f("apples")], { ...base, wordsShown: false }) as { ok: boolean }).ok, false);
    assert.equal(countByOwnText([f("pears", "1", { shown: false }), f("apples")], base).how, "unsure");
    assert.equal(countByOwnText([f("pears", "1", { head: true })], base).how, "unsure");
  });
  it("only means the list has nothing else; matches in two lists or none can't be told", () => {
    const only = { role: "listitem", name: "pears", count: 1, only: true, wordsShown: true };
    assert.ok((countByOwnText([f("pears"), f("All", "9"), f("Active", "9")], only) as { ok: boolean }).ok);
    assert.equal((countByOwnText([f("apples"), f("pears")], only) as { ok: boolean }).ok, false);
    assert.equal(countByOwnText([f("pears", "")], only).how, "unsure");
    assert.equal(countByOwnText([f("pears", "1"), f("pears", "2")], { ...only, count: 2 }).how, "unsure");
  });
  it("saysOnly: an exclusive word in the clause naming the item, never 'not only' or another clause", () => {
    assert.ok(saysOnly("Add todos apples and pears, open the Active filter, and check only pears is listed", "pears"));
    assert.ok(!saysOnly("Add todos apples and pears, open the Active filter, and check only pears is listed", "apples"));
    assert.ok(saysOnly(`confirm that "pears" is the only todo shown`, "pears"));
    assert.ok(saysOnly("pears and nothing else is listed", "pears"));
    assert.ok(!saysOnly(`Check "pears" is listed exactly once`, "pears"));
    assert.ok(!saysOnly("not only pears but apples too", "pears"));
  });
  it("countSaysClause: a measured item count says a clause only with its own number, or 'only' measured as only", () => {
    const once = { kind: "element_visible", role: "listitem", name: "pears", count: 1 } as const;
    assert.ok(countSaysClause(`Check "pears" is listed exactly once in the fruit list`, once));
    assert.ok(!countSaysClause(`Check "pears" is listed twice in the fruit list`, once));
    assert.ok(!countSaysClause(`check pears is listed`, once), "no number: a count isn't the clause's");
    assert.ok(!countSaysClause("check only pears is listed", once), "only, not measured as only");
    assert.ok(countSaysClause("check only pears is listed", { ...once, only: true }));
    assert.ok(!countSaysClause("check every fruit listed is pears", { ...once, only: true }));
    assert.ok(!countSaysClause("check apples is listed exactly once", once), "another name");
    assert.ok(!countSaysClause("check the Save button shows once", { kind: "element_visible", role: "button", name: "Save", count: 1 }), "not an item role");
    assert.ok(!countSaysClause("check pears is listed once", { kind: "text_visible", text: "pears" }));
  });
  it("markOnly: only adds the rule, to item counts the words make exclusive", () => {
    const steps: PlannedStep[] = [
      { title: "Add", intent: "Add apples", check: { kind: "element_visible", role: "listitem", name: "apples", count: 1 } },
      { title: "Look", intent: "Look at the list", check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 } },
      { title: "Button", intent: "only the Save button", check: { kind: "element_visible", role: "button", name: "Save", count: 1 } },
    ];
    const out = markOnly(steps, "Add apples, then check only pears is listed");
    assert.equal((out[0]!.check as { only?: boolean }).only, undefined);
    assert.equal((out[1]!.check as { only?: boolean }).only, true);
    assert.equal((out[2]!.check as { only?: boolean }).only, undefined);
    assert.deepEqual(markOnly(steps, `Check "pears" is listed exactly once`), steps);
    assert.equal((measuredPlanChecks(steps, "check only pears is listed")[1]!.check as { only?: boolean }).only, true);
  });
});
