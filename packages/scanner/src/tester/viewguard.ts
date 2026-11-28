/**
 * Guards for a test a person (or a git edit, or the AI) changed: pure functions that compare the saved test
 * as it was last kept with the test as it is now, all code and no AI.
 *
 *   - weakerCheck / loosenedSteps: what an edit loosens (a quote shortened, a count or "only" dropped, a
 *     measured check made judged, a check removed...). Saving a loosened test needs the typed word "weaker"
 *     and is labelled in every report; off a terminal it is refused unless the run says --accept-weaker.
 *   - coverage: every outcome of the goal card must have its exact goal words (quotes, numbers, money,
 *     quantifier words) in one measured line. An outcome no measured line holds is NOT CHECKED, and the
 *     run can end at most NOT SURE (capVerdict), always.
 *   - aiCheckProblem: the AI (a heal, a draft, a re-plan) never adds, drops or changes a kept check.
 *   - goalEditProblem: the goal card's bullets change only through the Goal line, read again under the card rules.
 *   - goalWeaker: a reworded Goal line that drops a goal word, an outcome or a goal-level guard is looser too.
 *   - reviewEdit: one entry point for every source of an edit (the editor, a git edit of the file, the AI),
 *     so an edit made in git goes through exactly the same guards as one made in the terminal.
 *
 * None of this can raise a verdict: capVerdict only ever lowers a PASS.
 */
import { checkFrom, type SavedTest } from "./cache.ts";
import { expected } from "./check.ts";
import { cardByCode, cardProblem, effectFloor, goalTokenList, goalTokens, normalGoal, uncoveredTokens } from "./goalspec.ts";
import type { GoalCard, GoalOutcome } from "./goalspec-types.ts";
import type { Check, ElementState, PlannedStep, TestVerdict } from "./types.ts";

/** What a report says beside a test saved with a loosened check. */
export const LOOSENED_LABEL = "check loosened by person";
/** What a report says beside a check an AI judges rather than the browser measures. */
export const JUDGED_LABEL = "judged by AI";
/** The word a person must type to save an edit that loosens a check. */
export const WEAKER_WORD = "weaker";

// ---------------------------------------------------------------------------------------------
// One check against another.

const spaced = (s: string) => s.replace(/\s+/g, " ").trim();
const has = (big: string | undefined, small: string | undefined) => small === undefined || small === "" || (big !== undefined && big.includes(small));
const quoted = (s: string) => JSON.stringify(s);
const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** A text field compared: the same or holding the old words exactly (tighter); else shortened, dropped or changed. */
function textLoss(what: string, a: string | undefined, b: string | undefined): string | undefined {
  if (has(b, a)) return undefined;
  if (b === undefined || b === "") return `${what} ${quoted(a!)} dropped`;
  if (a!.includes(b)) return `${what} shortened: ${quoted(a!)} to ${quoted(b)}`;
  return `${what} changed: ${quoted(a!)} to ${quoted(b)}`;
}

/** A price limit that lets through no price the old one refused. */
function boundHolds(a: NonNullable<Extract<Check, { kind: "every_item" }>["bound"]>, b: Extract<Check, { kind: "every_item" }>["bound"]): boolean {
  if (!b || a.currency !== b.currency) return false;
  if (a.op === b.op) return a.op === "<" || a.op === "<=" ? b.value <= a.value : b.value >= a.value;
  // "under 20" (<) holds within "at most 20" (<=) only with a value below; the same for the other side.
  if (a.op === "<=" && b.op === "<") return b.value <= a.value;
  if (a.op === "<" && b.op === "<=") return b.value < a.value;
  if (a.op === ">=" && b.op === ">") return b.value >= a.value;
  if (a.op === ">" && b.op === ">=") return b.value > a.value;
  return false;
}

const FIELD_ROLES: ReadonlySet<string> = new Set(["textbox", "combobox", "spinbutton", "searchbox"]);

/**
 * Why check `b` measures less than check `a` (empty: `b` is the same or stricter). Anything it can't prove
 * the same or stricter is counted as looser: a quote replaced by other words, a kind changed. Pure.
 */
