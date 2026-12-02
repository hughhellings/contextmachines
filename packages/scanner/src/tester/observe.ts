/**
 * One look at the page, with no AI: its address, title, and a compact text picture of it from
 * Playwright's accessibility snapshot, every element a person can use numbered ("[e12] button
 * \"Search\""). The numbers are the snapshot's own refs; each is kept with its role, name and which of
 * the same it is, so an action can find it again by role and name (act.ts) and a saved test can on
 * another run (cache.ts).
 *
 * Capped in size, and chosen by where a person's attention is, not by page order: a big site draws its
 * search box, menus and dialogs into a layer at the very end of the page, which a cap in page order
 * always cut. So the lines are chosen in tiers, each with a share of the room:
 *   T0  a form the browser won't send as it is;
 *   T1  the layer holding the focus (a search box that just opened, and what is around it);
 *   T2  open widgets: dialogs, menus, listboxes, trees, an expanded combobox, a modal (the last opened first);
 *   T3  what is new since the last look;
 *   T4  what is on screen now;
 *   T5  the rest of the page: its start, and its end (a dialog's Done is usually its last line).
 * A tier's unused room passes on. What doesn't fit is said in a last line, "(N more elements … not shown)".
 * Plain rows a person clicks (a search result drawn as a <div>, a language in a menu of <div>s) are
 * numbered too, as `item`.
 */
import { createHash } from "node:crypto";
import type { Frame, Page } from "playwright";
import { withoutSecrets } from "./cache.ts";
import { foldLower } from "./fold.ts";
import type { Target } from "./types.ts";

/** Roles a person acts on: only these get a number the actor may name (and plain rows, as "item"). */
export const INTERACTIVE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "switch", "slider", "spinbutton",
  "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "treeitem",
  // A drawn box with no role and no name the outline left out (markBareTargets): a context-menu area, a drop zone.
  "box",
]);

/** Roles of a drawn picture, numbered when nothing else offers it (compact): the actor may hover or press it by its number. */
const PICTURES = new Set(["img", "image", "figure"]);
/** At most this many pictures are numbered in one look, in page order. */
export const IMAGE_MAX = 20;
/** A picture smaller than this each way (a tracking pixel, a dot) is never numbered. */
const PICTURE_MIN = 12;

/** How much of the page the actor reads, in characters (about 4k tokens). */
export const SNAPSHOT_CHARS = 10000;
/** How much of the start page the planner reads, in characters. */
export const PLAN_SNAPSHOT_CHARS = 8000;
/** How much of the end page the answer step reads in its pluck look, in characters. */
export const ANSWER_VIEW_CHARS = 12000;

/** An element the actor may name: how to find it again. An item also says what it is inside. */
export type SnapTarget = Target & { ref: string; /** How many in this look share its role and name (never saved): an element redrawn since is found again by them only when it was the one. */ same?: number; /** What is around it in this look (its row or box's other words and controls, never a field's value), as a hash, never saved: an element redrawn since is found again only where the same is around it (not another record's "Approve"). */ around?: string; /** The fingerprint (keys) of the look it was chosen from, set by the run as it acts (never saved): a list re-drawn in another order is still that look. */ look?: string };

export interface Snapshot {
  url: string;
  title: string;
  /** Numbered lines, as the actor reads them. */
  text: string;
  /** Each number the actor may name, and how to find its element. */
  refs: Map<string, SnapTarget>;
  /** An open dialog's name, when one is showing (or a late layer holding the focus): it usually has to be dealt with first. */
  dialog?: string;
  /** The focused element's line, masked. */
  focused?: string;
  /** The focused element's number, when it is one the actor may name: what `type` types into. */
  focusRef?: string;
  /** What the "open now" layer is, in words. */
  layer?: string;
  /** What the page is, as a fingerprint: its address, every element a person can use (role and name), and the focus. The same when nothing changed. */
  keys: string;
  /** Every ref in the whole snapshot: the next look's "new since" is what isn't here. */
  allRefs: Set<string>;
  /** Elements a person can use that weren't shown, for want of room. */
  hidden: number;
  /** Lines of the page's own words (not its controls) that weren't shown, for want of room: counted for a judge's look only (about), absent when none. */
  cutWords?: number;
  /** Lines of the page's words shown only in part (a window around a claim's words), for a judge's look only (about); absent when none. */
  partLines?: number;
  /** What is open in front of the page, each as a person names it ('menu', 'dialog "Before you continue"'), masked: what an action opened or closed. */
  open: string[];
  /** The refs of every element a person can use, shown or not: what an action added or took away. */
  usable: Set<string>;
  /** What is on screen, as a fingerprint (the "on screen now" elements): a scroll that moves the page changes it. */
  screen: string;
  /** The refs numbered as items: kept as items on the next look, while they are there (a row is clickable whether or not it is new). */
  itemRefs?: Set<string>;
  /** The usable elements with a state ([selected], [checked], [expanded], [pressed]), as lines (masked): what an arrow key or a toggle changed. */
  states?: string[];
  /** The page's own words (not its controls), as a fingerprint: a page of results that turned changes it. */
  words?: string;
  /** What each role=alert on the page says (masked, clipped): an action's history line names one that came ("Nothing was saved. …"), so the actor still knows why after it goes back a page. */
  alerts?: string[];
  /** The form fields cut for want of room, each by role and name (masked): the next step's first look then gets the full room. */
  cutFields?: string[];
  /** The form fields' values, each as a line (masked): a value a custom picker set changes the look's fingerprint (keys), and changeOf says it. */
  values?: string[];
  /** The pluck look only (CompactOptions.pluck): every numbered piece shown, and every one left out as too small to see (tiny), by its number. Never offered to the actor. */
  pieces?: Map<string, PieceInfo>;
  /** The pluck look only: how many items holding a line about the question didn't fit whole. */
  itemsCut?: number;
}

/** A numbered piece of the pluck look: what code knows of it. Never offered to the actor, never anything the AI typed. */
export interface PieceInfo {
  /**
   * "piece": an element with words of its own; "value": a group whose words are drawn as one line ("$15.99 / month"
   * over two elements); "item": a box holding one item (a card, by its one heading or its alike siblings); "words": a
   * run of words with no element of its own, numbered under its holder ("e88.1").
   */
  kind: "piece" | "value" | "item" | "words";
  role: string;
  /** Its words as the snapshot holds them, unmasked: a value group's drawn line; an item's none. */
  words: string;
  /** Its box, [x, y, w, h], as the snapshot gives it (a run of words: its holder's); none inside a frame. */
  box?: [number, number, number, number];
  /** A run of words: the ref of the element holding it, and which of that element's runs it is, from 1. */
  holder?: string;
  nth?: number;
  /** Under TINY px either way (a screen-reader-only span): left out of the view, and never an answer. */
  tiny?: true;
  /** The embedded page it is in, by its ref prefix ("f1"). */
  frame?: string;
}

/** What the page draws for a box the pluck look may group (drawnFacts): its words when they are one line, and its shape (its classes, else its tag and role) to tell alike siblings. */
export type Drawn = { line?: string; shape: string };

/** An embedded page the snapshot holds, by the prefix of its refs ("f1"): where it is, and whether it is on the test's site. */
export interface FrameInfo {
  /** Its path, no query (masked). */
  path: string;
  /** Which of the page's frames with this path it is. */
  nth: number;
  /** On the test's site: only then are its elements offered. */
  onSite: boolean;
}

/** One line of Playwright's ai-mode snapshot: `- button "Search" [ref=e12]`, maybe with a `: text` after. */
export const LINE = /^(\s*)- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)(?::\s?(.*))?$/;

/** The quoted name as written, unescaped. */
export function unquote(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

/** A YAML scalar as written ('"Price: 10 USD"', "'it''s'"), as the words it holds. */
export function scalar(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    try {
      return JSON.parse(t) as string;
    } catch {
      return t.slice(1, -1);
    }
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return s;
}

/**
 * Table parts a person may click (a date picker's day, a sortable column's head, a clickable record row):
 * offered only when they read as clickable (their own pointer, or marked so by markClickable), and from a
 * big table only when it reads as a picker; never a plain data table's cells.
 */
export const CELLS = new Set(["gridcell", "cell", "row", "columnheader", "rowheader"]);
/** A table with at most this many clickable cells (or rows) offers them (a month of days is 42): a big data grid doesn't flood the look. */
const SMALL_GRID = 60;
/** A bigger one that reads as a picker (a calendar showing a few months) offers its cells up to this many. */
const PICKER_MAX = 130;
/** A picker's cells say little ("15", "Mo", "Jan"). */
const PICKER_LABEL = 3;
/** A table with at most this many column heads offers each one, pointer or not. */
export const MAX_HEADS = 24;
/**
 * Whether a table part with no pointer of its own is offered anyway: a column head, in a table with at most
 * MAX_HEADS of them (a sortable table's head often sorts by a listener set in script, which shows no pointer).
 * Never a plain cell or row. Pure.
 */
export function headOffered(role: string, headsInTable: number): boolean {
  return role === "columnheader" && headsInTable >= 1 && headsInTable <= MAX_HEADS;
}
/** What holds table parts. */
const TABLES = new Set(["grid", "treegrid", "table", "listbox"]);

/** Structure alone: says nothing but its words. */
const STRUCTURE = new Set(["generic", "group", "list", "listitem", "none", "presentation"]);
/** A plain row's own kind: one of these with only words in it may be a clickable row ("item"). */
const ROWS = new Set(["generic", "listitem", "group", "none", "presentation"]);
/** What a plain row may hold: words, emphasis, pictures, more plain boxes. Anything else (a link, a button) makes it more than a row. */
const PLAIN = new Set(["text", "generic", "emphasis", "strong", "img", "none", "presentation", "superscript", "subscript", "mark", "time", "code"]);
/** Widgets that are open in front of the page while they show. */
const WIDGETS = new Set(["dialog", "alertdialog", "menu", "listbox", "tree"]);
/** Containers a person picks a row of: their plain rows may be items even though the container itself is offered. */
const PICK_FROM = new Set(["listbox", "tree", "treegrid", "grid"]);
/** A layer drawn late in the page (a portal) is one of these at its top: never a landmark, never the control itself. */
const PORTAL = new Set(["generic", "none", "presentation", ""]);
/** States an element shows that an action changes without changing what is there. */
const STATES = / \[(?:selected|checked|pressed|expanded|looks selected)(?:=[^\]]*)?\]/g;
/** What an item's name is cut to. */
const ITEM_CHARS = 80;
/** Of the room: the focus layer, the open widgets, what is new. The rest is for the screen and the page. */
const SHARE = { focus: 0.4, widgets: 0.3, fresh: 0.3 } as const;
/** At most this many of one select's options are listed under it; the rest are counted. */
export const OPTIONS_MAX = 60;
/** The most options of all selects together the outline keeps with its elements (OPTIONS_MAX each). */
export const OPTIONS_KEPT = 120;
/** The options each select keeps, however many others have taken. */
export const OPTIONS_LEAST = 12;

interface Node {
  i: number;
  indent: number;
  /** "" for a line of words that is no element. */
  role: string;
  name: string;
  ref?: string;
  attrs: string;
  after?: string;
  /** For a line of words: them. */
  words?: string;
  parent: number;
  children: number[];
  /** Has an e-ref and an interactive role: offered by number. */
  offered: boolean;
  /** Its own box, or its element's for a line of words: [x, y, w, h]. */
  box?: [number, number, number, number];
  /** The line as the actor reads it; undefined for structure with no words. */
  line?: string;
  /** Elements and headings come first when room is short. */
  keep: boolean;
  /** The ref prefix of the embedded page it is in ("f1"). */
  framed?: string;
}

/** What `compact()` hands back: a Snapshot without the address and title. */
export type Compacted = Omit<Snapshot, "url" | "title">;

export interface CompactOptions {
  /** The previous look's refs: what isn't among them is new. */
  prev?: Set<string>;
  /** The previous look's items: still items now, while they are there. */
  prevItems?: Set<string>;
  /** The viewport, for "on screen now": only when the snapshot has boxes. */
  viewport?: { width: number; height: number };
  /** The embedded pages, by ref prefix: elements of one on the test's site are offered (with `frame`), of any other, words only. */
  frames?: Record<string, FrameInfo>;
  /**
   * Room for the rest of the page when the actor has just seen it, on the same page: the open,
   * new and on-screen lines are chosen as ever, and the cut is said as the page "as in your last look".
   */
  restCap?: number;
  /**
   * The step's own words. A text box they name, or one that holds a value (filled), is always
   * shown, even off screen and past the room: the box the step is about is never cut.
   */
  keepFor?: string;
  /**
   * For an end judge only: the words of the claim it judges, most telling first (a value before the label it
   * belongs to). The page's lines naming one, whole, go in before anything else (with the line either side),
   * those naming the most of them first, up to ABOUT_SHARE of the room; on a page too long to show whole a long
   * one is cut to a window around the words, and the cut marker counts it (shown only in part) and the lines of
   * words left out too, so a judge always knows when it didn't read the whole page. A field's value
   * (the test's own typing) never names a term. Set (even empty) only for a judge's look, never the actor's.
   */
  about?: readonly string[];
  /**
   * The answer step's look: besides what a person acts on, every element with words of its own keeps its number as a
   * piece, words with no element of their own are numbered under their holder ("[e88.1]"), a box whose words are drawn
   * as one line is one value group, a card is an item group ("(box)"), pieces too small to see are left out, and page
   * words that read like a number are escaped. A line about the question (about) brings its whole item, or none of it.
   */
  pluck?: boolean;
  /** The pluck look's page facts (drawnFacts), by ref: without them there are no value groups, nor items by alike siblings. */
  drawn?: ReadonlyMap<string, Drawn>;
}

