// "at least N" in a goal: a lower bound the goal card carries (quantifier "at least") and the end gate judges as a
// bound, never as an exact count. "At least one" is an existence claim: unmeasured, it leaves the steps' own
// checks to decide. Strict twins: "at least 2" and every exact count still need the list measured, an empty list
// found is contrary, and too few items is contrary only for the generic item nouns. Pure, no browser.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/at-least-count.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { addedTokens, cacheCard, cachedCard, cardByCode, cardFrom, cardProblem, tokenSet } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { cardGate, outcomeState, type GateInput, type OutcomeFacts } from "../packages/scanner/src/tester/outcome.ts";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const RELEASES = "Open the Releases page for this repository and check it lists at least one release with a version number";
const ai = (kind: GoalOutcome["kind"], target: string, more: Partial<GoalOutcome> = {}) => ({ kind, target, value: "", quantifier: "", count: 0, scope: "", place: "", ...more });
const answer = (outcomes: unknown[]) => ({ actions: ["Open the Releases page for this repository"], effect: "look", outcomes });

describe("goalspec: the token", () => {
  it("\"at least\" before a count is a quantifier token, with the count", () => {
    assert.deepEqual(tokenSet(RELEASES), ["n:1", "q:at least"]);
    assert.deepEqual(tokenSet("check there are at least 3 results"), ["n:3", "q:at least"]);
    assert.deepEqual(tokenSet("check there are AT  LEAST 12 rows"), ["n:12", "q:at least"]);
  });
  it("never before a repeat or a wait, nor without a count", () => {
    assert.deepEqual(tokenSet("wait at least 2 seconds and check it says Done"), ["n:2"]);
    assert.deepEqual(tokenSet("press Retry at least 3 times"), ["n:3"]);
    assert.deepEqual(tokenSet("click Next at least once and check page 2 shows"), ["n:1", "n:2"]);
    assert.deepEqual(tokenSet("check pears is listed at least twice"), ["n:2"]);
    assert.deepEqual(tokenSet("check at least one of the links works"), []);
    assert.deepEqual(tokenSet("check it shows at least some results"), []);
  });
});

describe("goalspec: the card", () => {
  it("the code card reads \"at least N\" of item nouns as a lower bound", () => {
    assert.deepEqual(cardByCode("Search for shoes and check there are at least 3 results", "shop.test").outcomes, [{ kind: "count", target: "results", count: 3, quantifier: "at least" }]);
    const cart = cardByCode("Add the mug and check the cart has at least 2 items", "shop.test").outcomes;
    assert.deepEqual(cart, [{ kind: "count", target: "items", count: 2, quantifier: "at least", scope: "cart" }]);
  });
  it("exact counts keep their old reading", () => {
    assert.deepEqual(cardByCode("Search for shoes and check there are exactly 3 results", "shop.test").outcomes, [{ kind: "count", target: "results", count: 3, quantifier: "exactly" }]);
    assert.deepEqual(cardByCode("Search for shoes and check there are 3 results", "shop.test").outcomes, [{ kind: "count", target: "results", count: 3 }]);
  });
  it("an AI card that drops \"at least\" is sent back; one that keeps it is used", () => {
    const dropped = cardFrom(answer([ai("count", "releases with a version number", { count: 1, place: "Releases page" })]), RELEASES, "github.com")!;
    assert.match(cardProblem(dropped) ?? "", /"at least"/);
    const kept = cardFrom(answer([ai("count", "releases with a version number", { count: 1, quantifier: "at least", place: "Releases page" })]), RELEASES, "github.com")!;
    assert.equal(cardProblem(kept), undefined);
    assert.equal(kept.outcomes[0]!.quantifier, "at least");
  });
  it("an AI card may never add \"at least\" the goal didn't say", () => {
    const goal = "Open the Releases page and check it lists one release";
    const card = cardFrom(answer([ai("count", "release", { count: 1, quantifier: "at least" })]), goal, "github.com")!;
    assert.deepEqual(addedTokens(card), ["at least"]);
    assert.ok(cardProblem(card));
  });
  it("a cached card read before \"at least\" was a token is not reused for such a goal; other goals' cards still are", () => {
    const d = mkdtempSync(join(tmpdir(), "cm-atleast-"));
    dirs.push(d);
    const file = join(d, "cards.json");
    const old: GoalCard = { version: 1, goal: RELEASES, host: "github.com", actions: ["Open the Releases page for this repository"], effect: "look", outcomes: [{ kind: "count", target: "releases with a version number", count: 1 }], tokens: ["one"] };
    cacheCard(file, old);
    assert.equal(cachedCard(file, RELEASES, "github.com"), undefined);
    const plain = "Open the Releases page and check it shows v1.0";
    const other: GoalCard = { version: 1, goal: plain, host: "github.com", actions: ["Open the Releases page"], effect: "look", outcomes: [{ kind: "text", target: "v1.0" }], tokens: [] };
    cacheCard(file, other);
    assert.ok(cachedCard(file, plain, "github.com"));
  });
});

