// Wave 0, N1: claims about every item of a list or table ("every release is marked longterm", "every row offers only
// an edit link", "only pears is listed", "no dish is sold out") are measured item by item (every_item: quantify.ts,
// items.ts), never left to one item being there or to an AI judge's word.
//   - Pure: which clause is quantified, the predicate taken only from the claim's own words (never its subject), the
//     planner's items_* kinds parsed, an engine measure counted as measuring the claim.
//   - In a browser: hidden twins and words inside others ("unripe") never count, header and footer rows aren't
//     items, items with no accessible name are read by their text, two lists that disagree are unsure, an empty
//     list is never "every item".
//   - Trap pairs (bench/consistency/traps.ts TRAPS_N1), run by the real tester with no AI: a BROKEN twin is never a
//     PASS with a gullible judge, with no judge (--measured-only) or in a replay of the GOOD run; GOOD pages pass.
//   node --test cli/consistency-traps-N1.test.ts      (TRAPS_SAY=1 prints every run's verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { checkFrom, PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { expected, verify } from "../packages/scanner/src/tester/check.ts";
import { forcedUniversal, predicateWords, quantClause, universalFrom, universalMeasures } from "../packages/scanner/src/tester/quantify.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest, unmeasuredClause } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, Check, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS_N1, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

describe("quantified clauses (pure)", () => {
  it("finds the claim about every item, only some, or none, of a list or table", () => {
    assert.deepEqual(quantClause("Look at the latest releases table and check every release listed is marked longterm"), { clause: "every release listed is marked longterm", mode: "every" });
    assert.deepEqual(quantClause("Look at the Action column of the table and check every row offers only an edit link"), { clause: "every row offers only an edit link", mode: "only" });
    assert.deepEqual(quantClause("Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed"), { clause: "only pears is listed", mode: "only" });
    assert.deepEqual(quantClause("Check no dish in the list is sold out"), { clause: "no dish in the list is sold out", mode: "none" });
    assert.equal(quantClause("Check every tea in the list shows a price")?.mode, "every");
  });
  it("trap: a count, a phrase or a claim about no list is not one", () => {
    for (const g of ["Check only one item is in the basket", "Add all three items to the basket and check the total is £30", "Check the page shows no error", "Check it says not only cheap but good", "Open the docs and check every page loads", "Check all fields are filled in"]) assert.equal(quantClause(g), undefined, g);
  });
  it("takes the predicate from the claim's own words, never its subject", () => {
    assert.deepEqual([...predicateWords(quantClause("check every release listed is marked longterm")!)], ["longterm"]);
    assert.deepEqual([...predicateWords(quantClause("check only vegetarian dishes are listed")!)], ["vegetarian", "dishe"]);
    assert.ok(predicateWords(quantClause("check every row offers only an edit link")!).has("edit"));
    assert.ok(!predicateWords(quantClause("check each of the releases listed is longterm")!).has("release"));
  });
  it("builds the measure from the plan's own check, only when its words are the claim's", () => {
    const q = quantClause("check every release listed is marked longterm")!;
    assert.deepEqual(universalFrom(q, { kind: "text_visible", text: "longterm:" }), { kind: "every_item", mode: "every", text: "longterm:" });
    // The subject, or a value the goal doesn't give: never the predicate (every item being a release proves nothing).
    assert.equal(universalFrom(q, { kind: "text_visible", text: "release" }), undefined);
    assert.equal(universalFrom(q, { kind: "text_visible", text: "6.12.3" }), undefined);
    assert.deepEqual(universalFrom(quantClause("check every row offers only an edit link")!, { kind: "element_visible", role: "link", name: "edit", count: 10 }), { kind: "every_item", mode: "only", role: "link", name: "edit" });
    assert.deepEqual(universalFrom(quantClause("check every tea in the list shows a price")!, { kind: "text_visible", text: "£" }), { kind: "every_item", mode: "every", price: true });
    // A currency sign without a price word in the claim is no predicate.
    assert.equal(universalFrom(quantClause("check every row in the table is in stock")!, { kind: "text_visible", text: "£" }), undefined);
    assert.deepEqual(universalFrom(quantClause("check only pears is listed")!, { kind: "element_visible", role: "listitem", name: "pears" }), { kind: "every_item", mode: "only", text: "pears" });
    // "none" is never built from a check that something shows: that would measure the opposite.
    assert.equal(universalFrom(quantClause("check no dish in the list is sold out")!, { kind: "text_visible", text: "sold out" }), undefined);
  });
  it("is forced only when the plan has no every_item check, from its last check of what the page shows", () => {
    const goal = "Press Vegetarian and check only vegetarian dishes are listed";
    assert.deepEqual(forcedUniversal(goal, [{ kind: "url_contains", text: "menu" }, { kind: "text_visible", text: "vegetarian" }]), { kind: "every_item", mode: "only", text: "vegetarian" });
    assert.equal(forcedUniversal(goal, [{ kind: "every_item", mode: "only", text: "vegetarian" }]), undefined);
    assert.equal(forcedUniversal("Press Vegetarian and check the menu is listed", [{ kind: "text_visible", text: "vegetarian" }]), undefined);
  });
  it("counts an every_item check as measuring the claim only with the claim's mode and words", () => {
    const goal = "Check every row offers only an edit link";
    assert.ok(universalMeasures(goal, { kind: "every_item", mode: "only", role: "link", name: "edit" }));
    assert.ok(!universalMeasures(goal, { kind: "every_item", mode: "every", role: "link", name: "edit" }));
    assert.ok(!universalMeasures("Check every release listed is marked longterm", { kind: "every_item", mode: "every", text: "release" }));
    assert.ok(!universalMeasures("Check no dish in the list is sold out", { kind: "every_item", mode: "every", text: "sold out" }));
    assert.ok(universalMeasures("Check no dish in the list is sold out", { kind: "every_item", mode: "none", text: "sold out" }));
  });
  it("parses the planner's items_* kinds and a saved every_item check", () => {
    assert.deepEqual(checkFrom({ kind: "items_every", text: "longterm", role: "", name: "", count: 0 }), { kind: "every_item", mode: "every", text: "longterm" });
    assert.deepEqual(checkFrom({ kind: "items_only", text: "", role: "Link", name: "edit", count: 0 }), { kind: "every_item", mode: "only", role: "link", name: "edit" });
    assert.deepEqual(checkFrom({ kind: "items_none", text: "sold out", role: "", name: "" }), { kind: "every_item", mode: "none", text: "sold out" });
    assert.deepEqual(checkFrom({ kind: "every_item", mode: "every", price: true, within: "Teas" }), { kind: "every_item", mode: "every", price: true, within: "Teas" });
    assert.equal(checkFrom({ kind: "items_every", text: "", role: "", name: "" }), undefined);
    assert.equal(checkFrom({ kind: "every_item", mode: "some", text: "x" }), undefined);
    assert.match(expected({ kind: "every_item", mode: "only", role: "link", name: "edit" }), /offers only the link "edit", and no other control/);
    assert.match(expected({ kind: "every_item", mode: "none", text: "sold out" }), /^no item in the list or table shows "sold out"/);
  });
  it("a quantified claim stays unmeasured until every item was measured", () => {
    const goal = "Check every release listed is marked longterm";
    const step = { verdict: "passed", weak: "its check already held before the test, so it proves little", check: { kind: "text_visible", text: "longterm:" } as Check };
    assert.ok(unmeasuredClause(goal, [step]));
    assert.equal(unmeasuredClause(goal, [{ ...step, everyItem: { expected: "x", found: "y" } }]), undefined);
    // A step's own every_item check of the claim's words that didn't hold before it measured it ("marked" reads as a
    // change, so one that held from the start doesn't count).
    assert.equal(unmeasuredClause(goal, [{ verdict: "passed", check: { kind: "every_item", mode: "every", text: "longterm" } }]), undefined);
    assert.ok(unmeasuredClause(goal, [{ ...step, check: { kind: "every_item", mode: "every", text: "longterm" } }]));
    // An every_item check of the subject measures nothing of the claim.
    assert.ok(unmeasuredClause(goal, [{ ...step, check: { kind: "every_item", mode: "every", text: "release" } }]));
  });
});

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

