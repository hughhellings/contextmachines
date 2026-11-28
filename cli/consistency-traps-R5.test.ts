// R5: the review's holes toward a wrong PASS, closed.
// - A place's contrary is lifted as an in-page item only on the start document, and never for select, show, scroll
//   or hover (inPagePlace; R4 has the verbs).
// - A text outcome the main page lacks is unmeasured only when a same-site frame a person sees shows it: a hidden or
//   zero-size helper frame keeps the contrary, and so does an outcome with a scope or a place.
// - With no scope, side lists are dropped only when the target names a list of its own and no side list says its
//   words; a page-title-named table never stands in when a side table says the scope's words.
// - A submit named as a wizard's step ("Next", "Back", "Preview") is never the save (sameFormSubmits).
// - A short claim is never a number, and its measured third plan is held to the start-page rules.
// Invented names only.
//   node --test --test-concurrency=3 cli/consistency-traps-R5.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { intentShortfall, sameFormSubmits } from "../packages/scanner/src/tester/intent.ts";
import { bothEyes, cardGate, framedUnmeasured, readCardFacts, scopeWordsOf, type OutcomeFacts, type PageFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { planChecked, shortClaimOnly } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction, PlannedStep } from "../packages/scanner/src/tester/types.ts";

describe("R5: an in-page place only on the start document (cardGate)", () => {
  const goal = "Expand the first question and check its answer is shown";
  const card: GoalCard = { version: 1, goal, host: "127.0.0.1", actions: ["expand the first question"], effect: "look", outcomes: [{ kind: "state", target: "answer", value: "shown", place: "first question" }], tokens: [] };
  const facts = (doc: string): PageFacts => ({ outcomes: [{ scope: "none", place: { found: false, heading: "Wrenfield Help", title: "Wrenfield Help", h1s: ["Wrenfield Help"], other: "Wrenfield Help" }, states: ["expanded"] } as OutcomeFacts], page: { title: "Wrenfield Help", lang: "en", sites: [], siteWords: [], address: "", path: "", current: [], doc } });
  const gate = (start: string, end: string) => cardGate({ card, start: facts(start), end: facts(end), beforeLast: facts(start), actionsDone: 1, write: false, keptProof: false, downloaded: false });
  it("TRAP the end page is another document than the start: the contrary stays (not held)", () => {
    assert.equal(gate("doc-a", "doc-b").status, "not_held");
  });
  it("TRAP no start reading: the contrary stays", () => {
    const g = cardGate({ card, start: undefined, end: facts("doc-a"), beforeLast: undefined, actionsDone: 1, write: false, keptProof: false, downloaded: false });
    assert.equal(g.status, "not_held");
  });
  it("the start document itself: the heading naming another item is no contrary", () => {
    assert.notEqual(gate("doc-a", "doc-a").status, "not_held");
  });
});

