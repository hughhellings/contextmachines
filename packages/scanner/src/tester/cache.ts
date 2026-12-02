/**
 * A test that passed, saved so the next run replays it with no AI: the goal, the address, the steps
 * and, for each step, the actions that were done, each element by role and name. Never a snapshot, a
 * prompt, a cookie or a typed secret: a --var value stays its {name}.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve as resolvePath } from "node:path";
import { placeholderNames } from "./placeholders.ts";
import { labelFrom } from "./steplabel.ts";
import { viewportName, type ViewportName } from "./viewport.ts";
import { CARD_RULES_VERSION, goalCardFrom } from "./goalspec.ts";
import type { GoalCard } from "./goalspec-types.ts";
import { loosenedSteps } from "./viewguard.ts";
import { ACTION_TYPES, ANSWER_PART_KINDS, BARE_CHECKS, CHECK_KINDS, ELEMENT_STATES, FIELD_ROLES, type ElementState, holdMs, modifiersFrom, TEXT_FORMATS, type AnswerBox, type AnswerPart, type Period, type CachedAction, type Check, type PlannedStep, type StepLabel, type Target } from "./types.ts";

/** The newest matching rules this code replays by (act.ts says what they are). */
export const KNOWN_RULES = 2;

/**
 * The planning rules a saved test passed under: 1 is intent coverage, the check measured before the
 * save, and the goal judge (a fresh or healed run that passed them all). A saved test with this number
 * was not recorded under older rules, so it is never planned again for being stale (run.ts staleSteps).
 */
export const PLAN_RULES = 1;

/** An app's name (contextmachines.config.json "identity"): its tests are one app's on any address (a preview). */
export const IDENTITY = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** A saved test's own id (SavedTest.id): eight lower-case hex characters, made once and never changed. */
export const TEST_ID = /^[0-9a-f]{8}$/;

/** A fresh test id: random, so two tests made at once never share one. */
export const newTestId = (): string => randomBytes(4).toString("hex");

/** An id as read from a file or a caller: only a well-formed one, else none. */
export const testIdFrom = (v: unknown): string | undefined => (typeof v === "string" && TEST_ID.test(v) ? v : undefined);

export interface SavedStep extends PlannedStep {
  /** What was done, for replay. Only a draft's step may have none yet: its first run asks the AI to do it. */
  actions?: CachedAction[];
  /** A check only (an Assert card): nothing is done, its check is measured where the step before left the page. */
  assert?: true;
}

export interface SavedTest {
  version: 1;
  /**
   * The test's own id (TEST_ID): made when it is first written, and kept on every replay, heal, edit, rename
   * of its file and reworded goal, so the test is found by it whatever it is called. None: a test saved before
   * ids, which still loads and gets one the next time it is written.
   */
  id?: string;
  /**
   * The matching rules its targets were saved under (act.ts RULES): 2 adds the counts, test ids,
   * addresses and words. None: saved before they had a number, and replayed exactly as then. One
   * higher than this code knows is refused, never half-used.
   */
  rules?: number;
  /** The planning rules it passed under (PLAN_RULES). None: saved before they had a number. */
  planRules?: number;
  goal: string;
  url: string;
  steps: SavedStep[];
  savedAt: string;
  /**
   * A starter test that hasn't passed yet (learn writes these, from the journeys it walked to their
   * end): run like any test, and its first full pass saves it without this.
   */
  draft?: true;
  /**
   * A draft the tester wrote itself after a run that ended NOT SURE or FAIL (draft.ts draftOf): its steps
   * before this place passed and keep what was done; this step and the ones after keep the check planned
   * then, done live next run against that same check. Only with `draft`. None: a starter draft (learn's).
   */
  pendingFrom?: number;
  /** A visitor's test (a task suggested for the site): replayed signed out, a consent wall answered "no" first. */
  visitor?: true;
  /** The test account it was saved with (--as admin): replayed signed in as that account, never another. */
  as?: string;
  /** The app it was saved for (the project's "identity"): replayed, healed and saved on any address of that app. */
  identity?: string;
  /**
   * A SHA-256 of the person's notes about the site it passed with (notes.ts), never the notes: notes that
   * changed since plan it again from its goal (run.ts replanOf). None: saved with no notes.
   */
  notes?: string;
  /**
   * Its setup, in plain words (like test fixtures): made first as its own run, replayed from
   * <folder>/setup/<slug of these words>.json; the test runs only if it passed (else BLOCKED TEST_SETUP_FAILED).
   */
  before?: string;
  /** Its clean-up, in plain words: run last, once its setup passed, whatever the test's result. */
  after?: string;
  /**
   * Turned off (a disabled test): left out of a suite run (`contextmachines test`), the
   * app's Run all, groups and schedules, and said as turned off there; it still runs when named on its own.
   */
  disabled?: true;
  /**
   * The screen size it runs at (viewport.ts presets): replayed at it; `--viewport` or the
   * app's Run picks another for one run only. Not written for desktop, the default.
   */
  viewport?: Exclude<ViewportName, "desktop">;
  /** The goal card it ran with (goalspec.ts): shown before a run, reused only for this goal, host and card rules. */
  goalCard?: GoalCard;
  /** The card rules its card was read under (goalspec.ts CARD_RULES_VERSION). */
  goalCardRules?: number;
  /**
   * A person kept or edited its checks (viewedit.ts writeBack): a re-plan from the goal never goes over them
   * (run.ts replanOf), and a run saving it again may not loosen one (writeSaved).
   */
  checksBy?: "person";
  /** A SHA-256 of its checks as they were last saved (checksHash). */
  checksHash?: string;
  /** A person saved a check that checks less than before (typed "weaker", or --accept-weaker): every report says so. */
  loosened?: true;
  /** A question's answer as it was proven when saved (answer.ts): a replay checks every quote again, never shows it unchecked. */
  answer?: SavedAnswer;
  /**
   * The goal as the person typed it, each wording read into this plain line (goalline.ts), newest first: a re-typed
   * goal with one of these exact words (typedWords) finds this test with no AI. Dropped when the goal is reworded (it
   * no longer says what runs).
   */
  typed?: string[];
  /** The line rules its line was read under (goalline.ts LINE_RULES_VERSION): only with `typed`. */
  lineRules?: number;
}

