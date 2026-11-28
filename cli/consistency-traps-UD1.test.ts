// UD1: "undefined" on a JavaScript docs page is the language's own word, not a value the site never filled in.
// A long docs page links the word to its own page (<a><code>undefined</code></a>) inside prose; on a long page
// the outline keeps the link and leaves out the sentence round it, and draws main inside the header. That link
// once FAILed a step that only checked the Syntax heading. The real tester runs each page on a local server with
// a scripted AI (no AI, no network): the docs pages never FAIL; each page with a real unfilled value still FAILs.
// Plus the pure rules on outlines shaped like that page.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-UD1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { brokenValueFinding, brokenValueLine, docsStructure } from "../packages/scanner/src/tester/defects.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const STEP = "Check the call syntax shows Look at the opened docs page and confirm it has a Syntax section showing how to call the method.";
const GOAL = "See that I can find the docs for the list map method and that the page shows how to call it";
const SCOPE = { targets: ["Syntax"], goal: GOAL };

/** A long docs page's outline as the tester draws it: main drawn inside the header, prose left out, links kept. */
const CUT = `      [e2] link "Skip to main content"
  banner
    navigation
      [e21] link "Docs"
      [e22] link "Guides"
    main
        heading "Sequence.prototype.map()" [level=1]
        paragraph
          text: The
          code: map()
          text: method makes a new sequence from the results of a function.
      complementary
        navigation
          heading "On this page" [level=2]
              [e130] link "Syntax"
        region "Try it"
          heading "Try it" [level=2]
          heading "Syntax" [level=2]
          code: map(fn)
          heading "Mapped sequence holds undefined" [level=3]
            [e364] link "Mapped sequence holds undefined"
            [e366] link "undefined"
            [e369] link "filter()"`;
/** The same page drawn in full: the sentence in pieces, the link wrapping its code sample. */
const FULL = `  banner
    navigation
      [e21] link "Docs"
    main
        heading "Sequence.prototype.map()" [level=1]
      complementary
        navigation
          heading "On this page" [level=2]
        region "Syntax"
          heading "Syntax" [level=2]
          code: map(fn)
        region "Mapped sequence holds undefined"
          heading "Mapped sequence holds undefined" [level=3]
          paragraph
            text: When
            [e366] link "undefined"
              code: undefined
            text: or nothing is returned, the new sequence holds
            code: undefined
            text: at that place.`;