const HIDDEN_HELPER = `<!doctype html><title>Helper</title><template id="t"></template><p>Order confirmed</p>`;
const MAIN = (frame: string) => `<!doctype html><title>Checkout</title><h1>Linden Checkout</h1><p>Review your basket.</p>${frame}`;
let browser: Browser;
let tab: Page;
let server: Server;
let origin = "";
const pages: Record<string, string> = {
  "/helper": HIDDEN_HELPER,
  "/shown": MAIN(`<iframe src="/helper" width="300" height="120"></iframe>`),
  "/none": MAIN(`<iframe src="/helper" style="display:none"></iframe>`),
  "/zero": MAIN(`<iframe src="/helper" width="0" height="0" style="border:0"></iframe>`),
  "/invisible": MAIN(`<iframe src="/helper" width="300" height="120" style="visibility:hidden"></iframe>`),
  "/ariahidden": MAIN(`<div aria-hidden="true"><iframe src="/helper" width="300" height="120"></iframe></div>`),
  "/clearframe": MAIN(`<iframe src="/helper" width="300" height="120" style="opacity:0"></iframe>`),
};
before(async () => {
  browser = await launch();
  tab = await browser.newPage();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(pages[req.url ?? ""] ?? "<!doctype html><title>Other</title>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
});

describe("R5: a text outcome shown only in a frame", () => {
  const CONFIRMED: GoalOutcome = { kind: "text", target: "Order confirmed" };
  const card = (o: GoalOutcome): GoalCard => ({ version: 1, goal: 'Place the order and check the page shows "Order confirmed"', host: "127.0.0.1", actions: [], effect: "look", outcomes: [o], tokens: ["Order confirmed"] });
  const at = async (path: string, o: GoalOutcome = CONFIRMED) => {
    await tab.goto(`${origin}${path}`);
    await tab.waitForLoadState("load");
    const c = card(o);
    return bothEyes(o, await readCardFacts(tab, c), 0, c);
  };
  it("a drawn same-site frame shows it: unmeasured, never held", async () => {
    const s = await at("/shown");
    assert.equal(s.held, undefined, s.why);
  });
  for (const path of ["/none", "/zero", "/invisible", "/ariahidden", "/clearframe"]) {
    it(`TRAP a frame a person can't see (${path.slice(1)}) holds the words: the contrary stays`, async () => {
      const s = await at(path);
      assert.equal(s.held, false, s.why);
    });
  }
  it("TRAP a frame shows the words, but the outcome names a section or a place: the contrary stays (framedUnmeasured)", () => {
    const f: PageFacts = { outcomes: [{ shows: false } as OutcomeFacts, { shows: false } as OutcomeFacts, { shows: false } as OutcomeFacts] };
    const args = [{ kind: "text", target: "Order confirmed", scope: "order summary" }, { kind: "text", target: "Order confirmed", place: "Linden receipt" }, { kind: "text", target: "Order confirmed" }];
    const out = framedUnmeasured(f, args, ["Thanks! Order confirmed"]);
    assert.equal(out.outcomes[0]!.shows, false);
    assert.equal(out.outcomes[1]!.shows, false);
    assert.equal(out.outcomes[2]!.shows, undefined, "no section or place: lifted to unmeasured");
  });
});

describe("R5: side lists with no scope", () => {
  const cardOf = (o: GoalOutcome): GoalCard => ({ version: 1, goal: "Add a lamp and check the cart has 2 items", host: "127.0.0.1", actions: ["add a lamp"], effect: "look", outcomes: [o], tokens: [] });
  const state = async (html: string, o: GoalOutcome) => {
    await tab.setContent(html);
    const c = cardOf(o);
    return bothEyes(o, await readCardFacts(tab, c), 0, c);
  };
  const GRID = `<main><h1>Lamps</h1><ul class="grid"><li>Fenwick lamp</li><li>Orla lamp</li></ul></main>`;
  const CART = `<aside aria-label="Your cart"><h2>Your cart</h2><ul><li>Fenwick lamp</li><li>Wren shade</li><li>Linden bulb</li></ul><ul><li>Help</li><li>Returns</li></ul></aside>`;
  it("TRAP a generic target ('items') beside a mini cart in an aside: the main grid of 2 is never counted for it", async () => {
    const s = await state(`<!doctype html><title>Shop</title>${CART}${GRID}`, { kind: "count", target: "items", count: 2 });
    assert.notEqual(s.held, true, s.why);
  });
  it("TRAP a target the side region names ('cart items'): no pick of the main list", async () => {
    const s = await state(`<!doctype html><title>Shop</title>${CART}${GRID}`, { kind: "count", target: "cart items", count: 2 });
    assert.notEqual(s.held, true, s.why);
  });
  it("a specific target no side list names ('lamp'): the main list is read", async () => {
    const aside = `<aside><h3>Linden Notes</h3><ul><li>Read the guide</li><li>Forum</li></ul><ul><li>Blog</li></ul></aside>`;
    const s = await state(`<!doctype html><title>Shop</title>${aside}${GRID}`, { kind: "count", target: "lamp", count: 2 });
    assert.equal(s.held, true, s.why);
  });
});

describe("R5: a table named by the page's title, beside a side table", () => {
  const TABLE = (rows: string) => `<table><thead><tr><th>Version</th><th>Codename</th></tr></thead><tbody>${rows}</tbody></table>`;
  const o: GoalOutcome = { kind: "value", target: "codename", value: "Jod", scope: "releases table", place: "Quill v22" };
  const c: GoalCard = { version: 1, goal: "Check the releases table says Quill v22 is codenamed Jod", host: "127.0.0.1", actions: [], effect: "look", outcomes: [o], tokens: [] };
  it("TRAP an aside table labelled with the scope's words: the main table is no stand-in", async () => {
    const side = `<aside><h2>Older releases</h2>${TABLE("<tr><td>Quill v22</td><td>Krill</td></tr>")}</aside>`;
    await tab.setContent(`<!doctype html><title>Quill Releases</title><main><h1>Quill Releases</h1>${TABLE("<tr><td>Quill v22</td><td>Jod</td></tr>")}</main>${side}`);
    const s = bothEyes(o, await readCardFacts(tab, c), 0, c);
    assert.notEqual(s.held, true, s.why);
  });
});

describe("R5: scope words", () => {
  it("a possessive's 's is no word, nor a lone letter after a lone letter", () => {
    assert.deepEqual(scopeWordsOf("Today's deals"), ["today", "deals"]);
    assert.deepEqual(scopeWordsOf("Mark’s notes"), ["mark", "notes"]);
    assert.deepEqual(scopeWordsOf("U.S. results"), ["results"]);
    assert.deepEqual(scopeWordsOf("Plan B"), ["plan", "b"]);
    assert.deepEqual(scopeWordsOf("section 3"), ["section", "3"]);
  });
});

describe("R5: a wizard's step submit is never the save", () => {
  const fill: CachedAction = { type: "fill", target: { role: "textbox", name: "Full name", nth: 0 }, value: "Wren Talmadge" };
  const press = (name: string): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } });
  const needs = { fill: true, submit: true };
  for (const name of ["Next", "Continue", "Back", "Preview", "Review order", "Next step"]) {
    it(`TRAP a submit named "${name}" after typing in its form: not counted as the form's save`, () => {
      const c: CachedAction = press(name);
      const forms: ReadonlyMap<CachedAction, { key: string; submits: boolean }> = new Map<CachedAction, { key: string; submits: boolean }>([[fill, { key: "doc|0||/signup", submits: false }], [c, { key: "doc|0||/signup", submits: true }]]);
      const set = sameFormSubmits([fill, c], forms);
      assert.equal(set.has(c), false);
      // As without the form reading: the control's own name decides (savePress), never the form.
      assert.deepEqual(intentShortfall(needs, [fill, c], [], undefined, { formSubmits: set }), intentShortfall(needs, [fill, c]));
    });
  }
  it("TRAP Back or Preview after typing: the shortfall stays", () => {
    for (const name of ["Back", "Preview"]) {
      const c: CachedAction = press(name);
      const forms: ReadonlyMap<CachedAction, { key: string; submits: boolean }> = new Map<CachedAction, { key: string; submits: boolean }>([[fill, { key: "doc|0||/signup", submits: false }], [c, { key: "doc|0||/signup", submits: true }]]);
      assert.ok(intentShortfall(needs, [fill, c], [], undefined, { formSubmits: sameFormSubmits([fill, c], forms) }), name);
    }
  });
  it("an unnamed or symbol-only submit of the same form: the save", () => {
    for (const name of ["", "→", "Go"]) {
      const c: CachedAction = press(name);
      const forms: ReadonlyMap<CachedAction, { key: string; submits: boolean }> = new Map<CachedAction, { key: string; submits: boolean }>([[fill, { key: "doc|0||/find", submits: false }], [c, { key: "doc|0||/find", submits: true }]]);
      assert.ok(sameFormSubmits([fill, c], forms).has(c), name);
    }
  });
});

