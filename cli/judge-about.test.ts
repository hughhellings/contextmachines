// Unit tests for the end judge's look around the claim: the words it keeps (judgeTerms), where they show (termAt),
// a long line cut to a window (windowAround), what the cut marker says (outlineCut), and the card value read on a
// look goal (cardValueSeen). Pure, no browser.
//   node --test --test-concurrency=2 cli/judge-about.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cardValueOnPage, cardValueSeen } from "../packages/scanner/src/tester/intent.ts";
import { judgedOutcome, quotedWhole } from "../packages/scanner/src/tester/judge.ts";
import { ABOUT_LINE, compact, PLAN_SNAPSHOT_CHARS, termAt, windowAround } from "../packages/scanner/src/tester/observe.ts";
import { elementsCut, judgeTerms, outlineCut } from "../packages/scanner/src/tester/run.ts";

describe("judgeTerms", () => {
  it("a card's values come first, then its targets whole, then their telling words", () => {
    const t = judgeTerms("Check the first component in the Quick Start is a function called PebbleButton", { outcomes: [{ kind: "value", target: "first component function name", value: "PebbleButton" }] });
    assert.deepEqual(t, ["PebbleButton", "first component function name", "component", "function"]);
  });
  it("a card with nothing to read falls back to the goal's quotes, names and words", () => {
    const t = judgeTerms('Open the Lantern Lights page and check it says "open late"', { outcomes: [{ kind: "download", target: "file" }] });
    assert.equal(t[0], "open late");
    assert.ok(t.includes("Lantern Lights"), t.join("|"));
  });
  it("is the same every time, and bounded", () => {
    const goal = "Check the alpha beta gamma delta epsilon zeta eta theta iota kappa lambda omicron sigma list shows 12";
    assert.deepEqual(judgeTerms(goal, undefined), judgeTerms(goal, undefined));
    assert.ok(judgeTerms(goal, undefined).length <= 12);
  });
  it("drops what the test typed, whole or word by word", () => {
    assert.deepEqual(judgeTerms("x", { outcomes: [{ kind: "value", target: "Greeting", value: "Hello Mira" }] }, ["hello mira"]), ["Greeting"]);
  });
});

describe("termAt and windowAround", () => {
  it("whole words only", () => {
    assert.equal(termAt("EU", "Europe"), -1);
    assert.ok(termAt("EU", "the EU countries") > 0);
    assert.ok(termAt("2.7", "Python 2.7 is old") > 0);
    assert.equal(termAt("", "anything"), -1);
  });
  it("a long line is cut around the term at word edges, with its indent", () => {
    const line = `    ${"alpha ".repeat(100)}Total 296 ${"omega ".repeat(100)}`;
    const w = windowAround(line, line.indexOf("Total"), 9);
    assert.ok(w.startsWith("    …"));
    assert.ok(w.endsWith("…"));
    assert.ok(w.includes("Total 296"));
    assert.ok(w.length <= ABOUT_LINE + 8);
    assert.ok(!/\balph\b|\bomeg\b/.test(w.replace(/…/g, " ")), "no half word");
    assert.equal(windowAround("short line", 0, 5), "short line");
  });
});

