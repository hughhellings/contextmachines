// Verdicts on judged checks and bugs a page shows in its own words: a short quote (a number) held to the
// words beside it, a value the site never filled in ("{{name}}", "undefined") and a page stuck loading
// as measured FAILs, a check put on the wrong step of a wizard, and a judged pass of a code the page
// gave (typed back) that no fresh load can find. The rules first, then whole runs on a local site with
// a scripted AI (no AI, no network). Each correct page passes; each bug ends FAIL; no trap passes.
//   node --test cli/page-defects.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { brokenValueFinding, brokenValueLine, checkScope, loadingLine } from "../packages/scanner/src/tester/defects.ts";
import { judgedOutcome, shortQuoteInContext } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { goalNamesNothing, REACHED_NOTHING_NAMED, REACHED_UNNAMED, reachNamed, reachOnly, reachProblem, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const CART = `  main
    list
      listitem
        - text: Wool Socks
        [e3] button "-"
        - text: "3"
        [e4] button "+"
        - text: $36.00
      listitem
        - text: Felt Hat
        [e5] button "-"
        - text: "1"
        [e6] button "+"
        - text: $25.00
    paragraph: Shipping $4.00
    paragraph: Free returns for 30 days`;
const holds = (evidence: string[]): JudgeAnswer => ({ reasoning: "The row shows it.", evidence, verdict: "holds" });

describe("a short quote counts only beside the words the claim is about", () => {
  it("a number the claim names, on the page beside its label or row, holds", () => {
    const claim = "The Wool Socks row shows a quantity of 3";
    assert.equal(shortQuoteInContext("3", CART, claim), true);
    assert.equal(judgedOutcome(holds(["3"]), CART, false, { claim }).verdict, "holds");
    assert.equal(judgedOutcome(holds(["3", "Wool Socks"]), CART, false, { claim }).verdict, "holds");
  });
  it("a short quote alone is never enough: no claim, a number the claim doesn't name, or far from its label", () => {
    assert.equal(judgedOutcome(holds(["3"]), CART, false).verdict, "not_sure", "no claim");
    assert.equal(judgedOutcome(holds(["3"]), CART, false, { claim: "The Wool Socks row shows a quantity of 4" }).verdict, "not_sure", "the claim names another number");
    assert.equal(judgedOutcome(holds(["1"]), CART, false, { claim: "The Wool Socks row shows a quantity of 1" }).verdict, "not_sure", "the 1 is in another row");
    assert.equal(judgedOutcome(holds(["3"]), CART, false, { claim: "The quantity shown is 3" }).verdict, "not_sure", "nothing the claim is about is beside it");
    assert.equal(judgedOutcome(holds(["30"]), CART, false, { claim: "Wool Socks can be returned for 3 days" }).verdict, "not_sure", "3 is not 30");
    assert.equal(judgedOutcome(holds(["3"]), CART, false, { claim: "The Wool Socks row shows 3", typed: ["3"] }).verdict, "not_sure", "a number the test typed");
    assert.equal(judgedOutcome(holds(["7"]), CART, false, { claim: "The Wool Socks row shows 7" }).verdict, "not_sure", "not on the page");
  });
  it("a judge's fails with its quote stays a FAIL", () => {
    assert.equal(judgedOutcome({ reasoning: "36 + 25 is 61, the subtotal says $45.00", evidence: ["Subtotal $45.00"], verdict: "fails" }, CART, false, { claim: "The subtotal equals the line totals" }).verdict, "fails");
  });
});

describe("a value the site never filled in, and a page still loading, read from the page", () => {
  const page = (line: string) => `  main\n    heading "Your order" [level=1]\n    paragraph: ${line}\n    [e2] textbox "Note": undefined`;
  const step = "Read the greeting and confirm it names the customer's real first name";
  it("a placeholder or broken value on the line the step checks", () => {
    assert.equal(brokenValueLine(page("Thanks, {{firstName}}! Your order is ready."), step), "Thanks, {{firstName}}! Your order is ready.");
    assert.equal(brokenValueLine(page("Arrives by undefined"), "Check the delivery line says when it arrives: a real date"), "Arrives by undefined");
    assert.equal(brokenValueLine(page("Total: NaN items"), "Confirm the total of items is right"), "Total: NaN items");
    assert.equal(brokenValueLine(page("Thanks, [object Object]!"), "Confirm the thanks line names the customer"), "Thanks, [object Object]!");
  });
  it("never: a real value, a step that checks nothing, an unrelated line, a field's value, or the test's own typing", () => {
    assert.equal(brokenValueLine(page("Thanks, Maya! Your order is ready."), step), undefined);
    assert.equal(brokenValueLine(page("Thanks, {{firstName}}!"), "Click Next"), undefined, "the step checks nothing");
    assert.equal(brokenValueLine(page("Docs: a missing key reads as undefined"), step), undefined, "a line the step isn't about");
    assert.equal(brokenValueLine(`  main\n    [e2] textbox "Thanks": undefined`, step), undefined, "what a box holds");
    assert.equal(brokenValueLine(page("Thanks, undefined!"), step, ["undefined"]), undefined, "typed by the test");
  });
  // "Same row, not same node": the rule fires on what the check matched and its label/value partner.
  const CHECK = "Check the delivery line shows a real date";
  it("TRAP the broken value beside what the check matched still FAILs: same line, dt/dd pair, table row, a heading's greeting", () => {
    assert.equal(brokenValueLine(page("Arrives by undefined"), CHECK, [], { targets: ["Arrives by"], goal: "check the order page" }), "Arrives by undefined", "same line");
    const dl = `  main
    heading "Order 1041" [level=1]
    paragraph: Thanks for your order. We pack every parcel by hand and send it from our own workshop.
    term: Arrives by
    definition: undefined`;
    assert.equal(brokenValueLine(dl, CHECK, [], { targets: ["Arrives by"] }), "undefined", "the dd beside the checked dt");
    const table = `  main
    table
      row "Item Price"
        cell "Item"
        cell "Price"
      row "Total NaN"
        cell "Total"
        cell "NaN"`;
    assert.equal(brokenValueLine(table, "Confirm the total row shows a real price", [], { targets: ["Total"] }), "Total NaN", "the cell in the checked row");
    assert.equal(brokenValueLine(`  main
    heading "Hello, undefined" [level=1]`, "Check the greeting names the customer", [], { targets: ["Hello"] }), "Hello, undefined", "the greeting the heading check matched");
    assert.equal(brokenValueLine(`  main
    heading "Hello, {{firstName}}" [level=1]`, "Check the greeting names the customer", [], { targets: ["Hello"] }), "Hello, {{firstName}}", "a template in the checked heading");
  });
  const ARTICLE = `  main
    article
      heading "Array.prototype.map()" [level=1]
      paragraph: The map() method of Array instances creates a new array populated with the results of calling a function on every element.
      heading "Syntax" [level=2]
      code: map(callbackFn)
      heading "Mapped array contains undefined" [level=3]
      paragraph: When undefined or nothing is returned by the callback, the new array holds undefined at that index.`;
  it("TRAP a heading or article prose that uses the word is a page note, never a FAIL", () => {
    const words = "Check the array page shows the Syntax section heading";
    assert.equal(brokenValueLine(ARTICLE, words, [], { targets: ["Syntax"], goal: "find the array map docs and check they show the syntax" }), undefined, "matched the Syntax heading");
    assert.equal(brokenValueLine(ARTICLE, words, [], { targets: [], goal: "find the array map docs and check they show the syntax" }), undefined, "a judged check: tied by the goal, not a value's place");
    assert.equal(brokenValueLine(ARTICLE, "Check the array page shows the mapped heading", [], { targets: ["Mapped array contains undefined"] }), undefined, "a value the check itself expects");
    // A real broken value away from what the check matched: a note, not a FAIL.
    const far = `${ARTICLE}
    contentinfo
      paragraph: Last updated: undefined`;
    const f = brokenValueFinding(far, words, [], { targets: ["Syntax"], goal: "check the array docs show the syntax" });
    assert.deepEqual(f, { line: "Last updated: undefined", fails: false });
  });
  it("the scope is the whole block the match sits in (here its article), never past it; prose in it still never FAILs", () => {
    const page = `${ARTICLE}\n    paragraph: After the article`;
    const scope = checkScope(page, ["Syntax"])!;
    const lines = page.split("\n");
    const at = (words: string) => lines.findIndex((l) => l.includes(words));
    assert.ok(scope.has(at('"Syntax"')));
    assert.ok(scope.has(at("Mapped array")), "a later heading in the same article");
    assert.ok(!scope.has(at("After the article")), "past the article");
    assert.equal(checkScope(ARTICLE, ["Not on the page"]), undefined);
    assert.equal(brokenValueLine(ARTICLE, "Check the array page shows the Syntax section heading", [], { targets: ["Syntax"] }), undefined);
  });
  it("a loading line, but not 'loading more' under a list", () => {
    assert.equal(loadingLine(page("Loading your orders...")), "Loading your orders...");
    assert.equal(loadingLine(page("Please wait…")), "Please wait…");
    assert.equal(loadingLine(page("Loading more…")), undefined);
    assert.equal(loadingLine(page("Loaded 3 orders")), undefined);
  });
});

// ---------------------------------------------------------------------------------------------
// Whole runs on a local site.

const shell = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const PAGES: Record<string, string> = {
  "/greet-bad": shell("Review", `<h1>Review</h1><p>Thanks, {{firstName}}! Review your order below.</p><p>Arrives by undefined</p>`),
  "/docs-home": shell("Docs", `<h1>Docs</h1><p>Reference pages for every built-in.</p><a href="/docs-prose">Array map</a>`),
  "/docs-prose": shell("Array map", `<main><h1>Array map</h1><p>The map method creates a new array from the results of calling a function on every element.</p><h2>Syntax</h2><pre><code>map(callbackFn)</code></pre><h3>Mapped array contains undefined</h3><p>When undefined or nothing is returned by the callback, the new array holds undefined.</p></main>`),
  "/arrives-bad": shell("Order", `<main><h1>Order 1041</h1><p>Thanks for your order. We pack every parcel by hand.</p><dl><dt>Arrives by</dt><dd>undefined</dd></dl></main>`),
  "/start": shell("Acme", `<h1>Acme</h1><p>Tools for makers, sold since 1990.</p><nav><a href="/about">About</a> <a href="/gone">Careers</a> <a href="/elsewhere">Pricing</a> <a href="/vanished">Jobs</a></nav>`),
  "/vanished": shell("Acme", `<h1>Sorry, that is gone</h1><p>Whatever you were after has moved on. Try the home page.</p>`),
  "/about": shell("About us · Acme", `<h1>About us</h1><p>We are a small team making tools for makers since 1990.</p>`),
  "/gone": shell("Acme", `<h1>Page not found</h1><p>Sorry, we couldn't find that page. Try the home page.</p>`),
  "/elsewhere": shell("Welcome", `<h1>Hello there</h1><p>Sign up for our newsletter to hear about new tools.</p>`),
  "/greet-good": shell("Review", `<h1>Review</h1><p>Thanks, Maya! Review your order below.</p><p>Arrives by 4 March</p>`),
  "/orders-stuck": shell("Account", `<h1>Account</h1><button id="o">Orders</button><div id="v"><p>Overview</p></div><script>document.getElementById("o").onclick=()=>{document.getElementById("v").innerHTML="<p>Loading your orders...</p>"}</script>`),
  "/orders-side": shell("Account", `<h1>Account</h1><button id="o">Orders</button><div id="v"><p>Overview</p></div><aside><p>Loading recommendations...</p></aside><script>document.getElementById("o").onclick=()=>{document.getElementById("v").innerHTML="<ul><li>Order 1041 shipped</li></ul>"}</script>`),
  "/orders-good": shell("Account", `<h1>Account</h1><button id="o">Orders</button><div id="v"><p>Overview</p></div><script>document.getElementById("o").onclick=()=>{const v=document.getElementById("v");v.innerHTML="<p>Loading your orders...</p>";setTimeout(()=>{v.innerHTML="<ul><li>Order 1041 shipped</li><li>Order 1042 packed</li></ul>"},2500)}</script>`),
  "/wizard": shell("Setup", `<h1>Setup</h1>
    <section id="s1"><label for="n">Team name</label><input id="n"><button data-to="s2">Next</button></section>
    <section id="s2" hidden><label for="p">Tier</label><select id="p"><option>Basic</option><option>Gold</option></select><button data-to="s3">Next</button></section>
    <section id="s3" hidden><button id="make">Finish</button><output role="status"></output></section>
    <script>for(const b of document.querySelectorAll("[data-to]"))b.onclick=()=>{for(const s of document.querySelectorAll("section"))s.hidden=true;document.getElementById(b.dataset.to).hidden=false};
    document.getElementById("make").onclick=()=>{document.querySelector("output").textContent=location.search.includes("bug")?"Done":"Made team "+document.getElementById("n").value+" on "+document.getElementById("p").value}</script>`),
  "/basket": shell("Basket", `<h1>Basket</h1><p>Mugs <button id="up">+</button> <span id="q">1</span></p><p id="sum">Summary: 1 item</p><script>document.getElementById("up").onclick=()=>{const q=document.getElementById("q");q.textContent=String(Number(q.textContent)+1)}</script>`),
  "/code": shell("Door", `<h1>Door</h1><p>Your code is <b>K7-PLUM-42</b></p><form id="f"><label for="c">Code</label><input id="c"><label for="w">Who</label><input id="w"><button>Enter</button></form><p id="r"></p>
    <script>document.getElementById("f").onsubmit=(e)=>{e.preventDefault();if(document.getElementById("c").value==="K7-PLUM-42"){document.getElementById("f").remove();document.getElementById("r").textContent="Access granted to the members area"}}</script>`),
};

let site: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-defects-"));
  dirs.push(d);
  return d;
};
before(async () => {
  site = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const html = PAGES[path];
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

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name) });
const fill = (name: string, value: string): Move => (i) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", name), value });
const select = (name: string, value: string): Move => (i) => ({ type: "select", ref: refIn(i.snapshot, "combobox", name), value });

