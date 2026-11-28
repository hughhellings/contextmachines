/**
 * A count the goal asks to be right without giving its number ("tick off eggs, and that the count of what's left is
 * right"): read by code from the goal's own words, so every card of the goal gets the same outcome whatever shape an
 * AI gave it. What it counts is one side of a list of tick boxes: the items still to do ("left", "remaining") or the
 * ones done ("completed", "ticked"). It never gives a number: the number is worked out from the page's own tick
 * boxes (outcome.ts listCount). Pure; no site's words.
 */

/** The side words as one alternation each (a regular expression's source), for the page's own reader too (outcome.ts countersBy). */
export const LEFT_ALTS = String.raw`(?:left|remaining|remain|open|active|outstanding|pending|incomplete|unfinished|uncompleted|undone|unchecked|unticked|to\s+do)`;
export const DONE_ALTS = String.raw`(?:done|completed?|finished|checked|ticked)`;
/** A count's words that name what is still to do ("items left", "remaining tasks"). */
export const LEFT_WORDS = new RegExp(String.raw`(?:^|[^\p{L}])${LEFT_ALTS}(?:$|[^\p{L}])`, "iu");
/** A count's words that name what is done ("completed", "ticked"). */
export const DONE_WORDS = new RegExp(String.raw`(?:^|[^\p{L}])${DONE_ALTS}(?:$|[^\p{L}])`, "iu");
/** A goal that asks for a count to be right ("the count of what's left is right"), not one that only reads it. */
export const RIGHT_WORDS = /(?:^|[^\p{L}])(?:right|correct|correctly|accurate|accurately|matches|match|matching|adds\s+up|add\s+up|up\s+to\s+date|updates?|updated|consistent)(?:$|[^\p{L}])/iu;
/** Any number the goal gives itself, in digits or words: then the goal's number is the count, never the list's. */
export const GOAL_NUMBER = /\p{N}|(?:^|[^\p{L}])(?:zero|none|no|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|hundred|dozen|couple|single|both|half|once|twice|first|second|third|last)(?:$|[^\p{L}])/iu;

/** The nouns that name a count itself ("the count of", "the number of"). */
export const COUNT_NOUNS = ["count", "counts", "number", "numbers", "total", "totals", "tally", "tallies", "counter", "counters"];
/** The nouns that name a list's items themselves, never words an item shows. */
export const TALLY_ITEM_NOUNS = ["item", "items", "todo", "todos", "task", "tasks", "entry", "entries", "row", "rows", "result", "results", "record", "records", "thing", "things", "one", "ones"];

export type OpenCount = { side: "left" | "done"; words: string; start: number; end: number };

/** Where a goal's sentence breaks into clauses. */
const CUT = /[.;!?,:]+(?=\s|$)|\b(?:and\s+then|and|then|but|also)\b/giu;
const NAMES_COUNT = /\b(?:(?:count|number|total|tally|counter)\s+of\s+|how\s+many\s+)/iu;
/** What a count's words end on before the claim about them ("what's left is right": "is"). */
const TAIL = /(?:\s+(?:is|are|was|were|be|should|shows?|stays?|still|now|always|being|gets?|looks?|reads?|says?|that))+\s*$/iu;

/**
 * The goal's count with no number that it asks to be right, or nothing: a count named ("the count of …", "the number
 * of …", "how many …") whose words hold one side word, either a left word or a done word (never both), in a clause
 * that says it is right, in a goal that gives no number at all. `words` are the goal's own words after "of" (or "how
 * many"), cut at the right word or the clause's end; `start` and `end` are the clause's place in the goal. Pure.
 */
export function openCount(goal: string): OpenCount | undefined {
  if (!goal || GOAL_NUMBER.test(goal)) return undefined;
  const cuts = [...goal.matchAll(CUT)].map((m) => [m.index!, m.index! + m[0].length] as const);
  let from = 0;
  for (const [a, b] of [...cuts, [goal.length, goal.length] as const]) {
    const clause = goal.slice(from, a);
    const start = from;
    from = b;
    const m = NAMES_COUNT.exec(clause);
    if (!m || !RIGHT_WORDS.test(clause)) continue;
    let rest = clause.slice(m.index + m[0].length);
    const right = RIGHT_WORDS.exec(rest);
    if (right) rest = rest.slice(0, right.index);
    const words = rest.replace(TAIL, "").replace(/[\s"“”‘’'()]+$/u, "").replace(/^[\s"“”‘’'()]+/u, "").replace(/\s+/g, " ").trim();
    if (!words || words.split(" ").length > 8) continue;
    const left = LEFT_WORDS.test(words);
    const done = DONE_WORDS.test(words);
    if (left === done) continue;
    const lead = /^\s*/.exec(clause)![0].length;
    return { side: left ? "left" : "done", words, start: start + lead, end: start + clause.replace(/\s+$/, "").length };
  }
  return undefined;
}

/** A word list's content words, lower case, its grammar words left out. */
const GRAMMAR = new Set(["the", "a", "an", "of", "on", "in", "at", "to", "for", "and", "or", "is", "are", "be", "that", "this", "it", "its", "s", "what", "whats", "what's", "still"]);
export const tallyWords = (s: string): string[] =>
  s
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter((w) => w && !GRAMMAR.has(w));

/** The side a count's words name ("items left": left), or nothing when they name neither or both. Pure. */
export function sideOf(words: string): "left" | "done" | undefined {
  const left = LEFT_WORDS.test(words);
  const done = DONE_WORDS.test(words);
  return left === done ? undefined : left ? "left" : "done";
}
