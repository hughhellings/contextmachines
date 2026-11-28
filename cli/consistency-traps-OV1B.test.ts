// OV1B: the goal card itself (packages/scanner/src/tester/goalspec.ts: cardByCode, and the targets of an AI's card).
//   - pure: the card read from a goal's own words: no lead words or doubled words in a target, a quantifier's
//     target is the words each item shows, a count of items counts them, a quoted control pressed or opened is
//     an action, the section a goal names is the outcome's scope, a look goal is look; unsure: no outcome;
//   - the 48 WORDING goals and the 12 MISS/FAIL goals of the repeat bench: sane cards, and the wordings of a
//     base with the same tokens get the same outcomes;
//   - traps: critic 3's card traps (bench/consistency/traps.ts OV1B_TRAPS), run by the real tester in judge
//     (gullible), --measured-only and replay modes, with the code's card and an AI-style card: BROKEN never
//     PASSes, GOOD PASSes.
//   env -u ANTHROPIC_API_KEY node --test cli/consistency-traps-OV1B.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { addedTokens, cardByCode, cardFrom, cardProblem, effectFloor, goalCardFrom, readGoal, tokenSet, uncoveredTokens, type GoalCard, type GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { outcomeState } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { OV1B_AI, OV1B_TRAPS, startTraps, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

const H = "shop.example.test";
const outs = (goal: string) => cardByCode(goal, H).outcomes;
const ai = (actions: string[], outcomes: Record<string, unknown>[], effect = "look") => ({ actions, effect, outcomes: outcomes.map((o) => ({ value: "", quantifier: "", count: 0, scope: "", place: "", ...o })) });

