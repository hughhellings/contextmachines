/**
 * Walls the tester won't go through, and what a step that met one may say. Two kinds:
 *
 * - A consent wall the tester only ever answers "no" (consent.ts). When its "no" couldn't be given and
 *   the wall stood over the step's press to the end, the check not holding says nothing about the site:
 *   BLOCKED, never FAIL.
 * - A route the site refused: the document a step's own press loaded answered 403 (forbidden) or 429/419
 *   (too many requests). The same press is never sent again; the actor is told once to reach the same
 *   content another way (the unfiltered list, its next pages, the site's own search), with the same check.
 *   A step that still ends on the refusal is BLOCKED, never FAIL, and never a pass.
 */
import type { Page, Response } from "playwright";
import { realPage } from "./applog.ts";

/** Statuses with which a site refuses a visit instead of answering it: 403, 429, and the 419 some send for 429. */
export const REFUSED_STATUS: ReadonlySet<number> = new Set([403, 419, 429]);

/** The longest a run waits on a site's Retry-After before its next action. */
export const RETRY_AFTER_CAP_MS = 10_000;

/**
 * How long a Retry-After header asks to wait, in milliseconds, held to RETRY_AFTER_CAP_MS: a number of
 * seconds, or a date. Nothing (0) when there is none or it can't be read. Pure.
 */
export function retryAfterMs(header: string | null | undefined, now = Date.now()): number {
  const v = (header ?? "").trim();
  if (!v) return 0;
  const ms = /^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v) - now;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, RETRY_AFTER_CAP_MS) : 0;
}

/** A document the site refused, as seen in the browser. */
export interface Refusal {
  url: string;
  status: number;
  /** When it was answered (Date.now()). */
  at: number;
  /** What its Retry-After asks, held to the cap. */
  waitMs: number;
}

/** The words for a refused status. */
export const refusedWords = (status: number) => (status === 403 ? "403 (forbidden)" : `${status} (too many requests)`);

/** What the actor is told, once, when its press loaded a document the site refused. */
export function refusedRouteProblem(status: number, label: string): string {
  return `The site refused the page that "${label.slice(0, 80)}" opened: it answered ${refusedWords(status)}. Don't press it again, reload, or go back and send the same thing again: the site will refuse it again. Reach the same content another way, once: the full list without that filter (and its next pages), or the site's own search. The step's check stays the same. Say stuck if there is no other way.`;
}

/** Why a press wasn't sent again: the site refused where it leads. */
export function samePressRefused(status: number): string {
  return `not sent again: the site refused where it leads (it answered ${refusedWords(status)}); reach the content another way, or say stuck`;
}

/**
 * Listens for the documents a tab's main frame loads, and notes those the site refuses: a navigation whose
 * answer is 403, 419 or 429. `since(t)`: the latest refusal answered at or after t that still stands: one the
 * page didn't get past by loading the same address again with an answer that isn't a refusal (a check that
 * answers 403, then reloads the page with 200). Nothing is ever retried here.
 */
export function watchRefusals(page: Page): { since(t: number): Refusal | undefined; stop(): void } {
  const real = realPage(page);
  const seen: Refusal[] = [];
  const on = (r: Response) => {
    try {
      const req = r.request();
      if (!req.isNavigationRequest() || r.frame() !== real.mainFrame()) return;
      // A redirect is on the way to the answer, not the answer.
      if (r.status() >= 300 && r.status() < 400) return;
      seen.push({ url: r.url(), status: r.status(), at: Date.now(), waitMs: REFUSED_STATUS.has(r.status()) ? retryAfterMs(r.headers()["retry-after"]) : 0 });
    } catch {
      // A frame gone mid-answer: nothing to note.
    }
  };
  real.on("response", on);
  return {
    since: (t) => standingRefusal(seen, t),
    stop: () => {
      real.off("response", on);
    },
  };
}

/**
 * Of a tab's main-frame answers in the order they came, the latest refusal at or after t that the page didn't
 * get past: no later answer for the same address (less its #part) that isn't a refusal. Pure.
 */
