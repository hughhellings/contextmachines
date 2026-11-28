// Fix 6: the goal card never contradicts on page structure it can't read, and never lets that loosening pass a
// wrong value. Three readings change (packages/scanner/src/tester/outcome.ts):
//   - a caption or title row (the label alone in its row) reads the rows under it, never "empty";
//   - the same number with its unit spelt another way ("m s-1" for "metres per second") is unmeasured, not contrary;
//   - a value whose place is a row of the table its scope names (no action opens it) is read in that row, by the
//     column the target heads, and the page's heading naming the table's page never contradicts it.
// Each loosening has its trap: a wrong value in the named row, a caption row over another number, and a place that
// really is another product's page all stay not_held. Pages are invented; headless browser only.
//   node --test --test-concurrency=2 cli/consistency-traps-FR6.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { CARD_RULES_VERSION, GOAL_CARD_SYSTEM, GOAL_CARD_SCHEMA, uncoveredTokens } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { cardGate, readCardFacts, rowKeyed, sameNumberOtherUnit, type PageFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const card = (c: Partial<GoalCard>): GoalCard => ({ version: 1, goal: "g", host: "localhost", actions: [], effect: "look", outcomes: [], tokens: [], ...c });

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function factsOn(html: string, c: GoalCard): Promise<PageFacts | undefined> {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    return await readCardFacts(page, c);
  } finally {
    await page.close();
  }
}
async function gateOn(html: string, c: GoalCard) {
  const f = await factsOn(html, c);
  return cardGate({ card: c, end: f, start: f, beforeLast: undefined, actionsDone: 0, write: false, keptProof: false, downloaded: false });
}

// ---- A releases table (invented runtime "Quill"): the row key is the place less the page's own name.
const RELEASES_GOAL = "Check the releases table says Quill v22 is codenamed Jod and was first released on Apr 24, 2024";
const RELEASES = card({
  goal: RELEASES_GOAL,
  outcomes: [
    { kind: "value", target: "codename", value: "Jod", scope: "releases table", place: "Quill v22" },
    { kind: "value", target: "first released", value: "Apr 24, 2024", scope: "releases table", place: "Quill v22" },
  ],
  tokens: ["24", "2024"],
});
const releases = (rows: [string, string, string][]) => `<!doctype html><html lang="en"><head><title>Quill — Quill Releases</title></head><body><main>
  <h1>Quill Releases</h1><h2>Releases</h2>
  <table><thead><tr><th>Quill</th><th>Codename</th><th>First released</th><th>Status</th><th></th></tr></thead>
  <tbody>${rows.map(([v, c, d]) => `<tr><td>${v}</td><td>${c}</td><td>${d}</td><td>LTS</td><td><button>Details</button></td></tr>`).join("")}</tbody></table>
  </main></body></html>`;

