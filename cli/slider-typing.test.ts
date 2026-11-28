// A step that sets a value with a slider (or a drag, arrow keys, a press, a pick) must not have the
// test type the check's own words into a box first: that typing makes the check hold by itself. The
// actor is held once and told to use the step's own way; a slide whose machine read-back reached the
// number after an earlier typing of it is the slider's proof, not the test's own words. A step whose
// only evidence is the test's own typing stays weak (never a plain PASS). Our own small local page.
//   node --test cli/slider-typing.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { lessTypingSetAfter, measuredHeld, typingTaintsCheck } from "../packages/scanner/src/tester/widgets.ts";

describe("typingTaintsCheck", () => {
  const slideStep = "Move slider to 75. Drag the slider (currently at 25) or use the arrow keys on it until its value is 75.";
  it("holds typing the check's number into a plain box in a step that slides", () => {
    assert.equal(typingTaintsCheck(slideStep, "75", "75", "textbox"), "slider");
    assert.equal(typingTaintsCheck("Use the arrow keys on the volume control until it reads 40", "40", "40", "spinbutton"), "arrow keys");
    assert.equal(typingTaintsCheck("Drag the handle to 3", "3", "3", "textbox"), "drag");
  });
  it("lets typing go on when the step names typing as its way", () => {
    assert.equal(typingTaintsCheck("Type 75 into the value box and press Enter", "75", "75", "textbox"), undefined);
    assert.equal(typingTaintsCheck("Search for laptop and press the Search button", "laptop", "laptop", "searchbox"), undefined);
    assert.equal(typingTaintsCheck("Move to the form and fill the name with Ada", "Ada", "Ada", "textbox"), undefined);
    assert.equal(typingTaintsCheck("Add Groceries to the list and press Add", "Groceries", "Groceries", "textbox"), undefined);
    assert.equal(typingTaintsCheck("Pick Germany and click Next", "Germany", "Germany", "textbox"), undefined);
  });
  it("lets typing go on into a combo box or a search box (typing is how one picks there)", () => {
    assert.equal(typingTaintsCheck("Pick Germany from the country list", "Germany", "Germany", "combobox"), undefined);
    assert.equal(typingTaintsCheck("Choose Germany", "Germany", "Germany", "searchbox"), undefined);
  });
  it("lets other typing go on: words that aren't the check's, a step with no other way, no check words", () => {
    assert.equal(typingTaintsCheck(slideStep, "hello", "75", "textbox"), undefined);
    assert.equal(typingTaintsCheck("Set the name to Ada", "Ada", "Ada", "textbox"), undefined);
    assert.equal(typingTaintsCheck(slideStep, "75", undefined, "textbox"), undefined);
    assert.equal(typingTaintsCheck(slideStep, "75", "75", undefined), undefined);
  });
});

describe("lessTypingSetAfter", () => {
  const fill = (value: string) => ({ type: "fill", value });
  const slide = (value: string) => ({ type: "slide", value });
  const yes = () => true;
  it("drops a typing of the check's number that a slide after it set to that same number (and made the check hold)", () => {
    assert.deepEqual(lessTypingSetAfter([fill("75"), slide("75")], "75", yes), [slide("75")]);
    assert.deepEqual(lessTypingSetAfter([fill("75"), slide("75")], "Value: 75", yes), [slide("75")]);
    assert.deepEqual(lessTypingSetAfter([{ type: "type", value: "75" }, slide("75%")], "75", yes), [slide("75%")]);
  });
  it("keeps the typing when the check already held before the slide (the typing made it show), or nothing says", () => {
    assert.deepEqual(lessTypingSetAfter([fill("75"), slide("75")], "75", () => false), [fill("75"), slide("75")]);
    assert.deepEqual(lessTypingSetAfter([fill("75"), slide("75")], "75"), [fill("75"), slide("75")]);
    const first = slide("75");
    const second = slide("75");
    assert.deepEqual(lessTypingSetAfter([fill("75"), first, second], "75", (b) => b === second), [first, second]);
  });
  it("keeps the typing (the test's own words) otherwise", () => {
    // No slide at all: the trap.
    assert.deepEqual(lessTypingSetAfter([fill("75")], "75", yes), [fill("75")]);
    // A slide to another number.
    assert.deepEqual(lessTypingSetAfter([fill("75"), slide("70")], "75", yes), [fill("75"), slide("70")]);
    // The typing came after the slide: it is what the box shows last.
    assert.deepEqual(lessTypingSetAfter([slide("75"), fill("75")], "75", yes), [slide("75"), fill("75")]);
    // Typed words, not just the number; or a number the check doesn't name.
    assert.deepEqual(lessTypingSetAfter([fill("Volume 75"), slide("75")], "Volume 75", yes), [fill("Volume 75"), slide("75")]);
    assert.deepEqual(lessTypingSetAfter([fill("30"), slide("30")], "75", yes), [fill("30"), slide("30")]);
    assert.deepEqual(lessTypingSetAfter([fill("75"), slide("75")], "175", yes), [fill("75"), slide("75")]);
  });
});

describe("measuredHeld (the check right before a slide)", () => {
  it("held, or couldn't be measured: held (earlier typing isn't forgiven)", () => {
    assert.equal(measuredHeld({ ok: true, found: "" }), true);
    assert.equal(measuredHeld({ ok: false, found: "it couldn't be measured: Target page, context or browser has been closed" }), true);
    assert.equal(measuredHeld(undefined), true);
  });
  it("a real mismatch: not held", () => {
    assert.equal(measuredHeld({ ok: false, found: "the page shows: Slider 25" }), false);
    assert.equal(measuredHeld({ ok: false, found: "" }), false);
  });
});