/** At most this share of the room goes first to the lines naming the claim's words (CompactOptions.about). */
export const ABOUT_SHARE = 0.4;
/** A line naming a claim's words that is longer than this is cut to a window this long around them. */
export const ABOUT_LINE = 280;

/**
 * Where a term first shows in a text as whole words, case aside (its spaces match any run of spaces), or -1:
 * "296" is in "Collected: 296" but not in "2960"; "MIT" is not in "Submit". A number has number edges too:
 * "2.7" is not in "2.7.18", nor "296" in "296.75" or "1,296"; a full stop that ends a sentence is no part of a
 * number ("Total 296."). Pure.
 */
export function termAt(term: string, text: string): number {
  const t = term.trim();
  if (!t) return -1;
  const body = t.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const m = new RegExp(`(?<![\\p{L}\\p{N}]|\\p{N}[.,])${body}(?![\\p{L}\\p{N}]|[.,]\\p{N})`, "iu").exec(text);
  return m ? m.index : -1;
}

/**
 * A long line cut to about `size` characters around the place `at` (a term `len` long), at spaces where it
 * can, with "…" where words were left out; its indent kept. A line no longer than `size` comes back as it is. Pure.
 */
export function windowAround(line: string, at: number, len: number, size = ABOUT_LINE): string {
  if (line.length <= size) return line;
  const indent = /^\s*/.exec(line)![0];
  const body = line.slice(indent.length);
  const where = Math.max(0, at - indent.length);
  let from = Math.max(0, Math.min(where - Math.floor((size - len) / 2), body.length - size));
  let to = Math.min(body.length, from + size);
  // At word edges: never half a word at either end.
  if (from > 0) {
    const sp = body.indexOf(" ", from);
    if (sp >= 0 && sp < where) from = sp + 1;
  }
  if (to < body.length) {
    const sp = body.lastIndexOf(" ", to);
    if (sp > where + len) to = sp;
  }
  return `${indent}${from > 0 ? "…" : ""}${body.slice(from, to)}${to < body.length ? "…" : ""}`;
}

/** Words that name no box in particular: never enough alone to say the step names one. */
const NO_NAME = new Set(["the", "and", "for", "your", "with", "this", "that", "enter", "type", "here", "field", "box", "text", "input", "optional", "required", "please", "add", "new", "edit"]);

/** Whether a box's name has a word the step's words hold, whole (case aside); tiny and filler words don't count. */
export function namedBy(name: string, words: string): boolean {
  const said = new Set(words.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).some((w) => w.length >= 3 && !NO_NAME.has(w) && said.has(w));
}

/** A value group's drawn line is at most this many characters. */
const LINE_MAX = 120;
/** A piece whose box is under this many px either way is too small to see (a screen-reader-only span): left out. */
const TINY = 2;
/** An item brought whole into the pluck look has at most this many lines; a bigger one is not an item. */
const ITEM_LINES = 40;
/** One level of the pluck look's indent. */
const PLUCK_INDENT = "  ";
/** At most this many boxes are read in the page for the pluck look (drawnFacts). */
const DRAWN_MAX = 400;
/** Roles a pluck look's value group may be: plain boxes and paragraphs. */
const VALUE_BOXES = new Set([...STRUCTURE, ...PLAIN, "paragraph"]);
/** Roles a pluck look's item group may be: plain boxes, and a main part, side part, article, region or table with no name of its own. */
const ITEM_BOXES = new Set([...STRUCTURE, "main", "complementary", "article", "region", "table"]);
/** Roles a heading, a dialog or an alert has: their lines are kept first when room is short. */
const KEPT = new Set(["heading", "dialog", "alertdialog", "alert"]);
/** Boxes that are a row of something: a list item, a table row, a card. */
const ROWISH = new Set(["row", "listitem", "article", "option", "treeitem", "gridcell", "cell"]);

/** A piece's number in a view, as a pattern's source: "e86", "f1e12", a bare-words piece "e88.1". */
export const REF_SOURCE = "(?:f\\d+)?e\\d+(?:\\.\\d+)?";
/**
 * Page words that read like a piece's number: "[e12]", "[ref=e12]", "f1e2", "e88.1", a bare "e12". A page can print one
 * beside a real price to steer which piece is picked, so the pluck look escapes them (refsEscaped).
 */
export const REF_LOOKALIKE = new RegExp(`(?<![\\p{L}\\p{N}])\\[?(?:ref=)?${REF_SOURCE}\\]?(?![\\p{L}\\p{N}])`, "u");
/** REF_LOOKALIKE, every one. */
const REF_LOOKALIKES = new RegExp(REF_LOOKALIKE.source, "gu");

/** Page words with every ref lookalike made unreadable as one: its brackets as ⟦ ⟧, and a zero-width space after its "e". Pure. */
export function refsEscaped(s: string): string {
  return s.replace(REF_LOOKALIKES, (m) => m.replace("[", "⟦").replace("]", "⟧").replace(/e(?=\d)/, "e\u200b"));
}

/** A masker that escapes ref lookalikes too (refsEscaped), keeping the stored values it knows (fieldValue reads them). */
function escapingRefs(mask: (s: string) => string): (s: string) => string {
  const every = (mask as { every?: () => [string, string][] }).every;
  return Object.assign((s: string) => refsEscaped(mask(s)), every ? { every } : {});
}

/**
 * The refs of the boxes a pluck look may group (no name, no words of their own, a child or more), in page order, at most
 * DRAWN_MAX: those drawnFacts reads. The top page's only. Pure.
 */
export function groupRefs(yaml: string): string[] {
  const out: string[] = [];
  for (const line of yaml.split("\n")) {
    const m = /^\s*- ([a-z]+)((?: \[[^\]]*\])*):$/.exec(line);
    const ref = m && (VALUE_BOXES.has(m[1]!) || ITEM_BOXES.has(m[1]!)) ? /\[ref=(e\d+)\]/.exec(m[2]!)?.[1] : undefined;
    if (ref) out.push(ref);
    if (out.length >= DRAWN_MAX) break;
  }
  return out;
}

/**
 * Runs in the page, self-contained. For each box (null: not found), its innerText when that is one line, spaces made
 * one, and its shape: its classes (those with a digit left out, as a build's hashes have), else its tag and role, so a
 * card set styled alike is alike whatever tag each card has.
 */
export function drawnFacts(els: (Element | null)[]): (Drawn | null)[] {
  return els.map((el) => {
    if (!el) return null;
    const rows = ((el as HTMLElement).innerText ?? "").split(/\n+/).map((r) => r.replace(/\s+/g, " ").trim()).filter(Boolean);
    const classes = [...el.classList].filter((c) => !/\d/.test(c)).sort();
    const shape = classes.length ? `.${classes.join(".")}` : `${el.tagName}.${el.getAttribute("role") ?? ""}`;
    return rows.length === 1 ? { line: rows[0]!, shape } : { shape };
  });
}

/** What the page draws for each box the pluck look may group (groupRefs, drawnFacts), by ref. The top page only. */
async function drawnOf(page: Page, yaml: string): Promise<Map<string, Drawn>> {
  const refs = groupRefs(yaml);
  const els = await Promise.all(refs.map((r) => page.locator(`aria-ref=${r}`).elementHandle({ timeout: 500 }).catch(() => null)));
  const facts = await page.evaluate(drawnFacts, els).catch(() => [] as (Drawn | null)[]);
  await Promise.all(els.map((e) => e?.dispose().catch(() => {})));
  return new Map(refs.flatMap((r, k) => (facts[k] ? [[r, facts[k]!] as const] : [])));
}

/** At most this many boxes are kept past the room. */
const KEEP_BOXES = 12;
/** Text boxes, as the room rule keeps them. */
const TEXT_BOXES = new Set(["textbox", "searchbox", "combobox"]);

/** A role as a person says it: "search box". */
const spoken = (role: string) => ({ searchbox: "search box", textbox: "text box", combobox: "combo box", alertdialog: "dialog", menuitem: "menu item" })[role] ?? role;

/**
 * The snapshot's YAML turned into the actor's lines, with the refs kept. Exported for tests: it needs
 * no browser. `mask` hides --var values wherever they show (a filled field shows what was typed).
 * Every target's nth is counted over the whole YAML in page order, whatever is shown.
 */
/**
 * A field's value as the actor reads it: a value that is exactly a stored one shows as its {name}, even one
 * too short for the masker to hide everywhere (Shopify's test card "1"), when the field is named for it.
 */
function fieldValue(value: string, field: string, mask: (s: string) => string): string {
  const every = (mask as { every?: () => [string, string][] }).every?.() ?? [];
  const v = value.trim();
  const words = field.toLowerCase();
  const names = [...new Set(every.filter(([n, val]) => val === v && (v.length >= 3 || words.includes(n.toLowerCase().split(/[._-]/).at(-1)!))).map(([n]) => n))];
  return names.length ? `{${names.join(" or ")}}` : mask(value);
}

/** The form fields' values in a look, each as `text box "Name" = "value"` (masked, clipped), in page order. */
function fieldValues(nodes: readonly Pick<Node, "role" | "name" | "after" | "ref">[], mask: (s: string) => string): string[] {
  return nodes.filter((x) => x.ref && FIELD_ROLES.has(x.role) && x.after !== undefined && x.after.trim()).map((x) => `${spoken(x.role)}${x.name ? ` "${mask(clip(x.name, 60))}"` : ""} = "${clip(fieldValue(x.after!, x.name, mask), 60)}"`);
}

