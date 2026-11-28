// Trap suite for writing an edited view back (viewedit.ts) and for the Keep/Edit moment before a run's first
// action: an edit must never make a wrong PASS more likely. Each trap is an edit that would loosen what the test
// checks; it holds when the edit is refused (the test as kept runs, or the file is left as it was), or when, used
// anyway, a PASS of the edited test is capped below PASS. Pure: no browser, no AI.
//   node --test cli/consistency-traps-PE-edit.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { checkFrom, readSaved, savedCheckFrom, writeSaved, type SavedStep, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import type { CachedAction, Check } from "../packages/scanner/src/tester/types.ts";
import { editableLines } from "../packages/scanner/src/tester/view.ts";
import { applyViewText, editedPlanProblem, keepOrEditPlanned, personSaveMark, writeBack, type KeepEditIO } from "../packages/scanner/src/tester/viewedit.ts";
import { capCard, capVerdict, notChecked, type EditContext } from "../packages/scanner/src/tester/viewguard.ts";
import { readView, stepsOfView } from "../packages/scanner/src/tester/viewread.ts";

const HOST = "shop.example";
const GOAL = 'fill the contact form and send it, it says "Thanks, we got your message"';
const click = (name: string): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } });
const step = (intent: string, check: Check, more: Partial<SavedStep> = {}): SavedStep => ({ title: intent, intent, check, actions: [click(intent)], ...more });
const kept = (): SavedTest => ({
  version: 1,
  goal: GOAL,
  url: `https://${HOST}/contact`,
  savedAt: "2026-11-27T00:00:00.000Z",
  goalCard: cardByCode(GOAL, HOST),
  steps: [
    step("type Test Visitor in the Name box", { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }),
    step("press the Send button", { kind: "element_visible", role: "button", name: "Send", ownRole: true }),
    step("check the orders", { kind: "every_item", mode: "none", text: "Failed", scope: "Orders", named: true }),
    step("wait for the reply", { kind: "text_visible", text: "Thanks, we got your message" }, { also: [{ kind: "url_contains", text: "/thanks" }] }),
  ],
});
const text = (t: SavedTest) => editableLines(t).join("\n");
const swap = (from: string, to: string) => (t: string) => {
  assert.ok(t.includes(from), `"${from}" is in the view`);
  return t.replace(from, to);
};
const REPLY = 'Passes when: the page shows "Thanks, we got your message"';

/** The edits that loosen what is checked, each as a change to the view's text. */
const LOOSER: [string, (t: string) => string][] = [
  ["a quote shortened", swap(REPLY, 'Passes when: the page shows "Thanks"')],
  ["a measured line made judged", swap(REPLY, "Passes when: judged: the message was sent")],
  ['"only a real button" dropped', swap(" (only a real button, never words standing for one)", "")],
  ["the goal's list dropped from a \"no item\" claim", swap(`(in the goal's "Orders"; only a list labelled so is read)`, "(only a list labelled so is read)")],
  ["an and: line deleted", (t) => t.replace(/\n\s+and: the address contains "\/thanks".*/, "")],
  ["a step deleted", (t) => t.replace(/\n3\. Do: check the orders\n.*\n/, "\n")],
  ["the last check made nothing to measure", swap(REPLY, "Passes when: nothing to measure (a step on the way)")],
  ['a step\'s "Do:" made "Check:" (its action dropped)', swap("2. Do:", "2. Check:")],
  ['the last step\'s "Do:" made "Check:" (its action dropped)', swap("4. Do:", "4. Check:")],
];

const CONTEXTS: Record<string, EditContext> = {
  "a terminal, no word typed": { source: "editor", interactive: true },
  "a terminal, something else typed": { source: "editor", interactive: true, answer: "yes" },
  "off a terminal": { source: "editor", interactive: false },
  "a git edit": { source: "git", interactive: false },
};

describe("PE edit traps: a looser edit without \"weaker\" is never used", () => {
  const base = kept();
  for (const [name, f] of LOOSER) {
    for (const [where, ctx] of Object.entries(CONTEXTS)) {
      it(`${name} (${where}): refused`, () => {
        const r = applyViewText(base, f(text(base)), ctx);
        assert.equal(r.ok, false, `${name} was let through: ${JSON.stringify(r.steps.map((s) => s.check))}`);
        assert.equal(writeBack(base, f(text(base)), ctx).ok, false);
      });
    }
  }
});

/** A fake terminal: the answers in turn, the editor's edits in turn. */
const tty = (answers: string[], edits: ((t: string) => string)[]): KeepEditIO => ({
  ask: async () => answers.shift(),
  say: () => {},
  edit: async (t) => edits.shift()?.(t),
});