const f = (x: Partial<OutcomeFacts>): OutcomeFacts => ({ scope: "none", ...x });
const tok = { tokens: ["at least", "1"], goal: RELEASES };
const release: GoalOutcome = { kind: "count", target: "releases with a version number", count: 1, quantifier: "at least", place: "Releases page" };

describe("outcomeState: at least N", () => {
  it("generic items: N or more holds", () => {
    assert.equal(outcomeState({ kind: "count", target: "results", count: 1, quantifier: "at least" }, f({ items: ["v1.65.1", "v1.65.0"] }), tok).held, true);
    assert.equal(outcomeState({ kind: "count", target: "results", count: 2, quantifier: "at least" }, f({ items: ["a", "b", "c"] }), tok).held, true);
  });
  it("trap: an empty list found is contrary", () => {
    assert.equal(outcomeState(release, f({ items: [] }), tok).held, false);
    assert.equal(outcomeState({ kind: "count", target: "results", count: 1, quantifier: "at least" }, f({ items: [] }), tok).held, false);
  });
  it("no list found: not known", () => {
    assert.equal(outcomeState(release, f({}), tok).held, undefined);
  });
  it("trap: too few generic items is contrary, never held", () => {
    assert.equal(outcomeState({ kind: "count", target: "results", count: 3, quantifier: "at least" }, f({ items: ["a", "b"] }), tok).held, false);
  });
  it("trap: a descriptive target no item shows is not known, never held and never contrary", () => {
    assert.equal(outcomeState(release, f({ items: ["v1.65.1", "v1.65.0"] }), tok).held, undefined);
    assert.equal(outcomeState({ ...release, count: 3 }, f({ items: ["v1.65.1"] }), tok).held, undefined);
  });
  it("named items: one showing the words proves \"at least one\"; past one, a described target is never held", () => {
    const pear: GoalOutcome = { kind: "count", target: "pears", count: 1, quantifier: "at least" };
    assert.equal(outcomeState(pear, f({ items: ["pears", "apples"] }), { tokens: [], goal: "check at least 1 pears is shown" }).held, true);
    const pears: GoalOutcome = { kind: "count", target: "pears", count: 2, quantifier: "at least" };
    assert.equal(outcomeState(pears, f({ items: ["pears", "pears jam", "apples"] }), { tokens: [], goal: "check pears is shown at least 2 ways" }).held, undefined);
    assert.equal(outcomeState(pears, f({ items: ["pears", "apples"] }), { tokens: [], goal: "check pears is shown at least 2 ways" }).held, undefined);
  });
  it("trap: \"rated at least 4 stars\" read as a count is never held by review rows that mention stars", () => {
    const stars: GoalOutcome = { kind: "count", target: "stars", count: 4, quantifier: "at least" };
    const rows = ["5 stars Great", "3 stars ok", "1 stars bad", "2 stars meh", "4 stars fine"];
    const s = outcomeState(stars, f({ items: rows }), { tokens: ["at least", "4"], goal: "Open the product and check it is rated at least 4 stars" });
    assert.notEqual(s.held, true);
    assert.equal(outcomeState({ kind: "count", target: "characters", count: 8, quantifier: "at least" }, f({ items: ["8 characters", "letters", "characters a", "characters b", "characters c", "characters d", "characters e", "characters f"] }), { tokens: ["at least", "8"], goal: "check the password needs at least 8 characters" }).held, undefined);
  });
  it("a card that wrote it as kind quantified is still a bound, not \"every\"", () => {
    assert.equal(outcomeState({ kind: "quantified", target: "results", count: 2, quantifier: "at least" }, f({ items: ["a", "b"] }), tok).held, true);
    assert.equal(outcomeState({ kind: "quantified", target: "results", count: 3, quantifier: "at least" }, f({ items: ["a", "b"] }), tok).held, false);
  });
  it("exact counts are untouched: \"exactly 1\" against two items is contrary", () => {
    assert.equal(outcomeState({ kind: "count", target: "results", count: 1 }, f({ items: ["a", "b"] }), tok).held, false);
  });
});

