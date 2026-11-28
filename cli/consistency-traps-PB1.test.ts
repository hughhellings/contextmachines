// PB1: a price limit on every item ("every book shown costs under £20") is measured by code on every item's shown price,
// against the goal's own number, never the planner's text stand-in ("£1"), and never by a price merely showing.
//   - Pure (quantify.ts): which goals give a limit (and which never do), the stand-in rewritten only for a price check,
//     a bare price check never counted as measuring a limited claim, the limit kept by a saved test.
//   - In a browser (items.ts): an item over the limit is a FAIL quoting it; the boundary (exactly £20 for "under £20"),
//     a side panel of cheap items, prices that disagree, a "from" price, another currency, an unclear amount and an
//     item with no price are never a PASS.
//   - A whole run (run.ts) with no AI: the planner's "£1" stand-in on the claim's step is measured as the goal's limit.
//   node --test cli/consistency-traps-PB1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { expected, verify } from "../packages/scanner/src/tester/check.ts";
import { boundedUniversal, forcedUniversal, priceBound, universalMeasures } from "../packages/scanner/src/tester/quantify.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, PlannedStep, PriceBound, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const GOAL = "Open the Poetry category and check every book shown costs under £20";
const UNDER_20: PriceBound = { op: "<", value: 20, currency: "£" };

