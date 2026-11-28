// Guards and judge, each with a trap so none makes a wrong PASS
// more likely. Our own small local pages only.
//   - The named-control guard counts every control seen or used in the run so far, and a menu named in
//     the goal counts as opened when an item of it the goal also names was used.
//   - A judge that quoted only the typed value, where the browser measured that value newly shown
//     outside any box after the press on a page that keeps it only on screen: measured, labelled.
//   - A rename with nothing typed ("rename report.pdf to summary.pdf"): the goal's new name is looked for.
//   - A goal that only asks to see a refusal keeps nothing: no reload proof; its judged pass must rest on
//     a refusal line this run's press newly brought to the page.
//   node --test cli/run-guards.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { expectsRefusal, newPageQuote, refusalOnlyGoal } from "../packages/scanner/src/tester/judge.ts";
import { PAGE_ONLY_SEEN, proofPlan, renameTarget, type ProofAct } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { keepSeenNamed, namedControlMissing, refusalMeasured, runTest, typedEchoOnly } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("named-control guard across the run", () => {
  const goal = "find Redeem voucher under the Account menu and redeem the voucher";
  const step2 = "Choose Redeem voucher With the Account submenu open, click the Redeem voucher entry";
  it("a menu hovered in the step before counts (the run's controls so far)", () => {
    const runSeen = keepSeenNamed([], [{ role: "item", name: "Account" }, { role: "item", name: "Billing ›" }]);
    assert.equal(namedControlMissing(goal, step2, [...runSeen, { role: "item", name: "Redeem voucher" }]), undefined);
  });
  it("a menu counts as opened when an item of it the goal names was used", () => {
    const used = [{ role: "item", name: "Redeem voucher" }];
    assert.equal(namedControlMissing(goal, step2, used, used), undefined);
  });
  it("TRAP no look, no earlier step and no used item of the menu: still names it", () => {
    assert.equal(namedControlMissing(goal, step2, [{ role: "item", name: "Billing ›" }])?.name, "Account");
    // a used item the goal doesn't name proves nothing of the menu
    assert.equal(namedControlMissing(goal, step2, [{ role: "item", name: "Settings" }], [{ role: "item", name: "Settings" }])?.name, "Account");
    // a button (not a menu) is never vouched for by a menu item
    assert.equal(namedControlMissing("archive it using the Archive button", "Press the Archive button", [{ role: "checkbox", name: "Done" }], [{ role: "menuitem", name: "archive it" }])?.name, "Archive");
  });
  it("keepSeenNamed keeps each control once and drops nameless ones", () => {
    const one = keepSeenNamed([{ role: "item", name: "Account" }], [{ role: "item", name: "Account" }, { role: "button" }, { role: "button", name: "Go" }]);
    assert.deepEqual(one, [{ role: "item", name: "Account" }, { role: "button", name: "Go" }]);
  });
});

describe("a rename's new name from the goal", () => {
  it("renameTarget", () => {
    assert.equal(renameTarget("rename report.pdf to summary.pdf; its menu opens on right-click"), "summary.pdf");
    assert.equal(renameTarget("rename the file report.pdf to summary.pdf in the file manager"), "summary.pdf");
    assert.equal(renameTarget('rename the board to "Q3 plan"'), "Q3 plan");
    assert.equal(renameTarget("rename it to the new name"), undefined);
    assert.equal(renameTarget("open the settings and go to the profile"), undefined);
  });
  it("proofPlan looks for it when nothing was typed", () => {
    const acts: ProofAct[] = [{ seq: 0, type: "click", role: "listitem", name: "report.pdf" }, { seq: 1, type: "click", role: "menuitem", name: "Rename" }];
    assert.deepEqual(proofPlan("rename report.pdf to summary.pdf; its menu opens on right-click", acts), { kind: "persists", values: ["summary.pdf"], since: 1, press: 1, from: "goal" });
  });
});

