// A reported claim's outcome judged by code (outcome.ts outcomeState): the whole sentence found, or nothing. A list
// with no item naming the words never makes it hold. Pure: no browser, no AI.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cardFrom } from "../packages/scanner/src/tester/goalspec.ts";
import { outcomeState } from "../packages/scanner/src/tester/outcome.ts";

const o = (kind: string, target: string, more: Record<string, unknown> = {}) => ({ kind, target, value: "", quantifier: "", count: 0, scope: "", place: "", ...more });

describe("a reported claim's outcome", () => {
  const NO = "Open the page and check it says that no value has two owners";
  const noCard = cardFrom({ actions: ["open the page"], effect: "look", outcomes: [o("quantified", "two owners", { quantifier: "no" })] }, NO, "x.test")!;
  const no = noCard.outcomes[0]!;

  it("is the sentence to find", () => {
    assert.deepEqual(no, { kind: "text", target: "no value has two owners", quantifier: "no" });
  });
  it("is never held when the words don't show", () => {
    assert.notEqual(outcomeState(no, { scope: "none", shows: false }, noCard).held, true);
    assert.equal(outcomeState(no, { scope: "none", shows: undefined }, noCard).held, undefined);
  });
  it("is never held by a list with no item naming it", () => {
    assert.notEqual(outcomeState(no, { scope: "none", items: ["a value has an owner"] }, noCard).held, true);
  });
  it("holds on the Rust page where the sentence shows on its place", () => {
    const G = "Open the chapter Understanding Ownership, go to What Is Ownership?, and check it lists the rule that each value in Rust has an owner";
    const c = cardFrom({ actions: ["open the chapter Understanding Ownership", "go to What Is Ownership?"], effect: "look", outcomes: [o("quantified", "has an owner", { value: "each value in Rust has an owner", quantifier: "each" })] }, G, "doc.rust-lang.org")!;
    const s = outcomeState(c.outcomes[0]!, { scope: "none", shows: true, place: { found: true, how: "heading", heading: "What Is Ownership?", title: "What Is Ownership? - The Rust Programming Language" } }, c);
    assert.equal(s.held, true, s.why);
  });
});
