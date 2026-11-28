/**
 * The parts of a drag that run in the page (each self-contained, for `evaluate`), as
 * Playwright practice does a hard move: a point of the thing and of where it goes that the pointer
 * really reaches (not covered, on screen), a fingerprint of the page to tell whether the drop did
 * anything, and, only when a real pointer drag of an HTML5 draggable changed nothing, the browser's
 * own drag events (dragstart, dragenter, dragover, drop, dragend) carrying one DataTransfer, dropped
 * only where the page takes it (its dragover cancelled), as a browser does.
 */

/** Where in an element's box the pointer reaches it: fractions of its box. */
export type Reach = { fx: number; fy: number } | { covered: string } | { offscreen: true } | { hidden: true };

/**
 * Runs in the page: a point of the element's box (as fractions of it, the middle first) where what the
 * pointer hits is the element, something inside it, or a box that holds it; else what covers it, or
 * that it is off screen. Self-contained.
 */
export function reachOf(e: Element): Reach {
  const r = e.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return { hidden: true };
  const fr = [0.5, 0.3, 0.7, 0.12, 0.88];
  let cover: Element | null = null;
  let seen = false;
  for (const fy of fr) {
    for (const fx of fr) {
      const x = r.left + r.width * fx;
      const y = r.top + r.height * fy;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      seen = true;
      const hit = document.elementFromPoint(x, y);
      if (!hit) continue;
      // Its own (or a child), or the box it sits in (a label drawn with no pointer events): the pointer reaches it.
      if (hit === e || e.contains(hit) || hit.contains(e)) return { fx, fy };
      cover ??= hit;
    }
  }
  if (!seen) return { offscreen: true };
  const c = cover as Element | null;
  const name = c ? (c.getAttribute("aria-label") || (c as HTMLElement).innerText || c.getAttribute("title") || c.tagName.toLowerCase()).replace(/\s+/g, " ").trim().slice(0, 60) : "";
  return { covered: name };
}

/** Runs in the page: what the page shows, as a fingerprint (its words, and how many elements). Self-contained. */
export function pageMark(): string {
  const text = document.body?.innerText ?? "";
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${document.getElementsByTagName("*").length}:${text.length}:${h}`;
}

/** Runs in the page: whether the element is an HTML5 draggable (itself or the box it is in). Self-contained. */
export function html5Draggable(e: Element): boolean {
  const d = e.closest("[draggable]") as HTMLElement | null;
  return Boolean(d && d.draggable && d.getAttribute("draggable") !== "false");
}

/**
 * Runs in the page (on the thing dragged): the browser's drag events, one DataTransfer for all, onto
 * what is at that point of `to`. The drop comes only when the page took the dragover (cancelled it), as
 * in a browser; otherwise a dragleave. Whether it was dropped. Self-contained.
 */
export function html5Drop(src: Element, a: { to: Element; fx: number; fy: number }): boolean {
  const drag = (src.closest("[draggable]") as Element | null) ?? src;
  const s = drag.getBoundingClientRect();
  const r = a.to.getBoundingClientRect();
  const x = r.left + r.width * a.fx;
  const y = r.top + r.height * a.fy;
  const hit = document.elementFromPoint(x, y);
  const onto = hit && (hit === a.to || a.to.contains(hit)) ? hit : a.to;
  const dt = new DataTransfer();
  const at = (cx: number, cy: number): DragEventInit => ({ bubbles: true, cancelable: true, composed: true, dataTransfer: dt, clientX: cx, clientY: cy });
  const sx = s.left + s.width / 2;
  const sy = s.top + s.height / 2;
  if (!drag.dispatchEvent(new DragEvent("dragstart", at(sx, sy)))) return false;
  drag.dispatchEvent(new DragEvent("drag", at(sx, sy)));
  onto.dispatchEvent(new DragEvent("dragenter", at(x, y)));
  const took = !onto.dispatchEvent(new DragEvent("dragover", at(x, y)));
  if (took) onto.dispatchEvent(new DragEvent("drop", at(x, y)));
  else onto.dispatchEvent(new DragEvent("dragleave", at(x, y)));
  drag.dispatchEvent(new DragEvent("dragend", at(x, y)));
  return took;
}

/**
 * Runs in the page: the box a drop lands in, from where it goes: that element or the nearest one that
 * holds it and is a box of some size (a column, a zone), marked with `mark` so its words can be read
 * after the drop. Self-contained.
 */
export function markDropBox(e: Element, mark: string): void {
  for (let x: Element | null = e; x && x !== e.ownerDocument.body; x = x.parentElement) {
    const r = x.getBoundingClientRect();
    if (r.width >= 60 && r.height >= 40) {
      x.setAttribute("data-cm-dropbox", mark);
      return;
    }
  }
  e.setAttribute("data-cm-dropbox", mark);
}

/**
 * Runs in the page: the one visible element (the outermost, when they nest) that names itself by these
 * words in its own attributes (aria-label, title, id, a test id, name, or a class), the case, spaces and
 * dashes aside ("drop zone" is a `dropzone` box): marked with `mark`. How many were found. Self-contained.
 */
export function markNamedBy(a: { words: string; mark: string }): number {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const want = norm(a.words);
  if (want.length < 3) return 0;
  const hits: Element[] = [];
  for (const e of Array.from(document.querySelectorAll("body *"))) {
    const cls = typeof (e as HTMLElement).className === "string" ? (e as HTMLElement).className.split(/\s+/) : [];
    const own = [e.getAttribute("aria-label"), e.getAttribute("title"), e.id, e.getAttribute("data-testid"), e.getAttribute("data-test"), e.getAttribute("data-test-id"), e.getAttribute("name"), ...cls];
    if (!own.some((v) => v && norm(v) === want)) continue;
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    if (r.width < 2 || r.height < 2 || st.visibility === "hidden" || st.display === "none") continue;
    hits.push(e);
  }
  const outer = hits.filter((e) => !hits.some((o) => o !== e && o.contains(e)));
  if (outer.length === 1) outer[0]!.setAttribute("data-cm-named", a.mark);
  return outer.length;
}

/** The words of a drop's box as said to the actor after it ("where it was dropped now reads: …"). */
export function dropSaid(changed: boolean, how: "pointer" | "events", boxWords: string | undefined, mask: (s: string) => string = (s) => s): string {
  if (!changed) return "nothing on the page changed: it wasn't taken there (the drop place may be another box: give its number, or its own words)";
  const words = (boxWords ?? "").replace(/\s+/g, " ").trim();
  const by = how === "events" ? "dropped by the browser's drag events (a pointer drag changed nothing)" : "the page changed";
  return words ? `${by}; where it was dropped now reads: "${mask(words).slice(0, 120)}"` : by;
}

/**
 * Whether a drop is measured to have landed: the dragged thing's own words (at least 3 letters or
 * digits) show in the box it was dropped in after, and didn't before. Never from the AI's words.
 */
export function landedIn(thing: string, boxBefore: string | undefined, boxAfter: string | undefined): boolean {
  const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const t = fold(thing);
  if (t.replace(/[^\p{L}\p{N}]/gu, "").length < 3 || boxBefore === undefined || boxAfter === undefined) return false;
  return fold(boxAfter).includes(t) && !fold(boxBefore).includes(t);
}
