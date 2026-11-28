// EY5 (A): a count the goal asks to be right with no number, read by code (tally.ts openCount), settled into one card
// outcome whatever shape the AI gave it (goalspec.ts countOpenSettled), and measured against the list's own tick boxes
// by its side word (outcome.ts countersBy, listCount).
//   node --test --test-concurrency=2 cli/tally.test.ts
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { CARD_RULES_VERSION, cardByCode, cardFrom, goalCardFrom, reusable } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { listCount, readCardFacts, type OutcomeFacts } from "../packages/scanner/src/tester/outcome.ts";
import { openCount } from "../packages/scanner/src/tester/tally.ts";

const VAGUE = "Make sure I can add milk, eggs and bread to the todo list and tick off eggs, and that the count of what's left is right";
const HOST = "demo.example.test";

describe("openCount (pure)", () => {
  it("matches the count of what's left asked to be right (side left)", () => {
    const m = openCount(VAGUE);
    assert.equal(m?.side, "left");
    assert.equal(m?.words, "what's left");
    assert.match(VAGUE.slice(m!.start, m!.end), /count of what's left is right/);
  });
  it("matches the number of completed items asked to be correct (side done)", () => {
    const m = openCount("Tick off tea, and check the number of completed items is correct");
    assert.equal(m?.side, "done");
    assert.equal(m?.words, "completed items");
  });
  it("no match when the goal gives a number", () => {
    assert.equal(openCount("tick off eggs and check the count shows 2 items left, which is right"), undefined);
    assert.equal(openCount("tick off eggs and check the count of what's left is right, with two left"), undefined);
  });
  it("no match without a right word", () => {
    assert.equal(openCount("tick off eggs and check the count of what's left"), undefined);
  });
  it("no match with both a left word and a done word", () => {
    assert.equal(openCount("tick off eggs, and that the count of done and left items is right"), undefined);
    assert.equal(openCount("tick off eggs, and that the count of completed items left is right"), undefined);
  });
  it("no match when no count is named", () => {
    assert.equal(openCount("tick off eggs and check what's left is right"), undefined);
  });
});

const answer = (outcomes: Record<string, unknown>[]) => ({ effect: "write", actions: ["add milk, eggs and bread", "tick off eggs"], outcomes });
/** The two cards the AI gave this goal in the repeat set. */
const AS_COUNT = answer([{ kind: "state", target: "eggs", value: "ticked" }, { kind: "count", target: "count of what's left", scope: "todo list" }]);
const AS_VALUE = answer([{ kind: "state", target: "eggs", value: "ticked" }, { kind: "value", target: "count of what's left" }]);
const CODE: GoalOutcome = { kind: "count", target: "what's left", side: "left" };

describe("countOpenSettled: one outcome, written by code, whatever the card's shape", () => {
  it("both observed AI cards settle to deep-equal outcomes", () => {
    const a = cardFrom(AS_COUNT, VAGUE, HOST)!;
    const b = cardFrom(AS_VALUE, VAGUE, HOST)!;
    assert.deepEqual(a.outcomes, b.outcomes);
    assert.deepEqual(a.outcomes.find((o) => o.kind === "count"), CODE);
  });
  it("settling twice changes nothing (a stored card read back)", () => {
    const a = cardFrom(AS_COUNT, VAGUE, HOST)!;
    const back = goalCardFrom(JSON.parse(JSON.stringify(a)))!;
    assert.deepEqual(back.outcomes, a.outcomes, "side read back");
    assert.deepEqual(reusable(back, VAGUE, HOST)?.outcomes, a.outcomes);
  });
  it("an \"eggs ticked\" state outcome is kept", () => {
    const a = cardFrom(AS_COUNT, VAGUE, HOST)!;
    assert.deepEqual(a.outcomes[0], { kind: "state", target: "eggs", value: "ticked" });
    assert.equal(a.outcomes.length, 2);
  });
  it("a card with no count outcome gets one added", () => {
    const a = cardFrom(answer([{ kind: "state", target: "eggs", value: "ticked" }]), VAGUE, HOST)!;
    assert.deepEqual(a.outcomes, [{ kind: "state", target: "eggs", value: "ticked" }, CODE]);
    assert.ok(cardByCode(VAGUE, HOST).outcomes.some((o) => o.kind === "count" && o.side === "left" && o.count === undefined));
  });
  it("other shapes that read the clause are replaced too, and only once", () => {
    const a = cardFrom(answer([{ kind: "text", target: "items left count" }, { kind: "quantified", target: "items left", quantifier: "exactly" }, { kind: "count", target: "remaining todos" }]), VAGUE, HOST)!;
    assert.deepEqual(a.outcomes, [CODE]);
  });
  it("an outcome about something else, or with a value, stays", () => {
    const a = cardFrom(answer([{ kind: "text", target: "eggs", scope: "todo list" }, { kind: "text", target: "items left", value: "2 items left" }]), VAGUE, HOST);
    // The value names a number the goal never gave: that card is refused by token coverage elsewhere; here only its outcomes are read.
    assert.ok(a);
    assert.deepEqual(a!.outcomes[0], { kind: "text", target: "eggs", scope: "todo list" });
    assert.ok(a!.outcomes.some((o) => o.kind === "text" && o.target === "2 items left"), JSON.stringify(a!.outcomes));
  });
  it("a count with a number in a goal that gives a number is untouched", () => {
    const goal = "Add milk, eggs and bread, and check the list has 3 items and the count is right";
    assert.equal(openCount(goal), undefined);
    const a = cardFrom(answer([{ kind: "count", target: "items", count: 3 }]), goal, HOST)!;
    assert.deepEqual(a.outcomes, [{ kind: "count", target: "items", count: 3 }]);
  });
  it("an AI never gives a side of its own", () => {
    const a = cardFrom(answer([{ kind: "count", target: "todos", count: 3, side: "done" }]), "Add three todos and check there are 3", HOST)!;
    assert.equal(a.outcomes[0]!.side, undefined);
  });
  it("cards are read under rules 6", () => {
    assert.equal(CARD_RULES_VERSION, 6);
  });
});

const f = (x: Partial<OutcomeFacts>): OutcomeFacts => ({ scope: "none", ...x });
describe("listCount with a side (pure)", () => {
  const items = ["milk", "eggs", "bread"];
  const mixed = ["unchecked", "checked", "unchecked"];
  it("2 shown with one of three ticked: held", () => assert.equal(listCount(CODE, f({ items, ticks: mixed, shownCounts: ["2"] }), VAGUE)?.held, true));
  it("1 shown with one of three ticked: contrary", () => assert.equal(listCount(CODE, f({ items, ticks: mixed, shownCounts: ["1"] }), VAGUE)?.held, false));
  it("two numbers: nothing", () => assert.equal(listCount(CODE, f({ items, ticks: mixed, shownCounts: ["2", "3"] }), VAGUE), undefined));
  it("every item unticked and the counter wrong: nothing (left strict)", () => assert.equal(listCount(CODE, f({ items, ticks: ["unchecked", "unchecked", "unchecked"], shownCounts: ["2"] }), VAGUE), undefined));
  it("the side decides, not the target's words", () => {
    assert.equal(listCount({ kind: "count", target: "what's", side: "done" }, f({ items, ticks: mixed, shownCounts: ["1"] }), VAGUE)?.held, true);
  });
});

const card = (outcomes: GoalOutcome[]): GoalCard => ({ version: 1, goal: VAGUE, host: "localhost", actions: ["add milk", "tick off eggs"], effect: "write", outcomes, tokens: [] });
const list = (rows: string[], extra = "") => `<!doctype html><main><h1>Todos</h1><ul>${rows.map((r, i) => `<li><input type="checkbox" id="c${i}"${i === 1 ? " checked" : ""}><label for="c${i}">${r}</label></li>`).join("")}</ul>${extra}</main>`;

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch({ headless: true });
});
beforeEach(async () => {
  page = await browser.newPage();
});
afterEach(async () => {
  await page?.close();
});
after(async () => {
  await browser?.close();
});