export function weakerCheck(a: Check, b: Check | undefined): string[] {
  if (a.kind === "none") return [];
  if (!b || b.kind === "none") return [`check removed: ${expected(a)}`];
  if (b.kind === "judged" && a.kind !== "judged") return [`measured check made judged: ${expected(a)}`];
  if (a.kind !== b.kind) {
    // A judged claim made measured: the browser decides instead of an AI, but only when the measured line holds
    // every exact word of the claim (its quotes, numbers, money). A claim with no exact words can't be shown to
    // be the same check, so it counts as looser too.
    if (a.kind === "judged") return judgedMadeMeasured(a.claim, b);
    // Signed in measures no password field too, and more.
    if (a.kind === "password_gone" && b.kind === "signed_in") return [];
    // A field holding a value is a field showing.
    if (a.kind === "element_visible" && b.kind === "field_value" && FIELD_ROLES.has(a.role) && a.role === b.role && has(b.name, a.name) && !a.count && !a.inView) return [];
    if (a.kind === "field_value" && b.kind === "element_visible") return [`a field's value no longer checked: ${expected(a)}`];
    if (a.kind === "every_item") return [`a claim about every item made a single check: ${expected(a)}`];
    return [`check kind changed: ${expected(a)} became ${expected(b)}`];
  }
  const out: string[] = [];
  const push = (s: string | undefined) => {
    if (s) out.push(s);
  };
  switch (a.kind) {
    case "text_visible": {
      const n = b as typeof a;
      push(textLoss("quote", a.text, n.text));
      if (a.inView && !n.inView) out.push(`"in view" dropped`);
      break;
    }
    case "url_contains":
    case "title_contains":
    case "download_contains":
      push(textLoss("quote", a.text, (b as typeof a).text));
      break;
    case "judged": {
      // A judged claim is read by an AI, so any other wording may ask less of it ("...or the page is still loading").
      const n = b as typeof a;
      if (spaced(n.claim) !== spaced(a.claim)) out.push(`judged claim changed: ${quoted(a.claim)} to ${quoted(n.claim)}`);
      break;
    }
    case "text_formatted": {
      const n = b as typeof a;
      // Exactly these words formatted, the words beside them not: other words are another check.
      if (n.text !== a.text) out.push(`formatted words changed: ${quoted(a.text)} to ${quoted(n.text)}`);
      if (n.format !== a.format) out.push(`format changed: ${a.format} to ${n.format}`);
      break;
    }
    case "element_visible": {
      const n = b as typeof a;
      if (n.role !== a.role) out.push(`role changed: ${a.role} to ${n.role}`);
      // A count is of the elements with exactly this name: a longer name counts another set, not a stricter one.
      if (a.count !== undefined && n.name !== a.name) out.push(`name changed on a counted check: ${quoted(a.name)} to ${quoted(n.name)}`);
      else push(textLoss("name", a.name, n.name));
      if (a.count !== undefined && n.count !== a.count) out.push(n.count === undefined ? `count ${a.count} dropped` : `count changed: ${a.count} to ${n.count}`);
      if (a.only && !n.only) out.push(`"and nothing else in their list" dropped`);
      if (a.inView && !n.inView) out.push(`"in view" dropped`);
      if (a.ownRole && !n.ownRole) out.push(`"only a real ${a.role}" dropped (words on screen could stand for it)`);
      break;
    }
    case "element_state": {
      const n = b as typeof a;
      if (n.role !== a.role) out.push(`role changed: ${a.role} to ${n.role}`);
      if (n.state !== a.state) out.push(`state changed: ${a.state} to ${n.state}`);
      if (a.name) push(textLoss("name", a.name, n.name));
      else if (n.name) out.push(`every ${a.role} showing made one named ${quoted(n.name)}`);
      else if (a.count === undefined && n.count !== undefined) out.push(`every ${a.role} showing made at least ${n.count}`);
      // "Every one showing" passes with a single one showing: it doesn't hold "at least 2".
      else if (a.count !== undefined && n.count === undefined) out.push(`count dropped: at least ${a.count} made every ${a.role} showing`);
      else if (a.count !== undefined && n.count !== undefined && n.count < a.count) out.push(`count lowered: at least ${a.count} to at least ${n.count}`);
      break;
    }
    case "field_value": {
      const n = b as typeof a;
      if (n.role !== a.role) out.push(`role changed: ${a.role} to ${n.role}`);
      push(textLoss("name", a.name, n.name));
      if (squash(n.value) !== squash(a.value)) out.push(`value changed: ${quoted(a.value)} to ${quoted(n.value)}`);
      break;
    }
    case "signed_in": {
      const n = b as typeof a;
      push(textLoss("signed-in words", a.text, n.text));
      push(textLoss("signed-in address", a.url, n.url));
      push(textLoss("sign-in page left", a.left, n.left));
      break;
    }
    case "every_item": {
      const n = b as typeof a;
      if (a.mode !== n.mode && !(a.mode === "every" && n.mode === "only")) out.push(`"${a.mode}" made "${n.mode}"`);
      if (a.mode === "none") {
        // "No item shows X": longer words match fewer items, so they refuse less. Only the same or shorter words hold.
        if (a.text !== undefined && a.text !== "") {
          if (n.text === undefined || n.text === "") out.push(`item words ${quoted(a.text)} dropped`);
          else if (!a.text.includes(n.text)) out.push(`item words of a "no item" check changed: ${quoted(a.text)} to ${quoted(n.text)}`);
        }
      } else push(textLoss("item words", a.text, n.text));
      if (a.price && !n.price) out.push("price dropped");
      if (a.role && n.role !== a.role) out.push(`control role changed: ${a.role} to ${n.role ?? "none"}`);
      push(textLoss("control name", a.name, n.name));
      // The list it reads, changed, dropped or newly narrowed: a narrower list refuses less for "no item" and is not
      // provably stricter for "every item", so any change counts as looser.
      for (const k of ["within", "about", "scope"] as const) {
        if (n[k] === a[k]) continue;
        out.push(a[k] === undefined ? `the list it reads narrowed (${k} added): ${quoted(n[k]!)}` : `the list it reads changed (${k}): ${quoted(a[k]!)} to ${n[k] === undefined ? "none" : quoted(n[k]!)}`);
      }
      if (a.named && !n.named) out.push("only a list named by its subject: dropped");
      if (!a.named && n.named) out.push("the list it reads narrowed to one named by its subject");
      if (!a.soft && n.soft) out.push("made soft (a claim it can't settle no longer counts)");
      if (a.bound && !boundHolds(a.bound, n.bound)) out.push(`price limit loosened or dropped`);
      break;
    }
    default:
      // A bare check (password gone, a video playing or paused): the same kind is the same check.
      break;
  }
  return out;
}