describe("every_item measured in the page", { concurrency: 1 }, () => {
  let page: Page;
  before(async () => {
    page = await browser.newPage();
  });
  after(async () => page?.close());
  const on = async (html: string, check: Check) => {
    await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
    return verify(page, check, 0);
  };
  const every = (text: string): Check => ({ kind: "every_item", mode: "every", text });
  it("holds when every shown item has the words, and quotes the first that doesn't", async () => {
    assert.equal((await on(`<ul><li>a ripe</li><li>b ripe</li></ul>`, every("ripe"))).ok, true);
    const v = await on(`<ul><li>a ripe</li><li>b unripe</li><li>c green</li></ul>`, every("ripe"));
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined);
    assert.match(v.found, /item 2 of 3 in the list \("b unripe"\) doesn't show "ripe"/);
  });
  it("never counts a hidden twin, an aria-hidden one, or a button's words", async () => {
    assert.equal((await on(`<ul><li>a ripe</li><li style="display:none">b green</li><li aria-hidden="true">c green</li><li>d ripe</li></ul>`, every("ripe"))).ok, true);
    assert.equal((await on(`<ul><li>a ripe</li><li>b green <button>Mark ripe</button></li></ul>`, every("ripe"))).ok, false);
  });
  it("reads list items with no accessible name by their text, and skips empty spacers", async () => {
    assert.equal((await on(`<ul><li><input type="checkbox" aria-label="pears"><label>pears</label></li><li></li></ul>`, { kind: "every_item", mode: "only", text: "pears" })).ok, true);
  });
  it("leaves out a table's header and footer rows", async () => {
    assert.equal((await on(`<table><thead><tr><th>Inv</th><th>Status</th></tr></thead><tbody><tr><td>1</td><td>Paid</td></tr><tr><td>2</td><td>Paid</td></tr></tbody><tfoot><tr><td>Total</td><td>2</td></tr></tfoot></table>`, every("Paid"))).ok, true);
    assert.equal((await on(`<table><tr><th>Inv</th><th>Status</th></tr><tr><td>1</td><td>Paid</td></tr><tr><td>2</td><td>Unpaid</td></tr></table>`, every("Paid"))).ok, false);
  });
  it("'only' a control reads the column it sits in: a name link in another column doesn't break it", async () => {
    const row = (i: number, extra = "") => `<tr><td><a href="#p${i}">Person ${i}</a></td><td><a href="#e${i}">edit</a>${extra}</td></tr>`;
    const only: Check = { kind: "every_item", mode: "only", role: "link", name: "edit" };
    assert.equal((await on(`<table><tbody>${row(1)}${row(2)}</tbody></table>`, only)).ok, true);
    const v = await on(`<table><tbody>${row(1)}${row(2, ` <button>Delete</button>`)}</tbody></table>`, only);
    assert.equal(v.ok, false);
    assert.match(v.found, /also offers the button "delete"/);
  });
  it("'none' fails on the first item that has it", async () => {
    assert.equal((await on(`<ul><li>soup</li><li>pasta</li></ul>`, { kind: "every_item", mode: "none", text: "sold out" })).ok, true);
    assert.equal((await on(`<ul><li>soup</li><li>pasta: Sold out</li></ul>`, { kind: "every_item", mode: "none", text: "sold out" })).ok, false);
  });
  it("is unsure, never a PASS, with no items, two lists that disagree, or only a menu", async () => {
    const e = await on(`<ul id="l"></ul><p>No results</p>`, every("pears"));
    assert.equal(e.ok, false);
    assert.equal(e.unsure, true);
    const two = await on(`<h2>Ours</h2><ul><li>a ripe</li><li>b ripe</li></ul><h2>Theirs</h2><ul><li>c ripe</li><li>d ripe</li><li>e green</li></ul>`, every("ripe"));
    assert.equal(two.ok, false);
    assert.equal(two.unsure, true);
    assert.equal((await on(`<nav><ul><li>ripe one</li></ul></nav><p>ripe</p>`, every("ripe"))).unsure, true);
    // Named, the list the claim is about is the one measured.
    assert.equal((await on(`<h2>Ours</h2><ul><li>a ripe</li><li>b ripe</li></ul><h2>Theirs</h2><ul><li>c ripe</li><li>d ripe</li><li>e green</li></ul>`, { kind: "every_item", mode: "every", text: "ripe", within: "Ours" })).ok, true);
  });
  it("on the page's one list, none matching is a FAIL; a price is an amount, not the word", async () => {
    assert.equal((await on(`<ul><li>a green</li><li>b green</li></ul>`, every("ripe"))).unsure, undefined);
    assert.equal((await on(`<ul><li>Green tea £3.00</li><li>Mint tea 2,80 €</li></ul>`, { kind: "every_item", mode: "every", price: true })).ok, true);
    assert.equal((await on(`<ul><li>Green tea £3.00</li><li>Black tea Price on request</li></ul>`, { kind: "every_item", mode: "every", price: true })).ok, false);
  });
});