export function compact(yaml: string, mask: (s: string) => string = (s) => s, cap = SNAPSHOT_CHARS, fields: readonly Field[] = [], o: CompactOptions | Set<string> = {}): Compacted {
  const opts: CompactOptions = o instanceof Set ? { prev: o } : o;
  if (opts.pluck) mask = escapingRefs(mask);
  const marks = new Map(fields.map((f) => [f.name, f.empty ? " [required, empty]" : " [invalid]"]));
  const nodes: Node[] = [];
  const allRefs = new Set<string>();
  const seen = new Map<string, number>();
  const nths = new Map<number, number>();
  /** Open elements by indent, for each line's parent. */
  const stack: { indent: number; i: number }[] = [];
  let dialog: string | undefined;
  /** A table part's line, should it be offered (see CELLS): decided once the whole tree is read. */
  const cellLines = new Map<number, string>();
  /** The pluck look's pieces, by node, before the room is chosen. */
  const pieceAt = new Map<number, PieceInfo & { ref: string }>();
  /** How many runs of words each holder has numbered so far. */
  const runs = new Map<string, number>();
  /** The pluck look's number for a run of words under `parent` ("e88.1"), kept as a piece; none outside a numbered element or inside another site's frame. */
  const wordsRef = (i: number, parent: number, words: string): string | undefined => {
    let holder: Node | undefined;
    for (let p = parent; p >= 0 && !holder; p = nodes[p]!.parent) {
      if (nodes[p]!.ref) holder = nodes[p];
      else if (nodes[p]!.framed) return undefined;
    }
    if (!holder?.ref) return undefined;
    const nth = (runs.get(holder.ref) ?? 0) + 1;
    runs.set(holder.ref, nth);
    const ref = `${holder.ref}.${nth}`;
    pieceAt.set(i, { ref, kind: "words", role: "text", words, holder: holder.ref, nth, ...(holder.box ? { box: holder.box } : {}), ...(holder.framed ? { frame: holder.framed } : {}) });
    return ref;
  };
  for (const line of yaml.split("\n")) {
    if (!line.trim()) continue;
    // YAML quotes a whole line whose name holds ": " ('- 'link "Sponsored: Big safari" [ref=e5]'' or
    // with a ':' after it, when it has children): unquoted, it reads as any other.
    const wrapped = /^(\s*)- '(.*)'(:?)$/.exec(line);
    const raw = wrapped ? `${wrapped[1]}- ${wrapped[2]!.replace(/''/g, "'")}${wrapped[3]}` : line;
    const indent = raw.match(/^\s*/)?.[0].length ?? 0;
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    const parent = stack.at(-1)?.i ?? -1;
    const m = LINE.exec(raw);
    if (!m) {
      // Text that is no element of its own ("- text: Search"), or "/url:" lines: words, kept only if room.
      const said = raw.replace(/^\s*- (?:text: )?/, "").trim();
      if (!said || /^\/(url|placeholder):/.test(said)) continue;
      const words = scalar(said);
      const i = nodes.length;
      const run = opts.pluck ? wordsRef(i, parent, words) : undefined;
      nodes.push({ i, indent, role: "", name: "", attrs: "", words, parent, children: [], offered: false, keep: false, line: `${" ".repeat(indent)}${run ? `[${run}] ` : ""}${mask(words)}` });
      if (parent >= 0) nodes[parent]!.children.push(i);
      continue;
    }
    const [, ind = "", role = "", quoted, attrs = "", afterRaw] = m;
    const after = afterRaw === undefined ? undefined : scalar(afterRaw);
    const name = quoted === undefined ? "" : unquote(quoted);
    const anyRef = /\[ref=([a-z]*\d+[a-z\d]*)\]/.exec(attrs)?.[1];
    if (anyRef) allRefs.add(anyRef);
    // Refs inside an iframe are written f1e2: offered only when that frame is on the test's site (and
    // found again there by role, counted within it); a frame of another site (an advert, a payment
    // widget) stays words only.
    const framed = /\[ref=(f\d+)e\d+\]/.exec(attrs)?.[1];
    const frame = framed ? opts.frames?.[framed] : undefined;
    const ref = framed ? (frame?.onSite ? /\[ref=(f\d+e\d+)\]/.exec(attrs)?.[1] : undefined) : /\[ref=(e\d+)\]/.exec(attrs)?.[1];
    const key = `${framed ?? ""}\u0000${role}\u0000${name}`;
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    if ((role === "dialog" || role === "alertdialog") && !dialog) dialog = name || role;
    // A frame's own boxes are within the frame: its elements are where the frame is.
    const box = framed ? null : /\[box=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\]/.exec(attrs);
    const i = nodes.length;
    const extra = attrs.replace(/ \[(?:ref|cursor|box)[^\]]*\]/g, "").replace(/ \[active\]/g, " [focused]");
    const shown = `${name ? ` "${mask(name)}"` : ""}${/\[shows /.test(extra) ? mask(extra) : extra}${after ? `: ${FIELD_ROLES.has(role) ? fieldValue(after, name, mask) : mask(after)}` : ""}`;
    const offered = Boolean(ref && INTERACTIVE.has(role));
    const node: Node = { i, indent, role, name, attrs, parent, children: [], offered, keep: false, ...(ref ? { ref } : {}), ...(framed ? { framed } : {}), ...(after ? { after } : {}), ...(box ? { box: [Number(box[1]), Number(box[2]), Number(box[3]), Number(box[4])] as [number, number, number, number] } : {}) };
    const run = opts.pluck && role === "text" && !ref && after ? wordsRef(i, parent, after) : undefined;
    if (offered) {
      node.line = `${ind}[${ref}] ${role}${shown}${FIELD_ROLES.has(role) ? (marks.get(name) ?? "") : ""}`;
      node.keep = true;
    } else if (run) node.line = `${ind}[${run}] ${mask(after!)}`;
    else if (opts.pluck && ref && (after || name)) {
      // A piece: an element with words of its own keeps its number in the pluck look.
      node.line = `${ind}[${ref}] ${role}${shown}`;
      node.keep = KEPT.has(role);
      pieceAt.set(i, { ref, kind: "piece", role, words: after || name, ...(node.box ? { box: node.box } : {}), ...(framed ? { frame: framed } : {}) });
    } else if (STRUCTURE.has(role)) {
      // Structure alone says nothing: only its words, if any.
      if (after) node.line = `${ind}${mask(after)}`;
    } else {
      node.line = `${ind}${role}${shown}`;
      node.keep = KEPT.has(role);
    }
    if (!offered && ref && CELLS.has(role)) cellLines.set(i, `${ind}[${ref}] ${role}${name ? ` "${mask(clip(name, ITEM_CHARS))}"` : ""}${/\[shows /.test(extra) ? mask(extra) : extra}${after ? `: ${mask(after)}` : ""}`);
    nths.set(i, nth);
    nodes.push(node);
    if (parent >= 0) nodes[parent]!.children.push(i);
    stack.push({ indent, i });
  }
  const n = nodes.length;
  // A select's options, listed under it whether it is open or not (what it offers), are kept with the
  // elements: at most OPTIONS_MAX of one select and OPTIONS_KEPT of all of them (each select, in page order,
  // still gets OPTIONS_LEAST), so several long selects never crowd out the page's own words. The rest are left
  // out and said by a line that is kept too ("… N more options"), so a list cut short never reads as whole.
  let left = OPTIONS_KEPT;
  for (const x of nodes) {
    if (x.role !== "combobox") continue;
    const opts = x.children.filter((c) => nodes[c]!.role === "option" && !nodes[c]!.offered && nodes[c]!.line !== undefined);
    if (!opts.length) continue;
    const room = Math.min(OPTIONS_MAX, Math.max(OPTIONS_LEAST, left));
    left = Math.max(0, left - Math.min(room, opts.length));
    opts.forEach((c, k) => {
      const o = nodes[c]!;
      if (k < room) o.keep = true;
      else if (k === room) {
        o.line = `${" ".repeat(o.indent)}… ${opts.length - room} more options`;
        o.keep = true;
      } else o.line = undefined;
    });
  }
  // Content that shows only an icon (a cell's or list item's mark, no words of its own) whose title or label
  // says what it means: that title as a word, as assistive tech reads it. Never inside a control, never
  // when a line around it says it already (a cell named by it), never a class name or anything not read aloud.
  for (const x of nodes) {
    if (x.role !== "generic" || !x.name || x.after !== undefined || x.children.length || x.line !== undefined) continue;
    const said = foldLower(x.name);
    let skip = false;
    for (let p = x.parent; p >= 0 && !skip; p = nodes[p]!.parent) {
      const up = nodes[p]!;
      skip = up.offered || (up.name !== "" && foldLower(up.name).includes(said)) || (up.after !== undefined && foldLower(up.after).includes(said));
    }
    if (!skip) x.line = `${" ".repeat(x.indent)}${mask(x.name)}`;
  }
  const subtree = (i: number): number[] => {
    const out: number[] = [];
    const walk = (k: number) => {
      out.push(k);
      for (const c of nodes[k]!.children) walk(c);
    };
    walk(i);
    return out;
  };
  // Table parts a person clicks (CELLS): only one that reads as clickable (its own pointer, or marked so by
  // markClickable), when nothing in it is offered already (a day drawn as a button is the button) and
  // nothing around it is (a clickable row's cells are the row). Bounded so a data grid that styles every
  // cell with a pointer doesn't flood the look: a table with at most SMALL_GRID such cells (or rows)
  // offers them, a bigger one only when it reads as a picker (a calendar: short labels, or in a dialog).
  const pointer = (k: number) => /\[cursor=pointer\]/.test(nodes[k]!.attrs);
  /** A cell's own words: what it shows, else its name. */
  const label = (k: number): string => {
    const x = nodes[k]!;
    if (x.after) return x.after;
    const said = subtree(k).map((c) => nodes[c]!.words ?? nodes[c]!.after ?? "").filter(Boolean).join(" ").trim();
    return said || x.name;
  };
  const tables = new Map<number, { cells: number; rows: number; picker: boolean }>();
  const tableOf = (t: number, inDialog: boolean) => {
    let got = tables.get(t);
    if (!got) {
      const parts = t < 0 ? [...cellLines.keys()] : subtree(t).filter((c) => CELLS.has(nodes[c]!.role));
      const cells = parts.filter((c) => nodes[c]!.role !== "row" && pointer(c));
      const rows = parts.filter((c) => nodes[c]!.role === "row" && pointer(c)).length;
      const short = cells.filter((c) => label(c).length <= PICKER_LABEL).length;
      const role = t < 0 ? "" : nodes[t]!.role;
      const picker = cells.length <= PICKER_MAX && (role === "grid" || role === "table" || inDialog) && (inDialog || short >= cells.length * 0.8);
      got = { cells: cells.length, rows, picker };
      tables.set(t, got);
    }
    return got;
  };
  /** A table's column heads (a sort is a click on one, its listener often set in script, with no pointer shown). */
  const heads = new Map<number, number>();
  const headsOf = (t: number) => heads.get(t) ?? (heads.set(t, t < 0 ? 0 : subtree(t).filter((c) => nodes[c]!.role === "columnheader").length), heads.get(t)!);
  for (const [k, line] of cellLines) {
    const x = nodes[k]!;
    if (subtree(k).some((c) => c !== k && nodes[c]!.offered && nodes[c]!.role !== "box")) continue;
    let within = false;
    let table = -1;
    let inDialog = false;
    for (let p = x.parent; p >= 0; p = nodes[p]!.parent) {
      const up = nodes[p]!;
      if (up.offered && !PICK_FROM.has(up.role)) within = true;
      if (table < 0 && TABLES.has(up.role)) table = p;
      if (up.role === "dialog" || up.role === "alertdialog") inDialog = true;
    }
    if (within) continue;
    if (!pointer(k) && !headOffered(x.role, headsOf(table))) continue;
    const t = tableOf(table, inDialog);
    if (x.role === "row" ? t.rows > SMALL_GRID : t.cells > SMALL_GRID && !t.picker) continue;
    x.offered = true;
    x.keep = true;
    x.line = line;
  }
  const tier = new Array<number>(n).fill(5);
  /** In T1 only for being near a focus that is no layer: plain words there aren't rows to click. */
  const nearFocus = new Array<boolean>(n).fill(false);

  // The layer holding the focus. The root (the page's body) holding it is no layer.
  const focus = nodes.find((x) => x.role && /\[active\]/.test(x.attrs) && x.parent >= 0);
  const roots = nodes.filter((x) => x.parent < 0);
  let layer: string | undefined;
  /** The late layer holding the focus, when there is one: it is open. */
  let lateTop: Node | undefined;
  let focusWhat = "";
  const subtreeHas = (top: number, k: number) => {
    for (let p = k; p >= 0; p = nodes[p]!.parent) if (p === top) return true;
    return false;
  };
  if (focus) {
    let top = focus;
    const topLevel = (x: Node) => (roots.length === 1 ? nodes[x.parent]?.parent === -1 : x.parent === -1);
    while (!topLevel(top) && top.parent >= 0) top = nodes[top.parent]!;
    const holdsPage = subtree(top.i).some((k) => nodes[k]!.role === "main" || nodes[k]!.role === "banner");
    // A layer is what a site draws in front of the page: a widget, a modal, or a plain box at the end
    // (a portal). Never a landmark (the footer), and never the focused control itself (a last "Next").
    const layerLike = WIDGETS.has(top.role) || /\[modal\]/.test(top.attrs) || (PORTAL.has(top.role) && top !== focus && !top.offered);
    const lateLayer = top.i >= 0.75 * n && !holdsPage && layerLike;
    const what = `${spoken(focus.role)}${focus.name ? ` "${mask(clip(focus.name, 60))}"` : ""}`;
    focusWhat = what;
    if (lateLayer) {
      lateTop = top;
      for (const k of subtree(top.i)) tier[k] = 1;
      layer = WIDGETS.has(top.role) && top.name ? `${spoken(top.role)} "${mask(clip(top.name, 60))}", holding the focused ${what}` : `the layer holding the focused ${what}`;
      dialog ??= top.name && top.role !== "generic" ? top.name : `${what.replace(/"/g, "'")}`;
    } else {
      for (let k = Math.max(0, focus.i - 40); k <= Math.min(n - 1, focus.i + 40); k++) {
        tier[k] = 1;
        nearFocus[k] = true;
      }
      layer = `the focused ${what}, and what is around it`;
    }
  }

  // Open widgets, outermost only; the last in page order (opened last) first.
  const widgets: Node[] = [];
  for (const x of nodes) {
    if (tier[x.i] !== 5) continue;
    const isWidget = WIDGETS.has(x.role) || (x.role === "combobox" && /\[expanded\]/.test(x.attrs)) || /\[modal\]/.test(x.attrs);
    if (!isWidget) continue;
    let p = x.parent;
    let inside = false;
    while (p >= 0) {
      if (widgets.some((w) => w.i === p)) inside = true;
      p = nodes[p]!.parent;
    }
    if (inside) continue;
    widgets.push(x);
    for (const k of subtree(x.i)) if (tier[k] === 5) tier[k] = 2;
  }
  widgets.reverse();

  // What is new since the last look (refs stay while an element's role and name do), unless
  // nearly everything is (a new page: then it's all simply the page).
  let fresh = 0;
  let freshOn = false;
  let isNew = new Array<boolean>(n).fill(false);
  if (opts.prev && opts.prev.size) {
    isNew = nodes.map((x) => (x.ref ? !opts.prev!.has(x.ref) : false));
    const newCount = isNew.filter(Boolean).length;
    if (newCount && newCount <= 0.5 * nodes.filter((x) => x.ref).length) {
      for (const x of nodes) {
        const own = x.ref ? isNew[x.i] : x.parent >= 0 && tier[x.parent] === 3;
        if (own && tier[x.i] === 5) tier[x.i] = 3;
      }
      freshOn = true;
    }
  }

  // Items: a plain row of words a person clicks. Numbered when it reads as clickable ([cursor=pointer]),
  // or when it is a row of what is open, focused or new. Never inside something already numbered.
  const plainOnly = new Array<boolean>(n).fill(false);
  const wordsOf = new Array<string>(n).fill("");
  for (let k = n - 1; k >= 0; k--) {
    const x = nodes[k]!;
    const own = x.role === "" ? x.words! : x.role === "img" ? "" : (x.after ?? "");
    wordsOf[k] = [own, ...x.children.map((c) => wordsOf[c]!)].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    // A wordless box in a row (a colour swatch, a dot) doesn't make the row more than a row: it is the row's part.
    plainOnly[k] = (x.role === "" || PLAIN.has(x.role) || ROWS.has(x.role) || x.role === "box") && (!x.offered || x.role === "box") && x.children.every((c) => plainOnly[c]);
  }
  /**
   * The pluck look's groups and cuts, once the tree is read. A piece too small to see is left out (tiny). A box with no
   * words of its own, holding only plain words, whose words the page draws as one line (drawn), is one value group: its
   * line is that drawn line, its parts not shown again. A plain box with no words of its own is an item group, "(box)",
   * when it holds the one heading of its part of the page and words besides, when a heading of its own opens it (a
   * section) or it is a table, or when it is one of two or more alike siblings (drawn shape) each holding a number or
   * a heading (a person's card).
   * Never the whole page.
   */
  const groupPieces = () => {
    for (const [k, p] of pieceAt) {
      if (!p.box || (p.box[2] >= TINY && p.box[3] >= TINY)) continue;
      nodes[k]!.line = undefined;
      p.tiny = true;
    }
    const heads = new Array<number>(n).fill(0);
    for (let k = n - 1; k >= 0; k--) heads[k] = (nodes[k]!.role === "heading" ? 1 : 0) + nodes[k]!.children.reduce((sum, c) => sum + heads[c]!, 0);
    /** Inside a value group: its parts are the group's. */
    const grouped = new Set<number>();
    const own = (x: Node) => !x.ref || x.offered || x.name !== "" || x.after !== undefined || !x.children.length || pieceAt.has(x.i) || grouped.has(x.i);
    const ind = (x: Node) => " ".repeat(x.indent);
    for (const x of nodes) {
      const line = x.ref ? opts.drawn?.get(x.ref)?.line : undefined;
      if (own(x) || !VALUE_BOXES.has(x.role) || !line || line.length > LINE_MAX) continue;
      const inside = subtree(x.i).slice(1);
      if (!inside.every((k) => nodes[k]!.role === "" || PLAIN.has(nodes[k]!.role))) continue;
      x.line = `${ind(x)}[${x.ref}] ${x.role}: ${mask(line)}`;
      pieceAt.set(x.i, { ref: x.ref!, kind: "value", role: x.role, words: line, ...(x.box ? { box: x.box } : {}) });
      for (const k of inside) {
        nodes[k]!.line = undefined;
        pieceAt.delete(k);
        grouped.add(k);
      }
    }
    /** A box's words and the names inside it (a heading's, a link's, a cell's). */
    const said = (k: number) => [wordsOf[k], ...subtree(k).map((c) => nodes[c]!.name)].join(" ").trim();
    const holdsNumber = (k: number) => /\p{N}/u.test(said(k));
    const shapeOf = (k: number) => (nodes[k]!.ref ? opts.drawn?.get(nodes[k]!.ref!)?.shape : undefined);
    for (const x of nodes) {
      if (own(x) || !ITEM_BOXES.has(x.role) || !said(x.i)) continue;
      if (x.parent < 0) continue;
      const oneHeading = heads[x.i] === 1 && heads[x.parent]! >= 2 && Boolean(wordsOf[x.i]);
      const section = (nodes[x.children[0]!]!.role === "heading" && x.children.length > 1) || x.role === "table";
      const shape = shapeOf(x.i);
      const held = (k: number) => holdsNumber(k) || heads[k]! > 0;
      const alike = shape !== undefined && held(x.i) && nodes[x.parent]!.children.filter((c) => shapeOf(c) === shape && held(c)).length >= 2;
      if (!oneHeading && !section && !alike) continue;
      x.line = `${ind(x)}[${x.ref}] ${x.role} (box)`;
      pieceAt.set(x.i, { ref: x.ref!, kind: "item", role: x.role, words: "", ...(x.box ? { box: x.box } : {}), ...(x.framed ? { frame: x.framed } : {}) });
    }
  };
  const items = new Set<number>();
  const itemNth = new Map<number, number>();
  const itemSeen = new Map<string, number>();
  const itemWithin = new Map<number, { role: string; name: string }>();
  // Inside an open widget (or a late layer): a row there is one to pick, wherever the focus is.
  const inWidget = new Array<boolean>(n).fill(false);
  for (const x of nodes) {
    const up = x.parent >= 0 ? nodes[x.parent]! : undefined;
    inWidget[x.i] = (up ? inWidget[up.i]! : false) || WIDGETS.has(x.role) || /\[modal\]/.test(x.attrs) || (x.role === "combobox" && /\[expanded\]/.test(x.attrs)) || (lateTop !== undefined && x.i === lateTop.i);
  }
  const visit = (k: number) => {
    const x = nodes[k]!;
    // A listbox or a grid of plain rows (an autocomplete's results as <div>s) is gone into: its rows are what is picked.
    if (x.offered && !PICK_FROM.has(x.role)) return;
    const rows = x.children.filter((c) => ROWS.has(nodes[c]!.role) && plainOnly[c] && wordsOf[c]).length;
    // Clickable: it reads so, it was an item in the last look (a row stays clickable when it is no longer new),
    // or it is a row of what is open or new. Being near the focus alone doesn't make prose a row to click.
    const clickable = /\[cursor=pointer\]/.test(x.attrs) || Boolean(x.ref && opts.prevItems?.has(x.ref)) || (tier[k]! <= 3 && (!nearFocus[k] || inWidget[k]! || (freshOn && isNew[k]!)));
    if (ROWS.has(x.role) && x.ref && !x.framed && plainOnly[k] && wordsOf[k] && rows < 2 && clickable && x.parent >= 0) {
      items.add(k);
      return;
    }
    for (const c of x.children) visit(c);
  };
  // The pluck look numbers pieces, never rows to click: a clickable card stays its pieces.
  if (opts.pluck) groupPieces();
  else for (const r of roots) visit(r.i);
  for (const k of items) {
    const x = nodes[k]!;
    const name = clip(wordsOf[k]!, 200);
    x.name = name;
    const nth = itemSeen.get(name) ?? 0;
    itemSeen.set(name, nth + 1);
    itemNth.set(k, nth);
    x.offered = true;
    x.keep = true;
    x.line = `${" ".repeat(x.indent)}[${x.ref}] item "${mask(clip(name, ITEM_CHARS))}"${(x.attrs.match(STATES) ?? []).join("")}`;
    // What it is inside: the nearest named element, or an open widget.
    for (let p = x.parent; p >= 0; p = nodes[p]!.parent) {
      const up = nodes[p]!;
      if ((up.name && !STRUCTURE.has(up.role)) || WIDGETS.has(up.role)) {
        itemWithin.set(k, { role: up.role, name: up.name });
        break;
      }
    }
    // An item's words are its own line: its parts aren't shown again (a wordless box in it is the item's).
    for (const c of subtree(k).slice(1)) {
      nodes[c]!.line = undefined;
      if (nodes[c]!.role === "box") nodes[c]!.offered = false;
    }
  }

  // Pictures drawn at a real size (an avatar, a photo whose caption shows on hover) that the outline numbered but
  // nothing offers: given their number, as their own role, so the actor can hover or press them by it. Never one
  // inside an offered element or an item (a link's picture is the link), never one around an offered element or
  // another picture (the innermost is the one), never without a box (its size unknown) or in a frame; at least
  // PICTURE_MIN px each way; at most IMAGE_MAX, in page order. Measured, the same every look of the same page.
  let pictures = 0;
  const shownPicture = (x: Node) => PICTURES.has(x.role) && Boolean(x.ref) && !x.framed && Boolean(x.box) && x.box![2] >= PICTURE_MIN && x.box![3] >= PICTURE_MIN;
  for (const x of nodes) {
    // The pluck look's pictures are pieces already.
    if (opts.pluck || pictures >= IMAGE_MAX) break;
    if (x.offered || x.line === undefined || !shownPicture(x)) continue;
    let inside = false;
    for (let p = x.parent; p >= 0 && !inside; p = nodes[p]!.parent) inside = nodes[p]!.offered || items.has(p);
    if (inside || subtree(x.i).some((c) => c !== x.i && (nodes[c]!.offered || shownPicture(nodes[c]!)))) continue;
    x.offered = true;
    x.keep = true;
    x.line = x.line.replace(/^(\s*)/, `$1[${x.ref}] `);
    pictures++;
  }

  // What is on screen now, when the snapshot has boxes.
  const vp = opts.viewport;
  if (vp && nodes.some((x) => x.box)) {
    const boxOf = (x: Node): Node["box"] => (x.box ? x.box : x.parent >= 0 ? boxOf(nodes[x.parent]!) : undefined);
    for (const x of nodes) {
      if (tier[x.i] !== 5 || x.parent < 0) continue;
      const b = boxOf(x);
      if (b && b[2] > 0 && b[3] > 0 && b[0] < vp.width && b[1] < vp.height && b[0] + b[2] > 0 && b[1] + b[3] > 0) tier[x.i] = 4;
    }
  }

  // Choosing within the room: elements and headings first, then words, each in page order.
  const take = new Set<number>();
  const cost = (k: number) => nodes[k]!.line!.length + 1;
  const pick = (order: number[], budget: number): number => {
    let used = 0;
    const lines = order.filter((k) => nodes[k]!.line !== undefined && !take.has(k));
    for (const pass of [true, false]) {
      for (const k of lines) {
        if (take.has(k) || nodes[k]!.keep !== pass) continue;
        if (used + cost(k) > budget) continue;
        take.add(k);
        used += cost(k);
      }
    }
    return used;
  };
  const formLine = fields.length ? `(A form here can't be sent until these are right: ${fields.map((f) => `${mask(f.name)}: ${f.message}`).join("; ")})` : "";
  const MARKER_ROOM = 70;
  let used = formLine ? formLine.length + 1 : 0;
  // The text boxes the step names or that hold a value, first and whatever the room: shown in their place.
  {
    let kept = 0;
    for (const x of nodes) {
      if (kept >= KEEP_BOXES) break;
      if (!x.offered || x.line === undefined || !TEXT_BOXES.has(x.role)) continue;
      if (!((x.role !== "combobox" && x.after?.trim()) || (opts.keepFor && x.name && namedBy(x.name, opts.keepFor)))) continue;
      take.add(x.i);
      used += cost(x.i);
      kept++;
    }
  }
  // For an end judge: the page's lines naming the claim's words, before any tier (CompactOptions.about).
  /** Lines of the page's words cut to a window around the claim's words: shown only in part, so said in the marker. */
  let partLines = 0;
  /** The pluck look's item a line is in: its nearest item group or row-like box, when that has at most ITEM_LINES lines. */
  const itemAround = (k: number): number | undefined => {
    for (let p = nodes[k]!.parent; p >= 0; p = nodes[p]!.parent) {
      const x = nodes[p]!;
      if (pieceAt.get(p)?.kind !== "item" && !(ROWISH.has(x.role) && !CELLS.has(x.role))) continue;
      return subtree(p).filter((c) => nodes[c]!.line !== undefined).length <= ITEM_LINES ? p : undefined;
    }
    return undefined;
  };
  /** The items the pluck look's lines about the question are in. */
  const aboutItems = new Set<number>();
  if (opts.about?.length) {
    const room = Math.floor(cap * ABOUT_SHARE);
    let got = 0;
    const lined = nodes.filter((x) => x.line !== undefined).map((x) => x.i);
    const posOf = new Map(lined.map((k, j) => [k, j]));
    // A page that fits whole is read whole: no line of it is ever cut to a window.
    const fitsWhole = used + lined.reduce((n, k) => n + (take.has(k) ? 0 : cost(k)), 0) <= cap - MARKER_ROOM;
    // A field's value is the test's own typing (or the site's prefill), never the page's words about the claim.
    const said = (x: Node) => (FIELD_ROLES.has(x.role) ? `${x.role} ${x.name}` : x.line!);
    const add = (k: number, hit?: { at: number; len: number }, side?: "before" | "after") => {
      if (take.has(k)) return;
      const x = nodes[k]!;
      let line = x.line!;
      let part = false;
      if (line.length > ABOUT_LINE && !fitsWhole) {
        if (x.offered) return;
        // The hit's own line around its words; a neighbour by its end nearest the hit.
        line = hit ? windowAround(line, hit.at, hit.len) : side === "before" ? windowAround(line, line.length, 0) : windowAround(line, 0, 0);
        part = line !== x.line;
      }
      if (got + line.length + 1 > room || used + line.length + 1 > cap - MARKER_ROOM) return;
      x.line = line;
      take.add(k);
      if (part) partLines++;
      got += line.length + 1;
      used += line.length + 1;
    };
    // Lines ranked by how many of the claim's words they name, then by the most telling word they name, then in
    // page order: a line naming a value with its label comes before one naming only a short, common value ("1").
    const hits: { k: number; at: number; len: number; score: number; first: number }[] = [];
    for (const k of lined) {
      const words = said(nodes[k]!);
      let score = 0;
      let best: { at: number; len: number; first: number } | undefined;
      opts.about.forEach((term, t) => {
        const at = termAt(term, words);
        if (at < 0) return;
        score++;
        best ??= { at, len: term.trim().length, first: t };
      });
      if (best) hits.push({ k, ...best, score });
    }
    hits.sort((a, b) => b.score - a.score || a.first - b.first || posOf.get(a.k)! - posOf.get(b.k)!);
    // Each hit with its neighbours right after it, in rank order: a label whose value is on the next line keeps
    // that line even when many lower hits follow (they'd push it out if every hit came first). In the pluck look, a hit
    // in an item brings the whole item, or none of it (the item is then said as cut).
    const hitOf = new Map(hits.map((h) => [h.k, h]));
    for (const h of hits) {
      const item = opts.pluck ? itemAround(h.k) : undefined;
      if (item !== undefined) {
        aboutItems.add(item);
        const left = subtree(item).filter((k) => nodes[k]!.line !== undefined && !take.has(k));
        const need = left.reduce((sum, k) => sum + cost(k), 0);
        if (got + need <= room && used + need <= cap - MARKER_ROOM) for (const k of left) add(k, hitOf.get(k));
        continue;
      }
      add(h.k, h);
      if (!take.has(h.k)) continue;
      const j = posOf.get(h.k)!;
      // A neighbour that is a hit itself is cut around its own words, as it would be in its own turn.
      if (j > 0) add(lined[j - 1]!, hitOf.get(lined[j - 1]!), "before");
      if (j + 1 < lined.length) add(lined[j + 1]!, hitOf.get(lined[j + 1]!), "after");
    }
  }
  const ofTier = (t: number) => nodes.filter((x) => tier[x.i] === t).map((x) => x.i);
  let carry = 0;
  const share = (part: number, header: string, order: number[]) => {
    if (!order.length) {
      carry += part * cap;
      return { header: "", got: 0 };
    }
    const room = Math.max(0, part * cap + carry - header.length - 1);
    const got = pick(order, Math.min(room, cap - MARKER_ROOM - used - header.length - 1));
    carry = room - got;
    used += got + (got ? header.length + 1 : 0);
    return { header, got };
  };
  const t1 = share(SHARE.focus, `(open now: ${layer ?? ""})`, ofTier(1));
  // The widgets' share, the last opened first.
  const widgetHeaders = new Map<number, string>();
  {
    const room = SHARE.widgets * cap + carry;
    carry = 0;
    let left = room;
    for (const w of widgets) {
      const header = `(open now: ${spoken(w.role)}${w.name ? ` "${mask(clip(w.name, 60))}"` : ""})`;
      const got = pick(subtree(w.i).filter((k) => tier[k] === 2), Math.min(left - header.length - 1, cap - MARKER_ROOM - used - header.length - 1));
      if (got) {
        widgetHeaders.set(w.i, header);
        left -= got + header.length + 1;
        used += got + header.length + 1;
      }
    }
    carry = Math.max(0, left);
  }
  // Counted now: the rows numbered as items above are new elements too.
  if (freshOn) fresh = nodes.filter((x) => tier[x.i] === 3 && x.offered).length;
  const t3 = share(SHARE.fresh, `(new since your last action: ${fresh} element${fresh === 1 ? "" : "s"})`, ofTier(3));
  // The screen, then the rest of the page: its start and its end.
  const earlier = t1.got > 0 || widgetHeaders.size > 0 || t3.got > 0;
  const restHeader = "(the rest of the page)";
  let room = cap - MARKER_ROOM - used - (earlier ? restHeader.length + 1 : 0);
  room -= pick(ofTier(4), room);
  const fullRoom = room;
  if (opts.restCap !== undefined) room = Math.min(room, opts.restCap);
  const restCut = room < fullRoom;
  const rest = ofTier(5);
  const front = pick(rest, Math.floor(room * 0.8));
  room -= front;
  // The end of the page, from its last line back.
  {
    const back = rest.filter((k) => !take.has(k) && nodes[k]!.line !== undefined).reverse();
    let got = 0;
    for (const pass of [true, false]) {
      for (const k of back) {
        if (take.has(k) || nodes[k]!.keep !== pass) continue;
        if (got + cost(k) > room) continue;
        take.add(k);
        got += cost(k);
      }
    }
  }

  // Rendered in sections, each in page order.
  const text: string[] = [];
  if (formLine) text.push(formLine);
  /** How many kept lines a line sits under: in the pluck look its indent, so a box left out never seems to hold the lines after its kept parent. */
  const keptAbove = (k: number) => {
    let depth = 0;
    for (let p = nodes[k]!.parent; p >= 0; p = nodes[p]!.parent) if (take.has(p) && nodes[p]!.line !== undefined) depth++;
    return depth;
  };
  const lineOf = (k: number) => (opts.pluck ? `${PLUCK_INDENT.repeat(keptAbove(k))}${nodes[k]!.line!.trimStart()}` : nodes[k]!.line!);
  const section = (header: string, ks: number[]) => {
    const lines = ks.filter((k) => take.has(k)).map(lineOf);
    if (!lines.length) return;
    if (header) text.push(header);
    text.push(...lines);
  };
  section(t1.header, ofTier(1));
  for (const w of widgets) if (widgetHeaders.has(w.i)) section(widgetHeaders.get(w.i)!, subtree(w.i).filter((k) => tier[k] === 2));
  section(t3.header, ofTier(3));
  const restLines = nodes.filter((x) => (tier[x.i] === 4 || tier[x.i] === 5) && take.has(x.i)).map((x) => x.i);
  section(text.length > (formLine ? 1 : 0) ? restHeader : "", restLines);
  const hidden = nodes.filter((x) => x.offered && x.line !== undefined && !take.has(x.i)).length;
  // The form fields among them, by role and name: the actor knows a box is there to scroll_to.
  const cutFields = nodes.filter((x) => x.offered && x.line !== undefined && !take.has(x.i) && FIELD_ROLES.has(x.role)).map((x) => `${spoken(x.role)}${x.name ? ` "${mask(clip(x.name, 40))}"` : ""}`);
  const among = cutFields.length ? `, among them form fields: ${cutFields.slice(0, 8).join(", ")}${cutFields.length > 8 ? ` and ${cutFields.length - 8} more` : ""}` : "";
  // The page's lines of words left out for want of room: said too for a judge's look (about), which must know it didn't read it all.
  const cutWords = nodes.filter((x) => !x.offered && x.line !== undefined && !take.has(x.i)).length;
  const wordsToo = opts.about !== undefined && cutWords > 0 ? `, nor ${cutWords} line${cutWords === 1 ? "" : "s"} of its words` : "";
  // Lines cut to a window around the claim's words (above): never passed off as read whole.
  const partToo = partLines ? `; ${partLines} line${partLines === 1 ? "" : "s"} of its words ${partLines === 1 ? "is" : "are"} shown only in part` : "";
  if (hidden && restCut) text.push(`(the rest of this page is cut short after your first look in this step: ${hidden} more element${hidden === 1 ? "" : "s"} not shown${among}${partToo}; scroll if what you need isn't here)`);
  else if (hidden) text.push(`(${hidden} more element${hidden === 1 ? "" : "s"} on this page ${hidden === 1 ? "is" : "are"} not shown${among}${wordsToo}${partToo})`);
  else if (wordsToo) text.push(`(${cutWords} more line${cutWords === 1 ? "" : "s"} of this page's words ${cutWords === 1 ? "is" : "are"} not shown${partToo})`);
  else if (partLines) text.push(`(${partLines} line${partLines === 1 ? "" : "s"} of this page's words ${partLines === 1 ? "is" : "are"} shown only in part)`);

  // What is around each element: what comes before it in its box (its label, its record's name, the
  // fields above it), and in a row, a list item or a card also the cells, heading and controls after it;
  // never plain words after it (a "Synced 3" line a form redraws below its Save). The nearest box that has any, up
  // to 4 boxes up. A field's value is never part of it (a form redrawn as it is typed in is still the
  // same form), nor a control's state.
  /** After it in a row, only what names the record (its cells, its heading) and the row's controls count. */
  const NAMING = new Set(["cell", "gridcell", "rowheader", "heading"]);
  const aroundOf = (x: Node): string => {
    const mine = new Set(subtree(x.i));
    // The boxes it is in are where it is, not what is around it.
    for (let p = x.parent; p >= 0; p = nodes[p]!.parent) mine.add(p);
    for (let p = x.parent, up = 0; p >= 0 && up < 4; p = nodes[p]!.parent, up++) {
      const box = subtree(p);
      // A box that holds much of the page is no row: what is around is too much to be the same again.
      if (box.length > 400) return "";
      const whole = ROWISH.has(nodes[p]!.role);
      const said = box
        .filter((k) => k !== p && !mine.has(k) && (k < x.i || (whole && (INTERACTIVE.has(nodes[k]!.role) || NAMING.has(nodes[k]!.role)))))
        .map((k) => {
          const y = nodes[k]!;
          if (!y.role) return y.words ?? "";
          return INTERACTIVE.has(y.role) ? `${y.role} ${y.name}` : `${y.role} ${y.name} ${y.after ?? ""}`;
        })
        .map((w) => w.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join("\n");
      if (said) return createHash("sha1").update(`${up}\n${said}`).digest("hex").slice(0, 16);
    }
    return "";
  };
  // Only an element shown is offered, in page order.
  const refs: Snapshot["refs"] = new Map();
  for (const x of nodes) {
    if (!x.offered || !take.has(x.i) || !x.ref) continue;
    if (items.has(x.i)) {
      const within = itemWithin.get(x.i);
      refs.set(x.ref, { ref: x.ref, role: "item", name: x.name, nth: itemNth.get(x.i) ?? 0, ...(within ? { within } : {}), same: itemSeen.get(x.name) ?? 1, around: aroundOf(x) });
    } else {
      const f = x.framed ? opts.frames?.[x.framed] : undefined;
      refs.set(x.ref, { ref: x.ref, role: x.role, name: x.name, nth: nths.get(x.i) ?? 0, ...(f ? { frame: { path: f.path, nth: f.nth } } : {}), same: seen.get(`${x.framed ?? ""}\u0000${x.role}\u0000${x.name}`) ?? 1, around: aroundOf(x) });
    }
  }
  // Every usable element, each copy counted (two "Open" buttons aren't one), with its state: an arrow key
  // that moves [selected] changes the page as a person sees it.
  const stateOf = (x: Node) => (x.attrs.match(STATES) ?? []).join("");
  const usable = nodes.filter((x) => x.offered || (x.role && INTERACTIVE.has(x.role))).map((x) => `${items.has(x.i) ? "item" : x.role}\u0000${x.name}\u0000${stateOf(x)}`);
  const states = nodes.filter((x) => x.offered && x.line !== undefined && stateOf(x)).map((x) => `${items.has(x.i) ? "item" : spoken(x.role)}${x.name ? ` "${mask(clip(x.name, 60))}"` : ""}${stateOf(x).replace(/\]\[|\] \[/g, "] [")}`);
  // The page's own words, not its controls': a table that turned to its next page changes them.
  const pageWords = createHash("sha1").update(nodes.filter((x) => !x.offered && !(x.role && INTERACTIVE.has(x.role))).map((x) => `${x.role}\u0000${x.name}\u0000${x.role === "" ? x.words : (x.after ?? "")}`).join("\n")).digest("hex");
  const usableRefs = new Set(nodes.filter((x) => x.ref && (x.offered || INTERACTIVE.has(x.role))).map((x) => x.ref!));
  // What is open: the late layer holding the focus, and every outermost open widget, named.
  const open: string[] = [];
  if (lateTop) open.push(WIDGETS.has(lateTop.role) && lateTop.name ? `${spoken(lateTop.role)} "${mask(clip(lateTop.name, 60))}"` : `a layer with the focused ${focusWhat}`);
  for (const x of nodes) {
    const isWidget = WIDGETS.has(x.role) || (x.role === "combobox" && /\[expanded\]/.test(x.attrs)) || /\[modal\]/.test(x.attrs);
    if (!isWidget || (lateTop && subtreeHas(lateTop.i, x.i))) continue;
    let up = x.parent;
    let inner = false;
    for (; up >= 0; up = nodes[up]!.parent) if (WIDGETS.has(nodes[up]!.role) || /\[modal\]/.test(nodes[up]!.attrs)) inner = true;
    if (!inner) open.push(`${spoken(x.role)}${x.name ? ` "${mask(clip(x.name, 60))}"` : ""}`);
  }
  const screen = createHash("sha1").update(nodes.filter((x) => tier[x.i] === 4 && x.ref).map((x) => x.ref).join(" ")).digest("hex");
  const focusedLine = focus?.line?.trim() ?? (focus ? `${focus.role}${focus.name ? ` "${mask(focus.name)}"` : ""}` : undefined);
  // The fields' values: a value set by a custom picker (an option chosen, a day picked) with the focus elsewhere is a change too.
  const values = fieldValues(nodes, mask);
  const keys = createHash("sha1").update([...usable].sort().join("\n")).update(`\nfocus\u0000${focusedLine ?? ""}`).update(`\nwords\u0000${pageWords}`).update(values.length ? `\nvalues\u0000${values.join("\n")}` : "").digest("hex");
  const itemRefs = new Set([...items].map((k) => nodes[k]!.ref!).filter(Boolean));
  /** Every name and word in a box, as one line. */
  const allWords = (i: number) => subtree(i).map((k) => { const y = nodes[k]!; return [y.name, y.role === "" ? y.words : y.after].filter(Boolean).join(" "); }).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  // Masked before it is clipped, so a secret cut short is never left unmasked.
  const alerts = nodes.filter((x) => x.role === "alert").map((x) => clip(mask(allWords(x.i)), 200)).filter(Boolean);
  // The pluck look's pieces shown, and those left out as too small to see; the items about the question not shown whole.
  const pieces = new Map([...pieceAt].filter(([k, p]) => p.tiny || (take.has(k) && !nodes[k]!.offered)).map(([, { ref, ...p }]) => [ref, p]));
  const itemsCut = [...aboutItems].filter((i) => subtree(i).some((k) => nodes[k]!.line !== undefined && !take.has(k))).length;
  return {
    text: text.join("\n"),
    refs,
    ...(dialog ? { dialog: mask(dialog) } : {}),
    ...(focusedLine ? { focused: focusedLine } : {}),
    ...(focus?.ref && refs.has(focus.ref) ? { focusRef: focus.ref } : {}),
    ...(layer && t1.got ? { layer } : {}),
    keys,
    allRefs,
    hidden,
    ...(opts.about !== undefined && cutWords ? { cutWords } : {}),
    ...(partLines ? { partLines } : {}),
    open: [...new Set(open)],
    usable: usableRefs,
    screen,
    itemRefs,
    states,
    words: pageWords,
    ...(alerts.length ? { alerts } : {}),
    ...(cutFields.length ? { cutFields } : {}),
    ...(values.length ? { values } : {}),
    ...(opts.pluck ? { pieces, ...(itemsCut ? { itemsCut } : {}) } : {}),
  };
}

