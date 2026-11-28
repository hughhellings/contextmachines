/**
 * A refusal measured by machine, beside the AI judge's word, for a goal that only asks to see the
 * page refuse something ("submit a wrong code and check the page refuses it"). Three kinds count, each
 * new since the step began (never one the page already showed):
 * - the browser's own validation (an `invalid` event: a form whose submit the browser itself blocked),
 * - a line the page marks as an error: role="alert", an aria-invalid field's error text, an element
 *   whose class, id or test id says error/invalid, or text painted red,
 * - red newly painted on a canvas (a drawn screen has no text to read: red is the error colour).
 * A line that says something was done ("Saved", "Thank you") never counts, however it is marked.
 */
import { namesDone } from "./intent.ts";

export type RefusalMarks = { lines: string[]; invalid: string[]; red: number };

export const NO_MARKS: RefusalMarks = { lines: [], invalid: [], red: 0 };

/** Runs in the page (self-contained): starts noting the browser's own `invalid` events, here and in open shadow roots. */
export function watchInvalid(): void {
  const w = window as unknown as { __cmInvalid?: string[]; __cmInvalidOn?: WeakSet<object> };
  w.__cmInvalid ??= [];
  w.__cmInvalidOn ??= new WeakSet();
  const on = (root: Document | ShadowRoot) => {
    if (w.__cmInvalidOn!.has(root)) return;
    w.__cmInvalidOn!.add(root);
    root.addEventListener("invalid", (e) => {
      const t = e.target as HTMLInputElement | null;
      w.__cmInvalid!.push(String(t?.validationMessage || "invalid").slice(0, 160));
    }, true);
  };
  on(document);
  const walk = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll("*"))) {
      const sr = (el as Element).shadowRoot;
      if (sr) {
        on(sr);
        walk(sr);
      }
    }
  };
  walk(document);
}

/** Runs in the page (self-contained): the error-marked lines shown, the browser's validation messages so far, and red canvas pixels. */
export function refusalMarksOnPage(): RefusalMarks {
  const ERR = /(?:^|[^a-z])(?:error|errors|invalid|danger)(?:$|[^a-z])/i;
  const lines = new Set<string>();
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  const red = (c: string) => {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(c);
    if (!m) return false;
    const [r, g, b, a] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    return a > 0.5 && r >= 150 && g <= 90 && b <= 90 && r - Math.max(g, b) >= 90;
  };
  const text = (el: Element) => ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  const ownText = (el: Element) => Array.from(el.childNodes).some((c) => c.nodeType === 3 && (c.textContent ?? "").trim().length > 0);
  const add = (el: Element | null) => {
    if (!el || !shown(el)) return;
    const t = text(el);
    if (t.length >= 3 && t.length <= 160) lines.add(t);
  };
  const walk = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll("*"))) {
      const sr = (el as Element).shadowRoot;
      if (sr) walk(sr);
      if (el.getAttribute("aria-invalid") === "true") {
        for (const id of `${el.getAttribute("aria-errormessage") ?? ""} ${el.getAttribute("aria-describedby") ?? ""}`.split(/\s+/).filter(Boolean)) add((el.getRootNode() as Document).getElementById?.(id) ?? null);
        continue;
      }
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "input" || tag === "textarea" || tag === "select" || tag === "option" || tag === "button") continue;
      if (el.getAttribute("role") === "alert") add(el);
      else if (ownText(el) && (ERR.test(`${el.id} ${typeof el.className === "string" ? el.className : ""} ${el.getAttribute("data-testid") ?? ""}`) || red(getComputedStyle(el).color))) add(el);
    }
  };
  walk(document);
  let redPx = 0;
  for (const c of Array.from(document.querySelectorAll("canvas"))) {
    if (!shown(c) || c.width * c.height > 4_000_000) continue;
    try {
      const d = (c as HTMLCanvasElement).getContext("2d")?.getImageData(0, 0, c.width, c.height).data;
      if (!d) continue;
      for (let k = 0; k < d.length; k += 4) if (d[k + 3]! > 128 && d[k]! >= 150 && d[k + 1]! <= 90 && d[k + 2]! <= 90 && d[k]! - Math.max(d[k + 1]!, d[k + 2]!) >= 90) redPx++;
    } catch {
      // A canvas drawn from another site (tainted) or a WebGL one: nothing read.
    }
  }
  const w = window as unknown as { __cmInvalid?: string[] };
  return { lines: [...lines].slice(0, 60), invalid: [...(w.__cmInvalid ?? [])].slice(-20), red: redPx };
}

/** Red canvas pixels newly painted that count as a drawn error: at least this many, and at least twice what was there. */
export const RED_PX_MIN = 150;

/**
 * What says the page refused, measured: new since `before` (the step's start), or undefined. `typed`:
 * the test's own values (a line that is only those is the test's, not the page's). Pure.
 */
export function refusalNewlyMarked(before: RefusalMarks, after: RefusalMarks, typed: readonly string[] = []): string | undefined {
  const f = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  if (after.invalid.length > before.invalid.length) return `the browser's own validation message "${after.invalid.at(-1)}"`;
  const had = new Set(before.lines.map(f));
  const own = new Set(typed.map(f).filter(Boolean));
  const line = after.lines.find((l) => !had.has(f(l)) && !own.has(f(l)) && !namesDone(l) && /\p{L}{2,}/u.test(l));
  if (line) return `a line the page marks as an error, "${line}"`;
  if (after.red >= RED_PX_MIN && after.red >= 2 * before.red + 1) return "red newly painted on the drawn screen";
  return undefined;
}
