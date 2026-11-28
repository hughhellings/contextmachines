/**
 * Scrolling until words show, as a person does on any site: the page, or the box that scrolls (a feed,
 * a panel, a table that draws only the rows in view), a screen at a time, waiting at the end for more
 * to load. New words count, never the ones already on screen when it began (a hint that names what to
 * find is not it). Bounded by rounds and time. The functions marked "runs in the page" are sent to the
 * browser as source: self-contained, no imported values.
 */

/** How far scroll_to goes looking: rounds and time; how long it waits at an end for more to load; a smaller reach when the words already show on screen. */
export const SEEK = { rounds: 600, ms: 45_000, endWaitMs: 2_500, shownRounds: 80, shownMs: 20_000 } as const;

export interface SeekStart {
  /** A match already in the page but out of view was brought into view: nothing more to do. */
  brought: boolean;
  /** Matches already on screen when it began (they don't count as found). */
  inView: number;
  /** The first of those, in words, for the actor. */
  shownAs: string;
  /** How many boxes (the page counted) it can scroll. */
  scrollers: number;
  /**
   * The words of what still covers a match on screen at its middle (a sticky bar, a banner), after it was
   * put in the middle of its box; "" when the match on screen is covered by nothing. Absent: not measured.
   */
  covered?: string;
}

export interface SeekRound {
  found?: true;
  /** Every box it can scroll is at its end, and nothing more loaded. */
  done?: true;
  /** More loaded (a box grew) this round. */
  grew?: true;
}

export interface Seeker {
  start(): SeekStart;
  step(): Promise<SeekRound>;
  /** The new match now, brought into view (for the browser's own check of a page whose words are in shadow roots). */
  check(): boolean;
  /** Every box put back where it was. */
  restore(): void;
}

/**
 * Runs in the page, self-contained: a seeker for words. `box`: the one box to scroll (the list an
 * element is in); otherwise the page when it scrolls, then the boxes inside it, biggest first.
 */
