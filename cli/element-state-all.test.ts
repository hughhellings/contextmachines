// element_state with no name, for goals that say "all"/"every"/"each", and state words in judged plans:
// - TRAP: "tick all the checkboxes" with count 2 would pass with 2 of 5 ticked; the plan is refused.
// - Words element_state measures (ticked, selected, expanded...) no longer let a judged check through.
//   node --test cli/element-state-all.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { JUDGE_WORTHY } from "../packages/scanner/src/tester/judge.ts";
import { planProblem } from "../packages/scanner/src/tester/run.ts";
import type { Check, PlannedStep } from "../packages/scanner/src/tester/types.ts";

const st = (count?: number): Check => ({ ...(checkFrom({ kind: "element_state", role: "checkbox", name: "", text: "checked" }) as Extract<Check, { kind: "element_state" }>), ...(count === undefined ? {} : { count }) });
const step = (intent: string, check: Check): PlannedStep => ({ title: "Tick them", intent, check });

describe("a name-less element_state for all/every/each", () => {
  it("TRAP: a count is refused when the goal or step asks for all of them", () => {
    assert.match(planProblem([step("tick all the checkboxes", st(2))], "tick all the checkboxes") ?? "", /asks about all of them: leave count out/);
    assert.match(planProblem([step("tick the checkboxes", st(1))], "tick every checkbox") ?? "", /leave count out/);
    assert.match(planProblem([step("tick each box", st(5))], "") ?? "", /leave count out/);
  });
  it("no count (every one showing) passes the plan", () => {
    assert.equal(planProblem([step("tick all the checkboxes", st())], "tick all the checkboxes"), undefined);
  });
  it("a number asked still needs that count", () => {
    assert.equal(planProblem([step("tick both checkboxes", st(2))], "tick both checkboxes"), undefined);
    assert.match(planProblem([step("tick both checkboxes", st())], "tick both checkboxes") ?? "", /give count 2/);
  });
});

describe("JUDGE_WORTHY leaves out the states element_state measures", () => {
  it("state words don't make a judged check worth asking", () => {
    for (const w of ["check both checkboxes are now ticked", "check Option 2 is selected", "it is unchecked", "the switch is turned on", "the dark mode toggle is switched off", "the toggled row", "with the filter expanded", "the panel is collapsed", "the box is checked"]) assert.equal(JUDGE_WORTHY.test(w), false, w);
  });
  it("still holds for what can't be measured", () => {
    for (const w of ["check the total is right", "the chart has 3 bars", "results are relevant"]) assert.ok(JUDGE_WORTHY.test(w), w);
  });
  it("a judged check on a state goal is refused for a measured one", () => {
    const judged: PlannedStep = { title: "See it", intent: "Look at the filter", check: { kind: "judged", claim: "The filter panel is expanded" } as Check };
    assert.match(planProblem([judged], "open the filter and check it is expanded") ?? "", /goal names what to measure/);
  });
});
