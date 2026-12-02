/**
 * One way to fold text before words are compared: what a page writes and what a test asks for may draw
 * the same words with other marks. A typographic apostrophe (’) and a straight one ('), curly and straight
 * double quotes, and the dash family (‐ ‑ ‒ – — −) are each one shape here; compatibility forms (a
 * non-breaking space, a ligature, a full-width letter) are their plain form (NFKC); runs of space are one
 * space. Only those shapes: letters, accents, digits and words must still match. "l’assurance" and
 * "l'assurance" are the same; "emploi" and "emplois", or "é" and "e", are not.
 *
 * The functions that run in the page (check.ts wordsOnScreen, nameStartsOnScreen, wordsInOne, cssWordsShown) can't
 * import this, so they carry the same few lines; fold.test.ts holds them to this one.
 *
 * Also here: wanted words are found whole (textHas), so "MIT" is never found in "Submit", "Theo River" never
 * in "Theo Rivers" nor in "Theo River-Jones", nor "Confirm" in "Confirmation". Case is never kept: "OK" and "Ok" are
 * the same word. And when they aren't found, the page's words a letter off them (nearMiss), so a typo is said, never passed.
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

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The pattern that finds folded words whole, case aside: no letter or digit right before a start that is a letter
 * or digit, nor right after such an end ("£" still finds "£45", "v1." finds "v1.2"; "MIT" never finds "Submit").
 * A check's words are always whole: how a planner happens to write a word ("OK" or "Ok") must not change the
 * verdict, and only whole words keep "MIT" out of "Submit". Pure.
 */
export function wordsPattern(w: string): RegExp {
  const { source, flags } = wordsSource(w);
  return new RegExp(source, flags);
}

/**
 * A letter that bounds a word: any letter but those of scripts written without spaces between words (Han,
 * Hiragana, Katakana, Thai), where a word always sits right against the next ("東京へようこそ" holds "東京"); and
 * any mark joined to a letter but Thai's ("राम्या" is one word, never "राम" and more).
 */
const BOUND_LETTER = "(?:[^\\P{L}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}]|[^\\P{M}\\p{Script=Thai}])";

/**
 * wordsPattern's source and flags, to be carried into the page. A start or end that is a letter is bounded by
 * a letter or digit (BOUND_LETTER), or by a hyphen joined to a letter, so a name is never part of a longer
 * hyphenated one ("Theo Rivers" never in "Theo Rivers-Jones", "Marie Lee" never in "Ann-Marie Lee"); a start that is
 * a digit by those too, or a digit and a point or comma before it ("17" never in "45.17"); an end that is a digit
 * only by a digit, or a point or comma and a digit after it ("45" never in "45.17"), so a unit may follow ("9:00"
 * finds "9:00am", "5" finds "5km"). Pure.
 */
export function wordsSource(w: string): { source: string; flags: string } {
  const first = w[0] ?? "";
  const last = w.at(-1) ?? "";
  const isDigit = (c: string) => /\p{N}/u.test(c);
  const isLetter = (c: string) => /[\p{L}\p{M}]/u.test(c);
  const head = isDigit(first) ? `(?<!${BOUND_LETTER}|\\p{N})(?<!\\p{N}[.,])` : isLetter(first) ? `(?<!${BOUND_LETTER}|\\p{N})(?<!\\p{L}-)` : "";
  const tail = isDigit(last) ? "(?!\\p{N})(?![.,]\\p{N})" : isLetter(last) ? `(?!${BOUND_LETTER}|\\p{N})(?!-\\p{L})` : "";
  return { source: `${head}${escape(w).replace(/ /g, "\\s+")}${tail}`, flags: "iu" };
}

/** Whether the text has the wanted words, both folded (fold): as whole words (no letter or digit right before or after), case aside. Pure. */
export function textHas(text: string, want: string): boolean {
  const w = fold(want);
  return Boolean(w) && wordsPattern(w).test(fold(text));
}

/** A name with its accents taken off ("José García" is "Jose Garcia"): only to offer a name that may be meant, never to match one. Pure. */
export const withoutAccents = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");

/** How a near miss is asked about, the same everywhere: `did you mean "Theo Rivers"?`. */
export const didYouMean = (near: string): string => `did you mean "${near}"?`;

/** A word as nearMiss reads one: a run of letters and digits, as textHas bounds words ("Co-Founder" is "Co" and "Founder"). */
const WORD = /[\p{L}\p{N}]+/gu;
/** A wanted word this short or shorter is never "close" to another: "Ann" is not "Anne", "Pro" not "Pros". */
const CLOSE_SHORT_MAX = 3;

/** Whether two words are one letter apart: one letter added, dropped or changed, or two side by side swapped. Pure. */
export function oneLetterApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  if (s.length < l.length) return s.slice(i) === l.slice(i + 1);
  if (s.slice(i + 1) === l.slice(i + 1)) return true;
  return s[i] === l[i + 1] && s[i + 1] === l[i] && s.slice(i + 2) === l.slice(i + 2);
}

/** Whether a wanted word may be "close" to another: never a number nor a word of CLOSE_SHORT_MAX letters or fewer (£29 is never £299). */
export const mayBeClose = (w: string) => !/\p{N}/u.test(w) && w.length > CLOSE_SHORT_MAX;

/**
 * The page's words that are the wanted words with a letter off (some of them), when the wanted words aren't
 * there whole: "Theo Rivers" for "Theo River", "emplois" for "emploi". As the page writes them, the
 * first such run, or nothing. Never a run off by a number or a short word, nor one that only adds to a word
 * ("Rivers" is far from "Riversworth"). So a typo is said; it never makes a check hold. Pure.
 */
export function nearMiss(text: string, want: string): string | undefined {
  const t = fold(text);
  if (textHas(t, want)) return undefined;
  const wanted = fold(want).toLowerCase().match(WORD) ?? [];
  if (!wanted.length) return undefined;
  const words = [...t.matchAll(WORD)];
  for (let i = 0; i + wanted.length <= words.length; i++) {
    const run = words.slice(i, i + wanted.length);
    const off = run.map((m, k) => {
      const page = m[0].toLowerCase();
      const w = wanted[k]!;
      return page === w ? 0 : mayBeClose(w) && oneLetterApart(page, w) ? 1 : -1;
    });
    if (off.includes(-1) || !off.includes(1)) continue;
    const last = run.at(-1)!;
    return t.slice(run[0]!.index, last.index + last[0].length);
  }
  return undefined;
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

/**
 * A name matched as the leading whole words of a longer one, case and spaces aside, any quote or dash shape
 * alike: "Yearly" counts "Yearly", "Yearly Save 53%" and "Yearly, 2 months free", never "Yearlyish" or
 * "Pay yearly" (words in front are another name). Pure.
 */
export function leadingWordsQuery(name: string): RegExp {
  return new RegExp(`^\\s*${shapeFree(name.trim())}(?![\\p{L}\\p{N}])`, "iu");
}
