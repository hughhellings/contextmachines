/**
 * An edited view written back into the test: the plain "Do / Passes when" text a person edited, read by code
 * (viewread.ts), checked by the edit guards (viewguard.ts) and merged with what was recorded.
 *
 *   - A step whose Do line is unchanged keeps everything it had (its recorded actions, label, kind); only its
 *     checks are the lines' (and a line whose words are unchanged keeps its check object exactly).
 *   - A step whose Do line changed, or a new one, has no recorded actions: it is done live, against its checks.
 *     "Check:" in place of "Do:" makes a check-only step (nothing is done; measured where the step before left).
 *   - The outcome lines, the Goal line and the Site line can't be edited here (the outcomes come from the goal).
 *   - A loosened check needs the typed word "weaker" (or --accept-weaker off a terminal) and is labelled.
 *   - A test written back is the person's: `checksBy: "person"`, a hash of its checks, and a stable id.
 *
 * The Keep/Edit moment before a run's first action (keepOrEditPlanned) uses the same code, so an edit made
 * there and one made with `test edit` go through exactly the same guards. Nothing here asks an AI.
 */
import { isDeepStrictEqual } from "node:util";
import { checkFrom, checksHash, newTestId, type SavedStep, type SavedTest } from "./cache.ts";
import type { GoalCard } from "./goalspec-types.ts";
import { editableLines, NOT_CHECKED_NOTE } from "./view.ts";
import { LOOSENED_LABEL, reviewEdit, type EditContext, type EditReview } from "./viewguard.ts";
import { doWords, readView, stepsOfView, type ViewRefusal } from "./viewread.ts";

/** A test as an edit reads it: a SavedTest fits, and so does a run's plan with its goal and address. */
export interface EditableTest {
  goal: string;
  url: string;
  steps: readonly SavedStep[];
  goalCard?: GoalCard;
  draft?: true;
  pendingFrom?: number;
  id?: string;
}

