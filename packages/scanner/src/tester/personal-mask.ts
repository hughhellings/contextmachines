/**
 * Personal data is painted over in a guide's photos and swapped for placeholders in its words, on
 * top of maskshot's secure fields. By default that is:
 * - email addresses
 * - phone numbers (grouped like a phone, or with a + or an area code in brackets; never a price, a
 *   date, a version or a big number with spaces)
 * - the signed-in user's name (`names`: the whole name, and each capitalised part of it)
 * - avatar images (by their class, alt, address or test id, or an alt holding the user's name)
 * `more` (the stronger mode) also covers every image, every filled field and every number of six or
 * more digits.
 *
 * Words split across text nodes (`jane<wbr>@acme.com`, `<span>+44</span> <span>7700 900123</span>`) are
 * read joined in each small block too, and that block's box is covered. This is a limit: only a block whose
 * own words are 500 characters or fewer (BLOCK_CAP) is read joined. In a longer block, an email or phone
 * split across its nodes is not found, and is not covered.
 *
 * The page's own nodes are never changed. maskPersonal draws dark boxes over what it found in a
 * top-layer box of its own (above any open dialog), in every frame, and takes them away on `undo`.
 * The boxes are for a viewport photo taken straight after. It fails closed: when the page can't be
 * read, is too big to read whole, or changed before the photo (`covers`), the caller is told and
 * keeps no photo.
 */
import type { Frame, JSHandle, Locator, Page, PageScreenshotOptions } from "playwright";
import { MASK_COLOR, maskOptions, type SecretFields } from "./maskshot.ts";

export interface PersonalOptions {
  /** The signed-in user's name, and any other name the run knows them by ("Jane Doe", "jdoe"). */
  names?: readonly string[];
  /** The stronger mode: also every image, every filled field and every long number. */
  more?: boolean;
}

export type PersonalKind = "email" | "phone" | "name" | "number";

/** One piece of personal data in some words: where it is and what kind. */
export interface Found {
  kind: PersonalKind;
  start: number;
  end: number;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}/g;
