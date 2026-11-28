// When a step counts as finished: a confirmation the step before brought ("Order
// confirmed" after its "Buy now") finishes the next step that asks for it, instead of ending NOT SURE as
// "already held"; a value only picked (a file chosen) that the page took at once, with no control left
// to send it, is not "no save pressed"; a step that only looks is never "an intent the browser would
// refuse" for the words of what it looks at ("the Checkout Review heading"), so a value the site never
// filled in is the measured FAIL it is. TRAPs: a confirmation already there when the test began, an
// Upload button still to press, a heading that only names a kind of thing.
//   node --test cli/finished-earlier.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { confirmsDone, looksOnly, namesDone, newConfirmations, pickedOnly } from "../packages/scanner/src/tester/intent.ts";
import { judgedOutcome } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, Check, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("confirmsDone: a line that says something was just done", () => {
  it("done lines", () => {
    for (const l of ["Order confirmed", "Voucher verified", "Your message has been sent.", "Payment successful", "Thank you for your order!", "Booking was confirmed", "Message sent!"]) assert.ok(confirmsDone(l), l);
  });
  it("TRAP headings and not-yet lines", () => {
    for (const l of ["Confirmed bookings", "Sent items", "Saved addresses", "Draft saved", "Saved", "Order not confirmed", "Payment pending: not received", "Your order will be placed once you pay", "Confirm your order", "Complete your order", "confirmed"]) assert.ok(!confirmsDone(l), l);
  });
  it("namesDone: a check on a confirmation line must name the done part (review)", () => {
    for (const t of ["confirmed", "Order confirmed", "has been sent", "Payment successful", "Thank you"]) assert.ok(namesDone(t), t);
    for (const t of ["Headphones", "Order", "Voucher"]) assert.ok(!namesDone(t), `TRAP ${t}`);
  });
  it("newConfirmations: only lines the test began without", () => {
    assert.deepEqual(newConfirmations("Shop\nOrder confirmed\nReviews", "Shop\nReviews"), ["Order confirmed"]);
    assert.deepEqual(newConfirmations("Shop\nOrder confirmed", "Shop\nOrder confirmed"), []);
  });
});

describe("looksOnly and pickedOnly", () => {
  it("a step that only looks, whatever it looks at", () => {
    assert.ok(looksOnly("Read the order greeting", "Look at the greeting paragraph under the Checkout Review heading that thanks the customer."));
    assert.ok(looksOnly("Verify the delivery date", "Check that the Delivery line gives a real date."));
  });
  it("TRAP a step that does something is not one", () => {
    assert.ok(!looksOnly("Review and buy", "Look at the cart, then press Buy now."));
    assert.ok(!looksOnly("Place the order", "Place the order."));
    assert.ok(!looksOnly("Read the total", "Read the total and check out."));
  });
  it("only picked, nothing typed", () => {
    const up = { type: "upload", target: { role: "button", name: "Choose File", nth: 0 }, value: "voucher.txt" } as CachedAction;
    const radio = { type: "click", target: { role: "radio", name: "Express", nth: 0 } } as CachedAction;
    const fill = { type: "fill", target: { role: "textbox", name: "Name", nth: 0 }, value: "Test" } as CachedAction;
    assert.ok(pickedOnly([up]));
    assert.ok(pickedOnly([radio]));
    assert.ok(!pickedOnly([fill, radio]), "typed too");
    assert.ok(!pickedOnly([]), "nothing given");
  });
});

