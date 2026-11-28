// EY4: a "tick it, then look at the count" step asks for nothing to type or save, so the done-early reads
// never touch it: no later-step check read after an earlier step (R2-3), and shortNow has no shortfall to lift.
// node --test cli/done-early-look-steps.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { intentShortfall } from "../packages/scanner/src/tester/intent.ts";
import { needsOf } from "../packages/scanner/src/tester/run.ts";
import type { PlannedStep } from "../packages/scanner/src/tester/types.ts";

/** Folded steps of the shape a to-do list plan gives: tick one item, then read the "N items left" counter. */
const STEPS: PlannedStep[] = [
  {
    title: "Mark an item completed, then check items left count",
    intent: "Tick the checkbox next to the 'eggs' todo to mark it as completed. Then: Look at the footer counter below the list and confirm it says 2 items left.",
    check: { kind: "text_visible", text: "2 items left" },
    also: [{ kind: "element_state", role: "checkbox", name: "eggs", state: "checked" }],
  },
  {
    title: "Tick off an item, then check remaining count",
    intent: 'Tick the checkbox next to the "eggs" todo to mark it as completed. Then: Read the counter under the list showing how many todos are still left to do.',
    check: { kind: "text_visible", text: "2 items left" },
  },
];

describe("done early: steps that only tick and look are never read early", () => {
  for (const s of STEPS) {
    it(`asks nothing to type or save: ${s.title}`, () => {
      const wants = needsOf(s);
      assert.equal(wants.fill, false);
      assert.equal(wants.submit, false);
      // The run loop's gate (R2-3): no shortfall with nothing done means the step is never read after earlier steps.
      assert.equal(intentShortfall(wants, [], []), undefined);
    });
  }
});
