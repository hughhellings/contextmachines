// Plans and checks: plan repair mends a look-only step refused for "without
// clicking anything" and a run of unchecked steps; a plan asked again never drops the save the first one
// kept; a sentence never ends inside "$42.00"; a step that pressed the control its own check waits for
// went past its check (the next step's measured check decides); an address check guessed from the name
// of the link pressed is measured as the address having changed; a step whose press brought "Order
// confirmed" again on another card is measured; a check on the step's own typing in an editor is NOT
// SURE, not FAIL. TRAPs for each.
//   node --test cli/plans-checks.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { looksOnly } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { addressFromLinkName, joinUncheckedRun, linkLedThere, planProblem, repairPlan, replanDropsMore, runTest, unsoftenedLook, wentPastCheck } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });

describe("looksOnly: sentences and 'Check <thing>'", () => {
  it("a price in the intent doesn't end a sentence; 'Check order summary total' only looks", () => {
    assert.ok(looksOnly("Check order summary total", "Look at the Order summary region and confirm the Order total reads $42.00."));
    assert.ok(looksOnly("Check the total", "Read the total of $1,042.50 in the summary."));
  });
  it("TRAP checking out, ticking and doing are not looking", () => {
    assert.ok(!looksOnly("Check out", "Look at the cart."));
    assert.ok(!looksOnly("Check all boxes", "Look at the list."));
    assert.ok(!looksOnly("Check order total", "Look at the total, then press Pay $42.00."));
  });
});

const KEYPAD = "on the drawn keypad enter the code 3141592653 digit by digit, check the display shows it, then press OK";
const keypadPlan = (look: string) => [
  step("Enter the code digits", { kind: "none" }, "On the keypad drawn on the canvas, click the digit keys 3, 1, 4, 1, 5, 9, 2, 6, 5, 3 one at a time, in that order."),
  step("Check the keypad display", { kind: "judged", claim: "The drawn keypad's display shows exactly the code 3141592653." }, look),
  step("Press the OK key", { kind: "judged", claim: "The Result status shows the code was accepted." }, "Click the OK key drawn on the canvas keypad to submit the entered code."),
];

describe("repairPlan: a look-only step refused as doing less than the goal", () => {
  it("its 'without clicking anything' is taken out when another step presses", () => {
    const plan = keypadPlan("Look at the keypad's display on the canvas without clicking anything, and confirm it shows 3141592653.");
    assert.match(planProblem(plan, KEYPAD) ?? "", /^step 2 does less than the goal/);
    const fixed = repairPlan(plan, KEYPAD);
    assert.ok(fixed, "mended");
    assert.equal(fixed.steps[1]!.intent, "Look at the keypad's display on the canvas, and confirm it shows 3141592653.");
    assert.equal(planProblem(fixed.steps, KEYPAD), undefined);
  });
  it("TRAP a step that does something with 'without sending' is never mended", () => {
    const plan = [step("Type the message", { kind: "text_visible", text: "Draft" }, "Type hello in the message box without sending it.")];
    assert.equal(unsoftenedLook(plan, 0, "send the message hello"), undefined);
  });
  it("TRAP a look step holding back the only send in the plan is never mended", () => {
    const plan = [step("Type the message", { kind: "text_visible", text: "Draft saved" }, "Type hello in the message box."), step("Find the Send button", { kind: "element_visible", role: "button", name: "Send" }, "Look at the Send button without clicking it.")];
    assert.equal(unsoftenedLook(plan, 1, "type hello and send the message"), undefined);
    assert.equal(repairPlan(plan, "type hello and send the message"), undefined);
  });
});

