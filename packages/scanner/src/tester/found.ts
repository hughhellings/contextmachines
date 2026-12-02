/**
 * Found with proof: a goal that asks to be given, shown or found one thing ("give me Jane Example's latest video",
 * "find me a duffel bag") gets a "Found:" line, written by code from the end page's own tags: its title, its address
 * and who it is by (the page's structured data, its author tags, or the byline by its heading). A goal that names
 * whose it is passes only when the page names that owner; one that asks for the latest only when the list it was
 * opened from was sorted newest first with it on top, or that list's dates show it is the newest. Anything it can't
 * prove is NOT SURE, saying which part. It only ever lowers a verdict, never raises one.
 *
 * itemAskOf, latestOf and foundOf are pure (no AI, no browser); readItem and readList read the page.
 */
import type { Page } from "playwright";
import { asWritten, GENERIC, nameKey, STOP, VALUE_SOURCES } from "./answer.ts";
import { fold, foldLower } from "./fold.ts";
import { ASKS_ITEM, asksOnlyToRead, goalAsks } from "./intent.ts";
import { LIST_ADD } from "./proof.ts";
import { clip, onlyFindsWhatTheyWant } from "./run.ts";
import type { Found } from "./types.ts";

/** What a give/show/find-me goal asks for, beyond the item itself. */
export interface ItemAsk {
  /** Whose the item is, as the goal writes it ("Jane Example"): the page must say it is theirs. */
  owner?: string;
  /** It asks for the newest one ("latest", "last", "newest", "most recent"). */
  latest: boolean;
}

/** "Show me how…", "find me where…": a question about the site, not a thing to hand over. */
const ASKS_WAY = /^\s*(?:how|where|what|which|when|why|who|whether|if|around)\b/;
/** What is made by asking for it, not found ("give me a booking for 2"): a change, never a find. */
const MADE = /^\s*(?:(?:a|an|one|some|the|my)\s+)?(?:booking|reservation|appointment|table|room|seat|quote|refund|discount|account|trial|ticket|ride)s?\b/;
/** Words after "last" that make it a time or a name, never the newest one: "last week", "last name". */
export const NOT_LATEST_AFTER: readonly string[] = ["week", "month", "year", "night", "time", "names", "name", "day", "weekend", "season"];
/** Words that ask for the newest one. "Last week's" and "last name" are not. */
const LATEST = new RegExp(String.raw`\b(?:latest|newest|most\s+recent|last(?!\s+(?:${NOT_LATEST_AFTER.join("|")})\b))\b`);
/** Words that lead the thing asked for and never name its owner. */
const DETERMINER = /^(?:the|a|an|one|some|this|that|their|its|his|her|your|our|my)\s+/;
/** Words of a time ("last week's", "today's", "by Friday"): never an owner. */
const TIME_WORD = /^(?:last|this|next|today|yesterday|tomorrow|tonight|week|weekend|month|year|day|night|season|morning|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)$/;
/** What a list is put in order by ("by relevance", "by price"): never an owner. */
const ORDER_WORD = /^(?:relevance|price|date|name|rating|popularity|distance|size|time)$/;
/** Things someone made, that "by X" or a name before them says whose: a video, a song, a post… */
const MADE_WORK = "videos?|songs?|albums?|tracks?|singles?|books?|novels?|posts?|articles?|blogs?|podcasts?|episodes?|films?|movies?|photos?|pictures?|paintings?|playlists?|recipes?|reviews?|talks?";
/** Words that describe a made work, never whose it is ("official music video"). */
const WORK_WORDS = "latest|newest|last|new|official|music|lyric|live|full";
/** A made work's noun ("music video", "new song"), whole. */
const MADE_NOUN = new RegExp(`\\b(?:${MADE_WORK})\\b`);
/**
 * A name the goal writes, with capitals or in quotes, right before a made work and the words that describe it: "a Jane
 * Example music video", "the latest "Jane Example" song". Read from the goal as written, case kept.
 */
const NAME_BEFORE_WORK = new RegExp(`(?:^|\\s)((?:\\p{Lu}[\\p{L}'.-]*\\s+){1,4}\\p{Lu}[\\p{L}'.-]*|"[^"]{2,60}")\\s+(?:(?:${WORK_WORDS})\\s+)*(?:${MADE_WORK})\\b`, "u");
/** A word that describes a made work (WORK_WORDS), whole. */
const WORK_WORD = new RegExp(`^(?:${WORK_WORDS})$`);
/** The most words an owner's name may have. */
const OWNER_MAX_WORDS = 5;

