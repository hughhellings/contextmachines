// Stability: decisions that tipped on the AI's wording, made robust.
// - a text check on words a page draws with CSS content (::before on an empty div) is measured as shown;
// - a check on a control's name the goal never names ("Pay $42.00") is swapped for the goal's value,
//   where the goal names another place for it (the order summary);
// - a text check on the name of the control the step pressed, gone with that press, is NOT SURE, not FAIL;
// - the actor is told what it keyed in so far on a pad that shows only dots.
// Our own small local pages.
//   node --test cli/stable-checks.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { cssWordsShown, verify } from "../packages/scanner/src/tester/check.ts";
import { wordsSource } from "../packages/scanner/src/tester/fold.ts";
import { padEntered, padEnteredNote, padOnPage } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { checkWasPressedName, placeValueChecks } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction, PlannedStep } from "../packages/scanner/src/tester/types.ts";

const press = (name: string, role = "item") => ({ type: "click", target: { role, name } }) as unknown as CachedAction;

describe("placeValueChecks", () => {
  const steps = (check: PlannedStep["check"]): PlannedStep[] => [
    { title: "Set quantity", intent: "Set the Notebook quantity to 3", check: { kind: "text_visible", text: "$36.00" } },
    { title: "Look at the total", intent: "Look at the Order summary total", check },
  ];
  it("swaps a pay button's name for the goal's value when the goal names the summary", () => {
    const out = placeValueChecks(steps({ kind: "element_visible", role: "button", name: "Pay $42.00" }), "set the Notebook quantity to 3, then check the order summary total is $42.00");
    assert.deepEqual(out[1]!.check, { kind: "text_visible", text: "$42.00" });
    assert.deepEqual(out[0]!.check, { kind: "text_visible", text: "$36.00" });
  });
  it("trap: keeps the button check when the goal names no other place (the order total may be the Pay button)", () => {
    const s = steps({ kind: "element_visible", role: "button", name: "Pay $42.00" });
    assert.deepEqual(placeValueChecks(s, "set the Notebook quantity to 3, then check the order total is $42.00")[1]!.check, s[1]!.check);
  });
  it("trap: keeps it when the goal names the button", () => {
    const s = steps({ kind: "element_visible", role: "button", name: "Pay $42.00" });
    assert.deepEqual(placeValueChecks(s, "check the summary total and the Pay button both say $42.00")[1]!.check, s[1]!.check);
  });
  it("keeps a control whose value the goal doesn't state, or whose words are all the goal's", () => {
    const s = steps({ kind: "element_visible", role: "button", name: "Pay $18.00" });
    assert.deepEqual(placeValueChecks(s, "check the order summary total is $42.00")[1]!.check, s[1]!.check);
    const t = steps({ kind: "element_visible", role: "button", name: "total $42.00" });
    assert.deepEqual(placeValueChecks(t, "check the order summary total is $42.00")[1]!.check, t[1]!.check);
  });
});

describe("checkWasPressedName", () => {
  it("names the pressed control whose words the check waited for", () => {
    assert.equal(checkWasPressedName({ kind: "text_visible", text: "Pro plan" }, [{ name: "Confirm Pro plan" }]), "Confirm Pro plan");
  });
  it("is quiet for words the press didn't carry, part words, or another kind of check", () => {
    assert.equal(checkWasPressedName({ kind: "text_visible", text: "Plan activated" }, [{ name: "Confirm Pro plan" }]), undefined);
    assert.equal(checkWasPressedName({ kind: "text_visible", text: "Pro" }, [{ name: "Confirm Problems" }]), undefined);
    assert.equal(checkWasPressedName({ kind: "url_contains", text: "Pro plan" }, [{ name: "Confirm Pro plan" }]), undefined);
  });
});

describe("padEntered", () => {
  it("adds keys, takes one back on the back key, and starts afresh after the send key", () => {
    assert.equal(padEntered([press("7"), press("2")]), "72");
    assert.equal(padEntered([press("7"), press("1"), press("‹")]), "7");
    assert.equal(padEntered([press("7"), press("‹")]), "");
    assert.equal(padEntered([press("7"), press("2"), press("9"), press("1"), press("→")]), undefined);
    assert.equal(padEntered([press("7"), press("→"), press("2")]), "2");
  });
  it("is quiet for a choice, or when the last action wasn't a key", () => {
    assert.equal(padEntered([press("A", "radio")]), undefined);
    assert.equal(padEntered([press("Save", "button")]), undefined);
  });
  it("is said only on a page with a keypad's worth of one-key controls", () => {
    assert.equal(padOnPage(["1", "2", "3", "4", "5", "6", "→"]), true);
    assert.equal(padOnPage(["1", "2", "Next", "Home"]), false);
    assert.match(padEnteredNote("72"), /"7 2"/);
  });
});

describe("text_visible on words drawn by CSS content", () => {
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launch();
    page = await browser.newPage();
  });
  after(async () => {
    await browser?.close();
  });
  const PAGE = (shown: string) => `<!doctype html><style>
    .a::before { content: "Confirm ship"; }
    .b::before { content: "Shipped successfully"; }
    .gone::before { content: "Never shown"; }
  </style><main><div class="${shown}" style="padding:8px"></div><div class="gone" style="display:none"></div></main>`;
  it("holds when a rendered element draws the words", async () => {
    await page.setContent(PAGE("a"));
    assert.equal(await page.evaluate(cssWordsShown, wordsSource("Confirm")), true);
    assert.equal((await verify(page, { kind: "text_visible", text: "Confirm" }, 0)).ok, true);
  });
  it("trap: words only in the style sheet's source, or on an element not drawn, never hold", async () => {
    await page.setContent(PAGE("a"));
    assert.equal((await verify(page, { kind: "text_visible", text: "Shipped successfully" }, 0)).ok, false);
    assert.equal((await verify(page, { kind: "text_visible", text: "Never shown" }, 0)).ok, false);
  });
  it("holds once the element that draws them is shown", async () => {
    await page.setContent(PAGE("b"));
    assert.equal((await verify(page, { kind: "text_visible", text: "Shipped" }, 0)).ok, true);
  });
});
