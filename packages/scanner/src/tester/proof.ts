/**
 * Proof of a save: a run that creates, edits or deletes passes only when the browser can
 * show the change kept, measured after a fresh navigation, never on the page as the run left it.
 *
 * - The expected value is fixed BEFORE the press: the values the run typed or picked (or the goal's
 *   own quoted words when nothing was typed), and how often each showed on every page the run read
 *   before the save. Only where to look may be found after it. A value read off the page after the
 *   press is never what is expected (it would always agree).
 * - `persists`: after a short wait (an optimistic row that rolls back is gone by then), the page is
 *   opened again in a fresh browser context (same cookies, empty cache, service workers off, the page
 *   asked with no-cache), and the value must show MORE often than it did before the save, in plain
 *   text: never inside a field, a toast or live region, a list of options or the address. Tried again
 *   within a budget for a slow save.
 * - `gone`: a delete must make its row's count drop by exactly one; any other change is NOT SURE.
 * - `toggle`: a switch the goal turns on (or off) must still be on (or off) after the fresh load.
 * - The save request (2xx or a 3xx redirect, with no error shape in its body) is support only, and
 *   only the request the press caused: it can never pass anything alone; an error answer (4xx, 5xx,
 *   an error in the body) means the change is never "held", even when the page shows it (a row kept
 *   only in this browser's storage). A retry of the same request that worked counts as the save.
 * - Reopening never repeats an action: an address a press at or after the save reached by a plain
 *   page load (a GET link that adds to a cart, joins, signs up) is never opened again; only pages the
 *   run read before the save, or pages a save sent by POST (or fetch) led to, are.
 * - Live pages: only the counts of the run's own values are compared, so ticking prices, other
 *   users' rows and paging never decide anything.
 *
 * No AI here. The run (run.ts) turns a proof that failed into NOT SURE, never PASS, and a write whose
 * only support is the AI judge into NOT SURE too.
 */
import type { Browser, BrowserContext, Frame, Page, Request, Response } from "playwright";
import { siteOf } from "./act.ts";
import { hasMarker, type Marker } from "./marker.ts";
import { ownerAddress } from "./observe.ts";
import { seeShadowRoots } from "./shadow.ts";
import { changeDone, goalAsks, saysNotDone } from "./intent.ts";
import { CHANGES_RECORD, changesRecord, saysKeep } from "./keep-words.ts";

/** One action the run did, as the proof needs it: in order (`seq`), what was given, what was pressed. */
export interface ProofAct {
  seq: number;
  type: string;
  value?: string;
  /** The element's role and name ("textbox" "Name", "button" "Save"). */
  role?: string;
  name?: string;
  key?: string;
}

/** An action as the run did it (types.ts CachedAction), as the proof keeps it: no element refs, no secrets beyond what the run's own record keeps. */
export function actOf(seq: number, d: { type: string; value?: string; key?: string; press?: string; target?: { role?: string; name?: string }; into?: { role?: string; name?: string } }): ProofAct {
  const t = d.target ?? d.into;
  // A hover at a point is a hover, as one by number: it never counts as the run's last press.
  const type = d.type === "click_at" && d.press === "hover" ? "hover" : d.type;
  return { seq, type, ...(d.value !== undefined ? { value: d.value } : {}), ...(d.key !== undefined ? { key: d.key } : {}), ...(t?.role ? { role: t.role } : {}), ...(t?.name ? { name: t.name } : {}) };
}

/** The page's plain text as the run saw it right before action `seq` (folded: see fold). */
export interface Reading {
  seq: number;
  url: string;
  text: string;
  /** What the page's boxes held (fieldText, folded): a saved note shows only in its box. */
  fields?: string;
  /** The page's visible text including what it says for a moment (status, alerts, toasts): readSaid, folded. */
  said?: string;
  /** The page's plain text without the words on its buttons (readBare): a row's name, not its "Delete <name>" too. */
  bare?: string;
}

export type ProofPlan =
  | {
      kind: "persists";
      values: string[];
      since: number;
      press?: number;
      from: "typed" | "goal";
      /** Every value must show kept, on the same page: the goal quoted several and all were typed (a name and its notes). */
      all?: boolean;
    }
  | { kind: "gone"; values: string[]; since: number; press?: number }
  | { kind: "toggle"; name: string; on: boolean; since: number; press?: number }
  | { kind: "none"; why: string };

/** A write request a press caused: support only. */
export interface WriteRequest {
  seq: number;
  method: string;
  path: string;
  status?: number;
  /** Why its answer reads as a failure ("status 500", "errors in the body", "ok: false"). */
  failed?: string;
  /** Sent after the press's action was over, before the next one (a retry, a save that waited): only ever read as a retry. */
  late?: boolean;
  /** Sent to another host than the site's (a database service, say): kept apart, in WriteWatch.elsewhere. */
  host?: string;
  /** Plainly analytics (plainlyAnalytics: an analytics host, or a counting path with a counting body): never a save. */
  analytics?: true;
  /** When it was sent among the run's requests and page loads (WriteWatch): a write sent before a press's page load is the press's own. */
  order?: number;
  /** Sent as a beacon (navigator.sendBeacon, a link's ping): sent and never waited on, so no look-only goal's own outcome. */
  beacon?: true;
}

/** A write that only counts or reports (analytics, error reports, logs): never a save, wherever it goes. */
export const NOT_A_SAVE = /(^|[\/._-])(events?|collect|track(ing)?|analytics|telemetry|logs?|beacon|metrics|ingest|rum|vitals|pixel|envelope|batch|e|i|v\d*\/?(events?|track|collect))([\/._?-]|$)/i;
// Ad and page-timing pings too (an ad's "ping", Google's client-side timing "csi"): they count, they never keep a record.
const NOT_A_SAVE_HOST = /(google-analytics|googletagmanager|doubleclick|posthog|sentry|segment|mixpanel|amplitude|hotjar|clarity|datadog|newrelic|intercom|plausible|fullstory|logrocket|stripe\.network|cloudflareinsights|googlesyndication|googleadservices|adservice\.google|csi\.gstatic|amazon-adsystem|adnxs|criteo|taboola|outbrain|scorecardresearch|quantserve|moatads|pubmatic|rubiconproject|bat\.bing)\./i;

/**
 * The body each write request carried (folded, at most 20,000 characters), kept beside the request and
 * never on it: a body may hold what was typed (a password), and requests are written into the run's result.
 */
const BODIES = new WeakMap<WriteRequest, string>();
/** The body a write request carried (folded), or undefined when it wasn't read (a request made by hand in a test). */
export const writeBody = (r: WriteRequest): string | undefined => BODIES.get(r);
/** Keeps `body` as the body `r` carried (WriteWatch does this for every write it sees; tests may too). Returns `r`. */
export function withBody<T extends WriteRequest>(r: T, body: string): T {
  BODIES.set(r, fold(body).slice(0, 20_000));
  return r;
}
/** The text values a body names (JSON string leaves, a form's values, else the body itself), folded. */
function bodyStrings(body: string): string[] {
  const t = body.trim();
  if (!t) return [];
  const out: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (out.length >= 200 || depth > 6) return;
    if (typeof v === "string") {
      if (v.trim()) out.push(fold(v));
    } else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x, depth + 1);
  };
  try {
    walk(JSON.parse(t), 0);
    return out;
  } catch {
    // not JSON
  }
  if (/^[\w.$%\[\]-]+=[^&]*(?:&[\w.$%\[\]-]+=[^&]*)*$/.test(t)) {
    for (const v of new URLSearchParams(t).values()) if (v.trim()) out.push(fold(v));
    return out;
  }
  return [fold(t)];
}
/**
 * Whether `later` carries what `refused` carried: the same body, or every name the refused body gave (a
 * text value that isn't a code-shaped id or nonce; else every text value) inside the later one. Requests
 * whose bodies weren't read are taken as the same (as before bodies were kept). A later write for another
 * item (Red kettle after Blue kettle) never makes a refused one good. Pure.
 */
export function sameWrite(later: WriteRequest, refused: WriteRequest): boolean {
  const b = writeBody(refused);
  const o = writeBody(later);
  if (b === undefined || o === undefined) return true;
  if (b === o) return true;
  const leaves = bodyStrings(b).filter((v) => /[\p{L}\p{N}]/u.test(v));
  const names = leaves.filter((v) => !codeShaped(v));
  const use = names.length ? names : leaves;
  return use.length > 0 && use.every((v) => o.includes(v));
}

/** A page load of the main frame that a press caused (a link, a form, a script). */
export interface PressNav {
  seq: number;
  /** The address loaded (urlKey). */
  url: string;
  /** Reached by a redirect from a write (POST, then a 303 to the new row): a view after a save. */
  viaWrite?: boolean;
  /** When it began among the run's requests and page loads (WriteWatch). */
  order?: number;
}

export interface WriteProof {
  status: "held" | "failed" | "unmeasured";
  kind: ProofPlan["kind"];
  /**
   * How a "held" was shown: "strong" when the count rose on a page read before the save (or the value
   * carries this run's marker); "weak" when it shows on a page first seen after the save, which a row
   * an earlier run left could also explain. Only a strong proof lets an AI judge's pass of a write stand.
   */
  strength?: "strong" | "weak";
  /** In plain words, for the report: what was looked for, where, and what was found. */
  why: string;
  /** What was measured: the value, the page, its count before the save and after the fresh load. */
  seen?: { value: string; url: string; before?: number; after: number }[];
  /** The write requests the press caused, as support. */
  requests?: WriteRequest[];
  /**
   * Every value the proof looked for was copied from the page (a code it shows, typed back): nothing of
   * the run's own was written, so there is no record for a fresh load to find, and a judged pass of what
   * the page said back is not overruled for want of one. Never on a "failed".
   */
  copiedOnly?: true;
  /**
   * The page keeps the change only on screen (pageOnlyProof): it sent nothing to any server, talks to
   * none, and the browser keeps nothing new, so no reload could ever show it kept. Never on a "held".
   * `shown`: every value the run gave shows on the page now and didn't right before its last action
   * (measured, not judged): said in the report only. `seen` (pageOnlySeen): the change itself, measured
   * on the page after the press; the run passes on it, labelled as seen in this session only.
   * `static`: set (with `seen` only) when the pass came through `pageOnlyStatic`, a page that read static
   * files as it loaded: nothing that relaxes a rule for a page-only proof may apply to it.
   */
  pageOnly?: { shown?: string[]; seen?: string; static?: true };
  /**
   * The page would keep the change only on screen but for reads of static files made as it loaded
   * (staticLoadRead): set by pageOnlyProof instead of `pageOnly`. Only a list add measured as a new row
   * of a list that held no rows before the first action (pageOnlySeen, listRowAdded) may pass on it; no
   * other page-only path reads it. Never on a "held".
   */
  pageOnlyStatic?: true;
  /** Why the page wasn't read as keeping the change only on screen (notPageOnly), with what it fetched: for diagnosis only, never decisive. */
  keptElsewhere?: { reason: string; talks?: string[]; staticReads?: string[] };
  /**
   * Every value the proof looks for was typed into a box that held nothing right before the typing (a
   * "new item" box: a list add), never into one holding a value it replaced (a rename, an edit). Set by
   * proveWrite from the run's readings (typedIntoEmpty), for what reads only the proof (echoOnly).
   */
  freshBox?: true;
}

// ---------------------------------------------------------------------------------------------
// Words and values (pure)

/** Text folded for matching: Unicode-normalised, quotes straightened, spaces collapsed, lower case. */
export const fold = (s: string): string => s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();

const WORDY = /[\p{L}\p{N}]/u;

/**
 * How often `value` shows in a folded text, as words of their own: "Test" in "Testville" doesn't count,
 * "Test" in "Test 7Q2K" does. Non-overlapping.
 */
export function countIn(folded: string, value: string): number {
  const v = fold(value);
  if (!v) return 0;
  const edgeStart = WORDY.test(v[0]!);
  const edgeEnd = WORDY.test(v[v.length - 1]!);
  let n = 0;
  let i = 0;
  while ((i = folded.indexOf(v, i)) >= 0) {
    const before = i > 0 ? folded[i - 1]! : "";
    const after = folded[i + v.length] ?? "";
    if ((!edgeStart || !before || !WORDY.test(before)) && (!edgeEnd || !after || !WORDY.test(after))) {
      n++;
      i += v.length;
    } else i += 1;
  }
  return n;
}

/**
 * A value strong enough to prove a save by: at least 3 characters with a letter in it, not a stored
 * value's placeholder ({password}), not an address. Numbers and dates alone are too easily shown in
 * another form (37 as 37.00, a date in words), or by something else on the page.
 */
export function strongValue(v: string | undefined): v is string {
  if (!v) return false;
  const t = v.trim();
  if (t.length < 3 || t.length > 200) return false;
  if ((t.match(/\p{L}/gu) ?? []).length < 2) return false;
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.test(t)) return false;
  if (/\{[^}]+\}/.test(t)) return false;
  if (/^https?:\/\//i.test(t)) return false;
  return true;
}

/** The goal's own quoted words: "named "Lunges"" gives Lunges. Straight, curly and single quotes. */
export function quotedIn(goal: string): string[] {
  const out: string[] = [];
  const re = /"([^"\n]{2,160})"|“([^”\n]{2,160})”|‘([^’\n]{2,160})’|(?:^|[\s(])'([^'\n]{2,160})'(?=[\s.,;:!?)]|$)/g;
  for (const m of goal.matchAll(re)) {
    const v = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/** A rename's new name as the goal gives it ("rename report.pdf to summary.pdf", "rename the file to 'Q3 plan'"):
 * quoted, or one word or file name after "to"; only when strong enough to look for. */
export function renameTarget(goal: string): string | undefined {
  const m = /\brenam(?:e|es|ed|ing)\b[^;\n]*?\sto\s+(?:"([^"\n]{2,80})"|“([^”\n]{2,80})”|'([^'\n]{2,80})'|([^\s"'“;,!?]+?))(?=[\s;,!?)]|\.(?:\s|$)|$)/i.exec(goal);
  const v = (m?.[1] ?? m?.[2] ?? m?.[3] ?? m?.[4] ?? "").trim();
  return strongValue(v) && !/^(?:the|a|an|it|this|that|be|do)$/i.test(v) ? v : undefined;
}

/** A goal that deletes ("Delete the note "Lunch"", "remove the contact"). */
const DELETES = /\b(?:delete|remove|erase|trash|destroy|discard)(?:s|d|ing)?\b/i;
/** "Remove the filter", "remove from the cart": not a record going away. */
const NOT_A_DELETE = /\bremov(?:e|es|ed|ing)\s+(?:the\s+|all\s+|any\s+)?(?:filters?|sort(?:ing)?|search|selection|highlight)\b/i;
/** A goal that turns a setting on or off ("turn on "Dark mode"", "enable "Beta""). */
const TOGGLES = /\b(?:turn(?:s|ed|ing)?|switch(?:es|ed|ing)?|toggle(?:s|d)?|set(?:s|ting)?)\s+(on|off)\b|\b(enabl|disabl|activat|deactivat)(?:e|es|ed|ing)\b/i;
/** Adding to a list kept for the person (a cart, a wishlist): a write with nothing to type. */
export const LIST_ADD = /\badd(?:s|ing|ed)?\b[^.,;]{0,60}?\b(?:to|into|in)\s+(?:the\s+|my\s+|your\s+|a\s+)?(?:cart|basket|bag|trolley|wish\s?list|favou?rites|saved(?:\s+items)?|reading\s+list|watch\s?list|playlist|collection)\b/i;

/** A press: a click, a double click or Enter (what can send a form or commit a change). */
const isPress = (a: ProofAct) => a.type === "click" || a.type === "dblclick" || (a.type === "press" && /^(?:(?:Control|Ctrl|Meta|Cmd|Command)\+)?(?:Enter|NumpadEnter)$/i.test(a.key ?? ""));
/** Choosing from a list or a group: what was chosen is the element's own name. */
const CHOOSING = /^(option|radio|menuitemradio|menuitemcheckbox|gridcell|treeitem)$/i;
/** A box whose typing is a search or a filter for a pick, not a value of the record. */
const SEARCHING = /^(combobox|searchbox)$/i;
/** A press that reads like a save or a send. */
/** Actions that move or set something already on the page. */
const MOVES_OR_SETS = /^(drag|drag_at|slide)$/;
const SAVE_LIKE = /\b(save|submit|add|create|publish|post|send|confirm|place|register|done|finish|ok|apply|update|book|record|log|wish)\b/i;
const DELETE_LIKE = /\b(delete|remove|trash|bin|discard|erase|destroy)\b/i;

/** The value an action gives, when it gives one strong enough to look for (a combobox's typing: see proofPlan). */
export function givenValue(a: ProofAct): string | undefined {
  if (a.type === "fill" || a.type === "type") return a.value;
  if (a.type === "select") return a.value;
  if ((a.type === "click" || a.type === "dblclick") && CHOOSING.test(a.role ?? "")) return a.name;
  return undefined;
}

/** Whether an action gives a value at all (strong or not): the start of a write. */
const gives = (a: ProofAct) => a.type === "fill" || a.type === "type" || a.type === "select" || a.type === "check" || a.type === "uncheck" || ((a.type === "click" || a.type === "dblclick") && CHOOSING.test(a.role ?? ""));

const MOVES_WHY = "the change moves or sets something already on the page (a drag, a slider), which counting its name can't show";

/**
 * Whether the run's change is only things dragged: the goal is no toggle or delete, nothing was
 * given (typed, picked, ticked, uploaded, set), and nothing delete-like was pressed, so the proof plan
 * is "none" only because of the moves. What lets a drop the browser measured landing stand for the write.
 */
export function onlyMoved(goal: string, acts: readonly ProofAct[]): boolean {
  if (!acts.some((a) => a.type === "drag" || a.type === "drag_at")) return false;
  if (acts.some((a) => gives(a) || a.type === "upload" || a.type === "slide")) return false;
  if (acts.some((a) => isPress(a) && DELETE_LIKE.test(a.name ?? ""))) return false;
  const plan = proofPlan(goal, acts);
  return plan.kind === "none" && plan.why === MOVES_WHY;
}

/**
 * What the proof will look for, decided from the goal and the actions alone, before anything is
 * measured. `since`: readings taken before action `since` (inclusive) are the "before".
 */
