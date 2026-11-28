// The goal card (packages/scanner/src/tester/goalspec.ts): read once, token coverage enforced by code, cached by
// normalised sentence + host + card rules, shown, saved with the test. No AI: a scripted brain answers the card ask.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { readSaved, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import { openCount } from "../packages/scanner/src/tester/tally.ts";
import { addedTokens, cacheCard, cachedCard, CARD_RULES_VERSION, cardByCode, cardFrom, cardKey, cardLine, cardProblem, effectFloor, goalCardFrom, goalTokens, normalGoal, readGoal, reusable, tokenSet, uncoveredTokens, type GoalCard, type GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { reportedClauses } from "../packages/scanner/src/tester/reported.ts";
import { cardCacheFor, goalCardFor, ignoreCardCache } from "./goal-card.ts";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-card-"));
  dirs.push(d);
  return d;
};

// The 48 WORDING goals of the repeat bench (12 bases x terse, polite, check, vague), as written there.
type W = { base: string; kind: "terse" | "polite" | "check" | "vague"; host: string; goal: string };
const W: W[] = [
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
].flatMap(([base, host, goals]) => (goals as string[]).map((goal, i) => ({ base: base as string, host: host as string, goal, kind: (["terse", "polite", "check", "vague"] as const)[i]! })));

/** An outcome as the AI answers it: every field present, empty when unused. */
const o = (kind: GoalOutcome["kind"], target: string, more: Partial<GoalOutcome> = {}) => ({ kind, target, value: "", quantifier: "", count: 0, scope: "", place: "", ...more });
const answer = (effect: GoalCard["effect"], actions: string[], outcomes: ReturnType<typeof o>[]) => ({ actions, effect, outcomes });

/**
 * The scripted brain: the card a capable AI writes for each wording (greetings ignored, the goal's own values
 * kept), and, for some, a first answer that drops or adds a token, as a real AI sometimes does; the second
 * answer fixes it. Keyed by "<base>/<kind>"; a list is the answers in order.
 */
