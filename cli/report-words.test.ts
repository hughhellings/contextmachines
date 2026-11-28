// report.html in plain words: the engine's reasons, action errors and the AI judge's answers are shown
// without element numbers, words meant for the AI, names of the tester's own parts or raw role names; a
// passed step's note is muted, never an amber warning; the fresh-load proof and the final goal check are
// shown; a blocked step says the safety rule is deliberate and what to do.
// TRAPS: the site's own words in quotes are never changed; result.json keeps the engine's words.
//   node --test cli/report-words.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BROWSER_KEPT } from "../packages/scanner/src/tester/proof.ts";
import type { StepResult, TestResult } from "../packages/scanner/src/tester/types.ts";
import { blockedNote, missedTry, passedNote, plainFound, plainRoles, plainWords, wholeWords } from "./report-words.ts";
import { confirmSection, testReportPage } from "./test-report.ts";

const NO_JARGON = /\be\d{1,4}\b|snapshot|outline|loop guard|AI was stuck|use fill|try other words|spinbutton|menuitem|columnheader|\(\(|\)\)/;

describe("plain words for the report", () => {
  it("hints written for the AI become what happened", () => {
    const s = plainWords(`the AI's answers couldn't be used: "" isn't an element on the page now: use a number from the latest snapshot, like e12`);
    assert.equal(s, "the AI kept pointing at controls that weren't on the page, so the step couldn't go on");
    assert.equal(plainWords("nothing that takes typing has focus: click the field first, or use fill"), "typing went nowhere: no field had focus");
    const scrolled = plainWords("'Total' is already on screen (in 'Totals'), and scrolling on 3 times showed it nowhere else: if that isn't what you want, it may come only after an action (a button, a filter), or try other words");
    assert.doesNotMatch(scrolled, NO_JARGON);
    assert.match(scrolled, /showed it nowhere else$/);
  });

  it("the judge's words for what it saw become the page; element numbers and bracketed states go", () => {
    const s = plainWords(`The test record shows 'Add Element' was clicked twice. The page outline lists exactly two buttons named "Delete" (e18 and e19), not three`);
    assert.equal(s, `The list of what was done shows 'Add Element' was clicked twice. The page lists exactly two buttons named "Delete", not three`);
    assert.equal(plainWords(`"Disabled" (e15, marked [disabled]) and "Enabled" (e18)`), `"Disabled" (disabled) and "Enabled"`);
    assert.equal(plainWords(`the snapshot and picture both show "0 items left!"`), `the page and picture both show "0 items left!"`);
  });

  it("the tester's own parts are named for what they did", () => {
    const s = plainWords(`the check didn't hold: the address contains "404" (the loop guard stopped it: the same action (scrolling to '404 Not Found') 4 times on an unchanged page)`);
    assert.equal(s, `the check didn't hold: the address contains "404" (the tester stopped trying: it did the same thing, scrolling to '404 Not Found', 4 times and the page didn't change)`);
    assert.match(plainWords("the loop guard stopped it: 7 scrolls in a row found nothing"), /^the tester stopped trying: it scrolled 7 times/);
  });

  it("a stuck AI that found the page says otherwise reads as a finding, not a fault; a real stall says so", () => {
    const found = plainWords(`the check didn't hold: the page shows "James Gosling" (the AI was stuck: The infobox's 'Designed by' row names Guido van Rossum, not James Gosling, so the step's pass condition cannot be met.)`);
    assert.match(found, /\(the tester looked and found: The infobox's 'Designed by' row names Guido van Rossum, not James Gosling, so what the step checks for cannot be met\.\)$/);
    assert.match(plainWords("the AI was stuck: nothing loads"), /^the tester couldn't get further: nothing loads$/);
  });

  it("the AI's claim and the browser's measure are told apart, with no stray '.;'", () => {
    const s = plainWords(`the AI was stuck: no "Python 2.7" appears, so the check cannot pass.; its check holds, but the step wasn't finished`);
    assert.doesNotMatch(s, /\.;/);
    assert.match(s, /^the tester looked and found: no "Python 2\.7" appears, so the check cannot pass; but the browser's own check of this step does hold, so it can't be called either way: look at the screenshot$/);
  });

  it("the judge-only NOT SURE is short, says no 'delete' it didn't mean, and says how to make it measurable", () => {
    const s = plainWords(`the goal asks for something to be added or saved, and no step of the plan filled it in and saved it, and only the AI judge said it was done: an AI judge alone can't pass something made or changed (the goal names nothing to look for (no quoted name), so the delete can't be counted)`);
    assert.doesNotMatch(s, /\bdelete can't|step of the plan|no quoted name|\(\(/);
    assert.match(s, /nothing the browser measured confirms it\. To make it measurable, put the name of what should show in quotes/);
  });

  it("role names, grammar by count and doubled brackets", () => {
    assert.equal(plainWords(`1 of the 2 menuitems showing aren't enabled (usable) (disabled (greyed out))`), "1 of the 2 menu items showing isn't enabled (usable): it is disabled (greyed out)");
    assert.equal(plainWords(`3 of the 4 checkboxes showing aren't ticked (not ticked)`), "3 of the 4 checkboxes showing aren't ticked: they are not ticked");
    assert.equal(plainRoles(`the spinbutton "Number" holds "42"`), `the number box "Number" holds "42"`);
    assert.equal(plainRoles(`exactly 3 columnheaders named "spinbutton" are visible`), `exactly 3 column headings named "spinbutton" are visible`);
  });

  it("a reason cut mid-word is cut back to its last whole word; the site's own '…' stays", () => {
    assert.equal(wholeWords("That leaves 2 of the 3 todos not done, which matches the foo…"), "That leaves 2 of the 3 todos not done, which matches the…");
    assert.equal(wholeWords(`the page shows "Saving now, please wait…"`), `the page shows "Saving now, please wait…"`);
  });

  it("a failed text check says the words show nowhere, not the start of the page", () => {
    assert.equal(plainFound({ kind: "text_visible", text: "4 July" }, `the page shows "Cookies on GOV.UK We use some essential cookies…"`), `"4 July" shows nowhere on the page (all of its text was searched)`);
    assert.equal(plainFound({ kind: "text_visible", text: "x" }, "the page shows no text"), "the page shows no text");
  });

  it("the browser-kept note on a pass, without its internal lead-in", () => {
    assert.equal(passedNote(`measured, ${BROWSER_KEPT}`), "Saved only in this browser (the site stores it here, not on a server), so it won't show on another device");
  });

  it("a blocked press says it is a deliberate safety rule and the way to test it", () => {
    assert.match(blockedNote(`"Remove" wasn't pressed: it reads like deleting or cancelling something`)!, /deliberate safety rule.*Before step that creates the item/);
    assert.match(blockedNote(`"Pay now" wasn't pressed: it reads like paying or moving money`)!, /deliberate safety rule/);
    assert.equal(blockedNote("the site's bot check (Cloudflare's bot check) stopped the browser"), undefined);
  });

  it("a missed first try on a passed step reads as such", () => {
    assert.equal(missedTry({ verdict: "passed" }, "no words 'User Avatar' show on the page by themselves"), "first try missed: couldn't find 'User Avatar' by its words alone; then done another way");
  });
});

const step = (over: Partial<StepResult>): StepResult => ({ n: 1, title: "Add todos", intent: "Add three todos", check: { kind: "text_visible", text: "3 items left" }, verdict: "passed", actions: [], ms: 1000, at: 1, ...over });
const result = (steps: StepResult[], over: Partial<TestResult> = {}): TestResult => ({ goal: "Add todos", url: "https://a.test/", verdict: "pass", passed: steps.length, ms: 3000, startedAt: new Date().toISOString(), actions: 1, steps, friction: [], ...over });

describe("report.html", () => {
  it("a passed step's browser-kept reason is a muted note, never an amber reason line", () => {
    const html = testReportPage(result([step({ reason: `measured, ${BROWSER_KEPT}` })]), { dir: "/nowhere" });
    assert.doesNotMatch(html, /<p class="reason">/);
    assert.match(html, /<p class="note">Saved only in this browser/);
    assert.doesNotMatch(html, /measured, kept/);
  });

  it("shows the fresh-load proof and the final goal check", () => {
    const proof = { status: "held", kind: "persists", strength: "strong", why: `after a fresh load of /todomvc/, "bread" shows 1 time, 1 more than before the save (0)` } as TestResult["proof"];
    const html = testReportPage(result([step({})], { proof, goalJudge: { verdict: "holds", reason: "The page lists Milk, Eggs and Bread" } }), { dir: "/nowhere" });
    assert.match(html, /How the goal was confirmed/);
    assert.match(html, /Kept after a fresh load<\/b> <span class="tag">measured<\/span> after a fresh load of \/todomvc\//);
    assert.match(html, /Final check by AI: the goal was met<\/b> <span class="tag">judged, not measured<\/span> The page lists Milk/);
    assert.equal(confirmSection({}), "");
    assert.match(confirmSection({ proof: { status: "unmeasured", kind: "none", why: "nothing was pressed" } as TestResult["proof"] }), /Not measured<\/b> nothing was pressed/);
  });

  it("a passed step's stale form counter and its single-box fill line aren't shown", () => {
    const html = testReportPage(result([step({ fill: { shown: 1, filled: 1, empty: [], status: ["2 items left"] } })]), { dir: "/nowhere" });
    assert.doesNotMatch(html, /2 items left|Filled 1 of 1/);
    const left = testReportPage(result([step({ verdict: "failed", fill: { shown: 3, filled: 2, empty: ["Name"], status: ["1 left to fill"] } })], { verdict: "fail" }), { dir: "/nowhere" });
    assert.match(left, /Filled 2 of 3 fields shown; left empty: Name; the form said: 1 left to fill/);
  });

  it("a passed step's missed first try is muted; a blocked step explains the rule; role names are plain", () => {
    const passed = step({ check: { kind: "field_value", role: "spinbutton", name: "Number", value: "42" }, actions: [{ label: "Hovering over 'User Avatar' item", at: 1, error: "no words 'User Avatar' show on the page by themselves" }, { label: "Clicking at (236, 314) on 'User Avatar'", at: 2 }] });
    const blocked = step({ n: 2, verdict: "blocked", reason: `"Remove" wasn't pressed: it reads like deleting or cancelling something` });
    const html = testReportPage(result([passed, blocked], { verdict: "blocked", passed: 1 }), { dir: "/nowhere" });
    assert.match(html, /<li class="missed">Hovering over &#39;User Avatar&#39; item <span class="why">\(first try missed: /);
    assert.match(html, /Passes when: the number box &quot;Number&quot; holds &quot;42&quot; <span class="tag">measured<\/span>/);
    assert.match(html, /<p class="note rule">This is a deliberate safety rule/);
  });

  it("a NOT SURE reason shows no internal words", () => {
    const html = testReportPage(result([step({ verdict: "not_sure", reason: `the AI's answers couldn't be used: "" isn't an element on the page now: use a number from the latest snapshot, like e12` })], { verdict: "not_sure", passed: 0 }), { dir: "/nowhere" });
    const reason = /<p class="reason">([^<]*)<\/p>/.exec(html)?.[1] ?? "";
    assert.match(reason, /the AI kept pointing at controls/);
    assert.doesNotMatch(reason, NO_JARGON);
  });
});
