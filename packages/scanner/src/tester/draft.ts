/**
 * A draft saved after a run that ended NOT SURE or FAIL, keeping only the steps whose checks passed
 * this run: the steps that passed keep what was done, and are replayed next run with no AI;
 * the first step that didn't pass and every step after it keep the check planned for them, with nothing done
 * yet, so the next run does them live against that same check instead of planning new ones. A draft is never
 * a pass: its verdict is worked out live every run, and only a full pass saves a plain test. Pure.
 */
import type { SavedStep, SavedTest } from "./cache.ts";
import { expected } from "./check.ts";
import type { CachedAction, PlannedStep, StepResult, TestResult } from "./types.ts";

/** A planned step as the run used it: a saved one may come with what was done and an Assert mark. */
export type DraftPlanStep = PlannedStep & { actions?: CachedAction[]; assert?: true };

/** A step's final result, as draftOf reads it. */
export type DraftStepResult = Pick<StepResult, "verdict"> & Partial<Pick<StepResult, "autosaved">>;

export interface DraftInput {
  /** The run's verdict: only a NOT SURE or a FAIL leaves a draft. */
  verdict: TestResult["verdict"];
  /** The steps' final results (after every end-of-run rule), one per planned step. */
  steps: readonly DraftStepResult[];
  /** What a PASS would save for each step that ran (run.ts kept), in order: a skipped step has none. */
  kept: readonly SavedStep[];
  /** The plan as the run used it (after measuredPlanChecks and aimAtNamedControl): the checks the draft keeps. */
  plan: readonly DraftPlanStep[];
  /** Steps that went on past a NOT SURE or a FAIL (a hunting goal, a judged step on the way), by place: never passed. */
  onWay?: readonly number[];
}

/**
 * The draft's steps and the place of its first pending step, or nothing when this run leaves none:
 *  - a step counts as passed only when its final verdict is passed (weak included: it is measured again on replay
 *    and the end gates run live), it didn't go on past a doubt, and it isn't a typing step passed only for now;
 *  - steps before the first one that didn't pass keep exactly what a PASS would save for them;
 *  - that step and the ones after keep the planned title, intent, check, extra checks and label, never a second
 *    opinion's claim or a heal's renamed words. A step that came in with saved actions keeps them (a flaky replay
 *    doesn't throw a recorded route away); an Assert step stays one (nothing to do, its check measured);
 *  - every step passed and the run still ended NOT SURE (an end gate): every step keeps what was done, and the
 *    draft mark alone keeps the next run from being a plain replay, so the end judges are asked again.
 * Nothing when the verdict isn't NOT SURE or FAIL, when the steps that ran don't line up with what was kept, or
 * when the draft wouldn't read back as a saved test.
 */
export function draftOf(o: DraftInput): { steps: SavedStep[]; pendingFrom: number } | undefined {
  if (o.verdict !== "not_sure" && o.verdict !== "fail") return undefined;
  const n = o.plan.length;
  if (!n || o.steps.length !== n) return undefined;
  // The steps that ran come first, then only skipped ones: each that ran has its kept entry, in order.
  const ran = o.steps.findIndex((s) => s.verdict === "skipped");
  const ranCount = ran < 0 ? n : ran;
  if (o.kept.length !== ranCount || o.steps.slice(ranCount).some((s) => s.verdict !== "skipped")) return undefined;
  const onWay = new Set(o.onWay ?? []);
  const passed = (i: number) => o.steps[i]!.verdict === "passed" && !onWay.has(i) && !o.steps[i]!.autosaved;
  let k = 0;
  while (k < n && passed(k)) k++;
  // Every step passed: only a NOT SURE (an end gate) is left as a draft; a FAIL always has a step that didn't pass.
  if (k === n && o.verdict !== "not_sure") return undefined;
  const steps: SavedStep[] = [];
  for (let i = 0; i < n; i++) {
    if (i < k) {
      steps.push(o.kept[i]!);
      continue;
    }
    const p = o.plan[i]!;
    const done = p.assert ? { actions: [] as CachedAction[], assert: true as const } : p.actions ? { actions: p.actions } : {};
    steps.push({ title: p.title, intent: p.intent, check: p.check, ...(p.also?.length ? { also: p.also } : {}), ...done, ...(p.does ? { does: p.does } : {}) });
  }
  return readsBack(steps) ? { steps, pendingFrom: k } : undefined;
}

/** The rules readSaved holds a draft to (cache.ts): the last step checks something; a step that checks nothing is followed by one that does, and does something. */
function readsBack(steps: readonly SavedStep[]): boolean {
  if (!steps.length || steps.at(-1)!.check.kind === "none") return false;
  return steps.every((s, i) => s.check.kind !== "none" || (steps[i + 1]!.check.kind !== "none" && !(s.actions && !s.actions.length)));
}

/** What is on disk where a draft would be written: nothing, a test that couldn't be read, or the saved test. */
export type OnDisk = undefined | "unreadable" | Pick<SavedTest, "goal" | "url" | "draft">;

/**
 * Whether the CLI writes a run's draft: never when saving is off (CONTEXTMACHINES_NO_SAVE=1, a benchmark) or the
 * run was asked to plan afresh and save nothing new (--no-cache); never over a plain saved test, another goal's
 * file, a test for another address, or a file that couldn't be read. Only where nothing is saved, or over a draft
 * of this same goal and address. Pure.
 */
export function mayWriteDraft(o: { onDisk: OnDisk; goal: string; url: string; noSave: boolean; noCache: boolean }): boolean {
  if (o.noSave || o.noCache) return false;
  if (o.onDisk === undefined) return true;
  if (o.onDisk === "unreadable") return false;
  return o.onDisk.draft === true && o.onDisk.goal === o.goal && o.onDisk.url === o.url;
}

/** Said after a FAIL or NOT SURE at a draft's kept check: the check was planned once, and how to plan it again. */
export const REPLAN_HINT = "if that check is wrong, run the test with --replan to plan it again";

/**
 * The line a run of a tester-written draft says when it ended FAIL or NOT SURE at a step whose check was kept
 * from the run that wrote the draft: which check, from when, and how to plan it again. Nothing otherwise. Pure.
 */
export function frozenCheckLine(saved: Pick<SavedTest, "draft" | "pendingFrom" | "savedAt" | "steps"> | undefined, result: Pick<TestResult, "verdict" | "steps" | "replay" | "replanned">): string | undefined {
  if (!saved?.draft || saved.pendingFrom === undefined || !result.replay || result.replanned || (result.verdict !== "fail" && result.verdict !== "not_sure")) return undefined;
  const i = result.steps.findIndex((s) => s.verdict !== "passed" && s.verdict !== "skipped");
  if (i < saved.pendingFrom || i >= saved.steps.length) return undefined;
  const when = /^\d{4}-\d{2}-\d{2}/.exec(saved.savedAt)?.[0];
  return `Step ${i + 1}'s check (${expected(saved.steps[i]!.check)}) was planned by AI${when ? ` on ${when}` : ""} and is kept so every run checks the same thing: ${REPLAN_HINT}`;
}
