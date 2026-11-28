// Wave 1 merge: where the wave's rules met. The action-coverage guard (N2) reads an add done by typing and
// Enter, and a clause that points back ("enter it"); "ended where it began" (N4) is no gap when the goal asks
// to go back and the browser's back took it there. Pure; every name and value is invented.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clauseDone } from "../packages/scanner/src/tester/intent.ts";
import { goalAmountMissing, reachProblem } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";

const fill = (value: string, name = "What to do"): CachedAction => ({ type: "fill", target: { role: "textbox", name, nth: 0 }, value });
const key = (k: string): CachedAction => ({ type: "press", key: k });
const click = (name: string, role = "button"): CachedAction => ({ type: "click", target: { role, name, nth: 0 } });

describe("clauseDone: an add by typing and Enter, and a clause that points back", () => {
  it("a value typed, then Enter, adds or sends", () => {
    assert.equal(clauseDone("Add todos", [fill("milk"), key("Enter")]), true);
    assert.equal(clauseDone("send a message", [fill("Hello there", "Message"), key("Enter")]), true);
  });
  it("trap: Enter alone, a value never sent, or Enter before the typing is no add", () => {
    assert.equal(clauseDone("Add todos", [key("Enter")]), false);
    assert.equal(clauseDone("Add todos", [fill("milk")]), false);
    assert.equal(clauseDone("Add todos", [key("Enter"), fill("milk")]), false);
    assert.equal(clauseDone("delete the draft", [fill("x"), key("Enter")]), false);
  });
  it("'enter it' is done by any value typed; 'click it' by any press", () => {
    assert.equal(clauseDone("enter it", [fill("CODE-4417", "Code")]), true);
    assert.equal(clauseDone("click it", [click("Open")]), true);
  });
  it("trap: a pronoun never stands in for the verb's own control ('buy it' needs a buy)", () => {
    assert.equal(clauseDone("buy it", [click("Blue mug", "link")]), false);
    assert.equal(clauseDone("enter it", [click("Verify")]), false);
    assert.equal(clauseDone("click it", [fill("abc")]), false);
  });
});

describe("reachProblem: back where it began", () => {
  const f = { start: "http://x.test/controls", end: "http://x.test/controls/", text: 200 };
  it("is a gap when the page bounced it back", () => {
    assert.match(reachProblem(f) ?? "", /ended on the page it began on/);
  });
  it("is the goal's end when the goal asks to go back and the browser's back took it there", () => {
    assert.equal(reachProblem({ ...f, wentBack: true }), undefined);
  });
  it("trap: going back never hides a server error or a page with no words", () => {
    assert.match(reachProblem({ ...f, wentBack: true, status: 500 }) ?? "", /500/);
    assert.match(reachProblem({ ...f, wentBack: true, text: 0 }) ?? "", /no words/);
  });
});

describe("goalAmountMissing: a money amount the goal names, read on the page by value", () => {
  it("is shown when the page has it, written any common way", () => {
    assert.equal(goalAmountMissing("check the Pro plan costs £20", "Pro: £20.00 a month"), undefined);
    assert.equal(goalAmountMissing("check the total is $1,250", "Total $1250.00"), undefined);
    assert.equal(goalAmountMissing("check it costs 20 EUR", "Price: €20"), undefined);
    assert.equal(goalAmountMissing("open the Pricing page", "Pro: £25"), undefined);
    assert.equal(goalAmountMissing("check the basket total is under £50", "Total £45.10"), undefined);
    assert.equal(goalAmountMissing("check every plan costs between £5 and £30", "Basic £9"), undefined);
  });
  it("trap: another value, or the same number under another sign, is not it", () => {
    assert.equal(goalAmountMissing("check the Pro plan costs £20", "Basic: £5 Pro: £25 a month"), "£20");
    assert.equal(goalAmountMissing("check the Pro plan costs £20", "Pro: $20 a month"), "£20");
    assert.equal(goalAmountMissing("check the Pro plan costs £20", "Pro: £200 a month"), "£20");
  });
});
