/**
 * Bugs a page shows in its own words, measured by machine (no AI): a value the site never filled in
 * ("{{firstName}}", "undefined", "NaN", "[object Object]") on the line a step checks, and a page that
 * still shows only that it is loading after a bounded wait, when the step checks something is listed.
 * Each only ever turns a step into a FAIL with the line quoted; nothing here passes anything.
 */
import { lineWords, withoutFieldValues } from "./judge.ts";

/** A value the site never filled in, as it shows on the page. Case kept: "undefined", "NaN". */
const BROKEN = /\{\{\s*[\w.$-]+\s*\}\}|\$\{\s*[\w.]+\s*\}|\bundefined\b|\bNaN\b|\[object Object\]|\bInvalid Date\b/;

/** The value the site never filled in on this line ("{{userName}}", "undefined"), or nothing. */
export function brokenToken(line: string): string | undefined {
  return BROKEN.exec(line)?.[0];
}

/** A step's words that check a value shows as it should (a real name, a date, a total). */
export const CHECKS_VALUE = /\b(check(s|ing)?|confirm(s|ing)?|verify|verifies|make sure|ensure|real|actual|valid|proper(ly)?|placeholder|filled in)\b/i;

/** Words that ask whether a shown value is the real one ("a real first name", "an actual date", "not a placeholder"). */
const ASKS_REAL = /\b(real|actual|valid|proper(ly)?|placeholders?|filled in|raw|template|undefined)\b/i;
/** Words about what the page shows or says (a name, a date, a greeting), checked. */
const ABOUT_SHOWN = /\b(shows?|says|reads|names?|greet\w*|address(es)?|uses|displays?|texts?|wording|words|dates?|totals?|prices?|titles?|headings?|labels?)\b/i;
/** Words of a step that checks the page refuses or warns ("check the page refuses it", "an error asking to choose an amount"). */
const ASKS_REFUSAL = /\b(refus\w*|reject\w*|errors?|invalid|not accept\w*|won'?t accept|blocks?|blocked|prevents?|warns?|warning)\b/i;

/**
 * Whether a step's (and goal's) words ask about a value the page shows, so a value the site never filled
 * in on its line is the FAIL they check: words asking it is the real value ("a real first name"), or words
 * about what is shown ("the greeting shows the name") in a step that isn't checking a refusal. A step that
 * checks the page refuses a purchase doesn't fail on "{{recipient_email_label}}" by the box it typed in.
 */
export function asksShownValue(words: string): boolean {
  return ASKS_REAL.test(words) || (!ASKS_REFUSAL.test(words) && ABOUT_SHOWN.test(words));
}

/** A step's (or goal's) words that check something is listed or shown. */
export const CHECKS_LISTED = /\b(list(s|ed|ing)?|shows?|shown|displays?|displayed|appears?|visible|loads?|loaded)\b/i;

/** A line that says only that the page is still loading ("Loading your orders...", "Please wait…"). */
const LOADING = /^(loading|fetching|retrieving|please wait|one moment|just a moment)\b[^.!?]{0,60}(\.{2,3}|…)?$/i;

/** Words too common to tie a line to a step. */
const COMMON = new Set(["page", "shows", "show", "says", "check", "confirm", "that", "this", "with", "from", "text", "line", "real", "value", "after", "before", "there", "have", "read", "reads", "only", "button", "heading", "paragraph"]);

const wordsOf = (s: string) => new Set((s.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !COMMON.has(w)));

/**
 * A value the site never filled in that is never a word of prose: a template ("{{firstName}}", "${name}"),
 * "[object Object]", "NaN", "Invalid Date". Outside a code sample it is a bug wherever it shows.
 */
const STRONG = /\{\{\s*[\w.$-]+\s*\}\}|\$\{\s*[\w.]+\s*\}|\[object Object\]|\bNaN\b|\bInvalid Date\b/;
/** A bare word a broken value shows as that prose may use too ("undefined", "null"). */
const WORDY = /\bundefined\b|\bnull\b/;
/**
 * A value never filled in, in any case ("NULL", "Undefined", "NAN", "[Object object]"), when it is the WHOLE of a
 * value's place: the words after a label's colon or a currency sign ("Estimated delivery: NULL", "Balance: £NAN"),
 * or all a value's own element or a short element on its own holds (a dd, a cell, a badge). Never a word inside a
 * sentence ("null and void", "the null hypothesis", "Status: null and void"). Off a docs or code page only.
 */
const LOOSE_TOKEN = String.raw`(?:undefined|null|nan|\[object\s+object\])`;
const LOOSE_WHOLE = new RegExp(String.raw`^${LOOSE_TOKEN}$`, "i");
const LOOSE_AFTER_LABEL = new RegExp(String.raw`^(?=[^:]*\p{L})[^:]{1,60}:\s*(?:[$€£¥₹#]\s*)?(${LOOSE_TOKEN})\s*[.!]?$`, "iu");
const LOOSE_AFTER_SIGN = new RegExp(String.raw`(?:^|\s)[$€£¥₹]\s*(${LOOSE_TOKEN})\s*[.!]?$`, "i");
/** Roles whose element, holding only the bare word, is a value's place: a value's own element, a badge, a line of text. Never a heading, a link or a control (a name). */
const LOOSE_ALONE_ROLES = new Set([...["definition", "cell", "gridcell", "status", "option"], "", "text", "paragraph", "generic", "strong", "emphasis", "mark", "listitem", "note", "time"]);
/** The value never filled in that is the whole of a value's place on this line, in any case, or nothing. Pure. */
export function wholeSlotToken(line: string, role = ""): string | undefined {
  const l = line.replace(/\s+/g, " ").trim();
  if (l.length > 80) return undefined;
  const bare = l.replace(/^[\s"'“”(]+|[\s"'“”).!]+$/g, "");
  const tok = LOOSE_WHOLE.test(bare) && LOOSE_ALONE_ROLES.has(role) ? bare : (LOOSE_AFTER_LABEL.exec(l)?.[1] ?? LOOSE_AFTER_SIGN.exec(l)?.[1]);
  // "Nan" written as a name ("Grandma: Nan") is a word, not a number never computed: only "NaN", "NAN" or "nan" count.
  return tok === "Nan" ? undefined : tok;
}
/** Roles that hold one block of facts (a card, a row, a list item, a section): what the check matched counts up to the nearest one, whatever its length. */
const CONTAINER_ROLES = new Set(["row", "listitem", "article", "region", "group", "figure", "dialog", "alertdialog", "tabpanel", "form", "blockquote", "status", "alert", "option", "menuitem", "cell", "gridcell"]);
/** Landmarks that are not the page's main content (its header, menus, footer, side panels). */
const ASIDE_ROLES = new Set(["navigation", "banner", "contentinfo", "complementary"]);
/** Roles whose own text is a value's place ("definition: undefined", a cell). */
const VALUE_ROLES = new Set(["definition", "cell", "gridcell", "status", "option"]);

/** One line of the outline as a node: its depth, role and words. */
interface Node {
  depth: number;
  role: string;
  text: string;
}
function nodesOf(outline: string): Node[] {
  return withoutFieldValues(outline)
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      const depth = /^\s*/.exec(l)![0].length;
      const bare = l.replace(/^\s*-?\s*(\[[a-z]*\d+\]\s*)?/i, "");
      const role = /^([a-z]+)\b/i.exec(bare)?.[1]?.toLowerCase() ?? "";
      return { depth, role, text: lineWords(l)[0] ?? "" };
    });
}
/** The end (exclusive) of node k's subtree. */
function subtreeEnd(nodes: readonly Node[], k: number): number {
  let e = k + 1;
  while (e < nodes.length && nodes[e]!.depth > nodes[k]!.depth) e++;
  return e;
}
/** The siblings just before and after node k (same depth, same parent), or -1. */
function siblings(nodes: readonly Node[], k: number): [number, number] {
  let prev = -1;
  for (let j = k - 1; j >= 0 && nodes[j]!.depth >= nodes[k]!.depth; j--) if (nodes[j]!.depth === nodes[k]!.depth) {
    prev = j;
    break;
  }
  const after = subtreeEnd(nodes, k);
  const next = after < nodes.length && nodes[after]!.depth === nodes[k]!.depth ? after : -1;
  return [prev, next];
}
/** The ancestors of node k, nearest first. */
function ancestors(nodes: readonly Node[], k: number): number[] {
  const out: number[] = [];
  for (let j = k - 1, d = nodes[k]!.depth; j >= 0; j--) {
    if (nodes[j]!.depth >= d) continue;
    d = nodes[j]!.depth;
    out.push(j);
  }
  return out;
}
const squeezed = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Which lines of the outline sit with the element a check matched: the matched line and what it holds,
 * its label/value partner (the dt beside its dd, the short line just before or after it), and the whole of
 * the nearest block it sits in (a card, a section, an article, a region, a list item, a table row),
 * whatever its length. A block the outline doesn't draw (a plain <li> or <section> shows only as deeper
 * lines) is the run of lines at the matched line's depth under the same parent. Never the page's main
 * landmark as a whole. Undefined when no line holds a target.
 */
