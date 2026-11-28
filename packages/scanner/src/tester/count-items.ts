/**
 * A count of items that can see list items (wave 2, change 8 of the same-test-same-answer plan).
 *
 * A list item, a table row's cells or a tree item often has no accessible name of its own (an <li>
 * never takes a name from its words; a row's name is all its cells and buttons: "pears Delete"), so a
 * count by role and name finds 0 on a page that plainly shows the item. Here such a count is measured
 * again by each item's OWN visible text: the item's words with its controls' words left out (a "Delete"
 * button, a checkbox, an edit box), hidden words left out, a nested list left out, and a trailing
 * symbol (a "×" drawn beside it) trimmed. The item matches only when that text is the name, whole: never
 * page text, a heading, a footer counter, a box's value, a hidden twin or a longer word ("pearson").
 *
 * An item whose own words are the name plus a badge or price drawn in elements of their own ("pears New",
 * "<span>pears</span> <span>£2.10</span>") is that item too: one of its parts is the name, whole. An item
 * moved off the page (left:-10000px) or clipped to 1px is hidden, as screen-reader-only copies are.
 *
 * "Only" means only (markOnly, for the check's `only`): for a goal or step that says only that item is
 * listed, the count holds only when the matching items are all in one list AND that list, and every other
 * list of the same results region (grouped results: one list per group), shows no other item. A broken
 * filter that leaves apples and pears both listed FAILS "only pears is listed".
 *
 * The words showing somewhere while no item says them whole is "couldn't be measured" (NOT SURE),
 * never a PASS and never a weaker words-on-the-page check.
 */
import type { Check, PlannedStep } from "./types.ts";

/** Roles whose elements are items of a list, a table, a tree or a listbox: the ones counted by their own text. */
export const ITEM_ROLES: ReadonlySet<string> = new Set(["listitem", "row", "cell", "gridcell", "treeitem", "option", "article", "term", "definition"]);

/** One element of the role, as the page draws it. */
export interface ItemFact {
  /** Shown: a box on screen, not visibility:hidden, not see-through. */
  shown: boolean;
  /** Its own visible words: controls', hidden and nested lists' words left out, spaces folded. */
  text: string;
  /** Where its list is in the page (a path of child places from the document), "" when it has none. */
  box: string;
  /** A table's header row (column headers only): not an item of the list. */
  head: boolean;
  /** Its words in the pieces the page draws apart (a text run each): "pears" and "New" for "pears <span>New</span>". */
  parts?: string[];
  /** The results region its list shares with other lists (grouped results), "" when none: where "only" also looks. */
  group?: string;
  /** An option of a native <select>: shown when the select is (nativeOptionShown), its text its own label. */
  native?: true;
}

/**
 * Runs in the page on the elements of one role (from getByRole): each one's facts. Self-contained.
 * Reads only; changes nothing on the page.
 */
