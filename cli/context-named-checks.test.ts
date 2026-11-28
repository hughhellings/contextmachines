// Check measurement for controls with no proper accessible name, words out of reach of the page's own
// text, and words a browser alert said:
// - field_value / element_state by the words a person reads around a control: a caption written before
//   an unlabeled number box, a "Select Date" caption in the column before a date box, a todo's text in a
//   sibling <label> not tied to the box by for= (a box named "Toggle Todo" in the row "eggs").
// - text_visible inView: words inside a web component (open shadow root) in the window count as in view;
//   a step that scrolls may bring its best match into view first, never one about the first screen or
//   one that clicks something meant to bring it there.
// - text_visible: a browser alert raised by this step's own action said the words.
// Traps: two unlabeled checkboxes in two rows resolve to the right row; an unticked box in the named row
// fails; a caption with another control between it and the only box never names it; a lone box with its
// own other label is never taken for a caption elsewhere; an alert that doesn't hold the words, or a
// confirm, never passes; text covered by an overlay is never "in view".
//   node --test cli/context-named-checks.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { boxSaid, checkMayScroll, ownAlerts, verify } from "../packages/scanner/src/tester/check.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import type { Check } from "../packages/scanner/src/tester/types.ts";

let browser: Browser;
let page: Page;
before(async () => {
  browser = await launch();
  page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
});
after(async () => {
  await browser?.close();
});

const holds = async (html: string, check: Check, opts: Parameters<typeof verify>[3] = {}) => {
  await page.setContent(html);
  await page.evaluate(() => window.scrollTo(0, 0));
  return verify(page, check, 0, opts);
};

const TODOS = (eggs: boolean, milk: boolean) => `<!doctype html><ul class="todo-list">
<li><div class="view"><input class="toggle" type="checkbox" aria-label="Toggle Todo" ${milk ? "checked" : ""}><label>milk</label><button class="destroy"></button></div></li>
<li><div class="view"><input class="toggle" type="checkbox" aria-label="Toggle Todo" ${eggs ? "checked" : ""}><label>eggs</label><button class="destroy"></button></div></li>
</ul>`;
const PLAIN_ROWS = (apples: boolean) => `<!doctype html><ul>
<li><input type="checkbox" ${apples ? "checked" : ""}><label>apples</label></li>
<li><input type="checkbox" checked><label>pears</label></li></ul>`;

describe("element_state by the words around a checkbox", () => {
  it("finds the box in the row whose sibling label says the name (named 'Toggle Todo')", async () => {
    const v = await holds(TODOS(true, false), { kind: "element_state", role: "checkbox", name: "eggs", state: "checked" });
    assert.equal(v.ok, true, v.found);
    assert.match(v.found, /resolved by context/);
  });
  it("trap: the ticked box in the other row never stands for an unticked one in the named row", async () => {
    const v = await holds(TODOS(false, true), { kind: "element_state", role: "checkbox", name: "eggs", state: "checked" });
    assert.equal(v.ok, false);
    assert.match(v.found, /not ticked/);
  });
  it("two unlabeled boxes: each resolves to its own row", async () => {
    assert.equal((await holds(PLAIN_ROWS(true), { kind: "element_state", role: "checkbox", name: "apples", state: "checked" })).ok, true);
    assert.equal((await holds(PLAIN_ROWS(false), { kind: "element_state", role: "checkbox", name: "apples", state: "checked" })).ok, false);
    assert.equal((await holds(PLAIN_ROWS(false), { kind: "element_state", role: "checkbox", name: "pears", state: "checked" })).ok, true);
  });
  it("trap: a name no row says is never any box", async () => {
    const v = await holds(PLAIN_ROWS(true), { kind: "element_state", role: "checkbox", name: "bananas", state: "checked" });
    assert.equal(v.ok, false);
    assert.match(v.found, /no checkbox "bananas"/);
  });
  it("trap: a row holding two boxes names neither", async () => {
    const v = await holds(`<!doctype html><ul><li><input type="checkbox" checked><input type="checkbox"> apples</li></ul>`, { kind: "element_state", role: "checkbox", name: "apples", state: "checked" });
    assert.equal(v.ok, false);
  });
});