export function proofPlan(goal: string, acts: readonly ProofAct[]): ProofPlan {
  const quoted = quotedIn(goal).filter(strongValue);
  const presses = acts.filter(isPress);
  const firstPressLike = (re: RegExp) => presses.find((a) => !CHOOSING.test(a.role ?? "") && re.test(a.name ?? ""));
  // A setting turned on or off: its state after a fresh load.
  const t = TOGGLES.exec(goal);
  if (t && quoted.length) {
    const on = /^(on|enabl|activat)/i.test(t[1] ?? t[2] ?? "");
    const named = quoted.find((q) => acts.some((a) => (a.type === "click" || a.type === "check" || a.type === "uncheck") && a.name && fold(a.name).includes(fold(q)))) ?? quoted[0]!;
    const press = acts.find((a) => (a.type === "click" || a.type === "check" || a.type === "uncheck") && a.name && fold(a.name).includes(fold(named)));
    if (press) return { kind: "toggle", name: named, on, since: press.seq, press: press.seq };
  }
  // A delete: the goal's named row must go, exactly once.
  if (DELETES.test(goal) && !NOT_A_DELETE.test(goal)) {
    if (!quoted.length) return { kind: "none", why: "the goal names nothing to look for (no quoted name), so the delete can't be counted" };
    const press = firstPressLike(DELETE_LIKE) ?? presses.at(-1);
    if (!press) return { kind: "none", why: "nothing was pressed" };
    // A goal that makes and then deletes the same row is proved by the delete.
    return { kind: "gone", values: quoted, since: press.seq, press: press.seq };
  }
  // Typed values, grouped by the press that sent them: the last group with a strong value is the
  // final write (a rename's new name, a wizard's first page when later pages hold only numbers).
  type Group = { first: number; values: string[]; typed: string[]; press?: number };
  const groups: Group[] = [];
  let cur: Group | undefined;
  // Words typed into a combobox or search box: a search for a pick, unless no pick follows (then the
  // typing was the value, as a combobox that takes free text).
  let searched: string | undefined;
  const keep = (g: Group, v: string | undefined, typed: boolean) => {
    if (!strongValue(v) || g.values.includes(v.trim())) return;
    g.values.push(v.trim());
    if (typed) g.typed.push(v.trim());
  };
  const close = (g: Group) => {
    if (searched !== undefined) keep(g, searched, true);
    searched = undefined;
  };
  for (const a of acts) {
    if (gives(a)) {
      cur ??= { first: a.seq, values: [], typed: [] };
      if ((a.type === "fill" || a.type === "type") && SEARCHING.test(a.role ?? "")) {
        if (searched !== undefined) keep(cur, searched, true);
        searched = a.value;
        continue;
      }
      if (CHOOSING.test(a.role ?? "") && a.type !== "check" && a.type !== "uncheck") searched = undefined;
      else if (searched !== undefined) close(cur);
      keep(cur, givenValue(a), a.type === "fill" || a.type === "type");
      continue;
    }
    if (isPress(a) && cur) {
      close(cur);
      groups.push({ ...cur, press: a.seq });
      cur = undefined;
    }
  }
  if (cur) {
    close(cur);
    groups.push(cur);
  }
  const quotedIs = (v: string) => quoted.some((q) => fold(q) === fold(v));
  // The goal's own quoted value, where one was given ("named "X"" in a wizard's first page beats a
  // later page's pick); else the last group with a strong value. Within it, what was typed beats
  // what was picked: a pick's words are on the form itself (a radio's label, an option).
  const last = [...groups].reverse().find((g) => g.values.some(quotedIs)) ?? [...groups].reverse().find((g) => g.values.length);
  if (last) {
    const fromGoal = last.values.filter(quotedIs);
    // Only picks since the last press (an option changed after a refused save: another account, another
    // plan) while what was typed earlier is still in the form: the typed values are the record's own
    // words ("TEST"); the picks are the form's (an account's name), on every page whether saved or not.
    const typedBefore = !fromGoal.length && !last.typed.length ? [...groups].reverse().find((g) => g.typed.length && g.first < last.first) : undefined;
    if (typedBefore) return { kind: "persists", values: typedBefore.typed, since: typedBefore.first, ...(last.press !== undefined ? { press: last.press } : typedBefore.press !== undefined ? { press: typedBefore.press } : {}), from: "typed" };
    const values = fromGoal.length ? fromGoal : last.typed.length ? last.typed : last.values;
    return { kind: "persists", values, since: last.first, ...(last.press !== undefined ? { press: last.press } : {}), from: "typed", ...(fromGoal.length > 1 ? { all: true } : {}) };
  }
  // A move or a setting (a card dragged to another column, a slider set to a
  // number) changes something already on the page: its name shows as often before as after, so a count
  // can't show it was kept. The step's own check decides; the proof neither holds nor fails it.
  if (acts.some((a) => MOVES_OR_SETS.test(a.type))) return { kind: "none", why: MOVES_WHY };
  // Nothing typed (a wishlist's "Add"): the goal's quoted names, if none is a control that was pressed.
  const pressedNames = presses.map((a) => fold(a.name ?? ""));
  const names = quoted.filter((q) => !pressedNames.some((p) => p && (p === fold(q) || p.includes(fold(q)))));
  if (names.length) {
    const press = firstPressLike(SAVE_LIKE) ?? presses[0];
    if (!press) return { kind: "none", why: "nothing was pressed" };
    return { kind: "persists", values: names, since: press.seq, press: press.seq, from: "goal" };
  }
  // Nothing typed, no quotes: a rename's new name the goal gives ("rename report.pdf to summary.pdf"),
  // set by a menu's press (the site picks it), is what to look for, as a quoted name would be.
  const renamed = renameTarget(goal);
  if (renamed && !pressedNames.some((p) => p && (p === fold(renamed) || p.includes(fold(renamed))))) {
    const press = firstPressLike(/\brenam/i) ?? presses.at(-1);
    if (press) return { kind: "persists", values: [renamed], since: press.seq, press: press.seq, from: "goal" };
  }
  return { kind: "none", why: "nothing was typed or picked that could be found again (no name or text with letters in it)" };
}

/**
 * For a goal that adds, saves or changes something with nothing typed or quoted to find again (an "Add to
 * cart" press, a task ticked): what the run's own passing checks measured that a press of their step brought
 * (each check held only after its step began), as what a fresh load must find again, one plan per check:
 * - a text check: its text, more often than on the page read before the press. A text that is a pressed
 *   control's own name is never one (the button shows it whether or not anything was kept), nor a text too
 *   thin to count (strongValue);
 * - a check of a box's or switch's state (checked, unchecked, pressed): the same state after a fresh load.
 * Never one of a step with no press. Pure.
 */
export function checkedProofPlans(checks: readonly ({ text: string; from: number; to: number } | { name: string; on: boolean; from: number; to: number })[], acts: readonly ProofAct[]): Extract<ProofPlan, { kind: "persists" | "toggle" }>[] {
  const pressed = acts.filter(isPress).map((a) => fold(a.name ?? "")).filter(Boolean);
  const out: Extract<ProofPlan, { kind: "persists" | "toggle" }>[] = [];
  for (const c of checks) {
    const inStep = acts.filter((a) => a.seq >= c.from && a.seq <= c.to);
    if ("on" in c) {
      // The last press or tick of the step: the state it left.
      const press = [...inStep].reverse().find((a) => isPress(a) || a.type === "check" || a.type === "uncheck");
      if (!press) continue;
      const name = c.name.trim();
      if (!name || out.some((p) => p.kind === "toggle" && fold(p.name) === fold(name))) continue;
      out.push({ kind: "toggle", name, on: c.on, since: press.seq, press: press.seq });
      continue;
    }
    const text = c.text.trim();
    if (!strongValue(text) || out.some((p) => p.kind === "persists" && fold(p.values[0]!) === fold(text))) continue;
    if (pressed.some((p) => p.includes(fold(text)))) continue;
    const press = inStep.find(isPress);
    if (!press) continue;
    out.push({ kind: "persists", values: [text], since: press.seq, press: press.seq, from: "goal" });
  }
  return out;
}

/** An address as a page key: no fragment. */
export function urlKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

/** Each page's count of each value before the save: the highest count on any reading up to `since`. */
export function baselines(readings: readonly Reading[], values: readonly string[], since: number): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const r of readings) {
    if (r.seq > since) continue;
    const m = out.get(r.url) ?? new Map<string, number>();
    for (const v of values) m.set(v, Math.max(m.get(v) ?? 0, countIn(r.text, v)));
    out.set(r.url, m);
  }
  return out;
}

/** What a fresh load measured on one page. */
export interface Measured {
  url: string;
  counts: Record<string, number>;
  /** The values' counts without the words on buttons (readBare), when read: one row's name, not its "Delete <name>" too. */
  bare?: Record<string, number>;
  /** The values' counts in the page's boxes (a note, a profile field) after the fresh load. */
  fields?: Record<string, number>;
  /** Values the browser itself keeps (local or session storage, IndexedDB): a box holding one may be a draft, not a save. */
  stored?: string[];
  /** The label of the box that held each value, when one did. */
  boxes?: Record<string, string>;
  /** The toggle's state, when one was looked for and found. */
  state?: boolean;
  /**
   * Read while the page was still loading what it shows (one of the site's own documents, scripts or
   * fetches not yet answered, or answered under SETTLE_QUIET_MS ago): a value missing then may only be
   * not drawn yet, so it never proves a delete.
   */
  unsettled?: true;
}

/** The write requests the press caused, read as support: "" when one succeeded, the failure when all failed. */
export function requestsSay(requests: readonly WriteRequest[], press: number | undefined, typedSince?: number, values: readonly string[] = []): { ok: boolean; failed?: string; caused: WriteRequest[] } {
  // Nothing pressed, values typed from action `typedSince` on (a page that saves as you type): every
  // write sent from the typing on counts, late ones too (a save that waits for the typing to pause), and
  // the save failed only when every one of them that was answered failed (a same-site analytics call that
  // fails first never hides a save that worked).
  if (press === undefined && typedSince !== undefined) {
    const caused = requests.filter((r) => r.seq >= typedSince);
    const answered = caused.filter((r) => r.status !== undefined || r.failed);
    const good = (r: WriteRequest) => !r.failed && r.status !== undefined && r.status >= 200 && r.status < 400;
    if (!answered.length) return { ok: false, caused };
    if (answered.some(good)) return { ok: true, caused };
    const first = answered[0]!;
    return { ok: false, failed: `every write sent after the typing failed (${first.method} ${first.path} answered ${first.failed ?? `status ${first.status}`})`, caused };
  }
  const caused = press === undefined ? [] : requests.filter((r) => r.seq === press);
  // The save is the first write the press itself sent; what follows it (a list read again) isn't. When
  // several went out, the one whose body carries a value the proof looks for (the typed note, the item) is
  // the save: a side request beside it (a "typing" presence ping that answered 503) never stands for it.
  const sent = caused.filter((r) => !r.late && (r.status !== undefined || r.failed));
  const strong = values.filter(strongValue).map(fold);
  const save = sent.find((r) => strong.some((v) => writeBody(r)?.includes(v))) ?? sent[0];
  if (!save) return { ok: false, caused };
  // A redirect (POST, then 302/303 to the new row: Rails, Django, Laravel, PHP) is a save that worked.
  const good = (r: WriteRequest) => !r.failed && r.status !== undefined && r.status >= 200 && r.status < 400;
  if (good(save)) return { ok: true, caused };
  // A retry of the same request that worked (a page that retries a 503 by itself) is the save.
  const at = caused.indexOf(save);
  if (caused.slice(at + 1).some((r) => r.method === save.method && r.path === save.path && sameWrite(r, save) && good(r))) return { ok: true, caused };
  return { ok: false, failed: `the save's request (${save.method} ${save.path}) answered ${save.failed ?? `status ${save.status}`}`, caused };
}

/**
 * A "held" stands only when the save's own request didn't fail: a page that shows the change while the
 * server answered 4xx, 5xx or an error body (kept only in this browser's storage, an optimistic row
 * a fresh load rebuilds from local data) is "failed", never held.
 */
function heldUnless(support: { failed?: string }, held: WriteProof): WriteProof {
  if (!support.failed) return held;
  const { strength: _s, ...rest } = held;
  return { ...rest, status: "failed", why: `${held.why}, but ${support.failed}: it may be kept only in this browser, not by the site` };
}

const plural = (n: number) => `${n} time${n === 1 ? "" : "s"}`;

/**
 * A delete whose count with the buttons' words fell by more than one, told apart by the count without them
 * (a row "Lunch — $12" with its own "Delete Lunch" button names it twice): one row named `v` went when its
 * own words show exactly once fewer, and the full count fell too. What it says, naming the row, or undefined. Pure.
 */
export function goneByRow(v: string, was: number, after: number, bareWas: number | undefined, bareAfter: number | undefined): string | undefined {
  if (bareWas === undefined || bareAfter === undefined || bareWas < 1 || bareAfter !== bareWas - 1 || !(after < was)) return undefined;
  // The other mentions (its buttons' labels) must have gone with it, no more: a row's every mention, never a second row's.
  if (was - after > was / bareWas) return undefined;
  return `the row "${v}" shows ${plural(bareAfter)} in the page's own words, one fewer than before the delete (${bareWas}); with the words on its buttons too, it went from ${was} to ${after}`;
}
const pathOf = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
};

/**
 * Whether the address's own query carries `v` (decoded, folded): "?flash=Saved: Pack lunch 7Q". A page
 * drawn from such an address shows the value because the address says it, so its showing proves no save. Pure.
 */