describe("UD1 pure: the word on a docs page is never a value never filled in", () => {
  it("the page that FAILed: a link that is the word itself, on a docs page drawn with main inside the header", () => {
    assert.equal(docsStructure(CUT), true, "main drawn inside the header is still the main content");
    assert.equal(brokenValueFinding(CUT, STEP, [], SCOPE), undefined);
    assert.equal(brokenValueFinding(FULL, STEP, [], SCOPE), undefined);
  });
  it("the docs page about the word itself: its heading and its prose", () => {
    const own = `  main
    heading "undefined" [level=1]
    paragraph: The undefined global property represents the primitive value undefined.
    heading "NaN" [level=2]
    paragraph: The NaN global property is a value representing Not-A-Number.
    code: let x; console.log(x); // undefined
    code: Number("x") // NaN`;
    assert.equal(brokenValueFinding(own, "Check the page shows the value heading", [], { targets: ["undefined"] }), undefined);
    assert.equal(brokenValueFinding(own, "Check the page shows what the property is", [], { targets: [] }), undefined);
  });
  it("prose drawn in pieces on a docs page: a word about code right before the word makes it prose", () => {
    const pieces = `
    paragraph
      text: When the callback returns
      strong: undefined
      text: the array keeps an empty place.`;
    const docs = `  main
    heading "Notes on callbacks" [level=1]
    code: const out = items.map((x) => x);
    code: map(fn)${pieces}`;
    assert.equal(brokenValueLine(docs, "Check the post shows the callback note", [], { targets: ["Notes on callbacks"] }), undefined);
    // Off a docs page the piece on its own decides, as before: alone in its element, it fails.
    const blog = `  main
    heading "Notes on callbacks" [level=1]${pieces}`;
    assert.equal(brokenValueLine(blog, "Check the post shows the callback note", [], { targets: ["Notes on callbacks"] }), "undefined");
  });
  it("TRAP a real unfilled value still FAILs, on a docs page too", () => {
    const shop = (line: string) => `  main\n    heading "Your order" [level=1]\n    ${line}`;
    const words = "Check the order page shows the customer's real name and the total";
    assert.equal(brokenValueLine(shop("paragraph: Hello undefined"), words), "Hello undefined");
    assert.equal(brokenValueLine(shop("paragraph: Total: undefined"), words), "Total: undefined");
    assert.equal(brokenValueLine(shop("paragraph: Price: NaN"), words), "Price: NaN");
    assert.equal(brokenValueLine(shop("paragraph: Hi {{userName}}, your order is ready"), words), "Hi {{userName}}, your order is ready");
    assert.equal(brokenValueLine(shop("link \"undefined\""), words), "undefined", "a name never filled in, off a docs page");
    // Pieces of a sentence that put the word in a value's place: the piece still fails.
    assert.equal(brokenValueLine(shop("paragraph\n      text: Hello\n      strong: undefined\n      text: , welcome back"), words), "undefined");
    // On a docs page, a value's place still fails: a label's colon, a greeting, a template.
    const docs = (line: string) => CUT.replace("      complementary", `        paragraph: ${line}\n      complementary`);
    assert.equal(brokenValueLine(docs("Last reviewed by: undefined"), STEP, [], SCOPE), "Last reviewed by: undefined");
    assert.equal(brokenValueLine(docs("Price: NaN"), STEP, [], SCOPE), "Price: NaN");
    assert.equal(brokenValueLine(docs("Hello {{userName}}"), STEP, [], SCOPE), "Hello {{userName}}");
    assert.equal(brokenValueLine(docs("Hello undefined"), STEP, [], SCOPE), "Hello undefined");
  });
  /** The docs page CUT with lines added to its main content (each line already indented under main). */
  const inDocs = (lines: string) => CUT.replace("      complementary", `${lines}\n      complementary`);
  const VAL = "Check the page shows the real title, author, label and count";
  it("TRAP a template, [object Object] or Invalid Date as a name on a docs page still FAILs", () => {
    for (const [lines, said] of [
      ['        heading "{{ page.title }}" [level=2]', "{{ page.title }}"],
      ['        link "[object Object]"', "[object Object]"],
      ['        heading "${title}" [level=2]', "${title}"],
      ['        tab "Invalid Date"', "Invalid Date"],
    ] as const)
      assert.equal(brokenValueLine(inDocs(lines), VAL), said, lines);
  });
  it("TRAP a broken word alone in a link, button or tab on a docs page, outside a section about the word, still FAILs", () => {
    for (const lines of [
      '        paragraph: "Next:"\n        link "undefined"',
      '        paragraph\n          text: Written by\n          link "undefined"',
      '        button "undefined"',
      '        tab "undefined"',
      '        menuitem "NaN"',
      // A page title never filled in: the heading is the word, but what follows is not about it.
      '        heading "undefined" [level=2]\n        paragraph\n          text: Install the package with\n          code: npm install pkg',
    ])
      assert.ok(brokenValueFinding(inDocs(lines), VAL)?.fails, lines);
  });
  it("TRAP NaN and Invalid Date in a sentence on a docs page still FAIL", () => {
    for (const line of ["Showing 1 to 10 of NaN results", "Last updated Invalid Date", "Downloads this week NaN"])
      assert.equal(brokenValueLine(inDocs(`        paragraph: ${line}`), VAL), line);
  });
  it("TRAP undefined split out of a sentence still FAILs: on a docs page in a value's place, and off one always", () => {
    assert.ok(brokenValueFinding(inDocs("        paragraph\n          text: Signed in as\n          strong: undefined"), VAL)?.fails);
    const shop = (pieces: string) => `  main\n    heading "Homes for sale" [level=1]\n    paragraph\n${pieces}`;
    assert.ok(brokenValueFinding(shop("      text: We found\n      strong: undefined\n      text: properties near you"), "Check the page shows the real number of homes")?.fails);
    assert.ok(brokenValueFinding(shop("      text: Free returns within\n      strong: undefined\n      text: days"), "Check the page shows the real returns period")?.fails);
  });
  it("TRAP a cell that only wraps code holding the word still FAILs, on any page", () => {
    const table = `  main\n    heading "Your order" [level=1]\n    table\n      row\n        cell "Order ID"\n        cell "undefined"\n          code: undefined`;
    assert.ok(brokenValueFinding(table, "Check the page shows the real order id")?.fails);
    assert.ok(brokenValueFinding(inDocs('        table\n          row\n            cell "API key"\n            cell "undefined"\n              code: undefined'), "Check the page shows the real API key")?.fails);
  });
});

