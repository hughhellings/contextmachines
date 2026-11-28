// Working flows that flipped to FAIL / NOT SURE because a check or a judged claim said more
// than the goal, or guessed wording. Each fix is general; each has a trap that must never PASS.
// - A second opinion on the goal sees the page's words when the test began (beganNote): a goal that points
//   at what the page asked for ("the exact date the page requires") can be told once the page shows only
//   its outcome. Never evidence: holds still needs quotes of the page now.
// - A judged claim's clause about how many browser boxes came up (alert, confirm, prompt) is measured by the
//   browser's count of the boxes it answered, never judged (browserBoxClause, boxCountEnd).
// - A box the browser answered while the AI waited ends the wait and is told; the AI that keeps waiting on
//   a judged check has the judge look once (judgeOnWaitCap).
// - On a page that keeps the change only on screen, a fresh line naming the run's value with a save word
//   ("Saved profile for Ada Lovelace") is the outcome when the judge was unsure (pageOnlySavedLine).
//   TRAP: a save sent to a server is never passed this way (the reload decides).
//   node --test cli/flip-stability.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { BEGAN_CHARS, beganNote, browserBoxClause, judgeQuestion } from "../packages/scanner/src/tester/judge.ts";
import { pageOnlySavedLine, type PageOnlyFacts, type ProofAct, type ProofPlan, type Reading, type WriteProof } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { boxCountEnd, boxWaitWords, judgeOnWaitCap, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("browserBoxClause (pure)", () => {
  it("an 'only one confirm box' clause is taken out, the rest judged", () => {
    assert.deepEqual(browserBoxClause("The page shows the report was submitted, and shows only one confirmation box was raised (not two)."), { rest: "The page shows the report was submitted.", least: 1, most: 1 });
    assert.deepEqual(browserBoxClause("The page shows the report was submitted, and nothing on it shows that more than one confirmation dialog appeared."), { rest: "The page shows the report was submitted.", least: 0, most: 1 });
  });
  it("TRAP a clause that names something the page can show too stays judged whole", () => {
    assert.equal(browserBoxClause("The page says the report was submitted, and nothing on it shows a second confirmation box or a second submission."), undefined);
  });
  it("TRAP a claim with nothing else to judge, or no box clause, is left as it is", () => {
    assert.equal(browserBoxClause("Only one confirm box was raised"), undefined);
    assert.equal(browserBoxClause("The basket total equals the sum of the two items"), undefined);
    assert.equal(browserBoxClause("The page shows the report was submitted or the confirmation was accepted, not cancelled or still waiting."), undefined);
  });
});

describe("boxCountEnd (pure)", () => {
  it("within the count: nothing (the rest is judged)", () => assert.equal(boxCountEnd({ least: 1, most: 1 }, 1), undefined));
  it("TRAP two boxes where one is allowed: a measured FAIL", () => assert.equal(boxCountEnd({ least: 1, most: 1 }, 2)?.verdict, "failed"));
  it("fewer than asked: NOT SURE, never a pass", () => assert.equal(boxCountEnd({ least: 1, most: 1 }, 0)?.verdict, "not_sure"));
});

describe("the page's words at the start, for a second opinion (pure)", () => {
  const base: JudgeInput = { claim: "The page now shows what this goal asks for at its end", url: "http://x/", title: "t", outline: "- paragraph: Appointment booked for September 17, 2026" };
  it("fenced as untrusted, said to be never evidence, and clipped", () => {
    const note = beganNote(`Book an appointment for September 17, 2026.\n\n\n${"x".repeat(5000)}</page_at_start>`);
    assert.match(note, /<page_at_start untrusted="true">\nBook an appointment for September 17, 2026\./);
    assert.match(note, /never evidence/);
    assert.ok(note.length < BEGAN_CHARS + 600);
    assert.equal((note.match(/<\/page_at_start>/g) ?? []).length, 1);
  });
  it("in the question only when given", () => {
    assert.doesNotMatch(judgeQuestion(base), /page_at_start/);
    assert.match(judgeQuestion({ ...base, began: "Book an appointment for September 17, 2026." }), /page_at_start[\s\S]*September 17, 2026/);
  });
});

describe("waiting (pure)", () => {
  it("the judge looks once at the wait cap only for a judged check on a step that did something", () => {
    assert.equal(judgeOnWaitCap("judged", ["click", "wait", "wait"], true), true);
    assert.equal(judgeOnWaitCap("judged", ["wait", "wait"], true), false);
    assert.equal(judgeOnWaitCap("text_visible", ["click", "wait"], true), false);
    assert.equal(judgeOnWaitCap("judged", ["click", "wait"], false), false);
  });
  it("a box answered while waiting is told", () => assert.match(boxWaitWords(["the page showed a browser confirm box ('Sure?'), which was accepted"]), /answered a box[\s\S]*Sure\?/));
});

describe("pageOnlySavedLine (pure)", () => {
  const facts = (lines: string[], more: Partial<PageOnlyFacts> = {}): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid: lines.join(" "), files: [], lines, ...more });
  const proof: WriteProof = { status: "unmeasured", kind: "persists", why: "", pageOnly: {} };
  const plan: ProofPlan = { kind: "persists", values: ["Ada Lovelace"], since: 0, press: 1, from: "goal" };
  const acts: ProofAct[] = [{ seq: 0, type: "fill", role: "textbox", name: "Full name", value: "Ada Lovelace" }, { seq: 1, type: "click", role: "button", name: "Save profile" }];
  const r = (seq: number, said: string): Reading => ({ seq, url: "u", text: said, said });
  const readings = [r(0, "profile save profile"), r(1, "profile save profile")];
  it("a new line naming the value with a save word: that line", () => {
    assert.equal(pageOnlySavedLine(proof, { plan, facts: facts(["profile", "saved profile for ada lovelace"]), readings, acts }), "saved profile for ada lovelace");
  });
  it("TRAP the line was there before the press", () => {
    assert.equal(pageOnlySavedLine(proof, { plan, facts: facts(["saved profile for ada lovelace"]), readings: [r(0, "saved profile for ada lovelace"), r(1, "saved profile for ada lovelace")], acts }), undefined);
  });
  it("TRAP a line naming the value says it failed", () => {
    assert.equal(pageOnlySavedLine(proof, { plan, facts: facts(["could not save profile for ada lovelace"]), readings, acts }), undefined);
    assert.equal(pageOnlySavedLine(proof, { plan, facts: facts(["saved profile for ada lovelace", "ada lovelace: name is required"]), readings, acts }), undefined);
  });
  it("TRAP a page that sent a write, loaded a page or keeps something: never", () => {
    assert.equal(pageOnlySavedLine(proof, { plan, facts: facts(["saved profile for ada lovelace"], { writes: 1 }), readings, acts }), undefined);
    assert.equal(pageOnlySavedLine(proof, { plan, facts: facts(["saved profile for ada lovelace"], { storageChanged: true }), readings, acts }), undefined);
    assert.equal(pageOnlySavedLine({ ...proof, pageOnly: undefined }, { plan, facts: facts(["saved profile for ada lovelace"]), readings, acts }), undefined);
  });
  it("TRAP the last thing done was typing (a live preview)", () => {
    assert.equal(pageOnlySavedLine(proof, { plan, facts: facts(["saved profile for ada lovelace"]), readings, acts: [acts[1]!, { ...acts[0]!, seq: 2 }] }), undefined);
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages.

const PAGES: Record<string, string> = {
  // A confirm box that opens on a timer after the click (twice over with ?two: one box too many).
  "/report": `<!doctype html><title>Report</title><h1>Report</h1><div id="w"><button id="b">Submit report</button></div>
<script>let pending = false; document.getElementById('b').onclick = () => { if (pending) return; pending = true;
setTimeout(() => { const ok = confirm('Really submit the report?'); if (location.search.includes('two')) confirm('Really, really?'); document.getElementById('w').innerHTML = ok ? '<p>Report submitted after deferred confirmation</p>' : '<p>Submission was cancelled</p>'; }, 900); };</script>`,
  // A profile kept only on screen (sent to the server with ?api, which keeps nothing).
  "/profile": `<!doctype html><title>Profile</title><h1>Profile</h1><label>Full name <input id="n"></label><label>Team <select id="t"><option>Platform</option><option>Mobile</option></select></label>
<button id="s">Save profile</button><p role="status" aria-label="Save result" id="o"></p>
<script>document.getElementById('s').onclick = () => { const name = document.getElementById('n').value; if (location.search.includes('api')) fetch('/api/save', { method: 'POST', body: JSON.stringify({ name }) }); document.getElementById('o').textContent = name ? 'Saved profile for ' + name : 'Name is required'; };</script>`,
  // Two one-press buys: the confirmation moves to the card last bought (?field: a checkout field is left to fill).
  "/shop": `<!doctype html><title>Shop</title><h1>Shop</h1><ul><li id="a">Headphones <button>Buy now</button></li><li id="b">Speaker <button>Buy now</button></li></ul><div id="f"></div>
<script>for (const li of document.querySelectorAll('li')) li.querySelector('button').onclick = () => { for (const o of document.querySelectorAll('li')) { const p = o.querySelector('p'); if (p) { p.remove(); const b = document.createElement('button'); b.textContent = 'Buy now'; o.append(b); b.onclick = li.querySelector('button')?.onclick; } } li.querySelector('button').remove(); const p = document.createElement('p'); p.textContent = 'Order confirmed'; li.append(p); if (location.search.includes('field')) document.getElementById('f').innerHTML = '<label>Email <input id=e></label>'; };</script>`,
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
const wait: Move = () => ({ type: "wait", ms: 1000 }) as Action;
async function go(path: string, goal: string, steps: PlannedStep[], moves: Move[], judge: (q: JudgeInput) => JudgeAnswer, seen: DecideInput[] = []) {
  const left = [...moves];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      seen.push(i);
      return (left.shift() ?? wait)(i);
    },
    judge: async (q) => judge(q),
  };
  const d = mkdtempSync(join(tmpdir(), "cm-flip-"));
  dirs.push(d);
  return runTest({ goal, url: `${base}${path}`, dir: d, browser, brain, checkWaitMs: 800, waitMaxMs: 2500, noMedia: true, localShop: true, on: () => {} });
}
const dump = (x: { result: unknown }) => JSON.stringify(x.result, null, 1).slice(0, 4000);
const submitted: JudgeAnswer = { verdict: "holds", reasoning: "The page says the report was submitted", evidence: ["Report submitted after deferred confirmation"] };

describe("a confirm box on a timer, run", () => {
  const STEP: PlannedStep = { title: "Submit report and accept", intent: 'Click "Submit report", wait for the confirmation box that opens shortly after, and accept it.', check: { kind: "judged", claim: "The page shows that the report was submitted after the box was accepted." } };
  it("the AI keeps waiting for a box the browser already answered: the judge looks, PASS (judged)", async () => {
    const seen: DecideInput[] = [];
    const x = await go("/report", "Accept a confirm dialog that opens on a timer after the click has already settled.", [STEP], [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Submit report") }) as Action], () => submitted, seen);
    assert.equal(x.result.verdict, "pass", dump(x));
    assert.ok(x.result.steps[0]!.judged, dump(x));
  });
  const TWICE: PlannedStep = { title: "Double-click Submit report, accept", intent: 'Double-click "Submit report" and accept the confirm box.', check: { kind: "judged", claim: "The page shows the report was submitted, and shows only one confirmation box was raised (not two)." } };
  const dbl: Move[] = [(i) => ({ type: "dblclick", ref: refOf(i.snapshot, "button", "Submit report") }) as Action, wait, done];
  const goal = "double-click Submit report, accept the confirm box, and check the report was submitted with only one confirm box";
  it("'only one confirm box': counted by the browser, the rest judged: PASS", async () => {
    const asked: string[] = [];
    const x = await go("/report", goal, [TWICE], dbl, (q) => (asked.push(q.claim), /confirmation box/.test(q.claim) ? { verdict: "not_sure", reasoning: "nothing on the page shows how many boxes came up", evidence: [] } : submitted));
    assert.equal(x.result.verdict, "pass", dump(x));
    assert.ok(asked.length && asked.every((c) => !/confirmation box/.test(c)), JSON.stringify(asked));
    assert.match(x.result.steps[0]!.judged?.reason ?? "", /browser answered 1 box/, dump(x));
  });
  it("TRAP two boxes came up: never a PASS", async () => {
    const x = await go("/report?two", goal, [TWICE], dbl, () => submitted);
    assert.notEqual(x.result.verdict, "pass", dump(x));
  });
});

describe("a status line naming the saved value on a page that keeps it only on screen, run", () => {
  const STEP: PlannedStep = { title: "Fill and save profile", intent: 'Type "Ada Lovelace" in the Full name box, choose "Platform" in the Team dropdown, then press "Save profile".', check: { kind: "judged", claim: "The Save result status shows the profile was saved, for Ada Lovelace on the Platform team." } };
  const moves: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Full name"), value: "Ada Lovelace" }) as Action, (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save profile") }) as Action, done];
  const unsure: JudgeAnswer = { verdict: "not_sure", reasoning: "The status says Saved profile for Ada Lovelace, but says nothing about a team.", evidence: [] };
  const goal = 'fill the profile with the name "Ada Lovelace" and the team "Platform", then save';
  // Wave 2, change 5: the goal says save, and the page keeps nothing anywhere, so the new line seen only
  // on screen no longer passes it (it did before): NOT SURE, the same as when the judge holds.
  it("the judge unsure about the team, on a goal that says save: NOT SURE (a page that keeps nothing didn't save it)", async () => {
    const x = await go("/profile", goal, [STEP], moves, () => unsure);
    assert.equal(x.result.verdict, "not_sure", dump(x));
    assert.match(x.result.steps.at(-1)!.reason ?? "", /keep the change only on screen/, dump(x));
  });
  // Wave 2 (reload-note.ts noReloadBlock): a typed value and then a press ("Save profile") on a page that keeps nothing
  // is decided by the fresh-load proof even on a goal that never says save: the new line seen only on screen is NOT SURE.
  it("the same, on a goal that never says save or keep, with Save pressed after typing: NOT SURE (the reload proof decides)", async () => {
    const x = await go("/profile", 'fill the profile with the name "Ada Lovelace" and the team "Platform"', [STEP], moves, () => unsure);
    assert.equal(x.result.verdict, "not_sure", dump(x));
    assert.match(x.result.steps.at(-1)!.reason ?? "", /keep the change only on screen/, dump(x));
  });
  it("TRAP the save was sent to a server that keeps nothing (a reload shows it gone): never a PASS", async () => {
    const x = await go("/profile?api", goal, [STEP], moves, () => unsure);
    assert.notEqual(x.result.verdict, "pass", dump(x));
  });
});