/** logo@2x.png: a file name, not an email. */
const FILE_END = /\.(?:png|jpe?g|svg|gif|webp|pdf)$/i;
/** Digits in groups, with a + or an area code in brackets maybe. Never the middle of a number, a price or a time. */
const PHONE = /(?<![\w.,$£€¥#/:+-])(?:\+ ?)?(?:\(\d{1,5}\) ?)?\d+(?:[ . -](?:\(\d{1,5}\) ?)?\d+)*(?![\w%/:]|[.,]\d)/g;
/** 2026-12-01, 01.12.2026: a date, not a phone. */
const DATE = /^\d{4}[-.]\d{1,2}[-.]\d{1,2}$|^\d{1,2}[-.]\d{1,2}[-.]\d{2,4}$/;
/** An account number, an order number (the stronger mode only). */
const LONG_NUMBER = /(?<!\d)\d{6,}(?!\d)/g;
/** What an avatar's class, alt, address or test id says. */
const AVATAR = /avatar|gravatar|headshot|\bpfp\b|(?:profile|user|account)[-_ ]?(?:pic|photo|image|img|picture)/;
/** A first look in the page for elements that may be an avatar drawn as a background. */
const AVATAR_HINT = "avatar|profile|user|account|photo|pic|gravatar|headshot";
/** An avatar drawn by a container (initials, a background) is small; a bigger box is left to `more`. */
const AVATAR_MAX = 240;
/** More nodes than this and the page isn't read whole, so no photo. */
const NODE_CAP = 20_000;
/** A block whose own words are this long or shorter is read joined too (an email or phone split across its nodes). */
const BLOCK_CAP = 500;

/** A phone number by its shape: 7 to 15 digits, grouped like a phone. */
export function isPhone(words: string): boolean {
  const digits = words.replace(/\D/g, "").length;
  if (digits < 7 || digits > 15) return false;
  const plus = words.startsWith("+");
  const brackets = words.includes("(");
  const groups = words.replace(/^\+/, "").replace(/[()]/g, " ").trim().split(/[ . -]+/);
  if (groups.length === 1) return plus && digits >= 8;
  if (DATE.test(words)) return false;
  if (!plus && !brackets) {
    // 1 2 3 4 5 6 7, 192.168.1.1: a one-digit group after the first is a list or an address.
    if (groups.slice(1).some((g) => g.length < 2)) return false;
    // 1 000 000, 123.456.789: thousands.
    if (groups[0]!.length <= 3 && groups.slice(1).every((g) => g.length === 3)) return false;
  }
  return plus || brackets || groups.length >= 3 || digits >= 10;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EDGE = ["(?<![\\p{L}\\p{N}])", "(?![\\p{L}\\p{N}])"] as const;

/** The user's names as matchers: each whole name in any case, and each capitalised part as written or in capitals. */
function nameMatchers(names: readonly string[] = []): RegExp[] {
  const whole = [...new Set(names.map((n) => n.trim().replace(/\s+/g, " ")).filter((n) => n.length >= 2))];
  const parts = [...new Set(whole.flatMap((n) => n.split(" ")).filter((p) => p.length >= 2 && /^\p{Lu}/u.test(p)))];
  const out: RegExp[] = [];
  const longestFirst = (a: string, b: string) => b.length - a.length;
  if (whole.length) out.push(new RegExp(`${EDGE[0]}(?:${whole.sort(longestFirst).map(escape).join("|")})${EDGE[1]}`, "giu"));
  if (parts.length) out.push(new RegExp(`${EDGE[0]}(?:${parts.flatMap((p) => [p, p.toUpperCase()]).sort(longestFirst).map(escape).join("|")})${EDGE[1]}`, "gu"));
  return out;
}

/** Lower-case words a text must hold to be worth reading for a name (the page's first look). */
function nameNeedles(names: readonly string[] = []): string[] {
  return [...new Set(names.flatMap((n) => n.trim().split(/\s+/)).filter((p) => p.length >= 2).map((p) => p.toLowerCase()))];
}

/** Every piece of personal data in some words, in order, none overlapping (an email before a phone before a name). */
export function findPersonal(words: string, opts: PersonalOptions = {}): Found[] {
  const found: Found[] = [];
  const take = (kind: PersonalKind, re: RegExp, keep: (m: string) => boolean = () => true) => {
    for (const m of words.matchAll(re)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (m[0] && keep(m[0]) && !found.some((f) => start < f.end && end > f.start)) found.push({ kind, start, end });
    }
  };
  take("email", EMAIL, (m) => !FILE_END.test(m));
  take("phone", PHONE, isPhone);
  for (const re of nameMatchers(opts.names)) take("name", re);
  if (opts.more) take("number", LONG_NUMBER);
  return found.sort((a, b) => a.start - b.start);
}

/** Some words with each piece of personal data swapped for its placeholder: "Invite {email}", "Call {phone}". */
export function scrubText(words: string, opts: PersonalOptions = {}): string {
  let out = "";
  let at = 0;
  for (const f of findPersonal(words, opts)) {
    out += `${words.slice(at, f.start)}{${f.kind}}`;
    at = f.end;
  }
  return out + words.slice(at);
}

/** What the page's first look hands back: some words, a field's value, or an image. */
type Seen =
  | { kind: "text"; text: string }
  /** A small block's own text nodes joined (`parts`: each node's length, in order): data split across them. */
  | { kind: "block"; text: string; parts: number[] }
  | { kind: "field"; text: string }
  | { kind: "image"; hint: string; tag: string; width: number; height: number };

/** What to cover: an item by its place in the first look, and for words the ranges in them. */
interface Pick {
  i: number;
  ranges?: [number, number][];
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether an image is personal: an avatar by what it says, or one whose words hold the user's name. */
function isAvatar(seen: Extract<Seen, { kind: "image" }>, opts: PersonalOptions): boolean {
  if (opts.more) return true;
  const small = seen.width <= AVATAR_MAX && seen.height <= AVATAR_MAX;
  const media = /^(?:IMG|VIDEO|CANVAS|SVG|IMAGE)$/i.test(seen.tag);
  const says = AVATAR.test(seen.hint) || nameMatchers(opts.names).some((re) => new RegExp(re.source, "iu").test(seen.hint));
  return says && (media || small);
}

/** What to cover, from the first look. */
function picksOf(seen: readonly Seen[], opts: PersonalOptions): Pick[] {
  const out: Pick[] = [];
  seen.forEach((s, i) => {
    if (s.kind === "image") {
      if (isAvatar(s, opts)) out.push({ i });
    } else if (s.kind === "field") {
      if (opts.more || findPersonal(s.text, opts).length) out.push({ i });
    } else if (s.kind === "block") {
      if (splitPersonal(s.text, s.parts, opts)) out.push({ i });
    } else {
      const found = findPersonal(s.text, opts);
      if (found.length) out.push({ i, ranges: found.map((f) => [f.start, f.end]) });
    }
  });
  return out;
}

/**
 * Personal data in a block's joined words that no one of its text nodes holds whole ("jane" + "@acme.com",
 * "+44" + " " + "7700 900123"): each node's own ranges cover the rest, so the block's box covers this.
 */
function splitPersonal(text: string, parts: readonly number[], opts: PersonalOptions): boolean {
  const starts: number[] = [];
  let at = 0;
  for (const n of parts) {
    starts.push(at);
    at += n;
  }
  return findPersonal(text, opts).some((f) => {
    let k = 0;
    while (k + 1 < starts.length && starts[k + 1]! <= f.start) k++;
    const s = starts[k]!;
    if (f.end > s + parts[k]!) return true;
    return !findPersonal(text.slice(s, s + parts[k]!), opts).some((g) => g.start <= f.start - s && g.end >= f.end - s);
  });
}

/** The first look, in the page: text nodes worth reading, filled fields, and images. Open shadow roots too. */
function look(arg: { needles: string[]; more: boolean; hint: string; cap: number; blockCap: number }) {
  const nodes: Node[] = [];
  const seen: unknown[] = [];
  let over = false;
  const hintRe = new RegExp(arg.hint, "i");
  const worth = (s: string) => /[@\d]/.test(s) || arg.needles.some((n) => s.toLowerCase().includes(n));
  const push = (node: Node, item: unknown) => {
    if (nodes.length >= arg.cap) over = true;
    else {
      nodes.push(node);
      seen.push(item);
    }
  };
  const hintOf = (el: Element) =>
    [el.getAttribute("class"), el.id, el.getAttribute("alt"), (el.getAttribute("src") ?? "").split("?")[0], el.getAttribute("data-testid"), el.getAttribute("aria-label"), el.getAttribute("title"), el.parentElement?.getAttribute("class"), el.parentElement?.parentElement?.getAttribute("class")]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .slice(0, 600);
  const image = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) push(el, { kind: "image", hint: hintOf(el), tag: el.tagName, width: r.width, height: r.height });
  };
  // Each text node's nearest block (an inline element, inline-block included, is part of its block's line): the
  // block's own words are read joined too, for an email or phone split across nodes (<wbr>, a <span> each).
  const blockish = new Map<Element, boolean>();
  const isBlock = (el: Element) => {
    let b = blockish.get(el);
    if (b === undefined) blockish.set(el, (b = !/^(?:inline|contents)/.test(getComputedStyle(el).display)));
    return b;
  };
  const blocks = new Map<Element, Text[]>();
  const blockOf = (t: Text) => {
    let el = t.parentElement!;
    while (!isBlock(el) && el.parentElement) el = el.parentElement;
    return el;
  };
  const walk = (root: Node) => {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        const parent = n.parentElement?.tagName ?? "";
        if (/^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|OPTION|TITLE)$/.test(parent)) continue;
        if (worth((n as Text).data)) push(n, { kind: "text", text: (n as Text).data });
        if (n.parentElement) {
          const block = blockOf(n as Text);
          const own = blocks.get(block);
          if (own) own.push(n as Text);
          else blocks.set(block, [n as Text]);
        }
        continue;
      }
      const el = n as Element;
      if (el.shadowRoot) walk(el.shadowRoot);
      const tag = el.tagName.toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA") {
        const type = ((el as HTMLInputElement).type || "").toLowerCase();
        const value = (el as HTMLInputElement).value;
        if (value && !/^(?:hidden|password|checkbox|radio|submit|button|reset|image|file|range|color)$/.test(type) && (arg.more || worth(value))) push(el, { kind: "field", text: value });
      } else if (tag === "SELECT") {
        const text = (el as HTMLSelectElement).selectedOptions[0]?.text ?? "";
        if (text && (arg.more || worth(text))) push(el, { kind: "field", text });
      } else if (/^(?:IMG|VIDEO|CANVAS)$/.test(tag) || (tag === "SVG" && el.querySelector("image"))) image(el);
      else if (arg.more || hintRe.test(hintOf(el))) {
        const bg = getComputedStyle(el).backgroundImage;
        if (/url\(/.test(bg) || /avatar/i.test(hintOf(el))) image(el);
      }
    }
  };
  walk(document.documentElement);
  // A limit: a block over blockCap characters isn't read joined, so data split across its nodes isn't found.
  for (const [block, texts] of blocks) {
    if (texts.length < 2) continue;
    const text = texts.map((t) => t.data).join("");
    if (text.length <= arg.blockCap && worth(text)) push(block, { kind: "block", text, parts: texts.map((t) => t.data.length) });
  }
  return { nodes, seen, over };
}