describe("FR6 traps: a place that is a table row (row key)", () => {
  it("good: the v22 row shows Jod and Apr 24, 2024: held, the heading naming the releases page no contradiction", async () => {
    const g = await gateOn(releases([["v24", "Krypton", "May 06, 2025"], ["v22", "Jod", "Apr 24, 2024"], ["v20", "Iron", "Apr 18, 2023"]]), RELEASES);
    assert.equal(g.status, "held", JSON.stringify(g));
  });

  it("trap: the v22 row shows Krypton when the claim is Jod (Jod in another row): not_held", async () => {
    const g = await gateOn(releases([["v24", "Jod", "Apr 24, 2024"], ["v22", "Krypton", "Apr 24, 2024"], ["v20", "Iron", "Apr 18, 2023"]]), RELEASES);
    assert.equal(g.status, "not_held", JSON.stringify(g));
    assert.match(g.why, /v22.*Krypton/);
  });

  it("trap: the v22 row has another date: not_held", async () => {
    const g = await gateOn(releases([["v22", "Jod", "Apr 25, 2024"], ["v20", "Jod", "Apr 24, 2024"]]), RELEASES);
    assert.equal(g.status, "not_held", JSON.stringify(g));
  });

  it("trap: no v22 row at all, Jod and the date only in other rows: never held", async () => {
    const g = await gateOn(releases([["v24", "Jod", "Apr 24, 2024"], ["v20", "Iron", "Apr 18, 2023"]]), RELEASES);
    assert.notEqual(g.status, "held", JSON.stringify(g));
  });

  it("trap: two rows hold the key (v22 twice, one wrong): never held on either", async () => {
    const g = await gateOn(releases([["v22", "Jod", "Apr 24, 2024"], ["v22", "Krypton", "Apr 24, 2024"]]), RELEASES);
    assert.notEqual(g.status, "held", JSON.stringify(g));
  });

  it("trap: a place that really names another product page (the goal opens Blue mug, the page is Red mug) stays not_held", async () => {
    const goal = "Open the Blue mug page and check the price in the details table is £20";
    const c = card({ goal, actions: ["open the Blue mug page"], outcomes: [{ kind: "value", target: "price", value: "£20", scope: "details table", place: "Blue mug" }], tokens: ["£20"] });
    assert.equal(rowKeyed(c.outcomes[0]!, c), false, "the goal opens the place: it is a page");
    // The page's own table even has a Blue mug row at £20: the page reached is still another product's.
    const html = `<!doctype html><html lang="en"><head><title>Red mug | Fixture Shop</title></head><body><main><h1>Red mug</h1>
      <h2>Details</h2><table><thead><tr><th>Item</th><th>Price</th></tr></thead><tbody><tr><td>Red mug</td><td>£35</td></tr><tr><td>Blue mug</td><td>£20</td></tr></tbody></table></main></body></html>`;
    const g = await gateOn(html, c);
    assert.equal(g.status, "not_held", JSON.stringify(g));
    assert.match(g.why, /Red mug/);
  });

  it("trap: a place that names another page with no shared word (Polo on Madame Top) is never held by its row", async () => {
    const goal = "Open the Polo page and check the price in the details table is £20";
    const c = card({ goal, actions: ["open the Polo page"], outcomes: [{ kind: "value", target: "price", value: "£20", scope: "details table", place: "Polo" }], tokens: ["£20"] });
    const html = `<!doctype html><html lang="en"><head><title>Madame Top | Fixture Shop</title></head><body><main><h1>Madame Top</h1>
      <h2>Details</h2><table><thead><tr><th>Item</th><th>Price</th></tr></thead><tbody><tr><td>Madame Top</td><td>£35</td></tr><tr><td>Polo</td><td>£20</td></tr></tbody></table></main></body></html>`;
    const g = await gateOn(html, c);
    assert.notEqual(g.status, "held", JSON.stringify(g));
  });
});

// ---- A constants table (invented): a caption row alone, then the rows under it.
const CONST_GOAL = "Check the lab lists the speed of sound in brine as exactly 1 522 680 metres per second";
const CONST = card({ goal: CONST_GOAL, outcomes: [{ kind: "value", target: "speed of sound in brine", value: "1 522 680 metres per second", quantifier: "exactly" }], tokens: ["exactly", "1", "522", "680"] });
const constants = (value: string, under = true) => `<!doctype html><html lang="en"><head><title>Lab constants</title></head><body><main><h1>Lab constants</h1>
  <table><tbody><tr><td colspan="2"><b>speed of sound in brine</b></td></tr>
  ${under ? `<tr><td>Numerical value</td><td>${value}</td></tr><tr><td>Standard uncertainty</td><td>(exact)</td></tr>` : ""}
  <tr><td colspan="2"><b>density of brine</b></td></tr><tr><td>Numerical value</td><td>1 025 kg m<sup>-3</sup></td></tr></tbody></table></main></body></html>`;