describe("judgedOutcome: a quote on a confirmation an earlier step brought", () => {
  const answer: JudgeAnswer = { verdict: "holds", reasoning: "It says Order confirmed", evidence: ["paragraph: Order confirmed"] };
  const outline = 'heading "Shop"\nparagraph: Order confirmed';
  it("held: said as earlier", () => {
    const out = judgedOutcome(answer, outline, false, { before: outline, finished: ["Order confirmed"] });
    assert.equal(out.verdict, "holds");
    assert.equal(out.earlier, "Order confirmed");
  });
  it("a quote on a confirmation this step brought: said as read by machine (confirms)", () => {
    const fresh = judgedOutcome({ verdict: "holds", reasoning: "ok", evidence: ["Voucher verified"] }, "paragraph: Voucher verified", false, { fresh: ["Voucher verified"] });
    assert.equal(fresh.confirms, "Voucher verified");
    assert.equal(judgedOutcome({ verdict: "holds", reasoning: "ok", evidence: ["Voucher verified"] }, "paragraph: Voucher verified", false).confirms, undefined, "TRAP none read by machine");
  });
  it("TRAP with no such line (it was there when the test began): not sure, as before", () => {
    assert.equal(judgedOutcome(answer, outline, false, { before: outline }).verdict, "not_sure");
    assert.equal(judgedOutcome(answer, outline, false, { before: outline, finished: [] }).verdict, "not_sure");
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages

const PAGES: Record<string, string> = {
  // Buying is one press: the confirmation replaces the button.
  "/shop": `<!doctype html><title>Shop</title><h1>Shop</h1><ul><li>Headphones <span id="h"><button onclick="this.parentNode.textContent='Order confirmed'">Buy now</button></span></li></ul>`,
  // TRAP: the confirmation is on the page from the start (an earlier order).
  "/shop-old": `<!doctype html><title>Shop</title><h1>Shop</h1><p>Order confirmed</p><ul><li>Headphones <span><button onclick="this.textContent='Bought'">Buy now</button></span></li></ul>`,
  // A file is checked as soon as it is chosen: no button left (a framework's dev-tools button is not one).
  "/file": `<!doctype html><title>File</title><h1>Voucher</h1><div id="w"><label>Voucher file <input type="file" id="f"></label><p>No file selected</p></div><button aria-label="Open Next.js Dev Tools">N</button>
<script>document.getElementById('f').onchange = () => { document.getElementById('w').innerHTML = '<p>Voucher verified</p>'; };</script>`,
  // TRAP: choosing the file only shows it; an Upload button is still to press.
  "/file-button": `<!doctype html><title>File</title><h1>Voucher</h1><form onsubmit="event.preventDefault(); document.getElementById('s').textContent='Voucher verified'"><label>Voucher file <input type="file" id="f"></label><p id="s">No file selected</p><button>Upload</button></form>
<script>document.getElementById('f').onchange = () => { document.getElementById('s').textContent = 'Voucher selected'; };</script>`,
  // TRAP (review): a second order whose own button does nothing; the first's confirmation is already there.
  "/shop-two": `<!doctype html><title>Shop</title><h1>Shop</h1><ul><li>Headphones <span><button onclick="this.parentNode.textContent='Order confirmed'">Buy now</button></span></li><li>Speaker <button>Buy speaker</button></li></ul>`,
  // TRAP (review): the buy confirms, but a field is still there to fill (a delivery note).
  "/shop-field": `<!doctype html><title>Shop</title><h1>Shop</h1><ul><li>Headphones <span><button onclick="this.parentNode.textContent='Order confirmed'">Buy now</button></span></li></ul><label>Delivery note <input name="note"></label>`,
  "/review": `<!doctype html><title>Checkout Review</title><h1>Checkout Review</h1><p>Thanks, {{firstName}}! Review your order below.</p><p>Delivery: Arrives by undefined</p>`,
};

let browser: Browser;
let site: Server;
let base = "";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-finished-"));
  dirs.push(d);
  return d;
};
before(async () => {
  browser = await launch();
  site = createServer((q, r) => {
    const page = PAGES[(q.url ?? "/").split("?")[0]!];
    r.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    r.end(page ?? "no");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://localhost:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => site?.close(ok));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(plan: PlannedStep[], moves: Record<number, Move[]>, judge?: JudgeAnswer): TesterBrain {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left[input.n]?.shift() ?? { type: "done" };
      return typeof m === "function" ? m(input) : m;
    },
    ...(judge ? { judge: async () => judge } : {}),
  };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name) });
const upload: Move = (i) => ({ type: "upload", ref: refIn(i.snapshot, "button", "Voucher file"), value: "txt" });
const runOn = (path: string, goal: string, brain: TesterBrain) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 800, goal, brain, noMedia: true, localShop: true });
const why = (r: { steps: { verdict: string; reason?: string; weak?: string }[] }) => JSON.stringify(r.steps.map((s) => [s.verdict, s.reason, s.weak]));