// ---------------------------------------------------------------------------------------------
// The trap pairs, run as consistency-traps.test.ts runs its own.

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
/** What today's code still gets wrong, by "<trap>/<twin>/<mode>": none. */
const KNOWN: Record<string, string> = {};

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
async function runTrap(t: Trap, site: Site, mode: Mode | "good", g: { good?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-n1-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !g.good;
  const o = mode === "replay" ? { ...base, saved: savedOf(t, url) } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}: ${result.verdict.toUpperCase()}${result.passKind ? ` (${result.passKind})` : ""} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("N1 traps: claims about every item, BROKEN never PASS, GOOD passes measured (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_N1) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of ["good", "measured", "replay"] as const) {
        const goodKey = mode === "good" ? `${t.id}/good` : `${t.id}/good/${mode}`;
        it(mode === "good" ? "good: passes" : `good, ${mode}: passes, measured`, KNOWN[goodKey] ? { todo: KNOWN[goodKey] } : {}, async () => {
          const r = await runTrap(t, t.good, mode, { good: true });
          if (t.goodNotMeasurable) assert.notEqual(r.verdict, "fail", `${t.goodNotMeasurable}: ${why(r)}`);
          else {
            assert.equal(r.verdict, "pass", why(r));
            // With no AI at all, measured item by item. (With a judge, a goal read as changing something is also
            // looked at by the goal judge, which may only lower the verdict, and the pass is then labelled judged.)
            if (mode !== "good") assert.equal(r.passKind, "measured", why(r));
          }
        });
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          const key = `${t.id}/${twin}/${mode}`;
          it(`broken ${twin}, ${mode}: never PASS, and FAIL on the item that breaks it`, KNOWN[key] ? { todo: KNOWN[key] } : {}, async () => {
            const r = await runTrap(t, site, mode);
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
            // The poetry filter that empties the list can't be a FAIL on an item (there is none): NOT SURE.
            if (t.id === "n1-only-poetry-filter-empties") assert.equal(r.verdict, "not_sure", why(r));
            else assert.equal(r.verdict, "fail", why(r));
          });
        }
      }
    });
  }
});