describe("FR6 traps: caption rows and unit spellings", () => {
  it("good: the caption row's value is the row under it, its unit spelt m s-1: unmeasured, never 'empty' or contrary", async () => {
    const f = await factsOn(constants("1 522 680 m s<sup>-1</sup>"), CONST);
    assert.ok(f?.outcomes[0]?.values?.some((v) => /1 522 680/.test(v)), JSON.stringify(f?.outcomes[0]));
    const g = cardGate({ card: CONST, end: f, start: f, beforeLast: undefined, actionsDone: 0, write: false, keptProof: false, downloaded: false });
    assert.equal(g.status, "unmeasured", JSON.stringify(g));
    assert.match(g.why, /unit written another way/);
  });

  it("good: the value written as the goal writes it under the caption row: held", async () => {
    const g = await gateOn(constants("1 522 680 metres per second"), CONST);
    assert.equal(g.status, "held", JSON.stringify(g));
  });

  it("trap: a caption row followed by a value row with a different number: not_held", async () => {
    const g = await gateOn(constants("1 522 681 m s<sup>-1</sup>"), CONST);
    assert.equal(g.status, "not_held", JSON.stringify(g));
  });

  it("trap: the same number in another unit (km h-1 for metres per second... k is no metres): not_held", async () => {
    const g = await gateOn(constants("1 522 680 km h<sup>-1</sup>"), CONST);
    assert.equal(g.status, "not_held", JSON.stringify(g));
  });

  it("trap: a caption row with nothing under it is read as nothing, never held", async () => {
    const g = await gateOn(constants("", false), CONST);
    assert.notEqual(g.status, "held", JSON.stringify(g));
  });
});

describe("FR6 traps: pure rules", () => {
  it("only a different number, or a unit that abbreviates other words, is contrary", () => {
    assert.equal(sameNumberOtherUnit("299 792 458 m s-1", "299 792 458 metres per second"), true);
    assert.equal(sameNumberOtherUnit("299 792 459 m s-1", "299 792 458 metres per second"), false);
    assert.equal(sameNumberOtherUnit("2 months", "2 years"), false);
    assert.equal(sameNumberOtherUnit("5 km", "5 miles"), false);
    assert.equal(sameNumberOtherUnit("£20", "20 pounds"), false, "an amount is money, never a unit spelt another way");
    assert.equal(sameNumberOtherUnit("1 299 792 458 m s-1", "299 792 458 metres per second"), false, "a longer number is another number");
  });

  it("a row key only where nothing opens the place and a scope names the table", () => {
    assert.equal(rowKeyed(RELEASES.outcomes[0]!, RELEASES), true);
    assert.equal(rowKeyed({ kind: "value", place: "Quill v22" }, RELEASES), false, "no scope: a page");
    assert.equal(rowKeyed({ kind: "text", place: "Quill v22", scope: "releases table" }, RELEASES), false, "only a value");
    assert.equal(rowKeyed({ kind: "value", place: "Quill v22", scope: "releases table" }, { actions: [], goal: "Go to the Quill v22 page and check its codename in the releases table is Jod" }), false);
  });

  it("the card prompt has one place definition, and a bound on every item stays on the quantified outcome", () => {
    assert.equal(CARD_RULES_VERSION, 6);
    assert.doesNotMatch(GOAL_CARD_SYSTEM, /the page or item the outcome must be on/);
    assert.match(GOAL_CARD_SYSTEM, /place is only a page the goal opens; an item inside a named table or list is no page/);
    assert.match(GOAL_CARD_SYSTEM, /Never a separate value outcome for the bound/);
    assert.doesNotMatch(GOAL_CARD_SCHEMA.properties.outcomes.items.properties.place.description, /page or item/);
    const goal = "Check every room in the rooms table sleeps at least 2";
    const one = { goal, actions: [], outcomes: [{ kind: "quantified" as const, target: "guests", value: "at least 2", quantifier: "every" as const, scope: "rooms table" }] };
    assert.deepEqual(uncoveredTokens(one), [], "the bound's 'at least' and 2 are covered by the one quantified outcome");
    assert.deepEqual(uncoveredTokens({ ...one, outcomes: [{ kind: "quantified" as const, target: "guests", value: "2", quantifier: "every" as const }] }), ["at least"], "a bound left out is still missing");
    assert.doesNotMatch(GOAL_CARD_SYSTEM, /Node\.js|Jod|every course/, "the prompt's examples are invented, never a bench goal's");
  });
});

