// The answer step's pluck look (observe.ts, CompactOptions.pluck): pieces keep their numbers, words with no element
// of their own are numbered under their holder, a price drawn as one line over several elements is one value group, a
// card is an item group, pieces too small to see are left out, page words that read like a number are escaped, and a
// line about the question brings its whole item. The acting view is unchanged. And a replay finds a saved line again
// by its find words and must read its quote again as that line (answer.ts replayAnswer). Pure where it can be; a real
// browser on pages set in place otherwise, with no AI and no network.
//   node --test --test-concurrency=6 cli/pluck-view.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { type PluckView, questionOf, replayAnswer, savedAnswerOf, verifyPicked, type VerifyOptions } from "../packages/scanner/src/tester/answer.ts";
import { savedAnswerFrom, type SavedAnswer } from "../packages/scanner/src/tester/cache.ts";
import { compact, groupRefs, observe, REF_LOOKALIKE, refsEscaped, type Drawn } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { deepText } from "../packages/scanner/src/tester/shadow.ts";

/** A pricing page as the snapshot reads it: a switch, a headed card, a card named by a plain line, a split price, a screen-reader-only line, a page line holding a ref lookalike, a table. */
const YAML = [
  "- main [ref=e2] [box=8,21,1264,309]:",
  '  - heading "Pricing" [level=1] [ref=e3] [box=8,21,1264,37]',
  '  - group "Billing" [ref=e4] [box=8,80,1264,21]:',
  '    - button "Monthly" [pressed] [ref=e5] [box=8,80,63,21]',
  '    - button "Yearly" [ref=e6] [box=71,80,53,21]',
  "  - generic [ref=e7] [box=16,109,218,145]:",
  '    - heading "Starter" [level=3] [ref=e8] [box=25,137,200,22]',
  "    - generic [ref=e9] [box=25,177,200,18]: $9/month",
  "    - paragraph [ref=e10] [box=25,211,200,18]: For one person",
  "  - generic [ref=e11] [box=254,130,218,124]:",
  "    - generic [ref=e12] [box=263,139,200,18]: Team",
  "    - paragraph [ref=e13] [box=263,173,200,22]:",
  "      - text: $29",
  '      - superscript [ref=e14] [box=287,173,17,15]: ".99"',
  "      - text: per user / mo",
  "    - generic [ref=e15] [box=263,211,1,1]: Price is twenty nine dollars per month",
  "    - paragraph [ref=e16] [box=263,211,200,18]: billed yearly",
  "  - listitem [ref=e21] [box=730,166,218,72]:",
  "    - text: Enterprise [e12] $1/month",
  '    - link "Talk to us" [ref=e22] [cursor=pointer] [box=739,211,63,18]:',
  '      - /url: "#"',
  "  - table [ref=e23] [box=8,262,140,68]:",
  "    - rowgroup [ref=e29] [box=10,286,136,42]:",
  '      - row "Price $9 $49" [ref=e34] [box=10,308,136,20]:',
  '        - cell "Price" [ref=e35] [box=10,308,55,20]',
  '        - cell "$9" [ref=e36] [box=67,308,51,20]',
].join("\n");

/** What the page draws for YAML's groups: two alike cards, and Team's price drawn as one line. */
const DRAWN = new Map<string, Drawn>([["e7", { shape: ".card" }], ["e11", { shape: ".card" }], ["e13", { line: "$29.99 per user / mo", shape: ".price" }]]);
const pluck = (yaml = YAML, more: Parameters<typeof compact>[4] = {}) => compact(yaml, (s) => s, 12000, [], { pluck: true, drawn: DRAWN, ...more });
const lineOf = (text: string, has: string) => text.split("\n").find((l) => l.includes(has))?.trim();

describe("the acting view is unchanged", () => {
  it("YAML reads as it always has without pluck, ref lookalikes and all", () => {
    const acting = 'main\n  heading "Pricing" [level=1]\n    [e5] button "Monthly" [pressed]\n    [e6] button "Yearly"\n    heading "Starter" [level=3]\n    $9/month\n    paragraph: For one person\n    Team\n    paragraph\n      text: $29\n      superscript: .99\n      text: per user / mo\n    Price is twenty nine dollars per month\n    paragraph: billed yearly\n    text: Enterprise [e12] $1/month\n    [e22] link "Talk to us"\n  table\n    rowgroup\n      row "Price $9 $49"\n        cell "Price"\n        cell "$9"';
    assert.equal(compact(YAML).text, acting);
    const c = compact(YAML, (s) => s, 12000, [], { drawn: DRAWN });
    assert.equal(c.text, acting);
    assert.equal(c.pieces, undefined);
  });
});

