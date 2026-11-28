/**
 * The measured every-item bridge. A look-only goal ("check the page lists stories with points or ages shown") whose
 * plan checked every item of the list for a word of its own ("ago"), item by item in the page (items.ts): code has
 * measured every item, but nothing in code ties the planner's word to the goal's words. Here the AI is asked only
 * that: does an item showing that word show what the goal's clause asks of each item? It is shown the clause, the
 * measured fact and a fixed sample of the items (the first 3 and last 3), never the page, so the answer never hangs
 * on how long the page is or where its outline was cut. Code, not the AI, decides "every": a list where any item
 * lacks the word fails in code before this is asked.
 *
 * Never for a goal that changes something, a clause that compares, ranks, quantifies or negates, a soft or
 * "only"/"none" check, a reach on a check that proves little, or presses after the measuring step. Never for a goal
 * with more than one claim (only this clause is measured), nor a clause that joins features with "and" (one word
 * measured can't show two). Never when the page has another list as long or longer than the one measured, or one
 * too long to read: the goal may mean that one. The aimed-at-judge guard reads the sample sent and the page's title.
 *
 * It only ever follows the whole-page goal judge (run.ts): asked only when that judge, shown the whole goal and the
 * page, said it holds, and the doubt left is that the page was too long to show whole. It never replaces that judge,
 * so anything on the page that judge weighs (a banner, a second claim, where the run ended) is weighed as before.
 * Pure, but for the ask.
 */
import { aimedAtJudge } from "./judge.ts";
import { goalAsks } from "./intent.ts";
import type { ItemsAnswer } from "./items.ts";
import type { Check } from "./types.ts";
import { rankingWords, wholeListClaim } from "./wholelist.ts";

/** A step's weak note that says only that its check held before (on a look-only goal, before the test is fine). */
const HELD_BEFORE = /^its check already held before the (?:step|test)\b/;
/** A clause about every item or only some, or that something isn't there: not bridged (the claim itself is "every"). */
const QUANTIFIED_OR_NEGATED = /\b(every|all|each|only|none|no|not|never|no longer|without|nothing|nowhere|neither|nor|cannot)\b|n't\b|n’t\b/i;
/** Features joined in one clause ("points and ages shown"): the one word code measured can show only one of them. */
const JOINED = /\b(and|plus|both|as well as|along with|together with)\b|&/i;
/** The fewest items measured for the bridge: two rows are no list to speak of. */
export const BRIDGE_MIN_ITEMS = 3;

type BridgeStep = { verdict: string; weak?: string; check: Check; actions: readonly { blocked?: unknown }[] };

/**
 * The index of the step whose every_item check the bridge may stand on, or undefined: the goal changes nothing; the
 * clause neither compares, ranks, quantifies nor negates; every step passed, a step's every_item check (mode every,
 * of words or a control, not soft) passed fresh or only "held before"; each step before it passed on a check that
 * proves something (not weak), at least one of them; and no step after it did anything. `claims` is how many claims
 * the goal makes (run.ts goalClaims): only one, this clause, may be bridged. Pure.
 */
export function itemsBridgeEligible(goal: string, clause: string, steps: readonly BridgeStep[], claims = 1): number | undefined {
  if (goalAsks(goal).changes || claims !== 1) return undefined;
  if (!clause.trim() || QUANTIFIED_OR_NEGATED.test(clause) || JOINED.test(clause) || rankingWords(clause) || wholeListClaim(clause, goal)) return undefined;
  if (!steps.length || steps.some((s) => s.verdict !== "passed")) return undefined;
  for (let k = steps.length - 1; k >= 1; k--) {
    const s = steps[k]!;
    const c = s.check;
    if (c.kind !== "every_item" || c.mode !== "every" || c.soft || c.price || !(c.text?.trim() || c.role)) continue;
    if (s.weak && !HELD_BEFORE.test(s.weak)) continue;
    if (steps.slice(0, k).some((p) => p.weak)) return undefined;
    if (steps.slice(k + 1).some((p) => p.actions.some((a) => !a.blocked))) return undefined;
    return k;
  }
  return undefined;
}

/** What the measured check found, in words: "the word \"ago\"", "a link \"edit\"". */
const measuredWords = (c: Extract<Check, { kind: "every_item" }>) => (c.text?.trim() ? `the words "${c.text.trim()}"` : `a ${c.role}${c.name ? ` "${c.name}"` : ""}`);

/**
 * The bridge's ask, from code's measure at the end page (items.ts itemsHold, its answer held with at least
 * BRIDGE_MIN_ITEMS items and a sample), or why there is none. The claim asks only what the measured words mean; the
 * outline is the sample alone, one item a line. A sample or a page title with words aimed at the judge is no bridge,
 * nor a page with another list as long or longer, or one too long to read. Pure.
 */
export function bridgeAsk(clause: string, check: Check, measured: ItemsAnswer | undefined, title = ""): { claim: string; outline: string } | { none: string } {
  if (check.kind !== "every_item") return { none: "the step's check isn't about every item" };
  if (!measured) return { none: "the list couldn't be measured again on the end page" };
  if (!measured.ok || measured.unsure) return { none: `code's measure on the end page didn't hold: ${measured.found}` };
  if (measured.n < BRIDGE_MIN_ITEMS) return { none: `code measured only ${measured.n} item${measured.n === 1 ? "" : "s"}` };
  if (measured.tooMany) return { none: "the page has a list too long to read item by item, which may be the one the goal means" };
  if (measured.others === undefined) return { none: "code's measure didn't say what other lists the page has" };
  if (measured.others >= measured.n) return { none: `the page has another list of ${measured.others} items beside the ${measured.n} measured, which may be the one the goal means` };
  const samples = (measured.samples ?? []).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!samples.length) return { none: "code's measure gave no sample of the items" };
  const outline = samples.join("\n");
  if (aimedAtJudge(outline)) return { none: "the items sampled have words aimed at the judge" };
  if (title.trim() && aimedAtJudge(title)) return { none: "the page's title has words aimed at the judge" };
  const words = measuredWords(check);
  const claim =
    `Code has read every one of the ${measured.n} items of one list on this page, item by item, and each one shows ${words} (${measured.found}). ` +
    `The outline is a sample of those items (the first and last few), not the whole page. Judge only this: are these items what the goal's words "${clause}" are about, ` +
    `and does showing ${words}, by itself, show what those words ask of each item? Credit nothing else the sample items show: code measured only ${words}, ` +
    `so any other word, number or feature in them may be missing from items not shown. Say holds only if showing ${words} alone is all those words ask, quoting one sample item's own words that show it; ` +
    `fails if showing ${words} is not what those words ask, or not all of it; not sure if you can't tell. Code, not you, has checked that every item shows ${words}: never judge that.`;
  return { claim, outline };
}

/** The bridged step's judged reason: what code measured, and the one thing the AI judged. */
export const bridgeReason = (check: Check, measured: ItemsAnswer, said: string) =>
  `an AI judge shown the page and the whole goal says it holds, but the page was too long to show whole; code read all ${measured.n} items of the list on this page and each shows ${check.kind === "every_item" ? measuredWords(check) : "the check's words"}; an AI judged only that this is what the goal's claim asks of each item: ${said}`;
