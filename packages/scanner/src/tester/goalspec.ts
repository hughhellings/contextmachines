/**
 * The goal card: the goal read ONCE into what it does (actions), whether it changes the site (effect)
 * and what must be true at the end (outcomes), so every wording of the same goal is checked the same way.
 *
 * The AI writes the card's actions, effect and outcomes (one ask, schema-checked JSON). CODE writes the rest:
 * - tokens: every quoted string, number, money amount and quantifier word in the goal, copied verbatim;
 * - token coverage (the critic's guard): every token must appear in some outcome, and no outcome may name a
 *   number, money amount or quantifier the goal didn't give. A card that breaks it is asked again once, with
 *   why; a second miss (or no AI) gets a card built by code from the tokens, which covers them by construction.
 *   A card can never drop a quantifier or a value the goal named;
 * - effect can only add: the AI's effect is raised to what the goal's own words already ask today
 *   (a change to a record, a save or keep, a file to download), never lowered;
 * - the cache key: the normalised sentence, the host and CARD_RULES_VERSION. Normalising never touches
 *   quoted text, digits or money, so "£45.17", "45.17" and "£45.71" are three goals, and a card is never
 *   used on another host.
 * Nothing here decides a verdict: it is read, shown ("I will check: …"), cached and saved with the test.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { withoutDescribed, withoutReported } from "./claimwords.ts";
import { asksItemMade, goalAsks, withoutAskedItem } from "./intent.ts";
import { changesRecord, saysKeep } from "./keep-words.ts";
import { ITEM_NOUN, type GoalCard, type GoalOutcome } from "./goalspec-types.ts";
import { reportedClauses } from "./reported.ts";
import { COUNT_NOUNS, openCount, sideOf, TALLY_ITEM_NOUNS, tallyWords } from "./tally.ts";

export type { GoalCard, GoalOutcome } from "./goalspec-types.ts";

/** The rules a card was read under: a card read under other rules is never reused (cache or saved test). */
export const CARD_RULES_VERSION = 6;

export const OUTCOME_KINDS = ["text", "value", "count", "quantified", "state", "reach", "download"] as const;
export const QUANTIFIERS = ["every", "all", "each", "only", "no", "exactly", "at least"] as const;
type Quantifier = (typeof QUANTIFIERS)[number];
const EFFECTS = ["look", "write", "download"] as const;

// ---------------------------------------------------------------------------------------------
// Tokens, by code.

