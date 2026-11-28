/**
 * Whole-list claims: a comparison or a superlative ("The King's Speech won more awards than any other film", "the
 * cheapest tablet is the Lenovo", "it is the newest release", "top by sales"). Such a claim is about every item of a
 * list at once, as "every" is: one item's name being shown says nothing about how it ranks, and a line the reader
 * didn't see could break it. So it is read with the quantified claims: a name check never measures it, a judge's
 * "holds" counts only on a page read whole, and a cut page leaves it NOT SURE.
 *
 * Read by code from the goal's own words, the same on every run. Words inside quotes are the page's words to find,
 * never the claim's ("check it says 'our highest-rated plan'"), nor words inside a reported claim ("says that it is
 * the fastest"). A superlative written with a capital inside a sentence is a name ("Best Picture", "Latest News"), not
 * a ranking. Pure: no imports.
 */

/**
 * Words that report what the page says ("says that", "claims that", "describes itself as"): a ranking after them, in
 * the same sentence, is the page's own words to find ("check the page says that it is the fastest client").
 */
const REPORTS = /\b(?:says|said|say|states|stated|claims|claimed|mentions|mentioned|explains|explained|notes|noted|declares|declared|reads|boasts|promises|tells\s+(?:me|you|us|readers|users|visitors))\s+(?:that\s+)|\b(?:describes|calls|bills|markets|presents|advertises)\s+(?:itself|themselves|it|them)\s+(?:as\s+)?/gi;
/**
 * Where a reporting phrase's words end: a sentence's end, ", then", or a new check of its own ("... says that sales are
 * open and check the Lenovo is the cheapest": the second check is the goal's claim, not the banner's words).
 */
const REPORT_ENDS = /[.;!?]|,\s*then\b|\bthen\b|\b(?:check|checks|checking|verify|verifies|verifying|confirm|confirms|confirming|make\s+sure|making\s+sure|ensure|ensures|ensuring|assert|asserts)\b/i;
/** Whether offset `at` of `t` comes after a reporting phrase, with no sentence end or new check between. */
const reported = (t: string, at: number) => [...t.matchAll(REPORTS)].some((m) => m.index! + m[0].length <= at && !REPORT_ENDS.test(t.slice(m.index! + m[0].length, at)));

/**
 * A comparison with the rest of the list: "than any other", "than all the others", "than the other films", "than other
 * films", "than the rest", "than anyone else", "than its rivals". Not "rather than any" nor "other than all" (a choice,
 * an exception).
 */
