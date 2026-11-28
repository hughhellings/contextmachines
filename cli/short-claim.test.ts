// A plan kept judged where every value the claim turns on is under 4 letters ("B", "A") could only end NOT SURE
// (the judge's quote rule sets such short quotes aside): the third and last plan ask is spent on a measured check
// of those values, in the order the goal says they show. Values of 4 letters or more keep the lenient keep.
//   node --test cli/short-claim.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Page } from "playwright";
import { claimValues, planChecked, SHORT_CLAIM_ASK, shortClaimOnly } from "../packages/scanner/src/tester/run.ts";
import type { PlannedStep } from "../packages/scanner/src/tester/types.ts";
import { PLAN_SYSTEM, PLAN_SYSTEM_MEASURED } from "./test-command.ts";

const GOAL = "Drag box A onto box B and check the boxes swap so B is first";
const CARD = { outcomes: [{ kind: "value" as const, target: "first box", value: "B", scope: "boxes" }] };
const DRAG: PlannedStep = { title: "Drag box A onto B", intent: "Drag the box labelled A onto the box labelled B.", check: { kind: "none" } };
const JUDGED: PlannedStep = { title: "Check B is first", intent: "Look at the boxes.", check: { kind: "judged", claim: "The box labelled B is now first and A second." } };
const MEASURED: PlannedStep[] = [{ ...DRAG, check: { kind: "text_visible", text: "B A" } }];
const known = { text: "", addresses: "", paths: [] };
const noPage = {} as Page;

function planner(...answers: PlannedStep[][]) {
  const told: (string | undefined)[] = [];
  return { told, ask: async (problem?: string) => (told.push(problem), answers[Math.min(told.length - 1, answers.length - 1)]!) };
}

describe("short claim values", () => {
  it("reads the card's values first, then the goal by code, then its quotes", () => {
    assert.deepEqual(claimValues(GOAL, CARD), ["B"]);
    assert.deepEqual(claimValues('Check the banner says "Welcome back"'), ["Welcome back"]);
  });
  it("is true only when every value has under 4 letters or digits", () => {
    assert.equal(shortClaimOnly(GOAL, CARD), true);
    assert.equal(shortClaimOnly(GOAL, { outcomes: [{ kind: "value", target: "first box", value: "B A" }] }), true);
    assert.equal(shortClaimOnly(GOAL, { outcomes: [{ kind: "value", target: "status", value: "Paid" }] }), false);
    assert.equal(shortClaimOnly(GOAL, { outcomes: [{ kind: "value", target: "a", value: "B" }, { kind: "value", target: "b", value: "Maintenance" }] }), false);
    assert.equal(shortClaimOnly(GOAL, { outcomes: [] }), false, "no values: no change");
  });
});

describe("planChecked with a judged check of short values", () => {
  it("judged, judged, then text 'B A': the measured plan is run, on the third and last ask", async () => {
    const p = planner([DRAG, JUDGED], [DRAG, JUDGED], MEASURED);
    const steps = await planChecked(p.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, card: CARD });
    assert.equal(p.told.length, 3);
    assert.ok((p.told[2] ?? "").includes(SHORT_CLAIM_ASK), String(p.told[2]));
    assert.equal(steps.at(-1)!.check.kind, "text_visible");
    assert.equal((steps.at(-1)!.check as { text: string }).text, "B A");
  });
  it("the third plan still judged: kept as before (it ends NOT SURE at run time)", async () => {
    const p = planner([DRAG, JUDGED]);
    const steps = await planChecked(p.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, card: CARD });
    assert.equal(p.told.length, 3, "the budget of three asks is not raised");
    assert.ok(steps.some((s) => s.check.kind === "judged"));
  });
  it("values of 4 letters or more: the lenient keep is unchanged (two asks)", async () => {
    const p = planner([DRAG, JUDGED]);
    const steps = await planChecked(p.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, card: { outcomes: [{ kind: "value", target: "status", value: "Swapped" }] } });
    assert.equal(p.told.length, 2);
    assert.ok(steps.some((s) => s.check.kind === "judged"));
  });
});

describe("planner prompt", () => {
  it("checks an order the goal states as text in that order, and only opening is a step of its own", () => {
    for (const sys of [PLAN_SYSTEM, PLAN_SYSTEM_MEASURED]) {
      assert.ok(sys.includes(`An order or arrangement the goal describes ("Pears is listed above Apples") is checked as the goal's own value words in the order the goal says the page will show them ("Pears Apples")`));
      assert.ok(sys.includes("Only opening something on the way to the claim (a row's details, a tab, a panel) is a step of its own"));
      assert.ok(sys.includes("a step whose own action makes the claim true (a drag, a sort, a toggle, a reorder) is checked by that claim itself"));
      assert.ok(sys.includes(`never a more specific guess at how the page writes it ("Maintenance LTS")`), "G2's own words kept");
    }
  });
});