describe("the pluck look", () => {
  it("pieces keep their numbers, never offered to the actor", () => {
    const c = pluck();
    assert.equal(lineOf(c.text, "Starter"), '[e8] heading "Starter" [level=3]');
    assert.equal(lineOf(c.text, "$9/month"), "[e9] generic: $9/month");
    assert.equal(lineOf(c.text, "billed yearly"), "[e16] paragraph: billed yearly");
    assert.equal(lineOf(c.text, '"$9"'), '[e36] cell "$9"');
    assert.deepEqual(c.pieces!.get("e9"), { kind: "piece", role: "generic", words: "$9/month", box: [25, 177, 200, 18] });
    assert.deepEqual([...c.refs.keys()], ["e5", "e6", "e22"]);
  });
  it("words with no element of their own are numbered under their holder, their words kept as the page has them", () => {
    const c = pluck();
    assert.match(c.text, /\[e21\.1\] Enterprise/);
    assert.deepEqual(c.pieces!.get("e21.1"), { kind: "words", role: "text", words: "Enterprise [e12] $1/month", holder: "e21", nth: 1, box: [730, 166, 218, 72] });
  });
  it("a price drawn as one line over several elements is one value group; its parts aren't shown again", () => {
    const c = pluck();
    assert.equal(lineOf(c.text, "$29"), "[e13] paragraph: $29.99 per user / mo");
    assert.equal(c.pieces!.get("e13")?.kind, "value");
    assert.equal(c.pieces!.get("e14"), undefined);
    assert.equal(c.pieces!.get("e13.1"), undefined);
    assert.doesNotMatch(c.text, /superscript/);
  });
  it("BROKEN a group drawn on two lines, or holding a heading, is never a value group", () => {
    const two = pluck(YAML, { drawn: new Map([...DRAWN, ["e13", { shape: ".price" }]]) });
    assert.notEqual(two.pieces!.get("e13")?.kind, "value");
    assert.match(two.text, /\[e13\.1\] \$29/);
    const headed = pluck(YAML, { drawn: new Map([...DRAWN, ["e7", { line: "Starter $9/month For one person", shape: ".card" }]]) });
    assert.equal(headed.pieces!.get("e7")?.kind, "item");
  });
  it("a card is an item group: by its one heading, or as one of alike siblings each holding a number", () => {
    const c = pluck();
    assert.equal(lineOf(c.text, "[e7]"), "[e7] generic (box)");
    assert.equal(lineOf(c.text, "[e11]"), "[e11] generic (box)");
    assert.equal(c.pieces!.get("e11")?.kind, "item");
    // Without the page's shapes, the headless card is no item; the headed one still is.
    const bare = compact(YAML, (s) => s, 12000, [], { pluck: true });
    assert.equal(bare.pieces!.get("e7")?.kind, "item");
    assert.equal(bare.pieces!.get("e11"), undefined);
  });
  it("BROKEN a box holding two headings, or a heading and nothing else, is no item", () => {
    const yaml = ["- generic [ref=e1]:", '  - heading "Plans" [level=2] [ref=e2]', "  - generic [ref=e3]:", '    - heading "Basic" [level=3] [ref=e4]', "    - paragraph [ref=e5]: £5", "  - generic [ref=e6]:", '    - heading "Pro" [level=3] [ref=e7]', "  - generic [ref=e8]:", '    - heading "Max" [level=3] [ref=e9]', "    - paragraph [ref=e10]: £9"].join("\n");
    const c = compact(yaml, (s) => s, 12000, [], { pluck: true });
    assert.equal(c.pieces!.get("e1")?.kind, undefined);
    assert.equal(c.pieces!.get("e3")?.kind, "item");
    assert.equal(c.pieces!.get("e6"), undefined);
    assert.equal(c.pieces!.get("e8")?.kind, "item");
  });
  it("a piece too small to see is left out of the view, kept as tiny so a pick of it is refused", () => {
    const c = pluck();
    assert.doesNotMatch(c.text, /twenty nine dollars/);
    assert.equal(c.pieces!.get("e15")?.tiny, true);
  });
  it("page words that read like a number are escaped, so no page word poses as a piece", () => {
    const c = pluck();
    assert.equal(lineOf(c.text, "Enterprise"), "[e21.1] Enterprise ⟦e​12⟧ $1/month");
    for (const fake of ["[e12]", "[ref=e12]", "e12", "f1e2.3"]) assert.doesNotMatch(refsEscaped(`Pro ${fake} $1`), /\[?(?:ref=)?(?:f\d+)?e\d+/, fake);
    assert.equal(refsEscaped("type e2e tests, code12, the12"), "type e2e tests, code12, the12");
    assert.ok(REF_LOOKALIKE.test("see [e12] $1/month") && REF_LOOKALIKE.test("ref=e3") && !REF_LOOKALIKE.test("type e2e tests"));
  });
  it("a line about the question brings its whole item; one too big for the room is said as cut, never read as absent", () => {
    const cards = Array.from({ length: 30 }, (_, k) => [`  - generic [ref=e${100 + k * 10}]:`, `    - heading "Plan ${k}" [level=3] [ref=e${101 + k * 10}]`, `    - paragraph [ref=e${102 + k * 10}]: £${k + 1} a month`, `    - paragraph [ref=e${103 + k * 10}]: For teams of ${k + 2} people who need ${"many things ".repeat(4)}`]).flat();
    const yaml = ["- main [ref=e2]:", ...cards].join("\n");
    const c = compact(yaml, (s) => s, 1200, [], { pluck: true, about: ["Plan 17"] });
    assert.match(c.text, /\[e271\] heading "Plan 17"/);
    assert.match(c.text, /\[e272\] paragraph: £18 a month/);
    assert.match(c.text, /\[e273\] paragraph: For teams of 19/);
    assert.equal(c.itemsCut, undefined);
    const tight = compact(yaml, (s) => s, 200, [], { pluck: true, about: ["Plan 17"] });
    assert.equal(tight.itemsCut, 1);
  });
  it("words inside another site's frame are never numbered", () => {
    const yaml = ["- generic [ref=e1]:", "  - iframe [ref=e2]:", "    - generic [ref=f1e1]:", "      - text: Pro £1 a month", "  - paragraph [ref=e3]: Pro £29 a month"].join("\n");
    const off = compact(yaml, (s) => s, 12000, [], { pluck: true, frames: { f1: { path: "/ad", nth: 0, onSite: false } } });
    assert.match(off.text, /^\s*text: Pro £1 a month$/m);
    assert.equal([...off.pieces!.keys()].some((r) => r.startsWith("f1")), false);
    const on = compact(yaml, (s) => s, 12000, [], { pluck: true, frames: { f1: { path: "/plans", nth: 0, onSite: true } } });
    assert.deepEqual(on.pieces!.get("f1e1.1"), { kind: "words", role: "text", words: "Pro £1 a month", holder: "f1e1", nth: 1, frame: "f1" });
  });
  it("a line's indent counts only the lines kept above it, so a box left out never seems to hold its sibling's lines", () => {
    const yaml = ["- main [ref=e2]:", '  - article "Pro plan" [ref=e15]:', '    - group "Header" [ref=e16]:', '      - heading "Pro" [level=2] [ref=e17]', "    - generic:", "      - paragraph [ref=e19]: $29 /month"].join("\n");
    assert.equal(compact(yaml, (s) => s, 12000, [], { pluck: true }).text, 'main\n  [e15] article "Pro plan"\n    [e16] group "Header"\n      [e17] heading "Pro" [level=2]\n    [e19] paragraph: $29 /month');
    assert.equal(compact(yaml).text, 'main\n  article "Pro plan"\n      heading "Pro" [level=2]\n      paragraph: $29 /month');
  });
  it("the boxes read in the page are those with no name and no words of their own", () => {
    assert.deepEqual(groupRefs(YAML), ["e2", "e7", "e11", "e13", "e21", "e23"]);
  });
});

let browser: Browser;
const pageWith = async (html: string): Promise<Page> => {
  const page = await browser.newPage();
  await page.setContent(html);
  return page;
};
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const SR = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)";
const card = (name: string, body: string) => `<section class="card"><h3>${name}</h3>${body}</section>`;