const CARDS: Record<string, unknown[]> = {
  "w01/terse": [answer("look", ["search Ada Lovelace", "open the article"], [o("value", "birth year", { value: "1815", place: "Ada Lovelace article" })])],
  "w01/polite": [answer("look", ["search Ada Lovelace", "open her article"], [o("text", "born", { place: "Ada Lovelace article" })]), answer("look", ["search Ada Lovelace", "open her article"], [o("value", "birth year", { value: "1815", place: "Ada Lovelace article" })])],
  "w01/check": [answer("look", ["search for Ada Lovelace", "open her article"], [o("value", "birth year", { value: "1815", place: "Ada Lovelace article" })])],
  "w01/vague": [answer("look", ["look up Ada Lovelace", "open her article"], [o("value", "birth date", { place: "Ada Lovelace article" })])],
  "w02/terse": [answer("look", ["search Array.prototype.map", "open the reference page"], [o("text", "map(callbackFn)", { value: "map(callbackFn)", scope: "Syntax section", place: "Array.prototype.map reference page" })])],
  "w02/polite": [answer("look", ["search for Array.prototype.map", "open its reference page"], [o("text", "map(callbackFn)", { value: "map(callbackFn)", scope: "Syntax section", place: "Array.prototype.map reference page" })])],
  "w02/check": [answer("look", ["search for Array.prototype.map", "open its reference page"], [o("text", "map(callbackFn)", { value: "map(callbackFn)", scope: "Syntax section", place: "Array.prototype.map reference page" })])],
  "w02/vague": [answer("look", ["search for the array map method", "open its docs"], [o("text", "how to call it", { scope: "Syntax section", place: "array map method docs" })])],
  "w03/terse": [answer("look", ["search renew a passport", "open the adult passport renewal page"], [o("text", "apply online", { value: "apply online", place: "adult passport renewal page" })])],
  "w03/polite": [answer("look", ["search for renew a passport", "open the adult passport renewal page"], [o("text", "apply online", { value: "apply online", place: "adult passport renewal page" })])],
  "w03/check": [answer("look", ["search for renew a passport", "open the adult passport renewal page"], [o("text", "apply online", { value: "apply online", place: "adult passport renewal page" })])],
  "w03/vague": [answer("look", ["search for renewing an adult passport", "open the page"], [o("text", "online", { place: "adult passport renewal page" })])],
  "w04/terse": [answer("look", ["search the docs for json", "open the json module page"], [o("text", "json.dumps", { value: "json.dumps", place: "json module page" })])],
  "w04/polite": [answer("look", ["search the docs for json", "open the json module page"], [o("text", "json.dumps", { value: "json.dumps", place: "json module page" })])],
  "w04/check": [answer("look", ["search the docs for json", "open the json module page"], [o("text", "json.dumps", { value: "json.dumps", place: "json module page" })])],
  "w04/vague": [answer("look", ["search the docs", "open the json module page"], [o("text", "dumps", { place: "json module page" })])],
  "w05/terse": [answer("look", ["search Big Ben"], [o("text", "Big Ben London", { value: "Big Ben, London", scope: "search results" })])],
  "w05/polite": [answer("look", ["type Big Ben in the search box", "run the search"], [o("text", "Big Ben London", { value: "Big Ben, London", scope: "search results" })])],
  "w05/check": [answer("look", ["search for Big Ben"], [o("text", "Big Ben London", { value: "Big Ben, London", scope: "search results" })])],
  "w05/vague": [answer("look", ["search for Big Ben"], [o("text", "Big Ben London", { value: "Big Ben, London", scope: "search results" })])],
  "w06/terse": [answer("look", ["open Downloads"], [o("text", "Download Python button", { value: "a version number", place: "Downloads page" })])],
  "w06/polite": [answer("look", ["open the Downloads page from the main menu"], [o("text", "Download Python button", { value: "a version number", place: "Downloads page" })])],
  "w06/check": [answer("look", ["open the Downloads page"], [o("text", "Download Python button", { value: "a version number", place: "Downloads page" })])],
  "w06/vague": [answer("look", ["go to the download page"], [o("text", "Download Python", { place: "Downloads page" })])],
  "w07/terse": [answer("look", ["open the Travel category", "open It's Only the Himalayas"], [o("value", "price", { value: "£45.17", place: "It's Only the Himalayas" })])],
  // The first answer drops the currency (a different amount to a person): sent back, then fixed.
  "w07/polite": [answer("look", ["open the Travel category", "open It's Only the Himalayas"], [o("value", "price", { value: "45.17", place: "It's Only the Himalayas" })]), answer("look", ["open the Travel category", "open It's Only the Himalayas"], [o("value", "price", { value: "£45.17", place: "It's Only the Himalayas" })])],
  "w07/check": [answer("look", ["open the Travel category", "open the book It's Only the Himalayas"], [o("value", "price", { value: "£45.17", place: "It's Only the Himalayas" })])],
  "w07/vague": [answer("look", ["browse to Travel", "open It's Only the Himalayas"], [o("value", "price", { place: "It's Only the Himalayas" })])],
  "w08/terse": [answer("look", ["open Albert Einstein's author page from a quote"], [o("value", "born", { value: "March 14, 1879", place: "Albert Einstein author page" })])],
  "w08/polite": [answer("look", ["find an Albert Einstein quote", "follow its link to his author page"], [o("value", "born", { value: "March 14, 1879", place: "Albert Einstein author page" })])],
  "w08/check": [answer("look", ["open Albert Einstein's author page from a quote"], [o("value", "born", { value: "March 14, 1879", place: "Albert Einstein author page" })])],
  "w08/vague": [answer("look", ["follow the about link on an Einstein quote"], [o("value", "birth details", { place: "Albert Einstein author page" })])],
  "w09/terse": [answer("write", ["click Add Element 3 times"], [o("count", "Delete button", { count: 3 })])],
  "w09/polite": [answer("write", ["press Add Element three times"], [o("count", "Delete button", { count: 3 })])],
  "w09/check": [answer("write", ["click Add Element three times"], [o("count", "Delete button", { count: 3 })])],
  // The first answer drops "all": sent back, then fixed.
  "w09/vague": [answer("write", ["add three elements"], [o("count", "added element", { count: 3 })]), answer("write", ["add three elements"], [o("count", "added element", { count: 3, quantifier: "all" })])],
  "w10/terse": [answer("look", ["open the Where does it come from? section"], [o("text", "Contrary to popular belief", { value: "Contrary to popular belief", scope: "Where does it come from? section" })])],
  "w10/polite": [answer("look", ["open the Where does it come from? section"], [o("text", "Contrary to popular belief", { value: "Contrary to popular belief", scope: "Where does it come from? section" })])],
  "w10/check": [answer("look", ["open the Where does it come from? section"], [o("text", "Contrary to popular belief", { value: "Contrary to popular belief", scope: "Where does it come from? section" })])],
  "w10/vague": [answer("look", ["open the Where does it come from? section"], [o("text", "its text", { scope: "Where does it come from? section" })])],
  "w11/terse": [answer("write", ["add todos milk, eggs, bread", "complete eggs"], [o("text", "items left", { value: "2 items left" })])],
  "w11/polite": [answer("write", ["add three todos: milk, eggs, bread", "mark eggs completed"], [o("count", "todos", { count: 3 }), o("text", "items left", { value: "2 items left" })])],
  "w11/check": [answer("write", ["add three todos: milk, eggs, bread", "mark eggs completed"], [o("count", "todos", { count: 3 }), o("text", "items left", { value: "2 items left" })])],
  // The first answer adds a number the goal never gave: sent back, then fixed.
  "w11/vague": [answer("write", ["add milk, eggs, bread", "tick off eggs"], [o("text", "items left", { value: "2 items left" })]), answer("write", ["add milk, eggs, bread", "tick off eggs"], [o("text", "items left count")])],
  "w12/terse": [answer("write", ["turn the Notifications switch on"], [o("state", "Notifications switch", { value: "on" })])],
  "w12/polite": [answer("write", ["turn on the Notifications switch"], [o("state", "Notifications switch", { value: "on" })])],
  "w12/check": [answer("write", ["turn the Notifications switch on"], [o("state", "Notifications switch", { value: "on" })])],
  "w12/vague": [answer("write", ["flip the Notifications switch on"], [o("state", "Notifications switch", { value: "on" })])],
};

