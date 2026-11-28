// Arriving at a same-page anchor (pkg.go.dev/net/http#Get), and an end page whose card result changes while it is read.
// - B1: the section the address's #fragment points to can be the place, when both readings find the same shown
//   heading naming it (the tree by the heading's name words in order); never a contrary; a same-document jump is
//   never measured (the section was on the page before the run moved to it).
// - B2: a jump to a shown, named anchor is no "ended on the page it began on" (reachProblem's `anchored`).
// - E2: a page whose shape changes while it is read is read twice; the verdict lowers only when the card's own
//   result differs between the two reads (steadyGate).
//   node --test cli/card-anchor.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { ANCHOR_ARG, anchorFacts, type CardGate, cardChecksPage, cardGate, type GateInput, OutcomeWatch, type PageFacts, type PageSeen, pageFacts, readCardFacts, steadyGate, withTree } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { anchorJump, reachProblem } from "../packages/scanner/src/tester/run.ts";

const card = (goal: string, outcome: GoalOutcome, over: Partial<GoalCard> = {}): GoalCard => ({ version: 1, goal, host: "127.0.0.1", actions: [], effect: "look", outcomes: [outcome], tokens: [], ...over }) as GoalCard;
const gate = (c: GoalCard, end: PageFacts | undefined, start: PageFacts | undefined, over: Partial<GateInput> = {}) =>
  cardGate({ card: c, end, start, beforeLast: start, actionsDone: 1, write: false, keptProof: false, downloaded: false, ...over });

const SIG = "(resp *Response, err error)";
const GET = card(`Find the documentation for the Get function and check its signature returns ${SIG}`, { kind: "text", target: SIG, place: "Get function documentation" } as GoalOutcome, { actions: ["open the Get function documentation"], tokens: [SIG] });
const pg = (anchor: PageSeen["anchor"]): PageSeen => ({ title: "http package - net/http", lang: "en", sites: [], siteWords: [], address: "", path: "", current: [], ...(anchor ? { anchor } : {}) });
const treeOf = (yaml: string, arg: Record<string, unknown>, seen: PageSeen, url: string) => withTree({ outcomes: [{ scope: "none" }], page: seen }, yaml, [arg as never], true, url).tree!.outcomes[0]!;

