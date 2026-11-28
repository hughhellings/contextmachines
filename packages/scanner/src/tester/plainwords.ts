/**
 * The AI's own words, made fit to show the site owner: the actor's "why" when it stopped, and the judge's
 * reasoning. They are written against what the AI was sent (a numbered page outline, a record of the test),
 * so they can name element numbers ("e15"), outline marks ("[disabled]") and the AI's own inputs. Only
 * the wording changes here: never a verdict. Pure.
 */

/** Outline marks the AI may copy from the page it was sent ("[disabled]", "[checked]", "[level=2]"). */
const MARK = /\[(disabled|enabled|checked|unchecked|mixed|selected|expanded|collapsed|pressed|required|readonly|read-only|focused|invalid|hidden|busy|modal|current|level=\d+|value=[^\]]{0,40})\]/gi;
/** An element number, bracketed or bare ("[e12]", "e12"): a word of its own, so "e2e" is never one. */
const REF = /\[?\be\d{1,5}\b\]?/g;
/** A bracket that only held element numbers ("(e18, e19 and e20)", "(ref e5)"). */
const REF_GROUP = /\s*\((?:\s*(?:refs?|elements?)?\s*\[?\be\d{1,5}\b\]?\s*(?:,|and|or|&)?)+\s*\)/gi;

/** Where the reason is most likely to end well: the last full sentence that fits, else the last word. */
export function cutAtSentence(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const head = one.slice(0, max - 1);
  // A sentence end, not one inside a number ("3.15") or an address: a stop, then a space.
  const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if (stop >= max * 0.5) return one.slice(0, stop + 1);
  const space = head.lastIndexOf(" ");
  return `${(space >= max * 0.5 ? head.slice(0, space) : head).replace(/[\s,;:(]+$/, "")}…`;
}

/** The AI's words without element numbers or outline marks, and with its own inputs called what they are. */
export function plainAiWords(s: string): string {
  return s
    .replace(REF_GROUP, "")
    .replace(/,?\s*marked\s+(\[[a-z-]+\])/gi, " $1")
    .replace(MARK, (_m, w: string) => w.toLowerCase().replace(/=.*$/, ""))
    .replace(REF, "")
    // Only the AI's own input ("the outline", "the page outline"), never a site's words ("Course outline").
    .replace(/\b(the|this|that) page's (?:accessibility )?(?:outline|snapshot)\b/gi, "$1 page")
    .replace(/\b(the|this|that) (?:(final|latest) )?(?:accessibility |page )?(?:outline|snapshot)\b/gi, (_m, a: string, w?: string) => `${a} ${w ? `${w} ` : ""}page`)
    .replace(/\b(?:accessibility|page) (?:outline|snapshot)\b/gi, "page")
    .replace(/\b(?:the )?(?:browser's own |test )record\b/gi, (m) => (/^T/.test(m) ? "The test" : "the test"))
    .replace(/\(\s*[,;]?\s*\)/g, "")
    .replace(/\(\s*[,;]?\s+/g, "(")
    .replace(/\s+([,;.)])/g, "$1")
    .replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();
}