/** A saved question's answer (answer.ts). Masked. */
export interface SavedAnswer {
  kind: "fact" | "howto";
  text: string;
  quotes: { text: string; url: string }[];
  subject: string[];
  /** fact: the page's own name of the item the answer is in. */
  item?: string;
  /** fact: the AI's item as the page draws it: a replay proves the parts in that box again. */
  box?: AnswerBox;
  /** fact: what the text was written from: a replay proves each one again and writes the text again. */
  parts?: AnswerPart[];
  /** fact: the switch pressed for the parts read after it: a replay presses it again. */
  pressed?: { name: string; period: Period };
  /** The first reading's billing period. */
  period?: Period;
  at: string;
}

/** The most quotes, and parts, a saved answer keeps: a first reading's and a second reading's. */
const SAVED_ANSWER_MAX = 8;
/** The longest field of a saved part, in characters. */
const SAVED_PART_CHARS = 200;
const isPeriod = (v: unknown): v is Period => v === "month" || v === "year";
const shortText = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= SAVED_PART_CHARS;
/** An element's tag name, as a saved box keeps it. */
const TAG = /^[A-Z][A-Z0-9-]{0,40}$/;

/** A saved answer's part, as read or written: only a well formed one. */
function savedPartFrom(raw: unknown): AnswerPart | undefined {
  if (!isObj(raw) || !shortText(raw.value) || !shortText(raw.quote) || !ANSWER_PART_KINDS.includes(raw.kind as AnswerPart["kind"])) return undefined;
  for (const k of ["per", "label", "pressed", "saving", "find"] as const) if (raw[k] !== undefined && !shortText(raw[k])) return undefined;
  if ((raw.rate !== undefined && !isPeriod(raw.rate)) || (raw.billing !== undefined && !isPeriod(raw.billing)) || (raw.bound !== undefined && raw.bound !== "from" && raw.bound !== "up to")) return undefined;
  const { value, kind, quote, find, rate, billing, per, bound, label, pressed, saving } = raw as unknown as AnswerPart;
  return { value, kind, quote, ...(find ? { find } : {}), ...(rate ? { rate } : {}), ...(billing ? { billing } : {}), ...(per ? { per } : {}), ...(bound ? { bound } : {}), ...(label ? { label } : {}), ...(pressed ? { pressed } : {}), ...(saving ? { saving } : {}) };
}

/** A saved answer, as read or written: only a well formed one. A FACT answer without the parts it was written from reads as none. */
export function savedAnswerFrom(raw: unknown): SavedAnswer | undefined {
  if (!isObj(raw) || (raw.kind !== "fact" && raw.kind !== "howto") || typeof raw.text !== "string" || !raw.text || raw.text.length > 600) return undefined;
  if (!Array.isArray(raw.quotes) || !raw.quotes.length || raw.quotes.length > SAVED_ANSWER_MAX) return undefined;
  const quotes = raw.quotes.map((q) => (isObj(q) && typeof q.text === "string" && q.text.length >= 1 && q.text.length <= 200 && typeof q.url === "string" ? { text: q.text, url: q.url } : undefined));
  if (quotes.some((q) => !q)) return undefined;
  const parts = Array.isArray(raw.parts) && raw.parts.length <= SAVED_ANSWER_MAX ? raw.parts.map(savedPartFrom) : [];
  if (raw.kind === "fact" && (!parts.length || parts.some((p) => !p))) return undefined;
  const subject = Array.isArray(raw.subject) ? raw.subject.filter((w): w is string => typeof w === "string" && w.length > 0 && w.length <= 60).slice(0, 12) : [];
  const pressed = isObj(raw.pressed) && shortText(raw.pressed.name) && isPeriod(raw.pressed.period) ? { name: raw.pressed.name, period: raw.pressed.period } : undefined;
  const box = isObj(raw.box) && shortText(raw.box.name) && typeof raw.box.tag === "string" && TAG.test(raw.box.tag) ? { name: raw.box.name, tag: raw.box.tag } : undefined;
  return { kind: raw.kind, text: raw.text, quotes: quotes as SavedAnswer["quotes"], subject, ...(raw.kind === "fact" && shortText(raw.item) ? { item: raw.item } : {}), ...(raw.kind === "fact" && box ? { box } : {}), ...(raw.kind === "fact" ? { parts: parts as AnswerPart[] } : {}), ...(raw.kind === "fact" && pressed ? { pressed } : {}), ...(isPeriod(raw.period) ? { period: raw.period } : {}), at: typeof raw.at === "string" ? raw.at : "" };
}

/** A check with its keys in order, so the same check always gives the same text. */
function canonCheck(v: unknown): unknown {
  return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonCheck(x)])) : v;
}

/** A SHA-256 of a test's checks (each step's check, its "and" checks, and whether it is check-only). Pure. */
export function checksHash(steps: readonly Pick<SavedStep, "check" | "also" | "assert">[]): string {
  const said = steps.map((s) => ({ check: canonCheck(s.check), also: (s.also ?? []).map(canonCheck), assert: s.assert === true }));
  return createHash("sha256").update(JSON.stringify(said)).digest("hex");
}

