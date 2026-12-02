// How a run reads as a tree: the site's line, a line per test (and per step for one test), a section for
// each test that didn't pass with its whole reason, the summary rows. A PASS that rests on less than
// measurement always says so; a reason may be cut on its tree line, never in its section.
//   node --test cli/run-tree.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StepResult, TestResult } from "../packages/scanner/src/tester/types.ts";
import { buildView } from "../packages/scanner/src/tester/view.ts";
import { checksWords, eraseWritten, groupLine, headerLines, honestWords, LABEL_WIDTH, notPassedRows, pathLink, planLines, row, rowsTaken, sectionLines, siteBadge, stepsWords, stillNotChecked, tallyOf, testLines, testsWords, verdictBadge, type TreeEntry } from "./run-tree.ts";
import { colors, visibleWidth } from "./term.ts";

const c = colors(false);
const step = (s: Partial<StepResult> = {}): StepResult => ({ n: 1, title: "Check the welcome heading", intent: "Look at the home page", check: { kind: "text_visible", text: "Welcome to Acme" }, verdict: "passed", actions: [], ms: 3200, at: 0, ...s }) as StepResult;
const result = (r: Partial<TestResult> = {}): TestResult => ({ goal: "check the home page says Welcome to Acme", url: "http://127.0.0.1:4000/", verdict: "pass", steps: [step()], passed: 1, ms: 3200, startedAt: "", actions: 1, friction: [], endUrl: "http://127.0.0.1:4000/", ...r }) as TestResult;
const priceSaw = "\"Pro plan costs £20 a month\" isn't on the page, which shows only \"About Welcome to Acme Pro plan costs £12 a month. Add to basket\"";
const failed = result({
  goal: "check the home page says the Pro plan costs £20 a month",
  verdict: "fail",
  passed: 0,
  ms: 8900,
  steps: [step({ title: "Check Pro plan price", intent: "Read the home page and confirm it says the Pro plan costs £20 a month.", check: { kind: "text_visible", text: "Pro plan costs £20 a month" }, verdict: "failed", ms: 8900, reason: priceSaw, evidence: { expected: 'the page shows "Pro plan costs £20 a month"', found: priceSaw } })],
});
const entry = (r: TestResult, more: Partial<TreeEntry> = {}): TreeEntry => ({ name: r.goal, host: "127.0.0.1:4000", result: r, report: "contextmachines/runs/x/report.html", ...more });

describe("a passing test", () => {
  it("is the site's line, the test's line and a line per step: mark, words, time, how it was decided", () => {
    const e = entry(result());
    assert.equal(groupLine("127.0.0.1:4000", [e], c), " ✓ [127.0.0.1:4000] (1 test) 3.2s");
    assert.deepEqual(testLines(e, c, 100, { steps: true }), ["   ✓ check the home page says Welcome to Acme 3.2s", "     ✓ do    Check the welcome heading 3.2s · measured"]);
  });

  it("a judged, weak, reached or loosened pass says so on its line in a run of several, and in the Checks row", () => {
    const judged = result({ steps: [step({ judged: { by: "second opinion", reason: "it shows", image: false }, weak: "its check already held before the test, so it proves little" })] });
    assert.match(testLines(entry(judged), c, 200)[0]!, /3\.2s · judged by AI · proves little$/);
    assert.match(testLines(entry(judged), c, 200, { steps: true })[1]!, /3\.2s · judged by AI · proves little$/);
    assert.equal(checksWords([judged]), "1 judged by AI · 1 proves little");
    assert.deepEqual(honestWords(result({ passKind: "reached", reached: "reached the page" })), ["reached the page only"]);
    assert.deepEqual(honestWords(result({ passKind: "weak" })), ["its checks measured little"]);
    assert.deepEqual(honestWords(result({ passKind: "judged", goalJudge: { verdict: "holds", reason: "the todo shows" } }), { steps: true }), ["judged by AI"], "the goal judge, no step judged: said on the test's line");
    assert.deepEqual(honestWords(result({ loosened: "check loosened by person" })), ["check loosened by person"]);
    assert.equal(checksWords([result({ passKind: "reached" })]), "1 measured · 1 reached the page only");
    assert.equal(checksWords([failed]), undefined, "no step passed: no Checks row");
  });

  it("a step that proves little says so once: the tag on its line, only why under it", () => {
    const weak = result({ steps: [step({ weak: "its check already held before the test, so it proves little" })] });
    const lines = testLines(entry(weak), c, 200, { steps: true });
    assert.match(lines[1]!, /· proves little$/);
    assert.equal(lines[2], "     step 1: its check already held before the test");
    assert.equal(lines.join("\n").match(/proves little/g)!.length, 1);
  });

  it("a test tried more than once takes the time of every try, on its line and its site's", () => {
    const e = entry(result({ ms: 3200 }), { ms: 9400 });
    assert.match(groupLine("127.0.0.1:4000", [e, entry(result({ ms: 1000 }))], c), / 10\.4s$/);
    assert.match(testLines(e, c, 100)[0]!, / 9\.4s$/);
  });

  it("the goal parts the plan said NOT CHECKED are said again in the Checks row", () => {
    assert.equal(checksWords([result()], { notChecked: 1 }), "1 measured · 1 goal part only the end check looked for");
    assert.equal(checksWords([failed], { notChecked: 2 }), "2 goal parts only the end check looked for", "said with no step passed too");
    assert.equal(stillNotChecked(result({ answer: { kind: "fact", text: "£12 a month" } as never }), 1), 0, "a proven answer measured it");
    assert.equal(stillNotChecked(result(), 1), 1);
    assert.equal(stillNotChecked(failed, 1), 1);
  });

  it("a long name is cut so the line never wraps; the words after it never are", () => {
    const long = entry(result({ steps: [step({ judged: { by: "check", reason: "r", image: false } })] }), { name: "a goal ".repeat(30), tail: ["replayed"] });
    const [line] = testLines(long, c, 60);
    assert.ok(visibleWidth(line!) <= 60, line!);
    assert.match(line!, /… 3\.2s · judged by AI · replayed$/);
  });

  it("what a find read off the page, and the run's notes, under it whole", () => {
    const lines = testLines(entry(result({ found: { text: "Found: Pro £12 a month", kind: "text" } as never, notReloaded: "not checked after reload: nothing it saved" })), c, 200);
    assert.ok(lines.includes("     Found: Pro £12 a month"));
    assert.ok(lines.includes("     note: not checked after reload: nothing it saved"));
  });
});