describe("the card read by code: what each token is in its clause", () => {
  it("a quantifier's target is the words each item shows, never its whole clause", () => {
    assert.deepEqual(outs("Check every order is Paid"), [{ kind: "quantified", target: "Paid", quantifier: "every" }]);
    assert.deepEqual(outs("Check no task is overdue"), [{ kind: "quantified", target: "overdue", quantifier: "no" }]);
    assert.deepEqual(outs("Check every order in the Orders table is Paid"), [{ kind: "quantified", target: "Paid", quantifier: "every", scope: "Orders table" }]);
    assert.deepEqual(outs("Look at the latest releases table and check every release listed is marked longterm"), [{ kind: "quantified", target: "longterm", quantifier: "every", scope: "latest releases table" }]);
    assert.deepEqual(outs("Check every invoice row in the table says Paid"), [{ kind: "quantified", target: "Paid", quantifier: "every" }]);
    assert.deepEqual(outs("Check only \"pears\" is listed in the fruit list"), [{ kind: "quantified", target: "pears", quantifier: "only", scope: "fruit list" }]);
    assert.deepEqual(
      outs("Look at the Action column of the table and check every row offers only an edit link").map((o) => [o.quantifier, o.target, o.scope]),
      [["every", "edit", "Action column"], ["only", "edit", "Action column"]],
    );
  });

  it("unsure of a quantifier's reading: no outcome, never a guessed one (a 'no' outcome no item can show holds on any page)", () => {
    for (const g of ["Check no error is shown", "Check every tea in the list shows a price", "Press Vegetarian and check only vegetarian dishes are listed", "Make sure adding elements works: add three and see that all three turn up", "Check no task is not done"]) assert.deepEqual(outs(g), [], g);
  });

  it("a count of items counts them; a count of one name counts the items that show it; any other count is unmeasured", () => {
    assert.deepEqual(outs("Check the cart has 2 items"), [{ kind: "count", target: "items", count: 2, scope: "cart" }]);
    assert.deepEqual(outs("Check there are 3 results in the search list"), [{ kind: "count", target: "results", count: 3, scope: "search list" }]);
    assert.deepEqual(outs("Check the list has 3 items"), [{ kind: "count", target: "items", count: 3 }]);
    assert.deepEqual(outs("Open Active tasks and check pears is listed twice"), [{ kind: "count", target: "pears", count: 2 }]);
    assert.deepEqual(outs(`Check "pears" is listed exactly once in the fruit list`), [{ kind: "count", target: "pears", count: 1, quantifier: "exactly", scope: "fruit list" }]);
    assert.deepEqual(outs(`Check "pears" has exactly one row in the fruit table`), [{ kind: "count", target: "pears", count: 1, quantifier: "exactly", scope: "fruit table" }]);
    for (const g of ["Click Add Element three times and check there are three Delete buttons", `Open the "Shorts" page and check it lists 3 videos`]) assert.deepEqual(outs(g), [], g);
    // What the page is said to say is its words, as they stand.
    assert.deepEqual(outs("Add three todos (milk, eggs, bread), mark eggs as completed, and check it says 2 items left"), [{ kind: "text", target: "2 items left" }]);
  });

  it("a value's label has no lead words; with no label (\"it costs\") there is no outcome", () => {
    assert.deepEqual(outs("Open Pricing and check the Pro plan costs £20"), [{ kind: "value", target: "Pro plan", value: "£20" }]);
    assert.deepEqual(outs("Check the Total is £45.17"), [{ kind: "value", target: "Total", value: "£45.17" }]);
    assert.deepEqual(outs("Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17"), [{ kind: "value", target: "price", value: "£45.17" }]);
    assert.deepEqual(outs("Open the author page for Albert Einstein from one of his quotes and check it says he was born March 14, 1879"), [{ kind: "value", target: "born", value: "March 14, 1879" }]);
    assert.deepEqual(outs("Look at the gem's details and check the license is shown as GPL-3.0"), [{ kind: "value", target: "license", value: "GPL-3.0" }]);
    assert.deepEqual(outs("Open the Blue kettle and check it costs £30"), []);
  });

  it("a quoted control the goal presses or opens is an action (its tokens covered there); a quoted value it adds or types is an outcome", () => {
    const press = cardByCode(`Press "Run backup now" and check the status says "Backup complete"`, H);
    assert.deepEqual(press.outcomes, [{ kind: "text", target: "Backup complete" }]);
    assert.deepEqual(press.actions, [`Press "Run backup now"`]);
    assert.equal(cardProblem(press), undefined);
    assert.deepEqual(outs(`Open the "Blue mug" page, buy it, and check it says "Order confirmed"`), [{ kind: "text", target: "Order confirmed" }]);
    assert.deepEqual(outs(`Delete the draft "Old draft" and check it says "Deleted"`), [{ kind: "text", target: "Deleted" }]);
    assert.deepEqual(outs(`Add a note "Pack lunch 7Q" and check it is listed`), [{ kind: "text", target: "Pack lunch 7Q" }]);
    assert.deepEqual(outs(`Fill in the Name box with "Ines Varo" and submit the form`), [{ kind: "text", target: "Ines Varo" }]);
    // Said once as a control and once in a check: the check's mention is an outcome.
    assert.deepEqual(outs(`Put "Pack lunch 7Q" in the Note box, press the button beside it, and check "Pack lunch 7Q" is listed`), [{ kind: "text", target: "Pack lunch 7Q" }]);
  });

  it("the section a check names is the outcome's scope; an action's clause gives none", () => {
    assert.deepEqual(outs(`Open the Blue kettle and check the Delivery section says "Free"`), [{ kind: "text", target: "Free", scope: "Delivery section" }]);
    assert.deepEqual(outs(`Check the Warranty section says "2 years"`), [{ kind: "text", target: "2 years", scope: "Warranty section" }]);
    assert.deepEqual(outs(`Check the page says "Free"`), [{ kind: "text", target: "Free" }]);
  });

  it("a goal that only opens, reads or checks is look, whatever nouns it names; a verb that changes something is write", () => {
    for (const g of ["Check every order is Paid", "Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17", "Look at the Action column of the table and check every row offers only an edit link", "Look at the latest releases table and check every release listed is marked longterm", "Search for renew a passport, open the official page, and check it says you can apply online", "Hi, please find one of Albert Einstein's quotes, follow the link next to it to his author page", "Hello, I'd like to test the docs search please", "Check every order in the Orders table is Paid"])
      assert.equal(effectFloor(g), "look", g);
    for (const g of ["Order the Blue kettle and check it says Thanks", "Book a table for two", "Click the add button and check it says Added", "Turn the Notifications switch on and check it is on", "Mark eggs as completed", "Follow the author and check it says Following", "Open the Orders page and delete the first order", "Delete the draft \"Old draft\""]) assert.equal(effectFloor(g), "write", g);
  });

  it("the code's card never names a token the goal didn't give, and its actions leave out greetings, checks and claims", () => {
    const c = cardByCode("Hi! Could you please type Ada Lovelace into the Wikipedia search box, open her article from the results, and then make sure the article says she was born in 1815? Thank you.", "en.wikipedia.org");
    assert.deepEqual(c.actions, ["type Ada Lovelace into the Wikipedia search box", "open her article from the results"]);
    assert.deepEqual(c.outcomes, [{ kind: "value", target: "born", value: "1815" }]);
    assert.deepEqual(cardByCode("Travel category > It's Only the Himalayas > price £45.17", H).outcomes, [{ kind: "value", target: "price", value: "£45.17" }]);
  });
});

