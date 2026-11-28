// R3: with no place or scope, the list measured is the one outside the side regions (aside, nav, footer), never a
// pick of two; a scope that names the sidebar list never falls back to the main list. Invented pages only.
//   node --test --test-concurrency=3 cli/consistency-traps-R3.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { bothEyes, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const ASIDE = `<aside class="learn"><h3>Linden Notes</h3><ul><li>Read the guide</li><li>Ask Wren Talmadge</li></ul><ul><li>Blog</li><li>Forum</li></ul></aside>`;
const page = (main: string, aside = ASIDE) => `<!doctype html><title>Todos</title>${aside}<section class="app"><h1>todos</h1>${main}<footer><ul class="filters"><li><a href="#/">All</a></li><li><a href="#/active">Active</a></li></ul></footer></section>`;
const ONLY_PEARS: GoalOutcome = { kind: "quantified", target: "pears", quantifier: "only" };
const card = (o: GoalOutcome): GoalCard => ({ version: 1, goal: "Open the Active filter and check only pears is listed", host: "127.0.0.1", actions: ["open the Active filter"], effect: "look", outcomes: [o], tokens: ["only"] });

let browser: Browser;
let tab: Page;
before(async () => {
  browser = await launch();
  tab = await browser.newPage();
});
after(async () => {
  await browser?.close();
});
const state = async (html: string, o: GoalOutcome = ONLY_PEARS) => {
  await tab.setContent(html);
  const c = card(o);
  return bothEyes(o, await readCardFacts(tab, c), 0, c);
};

describe("R3: the one list outside side regions", () => {
  it("a main list of pears beside an aside with two lists, no place: held", async () => {
    const s = await state(page(`<ul class="todo-list"><li>pears</li></ul>`));
    assert.equal(s.held, true, s.why);
  });
  it("TRAP the only list outside the aside shows apples, for only pears: not held", async () => {
    const s = await state(page(`<ul class="todo-list"><li>apples</li></ul>`));
    assert.equal(s.held, false, s.why);
  });
  it("TRAP two main lists plus an aside: unmeasured, never a pick", async () => {
    const s = await state(page(`<ul class="todo-list"><li>pears</li></ul><ul class="done-list"><li>apples</li></ul>`));
    assert.equal(s.held, undefined, s.why);
  });
  it("TRAP a scope naming the sidebar list never falls back to the main list", async () => {
    const s = await state(page(`<ul class="todo-list"><li>pears</li></ul>`), { ...ONLY_PEARS, scope: "Linden Notes" });
    assert.notEqual(s.held, true, s.why);
  });
  it("TRAP a page whose only list is in an aside: as before (that list is read)", async () => {
    const s = await state(`<!doctype html><title>Todos</title><main><h1>todos</h1></main><aside><ul><li>apples</li></ul></aside>`);
    assert.equal(s.held, false, s.why);
  });
});
