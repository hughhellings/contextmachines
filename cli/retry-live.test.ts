// EY5 (B): a live step that keeps working until its checks show, within its own budget (retry.ts, pure parts).
//   node --test --test-concurrency=2 cli/retry-live.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { echoedAfterTold, LIVE_RETRIES, moreTogglesAfterTold, retryTold, toggleKey, togglesChanged, withoutUndoneToggles } from "../packages/scanner/src/tester/retry.ts";

describe("retryTold", () => {
  const s = { told: 0, own: 2, maxPerStep: 8, lead: "done" as const, expected: '"2 items left"', found: '"3 items left"', same: false };
  it("is capped at LIVE_RETRIES (2)", () => {
    assert.equal(LIVE_RETRIES, 2);
    assert.ok(retryTold({ ...s, told: 0 }));
    assert.ok(retryTold({ ...s, told: 1 }));
    assert.equal(retryTold({ ...s, told: 2 }), undefined);
  });
  it("only with a turn left after this one (own < maxPerStep - 1)", () => {
    assert.ok(retryTold({ ...s, own: 6 }));
    assert.equal(retryTold({ ...s, own: 7 }), undefined);
    assert.equal(retryTold({ ...s, own: 8 }), undefined);
  });
  it("says what was expected and found, the snapshot, and how to put a wrong press back", () => {
    const m = retryTold(s)!;
    assert.match(m, /^You said done, but the check didn't hold: expected "2 items left"; found "3 items left"\./);
    assert.match(m, /The page as it is now is in this turn's snapshot\./);
    assert.match(m, /put it back first\. Never tick or press other items to make a count come out\. Never type the expected words yourself: typed words never count\. Say stuck if the site won't do it\.$/);
    assert.match(retryTold({ ...s, lead: "also", expected: "checkbox eggs is checked", found: "unchecked" })!, /^The step's check now holds, but its other check doesn't: expected checkbox eggs is checked; found unchecked\./);
  });
  it("says the action didn't land only when the outline is the same", () => {
    assert.doesNotMatch(retryTold(s)!, /didn't land/);
    assert.match(retryTold({ ...s, same: true })!, /Your last action changed nothing on the page, so it didn't land: try another way\./);
  });
  it("the same state gives the same words", () => assert.equal(retryTold(s), retryTold({ ...s })));
});

describe("echoedAfterTold", () => {
  const own = ["Tick eggs", "Tick the eggs todo so the counter is right", "Add milk, eggs and bread and check the counter is right"];
  it("the check's words typed after the retry: an echo", () => assert.equal(echoedAfterTold(["2 items left"], "2 items left", own), true));
  it("typed before the retry (in own): no echo", () => assert.equal(echoedAfterTold(["2 items left"], "2 items left", [...own, "2 items left"]), false));
  it("a value the step's own words hold: no echo", () => assert.equal(echoedAfterTold(["milk"], "milk", ["add milk"]), false));
  it("a value shorter than 3 characters: no echo", () => {
    assert.equal(echoedAfterTold(["2"], "2 items left", own), false);
    assert.equal(echoedAfterTold(["ab"], "ab", []), false);
  });
  it("words that hold the value, or a value that holds them", () => {
    assert.equal(echoedAfterTold(["left now: 2 items left!"], "2 items left", own), true);
    assert.equal(echoedAfterTold(["items left"], "2 items left", own), true);
    assert.equal(echoedAfterTold(["bananas"], "2 items left", own), false);
  });
});

describe("withoutUndoneToggles", () => {
  const box = (name: string, nth: number) => ({ type: "click", target: { role: "checkbox", name, nth } });
  const bread = box("Toggle Todo", 2);
  const bread2 = box("Toggle Todo", 2);
  const eggs = box("Toggle Todo", 1);
  const kb = toggleKey(bread.target)!;
  const ke = toggleKey(eggs.target)!;
  /** Each click's page reads: "000" is milk, eggs, bread all unticked. */
  const snaps = (m: [object, string, string][]) => {
    const at = new Map(m.map(([a, before, after]) => [a, { before, after }]));
    return (a: object) => at.get(a);
  };
  it("[bread, bread, eggs], bread put back and eggs ticked: [eggs]", () => {
    const out = withoutUndoneToggles([bread, bread2, eggs], new Map([[kb, false], [ke, false]]), new Map([[kb, false], [ke, true]]), snaps([[bread, "000", "001"], [bread2, "001", "000"], [eggs, "000", "010"]]));
    assert.deepEqual(out, [eggs]);
  });
  it("an odd number of clicks is kept", () => {
    const b3 = box("Toggle Todo", 2);
    const out = withoutUndoneToggles([bread, bread2, b3, eggs], new Map([[kb, false], [ke, false]]), new Map([[kb, true], [ke, true]]), snaps([[bread, "000", "001"], [bread2, "001", "000"], [b3, "000", "001"], [eggs, "001", "011"]]));
    assert.deepEqual(out, [bread, bread2, b3, eggs]);
  });
  it("a list that moves ticked rows down: two clicks on the first row ticked two items, both kept", () => {
    // [a, b, c]: click row 0 ticks a, the list becomes [b, c, a✓]; click row 0 again ticks b: [c, a✓, b✓].
    const first = box("Toggle Todo", 0);
    const again = box("Toggle Todo", 0);
    const k0 = toggleKey(first.target)!;
    const out = withoutUndoneToggles([first, again], new Map([[k0, false]]), new Map([[k0, false]]), snaps([[first, "000", "001"], [again, "001", "011"]]));
    assert.deepEqual(out, [first, again]);
  });
  it("another tick between the two clicks keeps every click", () => {
    const out = withoutUndoneToggles([bread, eggs, bread2], new Map([[kb, false], [ke, false]]), new Map([[kb, false], [ke, true]]), snaps([[bread, "000", "001"], [eggs, "001", "011"], [bread2, "011", "010"]]));
    assert.deepEqual(out, [bread, eggs, bread2]);
  });
  it("never leaves the step with nothing but waits", () => {
    const wait = { type: "wait" };
    const out = withoutUndoneToggles([bread, bread2, wait], new Map([[kb, false]]), new Map([[kb, false]]), snaps([[bread, "000", "001"], [bread2, "001", "000"]]));
    assert.deepEqual(out, [bread, bread2, wait]);
  });
  it("states that couldn't be read keep everything", () => {
    const s = snaps([[bread, "000", "001"], [bread2, "001", "000"]]);
    assert.deepEqual(withoutUndoneToggles([bread, bread2, eggs], undefined, new Map([[kb, false]]), s), [bread, bread2, eggs]);
    assert.deepEqual(withoutUndoneToggles([bread, bread2, eggs], new Map(), new Map([[kb, false]]), s), [bread, bread2, eggs]);
    assert.deepEqual(withoutUndoneToggles([bread, bread2, eggs], new Map([[kb, false]]), new Map([[kb, false]])), [bread, bread2, eggs]);
    assert.deepEqual(withoutUndoneToggles([bread, bread2, eggs], new Map([[kb, false]]), new Map([[kb, false]]), snaps([[bread, "000", "001"]])), [bread, bread2, eggs]);
  });
  it("a click on anything else is never dropped", () => {
    const button = { type: "click", target: { role: "button", name: "Toggle", nth: 0 } };
    const button2 = { type: "click", target: { role: "button", name: "Toggle", nth: 0 } };
    const k = "button\ntoggle\n0";
    assert.deepEqual(withoutUndoneToggles([button, button2], new Map([[k, false]]), new Map([[k, false]]), snaps([[button, "0", "1"], [button2, "1", "0"]])), [button, button2]);
    const fill = { type: "fill", target: { role: "checkbox", name: "Toggle Todo", nth: 2 } };
    const fill2 = { type: "fill", target: { role: "checkbox", name: "Toggle Todo", nth: 2 } };
    assert.deepEqual(withoutUndoneToggles([fill, fill2], new Map([[kb, false]]), new Map([[kb, false]]), snaps([[fill, "0", "1"], [fill2, "1", "0"]])), [fill, fill2]);
  });
});

describe("moreTogglesAfterTold", () => {
  const set = (...k: string[]) => new Set(k);
  it("eggs at the tell, eggs and bread at the end: NOT SURE", () => assert.match(moreTogglesAfterTold([set("eggs")], set("eggs", "bread"))!, /changed more tick boxes than it had before \(1 then, 2 at the end\)/));
  it("bread at the tell, eggs at the end (a wrong tick put back): no", () => assert.equal(moreTogglesAfterTold([set("bread")], set("eggs")), undefined));
  it("nothing changed at the tell (the tick didn't land), eggs at the end: no", () => assert.equal(moreTogglesAfterTold([set()], set("eggs")), undefined));
  it("nothing at the first tell, eggs at the second, two at the end: NOT SURE", () => assert.ok(moreTogglesAfterTold([set(), set("eggs")], set("eggs", "bread"))));
  it("no tell: no", () => assert.equal(moreTogglesAfterTold([], set("eggs", "bread")), undefined));
  it("togglesChanged: a changed state, and one gone from the page", () => {
    assert.deepEqual([...togglesChanged(new Map([["a", false], ["b", false], ["c", true]]), new Map([["a", true], ["b", false]]))].sort(), ["a", "c"]);
  });
});