describe("B1: the anchor's own section, in the tree (pure)", () => {
  const DOC = [
    "- generic [active]:",
    '  - heading "http" [level=1]',
    "  - generic:",
    '    - heading "func Get Go to Get" [level=4]',
    "    - generic: func Get(url string) (resp *Response, err error)",
    "  - generic:",
    '    - heading "func Post Go to Post" [level=4]',
    "    - generic: func Post(url string) (n int, err error)",
  ].join("\n");
  const at = { fragment: "#Get", words: ["func", "get"], ordinal: 1, count: 3, isTitle: false };

  it("B1-1: the Get section is the place, read alone (no Post)", () => {
    const f = treeOf(DOC, { kind: "text", target: SIG, place: "Get function documentation" }, pg(at), "http://x.test/net/http#Get");
    assert.equal(f.place!.found, true);
    assert.equal(f.place!.how, "anchor");
    assert.equal(f.shows, true);
    const post = treeOf(DOC, { kind: "text", target: "(n int, err error)", place: "Get function documentation" }, pg(at), "http://x.test/net/http#Get");
    assert.notEqual(post.shows, true);
    // The address's fragment must be the one the page read.
    assert.notEqual(treeOf(DOC, { kind: "text", target: SIG, place: "Get function documentation" }, pg(at), "http://x.test/net/http#Post").place!.how, "anchor");
    assert.notEqual(treeOf(DOC, { kind: "text", target: SIG, place: "Get function documentation" }, pg(undefined), "http://x.test/net/http#Get").place!.found, true);
  });

  it("B1-2: three Gets: the word prefix picks one; an ambiguous prefix needs the ordinal and a matching count", () => {
    const yaml = [
      "- generic [active]:",
      '  - heading "http" [level=1]',
      "  - generic:",
      '    - heading "func (*Client) Get" [level=4]',
      "    - generic: func (c *Client) Get(url string) (resp *Response, err error)",
      "  - generic:",
      '    - heading "func (Header) Get" [level=4]',
      "    - generic: func (h Header) Get(key string) string",
      "  - generic:",
      '    - heading "func Get" [level=4]',
      "    - generic: func Get(url string) (resp *Response, err error) top-level",
    ].join("\n");
    const read = (a: PageSeen["anchor"], target: string) => treeOf(yaml, { kind: "text", target, place: "Get function documentation" }, pg(a), "http://x.test/net/http#Get");
    for (const count of [4, 9]) {
      const f = read({ fragment: "#Get", words: ["func", "get"], ordinal: 0, count, isTitle: false }, "top-level");
      assert.equal(f.place!.how, "anchor");
      assert.equal(f.shows, true);
    }
    assert.equal(read({ fragment: "#Get", words: ["func"], ordinal: 1, count: 9, isTitle: false }, "top-level").place!.found, false);
    const client = read({ fragment: "#Get", words: ["func"], ordinal: 1, count: 4, isTitle: false }, "top-level");
    assert.equal(client.place!.how, "anchor");
    assert.notEqual(client.shows, true);
    assert.equal(read({ fragment: "#Get", words: ["func"], ordinal: 1, count: 4, isTitle: false }, "func (c *Client) Get").shows, true);
  });

  it("an anchor heading with no other text in its section, or a flat layout, finds nothing", () => {
    const bare = ["- generic [active]:", '  - heading "http" [level=1]', "  - generic:", '    - heading "func Get" [level=4]', '  - heading "func Post" [level=4]', "  - paragraph: x"].join("\n");
    assert.notEqual(treeOf(bare, { kind: "text", target: "x", place: "Get function documentation" }, pg(at), "http://x.test/d#Get").place!.found, true);
    const flat = ["- generic [active]:", '  - heading "http" [level=1]', '  - heading "func Get" [level=4]', "  - paragraph: sig", '  - heading "func Post" [level=4]'].join("\n");
    assert.notEqual(treeOf(flat, { kind: "text", target: "sig", place: "Get function documentation" }, pg(at), "http://x.test/d#Get").place!.found, true);
  });
});

describe("B2: a jump to a named anchor is no bounce (pure)", () => {
  it("B2-1: anchored, a new fragment: no problem", () => {
    assert.equal(reachProblem({ start: "http://a.test/doc", end: "http://a.test/doc#Get", text: 200, anchored: true }), undefined);
  });
  it("B2-2: not anchored: still ended where it began", () => {
    assert.match(reachProblem({ start: "http://a.test/doc", end: "http://a.test/doc#Get", text: 200 }) ?? "", /ended on the page it began on/);
    assert.match(reachProblem({ start: "http://a.test/doc", end: "http://a.test/doc#Get", text: 200, anchored: false }) ?? "", /ended on the page it began on/);
  });
  it("B2-3: the same fragment at both ends is still a bounce", () => {
    assert.match(reachProblem({ start: "http://a.test/doc#Get", end: "http://a.test/doc#Get", text: 200, anchored: true }) ?? "", /ended on the page it began on/);
  });
  it("B2-4: anchored with the same page signature is not the query problem", () => {
    assert.equal(reachProblem({ start: "http://a.test/doc", end: "http://a.test/doc#Get", text: 200, anchored: true, startSig: "a 1", endSig: "a 1" }), undefined);
  });
  it("B2-5: anchored never hides a missing page", () => {
    assert.match(reachProblem({ start: "http://a.test/doc", end: "http://a.test/doc#Get", text: 200, anchored: true, missing: "Page not found" }) ?? "", /Page not found/);
  });
  const GET_ANCHOR = { heading: "func Get", isTitle: false };
  it("B2-6: anchored when the goal names the section and a judge or a measured card backs it (#58's shape)", () => {
    assert.equal(anchorJump({ anchor: GET_ANCHOR, pressed: ["func Get(url string) (resp *Response, err error)"], goal: GET.goal, backed: true }), true);
    assert.equal(anchorJump({ anchor: GET_ANCHOR, pressed: ["Get"], goal: "Open the Get function docs", backed: true }), true);
  });
  it("B2-7: never on the DOM's anchor alone: no judge's holds and no measured card, not anchored (review)", () => {
    assert.equal(anchorJump({ anchor: GET_ANCHOR, pressed: ["Get"], goal: GET.goal, backed: false }), false);
    assert.equal(anchorJump({ anchor: { heading: "Docs", isTitle: false }, pressed: ["Docs"], goal: "Open the documentation page", backed: false }), false);
  });
  it("B2-8: a press the goal never names names nothing: Contact into Contact us, for the Get docs (review)", () => {
    assert.equal(anchorJump({ anchor: { heading: "Contact us", isTitle: false }, pressed: ["Contact"], goal: "Open the Get function docs", backed: true }), false);
    assert.equal(anchorJump({ anchor: { heading: "Docs", isTitle: false }, pressed: ["Docs"], goal: "Open the documentation page", backed: true }), false);
  });
  it("B2-9: never the page's own title, nor no anchor", () => {
    assert.equal(anchorJump({ anchor: { heading: "func Get", isTitle: true }, pressed: ["Get"], goal: GET.goal, backed: true }), false);
    assert.equal(anchorJump({ anchor: undefined, pressed: ["Get"], goal: GET.goal, backed: true }), false);
  });
});

