// Stability: decisions that tipped a verdict on the AI's wording alone, made robust.
// A drag measured on the page's own new line, whichever way the second opinion answers; a word
// selected is said to the actor, and counts as a change; a plan that stops part-way through a wizard
// is sent back; a scroll-and-read step naming "comment" is a look, not a refusal.
//   node --test cli/second-opinion-stability.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { measuredNothing } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { checkGuesses, endsPartWay, loopGuard, nearWording, refusedUnlessLooking, secondOpinionPass, SELECTION_CHANGED, selectionSaid, type Turn } from "../packages/scanner/src/tester/run.ts";
import { selectedSaid, selectionNow, selectWords } from "../packages/scanner/src/tester/select.ts";
import type { PlannedStep } from "../packages/scanner/src/tester/types.ts";

describe("a second opinion's pass on a guessed status line is measured on the page's own new line", () => {
  const overruled = { verdict: "passed", judged: { by: "second opinion", reason: "the status says done", image: true, overruled: "the planned check didn't hold" } };
  it("knows a second opinion's pass from a measured one", () => {
    assert.equal(secondOpinionPass(overruled), true);
    assert.equal(secondOpinionPass({ verdict: "passed" }), false);
    assert.equal(secondOpinionPass({ verdict: "passed", judged: { by: "check" } }), false);
    assert.equal(secondOpinionPass({ verdict: "not_sure", judged: overruled.judged }), false);
    assert.equal(secondOpinionPass(undefined), false);
  });
  const goal = "move the Design review card into the Done column";
  const before = "Board\nTodo\nDesign review\nDone\nDesign review is in todo";
  it("finds the new status line that says the move in other small words", () => {
    assert.equal(nearWording("Design review is in done", goal, "Board\nTodo\nDone\nDesign review\nDesign review is done", before), "Design review is done");
  });
  it("trap: a line saying it is not done, or one already there at the step's start, measures nothing", () => {
    assert.equal(nearWording("Design review is in done", goal, "Board\nTodo\nDesign review\nDone\nDesign review is not done", before), undefined);
    assert.equal(nearWording("Design review is in done", goal, "Board\nDesign review is done", "Board\nDesign review is done"), undefined);
    assert.equal(nearWording("Design review is in done", goal, "Board\nTodo\nDesign review\nDone\nDesign review is in todo", before), undefined);
  });
});