describe("R5: short claims", () => {
  const goal = "Move the slider to 75 and check the value box shows 75";
  it("a value with a digit is never short: the judge's in-context rule keeps it", () => {
    for (const v of ["75", "42", "$25", "6.12", "2.5", "296"]) assert.equal(shortClaimOnly(goal, { outcomes: [{ kind: "value", target: "value box", value: v }] }), false, v);
  });
  it("short words with no digit are still short", () => {
    for (const v of ["B", "MIT", "on", "B A"]) assert.equal(shortClaimOnly(goal, { outcomes: [{ kind: "value", target: "x", value: v }] }), true, v);
  });
  it("TRAP the measured third plan's check already holds on the start page: the judged plan is kept", async () => {
    await tab.setContent(`<!doctype html><title>Boxes</title><h1>Boxes</h1><p>Order: Fen Oak</p><div>Fen</div><div>Oak</div>`);
    const g = "Drag box Oak onto box Fen and check the boxes swap so Fen is first";
    const DRAG: PlannedStep = { title: "Drag box Oak onto Fen", intent: "Drag the box labelled Oak onto the box labelled Fen.", check: { kind: "none" } };
    const JUDGED: PlannedStep = { title: "Check Fen is first", intent: "Look at the boxes.", check: { kind: "judged", claim: "The box labelled Fen is now first and Oak second." } };
    const MEASURED: PlannedStep[] = [{ ...DRAG, check: { kind: "text_visible", text: "Fen Oak" } }];
    const told: (string | undefined)[] = [];
    const answers = [[DRAG, JUDGED], [DRAG, JUDGED], MEASURED];
    const ask = async (p?: string) => (told.push(p), answers[Math.min(told.length - 1, answers.length - 1)]!);
    const steps = await planChecked(ask, tab, { goal: g, vars: {}, known: { text: "", addresses: "", paths: [] }, mask: (s) => s, card: { outcomes: [{ kind: "value", target: "first box", value: "Fen" }] } });
    assert.equal(told.length, 3);
    assert.ok(steps.some((s) => s.check.kind === "judged"), JSON.stringify(steps));
    assert.ok(!steps.some((s) => s.check.kind === "text_visible" && s.check.text === "Fen Oak"), JSON.stringify(steps));
  });
});
