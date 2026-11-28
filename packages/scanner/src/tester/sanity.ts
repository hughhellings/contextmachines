/**
 * What a page says that contradicts itself, measured by machine (no AI), the way a careful person
 * sanity-checks a screen: a line total that isn't quantity x unit price, a cart total that isn't the
 * sum of its lines, a count that isn't the number of rows listed under it, a stock or quantity below
 * zero, a date that is the 1970 epoch default or a delivery before the order, a password box that
 * shows what is typed, a common misspelling, a template token the site never filled in.
 *
 * Each is a comparison of numbers or words the page itself shows, quoted. Anything that can't be read
 * for sure (a total next to shipping or tax lines with no subtotal, a count over a paged list, a
 * date in a format that could be read two ways) is left alone: a correct page gives no contradiction.
 * Nothing here passes anything; a run uses these only to turn a step into a FAIL, and Discovery files
 * them as findings with their evidence.
 */
import type { Page } from "playwright";
import { brokenToken } from "./defects.ts";

export type SanityKind = "line_total" | "total" | "count" | "negative" | "epoch_date" | "date_order" | "password_shown" | "spelling" | "token" | "pay_total";

export interface Contradiction {
  kind: SanityKind;
  /** A short headline: "Cart total $47.49 isn't the sum of its lines ($59.99)". */
  title: string;
  expected: string;
  /** The page's own words, quoted. */
  found: string;
  /** Polish, not a broken flow (a misspelling). */
  minor?: true;
}

/** What the page shows, read once from the DOM: its visible lines, its tables, its counted lists and its fields. */
export interface PageFacts {
  /** Visible text lines, code and preformatted text left out. */
  lines: string[];
  /** The page's language ("en", "" when not said). */
  lang: string;
  tables: { headers: string[]; rows: string[][] }[];
  /** A line with a number in it right above a list, and that list's items. */
  counted: { line: string; items: string[]; heading: string }[];
  /** Text boxes that read like a password box (by type, label, name or autocomplete). */
  fields: { label: string; type: string; passwordLike: boolean }[];
  /** The page has paging ("Next", "Load more", "Page 2"): a count may cover more than it lists. */
  paged: boolean;
  /** The page offers to show a password ("Show password"): a box shown on purpose is left alone. */
  reveals: boolean;
}