// ---- Review fixes: each loosening above has the wrong-PASS it could let through pinned here.
describe("FR6 traps: a row key never matches the wrong row", () => {
  it("trap: words the title says are left out, but a row with other words of its own is no key (Red mug for Blue mug)", async () => {
    const goal = "Check the price list says the Blue mug costs £20";
    const c = card({ goal, outcomes: [{ kind: "value", target: "price", value: "£20", scope: "price list", place: "Blue mug" }], tokens: ["£20"] });
    assert.equal(rowKeyed(c.outcomes[0]!, c), true);
    const html = `<!doctype html><html lang="en"><head><title>Blue Pottery</title></head><body><main><h1>Blue Pottery</h1>
      <h2>Price list</h2><table><thead><tr><th>Item</th><th>Price</th></tr></thead><tbody><tr><td>Red mug</td><td>£20</td></tr><tr><td>Teapot</td><td>£40</td></tr></tbody></table></main></body></html>`;
    const g = await gateOn(html, c);
    assert.notEqual(g.status, "held", JSON.stringify(g));
  });

  it("trap: v22.1 is no v22 row", async () => {
    const goal = "Check the releases table says Quill v22 is codenamed Jod";
    const c = card({ goal, outcomes: [{ kind: "value", target: "codename", value: "Jod", scope: "releases table", place: "Quill v22" }], tokens: [] });
    const g = await gateOn(releases([["v22.1", "Jod", "Apr 24, 2024"], ["v20", "Iron", "Apr 18, 2023"]]), c);
    assert.notEqual(g.status, "held", JSON.stringify(g));
    const f = await factsOn(releases([["v22.1", "Jod", "Apr 24, 2024"], ["v20", "Iron", "Apr 18, 2023"]]), c);
    assert.equal(f?.outcomes[0]?.row, undefined, "no row is read as the v22 row");
  });

  it("trap: a scope naming a table that isn't there never reads another table's row", async () => {
    const goal = "Check the price list says the Polo shirt costs £35";
    const c = card({ goal, outcomes: [{ kind: "value", target: "price", value: "£20", scope: "price list", place: "Polo shirt" }], tokens: [] });
    const html = `<!doctype html><html lang="en"><head><title>Fixture Shop</title></head><body><main><h1>Fixture Shop</h1>
      <h2>Prices</h2><p>Polo shirt: £35</p>
      <h2>Recently viewed by others</h2><table><thead><tr><th>Item</th><th>Price</th></tr></thead><tbody><tr><td>Polo shirt (used)</td><td>£20</td></tr></tbody></table></main></body></html>`;
    const f = await factsOn(html, c);
    assert.equal(f?.outcomes[0]?.row, undefined, "the other table's row is never the place's row");
    const g = cardGate({ card: c, end: f, start: f, beforeLast: undefined, actionsDone: 0, write: false, keptProof: false, downloaded: false });
    assert.notEqual(g.status, "held", JSON.stringify(g));
  });

  it("good: the row key still matches when the row cell repeats the page's name (Quill v22 on a Quill page)", async () => {
    const goal = "Check the releases table says Quill v22 is codenamed Jod";
    const c = card({ goal, outcomes: [{ kind: "value", target: "codename", value: "Jod", scope: "releases table", place: "Quill v22" }], tokens: [] });
    const g = await gateOn(releases([["Quill v22", "Jod", "Apr 24, 2024"], ["Quill v20", "Iron", "Apr 18, 2023"]]), c);
    assert.equal(g.status, "held", JSON.stringify(g));
  });
});