describe("cardGate: at least N", () => {
  const card = (outcomes: GoalOutcome[], goal = RELEASES, tokens = ["at least", "one"]): GoalCard => ({ version: 1, goal, host: "github.com", actions: ["Open the Releases page for this repository"], effect: "look", outcomes, tokens });
  const gate = (c: GoalCard, end: Partial<OutcomeFacts>, more: Partial<GateInput> = {}) =>
    cardGate({ card: c, end: { outcomes: c.outcomes.map(() => f(end)) }, start: { outcomes: c.outcomes.map(() => f({})) }, beforeLast: { outcomes: c.outcomes.map(() => f({})) }, actionsDone: 1, write: false, keptProof: false, downloaded: false, ...more } satisfies GateInput);
  it("fix: \"at least one\" with no list found and no step count is unmeasured (the steps decide), never not_held nor held", () => {
    const g = gate(card([release]), {});
    assert.equal(g.status, "unmeasured");
  });
  it("strict twin: \"at least 3\" with no list found is still not_held, how many items", () => {
    const g = gate(card([{ ...release, count: 3 }], "Open the Releases page and check it lists at least 3 releases with a version number", ["at least", "3"]), {});
    assert.equal(g.status, "not_held");
    assert.match(g.why, /how many items/);
  });
  it("strict twin: an exact count of one with no list found is still not_held", () => {
    const { quantifier: _q, ...exact } = release;
    assert.equal(gate(card([exact], "Open the Releases page and check it lists one release with a version number", ["one"]), {}).status, "not_held");
  });
  it("strict twin: every release marked Latest with no list found is still not_held", () => {
    assert.equal(gate(card([{ kind: "quantified", target: "Latest", quantifier: "every" }], "Open the Releases page and check every release is marked Latest", ["every"]), {}).status, "not_held");
  });
  it("FAIL twin: an empty list found is not_held", () => {
    assert.equal(gate(card([release]), { items: [] }).status, "not_held");
  });
  it("trap: \"at least one result\" with no list found is not_held, never left to a step's text check", () => {
    const g = gate(card([{ kind: "count", target: "result", count: 1, quantifier: "at least" }], "Search for zzz and check there is at least one result", ["at least", "one"]), {});
    assert.equal(g.status, "not_held");
    assert.match(g.why, /how many items/);
    const results = gate(card([{ kind: "count", target: "results", count: 1, quantifier: "at least" }], "Search for zzz and check there is at least 1 results", ["at least", "1"]), {});
    assert.equal(results.status, "not_held");
  });
  it("trap: \"the cart has at least 1 item\" with the cart not found is not_held, never another list's count", () => {
    const o: GoalOutcome = { kind: "count", target: "item", count: 1, quantifier: "at least", scope: "cart" };
    const g = gate(card([o], "Add the mug and check the cart has at least 1 item", ["at least", "1"]), { scope: "missing", items: ["Mug", "Plate"] });
    assert.equal(g.status, "not_held");
    const orders = gate(card([{ kind: "count", target: "orders", count: 1, quantifier: "at least", scope: "orders list" }], "check the orders list has at least 1 orders", ["at least", "1"]), {});
    assert.equal(orders.status, "not_held");
  });
  it("trap: \"rated at least 4 stars\" as a count, with review rows found, is not_held", () => {
    const o: GoalOutcome = { kind: "count", target: "stars", count: 4, quantifier: "at least" };
    const g = gate(card([o], "Open the product and check it is rated at least 4 stars", ["at least", "4"]), { items: ["5 stars", "3 stars", "1 stars", "2 stars", "4 stars"] });
    assert.equal(g.status, "not_held");
  });
  it("a found list with enough generic items holds, measured", () => {
    const g = gate(card([{ kind: "count", target: "results", count: 2, quantifier: "at least" }], "Search and check there are at least 2 results", ["at least", "2"]), { items: ["a", "b", "c"] });
    assert.equal(g.status, "held");
  });
});
