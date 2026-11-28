/**
 * A saved test found by what it is, not what it is called. Every saved test has an id (cache.ts TEST_ID),
 * made when it is first written and kept on every replay, heal and edit. So:
 *
 *   - a test is found by its file, its name (the start of its file name) or its id;
 *   - renaming its file keeps the test: the same id, steps, actions and checks (renameSaved);
 *   - rewording its Goal (on the command line with --file, or in the file itself) keeps the test's steps,
 *     actions and checks, and reads only the goal card again from the new words (rewordGoal). The new card
 *     goes through the same guards as any edit (viewguard.ts reviewEdit): one that checks less needs the
 *     typed word "weaker", and is refused where no one can type it.
 *
 * Nothing here can raise a verdict: a reworded goal keeps every step check, and its goal-level checks are
 * read from its own new words.
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { findSaved, hasSaved, listSaved, newTestId, readSaved, testIdFrom, TEST_ID, type SavedTest } from "./cache.ts";
import { cardByCode, goalCardFrom } from "./goalspec.ts";
import type { GoalCard } from "./goalspec-types.ts";
import { reviewEdit, type EditContext, type EditReview, type EditSource } from "./viewguard.ts";

export { newTestId, TEST_ID, testIdFrom };

/** The id written in the saved test at `path`, or none (no file, one that can't be read, or one saved before ids). */
export function idAt(path: string): string | undefined {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? testIdFrom((data as Record<string, unknown>).id) : undefined;
  } catch {
    return undefined;
  }
}

/** Every saved test's file under `testsDir` with this id, in a steady order (two when a file was copied whole). */
export function findById(testsDir: string, id: string): string[] {
  if (!TEST_ID.test(id)) return [];
  return listSaved(testsDir).filter((f) => idAt(f) === id);
}

const shownPath = (f: string) => relative(process.cwd(), f) || f;

/**
 * The saved test a person named: its file (…json), its name (the start of its file name, a whole name
 * first) or its id. Never a guess: a name or an id that matches more than one test is refused.
 */
export function findTest(testsDir: string, ref: string): { path: string; by: "file" | "name" | "id" } | { error: string } {
  if (/\.json$/i.test(ref)) return hasSaved(ref) ? { path: resolve(ref), by: "file" } : { error: `There's no saved test at ${ref}.` };
  if (!/^[\w.-]+$/.test(ref)) return { error: `"${ref.slice(0, 60)}" isn't a saved test's name: give its file name (without .json), its file or its id.` };
  const found = findSaved(testsDir, ref);
  const exact = found.filter((f) => basename(f) === `${ref}.json`);
  const pick = exact.length === 1 ? exact : found;
  if (pick.length > 1) return { error: `"${ref}" matches ${pick.length} saved tests: ${pick.map(shownPath).join(", ")}. Name one.` };
  if (pick.length) return { path: resolve(pick[0]!), by: "name" };
  const byId = findById(testsDir, ref);
  if (byId.length > 1) return { error: `${byId.length} saved tests have the id ${ref} (a file copied whole?): ${byId.map(shownPath).join(", ")}. Name one by its file.` };
  if (byId.length) return { path: resolve(byId[0]!), by: "id" };
  return { error: `There's no saved test named "${ref}" in ${shownPath(testsDir)}.` };
}

/** A test's new name as a file name: letters, digits, dots, dashes and underscores; ".json" said or not. */
export function testNameFrom(name: string): string | undefined {
  const bare = name.trim().replace(/\.json$/i, "");
  return /^[\w-][\w.-]{0,79}$/.test(bare) ? bare : undefined;
}

/**
 * Renames a saved test's file, in its own folder: the test stays the same one, byte for byte, with its id
 * (one is added to a test saved before ids, so it is still found by it). Refused over another file, for a
 * file that isn't a saved test, or for a name that can't be a file's.
 */
