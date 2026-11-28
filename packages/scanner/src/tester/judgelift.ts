/**
 * "The AI judge can only lower a verdict", with the guard "no judge, no pass where it was needed".
 *
 * Some runs pass only because an AI judge said "holds" (the goal judge over a last step whose check held
 * before it, a claim no step measured, a run where nothing measured worked, a save checked only by a box
 * the test ticked itself; or a judged check standing in for the goal's claim). run.ts names each such
 * place (judgeLift). This file says, from what was measured, when that "holds" may NOT stand in: then the
 * run is NOT SURE, never a pass. It never makes anything a pass, and never touches a FAIL. With no judge
 * (--measured-only, a replay) those runs are NOT SURE already: nothing here changes that.
 *
 * Decided from what the browser measured, never from the step's words (a step that pressed nothing is a look).
 * For the goal judge's "holds" (goalLevel), blocked when the only evidence beside it is:
 *   - a check that already held before the last step that did something, on a page that step's actions left
 *     exactly as it was (same address, same text): a dead action under a check that was already true (not on a
 *     look-only goal whose step only scrolled, hovered or waited: there, held before is what the look finds);
 *   - a check the step before "already finished", on a step that pressed nothing itself;
 *   - nothing done in the whole run worked, on a goal that asks for a change;
 *   - every try of the last step that tried something failed, under a check that proves little;
 *   - an echo: the page keeps the change only on screen (it sent nothing anywhere, the browser kept nothing
 *     new). A judged check's own new line after a press is labelled elsewhere (run.ts seenJudged).
 * For any judge's "holds" (a judged check too): a value the goal names (a price, a percentage, a decimal
 * number) that isn't on the end page at all ("6.12" shows as the head of a version "6.12.119"; money never so).
 * A strong fresh-load proof of the change (a new browser, the count rose) is a measure: then nothing is blocked.
 * Pure: no page, no AI.
 */
import { goalDoings } from "./intent.ts";
import type { WriteProof } from "./proof.ts";

/** What of a step this needs (a StepResult has it). */
export interface LiftStep {
  title: string;
  intent: string;
  verdict: string;
  weak?: string;
  check: { kind: string; text?: string };
  actions: readonly { label: string; error?: string; blocked?: true }[];
}

/** A step's weak note for a check that already held before the step's own actions (run.ts sets it so). */
const HELD_BEFORE_STEP = /^its check already held before the step\b/;
/** A step's weak note for a check an earlier step's press brought (run.ts finishedBy). */
const FINISHED_BEFORE = /^the step before already finished it\b/;
/** A wait is not doing anything. */
const WAIT = /^wait/i;
/** Actions that only look at the page as it is (act.ts labels): a scroll, a hover, a wait. */
const LOOK_ACT = /^(?:scroll|hover|wait)/i;
const CODES = "GBP|USD|EUR|JPY|INR|AUD|CAD|CHF";

const digits = (v: string) => v.replace(/[^\d.]/g, "").replace(/\.$/, "");

/**
 * The values a goal names that a page shows as written: money ("£20", "$4.99", "20 EUR"), a percentage
 * ("15%"), or a decimal number ("12.50", "3.12"). Plain whole numbers (counts) are left out: a page need
 * not write "10" to show ten rows. Values the run typed are left out too (a box holds them, not the page).
 */
export function namedValues(goal: string, typed: readonly string[] = []): string[] {
  const out = new Set<string>();
  const VALUE = new RegExp(`[£$€¥₹]\\s?\\d[\\d,]*(?:\\.\\d+)?|\\b\\d[\\d,]*(?:\\.\\d+)?\\s?(?:%|(?:${CODES})\\b)|\\b\\d+\\.\\d+\\b`, "g");
  for (const m of goal.matchAll(VALUE)) {
    const v = m[0].trim().replace(/,$/, "");
    if (!digits(v)) continue;
    if (typed.some((t) => t.includes(v) || digits(t) === digits(v))) continue;
    out.add(v);
  }
  return [...out];
}