export interface ViewEdit {
  /** It may be used (and saved): every line read, and the guards let it through. */
  ok: boolean;
  /** The steps differ from the ones before the edit (checks, Do words, or which steps there are). */
  changed: boolean;
  /** The steps after the edit (only when every line read): unchanged Do lines keep their recorded actions. */
  steps: SavedStep[];
  /** The steps (0-based) with nothing recorded to replay: done live, against their checks. */
  live: number[];
  /** Lines that couldn't be read, each with nearby wordings that can. */
  refusals: ViewRefusal[];
  /** Why the edit may never be used this way (the guards, or a line that can't be edited here). */
  refused?: string;
  /** A question for the person at the terminal: type "weaker" to use it. */
  ask?: string;
  /** It checks less than before, and the person confirmed it (labelled "check loosened by person"). */
  loosened: boolean;
  review?: EditReview;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const doKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** A SHA-256 of a test's checks as kept (cache.ts). */
export { checksHash };

/** A new stable id for a test (cache.ts TEST_ID: 8 hex characters). */
export { newTestId };

/** A step as compared for "changed": everything but nothing-but-empty "and" lists. */
const same = (a: readonly SavedStep[], b: readonly SavedStep[]) => {
  const strip = (s: SavedStep) => {
    const { also, ...rest } = s;
    return also?.length ? { ...rest, also } : rest;
  };
  return a.length === b.length && a.every((s, i) => isDeepStrictEqual(strip(s), strip(b[i]!)));
};

/** Lines that start with "#": notes in the editor's text, never read. */
export const withoutNotes = (text: string): string => text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");

/**
 * An edited view applied to a test, by code alone. `old` is the test as it was shown (the baseline every
 * guard compares with); `text` is the edited view. With `ctx.answer` the person's reply to the "weaker"
 * question. Pure.
 */
export function applyViewText(old: EditableTest, text: string, ctx: EditContext, o: { name?: string; planned?: boolean } = {}): ViewEdit {
  const none = (extra: Partial<ViewEdit>): ViewEdit => ({ ok: false, changed: false, steps: [], live: [], refusals: [], loosened: false, ...extra });
  const oldSteps = old.steps as SavedStep[];
  const read = readView(withoutNotes(text), oldSteps);
  if (!read.ok) return none({ refusals: read.refusals, refused: `${read.refusals.length} line${read.refusals.length === 1 ? "" : "s"} can't be read` });
  // What only the goal decides can't be edited here: the Goal and Site lines, and the outcome lines.
  const shown = readView(editableLines(old, { ...(o.name ? { name: o.name } : {}), ...(o.planned ? { planned: true } : {}) }).join("\n"), oldSteps);
  const field = (r: typeof read, key: string) => {
    const k = Object.keys(r.header.fields).find((f) => f.toLowerCase() === key);
    return k === undefined ? undefined : r.header.fields[k];
  };
  for (const key of ["goal", "site"]) {
    const now = field(read, key);
    const was = field(shown, key);
    if (now !== undefined && was !== undefined && squash(now) !== squash(was)) return none({ refused: `the ${key === "goal" ? "Goal" : "Site"} line can't be changed here: ${key === "goal" ? "run the test with the new goal (its outcomes are read again from the new words)" : "run it with --url"}` });
  }
  // Which step holds an outcome ("<- step 3", "<- NOT CHECKED") follows the steps; only the outcomes' own words are compared.
  const outcomeWords = (lines: readonly string[]) => lines.map((l) => squash(l.replace(/\s+<-.*$/, ""))).filter((l) => l !== squash(NOT_CHECKED_NOTE));
  if (!isDeepStrictEqual(outcomeWords(read.outcomes), outcomeWords(shown.outcomes))) return none({ refused: 'the "This test passes when" lines come from the Goal line and can\'t be edited: edit a step\'s "Passes when:" line, or run the test with a new goal' });

  const planned = stepsOfView(read, oldSteps);
  const steps: SavedStep[] = read.steps.map((r, i) => {
    const p = planned[i]!;
    const was = r.from !== undefined ? oldSteps[r.from] : undefined;
    const also = p.also?.length ? { also: p.also } : {};
    // A check-only step: nothing is done (its recorded actions, if it had any, are not replayed).
    if (p.assert) {
      const base = was && doKey(doWords(was)) === doKey(r.do) ? { title: was.title, intent: was.intent } : { title: p.title, intent: p.intent };
      return { ...base, check: p.check, ...also, actions: [], assert: true as const };
    }
    // The same Do words: everything it had stays (its recorded actions too); only its checks are the lines'.
    if (was && doKey(doWords(was)) === doKey(r.do) && !was.assert) {
      const { also: _a, check: _c, ...rest } = was;
      return { ...rest, check: p.check, ...also };
    }
    // Changed or new Do words: nothing recorded, done live against its checks.
    return { title: p.title, intent: p.intent, check: p.check, ...also };
  });
  const live = steps.flatMap((s, i) => (!s.assert && !s.actions ? [i] : []));
  const changed = !same(oldSteps, steps);
  if (!changed) return { ok: true, changed: false, steps: oldSteps.map((s) => ({ ...s })), live: oldSteps.flatMap((s, i) => (!s.assert && !s.actions ? [i] : [])), refusals: [], loosened: false };
  const asTest = (t: EditableTest, st: readonly SavedStep[]): SavedTest => ({ version: 1, goal: t.goal, url: t.url, steps: st as SavedStep[], savedAt: "", ...(t.goalCard ? { goalCard: t.goalCard } : {}) });
  const review = reviewEdit(asTest(old, oldSteps), asTest(old, steps), ctx);
  const loosened = review.ok && review.labels.includes(LOOSENED_LABEL);
  if (!review.ok) return { ok: false, changed, steps, live, refusals: [], loosened: false, review, ...(review.refused ? { refused: review.refused } : {}), ...(review.ask ? { ask: review.ask } : {}) };
  return { ok: true, changed, steps, live, refusals: [], loosened, review };
}

/** A saved test after a write-back, with what an edit adds to it. */
export type WrittenBack = SavedTest & { id: string; checksBy: "person"; checksHash: string; loosened?: true };

/**
 * An edited view written back into a saved test: the edit applied (applyViewText) and, when it may be used and
 * changed something, the test as it is to be saved. A step with nothing recorded makes it a draft (done live
 * next run, held as a first run is); it is the person's now (checksBy, checksHash, a stable id), so a re-plan
 * from the goal never goes over it. A loosened check, confirmed, is kept as a label. Pure (`id` makes the id).
 */
export function writeBack(old: SavedTest, text: string, ctx: EditContext, o: { name?: string; id?: () => string } = {}): { ok: true; changed: boolean; test: WrittenBack | SavedTest; edit: ViewEdit } | { ok: false; edit: ViewEdit; why: string } {
  const edit = applyViewText(old, text, ctx, o.name ? { name: o.name } : {});
  if (!edit.ok) return { ok: false, edit, why: edit.refused ?? edit.ask ?? "the edit can't be used" };
  if (!edit.changed) return { ok: true, changed: false, test: old, edit };
  const live = edit.live.length > 0;
  const { pendingFrom: _p, draft: _d, loosened: wasLoosened, ...rest } = old;
  const test: WrittenBack = {
    ...rest,
    steps: edit.steps,
    ...(live || old.draft ? { draft: true as const } : {}),
    id: old.id ?? (o.id ?? newTestId)(),
    checksBy: "person",
    checksHash: checksHash(edit.steps),
    ...(edit.loosened || wasLoosened ? { loosened: true as const } : {}),
  };
  return { ok: true, changed: true, test, edit };
}

/**
 * What a run's save carries for a plan the person edited at the Keep/Edit moment: the person's mark, and
 * `editedBy` (cache.ts writeSaved then skips its file guard) only when the plan they edited was the saved
 * test's own, so the edit guards already compared it with the file's checks. An edit of a new plan (--replan,
 * --no-cache) was compared only with that plan: its save must still not check less than the file. Pure.
 */
export function personSaveMark(o: { edited: boolean; fromFile: boolean; loosened: boolean }): { checksBy?: "person"; editedBy?: "person"; loosened?: true } {
  if (!o.edited) return {};
  return { checksBy: "person", ...(o.fromFile ? { editedBy: "person" as const } : {}), ...(o.loosened ? { loosened: true as const } : {}) };
}

/**
 * Why a plan handed back by the Keep/Edit moment can't be run, or undefined: the run's own last line of
 * defence (the guards ran where the edit was made). Every check must be one the saved-test reader reads, an
 * "and" check measured, the last step checking something, and a step that checks nothing followed by one that
 * does. Pure.
 */
export function editedPlanProblem(steps: readonly SavedStep[]): string | undefined {
  if (!steps.length) return "the edited plan has no steps";
  for (const [i, s] of steps.entries()) {
    if (typeof s.title !== "string" || typeof s.intent !== "string" || !checkFrom(s.check)) return `step ${i + 1} of the edited plan has a check that can't be read`;
    if ((s.also ?? []).some((c) => !checkFrom(c) || c.kind === "none" || c.kind === "judged")) return `step ${i + 1} of the edited plan has an "and" check that isn't measured`;
    if (s.check.kind === "none" && (i === steps.length - 1 || steps[i + 1]!.check.kind === "none")) return `step ${i + 1} of the edited plan checks nothing, and the step after it doesn't either`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Keep or edit, right after the planned view prints and before the first action.

/** The question asked at the planned view. */
export const KEEP_EDIT_PROMPT = "Enter = keep and run, e = edit, q = quit";

/** The notes at the top of the text the editor opens (lines starting with "#" are never read). */
export const EDITOR_NOTES = [
  "# Edit the Do: and Passes when: lines, then save and close the editor.",
  "# A changed Do line is done live this run; an unchanged one replays as recorded. \"Check:\" in place of \"Do:\" only checks.",
  "# A check that loosens what is checked needs the word \"weaker\". \"judged: <claim>\" asks an AI; anything else is measured.",
  "# The Goal, Site and \"This test passes when\" lines come from the goal and can't be edited here.",
];

/** How the Keep/Edit moment talks to the person: a line typed (undefined when the input closed), lines shown, the editor. */
export interface KeepEditIO {
  ask(question: string): Promise<string | undefined>;
  say(lines: readonly string[]): void;
  /** Opens the text in the person's editor and gives back what they saved (undefined: the editor failed or wasn't saved). */
  edit(text: string): Promise<string | undefined>;
}

/** What the person chose: keep (the plan as edited, when they edited it) or quit before anything is done. */
export type PlannedChoice = { choice: "keep"; plan?: SavedStep[]; loosened?: true } | { choice: "quit" };

/** The most answers asked for before the plan is kept as it stands (a stuck input never holds a run for ever). */
export const KEEP_EDIT_ROUNDS = 20;

/**
 * Keep or edit the planned view, before the first action. Only on a terminal (`interactive`): with --json,
 * in CI, in a pipe or a suite run it keeps the plan at once, never waiting and never touching `io`.
 * At a terminal: Enter keeps it and runs, q quits before anything is done, e opens the editor on the view;
 * what comes back is read (applyViewText, against the plan as first shown), the guards run, and the plan
 * the run then uses is the edited one. The new view is shown and the question asked again.
 */
export async function keepOrEditPlanned(test: EditableTest, o: { interactive: boolean; io?: KeepEditIO; show?: (t: EditableTest) => readonly string[]; name?: string }): Promise<PlannedChoice> {
  if (!o.interactive || !o.io) return { choice: "keep" };
  const io = o.io;
  const view = (t: EditableTest) => (o.show ? o.show(t) : editableLines(t, { planned: true, ...(o.name ? { name: o.name } : {}) }));
  let current: EditableTest = test;
  let edited: SavedStep[] | undefined;
  let loosened = false;
  /** The person's own text after an edit that couldn't be used: opened again as they left it. */
  let pending: string | undefined;
  const keep = (): PlannedChoice => ({ choice: "keep", ...(edited ? { plan: edited } : {}), ...(edited && loosened ? { loosened: true as const } : {}) });
  for (let round = 0; round < KEEP_EDIT_ROUNDS; round++) {
    const said = await io.ask(`${KEEP_EDIT_PROMPT} `);
    if (said === undefined) return keep();
    const a = said.trim().toLowerCase();
    if (a === "" || a === "k" || a === "keep") return keep();
    if (a === "q" || a === "quit") return { choice: "quit" };
    if (a !== "e" && a !== "edit") {
      io.say([`Press Enter to keep the plan and run, e to edit it, or q to quit.`]);
      continue;
    }
    const text = pending ?? [...EDITOR_NOTES, "", ...editableLines(current, { planned: true, ...(o.name ? { name: o.name } : {}) })].join("\n");
    const back = await io.edit(text);
    if (back === undefined) {
      io.say(["The editor didn't give the text back: the plan is as it was."]);
      continue;
    }
    const ctx: EditContext = { source: "editor", interactive: true };
    let r = applyViewText(test, back, ctx, { planned: true, ...(o.name ? { name: o.name } : {}) });
    if (r.ask) {
      io.say(r.ask.split("\n"));
      const answer = await io.ask("> ");
      r = applyViewText(test, back, { ...ctx, ...(answer !== undefined ? { answer } : {}) }, { planned: true, ...(o.name ? { name: o.name } : {}) });
      if (!r.ok) {
        io.say([`Not used: "weaker" wasn't typed, so the plan is as it was before this edit (e opens your text again).`]);
        pending = back;
        continue;
      }
    }
    if (!r.ok) {
      const lines = r.refusals.length
        ? r.refusals.flatMap((f) => [`Line ${f.line}: ${f.text ? `"${f.text}": ` : ""}${f.why}`, ...f.suggestions.map((s) => `    try: ${s}`)])
        : [`Not used: ${r.refused ?? "the edit can't be used"}`];
      io.say([...lines, "The plan is as it was before this edit (e opens your text again)."]);
      pending = back;
      continue;
    }
    pending = undefined;
    if (!r.changed) {
      io.say(["Nothing changed: the plan is as it was."]);
      continue;
    }
    edited = r.steps;
    loosened = r.loosened;
    current = { ...test, steps: r.steps };
    const done = r.live.length ? `step${r.live.length === 1 ? "" : "s"} ${r.live.map((i) => i + 1).join(", ")} done live this run` : "every step replays as recorded";
    io.say(["", `Edited: ${done}${loosened ? `; ${LOOSENED_LABEL}` : ""}.`, "", ...view(current), ""]);
  }
  return keep();
}