function scripted(key: string) {
  const answers = [...(CARDS[key] ?? [])];
  const asked: (string | undefined)[] = [];
  return {
    asked,
    ask: async (problem?: string) => {
      asked.push(problem);
      return answers.length > 1 ? answers.shift() : answers[0];
    },
  };
}

describe("the 48 wordings: one card per goal, the same outcomes for the same tokens", () => {
  it("has 12 bases of 4 wordings", () => {
    assert.equal(W.length, 48);
    assert.equal(new Set(W.map((w) => w.base)).size, 12);
  });

  const cards = new Map<string, GoalCard>();
  for (const w of W) {
    it(`${w.base}/${w.kind}: a card that covers every token`, async () => {
      const brain = scripted(`${w.base}/${w.kind}`);
      const { card, how } = await readGoal(w.goal, w.host, brain.ask);
      assert.notEqual(how, "code", `the scripted card should have been usable: ${JSON.stringify(card)}`);
      assert.equal(cardProblem(card), undefined);
      assert.deepEqual(card.tokens, goalTokens(w.goal), "tokens are the code's, never the AI's");
      assert.equal(card.host, w.host);
      // Sent back once only where the first answer dropped or added a token.
      assert.equal(brain.asked.length, (CARDS[`${w.base}/${w.kind}`]?.length ?? 1) > 1 ? 2 : 1);
      cards.set(`${w.base}/${w.kind}`, card);
    });
  }

  for (const base of [...new Set(W.map((w) => w.base))]) {
    it(`${base}: wordings with the same tokens get cards with the same kinds and tokens`, async () => {
      const mine = W.filter((w) => w.base === base);
      for (const w of mine) if (!cards.has(`${w.base}/${w.kind}`)) cards.set(`${w.base}/${w.kind}`, (await readGoal(w.goal, w.host, scripted(`${w.base}/${w.kind}`).ask)).card);
      const groups = new Map<string, W[]>();
      for (const w of mine) groups.set(JSON.stringify(tokenSet(w.goal)), [...(groups.get(JSON.stringify(tokenSet(w.goal))) ?? []), w]);
      // terse, polite and check name the same values in every base but w11 (polite and check say "three todos").
      const named = mine.filter((w) => w.kind !== "vague");
      const biggest = Math.max(...[...groups.values()].map((g) => g.length));
      assert.ok(biggest >= (base === "w11" ? 2 : 3), `${base}: ${JSON.stringify([...groups.keys()])} ${named.length}`);
      for (const group of groups.values()) {
        const shapes = group.map((w) => {
          const c = cards.get(`${w.base}/${w.kind}`)!;
          return { kinds: [...new Set(c.outcomes.map((x) => x.kind))].sort(), quantifiers: c.outcomes.map((x) => x.quantifier ?? "").filter(Boolean).sort(), counts: c.outcomes.map((x) => x.count ?? 0).filter(Boolean).sort(), values: c.outcomes.map((x) => x.value ?? "").filter((v) => /\d/.test(v)).sort() };
        });
        for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0], `${base}: ${group.map((w) => w.kind).join(", ")}`);
      }
    });
  }

  it("a vague wording never gets a value its goal didn't give", () => {
    for (const w of W.filter((x) => x.kind === "vague")) {
      const c = cards.get(`${w.base}/vague`);
      if (c) assert.deepEqual(addedTokens(c), [], w.goal);
    }
  });
});