// ---------------------------------------------------------------------------------------------
// Whole runs on a local site.

/** Plain prose to make the page long, so its outline is cut as a real docs page's is. */
const filler = (n: number) =>
  Array.from({ length: n }, (_, i) => `<section aria-labelledby="x${i}"><h3 id="x${i}">Example ${i + 1}: mapping step ${i + 1}</h3><p>This example shows one more way to turn each item of a sequence into a new item, keeping the order of the items as they were in the first place.</p><pre><code>const out${i} = items.map((item) => item * ${i + 2});</code></pre></section>`).join("");
const docsPage = (extra = "") => `<!doctype html><html><head><title>Sequence.prototype.map()</title></head><body>
<div class="page"><header><nav><a href="/">Docs</a> <a href="/">Guides</a> <a href="/">Reference</a></nav></header>
<div class="layout"><main>
<div><h1>Sequence.prototype.map()</h1><p>The <code>map()</code> method makes a new sequence from the results of a function called on every item.</p>${extra}</div>
<div>
<section aria-labelledby="syntax"><h2 id="syntax">Syntax</h2><pre><code>map(fn)\nmap(fn, thisArg)</code></pre></section>
${filler(30)}
<section aria-labelledby="undef"><h3 id="undef"><a href="#undef">Mapped sequence holds undefined</a></h3><p>When <a href="/undefined"><code>undefined</code></a> or nothing is returned, the new sequence holds <code>undefined</code> at that place. To drop the item instead, chain a <a href="/filter"><code>filter()</code></a> method.</p><pre><code>[1, 2, 3].map((n) => { if (n &lt; 2) return n; }); // [1, undefined, undefined]</code></pre></section>
${filler(6)}
</div>
<aside><nav><h2>On this page</h2><a href="#syntax">Syntax</a> <a href="#undef">Mapped sequence holds undefined</a></nav></aside>
</main></div>
<footer><p>Docs written by their readers.</p></footer></div></body></html>`;
const ownPage = `<!doctype html><html><head><title>undefined</title></head><body><header><nav><a href="/">Docs</a></nav></header><main>
<h1>undefined</h1><p>The <code>undefined</code> global property represents the primitive value <code>undefined</code>. It is one of the primitive types.</p>
<h2>Syntax</h2><pre><code>undefined</code></pre><h2>Description</h2><p>A variable that has not been assigned a value is of type undefined. A method or statement also returns undefined if the variable being evaluated does not have an assigned value.</p>
<pre><code>let x;\nconsole.log(typeof x); // "undefined"</code></pre></main></body></html>`;
const shopPage = (greeting: string, total: string) => `<!doctype html><html><head><title>Your order</title></head><body><header><nav><a href="/">Shop</a></nav></header><main>
<h1>Your order</h1><p>${greeting}</p><dl><dt>Total</dt><dd>${total}</dd></dl></main></body></html>`;

const home = `<!doctype html><html><head><title>Docs</title></head><body><main><h1>Docs</h1><p>Reference pages and a test shop.</p><ul>${["docs", "docs-reviewed-bad", "undefined", "shop-hello-bad", "shop-total-bad", "shop-price-bad", "shop-template-bad", "shop-good"].map((p) => `<li><a href="/${p}">Open ${p}</a></li>`).join("")}</ul></main></body></html>`;
const PAGES: Record<string, string> = {
  "/": home,
  "/docs": docsPage(),
  "/docs-reviewed-bad": docsPage(`<p>Last reviewed by: undefined</p>`),
  "/undefined": ownPage,
  "/shop-hello-bad": shopPage("Hello undefined, welcome back", "£12.00"),
  "/shop-total-bad": shopPage("Hello Maya, welcome back", "Total: undefined"),
  "/shop-price-bad": shopPage("Hello Maya, welcome back", "Price: NaN"),
  "/shop-template-bad": shopPage("Hello {{userName}}, welcome back", "£12.00"),
  "/shop-good": shopPage("Hello Maya, welcome back", "£12.00"),
};

