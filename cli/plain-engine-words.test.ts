// The engine's words as the site owner reads them: the AI's own words without element numbers or outline
// marks, a correct FAIL said as what the tester saw (never "stuck"), a fixed reason when the AI's answers
// couldn't be used, the judge's reason kept to a sentence's end, and a FAIL's "found" near the words wanted.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cutAtSentence, plainAiWords } from "../packages/scanner/src/tester/plainwords.ts";
import { closestNames, cutAtWord, nearestText } from "../packages/scanner/src/tester/check.ts";
import { judgedOutcome, REASON_CHARS } from "../packages/scanner/src/tester/judge.ts";
import { draftProvesNothing, SAW_SAID, sawWhy, STUCK_SAID, stuckWhy, unsureLookOnClaim, unusableAnswers } from "../packages/scanner/src/tester/run.ts";
import type { StepResult } from "../packages/scanner/src/tester/types.ts";

describe("the AI's own words, plain", () => {
  it("drops element numbers and outline marks", () => {
    assert.equal(plainAiWords('The open menu has two items: "Disabled" (e15, marked [disabled]) and "Enabled" (e18).'), 'The open menu has two items: "Disabled" (disabled) and "Enabled".');
    assert.equal(plainAiWords('The page outline lists exactly three buttons named "Delete" (e18, e19, e20)'), 'The page lists exactly three buttons named "Delete"');
    assert.equal(plainAiWords('Search button (e20) was pressed; [e12] link "Home"'), 'Search button was pressed; link "Home"');
  });
  it("calls the AI's inputs what they are", () => {
    assert.equal(plainAiWords("In the final outline, B now comes before A. The test record shows a click."), "In the final page, B now comes before A. The test shows a click.");
  });
  it("TRAP a site's own words stay: 'Course outline', 'e2e', a record the site keeps", () => {
    assert.equal(plainAiWords("Course outline shows e2e tests; Record added"), "Course outline shows e2e tests; Record added");
  });
  it("a long reason is cut at a sentence's end, else a word's", () => {
    assert.equal(cutAtSentence("One two three. Four five six seven eight nine ten eleven", 24), "One two three.");
    assert.equal(cutAtSentence("Onetwo three four five six seven eight nine ten eleven", 30), "Onetwo three four five six…");
    assert.equal(cutAtSentence("Short.", 30), "Short.");
  });
});

describe("stuck, or what the tester saw", () => {
  it("a stuck why is plain, with no closing stop; on a FAIL it is what the tester saw", () => {
    const why = stuckWhy("The infobox (e15) names Guido van Rossum, not James Gosling.");
    assert.equal(why, `${STUCK_SAID}The infobox names Guido van Rossum, not James Gosling`);
    assert.equal(sawWhy(why), `${SAW_SAID}The infobox names Guido van Rossum, not James Gosling`);
    assert.equal(sawWhy("the AI was stuck: an older saved reason"), `${SAW_SAID}an older saved reason`);
    assert.equal(sawWhy("8 actions weren't enough to finish this step"), "8 actions weren't enough to finish this step", "other reasons are left as they are");
  });
  it("a look step's claim is still found from the new wording", () => {
    const GOAL = "Open the Downloads page and check it says the latest release is Python 2.7";
    type S = Pick<StepResult, "verdict" | "title" | "intent" | "actions" | "reason">;
    const open: S = { actions: [], intent: "", verdict: "passed", title: "Open the Downloads page" };
    const look: S = { actions: [], intent: "", verdict: "not_sure", title: "Check the latest release", reason: `${STUCK_SAID}no "Python 2.7" appears; the step wasn't finished, and its own check (the page shows "Download") passing alone proves nothing` };
    assert.deepEqual(unsureLookOnClaim(GOAL, [open, look]), { k: 1, claim: "check it says the latest release is Python 2.7" });
    assert.equal(unsureLookOnClaim(GOAL, [open, { ...look, reason: `${STUCK_SAID}I can't find the release list` }]), undefined);
  });
});

describe("fixed reasons", () => {
  it("the AI's correction never reaches the user", () => {
    const r = unusableAnswers(`"" isn't an element on the page now: use a number from the latest snapshot, like e12`);
    assert.match(r, /^the AI's answers couldn't be used: it kept pointing at controls that weren't on the page/);
    assert.doesNotMatch(r, /snapshot|e12/);
    assert.doesNotMatch(unusableAnswers("press needs a key"), /needs a key/);
  });
  it("a draft's step that proves nothing says what to change", () => {
    assert.match(draftProvesNothing(true, "its check already held before the step, so it proves little", "x"), /^this step ran, but its check \(x\) proves nothing: it already held before the step; the draft is kept: change this step's check/);
  });
});

describe("the judge's reason", () => {
  it("is kept whole up to a sentence's end, without element numbers", () => {
    const long = `${"The page lists the tags football, love and life. ".repeat(8)}So the claim fails.`;
    const r = judgedOutcome({ reasoning: `The outline shows (e18) no tag. ${long}`, evidence: [], verdict: "fails" }, "- [e1] heading \"Tags\"", false);
    assert.equal(r.verdict, "fails");
    assert.ok(r.reason.length <= REASON_CHARS && r.reason.length > 200, r.reason);
    assert.match(r.reason, /^The page shows no tag\./);
    assert.match(r.reason, /\.$/, "ends at a sentence's end");
  });
});

describe("a FAIL's found, near the words wanted", () => {
  it("shows the line sharing most words, not the page's menus", () => {
    const page = ["Jump to content", "Main menu", "Search", "Donate", "Paradigm multi-paradigm", "Designed by Guido van Rossum", "Developer Python Software Foundation", "First appeared 1991"].join("\n");
    const found = nearestText(page, "Designed by James Gosling", 80);
    assert.match(found, /Designed by Guido van Rossum/);
    assert.doesNotMatch(found, /Jump to content/);
    assert.ok(found.length <= 82, found);
  });
  it("the page's start when nothing is shared; nothing for no text", () => {
    assert.equal(nearestText("Hello world\nMore", "zzz qqq", 160), "Hello world More");
    assert.equal(nearestText("", "x"), "");
  });
  it("names closest to the one wanted, cut at a word", () => {
    assert.deepEqual(closestNames(["Quotes to Scrape", "Login", "love", "football", "life"], "football", 3), ["football", "Quotes to Scrape", "Login"]);
    assert.equal(cutAtWord("an extremely long tag name that goes on and on", 20), "an extremely long…");
  });
});
