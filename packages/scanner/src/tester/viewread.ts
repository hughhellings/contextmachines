/**
 * The readable view of a test read back into steps and checks, by code alone (no AI): the exact inverse of
 * the view's words (VIEW_FORMAT below). A line whose words say the same as a check the test already had keeps
 * that check object exactly, hidden fields and all; only a changed or new line is read from its words. A line
 * that can't be read is refused, with up to three nearby wordings built by code that can be (never a guess
 * at what was meant, and never a judged check unless the line starts with "judged:").
 *
 * The renderer (view.ts) writes this format; `passesWhenWords` and `stepLines` are the format's reference,
 * so a renderer can be checked against them.
 */
import { isDeepStrictEqual } from "node:util";
import { savedCheckFrom } from "./cache.ts";
import { expected, roles, STATE_WORDS } from "./check.ts";
import { ELEMENT_STATES, TEXT_FORMATS, type Check, type ElementState, type PlannedStep } from "./types.ts";

/**
 * The view's format, as read back. The renderer must write within it; the reader takes nothing else.
 *
 *   Test:  <name>            id <hex>        header: "Key: value" lines, returned as they are
 *   Site:  <address>
 *   Goal:  <the goal's words>
 *   Note:  <anything>
 *
 *   This test passes when:                   the goal's outcomes: display only, returned raw, never read
 *     a. <outcome>      <- step 3   [measured]   as checks (edit the Goal line to change them)
 *
 *   1. Do: <what to do>                      one step; "Check:" in place of "Do:" for a check-only step
 *      Passes when: <check words>   [tag]    exactly one per step: the step's check
 *      and: <check words>           [tag]    zero or more: the step's other measured checks (never judged)
 *
 * Check words are `passesWhenWords(check)`: the tester's own wording of the check (check.ts expected()),
 * except a judged check, written "judged: <claim>". Outside quotes, case and runs of spaces don't matter;
 * inside quotes the words are exact. A value that is exactly one placeholder ({email}) may go without quotes.
 * A step's number and a leading run mark (✓ ✗ ■ ? -) are ignored; so are the trailing tags in VIEW_TAGS, and a
 * note line under a step wrapped whole in brackets ("(a second look agreed)").
 * A step that checks nothing still says so: "Passes when: nothing to measure (a step on the way)".
 */
export const VIEW_FORMAT = {
  outcomesHeading: "This test passes when:",
  doLabel: "Do:",
  checkOnlyLabel: "Check:",
  passesLabel: "Passes when:",
  andLabel: "and:",
  judgedPrefix: "judged:",
} as const;

/** The trailing tags a view may put on a line ("[measured]"): ignored on read, as only the words decide. */
export const VIEW_TAGS = ["measured", "judged by AI", "nothing measured", "not measured", "NOT CHECKED", "check loosened by person", "planned, not run yet", "passed", "failed", "not sure", "not run", "skipped"] as const;

/** The words for what an every_item check reads by that its own words don't say (each after "; " in brackets). */
export const ITEM_DETAIL = {
  /** An "only" claim about words or a price (not a control): every list of the same results is read, not one. */
  only: "and in every list of the same results",
  about: (s: string) => `about "${s}"`,
  scope: (s: string) => `in the goal's "${s}"`,
  named: "only a list labelled so is read",
  soft: "if it can't be settled, the verdict stays as it was",
} as const;

/** The words for element_visible's ownRole: only that very role holds it, never words on screen standing for one. */
export const ownRoleWords = (role: string) => `(only a real ${role}, never words standing for one)`;

/**
 * What a check measures by that the tester's own wording (check.ts expected()) leaves out, in words, so a
 * person reading the view sees it and the reader reads it back: an element_visible's ownRole, an every_item's
 * subject, the goal's list, whether only a list labelled so is read, and whether it is soft. Empty when none.
 */
export function detailWords(check: Check): string {
  if (check.kind === "element_visible" && check.ownRole) return ` ${ownRoleWords(check.role)}`;
  if (check.kind === "every_item") {
    const parts = [check.mode === "only" && !check.role ? ITEM_DETAIL.only : "", check.about !== undefined ? ITEM_DETAIL.about(check.about) : "", check.scope !== undefined ? ITEM_DETAIL.scope(check.scope) : "", check.named ? ITEM_DETAIL.named : "", check.soft ? ITEM_DETAIL.soft : ""].filter(Boolean);
    return parts.length ? ` (${parts.join("; ")})` : "";
  }
  return "";
}