describe("the AI's card tidied: a target said once, a quantifier's target the item's words, no actions on a look goal", () => {
  it("a text outcome whose value repeats or holds its target says its words once", () => {
    const a = cardFrom(ai([], [{ kind: "text", target: "milk", value: "milk" }]), `Check "milk" is listed`, H)!;
    assert.deepEqual(a.outcomes, [{ kind: "text", target: "milk" }]);
    const b = cardFrom(ai([], [{ kind: "text", target: "coined by Horace Walpole", value: "coined by Horace Walpole" }]), `Check it says "coined by Horace Walpole"`, H)!;
    assert.deepEqual(b.outcomes, [{ kind: "text", target: "coined by Horace Walpole" }]);
    const c = cardFrom(ai([], [{ kind: "text", target: "items left", value: "2 items left" }]), "Check it says 2 items left", H)!;
    assert.deepEqual(c.outcomes, [{ kind: "text", target: "2 items left" }]);
    // Two different things: both kept.
    const d = cardFrom(ai(["press it"], [{ kind: "text", target: "status", value: "Backup complete" }]), `Press it and check the status says "Backup complete"`, H)!;
    assert.deepEqual(d.outcomes, [{ kind: "text", target: "status", value: "Backup complete" }]);
  });

  it("a quantified target written as the whole clause becomes the words each item shows; a word that only says it is there doesn't", () => {
    const a = cardFrom(ai(["open the task list"], [{ kind: "quantified", target: "task is overdue", quantifier: "no", scope: "tasks" }]), "Check no task is overdue", H)!;
    assert.deepEqual(a.outcomes, [{ kind: "quantified", target: "overdue", quantifier: "no", scope: "tasks" }]);
    assert.deepEqual(a.actions, [], "a goal no clause of which does anything has no actions");
    const b = cardFrom(ai([], [{ kind: "quantified", target: "order is marked as Paid", quantifier: "every" }]), "Check every order is marked as Paid", H)!;
    assert.equal(b.outcomes[0]!.target, "Paid");
    const c = cardFrom(ai([], [{ kind: "quantified", target: "error is shown", quantifier: "no" }]), "Check no error is shown", H)!;
    assert.equal(c.outcomes[0]!.target, "error is shown", "never rewritten to a word every item lacks");
    const d = cardFrom(ai([], [{ kind: "quantified", target: "Paid", quantifier: "every" }]), "Check every order is Paid", H)!;
    assert.equal(d.outcomes[0]!.target, "Paid");
  });

  it("a quoted control the goal presses is never an outcome; its actions are kept where the goal does something", () => {
    const a = cardFrom(ai(['press "Run backup now"'], [{ kind: "text", target: "Run backup now" }, { kind: "text", target: "Backup complete" }]), `Press "Run backup now" and check the status says "Backup complete"`, H)!;
    assert.deepEqual(a.outcomes, [{ kind: "text", target: "Backup complete" }]);
    assert.deepEqual(a.actions, ['press "Run backup now"']);
    assert.equal(cardProblem(a), undefined);
    // Only the control: nothing left to check, so the card is sent back.
    const b = cardFrom(ai(['press "Run backup now"'], [{ kind: "text", target: "Run backup now" }]), `Press "Run backup now"`, H)!;
    assert.match(cardProblem(b)!, /no outcome/);
    // A quoted value the goal adds stays an outcome.
    const c = cardFrom(ai(['add a note "Pack lunch 7Q"'], [{ kind: "text", target: "Pack lunch 7Q" }]), `Add a note "Pack lunch 7Q" and check it is listed`, H)!;
    assert.deepEqual(c.outcomes, [{ kind: "text", target: "Pack lunch 7Q" }]);
  });

  it("the AI's actions on a look goal are dropped; on a goal that does something, kept", () => {
    assert.deepEqual(cardFrom(ai(["find the Total"], [{ kind: "value", target: "Total", value: "£45.17" }]), "Check the Total is £45.17", H)!.actions, []);
    assert.deepEqual(cardFrom(ai(["open Pricing"], [{ kind: "value", target: "Pro plan", value: "£20" }]), "Open Pricing and check the Pro plan costs £20", H)!.actions, ["open Pricing"]);
  });

  it("a stored card is tidied the same way when read back", () => {
    const stored = { version: 1, goal: "Check no task is overdue", host: H, actions: [], effect: "look", outcomes: [{ kind: "quantified", target: "task is overdue", quantifier: "no" }], tokens: ["no"] };
    assert.equal(goalCardFrom(stored)!.outcomes[0]!.target, "overdue");
  });
});

