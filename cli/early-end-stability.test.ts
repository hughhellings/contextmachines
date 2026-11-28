// Stability: verdicts that flipped with the AI's
// wording. Each fix measures what the page or the run shows, so either wording gives the same verdict.
// Our own small local pages only.
//   node --test cli/early-end-stability.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { onlyOnControls } from "../packages/scanner/src/tester/check.ts";
import { codeRetyped, codeTypedInBoxes } from "../packages/scanner/src/tester/intent.ts";
import { asksRequiredLine, expectsRefusal, newPageQuote, refusalOnlyGoal } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { LOOK_STEP, lookedBeforeMeasured, planProblem, repairPlan, typedThenLooked } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction, PlannedStep } from "../packages/scanner/src/tester/types.ts";

describe("a check's words only on a control still to press are no early end (onlyOnControls)", () => {
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launch();
    page = await browser.newPage();
  });
  after(async () => {
    await browser?.close();
  });
  const on = async (html: string, text: string) => {
    await page.setContent(`<!doctype html><body>${html}</body>`);
    return page.evaluate(onlyOnControls, text);
  };
  it("the next form's button says it ('Submit payment' for 'payment'): only on a control", async () => {
    assert.equal(await on(`<p>Type 42.50 into Amount, then submit.</p><label>Amount <input></label><button>Submit payment</button>`, "payment"), true);
    assert.equal(await on(`<a href="#x">Payment options</a><input type="submit" value="Pay">`, "payment"), true);
  });
  it("trap: the words in other text (the outcome) are never only on a control", async () => {
    assert.equal(await on(`<p>Payment sent</p><button>Submit payment</button>`, "payment"), false);
    assert.equal(await on(`<div role="status">Your payment went through</div>`, "payment"), false);
  });
  it("words nowhere in the text are not 'only on a control' (the check itself decides)", async () => {
    assert.equal(await on(`<button aria-label="Confirm payment">Contact support</button>`, "payment"), false);
  });
});

describe("a code retyped from a later box still counts as typed into its boxes", () => {
  const box = (k: number, v: string, type: "fill" | "type" = "fill") => ({ type, target: { role: "textbox", name: "", nth: k }, value: v }) as CachedAction;
  it("'4', then the rest typed again and again as the boxes moved focus on, then '2', '7'", () => {
    assert.equal(codeTypedInBoxes([box(0, "4"), box(1, "93027", "type"), box(2, "3027", "type"), box(3, "027", "type"), box(4, "2"), box(5, "7")]), true);
  });
  it("trap: the whole code into one box, too few single boxes, a word, or a run typed with fill", () => {
    assert.equal(codeTypedInBoxes([box(0, "493027", "type")]), false);
    assert.equal(codeTypedInBoxes([box(0, "4"), box(1, "9"), box(2, "3027", "type")]), false, "two single boxes");
    assert.equal(codeTypedInBoxes([box(0, "4"), box(1, "9"), box(2, "3"), box(3, "027", "type"), box(4, "Jo Bloggs", "type")]), false);
    assert.equal(codeTypedInBoxes([box(0, "4"), box(1, "9"), box(2, "3"), box(3, "0272", "fill")]), false, "fill sets one box, it never runs on");
  });
  it("codeRetyped bounds", () => {
    assert.equal(codeRetyped(3, 1), true);
    assert.equal(codeRetyped(2, 3), false);
    assert.equal(codeRetyped(3, 0), false);
    assert.equal(codeRetyped(10, 3), false);
  });
});

