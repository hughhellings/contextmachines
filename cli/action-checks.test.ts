// Actions and defect checks, each shown on our own small local
// pages: a field cleared with fill "" when the step says so, a Verify press that submits a code, controls
// whose aria-label lies about the words drawn on them, a "{{token}}" that fails only goals about the
// page's words, a pay button's stale amount against "the order total", a made-up text file with the
// name the goal gives, a dead button measured as the FAIL it is, and the words a drag brought said.
//   node --test cli/action-checks.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { asksShownValue, brokenValueLine } from "../packages/scanner/src/tester/defects.ts";
import { intentShortfall, sendName } from "../packages/scanner/src/tester/intent.ts";
import { changeOf, compact, markShown, observe, type Snapshot } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { actionProblem, clearsField, runTest } from "../packages/scanner/src/tester/run.ts";
import { kindsAsked, payContradictions } from "../packages/scanner/src/tester/sanity.ts";
import { deadPress, type PressMark } from "../packages/scanner/src/tester/silent.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { madeUpNamedFile, uploadFile } from "../packages/scanner/src/tester/widgets.ts";

const dirs: string[] = [];
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), p));
  dirs.push(d);
  return d;
};

describe("clearing a field: fill with \"\" only when the step says to clear it", () => {
  const refs = new Map([["e3", { role: "textbox", name: "Full name", nth: 0, of: 1, ref: "e3" }]]) as never;
  it("reads a step that says to empty a field", () => {
    assert.equal(clearsField("Clear the Full name and press Save profile"), true);
    assert.equal(clearsField("Leave the email blank, then submit"), true);
    assert.equal(clearsField("Type Maria into Full name and save"), false);
  });
  it("fill \"\" is used then, and refused otherwise (TRAP: an empty fill is never a made-up value)", () => {
    assert.equal(actionProblem({ type: "fill", ref: "e3", value: "" }, { refs }, true), undefined);
    assert.match(actionProblem({ type: "fill", ref: "e3", value: "" }, { refs }) ?? "", /fill needs a value/);
    assert.match(actionProblem({ type: "select", ref: "e3", value: "" }, { refs }, true) ?? "", /select needs a value/);
  });
});

describe("a code typed, then Verify pressed: that is the submit", () => {
  const typed = { type: "fill", target: { role: "textbox", name: "Verification code", nth: 0, of: 1 }, value: "4407" } as CachedAction;
  const press = (name: string) => ({ type: "click", target: { role: "button", name, nth: 0, of: 1 } }) as CachedAction;
  it("Verify, Redeem and Activate read as sends", () => {
    for (const n of ["Verify", "Verify code", "Redeem", "Activate account"]) assert.equal(sendName(n), true, n);
  });
  it("no shortfall after Verify; still one after a press that isn't a send (TRAP)", () => {
    assert.equal(intentShortfall({ fill: true, submit: true }, [typed, press("Verify")]), undefined);
    assert.ok(intentShortfall({ fill: true, submit: true }, [typed, press("Show hint")]));
  });
});

describe("a value the site never filled in fails only a step about the page's words", () => {
  const outline = `  main\n    heading "Gift card" [level=1]\n    paragraph: Recipient {{recipient_email_label}}\n    [e2] textbox "Recipient email": test.example.com`;
  it("a step that checks the page refuses a purchase isn't failed by it", () => {
    const words = "Submit gift card with bad email Type test.example.com in the Recipient email box, then press Buy. The page refuses the purchase, showing an error or invalid-email message for the recipient email check";
    assert.equal(asksShownValue(words), false);
    assert.equal(brokenValueLine(outline, words), undefined);
  });
  it("TRAP: a step that checks the recipient's label shows a real value still fails on it", () => {
    assert.equal(brokenValueLine(outline, "Check the recipient line shows a real label"), "Recipient {{recipient_email_label}}");
    assert.equal(brokenValueLine(outline, "Confirm the recipient line shows the email label"), "Recipient {{recipient_email_label}}");
  });
});