/** Why a judged claim made the measured check `b` is looser, or nothing: `b` must hold every exact word of the claim. */
function judgedMadeMeasured(claim: string, b: Check): string[] {
  const tokens = goalTokenList(claim).map((t) => t.text);
  if (!tokens.length) return [`judged claim made a measured check that can't be shown to check it (the claim names no exact words): ${quoted(claim)}`];
  return checkHolds(claim, b, tokens) ? [] : [`judged claim made a measured check that doesn't hold its words: ${quoted(claim)} became ${expected(b)}`];
}

// ---------------------------------------------------------------------------------------------
// Steps, aligned.

/** A step's checks: its own, then its "and" checks. */
export const stepChecks = (s: Pick<PlannedStep, "check" | "also">): Check[] => [s.check, ...(s.also ?? [])];

const doKey = (s: Pick<PlannedStep, "intent">) => squash(s.intent ?? "");

/**
 * The old and new steps paired: steps whose Do line is the same are matched in order (a longest common run,
 * so the same Do line twice pairs first with first), and between two matches the rest pair by place.
 * Unpaired old steps were removed, unpaired new steps were added. Pure.
 */
export function alignSteps(old: readonly Pick<PlannedStep, "intent">[], next: readonly Pick<PlannedStep, "intent">[]): { pairs: [number, number][]; removed: number[]; added: number[] } {
  const a = old.map(doKey);
  const b = next.map(doKey);
  const L: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const anchors: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) anchors.push([i++, j++]);
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) i++;
    else j++;
  }
  const pairs: [number, number][] = [];
  const removed: number[] = [];
  const added: number[] = [];
  let pi = 0;
  let pj = 0;
  for (const [ai, bj] of [...anchors, [a.length, b.length] as [number, number]]) {
    const gapA = ai - pi;
    const gapB = bj - pj;
    const both = Math.min(gapA, gapB);
    for (let k = 0; k < both; k++) pairs.push([pi + k, pj + k]);
    for (let k = both; k < gapA; k++) removed.push(pi + k);
    for (let k = both; k < gapB; k++) added.push(pj + k);
    if (ai < a.length) pairs.push([ai, bj]);
    pi = ai + 1;
    pj = bj + 1;
  }
  pairs.sort((x, y) => x[0] - y[0]);
  return { pairs, removed, added };
}

