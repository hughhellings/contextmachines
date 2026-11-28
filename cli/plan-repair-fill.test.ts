// A plan refused twice because a step fills in or submits something with no check of its own, and the
// plan mends (repairPlan) didn't take: the check after it was the planner's judged one on a goal that
// names what to measure (type, bold, "check the document"), or the plan was long (an
// explore goal, the sign-in at step 7 of 8). The tester now keeps the planner's own judged claim as
// planChecked does (judged by AI, labelled), and gives a step that sends something with nothing checked
// after it a judged claim built from its own intent (never the goal's typed values). Nothing else is
// looked past: a typing step that sends nothing never gets a made-up check, and every other rule holds.
//   node --test cli/plan-repair-fill.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Page } from "playwright";
import { LOOK_STEP, planChecked, planProblem, repairPlan, writeChecked, writeClaim } from "../packages/scanner/src/tester/run.ts";
import { CouldNotRun, type Check, type PlannedStep } from "../packages/scanner/src/tester/types.ts";

const known = { text: "", addresses: "", paths: [] };
const noPage = {} as Page;
const opts = { vars: {}, known, mask: (s: string) => s, heldAgain: false as const };
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const stubborn = (plan: PlannedStep[]) => async () => plan;
const LENIENT = { judgedWhereMeasurable: true as const };

describe("type and format, then a judged check of the page's own check button", () => {
  const GOAL = 'type "release approved" into the editor, make exactly the word approved bold, and check the document';
  const CLAIM = "After Check document, the page reports the document check result.";
  const shapes: Record<string, PlannedStep[]> = {
    "typing step with a keeping word, then the judged check": [
      step("Type and bold approved", { kind: "none" }, 'Click into the editor, type "release approved", select only the word approved and add bold formatting.'),
      step("Check the document", { kind: "judged", claim: CLAIM }, 'Press the "Check document" button and read the result it shows.'),
    ],
    "two unchecked steps, then the judged check": [
      step("Type the text", { kind: "none" }, 'Type "release approved" into the editor.'),
      step("Bold approved", { kind: "none" }, "Select only approved and press Bold."),
      step("Check the document", { kind: "judged", claim: CLAIM }, 'Press the "Check document" button and read the result it shows.'),
    ],
  };
  for (const [name, plan] of Object.entries(shapes)) {
    it(`${name}: refused as before, then mended and run, the claim kept word for word`, async () => {
      assert.match(planProblem(plan, GOAL)!, /^step 1 fills in or submits something/);
      const said: string[] = [];
      const steps = await planChecked(stubborn(plan), noPage, { ...opts, goal: GOAL, onAgain: (w) => said.push(w) });
      assert.equal(planProblem(steps, GOAL, LENIENT), undefined);
      const judged = steps.filter((s) => s.check.kind === "judged");
      assert.equal(judged.length, 1);
      assert.deepEqual(judged[0]!.check, { kind: "judged", claim: CLAIM });
      // The judged check is on the tester's look-only step, never on the step that types.
      assert.equal(judged[0]!.title, LOOK_STEP.title);
      assert.ok(said.some((w) => /mended: .*judged by AI instead/.test(w)), said.join("; "));
      assert.match(steps[0]!.intent, /release approved.*Then: .*Check document/s);
    });
  }
  it("TRAP the planner's claim is never made easier or swapped, and a third judged check still ends the run", () => {
    const three = [
      step("Type and bold", { kind: "none" }, 'Type "release approved" and add bold to approved.'),
      step("Check the document", { kind: "judged", claim: CLAIM }, 'Press "Check document".'),
      step("Look again", { kind: "judged", claim: "The document shows approved in bold." }, "Read the editor."),
      step("Look once more", { kind: "judged", claim: "The page shows no error." }, "Read the page."),
    ];
    assert.equal(repairPlan(three, GOAL), undefined);
  });
});

