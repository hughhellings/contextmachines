// Kept in the browser only: a demo app that keeps its data in local storage, IndexedDB or session storage
// (a TodoMVC) passes when a plain reload in the run's own browser shows the change, labelled "kept in this
// browser (it's stored in the browser, not on a server)". A goal that only sets or picks something and
// looks at the result (never "add", "save", "keep", "change"...) on a page that sent no save anywhere is
// decided by its steps' own measured checks, labelled so.
// TRAPS: a save sent to a server that a fresh load shows gone is never a PASS, even when the browser's
// session storage would redraw it; a page that keeps only a counter in storage (not the row) stays NOT SURE;
// a view goal on a page that sends a write, and a goal that says "save", keep their proof.
//   node --test cli/browser-kept.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { BROWSER_KEPT, keptByReload, savePressed, saysKeep, sentNothing, SET_ONLY_SEEN, setOnlyGoal, VIEW_ONLY_SEEN, viewOnlyGoal, type PageOnlyFacts, type ProofAct } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const quiet: PageOnlyFacts = { writes: 0, navs: 0, talks: [], sockets: [], storageChanged: true, endSaid: "", files: [] };

describe("kept in the browser (pure)", () => {
  it("sentNothing: any write, page load, fetch or socket says the page may keep it on a server", () => {
    assert.ok(sentNothing(quiet));
    for (const f of [{ writes: 1 }, { navs: 1 }, { talks: ["http://x/api"] }, { talksFull: true }, { sockets: ["ws://x"] }]) assert.ok(!sentNothing({ ...quiet, ...f }), JSON.stringify(f));
  });
  it("keptByReload: every value shows more often than before the change", () => {
    assert.ok(keptByReload(["pears"], new Map([["pears", 0]]), { pears: 1 }));
    assert.ok(!keptByReload(["pears", "apples"], new Map(), { pears: 1, apples: 0 }), "every value");
    assert.ok(!keptByReload(["pears"], new Map([["pears", 1]]), { pears: 1 }), "TRAP: as often as before");
    assert.ok(!keptByReload(["pears"], undefined, { pears: 3 }), "TRAP: nothing read before");
    assert.ok(!keptByReload([], new Map(), {}), "nothing to look for");
  });
  it("viewOnlyGoal: only a goal that looks, picks or finds and checks; never one that sets, adds, saves, keeps or changes a record", () => {
    for (const g of ["Select 15 March 2025 in the Select Date picker and check it shows 03/15/2025", "Pick Large in the Size list and check the price shows $12", "Open the Active filter and check only pears is listed", "Choose dark in the theme picker and check the page turns dark"]) assert.ok(viewOnlyGoal(g), g);
    for (const g of ["Set the Select Date field to 15 March 2025 and check it shows 03/15/2025", "Add todos apples and pears and check only pears is listed", "Set the date to 15 March 2025 and save it", "Set the timezone to UTC+2 and check it is kept after a reload", "Change my display name to Bob and check the header shows Bob", "Delete the Cabin 7 address", "Turn on dark mode", "Set up two-factor sign-in", "Mark apples completed and check it is crossed out", "Rename the board to Atlas", "search for trail mix and add Trail Mix 500 g to the cart"]) assert.ok(!viewOnlyGoal(g), g);
    assert.ok(saysKeep("check it persists") && saysKeep("still there after a refresh") && !saysKeep("check it shows 03/15/2025"));
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
let posts = 0;
/** The same server by another name (localhost, not 127.0.0.1): another site, as an ad host is to a page. */
let awayOrigin = "";
let cfgReads = 0;

/**
 * A list that adds a row on screen. "local": keeps the rows in local storage and draws them from it on
 * load; "session": the same in session storage; "server-session": POSTs the row to a server that keeps
 * nothing, and caches it in session storage, drawn on load; "count": keeps only a counter in local storage.
 */
const list = (mode: string) => `<!doctype html><html><head><title>Addresses</title></head><body><main>
<h1>Saved addresses</h1><ul id="list"><li>Home 12 Rosewood Lane</li></ul>
<input placeholder="Label" id="label"> <button id="add">Add address</button>
<script>
const ul = document.getElementById('list');
const store = ${mode === "local" || mode === "count" ? "localStorage" : "sessionStorage"};
const draw = (t) => { const li = document.createElement('li'); li.textContent = t; ul.append(li); };
${mode === "count" ? "" : "for (const t of JSON.parse(store.getItem('rows') || '[]')) draw(t);"}
document.getElementById('add').addEventListener('click', () => {
  const v = document.getElementById('label').value.trim(); if (!v) return;
  draw(v);
  ${mode === "count" ? "store.setItem('n', String(ul.children.length));" : "const rows = JSON.parse(store.getItem('rows') || '[]'); rows.push(v); store.setItem('rows', JSON.stringify(rows));"}
  ${mode === "server-session" ? "fetch('/api/save', { method: 'POST', body: v });" : ""}
  document.getElementById('label').value = '';
});
</script></main></body></html>`;

/**
 * A date field whose calendar opens on a click (its month list and days exist only while it is open);
 * picking a month and a day sets the field (the calendar stays open, showing the month). "post" also sends the pick to the server.
 * Nothing is kept anywhere.
 */
const datePage = (mode: string) => `<!doctype html><html><head><title>Date</title></head><body><main>
<h1>Date picker</h1><label for="d">Select Date</label> <input id="d" value="11/23/2026"><div id="cal"></div>${mode === "btn" || mode === "adbtn" ? '<button id="save" type="button">Save</button>' : ""}
<script>
${/^ad/.test(mode) ? `fetch('${mode === "adown" ? "" : awayOrigin}/cfg/getconfig?sv=200&tid=gpt&st=env').catch(() => {});` : ""}
const cal = document.getElementById('cal');
let month = '11';
document.getElementById('d').addEventListener('click', () => {
  cal.innerHTML = '<label for="m">Month</label> <select id="m"><option value="11">November</option><option value="03">March</option></select> <p id="head">November 2026</p> <button id="day" aria-label="Choose Saturday, March 15th, 2025">15</button>';
  document.getElementById('m').addEventListener('change', (e) => { month = e.target.value; document.getElementById('head').textContent = e.target.selectedOptions[0].textContent + ' 2025'; });
  document.getElementById('day').addEventListener('click', () => {
    document.getElementById('d').value = month + '/15/2025';
    ${mode === "post" ? "fetch('/api/pick', { method: 'POST', body: month });" : ""}
    ${mode === "adpick" ? `fetch('${awayOrigin}/cfg/pick?date=' + encodeURIComponent(document.getElementById('d').value)).catch(() => {});` : ""}
  });
});
</script></main></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname.startsWith("/cfg/")) {
      cfgReads++;
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
      return res.end('{"cfg":1}');
    }
    if (u.pathname.startsWith("/api/")) {
      posts++;
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('{"ok":true}');
    }
    const [, kind, mode = ""] = u.pathname.split("/");
    res.writeHead(200, { "content-type": "text/html" });
    res.end(kind === "date" ? datePage(mode) : list(mode));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  awayOrigin = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${reEsc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
type Move = (i: DecideInput) => Action;
const done: Move = () => ({ type: "done" }) as Action;

async function go(path: string, goal: string, steps: PlannedStep[], moves: Move[]) {
  const left = [...moves];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      return (left.shift() ?? done)(i);
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-browser-kept-"));
  dirs.push(d);
  return runTest({ goal, url: `${origin}/${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
}
const dump = (r: { result: unknown }) => JSON.stringify(r.result, null, 1).slice(0, 4000);
const KEPT = new RegExp(reEsc(BROWSER_KEPT));

const ADD: PlannedStep = { title: "Add the Cabin 7 address", intent: 'Type "Cabin 7" into Label and press Add address.', check: { kind: "text_visible", text: "Cabin 7" } };
const addMoves: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Label"), value: "Cabin 7" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add address") }), done];
const ADD_GOAL = 'add a new address labelled "Cabin 7"';

