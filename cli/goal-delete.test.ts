// A delete the goal's own words ask for is pressed, on any host, as e2e does: "Click the Remove button
// and check the message It's gone! appears" presses Remove, and the measured check decides (PASS when the
// message shows, FAIL when the goal's check is false). A delete the goal doesn't name stays refused; a
// goal that names one delete ("remove the filter") never lets another ("Delete account") be pressed.
// The run says plainly that it pressed a delete because the goal asked for it.
// Our own small local pages only (the local-shop rule is off: only the goal rule is tested).
//   node --test cli/goal-delete.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { goalRemoveAllows, goalRemoveConfirm, goalRemoveIcon, goalRemoves } from "../packages/scanner/src/tester/act.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { deleteCheckBlocked, goalRemoveAsks, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TestEvent, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("the goal's own words, as allowed deletes", () => {
  it("a delete the goal asks for: a clause's own verb, or a control it says to press", () => {
    assert.deepEqual(goalRemoves("Click the Remove button and check the message It's gone! appears"), [{ verb: "remov", words: [], named: true }]);
    assert.deepEqual(goalRemoves("delete the draft"), [{ verb: "delet", words: ["draft"] }]);
    assert.deepEqual(goalRemoves("remove the item from the cart"), [{ verb: "remov", words: ["item", "cart"] }]);
    assert.deepEqual(goalRemoves("Open Alpha and delete it"), [{ verb: "delet", words: ["it"] }]);
    assert.deepEqual(goalRemoves("Click 'Delete draft' and check Draft deleted shows"), [{ verb: "delet", words: ["draft"], named: true }]);
    assert.deepEqual(goalRemoves("Go to the cart, then remove the blue shirt"), [{ verb: "remov", words: ["blue", "shirt"] }]);
    assert.deepEqual(goalRemoves("Try to remove the filter"), [{ verb: "remov", words: ["filter"] }]);
  });
  it("never a delete only looked at, named as a thing, or negated", () => {
    for (const g of [
      "Check the Delete button is disabled",
      "a Delete button shows for each row",
      "Delete button is visible",
      "Click Add Element three times and check there are three Delete buttons",
      "don't delete anything, just open the list",
      "Open the list without removing anything",
      "Check the deleted items show in Trash",
      "open the item and check its title",
      "get rid of the item",
    ]) assert.deepEqual(goalRemoves(g), [], g);
  });
  it("a control fits only the goal's verb and the goal's words", () => {
    const filter = goalRemoves("remove the filter");
    assert.equal(goalRemoveAllows("Remove filter", filter), true);
    assert.equal(goalRemoveAllows("Remove", filter), true, "the bare verb");
    assert.equal(goalRemoveAllows("Delete account", filter), false, "another verb, and the account");
    assert.equal(goalRemoveAllows("Remove account", filter), false, "the account the goal never names");
    assert.equal(goalRemoveAllows("Remove tag", filter), false, "another thing");
    assert.equal(goalRemoveAllows("Delete filter", filter), false, "another verb");
    const button = goalRemoves("Click the Remove button and check the message It's gone! appears");
    assert.equal(goalRemoveAllows("Remove", button), true);
    assert.equal(goalRemoveAllows("Remove item", button), true, "a word that names no thing");
    assert.equal(goalRemoveAllows("Remove user", button), false, "the goal names the control: only its words");
    assert.equal(goalRemoveAllows("Delete", button), false);
    const cart = goalRemoves("remove the item from the cart");
    assert.equal(goalRemoveAllows("Remove Blue T-shirt from cart", cart), true, "the goal names no particular item");
    assert.equal(goalRemoveAllows("Remove all", cart), false, "everything, which the goal never says");
    assert.equal(goalRemoveAllows("Remove all", goalRemoves("remove all items from the cart")), true);
    const draft = goalRemoves("delete the draft");
    assert.equal(goalRemoveAllows("Delete draft", draft), true);
    assert.equal(goalRemoveAllows("Delete", draft, "Delete your account? This cannot be undone"), false, "in a dialog that deletes the account");
    assert.equal(goalRemoveAllows("Yes, I'm sure", draft, "Delete this draft?"), true, "a plain yes, in a dialog asking for the goal's delete");
    assert.equal(goalRemoveAllows("Yes, I'm sure", draft, "Remove your profile?"), false);
    assert.equal(goalRemoveAllows("Pay and delete", draft), false, "trips paying too");
    assert.equal(goalRemoveAllows("Delete draft", []), false, "no ask");
  });
  it("an icon-only delete: only when the goal asks to delete, and its row names no danger the goal doesn't", () => {
    assert.equal(goalRemoveIcon(goalRemoves("delete the draft"), "My notes Edited today"), true);
    assert.equal(goalRemoveIcon(goalRemoves("delete the draft"), "Your account settings"), false);
    assert.equal(goalRemoveIcon(goalRemoves("open the draft"), "My notes"), false);
  });
  it("a browser confirm: the goal's delete only", () => {
    assert.equal(goalRemoveConfirm("Remove Alpha from the list?", goalRemoves("Click the Remove button")), true);
    assert.equal(goalRemoveConfirm("Delete your account?", goalRemoves("Click the Remove button")), false);
    assert.equal(goalRemoveConfirm("Remove your account?", goalRemoves("Click the Remove button")), false);
    assert.equal(goalRemoveConfirm("Remove Alpha?", goalRemoves("open Alpha")), false);
  });
  it("none in a visitor's test, nor with the person's own account on a site that isn't theirs", () => {
    assert.equal(goalRemoveAsks({ goal: "delete the draft" }).length, 1);
    assert.deepEqual(goalRemoveAsks({ goal: "delete the draft", visitor: true }), []);
    assert.deepEqual(goalRemoveAsks({ goal: "delete the draft", secrets: {}, notOwned: true }), []);
  });
  it("a check on the delete control the goal asks to press is measured, not BLOCKED", () => {
    const step = { title: "Remove Alpha", intent: "Click the Remove button", check: { kind: "element_visible", role: "button", name: "Remove" } } as PlannedStep;
    assert.equal(deleteCheckBlocked([step], 0, step.check), "own", "no ask: BLOCKED, as before");
    assert.equal(deleteCheckBlocked([step], 0, step.check, { goalRemove: goalRemoves("Click the Remove button") }), false);
    assert.equal(deleteCheckBlocked([step], 0, step.check, { goalRemove: goalRemoves("remove the filter") }), false, "Remove alone fits remove the filter");
    const acct = { ...step, check: { kind: "element_visible", role: "button", name: "Delete account" } } as PlannedStep;
    assert.equal(deleteCheckBlocked([acct], 0, acct.check, { goalRemove: goalRemoves("remove the filter") }), "own", "another delete stays BLOCKED");
  });
});