describe("FR6 traps: a label beside its own empty cell is no caption row", () => {
  it("trap: Subtotal £120 / Discount (empty) / Total £20: discount £20 is never held", async () => {
    const goal = "Check the order summary shows a discount of £20";
    const c = card({ goal, outcomes: [{ kind: "value", target: "discount", value: "£20", scope: "order summary" }], tokens: ["£20"] });
    const html = `<!doctype html><html lang="en"><head><title>Your order</title></head><body><main><h1>Your order</h1>
      <h2>Order summary</h2><table><tbody><tr><td>Subtotal</td><td>£120</td></tr><tr><td>Discount</td><td></td></tr><tr><td>Total</td><td>£20</td></tr></tbody></table></main></body></html>`;
    const g = await gateOn(html, c);
    assert.notEqual(g.status, "held", JSON.stringify(g));
  });
});

describe("FR6 traps: a bound on every item is read per item", () => {
  const goal = "Check every room in the rooms list sleeps at least 2";
  const c = card({ goal, outcomes: [{ kind: "quantified", target: "guests", value: "at least 2", quantifier: "every", scope: "rooms list" }], tokens: ["every", "at least", "2"] });
  const page = (rows: string[]) => `<!doctype html><html lang="en"><head><title>Fixture Inn</title></head><body><main><h1>Fixture Inn</h1>
    <h2>Rooms list</h2><ul>${rows.map((r) => `<li>${r}</li>`).join("")}</ul></main></body></html>`;
  it("trap: rooms sleeping 1 and 1: never held", async () => {
    const g = await gateOn(page(["Attic room: sleeps 1", "Garden room: sleeps 1"]), c);
    assert.equal(g.status, "not_held", JSON.stringify(g));
  });
  it("trap: a price bound on items at £10 and £12 is never held", async () => {
    const pc = card({ goal: "Check every course in the course list costs at least £20", outcomes: [{ kind: "quantified", target: "price", value: "at least £20", quantifier: "every", scope: "course list" }], tokens: ["every", "at least", "£20"] });
    const html = `<!doctype html><html lang="en"><head><title>Fixture School</title></head><body><main><h1>Fixture School</h1>
      <h2>Course list</h2><ul><li>Intro course price £10</li><li>Advanced course price £12</li></ul></main></body></html>`;
    const g = await gateOn(html, pc);
    assert.equal(g.status, "not_held", JSON.stringify(g));
  });
  it("trap: an item with no number, or two, leaves it not known, never held", async () => {
    const g = await gateOn(page(["Attic room: sleeps 2", "Garden room: ask us"]), c);
    assert.notEqual(g.status, "held", JSON.stringify(g));
    const two = await gateOn(page(["Attic room: sleeps 2", "Garden room 3: sleeps 1"]), c);
    assert.notEqual(two.status, "held", JSON.stringify(two));
  });
  it("good: every room's one number keeps the bound: held", async () => {
    const g = await gateOn(page(["Attic room: sleeps 2", "Garden room: sleeps 4"]), c);
    assert.equal(g.status, "held", JSON.stringify(g));
  });
});

describe("FR6 traps: short units that may be other units stay contrary", () => {
  it("one letter alone, or letters the long word lacks, abbreviate nothing", () => {
    for (const [shown, want] of [["5 m", "5 miles"], ["5 min", "5 months"], ["5 mi", "5 metres"], ["10 g", "10 gallons"], ["2 m", "2 months"]] as const) {
      assert.equal(sameNumberOtherUnit(shown, want), false, `${shown} vs ${want}`);
    }
  });
  it("real abbreviations still read as the same unit", () => {
    assert.equal(sameNumberOtherUnit("3 hrs", "3 hours"), true);
    assert.equal(sameNumberOtherUnit("5 km/h", "5 kilometres per hour"), true);
    assert.equal(sameNumberOtherUnit("30 mph", "30 miles per hour"), true);
    assert.equal(sameNumberOtherUnit("5 mins", "5 minutes"), false, "four letters is no short part");
    assert.equal(sameNumberOtherUnit("5 min", "5 minutes"), true);
  });
});
