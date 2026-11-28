/**
 * The words report.html shows, made plain at render time. The engine's reasons, action errors and the AI
 * judge's answers are kept as they are in result.json (other code matches on them); here they are turned
 * into what a person reading a test report can act on: no element numbers ("e12"), no words meant for the
 * AI ("snapshot", "use fill"), no names of the tester's own parts ("loop guard"), no raw role names
 * ("spinbutton"), and no sentence cut in the middle of a word. Words in double quotes are the site's or the
 * goal's own and are never changed. Pure.
 */
import type { Check, StepResult } from "../packages/scanner/src/tester/types.ts";

/** Role names as the page's code says them, in plain words (plural forms are made from these). */
const ROLE_WORDS: Record<string, string> = {
  spinbutton: "number box",
  menuitemcheckbox: "tick box in a menu",
  menuitemradio: "choice in a menu",
  menuitem: "menu item",
  columnheader: "column heading",
  rowheader: "row heading",
  gridcell: "table cell",
  combobox: "drop-down box",
  listbox: "list box",
  searchbox: "search box",
  textbox: "text box",
  tabpanel: "tab panel",
  treeitem: "tree item",
  menubar: "menu bar",
  tablist: "row of tabs",
  radiogroup: "group of choices",
  progressbar: "progress bar",
  scrollbar: "scroll bar",
  contentinfo: "page footer",
  alertdialog: "alert box",
};
const plural = (w: string) => w.replace(/(\w+)$/, (x) => (/(x|s|ch|sh)$/.test(x) ? `${x}es` : `${x}s`));
const ROLE_RE = new RegExp(`\\b(${Object.keys(ROLE_WORDS).join("|")})(es|s)?\\b`, "g");