export function standingRefusal(answers: readonly Refusal[], t: number): Refusal | undefined {
  const at = (u: string) => u.replace(/#.*$/, "");
  for (let k = answers.length - 1; k >= 0; k--) {
    const r = answers[k]!;
    if (r.at < t) return undefined;
    if (!REFUSED_STATUS.has(r.status)) continue;
    if (answers.slice(k + 1).some((x) => at(x.url) === at(r.url) && !REFUSED_STATUS.has(x.status))) continue;
    return r;
  }
  return undefined;
}

/** A 419 page that says a form's session or token ran out: the page expired, which is no refusal of the route. */
export const expiredPage = (text: string) => /\b(?:page expired|session (?:has )?expired|csrf|token mismatch)\b/i.test(text);

/**
 * A goal that asks about a refusal itself ("check /admin says Access denied when signed out", "check the
 * link returns a 403", "check the page says Forbidden"): a refused page is then what it means to see, never
 * a route to go around. Pure.
 */
export function goalAboutRefusal(goal: string): boolean {
  return /\b(?:forbidden|access (?:is )?denied|denied|not allowed|no permission|permission|unauthori[sz]ed|refus\w*|block(?:s|ed|ing)?|rate[- ]limit\w*|too many requests|40[13]|429|419)\b/i.test(goal);
}

/** A press the actor tried, as the step records it ("Clicking on 'View Product' link"). */
const PRESS_LABEL = /^(?:Clicking|Double-clicking|Right-clicking|Long-pressing|Tapping|Selecting|Checking|Unchecking|Dragging|Hovering)\b/;
/** A try that didn't happen because something lay over the control. */
const COVERED = /\bcovered by\b/i;
/** Words that say what covered it was a consent, cookie or privacy layer. */
const CONSENT_COVER = /\b(cookies?|consent|privacy (choices|settings|preferences)|your data)\b/i;
/** The tester's own refusals of the wall's controls (act.ts reopensConsent, acceptsConsent): not tries of the step's press. */
const WALL_REFUSAL = /wasn't pressed: it (only opens the cookie choices again|says yes to the site's use of your data)/;

/**
 * A consent, cookie or privacy layer (one the tester only answers "no", and couldn't) stood over the step's
 * press from the start to the end: the step's first try of a press and its last were covered by one, and so
 * was every try of the control covered last. What covered it, or nothing. A step whose first press went
 * through did its own work before any layer came, so its check not holding stays the site's FAIL, whatever
 * a later, other press met. Tries that are the tester's own refusals of the wall's controls don't count as
 * presses. Pure.
 */
export function consentStoodInWay(subs: readonly { label: string; error?: string; blocked?: true }[]): string | undefined {
  const tries = subs.filter((s) => !s.blocked && PRESS_LABEL.test(s.label) && !(s.error && WALL_REFUSAL.test(s.error)));
  const covered = (s: { error?: string }) => Boolean(s.error && COVERED.test(s.error) && CONSENT_COVER.test(s.error));
  const last = tries.at(-1);
  if (!last || !covered(tries[0]!) || !covered(last)) return undefined;
  if (tries.some((s) => s.label === last.label && !covered(s))) return undefined;
  return last.error!.replace(/:\s*(?:use what is open|press Escape)[^]*$/i, "").slice(0, 160);
}

/** The step's reason when a consent wall it only answers "no" stood over its press to the end. */
export function consentBlockedReason(expected: string, cover: string): string {
  return `a consent wall the tester only answers "no" stood in the way: the step's press ${cover.replace(/^didn't \w+: /, "didn't happen: ")}, and the wall couldn't be answered "no" (the tester never says yes to one), so its check (${expected}) not holding says nothing about the site`;
}

/**
 * The key of a press, as a route: what was pressed (its role and name), and the page it was pressed on
 * (an Enter by the page alone). The same control on another page (a site search) is another route. Nothing
 * for what isn't a press. Pure.
 */
export function pressRouteKey(action: { type: string; key?: string }, target: { role?: string; name?: string } | undefined, url: string): string | undefined {
  const at = url.replace(/#.*$/, "");
  if ((action.type === "click" || action.type === "dblclick" || action.type === "long_press") && target?.role) return `press|${target.role}|${(target.name ?? "").replace(/\s+/g, " ").trim().toLowerCase()}|${at}`;
  if (action.type === "press" && action.key === "Enter") return `enter|${at}`;
  return undefined;
}
