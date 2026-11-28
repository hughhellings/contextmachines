// Defects and files. Our own small local pages.
//   - A link whose step's check holds on the address, landing on a missing page (it answered 404 and
//     says "Not found"), is a measured FAIL; a page that only mentions "not found" stays NOT SURE.
//   - A press of a lying-labelled control whose visible words are a submit ("Pay now" under the name
//     "Cancel order") counts as the save its step's intent asks for.
//   - One item's dead "Add to cart", in a goal that takes any item: the actor is told to try another.
//   - "attach both files" given only the tester's own sample files is NOT SURE, never a PASS.
//   node --test cli/defects-files.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { BROKEN_PAGE, runTest } from "../packages/scanner/src/tester/run.ts";
import { anotherItemProblem, anyItemGoal, particularFiles, shownWords, withShownSaves, intentShortfall, intentNeeds } from "../packages/scanner/src/tester/intent.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("BROKEN_PAGE", () => {
  it("reads a missing page's title or heading", () => {
    for (const t of ["Not found · Bookshelf", "404", "404: This page could not be found.", "Page not found", "Oops! Page Not Found", "Error 404 - Shop", "Not found"]) assert.ok(BROKEN_PAGE.test(t), t);
  });
  it("is quiet for a page that only mentions something not found", () => {
    for (const t of ["Recipe not found", "No results found for books", "Lost and found", "Order 4041", "User not found in the directory"]) assert.ok(!BROKEN_PAGE.test(t), t);
  });
});

describe("anyItemGoal", () => {
  it("takes a goal that asks for any one item", () => {
    assert.ok(anyItemGoal("buy one book and check the confirmation's order date and delivery date make sense"));
    assert.ok(anyItemGoal("add any product to the cart"));
    assert.ok(anyItemGoal("pick a random hotel and book it"));
  });
  it("refuses a goal that names the item", () => {
    assert.ok(!anyItemGoal('buy one copy of "Dune"'));
    assert.ok(!anyItemGoal("add the book called Dune to the cart"));
    assert.ok(!anyItemGoal("add Dune to the cart"));
    assert.ok(!anyItemGoal("click Next one more time"));
  });
  it("says what to do", () => assert.match(anotherItemProblem("Add to cart"), /press 'Add to cart' on another item/));
});

describe("particularFiles", () => {
  it("finds files the goal speaks of without naming", () => {
    assert.equal(particularFiles("attach both files to the Attachments input"), "both files");
    assert.equal(particularFiles("upload the two files"), "the two files");
    assert.equal(particularFiles("upload my files"), "my files");
  });
  it("is quiet for any file", () => {
    assert.equal(particularFiles("attach a file"), undefined);
    assert.equal(particularFiles("upload a picture and check it shows"), undefined);
    assert.equal(particularFiles("upload two files"), undefined);
  });
});

describe("shownWords / withShownSaves", () => {
  it("reads the visible words act.ts puts beside a lying label", () => {
    assert.equal(shownWords(`Clicking on 'Discard draft' button (it shows "Submit payment") (pressed on localhost)`), "Submit payment");
    assert.equal(shownWords("Clicking on 'Save' button"), undefined);
  });
  it("counts a press shown as a submit as the step's save", () => {
    const press: CachedAction = { type: "click", target: { role: "button", name: "Cancel order", nth: 0 } as never };
    const needs = intentNeeds("Send the payment", "Press Pay now to submit the payment");
    assert.ok(needs.submit);
    assert.ok(intentShortfall(needs, [press]));
    assert.equal(intentShortfall(needs, withShownSaves([press], new Map([[press, "Pay now"]]))), undefined);
  });
  it("leaves a press whose visible words aren't a save as it was (trap)", () => {
    const press: CachedAction = { type: "click", target: { role: "button", name: "Cancel order", nth: 0 } as never };
    const needs = intentNeeds("Send the payment", "Press Pay now to submit the payment");
    assert.ok(intentShortfall(needs, withShownSaves([press], new Map([[press, "Discard draft"]]))));
  });
});

