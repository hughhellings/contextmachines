// Fix 5: only the goal's own doing words set its effect, its saves and its typing. Words inside a claim ("check the
// manual says it records changes", "the film marked as Best Picture", "the page shows Croatia joined") ask for
// nothing, and a second opinion's "fails" is about typed text only when the values it checks were typed.
// Each loosening keeps its guard: a goal that really saves, posts, records or marks still asks for it (the
// dropped-save rule and the write effect stand), and a claim about what the test typed stays NOT SURE on a judge's
// "fails". Pure: no browser, no AI.
//   node --test --test-concurrency=2 cli/consistency-traps-FR5.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cardByCode, cardProblem, effectFloor, goalTokens } from "../packages/scanner/src/tester/goalspec.ts";
import { goalAsks } from "../packages/scanner/src/tester/intent.ts";
import { judgedOutcome, secondOpinionChecked, secondOpinionClaim } from "../packages/scanner/src/tester/judge.ts";
import { planDropsSave } from "../packages/scanner/src/tester/run.ts";
import type { PlannedStep } from "../packages/scanner/src/tester/types.ts";

const look: PlannedStep = { title: "Read the page", intent: "Read what the page shows", check: { kind: "text_visible", text: "shows" } };
const fails = { verdict: "fails", reasoning: "the page shows something else", evidence: [] };
const OUTLINE = 'heading "Notes"\nlistitem "Buy oat milk"\ntextbox "Note" value="Buy oat milk"';

describe("FR5 traps: write goals keep their write rules", () => {
  const writes: [string, { saves?: true; changes: true }][] = [
    ["record a new expense and check it shows", { saves: true, changes: true }],
    ["Record a new expense of 12.50 and check it shows in the list", { saves: true, changes: true }],
    ["mark the task as done", { changes: true }],
    ["save a note saying it records changes", { saves: true, changes: true }],
    ["post a comment and check the page says it was published", { saves: true, changes: true }],
    ["Click the button that shows the menu, then save the form", { saves: true, changes: true }],
    ["Check it says Saved and then delete the row", { changes: true }],
    ["check it tells you to save your work, then save it", { saves: true, changes: true }],
    ["Open the reading list and add a book called Dune", { saves: true, changes: true }],
    ["Click 'Save' and check it says Saved", { saves: true, changes: true }],
    ["Edit the row marked as draft and save it", { saves: true, changes: true }],
  ];
  for (const [goal, want] of writes) {
    it(`still a write: ${goal}`, () => {
      const a = goalAsks(goal);
      assert.equal(a.changes, true, "a change");
      if (want.saves) assert.equal(a.saves, true, "a save");
      assert.equal(effectFloor(goal), "write");
    });
  }

  it("mark the email as read is still a write effect", () => {
    assert.equal(effectFloor("mark the email as read"), "write");
  });

  it("a keep said as a state stays a write: still there, still shows, after a reload", () => {
    assert.equal(effectFloor("check the note is still there"), "write");
    assert.equal(effectFloor("check the note still shows"), "write");
    assert.equal(effectFloor("check the note shows after a reload"), "write");
  });

  it("a save the goal asks for that no step makes is still sent back (planDropsSave)", () => {
    assert.equal(planDropsSave([look], "record a new expense and check it shows"), true);
    assert.equal(planDropsSave([look], "save a note saying it records changes"), true);
    assert.equal(planDropsSave([look], "post a comment and check the page says it was published"), true);
  });
});

describe("FR5 traps: claim words ask for nothing", () => {
  const looks = [
    "check the docs say it saves your settings",
    "Check the git-commit manual says it records changes to the repository, and that it can be switched to Français",
    "Click the 2015 year and check Spotlight is the film marked as Best Picture",
    "check Spotlight is the film marked as Best Picture",
    "check the page shows Croatia joined in 2013",
    "Check the EU countries list shows Croatia joined the EU in 2013",
    "check the items listed under Sale are discounted",
  ];
  for (const goal of looks) {
    it(`look only: ${goal}`, () => {
      assert.deepEqual(goalAsks(goal), { saves: false, changes: false });
      assert.equal(effectFloor(goal), "look");
      assert.equal(planDropsSave([look], goal), false);
    });
  }
});

describe("FR5 traps: a typed claim stays NOT SURE on a judge's fails", () => {
  it("check the note says <typed>: not sure, by the card's values and by the check's text", () => {
    const goal = 'Add a note "Buy oat milk" and check the note says "Buy oat milk"';
    const typed = ["Buy oat milk"];
    const claim = secondOpinionClaim(goal);
    const byCard = secondOpinionChecked(cardByCode(goal, "").outcomes, "Saved");
    assert.equal(judgedOutcome(fails, OUTLINE, false, { typed, claim, checked: byCard }).verdict, "not_sure");
    const byCheck = secondOpinionChecked([], "Buy oat milk");
    assert.equal(judgedOutcome(fails, OUTLINE, false, { typed, claim, checked: byCheck }).verdict, "not_sure");
  });

  it("a part of what was typed is typed too (the note's first words)", () => {
    assert.equal(judgedOutcome(fails, OUTLINE, false, { typed: ["Buy oat milk today"], checked: ["Buy oat milk"] }).verdict, "not_sure");
  });

  it("a claim whose checked value nobody typed is the judge's fails (the search words don't make it typed)", () => {
    const goal = "Search for the phoenix package and check its licence is Apache-2.0";
    const checked = secondOpinionChecked([{ kind: "value", target: "licence", value: "Apache-2.0" }], "Apache-2.0");
    assert.deepEqual(checked, ["Apache-2.0"]);
    assert.equal(judgedOutcome(fails, 'heading "phoenix"\ntext "License MIT"', false, { typed: ["phoenix"], claim: secondOpinionClaim(goal), checked }).verdict, "fails");
    // Without the checked values, the whole goal quoted in the claim reads as typed (the old reading, kept for other claims).
    assert.equal(judgedOutcome(fails, 'heading "phoenix"', false, { typed: ["phoenix"], claim: secondOpinionClaim(goal) }).verdict, "not_sure");
  });

  it("checked values only ever turn a fails into not sure or keep it: a holds never comes of them", () => {
    const holds = { verdict: "holds", reasoning: "it is there", evidence: ["Apache-2.0"] };
    assert.equal(judgedOutcome(holds, 'text "License MIT"', false, { typed: ["phoenix"], checked: ["Apache-2.0"] }).verdict, "not_sure", "a quote not on the page");
  });
});

