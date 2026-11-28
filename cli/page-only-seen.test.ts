// The product's rule: on a page that keeps the change only on screen (it sent nothing to
// any server, fetches from none, keeps no socket and stores nothing in the browser), a change the browser
// measured on the page itself after the press counts: the run PASSES, labelled "seen in this session; this
// page keeps it only on screen, so it's gone after a reload". Measured: the new name or row shows, the
// deleted row is gone (exactly one fewer), the picked item is named on a new change line ("Added X to the
// cart"), the given files are listed. A judged pass counts when the judge quoted the page's own words that
// appeared after the press and that the test didn't type.
// TRAPs: a save sent to a server whose reload shows it gone; a "deleted" toast with the row still there; a
// failure line naming the value; a live preview of the typing; words already there before the press; words
// the test typed; a quote of only the goal's own words.
//   node --test cli/page-only-seen.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { saysNotDone } from "../packages/scanner/src/tester/intent.ts";
import { newPageQuote } from "../packages/scanner/src/tester/judge.ts";
import { PAGE_ONLY_SEEN, pageOnlySeen, type PageOnlyFacts, type ProofAct, type ProofPlan, type Reading, type WriteProof } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const quiet = (endSaid: string, lines: string[]): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid, files: [], lines });
const failed: WriteProof = { status: "failed", kind: "persists", why: "a fresh load shows it nowhere", pageOnly: {} };
const r = (seq: number, said: string): Reading => ({ seq, url: "u", text: said, said });

