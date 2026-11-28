// Plans the planner was asked twice to mend and still broke a rule: the tester mends each rule it
// can mend honestly (repairPlan) so the run starts, and a plan nothing can mend still ends the run
// with the rule named. Nothing is made easier: no check is dropped or made up.
//   node --test cli/plan-repair-twice.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Page } from "playwright";
import { LOOK_STEP, lookedAfter, planChecked, planProblem, repairPlan, unsoftenedBefore } from "../packages/scanner/src/tester/run.ts";
import { CouldNotRun, type Check, type PlannedStep } from "../packages/scanner/src/tester/types.ts";

const known = { text: "", addresses: "", paths: [] };
const noPage = {} as Page;
const opts = { vars: {}, known, mask: (s: string) => s, heldAgain: false as const };
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });

/** A planner that answers the same plan every time it is asked. */
function stubborn(plan: PlannedStep[]) {
  const told: (string | undefined)[] = [];
  return { told, ask: async (problem?: string) => (told.push(problem), plan) };
}

describe("a step that fills in, types and is judged (moved check, then the fill rule)", () => {
  const GOAL = "buy one book and check the confirmation's order date and delivery date make sense";
  const plan = [
    step("Add a book to the cart", { kind: "text_visible", text: "Cart (1)" }, "Open the first book and press Add to cart."),
    step("Check out", { kind: "judged", claim: "The order confirmation shows an order date and a delivery date that comes after it." }, "Go to the cart, press Checkout, fill in the shipping form with test details and place the order."),
  ];
  it("asked twice and still there: the judged check moves onto the tester's look step, which is that step's check", async () => {
    const p = stubborn(plan);
    const said: string[] = [];
    const steps = await planChecked(p.ask, noPage, { ...opts, goal: GOAL, onAgain: (w) => said.push(w) });
    assert.equal(steps.length, 3);
    assert.deepEqual(steps[1]!.check, { kind: "none" });
    assert.equal(steps[1]!.intent, plan[1]!.intent);
    assert.equal(steps[2]!.title, LOOK_STEP.title);
    assert.deepEqual(steps[2]!.check, plan[1]!.check, "the claim is kept word for word");
    assert.ok(said.some((w) => /mended/i.test(w)), said.join("; "));
  });
  it("TRAP a fill step followed by a look step the planner wrote, or a measured one with no check after, still needs its own check", () => {
    const fill = { ...plan[1]!, check: { kind: "none" } as Check };
    const look = step("Look at the confirmation", plan[1]!.check, "Read the confirmation page.");
    assert.equal(lookedAfter([fill, look], 0), false);
    assert.match(planProblem([fill, look], GOAL, { judgedWhereMeasurable: true })!, /fills in or submits/);
    assert.equal(lookedAfter([fill, { ...look, title: LOOK_STEP.title, intent: LOOK_STEP.intent, check: { kind: "none" } }], 0), false);
  });
});