describe("field_value by the words around a field", () => {
  const INPUTS = (val: string) => `<!doctype html><div class="example"><h3>Inputs</h3><p>Number</p><input type="number" value="${val}"></div>`;
  it("a caption written just before an unlabeled number box names it", async () => {
    const v = await holds(INPUTS("42"), { kind: "field_value", role: "spinbutton", name: "Number", value: "42" });
    assert.equal(v.ok, true, v.found);
    assert.match(v.found, /resolved by context/);
  });
  it("trap: holding another value fails, and says what it holds", async () => {
    const v = await holds(INPUTS("41"), { kind: "field_value", role: "spinbutton", name: "Number", value: "42" });
    assert.equal(v.ok, false);
    assert.match(v.found, /"41"/);
  });
  const DATES = (a: string, b: string) => `<!doctype html><div class="row"><div class="col-3"><label>Select Date</label></div>
<div class="col-9"><div class="wrap"><div class="ic"><input type="text" value="${a}"></div></div></div></div>
<div class="row"><div class="col-3"><label>Date And Time</label></div><div class="col-9"><div class="wrap"><input type="text" value="${b}"></div></div></div>`;
  it("a caption in the column before a date box names it, not the box of the next row", async () => {
    assert.equal((await holds(DATES("03/15/2025", "x"), { kind: "field_value", role: "textbox", name: "Select Date", value: "03/15/2025" })).ok, true);
    const v = await holds(DATES("11/23/2026", "03/15/2025"), { kind: "field_value", role: "textbox", name: "Select Date", value: "03/15/2025" });
    assert.equal(v.ok, false);
    assert.match(v.found, /11\/23\/2026/);
  });
  it("placeholder and title name a field too", async () => {
    assert.equal((await holds(`<!doctype html><input placeholder="Your city" value="Leeds">`, { kind: "field_value", role: "textbox", name: "Your city", value: "Leeds" })).ok, true);
  });
  it("trap: another field between the caption and the box takes the caption", async () => {
    const v = await holds(`<!doctype html><p>Number</p><input type="text" value="x"><div><input type="number" value="42"></div>`, { kind: "field_value", role: "spinbutton", name: "Number", value: "42" });
    assert.equal(v.ok, false);
  });
  it("trap: a lone box labelled otherwise is never named by a caption elsewhere", async () => {
    const v = await holds(`<!doctype html><h2>Quantity</h2><p>Text</p><label>Age <input type="number" value="42"></label>`, { kind: "field_value", role: "spinbutton", name: "Quantity", value: "42" });
    assert.equal(v.ok, false);
  });
  it("trap: a longer caption is not the name ('Number of guests' is not 'Number')", async () => {
    const v = await holds(`<!doctype html><p>Number of guests</p><input type="number" value="42"><p>Room</p><input type="number" value="1">`, { kind: "field_value", role: "spinbutton", name: "Number", value: "42" });
    assert.equal(v.ok, false);
  });
});

describe("text_visible in view: web components and scrolling", () => {
  const SHADOW = (top: number) => `<!doctype html><body style="margin:0"><div style="height:${top}px">intro</div><code-box></code-box>
<script>customElements.define('code-box', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<pre><code><span>map</span>(callbackFn)</code></pre>'; } });</script>
<div style="height:2000px"></div></body>`;
  it("words in an open shadow root inside the window are in view", async () => {
    const v = await holds(SHADOW(100), { kind: "text_visible", text: "map(callbackFn)", inView: true });
    assert.equal(v.ok, true, v.found);
  });
  it("trap: below the fold, a check that may not scroll fails", async () => {
    const v = await holds(SHADOW(1500), { kind: "text_visible", text: "map(callbackFn)", inView: true });
    assert.equal(v.ok, false);
  });
  it("a scrolling step's check scrolls its best match into view first", async () => {
    const v = await holds(SHADOW(1500), { kind: "text_visible", text: "map(callbackFn)", inView: true }, { scroll: true });
    assert.equal(v.ok, true, v.found);
    assert.match(v.found, /scrolled into view/);
  });
  it("trap: an overlay covering the words never makes them in view, even scrolled", async () => {
    const html = `<!doctype html><body style="margin:0"><div style="height:1500px"></div><p id="t">Pricing plans</p><div style="height:2000px"></div>
<div style="position:fixed;inset:0;background:#000;z-index:9">Subscribe first</div></body>`;
    const v = await holds(html, { kind: "text_visible", text: "Pricing plans", inView: true }, { scroll: true });
    assert.equal(v.ok, false);
  });
  it("checkMayScroll: only a step that scrolls, never the first screen or a click meant to bring it", () => {
    assert.equal(checkMayScroll("Check syntax shows map(callbackFn). Scroll to the Syntax section of the reference page and look at the syntax shown there."), true);
    assert.equal(checkMayScroll("Check the banner is in view without scrolling"), false);
    assert.equal(checkMayScroll("Scroll check: the hero is above the fold"), false);
    assert.equal(checkMayScroll("Click the Back to top link and check the header is in view"), false);
    assert.equal(checkMayScroll("Press Pricing in the menu; it should scroll to the plans"), false);
    assert.equal(checkMayScroll("Look at the page to confirm the pricing section is in view"), false);
  });
});

describe("text_visible counts a browser alert this step raised", () => {
  const PAGE = `<!doctype html><p>Right-click in the box below.</p><div id="b" style="width:200px;height:100px;border:1px dashed"></div>`;
  it("an alert holding the words passes, said as an alert", async () => {
    const v = await holds(PAGE, { kind: "text_visible", text: "You selected a context menu" }, { boxes: [{ type: "alert", message: "You selected a context menu" }] });
    assert.equal(v.ok, true);
    assert.match(v.found, /a browser alert said "You selected a context menu"/);
  });
  it("trap: no alert, another alert's words, or a confirm never pass", async () => {
    const check: Check = { kind: "text_visible", text: "You selected a context menu" };
    assert.equal((await holds(PAGE, check)).ok, false);
    assert.equal((await holds(PAGE, check, { boxes: [{ type: "alert", message: "Something went wrong" }] })).ok, false);
    assert.equal((await holds(PAGE, check, { boxes: [{ type: "confirm", message: "You selected a context menu?" }] })).ok, false);
  });
  it("boxSaid is case and spaces aside, and empty for empty words", () => {
    assert.match(boxSaid([{ type: "alert", message: "Saved  OK" }], "saved ok"), /alert said/);
    assert.equal(boxSaid([{ type: "alert", message: "x" }], " "), "");
  });
});

