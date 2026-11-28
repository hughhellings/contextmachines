/**
 * Done early: the planner split one piece of work over two steps, and the earlier one did all of it ("Type Ala
 * in State" typed and chose Alabama; "Choose Alabama from list" had nothing left to do). The later step's own
 * actions then show nothing, though its check came to hold because of this run's own doing.
 *
 * The rule: steps k..i are judged as the one step they would have been, with the same shortfall, the same echo
 * label and the same weak labels. The split adds no proof and loses none. Only measured checks count, held
 * neither when the test began nor before step k, held right after step k and all the way to step i, with step
 * k's own doing on what the check reads. Pure: the browser gives what it measured (atStart, firstHeld,
 * heldBefore). It only ever lifts a step's "nothing was typed", never a FAIL, and never a save tried and failed.
 */
import { CHOOSING, gives, intentShortfall, sends, typedLeft, type IntentNeeds } from "./intent.ts";
import { OWN_STATE_WEAK, SETTABLE_STATES, typedIsOwn } from "./run.ts";
import type { Verified } from "./check.ts";
import type { CachedAction, Check, StepVerdict } from "./types.ts";

/** Checks the browser measures on the page itself: a judged claim, an address, a session, a file or a video never count. */
export const DONE_EARLY_KINDS: ReadonlySet<Check["kind"]> = new Set(["text_visible", "element_visible", "element_state", "field_value", "title_contains", "text_formatted"]);

/** The label a check on words the test typed itself carries (as passedEnd says it). */
export const ECHO_WEAK = "the test typed its check's words itself, so it proves little";

/** What an earlier step of the run did, as recorded at its end. `done`: its actions that worked, saves named as shown. */
export interface StepDid {
  done: readonly CachedAction[];
  verdict: StepVerdict;
  /** Its pass proves little (held before, typed its own words, saved by itself…): carried, never lifted. */
  weak?: string;
  /** An AI judged its check, not the browser: no measured standing to lend. */
  judged?: boolean;
  /** Its own check, as planned: a later step's check it holds (or holds inside it) was this step's to bring. */
  check?: Check;
  /** Its own press brought a new block on the page saying it was done: a save's own proof (as a step's own-state label exempts). */
  doneShown?: boolean;
}

const nameOf = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The control an action was done on, when it names one. */
function targetOf(a: CachedAction): { role: string; name: string } | undefined {
  if ("target" in a && a.target) return a.target;
  if (a.type === "type" && a.into) return a.into;
  return undefined;
}

/**
 * Whether step k's own doing is on what the check reads: for a control's value or state, an action on that very
 * control (its role and name); for words on the page, something given, pressed or chosen (never only a wait, a
 * scroll, a hover or a look). A value the site set by itself while the step typed elsewhere never counts.
 */
export function touchedBy(check: Check, done: readonly CachedAction[]): boolean {
  if (check.kind === "field_value" || check.kind === "element_state") {
    const role = check.role.toLowerCase();
    const name = nameOf(check.name);
    return done.some((a) => {
      // Only doing on it counts: a wait, a hover, a scroll or a download changes no control's value or state.
      if (a.type === "wait" || a.type === "hover" || a.type === "scroll" || a.type === "scroll_to" || a.type === "download") return false;
      const t = targetOf(a);
      return Boolean(t) && t!.role.toLowerCase() === role && (name === "" || nameOf(t!.name) === name);
    });
  }
  return done.some((a) => gives(a) || sends(a) || a.type === "rightclick" || a.type === "drag" || a.type === "drag_at" || (a.type === "click_at" && a.press !== "hover"));
}

/**
 * A later step's firstHeld after step `i` ended, from one read of its check (`v`, undefined when the read threw).
 * It held after a passed step, first: `i`. A read that tells nothing (unsure, or verify's "it couldn't be measured"
 * when the page was navigating), a step that didn't pass, or a check that stopped holding again: untold (-1), never
 * lent to a later step. Measured not holding: still undefined. Pure.
 */