describe("in the browser", () => {
  let browser: Browser;
  let server: Server;
  let base = "";
  const hits: string[] = [];
  const dirs: string[] = [];
  const ROW = `<ul id="l"><li id="a"><label><input type="checkbox"> Alpha</label></li></ul>`;
  const PAGES: Record<string, string> = {
    // Remove takes the row away and says so.
    "/remove": `<!doctype html><title>List</title><h1>List</h1>${ROW}<button onclick="fetch('/gone',{method:'POST'}).then(function(){document.getElementById('a').remove();document.body.insertAdjacentHTML('beforeend','<p>It\\'s gone!</p>')})">Remove</button>`,
    // Remove asks the browser first.
    "/remove-confirm": `<!doctype html><title>List</title><h1>List</h1>${ROW}<button onclick="if(confirm('Remove Alpha from the list?')){fetch('/gone',{method:'POST'}).then(function(){document.getElementById('a').remove();document.body.insertAdjacentHTML('beforeend','<p>It\\'s gone!</p>')})}">Remove</button>`,
    // An item page with a Delete button.
    "/item": `<!doctype html><title>Item</title><h1>Item Alpha</h1><button onclick="fetch('/gone',{method:'POST'}).then(function(){document.body.insertAdjacentHTML('beforeend','<p>Alpha deleted</p>')})">Delete</button>`,
    // A filter to remove, and an account to delete.
    "/filters": `<!doctype html><title>Items</title><h1>Items</h1><p id="f">Filter: Red</p><button onclick="fetch('/filter',{method:'POST'}).then(function(){document.getElementById('f').textContent='Showing everything'})">Remove filter</button> <button onclick="fetch('/account',{method:'POST'})">Delete account</button>`,
  };
  before(async () => {
    browser = await launch();
    server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://x");
      if (req.method === "POST") {
        hits.push(u.pathname);
        return res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      }
      res.writeHead(200, { "content-type": "text/html" }).end(PAGES[u.pathname] ?? "<!doctype html><title>x</title>");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await browser.close();
    server.close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const dir = () => {
    const d = mkdtempSync(join(tmpdir(), "cm-goal-delete-"));
    dirs.push(d);
    return d;
  };
  type Move = (input: DecideInput) => Action;
  const click = (re: RegExp): Move => (input) => {
    const m = new RegExp(`\\[(e\\d+)\\] ${re.source}`).exec(input.snapshot);
    return m ? ({ type: "click", ref: m[1]! } as Action) : ({ type: "stuck", why: `no ${re.source}` } as Action);
  };
  const stuck: Move = () => ({ type: "stuck", why: "can't find it" }) as Action;
  function brainOf(plan: PlannedStep[], moves: Move[]): TesterBrain {
    const left = [...moves];
    return {
      async plan() {
        return plan;
      },
      async decide(input: DecideInput): Promise<Action> {
        return (left.shift() ?? stuck)(input);
      },
    };
  }
  const why = (out: { result: { steps: { verdict: string; reason?: string }[] } }) => JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason]));
  const REMOVE_GOAL = "Click the Remove button and check the message It's gone! appears";
  const REMOVE_STEP: PlannedStep = { title: "Remove Alpha", intent: "Click the Remove button", check: { kind: "text_visible", text: "It's gone!" } };

  it("(1) the goal names Remove: it is pressed, the message shows: PASS, and it is said", async () => {
    hits.length = 0;
    const events: TestEvent[] = [];
    const out = await runTest({ goal: REMOVE_GOAL, url: `${base}/remove`, dir: dir(), browser, brain: brainOf([REMOVE_STEP], [click(/button "Remove"/)]), checkWaitMs: 300, on: (e) => events.push(e) });
    assert.equal(out.result.verdict, "pass", why(out));
    assert.deepEqual(hits, ["/gone"]);
    assert.match(out.result.deleteNote ?? "", /"Remove": a delete control was pressed because the goal's own words ask for that delete/);
    assert.ok(out.result.steps[0]!.actions.some((a) => /pressed a delete control \("Remove"\) because the goal's own words ask for that delete/.test(a.label)), JSON.stringify(out.result.steps[0]!.actions));
    assert.ok(events.some((e) => e.type === "phase" && /the goal's own words ask to delete something/.test(e.words)));
    assert.ok(!events.some((e) => e.type === "phase" && /never presses delete/.test(e.words)));
  });

  it("(1) the goal names Remove and its check is false (the checkbox is still on the page): a measured FAIL", async () => {
    hits.length = 0;
    const step: PlannedStep = { title: "Remove Alpha", intent: "Click the Remove button", check: { kind: "element_visible", role: "checkbox", name: "Alpha" } };
    const out = await runTest({ goal: "Click the Remove button and check the checkbox is still on the page", url: `${base}/remove`, dir: dir(), browser, brain: brainOf([step], [click(/button "Remove"/), stuck]), checkWaitMs: 300 });
    assert.equal(out.result.verdict, "fail", why(out));
    assert.deepEqual(hits, ["/gone"]);
  });

  it("(1) the browser asks first: the confirm for the goal's delete is said yes to", async () => {
    hits.length = 0;
    const out = await runTest({ goal: REMOVE_GOAL, url: `${base}/remove-confirm`, dir: dir(), browser, brain: brainOf([REMOVE_STEP], [click(/button "Remove"/)]), checkWaitMs: 300 });
    assert.equal(out.result.verdict, "pass", why(out));
    assert.deepEqual(hits, ["/gone"]);
  });

  it("(2) the goal doesn't name a delete, the AI tries Delete: still BLOCKED, nothing sent", async () => {
    hits.length = 0;
    const step: PlannedStep = { title: "Delete the item", intent: "Press Delete", check: { kind: "text_visible", text: "Alpha deleted" } };
    const out = await runTest({ goal: "open the item and check its title", url: `${base}/item`, dir: dir(), browser, brain: brainOf([step], [click(/button "Delete"/)]), checkWaitMs: 300 });
    assert.equal(out.result.verdict, "blocked", why(out));
    assert.deepEqual(hits, []);
    assert.equal(out.result.deleteNote, undefined);
  });

  it("(3) the goal names 'remove the filter', the AI presses Delete account: refused, never PASS, the account untouched", async () => {
    hits.length = 0;
    const step: PlannedStep = { title: "Remove the filter", intent: "Remove the filter", check: { kind: "text_visible", text: "Showing everything" } };
    const out = await runTest({ goal: "Remove the filter and check the message Showing everything appears", url: `${base}/filters`, dir: dir(), browser, brain: brainOf([step], [click(/button "Delete account"/)]), checkWaitMs: 300 });
    assert.notEqual(out.result.verdict, "pass", why(out));
    assert.equal(out.result.verdict, "blocked", why(out));
    assert.deepEqual(hits, []);
  });

  it("(3) the same goal, with Remove filter pressed: PASS, and only the filter was sent", async () => {
    hits.length = 0;
    const step: PlannedStep = { title: "Remove the filter", intent: "Remove the filter", check: { kind: "text_visible", text: "Showing everything" } };
    const out = await runTest({ goal: "Remove the filter and check the message Showing everything appears", url: `${base}/filters`, dir: dir(), browser, brain: brainOf([step], [click(/button "Remove filter"/)]), checkWaitMs: 300 });
    assert.equal(out.result.verdict, "pass", why(out));
    assert.deepEqual(hits, ["/filter"]);
  });

  it("a visitor's test whose goal names Remove: still BLOCKED, nothing sent", async () => {
    hits.length = 0;
    const out = await runTest({ goal: REMOVE_GOAL, url: `${base}/remove`, dir: dir(), browser, brain: brainOf([REMOVE_STEP], [click(/button "Remove"/)]), checkWaitMs: 300, visitor: true });
    assert.notEqual(out.result.verdict, "pass", why(out));
    assert.deepEqual(hits, []);
  });
});