const AGAINST_REST = /(?<!\b(?:rather|other)\s+)\bthan\s+(?:(?:any|all|every|each)\b|(?:the\s+)?(?:rest|others?)\b|(?:anyone|anybody|anything|everyone|everybody|everything)\s+else\b|(?:its|their|his|her|our|your)\s+(?:rivals?|competitors?|peers?|competition)\b)/gi;
/** Beating the rest by a verb: "outsold every other film", "beat all the other nominees", "tops the list", "leads the field". */
const BEATS = /\b(?:outsold|outsells?|outsell|outperform(?:s|ed)?|outrank(?:s|ed)?|outscore[sd]?|outearn(?:s|ed)?|outgross(?:es|ed)?|outnumber(?:s|ed)?|outlast(?:s|ed)?|outpace[sd]?|outweigh(?:s|ed)?|outran|outruns?|outdid|outdoes|beats?|beaten|tops|topped|leads|led)\s+(?:(?:every|all|any|each)\b|(?:the\s+)?(?:rest|others?)\b|the\s+(?:list|field|chart|charts|table|rankings?|league|pack)\b)/gi;
/** "no other film won more awards than X": a claim that nothing else beats it. */
const NO_OTHER = /\bno\s+other\b[^.;!?]{0,80}?\bthan\b/gi;
/** "is number one", "ranks #1", "comes 1st": a first place said outright. */
const NUMBER_ONE = /\b(?:is|are|was|were|be|ranks?|ranked|sits?|sat|comes?|came|stands?|placed|finished)\s+(?:at\s+)?(?:the\s+)?(?:number\s+one|no\.?\s?1|#\s?1|1st)\b/gi;
/** Top place said outright: "is the top seller", "came top", "is top of the list"; never a place on the page ("the top of the page", "is top-left", "is at the top"). */
const TOP_PLACE = /\b(?:is|are|was|were|came|comes|finished|finishes|sits?|ranks?|ranked)\s+(?:the\s+)?top\b(?![-\u2010])(?!\s+(?:of\s+(?:the\s+|this\s+|its\s+)?)?(?:page|screen|menu|window|form|site|panel|card|header|section|bar|nav|navigation|left|right|corner|row|column|box|frame|aligned|centre|center|centred|centered|middle|line)\b)|\bthe\s+top\s+(?:seller|selling|pick|choice|spot|place|position|scorer|earner|performer)\b/gi;
/** Nothing beats it: "second to none", "unbeaten", "unrivalled", "unsurpassed". */
const NONE_BETTER = /\bsecond\s+to\s+none\b|\b(?:unbeaten|unrivall?ed|unsurpassed)\b/gi;
/**
 * "nothing beats the Lenovo", "no one outsold her", "no tablet is cheaper than the Lenovo": no rival beats a named item.
 * Not a bound ("no item costs more than £20": a number after "than" is QUANTIFIED's, quantify.ts).
 */
const NO_RIVAL = /\b(?:nothing|nobody|no\s+one|none)\s+(?:else\s+)?(?:beats?|outsells?|outsold|outperforms?|outperformed|tops|topped)\b|\bno\s+(?:[a-z]+\s+){1,3}?(?:is|are|was|were|costs?|has|have|sells?|sold|won|wins|scored?|scores)\s+(?:[a-z]{2,}er|more|less|fewer|better|worse)\b[^.;!?\d£$€]{0,40}?\bthan\s+(?!(?:the\s+)?(?:[\d£$€]|(?:about|around|over|under|before|ever|usual|expected|last|that|this|it)\b))\S/giu;
/** A ranking by a verb's measure: "is priced lowest", "rated highest", "sells best", "scored most". */
const BY_MEASURE = /\b(?:priced|rated|ranked|scored|scores?|sells?|sold|performs?|performed)\s+(?:the\s+)?(?:lowest|highest|best|worst|cheapest|most|least|top)\b/gi;
/** Comparative words: the "-er" forms of SUPER's own ("cheaper", "newer", "busier"), never a noun ending "-er" ("user", "cover"). */
const COMPARATIVE_WORD = String.raw`(?:better|worse|more|less|fewer|higher|lower|cheaper|dearer|pricier|costlier|bigger|smaller|larger|greater|longer|shorter|older|newer|later|earlier|faster|slower|quicker|heavier|lighter|taller|deeper|wider|nearer|closer|farther|further|younger|richer|poorer|stronger|weaker|hotter|colder|warmer|cooler|easier|harder|simpler|[a-z]{3,}ier)`;
/** One of a few: "the cheaper of the two", "the better one of them", "the more expensive of both". Not "the other of the two". */
const OF_FEW = new RegExp(String.raw`\bthe\s+(?:${COMPARATIVE_WORD}|more\s+[a-z]+|less\s+[a-z]+)\s+(?:one\s+)?of\s+(?:the\s+)?(?:two|both|pair|three|them)\b`, "gi");
/** Superlative words: the common ones by name, and any "-iest" word of three or more letters before it (heaviest, busiest). */
const SUPER = String.raw`(?:best|worst|most|least|fewest|highest|lowest|cheapest|dearest|priciest|costliest|biggest|smallest|largest|greatest|longest|shortest|oldest|newest|latest|earliest|fastest|slowest|quickest|heaviest|lightest|tallest|deepest|widest|nearest|closest|farthest|furthest|youngest|richest|poorest|strongest|weakest|hottest|coldest|warmest|coolest|easiest|hardest|simplest|top-rated|highest-rated|lowest-rated|best-selling|top-selling|most-popular|[a-z]{3,}iest)`;
/** "the cheapest", "its newest", "the very latest", "the single biggest", "the second highest". */
const THE_SUPER = new RegExp(String.raw`\b(?:the|its|their|his|her|our|your)\s+(?:(?:very|single|one|second|third)\s+)?(${SUPER})\b`, "gi");
/** "cheapest of the tablets", "newest in the list", "lowest among them", "highest on the page", "best across the range". */
const SUPER_OF = new RegExp(String.raw`\b(${SUPER})\s+(?:of|in|among|amongst|on|across)\b`, "gi");
/** "is cheapest", "are newest": a ranking adjective said of the subject (never "is most", "is best": "is most likely", "is best viewed"). */
const IS_SUPER = new RegExp(String.raw`\b(?:is|are|was|were|be|being)\s+(${SUPER})\b`, "gi");
const NOT_AFTER_IS = /^(?:best|worst|most|least)$/i;
/** A ranking by a measure: "top by sales", "first by price", "ranked first", "ranked highest", "number one by votes". */
const RANKED = /\b(?:top|first|last)\s+(?:[\p{L}-]+\s+)?(?:by|when\s+sorted\s+by|in\s+order\s+of)\b|\branked\s+(?:as\s+)?(?:first|top|highest|lowest|last|number\s+\p{L}+|#\s?\d+|no\.?\s?\d+|\d+(?:st|nd|rd|th))\b/giu;
/** Quoted words: what the page says, never the claim's own comparison. */
const QUOTED = /["“”][^"“”]{1,120}["“”]|‘[^‘’]{1,120}’|(?<![\p{L}\p{N}])'[^'\n]{1,120}'(?![\p{L}\p{N}])/gu;

/** The text with its quoted spans blanked out (same length, so offsets still line up with the goal). */
const unquoted = (t: string) => t.replace(QUOTED, (q) => " ".repeat(q.length));

/**
 * A superlative written as a name: a capital inside the sentence, with the next word capitalised too ("the Best Picture
 * award", "the Latest News tab") or none after it (a label: "open Latest"). A lone capital before a lowercase word ("the
 * Lenovo is the Cheapest tablet", "Check Cheapest plan is Basic") still ranks.
 */
const asName = (t: string, at: number, word: string) => {
  if (!/^\p{Lu}/u.test(word) || at <= 0 || !/[\p{L}\p{N},]\s*$/u.test(t.slice(0, at)) || /[.!?:]\s*$/.test(t.slice(0, at))) return false;
  const next = /^[\s,]*([\p{L}\p{N}])/u.exec(t.slice(at + word.length));
  return !next || /\p{Lu}|\p{N}/u.test(next[1]!);
};

/** Where each whole-list phrase starts in `text` (character offsets), quotes aside, and reported words too unless `withReported`. */
function phraseStarts(text: string, withReported = false): number[] {
  const t = unquoted(text);
  const out: number[] = [];
  const keep = (at: number) => {
    if (withReported || !reported(t, at)) out.push(at);
  };
  for (const r of [AGAINST_REST, BEATS, NO_OTHER, NUMBER_ONE, TOP_PLACE, NONE_BETTER, NO_RIVAL, BY_MEASURE, OF_FEW]) for (const m of t.matchAll(r)) keep(m.index!);
  for (const r of [THE_SUPER, SUPER_OF, IS_SUPER]) {
    for (const m of t.matchAll(r)) {
      const word = m[1]!;
      const at = m.index! + m[0].lastIndexOf(word);
      if (r === IS_SUPER && NOT_AFTER_IS.test(word)) continue;
      // "at least", "at most" are bounds, never superlatives; "the most of" a phrase ("make the most of it") is none either.
      if (/^(?:least|most)$/i.test(word) && /\bat\s+$/i.test(t.slice(0, at))) continue;
      if (/^most$/i.test(word) && /^most\s+of\s+(?:it|them|this|that)\b/i.test(t.slice(at))) continue;
      if (asName(t, at, word)) continue;
      keep(m.index!);
    }
  }
  for (const m of t.matchAll(RANKED)) keep(m.index!);
  return out.sort((a, b) => a - b);
}

/**
 * Whether a claim compares its item with the rest of a list, or ranks it (a superlative): a claim about the whole list.
 * `goal`: the goal the claim was taken from; a reporting phrase before the claim there ("check it says that X is the
 * fastest", split into clauses) still makes its words the page's own. Pure.
 */
export function wholeListClaim(claim: string, goal?: string): boolean {
  if (!phraseStarts(claim).length) return false;
  if (goal === undefined) return true;
  const at = goal.indexOf(claim);
  if (at < 0) return true;
  const t = unquoted(goal);
  return phraseStarts(goal.slice(at, at + claim.length)).some((k) => !reported(t, at + k));
}

/**
 * Whether a claim's own words compare or rank, reported words included ("check the page says that it is the fastest"):
 * the page must say the comparison for a text found to measure it, so a name found never does. Quoted words aside. Pure.
 */
export const rankingWords = (claim: string) => phraseStarts(claim, true).length > 0;

/** A comparing or superlative word's stem: "cheapest" and "cheaper" are "cheap", "most" and "more" are "more". */
const IRREGULAR: Record<string, string> = { most: "more", more: "more", least: "less", less: "less", fewest: "few", fewer: "few", best: "good", better: "good", worst: "bad", worse: "bad", farthest: "far", farther: "far", furthest: "far", further: "far" };
const stemOf = (w: string) => IRREGULAR[w] ?? w.replace(/iest$|ier$/, "i").replace(/est$|er$/, "");
/** A word before "than" that says the comparison's measure ("more", "fewer", "older"), not a noun ("awards"). */
const COMPARATIVE = /^(?:more|less|fewer|better|worse|farther|further|[a-z]{2,}(?:ier|er))$/;
const NOT_COMPARATIVE = new Set(["other", "never", "ever", "under", "over", "after", "order", "number", "rather", "either", "neither", "whether", "together", "matter", "member", "user", "player", "paper", "water", "winter", "summer", "letter", "chapter", "center", "centre", "partner", "customer", "owner", "provider", "folder", "header", "footer", "filter", "power", "border", "banner", "poster", "cover", "corner", "computer", "server", "trailer", "register", "character"]);
/**
 * The stems of the words a comparing or ranking claim measures by: its superlatives ("cheapest" gives "cheap") and the
 * comparatives just before its "than" ("won more awards than" gives "more"). A judged check about the claim must hold
 * the same measure ("the most awards" for "more awards than any other"; never "the most nominations" for "most
 * awards" alone: that is what its other words show). Reported and quoted words count. Pure.
 */
export function rankingStems(claim: string): string[] {
  const t = unquoted(claim).toLowerCase();
  const out = new Set<string>();
  const sup = new RegExp(`\\b(${SUPER})\\b`, "gi");
  for (const m of t.matchAll(sup)) {
    if (/^(?:least|most)$/.test(m[1]!) && /\bat\s+$/.test(t.slice(0, m.index!))) continue;
    for (const part of m[1]!.split("-")) if (part !== "rated" && part !== "selling" && part !== "popular") out.add(stemOf(part));
  }
  for (const m of t.matchAll(/\bthan\b/g)) {
    const before = (t.slice(0, m.index!).match(/[a-z]+/g) ?? []).slice(-3);
    for (const w of before) if (COMPARATIVE.test(w) && !NOT_COMPARATIVE.has(w)) out.add(stemOf(w));
  }
  return [...out];
}
/** Whether `text` holds a word of each stem (rankingStems): "the most awards" holds "more". Pure. */
export const holdsStems = (text: string, stems: readonly string[]) => {
  const have = new Set((text.toLowerCase().match(/[a-z]+/g) ?? []).map(stemOf));
  return stems.every((s) => have.has(s));
};