/** Text cut to about `n` characters at a word. */
function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const at = cut.lastIndexOf(" ");
  return `${(at > n / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

/** Roles of a field a form may need filled: marked when the browser wouldn't send it as it is. */
const FIELD_ROLES = new Set(["textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "spinbutton", "slider", "switch"]);

/** A visible form field the browser won't send as it is (a required one left empty, an email that isn't one). */
export interface Field {
  name: string;
  empty: boolean;
  message: string;
}

/** Runs in the page: the visible fields that are invalid, by the name a person reads on them. */
function invalidFields(): Field[] {
  const out: Field[] = [];
  for (const el of document.querySelectorAll("input, select, textarea")) {
    const f = el as HTMLInputElement;
    if (!f.willValidate || f.validity.valid || !f.form) continue;
    const box = f.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const name = (f.getAttribute("aria-label") || f.labels?.[0]?.textContent || f.placeholder || f.title || f.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
    out.push({ name, empty: !f.value, message: (f.validationMessage || "not valid").slice(0, 80) });
    if (out.length >= 8) break;
  }
  return out;
}

/** The address a frame's content is from: its own, or for a frame its page wrote (about:srcdoc, about:blank), its parent's, up the chain. */
export function ownerAddress(frame: Pick<Frame, "url" | "parentFrame">): string {
  let f: Pick<Frame, "url" | "parentFrame"> | null = frame;
  for (let up = 0; f && up < 10; up++) {
    const url = f.url();
    if (!/^about:(srcdoc|blank)\b/i.test(url)) return url;
    f = f.parentFrame();
  }
  return "";
}

/**
 * The embedded pages a snapshot holds, by the prefix of their refs: each iframe line's own ref is
 * resolved to its frame, whose address says whether it is on the test's site (`onSite`). Without
 * `onSite`, no frame is (its elements stay words only).
 */
async function framesOf(page: Page, yaml: string, mask: (s: string) => string, onSiteOf?: (url: string) => boolean): Promise<Record<string, FrameInfo>> {
  const out: Record<string, FrameInfo> = {};
  if (!onSiteOf || !/\[ref=f\d+e\d+\]/.test(yaml)) return out;
  const lines = yaml.split("\n");
  const pathOf = (url: string) => {
    try {
      return new URL(url).pathname;
    } catch {
      return "";
    }
  };
  const others = page.frames().filter((f) => f !== page.mainFrame());
  for (const [k, line] of lines.entries()) {
    const m = /^(\s*)- iframe\b.*\[ref=([a-z]*\d+[a-z\d]*)\]/.exec(line);
    if (!m) continue;
    const indent = m[1]!.length;
    let prefix: string | undefined;
    for (let j = k + 1; j < lines.length; j++) {
      const next = lines[j]!;
      if ((next.match(/^\s*/)?.[0].length ?? 0) <= indent) break;
      prefix = /\[ref=(f\d+)e\d+\]/.exec(next)?.[1];
      if (prefix) break;
    }
    if (!prefix || out[prefix]) continue;
    const frame = await page.locator(`aria-ref=${m[2]}`).elementHandle({ timeout: 1000 }).then((h) => h?.contentFrame() ?? null, () => null);
    if (!frame) continue;
    const url = frame.url();
    const path = pathOf(url);
    // A frame written by its page (srcdoc, or about:blank filled in by script) is that page's own: it is on
    // the site its parent is on, never on its own (a written frame inside an advert's is the advert's).
    const site = ownerAddress(frame);
    out[prefix] = { path: mask(path), nth: Math.max(0, others.filter((f) => pathOf(f.url()) === path).indexOf(frame)), onSite: /^https?:/.test(site) && onSiteOf(site) };
  }
  return out;
}

/**
 * Runs in the page, self-contained. The words of every drawn element a person can click or tab to
 * that says so only in its code (an onclick, a tabindex), not by its role or its pointer: "div soup"
 * (`<div onclick=…>Save</div>`, `<div tabindex=0>Next</div>`). Shadow roots too. Their words, each
 * one's as innerText reads it, spaces made one, with its box on the screen (so only its own row is
 * numbered, not another row with the same words); at most 300. A click listener added in script
 * (addEventListener, as React and Vue attach theirs) can't be seen from the page: such a box is found
 * only when it also has a tabindex, an onclick or its own pointer cursor (Playwright marks that one).
 */
export function clickableWords(): Clickable[] {
  const NATIVE = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "LABEL", "SUMMARY", "OPTION", "BODY", "HTML"]);
  const ROLE_OK = /^(|generic|none|presentation|group|listitem|row|cell|gridcell)$/;
  const out: { words: string; box: [number, number, number, number] }[] = [];
  let seen = 0;
  const visit = (root: Document | ShadowRoot) => {
    for (const el of root.querySelectorAll<HTMLElement>("*")) {
      if (++seen > 20000 || out.length >= 300) return;
      if (el.shadowRoot) visit(el.shadowRoot);
      if (NATIVE.has(el.tagName) || !ROLE_OK.test(el.getAttribute("role") ?? "")) continue;
      const tab = el.getAttribute("tabindex");
      const says = ["onclick", "oncontextmenu", "ondblclick", "onmousedown", "onmouseup", "onpointerdown"].some((h) => el.hasAttribute(h) || typeof (el as unknown as Record<string, unknown>)[h] === "function") || (tab !== null && Number(tab) >= 0);
      if (!says || el.closest("a, button, label, summary, [role=button], [role=link]")) continue;
      const box = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (!box.width || !box.height || st.visibility === "hidden" || st.display === "none" || st.cursor === "pointer") continue;
      const words = (el.innerText ?? "").replace(/\s+/g, " ").trim();
      if (words && words.length <= 200) out.push({ words, box: [box.x, box.y, box.width, box.height] });
    }
  };
  visit(document);
  return out;
}

/** A box clickable only by its code: its words and where it is ([x, y, w, h], as the snapshot's boxes). */
export type Clickable = { words: string; box: [number, number, number, number] };

/**
 * The snapshot with every plain row whose words are those of a clickable element (clickableWords)
 * marked "[cursor=pointer]", as Playwright marks a row with a pointer: compact() then numbers it as an
 * item. A row's words are its own and its children's, as a person reads them.
 */
export function markClickable(yaml: string, words: readonly (string | Clickable)[]): string {
  if (!words.length) return yaml;
  const said1 = (w: string) => w.replace(/\s+/g, " ").trim();
  // Words alone (no box known): any row with them. With a box: only the row drawn there.
  const want = new Set(words.filter((w): w is string => typeof w === "string").map(said1));
  const boxes = new Map<string, Clickable["box"][]>();
  for (const w of words) if (typeof w !== "string") boxes.set(said1(w.words), [...(boxes.get(said1(w.words)) ?? []), w.box]);
  const near = (a: readonly number[], b: readonly number[]) => a.every((v, k) => Math.abs(v - b[k]!) <= 1.5);
  const lines = yaml.split("\n");
  const indentOf = (l: string) => l.match(/^\s*/)?.[0].length ?? 0;
  const ownWords = (l: string): string => {
    const t = l.replace(/^\s*- /, "");
    const m = /^(?:text: )?(.*)$/.exec(t);
    if (/^[a-z]+(?: "|\b)/.test(t) && !/^text: /.test(t)) {
      const after = /^(?:[a-z]+)(?: "(?:[^"\\]|\\.)*")?(?: \[[^\]]*\])*(?::\s?(.*))?$/.exec(t)?.[1] ?? "";
      return scalar(after);
    }
    return /^\/(url|placeholder):/.test(m?.[1] ?? "") ? "" : scalar(m?.[1] ?? "");
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const m = /^(\s*)- (generic|listitem|group|none|presentation|(?:row|cell|gridcell)(?: "(?:[^"\\]|\\.)*")?)( \[[^\]]*\])*( \[ref=e\d+\])/.exec(line);
    if (!m || /\[cursor=pointer\]/.test(line)) continue;
    const ind = indentOf(line);
    const parts = [ownWords(line)];
    for (let j = i + 1; j < lines.length && indentOf(lines[j]!) > ind; j++) parts.push(ownWords(lines[j]!));
    // A table part named by its words alone (gridcell "9", no text under it) says them by its name.
    const named = /^(?:row|cell|gridcell) "((?:[^"\\]|\\.)*)"/.exec(m[2]!)?.[1];
    const said = (parts.filter(Boolean).join(" ") || (named ? unquote(named) : "")).replace(/\s+/g, " ").trim();
    if (!said) continue;
    const rowBox = /\[box=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\]/.exec(line)?.slice(1).map(Number);
    const placed = boxes.get(said);
    // A row with no box (a snapshot without boxes) is matched by words only when it is the only one with them.
    const byBox = placed && (rowBox ? placed.some((b) => near(b, rowBox)) : placed.length === 1 && lines.filter((l) => l.includes(said)).length === 1);
    if (!want.has(said) && !byBox) continue;
    const at = line.indexOf(m[4]!) + m[4]!.length;
    lines[i] = `${line.slice(0, at)} [cursor=pointer]${line.slice(at)}`;
  }
  return lines.join("\n");
}

/**
 * Runs in the page, self-contained. A row of 3 to 12 like choices (same tag, same height, short words,
 * clickable) with no ARIA state of their own, where exactly one is drawn unlike all the others (its
 * border, background, weight or colour): the one a custom picker shows as picked, by its look only
 * (a plan card, a chip, a segmented control). A hovered or focused one counts only when its border or
 * weight differs too (a hover or focus ring alone isn't a pick). Their boxes. A hint for the actor
 * only ("[looks selected]"): never a check or a pass.
 */
export function styledPicks(): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const groups = new Map<Element, HTMLElement[]>();
  let seen = 0;
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    if (++seen > 20000) break;
    const p = el.parentElement;
    if (!p || /^(INPUT|SELECT|TEXTAREA|OPTION|SCRIPT|STYLE)$/.test(el.tagName)) continue;
    const st = getComputedStyle(el);
    const clicky = st.cursor === "pointer" || /^(BUTTON|A)$/.test(el.tagName) || /^(button|tab|radio|option)$/.test(el.getAttribute("role") ?? "");
    if (!clicky) continue;
    groups.set(p, [...(groups.get(p) ?? []), el]);
  }
  const STATE = "[aria-selected],[aria-checked],[aria-pressed],[aria-current]";
  for (const [, els] of groups) {
    if (out.length >= 20) break;
    if (els.length < 3 || els.length > 12) continue;
    if (new Set(els.map((e) => e.tagName)).size > 1 || els.some((e) => e.matches(STATE) || e.querySelector(STATE))) continue;
    const boxes = els.map((e) => e.getBoundingClientRect());
    if (boxes.some((b) => b.width < 2 || b.height < 2) || Math.max(...boxes.map((b) => b.height)) - Math.min(...boxes.map((b) => b.height)) > 4) continue;
    const words = els.map((e) => (e.innerText ?? "").replace(/\s+/g, " ").trim());
    if (words.some((w) => !w || w.length > 40) || new Set(words).size < els.length) continue;
    const firm = (e: HTMLElement) => { const st = getComputedStyle(e); return [st.borderTopColor, st.borderTopWidth, st.borderTopStyle, st.fontWeight].join("|"); };
    const soft = (e: HTMLElement) => { const st = getComputedStyle(e); return [st.backgroundColor, st.color, st.outlineStyle, st.outlineColor, st.boxShadow, st.textDecorationLine].join("|"); };
    const sig = els.map((e) => `${firm(e)}#${soft(e)}`);
    const odd = sig.map((x, k) => sig.filter((y, j) => j !== k && y === x).length === 0);
    if (odd.filter(Boolean).length !== 1) continue;
    const k = odd.indexOf(true);
    const others = sig.filter((_x, j) => j !== k);
    if (new Set(others).size !== 1) continue;
    const el = els[k]!;
    if ((el.matches(":hover") || el.matches(":focus")) && firm(el) === firm(els[k === 0 ? 1 : 0]!)) continue;
    const b = boxes[k]!;
    out.push([b.x, b.y, b.width, b.height]);
  }
  return out;
}