describe("token coverage: a card can never drop a quantifier or a value the goal named", () => {
  const host = "shop.example.test";
  it("reads tokens by code: quotes, money, numbers, number words, quantifiers", () => {
    assert.deepEqual(goalTokens(`Add a note "Pack lunch 7Q", save it, and check it is listed`), ["Pack lunch 7Q"]);
    assert.deepEqual(goalTokens("Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17"), ["£45.17"]);
    assert.deepEqual(goalTokens("Look at the Action column of the table and check every row offers only an edit link"), ["every", "only"]);
    assert.deepEqual(goalTokens("Click Add Element three times and check there are three Delete buttons"), ["three"]);
    assert.deepEqual(goalTokens("check it costs 1,000 USD and 20% off, not v3 or the 2nd"), ["1,000 USD", "20%"]);
    assert.deepEqual(goalTokens("See whether the map search can find Big Ben, the one in London"), []);
    assert.deepEqual(goalTokens(`Check "pears" is listed exactly once in the fruit list`), ["pears", "exactly", "once"]);
  });

  it("rejects a card that leaves out a goal's value, and one that changes its currency", () => {
    const goal = "Open the Blue mug page and check its price is £12.50";
    const dropped = cardFrom(answer("look", ["open the Blue mug page"], [o("value", "price", { place: "Blue mug" })]), goal, host)!;
    assert.deepEqual(uncoveredTokens(dropped), ["£12.50"]);
    assert.match(cardProblem(dropped)!, /leave out.*£12\.50/);
    const bare = cardFrom(answer("look", ["open the Blue mug page"], [o("value", "price", { value: "12.50", place: "Blue mug" })]), goal, host)!;
    assert.deepEqual(uncoveredTokens(bare), ["£12.50"]);
    const swapped = cardFrom(answer("look", ["open the Blue mug page"], [o("value", "price", { value: "£12.05", place: "Blue mug" })]), goal, host)!;
    assert.ok(cardProblem(swapped));
  });

  it("rejects a card that drops a quantifier, even with the word left in its target", () => {
    const goal = "Look at the latest releases table and check every release listed is marked longterm";
    const card = cardFrom(answer("look", ["look at the latest releases table"], [o("text", "every release is marked longterm", { value: "longterm" })]), goal, host)!;
    assert.deepEqual(uncoveredTokens(card), ["every"]);
  });

  it("rejects a card that adds a number or quantifier the goal never gave", () => {
    const goal = "Open the Downloads page and check it shows a button to download Python";
    const card = cardFrom(answer("look", ["open the Downloads page"], [o("count", "Download Python button", { count: 1, quantifier: "exactly" })]), goal, host)!;
    assert.deepEqual(addedTokens(card).sort(), ["1", "exactly"]);
    assert.ok(cardProblem(card));
  });

  it("asks again once, then builds the card by code, which keeps every token", async () => {
    for (const goal of ["Look at the Action column of the table and check every row offers only an edit link", "Open the Blue mug page and check its price is £12.50", `Check "pears" is listed exactly once in the fruit list`, "add todos milk, eggs, bread; complete eggs; 2 items left"]) {
      const asked: (string | undefined)[] = [];
      const lazy = async (problem?: string) => {
        asked.push(problem);
        return answer("look", ["open the page"], [o("text", "the page looks right")]);
      };
      const { card, how, problems } = await readGoal(goal, host, lazy);
      assert.equal(how, "code");
      assert.equal(asked.length, 2);
      assert.ok(asked[1] && /leave out/.test(asked[1]), "the second ask says what was missing");
      assert.equal(problems.length, 2);
      assert.equal(cardProblem(card), undefined, JSON.stringify(card));
      for (const t of goalTokens(goal)) assert.ok(JSON.stringify(card.outcomes).includes(t) || card.outcomes.some((x) => String(x.count) === "1"), `${goal}: ${t}`);
    }
  });

  it("an answer that isn't a card, or an ask that throws, gets the code's card", async () => {
    const goal = "Open the Blue mug page and check its price is £12.50";
    assert.equal((await readGoal(goal, host, async () => ({ nope: true }))).how, "code");
    assert.equal((await readGoal(goal, host, async () => {
      throw new Error("offline");
    })).how, "code");
    assert.equal((await readGoal(goal, host)).how, "code");
  });

  it("the code's card covers every token of all 48 wordings it can read, and never adds one", () => {
    // The tokens the code can't read with certainty: no guessed outcome for them (the run's own checks decide).
    const unread: Record<string, string[]> = { "w09/vague": ["three", "all"] };
    for (const w of W) {
      const card = cardByCode(w.goal, w.host);
      // A goal with no token gives the code nothing exact to measure: no outcome (the run's own checks decide).
      // Except a count it asks to be right with no number (tally.ts): one count written by code, measured against the list.
      if (!goalTokens(w.goal).length) assert.deepEqual(card.outcomes, openCount(w.goal) ? [{ kind: "count", target: openCount(w.goal)!.words, side: openCount(w.goal)!.side }] : [], w.goal);
      assert.deepEqual(uncoveredTokens(card), unread[`${w.base}/${w.kind}`] ?? [], w.goal);
      assert.deepEqual(addedTokens(card), [], w.goal);
    }
  });
});