/**
 * Whether a goal asks to be given, shown or found one thing, and what it says of it: whose it is ("by X", "X's", or
 * the name before "latest": "X latest video") and whether it must be the latest. Undefined for any other goal, one
 * that asks how or where, one that asks for something made ("give me a booking"), one that does more with the thing
 * than read it (intent.ts asksOnlyToRead: "get me a post published"), or one that changes something besides finding
 * what the person wants. The same words always give the same result. Pure.
 */
export function itemAskOf(goal: string): ItemAsk | undefined {
  const n = foldLower(goal);
  const m = ASKS_ITEM.exec(n);
  if (!m) return undefined;
  const rest = n.slice(m.index + m[0].length);
  if (ASKS_WAY.test(rest) || (/^(?:give|get|fetch|bring)\b/.test(m[0]) && MADE.test(rest))) return undefined;
  if ((goalAsks(goal).changes || LIST_ADD.test(goal) || !asksOnlyToRead(goal)) && !onlyFindsWhatTheyWant(goal)) return undefined;
  const latest = LATEST.test(rest);
  const owner = ownerOf(rest, goal);
  return { ...(owner ? { owner } : {}), latest };
}

/**
 * The owner a find names in `rest` (the words after "give me"), as the goal writes it: "by X" (after a made work, or
 * X a name with capitals: never a time or an order), "X's …", "X latest …", or a name with
 * capitals or quotes right before a made work ("a Jane Example music video").
 */