export function checkScope(outline: string, targets: readonly string[]): Set<number> | undefined {
  const nodes = nodesOf(outline);
  const want = targets.map(squeezed).filter((t) => t.length >= 2);
  if (!want.length) return undefined;
  const scope = new Set<number>();
  const addTree = (k: number) => {
    for (let j = k; j < subtreeEnd(nodes, k); j++) scope.add(j);
  };
  nodes.forEach((n, k) => {
    if (!want.some((t) => squeezed(n.text).includes(t))) return;
    addTree(k);
    const up = ancestors(nodes, k);
    // The nearest drawn block (a cell's block is its row).
    const block = up.find((j) => CONTAINER_ROLES.has(nodes[j]!.role) && nodes[j]!.role !== "cell" && nodes[j]!.role !== "gridcell");
    if (block !== undefined) addTree(block);
    else {
      // An undrawn block: the parent sits more than one level up (the outline skipped the <li>, the <section>), so the lines at this depth under it are that block.
      const parent = up[0];
      const pd = parent === undefined ? -1 : nodes[parent]!.depth;
      if (parent !== undefined && n.depth - pd > 2) {
        let a = k;
        while (a - 1 > parent && nodes[a - 1]!.depth >= n.depth) a--;
        let b = k;
        while (b + 1 < nodes.length && nodes[b + 1]!.depth >= n.depth) b++;
        for (let j = a; j <= b; j++) scope.add(j);
      }
    }
    // Its partner: a term's definition, a definition's term, or the short line just before or after it.
    const [prev, next] = siblings(nodes, k);
    const short = (j: number) => j >= 0 && nodes[j]!.text.length <= 40;
    if (next >= 0 && (n.role === "term" ? nodes[next]!.role === "definition" : short(k) && short(next))) addTree(next);
    if (prev >= 0 && (n.role === "definition" ? nodes[prev]!.role === "term" : short(k) && short(prev))) addTree(prev);
  });
  return scope.size ? scope : undefined;
}