export function itemFacts(els: Element[]): ItemFact[] {
  const LISTS = "ul,ol,menu,dl,table,[role=list],[role=listbox],[role=grid],[role=treegrid],[role=table],[role=tree],[role=feed],[role=group]";
  const CONTROLS = "script,style,template,noscript,textarea,select,input,button,svg,[role=button],[role=checkbox],[role=switch],[role=radio],[role=slider],[role=spinbutton],[role=combobox],[role=menu],[role=menubar],[role=toolbar],[role=textbox],[contenteditable]:not([contenteditable=false])";
  const hiddenEl = (el: Element) => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse" || Number(st.opacity) === 0) return true;
    // A visually hidden copy for screen readers only (a 1px clipped box).
    const r = el.getBoundingClientRect();
    if (st.display === "contents") return false;
    if (r.width <= 1 && r.height <= 1 && (st.overflow === "hidden" || st.clip !== "auto" || st.clipPath !== "none")) return true;
    // Moved off the page, where no scroll reaches (left:-10000px): hidden as a screen-reader-only copy is.
    return (r.width > 0 || r.height > 0) && (r.right + window.scrollX <= 0 || r.bottom + window.scrollY <= 0);
  };
  const partsOf = (root: Element): string[] => {
    const out: string[] = [];
    const walk = (n: Node) => {
      for (const c of Array.from(n.childNodes)) {
        if (c.nodeType === 3) {
          const t = (c as Text).data.replace(/\s+/g, " ").trim();
          if (t) out.push(t);
        } else if (c.nodeType === 1) {
          const el = c as Element;
          if (el.matches(CONTROLS) || el.matches(LISTS) || hiddenEl(el)) continue;
          walk(el);
        }
      }
      const sr = (n as Element).shadowRoot;
      if (sr) walk(sr);
    };
    walk(root);
    return out.slice(0, 20);
  };
  const ownText = (root: Element): string => {
    const out: string[] = [];
    const walk = (n: Node) => {
      for (const c of Array.from(n.childNodes)) {
        if (c.nodeType === 3) out.push((c as Text).data);
        else if (c.nodeType === 1) {
          const el = c as Element;
          if (el.matches(CONTROLS) || el.matches(LISTS) || hiddenEl(el)) continue;
          // A block inside the item (a <div>, <p>) is its own line: words never run together across it.
          out.push(" ");
          walk(el);
          out.push(" ");
        }
      }
      const sr = (n as Element).shadowRoot;
      if (sr) walk(sr);
    };
    walk(root);
    return out.join("").replace(/\s+/g, " ").trim();
  };
  const pathOf = (el: Element | null): string => {
    const parts: string[] = [];
    let n: Node | null = el;
    while (n && n.nodeType === 1) {
      const p: Node | null = n.parentNode;
      if (!p) break;
      if (p.nodeType === 11) {
        // Into a shadow root: its host, marked.
        parts.push("s");
        n = (p as ShadowRoot).host;
        continue;
      }
      parts.push(String(Array.prototype.indexOf.call(p.childNodes, n)));
      n = p;
    }
    return parts.reverse().join(".");
  };
  const listOf = (el: Element): Element | null => {
    let n: Node | null = el.parentNode;
    while (n) {
      if (n.nodeType === 1 && (n as Element).matches(LISTS)) return n as Element;
      n = n.nodeType === 11 ? (n as ShadowRoot).host : n.parentNode;
    }
    return null;
  };
  /** The nearest box around a list that holds another list with items (one list per group of results), below the page's main. */
  const groups = new Map<Element, string>();
  const groupOf = (list: Element): string => {
    const known = groups.get(list);
    if (known !== undefined) return known;
    let g = "";
    for (let n = list.parentElement; n && n !== document.body && !n.matches("html,main,[role=main]"); n = n.parentElement) {
      const other = Array.from(n.querySelectorAll(LISTS)).some((o) => o !== list && !o.contains(list) && !list.contains(o) && o.querySelector("li,[role=listitem],[role=row],[role=option],[role=treeitem]"));
      if (other) {
        g = pathOf(n);
        break;
      }
    }
    groups.set(list, g);
    return g;
  };
  /**
   * An option of a native <select> paints no box while the select is closed, yet it is what the select offers:
   * shown when the select is (a box of its own, nothing around it hidden, not inert or hidden from assistive
   * tech), and neither the option nor its group is hidden (the hidden attribute, display:none). Nothing
   * for any other element. The same rule as nativeOptionShown, which runs on its own.
   */
  const nativeShown = (el: Element): boolean | undefined => {
    const sel = el instanceof HTMLOptionElement ? el.closest("select") : null;
    if (!(sel instanceof HTMLSelectElement)) return undefined;
    for (let a: Element | null = el; a && a !== sel; a = a.parentElement) if (a.hasAttribute("hidden") || getComputedStyle(a).display === "none") return false;
    if (sel.closest("[inert],[aria-hidden=true]")) return false;
    if (!Array.from(sel.getClientRects()).some((r) => r.width > 0 && r.height > 0)) return false;
    for (let a: Element | null = sel; a; a = a.parentElement) if (hiddenEl(a)) return false;
    return true;
  };
  return els.slice(0, 500).map((el) => {
    const native = nativeShown(el);
    const rects = Array.from(el.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    let shown = native ?? rects.length > 0;
    if (native === undefined) for (let a: Element | null = el; shown && a; a = a.parentElement) if (hiddenEl(a)) shown = false;
    const list = listOf(el);
    const head = el.querySelector("th,[role=columnheader]") !== null && el.querySelector("td,[role=cell],[role=gridcell],[role=rowheader]") === null;
    // A native option's words are its label, whole (what the select lists for it).
    const text = native === undefined ? ownText(el) : (el as HTMLOptionElement).label.replace(/\s+/g, " ").trim();
    return { shown, text, box: list ? pathOf(list) : "", head, parts: native === undefined ? partsOf(el) : [text], group: list ? groupOf(list) : "", ...(native === undefined ? {} : { native: true as const }) };
  });
}

/**
 * Runs in the page on elements (from getByRole "option"): for each, whether it is an option of a native
 * <select> that counts as shown: the select is shown (a box of its own, nothing around it hidden by
 * display, visibility or opacity, not inert, not hidden from assistive tech, not a 1px or off-page copy),
 * and neither the option nor its group is hidden. A closed select paints none of its options, but they
 * are what it offers. False for any other element (a custom list's option is shown only when it is drawn).
 * Self-contained: the same rule as itemFacts uses.
 */