function ownerOf(rest: string, goal: string): string | undefined {
  const lead = rest.replace(/^\s+/, "").replace(DETERMINER, "");
  const byAt = /(?<!\b(?:sort|sorted|order|ordered|filter|filtered)\s)\bby\s+([^,.;!?]+)/.exec(lead);
  const by = byAt?.[1]?.replace(/\s+\b(?:on|in|at|from|for|with|about|sorted|please|and|that|then)\b.*$/, "");
  const byOwner = by && (MADE_NOUN.test(lead.slice(0, byAt!.index)) || writtenWithCapitals(by, goal)) ? by : undefined;
  const own = /^([^,.;!?']+?)'s\b/.exec(lead)?.[1];
  const before = LATEST.exec(lead);
  const named = byOwner ?? own ?? (before && before.index > 0 ? lead.slice(0, before.index) : undefined) ?? nameBeforeWork(goal);
  const words = named?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (!words.length || words.length > OWNER_MAX_WORDS || DETERMINER.test(`${words[0]} `) || words.some((w) => STOP.has(foldLower(w)) || GENERIC.has(foldLower(w)) || [TIME_WORD, ORDER_WORD, WORK_WORD].some((re) => re.test(foldLower(w))))) return undefined;
  return asWritten(words.join(" "), goal);
}

/** Whether every word of `words` starts with a capital where the goal writes it ("by Jane Example", never "by relevance"). Pure. */
const writtenWithCapitals = (words: string, goal: string): boolean => asWritten(words, goal).split(/\s+/).every((w) => /^\p{Lu}/u.test(w));

/** The name with capitals, or in quotes, the goal writes right before a made work (NAME_BEFORE_WORK), quotes off, or nothing. Pure. */
function nameBeforeWork(goal: string): string | undefined {
  const at = ASKS_ITEM.exec(foldLower(goal));
  const m = at ? NAME_BEFORE_WORK.exec(fold(goal).slice(at.index + at[0].length)) : undefined;
  return m?.[1]?.replace(/^"|"$/g, "");
}

// ---------------------------------------------------------------------------------------------
// The item's page, read.

/** The end page's own words for what it is: its title, and who it is by with where that was read. */
export interface ItemRead {
  title?: string;
  owner?: string;
  ownerFrom?: Found["ownerFrom"];
}

/** Where on a page no item's own words are: nav, sidebar, header and footer. */
const AWAY = "nav, aside, header, footer, [role=navigation], [role=complementary], [role=banner], [role=contentinfo]";
/** Where an item's page quotes others: its description, comments and credits, never its byline. */
const QUOTED_AREA = '[class*="description" i], [id*="description" i], [class*="comment" i], [id*="comment" i], [class*="credit" i], [id*="credit" i]';
/** How deep structured data is read, and how many of its things: past them, a page's data is not about one item. */
const LD_DEPTH_MAX = 4;
const LD_ENTITIES_MAX = 50;
/** How many levels above the heading a byline is looked for. */
const BYLINE_LEVELS = 3;
/** A link whose box holds this many more characters than the link is in running text ("Song by <a>Jane</a>"), never a byline. */
const RUNNING_TEXT_CHARS = 12;

/**
 * Runs in the page: the item's title and owner, from structured data (JSON-LD, then microdata) whose title is the
 * page's shown heading (a single-page app may leave an old page's tags behind), else the author tag when the page's
 * title tag is that heading, else the one byline beside the heading. Never from a nav, sidebar, header or footer, a
 * description, comments or credits, nor a link in running text; two bylines naming two people give no owner.
 */
function itemOnPage(arg: { away: string; quoted: string; ldDepth: number; ldMax: number; levels: number; running: number }): ItemRead {
  const squeeze = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const AWAY = arg.away;
  const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const h1 = [...document.querySelectorAll("h1")].find((e) => shown(e) && !e.closest(AWAY));
  const heading = squeeze((h1 as HTMLElement | undefined)?.innerText);
  const pageTitle = squeeze(document.title);
  const ogTitle = squeeze(document.querySelector('meta[property="og:title"]')?.getAttribute("content"));
  const low = (s: string) => s.toLowerCase();
  // A title is this page's when it is the shown heading, or (no heading shown) inside the page's title tag.
  const isThis = (t: string) => Boolean(t) && (heading ? low(t) === low(heading) : low(pageTitle).includes(low(t)));
  const nameOf = (v: unknown): string => (typeof v === "string" ? v : Array.isArray(v) ? nameOf(v[0]) : v && typeof v === "object" && typeof (v as { name?: unknown }).name === "string" ? (v as { name: string }).name : "");
  const entities: Record<string, unknown>[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > arg.ldDepth || entities.length > arg.ldMax) return;
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === "object") {
      entities.push(v as Record<string, unknown>);
      walk((v as Record<string, unknown>)["@graph"], depth + 1);
    }
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      walk(JSON.parse(s.textContent ?? ""), 0);
    } catch {
      // not JSON
    }
  }
  for (const e of entities) {
    const title = squeeze(typeof e.headline === "string" ? e.headline : typeof e.name === "string" ? e.name : "");
    const owner = squeeze(nameOf(e.author) || nameOf(e.creator));
    if (owner && isThis(title)) return { title, owner, ownerFrom: "structured data" };
  }
  const valueOf = (el: Element) => squeeze(el.getAttribute("content") ?? (el as HTMLElement).innerText ?? el.textContent);
  // A property's own scope: an element that opens a scope of its own (an author's) belongs to the one around it.
  const scopeOf = (el: Element) => (el.hasAttribute("itemscope") ? el.parentElement : el)?.closest("[itemscope]");
  for (const scope of document.querySelectorAll("[itemscope]")) {
    const prop = (name: string) => [...scope.querySelectorAll(`[itemprop~="${name}"]`)].find((el) => scopeOf(el) === scope);
    const titleEl = prop("headline") ?? prop("name");
    const by = prop("author") ?? prop("creator");
    const named = by?.hasAttribute("itemscope") ? [...by.querySelectorAll('[itemprop~="name"]')].find((el) => scopeOf(el) === by) : by;
    const title = titleEl ? valueOf(titleEl) : "";
    const owner = named ? valueOf(named) : "";
    if (owner && isThis(title)) return { title, owner, ownerFrom: "structured data" };
  }
  const title = heading || ogTitle || pageTitle;
  const author = squeeze(document.querySelector('meta[name="author"]')?.getAttribute("content"));
  if (author && !/^https?:/i.test(author) && (!heading || isThis(ogTitle) || low(pageTitle).includes(low(heading)))) return { ...(title ? { title } : {}), owner: author, ownerFrom: "author tag" };
  // A byline: an author's element within a few levels of the heading, never off in a sidebar, a description,
  // comments or credits, nor a link inside a sentence. The nearest level holding one decides; two names there, no owner.
  const BYLINE = '[rel~="author"], [itemprop~="author"], [class*="byline" i], [class*="author" i], [class*="creator" i], [class*="owner" i], [id*="byline" i], [id*="author" i], [id*="owner" i]';
  const inSentence = (el: Element) => el.tagName === "A" && squeeze((el.parentElement as HTMLElement | null)?.innerText).length > squeeze((el as HTMLElement).innerText).length + arg.running;
  const wordsOf = (el: Element) => squeeze((el as HTMLElement).innerText.split("\n").find((l) => l.trim())).replace(/^by\s+/i, "");
  let around: Element | null | undefined = h1?.parentElement;
  for (let k = 0; around && k < arg.levels; k++, around = around.parentElement) {
    const lines = [...around.querySelectorAll(BYLINE)].filter((el) => shown(el) && !el.closest(AWAY) && !el.closest(arg.quoted) && !el.contains(h1!) && !inSentence(el));
    // An author's element inside another one (a link inside the byline) says the same name: the outermost only.
    const names = new Set(lines.filter((el) => !lines.some((o) => o !== el && o.contains(el))).map(wordsOf).filter(Boolean).map((w) => w.toLowerCase()));
    const first = lines.map(wordsOf).find(Boolean);
    if (first) return names.size === 1 ? { ...(title ? { title } : {}), owner: first, ownerFrom: "byline" } : title ? { title } : {};
    if (around.matches("main, article, body")) break;
  }
  return title ? { title } : {};
}