export function firstHeldAfter(prev: number | undefined, v: Verified | undefined, passed: boolean, i: number): number | undefined {
  if (prev === -1) return -1;
  const held = Boolean(v?.ok && !v.unsure);
  const untold = !v || Boolean(v.unsure) || /^it couldn't be measured/.test(v.found ?? "");
  if (prev !== undefined) return held ? prev : -1;
  return held ? (passed ? i : -1) : untold ? -1 : undefined;
}

/** "type Alabama in…", "enter \"Ala\" into…", "fill in 42 as…": the values the goal's own words ask to type. */
const GOAL_TYPES = /\b(?:typ(?:e|es|ing)|enter(?:s|ing)?|input(?:s|ting)?|writ(?:e|es|ing)|fill(?:s|ing)?\s+in)\s+(?:["“‘']([^"”’']{1,80})["”’']|([^\s.,;:"]+(?:\s+[^\s.,;:"]+){0,4}?)(?=\s+(?:in|into|on|as|for|to|and|then|so)\b|\s*[.,;:]|\s*$))/gi;

/** Whether the goal's own words ask to type a value that makes the check the test's own words (typedIsOwn). Pure. */
export function goalTypes(goal: string, check: Check): boolean {
  const values = [...goal.matchAll(GOAL_TYPES)].map((m) => (m[1] ?? m[2] ?? "").trim()).filter(Boolean);
  return values.length > 0 && typedIsOwn(check, values);
}

/** The values a step's own words ask to type, quoted or not ("Type Bham in City", 'enter "42" into…'). Pure. */
export function valuesAsked(words: string): string[] {
  return [...words.matchAll(GOAL_TYPES)].map((m) => (m[1] ?? m[2] ?? "").trim()).filter(Boolean);
}

/** "into the City box", "in the "Email" field": a control a step's words name to work in. Pure. */
const NAMED_CONTROL = /\b(?:in|into|on)\s+(?:the\s+)?(?:["“']([^"”'\n]{1,40})["”']|([\p{L}\p{N}][\p{L}\p{N}'’-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}'’-]*){0,2}))\s+(?:field|box|text\s?box|input|combo\s?box|dropdown|drop-down|text\s?area|search\s?box|search\s?field)\b/giu;

/** The controls a step's own words name to work in. Pure. */
export function controlsNamed(words: string): string[] {
  return [...words.matchAll(NAMED_CONTROL)].map((m) => nameOf(m[1] ?? m[2] ?? "")).filter((n) => n.length > 0);
}