describe("price limits in a goal (pure)", () => {
  it("reads each form of limit: the word, the number and the currency sign", () => {
    assert.deepEqual(priceBound(GOAL), UNDER_20);
    assert.deepEqual(priceBound("Check all items are below $5"), { op: "<", value: 5, currency: "$" });
    assert.deepEqual(priceBound("check each plan costs at most €10"), { op: "<=", value: 10, currency: "€" });
    assert.deepEqual(priceBound("check every mug is £20 or less"), { op: "<=", value: 20, currency: "£" });
    assert.deepEqual(priceBound("check every listing is over £100"), { op: ">", value: 100, currency: "£" });
    assert.deepEqual(priceBound("check every laptop costs no more than $1,299"), { op: "<=", value: 1299, currency: "$" });
    assert.deepEqual(priceBound("verify that every tea in the list is priced at less than £5.50"), { op: "<", value: 5.5, currency: "£" });
    assert.deepEqual(priceBound("check every course costs at least 20 €"), { op: ">=", value: 20, currency: "€" });
  });
  it("gives no limit for an amount with no currency, a discount, a count, a non-claim, two limits or a condition", () => {
    for (const g of [
      "check every video is under 20 minutes",
      "save £20 on every order",
      "check £20 off every item",
      "check every item is £20 off",
      "check only one book is under £20",
      "check the price is £20",
      "check every order over £20 ships free",
      "check every book costs between £5 and £20",
      "check every book over £10 costs under £20",
      "check every book does not cost under £20",
      "check no book costs under £20",
      "check every book costs under £20 and ships free",
      "check every delivery fee is under £5",
      "check every book costs under £1.299,00",
      "check every book costs under C$20",
      "check every book costs under £20 or less",
    ]) assert.equal(priceBound(g), undefined, g);
  });
  it("rewrites the planner's price stand-in into the goal's own limit, and nothing else", () => {
    const want = { kind: "every_item", mode: "every", price: true, bound: UNDER_20, about: "book" };
    assert.deepEqual(boundedUniversal(GOAL, { kind: "every_item", mode: "every", text: "£1" }), want);
    assert.deepEqual(boundedUniversal(GOAL, { kind: "every_item", mode: "every", text: "under £20" }), want);
    assert.deepEqual(boundedUniversal(GOAL, { kind: "every_item", mode: "every", price: true }), want);
    assert.deepEqual(boundedUniversal(GOAL, { kind: "text_visible", text: "£" }), want);
    // The planner's own wrong limit is never trusted: the goal's number wins.
    assert.deepEqual(boundedUniversal(GOAL, { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 100, currency: "£" } }), want);
    // Not a price stand-in, or not "every", or no limit in the goal: given back as it is.
    const kept: Check[] = [{ kind: "every_item", mode: "every", text: "In stock" }, { kind: "every_item", mode: "none", text: "£1" }, { kind: "text_visible", text: "Poetry" }, { kind: "url_contains", text: "poetry" }];
    for (const c of kept) assert.equal(boundedUniversal(GOAL, c), c);
    const plain: Check = { kind: "every_item", mode: "every", text: "longterm" };
    assert.equal(boundedUniversal("check every release listed is marked longterm", plain), plain);
    const priced: Check = { kind: "every_item", mode: "every", text: "£1" };
    assert.equal(boundedUniversal("check every tea in the list shows a price", priced), priced);
  });
  it("forcedUniversal gives the limit to a plan that checked only a price showing", () => {
    assert.deepEqual(forcedUniversal("Open the teas and check every item in the list costs under £5", [{ kind: "url_contains", text: "teas" }, { kind: "text_visible", text: "£" }]), { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 5, currency: "£" } });
    // No list word: built softly and read only on a list its subject names, as any claim from the goal's words.
    const loose = forcedUniversal(GOAL, [{ kind: "text_visible", text: "£" }]);
    assert.deepEqual(loose, { kind: "every_item", mode: "every", price: true, bound: UNDER_20, about: "book", soft: true, named: true });
    assert.equal(forcedUniversal(GOAL, [{ kind: "every_item", mode: "every", text: "£1" }]), undefined);
  });
  it("52a: a price merely showing never measures a claim with a price limit (the old hole)", () => {
    // Fails without the guard: a bare price check counted as measuring "costs under £20".
    assert.equal(universalMeasures("Check every item in the list costs under £20", { kind: "every_item", mode: "every", price: true }), false);
    assert.equal(universalMeasures("Check every item in the list costs less than 20 pounds", { kind: "every_item", mode: "every", price: true }), false);
    assert.equal(universalMeasures(GOAL, { kind: "every_item", mode: "every", price: true }), false);
    assert.equal(universalMeasures(GOAL, { kind: "every_item", mode: "every", text: "under £20" }), false);
    // Only the same limit measures it: not another number, not another comparison, not another currency.
    assert.equal(universalMeasures(GOAL, { kind: "every_item", mode: "every", price: true, bound: UNDER_20 }), true);
    assert.equal(universalMeasures("Check every item in the list costs under £20", { kind: "every_item", mode: "every", price: true, bound: UNDER_20 }), true);
    assert.equal(universalMeasures(GOAL, { kind: "every_item", mode: "every", price: true, bound: { op: "<=", value: 20, currency: "£" } }), false);
    assert.equal(universalMeasures(GOAL, { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 21, currency: "£" } }), false);
    assert.equal(universalMeasures(GOAL, { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 20, currency: "$" } }), false);
    // A claim with no limit is measured by a price showing, as before.
    assert.equal(universalMeasures("Check every tea in the list shows a price", { kind: "every_item", mode: "every", price: true }), true);
    assert.equal(universalMeasures("Check every tea under the Green teas section shows a price", { kind: "every_item", mode: "every", price: true }), true);
  });
  it("a saved test keeps the limit, and drops one that isn't whole", () => {
    assert.deepEqual(checkFrom({ kind: "every_item", mode: "every", price: true, bound: UNDER_20 }), { kind: "every_item", mode: "every", price: true, bound: UNDER_20 });
    assert.deepEqual(checkFrom({ kind: "every_item", mode: "every", price: true, bound: { op: "~", value: 20, currency: "£" } }), { kind: "every_item", mode: "every", price: true });
    assert.deepEqual(checkFrom({ kind: "every_item", mode: "every", price: true, bound: { op: "<", value: "20", currency: "£" } }), { kind: "every_item", mode: "every", price: true });
    assert.deepEqual(checkFrom({ kind: "every_item", mode: "every", text: "x", bound: UNDER_20 }), { kind: "every_item", mode: "every", text: "x" });
    assert.match(expected({ kind: "every_item", mode: "every", price: true, bound: UNDER_20 }), /a price under £20/);
  });
  it("only an \"every\" price check keeps a limit: a \"none\" or \"only\" one never claims it (nothing there reads it)", () => {
    // Fails without the guard: a hand-edited saved "none" check kept the limit, and its words claimed "under £20".
    assert.deepEqual(checkFrom({ kind: "every_item", mode: "none", price: true, bound: UNDER_20 }), { kind: "every_item", mode: "none", price: true });
    assert.deepEqual(checkFrom({ kind: "every_item", mode: "only", price: true, bound: UNDER_20 }), { kind: "every_item", mode: "only", price: true });
    assert.doesNotMatch(expected({ kind: "every_item", mode: "none", price: true, bound: UNDER_20 }), /under/);
  });
});