/** The end page's title and owner as the page itself gives them (itemOnPage), or nothing read. */
export async function readItem(page: Page): Promise<ItemRead> {
  return page.evaluate(itemOnPage, { away: AWAY, quoted: QUOTED_AREA, ldDepth: LD_DEPTH_MAX, ldMax: LD_ENTITIES_MAX, levels: BYLINE_LEVELS, running: RUNNING_TEXT_CHARS }).catch(() => ({}));
}

/** One item a list showed: its address, the words of its card, its time tag's date, and whether it is shown pinned. */
export interface ListItem {
  href: string;
  card: string;
  at?: string;
  /** Put first by hand (PINNED in its words, or an icon labelled "pinned"): never the latest, by the sort or by its date. */
  pinned?: true;
}

/** A list page as it was right before a press: its heading, the newest-first sort shown chosen, and its items in order. */
export interface ListRead {
  url: string;
  heading?: string;
  sort?: string;
  items: ListItem[];
  /** When it was read (ms): what "2 days ago" counts back from. */
  readAt: number;
  /** A later page of the list, not its first: its address says a page past the first, or it links to newer items. */
  later?: true;
}

/** A sort control's words that put the newest first. */
export const NEWEST_SORT = /^(?:latest|newest|most recent|recent|recently (?:added|uploaded|posted|published)|new(?:est)? first|newest to oldest|date,? newest(?: first)?|sort(?:ed)? by:? (?:latest|newest|date))$/i;
/** An address that asks for the newest first ("?sort=newest", "?order=latest"). */
const NEWEST_PARAM = /^(?:newest|latest|recent|date_desc|-date|newest_first|most_recent)$/i;
/** The most of a list's links read, in order. */
const LIST_LINKS_MAX = 60;
/** The most of an item's card read, in characters. */
const CARD_MAX_CHARS = 300;
/** The longest chosen sort control's words, in characters: past it, it is no control. */
const SORT_MAX_CHARS = 40;
/** How many levels above a link its card is widened while it holds no other link. */
const CARD_LEVELS = 4;
/** A pinned item's words: put first by hand, whatever the sort. */
const PINNED = /\b(?:pinned|featured|sticky)\b|📌/iu;
/** An icon's label saying an item is pinned. */
const PIN_LABEL = /\bpin(?:ned)?\b/i;
/** Where on a page, besides AWAY, a list's own items are not: a sidebar, a widget, a Popular, Related or Trending block. */
const SIDE_BLOCK = '[class*="sidebar" i], [id*="sidebar" i], [class~="widget" i], [class*="widget-area" i], [class*="popular" i], [class*="related" i], [class*="trending" i]';
/** Words before a date that make it the date an item was changed, never when it was put out ("Updated 2 days ago"). */
const UPDATED_WORDS = "updated|last updated|modified|last modified|edited|revised";
/** A date's own words, or the words just before it, saying it is an update's (UPDATED_WORDS, then "on" or a colon at most). */
const UPDATED_BEFORE = new RegExp(`\\b(?:${UPDATED_WORDS})\\b[\\s:]*(?:on|at)?[\\s:]*$`, "i");
/** A time tag that says it is an update's date: its words, its class or its itemprop. */
const UPDATED_TAG = new RegExp(`^\\s*(?:${UPDATED_WORDS})\\b|\\b(?:updated|modified|datemodified)\\b`, "i");
/** How many characters before a date are read for UPDATED_WORDS. */
const UPDATED_LOOKBACK = 24;
/** A link's own words that go to newer items of the list than those shown: the list shown is a later page. */
const NEWER_LINK = /^(?:[←«‹<]\s*)?(?:newer(?:\s+(?:posts|entries|articles|stories|items))?|previous(?:\s+(?:page|posts|entries))?|prev(?:ious)?\s+page)(?:\s*[→»›>])?$/i;
/** Query keys that number a list's page ("?page=2"). */
const PAGE_KEY = /^(?:page|paged|pg|page_?num(?:ber)?)$/i;