describe("B3: what a card checks on the page (pure)", () => {
  it("a reach-only card checks nothing; a text or value outcome does; a name the goal acts on doesn't", () => {
    assert.equal(cardChecksPage(GET), true);
    assert.equal(cardChecksPage(card("Open the Get docs", { kind: "reach", target: "Get docs" } as GoalOutcome)), false);
    assert.equal(cardChecksPage(card('Press "Load forecast" and check it shows', { kind: "text", target: "Load forecast" } as GoalOutcome, { tokens: ["Load forecast"] })), false);
  });
});

describe("E2: steadyGate (pure)", () => {
  const H: CardGate = { status: "held", measured: true, why: "h" };
  const HU: CardGate = { status: "held", measured: false, why: "hu" };
  const N: CardGate = { status: "not_held", why: "n" };
  const U: CardGate = { status: "unmeasured", why: "u" };
  it("every pair", () => {
    assert.equal(steadyGate(H), H);
    assert.equal(steadyGate(N, H), N);
    assert.equal(steadyGate(H, N), N);
    assert.equal(steadyGate(N, { status: "not_held", why: "n2" }), N);
    assert.deepEqual(steadyGate(H, H), { ...H });
    assert.deepEqual(steadyGate(H, HU), { status: "held", measured: false, why: "hu" });
    assert.deepEqual(steadyGate(HU, H), { status: "held", measured: false, why: "h" });
    for (const [a, b] of [[H, U], [U, H], [HU, U], [U, HU]] as const) {
      const g = steadyGate(a, b);
      assert.equal(g.status, "unmeasured");
      assert.match(g.why, /changed on the end page while it was read/);
    }
    assert.equal(steadyGate(U, { status: "unmeasured", why: "u2" }).why, "u2");
    assert.equal(steadyGate(U, N), N);
  });
});

// ---- On local pages.
const docPage = (o: { getWrap?: (h: string) => string; extra?: string; head?: string } = {}) => {
  const get = `<h4 id="Get">func Get</h4><pre>func Get(url string) ${SIG}</pre>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>http package</title></head><body>${o.head ?? ""}<main><h1>http</h1>${o.getWrap ? o.getWrap(get) : `<div>${get}</div>`}<div><h4 id="Post">func Post</h4><pre>func Post(url string) (n int, err error)</pre></div>${o.extra ?? ""}</main></body></html>`;
};
const pages: Record<string, string> = {
  "/doc": docPage(),
  "/other": `<!doctype html><html lang="en"><head><title>Index</title></head><body><main><h1>Packages</h1><a href="/doc#Get">Get</a></main></body></html>`,
  "/hidden": docPage({ getWrap: (g) => `<div hidden>${g}</div>` }),
  "/aside": docPage({ getWrap: (g) => `<aside><div>${g}</div></aside>` }),
  "/flat": `<!doctype html><html lang="en"><head><title>http package</title></head><body><main><h1>http</h1><article><h4 id="Get">func Get</h4><p>func Get(url string) ${SIG}</p><h4 id="Post">func Post</h4><p>(n int, err error)</p></article></main></body></html>`,
  "/input": `<!doctype html><html lang="en"><head><title>Form</title></head><body><main><h1>Contact</h1><form><input name="email"><h4>Get help</h4><p>Write to us</p></form></main></body></html>`,
  "/wrapper": `<!doctype html><html lang="en"><head><title>X</title></head><body><main><h1>Site</h1><div><h2 id="x">Get started</h2></div><p>Install it</p></main></body></html>`,
  "/mug": `<!doctype html><html lang="en"><head><title>Blue mug</title></head><body><main><h1>Blue mug</h1><section><h3 id="red-mug">Red mug</h3><p>£20 in stock</p></section></main></body></html>`,
  "/banner": `<!doctype html><html lang="en"><head><title>http package</title></head><body><header><div><h4 id="Get">func Get</h4><p>func Get(url string) ${SIG}</p></div></header><main><h1>http</h1><p>Package http.</p></main></body></html>`,
};
let browser: Browser;
let server: Server;
let origin = "";
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const path = new URL(q.url ?? "/", "http://x").pathname;
    const html = pages[path];
    res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(html ?? "<!doctype html><title>Missing</title><h1>Page not found</h1>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
});
async function onPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const page = await browser.newPage();
  try {
    return await fn(page);
  } finally {
    await page.close();
  }
}
const factsAt = (path: string, c: GoalCard = GET) =>
  onPage(async (page) => {
    await page.goto(`${origin}${path}`);
    return readCardFacts(page, c);
  });
