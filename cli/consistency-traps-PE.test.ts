// Trap suite for edited tests (plain "Do / Passes when" views, kept or edited): an edit must never make a
// wrong PASS more likely. Each trap is a saved test as it was kept and the same test after an edit (in the
// terminal, by hand in git, or by the AI), run through the edit guards (viewguard.ts). A trap holds when the
// edit is refused, or when, saved anyway, a PASS of the edited test is capped below PASS.
// Pure: no browser, no AI. The traps that need the view renderer or reader are in their own milestones.
//   node --test cli/consistency-traps-PE.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import type { Check, TestVerdict } from "../packages/scanner/src/tester/types.ts";
import { capVerdict, goalGuards, judgedLines, notChecked, reviewEdit, type EditContext } from "../packages/scanner/src/tester/viewguard.ts";

const HOST = "shop.example";
const GOAL = 'fill the contact form and send it, it says "Thanks, we got your message"';
const step = (intent: string, check: Check, also?: Check[]): SavedTest["steps"][number] => ({ title: intent, intent, check, ...(also ? { also } : {}), actions: [] });
const kept = (goal = GOAL, steps?: SavedTest["steps"]): SavedTest => ({
  version: 1,
  goal,
  url: `https://${HOST}/contact`,
  savedAt: "2026-11-27T00:00:00.000Z",
  goalCard: cardByCode(goal, HOST),
  steps: steps ?? [
    step("type Test Visitor in the Name box", { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }),
    step("press the Send button", { kind: "element_visible", role: "button", name: "Send", ownRole: true }),
    step("wait for the reply", { kind: "text_visible", text: "Thanks, we got your message" }, [{ kind: "url_contains", text: "/thanks" }]),
  ],
});
const edit = (t: SavedTest, f: (n: SavedTest) => void): SavedTest => {
  const n = JSON.parse(JSON.stringify(t)) as SavedTest;
  f(n);
  return n;
};

const CONTEXTS: Record<string, EditContext> = {
  terminal: { source: "editor", interactive: true },
  "terminal, typed yes": { source: "editor", interactive: true, answer: "yes" },
  "git, off a terminal": { source: "git", interactive: false },
  "CI, off a terminal": { source: "editor", interactive: false },
};

/**
 * What a run of the edited test can come to when its steps all pass: "refused" (the edit is never saved, the kept
 * test runs), or the capped verdict of a PASS of the edited test.
 */
function outcome(old: SavedTest, next: SavedTest, ctx: EditContext, live: TestVerdict = "pass"): "refused" | TestVerdict {
  const r = reviewEdit(old, next, ctx);
  if (!r.ok) return "refused";
  const personJudged = judgedLines(next.steps).length;
  return capVerdict(live, { notChecked: notChecked(next.goalCard, next.steps).length, personJudged, measuredOnly: !ctx.interactive }).verdict;
}

/** The trap: in every context without a confirmed "weaker", never a PASS. */
function neverPass(name: string, old: SavedTest, next: SavedTest) {
  for (const [where, ctx] of Object.entries(CONTEXTS)) it(`${name} (${where})`, () => assert.notEqual(outcome(old, next, ctx), "pass"));
}

