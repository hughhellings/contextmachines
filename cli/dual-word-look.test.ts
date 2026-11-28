// A step that only looks is told apart from one that does by where a word stands, not by the word
// "book", "order", "post", "place", "set", "change", "reserve" are things as often
// as doings, so "Check the book's price" or "check the order total" only looks, while "Book the 7pm slot",
// "Order the item" or "read the price, then order it" does. A sentence may name its place first ("On the
// book's product page, read the price and confirm it is £45.17"). A look-only step whose check held because
// the step before opened the page passes; TRAPs: a step that says to book or order, whose check held
// before it and that did nothing, never passes.
//   node --test cli/dual-word-look.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { refusedName } from "../packages/scanner/src/tester/act.ts";
import { looksOnly, saysToDo, saysToOrder, scrollsToLook } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("looksOnly: words that are a thing or a doing", () => {
  it("a look whose object is such a word", () => {
    assert.ok(looksOnly("Check the book's price", "On the book's product page, read the price shown beside the title and confirm it is £45.17."));
    assert.ok(looksOnly("Check the order total", "Check the order total."));
    assert.ok(looksOnly("Read the post", "Read the post title and the date it was set."));
    assert.ok(looksOnly("Look at the change history", "Look at the change history on the settings page."));
    assert.ok(looksOnly("Read the price", "Confirm the price is $12.00."));
    assert.ok(looksOnly("Check the place", "In the venue list, find the place named Riverside Hall."));
  });
  it("TRAP the same words as doings", () => {
    assert.ok(!looksOnly("Book the 7pm slot", "Book the 7pm slot."));
    assert.ok(!looksOnly("Order the item", "Order the item."));
    assert.ok(!looksOnly("Read the price", "Read the price, then order the item."));
    assert.ok(!looksOnly("Look at the slots", "Look at the slots and book the 7pm one."));
    assert.ok(!looksOnly("Read the post", "Read the post title and post a reply."));
    assert.ok(!looksOnly("Check the form", "Check the form, then set the date to tomorrow."));
    assert.ok(!looksOnly("Read the table", "Read the table list and reserve a table for two."));
    assert.ok(!looksOnly("Read the menu", "Read the menu and book now."));
    assert.ok(!looksOnly("Read the terms", "Read the terms and check the box."));
    assert.ok(!looksOnly("Confirm the order", "Confirm the order."));
    assert.ok(!looksOnly("Read the cart", "On the checkout page, place the order."));
    assert.ok(!looksOnly("Read the cart", "On the checkout page, click Pay."));
    assert.ok(!looksOnly("Read", "On the page where you book a table, read the times."), "a doing named in the place");
  });
  it("TRAP the same words as doings with no article after them", () => {
    for (const s of [
      "Read the summary and place order.",
      "Check the cart, then change quantity to 2.",
      "Read the form and set quantity to 3.",
      "Read the thread and post comment.",
      "Look at the slots and book 7pm.",
      "Look at the slots and book Friday at 7pm.",
      "Read the menu and order pizza.",
      "Read the menu, order two pizzas.",
      "Check prices and reserve tables for 2.",
      "Read the price and order.",
      "Confirm the order now.",
    ])
      assert.ok(!looksOnly("Read", s), s);
  });
  it("a look whose object is such a word, with no article before the noun it names", () => {
    for (const s of ["Check the order total.", "Read the book's price.", "Check that the booking reference is shown.", "Read the header and order summary.", "Look at prices and order history.", "Confirm the order total is $5.00."])
      assert.ok(looksOnly("Read", s), s);
  });
  it("saysToOrder: in a verb's place, with or without an article", () => {
    for (const s of ["and place order", "Read the summary and place your order.", "and order pizza", "book 7pm", "Book 10am for two", "Book the 7pm slot", "Read the price, then order the item.", "Check prices and reserve tables for 2.", "Confirm the order now."]) assert.ok(saysToOrder(s), s);
    for (const s of ["Confirm the order.", "check the order total", "read the book's price", "the booking reference is shown", "Look at the order history", "then change quantity to 2", "In the venue list, find the place named Riverside Hall."]) assert.ok(!saysToOrder(s), s);
  });
  it("saysToDo", () => {
    assert.ok(saysToDo("Book the 7pm slot"));
    assert.ok(saysToDo("Order it now"));
    assert.ok(saysToDo("Press Save"));
    assert.ok(!saysToDo("the book's price"));
    assert.ok(!saysToDo("the order total"));
    assert.ok(saysToDo("and place order"));
    assert.ok(saysToDo("then change quantity to 2"));
    assert.ok(saysToDo("and book 7pm"));
    assert.ok(!saysToDo("the booking reference is shown"));
  });
  it("scrollsToLook keeps a doing after a scroll", () => {
    assert.ok(!scrollsToLook("Book", "Scroll to the slots and book the 7pm one."));
    assert.ok(scrollsToLook("Read the book's reviews", "Scroll to the book's reviews and read each one."));
  });
  it("a control named Book is still never pressed (safety unchanged)", () => {
    assert.ok(refusedName("Book"));
    assert.ok(refusedName("Book now"));
    assert.ok(refusedName("Book a table"));
  });
});

