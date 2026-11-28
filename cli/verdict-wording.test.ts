// How a verdict is worded and measured, each case from a run on the public benchmark:
// - "submit the search" is a search, not a save (a Wikipedia search ended NOT SURE);
// - a claim is about typed text only when its value is the typed text ("born 1950" after typing "Alan Turing");
// - a check whose words say the goal's clause word for word measured it;
// - a failed text check says the words aren't there, with the nearest line, not the page's menus.
//   node --test cli/verdict-wording.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { expected, nearestLine } from "../packages/scanner/src/tester/check.ts";
import { intentNeeds } from "../packages/scanner/src/tester/intent.ts";
import { claimAboutTyped, judgedOutcome } from "../packages/scanner/src/tester/judge.ts";
import { saysClause, unmeasuredClause } from "../packages/scanner/src/tester/run.ts";
import type { Check } from "../packages/scanner/src/tester/types.ts";

describe("a search is not a save", () => {
  it("'submit the search' doesn't make the step a save", () => {
    assert.deepEqual(intentNeeds("Search and open article", "Type Ada Lovelace into the Search Wikipedia box, submit the search, and open the Ada Lovelace article from the suggestions or results."), { fill: true, submit: false });
    assert.equal(intentNeeds("Search", "Type lamp into the search box and run the query").submit, false);
  });
  it("TRAP a real save still is one", () => {
    assert.equal(intentNeeds("Add a note", "Type hello into the note box and submit it.").submit, true);
    assert.equal(intentNeeds("Save the search", "Type lamp into the search box and save the search as 'Lamps'.").submit, true);
    assert.equal(intentNeeds("Send", "Write a message and send it").submit, true);
  });
});

describe("a claim about typed text", () => {
  const GOAL = "Search for Alan Turing, open his article, and check it says he was born in 1950";
  it("a claim naming the typed search words but checking a year isn't about the typing", () => {
    assert.equal(claimAboutTyped(GOAL, ["Alan Turing"]), false);
    assert.equal(claimAboutTyped("the page says 'born 1950'", ["Alan Turing"]), false);
  });
  it("one whose value is the typed text is", () => {
    assert.equal(claimAboutTyped('the list shows "buy milk"', ["buy milk"]), true);
    assert.equal(claimAboutTyped("the note buy milk is listed", ["buy milk"]), true);
    assert.equal(claimAboutTyped("the note buy milk is listed", []), false);
  });
  it("the judge's 'fails' on such a claim is a fails, not a doubt about a box", () => {
    const answer = { reasoning: "The article says he was born on 23 June 1912.", evidence: [], verdict: "fails" };
    assert.equal(judgedOutcome(answer, 'heading "Alan Turing"', false, { typed: ["Alan Turing"], claim: GOAL }).verdict, "fails");
    assert.equal(judgedOutcome(answer, 'textbox "Note": buy milk', false, { typed: ["buy milk"], claim: "the note buy milk is listed" }).verdict, "not_sure");
  });
});

describe("a check that says the clause word for word measured it", () => {
  const passed = (check: Check, weak?: string) => ({ verdict: "passed", ...(weak ? { weak } : {}), check });
  const RUST = "Open the chapter Understanding Ownership, go to What Is Ownership?, and check it lists the rule that each value in Rust has an owner";
  it("'each' inside the rule's own words isn't a claim about every item", () => {
    assert.equal(unmeasuredClause(RUST, [passed({ kind: "element_visible", role: "heading", name: "Understanding Ownership" }), passed({ kind: "text_visible", text: "Each value in Rust has an owner", inView: true })]), undefined);
  });
  it("on a goal that changes nothing, a check that held from the start measured it", () => {
    const PHP = "Read the function summary and check it says str_replace replaces all occurrences of the search string with the replacement string";
    const held = "its check already held before the test, so it proves little";
    assert.equal(unmeasuredClause(PHP, [passed({ kind: "text_visible", text: "Replace all occurrences of the search string with the replacement string" }, held)]), undefined);
  });
  it("TRAP not on a goal that adds something, nor a check on the test's own typing, nor part of an 'every' claim", () => {
    const ADD = "Add a note saying the meeting is moved to Friday and check it says the meeting is moved to Friday";
    assert.ok(unmeasuredClause(ADD, [passed({ kind: "text_visible", text: "the meeting is moved to Friday" }, "its check already held before the step, so it proves little")]));
    const READ = "check it says the meeting is moved to Friday";
    assert.ok(unmeasuredClause(READ, [passed({ kind: "text_visible", text: "the meeting is moved to Friday" }, "the test typed its check's words itself, so it proves little")]));
    assert.equal(saysClause("check every item shown is by Ada Lane", { kind: "element_visible", role: "heading", name: "is by Ada Lane" }), false);
    assert.equal(saysClause("check it says Rust is fast", { kind: "text_visible", text: "Rust" }), false, "fewer than four words never says a clause");
  });
});

describe("a failed text check says what's missing", () => {
  it("names the words and the nearest line, never the page's opening menus", () => {
    const page = "Jump to content\nMain menu\nSearch\nDonate\nAlan Turing\nBorn 23 June 1912, Maida Vale, London\nDied 7 June 1954";
    assert.equal(nearestLine(page, "born 1950"), "Born 23 June 1912, Maida Vale, London");
    assert.equal(nearestLine(page, "the and for"), undefined);
    assert.equal(expected({ kind: "text_visible", text: "born 1950" }), 'the page shows "born 1950"', "the expectation itself is unchanged (it feeds prompts)");
  });
});