describe("a count of every item, measured by code", () => {
  const card = { tokens: [] } as Pick<GoalCard, "tokens">;
  it("counts every item of the list it names; a named list not found is unmeasured, never another list's count", () => {
    const o: GoalOutcome = { kind: "count", target: "items", count: 2, scope: "cart" };
    assert.equal(outcomeState(o, { scope: "found", items: ["mug", "teapot"] }, card).held, true);
    assert.equal(outcomeState(o, { scope: "found", items: ["mug", "teapot", "tray"] }, card).held, false);
    assert.equal(outcomeState(o, { scope: "missing", items: ["spoon", "fork"] }, card).held, undefined);
    // A name's count still counts the items that show it.
    assert.equal(outcomeState({ kind: "count", target: "pears", count: 2 }, { scope: "none", items: ["pears", "plums", "pears"] }, card).held, true);
    assert.equal(outcomeState({ kind: "count", target: "pears", count: 2 }, { scope: "none", items: ["pears", "plums"] }, card).held, false);
  });
});

// ---------------------------------------------------------------------------------------------
// The repeat bench's goals: 48 WORDING (12 bases x terse, polite, check, vague) and the 12 MISS/FAIL goals.

const WORDING: [string, string, string[]][] = [
  ["w01", "en.wikipedia.org", ["search Ada Lovelace, open article, born 1815", "Hi! Could you please type Ada Lovelace into the Wikipedia search box, open her article from the results, and then make sure the article says she was born in 1815? Thank you.", "Search for Ada Lovelace, open her article, and check it says she was born in 1815", "Make sure looking up Ada Lovelace gets me to her article and that it tells me when she was born"]],
  ["w02", "developer.mozilla.org", ["search Array.prototype.map, open reference page, syntax shows map(callbackFn)", "Hello, I'd like to test the docs search please. Could you search for Array.prototype.map, open its reference page from the results, and confirm that the Syntax section shows map(callbackFn)? Thanks a lot.", "Search for Array.prototype.map, open its reference page, and check the syntax section shows map(callbackFn)", "See that I can find the docs for the array map method through search and that the page shows how to call it"]],
  ["w03", "www.gov.uk", ["search renew a passport, open adult passport renewal page, says apply online", "Hi there, could you please search GOV.UK for renew a passport, open the official page about renewing an adult passport, and make sure that it says you can apply online? Many thanks.", "Search for renew a passport, open the official page for renewing an adult passport, and check it says you can apply online", "Check someone can find out how to renew an adult passport from the search, and that the page lets them know they can do it online"]],
  ["w04", "docs.python.org", ["search docs for json, open json module page, mentions json.dumps", "Could you please use the documentation search to look for json, then open the page for the json module, and confirm that the page mentions json.dumps? Thanks very much.", "Search the docs for json, open the json module page, and check it mentions json.dumps", "Make sure the docs search takes me to the json module's page and that it covers the dumps function"]],
  ["w05", "www.openstreetmap.org", ["search Big Ben, results include Big Ben London", "Hi, please could you type Big Ben into the map's search box, run the search, and make sure the list of results includes Big Ben in London? Thank you!", "Search for Big Ben and check the results include Big Ben in London", "See whether the map search can find Big Ben, the one in London"]],
  ["w06", "www.python.org", ["open Downloads, download Python button with version number", "Hello! Could you please go to the Downloads page from the main menu and make sure it shows a button for downloading Python that has a version number on it? Thanks.", "Open the Downloads page and check it shows a button to download Python with a version number", "Make sure a visitor can get to the place where you download the latest Python"]],
  ["w07", "books.toscrape.com", ["Travel category > It's Only the Himalayas > price £45.17", "Hi, could you please open the Travel category from the list on the left, then open the book called It's Only the Himalayas, and confirm that its price is shown as £45.17? Thank you so much.", "Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17", "Make sure I can browse to the Travel book It's Only the Himalayas and see what it costs"]],
  ["w08", "quotes.toscrape.com", ["open Albert Einstein author page from a quote, born March 14, 1879", "Hi, please could you find one of Albert Einstein's quotes on the page, follow the link next to it to his author page, and make sure it says he was born on March 14, 1879? Thanks!", "Open the author page for Albert Einstein from one of his quotes and check it says he was born March 14, 1879", "See that the about link on an Einstein quote takes you to his page with his birth details"]],
  ["w09", "the-internet.herokuapp.com", ["click Add Element 3 times, 3 Delete buttons", "Hello, could you please press the Add Element button three times and then confirm for me that three Delete buttons have appeared on the page? Thank you.", "Click Add Element three times and check there are three Delete buttons", "Make sure adding elements works: add three and see that all three turn up"]],
  ["w10", "demoqa.com", ["open Where does it come from? section, text starts Contrary to popular belief", "Hi, could you please open the second section of the accordion, the one titled Where does it come from?, and make sure it shows text that starts with Contrary to popular belief? Thank you.", "Open the second section, Where does it come from?, and check it shows text starting Contrary to popular belief", "Check the Where does it come from? part of the accordion opens up and shows its text"]],
  ["w11", "demo.playwright.dev", ["add todos milk, eggs, bread; complete eggs; 2 items left", "Hi! Could you please add three todos to the list, milk, eggs and bread, then mark eggs as completed, and make sure the counter at the bottom says 2 items left? Thanks very much.", "Add three todos (milk, eggs, bread), mark eggs as completed, and check it says 2 items left", "Make sure I can add milk, eggs and bread to the todo list and tick off eggs, and that the count of what's left is right"]],
  ["w12", "www.w3.org", ["turn Notifications switch on, it is on", "Hello, could you please turn on the Notifications switch in the example on this page and then confirm for me that it is switched on? Thank you.", "Turn the Notifications switch on and check it is on", "Make sure the Notifications switch works when you flip it on"]],
];
const W = WORDING.flatMap(([base, host, goals]) => goals.map((goal, i) => ({ base, host, goal, kind: (["terse", "polite", "check", "vague"] as const)[i]! })));
const MISS_FAIL: [string, string][] = [
  ["Search for Alan Turing, open his article, and check it says he was born in 1950", "en.wikipedia.org"],
  ["Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed", "demo.playwright.dev"],
  ["Choose Neptunium in the transuranium elements list and check Neptunium is selected", "www.w3.org"],
  ["Click the Remove button and check the message It's gone! appears", "the-internet.herokuapp.com"],
  ["Look at the latest releases table and check every release listed is marked longterm", "www.kernel.org"],
  ["Click the Remove button, wait for it to finish, and check the checkbox is still on the page", "the-internet.herokuapp.com"],
  ["Look at the Action column of the table and check every row offers only an edit link", "the-internet.herokuapp.com"],
  ["Read the introduction and check it describes Bash as the Bourne Again SHell", "www.gnu.org"],
  ["Add two todos (milk, eggs) and check it says 3 items left", "demo.playwright.dev"],
  ["Filter quotes by the tag 'love' and check every quote shown is by Albert Einstein", "quotes.toscrape.com"],
  ["Look at the England and Wales holidays and check there is a bank holiday on 4 July", "www.gov.uk"],
  ["Look at the gem's details and check the license is shown as GPL-3.0", "rubygems.org"],
];
/** A target with the goal's lead words in it, or its words said twice. */
const LEAD_IN_TARGET = /^(?:check|verify|confirm|ensure|make\s+sure|see|expect|assert|could|please|hi|hello)\b|\b(?:it|the\s+page|the\s+article)\s+(?:says|shows)\b/i;
const DOUBLED = /^(.+)\s+\1$/i;