/**
 * Runs in the page: the list as it is shown, outside nav, sidebar, header and footer and any sidebar, widget, Popular,
 * Related or Trending block (SIDE_BLOCK) that doesn't hold the page's main part: each link's address with its card's
 * words (the link's own box, widened while it holds no link to another item of the list: one whose address has the
 * same shape, as shapeOf reads it; a post's category or author link doesn't stop it; nor more than one time tag; nor
 * another box like the card's own with another link in it, one more card of its set), its time tag (never one that
 * says it is an update's: UPDATED_TAG, or update words just before it) and whether it is pinned. A link inside an
 * earlier item's card keeps only itself; when its own box in that card holds a date, the card is two items', and each
 * is cut to its own box, so neither takes the other's date. Also the sort control shown chosen whose words put the newest first, unless another control
 * of its own group is chosen too (a Popular tab chosen beside a Latest one); the list's heading (a chosen tab, else the
 * first heading); and whether it links to newer items than it shows (a "Newer posts" or "Previous page" link, or a
 * rel=prev link): a later page.
 */
function listOnPage(arg: { newest: string; pinned: string; pinLabel: string; away: string; side: string; updatedTag: string; updatedBefore: string; lookback: number; newer: string; linksMax: number; cardMax: number; sortMax: number; levels: number }): Omit<ListRead, "readAt"> {
  const squeeze = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const newest = new RegExp(arg.newest, "i");
  const pinnedWords = new RegExp(arg.pinned, "iu");
  const pinLabel = new RegExp(arg.pinLabel, "i");
  const AWAY = arg.away;
  const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  // Off the list: in nav, header, footer or an aside, or in a side block that doesn't hold the page's main part (a body classed "has-sidebar" does).
  const offList = (e: Element) => {
    if (e.closest(AWAY)) return true;
    const side = e.closest(arg.side);
    return Boolean(side && !side.querySelector("main, [role=main], h1"));
  };
  const CHOSEN = '[aria-selected="true"], [aria-pressed="true"], [aria-checked="true"], [aria-current]:not([aria-current="false"]), .selected, .active, .is-active, .is-selected';
  const GROUP = "[role=tablist], [role=radiogroup], [role=listbox], [role=menu], [role=toolbar], select";
  const textOf = (e: Element) => squeeze(e instanceof HTMLOptionElement ? e.textContent : (e as HTMLElement).innerText);
  const chosen = [...document.querySelectorAll(CHOSEN)].filter((e) => shown(e) && !e.closest(AWAY));
  for (const s of document.querySelectorAll("select")) if (!s.closest(AWAY) && s.selectedOptions[0]) chosen.push(s.selectedOptions[0]);
  const pick = chosen.find((e) => textOf(e).length <= arg.sortMax && newest.test(textOf(e)));
  const group = pick ? (pick.parentElement?.closest(GROUP) ?? pick.parentElement) : undefined;
  const sort = pick && !chosen.some((e) => e !== pick && !e.contains(pick) && !pick.contains(e) && group?.contains(e) && !newest.test(textOf(e))) ? textOf(pick) : undefined;
  const tab = [...document.querySelectorAll('[role=tab][aria-selected="true"]')].filter((e) => shown(e) && !e.closest(AWAY)).map(textOf).find((t) => t && !newest.test(t));
  const head = [...document.querySelectorAll("h1, h2")].find((e) => shown(e) && !offList(e));
  const heading = tab || squeeze((head as HTMLElement | undefined)?.innerText);
  // An address's shape (shapeOf, in the page): items of one list share it; a category or an author link doesn't.
  const shapeOf = (u: string) => {
    const x = new URL(u);
    const path = x.pathname.split("/").filter(Boolean);
    return `${x.origin}|${path.slice(0, -1).join("/")}|${path.length}|${[...x.searchParams.keys()].sort().join("&")}`;
  };
  const anotherItem = (box: Element, href: string) => [...box.querySelectorAll("a[href]")].some((x) => (x as HTMLAnchorElement).href !== href && (!/^https?:/.test((x as HTMLAnchorElement).href) || shapeOf((x as HTMLAnchorElement).href) === shapeOf(href)));
  // One more card of the box's own set: a sibling of the same tag and class with a link to somewhere else in it.
  const anotherCard = (box: Element, up: Element, href: string) => {
    const key = `${box.tagName}|${box.getAttribute("class") ?? ""}`;
    return [...up.children].some((c) => c !== box && `${c.tagName}|${c.getAttribute("class") ?? ""}` === key && [...c.querySelectorAll("a[href]")].some((x) => (x as HTMLAnchorElement).href !== href));
  };
  const updatedTag = new RegExp(arg.updatedTag, "i");
  const updatedBefore = new RegExp(arg.updatedBefore, "i");
  // A time tag of an update: its own words, class or itemprop say so, or the card's words just before it do.
  const isUpdate = (t: Element, card: Element) => {
    if (updatedTag.test(`${t.textContent ?? ""} ${t.getAttribute("class") ?? ""} ${t.getAttribute("itemprop") ?? ""}`)) return true;
    const r = document.createRange();
    r.setStart(card, 0);
    r.setEndBefore(t);
    return updatedBefore.test(squeeze(r.toString()).slice(-arg.lookback));
  };
  const dateIn = (box: Element) => [...box.querySelectorAll("time[datetime]")].find((t) => !isUpdate(t, box))?.getAttribute("datetime") ?? undefined;
  // The link's own box inside a card: the widest box that holds it and not the card's other parts.
  const ownBox = (a: Element, card: Element) => {
    let own = a;
    while (own.parentElement && own.parentElement !== card) own = own.parentElement;
    return own;
  };
  const itemOf = (href: string, card: Element): ListItem => {
    const at = dateIn(card);
    const words = squeeze((card as HTMLElement).innerText);
    // A pin is a badge's own words (read alone: "Old hit" and "Featured" run together in the card's) or an icon's label.
    const parts = [card, ...card.querySelectorAll("*")];
    const pinned = parts.some((e) => pinnedWords.test(e.textContent ?? "") || pinLabel.test(`${e.getAttribute("aria-label") ?? ""} ${e.getAttribute("title") ?? ""}`));
    return { href, card: words.slice(0, arg.cardMax), ...(at ? { at } : {}), ...(pinned ? { pinned: true as const } : {}) };
  };
  const items: ListItem[] = [];
  const seen = new Set<string>();
  // Each item's card, and the item and link that took it: a link inside a card already read (a post's category link) is no card of its own.
  const cards = new Map<Element, { index: number; link: Element }>();
  for (const a of document.querySelectorAll("a[href]")) {
    if (items.length >= arg.linksMax) break;
    const href = (a as HTMLAnchorElement).href;
    if (!/^https?:/.test(href) || seen.has(href) || !shown(a) || offList(a)) continue;
    seen.add(href);
    let card: Element = a;
    for (let k = 0; k < arg.levels; k++) {
      const up = card.parentElement;
      if (!up || anotherItem(up, href) || up.querySelectorAll("time").length > 1 || (card !== a && anotherCard(card, up, href))) break;
      card = up;
    }
    const earlier = cards.get(card);
    if (earlier) {
      // A date in the link's own box is its own: the card is two items', so each is cut to its own box and keeps only
      // what is in it; one box holding both links is no one's, and each keeps only its link. Otherwise (a post's
      // category link) the link keeps only itself.
      const own = ownBox(a, card);
      if (dateIn(own)) {
        const first = own.contains(earlier.link) ? earlier.link : ownBox(earlier.link, card);
        items[earlier.index] = itemOf(items[earlier.index]!.href, first);
        cards.set(first, earlier);
        card = own.contains(earlier.link) ? a : own;
      } else card = a;
    }
    if (!cards.has(card)) cards.set(card, { index: items.length, link: a });
    items.push(itemOf(href, card));
  }
  // A later page: a shown link to newer items than these, or the page's own rel=prev link.
  const newer = new RegExp(arg.newer, "i");
  const later = Boolean(document.querySelector('link[rel~="prev" i]')) || [...document.querySelectorAll("a[href]")].some((x) => !(x.getAttribute("href") ?? "").startsWith("#") && shown(x) && !x.closest(AWAY) && ((x.getAttribute("rel") ?? "").split(/\s+/).includes("prev") || newer.test(textOf(x))));
  return { url: location.href, ...(heading ? { heading } : {}), ...(sort ? { sort } : {}), items, ...(later ? { later: true as const } : {}) };
}