/** A saved test's person fields, as read or written: only well formed ones. */
function personFields(o: { id?: unknown; checksBy?: unknown; checksHash?: unknown; loosened?: unknown }): Pick<SavedTest, "id" | "checksBy" | "checksHash" | "loosened"> {
  const id = testIdFrom(o.id);
  return {
    ...(id ? { id } : {}),
    ...(o.checksBy === "person" ? { checksBy: "person" as const } : {}),
    ...(typeof o.checksHash === "string" && /^[0-9a-f]{64}$/.test(o.checksHash) ? { checksHash: o.checksHash } : {}),
    ...(o.loosened === true ? { loosened: true as const } : {}),
  };
}

/** A short file name from the goal, cut at a word: "open the docs and search for locator" → "open-the-docs-and-search-for-locator". */
export function slugOf(goal: string): string {
  const words = goal.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").split(/[\s_-]+/).filter(Boolean);
  let slug = "";
  for (const word of words) {
    const longer = slug ? `${slug}-${word}` : word;
    if (longer.length > 40 && slug) break;
    slug = longer.slice(0, 60);
  }
  return slug || "test";
}

/** A host as a file name: "localhost:3000" → "localhost-3000". The tests' folders and the saved sessions use it. */
export const hostSlug = (url: string) => new URL(url).host.replace(/[^\w.-]+/g, "-");

/** The folder a test is filed under: the app's name when the project has one, else its host. */
export const folderFor = (url: string, identity?: string) => (identity && IDENTITY.test(identity) ? identity : hostSlug(url));

/** Where a goal's saved test lives: one folder per app (or per host), so staging and production without a name are two tests. */
export function savedPathFor(testsDir: string, goal: string, url: string, identity?: string): string {
  const folder = join(testsDir, folderFor(url, identity));
  const slug = slugOf(goal);
  const whole = goal.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").split(/[\s_-]+/).filter(Boolean).join("-");
  if (slug === whole || !whole) return join(folder, `${slug}.json`);
  // A long goal's slug is only its first words, so two goals could share it: a short stable hash of the whole goal keeps them apart.
  const named = join(folder, `${slug}-${createHash("sha256").update(goal).digest("hex").slice(0, 6)}.json`);
  if (existsSync(named)) return named;
  // A test saved before the hash was added stays this goal's file while it is still for this goal.
  const before = join(folder, `${slug}.json`);
  try {
    if (existsSync(before) && (JSON.parse(readFileSync(before, "utf8")) as { goal?: unknown }).goal === goal) return before;
  } catch {
    // unreadable: the new name is used
  }
  return named;
}

/** Every saved test's file under `testsDir` (its own files and each host's folder), in a steady order. */
export function listSaved(testsDir: string): string[] {
  return findSaved(testsDir, "");
}

/** Whether there are saved tests for this address: its app's folder (or its host's) under `testsDir`. */
export function savedForHost(testsDir: string, url: string, identity?: string): boolean {
  const folder = folderFor(url, identity);
  return listSaved(testsDir).some((f) => basename(dirname(f)) === folder);
}

/** Whether a saved test run at `url` is at home: its own origin, or any address of the same named app. */
export function atHome(saved: Pick<SavedTest, "url" | "identity">, url: string, identity?: string): boolean {
  if (new URL(url).origin === new URL(saved.url).origin) return true;
  return Boolean(identity) && saved.identity === identity;
}

/** The {name}s a saved test types or checks: each needs a --var (or CM_VAR_<NAME>) to replay. */
export function varsUsed(test: SavedTest): string[] {
  return placeholderNames(JSON.stringify(test.steps));
}