// A slider and a value box beside it, as a slider demo has. "/" (wired): the slider writes its number into
// the box and the label; typing in the box echoes into the label too (so typing alone makes "75" show).
// "/quiet": the box doesn't echo, only the slider writes the label. "/unwired" (the bug a slider test
// exists to catch): the box echoes into the label, the slider moves but never writes it. "/unwired-change" and
// "/change": the same, but the box echoes only on change (when it loses focus), not on each key.
const pageOf = (path: string) => {
  const slider = path.startsWith("/unwired") ? "" : "v.value = r.value; s.textContent = r.value;";
  const box = path === "/quiet" ? "" : "s.textContent = v.value;";
  const onChange = path.endsWith("change");
  return `<!doctype html><title>Slider</title><h1>Slider</h1>
<input type="range" id="r" aria-label="Volume" min="0" max="100" value="25">
<input id="v" aria-label="Value" value="25"> <span id="s">25</span>
<script>
const r = document.getElementById('r'), v = document.getElementById('v'), s = document.getElementById('s');
r.oninput = () => { ${slider} };
v.oninput = () => { ${onChange ? "" : box} };
v.onchange = () => { ${onChange ? box : ""} };
</script>`;
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(pageOf(new URL(req.url ?? "/", "http://x").pathname));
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
const typeBox = (i: DecideInput): Action => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Value"), value: "75" });
const slideIt = (i: DecideInput): Action => ({ type: "slide", ref: refOf(i.snapshot, "slider", "Volume"), value: "75" });
const GOAL = "Move the slider to 75 and check the label shows 75";
const PLAN: PlannedStep[] = [{ title: "Move slider to 75", intent: "Drag the slider (currently at 25) or use the arrow keys on it until its value is 75.", check: { kind: "text_visible", text: "75" } }];

const go = async (moves: ((i: DecideInput) => Action)[], path = "/") => {
  const seen: DecideInput[] = [];
  const brain: TesterBrain = {
    async plan() {
      return PLAN;
    },
    async decide(i) {
      seen.push(i);
      return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i);
    },
    // The goal judge is never sure here: only what was measured can decide.
    async judge() {
      return { reasoning: "the box reads 75, but it can't be told who set it", evidence: [], verdict: "not_sure" };
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-slidetype-"));
  dirs.push(d);
  const { result } = await runTest({ goal: GOAL, url: origin + path, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });
  return { result, seen };
};

describe("a slider step whose actor types the check's number first", () => {
  it("the typing is held once and the actor told to use the slider; the slide passes it", async () => {
    const { result, seen } = await go([typeBox, slideIt]);
    const s = result.steps[0]!;
    assert.equal(s.verdict, "passed", JSON.stringify(result.steps, null, 1));
    assert.equal(s.weak, undefined);
    assert.ok(seen.some((i) => /this step says to set it another way \(slider\)/.test(JSON.stringify(i))), "the actor is told why");
    assert.ok(!s.actions.some((a) => /Filling/.test(a.label)), JSON.stringify(s.actions));
    assert.equal(result.verdict, "pass");
  });
  it("typed again after the hold, then slid to 75 (read back), on a page whose label only the slider writes: passes", async () => {
    const { result } = await go([typeBox, typeBox, slideIt], "/quiet");
    const s = result.steps[0]!;
    assert.equal(s.verdict, "passed", JSON.stringify(result.steps, null, 1));
    assert.ok(s.actions.some((a) => /Filling/.test(a.label)));
    assert.equal(s.weak, undefined);
    assert.equal(result.verdict, "pass");
  });
  it("typed again after the hold, then slid: the typing already made the label show 75, so it stays weak", async () => {
    const { result } = await go([typeBox, typeBox, slideIt]);
    const s = result.steps[0]!;
    assert.match(s.weak ?? "", /typed its check's words itself/, JSON.stringify(result.steps, null, 1));
    assert.notEqual(result.verdict, "pass");
  });
  it("trap: slider not wired (the box writes the label, the slider never does): typed, then slid to 75 read back: never a PASS", async () => {
    const { result } = await go([typeBox, typeBox, slideIt], "/unwired");
    const s = result.steps[0]!;
    assert.match(s.weak ?? "", /typed its check's words itself/, JSON.stringify(result.steps, null, 1));
    assert.notEqual(result.verdict, "pass");
  });
  it("trap: slider not wired, the box echoes only on change (blur): typed, then slid to 75 read back: never a PASS", async () => {
    const { result } = await go([typeBox, typeBox, slideIt], "/unwired-change");
    const s = result.steps[0]!;
    assert.match(s.weak ?? "", /typed its check's words itself/, JSON.stringify(result.steps, null, 1));
    assert.notEqual(result.verdict, "pass");
  });
  it("the box echoes only on change, slider wired: typed, then slid: the typing made the label show 75, so it stays weak", async () => {
    const { result } = await go([typeBox, typeBox, slideIt], "/change");
    const s = result.steps[0]!;
    assert.match(s.weak ?? "", /typed its check's words itself/, JSON.stringify(result.steps, null, 1));
    assert.notEqual(result.verdict, "pass");
  });
  it("trap: typed (insisting after the hold) and never slid: only the test's own words, never a PASS", async () => {
    const { result } = await go([typeBox, typeBox]);
    const s = result.steps[0]!;
    assert.match(s.weak ?? "", /typed its check's words itself/, JSON.stringify(result.steps, null, 1));
    assert.notEqual(result.verdict, "pass");
  });
});
