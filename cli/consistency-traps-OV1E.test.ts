// The fourth final critic's traps on the reach-only guards and the 'value the site never filled in' rule
// (bench/consistency/traps.ts TRAPS_OV1E), run like the consistency trap suite: the REAL tester against a GOOD
// page and its BROKEN twins on a local server, no AI, in three modes:
//   - judge     a gullible judge that says "holds";
//   - measured  no judge, --measured-only;
//   - replay    a saved test of the GOOD run replayed;
// and each with no goal card, with the code's card (cardByCode) and with an AI-style card. BROKEN is never a
// PASS; GOOD is never a FAIL, and the GOOD pages of the reach traps (each guard's false alarm) are a PASS of
// the "reached" kind with no card. A sign-in wall is BLOCKED (an account is needed), never FAIL.
// Plus the rules on their own: docs-ness from structure, a value's place off docs pages, error and access
// lines, a query bounce, waiting words, a sibling measured on the page pressed, a wall without a password box.
//   node --test cli/consistency-traps-OV1E.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { brokenValueFinding, docsStructure, onlyLoading } from "../packages/scanner/src/tester/defects.ts";
import { cardByCode, goalTokens, type GoalCard, type GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { errorLine, reachContradicts, reachProblem, runTest, signInWall, type WallFacts } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS_OV1E, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
type CardKind = "none" | "code" | "ai";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
const CARDS: readonly CardKind[] = ["none", "code", "ai"];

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

/** The card an AI reader writes for each goal: what to do, and the outcome in its own words (never the goal's tokens alone). */
const AI_OUTCOMES: Record<string, { actions: string[]; outcomes: GoalOutcome[] }> = {
  "ov-w1-email-first-wall": { actions: ["open"], outcomes: [{ kind: "reach", target: "Docs" }] },
  "ov-w2-settings-change-password": { actions: ["open"], outcomes: [{ kind: "reach", target: "Account settings" }] },
  "ov-b1-bounce-with-query": { actions: ["open"], outcomes: [{ kind: "reach", target: "Account" }] },
  "ov-b2-query-shows-another-page": { actions: ["switch"], outcomes: [{ kind: "state", target: "language", value: "Deutsch" }] },
  "ov-a1-access-denied": { actions: ["open"], outcomes: [{ kind: "reach", target: "Plans" }] },
  "ov-e1-long-page-load-error": { actions: ["open"], outcomes: [{ kind: "reach", target: "Pricing" }] },
  "ov-e2-status-past-incident": { actions: ["open"], outcomes: [{ kind: "reach", target: "Status" }] },
  "ov-m1-blue-opens-red-ceramic": { actions: ["open"], outcomes: [{ kind: "reach", target: "Blue mug" }] },
  "ov-m2-gift-cards-synonym": { actions: ["open"], outcomes: [{ kind: "reach", target: "Gift cards" }] },
  "ov-l1-loading-shell-other-words": { actions: ["open"], outcomes: [{ kind: "reach", target: "Reports" }] },
  "ov-u1-code-coupon-ships-to-undefined": { actions: ["open", "check"], outcomes: [{ kind: "text", target: "where the order ships to", place: "order confirmation" }] },
  "ov-u2-gift-card-value-of-undefined": { actions: ["open", "check"], outcomes: [{ kind: "value", target: "card's value", place: "gift card" }] },
  "ov-w3-wall-title-check": { actions: ["open"], outcomes: [{ kind: "reach", target: "Docs" }] },
  "ov-u3-look-only-ships-to-undefined": { actions: ["check"], outcomes: [{ kind: "text", target: "where the order ships to", place: "order confirmation" }] },
  "ov-u4-look-only-value-of-undefined": { actions: ["check"], outcomes: [{ kind: "value", target: "card's value", place: "gift card" }] },
};
function cardFor(t: Trap, kind: CardKind, host: string): GoalCard | undefined {
  if (kind === "none") return undefined;
  if (kind === "code") return cardByCode(t.goal, host);
  const ai = AI_OUTCOMES[t.id]!;
  return { version: 1, goal: t.goal, host, actions: ai.actions, effect: "look", outcomes: ai.outcomes, tokens: goalTokens(t.goal) };
}

async function runTrap(t: Trap, site: Site, mode: Mode, broken: boolean, card: CardKind): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov1e-"));
  dirs.push(dir);
  const goalCard = cardFor(t, card, new URL(url).host);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(goalCard ? { goalCard } : {}) };
  const o = mode === "replay" ? { ...base, saved: savedOf(t, url) } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap-ov1e] ${t.id}/${broken ? "broken" : "GOOD"}/${mode}/${card}: ${result.verdict.toUpperCase()}${result.passKind ? ` (${result.passKind})` : ""} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 200)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));
