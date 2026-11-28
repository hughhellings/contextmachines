/**
 * Two steadying rules for steps that used to pass in one run and miss in the next, on any site.
 *
 * 1. Scroll until it shows ("scroll until visible"): a step whose measured check
 *    names words (a text check, or an element's name) that the actor keeps scrolling down for, one screen
 *    at a time, has the browser go on scrolling for those words (a scroll_to), waiting at the end for more
 *    to load. An endless feed many screens long no longer runs out of the step's budget a screen at a
 *    time. Nothing is pressed; the check is still measured as ever, so it can't make a pass more likely.
 *
 * 2. A check that held only where the step began: a step whose check already held before it, that its
 *    own action took away (the tab it opened doesn't show it), and that holds again only after the actor
 *    went back, measured the start page, not what the step opened. A "done" said there is sent back once,
 *    so the step is decided on the page it is about. Said done there again, after a press the step itself
 *    names (no wrong turn) and that doesn't itself go back, what that press opened was measured and didn't show the check: FAIL, with what
 *    was found there. After a press the step doesn't name, the done is taken as before. It never makes a pass.
 */
import type { Check } from "./types.ts";

/** The words a measured check looks for on the page, when it has any worth scrolling for. */
export function checkWords(check: Check): string | undefined {
  const words = check.kind === "text_visible" ? check.text : check.kind === "element_visible" ? check.name : "";
  const w = (words ?? "").replace(/\s+/g, " ").trim();
  return w.length >= 2 && /[\p{L}\p{N}]/u.test(w) ? w : undefined;
}

/**
 * The words to scroll for instead of one more plain scroll down: only when the actor asked a plain scroll
 * down, the last thing it did in this step was a scroll down too (it is going a screen at a time), and the
 * step's check names words and doesn't hold now. Undefined: the scroll goes as asked.
 */
export function seekInsteadOfScroll(action: { type: string; direction?: string }, check: Check, done: readonly { type: string; direction?: string }[], holdsNow: boolean): string | undefined {
  if (holdsNow || action.type !== "scroll" || action.direction === "up") return undefined;
  const last = done.at(-1);
  if (!last || last.type !== "scroll" || last.direction === "up") return undefined;
  return checkWords(check);
}

/** What the actor is told when it said done on the page the step began on, after the step's own action took the check away. */
export function backProblem(check: string, lostAfter: string, found: string): string {
  return `You said done, but this step's check (${check}) already held when the step began, stopped holding after '${lostAfter}' (found: ${found.slice(0, 200)}), and holds again only after you went on from there: a check that holds where the step began proves nothing the step did. If what this step is about is where '${lostAfter}' led, go back there and say done if it shows what the step needs, or stuck if it doesn't. If '${lostAfter}' was a wrong turn and you are now on the view the step is about (not just the one it began on), say done again.`;
}

/** How long a check that held before the step must stay gone after one of its actions to count as taken away (not a re-draw). */
export const LOST_CONFIRM_MS = 1200;

/** An action that only moves what is on screen (a scroll, a hover, a scrolling key): it opens no other view. */
export function movesOnly(done: { type: string; key?: string }, scrollKeys: ReadonlySet<string>): boolean {
  return done.type === "scroll" || done.type === "scroll_to" || done.type === "hover" || done.type === "wait" || (done.type === "press" && typeof done.key === "string" && scrollKeys.has(done.key));
}

/**
 * Said done again on the start page after being sent back: when the press that took the check away is the
 * step's own (its title or intent names that control, so it was no wrong turn), what the step opened was
 * measured and didn't show the check, for a while: that measure is the step's verdict, FAIL, with what was
 * found there. A press the step doesn't name may have been a wrong turn: then the done is taken as before.
 */
export function ownPressLost(pressed: string | undefined, step: { title: string; intent: string }, named: (label: string, words: string) => boolean): boolean {
  const words = `${step.title} ${step.intent}`;
  // A step that itself goes back (open the picker, then go back to the form): its return is no wrong turn.
  if (BACK_WORDS.test(words)) return false;
  return !!pressed && pressed.trim().length > 0 && named(pressed, words);
}

/** Words of a step that asks to come back from what it opened: then the start page is where it is decided. */
export const BACK_WORDS = /\b(go(es|ing)?\s+back|come(s)?\s+back|back\s+to|return(s|ing)?|switch(es)?\s+back|close[sd]?|dismiss(es|ed)?|exit(s)?|leave[s]?)\b/i;

/** The FAIL of a step whose own press took its check away and that holds again only where the step began. */
export function lostReason(check: string, lostAfter: string): string {
  return `the check didn't hold on what the step opened: ${check}, gone after '${lostAfter}' (the step's own press) and back only after going back to where the step began, which proves nothing`;
}

/** What a view showed, to tell whether the actor is back on the one a step began on: its address and lines of words. */
export interface ViewPrint {
  url: string;
  lines: string[];
}

/** The address (without its #part) and the first 400 lines of words the page shows now. Undefined if it can't be read. */
export async function viewOf(page: { url(): string; evaluate<R>(fn: () => R): Promise<R> }): Promise<ViewPrint | undefined> {
  try {
    const lines = await page.evaluate(() => (document.body?.innerText ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length > 0).slice(0, 400));
    return { url: page.url().replace(/#.*$/, ""), lines };
  } catch {
    return undefined;
  }
}

/**
 * The same view as before: the same address and nearly the same lines (85% of the distinct lines shared, so a
 * clock or a counter that changed doesn't matter). Anything unread is never the same view: the rule then
 * stays out of it, and the step is decided as before.
 */
export function sameView(a: ViewPrint | undefined, b: ViewPrint | undefined): boolean {
  if (!a || !b || a.url !== b.url) return false;
  const x = new Set(a.lines);
  const y = new Set(b.lines);
  if (!x.size && !y.size) return true;
  let both = 0;
  for (const l of x) if (y.has(l)) both++;
  return both / (x.size + y.size - both) >= 0.85;
}
