/**
 * One way to fold text before words are compared: what a page writes and what a test asks for may draw
 * the same words with other marks. A typographic apostrophe (’) and a straight one ('), curly and straight
 * double quotes, and the dash family (‐ ‑ ‒ – — −) are each one shape here; compatibility forms (a
 * non-breaking space, a ligature, a full-width letter) are their plain form (NFKC); runs of space are one
 * space. Only those shapes: letters, accents, digits and words must still match. "l’assurance" and
 * "l'assurance" are the same; "emploi" and "emplois", or "é" and "e", are not.
 *
 * The functions that run in the page (check.ts wordsOnScreen, nameStartsOnScreen) can't import this, so
 * they carry the same few lines; fold.test.ts holds them to this one.
 *
 * Also here: when a few wanted words must be found whole (textHas). A short token ("MIT", "EU", "OK",
 * five letters or fewer) or one written in capitals is matched as whole words, so "MIT" is never found in
 * "Submit" nor "EU" in "Europe". Case is never kept: "OK" and "Ok" are the same word.
 */

/** Single quote shapes: ‘ ’ ‚ ‛ ′ ʼ and the straight one. */
const SINGLE = /[‘’‚‛′ʼ]/g;
/** Double quote shapes: “ ” „ ‟ ″ and the straight one. */
const DOUBLE = /[“”„‟″]/g;
/** Dash shapes: ‐ ‑ ‒ – — ― and the minus sign. */
const DASH = /[‐‑‒–—―−]/g;

/**
 * Raised and lowered digits (² ³ ¹, ⁰-⁹, ₀-₉ and their signs): a footnote mark or a unit's power, never part
 * of the number before them. NFKC would make "£45¹" "£451"; they are set apart as a space first.
 */
const RAISED = /[\u00B2\u00B3\u00B9\u2070-\u209F]/g;

/**
 * Private-use characters (an icon font's glyph: a flag, a star drawn by a font): no letter or word of any
 * language, so a space, as a picture between words is.
 */
const PRIVATE_USE = /\p{Co}/gu;

/** The text with quote and dash shapes made one, compatibility forms made plain, icon-font glyphs a space, spaces run together. Case kept. Pure. */
export function fold(s: string): string {
  return s.replace(RAISED, " ").replace(PRIVATE_USE, " ").normalize("NFKC").replace(SINGLE, "'").replace(DOUBLE, '"').replace(DASH, "-").replace(/\s+/g, " ").trim();
}

/** fold, then lower case: how most checks compare words. Pure. */
export const foldLower = (s: string): string => fold(s).toLowerCase();