describe("selecting words is said to the actor, and a selection that moved is a change", () => {
  it("says the words are selected now, and what to do next", () => {
    const first = selectedSaid("approved", "");
    assert.equal(first.selected, "new");
    assert.match(first.said, /"approved" is selected now/);
    assert.match(first.said, /format button/);
    const again = selectedSaid("approved", " Approved ");
    assert.equal(again.selected, "same");
    assert.match(again.said, /already selected/);
    assert.equal(selectedSaid("approved", "release").selected, "new");
  });
  it("a select that moved the selection is no longer said as no change; the same select again still is", () => {
    assert.equal(selectionSaid("→ no change on the page", "new"), SELECTION_CHANGED);
    assert.equal(selectionSaid("→ no change on the page", "same"), "→ no change on the page");
    assert.equal(selectionSaid("→ no change on the page", undefined), "→ no change on the page");
    assert.equal(selectionSaid("→ went to /x", "new"), "→ went to /x");
  });
  it("trap: the same select repeated on an unchanged page still ends the step", () => {
    const t = (result: Turn["result"], selected?: "new" | "same"): Turn => ({ key: "dblclick e3 approved", type: "dblclick", label: "Selecting the words 'approved' in textbox", keys: "k", screen: "s", result, ...(selected ? { selected } : {}) });
    assert.equal(loopGuard([t("changed", "new"), t("no change", "same"), t("no change", "same")])?.guard, "repeat");
  });

  let browser: Browser;
  before(async () => {
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
  });
  it("reads the selection before and after a select in a contenteditable editor", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<button id="b" onmousedown="event.preventDefault()" onclick="document.execCommand('bold')">B</button><div id="ed" contenteditable="true" style="min-height:40px;border:1px solid"></div>`);
      await page.click("#ed");
      await page.keyboard.type("release approved");
      const ed = page.locator("#ed");
      const was = await selectionNow(ed);
      assert.equal(await selectWords(ed, "approved"), undefined);
      assert.equal(selectedSaid("approved", was).selected, "new");
      const now = await selectionNow(ed);
      assert.equal(now, "approved");
      assert.equal(await selectWords(ed, "approved"), undefined);
      assert.equal(selectedSaid("approved", now).selected, "same");
      await page.click("#b");
      assert.equal(await page.evaluate(() => [...document.querySelectorAll("#ed b, #ed strong")].map((b) => b.textContent?.trim()).join("|")), "approved");
    } finally {
      await page.close();
    }
  });
});

describe("a plan that stops part-way through a wizard is sent back", () => {
  const goal = "Fill a five-step wizard from a brief only visible on step 1 - long-horizon recall across unlabeled fields.";
  const step = (check: PlannedStep["check"]): PlannedStep => ({ title: "Fill account details", intent: "Type the name and email, then press Next.", check });
  const known = { text: "", addresses: "", paths: [] };
  it("says so when the last step's check is the flow's progress line before its end", () => {
    const said = endsPartWay([step({ kind: "text_visible", text: "Step 2 of 5" })], goal);
    assert.match(said ?? "", /step 2 of 5/);
    assert.match(said ?? "", /last page/);
    assert.ok(checkGuesses([step({ kind: "text_visible", text: "Step 2 of 5" })], goal, known).some((g) => /progress line part-way/.test(g)));
  });
  it("is quiet when the plan reaches the end, or checks a progress line only on the way", () => {
    assert.equal(endsPartWay([step({ kind: "text_visible", text: "Step 5 of 5" })], goal), undefined);
    assert.equal(endsPartWay([step({ kind: "text_visible", text: "Step 2 of 5" }), step({ kind: "judged", claim: "The wizard says onboarding is complete" })], goal), undefined);
    assert.equal(endsPartWay([step({ kind: "text_visible", text: "Welcome aboard" })], goal), undefined);
  });
  it("is quiet when the goal asks to reach that step", () => {
    assert.equal(endsPartWay([step({ kind: "text_visible", text: "Step 2 of 5" })], "fill the first page and go on to step 2"), undefined);
    assert.equal(endsPartWay([step({ kind: "text_visible", text: "Step 2 of 5" })], "reach the second step of the wizard"), undefined);
    assert.equal(endsPartWay([step({ kind: "text_visible", text: "Step 3 of 4" })], "get to step three"), undefined);
  });
});

describe("a step that scrolls to something and reads it is a look, whatever it names", () => {
  const title = "Read the customer reviews";
  it("isn't refused for naming a comment it only reads", () => {
    const intent = "Scroll to the Customer reviews section and read each reviewer's rating and comment.";
    assert.equal(refusedUnlessLooking(title, intent, `${title} ${intent}`), undefined);
  });
  it("trap: a step that would post a comment is still refused", () => {
    const post = "Scroll to the reviews and post a comment.";
    assert.ok(refusedUnlessLooking("Comment on the product", post, `Comment on the product ${post}`));
    const leave = "Leave a comment under the first review.";
    assert.ok(refusedUnlessLooking("Leave a comment", leave, `Leave a comment ${leave}`));
  });
  it("so every step passes weak, and the run goes to the goal judge (measuredNothing)", () => {
    const weak = "its check already held before the test, so it proves little";
    const steps = [
      { verdict: "passed", weak, check: { kind: "text_visible", text: "Peak Trail Running Shoes" }, actions: [] },
      { verdict: "passed", weak, check: { kind: "element_visible" }, actions: [{ label: "Scrolling to 'Customer reviews'", error: "'Customer reviews' is already on screen (in 'Customer reviews 4.7 out of 5', nothing covering it)" }] },
    ];
    assert.equal(measuredNothing(steps, []), true);
  });
});