/** Reads the facts from the page in the browser. Read only. */
export async function readFacts(page: Page): Promise<PageFacts> {
  return page.evaluate(() => {
    const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
    };
    const body = document.body;
    const codeLines = new Set<string>();
    for (const c of document.querySelectorAll("pre, code, kbd, samp, textarea, script, style, template")) for (const l of ((c as HTMLElement).innerText ?? c.textContent ?? "").split("\n")) if (tidy(l)) codeLines.add(tidy(l));
    const lines = (body?.innerText ?? "").split("\n").map(tidy).filter((l) => l && !codeLines.has(l)).slice(0, 2000);
    /** A cell's words: buttons left out, a box's value read as its text. */
    const cellText = (cell: Element) => {
      const c = cell.cloneNode(true) as HTMLElement;
      for (const b of c.querySelectorAll("button, [role=button], script, style, input[type=hidden]")) b.remove();
      const own = cell.querySelectorAll("input:not([type=hidden]), select");
      const vals = [...own].map((i) => (i as HTMLInputElement).value).filter(Boolean);
      return tidy([c.textContent ?? "", ...vals].join(" "));
    };
    const tables: { headers: string[]; rows: string[][] }[] = [];
    for (const t of [...document.querySelectorAll("table, [role=table], [role=grid]")].slice(0, 20)) {
      if (!shown(t)) continue;
      const rowEls = [...t.querySelectorAll("tr, [role=row]")].filter((r) => r.closest("table, [role=table], [role=grid]") === t);
      let headers: string[] = [];
      const rows: string[][] = [];
      for (const r of rowEls) {
        const cells = [...r.querySelectorAll("th, td, [role=cell], [role=gridcell], [role=columnheader], [role=rowheader]")].filter((c) => c.closest("tr, [role=row]") === r);
        const allHead = cells.length > 0 && cells.every((c) => c.tagName === "TH" || c.getAttribute("role") === "columnheader");
        if (allHead && !headers.length) headers = cells.map((c) => tidy(c.textContent));
        else if (cells.length) rows.push(cells.map(cellText));
      }
      tables.push({ headers, rows: rows.slice(0, 200) });
    }
    const lists = "ul, ol, [role=list], table, [role=table]";
    const itemsOf = (l: Element) => {
      if (l.matches("table, [role=table]")) return [...l.querySelectorAll("tbody tr, [role=row]")].filter((r) => !r.querySelector("th") || r.querySelector("td")).map((r) => tidy(r.textContent));
      return [...l.children].filter((c) => c.matches("li, [role=listitem]")).map((c) => tidy(c.textContent));
    };
    const counted: { line: string; items: string[]; heading: string }[] = [];
    for (const el of [...document.querySelectorAll("p, span, div, h1, h2, h3, h4, [role=status]")].slice(0, 3000)) {
      if (!shown(el) || el.querySelector("p, div, ul, ol, table, li, h1, h2, h3, h4")) continue;
      const text = tidy(el.textContent);
      if (!/\d/.test(text) || text.length > 120) continue;
      // The list right after the line: the next element, or the next one after the line's own box.
      let at: Element | null = el;
      let list: Element | null = null;
      for (let up = 0; up < 3 && at && !list; up++) {
        const next: Element | null = at.nextElementSibling;
        if (next && next.matches(lists)) list = next;
        else if (next) break;
        else at = at.parentElement;
      }
      if (!list || !shown(list) && itemsOf(list).length > 0) continue;
      let heading = "";
      for (const h of document.querySelectorAll("h1, h2, h3")) if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) heading = tidy(h.textContent);
      counted.push({ line: text, items: itemsOf(list).slice(0, 500), heading });
    }
    const labelOf = (i: HTMLInputElement) => tidy([...(i.labels ?? [])].map((l) => l.textContent).join(" ") || i.getAttribute("aria-label") || i.placeholder || "");
    const fields = [...document.querySelectorAll("input")].filter((i) => shown(i)).slice(0, 200).map((el) => {
      const i = el as HTMLInputElement;
      const label = labelOf(i);
      const words = `${label} ${i.name} ${i.id} ${i.getAttribute("autocomplete") ?? ""}`;
      // "Password hint", "Forgot password?" are not boxes a password is typed into.
      const passwordLike = i.type === "password" || /(current|new)-password/i.test(i.getAttribute("autocomplete") ?? "") || (/\b(pass ?word|passwd|pwd)\b|password/i.test(words) && !/\b(hint|reminder|strength|forgot|reset link)\b/i.test(words));
      return { label, type: i.type || "text", passwordLike };
    });
    const controls = [...document.querySelectorAll("a, button, [role=button], [role=link], label, input[type=checkbox]")].map((c) => tidy(c.textContent || c.getAttribute("aria-label") || ""));
    const paged = Boolean(document.querySelector('[aria-label*="pagination" i], .pagination, nav[aria-label*="page" i]')) || controls.some((w) => /^(next( page)?|previous( page)?|prev|load more|show more|more results|see more|page \d+|›|»|→)$/i.test(w));
    const reveals = controls.some((w) => /\b(show|reveal|unmask|view)\b.{0,12}\bpassword\b|^show$/i.test(w));
    return { lines, lang: (document.documentElement.lang || "").toLowerCase(), tables, counted, fields, paged, reveals };
  });
}

// ---- numbers -------------------------------------------------------------------------------------

const CURRENCY = "[$€£¥₹]|US\\$|A\\$|C\\$|USD|EUR|GBP|CAD|AUD";
const NUM = "-?\\d{1,3}(?:[,.\\s]\\d{3})*(?:[.,]\\d{1,2})?|-?\\d+(?:[.,]\\d{1,2})?";
const MONEY = new RegExp(`(?:(-|−)?\\s?(?:${CURRENCY})\\s?(${NUM}))|(?:(${NUM})\\s?(?:${CURRENCY}))`, "g");

/** Every money amount in the text, in order. */
export function moneysIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(MONEY)) {
    const raw = (m[2] ?? m[3] ?? "").replace(/\s/g, "");
    const v = parseAmount(raw);
    if (v === undefined) continue;
    out.push(m[1] ? -Math.abs(v) : v);
  }
  return out;
}

/** "1,234.50" and "1.234,50" both as 1234.5; "12,50" as 12.5. */
function parseAmount(raw: string): number | undefined {
  let s = raw.replace(/^−/, "-");
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastComma > lastDot && /,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const v = Number(s);
  return Number.isFinite(v) ? v : undefined;
}

