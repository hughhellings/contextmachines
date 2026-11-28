// A price limit with no currency sign (quantify.ts boundClaim, boundedUniversal; cache.ts keeps it). Pure, no browser.
// node --test cli/bare-bound.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { boundClaim, boundedUniversal, forcedUniversal, universalMeasures } from "../packages/scanner/src/tester/quantify.ts";

const G = "Check every course in the Web Table Example costs at least 20";
describe("boundClaim: a bare number after a cost verb", () => {
  it("reads 'costs at least 20' as a limit with no currency", () => {
    assert.deepEqual(boundClaim(G)?.bound, { op: ">=", value: 20, currency: "" });
    assert.deepEqual(boundClaim("check all plans are priced at 10 or less")?.bound, { op: "<=", value: 10, currency: "" });
    assert.deepEqual(boundClaim("check every ticket sells for under 15")?.bound, { op: "<", value: 15, currency: "" });
  });
  it("a sign still wins: 'under £20' keeps its currency", () => {
    assert.deepEqual(boundClaim("check every book shown costs under £20")?.bound, { op: "<", value: 20, currency: "£" });
  });
  for (const g of [
    "Check every course is at least 20",
    "Check all courses are under 20",
    "Check every train takes under 20 minutes",
    "Check every course costs at least 20 minutes",
    "Check every course costs at least 20%",
    "Check every course costs 20",
    "Check every order over 20 ships free",
    "Check only courses that cost at least 20 are listed",
  ])
    it(`no bare limit: "${g}"`, () => assert.equal(boundClaim(g), undefined));
});

describe("boundedUniversal: the planner's bare stand-in is measured as the goal's own limit", () => {
  it("an every_item 'at least 20' becomes a price check with the goal's bound", () => {
    const c = boundedUniversal(G, { kind: "every_item", mode: "every", text: "at least 20" });
    assert.equal(c.kind, "every_item");
    assert.deepEqual(c.kind === "every_item" ? c.bound : undefined, { op: ">=", value: 20, currency: "" });
    assert.equal(c.kind === "every_item" ? c.price : undefined, true);
  });
  it("the goal's number, never the planner's ('at least 5' is still measured against 20)", () => {
    const c = boundedUniversal(G, { kind: "every_item", mode: "every", text: "at least 5" });
    assert.deepEqual(c.kind === "every_item" ? c.bound : undefined, { op: ">=", value: 20, currency: "" });
  });
  it("a text check of a bare number stands in too; words never do", () => {
    assert.equal(boundedUniversal(G, { kind: "text_visible", text: "30" }).kind, "every_item");
    assert.deepEqual(boundedUniversal(G, { kind: "text_visible", text: "Selenium" }), { kind: "text_visible", text: "Selenium" });
  });
  it("with a sign in the goal, a bare stand-in is not read as the price (unchanged)", () => {
    const g = "check every book shown costs under £20";
    assert.deepEqual(boundedUniversal(g, { kind: "text_visible", text: "30" }), { kind: "text_visible", text: "30" });
  });
  it("forcedUniversal and universalMeasures carry the bare bound", () => {
    const m = forcedUniversal(G, [{ kind: "text_visible", text: "Selenium" }]);
    assert.deepEqual(m?.bound, { op: ">=", value: 20, currency: "" });
    assert.equal(universalMeasures(G, { kind: "every_item", mode: "every", price: true, bound: { op: ">=", value: 20, currency: "" } }), true);
    assert.equal(universalMeasures(G, { kind: "every_item", mode: "every", price: true, bound: { op: ">=", value: 20, currency: "$" } }), false);
  });
});

describe("a saved bare bound is kept", () => {
  it("currency '' survives a save; another string never does", () => {
    const c = checkFrom({ kind: "every_item", mode: "every", price: true, bound: { op: ">=", value: 20, currency: "" } });
    assert.deepEqual(c && c.kind === "every_item" ? c.bound : undefined, { op: ">=", value: 20, currency: "" });
    const bad = checkFrom({ kind: "every_item", mode: "every", price: true, bound: { op: ">=", value: 20, currency: "pts" } });
    assert.equal(bad && bad.kind === "every_item" ? bad.bound : "none", undefined);
  });
});