const BUY = step("Start buying the headphones", { kind: "none" }, "Press Buy now under Headphones.");
const COMPLETE = (check: Check) => step("Complete the order", check, "Fill in every field the checkout shows with made-up test values and submit the order until it is confirmed.");
const HOLDS: JudgeAnswer = { verdict: "holds", reasoning: "The page says the order is confirmed", evidence: ["Order confirmed"] };

describe("a step the one before already finished", () => {
  it("measured check: the confirmation the Buy press brought finishes 'Complete the order' (passed, weak)", async () => {
    const { result } = await runOn("/shop", "buy any one product until the order is confirmed", scripted([BUY, COMPLETE({ kind: "text_visible", text: "Order confirmed" })], { 1: [click("button", "Buy now")] }, HOLDS));
    assert.deepEqual(result.steps.map((s) => s.verdict), ["passed", "passed"], why(result));
    assert.match(result.steps[1]!.weak ?? "", /the step before already finished it/);
    assert.equal(result.verdict, "pass", why(result));
  });
  it("judged check: the same, judged on that line", async () => {
    const { result } = await runOn("/shop", "buy any one product until the order is confirmed", scripted([BUY, COMPLETE({ kind: "judged", claim: "The page confirms the order was placed" })], { 1: [click("button", "Buy now")] }, HOLDS));
    assert.deepEqual(result.steps.map((s) => s.verdict), ["passed", "passed"], why(result));
    assert.match(result.steps[1]!.weak ?? "", /the step before already finished it/);
    assert.equal(result.verdict, "pass", why(result));
  });
  it("TRAP judged, the confirmation was there when the test began: never a pass", async () => {
    const { result } = await runOn("/shop-old", "buy any one product until the order is confirmed", scripted([BUY, COMPLETE({ kind: "judged", claim: "The page confirms the order was placed" })], { 1: [click("button", "Buy now")] }, HOLDS));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP the confirmation was there when the test began: never a pass", async () => {
    const { result } = await runOn("/shop-old", "buy any one product until the order is confirmed", scripted([BUY, COMPLETE({ kind: "text_visible", text: "Order confirmed" })], { 1: [click("button", "Buy now")] }, HOLDS));
    assert.notEqual(result.verdict, "pass", why(result));
  });
});

describe("review: the step before's confirmation never covers a step's own work", () => {
  it("TRAP a step that pressed its own Buy (which did nothing), checked on the first order's confirmation: never a pass", async () => {
    const second = step("Buy the speaker too", { kind: "text_visible", text: "Order confirmed" }, "Press Buy speaker and submit the order until it is confirmed.");
    const { result } = await runOn("/shop-two", "buy two products until each order is confirmed", scripted([BUY, second], { 1: [click("button", "Buy now")], 2: [click("button", "Buy speaker")] }, HOLDS));
    assert.notEqual(result.steps[1]!.verdict, "passed", why(result));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP judged, the same: the judge's quote on the first order's line is not this step's", async () => {
    const second = step("Buy the speaker too", { kind: "judged", claim: "The page confirms the speaker order was placed" }, "Press Buy speaker and submit the order until it is confirmed.");
    const { result } = await runOn("/shop-two", "buy two products until each order is confirmed", scripted([BUY, second], { 1: [click("button", "Buy now")], 2: [click("button", "Buy speaker")] }, HOLDS));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP the press was two steps back: not 'the step before finished it'", async () => {
    const look = step("Look at the shop", { kind: "text_visible", text: "Headphones" }, "Look at the product list.");
    const { result } = await runOn("/shop", "buy any one product until the order is confirmed", scripted([BUY, look, COMPLETE({ kind: "text_visible", text: "Order confirmed" })], { 1: [click("button", "Buy now")] }, HOLDS));
    assert.doesNotMatch(why(result), /the step before already finished it/);
  });
});