function scripted(plan: PlannedStep[], moves: Record<number, Move[]>, judge?: (input: JudgeInput) => JudgeAnswer): TesterBrain {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left[input.n]?.shift() ?? { type: "done" };
      return typeof m === "function" ? m(input) : m;
    },
    ...(judge ? { judge: async (input: JudgeInput) => judge(input) } : {}),
  };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const run = async (path: string, goal: string, brain: TesterBrain) => (await runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 1500, goal, brain, noMedia: true })).result;
/** A judge that holds on the first page line containing `words` (quoting it), and is unsure otherwise. */
const judgeOn = (words: string) => (input: JudgeInput): JudgeAnswer => {
  const line = input.outline.split("\n").map((l) => l.replace(/^\s*-?\s*(\[e\d+\]\s*)?/, "").replace(/^(text|paragraph|listitem|status):\s*/, "").replace(/^"|"$/g, "")).find((l) => l.includes(words));
  return line ? { reasoning: "it shows", evidence: [line], verdict: "holds" } : { reasoning: "the page is still loading", evidence: [], verdict: "not_sure" };
};

describe("whole runs: each bug ends FAIL, each correct page passes", { concurrency: 3 }, () => {
  const GREET = "check the greeting uses a real first name and the delivery line names a date";
  const greetPlan = [step("Read the greeting", { kind: "text_visible", text: "Review your order below" }, "Read the greeting and confirm it says Thanks with the customer's real first name"), step("Read the delivery line", { kind: "text_visible", text: "Arrives by" }, "Confirm the text after Arrives by is a real date")];
  it("a placeholder on the greeting the step checks: FAIL, quoting the line", async () => {
    const out = await run("/greet-bad", GREET, scripted(greetPlan, {}));
    assert.equal(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.match(out.steps[0]!.reason ?? "", /never filled in: "Thanks, \{\{firstName\}\}!/);
  });
  it("the same page with real values: PASS", async () => {
    const out = await run("/greet-good", GREET, scripted(greetPlan, {}));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
  });

  const ORDERS = "open the Orders tab and check your orders are listed";
  const ordersPlan = [step("Open the orders", { kind: "judged", claim: "The page lists at least one order" }, "Click Orders and look at the orders listed")];
  it("a list stuck on 'Loading your orders...': FAIL after a bounded wait, said", async () => {
    const out = await run("/orders-stuck", ORDERS, scripted(ordersPlan, { 1: [click("button", "Orders")] }, judgeOn("Order 10")));
    assert.equal(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.match(out.steps[0]!.reason ?? "", /after waiting \d+s more, the page still shows only "Loading your orders\.\.\."/);
  });
  it("a list that loads: PASS", async () => {
    const out = await run("/orders-good", ORDERS, scripted(ordersPlan, { 1: [click("button", "Orders")] }, judgeOn("Order 10")));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
  });

  // A pass on a check that holds while the list is still loading (the page's heading) shows nothing.
  const headPlan = [step("Open the orders", { kind: "text_visible", text: "Account" }, "Click Orders and look at the orders listed")];
  it("a pass on the heading while 'Loading your orders...' never ends: FAIL, never PASS", async () => {
    const out = await run("/orders-stuck", ORDERS, scripted(headPlan, { 1: [click("button", "Orders")] }));
    assert.equal(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.match(out.steps[0]!.reason ?? "", /still shows only "Loading your orders\.\.\."/);
  });
  // The heading ("Account") held before the step, so it never measures "your orders are listed": the
  // end's AI judge decides on the loaded list. With no judge it is NOT SURE, never a FAIL from the loading guard.
  it("the same heading check on a list that loads: PASS (the end judge sees the orders), NOT SURE with no judge", async () => {
    const out = await run("/orders-good", ORDERS, scripted(headPlan, { 1: [click("button", "Orders")] }, judgeOn("Order 10")));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    const bare = await run("/orders-good", ORDERS, scripted(headPlan, { 1: [click("button", "Orders")] }));
    assert.equal(bare.verdict, "not_sure", JSON.stringify(bare.steps.map((s) => [s.verdict, s.reason])));
  });
  it("a side panel still loading something the goal doesn't name doesn't fail a list that shows", async () => {
    const out = await run("/orders-side", ORDERS, scripted(headPlan, { 1: [click("button", "Orders")] }, judgeOn("Order 10")));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    const bare = await run("/orders-side", ORDERS, scripted(headPlan, { 1: [click("button", "Orders")] }));
    assert.equal(bare.verdict, "not_sure", JSON.stringify(bare.steps.map((s) => [s.verdict, s.reason])));
  });

  const WIZ = "walk through the setup wizard with the team name Orca on the Gold tier and read the summary";
  const wizPlan = [
    step("Name the team", { kind: "text_visible", text: "Tier" }, "Type Orca into Team name and press Next"),
    step("Pick the tier", { kind: "text_visible", text: "Orca" }, "Pick Gold in Tier and press Next"),
    step("Finish", { kind: "text_visible", text: "Made team Orca on Gold" }, "Press Finish and read the summary"),
  ];
  const wizMoves = { 1: [fill("Team name", "Orca"), click("button", "Next")], 2: [select("Tier", "Gold"), click("button", "Next")], 3: [click("button", "Finish")] };
  it("a check of the earlier step's typing put on the wrong step goes on, weak, and the last step decides: PASS", async () => {
    const out = await run("/wizard", WIZ, scripted(wizPlan, wizMoves, judgeOn("Made team")));
    assert.equal(out.steps[1]!.verdict, "passed", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.match(out.steps[1]!.weak ?? "", /typed in an earlier step/);
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
  });
  it("trap: the summary never says it, so the last step still FAILs", async () => {
    const out = await run("/wizard?bug", WIZ, scripted(wizPlan, wizMoves, judgeOn("Made team")));
    assert.equal(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
  });
  it("trap: the same misplaced check on the last step is a FAIL", async () => {
    const out = await run("/wizard", WIZ, scripted(wizPlan.slice(0, 2), wizMoves, judgeOn("Made team")));
    assert.equal(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
  });

  const codeStep = (intent: string) => [step("Enter the code", { kind: "judged", claim: "After submitting, the page says access was granted" }, intent)];
  it("a code the page gives, typed back and submitted, judged on the page's own words: PASS", async () => {
    const out = await run("/code", "type the code the page shows into the form and submit it to get access", scripted(codeStep("Type the code the page shows into Code and press Enter to submit"), { 1: [fill("Code", "K7-PLUM-42"), click("button", "Enter")] }, judgeOn("Access granted")));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.equal(out.steps[0]!.judged?.by, "check");
  });
  it("typed values on a page that keeps nothing: passes only on the site's own new words, labelled as seen on screen only", async () => {
    const out = await run("/code", "type the code the page shows and your name Bramwell into the form and submit it to get access", scripted(codeStep("Type the code the page shows into Code, Bramwell into Who, and press Enter to submit"), { 1: [fill("Code", "K7-PLUM-42"), fill("Who", "Bramwell"), click("button", "Enter")] }, judgeOn("Access granted")));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason, s.judged])));
    assert.match(out.steps[0]!.judged?.reason ?? "", /new words "Access granted[^"]*", which appeared after this run's press \(seen in this session; this page keeps it only on screen/);
  });

  const basketPlan = [step("Add a mug", { kind: "judged", claim: "The quantity of mugs went up" }, "Press + next to Mugs"), step("Read the summary", { kind: "judged", claim: "The summary counts the mugs in the basket" }, "Read the summary line")];
  const answers = (second: JudgeAnswer) => (input: JudgeInput): JudgeAnswer => (/went up/.test(input.claim) ? { reasoning: "can't tell what it was", evidence: [], verdict: "not_sure" } : second);
  it("a judged step on the way the judge was unsure about doesn't stop the run: a later plain FAIL is the verdict", async () => {
    const out = await run("/basket", "add a mug and check the summary counts it", scripted(basketPlan, { 1: [click("button", "+")] }, answers({ reasoning: "2 mugs, the summary says 1 item", evidence: ["Summary: 1 item"], verdict: "fails" })));
    assert.deepEqual(out.steps.map((s) => s.verdict), ["not_sure", "failed"]);
    assert.equal(out.verdict, "fail");
  });
  it("trap: when the later steps pass, the unsure step keeps the run NOT SURE, never a pass", async () => {
    const out = await run("/basket", "add a mug and check the summary counts it", scripted(basketPlan, { 1: [click("button", "+")] }, answers({ reasoning: "it counts", evidence: ["Summary: 1 item"], verdict: "holds" })));
    assert.equal(out.steps[0]!.verdict, "not_sure");
    assert.equal(out.verdict, "not_sure");
  });
  it("an AI stuck on a judged step whose judge plainly says the claim fails: FAIL; one the judge holds stays NOT SURE", async () => {
    const plan = [step("Read the summary", { kind: "judged", claim: "The summary counts the mugs in the basket" }, "Press + next to Mugs and read the summary line")];
    const stuck: Move = { type: "stuck", why: "the summary doesn't match" };
    const bad = await run("/basket", "add a mug and check the summary counts it", scripted(plan, { 1: [click("button", "+"), stuck, stuck, stuck] }, () => ({ reasoning: "2 mugs, the summary says 1 item", evidence: ["Summary: 1 item"], verdict: "fails" })));
    assert.equal(bad.verdict, "fail", JSON.stringify(bad.steps.map((s) => [s.verdict, s.reason])));
    assert.match(bad.steps[0]!.reason ?? "", /the AI judge said the claim doesn't hold/);
    const held = await run("/basket", "add a mug and check the summary counts it", scripted(plan, { 1: [click("button", "+"), stuck, stuck, stuck] }, () => ({ reasoning: "it counts", evidence: ["Summary: 1 item"], verdict: "holds" })));
    assert.equal(held.verdict, "not_sure", JSON.stringify(held.steps.map((s) => [s.verdict, s.reason])));
  });
});

describe("whole runs: a broken value is judged by where it sits; a reach-only pass says what it is", { concurrency: 3 }, () => {
  it("TRAP a docs heading about undefined doesn't fail a step whose check matched another heading: PASS, with a page note at most", async () => {
    const plan = [step("Check the array page shows the syntax", { kind: "text_visible", text: "Syntax" }, "Open Array map and confirm the array map page shows the Syntax heading")];
    const out = await run("/docs-home", "open the array map docs and check they show the syntax", scripted(plan, { 1: [click("link", "Array map")] }));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.equal(out.passKind, "measured");
  });
  it("TRAP 'Arrives by' with undefined in its dd: still a measured FAIL", async () => {
    const plan = [step("Read the delivery line", { kind: "text_visible", text: "Arrives by" }, "Confirm the text after Arrives by is a real date")];
    const out = await run("/arrives-bad", "check the order page says when it arrives", scripted(plan, {}));
    assert.equal(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.match(out.steps[0]!.reason ?? "", /never filled in: "undefined"/);
  });
  it("a goal that names nothing to check, reaching the page meant: PASS of its own kind, said so", async () => {
    const plan = [step("Open About", { kind: "url_contains", text: "/about" }, "Click the About link")];
    const out = await run("/start", "open the about page", scripted(plan, { 1: [click("link", "About")] }));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.equal(out.passKind, "reached");
    assert.equal(out.reached, REACHED_NOTHING_NAMED);
  });
  it("TRAP a soft-404 at the address reached (status 200): never a pass", async () => {
    const plan = [step("Open Careers", { kind: "url_contains", text: "/gone" }, "Click the Careers link")];
    const out = await run("/start", "open the careers page", scripted(plan, { 1: [click("link", "Careers")] }));
    assert.notEqual(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.match(out.steps[0]!.reason ?? "", /Page not found/);
  });
  it("TRAP a missing page in words no 404 rule knows: never a 'measured' pass; at most a reach-only one that says its page names nothing asked", async () => {
    const plan = [step("Open Jobs", { kind: "url_contains", text: "/vanished" }, "Click the Jobs link")];
    const out = await run("/start", "open the jobs page", scripted(plan, { 1: [click("link", "Jobs")] }));
    assert.notEqual(out.passKind, "measured");
    if (out.verdict === "pass") assert.match(out.reached ?? "", /don't name what the goal or the press named/);
  });
  it("a page whose title and heading name nothing of the goal or the press: a reach-only pass that says so", async () => {
    const plan = [step("Open Pricing", { kind: "url_contains", text: "/elsewhere" }, "Click the Pricing link")];
    const out = await run("/start", "open the pricing page", scripted(plan, { 1: [click("link", "Pricing")] }));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.equal(out.passKind, "reached");
    assert.equal(out.reached, `${REACHED_NOTHING_NAMED}; ${REACHED_UNNAMED}`);
  });
  it("a measured check of what the page shows is 'measured', not 'reached'", async () => {
    const plan = [step("Open About", { kind: "text_visible", text: "small team" }, "Click the About link")];
    const out = await run("/start", "open the about page and check it says we are a small team", scripted(plan, { 1: [click("link", "About")] }));
    assert.equal(out.verdict, "pass", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.equal(out.passKind, "measured");
  });
});

describe("reach-only passes, by rule", () => {
  it("a goal names nothing to check only when it has no check, quote, number or shown-words", () => {
    assert.equal(goalNamesNothing("open the about page"), true);
    assert.equal(goalNamesNothing("go to the blog"), true);
    assert.equal(goalNamesNothing("open the about page and check it names the founder"), false);
    assert.equal(goalNamesNothing('open the "Pricing" page'), false);
    assert.equal(goalNamesNothing("see that the about link takes you to his page with his birth details"), false);
    assert.equal(goalNamesNothing("open the 2024 report"), false);
  });
  it("only address, title or no check, none judged, nothing kept measured", () => {
    const passed = (kind: string) => ({ verdict: "passed" as const, check: (kind === "none" ? { kind } : { kind, text: "x" }) as Check });
    assert.equal(reachOnly([passed("url_contains"), passed("none")], { proofHeld: false }), true);
    assert.equal(reachOnly([passed("url_contains"), passed("text_visible")], { proofHeld: false }), false);
    assert.equal(reachOnly([passed("url_contains")], { proofHeld: true }), false);
    assert.equal(reachOnly([{ ...passed("title_contains"), judged: { by: "check", reason: "r", image: false } }], { proofHeld: false }), false);
  });
  it("reached is measured: the end page is not the start, not a missing page, shows words", () => {
    const f = { start: "http://a.test/", end: "http://a.test/about", text: 200 };
    assert.equal(reachProblem(f), undefined);
    // The END page is what counts: a page passed through on the way back proves nothing.
    assert.match(reachProblem({ ...f, end: "http://a.test/#top" }) ?? "", /ended on the page it began on/);
    assert.match(reachProblem({ ...f, end: "http://a.test/" }) ?? "", /ended on the page it began on/);
    assert.match(reachProblem({ ...f, missing: 'it says "Page not found"' }) ?? "", /Page not found/);
    assert.match(reachProblem({ ...f, text: 0 }) ?? "", /no words/);
  });
  it("the page reached is named by the goal's words or the press's", () => {
    const f = { title: "About us · Acme", heading: "About us", pressed: ["About"], goal: "open the about page" };
    assert.equal(reachNamed(f), true);
    assert.equal(reachNamed({ ...f, goal: "click the first product", pressed: ["Blue mug"], title: "Blue mug · Shop", heading: "Blue mug" }), true, "the clicked link's name");
    assert.equal(reachNamed({ ...f, title: "Welcome", heading: "Hello there" }), false);
  });
});