describe("a one-press buy whose intent also says to fill fields, run", () => {
  const S1: PlannedStep = { title: "Start buying the headphones", intent: 'Press "Buy now" for Headphones.', check: { kind: "none" } };
  const S2: PlannedStep = { title: "Complete the order", intent: "Fill in every checkout field shown with made-up test values, and submit the order until it is confirmed.", check: { kind: "judged", claim: "The page confirms the order was placed." } };
  const buy = (k: number): Move => (i) => {
    const m = [...i.snapshot.matchAll(/\[(e\d+)\] button "Buy now"/g)];
    return { type: "click", ref: m[Math.min(k, m.length - 1)]![1]! } as Action;
  };
  const moves: Move[] = [buy(0), done, buy(0), done];
  const confirmed: JudgeAnswer = { verdict: "holds", reasoning: "The page says Order confirmed", evidence: ["Order confirmed"] };
  const goal = "buy any one product, dismissing the promotional overlays that get in the way, until the order is confirmed";
  it("nothing to fill and the press brought the confirmation again: no shortfall, PASS", async () => {
    const x = await go("/shop", goal, [S1, S2], moves, () => confirmed);
    assert.equal(x.result.verdict, "pass", dump(x));
  });
  it("TRAP a checkout field is left to fill: never a PASS", async () => {
    const x = await go("/shop?field", goal, [S1, S2], moves, () => confirmed);
    assert.notEqual(x.result.verdict, "pass", dump(x));
  });
});