describe("a pay button whose amount isn't the order total", () => {
  const lines = (pay: string, extra: string[] = []) => ({ lines: ["Checkout", "Notebook", "$12.00", "3", "$36.00", "Order summary", ...extra, "Order total:", "$42.00", pay] });
  it("is a contradiction: \"Pay $18.00\" under an order total of $42.00", () => {
    const c = payContradictions(lines("Pay $18.00"));
    assert.equal(c.length, 1);
    assert.equal(c[0]!.kind, "pay_total");
    assert.match(c[0]!.found, /Pay \$18\.00/);
  });
  it("none when they agree, or when extras (shipping, tax) may be added to the button", () => {
    assert.equal(payContradictions(lines("Pay $42.00")).length, 0);
    assert.equal(payContradictions(lines("Pay $45.50", ["Shipping $3.50"])).length, 0);
  });
  it("asked by \"the order total\", not by a total named by its place (\"the order summary total\")", () => {
    assert.equal(kindsAsked("set the Notebook quantity to 3, then check the order total is $42.00").has("pay_total"), true);
    assert.equal(kindsAsked("set the Notebook quantity to 3, then check the order summary total is $42.00").has("pay_total"), false);
    assert.equal(kindsAsked("check the cart total equals the sum of the line totals").has("pay_total"), false);
    assert.equal(kindsAsked("report every defect").has("pay_total"), true);
  });
});

describe("a made-up text file with the name the goal gives", () => {
  it("is made in the run's folder, with the samples' words, when the goal names it", () => {
    const d = tmp("cm-action-made-");
    const p = madeUpNamedFile("not-the-voucher.txt", "upload not-the-voucher.txt instead and check the page refuses it", d);
    assert.ok(p && p.startsWith(d) && existsSync(p));
    assert.match(readFileSync(p, "utf8"), /Context Machines test file/);
    const pick = uploadFile("not-the-voucher.txt", { fromPerson: "upload not-the-voucher.txt", madeIn: d });
    assert.ok("path" in pick && pick.madeUp);
  });
  it("TRAP: never a name the goal doesn't say, a path, a kind that isn't plain text, or with no run folder", () => {
    const d = tmp("cm-action-made-");
    assert.equal(madeUpNamedFile("invoice.txt", "upload the voucher", d), undefined);
    assert.equal(madeUpNamedFile("resume.pdf", "upload resume.pdf", d), undefined);
    assert.equal(madeUpNamedFile("tool.exe", "upload tool.exe", d), undefined);
    assert.equal(madeUpNamedFile("a.txt", "upload /home/me/a.txt", d), undefined);
    assert.equal(madeUpNamedFile("../x.txt", "upload ../x.txt", d), undefined);
    assert.equal(madeUpNamedFile("a.txt", "upload a.txt", undefined), undefined);
    assert.ok("refused" in uploadFile("a.txt", { fromPerson: "upload a.txt" }), "no run folder: refused as before");
  });
});

describe("deadPress, measured", () => {
  const mark = (o: Partial<PressMark> = {}): PressMark => ({ name: "Add to cart", from: 1, to: 2, before: "Dune\nAdd to cart", after: "Dune\nAdd to cart", urlBefore: "http://x/", urlAfter: "http://x/", sendLike: true, requests: 0, ...o });
  it("a press and a retry that changed nothing and sent nothing", () => {
    assert.equal(deadPress([mark(), mark({ from: 3, to: 4 })])?.times, 2);
  });
  it("TRAP: once is not enough; a press that sent a request or changed the page isn't dead", () => {
    assert.equal(deadPress([mark()]), undefined);
    assert.equal(deadPress([mark(), mark({ requests: 1 })]), undefined);
    assert.equal(deadPress([mark(), mark({ after: "Dune\nAdded to your cart" })]), undefined);
    assert.equal(deadPress([mark({ sendLike: false }), mark({ sendLike: false })]), undefined);
  });
});

describe("what a drag or press changed: the new words are said", () => {
  const look = (yaml: string): Snapshot => ({ url: "http://x/", title: "", ...compact(yaml, (x) => x) });
  it("a status line that changed is quoted", () => {
    const a = look('- main [ref=e1]:\n  - generic [ref=e2]: Design review\n  - text: Design review is in progress');
    const b = look('- main [ref=e1]:\n  - generic [ref=e2]: Design review\n  - text: Design review is done');
    assert.match(changeOf(a, b), /new words "Design review is done"/);
  });
});