/** Saved tests whose file name starts with `name` ("open-the-docs"), in any host's folder. */
export function findSaved(testsDir: string, name: string): string[] {
  const found: string[] = [];
  const look = (dir: string, depth: number) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      const path = join(dir, entry);
      if (entry.endsWith(".json") && entry.startsWith(name)) found.push(path);
      else if (depth === 0 && statSync(path, { throwIfNoEntry: false })?.isDirectory()) look(path, 1);
    }
  };
  look(testsDir, 0);
  return found;
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** A check as said by anyone (the AI, a saved file), or nothing when it isn't one of the five. */
export function checkFrom(v: unknown): Check | undefined {
  if (!isObj(v)) return undefined;
  const kind = str(v.kind);
  // A claim about every item of a list or table (items.ts): saved as every_item with its mode; the planner writes
  // items_every, items_only or items_none (its schema has no field for the mode). Text, or a control by role and
  // name, is what each item must show; `within` (or, from the planner, nothing) names the list.
  const itemsMode = kind === "every_item" ? str(v.mode) : kind === "items_every" ? "every" : kind === "items_only" ? "only" : kind === "items_none" ? "none" : undefined;
  if (itemsMode !== undefined) {
    if (itemsMode !== "every" && itemsMode !== "only" && itemsMode !== "none") return undefined;
    const text = str(v.text)?.replace(/\s+/g, " ").trim().slice(0, 200);
    const role = str(v.role)?.trim().toLowerCase().slice(0, 40);
    const name = str(v.name)?.replace(/\s+/g, " ").trim().slice(0, 200);
    const within = str(v.within)?.replace(/\s+/g, " ").trim().slice(0, 200);
    const price = v.price === true;
    const control = role && name ? { role, name } : undefined;
    if (!control && !text && !price) return undefined;
    // A price limit kept with a saved "every" price check, only whole and well formed (an op, a finite number, a currency
    // sign, or "" for a bare number read from a Price column): "none"/"only" never read a limit, so one kept there would
    // claim what nothing measured.
    const b = isObj(v.bound) ? v.bound : undefined;
    const opSaid = str(b?.op);
    const op = (["<", "<=", ">", ">="] as const).find((o) => o === opSaid);
    const value = typeof b?.value === "number" && Number.isFinite(b.value) && b.value >= 0 ? b.value : undefined;
    const currency = str(b?.currency)?.trim();
    const bound = itemsMode === "every" && price && !control && op && value !== undefined && currency !== undefined && /^(?:[£$€¥₹]|)$/.test(currency) ? { op, value, currency } : undefined;
    return { kind: "every_item", mode: itemsMode, ...(control ? control : price ? { price: true as const } : { text: text! }), ...(within ? { within } : {}), ...(bound ? { bound } : {}) };
  }
  if (!kind || !(CHECK_KINDS as readonly string[]).includes(kind)) return undefined;
  if ((BARE_CHECKS as readonly string[]).includes(kind)) return { kind } as Check;
  if (kind === "signed_in") {
    const text = str(v.text)?.trim();
    const url = str(v.url)?.trim();
    const left = str(v.left)?.trim();
    return { kind, ...(text ? { text } : {}), ...(url ? { url } : {}), ...(left ? { left } : {}) };
  }
  // Judged by an AI, never turned into a measured one: a claim of 1 to 200 characters.
  if (kind === "judged") {
    const claim = str(v.claim)?.replace(/\s+/g, " ").trim();
    return claim && claim.length <= 200 ? { kind, claim } : undefined;
  }
  if (kind === "element_visible") {
    const role = str(v.role)?.trim();
    const name = str(v.name)?.trim() ?? "";
    // An exact count of what shows ("three Delete buttons"): only with a name, never with inView; a planner's 0 means none asked.
    const count = typeof v.count === "number" && Number.isInteger(v.count) && v.count >= 1 && v.count <= 200 && name && v.inView !== true ? v.count : undefined;
    return role ? { kind, role, name, ...(v.inView === true ? { inView: true } : {}), ...(count ? { count } : {}), ...(v.ownRole === true && name ? { ownRole: true as const } : {}) } : undefined;
  }
  // The state may come as `state`, or in `text` (the planner's schema has no field of its own for it).
  if (kind === "element_state") {
    const role = str(v.role)?.trim().toLowerCase();
    const state = (str(v.state) || str(v.text))?.trim().toLowerCase();
    if (!role || !state || !(ELEMENT_STATES as readonly string[]).includes(state)) return undefined;
    const name = str(v.name)?.trim() ?? "";
    // A count only means something with no name ("both" = 2); a planner's 0 means none asked.
    const count = typeof v.count === "number" && Number.isInteger(v.count) && v.count >= 1 && v.count <= 200 && !name ? v.count : undefined;
    return { kind, role, name, state: state as ElementState, ...(count ? { count } : {}) };
  }
  // The value may come as `value`, or in `text` (the planner's schema has no field of its own for it).
  if (kind === "field_value") {
    const role = str(v.role)?.trim().toLowerCase();
    const value = (str(v.value) || str(v.text))?.trim();
    return role && value && (FIELD_ROLES as readonly string[]).includes(role) ? { kind, role, name: str(v.name)?.trim() ?? "", value } : undefined;
  }
  if (kind === "text_formatted") {
    const text = str(v.text)?.trim();
    const format = (str(v.format) ?? str(v.name))?.trim().toLowerCase();
    return text && format && (TEXT_FORMATS as readonly string[]).includes(format) ? { kind, text, format } : undefined;
  }
  const text = str(v.text)?.trim();
  if (text && kind === "text_visible" && v.inView === true) return { kind, text, inView: true };
  return text ? { kind: kind as "text_visible" | "url_contains" | "title_contains" | "download_contains", text } : undefined;
}

/**
 * A check as a saved file holds it: checkFrom, plus the fields only a run's own plan or a person's edit sets
 * (never the planner's text), so a replay measures what was saved: an every_item's subject (`about`), the
 * goal's list (`scope`), `named` and `soft`, element_visible's `only`, and a question's `mended` check. A subject or list that is there but
 * empty or longer than 200 characters makes it not a check (never dropped, which would read less). Pure.
 */
export function savedCheckFrom(v: unknown): Check | undefined {
  const c = checkFrom(v);
  if (!c || !isObj(v)) return c;
  if (c.kind === "element_visible" && v.only === true) return { ...c, only: true };
  if ((c.kind === "text_visible" || c.kind === "url_contains") && v.mended === true) return { ...c, mended: true };
  if (c.kind !== "every_item") return c;
  const words = (k: "about" | "scope"): string | undefined | false => {
    if (v[k] === undefined) return undefined;
    const s = str(v[k])?.replace(/\s+/g, " ").trim();
    return s && s.length <= 200 ? s : false;
  };
  const about = words("about");
  const scope = words("scope");
  if (about === false || scope === false) return undefined;
  return { ...c, ...(about !== undefined ? { about } : {}), ...(scope !== undefined ? { scope } : {}), ...(v.named === true ? { named: true as const } : {}), ...(v.soft === true ? { soft: true as const } : {}) };
}

/** A short string, or nothing: a field longer than `max` (or not a string) makes the target not one. */
const short = (v: unknown, max: number): string | undefined | false => (v === undefined ? undefined : typeof v === "string" && v.length <= max ? v : false);