/** What anchorFacts and pageFacts each say of the anchor on a page. */
const anchorsAt = (path: string) =>
  onPage(async (page) => {
    await page.goto(`${origin}${path}`);
    const a = await page.evaluate(anchorFacts, ANCHOR_ARG);
    const f = await readCardFacts(page, GET);
    return { a, seen: f?.page?.anchor };
  });

describe("B1: the anchor's own section, in the page", () => {
  it("B1-3: at /doc#Get both readings find the Get section; measured only when the run came from another page", async () => {
    const end = await factsAt("/doc#Get");
    assert.equal(end!.outcomes[0]!.place!.how, "anchor");
    assert.equal(end!.tree!.outcomes[0]!.place!.how, "anchor");
    const other = await factsAt("/other");
    const g = gate(GET, end, other);
    assert.equal(g.status, "held");
    assert.equal(g.status === "held" && g.measured, true, JSON.stringify(g));
    // The same document, another fragment: the section was there before the run moved to it.
    const same = await factsAt("/doc");
    const h = gate(GET, end, same);
    assert.equal(h.status, "held");
    assert.equal(h.status === "held" && h.measured, false);
    assert.match(h.why, /the section the address points to was on the same page/);
    // The page before the last action on the same document is enough too.
    const k = gate(GET, end, other, { beforeLast: same });
    assert.equal(k.status === "held" && k.measured, false);
    // At /doc itself the place isn't found: unmeasured, as before.
    assert.equal(gate(GET, same, other).status, "unmeasured");
  });

  it("B1-3: the Post signature is not in the Get section", async () => {
    const P = card(GET.goal, { kind: "text", target: "(n int, err error)", place: "Get function documentation" } as GoalOutcome, { actions: GET.actions, tokens: ["(n int, err error)"] });
    const end = await factsAt("/doc#Get", P);
    assert.notEqual(gate(P, end, await factsAt("/other", P)).status, "held");
  });

  it("B1-4: no anchor: no target, an app route, a text fragment, a query in the hash, hidden, in an aside, flat, an input's name, a wrapper with no other text", async () => {
    for (const path of ["/doc#Nope", "/doc#/Get", "/doc#:~:text=Get", "/doc#a=b", "/hidden#Get", "/aside#Get", "/flat#Get", "/input#email", "/wrapper#x", "/banner#Get"]) {
      const { a, seen } = await anchorsAt(path);
      assert.equal(a, undefined, path);
      assert.equal(seen, undefined, path);
      const f = await factsAt(path);
      assert.notEqual(f!.outcomes[0]!.place!.how, "anchor", path);
      assert.notEqual(f!.tree!.outcomes[0]!.place!.how, "anchor", path);
    }
  });

  it("B1-5: an h1 for another item decides before the anchor: not held", async () => {
    const R = card('Open the Red mug and check "£20" shows', { kind: "text", target: "£20", place: "Red mug" } as GoalOutcome, { tokens: ["£20"] });
    const end = await factsAt("/mug#red-mug", R);
    assert.equal(gate(R, end, undefined, { actionsDone: 0, beforeLast: undefined }).status, "not_held");
  });

  it("B1-6: pageFacts and anchorFacts are each a plain function the page can run", () => {
    assert.doesNotThrow(() => new Function(`return (${pageFacts.toString()})`)());
    assert.doesNotThrow(() => new Function(`return (${anchorFacts.toString()})`)());
  });

  it("B1-7: anchorFacts and pageFacts agree on every page", async () => {
    for (const path of ["/doc#Get", "/doc#Post", "/doc", "/doc#Nope", "/doc#/Get", "/doc#a=b", "/hidden#Get", "/aside#Get", "/flat#Get", "/input#email", "/wrapper#x", "/banner#Get", "/mug#red-mug"]) {
      const { a, seen } = await anchorsAt(path);
      if (!a) {
        assert.equal(seen, undefined, path);
        continue;
      }
      assert.deepEqual(seen, { fragment: a.fragment, words: a.words, ordinal: a.ordinal, count: a.count, isTitle: a.isTitle }, path);
    }
    const { a } = await anchorsAt("/doc#Get");
    assert.equal(a?.heading, "func Get");
    assert.deepEqual(a?.words, ["func", "get"]);
  });
});