const cents = (v: number) => Math.round(v * 100);
const fmt = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

/** The one whole number in a cell ("2", "− 2 +", "Qty 2"), or nothing when there are none or several. */
function wholeIn(cell: string): number | undefined {
  const all = cell.match(/(?<![\d.,])-?\d+(?![\d.,])/g) ?? [];
  return all.length === 1 ? Number(all[0]) : undefined;
}

// ---- the checks ----------------------------------------------------------------------------------

const QTY_HEAD = /\b(qty|quantity|units?|count)\b|^#$/i;
const UNIT_HEAD = /\b(unit ?price|price|each|unit cost|rate|cost)\b/i;
const LINE_HEAD = /\b(line ?total|total|subtotal|amount|sum)\b/i;
/** A line that adds to or takes from a total, beyond its items. */
const EXTRA = /\b(shipping|postage|delivery|tax(es)?|vat|gst|hst|duty|duties|discount|coupon|promo|voucher|fees?|handling|tip|gratuity|credit|savings?|surcharge|deposit|gift ?card|rounding|service charge|insurance)\b/i;
/** A total line: its label, then one amount ("Total: $47.49", "Order total $12.00"). */
const TOTAL_LINE = /^(?:(?:order|cart|basket|grand|estimated)\s+)?(sub-?total|total)\b(?:\s*\([^)]{0,30}\))?\s*:?\s*(.*)$/i;

/** Line totals and the cart total against the rows the page lists. */
export function totalsContradictions(f: Pick<PageFacts, "tables" | "lines">): Contradiction[] {
  const out: Contradiction[] = [];
  for (const t of f.tables) {
    if (!t.headers.length || t.rows.length === 0) continue;
    const q = t.headers.findIndex((h) => QTY_HEAD.test(h));
    const u = t.headers.findIndex((h) => UNIT_HEAD.test(h) && !LINE_HEAD.test(h));
    const l = t.headers.findIndex((h, k) => k !== u && LINE_HEAD.test(h));
    if (u < 0 && l < 0) continue;
    const items = t.rows.filter((r) => r.length >= t.headers.length - 1 && !TOTAL_LINE.test(r[0] ?? "") && !EXTRA.test(r[0] ?? ""));
    if (!items.length) continue;
    let sum = 0;
    let readable = true;
    for (const r of items) {
      const qty = q >= 0 ? wholeIn(r[q] ?? "") : 1;
      const unit = u >= 0 ? moneysIn(r[u] ?? "") : [];
      const line = l >= 0 ? moneysIn(r[l] ?? "") : [];
      if (qty === undefined || (u >= 0 && unit.length !== 1) || (l >= 0 && line.length !== 1)) {
        readable = false;
        continue;
      }
      if (q >= 0 && u >= 0 && l >= 0 && qty > 0 && cents(qty * unit[0]!) !== cents(line[0]!)) {
        const name = r.find((c, k) => k !== q && k !== u && k !== l && c && !/\d/.test(c)) ?? r[0] ?? "a row";
        out.push({ kind: "line_total", title: `The line total for "${name.slice(0, 40)}" isn't quantity x unit price`, expected: `${qty} x ${fmt(unit[0]!)} = ${fmt(qty * unit[0]!)}`, found: `the row reads: ${r.join(" | ").slice(0, 160)}` });
      }
      sum += l >= 0 ? line[0]! : qty * (unit[0] ?? 0);
    }
    if (!readable) continue;
    // The total the table adds up to: a total row of the table itself, or a total line on the page.
    const totals = [...t.rows.filter((r) => TOTAL_LINE.test(r[0] ?? "")).map((r) => r.join(" ")), ...f.lines].map((x) => TOTAL_LINE.exec(x)).filter((m): m is RegExpExecArray => Boolean(m));
    const extras = f.lines.some((x) => EXTRA.test(x) && moneysIn(x).length > 0) || t.rows.some((r) => EXTRA.test(r[0] ?? "") && moneysIn(r.join(" ")).length > 0);
    const sub = totals.find((m) => /sub/i.test(m[1]!));
    const pick = sub ?? (extras ? undefined : totals.find((m) => !/sub/i.test(m[1]!)));
    if (!pick) continue;
    const amounts = moneysIn(pick[2] ?? "");
    if (amounts.length !== 1) continue;
    if (cents(amounts[0]!) !== cents(sum)) {
      const how = l >= 0 ? "the sum of its line totals" : q >= 0 ? "the sum of quantity x price" : "the sum of its prices";
      const sym = /[$€£¥₹]/.exec(pick[2] ?? "")?.[0] ?? "";
      out.push({ kind: "total", title: `The ${pick[1]!.toLowerCase()} ${sym}${fmt(amounts[0]!)} isn't ${how} (${sym}${fmt(sum)})`, expected: `${pick[1]} = ${how} = ${fmt(sum)}`, found: pick[0].slice(0, 160) });
    }
  }
  return out;
}

