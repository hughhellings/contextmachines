/**
 * The final check built from the goal card (goalspec-types.ts), measured by code on the page itself, no AI.
 *
 * The one rule: THE CARD MAY ONLY LOWER A VERDICT ON CLEAR CONTRARY EVIDENCE. The card is the AI's (or the
 * code's) reading of the goal, in its own words; when what it names can't be found or read on the end page,
 * its outcome is "unmeasured" and the steps' verdict stands (a step PASS that was judged stays judged).
 *
 * After the last step, every outcome the card names is measured on the END page:
 * - place (and reach): matched like a scope: the kind words ("page", "article", "author page", "module") left
 *   out, the place's distinctive words compared with the main heading, the title and the main item's own
 *   heading. Found: the outcome is read inside that item. Contrary: the page plainly names a DIFFERENT item
 *   (a sibling, "Red mug" for "Blue mug"; or the place plus more name words, "Blue kettle descaler" for "Blue
 *   kettle"). Neither: unmeasured;
 * - text: the words show (within the section the card names, inside the place). Contrary only when a word the
 *   goal itself gave exactly (a quote, an amount, a number) doesn't show where it must: a card's paraphrase
 *   that doesn't show is unmeasured. A named section the page doesn't have is unmeasured, never read on the
 *   whole page;
 * - value: the value beside the label the card names (same line, its dt/dd or table-row partner); when several
 *   labels hold the word, the most specific one ("Total" over "Total before discount"). Contrary: a whole-amount
 *   mismatch with a value the goal gave (£20 is not £200 nor £20.50), a value the site never filled in
 *   ("undefined"), an empty label, a zero amount ("£0.00", "£0.00 incl. VAT") or a placeholder ("Calculating…",
 *   "TBC") unless the goal named that value. A label not found is unmeasured;
 * - count / quantified: every visible item of the list or column the card names is read by its own words
 *   (its buttons' words left out, hidden copies never seen): every/all/each = each item has the target,
 *   only = each item is the target and nothing else, no = none has it, exactly N = N items have it (a target
 *   that names the items themselves, "todos" in the todo list, counts them all). A list that can't be found is
 *   NOT SURE for every/only/no; for a count, NOT SURE unless a step's own check counted the items;
 * - state: the control named like the target (its kind word left out) is in the state; none found: unmeasured.
 *
 * The guards (the critic's, for "the engine builds the final check"):
 * - a goal that does something (the card names an action that isn't a look, "press", "add", "turn on"): the
 *   outcome must NOT already hold on the start page, nor on the page right before the run's last successful
 *   action; a goal that writes must have done at least as many such actions. A look goal ("open", "find",
 *   "read") is never lowered by these, but an outcome that already held on its start page measures nothing:
 *   it can't stand in for a judge;
 * - a step failing still fails: this is only measured when every step passed;
 * - the card can only add strictness: an outcome measured as not holding makes a PASS NOT SURE (never FAIL);
 *   an outcome that holds can stand in for an AI judge only where today's run asked a judge to look at the
 *   goal's claim, only when every place and section it names was found, and, for a goal that writes, only
 *   when a strong fresh-load proof held (or the person turned the reopen check off): a page that only echoes
 *   the change is never measured as done by its own screen.
 * Nothing here passes a step that didn't pass.
 */
import { DONE_ALTS, DONE_WORDS, GOAL_NUMBER, LEFT_ALTS, LEFT_WORDS, RIGHT_WORDS } from "./tally.ts";
import type { Page } from "playwright";
import { onSite } from "./act.ts";
import { ownerAddress } from "./observe.ts";
import { deepText } from "./shadow.ts";
import { brokenToken } from "./defects.ts";
import { controlOnlyDownload, nameHoldsControl, namesControl, type DownloadControl } from "./intent.ts";
import { ITEM_NOUN, type GoalCard, type GoalOutcome } from "./goalspec-types.ts";
import { optionChosen } from "./check.ts";
import { ancestors, descendants, parseTree, REGION_WORDS, shownLines, type THeading, type TNode, type TreeRead, unshownLines } from "./treeread.ts";

/** Where the place (or a reach's target) stands on the page: found, plainly another item (`other`), or neither. */
export interface PlaceFact {
  found: boolean;
  how?: "heading" | "title" | "item" | "control" | "tab" | "anchor" | "lead";
  /**
   * Found by the section the address's #fragment points to (how "anchor"): that section's heading, as written. The
   * heading must be shown, outside side regions, the banner and region labels, and name the place; the outcome is
   * read in its section only. Never a contrary, and never measured on a jump within the same document (cardGate).
   */
  anchor?: string;
  /**
   * The place is a control on the page ("the Active filter", "the Billing tab"): the control's own name. Then
   * it is reached only when a visible control of that name is shown as the current one (aria-selected,
   * aria-current, aria-pressed or aria-checked; a selected class only one control of its group has), or the
   * address names it (#/active): never by a heading or title, nor by the control merely being shown.
   */
  control?: string;
  /**
   * Not found, but the one main heading, read as a sibling, may only split the name with the title's own item part
   * (splitName). Never a finding by itself: only the reach of a goal that asks nothing but to reach a place
   * (GateInput.reachOnly) may stand on it, held and unmeasured; everywhere else the sibling heading reads as before.
   */
  split?: true;
  /** The page plainly names a different item: the name it shows (set by placeVerdict from the names below). */
  other?: string;
  heading: string;
  title: string;
  /** The visible main headings outside side regions, as written. */
  h1s?: string[];
  /** The main item's own heading (the first h2/h3 of the main region), as written. */
  item?: string;
  /**
   * The site's own one-word names, stemmed like a place's words: its registrable host label as one word ("wikipedia"
   * for de.wikipedia.org, "toscrape" for books.toscrape.com, never a subdomain), and an og:site_name or
   * application-name that is one distinctive word. Only the main item's own heading is read with them (otherItem):
   * sharing only the site's own name with the place is no sign of another item.
   */
  siteWords?: string[];
  /** Found by the one main heading and the selected tab naming the place between them (tabSplit): the tab's name. */
  tab?: string;
  /**
   * Found only by the one selected tab named exactly as the place (no heading naming it): held, never measured
   * (too loose to stand in for a judge), and only ever for a place, never a reach.
   */
  tabOnly?: true;
  /**
   * The page is in another language than the goal (its <html lang> isn't English, the goal is). Never evidence by
   * itself: outcomeState (translatedOther) reads a heading that reads as another item as maybe the place translated
   * only when it is a sibling (never a compound: the place's words plus more is never a translation), the address's
   * last path part (`path`) holds every place word, and none of the heading's own extra words. Then it is
   * unmeasured, never contrary and never held, and it never lets an AI judge's verdict stand alone (translatedOnly).
   */
  foreign?: true;
  /** With `foreign`: the address's last path part, decoded (never its query or hash). */
  path?: string;
}

/** What the page shows for one outcome, read in the page (pageFacts). */
export interface OutcomeFacts {
  /** The item's page the outcome names (its place); none named. */
  place?: PlaceFact;
  /** The section, list or column the outcome names: found, not named ("none"), or not found ("missing"). */
  scope: "found" | "none" | "missing";
  /** text: the target (and its value) shows there. */
  shows?: boolean;
  /** text: for each word the goal gave exactly that the outcome names (OutcomeArg.exact), whether it shows there. */
  exactShown?: boolean[];
  /** reach: the page the target names. */
  reach?: PlaceFact;
  /** value: what stands beside each label naming the target. */
  values?: string[];
  /** value: each value's label, as the page writes it (parallel to values). */
  labels?: string[];
  /** count, quantified: every visible item's own words in the list or column, its buttons' words left out. Absent: no list was found. */
  items?: string[];
  /** state: the states of the controls named like the target (checked, unchecked, selected, pressed, expanded, collapsed, disabled, enabled). */
  states?: string[];
  /** state "selected": whether the option the target names is the chosen one on the whole page, by check.ts optionChosen (leading-words names, every one chosen, no stateless lookalike, in a set of options). Absent: not read. */
  chosen?: { ok: boolean; found: string; unsure?: true };
  /** count: each item's own tick box, parallel to items: "checked", "unchecked", or "" (none, or more than one). */
  ticks?: string[];
  /** count: the numbers the page shows right beside the target's words ("2 items left" for "items left"), as written. */
  shownCounts?: string[];
  /**
   * value, its place a row of the table its scope names (OutcomeArg.rowKey): the one row whose cell holds the place's
   * key words, and the value in its column headed by the target. Absent when no single row holds the key.
   */
  row?: { key: string; values: string[]; labels: string[] };
}

/** What the in-page reader saw of the page itself, for the tree reading to use (treeOutcome). */
export interface PageSeen {
  title: string;
  /** <html lang>, lower case. */
  lang: string;
  /** The site's own names: its host and og:site_name / application-name (splitName's `sites`). */
  sites: string[];
  /** PlaceFact.siteWords. */
  siteWords: string[];
  /** The address's last path part, query and hash, decoded: what addressNames reads. */
  address: string;
  /** The address's last path part alone, decoded: PlaceFact.path. */
  path?: string;
  /** The names (normalised) of visible controls marked aria-current: what the snapshot can't show. */
  current: string[];
  /** The section the address's #fragment points to (anchorFacts), when there is one: what the tree's reading matches. */
  anchor?: { fragment: string; words: string[]; ordinal: number; count: number; isTitle: boolean };
  /** A hash of the document's address (origin, path and query; never the query itself, which may hold a token). */
  doc?: string;
  /** The address's #fragment, as the page reads it (location.hash). */
  hash?: string;
  /** A guide's run read it (pageFacts' `lead`): only then may a site-name heading find the place by its lead (leadName). */
  lead?: true;
}

export interface PageFacts {
  /** The in-page DOM reading, one per outcome (the second opinion, and what the tree can't see). */
  outcomes: OutcomeFacts[];
  page?: PageSeen;
  /**
   * The accessibility tree's reading of the same moment (treeread.ts, the actor's and judges' own view), one
   * partial facts object per outcome, laid over the DOM's: absent when no tree was read (a fact built by hand),
   * `ok: false` when the snapshot failed or was empty (then nothing can be measured as held: bothEyes).
   */
  tree?: { ok: boolean; why?: string; outcomes: Partial<OutcomeFacts>[] };
}

/** One outcome, judged by code on what the page showed: held, not held (contrary evidence), or couldn't be measured (undefined). */
export interface OutcomeState {
  held: boolean | undefined;
  why: string;
  /** A count measured against the list (listCount): the number the page showed beside the count's words. */
  shown?: string;
  /** false: held only on a reading too loose to measure the goal by (a reach named across the heading and title, splitName). */
  measured?: false;
  /** Unmeasured only because the page may show the place translated (translatedOther): never lets a judge stand alone. */
  foreign?: true;
}

/** The goal card's final check: held (measured: may stand in for a judge), not held (a PASS becomes NOT SURE), or couldn't be measured (nothing changes). */
/** `foreign` on unmeasured: some outcome was unmeasured only because the page may show the place translated (translatedOnly). */
export type CardGate = { status: "held"; measured: boolean; why: string; byName?: true } | { status: "not_held"; why: string } | { status: "unmeasured"; why: string; foreign?: true };

/** Structural words of a scope ("the Syntax section", "Action column"): what kind of place it is, not its name. */
const STRUCTURAL = ["the", "a", "an", "of", "in", "on", "at", "this", "that", "section", "table", "column", "col", "list", "page", "area", "panel", "part", "box", "region", "block", "tab", "grid", "listing", "card"];
/** Kind words of a place or a control: what kind of page or control it is, not which one ("the Ada Lovelace article", "Notifications switch"). */
export const KIND_WORDS = ["page", "pages", "article", "site", "website", "screen", "view", "section", "author", "profile", "product", "item", "entry", "details", "detail", "docs", "doc", "documentation", "reference", "module", "method", "function", "official", "category", "result", "results", "listing", "post", "wiki", "info", "information", "switch", "toggle", "button", "checkbox", "radio", "option", "dropdown", "menu", "accordion", "link"];
/** Grammar words: never what names an item. */
export const GRAMMAR_WORDS = ["the", "a", "an", "of", "for", "to", "in", "on", "at", "by", "from", "with", "about", "and", "or", "it", "its", "his", "her", "their", "your", "my", "our", "this", "that", "these", "those", "how", "what", "where", "which", "who", "is", "are", "was", "were", "be", "as", "into", "does", "do"];
/** Nouns that name a list's items themselves, not words an item shows ("3 items", "2 results"). */
const ITEM_NOUNS = ["item", "items", "result", "results", "entry", "entries", "row", "rows", "element", "elements", "thing", "things", "product", "products", "record", "records", "choice", "choices", "option", "options"];

/** One outcome as the page reads it. */
interface OutcomeArg {
  kind: string;
  target: string;
  value?: string;
  scope?: string;
  place?: string;
  /** The words the goal gave exactly (quotes, amounts, numbers) that this outcome names, each as a regular expression's source (exactRe). */
  exact?: string[];
  /** count with no number (tally.ts): the side it counts; its counter is found by a side word, not by its words. */
  side?: "left" | "done";
  /** value with a scope and a place no action opens (rowKeyed): the place may be a row of that table, read by its key words. */
  rowKey?: true;
}

/**
 * Read in the page, for each outcome: its place, its scope and what it shows there. Self-contained (it runs
 * in the browser), but for leadHolds, which a guide's run (`lead`) needs in front of it (readCardFacts, PAGE_FACTS).
 * Hidden text is never read (innerText, visibility); form fields' own values aren't page text.
 */