/**
 * Where the picks are on screen (the frame's viewport), and with `color` the boxes drawn over them in a
 * top-layer box of our own. Throws when a node changed since the first look.
 */
function cover(state: { nodes: Node[] }, arg: { picks: { i: number; ranges?: [number, number][] }[]; color?: string }) {
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (const p of arg.picks) {
    const node = state.nodes[p.i]!;
    const rects: DOMRect[] = [];
    if (p.ranges) {
      for (const [s, e] of p.ranges) {
        const r = document.createRange();
        r.setStart(node, s);
        r.setEnd(node, e);
        rects.push(...Array.from(r.getClientRects()));
      }
    } else rects.push((node as Element).getBoundingClientRect());
    for (const r of rects) if (r.width > 0 && r.height > 0) boxes.push({ x: r.left - 1, y: r.top - 1, width: r.width + 2, height: r.height + 2 });
  }
  if (!arg.color) return boxes;
  const layer = document.createElement("div");
  layer.setAttribute("data-ctx-personal-layer", "");
  const plain = "margin:0!important;padding:0!important;border:0!important;pointer-events:none!important;box-sizing:border-box!important;";
  layer.style.cssText = `${plain}position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;background:transparent!important;overflow:visible!important;z-index:2147483647!important;display:block!important;opacity:1!important;`;
  for (const b of boxes) {
    const box = document.createElement("div");
    box.setAttribute("data-ctx-personal", "");
    box.style.cssText = `${plain}position:absolute!important;left:${b.x}px!important;top:${b.y}px!important;width:${b.width}px!important;height:${b.height}px!important;background:${arg.color}!important;display:block!important;opacity:1!important;`;
    layer.appendChild(box);
  }
  // The top layer sits above any open dialog; where there is none, the highest z-index will do.
  layer.setAttribute("popover", "manual");
  document.documentElement.appendChild(layer);
  try {
    layer.showPopover();
  } catch {
    layer.removeAttribute("popover");
  }
  return boxes;
}

