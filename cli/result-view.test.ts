// The result of a `test` run in the terminal: four marks only, a box for what didn't pass (expected,
// saw, where, what to do next) wrapped whole, a line for a PASS, links, the one-line footer, --quiet,
// and the live area that is redrawn on a terminal and says nothing in a pipe.
//   node --test cli/result-view.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StepResult, TestEvent, TestResult } from "../packages/scanner/src/tester/types.ts";
import { colors, visibleWidth } from "./term.ts";
import { footerLine, howWords, linkLines, passLine, quietLine, shortAddress, verdictBox, verdictMark, verdictOf, verdictWord } from "./result-view.ts";
import { sectionLines, stepLine, testLines } from "./run-tree.ts";
import { Checklist, openReport } from "./test-command.ts";

const c = colors(false);
const step = (s: Partial<StepResult>): StepResult => ({ n: 1, title: "Open the docs", intent: "", check: { kind: "text_visible", text: "Pricing plans" }, verdict: "passed", actions: [], ms: 3500, at: 0, ...s }) as StepResult;
const result = (r: Partial<TestResult>): TestResult => ({ goal: "open the docs and see pricing", url: "http://localhost:5173/", verdict: "pass", steps: [step({})], passed: 1, ms: 25_000, startedAt: "", actions: 2, friction: [], ...r }) as TestResult;

const failed = result({
  verdict: "fail", passed: 1, endUrl: "http://localhost:5173/todos?session=abc#top",
  steps: [
    step({ weak: "its check already held before the step, so it proves little" }),
    step({ n: 2, title: "Add a todo called milk", verdict: "failed", check: { kind: "text_visible", text: "milk" }, reason: "expected the page shows \"milk\" (the AI was stuck: the list stayed empty after pressing Add [ref=e12])", evidence: { expected: "the page shows \"milk\"", found: "the page has no \"milk\": the list shows 0 items", why: "an error banner said Something went wrong at https://localhost:5173/api/todos/create-a-very-long-address-that-should-never-be-cut" } }),
  ],
});

