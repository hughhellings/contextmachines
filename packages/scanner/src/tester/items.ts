/**
 * A claim about every item of a list or table, measured in the page (no AI): "every release is marked
 * longterm", "every row offers only an edit link", "only pears is listed", "no dish is sold out".
 *
 * The scope is the list or table the claim is about: the one named by `within` (strict), else the one the
 * goal names (`scope`, its label or the heading before it) or whose label names the claim's subject (`about`:
 * "curry" picks the "Curries" list over a "Popular this week" one), else the page's main content over a side
 * panel (aside), and only then the one whose shown items match the predicate most. A list that holds while
 * another list with any match disagrees is unsure, never a PASS. For "every", every other list of the same items
 * must hold too, any of its items matching or not: one the subject names (its label, column headings or items) or a
 * table with the same column headings ("Paid invoices" beside "Outstanding"). Repeated cards (a grid of sections,
 * divs) are read as items when their label names the subject or the scope ("every plan" on the "Plans" cards), or
 * as a plain list when three or more alike hold no list (a heading or pager beside them aside). A side panel's
 * list is read when no list of the main content shows the claim's words: to break the claim only, unless something
 * names it for the claim. An item's struck-through words never count for it, nor a status said with a limiting word
 * before it in its own cell or badge ("Partially paid" is not "Paid"); a negated label before the words negates
 * them ("Not included: Priority support", read from screen-reader text too).
 * The measure is that every shown item satisfies it (and there is at least one item), or for "none" that no
 * shown item does; "only" reads every list of the same results region (grouped results). Items are read by
 * their own shown text (a hidden or off-screen twin never counts, nor the words of a button inside it, a
 * table row's detail row under it is part of it, a trailing "See all" link item or pager is not an item),
 * words are matched whole ("pears" never matches "pearson") and never under a negation ("Not paid" is not
 * "Paid"). When the scope can't be told it is unsure: NOT SURE, never a PASS.
 *
 * `itemsHold` runs in the page (page.evaluate): it uses nothing from outside its own body.
 */

/** What an every_item check asks of each item. */
export interface ItemsArg {
  mode: "every" | "only" | "none";
  /** The item shows these words (matched whole, case aside, never negated). */
  text?: string;
  /** The item shows a money amount (£3.00, 2,50 €). */
  price?: boolean;
  /** The item has a shown control of this role named `name` (whole); with "only", that and no other control. */
  role?: string;
  name?: string;
  /** The list or table's own name (its label, caption or the heading before it), when the page has several. */
  within?: string;
  /** The claim's subject noun ("invoice" in "every invoice is Paid"): a list labelled by it is the one meant. */
  about?: string;
  /** The scope the goal names ("Orders" in "in the Orders table"): a list labelled by it is the one meant. */
  scope?: string;
  /** A measure built from the goal's own words: no item showing them at all is unsure, not a FAIL (a paraphrase). */
  soft?: boolean;
  /** Only a list or set of cards named by `about` or `scope` may be the scope ("every plan": no list word in the claim). */
  named?: boolean;
  /**
   * With `price`: each item's shown price must meet this limit ("under £20"). An item holds only when every price it
   * shows (struck-through ones aside) is in this currency, read clearly, and meets it; one with no price, prices that
   * disagree, a "from"/"per"/"off" price, another currency or an unclear amount is unclear: it never holds, and makes
   * the answer unsure unless another item clearly breaks the claim.
   */
  bound?: { op: "<" | "<=" | ">" | ">="; value: number; currency: string };
}

export interface ItemsAnswer {
  ok: boolean;
  found: string;
  unsure?: true;
  /** How many items were measured in the list or table chosen. */
  n: number;
  /**
   * When it holds: the shown words of the first 3 and last 3 items measured (each at most 200 characters), a fixed
   * sample whatever the list's length, for an AI asked only what the measured words mean (itemsbridge.ts).
   */
  samples?: string[];
  /**
   * When it holds: the most items of any other list or table on the page (not inside the measured one, nor around it),
   * score or not, main content or side; and whether a list was left unread for having too many items. A list the page
   * has beside the measured one, as long or longer, may be the one the goal means (itemsbridge.ts).
   */
  others?: number;
  tooMany?: true;
}

