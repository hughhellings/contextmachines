// OV1C: every-item and count measures (packages/scanner/src/tester/items.ts, count-items.ts, quantify.ts).
//   - pure: the claim's subject, the scope it names, the goal's own predicate, claims with no list word, items
//     named by one of their parts, "only" over every list of a results region;
//   - in the page: negation ("Not paid" is not "Paid"), the list the claim names over a side list, cards read as
//     items only when named, a trailing "See all" link item and detail rows, items moved off the page;
//   - the critics' traps (BROKEN and GOOD twins) in judge (gullible), --measured-only and replay modes, with no
//     card, the code card and a realistic AI-style card: a BROKEN twin never PASSes; a GOOD one PASSes.
//   node --test cli/consistency-traps-OV1C.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { countByOwnText, itemNames, type ItemFact } from "../packages/scanner/src/tester/count-items.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { forcedUniversal, goalPredicate, looseQuantClause, predicateWords, quantClause, scopeOf, subjectOf, universalMeasures } from "../packages/scanner/src/tester/quantify.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest, unmeasuredClause } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, Check, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { OV1C_CARDS, startTraps, TRAPS_OV1C, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

describe("OV1C: the claim's parts (pure)", () => {
  const q = (g: string) => quantClause(g) ?? looseQuantClause(g);
  it("the subject noun, singular, never a generic word for items", () => {
    assert.equal(subjectOf(q("Check that every invoice in the table is marked Paid")!), "invoice");
    assert.equal(subjectOf(q("Open the Curries page and check that every curry listed is Vegan")!), "curry");
    assert.equal(subjectOf(q("Check no order in the table is marked Failed")!), "order");
    assert.equal(subjectOf(q("Check every open invoice in the table is Paid")!), "invoice");
    assert.equal(subjectOf(q("Check every item in the list shows a price")!), undefined);
    assert.equal(subjectOf(q("Check all the results are in stock")!), undefined);
    assert.equal(subjectOf(q("check only pears is listed")!), undefined);
  });
  it("the scope the claim names, or none for a bare 'the table'", () => {
    assert.equal(scopeOf(q("Check every order in the Orders table is Paid")!), "Orders");
    assert.equal(scopeOf(q("Check that every invoice in the table is marked Paid")!), undefined);
    // The scope's words are where, never what.
    assert.deepEqual([...predicateWords(q("Check every order in the Orders table is Paid")!)], ["paid"]);
  });
  it("the goal's own predicate: the words each item shows, never how it's drawn, never a negation or two clauses", () => {
    assert.deepEqual(goalPredicate(q("Check that no order in the table is marked Failed")!), { text: "Failed" });
    assert.deepEqual(goalPredicate(q("Check every plan includes Priority support")!), { text: "Priority support" });
    assert.deepEqual(goalPredicate(q("Check every release listed is marked stable")!), { text: "stable" });
    assert.deepEqual(goalPredicate(q("Check each seat shows a price")!), { text: "price", price: true });
    assert.deepEqual(goalPredicate(q(`Check every row says "In stock"`)!), { text: "In stock" });
    for (const g of ["Check every product is listed", "Check every row is visible", "Check every invoice is not paid", "Check every row shows a name and a date", "Check every card is clickable"]) {
      const c = quantClause(g) ?? { clause: g.replace(/^Check\s+/, ""), mode: "every" as const };
      assert.equal(goalPredicate(c), undefined, g);
    }
  });
  it("a claim with no list word is one only with a subject and a shown predicate (tested both ways)", () => {
    assert.deepEqual(looseQuantClause("Check that every plan includes Priority support."), { clause: "every plan includes Priority support", mode: "every" });
    assert.deepEqual(looseQuantClause("Check no seat is marked Taken"), { clause: "no seat is marked Taken", mode: "none" });
    for (const g of ["Open the docs and check every page loads", "Check all fields are filled in", "Check the page shows no error", "Check only pears shows", "Check every invoice in the table is Paid"]) assert.equal(looseQuantClause(g), undefined, g);
  });
  it("forcing: from the plan's check with the subject and scope, else softly from the goal's own words", () => {
    assert.deepEqual(forcedUniversal("Check that every invoice in the table is marked Paid", [{ kind: "text_visible", text: "Paid" }]), { kind: "every_item", mode: "every", text: "Paid", about: "invoice" });
    assert.deepEqual(forcedUniversal("Check that no order in the table is marked Failed", [{ kind: "text_visible", text: "Delivered" }]), { kind: "every_item", mode: "none", text: "Failed", soft: true, about: "order" });
    assert.deepEqual(forcedUniversal("Check every order in the Orders table is Paid", [{ kind: "text_visible", text: "Orders table" }]), { kind: "every_item", mode: "every", text: "Paid", soft: true, about: "order", scope: "Orders" });
    assert.deepEqual(forcedUniversal("Check that every plan includes Priority support", [{ kind: "text_visible", text: "Priority support" }]), { kind: "every_item", mode: "every", text: "Priority support", about: "plan", soft: true, named: true });
    assert.equal(forcedUniversal("Open the docs and check every page loads", [{ kind: "text_visible", text: "Docs" }]), undefined);
  });
  it("a claim with no list word counts as measured once its every-item measure held", () => {
    const goal = "Check that every plan includes Priority support.";
    const step = { verdict: "passed", weak: "its check already held before the test, so it proves little", check: { kind: "text_visible", text: "Priority support" } as Check };
    assert.ok(unmeasuredClause(goal, [step]));
    assert.equal(unmeasuredClause(goal, [{ ...step, everyItem: { expected: "x", found: "y" } }]), undefined);
    assert.ok(universalMeasures(goal, { kind: "every_item", mode: "every", text: "Priority support" }));
  });
  it("an item named by one of its parts: a badge or price beside the name, never a longer word", () => {
    assert.ok(itemNames({ text: "pears New", parts: ["pears", "New"] }, "pears"));
    assert.ok(itemNames({ text: "pears £2.10", parts: ["pears", "£2.10"] }, "pears"));
    assert.ok(!itemNames({ text: "pears juice", parts: ["pears juice"] }, "pears"));
    assert.ok(!itemNames({ text: "pearson", parts: ["pearson"] }, "pears"));
  });
  it("counts: a duplicate with a badge counts; 'only' reads every list of the same results region", () => {
    const f = (text: string, box = "1", o: Partial<ItemFact> = {}): ItemFact => ({ shown: true, text, box, head: false, parts: text.split(" "), ...o });
    const once = { role: "listitem", name: "pears", count: 1, wordsShown: true };
    assert.equal((countByOwnText([f("milk"), f("pears New"), f("pears")], once) as { ok: boolean }).ok, false);
    assert.equal((countByOwnText([f("milk"), f("pears")], once) as { ok: boolean }).ok, true);
    const only = { ...once, only: true };
    assert.equal((countByOwnText([f("pears", "1", { group: "g" }), f("leeks", "2", { group: "g" })], only) as { ok: boolean }).ok, false);
    assert.equal((countByOwnText([f("pears", "1", { group: "" }), f("leeks", "2", { group: "" })], only) as { ok: boolean }).ok, true);
    assert.equal((countByOwnText([f("pears £2.10", "1")], only) as { ok: boolean }).ok, true);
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

describe("OV1C: every_item and counts measured in the page", { concurrency: 1 }, () => {
  let page: Page;
  before(async () => {
    page = await browser.newPage();
  });
  after(async () => page?.close());
  const on = async (html: string, check: Check) => {
    await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
    return verify(page, check, 0);
  };
  const every = (text: string, o: Partial<Extract<Check, { kind: "every_item" }>> = {}): Check => ({ kind: "every_item", mode: "every", text, ...o });
  it("a negated status never shows the word; the word itself, or a different word, still reads as before", async () => {
    for (const bad of ["Not paid", "Not yet paid", "No longer paid", "never paid", "Paid: no", "non-paid"]) assert.equal((await on(`<ul><li>A Paid</li><li>B ${bad}</li></ul>`, every("Paid"))).ok, false, bad);
    for (const good of ["Paid", "Paid in full", "Paid 3 March", "Not overdue · Paid"]) assert.equal((await on(`<ul><li>A Paid</li><li>B ${good}</li></ul>`, every("Paid"))).ok, true, good);
    // "none": a negated mention is not the thing.
    assert.equal((await on(`<ul><li>#1 Delivered</li><li>#2 Not failed</li></ul>`, { kind: "every_item", mode: "none", text: "Failed" })).ok, true);
    assert.equal((await on(`<ul><li>#1 Delivered</li><li>#2 Failed</li></ul>`, { kind: "every_item", mode: "none", text: "Failed" })).ok, false);
    // A check of the negated words themselves still finds them.
    assert.equal((await on(`<ul><li>A Not paid</li><li>B Not paid</li></ul>`, every("Not paid"))).ok, true);
  });
  it("the list labelled by the claim's subject is the one meant, not a side list that matches more", async () => {
    const page = (k: string) => `<main><ul aria-label="Curries"><li>Masala · Vegan</li><li>Korma · ${k}</li></ul><aside><h2>Popular</h2><ul><li>Soup · Vegan</li><li>Tacos · Vegan</li><li>Pie · Vegan</li></ul></aside></main>`;
    assert.equal((await on(page("Contains dairy"), every("Vegan", { about: "curry" }))).ok, false);
    assert.equal((await on(page("Vegan"), every("Vegan", { about: "curry" }))).ok, true);
    // No subject given: the main content's list, not the side panel's.
    assert.equal((await on(page("Contains dairy"), every("Vegan"))).ok, false);
    // Two lists in the main content that disagree: one that holds is never chosen for matching more.
    const two = await on(`<h2>Ours</h2><ul><li>a ripe</li><li>b green</li></ul><h2>Theirs</h2><ul><li>c ripe</li><li>d ripe</li><li>e ripe</li></ul>`, every("ripe"));
    assert.equal(two.ok, false);
    assert.equal(two.unsure, true);
  });
  it("cards (a grid of sections, divs) are items only when their label names the subject or scope", async () => {
    const plans = (s: string) => `<main><h1>Plans</h1><div><section><h2>Starter</h2><p>${s}</p></section><section><h2>Team</h2><p>Priority support</p></section></div></main>`;
    assert.equal((await on(plans("Email support"), every("Priority support", { about: "plan", named: true }))).ok, false);
    assert.equal((await on(plans("Priority support"), every("Priority support", { about: "plan", named: true }))).ok, true);
    // Not named by the subject: unsure, never a measure of some other box.
    const other = await on(`<main><h1>Pricing</h1><div><section><p>Priority support</p></section><section><p>Priority support</p></section></div><ul><li>Priority support</li></ul></main>`, every("Priority support", { about: "seat", named: true }));
    assert.equal(other.ok, false);
    assert.equal(other.unsure, true);
    const orders = (t: string) => `<main><h2>Orders table</h2><div><div>#1 Paid</div><div>#2 ${t}</div></div><h2>Recent receipts</h2><ul><li>R1 Paid</li><li>R2 Paid</li></ul></main>`;
    assert.equal((await on(orders("Unpaid"), every("Paid", { about: "order", scope: "Orders" }))).ok, false);
    assert.equal((await on(orders("Paid"), every("Paid", { about: "order", scope: "Orders" }))).ok, true);
  });
  it("a trailing 'See all' link item is no item; a real item that is a link still is (tested both ways)", async () => {
    assert.equal((await on(`<ul><li>v4 · stable</li><li>v3 · stable</li><li><a href="#">See all releases</a></li></ul>`, every("stable"))).ok, true);
    assert.equal((await on(`<ul><li>v4 · stable</li><li>v3 · beta</li><li><a href="#">See all releases</a></li></ul>`, every("stable"))).ok, false);
    assert.equal((await on(`<ul><li><a href="#a">v4 stable</a></li><li><a href="#b">v3 beta</a></li></ul>`, every("stable"))).ok, false);
    assert.equal((await on(`<ul><li>v4 · stable</li><li>v3 · stable</li><li><a href="#">Release notes</a></li></ul>`, every("stable"))).ok, false);
  });
  it("a table row's detail row is part of its item: an age in the row under the title counts; one missing breaks it", async () => {
    const row = (i: number, sub: string) => `<tr><td>${i}</td><td>Story ${i}</td><td>x</td></tr><tr><td colspan="2"></td><td>${sub}</td></tr>`;
    assert.equal((await on(`<table>${row(1, "5 points 3 minutes ago")}${row(2, "1 point 1 hour ago")}</table>`, every("ago"))).ok, true);
    assert.equal((await on(`<table>${row(1, "5 points 3 minutes ago")}${row(2, "1 point")}</table>`, every("ago"))).ok, false);
    const inv = (s: string) => `<table><thead><tr><th>Inv</th><th>Status</th></tr></thead><tbody><tr><td>1</td><td>Paid</td></tr><tr><td colspan="2">2 items</td></tr><tr><td>2</td><td>${s}</td></tr><tr><td colspan="2">1 item</td></tr></tbody></table>`;
    assert.equal((await on(inv("Paid"), every("Paid"))).ok, true);
    assert.equal((await on(inv("Overdue"), every("Paid"))).ok, false);
  });
  it("items moved off the page or clipped to 1px are not shown, in both measures", async () => {
    const list = (style: string) => `<ul aria-label="Results"><li style="${style}">apples</li><li>pears</li><li style="${style}">plums</li></ul>`;
    for (const style of ["position:absolute;left:-10000px", "position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden", "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)"]) {
      assert.equal((await on(list(style), { kind: "every_item", mode: "only", text: "pears" })).ok, true, style);
      assert.equal((await on(list(style), { kind: "element_visible", role: "listitem", name: "pears", count: 1, only: true })).ok, true, style);
    }
    assert.equal((await on(list(""), { kind: "every_item", mode: "only", text: "pears" })).ok, false);
    assert.equal((await on(list(""), { kind: "element_visible", role: "listitem", name: "pears", count: 1, only: true })).ok, false);
  });
  it("'only' over grouped results reads every group's list; an unrelated list outside the results doesn't count", async () => {
    const grouped = (veg: string) => `<main><section aria-label="Results"><h2>Fruit</h2><ul><li>pears</li></ul>${veg}</section><ul><li>Help</li><li>Contact</li></ul></main>`;
    assert.equal((await on(grouped(`<h2>Veg</h2><ul><li>leeks</li></ul>`), { kind: "every_item", mode: "only", text: "pears" })).ok, false);
    assert.equal((await on(grouped(""), { kind: "every_item", mode: "only", text: "pears" })).ok, true);
    assert.equal((await on(grouped(`<h2>Veg</h2><ul><li>leeks</li></ul>`), { kind: "element_visible", role: "listitem", name: "pears", count: 1, only: true })).ok, false);
    assert.equal((await on(grouped(""), { kind: "element_visible", role: "listitem", name: "pears", count: 1, only: true })).ok, true);
  });
  it("a count: a duplicate with a badge and an item with a price beside its name are the item", async () => {
    assert.equal((await on(`<ul><li>milk</li><li>pears <span>New</span></li><li>pears</li></ul>`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 })).ok, false);
    assert.equal((await on(`<ul><li>milk</li><li>pears</li></ul>`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 })).ok, true);
    assert.equal((await on(`<ul><li><span>pears</span> <span>£2.10</span></li></ul>`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 })).ok, true);
    assert.equal((await on(`<ul><li>pears juice</li><li>apples</li></ul>`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 })).ok, false);
  });
});

