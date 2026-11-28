// Three gaps on public sites, closed without a wrong PASS:
// - "Click Add Element twice and check there are three Delete buttons" (expect FAIL): every check held, and the
//   end judge said the goal's claim fails, quoting the page ("exactly two Delete buttons"): the run was NOT SURE.
//   A "fails" quoting the page's own words on a goal with a check clause is the goal's FAIL; a vague one stays NOT SURE.
// - "Click Add Element three times and check there are three Delete buttons" (expect PASS): read as a goal that
//   saves a record, so "an AI judge alone can't pass something made or changed". A pressed Add button with an
//   on-page check is a press, not a save; and an exact count of elements is now a measured check.
// - A sortable table's column heads (a listener set in script, no pointer) had no number, so "sort by Last Name"
//   couldn't be done at all. Column heads of a small table are offered.
// Traps: "Add a contact Ines and check Ines is listed" still asks for a record; a count never passes on more or
//   fewer; a judge's fails on a cut outline, or against a measured count, stays NOT SURE.
//   node --test cli/count-and-judged-fail.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { expected, verify, wholeName } from "../packages/scanner/src/tester/check.ts";
import { goalAsks, withoutAddPress } from "../packages/scanner/src/tester/intent.ts";
import { failPageQuote } from "../packages/scanner/src/tester/judge.ts";
import { compact, headOffered, MAX_HEADS } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { judgedFailClaim, planDropsSave, repeatsDone, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const ADD_TWICE = "Click Add Element twice and check there are three Delete buttons";
const ADD_THRICE = "Click Add Element three times and check there are three Delete buttons";

describe("a pressed Add button is a press, not a save", () => {
  it("reads 'Click Add Element … and check' as asking for no record", () => {
    assert.equal(goalAsks(ADD_THRICE).saves, false);
    assert.equal(planDropsSave([{ title: "Add three elements", intent: "Click Add Element three times", check: { kind: "element_visible", role: "button", name: "Delete", count: 3 } }], ADD_THRICE), false);
  });
  it("trap: a goal that adds a named record still asks for one", () => {
    for (const g of ["Add a contact Ines and check Ines is listed", "Click Add contact, type Ines and check Ines is listed", "Click Add and save it, then check it shows", "Click Add Element and check it is kept after a reload", "Click Add contact, fill in the form and check the contact shows"]) {
      assert.equal(goalAsks(g).saves, true, g);
    }
  });
  it("trap: a press with nothing to check is left as it was", () => {
    assert.equal(withoutAddPress("Click Add Element"), "Click Add Element");
    assert.equal(goalAsks("Click Add Element").saves, true);
  });
});

describe("element_visible with an exact count", () => {
  it("parses a count only with a name, never with inView or 0", () => {
    assert.deepEqual(checkFrom({ kind: "element_visible", role: "button", name: "Delete", count: 3 }), { kind: "element_visible", role: "button", name: "Delete", count: 3 });
    assert.deepEqual(checkFrom({ kind: "element_visible", role: "button", name: "Delete", count: 0 }), { kind: "element_visible", role: "button", name: "Delete" });
    assert.deepEqual(checkFrom({ kind: "element_visible", role: "button", name: "Delete", count: 3, inView: true }), { kind: "element_visible", role: "button", name: "Delete", inView: true });
    assert.deepEqual(checkFrom({ kind: "element_visible", role: "button", name: "", count: 3 }), { kind: "element_visible", role: "button", name: "" });
    assert.match(expected({ kind: "element_visible", role: "button", name: "Delete", count: 3 }), /exactly 3 buttons named "Delete" are visible/);
  });
  it("matches a name whole, case aside", () => {
    assert.ok(wholeName("Delete").test(" delete "));
    assert.ok(!wholeName("Delete").test("Delete all"));
    assert.ok(wholeName("a.b (c)").test("a.b (c)"));
  });

  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launch();
    page = await browser.newPage();
  });
  after(async () => {
    await browser?.close();
  });
  const page3 = `<!doctype html><button>Add Element</button><div><button>Delete</button><button>Delete</button><button>Delete</button>
<button style="display:none">Delete</button><button>Delete all</button></div>`;
  const count = (n: number): Check => ({ kind: "element_visible", role: "button", name: "Delete", count: n });
  it("holds on exactly that many shown, hidden ones and longer names aside", async () => {
    await page.setContent(page3);
    assert.equal((await verify(page, count(3), 0)).ok, true);
  });
  it("trap: fewer or more is a FAIL that says how many", async () => {
    await page.setContent(page3);
    const two = await verify(page, count(2), 0);
    assert.equal(two.ok, false);
    assert.match(two.found, /3 buttons named "Delete" are visible, and exactly 2 must be/);
    assert.equal((await verify(page, count(4), 0)).ok, false);
  });
});