/** A saved element, checked field by field: the optional fields must be what they say, and short. */
function targetFrom(t: unknown): Target | undefined {
  if (!isObj(t) || typeof t.role !== "string" || typeof t.name !== "string" || !Number.isInteger(t.nth) || (t.nth as number) < 0 || t.role.length > 40) return undefined;
  const out: Target = { role: t.role, name: t.name, nth: t.nth as number };
  if (t.within !== undefined) {
    if (!isObj(t.within) || typeof t.within.role !== "string" || typeof t.within.name !== "string" || t.within.role.length > 40 || t.within.name.length > 200) return undefined;
    out.within = { role: t.within.role, name: t.within.name };
  }
  for (const [key, max] of [["href", 500], ["text", 80], ["testid", 100], ["near", 80]] as const) {
    const value = short(t[key], max);
    if (value === false) return undefined;
    if (value !== undefined) out[key] = value;
  }
  if (t.of !== undefined) {
    if (!Number.isInteger(t.of) || (t.of as number) < 0) return undefined;
    out.of = t.of as number;
  }
  // A frame's path, or for a frame its page wrote (about:srcdoc, about:blank), "srcdoc" or "blank".
  if (t.frame !== undefined) {
    if (!isObj(t.frame) || typeof t.frame.path !== "string" || !(t.frame.path.startsWith("/") || /^(?:srcdoc|blank)$/.test(t.frame.path)) || t.frame.path.length > 300 || !Number.isInteger(t.frame.nth) || (t.frame.nth as number) < 0 || (t.frame.nth as number) > 50) return undefined;
    out.frame = { path: t.frame.path, nth: t.frame.nth as number };
  }
  return out;
}

function actionFrom(v: unknown): CachedAction | undefined {
  if (!isObj(v) || !(ACTION_TYPES as readonly string[]).includes(String(v.type))) return undefined;
  const target = targetFrom(v.target);
  // Keys held for a click, a double-click or a right-click; anything else there and it isn't one.
  const mods = v.mods === undefined ? [] : Array.isArray(v.mods) && v.mods.every((m) => typeof m === "string") ? modifiersFrom(v.mods) : undefined;
  const held = mods?.length ? { mods } : {};
  switch (v.type) {
    case "click":
      return target && mods ? { type: "click", target, ...held, ...(v.stop === true ? { stop: true as const, ...(v.sends === true ? { sends: true as const } : {}) } : {}) } : undefined;
    case "hover":
      return target ? { type: v.type, target } : undefined;
    case "long_press":
      return target && (v.ms === undefined || typeof v.ms === "number") ? { type: "long_press", target, ms: holdMs(v.ms) } : undefined;
    case "fill":
    case "select":
      return target && typeof v.value === "string" ? { type: v.type, target, value: v.value, ...(v.madeUp === true ? { madeUp: true as const } : {}) } : undefined;
    case "type": {
      if (typeof v.value !== "string") return undefined;
      const into = v.into === undefined ? undefined : targetFrom(v.into);
      if (v.into !== undefined && !into) return undefined;
      return { type: "type", value: v.value, ...(into ? { into } : {}), ...(v.madeUp === true ? { madeUp: true as const } : {}) };
    }
    case "press":
      return typeof v.key === "string" ? { type: "press", key: v.key } : undefined;
    case "scroll":
      if (v.target !== undefined && !target) return undefined;
      return { type: "scroll", direction: v.direction === "up" ? "up" : "down", ...(target ? { target } : {}) };
    case "back":
      return { type: "back" };
    case "dblclick":
    case "rightclick":
      return target && mods ? { type: v.type, target, ...held, ...(v.type === "dblclick" && typeof v.text === "string" && v.text.trim() && v.text.length <= 200 ? { text: v.text } : {}) } : undefined;
    case "check":
    case "uncheck":
      return target ? { type: v.type, target } : undefined;
    case "scroll_to":
      if (v.target !== undefined && !target) return undefined;
      return typeof v.text === "string" && v.text.length <= 200 ? { type: "scroll_to", text: v.text, ...(target ? { target } : {}) } : undefined;
    // The widget verbs, each with its element and its value (a sample kind or a path, a number, "x,y").
    case "upload":
    case "drag_at":
    case "slide":
      return target && typeof v.value === "string" && v.value.length <= 500 ? { type: v.type, target, value: v.value } : undefined;
    case "drag": {
      const to = v.to === undefined ? undefined : targetFrom(v.to);
      if ((v.target !== undefined && !target) || (v.to !== undefined && !to)) return undefined;
      const from = typeof v.from === "string" && v.from.length <= 200 ? v.from : undefined;
      const onto = typeof v.onto === "string" && v.onto.length <= 200 ? v.onto : undefined;
      return (target || from) && (to || onto) ? { type: "drag", ...(target ? { target } : { from: from! }), ...(to ? { to } : { onto: onto! }) } : undefined;
    }
    case "download":
      return target ? { type: "download", target } : undefined;
    case "switch_tab":
      return typeof v.value === "string" && /^\d{1,2}$/.test(v.value) ? { type: "switch_tab", value: v.value } : undefined;
    case "click_at":
      if (!(typeof v.x === "number" && typeof v.y === "number" && Number.isFinite(v.x) && Number.isFinite(v.y) && typeof v.name === "string" && v.name.length <= 200)) return undefined;
      return { type: "click_at", x: v.x, y: v.y, name: v.name, ...(typeof v.what === "string" && v.what.length <= 200 ? { what: v.what } : {}), ...(typeof v.vw === "number" && typeof v.vh === "number" && Number.isFinite(v.vw) && Number.isFinite(v.vh) ? { vw: v.vw, vh: v.vh } : {}), ...(v.press === "right" || v.press === "double" || v.press === "hover" ? { press: v.press } : v.press === "drag" && typeof v.by === "string" && /^-?\d{1,4},-?\d{1,4}$/.test(v.by) ? { press: "drag", by: v.by } : {}) };
    case "navigate":
      return typeof v.url === "string" ? { type: "navigate", url: v.url } : undefined;
    case "wait":
      return typeof v.ms === "number" ? { type: "wait", ms: Math.min(5000, Math.max(0, v.ms)) } : undefined;
    default:
      return undefined;
  }
}

