// F6: an icon font's glyph (a private-use character) folds to a space, as a picture between words is, both in
// fold.ts and in the page's carried copies. A row whose only mark is such a glyph, quoted with a space, is the
// page's own line; a row the page doesn't have, a quote of only the goal's words, or the icon on another row never
// pass. Invented names only.
//   node --test --test-concurrency=3 cli/consistency-traps-F6.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { wordsOnScreen } from "../packages/scanner/src/tester/check.ts";
import { fold } from "../packages/scanner/src/tester/fold.ts";
import { judgedOutcome } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const GLYPH = "";
const OUTLINE = [
  `- heading "Linden Film Awards 2015" [level=1] [ref=e1]`,
  `- table [ref=e2]:`,
  `  - row "Title Nominations Awards Best Picture" [ref=e3]`,
  `  - row "Lantern Hall 6 2 ${GLYPH}" [ref=e4]`,
  `  - row "Quill Road 6 3" [ref=e5]`,
  `  - row "Fern Street 4 1" [ref=e6]`,
].join("\n");
const AWAY = OUTLINE.replace(`Lantern Hall 6 2 ${GLYPH}`, "Lantern Hall 6 2").replace("Fern Street 4 1", `Fern Street 4 1 ${GLYPH}`);
const GOAL = "Click the 2015 year and check Lantern Hall is the film marked as Best Picture";
const holds = (evidence: string[]) => ({ verdict: "holds", reasoning: "The Lantern Hall row carries the Best Picture mark.", evidence });

describe("fold: private-use glyphs", () => {
  it("are a space", () => {
    assert.equal(fold(`Lantern Hall 6 2 ${GLYPH}`), "Lantern Hall 6 2");
    assert.equal(fold(`a${GLYPH}b`), "a b");
    assert.equal(fold("Lantern Hall"), "Lantern Hall", "letters unchanged");
  });
});

describe("F6: a judge's quote of a row with an icon", () => {
  it("the glyph-only cell's row quoted with a space: holds", () => {
    const out = judgedOutcome(holds([`row "Lantern Hall 6 2 "`]), OUTLINE, false, { claim: GOAL, goal: GOAL });
    assert.equal(out.verdict, "holds", out.reason);
  });
  it("TRAP a row the page doesn't have: not sure", () => {
    const out = judgedOutcome(holds([`row "Lantern Hall 7 3 "`]), OUTLINE, false, { claim: GOAL, goal: GOAL });
    assert.equal(out.verdict, "not_sure", out.reason);
  });
  it("TRAP a quote of only the goal's words proves nothing", () => {
    const out = judgedOutcome(holds(["Lantern Hall"]), OUTLINE, false, { claim: GOAL, goal: GOAL });
    assert.notEqual(out.verdict, "holds", out.reason);
  });
  it("TRAP the icon on another row, the quote naming the Lantern Hall row: no more trust than the bare row quote had before", () => {
    // The fold only stops a real line from being refused. A bare quote of that row's words was already the page's
    // own line before this fold (the judge's quote rule reads a row by its words); the glyph never adds to it.
    const withGlyph = judgedOutcome(holds([`row "Lantern Hall 6 2 ${GLYPH}"`]), AWAY, false, { claim: GOAL, goal: GOAL });
    const bare = judgedOutcome(holds([`row "Lantern Hall 6 2"`]), AWAY, false, { claim: GOAL, goal: GOAL });
    assert.equal(withGlyph.verdict, bare.verdict);
    const glyphOnly = judgedOutcome(holds([GLYPH]), OUTLINE, false, { claim: GOAL, goal: GOAL });
    assert.notEqual(glyphOnly.verdict, "holds", "a quote of the glyph alone proves nothing");
  });
});

describe("in the page: the carried fold agrees", () => {
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launch();
    page = await browser.newPage();
  });
  after(async () => {
    await browser?.close();
  });
  it("wordsOnScreen reads a glyph as a space", async () => {
    await page.setContent(`<p>Lantern${GLYPH}Hall</p>`);
    assert.equal(await page.evaluate(wordsOnScreen, "Lantern Hall"), "p");
  });
});