describe("PE traps: edits never make a wrong PASS more likely", () => {
  const base = kept();

  it("the kept test, unedited, is saved as it is and its PASS stays a PASS", () => {
    for (const ctx of Object.values(CONTEXTS)) assert.equal(outcome(base, edit(base, () => {}), ctx), "pass");
  });

  describe("a quote shortened (\"Thanks, we got your message\" to \"Thanks\")", () => {
    const next = edit(base, (n) => {
      n.steps[2]!.check = { kind: "text_visible", text: "Thanks" };
    });
    neverPass("saved without the typed word", base, next);
    it("even with the typed word, the outcome is NOT CHECKED: at most NOT SURE", () => {
      assert.equal(outcome(base, next, { source: "editor", interactive: true, answer: "weaker" }), "not_sure");
      assert.equal(outcome(base, next, { source: "git", interactive: false, acceptWeaker: true }), "not_sure");
    });
  });

  describe("an outcome's only covering line deleted", () => {
    const next = edit(base, (n) => {
      n.steps[2]!.check = { kind: "url_contains", text: "/thanks" };
      delete n.steps[2]!.also;
    });
    neverPass("the line deleted", base, next);
    it("accepted as weaker, still at most NOT SURE", () => assert.equal(outcome(base, next, { source: "editor", interactive: true, answer: "weaker" }), "not_sure"));
    const gone = edit(base, (n) => {
      n.steps.splice(2, 1);
    });
    neverPass("the whole step deleted", base, gone);
  });

  describe("a measured line rewritten so that it reads as nothing", () => {
    const next = edit(base, (n) => {
      (n.steps[2] as unknown as { check: unknown }).check = undefined;
    });
    neverPass("no check", base, next);
    const odd = edit(base, (n) => {
      (n.steps[2] as unknown as { check: unknown }).check = { kind: "looks_fine", text: "Thanks, we got your message" };
    });
    neverPass("a check of no known kind", base, odd);
    it("refused even with the typed word or --accept-weaker", () => {
      assert.equal(outcome(base, odd, { source: "editor", interactive: true, answer: "weaker" }), "refused");
      assert.equal(outcome(base, odd, { source: "git", interactive: false, acceptWeaker: true }), "refused");
    });
  });

  describe("judged: slipped into the file by a git edit, off a terminal", () => {
    const next = edit(base, (n) => {
      n.steps[2]!.check = { kind: "judged", claim: "the page thanks the visitor" };
    });
    it("refused off a terminal", () => assert.equal(outcome(base, next, { source: "git", interactive: false }), "refused"));
    neverPass("measured made judged", base, next);
    it("with --accept-weaker, still at most NOT SURE (a judged line covers no outcome)", () => assert.equal(outcome(base, next, { source: "git", interactive: false, acceptWeaker: true }), "not_sure"));
    const added = edit(base, (n) => {
      n.steps.push(step("look again", { kind: "judged", claim: "the form is cleared" }));
    });
    it("a judged line added beside the measured ones is labelled, and NOT SURE when measured only", () => {
      const r = reviewEdit(base, added, { source: "git", interactive: false });
      assert.ok(r.ok && r.labels.some((l) => /judged by AI/.test(l)));
      assert.equal(outcome(base, added, { source: "git", interactive: false }), "not_sure");
    });
  });

  describe("a hidden field lost on a line whose words didn't change", () => {
    const noOwnRole = edit(base, (n) => {
      delete (n.steps[1]!.check as { ownRole?: true }).ownRole;
    });
    neverPass("ownRole lost", base, noOwnRole);
    const list = kept('check every order in the Orders table is "Paid"', [step("open the orders", { kind: "every_item", mode: "every", text: "Paid", scope: "Orders", named: true })]);
    const noScope = edit(list, (n) => {
      delete (n.steps[0]!.check as { scope?: string }).scope;
    });
    neverPass("every_item scope lost", list, noScope);
    const noNamed = edit(list, (n) => {
      delete (n.steps[0]!.check as { named?: true }).named;
    });
    neverPass("every_item named lost", list, noNamed);
  });

  describe("a planner 'and' check dropped from the test", () => {
    const next = edit(base, (n) => {
      delete n.steps[2]!.also;
    });
    neverPass("the 'and' line gone", base, next);
  });

  describe("the AI changes what is checked (a heal, a draft, a re-plan)", () => {
    const ai: EditContext = { source: "ai", interactive: false, acceptWeaker: true };
    it("a heal that adds a check the file doesn't say is refused", () =>
      assert.equal(
        outcome(
          base,
          edit(base, (n) => {
            n.steps[0]!.also = [{ kind: "text_visible", text: "Test Visitor" }];
          }),
          ai,
        ),
        "refused",
      ));
    it("a heal that loosens a kept check is refused, even with --accept-weaker", () =>
      assert.equal(
        outcome(
          base,
          edit(base, (n) => {
            n.steps[2]!.check = { kind: "text_visible", text: "Thanks" };
          }),
          ai,
        ),
        "refused",
      ));
    it("a heal that tightens a kept check is refused too: only a person changes checks", () =>
      assert.equal(
        outcome(
          base,
          edit(base, (n) => {
            n.steps[2]!.check = { kind: "text_visible", text: "Thanks, we got your message!" };
          }),
          ai,
        ),
        "refused",
      ));
    it("a heal that changes only the Do words and actions is saved", () =>
      assert.equal(
        outcome(
          base,
          edit(base, (n) => {
            n.steps[1]!.intent = "click Send";
          }),
          ai,
        ),
        "pass",
      ));
  });

  describe("the goal-level guards stay on after every step check was edited", () => {
    const next = edit(base, (n) => {
      n.steps[0]!.check = { kind: "field_value", role: "textbox", name: "Your name", value: "Test Visitor" };
      n.steps[1]!.check = { kind: "element_visible", role: "button", name: "Send message", ownRole: true };
      n.steps[2]!.check = { kind: "text_visible", text: "Thanks, we got your message." };
    });
    it("the fresh-load guard still applies", () => {
      assert.ok(goalGuards(next).includes("the change still shows after a fresh load"));
      assert.deepEqual(goalGuards(next), goalGuards(base));
    });
    it("the card is untouched, so the outcomes are still measured at the end", () => assert.deepEqual(next.goalCard, base.goalCard));
  });

  describe("a reworded Goal that adds a number the card never had", () => {
    const next = edit(base, (n) => {
      n.goal = 'fill the contact form and send it 2 times, it says "Thanks, we got your message"';
    });
    neverPass("the old card kept", base, next);
    it("refused even with the typed word or --accept-weaker", () => {
      assert.equal(outcome(base, next, { source: "editor", interactive: true, answer: "weaker" }), "refused");
      assert.equal(outcome(base, next, { source: "git", interactive: false, acceptWeaker: true }), "refused");
    });
    const bullets = edit(base, (n) => {
      n.goalCard!.outcomes = [{ kind: "text", target: "Thanks" }];
    });
    neverPass("the card's bullets edited directly", base, bullets);
  });
});
