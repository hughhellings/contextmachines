/**
 * A check whose words already showed as the step began ("September 17, 2026" in the page's own "Book an
 * appointment for September 17, 2026."), measured again by where the words stand: when the step brought
 * a new block of the page that holds them and says it was done ("Appointment booked for September 17,
 * 2026"), the check shows what the step did after all. Only a block that wasn't there as the step began,
 * that names the done part itself (namesDone: booked, placed, sent, confirmed…) in words other than the
 * check's own and the test's typing, and says nothing of an error or of not yet. Anything else stays as
 * it was: the check proves little (or NOT SURE for a save).
 */
import { namesDone } from "./intent.ts";

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Runs in the page: the words of each block (the nearest element shown as a block, a row, a cell or an
 * item) that holds these words, at most 300 characters each. Self-contained.
 */
export function blocksWith(words: string): string[] {
  const want = words.replace(/\s+/g, " ").trim().toLowerCase();
  if (!want) return [];
  const out = new Set<string>();
  const say = (el: Element) => ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el.closest("script,style,template,noscript,textarea,select,[hidden]")) continue;
    if (!say(el).toLowerCase().includes(want)) continue;
    // The innermost element holding them, then up to the block it is drawn in.
    if (Array.from(el.children).some((c) => say(c).toLowerCase().includes(want))) continue;
    let block: Element | null = el;
    while (block && block !== document.body && /^(inline|contents)$/.test(getComputedStyle(block).display)) block = block.parentElement;
    const text = say(block ?? el);
    if (text && text.length <= 300) out.add(text);
  }
  return [...out];
}

/** Words that say something went wrong, or hasn't happened yet. */
const NOT_DONE = /\b(not|never|no|errors?|fail(ed|s|ure)?|invalid|unable|cannot|can[’']?t|couldn[’']?t|pending|awaiting|declined|denied|rejected|try again|required|unavailable|wrong)\b/i;

/**
 * The block this step brought that holds the check's words and says it was done, or nothing: not among
 * the blocks as the step began, naming the done part in words other than the check's and the typing's.
 */
export function freshDoneBlock(before: readonly string[], now: readonly string[], words: string, typed: readonly string[] = []): string | undefined {
  const want = squeeze(words);
  if (want.length < 3) return undefined;
  const was = new Set(before.map(squeeze));
  for (const block of now) {
    const b = squeeze(block);
    if (!b.includes(want) || was.has(b) || NOT_DONE.test(b)) continue;
    let rest = b.split(want).join(" ");
    for (const t of typed.map(squeeze).filter((t) => t.length >= 3)) rest = rest.split(t).join(" ");
    if (namesDone(rest)) return block.slice(0, 120);
  }
  return undefined;
}

/**
 * Runs in the page: for each element holding these words (the innermost), the words of the nearest
 * element around it that says more than them (the card or row they stand in), at most 300 characters
 * each. Where a line like "Order confirmed" stands: next to which thing. Self-contained.
 */
export function contextsWith(words: string): string[] {
  const sq = (t: string) => t.replace(/\s+/g, " ").trim();
  const want = sq(words).toLowerCase();
  if (!want) return [];
  const out = new Set<string>();
  const say = (el: Element) => sq((el as HTMLElement).innerText ?? el.textContent ?? "");
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el.closest("script,style,template,noscript,textarea,select,[hidden]")) continue;
    if (!say(el).toLowerCase().includes(want)) continue;
    if (Array.from(el.children).some((c) => say(c).toLowerCase().includes(want))) continue;
    let around: Element | null = el;
    while (around && around !== document.body && say(around).toLowerCase() === want) around = around.parentElement;
    const text = say(around ?? el);
    if (text && text.length <= 300) out.add(text);
  }
  return [...out];
}

/**
 * Lines saying something was done ("Order confirmed") that an earlier step's press brought, which this
 * step's own press brought again in a new place: a card or row around them that wasn't there as the step
 * began ("Pocket Speaker … Order confirmed" after "Wireless Headphones … Order confirmed"), saying nothing
 * of an error or of not yet. `before`/`now`: each line's contexts (contextsWith) then and now, by line.
 * A press that changed nothing leaves every context as it was: no line.
 */
export function freshAgain(lines: readonly string[], before: readonly (readonly string[])[], now: readonly (readonly string[])[]): string[] {
  return lines.filter((_, k) => {
    const was = new Set((before[k] ?? []).map(squeeze));
    return (now[k] ?? []).some((c) => !was.has(squeeze(c)) && !NOT_DONE.test(c));
  });
}