/** The snapshot with the row drawn at each box in `boxes` (styledPicks) marked "[looks selected]". */
export function markPicked(yaml: string, boxes: readonly (readonly number[])[]): string {
  if (!boxes.length) return yaml;
  const near = (a: readonly number[], b: readonly number[]) => a.every((v, k) => Math.abs(v - b[k]!) <= 1.5);
  return yaml
    .split("\n")
    .map((line) => {
      const box = /\[box=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\]/.exec(line)?.slice(1).map(Number);
      if (!box || / \[looks selected\]/.test(line) || !/ \[ref=/.test(line) || !boxes.some((b) => near(b, box))) return line;
      const at = line.indexOf(" [ref=");
      return `${line.slice(0, at)} [looks selected]${line.slice(at)}`;
    })
    .join("\n");
}

/** A control whose accessible name and visible words differ: its name, the words drawn, and its box. */
export type Shown = { name: string; shows: string; box: [number, number, number, number] };

/**
 * Runs in the page, self-contained. Every drawn button, link or field whose accessible name (an
 * aria-label) shares no word with what a person sees on it: a button's own drawn words (screen-reader
 * only text, clipped to a pixel, left out), a field's visible <label> or the words beside it in its own
 * row. Icon buttons (no drawn words) and names that only add to the words ("Add Blue shirt to cart" on
 * "Add to cart") aren't listed. At most 100.
 */
export function shownWords(): Shown[] {
  const out: Shown[] = [];
  const wordsOf = (t: string) => new Set((t.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []));
  const differ = (a: string, b: string) => {
    const x = wordsOf(a);
    const y = wordsOf(b);
    if (!x.size || !y.size) return false;
    for (const w of x) if (y.has(w)) return false;
    return true;
  };
  const drawn = (e: Element) => {
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && st.visibility !== "hidden" && st.display !== "none" && !/rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(st.clip);
  };
  const ownText = (el: Element) => {
    const parts: string[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      let ok = true;
      for (let p = t.parentElement; p && ok; p = p === el ? null : p.parentElement) if (!drawn(p)) ok = false;
      if (ok && t.textContent) parts.push(t.textContent);
    }
    return parts.join(" ").replace(/\s+/g, " ").trim();
  };
  const FIELD = "input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]), textarea, select";
  for (const el of document.querySelectorAll<HTMLElement>("button, a[href], [role=button], [role=link], [role=tab], [role=menuitem], " + FIELD)) {
    if (out.length >= 100) break;
    const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((x) => (x ? document.getElementById(x)?.textContent ?? "" : "")).join(" ").trim();
    const name = (el.getAttribute("aria-label") || by).replace(/\s+/g, " ").trim();
    if (!name || !drawn(el)) continue;
    let shows = "";
    if (el.matches(FIELD)) {
      const f = el as HTMLInputElement;
      const label = [...(f.labels ?? [])].filter(drawn).map(ownText).join(" ").trim();
      const row = el.parentElement;
      shows = label || (row && row.querySelectorAll(FIELD).length === 1 ? ownText(row) : "");
    } else shows = ownText(el);
    if (!shows || shows.length > 80 || !differ(name, shows)) continue;
    const r = el.getBoundingClientRect();
    out.push({ name, shows, box: [r.x, r.y, r.width, r.height] });
  }
  return out;
}

/**
 * The snapshot with each control in `shown` marked [shows "…"], the words a person sees on it: by
 * its accessible name and its box (or its name alone, when the snapshot has no boxes and only one row
 * has that name). The actor then reads both, and the goal says which one counts.
 */
export function markShown(yaml: string, shown: readonly Shown[]): string {
  if (!shown.length) return yaml;
  const near = (a: readonly number[], b: readonly number[]) => a.every((v, k) => Math.abs(v - b[k]!) <= 1.5);
  const lines = yaml.split("\n");
  const esc = (t: string) => t.replace(/["\]\[]/g, "'");
  for (let i = 0; i < lines.length; i++) {
    const m = LINE.exec(lines[i]!.replace(/^(\s*)- '(.*)'(:?)$/, (_x, a: string, b: string, c: string) => `${a}- ${b.replace(/''/g, "'")}${c}`));
    if (!m || m[3] === undefined || !/\[ref=/.test(m[4] ?? "") || /\[shows /.test(m[4] ?? "")) continue;
    const name = unquote(m[3]);
    const rowBox = /\[box=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\]/.exec(m[4] ?? "")?.slice(1).map(Number);
    const same = shown.filter((x) => x.name === name);
    const hit = rowBox ? same.find((x) => near(x.box, rowBox)) : same.length === 1 && lines.filter((l) => l.includes(`"${m[3]}"`)).length === 1 ? same[0] : undefined;
    if (!hit) continue;
    const at = lines[i]!.indexOf("[ref=");
    lines[i] = `${lines[i]!.slice(0, at)}[shows "${esc(hit.shows)}"] ${lines[i]!.slice(at)}`;
  }
  return lines.join("\n");
}

/**
 * A look at the page now. `prev`, the last look (or its refs): what is new since is shown near the
 * top. `cap`: the room, the actor's by default. `onSite`: whether an embedded page's address is on
 * the test's site, so its elements may be offered. `pluck`: the answer step's look (CompactOptions.pluck), with the
 * page read for its groups (drawnFacts).
 */
export async function observe(page: Page, mask: (s: string) => string = (s) => s, prev?: Pick<Snapshot, "allRefs" | "itemRefs"> | Set<string>, cap = SNAPSHOT_CHARS, o: { onSite?: (url: string) => boolean; restCap?: number; keepFor?: string; about?: readonly string[]; pluck?: boolean } = {}): Promise<Snapshot> {
  await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
  let yaml = await page.ariaSnapshot({ mode: "ai", boxes: true, timeout: 5000 }).catch(() => page.ariaSnapshot({ mode: "ai", timeout: 5000 }).catch(() => ""));
  const fields = await page.evaluate(invalidFields).catch(() => [] as Field[]);
  // A row clickable only by its code (an onclick, a tabindex) is numbered as one with a pointer is.
  const clickable = await page.evaluate(clickableWords).catch(() => [] as Clickable[]);
  if (clickable.length) yaml = markClickable(yaml, clickable);
  // A control whose accessible name says something other than its visible words is shown with both.
  const lying = await page.evaluate(shownWords).catch(() => [] as Shown[]);
  if (lying.length) yaml = markShown(yaml, lying);
  // A custom choice (a plan card, a chip) that shows it is picked only by its look: marked [looks selected].
  const picked = await page.evaluate(styledPicks).catch(() => [] as Clickable["box"][]);
  if (picked.length) yaml = markPicked(yaml, picked);
  // A rich text editor with no role (a bare contenteditable box) is left out of the outline when empty: shown as a text box.
  const editables = await editablesMarked(page, yaml).catch(() => ({ yaml, looked: 0 }));
  yaml = editables.yaml;
  // A drawn box with no role and no name (a context-menu area, a drop zone), left out though numbered: put back as a "box".
  yaml = await markBareTargets(page, yaml, PROBES - editables.looked).catch(() => yaml);
  const viewport = page.viewportSize() ?? undefined;
  const prevRefs = prev instanceof Set ? prev : prev?.allRefs;
  const frames = await framesOf(page, yaml, mask, o.onSite).catch(() => ({}));
  const prevItems = prev instanceof Set ? undefined : prev?.itemRefs;
  const drawn = o.pluck ? await drawnOf(page, yaml).catch(() => new Map<string, Drawn>()) : undefined;
  const c = compact(yaml, mask, cap, fields, { ...(prevRefs ? { prev: prevRefs } : {}), ...(prevItems ? { prevItems } : {}), ...(viewport ? { viewport } : {}), frames, ...(o.restCap !== undefined ? { restCap: o.restCap } : {}), ...(o.keepFor ? { keepFor: o.keepFor } : {}), ...(o.about ? { about: o.about } : {}), ...(drawn ? { pluck: true, drawn } : {}) });
  const url = page.url();
  return { url: mask(withoutSecrets(url)), title: mask(await page.title().catch(() => "")), ...c, keys: createHash("sha1").update(`${url}\n${c.keys}`).digest("hex") };
}

/** Runs in the page: how many drawn boxes take typing by contenteditable alone (no role of their own). Self-contained. */
export function bareEditables(): number {
  let n = 0;
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("[contenteditable]:not([contenteditable=false])"))) {
    if (!el.isContentEditable || el.getAttribute("role") || /^(INPUT|TEXTAREA)$/.test(el.tagName) || el.parentElement?.isContentEditable) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden") n++;
  }
  return n;
}

/**
 * The outline with each bare contenteditable box (bareEditables) said as a text box: an empty one, which
 * the outline leaves out though Playwright numbered it, is put back at its number's place; one holding
 * words ("generic [ref=e4]: release approved") is said as a text box holding them. Found by its number
 * (aria-ref) only, at most 60 numbers looked at. The top page only. Measured, nothing typed.
 */
export async function markEditable(page: Page, yaml: string): Promise<string> {
  return (await editablesMarked(page, yaml)).yaml;
}

/** markEditable's outline, and how many numbers it looked at (the bare targets' probes share its bound). */
async function editablesMarked(page: Page, yaml: string): Promise<{ yaml: string; looked: number }> {
  if (!yaml || !(await page.evaluate(bareEditables).catch(() => 0))) return { yaml, looked: 0 };
  const lines = yaml.split("\n");
  const refAt = new Map<number, number>();
  lines.forEach((l, k) => {
    const m = /\[ref=e(\d+)\]/.exec(l);
    if (m) refAt.set(Number(m[1]), k);
  });
  if (!refAt.size) return { yaml, looked: 0 };
  const top = Math.max(...refAt.keys());
  const probe = async (n: number) =>
    page
      .locator(`aria-ref=e${n}`)
      .evaluate((el: Element) => {
        const h = el as HTMLElement;
        if (!h.isContentEditable || h.getAttribute("role") || /^(INPUT|TEXTAREA)$/.test(h.tagName) || h.parentElement?.isContentEditable) return null;
        const r = h.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return null;
        const by = (h.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? "").join(" ");
        return (h.getAttribute("aria-label") || by || h.getAttribute("aria-placeholder") || h.getAttribute("data-placeholder") || h.getAttribute("placeholder") || h.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      }, undefined, { timeout: 500 })
      .catch(() => null);
  const named = (name: string) => (name ? ` "${name.replace(/"/g, '\\"')}"` : "");
  let looked = 0;
  // Bare boxes holding words: their generic line, said as a text box.
  for (const [n, k] of refAt) {
    if (looked >= 60) break;
    if (!/^\s*- generic\b/.test(lines[k]!)) continue;
    looked++;
    const name = await probe(n);
    if (name !== null) lines[k] = lines[k]!.replace(/- generic\b( ")?/, (_m, q: string | undefined) => (q ? `- textbox${q}` : `- textbox${named(name)}`));
  }
  // Empty ones: numbers the outline skipped.
  const add: { after: number; line: string }[] = [];
  for (let n = 1; n < top && looked < 60; n++) {
    if (refAt.has(n)) continue;
    looked++;
    const name = await probe(n);
    if (name === null) continue;
    let below = n - 1;
    while (below > 0 && !refAt.has(below)) below--;
    const k = refAt.get(below) ?? 0;
    const ind = (lines[k]!.match(/^\s*/)?.[0].length ?? 0) + (lines[k]!.trimEnd().endsWith(":") ? 2 : 0);
    add.push({ after: k, line: `${" ".repeat(ind)}- textbox${named(name)} [ref=e${n}]` });
  }
  for (const a of add.sort((x, y) => y.after - x.after)) lines.splice(a.after + 1, 0, a.line);
  return { yaml: lines.join("\n"), looked };
}

/** What a bare target is, read in the page: what its handlers say it answers ("right-click", "double-click", "press"), its box and its pointer. */
export type BareHit = { on: string[]; box: [number, number, number, number]; pointer: boolean };

/**
 * Runs in the page, self-contained. A "bare target": a drawn box with no role and no name that the outline leaves
 * out though Playwright numbered it (a dashed context-menu area, an empty drop zone). Never a native control nor
 * inside one (or inside an element with an interactive role), never a contenteditable box (markEditable's), never in
 * a shadow root or a frame; at least 12×12 CSS pixels, drawn (not hidden, not see-through), on the document, and at
 * most 60% of the screen (no page wrapper). And either it offers an action in its code (an onclick, oncontextmenu,
 * ondblclick, onmousedown, onmouseup or onpointerdown, or a tabindex of 0 or more; a listener added in script can't
 * be seen), or it is an empty box that paints itself (a border, an outline, a background picture, or a background
 * colour of its own). With `one`: whether that element is one (its hit, or null). With none: the index in
 * document.querySelectorAll("*") of each one on the page, in document order, at most 20000 elements looked at.
 */
export function bareTargets(one: Element | null): BareHit | null | number[] {
  const NATIVE = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "LABEL", "SUMMARY", "OPTION", "BODY", "HTML", "HEAD", "SCRIPT", "STYLE", "TEMPLATE", "IFRAME", "FRAME", "OBJECT", "EMBED", "IMG", "CANVAS", "VIDEO", "AUDIO", "PICTURE", "SVG"]);
  const ROLE_OK = /^(|generic|none|presentation)$/;
  const INSIDE = "a, button, input, select, textarea, label, summary, option, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=radio], [role=switch], [role=treeitem], [role=slider], [role=textbox], [role=combobox]";
  const HANDLERS: [string, string][] = [["onclick", ""], ["oncontextmenu", "right-click"], ["ondblclick", "double-click"], ["onmousedown", "press"], ["onmouseup", ""], ["onpointerdown", "press"]];
  const alpha = (c: string) => {
    if (!c || c === "transparent") return 0;
    const m = /rgba?\(([^)]*)\)/.exec(c);
    if (!m) return 1;
    const parts = m[1]!.split(/[\s,\/]+/).filter(Boolean);
    return parts.length >= 4 ? Number.parseFloat(parts[3]!) : 1;
  };
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  const docW = Math.max(document.documentElement.scrollWidth, vw);
  const docH = Math.max(document.documentElement.scrollHeight, vh);
  const clear = new Map<Element, boolean>();
  const seeThrough = (el: Element | null): boolean => {
    if (!el || el === document.documentElement) return false;
    const known = clear.get(el);
    if (known !== undefined) return known;
    const out = getComputedStyle(el).opacity === "0" || seeThrough(el.parentElement);
    clear.set(el, out);
    return out;
  };
  const check = (el: Element): BareHit | null => {
    if (!(el instanceof HTMLElement) || NATIVE.has(el.tagName.toUpperCase())) return null;
    if (el.getRootNode() !== document || !ROLE_OK.test((el.getAttribute("role") ?? "").trim())) return null;
    if (el.isContentEditable || (el.parentElement && el.parentElement.closest(INSIDE))) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12 || r.width * r.height > 0.6 * vw * vh) return null;
    const x = r.left + window.scrollX;
    const y = r.top + window.scrollY;
    if (x + r.width <= 0 || y + r.height <= 0 || x >= docW || y >= docH) return null;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.visibility === "collapse" || st.display === "none") return null;
    const on: string[] = [];
    let acts = false;
    for (const [h, says] of HANDLERS) {
      if (el.hasAttribute(h) || typeof (el as unknown as Record<string, unknown>)[h] === "function") {
        acts = true;
        if (says && !on.includes(says)) on.push(says);
      }
    }
    const tab = el.getAttribute("tabindex");
    if (tab !== null && tab.trim() !== "" && Number.isFinite(Number(tab)) && Number(tab) >= 0) acts = true;
    if (!acts) {
      if (el.children.length || (el.innerText ?? "").trim() !== "") return null;
      const sides = ["Top", "Right", "Bottom", "Left"] as const;
      const css = st as unknown as Record<string, string>;
      const border = sides.some((sd) => Number.parseFloat(css[`border${sd}Width`] ?? "0") > 0 && css[`border${sd}Style`] !== "none" && css[`border${sd}Style`] !== "hidden" && alpha(css[`border${sd}Color`] ?? "") > 0);
      const outline = Number.parseFloat(st.outlineWidth || "0") > 0 && st.outlineStyle !== "none" && alpha(st.outlineColor) > 0;
      const picture = Boolean(st.backgroundImage) && st.backgroundImage !== "none";
      let fill = false;
      if (alpha(st.backgroundColor) > 0) {
        let under = "rgb(255, 255, 255)";
        for (let p = el.parentElement; p; p = p.parentElement) {
          const bg = getComputedStyle(p).backgroundColor;
          if (alpha(bg) > 0) {
            under = bg;
            break;
          }
        }
        fill = st.backgroundColor !== under;
      }
      if (!border && !outline && !picture && !fill) return null;
    }
    // See-through, itself or by an ancestor: read last (the costly walk), each ancestor once per look.
    if (seeThrough(el)) return null;
    return { on, box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], pointer: st.cursor === "pointer" };
  };
  if (one) return check(one);
  const out: number[] = [];
  const all = document.querySelectorAll("*");
  for (let k = 0; k < all.length && k < 20000; k++) if (check(all[k]!)) out.push(k);
  return out;
}

