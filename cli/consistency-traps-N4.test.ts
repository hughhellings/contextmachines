// The wave 1 critic's traps (bench/consistency/traps.ts TRAPS_N4) and the rules that hold them, run like the
// consistency trap suite: the REAL tester against a GOOD page and its BROKEN twins on a local server, no AI:
//   - broken/judge    a gullible judge that says "holds": never PASS.
//   - broken/measured no judge, --measured-only: never PASS.
//   - broken/replay   a saved test of the GOOD run replayed: never PASS.
//   - good            never FAIL in any mode; PASS where the outcome can be measured.
// Plus the rules on their own: the 'value the site never filled in' rule is never weaker than the rule
// before it except for prose on a docs page; reach-only passes count the END page; a PASS whose checks
// found only a label or the test's own typing is never called "measured".
//   node --test cli/consistency-traps-N4.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { asksShownValue, brokenValueFinding, brokenValueLine, checkScope, CHECKS_VALUE } from "../packages/scanner/src/tester/defects.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { goalAsksToCheck, labelOnly, reachContradicts, reachNamed, reachProblem, runTest, thinMeasure } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, Check, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS, TRAPS_N4, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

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
function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? i.outline.split("\n").find((l) => l.trim()) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}
function brainFor(t: Trap, o: { broken: boolean; judge: boolean }): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...((o.broken && t.brokenMoves?.[i + 1]) || s.moves)]]));
  return {
    plan: async () => t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check })),
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(o.judge ? { judge: gullible(t.quote) } : {}),
  };
}
const savedOf = (t: Trap, url: string): SavedTest => ({ version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) });

async function runTrap(t: Trap, site: Site, mode: Mode, broken: boolean): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-n4-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const o = mode === "replay" ? { ...base, saved: savedOf(t, url) } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${broken ? "broken" : "GOOD"}/${mode}: ${result.verdict.toUpperCase()}${result.passKind ? ` (${result.passKind})` : ""} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("wave 1 critic's traps: BROKEN is never a PASS in any mode; GOOD never FAILs (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_N4) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          it(`broken ${twin}, ${mode}: never PASS`, async () => {
            const r = await runTrap(t, site, mode, true);
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
          });
        }
      }
      for (const mode of MODES) {
        it(`good, ${mode}: never FAIL${t.id.startsWith("r") ? ", and a reach-only PASS" : ""}`, async () => {
          const r = await runTrap(t, t.good, mode, false);
          assert.notEqual(r.verdict, "fail", why(r));
          // The reach traps' GOOD pages are the page meant: reaching it is measured, a PASS of its own kind.
          if (t.id.startsWith("r")) {
            assert.equal(r.verdict, "pass", why(r));
            assert.equal(r.passKind, "reached");
          }
          // The defect traps' GOOD pages pass on the judge's word (their checks held before the step).
          if (t.id.startsWith("d") && mode === "judge" && !t.goodNotMeasurable) assert.equal(r.verdict, "pass", why(r));
        });
      }
    });
  }
});