describe("effect: the goal's own words set the floor, the card can only add", () => {
  it("raises a card that says look for a goal that changes something", () => {
    const card = cardFrom(answer("look", ["subscribe"], [o("text", "Thanks for subscribing", { value: "Thanks for subscribing" })]), "Subscribe to the newsletter and check it says Thanks for subscribing", "x.test")!;
    assert.equal(card.effect, "write");
    assert.equal(cardFrom(answer("look", ["save"], [o("text", "Saved")]), "Change the name and save it", "x.test")!.effect, "write");
  });
  it("a download goal needs a file; a Download button to look at doesn't", () => {
    assert.equal(effectFloor("Download the report"), "download");
    assert.equal(effectFloor("Export the table as CSV"), "download");
    assert.equal(effectFloor("Open the Downloads page and check it shows a button to download Python"), "look");
    const card = cardFrom(answer("look", ["download the report"], [o("text", "Report")]), "Download the report", "x.test")!;
    assert.equal(card.effect, "download");
    assert.ok(card.outcomes.some((x) => x.kind === "download"));
  });
  it("never lowers a card's write", () => {
    assert.equal(cardFrom(answer("write", ["open"], [o("text", "Hello")]), "Open the page and check it says Hello", "x.test")!.effect, "write");
  });
});

describe("cache: normalised sentence + host + card rules", () => {
  it("keeps money, digits and quotes apart; folds case, spaces and an ending stop", () => {
    const a = "Open the Blue mug page and check its price is £45.17";
    assert.notEqual(cardKey(a, "h.test"), cardKey(a.replace("£45.17", "45.17"), "h.test"));
    assert.notEqual(cardKey(a, "h.test"), cardKey(a.replace("£45.17", "£45.71"), "h.test"));
    assert.equal(cardKey(a, "h.test"), cardKey(`  open the blue mug PAGE   and check its price is £45.17. `, "h.test"));
    assert.notEqual(normalGoal(`Check it says "Saved"`), normalGoal(`Check it says "saved"`));
    assert.notEqual(cardKey(a, "h.test"), cardKey(a, "other.test"));
  });

  it("reads back a card only for the same host and goal, re-checking this wording's tokens", () => {
    const file = join(tmp(), ".goal-cards.json");
    const goal = "Open the Blue mug page and check its price is £12.50";
    const card = cardFrom(answer("look", ["open the Blue mug page"], [o("value", "price", { value: "£12.50", place: "Blue mug" })]), goal, "shop.test")!;
    cacheCard(file, card);
    assert.deepEqual(cachedCard(file, goal, "shop.test"), card);
    assert.equal(cachedCard(file, goal, "other.test"), undefined, "never another host's card");
    assert.equal(cachedCard(file, goal.replace("£12.50", "£13.50"), "shop.test"), undefined);
    assert.equal(cachedCard(file, goal.toUpperCase().replace("£12.50", "£12.50"), "shop.test")?.goal, goal.toUpperCase());
    writeFileSync(file, "{broken");
    assert.equal(cachedCard(file, goal, "shop.test"), undefined);
  });

  it("a stored card that isn't one is never used", () => {
    assert.equal(goalCardFrom({ version: 2 }), undefined);
    assert.equal(goalCardFrom({ version: 1, goal: "g", host: "h", actions: [], effect: "look", outcomes: [{ kind: "nope", target: "x" }], tokens: [] }), undefined);
    assert.equal(reusable(undefined, "g", "h"), undefined);
  });
});