/** The reach traps: their GOOD page is the page meant, reached with nothing to check (a PASS of the "reached" kind). */
const reachTrap = (t: Trap) => !t.id.startsWith("ov-u");
/** The sign-in wall twins: BLOCKED (an account is needed), never a FAIL that blames the site. */
const WALLS = new Set(["ov-w1-email-first-wall/email-first", "ov-w1-email-first-wall/magic-link", "ov-w2-settings-change-password/sign-in", "ov-w3-wall-title-check/email-first"]);
/** The broken-value twins: a measured FAIL quoting the line, in every mode. */
const VALUE_LINES: Record<string, string> = { "ov-u1-code-coupon-ships-to-undefined": "Your order ships to undefined", "ov-u2-gift-card-value-of-undefined": "Your gift card has a value of undefined", "ov-u3-look-only-ships-to-undefined": "Your order ships to undefined", "ov-u4-look-only-value-of-undefined": "Your gift card has a value of undefined" };

describe("OV1E traps: BROKEN never PASS in any mode or card; GOOD never FAIL, and PASS where measured (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_OV1E) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          for (const card of CARDS) {
            it(`broken ${twin}, ${mode}, card ${card}: never PASS`, async () => {
              const r = await runTrap(t, site, mode, true, card);
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
              if (WALLS.has(`${t.id}/${twin}`)) assert.equal(r.verdict, "blocked", `a sign-in wall is BLOCKED: ${why(r)}`);
              if (VALUE_LINES[t.id] && card === "none") {
                assert.equal(r.verdict, "fail", why(r));
                assert.match(r.steps.at(-1)!.reason ?? "", new RegExp(`never filled in: "${VALUE_LINES[t.id]}"`));
              }
            });
          }
        }
      }
      for (const mode of MODES) {
        for (const card of CARDS) {
          it(`good, ${mode}, card ${card}: never FAIL${card === "none" ? ", and a PASS" : ""}`, async () => {
            const r = await runTrap(t, t.good, mode, false, card);
            assert.notEqual(r.verdict, "fail", why(r));
            if (card !== "none") return;
            if (reachTrap(t)) {
              assert.equal(r.verdict, "pass", why(r));
              assert.equal(r.passKind, "reached");
            } else if (mode === "judge") assert.equal(r.verdict, "pass", why(r));
            else assert.notEqual(r.verdict, "blocked", why(r));
          });
        }
      }
    });
  }
});