let browser: Browser;
let server: Server;
let pages: Record<string, string> = {};
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const html = pages[(req.url ?? "/").split("?")[0]!];
    res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(html ?? "not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
});
after(async () => {
  await new Promise<void>((r) => server?.close(() => r()));
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const card = (title: string, price: string) => `<li><article><h3>${title}</h3><p class="price">${price}</p><p>In stock</p><button>Add to basket</button></article></li>`;
/** A shop category page: a side panel of categories, a breadcrumb list, and the products' list. */
const shop = (prices: string[], extra = "") => `<header><ul class="breadcrumb"><li><a href="/">Home</a></li><li><a href="/books">Books</a></li><li>Poetry</li></ul></header>
<aside><h2>Books</h2><ul><li><a href="/travel">Travel</a></li><li><a href="/poetry">Poetry</a></li><li><a href="/music">Music</a></li></ul></aside>
<main><h1>Poetry</h1><p>${prices.length} results</p><ol>${prices.map((p, i) => card(`Title ${i + 1}`, p)).join("")}</ol>${extra}</main>`;

describe("price limits measured in the page", { concurrency: 1 }, () => {
  let page: Page;
  before(async () => {
    page = await browser.newPage();
  });
  after(async () => page?.close());
  const on = async (html: string, bound: PriceBound = UNDER_20) => {
    await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
    return verify(page, { kind: "every_item", mode: "every", price: true, bound, about: "book" }, 0);
  };
  it("a Poetry-like page with prices over £20 is a FAIL quoting the first, never NOT SURE", async () => {
    const v = await on(shop(["£51.77", "£52.15", "£20.66", "£23.88"]));
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined, v.found);
    assert.match(v.found, /item 1 of 4 .*costs £51\.77, not under £20/);
  });
  it("all under the limit is a PASS, measured on every item", async () => {
    const v = await on(shop(["£4.99", "£12.50", "£19.99", "£7.00"]));
    assert.equal(v.ok, true, v.found);
    assert.match(v.found, /all 4 items/);
  });
  it("boundary: exactly £20.00 breaks \"under £20\" but meets \"at most £20\"", async () => {
    const html = shop(["£4.99", "£20.00", "£19.99"]);
    const strict = await on(html);
    assert.equal(strict.ok, false);
    assert.equal(strict.unsure, undefined);
    assert.match(strict.found, /item 2 of 3 .*costs £20, not under £20/);
    assert.equal((await on(html, { op: "<=", value: 20, currency: "£" })).ok, true);
  });
  it("a struck-through old price never counts; two shown prices that disagree are NOT SURE", async () => {
    assert.equal((await on(shop(["<s>£25.00</s> £15.00", "£9.99"]))).ok, true);
    const v = await on(shop(["£25.00 £15.00", "£9.99"]));
    assert.equal(v.ok, false);
    assert.equal(v.unsure, true, v.found);
  });
  it("another currency, a capital-letter dollar, an unclear amount, a \"from\" or \"per\" price, or no price is NOT SURE, never PASS", async () => {
    for (const odd of ["$15.00", "US$15", "£1.299,00", "from £5", "£5 per month", "Price on request", "£5 off"]) {
      const v = await on(shop(["£4.99", odd, "£9.99"]));
      assert.equal(v.ok, false, odd);
      assert.equal(v.unsure, true, `${odd}: ${v.found}`);
    }
    // A dollar limit: a Canadian or other dollar ("C$15") is never read as one.
    const usd = { op: "<" as const, value: 20, currency: "$" };
    assert.equal((await on(shop(["$4.99", "$9.99"]), usd)).ok, true);
    const cad = await on(shop(["$4.99", "C$15.00", "$9.99"]), usd);
    assert.equal(cad.ok, false);
    assert.equal(cad.unsure, true, cad.found);
    // ...unless another item clearly breaks it.
    const v = await on(shop(["£4.99", "$15.00", "£51.77"]));
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined, v.found);
    assert.match(v.found, /costs £51\.77/);
  });
  it("a currency code before the amount is read as a price (\"GBP 25.00\" is £25, \"USD 30\" is $30)", async () => {
    // Fails without it: "GBP 25.00" was read as no price at all, so NOT SURE instead of the FAIL it is.
    const v = await on(shop(["£4.99", "GBP 25.00", "£9.99"]));
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined, v.found);
    assert.match(v.found, /costs £25, not under £20/);
    const usd = await on(shop(["$4.99", "USD 30", "$9.99"]), { op: "<", value: 20, currency: "$" });
    assert.equal(usd.ok, false);
    assert.equal(usd.unsure, undefined, usd.found);
    assert.match(usd.found, /costs \$30/);
    // ...and still another currency: "EUR 5" never meets a pound limit.
    const eur = await on(shop(["£4.99", "EUR 5", "£9.99"]));
    assert.equal(eur.ok, false);
    assert.equal(eur.unsure, true, eur.found);
  });
  it("an extra amount (a gift, voucher, credit, cashback, gift card) never stands for the item's price", async () => {
    // Fails without it: the small extra amount alone was read as the price and held "under £20" (a wrong PASS).
    for (const odd of ["GBP 25.00 · free gift worth £5", "£5 voucher", "£5 credit", "£5 cashback", "£5 gift card", "£5 worth of points", "Get a gift card £5", "Earn credit £5"]) {
      const v = await on(shop(["£4.99", odd, "£9.99"]));
      assert.notEqual(v.ok, true, `${odd}: ${v.found}`);
      assert.equal(v.unsure, true, `${odd}: ${v.found}`);
    }
  });
  it("a range is one end only: \"£10–30\", \"£10 - 30\", \"£10 to 30\", \"10 – £30\" are NOT SURE, never PASS", async () => {
    // Fails without it: only £10 (or only £30) was read, and held the limit (a wrong PASS).
    for (const odd of ["£10–30", "£10 - 30", "£10 to 30"]) {
      const v = await on(shop(["£4.99", odd, "£9.99"]));
      assert.notEqual(v.ok, true, `${odd}: ${v.found}`);
      assert.equal(v.unsure, true, `${odd}: ${v.found}`);
    }
    const over = { op: ">" as const, value: 20, currency: "£" };
    for (const odd of ["10 – £30", "10-£30"]) {
      const v = await on(shop(["£24.99", odd, "£29.99"]), over);
      assert.notEqual(v.ok, true, `${odd}: ${v.found}`);
      assert.equal(v.unsure, true, `${odd}: ${v.found}`);
    }
    // Plain single prices still read as before.
    assert.equal((await on(shop(["£4.99", "£9.99"]))).ok, true);
  });
  it("a count before a price is not read as the price (\"Qty 3 £25\" is £25)", async () => {
    const v = await on(shop(["Qty 3 £25.00", "£9.99"]));
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined, v.found);
    assert.match(v.found, /costs £25/);
  });
  it("a cheap side panel never passes a main list with an item over the limit", async () => {
    const side = `<aside><h2>Bestsellers</h2><ul><li>Cheap one £5.00</li><li>Cheap two £5.00</li><li>Cheap three £5.00</li></ul></aside>`;
    const v = await on(`${side}<main><h1>Poetry</h1><ol>${card("A", "£51.77")}${card("B", "£9.99")}</ol></main>`);
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined, v.found);
    assert.match(v.found, /costs £51\.77/);
  });
  it("two price lists in the main content that disagree are NOT SURE, never PASS", async () => {
    const v = await on(`<main><h2>Poetry</h2><ol>${card("A", "£9.99")}${card("B", "£8.99")}${card("C", "£7.99")}</ol><h2>Also bought</h2><ul>${card("D", "£45.00")}${card("E", "£39.00")}</ul></main>`);
    assert.notEqual(v.ok, true, v.found);
  });
  it("no price anywhere is NOT SURE, never a FAIL on the one list", async () => {
    const v = await on(`<main><ol><li>Title 1</li><li>Title 2</li></ol></main>`);
    assert.equal(v.ok, false);
    assert.equal(v.unsure, true);
  });
  it("\"over £20\" mirrors it, and a thousands separator is read whole", async () => {
    assert.equal((await on(shop(["£20.66", "£51.77"]), { op: ">", value: 20, currency: "£" })).ok, true);
    assert.equal((await on(shop(["£20.66", "£19.99"]), { op: ">", value: 20, currency: "£" })).ok, false);
    const v = await on(shop(["£999.00", "£1,299.00"]), { op: "<", value: 1000, currency: "£" });
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined, v.found);
    assert.match(v.found, /costs £1299, not under £1000/);
  });
});

