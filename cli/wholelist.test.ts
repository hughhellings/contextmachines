// Whole-list claims (wholelist.ts and its use in run.ts / judge.ts): comparisons and superlatives are read with the
// quantified claims. Pure, no browser. node --test cli/wholelist.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { judgedPlanProblem } from "../packages/scanner/src/tester/judge.ts";
import { aboutWholeList, judgedCovers, judgedWholeList, needsWholePage, planProblem, repairPlan, saysClause, unmeasuredClause, wholeListGoal, wholeListUnjudged } from "../packages/scanner/src/tester/run.ts";
import type { PlannedStep } from "../packages/scanner/src/tester/types.ts";
import { rankingWords, wholeListClaim } from "../packages/scanner/src/tester/wholelist.ts";

describe("wholeListClaim: comparisons and superlatives", () => {
  for (const c of [
    "The King's Speech won more awards than any other film that year",
    "Ada got fewer votes than all the others",
    "the blue plan costs less than the rest",
    "it sold more than anyone else",
    "the cheapest tablet is the Lenovo IdeaTab",
    "the latest release is 3.2",
    "its newest version is listed",
    "Ada has the most votes",
    "the Pebble Tab has the least storage",
    "this hotel is cheapest of the three",
    "the Orbit is lowest among them",
    "the tram is fastest",
    "Pro is the highest-rated plan",
    "the heaviest parcel is box 4",
    "Milo is top by sales",
    "Rome is ranked first",
  ])
    it(`whole list: "${c}"`, () => assert.equal(wholeListClaim(c), true));
  for (const c of [
    "check it says 'our highest-rated plan'",
    `check it says "the latest release"`,
    "check it says “the cheapest in town”",
    "check the page says that it is the fastest client",
    "check the shop describes itself as the cheapest in town",
    "check Spotlight is the film marked as Best Picture",
    "check the film that won the Best Picture award",
    "check the Latest News tab lists three stories",
    "check at least 3 results show",
    "check at most 5 items are listed",
    "check the first component is Button",
    "check the forest trail page loads",
    "check the price is more than £5",
    "check it costs less than 20",
    "check the request is listed",
  ])
    it(`not whole list: "${c}"`, () => assert.equal(wholeListClaim(c, c), false));
});

const KING = "Click the 2010 year and check The King's Speech won more awards than any other film that year";
const nameStep = (text: string) => ({ verdict: "passed", check: { kind: "text_visible" as const, text } });
describe("unmeasuredClause and saysClause: a name found never measures a comparison", () => {
  it("the case-5 shape: a name check passed, no judged check: the clause is unmeasured (the end judge decides)", () => {
    assert.match(unmeasuredClause(KING, [nameStep("The King's Speech")]) ?? "", /more awards than any other film/);
  });
  it("four words of the clause in a name are no measure of how it ranks", () => {
    assert.equal(saysClause("check The King's Speech won more awards than any other film that year", { kind: "text_visible", text: "The King's Speech" }, KING), false);
  });
  it("a judged check that compares too measures it; one about something else doesn't", () => {
    const judged = (claim: string) => ({ verdict: "passed", check: { kind: "judged" as const, claim } });
    assert.equal(unmeasuredClause(KING, [nameStep("The King's Speech"), judged("The King's Speech won more awards than any other film that year")]), undefined);
    assert.ok(unmeasuredClause(KING, [nameStep("The King's Speech"), judged("The 2010 films are listed")]));
  });
  it("a quoted superlative is a text to find, measured by the text check", () => {
    const g = `Check the plans page says "our highest-rated plan"`;
    assert.equal(wholeListGoal(g), false);
    assert.equal(unmeasuredClause(g, [nameStep("our highest-rated plan")]), undefined);
  });
  it("superlative clauses read by claimOf (with a predicate word) are whole-list too", () => {
    assert.ok(unmeasuredClause("Check the cheapest tablet is the Orbit Slate", [nameStep("Orbit Slate")]));
    assert.equal(aboutWholeList("the cheapest tablet is the Orbit Slate"), true);
    assert.equal(aboutWholeList("every book costs under £20"), true);
    assert.equal(aboutWholeList("the Orbit Slate costs £89"), false);
  });
  it("a reach-only goal whose place says 'latest' claims nothing about a list (no judged look is asked for)", () => {
    const g = "Make sure a visitor can get to the place where you download the latest Snake";
    assert.equal(wholeListGoal(g), false);
    assert.equal(wholeListUnjudged([{ title: "Open the Downloads page", intent: "Click Downloads.", check: { kind: "url_contains", text: "/downloads/" } }], g), undefined);
  });
  it("needsWholePage: a comparing claim never gets a look at only part of a page", () => {
    assert.equal(needsWholePage("Northbound won more awards than any other film"), true);
    assert.equal(needsWholePage("the cheapest tablet is the Orbit Slate"), true);
    assert.equal(needsWholePage("the Orbit Slate costs £89"), false);
  });
});