export function nativeOptionShown(els: Element[]): boolean[] {
  const hiddenEl = (el: Element) => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse" || Number(st.opacity) === 0) return true;
    const r = el.getBoundingClientRect();
    if (st.display === "contents") return false;
    if (r.width <= 1 && r.height <= 1 && (st.overflow === "hidden" || st.clip !== "auto" || st.clipPath !== "none")) return true;
    return (r.width > 0 || r.height > 0) && (r.right + window.scrollX <= 0 || r.bottom + window.scrollY <= 0);
  };
  return els.slice(0, 500).map((el) => {
    const sel = el instanceof HTMLOptionElement ? el.closest("select") : null;
    if (!(sel instanceof HTMLSelectElement)) return false;
    for (let a: Element | null = el; a && a !== sel; a = a.parentElement) if (a.hasAttribute("hidden") || getComputedStyle(a).display === "none") return false;
    if (sel.closest("[inert],[aria-hidden=true]")) return false;
    if (!Array.from(sel.getClientRects()).some((r) => r.width > 0 && r.height > 0)) return false;
    for (let a: Element | null = sel; a; a = a.parentElement) if (hiddenEl(a)) return false;
    return true;
  });
}

/** Symbols drawn at an item's edge ("pears ×", "✓ pears"): trimmed before the item's text is matched whole. */
export function trimEdgeSymbols(s: string): string {
  return s.replace(/^[\s\p{Sm}\p{So}\p{Sk}]+|[\s\p{Sm}\p{So}\p{Sk}]+$/gu, "");
}

/** Whether an item's own text is the name, whole (case and spaces aside), after trimming edge symbols. Pure. */
export function itemIs(text: string, name: string): boolean {
  const want = name.replace(/\s+/g, " ").trim().toLowerCase();
  if (!want) return false;
  const have = text.replace(/\s+/g, " ").trim().toLowerCase();
  return have === want || trimEdgeSymbols(have) === want || trimEdgeSymbols(have) === trimEdgeSymbols(want);
}

/** Whether an item is the name: its own words whole, or one of the pieces it draws apart ("pears" beside a "New" badge or a price). Pure. */
export function itemNames(f: Pick<ItemFact, "text" | "parts">, name: string): boolean {
  return itemIs(f.text, name) || (f.parts ?? []).some((p) => itemIs(p, name));
}

/** The visible text has the name as whole words ("Showing: pears" has "pears"; "pearson" hasn't). Pure. */
export function wordsIn(text: string, name: string): boolean {
  const want = name.replace(/\s+/g, " ").trim();
  if (!want) return false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}])`, "iu");
  return re.test(text);
}

/** What one count by the items' own text measured. */
export type ItemCount =
  | { how: "measured"; ok: true; found: string }
  | { how: "measured"; ok: false; found: string }
  | { how: "unsure"; found: string };

/**
 * The count from the facts of every element of the role (in page order, frames' facts after the page's,
 * each frame's boxes kept apart by a prefix): how many shown items are the name whole, and with `only`,
 * whether their one list shows no other item. `wordsShown`: the name's words show somewhere on the page.
 * Pure.
 */
export function countByOwnText(facts: readonly ItemFact[], a: { role: string; name: string; count: number; only?: boolean; wordsShown: boolean }): ItemCount {
  const items = facts.filter((f) => f.shown && !f.head);
  const hits = items.filter((f) => itemNames(f, a.name));
  const plural = (n: number) => (n === 1 ? a.role : `${a.role}s`);
  if (!hits.length) {
    if (a.wordsShown) return { how: "unsure", found: `"${a.name}" shows on the page, but no ${a.role} showing says just "${a.name}" (by its own words), so how many there are couldn't be measured` };
    return { how: "measured", ok: false, found: `0 ${plural(0)} showing ${a.name.includes(" ") ? "say" : "says"} "${a.name}", and exactly ${a.count} must` };
  }
  if (hits.length !== a.count) return { how: "measured", ok: false, found: `${hits.length} ${plural(hits.length)} showing say "${a.name}" (each by its own words), and exactly ${a.count} must` };
  if (a.only) return onlyInOneList(items, hits, a);
  return { how: "measured", ok: true, found: `measured by each ${a.role}'s own words (the ${plural(2)} have no names of their own): ${hits.length} say${hits.length === 1 ? "s" : ""} "${a.name}"` };
}

/**
 * "Only": the matching items are all in one list, and that list shows nothing else. Matches in
 * several lists (or in none) can't be told apart from the rest: NOT SURE. Pure.
 */