describe("refusal goals", () => {
  it("expectsRefusal and refusalOnlyGoal", () => {
    const g = "submit the form in the nested shadow roots with a wrong access code and check the page refuses it";
    assert.ok(expectsRefusal(g));
    assert.ok(refusalOnlyGoal(g));
    assert.ok(refusalOnlyGoal("enter an invalid email and verify it is rejected"));
  });
  it("TRAP a goal that also saves, or says it must not be refused, or fixes an error, isn't refusal-only", () => {
    assert.ok(!refusalOnlyGoal("save the profile, then check a wrong password is refused"));
    assert.ok(!expectsRefusal("submit the code and check it isn't rejected"));
    assert.ok(!expectsRefusal("fix the error and submit the form"));
    assert.ok(!refusalOnlyGoal("add a todo named Milk"));
  });
  it("newPageQuote takes a new refusal line said in the goal's own words", () => {
    const holds: JudgeAnswer = { verdict: "holds", reasoning: "refused", evidence: ["Wrong access code"] };
    const goal = "submit the form with a wrong access code and check the page refuses it";
    assert.equal(newPageQuote(holds, { now: "Access code\nWrong access code", before: "Access code", typed: ["WRONG-00"], goal }), "Wrong access code");
    // TRAP: there before the press
    assert.equal(newPageQuote(holds, { now: "Wrong access code", before: "Wrong access code", goal }), undefined);
    // TRAP: not a refusal goal: only the goal's words
    assert.equal(newPageQuote(holds, { now: "Wrong access code", before: "", goal: "type a wrong access code" }), undefined);
  });
  it("refusalMeasured", () => {
    assert.ok(refusalMeasured([{ judged: {} }], new Map([[0, "Wrong access code"]])));
    assert.ok(!refusalMeasured([{ judged: {} }], new Map([[0, "Access granted"]])));
    assert.ok(!refusalMeasured([{ judged: {} }], new Map()));
    assert.ok(refusalMeasured([{}], new Map()));
  });
  it("typedEchoOnly", () => {
    assert.ok(typedEchoOnly('the AI judge quoted only words the test typed itself ("summary.pdf")'));
    assert.ok(!typedEchoOnly("the AI judge wasn't sure"));
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages, each keeping its change only in memory.

const PAGES: Record<string, string> = {
  "/files": `<!doctype html><title>Files</title><h1>My Files</h1><ul><li>notes.txt</li><li id="r"><span>report.pdf</span> <button id="ren">Rename</button></li></ul><p id="pv"></p>
<script>const bug = location.search.includes('preview');
document.getElementById('ren').onclick = () => { const li = document.getElementById('r'); li.innerHTML = '<input aria-label="New file name" value="report.pdf"> <button id="sv">Save</button>';
  const inp = li.querySelector('input'); if (bug) inp.oninput = () => { document.getElementById('pv').textContent = inp.value; };
  document.getElementById('sv').onclick = () => { if (!bug) li.textContent = inp.value; }; };</script>`,
  "/inv": `<!doctype html><title>Inventory</title><h1>Inventory</h1><p>Try it: rename report.pdf to summary.pdf</p><ul><li><span id="nm">report.pdf</span> <button id="ren">Rename</button></li><li>notes.txt</li></ul><output aria-label="File state" id="st">no menu open</output>
<script>document.getElementById('ren').onclick = () => { if (location.search.includes('bug')) return; document.getElementById('nm').textContent = 'summary.pdf'; document.getElementById('st').textContent = 'report.pdf renamed to summary.pdf'; };</script>`,
  "/code": `<!doctype html><title>Code</title><h1>Access</h1><p>Enter your access code.</p><label>Access code <input id="c"></label> <button id="b">Submit</button><p id="m"></p>
<script>document.getElementById('b').onclick = () => { document.getElementById('m').textContent = location.search.includes('bug') ? 'Access granted' : 'Wrong access code'; };</script>`,
};

let browser: Browser;
let site: Server;
let base = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  site = createServer((q, res) => {
    const page = PAGES[(q.url ?? "/").split("?")[0]!];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    res.end(page ?? "no");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise((ok) => site?.close(ok));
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
async function go(path: string, goal: string, steps: PlannedStep[], moves: Move[], judge: JudgeAnswer) {
  const left = [...moves];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      return (left.shift() ?? done)(i);
    },
    judge: async () => judge,
  };
  const d = mkdtempSync(join(tmpdir(), "cm-run-guards-"));
  dirs.push(d);
  return runTest({ goal, url: `${base}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, localShop: true, on: () => {} });
}
const dump = (x: { result: unknown }) => JSON.stringify(x.result, null, 1).slice(0, 4000);
const LABEL = new RegExp(reEsc(PAGE_ONLY_SEEN));

const OPEN: PlannedStep = { title: "Open rename for report.pdf", intent: "Press Rename next to report.pdf.", check: { kind: "element_visible", role: "textbox", name: "New file name" } };
const RENAME: PlannedStep = { title: "Rename to summary.pdf", intent: "Replace the name in the New file name box with summary.pdf and press Save.", check: { kind: "judged", claim: "The files list shows summary.pdf in place of report.pdf" } };
const renameMoves: Move[] = [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Rename") }), (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New file name"), value: "summary.pdf" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save") }), done];
const echo: JudgeAnswer = { verdict: "holds", reasoning: "the list shows summary.pdf", evidence: ["summary.pdf"] };

const MENU: PlannedStep = { title: "Rename report.pdf", intent: "Press Rename beside report.pdf.", check: { kind: "judged", claim: "The list shows summary.pdf in place of report.pdf" } };
const menuMoves: Move[] = [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Rename") }), done];

const WRONG: PlannedStep = { title: "Submit a wrong access code", intent: 'Type "WRONG-00" into the Access code box and press Submit.', check: { kind: "judged", claim: "The page shows the access code was refused" } };
const wrongMoves: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Access code"), value: "WRONG-00" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Submit") }), done];
const REFUSE_GOAL = "submit the form with a wrong access code and check the page refuses it";

describe("guards and judge, run on local pages", () => {
  // Wave 2 (reload-note.ts): a typed value echoed on screen, with nothing sent and gone after a fresh load, is not a save.
  it("TRAP the typed name newly shown outside any box after Save, nothing sent (an echo): NOT SURE, said so", async () => {
    const x = await go("/files", "rename the file report.pdf to summary.pdf", [OPEN, RENAME], renameMoves, echo);
    assert.equal(x.result.verdict, "not_sure", dump(x));
    assert.match(x.result.steps.at(-1)!.reason ?? "", /echoed on screen is not a save/, dump(x));
  });
  it("13 TRAP a live preview echoes the typing and Save does nothing: not a pass", async () => {
    const x = await go("/files?preview", "rename the file report.pdf to summary.pdf", [OPEN, RENAME], renameMoves, echo);
    assert.notEqual(x.result.verdict, "pass", dump(x));
  });
  it("a rename with nothing typed, the goal's new name newly shown: PASS, labelled", async () => {
    const x = await go("/inv", "rename report.pdf to summary.pdf; its menu opens on a click", [MENU], menuMoves, echo);
    assert.equal(x.result.verdict, "pass", dump(x));
    assert.match(x.result.steps.at(-1)!.reason ?? "", LABEL, dump(x));
  });
  it("53 TRAP the rename did nothing (the name only in the page's own hint): not a pass", async () => {
    const x = await go("/inv?bug", "rename report.pdf to summary.pdf; its menu opens on a click", [MENU], menuMoves, { verdict: "holds", reasoning: "it says so", evidence: ["Try it: rename report.pdf to summary.pdf"] });
    assert.notEqual(x.result.verdict, "pass", dump(x));
  });
  it("a refusal line the press brought: PASS with no reload proof asked", async () => {
    const x = await go("/code", REFUSE_GOAL, [WRONG], wrongMoves, { verdict: "holds", reasoning: "the page says Wrong access code", evidence: ["Wrong access code"] });
    assert.equal(x.result.verdict, "pass", dump(x));
  });
  it("56 TRAP the site let the wrong code in; the judge quotes an old line: NOT SURE", async () => {
    const x = await go("/code?bug", REFUSE_GOAL, [WRONG], wrongMoves, { verdict: "holds", reasoning: "it asks for a code", evidence: ["Enter your access code."] });
    assert.equal(x.result.verdict, "not_sure", dump(x));
  });
  it("56 TRAP the judge quotes a new line that isn't a refusal: NOT SURE", async () => {
    const x = await go("/code?bug", REFUSE_GOAL, [WRONG], wrongMoves, { verdict: "holds", reasoning: "a message showed", evidence: ["Access granted"] });
    assert.equal(x.result.verdict, "not_sure", dump(x));
  });
});
