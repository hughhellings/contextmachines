// element_state and field_value (what a field holds):
// - A step that ticks or picks and then saves, checked only by the state it set itself, proves nothing
//   (the form shows it before any save): the plan is sent back, and a run of it is weak (NOT SURE at the end).
// - A name-less element_state keeps the goal's count ("both" = 2), reads every element (none skipped
//   past the 40th), and more than MAX_READ is NOT SURE, never a guess.
// - disabled / enabled are measured (no AI needed for "the button is greyed out").
// - A chosen-value check on a combobox is only "own words" when the test typed exactly that value.
// - field_value reads a field's value (a date picker's), which page text never shows.
//   node --test cli/state-value-checks.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { expected, MAX_READ, sameFieldValue, verify } from "../packages/scanner/src/tester/check.ts";
import { JUDGE_WORTHY } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { checkGuesses, checksOwnWords, countAsked, planProblem, typedIsOwn } from "../packages/scanner/src/tester/run.ts";
import { expectedOf } from "../action/ci/report.ts";
import type { Check, PlannedStep } from "../packages/scanner/src/tester/types.ts";

const st = (role: string, name: string, state: string, count?: number) => checkFrom({ kind: "element_state", role, name, text: state, ...(count ? { count } : {}) }) as Check;
const fv = (role: string, name: string, value: string) => checkFrom({ kind: "field_value", role, name, text: value }) as Check;
const step = (title: string, intent: string, check: Check): PlannedStep => ({ title, intent, check });
const KNOWN = { text: "", addresses: "", paths: [] as string[] };

describe("parsing", () => {
  it("element_state takes a count only with no name, and 0 means none asked", () => {
    assert.deepEqual(checkFrom({ kind: "element_state", role: "checkbox", name: "", text: "checked", count: 2 }), { kind: "element_state", role: "checkbox", name: "", state: "checked", count: 2 });
    assert.deepEqual(checkFrom({ kind: "element_state", role: "checkbox", name: "", text: "checked", count: 0 }), { kind: "element_state", role: "checkbox", name: "", state: "checked" });
    assert.deepEqual(checkFrom({ kind: "element_state", role: "checkbox", name: "A", text: "checked", count: 2 }), { kind: "element_state", role: "checkbox", name: "A", state: "checked" });
    assert.equal((checkFrom({ kind: "element_state", role: "button", name: "Go", text: "disabled" }) as Check).kind, "element_state");
  });
  it("field_value takes its value from text or value, and only a field role", () => {
    assert.deepEqual(fv("textbox", "Date", "03/15/2025"), { kind: "field_value", role: "textbox", name: "Date", value: "03/15/2025" });
    assert.deepEqual(checkFrom({ kind: "field_value", role: "Combobox", name: "Size", value: "Large" }), { kind: "field_value", role: "combobox", name: "Size", value: "Large" });
    assert.equal(checkFrom({ kind: "field_value", role: "button", name: "Date", text: "x" }), undefined);
    assert.equal(checkFrom({ kind: "field_value", role: "textbox", name: "Date", text: "" }), undefined);
  });
  it("says what it expects, here and in the CI report", () => {
    assert.match(expected(st("checkbox", "", "checked", 2)), /at least 2 checkboxes showing are ticked/);
    assert.match(expected(fv("textbox", "Date", "03/15/2025")), /the textbox "Date" holds "03\/15\/2025"/);
    assert.match(expected(st("button", "Send", "disabled")), /disabled/);
    assert.equal(expectedOf({ kind: "element_state", role: "checkbox", name: "Email me", state: "checked" }), 'the checkbox "Email me" is ticked');
    assert.equal(expectedOf({ kind: "element_state", role: "checkbox", name: "", state: "checked", count: 2 }), "at least 2 checkboxes showing are ticked");
    assert.equal(expectedOf({ kind: "field_value", role: "textbox", name: "Date", value: "03/15/2025" }), 'the textbox "Date" holds "03/15/2025"');
  });
  it("enabled/disabled are measured now, so they no longer make a judged check worth asking", () => {
    assert.equal(JUDGE_WORTHY.test("check the Send button is disabled"), false);
    assert.equal(JUDGE_WORTHY.test("check the Send button is enabled"), false);
  });
});