export function renameSaved(path: string, name: string): { path: string; id: string } | { error: string } {
  const bare = testNameFrom(name);
  if (!bare) return { error: `"${name.slice(0, 60)}" can't be a test's name: use letters, digits, dots, dashes and underscores.` };
  try {
    readSaved(path);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  const to = join(dirname(resolve(path)), `${bare}.json`);
  if (to === resolve(path)) return { path: to, id: idAt(path) ?? "" };
  if (existsSync(to)) return { error: `There's already a saved test at ${shownPath(to)}: pick another name.` };
  const raw = readFileSync(path, "utf8");
  const data = JSON.parse(raw) as Record<string, unknown>;
  const id = testIdFrom(data.id) ?? newTestId();
  // Only the id is added (after "version", where writeSaved puts it); everything else stays as it was written.
  const text = testIdFrom(data.id) ? raw : `${JSON.stringify(Object.fromEntries([...Object.entries(data).slice(0, 1), ["id", id], ...Object.entries(data).slice(1).filter(([k]) => k !== "id")]), null, 2)}\n`;
  writeFileSync(to, text, { flag: "wx" });
  unlinkSync(path);
  return { path: to, id };
}

/** The test with its Goal line reworded: the same id, steps, actions and checks; the card is read again from the new words. */
export function rewordGoal(test: SavedTest, goal: string): SavedTest {
  const { goalCard: _card, goalCardRules: _rules, ...rest } = test;
  return { ...rest, goal };
}

/**
 * The goal the saved test at `path` had before its Goal line was reworded in the file itself (a git edit):
 * the goal it was last saved under (cache.ts writeSaved "goalSaved"), or for a file saved before that was
 * kept, the goal its card was read from. With that goal's card when the file kept one. None when the goal
 * is as it was saved, or the file says nothing to compare (an old file with no card).
 */
export function goalBeforeEdit(path: string): Pick<SavedTest, "goal" | "goalCard"> | undefined {
  let goal: unknown;
  let saved: unknown;
  let card: GoalCard | undefined;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    goal = data.goal;
    saved = data.goalSaved;
    card = goalCardFrom(data.goalCard);
  } catch {
    return undefined;
  }
  if (typeof goal !== "string") return undefined;
  const was = typeof saved === "string" && saved !== goal ? saved : card && card.goal !== goal ? card.goal : undefined;
  if (was === undefined) return undefined;
  return { goal: was, ...(card && card.goal === was ? { goalCard: card } : {}) };
}

/**
 * Whether a reworded goal, with the card read again from its words, may run and be saved: the same review
 * as every edit (viewguard.ts reviewEdit), with the steps unchanged so only the goal and its card are weighed.
 * A goal that drops a word of the old one (a quote, a number, an amount, a quantifier), an outcome, or a
 * goal-level check needs "weaker"; a card that doesn't hold its own goal's words is refused. Pure.
 *
 * Both sides are always weighed with a card: one not given (an old goal saved with no card, a new goal the
 * run will replay with none) is read by code from its own words, so an outcome count is never skipped.
 */
export function reviewReword(before: Pick<SavedTest, "goal" | "goalCard">, next: SavedTest, ctx: EditContext): EditReview {
  const { goalCard: now, goalCardRules: _rules, ...steps } = next;
  const host = now?.host ?? before.goalCard?.host ?? hostOf(next.url);
  const was = before.goalCard ?? cardByCode(before.goal, host);
  return reviewEdit({ ...steps, goal: before.goal, goalCard: was }, { ...next, goalCard: now ?? cardByCode(next.goal, host) }, ctx);
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

/**
 * The card a saved test whose Goal line was reworded in the file is replayed with where no AI reads its
 * words again (a suite run, the app): the one read by code from its new words. Its own card was for the old
 * words and is dropped (cache.ts readSaved), so without this it would run with none and measure no outcome.
 */
export const editedGoalCard = (saved: SavedTest): GoalCard => cardByCode(saved.goal, hostOf(saved.url));

/**
 * Why the saved test at `path` can't run as it is where no one can be asked (a suite run, CI, --json, the
 * app): its Goal line was reworded in the file to check less than the words it was saved under (a goal
 * word, an outcome, a goal-level check dropped), or undefined. The new words are weighed with the card the
 * run will use for them (editedGoalCard), never with none.
 */
export function editedGoalProblem(path: string, saved: SavedTest): string | undefined {
  const before = goalBeforeEdit(path);
  if (!before) return undefined;
  const review = reviewReword(before, { ...saved, goalCard: saved.goalCard ?? editedGoalCard(saved) }, { source: "git", interactive: false });
  return review.ok ? undefined : `its Goal line was reworded in the file: ${review.refused}. Run it once at a terminal (npx contextmachines test ${relative(process.cwd(), path) || path}) to confirm the new words`;
}

/** A reworded goal waiting for its review: the words (and card) it was saved under, and the test as kept. */
export type Reworded = Pick<SavedTest, "goal" | "goalCard"> & { source: EditSource; test: SavedTest };

/**
 * What `test "<goal>" --file <path>` runs: always that file's test, also under --no-cache or --replan (which
 * plan new steps for it, `saved` then none), so a reworded goal is always reviewed against the words it was
 * saved under (a Goal line already reworded by hand is weighed from before that edit) and keeps the test's
 * id. At its own address only: another one (`otherUrl`) would be another test, and is refused, never planned
 * afresh over this one. `url` is the run's address without secrets.
 */
export function fileRun(path: string, goal: string, url: string, noCache: boolean): { saved?: SavedTest; reworded?: Reworded } | { otherUrl: string } {
  const there = readSaved(path);
  if (there.url !== url) return { otherUrl: there.url };
  const was = goalBeforeEdit(path) ?? { goal: there.goal, ...(there.goalCard ? { goalCard: there.goalCard } : {}) };
  const kept = there.goal === goal ? there : rewordGoal(there, goal);
  return { ...(noCache ? {} : { saved: kept }), ...(was.goal !== goal ? { reworded: { ...was, source: there.goal === goal ? ("git" as const) : ("editor" as const), test: kept } } : {}) };
}