describe("FR5: a hyphenated name is one token", () => {
  it("Apache-2.0 and GPL-3.0 stay whole; a range and a count stay numbers", () => {
    assert.deepEqual(goalTokens("Search for the phoenix package and check its licence is Apache-2.0"), ["Apache-2.0"]);
    assert.deepEqual(goalTokens("check the license is shown as GPL-3.0"), ["GPL-3.0"]);
    assert.deepEqual(goalTokens("check it ships in 2-3 days"), ["2", "3"]);
    assert.deepEqual(goalTokens("check the 3-day pass costs £20"), ["3", "£20"]);
  });
});

// ---- Review fixes: a doing after a reported span starts its own instruction, wherever it is worded.
describe("FR5 traps: a doing after a claim is still the goal's own", () => {
  const writes: [string, { saves?: true; changes?: true }][] = [
    ["Make sure the page says Saved when you save the note", { saves: true, changes: true }],
    ["Check the form gives an error when I submit it empty", { saves: true, changes: true }],
    ["Check the basket shows 2 items while you add the Blue kettle", { saves: true, changes: true }],
    ["Check it says Thanks if you submit the form", { saves: true, changes: true }],
    ["Check the board lists the card I move to Done", { changes: true }],
    ["Check the inbox shows the email I mark as read", { changes: true }],
    ["Check the post shows 0 likes, like it and check it shows 1", { saves: true, changes: true }],
    ["Check the cart displays £10 while you add a mug", { saves: true, changes: true }],
    ["Check the page says Draft — publish it", { saves: true, changes: true }],
    ["Check the order shows Pending, rate it 5 stars", { changes: true }],
    ["Check the board shows the card: archive it", { changes: true }],
    ["Check the basket shows 2 items, buy them", {}],
    ["Check the request shows Pending, approve it", {}],
    ["Check the inbox shows the email from Ann, reply with Thanks", {}],
    // A showing verb no check word introduces is a doing, never a claim.
    ["Share the doc giving Bob edit access", { changes: true }],
    ["Rate the film giving it 5 stars", { changes: true }],
  ];
  for (const [goal, want] of writes) {
    it(`still a write: ${goal}`, () => {
      const a = goalAsks(goal);
      if (want.changes) assert.equal(a.changes, true, "a change");
      if (want.saves) assert.equal(a.saves, true, "a save");
      assert.equal(effectFloor(goal), "write");
    });
  }

  it("a claim's own 'when' with no person or doing after it stays the page's words", () => {
    assert.equal(effectFloor("Check the page says when the shop opens"), "look");
  });
});

describe("FR5 traps: checked values are the card's and the check's together", () => {
  const typed = ["Leg day"];
  it("a text check on a typed note counts though the card's outcome is a count", () => {
    const checked = secondOpinionChecked([{ kind: "count", target: "workouts" }], ["Leg day"]);
    assert.equal(judgedOutcome(fails, 'listitem "Leg day"', false, { typed, checked }).verdict, "not_sure");
  });
  it("a check with only a name (element_visible) on typed text, and no card outcome: not sure, never fails", () => {
    const checked = secondOpinionChecked(undefined, [undefined, "Leg day"]);
    assert.deepEqual(checked, ["Leg day"]);
    assert.equal(judgedOutcome(fails, 'listitem "Leg day"', false, { typed, checked }).verdict, "not_sure");
  });
  it("nothing checked at all: the claim is read as ever", () => {
    assert.deepEqual(secondOpinionChecked(undefined, []), []);
    for (const c of ['Add a workout "Leg day" and check it is listed', "Add a workout and check the count is 3"].map(secondOpinionClaim)) {
      assert.deepEqual(judgedOutcome(fails, 'heading "Workouts"', false, { typed, claim: c, checked: [] }), judgedOutcome(fails, 'heading "Workouts"', false, { typed, claim: c }), c);
    }
  });
});

describe("FR5: a hyphenated name an AI card writes split", () => {
  const goal = "Search for the quill package and check its licence is Apache-2.0";
  const card = (outcomes: { kind: "value"; target: string; value: string }[]) => ({ version: 1 as const, goal, host: "x", actions: ["search for quill"], effect: "look" as const, outcomes, tokens: goalTokens(goal) });
  it("is covered when one outcome holds both its word and its number", () => {
    assert.equal(cardProblem(card([{ kind: "value", target: "Apache licence", value: "2.0" }])), undefined);
  });
  it("trap: its number alone, or another number, still leaves it out", () => {
    assert.match(cardProblem(card([{ kind: "value", target: "licence", value: "2.0" }])) ?? "", /Apache-2\.0/);
    assert.match(cardProblem(card([{ kind: "value", target: "licence", value: "Apache 3.0" }])) ?? "", /Apache-2\.0/);
  });
});