export function pageFacts(arg: { outcomes: OutcomeArg[]; structural: string[]; /** ITEM_NOUNS: generic item words. */ itemNouns?: string[]; kinds?: string[]; grammar?: string[]; shared?: string[]; english?: boolean; regionWords?: string[]; /** LEAD_NEGATIONS: words that say a page isn't there or holds nothing (leadIn). */ negations?: string[]; /** A guide's run: a site-name heading may find the place by the leading heading and the title (leadIn). Never in a test run. */ lead?: boolean; /** The side words as alternations (tally.ts LEFT_ALTS, DONE_ALTS), for a count read by its side. */ sideWords?: { left: string; done: string } }): PageFacts {
  /** One space, plain quotes, case kept (a value: "NaN" is the site's bug). */
  const keep = (s: string | null | undefined) =>
    (s ?? "")
      .normalize("NFKC")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\s+/g, " ")
      .trim();
  const norm = (s: string | null | undefined) => keep(s).toLowerCase();
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordRe = (needle: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(norm(needle))}($|[^\\p{L}\\p{N}])`, "iu");
  const has = (hay: string, needle: string) => Boolean(norm(needle)) && wordRe(needle).test(norm(hay));
  const visible = (el: Element | null): boolean => {
    if (!el) return false;
    const c = el as Element & { checkVisibility?: (o?: Record<string, boolean>) => boolean };
    if (typeof c.checkVisibility === "function") return c.checkVisibility({ visibilityProperty: true });
    return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const text = (el: Element | null) => (el instanceof HTMLElement ? el.innerText : (el?.textContent ?? "")) || "";
  const SIDE = "aside, nav, footer, [role=complementary], [role=navigation], [role=contentinfo]";
  const HEAD = "h1, h2, h3, h4, h5, h6, [role=heading]";
  const LIST = "table, ul, ol, [role=list], [role=table], [role=grid], [role=listbox], [role=tree]";
  const CONTROL = "button, [role=button], select, option, input, textarea, script, style, noscript";
  const ACTS = "a, button, input, select, textarea, [role=button], [role=link]";
  const GR = new Set(arg.grammar ?? []);
  const KD = new Set([...(arg.kinds ?? []), ...arg.structural]);
  /** Generic item words (ITEM_NOUNS): a count's target made of these alone names no list of its own. */
  const NOUNS = new Set(arg.itemNouns ?? []);
  const levelOf = (h: Element) => (/^H([1-6])$/.exec(h.tagName) ? Number(h.tagName[1]) : Number(h.getAttribute("aria-level") ?? 2));
  // A number or single letter after a word keeps its place ("Section 3", "Step 4", "Tab 2"), with the structural
  // word before it ("section 3"): a numbered scope never collapses to the whole page (scopeWordsOf, in Node).
  const wordsOf = (scope: string | undefined) => {
    if (!scope) return [];
    // A possessive's "'s" is left out first ("Today's deals" is today, deals), as rawWords does.
    const all = norm(scope).replace(/(\p{L})['’ʼ]s(?![\p{L}\p{N}])/gu, "$1").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const lead = ["the", "a", "an", "of", "in", "on", "at", "this", "that"];
    const out: string[] = [];
    all.forEach((w, i) => {
      const prev = i > 0 ? all[i - 1]! : "";
      // A lone letter keeps its place only after a word ("Plan B"), never after another lone letter ("U.S.").
      if ((/^\p{N}+$/u.test(w) || w.length === 1) && prev && !lead.includes(prev) && (w.length > 1 || /^\p{N}+$/u.test(w) || prev.length > 1)) {
        if (arg.structural.includes(prev) && !out.includes(prev)) out.push(prev);
        if (!out.includes(w)) out.push(w);
      } else if (w.length >= 2 && !arg.structural.includes(w) && !out.includes(w)) out.push(w);
    });
    return out;
  };
  const allIn = (hay: string, words: string[]) => words.length > 0 && words.every((w) => has(hay, w));

  // ---- Names: a place matched like a scope, by its distinctive words.
  /** The words of a name, a possessive's "'s" left out ("Einstein's" is "einstein"). */
  const rawWords = (s: string) => (norm(s).match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? []).map((w) => w.replace(/'s$/u, "").replace(/'/g, ""));
  /** A light stem, the same on both sides: "renewal", "renewing" and "renew"; "downloads" and "download"; "confirmation" and "confirmed". */
  const stem = (w: string) => {
    for (const suf of ["ations", "ation", "ings", "ing", "ed", "als", "al", "s"]) if (w.length - suf.length >= 3 && w.endsWith(suf) && !(suf === "s" && w.endsWith("ss"))) return w.slice(0, -suf.length);
    return w;
  };
  /** A name's distinctive words, stemmed: no grammar word, no kind word. */
  const nameWords = (s: string) => rawWords(s).filter((w) => !GR.has(w) && !KD.has(w) && !KD.has(stem(w))).map(stem);
  /** A name's parts between separators ("json — JSON encoder and decoder", "Blue kettle - Brew"), or the name when it has none. */
  const segmentsOf = (s: string) => {
    const parts = s.split(/\s+[-–—|·:]\s+|[|·—–:()[\]]/u).map((x) => x.trim()).filter(Boolean);
    return parts.length ? parts : [s];
  };
  type Match = "exact" | "contains" | "compound" | "sibling" | undefined;
  const RANK: Record<string, number> = { exact: 4, contains: 3, compound: 2, sibling: 1 };
  const matchSeg = (seg: string, want: string[], site: readonly string[] = []): Match => {
    const got = nameWords(seg);
    if (!got.length) return undefined;
    const set = new Set(got);
    const shared = want.filter((w) => set.has(w)).length;
    if (shared === want.length) {
      if (got.every((w) => want.includes(w))) return "exact";
      // The place and then more name words, nothing between ("Blue kettle descaler" for "Blue kettle"): another item.
      const extra = got.slice(want.length);
      if (!rawWords(seg).some((w) => GR.has(w)) && want.every((w, i) => got[i] === w) && extra.length <= 2 && extra.every((w) => /^\p{L}{3,}$/u.test(w))) return "compound";
      return "contains";
    }
    // A short name sharing a good part of the place's words and differing in another ("Red mug" for "Blue mug"): a sibling.
    if (shared > 0 && shared * 3 >= want.length && want.length - shared <= 2 && got.length <= 6 && got.some((w) => !want.includes(w)) && want.some((w) => set.has(w) && !site.includes(w))) return "sibling";
    return undefined;
  };
  /** nameMatch's rule, in the page. `site` (PlaceFact.siteWords): a sibling must share a place word that isn't the site's own name. */
  const matchName = (name: string, want: string[], site: readonly string[] = []): Match => {
    let best: Match;
    for (const seg of segmentsOf(name)) {
      const m = matchSeg(seg, want, site);
      if (m && (!best || RANK[m]! > RANK[best]!)) best = m;
    }
    return best;
  };
  /** The site's own names: its host, and the names its head gives it (og:site_name, application-name). */
  const siteNames = [location.hostname, ...[...document.querySelectorAll("meta[property='og:site_name'], meta[name='application-name']")].map((m) => m.getAttribute("content") ?? "")];
  /** splitName's rule, read in the page: keep the two copies the same. */
  const splitIn = (heading: string, title: string, want: string[]): boolean => {
    const squash = (s: string) => norm(s).replace(/[^\p{L}\p{N}]+/gu, "");
    const sites = siteNames.map(squash).filter((s) => s.length >= 3);
    const isSite = (part: string) => {
      const c = squash(part);
      return c.length > 0 && sites.some((s) => s.includes(c));
    };
    const hw = nameWords(heading);
    // A number of the heading's own (outside the place) names one item of many: another release, another size.
    if (hw.some((w) => !want.includes(w) && /\p{N}/u.test(w))) return false;
    /** The title part gives a place word the heading lacks next to a shared word, and the heading has its own word there: a swap, another item. */
    const swapped = (pw: string[]) =>
      pw.some((w, j) => {
        if (hw.includes(w) || !want.includes(w)) return false;
        for (const [n, side] of [[pw[j - 1], 1], [pw[j + 1], -1]] as const) {
          const k = n === undefined ? -1 : hw.indexOf(n);
          const there = k < 0 ? undefined : hw[k + side];
          if (there !== undefined && !want.includes(there) && !pw.includes(there)) return true;
        }
        return false;
      });
    return segmentsOf(title).some((part) => {
      if (isSite(part)) return false;
      const pw = nameWords(part);
      return pw.length > 0 && pw.some((w) => hw.includes(w)) && pw.every((w) => want.includes(w) || hw.includes(w)) && !want.every((w) => pw.includes(w)) && want.every((w) => hw.includes(w) || pw.includes(w)) && !swapped(pw);
    });
  };
  /** leadName, read in the page: the same guards, then the one rule both run (leadHolds, put in front of pageFacts by readCardFacts). Only in a guide's run (`lead`). */
  const leadIn = (heading: string, item: string, title: string, want: string[]): boolean => {
    if (!arg.lead) return false;
    const squash = (s: string) => norm(s).replace(/[^\p{L}\p{N}]+/gu, "");
    const isSite = (part: string) => {
      const c = squash(part);
      return c.length > 0 && siteNames.map(squash).some((s) => s.length >= 3 && s.includes(c));
    };
    if (want.length < 2 || !item.trim() || matchName(heading, want) !== "sibling" || !isSite(heading)) return false;
    const im = matchName(item, want, siteWords);
    if (im === "compound" || im === "sibling") return false;
    const parts = (s: string) => s.split(/\s+[-–—|·:]\s+|[|·—–:()[\]]/u).map((x) => x.trim()).filter(Boolean);
    const part = (x: string) => ({ words: nameWords(x), match: matchName(x, want, siteWords) });
    return leadHolds({ raw: [heading, item, title].flatMap(rawWords), want, heading: nameWords(heading), item: parts(item).map(part), title: parts(title).filter((x) => !isSite(x)).map(part), negations: arg.negations ?? [] });
  };
  const MAIN = document.querySelector("main, [role=main]");
  const REGION = new Set(arg.regionWords ?? []);
  /**
   * The tree's labelsRegion, read in the page (keep the two the same): a heading of level 2 or more whose next
   * element is a side region and whose name holds a region word; or one a side region names by aria-labelledby.
   */
  const labelsSide = (h: Element): boolean => {
    if (h.id && [...document.querySelectorAll(SIDE)].some((x) => (x.getAttribute("aria-labelledby") ?? "").split(/\s+/).includes(h.id))) return true;
    if (levelOf(h) < 2) return false;
    const next = h.nextElementSibling;
    if (!next || !next.matches(SIDE)) return false;
    return (norm(text(h)).match(/[\p{L}\p{N}]+/gu) ?? []).some((w) => REGION.has(w));
  };
  /** The page's banner holding el: a [role=banner], or a header that stands in no article, aside, main, nav, section or region (as the tree reads it). */
  const IN_SECTION = "article, aside, main, nav, section, [role=article], [role=complementary], [role=main], [role=navigation], [role=region]";
  const pageBanner = (el: Element): Element | null => {
    const b = el.closest("[role=banner]");
    if (b) return b;
    for (let p: Element | null = el.closest("header"); p; p = p.parentElement?.closest("header") ?? null) if (!p.parentElement?.closest(IN_SECTION)) return p;
    return null;
  };
  const h1s = [...document.querySelectorAll("h1")].filter((h) => visible(h) && !h.closest(SIDE));
  /** The h1s that may find a place: outside the page's banner (a banner h1 only ever reads as another item). */
  const h1Find = h1s.filter((h) => !pageBanner(h));
  /** The main item's own heading: the first visible h2/h3 of the main region (the page itself when it has none), outside side regions and the page's header, labelling no side region. */
  const itemHeads = [...(MAIN ?? document.body).querySelectorAll("h2, h3, [role=heading][aria-level='2'], [role=heading][aria-level='3']")].filter((h) => visible(h) && !h.closest(SIDE) && !h.closest("header, [role=banner]"));
  const itemAt = itemHeads.findIndex((h) => !labelsSide(h));
  const itemHead = itemAt < 0 ? undefined : itemHeads[itemAt];
  /** A region label was passed over to reach the item heading: that heading may only read as another item, never find the place (a later section's heading is no item's title). */
  const itemPastLabel = itemAt > 0;
  /** anchorFacts' steps, read here too (keep the two the same): the section the address's #fragment points to. */
  const anchor = ((): { fragment: string; heading: Element; root: Element; words: string[]; ordinal: number; count: number; isTitle: boolean } | undefined => {
    const hash = location.hash;
    if (!hash || hash === "#" || hash.startsWith("#/") || hash.startsWith("#!") || hash.includes("=") || hash.startsWith("#:~:")) return undefined;
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // A malformed escape: read as written.
    }
    const el = document.getElementById(id) ?? document.querySelector(`a[name="${CSS.escape(id)}"]`);
    if (!el) return undefined;
    const inner = el.matches(HEAD) ? undefined : el.querySelector(HEAD);
    const a = el.matches(HEAD) ? el : inner && norm(text(el)).startsWith(norm(text(inner))) && norm(text(inner)) ? inner : !norm(text(el)) && el.nextElementSibling?.matches(HEAD) ? el.nextElementSibling : undefined;
    if (!a || !visible(a) || a.closest("[aria-hidden=true], [inert]") || a.closest(SIDE) || labelsSide(a) || pageBanner(a)) return undefined;
    const lvl = levelOf(a);
    let r: Element = a;
    for (let p = r.parentElement; p && p !== document.body && !p.matches("main, [role=main]"); p = r.parentElement) {
      if ([...p.querySelectorAll(HEAD)].some((h) => h !== a && !a.contains(h) && levelOf(h) <= lvl)) break;
      r = p;
      if (r.matches("article, [role=article]")) break;
    }
    if (r === a || !norm(text(r).replace(text(a), " "))) return undefined;
    const heads = [...document.querySelectorAll(HEAD)].filter((h) => visible(h) && !h.closest("[aria-hidden=true], [inert]"));
    return { fragment: hash, heading: a, root: r, words: nameWords(text(a)), ordinal: heads.indexOf(a), count: heads.length, isTitle: a === [...document.querySelectorAll("h1")].find(visible) };
  })();
  const headingText = norm(text([...document.querySelectorAll("h1")].find(visible) ?? null));
  const titleText = norm(document.title);
  /** A place named as a control on the page ("Active filter", "the Billing tab"): the control's name, else undefined. */
  const controlPlace = (name: string): string | undefined => {
    const m = /^(?:the\s+)?(.*?[\p{L}\p{N}].*?)\s+(?:filters?|tabs?|views?|options?|toggles?)$/iu.exec(keep(name).replace(/["']/g, ""));
    return m?.[1]?.trim() || undefined;
  };
  const CONTROLS = "a, button, [role=tab], [role=button], [role=link], [role=option], [role=radio], [role=menuitemradio], [role=menuitem], [role=switch], [role=treeitem]";
  const SELECTED_CLASS = /^(?:selected|active|current|is-selected|is-active|is-current|on)$/i;
  const nameOfControl = (el: Element) => norm(el.getAttribute("aria-label") || text(el));
  /** Shown as the current one: an ARIA state, or a selected class (on it or its list item) that no other control of its group has. */
  const currentControl = (el: Element) => {
    const on = (a: string) => (el.getAttribute(a) ?? "").toLowerCase();
    if (on("aria-selected") === "true" || on("aria-pressed") === "true" || on("aria-checked") === "true") return true;
    if (el.hasAttribute("aria-current") && !["false", ""].includes(on("aria-current"))) return true;
    const marked = (x: Element) => [x, x.parentElement?.matches("li, [role=listitem]") ? x.parentElement : null].some((y) => Boolean(y) && [...y!.classList].some((c) => SELECTED_CLASS.test(c)));
    if (!marked(el)) return false;
    const group = el.closest("ul, ol, nav, [role=tablist], [role=radiogroup], [role=toolbar], [role=menu], [role=listbox]") ?? el.parentElement;
    const peers = group ? [...group.querySelectorAll(CONTROLS)].filter((x) => x !== el && visible(x)) : [];
    return peers.length > 0 && !peers.some(marked);
  };
  /** The address names the control's words, in order, as whole parts: its hash, its query, or its path's last part ("#/active", "?view=board", "/inbox/archived"); never a folder above. */
  const addressNames = (label: string) => {
    const want = rawWords(label).join(" ");
    let raw = `${location.pathname.split("/").filter(Boolean).at(-1) ?? ""} ${location.search} ${location.hash}`;
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // A malformed escape: read as written.
    }
    const parts = rawWords(raw.replace(/[^\p{L}\p{N}]+/gu, " ")).join(" ");
    return Boolean(want) && ` ${parts} `.includes(` ${want} `);
  };
  /** A name read as a control on the page: its label, and whether a visible control of that name is current or the address names it. Undefined when the name isn't a control's. */
  const controlOn = (name: string): { label: string; reached: boolean } | undefined => {
    const label = controlPlace(name);
    if (!label) return undefined;
    const full = norm(keep(name).replace(/^the\s+/i, ""));
    const named = [...document.querySelectorAll(CONTROLS)].filter((el) => visible(el) && !el.closest("input, textarea, select") && [norm(label), full].includes(nameOfControl(el)));
    return { label, reached: named.length > 0 && (named.some(currentControl) || addressNames(label)) };
  };
  /** The site's own one-word names (PlaceFact.siteWords): the registrable host label as one word, and a one-word og:site_name or application-name. */
  const siteWords = (() => {
    const host = location.hostname.toLowerCase().replace(/\.$/, "");
    const labels = host.split(".").filter(Boolean);
    const out = new Set<string>();
    // A host on a shared hosting platform (SHARED_HOSTS: foo.github.io) gives no host word: its label is the platform's, not the site's.
    const sharedHost = (arg.shared ?? []).some((s) => host === s || host.endsWith(`.${s}`));
    if (labels.length && !sharedHost && !labels.every((l) => /^\d+$/.test(l))) {
      // The label under the public suffix: "wikipedia" in de.wikipedia.org; under a two-letter country code with a
      // generic second level ("co.uk", "gov.uk") the label before that.
      const cc = labels.length >= 3 && labels.at(-1)!.length === 2 && ["co", "com", "org", "net", "gov", "ac", "edu", "ltd", "plc", "nhs", "sch", "mil"].includes(labels.at(-2)!);
      const label = labels.length === 1 ? labels[0]! : labels[labels.length - (cc ? 3 : 2)]!;
      const one = label.replace(/[^\p{L}\p{N}]+/gu, "");
      if (one.length >= 3 && !/^\d+$/.test(one) && one !== "www") out.add(stem(one));
    }
    for (const m of document.querySelectorAll("meta[property='og:site_name'], meta[name='application-name']")) {
      const w = nameWords(m.getAttribute("content") ?? "");
      if (w.length === 1 && w[0]!.length >= 3) out.add(w[0]!);
    }
    return [...out];
  })();
  /**
   * tabSplit's rule, read in the page (keep the two copies the same): the one main heading, read as a sibling, and
   * the one selected tab of a tablist name the place between them. The tab's words are all the place's, it adds one
   * the heading lacks, it doesn't name the whole place by itself, the two together give every place word, the
   * heading has no number of its own, and it is no swap. The root is the selected tab's own panel, never main:
   * without a visible panel of its own the place isn't found.
   */
  const tabIn = (heading: string, want: string[]): { tab: string; root: Element } | undefined => {
    const hw = nameWords(heading);
    if (hw.some((w) => !want.includes(w) && /\p{N}/u.test(w))) return undefined;
    const fits = [...document.querySelectorAll("[role=tablist] [role=tab]")].filter((el) => visible(el) && !el.closest(SIDE) && (el.hasAttribute("aria-selected") ? (el.getAttribute("aria-selected") ?? "").toLowerCase() === "true" : currentControl(el))).filter((el) => {
      const pw = nameWords(nameOfControl(el));
      if (!pw.length || !pw.every((w) => want.includes(w)) || want.every((w) => pw.includes(w)) || !pw.some((w) => !hw.includes(w)) || !want.every((w) => hw.includes(w) || pw.includes(w))) return false;
      const swapped = pw.some((w, j) => {
        if (hw.includes(w) || !want.includes(w)) return false;
        for (const [n, side] of [[pw[j - 1], 1], [pw[j + 1], -1]] as const) {
          const k = n === undefined ? -1 : hw.indexOf(n);
          const there = k < 0 ? undefined : hw[k + side];
          if (there !== undefined && !want.includes(there) && !pw.includes(there)) return true;
        }
        return false;
      });
      return !swapped;
    });
    if (fits.length !== 1) return undefined;
    const tab = fits[0]!;
    const ids = (tab.getAttribute("aria-controls") ?? "").split(/\s+/).filter(Boolean);
    const byId = ids.length ? document.getElementById(ids[0]!) : null;
    const labelled = tab.id ? [...document.querySelectorAll("[role=tabpanel]")].find((p) => (p.getAttribute("aria-labelledby") ?? "").split(/\s+/).includes(tab.id) && visible(p)) : undefined;
    const found = byId && visible(byId) ? byId : labelled;
    // The panel must stand in the page's own part: never a related strip, a nav or a footer.
    const panel = found && !found.closest(SIDE) ? found : undefined;
    return panel ? { tab: keep(tab.getAttribute("aria-label") || text(tab)), root: panel } : undefined;
  };
  /** A tab's panel: the one its aria-controls names, or one labelled by it, visible and outside side regions. */
  const panelOf = (tab: Element): Element | undefined => {
    const ids = (tab.getAttribute("aria-controls") ?? "").split(/\s+/).filter(Boolean);
    const byId = ids.length ? document.getElementById(ids[0]!) : null;
    const labelled = tab.id ? [...document.querySelectorAll("[role=tabpanel]")].find((p) => (p.getAttribute("aria-labelledby") ?? "").split(/\s+/).includes(tab.id) && visible(p)) : undefined;
    const found = byId && visible(byId) ? byId : labelled;
    return found && !found.closest(SIDE) ? found : undefined;
  };
  /** wholeTab: the one tab selected by aria-selected in a tablist, named exactly as the place, with its own panel. */
  const wholeTab = (want: string[]): { tab: string; root: Element } | undefined => {
    const fits = [...document.querySelectorAll("[role=tablist] [role=tab]")].filter((el) => visible(el) && !el.closest(SIDE) && (el.getAttribute("aria-selected") ?? "").toLowerCase() === "true" && matchName(nameOfControl(el), want) === "exact");
    if (fits.length !== 1) return undefined;
    const root = panelOf(fits[0]!);
    return root ? { tab: keep(fits[0]!.getAttribute("aria-label") || text(fits[0]!)), root } : undefined;
  };
  const LANG = (document.documentElement.getAttribute("lang") ?? "").trim().toLowerCase();
  /** The address's last path part, decoded (never its query or hash: a search or a ref= parameter names anything). */
  const pathPart = (() => {
    let raw = location.pathname.split("/").filter(Boolean).at(-1) ?? "";
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // A malformed escape: read as written.
    }
    return raw;
  })();
  const addressRaw = (() => {
    let raw = `${location.pathname.split("/").filter(Boolean).at(-1) ?? ""} ${location.search} ${location.hash}`;
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // A malformed escape: read as written.
    }
    return raw;
  })();
  /** PlaceFact.foreign: the page in another language than the goal (the evidence of the place is read in outcomeState, translatedOther). */
  const foreignFact = (): { foreign: true; path: string } | Record<string, never> => (arg.english && LANG && !/^en(?:-|$)/.test(LANG) ? { foreign: true as const, path: pathPart } : {});
  /** Where a name stands: found (and the element it heads), plainly another item, or neither. `tabs`: a place may be found by its heading and selected tab (tabIn). */
  const nameOn = (name: string, tabs = false): { fact: PlaceFact; root?: Element } => {
    const want = nameWords(name);
    // The main heading first: what it plainly names decides. Only an h1 outside the banner may find the place; a
    // banner h1 counts only when it reads as another item (a contrary), never when it names the place.
    const byFind = h1Find.map((h) => ({ h, m: want.length ? matchName(text(h), want) : undefined }));
    const against = h1s.filter((h) => !h1Find.includes(h)).filter((h) => {
      const m = want.length ? matchName(text(h), want) : undefined;
      return m === "compound" || m === "sibling";
    });
    const base = { heading: headingText, title: titleText, h1s: h1s.filter((h) => h1Find.includes(h) || against.includes(h)).map((h) => keep(text(h))), ...(itemHead ? { item: keep(text(itemHead)) } : {}), ...(siteWords.length ? { siteWords } : {}) };
    if (!want.length) return { fact: { found: false, ...base } };
    // A control on the page: reached when a visible control of that name is current, or the address names it. Never by a heading or title.
    const ctl = controlOn(name);
    if (ctl) return ctl.reached ? { fact: { found: true, how: "control", control: ctl.label, ...base }, root: (MAIN ?? document.body) as Element } : { fact: { found: false, control: ctl.label, heading: headingText, title: titleText } };
    const rootOf = (h: Element) => (h.closest("main, [role=main], article") ?? (MAIN && MAIN.contains(h) ? MAIN : document.body)) as Element;
    const h1Found = byFind.find((x) => x.m === "exact" || x.m === "contains");
    if (h1Found) return { fact: { found: true, how: "heading", ...base }, root: rootOf(h1Found.h) };
    // The main item's own heading naming another item (otherItem reads it so, with the site's own words: sharing
    // only those is no sign of another item).
    const im = itemHead ? matchName(text(itemHead), want) : undefined;
    const imSite = itemHead ? matchName(text(itemHead), want, siteWords) : undefined;
    const itemOther = imSite === "compound" || imSite === "sibling";
    // The page's only h1s stand in its banner (a page-title block above main): one naming the place finds it, read
    // in main, unless a banner h1 reads as another item or the main item's own heading names another item.
    const bannerFound = !h1Find.length && !against.length && !itemOther ? h1s.find((h) => ["exact", "contains"].includes(matchName(text(h), want) ?? "")) : undefined;
    if (bannerFound) return { fact: { found: true, how: "heading", ...base }, root: (MAIN ?? document.body) as Element };
    // A main heading that names another item decides too (placeVerdict says which): no other heading is read.
    // When it may only split the name with the title's own item part ("Download the latest version" under
    // "Download Snake | Snake.test" for "latest Snake download", read the same way splitName reads it), that is
    // noted: still not found, so it stays another item everywhere but a reach-only goal's reach (outcomeState).
    // The page's only h1 standing in its banner (its page-title block, as bannerFound reads it) may split the name
    // the same way, under bannerFound's guards: no h1 outside the banner, and the main item's own heading naming no
    // other item. It is the one banner h1 that reads as another item (against), so it still only lowers elsewhere.
    const lone = !h1Find.length && h1s.length === 1 && against.length === 1 && !itemOther ? h1s[0]! : undefined;
    const split = h1Find.length === 1 ? !against.length && byFind[0]!.m === "sibling" && splitIn(text(byFind[0]!.h), document.title, want) : Boolean(lone && matchName(text(lone), want) === "sibling" && splitIn(text(lone), document.title, want));
    // The one main heading and the selected tab naming the place between them ("UK bank holidays" with its
    // "England and Wales" tab selected, for "England and Wales holidays"): found, read in that tab's panel only.
    // A banner h1 reading as another item (against) rules both out: it only ever lowers.
    const byTab = tabs && h1Find.length === 1 && !against.length && byFind[0]!.m === "sibling" ? tabIn(text(byFind[0]!.h), want) : undefined;
    if (byTab) return { fact: { found: true, how: "tab", tab: byTab.tab, ...base }, root: byTab.root };
    // A main heading that is only the site's own name: the place named across it, the leading heading and the title (leadName).
    if (h1Find.length === 1 && !against.length && byFind[0]!.m === "sibling" && itemHead && !itemPastLabel && leadIn(text(byFind[0]!.h), text(itemHead), document.title, want)) return { fact: { found: true, how: "lead", ...base }, root: (itemHead.closest("article, main, [role=main]") ?? MAIN ?? document.body) as Element };
    if (byFind.some((x) => x.m) || against.length) return { fact: { found: false, ...(split ? { split: true as const } : {}), ...base, ...foreignFact() } };
    // The one selected tab of a tablist named exactly as the place, with its own visible panel in the page's own
    // part: the place is that tab ("open Billing" with the Billing tab selected). A selected class alone never
    // counts. A place only, never a reach (an in-page tab widget is no page reached), and held only unmeasured
    // (tabOnly). Never over the main item's own heading naming another item.
    const whole = tabs && !itemOther ? wholeTab(want) : undefined;
    if (whole) return { fact: { found: true, how: "tab", tab: whole.tab, tabOnly: true, ...base }, root: whole.root };
    // Then the main item's own heading (a site-name h1 above it), never one reached past a region label, and the title.
    if (itemHead && !itemPastLabel && (im === "exact" || im === "contains")) return { fact: { found: true, how: "item", ...base }, root: (itemHead.closest("article, main, [role=main]") ?? MAIN ?? document.body) as Element };
    // The title, never over the main item's own heading naming another item ("Red mug" under "Blue mug | Shop").
    const tm = matchName(document.title, want);
    if ((tm === "exact" || tm === "contains") && !itemOther) return { fact: { found: true, how: "title", ...base }, root: (MAIN ?? document.body) as Element };
    // Last, when nothing else finds it: the section the address's #fragment points to, its heading naming the
    // place, read in that section only. Never over the main item's own heading naming another item, and never a
    // contrary itself (a section's heading is often a compound of the page's own name).
    if (anchor && !itemOther) {
      const am = matchName(text(anchor.heading), want);
      if (am === "exact" || am === "contains") return { fact: { found: true, how: "anchor", anchor: keep(text(anchor.heading)), ...base }, root: anchor.root };
    }
    return { fact: { found: false, ...base, ...foreignFact() } };
  };

  /** The page's text inside root, side regions (a related strip, nav, a footer) taken out when asked. */
  const rootText = (root: Element, side: boolean) => {
    let t = text(root);
    if (side) for (const s of root.querySelectorAll(SIDE)) {
      const st = text(s);
      if (st) t = t.replace(st, "\n");
    }
    return t;
  };
  const inSide = (el: Element, root: Element, side: boolean) => {
    if (!side) return false;
    const s = el.closest(SIDE);
    return Boolean(s && root.contains(s) && s !== root);
  };

  /** Where an outcome may be found: the main item of the page its place names, else (no place, or one with no distinctive word) the whole page. */
  const placeOf = (place: string | undefined) => {
    if (!place || !nameWords(place).length) return { root: document.body as Element, side: false, fact: undefined };
    const n = nameOn(place, true);
    return { root: n.root, side: true, fact: n.fact };
  };

  /** The text of the section a heading starts (up to the next heading as high), or of a labelled region. */
  const sectionText = (root: Element, side: boolean, words: string[]): string | undefined => {
    const hs = [...root.querySelectorAll(HEAD)].filter((h) => visible(h) && !inSide(h, root, side));
    const h = hs.find((x) => allIn(text(x), words));
    if (!h) {
      const region = [...root.querySelectorAll("section, [aria-label], [role=region], fieldset, form, table, ul, ol, dl")].filter((e) => visible(e) && !inSide(e, root, side)).find((e) => allIn(`${e.getAttribute("aria-label") ?? ""} ${text(e.querySelector("caption, legend"))}`, words));
      return region ? text(region) : undefined;
    }
    const lvl = levelOf(h);
    let anchor: Element = h;
    while (!anchor.nextElementSibling && anchor.parentElement && anchor.parentElement !== root) anchor = anchor.parentElement;
    let out = text(h);
    for (let n = anchor.nextElementSibling; n; n = n.nextElementSibling) {
      const stop = (e: Element) => e.matches(HEAD) && levelOf(e) <= lvl;
      if (stop(n) || [...n.querySelectorAll(HEAD)].some(stop)) break;
      out += `\n${text(n)}`;
    }
    return out;
  };

  /** An item's own words: its text, without what its buttons and fields say, hidden copies never read. */
  const bare = (el: Element) => {
    const parts: string[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const p = n.parentElement;
      if (!p || p.closest(CONTROL) || !visible(p)) continue;
      parts.push(n.textContent ?? "");
    }
    return norm(parts.join(" "));
  };
  const isTable = (l: Element) => l.matches("table, [role=table], [role=grid]");
  const rowsOf = (t: Element) =>
    [...t.querySelectorAll("tr, [role=row]")].filter((r) => r.closest("table, [role=table], [role=grid]") === t && visible(r) && !r.closest("thead") && r.querySelector("td, [role=cell], [role=gridcell]"));
  const itemsOf = (l: Element) =>
    isTable(l) ? rowsOf(l) : [...l.querySelectorAll("li, [role=listitem], [role=option], [role=treeitem]")].filter((i) => i.parentElement?.closest(LIST) === l && visible(i));
  const cellsOf = (r: Element) => [...r.children].filter((c) => c.matches("td, th, [role=cell], [role=gridcell], [role=columnheader], [role=rowheader]"));
  /** The heading right before an element in the page, its label when nothing else names it. */
  const headingBefore = (el: Element, root: Element) => {
    let last: Element | undefined;
    for (const h of root.querySelectorAll(HEAD)) {
      if (h.contains(el) || el.contains(h)) continue;
      if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) last = h;
    }
    return last ? text(last) : "";
  };
  const labelOf = (l: Element, root: Element) => {
    const by = (l.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => text(document.getElementById(id))).join(" ");
    return `${l.getAttribute("aria-label") ?? ""} ${by} ${text(l.querySelector(":scope > caption"))} ${headingBefore(l, root)}`;
  };

  /** A native select's options a person can choose: the select drawn and not hidden from anyone, each option not hidden (count-items.ts nativeShown). */
  const shownOptions = (sel: HTMLSelectElement): HTMLOptionElement[] => {
    if (sel.closest("[inert],[aria-hidden=true]") || !Array.from(sel.getClientRects()).some((r) => r.width > 0 && r.height > 0)) return [];
    return [...sel.options].filter((o) => {
      for (let a: Element | null = o; a && a !== sel; a = a.parentElement) if (a.hasAttribute("hidden") || getComputedStyle(a).display === "none") return false;
      return true;
    });
  };
  /** An option that only asks for a choice ("Choose…", "-- Select --", an empty disabled or hidden one): no item. */
  const placeholderOption = (o: HTMLOptionElement) => (o.value === "" && (o.disabled || o.hidden)) || /^\s*$|^\s*(?:choose|select|pick|please)\b|^\s*-{2,}/iu.test(o.label);
  /** A select's names: its labels, aria-label or -labelledby, the words before it in its own cell or box, the cell before its own, the heading before it. */
  const selectLabel = (sel: HTMLSelectElement, root: Element) => {
    const by = (sel.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => text(document.getElementById(id))).join(" ");
    const labels = [...(sel.labels ?? [])].map((l) => {
      const c = l.cloneNode(true) as Element;
      for (const x of c.querySelectorAll("select, option")) x.remove();
      return text(c);
    }).join(" ");
    const box = sel.parentElement?.closest("td, th, div, p, li, dd, label, span");
    let lead = "";
    if (box && box.querySelectorAll("select, input:not([type=hidden]), textarea, button").length === 1) {
      const c = box.cloneNode(true) as Element;
      for (const x of c.querySelectorAll("select, option")) x.remove();
      lead = text(c);
    }
    const cell = sel.closest("td, th");
    const before = cell?.previousElementSibling?.matches("td, th") ? text(cell.previousElementSibling) : "";
    return `${sel.getAttribute("aria-label") ?? ""} ${by} ${labels} ${lead} ${before} ${headingBefore(sel, root)}`;
  };

  /** The items of the list or table column the scope names (or the only list there is), or nothing. */
  const listItems = (root: Element, side: boolean, words: string[], target = ""): { scope: OutcomeFacts["scope"]; items?: string[]; els?: Element[] } => {
    const lists = [...root.querySelectorAll(LIST)].filter((l) => visible(l) && !inSide(l, root, side) && !l.closest("nav, [role=navigation]") && !l.parentElement?.closest(LIST) && itemsOf(l).length > 0);
    if (words.length) {
      // A column named by its header cell.
      for (const t of lists.filter(isTable)) {
        const head = t.querySelector("thead tr") ?? [...t.querySelectorAll("tr, [role=row]")].find((r) => r.querySelector("th, [role=columnheader]"));
        const cells = head ? cellsOf(head) : [];
        const at = cells.findIndex((c) => allIn(text(c), words));
        if (at >= 0) return { scope: "found", items: rowsOf(t).map((r) => cellsOf(r)[at]).map((c) => (c ? bare(c) : "")) };
      }
      const named = lists.filter((l) => allIn(labelOf(l, root), words));
      // A native select is a list too, found only by its name (its label, or the words beside it): its shown options
      // are its items, as the select lists them. A placeholder option makes the count unclear (no items).
      const selects = [...root.querySelectorAll("select")].filter((l) => visible(l) && !inSide(l, root, side) && !l.closest("nav, [role=navigation]") && allIn(selectLabel(l as HTMLSelectElement, root), words)) as HTMLSelectElement[];
      if (named.length + selects.length > 1) return { scope: "missing" };
      if (selects.length === 1) {
        const sel = selects[0]!;
        if ([...sel.options].some(placeholderOption)) return { scope: "found" };
        const opts = shownOptions(sel);
        return { scope: "found", items: opts.map((o) => norm(o.label)), els: opts };
      }
      if (named.length === 1) return { scope: "found", items: itemsOf(named[0]!).map(bare), els: itemsOf(named[0]!) };
    }
    // The only list there is: a footer's lists (filters, links) are the page's chrome, not its content.
    let content = lists.length > 1 ? lists.filter((l) => !l.closest("footer, [role=contentinfo]")) : lists;
    // No place or scope named: side regions (an aside, nav, a footer) are the page's chrome too, as a place's own
    // side stripping would take them out; the one list left outside them is the list meant, never a pick of two.
    // Never when the side lists may be the ones meant: a target of generic item words only ("items", "rows") names
    // no list of its own, and a side list (or its region) whose label or heading says one of the target's words
    // ("Your cart items" for "cart items") may be it. Then two lists stay no pick (unmeasured).
    if (!words.length && content.length > 1) {
      const tw = rawWords(target).filter((w) => !GR.has(w) && !KD.has(w));
      const specific = tw.some((w) => !NOUNS.has(w) && !NOUNS.has(stem(w)));
      const sideLabel = (l: Element) => {
        const region = l.closest(SIDE);
        const own = region ? `${region.getAttribute("aria-label") ?? ""} ${[...(region.getAttribute("aria-labelledby") ?? "").split(/\s+/)].filter(Boolean).map((id) => text(document.getElementById(id))).join(" ")} ${[...region.querySelectorAll(HEAD)].filter(visible).map(text).join(" ")}` : "";
        return `${labelOf(l, root)} ${own}`;
      };
      const named = (l: Element) => {
        const got = new Set(rawWords(sideLabel(l)).map(stem));
        return tw.some((w) => got.has(stem(w)));
      };
      const sides = content.filter((l) => l.closest(SIDE) !== null);
      if (specific && !sides.some(named)) content = content.filter((l) => l.closest(SIDE) === null);
    }
    if (content.length === 1) return { scope: words.length ? "missing" : "none", items: itemsOf(content[0]!).map(bare), els: itemsOf(content[0]!) };
    return { scope: words.length ? "missing" : "none" };
  };

  /**
   * What stands beside a label, with the label as the page writes it: the rest of its line (or, when the line
   * ends on the label, the short value before it, "2 items left"), its dt/dd or table-row partner, or the next
   * block when the label stands alone. A label at the end of a sentence, with nothing beside it, is no label.
   */
  const valuesOf = (root: Element, side: boolean, target: string): { values: string[]; labels: string[] } => {
    const holders = [...root.querySelectorAll("*")].filter((e) => !e.matches("script, style, noscript") && visible(e) && !inSide(e, root, side) && !e.closest(ACTS) && has(text(e), target));
    const inner = holders.filter((e) => ![...e.children].some((c) => holders.includes(c)));
    const values: string[] = [];
    const labels: string[] = [];
    const push = (label: string, value: string) => {
      labels.push(keep(label));
      values.push(value);
    };
    const seen = new Set<Element>();
    for (const el of inner) {
      let block: Element = el;
      while (block.parentElement && block !== root && /^inline/.test(getComputedStyle(block).display) && !block.matches("dt, dd, th, td, li")) block = block.parentElement;
      if (seen.has(block)) continue;
      seen.add(block);
      if (block.matches("dt")) {
        let dd = block.nextElementSibling;
        while (dd && !dd.matches("dd")) dd = dd.nextElementSibling;
        push(text(block), dd ? keep(text(dd)) : "");
        continue;
      }
      const row = block.closest("tr, [role=row]");
      if (row && block.matches("th, td, [role=cell], [role=gridcell], [role=columnheader], [role=rowheader]")) {
        const cells = cellsOf(row);
        const at = cells.indexOf(block);
        const table = row.closest("table, [role=table], [role=grid]");
        if (row.closest("thead") || (block.matches("th, [role=columnheader]") && cells.every((c) => c.matches("th, [role=columnheader]")))) {
          // A column's header: its values are that column's cells.
          for (const r of table ? rowsOf(table) : []) push(text(block), keep(text(cellsOf(r)[at] ?? null)));
        } else if ((cells.length === 1 || Number(block.getAttribute("colspan") ?? 1) > 1 || Number(block.getAttribute("aria-colspan") ?? 1) > 1) && !cells.some((c) => c !== block && keep(text(c)))) {
          // A caption or title row (the label alone in its row: its only cell, or one spanning columns): its values are
          // the rows under it, up to the next row that stands alone like it (at most six). None: nothing is read, never
          // "empty". A label beside an empty cell of its own is no caption: that cell is its value, and it is empty.
          const under: string[] = [];
          for (let r = row.nextElementSibling; r && under.length < 6; r = r.nextElementSibling) {
            if (!visible(r)) continue;
            const filled = cellsOf(r).filter((c) => keep(text(c)));
            if (filled.length < 2) break;
            under.push(keep(text(r)));
          }
          if (under.length) push(text(block), under.join(" ; "));
        } else push(text(block), keep(cells.slice(at + 1).map((c) => text(c)).join(" ")));
        continue;
      }
      // The line of the block that holds the label (a block's other lines are other things: links, buttons).
      const lines = text(block).split(/\n+/).map(keep).filter(Boolean);
      const all = lines.find((l) => has(l, target)) ?? keep(text(block));
      const m = wordRe(target).exec(all);
      if (!m) continue;
      const start = m.index + (m[1] ?? "").length;
      const end = m.index + m[0].length - (m[2] ?? "").length;
      const sep = /^(?:\s*[\p{L}'’()-]+){0,4}\s*[:=]/u.exec(all.slice(end));
      const label = sep ? all.slice(0, end + sep[0].length - 1) : all.slice(0, end);
      let rest = all.slice(sep ? end + sep[0].length : end).replace(/^[\s:=\-–—|]+/, "");
      const before = all.slice(0, start).trim();
      if (!rest && before && before.split(/\s+/).length <= 3 && /\p{N}/u.test(before)) {
        push(all.slice(start, end), before);
        continue;
      }
      const alone = all.length <= norm(target).length + 3;
      if (!rest && alone) {
        const next = block.nextElementSibling;
        if (next && visible(next) && !next.matches(HEAD) && !next.matches(ACTS) && !next.querySelector(ACTS)) rest = keep(text(next));
      }
      if (!rest && !alone && !sep) continue;
      push(label, rest);
    }
    return { values, labels };
  };

  /**
   * The numbers shown right beside a count's words: an element whose whole text is "2 items left" or "items
   * left: 2" (the singular too, "1 item left"), the smallest one that holds the words, or a parent that adds only
   * the number. Never a number elsewhere in a longer line.
   */
  const countsBeside = (root: Element, side: boolean, target: string): string[] => {
    // The singular of the first word ("1 item left") and of the last ("1 remaining item").
    const forms = [...new Set([target, target.replace(/^(\S+?)s(\s|$)/u, "$1$2"), target.replace(/(^|\s)(\S+?)s$/u, "$1$2")])];
    const out: string[] = [];
    for (const t of forms) {
      const words = norm(t).split(/\s+/);
      const exact = new RegExp(`^(?:(\\d{1,6})\\s*${words.map(esc).join("\\s+")}|${words.map(esc).join("\\s+")}\\s*:?\\s*(\\d{1,6}))$`, "iu");
      // Only text nodes that hold the first word are read (never every element of a large page): from each, the
      // smallest element that holds all the words.
      const holders = new Set<Element>();
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!norm(n.nodeValue).includes(words[0]!)) continue;
        let el: Element | null = n.parentElement;
        for (let up = 0; el && up < 4 && !has(text(el), t); up++) el = el === root ? null : el.parentElement;
        if (el && has(text(el), t) && !el.closest("script, style, noscript") && visible(el) && !inSide(el, root, side)) holders.add(el);
      }
      for (const h of holders) {
        let el: Element | null = h;
        for (let up = 0; el && up < 3; up++, el = el.parentElement) {
          const said = norm(text(el));
          const m = exact.exec(said);
          if (m) {
            out.push(m[1] ?? m[2]!);
            break;
          }
          if (!el.parentElement || norm(text(el.parentElement)).length > said.length + 8) break;
        }
      }
    }
    return out;
  };

  /**
   * The numbers of the page's counters for one side of a list (`which`: the items left, or the ones done), found by a
   * side word rather than by any outcome's words: each visible element whose whole text is a number then up to 3
   * words ending in a side word ("2 items left", "1 item left", "3 tasks remaining"), or a side phrase, a colon or
   * not, then a number ("Remaining: 3"). Never one inside an item of the list (`items`: an item named "2 eggs left"),
   * in a script, a style or a side region taken out. The smallest such element only (a parent adding nothing is the same counter).
   */
  const countersBy = (root: Element, side: boolean, which: "left" | "done", items: readonly Element[]): string[] => {
    const inner = which === "left" ? arg.sideWords?.left : arg.sideWords?.done;
    if (!inner) return [];
    const w = String.raw`[\p{L}][\p{L}'’-]*`;
    const after = new RegExp(String.raw`^(\d{1,6})\s+(?:${w}\s+){0,2}${inner}$`, "iu");
    const before = new RegExp(String.raw`^(?:${w}\s+){0,2}${inner}\s*:?\s*(\d{1,6})$`, "iu");
    const numberOf = (said: string) => after.exec(said)?.[1] ?? before.exec(said)?.[1];
    const hits: { el: Element; n: string }[] = [];
    for (const el of root.querySelectorAll("*")) {
      // Short text with a number only (textContent first: innerText lays the page out).
      const raw = el.textContent ?? "";
      if (raw.length > 120 || !/\d/.test(raw)) continue;
      if (el.matches("script, style, noscript, input, textarea, select, option") || el.closest("script, style, noscript")) continue;
      const n = numberOf(norm((el as HTMLElement).innerText ?? raw));
      if (n === undefined || !visible(el) || inSide(el, root, side) || items.some((i) => i === el || i.contains(el) || el.contains(i))) continue;
      hits.push({ el, n });
    }
    // The smallest: an element holding another hit says the same counter again.
    return hits.filter((h) => !hits.some((x) => x !== h && h.el.contains(x.el))).map((h) => h.n);
  };

  // A native <select> is read as the browser reports it: its own name only by aria-label and its <label>s (never
  // by the text of every option it holds), and each option it holds by HTMLOptionElement.selected / disabled.
  // An option is picked only by its label equal to the target (or equal once kind words like "option" are left
  // out), never by holding the target's words ("No gift wrap" is not "Gift wrap"). Two or more options alike:
  // nothing read from that select. Selects whose matching options disagree: nothing read from any of them, so the
  // state is unmeasured, never held. Disabled is read as the browser applies it (:disabled), so an option in a
  // disabled <optgroup> or a select in a disabled <fieldset> is disabled. A native reading that disagrees with an
  // ARIA option or aria-selected control of the same name gives no selection state at all.
  const KINDS = new Set(arg.kinds ?? []);
  const bareLabel = (s: string) =>
    norm(s)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w && !KINDS.has(w))
      .join(" ");
  const optionStates = (sel: HTMLSelectElement, target: string): string[] | undefined => {
    const want = norm(target);
    const bare = bareLabel(target);
    if (!want) return undefined;
    const label = (o: HTMLOptionElement) => o.label || o.text;
    const opts = [...sel.options];
    const exact = opts.filter((o) => norm(label(o)) === want || (bare !== "" && bareLabel(label(o)) === bare));
    if (exact.length !== 1) return undefined;
    const o = exact[0]!;
    return [o.selected ? "selected" : "not selected", o.matches(":disabled") || sel.matches(":disabled") ? "disabled" : "enabled"];
  };
  const statesOf = (root: Element, target: string): string[] => {
    const out: string[] = [];
    const native: string[][] = [];
    const aria = new Set<string>();
    for (const el of root.querySelectorAll("input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [aria-pressed], [aria-expanded], button, select")) {
      // A native option is read through its <select> below (a closed list draws none of them).
      if (el instanceof HTMLOptionElement) continue;
      if (!visible(el)) continue;
      if (el instanceof HTMLSelectElement) {
        const own = `${el.getAttribute("aria-label") ?? ""} ${el.labels ? [...el.labels].map((l) => text(l)).join(" ") : ""}`;
        if (has(own, target)) out.push(el.matches(":disabled") || el.getAttribute("aria-disabled") === "true" ? "disabled" : "enabled");
        const s = optionStates(el, target);
        if (s) native.push(s);
        continue;
      }
      const labels = el instanceof HTMLInputElement && el.labels ? [...el.labels].map((l) => text(l)).join(" ") : "";
      if (!has(`${el.getAttribute("aria-label") ?? ""} ${labels} ${el instanceof HTMLInputElement ? "" : text(el)}`, target)) continue;
      const checked = el instanceof HTMLInputElement ? el.checked : el.getAttribute("aria-checked") === "true";
      if (el.matches("input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]")) out.push(checked ? "checked" : "unchecked");
      if (el.getAttribute("aria-selected") === "true") out.push("selected");
      if (el.matches("[role=option], [aria-selected]")) {
        if (el.getAttribute("aria-selected") === "true") aria.add("selected");
        else if (el.getAttribute("aria-selected") === "false") aria.add("not selected");
      }
      if (el.getAttribute("aria-pressed") === "true") out.push("pressed");
      // A toggle button that says it is off: never one chosen (outcomeState's "selected").
      if (el.getAttribute("aria-pressed") === "false") out.push("not pressed");
      if (el.getAttribute("aria-expanded") === "true") out.push("expanded");
      if (el.getAttribute("aria-expanded") === "false") out.push("collapsed");
      out.push((el as HTMLInputElement).disabled || el.getAttribute("aria-disabled") === "true" ? "disabled" : "enabled");
    }
    if (native.length && native.every((s) => s.join() === native[0]!.join())) {
      const [picked, usable] = native[0]!;
      // The native and ARIA readings disagree on whether the target is selected: no selection state from either.
      if ([...aria].some((a) => a !== picked)) return out.filter((s) => s !== "selected").concat(usable!);
      out.push(picked!, usable!);
    }
    return out;
  };

  /**
   * A place read as a row of the table the scope names: the place's key words are its own words less the leading
   * ones the page's title and h1 already say ("Quill v22" on a "Quill Releases" page is the row "v22"). The one row,
   * of the tables the scope names (of every table only when the scope names none), with a cell that is the key: it
   * holds every key word, and its other words are all the place's or the page's name ("Red mug" is no "Blue mug" row
   * on a "Blue Pottery" page; "v22.1" is no "v22" row). Its cell under the column headed by the target. No single
   * row, or no table the scope names: nothing (the place is read as a page, as ever).
   */
  const rowOf = (place: string, scope: string | undefined, target: string): OutcomeFacts["row"] | undefined => {
    const said = new Set(rawWords(`${document.title} ${[...document.querySelectorAll("h1")].filter(visible).map(text).join(" ")}`));
    const own = rawWords(place).filter((w) => !GR.has(w) && !KD.has(w));
    let lead = 0;
    while (lead < own.length && said.has(own[lead]!)) lead++;
    const key = lead < own.length ? own.slice(lead) : own;
    if (!key.length) return undefined;
    const allowed = new Set([...own, ...said]);
    const isKey = (c: Element) => {
      const t = text(c);
      if (!allIn(t, key)) return false;
      // A key word joined to more of a version or number ("v22.1", "v22-1") names another row.
      const low = norm(t);
      if (key.some((k) => new RegExp(`(?<![\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[.\\-–]\\p{N}`, "u").test(low))) return false;
      return rawWords(t).every((w) => allowed.has(w) || GR.has(w));
    };
    const tables = [...document.querySelectorAll("table, [role=table], [role=grid]")].filter((t) => visible(t) && !t.closest("nav, [role=navigation]") && !t.parentElement?.closest("table, [role=table], [role=grid]"));
    const sw = wordsOf(scope);
    // Named by its label, its words matched through the light stem on both sides ("release" and "releases").
    const stemIn = (hay: string, words: string[]) => {
      const got = new Set(rawWords(hay).map(stem));
      return words.length > 0 && words.every((w) => got.has(stem(w)));
    };
    const content = tables.filter((t) => !t.closest(SIDE));
    let named = sw.length ? tables.filter((t) => allIn(labelOf(t, document.body), sw) || stemIn(labelOf(t, document.body), sw)) : tables;
    // No table names itself so, but the page's own title or main heading says every scope word ("Node releases"
    // for "the releases table") and it has one content table only: that table is the one named. Two: never a pick.
    // Never when a side table's label says one of the scope's words: that table may be the one named.
    const sideNamed = tables.some((t) => t.closest(SIDE) !== null && (() => {
      const got = new Set(rawWords(labelOf(t, document.body)).map(stem));
      return sw.some((w) => got.has(stem(w)));
    })());
    if (sw.length && !named.length && content.length === 1 && !sideNamed && stemIn(`${document.title} ${[...document.querySelectorAll("h1")].filter(visible).map(text).join(" ")}`, sw)) named = content;
    // A table the scope names that isn't here: no other table stands in for it.
    if (!named.length) return undefined;
    const hits: { t: Element; r: Element }[] = [];
    for (const t of named) for (const r of rowsOf(t)) if (cellsOf(r).some(isKey)) hits.push({ t, r });
    if (hits.length !== 1) return undefined;
    const { t, r } = hits[0]!;
    const head = t.querySelector("thead tr") ?? [...t.querySelectorAll("tr, [role=row]")].find((x) => x.closest("table, [role=table], [role=grid]") === t && x.querySelector("th, [role=columnheader]") && !x.querySelector("td, [role=cell], [role=gridcell]"));
    const headers = head ? cellsOf(head) : [];
    const tw = wordsOf(target);
    const at = tw.length ? headers.findIndex((c) => allIn(text(c), tw)) : -1;
    const cell = at >= 0 ? cellsOf(r)[at] : undefined;
    return cell ? { key: key.join(" "), values: [keep(text(cell))], labels: [keep(text(headers[at]!))] } : { key: key.join(" "), values: [], labels: [] };
  };

  const outcomes = arg.outcomes.map((o): OutcomeFacts => {
    if (o.kind === "reach") return { scope: "none", reach: nameOn(o.target).fact };
    const p = placeOf(o.place);
    // A value whose place may be a row of its scope's table (rowKey): the row, when one holds the place's key words.
    const row = o.kind === "value" && o.rowKey && o.place ? rowOf(o.place, o.scope, o.target) : undefined;
    if (row) return { ...(p.fact ? { place: p.fact } : {}), scope: "found", values: [], labels: [], row };
    if (!p.root) return { ...(p.fact ? { place: p.fact } : {}), scope: "missing" };
    // A scope that only names the control the place was reached by ("the Settings tab" as both): what that control shows is the page itself.
    const control = p.fact?.how === "control" ? wordsOf(p.fact.control) : [];
    const sameControl = control.length > 0 && wordsOf(o.scope).length > 0 && wordsOf(o.scope).every((w) => control.includes(w));
    // A scope named as a control ("only pears in the Active filter"): when that control is current, what it shows is
    // the page's list, found as with no scope; when it isn't, the scope is read as a section, as before (no such list: not measured).
    // Only for a list measured whole (count, quantified): a text or a value keeps its section.
    const scopeControl = o.scope && !sameControl && (o.kind === "count" || o.kind === "quantified") ? controlOn(o.scope) : undefined;
    const words = sameControl || scopeControl?.reached ? [] : wordsOf(o.scope);
    const base: OutcomeFacts = { ...(p.fact ? { place: p.fact } : {}), scope: words.length ? "found" : "none" };
    if (o.kind === "text") {
      const section = words.length ? sectionText(p.root, p.side, words) : undefined;
      if (words.length && section === undefined) return { ...base, scope: "missing" };
      const where = section ?? rootText(p.root, p.side);
      return { ...base, shows: has(where, o.target) && (!o.value || has(where, o.value)), exactShown: (o.exact ?? []).map((src) => new RegExp(src, "iu").test(norm(where))) };
    }
    if (o.kind === "value") return { ...base, ...valuesOf(p.root, p.side, o.target) };
    if (o.kind === "count" || o.kind === "quantified") {
      // Under a current control named as the scope, the page's side regions (a sidebar, its footer of filters) are taken out, as for a place.
      const l = listItems(p.root, p.side || Boolean(scopeControl?.reached), words, o.target);
      if (o.kind !== "count" || !l.items) return { ...base, scope: l.scope, ...(l.items ? { items: l.items } : {}) };
      // A count with no number: each item's own tick box, and the number shown beside the target's words
      // ("2 items left"; "1 item left" read too), so code can measure the counter against the list.
      const BOX = "input[type=checkbox], [role=checkbox], [role=switch]";
      const ticks = (l.els ?? []).map((el) => {
        const boxes = [...el.querySelectorAll(BOX)].filter((b) => visible(b));
        if (boxes.length !== 1) return "";
        const b = boxes[0]!;
        return (b instanceof HTMLInputElement ? b.checked : b.getAttribute("aria-checked") === "true") ? "checked" : "unchecked";
      });
      const shownCounts = o.side ? countersBy(p.root, p.side || Boolean(scopeControl?.reached), o.side, l.els ?? []) : countsBeside(p.root, p.side || Boolean(scopeControl?.reached), o.target);
      return { ...base, scope: l.scope, items: l.items, ticks, shownCounts };
    }
    if (o.kind === "state") return { ...base, states: statesOf(p.root, o.target) };
    return base;
  });
  const current = [...document.querySelectorAll(CONTROLS)].filter((el) => visible(el) && el.hasAttribute("aria-current") && !["false", ""].includes((el.getAttribute("aria-current") ?? "").toLowerCase())).map(nameOfControl);
  // The document's address as one hash (FNV): the same document read again, whatever its fragment.
  let doc = 2166136261;
  for (const ch of `${location.origin}${location.pathname}${location.search}`) doc = Math.imul(doc ^ ch.charCodeAt(0), 16777619);
  const seenAnchor = anchor ? { anchor: { fragment: anchor.fragment, words: anchor.words, ordinal: anchor.ordinal, count: anchor.count, isTitle: anchor.isTitle } } : {};
  return { outcomes, page: { title: keep(document.title), lang: LANG, sites: siteNames, siteWords, address: addressRaw, path: pathPart, current, ...seenAnchor, doc: (doc >>> 0).toString(36), hash: location.hash, ...(arg.lead ? { lead: true as const } : {}) } };
}

