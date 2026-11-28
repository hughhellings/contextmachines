// The run's every-item measure (quantify.ts) never ranges over a reported claim ("check it lists the rule that each
// value in Rust has an owner"): that is words the page says, checked as text. Real quantified goals read as before.
// Pure: no browser, no AI.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { boundClaim, forcedUniversal, looseQuantClause, quantClause } from "../packages/scanner/src/tester/quantify.ts";
import type { Check } from "../packages/scanner/src/tester/types.ts";

const G = "Open the chapter Understanding Ownership, go to What Is Ownership?, and check it lists the rule that each value in Rust has an owner";
const owner: Check[] = [{ kind: "text_visible", text: "Each value in Rust has an owner" } as Check];
const longterm: Check[] = [{ kind: "text_visible", text: "longterm" } as Check];

describe("quantify: a reported claim is no claim about every item", () => {
  it("the Rust goal gets no quantified clause and no forced measure", () => {
    assert.equal(quantClause(G), undefined);
    assert.equal(looseQuantClause(G), undefined);
    assert.equal(forcedUniversal(G, owner), undefined);
  });
  it("a reported price limit is no limit on every item", () => {
    assert.equal(boundClaim("check the page states that all plans are under £20"), undefined);
    assert.deepEqual(boundClaim("check all plans are under £20"), { bound: { op: "<", value: 20, currency: "£" }, clause: "all plans are under £20" });
  });
  it("real quantified goals read as before", () => {
    // Written down from the readings before the change.
    const L = "Look at the latest releases table and check every item in latest releases is longterm";
    assert.deepEqual(quantClause(L), { clause: "every item in latest releases is longterm", mode: "every" });
    assert.deepEqual(forcedUniversal(L, owner), { kind: "every_item", mode: "every", text: "longterm", soft: true });
    assert.deepEqual(forcedUniversal(L, longterm), { kind: "every_item", mode: "every", text: "longterm" });
    assert.equal(quantClause("Remove apples and check only pears left"), undefined);
    assert.equal(looseQuantClause("Remove apples and check only pears left"), undefined);
    const N = "check no item says sold out";
    assert.deepEqual(quantClause(N), { clause: "no item says sold out", mode: "none" });
    assert.deepEqual(forcedUniversal(N, owner), { kind: "every_item", mode: "none", text: "sold out", soft: true });
    const P = "check all prices are under £20";
    assert.equal(quantClause(P), undefined);
    assert.deepEqual(looseQuantClause(P), { clause: "all prices are under £20", mode: "every" });
    assert.deepEqual(forcedUniversal(P, owner), { kind: "every_item", mode: "every", text: "under £20", soft: true, about: "price", named: true });
    const S = "check every story title starts with Show HN";
    assert.deepEqual(looseQuantClause(S), { clause: "every story title starts with Show HN", mode: "every" });
    assert.deepEqual(forcedUniversal(S, owner), { kind: "every_item", mode: "every", text: "HN", soft: true, about: "start", named: true });
    const B = "check all plans are under £20";
    assert.deepEqual(forcedUniversal(B, owner), { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 20, currency: "£" }, about: "plan", soft: true, named: true });
  });
});