describe("pageOnlySeen (pure)", () => {
  const addPlan: ProofPlan = { kind: "persists", values: ["Cabin 7"], since: 0, press: 1, from: "typed" };
  const addActs: ProofAct[] = [{ seq: 0, type: "fill", role: "textbox", name: "Label", value: "Cabin 7" }, { seq: 1, type: "click", role: "button", name: "Add address" }];
  it("a new row shown after the press: measured", () => {
    const seen = pageOnlySeen(failed, { plan: addPlan, facts: quiet("home 12 rosewood lane cabin 7", ["home 12 rosewood lane", "cabin 7"]), readings: [r(0, "home 12 rosewood lane"), r(1, "home 12 rosewood lane")], acts: addActs });
    assert.match(seen ?? "", /"Cabin 7" newly showed/);
  });
  it("a pick named on a new change line (shown as often as before): measured", () => {
    const plan: ProofPlan = { kind: "persists", values: ["Trail Mix 500 g"], since: 0, press: 1, from: "typed" };
    const acts: ProofAct[] = [{ seq: 0, type: "fill", role: "combobox", name: "Search snacks", value: "trail mix" }, { seq: 1, type: "click", role: "option", name: "Trail Mix 500 g" }];
    const seen = pageOnlySeen(failed, { plan, facts: quiet("added trail mix 500 g to the cart", ["added trail mix 500 g to the cart"]), readings: [r(0, ""), r(1, "trail mix 500 g trail mix 1 kg")], acts });
    assert.match(seen ?? "", /it said "added trail mix 500 g to the cart"/);
  });
  it("TRAP a failure line naming the value: not measured", () => {
    for (const line of ["could not add cabin 7", "cabin 7 was not saved", "error: cabin 7 is invalid"]) {
      assert.equal(pageOnlySeen(failed, { plan: addPlan, facts: quiet(line, [line]), readings: [r(0, ""), r(1, "")], acts: addActs }), undefined, line);
    }
  });
  it("TRAP a live preview of the typing (already there right before the press): not measured", () => {
    assert.equal(pageOnlySeen(failed, { plan: addPlan, facts: quiet("preview: cabin 7", ["preview: cabin 7"]), readings: [r(0, ""), r(1, "preview: cabin 7")], acts: addActs }), undefined);
  });
  it("TRAP the last thing done was typing (no press after it): not measured", () => {
    assert.equal(pageOnlySeen(failed, { plan: { ...addPlan, press: undefined } as ProofPlan, facts: quiet("cabin 7", ["cabin 7"]), readings: [r(0, "")], acts: addActs.slice(0, 1) }), undefined);
  });
  it("TRAP the page may keep it elsewhere (a write sent, a fetch, storage): never", () => {
    for (const f of [{ writes: 1 }, { navs: 1 }, { talks: ["http://x/api"] }, { storageChanged: true }, { sockets: ["ws://x/live"] }]) {
      const facts = { ...quiet("cabin 7", ["cabin 7"]), ...f };
      assert.equal(pageOnlySeen(failed, { plan: addPlan, facts, readings: [r(0, ""), r(1, "")], acts: addActs }), undefined, JSON.stringify(f));
    }
    assert.equal(pageOnlySeen({ ...failed, pageOnly: undefined }, { plan: addPlan, facts: quiet("cabin 7", ["cabin 7"]), readings: [r(0, ""), r(1, "")], acts: addActs }), undefined, "not page only");
    assert.equal(pageOnlySeen({ status: "held", kind: "persists", why: "kept" }, { plan: addPlan, facts: quiet("cabin 7", ["cabin 7"]), readings: [r(0, ""), r(1, "")], acts: addActs }), undefined);
  });
  const gone: ProofPlan = { kind: "gone", values: ["Launch Approval Draft"], since: 1, press: 1 };
  const delActs: ProofAct[] = [{ seq: 0, type: "click", role: "button", name: "More actions" }, { seq: 1, type: "click", role: "menuitem", name: "Delete" }, { seq: 2, type: "click", role: "button", name: "Remove" }, { seq: 3, type: "fill", role: "searchbox", name: "Search", value: "Launch Approval Draft" }];
  it("a delete: the row exactly once fewer after the press, read before the search typed its name", () => {
    const readings = [r(0, "nda review launch approval draft"), r(1, "nda review launch approval draft"), r(2, "remove launch approval draft? nda review launch approval draft"), r(3, "nda review")];
    const seen = pageOnlySeen({ ...failed, kind: "gone" }, { plan: gone, facts: quiet('no templates match "launch approval draft"', []), readings, acts: delActs });
    assert.match(seen ?? "", /"Launch Approval Draft" showed 1 time before the delete and 0 after it/);
  });
  it("TRAP a 'deleted' toast but the row is still there: not measured", () => {
    const readings = [r(0, "launch approval draft"), r(1, "launch approval draft"), r(2, "launch approval draft"), r(3, "template deleted launch approval draft")];
    assert.equal(pageOnlySeen({ ...failed, kind: "gone" }, { plan: gone, facts: quiet("template deleted launch approval draft", []), readings, acts: delActs }), undefined);
  });
  it("files given to a file field and newly listed: measured", () => {
    const acts: ProofAct[] = [{ seq: 0, type: "upload", role: "button", name: "Attachments", value: "a.txt, b.txt" }];
    const facts = { ...quiet("attachments notes-a.txt, notes-b.txt", ["attachments", "notes-a.txt, notes-b.txt"]), files: ["notes-a.txt", "notes-b.txt"] };
    const seen = pageOnlySeen({ status: "unmeasured", kind: "none", why: "nothing typed", pageOnly: {} }, { plan: { kind: "none", why: "nothing typed" }, facts, readings: [r(0, "attachments none")], acts });
    assert.match(seen ?? "", /"notes-a.txt", "notes-b.txt" newly showed/);
  });
  it("saysNotDone", () => {
    assert.ok(saysNotDone("could not save profile for ada"));
    assert.ok(saysNotDone("that is not the voucher we issued"));
    assert.ok(!saysNotDone("added trail mix 500 g to the cart"));
  });
});