export function queryCarries(url: string, v: string): boolean {
  if (!strongValue(v)) return false;
  let q: string;
  try {
    q = new URL(url).search;
  } catch {
    return false;
  }
  if (!q) return false;
  try {
    q = decodeURIComponent(q.replace(/\+/g, " "));
  } catch {
    // read as it is
  }
  return fold(q).includes(fold(v));
}
/** The address without its query and hash. */
export function withoutQuery(url: string): string {
  try {
    const u = new URL(url);
    u.search = "";
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

/**
 * The proof's verdict from what was fixed before the press and what fresh loads measured (pure).
 * Held only on evidence; failed only when a page was measured and the change wasn't there; otherwise
 * unmeasured.
 */
export function judgeProof(
  plan: ProofPlan,
  before: Map<string, Map<string, number>>,
  measured: readonly Measured[],
  o: {
    requests?: readonly WriteRequest[];
    unmeasured?: string[];
    /** Each page's counts as the run saw it live after the press. */
    after?: Map<string, Map<string, number>>;
    /** Where the run ended (urlKey): a value taken from the goal (nothing typed) can fail only there or where the run saw it rise. */
    endUrl?: string;
    /** This run's own marker: only a value carrying it is strong on a page first seen after the save. Never another run's. */
    marker?: Marker;
    /** Each page's boxes before the save (counts of the values in what its boxes held, read before typing). */
    fieldBefore?: Map<string, Map<string, number>>;
    /**
     * Values the run copied from the page (shown there before it typed them, and not in the goal): a code
     * the page gives to type back, not a record to keep, so "it shows no more often" proves nothing.
     */
    copied?: readonly string[];
    /** Each page's counts before the press without the words on buttons (readings' bare text): for a delete. */
    bareBefore?: Map<string, Map<string, number>>;
  } = {},
): WriteProof {
  const support = requestsSay(o.requests ?? [], plan.kind === "none" ? undefined : plan.press, plan.kind === "persists" && plan.press === undefined && plan.from === "typed" ? plan.since : undefined, plan.kind === "persists" || plan.kind === "gone" ? plan.values : plan.kind === "toggle" ? [plan.name] : []);
  const requests = support.caused.length ? { requests: support.caused } : {};
  const notes = o.unmeasured?.length ? ` (${o.unmeasured.join("; ")})` : "";
  if (plan.kind === "none") return { status: "unmeasured", kind: "none", why: plan.why, ...requests };
  if (!measured.length) return { status: "unmeasured", kind: plan.kind, why: `no page could be opened again to look${notes}`, ...requests };
  if (plan.kind === "toggle") {
    const m = measured.find((x) => x.state !== undefined);
    if (!m) return { status: "unmeasured", kind: "toggle", why: `"${plan.name}" couldn't be found as a switch or checkbox after a fresh load`, ...requests };
    const seen = [{ value: plan.name, url: m.url, after: m.state ? 1 : 0 }];
    if (m.state === plan.on) return heldUnless(support, { status: "held", kind: "toggle", strength: "strong", why: `after a fresh load of ${pathOf(m.url)}, "${plan.name}" is still ${plan.on ? "on" : "off"}`, seen, ...requests });
    return { status: "failed", kind: "toggle", why: `after a fresh load of ${pathOf(m.url)}, "${plan.name}" is ${m.state ? "on" : "off"} again${support.failed ? `, and ${support.failed}` : ""}`, seen, ...requests };
  }
  const seen: NonNullable<WriteProof["seen"]> = [];
  const everBefore = (v: string) => Math.max(0, ...[...before.values()].map((m) => m.get(v) ?? 0));
  if (plan.kind === "gone") {
    let worst: string | undefined;
    for (const m of measured) {
      const b = pageIn(before, m.url);
      for (const v of plan.values) {
        const after = m.counts[v] ?? 0;
        const was = b?.get(v);
        seen.push({ value: v, url: m.url, ...(was !== undefined ? { before: was } : {}), after });
        if (was === undefined || was < 1) continue;
        // Still loading when read (freshLook settle): a value not drawn yet is no delete.
        if (m.unsettled && after < was) {
          worst ??= `after a fresh load of ${pathOf(m.url)}, the page was still loading what it shows, so whether "${v}" went can't be told`;
          continue;
        }
        if (after === was - 1) return heldUnless(support, { status: "held", kind: "gone", strength: "strong", why: `after a fresh load of ${pathOf(m.url)}, "${v}" shows ${plural(after)}, one fewer than before the delete (${was})`, seen, ...requests });
        const row = goneByRow(v, was, after, o.bareBefore && pageIn(o.bareBefore, m.url)?.get(v), m.bare?.[v]);
        if (row) return heldUnless(support, { status: "held", kind: "gone", strength: "strong", why: `after a fresh load of ${pathOf(m.url)}, ${row}`, seen, ...requests });
        worst ??= after === was ? `after a fresh load of ${pathOf(m.url)}, "${v}" still shows ${plural(after)}, as before the delete` : after < was ? `after a fresh load of ${pathOf(m.url)}, "${v}" shows ${plural(after)}, ${was - after} fewer than before the delete (${was}): more than one went, so it can't be told the right one did` : `after a fresh load of ${pathOf(m.url)}, "${v}" shows more often than before the delete (${was} to ${after})`;
      }
    }
    if (worst) return { status: "failed", kind: "gone", why: `${worst}${support.failed ? `, and ${support.failed}` : ""}`, seen, ...requests };
    return { status: "unmeasured", kind: "gone", why: `"${plan.values.join('", "')}" wasn't seen on any page before the delete, so its count can't be compared${notes}`, seen, ...requests };
  }
  // persists. When the goal quoted several values and all were typed, each must show kept on the
  // same page: a save that keeps the name but drops the notes (a stale form state) is not held.
  let partial: string | undefined;
  const allOn = (m: Measured, ok: (w: string) => boolean, v: string): boolean => {
    if (!plan.all) return true;
    const missing = plan.values.filter((w) => w !== v && !ok(w));
    if (missing.length) partial ??= `after a fresh load of ${pathOf(m.url)}, "${v}" shows kept but "${missing.join('", "')}" doesn't show there with it, so the whole change can't be told kept`;
    return !missing.length;
  };
  for (const m of measured) {
    const b = pageIn(before, m.url);
    const rose = (w: string) => b?.get(w) !== undefined && (m.counts[w] ?? 0) > (b.get(w) ?? 0);
    for (const v of plan.values) {
      const after = m.counts[v] ?? 0;
      const was = b?.get(v);
      seen.push({ value: v, url: m.url, ...(was !== undefined ? { before: was } : {}), after });
      if (was !== undefined && after > was && !queryCarries(m.url, v) && allOn(m, rose, v)) return heldUnless(support, { status: "held", kind: "persists", strength: "strong", why: `after a fresh load of ${pathOf(m.url)}, "${v}" shows ${plural(after)}, ${after - was} more than before the save (${was})`, seen, ...requests });
    }
  }
  // A page first seen after the save (the new record's own page): the value shows there, and it
  // showed on no page before the save. Weaker: not when the save's own request answered a failure.
  for (const m of measured) {
    if (pageIn(before, m.url)) continue;
    for (const v of plan.values) {
      const after = m.counts[v] ?? 0;
      const marked = Boolean(o.marker && hasMarker(v, o.marker));
      if (after >= 1 && everBefore(v) === 0 && !queryCarries(m.url, v) && allOn(m, (w) => (m.counts[w] ?? 0) >= 1 && everBefore(w) === 0, v)) return heldUnless(support, { status: "held", kind: "persists", strength: marked ? "strong" : "weak", why: `after a fresh load of ${pathOf(m.url)} (a page first seen after the save), "${v}" shows ${plural(after)}, and it showed on no page before the save${marked ? " (it carries this run's own marker)" : ""}`, seen, ...requests });
    }
  }
  // Kept in a box (a note, a profile field: shown only inside its box): after a fresh load the box holds
  // the value, it didn't before the run typed it, and the browser keeps no copy of it that could refill
  // the box (a draft). Strong on a page whose boxes were read before typing; weak on one first seen after.
  let draft: string | undefined;
  if (!plan.all) {
    const everBox = (v: string) => Math.max(0, ...[...(o.fieldBefore ?? new Map<string, Map<string, number>>()).values()].map((x) => x.get(v) ?? 0));
    for (const strong of [true, false]) {
      for (const m of measured) {
        const fb = pageIn(o.fieldBefore ?? new Map(), m.url);
        if (strong !== Boolean(fb)) continue;
        for (const v of plan.values) {
          const after = m.fields?.[v] ?? 0;
          if (!after) continue;
          const box = m.boxes?.[v] ? `the "${m.boxes[v]}" box` : "a box";
          if (m.stored?.includes(v)) {
            draft ??= `after a fresh load of ${pathOf(m.url)}, ${box} holds "${v}", but the browser keeps a copy of it too, so it may be a draft refilled from there, not a save`;
            continue;
          }
          const was = fb?.get(v) ?? 0;
          if (queryCarries(m.url, v)) continue;
          if (fb && after > was) return heldUnless(support, { status: "held", kind: "persists", strength: "strong", why: `after a fresh load of ${pathOf(m.url)}, ${box} holds "${v}", which it didn't before the run typed it, and the browser keeps no copy of it: the site kept it`, seen, ...requests });
          if (!fb && everBox(v) === 0 && everBefore(v) === 0) return heldUnless(support, { status: "held", kind: "persists", strength: "weak", why: `after a fresh load of ${pathOf(m.url)} (a page first seen after the save), ${box} holds "${v}", and the browser keeps no copy of it`, seen, ...requests });
        }
      }
    }
  }
  // Failed only where the page can tell: it listed the value before the save (a look-alike row, an
  // older one), or the run itself saw the value on that page after the press (an optimistic row, a
  // row added on screen only), and a fresh load shows it no more often than before the save.
  for (const m of measured) {
    const b = pageIn(before, m.url);
    const live = pageIn(o.after ?? new Map(), m.url);
    for (const v of plan.values) {
      const after = m.counts[v] ?? 0;
      const was = b?.get(v) ?? 0;
      const sawAfter = live?.get(v) ?? 0;
      if (after > was) continue;
      if (o.copied?.includes(v)) continue;
      // A name taken from the goal (nothing typed: a cart, a wishlist, a class to join) is on its
      // catalog page before and after: that page can only tell where the run ended on it, or where
      // the run saw the count rise after the press. Elsewhere (a cart kept on another page) it can't.
      const canTell = plan.from !== "goal" || sawAfter > was || (o.endUrl !== undefined && m.url === o.endUrl);
      if (was >= 1 && !canTell) continue;
      if (was >= 1) return { status: "failed", kind: "persists", why: `after a fresh load of ${pathOf(m.url)}, "${v}" shows ${plural(after)}, no more than before the test entered it (${was}): the new one isn't kept${support.failed ? `, and ${support.failed}` : ""}`, seen, ...requests };
      if (sawAfter > was) return { status: "failed", kind: "persists", why: `"${v}" showed on ${pathOf(m.url)} after the test entered it, but a fresh load of it shows it ${after ? plural(after) : "nowhere"}: it was shown, not kept${support.failed ? `, and ${support.failed}` : ""}`, seen, ...requests };
    }
  }
  if (support.failed) return { status: "failed", kind: "persists", why: `"${plan.values.join('", "')}" doesn't show on any page opened again, and ${support.failed}`, seen, ...requests };
  if (draft) return { status: "unmeasured", kind: "persists", why: `${draft}${notes}`, seen, ...requests };
  if (partial) return { status: "unmeasured", kind: "persists", why: `${partial}${notes}`, seen, ...requests };
  return { status: "unmeasured", kind: "persists", why: `"${plan.values.join('", "')}" doesn't show on any page opened again (${[...new Set(measured.map((m) => pathOf(m.url)))].join(", ")}), so it can't be told whether it was kept${notes}`, seen, ...requests };
}

/** A page's counts: its own, or else those of the same page with another query (a "?saved=1" after the save). */
function pageIn(map: Map<string, Map<string, number>>, url: string): Map<string, number> | undefined {
  const exact = map.get(url);
  if (exact) return exact;
  const path = url.split(/[?#]/)[0];
  for (const [k, v] of map) if (k.split(/[?#]/)[0] === path) return v;
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// The page (browser)

/**
 * Runs in the page: its plain text as a person reads it, without what is typed or offered (fields,
 * editors, option lists), what is said for a moment (toasts, alerts, status and live regions), and
 * what is hidden. Open shadow roots are read too. Self-contained.
 */
export function plainText(said?: boolean | "bare"): string {
  // `said`: what the page says for a moment (status, alerts, toasts) is read too; boxes and option lists still aren't.
  // "bare": as the plain text, without the words on buttons too (a row's "Delete Lunch" beside its own "Lunch").
  const BARE = said === "bare" ? ",button,[role=button],[role=menuitem]" : "";
  const SKIP = said === true ? 'input,textarea,select,option,datalist,script,style,noscript,template,svg,[contenteditable]:not([contenteditable="false"]),[role=textbox],[role=searchbox],[role=combobox],[role=listbox],[role=option],[role=tooltip]' : 'input,textarea,select,option,datalist,script,style,noscript,template,svg,[contenteditable]:not([contenteditable="false"]),[role=textbox],[role=searchbox],[role=combobox],[role=listbox],[role=option],[role=alert],[role=alertdialog],[role=status],[role=log],[role=tooltip],[aria-live=polite],[aria-live=assertive],[class*="toast" i],[class*="snackbar" i]' + BARE;
  const blocks = new Map<Element, Element>();
  const blockOf = (el: Element | null): Element | null => {
    if (!el) return null;
    const hit = blocks.get(el);
    if (hit) return hit;
    let b: Element = el;
    for (let x: Element | null = el; x; x = x.parentElement) {
      b = x;
      const d = getComputedStyle(x).display;
      if (!d.startsWith("inline") && d !== "contents") break;
    }
    blocks.set(el, b);
    return b;
  };
  // Text hidden for the eye but kept for screen readers (the "sr-only" clip / 1px trick: "Edit, Lunch"
  // inside a row's button) is not what a person reads: counted, it would show each row's name twice.
  const srOnly = (el: Element): boolean => {
    const cs = getComputedStyle(el);
    if (cs.position !== "absolute" && cs.position !== "fixed") return false;
    if (/rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)/.test(cs.clip)) return true;
    if (/inset\(\s*50%/.test(cs.clipPath)) return true;
    const r = el.getBoundingClientRect();
    return r.width <= 1 && r.height <= 1 && cs.overflow !== "visible";
  };
  const shown = (el: Element): boolean => {
    if (srOnly(el)) return false;
    const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    if (check) {
      if (check.call(el, { visibilityProperty: true })) return true;
      return getComputedStyle(el).display === "contents";
    }
    return el.getClientRects().length > 0;
  };
  const out: string[] = [];
  let lastBlock: Element | null = null;
  let size = 0;
  const walk = (root: Node) => {
    for (let c = root.firstChild; c && size < 300_000; c = c.nextSibling) {
      if (c.nodeType === 3) {
        const t = c.nodeValue ?? "";
        if (!t.trim()) {
          if (t) out.push(" ");
          continue;
        }
        const b = blockOf(c.parentElement);
        if (b !== lastBlock) {
          out.push("\n");
          lastBlock = b;
        }
        out.push(t);
        size += t.length;
      } else if (c.nodeType === 1) {
        const el = c as Element;
        if (el.matches(SKIP) || !shown(el)) continue;
        if (el.shadowRoot) walk(el.shadowRoot);
        walk(el);
      }
    }
  };
  if (document.body) walk(document.body);
  return out.join("");
}

/** The page's visible text now with what it says for a moment (status, alerts, toasts), folded; "" when it can't be read. */
export async function readSaid(page: Page): Promise<string> {
  return fold(await page.evaluate(plainText, true).catch(() => ""));
}

/** The page's plain text without the words on its buttons (plainText "bare"), folded; "" when it can't be read. */
export async function readBare(page: Page): Promise<string> {
  return fold(await page.evaluate(plainText, "bare" as const).catch(() => ""));
}

/** The page's plain text now, folded; "" when it can't be read. Its own frames' text is read too (framesPlain). */
export async function readPlain(page: Page): Promise<string> {
  const own = await page.evaluate(plainText, false).catch(() => "");
  const framed = await framesPlain(page).catch(() => [] as string[]);
  return fold([own, ...framed].join("\n"));
}

/** At most this many of a page's frames are read for its plain text. */
export const FRAMES_READ = 8;

/** The origin of an address, or "" for one that has none. */
const originOf = (url: string) => {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.origin : "";
  } catch {
    return "";
  }
};

/**
 * The plain text of the page's own frames, one string a frame: only a frame from the page's own origin
 * (or one the page wrote itself: srcdoc, about:blank) that is shown, never an advert's or a payment
 * provider's. A code shown in one frame and typed in another is then seen as shown on the page.
 */
export async function framesPlain(page: Page): Promise<string[]> {
  const home = originOf(page.url());
  if (!home) return [];
  const out: string[] = [];
  for (const frame of page.frames().slice(0, 40)) {
    if (out.length >= FRAMES_READ) break;
    if (frame === page.mainFrame() || frame.isDetached() || originOf(ownerAddress(frame)) !== home) continue;
    const el = await frame.frameElement().catch(() => undefined);
    const shown = el ? await el.isVisible().catch(() => false) : false;
    await el?.dispose().catch(() => undefined);
    if (!shown) continue;
    const text = await Promise.race([frame.evaluate(plainText, false).catch(() => ""), new Promise<string>((r) => setTimeout(() => r(""), 1500))]);
    if (text.trim()) out.push(text);
  }
  return out;
}

/**
 * What a page's boxes hold, one per line (a textarea, a text box, an editable area), with each box's
 * label first ("Invoice notes: CM test note"). Sent to the page as source: nothing from outside it.
 */
export function fieldText(): string {
  const out: string[] = [];
  const els = document.querySelectorAll('textarea, input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], input[type=tel], input[type=number], [contenteditable]:not([contenteditable="false"])');
  for (const el of Array.from(els).slice(0, 300)) {
    const h = el as HTMLElement & { value?: string };
    if (!h.getClientRects().length) continue;
    const value = (typeof h.value === "string" && (el.tagName === "TEXTAREA" || el.tagName === "INPUT") ? h.value : h.innerText || "").trim();
    if (!value) continue;
    const id = h.id;
    // A wrapping label's own words, without what its box holds.
    const wrap = h.closest("label");
    let wrapped = "";
    if (wrap) {
      const c = wrap.cloneNode(true) as HTMLElement;
      c.querySelectorAll("textarea, input, select, [contenteditable]").forEach((x) => x.remove());
      wrapped = c.textContent || "";
    }
    const label = (h.getAttribute("aria-label") || (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) || wrapped.trim() || h.getAttribute("placeholder") || h.getAttribute("name") || "a box").replace(/\s+/g, " ").trim().slice(0, 60);
    out.push(`${label}\u0001${value.slice(0, 5000)}`);
  }
  return out.join("\n");
}

/** The page's boxes and what they hold (fieldText): the text folded as readPlain folds, and each box's label. */
export async function readFields(page: Page): Promise<string> {
  const raw = await page.evaluate(fieldText).catch(() => "");
  return raw.split("\n").map((l) => { const [label, value] = l.split("\u0001"); return `${label}\u0001${fold(value ?? "")}`; }).join("\n");
}

/** How often `v` shows in the boxes (readFields), and the label of the first box that holds it. */
export function inFields(fields: string, v: string): { count: number; box?: string } {
  let count = 0;
  let box: string | undefined;
  for (const l of fields.split("\n")) {
    const [label, value] = l.split("\u0001");
    const n = countIn(value ?? "", v);
    if (n && !box) box = label;
    count += n;
  }
  return { count, ...(box ? { box } : {}) };
}

/** Words in an address that mean opening it does something (sends, deletes, pays, signs out). */
const DOES_SOMETHING = /(^|[/_.?=&-])(delete|remove|destroy|logout|log-out|signout|sign-out|unsubscribe|checkout|pay|payment|purchase|buy|order|confirm|callback|oauth|token|verify|activate|reset|save|submit|create|update|approve|accept|cancel|add|add-to-cart|addtocart|join|register|subscribe|follow|unfollow|like|unlike|vote|upvote|rsvp|book|enrol|enroll|archive|toggle|complete|send|invite|claim|redeem|apply)([/_.?=&-]|$)/i;

/** Whether an address may be opened again to look: same site, nothing in it that acts, no value the run typed in its query (a sent GET form). */
export function safeToReopen(url: string, onSite: (u: string) => boolean, typed: readonly string[] = []): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol) || !onSite(url)) return false;
  if (DOES_SOMETHING.test(`${u.pathname}${u.search}`)) return false;
  let q = u.search;
  try {
    q = decodeURIComponent(u.search.replace(/\+/g, " "));
  } catch {
    // read as it is
  }
  const fq = fold(q);
  return !typed.some((v) => v.trim().length >= 2 && fq.includes(fold(v)));
}

/** A switch, checkbox or toggle button named `name`, read: on, off, or not found. */
async function stateOf(page: Page, name: string): Promise<boolean | undefined> {
  for (const role of ["switch", "checkbox", "menuitemcheckbox"] as const) {
    const l = page.getByRole(role, { name });
    if (await l.count().catch(() => 0)) return await l.first().isChecked().catch(() => undefined);
  }
  if (await page.getByRole("button", { name, pressed: true }).count().catch(() => 0)) return true;
  if (await page.getByRole("button", { name, pressed: false }).count().catch(() => 0)) return false;
  // Named some other way (a label around it, the words beside it in its row): the closest by its words.
  return page.evaluate((want) => {
    const f = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    const w = f(want);
    let best: { len: number; on: boolean } | undefined;
    for (const el of document.querySelectorAll<HTMLElement>('[role=switch],[role=checkbox],[role=menuitemcheckbox],input[type=checkbox],[aria-pressed]')) {
      if (!el.getClientRects().length) continue;
      const ids = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
      const own = [el.getAttribute("aria-label"), ...ids.map((id) => document.getElementById(id)?.textContent), el.textContent, ...[...((el as HTMLInputElement).labels ?? [])].map((l) => l.textContent), el.closest("label")?.textContent].map(f).join(" ");
      const row = f(el.parentElement?.textContent);
      const words = own.includes(w) ? own : row.length <= 120 && row.includes(w) ? row : "";
      if (!words) continue;
      const on = el instanceof HTMLInputElement ? el.checked : (el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed")) === "true";
      if (!best || words.length < best.len) best = { len: words.length, on };
    }
    return best?.on;
  }, name).catch(() => undefined);
}

export interface FreshOptions {
  browser: Browser;
  /** The run's context: its cookies and local storage are carried over, nothing else. */
  from: BrowserContext;
  onSite: (url: string) => boolean;
  viewport?: { width: number; height: number } | null;
  /** How long one fresh load is watched for the change (the list loading), ms. */
  watchMs?: number;
  /** Fresh loads of the first page in all, and the pause between them (a slow save), ms. */
  tries?: number;
  retryMs?: number;
  /** Count a reading only once the page's own loading is done (freshLook): set for a delete, where a value's absence is the proof. */
  settle?: boolean;
}

/** How long the site's own loading must have been quiet before an absence read on a page opened again counts, ms. */
export const SETTLE_QUIET_MS = 300;
/**
 * How long a page opened again may take to settle before its watch starts, ms: a slow list fetch (a
 * loaded machine, a slow site) is waited for, and the watch begins only once it has landed. A page
 * still loading at the end of this is read as still loading (never held).
 */
export const SETTLE_CAP_MS = 15_000;
/** The loads that can bring what a page shows: its documents, scripts and fetches (never images, fonts, styles or streams). */
const SHOWING_LOADS = new Set(["document", "script", "xhr", "fetch"]);

/**
 * One page opened again in a fresh context and read until `enough` says so or the watch ends: the
 * counts of `values`, and a toggle's state. Nothing is clicked or typed there. Never off the site.
 */
/**
 * Runs in the page: what its visible password fields look like, to tell a sign-in that stands in for
 * the page from a password box that is part of it (an admin unlock under a list). "" when none shows;
 * "sign-in" when one sits beside a username or email box (a sign-in form); else the page's first
 * heading and the password fields' own names, which the run's page and a page opened again share when
 * the box belongs to the page. Self-contained.
 */
export function passwordFieldsPrint(): string {
  const shown = (el: Element) => (el as HTMLElement).getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const pws = [...document.querySelectorAll("input[type=password]")].filter(shown) as HTMLInputElement[];
  if (!pws.length) return "";
  const ACCOUNT = /user|e-?mail|login|account|identifier|phone/i;
  for (const pw of pws) {
    const box = pw.closest("form") ?? pw.parentElement;
    for (const f of box?.querySelectorAll("input") ?? []) {
      const i = f as HTMLInputElement;
      if (i === pw || !shown(i) || /^(hidden|password|checkbox|radio|submit|button)$/i.test(i.type)) continue;
      if (i.type === "email" || ACCOUNT.test(`${i.name} ${i.id} ${i.autocomplete} ${i.getAttribute("aria-label") ?? ""} ${i.placeholder} ${i.labels?.[0]?.textContent ?? ""}`)) return "sign-in";
    }
  }
  const h = document.querySelector("h1, [role=heading][aria-level='1']")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return `${h}\n${pws.map((p) => `${p.id}|${p.name}|${p.getAttribute("aria-label") ?? ""}|${p.labels?.[0]?.textContent?.trim() ?? ""}`).join("\n")}`;
}

/**
 * Whether a password box on a page opened again is part of the page, not a sign-in in its place: the
 * run's own page at that address shows the same password boxes under the same heading, and neither is
 * a sign-in form. Pure.
 */
export function passwordPartOfPage(fresh: string, run: string | undefined): boolean {
  if (!fresh || fresh === "sign-in" || run === undefined) return false;
  const heading = fresh.split("\n")[0] ?? "";
  return run === fresh && heading.trim().length > 0;
}

/** How long a sign-in form on a page opened again is watched before it counts as asking to sign in, ms. */
export const SIGN_IN_GRACE_MS = 4000;

/** The password boxes of the run's own open page at this address (passwordFieldsPrint), or null when none of its pages is there. */
async function runPagePrint(from: BrowserContext, url: string): Promise<string | null> {
  const there = from.pages().find((p) => !p.isClosed() && urlKey(p.url()) === urlKey(url));
  if (!there) return null;
  return there.evaluate(passwordFieldsPrint).catch(() => null);
}

export async function freshLook(url: string, values: readonly string[], toggle: string | undefined, enough: (m: Measured) => boolean, o: FreshOptions & { tries: number }): Promise<Measured | { unmeasured: string }> {
  // With IndexedDB: a site that keeps its sign-in there would ask to sign in on every page opened again.
  const state = await o.from.storageState({ indexedDB: true }).catch(() => o.from.storageState()).catch(() => undefined);
  const ctx = await o.browser.newContext({ ...(state ? { storageState: state } : {}), ...(o.viewport ? { viewport: o.viewport } : {}), serviceWorkers: "block", acceptDownloads: false });
  // A value the browser itself keeps (a draft in local storage or IndexedDB) may refill a box on load:
  // a box holding it then shows a draft, not a save.
  const kept = state ? fold(JSON.stringify(state.origins ?? [])) : "";
  const stored = values.filter((v) => kept && countIn(kept, v) > 0);
  try {
    // The fresh look sees inside closed shadow roots as the run did.
    await seeShadowRoots(ctx);
    const page = await ctx.newPage();
    page.on("dialog", (d) => void d.dismiss().catch(() => {}));
    // The site's own loads still unanswered: a list drawn from a fetch shows nothing until it lands, however slow the machine.
    const loading = new Set<import("playwright").Request>();
    let quietSince = Date.now();
    page.on("request", (r) => {
      if (SHOWING_LOADS.has(r.resourceType()) && o.onSite(r.url())) loading.add(r);
    });
    const answered = (r: import("playwright").Request) => {
      if (loading.delete(r) && !loading.size) quietSince = Date.now();
    };
    page.on("requestfinished", answered);
    page.on("requestfailed", answered);
    const settled = () => !o.settle || (loading.size === 0 && Date.now() - quietSince >= SETTLE_QUIET_MS);
    await page.route("**/*", (route) => {
      const r = route.request();
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) {
        if (!o.onSite(r.url())) return route.abort("blockedbyclient");
        return route.continue({ headers: { ...r.headers(), "cache-control": "no-cache", pragma: "no-cache" } });
      }
      return route.continue();
    });
    let last: Measured | { unmeasured: string } = { unmeasured: "it couldn't be opened" };
    /** The run's own page's password boxes at this address (passwordFieldsPrint), read once; null when no run page is there. */
    let runPrint: string | null | undefined;
    for (let attempt = 0; attempt < o.tries; attempt++) {
      if (attempt) await page.waitForTimeout(o.retryMs ?? 1500);
      loading.clear();
      const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch((e: unknown) => e as Error);
      if (res instanceof Error) {
        last = { unmeasured: `it couldn't be opened again (${res.message.split("\n")[0]})` };
        continue;
      }
      if (res && res.status() >= 400) {
        last = { unmeasured: `opening it again answered ${res.status()}` };
        continue;
      }
      if (!o.onSite(page.url())) {
        last = { unmeasured: "it went off the site when opened again" };
        continue;
      }
      const watch = o.watchMs ?? 2500;
      let until = Date.now() + watch;
      // A delete's reading counts only once settled: until the page's own loading is done the deadline is
      // the settle cap, and the watch starts from the first settled reading, so a slow fetch never eats it.
      const settleUntil = Date.now() + SETTLE_CAP_MS;
      let settledOnce = !o.settle;
      // A page that shows its sign-in form while it checks the session (then moves on) is waited out.
      const signInUntil = Date.now() + SIGN_IN_GRACE_MS;
      for (;;) {
        let signIn = await page.locator("input[type=password]").evaluateAll((els) => els.some((e) => (e as HTMLElement).getClientRects().length > 0)).catch(() => false);
        // A password box the run's own page shows too at this address (an unlock box under the list) is the page's, not a sign-in.
        if (signIn) {
          runPrint ??= await runPagePrint(o.from, page.url());
          if (passwordPartOfPage(await page.evaluate(passwordFieldsPrint).catch(() => ""), runPrint ?? undefined)) signIn = false;
        }
        if (signIn) {
          if (Date.now() < signInUntil) {
            await page.waitForTimeout(300);
            continue;
          }
          last = { unmeasured: "opened again, it asked to sign in" };
          break;
        }
        const calm = settled();
        const text = await readPlain(page);
        const counts = Object.fromEntries(values.map((v) => [v, countIn(text, v)]));
        const st = toggle ? await stateOf(page, toggle) : undefined;
        const boxText = values.length ? await readFields(page) : "";
        const inBoxes = values.map((v) => [v, inFields(boxText, v)] as const);
        const fields = Object.fromEntries(inBoxes.map(([v, f]) => [v, f.count]));
        const boxes = Object.fromEntries(inBoxes.flatMap(([v, f]) => (f.box ? [[v, f.box]] : [])));
        const bareText = values.length ? await readBare(page) : "";
        const bare = Object.fromEntries(values.map((v) => [v, countIn(bareText, v)]));
        const m: Measured = { url: urlKey(page.url()), counts, ...(values.length ? { bare } : {}), ...(st !== undefined ? { state: st } : {}), ...(values.length ? { fields } : {}), ...(Object.keys(boxes).length ? { boxes } : {}), ...(stored.length ? { stored } : {}), ...(calm && settled() ? {} : { unsettled: true as const }) };
        last = m;
        // Only the run's own values are compared: a live page's ticking never decides anything.
        if (!m.unsettled && enough(m)) return m;
        if (!settledOnce && !m.unsettled) {
          settledOnce = true;
          until = Date.now() + watch;
        }
        if (Date.now() >= (settledOnce ? until : settleUntil)) break;
        await page.waitForTimeout(300);
      }
    }
    return last;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export interface ProveOptions extends FreshOptions {
  goal: string;
  acts: readonly ProofAct[];
  readings: readonly Reading[];
  requests: readonly WriteRequest[];
  /** Where the run ended. */
  endUrl: string;
  /** When the last action ended (ms): the fresh look waits until a moment after it. */
  lastActionAt: number;
  /** The wait after the last action before looking, so an optimistic row that rolls back is gone. */
  settleMs?: number;
  /** At most this many pages are opened again. */
  maxPages?: number;
  /** The run's page as it ended, plain text folded (readPlain): what it showed after the last press. */
  endText?: string;
  /** The page loads each press caused (WriteWatch.navs): an address reached by a plain GET at or after the save is never opened again. */
  navigations?: readonly PressNav[];
  /** This run's own marker (marker.ts), when its made-up values carry one. */
  marker?: Marker;
  /**
   * Where the record should show besides the pages the run read: the address the test started on, and
   * the site's own links whose words name what the goal makes ("add an invoice" → "Invoices", "a contact" →
   * "Contacts"). Looked at after the run's end page and the pages that can tell, before the rest.
   */
  listPages?: readonly string[];
  /** What to look for, when the caller knows better than the goal and the actions (checkedProofPlans): used as is. */
  plan?: ProofPlan;
}

/** Words of a goal that can name a list: not the asking and doing words around them. */
const NOT_A_THING = new Set(["please", "could", "would", "should", "can", "will", "for", "with", "the", "and", "then", "that", "this", "them", "some", "any", "one", "new", "add", "adds", "adding", "create", "make", "save", "enter", "record", "log", "put", "manual", "manually", "test", "tests", "testing", "check", "sure", "works", "work", "working", "page", "form", "button", "open", "into", "onto", "from", "have", "has", "just", "let", "lets", "see", "want", "need", "able", "try"]);
const stem = (w: string) => w.toLowerCase().replace(/(ies)$/, "y").replace(/(ses|xes|zes|ches|shes)$/, (m) => m.slice(0, -2)).replace(/s$/, "");
/** The goal's nouns, stemmed: what a list link would be named after. */
export function goalThings(goal: string): string[] {
  return [...new Set(goal.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !NOT_A_THING.has(w)).map(stem))];
}
/** Links (words and address) whose words name one of the goal's things: the site's own list of them. */
export function listLinks(goal: string, links: readonly { text: string; href: string }[]): string[] {
  const things = new Set(goalThings(goal));
  if (!things.size) return [];
  return [...new Set(links.filter((l) => l.text.length <= 40 && l.text.split(/[^A-Za-z]+/).some((w) => w && things.has(stem(w)))).map((l) => l.href))];
}

/** Words on a nav control that mean it does something, not only shows a list: never pressed to look. */
const NAV_ACTS = /\b(add|new|create|make|delete|remove|save|submit|send|post|pay|buy|order|import|upload|export|edit|sign|log|join|invite|share|archive|reset|clear|undo|run|start|stop|connect|sync)\b/i;

/**
 * The site's own lists of what the goal makes, reached by a nav button rather than a link (a single-page
 * app's sidebar: "Invoices" is a button that changes the address in code). In `ctx` (a copy of the run's
 * cookies, never the run's page): opens `start`, presses at most `max` buttons, tabs or menu items outside
 * any form whose short name names one of the goal's things and no doing word, and keeps each new same-site
 * address that is safe to open again, with its words then. Nothing is typed; nothing in a form is pressed.
 */
/** How long a page opened to find the goal's list is watched for its menu to be drawn, ms. */
export const NAV_WAIT_MS = 8000;

export async function listsByButtons(ctx: BrowserContext, start: string, goal: string, onSite: (u: string) => boolean, max = 2, say: (words: string) => void = () => {}): Promise<{ url: string; text: string }[]> {
  const things = new Set(goalThings(goal));
  if (!things.size) {
    say("the goal and its step name nothing a list could be named after");
    return [];
  }
  const out: { url: string; text: string }[] = [];
  const tab = await ctx.newPage();
  tab.on("dialog", (d) => void d.dismiss().catch(() => {}));
  try {
    await tab.goto(start, { waitUntil: "load", timeout: 10_000 });
    const SEL = "button, [role=link], [role=tab], [role=menuitem]";
    const readNames = () => tab.locator(SEL).evaluateAll((els) => els.map((e) => {
      const h = e as HTMLElement;
      const inForm = Boolean(h.closest("form") || (h as HTMLButtonElement).form);
      const name = (h.getAttribute("aria-label") || h.getAttribute("data-tip") || h.getAttribute("title") || h.textContent || "").replace(/\s+/g, " ").trim();
      return { name, ok: !inForm && !(h as HTMLButtonElement).disabled && h.getClientRects().length > 0 };
    })).catch(() => [] as { name: string; ok: boolean }[]);
    const names = await readNames();
    // The words come in order of weight (the step's own title first): a button named after an earlier one is pressed first.
    const order = [...things];
    const rank = (name: string) => Math.min(...name.split(/[^A-Za-z]+/).filter(Boolean).map((w) => order.indexOf(stem(w))).filter((k) => k >= 0));
    const pick = (list: typeof names) => list.map((n, i) => ({ ...n, i })).filter((n) => n.ok && n.name.length <= 40 && !NAV_ACTS.test(n.name) && n.name.split(/[^A-Za-z]+/).some((w) => w && things.has(stem(w)))).sort((a, b) => rank(a.name) - rank(b.name));
    let picks = pick(names);
    // An app that draws its menu after it checks the session (a sign-in form for a moment, then the shell): waited for.
    for (const until = Date.now() + NAV_WAIT_MS; !picks.length && Date.now() < until; ) {
      await tab.waitForTimeout(400);
      picks = pick(await readNames());
    }
    if (!picks.length) say(`no button in the site's menu is named like ${[...things].map((t) => `"${t}"`).join(" or ")} (on ${pathOf(tab.url())})`);
    const seen = new Set<string>([urlKey(tab.url())]);
    for (const p of picks.slice(0, max)) {
      if (out.length) {
        await tab.goto(start, { waitUntil: "load", timeout: 10_000 });
        for (const until = Date.now() + NAV_WAIT_MS; Date.now() < until && !(await readNames())[p.i]?.ok; ) await tab.waitForTimeout(400);
      }
      const before = tab.url();
      await tab.locator(SEL).nth(p.i).click({ timeout: 3000 }).catch(() => {});
      await tab.waitForURL((u) => u.href !== before, { timeout: 3000 }).catch(() => {});
      await tab.waitForTimeout(800);
      const at = urlKey(tab.url());
      if (seen.has(at) || !onSite(tab.url()) || !safeToReopen(tab.url(), onSite)) {
        say(`"${p.name}" in the site's menu led to no new page that can be opened again (${pathOf(tab.url())})`);
        continue;
      }
      say(`"${p.name}" in the site's menu leads to ${pathOf(at)}: it is looked at again after the save`);
      seen.add(at);
      out.push({ url: at, text: await readPlain(tab) });
    }
  } finally {
    await tab.close().catch(() => {});
  }
  return out;
}

/**
 * Addresses that opening again could do something again: reached by a plain page load (a GET link,
 * a GET form) from a press at or after `since`, when that press sent no write of its own (POST, PUT,
 * fetch) and the load wasn't a redirect from one. A cart's "?add-to-cart=7", a "/classes/join?id=3".
 */
export function actedByLoad(navs: readonly PressNav[], requests: readonly WriteRequest[], since: number): Set<string> {
  const out = new Set<string>();
  for (const n of navs) {
    if (n.seq < since || n.viaWrite) continue;
    if (requests.some((w) => w.seq === n.seq && !w.late)) continue;
    out.add(n.url);
  }
  return out;
}

/**
 * The proof of a write: the plan fixed from the goal and the actions, the "before" from the run's own
 * readings, then fresh loads of where the run ended and of the pages it read before the save (newest
 * first, safe ones only), until one shows the change or the budget is spent.
 */
/** A value shaped like a code a page gives to type back ("TAB-88421", "X7K2", "SAVE20"), not a name or title. */
export const codeShaped = (v: string) => {
  const t = v.trim();
  return t.length >= 3 && t.length <= 40 && !/\s/.test(t) && (/\d/.test(t) ? /[a-z]/i.test(t) || t.length >= 4 : /^[A-Z][A-Z_-]{3,}$/.test(t));
};

/**
 * One-character values typed box after box (a code split over 4 to 12 boxes), each run read as the one
 * value it is ("4", "9", "3", "0" → "4930"), with the number of its first action. Other actions between
 * (a click on the next box, a Tab) don't break a run; any other value given does.
 */
export function splitCodeRuns(acts: readonly ProofAct[]): { value: string; first: number; seqs: number[] }[] {
  const out: { value: string; first: number; seqs: number[] }[] = [];
  let run: ProofAct[] = [];
  const close = () => {
    if (run.length >= 4 && run.length <= 12) out.push({ value: run.map((a) => a.value!.trim()).join(""), first: run[0]!.seq, seqs: run.map((a) => a.seq) });
    run = [];
  };
  for (const a of acts) {
    if (!gives(a)) continue;
    const one = (a.type === "fill" || a.type === "type") && !SEARCHING.test(a.role ?? "") && /^[\p{L}\p{N}]$/u.test((a.value ?? "").trim());
    if (one) run.push(a);
    else close();
  }
  close();
  return out;
}

/**
 * Every value the run typed was a code it copied from the page (shown on a page it read before typing
 * it, not named in the goal, code-shaped), a code split over one-character boxes read as one: nothing
 * of the run's own was kept, so there is nothing to look for again. False when anything else was given.
 */
export function copiedCodesOnly(goal: string, acts: readonly ProofAct[], readings: readonly Reading[]): boolean {
  const runs = splitCodeRuns(acts);
  const inRun = new Set(runs.flatMap((r) => r.seqs));
  const given = acts.filter((a) => gives(a) && !inRun.has(a.seq));
  // Anything else given (a box ticked, an option chosen, words typed that aren't a code) is the run's own.
  if (given.some((a) => !(a.type === "fill" || a.type === "type"))) return false;
  const values = [...runs.map(({ value, first }) => ({ value, first })), ...given.map((a) => ({ value: (a.value ?? "").trim(), first: a.seq }))];
  if (!values.length) return false;
  const goalFolded = fold(goal);
  return values.every((v) => codeShaped(v.value) && !goalFolded.includes(fold(v.value)) && readings.some((r) => r.seq <= v.first && countIn(r.text, v.value) >= 1));
}

export async function proveWrite(o: ProveOptions): Promise<WriteProof> {
  const plan = o.plan ?? proofPlan(o.goal, o.acts);
  const fresh = plan.kind === "persists" && plan.from === "typed" && typedIntoEmpty(plan.values, o.acts, o.readings);
  const p = await proveWriteAs(o, plan);
  return fresh && p.status !== "held" ? { ...p, freshBox: true } : p;
}

async function proveWriteAs(o: ProveOptions, plan: ProofPlan): Promise<WriteProof> {
  // Nothing to look for again: a code the page showed, typed back (split over boxes, say), is still said so.
  if (plan.kind === "none") {
    const p = judgeProof(plan, new Map(), [], { requests: o.requests });
    return copiedCodesOnly(o.goal, o.acts, o.readings) ? { ...p, copiedOnly: true } : p;
  }
  const values = plan.kind === "toggle" ? [] : plan.values;
  const before = baselines(o.readings, values, plan.since);
  // What each page's boxes held before the run typed (readings carry them): a note kept only in its box.
  const fieldBefore = new Map<string, Map<string, number>>();
  for (const r of o.readings) {
    if (r.seq > plan.since || r.fields === undefined) continue;
    const m = fieldBefore.get(r.url) ?? new Map<string, number>();
    for (const v of values) m.set(v, Math.max(m.get(v) ?? 0, inFields(r.fields, v).count));
    fieldBefore.set(r.url, m);
  }
  if (plan.kind === "toggle") for (const r of o.readings) if (r.seq <= plan.since && !before.has(r.url)) before.set(r.url, new Map());
  const typed = o.acts.flatMap((a) => (a.type === "fill" || a.type === "type" || a.type === "select" ? [a.value ?? ""] : []));
  // What the run saw live after the press (later readings, and the page as the run ended).
    const lateReadings = [...o.readings.filter((r) => r.seq > plan.since), ...(o.endText !== undefined ? [{ seq: Number.MAX_SAFE_INTEGER, url: urlKey(o.endUrl), text: o.endText }] : [])];
  const after = new Map<string, Map<string, number>>();
  for (const r of lateReadings) {
    const m = after.get(r.url) ?? new Map<string, number>();
    for (const v of values) m.set(v, Math.max(m.get(v) ?? 0, countIn(r.text, v)));
    after.set(r.url, m);
  }
  // Where to look: where the run ended first, then the pages that can tell (the value showed there
  // before the save, or the run saw it there after), then the other pages read before the save, newest first.
  const shows = (m: Map<string, number> | undefined) => Boolean(m && [...m.values()].some((n) => n >= 1));
  const recent = [...new Set([...o.readings].sort((a, b) => b.seq - a.seq).map((r) => r.url))];
  const telling = recent.filter((u) => shows(before.get(u)) || shows(after.get(u)));
  const acted = actedByLoad(o.navigations ?? [], o.requests, plan.since);
  const endUrl = urlKey(o.endUrl);
  // The end page's address carries a value the proof looks for in its query (a save that answered with a
  // redirect to "?flash=Saved: <text>"), after a write: what that page showed of it, the flash line included,
  // is what the run saw there after the save, read on the same page with the query dropped. A fresh load
  // of the page without the query must show it kept; the address's own words never prove a save.
  const echoed = values.filter((v) => queryCarries(endUrl, v));
  const wrote = o.requests.some((r) => r.seq >= plan.since && !r.analytics);
  const bare = echoed.length && wrote ? urlKey(withoutQuery(endUrl)) : undefined;
  if (bare) {
    const endPage = o.from.pages().find((p) => !p.isClosed() && urlKey(p.url()) === endUrl);
    const said = endPage ? await readSaid(endPage).catch(() => "") : "";
    const m = after.get(bare) ?? new Map<string, number>();
    for (const v of echoed) m.set(v, Math.max(m.get(v) ?? 0, countIn(said, v), pageIn(after, endUrl)?.get(v) ?? 0));
    after.set(bare, m);
  }
  const candidates = [...new Set([endUrl, ...(bare ? [bare] : []), ...telling, ...(o.listPages ?? []).map(urlKey), ...recent])].filter((u) => !acted.has(u) && safeToReopen(u, o.onSite, typed)).slice(0, o.maxPages ?? 4);
  // Copied from the page: typed, not named by the goal, on a page before the run typed it, and shaped like a
  // code (an access code, a coupon the page shows: one word, short, with a digit or in capitals). A name or
  // a title the page already lists ("Jane Smith" added twice) is a record, never a copied code: its count
  // must still rise, so a save that failed quietly can't hide behind a row that was already there.
  const goalFolded = fold(o.goal);
  const copied = plan.kind === "persists" ? plan.values.filter((v) => codeShaped(v) && !goalFolded.includes(fold(v)) && Math.max(0, ...[...before.values()].map((x) => x.get(v) ?? 0)) >= 1) : [];
  const bareBefore = new Map<string, Map<string, number>>();
  if (plan.kind === "gone") {
    for (const r of o.readings) {
      if (r.seq > plan.since || r.bare === undefined) continue;
      const m = bareBefore.get(r.url) ?? new Map<string, number>();
      for (const v of values) m.set(v, Math.max(m.get(v) ?? 0, countIn(r.bare, v)));
      bareBefore.set(r.url, m);
    }
  }
  const judgeO = { requests: o.requests, after, endUrl, fieldBefore, bareBefore, ...(copied.length ? { copied } : {}), ...(o.marker ? { marker: o.marker } : {}) };
  const allCopied = plan.kind === "persists" && plan.values.length > 0 && copied.length === plan.values.length;
  const tagged = (p: WriteProof): WriteProof => (allCopied && p.status === "unmeasured" ? { ...p, copiedOnly: true } : p);
  const wait = o.lastActionAt + (o.settleMs ?? 1200) - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const enough = (m: Measured): boolean => {
    if (plan.kind === "toggle") return m.state !== undefined && m.state === plan.on;
    const b = pageIn(before, m.url);
    if (plan.kind === "gone") return Boolean(b && plan.values.some((v) => ((b.get(v) ?? 0) >= 1 && (m.counts[v] ?? 0) === (b.get(v) ?? 0) - 1) || goneByRow(v, b.get(v) ?? 0, m.counts[v] ?? 0, pageIn(bareBefore, m.url)?.get(v), m.bare?.[v])));
    const shown = (v: string) => (b ? (m.counts[v] ?? 0) > (b.get(v) ?? 0) : (m.counts[v] ?? 0) >= 1 && Math.max(0, ...[...before.values()].map((x) => x.get(v) ?? 0)) === 0);
    const boxed = (v: string) => (m.fields?.[v] ?? 0) > (pageIn(fieldBefore, m.url)?.get(v) ?? 0) && !m.stored?.includes(v) && Boolean(pageIn(fieldBefore, m.url));
    return plan.kind === "persists" && plan.all ? plan.values.every(shown) : plan.values.some((v) => shown(v) || boxed(v));
  };
  const measured: Measured[] = [];
  const unmeasured: string[] = [];
  for (const [i, url] of candidates.entries()) {
    // A slow save is waited for (a second fresh load) only where the page can tell, and only on a page
    // the run read before the save: a page first reached after a press is loaded once, never twice.
    const tells = (i === 0 || telling.includes(url)) && before.has(url);
    const m = await freshLook(url, values, plan.kind === "toggle" ? plan.name : undefined, enough, { ...o, ...(plan.kind === "gone" ? { settle: true } : {}), tries: tells ? (o.tries ?? 2) : 1, watchMs: tells ? (o.watchMs ?? 2000) : Math.min(o.watchMs ?? 2000, 1200) }).catch((e: unknown) => ({ unmeasured: e instanceof Error ? e.message.split("\n")[0]! : String(e) }));
    if ("unmeasured" in m) {
      unmeasured.push(`${pathOf(url)}: ${m.unmeasured}`);
      continue;
    }
    measured.push(m);
    const verdict = judgeProof(plan, before, [m], judgeO);
    // A strong proof ends the search; a weak one (a page first seen after the save) looks on, for a
    // page read before the save that shows the rise.
    if (verdict.status === "held" && verdict.strength === "strong") return judgeProof(plan, before, measured, judgeO);
  }
  if (!candidates.length) unmeasured.push("no page the run saw can be opened again safely");
  return tagged(judgeProof(plan, before, measured, { ...judgeO, unmeasured }));
}

// ---------------------------------------------------------------------------------------------
// The save request (support only)

/** Why a JSON answer reads as a failure though its status may be 200: GraphQL errors, ok:false… */
export function errorShape(body: unknown): string | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const b = body as Record<string, unknown>;
  if (Array.isArray(b.errors) && b.errors.length) return "errors in its body";
  if (b.ok === false || b.success === false) return `${b.ok === false ? "ok" : "success"}: false in its body`;
  if (typeof b.status === "string" && /^(error|fail(ed|ure)?)$/i.test(b.status)) return `status "${b.status}" in its body`;
  if ((typeof b.error === "string" && b.error.trim()) || (b.error && typeof b.error === "object")) return "an error in its body";
  return undefined;
}

/**
 * The write requests each press causes (anything but GET, HEAD and OPTIONS, on the site), with their
 * answers: a status, and an error shape read from a small JSON body. Support only.
 */
/** A file a page loads to show itself (an image, a font, a style, a script, a media file, a manifest): its address ends in one of these. */
const STATIC_FILE = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?|css|m?js|cjs|map|woff2?|ttf|otf|eot|mp4|webm|ogg|ogv|mp3|wav|m4a|aac|flac|json|webmanifest|txt|xml|pdf|wasm|html?)$/i;

/**
 * Whether a GET of this resource type at this address is the page talking to a server (one that may keep
 * something on a GET): any fetch or XHR; an image, script, ping or other subresource only when its address
 * is no file (no file ending, not under a framework's own "_"-folder such as /_next/): a tracking pixel
 * file or a picture shown is never one, an image asked of "/cart/add?id=3" is. Pure.
 */
export function talkingGet(type: string, url: string): boolean {
  if (/^(fetch|xhr)$/.test(type)) return true;
  if (!/^(image|script|ping|other|media)$/.test(type)) return false;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  if (!/^\/./.test(path) || STATIC_FILE.test(path) || /(^|\/)_[^/]*\//.test(path)) return false;
  return true;
}

/** The address of the top page a request was made from (its tab's main frame), or "" when it can't be read. */
function topUrl(r: Request): string {
  try {
    return r.frame().page()?.mainFrame().url() ?? r.frame().url();
  } catch {
    return "";
  }
}

/**
 * A POST to another registrable domain (act.ts siteOf) than the top page's that carries nothing at all (an empty body, no query):
 * an ad's or a timing script's ping, never the save of anything the run did (a save carries what it
 * keeps). PUT, PATCH and DELETE, and any write with a body, stay writes. Pure.
 */
export function foreignPing(method: string, u: URL, body: string, top: string): boolean {
  if (!/^POST$/i.test(method) || body.trim() !== "" || u.search.length > 1) return false;
  let host: string;
  try {
    host = new URL(top).hostname;
  } catch {
    return false;
  }
  return Boolean(host) && siteOf(host) !== siteOf(u.hostname);
}

export class WriteWatch {
  readonly list: WriteRequest[] = [];
  /** Writes to another host than the site's, answered or not (never analytics): read only to say where a save went. */
  readonly elsewhere: WriteRequest[] = [];
  /** The main frame's page loads each press caused. */
  readonly navs: PressNav[] = [];
  private seq = -1;
  /** The last press: requests after its action ends, before the next, are its late ones (a retry). */
  private lastSeq = -1;
  private readonly byRequest = new Map<Request, WriteRequest>();
  private readonly offs: (() => void)[] = [];
  /** The first page is still loading (`loading`, until loaded()): a write the page sends now is kept in atLoad, not early. */
  private loading: boolean;
  /** The address of the link the press now under way pressed: an address change to it with no page load is its new view. */
  private link: string | undefined;
  constructor(page: Page, onSite: (url: string) => boolean, o: { loading?: boolean } = {}) {
    this.loading = Boolean(o.loading);
    const start = (r: Request) => {
      const seq = this.seq >= 0 ? this.seq : this.lastSeq;
      if (seq < 0) {
        // Before any press: a write the page sends by itself (a heartbeat, a poll), kept with its body, so only the
        // same request later is the page's own: never another one to the same address (a save to a GraphQL endpoint).
        const own = this.loading ? this.atLoad : this.early;
        try {
          if (!/^(GET|HEAD|OPTIONS)$/i.test(r.method()) && own.length < 200) {
            const u = new URL(r.url());
            own.push(withBody({ seq, method: r.method().toUpperCase(), path: u.pathname, ...(onSite(r.url()) ? {} : { host: u.hostname }) }, r.postData() ?? ""));
          }
        } catch {
          // an address that can't be read
        }
        return;
      }
      const late = this.seq < 0;
      const order = this.order++;
      let main = false;
      try {
        main = r.isNavigationRequest() && r.frame() === page.mainFrame();
      } catch {
        main = false;
      }
      if (main && !late && /^GET$/i.test(r.method()) && this.navs.length < 200) {
        let viaWrite = false;
        for (let x = r.redirectedFrom(); x; x = x.redirectedFrom()) if (!/^(GET|HEAD)$/i.test(x.method())) viaWrite = true;
        this.navs.push({ seq, url: urlKey(r.url()), ...(viaWrite ? { viaWrite } : {}), order });
      }
      if (/^(GET|HEAD|OPTIONS)$/i.test(r.method())) {
        // A GET a press's script sent (fetch, XHR, or an image, script or ping it asked for at an address that
        // isn't a file: new Image().src = "/cart/add?id=3"): a server may write on one, so it is kept as a sign the page talks to one.
        if (!main && /^GET$/i.test(r.method()) && talkingGet(r.resourceType(), r.url()) && !DEV_TOOLING.test(r.url()) && this.reads.length < 200) {
          try {
            if (!NOT_A_SAVE_HOST.test(new URL(r.url()).hostname)) this.reads.push({ seq, url: r.url(), ...(late ? { late } : {}) });
          } catch {
            // an address that can't be read
          }
        }
        return;
      }
      if (this.list.length >= 200) return;
      let body = "";
      try {
        body = r.postData() ?? "";
      } catch {
        body = "";
      }
      const counting = plainlyAnalytics(r.method(), r.url(), body);
      if (counting && this.analyticsUrls.size < 200) this.analyticsUrls.add(r.url());
      let ok = false;
      try {
        ok = onSite(r.url());
      } catch {
        ok = false;
      }
      if (!ok) {
        try {
          const u = new URL(r.url());
          if (/^https?:$/.test(u.protocol) && !counting && !foreignPing(r.method(), u, body, topUrl(r)) && this.elsewhere.length < 200) {
            const w: WriteRequest = { seq, method: r.method(), path: u.pathname, host: u.hostname, ...(late ? { late } : {}), ...(r.resourceType() === "ping" ? { beacon: true as const } : {}), order };
            this.elsewhere.push(w);
            this.byRequest.set(r, w);
            withBody(w, body);
          }
        } catch {
          // an address that can't be read
        }
        return;
      }
      const beacon = r.resourceType() === "ping";
      const w: WriteRequest = { seq, method: r.method(), path: pathOf(r.url()).split("?")[0]!, ...(late ? { late } : {}), ...(counting ? { analytics: true as const } : {}), ...(beacon ? { beacon } : {}), order };
      this.list.push(w);
      this.byRequest.set(r, w);
      withBody(w, body);
    };
    const answered = async (res: Response) => {
      const w = this.byRequest.get(res.request());
      if (!w) return;
      w.status = res.status();
      if (w.status >= 400) w.failed = `status ${w.status}`;
      const type = res.headers()["content-type"] ?? "";
      if (!w.failed && /json/i.test(type)) {
        const text = await res.text().catch(() => "");
        if (text.length < 100_000) {
          try {
            const shape = errorShape(JSON.parse(text));
            if (shape) w.failed = `${w.status} with ${shape}`;
          } catch {
            // not JSON after all
          }
        }
      }
    };
    const lost = (r: Request) => {
      const w = this.byRequest.get(r);
      if (w && w.status === undefined) w.failed = "nothing (the request failed)";
    };
    const onRes = (res: Response) => void answered(res);
    // A pressed link that changed the address to its own with no page load (a single-page app's route): its new view.
    const moved = (f: Frame) => {
      if (this.seq < 0 || !this.link || f !== f.page().mainFrame() || this.views.length >= 200) return;
      const url = urlKey(f.url());
      if (urlKey(this.link) === url) this.views.push({ seq: this.seq, url, order: this.order++ });
    };
    // Each tab as itself (`page` may be a Proxy for whichever is shown); add() listens on another.
    this.listen = (p: Page) => {
      let real = p;
      try {
        real = p.mainFrame().page() ?? p;
      } catch {
        real = p;
      }
      if (this.pages.includes(real)) return;
      this.pages.push(real);
      this.given.push(p);
      watchSockets(real);
      real.on("request", start);
      real.on("response", onRes);
      real.on("requestfailed", lost);
      real.on("framenavigated", moved);
      this.offs.push(() => real.off("request", start), () => real.off("response", onRes), () => real.off("requestfailed", lost), () => real.off("framenavigated", moved));
    };
    this.listen(page);
  }
  /** The next request's or page load's place in the run's order. */
  private order = 0;
  /** Writes the page sent before any press, with their bodies: its own timer's, never a press's save. */
  readonly early: WriteRequest[] = [];
  /** Writes the page sent as its first page loaded (before loaded()), kept as early's are: only a look-only goal is excused by them. */
  readonly atLoad: WriteRequest[] = [];
  /** The address changes a pressed link made to its own address with no page load (a single-page app's route), as page loads of that press. */
  readonly views: PressNav[] = [];
  private readonly pages: Page[] = [];
  /** The pages as they were given (a Proxy for whichever tab is shown, say): their sockets are kept under that. */
  private readonly given: Page[] = [];
  private readonly listen: (p: Page) => void;
  /** GETs a press's script sent (fetch, XHR; not analytics hosts, not the dev server's own): a sign the page talks to a server, which may write on one. */
  readonly reads: { seq: number; url: string; late?: boolean }[] = [];
  /** Addresses of writes read as plainly analytics (plainlyAnalytics): what the page fetched from them isn't talk to a server that keeps anything. */
  readonly analyticsUrls = new Set<string>();
  /** When each press began, in order: a socket frame is the press's that began last before it was sent. */
  private readonly marks: { seq: number; at: number }[] = [];
  /**
   * Data frames the run's pages sent over a WebSocket (not the dev server's own) from the first press on,
   * each with the press it followed: a site may save over a socket, so each is a write sent.
   */
  get sent(): { seq: number; url: string }[] {
    if (!this.marks.length) return [];
    const first = this.marks[0]!.at;
    const out: { seq: number; url: string }[] = [];
    const seen = new Set<SocketFrame>();
    for (const p of [...this.given, ...this.pages]) {
      for (const f of framesByPage.get(p) ?? []) {
        if (seen.has(f) || f.at < first || DEV_TOOLING.test(f.url)) continue;
        seen.add(f);
        let seq = this.marks[0]!.seq;
        for (const m of this.marks) if (m.at <= f.at) seq = m.seq;
        out.push({ seq, url: f.url });
      }
    }
    return out;
  }
  /** A save sent from another tab of the run (a window the page opened) is kept too. */
  add(p: Page): void {
    this.listen(p);
  }
  /** The first page has loaded: writes the page sends from now on, before any press, are early ones. */
  loaded(): void {
    this.loading = false;
  }
  /** Requests from now on are action `seq`'s. `link`: the address of the link it presses, when it presses one. */
  begin(seq: number, link?: string): void {
    this.seq = seq;
    this.lastSeq = seq;
    this.link = link;
    if (this.marks.length < 2000) this.marks.push({ seq, at: Date.now() });
  }
  end(): void {
    this.seq = -1;
    this.link = undefined;
  }
  stop(): void {
    for (const off of this.offs) off();
  }
}

// ---------------------------------------------------------------------------------------------
// A page that keeps nothing (page only)

/**
 * A dev server's own traffic (hot reload, its error overlay), never the app's: Next.js, webpack, Vite,
 * Turbopack, live-reload tools. By the address's own parts only.
 */
export const DEV_TOOLING = /(?:^|[\/_.?&=-])(?:hmr|webpack-hmr|__webpack_hmr|hot-update|turbopack-hmr|__nextjs_original-stack-frames?|__nextjs_source-map|livereload|browser-sync|sockjs-node|__vite_ping|@vite)(?:[\/_.?&=-]|$)/i;

const socketsByPage = new WeakMap<Page, string[]>();

/** A fetch or XHR answer the page got, with the headers that tell a static file from a server's answer (watchLoadReads). */
export interface LoadRead {
  url: string;
  method: string;
  /** Playwright's resource type: "fetch" or "xhr". */
  type: string;
  status: number;
  lastModified?: string;
  cacheControl?: string;
}
const loadReadsByPage = new WeakMap<Page, LoadRead[]>();
/**
 * Keeps every fetch and XHR answer the page gets from now on (call before it first loads, as watchSockets):
 * the address, method, status, Last-Modified and Cache-Control. Listening only. Read by pageOnlyFacts to
 * tell a page-load read of a static file (staticLoadRead) from the page talking to a server.
 */
export function watchLoadReads(page: Page): void {
  if (loadReadsByPage.has(page)) return;
  const list: LoadRead[] = [];
  loadReadsByPage.set(page, list);
  page.on("response", (res) => {
    try {
      const r = res.request();
      const type = r.resourceType();
      if (!/^(fetch|xhr)$/.test(type) || list.length >= 300) return;
      const h = res.headers();
      list.push({ url: res.url(), method: r.method().toUpperCase(), type, status: res.status(), ...(h["last-modified"] ? { lastModified: h["last-modified"] } : {}), ...(h["cache-control"] !== undefined ? { cacheControl: h["cache-control"] } : {}) });
    } catch {
      // an answer that can't be read stays unrecorded: its address stays a sign the page talks to a server
    }
  });
}

/** A data or document file's ending: what a page reads as it loads (a docs list, a config), never a script's own address. */
const DATA_FILE = /\.(?:json|xml|txt|md|csv|ya?ml|webmanifest)$/i;

/**
 * Whether the page's fetches of this address were only a read of a static file made as the page loaded,
 * which can't hold the run's change (nothing was written to it). All must hold:
 * - the run's first action was stamped on this document (stampFirstAction), and every one of the
 *   document's resource entries for the address is a fetch or XHR that began and was answered (responseEnd)
 *   before it (never asked again after; a slow answer may have drawn its rows after the stamp, so a list it
 *   filled would wrongly count as new);
 * - every answer recorded for it (watchLoadReads; at least as many as the entries) was a GET answered
 *   200 or 304, carrying Last-Modified (a static file server sends it), with no Cache-Control private or no-store;
 * - the address has no query, and its last path piece ends in a data or document file ending (json, xml,
 *   txt, md, csv, yaml, webmanifest).
 * An address with no recorded answer stays a sign the page talks to a server. Pure.
 */
export function staticLoadRead(url: string, o: { reads: readonly LoadRead[]; entries: readonly { type: string; start: number; end?: number }[]; firstAt: number | undefined }): boolean {
  if (o.firstAt === undefined || !Number.isFinite(o.firstAt)) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol) || u.search !== "" || !DATA_FILE.test(u.pathname.split("/").at(-1) ?? "")) return false;
  if (!o.entries.length || !o.entries.every((e) => /^(fetch|xmlhttprequest)$/.test(e.type) && e.start < o.firstAt! && typeof e.end === "number" && e.end > 0 && e.end < o.firstAt!)) return false;
  const reads = o.reads.filter((r) => r.url === url);
  if (reads.length < o.entries.length) return false;
  return reads.every((r) => r.method === "GET" && /^(fetch|xhr)$/.test(r.type) && (r.status === 200 || r.status === 304) && Boolean(r.lastModified?.trim()) && !/\b(?:private|no-store)\b/i.test(r.cacheControl ?? ""));
}

/** A list row, and a box or live region whose rows aren't the page's list (pageOnlyFacts, stampFirstAction). */
const ROW_SEL = "li,[role=listitem],tr,[role=row]";
const FIELD_SEL = "input,textarea,select,[contenteditable]:not([contenteditable='false']),[role=textbox],[role=searchbox],[role=combobox],[role=listbox],[role=option],[role=status],[role=alert],[aria-live]";
/** Where the page keeps the stamp of the run's first action (on its window, not enumerable): lost with the document. */
const FIRST_ACTION_KEY = "ctx-tester.firstAction";

/**
 * Stamps the page, right before the run's first action: the time (performance.now()), and the list rows
 * then on it (shown or not, outside any box), counted by their parent and grandparent, with their words.
 * Read at the end (pageOnlyFacts) to tell what was asked for after the first action and which lists
 * held no rows before it. Once per document; it changes nothing the page shows.
 */
export async function stampFirstAction(page: Page): Promise<void> {
  await page.evaluate(({ key, ROW, FIELD }) => {
    const w = window as unknown as Record<symbol, unknown>;
    const k = Symbol.for(key);
    if (w[k]) return;
    const rows = [...document.querySelectorAll(ROW)].filter((el) => !el.closest(FIELD));
    const lists = new WeakMap<Element, number>();
    for (const r of rows) {
      for (const a of [r.parentElement, r.parentElement?.parentElement]) if (a && a !== document.body && a !== document.documentElement) lists.set(a, (lists.get(a) ?? 0) + 1);
    }
    const texts = rows.slice(0, 1000).map((r) => (r.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
    // The page's visible lines then (its fixed words: a sidebar's note, a footer), to tell them from lines the run's actions brought.
    const shownLines = (document.body?.innerText ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 1000);
    Object.defineProperty(w, k, { value: { t: performance.now(), lists, texts, lines: shownLines }, enumerable: false, configurable: true });
  }, { key: FIRST_ACTION_KEY, ROW: ROW_SEL, FIELD: FIELD_SEL });
}

/** A data frame a page sent over a WebSocket: when, and to which socket. */
interface SocketFrame {
  at: number;
  url: string;
}
const framesByPage = new WeakMap<Page, SocketFrame[]>();
/** Keeps every WebSocket the page opens from now on (call before it first loads), and each frame it sends: a site may save over one. */
export function watchSockets(page: Page): void {
  if (socketsByPage.has(page)) return;
  const list: string[] = [];
  const frames: SocketFrame[] = [];
  socketsByPage.set(page, list);
  framesByPage.set(page, frames);
  page.on("websocket", (ws) => {
    if (list.length < 50) list.push(ws.url());
    ws.on("framesent", () => {
      if (frames.length < 500) frames.push({ at: Date.now(), url: ws.url() });
    });
  });
}

/**
 * Names of the cookies and storage keys well-known analytics and tracker scripts write: like NOT_A_SAVE_HOST
 * (a separate list of hosts, not a mirror of this one) they count visits, they never keep what the person made.
 * Each family matches only the exact shapes its script writes, so an app's own key that merely starts with a
 * vendor's name (amplitudeLevel, _hjson_cache, plausibleX) still counts. Kept small, one family per line:
 *   Google Analytics / Ads: _ga, _ga_<id>, _gid, _gat, _gat_<id>, _gcl_<x>, __utma … __utmz
 *   Meta pixel: _fbp, _fbc            Hotjar: _hjid, _hj<Capital><x>   Microsoft Clarity / Bing: _clck, _clsk, _uetsid, _uetvid
 *   Segment: ajs_<x>                  Mixpanel: mp_<token>_mixpanel   PostHog: ph_<token>_posthog
 *   Amplitude: AMP_<x>, amp_<hex>, amplitude_<x>
 *   Optimizely: optimizely_<x>, optimizelyEndUserId / Segments / Buckets / OptOut / RedirectData
 *   Plausible: plausible_ignore
 * Any other name (the app's own cookie, local or session storage key, any IndexedDB) still counts.
 */
export const TRACKER_KEY = /^(_ga(_.+)?|_gid|_gat(_.+)?|_gcl_.+|__utm[a-z]|_fbp|_fbc|_hjid|_hj[A-Z].*|_clck|_clsk|_uetsid|_uetvid|ajs_.+|mp_.+_mixpanel|ph_.+_posthog|AMP_.+|amp_[0-9a-f]{6}.*|amplitude_.+|optimizely_.+|optimizely(EndUserId|Segments|Buckets|OptOut|RedirectData)|plausible_ignore)$/;

/** The browser's kept state without tracker cookies and keys (TRACKER_KEY), and without an origin left holding nothing. */
export function withoutTrackers<S extends { cookies?: { name: string }[]; origins?: { localStorage?: { name: string }[]; indexedDB?: unknown[] }[] }>(state: S): S {
  const origins = (state.origins ?? [])
    .map((o) => ({ ...o, ...(o.localStorage ? { localStorage: o.localStorage.filter((e) => !TRACKER_KEY.test(e.name)) } : {}) }))
    .filter((o) => (o.localStorage?.length ?? 0) > 0 || (o.indexedDB?.length ?? 0) > 0 || Object.keys(o).some((k) => !["origin", "localStorage", "indexedDB"].includes(k)));
  return { ...state, ...(state.cookies ? { cookies: state.cookies.filter((c) => !TRACKER_KEY.test(c.name)) } : {}), ...(state.origins ? { origins } : {}) };
}

/** What the browser keeps for the run (cookies, local storage, IndexedDB, this tab's session storage), as one string: compared, never shown. Tracker cookies and keys (TRACKER_KEY) are left out: they never keep the change. */
export async function keptNow(page: Page): Promise<string> {
  const state = await page.context().storageState({ indexedDB: true }).catch(() => page.context().storageState()).catch(() => undefined);
  const tracker = TRACKER_KEY.source;
  const session = await page.evaluate((tracker) => {
    try {
      const skip = new RegExp(tracker);
      const out: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i) ?? "";
        if (!skip.test(k)) out.push(`${k}=${sessionStorage.getItem(k) ?? ""}`);
      }
      return out.sort().join("\n");
    } catch {
      return "";
    }
  }, tracker).catch(() => "?");
  return `${state ? JSON.stringify(withoutTrackers(state)) : "?"}\n${session}`;
}

/** What the run's page did that could keep a change, read at the end (pageOnlyFacts). */
export interface PageOnlyFacts {
  /** Write requests (not plainly analytics), on the site or elsewhere, and data frames sent over a WebSocket after a press. */
  writes: number;
  /** GETs a press's script sent to a server (a server may write on a GET): undefined when not watched. */
  pressReads?: number;
  /** Writes to the site the server refused (4xx, 5xx, an error body), those shaped like analytics too: "POST /api/x answered status 500". */
  refused?: string[];
  /** Writes to the site read as analytics by their shape alone (a counting address, an event-shaped body) that were answered ok: a save may look like one. */
  shapedSends?: number;
  /** Page loads a press caused. */
  navs: number;
  /** Fetch, XHR and beacon addresses the end page's document asked for (not analytics, not the dev server's own). */
  talks: string[];
  /** The browser's resource list was full, so what the page fetched can't all be told. */
  talksFull?: boolean;
  /**
   * The addresses in `talks` that were only page-load reads of a static file (staticLoadRead): shown in the
   * report, and excused only for the page-only list add (notPageOnly with staticOk), nowhere else.
   */
  staticReads?: string[];
  /**
   * The end page's list rows (folded, as `rows`) whose list (parent and grandparent) held no rows before
   * the run's first action, beside no row that was there then: a new list, not a seeded one.
   */
  freshRows?: string[];
  /** WebSockets the page opened (not the dev server's own). */
  sockets: string[];
  /** The browser keeps something new or changed since the run's first action (or it couldn't be told). */
  storageChanged: boolean;
  /** The end page's visible text with its status and toasts (readSaid). */
  endSaid: string;
  /** Names of the files the end page's file fields hold. */
  files: string[];
  /** The end page's visible lines, folded (pageOnlySeen reads what each line says about a value). */
  lines?: string[];
  /**
   * The end page's lines (as `lines`) that weren't shown on the page right before the run's first action:
   * what the run's actions brought, never the page's fixed words (a sidebar's "if any link no longer works…").
   * Undefined when the first action wasn't stamped.
   */
  newLines?: string[];
  /** The end page's visible list rows (list items, table rows), each one's own words folded, outside any box. */
  rows?: string[];
}

/** An address the page fetched that is plainly analytics: an analytics host, or a write already read as plainly analytics by its body. */
const analytics = (url: string, counted?: ReadonlySet<string>): boolean => {
  try {
    return NOT_A_SAVE_HOST.test(new URL(url).hostname) || Boolean(counted?.has(url));
  } catch {
    return false;
  }
};

/** The facts pageOnlyProof decides from, read off the run's page as it ended. */
export async function pageOnlyFacts(page: Page, w: { list: readonly WriteRequest[]; elsewhere: readonly WriteRequest[]; navs: readonly PressNav[]; sent?: readonly { seq: number }[]; reads?: readonly unknown[]; analyticsUrls?: ReadonlySet<string> }, keptAtStart: string | undefined): Promise<PageOnlyFacts> {
  const res = await page.evaluate((key) => {
    const all = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const talking = all.filter((e) => /^(fetch|xmlhttprequest|beacon)$/.test(e.initiatorType));
    const stamp = (window as unknown as Record<symbol, { t?: unknown } | undefined>)[Symbol.for(key)];
    return {
      urls: talking.map((e) => e.name).slice(0, 200),
      full: all.length >= 249,
      entries: talking.slice(0, 400).map((e) => ({ name: e.name, type: e.initiatorType, start: e.startTime, end: e.responseEnd })),
      ...(typeof stamp?.t === "number" ? { firstAt: stamp.t } : {}),
    };
  }, FIRST_ACTION_KEY).catch(() => ({ urls: ["?"], full: true, entries: [] as { name: string; type: string; start: number; end?: number }[], firstAt: undefined as number | undefined }));
  const files = await page.$$eval("input[type=file]", (els) => els.flatMap((e) => [...((e as HTMLInputElement).files ?? [])].map((f) => f.name)).slice(0, 20)).catch(() => [] as string[]);
  const now = keptAtStart === undefined ? undefined : await keptNow(page);
  const talks = res.urls.filter((u) => !analytics(u, w.analyticsUrls) && !DEV_TOOLING.test(u));
  const loadReads = loadReadsByPage.get(page) ?? [];
  const staticReads = [...new Set(talks)].filter((u) => staticLoadRead(u, { reads: loadReads, entries: res.entries.filter((e) => e.name === u), firstAt: res.firstAt }));
  const rowObjs = await page.evaluate(({ key, ROW, FIELD }) => {
    const shown = (el: Element) => (el as HTMLElement).getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const stamp = (window as unknown as Record<symbol, { lists?: WeakMap<Element, number>; texts?: string[] } | undefined>)[Symbol.for(key)];
    const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
    const all = [...document.querySelectorAll(ROW)].filter((el) => !el.closest(FIELD));
    const outer = (a: Element | null | undefined) => !a || a === document.body || a === document.documentElement;
    // A row of a list that held no rows before the first action (its parent and grandparent counted none),
    // with no row under that list whose words were on a row then: a new list, never a seeded one.
    const fresh = (el: Element) => {
      if (!stamp?.lists || !stamp.texts) return false;
      const p = el.parentElement;
      const g = p?.parentElement;
      if (!p || [p, g].some((a) => !outer(a) && (stamp.lists!.get(a!) ?? 0) > 0)) return false;
      const scope = outer(g) ? p : g!;
      return !all.some((o) => scope.contains(o) && stamp.texts!.includes(words(o)));
    };
    return all.filter((el) => shown(el) && !el.querySelector(ROW)).slice(0, 400).map((el) => ({ text: ((el as HTMLElement).innerText ?? "").slice(0, 300), fresh: fresh(el) }));
  }, { key: FIRST_ACTION_KEY, ROW: ROW_SEL, FIELD: FIELD_SEL }).catch(() => undefined);
  const freshRows = rowObjs?.filter((r) => r.fresh).map((r) => fold(r.text)).filter(Boolean) ?? [];
  const endLines = await page.evaluate((key) => {
    const said = [...document.querySelectorAll("output,[role=status],[role=alert],[aria-live=polite],[aria-live=assertive]")].map((e) => (e as HTMLElement).innerText ?? "");
    const lines = [document.body?.innerText ?? "", ...said].join("\n").split("\n").filter((l) => l.trim()).slice(0, 600).map((l) => l.slice(0, 300));
    const stamp = (window as unknown as Record<symbol, { lines?: string[] } | undefined>)[Symbol.for(key)];
    const was = stamp?.lines ? new Set(stamp.lines) : undefined;
    return { lines, ...(was ? { newLines: lines.filter((l) => !was.has(l.trim())) } : {}) };
  }, FIRST_ACTION_KEY).then((x) => ({ lines: x.lines.map(fold), ...(x.newLines ? { newLines: x.newLines.map(fold) } : {}) })).catch(() => undefined);
  return {
    writes: w.list.filter((r) => !r.analytics).length + w.elsewhere.length + (w.sent?.length ?? 0),
    ...(w.reads ? { pressReads: w.reads.length } : {}),
    ...(w.list.some(refusedAnswer) ? { refused: w.list.filter(refusedAnswer).slice(0, 5).map(saidOf) } : {}),
    ...(w.list.some((r) => r.analytics && !r.failed && r.status !== undefined) ? { shapedSends: w.list.filter((r) => r.analytics && !r.failed && r.status !== undefined).length } : {}),
    navs: w.navs.length,
    talks,
    ...(res.full ? { talksFull: true } : {}),
    ...(staticReads.length ? { staticReads } : {}),
    ...(freshRows.length ? { freshRows } : {}),
    sockets: (socketsByPage.get(page) ?? ["?"]).filter((u) => !DEV_TOOLING.test(u)),
    storageChanged: now === undefined || now !== keptAtStart,
    endSaid: await readSaid(page),
    files,
    rows: rowObjs?.map((r) => fold(r.text)).filter(Boolean),
    ...(endLines ? { lines: endLines.lines, ...(endLines.newLines ? { newLines: endLines.newLines } : {}) } : {}),
  };
}

/** Why the page may keep the change somewhere (so it isn't page only), or undefined when it keeps nothing anywhere (pure). */
export function notPageOnly(f: PageOnlyFacts, o: { staticOk?: boolean } = {}): string | undefined {
  if (f.writes) return "it sent a write request";
  if (f.refused?.length) return `a request it sent was refused (${f.refused[0]}), which may have been the save`;
  if (f.navs) return "a press loaded a page";
  if (f.pressReads) return "a press fetched from a server (a server may keep a change on a fetch too)";
  // `staticOk` (the page-only list add alone): page-load reads of a static file aren't the page talking to a server.
  const talks = o.staticOk ? f.talks.filter((u) => !f.staticReads?.includes(u)) : f.talks;
  if (talks.length) return "the page fetches from a server";
  if (f.talksFull) return "what the page fetched can't all be told";
  if (f.sockets.length) return "the page keeps a socket open to a server";
  if (f.storageChanged) return "the browser keeps something new since the first action";
  return undefined;
}

/** What a page-only proof adds to its why: what was seen, and what the person can do about it. */
export const PAGE_ONLY_SAYS = "this page seems to keep the change only on screen (it sent nothing to any server, fetches from none, and the browser keeps nothing new), so no reload can show it kept: if this site keeps nothing by design (a demo or prototype), turn the reopen check off for it";

/** What a proof marked pageOnlyStatic adds to its why. */
export const PAGE_ONLY_STATIC_SAYS = "this page seems to keep the change only on screen: it sent nothing to any server and the browser keeps nothing new, and its only fetches were reads of static files as it loaded, which can't hold a change";

/** Actions that do something to the page (not a wait, a scroll or a hover). */
const DOING = /^(fill|type|select|check|uncheck|upload|click|dblclick|rightclick|long_press|press|drag|drag_at|slide|click_at)$/;
/**
 * The number of the run's last action that did something, stepped back over the same action repeated
 * (a button pressed twice): the page right before it is the "before" a change shows against. -1 when none.
 */
export function lastDoing(acts: readonly ProofAct[]): number {
  const doing = acts.filter((a) => DOING.test(a.type));
  let i = doing.length - 1;
  if (i < 0) return -1;
  const same = (x: ProofAct, y: ProofAct) => x.type === y.type && x.role === y.role && x.name === y.name && x.value === y.value && x.key === y.key;
  while (i > 0 && same(doing[i - 1]!, doing[i]!)) i--;
  return doing[i]!.seq;
}

/**
 * A page that keeps nothing anywhere (a demo, a prototype, a page whose state lives only in memory): the
 * whole run sent no write and no press loaded a page, the page fetched nothing from any server and kept
 * no socket open (its dev server's hot reload aside), and the browser keeps nothing new. Opening it again
 * can never show the change kept. The proof keeps its status (a change shown, not kept, is still never a
 * pass by default: the person turns the reopen check off for a site that keeps nothing by design), and
 * says so with what to do. `shown` (said in the report, never a pass): every value the
 * run gave (typed, picked, or the files it gave a file field) shows in the page's visible text now (its
 * status and toasts too), more often than right before the run's last action. Never on a "held", and
 * never when anything above says the page may keep it (then the proof stands as it was: a failed save
 * stays failed). Pure.
 */
export function pageOnlyProof(p: WriteProof, o: { plan: ProofPlan; facts: PageOnlyFacts; readings: readonly Reading[]; acts: readonly ProofAct[] }): WriteProof {
  if (p.status === "held") return p;
  if (notPageOnly(o.facts)) {
    // Nothing kept anywhere but for page-load reads of static files: marked so, for the page-only list add alone (pageOnlySeen).
    if (notPageOnly(o.facts, { staticOk: true })) return p;
    return { ...p, why: `${p.why}; ${PAGE_ONLY_STATIC_SAYS} (${o.facts.staticReads!.slice(0, 3).join(", ")})`, pageOnlyStatic: true };
  }
  const given = o.plan.kind === "persists" ? o.plan.values : [];
  const files = o.acts.some((a) => a.type === "upload") ? o.facts.files : [];
  const values = [...new Set([...given, ...files].filter(strongValue))];
  const lastSeq = lastDoing(o.acts);
  const said = o.readings.filter((r) => r.said !== undefined && r.seq <= lastSeq);
  const before = (v: string) => Math.max(0, ...said.map((r) => countIn(r.said!, v)));
  const shown = said.length ? values.filter((v) => countIn(o.facts.endSaid, v) > before(v)) : [];
  const all = values.length > 0 && shown.length === values.length;
  return {
    ...p,
    why: `${p.why}; ${PAGE_ONLY_SAYS}${all ? `; on the page now, "${shown.join('", "')}" shows, which it didn't right before the last action` : ""}`,
    pageOnly: all ? { shown } : {},
  };
}

/** A short line saying a flow finished ("Onboarding complete", "Setup done"). */
const FINISHED_LINE = /^\p{L}[\p{L}\p{N}'’ -]{1,60}\s(?:complete|completed|done|finished|all set)\s*[.!]*$/iu;

/**
 * For a wizard: on a page that keeps nothing anywhere (as pageOnlySeen), the screen right before the
 * run's last press (a press, never typing) listed every value the run gave in its own words, outside any
 * box (a review or summary step), and after that press the page says, on a line it never showed before,
 * that it finished or was done ("Onboarding complete"), with no line saying it failed or isn't done. What
 * was measured, in plain words, or undefined. Never a "held" proof, a toggle or a delete, nor a page that
 * may keep the change elsewhere. Pure.
 */
export function wizardDoneSeen(p: WriteProof, o: { plan: ProofPlan; facts: PageOnlyFacts; readings: readonly Reading[]; acts: readonly ProofAct[] }): string | undefined {
  if (p.status === "held" || !p.pageOnly || notPageOnly(o.facts) || o.plan.kind !== "persists" || !o.facts.lines) return undefined;
  const values = [...new Set(o.plan.values.filter(strongValue))];
  const lastSeq = lastDoing(o.acts);
  const last = o.acts.find((a) => a.seq === lastSeq);
  if (!values.length || !last || !/^(click|press|dblclick|click_at)$/.test(last.type)) return undefined;
  const summary = o.readings.find((r) => r.seq === lastSeq && r.said !== undefined)?.said;
  if (summary === undefined || fold(summary) === fold(o.facts.endSaid) || !values.every((v) => countIn(fold(summary), v) > 0)) return undefined;
  if (o.facts.lines.some((l) => saysNotDone(l))) return undefined;
  const seenBefore = o.readings.flatMap((r) => (r.said === undefined ? [] : [fold(r.said)]));
  const done = o.facts.lines.find((l) => l.length <= 120 && (FINISHED_LINE.test(l) || changeDone(l, values)) && !seenBefore.some((b) => b.includes(l)));
  if (!done) return undefined;
  return `on the page itself, the screen right before the last press listed "${values.join('", "')}" (what the run entered), and after it the page said "${done}"`;
}

/**
 * On a page that keeps nothing anywhere (as pageOnlySeen), the page's own new line saying the run's
 * change was made, naming a value it gave ("saved profile for ada lovelace"): a line on the end page that
 * says so (changeDone, with a change word of the page's own, never one saying it failed or isn't done),
 * names a strong given value, and was on no page read before the run's last press. Every other line naming
 * a given value must not say it failed or isn't done. The line (folded), or undefined. Pure.
 */
export function pageOnlySavedLine(p: WriteProof, o: { plan: ProofPlan; facts: PageOnlyFacts; readings: readonly Reading[]; acts: readonly ProofAct[] }): string | undefined {
  if (p.status === "held" || !p.pageOnly || notPageOnly(o.facts) || o.facts.writes || o.facts.navs || !o.facts.lines || o.plan.kind !== "persists") return undefined;
  const lastSeq = lastDoing(o.acts);
  const last = o.acts.find((a) => a.seq === lastSeq);
  // The last thing done was a press, never typing: a live preview echoes what is typed.
  if (!last || last.type === "fill" || last.type === "type") return undefined;
  const said = o.readings.filter((r) => r.said !== undefined && r.seq <= lastSeq);
  if (!said.length) return undefined;
  const values = [...new Set(o.plan.values.filter(strongValue))];
  if (!values.length) return undefined;
  const naming = o.facts.lines.filter((l) => values.some((v) => countIn(l, v) > 0));
  if (naming.some((l) => saysNotDone(l))) return undefined;
  return naming.find((l) => changeDone(l, values) && !said.some((r) => r.said!.includes(l)));
}

/** How a pass on a page that keeps the change only on screen is labelled (the product's rule). */
export const PAGE_ONLY_SEEN = "seen in this session; this page keeps it only on screen, so it's gone after a reload";

/** Actions that give a value (a search typed after a delete may hide the row without deleting it). */
const GIVING = /^(fill|type|select|upload|check|uncheck)$/;

/**
 * On a page that keeps nothing anywhere (pageOnlyProof set `pageOnly`: it sent
 * no write, no press loaded a page, it fetches from no server, keeps no socket, and the browser keeps
 * nothing new), a change the browser measured on the page itself after the press counts, labelled as
 * seen in this session only (PAGE_ONLY_SEEN). What was measured, in plain words, or undefined:
 * - `persists`: every value the run gave shows in the end page's visible text more often than right
 *   before its last action, or on a new phrase that names it with a change word ("Added X to the cart");
 *   a phrase that says it failed or isn't done yet never counts (changeDone).
 * - `gone`: the goal's named row showed right before the delete press, and exactly once fewer on the
 *   page after it, read before anything else was typed or picked (a search could hide it), or at the end.
 *   A "deleted" toast alone never counts: the row must be gone.
 * - nothing typed, but files given to a file field: every file's name newly listed on the page.
 * Never for a "held" proof, a toggle, or any page that may keep the change elsewhere (a save the server
 * got and a reload shows gone stays NOT SURE). Pure.
 */
export function pageOnlySeen(p: WriteProof, o: { plan: ProofPlan; facts: PageOnlyFacts; readings: readonly Reading[]; acts: readonly ProofAct[] }): string | undefined {
  // Kept nothing anywhere but for page-load reads of static files (pageOnlyStatic): only a list add, every value a new row of a new list (listRowAdded).
  const viaStatic = !p.pageOnly && p.pageOnlyStatic === true;
  if (p.status === "held" || !(p.pageOnly || viaStatic) || notPageOnly(o.facts, { staticOk: viaStatic }) || o.facts.writes || o.facts.navs) return undefined;
  const lastSeq = lastDoing(o.acts);
  const said = o.readings.filter((r) => r.said !== undefined && r.seq <= lastSeq);
  if (!said.length) return undefined;
  const q = (vs: readonly string[]) => `"${vs.join('", "')}"`;
  if (viaStatic && o.plan.kind !== "persists") return undefined;
  if (o.plan.kind === "gone") {
    const press = o.plan.press ?? o.plan.since;
    const was = o.readings.filter((r) => r.said !== undefined && r.seq <= press);
    const later = o.acts.find((a) => a.seq > press && GIVING.test(a.type));
    const at = later ? o.readings.find((r) => r.seq === later.seq && r.said !== undefined)?.said : o.facts.endSaid;
    if (!was.length || at === undefined) return undefined;
    const counts = o.plan.values.map((v) => ({ v, before: Math.max(0, ...was.map((r) => countIn(r.said!, v))), after: countIn(at, v) }));
    if (!counts.length || !counts.every((c) => c.before >= 1 && c.after === c.before - 1)) return undefined;
    return `on the page itself, ${counts.map((c) => `"${c.v}" showed ${c.before} time${c.before === 1 ? "" : "s"} before the delete and ${c.after} after it`).join("; ")}`;
  }
  // The last thing done was a press, a pick or a file given, never typing: a live preview echoes what is typed.
  const last = o.acts.find((a) => a.seq === lastSeq);
  if (!last || last.type === "fill" || last.type === "type") return undefined;
  const files = o.acts.some((a) => a.type === "upload") ? o.facts.files : [];
  const given = o.plan.kind === "persists" ? o.plan.values : o.plan.kind === "none" ? [] : undefined;
  if (!given) return undefined;
  const values = [...new Set([...given, ...files].filter(strongValue))];
  if (!values.length) return undefined;
  const before = (v: string) => Math.max(0, ...said.map((r) => countIn(r.said!, v)));
  const shown: string[] = [];
  const lines: string[] = [];
  // The end page's lines that name each value: none may say it failed, was refused or isn't done yet
  // ("Could not save profile for X"); without the page's lines, nothing is measured.
  if (!o.facts.lines) return undefined;
  const rowed = listRowAdded(o) ?? [];
  const rows: string[] = [];
  for (const v of values) {
    const naming = o.facts.lines.filter((l) => countIn(l, v) > 0);
    if (!naming.length || naming.some((l) => saysNotDone(l))) return undefined;
    if (viaStatic) {
      if (!rowed.includes(v)) return undefined;
      rows.push(v);
      continue;
    }
    if (countIn(o.facts.endSaid, v) > before(v)) {
      shown.push(v);
      continue;
    }
    // A list add (typed, then a press) whose new item is now a row of the page's list, though later presses
    // (a tick, a filter) showed it as often as now: the item itself, measured as a row (listRowAdded).
    if (rowed.includes(v)) {
      rows.push(v);
      continue;
    }
    // Shown as often as before (a pick from a list that closed): a new line naming it with a change word ("Added X to the cart").
    const line = naming.find((l) => changeDone(l, [v]) && !said.some((r) => r.said!.includes(l)));
    if (!line) return undefined;
    lines.push(line);
  }
  return `on the page itself after the press, ${[shown.length ? `${q(shown)} newly showed` : "", rows.length ? `${q(rows)} shows as a new row of the page's list, which it wasn't before it was typed` : "", lines.length ? `it said ${q(lines)}` : ""].filter(Boolean).join(", and ")}`;
}

/**
 * Whether every value was typed into a box that held nothing right before the typing: the box the value
 * shows in on a reading after its typing (by the label fieldText gives it) has no value on the reading
 * taken right before it. A box that held a name the run replaced (a rename, an edit) is not empty; a value
 * whose box can't be found on both readings isn't counted as typed into an empty one. Pure.
 */
export function typedIntoEmpty(values: readonly string[], acts: readonly ProofAct[], readings: readonly Reading[]): boolean {
  const vs = values.filter(strongValue);
  if (!vs.length) return false;
  return vs.every((v) => {
    const a = acts.find((x) => (x.type === "fill" || x.type === "type") && fold(x.value ?? "") === fold(v));
    if (!a) return false;
    const box = readings.filter((r) => r.seq > a.seq && r.fields !== undefined).map((r) => inFields(r.fields!, v).box).find((b) => b !== undefined);
    const was = [...readings].filter((r) => r.seq <= a.seq && r.fields !== undefined).sort((x, y) => y.seq - x.seq)[0];
    if (box === undefined || !was) return false;
    return !was.fields!.split("\n").some((l) => l.split("\u0001")[0] === box && (l.split("\u0001")[1] ?? "").trim() !== "");
  });
}

/**
 * A line saying the change was saved, stored or sent somewhere (or wasn't): a claim a page that sent
 * nothing to any server can't make good, so its list never counts as a page-only add (listRowAdded).
 */
const SAVE_CLAIM = /\b(?:saved|saving|stored|synced|syncing|submitted|uploaded|published|posted|sent)\b/i;

/**
 * On a page that keeps nothing anywhere (pageOnlyProof set `pageOnly`: it sent no write, no press
 * loaded a page, it fetches from no server, keeps no socket, the browser keeps nothing new), the values
 * of a list add: each typed value the run then pressed after (Enter, Add) shows on the end page as a row of
 * its list (a list item or table row whose own words are the value, perhaps with a short control's words
 * beside it: "pears ×"), outside any box, typed into a box that held nothing right before (typedIntoEmpty, or
 * the proof's `freshBox`: never a rename or an edit of a row already there), and more often on the end page than on every page read before
 * it was typed. A value shown only in a status line, a heading or a box (an echo of the input) is no row.
 * Never when a line on the end page claims a save (saved, stored, sent…: a page that sent nothing can't
 * have) or, on a line the run's actions brought (`newLines`: never the page's fixed words shown before the first
 * action), says it failed or isn't done, nor for a "held" proof, a toggle or a delete, nor on a page that
 * may keep the change elsewhere. Without `readings`, the "more often than before" part isn't measured
 * (echoOnly: it only tells a row from an echo; pageOnlySeen measures the rest). The values, or undefined. Pure.
 */
export function listRowAdded(o: { proof?: WriteProof; plan: ProofPlan; facts: PageOnlyFacts; readings?: readonly Reading[]; acts: readonly ProofAct[] }): string[] | undefined {
  if ((o.proof && (o.proof.status === "held" || !(o.proof.pageOnly || o.proof.pageOnlyStatic))) || notPageOnly(o.facts, { staticOk: true }) || o.facts.writes || o.facts.navs || o.facts.refused?.length) return undefined;
  // Only page-load reads of static files fetched: each value's row must be in a list that held no rows before
  // the first action (freshRows): a seeded list (a static /todos.json drawn as rows) may be a server's, missing its save.
  const viaStatic = Boolean(notPageOnly(o.facts));
  const rowsOf = viaStatic ? o.facts.freshRows : o.facts.rows;
  if (o.plan.kind !== "persists" || o.plan.from !== "typed" || !rowsOf || !o.facts.rows || !o.facts.lines) return undefined;
  // A list add types into an empty "new item" box; a rename or an edit replaces what its box held.
  if (!(o.readings ? typedIntoEmpty(o.plan.values, o.acts, o.readings) : o.proof?.freshBox)) return undefined;
  // A line claiming a save blocks wherever it is; one saying something failed or isn't done blocks only when the run's
  // actions brought it: the page's fixed words shown before the first action ("if any link no longer works…") say nothing of this add.
  if (o.facts.lines.some((l) => SAVE_CLAIM.test(l)) || (o.facts.newLines ?? o.facts.lines).some((l) => saysNotDone(l))) return undefined;
  const pressedAfter = (v: string) => o.acts.some((a, i) => (a.type === "fill" || a.type === "type") && !SEARCHING.test(a.role ?? "") && fold(a.value ?? "") === fold(v) && o.acts.slice(i + 1).some(isPress));
  const since = o.plan.since;
  const first = (v: string) => o.acts.find((a) => (a.type === "fill" || a.type === "type") && fold(a.value ?? "") === fold(v))?.seq ?? since;
  const out: string[] = [];
  for (const v of o.plan.values.filter(strongValue)) {
    if (!pressedAfter(v)) return undefined;
    const fv = fold(v);
    const row = rowsOf.some((r) => countIn(r, v) === 1 && r.replace(fv, "").replace(/[^\p{L}]+/gu, "").length <= 12);
    if (!row) return undefined;
    if (o.readings) {
      const was = o.readings.filter((r) => r.said !== undefined && r.seq <= first(v));
      if (!was.length || Math.max(0, ...was.map((r) => countIn(r.said!, v))) >= countIn(o.facts.endSaid, v)) return undefined;
    }
    out.push(v);
  }
  return out.length ? out : undefined;
}

// ---------------------------------------------------------------------------------------------
// Kept in the browser only (storage), and goals that never ask for anything to be kept

/** How a pass on a change the browser itself keeps (local storage, IndexedDB, session storage) is labelled. */
export const BROWSER_KEPT = "kept in this browser (it's stored in the browser, not on a server)";

/** How a pass is labelled when the goal never asks for the change to be kept and the page sent no save anywhere. */
export const VIEW_ONLY_SEEN = "seen in this session; the goal doesn't ask for it to be kept, and the page sent no save to any server for it";

/** The page sent nothing to any server and talks to none (what the browser keeps aside): no write, no press loaded a page, no fetch, no socket. Pure. */
export function sentNothing(f: PageOnlyFacts): boolean {
  return !f.writes && !f.navs && !f.pressReads && !f.refused?.length && !f.talks.length && !f.talksFull && !f.sockets.length;
}

/** A write the server answered and refused: 4xx, 5xx, or an error body (never one that got no answer: a page that moved on cancels its requests). */
const refusedAnswer = (r: WriteRequest) => r.status !== undefined && Boolean(r.failed);
const answeredOk = (r: WriteRequest) => !r.failed && r.status !== undefined && r.status >= 200 && r.status < 400;
/** A write's request as said to the person: "POST /api/favourites", "POST /v1/x on api.example.com". */
const requestOf = (r: WriteRequest) => `${r.method} ${r.path}${r.host ? ` on ${r.host}` : ""}`;
/** A write as said to the person: "POST /api/favourites answered status 500". */
const saidOf = (r: WriteRequest) => `${requestOf(r)} answered ${r.failed ?? `status ${r.status}`}`;

/** A GraphQL request's operation ("SaveNote"), from its body's operationName or its query's own name, or nothing. Pure. */
export function graphqlOperation(body: string): string | undefined {
  try {
    const b = JSON.parse(body) as { operationName?: unknown; query?: unknown };
    if (typeof b.operationName === "string" && b.operationName) return b.operationName;
    return typeof b.query === "string" ? /^\s*(?:query|mutation|subscription)\s+(\w+)/.exec(b.query)?.[1] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a write is one the page sent by itself before any press (`own`): the same address and the same request, by
 * its body (sameWrite, both ways) or its GraphQL operation. Never by the address alone: a save refused at the address
 * the page reads from (a GraphQL endpoint, a search API) is not the page's own. Bodies not read (a request made by
 * hand) are taken as the same. Pure.
 */
export function pageOwnWrite(r: WriteRequest, own: readonly WriteRequest[]): boolean {
  return own.some((e) => {
    if (writeKey(e) !== writeKey(r)) return false;
    const [a, b] = [writeBody(e), writeBody(r)];
    if (a === undefined || b === undefined) return true;
    const [x, y] = [graphqlOperation(a), graphqlOperation(b)];
    return x || y ? x === y : sameWrite(e, r) && sameWrite(r, e);
  });
}

/** What refusedWrite reads: the run's writes, the page loads its presses caused, and the page's own writes before any press. */
export interface RefusedWrites {
  list: readonly WriteRequest[];
  elsewhere: readonly WriteRequest[];
  navs: readonly PressNav[];
  early?: readonly WriteRequest[];
}

/**
 * A write the run's presses sent that the server refused (4xx, 5xx, an error body), whatever the goal's
 * words: what to say, or undefined. Told by the browser alone:
 * - a write to the site that isn't plainly analytics, refused, counts;
 * - one shaped like analytics (a counting address with an event-shaped body: a save may look like one), or
 *   one to another host, counts only when no other write of the same press (neither analytics nor elsewhere) was answered ok;
 * - never one a later write to the same address answered ok made good (a retry), and only a later write
 *   carrying the same body (sameWrite): an ok write for another item never excuses a refused one;
 * - never the page's own poll or heartbeat: the same request the page sent before any press (pageOwnWrite), or
 *   the same request sent 3 times or more that the press itself never sent (every one went after its
 *   action) or that was answered ok too. A write a press sent and the page retried, every try refused, counts;
 * - never one with no answer (a page that moved on cancels its requests), nor a request the page a press
 *   loaded made itself (sent after that page load began); a write the press sent before its page load (the
 *   load came after the write's answer) is the press's own save, and its refusal counts.
 * `only`: which refused writes may count at all (refusedOwnWrite's: those the press itself sent). Pure.
 */
export function refusedWrite(w: RefusedWrites, only: (r: WriteRequest) => boolean = () => true): string | undefined {
  const all = [...w.list, ...w.elsewhere];
  const same = (x: WriteRequest, r: WriteRequest) => writeKey(x) === writeKey(r) && sameWrite(x, r) && sameWrite(r, x);
  for (const [i, r] of all.entries()) {
    if (!refusedAnswer(r) || !only(r) || byNewPage(r, w.navs) || pageOwnWrite(r, w.early ?? [])) continue;
    const twins = all.filter((x) => same(x, r));
    if (twins.length >= 3 && (twins.every((x) => x.late) || twins.some(answeredOk))) continue;
    if (all.some((x, j) => j !== i && writeKey(x) === writeKey(r) && sameWrite(x, r) && x.seq >= r.seq && answeredOk(x) && (j > i || x.seq > r.seq))) continue;
    const plain = !r.analytics && !r.host;
    if (!plain && all.some((x) => x !== r && x.seq === r.seq && !x.analytics && answeredOk(x))) continue;
    return `the site refused a change this test sent: ${saidOf(r)}${r.analytics ? " (it looked like analytics, but it may have been the save)" : ""}`;
  }
  return undefined;
}

/** A write by its host (empty on the site), method and path: how the page's own writes before any press are kept. */
const writeKey = (r: WriteRequest) => `${r.host ?? ""} ${r.method.toUpperCase()} ${r.path}`;
/** Made by the page a press loaded: sent after that load began (or, when the order wasn't kept, any write of that press). */
const byNewPage = (r: WriteRequest, navs: readonly PressNav[]) => navs.some((n) => !n.viaWrite && n.seq === r.seq && (n.order === undefined || r.order === undefined || n.order < r.order));

/** What a look-only goal's run is told of its writes: refusedWrite's, with the first page's own writes and the views pressed links opened. */
export interface LookWrites extends RefusedWrites {
  atLoad?: readonly WriteRequest[];
  views?: readonly PressNav[];
}

/**
 * For a goal that only looks (a question, a find, a look-and-check): a write the run's own press sent while it acted
 * that the server refused, by refusedWrite's rules. Never a beacon, one sent after the press was over, the same request
 * the page sent by itself as it loaded or before any press (pageOwnWrite), nor one sent after the press's link opened a
 * new page or view (that page's own). What to say, or undefined. Pure.
 */
export function refusedOwnWrite(w: LookWrites): string | undefined {
  return refusedWrite({ list: w.list, elsewhere: w.elsewhere, navs: [...w.navs, ...(w.views ?? [])], early: [...(w.early ?? []), ...(w.atLoad ?? [])] }, (r) => !r.late && !r.beacon);
}

/**
 * The note for a look-only goal's run when the site refused a request the run's own press didn't send (refusedOwnWrite
 * found none): the first refused one that isn't plainly analytics nor made good by a later same write, and when it went:
 * after the test's click opened a new page or was over, as a beacon, or the same request the page sent by itself.
 * No note when none of those says why. It never changes the verdict. Pure.
 */
export function backgroundRefusal(w: LookWrites): string | undefined {
  const all = [...w.list, ...w.elsewhere];
  const madeGood = (r: WriteRequest, i: number) => all.some((x, j) => j > i && writeKey(x) === writeKey(r) && sameWrite(x, r) && answeredOk(x));
  const at = all.findIndex((x, i) => refusedAnswer(x) && !x.analytics && !madeGood(x, i));
  const r = all[at];
  if (!r) return undefined;
  const loads = [...w.navs, ...(w.views ?? [])];
  const own = [...(w.early ?? []), ...(w.atLoad ?? [])];
  const when = byNewPage(r, loads) ? "after the test's click opened a new page" : r.late ? "after the test's click was over" : r.beacon ? "as a beacon" : pageOwnWrite(r, own) ? "the same as one the page sends by itself" : undefined;
  return when ? `the page's own request ${requestOf(r)} was refused (${r.failed}) ${when}; the goal only looks, so this doesn't change the verdict` : undefined;
}

export { CHANGES_RECORD, changesRecord, saysKeep };
// saysKeep, CHANGES_RECORD and changesRecord live in keep-words.ts (no page code), so pure readers of a goal
// (goalspec.ts, and cache.ts through it) never import the page modules this file needs.

/**
 * Clauses of a goal that only look, go somewhere or find something: open, go to, visit, view, look, read,
 * see, browse, search, find, filter, sort, scroll, hover, expand, collapse, switch tab, zoom, choose, pick
 * or select (a filter, an option or a date to view), type or enter words into a search. An allowlist: any
 * other verb, or none known, is not one.
 */
const LOOK_CLAUSE = /^(?:(?:go\s+(?:to|back|into)|navigate|visit|view|look|read|see|browse|search|find|locate|filter|sort|scroll|hover|expand|collapse|zoom)\b|open\b(?!\s+(?:a|an)\s+(?:new\s+)?(?:account|ticket|issue|case|request|order|support|application|claim)\b)(?!\s+(?:a|an)\s+new\b)|(?:choose|pick|select)\b(?=.{0,60}\b(?:dates?|day|month|year|filter|sort|tabs?|view|category|page|picker|calendar|list|dropdown|menu|options?)\b)|(?:switch|change)\s+(?:to\s+)?(?:the\s+)?[\p{L}\p{N} '-]{0,30}\btabs?\b|(?:type|enter)\b.{0,60}\bsearch\b)/iu;
/** Clauses that only check what shows: check, verify, ensure, make sure, expect, assert, see that, confirm that ("confirm the booking" is an action). */
const CHECK_CLAUSE = /^(?:check(?!\s*-?\s*(?:out|in|off)\b)(?=.*\b(?:that|is|are|was|were|has|have|shows?|says?|lists?|contains?|holds?|reads?|includes?|appears?|matches|equals|displays?|turns?|becomes?|goes|gets|looks?|stays?|remains?)\b)|verify|ensure|make\s+sure|expect|assert|see\s+that|confirm\s+that)\b/i;

/**
 * A goal that only looks, goes somewhere or finds something, then checks the result ("open the Active
 * filter and check only pears is listed", "select 15 March 2025 in the picker and check it shows
 * 03/15/2025"): every clause starts with a looking or checking verb (LOOK_CLAUSE, CHECK_CLAUSE). An
 * allowlist: sign up, register, reserve, set, add, continue, confirm a booking, or any verb not known,
 * is not one, nor anything asking for a record or for it to be kept; its proof stands. Pure.
 */
export function viewOnlyGoal(goal: string): boolean {
  if (goalAsks(goal).saves || saysKeep(goal) || CHANGES_RECORD.test(goal)) return false;
  const clauses = goalClauses(goal);
  return clauses.length > 0 && clauses.every((c) => LOOK_CLAUSE.test(c) || CHECK_CLAUSE.test(c));
}

/** A goal's clauses, quotes masked, lead words ("please", "then") dropped. */
function goalClauses(goal: string): string[] {
  const words = goal.replace(/["“”][^"“”]*["“”]/g, " x ").replace(/\s+/g, " ");
  return words.split(/[.;!?]+(?:\s|$)|,\s*(?=\p{L})|\b(?:and\s+then|and|then|after\s+that|afterwards)\b/iu).map((c) => c.trim().replace(/^(?:please|first|next|now|also|finally)\s+/i, "")).filter(Boolean);
}

/** "Set the Select Date field to 15 March 2025": a value set in a field or control ("set up" is not one). */
const SET_CLAUSE = /^set\b(?!\s+up\b)(?=.*\bto\b)/i;

/**
 * A goal that sets a field's value and looks at it, and never asks for anything to be kept ("Set the
 * Select Date field to 15 March 2025 and check it shows 03/15/2025"): at least one "set … to" clause,
 * every other clause looks or checks (viewOnlyGoal's), and no word of saving, submitting, keeping,
 * adding or any other change to a record. The field's own measured value is its outcome, unless the run
 * pressed a save (savePressed) or the page sent one: then the fresh-load proof stands. Pure.
 */
export function setOnlyGoal(goal: string): boolean {
  if (goalAsks(goal).saves || saysKeep(goal) || CHANGES_RECORD.test(goal) || /\bsubmit\w*\b/i.test(goal)) return false;
  const clauses = goalClauses(goal);
  return clauses.some((c) => SET_CLAUSE.test(c)) && clauses.every((c) => SET_CLAUSE.test(c) || LOOK_CLAUSE.test(c) || CHECK_CLAUSE.test(c));
}

/** Whether the run pressed anything that can send or keep a change: a save-like control (not a choice in a list), or Enter. Pure. */
export function savePressed(acts: readonly ProofAct[]): boolean {
  return acts.some((a) => isPress(a) && (a.type === "press" || (!CHOOSING.test(a.role ?? "") && SAVE_LIKE.test(a.name ?? ""))));
}

/**
 * Whether the page shows a control that would keep a change (a Save, Submit, Apply, Update or Confirm button,
 * in the page or a frame on screen): a value set beside one, never pressed, may never be kept, so it isn't
 * a set-only goal's outcome. Fails closed: true when it can't tell.
 */
export async function saveControlShown(page: Page): Promise<boolean> {
  try {
    for (const f of page.frames()) {
      const n = await f.getByRole("button", { name: /^\s*(?:save|submit|apply|update|confirm|done|ok|send|continue|next)\b/i }).filter({ visible: true }).count();
      if (n > 0) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** How a pass is labelled when the goal only sets a field's value and looks at it, nothing save-like was pressed and nothing was sent. */
export const SET_ONLY_SEEN = "measured on the field itself; the goal only sets a value and looks at it, never asks for it to be kept, nothing save-like was pressed, and the page sent no save to any server";

/**
 * A change the browser itself kept: on a plain reload of the run's page in the run's own browser (its
 * local storage, IndexedDB and this tab's session storage), every value the run gave shows more often
 * than on any page read before the change (`before`, by value). Nothing read before (no baseline), a
 * value not read again, or none to look for: not kept. Pure.
 */
export function keptByReload(values: readonly string[], before: ReadonlyMap<string, number> | undefined, reload: Readonly<Record<string, number>>): boolean {
  if (!before || !values.length) return false;
  return values.every((v) => (reload[v] ?? 0) > (before.get(v) ?? 0) && (reload[v] ?? 0) >= 1);
}

/**
 * Opens `url` again as a plain reload in the run's own browser would: a new window carrying everything
 * the run's browser keeps (cookies, local storage, IndexedDB) with the run tab's session storage copied
 * in, never moving the run's own page; counts each value in its visible text, watched for a short while.
 * Only for an address safeToReopen allows; off-site page loads are blocked. Undefined when it couldn't be read.
 */
export async function reloadCounts(browser: Browser, page: Page, url: string, values: readonly string[], onSite: (u: string) => boolean, watchMs = 2000): Promise<Record<string, number> | undefined> {
  if (!values.length || !safeToReopen(url, onSite)) return undefined;
  const session = await page.evaluate(() => {
    try {
      const out: [string, string][] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i) ?? "";
        out.push([k, sessionStorage.getItem(k) ?? ""]);
      }
      return { origin: location.origin, items: out.slice(0, 200) };
    } catch {
      return { origin: location.origin, items: [] as [string, string][] };
    }
  }).catch(() => undefined);
  const state = await page.context().storageState({ indexedDB: true }).catch(() => page.context().storageState()).catch(() => undefined);
  const ctx = await browser.newContext({ ...(state ? { storageState: state } : {}), ...(page.viewportSize() ? { viewport: page.viewportSize()! } : {}), serviceWorkers: "block", acceptDownloads: false }).catch(() => undefined);
  if (!ctx) return undefined;
  const tab = await ctx.newPage().catch(() => undefined);
  if (!tab) {
    await ctx.close().catch(() => {});
    return undefined;
  }
  try {
    tab.on("dialog", (d) => void d.dismiss().catch(() => {}));
    await tab.route("**/*", (route) => {
      const r = route.request();
      if (r.isNavigationRequest() && r.frame() === tab.mainFrame() && !onSite(r.url())) return route.abort("blockedbyclient");
      return route.continue();
    });
    let res = await tab.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
    if (!res || res.status() >= 400 || !onSite(tab.url())) return undefined;
    // The run tab's session storage, copied in once the page is open (no script is added to the page), then a plain reload reads it.
    if (session?.items.length) {
      const set = await tab.evaluate((s: { origin: string; items: [string, string][] }) => {
        try {
          if (location.origin !== s.origin) return false;
          for (const [k, v] of s.items) if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, v);
          return true;
        } catch {
          return false;
        }
      }, session).catch(() => false);
      if (set) {
        res = await tab.reload({ waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
        if (!res || res.status() >= 400 || !onSite(tab.url())) return undefined;
      }
    }
    const until = Date.now() + watchMs;
    let counts: Record<string, number> = {};
    for (;;) {
      const text = await readPlain(tab);
      counts = Object.fromEntries(values.map((v) => [v, countIn(text, v)]));
      if (values.every((v) => (counts[v] ?? 0) >= 1) || Date.now() >= until) break;
      await tab.waitForTimeout(300);
    }
    return counts;
  } finally {
    await ctx.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------------------------
// What counts as a write sent (wave 2, change 5b): told by what the browser sent, never by the words

/** Keys an analytics record names its event by. */
const EVENT_KEYS = ["event", "event_name", "eventName", "event_type", "eventType", "en"];
/** `type` values that name an analytics call (Segment's and its kind's), never a record of the site's. */
const EVENT_TYPES = /^(?:track|page|identify|screen|group|alias|pageview|page_view)$/i;
/** Keys only an analytics call carries beside its event: who and which session, the library, the sending time. */
const TRACKING_KEYS = ["distinct_id", "anonymousId", "anonymous_id", "properties", "context", "sentAt", "sent_at", "messageId", "session_id", "sessionId", "client_id", "cid", "$lib", "$current_url", "measurement_id", "api_key"];

/** One JSON record that is plainly an analytics call: an event name and a tracking key, and nothing of a query (GraphQL's query, mutation). Pure. */
function analyticsRecord(r: unknown): boolean {
  if (!r || typeof r !== "object" || Array.isArray(r)) return false;
  const o = r as Record<string, unknown>;
  if ("query" in o || "mutation" in o || "operationName" in o || "variables" in o) return false;
  const named = EVENT_KEYS.some((k) => typeof o[k] === "string" && (o[k] as string).trim() !== "") || (typeof o.type === "string" && EVENT_TYPES.test(o.type));
  return named && TRACKING_KEYS.some((k) => k in o);
}

/**
 * A request body that is plainly analytics by its shape: JSON whose every record (the body, its items, or
 * the items of its batch/events/data list) names an event and carries a tracking key; a form body of the
 * usual measurement protocol (v and tid, or en and cid); an error report's envelope (its first line names
 * an event id or a DSN). Anything else, GraphQL's batches of queries included, is not. Pure.
 */
export function analyticsBody(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  try {
    const v = JSON.parse(t) as unknown;
    const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
    const list = Array.isArray(v) ? v : (["batch", "events", "data"].map((k) => o?.[k]).find(Array.isArray) as unknown[] | undefined) ?? [v];
    return list.length > 0 && list.every(analyticsRecord);
  } catch {
    // not one JSON value: a form body, or lines
  }
  const first = t.split("\n")[0]!.trim();
  if (first.startsWith("{")) {
    try {
      const head = JSON.parse(first) as Record<string, unknown>;
      if (head && typeof head === "object" && ("dsn" in head || ("event_id" in head && "sent_at" in head))) return true;
    } catch {
      return false;
    }
    return false;
  }
  if (/^[\w.$%-]+=[^&]*(?:&[\w.$%-]+=[^&]*)*$/.test(t)) {
    const q = new URLSearchParams(t);
    return (q.has("v") && q.has("tid")) || (q.has("en") && q.has("cid"));
  }
  return false;
}

/**
 * A write request that is plainly analytics, never a save: sent to an analytics host, or a POST whose
 * address ends in a counting word (events, collect, track, log, batch, e, i…) and whose body is empty
 * or analytics by its shape (analyticsBody). A PUT, PATCH or DELETE, a POST to such an address with a
 * record in its body (a calendar's /events, GraphQL's /batch), and any other address are writes. Pure.
 */
export function plainlyAnalytics(method: string, url: string, body: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (NOT_A_SAVE_HOST.test(u.hostname)) return true;
  if (!/^POST$/i.test(method)) return false;
  const last = u.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
  if (!NOT_A_SAVE.test(`/${last}`) && !/(^|\/)v\d*\/(events?|track|collect)\/?$/i.test(u.pathname)) return false;
  return body.trim() === "" || analyticsBody(body);
}

/** The longest a run waits, after its last action, for a save the page holds back (a debounce) before the change is looked for again. */
export const LATE_SAVE_MS = 3_200;

/**
 * Waits, in a run that makes or changes something, for a save the page holds back after the run's last
 * typing or press (a debounce, an autosave): until a write (not plainly analytics, or a socket frame)
 * goes out at or after that action, or LATE_SAVE_MS after it, whichever is first. Nothing to wait for
 * when one went out already. Never a pass: only gives the fresh-load proof the page as it settled.
 */
export async function waitForLateSave(w: { list: readonly WriteRequest[]; elsewhere: readonly WriteRequest[]; sent: readonly { seq: number }[] }, o: { lastSeq: number; lastActionAt: number; page: Page; maxMs?: number; signal?: AbortSignal }): Promise<boolean> {
  const went = () => w.list.some((r) => r.seq >= o.lastSeq && !r.analytics) || w.elsewhere.some((r) => r.seq >= o.lastSeq) || w.sent.some((f) => f.seq >= o.lastSeq);
  const until = o.lastActionAt + (o.maxMs ?? LATE_SAVE_MS);
  while (!went() && Date.now() < until && !o.signal?.aborted) await o.page.waitForTimeout(Math.min(250, Math.max(1, until - Date.now()))).catch(() => {});
  return went();
}

/**
 * Whether a change seen only on screen (pageOnlySeen, wizardDoneSeen) may pass a run: never when the
 * goal says in its own words that it must be saved or kept (saysKeep): a page that keeps nothing anywhere
 * didn't keep it. The plan's rule: a rule relaxes only when the browser shows nothing was written and the
 * goal does not say save or keep. Pure.
 */
export function pageOnlyMayPass(goal: string): boolean {
  return !saysKeep(goal);
}