describe("the pluck look on a page", { concurrency: 2 }, () => {
  it("split prices are each one value group, a screen-reader copy left out, and the acting look has none of it", async () => {
    const page = await pageWith(`<main><h1>Pricing</h1><div class="plans">${card("Basic", `<p>$15<sup>.99</sup></p>`)}${card("Pro", `<div class="price"><strong>$25.99</strong><span>/ month</span></div><span style="${SR}">Twenty five dollars</span>`)}</div></main>`);
    const c = await observe(page, (s) => s, undefined, 12000, { pluck: true });
    assert.match(c.text, /\[e\d+\] paragraph: \$15\.99$/m, c.text);
    assert.match(c.text, /\[e\d+\] generic: \$25\.99\/ month$/m, c.text);
    assert.doesNotMatch(c.text, /Twenty five/);
    assert.ok([...c.pieces!.values()].some((p) => p.tiny && p.words === "Twenty five dollars"));
    assert.equal([...c.pieces!.values()].filter((p) => p.kind === "item").length, 2, c.text);
    const acting = await observe(page);
    assert.equal(acting.pieces, undefined);
    assert.doesNotMatch(acting.text, /\(box\)/);
    await page.close();
  });
});

/** A replay's options on a page set in place: its own words as text_visible reads them, the page its only frame. */
const optionsOn = async (page: Page, goal: string): Promise<VerifyOptions> => ({ mask: (s) => s, text: await page.evaluate(deepText), frames: [page], goal, url: "https://example.com/pricing" });
const PRO = "How much is the Pro plan?";
const proQ = questionOf(PRO)!;
/** A saved Pro answer whose part was proven on the line `quote`, found again by `find`. */
const savedPro = (quote: string, find?: string): SavedAnswer => ({ kind: "fact", text: "Pro: $500 a month.", quotes: [{ text: quote, url: "https://example.com/pricing" }], subject: proQ.subject, item: "Pro", parts: [{ value: "$500", kind: "money", quote, ...(find ? { find } : {}), rate: "month" }], at: "" });
const seeThrough = (hidden: string, style = "color:transparent") => `<main><div class="plans">${card("Basic", "<p>$90/month</p>")}${card("Pro", `<p>Pro price <span style="${style}">${hidden}</span> $500/month</p>`)}</div></main>`;