/** At most this many bare targets are put in one look, in page order. */
export const BARE_MAX = 20;
/** Numbers looked at past the outline's highest one: a bare box at the page's end. */
const BARE_TAIL = 40;
/** The numbers markEditable and markBareTargets look at together, in one look. */
export const PROBES = 80;

/**
 * The outline with each bare target (bareTargets) put back at its number's place as a "box" line, at most
 * BARE_MAX, in page order: `- box [ref=e4] [box=x,y,w,h] [cursor=pointer] [on right-click]`. It has no name and no
 * words, so no check reads it; it only gives the actor a number to press. The skipped numbers are looked at up to
 * the highest one plus BARE_TAIL, at most `budget` of them. The top page only. Measured, nothing pressed.
 */
export async function markBareTargets(page: Page, yaml: string, budget = PROBES): Promise<string> {
  if (!yaml || budget <= 0) return yaml;
  const found = await page.evaluate(bareTargets, null).catch(() => [] as number[]);
  if (!Array.isArray(found) || !found.length) return yaml;
  const lines = yaml.split("\n");
  const refAt = new Map<number, number>();
  lines.forEach((l, k) => {
    const m = /\[ref=e(\d+)\]/.exec(l);
    if (m) refAt.set(Number(m[1]), k);
  });
  if (!refAt.size) return yaml;
  const top = Math.max(...refAt.keys());
  const add: { n: number; after: number; line: string }[] = [];
  let looked = 0;
  for (let n = 1; n <= top + BARE_TAIL && looked < budget && add.length < BARE_MAX && add.length < found.length; n++) {
    if (refAt.has(n)) continue;
    looked++;
    const at = page.locator(`aria-ref=e${n}`);
    // Past the highest number, the first one Playwright never gave ends the numbers.
    if ((await at.count().catch(() => 0)) !== 1) {
      if (n > top) break;
      continue;
    }
    const hit = await at.evaluate(bareTargets, null, { timeout: 3000 }).catch(() => null);
    if (!hit || Array.isArray(hit)) continue;
    let below = n - 1;
    while (below > 0 && !refAt.has(below)) below--;
    const k = refAt.get(below) ?? 0;
    const ind = (lines[k]!.match(/^\s*/)?.[0].length ?? 0) + (lines[k]!.trimEnd().endsWith(":") ? 2 : 0);
    const marks = `${hit.pointer ? " [cursor=pointer]" : ""}${hit.on.map((w) => ` [on ${w}]`).join("")}`;
    add.push({ n, after: k, line: `${" ".repeat(ind)}- box [ref=e${n}] [box=${hit.box.join(",")}]${marks}` });
  }
  // The last first, so boxes after the same line stay in page order.
  for (const a of add.sort((x, y) => y.after - x.after || y.n - x.n)) lines.splice(a.after + 1, 0, a.line);
  return lines.join("\n");
}

