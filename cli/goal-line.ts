/**
 * The goal's plain line for a run (packages/scanner/src/tester/goalline.ts): a new typed goal read once into one plain
 * line, shown as "I read this as: …", saved with the test, and run from then on. It decides no verdict here.
 * Where the reading comes from, first that fits:
 *   1. none at all, the goal runs as typed with no AI: --as-written, no AI, a goal with a {name} or a password in it,
 *      one code reads as a task, or one already in a plain shape;
 *   2. a saved test of these exact words (an old one, or one run as written): the goal as typed;
 *   3. a saved test made from these words (spaces aside, any of its wordings) on this host: its line, with no AI;
 *   4. the line cache (<out>/.goal-lines.json, git-ignored), by the typed words and the line rules: a line, or
 *      a refusal, so the same words never read two ways;
 *   5. one small ask of the AI, then the guard (lineProblem): a line it accepts, else the goal as typed.
 * A replay never comes here: it runs the saved test's own goal, which already is the line.
 *
 * A guide's run (guide: its goal, "how to" taken off) is read for its visible end instead (goalline.ts guideLine): the
 * same --as-written, {name} and sign-in rules, never a goal that changes something or already says what to check,
 * then its own cache entry, then one small ask of the AI and the guard (guideEndProblem). Its title keeps the
 * person's own words; the planner and the checks get the line. A guide that asks for a fact (guideAsksFact: a price,
 * whether something supports something) is read as a test's goal is, since its end is the fact, not a page.
 */
import { join } from "node:path";
import { hasSaved, readSaved, savedByTyped, savedPathFor } from "../packages/scanner/src/tester/cache.ts";
import { cachedGuideLine, cachedLine, cacheGuideLine, cacheLine, GOAL_LINE_SCHEMA, GOAL_LINE_SYSTEM, GUIDE_LINE_SCHEMA, GUIDE_LINE_SYSTEM, guideAsksFact, guideLineFrom, guideNotRead, LINE_RULES_VERSION, lineFrom, lineProblem, lineQuestion, standardAlready, taskByCode, type CachedLine, type GoalLine, type GuideLine } from "../packages/scanner/src/tester/goalline.ts";
import { placeholderNames } from "../packages/scanner/src/tester/placeholders.ts";
import { goalCredentials, wrongPasswordGoal } from "../packages/scanner/src/tester/testcreds.ts";
import type { Ai } from "./ai.ts";
import { ignoreInOut, parseJson } from "./goal-card.ts";

export const LINE_CACHE = ".goal-lines.json";

/** The line cache's file in the output folder. */
export const lineCacheFor = (outDir: string) => join(outDir, LINE_CACHE);

/** The output folder's .gitignore leaves the line cache out (only adds a line). */
export const ignoreLineCache = (outDir: string) => ignoreInOut(outDir, LINE_CACHE);

/** Where a line came from: the AI just now, the line cache, or the saved test made from these words. */
export type LineSource = "ai" | "cached" | "saved";

/** How a run reads its goal: `goal` is what runs and is saved; `read` says how, when the AI was or had been asked. */
export interface GoalRead {
  goal: string;
  read?: ((GoalLine | GuideLine) & { from: LineSource }) | { asTyped: true; why: string };
}

/** The words that say a line was read: "I read this as: Find me Tate McRae's latest song." */
export const lineShown = (line: string) => `I read this as: ${line}`;

/** The same words, case and end punctuation aside: a line that only adds a capital or a "?" isn't shown. Pure. */
export const sameWords = (a: string, b: string) => {
  const plain = (s: string) => s.toLowerCase().replace(/[\s.?!]+$/, "").replace(/\s+/g, " ").trim();
  return plain(a) === plain(b);
};

/** The line to show for a reading, only when it differs from what was typed (D8). Pure. */
export function lineToShow(typed: string, r: GoalRead): string | undefined {
  return r.read && "line" in r.read && !sameWords(typed, r.read.line) ? lineShown(r.read.line) : undefined;
}

/**
 * The result.json and --json fields for a reading, masked like every other word of a result: typedGoal when the goal
 * run differs from it (sameWords, as the terminal shows it), and readAs. Pure.
 */
export function readAsJson(typed: string, r: GoalRead, mask: (s: string) => string): { typedGoal?: string; readAs?: GoalRead["read"] } {
  if (!r.read) return {};
  const readAs = "line" in r.read ? { ...r.read, line: mask(r.read.line), ...("page" in r.read ? { page: mask(r.read.page) } : {}) } : { ...r.read, why: mask(r.read.why) };
  return { ...(!sameWords(typed, r.goal) ? { typedGoal: mask(typed) } : {}), readAs };
}

/** Why the goal is never asked about, or nothing: it runs as typed, with no AI. Pure. */
export function notRead(typed: string): string | undefined {
  const own = ownWords(typed);
  if (own) return own;
  if (taskByCode(typed)) return "it is a task";
  if (standardAlready(typed)) return "it is already a plain line";
  return undefined;
}

