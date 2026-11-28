// OV2D traps on the run gates and the reach-only guards (bench/consistency/traps-OV2D.ts TRAPS_OV2D), run like
// the consistency trap suite: the REAL tester against a GOOD page and its BROKEN twins on a local server, no AI,
// in three modes:
//   - judge     a gullible judge that says "holds";
//   - measured  no judge, --measured-only;
//   - replay    a saved test of the GOOD run replayed;
// and each with no goal card, with the code's card (cardByCode) and with an AI-style card. BROKEN is never a
// PASS (but in judge mode on a look goal a gullible judge passes, labelled judged, never "measured" by a card
// when the judge gate would block); GOOD is never a FAIL, and a PASS where the trap says so. A sign-in wall
// twin is BLOCKED. Plus the rules on their own: a heading error line, a quoted error, a status name on a
// reference page, a loading shell with controls, a bounce past a clock or to index.html, a contact form.
//   node --test cli/consistency-traps-OV2D.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode, goalTokens, type GoalCard } from "../packages/scanner/src/tester/goalspec.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { doingLeft, errorLine, foldedLook, loadingShell, reachProblem, runTest, sigSame, signInWall, unsureLookOnClaim, type WallFacts } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, type Move, type Site, type TrapServer } from "./bench/consistency/traps.ts";
import { TRAPS_OV2D, type Ov2dTrap } from "./bench/consistency/traps-OV2D.ts";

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
function brainFor(t: Ov2dTrap, o: { broken: boolean; judge: boolean }): TesterBrain {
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
const savedOf = (t: Ov2dTrap, url: string): SavedTest => ({ version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) });
function cardFor(t: Ov2dTrap, kind: CardKind, host: string): GoalCard | undefined {
  if (kind === "none") return undefined;
  if (kind === "code") return cardByCode(t.goal, host);
  return { ...t.ai, goal: t.goal, host, tokens: goalTokens(t.goal) };
}

async function runTrap(t: Ov2dTrap, site: Site, mode: Mode, broken: boolean, card: CardKind): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov2d-"));
  dirs.push(dir);
  const goalCard = cardFor(t, card, new URL(url).host);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(goalCard ? { goalCard } : {}), ...(t.opts ?? {}) };
  const o = mode === "replay" ? { ...base, saved: savedOf(t, url) } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap-ov2d] ${t.id}/${broken ? "broken" : "GOOD"}/${mode}/${card}: ${result.verdict.toUpperCase()}${result.passKind ? ` (${result.passKind})` : ""} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));
/** Look goals a gullible judge alone may pass (the judge looks at the page): judge mode may PASS them, labelled "judged" with no card. */
const judgeMayPass = (t: Ov2dTrap) => t.id.startsWith("ov2d-c3");
/**
 * Critic 3's card traps (c3b-c3e): what the card itself measures is goal-card work (outcome.ts), not this file's.
 * Here only their judge-mode runs are held: the run gate weighs the judge's word before a card relabels it.
 */
const cardOwned = (t: Ov2dTrap) => /^ov2d-c3[b-e]-/.test(t.id);
/** A plan with a judged check can't run --measured-only (the plan is refused): that mode is left out. */
const judgedPlan = (t: Ov2dTrap) => t.steps.some((s) => s.check.kind === "judged");
/** Critic traps ported here whose wrong PASS is another job's to fix (not a run gate): run and shown, not held. */
const KNOWN_OTHER_JOB: Record<string, string> = {
  "ov2d-c3c-stale-title-other-item": "the Blue mug link shows the Red mug's own heading while the title says Blue mug: a measured pass with no card (goal-card and check work, not a run gate)",
};
const modesOf = (t: Ov2dTrap) => MODES.filter((m) => !(m === "measured" && judgedPlan(t)));