/** Takes our boxes away again. */
function uncover() {
  for (const layer of Array.from(document.querySelectorAll("[data-ctx-personal-layer]"))) layer.remove();
}

/** How many of our boxes are still in the page. */
function drawn() {
  return document.querySelectorAll("[data-ctx-personal-layer] > [data-ctx-personal]").length;
}

export type PersonalMask =
  | {
      ok: true;
      /** How many boxes were drawn, over every frame. */
      count: number;
      /** Our boxes, for a screenshot's `mask` (they are already painted, so this is belt and braces). */
      locators: Locator[];
      /** Whether the boxes still cover everything personal on the page: false when it changed since. */
      covers(): Promise<boolean>;
      /** Takes the boxes away. Never throws. */
      undo(): Promise<void>;
    }
  | { ok: false; reason: string };

const said = (error: unknown) => (error instanceof Error ? error.message : String(error)).split("\n")[0]!;

/** One frame's first look and its picks. */
async function lookIn(frame: Frame, opts: PersonalOptions): Promise<{ handle: JSHandle<{ nodes: Node[]; over: boolean }>; picks: Pick[] }> {
  const handle = (await frame.evaluateHandle(look, { needles: nameNeedles(opts.names), more: !!opts.more, hint: AVATAR_HINT, cap: NODE_CAP, blockCap: BLOCK_CAP })) as JSHandle<{ nodes: Node[]; seen: Seen[]; over: boolean }>;
  const { seen, over } = await handle.evaluate((s) => ({ seen: s.seen, over: s.over }));
  if (over) {
    await handle.dispose();
    throw new Error("the page is too big to read whole");
  }
  return { handle, picks: picksOf(seen, opts) };
}