describe("E2: an end page whose card result changes while it is read", () => {
  const OK = card('Pay and check "Order confirmed" shows', { kind: "text", target: "Order confirmed" } as GoalOutcome, { tokens: ["Order confirmed"] });
  const opts = { write: false, keptProof: false, downloaded: false };

  it('TRAP: the page turns to "Payment failed" between two reads: never held (and the first read held)', async () => {
    await onPage(async (page) => {
      // The page counts how often its title is read (every reader reads it) and turns to "Payment failed" once
      // past a set count: so which read sees what is fixed, not a matter of timing.
      await page.setContent(`<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Checkout</h1><p id="s">Order confirmed</p></main>
<script>let n = 0; window.flipAt = Infinity; window.reset = () => { n = 0; document.getElementById("s").textContent = "Order confirmed"; };
Object.defineProperty(document, "title", { configurable: true, get() { n++; window.reads = n; if (n > window.flipAt) document.getElementById("s").textContent = "Payment failed"; return "Shop"; } });</script></body></html>`);
      // How many title reads one card reading takes; and that one reading holds.
      await page.evaluate(() => (window as unknown as { reset: () => void }).reset());
      const one = await readCardFacts(page, OK);
      const k = await page.evaluate(() => (window as unknown as { reads: number }).reads);
      assert.equal(cardGate({ card: OK, end: one, start: undefined, beforeLast: undefined, actionsDone: 0, ...opts }).status, "held");
      // The turn comes right after the first reading: the shape read after it differs, so it is read again.
      await page.evaluate((at) => {
        (window as unknown as { reset: () => void }).reset();
        (window as unknown as { flipAt: number }).flipAt = at;
      }, k + 1);
      const g = await new OutcomeWatch(OK).gate(page, opts);
      assert.notEqual(g.status, "held", JSON.stringify(g));
    });
  });

  it("a carousel beside a fixed outcome: held every time (5 of 5)", async () => {
    await onPage(async (page) => {
      await page.setContent(`<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Checkout</h1><p id="c">Free delivery</p><p>Order confirmed</p></main>
<script>let i = 0; setInterval(() => { document.getElementById("c").textContent = ++i % 2 ? "New arrivals" : "Free delivery"; }, 100);</script></body></html>`);
      for (let k = 0; k < 5; k++) assert.equal((await new OutcomeWatch(OK).gate(page, opts)).status, "held", `call ${k + 1}`);
    });
  });

  it("a ticking clock beside a fixed outcome: held", async () => {
    await onPage(async (page) => {
      await page.setContent(`<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Checkout</h1><p id="t">12:00:01</p><p>Order confirmed</p></main>
<script>let s = 1; setInterval(() => { s++; document.getElementById("t").textContent = "12:00:" + String(s).padStart(2, "0"); }, 50);</script></body></html>`);
      assert.equal((await new OutcomeWatch(OK).gate(page, opts)).status, "held");
    });
  });
});