describe("countersBy: the counter found by its side word (in a page)", () => {
  const read = async (html: string) => {
    await page.setContent(html);
    return (await readCardFacts(page, card([CODE])))?.outcomes[0];
  };
  it("\"2 items left\" is read", async () => {
    const r = await read(list(["milk", "eggs", "bread"], `<footer><span><strong>2</strong> items left</span></footer>`));
    assert.deepEqual(r?.shownCounts, ["2"]);
    assert.deepEqual(r?.ticks, ["unchecked", "checked", "unchecked"]);
  });
  it("\"Remaining: 3\" is read", async () => {
    const r = await read(list(["milk", "eggs", "bread"], `<p>Remaining: 3</p>`));
    assert.deepEqual(r?.shownCounts, ["3"]);
  });
  it("an item named \"2 eggs left\" is never a counter", async () => {
    const r = await read(list(["milk", "2 eggs left", "bread"], `<footer><span>2 items left</span></footer>`));
    assert.deepEqual(r?.shownCounts, ["2"]);
  });
  it("a counter in a side region taken out is never read", async () => {
    await page.setContent(`<!doctype html><title>Todos</title><main><article><h1>Todos</h1><ul>${["milk", "eggs", "bread"].map((r, i) => `<li><input type="checkbox"${i === 1 ? " checked" : ""}> ${r}</li>`).join("")}</ul><p>2 items left</p><aside><p>5 tasks remaining</p></aside></article></main>`);
    const placed = card([{ ...CODE, place: "Todos" }]);
    const r = (await readCardFacts(page, placed))?.outcomes[0];
    assert.deepEqual(r?.shownCounts, ["2"], JSON.stringify(r));
  });
  it("without a side, the count's own words are read as before", async () => {
    await page.setContent(list(["milk", "eggs", "bread"], `<footer><span>2 items left</span><span>Remaining: 3</span></footer>`));
    const r = (await readCardFacts(page, card([{ kind: "count", target: "items left" }])))?.outcomes[0];
    assert.deepEqual(r?.shownCounts, ["2"]);
  });
});