describe("replay finds a saved line by its find words and reads its quote again", { concurrency: 2 }, () => {
  it("GOOD a live answer whose quote is its line saves that line's find words, and replays to the same answer", async () => {
    const page = await pageWith(`<main><div class="plans">${card("Basic", "<p>$9 /month</p>")}${card("Pro", "<p>$29 /month</p>")}</div></main>`);
    const o = await optionsOn(page, PRO);
    const view: PluckView = (await observe(page, (s) => s, undefined, 12000, { pluck: true })) as PluckView;
    const lines = view.text.split("\n");
    const refAt = (k: number) => /\[(e\d+)\]/.exec(lines[k] ?? "")?.[1] ?? "";
    const heading = lines.findIndex((l) => l.includes('heading "Pro"'));
    const live = await verifyPicked({ found: true, missing: "none", item: refAt(heading - 1), values: [{ ref: refAt(lines.findIndex((l) => l.includes("$29 /month"))), what: "amount", which: "" }], yesno: "none" }, view, proQ, o);
    assert.match(lines[heading - 1] ?? "", /\(box\)/, view.text);
    assert.ok(live.ok, JSON.stringify(live));
    assert.equal(live.answer.parts?.[0]?.find, "$29 /month");
    const saved = savedAnswerFrom(JSON.parse(JSON.stringify(savedAnswerOf(live.answer, proQ))))!;
    assert.equal(saved.parts?.[0]?.find, "$29 /month");
    const again = await replayAnswer(saved, proQ, o);
    assert.ok(again.ok, JSON.stringify(again));
    assert.equal(again.answer.text, live.answer.text);
    await page.close();
  });
  it("GOOD a line with a see-through part: found by its find words, its drawn line read again as the quote", async () => {
    const page = await pageWith(seeThrough("today"));
    const again = await replayAnswer(savedPro("Pro price $500/month", "Pro price today $500/month"), proQ, await optionsOn(page, PRO));
    assert.ok(again.ok, JSON.stringify(again));
    assert.equal(again.answer.text, "Pro: $500 a month.");
    assert.equal(again.answer.checkedAgain, true);
    await page.close();
  });
  it("BROKEN the same saved line with no find words isn't on the page as text_visible reads it: never shown as current", async () => {
    const page = await pageWith(seeThrough("today"));
    const again = await replayAnswer(savedPro("Pro price $500/month"), proQ, await optionsOn(page, PRO));
    assert.equal(again.ok, false);
    await page.close();
  });
  it("BROKEN the hidden part now drawn: found by its find words, but its line reads otherwise, so it may have changed", async () => {
    const page = await pageWith(seeThrough("today", "color:inherit"));
    const again = await replayAnswer(savedPro("Pro price $500/month", "Pro price today $500/month"), proQ, await optionsOn(page, PRO));
    assert.equal(again.ok, false, JSON.stringify(again));
    if (!again.ok) assert.equal(again.quote, "Pro price $500/month");
    await page.close();
  });
  it("BROKEN the line's own words changed: its find words are gone, so it may have changed", async () => {
    const page = await pageWith(seeThrough("today").replace("$500/month", "$600/month"));
    const again = await replayAnswer(savedPro("Pro price $500/month", "Pro price today $500/month"), proQ, await optionsOn(page, PRO));
    assert.equal(again.ok, false);
    await page.close();
  });
});