/**
 * A check in the view's words: what a "Passes when:" or "and:" line says. The tester's own wording, with every
 * field it leaves out said too (detailWords; a sign-in check's address beside its words), so nothing it measures by is hidden.
 */
export function passesWhenWords(check: Check): string {
  if (check.kind === "judged") return `${VIEW_FORMAT.judgedPrefix} ${check.claim}`;
  if (check.kind === "signed_in" && check.text && check.url) return `${expected(check)}, and the address contains "${check.url}"`;
  return `${expected(check)}${detailWords(check)}`;
}

/** One step in the view's lines (the reference for the steps part of the view; `n` from 1). */
export function stepLines(step: PlannedStep & { assert?: true }, n: number): string[] {
  return [`${n}. ${step.assert ? VIEW_FORMAT.checkOnlyLabel : VIEW_FORMAT.doLabel} ${doWords(step)}`, `   ${VIEW_FORMAT.passesLabel} ${passesWhenWords(step.check)}`, ...(step.also ?? []).map((c) => `   ${VIEW_FORMAT.andLabel} ${passesWhenWords(c)}`)];
}

/** The steps of a test in the view's lines, one block per step. */
export function viewSteps(steps: readonly (PlannedStep & { assert?: true })[]): string {
  return steps.map((s, i) => stepLines(s, i + 1).join("\n")).join("\n");
}

/** A step's Do words as the view writes them: its intent, or its title when it has none. */
export const doWords = (step: Pick<PlannedStep, "intent" | "title">): string => step.intent || step.title;

// ---- One line of check words ----

type Read = { check: Check } | { why: string };

/** A pattern whose spaces stand for any run of spaces, anchored, case aside. */
const rx = (src: string) => new RegExp(`^${src.replace(/ /g, "\\s+")}$`, "i");

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const numberOf = (s: string): number | undefined => {
  const w = s.toLowerCase();
  if (/^\d+$/.test(w)) return Number(w);
  const i = NUMBER_WORDS.indexOf(w);
  return i >= 0 ? i : undefined;
};

/** A role word back to the role: "checkboxes" to "checkbox", the exact inverse of check.ts roles(). */
const roleOf = (word: string, plural: boolean): string => {
  const w = word.toLowerCase();
  if (!plural) return w;
  if (w.endsWith("es") && /(x|s|ch|sh)$/.test(w.slice(0, -2)) && roles(w.slice(0, -2)) === w) return w.slice(0, -2);
  if (w.endsWith("s") && roles(w.slice(0, -1)) === w) return w.slice(0, -1);
  return w;
};

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** State words to the state: the tester's own ("open (expanded)"), either half of it, or the state's name. */
const STATE_OF: ReadonlyMap<string, ElementState> = (() => {
  const m = new Map<string, ElementState>();
  for (const state of ELEMENT_STATES) {
    const words = STATE_WORDS[state] ?? state;
    m.set(state, state);
    m.set(squash(words), state);
    const parts = /^(.*?)\s*\((.*)\)$/.exec(words);
    if (parts) {
      m.set(squash(parts[1]!), state);
      m.set(squash(parts[2]!), state);
    }
  }
  m.set("unticked", "unchecked");
  return m;
})();

const ROLE = "([a-z][a-z-]*)";
const Q = '"(.*)"';
const QL = '"(.*?)"';