describe("the cut marker for a judge's look", () => {
  const filler = (n: number) => Array.from({ length: n }, (_, i) => `- paragraph [ref=e${i}]: Filler line ${i} about the hall and its chores`).join("\n");
  it("only words cut: said, and outlineCut sees it", () => {
    const c = compact(filler(400), (s) => s, PLAN_SNAPSHOT_CHARS, [], { about: [] });
    assert.equal(c.hidden, 0);
    assert.match(c.text, /\(\d+ more lines of this page's words are not shown\)$/);
    assert.ok(outlineCut(c.text, c.hidden));
  });
  it("nothing cut: no marker", () => {
    const c = compact(filler(5), (s) => s, PLAN_SNAPSHOT_CHARS, [], { about: ["Filler"] });
    assert.equal(c.cutWords, undefined);
    assert.ok(!outlineCut(c.text, c.hidden));
  });
  it("the room for terms is bounded: the rest of the page still gets its share", () => {
    const yaml = Array.from({ length: 600 }, (_, i) => `- paragraph [ref=e${i}]: Row ${i} total 296 for the fund`).join("\n");
    const c = compact(yaml, (s) => s, PLAN_SNAPSHOT_CHARS, [], { about: ["296"] });
    assert.ok(c.text.length <= PLAN_SNAPSHOT_CHARS + 200, String(c.text.length));
    assert.match(c.text, /Row 599 /, "the page's end is still read");
  });
});

describe("cardValueSeen", () => {
  it("label words and the value, whole, in a short text", () => {
    assert.equal(cardValueSeen({ kind: "value", target: "the licence", value: "MIT" }, "Licence: MIT"), true);
    assert.equal(cardValueSeen({ kind: "value", target: "the licence", value: "MIT" }, "Licence: Submit"), false);
    assert.equal(cardValueSeen({ kind: "text", target: "Licence", value: "MIT" }, "Licence: MIT"), false);
    assert.equal(cardValueSeen({ kind: "value", target: "Year 2013", value: "2013" }, "Year 2013"), false, "a value inside its own label proves nothing");
  });
});

describe("a long line on a page that fits whole", () => {
  const long = `Every plan at the Ferncliff baths includes free towels, ${"a locker, a robe and a cup of tea, ".repeat(12)}The one exception is the Dawn plan, which has no towels.`;
  const yaml = ["- heading \"Plans\" [level=1] [ref=e1]", `- paragraph [ref=e2]: ${long}`, "- paragraph [ref=e3]: Ask at the desk"].join("\n");
  it("is shown whole, never cut to a window, and the outline isn't marked cut", () => {
    assert.ok(long.length > ABOUT_LINE);
    const c = compact(yaml, (s) => s, PLAN_SNAPSHOT_CHARS, [], { about: ["plan", "free", "towels"] });
    assert.match(c.text, /Dawn plan, which has no towels/);
    assert.equal(c.partLines, undefined);
    assert.ok(!outlineCut(c.text, c.hidden));
  });
  it("on a page too long to show whole, a line cut to a window is said (shown only in part) and the outline is cut", () => {
    const filler = Array.from({ length: 400 }, (_, i) => `- paragraph [ref=f${i}]: Filler line ${i} about the hall and its chores`).join("\n");
    const c = compact(`${yaml}\n${filler}`, (s) => s, PLAN_SNAPSHOT_CHARS, [], { about: ["Ferncliff"] });
    assert.ok((c.partLines ?? 0) >= 1, c.text.slice(-300));
    assert.match(c.text, /shown only in part\)$/);
    assert.ok(outlineCut(c.text, c.hidden));
    assert.ok(!elementsCut(c.text, c.hidden), "words only: no elements left out");
  });
});

describe("lines are ranked by how many of the claim's words they name", () => {
  it("a short, common value never crowds out the line with its label", () => {
    const reviews = (from: number) => Array.from({ length: 800 }, (_, i) => `- paragraph [ref=r${from + i}]: Review ${from + i}: 1 star from a shopper`).join("\n");
    const yaml = [reviews(0), "- paragraph [ref=s1]: Copies in stock at the Larkspur shop: 1 left", reviews(1000)].join("\n");
    const c = compact(yaml, (s) => s, PLAN_SNAPSHOT_CHARS, [], { about: ["1", "copies in stock", "copies", "stock"] });
    assert.match(c.text, /Copies in stock at the Larkspur shop: 1 left/);
    assert.deepEqual(compact(yaml, (s) => s, PLAN_SNAPSHOT_CHARS, [], { about: ["1", "copies in stock", "copies", "stock"] }).text, c.text, "the same every time");
  });
});

describe("elementsCut and outlineCut", () => {
  it("a words-only marker cuts for a holds, never for a fails", () => {
    assert.ok(outlineCut("x\n(12 more lines of this page's words are not shown)"));
    assert.ok(!elementsCut("x\n(12 more lines of this page's words are not shown)"));
    assert.ok(outlineCut("x\n(1 line of this page's words is shown only in part)"));
    assert.ok(elementsCut("x\n(3 more elements on this page are not shown, nor 4 lines of its words)"));
    assert.ok(elementsCut("x", 2));
  });
});

describe("a judge's quote is held to the page at word edges", () => {
  it("never the start or end of a longer number or word", () => {
    for (const page of ["Sum raised: 2960", "Sum raised: 296.75", "Sum raised: 1,296", "Sum raised: 296a"]) assert.equal(quotedWhole(page, "Sum raised: 296"), false, page);
    assert.equal(quotedWhole("Sum raised: 296.", "Sum raised: 296"), true);
    assert.equal(quotedWhole("Sum raised: 296, thanks", "Sum raised: 296"), true);
    assert.equal(quotedWhole("Was 2960; now Sum raised: 296", "Sum raised: 296"), true, "any occurrence at word edges");
    assert.equal(quotedWhole("ubmit", "Submit"), false);
    assert.equal(quotedWhole('button "Delete"', '"Delete"'), true);
  });
  it("judgedOutcome: a holds quoting part of a longer number is not sure (a trap)", () => {
    for (const total of ["2960", "296.75", "1,296"]) {
      const out = judgedOutcome({ reasoning: "It reads 296.", evidence: ["Sum Raised To Date: 296"], verdict: "holds" }, `- paragraph: Sum Raised To Date: ${total}`, false, { typed: [], claim: "the sum raised to date is 296" });
      assert.equal(out.verdict, "not_sure", total);
    }
    assert.equal(judgedOutcome({ reasoning: "It reads 296.", evidence: ["Sum Raised To Date: 296"], verdict: "holds" }, "- paragraph: Sum Raised To Date: 296", false, { typed: [], claim: "the sum raised to date is 296" }).verdict, "holds");
  });
});

describe("cardValueOnPage", () => {
  const o = { kind: "value" as const, target: "Sum Raised To Date", value: "296" };
  it("the value with its label on a line, or the label then the value on the next", () => {
    assert.equal(cardValueOnPage(o, "Fund\nSum Raised To Date: 296\nThanks"), true);
    assert.equal(cardValueOnPage(o, "Sum Raised To Date\n296"), true);
  });
  it("never a longer number, a near one, or the value away from its label (a trap)", () => {
    for (const t of ["Sum Raised To Date: 2960", "Sum Raised To Date: 296.75", "Sum Raised To Date: 1,296", "Sum Raised To Date: 269", "Sum Raised To Date: 40\nMembers\nRooms\n296 chairs"]) assert.equal(cardValueOnPage(o, t), false, t);
  });
});