describe("PE edit traps: the Keep/Edit moment", () => {
  const base = kept();
  for (const [name, f] of LOOSER) {
    it(`${name}, answered with anything but "weaker": the plan as first shown runs`, async () => {
      const r = await keepOrEditPlanned(base, { interactive: true, io: tty(["e", "ok", ""], [f]) });
      assert.deepEqual(r, { choice: "keep" });
    });
  }
  it("off a terminal the editor never opens, whatever would be typed", async () => {
    let opened = false;
    const io: KeepEditIO = { ask: async () => "e", say: () => {}, edit: async () => ((opened = true), "x") };
    assert.deepEqual(await keepOrEditPlanned(base, { interactive: false, io }), { choice: "keep" });
    assert.equal(opened, false);
  });
  it('a quote shortened with "weaker" typed: used, but the outcome is NOT CHECKED, so a PASS is capped to NOT SURE', async () => {
    const r = await keepOrEditPlanned(base, { interactive: true, io: tty(["e", "weaker", ""], [LOOSER[0]![1]]) });
    assert.ok(r.choice === "keep" && r.plan && r.loosened);
    const missed = notChecked(base.goalCard, r.plan!).length;
    assert.ok(missed > 0);
    assert.equal(capVerdict("pass", { notChecked: missed }).verdict, "not_sure");
  });
  it("a plan handed back that can't be run is never used (the run's own last check)", () => {
    assert.ok(editedPlanProblem([{ title: "a", intent: "a", check: { kind: "none" } }]));
    assert.ok(editedPlanProblem([{ title: "a", intent: "a", check: { kind: "text_visible", text: "x" }, also: [{ kind: "judged", claim: "fine" }] }]));
  });
});

describe("PE edit traps: hidden check fields", () => {
  const base = kept();
  it("a view read with no test before it (a git edit, a lost file) keeps ownRole, the goal's list and named", () => {
    const fresh = readView(text(base), []);
    assert.ok(fresh.ok, JSON.stringify(fresh.refusals));
    const steps = stepsOfView(fresh, []);
    assert.deepEqual(steps.map((s) => s.check), base.steps.map((s) => s.check));
    assert.deepEqual(steps.map((s) => s.also ?? []), base.steps.map((s) => s.also ?? []));
  });
  it("an edit elsewhere leaves a hidden field on an unchanged line as it was", () => {
    const r = applyViewText(base, swap('the address contains "/thanks"', 'the address contains "/thanks/sent"')(text(base)), { source: "editor", interactive: false });
    assert.equal(r.ok, true);
    assert.deepEqual(r.steps[1]!.check, base.steps[1]!.check);
    assert.deepEqual(r.steps[2]!.check, base.steps[2]!.check);
  });
});

describe("PE edit traps: a run never saves a person's test looser", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-pe-edit-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  it("a heal or re-plan that drops or shortens a kept check: refused, the file as it was", () => {
    const path = join(dir, "contact.json");
    const base = kept();
    const r = writeBack(base, swap('the address contains "/thanks"', 'the address contains "/thanks/sent"')(text(base)), { source: "editor", interactive: true });
    assert.ok(r.ok);
    assert.equal(writeSaved(path, r.test, (s) => s, { by: "person" }), undefined);
    const before = readFileSync(path, "utf8");
    const steps = readSaved(path).steps;
    for (const next of [
      steps.map((s, i) => (i === 3 ? { ...s, check: { kind: "text_visible", text: "Thanks" } as Check } : s)),
      steps.map((s, i) => (i === 1 ? { ...s, check: { kind: "element_visible", role: "button", name: "Send" } as Check } : s)),
      steps.filter((_, i) => i !== 2),
      steps.map((s, i) => (i === 3 ? { ...s, also: [] } : s)),
    ]) {
      assert.ok(writeSaved(path, { goal: base.goal, url: base.url, steps: next }), "refused");
      assert.equal(readFileSync(path, "utf8"), before);
    }
  });
});

describe("PE edit traps: a step made check-only", () => {
  const base = kept();
  it('"Do:" to "Check:" is loosened even when its check is word for word the same', () => {
    const r = applyViewText(base, swap("2. Do:", "2. Check:")(text(base)), { source: "editor", interactive: true, answer: "weaker" });
    assert.ok(r.ok && r.loosened, "used only with weaker, and labelled");
    assert.ok(r.review!.weaker.some((w) => w.step === 1 && w.why.some((y) => /action dropped/.test(y))));
  });
  it("a check-only step kept check-only is not loosened", () => {
    const only = { ...base, steps: base.steps.map((s, i) => (i === 2 ? { ...s, actions: [], assert: true as const } : s)) };
    const r = applyViewText(only, swap('the address contains "/thanks"', 'the address contains "/thanks/sent"')(text(only)), { source: "editor", interactive: false });
    assert.equal(r.ok, true, r.refused ?? r.ask ?? "refused");
  });
});