/** The list as the page shows it right before a press (listOnPage), with when it was read; its sort from the address when no control says. */
export async function readList(page: Page): Promise<ListRead> {
  const readAt = Date.now();
  const arg = { newest: NEWEST_SORT.source, pinned: PINNED.source, pinLabel: PIN_LABEL.source, away: AWAY, side: SIDE_BLOCK, updatedTag: UPDATED_TAG.source, updatedBefore: UPDATED_BEFORE.source, lookback: UPDATED_LOOKBACK, newer: NEWER_LINK.source, linksMax: LIST_LINKS_MAX, cardMax: CARD_MAX_CHARS, sortMax: SORT_MAX_CHARS, levels: CARD_LEVELS };
  const read: Omit<ListRead, "readAt"> = await page.evaluate(listOnPage, arg).catch(() => ({ url: page.url(), items: [] }));
  const param = sortParam(read.url);
  return { ...read, ...(!read.sort && param ? { sort: param } : {}), ...(laterPage(read.url) ? { later: true as const } : {}), readAt };
}

/** Whether an address is a later page of a list: "?page=2" (PAGE_KEY past the first) or a "/page/2/" part. Pure. */
export function laterPage(url: string): boolean {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    const pathPage = parts.findIndex((p, i) => p.toLowerCase() === "page" && /^\d+$/.test(parts[i + 1] ?? ""));
    if (pathPage >= 0 && Number(parts[pathPage + 1]) > 1) return true;
    return [...u.searchParams].some(([k, v]) => PAGE_KEY.test(k) && /^\d+$/.test(v) && Number(v) > 1);
  } catch {
    return false;
  }
}

