// The terminal's own words: a step the run sends again is one "changed" line, never printed twice; the
// AI's note after a FAIL is cut at its own bracket and said plainly; the 404 start page, a site that
// didn't answer, the planner's back-and-forth; long goals never share a saved test's file.
//   node --test cli/terminal-words.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, it } from "node:test";
import { labelOf } from "../packages/scanner/src/tester/act.ts";
import { savedPathFor, slugOf } from "../packages/scanner/src/tester/cache.ts";
import type { StepResult } from "../packages/scanner/src/tester/types.ts";
import { colors } from "./term.ts";
import { couldNotHint, phaseWords, startWarningWords, StepEnds, stepNotes, trailingNote, plainNote } from "./test-command.ts";

const c = colors(false);
const step = (s: Partial<StepResult>): StepResult => ({ n: 3, title: "Check items left count", intent: "i", check: { kind: "text_visible", text: "x" }, verdict: "passed", actions: [], ms: 2000, at: 0, ...s }) as StepResult;

describe("a step's end sent again", () => {
  it("is printed whole once; the same again says nothing; a new verdict is one changed line", () => {
    const ends = new StepEnds();
    assert.equal(ends.again(step({}), c), undefined);
    assert.deepEqual(ends.again(step({}), c), []);
    const changed = ends.again(step({ verdict: "failed", reason: "the list says 2 items left" }), c)!;
    assert.equal(changed.length, 1, "a relabel is one line: its reason is said once, in the box");
    assert.match(changed[0]!, /↳ step 3 changed to FAIL/);
    assert.ok(!changed.some((l) => /Check items left count/.test(l)), "the step's row isn't printed again");
  });

  it("a judged pass relabelled NOT SURE at the end prints only the changed line: no reason, evidence, weak note or fill", () => {
    const ends = new StepEnds();
    assert.equal(ends.again(step({ judged: { by: "check", reason: "the total looks right", image: false } }), c), undefined);
    const relabel = ends.again(step({ verdict: "not_sure", reason: "the goal judge wasn't sure the total was saved", weak: "it held before", fill: { shown: 9, filled: 9, empty: [] }, evidence: { expected: "the page shows 12", found: "11" } }), c)!;
    assert.deepEqual(relabel.map((l) => l.trim()), ["↳ step 3 changed to NOT SURE"]);
    // Sent again unchanged: nothing.
    assert.deepEqual(ends.again(step({ verdict: "not_sure", reason: "another reason", evidence: { expected: "x", found: "y" } }), c), []);
  });

  it("a step that runs again (a new start) is printed whole again", () => {
    const ends = new StepEnds();
    ends.again(step({}), c);
    ends.began(3);
    assert.equal(ends.again(step({}), c), undefined);
  });
});

describe("the note under a FAIL", () => {
  const reason = 'found 1 of the 2 menuitems showing aren\'t enabled (usable) (the AI was stuck: The open menu has two top-level items: "Disabled" (e15, marked [disabled]) and "Enabled" (e18).)';
  it("is cut at the AI's own note, never at the first bracket", () => {
    assert.match(trailingNote(reason)!, /^\(the AI was stuck: The open menu/);
    assert.equal(trailingNote("all good"), undefined);
    assert.equal(trailingNote("it says 3 (not 4)"), "(not 4)");
  });

  it("has no element numbers or page markup, and a FAIL's note says what the tester saw", () => {
    const lines = stepNotes(step({ verdict: "failed", reason, evidence: { expected: "2 enabled", found: "1" } }), c).join("\n");
    assert.doesNotMatch(lines, /\(usable\) \(the AI/);
    assert.doesNotMatch(lines, /\be1[58]\b|\[disabled\]/);
    assert.match(lines, /\(what the tester saw: The open menu has two top-level items: "Disabled" \(marked disabled\) and "Enabled"\.\)/);
    assert.equal(plainNote("the step's pass condition is not met"), "the step's check is not met");
  });
});

describe("plain words", () => {
  it("a start page with no title is said as its status, not as quoted page text", () => {
    assert.equal(startWarningWords('localhost:8766/missing shows "it answered 404" when it opens'), "localhost:8766/missing answered 404 (page not found) when it opens");
    assert.equal(startWarningWords('a/b shows "Board Not Found" when it opens'), 'a/b shows "Board Not Found" when it opens');
  });

  it("a test that couldn't run says what to do, and that it isn't a FAIL", () => {
    assert.match(couldNotHint("www.gnu.org didn't answer in time"), /try again.*isn't a FAIL/);
    assert.match(couldNotHint("nothing is answering at localhost:3000: is the app running?"), /^Nothing was tested, so this isn't a FAIL\.$/);
  });

  it("the planner's back-and-forth is one plain line; the details only when debugging", () => {
    assert.equal(phaseWords("Planning again: the plan broke a rule", false), "Planning again (the first plan didn't fit the goal)");
    assert.equal(phaseWords("Planning again: your notes about this site changed since this test was saved", false), "Planning again: your notes about this site changed since this test was saved");
    assert.equal(phaseWords("Kept the plan, mended: the goal's claim is judged by AI on the page instead; a check the goal could measure is judged by AI instead", false), "Kept the plan: a check that could be measured will be judged by AI on the page instead");
    assert.equal(phaseWords("Planning again: the plan broke a rule", true), "Planning again: the plan broke a rule");
  });

  it("a long name in an action is cut at a word, with …", () => {
    const label = labelOf({ type: "click", target: { role: "link", name: "JavaScript / Reference / Global Objects / Array Array.prototype.map()" } } as never);
    assert.equal(label, "Clicking on 'JavaScript / Reference / Global Objects / Array…' link");
  });
});

describe("saved tests of long goals", () => {
  const a = "Read the English Etymology section and check it says the word was coined by Horace Walpole";
  const b = "Read the English Etymology section and check it says the word was coined by William Shakespeare";
  it("two goals that start alike get two files, each its own every time", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-slug-"));
    try {
      const fa = savedPathFor(dir, a, "https://en.wikipedia.org/");
      const fb = savedPathFor(dir, b, "https://en.wikipedia.org/");
      assert.notEqual(fa, fb);
      assert.equal(fa, savedPathFor(dir, a, "https://en.wikipedia.org/"));
      assert.ok(basename(fa).startsWith(`${slugOf(a)}-`), "it still starts with the goal's words");
      assert.equal(basename(savedPathFor(dir, "Open the docs", "https://x.dev/")), "open-the-docs.json", "a short goal's name is unchanged");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a test saved before under the old name stays readable for its own goal only", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-slug-"));
    try {
      const folder = join(dir, "en.wikipedia.org");
      mkdirSync(folder, { recursive: true });
      const old = join(folder, `${slugOf(a)}.json`);
      writeFileSync(old, JSON.stringify({ goal: a, url: "https://en.wikipedia.org/", steps: [] }));
      assert.equal(savedPathFor(dir, a, "https://en.wikipedia.org/"), old);
      assert.notEqual(savedPathFor(dir, b, "https://en.wikipedia.org/"), old);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