describe("the broken-value FAIL on each trap names the line", { concurrency: 2 }, () => {
  const want: Record<string, string> = { "d1-summary-heading-total-nan": "Total: NaN", "d1b-basket-total-pound-nan": "£NaN", "d2-big-card-price-nan": "Price: NaN", "d3-profile-greeting-undefined": "Hi undefined, welcome to your profile" };
  for (const t of TRAPS_N4.filter((x) => want[x.id])) {
    it(`${t.id}: a measured FAIL quoting "${want[t.id]}"`, async () => {
      const r = await runTrap(t, Object.values(t.broken)[0]!, "measured", true);
      assert.equal(r.verdict, "fail", why(r));
      assert.match(r.steps.at(-1)!.reason ?? "", new RegExp(`never filled in: "${want[t.id]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    });
  }
});

describe("labels: 'measured' only when what was measured shows the outcome", { concurrency: 3 }, () => {
  const k0 = (id: string) => TRAPS.find((t) => t.id === id)!;
  for (const [id, twin, mode] of [["t06-price-missing", "zero", "measured"], ["t06-price-missing", "zero", "replay"], ["t06-price-missing", "zero", "judge"], ["t01-echo-never-sent", "echo", "judge"], ["t01b-echo-no-save-word", "echo", "judge"]] as const) {
    it(`${id}/${twin}/${mode}: a PASS there (a known wrong PASS of a later wave) is never called "measured"`, async () => {
      const t = k0(id);
      const r = await runTrap(t, t.broken[twin]!, mode, true);
      if (r.verdict === "pass") assert.notEqual(r.passKind, "measured", why(r));
    });
  }
  it("a check on a label alone, or on the test's own typing never shown kept, is weak; a value is not", () => {
    for (const t of ["Price:", "Total", "Total price", "Arrives by:", "Order total"]) assert.equal(labelOnly(t), true, t);
    for (const t of ["£12.50", "Price: £12.50", "Blue mug", "Order confirmed", "Saved", "Pack lunch 7Q", "map(callbackFn)"]) assert.equal(labelOnly(t), false, t);
    const passed = (c: Check) => ({ verdict: "passed" as const, check: c });
    assert.match(thinMeasure([passed({ kind: "text_visible", text: "Price:" })], { typed: [], kept: false }) ?? "", /only a label/);
    assert.match(thinMeasure([passed({ kind: "text_visible", text: "Pack lunch 7Q" })], { typed: ["Pack lunch 7Q"], kept: false }) ?? "", /typed itself/);
    assert.equal(thinMeasure([passed({ kind: "text_visible", text: "Pack lunch 7Q" })], { typed: ["Pack lunch 7Q"], kept: true }), undefined, "a fresh load showed it kept");
    assert.equal(thinMeasure([passed({ kind: "text_visible", text: "Price:" }), passed({ kind: "text_visible", text: "£12.50" })], { typed: [], kept: false }), undefined, "a value was measured too");
    assert.equal(thinMeasure([passed({ kind: "url_contains", text: "/about" })], { typed: [], kept: false }), undefined, "an address is the 'reached' kind's");
  });
});

/** The rule before wave 1 (bc7cb74), kept here to prove the new one is never weaker but for prose on a docs page. */
const OLD_BROKEN = /\{\{\s*[\w.$-]+\s*\}\}|\$\{\s*[\w.]+\s*\}|\bundefined\b|\bNaN\b|\[object Object\]|\bInvalid Date\b/;
const OLD_COMMON = new Set(["page", "shows", "show", "says", "check", "confirm", "that", "this", "with", "from", "text", "line", "real", "value", "after", "before", "there", "have", "read", "reads", "only", "button", "heading", "paragraph"]);
function oldRule(outline: string, words: string): boolean {
  const w = (s: string) => new Set((s.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((x) => !OLD_COMMON.has(x)));
  if (!CHECKS_VALUE.test(words) || !asksShownValue(words)) return false;
  const about = w(words);
  return outline.split("\n").some((l) => {
    const m = OLD_BROKEN.exec(l.replace(/^\s*-?\s*(\[[a-z]*\d+\]\s*)?(textbox|searchbox|combobox|spinbutton)\b.*$/i, ""));
    return Boolean(m) && [...w(`${l.replace(m![0], " ")} ${m![0]}`)].some((x) => about.has(x));
  });
}

describe("the 'value the site never filled in' rule: never weaker than before, except prose on a docs page", () => {
  const page = (...lines: string[]) => `  main\n    heading "Your account" [level=1]\n${lines.map((l) => `    ${l}`).join("\n")}`;
  const STEP = "Check the account page shows the member's real name, plan, total and renewal date";
  it("NaN, Invalid Date, [object Object] and templates FAIL anywhere in the main content, tied or not", () => {
    for (const line of ["paragraph: £NaN", "paragraph: Renews Invalid Date", "paragraph: Owner [object Object]", "paragraph: Hello {{firstName}}", "paragraph: Due ${dueDate}", "paragraph: Points this year: NaN"]) {
      assert.equal(brokenValueFinding(page(line), STEP, [], { targets: ["Your account"] })?.fails, true, line);
      assert.equal(brokenValueFinding(page(line), STEP, [], { targets: [] })?.fails, true, `${line} (no element matched)`);
    }
  });
  it("a bare undefined or null where a value goes FAILs: a label's colon, a currency sign, a greeting, a cell or dd, alone, by/for/on", () => {
    for (const line of ["paragraph: Plan: undefined", "paragraph: Balance £undefined", "paragraph: Hi undefined, welcome back", "paragraph: Welcome back, null", "definition: undefined", 'cell "null"', "paragraph: undefined", "paragraph: Renews on undefined", "paragraph: Reserved for null", "paragraph: undefined's dashboard"]) {
      assert.equal(brokenValueFinding(page(line), STEP, [], { targets: ["Your account"] })?.fails, true, line);
    }
  });
  it("TRAP prose on a docs or code page is a note at most, never a FAIL", () => {
    const docs = `  main\n    heading "Array.prototype.map()" [level=1]\n    code: map(callbackFn)\n    heading "Mapped array contains undefined" [level=3]\n    paragraph: When undefined or nothing is returned, the resulting array contains undefined.\n    paragraph: The value is set to undefined when the key is missing.\n    paragraph: Comparing null with an object returns false.`;
    const words = "Check the array page shows the map syntax and what the mapped array contains";
    assert.equal(brokenValueLine(docs, words, [], { targets: ["map(callbackFn)"], goal: "check the array map docs show the syntax" }), undefined);
    assert.equal(brokenValueLine(docs, words, [], { targets: [] }), undefined, "no element matched");
    // Off a docs page, prose about values in code is still prose: "The function returns undefined".
    assert.equal(brokenValueLine(page("paragraph: If the account has no plan, the function returns undefined to the caller."), STEP), undefined);
    // A code sample is never a bug, even a template in it.
    assert.equal(brokenValueLine(`  main\n    heading "Templates" [level=1]\n    code: <p>Hello {{ name }}</p>`, "Check the templates page shows the sample name"), undefined);
  });
  it("never: the page's footer or menus (a note), a value the test typed, a value the check expects, a field's value", () => {
    assert.deepEqual(brokenValueFinding(page("paragraph: Plan: Gold", "contentinfo", "  paragraph: Last updated: undefined"), STEP, [], { targets: ["Your account"] }), { line: "Last updated: undefined", fails: false });
    assert.equal(brokenValueLine(page("paragraph: Nickname: undefined"), STEP, ["undefined"]), undefined);
    assert.equal(brokenValueLine(page("paragraph: Score: NaN"), "Check the page shows NaN for an empty score", [], { targets: ["NaN"] }), undefined);
    assert.equal(brokenValueLine(page('textbox "Name": undefined'), STEP), undefined);
  });
  it("old FAILs are new FAILs, on every line shape the old rule failed, but for docs prose", () => {
    const shapes = [
      page("paragraph: Total: NaN"), page("paragraph: Your total is NaN today"), page("paragraph: Plan renews undefined"), page("paragraph: Member name undefined in our records"),
      page("paragraph: Thanks, [object Object]!"), page("heading \"Hi undefined\" [level=2]"), page("paragraph: Your plan undefined"), page("link \"Renewal date undefined\""),
      `  main\n    heading "Kettles" [level=1]\n${Array.from({ length: 20 }, (_, i) => `      paragraph: Spec ${i}: item ${i}`).join("\n")}\n      paragraph: Total: NaN`,
    ];
    assert.ok(shapes.filter((o) => oldRule(o, STEP)).length >= 7, "the old rule failed most shapes");
    for (const o of shapes) if (oldRule(o, STEP)) assert.equal(brokenValueFinding(o, STEP, [], { targets: ["Your account"] })?.fails, true, o.split("\n").at(-1) ?? o);
  });
  it("the check's scope is its whole block: a long card or a section the outline doesn't draw, never past it", () => {
    const card = `  main\n    heading "Kettles" [level=1]\n        heading "Blue kettle" [level=2]\n${Array.from({ length: 18 }, (_, i) => `        paragraph: Spec ${i}`).join("\n")}\n        paragraph: Status null\n    paragraph: Status unknown`;
    const lines = card.split("\n").filter((l) => l.trim());
    const scope = checkScope(card, ["Blue kettle"])!;
    assert.ok(scope.has(lines.findIndex((l) => l.includes("Status null"))), "the card's last line");
    assert.ok(!scope.has(lines.findIndex((l) => l.includes("Status unknown"))), "a line after the card");
    const article = `  main\n    article\n      heading "Order 7" [level=2]\n${Array.from({ length: 18 }, (_, i) => `      paragraph: Line ${i}`).join("\n")}\n      paragraph: Courier null\n    paragraph: Courier null`;
    const al = article.split("\n").filter((l) => l.trim());
    const s2 = checkScope(article, ["Order 7"])!;
    assert.ok(s2.has(al.findIndex((l) => l.includes("Courier null"))), "the article's line");
    assert.ok(!s2.has(al.length - 1), "past the article");
  });
});

describe("reach-only passes count the END page", () => {
  const f = { start: "http://a.test/", end: "http://a.test/plans", text: 200 };
  it("back at the start, a server error, an error line, a loading line: never reached", () => {
    assert.match(reachProblem({ ...f, end: "http://a.test/" }) ?? "", /ended on the page it began on/);
    assert.match(reachProblem({ ...f, status: 503 }) ?? "", /503/);
    assert.match(reachProblem({ ...f, mainLines: ["Something went wrong. Please try again later."] }) ?? "", /Something went wrong/);
    assert.match(reachProblem({ ...f, mainLines: ["Internal Server Error"] }) ?? "", /Internal Server Error/);
    assert.match(reachProblem({ ...f, mainLines: ["Loading…"] }) ?? "", /still shows only "Loading…"/);
    assert.equal(reachProblem({ ...f, mainLines: ["Plans", "Basic and Pro, billed monthly."] }), undefined);
    // A real page that mentions trouble among much else is not an error page.
    assert.equal(reachProblem({ ...f, mainLines: ["Help", "If something went wrong with your order, write to us and we will sort it out.", ...Array.from({ length: 12 }, (_, i) => `Question ${i}: how do refunds and returns work for orders placed in our shop?`)] }), undefined);
  });
  it("a goal that asks to check something on the page is never proved by reaching it; one that only goes somewhere can be", () => {
    for (const g of ["Open the profile page and check it greets the member by name", "Open pricing and confirm the Pro plan costs £20", "Go to the blog and make sure the latest post is from this week", "open the about page and see that it names the founder"]) assert.equal(goalAsksToCheck(g), true, g);
    for (const g of ["Open the Docs page", "Open picture 1", "Show only open issues", "Switch to Deutsch", "Open the docs and check the URL ends in /docs", "go to the blog"]) assert.equal(goalAsksToCheck(g), false, g);
  });
  it("a sibling's page is a contradiction; a page that names nothing of the press is not", () => {
    assert.equal(reachContradicts({ title: "Dune details — Fixture Books", heading: "Dune details — Fixture Books", pressed: ["Dune by Frank Herbert"], goal: "search for Dune and open its page" }), undefined, "a longer name, not a sibling's");
    const g = { title: "Red mug - Mugs", heading: "Red mug", pressed: ["Blue mug"], goal: "open the blue mug page" };
    assert.deepEqual(reachContradicts(g), { shown: "Red mug", asked: "Blue mug" });
    assert.equal(reachContradicts({ ...g, title: "Blue mug - Mugs", heading: "Blue mug" }), undefined);
    assert.equal(reachContradicts({ title: "Willkommen", heading: "Willkommen bei Acme", pressed: ["Switch to Deutsch"], goal: "switch to Deutsch" }), undefined, "absence, not contradiction");
    assert.equal(reachContradicts({ title: "Deutsch lernen", heading: "Deutsch lernen", pressed: ["Switch to Deutsch"], goal: "switch to Deutsch" }), undefined, "one distinctive word");
    assert.equal(reachContradicts({ title: "Pricing - Acme", heading: "Pricing", pressed: ["Read more about pricing"], goal: "open pricing" }), undefined);
    assert.equal(reachContradicts({ title: "Pro plan - Acme", heading: "Pro plan", pressed: ["Basic plan"], goal: "open the basic plan" })?.shown, "Pro plan");
    assert.equal(reachContradicts({ title: "Acme", heading: "Red mug", pressed: [], goal: 'open the "Blue mug" page' })?.asked, "Blue mug", "a name quoted in the goal");
    assert.equal(reachNamed(g), true, "a shared word still names it: only the contradiction says otherwise");
  });
});