describe("the end judge's fails on a goal with a check clause", () => {
  const outline = ['- heading "Add/Remove Elements"', '- [e17] button "Add Element"', '- [e18] button "Delete"', '- [e19] button "Delete"', '- textbox "Note": three Delete buttons'].join("\n");
  const fails = (evidence: string[]) => ({ verdict: "fails", reasoning: "exactly two Delete buttons, not three", evidence });
  it("takes a quote of the page's own words", () => {
    assert.equal(failPageQuote(fails(['button "Delete" [e18]']), outline), 'button "Delete" [e18]');
    assert.equal(failPageQuote(fails(['[e19] button "Delete"']), outline), '[e19] button "Delete"');
  });
  it("trap: no quote, a quote the page doesn't have, a field's value, a picture or the test's typing is none", () => {
    assert.equal(failPageQuote(fails([]), outline), undefined);
    assert.equal(failPageQuote(fails(['button "Remove"', "There are two buttons"]), outline), undefined);
    assert.equal(failPageQuote(fails(["three Delete buttons"]), outline), undefined);
    assert.equal(failPageQuote(fails(["[screenshot] two Delete buttons"]), outline), undefined);
    assert.equal(failPageQuote(fails(["Add Element"]), outline, ["Add Element"]), undefined);
    assert.equal(failPageQuote({ verdict: "holds", reasoning: "", evidence: ['button "Delete"'] }, outline), undefined);
  });
  const steps = [{ check: { kind: "element_state", role: "button", name: "Delete", state: "enabled" } as Check }];
  it("is the goal's FAIL only with a check clause, a page quote and a whole outline", () => {
    assert.ok(judgedFailClaim(ADD_TWICE, steps, { quote: 'button "Delete"', cut: false }));
  });
  it("trap: vague, cut, no check clause, or against a measured count stays NOT SURE", () => {
    assert.equal(judgedFailClaim(ADD_TWICE, steps, { quote: undefined, cut: false }), undefined);
    assert.equal(judgedFailClaim(ADD_TWICE, steps, { quote: 'button "Delete"', cut: true }), undefined);
    assert.equal(judgedFailClaim("Click Add Element twice", steps, { quote: 'button "Delete"', cut: false }), undefined);
    assert.equal(judgedFailClaim(ADD_TWICE, [{ check: { kind: "element_visible", role: "button", name: "Delete", count: 3 } }], { quote: 'button "Delete"', cut: false }), undefined);
  });
});

describe("a small table's column heads are offered", () => {
  it("numbers column heads with no pointer, never the plain cells", () => {
    const yaml = ['- table [ref=e1]:', '  - rowgroup [ref=e2]:', '    - row "Last Name First Name" [ref=e3]:', '      - columnheader "Last Name" [ref=e4]', '      - columnheader "First Name" [ref=e5]', '  - rowgroup [ref=e6]:', '    - row "Smith John" [ref=e7]:', '      - cell "Smith" [ref=e8]', '      - cell "John" [ref=e9]'].join("\n");
    const snap = compact(yaml);
    assert.equal(snap.refs.get("e4")?.name, "Last Name");
    assert.match(snap.text, /\[e5\] columnheader "First Name"/);
    assert.ok(!snap.refs.has("e8") && !snap.refs.has("e9") && !snap.refs.has("e7"), snap.text);
  });
  it("trap: never a cell or row, and never a table with too many heads", () => {
    assert.equal(headOffered("cell", 3), false);
    assert.equal(headOffered("row", 3), false);
    assert.equal(headOffered("columnheader", MAX_HEADS + 1), false);
    assert.equal(headOffered("columnheader", 0), false);
  });
});