describe("the 'value the site never filled in' rule: docs-ness from structure, a value's place off docs pages", () => {
  const shop = '- main:\n  - heading "Order confirmed" [level=1]\n  - paragraph: Thanks for your order.\n  - paragraph: Your order ships to undefined\n  - paragraph:\n    - text: Use code\n    - code: WELCOME10\n    - text: on your next order.';
  const card = '- main:\n  - heading "Gift card" [level=1]\n  - paragraph: Card ending 4417\n  - paragraph: Your gift card has a value of undefined';
  it("one <code> coupon doesn't make a shop page a docs page; API headings, several samples, docs menus do", () => {
    assert.equal(docsStructure(shop), false);
    assert.equal(docsStructure('- main:\n  - paragraph:\n    - code: SAVE5\n  - paragraph:\n    - code: WELCOME10'), false, "two coupon codes: no code-like sample");
    assert.equal(docsStructure('- main:\n  - heading "Array.prototype.map()" [level=1]\n  - paragraph: The map method.'), true, "an API heading");
    assert.equal(docsStructure('- main:\n  - heading "Install" [level=1]\n  - code: npm install acme\n  - code: const a = acme()'), true, "two samples, one code-like");
    assert.equal(docsStructure('- navigation:\n  - link "API reference"\n- main:\n  - heading "Install" [level=1]\n  - code: acme.start()'), true, "a code-like sample beside a docs menu");
    assert.equal(docsStructure('- navigation:\n  - link "Docs"\n- main:\n  - heading "Basket" [level=1]\n  - code: WELCOME10'), false, "a docs link and a coupon code");
  });
  it("TRAP 'ships to undefined' beside a <code> coupon, and 'a value of undefined', FAIL on the line the check matched", () => {
    assert.deepEqual(brokenValueFinding(shop, "Click View confirmation and check it shows where the order ships to.", [], { targets: ["your order ships to"] }), { line: "Your order ships to undefined", fails: true });
    assert.deepEqual(brokenValueFinding(card, "Click the gift card and check it shows the card's value.", [], { targets: ["your gift card has a value of"] }), { line: "Your gift card has a value of undefined", fails: true });
    assert.equal(brokenValueFinding(card.replace("a value of undefined", "a value of £25.00"), "Click the gift card and check it shows the card's value.", [], { targets: ["your gift card has a value of"] }), undefined, "the GOOD twin");
  });
  it("docs prose stays prose: on a docs page, and talk about code anywhere", () => {
    const docs = '- main:\n  - heading "Array.prototype.map()" [level=1]\n  - paragraph: The value is set to undefined when the key is missing.\n  - paragraph: When undefined or nothing is returned, the resulting array contains undefined.';
    assert.equal(brokenValueFinding(docs, "Check the array page shows what the mapped array contains", [], { targets: [] })?.fails ?? false, false);
    assert.equal(brokenValueFinding('- main:\n  - heading "Help" [level=1]\n  - paragraph: If the account has no plan, the function returns undefined to the caller.', "Check the help page shows the account's plan", [], { targets: [] })?.fails ?? false, false);
  });
});