/** One check an edit loosened: the old step (0-based), the old check, what became of it. */
export interface Loosened {
  step: number;
  /** The new step it was compared with, when the step is still there. */
  nextStep?: number;
  old: Check;
  next?: Check;
  why: string[];
}

/**
 * Every kept check the edit loosens. Each old check of a step must still be held, the same or stricter, by
 * one of the paired new step's checks (its own or an "and" check); a removed step's checks are all gone.
 * A last step that ends up checking nothing counts too. Pure.
 */
export function loosenedSteps(old: Pick<SavedTest, "steps">, next: Pick<SavedTest, "steps">): Loosened[] {
  const { pairs, removed } = alignSteps(old.steps, next.steps);
  const out: Loosened[] = [];
  for (const i of removed) for (const c of stepChecks(old.steps[i]!)) if (c.kind !== "none") out.push({ step: i, old: c, why: [`step ${i + 1} removed: ${expected(c)}`] });
  for (const [i, j] of pairs) {
    const was = stepChecks(old.steps[i]!);
    const now = stepChecks(next.steps[j]!);
    // A step that did something made check-only ("Do:" to "Check:"): what it did is no longer done, so its
    // checks prove less (one that already held before passes on nothing done), whatever they still say.
    if (!old.steps[i]!.assert && next.steps[j]!.assert) {
      out.push({ step: i, nextStep: j, old: old.steps[i]!.check, next: next.steps[j]!.check, why: ["its action dropped: nothing is done, it only checks"] });
      continue;
    }
    was.forEach((c, k) => {
      if (c.kind === "none" || now.some((n) => weakerCheck(c, n).length === 0)) return;
      // Said against the check in the same place (its own, or the same "and" line), else against the step's own.
      const vs = now[k] ?? now[0];
      const why = weakerCheck(c, vs);
      out.push({ step: i, nextStep: j, old: c, ...(vs ? { next: vs } : {}), why: why.length ? why : [`check removed: ${expected(c)}`] });
    });
  }
  return out.sort((x, y) => x.step - y.step);
}

// ---------------------------------------------------------------------------------------------
// Coverage: each outcome's exact goal words in one measured line.

const MEASURED = (c: Check) => c.kind !== "judged" && c.kind !== "none";

/** The quantifier words a measured check carries, as the card writes them. */
function quantifiersOf(c: Check): GoalOutcome["quantifier"][] {
  if (c.kind === "every_item") return c.mode === "none" ? ["no"] : c.mode === "only" ? ["only", "every", "all", "each"] : ["every", "all", "each"];
  if (c.kind === "element_visible") return [...(c.count !== undefined ? (["exactly"] as const) : []), ...(c.only ? (["only"] as const) : [])];
  if (c.kind === "element_state") return c.name ? [] : c.count !== undefined ? ["at least"] : ["every", "all", "each"];
  return [];
}

/**
 * A check as goal-card outcomes, so the card's own token rules decide what it names: one per content field (the
 * words it must find: text, name, value, address, the price limit), its count, its quantifiers. Where a check
 * looks (within, scope, about) and the sign-in page it must have left are not what it asserts, so they never count.
 */
function asOutcomes(c: Check): GoalOutcome[] {
  const r = c as Record<string, unknown>;
  const texts = ["text", "name", "value", "url"].map((k) => r[k]).filter((v): v is string => typeof v === "string" && v.length > 0);
  if (c.kind === "every_item" && c.bound) texts.push(`${c.bound.currency}${c.bound.value}`);
  const out: GoalOutcome[] = texts.map((t) => ({ kind: "text", target: t }));
  const count = typeof r.count === "number" ? r.count : undefined;
  if (count !== undefined) out.push({ kind: "count", target: "", count });
  for (const q of quantifiersOf(c)) out.push({ kind: "quantified", target: "", quantifier: q });
  return out;
}