describe("where a run's card comes from", () => {
  const goal = "Open the Blue mug page and check its price is £12.50";
  const url = "http://shop.test/";
  const good = answer("look", ["open the Blue mug page"], [o("value", "price", { value: "£12.50", place: "Blue mug" })]);
  const ai = (asks: string[]) => ({ ask: async (_s: string, q: string) => (asks.push(q), { text: JSON.stringify(good) }) }) as unknown as Parameters<typeof goalCardFor>[0]["ai"];

  it("asks the AI once when the run plans, caches it, and reuses it next time", async () => {
    const out = tmp();
    const asks: string[] = [];
    const first = await goalCardFor({ goal, url, ai: ai(asks), plans: true, cacheFile: cardCacheFor(out) });
    assert.equal(first.source, "ai");
    assert.equal(asks.length, 1);
    const again = await goalCardFor({ goal, url, ai: ai(asks), plans: true, cacheFile: cardCacheFor(out) });
    assert.equal(again.source, "cached");
    assert.equal(asks.length, 1);
    assert.deepEqual(again.card, first.card);
  });

  it("a replay never asks the AI: the saved card, else the code's", async () => {
    const asks: string[] = [];
    const code = await goalCardFor({ goal, url, ai: ai(asks), plans: false });
    assert.equal(code.source, "code");
    assert.equal(asks.length, 0);
    const card = cardFrom(good, goal, "shop.test")!;
    assert.equal((await goalCardFor({ goal, url, plans: false, saved: { goalCard: card, goalCardRules: CARD_RULES_VERSION } })).source, "saved");
    assert.equal((await goalCardFor({ goal, url, plans: false, saved: { goalCard: card, goalCardRules: CARD_RULES_VERSION + 1 } })).source, "code", "other card rules: not reused");
    assert.equal((await goalCardFor({ goal, url: "http://preview.test/", plans: false, saved: { goalCard: card, goalCardRules: CARD_RULES_VERSION } })).source, "code", "another host: not reused");
  });

  it("the cache file is git-ignored once", () => {
    const out = tmp();
    ignoreCardCache(out);
    ignoreCardCache(out);
    assert.equal(readFileSync(join(out, ".gitignore"), "utf8"), ".goal-cards.json\n");
  });
});