describe("newPageQuote (pure)", () => {
  const holds = (...evidence: string[]): JudgeAnswer => ({ verdict: "holds", reasoning: "yes", evidence });
  const goal = "press Remove all 48 photos and accept the confirm box";
  it("a quote of the page's own words that appeared after the press", () => {
    assert.equal(newPageQuote(holds("Album status: emptied"), { now: "Remove all 48 photos\nAlbum status\nemptied", before: "Remove all 48 photos\nAlbum status", goal }), "Album status: emptied");
    assert.equal(newPageQuote(holds('status "Picked": picked the red pin'), { now: "Picked\npicked the red pin", before: "Picked\nnothing picked", goal: "pick the red pin on the map" }), 'status "Picked": picked the red pin');
  });
  it("TRAP words already there before the press", () => {
    assert.equal(newPageQuote(holds("emptied"), { now: "Album status emptied", before: "Album status emptied", goal }), undefined);
  });
  it("TRAP words the test typed, echoed back", () => {
    assert.equal(newPageQuote(holds("Ada Lovelace"), { now: "Hello Ada Lovelace", before: "Hello", typed: ["Ada Lovelace"], goal: "save the name" }), undefined);
  });
  it("TRAP only the goal's own words (a dialog or menu repeating the request), a question, still working", () => {
    assert.equal(newPageQuote(holds("Remove all 48 photos"), { now: "Remove all 48 photos\nRemove all 48 photos", before: "", goal }), undefined);
    assert.equal(newPageQuote(holds("Are you sure you want to remove every photo?"), { now: "Are you sure you want to remove every photo?", before: "", goal }), undefined);
    assert.equal(newPageQuote(holds("Removing your photos…"), { now: "Removing your photos…", before: "", goal }), undefined);
  });
  it("TRAP a failure line counts only for a goal that asks to see a refusal", () => {
    assert.equal(newPageQuote(holds("Could not remove the photos"), { now: "Could not remove the photos", before: "", goal }), undefined);
    assert.equal(newPageQuote(holds("That is not the voucher we issued"), { now: "That is not the voucher we issued", before: "No file selected", goal: "upload not-the-voucher.txt and check the page refuses it" }), "That is not the voucher we issued");
  });
  it("TRAP words not in the page's visible text, a not-held answer", () => {
    assert.equal(newPageQuote(holds("Album emptied"), { now: "Album status", before: "", goal }), undefined);
    assert.equal(newPageQuote({ verdict: "not_sure", reasoning: "", evidence: ["emptied"] }, { now: "emptied", before: "", goal }), undefined);
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages, every one keeping its change only in memory unless it says otherwise.

const PAGES: Record<string, string> = {
  "/cart": `<!doctype html><title>Snacks</title><h1>Snacks</h1><div id="box"><label>Search snacks <input role="combobox" id="q"></label>
<ul role="listbox" aria-label="Results" id="res" hidden><li role="option" tabindex="0">Trail Mix 500 g</li><li role="option" tabindex="0">Trail Mix 1 kg</li></ul></div>
<script>document.getElementById('q').oninput = () => { document.getElementById('res').hidden = false; };
for (const li of document.querySelectorAll('[role=option]')) li.onclick = () => { document.getElementById('box').innerHTML = '<p>' + (location.search.includes('fail') ? 'Could not add ' : 'Added ') + li.textContent + ' to the cart</p>'; };</script>`,
  "/books": `<!doctype html><title>Templates</title><h1>Templates</h1><p role="status" id="s"></p><ul id="l"><li>NDA Review</li><li id="x">Launch Approval Draft <button aria-label="Delete Launch Approval Draft">Delete</button></li></ul>
<script>document.querySelector('#x button').onclick = () => { document.getElementById('s').textContent = 'Template deleted'; ${"if (!location.search.includes('bug')) document.getElementById('x').remove();"} };</script>`,
  "/album/empty": `<!doctype html><title>Summer 2026</title><h1>Empty this album</h1><p>48 photos from the coast trip.</p><button id="b">Remove all 48 photos</button><p>Album status</p><output aria-label="Album status" id="o">${""}</output>
<script>const old = location.search.includes('old'); if (old) document.getElementById('o').textContent = 'Album emptied';
document.getElementById('b').onclick = () => { if (location.search.includes('api')) fetch('/api/album/empty', { method: 'POST', body: '{}' }); if (!old) document.getElementById('o').textContent = 'Album emptied'; };</script>`,
};

let browser: Browser;
let site: Server;
let base = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  site = createServer((q, res) => {
    const path = (q.url ?? "/").split("?")[0]!;
    if (path.startsWith("/api/")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('{"ok":true}');
    }
    const page = PAGES[path];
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
async function go(path: string, goal: string, steps: PlannedStep[], moves: Move[], judge?: JudgeAnswer) {
  const left = [...moves];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      return (left.shift() ?? done)(i);
    },
    ...(judge ? { judge: async () => judge } : {}),
  };
  const d = mkdtempSync(join(tmpdir(), "cm-page-seen-"));
  dirs.push(d);
  return runTest({ goal, url: `${base}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, localShop: true, on: () => {} });
}
const dump = (x: { result: unknown }) => JSON.stringify(x.result, null, 1).slice(0, 4000);
const LABEL = new RegExp(reEsc(PAGE_ONLY_SEEN));

const SEARCH: PlannedStep = { title: "Search for trail mix", intent: 'Type "trail mix" into the Search snacks combobox and wait for the results.', check: { kind: "element_visible", role: "option", name: "Trail Mix 500 g" } };
const PICK: PlannedStep = { title: "Add Trail Mix 500 g", intent: "Choose the Trail Mix 500 g result to add it to the cart.", check: { kind: "text_visible", text: "to the cart" } };
const pickMoves: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "combobox", "Search snacks"), value: "trail mix" }), done, (i) => ({ type: "click", ref: refOf(i.snapshot, "option", "Trail Mix 500 g") }), done];
const DEL: PlannedStep = { title: "Delete the template", intent: 'Press Delete on "Launch Approval Draft".', check: { kind: "text_visible", text: "Template deleted" } };
const delMoves: Move[] = [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Delete Launch Approval Draft") }), done];
const EMPTY: PlannedStep = { title: "Empty the album", intent: "Press Remove all 48 photos.", check: { kind: "judged", claim: "The Album status says the album was emptied" } };
const emptyMoves: Move[] = [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Remove all 48 photos") }), done];
const emptied: JudgeAnswer = { verdict: "holds", reasoning: "The Album status reads Album emptied", evidence: ["Album emptied"] };

describe("a change measured on a page that keeps it only on screen, run", () => {
  it("a pick named on the page's new line: PASS, labelled seen in this session only", async () => {
    const x = await go("/cart", "search for trail mix and add Trail Mix 500 g to the cart", [SEARCH, PICK], pickMoves);
    assert.equal(x.result.verdict, "pass", dump(x));
    assert.match(x.result.steps.at(-1)!.reason ?? "", LABEL, dump(x));
    assert.ok(x.result.proof?.pageOnly?.seen, dump(x));
  });
  it("TRAP the pick's line says it failed: NOT SURE", async () => {
    const x = await go("/cart?fail", "search for trail mix and add Trail Mix 500 g to the cart", [SEARCH, PICK], pickMoves);
    assert.notEqual(x.result.verdict, "pass", dump(x));
  });
  it("a delete whose row is gone on the page: PASS, labelled", async () => {
    const x = await go("/books", 'delete the template named "Launch Approval Draft"', [DEL], delMoves);
    assert.equal(x.result.verdict, "pass", dump(x));
    assert.match(x.result.steps.at(-1)!.reason ?? "", LABEL, dump(x));
  });
  it("TRAP a 'deleted' toast with the row still there: NOT SURE", async () => {
    const x = await go("/books?bug", 'delete the template named "Launch Approval Draft"', [DEL], delMoves);
    assert.equal(x.result.verdict, "not_sure", dump(x));
  });
  it("a judged pass on the page's own new words after the press: PASS, labelled", async () => {
    const x = await go("/album/empty", "press Remove all 48 photos", [EMPTY], emptyMoves, emptied);
    assert.equal(x.result.verdict, "pass", dump(x));
    assert.match(x.result.steps[0]!.judged?.reason ?? "", LABEL, dump(x));
  });
  it("TRAP the judge's quote was on the page before the press: NOT SURE", async () => {
    const x = await go("/album/empty?old", "press Remove all 48 photos", [EMPTY], emptyMoves, emptied);
    assert.equal(x.result.verdict, "not_sure", dump(x));
  });
  it("TRAP the judge quotes only the goal's own words: NOT SURE", async () => {
    const x = await go("/album/empty", "press Remove all 48 photos", [EMPTY], emptyMoves, { verdict: "holds", reasoning: "the button is there", evidence: ["Remove all 48 photos"] });
    assert.equal(x.result.verdict, "not_sure", dump(x));
  });
  it("TRAP the page sent the change to a server (not page only): an AI judge alone is still NOT SURE", async () => {
    const x = await go("/album/empty?api", "press Remove all 48 photos", [EMPTY], emptyMoves, emptied);
    assert.equal(x.result.verdict, "not_sure", dump(x));
    assert.equal(x.result.proof?.pageOnly, undefined, dump(x));
  });
});
