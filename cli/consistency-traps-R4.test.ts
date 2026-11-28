// R4: a place the goal only acts on inside the page (a question it expands, a box it ticks) is an item on the page,
// never the page reached: a heading naming another item is no contrary for it. A place the goal opens, visits or
// goes to is still a page, and its contrary stays. Invented names only.
//   node --test --test-concurrency=3 cli/consistency-traps-R4.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import type { GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { GOAL_CARD_SCHEMA } from "../packages/scanner/src/tester/goalspec.ts";
import { inPagePlace, outcomeState, type OutcomeFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("inPagePlace", () => {
  it("expand the first question: an item on the page", () => {
    assert.equal(inPagePlace({ place: "first question" }, { actions: ["expand the first question"], goal: "Expand the first question and check its answer is shown" }), true);
    assert.equal(inPagePlace({ place: "Late fees box" }, { actions: [], goal: "Tick the Late fees box and check the total shows 12" }), true);
  });
  it("open the Polo page: a page", () => {
    assert.equal(inPagePlace({ place: "Polo" }, { actions: ["open the Polo page"], goal: "Open the Polo page and check its price is £20" }), false);
  });
  it("go to Settings and tick X: Settings is gone to", () => {
    assert.equal(inPagePlace({ place: "Settings" }, { actions: ["go to Settings", "tick Dark mode"], goal: "Go to Settings and tick Dark mode, then check it is on" }), false);
  });
  it("TRAP select, show, scroll, hover, choose: they may lead to the item's own page, so never an in-page item", () => {
    assert.equal(inPagePlace({ place: "Pro plan" }, { actions: ["select the Pro plan"], goal: "Select the Pro plan and check the price is $20" }), false);
    assert.equal(inPagePlace({ place: "Polo shirt" }, { actions: ["show the Polo shirt"], goal: "Show the Polo shirt and check it costs £20" }), false);
    assert.equal(inPagePlace({ place: "Polo shirt" }, { actions: ["scroll to the Polo shirt"], goal: "Scroll to the Polo shirt and check it costs £20" }), false);
    assert.equal(inPagePlace({ place: "Polo" }, { actions: [], goal: "Select Polo, then check its price is £20" }), false);
    assert.equal(inPagePlace({ place: "Pro plan" }, { actions: ["choose the Pro plan"], goal: "Choose the Pro plan and check the price is $20" }), false);
    assert.equal(inPagePlace({ place: "first user picture" }, { actions: ["hover over the first user picture"], goal: "Hover over the first user picture and check its name shows" }), false);
  });
  it("TRAP a place that is a page by its own words, or a clause on a page: never an in-page item", () => {
    assert.equal(inPagePlace({ place: "Pricing page" }, { actions: ["expand the FAQ on the Pricing page"], goal: "Expand the FAQ on the Pricing page and check it lists refunds" }), false);
    assert.equal(inPagePlace({ place: "Fenwick FAQ" }, { actions: ["expand the Fenwick FAQ on the Help page"], goal: "Expand the Fenwick FAQ on the Help page and check it lists refunds" }), false);
    assert.equal(inPagePlace({ place: "Settings screen" }, { actions: ["toggle the Settings screen"] }), false);
  });
  it("TRAP select the Pro plan, landing on the Basic plan page that also shows $20: the contrary stays, even on the start document", () => {
    const o: GoalOutcome = { kind: "value", target: "price", value: "$20", place: "Pro plan" };
    const f: OutcomeFacts = { scope: "none", place: { found: false, heading: "Basic plan", title: "Basic plan", h1s: ["Basic plan"], other: "Basic plan" }, values: ["$20"], labels: ["Price"] };
    const s = outcomeState(o, f, { tokens: ["$20"], goal: "Select the Pro plan and check the price is $20", actions: ["select the Pro plan"] }, { stayed: true });
    assert.equal(s.held, false, s.why);
  });
  it("a place with a scope, or no place, or a place nothing acts on: false", () => {
    assert.equal(inPagePlace({ place: "first question", scope: "FAQ list" }, { actions: ["expand the first question"] }), false);
    assert.equal(inPagePlace({}, { actions: ["expand the first question"] }), false);
    assert.equal(inPagePlace({ place: "Polo" }, { actions: [], goal: "Check the Polo page shows £20" }), false);
  });
  it("the card schema asks for a scope with an entry, and empty for an in-page item", () => {
    const d = GOAL_CARD_SCHEMA.properties.outcomes.items.properties.place.description;
    assert.match(d, /only with a scope, the row or entry/);
    assert.match(d, /empty for an item inside the page the goal acts on \(a question it expands, a box it ticks\) when no table or list is named/);
  });
});

describe("R4: the contrary of a place", () => {
  const facts = (heading: string): OutcomeFacts => ({ scope: "none", place: { found: false, heading, title: heading, h1s: [heading] }, states: ["expanded"] });
  it("an expanded first question under an h1 naming the demo: not a contrary", () => {
    const o: GoalOutcome = { kind: "state", target: "answer", value: "shown", place: "first question" };
    const s = outcomeState(o, facts("Example Disclosure for a Question Set"), { tokens: [], goal: "Expand the first question and check its answer is shown", actions: ["expand the first question"] }, { stayed: true });
    assert.notEqual(s.held, false, s.why);
  });
  it("TRAP the same, but the run is not measured to have stayed on the start document: the contrary stays", () => {
    const o: GoalOutcome = { kind: "state", target: "answer", value: "shown", place: "first question" };
    const s = outcomeState(o, facts("Example Disclosure for a Question Set"), { tokens: [], goal: "Expand the first question and check its answer is shown", actions: ["expand the first question"] });
    assert.equal(s.held, false, s.why);
  });
  it("TRAP open the Polo page and check its price, ending on the Madame Top page: never held", () => {
    const o: GoalOutcome = { kind: "value", target: "price", value: "£20", place: "Polo" };
    const f: OutcomeFacts = { scope: "none", place: { found: false, heading: "Madame Top", title: "Madame Top", h1s: ["Madame Top"], other: "Madame Top" }, values: ["£20"], labels: ["Price"] };
    const s = outcomeState(o, f, { tokens: ["£20"], goal: "Open the Polo page and check its price is £20", actions: ["open the Polo page"] });
    assert.equal(s.held, false, s.why);
  });
});

/** A one-question disclosure; `works` opens it, else the button stays collapsed. */
const FAQ = (works: boolean) => `<!doctype html><title>Disclosure demo</title><h1>Example Disclosure for Quillstone Questions</h1>
<dl><dt><button aria-expanded="false" aria-controls="a1" id="q1">Can I bring a guest to the Linden hall?</button></dt><dd id="a1" hidden>Yes, one guest per member.</dd></dl>
<script>document.getElementById('q1').onclick=function(){${works ? "const o=this.getAttribute('aria-expanded')==='true';this.setAttribute('aria-expanded',String(!o));document.getElementById('a1').hidden=o;" : ""}};</script>`;
let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(req.url === "/works" ? FAQ(true) : FAQ(false));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const GOAL = "Expand the first question and check its answer is shown";
const STEPS: PlannedStep[] = [{ title: "Expand the first question", intent: "Press the first question's button.", check: { kind: "element_state", role: "button", name: "Can I bring a guest to the Linden hall?", state: "expanded" } }];
async function go(path: string): Promise<TestResult> {
  let pressed = false;
  const brain: TesterBrain = {
    async plan() {
      return STEPS;
    },
    async decide(i: DecideInput): Promise<Action> {
      if (pressed) return { type: "done" };
      pressed = true;
      const ref = /\[((?:f\d+)?e\d+)\] button "Can I bring/.exec(i.snapshot)?.[1] ?? "";
      return { type: "click", ref };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-r4-"));
  dirs.push(dir);
  const card = { version: 1 as const, goal: GOAL, host: "127.0.0.1", actions: ["expand the first question"], effect: "look" as const, outcomes: [{ kind: "state" as const, target: "answer", value: "shown", place: "first question" }], tokens: [] };
  return (await runTest({ goal: GOAL, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 600, noMedia: true, on: () => {}, goalCard: card })).result;
}
const say = (r: TestResult) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, reason: s.reason })), null, 1);

describe("R4 end to end", () => {
  it("TRAP an expand goal whose button stays collapsed: FAIL or NOT SURE, never PASS", async () => {
    const r = await go("/stuck");
    assert.notEqual(r.verdict, "pass", say(r));
  });
  it("a working disclosure under an h1 naming the demo: the card gives no contrary", async () => {
    const r = await go("/works");
    assert.notEqual(r.verdict, "fail", say(r));
    for (const s of r.steps) assert.doesNotMatch(s.reason ?? "", /isn't the "first question" page/, say(r));
    assert.equal(r.verdict, "pass", say(r));
  });
});
