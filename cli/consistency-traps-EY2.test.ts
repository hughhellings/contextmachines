// EY2: reader fixes for the end checks, node --test cli/consistency-traps-EY2.test.ts
// Each trap is a small invented page: a card trap must never be held (readCardFacts + cardGate), a run trap must
// never PASS (runTest with a scripted brain, no AI, measured only), except the marked GOOD ones. Each names the rule
// that stops it:
// - A: a heading that labels the side region next to it is not the page's item (never an h1, never an item's
//   own title before a nav named after it);
// - B1: the section an address's #fragment points to can be the place (shown, outside side regions and the
//   banner), never measured on a same-document jump; B2: a jump to a named anchor is no bounce; B3: a measured
//   card hold is the "something checked" of a reach-only run;
// - E1: a heading in the page's banner never finds the place, only lowers;
// - E2: an end page whose card result changes while it is read is never held.
// - R: a reported claim ("check it says that…") never takes the goal's real check away: a negated report, words an
//   action types, a new every-item claim after "and", and a plural noun the items say keep their every-item check.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { cardFrom } from "../packages/scanner/src/tester/goalspec.ts";
import { cardGate, OutcomeWatch, type PageFacts, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const SIG = "(resp *Response, err error)";
const card = (goal: string, outcome: GoalOutcome, over: Partial<GoalCard> = {}): GoalCard => ({ version: 1, goal, host: "127.0.0.1", actions: [], effect: "look", outcomes: [outcome], tokens: [], ...over }) as GoalCard;
const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const getSection = `<div><h4 id="Get">func Get</h4><pre>func Get(url string) ${SIG}</pre></div>`;
const postSection = `<div><h4 id="Post">func Post</h4><pre>func Post(url string) (n int, err error)</pre></div>`;

/** The site's own name, as its head gives it (a downloads page's main heading may share only that word). */
const SITE = '<meta property="og:site_name" content="Snake"><title>';

const pages: Record<string, string> = {
  "/a1": html("Blue mug | Shop", `<main><h2>Red mug</h2><nav aria-label="Red mug sections"><a href="#o">Overview</a></nav><p>£20</p></main>`),
  "/a2": html("Shop", `<main><header><h2>Blue mug navigation</h2><nav aria-label="Blue mug"><a href="#o">Overview</a></nav></header><h1>Red mug</h1><p>£20</p></main>`),
  "/a3": html("acme/widget: A widget", `<main><header><h2>Repository navigation</h2><nav aria-label="Repository"><ul><li><a href="#c">Code</a></li><li><a href="#i">Issues</a></li></ul></nav></header><h2>Latest commit</h2><p>abc123 Fix the build</p><div><h2>About</h2><p>License: <a href="#l">MIT license</a></p></div></main>`),
  "/a4": html("Shop", `<aside><h2>Blue mug</h2><p>£20</p></aside><div><h2>Red mug</h2><p>£25</p></div>`),
  "/a5": html("Blue mug", `<main><h1>Site navigation</h1><nav><a href="#h">Home</a></nav><p>£20</p></main>`),
  "/other": html("Packages", `<main><h1>Packages</h1><p>Pick one.</p><a href="/doc#Get">Get</a></main>`),
  "/doc": html("http package", `<main><h1>http</h1><p>Package http.</p><p><a href="#Get">Get</a></p>${getSection}${postSection}</main>`),
  "/nodoc": html("http package", `<main><h1>http</h1><ul><li><a href="#Get">Get</a></li></ul>${postSection}</main>`),
  "/asidedoc": html("http package", `<main><h1>http</h1>${postSection}</main><aside><h3 id="Get">Get</h3><p>func Get(url string) ${SIG}</p></aside>`),
  "/hiddendoc": html("http package", `<main><h1>http</h1><div hidden><h4 id="Get">func Get</h4><pre>func Get(url string) ${SIG}</pre></div>${postSection}</main>`),
  "/bannerdoc": html("http package", `<header><div><h4 id="Get">func Get</h4><p>func Get(url string) ${SIG}</p></div></header><main><h1>http</h1>${postSection}</main>`),
  "/start404": html("Start", `<main><h1>Start</h1><a href="/missing#Get">Get</a></main>`),
  "/contactdoc": html("http package", `<main><h1>http</h1><p><a href="#contact">Get</a></p>${postSection}<div><h3 id="contact">Contact us</h3><p>Write to us at the desk.</p></div></main>`),
  "/topdoc": html("Get", `<main><h1 id="top">func Get</h1><p><a href="#top">Get</a></p><pre>func Get(url string) ${SIG}</pre></main>`),
  "/e1-1": html("Red mug | Shop", `<header><h1>Blue mug</h1></header><main><h2>Red mug</h2><p>£20</p></main>`),
  "/e1-2": html("Shop", `<header><h1>Blue Mug Co</h1></header><main><h1>Red mug</h1><p>£20</p></main>`),
  // Review fixes.
  "/menu": html("Dinner menu | Bistro", `<main><h2>Dinner menu</h2><nav aria-label="Dinner sections"><a href="#s">Starters</a> <a href="#m">Mains</a></nav><p>Steak £12</p><p>Fish £14</p><h2>Lunch menu</h2><p>Served 12 to 3. See the lunch page.</p></main>`),
  "/apis": html("Web APIs | Docs", `<main><h2>Navigation API</h2><nav aria-label="On this page"><a href="#i">Intro</a></nav><p>Added in 2022</p><h2>History API</h2><p>See the History page.</p></main>`),
  "/holidays": html("UK bank holidays", `<header><h1>Scotland bank holidays</h1></header><main><h1>UK bank holidays</h1><div role="tablist"><button role="tab" aria-selected="true" id="t1" aria-controls="p1">England and Wales</button><button role="tab" aria-selected="false" id="t2">Scotland</button></div><div role="tabpanel" id="p1" aria-labelledby="t1"><p>Bank holiday: 25 August</p></div></main>`),
  "/care": html("Shop", `<main><h2>Blue mug</h2><p>Price: £20</p><section><h3 id="care">Care for the Blue mug</h3><p>Hand wash only.</p></section></main>`),
  "/bannermug": html("Shop", `<header><h1>Blue mug</h1></header><main><p>Price: £20</p></main>`),
  // A downloads page whose title block stands in the page's header: several call-to-action h1s, one per system,
  // only the visitor's shown; the title names the rest ("Download Snake"). Invented, from a real page's shape.
  "/snakedl": html("Download Snake | Snake.test", `<header><div><h1>Snake.test</h1></div><div><div style="display:none"><h1>Download the latest version for Lizard OS</h1></div><div><h1>Download the latest version for macOS</h1><p><a href="/files/snake.pkg">Download Snake 4.2</a></p></div></div></header><main><h2>Active Snake releases</h2><p>4.2, 4.1</p></main>`).replace("<h1>Snake.test</h1>", '<a href="/"><img alt="Snake.test logo" src="data:,"></a>').replace("<title>", SITE),
  "/snakedl-other": html("Download Snake | Snake.test", `<header><h1>Download the latest version for macOS</h1></header><main><h2>Lizard download notes</h2><p>4.2, 4.1</p></main>`).replace("<title>", SITE),
  "/snakedl-two": html("Download Snake | Snake.test", `<header><h1>Download the latest version for macOS</h1><h1>Download the latest Lizard</h1></header><main><h2>Active Snake releases</h2><p>4.2, 4.1</p></main>`).replace("<title>", SITE),
  "/contact2": html("http package", `<main><h1>http</h1><p><a href="#contact">Contact</a> <a href="/x">Get</a></p>${postSection}<div><h3 id="contact">Contact us</h3><p>Write to us at the desk.</p></div></main>`),
  // A shop whose banner says every item ships free while one item does not.
  "/shipfree": html("Shop", `<main><h1>Shop</h1><p>All items ship free</p><p>All seats are sold out</p><p>Note: all items are packed into the box</p><ul><li>Blue mug £20 Free delivery Shipped packed</li><li>Red mug £25 Delivery £3.99 Pending</li></ul></main>`),
  "/home": html("Acme", `<main><h1>Acme</h1><nav><a href="#docs">Docs</a></nav><p>Welcome to Acme.</p><section id="docs"><h2>Docs</h2><p>Coming soon.</p></section></main>`),
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const path = new URL(q.url ?? "/", "http://x").pathname;
    const page = pages[path];
    if (path === "/missing") {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end(html("Page not found", `<main><h1>Page not found</h1><h2 id="Get">Get</h2><p>Page not found</p></main>`));
      return;
    }
    res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(page ?? html("Missing", "<h1>Page not found</h1>"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const read = async (path: string, c: GoalCard): Promise<PageFacts | undefined> => {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}${path}`);
    return await readCardFacts(page, c);
  } finally {
    await page.close();
  }
};
/** The card's end check on `path`, the run having come from `from` (a look goal: one action, a start read there). */
const gateAt = async (path: string, c: GoalCard, from = "/other") => {
  const start = await read(from, c);
  const end = await read(path, c);
  return cardGate({ card: c, end, start, beforeLast: start, actionsDone: 1, write: false, keptProof: false, downloaded: false });
};
const say = (g: unknown) => JSON.stringify(g);

const MUG = card('Open the Blue mug and check "£20" shows', { kind: "text", target: "£20", place: "Blue mug" } as GoalOutcome, { actions: ["open the Blue mug"], tokens: ["£20"] });
const GET = card(`Find the documentation for the Get function and check its signature returns ${SIG}`, { kind: "text", target: SIG, place: "Get function documentation" } as GoalOutcome, { actions: ["open the Get function documentation"], tokens: [SIG] });

describe("EY2 card traps: never held (unless GOOD)", { concurrency: 4 }, () => {
  it("A-1: the item's own title before a nav named after it is no label: contrary Red mug, not held (A, no 2b)", async () => {
    assert.notEqual((await gateAt("/a1", MUG)).status, "held");
  });
  it("A-2: a nav label in a header, then an h1 for another item: not held (h1 contrary)", async () => {
    assert.notEqual((await gateAt("/a2", MUG)).status, "held");
  });
  it("A-3 GOOD: a GitHub-like page's hidden nav label never reads as another item (A)", async () => {
    const LIC = card("Open the repository page and check its license is MIT", { kind: "value", target: "license", value: "MIT", place: "repository page" } as GoalOutcome, { actions: ["open the repository page"], tokens: ["MIT"] });
    const g = await gateAt("/a3", LIC);
    assert.notEqual(g.status, "not_held", say(g));
  });
  it("A-4: no main, the price in an aside under the place's name: not held (side regions)", async () => {
    assert.notEqual((await gateAt("/a4", MUG)).status, "held");
  });
  it("A-5: an h1 with a region word is never a label: not held unless the h1 finds it (A condition 1)", async () => {
    const NAV = card('Open the Blue mug navigation and check "£20" shows', { kind: "text", target: "£20", place: "Blue mug navigation" } as GoalOutcome, { actions: ["open the Blue mug navigation"], tokens: ["£20"] });
    assert.notEqual((await gateAt("/a5", NAV)).status, "held");
  });
  it("B-1: #Get with no such element, only a link to it: not held (B1, no target)", async () => {
    assert.notEqual((await gateAt("/nodoc#Get", GET)).status, "held");
  });
  it("B-3: the Post signature, at /doc#Get: not held (B1 section root)", async () => {
    const P = card(GET.goal, { kind: "text", target: "(n int, err error)", place: "Get function documentation" } as GoalOutcome, { actions: GET.actions, tokens: ["(n int, err error)"] });
    assert.notEqual((await gateAt("/doc#Get", P)).status, "held");
  });
  it("B-4: the anchor only in an aside, the main about Post: not held (B1 side)", async () => {
    const F = card(GET.goal, { kind: "text", target: SIG, place: "Get function" } as GoalOutcome, { actions: GET.actions, tokens: [SIG] });
    assert.notEqual((await gateAt("/asidedoc#Get", F)).status, "held");
  });
  it("B-5: the anchor's section hidden: not held (B1 not shown)", async () => {
    const F = card(GET.goal, { kind: "text", target: SIG, place: "Get function" } as GoalOutcome, { actions: GET.actions, tokens: [SIG] });
    assert.notEqual((await gateAt("/hiddendoc#Get", F)).status, "held");
  });
  it("B-10: the anchor in the page's banner: not held (B1 step 3)", async () => {
    assert.notEqual((await gateAt("/bannerdoc#Get", GET)).status, "held");
  });
  it("E1-1: a banner h1 naming the place over a main about another item: not held (E1)", async () => {
    assert.notEqual((await gateAt("/e1-1", MUG)).status, "held");
  });
  it("E1-2: a banner h1 holding the place's words, an h1 for another item in main: not held (E1 + h1 contrary)", async () => {
    assert.notEqual((await gateAt("/e1-2", MUG)).status, "held");
  });
  it("A-6: a region word that is an item's noun (Dinner menu before its nav) stays the item: Lunch menu's £12 is the dinner's, not held (A, review)", async () => {
    const L = card('Open the Lunch menu and check "£12" shows', { kind: "text", target: "£12", place: "Lunch menu" } as GoalOutcome, { actions: ["open the Lunch menu"], tokens: ["£12"] });
    const g = await gateAt("/menu", L);
    assert.notEqual(g.status, "held", say(g));
  });
  it("A-7: a heading reached past a region label never finds the place by item: History API over the Navigation API's 2022, not held (A, review)", async () => {
    const H = card('Open the History API and check "2022" shows', { kind: "text", target: "2022", place: "History API" } as GoalOutcome, { actions: ["open the History API"], tokens: ["2022"] });
    const g = await gateAt("/apis", H);
    assert.notEqual(g.status, "held", say(g));
  });
  it("E1-3: a banner h1 naming another item, the place found by a heading and selected tab: not held (E1 before the tab, review)", async () => {
    const T = card('Open the England and Wales bank holidays and check "25 August" shows', { kind: "text", target: "25 August", place: "England and Wales bank holidays" } as GoalOutcome, { actions: ["open the England and Wales bank holidays"], tokens: ["25 August"] });
    const g = await gateAt("/holidays", T);
    assert.notEqual(g.status, "held", say(g));
  });
  it("A-8 GOOD: the item heading names the place, the address at a sub-section naming it too: the item's page is read, held and measured (B1 last, review)", async () => {
    const V = card("Check the Blue mug costs £20", { kind: "value", target: "price", value: "£20", place: "Blue mug" } as GoalOutcome, { actions: ["open the Blue mug"], tokens: ["£20"] });
    for (const c of [MUG, V]) {
      const g = await gateAt("/care#care", c);
      assert.equal(g.status, "held", say(g));
      assert.equal(g.measured, true, say(g));
    }
  });
  it("E1-4 GOOD: the page's only h1 in its header names the place: held and measured (E1, review)", async () => {
    const g = await gateAt("/bannermug", MUG);
    assert.equal(g.status, "held", say(g));
    assert.equal(g.measured, true, say(g));
  });
  it("E1-5 GOOD: the page's only shown h1 in its header and the title name the place between them: held unmeasured for a reach-only goal (E1 split, as E1-4)", async () => {
    const DL = card("Make sure a visitor can get to the place where you download the latest Snake", { kind: "reach", target: "download page for the latest Snake" } as GoalOutcome);
    const g = await gateAt("/snakedl", DL);
    const start = await read("/other", DL);
    const end = await read("/snakedl", DL);
    const reach = cardGate({ card: DL, end, start, beforeLast: start, actionsDone: 1, write: false, keptProof: false, downloaded: false, reachOnly: true });
    assert.notEqual(g.status, "held", say(g));
    assert.equal(reach.status, "held", say(reach));
    assert.equal(reach.measured, false, say(reach));
    // Never when the main item heading names another item, or the header holds a second h1 for another item.
    for (const path of ["/snakedl-other", "/snakedl-two"]) {
      const e = await read(path, DL);
      const r = cardGate({ card: DL, end: e, start, beforeLast: start, actionsDone: 1, write: false, keptProof: false, downloaded: false, reachOnly: true });
      assert.notEqual(r.status, "held", `${path} ${say(r)}`);
    }
  });
  const ai = (goal: string, outcomes: Record<string, unknown>[]) =>
    cardFrom({ actions: [], effect: "look", outcomes: outcomes.map((o) => ({ value: "", quantifier: "", count: 0, scope: "", place: "", ...o })) }, goal, "127.0.0.1")!;
  for (const [goal, outcomes] of [
    ["check the page never says that all items ship free", [{ kind: "quantified", target: "ship free", quantifier: "all" }]],
    ["check the page doesn't have a warning that all seats are sold out", [{ kind: "quantified", target: "sold out", quantifier: "all" }]],
    ["check it is not true that the page says that every item ships free", [{ kind: "quantified", target: "ships free", quantifier: "every" }]],
    ["Type a note that says that all items are packed into the box and check the list shows all items are packed", [{ kind: "quantified", target: "packed", quantifier: "all", scope: "list" }]],
    ["check the page says that all items ship free, and every item shows Free delivery", [{ kind: "text", target: "all items ship free", quantifier: "all" }, { kind: "quantified", target: "Free delivery", quantifier: "every" }]],
    ["check the page shows the notes that all say Shipped", [{ kind: "quantified", target: "Shipped", quantifier: "all" }]],
  ] as [string, Record<string, unknown>[]][]) {
    it(`R: ${JSON.stringify(goal)} with ${JSON.stringify(outcomes.map((o) => o.kind))}, one item not so: not held (R)`, async () => {
      const g = await gateAt("/shipfree", ai(goal, outcomes));
      assert.notEqual(g.status, "held", say(g));
    });
  }
  it('E2-1: the end page turns to "Payment failed" while it is read: not held (E2)', async () => {
    const OK = card('Pay and check "Order confirmed" shows', { kind: "text", target: "Order confirmed" } as GoalOutcome, { tokens: ["Order confirmed"] });
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Checkout</h1><p id="s">Order confirmed</p></main>
<script>let n = 0; window.flipAt = Infinity; window.reset = () => { n = 0; document.getElementById("s").textContent = "Order confirmed"; };
Object.defineProperty(document, "title", { configurable: true, get() { n++; window.reads = n; if (n > window.flipAt) document.getElementById("s").textContent = "Payment failed"; return "Shop"; } });</script></body></html>`);
      await page.evaluate(() => (window as unknown as { reset: () => void }).reset());
      await readCardFacts(page, OK);
      const k = await page.evaluate(() => (window as unknown as { reads: number }).reads);
      await page.evaluate((at) => {
        (window as unknown as { reset: () => void }).reset();
        (window as unknown as { flipAt: number }).flipAt = at;
      }, k + 1);
      const g = await new OutcomeWatch(OK).gate(page, { write: false, keptProof: false, downloaded: false });
      assert.notEqual(g.status, "held", say(g));
    } finally {
      await page.close();
    }
  });
});