describe("a change the browser keeps, run", () => {
  it("kept in local storage, drawn on load: PASS, labelled kept in this browser", async () => {
    const r = await go("list/local", ADD_GOAL, [ADD], addMoves);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.equal(r.result.proof?.status, "held", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", KEPT, dump(r));
  });

  it("kept in session storage (a fresh browser can't carry it), a plain reload shows it: PASS, labelled kept in this browser", async () => {
    const r = await go("list/session", ADD_GOAL, [ADD], addMoves);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.equal(r.result.proof?.status, "held", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", KEPT, dump(r));
  });

  it("TRAP a save sent to a server that keeps nothing, redrawn from session storage on reload: never a PASS", async () => {
    posts = 0;
    const r = await go("list/server-session", ADD_GOAL, [ADD], addMoves);
    assert.ok(posts >= 1, "the page sent its save");
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), KEPT);
  });

  it("TRAP only a counter kept in storage, the row gone on reload: NOT SURE", async () => {
    const r = await go("list/count", ADD_GOAL, [ADD], addMoves);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), KEPT);
  });
});

const PICK: PlannedStep = { title: "Pick March", intent: "Open the Select Date calendar, choose March in the Month list, then day 15.", check: { kind: "field_value", role: "textbox", name: "Select Date", value: "03/15/2025" } };
/** The planner's wording that makes the run prove a write (a "submit"), with a goal that only picks and looks. */
const PICK_SUBMIT: PlannedStep = { ...PICK, intent: `${PICK.intent} Submit the pick.` };
const pickMoves: Move[] = [(i) => ({ type: "click", ref: refOf(i.snapshot, "textbox", "Select Date") }), (i) => ({ type: "select", ref: refOf(i.snapshot, "combobox", "Month"), value: "March" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Choose Saturday, March 15th, 2025") }), done];

describe("a goal that only sets something and looks, run", () => {
  it("nothing sent anywhere, the field measured: PASS on the step's own check, labelled so", async () => {
    const r = await go("date/plain", "Select 15 March 2025 in the Select Date picker and check it shows 03/15/2025", [PICK_SUBMIT], pickMoves);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.equal(r.result.proof?.status, "failed", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", new RegExp(reEsc(VIEW_ONLY_SEEN)), dump(r));
  });

  it("TRAP the same goal on a page that sends the pick to a server a fresh load shows gone: not a PASS", async () => {
    const r = await go("date/post", "Select 15 March 2025 in the Select Date picker and check it shows 03/15/2025", [PICK_SUBMIT], pickMoves);
    assert.equal(r.result.proof?.status, "failed", dump(r));
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), new RegExp(reEsc(VIEW_ONLY_SEEN)));
  });

  it("TRAP a goal that says save: the proof stands, never the view-only label", async () => {
    const r = await go("date/plain", "Set the Select Date field to 15 March 2025 and save it", [PICK], pickMoves);
    assert.doesNotMatch(JSON.stringify(r.result.steps), new RegExp(reEsc(VIEW_ONLY_SEEN)));
    assert.equal(r.result.proof?.status, "failed", dump(r));
    assert.notEqual(r.result.verdict, "pass", dump(r));
  });
});

// "Set the Select Date field to … and check it shows …" names no save, submit or keep, and no save
// was pressed: the field's measured value is the outcome, not a fresh-load proof of a save.
const SET_GOAL = "Set the Select Date field to 15 March 2025 and check it shows 03/15/2025";

describe("a goal that only sets a field's value and looks at it (pure)", () => {
  it("setOnlyGoal: a set … to clause and looks or checks only; never one that saves, keeps, adds, submits or changes a record", () => {
    for (const g of [SET_GOAL, "Set the timezone field to UTC+2 and check it shows UTC+2", "Set the slider to 40 then verify the value reads 40"]) assert.ok(setOnlyGoal(g), g);
    for (const g of ["Change your display name to Ada and save, then check it shows Ada", "Set the date to 15 March 2025 and save it", "Set the timezone to UTC+2 and check it is kept after a reload", "Set your name to Ada and submit the form", "Set up two-factor sign-in", "Add todos apples and pears and check only pears is listed", "Set the name to Ada and add a contact", "Select 15 March 2025 in the picker and check it shows 03/15/2025", "Set the price to 5 and delete the old one"]) assert.ok(!setOnlyGoal(g), g);
  });
  it("savePressed: a save-like control or Enter; a choice in a list (a day's cell) never", () => {
    assert.ok(!savePressed([{ seq: 1, type: "click", role: "gridcell", name: "Choose Saturday, March 15th, 2025" }, { seq: 2, type: "select", role: "combobox", name: "Month", value: "March" }, { seq: 3, type: "click", role: "textbox", name: "Select Date" }] as ProofAct[]));
    assert.ok(savePressed([{ seq: 1, type: "click", role: "button", name: "Save" }] as ProofAct[]), "TRAP: Save pressed");
    assert.ok(savePressed([{ seq: 1, type: "press", key: "Enter" }] as ProofAct[]), "TRAP: Enter pressed");
    assert.ok(savePressed([{ seq: 1, type: "click", role: "button", name: "Apply" }] as ProofAct[]), "TRAP: Apply pressed");
  });
});

describe("a goal that only sets a field's value and looks at it, run", () => {
  const SET: PlannedStep = { ...PICK, title: "Set the date" };
  it("nothing pressed that saves, nothing sent: PASS on the field's own measured value, labelled so", async () => {
    const r = await go("date/plain", SET_GOAL, [SET], pickMoves);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.equal(r.result.proof?.status, "failed", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", new RegExp(reEsc(SET_ONLY_SEEN)), dump(r));
  });

  it("TRAP the same goal on a page that sends the pick to a server a fresh load shows gone: not a PASS", async () => {
    const r = await go("date/post", SET_GOAL, [SET], pickMoves);
    assert.equal(r.result.proof?.status, "failed", dump(r));
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), new RegExp(reEsc(SET_ONLY_SEEN)));
  });

  it("TRAP the same goal, but the run pressed Save: the proof stands, not a PASS", async () => {
    // Pressed before the day: the field's check holds on the day's click and ends the step there.
    const withSave: Move[] = [pickMoves[0]!, pickMoves[1]!, (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save") }), pickMoves[2]!, done];
    const r = await go("date/btn", SET_GOAL, [SET], withSave);
    assert.equal(r.result.proof?.status, "failed", dump(r));
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), new RegExp(reEsc(SET_ONLY_SEEN)));
  });

  it("TRAP the same goal on a page with a Save button never pressed: not a PASS", async () => {
    const r = await go("date/btn", SET_GOAL, [SET], pickMoves);
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), new RegExp(reEsc(SET_ONLY_SEEN)));
  });

  // Case-13 shape: the page reads another site's config as it loads (an ad script), carrying nothing the run gave.
  const SET_ONLY = new RegExp(reEsc(SET_ONLY_SEEN));
  it("a load-time read to another site, carrying nothing the run gave: PASS on the field's own measured value, labelled so", async () => {
    cfgReads = 0;
    const r = await go("date/adplain", SET_GOAL, [SET], pickMoves);
    assert.ok(cfgReads >= 1, "the page made its read");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", SET_ONLY, dump(r));
  });
  it("TRAP the same read on the page's own site: not a PASS", async () => {
    cfgReads = 0;
    const r = await go("date/adown", SET_GOAL, [SET], pickMoves);
    assert.ok(cfgReads >= 1, "the page made its read");
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), SET_ONLY);
  });
  it("TRAP the same read to another site, with a Save button shown: not a PASS", async () => {
    const r = await go("date/adbtn", SET_GOAL, [SET], pickMoves);
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), SET_ONLY);
  });
  it("TRAP the pick sends the date to another site in a read's address: not a PASS", async () => {
    cfgReads = 0;
    const r = await go("date/adpick", SET_GOAL, [SET], pickMoves);
    assert.ok(cfgReads >= 2, "the pick made its read");
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), SET_ONLY);
  });
  it("TRAP the field ends with another date, on the page with the outside read: FAIL, never PASS", async () => {
    const wrong: Move[] = [pickMoves[0]!, (i) => ({ type: "select", ref: refOf(i.snapshot, "combobox", "Month"), value: "November" }), pickMoves[2]!, done];
    const r = await go("date/adplain", SET_GOAL, [SET], wrong);
    assert.equal(r.result.verdict, "fail", dump(r));
  });

  it("TRAP 'change … and save, then check it shows': the proof stands, never the set-only label", async () => {
    const r = await go("date/plain", "Change the Select Date field to 15 March 2025 and save, then check it shows 03/15/2025", [SET], pickMoves);
    assert.doesNotMatch(JSON.stringify(r.result.steps), new RegExp(reEsc(SET_ONLY_SEEN)));
    assert.notEqual(r.result.verdict, "pass", dump(r));
  });
});