/** The letters and digits of a text, counted. */
const letters = (s: string) => (s.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Written in capitals: at least two letters, every letter a capital ("MIT", "USD", "BEST PICTURE"). Pure. */
export function allCaps(s: string): boolean {
  const ls = s.match(/\p{L}/gu) ?? [];
  return ls.length >= 2 && ls.every((c) => c === c.toUpperCase() && c !== c.toLowerCase());
}

/** How wanted words are looked for in a page's text: anywhere, as whole words, or as whole words with their case. */
export type TextMatch = "anywhere" | "words" | "case";

/**
 * The match a text_visible check's words need: whole words for a short or all-capital text. Case is never
 * kept: how a planner happens to write a word ("OK" or "Ok") must not change the verdict, and whole words
 * alone keep "MIT" out of "Submit". ("case" stays for a caller that asks for it.) Pure.
 */
export function matchFor(want: string): TextMatch {
  const w = fold(want);
  if (!w) return "anywhere";
  if (allCaps(w) || letters(w) <= 5) return "words";
  return "anywhere";
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The pattern that finds folded words whole: no letter or digit right before a start that is a letter or
 * digit, nor right after such an end ("£" still finds "£45", "v1." finds "v1.2"; "MIT" never finds "Submit"). Pure.
 */
export function wordsPattern(w: string, how: Exclude<TextMatch, "anywhere">): RegExp {
  const { source, flags } = wordsSource(w, how);
  return new RegExp(source, flags);
}

/**
 * A letter that bounds a word: any letter but those of scripts written without spaces between words (Han,
 * Hiragana, Katakana, Thai), where a word always sits right against the next ("東京へようこそ" holds "東京").
 */
const BOUND_LETTER = "[^\\P{L}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}]";

/**
 * wordsPattern's source and flags, to be carried into the page. A start or end that is a letter is bounded by
 * a letter or digit (BOUND_LETTER); a start that is a digit by those too, or a digit and a point or comma before
 * it ("17" never in "45.17"); an end that is a digit only by a digit, or a point or comma and a digit after it
 * ("45" never in "45.17"), so a unit may follow ("9:00" finds "9:00am", "5" finds "5km"). Pure.
 */
export function wordsSource(w: string, how: Exclude<TextMatch, "anywhere">): { source: string; flags: string } {
  const first = w[0] ?? "";
  const last = w.at(-1) ?? "";
  const isDigit = (c: string) => /\p{N}/u.test(c);
  const isLetter = (c: string) => /\p{L}/u.test(c);
  const head = isDigit(first) ? `(?<!${BOUND_LETTER}|\\p{N})(?<!\\p{N}[.,])` : isLetter(first) ? `(?<!${BOUND_LETTER}|\\p{N})` : "";
  const tail = isDigit(last) ? "(?!\\p{N})(?![.,]\\p{N})" : isLetter(last) ? `(?!${BOUND_LETTER}|\\p{N})` : "";
  return { source: `${head}${escape(w).replace(/ /g, "\\s+")}${tail}`, flags: how === "case" ? "u" : "iu" };
}

/**
 * Whether the text has the wanted words, both folded (fold): anywhere, case aside, for most words; as
 * whole words (no letter or digit right before or after) for a short or all-capital text; and with its
 * case too for a single all-capital token (matchFor). Pure.
 */
export function textHas(text: string, want: string, how: TextMatch = matchFor(want)): boolean {
  const w = fold(want);
  if (!w) return false;
  const t = fold(text);
  if (how === "anywhere") return t.toLowerCase().includes(w.toLowerCase());
  return wordsPattern(w, how).test(t);
}

/**
 * The shapes as pattern classes, written as escapes: a role query's pattern is carried in a selector, where
 * a bare quote mark would end it early.
 */
const SINGLE_CLASS = "[\\u0027\\u2018\\u2019\\u201A\\u201B\\u2032\\u02BC]";
const DOUBLE_CLASS = "[\\u0022\\u201C\\u201D\\u201E\\u201F\\u2033]";
const DASH_CLASS = "[\\u002D\\u2010-\\u2015\\u2212]";

/** Each quote or dash shape as a class of all of them, the rest escaped, spaces as any run of space: a name pattern. */
function shapeFree(name: string): string {
  const one = name.replace(SINGLE, "'").replace(DOUBLE, '"').replace(DASH, "-").replace(/\s+/g, " ").trim();
  return Array.from(one)
    .map((c) => (c === "'" ? SINGLE_CLASS : c === '"' ? DOUBLE_CLASS : c === "-" ? DASH_CLASS : c === " " ? "\\s+" : escape(c)))
    .join("");
}

/** Whether a name holds a quote or dash shape, so a plain string match could miss its twin. */
export const hasShapes = (name: string): boolean => /['"\-‐-―‘-‟′″ʼ−]/u.test(name);

/**
 * An accessible name as a role query takes it, with quote and dash shapes made alike: the name itself when
 * it holds none (the query is then as it always was), else a pattern that takes any shape of them.
 * `exact`: the whole name, case kept (as an exact query); else part of the name, case aside (as a plain one). Pure.
 */
export function nameQuery(name: string, exact = false): string | RegExp {
  if (!hasShapes(name)) return name;
  const body = shapeFree(name);
  return exact ? new RegExp(`^\\s*${body}\\s*$`, "u") : new RegExp(body, "iu");
}

/** A name matched whole, case and spaces aside, any quote or dash shape alike: "Delete" never counts "Delete all". Pure. */
export function wholeNameQuery(name: string): RegExp {
  return new RegExp(`^\\s*${shapeFree(name.trim())}\\s*$`, "iu");
}
