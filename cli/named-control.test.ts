// The goal names the control to use ("archive it using the Archive button"), but the page has none:
// the test must not pass by using another control that happens to make the step's check hold (ticking
// the todo done makes "0 remaining" show). Our own small local page.
//   node --test cli/named-control.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { namedControlMissing, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("namedControlMissing", () => {
  const seen = [{ role: "checkbox", name: "Groceries" }, { role: "button", name: "Delete Groceries" }, { role: "tab", name: "Done" }];
  it("names a capitalised control the goal and step ask for that the page never showed", () => {
    assert.equal(namedControlMissing('Add a todo, then archive it using the Archive button.', "Press the Archive button on the row", seen)?.name, "Archive");
  });
  it("names a quoted control too", () => {
    assert.equal(namedControlMissing('press the "Send now" button', 'Press "Send now"', seen)?.name, "Send now");
  });
  it("is quiet when a control by that name was seen (any part of its name)", () => {
    assert.equal(namedControlMissing("archive it using the Archive button", "Press Archive", [...seen, { role: "button", name: "Archive Groceries" }]), undefined);
  });
  it("is quiet for a lowercase description, not a label", () => {
    assert.equal(namedControlMissing("archive it using the archive button", "Press the archive button", seen), undefined);
  });
  it("is quiet when this step doesn't ask for it (another step does)", () => {
    assert.equal(namedControlMissing("add Groceries, then archive it using the Archive button", "Type Groceries and press Add", seen), undefined);
  });
});

const TODOS = (withArchive: boolean) => `<!doctype html><title>Todos</title><h1>Todos</h1>
<label>New todo <input id="t"></label><button id="add">Add</button><p id="left">0 remaining</p><ul id="l"></ul>
<script>
const l = document.getElementById('l'), left = document.getElementById('left');
const count = () => { left.textContent = [...l.querySelectorAll('input')].filter((c) => !c.checked && !c.closest('li').hidden).length + ' remaining'; };
document.getElementById('add').onclick = () => {
  const v = document.getElementById('t').value; const li = document.createElement('li');
  li.innerHTML = '<label><input type="checkbox"> ' + v + '</label> <button>Delete ' + v + '</button>' + (${withArchive} ? ' <button class="ar">Archive ' + v + '</button>' : '');
  li.querySelector('input').onchange = count;
  const ar = li.querySelector('.ar'); if (ar) ar.onclick = () => { li.hidden = true; count(); };
  l.appendChild(li); count();
};
</script>`;
let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(TODOS(req.url === "/with"));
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

const GOAL = 'Add a todo named "Groceries", then archive it using the Archive button.';
const PLAN: PlannedStep[] = [
  { title: "Add the Groceries todo", intent: 'Type "Groceries" into the New todo box and press Add.', check: { kind: "text_visible", text: "1 remaining" } },
  { title: "Archive the Groceries todo", intent: 'Press the Archive button on the "Groceries" row to archive it.', check: { kind: "text_visible", text: "0 remaining" } },
];
const go = async (path: string, second: (i: DecideInput) => Action) => {
  const moves: ((i: DecideInput) => Action)[] = [
    (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New todo"), value: "Groceries" }),
    (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add") }),
    () => ({ type: "done" }) as Action,
    second,
    () => ({ type: "done" }) as Action,
  ];
  const brain: TesterBrain = { async plan() { return PLAN; }, async decide(i) { return moves.shift()!(i); } };
  const d = mkdtempSync(join(tmpdir(), "cm-named-"));
  dirs.push(d);
  return (await runTest({ goal: GOAL, url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
};

describe("a goal that names a control the page doesn't have", () => {
  it("ticking the box instead of the missing Archive button is a FAIL that says so", async () => {
    const r = await go("/", (i) => ({ type: "click", ref: refOf(i.snapshot, "checkbox", "Groceries") }));
    const s2 = r.steps[1]!;
    assert.equal(s2.verdict, "failed", JSON.stringify(r.steps, null, 1));
    assert.match(s2.reason ?? "", /"Archive" button, but there was no control by that name/);
    assert.notEqual(r.verdict, "pass");
  });
  it("the same goal on a page with an Archive button passes as before", async () => {
    const r = await go("/with", (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Archive Groceries") }));
    assert.equal(r.steps[1]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
});
