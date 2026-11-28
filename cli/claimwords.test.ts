// Claim words versus doing words (packages/scanner/src/tester/claimwords.ts), the typed-claim check of a second
// opinion (judge.ts checkedIsTyped, secondOpinionChecked) and the hyphenated-name token (goalspec.ts). Pure.
//   node --test --test-concurrency=2 cli/claimwords.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ownDoingWords, withoutDescribed, withoutReported } from "../packages/scanner/src/tester/claimwords.ts";
import { cardByCode, cardProblem, goalTokens } from "../packages/scanner/src/tester/goalspec.ts";
import { checkedIsTyped, secondOpinionChecked } from "../packages/scanner/src/tester/judge.ts";

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

describe("withoutReported", () => {
  it("blanks what the page is said to say or show, to the next instruction, keeping offsets", () => {
    const g = "Check the manual says it records changes, and that it can be switched";
    const out = withoutReported(g);
    assert.equal(out.length, g.length);
    assert.equal(squeeze(out), "Check the manual , and that it can be switched");
  });
  it("ends at then, and, after, a comma before a doing verb, and 'to' before a doing verb", () => {
    assert.equal(withoutReported("Click the button that shows the menu, then save the form"), "Click the button that shows the menu, then save the form", "no check word: a doing sense");
    assert.equal(squeeze(withoutReported("Check the button shows the menu, then save the form")), "Check the button , then save the form");
    assert.equal(squeeze(withoutReported("check it says Saved and delete the row")), "check it and delete the row");
    assert.equal(squeeze(withoutReported("check the list shows 3 items after you add one")), "check the list after you add one");
    assert.equal(squeeze(withoutReported("check it says done, delete it")), "check it , delete it");
    assert.equal(squeeze(withoutReported("check it tells you to save your work")), "check it to save your work");
  });
  it("ends at when/while/if before a person or a doing, at a person and a doing, and at a comma, colon or dash before an order", () => {
    assert.equal(squeeze(withoutReported("make sure it says Saved when you save the note")), "make sure it when you save the note");
    assert.equal(squeeze(withoutReported("check the board lists the card I move to Done")), "check the board I move to Done");
    assert.equal(squeeze(withoutReported("check the basket shows 2 items, buy them")), "check the basket , buy them");
    assert.equal(squeeze(withoutReported("check the board shows the card: archive it")), "check the board : archive it");
    assert.equal(squeeze(withoutReported("check the page says Draft — publish it")), "check the page — publish it");
    assert.equal(squeeze(withoutReported("check the page says when the shop opens")), "check the page", "no person or doing after when");
    assert.equal(squeeze(withoutReported("check it says itchy, spotty rash")), "check it", "a list of words is no order");
  });
  it("a quote's own words never end a span; a quote outside one stays", () => {
    assert.equal(squeeze(withoutReported("check it says 'Saved and sent'")), "check it");
    assert.equal(squeeze(withoutReported("Click 'Save' and check it says Saved")), "Click 'Save' and check it");
  });
  it("a bare show or list is an order, never a report", () => {
    assert.equal(withoutReported("show the menu and list the files"), "show the menu and list the files");
  });
});

describe("withoutDescribed", () => {
  it("blanks a noun's participle before a preposition, after a determiner only", () => {
    assert.equal(squeeze(withoutDescribed("check Spotlight is the film marked as Best Picture")), "check Spotlight is the film as Best Picture");
    assert.equal(squeeze(withoutDescribed("the items listed under Sale")), "the items under Sale");
    assert.equal(withoutDescribed("mark it as done"), "mark it as done", "a pronoun: a doing");
    assert.equal(withoutDescribed("mark the task as done"), "mark the task as done", "the verb comes first: nothing to blank");
  });
  it("ownDoingWords applies both", () => {
    assert.equal(squeeze(ownDoingWords("check the page shows the film marked as best")), "check the page");
  });
});

describe("checkedIsTyped and secondOpinionChecked", () => {
  it("only the checked values are read", () => {
    assert.equal(checkedIsTyped(["Apache-2.0"], ["phoenix"]), false);
    assert.equal(checkedIsTyped(["Buy oat milk"], ["Buy oat milk"]), true);
    assert.equal(checkedIsTyped(["the note Buy oat milk"], ["Buy oat milk"]), true, "a checked value holding a typed one");
    assert.equal(checkedIsTyped(["Buy oat milk"], ["Buy oat milk today"]), true, "part of what was typed");
    assert.equal(checkedIsTyped(["Alabama"], ["Ala"]), false, "whole words only");
    assert.equal(checkedIsTyped(["MIT"], ["Submit"]), false);
    assert.equal(checkedIsTyped(["ab"], ["ab"]), false, "a typed value under three characters counts for nothing");
  });
  it("the card's values and the check's own words, together", () => {
    assert.deepEqual(secondOpinionChecked([{ kind: "value", target: "licence", value: "Apache-2.0" }, { kind: "text", target: "MIT License" }], "x"), ["Apache-2.0", "MIT License", "x"]);
    assert.deepEqual(secondOpinionChecked([{ kind: "value", target: "licence", value: "Apache-2.0" }], ["Apache-2.0", undefined, ""]), ["Apache-2.0"]);
    assert.deepEqual(secondOpinionChecked([{ kind: "download", target: "a downloaded file" }], "Report.pdf"), ["Report.pdf"]);
    assert.deepEqual(secondOpinionChecked(undefined, undefined), []);
  });
});

describe("hyphenated names", () => {
  it("are one token, and a code card covers them", () => {
    assert.deepEqual(goalTokens("Open invoice INV-12, pay it, and check it says Paid."), ["INV-12"]);
    assert.deepEqual(goalTokens("check the licence is GPL-3.0-or-later"), ["GPL-3.0-or-later"]);
    assert.deepEqual(goalTokens("check it costs 20"), ["20"]);
    const card = cardByCode("Look at the gem's details and check the license is shown as GPL-3.0", "x.test");
    assert.equal(cardProblem(card), undefined, JSON.stringify(card.outcomes));
    assert.ok(card.outcomes.some((o) => o.value === "GPL-3.0"), JSON.stringify(card.outcomes));
  });
});