/** The goal's tokens an outcome carries (its quotes, numbers, money, quantifier word), as the goal writes them. Pure. */
export function outcomeTokens(goal: string, o: GoalOutcome): string[] {
  const missing = new Set(uncoveredTokens({ goal, outcomes: [o], actions: [] }));
  return goalTokenList(goal).map((t) => t.text).filter((t) => !missing.has(t));
}

/** The element states a state outcome's words ask for (undefined: the words name no state this can read). */
function statesAsked(words: string): ElementState[] | undefined {
  const w = words.toLowerCase();
  if (/\b(?:un(?:ticked|checked|selected)|not (?:ticked|checked|selected|chosen|on)|off|cleared)\b/.test(w)) return ["unchecked"];
  if (/\b(?:collapsed|closed|shut)\b/.test(w)) return ["collapsed"];
  if (/\b(?:expanded|open|opened)\b/.test(w)) return ["expanded"];
  if (/\b(?:disabled|greyed|grayed)\b/.test(w)) return ["disabled"];
  if (/\benabled\b/.test(w)) return ["enabled"];
  if (/\b(?:ticked|checked|selected|chosen|on|pressed)\b/.test(w)) return ["checked", "selected", "pressed"];
  return undefined;
}

/**
 * Whether a check is the kind of line that can assert this outcome at all, before its words are compared: a
 * "no item" check asserts only a "no" outcome (and only it does); a state outcome needs a state check in the
 * state the outcome asks for, never the opposite one. Pure.
 */
function fitsOutcome(o: GoalOutcome, c: Check): boolean {
  const none = c.kind === "every_item" && c.mode === "none";
  if (none !== (o.quantifier === "no")) return false;
  if (o.kind === "state") {
    if (c.kind !== "element_state") return false;
    const asked = statesAsked(o.value ?? "on");
    return !asked || asked.includes(c.state);
  }
  return true;
}

/**
 * Whether a measured check holds every one of these goal tokens, word for word, by the card's token rules. With
 * the outcome, the check must also be a line that can assert it (fitsOutcome). Pure.
 */
export function checkHolds(goal: string, c: Check, tokens: readonly string[], outcome?: GoalOutcome): boolean {
  if (!MEASURED(c)) return false;
  if (outcome && !fitsOutcome(outcome, c)) return false;
  if (!tokens.length) return true;
  const missing = new Set(uncoveredTokens({ goal, outcomes: asOutcomes(c), actions: [] }));
  return tokens.every((t) => !missing.has(t));
}

/** One outcome of the card, and the measured line that holds it (or none: NOT CHECKED). */
export interface OutcomeCover {
  /** Its place in the card's outcomes (0-based: "a." is 0). */
  outcome: number;
  /** The goal's exact words it carries. */
  tokens: string[];
  covered: boolean;
  /** The step (0-based) whose line holds every one of its tokens, the first such. */
  step?: number;
  /** Which of that step's checks: 0 its own, 1 and on its "and" lines. */
  check?: number;
}

/**
 * Each outcome of the card and the first measured line (a step's own check or one of its "and" checks, never a
 * judged one) holding all of its exact goal words. An outcome with no exact words is covered by the goal-level
 * check at the end (it is measured from the goal's words there). Pure.
 */
export function coverage(card: Pick<GoalCard, "goal" | "outcomes">, steps: readonly Pick<PlannedStep, "check" | "also">[]): OutcomeCover[] {
  return card.outcomes.map((o, outcome) => {
    const tokens = outcomeTokens(card.goal, o);
    if (!tokens.length) return { outcome, tokens, covered: true };
    for (let step = 0; step < steps.length; step++) {
      const checks = stepChecks(steps[step]!);
      for (let check = 0; check < checks.length; check++) if (checkHolds(card.goal, checks[check]!, tokens, o)) return { outcome, tokens, covered: true, step, check };
    }
    return { outcome, tokens, covered: false };
  });
}