/** Whether the page's text shows the value as written: "£20" is "£20", "£ 20" or "£20.00", never "£200" or "£2,020". */
export function showsValue(text: string, value: string): boolean {
  const sym = /^[£$€¥₹]/.exec(value)?.[0];
  const tail = new RegExp(`(?:%|${CODES})$`, "i").exec(value)?.[0];
  const num = digits(value.replace(/,/g, ""));
  if (!num) return true;
  const [int, frac] = num.split(".") as [string, string | undefined];
  // Thousands may be written with a comma; whole money may carry ".00".
  const intRe = int.replace(/\B(?=(\d{3})+$)/g, ",?");
  const body = frac !== undefined ? `${intRe}[.,]${frac}0*` : `${intRe}(?:[.,]0+)?`;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\d.,])${sym ? `${esc(sym)}\\s?` : ""}${body}${tail ? `\\s?${esc(tail)}` : ""}(?![\\d]|[.,]\\d)`, "i");
  const flat = text.replace(/\s+/g, " ");
  if (re.test(flat)) return true;
  // A plain decimal with no currency or unit ("6.12") may head a dotted version on the page ("6.12.119", two or
  // more dot groups): that series is "6.12". Never money or a unit ("£20" is not "£20.50"), never a longer number
  // ("6.125", "6.120.1"), never a date written with dots ("6.12.2024").
  if (sym || tail || frac === undefined || !/^\d+$/.test(int)) return false;
  return new RegExp(String.raw`(?<![\d.,])${int}\.${frac}(?=(?:\.\d+)+(?!\d|[.,]\d))(?!\.\d{4}(?!\d|[.,]\d))`).test(flat);
}

/**
 * The part of a goal that asks for something to be done, before the claim it asks to check ("Archive the
 * message and check it says archived" -> "Archive the message"). A claim's own words ("every row is marked",
 * "offers an edit link") describe the page, not a change the run must make. No check word: the whole goal.
 */
export function doingPart(goal: string): string {
  const m = /\b(?:and\s+)?(?:then\s+)?(?:check|verify|confirm|make\s+sure|ensure|see)\b/i.exec(goal);
  return m ? goal.slice(0, m.index) : goal;
}

/**
 * Why the judge's "holds" may not stand in for a measure on this run, or undefined when it may (as today).
 * `goalLevel`: the goal judge's "holds" is what is needed (run.ts judgeLift), so an echo-only change blocks too.
 */
export function judgeLiftBlocked(
  steps: readonly LiftStep[],
  o: {
    proof?: WriteProof;
    goal?: string;
    endText?: string;
    typed?: readonly string[];
    goalLevel?: boolean;
    /** The goal asks for something to be made or changed (intent.ts goalAsks of doingPart(goal)). */
    changes?: boolean;
    /** Measured: the step's actions left the page as it was (same address, same text). */
    unchanged?: (s: LiftStep) => boolean;
  },
): string | undefined {
  if (o.proof?.status === "held" && o.proof.strength === "strong") return undefined;
  if (o.goalLevel) {
    const tried = (s: LiftStep) => s.actions.filter((a) => !a.blocked && !WAIT.test(a.label));
    const worked = (s: LiftStep) => tried(s).filter((a) => !a.error);
    const last = steps.at(-1);
    if (last && !worked(last).length && last.weak && FINISHED_BEFORE.test(last.weak)) return `the step "${last.title}" pressed nothing itself, and its check only holds because of what a step before brought`;
    if (o.changes && steps.every((s) => !worked(s).length)) return "the goal asks for a change, and nothing done in the run worked";
    const lastTried = [...steps].reverse().find((s) => tried(s).length);
    if (lastTried && !worked(lastTried).length && lastTried.weak) {
      const t = tried(lastTried).at(-1)!;
      return `nothing the step "${lastTried.title}" tried worked (${t.label}: ${t.error}), and its check proves little`;
    }
    const lastWorked = [...steps].reverse().find((s) => worked(s).length);
    // A goal that only looks ("Read the symptoms section and check it says…": no clause asks to do anything, no
    // change asked) and a step that only looked (scrolled, hovered, waited): the check holding before it, on a page
    // it left as it was, is what a look finds, not a dead action. A step that pressed or went somewhere keeps the block.
    const lookOnly = (s: LiftStep) => Boolean(o.goal) && !o.changes && !goalDoings(o.goal!).length && worked(s).every((a) => LOOK_ACT.test(a.label));
    if (lastWorked?.weak && HELD_BEFORE_STEP.test(lastWorked.weak) && o.unchanged?.(lastWorked) && !lookOnly(lastWorked)) return `the step "${lastWorked.title}"'s check already held before it, and what it did left the page as it was, so it shows nothing the step did`;
    if (o.proof?.pageOnly) return "the page keeps the change only on screen (it sent nothing anywhere and the browser kept nothing new), so nothing measured shows it was made";
  }
  if (o.goal && o.endText !== undefined) {
    const missing = namedValues(o.goal, o.typed).filter((v) => !showsValue(o.endText!, v));
    if (missing.length) return `the goal names ${missing.map((v) => `"${v}"`).join(", ")}, and the page the test ended on doesn't show ${missing.length === 1 ? "it" : "them"} anywhere`;
  }
  return undefined;
}