/** What anchorFacts reads names by: the region words, and the grammar and kind words a name leaves out. */
export const ANCHOR_ARG = { regionWords: REGION_WORDS, grammar: GRAMMAR_WORDS, kinds: [...KIND_WORDS, ...STRUCTURAL] };

/**
 * Runs in the page, self-contained: the section the address's #fragment points to, or undefined. pageFacts reads
 * it by the same steps (keep the two the same):
 * 0. a fragment that is no element's name is none: empty, an app route ("#/", "#!"), a query ("#a=b"), a text
 *    fragment ("#:~:");
 * 1. the element of that id (decoded), or an `a[name]` of it (never an input's or a meta's name);
 * 2. its heading: itself, the first heading inside it when its text starts with that heading's, or (an empty
 *    target) the heading right after it;
 * 3. the heading shown, outside hidden and inert subtrees, side regions and the page's banner, and labelling no
 *    side region;
 * 4. its section: the largest ancestor (never past main or body; an article ends it) holding no other heading as
 *    high, with text of its own besides the heading. A heading alone, or in a flat layout, has none;
 * 5. its place among the page's shown headings, and its name words in order.
 */
export function anchorFacts(arg: { regionWords: string[]; grammar?: string[]; kinds?: string[] }): { fragment: string; heading: string; words: string[]; ordinal: number; count: number; isTitle: boolean; shown: true } | undefined {
  const keep = (s: string | null | undefined) =>
    (s ?? "")
      .normalize("NFKC")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\s+/g, " ")
      .trim();
  const norm = (s: string | null | undefined) => keep(s).toLowerCase();
  const visible = (el: Element | null): boolean => {
    if (!el) return false;
    const c = el as Element & { checkVisibility?: (o?: Record<string, boolean>) => boolean };
    if (typeof c.checkVisibility === "function") return c.checkVisibility({ visibilityProperty: true });
    return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const text = (el: Element | null) => (el instanceof HTMLElement ? el.innerText : (el?.textContent ?? "")) || "";
  const SIDE = "aside, nav, footer, [role=complementary], [role=navigation], [role=contentinfo]";
  const HEAD = "h1, h2, h3, h4, h5, h6, [role=heading]";
  const levelOf = (h: Element) => (/^H([1-6])$/.exec(h.tagName) ? Number(h.tagName[1]) : Number(h.getAttribute("aria-level") ?? 2));
  const GR = new Set(arg.grammar ?? []);
  const KD = new Set(arg.kinds ?? []);
  const REGION = new Set(arg.regionWords);
  const rawWords = (s: string) => (norm(s).match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? []).map((w) => w.replace(/'s$/u, "").replace(/'/g, ""));
  const stem = (w: string) => {
    for (const suf of ["ations", "ation", "ings", "ing", "ed", "als", "al", "s"]) if (w.length - suf.length >= 3 && w.endsWith(suf) && !(suf === "s" && w.endsWith("ss"))) return w.slice(0, -suf.length);
    return w;
  };
  const nameWords = (s: string) => rawWords(s).filter((w) => !GR.has(w) && !KD.has(w) && !KD.has(stem(w))).map(stem);
  const labelsSide = (h: Element): boolean => {
    if (h.id && [...document.querySelectorAll(SIDE)].some((x) => (x.getAttribute("aria-labelledby") ?? "").split(/\s+/).includes(h.id))) return true;
    if (levelOf(h) < 2) return false;
    const next = h.nextElementSibling;
    if (!next || !next.matches(SIDE)) return false;
    return (norm(text(h)).match(/[\p{L}\p{N}]+/gu) ?? []).some((w) => REGION.has(w));
  };
  const IN_SECTION = "article, aside, main, nav, section, [role=article], [role=complementary], [role=main], [role=navigation], [role=region]";
  const pageBanner = (el: Element): Element | null => {
    const b = el.closest("[role=banner]");
    if (b) return b;
    for (let p: Element | null = el.closest("header"); p; p = p.parentElement?.closest("header") ?? null) if (!p.parentElement?.closest(IN_SECTION)) return p;
    return null;
  };
  const hash = location.hash;
  if (!hash || hash === "#" || hash.startsWith("#/") || hash.startsWith("#!") || hash.includes("=") || hash.startsWith("#:~:")) return undefined;
  let id = hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // A malformed escape: read as written.
  }
  const el = document.getElementById(id) ?? document.querySelector(`a[name="${CSS.escape(id)}"]`);
  if (!el) return undefined;
  const inner = el.matches(HEAD) ? undefined : el.querySelector(HEAD);
  const a = el.matches(HEAD) ? el : inner && norm(text(el)).startsWith(norm(text(inner))) && norm(text(inner)) ? inner : !norm(text(el)) && el.nextElementSibling?.matches(HEAD) ? el.nextElementSibling : undefined;
  if (!a || !visible(a) || a.closest("[aria-hidden=true], [inert]") || a.closest(SIDE) || labelsSide(a) || pageBanner(a)) return undefined;
  const lvl = levelOf(a);
  let r: Element = a;
  for (let p = r.parentElement; p && p !== document.body && !p.matches("main, [role=main]"); p = r.parentElement) {
    if ([...p.querySelectorAll(HEAD)].some((h) => h !== a && !a.contains(h) && levelOf(h) <= lvl)) break;
    r = p;
    if (r.matches("article, [role=article]")) break;
  }
  if (r === a || !norm(text(r).replace(text(a), " "))) return undefined;
  const heads = [...document.querySelectorAll(HEAD)].filter((h) => visible(h) && !h.closest("[aria-hidden=true], [inert]"));
  return { fragment: hash, heading: keep(text(a)), words: nameWords(text(a)), ordinal: heads.indexOf(a), count: heads.length, isTitle: a === [...document.querySelectorAll("h1")].find(visible), shown: true };
}