/** The outcomes no measured line holds. Pure. */
export const notChecked = (card: Pick<GoalCard, "goal" | "outcomes"> | undefined, steps: readonly Pick<PlannedStep, "check" | "also">[]): OutcomeCover[] => (card ? coverage(card, steps).filter((c) => !c.covered) : []);

/**
 * The card a person's checks are capped against: the run's own, else the saved test's when it is for this
 * same goal, else the goal read by code alone. Never none, so a run given no card (a suite, the app) still
 * caps a PASS whose outcome no measured line holds. Pure.
 */
export function capCard(goal: string, url: string, given?: GoalCard, saved?: Pick<SavedTest, "goal" | "goalCard">): GoalCard {
  if (given) return given;
  if (saved?.goalCard && saved.goal === goal && saved.goalCard.goal === goal) return saved.goalCard;
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    // an address that can't be read: the card's outcomes come from the goal's words alone
  }
  return cardByCode(goal, host);
}

/** The judged lines of a test (step, check index), each labelled "judged by AI". Pure. */
export function judgedLines(steps: readonly Pick<PlannedStep, "check" | "also">[]): { step: number; check: number; claim: string }[] {
  const out: { step: number; check: number; claim: string }[] = [];
  steps.forEach((s, step) => stepChecks(s).forEach((c, check) => c.kind === "judged" && out.push({ step, check, claim: c.claim })));
  return out;
}

/**
 * The verdict as the guards allow it: a PASS with an outcome NOT CHECKED is NOT SURE, always; with
 * `measuredOnly`, a PASS that rests on a person's judged line is NOT SURE too. Anything else is left as it is:
 * this only ever lowers a PASS. Pure.
 */
export function capVerdict(verdict: TestVerdict, o: { notChecked?: number; personJudged?: number; measuredOnly?: boolean }): { verdict: TestVerdict; why?: string } {
  if (verdict !== "pass") return { verdict };
  if ((o.notChecked ?? 0) > 0) return { verdict: "not_sure", why: `${o.notChecked} outcome${o.notChecked === 1 ? "" : "s"} of the goal NOT CHECKED by any measured line` };
  if (o.measuredOnly && (o.personJudged ?? 0) > 0) return { verdict: "not_sure", why: "a line is judged by AI, and the run is measured only" };
  return { verdict };
}

// ---------------------------------------------------------------------------------------------
// The goal line, the goal-level guards, and the AI.