/** A count sentence's number and noun: "You have 2 orders." → 2, "order". */
const COUNT = /(?:^|\b(?:you have|there (?:are|is)|showing|found|total of|contains?|with)\s+)(\d{1,4})\s+(\p{L}{3,})(?:\(s\))?\b/iu;
const stem = (w: string) => w.toLowerCase().replace(/(ies)$/, "y").replace(/(ses|xes|ches|shes)$/, (m) => m.slice(0, -2)).replace(/s$/, "");

/** A count that isn't the number of items listed right under it. */
export function countContradictions(f: Pick<PageFacts, "counted" | "paged">): Contradiction[] {
  if (f.paged) return [];
  const out: Contradiction[] = [];
  for (const c of f.counted) {
    // "Showing 1-10 of 42", "3 of 12 selected", "Page 2 of 5": a part, not the whole.
    if (/\bof\s+\d|\d\s*[-–]\s*\d|\bper page\b|\bselected\b|\bleft\b|\bremaining\b|\bunread\b|\bnew\b|\bmore\b/i.test(c.line)) continue;
    const m = COUNT.exec(c.line);
    if (!m) continue;
    const n = Number(m[1]);
    const noun = stem(m[2]!);
    if (/^(day|hour|minute|min|second|sec|week|month|year|time|star|point|pt|percent|mile|km|kg|lb|gram|byte|kb|mb|gb)$/.test(noun)) continue;
    // The list must be of the thing counted: its noun on the items, or on the heading above them.
    const about = c.items.filter((x) => x.toLowerCase().includes(noun)).length;
    const tied = (c.items.length > 0 && about >= Math.ceil(c.items.length / 2)) || stem(c.heading.split(/\s+/).at(-1) ?? "") === noun;
    if (!tied) continue;
    if (n !== c.items.length) out.push({ kind: "count", title: `The page says ${n} ${m[2]} but lists ${c.items.length}`, expected: `as many as are listed: ${c.items.length}`, found: `"${c.line.slice(0, 100)}" above ${c.items.length} listed${c.items[0] ? ` ("${c.items[0].slice(0, 60)}"${c.items.length > 1 ? ", ..." : ""})` : ""}` });
  }
  return out;
}

/** Counts that can't be below zero, with a minus sign: "In stock: -3", "-2 left". */
const NEG_BEFORE = /\b(in stock|stock|qty|quantity|available|availability|remaining|inventory|seats( left| available)?|tickets left|units|copies|count|items in cart)\s*[:=]?\s*(?:-|−)\s?\d+(?![\d.,]*\s?%)/i;
const NEG_AFTER = /(?<![\w$€£.])(?:-|−)\d+\s+(in stock|left|available|remaining|units?|copies|items?|seats?|tickets?|pieces?|pcs)\b/i;

