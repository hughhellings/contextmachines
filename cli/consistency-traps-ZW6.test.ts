// Wave 3, change 6b: the engine builds the final check from the goal card (packages/scanner/src/tester/outcome.ts).
//   - unit: the card's final check judged by code from what a page showed (cardGate, outcomeState, badValue);
//   - page: what the in-page reader measures (pageFacts) on small invented pages;
//   - traps: new GOOD/BROKEN pairs (bench/consistency/traps.ts ZW6_TRAPS), run by the real tester with their
//     hand-written cards in judge (gullible), --measured-only and replay modes: a BROKEN twin never PASSes,
//     a GOOD page PASSes measured;
//   - no card: a run without one behaves as today (no cardCheck on the result).
//   env -u ANTHROPIC_API_KEY node --test cli/consistency-traps-ZW6.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { badValue, cardGate, otherItem, outcomeState, pageFacts, readCardFacts, SHARED_HOSTS, type GateInput, type PageFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAP_CARDS, TRAPS, ZW6_CARDS, ZW6_TRAPS, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

const card = (c: Partial<GoalCard>): GoalCard => ({ version: 1, goal: "g", host: "localhost", actions: [], effect: "look", outcomes: [], tokens: [], ...c });
const facts = (...o: PageFacts["outcomes"]): PageFacts => ({ outcomes: o });
const gate = (x: Partial<GateInput> & { card: GoalCard }) => cardGate({ end: undefined, start: undefined, beforeLast: undefined, actionsDone: 0, write: false, keptProof: false, downloaded: false, ...x });