/** Runs `f` only on the parts of `s` outside double quotes (straight or curly), so the site's words stay as they are. */
function outsideQuotes(s: string, f: (part: string) => string): string {
  return s
    .split(/("[^"]*"|“[^”]*”)/)
    .map((part, i) => (i % 2 ? part : f(part)))
    .join("");
}

/** A role name ("spinbutton", "menuitems") in plain words ("number box", "menu items"). */
export function plainRoles(s: string): string {
  return outsideQuotes(s, (p) =>
    p.replace(ROLE_RE, (_m, role: string, many?: string) => {
      const w = ROLE_WORDS[role]!;
      if (!many) return w;
      // "tick box in a menu" → "tick boxes in a menu": the plural goes on the head word.
      const head = /^(\S+(?: \S+)?) (in|of) (.+)$/.exec(w);
      return head ? `${plural(head[1]!)} ${head[2]} ${head[3]}` : plural(w);
    }),
  );
}

/** The tester gave up because what it saw contradicts the step, not because it couldn't get at the page. */
const COULD_NOT_GET_AT = /\b(?:can(?:no|')?t|could(?:n'?t| not)|unable to|no way to)\s+(?:find|locate|see|press|click|tap|type|reach|open|scroll|load|get|read|tell)\b|\b(?:still loading|not loaded|sign(?:ed)?[ -]?in|log(?:ged)?[ -]?in|captcha|bot check|blocked|error page|nothing loads)\b/i;

/** "the AI was stuck: <why>" said for a person: it found the page says otherwise, or it couldn't get further. */
function stuckWords(why: string): string {
  return COULD_NOT_GET_AT.test(why) ? "the tester couldn't get further: " : "the tester looked and found: ";
}

/**
 * A sentence cut at a fixed length in the middle of a word ("matches the foo…"): cut back to the last whole
 * word. Only at the very end of the text, and never inside a closing quote, so the site's own "Saving…" stays.
 */
export function wholeWords(s: string): string {
  return s.replace(/(\S)\s+[^\s…"]*[\p{L}\p{N}]…([')\]]*)$/u, "$1…$2");
}

/** Nested brackets made flat: "(disabled (greyed out))" → "(disabled, greyed out)". */
function flatBrackets(s: string): string {
  let prev;
  do {
    prev = s;
    s = s.replace(/\(([^()]*?) \(([^()"“”]*)\)([^()]*)\)/g, (_m, a: string, b: string, c: string) => `(${a}, ${b}${c ? `,${c}` : ""})`);
  } while (s !== prev);
  return s;
}

/**
 * Any reason, finding or AI answer the report shows, in plain words. The meaning stays: only words meant
 * for the AI or naming the tester's own parts are changed, and nothing is added that wasn't measured.
 */
export function plainWords(text: string | undefined): string {
  if (!text) return "";
  let s = text;
  // Hints written for the AI (run.ts actionProblem, act.ts), said as what happened.
  s = s.replace(/the AI's answers couldn't be used: "[^"]*" isn't an element on the page now: [^;()]*?like e\d+(?:, or no ref and its words in text)?/g, "the AI kept pointing at controls that weren't on the page, so the step couldn't go on");
  s = s.replace(/"[^"]*" isn't an element on the page now: [^;()]*?like e\d+(?:, or no ref and its words in text)?/g, "the AI pointed at a control that wasn't on the page");
  s = s.replace(/the AI's answers couldn't be used: (?![^;()]*\bthe AI\b)[^;()]*/g, "the AI's answers couldn't be used: what it asked for didn't fit the page, so the step couldn't go on");
  s = s.replace(/nothing that takes typing has focus( \(it is on [^)]*\))?: click the field first, or use fill/g, (_m, on?: string) => `typing went nowhere: no field had focus${on ?? ""}`);
  s = s.replace(/: if that isn't what you want, it may come only after an action \(a button, a filter\), or try other words/g, "");
  s = s.replace(/: use type to type into it/g, "");
  s = s.replace(/\bno words '([^']*)' show on the page by themselves/g, "couldn't find '$1' by its words alone");
  s = s.replace(/kept in this browser \(it's stored in the browser, not on a server\)/g, "saved only in this browser (the site stores it here, not on a server), so it won't show on another device");
  s = s.replace(/\bno step of the plan\b/g, "no step of the test");
  // The goal-level NOT SURE when only the AI judge said a change was made (run.ts, proof.ts).
  s = s.replace(/, and only the AI judge said it was done: an AI judge alone can't pass something made or changed/g, ", and only the AI said it was done: nothing the browser measured confirms it");
  s = s.replace(/ \(the goal names nothing to look for \(no quoted name\), so the delete can't be counted\)/g, `. To make it measurable, put the name of what should show in quotes in the goal (for example: check there are 3 "Delete" buttons)`);
  s = s.replace(/the goal names nothing to look for \(no quoted name\), so the delete can't be counted/g, `the goal doesn't name, in quotes, what should show, so nothing could be counted`);
  // The tester's own parts, named for what they did.
  s = s.replace(/the loop guard stopped it: the same action \((.+?)\) (\d+) times on an unchanged page/g, "the tester stopped trying: it did the same thing ($1) $2 times and the page didn't change");
  s = s.replace(/the loop guard stopped it: a cycle of (\d+) actions repeated on the same page/g, "the tester stopped trying: it went round the same $1 actions and the page came back the same");
  s = s.replace(/the loop guard stopped it: 7 scrolls in a row found nothing/g, "the tester stopped trying: it scrolled 7 times in a row and found nothing");
  s = s.replace(/the loop guard stopped it: /g, "the tester stopped trying: ");
  s = s.replace(/\bloop guard\b/g, "tester's repeat limit");
  // "the AI was stuck: …so the check cannot pass.; its check holds, but the step wasn't finished": which part is the AI's and which the browser's.
  s = s.replace(/[\s.;:,!]*; its check holds, but the step wasn't finished/g, "; but the browser's own check of this step does hold, so it can't be called either way: look at the screenshot");
  s = s.replace(/the AI was stuck: ([^]*?)(?=\)$|; but the browser's|$)/g, (_m, why: string) => `${stuckWords(why)}${why}`);
  s = s.replace(/\b(?:the step's )?pass condition\b/g, "what the step checks for");
  // The AI judge's words for what it was shown (judge.ts): the page, and what was done.
  s = outsideQuotes(s, (p) =>
    p
      // Element numbers and bracketed states: "(e15, marked [disabled])", "(e18 and e19)".
      .replace(/ ?\((?:refs? )?e\d{1,5}(?:(?:,| and|, and) e\d{1,5})*(?:, (?:marked )?((?:\[[a-z =-]+\] ?)+))?\)/g, (_m, states?: string) => (states ? ` (${states.replace(/[[\]]/g, "").trim()})` : ""))
      .replace(/\b(?:refs?|element) e\d{1,5}\b/g, "it")
      .replace(/\[(checked|unchecked|disabled|selected|pressed|expanded|collapsed|required|readonly|focused|invalid)(?:=[a-z]+)?\]/g, "$1")
      .replace(/\b(?:the )?accessibility (?:outline|tree)\b/gi, "the page")
      .replace(/\b([Tt])he page (?:outline|snapshot)('s)?/g, "$1he page$2")
      .replace(/\b([Tt])he (?:outline|snapshot)('s)?/g, "$1he page$2")
      .replace(/\b(?:outline|snapshot)s?\b/g, "page")
      .replace(/\b([Tt])he test record\b/g, "$1he list of what was done")
      .replace(/\btest record\b/g, "list of what was done"),
  );
  s = plainRoles(s);
  // "1 of the 2 menu items showing aren't enabled (usable) (disabled (greyed out))".
  s = s.replace(/\b(\d+) of the (\d+) (.+?) aren't (.+?) \(((?:[^()]|\([^()]*\))+)\)$/, (_m, n: string, of: string, what: string, want: string, now: string) =>
    `${n} of the ${of} ${what} ${n === "1" ? "isn't" : "aren't"} ${want}: ${n === "1" ? "it is" : "they are"} ${now}`,
  );
  s = s.replace(/\b1 of the (\d+) (.+?) aren't\b/g, "1 of the $1 $2 isn't");
  s = flatBrackets(s);
  return wholeWords(s.replace(/\s{2,}/g, " ").trim());
}

/** The reason a passed step shows, with its internal lead-in gone: "measured, kept in this browser (…)". */
export function passedNote(reason: string): string {
  const s = plainWords(reason.replace(/^measured, /, ""));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The safety rules a blocked step meets, said as such: deliberate, and what to do instead. */
export function blockedNote(reason: string | undefined): string | undefined {
  if (!reason) return undefined;
  if (/reads like (?:a place where a thing is )?delet|deleting or cancelling|\bwasn't (?:pressed|touched)\b[^:]*: [^;]*\bremov/.test(reason))
    return "This is a deliberate safety rule, not a fault in the site or the tester: Context Machines never presses delete, remove or cancel unless the test's own setup made the thing. To test it, add a Before step that creates the item, and delete it in an After step.";
  if (/\bwasn't (?:pressed|touched|typed into|given a file|dragged|moved|dropped)\b|\bwouldn't press\b|\bnothing (?:was|is) typed\b|Enter would submit/.test(reason))
    return "This is a deliberate safety rule, not a fault in the site or the tester: the browser stops before anything that could change something real on a site.";
  return undefined;
}

/**
 * What a failed check found, said for a person. A text check that searched the whole page shows the start
 * of the page's text, usually a cookie bar or the menu; it says instead that the words show nowhere.
 */
export function plainFound(check: Check, found: string): string {
  if (check.kind === "text_visible" && !check.inView && /^the page shows "[^]*"$/.test(found))
    return `"${check.text}" shows nowhere on the page (all of its text was searched)`;
  return plainWords(found);
}

/** An action's error on a step that still passed: a first try that missed before another way worked. */
export function missedTry(step: Pick<StepResult, "verdict">, error: string): string {
  const e = plainWords(error);
  return step.verdict === "passed" ? `first try missed: ${e}; then done another way` : e;
}