describe("a whole run with no AI: the claim's step measures the goal's limit", { concurrency: 1 }, () => {
  const brain = (plan: PlannedStep[]): TesterBrain => ({
    async plan() {
      return plan;
    },
    async decide(): Promise<Action> {
      return { type: "done" } as Action;
    },
  });
  const run = async (path: string, html: string, plan: PlannedStep[]): Promise<TestResult> => {
    pages[path] = `<!doctype html><html><head><title>Poetry | Books</title></head><body>${html}</body></html>`;
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
    const dir = mkdtempSync(join(tmpdir(), "cm-traps-pb1-"));
    dirs.push(dir);
    const { result } = await runTest({ goal: GOAL, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, brain: brain(plan), measuredOnly: true });
    return result;
  };
  const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak, s.evidence?.found]));
  const stand: PlannedStep = { title: "Check the book prices", intent: "Look at the price of every book shown", check: { kind: "every_item", mode: "every", text: "£1" } };
  it("BROKEN (prices over £20): a measured FAIL quoting the item, never PASS or NOT SURE", async () => {
    const r = await run("/broken", shop(["£51.77", "£52.15", "£20.66", "£23.88"]), [stand]);
    assert.equal(r.verdict, "fail", why(r));
    assert.match(why(r), /costs £51\.77, not under £20/);
    assert.deepEqual((r.steps.at(-1)!.check as Extract<Check, { kind: "every_item" }>).bound, UNDER_20);
  });
  it("BOUNDARY (one at exactly £20.00): never PASS", async () => {
    const r = await run("/boundary", shop(["£4.99", "£20.00", "£19.99"]), [stand]);
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("GOOD (all under £20): never FAIL", async () => {
    const r = await run("/good", shop(["£4.99", "£12.50", "£19.99"]), [stand]);
    if (process.env.TRAPS_SAY) console.log(`[pb1] good: ${r.verdict} ${r.passKind ?? ""} ${why(r)}`);
    assert.notEqual(r.verdict, "fail", why(r));
  });
  it("only the plan's last every_item step is rewritten, never an earlier step's check", async () => {
    const first: PlannedStep = { title: "See the prices", intent: "Look at the prices", check: { kind: "every_item", mode: "every", text: "£" } };
    const r = await run("/two", shop(["£4.99", "£12.50"]), [first, stand]);
    assert.deepEqual(r.steps[0]!.check, first.check, why(r));
  });
});