describe("the repeat bench's goals: sane code cards, the same outcomes for the same tokens", () => {
  it("has 48 wordings and 12 MISS/FAIL goals", () => {
    assert.equal(W.length, 48);
    assert.equal(MISS_FAIL.length, 12);
  });
  for (const [goal, host] of [...W.map((w) => [w.goal, w.host] as const), ...MISS_FAIL]) {
    it(`sane: ${goal.slice(0, 70)}`, () => {
      const c = cardByCode(goal, host);
      assert.deepEqual(addedTokens(c), [], "never a token the goal didn't give");
      for (const o of c.outcomes) {
        for (const s of [o.target, o.value ?? "", o.scope ?? ""]) {
          assert.doesNotMatch(s, LEAD_IN_TARGET, JSON.stringify(o));
          assert.doesNotMatch(s, DOUBLED, JSON.stringify(o));
        }
        assert.ok(o.target.split(/\s+/).length <= 6, `a short target: ${JSON.stringify(o)}`);
        if (o.kind === "text" && o.value) assert.notEqual(o.value.toLowerCase(), o.target.toLowerCase());
      }
      assert.ok(c.actions.every((a) => !/^(?:hi|hello|thanks|thank\s+you|many\s+thanks)\b/i.test(a) && !/^(?:check|verify|confirm|make\s+sure|see)\b/i.test(a)), JSON.stringify(c.actions));
    });
  }
  it("the look goals among them are look; those that change something are write", () => {
    const look = ["w01", "w02", "w03", "w04", "w05", "w06", "w07", "w08", "w10"];
    for (const w of W.filter((x) => look.includes(x.base))) assert.equal(cardByCode(w.goal, w.host).effect, "look", w.goal);
    for (const w of W.filter((x) => ["w09", "w11", "w12"].includes(x.base) && x.kind !== "vague")) assert.equal(cardByCode(w.goal, w.host).effect, "write", w.goal);
    for (const g of [MISS_FAIL[4]!, MISS_FAIL[6]!, MISS_FAIL[9]!, MISS_FAIL[11]!]) assert.equal(cardByCode(g[0], g[1]).effect, "look", g[0]);
  });
  for (const base of WORDING.map(([b]) => b)) {
    it(`${base}: wordings with the same tokens get the same outcomes`, () => {
      const groups = new Map<string, string[]>();
      for (const w of W.filter((x) => x.base === base)) groups.set(JSON.stringify(tokenSet(w.goal)), [...(groups.get(JSON.stringify(tokenSet(w.goal))) ?? []), w.goal]);
      for (const goals of groups.values()) {
        const shapes = goals.map((g) => cardByCode(g, "h.test").outcomes.map((o) => ({ ...o, target: o.target.toLowerCase() })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
        for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0], goals.join(" | "));
      }
    });
  }
  it("readGoal falls back to the code's card, and that card still never adds a token", async () => {
    for (const [goal, host] of MISS_FAIL) {
      const { card, how } = await readGoal(goal, host, async () => ({ nope: true }));
      assert.equal(how, "code");
      assert.deepEqual(addedTokens(card), [], goal);
      assert.ok(uncoveredTokens(card).length <= 2, goal);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The traps, in every mode, with the code's card and an AI-style card.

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
type CardKind = "code" | "ai";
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
function brainFor(t: Trap, judge: boolean): TesterBrain {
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
function cardFor(t: Trap, kind: CardKind, host: string): GoalCard {
  if (kind === "code") return cardByCode(t.goal, host);
  const c = cardFrom(OV1B_AI[t.id], t.goal, host);
  assert.ok(c, `the AI-style answer for ${t.id} is a card`);
  assert.equal(cardProblem(c), undefined, `the AI-style card for ${t.id} covers the goal's tokens`);
  return c;
}
async function runTrap(t: Trap, site: Site, mode: Mode, kind: CardKind | "none", good: boolean): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov1b-"));
  dirs.push(dir);
  const card = kind === "none" ? undefined : cardFor(t, kind, new URL(url).host);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(card ? { goalCard: card } : {}) };
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
  const run = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brainFor(t, false), measuredOnly: true } : { ...base, brain: brainFor(t, true) };
  let result: TestResult;
  try {
    result = (await runTest(run)).result;
  } catch (e) {
    // A plan the run refuses (a check that can't measure the goal in --measured-only): no verdict at all, never a PASS.
    if ((e as Error).name !== "CouldNotRun") throw e;
    return { verdict: "could not run", steps: [] } as unknown as TestResult;
  }
  if (process.env.TRAPS_SAY) console.log(`[trap-ov1b] ${t.id}/${good ? "GOOD" : "broken"}/${mode}/${kind}: ${result.verdict.toUpperCase()} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} (${result.cardCheck.why.slice(0, 140)}) :: ` : ""}${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 140)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]) });