describe("looksOnly: set, change or post a field to a value is a doing", () => {
  it("TRAP set/change/post <field> (to <value>) after a look", () => {
    assert.ok(!looksOnly("Read the form", "Read the form and set price to 5."));
    assert.ok(!looksOnly("Check the item", "Check the item, then change title to Draft."));
    assert.ok(!looksOnly("Read the form", "Read the form, set date to tomorrow."));
    assert.ok(!looksOnly("Read the row", "Read the row and change status to Closed."));
    assert.ok(!looksOnly("Read the profile", "Read the profile and change name to Ann."));
    assert.ok(!looksOnly("Read the list", "Read the list and set label to Urgent."));
    assert.ok(!looksOnly("Read the text", "Read the text and post text."));
    assert.ok(!looksOnly("Read the form", "Read the form and set the name to Ann."));
    assert.ok(!looksOnly("Read the task", "Read the task, then change the status to done."));
    assert.ok(!looksOnly("Read the item", "Read the item and set the price to 10."));
    assert.ok(saysToDo("Set the name to Ann"));
    assert.ok(saysToDo("change status to done"));
  });
  it("the same words as things still only look", () => {
    assert.ok(looksOnly("Check the order status", "Check the order status."));
    assert.ok(looksOnly("Look at the change history", "Look at the change history."));
    assert.ok(looksOnly("Read the post", "Read the post title and the date it was set."));
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages

const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Shelf</title><h1>Shelf</h1><ul><li><a href="/item">Sea Charts</a></li></ul>`,
  "/item": `<!doctype html><title>Sea Charts</title><h1>Sea Charts</h1><p class="price">£45.17</p><p>In stock</p>`,
  "/slots": `<!doctype html><title>Slots</title><h1>Slots</h1><p>7pm slot</p><button onclick="this.textContent='Booking confirmed'">Book</button>`,
  "/venue": `<!doctype html><title>Venue</title><h1>Venue</h1><a href="/slots">See the slots</a>`,
};

let browser: Browser;
let site: Server;
let base = "";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-dual-"));
  dirs.push(d);
  return d;
};
before(async () => {
  browser = await launch();
  site = createServer((q, r) => {
    const page = PAGES[(q.url ?? "/").split("?")[0]!];
    r.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    r.end(page ?? "no");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://localhost:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => site?.close(ok));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left[input.n]?.shift() ?? { type: "done" };
      return typeof m === "function" ? m(input) : m;
    },
  };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name) });
const runOn = (path: string, goal: string, brain: TesterBrain) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 800, goal, brain, noMedia: true });
const why = (r: { steps: { verdict: string; reason?: string; weak?: string }[] }) => JSON.stringify(r.steps.map((s) => [s.verdict, s.reason, s.weak]));

describe("a look-only step on the page the step before opened", () => {
  const OPEN = step("Open Sea Charts", { kind: "title_contains", text: "Sea Charts" }, 'Click the "Sea Charts" link to open its product page.');
  it("its check held because the step before opened the page: passed, not 'proves nothing'", async () => {
    const look = step("Check the book's price", { kind: "text_visible", text: "£45.17" }, "On the book's product page, read the price shown beside the title and confirm it is £45.17.");
    const { result } = await runOn("/", "open the book Sea Charts and check its price is £45.17", scripted([OPEN, look], { 1: [click("link", "Sea Charts")] }));
    // One plan shape (run.ts foldLooks): the look is folded into the open, and passes as the one step that opens and looks would.
    assert.deepEqual(result.steps.map((s) => s.verdict), ["passed"], why(result));
    assert.equal(result.verdict, "pass", why(result));
    assert.doesNotMatch(why(result), /proves nothing/);
  });
  it("TRAP a step that says to book, did nothing, check held before it: never passed", async () => {
    const open = step("Open the slots", { kind: "title_contains", text: "Slots" }, 'Click the "See the slots" link.');
    const book = step("Book the 7pm slot", { kind: "text_visible", text: "7pm slot" }, "Book the 7pm slot.");
    const { result } = await runOn("/venue", "book the 7pm slot", scripted([open, book], { 1: [click("link", "See the slots")] }));
    assert.notEqual(result.steps[1]!.verdict, "passed", why(result));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP a step that says to book with no article, did nothing, check held before it: never passed", async () => {
    const open = step("Open the slots", { kind: "title_contains", text: "Slots" }, 'Click the "See the slots" link.');
    const book = step("Look at the slots", { kind: "text_visible", text: "7pm slot" }, "Look at the slots and book 7pm.");
    const { result } = await runOn("/venue", "book the 7pm slot", scripted([open, book], { 1: [click("link", "See the slots")] }));
    assert.notEqual(result.steps[1]!.verdict, "passed", why(result));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP a step that reads then places order with no article, did nothing, check held before it: never passed", async () => {
    const order = step("Read the price", { kind: "text_visible", text: "£45.17" }, "Read the price and place order.");
    const { result } = await runOn("/", "order Sea Charts", scripted([OPEN, order], { 1: [click("link", "Sea Charts")] }));
    assert.notEqual(result.steps[1]!.verdict, "passed", why(result));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP a step that reads then orders, did nothing, check held before it: never passed", async () => {
    const order = step("Read the price", { kind: "text_visible", text: "£45.17" }, "Read the price, then order the item.");
    const { result } = await runOn("/", "order Sea Charts", scripted([OPEN, order], { 1: [click("link", "Sea Charts")] }));
    assert.notEqual(result.steps[1]!.verdict, "passed", why(result));
    assert.notEqual(result.verdict, "pass", why(result));
  });
});
