// A control's state, measured (element_state), and a dropdown's chosen value for element_visible:
// - "Choose Option 2 in the dropdown and check it is selected": a native <select> that chose Option 2
//   failed element_visible {combobox, "Option 2"}, which compared the value to the box's name.
// - "Tick checkbox 1 and check both are ticked": element_visible shows only that a box is there, and
//   the boxes had no names of their own, only words written beside them.
// Traps: an unticked box never passes "checked"; a list that holds an option it hasn't chosen never passes.
//   node --test cli/element-state.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { expected, verify } from "../packages/scanner/src/tester/check.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { planProblem, valueCheckName } from "../packages/scanner/src/tester/run.ts";
import type { Check } from "../packages/scanner/src/tester/types.ts";

const BOXES = `<!doctype html><form id="f"><input type="checkbox"> checkbox 1<br><input type="checkbox" checked> checkbox 2</form>
<label><input type="checkbox" id="terms"> Accept the terms</label>
<div role="switch" aria-checked="false" tabindex="0" aria-label="Dark mode">Dark mode</div>
<button aria-pressed="true">Bold</button><button aria-expanded="false">Menu</button>
<details><summary>More</summary>hidden words</details>`;

const SELECT = (chosen: string) => `<!doctype html><h3>Dropdown List</h3><select id="d">
<option value="" disabled ${chosen ? "" : "selected"}>Please select an option</option>
<option value="1" ${chosen === "1" ? "selected" : ""}>Option 1</option><option value="2" ${chosen === "2" ? "selected" : ""}>Option 2</option></select>`;

/** An ARIA combobox: its list open (every option showing, the one under the pointer marked), or closed showing its value. */
const ARIA_BOX = (open: boolean, value: string) => `<!doctype html><label for="c">Fruit</label>
<input id="c" role="combobox" aria-controls="lb" aria-expanded="${open}" value="${value}">
<ul id="lb" role="listbox" ${open ? "" : "hidden"}><li role="option" aria-selected="${open}">Banana</li><li role="option">Cherry</li></ul>`;

let browser: Browser;
let page: Page;
before(async () => {
  browser = await launch();
  page = await browser.newPage();
});
after(async () => {
  await browser?.close();
});

const st = (role: string, name: string, state: string) => checkFrom({ kind: "element_state", role, name, text: state }) as Check;
const holds = async (c: Check) => (await verify(page, c, 0)).ok;

describe("element_state parsing", () => {
  it("reads the state from text (the planner's field) or state (a saved test)", () => {
    assert.deepEqual(checkFrom({ kind: "element_state", role: "checkbox", name: "a", text: "Checked" }), { kind: "element_state", role: "checkbox", name: "a", state: "checked" });
    assert.deepEqual(checkFrom({ kind: "element_state", role: "checkbox", name: "", state: "unchecked" }), { kind: "element_state", role: "checkbox", name: "", state: "unchecked" });
  });
  it("refuses an unknown state or no role", () => {
    assert.equal(checkFrom({ kind: "element_state", role: "checkbox", name: "a", text: "shiny" }), undefined);
    assert.equal(checkFrom({ kind: "element_state", role: "", name: "a", text: "checked" }), undefined);
  });
  it("is a plan check, and says what it expects", () => {
    assert.equal(planProblem([{ title: "Tick it", intent: "Tick checkbox 1", check: st("checkbox", "checkbox 1", "checked") }], "tick checkbox 1"), undefined);
    assert.match(expected(st("checkbox", "", "checked")), /every checkbox showing is ticked/);
  });
});