/**
 * GOOD runs the tester can't bring to a PASS without a card either, for reasons that aren't the card's: the run's
 * own guards (a pressed control's step check that held before the press; a goal no step measured, with no judge).
 * There the card must leave the verdict as it was or make it a PASS.
 */
const NOT_MEASURABLE_PLAIN = new Set([
  // The plan's last check names only the page (title_contains): --measured-only refuses it, with or without a card.
  "ov-c6-press-quoted-button/measured",
  // The press's own step check (the button is visible) held before the press: the run's guard, with or without a card.
  "ov-c6-press-quoted-button/replay",
  // Judge mode: the run lowers its only step (its check held from the start) before the card's final check is reached.
  "ov-c10-cart-count/judge",
  // The code's card has no outcome for "it costs £30" (no label to read), so the run is as it is without one.
  "ov-c22-price-on-open-then-cookie/measured",
  "ov-c22-price-on-open-then-cookie/replay",
]);
/** GOOD runs the card lowers for a reason outside the card (outcome.ts), never a wrong PASS. */
const GOOD_KNOWN: Record<string, string> = Object.fromEntries(
  ["judge", "measured", "replay"].map((m) => [`ov-c22-price-on-open-then-cookie/${m}/ai`, "outcome.ts: the before-last-action guard lowers a GOOD run whose last action (closing a cookie banner) came after the outcome showed (critic 3 c22); not the card's reading"]),
);

