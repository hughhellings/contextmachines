// A check on a delete control the test means to press never ends FAIL: this tester never presses
// delete unless the test's own setup made the thing or the goal's own words name that delete, so the
// best such a run can end is BLOCKED (a goal that names the delete gets it pressed: goal-delete.test.ts).
// A look-only check ("check the Delete button is disabled") keeps its real FAIL. A planned check on a
// delete control named only by the goal's word, on a step on the way, is a guess sent back. A
// click covered by an open panel's backdrop is named as such, with Escape as the way out.
// Our own small local pages only.
//   node --test cli/delete-checks.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { explainError } from "../packages/scanner/src/tester/act.ts";
import { checkGuesses, deleteCheckBlocked, deleteControlCheck, pressesDelete, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, PlannedStep, TestEvent, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const OPEN: PlannedStep = { title: "Open the first item", intent: "Click the item Alpha to open it", check: { kind: "element_visible", role: "button", name: "Delete" } };
const DELETE: PlannedStep = { title: "Delete the item", intent: "Press Delete", check: { kind: "text_visible", text: "Alpha deleted" } };

describe("the rules, as words", () => {
  it("a step's own words lead to pressing delete; a step that only looks doesn't", () => {
    for (const s of [DELETE, { title: "Remove it", intent: "Remove the item" }, { title: "Get rid of the item", intent: "Open its menu and press Delete" }, { title: "Then delete Alpha", intent: "x" }, { title: "x", intent: "Click the trash icon" }]) assert.equal(pressesDelete(s), true, s.title);
    for (const s of [OPEN, { title: "Check the Delete button is disabled", intent: "Look at the Delete button and check it is disabled" }, { title: "Verify Delete shows", intent: "See that a Delete button is shown" }, { title: "Share the item", intent: "Press Share" }, { title: "Pay and delete", intent: "Press Pay and delete" }]) assert.equal(pressesDelete(s), false, s.title);
  });
  it("only a check on a delete control counts: never outcome words, never another refusal rule", () => {
    assert.equal(deleteControlCheck(OPEN.check), "Delete");
    assert.equal(deleteControlCheck({ kind: "judged", claim: "A Delete button is shown for the item" }), "A Delete button is shown for the item");
    assert.equal(deleteControlCheck(DELETE.check), undefined, "text on the page is an outcome");
    assert.equal(deleteControlCheck({ kind: "element_visible", role: "heading", name: "Delete items" }), undefined, "not a control");
    assert.equal(deleteControlCheck({ kind: "element_visible", role: "button", name: "Share" }), undefined, "another refusal rule");
    assert.equal(deleteControlCheck({ kind: "element_visible", role: "button", name: "Pay and delete" }), undefined, "trips paying too");
    assert.equal(deleteControlCheck({ kind: "judged", claim: "The item was removed from the list" }), undefined, "an outcome, not a control");
  });
  it("BLOCKED only when the step (or the next it leads to) presses it, and no After may and no typed word explains it", () => {
    assert.equal(deleteCheckBlocked([OPEN, DELETE], 0, OPEN.check), "next", "the step on the way to the delete: NOT SURE, never BLOCKED (a missing control can be a real bug)");
    assert.equal(deleteCheckBlocked([DELETE], 0, OPEN.check), "own", "the delete step itself");
    assert.equal(deleteCheckBlocked([OPEN], 0, OPEN.check), false, "nothing leads to pressing it");
    const look = { title: "Check the Delete button is disabled", intent: "Look at the Delete button and check it is disabled", check: { kind: "judged", claim: "The Delete button is disabled" } } as PlannedStep;
    assert.equal(deleteCheckBlocked([look], 0, look.check), false, "look-only keeps its FAIL");
    const own = { title: "Delete Alpha", intent: "Press Delete Alpha", check: { kind: "element_visible", role: "button", name: "Delete Alpha" } } as PlannedStep;
    assert.equal(deleteCheckBlocked([own], 0, own.check, { mayRemove: ["Alpha"] }), false, "an After's own setup made it: real verdicts");
    assert.equal(deleteCheckBlocked([own], 0, own.check, { mayRemove: ["Beta"] }), "own");
    const typed = { title: "Delete it", intent: "Press it", check: { kind: "element_visible", role: "button", name: "Remove me" } } as PlannedStep;
    assert.equal(deleteCheckBlocked([typed], 0, typed.check, { typed: ["Remove me"] }), false, "the run's own typed words");
  });
  it("checkGuesses: a delete control named only by the goal's word, on a step on the way, the page never showed, goes back", () => {
    const out = checkGuesses([OPEN, DELETE], "delete an item", { text: "items alpha", addresses: "", paths: [] });
    assert.equal(out.filter((s) => /goal's own word \("Delete"\)/.test(s) && /never presses delete unless the test's own setup made the thing/.test(s) && /check none/.test(s)).length, 1, out.join("\n"));
    assert.equal(checkGuesses([OPEN, DELETE], "delete an item", { text: "items alpha delete", addresses: "", paths: [] }).filter((s) => /a control named only by the goal's own word/.test(s)).length, 0, "seen on the page");
    assert.equal(checkGuesses([{ ...DELETE, check: OPEN.check }], "delete an item", { text: "items alpha", addresses: "", paths: [] }).filter((s) => /a control named only by the goal's own word/.test(s)).length, 0, "the last step");
    const share: PlannedStep = { ...OPEN, check: { kind: "element_visible", role: "button", name: "Share" } };
    assert.equal(checkGuesses([share, DELETE], "share an item", { text: "items alpha", addresses: "", paths: [] }).filter((s) => /a control named only by the goal's own word/.test(s)).length, 0, "only the delete rule");
  });
});

describe("in the browser", () => {
  let browser: Browser;
  let server: Server;
  let base = "";
  const deletes: string[] = [];
  const dirs: string[] = [];
  // The word is built in the page, so the start page's words never hold it (the planner never saw it).
  const DEL = "['De','lete'].join('')";
  const PAGES: Record<string, string> = {
    // A list whose row opens a side panel over a full-screen see-through backdrop; Delete is only in the row's ⋯ menu.
    "/drawer": `<!doctype html><title>Items</title><h1>Items</h1><ul><li><button onclick="openP()">Alpha</button> <button aria-label="More actions" onclick="menu()">⋯</button></li></ul><div id="m"></div>
<script>
function openP(){document.body.insertAdjacentHTML('beforeend','<div id="bd" style="position:fixed;inset:0;background:transparent;z-index:10"></div><aside id="panel" aria-label="Item details" style="position:fixed;top:0;right:0;width:320px;height:100vh;background:#fff;z-index:11"><h2>Alpha</h2><p>Created today</p><button onclick="closeP()">Close</button></aside>');document.addEventListener('keydown',function(e){if(e.key==='Escape')closeP()})}
function closeP(){var b=document.getElementById('bd');if(b)b.remove();var p=document.getElementById('panel');if(p)p.remove()}
function menu(){document.getElementById('m').innerHTML='<div role="menu"><div role="menuitem" tabindex="0" onclick="fetch(\\'/gone\\',{method:\\'POST\\'})">'+${DEL}+'</div></div>'}
</script>`,
    "/visible": `<!doctype html><title>Item</title><h1>Item Alpha</h1><button onclick="fetch('/gone',{method:'POST'}).then(function(){document.body.insertAdjacentHTML('beforeend','<p>Alpha deleted</p>')})">Delete</button>`,
    "/own": `<!doctype html><title>Item</title><h1>Item Alpha</h1><button onclick="fetch('/gone',{method:'POST'}).then(function(){document.body.insertAdjacentHTML('beforeend','<p>Alpha deleted</p>')})">Delete Alpha</button>`,
    "/own-broken": `<!doctype html><title>Item</title><h1>Item Alpha</h1><button onclick="fetch('/gone',{method:'POST'})">Delete Alpha</button>`,
    "/enabled": `<!doctype html><title>Item</title><h1>Item Alpha</h1><button>Delete</button>`,
    "/none": `<!doctype html><title>Item</title><h1>Item Alpha</h1><p>No actions here.</p>`,
  };
  before(async () => {
    browser = await launch();
    server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://x");
      if (u.pathname === "/gone") {
        deletes.push(u.pathname);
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
    const d = mkdtempSync(join(tmpdir(), "cm-delete-"));
    dirs.push(d);
    return d;
  };
  type Move = (input: DecideInput) => Action;
  const click = (re: RegExp): Move => (input) => {
    const m = new RegExp(`\\[(e\\d+)\\] ${re.source}`).exec(input.snapshot);
    return m ? ({ type: "click", ref: m[1]! } as Action) : ({ type: "stuck", why: `no ${re.source}` } as Action);
  };
  const stuck: Move = () => ({ type: "stuck", why: "can't find it" }) as Action;
  function brainOf(plan: PlannedStep[], moves: Move[], o: { judge?: JudgeAnswer; seen?: DecideInput[]; problems?: string[] } = {}): TesterBrain {
    const left = [...moves];
    return {
      async plan(_g, _u, _given, _start, problem) {
        if (problem) o.problems?.push(problem);
        return plan;
      },
      async decide(input: DecideInput): Promise<Action> {
        o.seen?.push(input);
        return (left.shift() ?? stuck)(input);
      },
      ...(o.judge ? { judge: async () => o.judge! } : {}),
    };
  }

  it("covered by an open panel's backdrop: named by the panel, with Escape or its close button as the way out", async () => {
    const page = await browser.newPage();
    try {
      const log = (tag: string) => `locator.click: Timeout\nCall log:\n  - ${tag} intercepts pointer events\n`;
      await page.setContent(`<button id="t">More actions</button><div style="position:fixed;inset:0;z-index:5"></div><aside aria-label="Item details" style="position:fixed;top:0;right:0;width:300px;height:100vh;background:#fff;z-index:6"><h2>Alpha</h2></aside>`);
      let r = await explainError(log('<div style="position:fixed;inset:0"></div>'), { el: page.locator("#t") });
      assert.equal(r.kind, "covered");
      assert.match(r.error, /covered by the open panel's backdrop \(the panel "Item details"\): press Escape or the panel's close button/);
      // A dialog named by its heading (aria-labelledby), the backdrop beside it.
      await page.setContent(`<button id="t">Edit</button><div style="position:fixed;inset:0;z-index:5"></div><div role="dialog" aria-modal="true" aria-labelledby="h" style="position:fixed;top:30%;left:30%;width:200px;height:100px;background:#fff;z-index:6"><h2 id="h">Edit item</h2></div>`);
      r = await explainError(log("<div></div>"), { el: page.locator("#t") });
      assert.match(r.error, /open panel's backdrop \(the dialog "Edit item"\): press Escape/);
      // The backdrop as the panel's own wrapper.
      await page.setContent(`<button id="t">Edit</button><div style="position:fixed;inset:0;z-index:5"><aside aria-label="Filters" style="position:fixed;top:0;right:0;width:260px;height:100vh;background:#fff"><h2>Filters</h2></aside></div>`);
      r = await explainError(log("<div></div>"), { el: page.locator("#t") });
      assert.match(r.error, /open panel's backdrop \(the panel "Filters"\)/);
      // An empty full-screen cover and no panel: still a backdrop, named by nothing.
      await page.setContent(`<button id="t">Edit</button><div style="position:fixed;inset:0;z-index:5"></div>`);
      r = await explainError(log("<div></div>"), { el: page.locator("#t") });
      assert.match(r.error, /covered by the open panel's backdrop: press Escape/);
      // A small fixed bar with words, no panel: the bar, as before.
      await page.setContent(`<button id="t" style="position:fixed;bottom:0">Edit</button><div style="position:fixed;bottom:0;left:0;right:0;height:60px;z-index:5;background:#eee">Get our app <button>Not now</button></div>`);
      r = await explainError(log("<div></div>"), { el: page.locator("#t") });
      assert.match(r.error, /bar fixed on the screen/);
      // A cover with a role and a name: both reported.
      await page.setContent(`<div style="position:relative"><button id="t">Edit</button><div role="region" aria-label="Promo" style="position:absolute;inset:0;z-index:5;background:#eee"></div></div>`);
      r = await explainError(log("<div></div>"), { el: page.locator("#t") });
      assert.match(r.error, /covered by the region "Promo"/);
    } finally {
      await page.close();
    }
  });

  it("list-with-drawer: Delete is never found where the plan guessed it on the way: NOT SURE, never FAIL, and nothing deleted", async () => {
    const seen: DecideInput[] = [];
    const problems: string[] = [];
    const events: TestEvent[] = [];
    const out = await runTest({ goal: "delete an item", url: `${base}/drawer`, dir: dir(), browser, brain: brainOf([OPEN, DELETE], [click(/button "Alpha"/), click(/button "More actions"/), stuck], { seen, problems }), checkWaitMs: 300, on: (e) => events.push(e) });
    assert.equal(out.result.verdict, "not_sure", JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason])));
    assert.notEqual(out.result.steps[0]!.verdict, "failed");
    // The goal's own words ask to delete, so the delete may be pressed: the step on the way is still NOT SURE.
    assert.match(out.result.steps[0]!.reason ?? "", /the goal's own words ask for that delete\): it may be elsewhere on the site/);
    assert.deepEqual(deletes, []);
    // The guessed check went back once, with the reason.
    assert.ok(problems.some((p) => /goal's own word \("Delete"\)/.test(p)), problems.join("\n"));
    // The note before the run: the goal asks to delete, so a delete that fits its words may be pressed.
    assert.ok(events.some((e) => e.type === "phase" && /the goal's own words ask to delete something/.test(e.words)));
    // The covered click said the backdrop, by the panel's name, and Escape.
    const said = seen.flatMap((s) => [...s.history, s.problem ?? ""]).join("\n");
    assert.match(said, /open panel's backdrop \(the panel "Item details"\)[^\n]*Escape/, said);
  });

  it("delete-visible: the goal says to delete the item: Delete is pressed, the measured check decides, and it is said", async () => {
    deletes.length = 0;
    const out = await runTest({ goal: "delete the item", url: `${base}/visible`, dir: dir(), browser, brain: brainOf([{ title: "Delete the item", intent: "Press Delete", check: { kind: "text_visible", text: "Alpha deleted" } }], [click(/button "Delete"/)]), checkWaitMs: 300 });
    assert.equal(out.result.verdict, "pass", JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason])));
    assert.deepEqual(deletes, ["/gone"]);
    assert.match(out.result.deleteNote ?? "", /"Delete": a delete control was pressed because the goal's own words ask for that delete/);
  });
  it("delete-visible: a goal that doesn't name the delete: BLOCKED at the press, nothing sent", async () => {
    deletes.length = 0;
    const out = await runTest({ goal: "get rid of the item", url: `${base}/visible`, dir: dir(), browser, brain: brainOf([{ title: "Get rid of the item", intent: "Press Delete", check: { kind: "text_visible", text: "Alpha deleted" } }], [click(/button "Delete"/)]), checkWaitMs: 300 });
    assert.equal(out.result.verdict, "blocked", JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason])));
    assert.deepEqual(deletes, []);
  });

  it("delete-own-setup: an After deleting what its setup made is pressed, and keeps its real PASS or FAIL", async () => {
    deletes.length = 0;
    const step: PlannedStep = { title: "Delete Alpha", intent: "Press Delete Alpha", check: { kind: "text_visible", text: "Alpha deleted" } };
    const ok = await runTest({ goal: "delete Alpha", url: `${base}/own`, dir: dir(), browser, brain: brainOf([step], [click(/button "Delete Alpha"/)]), checkWaitMs: 300, mayRemove: ["Alpha"] });
    assert.equal(ok.result.verdict, "pass", JSON.stringify(ok.result.steps.map((s) => [s.verdict, s.reason])));
    assert.deepEqual(deletes, ["/gone"]);
    const bad = await runTest({ goal: "delete Alpha", url: `${base}/own-broken`, dir: dir(), browser, brain: brainOf([step], [click(/button "Delete Alpha"/), stuck]), checkWaitMs: 300, mayRemove: ["Alpha"] });
    assert.equal(bad.result.verdict, "fail", JSON.stringify(bad.result.steps.map((s) => [s.verdict, s.reason])));
  });

  it("look-only: 'check the Delete button is disabled' on a page where it's enabled is a real FAIL", async () => {
    const look: PlannedStep = { title: "Check the Delete button is disabled", intent: "Look at the Delete button and check it is disabled", check: { kind: "judged", claim: "The Delete button is disabled" } };
    const judged = await runTest({ goal: "check the Delete button is disabled", url: `${base}/enabled`, dir: dir(), browser, brain: brainOf([look], [stuck], { judge: { reasoning: "it is enabled", evidence: ["Delete"], verdict: "fails" } }), checkWaitMs: 300 });
    assert.equal(judged.result.verdict, "fail", JSON.stringify(judged.result.steps.map((s) => [s.verdict, s.reason])));
    const shown: PlannedStep = { title: "Check the Delete button is shown", intent: "See that the item has a Delete button", check: { kind: "element_visible", role: "button", name: "Delete" } };
    const missing = await runTest({ goal: "check the Delete button is shown", url: `${base}/none`, dir: dir(), browser, brain: brainOf([shown], [stuck]), checkWaitMs: 300 });
    assert.equal(missing.result.verdict, "fail", JSON.stringify(missing.result.steps.map((s) => [s.verdict, s.reason])));
  });
});
