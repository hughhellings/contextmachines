// A NOT SURE or FAIL keeps a draft (draft.ts), with only the steps whose checks passed: the steps that
// passed keep what was done, the rest keep the checks planned for them, so the next run checks the same things.
// The pure rules: draftOf, the CLI's write rule (mayWriteDraft), the line naming a kept check (frozenCheckLine),
// a draft read back (readSaved / writeSaved), and when a kept draft is planned again (replanOf).
//   env -u ANTHROPIC_API_KEY node --test cli/draft-save.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { PLAN_RULES, readSaved, writeSaved, type SavedStep } from "../packages/scanner/src/tester/cache.ts";
import { draftOf, frozenCheckLine, mayWriteDraft, REPLAN_HINT, type DraftPlanStep, type DraftStepResult } from "../packages/scanner/src/tester/draft.ts";
import { DRAFT_RULES_CHANGED, NOTES_CHANGED, replanOf } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction, StepResult } from "../packages/scanner/src/tester/types.ts";

const click = (name: string): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } });
const plan: DraftPlanStep[] = [
  { title: "Open Settings", intent: "Click Settings.", check: { kind: "text_visible", text: "Settings" } },
  { title: "Turn on alerts", intent: "Click the Alerts switch.", check: { kind: "element_state", role: "switch", name: "Alerts", state: "checked" } },
  { title: "Save", intent: "Click Save and check it says Saved.", check: { kind: "text_visible", text: "Saved" } },
];
/** What a PASS would save for each step that ran. */
const keptFor = (n: number): SavedStep[] => plan.slice(0, n).map((p, i) => ({ title: p.title, intent: p.intent, check: p.check, actions: [click(`b${i + 1}`)] }));
const r = (verdict: StepResult["verdict"], more: Partial<DraftStepResult> = {}): DraftStepResult => ({ verdict, ...more });