describe("markShown, on the snapshot's text", () => {
  it("marks a control whose drawn words differ from its name, by name and box", () => {
    const yaml = '- button "Cancel order" [ref=e2] [box=10,10,80,20]\n- button "Pay now" [ref=e3] [box=10,40,80,20]';
    const out = markShown(yaml, [{ name: "Cancel order", shows: "Pay now", box: [10, 10, 80, 20] }]);
    assert.match(out, /button "Cancel order" \[shows "Pay now"\] \[ref=e2\]/);
    assert.doesNotMatch(out, /"Pay now" \[shows/);
  });
});

// ---------------------------------------------------------------------------------------------
// In a real browser, on our own pages.

const LYING = `<!doctype html><title>Pay</title><style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}</style>
<button aria-label="Cancel order"><span class="sr">Do not press this</span>Pay now</button>
<button aria-label="Pay now">Cancel order</button>
<button aria-label="Add Blue shirt to cart">Add to cart</button>
<button aria-label="Close">×</button>
<div><span>Amount</span><input aria-label="Reference"></div>`;
const PROFILE = `<!doctype html><title>Profile</title><label>Full name <input id="n" value="Maria"></label><button id="s">Save profile</button><p id="m"></p>
<script>document.getElementById('s').onclick = () => { document.getElementById('m').textContent = document.getElementById('n').value.trim() ? 'Saved' : 'Name is required'; };</script>`;
const DEAD = `<!doctype html><title>Shop</title><h1>Dune</h1><form onsubmit="event.preventDefault()"><button type="submit">Add to cart</button></form>`;
const SENDS = `<!doctype html><title>Shop</title><h1>Dune</h1><button id="b">Add to cart</button><script>document.getElementById('b').onclick = () => fetch('/ping', { method: 'POST' });</script>`;

let browser: Browser;
let server: Server;
let origin = "";
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const page = req.url === "/lying" ? LYING : req.url === "/profile" ? PROFILE : req.url === "/dead" ? DEAD : req.url === "/sends" ? SENDS : "";
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};
const run = async (path: string, goal: string, plan: PlannedStep[], moves: ((i: DecideInput) => Action)[]) => {
  const brain: TesterBrain = { async plan() { return plan; }, async decide(i) { return (moves.shift() ?? (() => ({ type: "stuck", why: "nothing more to try" }) as Action))(i); } };
  return (await runTest({ goal, url: `${origin}${path}`, dir: tmp("cm-action-run-"), browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
};

describe("the look shows the words drawn on a control when its name says otherwise", () => {
  it("[shows \"…\"] on the lying buttons and field, never on an icon button or a fuller name", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/lying`);
      const snap = await observe(page);
      assert.match(snap.text, /button "Cancel order" \[shows "Pay now"\]/, snap.text);
      assert.match(snap.text, /button "Pay now" \[shows "Cancel order"\]/);
      assert.match(snap.text, /textbox "Reference" \[shows "Amount"\]/);
      assert.doesNotMatch(snap.text, /"Add Blue shirt to cart" \[shows/);
      assert.doesNotMatch(snap.text, /"Close" \[shows/);
      assert.doesNotMatch(snap.text, /Do not press this"\]/);
    } finally {
      await page.close();
    }
  });
});

describe("in a run", () => {
  it("clearing the Full name with fill \"\" and saving shows the page's own required message: passed", async () => {
    const r = await run("/profile", "clear the Full name and save the profile, then check it says a name is required", [{ title: "Clear name and save", intent: "Clear the Full name box, then press Save profile.", check: { kind: "text_visible", text: "Name is required" } }], [
      (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Full name"), value: "" }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save profile") }),
      () => ({ type: "done" }) as Action,
    ]);
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
  it("a dead Add to cart, pressed and retried, is a measured FAIL", async () => {
    const r = await run("/dead", "add Dune to the cart", [{ title: "Add Dune", intent: "Press Add to cart.", check: { kind: "text_visible", text: "Added" } }], [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart") }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart") }),
      () => ({ type: "stuck", why: "pressing Add to cart changes nothing" }) as Action,
    ]);
    assert.equal(r.steps[0]!.verdict, "failed", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.reason ?? "", /does nothing: pressed 2 times/);
  });
  it("TRAP: a button that sends a request but shows nothing stays NOT SURE, never a dead-control FAIL", async () => {
    const r = await run("/sends", "add Dune to the cart", [{ title: "Add Dune", intent: "Press Add to cart.", check: { kind: "text_visible", text: "Added" } }], [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart") }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart") }),
      () => ({ type: "stuck", why: "pressing Add to cart changes nothing" }) as Action,
    ]);
    assert.notEqual(r.steps[0]!.verdict, "passed");
    assert.doesNotMatch(r.steps[0]!.reason ?? "", /does nothing/);
  });
});
