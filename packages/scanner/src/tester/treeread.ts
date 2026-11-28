/**
 * One set of eyes: the page as the actor, the planner and the judges read it (Playwright's ai-mode accessibility
 * snapshot, the YAML observe() also reads), parsed into nodes. Pure: no browser, so every rule here is unit-tested
 * from YAML alone.
 *
 * Each node gives its role, its accessible name, the states the tree writes ([checked], [checked=mixed],
 * [selected], [pressed], [expanded], [disabled], [level=N], [active] as focused, and [current] when a Playwright
 * writes it), a field's value (the words after its ':'), a select's chosen option, a text line's own words, and
 * whether it stands in a side region (navigation, complementary, contentinfo), the page's banner, or another frame.
 *
 * What the tree can't say is never guessed:
 * - Playwright 1.61 writes no aria-current, and writes [expanded] and [pressed] only when true: so an element
 *   with none of those says nothing of being collapsed or not pressed (`expanded`/`pressed` stay undefined);
 * - a checkbox, radio or switch is written [checked] only when it is: one without it is unchecked;
 * - a tab, option or treeitem is written [selected] only when it is: one without it is not selected.
 * A failed or empty snapshot is `ok: false`: no reading at all, never an empty page.
 */
import { LINE, scalar, unquote } from "./observe.ts";

export interface TNode {
  i: number;
  parent: number;
  children: number[];
  indent: number;
  /** "" for a line of words ("- text: Sold out", or a bare scalar). */
  role: string;
  name: string;
  attrs: string;
  ref?: string;
  /** Inside an iframe's own tree (its refs are written f1e2, or it stands under an `iframe` node). */
  framed: boolean;
  /** Under navigation, complementary or contentinfo: the page's chrome, not its own part. */
  side: boolean;
  /** Under the page's banner (its header). */
  banner: boolean;
  /**
   * A heading that labels the side region right after it (labelsRegion): that region's node. Such a heading names
   * the page's chrome, never its item: only the heading pickers skip it (its words are still read as text).
   */
  labels?: number;
  states: {
    checked?: boolean | "mixed";
    selected?: boolean;
    pressed?: boolean | "mixed";
    expanded?: boolean;
    disabled?: boolean;
    focused?: boolean;
    level?: number;
    current?: string;
  };
  /** A field's value (textbox, searchbox, spinbutton, slider: the words after its ':'). */
  value?: string;
  /** A combobox or listbox: the names of its [selected] options (a native select's chosen one). */
  chosen?: string[];
  /** A line of words, or the words after a non-field element's ':' ("- tabpanel "Billing": Billing panel text"). */
  words?: string;
}

export interface THeading {
  i: number;
  name: string;
  level: number;
  side: boolean;
  banner: boolean;
  framed: boolean;
  /** It labels the side region right after it (TNode.labels): never the page's item, main heading or anchor. */
  label: boolean;
}

export interface TreeRead {
  /** A snapshot was read and holds at least one element: anything else is no reading (unmeasured, never held). */
  ok: boolean;
  why?: string;
  nodes: TNode[];
  title: string;
  url: string;
  place: {
    /** Every heading of the page's own frame, in page order. */
    headings: THeading[];
    /**
     * The main heading, one rule: the first level-1 heading in main; else the first level-1 heading outside side
     * regions and the banner; else the first level-2 heading in main that labels no side region.
     */
    mainHeading?: THeading;
    /** Controls shown as the current one of their group (selected, pressed, checked, current): role, name, how. */
    current: { i: number; role: string; name: string; how: "selected" | "pressed" | "checked" | "current" }[];
  };
}

/** Roles whose words after ':' are what the field holds, never page text. */
export const VALUE_ROLES = new Set(["textbox", "searchbox", "spinbutton", "slider", "combobox"]);
const SIDE_ROLES = new Set(["navigation", "complementary", "contentinfo"]);
/**
 * Words that say a heading names a side region ("Repository navigation", "Site toolbar"): whole words,
 * case-folded. Never an item's own noun too ("menu": a restaurant's "Dinner menu" is the page's item).
 * outcome.ts pageFacts reads the DOM by the same words (passed in as `regionWords`): keep the two the same.
 */
export const REGION_WORDS = ["navigation", "nav", "breadcrumb", "breadcrumbs", "sidebar", "toolbar"];

/**
 * Whether a heading is the label of the side region right after it (a visually hidden "Repository navigation"
 * before the repository's nav): its level is 2 or more (an h1 never is), `next` (its next sibling that isn't a
 * line of words) is a navigation, complementary or contentinfo region, and its own name holds a region word. An
 * item's title before a nav named after it ("Red mug" before "Red mug sections") holds none, so it stays the
 * item. Pure.
 */
