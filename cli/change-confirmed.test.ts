// A change the page keeps only in memory, passed by a judged check whose quote is on the
// page's own success line that this run's press brought ("Saved profile for Ada Lovelace", "report.pdf
// renamed to summary.pdf", "Report submitted after review", "saved: <note>" inside a same-site iframe),
// is measured on that line, labelled as seen in this session only. Patterns seen on real sites, rebuilt as small local pages.
// TRAPs: the line was there when the test began, a failure line, a live preview of the typing, a line
// that came with no press, the change word only inside the typed value, a heading that names a kind.
//   node --test cli/change-confirmed.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { changeConfirmations, changeDone, confirmsDone } from "../packages/scanner/src/tester/intent.ts";
import { judgedOutcome } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { confirmedLabel, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("changeDone: a line saying the run's change was made", () => {
  it("change lines naming a value the run gave", () => {
    assert.ok(changeDone("Saved profile for Ada Lovelace", ["Ada Lovelace"]));
    assert.ok(changeDone("report.pdf renamed to summary.pdf", ["summary.pdf"]));
    assert.ok(changeDone('Created "Atlas" on the Pro plan', ["Atlas"]));
    assert.ok(changeDone("saved: Cloudflare iframe", ["Cloudflare iframe"]));
    assert.ok(changeDone("Address added: Cabin 7", ["Cabin 7"]));
  });
  it("a done word said with what it was done after, with nothing typed", () => {
    assert.ok(changeDone("Report submitted after deferred confirmation", []));
    assert.ok(changeDone("Booking confirmed for Friday", []));
    assert.ok(changeDone("Order confirmed", []), "the narrow done lines still count");
  });
  it("TRAP failure, not-yet and needed lines", () => {
    for (const l of ["Could not save profile for Ada Lovelace", "Profile for Ada Lovelace was not saved", "Error: saved profile for Ada Lovelace failed", "Unable to rename report.pdf to summary.pdf", "Ada Lovelace will be saved", "Name is required for Ada Lovelace saved", "Saving profile for Ada Lovelace", "Report submitted before review was cancelled"]) assert.ok(!changeDone(l, ["Ada Lovelace", "summary.pdf"]), l);
  });
  it("TRAP no value the run gave on the line: a heading or label that names a kind of thing", () => {
    for (const l of ["Saved items", "Draft saved", "Recently added", "Updated 3 minutes ago", "Saved addresses"]) assert.ok(!changeDone(l, ["Ada Lovelace"]), l);
    assert.ok(!confirmsDone("Saved items"));
  });
  it("TRAP the change word only inside the typed value, or the value only echoed", () => {
    assert.ok(!changeDone("Preview: Updated notes", ["Updated notes"]));
    assert.ok(!changeDone("Preview: Ada Lovelace", ["Ada Lovelace"]));
    assert.ok(changeDone("Saved profile for Ada Lovelace", ["Ada"]), "a value of 3+ letters counts");
    assert.ok(!changeDone("Saved profile for Al", ["Al"]), "a value too short to be the run's own");
  });
  it("changeConfirmations: only lines the test (or step) began without", () => {
    assert.deepEqual(changeConfirmations("Forms\nSaved profile for Ada Lovelace", "Forms", ["Ada Lovelace"]), ["Saved profile for Ada Lovelace"]);
    assert.deepEqual(changeConfirmations("Forms\nSaved profile for Ada Lovelace", "Forms\nSaved profile for Ada Lovelace", ["Ada Lovelace"]), []);
  });
  it("judgedOutcome takes a quote on such a line as read by machine (confirms)", () => {
    const outline = 'textbox "Full name": Ada Lovelace\nstatus "Save result": Saved profile for Ada Lovelace';
    const out = judgedOutcome({ verdict: "holds", reasoning: "saved", evidence: ["Saved profile for Ada Lovelace"] }, outline, false, { typed: ["Ada Lovelace"], fresh: ["Saved profile for Ada Lovelace"] });
    assert.equal(out.verdict, "holds");
    assert.equal(out.confirms, "Saved profile for Ada Lovelace");
    const thing = judgedOutcome({ verdict: "holds", reasoning: "saved", evidence: ["Save result"] }, outline, false, { typed: ["Ada Lovelace"], fresh: ["Saved profile for Ada Lovelace"] });
    assert.equal(thing.confirms, undefined, "TRAP a quote that doesn't name the change part");
  });
  it("confirmedLabel says it was measured on the page's line, in this session only", () => {
    assert.match(confirmedLabel("Saved profile for Ada Lovelace", "the judge said so"), /measured on the page's own new line "Saved profile for Ada Lovelace".*seen in this session; not reopened.*the judge said so/);
    assert.equal(confirmedLabel(undefined, "the judge said so"), "the judge said so");
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages: every one keeps its change only in memory (no request, nothing stored), and says so in a
// status region (which the reopen proof never counts as the value kept, so it stays unmeasured there).
// A value shown in the page's own text after the press and gone after a reload passes, labelled as gone after a reload.

const FORM = (say: string, extra = "", live = "") => `<!doctype html><title>Forms</title><h1>Profile</h1>${extra}<form id="f"><label>Full name <input id="name"${live}></label><button>Save profile</button></form><output role="status" aria-label="Save result" id="o"></output>
<script>document.getElementById('f').onsubmit = (e) => { e.preventDefault(); const n = document.getElementById('name').value.trim(); ${say} };</script>`;
const PAGES: Record<string, string> = {
  "/profile": FORM(`document.getElementById('o').textContent = n ? 'Saved profile for ' + n : 'Name is required';`),
  // The saved name is added to the page's own text (a row), kept only in memory: measured on the page, seen in this session only.
  "/profile-row": FORM(`const p = document.createElement('p'); p.textContent = 'Saved profile for ' + n; document.body.append(p);`),
  // TRAP: the success line is there from the start (an earlier save); the button does nothing.
  "/profile-old": FORM("", "<p>Saved profile for Ada Lovelace</p>"),
  // TRAP: the save fails, saying so with the typed name.
  "/profile-fail": FORM(`document.getElementById('o').textContent = 'Could not save profile for ' + n;`),
  // TRAP: a live preview of the typing; the save does nothing.
  "/profile-echo": FORM("", "", ` oninput="document.getElementById('o').textContent = 'Preview: ' + this.value"`),
  "/report": `<!doctype html><title>Report</title><h1>Report</h1><button id="b">Submit report</button><p role="status" id="s"></p>
<script>document.getElementById('b').onclick = () => setTimeout(() => { document.getElementById('s').textContent = 'Report submitted after review'; }, 300);</script>`,
  "/frames": `<!doctype html><title>Frames</title><h1>Frames</h1><iframe src="/frames/child" title="Embedded editor" width="400" height="200"></iframe>`,
  "/frames/child": `<!doctype html><title>Editor</title><label>Note <textarea id="n"></textarea></label><button id="b">Save note</button><output role="status" aria-label="Note state" id="o">empty</output>
<script>document.getElementById('b').onclick = () => { document.getElementById('o').textContent = 'saved: ' + document.getElementById('n').value; };</script>`,
};

let browser: Browser;
let site: Server;
let base = "";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-change-"));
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
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(plan: PlannedStep[], moves: Record<number, Move[]>, judge: JudgeAnswer): TesterBrain {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left[input.n]?.shift() ?? { type: "done" };
      return typeof m === "function" ? m(input) : m;
    },
    judge: async () => judge,
  };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name) });
const fill = (role: string, name: string, value: string): Move => (i) => ({ type: "fill", ref: refIn(i.snapshot, role, name), value });
const runOn = (path: string, goal: string, brain: TesterBrain) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 800, goal, brain, noMedia: true, localShop: true });
const why = (r: { steps: { verdict: string; reason?: string; weak?: string; judged?: { reason: string } }[] }) => JSON.stringify(r.steps.map((s) => [s.verdict, s.reason, s.weak, s.judged?.reason]));