export function negativeContradictions(f: Pick<PageFacts, "lines">): Contradiction[] {
  const out: Contradiction[] = [];
  for (const line of f.lines) {
    if (line.length > 200) continue;
    const m = NEG_BEFORE.exec(line) ?? NEG_AFTER.exec(line);
    if (!m) continue;
    out.push({ kind: "negative", title: `A count below zero: "${m[0].trim().slice(0, 40)}"`, expected: `"${m[1]}" of zero or more`, found: line.slice(0, 160) });
  }
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_RES: [RegExp, (m: RegExpExecArray) => [number, number, number]][] = [
  [/\b(\d{4})-(\d{2})-(\d{2})\b/, (m) => [Number(m[1]), Number(m[2]), Number(m[3])]],
  [new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i"), (m) => [Number(m[3]), MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1, Number(m[2])]],
  [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+(\\d{4})\\b`, "i"), (m) => [Number(m[3]), MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1, Number(m[1])]],
];

/** The first date on a line written so it reads one way only (ISO, or with the month's name), as a UTC day number. */
export function dateIn(line: string): { day: number; text: string; year: number } | undefined {
  let best: { day: number; text: string; year: number; at: number } | undefined;
  for (const [re, parts] of DATE_RES) {
    const m = re.exec(line);
    if (!m) continue;
    const [y, mo, d] = parts(m);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    const t = Date.UTC(y, mo - 1, d);
    if (new Date(t).getUTCDate() !== d) continue;
    if (!best || m.index < best.at) best = { day: Math.round(t / 86_400_000), text: m[0], year: y, at: m.index };
  }
  return best && { day: best.day, text: best.text, year: best.year };
}

/** A record's own date: when it was placed, made, changed, sent or is due. */
const RECORD_DATE = /\b(placed|ordered|order date|purchased|bought|booked|created|updated|modified|joined|member since|signed up|registered|issued|invoiced?|paid|shipped|dispatched|deliver(y|ed|s)?|arriv(e|es|al|ing)|due|expires?|confirmed|submitted|scheduled|last (login|seen|active))\b/i;
const PLACED = /\b(placed|ordered|order date|purchased|bought|booked|submitted|created)\b/i;
const LATER = /\b(deliver(y|ed|s)?|arriv(e|es|al|ing)|ships?|shipping|dispatch(ed|es)?|expected|estimated|due)\b/i;

/** A record dated the 1970 epoch default, and a delivery dated before the order. */
export function dateContradictions(f: Pick<PageFacts, "lines">): Contradiction[] {
  const out: Contradiction[] = [];
  let placed: { day: number; text: string; line: string } | undefined;
  let later: { day: number; text: string; line: string } | undefined;
  for (const line of f.lines) {
    if (line.length > 240) continue;
    const d = dateIn(line);
    if (!d || !RECORD_DATE.test(line)) continue;
    if (d.year === 1970 || (d.year === 1969 && /-12-31|dec(ember)?\.?\s+31|31\s+dec/i.test(d.text))) out.push({ kind: "epoch_date", title: `A date the site never set: ${d.text} (the 1970 default)`, expected: "the record's real date", found: line.slice(0, 160) });
    // A line with both ("Placed 2026-08-30, arrives 2026-08-27") is read as two.
    const all = line.split(/[,;·|]|\.\s/).map((part) => ({ part, d: dateIn(part) })).filter((x) => x.d);
    for (const { part, d: pd } of all.length > 1 ? all : [{ part: line, d }]) {
      if (!pd) continue;
      const words = all.length > 1 ? part : line;
      if (PLACED.test(words) && !LATER.test(words) && !placed) placed = { day: pd.day, text: pd.text, line };
      else if (LATER.test(words) && !PLACED.test(words) && !later) later = { day: pd.day, text: pd.text, line };
    }
  }
  if (placed && later && later.day < placed.day) out.push({ kind: "date_order", title: `Delivery (${later.text}) is dated before the order (${placed.text})`, expected: `a delivery on or after ${placed.text}`, found: placed.line === later.line ? placed.line.slice(0, 160) : `"${placed.line.slice(0, 80)}" and "${later.line.slice(0, 80)}"` });
  return out;
}

/** A password box that shows what is typed into it. */
export function passwordContradictions(f: Pick<PageFacts, "fields" | "reveals">): Contradiction[] {
  if (f.reveals) return [];
  return f.fields.filter((x) => x.passwordLike && x.type !== "password" && /^(text|search|email|tel|url|)$/.test(x.type)).slice(0, 1).map((x) => ({ kind: "password_shown" as const, title: `The ${x.label ? `"${x.label.slice(0, 30)}" ` : ""}password box shows what is typed`, expected: 'a password box that hides what is typed (type="password")', found: `the box "${x.label.slice(0, 40) || "password"}" is a plain ${x.type} box: what is typed shows on screen` }));
}

/** Common English misspellings, each with its right spelling. Whole words only. */
const MISSPELT: Record<string, string> = {
  recieve: "receive", recieved: "received", recieving: "receiving", reciept: "receipt", seperate: "separate", seperately: "separately", occured: "occurred", occurence: "occurrence", definately: "definitely",
  accomodate: "accommodate", accomodation: "accommodation", untill: "until", sucessful: "successful", sucessfully: "successfully", succesful: "successful", succesfully: "successfully", thier: "their", beleive: "believe",
  acheive: "achieve", begining: "beginning", commited: "committed", enviroment: "environment", existance: "existence", goverment: "government", independant: "independent", neccessary: "necessary",
  noticable: "noticeable", posession: "possession", prefered: "preferred", recomend: "recommend", recomended: "recommended", relevent: "relevant", transfered: "transferred", unfortunatly: "unfortunately",
  tommorow: "tomorrow", tommorrow: "tomorrow", wierd: "weird", adress: "address", adresses: "addresses", calender: "calendar", paymnet: "payment", pasword: "password", acount: "account", availible: "available",
  avaliable: "available", confirmaton: "confirmation", delivary: "delivery", emial: "email", forgoten: "forgotten", garantee: "guarantee", guarentee: "guarantee", occassion: "occasion", recurr: "recur",
  refered: "referred", sheduled: "scheduled", shiping: "shipping", subscibe: "subscribe", sumbit: "submit", teh: "the", truely: "truly", wich: "which", writting: "writing", accross: "across", alot: "a lot",
};
const MISSPELT_RE = new RegExp(`\\b(${Object.keys(MISSPELT).join("|")})\\b`, "i");

/** A common misspelling in the page's English text: minor (polish), quoted. */
export function spellingContradictions(f: Pick<PageFacts, "lines" | "lang">): Contradiction[] {
  if (f.lang && !/^en\b/.test(f.lang)) return [];
  const out: Contradiction[] = [];
  const seen = new Set<string>();
  for (const line of f.lines) {
    const m = MISSPELT_RE.exec(line);
    if (!m) continue;
    const w = m[1]!.toLowerCase();
    if (seen.has(w)) continue;
    seen.add(w);
    out.push({ kind: "spelling", title: `Misspelling: "${m[1]}" (should be "${MISSPELT[w]}")`, expected: `"${MISSPELT[w]}"`, found: line.slice(0, 160), minor: true });
  }
  return out;
}

/** A control that pays or orders with its amount on it ("Pay $18.00", "Place order · €42.00"), short. */
const PAY_LINE = /^(?:pay(?: now)?|place (?:your )?order|complete (?:purchase|order|payment)|confirm (?:and pay|order|purchase|payment)|buy now|check ?out)\b[^\d$€£¥]{0,12}([$€£¥]\s?\d[\d,]*(?:\.\d{1,2})?)\s*$/i;

/**
 * The amount a pay or order button says that isn't the page's order total ("Order total: $42.00",
 * "Pay $18.00"): the button wasn't updated with the order. Only with one total (not a subtotal) on the
 * page, its amount on its line or alone on the next, and no line of extras (shipping, tax, a tip) that the
 * button may add; one contradiction at most.
 */
export function payContradictions(f: Pick<PageFacts, "lines">): Contradiction[] {
  if (f.lines.some((x) => EXTRA.test(x))) return [];
  const totals = new Set<number>();
  let at = "";
  f.lines.forEach((line, k) => {
    const m = TOTAL_LINE.exec(line);
    if (!m || /sub/i.test(m[1]!) || line.length > 60) return;
    const here = moneysIn(m[2] ?? "");
    const next = !here.length && /^[$€£¥]?\s?\d[\d,]*(?:\.\d{1,2})?\s*[$€£¥]?$/.test(f.lines[k + 1] ?? "") ? moneysIn(f.lines[k + 1]!) : [];
    const amounts = here.length ? here : next;
    if (amounts.length !== 1) return;
    totals.add(cents(amounts[0]!));
    at = here.length ? line : `${line} ${f.lines[k + 1]}`;
  });
  if (totals.size !== 1) return [];
  const total = [...totals][0]!;
  for (const line of f.lines) {
    const m = PAY_LINE.exec(line);
    if (!m) continue;
    const pay = moneysIn(m[1]!);
    if (pay.length === 1 && cents(pay[0]!) !== total) return [{ kind: "pay_total", title: `"${line.slice(0, 40)}" isn't the order total (${at.slice(0, 60)})`, expected: `the pay button's amount = the order total = ${fmt(total / 100)}`, found: line.slice(0, 160) }];
  }
  return [];
}

/** A value the site never filled in, on any line ("Welcome, {{userName}}!"). */
export function tokenContradictions(f: Pick<PageFacts, "lines">): Contradiction[] {
  const out: Contradiction[] = [];
  for (const line of f.lines) {
    const t = brokenToken(line);
    // "undefined" and "NaN" are words in prose too ("its behaviour is undefined"): only where a value goes.
    if (t && /^(undefined|NaN)$/.test(t) && !(line.length <= 80 && new RegExp(`(^|[:=$€£])\\s*${t}\\b|\\b(by|for|on|from|at|of)\\s+${t}\\b`).test(line))) continue;
    if (t) out.push({ kind: "token", title: `A value the site never filled in: "${t}"`, expected: "the real value", found: line.slice(0, 160) });
    if (out.length >= 3) break;
  }
  return out;
}

/** Every contradiction on the page, never one built from a value the test typed itself. */
export function contradictions(f: PageFacts, typed: readonly string[] = []): Contradiction[] {
  const all = [...totalsContradictions(f), ...countContradictions(f), ...negativeContradictions(f), ...dateContradictions(f), ...passwordContradictions(f), ...spellingContradictions(f), ...tokenContradictions(f), ...payContradictions(f)];
  const mine = typed.map((t) => t.trim()).filter((t) => t.length >= 2);
  return all.filter((c) => !mine.some((t) => c.found.includes(t)));
}

/** The contradictions on the page as it is now (contradictions of readFacts). */
export async function pageContradictions(page: Page, typed: readonly string[] = []): Promise<Contradiction[]> {
  const f = await readFacts(page).catch(() => undefined);
  return f ? contradictions(f, typed) : [];
}

/**
 * The kinds a goal or step asks about, from its words: "check the cart total equals the line totals"
 * asks about totals; "report every defect" about all of them. A run fails a step on a contradiction
 * only of a kind its words ask about, so a goal about one thing never fails on another.
 */
export function kindsAsked(words: string): Set<SanityKind> {
  const w = words.toLowerCase();
  const all: SanityKind[] = ["line_total", "total", "count", "negative", "epoch_date", "date_order", "password_shown", "spelling", "token", "pay_total"];
  // A goal that hunts ("report every defect", "find any bugs"), not one that only names a bug ("file a bug report").
  if (/\b(report|find|list|hunt|look for|search for|spot|catch|flag|note)\s+(?:(?:all|every|any|each|the)\s+)?(?:\w+\s+)?(defects?|bugs?)\b(?!\s+(report|form|tracker|ticket|bounty))|\b(every|all|any)\s+(defects?|bugs?)\b(?!\s+(report|form|tracker|ticket|bounty))|\b(anything (wrong|broken|off)|what(ever)? is (wrong|broken)|sanity[- ]check)\b/.test(w)) return new Set(all);
  const out = new Set<SanityKind>();
  const checks = /\b(check|checks|checking|confirm|verify|make sure|ensure|sensible|correct|right|matches|match|equals?|adds? up|makes? sense|plausible|valid|real)\b/.test(w);
  if (!checks) return out;
  if (/\b(total|totals|subtotal|sum|adds? up|line totals?)\b/.test(w)) out.add("total").add("line_total");
  // "the order total", said of the order as a whole, covers every place it shows, the pay button's
  // amount too; "the order summary total" or "the line totals" names one place, and only that is checked.
  if (/\b(order|cart|basket|grand|checkout)\s+total\b|\btotal\b[^.;]{0,30}\b(pay|button)\b|\b(pay|button)\b[^.;]{0,30}\btotal\b/.test(w) && !/\b(summary|sub-?totals?|line totals?|table|sidebar|panel|section|row|sum)\b/.test(w)) out.add("pay_total");
  if (/\b(count|counts|number of|how many)\b/.test(w)) out.add("count");
  if (/\b(stock|inventory|quantity|quantities|qty|count|counts|available|negative)\b/.test(w)) out.add("negative");
  if (/\b(dates?|dated|delivery|deliver|arrives?|when)\b/.test(w)) out.add("epoch_date").add("date_order");
  if (/\bpassword\b/.test(w) && /\b(hides?|hidden|masks?|masked|dots|asterisks|secure|shows?|visible|plain)\b/.test(w)) out.add("password_shown");
  if (/\b(spell(ing|ed)?|typos?|misspell(ing|ed|ings)?|spelling mistakes?)\b/.test(w)) out.add("spelling");
  return out;
}