/** A saved test read back, checked field by field: anything that isn't one is an error, never half-used. */
/** A test's Before and After as kept: one line of plain words each, at most 500 characters; anything else is left out. */
export function setupFields(o: { before?: unknown; after?: unknown }): { before?: string; after?: string } {
  const one = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 500) : "");
  const before = one(o.before);
  const after = one(o.after);
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
}

export function readSaved(path: string): SavedTest {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path} couldn't be read as a saved test: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
  }
  if (!isObj(data) || data.version !== 1 || typeof data.goal !== "string" || typeof data.url !== "string" || !Array.isArray(data.steps)) throw new Error(`${path} isn't a saved test`);
  if (data.rules !== undefined && (!Number.isInteger(data.rules) || (data.rules as number) < 1)) throw new Error(`${path} isn't a saved test: its rules aren't a number`);
  if (typeof data.rules === "number" && data.rules > KNOWN_RULES) throw new Error(`${path} was made by a newer contextmachines (matching rules ${data.rules}): update it to run this test`);
  const draft = data.draft === true;
  const steps: SavedStep[] = [];
  for (const s of data.steps) {
    const check = isObj(s) ? savedCheckFrom(s.check) : undefined;
    // A step with nothing to replay is only a draft's: anywhere else it would pass on its check alone.
    const recorded = isObj(s) && Array.isArray(s.actions);
    if (!isObj(s) || typeof s.title !== "string" || typeof s.intent !== "string" || !check || (!recorded && !draft)) throw new Error(`${path} has a step that isn't one`);
    // The checks a folded step must also meet (run.ts foldLooks): each a measured one, or the step isn't one (never dropped).
    const also = s.also === undefined ? [] : Array.isArray(s.also) ? s.also.map(savedCheckFrom) : [undefined];
    if (also.some((c) => !c || c.kind === "none" || c.kind === "judged")) throw new Error(`${path} has a step that isn't one`);
    const more = also.length ? { also: also as Check[] } : {};
    if (!recorded) {
      steps.push({ title: s.title, intent: s.intent, check, ...more, ...labelOf(s.does) });
      continue;
    }
    const actions = (s.actions as unknown[]).map(actionFrom);
    if (actions.some((a) => !a)) throw new Error(`${path} has an action that isn't one`);
    steps.push({ title: s.title, intent: s.intent, check, ...more, actions: actions as CachedAction[], ...(s.assert === true && !actions.length ? { assert: true as const } : {}), ...labelOf(s.does) });
  }
  if (!steps.length) throw new Error(`${path} has no steps`);
  // A test's last step must measure something, a draft's or not: a test that checks nothing would
  // always pass. A step that measures nothing must be followed by one that does, and must do something.
  if (steps.at(-1)!.check.kind === "none") throw new Error(`${path} is a ${draft ? "draft" : "test"} whose last step checks nothing`);
  for (const [i, s] of steps.entries()) {
    if (s.check.kind !== "none") continue;
    if (steps[i + 1]!.check.kind === "none") throw new Error(`${path}: step ${i + 1} checks nothing, so step ${i + 2} must check something`);
    if (s.actions && !s.actions.length) throw new Error(`${path}: step ${i + 1} does nothing and checks nothing`);
  }
  const id = testIdFrom(data.id);
  return { version: 1, ...(id ? { id } : {}), ...(typeof data.rules === "number" ? { rules: data.rules } : {}), ...(Number.isInteger(data.planRules) && (data.planRules as number) >= 1 ? { planRules: data.planRules as number } : {}), goal: data.goal, url: data.url, steps, savedAt: typeof data.savedAt === "string" ? data.savedAt : "", ...(draft ? { draft: true as const } : {}), ...(draft && Number.isInteger(data.pendingFrom) && (data.pendingFrom as number) >= 0 && (data.pendingFrom as number) <= steps.length ? { pendingFrom: data.pendingFrom as number } : {}), ...(data.visitor === true ? { visitor: true as const } : {}), ...(typeof data.as === "string" && /^[a-z0-9_-]{1,32}$/.test(data.as) ? { as: data.as } : {}), ...(typeof data.identity === "string" && IDENTITY.test(data.identity) ? { identity: data.identity } : {}), ...(typeof data.notes === "string" && /^[0-9a-f]{64}$/.test(data.notes) ? { notes: data.notes } : {}), ...setupFields(data), ...(data.disabled === true ? { disabled: true as const } : {}), ...savedViewport(data.viewport), ...savedCard(data), ...personFields(data), ...(savedAnswerFrom(data.answer) ? { answer: savedAnswerFrom(data.answer)! } : {}), ...typedFields(data) };
}

/** The longest typed goal kept, and the most wordings kept for one test (SavedTest.typed). */
export const TYPED_MAX_CHARS = 2000;
export const TYPED_WORDINGS_MAX = 5;

/** A typed goal's words as they are saved and looked up: one space between words, cut to TYPED_MAX_CHARS. Pure. */
export const typedWords = (typed: string): string => typed.replace(/\s+/g, " ").trim().slice(0, TYPED_MAX_CHARS);

/**
 * A saved test's typed wordings and line rules, as read or written: each a typed goal that isn't its goal, once,
 * the first TYPED_WORDINGS_MAX, with a rules number.
 */
