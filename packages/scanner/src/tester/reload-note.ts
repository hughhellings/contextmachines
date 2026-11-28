/**
 * Wave 2 of the same-test-same-answer plan: "an echo is not a save", and the "not checked after reload"
 * note. Pure rules over what the browser saw (proof.ts's PageOnlyFacts) and what the run did (ProofAct),
 * never over the planner's prose, so they hold on any site.
 *
 * 1. An echo is not write proof. A value this run typed (not a search) and then pressed a control after,
 *    which the page showed afterwards while no write left the browser (no write request, no press-caused
 *    page load) and which a fresh load showed gone, was only echoed on screen. A step never passes on it,
 *    whatever an AI judge says: the run is NOT SURE, said so in plain words.
 * 2. A goal that never says save, keep, add, create, submit or post may pass without a reload proof
 *    (the existing look-only, set-only and seen-on-this-page paths) only when the whole run talked to
 *    nobody (proof.ts notPageOnly: no write of any kind, no press-caused load, no fetch or XHR loaded
 *    anything, no socket, nothing new kept by the browser), no value was typed and then pressed after, no
 *    save-like control (or Enter) was pressed, and the goal names no change to a record while the run
 *    typed a value. Then the PASS carries a visible "not checked after reload" note. Otherwise the
 *    reload proof decides, as before (a failed one is NOT SURE).
 * Both rules can only keep or lower today's verdicts: they take passes away, and add a note to the rest.
 */
import { CHANGES_RECORD, fold, listRowAdded, notPageOnly, savePressed, saysKeep, setOnlyGoal, strongValue, type PageOnlyFacts, type ProofAct, type ProofPlan, type WriteProof } from "./proof.ts";

/** The note a PASS carries when nothing was looked for again after a fresh load. */
export const NOT_RELOADED = "not checked after reload: the page wasn't shown to keep this after a fresh load, only on screen in this session";

/** What a run that only echoed a typed value is told (an echo is never a save). */
export const ECHO_NOT_SAVE = "it showed on the page after the press, but nothing was sent to any server and a fresh load shows it gone: a value echoed on screen is not a save";

/** A press: a click, or Enter (as proof.ts reads one). */
const pressed = (a: ProofAct) => a.type === "click" || a.type === "dblclick" || (a.type === "press" && /^(?:(?:Control|Ctrl|Meta|Cmd|Command)\+)?(?:Enter|NumpadEnter)$/i.test(a.key ?? ""));
/** A box whose typing is a search or a filter for a pick, not a value of a record. */
const SEARCHING = /^(combobox|searchbox)$/i;
/** Typing into a box that isn't a search. */
const typedValue = (a: ProofAct) => (a.type === "fill" || a.type === "type") && !SEARCHING.test(a.role ?? "") && strongValue(a.value);

/** Values the run typed into a box (never a search) that a press came after: what a page can echo back. Pure. */
export function typedThenPressed(acts: readonly ProofAct[]): string[] {
  const out: string[] = [];
  acts.forEach((a, i) => {
    if (typedValue(a) && acts.slice(i + 1).some(pressed) && !out.includes(a.value!.trim())) out.push(a.value!.trim());
  });
  return out;
}