/** Two names the same, or one inside the other (the shorter at least 3 letters): "state" and "state (us)". */
const sameName = (a: string, b: string) => {
  const x = nameOf(a);
  const y = nameOf(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 3 && long.includes(short);
};

/** What a step gave or chose: values typed or selected, and the names of the options, radios and boxes it picked. */
function givenOrChosen(done: readonly CachedAction[]): string[] {
  return done.flatMap((a) => {
    if (a.type === "fill" || a.type === "type" || a.type === "select") return [a.value];
    const t = targetOf(a);
    return gives(a) && t && CHOOSING.test(t.role) ? [t.name] : [];
  });
}

/** The words a check on the page reads (its text, or an element's name): nothing for a control's value or state. */
function wordsRead(c: Check): string | undefined {
  if (c.kind === "text_visible" || c.kind === "title_contains" || c.kind === "text_formatted") return c.text;
  if (c.kind === "element_visible") return c.name;
  return undefined;
}

/** Step k's own check is this check, or holds it inside its own ("Order 42 saved" holds "Order 42"). */
function checkHolds(own: Check | undefined, c: Check): boolean {
  if (!own) return false;
  if (JSON.stringify(own) === JSON.stringify(c)) return true;
  if (own.kind !== c.kind) return false;
  if (own.kind === "element_visible" && c.kind === "element_visible" && own.role.toLowerCase() !== c.role.toLowerCase()) return false;
  const a = wordsRead(own);
  const b = wordsRead(c);
  return Boolean(a && b) && nameOf(a!).includes(nameOf(b!));
}

/**
 * Whether step i's work was done early by an earlier step k of this run, and with what label: `{ by: k }`, with
 * `weak` when step k's pass was weak or the run typed the check's own words that the goal names typing. Nothing
 * when any condition fails, and then the step's own shortfall stands. `firstHeld[i]`: the step after which its
 * check was first measured holding (-1 when that can't be told, or it stopped holding after). `typed`: every value
 * typed in the run up to and including this step. `own`: an Assert step or a person's own check. Pure.
 */
export function doneEarlyBy(x: {
  i: number;
  check: Check;
  wants: IntentNeeds;
  atStart: readonly boolean[];
  firstHeld: readonly (number | undefined)[];
  heldBefore: boolean;
  steps: readonly StepDid[];
  doneHere: readonly CachedAction[];
  typed: readonly string[];
  goal: string;
  /** This step's own words (its title and intent): the values and controls they name must be the span's doing. */
  words: string;
  own?: boolean;
}): { by: number; weak?: string } | undefined {
  const { i, check } = x;
  if (x.own || !DONE_EARLY_KINDS.has(check.kind)) return undefined;
  // Held when the test began: the start page, never this run's doing.
  if (x.atStart[i] !== false) return undefined;
  // It must have held all the way to this step: one that came back during the step is the step's own.
  if (!x.heldBefore) return undefined;
  // Measured not holding at every step's end so far, yet holding as this step began: it came to hold between the
  // step before's end and this one's start, when nothing acted, so of the step before's doing (if of anyone's).
  const k = x.firstHeld[i] ?? (i > 0 ? i - 1 : undefined);
  if (k === undefined || k < 0 || k >= i) return undefined;
  // Step k and every step after it, up to this one, passed (by index: a step with no record never counts).
  const span: StepDid[] = [];
  for (let j = k; j < i; j++) {
    const s = x.steps[j];
    if (!s || s.verdict !== "passed") return undefined;
    span.push(s);
  }
  const by = span[0]!;
  if (by.judged) return undefined;
  // The steps together did what this step's words ask for (a fill, a save after it), in order.
  const all = [...span.flatMap((s) => s.done), ...x.doneHere];
  if (intentShortfall(x.wants, all)) return undefined;
  // Every value this step's words name to type was typed by the steps together, and every control they name to
  // work in was worked in (or is the one the check reads): a step that says "type Bham in City" isn't done by State.
  if (typedLeft(x.words, all).length) return undefined;
  const typedAll = all.flatMap((a) => (a.type === "fill" || a.type === "type" || a.type === "select" ? [nameOf(a.value)] : []));
  if (valuesAsked(x.words).some((v) => !typedAll.some((t) => t.includes(nameOf(v))))) return undefined;
  const worked = all.flatMap((a) => (targetOf(a) ? [targetOf(a)!.name] : []));
  const read = check.kind === "field_value" || check.kind === "element_state" ? [check.name] : [];
  if (controlsNamed(x.words).some((n) => ![...worked, ...read].some((w) => sameName(w, n)))) return undefined;
  if (!touchedBy(check, by.done)) return undefined;
  // Words on the page: only words step k gave or chose ("Alabama" picked, "Order 42" typed), or words its own check
  // was on. Anything else that showed after it may have come by itself (a page that happens to list it, a late load).
  const shown = wordsRead(check);
  if (shown !== undefined && !givenOrChosen(by.done).some((v) => sameName(v, shown)) && !checkHolds(by.check, check)) return undefined;
  // The run typed the check's own words (in any field): an echo, unless the goal itself names typing them, and then labelled so.
  const echo = typedIsOwn(check, x.typed);
  if (echo && !goalTypes(x.goal, check)) return undefined;
  // A save checked only by a control's state the run set itself: the same label the merged step would carry, unless
  // a press in the span brought a new block saying it was done (the save's own proof).
  const ownState = x.wants.submit && check.kind === "element_state" && SETTABLE_STATES.has(check.state) && !span.some((s) => s.doneShown);
  const weak = ownState ? OWN_STATE_WEAK : echo ? ECHO_WEAK : by.weak ? `done by step ${k + 1}: ${by.weak}` : undefined;
  return { by: k, ...(weak ? { weak } : {}) };
}