const OPEN: PlannedStep = { title: "Open the 2010 films", intent: "Click the 2010 year link and read the table.", check: { kind: "text_visible", text: "The King's Speech" } };
describe("planProblem: a comparing claim needs a judged check that compares", () => {
  it("a plan with only a name check is sent back, saying why", () => {
    assert.match(planProblem([OPEN], KING) ?? "", /compares an item with the rest of the list or ranks it/);
  });
  it("a plan with a judged check of the comparison is fine, and the judged check isn't refused as measurable", () => {
    const plan = [OPEN, { title: "Look at the result", intent: "Only look.", check: { kind: "judged" as const, claim: "The King's Speech won more awards than any other film that year" } }];
    assert.equal(planProblem(plan, KING), undefined);
    assert.equal(judgedPlanProblem(plan, { goal: KING, ranks: true }), undefined);
  });
  it("a judged check of something else still leaves the comparison unjudged", () => {
    const plan = [OPEN, { title: "Look", intent: "Only look.", check: { kind: "judged" as const, claim: "the 2010 films are listed" } }];
    assert.match(wholeListUnjudged(plan, KING) ?? "", /compares/);
  });
  it("never with --measured-only, nor on a goal that doesn't compare", () => {
    assert.equal(wholeListUnjudged([OPEN], KING, { measuredOnly: true }), undefined);
    assert.equal(wholeListUnjudged([OPEN], "Click the 2010 year and check The King's Speech is listed"), undefined);
  });
  it("never refuses a plan at its step limit (no room for the look): the end gate decides instead", () => {
    const full = Array.from({ length: 8 }, (_, k) => ({ ...OPEN, title: `Step ${k + 1}` }));
    assert.equal(judgedWholeList(full, KING), undefined);
    assert.equal(wholeListUnjudged(full, KING), undefined);
  });
  it("repairPlan adds the goal's own claim, judged on a look step, every planned check kept", () => {
    const fixed = repairPlan([OPEN], KING);
    assert.ok(fixed, "mended");
    assert.equal(fixed.steps.length, 2);
    assert.deepEqual(fixed.steps[0]!.check, OPEN.check);
    assert.deepEqual(fixed.steps[1]!.check, { kind: "judged", claim: "The King's Speech won more awards than any other film that year" });
    assert.match(fixed.mended.join(" "), /compares or ranks/);
    assert.equal(planProblem(fixed.steps, KING), undefined);
  });
});