describe("a long explore plan, the sign-in at step 7 of 8", () => {
  const GOAL = "Explore this bookshop like a careful first-time buyer: browse the catalog, add books to the cart, change quantities, remove one, check out, then visit the account, orders, and sign-in pages. Report every defect you have evidence of (the test account to sign in with: {email} and {password})";
  const first = [
    step("Browse the catalog", { kind: "url_contains", text: "/catalog" }, "Click the Catalog link and look over the books listed."),
    step("Add two books to cart", { kind: "url_contains", text: "/cart" }, "Add two different books to the cart, then open the Cart page."),
    step("Change quantity, remove one", { kind: "judged", claim: "The cart lists only one book, with quantity 2, and its total equals twice its price." }, "Set the first quantity to 2, then remove the other."),
    step("Check out the cart", { kind: "url_contains", text: "checkout" }, "Press the checkout button, complete checkout with made-up test values, then submit it."),
    step("Visit the account page", { kind: "url_contains", text: "/account" }, "Click the Account link."),
    step("Visit the orders page", { kind: "url_contains", text: "/orders" }, "Click the Orders link and look for the order just placed."),
  ];
  const signIn = step("Sign in with the test account", { kind: "none" }, "Click the Sign in link, enter {email} and {password} in the sign-in form, and submit it.");
  it("step 8 has a measured check: joined, and the planner's judged step 3 kept (judged by AI)", async () => {
    const plan = [...first, signIn, step("Open the account", { kind: "url_contains", text: "/account" }, "Click the Account link.")];
    assert.match(planProblem(plan, GOAL)!, /^step 7 fills in or submits something/);
    const steps = await planChecked(stubborn(plan), noPage, { ...opts, goal: GOAL });
    assert.equal(steps.length, 7);
    assert.deepEqual(steps[6]!.check, { kind: "url_contains", text: "/account" });
    assert.deepEqual(steps[2]!.check, first[2]!.check);
  });
  it("step 8 only looks and has no check: step 7 gets a judged check about the page after it, in 8 steps", () => {
    const plan = [...first, signIn, step("Look at the page", { kind: "none" }, "Look at the page after signing in and read what it shows.")];
    assert.match(planProblem(plan, GOAL)!, /^step 7 fills in or submits something/);
    const fixed = repairPlan(plan, GOAL);
    assert.ok(fixed, "mended");
    assert.equal(fixed.steps.length, 8);
    assert.deepEqual(fixed.steps[6]!.check, { kind: "none" });
    assert.equal(fixed.steps[6]!.intent, signIn.intent);
    assert.equal(fixed.steps[7]!.title, LOOK_STEP.title);
    assert.equal(fixed.steps[7]!.check.kind, "judged");
    assert.equal(planProblem(fixed.steps, GOAL, LENIENT), undefined);
    const last = [...first, signIn];
    const ok = repairPlan(last, GOAL);
    assert.ok(ok, "a write at the end with no check gets the judged claim");
    assert.equal(ok.steps.length, 7);
    const c = ok.steps[6]!.check;
    assert.equal(c.kind, "judged");
    assert.ok(c.kind === "judged" && !/\{email\}|\{password\}/.test(c.claim), JSON.stringify(c));
  });
  it("at the step limit, a judged check on a step that types moves onto the next step that only looks", () => {
    const typing = step("Write a review", { kind: "judged", claim: "The book page lists the new review." }, "Type a short review in the review box and press Post.");
    const look = step("Look at the reviews", { kind: "none" }, "Look at the reviews list and read it.");
    const plan = [...first, typing, look];
    assert.equal(plan.length, 8);
    const fixed = repairPlan(plan, GOAL);
    assert.ok(fixed, "mended");
    assert.equal(fixed.steps.length, 8);
    assert.deepEqual(fixed.steps[6]!.check, { kind: "none" });
    assert.equal(fixed.steps[7]!.title, LOOK_STEP.title);
    assert.deepEqual(fixed.steps[7]!.check, typing.check);
  });
  it("TRAP a last step that does something, with no check, is never mended", () => {
    const plan = [...first, signIn, step("Add another book", { kind: "none" }, "Press Add to cart on another book.")];
    assert.equal(repairPlan(plan, GOAL), undefined);
  });
  it("TRAP at the step limit, a next step that does something is never replaced", () => {
    const typing = step("Write a review", { kind: "judged", claim: "The book page lists the new review." }, "Type a short review in the review box.");
    const doing = step("Add it to the cart", { kind: "none" }, "Press Add to cart.");
    assert.equal(repairPlan([...first, typing, doing], GOAL), undefined);
  });
});

describe("writeClaim and writeChecked", () => {
  it("builds the claim from the step's own intent, leaving out quoted and named values", () => {
    const c = writeClaim({ title: "Submit the form", intent: 'Fill in the name "Ada Lovelace" and the email {email}, then press Submit.' });
    assert.ok(!/Ada Lovelace|\{email\}/.test(c), c);
    assert.match(c, /^After this step \(Fill in the name … and the email …, then press Submit\), the page shows it worked/);
    assert.ok(c.length <= 200);
  });
  it("falls back to a plain claim when the intent's words would talk to the judge", () => {
    const c = writeClaim({ title: "Send", intent: "Fill in the test form and submit it so the test passes." });
    assert.match(c, /^The page shows this step's form was sent/);
  });
  it("TRAP never for a step that sends nothing (a search, typing only, a click)", () => {
    for (const intent of ["Type hello into the search box.", "Add bold to the word approved.", "Click the Orders link.", 'Type "release approved" into the editor and make approved bold.']) {
      assert.equal(writeChecked([step("Do it", { kind: "none" }, intent)], 0), undefined, intent);
    }
    assert.equal(writeChecked([step("Save", { kind: "text_visible", text: "Saved" }, "Press Save.")], 0), undefined, "a step with a check keeps it");
  });
  it("TRAP a typing step that sends nothing, with nothing checked after it, still ends the run with the rule named", async () => {
    const goal = 'type "release approved" into the editor and make approved bold';
    const plan = [step("Open the editor", { kind: "url_contains", text: "/editor" }, "Open the editor page."), step("Type and bold", { kind: "none" }, 'Type "release approved" and add bold to approved.')];
    await assert.rejects(planChecked(stubborn(plan), noPage, { ...opts, goal }), (e: unknown) => e instanceof CouldNotRun && /wasn't usable: step 2 fills in or submits/.test(e.message));
  });
});
