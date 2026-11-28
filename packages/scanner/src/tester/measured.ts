/**
 * Plan checks made to measure what the goal really asks, never easier (pure: no page, no AI):
 *
 * - "Into view" (markInView): a goal or step that brings something into view ("scroll until the
 *   footnote is in view") is passed only by its words or element inside the window after the step,
 *   as an IntersectionObserver sees it. Text far down a long page is "visible" to the DOM without
 *   any scrolling, so a plain visible check held before the step and passed a step that never scrolled.
 * - A sign-in step (signInMeasured): a step that types the account's password and is checked only by
 *   the address ("dashboard") or some words is checked as signed in instead, with that same address
 *   or those words: no password or code field shows, nothing says "wrong password" or "check your
 *   email". An address can hold "dashboard" while still on the sign-in page (/login?next=/dashboard).
 *   Never for a goal about a sign-in meant to fail, nor a step before a code is typed.
 */
import { isPasswordName, placeholderNames, splitName } from "./placeholders.ts";
import { NOT_SIGNED_IN } from "./check.ts";
import { NOT_SIGNING_IN, type Check, type PlannedStep } from "./types.ts";
import { markOnly } from "./count-items.ts";

/** Words that bring something into view: "into view", "in view", "within view", "in the viewport". */
export const INTO_VIEW = /\b(?:into|in|within) (?:the )?(?:view|viewport)\b/i;
/** Words about being out of view: never made into an in-view check. */
const OUT_OF_VIEW = /\b(?:out of (?:the )?view|(?:not|no longer|isn't|is not|aren't|are not) (?:\w+ )?(?:in|into|within) (?:the )?view)\b/i;
/** "Scroll down to the Footnote", "scroll until …": a step that scrolls to something. */
const SCROLLS_TO = /\bscroll(?:s|ed|ing)?\b[^.;]*?\b(?:to|until|till|into)\b/i;

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

type Seen = Extract<Check, { kind: "text_visible" | "element_visible" }>;
const seenCheck = (c: Check): c is Seen => c.kind === "text_visible" || c.kind === "element_visible";
const checkWords = (c: Seen) => norm(c.kind === "text_visible" ? c.text : c.name);

/** Whether a step's own words bring its check's words into view. */
function stepBringsIntoView(s: PlannedStep): boolean {
  if (!seenCheck(s.check) || OUT_OF_VIEW.test(s.intent) || OUT_OF_VIEW.test(s.title)) return false;
  const words = `${s.title} ${s.intent}`;
  if (INTO_VIEW.test(words)) return true;
  // A step that scrolls to the very thing its check names.
  const w = checkWords(s.check);
  return SCROLLS_TO.test(words) && w.length >= 3 && norm(words).includes(w);
}

/**
 * Steps whose visible check must hold inside the window (inView): each step whose own words bring
 * something into view, or, when only the goal says so, the last step with a visible check. Only adds
 * the rule (a check made harder, never easier); a plan with nothing about view comes back as it was.
 */
export function markInView<T extends PlannedStep>(steps: readonly T[], goal: string): T[] {
  const out = steps.map((s) => (stepBringsIntoView(s) && !(s.check as { inView?: boolean }).inView ? { ...s, check: { ...s.check, inView: true } } : s));
  const marked = out.some((s) => (s.check as { inView?: boolean }).inView);
  if (!marked && INTO_VIEW.test(goal) && !OUT_OF_VIEW.test(goal)) {
    for (let i = out.length - 1; i >= 0; i--) {
      if (!seenCheck(out[i]!.check)) continue;
      out[i] = { ...out[i]!, check: { ...out[i]!.check, inView: true } };
      break;
    }
  }
  return out;
}

/** A code, one-time pass or second factor's placeholder: "{otp}", "{admin.code}". */
const isCodeName = (name: string) => /^(?:otp|code|totp|mfa|2fa|one[-_]?time[-_]?code|verification[-_]?code)$/i.test(splitName(name).field);

/**
 * A step that types the account's password and is checked only by the address or some words: that
 * check becomes signed_in with the same address or words (a stricter check, never an easier one).
 * Left as it is when the goal is a sign-in meant to fail or about signing out, when the words checked
 * are a sign-in error, or when a later step types a code (the sign-in isn't finished yet).
 */
export function signInMeasured<T extends PlannedStep>(steps: readonly T[], goal: string): T[] {
  if (NOT_SIGNING_IN.test(goal)) return [...steps];
  return steps.map((s, i) => {
    if (NOT_SIGNING_IN.test(s.intent) || NOT_SIGNING_IN.test(s.title)) return s;
    if (!placeholderNames(s.intent).some(isPasswordName)) return s;
    if (steps.slice(i + 1).some((t) => placeholderNames(t.intent).some(isCodeName))) return s;
    const c = s.check;
    if (c.kind === "url_contains" && c.text.trim()) return { ...s, check: { kind: "signed_in", url: c.text } };
    if (c.kind === "text_visible" && c.text.trim() && !NOT_SIGNED_IN.test(c.text)) return { ...s, check: { kind: "signed_in", text: c.text } };
    if (c.kind === "password_gone") return { ...s, check: { kind: "signed_in" } };
    return s;
  });
}

/** The rules, as the run applies them to its plan (an item count that says only: count-items.ts markOnly). */
export function measuredPlanChecks<T extends PlannedStep>(steps: readonly T[], goal: string): T[] {
  return markOnly(markInView(signInMeasured(steps, goal), goal), goal);
}

/**
 * Runs in the page: whether these words show inside the window now (some part of the innermost
 * element holding them, shown, not hidden from assistive tech, not a form field's value). Self-contained.
 */
export function textInView(arg: string | { text: string; source?: string; flags?: string }): boolean {
  const { text, source, flags } = typeof arg === "string" ? { text: arg, source: undefined, flags: undefined } : arg;
  const want = text.replace(/\s+/g, " ").trim().toLowerCase();
  if (!want) return false;
  // With a pattern (fold.ts wordsSource, made outside), the words must stand whole: "MIT" is never in "Submit".
  const re = source ? new RegExp(source, flags ?? "iu") : undefined;
  const holds = (t: string) => (re ? re.test(t) : t.includes(want));
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const said = (el: Element) => ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el.closest("script,style,template,noscript,textarea,select,[aria-hidden=true],[hidden],[inert]")) continue;
    if (!holds(said(el))) continue;
    // The innermost element with those words: none of its children holds them all.
    if (Array.from(el.children).some((c) => holds(said(c)))) continue;
    const st = getComputedStyle(el);
    if (st.visibility !== "visible" || st.display === "none" || Number(st.opacity) === 0) continue;
    for (const r of Array.from(el.getClientRects())) {
      if (r.width < 1 || r.height < 1) continue;
      if (r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw) return true;
    }
  }
  return false;
}