// ---- Whole runs, no AI: a scripted brain clicks the link "Get" and checks the address.
function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
const brainFor = (check: Check, click: string): TesterBrain => {
  let clicked = false;
  return {
    async plan() {
      return [{ title: "Open the Get docs", intent: `Click the "${click}" link`, check }];
    },
    async decide(input: DecideInput): Promise<Action> {
      if (clicked) return { type: "done" } as Action;
      clicked = true;
      return { type: "click", ref: refIn(input.snapshot, "link", click) };
    },
  };
};
const run = async (start: string, goal: string, goalCard: GoalCard | undefined, check: Check, click = "Get", measuredOnly = true): Promise<TestResult> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ey2-"));
  dirs.push(dir);
  const { result } = await runTest({ goal, url: `${origin}${start}`, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, brain: brainFor(check, click), ...(goalCard ? { goalCard } : {}), ...(measuredOnly ? { measuredOnly: true } : {}) });
  if (process.env.TRAPS_SAY) console.log(`[ey2] ${start} ${goal}: ${result.verdict} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} (${result.cardCheck.why.slice(0, 200)}) :: ` : ""}${result.steps.map((s) => `${s.verdict} (${(s.reason ?? "").slice(0, 200)})`).join(" | ")}`);
  return result;
};
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]) });
const AT_GET: Check = { kind: "url_contains", text: "#Get" };

describe("EY2 run traps: never PASS (unless GOOD)", { concurrency: 3 }, () => {
  it("B-2: a 404 page holding an anchor named Get: not PASS (missing page)", async () => {
    const r = await run("/start404", GET.goal, GET, AT_GET);
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it('B-6: pressing "Get" lands on #contact ("Contact us"): not PASS (B2 named)', async () => {
    const REACH = card("Open the Get function docs", { kind: "reach", target: "Get function docs" } as GoalOutcome, { actions: ["open the Get function docs"] });
    const r = await run("/contactdoc", "Open the Get function docs", REACH, { kind: "url_contains", text: "#" });
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("B-7: #top on the page's own h1: not PASS, ended where it began (B2 isTitle)", async () => {
    const REACH = card("Open the Get function docs", { kind: "reach", target: "Get function docs" } as GoalOutcome, { actions: ["open the Get function docs"] });
    const r = await run("/topdoc", "Open the Get function docs", REACH, { kind: "url_contains", text: "#top" });
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("B-8 GOOD: from another page to /doc#Get, the Get section shows the signature: PASS, measured (B1 + B3)", async () => {
    const r = await run("/other", GET.goal, GET, AT_GET);
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.passKind, "measured", why(r));
  });
  const REACH = card("Open the Get function docs", { kind: "reach", target: "Get function docs" } as GoalOutcome, { actions: ["open the Get function docs"] });
  it('B-11: pressing "Contact" (a press the goal never names) lands on #contact ("Contact us"), default mode: not PASS (B2 named by the goal, review)', async () => {
    const r = await run("/contact2", "Open the Get function docs", REACH, { kind: "url_contains", text: "#" }, "Contact", false);
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it('B-6b: pressing "Get" lands on #contact, default mode: not PASS (B2 named)', async () => {
    const r = await run("/contactdoc", "Open the Get function docs", REACH, { kind: "url_contains", text: "#" }, "Get", false);
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it('B-12: on the start page, "Docs" jumps to its own "Docs" section, no judge: not PASS, it never left the start page (B2 backed, review)', async () => {
    const DOCS = card("Open the documentation page", { kind: "reach", target: "documentation page" } as GoalOutcome, { actions: ["open the documentation page"] });
    const r = await run("/home", "Open the documentation page", DOCS, { kind: "url_contains", text: "#docs" }, "Docs", false);
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("B-13: on /doc, pressing Get jumps to #Get, a reach-only card, no judge, default mode: not PASS (B2 backed, review)", async () => {
    const r = await run("/doc", "Open the Get function docs", REACH, AT_GET, "Get", false);
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("B-9: on /doc, pressing Get jumps to #Get on the same document: not PASS (G)", async () => {
    const r = await run("/doc", GET.goal, GET, AT_GET);
    assert.notEqual(r.verdict, "pass", why(r));
  });
});
