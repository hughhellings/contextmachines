// F3: a native select counts as a list, found by its name (its label or the words beside it): its shown options are
// its items. A placeholder option makes the count unclear, hidden options never count, and two selects named alike
// are never a pick. "choices" and "options" name the items. Invented names only.
//   node --test --test-concurrency=3 cli/consistency-traps-F3.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { ITEM_NOUN, type GoalCard, type GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { bothEyes, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const opts = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `<option value="d${from + i}">Fern Item ${from + i}</option>`).join("");
const FORM = (select: string, more = "") => `<!doctype html><title>Linden form</title><h1>Linden Form Test Page</h1><form><table>
<tr><td>Username:</td><td><input name="u"></td></tr>
<tr><td>Dropdown:</td><td>${select}</td></tr>${more}
</table><ul><li>Help</li><li>Contact</li></ul></form>`;
const COUNT6: GoalOutcome = { kind: "count", target: "choices", count: 6, scope: "Dropdown" };
const card = (o: GoalOutcome): GoalCard => ({ version: 1, goal: "Check the Dropdown on the Linden form has six choices, Fern Item 1 to Fern Item 6", host: "127.0.0.1", actions: [], effect: "look", outcomes: [o], tokens: ["6"] });

let browser: Browser;
let tab: Page;
before(async () => {
  browser = await launch();
  tab = await browser.newPage();
});
after(async () => {
  await browser?.close();
});
const state = async (html: string, o: GoalOutcome = COUNT6) => {
  await tab.setContent(html);
  const c = card(o);
  return bothEyes(o, await readCardFacts(tab, c), 0, c);
};

describe("item nouns", () => {
  it("choices and options name the items", () => {
    for (const w of ["choice", "choices", "option", "options", "items", "rows"]) assert.ok(ITEM_NOUN.test(w), w);
  });
});

describe("F3: a native select as a list", () => {
  it("six options in the select named by the words in the cell before it: held", async () => {
    const s = await state(FORM(`<select name="dropdown">${opts(6)}</select>`));
    assert.equal(s.held, true, s.why);
  });
  it("named by its own label: held", async () => {
    const s = await state(`<!doctype html><title>F</title><h1>Form</h1><label for="dd">Dropdown</label> <select id="dd">${opts(6)}</select>`);
    assert.equal(s.held, true, s.why);
  });
  it("TRAP 5 real options plus a placeholder, claim 6: never held", async () => {
    const s = await state(FORM(`<select name="dropdown"><option value="" disabled selected>Choose an item</option>${opts(5)}</select>`));
    assert.notEqual(s.held, true, s.why);
  });
  it("TRAP claim 6 against 7 options: not held", async () => {
    const s = await state(FORM(`<select name="dropdown">${opts(7)}</select>`));
    assert.equal(s.held, false, s.why);
  });
  it("TRAP 5 shown options plus a hidden one, claim 6: never held", async () => {
    const s = await state(FORM(`<select name="dropdown">${opts(5)}<option value="d6" hidden>Fern Item 6</option></select>`));
    assert.notEqual(s.held, true, s.why);
  });
  it("TRAP a hidden select is never counted", async () => {
    const s = await state(FORM(`<select name="dropdown" style="display:none">${opts(6)}</select>`));
    assert.notEqual(s.held, true, s.why);
  });
  it("TRAP two selects both named Dropdown: unmeasured", async () => {
    const s = await state(FORM(`<select name="dropdown">${opts(6)}</select>`, `<tr><td>Dropdown:</td><td><select name="d2">${opts(6, 10)}</select></td></tr>`));
    assert.equal(s.held, undefined, s.why);
  });
});