/** Lower case, one space, plain quotes: how the page's words are compared. */
export function normWords(s: string): string {
  return s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
}
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The needle as a whole word or phrase of the haystack ("pears" in "pears ×", never in "pearson"). */
export function hasWords(hay: string, needle: string): boolean {
  const n = normWords(needle);
  return Boolean(n) && new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(n)}($|[^\\p{L}\\p{N}])`, "u").test(normWords(hay));
}

/** An amount or a number on its own ("£20", "20.50", "1815", "45,17 €"). */
const AMOUNT = /^(\p{Sc})?\s?(\d[\d,]*(?:\.\d+)?)\s?(\p{Sc})?$/u;
/**
 * The value shows as a whole: an amount by its number and currency (£20 is £20.00, never £200 nor £20.50),
 * anything else as a whole word or phrase ("March 14, 1879"). Pure.
 */
export function hasValue(shown: string, want: string): boolean {
  const w = normWords(want);
  const a = AMOUNT.exec(w);
  if (a) {
    const cur = a[1] ?? a[3];
    const n = Number(a[2]!.replace(/,/g, ""));
    for (const m of normWords(shown).matchAll(/(\p{Sc})?\s?(\d[\d,]*(?:\.\d+)?)(?![\d])(?:\s?(\p{Sc}))?/gu)) {
      const c = m[1] ?? m[3];
      const before = normWords(shown).slice(0, m.index! + m[0].indexOf(m[2]!)).slice(-1);
      if (/[\p{L}\p{N}.]/u.test(before) && !m[1]) continue;
      if (Number(m[2]!.replace(/,/g, "")) === n && (!cur || !c || c === cur)) return true;
    }
    return false;
  }
  return Boolean(w) && new RegExp(`(?<![\\p{L}\\p{N}])${escRe(w)}(?![\\p{L}\\p{N}]|[.,]\\p{N})`, "u").test(normWords(shown));
}

/**
 * A value the goal says a label has ("the latest release is Python 2.7"), where the only passing checks that found the
 * value found it bare (their words have the value and none of the label's) and only as part of a longer value: the end
 * page never shows those words whole ("Python 2.7" only inside "Python 2.7.18", "£20" only inside "£20.50"). A text
 * check matches words anywhere, so it held on another, longer value, not on the goal's: the card's value outcome (for
 * the run to send to the judge or NOT SURE), or nothing. Only for a value outcome whose label isn't the value itself,
 * and never where a judged check looked. `shownWhole` says whether the end page shows the words as a whole value. Pure.
 */
export function bareValueClaim(card: Pick<GoalCard, "outcomes">, steps: readonly { verdict: string; check: { kind: string; text?: string; name?: string } }[], shownWhole: (words: string) => boolean): GoalOutcome | undefined {
  const passed = steps.filter((s) => s.verdict === "passed");
  if (passed.some((s) => s.check.kind === "judged")) return undefined;
  const words = (s: (typeof passed)[number]) => (s.check.kind === "text_visible" ? (s.check.text ?? "") : s.check.kind === "element_visible" || s.check.kind === "element_state" ? (s.check.name ?? "") : "");
  return card.outcomes.find((o) => {
    if (o.kind !== "value" || !o.value || !o.target || hasValue(o.target, o.value)) return false;
    // The label is the target's words before its verb: a card may read "the latest release is Python 2.7" as the target
    // "latest release is Python" and the value "2.7".
    const head = labelTarget(o.target).split(/\s+(?:is|are|was|were|shows?|says?|reads?|equals?|costs?)\s+/i)[0]!;
    const label = contentWords(head).filter((w) => !contentWords(o.value!).includes(w));
    if (!label.length) return false;
    const found = passed.filter((s) => hasValue(words(s), o.value!));
    const own = new Set(contentWords(passed.map(words).join(" ")));
    return found.length > 0 && !label.some((w) => own.has(w)) && found.every((s) => !shownWhole(words(s)));
  });
}

/** A zero amount ("£0.00", "0", "$0", "0,00 €"): the shape of a price or total the site never worked out. */
export const ZERO_AMOUNT = /^[^\p{L}\p{N}]{0,3}(?:[A-Z]{3}\s?)?0+(?:[.,]0+)?(?:\s?[A-Z]{3})?[^\p{L}\p{N}]{0,3}$/iu;
/** A zero money amount with words after it ("£0.00 incl. VAT", "0.00 USD per month"): a currency sign or code, or pence, then words. */
const ZERO_LEAD = /^[^\p{L}\p{N}]{0,3}(?:(?:\p{Sc}|[A-Z]{3})\s?0+(?:[.,]0+)?|0+[.,]00\s?(?:\p{Sc}|[A-Z]{3})?|0+\s?(?:\p{Sc}|[A-Z]{3}))(?![\p{N}.,])\s+\S/u;
/** A slot the site hasn't filled in yet, or says it can't: "Calculating…", "Loading", "TBC", "Pending", "N/A". */
const PLACEHOLDER = /^(?:loading|calculating|computing|updating|fetching|pending|processing|please wait|to be confirmed|to be calculated|tbc|tbd|tba|n\/a|not available|unavailable|coming soon)(?![\p{L}\p{N}])[\s.…!]*$/iu;

/** Why a value beside a label isn't a real one, or nothing: empty, never filled in, a placeholder, or a zero the goal didn't name. */
export function badValue(value: string, tokens: readonly string[]): string | undefined {
  const v = value.trim();
  if (!v || !/[\p{L}\p{N}]/u.test(v)) return "it is empty";
  const broken = brokenToken(value) ?? (/^(null|nil|none)$/i.test(v) ? v : undefined);
  if (broken) return `it shows "${broken}", a value the site never filled in`;
  const named = tokens.some((t) => normWords(t).replace(/\s/g, "") === normWords(v).replace(/\s/g, ""));
  if (PLACEHOLDER.test(v) && !named) return `it is "${v}", a placeholder, not a value`;
  if ((ZERO_AMOUNT.test(v) && !named) || (ZERO_LEAD.test(v) && !tokens.some((t) => hasValue(v, t) && ZERO_AMOUNT.test(t.trim())))) return `it is "${v}", a zero the goal didn't name`;
  return undefined;
}

const quote = (s: string) => `"${s.length > 60 ? `${s.slice(0, 59)}…` : s}"`;
const named = (o: GoalOutcome) => `${o.target ? quote(o.target) : "the outcome"}${o.scope ? ` in ${quote(o.scope)}` : ""}${o.place ? ` on the ${quote(o.place)} page` : ""}`;
/** A label's leading grammar words left out ("the Total" is the label "Total"). */
const LEAD = new RegExp(`^(?:(?:${["the", "a", "an", "its", "their", "his", "her", "your", "my", "our"].join("|")})\\s+)+`, "i");
const labelTarget = (t: string) => t.replace(LEAD, "") || t;
const contentWords = (s: string) => (normWords(s).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !GRAMMAR_WORDS.includes(w));
const QUANT_TOKEN = /^(?:every|all|each|only|no|none|exactly|at\s+least)$/i;
/** The words the goal gave exactly (its quotes, amounts and numbers) that the outcome names: what a page can plainly contradict. */
export function exactTokens(o: GoalOutcome, tokens: readonly string[]): string[] {
  const named = `${o.target} ${o.value ?? ""}`;
  return [...new Set(tokens.filter((t) => t.trim() && !QUANT_TOKEN.test(t.trim()) && hasWords(named, t)))];
}
// ---- Names, as the page reads them (pageFacts keeps its own copy: it runs in the browser).
const nameRaw = (s: string) => (normWords(s).match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? []).map((w) => w.replace(/'s$/u, "").replace(/'/g, ""));
const nameStem = (w: string) => {
  for (const suf of ["ations", "ation", "ings", "ing", "ed", "als", "al", "s"]) if (w.length - suf.length >= 3 && w.endsWith(suf) && !(suf === "s" && w.endsWith("ss"))) return w.slice(0, -suf.length);
  return w;
};
const KIND_SET = new Set([...KIND_WORDS, ...STRUCTURAL]);
const nameWordsOf = (s: string) => nameRaw(s).filter((w) => !GRAMMAR_WORDS.includes(w) && !KIND_SET.has(w) && !KIND_SET.has(nameStem(w))).map(nameStem);
export type NameMatch = "exact" | "contains" | "compound" | "sibling" | undefined;
/**
 * How a heading or title names the place (pure; the same rule pageFacts reads by): "exact" or "contains" (all its
 * distinctive words, "Renew or replace your adult passport" for "adult passport renewal page"), or another item:
 * "compound" (the place and then up to two more name words, "Blue kettle descaler" for "Blue kettle") or "sibling"
 * (a short name sharing a word and differing in another, "Red mug" for "Blue mug"). Parts between separators
 * ("json — JSON encoder and decoder") are read one by one, the best one counting. `siteWords` (PlaceFact.siteWords):
 * a sibling must share a place word that isn't the site's own name ("Willkommen bei Wikipedia" is no sibling of
 * "German Wikipedia" on wikipedia.org); never used for "exact", "contains" or "compound".
 */
export function nameMatch(shown: string, place: string, siteWords: readonly string[] = []): NameMatch {
  const want = nameWordsOf(place);
  if (!want.length) return undefined;
  const RANK: Record<string, number> = { exact: 4, contains: 3, compound: 2, sibling: 1 };
  const parts = shown.split(/\s+[-–—|·:]\s+|[|·—–:()[\]]/u).map((x) => x.trim()).filter(Boolean);
  let best: NameMatch;
  for (const seg of parts.length ? parts : [shown]) {
    const got = nameWordsOf(seg);
    if (!got.length) continue;
    const set = new Set(got);
    const shared = want.filter((w) => set.has(w)).length;
    let m: NameMatch;
    if (shared === want.length) {
      const extra = got.slice(want.length);
      m = got.every((w) => want.includes(w)) ? "exact" : !nameRaw(seg).some((w) => GRAMMAR_WORDS.includes(w)) && want.every((w, i) => got[i] === w) && extra.length <= 2 && extra.every((w) => /^\p{L}{3,}$/u.test(w)) ? "compound" : "contains";
    } else if (shared > 0 && shared * 3 >= want.length && want.length - shared <= 2 && got.length <= 6 && got.some((w) => !want.includes(w)) && want.some((w) => set.has(w) && !siteWords.includes(w))) m = "sibling";
    if (m && (!best || RANK[m]! > RANK[best]!)) best = m;
  }
  return best;
}
/**
 * Whether the one main heading, read as a sibling of the place, and the selected tab of a tablist name the place
 * between them ("UK bank holidays" with its "England and Wales" tab selected names "England and Wales holidays").
 * The tab's words are all place words, it adds one the heading lacks, it doesn't name the whole place by itself
 * (a heading for another item over a tab for this one is a contradiction), the two together give every place word,
 * the heading has no number of its own (another release, another year), and it is no swap ("Red mug" with a "Blue
 * mug" tab). Pure; pageFacts reads the page by the same rule (its tabIn), and then reads only that tab's panel.
 */
export function tabSplit(heading: string, tab: string, place: string): boolean {
  const want = nameWordsOf(place);
  if (!want.length || nameMatch(heading, place) !== "sibling") return false;
  const hw = nameWordsOf(heading);
  if (hw.some((w) => !want.includes(w) && /\p{N}/u.test(w))) return false;
  const pw = nameWordsOf(tab);
  if (!pw.length || !pw.every((w) => want.includes(w)) || want.every((w) => pw.includes(w)) || !pw.some((w) => !hw.includes(w)) || !want.every((w) => hw.includes(w) || pw.includes(w))) return false;
  const swapped = pw.some((w, j) => {
    if (hw.includes(w) || !want.includes(w)) return false;
    for (const [n, side] of [[pw[j - 1], 1], [pw[j + 1], -1]] as const) {
      const k = n === undefined ? -1 : hw.indexOf(n);
      const there = k < 0 ? undefined : hw[k + side];
      if (there !== undefined && !want.includes(there) && !pw.includes(there)) return true;
    }
    return false;
  });
  return !swapped;
}
/**
 * Whether a main heading that reads as a sibling of the place only splits its name with the title: the
 * heading names part of it, and one part of the title that isn't the site's own name (its host, og:site_name)
 * names the rest. The title part must share a word with the heading (the same item), add no word of its own
 * outside the place's and the heading's, and not name the whole place by itself (a heading for another item
 * under a title for this one is a contradiction, not a split). "Download the latest version for macOS" under
 * "Download Snake | Snake.test" names "download page for the latest Snake"; "Red mug" under "Red mug | Blue
 * Shop" never names "Blue mug". Pure; pageFacts reads the page by the same rule (its splitIn).
 */