describe("the four marks", () => {
  it("✓ PASS, ✗ FAIL, ? NOT SURE, ⊘ BLOCKED, each its own colour, and nothing else", () => {
    assert.deepEqual(["pass", "fail", "not_sure", "blocked"].map((v) => verdictMark(v as never, c)), ["✓", "✗", "?", "⊘"]);
    assert.deepEqual(["passed", "failed", "not_sure", "blocked"].map((v) => verdictWord(v as never, c)), ["PASS", "FAIL", "NOT SURE", "BLOCKED"]);
    const on = colors(true);
    assert.equal(verdictMark("pass", on), "\x1b[32m✓\x1b[39m");
    assert.equal(verdictMark("fail", on), "\x1b[31m✗\x1b[39m");
    assert.equal(verdictMark("not_sure", on), "\x1b[33m?\x1b[39m");
    assert.equal(verdictMark("blocked", on), "\x1b[2m⊘\x1b[22m");
    assert.match(verdictWord("fail", on), /^\x1b\[1m/, "the word is bold");
  });

  it("a step's line: its mark, what it does, its time and how it was decided; a judged pass is green and says so", () => {
    assert.equal(stepLine(step({}), c, 80), "     ✓ do    Open the docs 3.5s · measured");
    assert.match(stepLine(step({ verdict: "blocked" }), c, 80), /^ {5}⊘ do {4}Open the docs/);
    assert.equal(stepLine(step({ judged: { by: "check", reason: "r", image: false } }), c, 80), "     ✓ do    Open the docs 3.5s · judged by AI");
    assert.ok(!stepLine(step({ judged: { by: "check", reason: "r", image: false } }), colors(true), 80).includes("\x1b[33m"), "no amber on a pass");
  });
});

describe("the verdict box", () => {
  const box = verdictBox(failed, c, 80);
  const text = box.join("\n");
  it("is a rule, the verdict and a headline, Expected, Saw, Where, Next, and a rule", () => {
    assert.match(box[0]!, /^ {2}─{20,}$/);
    assert.match(box.at(-1)!, /^ {2}─{20,}$/);
    assert.match(box[1]!, /^ {3}FAIL {6}Step 2 of 2: Add a todo called milk$/);
    assert.match(text, /\n {3}Expected {2}the page shows "milk"\n/);
    assert.match(text, /\n {3}Saw {7}the page has no "milk": the list shows 0 items/);
    assert.match(text, /\n {3}Where {5}localhost:5173\/todos\n/, "short: no scheme, query or fragment");
    assert.match(text, /\n {3}Next {6}Watch the run/);
  });

  it("says the whole evidence, wrapped at spaces under itself, never cut mid-word", () => {
    for (const line of box) assert.ok(visibleWidth(line) <= 80 || /\S{40,}/.test(line), `fits: ${line}`);
    assert.match(text, /https:\/\/localhost:5173\/api\/todos\/create-a-very-long-address-that-should-never-be-cut/, "a long address whole, on a line of its own");
    assert.match(text, /the tester saw: the list stayed empty after pressing Add$/m, "the AI's note, plainly");
    assert.doesNotMatch(text, /ref=e12|…/);
    const saw = box.findIndex((l) => /^ {3}Saw/.test(l));
    assert.match(box[saw + 1]!, /^ {13}\S/, "the next line hangs under the text");
  });

  it("says the tester's note once when the evidence and the reason both carry it", () => {
    const note = "what the tester saw: the Dashboard shows Overdue as £1,520.00";
    const step = { ...failed.steps[1]!, evidence: { expected: 'the page shows "£1,250.00"', found: '"£1,250.00" isn\'t anywhere on the page', why: note }, reason: `the check didn't hold: expected the page shows "£1,250.00", but it doesn't (${note})` };
    const once = verdictBox({ ...failed, steps: [failed.steps[0]!, step] }, c, 200).join("\n");
    assert.equal(once.split("what the tester saw").length - 1, 1, once);
  });

  it("a check that proves little is said only when the run is NOT SURE", () => {
    assert.doesNotMatch(text, /proves little/);
    const unsure = verdictBox({ ...failed, verdict: "not_sure", steps: [failed.steps[0]!, { ...failed.steps[1]!, verdict: "not_sure" }] }, c, 80).join("\n");
    assert.match(unsure, /NOT SURE +Step 2/);
    assert.match(unsure, /Note {6}step 1: its check already held before the step, so it proves little/);
  });

  it("BLOCKED says what to do; a value it won't make up names the flag", () => {
    const blocked = result({ verdict: "blocked", passed: 0, steps: [step({ verdict: "blocked", reason: "it would press Pay" })] });
    assert.match(verdictBox(blocked, c, 80, { fix: "End the goal before paying." }).join("\n"), /BLOCKED +Step 1 of 1: Open the docs[\s\S]*Saw {7}it would press Pay[\s\S]*Next {6}End the goal before paying\./);
    const needs = result({ verdict: "not_sure", passed: 0, steps: [step({ verdict: "not_sure", reason: "it needs a password", needs: ["password"] })] });
    assert.match(verdictOf(needs).next!, /--var password=…/);
  });

  it("every step passed but the goal judge or the reopen check didn't: said as that", () => {
    const judged = result({ verdict: "not_sure", goalJudge: { verdict: "fails", reason: "the cart is still empty" } });
    assert.match(verdictBox(judged, c, 80).join("\n"), /NOT SURE +Every step passed, but the goal doesn't look done[\s\S]*Saw {7}the cart is still empty/);
    assert.equal(shortAddress("https://example.com/"), "example.com");
  });

  it("in a run of several, each section is named and links its report; a PASS has none", () => {
    const lines = sectionLines([{ name: "add-todo", host: "localhost:5173", result: failed, report: "/r/1/report.html" }, { name: "ok", host: "localhost:5173", result: result({}), report: "/r/2/report.html" }], c, 80, { shown: (p) => p }).join("\n");
    assert.match(lines, /FAIL \[localhost:5173\] add-todo\nStep 2 of 2: Add a todo called milk/);
    assert.match(lines, /❯ report \/r\/1\/report\.html/);
    assert.doesNotMatch(lines, /\/r\/2\//);
  });
});

describe("a PASS, the links and the footer", () => {
  it("a PASS is one line: what was measured, and that it was measured (or judged by AI)", () => {
    assert.deepEqual(passLine(result({}), c, 80), ['  ✓ PASS  the page shows "Pricing plans"  · measured']);
    const judged = result({ judged: 1, steps: [step({ check: { kind: "judged", claim: "the total is right" }, judged: { by: "check", reason: "12 is shown", image: false } })] });
    assert.match(passLine(judged, c, 80)[0]!, /✓ PASS {2}Open the docs {2}· judged by AI$/);
  });

  it("a PASS the goal judge kept says judged by AI, not measured, even when no step was judged", () => {
    const kept = result({ goalJudge: { verdict: "holds", reason: "the todo shows" } });
    assert.match(passLine(kept, c, 80)[0]!, /· judged by AI$/);
    assert.doesNotMatch(passLine(kept, c, 80).join("\n"), /measured/);
  });

  it("the label follows the evidence the run says decided the PASS (passKind), not the check kinds or a judge that only agreed", () => {
    // The goal judge said "holds", but the measured check decided: measured.
    assert.match(passLine(result({ passKind: "measured", goalJudge: { verdict: "holds", reason: "r" } }), c, 80)[0]!, /· measured$/);
    // The run says an AI's holds decided it: judged by AI, never measured.
    const judged = passLine(result({ passKind: "judged" }), c, 80).join("\n");
    assert.match(judged, /· judged by AI/);
    assert.doesNotMatch(judged, /measured/);
  });

  it("a PASS that only reached a page says so, never 'measured', with what was checked under it", () => {
    const reached = result({ passKind: "reached", reached: "reached the page; the goal named nothing to check on it", steps: [step({ check: { kind: "url_contains", text: "/about" } })] });
    const lines = passLine(reached, c, 80);
    assert.equal(lines[0], "  ✓ PASS  reached the page; the goal named nothing to check on it");
    assert.match(lines[1]!, /checked: the address contains "\/about"/);
    assert.doesNotMatch(lines.join("\n"), /measured/);
    // A step with no check at all: still never "measured".
    assert.doesNotMatch(passLine(result({ steps: [step({ check: { kind: "none" } })] }), c, 80).join("\n"), /measured/);
  });

  it("a PASS whose checks found only a label or the test's own typing is 'weak': never 'measured', its why under the line", () => {
    const weak = result({ passKind: "weak", passNote: "what its checks found was only a label, not the value beside it", steps: [step({ check: { kind: "text_visible", text: "Price:" } })] });
    const lines = passLine(weak, c, 80).join("\n");
    assert.doesNotMatch(lines, /measured/);
    assert.match(lines, /note: what its checks found was only a label/);
  });

  it("page notes go under a PASS and into the box, never as the verdict", () => {
    const noted = result({ pageNotes: ['the page shows what may be a value it never filled in, away from what the test checked (not counted): "Last updated: undefined"'] });
    assert.match(passLine(noted, c, 80).join(" "), /page note: the page shows what may be a value/);
    assert.ok(verdictOf({ ...failed, pageNotes: noted.pageNotes }).notes.some((n) => n.startsWith("page note:")));
  });

  it("a PASS whose named check held before its step doesn't say measured, and keeps the weak note under it", () => {
    const weak = result({ steps: [step({ weak: "its check already held before the step, so it proves little" })] });
    const lines = passLine(weak, c, 80);
    assert.doesNotMatch(lines.join("\n"), /measured/);
    assert.equal(lines[0], '  ✓ PASS  the page shows "Pricing plans"');
    assert.match(lines[1]!, /^ {10}note: its check already held before the step, so it proves little$/);
    const both = passLine(result({ goalJudge: { verdict: "holds", reason: "r" }, steps: [step({ weak: "it held before" })] }), c, 80);
    assert.match(both[0]!, /· judged by AI$/);
    assert.match(both[1]!, /note: it held before/);
    // Wrapped, never cut.
    const narrow = passLine(result({ steps: [step({ weak: "its check already held before the step so it proves very little indeed" })] }), c, 40);
    assert.ok(narrow.slice(1).every((l) => visibleWidth(l) <= 40));
    assert.match(narrow.slice(1).map((l) => l.trim()).join(" "), /proves very little indeed$/);
  });

  it("the box notes what the deciding step filled at the save", () => {
    const filledFail = result({ verdict: "fail", passed: 0, steps: [step({ verdict: "failed", reason: "no saved message", fill: { shown: 9, filled: 7, empty: ["Phone", "Company"] } })] });
    const box = verdictBox(filledFail, c, 100).join("\n");
    assert.match(box, /Note +filled 7 of 9 fields shown; left empty: Phone, Company/);
    assert.doesNotMatch(verdictBox(failed, c, 100).join("\n"), /filled \d+ of/);
  });

  it("Watch it links the report (it plays the video), with OSC 8 only where the terminal takes links", () => {
    const shown = (p: string) => p.replace("/abs/", "");
    assert.deepEqual(linkLines({ report: "/abs/run/report.html", video: "/abs/run/run.webm" }, shown, c, undefined), ["  ▶ Watch it  run/run.webm", "    Report    run/report.html"]);
    const linked = linkLines({ report: "/abs/run/report.html" }, shown, c, { file: (p) => `file://${p}` });
    assert.deepEqual(linked, ["    Report    \x1b]8;;file:///abs/run/report.html\x1b\\run/report.html\x1b]8;;\x1b\\"]);
  });

  it("the footer is one dim line: time, steps, how the AI was paid for", () => {
    assert.equal(footerLine({ ms: 25_000, passed: 1, steps: 2, how: "on your Claude Code plan" }, c), "  25.0s · 1 of 2 steps · on your Claude Code plan");
    assert.equal(howWords({ replayed: true, asks: 0, tokens: "", cost: "" }), "replayed, no AI");
    assert.equal(howWords({ replayed: false, asks: 3, tokens: "12.3k tokens", cost: "$0.0123" }), "12.3k tokens · $0.0123");
    assert.equal(howWords({ replayed: false, asks: 3, tokens: "12.3k tokens", cost: "on your Codex plan" }), "on your Codex plan");
  });

  it("--quiet and a run of several: one line a test", () => {
    assert.equal(quietLine("open the docs", result({}), "r/report.html", c), "✓ PASS     open the docs · 25.0s · r/report.html");
    assert.equal(quietLine("add", failed, "r/report.html", c), "✗ FAIL     add · Step 2 of 2: Add a todo called milk · 25.0s · r/report.html");
    assert.deepEqual(testLines({ name: "open-the-docs", host: "localhost:3000", result: result({}), tail: ["replayed"] }, c, 80), ["   ✓ open-the-docs 25.0s · replayed"]);
  });
});

describe("the live area", () => {
  const events: TestEvent[] = [
    { type: "phase", words: "Planning the steps" },
    { type: "planned", steps: [{ title: "Open the docs", intent: "", check: { kind: "none" } }, { title: "See pricing", intent: "", check: { kind: "none" } }] as never, replay: false },
    { type: "step", n: 1 },
    { type: "action", n: 1, action: { label: "Clicking on 'Docs' link", at: 1 } },
    { type: "stepEnd", step: step({ ms: 1200 }) },
  ];

  it("on a terminal is redrawn in place: the site, the test and its clock, the step, what it's doing; erased at the end", () => {
    let text = "";
    const out = { write: (s: string) => ((text += s), true), columns: 80, isTTY: true } as unknown as NodeJS.WriteStream;
    const list = new Checklist(out, c, true, { name: "open the docs and see pricing", host: "localhost:5173" });
    list.start("Opening the site");
    for (const e of events.slice(0, 4)) list.event(e);
    const frames = text.split("\x1b[0J").slice(1).map((f) => f.replace(/\x1b\[\?2026[hl]/g, ""));
    const last = frames.at(-1)!.split("\n");
    assert.equal(last[0], " ❯ [localhost:5173]");
    assert.match(last[1]!, /^ {3}└── open the docs and see pricing \d+\.\ds$/);
    assert.equal(last[2], "       ↳ do Open the docs");
    assert.equal(last[3], "         · Clicking on 'Docs' link");
    assert.match(frames.at(-1)!, /Duration {2}\d+\.\ds/, "the time so far, pinned at the bottom");
    assert.ok(!last.some((l) => /See pricing/.test(l)), "never a list of pending steps");
    list.event(events[4]!);
    list.stop();
    assert.doesNotMatch(text.split("\x1b[0J").at(-1)!, /Open the docs/, "the area is erased: the tree prints once, at the end");
  });

  it("in a pipe: nothing drawn, no cursor moves, nothing said until the test ends", () => {
    let text = "";
    const out = { write: (s: string) => ((text += s), true), columns: 80, isTTY: false } as unknown as NodeJS.WriteStream;
    const list = new Checklist(out, c, false);
    list.start("Opening the site");
    for (const e of events) list.event(e);
    assert.equal(text, "");
  });

  it("on a step's line: a weak check says it proves little, a judged pass says so", () => {
    assert.match(stepLine(step({ weak: "it held before" }), c, 80), /· measured · proves little$/);
    assert.match(stepLine(step({ judged: { by: "check", reason: "12 is shown", image: false } }), c, 80), /· judged by AI$/);
  });
});

describe("--open", () => {
  it("opens the report only at a terminal, never in CI or with NO_COLOR", async () => {
    const opened: string[] = [];
    const open = async (p: string) => (opened.push(p), true);
    const tty = { isTTY: true, write: () => true } as unknown as NodeJS.WriteStream;
    assert.equal(await openReport("/r/report.html", true, tty, {}, open), true);
    assert.equal(await openReport("/r/report.html", true, tty, { CI: "1" }, open), false);
    assert.equal(await openReport("/r/report.html", true, tty, { NO_COLOR: "1" }, open), false);
    assert.equal(await openReport("/r/report.html", true, { isTTY: false, write: () => true } as unknown as NodeJS.WriteStream, {}, open), false);
    assert.equal(await openReport("/r/report.html", false, tty, {}, open), false);
    assert.deepEqual(opened, ["/r/report.html"]);
  });
});