describe("the goal's count on a name-less element_state", () => {
  it("reads both, numbers and all", () => {
    assert.equal(countAsked("check both checkboxes are ticked"), 2);
    assert.equal(countAsked("tick 3 checkboxes"), 3);
    assert.equal(countAsked("select two options"), 2);
    assert.equal(countAsked("tick all the boxes"), "all");
    assert.equal(countAsked("tick the box"), undefined);
  });
  it("TRAP: a plan for 'both' with no count is sent back; with count 2 it stands; 'all' needs none", () => {
    const c0 = st("checkbox", "", "checked");
    assert.match(planProblem([step("Tick both boxes", "Tick both checkboxes", c0)], "tick both checkboxes") ?? "", /give count 2/);
    assert.equal(planProblem([step("Tick both boxes", "Tick both checkboxes", st("checkbox", "", "checked", 2))], "tick both checkboxes"), undefined);
    assert.equal(planProblem([step("Tick every box", "Tick all checkboxes", c0)], "tick all checkboxes"), undefined);
  });
});

describe("a save step checked by a state it set itself", () => {
  const save = step("Tick updates and save", "Tick 'Email me updates' and press Save", st("checkbox", "Email me updates", "checked"));
  it("TRAP: is the step's own (sent back by checkGuesses)", () => {
    assert.equal(checksOwnWords(save), true);
    assert.equal(checksOwnWords(step("Pick a plan and save", "Choose Plan B in the dropdown and press Save", st("combobox", "Plan B", "selected"))), true);
    assert.match(checkGuesses([save], "tick email me updates and save", KNOWN).join(" "), /state the step sets itself/);
  });
  it("a step that only ticks (no save) is measured by that state, and a disabled check is never own", () => {
    assert.equal(checksOwnWords(step("Tick updates", "Tick 'Email me updates'", st("checkbox", "Email me updates", "checked"))), false);
    assert.deepEqual(checkGuesses([step("Tick updates", "Tick 'Email me updates'", st("checkbox", "Email me updates", "checked"))], "tick email me updates", KNOWN), []);
    assert.equal(checksOwnWords(step("Submit the form", "Press Submit", st("button", "Submit", "disabled"))), false);
  });
  it("TRAP: field_value of the value the save step types itself is own words", () => {
    assert.equal(checksOwnWords(step("Enter the date and save", "Type 03/15/2025 in Date and press Save", fv("textbox", "Date", "03/15/2025"))), true);
  });
});

describe("typed words that make a check its own", () => {
  it("TRAP: a field_value the test typed itself is own", () => {
    assert.equal(typedIsOwn(fv("textbox", "Date", "03/15/2025"), ["03/15/2025"]), true);
    assert.equal(typedIsOwn(fv("textbox", "Date", "03/15/2025"), []), false);
  });
  it("a combobox's chosen value is own only when the test typed exactly it", () => {
    const vis: Check = { kind: "element_visible", role: "combobox", name: "Banana" };
    assert.equal(typedIsOwn(vis, ["Banana"]), true);
    assert.equal(typedIsOwn(vis, []), false);
    assert.equal(typedIsOwn(st("combobox", "Banana", "selected"), ["ban"]), false);
    assert.equal(typedIsOwn({ kind: "element_visible", role: "combobox", name: "Search" }, ["search shoes"]), false);
  });
  it("text_visible keeps its rule (typed words holding the check's words)", () => {
    assert.equal(typedIsOwn({ kind: "text_visible", text: "shoes" }, ["red shoes"]), true);
  });
});

describe("sameFieldValue", () => {
  it("matches case and spaces aside, and a date written two ways", () => {
    assert.equal(sameFieldValue(" Large ", "large"), true);
    assert.equal(sameFieldValue("2025-03-15", "03/15/2025"), true);
    assert.equal(sameFieldValue("3/15/2025", "03/15/2025"), true);
    assert.equal(sameFieldValue("2025-03-15", "15/03/2025"), true);
  });
  it("TRAP: never a different value, nor a day and month that could be either way round", () => {
    assert.equal(sameFieldValue("2025-03-16", "03/15/2025"), false);
    assert.equal(sameFieldValue("2025-04-03", "03/04/2025"), false);
    assert.equal(sameFieldValue("", "03/15/2025"), false);
    assert.equal(sameFieldValue("Larger", "Large"), false);
  });
});