export function splitName(heading: string, title: string, place: string, sites: readonly string[]): boolean {
  const want = nameWordsOf(place);
  if (!want.length || nameMatch(heading, place) !== "sibling") return false;
  const isSite = (part: string) => siteNamePart(part, sites);
  const hw = nameWordsOf(heading);
  // A number of the heading's own (outside the place) names one item of many: another release, another size.
  if (hw.some((w) => !want.includes(w) && /\p{N}/u.test(w))) return false;
  /** The title part gives a place word the heading lacks next to a shared word, and the heading has its own word there: a swap, another item. */
  const swapped = (pw: string[]) =>
    pw.some((w, j) => {
      if (hw.includes(w) || !want.includes(w)) return false;
      for (const [n, side] of [[pw[j - 1], 1], [pw[j + 1], -1]] as const) {
        const k = n === undefined ? -1 : hw.indexOf(n);
        const there = k < 0 ? undefined : hw[k + side];
        if (there !== undefined && !want.includes(there) && !pw.includes(there)) return true;
      }
      return false;
    });
  const parts = title.split(/\s+[-–—|·:]\s+|[|·—–:()[\]]/u).map((x) => x.trim()).filter(Boolean);
  return (parts.length ? parts : [title]).some((part) => {
    if (isSite(part)) return false;
    const pw = nameWordsOf(part);
    return pw.length > 0 && pw.some((w) => hw.includes(w)) && pw.every((w) => want.includes(w) || hw.includes(w)) && !want.every((w) => pw.includes(w)) && want.every((w) => hw.includes(w) || pw.includes(w)) && !swapped(pw);
  });
}
/** Whether a name (a title part, a heading) is only the site's own name: its host or og:site_name, squashed, holds it ("Quotes to Scrape" on quotes.toscrape.com). Pure. */
function siteNamePart(part: string, sites: readonly string[]): boolean {
  const squash = (s: string) => normWords(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const c = squash(part);
  return c.length > 0 && sites.map(squash).some((s) => s.length >= 3 && s.includes(c));
}
/**
 * Words that say a page isn't there or holds nothing ("Page not found", "No quotes tagged love", "Page missing",
 * "Oops", "This tag no longer exists", "Unknown tag", "Link expired"): such a heading or title never names an item.
 * Read stemmed (leadHolds): "removal", "removed" and "removes" alike.
 */
export const LEAD_NEGATIONS = ["no", "not", "none", "nothing", "without", "isnt", "doesnt", "cant", "cannot", "couldnt", "404", "410", "missing", "unavailable", "removed", "removal", "deleted", "error", "oops", "gone", "unknown", "invalid", "expired", "archived", "deprecated"];
/** One part of a lead (leadHolds): a part of the leading heading or of the title, its name words and how it names the place (nameMatch). */
export type LeadPart = { words: string[]; match?: NameMatch };
/**
 * leadName's rule over words already read. Self-contained: leadName runs it in Node and pageFacts' leadIn in the
 * page (readCardFacts puts its source in front of pageFacts), so the two copies apply one rule. `raw`: every word of
 * the headings and the title as written; `heading`, `want`: the site-name heading's and the place's name words;
 * `item`, `title`: the leading heading's parts and the title's parts that aren't the site's name. Never when a word
 * says the page isn't there (`negations`, compared stemmed: plural, -ed, -al, -ing, a last "e"); when a heading or
 * the title has a number of its own; when a part reads as another item (a compound, a sibling) or adds a name word
 * the place and the site's name don't give (a title part may also take the leading heading's). Every place word
 * shows across the three (a doubled last letter alike: "tagged", "tag"), and the leading heading gives one the
 * site's name lacks.
 */
export function leadHolds(a: { raw: string[]; want: string[]; heading: string[]; item: LeadPart[]; title: LeadPart[]; negations: readonly string[] }): boolean {
  const stem = (w: string) => {
    let s = w;
    for (const suf of ["ations", "ation", "ings", "ing", "ed", "als", "al", "s"])
      if (s.length - suf.length >= 3 && s.endsWith(suf) && !(suf === "s" && s.endsWith("ss"))) {
        s = s.slice(0, -suf.length);
        break;
      }
    return s.length >= 5 && s.endsWith("e") ? s.slice(0, -1) : s;
  };
  const neg = new Set(a.negations.map(stem));
  if (a.raw.some((w) => neg.has(stem(w)))) return false;
  const same = (x: string, y: string) => x === y || (x.length === y.length + 1 && x.startsWith(y) && x.at(-1) === x.at(-2)) || (y.length === x.length + 1 && y.startsWith(x) && y.at(-1) === y.at(-2));
  const iw = a.item.flatMap((p) => p.words);
  const tw = a.title.flatMap((p) => p.words);
  if (!iw.length) return false;
  // A number of their own (outside the place's) in a heading or the title: another release, another version.
  if ([...a.heading, ...iw, ...tw].some((w) => /\p{N}/u.test(w) && !a.want.includes(w))) return false;
  // A part naming another item, or a name word neither the place nor a heading gives: another tag, another package.
  const other = (parts: LeadPart[], given: string[]) => parts.some((p) => p.match === "compound" || p.match === "sibling" || p.words.some((w) => !given.some((g) => same(w, g))));
  if (other(a.item, [...a.want, ...a.heading]) || other(a.title, [...a.want, ...iw, ...a.heading])) return false;
  const pool = [...a.heading, ...iw, ...tw];
  return a.want.every((w) => pool.some((p) => same(w, p))) && a.want.some((w) => iw.some((p) => same(w, p)) && !a.heading.some((p) => same(w, p)));
}
/** A name's parts between separators, as nameMatch splits them ("Viewing tag: kindness" is "Viewing tag" and "kindness"). */
const leadParts = (s: string) => s.split(/\s+[-–—|·:]\s+|[|·—–:()[\]]/u).map((x) => x.trim()).filter(Boolean);
/**
 * Whether the page names the place across its title, its main heading and its leading heading, when the one main
 * heading is only the site's own name and reads as a sibling of the place by a word the two share ("Quotes to
 * Scrape" for "quotes tagged love" on quotes.toscrape.com): the site's name says nothing about which item the page
 * is, so the leading heading (the main item's own heading, PlaceFact.item) and the title's parts that aren't the
 * site's name are read with it, by leadHolds. The leading heading as a whole names no other item (nameMatch with the
 * site's words). A main heading that names anything but the site is read as before (another item). Only a guide's
 * run reads it (pageFacts' `lead`, PageSeen.lead); a test run reads the page as before. Pure; pageFacts reads the
 * page by the same rule (its leadIn).
 */
export function leadName(heading: string, item: string, title: string, place: string, sites: readonly string[], siteWords: readonly string[] = []): boolean {
  const want = nameWordsOf(place);
  if (want.length < 2 || !item.trim() || nameMatch(heading, place) !== "sibling" || !siteNamePart(heading, sites)) return false;
  const im = nameMatch(item, place, siteWords);
  if (im === "compound" || im === "sibling") return false;
  const part = (x: string): LeadPart => ({ words: nameWordsOf(x), match: nameMatch(x, place, siteWords) });
  return leadHolds({
    raw: [heading, item, title].flatMap(nameRaw),
    want,
    heading: nameWordsOf(heading),
    item: leadParts(item).map(part),
    title: leadParts(title).filter((x) => !siteNamePart(x, sites)).map(part),
    negations: LEAD_NEGATIONS,
  });
}
/** A place not found: the name the page's main heading (or, under a site-name heading, the main item's own heading) shows for another item, or nothing (not known). Pure. */
export function otherItem(place: string, p: PlaceFact): string | undefined {
  if (p.found) return undefined;
  if (p.other) return p.other;
  const contrary = (m: NameMatch) => m === "compound" || m === "sibling";
  const h1s = p.h1s ?? (p.heading ? [p.heading] : []);
  const byH1 = h1s.map((h) => ({ h, m: nameMatch(h, place) }));
  if (byH1.some((x) => x.m)) return byH1.find((x) => contrary(x.m))?.h;
  // The title only ever confirms a place: its other parts are often the site's name ("Books to Scrape").
  // The item's heading must share a place word that isn't the site's own name: every page of the site shares that.
  if (p.item && contrary(nameMatch(p.item, place, p.siteWords))) return p.item;
  return undefined;
}

/**
 * How the page may write a word the goal gave exactly, as a regular expression's source over the page's
 * lower-cased text: an amount by its number (£20 is "£20" or "£20.00", never "£200" nor "£20.50"), anything else
 * as a whole word or phrase. Pure.
 */
export function exactRe(token: string): string {
  const w = normWords(token);
  const a = AMOUNT.exec(w);
  const tail = "(?![\\p{L}\\p{N}]|[.,]\\p{N})";
  if (a && (a[1] || a[3] || /[.,]/.test(a[2]!))) {
    const [int, dec] = a[2]!.split(".");
    const num = `${escRe(int!)}${dec && !/^0+$/.test(dec) ? `\\.${escRe(dec)}` : "(?:[.,]0{1,2})?"}`;
    const cur = a[1] ?? a[3];
    return `(?<![\\p{L}\\p{N}.,])${cur ? `(?:${escRe(cur)}\\s?${num}|${num}\\s?${escRe(cur)})` : num}${tail}`;
  }
  return `(?<![\\p{L}\\p{N}])${escRe(w)}${tail}`;
}
/** A verb that joins an item to what it must show ("is", "are marked", "shows"): the card's target is a clause. */
const CLAUSE = /\s(?:is|are|was|were|has|have|shows?|says?|lists?|includes?|offers?|contains?)\s/i;
/** A quantified clause's predicate: the words after its last joining verb ("release listed is marked longterm" is "longterm"); else the target. Pure. */
export function predicateOf(target: string): string {
  const m = /^(.*\s)?(?:is|are|was|were)\s+(?:(?:marked|labelled|labeled|shown|set|tagged|flagged)\s+(?:as\s+)?|by\s+)?(.+)$/i.exec(target.trim());
  const rest = m?.[2]?.trim();
  return rest && !CLAUSE.test(` ${rest} `) ? rest : target;
}
/** The goal's claim part: what follows its first check word ("… and check it says "Deleted""), or the whole goal when it has none. */
const CLAIM_LEAD = /\b(?:check|verify|confirm|ensure|make\s+sure|see\s+(?:that|whether|if)|expect|assert)\b/i;
/** A verb that names a control to press or a thing to open or remove, then (within three words) its name. */
const CONTROL_VERB = String.raw`\b(?:press|click|tap|open|go\s+to|visit|select|choose|delete|remove)\s+(?:on\s+)?(?:[\p{L}\p{N}'’]+\s+){0,3}["“‘']?`;
/**
 * A text outcome that is only the name of what the goal presses, opens or removes ("Press "Load forecast"", "Open the
 * "Blue mug" page", "Delete the draft "Old draft""): its words come right after such a verb before the goal's claim,
 * and never in the claim. It's how to act, not what to check ("Add a note "Pack lunch" … check it is listed" is the outcome).
 */
function doingName(goal: string, o: GoalOutcome, tokens: readonly string[]): boolean {
  if (o.kind !== "text") return false;
  const at = goal.search(CLAIM_LEAD);
  if (at <= 0) return false;
  const exact = exactTokens(o, tokens);
  const doing = goal.slice(0, at);
  return exact.length > 0 && exact.every((t) => new RegExp(`${CONTROL_VERB}${escRe(t)}`, "iu").test(doing) && !hasWords(goal.slice(at), t));
}
/** A target that is only the generic item nouns ("results", "items") or the words of its own scope ("orders" in the orders list): it names every item, not what an item shows. */
function genericTarget(o: GoalOutcome): boolean {
  if (ITEM_NOUN.test(normWords(o.target))) return true;
  const scopeWords = new Set(contentWords(o.scope ?? "").map((w) => w.replace(/s$/, "")));
  const words = contentWords(o.target);
  return words.length > 0 && words.every((w) => ITEM_NOUNS.includes(w) || scopeWords.has(w.replace(/s$/, "")));
}
/**
 * "At least one release with a version number": a lower bound of one on a described item, which says only that
 * such an item is there. Never for the generic nouns ("at least one result", "at least 1 item in the cart"): an
 * empty search or a cart not found must be measured, since a "No results" page has no list and a step's own text
 * check for "result" could match it.
 */
const existenceClaim = (o: GoalOutcome) => o.quantifier === "at least" && o.count === 1 && !genericTarget(o);

/**
 * "At least N" against the list found: held when N or more items match (every item, for the generic item nouns
 * "items", "results"; else those that show the target's words); an empty list is contrary. Too few is contrary only
 * for the generic nouns: the card's own words ("releases with a version number") may describe items, not quote them.
 */
function atLeastState(o: GoalOutcome, items: string[], has: string[], goal: string | undefined): OutcomeState {
  if (o.count === undefined || o.count < 1) return { held: undefined, why: "the card names no number for its lower bound" };
  if (!items.length) return { held: false, why: `the list${o.scope ? ` ${quote(o.scope)}` : ""} has no items` };
  const generic = genericTarget(o);
  // "Rated at least 4 stars", "at least 8 characters": a bound on a value, which a card may misread as a count of
  // items. Items that merely mention the word ("4 stars" review rows) never prove it: past one, a described target is
  // left not known, which the gate keeps strict.
  if (!generic && o.count >= 2) return { held: undefined, why: `the card's ${quote(o.target)} may be a value's lower bound, not how many items show it` };
  // A found list where no item shows the described target stays not known, never contrary: the card's words may
  // describe the items ("releases with a version number" for "v1.49.0") rather than quote them.
  const matching = generic && has.length === 0 ? items : has;
  if (matching.length >= o.count) return { held: true, why: matching === items ? `the list shows ${items.length} items, at least ${o.count} as the goal says` : `${has.length} of the ${items.length} items show ${quote(o.target)}, at least ${o.count} as the goal says` };
  if (generic) return { held: false, why: `the list shows ${items.length} item${items.length === 1 ? "" : "s"}, fewer than ${o.count}` };
  if (has.length === 0 && !(goal && hasWords(goal, o.target))) return { held: undefined, why: `no item shows ${quote(o.target)}, the card's own words for what to count` };
  return { held: undefined, why: `${has.length} of the ${items.length} items show ${quote(o.target)}, and the card's words may describe the items rather than quote them` };
}

/** A bound on a number as a card writes it ("at least 20", "under £5", "no more than 3"), and the bound's number. */
const BOUND_VALUE = /^(at\s+least|no\s+less\s+than|not\s+less\s+than|minimum(?:\s+of)?|min\.?|over|more\s+than|above|at\s+most|no\s+more\s+than|not\s+more\s+than|maximum(?:\s+of)?|max\.?|up\s+to|under|less\s+than|below)\s+(\p{Sc})?\s?(\d+(?:[.,]\d+)*)\s?(\p{Sc})?$/u;
/** A written number's value: "1,200" is 1200, "12.50" 12.5, "12,5" 12.5. */
const writtenNumber = (s: string) => Number(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) ? s.replace(/,/g, "") : s.replace(",", "."));
/** A number an item shows, and the currency sign beside it, if any. */
const ITEM_NUMBER = /(\p{Sc})?\s?(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d{3})*(?:\.\d+)?)(?![\p{L}\p{N}]|[.,]\d)\s?(\p{Sc})?/gu;

/**
 * A quantified outcome with a value: a bound every item's number must keep ("every course costs at least 20"). Each
 * item must show exactly one number (with the bound's currency sign, when it has one): held when every item's number
 * keeps the bound; contrary when one item's only number breaks it; else not known (an item with no number, or more
 * than one, may hold the value elsewhere or another number). A value that is no bound can't be read per item: not
 * known, never held. Pure.
 */
function itemBoundState(o: GoalOutcome, q: string | undefined, items: string[]): OutcomeState {
  const b = BOUND_VALUE.exec(normWords(o.value ?? ""));
  if (!b || (q !== "every" && q !== "all" && q !== "each")) return { held: undefined, why: `the card's value ${quote(o.value ?? "")} for ${q ?? "every"} item can't be read item by item` };
  if (!items.length) return { held: false, why: `the list${o.scope ? ` ${quote(o.scope)}` : ""} has no items` };
  const sign = b[2] ?? b[4];
  const bound = writtenNumber(b[3]!);
  const op = b[1]!.replace(/\s+/g, " ").replace(/\.$/, "");
  const keeps = (n: number) =>
    /^(?:at least|no less than|not less than|minimum|minimum of|min)$/.test(op) ? n >= bound : /^(?:over|more than|above)$/.test(op) ? n > bound : /^(?:under|less than|below)$/.test(op) ? n < bound : n <= bound;
  let unread = 0;
  for (const item of items) {
    const nums = [...normWords(item).matchAll(ITEM_NUMBER)].filter((m) => !sign || (m[1] ?? m[3]) === sign);
    if (nums.length !== 1) {
      unread++;
      continue;
    }
    const n = writtenNumber(nums[0]![2]!);
    if (!keeps(n)) return { held: false, why: `${quote(item)} shows ${nums[0]![0].trim()}, not ${o.value}` };
  }
  if (unread) return { held: undefined, why: `${unread} of the ${items.length} items don't show exactly one number to hold to ${quote(o.value ?? "")}` };
  return { held: true, why: `every one of the ${items.length} items shows a number ${o.value}` };
}

/** A state as the page shows it, from the card's word for it ("on" is checked, "open" expanded). */
const STATE_WORD: Record<string, string> = { on: "checked", off: "unchecked", ticked: "checked", unticked: "unchecked", open: "expanded", opened: "expanded", closed: "collapsed" };

/**
 * One outcome judged by code on what the page showed. Pure. `reachOnly`: the goal asks nothing but to reach a
 * place (run.ts reachWordingPlaces), so its reach may stand on a heading + title split (PlaceFact.split), held
 * but not measured (too loose to stand in for a judge). Without it a split is ignored: the sibling heading is
 * another item, as ever.
 */
export function outcomeState(o: GoalOutcome, f: OutcomeFacts | undefined, card: Pick<GoalCard, "tokens"> & { goal?: string; actions?: readonly string[] }, extra: { downloaded?: boolean; reachOnly?: boolean; /** The end page is the start page's own document (PageSeen.doc): inPagePlace may then lift a place's contrary. */ stayed?: boolean } = {}): OutcomeState {
  const s = outcomeOn(o, f, card, extra);
  // A place found only by a selected tab named like it (PlaceFact.tabOnly): held, never measured.
  if (s.held === true && o.kind !== "reach" && o.place && f?.place?.found && f.place.tabOnly) return { ...s, measured: false, why: `${s.why} (its place, ${quote(o.place)}, found only by the selected ${quote(f.place.tab ?? o.place)} tab, no heading naming it)` };
  return s;
}

/**
 * PlaceFact.foreign's evidence: whether a heading that reads as another item may be the place's own name, translated.
 * Only a sibling (never a compound: the place's words and more is never a translation), on a page in another
 * language than the goal, whose address's last path part holds every place word and none of the heading's own
 * extra words ("History_of_Berlin" under "Geschichte Berlins"; never "galaxy-s24-ultra" under "Galaxy S24 Ultra").
 * Pure.
 */
export function translatedOther(place: string, other: string, p: PlaceFact): boolean {
  if (!p.foreign || !p.path) return false;
  if (nameMatch(other, place, other === p.item ? (p.siteWords ?? []) : []) !== "sibling") return false;
  const want = nameWordsOf(place);
  const path = new Set(nameRaw(p.path.replace(/[^\p{L}\p{N}]+/gu, " ")).map(nameStem));
  if (!want.length || !want.every((w) => path.has(w))) return false;
  const extras = nameWordsOf(other).filter((w) => !want.includes(w));
  return extras.length > 0 && !extras.some((w) => path.has(w));
}

/**
 * A value outcome whose place may be a row of the table its scope names, not a page: it has a scope and a place, and
 * neither the card's actions nor the goal open that place ("check the releases table says Node.js v22 is codenamed
 * Jod", never "open the Polo page and check its price in the details table"). Pure.
 */
export function rowKeyed(o: Pick<GoalOutcome, "kind" | "scope" | "place">, card: Pick<GoalCard, "actions"> & { goal?: string }): boolean {
  if (o.kind !== "value" || !o.scope?.trim() || !o.place?.trim()) return false;
  const want = contentWords(o.place);
  if (!want.length) return false;
  const opens = (s: string) => {
    const said = contentWords(s);
    return want.every((w) => said.includes(w));
  };
  // An action that names the place opens it; so does a goal clause that opens, visits or goes to it.
  if (card.actions.some(opens)) return false;
  const goal = card.goal ?? "";
  return !(goal.match(/\b(?:open|opens|opening|visit|go\s+to|navigate\s+to|view|click|tap|press|choose|select|pick|follow)\b[^.;!?]*/giu) ?? []).some((m) => opens(m.split(/\b(?:and|then|check|verify|confirm|make\s+sure|ensure|see)\b/i)[0]!));
}

/**
 * Verbs that only open or close something inside the page in front, never go to another page (inPagePlace). Select,
 * show, reveal, scroll and hover are left out: on a shop or a plan list they often lead to the item's own page.
 */
const IN_PAGE_LEAD = /^(?:expand|expands|expanded|expanding|collapse|collapses|collapsed|collapsing|toggle|toggles|toggled|toggling|tick|ticks|ticked|ticking|untick|unticks|unticked|unticking)\b/iu;
/** Words that go to another page or view (inPagePlace). */
const NAVIGATES = /\b(?:open|opens|opened|opening|visit|visits|visiting|go(?:es)?\s+to|went\s+to|navigate|navigates|navigating|view|views|viewing|follow|follows|following|select|selects|selected|selecting|choose|chooses|chose|pick|picks|picked)\b/iu;
/** A place whose own words say it is a page or a view ("Pricing page", "Settings screen"): never an item in the page. */
const PAGE_WORDS = /\b(?:page|pages|screen|screens|view|views)\b/iu;

/**
 * The outcome's place is an item inside the page the goal acts on, never a page of its own: it has no scope, its own
 * words don't call it a page ("the Pricing page"), and every card action or goal clause that names it leads with a
 * verb that only opens or closes something in the page (expand the first question, tick the box), none going
 * anywhere (open, visit, go to, navigate, view, follow, select, choose) and none saying "on the … page". "Expand the
 * first question" is one; "open the Polo page", "select the Pro plan" and "go to Settings and tick X" (Settings) are
 * not. Then a page heading naming another item is no contrary, and only when the run is measured never to have left
 * the start document (outcomeOn's `stayed`). Pure.
 */
export function inPagePlace(o: Pick<GoalOutcome, "scope" | "place">, card: { actions?: readonly string[]; goal?: string }): boolean {
  if (o.scope?.trim() || !o.place?.trim() || PAGE_WORDS.test(o.place)) return false;
  const want = contentWords(o.place);
  if (!want.length) return false;
  const names = (s: string) => {
    const said = contentWords(s);
    return want.every((w) => said.includes(w));
  };
  const clauses = [...(card.actions ?? []), ...(card.goal ?? "").split(/[.;!?,]|\b(?:and|then)\b/iu)].map((c) => c.trim().replace(/^(?:first|now|please)\s+/iu, "")).filter((c) => c && names(c));
  const onAPage = /\b(?:on|in|at)\s+(?:the|its|their|this|that|a|an)?\s*[^.;!?,]{0,40}?\b(?:page|screen|view)\b/iu;
  return clauses.length > 0 && clauses.every((c) => IN_PAGE_LEAD.test(c) && !NAVIGATES.test(c) && !onAPage.test(c));
}

/**
 * The value shows the same number as the one wanted, its unit written another way: "299 792 458 m s-1" for "299 792 458
 * metres per second", "5 km/h" for "5 kilometres per hour", or no unit at all. Another way means an abbreviation of
 * the same words (abbreviates). "2 months" is never "2 years", nor "5 km" "5 miles", "5 min" "5 months" or "5 m"
 * "5 miles": those stay contrary. Only a value that is a
 * number then words (never money: a number shown after a currency sign is no match; never a date led by words); digit groups may be split by spaces, commas or thin
 * spaces. Pure.
 */
export function sameNumberOtherUnit(shown: string, want: string): boolean {
  const w = /^\s*(\d[\d\s,.]*\d|\d)\s*(\p{L}[^]*)$/u.exec(normWords(want));
  if (!w) return false;
  const num = (s: string) => s.replace(/[\s,]/g, "");
  const unitWords = (s: string) => s.split(/[\s/·*]+/).map((t) => t.replace(/[^\p{L}]/gu, "")).filter(Boolean);
  const wanted = num(w[1]!);
  const wantUnit = unitWords(w[2]!);
  const shownText = normWords(shown);
  for (const m of shownText.matchAll(/(?<![\p{L}\p{N}.,])(?:\d[\d\s,.]*\d|\d)(?![\p{N}])/gu)) {
    const n = m[0].replace(/[\s.,]+$/, "");
    // An amount ("£20") is money, never a number with a unit spelt another way.
    if (num(n) !== wanted || /\p{Sc}\s?$/u.test(shownText.slice(0, m.index!))) continue;
    const tail = /^[^\d;|]{0,24}/u.exec(shownText.slice(m.index! + n.length))![0].trim();
    const shownUnit = unitWords(tail).slice(0, wantUnit.length + 1);
    if (!shownUnit.length) return true;
    if (shownUnit.join(" ") === wantUnit.join(" ") || abbreviates(shownUnit, wantUnit) || abbreviates(wantUnit, shownUnit)) return true;
  }
  return false;
}

/** Whether `short` is `long` with letters left out, its first letter kept ("hrs" of "hours", "km" of "kilometres"). */
const shortensWord = (short: string, long: string) => {
  if (long.length < 4 || short[0] !== long[0]) return false;
  let at = 0;
  for (const ch of long) if (ch === short[at]) at++;
  return at === short.length;
};

/**
 * Whether the unit parts `short` abbreviate the unit words `long`: the initials of its words ("mph" for "miles per
 * hour"), or each part (three letters or fewer) a shortened word of it ("km/h", "hrs"). One letter alone abbreviates
 * nothing ("m" may be metres, miles, months or minutes); inside a unit of two parts or more it may ("m s-1"). Pure.
 */
function abbreviates(short: string[], long: string[]): boolean {
  const parts = short.map((t) => t.toLowerCase());
  const words = long.map((l) => l.toLowerCase());
  if (!parts.length || parts.some((t) => t.length > 3)) return false;
  if (parts.length === 1 && words.length >= 2 && parts[0] === words.map((w) => w[0]).join("")) return true;
  if (parts.length === 1 && parts[0]!.length === 1) return false;
  return parts.every((t) => words.some((l) => (t.length === 1 ? l.length >= 4 && l[0] === t : shortensWord(t, l))));
}

/**
 * A value read from its place's row (OutcomeFacts.row): held when that row's cell under the target's column shows the
 * value; contrary when it shows another and the goal wrote the value (its token, a number, or its own words: a
 * row read by key and column leaves no doubt which value is the goal's). Pure.
 */
function rowState(o: GoalOutcome, row: NonNullable<OutcomeFacts["row"]>, card: Pick<GoalCard, "tokens"> & { goal?: string; actions?: readonly string[] }): OutcomeState {
  const where = `the ${quote(row.key)} row`;
  const v = row.values[0];
  if (v === undefined) return { held: undefined, why: `${where} has no column headed ${quote(o.target)}, so its value couldn't be read` };
  const bad = badValue(v, card.tokens);
  if (!o.value) return bad ? { held: false, why: `${quote(o.target)} in ${where} ${bad}` } : { held: true, why: `${quote(o.target)} in ${where} shows ${quote(v)}` };
  if (hasValue(v, o.value) && !bad) return { held: true, why: `${quote(o.target)} in ${where} shows ${quote(v)}` };
  if (bad) return { held: false, why: `${quote(o.target)} in ${where}: ${bad}` };
  if (sameNumberOtherUnit(v, o.value)) return { held: undefined, why: `${quote(o.target)} in ${where} shows ${quote(v)}: the same number as ${quote(o.value)}, with its unit written another way` };
  const goalWrote = /\p{N}/u.test(o.value) || exactTokens({ ...o, target: "" }, card.tokens).length > 0 || Boolean(card.goal && hasWords(card.goal, o.value));
  if (goalWrote) return { held: false, why: `${quote(o.target)} in ${where} shows ${quote(v)}, not ${quote(o.value)}` };
  return { held: undefined, why: `${quote(o.target)} in ${where} shows ${quote(v)}, and ${quote(o.value)} is the card's own wording, not a value the goal gave` };
}

