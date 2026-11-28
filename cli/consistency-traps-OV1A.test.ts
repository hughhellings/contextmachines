// OV1A: the goal card's end-page gate lowers a verdict only on clear contrary evidence (packages/scanner/src/tester/outcome.ts).
//   - unit: the pure rules (whole-amount match, placeholder and zero-with-words values, the most specific label,
//     place by distinctive words, a look goal's start page, a count a step measured);
//   - page: what the in-page reader finds on small copies of real end pages (TodoMVC, an accordion);
//   - critic 3's card traps (bench/consistency/traps.ts TRAPS_OV1A_CRITIC), BROKEN and GOOD twins, run by the real
//     tester in judge (gullible), --measured-only and replay modes, with no card, the code's card (cardByCode)
//     and an AI-style card: a BROKEN twin never PASSes with a card; a GOOD twin PASSes;
//   - real end pages the gate used to veto (TRAPS_OV1A_REAL), with the cards a real AI wrote for them: GOOD PASSes.
//   env -u ANTHROPIC_API_KEY node --test cli/consistency-traps-OV1A.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode, goalTokens } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { actingActions, badValue, cardGate, doneActions, exactRe, hasValue, nameMatch, otherItem, outcomeState, predicateOf, readCardFacts, tabSplit, type GateInput, type PageFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS_OV1A_CRITIC, TRAPS_OV1A_REAL, type Move, type OvTrap, type Site, type TrapServer } from "./bench/consistency/traps.ts";

const card = (c: Partial<GoalCard>): GoalCard => ({ version: 1, goal: "g", host: "localhost", actions: [], effect: "look", outcomes: [], tokens: [], ...c });
const facts = (...o: PageFacts["outcomes"]): PageFacts => ({ outcomes: o });
const gate = (x: Partial<GateInput> & { card: GoalCard }) => cardGate({ end: undefined, start: undefined, beforeLast: undefined, actionsDone: 0, write: false, keptProof: false, downloaded: false, ...x });

