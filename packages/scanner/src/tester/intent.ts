/**
 * Intent coverage: a step whose intent says to type values and to save, submit or create can't pass
 * unless the browser really typed, and pressed something after the typing. A check that held after
 * one click on the way ("New invoice" opening a wizard that already says "Blank invoice…") proves the step
 * got somewhere, not that it was done.
 *
 * Measured with no AI, from the step's own words and the actions the browser did. The words only ever
 * add a need; nothing here passes a step. Also the goal judge's claim and what it is shown.
 */
import { ownDoingWords } from "./claimwords.ts";
import type { GoalCard, GoalOutcome } from "./goalspec-types.ts";
import type { CachedAction } from "./types.ts";

export interface IntentNeeds {
  /** The intent says to type values (fill in, enter, type, input). */
  fill: boolean;
  /** The intent says to send what it made (save, submit, create, publish; add, record, log… with values to fill in). */
  submit: boolean;
  /** The save it says is of a file the browser downloads ("save the file it downloads"): a download is that save. */
  savesFile?: boolean;
}

/** "save the voucher file it downloads", "download and save the CSV": the file itself is what is saved. */
const SAVES_FILE = /\bsav(?:e|es|ed|ing)\b[^.;,]{0,40}\b(?:file|download(?:s|ed)?|copy|pdf|csv|export(?:ed)?)\b|\bdownload(?:s|ed|ing)?\b[^.;,]{0,40}\bsav(?:e|es|ed|ing)\b/i;

/** Where a clause starts: the step's title, after punctuation, "and", "then", "to"… (only a verb said as something to do counts). */
const CLAUSE = String.raw`(?:^|[.,;:]\s*|\b(?:and|then|to|also|first|finally|now)\s+)`;
/**
 * Typing values, said as something to do: "fill in", "fill out", "type", "input", "write", "enter" at the start
 * of a clause, and "enter" only when it isn't going in somewhere ("enter the shop", "enter the
 * checkout"). "search for" isn't here: a search can be done by choosing a suggestion. "the file type"
 * isn't either: only the verb counts.
 */
const FILLS = new RegExp(`${CLAUSE}(?:fill(?:s|ing)?\\b(?!\\s+(?:up\\b|the\\s+(?:cart|basket)\\b))|typ(?:e|es|ing)\\b(?!\\s+of\\b)|input(?:s|ting)?\\b|writ(?:e|es|ing)\\b(?!\\s+(?:to|down)\\b)|enter(?:s|ing)?\\b(?!\\s+(?:the\\s+|a\\s+|an\\s+|your\\s+|my\\s+)?(?:site|store|shop|app|page|area|section|room|website|portal|dashboard|lobby|game|competition|draw|contest|full\\s?screen|checkout|cart|basket|bag|chat|meeting|call)\\b))`, "i");
/**
 * Sending what was made, said as something to do at the start of a clause ("save it", "and submit",
 * "to create"): never a word in a name ("the Save 20% banner", "Click Create to open…") or a
 * description ("it saves automatically").
 */
const SUBMITS = new RegExp(`${CLAUSE}(?:save|submit|create|publish|post|send|register)(?:s|ing)?\\b`, "i");
/**
 * A save the words name as a button to press: "press Save", "click the save or add button", "hit Submit".
 */