let site: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
before(async () => {
  site = createServer((req, res) => {
    const html = PAGES[new URL(req.url ?? "/", "http://x").pathname];
    if (html) res.writeHead(200, { "content-type": "text/html" }).end(html);
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  site?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A scripted AI: step 1 opens the page by its link on the home page, then every step is done. */
function brain(plan: PlannedStep[], link: string): TesterBrain {
  let clicked = false;
  return {
    async plan() {
      return plan;
    },
    async decide(i: DecideInput): Promise<Action> {
      if (i.n !== 1 || clicked) return { type: "done" };
      clicked = true;
      const m = new RegExp(`\\[(e\\d+)\\] link "${link}"`).exec(i.snapshot);
      return { type: "click", ref: m ? m[1]! : "e9999" };
    },
  };
}
const step = (title: string, check: Check, intent: string): PlannedStep => ({ title, intent, check });
async function run(path: string, goal: string, checks: PlannedStep[]) {
  const plan = [step("Open the page", { kind: "url_contains", text: path }, `Click the Open ${path.slice(1)} link`), ...checks];
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ud1-"));
  dirs.push(dir);
  return (await runTest({ url: `${base}/`, dir, browser, checkWaitMs: 1500, goal, brain: brain(plan, `Open ${path.slice(1)}`), noMedia: true, measuredOnly: true })).result;
}
const why = (r: Awaited<ReturnType<typeof run>>) => JSON.stringify(r.steps.map((s) => [s.verdict, s.reason]));
/** Why the run failed: the failed step's reason (the step that opens the page checks the goal's values too). */
const checked = (r: Awaited<ReturnType<typeof run>>) => r.steps.find((s) => s.verdict === "failed")?.reason ?? "";
const syntaxPlan = [step("Check the call syntax shows", { kind: "element_visible", role: "heading", name: "Syntax" }, "Look at the opened docs page and confirm it has a Syntax section showing how to call the method.")];

describe("UD1 whole runs: the docs pages never FAIL; real unfilled values still FAIL", { concurrency: 2 }, () => {
  it("TRAP the long docs page that links the word inside prose: PASS, not a FAIL", async () => {
    const out = await run("/docs", GOAL, syntaxPlan);
    assert.equal(out.verdict, "pass", why(out));
  });
  it("TRAP the docs page about undefined itself: PASS, not a FAIL", async () => {
    const plan = [step("Check the page names the value", { kind: "element_visible", role: "heading", name: "Syntax" }, "Confirm the page shows the Syntax heading and what the value is")];
    const out = await run("/undefined", "open the docs for undefined and check the page shows the syntax", plan);
    assert.equal(out.verdict, "pass", why(out));
  });
  it("TRAP the same docs page with 'Last reviewed by: undefined': FAIL, quoting it", async () => {
    const out = await run("/docs-reviewed-bad", GOAL, syntaxPlan);
    assert.equal(out.verdict, "fail", why(out));
    assert.match(checked(out), /never filled in: "Last reviewed by: undefined"/);
  });
  const shopPlan = [step("Check the order shows real values", { kind: "element_visible", role: "heading", name: "Your order" }, "Confirm the page greets the customer by their real name and shows a real total")];
  for (const [path, line] of [
    ["/shop-hello-bad", "Hello undefined, welcome back"],
    ["/shop-total-bad", "Total: undefined"],
    ["/shop-price-bad", "Price: NaN"],
    ["/shop-template-bad", "Hello {{userName}}, welcome back"],
  ] as const)
    it(`TRAP ${path}: FAIL, quoting "${line}"`, async () => {
      const out = await run(path, "open the order and check it shows the customer's real name and a real total", shopPlan);
      assert.equal(out.verdict, "fail", why(out));
      assert.ok(checked(out).includes(`never filled in: "${line}"`), why(out));
    });
  it("the shop page with real values: PASS", async () => {
    const out = await run("/shop-good", "open the order and check it shows the customer's real name and a real total", shopPlan);
    assert.equal(out.verdict, "pass", why(out));
  });
});