describe("PE edit traps: an edit of a new plan is still held to the file", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-pe-mark-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  it("the mark skips the file guard only when the plan edited was the file's own", () => {
    assert.deepEqual(personSaveMark({ edited: false, fromFile: true, loosened: false }), {});
    assert.deepEqual(personSaveMark({ edited: true, fromFile: true, loosened: false }), { checksBy: "person", editedBy: "person" });
    assert.deepEqual(personSaveMark({ edited: true, fromFile: false, loosened: true }), { checksBy: "person", loosened: true });
  });
  it("--replan / --no-cache, a Do line reworded on a looser new plan: the person's file is left as it was", () => {
    const path = join(dir, "contact.json");
    const base = kept();
    const r = writeBack(base, swap('the address contains "/thanks"', 'the address contains "/thanks/sent"')(text(base)), { source: "editor", interactive: true });
    assert.ok(r.ok);
    assert.equal(writeSaved(path, r.test, (s) => s, { by: "person" }), undefined);
    const before = readFileSync(path, "utf8");
    // The new plan's last check is a shortened quote; the person only reworded a Do line of it.
    const fresh = readSaved(path).steps.map((s, i) => (i === 3 ? { ...s, intent: "wait for the answer", title: "wait for the answer", check: { kind: "text_visible", text: "Thanks" } as Check } : s));
    const mark = personSaveMark({ edited: true, fromFile: false, loosened: false });
    assert.ok(writeSaved(path, { goal: base.goal, url: base.url, steps: fresh, ...mark }), "refused");
    assert.equal(readFileSync(path, "utf8"), before);
  });
});

describe("PE edit traps: a saved file keeps every check field it was written with", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-pe-fields-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const fields: Check[] = [
    { kind: "every_item", mode: "every", text: "price", scope: "Results", named: true, about: "price", soft: true },
    { kind: "every_item", mode: "none", text: "Failed", scope: "Orders", named: true },
    { kind: "element_visible", role: "button", name: "Delete", count: 3, only: true },
    { kind: "element_visible", role: "button", name: "Send", ownRole: true },
  ];
  it("written, read and compared: the same", () => {
    const path = join(dir, "fields.json");
    const steps = fields.map((c, i) => step(`look ${i}`, c));
    assert.equal(writeSaved(path, { goal: GOAL, url: `https://${HOST}/`, steps }), undefined);
    assert.deepEqual(readSaved(path).steps.map((s) => s.check), fields);
    assert.deepEqual(savedCheckFrom(fields[0]), fields[0]);
  });
  it("a goal's list there but empty is never dropped: the step isn't one", () => {
    assert.equal(savedCheckFrom({ kind: "every_item", mode: "none", text: "Failed", scope: "  ", named: true }), undefined);
    assert.equal(savedCheckFrom({ kind: "every_item", mode: "none", text: "Failed", about: "x".repeat(201) }), undefined);
  });
  it("the planner's own text still never sets them (checkFrom)", () => {
    assert.deepEqual(checkFrom(fields[0]), { kind: "every_item", mode: "every", text: "price" });
  });
});

describe("PE edit traps: a run given no goal card still caps a person's checks", () => {
  const base = kept();
  it("the saved card, else the goal read by code: an outcome no line holds caps PASS", () => {
    const loose = base.steps.map((s, i) => (i === 3 ? { ...s, check: { kind: "text_visible", text: "Thanks" } as Check, also: [] } : s));
    for (const saved of [base, { goal: base.goal }]) {
      const card = capCard(base.goal, base.url, undefined, saved);
      const missed = notChecked(card, loose).length;
      assert.ok(missed > 0, "an outcome is NOT CHECKED");
      assert.equal(capVerdict("pass", { notChecked: missed }).verdict, "not_sure");
      assert.equal(notChecked(card, base.steps).length, 0, "the kept checks cover it");
    }
  });
  it("a saved card for another goal is never used", () => {
    const other = { goal: "open the docs", goalCard: cardByCode("open the docs", HOST) };
    assert.equal(capCard(base.goal, base.url, undefined, other).goal, base.goal);
  });
});