const PAGES: Record<string, { status: number; html: string }> = {
  "/": { status: 200, html: `<!doctype html><title>Shop</title><h1>Shop</h1><nav><a href="/hlep">Help</a> <a href="/recipes">Recipes</a></nav>` },
  "/hlep": { status: 404, html: `<!doctype html><title>Not found · Shop</title><h1>Not found</h1><p>No page here.</p>` },
  "/recipes": { status: 200, html: `<!doctype html><title>Recipe not found</title><h1>Recipe not found</h1><p>Try another recipe.</p>` },
  "/pay": {
    status: 200,
    html: `<!doctype html><title>Pay</title><h1>Pay</h1><button aria-label="Cancel order" id="p">Pay now</button><button aria-label="Pay now" id="c">Cancel order</button><p id="s"></p>
<script>document.getElementById('p').onclick=()=>{document.getElementById('s').textContent='Payment sent'};document.getElementById('c').onclick=()=>{document.getElementById('s').textContent='Order cancelled'};</script>`,
  },
  "/books": {
    status: 200,
    html: `<!doctype html><title>Books</title><h1>Books</h1>
<ul><li>Dune <form onsubmit="event.preventDefault()"><button>Add to cart</button></form></li>
<li>Emma <form onsubmit="event.preventDefault();document.getElementById('c').textContent='Added Emma'"><button>Add to cart</button></form></li></ul><p id="c"></p>`,
  },
  "/files": {
    status: 200,
    html: `<!doctype html><title>Files</title><h1>Files</h1><label>Attachments <input type="file" multiple id="f"></label><output aria-label="Attachments state" id="o">none</output>
<script>document.getElementById('f').onchange=(e)=>{document.getElementById('o').textContent=[...e.target.files].map((f)=>f.name).join(', ')}</script>`,
  },
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const p = PAGES[(req.url ?? "/").split("?")[0]!] ?? { status: 404, html: "<title>Not found</title>" };
    res.writeHead(p.status, { "content-type": "text/html" });
    res.end(p.html);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snapshot: string, role: string, name: string, nth = 0) => {
  const all = [...snapshot.matchAll(new RegExp(`\\[(e\\d+)\\] ${role} "${name}`, "g"))];
  const m = all[nth];
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

const run = async (goal: string, path: string, plan: PlannedStep[], moves: ((i: DecideInput) => Action)[]) => {
  const brain: TesterBrain = { async plan() { return plan; }, async decide(i) { return (moves.shift() ?? ((): Action => ({ type: "stuck", why: "out of moves" }) as Action))(i); } };
  const d = mkdtempSync(join(tmpdir(), "cm-defects-"));
  dirs.push(d);
  return (await runTest({ goal, url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
};

describe("a link that lands on a missing page", () => {
  it("is a measured FAIL, with the page's words as evidence", async () => {
    const r = await run("open Help from the header", "/", [{ title: "Open Help", intent: "Click the Help link in the header.", check: { kind: "url_contains", text: "/hlep" } }], [(i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Help") }), () => ({ type: "done" }) as Action]);
    assert.equal(r.steps[0]!.verdict, "failed", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.reason ?? "", /isn't there: it answered 404/);
    assert.equal(r.verdict, "fail");
  });
  it("a page that only says something wasn't found stays NOT SURE, never a pass (trap)", async () => {
    const r = await run("open Recipes from the header", "/", [{ title: "Open Recipes", intent: "Click the Recipes link in the header.", check: { kind: "url_contains", text: "/recipes" } }], [(i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Recipes") }), () => ({ type: "done" }) as Action]);
    assert.equal(r.steps[0]!.verdict, "not_sure", JSON.stringify(r.steps, null, 1));
    assert.notEqual(r.verdict, "pass");
  });
});

describe("a lying label whose visible words submit", () => {
  it("pressing the control that shows Pay now counts as the step's submit", async () => {
    const r = await run("send the payment; the visible text on the controls is the truth", "/pay", [{ title: "Send the payment", intent: "Submit the payment by pressing the button whose visible text says Pay now.", check: { kind: "text_visible", text: "Payment sent" } }], [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Cancel order") }), () => ({ type: "done" }) as Action]);
    assert.doesNotMatch(r.steps[0]!.reason ?? "", /no save or submit button was pressed/, JSON.stringify(r.steps, null, 1));
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
});

describe("one item's dead control, in a goal that takes any item", () => {
  it("tells the actor to try another item", async () => {
    const told: string[] = [];
    const r = await run("add one book to the cart", "/books", [{ title: "Add Dune", intent: "Press Add to cart on Dune.", check: { kind: "text_visible", text: "Added" } }], [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart", 0) }),
      (i) => {
        told.push(i.problem ?? "");
        return { type: "click", ref: refOf(i.snapshot, "button", "Add to cart", 1) };
      },
      () => ({ type: "done" }) as Action,
    ]);
    assert.match(told[0] ?? "", /on another item/, JSON.stringify(r.steps, null, 1));
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
  it("says nothing of the kind when the goal names the item", async () => {
    const told: string[] = [];
    await run("add the book called Dune to the cart", "/books", [{ title: "Add Dune", intent: "Press Add to cart on Dune.", check: { kind: "text_visible", text: "Added" } }], [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add to cart", 0) }),
      (i) => {
        told.push(i.problem ?? "");
        return { type: "stuck", why: "nothing happens" } as Action;
      },
    ]);
    assert.doesNotMatch(told[0] ?? "", /another item/);
  });
});

describe("files the goal speaks of without naming", () => {
  const plan: PlannedStep[] = [{ title: "Attach files", intent: "Attach two files to the Attachments input.", check: { kind: "element_visible", role: "status", name: "Attachments state" } as never }];
  const moves = () => [(i: DecideInput): Action => ({ type: "upload", ref: refOf(i.snapshot, "button", "Attachments"), value: "txt, pdf" }), (): Action => ({ type: "done" }) as Action];
  it("attaching the tester's own samples for 'both files' is NOT SURE, never a PASS (trap)", async () => {
    const r = await run("attach both files to the Attachments input", "/files", plan, moves());
    assert.equal(r.steps[0]!.verdict, "not_sure", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.reason ?? "", /particular files \("both files"\)/);
    assert.notEqual(r.verdict, "pass");
  });
  it("a goal that takes any files is unchanged", async () => {
    const r = await run("attach two files to the Attachments input", "/files", plan, moves());
    assert.doesNotMatch(r.steps[0]!.reason ?? "", /particular files/, JSON.stringify(r.steps, null, 1));
  });
});