export function makeSeeker(a: { words: string; box: Element | null; endWaitMs: number }): Seeker {
  const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const want = norm(a.words);
  // The words whole, never part of a longer word ("Save" is not in "Saved").
  const esc = want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const whole = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "u");
  const has = (s: string | null | undefined) => {
    const t = norm(s);
    return t.includes(want) && whole.test(t);
  };
  /** A box (a field, a text area) named by the words: its placeholder, aria-label or label. */
  const boxSays = (e: Element): boolean => {
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !e.hasAttribute("contenteditable") && !/^(textbox|searchbox|combobox)$/.test(e.getAttribute("role") ?? "")) return false;
    const f = e as HTMLInputElement;
    const named = [e.getAttribute("placeholder"), e.getAttribute("aria-label"), e.getAttribute("aria-placeholder"), ...[...(f.labels ?? [])].map((l) => l.textContent)];
    for (const id of (e.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean)) named.push(document.getElementById(id)?.textContent ?? "");
    return named.some(has);
  };
  const doc = document.scrollingElement ?? document.documentElement;
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD)$/;
  const visible = (e: Element) => {
    const r = e.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cv = (e as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    return cv ? cv.call(e, { visibilityProperty: true, opacityProperty: false }) : getComputedStyle(e).visibility !== "hidden";
  };
  /** The smallest elements whose words hold the words wanted, shown. */
  const matches = (): Element[] => {
    const out: Element[] = [];
    if (!want || !document.body) return out;
    const stack: Element[] = [document.body];
    while (stack.length) {
      const e = stack.pop()!;
      // Gone into wherever the letters are (a page's words run together across tags); kept only where they are whole.
      const kids = [...e.children].filter((k) => !SKIP.test(k.tagName) && norm(k.textContent).includes(want));
      if (kids.length) {
        stack.push(...kids);
        // Its own words, outside its parts ("Save" beside a "Saved" part).
        if (has([...e.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join(" "))) out.push(e);
      }
      // The words as shown (innerText): never a script's or a hidden part's.
      else if (has((e as HTMLElement).innerText ?? e.textContent)) out.push(e);
    }
    for (const b of document.querySelectorAll("input, textarea, select, [contenteditable], [role=textbox], [role=searchbox], [role=combobox]")) if (!out.includes(b) && boxSays(b)) out.push(b);
    return out.filter(visible);
  };
  /** On screen: inside the window and inside every box around it that clips. */
  const inView = (e: Element) => {
    const r = e.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    for (let x = e.parentElement; x && x !== doc && x !== document.body; x = x.parentElement) {
      if (getComputedStyle(x).overflowY === "visible") continue;
      const b = x.getBoundingClientRect();
      if (r.bottom <= b.top || r.top >= b.bottom) return false;
    }
    return true;
  };
  /** What covers an element at its middle: the words of the element on top there ("" if it has none); undefined when nothing does. */
  const coverOf = (e: Element): string | undefined => {
    const r = e.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return undefined;
    const top = document.elementFromPoint(x, y);
    if (!top || top === e || e.contains(top) || top.contains(e)) return undefined;
    return ((top as HTMLElement).innerText ?? top.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  };
  const scrolls = (x: Element) => /(auto|scroll|overlay)/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 4;
  const boxes = (): Element[] => {
    if (a.box) return [a.box];
    const list: { x: Element; area: number }[] = [];
    for (const x of document.querySelectorAll("body *")) {
      if (!scrolls(x)) continue;
      const r = x.getBoundingClientRect();
      const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
      const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
      if (w > 20 && h > 20) list.push({ x, area: w * h });
    }
    list.sort((p, q) => q.area - p.area);
    return [...(doc.scrollHeight > innerHeight + 4 ? [doc] : []), ...list.slice(0, 8).map((p) => p.x)];
  };
  const list = boxes();
  const was = list.map((x) => x.scrollTop);
  const all = matches();
  // Only the matches on screen when it began are set aside (a hint that names what to find): one
  // further down a box, out of view, was never seen, and is what a person scrolls to.
  const base = new Set(all.filter(inView));
  let at = 0;
  const fresh = () => matches().filter((e) => !base.has(e));
  const bring = (): boolean => {
    const f = fresh()[0];
    if (!f) return false;
    f.scrollIntoView({ block: "center", inline: "nearest" });
    return true;
  };
  const frames = () => new Promise<void>((done) => {
    let n = 0;
    const t = setTimeout(done, 80);
    const tick = () => (++n >= 2 ? (clearTimeout(t), done()) : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  });
  const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  return {
    start() {
      const shown = [...base];
      const away = all.find((e) => !inView(e));
      if (away && !shown.length) {
        away.scrollIntoView({ block: "center", inline: "nearest" });
        return { brought: true, inView: 0, shownAs: "", scrollers: list.length };
      }
      // A match on screen that something else covers at its middle (a sticky footer or header, a bar):
      // put in the middle of its box, as a person scrolls it clear; what still covers it is said.
      const hidden = shown.find((e) => coverOf(e) !== undefined);
      if (hidden) {
        hidden.scrollIntoView({ block: "center", inline: "nearest" });
        const still = coverOf(hidden);
        if (still === undefined) return { brought: true, inView: 0, shownAs: "", scrollers: list.length };
        return { brought: false, inView: shown.length, shownAs: (hidden.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80), scrollers: list.length, covered: still };
      }
      return { brought: false, inView: shown.length, shownAs: (shown[0]?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80), scrollers: list.length, covered: "" };
    },
    async step() {
      if (bring()) return { found: true };
      while (at < list.length) {
        const x = list[at]!;
        const h = x === doc ? innerHeight : x.clientHeight;
        const top = x.scrollTop;
        const height = x.scrollHeight;
        // A screen at a time, a little kept: a list that draws only the rows in view skips none.
        x.scrollBy({ top: Math.max(40, h - Math.min(48, h * 0.15)), behavior: "instant" as ScrollBehavior });
        await frames();
        if (bring()) return { found: true };
        if (Math.abs(x.scrollTop - top) >= 1) return x.scrollHeight > height ? { grew: true } : {};
        // At its end: more may load (an endless feed). Waited for, then the next box.
        const until = performance.now() + a.endWaitMs;
        while (performance.now() < until) {
          await sleep(100);
          if (bring()) return { found: true };
          if (x.scrollHeight > height) return { grew: true };
        }
        at++;
      }
      return { done: true };
    },
    check: bring,
    restore() {
      list.forEach((x, i) => {
        x.scrollTop = was[i] ?? x.scrollTop;
      });
    },
  };
}

/**
 * Runs in the page, self-contained: a scroll with no box named, when the page itself can't move that
 * way (an app whose body doesn't scroll, or the page already at its end): the biggest box on screen
 * that can, scrolled by most of its height. "page": the page can move, scroll it as ever; "none": nothing can.
 */
export function scrollInsteadOfPage(dir: number): "page" | "box" | "none" {
  const doc = document.scrollingElement ?? document.documentElement;
  const left = (x: Element, h: number) => (dir > 0 ? x.scrollHeight - h - x.scrollTop : x.scrollTop);
  const room = (x: Element, h: number) => left(x, h) > 2;
  const pageLeft = doc.scrollHeight > innerHeight + 4 ? left(doc, innerHeight) : 0;
  // A page that moves only a little (a header's few pixels) around a box that fills most of the screen: the box.
  if (pageLeft > Math.max(2, innerHeight * 0.25)) return "page";
  let best: Element | null = null;
  let area = 0;
  for (const x of document.querySelectorAll("body *")) {
    if (!/(auto|scroll|overlay)/.test(getComputedStyle(x).overflowY) || x.scrollHeight <= x.clientHeight + 4 || !room(x, x.clientHeight)) continue;
    const r = x.getBoundingClientRect();
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    if (w > 20 && h > 20 && w * h > area) {
      area = w * h;
      best = x;
    }
  }
  if (pageLeft > 2 && (!best || area < innerWidth * innerHeight * 0.4)) return "page";
  if (!best) return "none";
  best.scrollBy({ top: dir * Math.max(40, best.clientHeight * 0.8), behavior: "instant" as ScrollBehavior });
  return "box";
}

/**
 * Our own: runs in the page, self-contained. Where to hold the pointer for the page's wheel:
 * the wheel scrolls what is under the pointer, which may be an open drawer or a panel left there by the
 * last click. A point over the page itself: in nothing that scrolls on its own, nothing fixed or sticky
 * (a drawer, a bar) and no dialog, the screen's middle first. Null when there is none.
 */
export function wheelSpot(): { x: number; y: number } | null {
  const doc = document.scrollingElement ?? document.documentElement;
  const own = (e: Element | null): boolean => {
    for (let x = e; x && x !== doc && x !== document.body; x = x.parentElement) {
      const s = getComputedStyle(x);
      if (s.position === "fixed" || s.position === "sticky" || x.tagName === "DIALOG" || /^(dialog|alertdialog)$/.test(x.getAttribute("role") ?? "")) return false;
      if (/(auto|scroll|overlay)/.test(s.overflowY) && x.scrollHeight > x.clientHeight + 4) return false;
    }
    return true;
  };
  const spots: [number, number][] = [[0.5, 0.5]];
  for (const fy of [0.3, 0.5, 0.7, 0.15, 0.85]) for (const fx of [0.5, 0.3, 0.7, 0.15, 0.85]) spots.push([fx, fy]);
  for (const [fx, fy] of spots) {
    const x = Math.round(innerWidth * fx);
    const y = Math.round(innerHeight * fy);
    const e = document.elementFromPoint(x, y);
    if (e && own(e)) return { x, y };
  }
  return null;
}

/** Words as a pattern that finds them only whole ("Save", never inside "Saved"), case aside. */
export function wholeWords(words: string): RegExp {
  const esc = words.replace(/\s+/g, " ").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "iu");
}