function typedFields(o: { goal?: unknown; typed?: unknown; lineRules?: unknown }): Pick<SavedTest, "typed" | "lineRules"> {
  const words = (Array.isArray(o.typed) ? o.typed : []).flatMap((t) => (typeof t === "string" && typedWords(t) && typedWords(t) !== o.goal ? [typedWords(t)] : []));
  const typed = [...new Set(words)].slice(0, TYPED_WORDINGS_MAX);
  if (!typed.length || !Number.isInteger(o.lineRules) || (o.lineRules as number) < 1) return {};
  return { typed, lineRules: o.lineRules as number };
}

/**
 * The saved test on this host (its app's folder, or its host's) made from these exact typed words, spaces aside
 * (typedWords, SavedTest.typed), or undefined. The first in the folder's steady order when there are more.
 */
export function savedByTyped(testsDir: string, typed: string, url: string, identity?: string): SavedTest | undefined {
  const folder = folderFor(url, identity);
  for (const f of listSaved(testsDir)) {
    if (basename(dirname(f)) !== folder) continue;
    try {
      const text = readFileSync(f, "utf8");
      if (!text.includes('"typed"')) continue;
      const saved = readSaved(f);
      if (saved.typed?.includes(typedWords(typed)) && atHome(saved, url, identity)) return saved;
    } catch {
      // a file that can't be read is no test
    }
  }
  return undefined;
}

/** A saved goal card, as read or written: only a valid card for the test's own goal, with its rules number. */
function savedCard(o: { goal?: unknown; goalCard?: unknown; goalCardRules?: unknown }, rules?: number): { goalCard?: GoalCard; goalCardRules?: number } {
  const card = goalCardFrom(o.goalCard);
  if (!card || card.goal !== o.goal) return {};
  const n = Number.isInteger(o.goalCardRules) ? (o.goalCardRules as number) : rules;
  return { goalCard: card, ...(n !== undefined ? { goalCardRules: n } : {}) };
}

/** A saved step's typed label (steplabel.ts), or nothing: a test saved before labels, or one that isn't a label, reads as none. */
function labelOf(raw: unknown): { does?: StepLabel } {
  const does = labelFrom(raw);
  return does ? { does } : {};
}

/** A saved size, as read or written: none for desktop (the default) or for what isn't a preset. */
function savedViewport(raw: unknown): { viewport?: Exclude<ViewportName, "desktop"> } {
  const name = viewportName(raw);
  return name && name !== "desktop" ? { viewport: name } : {};
}

/** A query parameter's name that reads like a secret (a bypass token, a key, a signature), as the CLI's redact() reads it. */
const SECRET_PARAM = /(^|[-_.])(access|api|apikey|auth|bypass|code|credential|credentials|jwt|key|nonce|otp|pass|passwd|password|pwd|secret|session|sessionid|sid|sig|signature|state|ticket|token)s?($|[-_.])|token|secret|password|apikey|signature|credential|oobcode|^__clerk/i;
/** A value that reads like one whatever its name: a long run of mixed letters and digits. */
const SECRET_VALUE = /^(?=.*\d)(?=.*[a-z])[\w~+/=%.-]{20,}$/i;

/**
 * An address as it is saved, without what reads like a secret in it (a deployment's bypass token, a
 * signed link's signature) or a user name and password: saved tests are meant to be committed. A
 * test that needs one gets it again from --url.
 */
export function withoutSecrets(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  u.username = "";
  u.password = "";
  for (const [name, value] of [...u.searchParams]) if (SECRET_PARAM.test(name) || SECRET_VALUE.test(value)) u.searchParams.delete(name);
  // A fragment that carries a token (a magic link's #access_token=…, an OAuth implicit grant) is
  // dropped whole; a page's own anchor or hash route (#pricing, #/settings) is kept.
  if (u.hash && secretFragment(u.hash.slice(1))) u.hash = "";
  return u.href;
}

/** A fragment that reads like it carries a secret: token-named fields, or a long random value. */
function secretFragment(fragment: string): boolean {
  let text = fragment;
  try {
    text = decodeURIComponent(fragment);
  } catch {
    // not encoded as it says: read as it is
  }
  const query = text.includes("?") ? text.slice(text.indexOf("?") + 1) : text;
  if (query.includes("=")) for (const [name, value] of new URLSearchParams(query)) if (SECRET_PARAM.test(name) || SECRET_VALUE.test(value)) return true;
  return SECRET_VALUE.test(text) || /^eyJ/.test(text);
}

/** Whether the saved test at `path` is turned off (false when there is none, or it can't be read). */
/** One field of the saved test at `path` as it is on disk (undefined when there is none, or it can't be read). */
function fileField(path: string, key: string): unknown {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isObj(data) ? data[key] : undefined;
  } catch {
    return undefined;
  }
}

function wasDisabled(path: string): boolean {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isObj(data) && data.disabled === true;
  } catch {
    return false;
  }
}

/**
 * The id a test is written under at `path`. The file's own when the file holds this same test (its goal is
 * the one being written: a replay, a heal, an edit), or when the caller says it is (the id given is the
 * file's: a reworded goal). Else the one given (a moved test), else a new one: a test written before ids, or
 * a different test replacing the one saved there, which never takes that test's id. An id another saved test
 * in the same tests folder already holds (a file copied whole) is never written again: this one gets a new one.
 */
function idFor(path: string, test: Pick<SavedTest, "id" | "goal">): string {
  const own = testIdFrom(fileField(path, "id"));
  const given = testIdFrom(test.id);
  const sameTest = own !== undefined && (given === own || fileField(path, "goal") === test.goal);
  const id = sameTest ? own : given ?? newTestId();
  return heldElsewhere(path, id) ? newTestId() : id;
}