const GUARD_OUTCOMES = "the goal's outcomes, measured at the end";
const GUARD_FRESH_LOAD = "the change still shows after a fresh load";
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Why the goal line or its card can't be saved this way, or undefined. The card's bullets are never edited
 * directly: a card that differs while the goal line is the same is refused. A goal line that changed needs a
 * card read from the new words under the card rules: the old card kept with new words (a number it never
 * had, a quote it doesn't hold) is refused. A changed goal with no card yet is read again before it runs. Pure.
 */
export function goalEditProblem(old: Pick<SavedTest, "goal" | "goalCard">, next: Pick<SavedTest, "goal" | "goalCard">): string | undefined {
  const goalSame = next.goal === old.goal;
  if (goalSame) return sameJson(old.goalCard, next.goalCard) ? undefined : `"This test passes when" changes only by editing the Goal line: its bullets are read from the goal's own words`;
  if (!next.goalCard) return undefined;
  if (normalGoal(next.goalCard.goal) !== normalGoal(next.goal)) return `the Goal line changed, so its "passes when" bullets must be read again from the new words (they were read from ${quoted(next.goalCard.goal)})`;
  const problem = cardProblem({ ...next.goalCard, goal: next.goal, tokens: goalTokens(next.goal) });
  return problem ? `the Goal line's bullets don't match it: ${problem}` : undefined;
}

/**
 * The checks that run from the goal's own words, whatever the steps say: they can only lower a verdict and no
 * edit of a step turns them off. The card's outcomes are measured at the end; a goal that changes the site must
 * show the change kept after a fresh load. Pure.
 */
export function goalGuards(test: Pick<SavedTest, "goal" | "goalCard">): string[] {
  const out: string[] = [];
  if (test.goalCard?.outcomes.length) out.push(GUARD_OUTCOMES);
  const effect = test.goalCard?.effect === "write" || effectFloor(test.goal) === "write";
  if (effect) out.push(GUARD_FRESH_LOAD);
  return out;
}

/**
 * What a reworded Goal line loosens (empty: nothing, or the line is the same): an exact word of the goal (a quote,
 * a number, an amount, a quantifier) no longer in it, fewer outcomes on its card, or a goal-level guard switched
 * off (the outcomes measured at the end, the change kept after a fresh load). Any of these needs "weaker", the same
 * as a loosened step. A changed goal with no card yet is read again before it runs, so only its words and its
 * fresh-load floor are compared then. Pure.
 */
export function goalWeaker(old: Pick<SavedTest, "goal" | "goalCard">, next: Pick<SavedTest, "goal" | "goalCard">): string[] {
  if (next.goal === old.goal) return [];
  const out: string[] = [];
  const kept = new Set(goalTokenList(next.goal).map((t) => `${t.kind}:${t.canon}`));
  for (const t of goalTokenList(old.goal)) if (!kept.has(`${t.kind}:${t.canon}`)) out.push(`the Goal line no longer says ${t.kind === "quote" ? quoted(t.text) : t.text}`);
  const was = old.goalCard?.outcomes.length ?? 0;
  if (next.goalCard && next.goalCard.outcomes.length < was) out.push(`the goal's outcomes went from ${was} to ${next.goalCard.outcomes.length}`);
  const now = new Set(goalGuards(next));
  for (const g of goalGuards(old)) {
    if (now.has(g)) continue;
    // With no card yet the outcomes are read again from the new words before the run.
    if (!next.goalCard && g === GUARD_OUTCOMES) continue;
    out.push(`a goal-level check is off: ${g}`);
  }
  return out;
}

/**
 * Why an AI's version of a kept test can't be saved (a heal, a draft, a re-plan), or undefined: it may change
 * what is done and the Do words, never a check. Every check the kept test has must be there unchanged in its
 * place, and nothing the kept file doesn't say may be added. Pure.
 */
export function aiCheckProblem(kept: Pick<SavedTest, "steps">, next: Pick<SavedTest, "steps">): string | undefined {
  if (kept.steps.length !== next.steps.length) return `the AI changed the number of steps (${kept.steps.length} to ${next.steps.length}); only a person changes what a test checks`;
  for (let i = 0; i < kept.steps.length; i++) {
    const was = stepChecks(kept.steps[i]!);
    const now = stepChecks(next.steps[i]!);
    const added = now.filter((c) => !was.some((w) => sameJson(w, c)));
    const gone = was.filter((c) => !now.some((n) => sameJson(n, c)));
    if (added.length) return `the AI added a check the kept test doesn't say, at step ${i + 1}: ${expected(added[0]!)}`;
    if (gone.length) return `the AI dropped or changed a kept check at step ${i + 1}: ${expected(gone[0]!)}`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// One review for every edit.

/** Where an edit came from: the terminal's editor (or the Keep/Edit moment), a git edit of the file found on read, or the AI. */
export type EditSource = "editor" | "git" | "ai";

export interface EditContext {
  source: EditSource;
  /** A person at a terminal who can be asked (never in CI, --json or any run that can't wait). */
  interactive: boolean;
  /** --accept-weaker: a run off a terminal may save a loosened check, labelled. */
  acceptWeaker?: boolean;
  /** What the person typed when asked to confirm a loosened check. */
  answer?: string;
}

export interface EditReview {
  /** It may be saved. */
  ok: boolean;
  /** Why not, when it may never be saved this way. */
  refused?: string;
  /** A question for the person at the terminal: type "weaker" to save it. Only when interactive. */
  ask?: string;
  weaker: Loosened[];
  /** What a reworded Goal line loosens (goalWeaker): it needs "weaker" the same as a loosened step. */
  goalWeaker: string[];
  /** The outcomes no measured line holds: the run can end at most NOT SURE. Saving isn't blocked. */
  notChecked: OutcomeCover[];
  /** What every report says beside this test. */
  labels: string[];
}

/** A step's check that can't be read: missing, or not a check of a known kind. */
function unreadable(steps: readonly PlannedStep[]): string | undefined {
  for (let i = 0; i < steps.length; i++) {
    const checks = [steps[i]!.check, ...(steps[i]!.also ?? [])] as unknown[];
    for (const c of checks) if (!checkFrom(c)) return `step ${i + 1} has a "passes when" line that can't be read as a check`;
    if (steps[i]!.also?.some((c) => c.kind === "judged")) return `step ${i + 1} has a judged "and" line: only a step's own line may be judged`;
  }
  return undefined;
}

const weakerSay = (w: Loosened[]) => w.map((l) => `step ${l.step + 1}: ${l.why.join("; ")}`).join("\n");

/**
 * Whether an edited test may be saved, and how it is labelled. The same guards for every source (D9: a git
 * edit of the file is read through here too):
 *   - a line that can't be read, or a last step that checks nothing, is refused;
 *   - the goal line and its card: goalEditProblem;
 *   - the AI never changes a check (aiCheckProblem);
 *   - a loosened check needs the typed word "weaker" at a terminal, or --accept-weaker off one, and is labelled;
 *   - outcomes no measured line holds are listed (NOT CHECKED: at most NOT SURE), and judged lines labelled.
 * Pure.
 */
export function reviewEdit(old: SavedTest, next: SavedTest, ctx: EditContext): EditReview {
  // Read first: the coverage and labels below need every line to be a check.
  const bad = unreadable(next.steps ?? []);
  if (bad) return { ok: false, refused: bad, weaker: [], goalWeaker: [], notChecked: [], labels: [] };
  const missed = notChecked(next.goalCard, next.steps);
  const judged = judgedLines(next.steps);
  const labels: string[] = [];
  if (missed.length) labels.push(`${missed.length} outcome${missed.length === 1 ? "" : "s"} NOT CHECKED`);
  if (judged.length) labels.push(`${judged.length} line${judged.length === 1 ? "" : "s"} ${JUDGED_LABEL}`);
  const refuse = (refused: string, weaker: Loosened[] = [], goalLoss: string[] = []): EditReview => ({ ok: false, refused, weaker, goalWeaker: goalLoss, notChecked: missed, labels });
  if (!next.steps.length) return refuse("a test needs at least one step");
  const last = next.steps[next.steps.length - 1]!;
  if (stepChecks(last).every((c) => c.kind === "none")) return refuse("the last step must check something");
  const goal = goalEditProblem(old, next);
  if (goal) return refuse(goal);
  const goalLoss = goalWeaker(old, next);
  if (ctx.source === "ai") {
    // Only a person loosens what a test checks: the AI's reworded goal may not drop a goal word or a guard either.
    if (goalLoss.length) return refuse(`the AI loosened the Goal line: ${goalLoss.join("; ")}`, [], goalLoss);
    const ai = aiCheckProblem(old, next);
    return ai ? refuse(ai) : { ok: true, weaker: [], goalWeaker: [], notChecked: missed, labels };
  }
  const weaker = loosenedSteps(old, next);
  if (!weaker.length && !goalLoss.length) return { ok: true, weaker, goalWeaker: goalLoss, notChecked: missed, labels };
  const said = [...goalLoss.map((g) => `goal: ${g}`), ...(weaker.length ? [weakerSay(weaker)] : [])].join("\n");
  if (ctx.interactive) {
    if (ctx.answer?.trim().toLowerCase() === WEAKER_WORD) return { ok: true, weaker, goalWeaker: goalLoss, notChecked: missed, labels: [...labels, LOOSENED_LABEL] };
    return { ok: false, ask: `This edit checks less than before:\n${said}\nType "${WEAKER_WORD}" to save it anyway (every report will say "${LOOSENED_LABEL}").`, weaker, goalWeaker: goalLoss, notChecked: missed, labels };
  }
  if (ctx.acceptWeaker) return { ok: true, weaker, goalWeaker: goalLoss, notChecked: missed, labels: [...labels, LOOSENED_LABEL] };
  return refuse(`${ctx.source === "git" ? "the file was edited to check less than before" : "this edit checks less than before"}, and no one can confirm it here (run at a terminal to type "${WEAKER_WORD}", or pass --accept-weaker):\n${said}`, weaker, goalLoss);
}
