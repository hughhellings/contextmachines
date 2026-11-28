// A step's words that say what to do only if the page asks ("if a code is asked for, enter one and
// submit it", "(press Submit if there is one)") don't make the step one that must type and save: the
// planner hedged, and the page may do it in one click. What a step says to do plainly still counts.
//   node --test cli/if-asked.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { intentNeeds, withoutIfAsked } from "../packages/scanner/src/tester/intent.ts";

describe("what to do only if the page asks", () => {
  it("is left out of what the step must do", () => {
    const n = intentNeeds("Redeem the voucher", "Choose Redeem voucher in the Account submenu, then complete the redemption: if a voucher code is asked for, enter a made-up test code like TEST-1 and submit it (press Redeem or Submit if there is one).");
    assert.deepEqual(n, { fill: false, submit: false });
    assert.deepEqual(intentNeeds("Open the offer", "Click Claim offer; if a form appears, fill it in with test values and save it."), { fill: false, submit: false });
    assert.deepEqual(intentNeeds("Accept", "Click Accept (press Save if there is one)."), { fill: false, submit: false });
    assert.equal(withoutIfAsked("Click Go. If prompted, type a name and submit.").includes("type"), false);
  });
  it("what it says plainly still counts, before or after the hedge", () => {
    assert.deepEqual(intentNeeds("Add a note", "Fill in the note and save it; if a confirm dialog appears, press OK."), { fill: true, submit: true });
    assert.deepEqual(intentNeeds("Add a note", "If a cookie bar shows, close it. Then type a note and press Save."), { fill: true, submit: true });
    assert.deepEqual(intentNeeds("Sign up", "Fill in the form and submit it"), { fill: true, submit: true });
    // A "then" ends the hedge: what comes after it is the step's own.
    assert.deepEqual(intentNeeds("Add a note", "If there is a cookie banner, dismiss it, then fill in the note and save it"), { fill: true, submit: true });
    assert.deepEqual(intentNeeds("Add a note", "If a dialog appears, close it and then type a note and press Save"), { fill: true, submit: true });
  });
  it("an if that isn't the page asking stays", () => {
    // "if you can" is no condition on the page: the step still says to type and save.
    assert.deepEqual(intentNeeds("Add a note", "Type a note and save it, if you can"), { fill: true, submit: true });
    assert.deepEqual(intentNeeds("Edit", "If the name is wrong, type the right one and save"), { fill: true, submit: true });
  });
});