describe("draftOf", () => {
  it("the steps before the first that didn't pass keep what was done; it and the later ones keep the planned check, nothing done", () => {
    const d = draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure"), r("skipped")], kept: keptFor(2), plan });
    assert.ok(d);
    assert.equal(d.pendingFrom, 1);
    assert.deepEqual(d.steps[0], keptFor(1)[0]);
    assert.deepEqual(d.steps[1], { title: plan[1]!.title, intent: plan[1]!.intent, check: plan[1]!.check });
    assert.deepEqual(d.steps[2], { title: plan[2]!.title, intent: plan[2]!.intent, check: plan[2]!.check });
    assert.equal(d.steps[1]!.actions, undefined);
  });

  it("a FAIL keeps a draft too, at the step that failed", () => {
    const d = draftOf({ verdict: "fail", steps: [r("passed"), r("passed"), r("failed")], kept: keptFor(3), plan });
    assert.equal(d?.pendingFrom, 2);
    assert.equal(d?.steps[2]!.actions, undefined);
    assert.ok(d?.steps[1]!.actions?.length);
  });

  it("a weak passed step counts as passed: it is replayed and measured again, and the end gates run live", () => {
    const d = draftOf({ verdict: "not_sure", steps: [{ verdict: "passed", weak: "its check held before the step" } as DraftStepResult, r("not_sure"), r("skipped")], kept: keptFor(2), plan });
    assert.equal(d?.pendingFrom, 1);
    assert.ok(d?.steps[0]!.actions?.length);
  });

  it("a step that went on past a doubt, or passed only for now on the site's own autosave, is not passed", () => {
    const wentOn = draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure"), r("passed")], kept: keptFor(3), plan, onWay: [1] });
    assert.equal(wentOn?.pendingFrom, 1);
    assert.equal(wentOn?.steps[2]!.actions, undefined, "a later step that ran is pending too");
    const autosaved = draftOf({ verdict: "not_sure", steps: [r("passed", { autosaved: "typed, kept by the site" }), r("passed"), r("not_sure")], kept: keptFor(3), plan });
    assert.equal(autosaved?.pendingFrom, 0);
  });

  it("every step passed and the run still ended NOT SURE: every step keeps what was done (the last one too, even nothing)", () => {
    const kept = keptFor(3);
    kept[2] = { ...kept[2]!, actions: [] };
    const d = draftOf({ verdict: "not_sure", steps: [r("passed"), r("passed"), r("passed")], kept, plan });
    assert.equal(d?.pendingFrom, 3);
    assert.deepEqual(d?.steps, kept);
    assert.equal(draftOf({ verdict: "fail", steps: [r("passed"), r("passed"), r("passed")], kept: keptFor(3), plan }), undefined);
  });

  it("only a NOT SURE or a FAIL leaves one", () => {
    for (const verdict of ["pass", "blocked"] as const) assert.equal(draftOf({ verdict, steps: [r("passed"), r("not_sure"), r("skipped")], kept: keptFor(2), plan }), undefined, verdict);
  });

  it("kept entries that don't line up with the steps that ran: no draft", () => {
    assert.equal(draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure"), r("skipped")], kept: keptFor(1), plan }), undefined);
    assert.equal(draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure"), r("skipped")], kept: keptFor(3), plan }), undefined);
    assert.equal(draftOf({ verdict: "not_sure", steps: [r("passed"), r("skipped"), r("not_sure")], kept: keptFor(2), plan }), undefined, "a step ran after a skipped one");
    assert.equal(draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure")], kept: keptFor(2), plan }), undefined, "fewer results than planned steps");
  });

  it("a second opinion's judged claim, and a heal's renamed words, never go onto a pending step", () => {
    const kept = keptFor(2);
    kept[1] = { ...kept[1]!, title: "Turn on Notices", check: { kind: "judged", claim: "the alerts look on" } };
    const d = draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure"), r("skipped")], kept, plan });
    assert.deepEqual(d?.steps[1]!.check, plan[1]!.check);
    assert.equal(d?.steps[1]!.title, plan[1]!.title);
  });

  it("a pending Assert step stays one: nothing to do, its check measured, still the person's", () => {
    const withAssert: DraftPlanStep[] = [plan[0]!, { ...plan[1]!, actions: [], assert: true }, plan[2]!];
    const d = draftOf({ verdict: "not_sure", steps: [r("not_sure"), r("skipped"), r("skipped")], kept: keptFor(1), plan: withAssert });
    assert.deepEqual(d?.steps[1], { title: plan[1]!.title, intent: plan[1]!.intent, check: plan[1]!.check, actions: [], assert: true });
  });

  it("a step that came in with saved actions and didn't pass keeps them (a flaky replay doesn't lose its route)", () => {
    const saved: DraftPlanStep[] = plan.map((p, i) => ({ ...p, ...(i < 2 ? { actions: [click(`saved${i + 1}`)] } : {}) }));
    const d = draftOf({ verdict: "fail", steps: [r("failed"), r("skipped"), r("skipped")], kept: [{ ...keptFor(1)[0]!, actions: [click("tried")] }], plan: saved });
    assert.deepEqual(d?.steps[0]!.actions, [click("saved1")]);
    assert.deepEqual(d?.steps[1]!.actions, [click("saved2")]);
    assert.equal(d?.steps[2]!.actions, undefined);
  });

  it("extra checks go with a pending step", () => {
    const p: DraftPlanStep[] = [plan[0]!, { ...plan[1]!, also: [{ kind: "text_visible", text: "Alerts on" }] }, plan[2]!];
    const d = draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure"), r("skipped")], kept: keptFor(2), plan: p });
    assert.deepEqual(d?.steps[1]!.also, [{ kind: "text_visible", text: "Alerts on" }]);
  });

  it("a draft that wouldn't read back as a saved test (its last step checks nothing): none", () => {
    const p: DraftPlanStep[] = [plan[0]!, { ...plan[1]!, check: { kind: "none" } }];
    assert.equal(draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure")], kept: keptFor(2), plan: p }), undefined);
  });
});

describe("a draft read back", () => {
  const dirs: string[] = [];
  after(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const file = () => {
    const d = mkdtempSync(join(tmpdir(), "cm-draft-save-"));
    dirs.push(d);
    return join(d, "t.json");
  };

  it("round-trips: its mark, its passed steps' actions, its pending steps with none, a pending Assert step", () => {
    const withAssert: DraftPlanStep[] = [plan[0]!, plan[1]!, { ...plan[2]!, actions: [], assert: true }];
    const d = draftOf({ verdict: "not_sure", steps: [r("passed"), r("not_sure"), r("skipped")], kept: keptFor(2), plan: withAssert })!;
    const path = file();
    writeSaved(path, { goal: "turn on alerts", url: "http://127.0.0.1:1/", steps: d.steps, rules: 2, planRules: PLAN_RULES, draft: true, pendingFrom: d.pendingFrom });
    const back = readSaved(path);
    assert.equal(back.draft, true);
    assert.equal(back.pendingFrom, 1);
    assert.equal(back.planRules, PLAN_RULES);
    assert.deepEqual(back.steps[0]!.actions, keptFor(1)[0]!.actions);
    assert.equal(back.steps[1]!.actions, undefined);
    assert.deepEqual(back.steps[2], { title: plan[2]!.title, intent: plan[2]!.intent, check: plan[2]!.check, actions: [], assert: true });
  });

  it("the mark is only a draft's, and only a place in its steps", () => {
    const path = file();
    const base = { version: 1, goal: "g", url: "http://127.0.0.1:1/", savedAt: "2026-11-26T00:00:00.000Z", steps: keptFor(2) };
    writeFileSync(path, JSON.stringify({ ...base, pendingFrom: 1 }));
    assert.equal(readSaved(path).pendingFrom, undefined, "not a draft");
    writeFileSync(path, JSON.stringify({ ...base, draft: true, pendingFrom: 3 }));
    assert.equal(readSaved(path).pendingFrom, undefined, "past its steps");
    writeFileSync(path, JSON.stringify({ ...base, draft: true, pendingFrom: "1" }));
    assert.equal(readSaved(path).pendingFrom, undefined, "not a number");
    writeFileSync(path, JSON.stringify({ ...base, draft: true, pendingFrom: 2 }));
    assert.equal(readSaved(path).pendingFrom, 2);
    // A plain test written from a pass never keeps it.
    writeSaved(path, { goal: "g", url: "http://127.0.0.1:1/", steps: keptFor(2), pendingFrom: 1 });
    assert.equal(readSaved(path).pendingFrom, undefined);
  });
});

describe("mayWriteDraft (the CLI's write rule)", () => {
  const goal = "turn on alerts";
  const url = "http://127.0.0.1:1/";
  const base = { goal, url, noSave: false, noCache: false };
  it("writes where nothing is saved, or over this goal's own draft at this address", () => {
    assert.equal(mayWriteDraft({ ...base, onDisk: undefined }), true);
    assert.equal(mayWriteDraft({ ...base, onDisk: { goal, url, draft: true } }), true);
  });
  it("never over a plain saved test, another goal's file, another address's, or a file it can't read", () => {
    assert.equal(mayWriteDraft({ ...base, onDisk: { goal, url } }), false);
    assert.equal(mayWriteDraft({ ...base, onDisk: { goal: "another goal", url, draft: true } }), false);
    assert.equal(mayWriteDraft({ ...base, onDisk: { goal, url: "http://127.0.0.1:2/", draft: true } }), false);
    assert.equal(mayWriteDraft({ ...base, onDisk: "unreadable" }), false);
  });
  it("CONTEXTMACHINES_NO_SAVE=1 and --no-cache write nothing", () => {
    assert.equal(mayWriteDraft({ ...base, onDisk: undefined, noSave: true }), false);
    assert.equal(mayWriteDraft({ ...base, onDisk: undefined, noCache: true }), false);
  });
});

describe("frozenCheckLine", () => {
  const saved = { draft: true as const, pendingFrom: 1, savedAt: "2026-11-20T09:00:00.000Z", steps: keptFor(1).concat(plan.slice(1)) };
  const result = (verdicts: StepResult["verdict"][], more: { replay?: boolean; replanned?: string } = { replay: true }) => ({ verdict: verdicts.includes("failed") ? ("fail" as const) : ("not_sure" as const), steps: verdicts.map((v) => ({ verdict: v })) as StepResult[], ...more });
  it("a FAIL or NOT SURE at a kept pending check names it, its date, and --replan", () => {
    const line = frozenCheckLine(saved, result(["passed", "failed", "skipped"]));
    assert.ok(line);
    assert.match(line, /Step 2's check \(the switch "Alerts" is (ticked|checked|on)[^)]*\)|Step 2's check/);
    assert.match(line, /2026-11-20/);
    assert.ok(line.endsWith(REPLAN_HINT));
  });
  it("nothing at a step before the pending ones, for a starter draft, a plain test, a re-planned run, or a pass", () => {
    assert.equal(frozenCheckLine(saved, result(["not_sure", "skipped", "skipped"])), undefined);
    assert.equal(frozenCheckLine({ ...saved, pendingFrom: undefined }, result(["passed", "failed", "skipped"])), undefined);
    assert.equal(frozenCheckLine({ ...saved, draft: undefined }, result(["passed", "failed", "skipped"])), undefined);
    assert.equal(frozenCheckLine(saved, result(["passed", "failed", "skipped"], { replanned: "planned again" })), undefined);
    assert.equal(frozenCheckLine(saved, { verdict: "pass", steps: [], replay: true }), undefined);
    assert.equal(frozenCheckLine(undefined, result(["passed", "failed", "skipped"])), undefined);
  });
});

describe("replanOf, for a draft the tester kept", () => {
  const steps: SavedStep[] = keptFor(1).concat(plan.slice(1));
  const draft = { goal: "turn on alerts", steps, planRules: PLAN_RULES, draft: true as const, pendingFrom: 1 };
  it("planned again when its planning rules are older, with an AI and no step of the person's", () => {
    assert.equal(replanOf({ ...draft, planRules: undefined }, { ai: true }).why, DRAFT_RULES_CHANGED);
    assert.equal(replanOf({ ...draft, planRules: undefined }, { ai: false }).why, undefined);
    assert.equal(replanOf({ ...draft, planRules: undefined }, { ai: true, noHeal: true }).why, undefined);
    assert.equal(replanOf({ ...draft, planRules: undefined }, { ai: true, owned: true }).why, undefined);
    assert.equal(replanOf(draft, { ai: true }).why, undefined, "today's rules: kept");
  });
  it("planned again when the notes changed (a starter draft still isn't)", () => {
    assert.equal(replanOf(draft, { ai: true, notes: "a".repeat(64) }).why, NOTES_CHANGED);
    assert.equal(replanOf({ ...draft, notes: "a".repeat(64) }, { ai: true, notes: "a".repeat(64) }).why, undefined);
    assert.equal(replanOf({ ...draft, pendingFrom: undefined }, { ai: true, notes: "a".repeat(64) }).why, undefined);
  });
});