describe("element_state, measured", () => {
  it("names a box by the words written beside it, and reads its tick", async () => {
    await page.setContent(BOXES);
    assert.equal(await holds(st("checkbox", "checkbox 2", "checked")), true);
    assert.equal(await holds(st("checkbox", "checkbox 1", "unchecked")), true);
  });
  it("TRAP: an unticked box never passes checked", async () => {
    await page.setContent(BOXES);
    const v = await verify(page, st("checkbox", "checkbox 1", "checked"), 0);
    assert.equal(v.ok, false);
    assert.match(v.found, /not ticked/);
    assert.equal(await holds(st("checkbox", "Accept the terms", "checked")), false);
  });
  it("TRAP: every box must be ticked for a check with no name; ticking the last one makes it hold", async () => {
    await page.setContent(BOXES);
    assert.equal(await holds(st("checkbox", "", "checked")), false);
    await page.locator("#f input").first().check();
    await page.locator("#terms").check();
    assert.equal(await holds(st("checkbox", "", "checked")), true);
    assert.equal(await holds(st("checkbox", "checkbox 1", "checked")), true);
  });
  it("TRAP: a box that isn't on the page never passes", async () => {
    await page.setContent(BOXES);
    assert.equal(await holds(st("checkbox", "checkbox 3", "unchecked")), false);
    assert.equal(await holds(st("radio", "", "unchecked")), false);
  });
  it("reads aria-checked, aria-pressed, aria-expanded and details", async () => {
    await page.setContent(BOXES);
    assert.equal(await holds(st("switch", "Dark mode", "unchecked")), true);
    assert.equal(await holds(st("switch", "Dark mode", "checked")), false);
    assert.equal(await holds(st("button", "Bold", "pressed")), true);
    assert.equal(await holds(st("button", "Menu", "collapsed")), true);
    assert.equal(await holds(st("button", "Menu", "expanded")), false);
    assert.equal(await holds(st("button", "Menu", "pressed")), false);
    await page.locator("summary").click();
    assert.equal(await holds(st("group", "", "expanded")), true);
  });
  it("a select's chosen option is selected; TRAP: one only listed is not", async () => {
    await page.setContent(SELECT("1"));
    assert.equal(await holds(st("combobox", "Option 2", "selected")), false);
    assert.equal(await holds(st("option", "Option 2", "selected")), false);
    await page.selectOption("#d", "2");
    assert.equal(await holds(st("combobox", "Option 2", "selected")), true);
    assert.equal(await holds(st("option", "Option 2", "selected")), true);
  });
});

describe("element_visible on a combobox or listbox, by the value it shows", () => {
  const vis = (name: string, role = "combobox"): Check => ({ kind: "element_visible", role, name });
  it("passes once the select has chosen it", async () => {
    await page.setContent(SELECT(""));
    await page.selectOption("#d", "2");
    assert.equal(await holds(vis("Option 2")), true);
  });
  it("TRAP: a select whose list holds the option but hasn't chosen it fails", async () => {
    await page.setContent(SELECT("1"));
    assert.equal(await holds(vis("Option 2")), false);
    await page.setContent(SELECT(""));
    assert.equal(await holds(vis("Option 2")), false);
  });
  it("an ARIA combobox showing the value passes", async () => {
    await page.setContent(ARIA_BOX(false, "Banana"));
    assert.equal(await holds(vis("Banana")), true);
  });
  it("TRAP: an open ARIA list with the option under the pointer, nothing chosen, fails", async () => {
    await page.setContent(ARIA_BOX(true, ""));
    assert.equal(await holds(vis("Banana")), false);
    assert.equal(await holds(vis("Cherry")), false);
    assert.equal(await holds(st("combobox", "Banana", "selected")), false);
  });
});

describe("a check on a box's chosen value, typed by the test itself", () => {
  it("TRAP: names the value, so words the test typed into the box prove little (NOT SURE, never PASS)", () => {
    assert.equal(valueCheckName({ kind: "element_visible", role: "combobox", name: "Banana" }), "Banana");
    assert.equal(valueCheckName(st("combobox", "Banana", "selected")), "Banana");
    assert.equal(valueCheckName(st("listbox", "Banana", "selected")), "Banana");
  });
  it("leaves every other check alone", () => {
    assert.equal(valueCheckName({ kind: "element_visible", role: "button", name: "Save" }), "");
    assert.equal(valueCheckName(st("checkbox", "Banana", "checked")), "");
    assert.equal(valueCheckName(st("combobox", "Fruit", "expanded")), "");
  });
});