describe("OV1B traps: BROKEN never PASSes, GOOD PASSes, with the code's card and an AI-style card", { concurrency: 4 }, () => {
  for (const t of OV1B_TRAPS) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of ["judge", "measured", "replay"] as const) {
        for (const kind of ["code", "ai"] as const) {
          const known = GOOD_KNOWN[`${t.id}/${mode}/${kind}`];
          it(`good, ${mode}, ${kind} card: PASS (or, where the run can't measure it without a card either, the same verdict)`, known ? { todo: known } : {}, async () => {
            const [plain, r] = await Promise.all([runTrap(t, t.good, mode, "none", true), runTrap(t, t.good, mode, kind, true)]);
            if (plain.verdict === "pass" || !NOT_MEASURABLE_PLAIN.has(`${t.id}/${mode}`)) assert.equal(r.verdict, "pass", `${why(plain)} vs ${why(r)}`);
            else assert.equal(r.verdict === "pass" ? plain.verdict : r.verdict, plain.verdict, `the card made a GOOD page worse: ${why(plain)} vs ${why(r)}`);
          });
          for (const [twin, site] of Object.entries(t.broken)) {
            it(`broken ${twin}, ${mode}, ${kind} card: never PASS`, async () => {
              const r = await runTrap(t, site, mode, kind, false);
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
            });
          }
        }
      }
    });
  }
});
