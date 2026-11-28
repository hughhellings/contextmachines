/**
 * Claim words versus doing words. A goal's words that only say what the page says or shows ("check the manual
 * says it records changes", "check the page shows Croatia joined in 2013"), and a noun described by a participle
 * ("the film marked as Best Picture", "the items listed under Sale"), are what the page must show: they never ask
 * the run to save, change or type anything. Read by code from the goal's words only, the same on every run.
 *
 * Every span ends where the next instruction can start (SPAN_END): a sentence's end, a joining word, "when you…",
 * "the card I move…", a comma, colon or dash before an order. So "save a note saying hello, then delete it" keeps
 * "save" and "delete", and only "saying hello" is set aside. Pure: no imports (intent.ts and goalspec.ts read it).
 */

/** A verb that reports what the page says (as ever: anywhere in the goal). */
const SAY_VERB = String.raw`says?|saying|reads?|reading|mentions?|mentioning|describes?|describing|tells?\s+(?:me|you|them|us)|telling\s+(?:me|you|them|us)|lets?\s+(?:me|you|them|us)\s+know`;
/**
 * A verb that reports what the page shows, only in its -s or -ing form (a bare "show" or "list" may be an order). It
 * also has a doing sense ("share the doc giving Bob access", "the button that shows the menu"), so it reports only
 * when a check word starts its instruction (checkedBefore).
 */
const SHOW_VERB = String.raw`shows|showing|lists|listing|displays|displaying|states|stating|gives|giving`;
const BOUND = String.raw`(?![\p{L}\p{N}'’-])`;
const REPORT = new RegExp(String.raw`(?<![\p{L}\p{N}'’-])(?:(${SAY_VERB})|(${SHOW_VERB}))${BOUND}`, "giu");

/** The base forms of the verbs that ask for a doing: after a comma, one of these starts a new instruction. */
const DOING_START = String.raw`add|save|submit|create|post|publish|send|record|register|log|change|update|edit|rename|delete|remove|archive|upload|subscribe|invite|book|set|cancel|move|drag|mark|star|favou?rite|pin|assign|attach|toggle|enable|disable|turn|switch|flip|click|press|tap|open|go|type|enter|fill|write|choose|select|pick|tick|check|verify|confirm|ensure|make\s+sure|please|buy|approve|reject|rate|reply|like|share|follow|close|clear|reset|apply|pay|order|accept|decline|sign|join|leave|vote|comment|review|import|export|download`;
/** A doing verb in any of its forms ("move", "moves", "moved"), as a whole word. */
const DOING_ANY = String.raw`(?:${DOING_START})(?:s|es|d|ed)?${BOUND}`;
/** Who does a doing ("while you add", "the card I move"): a person, never the page. */
const PERSON = String.raw`I|you|we|they|someone|the\s+user`;
/** An instruction with an object ("buy them", "rate it 5 stars", "reply with Thanks"): what follows a comma, colon or dash. */
const ORDER = String.raw`\p{L}+\s+(?:it|them|him|her|me|us|the|a|an|this|that|these|those|to|with|on|in|for)${BOUND}`;
/**
 * Where a reported or described span ends: a sentence's end; a joining word ("and", "then", "but", "after", "before",
 * "once", "until", "so"); "when", "while", "if", "unless" or "as soon as" before a person or a doing verb ("when you
 * save it"); a person and a doing verb ("the card I move to Done"); a comma, colon or dash before a doing verb or an
 * instruction with an object ("…, buy them", "…: archive it", "… — publish it"); "to" before a doing verb ("tells
 * you to save it"); or an arrow. Ending early only ever reads more of the goal as its own doing: the stricter side.
 */