export function itemsHold(a: ItemsArg): ItemsAnswer {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const clip = (s: string, max = 80) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  };
  const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  /** Words that negate the word after them ("Not paid", "No priority support", "never shipped"). */
  const NEGATORS = new Set(["not", "no", "never", "without", "non", "isn't", "aren't", "wasn't", "weren't", "isnt", "arent", "doesn't", "don't", "cannot", "can't", "nor"]);
  /** Words that may stand between a negator and the word ("not yet paid", "no longer stable", "not currently in stock"). */
  const BETWEEN = new Set(["yet", "longer", "currently", "fully", "quite", "been", "being", "ever", "always", "be", "marked"]);
  /** Whether the words right before a match negate it. */
  const negated = (h: string, at: number) => {
    const before = h.slice(Math.max(0, at - 40), at).replace(/’/g, "'");
    if (/\bnon-\s*$/.test(before)) return true;
    const ws = before.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
    const last = ws.at(-1);
    if (!last) return false;
    if (NEGATORS.has(last)) return true;
    if (BETWEEN.has(last) && NEGATORS.has(ws.at(-2) ?? "")) return true;
    // A negated label right before it ("Not included: Priority support", "No access to: Exports"): the words it labels are negated.
    if (/[:：]\s*$/.test(before)) {
      const label = before.replace(/[:：]\s*$/, "").split(/[^\p{L}\p{N}\s'-]/u).at(-1) ?? "";
      const lw = label.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
      if (lw.length <= 3 && lw.some((w) => NEGATORS.has(w))) return true;
    }
    return false;
  };
  /** A "no" said right after it ("Paid: no", "In stock? No"). */
  const deniedAfter = (h: string, end: number) => /^\s*[:?=-]\s*(?:no|none|false|n\/a|✗|✘|×)(?![\p{L}\p{N}])/u.test(h.slice(end, end + 12));
  /** The words found whole in a text: no letter or digit right beside them, and not negated ("Not paid" never shows "paid"). */
  const hasWords = (hay: string, needle: string) => {
    const h = norm(hay);
    const n = norm(needle);
    if (!n) return false;
    const negNeedle = NEGATORS.has(n.split(/[^\p{L}\p{N}']+/u)[0] ?? "");
    for (let at = h.indexOf(n); at >= 0; at = h.indexOf(n, at + 1)) {
      const before = isWord(n[0]) && isWord(h[at - 1]);
      const after = isWord(n[n.length - 1]) && isWord(h[at + n.length]);
      if (!before && !after && (negNeedle || (!negated(h, at) && !deniedAfter(h, at + n.length)))) return true;
    }
    return false;
  };
  const PRICE = /(?:[£$€¥₹]\s?\d)|(?:\d(?:[.,]\d+)?\s?(?:£|\$|€|¥|₹|\b(?:usd|eur|gbp|chf|cad|aud)\b))/i;
  const hiddenBy = (el: Element) => !!el.closest('[aria-hidden="true"],[hidden],[inert]');
  /** A visually hidden or off-screen box (a 1px clipped copy for screen readers, one moved left of the page). */
  const offPage = (el: Element) => {
    for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
      const r = n.getBoundingClientRect();
      const cs = getComputedStyle(n);
      if (cs.display === "contents") continue;
      if (r.width <= 1 && r.height <= 1 && (cs.overflow === "hidden" || cs.clip !== "auto" || cs.clipPath !== "none")) return true;
      if ((r.width > 0 || r.height > 0) && (r.right + window.scrollX <= 0 || r.bottom + window.scrollY <= 0)) return true;
      if (/rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(cs.clip) || /inset\(\s*50%/.test(cs.clipPath)) return true;
    }
    return false;
  };
  const shown = (el: Element) => {
    if (hiddenBy(el)) return false;
    const h = el as HTMLElement;
    if (!h.getClientRects || !h.getClientRects().length) return false;
    const cs = getComputedStyle(h);
    if (cs.visibility === "hidden" || cs.visibility === "collapse" || Number(cs.opacity) === 0) return false;
    return !offPage(el);
  };
  const CONTROL = "a[href],button,[role=button],[role=link],input:not([type=hidden]),select,textarea,[role=checkbox],[role=switch],[role=radio],[role=menuitem],[role=tab],[role=combobox],[role=textbox]";
  const roleOf = (el: Element) => {
    const r = el.getAttribute("role");
    if (r) return r.toLowerCase();
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const t = ((el as HTMLInputElement).type || "text").toLowerCase();
      if (t === "checkbox" || t === "radio") return t;
      if (["button", "submit", "reset", "image"].includes(t)) return "button";
      return "textbox";
    }
    return tag;
  };
  const nameOf = (el: Element) => {
    const label = el.getAttribute("aria-label");
    if (label && label.trim()) return norm(label);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      if (t.trim()) return norm(t);
    }
    if (el instanceof HTMLInputElement) {
      if (["button", "submit", "reset"].includes(el.type)) return norm(el.value);
      const l = el.labels?.[0]?.textContent;
      if (l) return norm(l);
      return norm(el.getAttribute("title") ?? el.placeholder ?? "");
    }
    return norm((el as HTMLElement).innerText ?? el.textContent ?? "") || norm(el.getAttribute("title") ?? "");
  };
  const controlsIn = (root: Element) => [...root.querySelectorAll(CONTROL)].filter((c) => shown(c) && !c.parentElement?.closest(CONTROL));
  /** One element's own shown words: its text, less the words of buttons and fields inside it. */
  const textOf = (item: Element) => {
    let t = (item as HTMLElement).innerText ?? item.textContent ?? "";
    for (const c of item.querySelectorAll("button,[role=button],select,textarea,input")) {
      const w = (c as HTMLElement).innerText ?? "";
      if (w.trim()) t = t.replace(w, " ");
    }
    return t.replace(/\s+/g, " ").trim();
  };
  /** Text drawn struck through (<s>, <del>, a line-through style): shown as not there, never a positive match. */
  const struck = (el: Element) => /^(S|DEL|STRIKE)$/.test(el.tagName) || /line-through/.test(getComputedStyle(el).textDecorationLine || "");
  /** A one-word status the claim asks for ("Paid"): the predicate the item's own badge or cell must say as its whole value. */
  const statusWord = !a.price && !a.role && a.text && /^[\p{L}][\p{L}'-]*$/u.test(a.text.trim()) ? norm(a.text) : "";
  /** Separators between the fields of one short text ("Tomato soup · Vegetarian", "Status: Paid"). */
  const FIELD = /[·•|:;,()\/–—\n]|\s-\s/;
  /**
   * A short cell or badge inside the item whose value is the status word with another word before it in the same field
   * ("Partially paid", "Deposit paid"): a limited status, not the status itself (the claim's subject noun before it aside).
   */
  const qualified = (el: Element, item: Element) => {
    if (!statusWord || el === item || el.children.length) return false;
    const t = norm((el as HTMLElement).innerText ?? el.textContent ?? "");
    if (!t || t.split(" ").length > 4) return false;
    for (const field of t.split(FIELD)) {
      const ws = field.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
      if (ws.at(-1) !== statusWord) continue;
      // A status value: two or three words, letters only, the status last ("Partially paid"; never "3 minutes ago").
      if (ws.length < 2 || ws.length > 3 || ws.some((w) => !/^[\p{L}']+$/u.test(w))) return false;
      const lead = ws.slice(0, -1).filter((w) => one(w) !== subject);
      return lead.length > 0 && !lead.some((w) => NEGATORS.has(w));
    }
    return false;
  };
  /** The words an item positively shows: its own text less struck-through parts and limited status values. */
  const positiveText = (item: Element) => {
    let t = textOf(item);
    if (t === "") return t;
    let looked = 0;
    for (const el of item.querySelectorAll("*")) {
      if (++looked > 400) break;
      if (el.closest("button,[role=button],select,textarea,input")) continue;
      if (struck(el) || qualified(el, item)) {
        const w = ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
        if (w) t = t.replace(w, " ");
      }
    }
    return t.replace(/\s+/g, " ").trim();
  };
  /** A table row's detail rows (a colspan row under it: "2 items · sent 3 March", a story's points and age): part of its item. */
  const subRows = new Map<Element, Element[]>();
  /** The item's own shown words, its detail rows' words included. */
  const ownText = (item: Element) => [item, ...(subRows.get(item) ?? [])].map(textOf).filter(Boolean).join(" ");
  const ownPositive = (item: Element) => [item, ...(subRows.get(item) ?? [])].map(positiveText).filter(Boolean).join(" ");
  const OFF = "nav,[role=navigation],[role=menu],[role=menubar],[role=tablist],[role=listbox],[role=tree],[role=banner],[role=contentinfo],body>header,body>footer";
  /** A side panel beside the page's main content ("Popular this week", "Related"). */
  const SIDE = "aside,[role=complementary]";
  /** A pager or "see all" link at a list's end: a way to more items, not an item (small closed list of UI words). */
  const PAGER = /^(?:(?:see|view|show|load|browse|read)\s+(?:all|more|every)\b.*|(?:more|next|previous|prev|older|newer|later|earlier)(?:\s+[\p{L}]+){0,2}|[‹«<]?\s*(?:prev|previous|next)\s*[›»>]?|\d+\s+more|show\s+less|all\s+[\p{L}]+(?:\s+[\p{L}]+)?\s*[›»→>]?)\s*[›»→>…]*$/iu;
  const pagerItem = (it: Element) => {
    const cs = controlsIn(it);
    if (cs.length !== 1 || (roleOf(cs[0]!) !== "link" && roleOf(cs[0]!) !== "button")) return false;
    const t = norm((it as HTMLElement).innerText ?? "");
    return t === norm((cs[0] as HTMLElement).innerText ?? "") && PAGER.test(t);
  };
  type Box = { el: Element; table: boolean; items: Element[]; label: string; cards?: true; head?: string; plain?: true };
  /** A table's column headings, as one text ("invoice client status"): tables with the same headings hold the same kind of item. */
  const headOf = (el: Element) => {
    const hs = [...el.querySelectorAll("thead th, thead [role=columnheader], [role=columnheader]")].filter((h) => h.closest("table,[role=table],[role=grid],[role=treegrid]") === el);
    const cells = hs.length ? hs : el.tagName === "TABLE" ? [...((el as HTMLTableElement).rows[0]?.children ?? [])].filter((c) => c.tagName === "TH") : [];
    const first = el.tagName === "TABLE" ? (el as HTMLTableElement).rows[0] : undefined;
    if (!hs.length && first && [...first.children].some((c) => c.tagName !== "TH")) return "";
    return norm(cells.map((c) => (c as HTMLElement).innerText ?? c.textContent ?? "").join(" | "));
  };
  const labelOf = (el: Element) => {
    const own = el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") ? el.getAttribute("aria-labelledby")!.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "");
    if (own.trim()) return norm(own);
    const cap = el.querySelector("caption")?.textContent;
    if (cap && cap.trim()) return norm(cap);
    // The nearest heading before it in the page's order.
    const hs = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")].filter((h) => h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING && !h.contains(el));
    return norm(hs.at(-1)?.textContent ?? "");
  };
  /** A word's singular, lower case: "curries" is "curry", "boxes" "box", "plans" "plan". */
  const one = (w: string) => {
    const x = w.toLowerCase();
    if (x.length > 4 && x.endsWith("ies")) return `${x.slice(0, -3)}y`;
    if (x.length > 4 && /(?:ches|shes|xes|sses|zes)$/.test(x)) return x.slice(0, -2);
    if (x.length > 3 && x.endsWith("s") && !x.endsWith("ss")) return x.slice(0, -1);
    return x;
  };
  const wordsOf = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(one);
  const boxes: Box[] = [];
  let tooMany = false;
  for (const el of document.querySelectorAll("ul,ol,[role=list],[role=feed],table,[role=table],[role=grid],[role=treegrid]")) {
    if (!shown(el) || el.closest(OFF)) continue;
    const table = /^(table|grid|treegrid)$/.test(el.getAttribute("role") ?? "") || (el.tagName === "TABLE" && !el.getAttribute("role"));
    let items: Element[];
    if (table) {
      const rows = el.tagName === "TABLE" && !el.getAttribute("role") ? [...(el as HTMLTableElement).rows] : [...el.querySelectorAll("[role=row]")];
      const body = rows.filter((r) => {
        if (r.closest("table,[role=table],[role=grid],[role=treegrid]") !== el) return false;
        if (r.closest("thead,tfoot,[role=rowgroup][aria-label*=header i]")) return false;
        const cells = [...r.children];
        return cells.length > 0 && !cells.every((c) => c.tagName === "TH" || /columnheader/.test(c.getAttribute("role") ?? ""));
      });
      // A row with fewer cells than the item rows, one spanning several columns, is the detail row of the item above it.
      const width = (r: Element) => [...r.children].length;
      const most = Math.max(0, ...body.map(width));
      const spans = (r: Element) => [...r.children].some((c) => ((c as HTMLTableCellElement).colSpan ?? 1) > 1 || Number(c.getAttribute("aria-colspan") ?? 1) > 1);
      items = [];
      for (const r of body) {
        const prev = items.at(-1);
        // A pager row ("More") is never an item's detail row: it stays a row of its own, and is dropped as the way to more items below.
        if (prev && most >= 2 && width(r) < most && spans(r) && !pagerItem(r)) subRows.set(prev, [...(subRows.get(prev) ?? []), r]);
        else items.push(r);
      }
    } else {
      const direct = [...el.children].filter((c) => c.tagName === "LI" || c.getAttribute("role") === "listitem" || (el.getAttribute("role") === "feed" && c.getAttribute("role") === "article"));
      items = direct.length ? direct : [...el.querySelectorAll("[role=listitem]")].filter((c) => c.closest("ul,ol,[role=list]") === el);
    }
    items = items.filter((it) => shown(it) && (ownText(it) !== "" || controlsIn(it).length > 0));
    // A trailing (or leading) "See all releases" / "More" link item: the way to more items, not one of them.
    while (items.length > 1 && pagerItem(items.at(-1)!)) items.pop();
    while (items.length > 1 && pagerItem(items[0]!)) items.shift();
    if (!items.length) continue;
    if (items.length > 500) {
      tooMany = true;
      continue;
    }
    boxes.push({ el, table, items, label: labelOf(el), ...(table ? { head: headOf(el) } : {}) });
  }
  // A layout box holding a longer list inside it (a page laid out by a table around its story table): the inner one is the list.
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i]!;
    if (boxes.some((o) => o !== b && b.el.contains(o.el) && o.items.length > b.items.length)) boxes.splice(i, 1);
  }
  const subject = a.about ? one(a.about.trim()) : "";
  const scopeWords = a.scope ? wordsOf(a.scope) : [];
  const labelled = (label: string) => {
    const ws = wordsOf(label);
    if (scopeWords.length && scopeWords.every((w) => ws.includes(w))) return 2;
    if (subject && ws.includes(subject)) return 1;
    return 0;
  };
  /** How a box is named for the claim: its label (2 for the scope, 1 for the subject), or its column headings or most of its items naming the subject (1). */
  const nameScore = (b: Box) => {
    const l = labelled(b.label);
    if (l > 0 || !subject) return l;
    if (b.head && wordsOf(b.head).includes(subject)) return 1;
    const naming = b.items.filter((it) => wordsOf(ownText(it)).includes(subject)).length;
    return b.items.length >= 2 && naming * 2 >= b.items.length ? 1 : 0;
  };
  // Repeated cards (a grid of sections or divs of the same shape, each one thing; a heading or pager beside them aside):
  // read as items when their label names the subject or scope; else, as a plain set of three or more alike that hold no list.
  {
    let looked = 0;
    for (const el of document.querySelectorAll("div,section,[role=region]")) {
      if (++looked > 4000) break;
      if (el.closest(OFF) || boxes.some((b) => b.el === el || b.el.contains(el)) || el === document.body) continue;
      const kids = [...el.children].filter((c) => !/^(SCRIPT|STYLE|TEMPLATE|BR|HR|H1|H2|H3|H4|H5|H6|NAV)$/.test(c.tagName) && c.getAttribute("role") !== "heading");
      const sig = (k: Element) => `${k.tagName}.${(k.getAttribute("class") ?? "").trim().split(/\s+/).sort().join(".")}`;
      const counts = new Map<string, number>();
      for (const k of kids) if (/^(DIV|SECTION|ARTICLE|LI)$/.test(k.tagName)) counts.set(sig(k), (counts.get(sig(k)) ?? 0) + 1);
      let top = "";
      for (const [k, v] of counts) if (v > (counts.get(top) ?? 0)) top = k;
      const group = kids.filter((k) => sig(k) === top);
      const same = kids.length > 0 && /^(DIV|SECTION|ARTICLE|LI)$/.test(kids[0]!.tagName) && kids.every((k) => k.tagName === kids[0]!.tagName);
      if (kids.length < 2 || (!same && (group.length < 3 || kids.length - group.length > Math.max(1, Math.floor(group.length / 4))))) continue;
      if (!shown(el)) continue;
      const named = labelled(labelOf(el)) > 0;
      const cardKids = same ? kids : group;
      const plain = !named && cardKids.length >= 3 && cardKids.every((k) => sig(k) === top) && !/\.$/.test(top) && !boxes.some((b) => !b.cards && el.contains(b.el));
      if (!named && !plain) continue;
      const items = cardKids.filter((k) => shown(k) && ownText(k) !== "");
      if (items.length < 2 || items.length > 500) continue;
      // The innermost such group is the cards; an outer box around it is layout (a plain set never displaces a named one).
      if (boxes.some((b) => b.cards && el.contains(b.el))) continue;
      if (plain && boxes.some((b) => b.cards && !b.plain && b.el.contains(el))) continue;
      for (let i = boxes.length - 1; i >= 0; i--) if (boxes[i]!.cards && boxes[i]!.el.contains(el)) boxes.splice(i, 1);
      boxes.push({ el, table: false, items, label: labelOf(el), cards: true, ...(plain ? { plain: true as const } : {}) });
    }
  }
  const wantControl = !!(a.role && a.name);
  const isNamed = (c: Element) => roleOf(c) === norm(a.role ?? "") && nameOf(c) === norm(a.name ?? "");
  /** For a table and a control: the column the named controls sit in (most rows), so "only an edit link" reads that column. */
  const columnOf = (b: Box) => {
    const votes = new Map<number, number>();
    for (const r of b.items) {
      const cells = [...r.children];
      cells.forEach((c, i) => {
        if (controlsIn(c).some(isNamed)) votes.set(i, (votes.get(i) ?? 0) + 1);
      });
    }
    let best = -1;
    let most = 0;
    for (const [i, v] of votes) if (v > most) [best, most] = [i, v];
    return best;
  };
  // Only an "every" claim reads a limit: "none"/"only" never compare a price with it (a saved test edited by hand).
  const bound = a.price && a.mode === "every" ? a.bound : undefined;
  const opWords = (op: string) => (op === "<" ? "under" : op === "<=" ? "at most" : op === ">" ? "over" : "at least");
  const limitText = bound ? `${opWords(bound.op)} ${bound.currency}${bound.value}` : "";
  /** Each price an item's words show, and whether it meets the limit; why it is unclear when it can't be read against it. */
  const priceAgainst = (t: string): { holds: boolean; seen: boolean; unclear?: string; why: string } => {
    const b = bound!;
    const CODE: Record<string, string> = { gbp: "£", usd: "$", eur: "€", jpy: "¥", inr: "₹" };
    // A sign then its amount ("£51.77"), a code then its amount ("GBP 25.00", "USD 30"), or an amount then a sign or code
    // ("20 €", "5 USD") whose sign or code starts no amount of its own ("Qty 2 £5" is £5, "Book 2 GBP 25" is £25).
    const tokens = [...t.matchAll(/(?:([£$€¥₹])\s?(\d[\d.,]*\d|\d))|(?:\b(usd|eur|gbp|chf|cad|aud|jpy|inr)\s?(\d[\d.,]*\d|\d))|(?:(\d[\d.,]*\d|\d)\s?(?:([£$€¥₹])(?!\s?\d)|\b(usd|eur|gbp|chf|cad|aud|jpy|inr)\b(?!\s?\d)))/gi)];
    if (!tokens.length) return { holds: false, seen: false, unclear: "shows no price", why: "shows no price" };
    const values: number[] = [];
    for (const m of tokens) {
      const at = m.index!;
      const shownAs = m[0].trim();
      const code = m[3] ?? m[7];
      const sign = m[1] ?? m[6] ?? (code ? CODE[code.toLowerCase()] ?? code.toUpperCase() : "");
      const raw = (m[2] ?? m[4] ?? m[5])!;
      // A sign with a capital letter right before it ("US$", "C$", "A$", "E£") is another currency, or one that can't be told.
      if (m[1] && /[A-Z]$/.test(t.slice(Math.max(0, at - 1), at))) return { holds: false, seen: true, unclear: `shows "${shownAs}" in a currency that can't be told`, why: "" };
      if (sign !== b.currency) return { holds: false, seen: true, unclear: `shows "${shownAs}", not a price in ${b.currency}`, why: "" };
      const before = t.slice(Math.max(0, at - 24), at).toLowerCase();
      const after = t.slice(at + m[0].length, at + m[0].length + 14).toLowerCase();
      if (/\b(?:from|starting|starts|save|saving|savings|up\s+to|as\s+low\s+as|was|rrp|deposit|delivery|shipping|postage|fees?|off|discount|coupon|voucher|cashback|credit|gift\s+cards?|worth|per|each\s+extra)\b[^£$€¥₹\d]*$/.test(before) || /^\s*(?:off\b|per\b|\/|a\s+(?:month|week|year|day)\b|an\s+hour\b|each\s+month|monthly\b|deposit\b|delivery\b|shipping\b|postage\b|fee\b|voucher\b|credit\b|cashback\b|gift\s+cards?\b|worth\b)/.test(after)) {
        return { holds: false, seen: true, unclear: `shows "${shownAs}" as a part, a starting or an earlier price, not the item's price`, why: "" };
      }
      // A range ("£10–30", "£10 - 30", "10 to £30"): its other end has no sign of its own, so which price it is can't be told.
      if (/^\s*(?:[-–—]|to\b)\s*\d/.test(after) || /\d\s*(?:[-–—]|\bto)\s*$/.test(before)) {
        return { holds: false, seen: true, unclear: `shows "${shownAs}" as one end of a range, not one price`, why: "" };
      }
      let v: number | undefined;
      if (/^\d+(?:\.\d{1,2})?$/.test(raw)) v = Number(raw);
      else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(raw)) v = Number(raw.replace(/,/g, ""));
      if (v === undefined) return { holds: false, seen: true, unclear: `shows "${shownAs}", an amount that can't be read clearly`, why: "" };
      values.push(v);
    }
    const meets = (v: number) => {
      const x = Math.round(v * 100);
      const y = Math.round(b.value * 100);
      return b.op === "<" ? x < y : b.op === "<=" ? x <= y : b.op === ">" ? x > y : x >= y;
    };
    const ok = values.filter(meets);
    if (ok.length === values.length) return { holds: true, seen: true, why: "" };
    const fmt = (v: number) => `${b.currency}${Number.isInteger(v) ? v : v.toFixed(2)}`;
    if (ok.length) return { holds: false, seen: true, unclear: `shows prices that disagree about the limit (${values.map(fmt).join(", ")})`, why: "" };
    const bad = values.find((v) => !meets(v))!;
    return { holds: false, seen: true, why: `costs ${fmt(bad)}, not ${limitText}` };
  };
  /**
   * A limit with no currency ("costs at least 20"): read only from a table's one column headed Price or Cost (a word of
   * its heading), or Amount when the heading says it is money ("Amount due", "Amount (USD)"; a bare "Amount" is as often
   * a count in stock), never from any number an item shows. No such column, or two of them ("Price", "Sale price"), and
   * the table can't be read against it. A heading that spans columns can't be lined up with the cells.
   */
  const bareLimit = !!bound && bound.currency === "";
  const PRICE_HEAD = new Set(["price", "prices", "cost", "costs"]);
  const MONEY_AMOUNT = /[£$€¥₹]|\b(?:usd|eur|gbp|chf|cad|aud|jpy|inr|due|paid|payable|charged|owed|owing|billed|spent)\b/i;
  const priceHead = (h: string) => wordsOf(h).some((w) => PRICE_HEAD.has(w)) || (wordsOf(h).some((w) => w === "amount" || w === "amounts") && MONEY_AMOUNT.test(h));
  const priceCols = new Map<Element, { col: number; width: number; head: string; why: string }>();
  const priceColOf = (b: Box) => {
    const had = priceCols.get(b.el);
    if (had) return had;
    let got = { col: -1, width: 0, head: "", why: "has no column headed Price or Cost (or an amount of money) to read the limit's bare number from" };
    if (b.table) {
      const hs = [...b.el.querySelectorAll("thead th, thead [role=columnheader], [role=columnheader]")].filter((h) => h.closest("table,[role=table],[role=grid],[role=treegrid]") === b.el);
      const first = b.el.tagName === "TABLE" ? (b.el as HTMLTableElement).rows[0] : undefined;
      const cells = hs.length ? hs : first && [...first.children].every((c) => c.tagName === "TH") ? [...first.children] : [];
      const heads = cells.map((c) => norm((c as HTMLElement).innerText ?? c.textContent ?? ""));
      const at = heads.flatMap((h, i) => (priceHead(h) ? [i] : []));
      const spanned = cells.some((c) => ((c as HTMLTableCellElement).colSpan ?? 1) > 1 || Number(c.getAttribute("aria-colspan") ?? 1) > 1);
      if (at.length > 1) got = { ...got, why: `has ${at.length} columns headed for a price (${at.map((i) => `"${clip(heads[i]!, 30)}"`).join(", ")}), so which one the limit is about can't be told` };
      else if (at.length === 1 && spanned) got = { ...got, why: "has column headings that span columns, so its Price column can't be lined up with each row's cells" };
      else if (at.length === 1) got = { col: at[0]!, width: cells.length, head: heads[at[0]!]!, why: "" };
    }
    priceCols.set(b.el, got);
    return got;
  };
  /** A row's number in its Price column, against the bare limit; why it is unclear when it can't be read as one plain number. */
  const bareAgainst = (b: Box, item: Element): { match: boolean; holds: boolean; why: string; unclear?: string } => {
    const pc = priceColOf(b);
    if (pc.col < 0) return { match: false, holds: false, why: pc.why, unclear: pc.why };
    const cells = [...item.children];
    const spans = cells.some((c) => ((c as HTMLTableCellElement).colSpan ?? 1) > 1 || Number(c.getAttribute("aria-colspan") ?? 1) > 1);
    const col = `its "${clip(pc.head, 30)}" column`;
    if (cells.length !== pc.width || spans) return { match: true, holds: false, why: "", unclear: `has cells that don't line up with the column headings, so ${col} can't be read` };
    const cell = cells[pc.col]!;
    const shownAs = textOf(cell);
    if (!shownAs) return { match: true, holds: false, why: "", unclear: `shows nothing in ${col}` };
    if ([...cell.querySelectorAll("*")].some(struck) || struck(cell)) return { match: true, holds: false, why: "", unclear: `shows "${clip(shownAs, 30)}" in ${col} with words struck through, so which number is its own can't be told` };
    if (/[£$€¥₹]|\b(?:usd|eur|gbp|chf|cad|aud|jpy|inr)\b/i.test(shownAs)) return { match: true, holds: false, why: "", unclear: `shows "${clip(shownAs, 30)}" in ${col} with a currency, and the goal's limit names none` };
    if (/\d\s*(?:[-–—]|\bto\b)\s*\d/i.test(shownAs)) return { match: true, holds: false, why: "", unclear: `shows "${clip(shownAs, 30)}" in ${col} as a range, not one number` };
    let v: number | undefined;
    if (/^\d+(?:\.\d{1,2})?$/.test(shownAs)) v = Number(shownAs);
    else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(shownAs)) v = Number(shownAs.replace(/,/g, ""));
    if (v === undefined) return { match: true, holds: false, why: "", unclear: `shows "${clip(shownAs, 30)}" in ${col}, not one plain number` };
    const x = Math.round(v * 100);
    const y = Math.round(bound!.value * 100);
    const op = bound!.op;
    const meets = op === "<" ? x < y : op === "<=" ? x <= y : op === ">" ? x > y : x >= y;
    return meets ? { match: true, holds: true, why: "" } : { match: true, holds: false, why: `shows ${shownAs} in ${col}, not ${limitText}` };
  };
  /** Whether an item matches the predicate's subject at all (to choose the list), and whether it holds (with why not). */
  const read = (b: Box, col: number) => (item: Element): { match: boolean; holds: boolean; why: string; unclear?: string } => {
    if (wantControl) {
      const where = b.table && col >= 0 ? item.children[col] : item;
      const cs = where ? controlsIn(where) : [];
      const named = cs.filter(isNamed);
      if (a.mode === "only") {
        const other = cs.find((c) => !isNamed(c));
        if (!named.length) return { match: false, holds: false, why: `has no ${a.role} "${a.name}"` };
        if (other) return { match: true, holds: false, why: `also offers the ${roleOf(other)} "${clip(nameOf(other), 40)}"` };
        return { match: true, holds: true, why: "" };
      }
      return named.length ? { match: true, holds: true, why: "" } : { match: false, holds: false, why: `has no ${a.role} "${a.name}"` };
    }
    // What it positively shows (never struck-through words nor a limited status), read under its whole text's negations.
    if (bareLimit) return bareAgainst(b, item);
    const t = ownPositive(item);
    if (bound) {
      const r = priceAgainst(t);
      return { match: r.seen || PRICE.test(t), holds: r.holds, why: r.unclear ?? r.why, ...(r.unclear ? { unclear: r.unclear } : {}) };
    }
    const ok = a.price ? PRICE.test(t) : hasWords(t, a.text ?? "") && hasWords(ownText(item), a.text ?? "");
    const why = a.price ? "shows no price" : !ok && hasWords(ownText(item), a.text ?? "") ? `shows "${a.text}" only struck through or as part of another status ("Partially paid" is not "Paid")` : `doesn't show "${a.text}"`;
    return { match: ok, holds: ok, why };
  };
  const what = wantControl ? `${a.mode === "only" ? "only " : ""}the ${a.role} "${a.name}"` : bound ? `a price ${limitText}` : a.price ? "a price" : `"${a.text}"`;
  let pool: Box[];
  /** The boxes the claim's list is chosen among (the main content's), and the side panels' kept for when none of those shows it. */
  let near: Box[];
  let side: Box[] = [];
  const kindWords = /\b(?:table|tables|list|lists|section|sections|column|columns|panel|grid|results?)\b/g;
  /** The list the goal names, or whose label (or column headings, or items) names the claim's subject, is the one meant. */
  const choose = (from: Box[]) => {
    const byName = Math.max(0, ...from.map(nameScore));
    return byName > 0 ? from.filter((b) => nameScore(b) === byName) : from;
  };
  if (a.within && a.within.trim()) {
    const w = norm(a.within);
    const bare = (s: string) => wordsOf(s.replace(kindWords, " ")).join(" ");
    pool = boxes.filter((b) => b.label.includes(w) || (bare(w) !== "" && bare(b.label) === bare(w)));
    near = pool;
    if (!pool.length) return { ok: false, unsure: true, n: 0, found: `no list or table named "${clip(a.within, 40)}" shows any items` };
  } else {
    // The main content's lists, not a side panel's (which are read only when none of the main content's shows the claim's words).
    const main = boxes.filter((b) => !b.el.closest(SIDE));
    near = main.length ? main : boxes;
    if (main.length) side = boxes.filter((b) => b.el.closest(SIDE));
    pool = choose(near);
  }
  /**
   * Read only to break the claim, never to hold it: a list chosen with nothing naming it for the claim (a page whose own
   * title or main heading names the subject, "Sayings" over a set of saying cards; a side panel's list).
   */
  let breakOnly = "";
  const pageNames = !!subject && wordsOf(`${document.title} ${[...document.querySelectorAll("h1")].map((h) => (h as HTMLElement).innerText ?? "").join(" ")}`).includes(subject);
  if (a.named && !a.within && !pool.some((b) => nameScore(b) > 0) && pageNames && pool.length) breakOnly = `no list is named for "${clip(a.about ?? "", 40)}" (only the page's title or heading is)`;
  if (a.named && !a.within && !breakOnly && !pool.some((b) => nameScore(b) > 0)) return { ok: false, unsure: true, n: 0, found: `no list, table or set of cards named "${clip(a.scope || a.about || "", 40)}" shows` };
  if (!pool.length) {
    return { ok: false, unsure: true, n: 0, found: tooMany ? "the list has too many items to read each one" : "no list or table with items shows on the page" };
  }
  const kind = (b: Box) => (b.cards ? "set of cards" : b.table ? "table" : "list");
  const named = (b: Box) => (b.label ? `${kind(b)} "${clip(b.label, 40)}"` : kind(b));
  if (a.mode === "none") {
    let n = 0;
    for (const b of pool) {
      const r = read(b, wantControl && b.table ? columnOf(b) : -1);
      for (const [k, it] of b.items.entries()) {
        n++;
        if (r(it).match) return { ok: false, n, found: `item ${k + 1} of ${b.items.length} in the ${named(b)} ("${clip(ownText(it))}") shows ${what}` };
      }
    }
    return { ok: true, n, found: `none of the ${n} items shown has ${what}` };
  }
  /** The region a box's results share with other lists (grouped results: one list per group), not the whole page. */
  const regionOf = (b: Box): Element | undefined => {
    for (let n = b.el.parentElement; n && n !== document.body && !n.matches("main,[role=main],html"); n = n.parentElement) {
      if (boxes.some((o) => o !== b && !o.el.contains(b.el) && !b.el.contains(o.el) && n!.contains(o.el))) return n;
    }
    return undefined;
  };
  const scoreAll = (from: Box[]) =>
    from
      .map((b) => {
        const r = read(b, wantControl && b.table ? columnOf(b) : -1);
        const reads = b.items.map(r);
        return { b, reads, score: reads.filter((x) => x.match).length, holds: reads.every((x) => x.holds) };
      })
      .filter((s) => s.score > 0)
      .sort((x, y) => y.score - x.score);
  let withMatch = scoreAll(pool);
  // No list of the main content shows the claim's words, and a side panel's does (a releases table in an aside): that one is
  // read, only ever to break the claim (one that holds there is left as before: a side list never passes it alone).
  if (!withMatch.length && side.length && !a.named) {
    const there = scoreAll(choose(side));
    // A side list named for the claim (its label, headings or items name the subject or scope) may hold it; any other only breaks it.
    const namedThere = there.length > 0 && nameScore(there[0]!.b) > 0;
    if (there.length && (namedThere || (!there[0]!.holds && !a.soft))) {
      withMatch = there;
      pool = choose(side);
      near = side;
      if (!namedThere) breakOnly = "only a side panel's list shows it";
    } else if (there.length) {
      // The main content's one list never shows it and a side panel's does, holding it: which list is meant can't be told.
      return { ok: false, unsure: true, n: 0, found: `no list of the main content shows ${what}, and only a side panel's list does (the ${named(there[0]!.b)}), so which list the claim is about can't be told` };
    }
  }
  const best = withMatch[0];
  if (!best) {
    // A measure from the goal's own words that no item shows at all: maybe the goal's paraphrase, so unsure.
    if (a.soft) return { ok: false, unsure: true, n: 0, found: `no item in any list or table shows ${what}` };
    // No item shows a price at all, for a price limit: nothing is read against it (never a FAIL or a PASS).
    if (bound && bareLimit) {
      // A table with two price columns says so; else no table has one to read the bare number from.
      const two = pool.find((b) => b.table && / columns headed for a price /.test(priceColOf(b).why));
      return { ok: false, unsure: true, n: 0, found: two ? `the ${named(two)} ${priceColOf(two).why}` : "no table on the page has one column headed Price or Cost (or an amount of money) to read the limit's bare number from" };
    }
    if (bound) return { ok: false, unsure: true, n: 0, found: "no item in any list or table shows a price to read against the limit" };
    // Nothing anywhere matches: the claim breaks on the one list or table the page has; with several, which one can't be told.
    if (pool.length === 1 && pool[0]!.items.length) {
      const b = pool[0]!;
      return { ok: false, n: b.items.length, found: `none of the ${b.items.length} items in the ${named(b)} shows ${what} (item 1: "${clip(ownText(b.items[0]!))}")` };
    }
    return { ok: false, unsure: true, n: 0, found: `no item in any list or table shows ${what}` };
  }
  // A bare limit read from a table nothing names for the claim (its label, headings or items never say what the claim is
  // about), when another table or list with items is there too: the Price column may be another table's ("every course
  // costs at least 20" over a courses table headed Fee, beside a shop's Item | Price table). Which one is meant can't be told.
  if (bareLimit && nameScore(best.b) === 0 && pool.some((o) => o !== best.b && o.items.length && !o.el.contains(best.b.el) && !best.b.el.contains(o.el))) {
    return { ok: false, unsure: true, n: 0, found: `only the ${named(best.b)} has a Price column to read the limit's bare number from, nothing names it for the claim, and the page has other lists and tables, so which one the limit is about can't be told` };
  }
  // "Every": every other list of the same items in the main content holds too, whether or not any of its items shows the
  // claim's words: one its subject names (by label, column headings or items; the scope's own, when the goal names one),
  // or a table with the same column headings ("Paid invoices" beside "Outstanding", both of invoices). One that breaks it
  // breaks the claim ("every invoice is Paid" with an Overdue one in the next table), never a PASS.
  if (a.mode === "every" && best.holds && !a.within) {
    const top = nameScore(best.b);
    for (const o of near) {
      if (o === best.b || o.el.contains(best.b.el) || best.b.el.contains(o.el)) continue;
      const alike = (top > 0 && nameScore(o) === top) || (top < 2 && !!best.b.head && best.b.head === o.head);
      if (!alike) continue;
      const r = read(o, wantControl && o.table ? columnOf(o) : -1);
      const reads = o.items.map(r);
      const j = reads.findIndex((x) => !x.holds && !x.unclear);
      if (j >= 0) return { ok: false, n: best.b.items.length + o.items.length, found: `item ${j + 1} of ${o.items.length} in the ${named(o)}, of the same items as the ${named(best.b)} ("${clip(ownText(o.items[j]!))}") ${reads[j]!.why}` };
      const u = reads.findIndex((x) => !!x.unclear);
      if (u >= 0) return { ok: false, unsure: true, n: best.b.items.length + o.items.length, found: `item ${u + 1} of ${o.items.length} in the ${named(o)}, of the same items as the ${named(best.b)} ("${clip(ownText(o.items[u]!))}") ${reads[u]!.unclear}, so it can't be read against the limit` };
    }
  }
  // Another list that matches and disagrees: which one the claim is about can't be told. A list that holds is never
  // chosen over a disagreeing one only for having more matches (a side list of 4 matches beside the results' 1).
  const rival = withMatch.find((s) => s !== best && s.holds !== best.holds && (best.holds ? s.b.items.length >= 2 : s.score >= Math.max(2, Math.ceil(best.score / 2))));
  if (rival && !a.within) return { ok: false, unsure: true, n: best.b.items.length, found: `two lists or tables on the page show ${what}, and they don't agree (the ${named(best.b)} and the ${named(rival.b)}), so which one the claim is about can't be told` };
  // An item that clearly breaks it decides; one that can't be read against it (a price limit) only leaves it unsure.
  const k = best.reads.findIndex((x) => !x.holds && !x.unclear);
  const u = best.reads.findIndex((x) => !!x.unclear);
  if (k < 0 && u >= 0) return { ok: false, unsure: true, n: best.b.items.length, found: `item ${u + 1} of ${best.b.items.length} in the ${named(best.b)} ("${clip(ownText(best.b.items[u]!))}") ${best.reads[u]!.unclear}, so it can't be read against the limit` };
  if (k >= 0) return { ok: false, n: best.b.items.length, found: `item ${k + 1} of ${best.b.items.length} in the ${named(best.b)} ("${clip(ownText(best.b.items[k]!))}") ${best.reads[k]!.why}` };
  // "Only": every list of the same results region (one per group) shows nothing else either.
  if (a.mode === "only") {
    const region = regionOf(best.b);
    if (region) {
      for (const o of boxes) {
        if (o === best.b || !region.contains(o.el) || o.el.contains(best.b.el) || best.b.el.contains(o.el)) continue;
        const r = read(o, wantControl && o.table ? columnOf(o) : -1);
        const j = o.items.findIndex((it) => !r(it).holds);
        if (j >= 0) return { ok: false, n: best.b.items.length + o.items.length, found: `item ${j + 1} of ${o.items.length} in the ${named(o)}, in the same results as the ${named(best.b)} ("${clip(ownText(o.items[j]!))}") ${r(o.items[j]!).why}` };
      }
    }
  }
  if (breakOnly) return { ok: false, unsure: true, n: best.b.items.length, found: `all ${best.b.items.length} items in the ${named(best.b)} show ${what}, but ${breakOnly}, so which list the claim is about can't be told` };
  const measuredItems = best.b.items;
  const picked = measuredItems.length <= 6 ? measuredItems : [...measuredItems.slice(0, 3), ...measuredItems.slice(-3)];
  const samples = picked.map((it) => `item ${measuredItems.indexOf(it) + 1} of ${measuredItems.length}: ${clip(ownText(it), 200)}`);
  const others = Math.max(0, ...boxes.filter((o) => o !== best.b && !o.el.contains(best.b.el) && !best.b.el.contains(o.el)).map((o) => o.items.length));
  return { ok: true, n: measuredItems.length, found: `all ${measuredItems.length} items in the ${named(best.b)} show ${what}`, samples, others, ...(tooMany ? { tooMany: true as const } : {}) };
}