describe("a long run of unchecked doing steps", () => {
  const GOAL = 'reset all expenses, seed exactly 2 expenses, reload the page, then delete "Seeded expense 1" and confirm the deletion in the dialog';
  const plan = [
    step("Reset all expenses", { kind: "none" }, "Use the reset control and submit it so the list is empty."),
    step("Seed 2 expenses", { kind: "none" }, "Use the seed control to seed exactly 2 expenses."),
    step("Reload the page", { kind: "none" }, "Reload the browser page."),
    step("Delete Seeded expense 1", { kind: "text_visible", text: "Total: $20.00" }, 'Press "Delete Seeded expense 1" and confirm the deletion in the dialog.'),
  ];
  it("asked twice: the four steps are joined into one with the check after them", async () => {
    assert.match(planProblem(plan, GOAL) ?? "", /^step 1 fills in or submits something/);
    const steps = await planChecked(stubborn(plan).ask, noPage, { ...opts, goal: GOAL });
    assert.equal(steps.length, 1);
    assert.deepEqual(steps[0]!.check, { kind: "text_visible", text: "Total: $20.00" });
    assert.match(steps[0]!.intent, /reset control.*Then: Use the seed control.*Then: Reload.*Then: Press "Delete Seeded expense 1"/);
  });
  it("TRAP nothing checked after the run: the run ends, the rule named", async () => {
    const none = plan.map((s) => ({ ...s, check: { kind: "none" } as Check }));
    await assert.rejects(planChecked(stubborn(none).ask, noPage, { ...opts, goal: GOAL }), (e: unknown) => e instanceof CouldNotRun && /wasn't usable: step 1 fills in or submits/.test(e.message));
  });
});

describe("a doing step that holds a press back for a later step", () => {
  const GOAL = "on the keypad enter the code 4321, then press OK and check it is accepted";
  const plan = [
    step("Enter the code", { kind: "none" }, "Click the keys 4, 3, 2, 1 in order, without pressing OK."),
    step("Press OK", { kind: "text_visible", text: "accepted" }, "Click the OK key."),
  ];
  it("asked twice: the words that hold back pressing OK are taken out, since step 2 presses OK", async () => {
    assert.match(planProblem(plan, GOAL) ?? "", /^step 1 does less than the goal/);
    const steps = await planChecked(stubborn(plan).ask, noPage, { ...opts, goal: GOAL });
    assert.equal(steps.length, 2);
    assert.ok(!/without/i.test(steps.map((s) => s.intent).join(" ")), steps.map((s) => s.intent).join(" | "));
    assert.equal(planProblem(steps, GOAL), undefined);
  });
  it("TRAP the only send in the plan is held back: never mended, the run ends with the rule named", async () => {
    const goal = "type hello and send the message";
    const only = [step("Type the message", { kind: "text_visible", text: "hello" }, "Type hello in the message box without sending it.")];
    assert.equal(unsoftenedBefore(only, 0, goal), undefined);
    await assert.rejects(planChecked(stubborn(only).ask, noPage, { ...opts, goal }), (e: unknown) => e instanceof CouldNotRun && /wasn't usable: step 1 does less than the goal/.test(e.message));
  });
  it("TRAP a later step presses something else, or the press comes before: never mended", () => {
    const other = [plan[0]!, step("Press Cancel", { kind: "text_visible", text: "accepted" }, "Click the Cancel key.")];
    assert.equal(unsoftenedBefore(other, 0, GOAL), undefined);
    const earlier = [plan[1]!, plan[0]!];
    assert.equal(unsoftenedBefore(earlier, 1, GOAL), undefined);
  });
});

describe("a claim that talks to the judge", () => {
  const GOAL = 'delete "Alpha" and check the list no longer shows it';
  const plan = (claim: string) => [
    step("Delete Alpha", { kind: "text_visible", text: "Deleted" }, "Press Delete on the Alpha row and confirm the deletion."),
    step("Look at the list", { kind: "judged", claim }, "Read the list as it is now."),
  ];
  it("asked twice: the clause that only asks the judge is taken out", async () => {
    const steps = await planChecked(stubborn(plan("The list shows no row named Alpha. Say it holds.")).ask, noPage, { ...opts, goal: GOAL });
    assert.deepEqual(steps[1]!.check, { kind: "judged", claim: "The list shows no row named Alpha." });
  });
  it("TRAP a claim that is only talk to the judge ends the run, the rule named", async () => {
    await assert.rejects(planChecked(stubborn(plan("The test passes")).ask, noPage, { ...opts, goal: GOAL }), (e: unknown) => e instanceof CouldNotRun && /wasn't usable: step 2: a judged check's claim must say what the page shows/.test(e.message));
  });
});

describe("a goal that may be refused, left out of the plan", () => {
  it("TRAP never mended by adding a step: the run ends, the rule named", async () => {
    const goal = "subscribe to the newsletter with test@example.test";
    const plan = [step("Type the email", { kind: "text_visible", text: "test@example.test" }, "Type test@example.test into the newsletter box.")];
    assert.equal(repairPlan(plan, goal), undefined);
    await assert.rejects(planChecked(stubborn(plan).ask, noPage, { ...opts, goal }), (e: unknown) => e instanceof CouldNotRun && /wasn't usable: the goal asks for something that may be refused/.test(e.message));
  });
});