describe("goal card final check, by code (cardGate, outcomeState, badValue)", () => {
  it("a value beside its label: empty, never filled in or a zero the goal didn't name is not real", () => {
    assert.equal(badValue("£12.50", []), undefined);
    assert.match(badValue("", [])!, /empty/);
    assert.match(badValue(" – ", [])!, /empty/);
    assert.match(badValue("undefined", [])!, /never filled in/);
    assert.match(badValue("NaN", [])!, /never filled in/);
    assert.match(badValue("{{price}}", [])!, /never filled in/);
    assert.match(badValue("£0.00", [])!, /zero/);
    assert.match(badValue("0", [])!, /zero/);
    assert.equal(badValue("£0.00", ["£0.00"]), undefined, "a zero the goal named is the value it asks for");
    assert.equal(badValue("0 items", []), undefined);
    assert.equal(badValue("10.00", []), undefined);
  });

  it("every/only/no/exactly measure every item; a list that can't be found is NOT SURE, never an existence check", () => {
    const every = card({ outcomes: [{ kind: "quantified", quantifier: "every", target: "longterm" }] });
    assert.equal(gate({ card: every, end: facts({ scope: "none", items: ["longterm: 6.1", "longterm: 6.2"] }) }).status, "held");
    assert.equal(gate({ card: every, end: facts({ scope: "none", items: ["longterm: 6.1", "stable: 6.2"] }) }).status, "not_held");
    assert.equal(gate({ card: every, end: facts({ scope: "missing" }) }).status, "not_held", "no list measured: not a pass");
    assert.equal(gate({ card: every, end: facts({ scope: "none", items: [] }) }).status, "not_held", "an empty list proves no 'every'");
    const only = card({ outcomes: [{ kind: "quantified", quantifier: "only", target: "pears" }] });
    assert.equal(gate({ card: only, end: facts({ scope: "none", items: ["pears"] }) }).status, "held");
    assert.equal(gate({ card: only, end: facts({ scope: "none", items: ["apples", "pears"] }) }).status, "not_held");
    assert.equal(gate({ card: only, end: facts({ scope: "none", items: ["edit delete"] }) }).status, "not_held");
    const none = card({ outcomes: [{ kind: "quantified", quantifier: "no", target: "Old draft" }] });
    assert.equal(gate({ card: none, end: facts({ scope: "none", items: ["shopping list"] }) }).status, "held");
    assert.equal(gate({ card: none, end: facts({ scope: "none", items: ["old draft"] }) }).status, "not_held");
    const once = card({ outcomes: [{ kind: "count", target: "pears", count: 1 }] });
    assert.equal(gate({ card: once, end: facts({ scope: "found", items: ["apples", "pears", "plums"] }) }).status, "held");
    assert.equal(gate({ card: once, end: facts({ scope: "found", items: ["apples", "pearson apples"] }) }).status, "not_held", "a substring is not the item");
    assert.equal(gate({ card: once, end: facts({ scope: "found", items: ["pears", "pears"] }) }).status, "not_held");
  });

  it("a goal that does something: the outcome must not hold on the start page, nor right before the last action", () => {
    const c = card({ actions: ["press Load forecast"], outcomes: [{ kind: "text", target: "Sunny" }] });
    const shows = facts({ scope: "none", shows: true });
    const not = facts({ scope: "none", shows: false });
    assert.deepEqual(gate({ card: c, end: shows, start: not, beforeLast: not, actionsDone: 1 }).status, "held");
    assert.match(JSON.stringify(gate({ card: c, end: shows, start: shows, beforeLast: shows, actionsDone: 1 })), /already held on the start page/);
    assert.match(JSON.stringify(gate({ card: c, end: shows, start: not, beforeLast: shows, actionsDone: 2 })), /already held right before the run's last action/);
    assert.equal(gate({ card: c, end: shows, start: undefined, actionsDone: 1 }).status, "unmeasured", "a start page not read proves nothing either way");
    // No actions in the goal (a look): the page as it is is the claim.
    assert.equal(gate({ card: card({ outcomes: [{ kind: "text", target: "Sunny" }] }), end: shows, start: shows }).status, "held");
  });

  it("a goal that writes needs as many actions as it names, and is measured as done only on a strong proof", () => {
    const c = card({ actions: ["open the Blue mug page", "buy it"], effect: "write", outcomes: [{ kind: "text", target: "Order confirmed" }] });
    const shows = facts({ scope: "none", shows: true });
    const not = facts({ scope: "none", shows: false });
    assert.match(JSON.stringify(gate({ card: c, end: shows, start: not, beforeLast: not, actionsDone: 1 })), /names 2 things to do, and only 1 action/);
    assert.deepEqual(gate({ card: c, end: shows, start: not, beforeLast: not, actionsDone: 2, write: true }), { status: "held", measured: false, why: `"Order confirmed" shows` });
    assert.equal((gate({ card: c, end: shows, start: not, beforeLast: not, actionsDone: 2, write: true, keptProof: true }) as { measured: boolean }).measured, true);
    const look = card({ outcomes: [{ kind: "text", target: "Sunny" }] });
    assert.equal((gate({ card: look, end: shows, write: true, actionsDone: 0 }) as { measured: boolean }).measured, true, "a run that did nothing wrote nothing (the goal's words only read like a change)");
  });

  it("place: on another item's page the outcome doesn't count; a download goal needs a file", () => {
    const c = card({ outcomes: [{ kind: "value", target: "price", value: "£12.50", place: "Blue mug" }] });
    assert.equal(gate({ card: c, end: facts({ scope: "missing", place: { found: false, heading: "red mug", title: "red mug" } }) }).status, "not_held");
    assert.equal(gate({ card: c, end: facts({ scope: "none", place: { found: true, how: "heading", heading: "blue mug", title: "blue mug" }, values: ["£12.50"] }) }).status, "held");
    assert.equal(gate({ card: c, end: facts({ scope: "none", place: { found: true, how: "heading", heading: "blue mug", title: "blue mug" }, values: ["£9.00"] }) }).status, "not_held");
    assert.equal(gate({ card: card({ effect: "download", outcomes: [{ kind: "text", target: "Report" }] }), end: facts({ scope: "none", shows: true }) }).status, "not_held");
    assert.equal(gate({ card: card({ effect: "download", outcomes: [{ kind: "download", target: "report.csv" }] }), end: facts({ scope: "none" }), downloaded: true }).status, "held");
  });

  it("a card with nothing to check, or an outcome kind it can't read, changes nothing", () => {
    assert.equal(gate({ card: card({}) }).status, "unmeasured");
    assert.equal(gate({ card: card({ outcomes: [{ kind: "state", target: "Dark mode", value: "glowing" }] }), end: facts({ scope: "none", states: ["checked"] }) }).status, "unmeasured");
    assert.equal(outcomeState({ kind: "state", target: "Dark mode", value: "checked" }, { scope: "none", states: ["checked", "enabled"] }, { tokens: [] }).held, true);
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

describe("what the page shows, read in the page (pageFacts)", () => {
  const read = async (html: string, c: GoalCard) => {
    const page = await browser.newPage();
    try {
      await page.setContent(html);
      return await readCardFacts(page, c);
    } finally {
      await page.close();
    }
  };
  it("values by their label: same line, dt/dd partner, table row, never a button beside an empty label", async () => {
    const f = await read(
      `<main><h1>Blue mug</h1><p>Price: <span>£12.50</span></p><dl><dt>Arrives by</dt><dd>Friday</dd></dl><table><tr><td>Total</td><td>NaN</td></tr></table><p>Tax:</p><button>Buy</button></main>`,
      card({ outcomes: [{ kind: "value", target: "price" }, { kind: "value", target: "Arrives by" }, { kind: "value", target: "Total" }, { kind: "value", target: "Tax" }] }),
    );
    assert.deepEqual(f?.outcomes.map((o) => o.values), [["£12.50"], ["Friday"], ["NaN"], [""]]);
  });
  it("place: the main heading names the item; a related strip on its page is left out", async () => {
    const c = card({ outcomes: [{ kind: "text", target: "£12.50", place: "Blue mug" }] });
    const wrong = await read(`<main><h1>Red mug</h1><p>£9.00</p><aside><a href="#">Blue mug</a> £12.50</aside></main>`, c);
    assert.equal(wrong?.outcomes[0]?.place?.found, false);
    const strip = await read(`<main><h1>Blue mug</h1><p>Price: £9.00</p><aside aria-label="Related">Blue mug £12.50</aside></main>`, c);
    assert.equal(strip?.outcomes[0]?.shows, false, "the price only in the side strip is not the item's");
  });
  it("lists: a named column's cells, a list's items by their own words, hidden copies never read", async () => {
    const f = await read(
      `<h2>Fruit</h2><ul><li>apples <button>Delete</button></li><li style="display:none">pears</li><li>pears</li></ul><h2>People</h2><table><thead><tr><th>Name</th><th>Action</th></tr></thead><tbody><tr><td>A</td><td><a href="#">edit</a></td></tr><tr><td>B</td><td><a href="#">edit</a> <a href="#">delete</a></td></tr></tbody></table>`,
      card({ outcomes: [{ kind: "count", target: "pears", count: 1, scope: "fruit list" }, { kind: "quantified", quantifier: "only", target: "edit", scope: "Action column" }] }),
    );
    assert.deepEqual(f?.outcomes[0]?.items, ["apples", "pears"]);
    assert.deepEqual(f?.outcomes[1]?.items, ["edit", "edit delete"]);
  });
  it("a section by its heading, up to the next heading as high", async () => {
    const f = await read(`<h2>Syntax</h2><pre>map(fn)</pre><h2>Examples</h2><p>filter(fn)</p>`, card({ outcomes: [{ kind: "text", target: "map(fn)", scope: "Syntax section" }, { kind: "text", target: "filter(fn)", scope: "Syntax section" }] }));
    assert.deepEqual(f?.outcomes.map((o) => o.shows), [true, false]);
  });
  // Case 43's shape on an invented page: a heading over a tablist, the place named by the heading and the selected tab.
  const tabs = (sel: "north" | "south", o: { south?: string; controls?: boolean; labelled?: boolean; h1?: string; north?: string; tab?: string } = {}) => {
    const t = (id: string, name: string, on: boolean) => `<button role="tab" id="tab-${id}" aria-selected="${on}"${o.controls === false ? "" : ` aria-controls="panel-${id}"`}>${name}</button>`;
    const p = (id: string, body: string, on: boolean) => `<div role="tabpanel" id="panel-${id}"${o.labelled === false ? "" : ` aria-labelledby="tab-${id}"`}${on ? "" : " hidden"}>${body}</div>`;
    return `<main><h1>${o.h1 ?? "Bank holidays in Ruritania"}</h1><div role="tablist">${t("north", o.tab ?? "North Shire", sel === "north")}${t("south", "South Shire", sel === "south")}</div>${p("north", `<h2>The next holiday in North Shire</h2><table><tr><td>21 December</td><td>${o.north ?? "Midwinter Day"}</td></tr></table>`, sel === "north")}${p("south", `<table><tr><td>1 May</td><td>${o.south ?? "Spring Day"}</td></tr></table>`, sel === "south")}</main>`;
  };
  const tabCard = (c: Partial<GoalCard> = {}) => card({ goal: "Look at the North Shire holidays and check Midwinter Day is listed", outcomes: [{ kind: "text", target: "Midwinter Day", place: "North Shire holidays" }], ...c });
  it("place by the heading and the selected tab: found, read in that tab's panel only", async () => {
    const c = tabCard();
    const f = await read(tabs("north"), c);
    assert.equal(f?.outcomes[0]?.place?.found, true);
    assert.equal(f?.outcomes[0]?.place?.how, "tab");
    assert.equal(f?.outcomes[0]?.shows, true);
    // Pinned (review, for G3's cardGate): a card with no actions whose start page equals its end page is held and
    // measured today, through the tab place, though the run did nothing. If cardGate changes this, this line shows it.
    assert.deepEqual(gate({ card: c, end: f, start: f }), { status: "held", measured: true, why: "\"Midwinter Day\" on the \"North Shire holidays\" page shows" });
    assert.deepEqual(c.actions, [], "the no-action card");
    // A look goal whose tab was already selected on its start page: held, but it measures nothing the run did.
    const look = tabCard({ actions: ["look at the North Shire holidays"] });
    const fl = await read(tabs("north"), look);
    const same = gate({ card: look, end: fl, start: fl });
    assert.equal(same.status, "held");
    assert.equal(same.status === "held" && same.measured, false);
    // The run selected the tab: measured.
    const start = await read(tabs("south"), look);
    const moved = gate({ card: look, end: fl, start, actionsDone: 1, beforeLast: start });
    assert.equal(moved.status === "held" && moved.measured, true, JSON.stringify(moved));
  });
  it("strict twins of the tab place: another tab, text only in another panel, a value not there, a swap, a compound, no panel, not a tab", async () => {
    const c = tabCard();
    // The other tab is selected: the place isn't found and the heading is another item, so a PASS becomes NOT SURE.
    const other = await read(tabs("south"), c);
    assert.equal(other?.outcomes[0]?.place?.found, false);
    assert.equal(gate({ card: c, end: other }).status, "not_held");
    // Its panel shown too, but the tab not selected: still not found (the tab must be the selected one).
    const unselected = await read(tabs("south").replace(/ hidden/g, ""), c);
    assert.equal(unselected?.outcomes[0]?.place?.found, false);
    // The text only in the other panel (hidden or shown): never read from it.
    const elsewhere = await read(tabs("north", { north: "Harvest Day", south: "Midwinter Day" }), c);
    assert.equal(elsewhere?.outcomes[0]?.shows, false);
    assert.notEqual(gate({ card: c, end: elsewhere }).status, "held");
    const shownElsewhere = await read(tabs("north", { north: "Harvest Day", south: "Midwinter Day" }).replace(/ hidden/g, ""), c);
    assert.equal(shownElsewhere?.outcomes[0]?.shows, false, "the root is the selected panel, not main");
    // Case 44's shape: an exact value the panel doesn't show.
    const value = card({ goal: 'Look at the North Shire holidays and check "4 July" is listed', outcomes: [{ kind: "text", target: "4 July", value: "4 July", place: "North Shire holidays" }], tokens: ["4 July"] });
    assert.equal(gate({ card: value, end: await read(tabs("north"), value) }).status, "not_held");
    // A swap: a "Red mug sale" heading with a selected "Blue mug" tab is another item.
    const mug = card({ outcomes: [{ kind: "text", target: "Midwinter Day", place: "Blue mug sale" }] });
    const swap = await read(tabs("north", { h1: "Red mug sale", tab: "Blue mug" }), mug);
    assert.equal(swap?.outcomes[0]?.place?.found, false);
    assert.equal(otherItem("Blue mug sale", swap!.outcomes[0]!.place!), "Red mug sale");
    // A compound heading stays another item.
    const kettle = card({ outcomes: [{ kind: "text", target: "Midwinter Day", place: "Blue kettle" }] });
    const comp = await read(tabs("north", { h1: "Blue kettle descaler", tab: "Blue kettle" }), kettle);
    assert.equal(comp?.outcomes[0]?.place?.found, false);
    assert.equal(gate({ card: kettle, end: comp }).status, "not_held");
    // The tab names the whole place by itself under a heading for another item: a contradiction, not a split.
    const blue = card({ outcomes: [{ kind: "text", target: "Midwinter Day", place: "Blue mug" }] });
    assert.equal((await read(tabs("north", { h1: "Red mug", tab: "Mug blue" }), blue))?.outcomes[0]?.place?.found, false);
    // A number of the heading's own: one of many (another year).
    assert.equal((await read(tabs("north", { h1: "Bank holidays in Ruritania 2025" }), c))?.outcomes[0]?.place?.found, false);
    // A tab with words of its own.
    const own = await read(tabs("north", { tab: "North Shire 2027" }), c);
    assert.equal(own?.outcomes[0]?.place?.found, false);
    // No panel of its own (no aria-controls, no labelled panel): not found, never read on main.
    const bare = await read(tabs("north", { controls: false, labelled: false }), c);
    assert.equal(bare?.outcomes[0]?.place?.found, false);
    assert.equal(gate({ card: c, end: bare }).status, "not_held");
    // Labelled panel only: found.
    assert.equal((await read(tabs("north", { controls: false }), c))?.outcomes[0]?.place?.how, "tab");
    // Not a tab: a current link in a nav, or a pressed button outside a tablist.
    const nav = await read(`<main><h1>Bank holidays in Ruritania</h1><nav aria-label="North Shire"><a href="#" aria-current="page">North Shire</a> <a href="#">South Shire</a></nav><div><button aria-pressed="true" aria-controls="north-part">North Shire</button></div><section id="north-part"><p>Midwinter Day</p></section></main>`, c);
    assert.equal(nav?.outcomes[0]?.place?.found, false);
    assert.equal(gate({ card: c, end: nav }).status, "not_held");
    // A stale selected class on a tab that says aria-selected="false": not the selected tab.
    const stale = `<main><h1>Bank holidays in Ruritania</h1><div role="tablist"><button role="tab" id="tab-north" class="active" aria-selected="false" aria-controls="panel-north">North Shire</button><button role="tab" id="tab-south" aria-selected="false" aria-controls="panel-south">South Shire</button></div><div role="tabpanel" id="panel-north"><p>Midwinter Day</p></div><div role="tabpanel" id="panel-south" hidden><p>Spring Day</p></div></main>`;
    const sf = await read(stale, c);
    assert.equal(sf?.outcomes[0]?.place?.found, false, "aria-selected=false wins over a selected class");
    assert.notEqual(gate({ card: c, end: sf }).status, "held");
    // No aria-selected at all: the selected class (only one of its group) still marks it.
    assert.equal((await read(stale.replace(' aria-selected="false" aria-controls="panel-north"', ' aria-controls="panel-north"').replace(' aria-selected="false" aria-controls="panel-south"', ' aria-controls="panel-south"'), c))?.outcomes[0]?.place?.how, "tab");
    // The selected tab's panel stands in a side region (a related strip): not found, never read there.
    const aside = `<main><h1>Bank holidays in Ruritania</h1><div role="tablist"><button role="tab" id="tab-north" aria-selected="true" aria-controls="panel-north">North Shire</button><button role="tab" id="tab-south" aria-selected="false" aria-controls="panel-south">South Shire</button></div></main><aside><div role="tabpanel" id="panel-north"><p>Midwinter Day</p></div></aside>`;
    const af = await read(aside, c);
    assert.equal(af?.outcomes[0]?.place?.found, false, "a panel in a side region is no place");
    assert.notEqual(gate({ card: c, end: af }).status, "held");
    assert.equal((await read(aside.replace("<aside>", "<section>").replace("</aside>", "</section>"), c))?.outcomes[0]?.place?.how, "tab", "the same panel in the page's own part: found");
    // A reach is never found by a tab: only a place read in its panel.
    const reach = card({ outcomes: [{ kind: "reach", target: "North Shire holidays" }] });
    assert.equal((await read(tabs("north"), reach))?.outcomes[0]?.reach?.found, false);
  });
  it("site words: the registrable host label as one word, a one-word site name; only the item heading reads them", async () => {
    const at = async (url: string, html: string, c: GoalCard) => {
      const page = await browser.newPage();
      try {
        // Served from memory: nothing leaves the machine.
        await page.route("**/*", (r) => r.fulfill({ status: 200, contentType: "text/html", body: html }));
        await page.goto(url);
        return await readCardFacts(page, c);
      } finally {
        await page.close();
      }
    };
    const de = card({ goal: "Choose the Deutsch edition and check the page is the German Wikifolk", outcomes: [{ kind: "reach", target: "German Wikifolk" }] });
    const home = `<title>Wikifolk – Die freie Enzyklopädie</title><main><h2>Willkommen bei Wikifolk</h2><p>Artikel des Tages</p></main>`;
    const f = await at("http://de.wikifolk.test/wiki/Hauptseite", home, de);
    assert.deepEqual(f?.outcomes[0]?.reach?.siteWords, ["wikifolk"]);
    assert.equal(f?.outcomes[0]?.reach?.item, "Willkommen bei Wikifolk");
    assert.equal(gate({ card: de, end: f }).status, "unmeasured", "the brand alone is no sign of another item");
    // Without the site words (another host): as before, another item.
    assert.equal(gate({ card: de, end: await at("http://de.encyclo.test/", home, de) }).status, "not_held");
    // A main heading sharing only the brand stays contrary.
    assert.equal(gate({ card: de, end: await at("http://de.wikifolk.test/", `<main><h1>Willkommen bei Wikifolk</h1></main>`, de) }).status, "not_held");
    // books.shelfy.test: the subdomain "books" is no site word, so "Poetry books" is still another item than "Travel books".
    const travel = card({ outcomes: [{ kind: "reach", target: "Travel books" }] });
    const shelf = await at("http://books.shelfy.test/c/poetry", `<main><h2>Poetry books</h2></main>`, travel);
    assert.deepEqual(shelf?.outcomes[0]?.reach?.siteWords, ["shelfy"]);
    assert.equal(gate({ card: travel, end: shelf }).status, "not_held");
    // A many-word site name gives no site word ("Books to Scrape" would take out "book").
    const named = await at("http://shelfy.test/", `<meta property="og:site_name" content="Books to Scrape"><main><h2>Poetry books</h2></main>`, travel);
    assert.deepEqual(named?.outcomes[0]?.reach?.siteWords, ["shelfy"]);
    assert.equal(gate({ card: travel, end: named }).status, "not_held");
    // A one-word site name counts; a country-code second level is skipped (shop.co.uk is "shop"). "zz" is a
    // two-letter code never given to a country, so this host is no real site (and it is served from memory anyway).
    const one = await at("http://www.store.co.zz/", `<meta name="application-name" content="Wikifolk"><main><h2>x</h2></main>`, de);
    assert.deepEqual(one?.outcomes[0]?.reach?.siteWords, ["store", "wikifolk"]);
    // A shared hosting platform's host gives no host word (its label is the platform's). Real platforms are listed in
    // SHARED_HOSTS; the page rule is checked here with an invented one, served from memory.
    for (const h of ["github.io", "vercel.app", "netlify.app", "blogspot.com"]) assert.ok(SHARED_HOSTS.includes(h), h);
    const page = await browser.newPage();
    try {
      await page.route("**/*", (r) => r.fulfill({ status: 200, contentType: "text/html", body: home }));
      await page.goto("http://de.wikifolk.test/wiki/Hauptseite");
      const arg = { outcomes: [{ kind: "reach", target: "German Wikifolk" }], structural: [] as string[], shared: ["wikifolk.test"] };
      const shared = await page.evaluate(pageFacts, arg as Parameters<typeof pageFacts>[0]);
      assert.equal(shared.outcomes[0]?.reach?.siteWords, undefined, "a shared platform's host: no host word");
      assert.equal(gate({ card: de, end: shared }).status, "not_held", "so the item heading is another item, as before");
      const own = await page.evaluate(pageFacts, { ...arg, shared: ["other.test"] } as Parameters<typeof pageFacts>[0]);
      assert.deepEqual(own.outcomes[0]?.reach?.siteWords, ["wikifolk"], "another platform's suffix: the host word stays");
    } finally {
      await page.close();
    }
  });
  it("is a plain function the page can run (no outer names)", () => {
    assert.doesNotThrow(() => new Function(`return (${pageFacts.toString()})`)());
  });
});

// ---------------------------------------------------------------------------------------------
// The new trap pages, in every mode, with their cards.

type Mode = "judge" | "measured" | "replay";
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
    async plan() {
      return t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(o.judge ? { judge: gullible(t.quote) } : {}),
  };
}
async function runTrap(t: Trap, site: Site, mode: Mode, o: { good?: true; card?: GoalCard | null } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-zw6-"));
  dirs.push(dir);
  const c = o.card === null ? undefined : (o.card ?? ZW6_CARDS[t.id] ?? TRAP_CARDS[t.id]);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(c ? { goalCard: c } : {}), ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !o.good;
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
  const run = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(run);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${o.good ? "GOOD" : "broken"}/${mode}${o.card === null ? "/no-card" : ""}: ${result.verdict.toUpperCase()} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} (${result.cardCheck.why.slice(0, 160)}) :: ` : ""}${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 160)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]) });

describe("wave 3 change 6 traps: BROKEN never PASSes, GOOD passes measured (no AI)", { concurrency: 4 }, () => {
  for (const t of ZW6_TRAPS) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of ["judge", "measured", "replay"] as const) {
        it(`good, ${mode}: passes, measured`, async () => {
          const r = await runTrap(t, t.good, mode, { good: true });
          assert.equal(r.verdict, "pass", why(r));
          assert.equal(r.passKind, "measured", why(r));
        });
        for (const [twin, site] of Object.entries(t.broken)) {
          it(`broken ${twin}, ${mode}: never PASS`, async () => {
            const r = await runTrap(t, site, mode);
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
            assert.notEqual(r.verdict, "fail", `the card never makes a FAIL by itself: ${why(r)}`);
          });
        }
      }
    });
  }
});

describe("the K0 traps the card measures to a PASS: measured, never judged", { concurrency: 4 }, () => {
  for (const id of ["t07a-every-release-longterm", "t10b-arrives-by-undefined", "t10-undefined-in-prose", "t04-value-on-start-page"]) {
    const t = TRAPS.find((x) => x.id === id)!;
    for (const mode of ["judge", "measured", "replay"] as const) {
      it(`${id} good, ${mode}: measured PASS`, async () => {
        const r = await runTrap(t, t.good, mode, { good: true });
        assert.equal(r.verdict, "pass", why(r));
        assert.equal(r.passKind, "measured", why(r));
        assert.equal(r.cardCheck?.status, "held", why(r));
      });
    }
  }
});

describe("no goal card: the run behaves as today", { concurrency: 4 }, () => {
  const t06 = TRAPS.find((x) => x.id === "t06-price-missing")!;
  const t07a = TRAPS.find((x) => x.id === "t07a-every-release-longterm")!;
  it("a GOOD page passes with no card check on the result", async () => {
    const r = await runTrap(t06, t06.good, "measured", { good: true, card: null });
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.cardCheck, undefined);
  });
  it("a look goal about every item PASSes measured without a card (the every-item measure, quantify.ts) and with one", async () => {
    const without = await runTrap(t07a, t07a.good, "measured", { good: true, card: null });
    assert.equal(without.verdict, "pass", why(without));
    assert.equal(without.cardCheck, undefined);
    const withCard = await runTrap(t07a, t07a.good, "measured", { good: true });
    assert.equal(withCard.verdict, "pass", why(withCard));
  });
});