describe("a goal that asks to see a field said to be required expects a refusal", () => {
  const goal = "clear the Full name and save the profile, then check it says a name is required";
  it("is read as asking for a refusal line, but still saves (not refusal-only)", () => {
    assert.equal(asksRequiredLine(goal), true);
    assert.equal(expectsRefusal(goal), true);
    assert.equal(refusalOnlyGoal(goal), false);
    assert.equal(expectsRefusal("submit the form empty and verify the email can't be left blank"), true);
  });
  it("trap: no field required, or one that isn't, is no refusal", () => {
    assert.equal(asksRequiredLine("check that no field is required on the guest form"), false);
    assert.equal(asksRequiredLine("check the bio isn't required"), false);
    assert.equal(asksRequiredLine("check the bio is not required"), false);
    assert.equal(asksRequiredLine("save the profile with a name"), false);
  });
  const answer = { verdict: "holds", reason: "the status says so", evidence: ['status "Save result": Name is required'] };
  it("the page's new line in the goal's own words is measured after the press", () => {
    assert.equal(newPageQuote(answer, { now: "Profile Full name Save profile Name is required", before: "Profile Full name Save profile", goal }), answer.evidence[0]);
  });
  it("trap: the line was there before the press, so nothing new was measured", () => {
    assert.equal(newPageQuote(answer, { now: "Name is required Save profile", before: "Name is required Save profile", goal }), undefined);
  });
});

describe("a look-only judged step before a measured press isn't the write's only proof", () => {
  const step = (o: { judged?: boolean; actions?: number; verdict?: string }) => ({ ...(o.judged ? { judged: { by: "check" } } : {}), actions: Array.from({ length: o.actions ?? 0 }, () => ({})), verdict: o.verdict ?? "passed" });
  // Enter digits (pressed, nothing typed), look at the display (judged), press OK (judged, measured on its new line).
  const steps = [step({ actions: 10 }), step({ judged: true }), step({ judged: true, actions: 1 })];
  const measured = (j: number) => j === 2;
  it("the look is set aside when a later step's pass was measured", () => {
    assert.equal(lookedBeforeMeasured(steps, 1, measured, () => false), true);
  });
  it("trap: not the measured step itself, not a step that acted, not the last, nor with nothing measured after", () => {
    assert.equal(lookedBeforeMeasured(steps, 2, measured, () => false), false);
    assert.equal(lookedBeforeMeasured(steps, 0, measured, () => false), false);
    assert.equal(lookedBeforeMeasured([step({ actions: 2 }), step({ judged: true })], 1, () => true, () => false), false);
    assert.equal(lookedBeforeMeasured(steps, 1, () => false, () => false), false);
  });
  it("trap: a look after a step that typed a value may be the only sight of it kept: never set aside", () => {
    assert.equal(lookedBeforeMeasured(steps, 1, measured, (j) => j === 0), false);
    assert.equal(lookedBeforeMeasured(steps, 1, measured), false, "unknown is a value given");
  });
});

describe("a judged check on a buying step that types is moved onto a look-only step", () => {
  const goal = "buy one book and check the confirmation's order date and delivery date make sense";
  const plan: PlannedStep[] = [
    { title: "Add Dune and open cart", intent: 'Press "Add to cart" on the Dune book, then open the Cart link.', check: { kind: "url_contains", text: "/cart" } },
    { title: "Check out and place order", intent: "Go to checkout from the cart, fill in every field the form shows with made-up test values, then place the order.", check: { kind: "judged", claim: "The confirmation shows an order date around today and a delivery date after it." } },
  ];
  const lenient = { judgedWhereMeasurable: true as const };
  it("was refused for judging its own typing", () => {
    assert.match(planProblem(plan, goal, lenient) ?? "", /types words and has a judged check/);
  });
  it("repairPlan moves the claim onto a look step after it, and the plan breaks no rule", () => {
    const fixed = repairPlan(plan, goal, lenient);
    assert.ok(fixed);
    assert.equal(fixed.steps.length, 3);
    assert.equal(fixed.steps[1]!.check.kind, "none");
    assert.equal(fixed.steps[2]!.title, LOOK_STEP.title);
    assert.deepEqual(fixed.steps[2]!.check, plan[1]!.check);
    assert.equal(planProblem(fixed.steps, goal, lenient), undefined);
  });
  it("trap: a planner's own look after a save with no check is still refused (the save needs its check)", () => {
    const own: PlannedStep[] = [plan[0]!, { ...plan[1]!, check: { kind: "none" } }, { title: "Look at it", intent: "Read the confirmation.", check: plan[1]!.check }];
    assert.equal(typedThenLooked(own, 1), false);
    assert.match(planProblem(own, goal, lenient) ?? "", /fills in or submits something/);
  });
});