const PRESS_SAVE = /\b(?:press|click|tap|hit|use)(?:es|s|ing)?\s+(?:on\s+)?(?:the\s+|its\s+)?['"“‘]?(?:save|submit)\b/i;
/**
 * The same with values to fill in: adding, recording, logging, placing, booking or confirming an entry
 * the step types is sending it ("Add an invoice: fill in any line and click Add"). Without typing,
 * "Add both items to the basket" is a click like any other.
 */
const SUBMITS_WITH_VALUES = new RegExp(`${CLAUSE}(?:add|record|log(?!\\s*(?:in|on|out|off)\\b)|place|book|confirm)(?:s|ing|ed)?\\b|\\b(?:press|click|tap|hit)(?:es|s|ing)?\\s+(?:on\\s+)?(?:the\\s+)?['"“‘]?(?:add|create|record|log|confirm|done|ok|apply|update)\\b`, "i");
/** "the save or add button", "press Create": a control named with a sending verb. */
const SEND_NAME = /\b(save|submit|add|create|publish|post|send|confirm|place|register|done|finish|ok|apply|update|continue|next|sign\s?up|log\s?in|sign\s?in|book|enter|go|record|log|verify|redeem|activate)\b/i;
/** A control that can only be a save or submit: a failed press of one is "it tried to save and couldn't". */
const SAVE_NAME = /\b(save|submit|add|create|publish|post|send|confirm|place|register|book|record|log(?!\s?(?:in|out)))\b/i;
/** Signing in, said in a step: its clauses are the sign-in's own, with their own rules. */
const SIGN_IN_WORDS = /\b(?:sign|log)[ -]?(?:in|on)\b|\blogin\b|\bpassword\b|\bpasscode\b|\bcredentials?\b|\busername\b|\b(?:e-?mail|email address)\b(?!\s+(?:list|newsletter))/i;

/** A step's words without the clauses about signing in ("Sign in and add an invoice" → "add an invoice"). */
export function withoutSignIn(words: string): string {
  return words
    .split(/[.,;:]+|\b(?:and then|and|then)\b/i)
    .map((c) => c.trim())
    .filter((c) => c && !SIGN_IN_WORDS.test(c))
    .join(". ");
}

/**
 * Words that only say which way or option to pick, not something to do now: "a choice of how to add",
 * "the option to enter a contact by hand", "choose to type it in yourself", "asks whether to type it or upload it".
 * The verb after them names an option ("Enter by hand", "Add manually"), so it is left out. Anything
 * the step really does is said apart from them ("…, then fill in the name and save") and still counts.
 */
const CHOICE = /\b(?:(?:a\s+|the\s+)?choice\s+(?:of\s+)?|(?:the\s+|an?\s+)?(?:option|way|method)s?\s+|asks?\s+|offers?\s+)?(?:how|which\s+way|whether)\s+(?:you\s+(?:want|would\s+like)\s+)?to\s+(?:add|enter|create|record|log|type|input|fill(?:\s+in)?)\b|\b(?:the\s+|an?\s+)?(?:option|choice|way|method|path)s?\s+(?:to|for)\s+(?:add|enter|create|record|log|type|input)(?:ing)?\b|\b(?:choos(?:e|es|ing)|pick(?:s|ing)?|select(?:s|ing)?|opt(?:s|ing)?)\s+(?:to\s+)?(?:add|enter|create|type|input)(?:ing)?\b(?=[^.,;]{0,60}\b(?:by\s+hand|manually|yourself|one\s+at\s+a\s+time)\b)/gi;
export const withoutChoices = (words: string) => words.replace(CHOICE, " ");

/**
 * Words that say what to do only if the page asks for it: "if a code is asked for, enter one and submit
 * it", "(press Submit if there is one)". A planner hedges so when it can't see the next page; the page
 * may never ask (a menu item that does it in one click). The condition must be the page asking or showing
 * something; what the step says to do plainly ("Fill in the form and save", or what follows a "then":
 * "if a banner shows, close it, then fill in the form and save") still counts, and the check still has
 * to hold.
 */
const IF_ASKED = /\bif\s+[^.;,()]{0,80}?\b(?:asked|prompted|requested|required|needed|necessary|appears?|shows?(?:\s+up)?|pops?\s+up|opens?|there\s+is|there's|there\s+are|any)\b(?:(?!\b(?:then|afterwards?|next)\b)[^.;()])*(?:\([^()]*\)(?:(?!\b(?:then|afterwards?|next)\b)[^.;()])*)*/gi;
const IF_ASKED_ASIDE = /\([^()]*\bif\s+(?:there\s+is|there's|there\s+are|one\s+(?:is\s+)?(?:shown|appears)|any|needed|asked|required|prompted|necessary)\b[^()]*\)/gi;
/**
 * "filling any drawn fields", "fill in any required fields": whatever fields the page shows, if it shows
 * any (a planner's hedge for a page it can't see). Only fields, boxes or inputs said in the plural:
 * "fill in any line and click Add" (any one value) still says to type.
 */
const ANY_FIELDS = /\b(?:fill(?:s|ing)?|typ(?:e|es|ing)|enter(?:s|ing)?)\s+(?:in\s+|out\s+|into\s+)?any\s+(?:[\p{L}-]+\s+){0,2}(?:fields|inputs|boxes|blanks)\b[^.;,]*/giu;
export const withoutIfAsked = (words: string) => words.replace(IF_ASKED_ASIDE, " ").replace(IF_ASKED, " ").replace(ANY_FIELDS, " ");

/** What the step's words say it must do. A sign-in or a person's Assert step is the caller's to leave out. */
/** Sending a search ("submit the search", "send the query", "submit the search form"): a search, never a save. */
const SENDS_SEARCH = /\b(?:submit|send|run)(?:s|ting|ing)?\s+(?:the\s+|a\s+|your\s+|its\s+|this\s+|that\s+)?(?:search|query|filter|look\s?up)(?:\s+(?:form|box|field|bar|terms?|request))?\b/gi;

export function intentNeeds(title: string, intent: string): IntentNeeds {
  const words = withoutIfAsked(withoutChoices(`${title.trim()}. ${intent.trim()}`)).replace(SENDS_SEARCH, " search ");
  const fill = FILLS.test(words);
  const submit = SUBMITS.test(words) || PRESS_SAVE.test(words) || (fill && SUBMITS_WITH_VALUES.test(words));
  return { fill, submit, ...(submit && !fill && SAVES_FILE.test(words) ? { savesFile: true } : {}) };
}

/**
 * A goal that asks for something to be made or changed on the site ("book a table for two", "save a
 * note", "change my name"): the goal judge looks at where such a run ended. Adding to a basket, a bag or
 * a wishlist isn't one (it is measured like any click). `saves`: one that asks for a new entry to be
 * added, saved, created or sent, which a plan must have a step for.
 */
const NOT_A_RECORD = /\badd(?:s|ing|ed)?\b[^.,;]{0,40}?\b(?:to|into|in)\s+(?:the\s+|my\s+|your\s+|a\s+)?(?:cart|basket|bag|trolley|wish\s?list|favou?rites|compare|comparison)\b/gi;
const GOAL_SAVES = /\b(?:add|save|submit|create|post|publish|send|record|register|log(?!\s*(?:in|on|out|off)\b))(?:s|es|ing|ed)?\b/i;
// The widget verbs' goals change something too: a card moved or dragged, a row marked, starred or
// made a favourite, a thing pinned, assigned or attached, a switch turned on, a slider set to a number.
const GOAL_CHANGES = /\b(?:change|update|edit|rename|delete|remove|archive|upload|subscribe|invite|book|set\s+up|cancel|move|drag|mark|star|favou?rite|pin|assign|attach|toggle|enable|disable)(?:s|es|ing|ed|d|red|ped)?\b|\bturn(?:s|ed|ing)?\s+(?:it\s+|them\s+)?(?:on|off)\b|\bset(?:s|ting)?\b[^.;]{0,40}\bto\s+\d/i;
/**
 * "book" said as a noun, never a booking: after a determiner, with up to three capitalised or numbered words
 * of a name between ("the Travel book", "a book", "Ada's book", "every book"), or as what is browsed, opened or
 * read ("browse books", "open book 3"). Lower-case only: "Book" with a capital is a control's name ("press
 * the Book button") and stays a booking. Never when what follows is what a booking books or how ("her book a
 * table", "that book the 3pm slot", "book it", "book now", "book for two"), and never after "let's", "it's",
 * "that's" and the like (a verb follows those). Each such "book" is read as "x". Pure.
 */
const NOUN_DETS = ["the", "a", "an", "this", "that", "these", "those", "my", "your", "his", "her", "its", "our", "their", "every", "each", "any", "some", "which", "whose", "one", "per", "no"];
const NOUN_DET = String.raw`(?:${NOUN_DETS.map((d) => `${d}|${d[0]!.toUpperCase()}${d.slice(1)}`).join("|")}|(?!(?:Let|It|That|What|Here|There|Who|He|She|Where|How|When|Why)['’]s\b)\p{Lu}\p{L}*['’]s)`;
const BOOK_OBJECT = String.raw`(?:a|an|the|this|that|these|those|my|your|our|their|his|her|it|them|one|two|three|four|\d+|button|link|icon|tab|control|now|online|today|tonight|tomorrow|for|me|us)\b(?!['’])`;
const BOOK_NOUN = new RegExp(String.raw`(?<![\p{L}\p{N}'’-])(${NOUN_DET}\s+(?:(?:\p{Lu}[\p{L}\p{N}'’-]*|\d+)\s+){0,3}|(?:open|brows|view|read|find|search|see|list|show|look\s+(?:at|for|through))(?:s|es|e|ed|ing)?\s+(?:for\s+)?)books?(?![\p{L}\p{N}'’-])(?!\s+${BOOK_OBJECT})`, "gu");
export const withoutBookNoun = (words: string) => words.replace(BOOK_NOUN, "$1x");

/** The words that ask to be handed one thing ("give me", "show me", "find me"). */
export const ASKS_ITEM = /\b(?:give|show|find|get|fetch|bring)\s+me\b/i;
/**
 * Things a person reads, watches or looks up: what a find hands over ("the latest post", "a new release"), never
 * what is made by asking for it (a booking, a quote: found.ts MADE).
 */
const READ_THING = String.raw`(?:posts?|articles?|videos?|pages?|items?|releases?|episodes?|prices?|stor(?:y|ies)|news|updates?|entr(?:y|ies)|blogs?|podcasts?|reviews?|reports?|issues?|comments?|change\s?logs?|notes?|versions?|songs?|tracks?|albums?|photos?|pictures?|images?|recipes?|events?|listings?|products?|results?|links?|documents?|docs|guides?|tutorials?|films?|movies?|talks?|announcements?)`;
/** A word that describes the thing asked for ("latest", "new", "Node.js"): never a small word that starts a clause or a way ("and", "to", "how"). */
const DESCRIBING = String.raw`(?!(?:and|then|to|how|where|what|which|when|why|who|whether|if|or|so|but)\b)[\p{L}\p{N}.'’-]+`;
/** "give me the latest post", "find me the newest blog post": the asking words, a determiner and up to three describing words, then the thing (in one or more words). */
const ASKED_ITEM = new RegExp(String.raw`(${ASKS_ITEM.source}\s+(?:(?:the|a|an|one|some|this|that|their|its|his|her|your|our|my)\s+)?(?:${DESCRIBING}\s+){0,3}?)${READ_THING}(?:\s+${READ_THING})*(?![\p{L}\p{N}'’-])`, "giu");
/** Participles that say a thing is made ("published", "posted", "written"): with "by X" after them they only say whose. */
const MADE_PARTICIPLE = "published|posted|filed|added|created|written|sent|made|submitted|uploaded|recorded|released";
/**
 * Words that only say which thing is asked for, or in what order, after it ("by Jane Example", "written by Jane
 * Example", "about pricing", "on the blog", "sorted by date").
 */
const ITEM_DESCRIBER = new RegExp(String.raw`^(?:(?:${MADE_PARTICIPLE})\s+by|(?:sorted|ordered|listed|filtered|shown)(?:\s+(?:by|from|in|on))?|by|about|on|from|in|of|at|for|with)\s`, "i");
/** Words right after the thing that ask for it to be made ("get me a post published", "a new post up"), never "written by X". */
const ITEM_MADE = new RegExp(String.raw`^\s+(?:(?:${MADE_PARTICIPLE})\b(?!\s+by\b)|(?:up|out|done)\b)`, "i");
/** A way the thing is sent after it ("by email", "to my inbox"): a subscribe, never a find. */
const ITEM_SENT = /\b(?:by\s+(?:e-?mail|text|sms)|to\s+(?:my|our|your|their)\s+(?:inbox|e-?mail|phone))\b/i;
/** What splits the words after the thing into clauses: a stop, a comma, "and", "then". */
const CLAUSE_SPLIT = /[.,;:!?]+|\b(?:and\s+then|and|then)\b/i;
/**
 * Whether the words after an asked thing leave it a thing to read: its own clause ends at it or holds only words that
 * say which one ("… by Jane Example", "… on the blog"), every later clause only looks ("then check its title":
 * LOOK_CLAUSE), and nothing says how it is sent. "Get me a post published", "a new post up", "… and leave a
 * comment", "get me updates by email" are doings. Pure.
 */
function endsAtItem(after: string): boolean {
  if (ITEM_SENT.test(after)) return false;
  const [own, ...more] = after.split(CLAUSE_SPLIT).map((c) => c.trim());
  return (!own || ITEM_DESCRIBER.test(own)) && more.every((c) => !c || LOOK_CLAUSE.test(c));
}
/**
 * Whether every thing the goal, as written, asks to be handed is only to be read (endsAtItem): "give me the latest
 * post", "find me the newest review on the blog, then check its date". False for "get me a post published on the
 * blog" or "show me the latest post and leave a comment". True for a goal that asks to be handed nothing. Pure.
 */
export function asksOnlyToRead(goal: string): boolean {
  return [...goal.matchAll(ASKED_ITEM)].every((m) => endsAtItem(goal.slice(m.index + m[0].length)));
}
/**
 * Whether the goal, as written, asks for a thing to be made or sent rather than handed over: a made participle or
 * "up" right after it ("get me a post published on the blog", "get me a comment posted", "a new post up") or a way it
 * is sent ("get me updates by email"). Such a goal saves something, however its other words read. Pure.
 */
export function asksItemMade(goal: string): boolean {
  return [...goal.matchAll(ASKED_ITEM)].some((m) => {
    const after = goal.slice(m.index + m[0].length);
    return ITEM_MADE.test(after) || ITEM_SENT.test(after);
  });
}
/**
 * The thing a find asks to be handed read as a thing, never a doing: "give me the latest post" asks to read a post,
 * not to post one. Each such thing is read as "x", only when the goal as `written` (the words themselves unless given:
 * a caller that took a describing participle out passes the goal) only asks to read it (asksOnlyToRead); otherwise
 * the words stay, so "get me a post published" or "… and comment on it" stays a change. Pure.
 */
export const withoutAskedItem = (words: string, written: string = words) => (asksOnlyToRead(written) ? words.replace(ASKED_ITEM, "$1x") : words);

/** A button named Add pressed ("Click Add Element", "press the Add row button"): its name, up to two words after "Add". */
const PRESS_ADD = /\b(?:click|press|tap|hit)(?:s|es|ed|ing)?\s+(?:on\s+)?(?:the\s+)?["'\u201c]?add\b(?:\s+(?!(?:and|then|to|a|an|the|it|them)\b)[\p{L}\p{N}]+){0,2}["'\u201d]?(?:\s+button)?/giu;
/**
 * The words that say to check what shows: one list, read wherever a step's or a goal's words are asked
 * "does this only check?" (CHECKS_PAGE, LOOK_START, run.ts LOOK_TITLE, goalDoings). "Confirm the price" is
 * "Verify the price": whether a step only looked is decided by what it did (run.ts provedNothing), never by
 * which of these words the planner picked.
 */
export const CHECK_WORDS = String.raw`check|verify|confirm|make\s+sure|ensure|assert|expect`;
/** A clause that only looks at what shows ("then check its date", "and tell me its title"): after a find, it keeps it a find. */
const LOOK_CLAUSE = new RegExp(String.raw`^(?:${CHECK_WORDS}|see|look|read|open|tell\s+me|show\s+me)\b`, "i");
/** The goal checks what the page shows. */
const CHECKS_PAGE = new RegExp(String.raw`\b(?:${CHECK_WORDS})\b`, "i");
/** Values given for a new entry, or a record that must last: what makes an "Add" a save. */
const GIVES_VALUES = /\b(?:typ(?:e|es|ed|ing)|fill(?:s|ed|ing)?|enter(?:s|ed|ing)?|input(?:s|ted|ting)?|writ(?:e|es|ing)|wrote|named|called|titled|keep|kept|persist(?:s|ed)?|reload(?:s|ed|ing)?|refresh(?:es|ed|ing)?|reopen(?:s|ed|ing)?)\b/i;

/** A claim about how many of something show ("there are three Delete buttons", "exactly 2 rows"): only then is pressing Add just a press. */
const COUNT_CLAIM = /\b(?:there\s+(?:is|are)\s+(?:now\s+)?(?:exactly\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b|(?:exactly\s+)?(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\s+[\p{L}-]+s\b)/iu;
/**
 * The outcome said as a count in a clause of its own, with no check word ("click Add Element 3 times, 3 Delete
 * buttons", "…; now 2 rows", "… -> exactly 3 items"): how many of a thing must show is what the goal looks at.
 * The clause starts after a stop, a comma, a semicolon, a colon, an arrow or "and/then/so/now/until", and is the count
 * and a plural name of up to three words, never a count of presses ("3 times", "twice", "2 clicks"). Pure.
 */
const OUTCOME_COUNT = /(?:[.,;:]|->|=>|\u2192|\b(?:and|then|so|now|until|giving|leaving|showing|shows?)\b)\s*(?:(?:then|now|there\s+(?:are|is)|you\s+(?:get|see)|exactly)\s+)*(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?!(?:times|clicks|presses|taps|goes|tries)\b)(?:[\p{L}-]+\s+){0,2}?(?!(?:times|clicks|presses|taps|goes|tries)\b)[\p{L}-]+s\b(?=\s*(?:$|[.,;!?)]|\b(?:show(?:s|n|ing)?|appear(?:s|ed)?|visible|listed|on\s+(?:the\s+)?(?:page|screen)|below|left|now)\b))/iu;
/**
 * The goal's words with a pressed Add button set aside ("Click Add Element three times and check there are
 * three Delete buttons"): only when that press is all the goal says of adding, it checks what the page
 * shows, and it gives no values and asks nothing to last. Otherwise the goal as it was: "Add a contact
 * Ines and check Ines is listed" and "Click Add, type Ines, then check…" still ask for a record. Pure.
 */
export function withoutAddPress(goal: string): string {
  const rest = goal.replace(PRESS_ADD, " ");
  // Looking at the result: a check word with a count claim, or the count said as the outcome in a clause of its own.
  const looks = (CHECKS_PAGE.test(rest) && COUNT_CLAIM.test(rest)) || OUTCOME_COUNT.test(rest);
  if (rest === goal || !looks || GOAL_SAVES.test(rest) || GIVES_VALUES.test(rest)) return goal;
  return rest;
}

/** A count of things said as a number or a count word ("three", "3", "twice"), never "a" or "an". */
const COUNT_WORD = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|several|a\s+few|some)`;
/** Adding, said with a count of the things added ("add three", "adding 2 rows") or a count of presses ("Add Element 3 times"). */
const ADD_COUNTED = new RegExp(String.raw`\badd(?:s|ed|ing)?\b(?:\s+(?!(?:and|then|to|it|them)\b)[\p{L}-]+){0,2}?\s+${COUNT_WORD}\b|\badd\b[^.;,]{0,40}?\b(?:${COUNT_WORD}\s+times|once|twice)\b`, "iu");
/** A value given for what is added: quoted words, a named or titled thing, words it says or holds, a list in brackets or after a colon. */
const ADD_VALUE = /["\u201c\u201d][^"\u201c\u201d]{1,80}["\u201c\u201d]|\([^()]*,[^()]*\)|\b(?:with|saying|says|reading|containing|labell?ed|entitled)\b|:\s*[\p{L}\p{N}][\p{L}\p{N} -]{0,30},\s*[\p{L}\p{N}]/iu;
/**
 * A goal that adds things only by pressing: it says to add a counted number of them ("add three and see that all
 * three turn up", "Add Element 3 times") and names no value to type for them (no quoted words, nothing named,
 * called, titled or "with" a value, no list of values, no typing word). Such a step's intent is a click, not a
 * fill: a planner's fill or fill-and-save label on it asks for typing the goal never gave. Read from the GOAL, so
 * it is the same for every plan of one goal. Pure.
 */
export function addsByPressOnly(goal: string): boolean {
  return ADD_COUNTED.test(goal) && !ADD_VALUE.test(goal) && !GIVES_VALUES.test(goal);
}

/** A goal that checks or looks at what shows after its doing ("check…", "make sure…", "see that…"). */
const SEES_RESULT = new RegExp(String.raw`\b(?:${CHECK_WORDS}|see)\b`, "i");
/**
 * What the goal asks to save or change, read from its own doing words only (claimwords.ts ownDoingWords): what the
 * page is said to say or show ("check the manual says it records changes") and a noun's describing participle ("the
 * film marked as Best Picture") ask for nothing. "save a note saying it records changes" still saves. Pure.
 */
export function goalAsks(goal: string): { saves: boolean; changes: boolean } {
  // "Get me a post published", "get me updates by email": a thing asked to be made or sent is saved, whatever else is said.
  if (asksItemMade(goal)) return { saves: true, changes: true };
  const read = withoutSignIn(withoutAskedItem(withoutBookNoun(ownDoingWords(goal)), goal).replace(NOT_A_RECORD, " "));
  const g = withoutAddPress(read);
  const saves = GOAL_SAVES.test(g);
  // A pressed Add set aside is still a press that adds something to the page: a change, held to every change rule.
  if (g !== read) return { saves, changes: true };
  // Adding a counted number of things with no value given for them, then looking at what shows ("add three and
  // see that all three turn up"): presses, as withoutAddPress reads "Click Add Element three times and check…".
  // No record with values to save; still a change, so everything held to a change stays.
  if (saves && addsByPressOnly(goal) && SEES_RESULT.test(goal)) return { saves: false, changes: true };
  return { saves, changes: saves || GOAL_CHANGES.test(g) };
}

/** A step's words that keep a record on the site: saving, adding, creating, posting, changing or deleting one. "Submit", "apply" and "verify" alone keep nothing. */
const KEEPS_RECORD = /\b(?:save|create|add|post|publish|record|log(?!\s*(?:in|on|out|off)\b)|update|edit|change|rename|register|book|upload|delete|remove|send)(?:s|es|ing|ed|d)?\b/i;

/**
 * A step that saves something the site keeps (its words, or the goal's): what is said of a save ("no
 * save was seen sent to the site") is said only of one. A code verified or a coupon applied isn't one.
 */
export function savesRecord(stepWords: string, goal: string): boolean {
  // A code or value with a number in it ("SAVE-1234", "A1B2") is a value, never a verb.
  const words = stepWords.replace(/[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)*/gu, (w) => (/\p{N}/u.test(w) ? " " : w));
  return KEEPS_RECORD.test(withoutSignIn(withoutChoices(withoutBookNoun(words)).replace(NOT_A_RECORD, " "))) || goalAsks(goal).changes;
}

/**
 * What counts as giving a value: typing one, choosing one from a list, ticking a box or choosing a
 * radio (a form of pickers and checkboxes is filled in without a key pressed).
 */
// A file given (upload) and a slider set (slide) are values given too.
const TYPED = new Set(["fill", "type", "select", "check", "uncheck", "upload", "slide"]);
export const CHOOSING = /^(radio|checkbox|switch|option|menuitemradio|menuitemcheckbox)$/i;
const PRESSED = new Set(["click", "dblclick", "long_press"]);
type AnyAction = { type: string; key?: string; target?: { role?: string; name?: string } };

/** A value given (typed, chosen or ticked). */
export function gives(a: AnyAction): boolean {
  return TYPED.has(a.type) || (PRESSED.has(a.type) && CHOOSING.test(a.target?.role ?? ""));
}

/** Enter (or Ctrl/Cmd+Enter) pressed: what sends a form from a field. */
export const entersKey = (key: string | undefined) => /^(?:(?:Control|Ctrl|Meta|Cmd|Command)\+)?(?:Enter|NumpadEnter)$/i.test(key ?? "");

/** An action that could send a form: a click or double click, or Enter pressed (in a field). */
export function sends(a: AnyAction): boolean {
  return PRESSED.has(a.type) || (a.type === "press" && entersKey(a.key));
}

/** A control's name that reads like a save or submit ("Save invoice", "Create account", "Add", "OK"). */
export const sendName = (name: string) => SEND_NAME.test(name) || SEND_NAME.test(spacedName(name)) || BUY_NAME.test(spacedName(name));

/** A buy press, as a submit of the form it is in (real sites' buy presses are refused before they happen, act.ts). */
const BUY_NAME = /\b(buy|purchase|pay|check\s?out)\b/i;

/**
 * A control name with code-style joins read as spaces ("btn_purchase_label", "submitOrder",
 * "save-button"), as names leaked from a site's code or translation keys are: their words still say what it does.
 */
export const spacedName = (name: string) => name.replace(/[_.]+/g, " ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2");

/**
 * A press that saves: Enter in a field, or a click on a control named like a save ("Save invoice",
 * "Add", "OK"). A click on a suggestion, a tab, a toggle or "Upload file" after the typing isn't one.
 */
export function savePress(a: AnyAction): boolean {
  if (a.type === "press") return entersKey(a.key);
  // A press at a point of a picture (a drawn "OK"): its name is what the actor said is drawn there.
  // The element's own name there (often none, on a canvas), or else the words the actor said are drawn there.
  if (a.type === "click_at") return !(a as { press?: string }).press && (pointSendName((a as { name?: string }).name ?? "") || pointSendName((a as { what?: string }).what ?? ""));
  return PRESSED.has(a.type) && !CHOOSING.test(a.target?.role ?? "") && (sendName(a.target?.name ?? "") || SEND_SYMBOL.test(a.target?.name ?? ""));
}

/** A key that sends what a keypad entered, by its symbol alone: an arrow, a return or a tick ("→", "⏎", "✓"). */
const SEND_SYMBOL = /^\s*(?:→|➔|➜|➝|⟶|⏎|↵|↩|✓|✔|☑)\s*$/u;
/** What the actor said is drawn at a point it pressed, read as a control's name: "the OK key" → "OK". */
const POINT_FILLER = /\b(?:the|drawn|painted|key|button|digit|number|letter|keypad|pad|canvas|on|at|tile|cell|arrow|icon|symbol)\b/gi;
const pointName = (what: string) => what.replace(/["'“”‘’]/g, " ").replace(POINT_FILLER, " ").replace(/\s+/g, " ").trim();
const pointSendName = (what: string) => { const w = pointName(what); return Boolean(w) && (sendName(w) || SEND_SYMBOL.test(w)); };

/** One letter or digit: a key of a keypad (a button, or a point of a drawn one). */
const KEY_CHAR = /^[\p{L}\p{N}]$/u;
/** The fewest key presses in a row that count as a value entered on a keypad (a PIN, a code). */
export const KEYPAD_RUN = 3;

/**
 * The indices of the presses in `done` that entered a value on a keypad: a run of KEYPAD_RUN or more
 * presses in a row (a click on an element, or a press at a point of a picture) each on a key that is one
 * letter or digit ("7", "2", "9", "1"). A code typed on a drawn or div-built pad is typed, though no key
 * of the keyboard was. One or two such presses (a page number, a tab "A") aren't a value. Only ever lets
 * the step's check decide: never a pass by itself.
 */
export function keypadPresses(done: readonly CachedAction[]): number[] {
  const out: number[] = [];
  let run: number[] = [];
  const flush = () => { if (run.length >= KEYPAD_RUN) out.push(...run); run = []; };
  done.forEach((a, i) => {
    const x = a as AnyAction & { name?: string; what?: string };
    const name = x.type === "click_at" ? ((x as { press?: string }).press ? undefined : pointName(x.name || x.what || "")) : PRESSED.has(x.type) && !CHOOSING.test(x.target?.role ?? "") ? (x.target?.name ?? "").trim() : undefined;
    if (name !== undefined && KEY_CHAR.test(name)) run.push(i);
    else flush();
  });
  flush();
  return out;
}

/** A keypad's key that takes back the last key ("‹", "⌫", "Backspace", "Del"). */
const PAD_BACK = /^(?:‹|«|⌫|⌦|back\s?space|backspace|delete|del)$/iu;

/**
 * What this step has keyed into a keypad of single-key controls (a PIN pad of divs that shows only dots,
 * or nothing, for what was entered), by the browser's own record of its presses: each one-letter or digit
 * key adds itself, a back key takes the last one off, a send key ("→", "OK") or any other action starts it
 * afresh. Said to the actor only (a page whose dots don't say which keys went in), never a check or a
 * pass. The keys, or nothing when the last action wasn't a key of the pad. Pure.
 */
export function padEntered(done: readonly CachedAction[]): string | undefined {
  let keys = "";
  let onPad = false;
  for (const a of done) {
    const x = a as AnyAction;
    const name = PRESSED.has(x.type) && !CHOOSING.test(x.target?.role ?? "") ? (x.target?.name ?? "").trim() : undefined;
    if (name !== undefined && KEY_CHAR.test(name)) {
      keys += name;
      onPad = true;
    } else if (name !== undefined && onPad && PAD_BACK.test(name)) keys = keys.slice(0, -1);
    else {
      keys = "";
      onPad = false;
    }
  }
  return onPad ? keys : undefined;
}

/** The fewest one-letter or digit controls on a page that make it a keypad (padEntered is said only there). */
export const PAD_KEYS = 6;

/** Whether the page's controls (their names) make a keypad: PAD_KEYS or more of one letter or digit each. Pure. */
export function padOnPage(names: Iterable<string>): boolean {
  let n = 0;
  for (const name of names) if (KEY_CHAR.test(name.trim()) && ++n >= PAD_KEYS) return true;
  return false;
}

/** What the actor is told after a press of a keypad's key: what the record says is keyed in so far (padEntered). */
export function padEnteredNote(keys: string): string {
  return keys ? `(keyed in so far on this keypad, by the browser's record of its presses since the last send or other action: "${keys.split("").join(" ")}"; a pad that shows dots or nothing doesn't say which)` : "(keyed in so far on this keypad, by the browser's record: nothing; every key was taken back)";
}

export interface Shortfall {
  /** In a person's words, for the step's reason. */
  why: string;
  /** A save-like control was tried and couldn't be pressed: the step is a FAIL that says so. */
  tried: boolean;
  /**
   * No save was pressed after the typing, but the site saved it by itself (AutosaveSeen): not a
   * shortfall to tell the actor, and never a pass on its own. The step is only "waiting for proof": the
   * fresh-page-load proof of its own typed values must hold, strong, or it ends NOT SURE (run.ts).
   */
  autosaved?: true;
  /** It saved by itself to another host (AutosaveSeen.elsewhere): not a save to press, and not proven: NOT SURE. */
  elsewhere?: true;
}

/**
 * What the page did after a step's typing, measured by the run once the page had a moment to save
 * (no AI): `wrote`, a write to the site itself (never another host) tied to the typing (sent during it,
 * after it, or during a later action that isn't a press), answered 2xx/3xx with no error shape;
 * `saveControl`, the name of an enabled save-like control anywhere on the page (or in the open modal
 * dialog the typing was in), read after the typing: a draft autosave with a Save or Publish still to
 * press is not saved.
 */
export interface AutosaveSeen {
  wrote: boolean;
  saveControl?: string;
  /** No write to the site itself, but one to another host came of the typing, answered 2xx/3xx: that host. */
  elsewhere?: string;
}

/** The step's label while its own fresh-page-load proof is still to come. */
export const AUTOSAVED_LABEL = "saved by itself as you typed (checking it stuck)";

const nameOf = (a: { target?: { name?: string } }) => a.target?.name ?? "";

/**
 * Whether the goal takes any one item of a kind ("buy one book", "add any product", "pick a random
 * hotel"), not a named one: it says one/any/a single/some/a random before a noun, and names no item
 * itself (no quoted words, no "called", "named" or "titled").
 */
export function anyItemGoal(goal: string): boolean {
  if (/["“”][^"“”]+["“”]|\b(called|named|titled|entitled)\b/i.test(goal)) return false;
  return /\b(any|one|a single|some|a random|whichever|an? arbitrary)\s+(?!(?:of|more|by|time|times|step|steps|way|thing|day|moment|another|other)\b)(?:\p{L}+\s+)?\p{L}{3,}/iu.test(goal);
}

/** What the actor is told when one item's control did nothing and the goal takes any item. */
export function anotherItemProblem(name: string): string {
  const n = name.replace(/\s+/g, " ").trim().slice(0, 40);
  return `Pressing '${n}' on that item did nothing: the page didn't change and nothing was sent. The goal takes any one item, not only that one: press '${n}' on another item instead and go on with that item (the goal's words win over a step that names the first item).`;
}

/**
 * The goal's words for particular files it doesn't name ("both files", "the two files", "these files",
 * "my files"), or nothing: files the tester's own samples can't stand in for.
 */
export function particularFiles(goal: string): string | undefined {
  return /\b(?:both|these|those|the\s+(?:two|three|four|five|given|provided|supplied|attached|following|listed|right|correct|same)|my|our|your|their)\s+(?:\p{L}+\s+)?files?\b/iu.exec(goal)?.[0];
}

/**
 * The words a pressed control showed on screen when its accessible name said something else (act.ts
 * labels it `… (it shows "Pay now")`), or nothing.
 */
export function shownWords(label: string): string | undefined {
  return /\(it shows "([^"]+)"\)/.exec(label)?.[1];
}

/**
 * The step's actions with each press whose visible words read like a save or submit ("Pay now", under a
 * lying accessible name "Cancel order") named by those words, so intentShortfall counts it as the save a
 * person saw pressed. Other actions, and presses whose visible words aren't a save, stay as they are.
 */
export function withShownSaves(done: readonly CachedAction[], shown: ReadonlyMap<CachedAction, string>): CachedAction[] {
  return done.map((a) => {
    const words = shown.get(a);
    if (!words || !("target" in a) || !a.target || savePress(a as AnyAction)) return a;
    const as = { ...a, target: { ...a.target, name: words } } as CachedAction;
    return savePress(as as AnyAction) ? as : a;
  });
}

/**
 * What the intent needs that the actions don't show, or nothing. `done`: the step's actions that
 * worked, in order. `failed`: the ones the browser tried and that didn't work. With typing needed, the
 * save must come after the last value typed: a click before it ("New invoice") opened the form, it
 * didn't send it.
 */
/**
 * The clicks among `done` that pressed the submit control of the same form as the field typed in last before them
 * (act.ts Outcome.form): a save whatever else the control's name says (a search's unnamed magnifier). A plain button
 * (type=button), another form's submit, a click with no typing before it, or a submit named as a wizard's step
 * (STEP_SUBMIT: "Next", "Back", "Preview") is never one. Pure.
 */
export function sameFormSubmits(done: readonly CachedAction[], forms: ReadonlyMap<CachedAction, { key: string; submits: boolean }>): Set<CachedAction> {
  const out = new Set<CachedAction>();
  let typedIn: string | undefined;
  for (const a of done) {
    const f = forms.get(a);
    if (gives(a as AnyAction)) typedIn = f?.key || undefined;
    else if (a.type === "click" && f?.submits && typedIn !== undefined && f.key === typedIn && !STEP_SUBMIT.test(nameOf(a as { target?: { name?: string } }))) out.add(a);
  }
  return out;
}

/**
 * A submit control whose name moves through a form, back or ahead, or only shows it ("Next", "Continue", "Back",
 * "Preview", "Review"), or clears or leaves it: a wizard's step, never the save (sameFormSubmits).
 */
const STEP_SUBMIT = /\b(?:next|continue|proceed|forward|back|previous|prev|preview|review|step|skip|later|cancel|reset|clear|undo|edit|change|close|exit|return)\b/iu;

export function intentShortfall(needs: IntentNeeds, done: readonly CachedAction[], failed: readonly CachedAction[] = [], seen?: AutosaveSeen, o: { /** sameFormSubmits: clicks that submitted the form typed in. */ formSubmits?: ReadonlySet<CachedAction> } = {}): Shortfall | undefined {
  if (!needs.fill && !needs.submit) return undefined;
  const lastTyped = Math.max(done.reduce((k, a, i) => (gives(a as AnyAction) ? i : k), -1), ...keypadPresses(done), ...widgetPicks(done));
  // Tried and couldn't: only a control that can be nothing but a save ("Save invoice", not "Continue").
  const triedSave = failed.find((a) => sends(a as AnyAction) && SAVE_NAME.test(nameOf(a as { target?: { name?: string } })));
  const tried = triedSave ? nameOf(triedSave as { target?: { name?: string } }) : "";
  if (needs.fill && lastTyped < 0) {
    if (needs.submit && triedSave) return { why: `its intent says to fill in values and save, and nothing was typed: '${tried}' couldn't be pressed`, tried: true };
    return { why: `its intent says to fill in values${needs.submit ? " and save or submit them" : ""}, and nothing was typed`, tried: false };
  }
  // A file saved by downloading it: the download is the save (nothing was typed for a button to send).
  if (needs.submit && needs.savesFile && done.some((a) => a.type === "download")) return undefined;
  if (needs.submit) {
    const after = done.slice(lastTyped + 1);
    if (!after.some((a) => savePress(a as AnyAction) || Boolean(o.formSubmits?.has(a))) && !drawnSubmit(done, lastTyped)) {
      if (triedSave) return { why: `never pressed '${tried}': it was tried and couldn't be pressed`, tried: true };
      // Typed (not only picked), a write to the site came of it, and no save-like control is left to press.
      const typedText = done.some((a) => (a.type === "fill" || a.type === "type") && !/^(combobox|searchbox)$/i.test(((a as AnyAction).target ?? (a as { into?: { role?: string } }).into)?.role ?? ""));
      if (typedText && seen?.wrote && !seen.saveControl) return { why: AUTOSAVED_LABEL, tried: false, autosaved: true };
      // It saved by itself, but to another host (a database service): said as it is, never "no save
      // pressed", and never told to the actor as a save still to press. Still NOT SURE: not proven here.
      if (typedText && seen && !seen.wrote && seen.elsewhere && !seen.saveControl) return { why: `the page saved the typing by itself, but to another address (${seen.elsewhere}), not the site's own, and this tester doesn't prove saves it can only see go elsewhere yet`, tried: false, elsewhere: true };
      // The page saved by itself, but a save-like control is still there to press: named, so the reason says which.
      const still = typedText && seen && (seen.wrote || seen.elsewhere) && seen.saveControl ? `, though the page sent the typing by itself and "${seen.saveControl}" is still there to press` : "";
      return { why: needs.fill ? `its intent says to save or submit what it filled in, and no save or submit button was pressed after the typing${still}` : `its intent says to save or submit, and no save or submit button was pressed${still}`, tried: false };
    }
  }
  return undefined;
}

/** A stepper's key, by its symbol or words ("+", "−", "▲", "Increase"). */
const STEPPER_KEY = /^\s*(?:[+\-−–▲▼△▽↑↓]|increase|decrease|increment|decrement|plus|minus|add one|remove one)\s*$/iu;
/** A date picker's way to another month or year ("‹", "»", "Previous month", "next year"). */
const CALENDAR_NAV = /^\s*(?:[‹›«»<>◀▶←→]{1,2}|(?:previous|prev|next|last)\s+(?:month|year)|[‹›«»<>◀▶←→]\s*(?:month|year)|(?:month|year)\s*[‹›«»<>◀▶←→])\s*$/iu;
/** A control that opens a list to choose from ("Choose", "Select a country", "Pick…"), or one by its role. */
const LIST_OPENER = /^\s*(?:choose|select|pick)\b/i;
const OPENER_ROLE = /^(combobox|listbox)$/i;
/** What a list opened offers: an item, an option, a cell. */
const PICKED_ROLE = /^(item|option|menuitem|listitem|gridcell|cell|treeitem)$/i;

/**
 * Whether a press, by its label ("Clicking on '›' button"), was on a widget's stepping control: a date
 * picker's way to another month or year, or a stepper's "+" or "−". Such a press that changed the page
 * gives its turn back (run.ts), as a hostile date picker can take a dozen. Never a check or a pass.
 */
export function widgetNavPress(label: string): boolean {
  const name = /'(.*)'/.exec(label)?.[1];
  return name !== undefined && (CALENDAR_NAV.test(name) || STEPPER_KEY.test(name));
}

/**
 * The indices of the presses in `done` that set a value on a custom widget rather than typing it: a
 * stepper's "+" or "−", a day chosen after stepping a date picker's months ("‹", "‹", "14"), and an item
 * chosen from a list a press just opened ("Choose", then "Product designer"). A long form of pickers is
 * filled though no key was pressed. Only for the intent shortfall: never a pass by itself, the check decides.
 */
export function widgetPicks(done: readonly CachedAction[]): number[] {
  const out: number[] = [];
  done.forEach((a, i) => {
    const x = a as AnyAction;
    if (!PRESSED.has(x.type)) return;
    const name = (x.target?.name ?? "").trim();
    const role = x.target?.role ?? "";
    if (!name || sendName(name)) return;
    if (STEPPER_KEY.test(name)) return void out.push(i);
    const prev = done[i - 1] as AnyAction | undefined;
    if (!prev || !PRESSED.has(prev.type)) return;
    const prevName = (prev.target?.name ?? "").trim();
    // A day of the month, right after the picker was stepped to its month (or a cell of a date grid).
    if (/^\d{1,2}$/.test(name) && (CALENDAR_NAV.test(prevName) || /^gridcell$/i.test(role))) return void out.push(i);
    // An item chosen right after a press that opened its list.
    if ((LIST_OPENER.test(prevName) || OPENER_ROLE.test(prev.target?.role ?? "")) && PICKED_ROLE.test(role) && !LIST_OPENER.test(name)) out.push(i);
  });
  return out;
}

/** Words of a point press that say it is a field, or a way back or out, never a send. */
const POINT_NOT_SEND = /\b(?:field|box|input|textbox|text\s+box|blank|cancel|back|close|clear|reset|delete|remove|undo|previous|prev)\b/i;

/**
 * A page drawn on a canvas has no named control to press: its last press, at a point, after the typing
 * (or with none, the press the flow ended on) is its submit, unless the words the actor said are drawn
 * there name a field or a way back or out. Only when nothing in the step was pressed by name (a page with
 * controls by name has its save pressed by name) and the press was a plain left one. Never a pass by
 * itself: the step's check must still hold.
 */
export function drawnSubmit(done: readonly CachedAction[], lastTyped: number): boolean {
  const k = done.length - 1;
  const last = done[k] as (AnyAction & { name?: string; what?: string; press?: string }) | undefined;
  if (!last || last.type !== "click_at" || last.press || k <= lastTyped) return false;
  if (done.some((a) => PRESSED.has(a.type) || a.type === "press")) return false;
  const words = `${last.name ?? ""} ${last.what ?? ""}`.trim();
  return Boolean(words) && !POINT_NOT_SEND.test(words);
}

/**
 * The step's last values given were a code typed one character a box (4 to 12 boxes in a row, as
 * one-time-code inputs are): such boxes are often sent by the page itself once the last one is filled.
 * Clicks on the next box between don't break the run; any other value given does.
 */
export function codeTypedInBoxes(done: readonly CachedAction[]): boolean {
  let n = 0;
  // A few characters typed at once into one box run on into the next boxes as such boxes move the
  // focus on ("27" typed into box 5 fills boxes 5 and 6): counted, when most boxes took one character each.
  let runs = 0;
  let longRuns = 0;
  for (let k = done.length - 1; k >= 0; k--) {
    const a = done[k]! as AnyAction & { value?: string; into?: { role?: string } };
    if (!gives(a)) continue;
    const role = (a.target ?? a.into)?.role ?? "textbox";
    const v = (a.value ?? "").trim();
    if (!((a.type === "fill" || a.type === "type") && /^(textbox|spinbutton)$/i.test(role))) break;
    if (/^[\p{L}\p{N}]$/u.test(v)) n++;
    else if (a.type === "type" && /^[\p{N}]{2,3}$/u.test(v) && runs < 2) runs++;
    // An actor that lost its place types the rest of the code again into a later box ("93027", then
    // "3027", "027"): such boxes keep one character each and move the focus on, so each run is counted
    // once, with at least 3 boxes taking one character and at most 12 typings in all (codeRetyped).
    else if (a.type === "type" && /^[\p{N}]{2,12}$/u.test(v)) longRuns++;
    else break;
  }
  return (n >= 4 && n <= 12 && longRuns === 0) || codeRetyped(n, runs + longRuns);
}

/** codeTypedInBoxes: `single` boxes that took one character, and `runs` of digits typed into one box that ran on. Pure. */
export function codeRetyped(single: number, runs: number): boolean {
  return runs >= 1 && single >= 3 && single + runs >= 4 && single + runs <= 12;
}

/**
 * A control that commits what was typed, by its words ("Save", "Save changes", "Publish", "Add
 * comment", "Done", "OK"): wider than a save press on purpose, as one still to press keeps the shortfall.
 * Whole words: "Saved" (a status) never matches "save".
 */
export const COMMIT_CONTROL = String.raw`\b(save|submit|publish|post|send|confirm|apply|update|done|finish|ok|add|create|register|record|book|place)\b`;

/**
 * Runs in the page (self-contained): the name of the first enabled, shown control whose words read like
 * a commit (`source`, COMMIT_CONTROL), anywhere on the page and in open shadow roots, or "" for none.
 * When the focus is in an open modal dialog (the page behind it can't be used), only that dialog.
 */
export function saveControlOnPage(source: string | readonly [string, string]): string {
  // A pair: the words that count, and those of them that count anywhere (not only in a form or dialog).
  const [src, anywhere] = typeof source === "string" ? [source, String.raw`\b(save|submit|publish|update|apply|confirm|done|finish)\b`] : source;
  const re = new RegExp(src, "i");
  const strong = new RegExp(anywhere, "i");
  // Link-styled commits too ("<a class=btn href=#>Publish</a>", role=link, an image submit): a link that
  // only acts on this page (href "#", empty or javascript:), never one that goes to another page.
  const SEL = 'button, [role=button], input[type=submit], input[type=button], input[type=image], [role=menuitem], [role=link], a[href]';
  const goesAway = (el: Element) => el.tagName === "A" && !/^\s*(#.*|javascript:.*)?$/i.test(el.getAttribute("href") ?? "");
  const modalOf = (el: Element | null): Element | null => {
    for (let x = el; x; x = x.parentElement ?? ((x.getRootNode() as ShadowRoot).host ?? null)) {
      if (x.getAttribute?.("aria-modal") === "true") return x;
      try {
        if (x.tagName === "DIALOG" && x.matches(":modal")) return x;
      } catch {
        // no :modal in this browser
      }
    }
    return null;
  };
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  const scope: ParentNode = modalOf(active) ?? document;
  const found: Element[] = [];
  const walk = (root: ParentNode) => {
    for (const el of Array.from(root.querySelectorAll(SEL))) found.push(el);
    for (const el of Array.from(root.querySelectorAll("*"))) if (el.shadowRoot) walk(el.shadowRoot);
  };
  walk(scope);
  for (const el of found.slice(0, 2000)) {
    const h = el as HTMLElement & { disabled?: boolean; value?: string };
    if (h.disabled || h.getAttribute("aria-disabled") === "true" || h.closest("fieldset[disabled], [inert]")) continue;
    if (goesAway(el)) continue;
    // The site's own menu (a nav bar's "New item") is a way elsewhere, not this form's save.
    if (h.closest("nav, [role=navigation]")) continue;
    if (!h.getClientRects().length) continue;
    const cs = getComputedStyle(h);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const words = [h.getAttribute("aria-label"), el.tagName === "INPUT" ? (h.getAttribute("type") === "image" ? h.getAttribute("alt") : h.value) : h.textContent, h.getAttribute("title")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    // Words that commit an edit (Save, Update, Publish, Done) count anywhere; words that start something
    // new or say little alone (Add, Create, Book, Post, OK) only inside a form or dialog: a page's own
    // "Add invoices" or "Create project" button beside an autosaving box is not that box's save.
    if (words && re.test(words) && (strong.test(words) || h.closest("form, [role=form], dialog, [role=dialog], [aria-modal=true]"))) return words.slice(0, 60);
  }
  return "";
}

/**
 * A value picked, not typed: an option chosen from a list, a box ticked or unticked, a radio, a file
 * given, a slider set, a card moved. A page often takes such a pick at once (a file checked as it is
 * chosen, a filter applied): there may be no button left to press for it.
 */
const PICKED = new Set(["select", "check", "uncheck", "upload", "slide", "drag", "drag_at"]);
export function picks(a: AnyAction): boolean {
  return PICKED.has(a.type) || (PRESSED.has(a.type) && CHOOSING.test(a.target?.role ?? ""));
}

/** Every value the step gave was picked (at least one), and nothing was typed. */
export function pickedOnly(done: readonly CachedAction[]): boolean {
  const given = done.filter((a) => gives(a as AnyAction));
  return given.length > 0 && given.every((a) => picks(a as AnyAction)) && !done.some((a) => a.type === "fill" || a.type === "type");
}

/**
 * The controls that would still send a pick, for saveControlOnPage: the commit words, and going on with
 * it or sending a chosen file (Continue, Next, Upload, Import). The pair's second: those that count
 * anywhere on the page, not only in a form or dialog. Wide on purpose: any such control left keeps the
 * shortfall, so only a page with nothing left to press for the pick (it took it at once) lets it go.
 */
export const PICK_COMMIT: readonly [string, string] = [
  String.raw`\b(save|submit|publish|post|send|confirm|apply|update|done|finish|ok|add|create|register|record|book|place|continue|next(?!\.\w)|proceed|upload|import|attach|verify|check|go|search|filter|order|buy|pay|checkout)\b`,
  String.raw`\b(save|submit|publish|update|apply|confirm|done|finish|continue|next(?!\.\w)|proceed|upload|import|attach|verify)\b`,
];

/**
 * A short line that says something was just done and accepted: "Order confirmed", "Your message has
 * been sent", "Voucher verified", "Payment successful", "Thank you for your order". The done word ends
 * the line or is said as done ("has been", "was", "successfully"), so a heading that only names a kind of
 * thing ("Confirmed bookings", "Sent items") isn't one; nor is anything said as not yet ("not received",
 * "pending", "will be sent"). "Saved" never counts: a page's own "Saved" is not a save.
 */
const DONE_WORD = String.raw`(?:confirmed|placed|submitted|sent|verified|completed|booked|received|accepted|scheduled|uploaded|subscribed|registered|processed)`;
const DONE_AT_END = new RegExp(String.raw`\p{L}[\p{L}\p{N}'’ -]*\s${DONE_WORD}\s*[.!]*\s*$`, "iu");
const DONE_SAID = new RegExp(String.raw`\b(?:has|have|was|were)\s+(?:been\s+)?(?:successfully\s+)?${DONE_WORD}\b|\b${DONE_WORD}\s+successfully\b|\bsuccessful(?:ly)?\b|^\s*success\b|\bthank(?:s| you)\s+for\s+(?:your\s+)?(?:order|purchase|payment|booking|message|submission|request|signing up|subscribing|registering)\b`, "iu");
const NOT_YET = /\b(?:not|never|no|un\w+|awaiting|pending|yet|will|once|until|if|unless|failed|before)\b/i;
/** Words that say the done part itself ("confirmed", "sent", "successful", "thank you"): a check or quote on a confirmation line must name it, not only the thing ("Headphones" in "Headphones Order confirmed"). */
const NAMES_DONE = new RegExp(String.raw`\b${DONE_WORD}\b|\bsuccess(?:ful(?:ly)?)?\b|\bthank(?:s| you)\b`, "iu");
export function namesDone(text: string): boolean {
  return NAMES_DONE.test(text);
}
export function confirmsDone(line: string): boolean {
  const l = line.replace(/\s+/g, " ").trim();
  if (l.length < 6 || l.length > 100 || NOT_YET.test(l)) return false;
  return DONE_AT_END.test(l) || DONE_SAID.test(l);
}

/**
 * The lines of the page's text now that say something was just done (confirmsDone) and that the page
 * didn't have when the test began (`start`, its text then): what this run's own presses brought about.
 */
export function newConfirmations(now: string, start: string): string[] {
  const norm = (l: string) => l.replace(/\s+/g, " ").trim().toLowerCase();
  const was = new Set(start.split(/\n+/).map(norm));
  return [...new Set(now.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => confirmsDone(l) && !was.has(norm(l))))];
}

/**
 * The words a page says a change was made with ("Created", "Saved", "renamed", "updated", "added",
 * "attached"…). Wider than the done words: only ever counted on a line that also names a value the run
 * itself gave (changeDone), so a heading that names a kind of thing ("Saved items") isn't one.
 */
const CHANGE_WORD = String.raw`(?:created|saved|renamed|updated|added|attached|changed|moved|removed|deleted|archived|published|imported|uploaded|applied|stored|posted)`;
const NAMES_CHANGE = new RegExp(String.raw`\b${CHANGE_WORD}\b`, "iu");
/** A done word said with what it was done on or after ("Report submitted after the confirmation", "Booking confirmed for Friday"). */
const DONE_THEN = new RegExp(String.raw`^\p{L}[\p{L}\p{N}'’ -]*\s${DONE_WORD}\s+(?:after|on|at|for|to|by|in|with|from|via)\s+\p{L}`, "iu");
/** Words of a failure or a refusal: a line with one never says a change was made. */
const FAILED_SAID = /\b(?:errors?|invalid|couldn['’]?t|can['’]?t|cannot|unable|denied|rejected|wrong|required|missing|problem|try again|retry|undo)\b/i;
/** A line that says something failed, was refused, isn't done yet or is needed (never a change made). Pure. */
export function saysNotDone(line: string): boolean {
  return NOT_YET.test(line) || FAILED_SAID.test(line);
}
/** A quote names the done or change part itself ("Saved profile for…", "renamed to…"), not only the thing. */
export function namesChange(text: string): boolean {
  return NAMES_DONE.test(text) || NAMES_CHANGE.test(text);
}
/**
 * A short line saying the change the run made was made: a done line (confirmsDone), a done word said
 * with what it was done after or on (DONE_THEN), or a change word beside a value the run gave
 * ("Saved profile for Ada Lovelace", "report.pdf renamed to summary.pdf", "Created "Atlas" on the Pro
 * plan", "saved: <the note>"). The change word must be the page's, not part of the value typed. Never a
 * line that says it failed, isn't done yet or is needed. Pure.
 */
export function changeDone(line: string, given: readonly string[]): boolean {
  const l = line.replace(/\s+/g, " ").trim();
  if (l.length < 6 || l.length > 120 || NOT_YET.test(l) || FAILED_SAID.test(l)) return false;
  if (confirmsDone(l) || DONE_THEN.test(l)) return true;
  const low = l.toLowerCase();
  const values = given.map((v) => v.replace(/\s+/g, " ").trim().toLowerCase()).filter((v) => v.replace(/[^\p{L}\p{N}]/gu, "").length >= 3 && low.includes(v));
  if (!values.length) return false;
  let rest = low;
  for (const v of [...values].sort((a, b) => b.length - a.length)) rest = rest.split(v).join(" ");
  return NAMES_CHANGE.test(rest);
}
/**
 * The lines of the page's text now that say the run's change was made (changeDone) and that the page
 * didn't have when the test (or the step) began: newConfirmations, and the wider change lines that name
 * a value the run gave. Measured by machine; an AI judge's pass quoting one is measured on it (run.ts).
 */
export function changeConfirmations(now: string, start: string, given: readonly string[]): string[] {
  const norm = (l: string) => l.replace(/\s+/g, " ").trim().toLowerCase();
  const was = new Set(start.split(/\n+/).map(norm));
  return [...new Set(now.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => changeDone(l, given) && !was.has(norm(l))))];
}

/**
 * A step that only looks: each of its sentences starts with a looking verb ("Look at", "Read", "Check
 * that", "Check order total", "Verify", "Confirm the price": CHECK_WORDS, one list) and none says to do
 * anything (press, choose, fill, buy, open…). The words of what it looks at ("the Checkout Review heading",
 * "the Buy box") aren't something it does. Anything else isn't one. Only for the plan's shape (a look step
 * folded or kept): whether a step that did nothing passes is decided by what it did and the goal's own
 * clauses (goalDoings, doingUncovered), never by these words.
 */
const LOOK_START = /^(?:look(?:s|ing)?\s+(?:at|for|over|through)|read(?:s|ing)?|view(?:s|ing)?|see|note|find|locate|inspect|observe|examine|review(?:s|ing)?\s+(?:the|its?|what|how)|check(?:s|ing)?\s+(?:that|the|whether|if|its?|how|what|which)|check(?:s|ing)?(?=\s+(?!(?:out|in|off|it|them|all|both|each|every|box|boxes|mark)\b)[a-z])|verify|verifies|confirm(?:s|ing)?(?!\s+(?:the|your|my|this|that)\s+(?:order|booking|reservation|purchase|payment|subscription)\b(?!\s+(?:is|are|was|were|shows?|says?|reads?|matches|equals|total|totals|number|id|details?|summary|status|reference|date|price|amount)\b))|make\s+sure|ensure|assert|expect)\b/i;
const DOES = /\b(?:press|click|tap|hit|choose|select|pick|tick|submit|buy|purchase|pay|send|publish|delete|remove|fill|type|enter|add|sign|log|subscribe|open|go|navigate|drag|drop|upload|download|save|create|edit|toggle|accept|dismiss|close|check\s+out|order\s+(?:it|now|one))\b/i;
/** A verb's place: a clause's start, after a comma or colon, or after "and", "then", "to", "please", "now" and the like. */
const VERB_PLACE = String.raw`(?:^|[,:]\s*|\b(?:and|then|to|please|now|or|also|first|next|so|you|we)\s+)`;
/**
 * What, right after such a word, marks it as a thing and not a doing: a possessive or a joined word ("the
 * book's", "order-total"), a verb of its own ("the booking is shown"), "of", or a noun it names ("order total",
 * "order history", "post title", "booking reference"). Anything else after it, or nothing, leaves it a doing,
 * so a wrong guess leans toward a doing (never a quiet pass): "and place order", "then change quantity to 2",
 * "and book 7pm".
 */
const AS_THING = String.raw`(?![-'’])(?!\s+(?:is|was|are|were|has|have|had|will|would|should|must|can|could|may|might|shows?|reads?|says?|of|total|totals|subtotal|number|numbers|no|id|ids|status|history|summary|details?|date|dates|page|pages|list|lists|title|titles|reference|ref|code|confirmation|form|button|link|tab|section|field|value|amount|price|count|name|label|text|heading|header|info|information|log|line)\b)`;
/**
 * Words that are a thing as often as a doing (a book, an order, a post, a place, a set, a change, a check, a
 * reserve): a doing only in a verb's place and not marked as a thing by what follows (AS_THING): "and book the
 * 7pm slot", "then order pizza", "to place an order". Never "the book's price", "the order total", "the booking
 * reference is shown".
 */
/**
 * For "set", "change" and "post" only a possessive, a joined word, a verb of its own or "of" marks a thing:
 * in a verb's place they name the field they act on ("set the name to Ann", "change status to Closed", "post
 * text"), so AS_THING's noun list never applies to them.
 */
const AS_THING_SHORT = String.raw`(?![-'’])(?!\s+(?:is|was|are|were|has|have|had|will|would|should|must|can|could|may|might|shows?|reads?|says?|of)\b)`;
const DUAL_DOES = new RegExp(String.raw`${VERB_PLACE}(?:(?:book|order|place|reserve|check\s+(?:off|in\b|(?:the\s+|this\s+|that\s+|each\s+|every\s+)?(?:box|boxes|checkbox(?:es)?)))(?:s|ing)?\b${AS_THING}|(?:post|set|change)(?:s|ing)?\b${AS_THING_SHORT})`, "i");
/** Words that say, in a verb's place, to book, reserve or order something ("then order the item", "and place order", "book 7pm"). */
const ORDER_DOES = new RegExp(String.raw`${VERB_PLACE}(?:(?:book|order|reserve)(?:s|ing)?\b${AS_THING}|plac(?:e|es|ing)\s+(?:(?:an?|the|your|my|this|that)\s+)?order\b${AS_THING})`, "i");
/** "Confirm the order now", "confirm your booking": a doing; "Confirm the order" alone is a check of the order. */
const CONFIRM_ORDER_NOW = /\bconfirm(?:s|ing)?\s+(?:the|your|my|this|that)\s+(?:order|booking|reservation|purchase|payment)\s+now\b/i;
/** Words that say to do something (DOES), or a word that is a thing as often as a doing, in a verb's place (DUAL_DOES). Pure. */
export function saysToDo(words: string): boolean {
  return DOES.test(words) || DUAL_DOES.test(words.trim());
}
/** Words that say, in a verb's place, to book, reserve or order something ("then order the item", "Book the 7pm slot"), which a browser refuses. Pure. */
export function saysToOrder(words: string): boolean {
  return words.split(/[.;!?]+(?=\s|$)|\n+/).some((c) => ORDER_DOES.test(c.trim()) || CONFIRM_ORDER_NOW.test(c));
}
/** A leading place a sentence names before it says what to do ("On the book's product page, read …"): not a doing. */
const PLACE_FIRST = /^(?:on|in|at|within|from|under|inside)\s+(?:the|this|that|its|their|each|every|a|an|your|my)\b[^,.;:!?]{1,80},\s*/i;
export function looksOnly(title: string, intent: string): boolean {
  // A sentence ends at a stop before a space or the end, never inside a number ("$42.00") or a name ("index.html").
  const sentences = `${title.trim()}. ${intent.trim()}`.split(/[.;!?]+(?=\s|$)|\n+/).map((c) => c.trim()).filter(Boolean);
  return (
    sentences.length > 0 &&
    sentences.every((c) => {
      const place = PLACE_FIRST.exec(c)?.[0] ?? "";
      const look = c.slice(place.length);
      // The look word's own place is a verb's: what follows it is only a doing after "and", "then" or a comma.
      return LOOK_START.test(look) && !(place && saysToDo(place.replace(/,\s*$/, ""))) && !DOES.test(look.replace(LOOK_START, "")) && !DUAL_DOES.test(look.replace(LOOK_START, "").replace(/^\s+/, " "));
    })
  );
}

/**
 * Goal clauses that ask to do something on the page, by the verb they start with ("buy it", "press
 * \"Load forecast\"", "archive the Welcome message", "add three"): a clause that looks or goes somewhere
 * (open, go to, view, search, filter…), or checks (CHECK_WORDS: "check it says…", "confirm its price is…"),
 * is none, nor one whose verb isn't known here (a goal written as "Travel > It's Only the Himalayas > £45.17"
 * names no action to cover). Read from the GOAL, never the planner's words, so it is the same for every
 * plan of one goal. Quotes are kept. Pure.
 */
const GOAL_LOOK = /^(?:go(?:es)?\s+(?:to|back|into|through)|navigate|visit|view|look|read|see|browse|search|find|locate|filter|sort|scroll|hover|expand|collapse|zoom|show|return|head|open\b(?!\s+(?:a|an)\s+(?:new\s+)?(?:account|ticket|issue|case|request|order|support|application|claim)\b)(?!\s+(?:a|an)\s+new\b)|switch\s+to\s+(?:the\s+)?[\p{L}\p{N} '-]{0,30}\btabs?\b)/iu;
/**
 * After "confirm", what makes the clause a check of what shows, by its grammar: a that-clause ("confirm that
 * …", "confirm whether …") or a predicate of its own ("confirm the total is £5", "confirm the page shows …",
 * "confirm it works"). Anything else is "confirm" done to its object, a press the goal asks for ("confirm it",
 * "confirm the invitation", "confirm your booking"): a wrong guess leans toward a doing, never a quiet pass.
 */
const CONFIRM_SAYS = String.raw`\b(?:is|are|was|were|isn['’]t|aren['’]t|shows?|says?|reads?|lists?|displays?|contains?|includes?|matches|equals|costs?|appears?|has|have|works?|(?:it|that|there|this)['’]s)\b`;
const GOAL_CHECK = new RegExp(String.raw`^(?:(?!check(?:s|ing)?\s*-?\s*(?:out|in|off)\b)(?!check(?:s|ing)?\s+(?:the\s+|this\s+|that\s+|each\s+|every\s+|all\s+)?(?:box|boxes|checkbox(?:es)?)\b)(?!confirm(?:s|ing)?\b(?!\s+(?:that|whether|if|how|what|which|who|when|where)\b)(?!.*${CONFIRM_SAYS}))(?:${CHECK_WORDS})|see\s+(?:that|if|whether)|it\s+(?:shows|says|lists))\b`, "i");
/** The verbs that start a clause asking for something done. */
const GOAL_DOES = /^(?:press|click|tap|hit|choose|select|pick|tick|untick|uncheck|check|toggle|mark|switch|turn|enable|disable|type|enter|fill|write|input|set|change|update|edit|rename|clear|add|create|make|insert|save|submit|send|post|publish|apply|buy|purchase|order|pay|checkout|book|reserve|delete|remove|trash|discard|archive|cancel|subscribe|unsubscribe|join|register|upload|download|drag|move|reorder|star|pin|favou?rite|like|follow|vote|rate|reply|comment|share|invite|assign|attach|accept|approve|reject|dismiss|close|complete|finish|increase|decrease|empty|place|confirm)(?:s|es|ed|ing)?\b/i;
/** Verbs whose clause names the control or thing pressed, typed into or chosen ("click the About link", "mark apples completed"). */
const GOAL_NAMES_TARGET = /^(?:press|click|tap|hit|choose|select|pick|tick|untick|uncheck|check|toggle|mark|switch|turn|enable|disable|star|pin|favou?rite|like|follow|vote|rate|drag|move|reorder|upload|download|accept|approve|reject|dismiss|close|complete|finish|increase|decrease|type|enter|fill|write|input|set|change|update|edit|rename|clear|reply|comment)$/i;
/** Verbs a typed or chosen value given in the clause carries out ("add a note \"Pack lunch\"", "type 42"). */
const GOAL_BY_VALUE = /^(?:type|enter|fill|write|input|set|change|update|edit|rename|add|create|make|insert|post|reply|comment|choose|select|pick)$/i;
/**
 * The verbs a control that does a goal's verb is named by ("Buy", "Pay now" or "Order now" for buy; "Delete"
 * or "Remove" for delete), as stems, and the nouns that a finishing verb (COMMIT_VERB) makes that same doing
 * ("Place order", "Complete purchase", "Confirm booking"). Read from the control's OWN verb (controlDoings):
 * "Add to basket", "View basket", "Order history" or "Cancel order" never buys.
 */
interface DoesFamily { verbs: readonly string[]; nouns: readonly string[] }
const BUY_VERBS = ["buy", "purchas", "order", "pay"];
const BUY_NOUNS = ["order", "purchas", "payment", "checkout"];
const BUY_FAMILY: DoesFamily = { verbs: BUY_VERBS, nouns: BUY_NOUNS };
/** Checking out: done by a Checkout press, or by the buy it leads to. */
const CHECKOUT_FAMILY: DoesFamily = { verbs: ["checkout", "check out", ...BUY_VERBS], nouns: BUY_NOUNS };
const ADD_FAMILY: DoesFamily = { verbs: ["add", "creat", "new", "insert", "make"], nouns: [] };
const SAVE_FAMILY: DoesFamily = { verbs: ["sav", "submit", "send", "post", "publish", "apply", "updat", "done", "ok"], nouns: [] };
const DOES_FAMILY: readonly DoesFamily[] = [
  BUY_FAMILY,
  { verbs: ["delet", "remov", "trash", "discard"], nouns: ["delet", "remov"] },
  ADD_FAMILY,
  SAVE_FAMILY,
  { verbs: ["subscrib", "join", "sign up", "signup", "register"], nouns: ["subscription", "registration"] },
  { verbs: ["book", "reserv"], nouns: ["booking", "reservation"] },
];
/** Verbs that finish whatever their noun names ("Place order", "Complete purchase", "Confirm deletion", "Submit payment"). */
const COMMIT_VERB = /^(?:place|complete|confirm|submit|finish|finali[sz]e|make|send)$/;
/** Other words a control's name starts its doing with, general UI verbs: what makes "View basket" or "Cancel order" a view or a cancel. */
const UI_VERB = /^(?:view|open|show|see|go|back|close|cancel|edit|undo|track|return|continue|proceed|next|start|manage|change|clear|empty|hide|print|share|download|copy)$/;
/** A control's own word for its object that names no particular thing ("Buy now", "Save changes", "Delete selected"). */
const GENERIC_OBJECT = new Set(["now", "here", "selected", "changes", "change", "everything", "anyway", "again", "entry", "entries", "row", "rows", "item", "items", "all", "yes", "please", "securely", "today"]);
/** Words for one container a person adds things to: "Add to cart" and "add it to the basket" name the same thing. */
const SAME_CONTAINER = ["basket", "cart", "bag", "trolley"];
const stemOf = (w: string) => w.replace(/(?:es|s|ed|ing)$/, "").replace(/e$/, "");
/** A word of a control's name is the verb `stem` itself (the bare word, as a control is named: "Buy", "Remove", "Create"). */
const isVerb = (tok: string, stem: string) => tok === stem || tok === `${stem}e`;
/** A word is a noun form of `stem` ("booking", "orders", "deletion", "payment" for "payment"). */
const isNoun = (tok: string, stem: string) => tok.startsWith(stem) && tok.length - stem.length <= 4;
/** What follows a word that makes it a thing and not a doing: AS_THING's marks ("Order history", "the booking is"), or a number or "#" ("Order #2207"). */
const THING_NEXT = new RegExp(String.raw`^(?:(?!${AS_THING})|\s*[#\d(])`, "i");
const PREP = /^(?:to|into|in|on|onto|with|for|from|using|via|at|by|and|&|\+|then|or)$/;
/**
 * What a control's name does: the families of its own verbs, each with the words it names as its object
 * (up to a preposition: "Buy with card" names no object). Its verb is the first word of its name that is a
 * doing (a family's verb, a finishing verb before a family's noun, or a general UI verb: "View basket"
 * views, "Cancel order" cancels, "Add to basket" adds), and any verb joined to it by "and", "&", "+" or a
 * comma ("Save and archive"). A family's verb that what follows marks as a thing ("Order history", "Order
 * #2207") is no verb. `extra` is the goal clause's own verb when it has no family (archive, star…). Pure.
 */
function controlDoings(name: string, extra?: DoesFamily): { family: DoesFamily; object: string[] }[] {
  const lower = norm(name);
  const toks: { w: string; at: number; comma: boolean }[] = [];
  for (const m of lower.matchAll(/[\p{L}\p{N}]+|[&+]/gu)) toks.push({ w: m[0], at: m.index!, comma: /^\s*,/.test(lower.slice(m.index! + m[0].length)) });
  const families = extra ? [...DOES_FAMILY, CHECKOUT_FAMILY, extra] : [...DOES_FAMILY, CHECKOUT_FAMILY];
  const objectFrom = (k: number) => {
    const o: string[] = [];
    for (const { w } of toks.slice(k)) {
      if (PREP.test(w)) break;
      if (w.length >= 3 && !NOT_A_TARGET.has(w) && !GENERIC_OBJECT.has(w) && !/^\d/.test(w)) o.push(w);
    }
    return o;
  };
  const out: { family: DoesFamily; object: string[] }[] = [];
  let seen = false;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!.w;
    const prev = toks[i - 1];
    if (seen && !(prev && (/^(?:and|&|\+|then)$/.test(prev.w) || prev.comma))) continue;
    const next = toks[i + 1]?.w ?? "";
    const isVerbHere = (len: number) => THING_NEXT.test(lower.slice(toks[i + len - 1]!.at + toks[i + len - 1]!.w.length)) === false;
    let doing = false;
    for (const f of families) {
      // A two-word verb ("check out", "sign up"), or the bare word.
      const len = f.verbs.some((v) => v.includes(" ") && v === `${t} ${next}`) ? 2 : f.verbs.some((v) => !v.includes(" ") && isVerb(t, v)) ? 1 : 0;
      if (len && isVerbHere(len)) {
        out.push({ family: f, object: objectFrom(i + len) });
        doing = true;
      } else if (COMMIT_VERB.test(t)) {
        const k = toks.slice(i + 1, i + 4).findIndex(({ w }) => f.nouns.some((nn) => isNoun(w, nn)));
        if (k >= 0) {
          out.push({ family: f, object: objectFrom(i + k + 2) });
          doing = true;
        }
      }
    }
    if (doing || COMMIT_VERB.test(t) || UI_VERB.test(t) || (families.some((f) => f.verbs.some((v) => isVerb(t, v))) && isVerbHere(1))) seen = true;
  }
  return out;
}
const NOT_A_TARGET = new Set(["the", "a", "an", "to", "on", "in", "of", "for", "it", "its", "them", "they", "this", "that", "these", "those", "my", "your", "our", "button", "buttons", "link", "links", "tab", "tabs", "page", "box", "checkbox", "option", "menu", "field", "icon", "item", "items", "all", "each", "every", "and", "with", "from", "into", "onto", "once", "twice", "times", "then", "now", "again", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "new", "there", "here", "is", "are", "be", "as", "at", "by", "up", "down", "off", "out"]);
const LEAD = /^(?:(?:hi|hello|hey|thanks|thank\s+you)\b[^,]*,\s*)?(?:(?:could|can|would|will)\s+you\s+(?:please\s+)?|please\s+|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+|try\s+to\s+|go\s+ahead\s+and\s+|first\s+|next\s+|now\s+|also\s+|finally\s+|then\s+|for\s+me\s+)*/i;
const norm = (w: string) => w.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** A control or place named by its download or export words ("the Download Reports link", "the Downloads page"): a thing to see. */
const CONTROL_NOUN_WORDS = /\b(?:button|link|page|section|menu|tab|icon|area|panel|option)s?\b/i;
/** The places and controls goalspec.ts asksForFile reads as named, not a file (kept the same, so a card's download floor is always a file asked for here). */
const CARD_CONTROL = /\b(?:button|link|page|section|menu|tab)s?\b/i;
/** Words that name a file or what it holds: whenever the goal says one, a file is asked for. */
const FILE_WORDS = /\b(?:files?|csv|tsv|pdf|json|txt|xlsx?|zip|spreadsheet|attachment|installer|archive|downloaded|exported|exports?|exporting|save[sd]?\s+(?:it\s+|them\s+)?as)\b|\b[\w-]+\.(?:csv|tsv|pdf|json|txt|xlsx?|zip|docx?|png|jpe?g|ics|xml|md|pkg|exe|dmg)\b/i;
/** "download" said as a verb inside a clause ("you can download the app", "to download the report"). */
const DOWNLOAD_VERB = /\b(?:to|can|could|will|would|should|must|may|i|you|we|they|users?|visitors?|someone|people|me|us|them|please)\s+download\b(?!s)/i;
/** A press of something the clause names with a download or export word ("click the Download button", "press Download"). */
const PRESS_DOWNLOAD = /\b(?:click|clicks|press|presses|tap|taps|hit|hits|push|use|activate|trigger)\b[^,;.]*\b(?:download|export)/i;

/** The roles a control word names, by the goal's own noun (an icon or option says no one role). */
const CONTROL_ROLE: Record<string, string> = { button: "button", link: "link", tab: "tab" };
/** Right after the control's words: the clause ends, or only says that it shows and where (nothing more said of the control). */
const PLACE_OR_END = /^\s*(?:(?:is\s+|are\s+)?(?:shown|shows?|showing|appears?|visible|there|present|exists?)\b\s*)?(?:$|[,.;!?)]|(?:and|then)\b|(?:on|in|at|from|under|near|inside|within)\s+(?:the\s+|a\s+|an\s+|its\s+|our\s+|your\s+)?[\p{L}\p{N}' -]{0,40}?\b(?:page|section|menu|header|footer|site|sidebar|nav(?:igation)?|bar|screen|panel|area|tab)s?\b\s*(?:$|[,.;!?)]|(?:and|then)\b))/iu;
/** What comes next speaks of the control again ("and it has ...", ", which shows ..."): more said of it. */
const BACK_TO_IT = /^\s*[,;]?\s*(?:and\s+|then\s+|but\s+)?(?:it|its|it's|that|which|they|their|this|with|showing|has|have|having|labelled|labeled|marked)\b/i;
/** Nothing more said of the control after its words: the clause ends, or only says that it shows and where. */
const saysNoMore = (rest: string) => {
  const m = PLACE_OR_END.exec(rest);
  return Boolean(m) && !BACK_TO_IT.test(rest.slice(m![0].replace(/(?:and|then)$/i, "").replace(/[,.;!?)]$/, "").length));
};
/** Right before the control's words: the clause only points at it (nothing said of the control itself, as "green" or "big"). */
const POINTS_AT = /(?:^|[,;:.]\s*|\b(?:the|a|an|its|their|our|your|for|of|there's|there\s+is|shows?|has|have|see|find|check|lists?|offers?|includes?|contains?|displays?|gives?)\s+)$/i;

/** A download or export control a goal names (downloadControlOf). */
export interface DownloadControl {
  /** The goal's own words for it ("download Python"). */
  name: string;
  /** The goal's noun for it: button, link, tab, icon or option. */
  noun: string;
  /** The role that noun names (an icon or option names none). */
  role?: string;
  /** The goal says only that it shows (and where), nothing more of it. */
  bare: boolean;
  /** A word right before its words ("the green download Python button"): more said of it, that no name measures. */
  saidBefore: boolean;
  /** What the goal says of it after its words, to its clause's end ("with version number"); empty when nothing. */
  more: string;
}

/** The control a goal names by download or export words, its role (by the goal's noun), and whether the goal says only that of it. Pure. */
export function downloadControlOf(goal: string): DownloadControl | undefined {
  const g = goal.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
  const CONTROL = "(button|link|tab|icon|option)s?";
  const WORD = "[\\p{L}\\p{N}.'+-]+";
  const ARTICLE = /^(?:the|a|an|this|that)$/i;
  const before = new RegExp(`\\b(download|export)\\s+((?:${WORD}\\s+){0,3}?${WORD})\\s+${CONTROL}\\b`, "iu").exec(g);
  if (before && !ARTICLE.test(before[2]!)) {
    const noun = before[3]!.toLowerCase();
    const rest = g.slice(before.index + before[0].length);
    const saidBefore = !POINTS_AT.test(g.slice(0, before.index));
    const bare = !saidBefore && saysNoMore(rest);
    return { name: `${before[1]} ${before[2]}`, noun, ...(CONTROL_ROLE[noun] ? { role: CONTROL_ROLE[noun] } : {}), bare, saidBefore, more: bare ? "" : moreOf(rest) };
  }
  const after = new RegExp(`\\b${CONTROL}\\s+(?:to|for)\\s+(download|export)(?:ing)?\\s+((?:${WORD}\\s+){0,3}?${WORD})(?=\\s+(?:with|that|which|and|on|in|from|is|are|showing|labelled|labeled|marked)\\b|\\s*[,.;!?]|\\s*$)`, "iu").exec(g);
  if (after && !ARTICLE.test(after[3]!)) {
    const noun = after[1]!.toLowerCase();
    const rest = g.slice(after.index + after[0].length);
    const saidBefore = !POINTS_AT.test(g.slice(0, after.index));
    const bare = !saidBefore && saysNoMore(rest);
    return { name: `${after[2]!.toLowerCase()} ${after[3]}`, noun, ...(CONTROL_ROLE[noun] ? { role: CONTROL_ROLE[noun] } : {}), bare, saidBefore, more: bare ? "" : moreOf(rest) };
  }
  return undefined;
}

/** Where what the goal says of a control ends: the clause ends, or a new doing starts ("and check ...", "then open ..."). */
const MORE_ENDS = /(?:[.;!?](?!\d)|,\s*(?=\p{L})|\b(?:and\s+)?then\b|\band\s+(?=(?:check|verify|confirm|make\s+sure|ensure|see|look|open|go|click|press|tap|select|find|read|note|visit)\b))/iu;
/** What the goal says of a control after its words, to that end, without a leading comma or space. */
function moreOf(rest: string): string {
  const cut = MORE_ENDS.exec(rest);
  return (cut ? rest.slice(0, cut.index) : rest).trim();
}
/**
 * "with version number", "that has a version number on it": the control's name must hold a version-like number
 * (versionInName). Never "the latest/current version": which version is latest can't be read from a name, so
 * that is left unmeasured (controlMoreNeeds undefined: NOT SURE), not passed on any old number.
 */
const VERSION_MORE = /^(?:with|showing|having|has|have|bearing|carrying|including|(?:that|which)\s+(?:has|have|shows?|says|gives|includes|carries|bears))\s+(?:a\s+|an\s+|the\s+|its\s+|their\s+)?(?:version(?:\s+(?:number|no\.?)s?)?|release\s+numbers?|numbers?)(?:\s+(?:on|in)\s+(?:it|them|its\s+(?:name|label|text)))?$/i;
/** "labelled Get Gizmo 2", "that says Free trial": the control's name must hold those words. */
const LABEL_MORE = /^(?:(?:(?:that|which)\s+is\s+)?(?:labell?ed|marked|named|called|titled)|reading|saying|(?:that|which)\s+(?:says|reads))\s+(?:as\s+)?(.{1,60})$/i;

/**
 * What a check's name must hold beyond the control's own words, for what the goal says more of a control
 * (downloadControlOf's more): a number ("with version number"), or the words it is labelled with. Nothing
 * needed ({}) when the goal says nothing more of it. Undefined when what it says more is something a name
 * can't measure ("the green ... button", "with a release date"): no name check stands for it. Pure.
 */
export function controlMoreNeeds(c: DownloadControl): { digit?: true; words?: string[] } | undefined {
  if (c.saidBefore) return undefined;
  if (!c.more) return {};
  if (VERSION_MORE.test(c.more)) return { digit: true };
  const label = LABEL_MORE.exec(c.more);
  const words = label ? (label[1]!.toLowerCase().match(/[\p{L}\p{N}]+(?:[.'][\p{L}\p{N}]+)*/gu) ?? []) : [];
  return words.length ? { words } : undefined;
}

/** The words of a name, lower case, to find whole in another name. */
const nameWords = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** The words of a label, lower case, keeping "2.1" and "don't" whole. */
const labelWords = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+(?:[.'][\p{L}\p{N}]+)*/gu) ?? [];
/** Every one of `want` is a whole word of `have` (never "download" in "downloads", "python" in "pythonic"). */
const allWhole = (want: readonly string[], have: readonly string[]) => {
  const set = new Set(have);
  return want.every((w) => set.has(w));
};

/** A system a number after it names ("Windows 11", "macOS 14.2", "Android 13 and 14"), never the control's version. */
const OS_BEFORE = /(?:\b(?:windows(?:\s+server)?|win|mac\s*os(?:\s*x)?|os\s*x|ios|ipados|watchos|tvos|android|ubuntu|debian|fedora|centos|rhel|linux|kernel|chrome\s*os)\s*(?:(?:\d+(?:\.\d+)*|v\d+)\s*(?:,|\/|&|\+|-|–|and|or|to)?\s*)*)$/i;
/** What a number after it measures that is no version: a size, a width, a share, a count. */
const UNIT_AFTER = /^\s*-?\s*(?:bits?\b|kb\b|mb\b|gb\b|tb\b|kib\b|mib\b|gib\b|bytes?\b|b\b|%|x\b|px\b|fps\b|k?hz\b|[mg]hz\b|files?\b|items?\b|downloads?\b|users?\b|days?\b|hours?\b|mins?\b|minutes?\b|secs?\b|seconds?\b|ms\b)/i;
/** A number standing alone in a name, or "v" and one, with what is right before and after it. */
const NUMBER_IN_NAME = /(?<![\p{L}\p{N}.$€£¥#])(v)?(\d+(?:\.\d+)*)(?![\p{L}\p{N}]|\.\d)/giu;

/**
 * A version-like number in a name, beyond the numbers the goal's own words for the control hold: a dotted
 * number ("2.1", "3.12.4"), "v" and a number ("v2"), or a lone number ("Widget 3") that measures nothing else:
 * not a size, a width or a share after it ("64-bit", "12 MB", "50%"), not a system's number ("Windows 11",
 * "macOS 14.2"), not a year ("2024 edition"). Pure.
 */
export function versionInName(name: string, own: readonly string[] = []): boolean {
  const mine = new Set(own);
  for (const m of name.matchAll(NUMBER_IN_NAME)) {
    const num = m[2]!;
    const at = m.index!;
    if (!m[1] && mine.has(num)) continue;
    if (UNIT_AFTER.test(name.slice(at + m[0].length))) continue;
    if (OS_BEFORE.test(name.slice(0, at))) continue;
    if (m[1] || num.includes(".")) return true;
    if (/^(?:19|20)\d\d$/.test(num)) continue;
    return true;
  }
  return false;
}

/**
 * A name (a check's element name or text) that holds the control the goal names: every one of the goal's
 * words for it, whole, and all the goal says more of it (controlMoreNeeds: a version-like number, versionInName),
 * or, for a control the goal says is labelled so, every word of that label, whole. False when what the goal
 * says more can't be read from a name. Pure.
 */
export function nameHoldsControl(c: DownloadControl, name: string): boolean {
  const need = controlMoreNeeds(c);
  if (!need) return false;
  // Labelled: the label is the name the goal gives it ("download Widget button labelled Get Widget 2"), so its words decide.
  if (need.words) return allWhole(need.words, labelWords(name));
  if (!namesControl(c, name)) return false;
  return !need.digit || versionInName(name, nameWords(c.name));
}
/** A name that speaks of the control at all: every one of the goal's words for it, whole. Pure. */
export function namesControl(c: DownloadControl, name: string): boolean {
  return allWhole(nameWords(c.name), nameWords(name));
}
/** A name that speaks of the label the goal gives a control: more than half of its words, whole. Pure. */
export function namesLabel(words: readonly string[], name: string): boolean {
  const have = new Set(labelWords(name));
  return words.length > 0 && words.filter((w) => have.has(w)).length * 2 > words.length;
}

/**
 * The download control a goal only names, to see, never a file to get: its words name a control by download
 * or export words (downloadControlOf), and nothing in them asks for a file (goalAsksForFile: no file words,
 * no press of it, no bare "download X" clause, no "can download"). The one reading the planner rule (run.ts
 * planProblem refuses a download check) and the goal card's end gate (outcome.ts cardGate, a download
 * outcome left to the steps' look at the control) share. Pure.
 */
export function controlOnlyDownload(goal: string): DownloadControl | undefined {
  return goalAsksForFile(goal) ? undefined : downloadControlOf(goal);
}

/**
 * Whether the goal's own words ask for a file to come (pure). Any one of these is enough:
 * - a clause that starts with download or export and names no button, link or page (as goalspec.ts asksForFile, the goal card's rule, reads it);
 * - a word that names a file or what it holds (file, CSV, PDF, "report.csv", exported, "save it as"), quoted or not;
 * - "download" said as a verb in a clause that names no control or place ("make sure you can download the app");
 * - a press of a download or export control ("click the Download button", "press Download").
 * Not a goal that only names a control or a place by those words, to see: "check the Download Reports link
 * shows on the Help page", "make sure the Downloads page has a link for downloading Gizmo". It leans to a
 * file: only a goal with none of these is refused a download check (run.ts planProblem); and its control clause is no doing owed (goalDoings).
 */
export function goalAsksForFile(goal: string): boolean {
  if (!goal.trim()) return false;
  if (FILE_WORDS.test(goal)) return true;
  return goal
    .replace(/["\u201c][^"\u201c\u201d]*["\u201d]/g, " x ")
    .split(/[.;!?>]+(?:\s|$)|,\s*(?=\p{L})|\b(?:and\s+then|and|then|after\s+that|afterwards)\b/iu)
    .map((c) => c.trim().replace(LEAD, "").trim())
    .some((c) => (/^(?:download|export)\b/i.test(c) && !CARD_CONTROL.test(c)) || PRESS_DOWNLOAD.test(c) || (DOWNLOAD_VERB.test(c) && !CONTROL_NOUN_WORDS.test(c)));
}

export function goalDoings(goal: string): string[] {
  const quotes: string[] = [];
  const held = goal.replace(/["\u201c][^"\u201c\u201d]*["\u201d]/g, (q) => `\u0000${quotes.push(q) - 1}\u0000`);
  const back = (c: string) => c.replace(/\u0000(\d+)\u0000/g, (_, k: string) => quotes[Number(k)]!);
  return held
    .split(/[.;!?]+(?:\s|$)|:\s+|\s*(?:>|\u2192|->)\s*|,\s*(?=\p{L})|\b(?:and\s+then|and|then|after\s+that|afterwards)\b/iu)
    .map((c) => back(c.trim()).replace(LEAD, "").trim())
    .filter((c) => c && !GOAL_LOOK.test(c) && !GOAL_CHECK.test(c) && GOAL_DOES.test(c) && !namesDownloadToSee(c, goal));
}

/**
 * A goal's clauses that may say how to press (every clause but those that only check or look, quotes left out):
 * "Right-click the box, and check an alert says You selected a context menu" gives "Right-click the box", never the
 * words the check waits for. What pressKindAsked reads of a goal. Pure.
 */
export function goalPressWords(goal: string): string {
  return goal
    .replace(/["\u201c][^"\u201c\u201d]*["\u201d]/g, " ")
    .split(/[.;!?]+(?:\s|$)|:\s+|\s*(?:>|\u2192|->)\s*|,\s*(?=\p{L})|\b(?:and\s+then|and|then|after\s+that|afterwards)\b/iu)
    .map((c) => c.trim().replace(LEAD, "").trim())
    .filter((c) => c && !GOAL_LOOK.test(c) && !GOAL_CHECK.test(c))
    .join(". ");
}

/**
 * A step's own words that may say how to press: every clause but those that only check ("Check the right-click
 * menu offers Rename" says nothing of how to press). Look clauses stay ("Hover over the avatar" is the step's own
 * press). Quotes left out. Pure.
 */
export function stepPressWords(said: string): string {
  return said
    .replace(/["\u201c][^"\u201c\u201d]*["\u201d]/g, " ")
    .split(/[.;!?]+(?:\s|$)|:\s+|\s*(?:>|\u2192|->)\s*|,\s*(?=\p{L})|\b(?:and\s+then|and|then|after\s+that|afterwards)\b/iu)
    .map((c) => c.trim().replace(LEAD, "").trim())
    .filter((c) => c && !GOAL_CHECK.test(c))
    .join(". ");
}

/** "download Gizmo link on the Help page" in a goal that asks for no file (goalAsksForFile): a control named to see, as the goal card reads it, not a doing. */
const namesDownloadToSee = (clause: string, goal: string) => /^(?:download|export)\b/i.test(clause) && CONTROL_NOUN_WORDS.test(clause) && !goalAsksForFile(goal);

/** What a done action pressed, typed into or chose: its control's name, and the value it gave. */
function actWords(a: CachedAction): { name: string; value: string; presses: boolean } {
  const t = "target" in a && a.target ? a.target : a.type === "type" ? a.into : a.type === "drag" ? a.to : undefined;
  const name = a.type === "click_at" ? a.name : t && "name" in t ? String(t.name ?? "") : "";
  const value = a.type === "fill" || a.type === "type" || a.type === "select" ? a.value : "";
  return { name: norm(name), value: norm(value), presses: !/^(?:fill|type|select|scroll|scroll_to|hover|wait|navigate|back|switch_tab)$/.test(a.type) && !hoverAt(a) };
}
/** A step's words that ask for a right-click, a double-click, or a hover. "A context menu" alone never asks: on many apps it opens from a "More" button with a plain click. */
const ASKS_RIGHT = /\bright[- ]?click|\bsecondary click/i;
const ASKS_DOUBLE = /\bdouble[- ]?click|\bdbl[- ]?click|\bdouble[- ]?tap/i;
const ASKS_HOVER = /\bhover|\bmouse[- ]?over|\bpoint (?:at|to)\b/i;
/** Another press a step's words may name: a hover step that also says one of these is no hover-only step. */
const OTHER_PRESS = /\b(?:click|press|tap|select|choose|open|type|fill)(?:s|es|ed|ing)?\b/i;

/**
 * The kind of press a step's words ask for: "right" (a right-click, a context menu), "double" (a double-click),
 * "hover" (only when no other press is named: "hover the menu and click Settings" asks for no kind), or nothing. A
 * quoted name, or one written as a name ("the Context Menu link"), says nothing of how to press.
 * Both a right-click and a double-click named: nothing (which press is meant can't be told). Pure.
 */
export function pressKindAsked(said: string): "right" | "double" | "hover" | undefined {
  // A quoted name ("Right-click me", "Context Menu") is the control's own words, never how to press it.
  const words = said.replace(/["\u201c][^"\u201c\u201d]*["\u201d]/g, " ");
  const right = ASKS_RIGHT.test(words);
  const double = ASKS_DOUBLE.test(words);
  if (right && double) return undefined;
  if (right) return "right";
  if (double) return "double";
  // A right-click's own words hold "click": a hover step is read with those taken out.
  if (ASKS_HOVER.test(words) && !OTHER_PRESS.test(words.replace(ASKS_HOVER, " "))) return "hover";
  return undefined;
}

/**
 * Whether a step's words, with the asked kind's own words taken out, name another press too ("Open the Files page
 * and right-click report.pdf", "Right-click the file and choose Rename"): such a step needs plain clicks as well, so
 * only a guessed point of the wrong kind is said back before the asked kind is done. Pure.
 */
export function namesOtherPress(said: string, kind: "right" | "double" | "hover"): boolean {
  const words = said.replace(/["\u201c][^"\u201c\u201d]*["\u201d]/g, " ");
  const kindWords = new RegExp((kind === "right" ? ASKS_RIGHT : kind === "double" ? ASKS_DOUBLE : ASKS_HOVER).source, "gi");
  return OTHER_PRESS.test(words.replace(kindWords, " "));
}

/** A hover at a point of the picture (click_at with press "hover"): the pointer moved there, nothing pressed. Pure. */
export const hoverAt = (a: { type: string }): boolean => a.type === "click_at" && (a as { press?: string }).press === "hover";

/** The actions that did something on the page: never a wait, a scroll, a hover or a visit. */
export const DOES_ACT = /^(?:click|dblclick|rightclick|long_press|check|uncheck|press|select|fill|type|upload|drag|drag_at|slide|click_at|download)$/;
const has = (hay: string, w: string) => w.length > 0 && new RegExp(String.raw`(?:^|[^\p{L}\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\p{L}]{0,3}(?![\p{L}\p{N}])`, "iu").test(hay);

/**
 * Whether one of the run's done actions carried out a goal clause (goalDoings): a press of a control named
 * by the clause's verb or its kin ("buy it" by a "Buy" or "Place order" press, "delete" by "Remove"); for a
 * verb that names its target ("click the About link", "mark apples completed"), a press of, or typing into,
 * a control the clause names; for a verb a value carries out ("add a note \"Pack lunch\"", "type 42"),
 * that value typed or chosen. A press of something else ("Blue mug" for "buy the Blue mug") is not the
 * clause's doing. Pure.
 */
export function clauseDone(clause: string, acts: readonly CachedAction[]): boolean {
  const c = norm(clause);
  const out = /^check\s*-?\s*out\b/.exec(c)?.[0];
  const verb = out ?? /^[\p{L}]+/u.exec(c)?.[0] ?? "";
  const root = out ? "checkout" : stemOf(verb);
  const found = root === "checkout" ? CHECKOUT_FAMILY : DOES_FAMILY.find((f) => f.verbs.some((w) => w === root || (w.length >= 3 && root.startsWith(w))));
  const family = found ?? { verbs: [root], nouns: [] };
  const named = !out && (GOAL_NAMES_TARGET.test(root) || GOAL_NAMES_TARGET.test(verb));
  const byValue = GOAL_BY_VALUE.test(root) || GOAL_BY_VALUE.test(verb);
  const rest = c.slice(verb.length);
  const quoted = [...rest.matchAll(/["“']([^"“”']{2,80})["”']/g)].map((m) => norm(m[1]!));
  const words = quoted.length ? [] : rest.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !NOT_A_TARGET.has(w));
  // The clause's object, to set against the one a pressed control names ("Delete account" is no "delete the draft").
  const object = [...words, ...quoted.flatMap((q) => q.split(/[^\p{L}\p{N}]+/u))].filter((w) => w.length >= 3 && !NOT_A_TARGET.has(w));
  // A finishing verb whose object names a doing ("confirm the deletion", "place an order", "complete the
  // booking"): done by that doing's own control too ("Delete", "Buy now", "Book").
  const nounFamily = COMMIT_VERB.test(verb) ? DOES_FAMILY.find((f) => f !== family && object.some((w) => f.nouns.some((nn) => isNoun(w, nn)))) : undefined;
  const wanted = nounFamily ? [family, nounFamily] : [family];
  const sameThing = (a: string, b: string) => has(b, a) || has(a, b) || (SAME_CONTAINER.includes(a) && SAME_CONTAINER.includes(b));
  // An add, save, send or post done the keyboard's way: a value typed, then Enter pressed (a todo box, a chat
  // line, a search-less form with no button). Enter alone, or a value never sent, is not it.
  if (family === ADD_FAMILY || family === SAVE_FAMILY) {
    const typedAt = acts.findIndex((a) => (a.type === "fill" || a.type === "type") && norm(a.value).length > 0);
    if (typedAt >= 0 && acts.slice(typedAt + 1).some((a) => a.type === "press" && /^(?:enter|return)$/i.test(String((a as { key?: string }).key ?? "")))) return true;
  }
  return acts.some((a) => {
    if (!DOES_ACT.test(a.type) || hoverAt(a)) return false;
    const { name, value, presses } = actWords(a);
    // A press of a control whose OWN verb does the clause's ("Buy now", "Place order" for buy; never "Add to
    // basket" or "View basket"), unless it names another object than the clause's ("Delete account" for
    // "delete the draft").
    if (presses && controlDoings(name, found ? undefined : family).some((d) => wanted.includes(d.family) && (!d.object.length || !object.length || d.object.some((w) => object.some((x) => sameThing(w, x)))))) return true;
    if (named && name && (quoted.some((q) => name.includes(q) || (name.length >= 3 && q.includes(name))) || words.some((w) => has(name, w)))) return true;
    if (named && value && (quoted.some((q) => value.includes(q)) || words.some((w) => has(value, w)))) return true;
    // A clause that names no target of its own ("enter it", "click them"): it points back at what the goal named
    // before, so any value typed or chosen (for a verb a value carries out), or any press (for one that names
    // what it presses), is its doing.
    if (!quoted.length && !words.length && ((byValue && value.length >= 2) || (named && presses && !byValue))) return true;
    return byValue && value.length >= 2 && c.includes(value);
  });
}

/** The goal's clauses that ask to do something (goalDoings) and that none of these done actions carried out (clauseDone). Pure. */
export function doingUncovered(goal: string, acts: readonly CachedAction[]): string[] {
  return goalDoings(goal).filter((c) => !clauseDone(c, acts));
}

/**
 * The name of a field still on the page that a person could fill in (a visible, enabled text box, list,
 * text area or editable area, in open shadow roots too), or "" for none. For page.evaluate: a page that
 * shows a confirmation and has no field left had nothing for "fill in every field it shows" to fill.
 */
export function fieldLeftOnPage(): string {
  const SEL = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), textarea, select, [contenteditable=""], [contenteditable=true]';
  const roots: (Document | ShadowRoot)[] = [document];
  for (let k = 0; k < roots.length && k < 50; k++) for (const el of Array.from(roots[k]!.querySelectorAll("*"))) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const root of roots) {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(SEL))) {
      if ((el as HTMLInputElement).disabled || el.getClientRects().length === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      return (el.getAttribute("aria-label") || el.getAttribute("name") || el.getAttribute("placeholder") || el.tagName.toLowerCase()).slice(0, 60);
    }
  }
  return "";
}

/** What the actor is told once when it says done (or the check holds) before the intent is done. */
export const shortfallProblem = (why: string) => `Not finished: ${why.replace(/^its intent/, "this step's intent")}; that hasn't been done yet. Do it now (made-up test values are fine where none are given), or say stuck.`;

/** The goal judge's claim: the goal, achieved, as the final page and what the browser did show it. */
export const goalJudgeClaim = (goal: string) => `This test's goal was achieved: "${goal.replace(/\s+/g, " ").trim()}"`;

/**
 * A step that did nothing that worked: the last thing it tried and why it didn't work ("Clicking at
 * (438, 185): didn't click…"), or undefined when nothing was tried. Only asked of a step with no action
 * done: its check holding then shows nothing the step did, as the intent it never carried out says.
 */
export function nothingWorked(subs: readonly { label: string; error?: string; blocked?: true }[]): string | undefined {
  const last = [...subs].reverse().find((s) => s.error && !s.blocked);
  return last ? `${last.label}: ${last.error}`.replace(/\s+/g, " ").slice(0, 200) : undefined;
}

/**
 * A scroll_to try that found its words already on screen, in plain view (act.ts: "'X' is already on
 * screen (in '…', nothing covering it)"): the scroll had nothing to bring, so it wasn't a failed try of a
 * step that only scrolls to look. Never when something covers it, nor when the words shown are a line
 * telling the reader to scroll or find ("Scroll the list until you find the Prize"): the hint, not the thing.
 */
export function shownAlready(error: string | undefined): boolean {
  const m = /^'(.+?)' is already on screen \(in '(.*?)', nothing covering it\)/.exec(error ?? "");
  return Boolean(m) && !/\b(?:scroll\w*|find|look\s+for|search\s+for|keep\s+going|load\s+more|until)\b/i.test(m![2]!);
}

/**
 * A step that scrolls to something and then only looks ("Scroll to the Customer reviews section and read
 * each review"): every sentence is a look (looksOnly) or a scroll to/until something that names nothing to
 * do, followed at most by "and"/"then" and a look. Pure.
 */
export function scrollsToLook(title: string, intent: string): boolean {
  const SCROLL = /^scroll(?:s|ing)?\s+(?:(?:down|up|back)\s+)?(?:to|until|through|towards?)\b/i;
  const parts = `${title.trim()}. ${intent.trim()}`.split(/[.;!?]+(?=\s|$)|\n+/).map((c) => c.trim()).filter(Boolean);
  if (!parts.some((p) => SCROLL.test(p))) return false;
  const rest: string[] = [];
  for (const p of parts) {
    if (!SCROLL.test(p)) {
      rest.push(p);
      continue;
    }
    const [head, ...tail] = p.split(/,?\s+(?:and(?:\s+then)?|then)\s+/i);
    if (DOES.test(head!.replace(SCROLL, "")) || DUAL_DOES.test(head!.replace(SCROLL, "").replace(/^\s+/, " "))) return false;
    if (tail.length) rest.push(tail.join(" and "));
  }
  return !rest.length || looksOnly("", rest.join(". "));
}

/**
 * The step's tries that count as tried (nothingWorked): a step that scrolls to look drops the scrolls
 * that found their words already in plain view (shownAlready). Any other step's tries stay as they are.
 */
export function triedOf<T extends { label: string; error?: string; blocked?: true }>(subs: readonly T[], title: string, intent: string): readonly T[] {
  return scrollsToLook(title, intent) ? subs.filter((s) => !shownAlready(s.error)) : subs;
}

/**
 * Every step passed on a check that already held on the page the test began on, with nothing done that
 * worked: the run measured nothing the goal names beyond the page being there (a heading, a title). Not
 * so when every quote in the goal is a measured text check (the quote is the outcome, and static text is
 * there from the start), nor, on a goal that only looks (its card's effect "look"), when every outcome of
 * its card is a value that a passed text check holds with its label (cardValueSeen) and the end page's own
 * words hold it too, value and label on one line or two in a row (`endText`; a text check matches a part
 * of a longer number, "…296" in "…2960", the page's whole words never do): on a look goal the page's static
 * text is the outcome. Without the end page's words, never so. Such a pass needs the goal judge's "holds"; nothing else keeps it.
 */
export function measuredNothing(steps: readonly { verdict: string; weak?: string; check: { kind: string; text?: string }; actions: readonly { error?: string; blocked?: true; label: string }[] }[], quotes: readonly string[], card?: Pick<GoalCard, "effect" | "outcomes">, endText?: string): boolean {
  if (!steps.length || !steps.every((s) => s.verdict === "passed" && s.weak && !s.actions.some((a) => !a.error && !a.blocked))) return false;
  const squash = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
  const texts = steps.flatMap((s) => (s.check.kind === "text_visible" && s.check.text ? [squash(s.check.text)] : []));
  if (quotes.length > 0 && quotes.every((q) => texts.some((t) => t.includes(squash(q))))) return false;
  if (card?.effect === "look" && endText !== undefined && card.outcomes.length > 0 && card.outcomes.every((o) => o.kind === "value" && steps.some((s) => s.verdict === "passed" && s.check.kind === "text_visible" && cardValueSeen(o, s.check.text ?? "")) && cardValueOnPage(o, endText))) return false;
  return true;
}

/** Words that say nothing of which label a value belongs to (cardValueSeen): grammar and generic labels. */
const LABEL_FILLER = new Set("the a an of for to in on at by from with and or its it is are was were be this that these those page section list table value name number shown shows".split(" "));
/** At most this long, a text check is a label with its value, not a passage that happens to hold both. */
const LABEL_TEXT_MAX = 120;

/** Where a term shows in a text as whole words (case aside), or -1. */
const wholeAt = (term: string, text: string): number => {
  const body = term.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  if (!body) return -1;
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "iu").exec(text)?.index ?? -1;
};

/**
 * Whether a text check's words (found on the page) hold a goal card's value outcome: the value as whole words,
 * and every telling word of its label (target) as whole words too, in a short text ("Total Amount Collected: 296"
 * holds "Total Amount Collected" = "296"; "Total Amount Collected: 2960", "Total Amount Collected: 269" and
 * "Amount: 296" don't). A value that is also a word of its label proves nothing. Pure.
 */
export function cardValueSeen(o: Pick<GoalOutcome, "kind" | "target" | "value">, text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (o.kind !== "value" || !o.value?.trim() || !t || t.length > LABEL_TEXT_MAX) return false;
  const words = (o.target.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !LABEL_FILLER.has(w.toLowerCase()) && (w.length >= 3 || /\d/.test(w)));
  if (!words.length || wholeAt(o.value, o.target) >= 0) return false;
  return wholeAt(o.value, t) >= 0 && words.every((w) => wholeAt(w, t) >= 0);
}

/**
 * Whether a page's own words hold a goal card's value outcome as cardValueSeen does, on one line or on a line and
 * the next ("Total paid" then "296"): "296" is never found in "2960", "296.75" or "1,296". Pure.
 */
export function cardValueOnPage(o: Pick<GoalOutcome, "kind" | "target" | "value">, text: string): boolean {
  const lines = text.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  // A number's own parts ("1,296", "296.75") are one value: its digits are never another number's whole words.
  const partOfNumber = (l: string) => {
    const v = o.value?.trim() ?? "";
    const at = wholeAt(v, l);
    return at >= 0 && /\d/.test(v) && (/\d[.,]$/.test(l.slice(0, at)) || /^[.,]\d/.test(l.slice(at + v.length)));
  };
  return lines.some((l, i) => [l, i + 1 < lines.length ? `${l} ${lines[i + 1]}` : ""].some((t) => t !== "" && cardValueSeen(o, t) && !partOfNumber(t)));
}

/** The goal judge's claim for such a run: what the goal names is there as it says, whole, working and about the right thing. */
export const unmeasuredGoalClaim = (goal: string) =>
  `What this goal names is on the page as the goal says, whole and working: nothing it names is missing, empty, still loading, an error or placeholder, or about something other than what it is said to belong to (content said to be a thing's own, as its details or reviews, is about that thing): "${goal.replace(/\s+/g, " ").trim()}"`;

/** Right before a quoted value: a verb that says to type it ("type", "enter", "fill in", "write", "input"), no other quote between. */
const TYPE_BEFORE = /\b(?:type|types|typing|enter|enters|entering|fill\s+in|fills\s+in|write|writes|input|inputs)\b[^"“”'.;:]{0,24}$/i;
/** Right before a quoted box's name: it is where the typing goes ("into the "Name" box"), not a value. */
const INTO_BEFORE = /\b(?:into|in|on|at)\s+(?:the\s+|a\s+|an\s+)?$/i;
/** Right after a quoted box's name ("Name" box): a place, not a value. */
const PLACE_AFTER = /^\s*(?:box|field|input|textbox|text\s+box|area|button|link|tab|menu|option|checkbox|column|row|label)\b/i;
/** Between two values of one list ("apples" and "pears"; "a", "b" or "c"). */
const LIST_JOIN = /^\s*(?:,\s*(?:and\s+|or\s+|then\s+)?|and\s+|or\s+|then\s+)$/i;

/** Between two values of one list where each is added on its own ('milk' and press Enter, then 'eggs'). */
const COMMIT_JOIN = /^\s*,?\s*(?:and\s+)?(?:(?:press|presses|pressing|hit|hits|tap|click|clicks)\s+(?:the\s+)?[\w-]+(?:\s+(?:key|button))?\s*)?,?\s*(?:and\s+)?(?:then\s+)?$/i;
/** A step's words that say each typed value is added on its own: an Enter or Return press, or an add verb. */
const COMMIT_WORDS = /\b(?:press|presses|pressing|hit|hits|tap)\s+(?:the\s+)?(?:enter|return)\b|\b(?:add|adds|adding)\b/i;
/** An add verb and a list in brackets after it ("add three todos (milk, eggs, bread)"). */
const ADD_LIST = /\b(?:add|adds|adding|type|types|typing|enter|enters|entering|create|creates|creating)\b[^().;:"“”]{0,40}\(([^()]{1,120})\)/gi;

/** Whether a fill or typing in done is the same box as another (a typing with no box is what had focus: the same). */
const sameBox = (a: CachedAction, b: CachedAction): boolean => {
  const t = (x: CachedAction) => (x.type === "fill" ? x.target : x.type === "type" ? x.into : undefined);
  const ta = t(a);
  const tb = t(b);
  if (!ta || !tb) return true;
  return ta.role === tb.role && (ta.name ?? "") === (tb.name ?? "") && (ta.testid ?? "") === (tb.testid ?? "") && (ta.nth ?? 0) === (tb.nth ?? 0);
};

/**
 * The typed values of done that were kept: with `commit`, a value counts only when an Enter or Return press
 * or a click comes after it before anything else is typed into that same box (a second fill replaces the
 * first, so the first was never added). Without it, every value typed. Pure.
 */
export function committedValues(done: readonly CachedAction[], commit: boolean): string[] {
  const out: string[] = [];
  done.forEach((a, i) => {
    if (a.type !== "fill" && a.type !== "type") return;
    if (!commit) return void out.push(a.value);
    for (const b of done.slice(i + 1)) {
      if ((b.type === "press" && /^(?:enter|return|numpadenter)$/i.test(b.key)) || b.type === "click" || (b.type === "click_at" && !hoverAt(b))) return void out.push(a.value);
      if ((b.type === "fill" || b.type === "type") && sameBox(a, b)) return;
    }
  });
  return out;
}

/** Whether a step's words say each value it types is added on its own (press Enter after it, or add it). */
export const commitsEach = (words: string): boolean => COMMIT_WORDS.test(words);

/**
 * The values a step's words name to type (quoted with double or single quotes: 'Type "apples" and press
 * Enter, then type "pears"', "type 'milk' and press Enter, then 'eggs'"; or listed in brackets after an
 * add verb: "add three todos (milk, eggs, bread)") that no fill or typing in `done` gave yet (case and
 * spacing aside). When the words say each is added (press Enter, add), a value counts only once it was
 * committed: an Enter press or a click after it before the same box was typed into again. A box's quoted
 * name ('into the "Name" box') is never one. It only keeps a step going (the check that held early doesn't
 * end it while a value is left to type); it never passes anything. Pure.
 */
export function typedLeft(words: string, done: readonly CachedAction[]): string[] {
  const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const typed = committedValues(done, commitsEach(words)).map(fold);
  const want: string[] = [];
  let prevEnd = -1;
  let prevCounted = false;
  // A single quote opens only after a space or bracket, and closes before one, so an apostrophe (don't) is never a quote.
  for (const m of words.matchAll(/"([^"]{1,60})"|“([^”]{1,60})”|(?<![\p{L}\p{N}])'([^'\n]{1,60})'(?![\p{L}\p{N}])/gu)) {
    const v = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    const at = m.index!;
    const before = words.slice(Math.max(0, at - 40), at);
    const after = words.slice(at + m[0].length, at + m[0].length + 20);
    const between = words.slice(prevEnd, at);
    const chained: boolean = prevCounted && (LIST_JOIN.test(between) || COMMIT_JOIN.test(between));
    const counted: boolean = Boolean(v) && !/[{}]/.test(v) && !PLACE_AFTER.test(after) && !INTO_BEFORE.test(before) && (chained || TYPE_BEFORE.test(before));
    prevEnd = at + m[0].length;
    prevCounted = counted;
    if (counted && !want.some((w) => fold(w) === fold(v))) want.push(v);
  }
  for (const m of words.matchAll(ADD_LIST)) {
    for (const part of m[1]!.split(/\s*(?:,|;|\band\b|\bthen\b|\bor\b)\s*/i)) {
      const v = part.replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, "").trim();
      if (v && v.length <= 40 && !/[{}]/.test(v) && !want.some((w) => fold(w) === fold(v))) want.push(v);
    }
  }
  return want.filter((v) => !typed.some((t) => t.includes(fold(v))));
}

/**
 * A fill that would replace a value this step typed into the same box and never added: the box still holds
 * it, no Enter press or click came after it, and the step's words say each value is added on its own. The
 * actor is told to press Enter (or the add control) first. Nothing when the step adds nothing, the box was
 * emptied, or the new value is the same. Pure.
 */
export function uncommittedIn(words: string, done: readonly CachedAction[], next: CachedAction): string | undefined {
  if ((next.type !== "fill" && next.type !== "type") || !next.value || !commitsEach(words)) return undefined;
  for (let i = done.length - 1; i >= 0; i--) {
    const a = done[i]!;
    if ((a.type === "press" && /^(?:enter|return|numpadenter)$/i.test(a.key)) || a.type === "click" || (a.type === "click_at" && !hoverAt(a))) return undefined;
    if ((a.type === "fill" || a.type === "type") && sameBox(a, next)) {
      if (!a.value.trim() || a.value.trim().toLowerCase() === next.value.trim().toLowerCase()) return undefined;
      return a.value;
    }
  }
  return undefined;
}