const EXPENSES = 'reset all expenses, seed exactly 2 expenses, reload the page, then delete "Seeded expense 1" and confirm the deletion in the dialog';
describe("repairPlan: a run of unchecked steps before a checked one", () => {
  const plan = [
    step("Reset all expenses", { kind: "none" }, "Use the reset control and submit it so the list is empty."),
    step("Seed 2 expenses", { kind: "none" }, "Use the seed control to seed exactly 2 expenses."),
    step("Reload the page", { kind: "text_visible", text: "Total: $30.00" }, "Reload the browser page."),
    step("Delete Seeded expense 1", { kind: "text_visible", text: "Total: $20.00" }, 'Press "Delete Seeded expense 1" and confirm the deletion in the dialog.'),
  ];
  it("joined into one step with the first check after them", () => {
    assert.match(planProblem(plan, EXPENSES) ?? "", /^step 1 fills in or submits something/);
    const fixed = repairPlan(plan, EXPENSES);
    assert.ok(fixed, "mended");
    assert.equal(fixed.steps.length, 2);
    assert.deepEqual(fixed.steps[0]!.check, { kind: "text_visible", text: "Total: $30.00" });
    assert.match(fixed.steps[0]!.intent, /reset control.*Then: Use the seed control.*Then: Reload/);
  });
  it("TRAP no checked step after them: nothing to join onto", () => {
    assert.equal(joinUncheckedRun([plan[0]!, plan[1]!, step("Look", { kind: "none" })]), undefined);
  });
});

describe("replanDropsMore: an answer asked again over a guessed check", () => {
  const goal = 'create a workspace named "Atlas" on the Pro plan by walking through the wizard';
  const first = [step("Create Atlas on Pro", { kind: "judged", claim: "The page confirms Atlas was created on Pro" }, "Type Atlas, press Next, choose Pro, press Next and press Create workspace.")];
  const again = [step("Enter workspace name", { kind: "text_visible", text: "Pro" }, 'Type "Atlas" into the Workspace name box and press Next.')];
  it("one that drops the save the first plan kept is refused", () => assert.ok(replanDropsMore(first, again, goal)));
  it("TRAP one that still saves is taken", () => assert.ok(!replanDropsMore(first, first, goal)));
});