/** Why a guide's goal is never asked about, or nothing: it runs as typed, with no AI (guideNotRead). Pure. */
export const notReadForGuide = (goal: string): string | undefined => ownWords(goal) ?? guideNotRead(goal);

/** Words only the person's own words may carry: a {name}, or a sign-in. Why, or nothing. Pure. */
function ownWords(typed: string): string | undefined {
  if (placeholderNames(typed).length) return "it has a {name} in it";
  const creds = goalCredentials(typed);
  if (creds.password || creds.username || wrongPasswordGoal(typed) || /\bpass(?:word|wd|code)\b/i.test(typed)) return "it signs in";
  return undefined;
}

/** The AI's one ask for a line: the goal alone, fenced, on the smaller model where there is one. */
export const lineAsk = async (ai: Pick<Ai, "ask" | "light">, typed: string): Promise<unknown> => parseJson((await (ai.light ?? ai).ask(GOAL_LINE_SYSTEM, lineQuestion(typed), GOAL_LINE_SCHEMA)).text);

/**
 * How this run reads a typed goal (see the top of this file). `asWritten`: --as-written; `cacheFile`: undefined to
 * neither read nor write a cache.
 */
export async function goalLineFor(o: { typed: string; url: string; ai?: Pick<Ai, "ask" | "light">; asWritten?: boolean; testsDir: string; identity?: string; cacheFile?: string; guide?: boolean }): Promise<GoalRead> {
  // A guide that asks for a fact ends on the fact, not a page (guideAsksFact): it is read the test's way, a question
  // line whose answer must be read, or runs as typed.
  if (o.guide && !guideAsksFact(o.typed)) return guideLineFor(o);
  const typed = o.typed.trim();
  if (o.asWritten || notRead(typed)) return { goal: typed };
  // A test saved under these exact words (before lines, or run as written): run as it always was.
  const own = savedPathFor(o.testsDir, typed, o.url, o.identity);
  try {
    if (hasSaved(own) && readSaved(own).goal === typed) return { goal: typed };
  } catch {
    // a file that can't be read is no reading
  }
  // A test made from these words, spaces aside: its line, checked again by the guard under these rules.
  const made = savedByTyped(o.testsDir, typed, o.url, o.identity);
  const madeKind = made?.lineRules === LINE_RULES_VERSION ? standardAlready(made.goal) : undefined;
  if (made && madeKind && !lineProblem(typed, made.goal, madeKind)) return { goal: made.goal, read: { line: made.goal, kind: madeKind, from: "saved" } };
  const kept = o.cacheFile ? cachedLine(o.cacheFile, typed) : undefined;
  if (kept) return "line" in kept ? { goal: kept.line, read: { ...kept, from: "cached" } } : { goal: typed, read: kept };
  if (!o.ai) return { goal: typed };
  let answer: unknown;
  try {
    answer = await lineAsk(o.ai, typed);
  } catch {
    // An AI that can't answer: the goal runs as typed, and the next run may ask again.
    return { goal: typed };
  }
  const read = lineFrom(answer);
  const why = read ? lineProblem(typed, read.line, read.kind) : "the AI's answer wasn't a line";
  const reading: CachedLine = !why && read && read.kind !== "task" ? { line: read.line, kind: read.kind } : { asTyped: true, why: why ?? "" };
  if (o.cacheFile) {
    try {
      cacheLine(o.cacheFile, typed, reading);
    } catch {
      // the cache is only for reuse
    }
  }
  return "line" in reading ? { goal: reading.line, read: { ...reading, from: "ai" } } : { goal: typed, read: reading };
}

/** The AI's one ask for a guide's end: the goal alone, fenced, on the smaller model where there is one. */
export const guideAsk = async (ai: Pick<Ai, "ask" | "light">, goal: string): Promise<unknown> => parseJson((await (ai.light ?? ai).ask(GUIDE_LINE_SYSTEM, lineQuestion(goal), GUIDE_LINE_SCHEMA)).text);

/** How a guide's run reads its goal (see the top of this file): its line with a visible end, or the goal as typed. */
async function guideLineFor(o: { typed: string; ai?: Pick<Ai, "ask" | "light">; asWritten?: boolean; cacheFile?: string }): Promise<GoalRead> {
  const goal = o.typed.trim();
  if (o.asWritten || notReadForGuide(goal)) return { goal };
  const kept = o.cacheFile ? cachedGuideLine(o.cacheFile, goal) : undefined;
  if (kept) return "line" in kept ? { goal: kept.line, read: { ...kept, from: "cached" } } : { goal, read: kept };
  if (!o.ai) return { goal };
  let answer: unknown;
  try {
    answer = await guideAsk(o.ai, goal);
  } catch {
    // An AI that can't answer: the goal runs as typed, and the next run may ask again.
    return { goal };
  }
  const reading = guideLineFrom(goal, answer);
  if (o.cacheFile) {
    try {
      cacheGuideLine(o.cacheFile, goal, reading);
    } catch {
      // the cache is only for reuse
    }
  }
  return "line" in reading ? { goal: reading.line, read: { ...reading, from: "ai" } } : { goal, read: reading };
}