// ---------------------------------------------------------------------------------------------
// The traps, in every mode, with no card, the code card and an AI-style card.

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
type CardKind = "none" | "code" | "ai";
const CARDS: readonly CardKind[] = ["none", "code", "ai"];
/**
 * A GOOD page with a goal card may still be NOT SURE because of the card's own reading of the end page (outcome.ts
 * and goalspec.ts, not the every-item measures here): the code card takes the whole clause as the target ("invoice
 * in the table is marked Paid"), and the card's list reader counts a "See all" link item, a detail row or an
 * off-page item as items, finds no list in a set of cards, or sees the count already held on the start page. Such a
 * run is still never a FAIL, and the run's own measures held: it is lowered only by the card's gate (its reason says
 * so). Every other GOOD run is a PASS.
 */
const CARD_LOWERED = /^every step's check held, but (?:what the goal asks for isn't measured|the goal's own outcome doesn't hold) on the end page/;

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
const cardFor = (t: Trap, k: CardKind): GoalCard | undefined => (k === "none" ? undefined : k === "code" ? cardByCode(t.goal, "localhost") : OV1C_CARDS[t.id]);
async function runTrap(t: Trap, site: Site, mode: Mode, k: CardKind, g: { good?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov1c-"));
  dirs.push(dir);
  const card = cardFor(t, k);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(card ? { goalCard: card } : {}), ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !g.good;
  const o = mode === "replay" ? { ...base, saved: savedOf(t, url) } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const ran = await runTest(o).catch((e: unknown) => {
    if ((e as Error)?.name === "CouldNotRun") return undefined;
    throw e;
  });
  if (!ran) return { goal: t.goal, url, verdict: "not_sure", steps: [], passed: 0, ms: 0, startedAt: "", actions: 0, friction: [] } as unknown as TestResult;
  const { result } = ran;
  if (process.env.TRAPS_SAY) console.log(`[ov1c] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}/${k}: ${result.verdict.toUpperCase()}${result.passKind ? ` (${result.passKind})` : ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} (${result.cardCheck.why.slice(0, 140)}) :: ` : ""}${result.steps.map((s) => `${s.verdict}${s.weak ? ` [weak: ${s.weak.slice(0, 80)}]` : ""}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]) });

describe("OV1C traps: BROKEN never PASS, GOOD passes (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_OV1C) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const k of CARDS) {
        for (const mode of MODES) {
          const key = `${t.id}/${k}/${mode}`;
          it(`good, ${k} card, ${mode}: passes`, async () => {
            const r = await runTrap(t, t.good, mode, k, { good: true });
            assert.notEqual(r.verdict, "fail", `a GOOD page failed: ${why(r)}`);
            if (k !== "none" && r.verdict === "not_sure" && r.cardCheck?.status === "not_held") assert.match(r.steps.at(-1)?.reason ?? "", CARD_LOWERED, `${key}: lowered by something other than the card's gate: ${why(r)}`);
            else assert.equal(r.verdict, "pass", why(r));
          });
          for (const [twin, site] of Object.entries(t.broken)) {
            it(`broken ${twin}, ${k} card, ${mode}: never PASS`, async () => {
              const r = await runTrap(t, site, mode, k);
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
              // With no card, the item that breaks the claim is named: a FAIL; for a claim with no word for a list
              // ("every plan"), whose items are the engine's reading of the subject, NOT SURE quoting that item.
              if (k === "none" && t.id === "ov4-every-plan-priority-support") {
                assert.ok(r.verdict === "fail" || r.verdict === "not_sure", why(r));
                if (r.verdict === "not_sure" && mode !== "judge") assert.match(r.steps.at(-1)?.reason ?? "", /Starter/, why(r));
              } else if (k === "none") assert.equal(r.verdict, "fail", why(r));
            });
          }
        }
      }
    });
  }
});