/** Greeting and thanks words a name follows ("Hi undefined,", "Welcome back, null"). */
const GREETING = "hi|hello|hey|dear|welcome(?: back)?|thanks|thank you|good (?:morning|afternoon|evening)|bye|goodbye|congratulations|congrats";

/**
 * A bare broken word where a value goes: alone in its element, in a value's own element (a dd, a cell),
 * after a label's colon or a currency sign, in a greeting's name slot ("Hi undefined,"), a possessive
 * ("undefined's profile"), or after "by", "for", "on", "until", "due" (and, off a docs page, "from", "at",
 * "of", "to"). On a docs page "set to undefined" is the language's own word, so those four don't count there.
 */
function valueSlot(line: string, token: string, role = "", docs = false): boolean {
  const l = line.replace(/\s+/g, " ").trim();
  if (l.replace(/[.!?(),;"'“”]/g, "").trim() === token) return true;
  const t = token.replace(/\s+/g, "\\s+");
  if (new RegExp(`^(?:${GREETING})\\b,?\\s+${t}\\b`, "i").test(l)) return true;
  if (l.length > 80) return false;
  if (VALUE_ROLES.has(role) && l.split(" ").length <= 4) return true;
  const preps = docs ? "by|for|on|until|due" : "by|for|on|from|at|of|to|until|due";
  return new RegExp(`(^|[:=$€£¥₹#])\\s*${t}\\b|,\\s*${t}\\s*[!.?]?$|\\b${t}['’]s\\b|\\b(?:${GREETING}),?\\s+${t}\\b|\\b(${preps})\\s+${t}\\b`, "i").test(l);
}

/**
 * Whether node k sits in a code block (a sample on a docs page): "{{ message }}" there is the sample, not a bug.
 * Or, on a docs page only, it is a link that only wraps a code sample of its own words: a link to the docs of
 * `undefined` (link "undefined", in it code: undefined). Never a cell, a button or any other element.
 */
function inCode(nodes: readonly Node[], k: number, docsPage = false): boolean {
  if (nodes[k]!.role === "code" || ancestors(nodes, k).some((j) => nodes[j]!.role === "code")) return true;
  if (!docsPage || nodes[k]!.role !== "link") return false;
  const inner = nodes[k + 1];
  return subtreeEnd(nodes, k) === k + 2 && inner!.role === "code" && squeezed(inner!.text) === squeezed(nodes[k]!.text);
}
/**
 * Whether node k sits in the page's header, menus, footer or a side panel, not its main content. The nearest
 * landmark decides: a line under the main landmark is main content even when the outline draws main inside the
 * header (it leaves out the plain box main sits in, so main looks nested in the banner drawn above it).
 */
function aside(nodes: readonly Node[], k: number): boolean {
  for (const j of [k, ...ancestors(nodes, k)]) {
    if (nodes[j]!.role === "main") return false;
    if (ASIDE_ROLES.has(nodes[j]!.role)) return true;
  }
  return false;
}
/** The words a docs page may name as a word of the language: never a template, "[object Object]" or "Invalid Date". */
const LANGUAGE_WORD = /^(?:undefined|null|NaN)$/;
/** How many words a line has. */
const wordCount = (s: string) => s.replace(/\s+/g, " ").trim().split(" ").filter(Boolean).length;
/**
 * Whether node k, on a docs page, is a link or heading that is the word itself ("undefined", "NaN") in a section
 * about the word: the nearest heading above it uses the word inside a sentence ("Mapped array contains
 * undefined"), or (a heading) the line after it talks about the word in code ("The NaN global property is a
 * value"). Never a button, a tab, a cell, a template, "[object Object]" or "Invalid Date": a "Next:" link
 * "undefined" under any other heading still fails.
 */
function namesTheWord(nodes: readonly Node[], k: number, token: string): boolean {
  const n = nodes[k]!;
  if (!LANGUAGE_WORD.test(token) || (n.role !== "link" && n.role !== "heading")) return false;
  const bare = (s: string) => s.replace(/[\s"'“”().!?,;:]+/g, "");
  if (bare(n.text) !== bare(token)) return false;
  const has = (s: string) => new RegExp(`\\b${token}\\b`).test(s);
  for (let j = k - 1; j >= 0; j--) {
    if (nodes[j]!.role !== "heading") continue;
    const h = nodes[j]!.text;
    if (has(h) && wordCount(h) >= 3 && !valueSlot(h, token, "heading", true)) return true;
    break;
  }
  if (n.role !== "heading") return false;
  // The line after the heading: a paragraph's own words, or its pieces joined ("The", code "undefined", "global property ...").
  const at = nodes.findIndex((x, j) => j > k && (x.text.trim() || x.role === "paragraph"));
  if (at < 0 || nodes[at]!.role === "heading") return false;
  const p = nodes[at]!;
  const said = p.text.trim() || nodes.slice(at + 1, subtreeEnd(nodes, at)).map((x) => x.text.trim()).filter(Boolean).filter((t, i, all) => all[i - 1] !== t).join(" ");
  return has(said) && wordCount(said) >= 3 && !valueSlot(said, token, "paragraph", true) && VALUE_TALK.test(said.replace(new RegExp(`\\b${token}\\b`, "g"), " "));
}
/** The words before a broken word that put it in a value's place in a sentence ("Signed in as", "within", "of"). */
const VALUE_BEFORE = /^(?:as|within|is|has|of|in|at|from|to|by|for|on|until|due|found|showing|shows?|total|only|about|over|under|per)$/i;
/**
 * Whether a joined sentence (sentenceOf) on a docs page uses the bare word as the language's own word: a word
 * about code sits right before it ("returns undefined", "typeof null"), and the word before is not a value's place.
 */
function codeTalkSentence(sentence: string, token: string): boolean {
  const words = sentence.replace(/\s+/g, " ").trim().split(" ");
  const at = words.findIndex((w) => w.replace(/[^\w]/g, "") === token);
  if (at < 1) return false;
  const prev = words[at - 1]!.replace(/[^\w]/g, "");
  return !VALUE_BEFORE.test(prev) && VALUE_TALK.test(prev) && !valueSlot(sentence, token, "paragraph", true);
}
/**
 * Whether "NaN" is prose on a docs page: a sentence about it in code ("The NaN global property is a value"),
 * never in a value's place (a colon, a currency sign, "by", "for", and here "of", "in", "at", "from" too:
 * "Showing 1 to 10 of NaN results").
 */
function nanProse(line: string, role: string): boolean {
  if (valueSlot(line, "NaN", role, true) || /\b(?:of|in|at|from|to|is|week|month|day|year|total)\s+NaN\b/i.test(line)) return false;
  if (wordCount(line) < 3) return false;
  return VALUE_TALK.test(line.replace(/\bNaN\b/g, " "));
}
/**
 * The sentence node k is a piece of: a paragraph drawn as pieces ("When", link "undefined", "or nothing is
 * returned, the resulting array contains"), its pieces joined. Nothing when k is not a piece of a paragraph.
 */
function sentenceOf(nodes: readonly Node[], k: number): string | undefined {
  const up = ancestors(nodes, k)[0];
  if (up === undefined || nodes[up]!.role !== "paragraph" || nodes[up]!.text) return undefined;
  const parts: string[] = [];
  for (let j = up + 1; j < subtreeEnd(nodes, up); j++) {
    const t = nodes[j]!.text.trim();
    // A link and the code sample it wraps say the same words once.
    if (t && parts.at(-1) !== t) parts.push(t);
  }
  return parts.length > 1 ? parts.join(" ") : undefined;
}
/**
 * Words of a sentence about values in code ("returns undefined", "the property is null"): talk about code on
 * any page. Not "value", "type" or "key": a shop says "a value of undefined" too, so those count on a docs page only.
 */
const VALUE_TALK = /\b(returns?|returned|returning|typeof|variables?|propert(y|ies)|arguments?|parameters?|params?|callbacks?|functions?|methods?|arrays?|objects?|javascript|typescript|json|primitives?|coerced?|evaluates?|assigned|declared|initiali[sz]ed|nullish|falsy|truthy)\b/i;

/** Code-like text: a call, a brace, an operator, a keyword ("map(callbackFn)", "const x = 1"), never a bare code word ("WELCOME10"). */
const CODEY = /[(){}[\];=<>]|=>|[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*|^\s*(?:import|export|const|let|var|function|def|class|return|npm|npx|pip|yarn|curl|git)\s|(?:^|\s)--?[a-z][\w-]+/;
/** A heading that names an API ("Array.prototype.map()", "useEffect()", "std::vec", "<input>"). */
const API_HEADING = /[A-Za-z_$][\w$]*\(\)|\w::\w|^<[a-z][\w-]*>|^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){2,}$/;
/** A link in the page's menus that names docs ("API reference", "Documentation", "Guides"). */
const DOCS_NAV = /^(?:api(?: reference)?|reference|documentation|docs|guides?|tutorials?|sdks?|changelog)$/i;

/**
 * Whether the page is a docs or code page by its structure, not by one <code> element: a heading that names an
 * API; or two or more code samples in its main content, one of them code-like; or a code-like sample beside
 * menus that name docs. A coupon code shown in <code> on a shop page is none of these. Pure.
 */
export function docsStructure(outline: string): boolean {
  return docsPageOf(nodesOf(outline));
}
function docsPageOf(nodes: readonly Node[]): boolean {
  const codes = nodes.filter((n, k) => n.role === "code" && !aside(nodes, k));
  const codey = codes.filter((n) => CODEY.test(n.text)).length;
  if (nodes.some((n, k) => n.role === "heading" && !aside(nodes, k) && API_HEADING.test(n.text.trim()))) return true;
  if (codes.length >= 2 && codey >= 1) return true;
  return codey >= 1 && nodes.some((n, k) => n.role === "link" && aside(nodes, k) && DOCS_NAV.test(n.text.trim()));
}

/**
 * Whether the bare word is prose: used as a word inside a sentence about values ("When undefined or nothing
 * is returned, the array contains undefined", the heading "Mapped array contains undefined"), on a docs or
 * code page (docsStructure, or the sentence talks about values in code), and not in a value's place (off a
 * docs page, "of", "to", "at" and "from" before it are a value's place: "has a value of undefined").
 */
function proseWord(nodes: readonly Node[], k: number, token: string, docsPage: boolean): boolean {
  return proseLine(nodes[k]!.text, nodes[k]!.role, token, docsPage);
}
function proseLine(line: string, role: string, token: string, docsPage: boolean): boolean {
  if (valueSlot(line, token, role, docsPage)) return false;
  if (line.replace(/\s+/g, " ").trim().split(" ").length < 3) return false;
  const words = line.replace(new RegExp(`\\b${token}\\b`, "g"), " ");
  return docsPage || VALUE_TALK.test(words);
}

/** What the check matched, to scope the rule: its words, or none (an address, a title, a judged claim). */
export interface BrokenScope {
  /** The words of the element the check matched (a text check's text, an element's name). Empty: nothing matched on the page. */
  targets?: readonly string[];
  /** The goal: its words tie a line to the test too (stable across runs, unlike the planner's words). */
  goal?: string;
}

/**
 * A value the site never filled in on the page, and whether it fails the step. Only where the step checks
 * the page shows a value (its words check something about what is shown). Then, never in a code sample,
 * never a value the test typed itself, never what a text field holds, never a value the check expects:
 *  - a template, "[object Object]", "NaN" or "Invalid Date" fails anywhere in the main content, and on any
 *    line sharing a word with the step's or goal's words;
 *  - a bare "undefined" or "null" fails in a value's place (valueSlot) in the main content, inside the block
 *    the check matched (checkScope), or ("undefined") on a line sharing a word with the step's or goal's
 *    words, unless it is prose (proseWord: a word in a sentence about values on a docs or code page);
 *  - the same words in another case ("NULL", "Undefined", "NAN") fail only as the whole of a value's place
 *    (wholeSlotToken: after a label's colon or a currency sign, or all a value's element holds), off a docs page,
 *    in the main content or the block the check matched;
 *  - anything else found is a page note, never a FAIL.
 * Never weaker than the rule before it (any broken word on a line sharing a word with the step) except for
 * prose on a docs page and code samples. Pure.
 */
export function brokenValueFinding(outline: string, stepWords: string, typed: readonly string[] = [], o: BrokenScope = {}): { line: string; fails: boolean } | undefined {
  if (!CHECKS_VALUE.test(stepWords) || !asksShownValue(stepWords)) return undefined;
  const nodes = nodesOf(outline);
  const scope = o.targets?.length ? checkScope(outline, o.targets) : undefined;
  const about = wordsOf(`${stepWords} ${o.goal ?? ""}`);
  const expects = (tok: string) => (o.targets ?? []).some((t) => t.includes(tok));
  const docsPage = docsPageOf(nodes);
  let note: string | undefined;
  for (const [k, n] of nodes.entries()) {
    const line = n.text;
    const m = STRONG.exec(line) ?? WORDY.exec(line);
    if (!m) {
      // The same value in another case ("NULL", "Undefined", "NAN"), only as the whole of a value's place, off a docs page.
      const loose = docsPage ? undefined : wholeSlotToken(line, n.role);
      if (!loose) continue;
      const low = loose.toLowerCase();
      if (typed.some((t) => t.toLowerCase().includes(low)) || (o.targets ?? []).some((t) => t.toLowerCase().includes(low)) || inCode(nodes, k)) continue;
      const said = line.replace(/\s+/g, " ").trim();
      if (!aside(nodes, k) || scope?.has(k)) return { line: said, fails: true };
      note ??= said;
      continue;
    }
    const tok = m[0];
    if (typed.some((t) => t.includes(tok)) || expects(tok) || inCode(nodes, k, docsPage)) continue;
    // On a docs page only: a piece of a sentence ("When the callback returns", "undefined", "the array keeps")
    // is prose when a word about code sits right before it.
    const sentence = docsPage ? sentenceOf(nodes, k) : undefined;
    // On a docs page: a link or heading that is the word itself in a section about it, or "NaN" in a sentence
    // about it in code ("The NaN global property is a value"), never in a value's place ("Price: NaN",
    // "of NaN results" still fail). A template, "[object Object]" and "Invalid Date" still fail there.
    if (docsPage && (namesTheWord(nodes, k, tok) || (tok === "NaN" && nanProse(sentence ?? line, sentence ? "paragraph" : n.role)))) continue;
    if (sentence && WORDY.test(tok) && codeTalkSentence(sentence, tok)) continue;
    const said = line.replace(/\s+/g, " ").trim();
    // The line's own words, and a placeholder's name ("{{firstName}}": first, name).
    const rest = wordsOf(`${line.replace(tok, " ")} ${tok.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.{}$-]/g, " ")}`);
    const tied = [...rest].some((w) => about.has(w));
    const main = !aside(nodes, k);
    if (STRONG.test(tok)) {
      if (main || tied) return { line: said, fails: true };
      note ??= said;
      continue;
    }
    if (proseWord(nodes, k, tok, docsPage)) continue;
    const slot = valueSlot(line, tok, n.role, docsPage);
    if (slot && main) return { line: said, fails: true };
    if (scope?.has(k) && (slot || (tok !== "null" && line.length <= 60))) return { line: said, fails: true };
    if (tok === "undefined" && tied) return { line: said, fails: true };
    if (slot) note ??= said;
  }
  return note ? { line: note, fails: false } : undefined;
}
/**
 * The page's line with a value the site never filled in that fails the step (brokenValueFinding), or nothing.
 */
export function brokenValueLine(outline: string, stepWords: string, typed: readonly string[] = [], o: BrokenScope = {}): string | undefined {
  const f = brokenValueFinding(outline, stepWords, typed, o);
  return f?.fails ? f.line : undefined;
}

/** What a page note about a value never filled in, away from what the step checks, says. */
export const brokenValueNote = (line: string) => `the page shows what may be a value it never filled in, away from what the test checked (not counted): "${line.slice(0, 120)}"`;

/** The page's line saying it is still loading, or nothing. */
export function loadingLine(outline: string): string | undefined {
  for (const line of lineWords(withoutFieldValues(outline))) {
    const l = line.replace(/\s+/g, " ").trim();
    // "Loading more…" under a list that shows is the list, not a page stuck loading.
    if (l.length <= 80 && LOADING.test(l) && !/\bmore\b/i.test(l)) return l;
  }
  return undefined;
}

/**
 * A short line that says only to wait while the page gets ready, in other words than LOADING's ("Hang tight,
 * we're getting things ready.", "Setting things up…", "Almost there!"), and names nothing it shows.
 */
const WAITING = /^(?:(?:hang|hold) (?:tight|on)|almost (?:there|ready|done)|just a (?:sec(?:ond)?|minute|moment)|(?:give us|bear with us)(?: (?:a|one))?(?: (?:moment|second|sec|minute))?|(?:sit|stay) tight|one (?:sec(?:ond)?|minute)|(?:please )?(?:wait|stand by)|(?:we(?:['’]re| are) )?(?:getting|setting|preparing|loading|starting|warming|spinning) (?:\w+ ){0,2}(?:ready|up)(?: for you)?|(?:we(?:['’]re| are) )?(?:loading|preparing|initiali[sz]ing|starting) (?:things|everything|it|stuff)(?: up)?(?: for you)?|initiali[sz]ing|loading)(?:\.{1,3}|…|!)?$/i;
/** Whether one line of a page's text says only that it is loading ("Loading…", "Please wait", "Hang tight, we're getting things ready."), not "Loading more". Pure. */
export function onlyLoading(line: string): boolean {
  const l = line.replace(/\s+/g, " ").trim();
  if (!l || l.length > 80 || /\bmore\b/i.test(l)) return false;
  if (LOADING.test(l) || LOADING.test(l.replace(/[.!]$/, ""))) return true;
  // Every part of the line only says to wait ("Hang tight", "we're getting things ready."), and it holds no number.
  return !/\d/.test(l) && l.split(/[,;:.!]\s+|\s+[—–-]\s+/).every((p) => !p.trim() || WAITING.test(p.trim()));
}

/** What a step that ended on a value never filled in says: a FAIL, quoting the line. */
export const brokenValueWhy = (line: string) => `the page shows a value the site never filled in: "${line.slice(0, 120)}"`;

/** What a step that ended on a page still loading says: a FAIL, with how long it was waited on. */
export const stillLoadingWhy = (line: string, waitedMs: number) => `after waiting ${Math.round(waitedMs / 1000)}s more, the page still shows only "${line.slice(0, 80)}": what the step checks for never appeared`;

/** How long a page still showing only that it is loading is waited on before that is a FAIL. */
export const LOADING_WAIT_MS = 10_000;

/** Words of a goal too common to tie a loading line to it. */
const GOAL_COMMON = /^(check|that|this|your|page|shows?|listed|lists?|there|with|open|click|make|sure|tab)$/;

/** Whether a loading line ("Loading your orders...") names a word of the goal's ("check your orders are listed"). */
export function loadingTiesGoal(line: string, goal: string): boolean {
  const goalWords = new Set((goal.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !GOAL_COMMON.test(w)));
  return (line.toLowerCase().match(/\p{L}{4,}/gu) ?? []).some((w) => goalWords.has(w));
}

/**
 * A last step left NOT SURE (the loop guard stopped it, say, while its check held on a tab's heading) of a
 * goal that asks to see things listed, on a page whose loading line names what the goal lists: the list
 * never came, so after the bounded wait it is a FAIL. Never a step that saves; it only ever fails a step.
 */
export function listedStillLoading(o: { verdict: string; last: boolean; submits: boolean; listedGoal: boolean; goal: string; line: string | undefined }): boolean {
  return o.verdict === "not_sure" && o.last && !o.submits && o.listedGoal && Boolean(o.line) && loadingTiesGoal(o.line!, o.goal);
}