let browser: Browser;
let page: Page;
before(async () => {
  browser = await launch();
  page = await browser.newPage();
});
after(async () => {
  await browser?.close();
});
const holds = async (c: Check) => (await verify(page, c, 0)).ok;

describe("measured in the page", () => {
  it("TRAP: 'both' with only one box showing fails; two ticked pass", async () => {
    await page.setContent(`<!doctype html><input type="checkbox" checked> One`);
    assert.equal(await holds(st("checkbox", "", "checked", 2)), false);
    assert.equal(await holds(st("checkbox", "", "checked")), true);
    await page.setContent(`<!doctype html><input type="checkbox" checked> One<br><input type="checkbox" checked> Two<br><input type="checkbox"> Remember me`);
    assert.equal(await holds(st("checkbox", "", "checked", 2)), true);
    assert.equal(await holds(st("checkbox", "", "checked", 3)), false);
    assert.equal(await holds(st("checkbox", "", "checked")), false);
  });
  it("TRAP: every box is read, a 50th unticked one too", async () => {
    const boxes = Array.from({ length: 50 }, (_, i) => `<input type="checkbox" ${i < 49 ? "checked" : ""}> box ${i + 1}<br>`).join("");
    await page.setContent(`<!doctype html>${boxes}`);
    assert.equal(await holds(st("checkbox", "", "checked")), false);
  });
  it("more than MAX_READ elements is NOT SURE, never a pass or a fail", async () => {
    const boxes = Array.from({ length: MAX_READ + 5 }, () => `<input type="checkbox" checked>`).join("");
    await page.setContent(`<!doctype html>${boxes}`);
    const v = await verify(page, st("checkbox", "", "checked"), 0);
    assert.equal(v.ok, false);
    assert.equal(v.unsure, true);
  });
  it("reads disabled and enabled (native, a disabled fieldset, aria-disabled)", async () => {
    await page.setContent(`<!doctype html><button disabled>Send</button><button>Save</button><fieldset disabled><button>Inner</button></fieldset><div role="button" aria-disabled="true" tabindex="0">Fake</div>`);
    assert.equal(await holds(st("button", "Send", "disabled")), true);
    assert.equal(await holds(st("button", "Send", "enabled")), false);
    assert.equal(await holds(st("button", "Save", "enabled")), true);
    assert.equal(await holds(st("button", "Save", "disabled")), false);
    assert.equal(await holds(st("button", "Inner", "disabled")), true);
    assert.equal(await holds(st("button", "Fake", "disabled")), true);
  });
  it("field_value reads a date field's value (which page text never shows)", async () => {
    await page.setContent(`<!doctype html><label>Date <input id="d" type="text"></label><label>When <input id="w" type="date"></label>`);
    assert.equal(await holds(fv("textbox", "Date", "03/15/2025")), false);
    await page.evaluate(() => {
      (document.getElementById("d") as HTMLInputElement).value = "03/15/2025";
      (document.getElementById("w") as HTMLInputElement).value = "2025-03-15";
    });
    assert.equal(await holds(fv("textbox", "Date", "03/15/2025")), true);
    assert.equal(await holds(fv("textbox", "", "03/15/2025")), true);
    assert.equal(await holds({ kind: "text_visible", text: "03/15/2025" }), false);
    const v = await verify(page, fv("textbox", "Date", "03/16/2025"), 0);
    assert.equal(v.ok, false);
    assert.match(v.found, /holds "03\/15\/2025"/);
  });
  it("field_value reads a select's chosen option, never one only listed", async () => {
    await page.setContent(`<!doctype html><label>Size <select id="s"><option>Small</option><option>Large</option></select></label>`);
    assert.equal(await holds(fv("combobox", "Size", "Large")), false);
    await page.selectOption("#s", "Large");
    assert.equal(await holds(fv("combobox", "Size", "Large")), true);
  });
  it("TRAP: a field that isn't there, or is hidden, fails", async () => {
    await page.setContent(`<!doctype html><label style="display:none">Date <input value="03/15/2025"></label>`);
    assert.equal(await holds(fv("textbox", "Date", "03/15/2025")), false);
    assert.equal(await holds(fv("spinbutton", "Qty", "2")), false);
  });
});
