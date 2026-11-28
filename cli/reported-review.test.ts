// Where a reported claim (packages/scanner/src/tester/reported.ts) must not take a goal's real check away: a negated
// report, words an action types, a new every/all/no claim after "and", a plural noun the items say, "for each …",
// and the other checks and scope a settled card keeps. Pure: no browser, no AI.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reportedClauses } from "../packages/scanner/src/tester/reported.ts";
import { cardFrom } from "../packages/scanner/src/tester/goalspec.ts";
import { quantClause } from "../packages/scanner/src/tester/quantify.ts";

const o = (kind: string, target: string, more: Record<string, unknown> = {}) => ({ kind, target, value: "", quantifier: "", count: 0, scope: "", place: "", ...more });
const card = (goal: string, outcomes: ReturnType<typeof o>[]) => cardFrom({ actions: [], effect: "look", outcomes }, goal, "x.test")!.outcomes;

describe("a negated report is no reported claim", () => {
  for (const goal of [
    "check the page never says that all items ship free",
    "check the page doesn't have a warning that all seats are sold out",
    "check it is not true that the page says that every item ships free",
    "check the banner no longer says that every item ships free",
  ]) {
    it(JSON.stringify(goal), () => {
      assert.deepEqual(reportedClauses(goal), []);
      assert.ok(!card(goal, [o("quantified", "ship free", { quantifier: "all" })]).some((x) => x.kind === "text"));
    });
  }
});

describe("words an action types are no reported claim", () => {
  const G = "Type a note that says that all items are packed into the box and check the list shows all items are packed";
  it("finds no claim and keeps the every-item check", () => {
    assert.deepEqual(reportedClauses(G), []);
    assert.deepEqual(card(G, [o("quantified", "packed", { quantifier: "all", scope: "list" })]), [{ kind: "quantified", target: "packed", quantifier: "all", scope: "list" }]);
    assert.ok(quantClause(G));
  });
  it("an action after the check lead cuts the claim off", () => {
    assert.deepEqual(reportedClauses("check the list and type a note that says that all items are packed"), []);
    assert.deepEqual(reportedClauses("Post a comment that says that every order arrived late, then check the comment shows"), []);
  });
});

describe("a new quantified claim after 'and' ends the reported words", () => {
  it("keeps the every-item check", () => {
    const G = "check the page says that all items ship free, and every item shows Free delivery";
    assert.deepEqual(reportedClauses(G).map((r) => r.content), ["all items ship free"]);
    const c = card(G, [o("text", "all items ship free", { quantifier: "all" }), o("quantified", "Free delivery", { quantifier: "every" })]);
    assert.ok(c.some((x) => x.kind === "quantified" && x.target === "Free delivery" && x.quantifier === "every"));
    assert.ok(quantClause(G));
  });
  it("keeps a 'no' check", () => {
    const G = "check the review says that the product was great and no item is sold out";
    assert.deepEqual(reportedClauses(G), []);
    assert.equal(quantClause(G)?.mode, "none");
  });
  it("keeps one claim that goes on with 'there can only be one'", () => {
    const G = "make sure it says that each value has an owner and there can only be one owner at a time";
    assert.deepEqual(reportedClauses(G).map((r) => r.content), ["each value has an owner and there can only be one owner at a time"]);
  });
});

describe("a plural noun the items say is no reported claim", () => {
  for (const [goal, target] of [
    ["check the order list shows the notes that all say Shipped", "Shipped"],
    ["check the checklist shows the requirements that all passed", "passed"],
    ["check the notes that all say Shipped", "Shipped"],
  ] as const) {
    it(JSON.stringify(goal), () => {
      assert.deepEqual(reportedClauses(goal), []);
      assert.ok(card(goal, [o("quantified", target, { quantifier: "all" })]).some((x) => x.kind === "quantified"));
    });
  }
  it("a plural still reports with 'saying'", () => {
    assert.deepEqual(reportedClauses("check the FAQ has the notes saying that all refunds take 5 days").map((r) => r.content), ["all refunds take 5 days"]);
  });
});

describe("'for each …' before the check is no single report", () => {
  it("For each product", () => {
    assert.deepEqual(reportedClauses("For each product, check it says that all sizes ship free"), []);
  });
});

describe("a settled card keeps the goal's other checks", () => {
  it("keeps 'every order is Paid'", () => {
    const G = "Open the orders page, check it says that every order ships free, and check every order is Paid";
    const c = card(G, [o("text", "every order ships free", { quantifier: "every" }), o("quantified", "Paid", { quantifier: "every" })]);
    assert.ok(c.some((x) => x.kind === "quantified" && x.target === "Paid"));
    assert.ok(c.some((x) => x.kind === "text" && x.target === "every order ships free"));
  });
  it("keeps 'no error is shown'", () => {
    const G = "Go to the FAQ, check it says that no card is charged twice, and check no error is shown";
    const c = card(G, [o("text", "no card is charged twice", { quantifier: "no" }), o("quantified", "error", { quantifier: "no" })]);
    assert.ok(c.some((x) => x.kind === "quantified" && x.target === "error" && x.quantifier === "no"));
  });
  it("keeps the header's text and never gives its scope to the FAQ claim", () => {
    const G = "Open the shop, check the header shows Free delivery, and check the FAQ says that all orders get free delivery";
    const c = card(G, [o("text", "Free delivery", { scope: "header" }), o("text", "all orders get free delivery", { quantifier: "all" })]);
    assert.ok(c.some((x) => x.kind === "text" && x.target === "Free delivery" && x.scope === "header"));
    const claim = c.find((x) => x.target === "all orders get free delivery");
    assert.ok(claim && !claim.scope);
  });
});

describe("the scope and place of a claim come from the goal, the same for every card", () => {
  it("the Returns section named before the verb", () => {
    const G = "Open the help page and check the Returns section says that all items can be returned within 30 days";
    const a = card(G, [o("text", "all items can be returned within 30 days", { quantifier: "all", scope: "Returns section" })]);
    const b = card(G, [o("quantified", "can be returned within 30 days", { quantifier: "all" }), o("count", "days", { count: 30 })]);
    assert.deepEqual(a, b);
    assert.equal(a[0]!.scope, "Returns section");
  });
  it("the page named as the subject", () => {
    const G = "check the Ownership page says that each value has an owner";
    const a = card(G, [o("text", "each value has an owner", { quantifier: "each", place: "Some Other Page" })]);
    const b = card(G, [o("quantified", "has an owner", { quantifier: "each" })]);
    assert.deepEqual(a, b);
    assert.equal(a[0]!.place, "Ownership");
  });
});
