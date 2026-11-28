// M1C: an AI's count outcome read against the code's own reading of the goal (goalspec.ts countsSettled).
// From the quick set's w11 (TodoMVC): the AI's card counted the list items showing "items left" (0, not 2) and the
// items showing "todos" (the three it was told to add), so every run was NOT SURE where the release PASSed.
//   env -u ANTHROPIC_API_KEY node --test cli/consistency-traps-M1C.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cardByCode, cardFrom } from "../packages/scanner/src/tester/goalspec.ts";

const H = "todo.example.test";
const ai = (outcomes: Record<string, unknown>[], effect = "write") => ({ actions: ["do it"], effect, outcomes: outcomes.map((o) => ({ value: "", quantifier: "", count: 0, scope: "", place: "", ...o })) });
const outs = (goal: string, o: Record<string, unknown>[]) => cardFrom(ai(o), goal, H)!.outcomes;

describe("an AI's count outcome, read against the code's reading (pure)", () => {
  it("a count whose number and words are a line the goal says ('2 items left'): that text, whatever the wording", () => {
    const want = [{ kind: "text", target: "2 items left" }];
    assert.deepEqual(outs("Add three todos (milk, eggs, bread), mark eggs as completed, and check it says 2 items left", [{ kind: "count", target: "todos", count: 3 }, { kind: "count", target: "items left", count: 2 }]), want);
    assert.deepEqual(outs("add todos milk, eggs, bread; complete eggs; 2 items left", [{ kind: "count", target: "items left", count: 2 }]), want);
    assert.deepEqual(outs("Add three todos (milk, eggs, bread), mark eggs as completed, and check it says 2 items left", [{ kind: "count", target: "items left", count: 2 }, { kind: "text", target: "2 items left" }]), want, "said once");
    // The FAIL twin keeps its claim, as text: the page's "2 items left" never shows "3 items left".
    assert.deepEqual(outs("Add two todos (milk, eggs) and check it says 3 items left", [{ kind: "count", target: "items left", count: 3 }, { kind: "count", target: "todos", count: 2 }]), [{ kind: "text", target: "3 items left" }]);
  });
  it("a count whose number is said once, only in an action ('Add three todos'): dropped", () => {
    assert.deepEqual(outs("Add three todos (milk, eggs, bread) and check eggs is listed", [{ kind: "count", target: "todos", count: 3 }, { kind: "text", target: "eggs" }]), [{ kind: "text", target: "eggs" }]);
  });
  it("kept: a count the code reads too, a count the claim says, a number said in the action and the claim", () => {
    assert.deepEqual(outs("Check the cart has 2 items", [{ kind: "count", target: "items", count: 2, scope: "cart" }]), [{ kind: "count", target: "items", count: 2, scope: "cart" }]);
    assert.deepEqual(outs("Add 2 rows and check there are 2 rows", [{ kind: "count", target: "rows", count: 2 }]), [{ kind: "count", target: "rows", count: 2 }]);
    assert.deepEqual(outs("Click Add Element three times and check there are three Delete buttons", [{ kind: "count", target: "Delete buttons", count: 3 }]), [{ kind: "count", target: "Delete buttons", count: 3 }]);
    assert.deepEqual(outs("Add three notes and check the list has 3 items", [{ kind: "count", target: "items", count: 3 }]), [{ kind: "count", target: "items", count: 3 }]);
    assert.deepEqual(outs("Open Active tasks and check pears is listed twice", [{ kind: "count", target: "pears", count: 2 }]), [{ kind: "count", target: "pears", count: 2 }]);
  });
  it("the code's own card is unchanged by it", () => {
    assert.deepEqual(cardByCode("Check the cart has 2 items", H).outcomes, [{ kind: "count", target: "items", count: 2, scope: "cart" }]);
    assert.deepEqual(cardByCode("Add three todos (milk, eggs, bread), mark eggs as completed, and check it says 2 items left", H).outcomes, [{ kind: "text", target: "2 items left" }]);
  });
});