/** A quoted span: "…", “…”, ‘…’, or '…' that isn't an apostrophe (it's, I'd). */
const QUOTED = /"([^"\n]{1,200})"|“([^”\n]{1,200})”|‘([^’\n]{1,200})’|(?<![\p{L}\p{N}])'([^'\n]{1,200})'(?![\p{L}\p{N}])/gu;
const CURRENCY = "[£$€¥₹]";
const CODES = "(?:USD|EUR|GBP|JPY|INR|CAD|AUD|CHF)";
const NUM = String.raw`\d+(?:[.,]\d+)*`;
/** A money amount: a currency sign or code before or after a number. */
const MONEY = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${CURRENCY}\s?${NUM}|${CODES}\s?${NUM}|${NUM}\s?(?:${CURRENCY}|${CODES}(?![\p{L}])))(?![\p{N}_]|[.,]\d)`, "gu");
/**
 * A name made of words and a number joined by hyphens ("Apache-2.0", "GPL-3.0-or-later", "INV-12"): one token, as
 * written, never its number alone. It starts with a letter, so a range ("2-3") or a count ("3-day") isn't one.
 */
const HYPHEN_NAME = String.raw`\p{L}[\p{L}\p{N}]*(?:-[\p{L}\p{N}]+)*-\d+(?:[.,]\d+)*(?:-[\p{L}\p{N}]+)*`;
/** A number on its own: not part of a word or a name (v3, mp3, 2nd, 3D); a hyphenated name ("Apache-2.0") is kept whole. */
const NUMBER = new RegExp(String.raw`(?<![\p{L}\p{N}_.,])(?:${HYPHEN_NAME}|${NUM}%?)(?![\p{L}\p{N}_]|[.,]\d)`, "gu");
/** A hyphenated name's token (HYPHEN_NAME): a name, never a count or amount. */
const isHyphenName = (t: string) => /^\p{L}/u.test(t);
const UNITS: Record<string, number> = { zero: 0, one: 1, once: 1, two: 2, twice: 2, both: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const NUMBER_WORD = new RegExp(String.raw`\b(?:(${Object.keys(TENS).join("|")})(?:-(${Object.keys(UNITS).slice(1, 10).join("|")}))?|(${Object.keys(UNITS).join("|")}))\b(?!-)`, "giu");
/** "one" that isn't a count: "the one in London", "one of his quotes", "any one". */
const NOT_A_COUNT_BEFORE = /\b(?:the|this|that|which|any|each|every|no|some|another|a|an|no|only)\s+$/i;
const NOT_A_COUNT_AFTER = /^\s+(?:of|another|by|or|day|more)\b/i;
const QUANTIFIER_WORD = /\b(every|all|each|only|no|exactly)\b(?!-)/giu;
/** A number said with a unit of repeating or waiting ("3 times", "2 seconds"): an action's, so an action may carry it. */
const ACTION_UNIT = /^\s*(?:times?|x\b|seconds?|secs?|s\b|minutes?|mins?|ms|milliseconds?|hours?)\b/i;
/**
 * "at least" said right before a count ("at least one release", "at least 3 results"): a lower bound, a quantifier
 * token. Never before a number of repeats or of waiting ("at least 2 seconds", "at least once", "twice"): an action's.
 */
const AT_LEAST = /\bat\s+least\b(?!-)/giu;
const REPEAT_WORD = /^(?:once|twice)$/i;

type TokenKind = "quote" | "money" | "number" | "quantifier";
export interface Token {
  /** As the goal writes it. */
  text: string;
  kind: TokenKind;
  /** The form tokens are compared by: digits for a number word, no thousands commas, a quantifier lower case; a quote and money as written. */
  canon: string;
  /** A number said with a unit of repeating or waiting: an action may carry it. */
  actionUnit?: true;
}

const blank = (s: string) => s.replace(/[^\n]/g, " ");

/** A number's compared form: "1,000" is 1000, "45.17" stays itself. */
function numberCanon(n: string): string {
  return /^\d{1,3}(?:,\d{3})+(?:\.\d+)?%?$/.test(n) ? n.replace(/,/g, "") : n;
}
function moneyCanon(m: string): string {
  return m.replace(/\s+/g, "");
}
function wordNumber(w: string, unit?: string): number {
  const l = w.toLowerCase();
  return (TENS[l] ?? UNITS[l] ?? 0) + (unit ? (UNITS[unit.toLowerCase()] ?? 0) : 0);
}

/** A capitalised word inside a sentence ("It's Only the Himalayas"): a name's, not a quantifier. */
function inName(text: string, at: number, word: string): boolean {
  if (!/^\p{Lu}/u.test(word) || (word.length > 1 && word === word.toUpperCase())) return false;
  const before = text.slice(0, at).replace(/\s+$/, "");
  return before.length > 0 && !/[.!?;:"(\[“‘>]$/.test(before);
}

/** The number words of a text that are counts ("three", "twenty-one"), never "the one in London" or a name's word. */
function wordNumbers(text: string): { at: number; word: string; canon: string }[] {
  const out: { at: number; word: string; canon: string }[] = [];
  for (const m of text.matchAll(NUMBER_WORD)) {
    const word = m[0];
    const end = m.index! + word.length;
    if (/^one$/i.test(word) && (NOT_A_COUNT_BEFORE.test(text.slice(0, m.index!)) || NOT_A_COUNT_AFTER.test(text.slice(end)))) continue;
    if (inName(text, m.index!, word)) continue;
    out.push({ at: m.index!, word, canon: String(wordNumber(m[1] ?? m[3] ?? word, m[2])) });
  }
  return out;
}

/** One place a token stands in the goal: where (the quote mark, for a quote) and how long, as written. */
interface Hit {
  at: number;
  len: number;
  t: Token;
}

/** Every place a token stands in the goal, in order (a token said twice is two hits). Pure. */
function tokenHits(goal: string): Hit[] {
  const found: Hit[] = [];
  let rest = goal;
  for (const m of goal.matchAll(QUOTED)) {
    const inner = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    if (!inner.trim()) continue;
    found.push({ at: m.index!, len: m[0].length, t: { text: inner, kind: "quote", canon: inner } });
    rest = rest.slice(0, m.index!) + blank(m[0]) + rest.slice(m.index! + m[0].length);
  }
  for (const m of rest.matchAll(MONEY)) {
    found.push({ at: m.index!, len: m[0].length, t: { text: m[0], kind: "money", canon: moneyCanon(m[0]) } });
    rest = rest.slice(0, m.index!) + blank(m[0]) + rest.slice(m.index! + m[0].length);
  }
  const unitAfter = (end: number) => ACTION_UNIT.test(rest.slice(end));
  for (const m of rest.matchAll(NUMBER)) found.push({ at: m.index!, len: m[0].length, t: { text: m[0], kind: "number", canon: numberCanon(m[0]), ...(unitAfter(m.index! + m[0].length) ? { actionUnit: true as const } : {}) } });
  for (const w of wordNumbers(rest)) found.push({ at: w.at, len: w.word.length, t: { text: w.word, kind: "number", canon: w.canon, ...(unitAfter(w.at + w.word.length) ? { actionUnit: true as const } : {}) } });
  for (const m of rest.matchAll(QUANTIFIER_WORD)) {
    if (inName(rest, m.index!, m[0])) continue;
    found.push({ at: m.index!, len: m[0].length, t: { text: m[0], kind: "quantifier", canon: m[0].toLowerCase() } });
  }
  for (const m of rest.matchAll(AT_LEAST)) {
    if (inName(rest, m.index!, m[0])) continue;
    const end = m.index! + m[0].length;
    const gap = /^\s+/.exec(rest.slice(end))?.[0].length ?? 0;
    // The count right after it: a number token of the goal, never a repeat or a wait.
    const count = gap ? found.find((x) => x.t.kind === "number" && x.at === end + gap) : undefined;
    if (!count || count.t.actionUnit || REPEAT_WORD.test(count.t.text)) continue;
    found.push({ at: m.index!, len: m[0].length, t: { text: m[0], kind: "quantifier", canon: "at least" } });
  }
  return found.sort((a, b) => a.at - b.at);
}

/** Every token of a goal, in order, each once (by what the goal writes). Pure. */
export function goalTokenList(goal: string): Token[] {
  const seen = new Set<string>();
  const out: Token[] = [];
  for (const { t } of tokenHits(goal)) {
    const key = `${t.kind}:${t.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** The goal's tokens as a card holds them: verbatim, in order. Pure. */
export const goalTokens = (goal: string): string[] => goalTokenList(goal).map((t) => t.text);

/** The tokens' compared forms, as a set: two wordings with the same set must get the same outcomes. Pure. */
export function tokenSet(goal: string): string[] {
  return [...new Set(goalTokenList(goal).map((t) => `${t.kind === "quantifier" ? "q" : t.kind === "quote" ? "t" : "n"}:${t.canon}`))].sort();
}

// ---------------------------------------------------------------------------------------------
// Coverage: every token in an outcome, nothing in an outcome the goal didn't give.

const outcomeTexts = (o: GoalOutcome) => [o.target, o.value, o.place, o.scope].filter((s): s is string => typeof s === "string" && s.length > 0);

/** The numbers and money amounts a piece of text names, compared forms (money also as its bare number). */
function numbersIn(text: string): { money: string[]; numbers: string[] } {
  const money: string[] = [];
  const numbers: string[] = [];
  let rest = text;
  for (const m of text.matchAll(MONEY)) {
    money.push(moneyCanon(m[0]));
    const bare = /\d+(?:[.,]\d+)*/.exec(m[0]);
    if (bare) numbers.push(numberCanon(bare[0]));
    rest = rest.slice(0, m.index!) + blank(m[0]) + rest.slice(m.index! + m[0].length);
  }
  for (const m of rest.matchAll(NUMBER)) numbers.push(numberCanon(m[0]));
  for (const w of wordNumbers(rest)) numbers.push(w.canon);
  return { money, numbers };
}

/** The goal's tokens that no outcome carries (and no action, for a "3 times" number). Pure. */
export function uncoveredTokens(card: Pick<GoalCard, "goal" | "outcomes" | "actions">): string[] {
  const texts = card.outcomes.flatMap(outcomeTexts);
  const inTexts = texts.map(numbersIn);
  const inActions = card.actions.map(numbersIn);
  // A token every mention of which is an action's (the control pressed, how many to add): an action may carry it.
  const ofActions = readByCode(card.goal).actionTokens;
  const inAnAction = (t: Token) => ofActions.has(t.text) && (t.kind === "quote" ? card.actions.some((a) => a.includes(t.text)) : t.kind === "money" ? inActions.some((n) => n.money.includes(t.canon)) : inActions.some((n) => n.numbers.includes(t.canon)));
  // A quantifier inside a reported claim ("it says that each value has an owner") is covered by a text outcome holding
  // the whole claim: the claim may hold two ("…and there can only be one owner"), an outcome carries one.
  const reported = reportedClauses(card.goal).filter((r) => card.outcomes.some((o) => o.kind === "text" && holdsWords(o.target, r.content)));
  const hits = tokenHits(card.goal);
  const inHeldClaim = (t: Token) => reported.length > 0 && hits.filter((h) => h.t.kind === t.kind && h.t.text === t.text).every((h) => reported.some((r) => h.at >= r.start && h.at < r.end));
  // A hyphenated name ("Apache-2.0") an outcome writes split, its parts in one outcome ("Apache licence", "2.0").
  const splitName = (t: Token) =>
    isHyphenName(t.text) &&
    card.outcomes.some((o) => {
      const all = outcomeTexts(o).join(" ");
      return t.text.split("-").every((part) => holdsWords(all, part) || (/^\d/.test(part) && numbersIn(all).numbers.includes(numberCanon(part))));
    });
  const missing: string[] = [];
  for (const t of goalTokenList(card.goal)) {
    const ok =
      t.kind === "quote"
        ? texts.some((s) => s.includes(t.text))
        : t.kind === "money"
          ? inTexts.some((n) => n.money.includes(t.canon))
          : t.kind === "quantifier"
            ? card.outcomes.some((o) => o.quantifier === t.canon) || inHeldClaim(t) || (t.canon === "at least" && card.outcomes.some((o) => o.kind === "quantified" && Boolean(o.value) && holdsWords(o.value!, "at least")))
            : card.outcomes.some((o) => o.count !== undefined && String(o.count) === t.canon) || inTexts.some((n) => n.numbers.includes(t.canon)) || Boolean(t.actionUnit && inActions.some((n) => n.numbers.includes(t.canon))) || splitName(t);
    if (!ok && !inAnAction(t)) missing.push(t.text);
  }
  return missing;
}

/** What an outcome names that the goal never gave: a number, money amount or quantifier. Pure. */
export function addedTokens(card: Pick<GoalCard, "goal" | "outcomes">): string[] {
  const tokens = goalTokenList(card.goal);
  // A quoted span's own digits are the goal's too ("Save 20%").
  const quoted = tokens.filter((t) => t.kind === "quote").map((t) => numbersIn(t.text));
  // A hyphenated name's own number ("2.0" of "Apache-2.0") is the goal's too, as uncoveredTokens lets it be written split.
  const nameParts = tokens.filter((t) => t.kind === "number" && isHyphenName(t.text)).flatMap((t) => t.text.split("-").filter((p) => /^\d/.test(p)).map(numberCanon));
  const numbers = new Set([...tokens.filter((t) => t.kind === "number").map((t) => t.canon), ...nameParts, ...tokens.filter((t) => t.kind === "money").map((t) => numbersIn(t.text).numbers).flat(), ...quoted.flatMap((q) => q.numbers)]);
  const money = new Set([...tokens.filter((t) => t.kind === "money").map((t) => t.canon), ...quoted.flatMap((q) => q.money)]);
  const quants = new Set(tokens.filter((t) => t.kind === "quantifier").map((t) => t.canon));
  const added: string[] = [];
  for (const o of card.outcomes) {
    if (o.quantifier && !quants.has(o.quantifier)) added.push(o.quantifier);
    if (o.count !== undefined && !numbers.has(String(o.count))) added.push(String(o.count));
    for (const s of outcomeTexts(o)) {
      const n = numbersIn(s);
      for (const m of n.money) if (!money.has(m)) added.push(m);
      for (const x of n.numbers) if (!numbers.has(x)) added.push(x);
    }
  }
  return [...new Set(added)];
}

/** Why a card can't be used (its tokens, its shape), or undefined. Pure. */
export function cardProblem(card: GoalCard): string | undefined {
  if (!card.outcomes.length) return "it has no outcome";
  const missing = uncoveredTokens(card);
  if (missing.length) return `its outcomes leave out what the goal names: ${missing.map((t) => JSON.stringify(t)).join(", ")}; every quoted text, number, money amount and quantifier word of the goal must be in an outcome, exactly as written`;
  const added = addedTokens(card);
  if (added.length) return `its outcomes name what the goal never gave: ${added.map((t) => JSON.stringify(t)).join(", ")}; take them out`;
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Effect: the goal's own words set the floor.

/** A clause of the goal that starts with download or export and names no button or link: a file must come. */
function asksForFile(goal: string): boolean {
  return goalClauses(goal).some((c) => /^(?:download|export)\b/i.test(c) && !/\b(?:button|link|page|section|menu|tab)s?\b/i.test(c));
}

/** A goal's clauses, quotes masked, lead words dropped. */
function goalClauses(goal: string): string[] {
  const words = goal.replace(QUOTED, " x ").replace(/\s+/g, " ");
  return words
    .split(/[.;!?>]+(?:\s|$)|,\s*(?=\p{L})|\b(?:and\s+then|and|then|after\s+that|afterwards)\b/iu)
    .map((c) => c.trim().replace(/^(?:(?:please|first|next|now|also|finally|could\s+you|can\s+you|would\s+you)\s+)+/i, "").trim())
    .filter(Boolean);
}

/**
 * The least effect the goal's own words ask for, by today's word rules (strictest wins): a change or save
 * the proof already asks for (goalAsks), a keep (saysKeep), a verb that changes a record (changesRecord,
 * which today keeps a goal from being view-only), a file. A card's own "look" never lowers it. Pure.
 */
export function effectFloor(goal: string): GoalCard["effect"] {
  if (asksForFile(goal)) return "download";
  const verbs = verbsOf(goal);
  // A keep said in the goal's own words: a save word the page is only said to say ("the docs say it saves your
  // settings") is the page's; "still there", "still shows" and "come back" are the goal's ask, wherever they stand.
  const keeps = saysKeep(withoutReported(goal)) || STILL_KEPT.test(goal);
  if (goalAsks(verbs).changes || asksItemMade(goal) || keeps || changesRecord(verbs) || SWITCHED.test(verbs)) return "write";
  return "look";
}
/** A goal's ask that something lasts, said as a state ("is still there", "still shows", "comes back"). */
const STILL_KEPT = /\bstill\s+(?:there|shows?|showing|listed)\b|\bcomes?\s+back\b/i;

/** A control switched on or off ("turn the Notifications switch on", "flip it on"): a change, however it is worded. */
const SWITCHED = /\b(?:turn|switch|flip)\s+(?:[\p{L}\p{N}'’-]+\s+){0,3}?(?:on|off)\b/iu;
/** The goal's change words as nouns or states: after a determiner ("the book", "every order", "an edit link"), as a state ("is marked longterm"). */
const NOUN_USE = /\b((?:the|a|an|this|that|these|those|my|your|his|her|its|our|their|every|each|all|no|any|some|per|one|of)\s+(?:\p{Lu}[\p{L}\p{N}'’-]*\s+){0,2})(\p{Ll}[\p{L}'’-]*)(?![\p{L}'’-])/gu;
/** A capitalised name after a determiner that names a part of the page ("the Orders table", "the Archive tab"): a place, not a verb. */
const NAME_USE = /\b((?:the|a|an|this|that|its|their|your|my)\s+)((?:\p{Lu}[\p{L}\p{N}'’-]*\s+){1,3})(?=(?:table|section|list|column|page|tab|panel|area|box|grid|category|filter|view)s?\b)/gu;
/** "the add button": a control the goal presses, named by its words; kept. */
const CONTROL_NAME = /^the\s+$/i;
const CONTROL_NOUN = /^\s+(?:button|link|icon|control|menu|option|switch|toggle)s?\b/i;
const STATE_USE = /\b((?:is|are|was|were|be|been|being|gets?|got)\s+(?:(?:now|still|not|already|all)\s+)?)(\p{Ll}[\p{L}'’-]*ed)\b/gu;
/** "follow the link" moves to a page; "I'd like to" is a wish. */
const NOT_A_CHANGE = /\bfollow(?:s|ed|ing)?(?=\s+(?:the|a|an|this|that|its|his|her|their)\s+(?:\S+\s+)?links?\b)|\b(?:i'd|i\s+would|we'd|we\s+would|i|we)\s+like\b/giu;

/**
 * The goal's words as the effect floor reads them: quoted names, what the page is said to say, and change
 * words used as nouns or states left out ("open the book", "check every order is Paid", "is marked
 * longterm"), so only a verb the goal itself asks for raises the floor. A capitalised word after a
 * determiner is a control's name ("press the Delete button") and is kept. Pure.
 */
function verbsOf(goal: string): string {
  // What the page is said to say or show ("says you can apply online", "shows Croatia joined in 2013") is the page's
  // words, not the goal's, to the next instruction (claimwords.ts); a noun's describing participle ("the film marked
  // as") is a description. Quotes go first, so a quoted "and" never ends a reported span.
  return withoutAskedItem(withoutDescribed(withoutReported(goal.replace(QUOTED, " x "))), goal)
    .replace(NOT_A_CHANGE, " ")
    .replace(NAME_USE, (_m, det: string) => `${det}x `)
    .replace(NOUN_USE, (m, det: string, _w: string, at: number, all: string) => (CONTROL_NAME.test(det) && CONTROL_NOUN.test(all.slice(at + m.length)) ? m : `${det}x`))
    .replace(STATE_USE, (_m, link: string) => `${link}x`);
}

const RANK: Record<GoalCard["effect"], number> = { look: 0, write: 1, download: 2 };
const stricter = (a: GoalCard["effect"], b: GoalCard["effect"]) => (RANK[a] >= RANK[b] ? a : b);

// ---------------------------------------------------------------------------------------------
// The AI's card.

export const GOAL_CARD_SCHEMA = {
  type: "object",
  properties: {
    actions: { type: "array", items: { type: "string" }, description: "What the goal does, in order, each a short phrase starting with a verb (\"open the Travel category\"). Not the checks. At most 12." },
    effect: { type: "string", enum: [...EFFECTS], description: "look: only opens, finds, reads or checks; write: adds, changes, saves, sends, deletes or switches something the site keeps; download: a file must be downloaded." },
    outcomes: {
      type: "array",
      description: "What must be true at the end, one per thing the goal says to check. At most 8.",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...OUTCOME_KINDS], description: "text: the page shows words; value: a named thing has a value (a price, a date, a number); count: how many of something; quantified: every/all/each/only/no/exactly of a list; state: a control is on, checked, selected, expanded; reach: the page reached is the outcome; download: a file came" },
          target: { type: "string", description: "What is checked, in the goal's words (\"price\", \"Delete button\", \"Notifications switch\", \"release\"), or the words to show for text" },
          value: { type: "string", description: "The value or words it must have, exactly as the goal writes them (\"£45.17\", \"March 14, 1879\", \"on\"); empty when the goal gives none" },
          quantifier: { type: "string", enum: [...QUANTIFIERS, ""], description: "The goal's own quantifier word for this outcome; empty when it uses none" },
          count: { type: "integer", description: "The number the goal gives for a count (three = 3); 0 when it gives none" },
          scope: { type: "string", description: "The list, table, column or section it is in, when the goal says; empty otherwise" },
          place: { type: "string", description: "The page the goal opens that the outcome must be on (the book's page, the product's page), or, only with a scope, the row or entry of that table or list the outcome is in (\"Team plan\" in the plans table); empty for an item inside the page the goal acts on (a question it expands, a box it ticks) when no table or list is named; empty when the goal names none" },
        },
        required: ["kind", "target", "value", "quantifier", "count", "scope", "place"],
        additionalProperties: false,
      },
    },
  },
  required: ["actions", "effect", "outcomes"],
  additionalProperties: false,
} as const;

export const GOAL_CARD_SYSTEM = `You read a software test's goal into a goal card: what it does (actions), whether it changes the site (effect), and what must be true at the end (outcomes). You see only the goal, never the site. Rules:
- Every quoted text, number, money amount and quantifier word (every, all, each, only, no, exactly, at least) in the goal must appear in an outcome, exactly as the goal writes it: a price "£45.17" stays "£45.17", a date stays as written, a quantifier goes in the quantifier field. Never round, convert or drop one.
- Never add a number, amount or quantifier the goal doesn't give. A goal that names no value gets an outcome with an empty value.
- Two wordings of the same goal (terse, polite, vague) get the same outcomes: ignore greetings and thanks.
- place: the page the goal opens that the outcome must be on (the book's page, the product's page, the person's page), when the goal names one.
- A goal that only asks to get somewhere gets one reach outcome naming where.
- actions are only what the goal does to the page (open, press, type, choose); reading, finding or checking what shows is not an action, so a goal that only checks has no actions. A quoted button, link or page the goal presses or opens is an action, never an outcome.
- effect is look when the goal only opens, reads or checks, even when it names a thing like an order, a book or an edit link. A goal that asks to be given, shown or found something to read or watch ("give me the latest post", "show me a new video") only looks.
- target is the words to find, without the goal's lead words ("check", "make sure", "it says"), and said once: when the words to show are the target, leave value empty.
- A quantifier inside what the page is said to say ('it says that every…', 'lists the rule that each…') is part of the words to find: kind text, target the whole reported words, the quantifier in its field.
- every/all/each/no/only: target is the words each item must show ("every order is Paid" → "Paid"; "no task is overdue" → "overdue"; "only pears is listed" → "pears"), never the goal's whole clause.
- A count of every item ("the cart has 2 items") is kind count, target "items", count 2, scope "cart"; a count of one name ("pears is listed twice") has that name as target.
- A lower bound on how many items are listed ("at least 3 results", "at least one release") is kind count, quantifier "at least", and the number as count. A lower bound on one thing's value (a rating, a length, an age: "rated at least 4 stars") is not a count: keep "at least" in the quantifier field, but the kind is value, never count.
- scope is the section, table, list or column the goal names ("the Delivery section says…" → "Delivery section"). place is only a page the goal opens; an item inside a named table or list is no page: it is that table's or list's row, so scope names the table or list and place names the row as the goal writes it ("the plans table says the Team plan has 10 seats" → target "seats", value "10", scope "plans table", place "Team plan").
- A bound on the value of every item ("every room sleeps at least 2") is one quantified outcome: quantifier every, target the value's name ("guests"), value the bound as the goal writes it ("at least 2"). Never a separate value outcome for the bound.
- Plan no steps and say nothing about the site. Answer only with the JSON asked for.`;

/** The card's question: the goal, and why the last card was sent back. */
export function cardQuestion(goal: string, problem?: string): string {
  return [`Goal: ${goal}`, ...(problem ? [`Your last card couldn't be used: ${problem}. Fix it.`] : [])].join("\n\n");
}

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function outcomeFrom(v: unknown): GoalOutcome | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  const kind = OUTCOME_KINDS.find((k) => k === r.kind);
  const target = str(r.target);
  if (!kind || !target) return undefined;
  const value = str(r.value);
  const quantifier = QUANTIFIERS.find((q) => q === (typeof r.quantifier === "string" ? r.quantifier.toLowerCase() : ""));
  const count = Number.isInteger(r.count) && (r.count as number) > 0 && (r.count as number) <= 100000 ? (r.count as number) : undefined;
  const scope = str(r.scope);
  const place = str(r.place);
  const side = kind === "count" && (r.side === "left" || r.side === "done") ? r.side : undefined;
  return tidy({ kind, target, ...(value ? { value } : {}), ...(quantifier ? { quantifier } : {}), ...(count !== undefined ? { count } : {}), ...(scope ? { scope } : {}), ...(place ? { place } : {}), ...(side ? { side } : {}) });
}

const plainWords = (s: string) => s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
const holdsWords = (hay: string, needle: string) => {
  const n = plainWords(needle);
  return Boolean(n) && new RegExp(`(^|[^\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(plainWords(hay));
};
/** A quantified target written as the goal's whole clause ("task is overdue", "order is marked Paid"): the words each item must show. */
const CLAUSE_TARGET = /^(?:[\p{L}\p{N}'’-]+\s+){1,4}?(?:is|are|was|were)\s+(?:(?:now|still|all)\s+)?(?:(?:marked|labelled|labeled|tagged|shown|listed|set)\s+(?:as\s+)?)?(?!(?:a|an|the|not|no)\b)([\p{L}\p{N}][^]*)$/iu;

/**
 * An outcome's own words tidied, the same for every card: a text outcome says its words once (a value
 * that repeats its target, or holds it, is the target), and a quantified target that is the goal's whole
 * clause becomes the words each item must show. Pure.
 */
function tidy(o: GoalOutcome): GoalOutcome {
  if ((o.kind === "text" || o.kind === "reach") && o.value) {
    const { value, ...rest } = o;
    if (holdsWords(value, o.target)) return { ...rest, target: value };
    if (holdsWords(o.target, value)) return rest;
  }
  if (o.kind === "quantified") {
    const m = CLAUSE_TARGET.exec(o.target);
    if (m?.[1] && !EXISTENCE.test(m[1].trim())) return { ...o, target: m[1].trim() };
  }
  return o;
}

/**
 * A card from the AI's answer, its tokens, goal and host filled in by code and its effect raised to the
 * goal's floor; undefined when the answer isn't one. Token coverage is checked apart (cardProblem). Pure.
 */
export function cardFrom(answer: unknown, goal: string, host: string): GoalCard | undefined {
  if (!answer || typeof answer !== "object") return undefined;
  const r = answer as Record<string, unknown>;
  const effect = EFFECTS.find((e) => e === r.effect);
  if (!effect || !Array.isArray(r.outcomes) || !Array.isArray(r.actions)) return undefined;
  // An outcome's side is written by code only (countOpenSettled), never taken from an AI's answer.
  const outcomes = r.outcomes.slice(0, 8).map((v) => {
    const o = outcomeFrom(v);
    if (!o?.side) return o;
    const { side: _side, ...rest } = o;
    return rest;
  });
  if (!outcomes.length || outcomes.some((o) => !o)) return undefined;
  const actions = r.actions.slice(0, 12).map((a) => str(a)).filter(Boolean);
  return settle({ version: 1, goal, host: host.toLowerCase(), actions, effect, outcomes: outcomes as GoalOutcome[], tokens: goalTokens(goal) });
}

/**
 * The card as every card is read, whoever wrote it: its effect raised to the goal's floor; a download goal
 * given a file outcome; a quoted control the goal presses or opens never an outcome (it shows before the
 * press); and, for a goal that only looks (no clause of it does anything), no actions, so the page as it
 * is is the claim. Pure; settling a settled card changes nothing.
 */
function settle(card: GoalCard): GoalCard {
  const effect = stricter(card.effect, effectFloor(card.goal));
  const read = readByCode(card.goal);
  // A control's text outcome goes only where an action already names that control (the token is kept there).
  const acts = card.actions.map(plainWords);
  const controls = new Set([...read.actionTokens].map(plainWords).filter((t) => acts.some((a) => a.includes(t))));
  let outcomes = card.outcomes.map(tidy).filter((o) => !(o.kind === "text" && !o.value && !o.scope && controls.has(plainWords(o.target))));
  outcomes = countsSettled(outcomes, card.goal, read);
  outcomes = reportedSettled(outcomes, card.goal, read);
  outcomes = countOpenSettled(outcomes, card.goal);
  if (effect === "download" && !outcomes.some((o) => o.kind === "download")) outcomes = [...outcomes, { kind: "download" as const, target: "a downloaded file" }];
  const actions = effect === "look" && !read.actions.length ? [] : card.actions;
  return { ...card, effect, actions, outcomes };
}

/** Every number the goal says, in figures or words ("3", "three", "twice"), in order. */
function numbersSaid(goal: string): number[] {
  const out: { at: number; n: number }[] = [];
  for (const m of goal.matchAll(NUMBER)) if (!isHyphenName(m[0])) out.push({ at: m.index!, n: Number(m[0].replace(/[,%]/g, "")) });
  for (const m of goal.matchAll(NUMBER_WORD)) {
    const w = m[0].toLowerCase();
    const n = m[3] ? UNITS[m[3].toLowerCase()] : (TENS[m[1]!.toLowerCase()] ?? 0) + (m[2] ? UNITS[m[2].toLowerCase()]! : 0);
    if (n !== undefined && w !== "one") out.push({ at: m.index!, n });
  }
  return out.sort((a, b) => a.at - b.at).map((x) => x.n);
}
const numberOf = (t: string) => (/^\d+$/.test(t) ? Number(t) : UNITS[t.toLowerCase()]);
/**
 * A count outcome (an AI's) read against the code's own reading of the goal:
 *  - its number and words are a line the code reads as text ("check it says 2 items left": the count of items showing
 *    "items left" is the words "2 items left"): that text outcome instead;
 *  - its number is said once in the goal, and only as an action's ("Add three todos (milk, eggs, bread)", then a check
 *    of something else): how much to do, not an outcome to check at the end, so dropped.
 * A count the code reads too, or whose number the goal says in its claim, stays. Pure.
 */
function countsSettled(outcomes: GoalOutcome[], goal: string, read: CodeReading): GoalOutcome[] {
  const said = numbersSaid(goal);
  const actionNumbers = new Set([...read.actionTokens].map(numberOf).filter((n): n is number => n !== undefined));
  const out: GoalOutcome[] = [];
  for (const o of outcomes) {
    if (o.kind !== "count" || o.count === undefined || read.outcomes.some((c) => c.kind === "count" && c.count === o.count)) {
      out.push(o);
      continue;
    }
    const words = plainWords(o.target);
    const text = read.outcomes.find((c) => c.kind === "text" && !c.value && new RegExp(`(?<![\\p{L}\\p{N}])${o.count}\\s+${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(plainWords(c.target)));
    if (text) {
      if (!out.some((x) => x.kind === "text" && plainWords(x.target) === plainWords(text.target))) out.push({ ...text });
      continue;
    }
    if (actionNumbers.has(o.count) && said.filter((n) => n === o.count).length === 1) continue;
    out.push(o);
  }
  return oneText(out);
}

/** Two outcomes the same text: one. */
const oneText = (out: GoalOutcome[]) => out.filter((o, i) => o.kind !== "text" || out.findIndex((x) => x.kind === "text" && plainWords(x.target) === plainWords(o.target) && x.scope === o.scope && x.value === o.value) === i);

/** An item the goal opens, by name ("go to What Is Ownership?", "open the chapter Understanding Ownership"). */
const OPENED = /^(?:go\s+to|open|visit|navigate\s+to)\s+(?:the\s+)?(?:(?:chapter|page|section|article|entry)\s+)?(.+?)(?:\s+(?:page|chapter|section|article))?$/i;

/** The page a claim's subject names ("the Ownership page", "the Returns article"): a capitalised or quoted name, or nothing. */
function namedPage(subject: string): string | undefined {
  const m = /(?<![\p{L}\p{N}])the\s+((?:[\p{L}\p{N}"“”‘’'?-]+\s+){0,7}?[\p{L}\p{N}"“”‘’'?-]+)\s+(?:page|chapter|article)(?![\p{L}\p{N}])/iu.exec(subject);
  const name = m ? clean(m[1]!) : "";
  return name && /^[\p{Lu}"“‘']/u.test(name) ? name : undefined;
}

/** The last item the goal opens by name before offset `at`: a capitalised or quoted name of up to 8 words, or nothing. */
function placeBefore(goal: string, at: number, read: CodeReading): string | undefined {
  let place: string | undefined;
  let from = 0;
  for (const a of read.actions) {
    const where = goal.indexOf(a, from);
    if (where < 0 || where >= at) continue;
    from = where + a.length;
    const m = OPENED.exec(a.trim());
    const name = m ? clean(m[1]!) : "";
    if (name && /[\p{Lu}"“‘']/u.test(name) && words(name).length <= 8) place = name;
  }
  return place;
}

/**
 * A reported claim ("check it lists the rule that each value in Rust has an owner", reported.ts) is one text to find:
 * the whole reported words, written by code from the goal's own words, its quantifier kept only as data. It takes the
 * place of every outcome that read it (a text, a value, a count or every-item check holding the whole claim, or one
 * carrying the claim's quantifier with its words inside the claim), whoever wrote the card; a claim the card left out
 * is added. A quantified or count outcome whose quantifier word the goal also says outside every reported claim is
 * never replaced: that word is a claim of its own. Its place is the item the goal opens by name before it, else the
 * named page its subject is ("check the Ownership page says that…"); its scope is the section its subject or its words
 * name. Both read by code only, so every card of the goal gets the same. Pure; settling a settled card changes nothing.
 */
function reportedSettled(outcomes: GoalOutcome[], goal: string, read: CodeReading): GoalOutcome[] {
  let out = outcomes;
  const claims = reportedClauses(goal);
  // The goal with its claims blanked: words said here are a check of their own ("check the header shows Free delivery").
  let outside = goal;
  for (const r of claims) outside = outside.slice(0, r.start) + " ".repeat(r.end - r.start) + outside.slice(r.end);
  for (const r of claims) {
    const reads = (o: GoalOutcome) => {
      if (!(o.kind === "text" || o.kind === "value" || o.kind === "count" || o.kind === "quantified")) return false;
      if (holdsWords(o.target, r.content) || Boolean(o.value && holdsWords(o.value, r.content))) return true;
      const inside = holdsWords(r.content, o.target) && (!o.value || holdsWords(r.content, o.value)) && (o.count === undefined || new RegExp(String.raw`(?<![\p{N}.,])${o.count}(?![\p{N}])`, "u").test(r.content));
      return inside && !holdsWords(outside, o.target) && (!o.quantifier || o.quantifier === r.quantifier);
    };
    const subject = goal.slice(r.subjectStart, r.start);
    const scope = scopeIn(subject) ?? scopeIn(r.content);
    const place = placeBefore(goal, r.start, read) ?? namedPage(subject);
    const claim = tidy({ kind: "text", target: r.content, quantifier: r.quantifier, ...(scope ? { scope } : {}), ...(place ? { place } : {}) });
    const first = out.findIndex(reads);
    out = first < 0 ? [...out, claim] : out.flatMap((o, i) => (i === first ? [claim] : reads(o) ? [] : [o]));
  }
  return oneText(out);
}

/**
 * A count the goal asks to be right with no number ("…and that the count of what's left is right", tally.ts openCount)
 * is one outcome, written by code: a count of the clause's own words, with the side they name (left or done) and the
 * scope the clause itself names, and no number, value, quantifier or place. The number is worked out from the list's
 * own tick boxes at the end (outcome.ts listCount), never by an AI. It takes the place of every outcome that read the
 * same clause, whoever wrote the card: a count with no number, a value with no value, a text with no value, or a
 * quantified that isn't "at least", whose target's words are only the clause's words, the count nouns, the item
 * nouns and side words of the clause's side, and that names the same side (or is the clause's words). The first such outcome's place is taken, the rest
 * are dropped; none: the outcome is added. Outcomes about something else ("eggs ticked") stay. Pure; settling a
 * settled card changes nothing.
 */
function countOpenSettled(outcomes: GoalOutcome[], goal: string): GoalOutcome[] {
  const open = openCount(goal);
  if (!open) return outcomes;
  const clause = goal.slice(open.start, open.end);
  const scope = scopeIn(clause);
  const code: GoalOutcome = { kind: "count", target: open.words, side: open.side, ...(scope ? { scope } : {}) };
  const allowed = new Set([...tallyWords(clause), ...COUNT_NOUNS, ...TALLY_ITEM_NOUNS]);
  // A side word of the same side is the clause's word said another way ("remaining" for "left").
  const sameSide = (w: string) => sideOf(w) === open.side;
  const reads = (o: GoalOutcome) => {
    const shape = (o.kind === "count" && o.count === undefined) || ((o.kind === "value" || o.kind === "text") && !o.value) || (o.kind === "quantified" && o.quantifier !== "at least");
    if (!shape) return false;
    if (plainWords(o.target) === plainWords(open.words)) return true;
    const ws = tallyWords(o.target);
    return ws.length > 0 && ws.every((w) => allowed.has(w) || sameSide(w)) && sideOf(o.target) === open.side;
  };
  const first = outcomes.findIndex(reads);
  return first < 0 ? [...outcomes, code] : outcomes.flatMap((o, i) => (i === first ? [code] : reads(o) ? [] : [o]));
}

// ---------------------------------------------------------------------------------------------
// The goal read by code: its clauses, what each token is in its clause, and the card built from that. A token
// the code can't read with certainty gets no outcome (the run's own measured checks decide, as with no card):
// a guessed outcome only ever lowers a good page or, for "no", holds on any page.

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December|Sept|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
/** A date as people write one ("March 14, 1879", "4 July", "July 2024"): one value, whatever numbers it holds. */
const DATE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?:${MONTHS})\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:${MONTHS})(?:,?\s+\d{4})?|(?:${MONTHS})\s+\d{4})(?![\p{L}\p{N}])`, "gu");
/** Where a goal's sentence breaks into clauses ("…, and check …"); a date's comma ("March 14, 1879") never. */
const CLAUSE_CUT = new RegExp(String.raw`[.;!?>]+(?=\s|$)|,\s*(?=\p{L})|(?<!(?:${MONTHS})\.?\s+\d{1,2}(?:st|nd|rd|th)?),\s+(?=\d)|\b(?:and\s+then|and|then|after\s+that|afterwards)\b`, "gu");
const CHECK_LEAD = /^(?:check|verify|confirm|ensure|make\s+sure|see|expect|assert)\b\s*(?:that\s+)?/i;
const LEAD = /^(?:(?:please|first|next|now|also|finally|then|so|just|kindly|could\s+you|can\s+you|would\s+you|will\s+you)\s+)+/i;
const GREETING = /^(?:hi|hello|hey|thanks|thank\s+you|many\s+thanks|cheers|good\s+(?:morning|afternoon|evening))\b/i;
/** A clause about the person, not the site ("I'd like to test the search"). */
const ASIDE = /^(?:i|i'd|i'm|i'll|i've|we|we'd|we're|let's)(?![\p{L}'’])/iu;
const CHECK = /^(?:check|verify|confirm|ensure|make\s+sure|see|expect|assert|that)\b/i;
/** Reading does nothing to the page ("Look at the releases table", "Read the introduction"). */
const READING = /^(?:look|read|view)\b/i;
/** A clause that states what is true ("it is on", "its price is £5"): a claim, never a thing to do. */
const CLAIM = /^(?:(?:it|they|there|he|she|this|these|those)\s+(?:is|are|was|were|has|have|shows?|says?|lists?|reads?|costs?|includes?|contains?|mentions?|displays?|appears?|now)\b|(?:it['’]s|its|his|her|their)\s+\p{Ll})/iu;
/** The imperative verbs of a test's goal: a clause that starts with one does something. */
const VERB =
  /^(?:open|click|press|tap|hit|push|type|enter|fill|put|paste|write|search|find|go|visit|navigate|browse|follow|select|choose|pick|add|remove|delete|mark|complete|tick|untick|uncheck|turn|toggle|switch|flip|scroll|filter|sort|submit|save|send|buy|order|pay|archive|upload|download|export|import|expand|collapse|close|accept|reject|dismiss|run|wait|hover|drag|drop|move|edit|change|rename|update|set|clear|log|sign|use|create|start|stop|play|pause|refresh|reload|reopen|return|empty|apply|book|cancel|subscribe|unsubscribe|share|like|star|pin|rate|reply|comment|invite|join|enable|disable|reset|record|register|post|publish|attach|assign|approve|copy|print|zoom|increase|decrease|try|get|load|leave|look|read|view)\b/i;
/** A control verb whose object is the control or page itself: its quoted name is what is pressed or opened, never an outcome. */
const CONTROL_VERB = /^(?:press|click|tap|hit|push|open|select|choose|pick|go\s+to|visit|navigate\s+to|switch\s+to|follow|expand|collapse|close|dismiss|delete|remove|archive)\b(?:\s+on\b)?/i;
const PREPOSITION = /^(?:with|into|in|to|for|from|by|as|of|under|beside|next|near|onto|at|than|and|or)$/i;
/** The nouns that name a part of a page, for an outcome's scope ("the Delivery section", "the Orders table"). */
const SCOPE_NOUN = "section|table|list|column|panel|tab|area|grid";
const SCOPE_STOP = /^(?:is|are|was|were|be|has|have|says?|shows?|lists?|in|on|of|at|to|for|from|by|with|the|a|an|and|or|that|this|it|its|every|each|all|no|only|exactly)$/i;
const SCOPE = new RegExp(String.raw`\bthe\s+((?:[\p{L}\p{N}'’-]+\s+){1,4}?)(${SCOPE_NOUN})\b`, "giu");
const SCOPE_STRUCTURAL = /^(?:the|a|an|of|in|on|at|this|that|section|table|column|col|list|page|area|panel|part|box|region|block|tab|grid|listing|card)$/i;
const QUOTE_SPAN = String.raw`"[^"\n]+"|“[^”\n]+”|‘[^’\n]+’|'[^'\n]+'`;
const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}'’-]*`;

type ClauseKind = "action" | "check" | "claim" | "reading" | "aside" | "other";
interface Clause {
  start: number;
  end: number;
  kind: ClauseKind;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const unquote = (s: string) => s.trim().replace(/^["“‘']|["”’']$/g, "").trim();
const clean = (s: string) => s.replace(/[\s,.;:!?)(]+$/g, "").replace(/^[\s,(]+/, "").replace(/\s+/g, " ").trim();

/** The goal's clauses, by where they stand in it: what each is (a thing to do, a check, a claim, an aside). Pure. */
function clausesOf(goal: string): Clause[] {
  let masked = goal;
  for (const m of goal.matchAll(QUOTED)) masked = masked.slice(0, m.index!) + m[0].replace(/[^\n]/g, "x") + masked.slice(m.index! + m[0].length);
  const hits = tokenHits(goal);
  const out: Clause[] = [];
  let from = 0;
  const cuts = [...masked.matchAll(CLAUSE_CUT)].map((m) => [m.index!, m.index! + m[0].length] as const);
  for (const [a, b] of [...cuts, [masked.length, masked.length] as const]) {
    const raw = goal.slice(from, a);
    const lead = /^\s*/.exec(raw)![0].length;
    const body = raw.slice(lead).replace(LEAD, "");
    const start = from + lead + (raw.length - lead - body.length);
    const end = from + raw.replace(/\s+$/, "").length;
    from = b;
    if (end <= start) continue;
    const text = goal.slice(start, end);
    const hasHit = hits.some((h) => h.at >= start && h.at < end);
    const kind: ClauseKind = GREETING.test(text) && words(text).length <= 6 ? "aside" : ASIDE.test(text) ? "aside" : CHECK.test(text) ? "check" : READING.test(text) ? "reading" : CLAIM.test(text) ? "claim" : VERB.test(text) ? "action" : "other";
    // A short piece with no verb and no token is part of the clause before it ("milk, eggs and bread", "England and Wales").
    const last = out.at(-1);
    // So is a quoted name listed after a thing to do ("Add the notes "Alpha 9" and "Beta 4"").
    if (kind === "other" && words(text).length <= 3 && last && (!hasHit || (last.kind === "action" && /^["“‘']/.test(text)))) {
      last.end = end;
      continue;
    }
    out.push({ start, end, kind });
  }
  return out;
}

/** The section, table or list a piece of the goal names ("the Delivery section", "the Action column of the table"). */
function scopeIn(text: string): string | undefined {
  for (const m of text.matchAll(SCOPE)) {
    const name = words(m[1]!);
    if (name.some((w) => SCOPE_STOP.test(w)) || !name.some((w) => !SCOPE_STRUCTURAL.test(w))) continue;
    return `${name.join(" ")} ${m[2]}`;
  }
  return undefined;
}

/** The label a value stands beside, from the words before it ("check its price is" → "price"), or nothing when there is none. */
function labelBefore(pre: string): string | undefined {
  let s = pre.replace(/\s+/g, " ").trim().replace(LEAD, "");
  s = s.replace(CHECK_LEAD, "");
  s = s.replace(/^(?:it|the\s+\S+|this\s+\S+|that\s+\S+)\s+(?:says?|shows?|lists?|includes?|mentions?|displays?|reads?|tells?\s+(?:me|you))\s+(?:that\s+)?/i, "");
  s = s.replace(/^(?:he|she|it|they)\s+(?:is|was|are|were)\s+/i, "").replace(/^there\s+(?:is|are|was|were)\s+/i, "");
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(/\s*(?:\b(?:is|are|was|were|be|costs?|priced|shown|set|listed|marked|reads?|says?|shows?|equals?|of|at|as|in|on|to|for|from|now|still|exactly|about)|[:=–—-])\s*$/i, "");
  }
  s = s.replace(/^(?:(?:the|its|his|her|their|a|an|this|that|my|your|our|it|they)\s+)+/i, "").trim();
  if (!s || /^(?:it|they|this|that|he|she)$/i.test(s) || words(s).length > 5 || /["“”‘’:;,()!?]/.test(s)) return undefined;
  return s;
}

/** What a quantifier says of each item ("every order is Paid" → "Paid"; "every row offers only an edit link" → "edit"), or nothing when unsure. */
function predicateAfter(post: string, q: Quantifier): string | undefined {
  const tail = clean(post);
  const only = new RegExp(String.raw`^(?:of\s+(?:the\s+)?)?(?:${WORD}\s+){1,6}?(?:has|have|offers?|shows?|lists?|contains?|includes?|displays?)\s+only\s+(.+)$`, "iu").exec(tail);
  if (only) return onlyObject(only[1]!);
  const link = new RegExp(String.raw`^(?:of\s+(?:the\s+)?)?(?:${WORD}\s+){1,6}?(?:is|are|was|were)\s+(?:(?:now|still|all)\s+)?(?:(?:marked|labelled|labeled|tagged|shown|listed|set)\s+(?:as\s+)?)?(.+)$`, "iu").exec(tail);
  const says = new RegExp(String.raw`^(?:of\s+(?:the\s+)?)?(?:${WORD}\s+){1,6}?(?:says?|reads?|shows?|displays?)\s+(.+)$`, "iu").exec(tail);
  const pred = clean((link ?? says)?.[1] ?? "");
  if (!pred) return undefined;
  const quoted = new RegExp(String.raw`^(?:${QUOTE_SPAN})$`, "u").test(pred);
  if (quoted) return unquote(pred);
  // An attribute ("has a price", "is a vegetarian dish") or a negation isn't words an item shows.
  if (/^(?:a|an|the|some|any|not|no|never)\b/i.test(pred) || /\b(?:is|are|was|were|and|or|than)\b/i.test(pred) || /["“”‘’]/.test(pred)) return undefined;
  if (words(pred).length > (q === "no" ? 2 : 4) || EXISTENCE.test(pred)) return undefined;
  return pred;
}

/** Words that say a thing is there, not what it shows: "no error is shown" is about the page, never each item's words. */
const EXISTENCE = /^(?:shown|listed|visible|displayed|there|present|left|available|showing|missing|empty|hidden|gone|here)$/i;

/** What "only" allows ("only an edit link" → "edit", "only "pears"" → "pears"): one word or a quote, or nothing. */
function onlyObject(s: string): string | undefined {
  const m = new RegExp(String.raw`^(?:an?\s+|the\s+)?(${QUOTE_SPAN}|${WORD})(?:\s+(?:link|button|option|label|badge|tag|icon|item|entry)s?)?$`, "iu").exec(clean(s));
  return m ? unquote(m[1]!) : undefined;
}

export interface CodeReading {
  outcomes: GoalOutcome[];
  /** The goal's clauses that do something, as written. */
  actions: string[];
  /** Tokens every mention of which is an action's: a control pressed or opened, a number of times or things to add. */
  actionTokens: Set<string>;
}

const READ_CACHE = new Map<string, CodeReading>();

/** The goal read by code into outcomes and actions (see the section's head). Pure (memoised). */
export function readByCode(goal: string): CodeReading {
  const hit = READ_CACHE.get(goal);
  if (hit) return hit;
  const r = readGoalByCode(goal);
  if (READ_CACHE.size > 200) READ_CACHE.clear();
  READ_CACHE.set(goal, r);
  return r;
}

function readGoalByCode(goal: string): CodeReading {
  const clauses = clausesOf(goal);
  const hits = tokenHits(goal);
  const clauseAt = (at: number) => clauses.find((c) => at >= c.start && at < c.end);
  const outcomes: GoalOutcome[] = [];
  const done = new Set<Hit>();
  const actionHit = new Set<Hit>();
  const claimClauses = new Set<Clause>();
  const add = (o: GoalOutcome) => {
    const key = JSON.stringify(o);
    if (!outcomes.some((x) => JSON.stringify(x) === key)) outcomes.push(o);
  };
  const scopeFor = (c: Clause, wide: boolean) => scopeIn(goal.slice(c.start, c.end)) ?? (wide ? scopeIn(goal) : undefined);
  const quoteHitIn = (from: number, to: number) => hits.find((h) => h.t.kind === "quote" && h.at >= from && h.at + h.len <= to);

  // Where each hit stands: an action's (inside a clause that does something), or a claim's (an outcome).
  for (const h of hits) {
    const c = clauseAt(h.at);
    if (!c) continue;
    if (c.kind === "action") {
      if (h.t.kind !== "quote") {
        actionHit.add(h);
        continue;
      }
      const pre = goal.slice(c.start, h.at);
      const verb = CONTROL_VERB.exec(pre);
      const between = verb ? words(pre.slice(verb[0].length)) : [];
      if (verb && between.length <= 3 && !between.some((w) => PREPOSITION.test(w))) actionHit.add(h);
    } else if (c.kind === "other") claimClauses.add(c);
  }

  // Quantifiers first: they may read a quote ("only "pears" is listed") or a count ("exactly once").
  for (const h of hits.filter((x) => x.t.kind === "quantifier")) {
    const c = clauseAt(h.at);
    if (!c || c.kind === "action" || c.kind === "aside") continue;
    const q = h.t.canon as Quantifier;
    const pre = goal.slice(c.start, h.at);
    const post = goal.slice(h.at + h.len, c.end);
    const scope = scopeFor(c, true);
    let target: string | undefined;
    if (q === "exactly" || q === "at least") continue; // read with the number after it
    if (q === "only") {
      const a = new RegExp(String.raw`^\s+(${QUOTE_SPAN}|${WORD})\s+(?:(?:is|are)\s+(?:(?:now|still)\s+)?(?:listed|shown|left|visible|displayed|showing|there|present|selected)|left|listed|shown|showing|remaining|remains?)\b`, "iu").exec(post) ?? new RegExp(String.raw`^\s+(${QUOTE_SPAN}|${WORD})\s*[.!?]?\s*$`, "iu").exec(post);
      if (a) target = unquote(a[1]!);
      else if (/\b(?:has|have|offers?|shows?|lists?|contains?|includes?|displays?)\s+$/i.test(pre)) target = onlyObject(post);
    } else if (!/^\s+(?:longer|more|less|matter|one|of\s+them)\b/i.test(post) && !(q === "all" && wordNumbers(post).some((w) => /^\s*$/.test(post.slice(0, w.at))))) {
      target = predicateAfter(post, q);
    }
    if (!target) continue;
    const quote = quoteHitIn(h.at, c.end);
    if (quote && unquote(goal.slice(quote.at, quote.at + quote.len)) === target) done.add(quote);
    add({ kind: "quantified", target, quantifier: q, ...(scope ? { scope } : {}) });
    done.add(h);
  }

  // Numbers and money amounts.
  for (const h of hits.filter((x) => x.t.kind === "number" || x.t.kind === "money")) {
    if (done.has(h) || actionHit.has(h)) continue;
    const c = clauseAt(h.at);
    if (!c || c.kind === "aside") continue;
    const clause = goal.slice(c.start, c.end);
    const date = [...clause.matchAll(DATE)].find((m) => c.start + m.index! <= h.at && h.at < c.start + m.index! + m[0].length);
    const at = date ? c.start + date.index! : h.at;
    // The value as written: the date it is part of, or the whole word it stands in ("GPL-3.0").
    const wordAt = date ? at : h.at - /[^\s,;!?()"“”‘]*$/u.exec(goal.slice(c.start, h.at))![0].length;
    const word = date ? date[0] : /^[^\s,;!?()"“”’]*/u.exec(goal.slice(wordAt))![0].replace(/[.:]+$/, "") || h.t.text;
    const pre = goal.slice(c.start, wordAt);
    const post = goal.slice(wordAt + word.length, c.end);
    const cover = (o: GoalOutcome) => {
      add(o);
      for (const x of hits) if (x.at >= wordAt && x.at < wordAt + word.length && x.t.kind !== "quote") done.add(x);
      done.add(h);
    };
    const tail = clean(post);
    // "it says 2 items left": the words the page is said to say, as they stand.
    if (/\b(?:says?|reads?|shows?|displays?)\s+(?:that\s+)?$/i.test(pre) || (!clean(pre.replace(LEAD, "")) && tail && !/s$/i.test(words(tail).at(-1) ?? ""))) {
      const text = clean(`${word} ${tail}`);
      if (words(text).length <= 6 && !/["“”‘’]/.test(text)) cover({ kind: "text", target: text });
      continue;
    }
    if (h.t.kind === "number" && !date) {
      // How many: of the items that show a name ("pears is listed twice", ""pears" has exactly one row"), or of every item ("the cart has 2 items").
      // "exactly 2", "at least 2": the quantifier said right before the number is read with it.
      const bound = /\bexactly\s+$/i.test(pre) ? ("exactly" as const) : /\bat\s+least\s+$/i.test(pre) ? ("at least" as const) : undefined;
      const boundHit = bound ? hits.filter((x) => x.t.kind === "quantifier" && x.t.canon === bound && x.at >= c.start && x.at < h.at).at(-1) : undefined;
      // "at least" only where it is the goal's token (a count follows it); else the count is the goal's number alone, as before.
      const q = bound === "at least" && !boundHit ? undefined : bound;
      const countOf = (target: string, scope: string | undefined) => {
        cover({ kind: "count", target, count: Number(h.t.canon), ...(q ? { quantifier: q } : {}), ...(scope ? { scope } : {}) });
        if (boundHit) done.add(boundHit);
      };
      if (/^\d+$/.test(h.t.canon)) {
        const times = /^(?:once|twice)$/i.test(h.t.text) || /^\s+times?\b/i.test(post);
        if (times) {
          const body = pre.replace(LEAD, "").replace(CHECK_LEAD, "");
          const subj = new RegExp(String.raw`(?:^|\s)(${QUOTE_SPAN}|(?:the\s+)?${WORD})\s+(?:(?:is|are)\s+(?:listed|shown|there|displayed|visible|present)|appears?|shows?\s+up|occurs?)\s+(?:exactly\s+)?$`, "iu").exec(body);
          const name = subj ? unquote(subj[1]!).replace(/^(?:the|a|an)\s+/i, "") : "";
          if (name && !/^(?:it|they|this|that|he|she)$/i.test(name)) {
            const q = quoteHitIn(c.start + (pre.length - body.length) + subj!.index!, h.at);
            if (q) done.add(q);
            countOf(name, scopeFor(c, true));
          }
          continue;
        }
        const noun = new RegExp(String.raw`^\s+(${WORD})(.*)$`, "iu").exec(post);
        if (noun && ITEM_NOUN.test(noun[1]!)) {
          const rest = clean(noun[2]!);
          const inside = new RegExp(String.raw`^(?:in|on)\s+(?:the|your|my)\s+((?:${WORD}\s*){1,3})$`, "iu").exec(rest);
          const quoted = new RegExp(String.raw`(${QUOTE_SPAN})\s+(?:has|have|is\s+in|appears\s+in)\s+(?:(?:exactly|at\s+least)\s+)?$`, "iu").exec(pre);
          const holder = new RegExp(String.raw`(?:the|your|my)\s+((?:${WORD}\s+){0,2}${WORD})\s+(?:has|have|shows?|lists?|contains?|holds?)\s+(?:(?:exactly|at\s+least)\s+)?$`, "iu").exec(pre);
          const there = /\bthere\s+(?:is|are)\s+(?:now\s+)?(?:(?:exactly|at\s+least)\s+)?$/i.test(pre);
          if (quoted && (!rest || scopeIn(rest) || inside)) {
            const q = quoteHitIn(c.start + quoted.index!, h.at);
            if (q) done.add(q);
            countOf(unquote(quoted[1]!), scopeIn(rest) ?? (inside ? clean(inside[1]!) : undefined));
          } else if ((holder || there) && (!rest || inside)) {
            const container = holder ? holder[1]! : inside ? clean(inside[1]!) : "";
            const scope = container && words(container).some((w) => !SCOPE_STRUCTURAL.test(w)) ? container : undefined;
            if (!holder || !inside) countOf(noun[1]!, scope);
          }
        }
        // Any other "N things" ("three Delete buttons", "3 videos") counts things the page's items don't name: unmeasured.
        if (noun) continue;
      }
    }
    // A value beside its label ("its price is £45.17", "born March 14, 1879", "the license is shown as GPL-3.0").
    if (h.t.kind === "money" || date || !/[\p{L}]/u.test(tail)) {
      const label = labelBefore(pre);
      if (label) cover({ kind: "value", target: label, value: word, ...(scopeIn(clause) ? { scope: scopeIn(clause)! } : {}) });
    }
  }

  // Quoted words: an outcome's text, unless the goal presses or opens what they name.
  for (const h of hits.filter((x) => x.t.kind === "quote")) {
    if (done.has(h) || actionHit.has(h)) continue;
    const c = clauseAt(h.at);
    if (!c || c.kind === "aside") continue;
    // The section a check names is where its words must show; an action's clause names where to act, not where to look.
    const scope = c.kind === "action" ? undefined : scopeIn(goal.slice(c.start, c.end));
    add({ kind: "text", target: h.t.text, ...(scope ? { scope } : {}) });
  }

  // Tokens every mention of which is an action's.
  const byText = new Map<string, boolean>();
  for (const h of hits) byText.set(h.t.text, (byText.get(h.t.text) ?? true) && actionHit.has(h));
  const actionTokens = new Set([...byText].filter(([, a]) => a).map(([t]) => t));

  // A clause with an outcome's token and no verb is a claim ("price £45.17", "born 1815"), never a thing to do.
  const actions = clauses
    .filter((c) => c.kind === "action" || (c.kind === "other" && !(claimClauses.has(c) && hits.some((x) => x.at >= c.start && x.at < c.end && !actionHit.has(x)))))
    .map((c) => goal.slice(c.start, c.end).replace(/\s+/g, " ").trim().slice(0, 200))
    .slice(0, 12);
  return { outcomes: outcomes.slice(0, 8), actions, actionTokens };
}

/**
 * A card built by code from the goal's own words (the fallback with no AI card): one outcome per token it
 * reads with certainty, the actions the goal's clauses name, the effect at the goal's floor. A token it can't
 * read is left out (see the section's head), so this card may cover fewer tokens than an AI's must. Pure.
 */
export function cardByCode(goal: string, host: string): GoalCard {
  const read = readByCode(goal);
  return settle({ version: 1, goal, host: host.toLowerCase(), actions: read.actions, effect: effectFloor(goal), outcomes: read.outcomes, tokens: goalTokens(goal) });
}

// ---------------------------------------------------------------------------------------------
// Reading a goal: ask, check, ask again once, else by code.

export type CardHow = "ai" | "asked again" | "code";

/**
 * The goal read into a card: `ask` is one AI ask (its answer's parsed JSON; `problem` says why the last was
 * sent back). A card that fails token coverage is asked again once; a second miss, an answer that isn't a
 * card, or an ask that throws gets the card by code. `problems` says what was sent back.
 */
export async function readGoal(goal: string, host: string, ask?: (problem?: string) => Promise<unknown>): Promise<{ card: GoalCard; how: CardHow; problems: string[] }> {
  const problems: string[] = [];
  if (ask) {
    let problem: string | undefined;
    for (const again of [false, true]) {
      let card: GoalCard | undefined;
      try {
        card = cardFrom(await ask(problem), goal, host);
      } catch {
        card = undefined;
      }
      problem = card ? cardProblem(card) : "the answer wasn't a goal card";
      if (card && !problem) return { card, how: again ? "asked again" : "ai", problems };
      problems.push(problem!);
    }
  }
  return { card: cardByCode(goal, host), how: "code", problems };
}

// ---------------------------------------------------------------------------------------------
// A card read back (a cache, a saved test): checked as strictly as one made.

/** A card as stored, or undefined when it isn't one. Pure. */
export function goalCardFrom(v: unknown): GoalCard | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  if (r.version !== 1 || typeof r.goal !== "string" || typeof r.host !== "string" || !Array.isArray(r.tokens) || !r.tokens.every((t) => typeof t === "string")) return undefined;
  const effect = EFFECTS.find((e) => e === r.effect);
  if (!effect || !Array.isArray(r.outcomes) || !Array.isArray(r.actions)) return undefined;
  const outcomes = r.outcomes.map(outcomeFrom);
  if (!outcomes.length || outcomes.some((o) => !o)) return undefined;
  return { version: 1, goal: r.goal, host: r.host, actions: r.actions.map((a) => str(a)).filter(Boolean), effect, outcomes: outcomes as GoalOutcome[], tokens: r.tokens as string[] };
}

/**
 * A stored card for this goal on this host: the same host, the same normalised sentence, and token coverage
 * holding for THIS goal's own wording (its tokens re-read by code); the card then carries this goal. Pure.
 */
export function reusable(card: GoalCard | undefined, goal: string, host: string): GoalCard | undefined {
  if (!card || card.host !== host.toLowerCase() || normalGoal(card.goal) !== normalGoal(goal)) return undefined;
  const now = settle({ ...card, goal, tokens: goalTokens(goal) });
  return cardProblem(now) ? undefined : now;
}

/**
 * The goal as a cache key reads it: spaces collapsed, ending punctuation dropped, letters lower-cased
 * outside quotes. Quoted text, digits and money are never touched. Pure.
 */
export function normalGoal(goal: string): string {
  const text = goal.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "").trim();
  let out = "";
  let last = 0;
  for (const m of text.matchAll(QUOTED)) {
    out += text.slice(last, m.index!).toLowerCase() + m[0];
    last = m.index! + m[0].length;
  }
  return out + text.slice(last).toLowerCase();
}

/** The cache key: the normalised sentence, the host and the card rules. Pure. */
export function cardKey(goal: string, host: string): string {
  return createHash("sha256").update(JSON.stringify([CARD_RULES_VERSION, host.toLowerCase(), normalGoal(goal)])).digest("hex");
}

const CACHE_MAX = 500;

/** The card cached for this goal on this host, or undefined. A broken cache file is read as empty. */
export function cachedCard(file: string, goal: string, host: string): GoalCard | undefined {
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown; rules?: unknown; cards?: Record<string, unknown> };
    if (data.version !== 1 || !data.cards || typeof data.cards !== "object") return undefined;
    return reusable(goalCardFrom(data.cards[cardKey(goal, host)]), goal, host);
  } catch {
    return undefined;
  }
}

/** Keeps a card for its goal and host (the newest CACHE_MAX). */
export function cacheCard(file: string, card: GoalCard): void {
  let cards: Record<string, unknown> = {};
  try {
    if (existsSync(file)) {
      const data = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown; cards?: Record<string, unknown> };
      if (data.version === 1 && data.cards && typeof data.cards === "object") cards = data.cards;
    }
  } catch {
    cards = {};
  }
  const key = cardKey(card.goal, card.host);
  delete cards[key];
  cards[key] = card;
  const keys = Object.keys(cards);
  for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_MAX))) delete cards[k];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 1, cards }, null, 1)}\n`);
}

// ---------------------------------------------------------------------------------------------
// The card in a person's words.

/** One outcome of the card in a person's words. Pure. */
export function outcomeWords(o: GoalOutcome): string {
  const on = o.place ? ` on ${o.place}` : "";
  const inside = o.scope ? ` in ${o.scope}` : "";
  switch (o.kind) {
    case "text":
      return `the page shows "${o.value ?? o.target}"${inside}${on}`;
    case "value":
      return o.value ? `${o.target} is ${o.value}${inside}${on}` : `${o.target} shows a value${inside}${on}`;
    case "count":
      return `${o.quantifier ? `${o.quantifier} ` : ""}${o.count ?? "a number of"} ${o.target}${o.value ? ` (${o.value})` : ""}${inside}${on}`;
    case "quantified":
      return `${o.quantifier ?? "each"}${o.count !== undefined ? ` ${o.count}` : ""} ${o.target}${o.value ? ` is ${o.value}` : ""}${inside}${on}`;
    case "state":
      return `${o.target} is ${o.value ?? "on"}${inside}${on}`;
    case "reach":
      return `it gets to ${o.target}${on}`;
    case "download":
      return `a file downloads${o.target && o.target !== "a downloaded file" ? ` (${o.target})` : ""}${on}`;
  }
}

/** "I will check: …", the line shown before a run. Pure. */
export function cardLine(card: GoalCard): string {
  const what = card.outcomes.length ? card.outcomes.map(outcomeWords).join("; ") : "what the steps measure (the goal names no exact text, number or amount)";
  const effect = card.effect === "write" ? " (this test changes the site)" : "";
  return `I will check: ${what}${effect}`.replace(/\s+/g, " ").trim();
}
