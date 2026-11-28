// Two root causes of NOT SURE on reading and cart goals, on our own small pages with a scripted AI:
//  - a step that scrolls to look ("Scroll to the Customer reviews section and read each review") whose
//    scroll found its words already in plain view did no failed try: it passed weakly, so the goal judge
//    decides (reviews about another product: FAIL). Trap: words shown only in a hint telling you to scroll
//    or find never count, so such a step stays NOT SURE whatever the judge says.
//  - one item's control among same-named ones (one book's "Add to cart") pressed again and again for
//    nothing while another item's worked is a dead control, a measured FAIL, told apart by the item it is
//    in. Traps: a control that worked once, or one pressed only once, is never called dead.
//   node --test cli/shown-scroll-dead-item.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { scrollsToLook, shownAlready, triedOf } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import { deadPress, pressItem, pressOf, sentOutsideOtherPresses, type PressMark } from "../packages/scanner/src/tester/silent.ts";
import type { Action, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const SHOWN = "'Customer reviews' is already on screen (in 'Customer reviews 4.7 out of 5', nothing covering it), and scrolling on 3 times showed it nowhere else: if that isn't what you want, it may come only after an action (a button, a filter), or try other words";

describe("shownAlready / scrollsToLook / triedOf", () => {
  it("a scroll whose words were in plain view", () => {
    assert.equal(shownAlready(SHOWN), true);
    assert.equal(shownAlready(undefined), false);
    assert.equal(shownAlready("didn't find 'Prize': scrolled 40 times"), false);
  });
  it("trap: covered, or shown only in a hint to scroll or find, never counts", () => {
    assert.equal(shownAlready("'Prize' is already on screen (in 'Scroll the list until you find the Prize, then take it.', nothing covering it), and scrolling on 3 times showed it nowhere else"), false);
    assert.equal(shownAlready("'Reviews' is already on screen (in 'Reviews', but 'Cookie banner' covers it at its middle), and scrolling on 3 times showed it nowhere else"), false);
    assert.equal(shownAlready("'Reviews' is already on screen (in 'Reviews'), and scrolling on 3 times showed it nowhere else"), false);
  });
  it("a step that scrolls to look, and never one that also does something", () => {
    assert.equal(scrollsToLook("Read the customer reviews", "Scroll to the Customer reviews section and read each review from Marta, Deon and Priya with their star ratings."), true);
    assert.equal(scrollsToLook("Scroll to the reviews", "Scroll down to the reviews."), true);
    assert.equal(scrollsToLook("Read the reviews", "Read each review."), false);
    assert.equal(scrollsToLook("Add the shoes", "Scroll to the Add to cart button and press it."), false);
    assert.equal(scrollsToLook("Buy", "Scroll to the shoes, then click Buy now."), false);
  });
  it("drops only the shown scrolls, only for such a step", () => {
    const subs = [{ label: "Scrolling to 'Customer reviews'", error: SHOWN }];
    assert.equal(triedOf(subs, "Read the customer reviews", "Scroll to the Customer reviews section and read each review.").length, 0);
    assert.equal(triedOf(subs, "Add the shoes", "Scroll to the Add to cart button and press it.").length, 1);
    const other = [...subs, { label: "Clicking at (4, 5)", error: "didn't click" }];
    assert.equal(triedOf(other, "Read the customer reviews", "Scroll to the Customer reviews section and read each review.").length, 1);
  });
});

describe("deadPress, one item's control among same-named ones", () => {
  const mark = (o: Partial<PressMark> = {}): PressMark => ({ name: "Add to cart", from: 1, to: 2, before: "Catalog", after: "Catalog", urlBefore: "http://x/catalog", urlAfter: "http://x/catalog", sendLike: true, requests: 0, ...o });
  const dune = pressItem({ nth: 0, within: { role: "article", name: "Dune" } });
  const hyperion = pressItem({ nth: 0, within: { role: "article", name: "Hyperion" } });
  const worked = { item: hyperion, requests: 3, after: "Cart\nAdded Hyperion", urlAfter: "http://x/cart" };
  it("dead on its item while another item's worked: the dead one, by its item", () => {
    const marks = [mark({ item: dune }), mark(worked), mark({ name: "Catalog", requests: 2 }), mark({ item: dune }), mark({ item: dune })];
    const dead = deadPress(marks);
    assert.equal(dead?.times, 3);
    assert.equal(dead?.press, "Add to cart");
    const first = marks.find((m) => pressOf(m, dead!.key))!;
    assert.equal(first, marks[0]);
    // What Hyperion's press and the Catalog link sent is theirs, not the dead control's.
    assert.equal(sentOutsideOtherPresses(5, 0, first, marks, dead!.key), 0);
    // Without the key (by name only), Hyperion's press counted as the dead control's own: as before.
    assert.equal(sentOutsideOtherPresses(5, 0, first, marks), 3);
  });
  it("as before: the same control by name, every press dead", () => {
    assert.equal(deadPress([mark(), mark()])?.key, "Add to cart");
  });
  it("trap: an item's control that worked once, or was pressed once, is never dead", () => {
    assert.equal(deadPress([mark({ item: dune }), mark({ item: dune, requests: 1 }), mark(worked)]), undefined);
    assert.equal(deadPress([mark({ item: dune }), mark(worked)]), undefined);
    assert.equal(deadPress([mark({ item: dune }), mark({ item: dune, after: "Catalog\nAdded Dune" }), mark(worked)]), undefined);
    assert.equal(deadPress([mark({ item: dune, sendLike: false }), mark({ item: dune, sendLike: false }), mark({ ...worked, sendLike: false })]), undefined);
  });
});

// ---------------------------------------------------------------------------------------------
// End to end, on local fixture pages.

let browser: Browser;
let server: Server;
let base = "";
const dirs: string[] = [];
let cart: string[] = [];

const SHOP = `<!doctype html><html><head><title>Shop</title></head><body><main>
<h2>Peak Trail Shoes</h2><p>$139.00 - light trail runners</p>
<h3>Customer reviews 4.7 out of 5</h3><ul><li>Marta: Grinds beans perfectly evenly for espresso.</li><li>Deon: Quiet coffee grinder, solid burrs.</li></ul>
</main></body></html>`;
const HINT = `<!doctype html><html><head><title>Feed</title></head><body><p>Scroll the list until you find the Prize, then read it.</p><ul><li>Entry 1</li><li>Entry 2</li></ul></body></html>`;
const BOOKS = ["Dune", "Hyperion", "Solaris"];
const CATALOG = () => `<!doctype html><html><head><title>Catalog</title></head><body><nav><a href="/catalog">Catalog</a> <a href="/cart">Cart</a></nav><h1>Catalog</h1><ul>
${BOOKS.map((b, i) => `<li><article aria-label="${b}"><h2>${b}</h2><form method="post" action="/cart/add" ${i === 0 ? 'onsubmit="event.preventDefault()"' : ""}><input type="hidden" name="id" value="${b}"><button type="submit">Add to cart</button></form></article></li>`).join("")}
</ul></body></html>`;
const CART = () => `<!doctype html><html><head><title>Cart</title></head><body><nav><a href="/catalog">Catalog</a> <a href="/cart">Cart</a></nav><h1>Cart</h1>${cart.length ? `<ul>${cart.map((b) => `<li>${b}</li>`).join("")}</ul>` : "<p>Your cart is empty.</p>"}</body></html>`;

before(async () => {
  browser = await launch();
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (req.method === "POST" && path === "/cart/add") {
      let body = "";
      for await (const c of req) body += c;
      cart.push(new URLSearchParams(body).get("id") ?? "?");
      return res.writeHead(303, { location: "/cart" }).end();
    }
    const page = path === "/shop" ? SHOP : path === "/hint" ? HINT : path === "/catalog" ? CATALOG() : path === "/cart" ? CART() : undefined;
    if (!page) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(page);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  server?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-shownscroll-"));
  dirs.push(d);
  return d;
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The snapshot's k-th element of that role and name (0 first). */
const refOf = (snap: string, role: string, name: string, k = 0) => [...snap.matchAll(new RegExp(`\\[(e\\d+)\\] ${role} "${esc(name)}`, "g"))][k]?.[1] ?? "";

type Move = (input: DecideInput) => Action;
function brainOf(plan: PlannedStep[], moves: Move[], say: JudgeAnswer): TesterBrain {
  const left = [...moves];
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      return (left.shift() ?? (() => ({ type: "done" }) as Action))(input);
    },
    async judge(): Promise<JudgeAnswer> {
      return say;
    },
  };
}

const READ: PlannedStep[] = [
  { title: "Read the product details", intent: "Read the product section for Peak Trail Shoes.", check: { kind: "text_visible", text: "Peak Trail Shoes" } },
  { title: "Read the customer reviews", intent: "Scroll to the Customer reviews section and read each review.", check: { kind: "text_visible", text: "Customer reviews" } },
];
const scrollTo = (text: string): Move => () => ({ type: "scroll_to", text }) as Action;

describe("a step that scrolls to look, its words already on screen", () => {
  const goal = "Read a product page and its customer reviews.";
  it("isn't a failed try: the goal judge's \"fails\" (reviews of another product) is the FAIL", async () => {
    const { result } = await runTest({ goal, url: `${base}/shop`, dir: dir(), browser, brain: brainOf(READ, [() => ({ type: "done" }) as Action, scrollTo("Customer reviews")], { verdict: "fails", reasoning: "The reviews are about a coffee grinder, not the shoes", evidence: ["Grinds beans perfectly evenly for espresso."] }), checkWaitMs: 500, noMedia: true });
    assert.equal(result.verdict, "fail", JSON.stringify(result.steps, null, 1));
    assert.match(result.steps[1]!.actions[0]?.error ?? "", /already on screen/);
    assert.doesNotMatch(result.steps[1]!.reason ?? "", /nothing this step tried worked/);
    assert.equal(result.goalJudge?.verdict, "fails");
  });
  it("the judge unsure: NOT SURE, never a PASS", async () => {
    const { result } = await runTest({ goal, url: `${base}/shop`, dir: dir(), browser, brain: brainOf(READ, [() => ({ type: "done" }) as Action, scrollTo("Customer reviews")], { verdict: "not_sure", reasoning: "can't tell", evidence: [] }), checkWaitMs: 500, noMedia: true });
    assert.equal(result.verdict, "not_sure", JSON.stringify(result.steps, null, 1));
  });
  it("trap: words only in a hint to scroll and find stay a failed try, NOT SURE even on the judge's \"holds\"", async () => {
    const plan: PlannedStep[] = [{ title: "Read the prize", intent: "Scroll until you find the Prize and read it.", check: { kind: "text_visible", text: "Prize" } }];
    const { result } = await runTest({ goal: "find the Prize in the list and read it", url: `${base}/hint`, dir: dir(), browser, brain: brainOf(plan, [scrollTo("Prize")], { verdict: "holds", reasoning: "The Prize is there", evidence: ["Prize"] }), checkWaitMs: 500, noMedia: true });
    assert.notEqual(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
  });
});

describe("one book's dead \"Add to cart\" among working ones", () => {
  const plan: PlannedStep[] = [
    { title: "Add Dune twice", intent: 'Press "Add to cart" in the Dune article two times.', check: { kind: "judged", claim: "The cart shows Dune with quantity 2." } },
    { title: "Check the total", intent: "Look at the cart total.", check: { kind: "text_visible", text: "Total" } },
  ];
  const dune: Move = (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart", 0) });
  const hyperion: Move = (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart", 1) });
  const catalog: Move = (i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Catalog") });
  it("pressed again and again for nothing while another book's worked: a measured FAIL naming it", async () => {
    cart = [];
    const brain = brainOf(plan, [dune, hyperion, catalog, dune, dune, () => ({ type: "stuck", why: "Dune isn't added" }) as Action], { verdict: "fails", reasoning: "Dune isn't in the cart", evidence: [] });
    const { result } = await runTest({ goal: "add two copies of one book to the cart and check the cart total", url: `${base}/catalog`, dir: dir(), browser, brain, checkWaitMs: 500, noMedia: true });
    assert.equal(result.verdict, "fail", JSON.stringify(result.steps, null, 1));
    // The step asks for two presses and stops there (repeatsDone): its check decides, so the FAIL is the
    // measured claim's, or, when the actor pressed on past the count, the dead control named.
    assert.match(result.steps[0]!.reason ?? "", /'Add to cart' does nothing: pressed \d times|the claim doesn't hold/);
  });
  it("trap: pressed once, then another book's: never called dead", async () => {
    cart = [];
    const brain = brainOf(plan, [dune, hyperion, () => ({ type: "stuck", why: "Dune isn't added" }) as Action], { verdict: "not_sure", reasoning: "can't tell", evidence: [] });
    const { result } = await runTest({ goal: "add two copies of one book to the cart and check the cart total", url: `${base}/catalog`, dir: dir(), browser, brain, checkWaitMs: 500, noMedia: true });
    assert.notEqual(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
    assert.doesNotMatch(result.steps[0]!.reason ?? "", /does nothing/);
  });
});