export function labelsRegion(heading: TNode, next: TNode | undefined): boolean {
  if (heading.role !== "heading" || !next || !SIDE_ROLES.has(next.role)) return false;
  if ((heading.states.level ?? 2) < 2) return false;
  const words = heading.name.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.some((w) => REGION_WORDS.includes(w));
}

const GROUPS = new Set(["tablist", "radiogroup", "listbox", "toolbar", "navigation", "menu", "menubar", "tree", "grid"]);

/** Parse a snapshot. `yaml` empty, or with no element at all: `ok: false`. */
export function parseTree(yaml: string, title = "", url = ""): TreeRead {
  const nodes: TNode[] = [];
  const stack: { indent: number; i: number }[] = [];
  for (const line of (yaml ?? "").split("\n")) {
    if (!line.trim()) continue;
    // YAML quotes a whole line whose name holds ": " ('- 'link "Sponsored: Big safari" [ref=e5]''): read unquoted.
    const wrapped = /^(\s*)- '(.*)'(:?)$/.exec(line);
    const raw = wrapped ? `${wrapped[1]}- ${wrapped[2]!.replace(/''/g, "'")}${wrapped[3]}` : line;
    const indent = raw.match(/^\s*/)?.[0].length ?? 0;
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    const parent = stack.at(-1)?.i ?? -1;
    const up = parent >= 0 ? nodes[parent] : undefined;
    const inherit = { framed: up?.framed ?? false, side: up?.side ?? false, banner: up?.banner ?? false };
    const m = LINE.exec(raw);
    if (!m || m[2] === "text") {
      const said = raw.replace(/^\s*- (?:text: )?/, "").trim();
      if (!said || /^\/(url|placeholder):/.test(said)) continue;
      const i = nodes.length;
      nodes.push({ i, parent, children: [], indent, role: "", name: "", attrs: "", states: {}, words: scalar(said), ...inherit });
      if (up) up.children.push(i);
      continue;
    }
    const [, , role = "", quoted, attrs = "", afterRaw] = m;
    const after = afterRaw === undefined || afterRaw === "" ? undefined : scalar(afterRaw);
    const name = quoted === undefined ? "" : unquote(quoted);
    const ref = /\[ref=([a-z]*\d+[a-z\d]*)\]/.exec(attrs)?.[1];
    const attr = (k: string) => new RegExp(`\\[${k}(?:=([^\\]]*))?\\]`).exec(attrs);
    const checked = attr("checked");
    const pressed = attr("pressed");
    const level = attr("level")?.[1];
    const current = attr("current");
    const states: TNode["states"] = {
      ...(checked ? { checked: checked[1] === "mixed" ? ("mixed" as const) : checked[1] !== "false" } : ["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"].includes(role) ? { checked: false } : {}),
      ...(attr("selected") ? { selected: attr("selected")![1] !== "false" } : ["tab", "option", "treeitem"].includes(role) ? { selected: false } : {}),
      ...(pressed ? { pressed: pressed[1] === "mixed" ? ("mixed" as const) : pressed[1] !== "false" } : {}),
      ...(attr("expanded") ? { expanded: attr("expanded")![1] !== "false" } : {}),
      disabled: Boolean(attr("disabled") && attr("disabled")![1] !== "false"),
      ...(attr("active") ? { focused: true } : {}),
      ...(level ? { level: Number(level) } : {}),
      ...(current && current[1] !== "false" ? { current: current[1] ?? "true" } : {}),
    };
    const i = nodes.length;
    const node: TNode = {
      i,
      parent,
      children: [],
      indent,
      role,
      name,
      attrs,
      ...(ref ? { ref } : {}),
      states,
      framed: inherit.framed || role === "iframe" || /^f\d+e/.test(ref ?? ""),
      side: inherit.side || SIDE_ROLES.has(role),
      banner: inherit.banner || role === "banner",
      ...(after !== undefined && VALUE_ROLES.has(role) ? { value: after } : {}),
      ...(after !== undefined && !VALUE_ROLES.has(role) ? { words: after } : {}),
    };
    nodes.push(node);
    if (up) up.children.push(i);
    stack.push({ indent, i });
  }
  // A select's chosen options: its [selected] option children.
  for (const n of nodes) {
    if (n.role !== "combobox" && n.role !== "listbox") continue;
    const opts = descendants(nodes, n.i).filter((k) => nodes[k]!.role === "option");
    if (opts.length) n.chosen = opts.filter((k) => nodes[k]!.states.selected === true).map((k) => nodes[k]!.name);
  }
  const ok = nodes.some((n) => n.role !== "");
  // A heading that labels the side region right after it (labelsRegion): the next sibling that isn't a line of words.
  const top = nodes.filter((n) => n.parent < 0).map((n) => n.i);
  for (const n of nodes) {
    if (n.role !== "heading" || n.framed) continue;
    const sibs = n.parent >= 0 ? nodes[n.parent]!.children : top;
    const next = sibs.slice(sibs.indexOf(n.i) + 1).map((k) => nodes[k]!).find((k) => k.role !== "");
    if (labelsRegion({ ...n, name: n.name || textOf(nodes, n.i) }, next)) n.labels = next!.i;
  }
  const headings: THeading[] = nodes.filter((n) => n.role === "heading" && !n.framed).map((n) => ({ i: n.i, name: n.name || textOf(nodes, n.i), level: n.states.level ?? 2, side: n.side, banner: n.banner, framed: n.framed, label: n.labels !== undefined }));
  const inMain = (h: THeading) => ancestors(nodes, h.i).some((k) => nodes[k]!.role === "main");
  const mainHeading = headings.find((h) => h.level === 1 && inMain(h) && !h.side) ?? headings.find((h) => h.level === 1 && !h.side && !h.banner) ?? headings.find((h) => h.level === 2 && inMain(h) && !h.side && !h.label);
  const current: TreeRead["place"]["current"] = [];
  for (const n of nodes) {
    if (n.framed) continue;
    const how = n.states.current ? "current" : n.states.selected === true ? "selected" : n.states.pressed === true ? "pressed" : n.states.checked === true && n.role !== "checkbox" && n.role !== "switch" ? "checked" : undefined;
    if (!how) continue;
    // Selected, pressed or checked counts as the current one of a group only: a lone [pressed] button is a toggle's state, not a place.
    if (how !== "current" && !ancestors(nodes, n.i).some((k) => GROUPS.has(nodes[k]!.role))) continue;
    current.push({ i: n.i, role: n.role, name: n.name, how });
  }
  return { ok, ...(ok ? {} : { why: yaml.trim() ? "the accessibility snapshot holds no element" : "the accessibility snapshot failed or was empty" }), nodes, title, url, place: { headings, ...(mainHeading ? { mainHeading } : {}), current } };
}