/** The goal says, in its own words (quotes masked), save, keep, add, create, submit or post. Pure. */
export function saysWrite(goal: string): boolean {
  const g = goal.replace(/["“”][^"“”]*["“”]/g, " x ");
  return saysKeep(g) || /\b(?:add|adds|added|adding|creat(?:e|es|ed|ing)|submit(?:s|ted|ting)?|post(?:s|ed|ing)?)\b/i.test(g);
}

/**
 * The typed values a page only echoed: the fresh-load proof failed, no write left the browser (no write
 * request, none the server refused, no press-caused load, no socket), and among what the proof looked for is a value the run typed
 * and then pressed after. Undefined when that isn't so (a pick, a delete, a write sent: the proof stands as
 * it was), and for a value now shown as a row of the page's own list with no line claiming a save
 * (proof.ts listRowAdded: the page-only list add, which pageOnlySeen measures). Pure.
 */
export function echoOnly(o: { proof: WriteProof; facts: PageOnlyFacts | undefined; plan: ProofPlan; acts: readonly ProofAct[] }): string[] | undefined {
  // A request the server refused (one shaped like analytics too) was sent: not "nothing was sent".
  if (o.proof.status !== "failed" || !o.facts || o.facts.writes || o.facts.refused?.length || o.facts.navs || o.facts.sockets.length) return undefined;
  if (o.plan.kind !== "persists") return undefined;
  const typed = typedThenPressed(o.acts).map(fold);
  const echoed = o.plan.values.filter((v) => typed.includes(fold(v)));
  // A list add on a page that sent nothing anywhere, whose new item shows as a row of the page's list (not
  // an echo of the input in a status line or a box), and no line claiming a save it never sent: the
  // approved page-only case, measured by pageOnlySeen (proof.ts listRowAdded), not an echo.
  const rowed = listRowAdded({ proof: o.proof, plan: o.plan, facts: o.facts, acts: o.acts }) ?? [];
  const echo = echoed.filter((v) => !rowed.includes(v));
  return echo.length ? echo : undefined;
}

/**
 * For a goal that never says save, keep, add, create, submit or post: why a PASS without a reload proof
 * can't be given (the reload proof decides then), or undefined when it can, with the NOT_RELOADED note.
 * For a goal that does say one of those words: undefined (those rules stay as they were). Pure.
 */
export function noReloadBlock(o: { goal: string; facts: PageOnlyFacts | undefined; acts: readonly ProofAct[] }): string | undefined {
  if (saysWrite(o.goal)) return undefined;
  if (!o.facts) return "what the page sent and fetched couldn't be read";
  const talks = notPageOnly(o.facts);
  if (talks) return talks;
  if (typedThenPressed(o.acts).length) return "the run typed a value and then pressed a control";
  if (savePressed(o.acts)) return "the run pressed a control that can send or keep a change";
  if (CHANGES_RECORD.test(o.goal.replace(/["“”][^"“”]*["“”]/g, " x ")) && o.acts.some(typedValue)) return "the goal changes a record and the run typed a value";
  return undefined;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const pad2 = (n: number) => String(n).padStart(2, "0");

/** A date written as m/d/y, d/m/y, "15 March 2025" or "March 15th, 2025", also as y-m-d and its bare digits (both readings of a slashed one). Pure. */
function dateForms(v: string): string[] {
  const t = fold(v);
  const out: string[] = [];
  const iso = (y: number, m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return;
    out.push(`${y}-${pad2(m)}-${pad2(d)}`, `${y}${pad2(m)}${pad2(d)}`);
    // Slashed both ways, padded and not ("3/15/2025", "03/15/2025", "15/3/2025"): more forms only block more.
    for (const [a, b] of [[m, d], [d, m]] as const) out.push(`${a}/${b}/${y}`, `${pad2(a)}/${pad2(b)}/${y}`);
  };
  const slash = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (slash) {
    iso(+slash[3]!, +slash[1]!, +slash[2]!);
    iso(+slash[3]!, +slash[2]!, +slash[1]!);
    out.push(t.replace(/\D/g, ""));
  }
  const month = (w: string) => MONTHS.findIndex((m) => m.startsWith(w) && w.length >= 3) + 1;
  const dmy = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+),?\s+(\d{4})\b/.exec(t);
  if (dmy && month(dmy[2]!)) iso(+dmy[3]!, month(dmy[2]!), +dmy[1]!);
  const mdy = /\b([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(t);
  if (mdy && month(mdy[1]!)) iso(+mdy[3]!, month(mdy[1]!), +mdy[2]!);
  return out;
}

/** Every value this run gave or the goal sets ("set … to X", quoted words), with its date forms: what a read could carry. Folded. Pure. */
export function givenValues(goal: string, acts: readonly ProofAct[]): string[] {
  const raw: string[] = [];
  for (const a of acts) for (const v of [a.value, a.name]) if (v && v.trim()) raw.push(v);
  for (const m of goal.matchAll(/["“”]([^"“”]+)["“”]/g)) raw.push(m[1]!);
  for (const m of goal.matchAll(/\bset\b[^.;!?]*?\bto\s+(.+?)(?=\s+(?:and|then)\b|[.;!?,]|$)/gi)) raw.push(m[1]!);
  const out = new Set<string>();
  for (const v of raw) for (const f of [fold(v), ...dateForms(v)]) if (f) out.add(f);
  return [...out];
}

/** An address, decoded (several times over, "+" as a space) and folded. */
function readable(url: string): string {
  let u = url;
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(u.replace(/\+/g, " "));
      if (d === u) break;
      u = d;
    } catch {
      break;
    }
  }
  return fold(u);
}

/** Whether an address carries one of the values, as words of their own (not "15" inside "2015"). A y-m-d date
 * followed by a time ("2025-03-15T00:00:00.000Z", as toISOString writes it) still counts. Pure. */
export function carriesValue(url: string, values: readonly string[]): boolean {
  const u = readable(url);
  const wordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const timeAfter = (v: string, end: number) => /^\d{4}-?\d{2}-?\d{2}$/.test(v) && /^t\d/.test(u.slice(end, end + 2));
  return values.some((v) => {
    for (let at = u.indexOf(v); at >= 0; at = u.indexOf(v, at + 1)) if (!wordy(u[at - 1]) && (!wordy(u[at + v.length]) || timeAfter(v, at + v.length))) return true;
    return false;
  });
}

/**
 * noReloadBlock for the set-only path alone (run.ts setOnly; never the look-only or seen-on-this-page
 * paths, which keep noReloadBlock as it is). For a goal that passes setOnlyGoal, a read the page made
 * is not counted as a way the change was kept only when all of these hold: no press fetched anything
 * (pressReads), the read went to another site than the page's own (`own` false: not the site, not an
 * allowed host, by registrable domain), and its address carries none of the values the run gave or the
 * goal sets. A GET has no body, so its address is all it can carry. Every other blocker stands: a write,
 * a refused request, a page load, a same-site read, a read that carries a value, an untold fetch list,
 * a socket, something new kept by the browser, typed-then-pressed, a save pressed. Any other goal gets
 * noReloadBlock unchanged. Pure.
 */
export function setOnlyNoReloadBlock(o: { goal: string; facts: PageOnlyFacts | undefined; acts: readonly ProofAct[]; own: (url: string) => boolean }): string | undefined {
  if (!o.facts || !setOnlyGoal(o.goal) || o.facts.pressReads) return noReloadBlock(o);
  const values = givenValues(o.goal, o.acts);
  const away = (u: string) => {
    try {
      return /^https?:$/.test(new URL(u).protocol) && !o.own(u);
    } catch {
      return false;
    }
  };
  const talks = o.facts.talks.filter((u) => !away(u) || carriesValue(u, values));
  return noReloadBlock({ goal: o.goal, facts: { ...o.facts, talks }, acts: o.acts });
}

/** The "not checked after reload" note for a PASS, or undefined: only when the run passed while its reload proof never held. Pure. */
export function notReloadedNote(o: { pass: boolean; proofRan: boolean; proof: WriteProof | undefined; reloadCheckOff: boolean }): string | undefined {
  if (!o.pass || !o.proofRan || o.reloadCheckOff || !o.proof || o.proof.status === "held") return undefined;
  return NOT_RELOADED;
}