export function onlyInOneList(items: readonly ItemFact[], hits: readonly ItemFact[], a: { role: string; name: string; count: number }): ItemCount {
  const boxes = new Set(hits.map((h) => h.box));
  if (boxes.size !== 1 || hits[0]!.box === "") return { how: "unsure", found: `the ${a.role}s saying "${a.name}" aren't all in one list, so whether only ${a.count === 1 ? "it shows" : "they show"} in theirs couldn't be measured` };
  const box = hits[0]!.box;
  const group = hits[0]!.group ?? "";
  // Its list, and every list of the same results region (grouped results): "only" is about all the results shown.
  const inList = items.filter((f) => f.box === box || (group !== "" && f.group === group));
  const others = inList.filter((f) => !itemNames(f, a.name));
  if (others.length) {
    const said = others.slice(0, 5).map((o) => `"${o.text.slice(0, 40)}"`).join(", ");
    return { how: "measured", ok: false, found: `the list shows ${inList.length} ${inList.length === 1 ? a.role : `${a.role}s`}, not only "${a.name}": also ${said}${others.length > 5 ? "…" : ""}` };
  }
  return { how: "measured", ok: true, found: `measured: the list shows only "${a.name}" (${hits.length} ${hits.length === 1 ? a.role : `${a.role}s`}, nothing else)` };
}

/** Words that make a claim exclusive ("only pears is listed", "nothing else", "no other item"). Not "not only". */
const ONLY = /(?<!\bnot\s)\bonly\b|\bnothing else\b|\bno other\b|\bnone other\b|\bsolely\b|\bexclusively\b|\bthe sole\b/i;

/** The clauses of a sentence: split at sentence ends, semicolons, commas and "and"/"then". */
const clausesOf = (s: string) =>
  s
    .split(/[.;!?]\s+|,\s*|\s+(?:and|then)\s+(?!(?:nothing|no|none)\s+(?:else|other)\b)/i)
    .map((c) => c.trim())
    .filter(Boolean);

/** Whether some clause of the words says only, about the name (whole words). Pure. */
export function saysOnly(words: string, name: string): boolean {
  return clausesOf(words).some((c) => ONLY.test(c) && wordsIn(c, name));
}

type CountCheck = Extract<Check, { kind: "element_visible" }> & { count: number };
const isItemCount = (c: Check): c is CountCheck => c.kind === "element_visible" && Boolean(c.count) && Boolean(c.name) && ITEM_ROLES.has(c.role);

/**
 * Item counts made to mean "only" where the words say so (the check's `only`): a step whose own words
 * say only that item, or, when the goal says so about the check's name, the last step counting that
 * name. Only adds the rule (a check made harder, never easier); other plans come back as they were. Pure.
 */
export function markOnly<T extends PlannedStep>(steps: readonly T[], goal: string): T[] {
  const out = steps.map((s) => (isItemCount(s.check) && !s.check.only && saysOnly(`${s.title}. ${s.intent}`, s.check.name) ? { ...s, check: { ...s.check, only: true } } : s));
  for (let i = out.length - 1; i >= 0; i--) {
    const c = out[i]!.check;
    if (!isItemCount(c)) continue;
    if (c.only) break;
    if (saysOnly(goal, c.name)) {
      out[i] = { ...out[i]!, check: { ...c, only: true } };
      break;
    }
  }
  return out;
}

const NUMBER_WORDS: Record<string, number> = { once: 1, one: 1, single: 1, twice: 2, two: 2, thrice: 3, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** Words about all of something or none of it: a count of one name never measures them. "No other" is an exclusive word, not "no". */
const ALL_OR_NONE = /\b(?:every|all|each|none|any)\b|\bno\b(?!\s+(?:other|more than)\b)/i;

/**
 * Whether a measured item count says a goal's clause (for "no step's check measured it"): the clause
 * names the check's name, whole, and the number it gives ("exactly once", "2 rows") is the count; a
 * clause that says only ("only pears is listed") needs a check that measured only (`only`) and, with no
 * number given, a count of 1. Never a clause about every/all/each/none. Pure.
 */
export function countSaysClause(clause: string, check: Check): boolean {
  if (!isItemCount(check) || !wordsIn(clause, check.name)) return false;
  // The clause's own words, the name taken out (a name may hold a number or "only").
  const rest = clause.replace(new RegExp(check.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "gi"), " ");
  if (ALL_OR_NONE.test(rest)) return false;
  const numbers = (rest.toLowerCase().match(/\b(?:\d+|once|one|single|twice|two|thrice|three|four|five|six|seven|eight|nine|ten)\b/g) ?? []).map((w) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w]!));
  const exclusive = ONLY.test(rest);
  if (exclusive && !check.only) return false;
  if (numbers.length) return numbers.every((n) => n === check.count);
  return exclusive && check.count === 1;
}