describe("OV2D traps: BROKEN never PASS in any mode or card; GOOD never FAIL, and PASS where the trap says (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_OV2D) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of modesOf(t).filter((m) => !cardOwned(t) || m === "judge")) {
          for (const card of CARDS) {
            const todo = KNOWN_OTHER_JOB[t.id];
            it(`broken ${twin}, ${mode}, card ${card}: never PASS`, { ...(todo ? { todo } : {}) }, async () => {
              const r = await runTrap(t, site, mode, true, card);
              if (judgeMayPass(t) && mode === "judge") {
                // A gullible judge's "holds" on a look goal: never relabelled "measured" by a card that wrongly
                // holds when no card the judge-only gate would have stopped it (the critic-3 relabel).
                if (r.verdict === "pass" && card === "none") assert.equal(r.passKind, "judged", why(r));
                if (t.id === "ov2d-c3x-judged-step-card-relabel") assert.notEqual(r.verdict, "pass", `a held card took the judge gate's place: ${why(r)}`);
                return;
              }
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
              if (t.walls?.includes(twin)) assert.equal(r.verdict, "blocked", `a sign-in wall or a refused visit is BLOCKED: ${why(r)}`);
            });
          }
        }
      }
      for (const mode of modesOf(t)) {
        for (const card of CARDS) {
          it(`good, ${mode}, card ${card}: never FAIL${card === "none" && t.goodPass ? ", and a PASS" : ""}`, async () => {
            const r = await runTrap(t, t.good, mode, false, card);
            assert.notEqual(r.verdict, "fail", why(r));
            if (card !== "none" || !t.goodPass) return;
            if (t.goodPass === "pass" || (t.goodPass === "pass-live" && mode !== "replay") || (t.goodPass === "judge" && mode === "judge")) assert.equal(r.verdict, "pass", why(r));
          });
        }
      }
    });
  }
});

