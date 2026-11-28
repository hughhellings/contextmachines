/**
 * Selecting words inside a field or an editor, as a person does before pressing Bold, Link or Delete:
 * a double-click on one word, or a drag across several. Playwright's practice is the same (dblclick on
 * the word, or a selection range set in the page): the word's box is measured in the page, a real
 * double-click lands on it, and when the browser's selection isn't exactly those words (a word with
 * its trailing space, a drag across nodes) the range is set to them. Nothing is typed or pressed.
 */
import type { Locator } from "playwright";

/** Where the words are, in CSS pixels of the viewport, and whether they were found. */
interface Found {
  found: boolean;
  x?: number;
  y?: number;
  /** One word (a double-click selects it); else a range is set. */
  oneWord?: boolean;
}

/** In the page: the words' first place inside the element, by its text nodes (whitespace collapsed, case ignored when no exact match). */
function locate(e: Element, words: string): Found {
  const want = words.replace(/\s+/g, " ").trim();
  if (!want) return { found: false };
  const field = e as HTMLInputElement | HTMLTextAreaElement;
  if (e.tagName === "INPUT" || e.tagName === "TEXTAREA") {
    const value = String(field.value ?? "");
    const at = value.indexOf(want) >= 0 ? value.indexOf(want) : value.toLowerCase().indexOf(want.toLowerCase());
    if (at < 0) return { found: false };
    (e as HTMLElement).focus();
    field.setSelectionRange(at, at + want.length);
    return { found: true };
  }
  const nodes: Text[] = [];
  const walker = e.ownerDocument.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  // The text as one string, each character mapped to its node and offset; runs of whitespace as one space.
  let text = "";
  const map: { node: Text; offset: number }[] = [];
  for (const node of nodes) {
    const s = node.data;
    for (let i = 0; i < s.length; i++) {
      const ch = /\s/.test(s[i]!) ? " " : s[i]!;
      if (ch === " " && text.endsWith(" ")) continue;
      text += ch;
      map.push({ node, offset: i });
    }
  }
  let at = text.indexOf(want);
  if (at < 0) at = text.toLowerCase().indexOf(want.toLowerCase());
  if (at < 0) return { found: false };
  const start = map[at]!;
  const end = map[at + want.length - 1]!;
  const range = e.ownerDocument.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  const box = range.getClientRects()[0] ?? range.getBoundingClientRect();
  return { found: true, x: box.left + box.width / 2, y: box.top + box.height / 2, oneWord: !/\s/.test(want) };
}

/** In the page: what is selected now, whitespace collapsed (a field's own selection, or the document's). */
function selected(e: Element): string {
  const field = e as HTMLInputElement | HTMLTextAreaElement;
  if ((e.tagName === "INPUT" || e.tagName === "TEXTAREA") && typeof field.selectionStart === "number") return String(field.value ?? "").slice(field.selectionStart, field.selectionEnd ?? field.selectionStart).replace(/\s+/g, " ").trim();
  return (e.ownerDocument.getSelection()?.toString() ?? "").replace(/\s+/g, " ").trim();
}

/** In the page: the selection set to exactly those words (the editor focused first, so a toolbar acts on it). */
function setRange(e: Element, words: string): boolean {
  const want = words.replace(/\s+/g, " ").trim();
  const nodes: Text[] = [];
  const walker = e.ownerDocument.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  let text = "";
  const map: { node: Text; offset: number }[] = [];
  for (const node of nodes) {
    const s = node.data;
    for (let i = 0; i < s.length; i++) {
      const ch = /\s/.test(s[i]!) ? " " : s[i]!;
      if (ch === " " && text.endsWith(" ")) continue;
      text += ch;
      map.push({ node, offset: i });
    }
  }
  let at = text.indexOf(want);
  if (at < 0) at = text.toLowerCase().indexOf(want.toLowerCase());
  if (at < 0) return false;
  const host = (e as HTMLElement).isContentEditable ? ((e.closest("[contenteditable]:not([contenteditable=false])") as HTMLElement | null) ?? (e as HTMLElement)) : null;
  host?.focus();
  const range = e.ownerDocument.createRange();
  range.setStart(map[at]!.node, map[at]!.offset);
  range.setEnd(map[at + want.length - 1]!.node, map[at + want.length - 1]!.offset + 1);
  const sel = e.ownerDocument.getSelection();
  if (!sel) return false;
  sel.removeAllRanges();
  sel.addRange(range);
  e.ownerDocument.dispatchEvent(new Event("selectionchange"));
  return true;
}