/** An address as a change line says it: its path and query, without secrets, clipped. */
function pathAndQuery(url: string): string {
  try {
    const u = new URL(withoutSecrets(url));
    return clip(`${u.pathname}${u.search}`, 100);
  } catch {
    return clip(url, 100);
  }
}

/**
 * The lines of words (not controls: no number) that one look's text has and the one before didn't, as
 * a person reads them ("Order placed"), at most `max`. From the masked looks only.
 */
/**
 * How many options the outline lists under the combobox numbered `ref` (a select's, which it lists open or
 * closed), counting a "… N more options" line by its number. 0 when it lists none, or has no such combobox. Pure.
 */
export function optionsListedUnder(text: string, ref: string): number {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.includes(`[${ref}] combobox`));
  if (at < 0) return 0;
  const base = lines[at]!.match(/^\s*/)![0].length;
  let n = 0;
  for (const l of lines.slice(at + 1)) {
    if (!l.trim()) continue;
    if (l.match(/^\s*/)![0].length <= base) break;
    if (/^\s*option\b/.test(l)) n++;
    const more = /^\s*… (\d+) more options$/.exec(l);
    if (more) n += Number(more[1]);
  }
  return n;
}

export function newWordLines(before: string, after: string, max = 2): string[] {
  const words = (text: string): string[] => {
    const out: string[] = [];
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      // Controls (a number), the look's own notes ("(new since …)"), and bare roles ("img", "alert") aren't words.
      if (!line || /\[(?:f\d+)?e\d+\]/.test(line) || line.startsWith("(") || /^[a-z]+(?: \[[^\]]*\])*$/.test(line)) continue;
      const own = /^[a-z]+(?: "[^"]*")?(?: \[[^\]]*\])*: (.+)$/.exec(line)?.[1] ?? /^[a-z]+ "(.+)"(?: \[[^\]]*\])*$/.exec(line)?.[1] ?? line;
      if (own.trim()) out.push(own.trim());
    }
    return out;
  };
  const had = new Set(words(before));
  return [...new Set(words(after).filter((w) => !had.has(w)))].slice(0, max);
}