describe("a flat label names one side only; every context match must hold", () => {
  const NAMES = (first: string, last: string) => `<!doctype html><form><label>First name</label><input value="${first}"><label>Last name</label><input value="${last}"></form>`;
  it("trap: a label after one input and before the next names only the next text input (Last name = Smith fails)", async () => {
    const v = await holds(NAMES("Smith", ""), { kind: "field_value", role: "textbox", name: "Last name", value: "Smith" });
    assert.equal(v.ok, false, v.found);
    assert.equal(v.unsure, undefined, v.found);
  });
  it("the same flat labels still name their own inputs", async () => {
    assert.equal((await holds(NAMES("Smith", "Jones"), { kind: "field_value", role: "textbox", name: "Last name", value: "Jones" })).ok, true);
    assert.equal((await holds(NAMES("Smith", "Jones"), { kind: "field_value", role: "textbox", name: "First name", value: "Smith" })).ok, true);
  });
  const BOXES = (apples: boolean, eggs: boolean) => `<!doctype html><div><input type="checkbox" ${apples ? "checked" : ""}><label>apples</label><input type="checkbox" ${eggs ? "checked" : ""}><label>eggs</label></div>`;
  it("a flat checkbox list maps each label to the box before it", async () => {
    assert.equal((await holds(BOXES(true, false), { kind: "element_state", role: "checkbox", name: "apples", state: "checked" })).ok, true);
    assert.equal((await holds(BOXES(true, false), { kind: "element_state", role: "checkbox", name: "eggs", state: "checked" })).ok, false);
    assert.equal((await holds(BOXES(false, true), { kind: "element_state", role: "checkbox", name: "eggs", state: "checked" })).ok, true);
    assert.equal((await holds(BOXES(false, true), { kind: "element_state", role: "checkbox", name: "apples", state: "checked" })).ok, false);
  });
  it("trap: words right after a box are never the next box's caption (bare text, no labels)", async () => {
    const v = await holds(`<!doctype html><div><input type="checkbox" checked> apples <input type="checkbox"> eggs</div>`, { kind: "element_state", role: "checkbox", name: "apples", state: "checked" });
    assert.equal(v.ok, true, v.found);
  });
  it("trap: two fields named alike by context, only one holding the value, is NOT SURE, never a pass", async () => {
    const html = `<!doctype html><div><span>Email</span><input value="a@example.com"></div><div><span>Email</span><input value=""></div>`;
    const v = await holds(html, { kind: "field_value", role: "textbox", name: "Email", value: "a@example.com" });
    assert.equal(v.ok, false, v.found);
    assert.equal(v.unsure, true, v.found);
  });
  it("trap: two boxes named alike by context, only one ticked, is NOT SURE, never a pass", async () => {
    const html = `<!doctype html><ul><li><input type="checkbox" checked><label>milk</label></li><li><input type="checkbox"><label>milk</label></li></ul>`;
    const v = await holds(html, { kind: "element_state", role: "checkbox", name: "milk", state: "checked" });
    assert.equal(v.ok, false, v.found);
    assert.equal(v.unsure, true, v.found);
  });
});

describe("an alert repeating what the step typed never counts", () => {
  const PAGE = `<!doctype html><p>Type your name.</p><input>`;
  it("trap: 'You entered: <typed>' never makes the typed words shown", async () => {
    const v = await holds(PAGE, { kind: "text_visible", text: "Zelda Quill" }, { boxes: [{ type: "alert", message: "You entered: Zelda Quill" }], typed: ["Zelda Quill"] });
    assert.equal(v.ok, false, v.found);
  });
  it("trap: an alert holding the typed value never counts for its other words either", async () => {
    assert.equal(boxSaid([{ type: "alert", message: "Thanks Zelda Quill, saved" }], "saved", ["Zelda Quill"]), "");
    assert.equal(boxSaid([{ type: "alert", message: "Saved" }], "Saved", ["Saved now"]), "");
  });
  it("an alert with none of the typing still counts", () => {
    assert.match(boxSaid([{ type: "alert", message: "Saved" }], "Saved", ["Zelda Quill"]), /alert said "Saved"/);
    assert.deepEqual(ownAlerts([{ type: "alert", message: "Saved" }, { type: "confirm", message: "Sure?" }, { type: "alert", message: "Hi Zelda Quill" }], ["Zelda Quill"]).map((b) => b.message), ["Saved"]);
  });
});