const SPAN_END = new RegExp(
  [
    String.raw`[.;!?](?=\s|$)`,
    String.raw`,?\s+(?:and|then|but|after|before|once|until|so\s+that|so)${BOUND}`,
    String.raw`,?\s+(?:when(?:ever)?|while|if|unless|as\s+soon\s+as)\s+(?=(?:${PERSON})${BOUND}|${DOING_ANY})`,
    String.raw`\s+(?=(?:${PERSON})\s+${DOING_ANY})`,
    String.raw`\s*(?:,|:|\s[-–—]|[–—])\s*(?=(?:${DOING_START})${BOUND}|${ORDER})`,
    String.raw`\s+(?:to|in\s+order\s+to)\s+(?=(?:${DOING_START})${BOUND})`,
    String.raw`\s*(?:->|=>|→)`,
  ].join("|"),
  "iu",
);
/** A check word that starts an instruction: a showing verb after it reports what the page shows. */
const CHECK_START = new RegExp(String.raw`(?<![\p{L}\p{N}'’-])(?:check|checks|checking|verify|confirm|ensure|make\s+sure|see|assert|expect|test)${BOUND}`, "iu");
/** Where an instruction starts, looking back from a word: a sentence's end, a joining word, a comma, colon or dash. */
const INSTRUCTION_START = /[.;!?:,–—]|\s-\s|(?<![\p{L}\p{N}'’-])(?:and|then|but)(?![\p{L}\p{N}'’-])/giu;

/** Whether a check word comes earlier in the instruction that holds the word at `at`. */
function checkedBefore(text: string, at: number): boolean {
  let from = 0;
  for (const m of text.slice(0, at).matchAll(INSTRUCTION_START)) from = m.index! + m[0].length;
  return CHECK_START.test(text.slice(from, at));
}

/** A determiner that starts a noun phrase: the participle after its noun describes it ("the film marked as"). */
const DET = String.raw`the|a|an|this|that|these|those|every|each|any|all|some|its|their|his|her|our|your|my|one`;
/** A noun phrase (a determiner and one to three words) and a past participle right after it, then a preposition: a description, not a doing. */
const DESCRIBED = new RegExp(
  String.raw`(?<![\p{L}\p{N}'’-])(?:${DET})\s+(?:(?!(?:and|then|or|but|to|is|are|was|were|be|it|they)\s)[\p{L}\p{N}'’-]+\s+){1,3}?(\p{Ll}[\p{L}'’-]*ed)(?=\s+(?:as|under|in|on|by|with|for|at|from|below|above|beside|next\s+to|into)(?![\p{L}\p{N}'’-]))`,
  "giu",
);

const blankOut = (s: string) => s.replace(/[^\n]/g, " ");
/** A quoted span: "…", “…”, ‘…’, or '…' that isn't an apostrophe. */
const QUOTE = /"[^"\n]{1,200}"|“[^”\n]{1,200}”|‘[^’\n]{1,200}’|(?<![\p{L}\p{N}])'[^'\n]{1,200}'(?![\p{L}\p{N}])/gu;

/** Where the span that starts at `from` ends in `text` (an index into it). */
function spanEnd(text: string, from: number): number {
  const m = SPAN_END.exec(text.slice(from));
  return m ? from + m.index : text.length;
}

/**
 * The goal's words with what the page is said to say or show set aside, each such span blanked to the next
 * instruction: "check the manual says it records changes, and that it can be switched" keeps "check the manual",
 * ", and that it can be switched". Character offsets are kept (a blanked span is spaces). Pure.
 */
export function withoutReported(goal: string): string {
  // A quote's own words never end a span ("says 'Saved and sent'"), nor start one.
  const plain = goal.replace(QUOTE, blankOut);
  let out = goal;
  for (const m of plain.matchAll(REPORT)) {
    const start = m.index!;
    // A showing verb with no check word before it in its instruction may be a doing ("share the doc giving Bob access").
    if (m[2] && !checkedBefore(plain, start)) continue;
    const end = spanEnd(plain, start + m[0].length);
    out = out.slice(0, start) + blankOut(goal.slice(start, end)) + out.slice(end);
  }
  return out;
}

/**
 * The goal's words with a noun's describing participle set aside ("Spotlight is the film marked as Best Picture",
 * "the items listed under Sale"): only the participle is blanked, the noun phrase stays. Never after a pronoun or
 * "to" ("it marked as", "to mark as" are doings): a determiner must start the phrase. Pure.
 */
export function withoutDescribed(goal: string): string {
  return goal.replace(DESCRIBED, (m, participle: string) => `${m.slice(0, m.length - participle.length)}${blankOut(participle)}`);
}

/** The goal's own doing words: what it says the page says or shows, and a noun's describing participle, set aside. Pure. */
export const ownDoingWords = (goal: string) => withoutDescribed(withoutReported(goal));