describe("review: one press that buys, in a step that says to fill in the checkout", () => {
  const ALL = step("Buy the headphones", { kind: "text_visible", text: "Order confirmed" }, "Press Buy now under Headphones, fill in every field the checkout shows with made-up test values, and submit the order until it is confirmed.");
  it("the press brought the confirmation and no field is left: passed, not 'nothing was typed'", async () => {
    const { result } = await runOn("/shop", "buy any one product until the order is confirmed", scripted([ALL], { 1: [click("button", "Buy now")] }));
    assert.equal(result.steps[0]!.verdict, "passed", why(result));
    assert.doesNotMatch(why(result), /nothing was typed/);
  });
  it("TRAP a field is still there to fill: the shortfall stays", async () => {
    const { result } = await runOn("/shop-field", "buy any one product until the order is confirmed", scripted([ALL], { 1: [click("button", "Buy now"), { type: "done" }, { type: "done" }] }));
    assert.notEqual(result.steps[0]!.verdict, "passed", why(result));
  });
  it("TRAP the confirmation was there when the test began: the shortfall stays", async () => {
    const { result } = await runOn("/shop-old", "buy any one product until the order is confirmed", scripted([step("Buy the headphones", { kind: "text_visible", text: "Bought" }, ALL.intent)], { 1: [click("button", "Buy now"), { type: "done" }, { type: "done" }] }));
    assert.notEqual(result.steps[0]!.verdict, "passed", why(result));
  });
});

describe("a value picked that the page took at once", () => {
  const UPLOAD = (check: Check) => step("Upload the voucher", check, "Choose the voucher file, then submit it if there is a button for that, so the page checks it.");
  it("a file checked as it is chosen, no button left: passed, not 'no save pressed'", async () => {
    const { result } = await runOn("/file", "upload a voucher file and see it verified", scripted([UPLOAD({ kind: "text_visible", text: "Voucher verified" })], { 1: [upload] }));
    assert.equal(result.steps[0]!.verdict, "passed", why(result));
    assert.doesNotMatch(why(result), /no save or submit button was pressed/);
  });
  it("judged, in a goal that uploads (a write): the judge's quote is the confirmation line read by machine, so PASS", async () => {
    const { result } = await runOn("/file", "upload a voucher file and see it verified", scripted([UPLOAD({ kind: "judged", claim: "The page says the voucher was verified" })], { 1: [upload] }, { verdict: "holds", reasoning: "It says verified", evidence: ["Voucher verified"] }));
    assert.equal(result.verdict, "pass", why(result));
  });
  it("TRAP judged on words that are no confirmation: an AI judge alone still can't pass a write", async () => {
    const { result } = await runOn("/file", "upload a voucher file and see it verified", scripted([UPLOAD({ kind: "judged", claim: "The page shows the Voucher heading" })], { 1: [upload] }, { verdict: "holds", reasoning: "It has the heading", evidence: ["heading \"Voucher\""] }));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP an Upload button still to press: the shortfall stays (never a pass)", async () => {
    const { result } = await runOn("/file-button", "upload a voucher file", scripted([UPLOAD({ kind: "text_visible", text: "Voucher selected" })], { 1: [upload, { type: "done" }, { type: "done" }] }));
    assert.notEqual(result.steps[0]!.verdict, "passed", why(result));
  });
});

describe("a step that only looks, on a page named Checkout", () => {
  it("a value the site never filled in is the measured FAIL, not 'nothing was done'", async () => {
    const plan = [step("Read the order greeting", { kind: "text_visible", text: "Review your order below" }, "Look at the greeting paragraph under the Checkout Review heading that thanks the customer."), step("Verify name and date", { kind: "judged", claim: "The greeting uses a real first name and the delivery line names a date" })];
    const { result } = await runOn("/review", "check the greeting addresses the customer by a real first name and the delivery estimate names a date", scripted(plan, {}, { verdict: "fails", reasoning: "placeholder", evidence: ["{{firstName}}"] }));
    assert.equal(result.verdict, "fail", why(result));
    assert.match(why(result), /never filled in/);
  });
});