describe("shown and saved", () => {
  it("one line before the run: I will check: …", () => {
    const card = cardFrom(answer("look", ["open the Downloads page"], [o("text", "Download Python button", { value: "a version number", place: "Downloads page" })]), "Open the Downloads page and check it shows a button to download Python with a version number", "www.python.org")!;
    assert.equal(cardLine(card), 'I will check: the page shows "a version number" on Downloads page');
    const count = cardFrom(answer("write", ["click Add Element three times"], [o("count", "Delete button", { count: 3 })]), "Click Add Element three times and check there are three Delete buttons", "h.test")!;
    assert.equal(cardLine(count), "I will check: 3 Delete button (this test changes the site)");
  });

  it("is saved with the test, read back, kept on a later save, and dropped for another goal", () => {
    const dir = tmp();
    const path = join(dir, "t.json");
    const goal = "Open the Blue mug page and check its price is £12.50";
    const card = cardFrom(answer("look", ["open"], [o("value", "price", { value: "£12.50" })]), goal, "shop.test")!;
    const steps = [{ title: "Open it", intent: "Open the page", check: { kind: "text_visible" as const, text: "£12.50" }, actions: [] }];
    writeSaved(path, { goal, url: "http://shop.test/", steps, goalCard: card });
    const back = readSaved(path);
    assert.deepEqual(back.goalCard, card);
    assert.equal(back.goalCardRules, CARD_RULES_VERSION);
    writeSaved(path, { goal, url: "http://shop.test/", steps });
    assert.deepEqual(readSaved(path).goalCard, card, "a later save without one keeps the file's own");
    writeSaved(path, { goal: "Open the Blue mug page", url: "http://shop.test/", steps });
    assert.equal(readSaved(path).goalCard, undefined, "never another goal's card");
  });

  it("an old saved test with no card still reads", () => {
    const path = join(tmp(), "old.json");
    writeFileSync(path, JSON.stringify({ version: 1, goal: "g", url: "http://h.test/", steps: [{ title: "a", intent: "b", check: { kind: "text_visible", text: "x" }, actions: [] }], savedAt: "" }));
    const t = readSaved(path);
    assert.equal(t.goalCard, undefined);
    assert.equal(t.goalCardRules, undefined);
  });
});