describe("review follow-ups: what can't stand in for a comparing or ranking claim", () => {
  const judged = (claim: string) => ({ verdict: "passed", check: { kind: "judged" as const, claim } });
  it("a reporting phrase ends at a new check: the second check's ranking is the goal's claim", () => {
    for (const g of [
      "check the banner says that sales are open and check the Lenovo is the cheapest tablet",
      "check the banner says that sales are open, then check the Lenovo is the cheapest tablet",
    ]) {
      assert.equal(wholeListGoal(g), true, g);
      assert.match(unmeasuredClause(g, [nameStep("sales are open"), nameStep("Lenovo")]) ?? "", /cheapest tablet/, g);
    }
    // In the same clause, after the phrase, it is still the page's words.
    assert.equal(wholeListClaim("check the page says that it is the fastest client", "check the page says that it is the fastest client"), false);
  });
  it("each ranking clause needs its own judged check: one about the cheapest never covers the newest", () => {
    const g = "check the Lenovo is the cheapest tablet and check the Samsung is the newest tablet";
    const plan: PlannedStep[] = [
      { title: "Find the Samsung", intent: "Look at the tablets.", check: { kind: "text_visible", text: "Samsung" } },
      { title: "Look at the result", intent: "Only look.", check: { kind: "judged", claim: "the Lenovo is the cheapest tablet" } },
    ];
    assert.match(unmeasuredClause(g, [nameStep("Samsung"), judged("the Lenovo is the cheapest tablet")]) ?? "", /newest/);
    assert.match(wholeListUnjudged(plan, g) ?? "", /newest/);
    const fixed = judgedWholeList(plan, g);
    assert.ok(fixed);
    assert.equal(fixed.length, 3);
    assert.deepEqual(fixed[2]!.check, { kind: "judged", claim: "the Samsung is the newest tablet" });
    assert.equal(wholeListUnjudged(fixed, g), undefined);
    assert.equal(unmeasuredClause(g, [nameStep("Samsung"), judged("the Lenovo is the cheapest tablet"), judged("the Samsung is the newest tablet")]), undefined);
  });
  it("a judged ranking by another measure, or of another item, never covers the clause", () => {
    assert.ok(unmeasuredClause(KING, [nameStep("The King's Speech"), judged("the 2010 film with the most nominations is listed")]));
    assert.ok(unmeasuredClause("check the Lenovo is the cheapest tablet", [nameStep("Lenovo"), judged("the Lenovo is the newest tablet")]));
    // The same claim in other words, by the same measure, does.
    assert.equal(unmeasuredClause(KING, [nameStep("The King's Speech"), judged("The King's Speech won the most awards of the 2010 films")]), undefined);
  });
  it("a judged ranking of another named item, of no named item, or negated never covers the clause", () => {
    const covers = judgedCovers("check the Lenovo is the cheapest tablet");
    assert.equal(covers("the Samsung is the cheapest tablet"), false);
    assert.equal(covers("the cheapest tablet is listed"), false);
    assert.equal(covers("the Lenovo is not the cheapest tablet"), false);
    assert.equal(covers("the Lenovo isn't the cheapest tablet"), false);
    assert.equal(covers("the Lenovo is the cheapest tablet shown"), true);
    const king = "check The King's Speech won more awards than any other film that year";
    assert.equal(judgedCovers(king)("Inception won more awards than any other film that year"), false);
    assert.equal(judgedCovers(king)("the film with the most awards that year is listed"), false);
    assert.equal(judgedCovers(king)("The King's Speech won the most awards of any film that year"), true);
    // A clause that names nothing ("it") still needs half its words, its measure and the same sense.
    assert.equal(judgedCovers("check it is the cheapest tablet")("the Lenovo is the cheapest tablet"), true);
    assert.equal(judgedCovers("check it is not the cheapest tablet")("the Lenovo is not the cheapest tablet"), true);
    assert.ok(unmeasuredClause("check the Lenovo is the cheapest tablet", [nameStep("Lenovo"), judged("the Samsung is the cheapest tablet")]));
  });
  it("a reported ranking is never said by a name, only by a text that compares too", () => {
    const g = "Click the 2010 year and check the page says that The King's Speech won more awards than any other film that year";
    assert.equal(saysClause("check the page says that The King's Speech won more awards than any other film that year", { kind: "text_visible", text: "The King's Speech" }, g), false);
    assert.match(unmeasuredClause(g, [nameStep("The King's Speech")]) ?? "", /more awards than any other/);
    assert.ok(unmeasuredClause("Click the 2010 year and check it says that The King's Speech won the most awards", [nameStep("The King's Speech")]));
    // The page's own sentence, found word for word, says it; and no judged look is asked of the planner for it.
    assert.equal(unmeasuredClause(g, [nameStep("The King's Speech won more awards than any other film")]), undefined);
    assert.equal(wholeListUnjudged([OPEN], g), undefined);
  });
  it("the measurable-judged rule still holds for a goal whose navigation says 'latest' (only a judged ranking step is let through)", () => {
    const look = (claim: string): PlannedStep => ({ title: "Look", intent: "Only look.", check: { kind: "judged", claim } });
    for (const g of [
      "open the latest release notes and check the Download button is shown",
      "Look at the latest releases table and check it lists a longterm release from the 6.12 series",
    ]) {
      assert.equal(wholeListGoal(g), false, g);
      assert.match(planProblem([look("the Download button is shown")], g) ?? "", /judged check, but the goal names what to measure/, g);
    }
    // In a ranking goal, a judged step of something else measurable is still refused; the ranking one isn't.
    assert.match(judgedPlanProblem([look("the Download button is shown")], { goal: KING, ranks: true }) ?? "", /goal names what to measure/);
    assert.match(judgedPlanProblem([look("The King's Speech won more awards than any other film that year")], { goal: KING, ranks: false }) ?? "", /goal names what to measure/);
  });
  for (const c of [
    "The King's Speech won more awards than the other films that year",
    "it won more awards than other films",
    "it sold more than its rivals",
    "Northbound outsold every other film",
    "Ada beat all the other nominees",
    "no other film won more awards than Northbound",
    "Rome is ranked 1st",
    "Rome is ranked #2",
    "the Orbit is number one",
    "Milo tops the list",
    "the Lenovo is the Cheapest tablet",
    "check the Cheapest plan is Basic",
    "the Orbit is the cheaper of the two",
    "Milo came top",
    "Milo is the top seller",
    "Milo is top of the list",
    "the Orbit is second to none",
    "the Orbit is unbeaten on price",
    "the Orbit is priced lowest",
    "it sells best",
    "no tablet is cheaper than the Lenovo",
    "nothing beats the Lenovo",
    "check no button is wider than the Save button",
  ])
    it(`whole list now: "${c}"`, () => assert.equal(wholeListClaim(c), true));
  for (const c of [
    "check it opens a dialog rather than any new page",
    "check any value other than all zeros is refused",
    "check the film that won the Best Picture award",
    "check the menu has an item named Latest",
    "check the outline lists all the steps",
    "check the logo is at the top of the page",
    "check the menu is top-left",
    "check the banner is top of the page",
    "check the top result is Dune",
    "check the top bar shows Login",
    "check the other of the two buttons is disabled",
    "check no item costs more than £20",
    "check no item costs more than 20",
    "check no row is longer than 80 characters",
    "check no line has more than 3 items",
  ])
    it(`still not whole list: "${c}"`, () => assert.equal(wholeListClaim(c, c), false));
});