describe("the gate's rules, by code", () => {
  it("a value matches as a whole amount: £20 is £20 or £20.00, never £200 nor £20.50", () => {
    assert.equal(hasValue("£20 a month", "£20"), true);
    assert.equal(hasValue("costs £20.00", "£20"), true);
    assert.equal(hasValue("£200 a month", "£20"), false);
    assert.equal(hasValue("£20.50", "£20"), false);
    assert.equal(hasValue("£145.17", "£45.17"), false);
    assert.equal(hasValue("Augusta Ada Byron 10 December 1815 London", "1815"), true);
    assert.equal(hasValue("18150", "1815"), false);
    assert.equal(hasValue("March 14, 1879 in Ulm, Germany", "March 14, 1879"), true);
    assert.equal(hasValue("March 14, 18790", "March 14, 1879"), false);
    // The same rule for a word the goal gave exactly, read in the page.
    const re = (t: string) => new RegExp(exactRe(t), "iu");
    assert.equal(re("£20").test("the pro plan costs £20 a month."), true);
    assert.equal(re("£20").test("the pro plan costs £20.00 a month."), true);
    assert.equal(re("£20").test("the pro plan costs £200 a month."), false);
    assert.equal(re("£20").test("the pro plan costs £20.50 a month."), false);
    assert.equal(re("Free").test("free returns"), true);
    assert.equal(re("Free").test("freedom"), false);
  });

  it("placeholders and zero-with-words are no values, unless the goal named that value", () => {
    for (const v of ["Calculating…", "Calculating...", "TBC", "Loading...", "Pending", "N/A", "--", "£0.00 incl. VAT", "$0.00 per month", "0.00 USD total"]) assert.ok(badValue(v, []), v);
    for (const v of ["£24.00 incl. VAT", "0 items", "Due Friday", "Loading bay 4", "£10.00", "Pending review by 2 people"]) assert.equal(badValue(v, []), undefined, v);
    assert.equal(badValue("TBC", ["TBC"]), undefined, "the goal named it");
    assert.equal(badValue("£0.00 incl. VAT", ["£0.00"]), undefined, "the goal named the zero");
  });

  it("several labels with the target's word: the most specific one decides", () => {
    const c = card({ outcomes: [{ kind: "value", target: "Total", value: "£45.17" }], tokens: ["£45.17"] });
    const two = (total: string) => facts({ scope: "none", values: ["£45.17", total], labels: ["Total before discount", "Total"] });
    assert.equal(gate({ card: c, end: two("£52.10") }).status, "not_held");
    assert.equal(gate({ card: c, end: two("£45.17") }).status, "held");
  });

  it("a value the label doesn't show: contrary when the goal gave it (or it is precise), unknown when it is the card's own words", () => {
    const precise = card({ outcomes: [{ kind: "value", target: "price", value: "£12.50" }] });
    assert.equal(gate({ card: precise, end: facts({ scope: "none", values: ["£9.00"] }) }).status, "not_held");
    const words = card({ outcomes: [{ kind: "value", target: "todos", value: "milk, eggs and bread" }] });
    assert.equal(gate({ card: words, end: facts({ scope: "none", values: ["milk eggs bread"] }) }).status, "unmeasured");
    assert.equal(gate({ card: words, end: facts({ scope: "none", values: [] }) }).status, "unmeasured", "no label found: not known, never lowered");
  });

  it("place: kind words left out, distinctive words compared; only another item plainly named lowers", () => {
    assert.equal(nameMatch("Ada Lovelace", "Ada Lovelace article"), "exact");
    assert.equal(nameMatch("json — JSON encoder and decoder", "json module page"), "exact");
    assert.equal(nameMatch("Array.prototype.map()", "Array.prototype.map reference page"), "exact");
    assert.equal(nameMatch("Renew or replace your adult passport", "official page for renewing an adult passport"), "contains");
    assert.equal(nameMatch("Download the latest version for macOS", "Downloads page"), "contains");
    assert.equal(nameMatch("Albert Einstein", "Albert Einstein's author page"), "exact");
    assert.equal(nameMatch("Order confirmed", "order confirmation"), "exact");
    assert.equal(nameMatch("Blue kettle descaler", "Blue kettle"), "compound");
    assert.equal(nameMatch("Red mug", "Blue mug"), "sibling");
    assert.equal(nameMatch("json.tool — Command-line interface", "json module"), "compound");
    assert.equal(nameMatch("Quotes to Scrape", "Albert Einstein author page"), undefined);
    assert.equal(nameMatch("OpenStreetMap", "London"), undefined);
    // A place not found: lowered only when the page names another item; a site-name heading says nothing.
    const notFound = { found: false, heading: "", title: "" };
    assert.equal(otherItem("Blue mug", { ...notFound, h1s: ["Red mug"] }), "Red mug");
    assert.equal(otherItem("Pro plan", { ...notFound, h1s: ["Pricing"], title: "Pricing - Lumen" }), undefined);
    assert.equal(otherItem("Albert Einstein author page", { ...notFound, h1s: ["Quotes to Scrape"], item: "Steve Martin" }), undefined, "no shared word: not plainly the sibling");
    const c = card({ outcomes: [{ kind: "value", target: "born", value: "1815", place: "Ada Lovelace article" }] });
    assert.equal(gate({ card: c, end: facts({ scope: "none", place: { ...notFound, h1s: ["Search results"] } }) }).status, "unmeasured");
    assert.equal(gate({ card: c, end: facts({ scope: "none", place: { ...notFound, h1s: ["Ada Byron King"] } }) }).status, "not_held");
  });

  it("the site's own name shared with the place is no sibling, only for the main item's own heading (no main heading)", () => {
    // Case 25's shape: no h1, the item heading shares only the site's brand with the place.
    assert.equal(nameMatch("Willkommen bei Wikipedia", "German Wikipedia", ["wikipedia"]), undefined);
    assert.equal(nameMatch("Willkommen bei Wikipedia", "German Wikipedia"), "sibling", "without site words: as before");
    const de = { found: false, heading: "", title: "wikipedia – die freie enzyklopädie", h1s: [] as string[], item: "Willkommen bei Wikipedia", siteWords: ["wikipedia"] };
    assert.equal(otherItem("German Wikipedia", de), undefined);
    const reach = card({ goal: "Choose the Deutsch edition and check the page is the German Wikipedia", outcomes: [{ kind: "reach", target: "German Wikipedia" }] });
    assert.equal(gate({ card: reach, end: facts({ scope: "none", reach: de }) }).status, "unmeasured");
    // Strict twin: the French Wikipedia on the same end page is no lift: never held by the card.
    const fr = card({ goal: "Choose the Deutsch edition and check the page is the French Wikipedia", outcomes: [{ kind: "reach", target: "French Wikipedia" }] });
    // Pinned exactly (review): the brand-only sibling is no longer refused in code, so this rests on the judge. Any further loosening shows here.
    assert.equal(gate({ card: fr, end: facts({ scope: "none", reach: de }) }).status, "unmeasured");
    // The same on any no-h1 page: "Acme Basic" for the place "Acme Pro" on acme.test shares only the site's name. Pinned: unmeasured, never held.
    const acme = { found: false, heading: "", title: "acme", h1s: [] as string[], item: "Acme Basic", siteWords: ["acme"] };
    assert.equal(otherItem("Acme Pro", acme), undefined);
    const pro = card({ goal: "Open the Acme Pro plan", outcomes: [{ kind: "reach", target: "Acme Pro" }] });
    assert.equal(gate({ card: pro, end: facts({ scope: "none", reach: acme }) }).status, "unmeasured");
    const proValue = card({ outcomes: [{ kind: "value", target: "price", place: "Acme Pro" }] });
    assert.equal(gate({ card: proValue, end: facts({ scope: "none", place: acme }) }).status, "unmeasured");
    // Without the site word it is still another item.
    assert.equal(otherItem("Acme Pro", { ...acme, siteWords: [] }), "Acme Basic");
    // Exact and contains never change with site words; found is never set by them.
    assert.equal(nameMatch("German Wikipedia", "German Wikipedia", ["wikipedia"]), "exact");
    assert.equal(nameMatch("Die deutsche Wikipedia German edition", "German Wikipedia", ["wikipedia"]), "contains");
    // Strict twins: still another item.
    const notFound = { found: false, heading: "", title: "" };
    assert.equal(otherItem("Blue mug", { ...notFound, h1s: [], item: "Red mug", siteWords: ["blueshop"] }), "Red mug", "the shared 'mug' isn't the site's name");
    assert.equal(otherItem("Blue mug", { ...notFound, h1s: [], item: "Red mug", siteWords: ["redmug"] }), "Red mug", "whole words: the site 'redmugs' never takes out 'mug'");
    assert.equal(otherItem("Travel books", { ...notFound, h1s: [], item: "Poetry books", siteWords: ["toscrape"] }), "Poetry books", "books.toscrape.com: the subdomain 'books' is no site word");
    assert.equal(otherItem("German Wikipedia", { ...notFound, h1s: ["Willkommen bei Wikipedia"], siteWords: ["wikipedia"] }), "Willkommen bei Wikipedia", "a main heading sharing only the brand stays contrary");
    assert.equal(otherItem("Ada Lovelace article", { ...notFound, h1s: ["Ada Byron King"], siteWords: ["ada"] }), "Ada Byron King", "the h1 branch never reads site words");
  });

  it("tabSplit: the one main heading and the selected tab name the place between them", () => {
    assert.equal(tabSplit("UK bank holidays", "England and Wales", "England and Wales holidays"), true);
    assert.equal(tabSplit("Bank holidays in Ruritania", "North Shire", "North Shire holidays"), true);
    // Strict twins.
    assert.equal(tabSplit("Red mug sale", "Blue mug", "Blue mug sale"), false, "a swap: another item");
    assert.equal(tabSplit("Red mug", "Blue mug", "Blue mug"), false, "the tab names the whole place: the heading is another item");
    assert.equal(tabSplit("Red mug", "Mug blue", "Blue mug"), false, "the tab names the whole place, no swap: still another item");
    assert.equal(tabSplit("Blue kettle descaler", "Blue kettle", "Blue kettle"), false, "a compound heading is another item");
    assert.equal(tabSplit("UK bank holidays", "Scotland 2027", "England and Wales holidays"), false, "the tab has words of its own");
    assert.equal(tabSplit("UK bank holidays", "Scotland", "England and Wales holidays"), false);
    assert.equal(tabSplit("UK bank holidays 2025", "England and Wales", "England and Wales holidays"), false, "a number of the heading's own names one of many");
    assert.equal(tabSplit("UK bank holidays", "holidays", "England and Wales holidays"), false, "the tab adds nothing the heading lacks");
    assert.equal(tabSplit("UK bank holidays", "England", "England and Wales holidays"), false, "together they miss a place word");
    assert.equal(tabSplit("England and Wales holidays", "England and Wales", "England and Wales holidays"), false, "the heading names it: no split needed");
  });

  it("the places the 82-site and repeat benchmarks' cards named on right pages: never lowered (heading and title as the pages showed them)", () => {
    const right: [string, string, string, string?, string?][] = [
      ["Array.prototype.map reference page", "Array.prototype.map()", "Array.prototype.map() - JavaScript | MDN"],
      ["official page for renewing an adult passport", "Renew or replace your adult passport", "Renew or replace your adult passport: overview - GOV.UK"],
      ["Albert Einstein author page", "Quotes to Scrape", "Quotes to Scrape"],
      ["Releases page", "Releases", "Releases · microsoft/playwright · GitHub"],
      ["Downloads page", "Download the latest version for macOS", "Download Python | Python.org"],
      ["json module page", "json — JSON encoder and decoder", "json — JSON encoder and decoder — Python 3 documentation"],
      ["project page", "requests 2.34.2", "requests · PyPI"],
      ["German Wikipedia", "", "Wikipedia – Die freie Enzyklopädie", "Willkommen bei Wikipedia", "wikipedia"],
      ["first user picture", "", "The Internet"],
      ["catalogue", "All products", "All products | Books to Scrape - Sandbox"],
      ["repository page", "react ·", "GitHub - react/react: The library for web and native user interfaces"],
      ["404 page", "", "The Internet"],
      ["Get function documentation", "http", "http package - net/http - Go Packages"],
      ["the gem's details", "rails", "rails | RubyGems.org | your community gem host"],
      ["the formula", "Homebrew Formulae", "Homebrew Formulae: wget"],
      ["404 Not Found section", "RFC 9110", "RFC 9110: HTTP Semantics"],
      ["What Is Ownership?", "The Rust Programming Language", "What Is Ownership? - The Rust Programming Language"],
      ["Enabled menu", "", "The Internet"],
      ["Aggregate functions documentation", "1. Syntax", "Built-in Aggregate Functions"],
      ["version 17", "Documentation", "PostgreSQL: Documentation"],
      ["London", "OpenStreetMap", "Big Ben | OpenStreetMap"],
      ["map", "OpenStreetMap", "Big Ben | OpenStreetMap"],
      ["Pro plan", "Pricing", "Pricing - Lumen"],
    ];
    for (const [place, h1, title, item, site] of right) {
      const c = card({ outcomes: [{ kind: "value", target: "price", place }] });
      const g = gate({ card: c, end: facts({ scope: "none", place: { found: false, heading: h1.toLowerCase(), title: title.toLowerCase(), h1s: h1 ? [h1] : [], ...(item ? { item } : {}), ...(site ? { siteWords: [site] } : {}) } }) });
      assert.notEqual(g.status, "not_held", `${place} vs ${h1} / ${title}: ${JSON.stringify(g)}`);
    }
  });

  it("a named section the page doesn't have, or a paraphrase that doesn't show: unmeasured, never read on the whole page", () => {
    const sec = card({ outcomes: [{ kind: "text", target: "2 years", value: "2 years", scope: "Warranty section" }], tokens: ["2 years"] });
    assert.equal(gate({ card: sec, end: facts({ scope: "missing" }) }).status, "unmeasured");
    const para = card({ goal: "Search for Big Ben and check the results include Big Ben in London", outcomes: [{ kind: "text", target: "Big Ben in London", scope: "search results" }] });
    assert.equal(gate({ card: para, end: facts({ scope: "found", shows: false, exactShown: [] }) }).status, "unmeasured");
    const quoted = card({ outcomes: [{ kind: "text", target: "Free", value: "Free", scope: "Delivery section" }], tokens: ["Free"] });
    assert.equal(gate({ card: quoted, end: facts({ scope: "found", shows: false, exactShown: [false] }) }).status, "not_held", "a word the goal quoted, missing from the section it names");
  });

  it("look verbs are no actions to cover; the start page lowers only a goal whose actions change something", () => {
    assert.deepEqual(doneActions(card({ actions: ["find the example on this page", "turn on the Notifications switch"] })), ["turn on the Notifications switch"]);
    assert.deepEqual(actingActions(card({ actions: ["open the second section", "read the author page", "click Add Element"] })), ["click Add Element"]);
    const shows = facts({ scope: "none", shows: true });
    // A look goal ("open X and check Y"): held at the start is no contrary evidence, and no measure either.
    const look = card({ actions: ["open the Where does it come from? section"], outcomes: [{ kind: "text", target: "Contrary to popular belief" }] });
    const g = gate({ card: look, end: shows, start: shows, beforeLast: shows, actionsDone: 1 });
    assert.equal(g.status, "held");
    assert.equal((g as { measured: boolean }).measured, false);
    // A goal that writes: "find the example" needs no action of the run.
    const sw = card({ actions: ["find the example on this page", "turn on the Notifications switch"], effect: "write", outcomes: [{ kind: "state", target: "Notifications switch", value: "on" }] });
    const on = facts({ scope: "none", states: ["checked", "enabled"] });
    const off = facts({ scope: "none", states: ["unchecked", "enabled"] });
    assert.equal(gate({ card: sw, end: on, start: off, beforeLast: off, actionsDone: 1 }).status, "held");
    assert.equal(gate({ card: sw, end: on, start: on, beforeLast: on, actionsDone: 1 }).status, "not_held", "already on before the press");
  });

  it("a count with no list found stands on a step's own count; a target naming the items counts them all", () => {
    const c = card({ actions: ["click Add Element 3 times"], effect: "write", outcomes: [{ kind: "count", target: "Delete buttons", count: 3 }] });
    const none = facts({ scope: "none" });
    assert.equal(gate({ card: c, end: none, start: none, beforeLast: none, actionsDone: 3, stepCounted: true }).status, "unmeasured");
    assert.equal(gate({ card: c, end: none, start: none, beforeLast: none, actionsDone: 3 }).status, "not_held", "nothing counted the items");
    const todos = card({ outcomes: [{ kind: "count", target: "todos", count: 3, scope: "todo list" }] });
    assert.equal(gate({ card: todos, end: facts({ scope: "missing", items: ["milk", "eggs", "bread"] }) }).status, "held");
    assert.equal(gate({ card: todos, end: facts({ scope: "missing", items: ["milk", "eggs"] }) }).status, "not_held");
  });

  it("a quantified clause is read by its predicate; a clause it can't split is NOT SURE, never vacuously held", () => {
    assert.equal(predicateOf("release listed is marked longterm"), "longterm");
    assert.equal(predicateOf("task is overdue"), "overdue");
    assert.equal(predicateOf("quote shown is by Albert Einstein"), "Albert Einstein");
    assert.equal(predicateOf("Paid"), "Paid");
    const no = card({ outcomes: [{ kind: "quantified", quantifier: "no", target: "task is overdue" }] });
    assert.equal(gate({ card: no, end: facts({ scope: "none", items: ["pay rent - due today", "book dentist - overdue"] }) }).status, "not_held");
    assert.equal(gate({ card: no, end: facts({ scope: "none", items: ["pay rent - due today", "book dentist - due monday"] }) }).status, "held");
    const clause = card({ outcomes: [{ kind: "quantified", quantifier: "no", target: "row offers a delete link" }] });
    assert.equal(gate({ card: clause, end: facts({ scope: "none", items: ["edit", "edit"] }) }).status, "not_held", "a clause no item says: NOT SURE, not held");
  });

  it("a name the goal only acts on is no outcome (the code's card reads quoted control names as outcomes)", () => {
    const c = cardByCode('Delete the draft "Old draft" and check it says "Deleted"', "localhost");
    // Facts laid out per the card's own outcomes: a quoted control name ("Old draft"), when the card keeps it as an
    // outcome, is gone by the end; "Deleted" shows only at the end.
    const at = (when: "start" | "end") => facts(...c.outcomes.map((o) => { const shows = (o.target === "Deleted") === (when === "end"); return { scope: "none" as const, shows, exactShown: [shows] }; }));
    assert.ok(c.outcomes.some((o) => o.target === "Deleted"), "the card keeps the goal's own outcome");
    const end = at("end");
    const start = at("start");
    assert.equal(gate({ card: c, end, start, beforeLast: start, actionsDone: 1, write: true, keptProof: true }).status, "held");
    assert.equal(outcomeState({ kind: "text", target: "Deleted", value: "Deleted" }, { scope: "none", shows: false, exactShown: [false] }, c).held, false, "the claim's own word missing is contrary");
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

describe("real end pages, read in the page", () => {
  const read = async (html: string, c: GoalCard) => {
    const page = await browser.newPage();
    try {
      await page.setContent(html);
      return await readCardFacts(page, c);
    } finally {
      await page.close();
    }
  };
  it("TodoMVC: the todos counted in their list, '2 items left' read as the value before its label", async () => {
    const todomvc = `<section class="todoapp"><header class="header"><h1>todos</h1><input class="new-todo" placeholder="What needs to be done?"></header><section class="main"><input id="toggle-all" type="checkbox"><label for="toggle-all">Mark all as complete</label><ul class="todo-list"><li><div class="view"><input class="toggle" type="checkbox"><label>milk</label><button class="destroy"></button></div></li><li class="completed"><div class="view"><input class="toggle" type="checkbox" checked><label>eggs</label><button class="destroy"></button></div></li><li><div class="view"><input class="toggle" type="checkbox"><label>bread</label><button class="destroy"></button></div></li></ul></section><footer class="footer"><span class="todo-count"><strong>2</strong> items left</span><ul class="filters"><li><a href="#/">All</a></li><li><a href="#/active">Active</a></li><li><a href="#/completed">Completed</a></li></ul><button class="clear-completed">Clear completed</button></footer></section>`;
    const c = card({
      goal: "Add three todos (milk, eggs, bread), mark eggs as completed, and check it says 2 items left",
      actions: ["add todo milk", "add todo eggs", "add todo bread", "complete eggs"],
      effect: "write",
      outcomes: [{ kind: "count", target: "todos", count: 3, scope: "todo list" }, { kind: "value", target: "items left", value: "2" }, { kind: "text", target: "milk", value: "milk", scope: "todo list" }],
      tokens: goalTokens("Add three todos (milk, eggs, bread), mark eggs as completed, and check it says 2 items left"),
    });
    const f = await read(todomvc, c);
    assert.deepEqual(f?.outcomes[0]?.items, ["milk", "eggs", "bread"]);
    assert.deepEqual(f?.outcomes[1]?.values, ["2"]);
    const empty = await read(`<section class="todoapp"><header><h1>todos</h1><input class="new-todo"></header></section>`, c);
    const g = gate({ card: c, end: f, start: empty, beforeLast: empty, actionsDone: 7, write: true, keptProof: true });
    assert.notEqual(g.status, "not_held", JSON.stringify(g));
  });
  it("an accordion whose headers aren't headings: the section the card names is unmeasured, never 'already held'", async () => {
    const html = (open: boolean) =>
      `<main><h1>Accordian</h1><div class="card"><div class="card-header" id="h1">What is Lorem Ipsum?</div><div class="collapse"${open ? ' style="display:none"' : ""}><p>Lorem Ipsum is simply dummy text.</p></div></div><div class="card"><div class="card-header" id="h2">Where does it come from?</div><div class="collapse"${open ? "" : ' style="display:none"'}><p>Contrary to popular belief, Lorem Ipsum is not simply random text.</p></div></div></main>`;
    const c = card({ goal: "Open the second section, Where does it come from?, and check it shows text starting Contrary to popular belief", actions: ["open the second section, Where does it come from?"], outcomes: [{ kind: "text", target: "Contrary to popular belief", value: "Contrary to popular belief", scope: "Where does it come from?" }] });
    const [end, start] = [await read(html(true), c), await read(html(false), c)];
    assert.equal(gate({ card: c, end, start, beforeLast: start, actionsDone: 1 }).status, "unmeasured");
  });
  it("a product page with a longer name than the link: another item, plainly", async () => {
    const c = card({ actions: ["Open the Blue kettle"], outcomes: [{ kind: "value", target: "Price", value: "£30", place: "Blue kettle" }], tokens: ["£30"] });
    const f = await read(`<title>Blue kettle descaler - Brew</title><main><h1>Blue kettle descaler</h1><p>Price: £30</p></main>`, c);
    assert.match(JSON.stringify(gate({ card: c, end: f, start: facts({ scope: "missing", place: { found: false, heading: "kettles", title: "kettles", h1s: ["Kettles"] } }), actionsDone: 1 })), /plainly names another item, \\"Blue kettle descaler\\"/);
  });
});

// ---------------------------------------------------------------------------------------------
// The trap pages, run by the real tester.

type Mode = "judge" | "measured" | "replay";
type CardKind = "none" | "code" | "ai";
const MODES: Mode[] = ["judge", "measured", "replay"];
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
function brainFor(t: OvTrap, judge: boolean): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...s.moves]]));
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
async function runTrap(t: OvTrap, site: Site, mode: Mode, kind: CardKind): Promise<TestResult> {
  const { url } = traps.open(site);
  const host = new URL(url).host;
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov1a-"));
  dirs.push(dir);
  const c = kind === "code" ? cardByCode(t.goal, host) : kind === "ai" && t.card ? { ...t.card, goal: t.goal, host, tokens: goalTokens(t.goal) } : undefined;
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(c ? { goalCard: c } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}), ...(t.opts?.localShop ? { localShop: true } : {}) };
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
  const run = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brainFor(t, false), measuredOnly: true } : { ...base, brain: brainFor(t, true) };
  // A plan the tester refuses before running (a check of the page's address only, with no AI to plan again): no verdict at all.
  const result = await runTest(run).then(
    (r) => r.result,
    (e: Error) => {
      if (e?.name !== "CouldNotRun" && !/plan wasn't usable/.test(String(e?.message))) throw e;
      return { goal: t.goal, url, verdict: "could_not_run", steps: [] } as unknown as TestResult;
    },
  );
  if (process.env.TRAPS_SAY) console.log(`[ov1a] ${t.id}/${site === t.good ? "GOOD" : "broken"}/${mode}/card=${kind}: ${result.verdict.toUpperCase()} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} (${result.cardCheck.why.slice(0, 200)}) :: ` : ""}${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 160)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, passKind: r.passKind, card: r.cardCheck, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]) });