const P = {
  judged: /^judged:\s*(.*)$/i,
  aiJudges: rx(`an AI judges: ${Q}`),
  shows: rx(`the page shows ${Q}`),
  inView: rx(`${Q} shows inside the window(?: \\(in view\\))?`),
  address: rx(`the address contains ${Q}`),
  title: rx(`the title contains ${Q}`),
  download: rx(`a file downloaded in this run holds ${Q}`),
  formatted: rx(`exactly ${Q} is ([a-z]+) on the page`),
  counted: rx(`exactly (\\S+) ${ROLE} named ${Q} (?:is|are) visible(, and nothing else in their list)?`),
  element: rx(`an? ${ROLE}(?: named ${Q})? is (visible|in view(?: \\(inside the window\\))?)`),
  field: rx(`the ${ROLE}(?: ${QL})? holds ${Q}`),
  // check.ts expected() of an option chosen (chosenAnyRole): the role guessed, read on any choice control.
  chosen: rx(`${QL} is selected, as an? ${ROLE} or any control showing it chosen`),
  stateNamed: rx(`the ${ROLE} ${QL} is (.+)`),
  stateCount: rx(`at least (\\S+) ${ROLE} showing (?:is|are) (.+)`),
  stateEvery: rx(`every ${ROLE} showing is (.+)`),
  passwordGone: rx(`the sign-in form is gone(?: \\(no password field shows\\))?`),
  signedIn: rx(`signed in: no password or code field shows(?:, the address has left (.+?))?(?:, and the page shows ${QL})?(?:, and the address contains ${Q})?`),
  ownRole: rx(`(.*) \\(only a real ${ROLE}, never words standing for one\\)`),
  itemDetail: rx(`(.*) \\((and in every list of the same results)?(?:(?:; )?about ${QL})?(?:(?:; )?in the goal's ${QL})?((?:; )?only a list labelled so is read)?((?:; )?if it can't be settled, the verdict stays as it was)?\\)`),
  playing: rx(`the page's video is playing(?: \\(its time moves on\\))?`),
  paused: rx(`the page's video is paused(?: \\(it has played, and its time stands still\\))?`),
  none: rx(`nothing to measure(?: \\(a step on the way\\))?`),
  itemsNone: rx(`no item (?:in ${QL}|in the list or table) shows (.+)`),
  itemsOnlyControl: rx(`every item (?:in ${QL}|in the list or table) offers only the ${ROLE} ${Q}, and no other control`),
  itemsEvery: rx(`every item (?:in ${QL}|in the list or table) (?:has|shows) (.+?)(?: \\(at least one item, each read by its own shown words\\))?`),
  whatControl: rx(`the ${ROLE} ${Q}`),
  whatPrice: rx(`a price(?: (under|at most|over|at least) (\\S*?)\\s*(\\d+(?:\\.\\d+)?))?`),
  whatText: rx(Q),
};

const BOUND_OPS = { under: "<", "at most": "<=", over: ">", "at least": ">=" } as const;