const GOAL = 'fill the profile with the name "Ada Lovelace", then save';
const SAVE = step("Fill and save profile", { kind: "judged", claim: "The Save result shows the profile was saved" }, 'Type "Ada Lovelace" into the Full name box, then press the "Save profile" button.');
const FILL_SAVE = { 1: [fill("textbox", "Full name", "Ada Lovelace"), click("button", "Save profile")] };
const holds = (quote: string): JudgeAnswer => ({ verdict: "holds", reasoning: `The page says ${quote}`, evidence: [quote] });

describe("a judged change measured on the page's own new success line", () => {
  it("a profile saved in memory: passed, labelled as measured on the line, seen in this session", async () => {
    const { result } = await runOn("/profile", GOAL, scripted([SAVE], FILL_SAVE, holds("Saved profile for Ada Lovelace")));
    assert.equal(result.verdict, "pass", why(result));
    assert.match(result.steps[0]!.judged?.reason ?? "", /measured on the page's own new line "Saved profile for Ada Lovelace"/, why(result));
  });
  it("a done word said with what it was done after (a report submitted), nothing typed", async () => {
    const s = step("Submit the report", { kind: "judged", claim: "The page shows the report was submitted" }, 'Press "Submit report" and wait for it to be submitted.');
    const { result } = await runOn("/report", "submit the report", scripted([s], { 1: [click("button", "Submit report"), { type: "wait", ms: 800 } as Action] }, holds("Report submitted after review")));
    assert.equal(result.verdict, "pass", why(result));
  });
  it("a note saved inside a same-site frame", async () => {
    const s = step("Write and save the note", { kind: "judged", claim: "The Note state inside the frame shows the note was saved" }, 'In the frame, type "Cloudflare iframe" into the Note box and press "Save note".');
    const { result } = await runOn("/frames", 'write "Cloudflare iframe" in the note editor inside the frame and save the note', scripted([s], { 1: [fill("textbox", "Note", "Cloudflare iframe"), click("button", "Save note")] }, holds("saved: Cloudflare iframe")));
    assert.equal(result.verdict, "pass", why(result));
  });
  it("TRAP the success line was there when the test began: never a pass", async () => {
    const { result } = await runOn("/profile-old", GOAL, scripted([SAVE], FILL_SAVE, holds("Saved profile for Ada Lovelace")));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("TRAP the save failed (the judge wrongly holds on the failure line): never a pass", async () => {
    const { result } = await runOn("/profile-fail", GOAL, scripted([SAVE], FILL_SAVE, holds("Could not save profile for Ada Lovelace")));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  // Wave 2 (reload-note.ts): a typed value echoed on screen, with nothing sent and gone after a fresh load, is not a save.
  // Wave 2, change 5: this goal says save, and a page that keeps nothing anywhere didn't keep it, so the change seen only
  // on screen never passes it; the report says to turn the reopen check off for a demo.
  it("TRAP the typed value shown in the page's own text after the press, on a page that keeps nothing (an echo), on a goal that says save: NOT SURE, said so", async () => {
    const { result } = await runOn("/profile-row", GOAL, scripted([SAVE], FILL_SAVE, holds("Saved profile for Ada Lovelace")));
    assert.equal(result.verdict, "not_sure", why(result));
    assert.match(result.steps[0]!.reason ?? "", /echoed on screen is not a save/, why(result));
    assert.match(result.steps[0]!.reason ?? "", /keep the change only on screen.*turn the reopen check off/, why(result));
    assert.equal(result.proof?.status, "failed", "the reload still didn't find it");
  });
  it("TRAP a live preview of the typing (the judge holds on it): never a pass", async () => {
    const { result } = await runOn("/profile-echo", GOAL, scripted([SAVE], FILL_SAVE, holds("Preview: Ada Lovelace")));
    assert.notEqual(result.verdict, "pass", why(result));
  });
});