describe("addressFromLinkName and wentPastCheck (pure)", () => {
  const docs = { role: "link", name: "Documentation", text: "Docs", href: "/about" };
  it("a word of the pressed link's name, not its address", () => assert.equal(addressFromLinkName("doc", "open the Docs link, then go back", [docs]), docs));
  it("TRAP a goal about where it goes, a quoted address, or a word of its address", () => {
    assert.equal(addressFromLinkName("doc", "check the Docs link goes to the documentation", [docs]), undefined);
    assert.equal(addressFromLinkName("doc", 'open the Docs link and check the address is "/docs"', [docs]), undefined);
    assert.equal(addressFromLinkName("about", "open the Docs link", [docs]), undefined);
    assert.equal(addressFromLinkName("doc", "open the Docs link", [{ role: "button", name: "Docs" }]), undefined);
  });
  it("linkLedThere: the address its kept href names", () => {
    assert.ok(linkLedThere({ href: "/about" }, "http://x.test/about"));
    assert.ok(!linkLedThere({ href: "/about" }, "http://x.test/blog"));
    assert.ok(linkLedThere({}, "http://x.test/blog"));
  });
  it("wentPastCheck: the step pressed the control its check waits for", () => {
    assert.equal(wentPastCheck({ kind: "element_visible", role: "button", name: "Confirm" }, { kind: "text_visible", text: "Shipped" }, [{ name: "Confirm ship" }]), "Confirm ship");
    assert.equal(wentPastCheck({ kind: "element_visible", role: "button", name: "Confirm" }, { kind: "text_visible", text: "Shipped" }, [{ name: "Ship it" }]), undefined, "TRAP another control");
    assert.equal(wentPastCheck({ kind: "element_visible", role: "button", name: "Confirm" }, { kind: "judged", claim: "Shipped" }, [{ name: "Confirm" }]), undefined, "TRAP next step judged");
    assert.equal(wentPastCheck({ kind: "text_visible", text: "Confirm" }, { kind: "text_visible", text: "Shipped" }, [{ name: "Confirm" }]), undefined, "TRAP not a control check");
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages
const PAGES: Record<string, string> = {
  // Each card's Buy now becomes "Order confirmed"; buying another moves it there (one order at a time).
  "/store": `<!doctype html><title>Store</title><h1>Store</h1><ul><li id="a"><p>Headphones</p><button onclick="buy('a')">Buy now</button></li><li id="b"><p>Speaker</p><button onclick="buy('b')">Buy now</button></li></ul>
<script>function buy(id){for(const li of document.querySelectorAll('li')){const done=li.querySelector('.ok');if(done){done.outerHTML='<button onclick="buy(\\''+li.id+'\\')">Buy now</button>';}}const li=document.getElementById(id);li.querySelector('button').outerHTML='<p class="ok">Order confirmed</p>';}</script>`,
  // TRAP: the second Buy now does nothing.
  "/store-dead": `<!doctype html><title>Store</title><h1>Store</h1><ul><li><p>Headphones</p><span><button onclick="this.parentNode.innerHTML='<p>Order confirmed</p>'">Buy now</button></span></li><li><p>Speaker</p><button>Buy now</button></li></ul>`,
  // Ship it shows a "Confirm ship" control that isn't a button; pressing it ships.
  "/ship": `<!doctype html><title>Ship</title><h1>Ship</h1><div id="w"><button onclick="document.getElementById('w').innerHTML='<span role=&quot;menuitem&quot; tabindex=&quot;0&quot; aria-label=&quot;Confirm ship&quot; onclick=&quot;document.getElementById(\\'w\\').innerHTML=\\'<p>Shipped successfully</p>\\'&quot;>Confirm ship</span>'">Ship it</button></div>`,
  // TRAP: the Confirm ship control does nothing.
  "/ship-dead": `<!doctype html><title>Ship</title><h1>Ship</h1><div id="w"><button onclick="document.getElementById('w').innerHTML='<span role=&quot;menuitem&quot; tabindex=&quot;0&quot; aria-label=&quot;Confirm ship&quot;>Confirm ship</span>'">Ship it</button></div>`,
  "/controls": `<!doctype html><title>Controls</title><h1>Controls</h1><a href="/about" aria-label="Documentation">Docs</a> <a href="/missing" aria-label="Pricing">Pricing</a>`,
  "/about": `<!doctype html><title>About</title><h1>About</h1><p>About this site.</p>`,
  "/editor": `<!doctype html><title>Editor</title><h1>Editor</h1><p>Type into the editor.</p><textarea aria-label="Editor"></textarea>`,
  "/post": `<!doctype html><title>Notes</title><h1>Notes</h1><textarea aria-label="Note"></textarea><button>Save</button>`,
};
let browser: Browser;
let site: Server;
let base = "";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-plans-"));
  dirs.push(d);
  return d;
};
before(async () => {
  browser = await launch();
  site = createServer((q, r) => {
    const page = PAGES[(q.url ?? "/").split("?")[0]!];
    r.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    r.end(page ?? "<!doctype html><title>Page not found</title><h1>404 Page not found</h1>");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://localhost:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => site?.close(ok));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
/** The nth ref with this role and name in a snapshot. */
function refIn(snapshot: string, role: string, name: string, nth = 0): string {
  const re = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "g");
  const all = [...snapshot.matchAll(re)].map((m) => m[1]!);
  return all[nth] ?? "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left[input.n]?.shift() ?? { type: "done" };
      return typeof m === "function" ? m(input) : m;
    },
  };
}
const click = (role: string, name: string, nth = 0): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name, nth) });
const runOn = (path: string, goal: string, brain: TesterBrain) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 800, goal, brain, noMedia: true, localShop: true });
const why = (r: { steps: { verdict: string; reason?: string; weak?: string }[] }) => JSON.stringify(r.steps.map((s) => [s.verdict, s.reason, s.weak]));