function outcomeOn(o: GoalOutcome, f: OutcomeFacts | undefined, card: Pick<GoalCard, "tokens"> & { goal?: string; actions?: readonly string[] }, extra: { downloaded?: boolean; reachOnly?: boolean; /** The end page is the start page's own document (PageSeen.doc): inPagePlace may then lift a place's contrary. */ stayed?: boolean }): OutcomeState {
  if (o.kind === "download") return extra.downloaded ? { held: true, why: "a file was downloaded and its check held" } : { held: false, why: "the goal asks for a file, and no step's check measured a downloaded file" };
  if (!f) return { held: undefined, why: "the page couldn't be read" };
  // A value read from its place's row of the scope's table: the page's heading names the table's page, not the row,
  // so the heading-vs-place reading below never applies to it.
  if (o.kind === "value" && f.row) return rowState(o, f.row, card);
  if (o.kind === "reach") {
    const r = f.reach;
    if (!r) return { held: undefined, why: `it isn't known which page ${quote(o.target)} is` };
    if (!r.found && r.control) return { held: undefined, why: `no control named ${quote(r.control)} is shown as the current one, and the address doesn't name it, so it isn't known that ${quote(o.target)} was opened` };
    if (r.found && r.control) return { held: true, why: `${quote(o.target)} is shown as the current one` };
    if (r.found) return { held: true, why: `the page reached is ${quote(o.target)}` };
    if (r.split && extra.reachOnly) return { held: true, measured: false, why: `the page reached is ${quote(o.target)}, its main heading and title naming it between them` };
    const other = otherItem(o.target, r);
    if (other && translatedOther(o.target, other, r)) return { held: undefined, foreign: true, why: `the page reached is in another language, its heading ${quote(other)} may be ${quote(o.target)} translated, and its address names it: it isn't known whether it's that page` };
    if (other) return { held: false, why: `the page reached plainly names another item than ${quote(o.target)}: ${quote(other)}` };
    return { held: undefined, why: `the page reached doesn't name ${quote(o.target)} in its heading or title (its main heading is ${quote(r.heading || "none")}), so it isn't known whether it's that page` };
  }
  if (o.place && f.place && !f.place.found && f.place.control) return { held: undefined, why: `no control named ${quote(f.place.control)} is shown as the current one, and the address doesn't name it, so it isn't known that ${quote(o.place)} was opened` };
  if (o.place && f.place && !f.place.found) {
    const other = otherItem(o.place, f.place);
    if (other && translatedOther(o.place, other, f.place)) return { held: undefined, foreign: true, why: `the page reached is in another language, its heading ${quote(other)} may be ${quote(o.place)} translated, and its address names it: it isn't known whether it's that page` };
    if (other && extra.stayed && inPagePlace(o, card)) return { held: undefined, why: `${quote(o.place)} is an item on the page, not a page: the page's heading naming ${quote(other)} says nothing about it` };
    if (other) return { held: false, why: `the page reached isn't the ${quote(o.place)} page: it plainly names another item, ${quote(other)}` };
    return { held: undefined, why: `the page reached doesn't name ${quote(o.place)} in its heading or title (its main heading is ${quote(f.place.heading || "none")} and its title ${quote(f.place.title || "none")}), so it isn't known whether it's that page` };
  }
  if (o.scope && f.scope === "missing" && o.kind !== "count" && o.kind !== "quantified") return { held: undefined, why: `no section named ${quote(o.scope)} was found, so ${quote(o.target)} couldn't be read there` };
  switch (o.kind) {
    case "text": {
      const exact = exactTokens(o, card.tokens);
      const missing = exact.find((_, i) => f.exactShown?.[i] === false);
      if (missing !== undefined) return { held: false, why: `${quote(missing)} doesn't show${o.scope ? ` in ${quote(o.scope)}` : ""}${o.place ? ` on the ${quote(o.place)} page` : ""}` };
      if (f.shows !== true) return { held: undefined, why: `the card's words ${quote(o.value && !hasWords(o.target, o.value) ? `${o.target} ${o.value}` : o.target)} don't show as written${o.scope ? ` in ${quote(o.scope)}` : ""}, and they may be its own paraphrase` };
      return { held: true, why: `${named(o)} shows` };
    }
    case "value": {
      const values = f.values ?? [];
      const target = labelTarget(o.target);
      if (!values.length) return { held: undefined, why: `no label ${quote(o.target)} shows${o.place ? ` on the ${quote(o.place)} page` : ""}, so its value couldn't be read` };
      // The most specific label: the one with the fewest words beside the target's ("Total" over "Total before discount").
      const want = new Set(contentWords(target));
      const extraOf = (i: number) => contentWords(f.labels?.[i] ?? target).filter((w) => !want.has(w)).length;
      const least = Math.min(...values.map((_, i) => extraOf(i)));
      const best = values.filter((_, i) => extraOf(i) === least);
      const bad = best.map((v) => ({ v, why: badValue(v, card.tokens) })).filter((x) => x.why);
      // The card's label is the value itself ("1879"): where the label shows, the value does.
      if (o.value && hasValue(o.target, o.value)) return { held: true, why: `${quote(o.value)} shows` };
      if (o.value) {
        const hit = best.find((v) => hasValue(v, o.value!));
        if (hit !== undefined) {
          if (bad.length) return { held: false, why: `${quote(o.target)} shows ${quote(hit)}, and also a value that isn't real: ${bad[0]!.why}` };
          return { held: true, why: `${quote(o.target)} shows ${quote(hit)}${o.place ? ` on the ${quote(o.place)} page` : ""}` };
        }
        if (bad.length === best.length) return { held: false, why: `${quote(o.target)} is there, but ${bad[0]!.why}` };
        // The same number with its unit written another way ("m s-1" for "metres per second"): not known, never contrary.
        const spelt = best.find((v) => sameNumberOtherUnit(v, o.value!));
        if (spelt !== undefined) return { held: undefined, why: `${quote(o.target)} shows ${quote(spelt)}: the same number as ${quote(o.value)}, with its unit written another way` };
        // A value the goal gave exactly, or a precise one (an amount, a number, a date), and the label shows another:
        // contrary. A value in the card's own words ("two", "milk, eggs and bread"): not known.
        if (/\p{N}/u.test(o.value) || exactTokens({ ...o, target: "" }, card.tokens).length) return { held: false, why: `${quote(o.target)} shows ${best.map(quote).join(", ")}, not ${quote(o.value)}` };
        return { held: undefined, why: `${quote(o.target)} shows ${best.map(quote).join(", ")}, and ${quote(o.value)} is the card's own wording, not a value the goal gave` };
      }
      if (bad.length) return { held: false, why: `${quote(o.target)} is there, but ${bad[0]!.why}` };
      return { held: true, why: `${quote(o.target)} shows ${best.slice(0, 3).map(quote).join(", ")}${o.place ? ` on the ${quote(o.place)} page` : ""}` };
    }
    case "count":
    case "quantified": {
      // "at least N" is a lower bound, whatever kind the card gave it; any other count is exact.
      const q = o.quantifier === "at least" ? "at least" : o.kind === "count" ? "exactly" : o.quantifier;
      if (!f.items) return { held: undefined, why: `no single list${o.scope ? ` named ${quote(o.scope)}` : ""} was found to measure every item of` };
      const items = f.items;
      // "every release listed is marked longterm": what each item must show is the clause's predicate, "longterm".
      const target = o.kind === "quantified" && q !== "at least" ? predicateOf(o.target) : o.target;
      if (o.kind === "quantified" && (q === "every" || q === "all" || q === "each" || q === "no") && CLAUSE.test(` ${target} `)) return { held: undefined, why: `the card's target ${quote(o.target)} reads as a sentence, not words an item shows` };
      o = { ...o, target };
      // "every course costs at least 20": the bound is on each item's own number, never words an item shows.
      if (o.kind === "quantified" && o.value?.trim() && q !== "at least") return itemBoundState(o, q, items);
      // "the cart has 2 items": every item of the list it names counts; a list named but not found is never another list's count.
      const every = (o.kind === "count" || q === "at least") && ITEM_NOUN.test(normWords(o.target));
      if (every && o.scope && f.scope !== "found") return { held: undefined, why: `no list named ${quote(o.scope)} was found to count the items of` };
      const has = every ? items : items.filter((i) => hasWords(i, o.target));
      if (q === "exactly") {
        if (o.count === undefined) return listCount(o, f, card.goal) ?? { held: undefined, why: "the card names no number to count" };
        // A target that names the items themselves ("items", "todos" in the todo list): every item counts.
        const scopeWords = new Set(contentWords(o.scope ?? "").map((w) => w.replace(/s$/, "")));
        const generic = contentWords(o.target).length > 0 && contentWords(o.target).every((w) => ITEM_NOUNS.includes(w) || scopeWords.has(w.replace(/s$/, "")));
        if (generic && has.length === 0) return items.length === o.count ? { held: true, why: `the list shows ${items.length} items, as the goal says` } : { held: false, why: `the list shows ${items.length} items, not ${o.count}` };
        if (has.length === o.count) return { held: true, why: `${has.length} of the ${items.length} items show ${quote(o.target)}, as the goal says` };
        // None shows the card's words, and the goal never wrote them: they may name the items another way.
        if (has.length === 0 && !(card.goal && hasWords(card.goal, o.target))) return { held: undefined, why: `no item shows ${quote(o.target)}, the card's own words for what to count` };
        return { held: false, why: `${has.length} of the ${items.length} items show ${quote(o.target)}, not ${o.count}` };
      }
      if (q === "at least") return atLeastState(o, items, has, card.goal);
      if (!items.length) return { held: false, why: `the list${o.scope ? ` ${quote(o.scope)}` : ""} has no items` };
      if (q === "no") return has.length === 0 ? { held: true, why: `none of the ${items.length} items shows ${quote(o.target)}` } : { held: false, why: `${has.length} of the ${items.length} items show ${quote(o.target)}: ${quote(has[0]!)}` };
      if (q === "only") {
        const other = items.filter((i) => i !== normWords(o.target));
        return other.length ? { held: false, why: `${other.length} of the ${items.length} items aren't only ${quote(o.target)}: ${quote(other[0]!)}` } : { held: true, why: `every one of the ${items.length} items is ${quote(o.target)} and nothing else` };
      }
      if (q === "every" || q === "all" || q === "each") {
        const missing = items.filter((i) => !hasWords(i, o.target));
        return missing.length ? { held: false, why: `${missing.length} of the ${items.length} items don't show ${quote(o.target)}: ${quote(missing[0]!)}` } : { held: true, why: `every one of the ${items.length} items shows ${quote(o.target)}` };
      }
      return { held: undefined, why: "the card names no quantifier to measure" };
    }
    case "state": {
      const said = normWords(o.value ?? "");
      const want = STATE_WORD[said] ?? said;
      const known = ["checked", "unchecked", "selected", "pressed", "expanded", "collapsed", "disabled", "enabled"];
      if (!known.includes(want)) return { held: undefined, why: `the state ${quote(o.value ?? "")} can't be measured` };
      const states = f.states ?? [];
      if (!states.length) return { held: undefined, why: `no control named ${quote(o.target)} was found to read its state` };
      if (states.includes(want)) return { held: true, why: `${quote(o.target)} is ${want}` };
      // An option drawn as a toggle button or a radio: pressed or ticked shows it chosen only when the page-wide
      // reading (optionChosen) agrees; a lookalike with no state, or one standing alone, leaves it unmeasured.
      const by = want === "selected" ? chosenBy(states) : undefined;
      if (by && f.chosen?.ok) return { held: true, why: `${quote(o.target)} is ${by}, which shows it selected` };
      if (by && f.chosen?.unsure) return { held: undefined, why: f.chosen.found };
      return { held: false, why: `${quote(o.target)} is ${states.join(", ")}, not ${want}${by && f.chosen ? ` (${f.chosen.found})` : ""}` };
    }
  }
  return { held: undefined, why: "this kind of outcome can't be measured" };
}

/**
 * A count the goal asks to be right without stating it ("tick off eggs, and that the count of what's left is
 * right"): the expected number is worked out by code from the list itself, never by an AI. Only when every item
 * of the list has its own tick box, the count's words say what it counts ("left", "remaining": the unticked
 * items; "completed", "done": the ticked ones), and the page shows exactly one number beside those words. The
 * shown number equal to the list's: held (its `shown` lets the before-guard ask that the run changed it). Another
 * number: contrary, only when the list holds both ticked and unticked items (a filtered view, "Completed" only,
 * may show a counter of items it hides). Anything else: nothing (the strict count rule stands). Pure.
 */
export function listCount(o: GoalOutcome, f: OutcomeFacts, goal: string | undefined): OutcomeState | undefined {
  if (o.kind !== "count" || o.count !== undefined || !goal || GOAL_NUMBER.test(goal) || !RIGHT_WORDS.test(goal)) return undefined;
  const items = f.items ?? [];
  const ticks = f.ticks ?? [];
  if (!items.length || ticks.length !== items.length || ticks.some((t) => t !== "checked" && t !== "unchecked")) return undefined;
  const left = o.side ? o.side === "left" : LEFT_WORDS.test(o.target);
  const done = o.side ? o.side === "done" : DONE_WORDS.test(o.target);
  if (left === done) return undefined;
  const nums = [...new Set((f.shownCounts ?? []).map((v) => /^(\d{1,6})$/.exec(v.trim())?.[1]).filter((v): v is string => v !== undefined).map(Number))];
  const notNumbers = (f.shownCounts ?? []).filter((v) => v.trim() && !/^\d{1,6}$/.test(v.trim()));
  if (nums.length !== 1 || notNumbers.length) return undefined;
  const shown = nums[0]!;
  const want = ticks.filter((t) => t === (left ? "unchecked" : "checked")).length;
  const what = left ? "not ticked" : "ticked";
  if (shown === want) return { held: true, shown: String(shown), why: `the page shows ${shown} beside ${quote(o.target)}, and ${want} of the list's ${items.length} items are ${what}, measured` };
  if (ticks.includes("checked") && ticks.includes("unchecked")) return { held: false, shown: String(shown), why: `the page shows ${shown} beside ${quote(o.target)}, but ${want} of the list's ${items.length} items are ${what}` };
  return undefined;
}

export interface GateInput {
  card: GoalCard;
  /** What the end page showed. */
  end: PageFacts | undefined;
  /** What the start page showed (before any action). */
  start: PageFacts | undefined;
  /** What the page showed right before the run's last successful action, if any action succeeded. */
  beforeLast: PageFacts | undefined;
  /** What the page showed right after the run's last successful action had settled (absent: not read). */
  afterLast?: PageFacts | undefined;
  /** Actions of the run that worked. */
  actionsDone: number;
  /** The run wrote, or may have: the card's effect, the goal's own words, a write request seen. */
  write: boolean;
  /** A strong fresh-load proof held, or the person turned the reopen check off for this site. */
  keptProof: boolean;
  /** A step's check of a downloaded file passed. */
  downloaded: boolean;
  /** A step's own check that passed, not weak, counted the items or measured every one (a count, an every-item check). */
  stepCounted?: boolean;
  /** The goal asks nothing but to reach a place (run.ts reachWordingPlaces): its own reach may stand on a heading + title split, unmeasured. */
  reachOnly?: boolean;
  /**
   * The controls the steps' own checks saw by name and role (a passed element_visible or element_state check, not
   * judged, not loosened): what a goal that only names a download control to see is measured by (seenControl).
   */
  controlsSeen?: readonly { role: string; name: string }[];
}

/** The roles a control the goal calls a button, link, tab, icon or option may have on the page (a "button" is often a link). */
const CONTROL_SEEN_ROLES = /^(?:button|link|tab|menuitem|option)$/i;

/**
 * The download control a goal only names, to see (intent.ts controlOnlyDownload: no file asked for, the planner
 * is refused a download check), when a step's own check saw it: a control of that kind whose name holds the
 * goal's words for it and all the goal says more of it (nameHoldsControl: "with version number" needs a number
 * in the name). Its card's download outcome is then no file owed: the steps' checks decide. Nothing when no
 * step saw it so, or what the goal says more of it can't be read from a name: the download stays not held. Pure.
 */
export function seenControl(goal: string, seen: GateInput["controlsSeen"]): { control: DownloadControl; name: string } | undefined {
  const control = controlOnlyDownload(goal);
  if (!control) return undefined;
  const hit = (seen ?? []).find((c) => CONTROL_SEEN_ROLES.test(c.role) && nameHoldsControl(control, c.name));
  return hit ? { control, name: hit.name } : undefined;
}

/** A card action that only looks ("find the example", "read her birth date"): no action of the run needed for it. */
const LOOK_ACTION = /^\s*(?:(?:please|then|first|now|and)\s+)*(?:find|see|check|look|view|read|locate|review|inspect|note|wait|watch)\b/i;
/** A card action that only goes somewhere ("open the Downloads page"): a click maybe, nothing changed. */
const GO_ACTION = /^\s*(?:(?:please|then|first|now|and)\s+)*(?:open|go|visit|navigate|browse|scroll)\b/i;
/**
 * The card's actions a run must have done: a look needs none, and a way there ("open the Travel category") only
 * when it opens the place an outcome is measured on ("open the Blue mug page" for the Blue mug's price), or comes
 * before an action that changes something ("open the Blue mug page", then "buy it"): otherwise the run may start
 * on any page on the way.
 */