/** Same words, whitespace and case aside. */
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Those words selected inside the element: a double-click on one word, then (when the browser's
 * selection isn't exactly them) the range set to them. Undefined when they are selected; else why not.
 */
export async function selectWords(el: Locator, words: string): Promise<string | undefined> {
  const want = words.replace(/\s+/g, " ").trim();
  if (!want) return "select needs the words to select in text";
  const found = await el.evaluate(locate, want, { timeout: 3000 });
  if (!found.found) return `the words "${want.slice(0, 60)}" aren't in it: type them first, or name words it shows`;
  if (found.oneWord && typeof found.x === "number" && typeof found.y === "number") {
    await el.page().mouse.dblclick(found.x, found.y).catch(() => {});
  }
  if (same(await el.evaluate(selected, undefined, { timeout: 2000 }).catch(() => ""), want)) return undefined;
  if (await el.evaluate(setRange, want, { timeout: 2000 }).catch(() => false)) {
    if (same(await el.evaluate(selected, undefined, { timeout: 2000 }).catch(() => ""), want)) return undefined;
  }
  return `couldn't select exactly "${want.slice(0, 60)}" in it`;
}

/** The text selected in or around the element now ("" for none, or when it can't be read). */
export async function selectionNow(el: Locator): Promise<string> {
  return el.evaluate(selected, undefined, { timeout: 2000 }).catch(() => "");
}

/**
 * What the actor is told after it selected words, since no outline shows a selection (the page reads the
 * same, so it took the select for one that didn't work and selected again, until the loop guard ended the
 * step): the words are selected, and what to do next. `selected` is "new" when the selection changed to
 * them (a change, for the loop guards), "same" when they were already the selection. Pure.
 */
export function selectedSaid(words: string, before: string): { said: string; selected: "new" | "same" } {
  const w = words.replace(/\s+/g, " ").trim().slice(0, 60);
  if (before && same(before, words)) return { selected: "same", said: `"${w}" was already selected, so selecting it again changed nothing: now do what the step asks with the selection (the editor's format button, or a key such as Control+B), or say stuck` };
  return { selected: "new", said: `"${w}" is selected now (a selection doesn't show in the page's outline): next, do what the step asks with it (the editor's format button, or a key such as Control+B); selecting it again changes nothing` };
}

/**
 * Keys that only move or widen the text selection, or format the selected words in an editor: what a
 * person presses to select a word and make it bold. `typing`: only pressed while a text field or editor
 * has focus (Ctrl+B elsewhere opens the browser's bookmarks). On a Mac, a word is selected with Alt
 * (Option), so Control+Shift+Arrow is pressed as Alt+Shift+Arrow there.
 */
export function editKey(key: string, platform: string = process.platform): { key: string; typing: boolean } | undefined {
  const k = key.trim().replace(/^Ctrl\+/i, "Control+").replace(/^Cmd\+/i, "Meta+");
  if (/^Shift\+(ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End)$/.test(k)) return { key: k, typing: false };
  const word = /^(Control|Alt|Meta)\+Shift\+(ArrowLeft|ArrowRight)$/.exec(k);
  if (word) return { key: platform === "darwin" && word[1] === "Control" ? `Alt+Shift+${word[2]}` : k, typing: true };
  const format = /^(Control|Meta|ControlOrMeta)\+([biuaBIUA])$/.exec(k);
  if (format) return { key: `${format[1]}+${format[2]!.toLowerCase()}`, typing: true };
  return undefined;
}