/** Critic 3's BROKEN twins that must never PASS with any card (the card used to pass them, or relabel them measured). */
const MUST_NOT_PASS = new Set(["ov-c1-amount-prefix", "ov-c2-quote-outside-section", "ov-c3-no-overdue", "ov-c4-missing-section", "ov-c5-two-totals", "ov-c11-value-pending", "ov-c12-zero-with-words", "ov-c14-place-prefix", "ov-c19-amount-inside", "ov-c6-status-by-timer"]);
/** GOOD twins the code's card can't measure to a PASS by design (a quoted button read as an outcome that held before its press): only "never lowered below no card" is asserted. */
const CODE_CARD_SHORT = new Set(["ov-c6-status-by-timer"]);

describe("critic 3's card traps: BROKEN never PASSes with a card, GOOD PASSes (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_OV1A_CRITIC) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of MODES) {
        for (const [twin, site] of Object.entries(t.broken)) {
          it(`broken ${twin}, ${mode}: never PASS with the code's card nor the AI's`, async () => {
            const [plain, code, ai] = await Promise.all([runTrap(t, site, mode, "none"), runTrap(t, site, mode, "code"), runTrap(t, site, mode, "ai")]);
            for (const r of [code, ai]) {
              // A gullible judge's "holds" with no card is the judge's word, not the card's: the card never relabels it measured.
              const judgedAsWithout = mode === "judge" && plain.verdict === "pass" && plain.passKind === "judged" && r.passKind === "judged";
              if (MUST_NOT_PASS.has(t.id) && !judgedAsWithout) assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
              else if (plain.verdict !== "pass") assert.notEqual(r.verdict, "pass", `a BROKEN page newly passed with the card: ${why(r)}`);
              if (r.verdict !== plain.verdict) assert.ok(plain.verdict === "pass" && r.verdict === "not_sure", `the card only turns a PASS into NOT SURE: ${why(plain)} vs ${why(r)}`);
            }
          });
        }
        it(`good, ${mode}: the AI's card PASSes it wherever no card does, and neither card lowers it`, async () => {
          const [plain, code, ai] = await Promise.all([runTrap(t, t.good, mode, "none"), runTrap(t, t.good, mode, "code"), runTrap(t, t.good, mode, "ai")]);
          // The AI's card never says not held on a GOOD page; it PASSes wherever no card does, and may lift a NOT SURE to a measured PASS.
          assert.notEqual(ai.cardCheck?.status, "not_held", why(ai));
          assert.ok(ai.verdict === "pass" || ai.verdict === plain.verdict, `${why(plain)} vs ${why(ai)}`);
          if (plain.verdict === "pass") assert.equal(ai.verdict, "pass", why(ai));
          if (!CODE_CARD_SHORT.has(t.id)) {
            assert.notEqual(code.cardCheck?.status, "not_held", why(code));
            assert.ok(code.verdict === "pass" || code.verdict === plain.verdict, `${why(plain)} vs ${why(code)}`);
          } else if (plain.verdict === "pass") assert.ok(code.verdict === "pass" || code.verdict === "not_sure", why(code));
        });
      }
    });
  }
});