describe("a test that didn't pass", () => {
  it("in the tree: its line, its reason on one line (cut at a terminal), its failing step with what it checked", () => {
    const lines = testLines(entry(failed), c, 80, { steps: true });
    assert.equal(lines[0], "   ✗ check the home page says the Pro plan costs £20 a month 8.9s");
    assert.match(lines[1]!, /^ {5}→ "Pro plan costs £20 a month" isn't on the page.*…$/);
    assert.ok(visibleWidth(lines[1]!) <= 80);
    assert.equal(lines[2], '     ✗ check the page shows "Pro plan costs £20 a month" 8.9s · measured');
  });

  it("its section says it all, whole: headline, expected, saw, the step, where, report, what to do", () => {
    const text = sectionLines([entry(failed)], c, 100, { shown: (p) => p }).join("\n");
    assert.match(text, /⎯+ Failed 1 ⎯+/);
    assert.match(text, /\n FAIL \[127\.0\.0\.1:4000\] check the home page says the Pro plan costs £20 a month\nStep 1 of 1: Check Pro plan price\nexpected: the page shows "Pro plan costs £20 a month"\nsaw: /);
    assert.match(text.replace(/\n/g, " "), /Add to basket"/, "the whole of what it saw, wrapped, never cut");
    assert.match(text, /\n {5}1\| do {4}Read the home page and confirm it says the Pro plan costs £20 a month\.\n {6}\| check the page shows "Pro plan costs £20 a month" {3}measured\n {6}\| \^\n/);
    assert.match(text, /\n ❯ at 127\.0\.0\.1:4000\n ❯ report contextmachines\/runs\/x\/report\.html\n {3}next: Watch the run/);
    assert.match(text, /⎯\[1\/1\]⎯$/);
  });

  it("notes are said whole in the section, never cut, and in a log nothing is cut at all", () => {
    const long = "x ".repeat(200).trim();
    const text = sectionLines([entry(failed, { notes: [long] })], c, 10_000, { shown: (p) => p }).join("\n");
    assert.ok(text.includes(`note: ${long}`));
    const tree = testLines(entry(result({ ...failed, steps: [{ ...failed.steps[0]!, evidence: { expected: "e", found: long } }] })), c, 10_000);
    assert.ok(tree[1]!.includes(long), "a log's reason line is whole");
  });

  it("NOT SURE in amber, BLOCKED with the fix as plain words, in that order after FAIL, each counted", () => {
    const unsure = result({ goal: "add a todo and check it stays", verdict: "not_sure", passed: 1, proof: { status: "failed", why: "the todo was gone after a fresh load" } as never });
    const blocked = result({ goal: "sign in and open billing", verdict: "blocked", passed: 0, steps: [step({ verdict: "blocked", reason: "the site didn't let it in (bot check)" })] });
    const text = sectionLines([entry(blocked, { fix: "Try its staging address." }), entry(unsure), entry(failed)], c, 100, { shown: (p) => p }).join("\n");
    assert.ok(text.indexOf("Failed 1") < text.indexOf("Not sure 1") && text.indexOf("Not sure 1") < text.indexOf("Blocked 1"));
    assert.match(text, /NOT SURE \[127\.0\.0\.1:4000\] add a todo and check it stays\nEvery step passed, but what was saved didn't show after a fresh load\nsaw: the todo was gone after a fresh load/);
    assert.match(text, /\n {3}fix: Try its staging address\./);
    assert.match(text, /\[1\/3\][\s\S]*\[2\/3\][\s\S]*\[3\/3\]/);
    const on = colors(true);
    assert.match(sectionLines([entry(unsure)], on, 100, { shown: (p) => p }).join("\n"), /\x1b\[33mEvery step passed/);
  });

  it("the summary ends with a row for each, so the end of a log says what broke", () => {
    const rows = notPassedRows([entry(failed), entry(result()), { name: "gone", host: "h", couldNot: "the browser closed" }], c, 100);
    assert.deepEqual(rows, [
      "",
      "     Failed  ✗ check the home page says the Pro plan costs £20 a month",
      "               Step 1 of 1: Check Pro plan price",
      "Couldn't run ✗ gone",
      "               the browser closed",
    ]);
  });

  it("a test that couldn't run is labelled so, red, apart from one deliberately not run, dim", () => {
    const on = colors(true);
    const rows = notPassedRows([{ name: "gone", host: "h", couldNot: "the browser closed" }, { name: "skipped", host: "h", notRun: "the site's bot check stopped an earlier test" }], on, 100);
    const couldNot = rows.find((l) => l.includes("gone"))!;
    const notRun = rows.find((l) => l.includes("skipped"))!;
    assert.match(couldNot, /Couldn't run/);
    assert.match(couldNot, /\x1b\[31m✗/, "a red cross");
    assert.match(notRun, /Not run/);
    assert.doesNotMatch(notRun, /Couldn't run/);
    assert.match(notRun, /\x1b\[2m–/, "a dim dash");
    // Every value starts at one column, the wider label too.
    const plain = notPassedRows([{ name: "gone", host: "h", couldNot: "x" }, { name: "skipped", host: "h", notRun: "y" }], c, 100);
    assert.equal(plain[1]!.indexOf("✗"), plain[3]!.indexOf("–"));
  });
});

describe("the summary rows", () => {
  it("labels right-aligned, values at one column; failed first, then passed, then the total", () => {
    assert.equal(row("Tests", testsWords(tallyOf([entry(failed), entry(result())]), c), c, 100)[0], "      Tests  1 failed | 1 passed (2)");
    assert.equal(row("Duration", "17.7s", c, 100)[0], "   Duration  17.7s");
    assert.equal(LABEL_WIDTH, 11);
    assert.equal(testsWords({ passed: 2, failed: 0, notSure: 1, blocked: 1, couldNot: 0, notRun: 1, flaky: 1 }, c), "1 not sure | 1 blocked | 1 not run | 2 passed (1 flaky) (5)");
    assert.equal(testsWords({ passed: 1, failed: 0, notSure: 0, blocked: 0, couldNot: 0, notRun: 0 }, c, 5), "1 passed (5)", "while a run goes, counted against all it will run");
    assert.equal(stepsWords(failed.steps, c), "1 failed | 0 passed (1)");
  });

  it("a path that would wrap is cut in its middle only where it is a link, which opens it whole", () => {
    const path = `contextmachines/runs/${"check-the-home-page-says-welcome-".repeat(3)}/20261130-205313/report.html`;
    const links = { file: (p: string) => `file:///w/${p}` };
    const linked = pathLink(path, path, 60, links);
    assert.ok(linked.includes(`file:///w/${path}`), "the link has it whole");
    const words = linked.replace(/\x1b\]8;;[^\x1b]*\x1b\\/g, "");
    assert.equal(visibleWidth(words), 60);
    assert.match(words, /^contextmachines\/runs\/.*….*\/report\.html$/);
    assert.equal(pathLink(path, path, 60, undefined), path, "no link: whole, so it can be copied");
    assert.equal(pathLink("a/report.html", "a/report.html", 60, links), "\x1b]8;;file:///w/a/report.html\x1b\\a/report.html\x1b]8;;\x1b\\", "one that fits is whole");
  });

  it("a long value goes on under itself, never back at the margin", () => {
    const lines = row("Saved", `contextmachines/tests/127.0.0.1-4000/check.json · ${"next run replays it ".repeat(6)}`, c, 80);
    assert.ok(lines.length > 1);
    for (const l of lines.slice(1)) assert.match(l, /^ {13}\S/);
  });
});

describe("the header and the badges", () => {
  it("one badge line, then what it runs on, dim; without colour the badges are words", () => {
    assert.deepEqual(headerLines({ version: "1.0.0", project: "~/acme", about: ["127.0.0.1:4000 · AI: your Claude Code sign-in"] }, c, 100), ["", " TEST contextmachines 1.0.0 ~/acme", "      127.0.0.1:4000 · AI: your Claude Code sign-in", ""]);
    assert.equal(siteBadge("127.0.0.1:4000", c), "[127.0.0.1:4000]");
    assert.equal(verdictBadge("fail", c), "FAIL");
    const on = colors(true);
    assert.equal(siteBadge("h", on), "\x1b[103;30m h \x1b[39;49m");
    assert.match(verdictBadge("not_sure", on), /\x1b\[43;30m NOT SURE /);
    assert.doesNotMatch([siteBadge("h", on), verdictBadge("fail", on), verdictBadge("blocked", on)].join(""), /\x1b\[[\d;]*[34]8;[25];/, "never a custom colour");
  });
});

describe("the plan before it runs", () => {
  it("the goal on the site's line, each step's do and check with a pending mark, NOT CHECKED amber, the card's words", () => {
    const built = buildView({ goal: "how much is the Pro plan?", url: "https://example.com/", steps: [{ title: "Open pricing", intent: "Press the Free and Pro link", check: { kind: "url_contains", text: "/pricing" } }] }, { state: "planned" });
    const view = { ...built, bullets: [{ letter: "a", words: "price shows a value on Pro plan", steps: [] }] };
    const lines = planLines(view, c, 100, { host: "example.com", card: "I will check: price shows a value on Pro plan" });
    assert.equal(lines[0], " ○ [example.com] how much is the Pro plan?");
    assert.equal(lines[1], "     ○ do    Press the Free and Pro link");
    assert.match(lines[2]!, /^ {5}○ check the address contains "\/pricing" {3}measured$/);
    assert.equal(lines.at(-1), "   NOT CHECKED price shows a value on Pro plan · only the goal's end check looks for it", "on one line, and the card's words aren't said again");
    // A card that says more than the parts no step checks is kept.
    const more = planLines(view, c, 100, { host: "example.com", card: "I will check: price shows a value on Pro plan; it gets to /pricing" });
    assert.equal(more.at(-1), "   I will check: price shows a value on Pro plan; it gets to /pricing");
    for (const l of planLines(view, c, 60, { host: "example.com" })) assert.ok(visibleWidth(l) <= 60, l);
  });

  it("the badges start the line, as their own space is on them; without colour, one space before the words", () => {
    const on = colors(true);
    assert.match(headerLines({ version: "1.0.0", project: "~/acme", about: [] }, on, 100)[1]!, /^\x1b\[1m\x1b\[46;30m TEST /);
    assert.match(sectionLines([entry(failed)], on, 100, { shown: (p) => p }).find((l) => l.includes(" FAIL "))!, /^\x1b\[1m\x1b\[41;30m FAIL /);
  });

  it("counts the rows it takes, so the live area can take its place", () => {
    assert.equal(rowsTaken(["a", "b".repeat(150), ""], 100), 4);
  });

  it("the plan is erased for the live area only when all of it is still on the screen", () => {
    const plan = ["a", "b".repeat(150), ""];
    assert.equal(eraseWritten(plan, 1, { columns: 100, rows: 40 }), "\x1b[5F\x1b[0J", "4 rows and the question's");
    assert.equal(eraseWritten(plan, 1, { columns: 100, rows: 5 }), "", "taller than the screen: left as it is");
    assert.equal(eraseWritten(plan, 1, { columns: 100 }), "", "a screen of no known height: left");
  });
});