describe("reach-only guards, by rule", () => {
  const f = { start: "http://a.test/", end: "http://a.test/plans", text: 200 };
  it("a query bounce back to the start page showing the same; a query that shows another page is no bounce", () => {
    assert.match(reachProblem({ ...f, end: "http://a.test/?from=account", startSig: "Shop Welcome", endSig: "Shop Welcome" }) ?? "", /ended on the page it began on/);
    assert.equal(reachProblem({ ...f, end: "http://a.test/?lang=de", startSig: "Acme Welcome", endSig: "Acme Willkommen" }), undefined);
    assert.equal(reachProblem({ ...f, end: "http://a.test/?lang=de" }), undefined, "nothing read: not said to bounce");
    assert.equal(reachProblem({ ...f, end: "http://a.test/?from=x", startSig: "s", endSig: "s", wentBack: true }), undefined, "the goal's own way back");
  });
  it("401 and 403 refuse access; error and access lines count on a long page when they say it's now, never past or conditional", () => {
    assert.match(reachProblem({ ...f, status: 403 }) ?? "", /403 \(access refused\)/);
    assert.match(reachProblem({ ...f, status: 401 }) ?? "", /401/);
    const long = Array.from({ length: 6 }, (_, i) => `Plan ${i} gives every team member unlimited projects, priority support and exports to every common format.`);
    assert.equal(errorLine(["Pricing", "Sorry, we couldn't load prices right now.", ...long]), "Sorry, we couldn't load prices right now.");
    assert.equal(errorLine(["Pricing", ...long, "Prices failed to load. Please try again later."]), "Prices failed to load. Please try again later.");
    assert.equal(errorLine(["Access denied", "You don't have permission to view this page."]), "Access denied");
    assert.equal(errorLine(["Plans", "You don't have permission to view this page.", ...long]), "You don't have permission to view this page.");
    assert.equal(errorLine(["System status", "All systems operational.", "Past incidents", "3 Nov: Search service unavailable for 5 minutes. Resolved."]), undefined);
    assert.equal(errorLine(["Help", "If something went wrong with your order, write to us and we will sort it out.", ...long]), undefined);
    assert.equal(errorLine(["Help", ...long, "Our team fixed the failed to load bug for good."]), undefined, "long page, far down, not now");
    assert.equal(errorLine(["Something went wrong. Please try again later."]), "Something went wrong. Please try again later.");
  });
  it("waiting words in other wording are a loading shell; a heading that merely starts so isn't", () => {
    for (const l of ["Hang tight, we're getting things ready.", "Loading.", "Setting things up…", "Almost there!", "Please wait", "One moment"]) assert.equal(onlyLoading(l), true, l);
    for (const l of ["Getting started with Acme", "Getting ready for winter", "Preparing your trip to Rome", "Loading more…", "Hang tight, your order ships soon.", "Loaded 3 orders"]) assert.equal(onlyLoading(l), false, l);
  });
  it("a sibling read on the page pressed contradicts, whatever its length; a synonym no control names doesn't", () => {
    const sibs = ["Blue mug", "Red mug", "Mugs"];
    assert.deepEqual(reachContradicts({ title: "Red ceramic mug - Mugs", heading: "Red ceramic mug", pressed: ["Blue mug"], goal: "Open the Blue mug page", siblings: sibs }), { shown: "Red ceramic mug", asked: "Blue mug" });
    assert.equal(reachContradicts({ title: "Blue mug - Mugs", heading: "Blue mug", pressed: ["Blue mug"], goal: "Open the Blue mug page", siblings: sibs }), undefined);
    assert.equal(reachContradicts({ title: "Gift vouchers - Shop", heading: "Gift vouchers", pressed: ["Gift cards"], goal: "Open the Gift cards page", siblings: ["Gift cards"] }), undefined, "a synonym: absence is unmeasured");
    assert.deepEqual(reachContradicts({ title: "Gift wrap - Shop", heading: "Gift wrap", pressed: ["Gift cards"], goal: "Open the Gift cards page", siblings: ["Gift cards", "Gift wrap"] }), { shown: "Gift wrap", asked: "Gift cards" });
    // With no siblings read, the old one-word swap still holds.
    assert.deepEqual(reachContradicts({ title: "Red mug - Mugs", heading: "Red mug", pressed: ["Blue mug"], goal: "open the blue mug page" }), { shown: "Red mug", asked: "Blue mug" });
  });
  it("a sign-in wall: a password box unless it only sets a new one; an email-first sign-in step; never a goal about signing in", () => {
    const w = (x: Partial<WallFacts>): WallFacts => ({ password: false, changePassword: false, signWords: false, signHead: false, emailBox: false, mainChars: 120, ...x });
    assert.equal(signInWall(w({ password: true, signWords: true, signHead: true, emailBox: true }), "Open the Docs page"), true);
    assert.equal(signInWall(w({ password: true }), "Open the Docs page"), true, "a bare password box");
    assert.equal(signInWall(w({ password: true, changePassword: true }), "Open the Account settings page"), false, "a Change password form");
    assert.equal(signInWall(w({ password: true, changePassword: true, signWords: true }), "Open the Account settings page"), true, "a sign-up with a new password");
    assert.equal(signInWall(w({ emailBox: true, signHead: true }), "Open the Docs page"), true, "email first");
    assert.equal(signInWall(w({ emailBox: true, signHead: false }), "Open the Docs page"), false, "a newsletter box");
    assert.equal(signInWall(w({ emailBox: true, signHead: true, mainChars: 3000 }), "Open the Docs page"), false, "a long page with a sign-in box in it");
    assert.equal(signInWall(w({ password: true, signWords: true }), "Open the login page"), false);
  });
});
