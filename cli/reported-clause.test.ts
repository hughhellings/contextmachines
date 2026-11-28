// A reported claim (packages/scanner/src/tester/reported.ts): the words a goal says the page says ("check it says
// that no value has two owners", "it lists the rule that each value in Rust has an owner"). A quantifier word inside
// one is part of the words to find, never a claim about every item. Pure: no browser, no AI.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inReported, reportedClauses } from "../packages/scanner/src/tester/reported.ts";

const G = "Open the chapter Understanding Ownership, go to What Is Ownership?, and check it lists the rule that each value in Rust has an owner";

describe("reportedClauses: the reported words and their quantifier", () => {
  const found: [string, string, string][] = [
    [G, "each value in Rust has an owner", "each"],
    ["Open the page and check it says that no value has two owners", "no value has two owners", "no"],
    ["check the page states that all users must sign in.", "all users must sign in", "all"],
    ["check it mentions that every order ships free and then open the cart", "every order ships free", "every"],
    ["check the FAQ has a note saying that all refunds take 5 days", "all refunds take 5 days", "all"],
    ["make sure it says that each value has an owner and there can only be one owner at a time", "each value has an owner and there can only be one owner at a time", "each"],
    ["check it says the rule that each value has an owner", "each value has an owner", "each"],
  ];
  for (const [goal, content, quantifier] of found) {
    it(`${JSON.stringify(goal)} → ${JSON.stringify(content)}`, () => {
      const r = reportedClauses(goal);
      assert.equal(r.length, 1);
      assert.equal(r[0]!.content, content);
      assert.equal(r[0]!.quantifier, quantifier);
      assert.equal(goal.slice(r[0]!.start, r[0]!.end), content);
      assert.ok(inReported(goal, r[0]!.start));
      assert.ok(!inReported(goal, 0));
    });
  }

  const none = [
    "check every story title starts with Show HN",
    "Remove apples and check only pears left",
    "check every item in latest releases is longterm",
    "check all prices are under £20",
    "check no item says sold out",
    "check every review says that it is verified",
    "confirm that every item is in stock",
    "check the list shows that every item is in stock",
    "check it says that 2 items are left",
    "check it says every order ships free",
  ];
  for (const goal of none) {
    it(`${JSON.stringify(goal)} has none`, () => {
      assert.deepEqual(reportedClauses(goal), []);
    });
  }

  it("a quantifier word inside a quote or a name is not the clause's", () => {
    assert.deepEqual(reportedClauses(`check it says that "all sales are final"`), []);
    assert.deepEqual(reportedClauses("check it says that It's Only the Himalayas is in stock"), []);
  });
});