describe("review traps, round 2: names the clause gives, and what reads as a ranking", () => {
  it("judgedCovers: the name may be the first word, start lowercase or have a capital inside; another item's ranking never covers", () => {
    const lead = judgedCovers("Lenovo is the cheapest tablet, check it");
    assert.equal(lead("the Samsung is the cheapest tablet"), false);
    assert.equal(lead("the cheapest tablet is listed"), false);
    assert.equal(lead("the Lenovo is the cheapest tablet"), true);
    const ipad = judgedCovers("Check the iPad is the cheapest tablet");
    assert.equal(ipad("the Samsung is the cheapest tablet"), false);
    assert.equal(ipad("the cheapest tablet is listed"), false);
    assert.equal(ipad("the iPad is the cheapest tablet"), true);
    const lower = judgedCovers("check the lenovo is the cheapest tablet");
    assert.equal(lower("the Samsung is the cheapest tablet"), false);
    assert.equal(lower("the cheapest tablet is listed"), false);
    assert.equal(lower("the lenovo is the cheapest tablet"), true);
  });
  it("rankingWords: no rival, in any case, after a capital or a lowercase name; never a bound", () => {
    for (const c of ["Nothing beats the Lenovo", "No tablet is cheaper than the Lenovo", "Check no tablet is cheaper than the iPad", "Check no tablet is cheaper than the lenovo"]) assert.equal(rankingWords(c), true, c);
    for (const c of ["Check no tablet is cheaper than the iPad", "Check no tablet is cheaper than the lenovo"]) assert.equal(wholeListGoal(c), true, c);
    for (const c of ["Check no item costs more than 20", "Check no item costs more than £20", "Check no item costs more than the 20 limit", "Check no item costs more than about 20"]) assert.equal(rankingWords(c), false, c);
  });
  it("rankingWords: a noun ending '-er' or a place on the page is no ranking", () => {
    for (const c of ["Check the user of them is shown", "Check the cover of both books is blue", "Check the badge is top aligned", "Check the logo is top centre", "Check the price is the top line"]) assert.equal(rankingWords(c), false, c);
    // Twins: real comparisons and top places still rank.
    for (const c of ["Check the cheaper of the two is the Lenovo", "Check the busier of both shops is Elm Street", "Check the more expensive of the two is red", "Check the Lenovo is top of the list", "Check the Lenovo is the top seller"]) assert.equal(rankingWords(c), true, c);
  });
});