/** The address's own newest-first sort ("sort=newest"), as its value, or nothing. Pure. */
export function sortParam(url: string): string | undefined {
  try {
    for (const [k, v] of new URL(url).searchParams) if (/^(?:sort|order|sort_?by|order_?by)$/i.test(k) && NEWEST_PARAM.test(v)) return v;
  } catch {
    // an address that can't be read
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// The latest, proven.

/** The longest title, owner, heading or sort the words quote, in characters. */
const QUOTE_MAX_CHARS = 80;
/** Query keys that only say where a click came from: never part of which item an address is. */
const TRACKING_KEY = /^(?:utm_.*|ref|source|src)$/i;
/** An address's parts, its tracking keys left out. */
function partsOf(url: string): { path: string[]; origin: string; query: Map<string, string> } | undefined {
  try {
    const u = new URL(url);
    return { origin: u.origin, path: u.pathname.split("/").filter(Boolean), query: new Map([...u.searchParams].filter(([k]) => !TRACKING_KEY.test(k))) };
  } catch {
    return undefined;
  }
}
/** Whether a list's link is the item's page: the same path, and every key the link gives the same in the item's address. Pure. */
export function sameItem(link: string, item: string): boolean {
  const a = partsOf(link);
  const b = partsOf(item);
  return Boolean(a && b && a.origin === b.origin && a.path.join("/") === b.path.join("/") && [...a.query].every(([k, v]) => b.query.get(k) === v));
}
/** An address's shape: its path but the last part, how many parts, and its keys. Items of one list share it. Pure. */
export function shapeOf(url: string): string {
  const p = partsOf(url);
  return p ? `${p.origin}|${p.path.slice(0, -1).join("/")}|${p.path.length}|${[...p.query.keys()].sort().join("&")}` : url;
}

const SECOND_MS = 1000;
/** How long each unit of an "… ago" date is, in ms (a month and a year as their average lengths). */
const UNIT_MS: Record<string, number> = { second: SECOND_MS, minute: 60 * SECOND_MS, hour: 3600 * SECOND_MS, day: 86_400 * SECOND_MS, week: 7 * 86_400 * SECOND_MS, month: 30.44 * 86_400 * SECOND_MS, year: 365.25 * 86_400 * SECOND_MS };
const AGO = /\b(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago\b/i;

/** Whether the date at `index` of a card's words is an update's: update words just before it ("Updated 2 days ago"). Pure. */
const isUpdateDate = (card: string, index: number): boolean => UPDATED_BEFORE.test(card.slice(Math.max(0, index - UPDATED_LOOKBACK), index));

/**
 * When an item of a list is dated (ms), from its time tag, an "… ago" on its card (counted back from when the
 * list was read), or a full date on its card (a bare year is no date: it may be in a title). A date the card says is
 * an update's ("Updated 2 days ago", "Last modified 3 May 2026") is no date of the item's. Undefined when none. Pure.
 */
export function dateOf(item: ListItem, readAt: number): number | undefined {
  const tagged = item.at ? Date.parse(item.at) : Number.NaN;
  if (!Number.isNaN(tagged)) return tagged;
  const ago = [...item.card.matchAll(new RegExp(AGO.source, "gi"))].find((m) => !isUpdateDate(item.card, m.index));
  if (ago) return readAt - Number(ago[1]) * UNIT_MS[ago[2]!.toLowerCase()]!;
  const near = [...item.card.matchAll(/\b(?:just now|today|yesterday)\b/gi)].find((m) => !isUpdateDate(item.card, m.index));
  if (near) return /^yesterday$/i.test(near[0]) ? readAt - UNIT_MS.day! : readAt;
  // Made here, not at load: answer.ts and this file import each other through run.ts.
  for (const m of item.card.matchAll(new RegExp(VALUE_SOURCES.date, "giu"))) {
    if (/^\d{4}$/.test(m[0]) || isUpdateDate(item.card, m.index)) continue;
    const at = Date.parse(m[0].replace(/(\d)(?:st|nd|rd|th)\b/i, "$1"));
    if (!Number.isNaN(at)) return at;
  }
  return undefined;
}

/**
 * Whether the item at `url` is proven the latest of the list it was opened from (the last list read before a press
 * that held it): first under a newest-first sort (no item of the list dated newer), or dated newer than every other
 * item of its shape on that list, each one dated, and than every other dated item of the list. Never a pinned item
 * (by its words or an icon), and never on a later page of the list (ListRead.later): newer items are on another page.
 * What proved it, or why not, in plain words. Pure.
 */
export function latestOf(url: string, lists: readonly ListRead[]): { proven: string } | { why: string } {
  const from = [...lists].reverse().find((l) => l.items.some((i) => sameItem(i.href, url)));
  if (!from) return { why: "it wasn't opened from a list the test could read" };
  const shape = shapeOf(url);
  const peers = from.items.filter((i) => shapeOf(i.href) === shape);
  const at = peers.findIndex((i) => sameItem(i.href, url));
  const dates = peers.map((i) => dateOf(i, from.readAt));
  const mine = dates[at];
  // Every other dated item of the list counts, whatever its address's shape: a newer announcement beats the newest release.
  const others = from.items.filter((i) => !sameItem(i.href, url)).map((i) => dateOf(i, from.readAt)).filter((d) => d !== undefined);
  const newer = mine !== undefined && others.some((d) => d > mine);
  const under = from.heading ? ` under "${clip(from.heading, QUOTE_MAX_CHARS)}"` : "";
  if (from.later) return { why: `the list it was opened from${under} isn't the list's first page, so newer ones may be on another page` };
  const pinned = Boolean(peers[at]!.pinned) || PINNED.test(peers[at]!.card);
  if (from.sort && at === 0 && !pinned && !newer) return { proven: `first${under}, sorted "${clip(from.sort, QUOTE_MAX_CHARS)}"` };
  if (!pinned && peers.length > 1 && mine !== undefined && dates.every((d) => d !== undefined) && others.every((d) => d < mine)) return { proven: `the newest date of the ${peers.length} on the list it was opened from` };
  return { why: `it was ${at === 0 ? "the first one shown" : `number ${at + 1} shown`}${under}, and that list wasn't seen sorted newest first, nor do its dates show it's the newest` };
}

// ---------------------------------------------------------------------------------------------
// The Found line.

/**
 * What a find gives: the Found line, written from the page's own title, owner and address (and, asked for, how
 * "latest" was proven), or why the run can't pass on that item (NOT SURE, saying which part). The page's owner must be
 * the whole name asked ("Jane Example Fans" is not "Jane Example"). A goal that names no owner and no "latest" only
 * gains the line; nothing read gives no line. Pure.
 */
export function foundOf(ask: ItemAsk, item: ItemRead & { url: string }, lists: readonly ListRead[]): { found?: Found; unsure?: string } {
  const title = item.title ? clip(item.title, QUOTE_MAX_CHARS) : undefined;
  const owner = item.owner ? clip(item.owner, QUOTE_MAX_CHARS) : undefined;
  if (!title) return ask.owner || ask.latest ? { unsure: `the page it ended on (${item.url}) has no title, so it can't say what it found` } : {};
  const what = `"${title}"${owner ? ` by ${owner}` : ""}`;
  if (ask.owner && !owner) return { unsure: `opened ${what} (${item.url}), but the page doesn't say who it's by, so it can't show it's by ${ask.owner}` };
  if (ask.owner && owner && nameKey(item.owner!) !== nameKey(ask.owner)) return { unsure: `opened ${what}, not by ${ask.owner} (${item.url})` };
  const latest = ask.latest ? latestOf(item.url, lists) : undefined;
  if (latest && "why" in latest) return { unsure: `found ${what} (${item.url}), but can't show it's the latest: ${latest.why}` };
  const proven = latest && "proven" in latest ? latest.proven : undefined;
  const text = `Found: ${what}: ${item.url}.${proven ? ` Latest: ${proven}.` : ""}`;
  return { found: { text, title, url: item.url, ...(owner ? { owner } : {}), ...(owner && item.ownerFrom ? { ownerFrom: item.ownerFrom } : {}), ...(proven ? { latest: proven } : {}) } };
}