/** Whether another saved test in `path`'s tests folder (its folder's parent, two levels as listSaved reads) has this id. */
function heldElsewhere(path: string, id: string): boolean {
  const me = resolvePath(path);
  return listSaved(dirname(dirname(me))).some((f) => {
    if (resolvePath(f) === me) return false;
    try {
      const text = readFileSync(f, "utf8");
      return text.includes(`"${id}"`) && testIdFrom((JSON.parse(text) as { id?: unknown }).id) === id;
    } catch {
      return false;
    }
  });
}

/** Whether a saved test is there to read. */
export const hasSaved = (path: string) => existsSync(path);

/**
 * Saves a test. `mask` takes out any --var value that found its way in (a value typed as itself).
 * Only a draft passed as one is written as one: a run that passed saves a plain test.
 *
 * A test whose checks a person kept (checksBy "person") keeps its id, mark and label through every save. A
 * save that isn't the person's own (`by` not "person": a run passing, healing or keeping a draft) may not
 * loosen any of the checks the file holds: then nothing is written, and why is returned (else undefined).
 */
export function writeSaved(path: string, test: Omit<SavedTest, "version" | "savedAt" | "disabled" | "viewport"> & { disabled?: boolean; viewport?: ViewportName; /** The person edited it this run, where the edit guards ran (run.ts): saved as theirs. Never written. */ editedBy?: "person" }, mask: (s: string) => string = (s) => s, o: { by?: "person" | "run" } = {}): string | undefined {
  // The person's fields: given, or the file's own (a run saving it again never drops them).
  const onFile = personFields({ id: fileField(path, "id"), checksBy: fileField(path, "checksBy"), checksHash: fileField(path, "checksHash"), loosened: fileField(path, "loosened") });
  const person = { ...onFile, ...personFields(test) };
  if (onFile.checksBy === "person" && o.by !== "person" && test.editedBy !== "person") {
    let kept: SavedTest | undefined;
    try {
      kept = readSaved(path);
    } catch {
      kept = undefined;
    }
    const loose = kept ? loosenedSteps(kept, test) : [];
    if (loose.length) return `not saved: a person kept this test's checks, and this run would check less (${loose.map((l) => `step ${l.step + 1}: ${l.why.join("; ")}`).join("; ")})`;
  }
  mkdirSync(dirname(path), { recursive: true });
  // Turned off: true or false says so; not said (a run that passed or healed saving it again), the file's own is kept.
  const disabled = test.disabled ?? wasDisabled(path);
  // Its screen size likewise: said (desktop clears it), or the file's own, so a run at another size for once never changes it.
  const viewport = test.viewport !== undefined ? savedViewport(test.viewport) : savedViewport(fileField(path, "viewport"));
  // Its setup words likewise: said (an empty one clears it), or the file's own, so a run saving it again never drops them.
  const setup = test.before !== undefined || test.after !== undefined ? setupFields(test) : setupFields({ before: fileField(path, "before"), after: fileField(path, "after") });
  // Its goal card likewise: given, or the file's own when that was for this same goal.
  const card = test.goalCard !== undefined ? savedCard(test, CARD_RULES_VERSION) : savedCard({ goal: test.goal, goalCard: fileField(path, "goalCard"), goalCardRules: fileField(path, "goalCardRules") });
  // Its typed wordings likewise: the given ones first, then the file's own when that was for this same goal under the
  // same line rules (a reworded goal drops them), so two wordings read into one line both find it.
  const lineRules = test.lineRules ?? fileField(path, "lineRules");
  const ownTyped = fileField(path, "goal") === test.goal && fileField(path, "lineRules") === lineRules ? fileField(path, "typed") : undefined;
  const typed = typedFields({ goal: test.goal, typed: [...(test.typed ?? []), ...(Array.isArray(ownTyped) ? ownTyped : [])], lineRules });
  // Its id (idFor): the file's own only when it holds this same test, never taken over by a different test.
  const id = idFor(path, test);
  // "goalSaved": the goal it was saved under, beside its Goal line, never read into a test. A Goal line
  // reworded in the file by hand is then found even when the file kept no card (testid.ts goalBeforeEdit).
  const saved: SavedTest & { goalSaved: string } = { version: 1, id, ...(test.rules ? { rules: test.rules } : {}), ...(test.planRules ? { planRules: test.planRules } : {}), goal: test.goal, goalSaved: test.goal, url: withoutSecrets(test.url), ...(test.draft ? { draft: true as const } : {}), ...(test.draft && Number.isInteger(test.pendingFrom) && test.pendingFrom! >= 0 && test.pendingFrom! <= test.steps.length ? { pendingFrom: test.pendingFrom! } : {}), ...(test.visitor ? { visitor: true as const } : {}), ...(test.as ? { as: test.as } : {}), ...(test.identity && IDENTITY.test(test.identity) ? { identity: test.identity } : {}), ...(test.notes && /^[0-9a-f]{64}$/.test(test.notes) ? { notes: test.notes } : {}), ...setup, ...(disabled ? { disabled: true as const } : {}), ...viewport, ...card, ...(person.checksBy ? { checksBy: person.checksBy, checksHash: checksHash(test.steps) } : {}), ...(person.loosened ? { loosened: true as const } : {}), ...(savedAnswerFrom(test.answer) ? { answer: savedAnswerFrom(test.answer)! } : {}), ...typed, steps: test.steps, savedAt: new Date().toISOString() };
  // The id is never masked: it is made here, never typed, and a --var value inside it would only break it.
  writeFileSync(path, `${JSON.stringify(saved, function (this: unknown, key: string, value: unknown) { return typeof value === "string" && !(this === saved && key === "id") ? mask(value) : value; }, 2)}\n`);
  return undefined;
}