export const doneActions = (card: Pick<GoalCard, "actions"> & { outcomes?: GoalOutcome[] }): string[] => {
  const places = (card.outcomes ?? []).flatMap((o) => (o.place ? [o.place] : o.kind === "reach" ? [o.target] : []));
  const acts = (a: string) => !LOOK_ACTION.test(a) && !GO_ACTION.test(a);
  const opensPlace = (a: string) => places.some((p) => ["exact", "contains"].includes(nameMatch(a, p) ?? ""));
  return card.actions.filter((a, i) => !LOOK_ACTION.test(a) && (!GO_ACTION.test(a) || opensPlace(a) || card.actions.slice(i + 1).some(acts)));
};
/** The card's actions that must change something on the page (press, add, type, turn on), not a look nor a way there. */
export const actingActions = (card: Pick<GoalCard, "actions">): string[] => doneActions(card).filter((a) => !GO_ACTION.test(a));
/** "the Warranty section", "the Orders table": a section the goal names. Pure. */
const NAMED_SCOPE = /\b(?:the|in|on|under)\s+((?:["“][^"”\n]{1,60}["”]|[\p{L}\p{N}][\p{L}\p{N}'’.-]*)(?:\s+[\p{L}\p{N}][\p{L}\p{N}'’.-]*){0,3})\s+(?:section|tab|panel|table|column)\b/giu;
/** The section the goal names that this outcome left out (its target and scope don't carry the name), or nothing. */
function lostScope(goal: string, o: GoalOutcome): string | undefined {
  if (o.scope || (o.kind !== "text" && o.kind !== "value")) return undefined;
  for (const m of goal.matchAll(NAMED_SCOPE)) {
    const name = contentWords(m[1]!).filter((w) => !STRUCTURAL.includes(w));
    if (name.length && !name.every((w) => hasWords(o.target, w))) return m[0].replace(/^(?:the|in|on|under)\s+/i, "");
  }
  return undefined;
}
/** The item a card's last action opens ("open the Blue kettle"), when no outcome names a place: a page plainly showing another one contradicts it. */
function impliedPlace(card: GoalCard): string | undefined {
  if (card.outcomes.some((o) => o.place || o.kind === "reach")) return undefined;
  const last = card.actions.at(-1);
  const m = last && /^\s*(?:open|go\s+to|visit|view)\s+(?:the\s+)?(.{2,80}?)\s*$/i.exec(last);
  // The thing opened, up to its first preposition ("author page for Albert Einstein from …" is "author page"): a short name only.
  const name = m?.[1]?.split(/\s+(?:for|from|of|in|on|with|at|by|to|via|under|next)\s+/i)[0]?.trim();
  return name && name.split(/\s+/).length <= 5 ? name : undefined;
}
/** The outcomes the page is read for: the card's own, then the implied place of its last action (contrary evidence only). */
function readOutcomes(card: GoalCard): GoalOutcome[] {
  // A text outcome read inside the section the goal names, when the card left it out ("the Delivery section says "Free"").
  const own = card.outcomes.map((o) => {
    const lost = o.kind === "text" ? lostScope(card.goal, o) : undefined;
    return lost ? { ...o, scope: lost } : o;
  });
  const place = impliedPlace(card);
  return place ? [...own, { kind: "reach", target: place }] : own;
}

/**
 * An outcome that held earlier as it holds at the end. A count measured against the list (listCount) held before
 * only when the page showed the same number then: a right counter is right before the last tick too, and what the
 * run did shows only as that number changing.
 */
const heldAlike = (end: OutcomeState, then: OutcomeState) => then.held === true && (end.shown === undefined || then.shown === end.shown);

/**
 * A count measured against the list (listCount) holds at the end only when it was measured right on the page right
 * before the last action too, with another number: the counter was right twice and changed with the action. One
 * right reading alone may be a counter of something else that happens to match ("items left" showing the ticked
 * items: 2 of 4 ticked shows 2, and 2 are left). The same number then: left as held, for the before-guard to refuse.
 */
const countedTwice = (end: OutcomeState, then: OutcomeState | undefined): OutcomeState => {
  if (then?.held === true && then.shown !== undefined) return end;
  return { held: undefined, why: `the page shows ${end.shown} beside the count's words, and the counter wasn't measured right against the list right before the run's last action too, so one matching number may be chance` };
};

/** The card's final check from what was measured. Pure: every guard of the module's head comment is here. */
export function cardGate(x: GateInput): CardGate {
  // A goal that only names a download control to see, seen by a step's check as the goal says it: no file is owed,
  // and the card's press of that control is no action owed either (the planner is refused a download there).
  const looked = x.downloaded ? undefined : seenControl(x.card.goal, x.controlsSeen);
  const card = looked ? { ...x.card, actions: x.card.actions.filter((a) => LOOK_ACTION.test(a) || GO_ACTION.test(a) || !namesControl(looked.control, a)) } : x.card;
  const noFile = looked && `the goal names the ${looked.control.name} ${looked.control.noun} to see, not a file to get, and a step's check saw it as ${quote(looked.name)}: the steps' checks decide`;
  if (card.effect === "download" && !x.downloaded && !noFile && !card.outcomes.some((o) => o.kind === "download")) return { status: "not_held", why: "the goal asks for a file, and no step's check measured a downloaded file" };
  // A card with no outcome of its own is still read for the implied place of its last action (contrary evidence only).
  const all = readOutcomes(card);
  if (!all.length) return { status: "unmeasured", why: "the goal card names nothing to check at the end" };
  // Measured: the end page is the start page's own document (origin, path and query), so the run never ended elsewhere.
  const stayed = x.start?.page?.doc !== undefined && x.start.page.doc === x.end?.page?.doc;
  const ends = all.map((o, i) => {
    const s = noFile && o.kind === "download" ? { held: undefined, why: noFile } : bothEyes(o, x.end, i, card, { downloaded: x.downloaded, reachOnly: Boolean(x.reachOnly) && i < card.outcomes.length, stayed });
    // A section the goal names that the card's outcome left out: what it measured on the whole page isn't the goal's claim.
    const lost = s.held === true ? lostScope(card.goal, o) : undefined;
    if (lost) return { o, implied: i >= card.outcomes.length, s: { held: undefined, why: `the goal names ${quote(lost)}, and the card's outcome ${quote(o.target)} doesn't, so it was read on the whole page only` } };
    return { o, implied: i >= card.outcomes.length, s: s.held === true && s.shown !== undefined ? countedTwice(s, x.beforeLast && bothEyes(o, x.beforeLast, i, card)) : s };
  });
  const failed = ends.find((e) => e.s.held === false && !doingName(card.goal, e.o, card.tokens));
  if (failed) return { status: "not_held", why: failed.s.why };
  if (!card.outcomes.length) return { status: "unmeasured", why: "the goal card names nothing to check at the end" };
  // A name the goal acts on is no outcome: neither held nor contrary.
  const own = ends.filter((e) => !e.implied && !doingName(card.goal, e.o, card.tokens));
  if (!own.length) return { status: "unmeasured", why: "the goal card's outcomes only name what the goal acts on" };
  // A goal about every item or only some needs every item measured, never an existence check or a judge; a count
  // too, unless a step's own check counted the items.
  // "At least one" is no count but an existence claim, which any one item shown proves: left unmeasured, the steps'
  // own checks decide, as for a text claim. "At least 2" and every exact count stay strict.
  const strictUnmeasured = own.find((e) => e.s.held === undefined && !existenceClaim(e.o) && (e.o.kind === "quantified" || (e.o.kind === "count" && !x.stepCounted)));
  if (strictUnmeasured) return { status: "not_held", why: `the goal is about ${strictUnmeasured.o.kind === "count" || strictUnmeasured.o.quantifier === "at least" ? "how many items" : `${strictUnmeasured.o.quantifier ?? "every"} item`} ${named(strictUnmeasured.o)}, and ${strictUnmeasured.s.why}` };
  const acting = actingActions(card);
  const toDo = doneActions(card);
  let heldBefore: string | undefined;
  // A goal that writes: the run must have done as many actions as it names (a look, "find the example", needs none).
  if (card.effect !== "look" && toDo.length && x.actionsDone < toDo.length) return { status: "not_held", why: `the goal names ${toDo.length} thing${toDo.length === 1 ? "" : "s"} to do, and only ${x.actionsDone} action${x.actionsDone === 1 ? "" : "s"} of the run worked` };
  if (acting.length) {
    // The goal's actions had to change something: the outcome must come from them.
    if (!x.start) return { status: "unmeasured", why: "the start page couldn't be read, so it isn't known whether the outcome held before anything was done" };
    if (x.actionsDone > 0 && !x.beforeLast) return { status: "unmeasured", why: "the page right before the last action couldn't be read" };
    for (const [when, facts] of [["on the start page", x.start], ["right before the run's last action", x.beforeLast]] as const) {
      if (!facts) continue;
      // Held then by EITHER reading: one set of eyes seeing the outcome already there is enough to say the run didn't make it.
      const before = own.find((e) => e.s.held === true && e.o.kind !== "download" && eitherEyes(e.o, facts, all.indexOf(e.o), card, { reachOnly: Boolean(x.reachOnly) }).some((then) => heldAlike(e.s, then)));
      if (before) return { status: "not_held", why: `${named(before.o)} already held ${when}, so it shows nothing the run did` };
    }
  } else if (card.actions.length) {
    // A look goal ("open X and check Y"): an outcome already there on its start page is no measure of it, and no contrary evidence either.
    const before = x.start ? own.find((e) => e.s.held === true && e.o.kind !== "download" && eitherEyes(e.o, x.start, all.indexOf(e.o), card, { reachOnly: Boolean(x.reachOnly) }).some((then) => heldAlike(e.s, then))) : undefined;
    if (!x.start) heldBefore = "the start page couldn't be read";
    else if (before) heldBefore = `${named(before.o)} already held on the start page`;
  }
  const open = own.find((e) => e.s.held === undefined);
  if (open) return { status: "unmeasured", why: open.s.why, ...(own.some((e) => e.s.held === undefined && e.s.foreign) ? { foreign: true as const } : {}) };
  const why = own.map((e) => e.s.why).join("; ");
  if (heldBefore) return { status: "held", measured: false, why: `${why} (${heldBefore}, so it measures nothing the run did)` };
  // Found by the section the address points to (in either reading), on the same document the run began on or stood
  // on right before its last action, with another fragment: the section was on the page all along, and the run
  // only moved to it.
  const anchored = own.some((e) => e.s.held === true && byAnchor(x.end, all.indexOf(e.o)));
  const endPage = x.end?.page;
  if (anchored && endPage?.doc !== undefined && [x.start?.page, x.beforeLast?.page].some((p) => p?.doc === endPage.doc && (p?.hash ?? "") !== (endPage.hash ?? "")))
    return { status: "held", measured: false, why: `${why} (the section the address points to was on the same page before the run moved to it, so it measures nothing the run did)` };
  // A goal whose actions change something: an outcome that came only after the last action had settled (a timer, a
  // change nothing pressed) isn't shown to be the action's. Not contrary either: it holds, unmeasured.
  if (acting.length && x.actionsDone > 0 && x.afterLast) {
    // Held right after the action only when BOTH readings held it then (a failed snapshot then: late).
    const late = own.find((e) => e.s.held === true && e.o.kind !== "download" && bothEyes(e.o, x.afterLast, all.indexOf(e.o), card, { reachOnly: Boolean(x.reachOnly) }).held !== true);
    if (late) return { status: "held", measured: false, why: `${why} (${named(late.o)} didn't hold right after the run's last action, only later, so it isn't shown to be that action's)` };
  }
  // A write is measured as done only by a strong fresh-load proof (or with the reopen check turned off): a page that only shows it isn't.
  // A run that did nothing wrote nothing: the outcome is the page as it is (a goal whose words read like a change, "marked longterm").
  const measured = (!(x.write && x.actionsDone > 0) || x.keptProof) && own.every((e) => e.s.measured !== false);
  // Every outcome of the card is a reach, found on the end page by a heading naming it in both readings (reachByName).
  const byName = measured && own.every((e) => e.o.kind === "reach" && reachByName(x.end, all.indexOf(e.o)));
  return { status: "held", measured, why, ...(byName ? { byName: true as const } : {}) };
}

/**
 * A reach found by a heading that names it (the main heading, a banner heading, or the main item's own heading), in
 * the DOM's reading and, when there is one, the tree's: never by the title alone, a split with the title, a tab, a
 * current control or the section the address points to. Pure.
 */
export function reachByName(f: Pick<PageFacts, "outcomes" | "tree"> | undefined, i: number): boolean {
  const byHeading = (r: PlaceFact | undefined) => Boolean(r?.found && (r.how === "heading" || r.how === "item") && !r.control && !r.split && !r.tabOnly && !r.anchor);
  const dom = f?.outcomes[i]?.reach;
  if (!byHeading(dom)) return false;
  if (!f?.tree) return true;
  if (!f.tree.ok) return false;
  const tree = f.tree.outcomes[i];
  return byHeading(tree?.reach);
}

/** An outcome's place or reach found by the section the address points to, in the DOM's reading or the tree's. */
function byAnchor(f: PageFacts | undefined, i: number): boolean {
  const facts = [f?.outcomes[i], f?.tree?.ok ? f.tree.outcomes[i] : undefined];
  return facts.some((o) => o?.place?.how === "anchor" || o?.reach?.how === "anchor");
}

/**
 * Whether the card says anything about what the page shows: an outcome of its own (not implied) that isn't a reach
 * and isn't only a name the goal acts on (doingName). A card of reaches alone measures where the run ended, never
 * what the goal asks to check there. Pure.
 */
export function cardChecksPage(card: Pick<GoalCard, "outcomes" | "goal" | "tokens">): boolean {
  return card.outcomes.some((o) => o.kind !== "reach" && !doingName(card.goal, o, card.tokens));
}

/**
 * A translated page alone never lets an AI judge's verdict stand: the card's check was unmeasured only because
 * the page may show the place in another language (CardGate.foreign), and a step passed on a judge's word. What
 * the run says instead (NOT SURE), or nothing. Pure.
 */
export function translatedOnly(g: CardGate | undefined, judged: boolean): string | undefined {
  if (!g || g.status !== "unmeasured" || !g.foreign || !judged) return undefined;
  return `only an AI judge's word passes this, and the goal's own outcome isn't measured: ${g.why}. A judge can lower a verdict, never stand in for a measure`;
}

/**
 * Shared hosting platforms, where every site's host ends in the platform's own name (foo.github.io): such a host
 * gives no site word (PlaceFact.siteWords), since its registrable label would be the platform's, not the site's.
 */
export const SHARED_HOSTS = ["github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "herokuapp.com", "web.app", "firebaseapp.com", "blogspot.com", "wordpress.com", "wixsite.com", "squarespace.com", "azurewebsites.net", "onrender.com", "fly.dev", "glitch.me", "neocities.org", "substack.com", "tumblr.com"];

// ---- One set of eyes: the same outcome read from the accessibility tree (treeread.ts), the view the actor and the
// judges get. The tree gives element names, states, the current control and the place (headings, the title, the
// selected tab); the DOM reading above is kept as a second opinion and for what the tree can't see (split prices,
// text formatting, aria-current, lists by likeness). bothEyes joins the two by polarity.

/** The roles a control place ("the Active filter") may be, in the tree. */
const TREE_CONTROLS = new Set(["link", "button", "tab", "option", "radio", "menuitemradio", "menuitem", "switch", "treeitem"]);
/** The roles a state outcome's control may be, in the tree. */
const TREE_STATES = new Set(["checkbox", "radio", "switch", "tab", "option", "button", "menuitemcheckbox", "menuitemradio", "treeitem", "combobox", "listbox"]);
const FIELD_VALUE_ROLES = new Set(["textbox", "searchbox", "spinbutton", "slider", "combobox", "listbox"]);

/** pageFacts' controlPlace, in Node: a place named as a control ("Active filter", "the Billing tab"): the control's name. */
function controlPlaceOf(name: string): string | undefined {
  const m = /^(?:the\s+)?(.*?[\p{L}\p{N}].*?)\s+(?:filters?|tabs?|views?|options?|toggles?)$/iu.exec(name.normalize("NFKC").replace(/\s+/g, " ").trim().replace(/["']/g, ""));
  return m?.[1]?.trim() || undefined;
}
/** pageFacts' addressNames, in Node, over the address it read (PageSeen.address). */
function addressNamesOf(label: string, address: string): boolean {
  const want = nameRaw(label).join(" ");
  const parts = nameRaw(address.replace(/[^\p{L}\p{N}]+/gu, " ")).join(" ");
  return Boolean(want) && ` ${parts} `.includes(` ${want} `);
}
const STRUCT_SET = new Set(STRUCTURAL);
/** pageFacts' wordsOf, in Node: a scope's naming words; a number or single letter after a word keeps its place ("section 3"). Pure. */
export const scopeWordsOf = (scope: string | undefined): string[] => {
  if (!scope) return [];
  // A possessive's "'s" is left out first ("Today's deals" is today, deals); keep pageFacts' wordsOf the same.
  const all = normWords(scope).replace(/(\p{L})['’ʼ]s(?![\p{L}\p{N}])/gu, "$1").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const lead = ["the", "a", "an", "of", "in", "on", "at", "this", "that"];
  const out: string[] = [];
  all.forEach((w, i) => {
    const prev = i > 0 ? all[i - 1]! : "";
    if ((/^\p{N}+$/u.test(w) || w.length === 1) && prev && !lead.includes(prev) && (w.length > 1 || /^\p{N}+$/u.test(w) || prev.length > 1)) {
      if (STRUCT_SET.has(prev) && !out.includes(prev)) out.push(prev);
      if (!out.includes(w)) out.push(w);
    } else if (w.length >= 2 && !STRUCT_SET.has(w) && !out.includes(w)) out.push(w);
  });
  return out;
};
const allWords = (hay: string, words: string[]) => words.length > 0 && words.every((w) => hasWords(hay, w));

/** Where a name stands in the tree (pageFacts' nameOn, read from the tree): the fact, and the nodes it heads. */
function treeNameOn(t: TreeRead, name: string, tabs: boolean, pg: PageSeen, english: boolean): { fact: PlaceFact; roots?: number[] } {
  const N = t.nodes;
  const want = nameWordsOf(name);
  const heads = t.place.headings;
  const h1s = heads.filter((h) => h.level === 1 && !h.side);
  // Only an h1 outside the banner may find the place; a banner h1 counts only when it reads as another item.
  const h1Find = h1s.filter((h) => !h.banner);
  const against = h1s.filter((h) => h.banner && ["compound", "sibling"].includes(nameMatch(h.name, name) ?? ""));
  const main = N.find((n) => n.role === "main" && !n.framed);
  const inMain = (i: number) => !main || ancestors(N, i).includes(main.i);
  const itemHeads = heads.filter((h) => (h.level === 2 || h.level === 3) && inMain(h.i) && !h.side && !h.banner);
  const itemAt = itemHeads.findIndex((h) => !h.label);
  const itemHead = itemAt < 0 ? undefined : itemHeads[itemAt];
  // A region label passed over to reach it: the item heading may only read as another item, never find the place.
  const itemPastLabel = itemAt > 0;
  const first = heads.find((h) => h.level === 1);
  const top = N.filter((n) => n.parent < 0).map((n) => n.i);
  const base = { heading: normWords(first?.name ?? ""), title: normWords(pg.title || t.title), h1s: h1s.filter((h) => h1Find.includes(h) || against.includes(h)).map((h) => h.name.normalize("NFKC").replace(/\s+/g, " ").trim()), ...(itemHead ? { item: itemHead.name.normalize("NFKC").replace(/\s+/g, " ").trim() } : {}), ...(pg.siteWords.length ? { siteWords: pg.siteWords } : {}) };
  if (!want.length) return { fact: { found: false, ...base } };
  const isCurrent = (n: TNode) => n.states.selected === true || n.states.pressed === true || n.states.checked === true || Boolean(n.states.current);
  const inBox = (i: number) => ancestors(N, i).some((a) => N[a]!.role === "combobox");
  const label = controlPlaceOf(name);
  if (label) {
    const full = normWords(name.replace(/^the\s+/i, ""));
    const named = N.filter((n) => !n.framed && TREE_CONTROLS.has(n.role) && !inBox(n.i) && [normWords(label), full].includes(normWords(n.name)));
    const reached = named.length > 0 && (named.some(isCurrent) || named.some((n) => pg.current.includes(normWords(n.name))) || addressNamesOf(label, pg.address));
    return reached ? { fact: { found: true, how: "control", control: label, ...base }, roots: main ? [main.i] : top } : { fact: { found: false, control: label, heading: base.heading, title: base.title } };
  }
  const foreign = english && Boolean(pg.lang) && !/^en(?:-|$)/.test(pg.lang);
  const notFound = (extra: Partial<PlaceFact> = {}) => ({ fact: { found: false, ...extra, ...base, ...(foreign ? { foreign: true as const, path: pg.path ?? "" } : {}) } });
  const rootOf = (i: number) => {
    const up = ancestors(N, i).find((a) => N[a]!.role === "main" || N[a]!.role === "article");
    return up !== undefined ? [up] : main && inMain(i) ? [main.i] : top;
  };
  const byH1 = h1Find.map((h) => ({ h, m: nameMatch(h.name, name) }));
  const h1Found = byH1.find((x) => x.m === "exact" || x.m === "contains");
  if (h1Found) return { fact: { found: true, how: "heading", ...base }, roots: rootOf(h1Found.h.i) };
  const im = itemHead ? nameMatch(itemHead.name, name) : undefined;
  const imSite = itemHead ? nameMatch(itemHead.name, name, pg.siteWords) : undefined;
  const itemOther = imSite === "compound" || imSite === "sibling";
  // The page's only h1s in its banner: one naming the place finds it, read in main, unless a banner h1 reads as
  // another item or the main item's own heading names another item.
  const bannerFound = !h1Find.length && !against.length && !itemOther ? h1s.find((h) => ["exact", "contains"].includes(nameMatch(h.name, name) ?? "")) : undefined;
  if (bannerFound) return { fact: { found: true, how: "heading", ...base }, roots: main ? [main.i] : top };
  // The page's only h1 in its banner may split the name too, under bannerFound's guards (pageFacts' lone, keep the two the same).
  const lone = !h1Find.length && h1s.length === 1 && against.length === 1 && !itemOther ? h1s[0]! : undefined;
  const split = h1Find.length === 1 ? !against.length && byH1[0]!.m === "sibling" && splitName(byH1[0]!.h.name, pg.title || t.title, name, pg.sites) : Boolean(lone && splitName(lone.name, pg.title || t.title, name, pg.sites));
  const selectedTabs = N.filter((n) => n.role === "tab" && !n.framed && !n.side && n.states.selected === true && ancestors(N, n.i).some((a) => N[a]!.role === "tablist"));
  const panels = N.filter((n) => n.role === "tabpanel" && !n.framed && !n.side);
  // A tab's panel: the one the tree names after it (aria-labelledby). Never a lone panel taken as any tab's.
  const panelOf = (tab: TNode) => panels.find((p) => p.name && normWords(p.name) === normWords(tab.name));
  if (tabs && h1Find.length === 1 && !against.length && byH1[0]!.m === "sibling") {
    const fits = selectedTabs.filter((tab) => tabSplit(byH1[0]!.h.name, tab.name, name));
    const panel = fits.length === 1 ? panelOf(fits[0]!) : undefined;
    if (panel) return { fact: { found: true, how: "tab", tab: fits[0]!.name, ...base }, roots: [panel.i] };
  }
  // A main heading that is only the site's own name: the place named across it, the leading heading and the title (leadName).
  if (pg.lead && h1Find.length === 1 && !against.length && byH1[0]!.m === "sibling" && itemHead && !itemPastLabel && leadName(byH1[0]!.h.name, itemHead.name, pg.title || t.title, name, pg.sites, pg.siteWords)) return { fact: { found: true, how: "lead", ...base }, roots: rootOf(itemHead.i) };
  if (byH1.some((x) => x.m) || against.length) return notFound(split ? { split: true } : {});
  // A place only (never a reach: an in-page tab widget is no page reached), held only unmeasured (tabOnly), and
  // never over the main item's own heading naming another item (otherItem reads it so).
  const whole = tabs && !itemOther ? selectedTabs.filter((tab) => nameMatch(tab.name, name) === "exact") : [];
  const wholePanel = whole.length === 1 ? panelOf(whole[0]!) : undefined;
  if (wholePanel) return { fact: { found: true, how: "tab", tab: whole[0]!.name, tabOnly: true, ...base }, roots: [wholePanel.i] };
  if (itemHead && !itemPastLabel && (im === "exact" || im === "contains")) {
    const up = ancestors(N, itemHead.i).find((a) => N[a]!.role === "article" || N[a]!.role === "main");
    return { fact: { found: true, how: "item", ...base }, roots: up !== undefined ? [up] : main ? [main.i] : top };
  }
  // The title, never over the main item's own heading naming another item.
  const tm = nameMatch(pg.title || t.title, name);
  if ((tm === "exact" || tm === "contains") && !itemOther) return { fact: { found: true, how: "title", ...base }, roots: main ? [main.i] : top };
  // Last, when nothing else finds it: the section the address's #fragment points to (treeAnchor).
  const anchored = itemOther ? undefined : treeAnchor(t, name, pg);
  if (anchored) return { fact: { found: true, how: "anchor", anchor: anchored.name, ...base }, roots: [anchored.root] };
  return notFound();
}

/**
 * The section the address's #fragment points to, in the tree: only when the page read an anchor (PageSeen.anchor)
 * for the fragment this address has. The heading is one that isn't side, banner, framed nor a region label, names
 * the place, and whose name words start with the anchor heading's, in order; more than one such: the one at the
 * DOM's ordinal, only when both count the headings alike. Its section: the largest ancestor holding no other
 * heading as high (never main, a side region or the page's body; an article ends it), with lines of its own
 * besides the heading. Anything else: none.
 */
function treeAnchor(t: TreeRead, name: string, pg: PageSeen): { name: string; root: number } | undefined {
  const at = pg.anchor;
  if (!at || !at.words.length) return undefined;
  let frag = "";
  try {
    frag = new URL(t.url).hash;
  } catch {
    return undefined;
  }
  if (!frag || frag !== at.fragment) return undefined;
  const N = t.nodes;
  const heads = t.place.headings;
  const starts = (h: THeading) => {
    const w = nameWordsOf(h.name);
    return at.words.every((x, k) => w[k] === x);
  };
  const fits = heads.filter((h) => !h.side && !h.banner && !h.framed && !h.label && ["exact", "contains"].includes(nameMatch(h.name, name) ?? "") && starts(h));
  const pick = fits.length === 1 ? fits[0] : fits.length > 1 && heads.length === at.count && fits.includes(heads[at.ordinal]!) ? heads[at.ordinal] : undefined;
  if (!pick) return undefined;
  const top = N.filter((n) => n.parent < 0);
  const inHead = new Set([pick.i, ...descendants(N, pick.i)]);
  let r = pick.i;
  for (let p = N[r]!.parent; p >= 0; p = N[r]!.parent) {
    const up = N[p]!;
    // Never main, a side region, or the page's body (the one node at the top).
    if (up.role === "main" || up.side || up.framed || (up.parent < 0 && top.length === 1)) break;
    if (descendants(N, p).some((k) => !inHead.has(k) && N[k]!.role === "heading" && (N[k]!.states.level ?? 2) <= pick.level)) break;
    r = p;
    if (up.role === "article") break;
  }
  if (r === pick.i) return undefined;
  const own = shownLines(N, [pick.i]);
  const lines = shownLines(N, [r], { side: true });
  for (const l of own) {
    const k = lines.indexOf(l);
    if (k >= 0) lines.splice(k, 1);
  }
  if (!lines.some((l) => l.trim())) return undefined;
  return { name: pick.name, root: r };
}

/**
 * The lines of the section a heading names under the roots (up to the next heading as high, wherever it stands:
 * never past it into a sibling container), or of a named region; undefined: none.
 */
function treeSection(N: readonly TNode[], roots: number[], side: boolean, words: string[]): string[] | undefined {
  const order = roots.flatMap((r) => [r, ...descendants(N, r)]).filter((k) => !(side && N[k]!.side && !roots.some((r) => N[r]!.side)));
  const within = new Set(order);
  const h = order.find((k) => N[k]!.role === "heading" && allWords(N[k]!.name, words));
  if (h !== undefined) {
    const lvl = N[h]!.states.level ?? 2;
    // Page order is node order: the section is every node after the heading (and outside it) before the next heading as high.
    const inHead = new Set([h, ...descendants(N, h)]);
    const stop = order.find((k) => k > h && N[k]!.role === "heading" && (N[k]!.states.level ?? 2) <= lvl) ?? Infinity;
    const out = [N[h]!.name];
    for (const k of order) {
      if (k <= h || k >= stop || inHead.has(k)) continue;
      const p = N[k]!.parent;
      // Only the section's top nodes: a node whose parent is in the section is read with it.
      if (p > h && p < stop && within.has(p) && !inHead.has(p)) continue;
      out.push(...shownLines(N, [k], { side, before: stop }));
    }
    return out;
  }
  const region = order.find((k) => ["region", "group", "form", "table", "list", "grid"].includes(N[k]!.role) && allWords(N[k]!.name, words));
  return region === undefined ? undefined : shownLines(N, [region], { side });
}

/**
 * An option "selected" drawn as a toggle button or a radio: the state that shows it chosen (pressed, or checked)
 * when no control named like the target says it is off ("not pressed", "unchecked", "not selected"), else
 * nothing. So a pressed "Yearly" filter never stands for the billing switch's unpressed "Yearly". It holds the
 * card only with the page-wide reading (OutcomeFacts.chosen): these states come from controls holding the
 * target's words anywhere ("Pay yearly"), and a link or plain box drawn as the option says no state at all. Pure.
 */
export function chosenBy(states: readonly string[]): "pressed" | "checked" | undefined {
  if (states.some((s) => s === "not pressed" || s === "unchecked" || s === "not selected")) return undefined;
  return states.includes("pressed") ? "pressed" : states.includes("checked") ? "checked" : undefined;
}

/**
 * One outcome read from the tree: the place (or reach), and what the tree can say of its kind, laid over the DOM's
 * facts (bothEyes). Text: the words show in the tree's own text; or, when the tree holds them only as a field's
 * value or an option nobody chose, they don't (a native select read by its joined text); else the tree can't tell
 * (a split price), and nothing is said. State: the states of the controls named like the target, by their
 * accessible names. Value: the value of a field named like the target (a select's chosen option). Count,
 * quantified: only the place (lists are found by the DOM's likeness rules).
 */
export function treeOutcome(t: TreeRead, o: OutcomeArg, pg: PageSeen, english: boolean): Partial<OutcomeFacts> {
  const N = t.nodes;
  const top = N.filter((n) => n.parent < 0).map((n) => n.i);
  if (o.kind === "reach") return { reach: treeNameOn(t, o.target, false, pg, english).fact };
  const placed = o.place && nameWordsOf(o.place).length ? treeNameOn(t, o.place, true, pg, english) : undefined;
  const out: Partial<OutcomeFacts> = placed ? { place: placed.fact } : {};
  if (placed && !placed.roots) return out;
  const roots = placed?.roots ?? top;
  const side = Boolean(placed);
  if (o.kind === "text") {
    const words = scopeWordsOf(o.scope);
    const lines = (words.length ? treeSection(N, roots, side, words) : undefined) ?? shownLines(N, roots, { side });
    const where = lines.join("\n");
    // The page's words as runs too, a few lines glued ("£" and "20" in their own spans), and all of them joined by
    // spaces: what the tree splits apart.
    const glued = [lines.join(" "), ...lines.map((_, k) => lines.slice(k, k + 4).join(""))];
    const unshown = unshownLines(N, roots).join("\n");
    const holds = (hay: string) => hasWords(hay, o.target) && (!o.value || hasWords(hay, o.value));
    const shows = holds(where);
    if (shows) out.shows = true;
    // Not shown only when the words stand in a field or an unchosen option, and no glued run of the page's own lines holds them (a split price: the DOM decides).
    else if ((hasWords(unshown, o.target) || (o.value && hasWords(unshown, o.value) && hasWords(where, o.target))) && !glued.some(holds)) out.shows = false;
    if (o.exact?.length) {
      const seen = (src: string, hay: string) => new RegExp(src, "iu").test(normWords(hay));
      const ex = o.exact.map((src) => (seen(src, where) ? true : glued.some((g) => seen(src, g)) ? undefined : seen(src, unshown) ? false : undefined));
      // Only what the tree can say: a word it can't place is left to the DOM's reading.
      if (ex.every((x) => x !== undefined)) out.exactShown = ex as boolean[];
      else if (ex.some((x) => x === false)) out.exactShown = ex.map((x) => x !== false);
    }
    return out;
  }
  const within = roots.flatMap((r) => [r, ...descendants(N, r)]).map((k) => N[k]!).filter((n) => !n.framed);
  if (o.kind === "value") {
    const fields = within.filter((n) => FIELD_VALUE_ROLES.has(n.role) && n.name && hasWords(n.name, o.target));
    if (fields.length) {
      out.values = fields.map((n) => (n.chosen ? n.chosen.join(", ") : (n.value ?? "")));
      out.labels = fields.map((n) => n.name);
    }
    return out;
  }
  if (o.kind === "state") {
    const states: string[] = [];
    const native: string[][] = [];
    const want = normWords(o.target);
    const bare = (s: string) => normWords(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !KIND_WORDS.includes(w)).join(" ");
    for (const box of within.filter((n) => n.role === "combobox" || n.role === "listbox")) {
      const opts = descendants(N, box.i).map((k) => N[k]!).filter((n) => n.role === "option" && (normWords(n.name) === want || (bare(o.target) !== "" && bare(n.name) === bare(o.target))));
      if (opts.length === 1) native.push([opts[0]!.states.selected ? "selected" : "not selected", opts[0]!.states.disabled || box.states.disabled ? "disabled" : "enabled"]);
      if (box.name && hasWords(box.name, o.target)) states.push(box.states.disabled ? "disabled" : "enabled");
    }
    const controls = within.filter((n) => TREE_STATES.has(n.role) && n.role !== "combobox" && n.role !== "listbox" && !(n.role === "option" && ancestors(N, n.i).some((a) => N[a]!.role === "combobox" || N[a]!.role === "listbox")) && hasWords(n.name, o.target));
    // The controls named as the target (its exact name, or that name without kind words) when there are any:
    // "Email notifications" never stands for "Notifications" beside a "Notifications" switch. Else any naming it, as the DOM reads.
    const exactly = controls.filter((n) => normWords(n.name) === want || (bare(o.target) !== "" && bare(n.name) === bare(o.target)));
    for (const n of exactly.length ? exactly : controls) {
      if (["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"].includes(n.role) && n.states.checked !== "mixed") states.push(n.states.checked === true ? "checked" : "unchecked");
      if (n.states.selected === true) states.push("selected");
      if (n.states.pressed === true) states.push("pressed");
      if (n.states.expanded === true) states.push("expanded");
      if (n.states.expanded === false) states.push("collapsed");
      states.push(n.states.disabled ? "disabled" : "enabled");
    }
    if (native.length && native.every((x) => x.join() === native[0]!.join())) states.push(...native[0]!);
    out.states = states;
    return out;
  }
  return out;
}

/** A state the tree never writes (Playwright writes [expanded] only when true): left to the DOM's reading. */
const TREE_BLIND_STATES = new Set(["collapsed"]);

/**
 * One outcome judged by both readings, by polarity (the end check's LIFT side):
 * - held only when the DOM reading AND the tree's both hold it (a reading too loose, measured: false, in either
 *   stays loose);
 * - not held when EITHER says it doesn't (contrary evidence from one set of eyes is enough);
 * - a failed or empty snapshot: nothing is held (unmeasured), contrary DOM evidence still counts.
 * Facts with no tree reading at all (built by hand, `tree` absent) are read as the DOM's alone.
 */
export function bothEyes(o: GoalOutcome, f: PageFacts | undefined, i: number, card: Pick<GoalCard, "tokens"> & { goal?: string; actions?: readonly string[] }, extra: { downloaded?: boolean; reachOnly?: boolean; /** The end page is the start page's own document (PageSeen.doc): inPagePlace may then lift a place's contrary. */ stayed?: boolean } = {}): OutcomeState {
  const dom = outcomeState(o, f?.outcomes[i], card, extra);
  const tree = treeState(o, f, i, card, extra);
  const s = joinEyes(dom, tree, f);
  // Unmeasured where either reading may see the place translated: that marker is kept (translatedOnly).
  return s.held === undefined && !s.foreign && (dom.foreign || (typeof tree !== "string" && tree.foreign)) ? { ...s, foreign: true } : s;
}

function joinEyes(dom: OutcomeState, tree: OutcomeState | "none" | "failed", f: PageFacts | undefined): OutcomeState {
  if (tree === "none" || dom.held === false) return dom;
  if (tree === "failed") return dom.held === true ? { held: undefined, why: `the page's accessibility tree couldn't be read (${f?.tree?.why ?? "no snapshot"}), so ${dom.why} isn't measured by both readings` } : dom;
  if (tree.held === false) return { held: false, why: `${tree.why} (as the page's accessibility tree reads it)`, ...(tree.shown !== undefined ? { shown: tree.shown } : {}) };
  if (dom.held === true && tree.held === true) return { ...dom, ...(dom.measured === false || tree.measured === false ? { measured: false as const } : {}) };
  if (dom.held === true) return { held: undefined, why: `the page's two readings disagree: ${dom.why}, but in its accessibility tree ${tree.why}` };
  return dom;
}

/** Every reading's state of one outcome, for a guard that fires on either (held on the start page, before the last action). */
export function eitherEyes(o: GoalOutcome, f: PageFacts | undefined, i: number, card: Pick<GoalCard, "tokens"> & { goal?: string; actions?: readonly string[] }, extra: { downloaded?: boolean; reachOnly?: boolean; /** The end page is the start page's own document (PageSeen.doc): inPagePlace may then lift a place's contrary. */ stayed?: boolean } = {}): OutcomeState[] {
  const dom = outcomeState(o, f?.outcomes[i], card, extra);
  const tree = treeState(o, f, i, card, extra);
  return typeof tree === "string" ? [dom] : [dom, tree];
}

/** The tree's own state of one outcome: none read ("none"), a failed snapshot ("failed"), or the state on the tree's facts laid over the DOM's. */
function treeState(o: GoalOutcome, f: PageFacts | undefined, i: number, card: Pick<GoalCard, "tokens"> & { goal?: string; actions?: readonly string[] }, extra: { downloaded?: boolean; reachOnly?: boolean; /** The end page is the start page's own document (PageSeen.doc): inPagePlace may then lift a place's contrary. */ stayed?: boolean }): OutcomeState | "none" | "failed" {
  if (!f?.tree || o.kind === "download") return "none";
  if (!f.tree.ok) return "failed";
  const t = f.tree.outcomes[i];
  if (!t) return "failed";
  if (o.kind === "state" && TREE_BLIND_STATES.has(STATE_WORD[normWords(o.value ?? "")] ?? normWords(o.value ?? ""))) {
    const { states: _blind, ...rest } = t;
    return outcomeState(o, { ...f.outcomes[i]!, ...rest }, card, extra);
  }
  return outcomeState(o, { ...f.outcomes[i]!, ...t }, card, extra);
}

/** pageFacts with leadHolds in front of it: what readCardFacts runs in the page (leadIn calls leadHolds). */
const PAGE_FACTS = new Function("arg", `${leadHolds.toString()} return (${pageFacts.toString()})(arg);`) as typeof pageFacts;

/** The goal is written in English (its own grammar words): only then may a page in another language be read as the place translated (PlaceFact.foreign). */
const ENGLISH_GOAL = /(?:^|[^\p{L}])(?:the|and|of|to|is|are|check|open|that|with|page|shows?)(?:$|[^\p{L}])/iu;

/**
 * Read the facts for a card's outcomes on a page, or nothing when it can't be read: the DOM reading (pageFacts) and
 * the accessibility tree's (treeOutcome) of the same moment. `yaml`: a snapshot (ariaSnapshot ai mode) already taken
 * at this moment, read instead of taking another; otherwise one snapshot is taken. A failed one is `tree.ok: false`.
 */
export async function readCardFacts(page: Page, card: GoalCard, o: { yaml?: string; /** A guide's run (RunOptions.guide): pageFacts' `lead`. */ guide?: boolean } = {}): Promise<PageFacts | undefined> {
  if (!readOutcomes(card).length) return undefined;
  const arg = {
    outcomes: readOutcomes(card).map((o) => {
      const target = o.kind === "value" ? labelTarget(o.target) : o.kind === "state" ? stateTarget(o.target) : o.target;
      const exact = o.kind === "text" ? exactTokens(o, card.tokens).map(exactRe) : [];
      return { kind: o.kind, target, ...(o.value && o.kind === "text" ? { value: o.value } : {}), ...(o.scope ? { scope: o.scope } : {}), ...(o.place ? { place: o.place } : {}), ...(exact.length ? { exact } : {}), ...(o.kind === "count" && o.side ? { side: o.side } : {}), ...(rowKeyed(o, card) ? { rowKey: true as const } : {}) };
    }),
    sideWords: { left: LEFT_ALTS, done: DONE_ALTS },
    itemNouns: ITEM_NOUNS,
    structural: STRUCTURAL,
    kinds: KIND_WORDS,
    grammar: GRAMMAR_WORDS,
    shared: SHARED_HOSTS,
    english: ENGLISH_GOAL.test(card.goal ?? ""),
    // treeread.ts's region words: the DOM's region labels (labelsSide) must be the tree's (labelsRegion).
    regionWords: REGION_WORDS,
    negations: LEAD_NEGATIONS,
    ...(o.guide ? { lead: true } : {}),
  };
  const dom = await page.evaluate(PAGE_FACTS, arg).catch(() => undefined);
  if (!dom) return undefined;
  // An option asked "selected": read on the whole page too, as the step check reads it (optionChosen).
  for (const [i, a] of arg.outcomes.entries()) if (asksSelected(readOutcomes(card)[i]!) && dom.outcomes[i]) {
    dom.outcomes[i]!.chosen = (await optionChosen(page, a.target).catch(() => ({ ok: false, unsure: true as const, found: `the controls named ${quote(a.target)} couldn't be read` }))) ?? { ok: false, found: `no control named ${quote(a.target)} shows as an option` };
  }
  const yaml = o.yaml ?? (await page.ariaSnapshot({ mode: "ai", timeout: 5000 }).catch(() => ""));
  const facts = withTree(dom, yaml, arg.outcomes, arg.english, page.url());
  const contrary = textContraries(facts, arg.outcomes);
  if (!contrary.length) return facts;
  // A text outcome whose words the main page lacks may stand in a same-site frame (a demo inside an iframe): read there.
  const frames: string[] = [];
  for (const f of page.frames().filter((f) => f !== page.mainFrame()).slice(0, 12)) {
    if (!onSite(ownerAddress(f), page.url())) continue;
    // Only a frame a person sees: its element drawn, of some size, and not hidden from anyone (a helper frame's
    // template text never counts). Its words are read as drawn (deepText), never what was typed.
    const el = await f.frameElement().catch(() => undefined);
    if (!el || !(await el.evaluate(frameDrawn).catch(() => false))) continue;
    const t = await f.evaluate(deepText).catch(() => "");
    if (t.trim()) frames.push(t);
  }
  return framedUnmeasured(facts, arg.outcomes, frames);
}

/**
 * Runs in the page, on a frame's own element: whether a person sees the frame (outcome.ts readCardFacts). It is drawn
 * with some width and height, and neither it nor anything around it is display:none, visibility:hidden, fully
 * transparent, inert or aria-hidden. Self-contained.
 */
export function frameDrawn(el: Element): boolean {
  if (![...el.getClientRects()].some((r) => r.width >= 2 && r.height >= 2)) return false;
  for (let a: Element | null = el; a; a = a.parentElement) {
    if (a.hasAttribute("inert") || a.getAttribute("aria-hidden") === "true" || a.hasAttribute("hidden")) return false;
    const st = getComputedStyle(a);
    if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse" || Number(st.opacity) === 0) return false;
  }
  return true;
}

/** The text outcomes the DOM or the tree reads as not shown (a word or an exact token missing): their indexes. */
function textContraries(f: PageFacts, outcomes: readonly OutcomeArg[]): number[] {
  const no = (x: Partial<OutcomeFacts> | undefined) => Boolean(x && (x.shows === false || x.exactShown?.some((v) => v === false)));
  return outcomes.map((a, i) => (a.kind === "text" && (no(f.outcomes[i]) || no(f.tree?.outcomes[i])) ? i : -1)).filter((i) => i >= 0);
}

/**
 * Facts whose text outcome the main page lacks but a same-site frame's text shows (its words, and every exact token the
 * main page lacked): that outcome is unmeasured there, never contrary and never held (its section can't be read across
 * the frame). Words absent from every frame stay a contrary. Pure.
 */
export function framedUnmeasured(f: PageFacts, outcomes: readonly OutcomeArg[], frames: readonly string[]): PageFacts {
  if (!frames.length) return f;
  const idx = textContraries(f, outcomes);
  if (!idx.length) return f;
  const inFrame = (i: number) => {
    const a = outcomes[i]!;
    // A section or a place the outcome names can't be read across the frame: its contrary stays.
    if (a.scope?.trim() || a.place?.trim()) return false;
    return frames.some((t) => {
      const words = hasWords(t, a.target) && (!a.value || hasWords(t, a.value));
      const exact = (a.exact ?? []).every((src) => new RegExp(src, "iu").test(normWords(t)));
      return words && exact;
    });
  };
  const blank = (x: Partial<OutcomeFacts>): Partial<OutcomeFacts> => {
    const { shows: _s, exactShown: _e, ...rest } = x;
    return rest;
  };
  const hit = new Set(idx.filter(inFrame));
  if (!hit.size) return f;
  return {
    ...f,
    outcomes: f.outcomes.map((x, i) => (hit.has(i) ? (blank(x) as OutcomeFacts) : x)),
    ...(f.tree ? { tree: { ...f.tree, outcomes: f.tree.outcomes.map((x, i) => (hit.has(i) ? blank(x) : x)) } } : {}),
  };
}

/** The DOM's facts with the tree's reading of `yaml` laid beside them (pure: tested from YAML alone). */
export function withTree(dom: PageFacts, yaml: string, outcomes: readonly OutcomeArg[], english: boolean, url = ""): PageFacts {
  const pg: PageSeen = dom.page ?? { title: "", lang: "", sites: [], siteWords: [], address: "", path: "", current: [] };
  const read = parseTree(yaml, pg.title, url);
  if (!read.ok) return { ...dom, tree: { ok: false, why: read.why ?? "no snapshot", outcomes: [] } };
  return { ...dom, tree: { ok: true, outcomes: outcomes.map((a) => treeOutcome(read, a, pg, english)) } };
}
/** A state outcome asking that an option is the chosen one ("Yearly option" selected). */
const asksSelected = (o: GoalOutcome): boolean => o.kind === "state" && (STATE_WORD[normWords(o.value ?? "")] ?? normWords(o.value ?? "")) === "selected";

/** A control's name without its kind word ("Notifications switch" is the control "Notifications"). */
const stateTarget = (t: string) => {
  const words = t.split(/\s+/);
  const kept = words.filter((w) => !KIND_WORDS.includes(w.toLowerCase().replace(/[^\p{L}]/gu, "")));
  return kept.length ? kept.join(" ") : t;
};

/** How long after an action's after-read the next action's before-read may reuse it (OutcomeWatch.before). */
export const REUSE_MS = 400;

/**
 * Runs in the page: one hash of the page as the card reads it, its whole DOM (every attribute: aria states,
 * classes, styles, text, open shadow roots) and what the DOM doesn't write (each field's value, each check, each choice, focus).
 * Self-contained.
 */
export function watchSig(): string {
  let h = 2166136261;
  const add = (s: string) => {
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    h = Math.imul(h ^ 10, 16777619);
  };
  add(document.title);
  add(document.documentElement?.outerHTML ?? "");
  // Open shadow roots, which outerHTML leaves out and the tree reads (nested ones too), and every field's state.
  const roots: ParentNode[] = [document];
  for (let r = roots.shift(); r; r = roots.shift()) {
    for (const el of Array.from(r.querySelectorAll("*"))) {
      if (el instanceof HTMLInputElement) add(`${el.value}|${el.checked}|${el.indeterminate}|${el.disabled}`);
      else if (el instanceof HTMLTextAreaElement) add(`${el.value}|${el.disabled}`);
      else if (el instanceof HTMLSelectElement) add(`${el.selectedIndex}|${el.disabled}`);
      else if (el instanceof HTMLOptionElement) add(`${el.selected}`);
      if (!el.shadowRoot) continue;
      add(el.shadowRoot.innerHTML);
      roots.push(el.shadowRoot);
    }
  }
  add(document.activeElement?.tagName ?? "");
  return `${document.documentElement?.outerHTML.length ?? 0}:${(h >>> 0).toString(36)}`;
}

/**
 * Runs in the page, self-contained: a hash of what the page shows a person, only to tell whether a second read is
 * worth taking: its title, its text with every run of digits read as one (a clock, a counter), and each field's
 * value, check and choice. Attributes, classes and focus are left out.
 */
export function shapeSig(): string {
  let h = 2166136261;
  const add = (s: string) => {
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    h = Math.imul(h ^ 10, 16777619);
  };
  add(document.title);
  add((document.body?.innerText ?? "").replace(/\d+/g, "#"));
  for (const el of Array.from(document.querySelectorAll("input, textarea, select"))) {
    if (el instanceof HTMLInputElement) add(`${el.value}|${el.checked}`);
    else if (el instanceof HTMLTextAreaElement) add(el.value);
    else if (el instanceof HTMLSelectElement) add(String(el.selectedIndex));
  }
  return (h >>> 0).toString(36);
}

/** How long the end page is given to settle before its second read, when its shape changed while it was read. */
export const SETTLE_MS = 500;

/**
 * The end check over two reads of the end page (the second only when its shape changed during the first): contrary
 * evidence in either read lowers; held only when both held (measured only when both were); a status that changed
 * between them is no one moment's, so unmeasured. Pure.
 */
export function steadyGate(a: CardGate, b?: CardGate): CardGate {
  if (!b) return a;
  if (a.status === "not_held") return a;
  if (b.status === "not_held") return b;
  if (a.status === "held" && b.status === "held") return { ...b, measured: a.measured && b.measured };
  if (a.status !== b.status) return { status: "unmeasured", why: "the goal's outcome changed on the end page while it was read, so it isn't measured on one moment" };
  return b;
}

/**
 * What a run with a goal card watches: the start page, the page right before each action, and which of
 * those came before an action that worked. run.ts calls atStart once, before() and did() around each action.
 */
export class OutcomeWatch {
  start: PageFacts | undefined;
  beforeLast: PageFacts | undefined;
  afterLast: PageFacts | undefined;
  actionsDone = 0;
  private started = false;
  readonly card: GoalCard;
  /** A guide's run (RunOptions.guide): readCardFacts' `guide`. */
  private readonly guide: boolean;
  constructor(card: GoalCard, o: { guide?: boolean } = {}) {
    this.card = card;
    this.guide = o.guide === true;
  }
  async atStart(page: Page): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.start = await readCardFacts(page, this.card, { guide: this.guide });
  }
  /** The page read right after the last action that worked, kept for the next before() while the page stays as it was. */
  private lastAfter: { facts: PageFacts; url: string; at: number; sig: string } | undefined;
  /** How many reads before() saved by reusing the reading after the last action (for tests and the run's log). */
  reused = 0;
  /**
   * Read right before an action (nothing kept until it worked). The page read right after the action before it
   * stands in for a new read only when it is the same moment: the same address, within REUSE_MS, and the page's
   * whole DOM and every field's value, check and choice the same (watchSig) both around that read and now.
   */
  async before(page: Page): Promise<PageFacts | undefined> {
    if (!this.started) await this.atStart(page);
    const last = this.lastAfter;
    this.lastAfter = undefined;
    if (last && page.url() === last.url && Date.now() - last.at <= REUSE_MS) {
      const sig = await page.evaluate(watchSig).catch(() => undefined);
      if (sig !== undefined && sig === last.sig) {
        this.reused++;
        return last.facts;
      }
    }
    return readCardFacts(page, this.card, { guide: this.guide });
  }
  /** The action read before worked: it is now the run's last successful action (the page after it read once it settled). */
  async did(seen: PageFacts | undefined, page?: Page): Promise<void> {
    this.actionsDone++;
    this.beforeLast = seen;
    this.lastAfter = undefined;
    if (!page) {
      this.afterLast = undefined;
      return;
    }
    const sigBefore = await page.evaluate(watchSig).catch(() => undefined);
    this.afterLast = await readCardFacts(page, this.card, { guide: this.guide });
    const sigAfter = await page.evaluate(watchSig).catch(() => undefined);
    // Kept only when the page didn't change while it was read: then the reading is of one moment.
    if (this.afterLast && sigBefore !== undefined && sigBefore === sigAfter) this.lastAfter = { facts: this.afterLast, url: page.url(), at: Date.now(), sig: sigAfter };
  }
  /**
   * The final check on the page as it is now (the end page). The page's shape (shapeSig) is read around the reading:
   * when it changed, or couldn't be read, the page is read once more after SETTLE_MS and the two checks are joined
   * by steadyGate (a carousel or a clock only costs that second read; only the card's own result changing lowers).
   */
  async gate(page: Page, o: Omit<GateInput, "card" | "end" | "start" | "beforeLast" | "afterLast" | "actionsDone">): Promise<CardGate> {
    const at = (end: PageFacts | undefined) => cardGate({ card: this.card, end, start: this.start, beforeLast: this.beforeLast, afterLast: this.afterLast, actionsDone: this.actionsDone, ...o, write: o.write || this.card.effect === "write" });
    const s1 = await page.evaluate(shapeSig).catch(() => undefined);
    const g1 = at(await readCardFacts(page, this.card, { guide: this.guide }));
    const s2 = await page.evaluate(shapeSig).catch(() => undefined);
    if (s1 !== undefined && s1 === s2) return g1;
    await page.waitForTimeout(SETTLE_MS).catch(() => {});
    return steadyGate(g1, at(await readCardFacts(page, this.card, { guide: this.guide })));
  }
}

/** What the last step says when the goal card's final check measured the goal's claim on the end page. */
export const cardMeasured = (why: string) => `measured on the end page by the goal's own outcome: ${why}`;
/** What a PASS becomes when the goal card's final check found the end page contradicting the goal. */
export const cardNotHeld = (why: string) => `every step's check held, but the goal's own outcome doesn't hold on the end page: ${why}`;