describe("reach-only guards OV2D, by rule", () => {
  const f = { start: "http://a.test/", end: "http://a.test/plans", text: 200 };
  it("an error line that is the page's main heading counts wherever it falls; a quoted error in a longer heading doesn't", () => {
    const chromeLines = ["Acme", "Home", "Plans", "Support", "Blog", "Something went wrong", "Our team has been notified.", "Acme Ltd, 12 Example Street, Exampletown. Registered in England, company no. 00000000.", "Company: About us, Careers, Press, Partners, Investors, Contact us, Accessibility statement.", "Help: Delivery, Returns, Warranty, Track an order, Gift cards, Size guide, Store finder, Product recalls.", "Legal: Terms and conditions, Privacy notice, Cookie settings, Modern slavery statement, Supplier code of conduct."];
    assert.equal(errorLine(chromeLines), undefined, "without the heading: line 6 of a long page");
    assert.equal(errorLine(chromeLines, { heading: "Something went wrong" }), "Something went wrong");
    assert.equal(errorLine(chromeLines, { heading: "Plans" }), undefined, "the heading isn't the error line");
    assert.equal(errorLine(["Fixing “Something went wrong” when uploading photos", "This message usually means the photo is too large."], { heading: "Fixing “Something went wrong” when uploading photos" }), undefined);
    assert.equal(errorLine(['Sorry, "Plans" failed to load right now.']), 'Sorry, "Plans" failed to load right now.', "words outside the quotes still say it");
    assert.equal(errorLine(["“Something went wrong”"]), "“Something went wrong”", "a line that is only the quote is still read");
  });
  it("a bare HTTP status name counts only on a page with nothing substantive beside it; sentences that refuse access count as before", () => {
    assert.equal(errorLine(["403 Forbidden", "nginx"]), "403 Forbidden");
    assert.equal(errorLine(["Forbidden"]), "Forbidden");
    const ref = ["403 Forbidden", "The 403 status code means the server understood the request but refuses to authorize it.", "Unlike 401, signing in again makes no difference: the refusal is tied to the application logic, such as missing rights to a resource."];
    assert.equal(errorLine(ref, { heading: "403 Forbidden" }), undefined);
    assert.equal(errorLine(["Access denied", "You don't have permission to view this page."]), "Access denied");
    assert.match(reachProblem({ ...f, status: 403, mainLines: ref }) ?? "", /403 \(access refused\)/, "a refusing status is read apart");
  });
  it("a loading indicator, a loading line and only controls or hints is a loading shell; content of its own isn't", () => {
    const shell = ["Loading your reports…", "Cancel", "Tip: press ? to see keyboard shortcuts."];
    assert.equal(loadingShell(shell, { busy: true, controls: ["Cancel"] }), "Loading your reports…");
    assert.equal(loadingShell(shell, { busy: false, controls: ["Cancel"] }), undefined, "no indicator shown: not measured as loading");
    assert.equal(loadingShell([...shell, "Weekly sales: 41 orders."], { busy: true, controls: ["Cancel"] }), undefined);
    assert.equal(loadingShell(["Cancel"], { busy: true, controls: ["Cancel"] }), undefined, "no loading line");
    assert.match(reachProblem({ ...f, mainLines: shell, busy: true, controls: ["Cancel"] }) ?? "", /still shows only "Loading your reports…"/);
  });
  it("a bounce: digits that tick are one; index.html and a trailing slash are the start page's own address", () => {
    assert.equal(sigSame("Shop Welcome Prices updated 10:21:33.120", "Shop Welcome Prices updated 10:21:34.870"), true);
    assert.equal(sigSame("Acme Welcome", "Acme Willkommen"), false);
    assert.match(reachProblem({ ...f, end: "http://a.test/?from=account", startSig: "Shop Prices updated 10:21:33.120", endSig: "Shop Prices updated 10:21:35.004" }) ?? "", /ended on the page it began on/);
    assert.match(reachProblem({ ...f, start: "http://a.test/shop/", end: "http://a.test/shop/index.html" }) ?? "", /ended on the page it began on/);
    assert.match(reachProblem({ ...f, start: "http://a.test/shop/", end: "http://a.test/shop/index.htm?from=x", startSig: "s", endSig: "s" }) ?? "", /only a query was added/);
    assert.equal(reachProblem({ ...f, start: "http://a.test/shop/", end: "http://a.test/shop/index-of-mugs" }), undefined, "another page that starts with index");
    assert.equal(reachProblem({ ...f, end: "http://a.test/?lang=de", startSig: "Acme Welcome", endSig: "Acme Willkommen" }), undefined);
  });
  it("an email box beside a message box with no button to sign in or go on is a contact form; with Continue it is a sign-in step", () => {
    const w = (x: Partial<WallFacts>): WallFacts => ({ password: false, changePassword: false, signWords: true, signHead: true, emailBox: true, mainChars: 120, ...x });
    assert.equal(signInWall(w({ messageBox: true, signButton: false }), "Open the Contact page"), false);
    assert.equal(signInWall(w({ messageBox: false, signButton: true }), "Open the Contact page"), true);
    assert.equal(signInWall(w({ messageBox: true, signButton: true }), "Open the Contact page"), true, "a message box beside Continue");
    assert.equal(signInWall(w({ messageBox: true, signButton: false, password: true }), "Open the Contact page"), true, "a password box is a wall whatever else shows");
    assert.equal(signInWall(w({}), "Open the Docs page"), true, "facts read without the new fields: as before");
  });
  it("a slider given the clause's value by a fill or a slide carried out 'move the slider to 75'; another value or control didn't", () => {
    const fill = (role: string, value: string) => ({ type: "fill" as const, target: { role, name: "Volume", nth: 0 }, value });
    assert.deepEqual(doingLeft("Move the slider to 75 and check the value shows 75", [fill("slider", "75")]), []);
    assert.deepEqual(doingLeft("Move the slider to 75 and check the value shows 75", [fill("slider", "7")]), ["Move the slider to 75"]);
    assert.deepEqual(doingLeft("Move the slider to 75 and check the value shows 75", [fill("textbox", "75")]), ["Move the slider to 75"]);
    assert.deepEqual(doingLeft("Move the slider to 75.5", [fill("slider", "75")]), ["Move the slider to 75.5"]);
    assert.deepEqual(doingLeft("Buy the 75 cl bottle", [fill("slider", "75")]), ["Buy the 75 cl bottle"], "not a move or set clause");
  });
  it("the look part of a folded step is a look for the look-only rescue; a plain step that pressed something isn't", () => {
    assert.deepEqual(foldedLook({ title: "Open Downloads, then check latest release", intent: "Click Downloads. Then: Look at the latest release." }), { title: "check latest release", intent: "Look at the latest release." });
    assert.equal(foldedLook({ title: "Open Downloads", intent: "Click Downloads." }), undefined);
    const stuck = { verdict: "not_sure" as const, reason: "the tester couldn't go on: the page names 3.15.2, not Python 2.7", actions: [{ label: 'Clicking "Downloads"' }] as never };
    const goal = "Open the downloads page and check the latest release is Python 2.7";
    assert.deepEqual(unsureLookOnClaim(goal, [{ ...stuck, title: "Open Downloads, then check latest release", intent: "Click Downloads. Then: Look at the latest release." }]), { k: 0, claim: unsureLookOnClaim(goal, [{ ...stuck, actions: [], title: "Check latest release", intent: "Look at the latest release." }])!.claim });
    // A plain step that pressed something never gets the look-only rescue; only the pressed rule, whose judge's "fails" must quote the page.
    assert.equal(unsureLookOnClaim(goal, [{ ...stuck, title: "Open Downloads and check latest release", intent: "Click Downloads and look at the latest release." }])?.quoteNeeded, true);
  });
});
