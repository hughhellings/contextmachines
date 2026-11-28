// Plans that check the wrong thing: an element_visible check on a page that
// gives the element no role (menus of divs, suggestions as bare <li>s, a <p> that never takes a name);
// a check whose words already showed as the step began, brought in a new "done" block by the step; a
// goal that asks for the browser's confirm box to be cancelled. Our own small local pages.
//   node --test cli/outcome-checks.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { declinesDialog, localDialogAnswer } from "../packages/scanner/src/tester/act.ts";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { blocksWith, freshDoneBlock } from "../packages/scanner/src/tester/fresh.ts";
import { successShift } from "../packages/scanner/src/tester/judge.ts";

describe("declinesDialog", () => {
  it("cancels a confirm the goal asks to cancel", () => {
    assert.equal(declinesDialog("confirm", "press Delete everything, then cancel the confirm box so nothing is deleted"), true);
    assert.equal(declinesDialog("confirm", "Click Delete, then when the confirm box appears choose Cancel"), true);
    assert.equal(declinesDialog("prompt", "dismiss the prompt"), true);
    assert.equal(declinesDialog("confirm", "press Cancel in the browser dialog"), true);
  });
  it("leaves a goal that cancels something else, or accepts the box", () => {
    assert.equal(declinesDialog("confirm", "cancel the order, then confirm the box"), false);
    assert.equal(declinesDialog("confirm", "press Delete everything and accept the confirm box"), false);
    assert.equal(declinesDialog("confirm", "don't cancel the confirm box, accept it"), false);
    assert.equal(declinesDialog("confirm", "cancel my subscription"), false);
  });
  it("is only for a confirm or a prompt", () => {
    assert.equal(declinesDialog("alert", "dismiss the dialog"), false);
    assert.equal(declinesDialog("beforeunload", "cancel the dialog"), false);
  });
  it("the local rule alone would still say yes to the delete box: the cancel goes first (run.ts)", () => {
    // Why the order matters: the goal's "Delete everything" makes the local rule accept a delete confirm.
    assert.equal(localDialogAnswer("confirm", "Really delete everything?", { url: "http://127.0.0.1:4000/x", goal: "press Delete everything, then cancel the confirm box so nothing is deleted", step: "" })?.accept, true);
  });
});

describe("freshDoneBlock", () => {
  const before = ["Book an appointment for September 17, 2026."];
  it("finds the new block that says it was done around words that showed before", () => {
    assert.equal(freshDoneBlock(before, ["Appointment booked for September 17, 2026"], "September 17, 2026"), "Appointment booked for September 17, 2026");
    assert.equal(freshDoneBlock(["Place the order, confirm the dialog, enter gift code GIFT-7 when prompted."], ["Order placed with code GIFT-7"], "GIFT-7"), "Order placed with code GIFT-7");
  });
  it("trap: the same block as before, an error, a not-yet, or only the check's own words is nothing", () => {
    assert.equal(freshDoneBlock(before, before, "September 17, 2026"), undefined);
    assert.equal(freshDoneBlock(before, ["September 17, 2026 could not be booked"], "September 17, 2026"), undefined);
    assert.equal(freshDoneBlock(before, ["Booking for September 17, 2026 is pending"], "September 17, 2026"), undefined);
    assert.equal(freshDoneBlock(before, ["Selected: September 17, 2026"], "September 17, 2026"), undefined);
    assert.equal(freshDoneBlock(["x"], ["Order placed"], "Order placed"), undefined, "the done word must be outside the check's own words");
    assert.equal(freshDoneBlock(["x"], ["Note: booked GIFT-7"], "GIFT-7", ["Note: booked"]), undefined, "the test's own typing never counts");
  });
});

describe("successShift reads more done words", () => {
  it("a status that changed to deleted, kept or redeemed is a shift the second opinion may look at", () => {
    assert.equal(successShift("status \"Decision\"", "status \"Decision\": kept"), "Decision kept");
    assert.equal(successShift("paragraph: Using hover only", "paragraph: Voucher redeemed"), "Voucher redeemed");
  });
});

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
});
after(async () => {
  await browser?.close();
});

describe("element_visible on a page that gives no role", () => {
  it("a menu of plain divs: the entry on screen stands for the menuitem", async () => {
    await page.setContent(`<div id="m">Account</div><div id="s" style="display:none"><div>Redeem voucher</div><div>Invoices</div></div>
<script>document.getElementById('m').onmouseenter = () => { document.getElementById('s').style.display = 'block'; };</script>`);
    const check = { kind: "element_visible" as const, role: "menuitem", name: "Redeem voucher" };
    assert.equal((await verify(page, check, 0)).ok, false, "closed menu: not shown");
    await page.hover("#m");
    assert.equal((await verify(page, check, 0)).ok, true);
  });
  it("suggestions as bare <li>s count as options once shown", async () => {
    await page.setContent(`<input id="c"><ul id="l"></ul><script>c.onkeyup = () => { l.innerHTML = c.value ? '<li>Warsaw</li><li>Wroclaw</li>' : ''; };</script>`);
    const check = { kind: "element_visible" as const, role: "option", name: "Warsaw" };
    assert.equal((await verify(page, check, 0)).ok, false);
    await page.type("#c", "Wa");
    assert.equal((await verify(page, check, 0)).ok, true);
  });
  it("a paragraph by its words, only once it is in view", async () => {
    await page.setContent(`<div style="height:2000px">Top</div><p id="f">Footnote</p>`);
    const check = { kind: "element_visible" as const, role: "paragraph", name: "Footnote" };
    assert.equal((await verify(page, check, 0)).ok, false, "below the fold: not in view");
    await page.locator("#f").scrollIntoViewIfNeeded();
    assert.equal((await verify(page, check, 0)).ok, true);
  });
  it("trap: a real element with that role and name that is hidden stays a FAIL, though the words show elsewhere", async () => {
    await page.setContent(`<menu role="menu" hidden><li><button role="menuitem">Rename</button></li></menu><div>Rename</div>`);
    assert.equal((await verify(page, { kind: "element_visible", role: "menuitem", name: "Rename" }, 0)).ok, false);
  });
  it("trap: words inside a sentence, or hidden from assistive tech, never stand for the element", async () => {
    await page.setContent(`<p>Click Confirm to ship</p><div aria-hidden="true">Confirm</div><div style="visibility:hidden">Confirm</div>`);
    assert.equal((await verify(page, { kind: "element_visible", role: "button", name: "Confirm" }, 0)).ok, false);
  });
});

describe("blocksWith", () => {
  it("reads the block the words stand in, before and after the page changed", async () => {
    await page.setContent(`<p>Book an appointment for <b>September 17, 2026</b>.</p>`);
    const was = await page.evaluate(blocksWith, "September 17, 2026");
    assert.deepEqual(was, ["Book an appointment for September 17, 2026."]);
    await page.setContent(`<p>Appointment booked for<br><strong>September 17, 2026</strong></p>`);
    const now = await page.evaluate(blocksWith, "September 17, 2026");
    assert.match(freshDoneBlock(was, now, "September 17, 2026") ?? "", /Appointment booked for/);
  });
});
