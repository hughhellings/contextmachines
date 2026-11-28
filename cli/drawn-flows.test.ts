/**
 * Drawn pages and long forms: a submit pressed at a point of a canvas, a drawn wizard's Next pressed
 * at the same point on screens drawn anew, a stuck actor after drags at points, and a long form of
 * pickers, date pickers and steppers counted as filled. Each with a trap: none makes a pass by itself.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drawnSubmit, intentNeeds, intentShortfall, savePress, widgetPicks } from "../packages/scanner/src/tester/intent.ts";
import { loopGuard, stuckAfterDrawnDrag, type Turn } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";

const at = (x: number, y: number, what: string, extra: Partial<CachedAction & { press: string; by: string }> = {}) => ({ type: "click_at", x, y, name: "", what, ...extra }) as unknown as CachedAction;
const typed = (value: string) => ({ type: "type", value }) as unknown as CachedAction;
const click = (name: string, role = "item") => ({ type: "click", target: { role, name, nth: 0 } }) as unknown as CachedAction;
const fill = (name: string, value: string) => ({ type: "fill", target: { role: "textbox", name, nth: 0 }, value }) as unknown as CachedAction;

describe("a submit pressed at a point of a drawn form", () => {
  const needs = intentNeeds("Fill and submit drawn form", "In the painted form, click the Name field and type Ada, click the City field and type Oslo, then click the painted Submit button.");

  it("counts the drawn Submit the actor named, though the canvas has no name of its own", () => {
    assert.equal(savePress(at(152, 445, "the green Submit button") as never), true);
    const done = [at(272, 282, "Name field"), typed("Ada"), at(272, 362, "City field"), typed("Oslo"), at(152, 445, "Submit button")];
    assert.equal(intentShortfall(needs, done), undefined);
  });

  it("counts the last plain press after typing on a drawn screen, when its words name no field", () => {
    const done = [at(272, 282, "Name field"), typed("Ada"), at(272, 362, "City field"), typed("Oslo"), at(152, 445, "green box under the fields")];
    // "box" names a field: not a submit.
    assert.ok(intentShortfall(needs, done));
    const done2 = [at(272, 282, "Name field"), typed("Ada"), at(272, 362, "City field"), typed("Oslo"), at(152, 445, "green rectangle at the bottom")];
    assert.equal(intentShortfall(needs, done2), undefined);
  });

  it("trap: a press on a field after the typing is never the submit", () => {
    const done = [at(272, 282, "Name field"), typed("Ada"), at(272, 362, "City field"), typed("Oslo"), at(272, 362, "the City field")];
    assert.match(intentShortfall(needs, done)?.why ?? "", /no save or submit button was pressed/);
  });

  it("trap: a drawn Cancel, or a press before the typing, is never the submit", () => {
    assert.ok(intentShortfall(needs, [at(272, 282, "Name field"), typed("Ada"), at(272, 362, "City field"), typed("Oslo"), at(300, 445, "Cancel")]));
    assert.ok(intentShortfall(needs, [at(152, 445, "rectangle"), at(272, 282, "Name field"), typed("Ada")]));
    assert.equal(drawnSubmit([at(1, 1, "Next", { press: "drag", by: "10,0" } as never)], -1), false);
  });

  it("trap: on a page with named controls, a point press is not taken for the save", () => {
    const done = [fill("Name", "Ada"), click("Edit", "button"), at(152, 445, "blue shape")];
    assert.equal(drawnSubmit(done, 0), false);
  });

  it("a drawn flow of presses ends on its last press, when the step says to finish it", () => {
    const n = intentNeeds("Complete the canvas flow", "Work through its flow by clicking the drawn controls at their coordinates, filling any drawn fields with made-up test values, then press its final submit or finish control to send it.");
    assert.equal(n.submit, true);
    assert.equal(intentShortfall(n, [at(434, 331, "square"), at(584, 331, "circle"), at(733, 331, "diamond")]), undefined);
    assert.ok(intentShortfall(n, []));
  });
});

describe("the loop guard on a drawn wizard", () => {
  const turn = (label: string, look: string | undefined, result: Turn["result"] = "changed"): Turn => ({ key: label, type: "click_at", label, keys: "same-dom", screen: "s", ...(look ? { look } : {}), result });

  it("a Next pressed at one point on screens drawn anew is no loop", () => {
    const ring: Turn[] = [];
    for (let i = 0; i < 4; i++) {
      ring.push(turn(`Clicking at (${300 + i}, 400)`, `h${2 * i}`));
      ring.push(turn("Clicking at (472, 561)", `h${2 * i + 1}`));
    }
    assert.equal(loopGuard(ring), undefined);
  });

  it("trap: the same press on a screen that looks the same each time is still stopped", () => {
    const ring = [turn("Clicking at (472, 561)", "h1", "no change"), turn("Clicking at (472, 561)", "h1", "no change"), turn("Clicking at (472, 561)", "h1", "no change")];
    assert.ok(loopGuard(ring));
    const blind = [turn("Clicking at (472, 561)", undefined), turn("Clicking at (10, 10)", undefined), turn("Clicking at (472, 561)", undefined), turn("Clicking at (11, 10)", undefined), turn("Clicking at (472, 561)", undefined)];
    assert.equal(loopGuard(blind)?.guard, "repeat");
  });
});

describe("stuck after drags at points", () => {
  it("is told once how a filled slot looks", () => {
    assert.match(stuckAfterDrawnDrag([at(441, 274, "blue rectangle", { press: "drag", by: "341,0" } as never)]) ?? "", /covers that place's outline/);
  });
  it("trap: says nothing without a drag at points", () => {
    assert.equal(stuckAfterDrawnDrag([at(441, 274, "blue rectangle"), click("Save", "button")]), undefined);
  });
});

describe("a long form of pickers counted as filled", () => {
  const needs = intentNeeds("Fill step three fields", "Fill in every field this step shows from the brief (Birth date March 14, 1990 in the date picker, Occupation 'Product designer', Experience 7 years using the stepper), then press Next.");

  it("a list choice, a date picked after stepping months and a stepper count as values given", () => {
    const done = [click("Choose"), click("Product designer"), click("«"), click("‹"), click("‹ month"), click("14"), click("+"), click("+"), click("Next", "button")];
    assert.deepEqual(widgetPicks(done), [1, 5, 6, 7]);
    assert.equal(intentShortfall(needs, done), undefined);
  });

  it("trap: plain presses (a tab, a page number, Next alone) give no value", () => {
    assert.deepEqual(widgetPicks([click("Profile", "tab"), click("2", "link"), click("Next", "button")]), []);
    assert.match(intentShortfall(needs, [click("Profile", "tab"), click("2", "link"), click("Next", "button")])?.why ?? "", /nothing was typed/);
  });

  it("trap: values picked but no Next pressed after them is still short", () => {
    const saves = intentNeeds("Fill and save", "Set Experience to 7 years with the stepper, then press Save.");
    assert.equal(saves.submit, true);
    assert.match(intentShortfall(saves, [click("Save", "button"), click("+")])?.why ?? "", /no save or submit button was pressed/);
  });
});
