// Forms and the judge: a judge quote of a field's value or of a word
// or two is set aside, and the answer rests on its other quotes (never a pass made of them alone); a
// buy press, or one whose name is a leaked code key ("btn_purchase_label"), is the step's submit; a
// press on a control whose drawn words differ from its name says what it shows; a form's pickers get
// more turns back. Our own small local page.
//   node --test cli/judge-quotes-and-submit.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { drawnWords, shownBeside } from "../packages/scanner/src/tester/act.ts";
import { intentNeeds, intentShortfall, savePress, sendName, spacedName } from "../packages/scanner/src/tester/intent.ts";
import { ignoredQuotesReason, judgedOutcome, JUDGE_SYSTEM } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { widgetTurnBudget } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction, JudgeAnswer } from "../packages/scanner/src/tester/types.ts";

const holds = (evidence: string[]): JudgeAnswer => ({ reasoning: "The page shows the refusal.", evidence, verdict: "holds" });

const SHADOW = `  main
    heading "Shadow DOM Form" [level=1]
    [e21] textbox "Access code": WRONG-00
    [e22] button "Submit"
    paragraph: Wrong access code`;

const GIFT = `  main
    heading "Gift Card Purchase" [level=1]
    [e5] textbox "Recipient email": friend@example.com
    generic: Total
    generic: $0.00
    paragraph: Choose a gift card amount
    [e9] button "btn_purchase_label"`;

describe("the judge's quotes that show nothing are set aside", () => {
  it("a field's value beside the site's own refusal: holds on the refusal", () => {
    assert.equal(judgedOutcome(holds(['[e21] textbox "Access code": WRONG-00', "Wrong access code"]), SHADOW, false).verdict, "holds");
  });
  it("trap: a field's value alone is not sure, never a pass", () => {
    const o = judgedOutcome(holds(['[e21] textbox "Access code": WRONG-00']), SHADOW, false);
    assert.equal(o.verdict, "not_sure");
    assert.match(o.reason, /what a text field holds/);
  });
  it("trap: a field's value and a picture are not sure: the picture alone can't back it", () => {
    assert.equal(judgedOutcome(holds(['textbox "Access code": WRONG-00', "[screenshot] a red error line"]), SHADOW, true).verdict, "not_sure");
  });
  it("a short quote beside the refusal: holds on the refusal", () => {
    assert.equal(judgedOutcome(holds(["$0.00", "Choose a gift card amount"]), GIFT, false).verdict, "holds");
  });
  it("trap: a short quote alone is not sure", () => {
    const o = judgedOutcome(holds(["$0.00"]), GIFT, false);
    assert.equal(o.verdict, "not_sure");
    assert.match(o.reason, /too short/);
  });
  it("trap: a short quote beside words the page doesn't have is not sure", () => {
    assert.equal(judgedOutcome(holds(["$0.00", "Gift card sent"]), GIFT, false).verdict, "not_sure");
  });
  it("trap: a field's value beside words the page doesn't have is not sure", () => {
    assert.equal(judgedOutcome(holds(['textbox "Access code": WRONG-00', "Access granted"]), SHADOW, false).verdict, "not_sure");
  });
  it("trap: a field's value beside the test's own typing is not sure", () => {
    assert.equal(judgedOutcome(holds(['textbox "Access code": WRONG-00', "WRONG-00"]), SHADOW, false, { typed: ["WRONG-00"] }).verdict, "not_sure");
  });
  it("ignoredQuotesReason says nothing once a page quote backs the answer", () => {
    assert.equal(ignoredQuotesReason(1, "x", "y"), undefined);
    assert.match(ignoredQuotesReason(0, undefined, "$1") ?? "", /too short/);
    assert.equal(ignoredQuotesReason(0, undefined, undefined), undefined);
  });
  it("the judge is told a field's value is no evidence, and to quote the refusal itself", () => {
    assert.match(JUDGE_SYSTEM, /never quote it as evidence/);
    assert.match(JUDGE_SYSTEM, /refusal or error message itself/);
  });
});

describe("a buy press, or one named by a leaked code key, is the submit", () => {
  it("reads code-style joins as words", () => {
    assert.equal(spacedName("btn_purchase_label"), "btn purchase label");
    assert.equal(spacedName("submitOrder"), "submit Order");
  });
  it("buy and leaked-key names send; amount options and plain words don't", () => {
    for (const n of ["btn_purchase_label", "Buy gift card", "Pay now", "Checkout", "submitForm", "save_button"]) assert.ok(sendName(n), n);
    for (const n of ["gift_card_amount_option_undefined", "Payment details", "Sort order", "Paypal logo", "$25"]) assert.ok(!sendName(n), n);
  });
  it("a fill then a press of 'btn_purchase_label' is no shortfall; a press of an amount option still is", () => {
    const needs = intentNeeds("Submit with invalid email", "Type 'x.example.com' into the Recipient email box, then click the 'Buy gift card' button.");
    const fill: CachedAction = { type: "fill", target: { role: "textbox", name: "{{recipient_email_label}}", nth: 0 }, value: "x.example.com" };
    const buy: CachedAction = { type: "click", target: { role: "button", name: "btn_purchase_label", nth: 0 } };
    const amount: CachedAction = { type: "click", target: { role: "button", name: "gift_card_amount_option_undefined", nth: 0 } };
    assert.equal(intentShortfall(needs, [fill, buy]), undefined);
    assert.ok(intentShortfall(needs, [fill, amount]), "an amount option isn't the submit");
    assert.ok(savePress(buy as never));
  });
});

describe("a press says what the control shows when its name says otherwise", () => {
  it("shownBeside: only words that share nothing with the name", () => {
    assert.equal(shownBeside("Cancel order", "Pay now"), "Pay now");
    assert.equal(shownBeside("btn_purchase_label", "Buy gift card"), "Buy gift card");
    assert.equal(shownBeside("Add Blue shirt to cart", "Add to cart"), undefined);
    assert.equal(shownBeside("Close", ""), undefined);
    assert.equal(shownBeside("Save", "Save"), undefined);
  });
  let browser: Browser;
  before(async () => {
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
  });
  it("drawnWords leaves out screen-reader-only text", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}</style>
<button id="b" aria-label="Cancel order"><span class="sr">Do not press this button</span>Pay now</button>`);
      const words = await page.locator("#b").evaluate(drawnWords);
      assert.equal(words, "Pay now");
      assert.equal(shownBeside("Cancel order", words), "Pay now");
    } finally {
      await page.close();
    }
  });
});

describe("a form's pickers get more turns back", () => {
  it("twice the step's budget, bounded", () => {
    assert.equal(widgetTurnBudget(8), 16);
  });
});