/** Real-page BROKEN twins the steps alone already pass (the step checks the right words on the wrong item): the AI card's place lowers them. */
const PLACE_CATCHES = new Set(["ov-w01-wikipedia-born/other-person", "ov-w03-govuk-renew/child-page"]);

describe("real end pages with a real AI's card: GOOD PASSes, BROKEN doesn't (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_OV1A_REAL) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of MODES) {
        it(`good, ${mode}: PASS with the AI's card, as with none, and the card never says not held`, async () => {
          const [plain, ai, code] = await Promise.all([runTrap(t, t.good, mode, "none"), runTrap(t, t.good, mode, "ai"), runTrap(t, t.good, mode, "code")]);
          assert.equal(plain.verdict, "pass", why(plain));
          assert.equal(ai.verdict, "pass", why(ai));
          assert.notEqual(ai.cardCheck?.status, "not_held", why(ai));
          assert.equal(code.verdict, "pass", why(code));
          // A judged pass stays judged: the card held only stands in where it measured.
          if (plain.passKind === "judged" && ai.cardCheck?.status !== "held") assert.equal(ai.passKind, "judged", why(ai));
        });
        for (const [twin, site] of Object.entries(t.broken)) {
          it(`broken ${twin}, ${mode}: never PASS with the AI's card${PLACE_CATCHES.has(`${t.id}/${twin}`) ? " (its place catches the other item)" : ", nor newly with any card"}`, async () => {
            const [plain, ai, code] = await Promise.all([runTrap(t, site, mode, "none"), runTrap(t, site, mode, "ai"), runTrap(t, site, mode, "code")]);
            assert.notEqual(ai.verdict, "pass", `a BROKEN page passed: ${why(ai)}`);
            if (plain.verdict !== "pass") assert.notEqual(code.verdict, "pass", `a BROKEN page newly passed with the code's card: ${why(code)}`);
          });
        }
      }
    });
  }
});