const inside = (a: Box, b: Box) => a.x >= b.x - 1.5 && a.y >= b.y - 1.5 && a.x + a.width <= b.x + b.width + 1.5 && a.y + a.height <= b.y + b.height + 1.5;

/**
 * Covers the page's personal data (and its frames') for the next photo. Use straight before a viewport
 * photo, check `covers()` after it, then `undo()`. `{ ok: false }` means no photo should be kept.
 */
export async function maskPersonal(page: Page, opts: PersonalOptions = {}): Promise<PersonalMask> {
  const frames = page.frames();
  const undo = async () => {
    await Promise.all(frames.map((f) => f.evaluate(uncover).catch(() => {})));
  };
  try {
    if (page.isClosed()) throw new Error("the page is closed");
    const drawnBoxes: { frame: Frame; boxes: Box[] }[] = [];
    let count = 0;
    for (const frame of frames) {
      const { handle, picks } = await lookIn(frame, opts);
      try {
        const boxes = picks.length ? await handle.evaluate(cover, { picks, color: MASK_COLOR }) : [];
        drawnBoxes.push({ frame, boxes });
        count += boxes.length;
      } finally {
        await handle.dispose().catch(() => {});
      }
    }
    const covers = async () => {
      try {
        for (const { frame, boxes } of drawnBoxes) {
          if ((await frame.evaluate(drawn)) !== boxes.length) return false;
          const { handle, picks } = await lookIn(frame, opts);
          const now = await (picks.length ? handle.evaluate(cover, { picks }) : Promise.resolve([])).finally(() => handle.dispose().catch(() => {}));
          if (!now.every((b) => boxes.some((d) => inside(b, d)))) return false;
        }
        return page.frames().every((f) => frames.includes(f));
      } catch {
        return false;
      }
    };
    return { ok: true, count, locators: frames.map((f) => f.locator("[data-ctx-personal]")), covers, undo };
  } catch (error) {
    await undo();
    return { ok: false, reason: `personal data couldn't be masked: ${said(error)}` };
  }
}

/**
 * A viewport photo with secure fields and personal data painted over, or why there is none. No file is
 * written here: the caller saves the image only when `ok`.
 */
export async function personalScreenshot(
  page: Page,
  opts: PersonalOptions,
  shot: Omit<PageScreenshotOptions, "path" | "fullPage"> = {},
  fields?: SecretFields,
): Promise<{ ok: true; image: Buffer } | { ok: false; reason: string }> {
  const mask = await maskPersonal(page, opts);
  if (!mask.ok) return mask;
  try {
    const image = await page.screenshot({ ...shot, ...maskOptions(page, fields, mask.locators) });
    if (!(await mask.covers())) return { ok: false, reason: "the page changed while its photo was taken" };
    return { ok: true, image };
  } catch (error) {
    return { ok: false, reason: `no photo: ${said(error)}` };
  } finally {
    await mask.undo();
  }
}