describe("a press that brought the step before's confirmation again elsewhere (text check)", () => {
  const BUY = step("Accept and buy", { kind: "none" }, "Press Buy now under Headphones.");
  const COMPLETE = step("Complete the order", { kind: "text_visible", text: "confirmed" }, "Fill in every field the checkout shows with made-up test values and submit the order until the page says it is confirmed.");
  it("measured: the other card now says Order confirmed", async () => {
    const { result } = await runOn("/store", "buy any one product until the order is confirmed", scripted([BUY, COMPLETE], { 1: [click("button", "Buy now")], 2: [click("button", "Buy now")] }));
    assert.equal(result.steps[1]!.verdict, "passed", why(result));
  });
  it("TRAP a press that changed nothing: never a pass", async () => {
    const { result } = await runOn("/store-dead", "buy any one product until the order is confirmed", scripted([BUY, COMPLETE], { 1: [click("button", "Buy now")], 2: [click("button", "Buy now")] }));
    assert.notEqual(result.steps[1]!.verdict, "passed", why(result));
    assert.notEqual(result.verdict, "pass", why(result));
  });
});

describe("a step that went past its check", () => {
  const SHIP = step("Press Ship it", { kind: "element_visible", role: "button", name: "Confirm" }, "Click Ship it to start the flow.");
  const CONFIRM = step("Confirm the shipment", { kind: "text_visible", text: "Shipped" }, "Click the confirm control that appeared.");
  const stuck: Action = { type: "stuck", why: "The flow already went past Confirm" } as Action;
  it("the Confirm control appearing holds the first check; the next step's press ships it", async () => {
    const { result } = await runOn("/ship", "ship the order and confirm it", scripted([SHIP, CONFIRM], { 1: [click("button", "Ship it")], 2: [click("menuitem", "Confirm ship")] }));
    assert.deepEqual(result.steps.map((s) => s.verdict), ["passed", "passed"], why(result));
  });
  it("TRAP the confirm control did nothing: the FAIL stands", async () => {
    const { result } = await runOn("/ship-dead", "ship the order and confirm it", scripted([SHIP, CONFIRM], { 1: [click("button", "Ship it")], 2: [click("menuitem", "Confirm ship"), stuck] }));
    assert.equal(result.steps[1]!.verdict, "failed", why(result));
    assert.notEqual(result.verdict, "pass", why(result));
  });
});

describe("an address check guessed from the link's name", () => {
  const OPEN = step("Open the Docs link", { kind: "url_contains", text: "doc" }, 'Click the "Docs" link.');
  it("measured as the address having changed to where the link goes (weak)", async () => {
    const { result } = await runOn("/controls", "open the Docs link", scripted([OPEN], { 1: [click("link", "Documentation")] }));
    assert.equal(result.steps[0]!.verdict, "passed", why(result));
    assert.match(result.steps[0]!.weak ?? "", /a guess from the name of the link/);
  });
  it("TRAP a goal about where it goes keeps its FAIL", async () => {
    const { result } = await runOn("/controls", "check the Docs link goes to the docs page", scripted([OPEN], { 1: [click("link", "Documentation")] }));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP a link that leads to a not-found page: never a pass", async () => {
    const price = step("Open the Pricing link", { kind: "url_contains", text: "pric" }, 'Click the "Pricing" link.');
    const { result } = await runOn("/controls", "open the Pricing link", scripted([price], { 1: [click("link", "Pricing")] }));
    assert.notEqual(result.verdict, "pass", why(result));
  });
});

describe("a check on the step's own typing", () => {
  it("in an editor it typed into: NOT SURE, never FAIL", async () => {
    const typeIt = step("Type the text", { kind: "text_visible", text: "release approved" }, 'Type "release approved" into the editor.');
    const fill: Move = (i) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", "Editor"), value: "release approved" });
    const { result } = await runOn("/editor", 'type "release approved" into the editor', scripted([typeIt], { 1: [fill] }));
    assert.equal(result.steps[0]!.verdict, "not_sure", why(result));
  });
  it("TRAP a step that saves, whose words stayed in the box: its FAIL stands", async () => {
    const post = step("Save the note", { kind: "text_visible", text: "hello there" }, 'Type "hello there" in the Note box and press Save.');
    const fill: Move = (i) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", "Note"), value: "hello there" });
    const { result } = await runOn("/post", 'save the note "hello there"', scripted([post], { 1: [fill, click("button", "Save")] }));
    assert.equal(result.steps[0]!.verdict, "failed", why(result));
  });
});