/** The field values in `after` that weren't in `before` (each `text box "Name" = "value"`). Pure. */
export function valuesChanged(before: readonly string[] = [], after: readonly string[] = []): string[] {
  const had = new Set(before);
  return after.filter((v) => !had.has(v));
}

/**
 * What an action changed, as one line for the actor's history: where the page went, what opened or
 * closed, where the focus moved, how many elements came or went, or that nothing changed (the
 * fingerprint is the same). Built from the two looks only (masked already): it steers the actor,
 * never a verdict.
 */
export function changeOf(before: Snapshot, after: Snapshot): string {
  if (before.keys === after.keys && before.url === after.url) return "→ no change on the page";
  if (before.url !== after.url) {
    // Masked addresses: a value masked inside a port ("5{cvc}0") is no longer an address, and differs.
    const parse = (u: string) => {
      try {
        return new URL(u, "http://x/");
      } catch {
        return undefined;
      }
    };
    const a = parse(before.url);
    const b = parse(after.url);
    if (!a || !b || a.origin !== b.origin || a.pathname !== b.pathname || a.search !== b.search) return `→ went to ${pathAndQuery(after.url)}`;
  }
  const added = [...after.usable].filter((r) => !before.usable.has(r)).length;
  const gone = [...before.usable].filter((r) => !after.usable.has(r)).length;
  const parts: string[] = [];
  // What the page now says out loud (role=alert), word for word: "6 new elements appeared" alone loses it once the actor goes back a page.
  for (const a of (after.alerts ?? []).filter((x) => !(before.alerts ?? []).includes(x)).slice(0, 2)) parts.push(`the page says "${a}"`);
  const opened = after.open.filter((w) => !before.open.includes(w));
  const closed = before.open.filter((w) => !after.open.includes(w));
  for (const w of opened) parts.push(`opened: ${w}${added ? `, with ${added} new element${added === 1 ? "" : "s"} (shown first)` : ""}`);
  for (const w of closed) parts.push(`closed: ${w}`);
  // The focused element itself, not what it now holds: typing into a box doesn't move the focus.
  const which = (f?: string) => (f ?? "").replace(/\]: .*$/, "]");
  if (after.focused && which(after.focused) !== which(before.focused)) {
    parts.push(`focus moved to ${clip(after.focused, 80)}`);
    // A press that moved the focus and also put words on the page ("Saved", "All set"):
    // the words are said too, so the press isn't read as one that only focused its own control.
    if (!opened.length && !added && !gone && before.words !== undefined && before.words !== after.words) {
      const said = newWordLines(before.text, after.text);
      if (said.length) parts.push(`new words on the page: ${said.map((w) => `"${clip(w, 80)}"`).join(", ")}`);
    }
  }
  else if (after.focused && after.focused !== before.focused && !opened.length && !added && !gone) parts.push("the focused field changed; nothing else did");
  if (!opened.length && added) parts.push(`${added} new element${added === 1 ? "" : "s"} appeared`);
  if (!closed.length && gone) parts.push(`${gone} element${gone === 1 ? "" : "s"} went away`);
  // What the page now says, too, when only a few controls came or went (a calendar stepped to a month of
  // another length): "1 new element appeared" alone hides that the month's name changed.
  if (!opened.length && !closed.length && (added || gone) && !parts.some((x) => x.startsWith("new words")) && before.words !== undefined && before.words !== after.words) {
    const said = newWordLines(before.text, after.text);
    if (said.length) parts.push(`new words on the page: ${said.map((w) => `"${clip(w, 80)}"`).join(", ")}`);
  }
  // What an arrow key or a toggle moved: an element's state, said by the elements that now have it.
  const nowState = (after.states ?? []).filter((x) => !(before.states ?? []).includes(x));
  if (!parts.length && nowState.length) parts.push(`now ${nowState.slice(0, 2).map((x) => clip(x, 80)).join(", ")}${nowState.length > 2 ? ` and ${nowState.length - 2} more` : ""}`);
  else if (!parts.length && (before.states ?? []).some((x) => !(after.states ?? []).includes(x))) parts.push("an element's state changed");
  // A value a press set in a field that isn't the focused one (a day picked into a date box): said too.
  const valueNow = valuesChanged(before.values, after.values).filter((v) => !after.focused || !after.focused.includes(/"[^"]*"/.exec(v)?.[0] ?? v));
  if (!parts.length && valueNow.length) parts.push(`a field's value changed: now ${valueNow.slice(0, 2).join(", ")}${valueNow.length > 2 ? ` and ${valueNow.length - 2} more` : ""}`);
  else if (!parts.length && valuesChanged(after.values, before.values).length) parts.push("a field's value was emptied");
  else if (valueNow.length) parts.push(`a field's value changed: now ${valueNow.slice(0, 2).join(", ")}`);
  if (!parts.length && before.words !== undefined && before.words !== after.words) {
    // The new words said (a status line "Design review is done" after a drag), so a move that took isn't tried again.
    const said = newWordLines(before.text, after.text);
    parts.push(`the page's words changed (nothing you can use came or went)${said.length ? `: new words ${said.map((w) => `"${clip(w, 80)}"`).join(", ")}` : ""}`);
  }
  if (!parts.length) parts.push(before.screen !== after.screen ? "the page moved; nothing else changed" : "something changed on the page, but nothing you can use");
  return `→ ${parts.join("; ")}`;
}