/** A bare placeholder written as a value ("holds {email}") in quotes, as the check holds it. */
const quotePlaceholders = (words: string): string => {
  let out = "";
  let inQuote = false;
  for (let i = 0; i < words.length; i++) {
    const ch = words[i]!;
    if (ch === '"') inQuote = !inQuote;
    if (!inQuote && ch === "{" && (i === 0 || /\s/.test(words[i - 1]!))) {
      const m = /^\{[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)?\}(?=$|[\s,])/.exec(words.slice(i));
      if (m) {
        out += `"${m[0]}"`;
        i += m[0].length - 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
};

/** The every_item check's "what": a control, a price (with a limit), or words. */
function itemsWhat(what: string): { role: string; name: string } | { price: true; bound?: { op: "<" | "<=" | ">" | ">="; value: number; currency: string } } | { text: string } | undefined {
  let m = P.whatControl.exec(what);
  if (m) return { role: m[1]!.toLowerCase(), name: m[2]! };
  m = P.whatPrice.exec(what);
  if (m) return m[1] ? { price: true, bound: { op: BOUND_OPS[squash(m[1]) as keyof typeof BOUND_OPS], value: Number(m[3]), currency: m[2]! } } : { price: true };
  m = P.whatText.exec(what);
  return m ? { text: m[1]! } : undefined;
}

/** Check words to a check by the patterns alone (no gate): undefined when no pattern fits. */
function parseRaw(raw: string): Check | undefined {
  const words = quotePlaceholders(raw.trim());
  let m: RegExpExecArray | null;
  if ((m = P.judged.exec(words))) return { kind: "judged", claim: m[1]!.replace(/\s+/g, " ").trim() };
  if ((m = P.aiJudges.exec(words))) return { kind: "judged", claim: m[1]!.replace(/\s+/g, " ").trim() };
  // What the tester's own wording leaves out, said in brackets at the end (detailWords): peeled off, then the rest read.
  if ((m = P.ownRole.exec(words))) {
    const base = parseRaw(m[1]!);
    return base?.kind === "element_visible" && base.name && base.role === m[2]!.toLowerCase() && !base.ownRole ? { ...base, ownRole: true } : undefined;
  }
  if ((m = P.itemDetail.exec(words)) && [m[2], m[3], m[4], m[5], m[6]].some((g) => g !== undefined)) {
    const base = parseRaw(m[1]!);
    if (base?.kind !== "every_item" || base.about !== undefined || base.scope !== undefined || base.named || base.soft) return undefined;
    // "and in every list of the same results": an "only" claim about words or a price (its own words read as "every").
    if (m[2] !== undefined && (base.mode !== "every" || base.role)) return undefined;
    return { ...base, ...(m[2] !== undefined ? { mode: "only" as const } : {}), ...(m[3] !== undefined ? { about: m[3] } : {}), ...(m[4] !== undefined ? { scope: m[4] } : {}), ...(m[5] !== undefined ? { named: true as const } : {}), ...(m[6] !== undefined ? { soft: true as const } : {}) };
  }
  if ((m = P.shows.exec(words))) return { kind: "text_visible", text: m[1]! };
  if ((m = P.inView.exec(words))) return { kind: "text_visible", text: m[1]!, inView: true };
  if ((m = P.address.exec(words))) return { kind: "url_contains", text: m[1]! };
  if ((m = P.title.exec(words))) return { kind: "title_contains", text: m[1]! };
  if ((m = P.download.exec(words))) return { kind: "download_contains", text: m[1]! };
  if ((m = P.formatted.exec(words))) return { kind: "text_formatted", text: m[1]!, format: m[2]!.toLowerCase() };
  if (P.passwordGone.test(words)) return { kind: "password_gone" };
  if (P.playing.test(words)) return { kind: "video_playing" };
  if (P.paused.test(words)) return { kind: "video_paused" };
  if (P.none.test(words)) return { kind: "none" };
  if ((m = P.signedIn.exec(words))) return { kind: "signed_in", ...(m[2] !== undefined ? { text: m[2] } : {}), ...(m[3] !== undefined ? { url: m[3] } : {}), ...(m[1] !== undefined ? { left: m[1].trim() } : {}) };
  if ((m = P.itemsNone.exec(words))) {
    const what = itemsWhat(m[2]!);
    return what ? { kind: "every_item", mode: "none", ...what, ...(m[1] !== undefined ? { within: m[1] } : {}) } : undefined;
  }
  if ((m = P.itemsOnlyControl.exec(words))) return { kind: "every_item", mode: "only", role: m[2]!.toLowerCase(), name: m[3]!, ...(m[1] !== undefined ? { within: m[1] } : {}) };
  if ((m = P.itemsEvery.exec(words))) {
    const what = itemsWhat(m[2]!);
    return what ? { kind: "every_item", mode: "every", ...what, ...(m[1] !== undefined ? { within: m[1] } : {}) } : undefined;
  }
  if ((m = P.counted.exec(words))) {
    const count = numberOf(m[1]!);
    if (count === undefined) return undefined;
    return { kind: "element_visible", role: roleOf(m[2]!, count !== 1), name: m[3]!, count, ...(m[4] ? { only: true } : {}) };
  }
  if ((m = P.element.exec(words))) return { kind: "element_visible", role: m[1]!.toLowerCase(), name: m[2] ?? "", ...(/^in view/i.test(m[3]!) ? { inView: true } : {}) };
  if ((m = P.field.exec(words))) return { kind: "field_value", role: m[1]!.toLowerCase(), name: m[2] ?? "", value: m[3]! };
  if ((m = P.stateCount.exec(words))) {
    const count = numberOf(m[1]!);
    const state = STATE_OF.get(squash(m[3]!));
    return count !== undefined && state ? { kind: "element_state", role: roleOf(m[2]!, count !== 1), name: "", state, count } : undefined;
  }
  if ((m = P.stateEvery.exec(words))) {
    const state = STATE_OF.get(squash(m[2]!));
    return state ? { kind: "element_state", role: m[1]!.toLowerCase(), name: "", state } : undefined;
  }
  if ((m = P.chosen.exec(words))) return { kind: "element_state", role: m[2]!.toLowerCase(), name: m[1]!, state: "selected" };
  if ((m = P.stateNamed.exec(words))) {
    const state = STATE_OF.get(squash(m[3]!));
    return state ? { kind: "element_state", role: m[1]!.toLowerCase(), name: m[2]!, state } : undefined;
  }
  return undefined;
}

/**
 * The check as the saved-test reader keeps it (cache.ts savedCheckFrom, with an every_item's subject, the goal's
 * list, named and soft, and element_visible's `only`). A subject or list is kept only whole (words with no
 * spaces at their ends, at most 200 characters), so it reads one way.
 */
const gated = (c: Check): Check | undefined => {
  if (c.kind === "every_item") {
    const ok = (s: string | undefined) => s === undefined || (s.length > 0 && s.length <= 200 && s === s.replace(/\s+/g, " ").trim());
    if (!ok(c.about) || !ok(c.scope)) return undefined;
  }
  return savedCheckFrom(c);
};

/**
 * Check words ("the page shows \"Order placed\"") read into the check they say, by code alone. Refused when
 * no wording fits, when part of it can't be measured as written (the saved-test reader would drop or change
 * it), or when it doesn't read back to the same words.
 */
export function readCheckWords(words: string): Read {
  const raw = parseRaw(words);
  if (!raw) return { why: "no check reads this way" };
  if (raw.kind === "judged" && !raw.claim) return { why: "a judged line needs a claim after judged:" };
  if (raw.kind === "judged" && raw.claim.length > 200) return { why: "a judged claim is at most 200 characters" };
  const check = gated(raw);
  if (!check || !isDeepStrictEqual(check, raw)) return { why: "part of this line can't be measured as written (empty quotes, spaces at the ends of quoted words, an unknown role, state or format, or a limit or count that kind of check never reads)" };
  const again = parseRaw(passesWhenWords(check));
  if (!again || !isDeepStrictEqual(gated(again), check)) return { why: "this line reads two ways; put the words in quotes so they read one way" };
  return { check };
}

// ---- Nearby wordings, for a line that can't be read ----

const ROLE_WORDS = ["button", "link", "textbox", "checkbox", "radio", "combobox", "listbox", "option", "tab", "menuitem", "menu", "heading", "img", "dialog", "switch", "slider", "spinbutton", "searchbox", "row", "cell", "listitem", "table", "alert", "status", "region"];
const wordSet = (s: string) => new Set(s.replace(/"[^"]*"/g, " ").toLowerCase().match(/[a-z]+/g) ?? []);

/**
 * Up to `max` measured wordings near some words that couldn't be read, built by code from what the words hold:
 * their quoted words (or, with none, the words themselves), a role, a state, a format or a number they name.
 * Each one reads (readCheckWords); none is judged.
 */
export function nearestWordings(words: string, max = 3): string[] {
  const quoted = [...words.matchAll(/"([^"]+)"|“([^”]+)”|‘([^’]+)’|'([^']+)'/g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4]!).trim()).filter(Boolean);
  const bare = words.replace(/^(passes when|and|judged):\s*/i, "").replace(/[.!]+$/, "").trim();
  const a = quoted[0] ?? bare;
  const b = quoted[1] ?? quoted[0] ?? bare;
  if (!a) return [];
  const lower = ` ${squash(words)} `;
  const roleWord = lower.match(/[a-z]+/g)?.find((w) => ROLE_WORDS.includes(roleOf(w, true)) || ROLE_WORDS.includes(w));
  const role = roleWord ? (ROLE_WORDS.includes(roleWord) ? roleWord : roleOf(roleWord, true)) : "button";
  const field = ["textbox", "combobox", "spinbutton", "searchbox"].includes(role) ? role : "textbox";
  const state = [...STATE_OF.entries()].filter(([w]) => lower.includes(` ${w} `)).sort((x, y) => y[0].length - x[0].length)[0]?.[1];
  const format = TEXT_FORMATS.find((f) => lower.includes(` ${f} `)) ?? "bold";
  const n = lower.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/)?.[1];
  const count = n ? numberOf(n) : undefined;
  const checks: Check[] = [
    { kind: "text_visible", text: a },
    { kind: "text_visible", text: a, inView: true },
    { kind: "element_visible", role, name: a },
    ...(count && count >= 1 ? [{ kind: "element_visible", role, name: a, count } as Check] : []),
    ...(quoted.length >= 2 ? [{ kind: "field_value", role: field, name: a, value: b } as Check] : [{ kind: "field_value", role: field, name: "", value: a } as Check]),
    ...ELEMENT_STATES.filter((s) => !state || s === state).map((s) => ({ kind: "element_state", role: roleWord ? role : "checkbox", name: a, state: s }) as Check),
    { kind: "url_contains", text: a },
    { kind: "title_contains", text: a },
    { kind: "download_contains", text: a },
    { kind: "text_formatted", text: a, format },
    { kind: "every_item", mode: "every", text: a },
    { kind: "every_item", mode: "none", text: a },
  ];
  const said = wordSet(words);
  const score = (line: string) => {
    const w = wordSet(line);
    const shared = [...w].filter((x) => said.has(x)).length;
    return shared / (w.size + said.size - shared || 1);
  };
  const out: { line: string; score: number; at: number }[] = [];
  checks.forEach((c, at) => {
    const r = readCheckWords(passesWhenWords(c));
    if ("check" in r && r.check.kind !== "judged") out.push({ line: passesWhenWords(r.check), score: score(passesWhenWords(r.check)), at });
  });
  return [...new Set(out.sort((x, y) => y.score - x.score || x.at - y.at).map((o) => o.line))].slice(0, max);
}

// ---- The whole view ----

export interface ViewHeader {
  /** The "Test:" line's name, without its id. */
  name?: string;
  id?: string;
  site?: string;
  goal?: string;
  /** Every "Key: value" line before the steps, as written. */
  fields: Record<string, string>;
}

/** One check line read: its line number (from 1), its words, the check, and whether it is a check the test had, kept exactly. */
export interface ReadLine {
  line: number;
  words: string;
  check: Check;
  /** Its words say what a check of the same step already said: that check object is kept as it was (hidden fields too). */
  kept: boolean;
}

export interface ReadStep {
  /** The line number of its "Do:" (or "Check:") line. */
  line: number;
  do: string;
  assert?: true;
  check: ReadLine;
  also: ReadLine[];
  /** The index of the step of the original test it stands for (its Do words, or its place between matched steps). */
  from?: number;
}

export interface ViewRefusal {
  line: number;
  text: string;
  why: string;
  /** Wordings near it that read, built by code (empty when the line isn't a check at all). */
  suggestions: string[];
}

export interface ViewRead {
  ok: boolean;
  header: ViewHeader;
  /** The lines under "This test passes when:", as written: never read as checks. */
  outcomes: string[];
  steps: ReadStep[];
  refusals: ViewRefusal[];
}

const TAG_AT_END = new RegExp(`\\s+\\[(?:${VIEW_TAGS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\]\\s*$`, "i");
const stripTags = (s: string) => {
  let out = s.trimEnd();
  while (TAG_AT_END.test(out)) out = out.replace(TAG_AT_END, "").trimEnd();
  return out;
};
/** A run's mark at the start of a line: a tick or cross, or ■ ? - (blocked, not sure, skipped) with a space after. */
const MARK = /^\s*(?:[✓✔✗✘×■]\s*|[?-]\s+)?/;
const STEP_LINE = /^(?:\d+[.)]\s*)?(?:[✓✔✗✘×■]\s*|[?-]\s+)?(do|check):\s*(.*)$/i;
const NOTE_LINE = /^\(.*\)$/;
const PASSES_LINE = /^passes\s+when:\s*(.*)$/i;
const AND_LINE = /^and:\s*(.*)$/i;
const HEADER_LINE = /^([A-Za-z][A-Za-z -]{0,24}):\s*(.*)$/;
const doKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Each read step's original step: same Do words (the same repeat of them), else the same place between matched steps. */
function alignSteps(read: readonly { do: string }[], original: readonly PlannedStep[]): (number | undefined)[] {
  const from: (number | undefined)[] = read.map(() => undefined);
  const used = new Set<number>();
  const seen = new Map<string, number>();
  read.forEach((s, i) => {
    const key = doKey(s.do);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    const matches = original.map((o, j) => (doKey(doWords(o)) === key ? j : -1)).filter((j) => j >= 0);
    const j = matches[nth];
    if (j !== undefined) {
      from[i] = j;
      used.add(j);
    }
  });
  // Unmatched steps between two matched ones (in order) pair up by place when both sides have as many.
  const anchors: [number, number][] = [[-1, -1]];
  from.forEach((j, i) => j !== undefined && anchors.push([i, j]));
  anchors.push([read.length, original.length]);
  for (let k = 0; k + 1 < anchors.length; k++) {
    const [ra, oa] = anchors[k]!;
    const [rb, ob] = anchors[k + 1]!;
    if (oa >= ob) continue;
    const reads = Array.from({ length: rb - ra - 1 }, (_, x) => ra + 1 + x).filter((i) => from[i] === undefined);
    const origs = Array.from({ length: ob - oa - 1 }, (_, x) => oa + 1 + x).filter((j) => !used.has(j));
    if (reads.length && reads.length === origs.length) reads.forEach((i, x) => (from[i] = origs[x]));
  }
  return from;
}

/**
 * A view (its text) read back into steps and checks, by code alone. With the test's steps before the edit,
 * a line whose words say the same as one of its step's checks keeps that check exactly (the unchanged-line
 * rule): only changed or new lines are read from their words. Every line that can't be read is refused,
 * with nearby wordings; `ok` only when none is.
 */
export function readView(text: string, original: readonly PlannedStep[] = []): ViewRead {
  const header: ViewHeader = { fields: {} };
  const outcomes: string[] = [];
  const refusals: ViewRefusal[] = [];
  type Draft = { line: number; do: string; assert?: true; check?: { line: number; words: string }; also: { line: number; words: string }[] };
  const drafts: Draft[] = [];
  let mode: "header" | "outcomes" | "steps" = "header";
  const refuse = (line: number, text: string, why: string, suggest = false) => refusals.push({ line, text, why, suggestions: suggest ? nearestWordings(text) : [] });

  text.split(/\r?\n/).forEach((rawLine, i) => {
    const n = i + 1;
    const line = stripTags(rawLine.replace(MARK, "")).trim();
    if (!line) return;
    const step = STEP_LINE.exec(line);
    if (step) {
      mode = "steps";
      const what = step[2]!.trim();
      if (!what) refuse(n, line, `say what the step does after "${step[1]}:"`);
      drafts.push({ line: n, do: what, ...(step[1]!.toLowerCase() === "check" ? { assert: true as const } : {}), also: [] });
      return;
    }
    const passes = PASSES_LINE.exec(line);
    const and = AND_LINE.exec(line);
    if (passes || and) {
      const cur = drafts[drafts.length - 1];
      if (mode !== "steps" || !cur) return refuse(n, line, "a check line belongs under a step's Do: line");
      if (passes) {
        if (cur.check) return refuse(n, line, 'a step has one "Passes when:" line; write more checks as "and:" lines', true);
        cur.check = { line: n, words: passes[1]!.trim() };
      } else {
        if (!cur.check) return refuse(n, line, 'an "and:" line comes after the step\'s "Passes when:" line');
        cur.also.push({ line: n, words: and![1]!.trim() });
      }
      return;
    }
    if (mode !== "steps" && line.toLowerCase() === VIEW_FORMAT.outcomesHeading.toLowerCase()) {
      mode = "outcomes";
      return;
    }
    if (mode === "outcomes") {
      outcomes.push(line);
      return;
    }
    if (mode === "steps" && NOTE_LINE.test(line)) return;
    if (mode === "header") {
      const h = HEADER_LINE.exec(line);
      if (h) {
        const key = h[1]!.trim();
        const value = h[2]!.trim();
        header.fields[key] = value;
        const k = key.toLowerCase();
        if (k === "test") {
          const id = /^(.*?)\s+id\s+([0-9a-f]{4,64})$/i.exec(value);
          header.name = (id ? id[1]! : value).trim();
          if (id) header.id = id[2]!.toLowerCase();
        } else if (k === "id") header.id = value.toLowerCase();
        else if (k === "site") header.site = value;
        else if (k === "goal") header.goal = value;
        return;
      }
      return refuse(n, line, 'not a "Key: value" line, a step or a check');
    }
    refuse(n, line, 'not a "Do:", "Check:", "Passes when:" or "and:" line', true);
  });
  if (!drafts.length && !refusals.length) refuse(0, "", "the view has no steps");

  const from = alignSteps(drafts, original);
  const steps: ReadStep[] = [];
  drafts.forEach((d, i) => {
    if (!d.check) return refuse(d.line, d.do, 'every step needs a "Passes when:" line (a step that checks nothing: "Passes when: nothing to measure (a step on the way)")');
    const o = from[i] !== undefined ? original[from[i]!] : undefined;
    const pool = o ? [o.check, ...(o.also ?? [])] : [];
    const free = pool.map(() => true);
    const readLine = (l: { line: number; words: string }, isAlso: boolean): ReadLine | undefined => {
      const r = readCheckWords(l.words);
      const at = pool.findIndex((c, k) => {
        if (!free[k]) return false;
        if (passesWhenWords(c).trim() === l.words) return true;
        const seen = readCheckWords(passesWhenWords(c));
        return "check" in r && "check" in seen && isDeepStrictEqual(seen.check, r.check);
      });
      if (at >= 0) {
        free[at] = false;
        const kept = pool[at]!;
        if (isAlso && (kept.kind === "judged" || kept.kind === "none")) return void refuse(l.line, l.words, 'an "and:" line is a measured check (judged or nothing to measure belongs on "Passes when:")');
        return { line: l.line, words: l.words, check: kept, kept: true };
      }
      if ("why" in r) return void refuse(l.line, l.words, r.why, true);
      if (isAlso && (r.check.kind === "judged" || r.check.kind === "none")) return void refuse(l.line, l.words, 'an "and:" line is a measured check (judged or nothing to measure belongs on "Passes when:")', r.check.kind === "judged");
      return { line: l.line, words: l.words, check: r.check, kept: false };
    };
    const check = readLine(d.check, false);
    const also = d.also.map((l) => readLine(l, true));
    if (!check || also.some((a) => !a)) return;
    steps.push({ line: d.line, do: d.do, ...(d.assert ? { assert: true as const } : {}), check, also: also as ReadLine[], ...(from[i] !== undefined ? { from: from[i] } : {}) });
  });
  const ok = !refusals.length;
  return { ok, header, outcomes, steps: ok ? steps : [], refusals };
}

const titleOf = (intent: string) => {
  const t = intent.replace(/\s+/g, " ").trim();
  if (t.length <= 60) return t;
  const cut = t.slice(0, 60);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : 60)}…`;
};

/**
 * A read view's steps as planned steps. A step whose Do words are unchanged keeps its title, label and kind;
 * its checks are the lines' (kept or read). Never its recorded actions: write-back decides those, by `from`.
 */
export function stepsOfView(read: ViewRead, original: readonly PlannedStep[] = []): (PlannedStep & { assert?: true })[] {
  return read.steps.map((s) => {
    const o = s.from !== undefined ? (original[s.from] as (PlannedStep & { assert?: true; actions?: unknown }) | undefined) : undefined;
    const same = o && doKey(doWords(o)) === doKey(s.do);
    const base: PlannedStep & { assert?: true } = same ? { title: o.title, intent: o.intent, check: s.check.check, ...(o.kind ? { kind: o.kind } : {}), ...(o.does ? { does: o.does } : {}) } : { title: titleOf(s.do), intent: s.do, check: s.check.check };
    if (s.also.length) base.also = s.also.map((a) => a.check);
    else if (same && o.also && !o.also.length) base.also = [];
    if (s.assert) base.assert = true;
    return base;
  });
}

/**
 * Whether a test's steps survive the view unchanged: rendered by the format's reference, read back with the
 * steps before it, they must deep-equal (actions aside). Undefined when they do; else the first difference.
 * For checking saved tests in bulk (every unchanged line must give the identical check).
 */
export function viewRoundTrip(steps: readonly (PlannedStep & { assert?: true })[]): string | undefined {
  const read = readView(viewSteps(steps), steps);
  if (!read.ok) return `refused: line ${read.refusals[0]!.line}: ${read.refusals[0]!.why}`;
  const back = stepsOfView(read, steps);
  const strip = (s: PlannedStep & { assert?: true; actions?: unknown }) => {
    const { actions: _a, ...rest } = s;
    return rest;
  };
  const i = steps.findIndex((s, k) => !isDeepStrictEqual(strip(s), back[k]));
  return i < 0 && back.length === steps.length ? undefined : `step ${i + 1} reads back differently`;
}