describe("whole runs on an Add/Remove page", () => {
  const PAGE = `<!doctype html><title>Add/Remove</title><h3>Add/Remove Elements</h3>
<button onclick="addElement()">Add Element</button><div id="elements"></div>
<script>function addElement(){ const b=document.createElement('button'); b.textContent='Delete'; b.onclick=()=>b.remove(); document.getElementById('elements').appendChild(b); }</script>`;
  let browser: Browser;
  let server: Server;
  let origin = "";
  const dirs: string[] = [];
  before(async () => {
    browser = await launch();
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PAGE);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await browser?.close();
    await new Promise<void>((r) => server?.close(() => r()));
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const deletes = (snapshot: string) => (snapshot.match(/button "Delete"/g) ?? []).length;
  const addRef = (snapshot: string) => /\[(e\d+)\] button "Add Element/.exec(snapshot)![1]!;
  const run = async (goal: string, check: Check, presses: number, judge?: () => unknown, until = presses) => {
    const brain: TesterBrain = {
      async plan(): Promise<PlannedStep[]> { return [{ title: "Press Add Element", intent: `Click the "Add Element" button ${presses} times, then check how many Delete buttons appear below it.`, check }]; },
      async decide(i: DecideInput): Promise<Action> { return deletes(i.snapshot) >= until ? ({ type: "done" } as Action) : { type: "click", ref: addRef(i.snapshot) }; },
      ...(judge ? { async judge() { return judge() as never; } } : {}),
    };
    const d = mkdtempSync(join(tmpdir(), "cm-count-"));
    dirs.push(d);
    return (await runTest({ goal, url: `${origin}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
  };
  const enabled: Check = { kind: "element_state", role: "button", name: "Delete", state: "enabled" };
  it("the judge's fails quoting the page is the goal's FAIL", async () => {
    const r = await run(ADD_TWICE, enabled, 2, () => ({ reasoning: "Exactly two Delete buttons, not three.", evidence: ['button "Delete"'], verdict: "fails" }));
    assert.equal(r.verdict, "fail", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.reason ?? "", /quoting the page/);
    assert.ok(r.steps[0]!.evidence);
  });
  it("trap: a vague fails (no quote of the page) stays NOT SURE", async () => {
    const r = await run(ADD_TWICE, enabled, 2, () => ({ reasoning: "Not three.", evidence: [], verdict: "fails" }));
    assert.equal(r.verdict, "not_sure", JSON.stringify(r.steps, null, 1));
  });
  it("an exact count measured passes it", async () => {
    const r = await run(ADD_THRICE, { kind: "element_visible", role: "button", name: "Delete", count: 3 }, 3, () => ({ reasoning: "Three Delete buttons show.", evidence: ['button "Delete"'], verdict: "holds" }));
    assert.equal(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
  });
  it("trap: a count that doesn't match fails, whatever the judge says", async () => {
    const r = await run(ADD_TWICE, { kind: "element_visible", role: "button", name: "Delete", count: 3 }, 2, () => ({ reasoning: "Three show.", evidence: ['button "Delete"'], verdict: "holds" }));
    assert.notEqual(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
  });
  it("live: an actor that presses a third time to make the count hold is stopped, and the count FAILs", async () => {
    const r = await run(ADD_TWICE, { kind: "element_visible", role: "button", name: "Delete", count: 3 }, 2, () => ({ reasoning: "Three show.", evidence: ['button "Delete"'], verdict: "holds" }), 3);
    assert.equal(r.verdict, "fail", JSON.stringify(r.steps, null, 1));
    assert.equal(r.steps[0]!.actions.length, 2);
    assert.match(r.steps[0]!.evidence?.found ?? r.steps[0]!.reason ?? "", /2 buttons named "Delete" are visible/);
  });
  it("trap: a count held against the judge's fails stays NOT SURE, never a pass or a FAIL", async () => {
    const r = await run(ADD_THRICE, { kind: "element_visible", role: "button", name: "Delete", count: 3 }, 3, () => ({ reasoning: "Only two.", evidence: ['button "Delete"'], verdict: "fails" }));
    assert.equal(r.verdict, "not_sure", JSON.stringify(r.steps, null, 1));
  });
});

describe("a step asked for n presses never gets n+1", () => {
  const snap = { refs: new Map([["e5", { role: "button", name: "Add Element" }], ["e6", { role: "button", name: "Delete" }]]) } as never;
  const pressed = (n: number) => Array.from({ length: n }, () => ({ type: "click", target: { role: "button", name: "Add Element" } })) as never[];
  it("stops the press past the asked repeats", () => {
    assert.equal(repeatsDone(2, pressed(2), { type: "click", ref: "e5" }, snap), true);
    assert.equal(repeatsDone(2, pressed(1), { type: "click", ref: "e5" }, snap), false);
  });
  it("trap: another control, another verb, or no repeats asked is left alone", () => {
    assert.equal(repeatsDone(2, pressed(2), { type: "click", ref: "e6" }, snap), false);
    assert.equal(repeatsDone(2, pressed(2), { type: "hover", ref: "e5" }, snap), false);
    assert.equal(repeatsDone(undefined, pressed(5), { type: "click", ref: "e5" }, snap), false);
    assert.equal(repeatsDone(2, pressed(2), { type: "done" }, snap), false);
  });
});

it("TRAP pressing Add then checking a named entry is still a save (only a count claim is just a press)", async () => {
  const { goalAsks } = await import("../packages/scanner/src/tester/intent.ts");
  for (const g of ["Click Add Task and check that Water the plants is listed", "Click Add User, then verify the user Bob appears in the table", "Click Add Product and check the product list shows Widget", "Click the Add button and check a new note is created"]) assert.equal(goalAsks(g).saves, true, g);
  assert.equal(goalAsks("Click Add Element three times and check there are three Delete buttons").saves, false);
});