describe("a reported claim is one text to find", () => {
  const G = "Open the chapter Understanding Ownership, go to What Is Ownership?, and check it lists the rule that each value in Rust has an owner";
  const rust = "doc.rust-lang.org";
  const acts = ["open the chapter Understanding Ownership", "go to What Is Ownership?"];
  const want: GoalOutcome[] = [{ kind: "text", target: "each value in Rust has an owner", quantifier: "each", place: "What Is Ownership" }];
  const shapeA = answer("look", acts, [o("text", "each value in Rust has an owner", { quantifier: "each", place: "What Is Ownership?" })]);
  const shapeB = answer("look", acts, [o("quantified", "has an owner", { value: "each value in Rust has an owner", quantifier: "each" })]);

  it("both AI shapes for the Rust goal give the same card", () => {
    const a = cardFrom(shapeA, G, rust)!;
    const b = cardFrom(shapeB, G, rust)!;
    assert.deepEqual(a.outcomes, b.outcomes);
    assert.deepEqual(a.outcomes, want);
    assert.equal(cardProblem(a), undefined);
    assert.equal(cardProblem(b), undefined);
  });

  it("the whole sentence with its lead words gives the same outcomes", () => {
    const c = cardFrom(answer("look", acts, [o("text", "lists the rule that each value in Rust has an owner", { quantifier: "each" })]), G, rust)!;
    assert.deepEqual(c.outcomes, want);
  });

  it("a reach the AI adds is kept, and the claim outcome is the same", () => {
    const c = cardFrom(answer("look", acts, [o("reach", "What Is Ownership?"), o("quantified", "has an owner", { value: "each value in Rust has an owner", quantifier: "each" })]), G, rust)!;
    assert.deepEqual(c.outcomes, [{ kind: "reach", target: "What Is Ownership?" }, ...want]);
    assert.equal(cardProblem(c), undefined);
  });

  it("the card built by code has the same outcome", () => {
    assert.deepEqual(cardByCode(G, rust).outcomes, want);
  });

  it("a cached card is settled again the same way, and settling twice changes nothing", () => {
    const b = cardFrom(shapeB, G, rust)!;
    const raw: GoalCard = { ...b, outcomes: [{ kind: "quantified", target: "has an owner", value: "each value in Rust has an owner", quantifier: "each" }] };
    assert.deepEqual(reusable(raw, G, rust)!.outcomes, b.outcomes);
    assert.deepEqual(reusable(b, G, rust), b);
    assert.deepEqual(reusable(cardFrom(shapeA, G, rust)!, G, rust), cardFrom(shapeA, G, rust));
  });

  it("a reported \"no\" is the sentence to find, never a list with no item naming it", () => {
    const goal = "Open the page and check it says that no value has two owners";
    const asList = cardFrom(answer("look", ["open the page"], [o("quantified", "two owners", { quantifier: "no" })]), goal, "x.test")!;
    const asText = cardFrom(answer("look", ["open the page"], [o("text", "no value has two owners", { quantifier: "no" })]), goal, "x.test")!;
    assert.deepEqual(asList.outcomes, [{ kind: "text", target: "no value has two owners", quantifier: "no" }]);
    assert.deepEqual(asText.outcomes, asList.outcomes);
    assert.equal(cardProblem(asList), undefined);
  });

  it("two quantifier words in one reported sentence are covered by it", () => {
    const goal = "make sure it says that each value has an owner and there can only be one owner at a time";
    const c = cardFrom(answer("look", [], [o("quantified", "has an owner", { quantifier: "each" })]), goal, "x.test")!;
    assert.deepEqual(c.outcomes, [{ kind: "text", target: "each value has an owner and there can only be one owner at a time", quantifier: "each" }]);
    assert.deepEqual(uncoveredTokens(c), []);
    assert.equal(cardProblem(c), undefined);
  });

  it("real quantified goals keep their cards", () => {
    // Written down from the cards before the change.
    const cases: [string, ReturnType<typeof answer>, GoalOutcome[]][] = [
      ["Look at the latest releases table and check every item in latest releases is longterm", answer("look", ["look at the latest releases table"], [o("quantified", "longterm", { quantifier: "every", scope: "latest releases" })]), [{ kind: "quantified", target: "longterm", quantifier: "every", scope: "latest releases" }]],
      ["Remove apples and check only pears left", answer("look", ["remove apples"], [o("quantified", "pears", { quantifier: "only" })]), [{ kind: "quantified", target: "pears", quantifier: "only" }]],
      ["check no item says sold out", answer("look", [], [o("quantified", "sold out", { quantifier: "no" })]), [{ kind: "quantified", target: "sold out", quantifier: "no" }]],
      ["check all prices are under £20", answer("look", [], [o("quantified", "prices are under £20", { quantifier: "all" })]), [{ kind: "quantified", target: "under £20", quantifier: "all" }]],
      ["check every story title starts with Show HN", answer("look", [], [o("quantified", "Show HN", { quantifier: "every" })]), [{ kind: "quantified", target: "Show HN", quantifier: "every" }]],
    ];
    for (const [goal, a, outcomes] of cases) assert.deepEqual(cardFrom(a, goal, "x.test")!.outcomes, outcomes, goal);
    assert.deepEqual(cardByCode("check all prices are under £20", "x.test").outcomes, [{ kind: "quantified", target: "under £20", quantifier: "all" }, { kind: "value", target: "all prices are under", value: "£20" }]);
    assert.deepEqual(cardByCode("check every story title starts with Show HN", "x.test").outcomes, [{ kind: "quantified", target: "HN", quantifier: "every" }]);
  });

  it("none of the 48 wordings holds a reported quantified claim", () => {
    for (const w of W) assert.deepEqual(reportedClauses(w.goal), [], w.goal);
  });

  it("reads cards under rules 6", () => {
    assert.equal(CARD_RULES_VERSION, 6);
  });
});