/** Every node under `i`, in page order (not `i` itself). */
export function descendants(nodes: readonly TNode[], i: number): number[] {
  const out: number[] = [];
  const walk = (k: number) => {
    for (const c of nodes[k]!.children) {
      out.push(c);
      walk(c);
    }
  };
  walk(i);
  return out;
}

/** The nodes above `i`, nearest first. */
export function ancestors(nodes: readonly TNode[], i: number): number[] {
  const out: number[] = [];
  for (let p = nodes[i]?.parent ?? -1; p >= 0; p = nodes[p]!.parent) out.push(p);
  return out;
}

/** The words a person reads under `i`: text lines and non-field words, never a field's value nor an option nobody chose. */
export function textOf(nodes: readonly TNode[], i: number, o: { side?: boolean } = {}): string {
  return shownLines(nodes, i < 0 ? nodes.filter((n) => n.parent < 0).map((n) => n.i) : [i], o).join("\n");
}

/**
 * The page's own words under the given roots, one line each. Left out: what fields hold (a value typed or a
 * default), the options of a select that nobody chose (only its chosen one counts), other frames, and (side) the
 * side regions. An element's own name stands for its words only when it has no words under it (a heading, a link).
 * `before`: a node index; that node and every one after it in page order are left out.
 */
export function shownLines(nodes: readonly TNode[], roots: readonly number[], o: { side?: boolean; before?: number } = {}): string[] {
  const out: string[] = [];
  const walk = (k: number) => {
    const n = nodes[k]!;
    // `before`: nodes from that one on (page order) are left out, a section's end inside a container.
    if (o.before !== undefined && k >= o.before) return;
    if (n.framed) return;
    if (o.side && SIDE_ROLES.has(n.role)) return;
    if (n.role === "option") {
      const box = ancestors(nodes, k).map((a) => nodes[a]!).find((a) => a.role === "combobox" || a.role === "listbox");
      if (box && n.states.selected !== true) return;
    }
    if (n.role === "") {
      if (n.words) out.push(n.words);
      return;
    }
    if (n.words) out.push(n.words);
    const hasWords = descendants(nodes, k).some((c) => nodes[c]!.role === "" || nodes[c]!.words);
    if (n.name && !hasWords && !VALUE_ROLES.has(n.role) && n.role !== "listbox" && n.role !== "img" && n.role !== "iframe") out.push(n.name);
    for (const c of n.children) walk(c);
  };
  for (const r of roots) walk(r);
  return out;
}

/** What the page holds only where it isn't page text, under the roots: field values and the options nobody chose. */
export function unshownLines(nodes: readonly TNode[], roots: readonly number[]): string[] {
  const out: string[] = [];
  const within = new Set(roots.flatMap((r) => [r, ...descendants(nodes, r)]));
  for (const k of within) {
    const n = nodes[k]!;
    if (n.framed) continue;
    if (n.value) out.push(n.value);
    if (n.role === "option" && n.states.selected !== true) out.push(n.name);
  }
  return out;
}
