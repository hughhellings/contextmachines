/**
 * A goal or step that names the dropdown to choose in ("choose Green in the Colours dropdown", "pick
 * Large from the Size select", "choose Green in the Old Style Select Menu"). A check named by the VALUE
 * ({combobox "Green" selected}) holds when ANY dropdown on the page shows that value, so on a page with
 * several dropdowns it can pass through another one than the goal names. Here: the control's name read
 * from the words, the plan's checks aimed at that control (field_value), the actor kept to it, and the
 * named control's own options read when the actor is stuck, so a value it doesn't offer is a FAIL.
 * Generic: no site's words.
 */
import type { Locator, Page } from "playwright";
import { FACE_KIT, namedByContext } from "./check.ts";
import type { Check, PlannedStep } from "./types.ts";

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase().replace(/\s*[:*]+$/, "");

/** The words for a dropdown, after its name ("the Colours dropdown"). Lower case: a name's own words are capitalised. */
const KIND_AFTER = "(?:drop-?down(?:\\s+(?:menu|list|box|field))?|select(?:\\s+(?:menu|box|list|field))?|selector|menu|list\\s?box|list|field|combo\\s?box)";
/** A name that ends in its own kind word, capitalised ("the Old Style Select Menu"): the whole run is the name. */
const KIND_OWN = "(?:Drop-?down(?:\\s+(?:Menu|List))?|Select(?:\\s+(?:Menu|Box|List))?|Selector|Menu|Combo\\s?box)";
const WORD = "[\\p{Lu}\\d][\\p{L}\\d'’&-]*";
const QUOTED = new RegExp(`["“‘']([^"”’']{2,40})["”’']\\s+${KIND_AFTER}\\b`, "gu");
const CAPS_THEN_KIND = new RegExp(`(?<![\\p{L}\\d])(${WORD}(?:\\s+${WORD}){0,4})\\s+${KIND_AFTER}\\b`, "gu");
const CAPS_OWN_KIND = new RegExp(`\\b(?:the|in|from|of|on|using)\\s+((?:${WORD}\\s+){1,4}${KIND_OWN})(?![\\p{L}\\d])`, "gu");
/** Words at the start of a capitalised run that are the sentence's own, not the name ("The Size dropdown"). */
const LEAD = /^(?:(?:then|and|the|a|an)\s+)+/i;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");

/**
 * The dropdowns the words name, in order: a quoted name or capitalised words before "dropdown", "select",
 * "menu", "list", "field", "listbox" ("the Size dropdown", "'Ship to' select"), or a capitalised name that
 * ends in such a word ("the Old Style Select Menu"). With `labels` (the names of the selection controls on
 * the page, as a person reads them), any of them the words name in any case, after "in", "from", "on",
 * "using", "of" ("from select value") or before a dropdown word ("the select value list"): the page's own
 * names first, capitalisation aside. Never a lowercase description the page doesn't name ("the first
 * dropdown"), nor a picker (a date or colour picker holds lists of its own). Pure.
 */
export function namedDropdowns(words: string, labels: readonly string[] = []): string[] {
  const out: { at: number; name: string }[] = [];
  for (const raw of labels) {
    const label = raw.replace(/\s+/g, " ").trim().replace(/\s*[:*]+$/, "");
    if (label.length < 2 || label.length > 60 || !/[\p{L}\d]/u.test(label)) continue;
    const re = new RegExp(`(?:\\b(?:in|from|on|using|of|via|within)\\s+(?:the\\s+)?(${escape(label)})(?![\\p{L}\\d]))|(?:(?<![\\p{L}\\d])(${escape(label)})\\s+${KIND_AFTER}\\b)`, "giu");
    for (const m of words.matchAll(re)) {
      if (/\bpicker\b/i.test(words.slice(m.index! + m[0].length, m.index! + m[0].length + 8))) continue;
      if (!out.some((o) => norm(o.name) === norm(label))) out.push({ at: m.index!, name: label });
    }
  }
  for (const m of words.matchAll(QUOTED)) if (!out.some((o) => norm(o.name) === norm(m[1]!))) out.push({ at: m.index!, name: m[1]!.trim() });
  for (const m of words.matchAll(CAPS_THEN_KIND)) {
    // "Choose Green in the Colours dropdown": the run right before the kind word only.
    const name = m[1]!.replace(LEAD, "").trim();
    if (name && !out.some((o) => norm(o.name) === norm(name) || norm(o.name).includes(norm(name)) || norm(name).includes(norm(o.name)))) out.push({ at: m.index!, name });
  }
  for (const m of words.matchAll(CAPS_OWN_KIND)) {
    const name = m[1]!.trim();
    if (!out.some((o) => norm(o.name) === norm(name) || norm(name).includes(norm(o.name)))) out.push({ at: m.index!, name });
  }
  return out.sort((a, b) => a.at - b.at).map((o) => o.name).filter((n) => !/^(?:the|a|an|this|that)$/i.test(n));
}

/** Whether the words ask to choose, pick or set something (not only to look at what a dropdown offers). */
const CHOOSES = /\b(choos(?:e|es|ing)|chose|select(?:s|ed|ing)?|pick(?:s|ed|ing)?|set(?:s|ting)?|change(?:s|d)?|switch(?:es|ed)?)\b/i;

/**
 * The dropdown a step chooses in: the one its own words name, else the goal's when the goal names just
 * one (a goal naming two leaves the step to say which). Only for words that choose something. Pure.
 */
export function stepDropdown(step: Pick<PlannedStep, "title" | "intent">, goal: string, labels: readonly string[] = []): string | undefined {
  const own = `${step.title}. ${step.intent}`;
  const mine = namedDropdowns(own, labels);
  if (mine.length && CHOOSES.test(own)) return mine[0];
  const theirs = namedDropdowns(goal, labels);
  return theirs.length === 1 && CHOOSES.test(goal) ? theirs[0] : undefined;
}

/** Whether a check's name is the named control's (the same words, or one holding the other whole). */
export const sameControl = (name: string, control: string) => {
  const a = norm(name);
  const b = norm(control);
  return Boolean(a && b) && (a === b || a.includes(b) || b.includes(a));
};

/** Whether the words choose these words as a value ("choose Green", "select 'A root option'"). Pure. */
const choosesValue = (words: string, value: string) => Boolean(value.trim()) && new RegExp(`\\b(?:choos(?:e|es|ing)|chose|select(?:s|ed|ing)?|pick(?:s|ed|ing)?|set(?:s|ting)?|change(?:s|d)?\\s+(?:it\\s+)?to|switch(?:es|ed)?\\s+to)\\s+(?:the\\s+)?(?:option\\s+|value\\s+)?["“‘']?${escape(value.trim())}(?![\\p{L}\\d])`, "iu").test(words);

/**
 * A check that says what was chosen by naming the value, not the control the step names: a combobox,
 * listbox or option "selected" (or visible) named by something other than that control, a field_value on a
 * dropdown of another name or of none, or page words that are the value the step's `words` choose
 * ("choose Green ... check it shows Green": text_visible "Green"). It holds when any dropdown shows the
 * value, so it can't tell the named one did. The value it meant, or nothing. Pure.
 */
export function valueNamedCheck(check: Check, control: string, words = ""): { value: string } | undefined {
  if (check.kind === "element_state" && check.name && /^(combobox|listbox|option)$/.test(check.role) && (check.state === "selected" || check.role === "combobox") && !sameControl(check.name, control)) return { value: check.name };
  if (check.kind === "element_visible" && /^(combobox|listbox|option)$/.test(check.role) && check.name && !sameControl(check.name, control)) return { value: check.name };
  if (check.kind === "field_value" && /^(combobox|listbox)$/.test(check.role) && (!check.name || !sameControl(check.name, control)) && check.value) return { value: check.value };
  if (check.kind === "text_visible" && !sameControl(check.text, control) && choosesValue(words, check.text)) return { value: check.text };
  return undefined;
}

/** The words a step's value check is read against: its own, then the goal's. */
const stepWords = (s: Pick<PlannedStep, "title" | "intent">, goal: string) => `${s.title}. ${s.intent}. ${goal}`;

/**
 * A step that chooses a value, checked by an option of that name being listed: a dropdown lists its options
 * (a native select's, though it is closed) whether or not one is chosen, so the check would hold before
 * anything is chosen. The value, or nothing. Pure.
 */
export function optionListedForChoice(s: Pick<PlannedStep, "title" | "intent" | "check">, goal: string): string | undefined {
  const c = s.check;
  if (c.kind !== "element_visible" || c.role !== "option" || !c.name.trim()) return undefined;
  return choosesValue(`${s.title}. ${s.intent}`, c.name) || (choosesValue(goal, c.name) && CHOOSES.test(`${s.title}. ${s.intent}`)) ? c.name : undefined;
}

/** Words about what a dropdown offers: its options, what it lists, includes or has available. */
const OFFERED = /\b(?:offer(?:s|ed|ing)?|lists|listed|listing|options?|choices?|includ(?:e|es|ed|ing)|available)\b/i;
/** Words about what a dropdown has chosen or is set to now: never told by an option being listed. */
const CHOSEN_NOW = /\b(?:chosen|selected|(?:is|are)\s+(?:now\s+)?(?:set\s+to|on)|set\s+to|currently|default(?:s)?\s+to|shows?\s+as)\b/i;

/** A dropdown said to show or be a value ("the Currency dropdown shows USD", "the Language menu is English"). */
const CONTROL_SHOWS = /\b(?:drop-?down|select|menu|combo\s?box|picker)\s+(?:now\s+)?(?:shows|reads|displays|says|is)\b/i;

/**
 * Whether a step's words ask what a dropdown OFFERS, not what it has chosen: its own words when they say
 * either, else the goal's. Only then may an option a closed native select lists count as shown (check.ts
 * VerifyOpts.offers), since it is listed whether or not it is chosen. Pure.
 */
export function asksOffered(stepWords: string, goal: string): boolean {
  if (CHOSEN_NOW.test(stepWords)) return false;
  if (OFFERED.test(stepWords)) return true;
  return OFFERED.test(goal) && !CHOSEN_NOW.test(goal);
}

/** The dropdown a step's words name (its own, else the goal's when that names just one), or nothing. Pure. */
export function offeringDropdown(stepWords: string, goal: string, labels: readonly string[]): string | undefined {
  const own = namedDropdowns(stepWords, labels);
  if (own.length) return own[0];
  const theirs = namedDropdowns(goal, labels);
  return theirs.length === 1 ? theirs[0] : undefined;
}

/**
 * A step checked by an option being listed whose words are about what is chosen ("the Currency dropdown shows
 * USD", "the Language menu is on English", "is set to USD"), not what is offered: the value, or nothing. Pure.
 */
export function optionListedForState(s: Pick<PlannedStep, "title" | "intent" | "check">, goal: string): string | undefined {
  const c = s.check;
  if (c.kind !== "element_visible" || c.role !== "option" || !c.name.trim()) return undefined;
  const own = `${s.title}. ${s.intent}`;
  if (asksOffered(own, goal)) return undefined;
  return CHOSEN_NOW.test(own) || CONTROL_SHOWS.test(own) || CHOSEN_NOW.test(goal) || CONTROL_SHOWS.test(goal) ? c.name : undefined;
}

/** The plan rule's words for a choice checked by its option being listed (optionListedForChoice), or a claim about what is chosen checked so (optionListedForState). */
export function optionChoiceProblem(steps: readonly PlannedStep[], goal: string): string | undefined {
  for (const [i, s] of steps.entries()) {
    const shown = optionListedForState(s, goal);
    if (shown && !optionListedForChoice(s, goal)) return `step ${i + 1} is checked by an option named "${shown}" showing, which a dropdown lists whether or not it is chosen, and its words don't ask what the dropdown offers: to check what is chosen, use element_state {role: "combobox", name: "${shown}", text: "selected"}, or field_value with the dropdown's name; to check it is offered, say so in the step's title ("Check the … dropdown offers ${shown}")`;
    const v = optionListedForChoice(s, goal);
    if (v) return `step ${i + 1} chooses "${v}" and is checked by an option named "${v}" showing, which a dropdown lists whether or not it is chosen: check what is chosen, element_state {role: "combobox", name: "${v}", text: "selected"}, or field_value with the dropdown's name`;
  }
  return undefined;
}

/** The value check of a step choosing in a named dropdown (valueNamedCheck with the step's and goal's words). */
export const stepValueCheck = (s: PlannedStep, control: string, goal: string) => valueNamedCheck(s.check, control, stepWords(s, goal));

/** The check aimed at the named control: what it holds (field_value), read from that control alone. */
export const aimedCheck = (control: string, value: string): Check => ({ kind: "field_value", role: "combobox", name: control, value });

/** The plan rule's words for a step whose check names a value instead of the dropdown the step names (planProblem). */
export function dropdownCheckProblem(steps: readonly PlannedStep[], goal: string, labels: readonly string[] = []): string | undefined {
  for (const [i, s] of steps.entries()) {
    const control = stepDropdown(s, goal, labels);
    const v = control ? stepValueCheck(s, control, goal) : undefined;
    if (control && v) return `step ${i + 1}'s check names "${v.value}" on a ${"role" in s.check ? s.check.role : s.check.kind}, which any dropdown showing "${v.value}" would pass, and the goal names the "${control}" dropdown: check what that control holds, field_value {role: "combobox", name: "${control}", text: "${v.value}"}`;
  }
  return undefined;
}

/** A step with its check aimed at the dropdown its words name (valueNamedCheck), else as it was. Pure. */
export function aimAtNamedControl<S extends PlannedStep>(step: S, goal: string, labels: readonly string[] = []): S {
  const control = stepDropdown(step, goal, labels);
  const v = control ? stepValueCheck(step, control, goal) : undefined;
  return control && v ? { ...step, check: aimedCheck(control, v.value) } : step;
}

/** check.ts's labelOf, given to markOwner in the page by FACE_KIT (markOwnerInPage). */
declare const labelOf: (e: Element) => string;

/**
 * Runs in the page on the element acted on: the dropdown it belongs to (itself, the <select> an option is
 * in, the box whose list it is in, or the one combobox of the small box around it) marked with `mark`, and
 * the words a person reads for that dropdown (its label, aria-label, else the words just before it). Self-contained.
 */
export function markOwner(el: Element, mark: string): { found: boolean; words: string } {
  const fold = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
  const BOX = "select,[role=combobox],[role=listbox]";
  let owner: Element | null = el.matches(BOX) && !(el.matches("[role=listbox]") && el.closest("select")) ? el : el.closest("select");
  if (!owner) {
    const list = el.closest("[role=listbox]");
    if (list?.id) owner = Array.from(document.querySelectorAll("[aria-controls],[aria-owns]")).find((c) => `${c.getAttribute("aria-controls") ?? ""} ${c.getAttribute("aria-owns") ?? ""}`.split(/\s+/).includes(list.id)) ?? null;
    if (!owner && el.id) owner = document.querySelector(`[aria-activedescendant="${CSS.escape(el.id)}"]`);
    for (let up: Element | null = el.parentElement, d = 0; !owner && up && d < 8; up = up.parentElement, d++) {
      const boxes = up.querySelectorAll("select,[role=combobox]");
      if (boxes.length === 1) owner = boxes[0]!;
      else if (boxes.length > 1) break;
    }
  }
  if (!owner) return { found: false, words: "" };
  owner.setAttribute(mark, "1");
  // Its label, else the words before its box: never its own placeholder ("Select...") or chosen value (labelOf).
  return { found: true, words: fold(labelOf(owner)).slice(0, 60) };
}

/** markOwner as run in the page, with the face helpers it calls. */
const markOwnerInPage = new Function("el", "mark", `${FACE_KIT} return (${markOwner.toString()})(el, mark);`) as (el: Element, mark: string) => { found: boolean; words: string };

/**
 * Whether the element an action is aimed at belongs to the dropdown named `control`: by its accessible
 * name, or by the words around it (namedByContext), as the check reads it. "other" with the words that
 * name it when it is another dropdown (another one is named so, or it has words of its own); "same";
 * or "unknown" when it can't be told (nothing is refused then).
 */
export async function ownerIs(page: Page, el: Locator, control: string): Promise<{ is: "same" | "other" | "unknown"; words: string }> {
  const mark = "data-cm-owner";
  const got = await el.evaluate(markOwnerInPage, mark).catch(() => ({ found: false, words: "" }));
  if (!got.found) return { is: "unknown", words: "" };
  try {
    const owner = page.locator(`[${mark}]`);
    let named = 0;
    let isOwner = false;
    for (const role of ["combobox", "listbox"] as const) {
      const byName = page.getByRole(role, { name: control });
      named += await byName.count().catch(() => 0);
      if ((await byName.and(owner).count().catch(() => 0)) > 0) isOwner = true;
      const ctx = await page.getByRole(role, { includeHidden: true }).evaluateAll((els, a) => {
        const named = (new Function("els", "name", `${a.kit} return (${a.fn})(els, name)`) as (els: Element[], name: string) => { i: number[] })(els, a.name);
        return { hits: named.i.length, mine: named.i.some((i) => els[i]!.hasAttribute(a.mark)) };
      }, { fn: namedByContext.toString(), kit: FACE_KIT, name: control, mark }).catch(() => ({ hits: 0, mine: false }));
      named += ctx.hits;
      if (ctx.mine) isOwner = true;
    }
    if (isOwner || sameControl(got.words, control)) return { is: "same", words: got.words };
    // "other" only when the step's dropdown is found elsewhere on the page and this one reads as a name of
    // its own (its label, never its placeholder or value): anything less can't be told, and nothing is refused.
    return named > 0 && got.words ? { is: "other", words: got.words } : { is: "unknown", words: got.words };
  } finally {
    await page.locator(`[${mark}]`).evaluateAll((els, m) => els.forEach((e) => e.removeAttribute(m)), mark).catch(() => {});
  }
}

/** The words refusing an action in another dropdown than the step names (the actor is told, nothing is done). */
export const otherDropdownProblem = (control: string, words: string) =>
  `That is ${words ? `the "${words}" dropdown` : "another dropdown"}, not the "${control}" dropdown the step names: nothing was chosen. Choose in the "${control}" dropdown itself (open it and pick from its own options); if it has no such option, say stuck and say so.`;

/**
 * Runs in the page on the dropdowns named the control (marked): the options each offers that a person can
 * read now: a <select>'s, the list it controls (aria-controls / aria-owns), else the options of an open list
 * showing beside it, or, with no list tied to it, the options that share its active option's id stem. Self-contained.
 */
export function optionsOf(els: Element[]): string[][] {
  const fold = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
  const seen = (e: Element) => {
    const st = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return st.visibility !== "hidden" && st.display !== "none" && r.width >= 1 && r.height >= 1;
  };
  return els.map((el) => {
    if (el instanceof HTMLSelectElement) return Array.from(el.options).map((o) => fold(o.label || o.text)).filter(Boolean);
    const out: string[] = [];
    for (const id of `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.split(/\s+/).filter(Boolean)) {
      for (const o of Array.from(document.getElementById(id)?.querySelectorAll("[role=option]") ?? [])) out.push(fold(o.textContent));
    }
    const active = el.getAttribute("aria-activedescendant");
    if (!out.length && active) {
      const stem = active.replace(/\d+$/, "");
      if (stem !== active) for (const o of Array.from(document.querySelectorAll(`[id^="${CSS.escape(stem)}"]`))) if (/^\d+$/.test(o.id.slice(stem.length)) && seen(o)) out.push(fold(o.textContent));
    }
    if (!out.length && el.getAttribute("aria-expanded") === "true") {
      const open = Array.from(document.querySelectorAll("[role=listbox]")).filter(seen);
      if (open.length === 1) for (const o of Array.from(open[0]!.querySelectorAll("[role=option]"))) out.push(fold(o.textContent));
    }
    return out.filter(Boolean);
  });
}

/**
 * Runs in the page on the named dropdown (one element): whether the options read for it are all it offers.
 * A native <select>: always. A custom list: never when it filters or suggests as you type (aria-autocomplete,
 * a search box in its list), when its list scrolls (more may be drawn on scrolling: a virtual list), when it
 * says it is still loading (aria-busy), or when its options give a set size other than the number drawn.
 * Self-contained.
 */
export function listComplete(els: Element[]): boolean {
  const el = els[0];
  if (!el) return false;
  if (el instanceof HTMLSelectElement) return true;
  const inner = el.querySelector("input");
  const auto = (e: Element | null) => /^(list|both|inline)$/.test(e?.getAttribute("aria-autocomplete") ?? "");
  if (auto(el) || auto(inner)) return false;
  if (el instanceof HTMLInputElement && !el.readOnly && el.type !== "button") return false;
  const ids = `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.split(/\s+/).filter(Boolean);
  const lists = [...ids.map((id) => document.getElementById(id)), ...Array.from(document.querySelectorAll("[role=listbox]"))].filter((l): l is HTMLElement => l instanceof HTMLElement);
  // A list kept in the page while closed (hidden) still says how many options it has (aria-setsize) or that it is loading.
  for (const l of lists.slice(0, 8)) {
    if (l.getAttribute("aria-busy") === "true" || l.querySelector("input[type=search],input:not([type]),input[type=text]")) return false;
    const shown = getComputedStyle(l).display !== "none" && !l.hidden;
    if (shown) for (let s: HTMLElement | null = l, d = 0; s && d < 3; s = s.parentElement, d++) if (s.scrollHeight > s.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(s).overflowY)) return false;
    const opts = Array.from(l.querySelectorAll("[role=option]"));
    const size = Number(opts.find((o) => o.hasAttribute("aria-setsize"))?.getAttribute("aria-setsize") ?? NaN);
    if (Number.isFinite(size) && (size < 0 || size !== opts.length)) return false;
  }
  return true;
}

/**
 * The named dropdown's options, read on the page, when they don't hold the value: what it offers instead,
 * so a step asked to choose a value the named control doesn't offer ends FAIL, as a person would see it.
 * Opened once when closed (a press that only opens a list, Escape after), never anything chosen. Nothing
 * when the control isn't found, its options can't be read, or the value is there. `complete` says whether the
 * options read are all it offers (listComplete): only then is the value's absence a FAIL.
 */
export async function namedOptionsLack(page: Page, control: string, value: string): Promise<{ options: string[]; complete: boolean } | undefined> {
  const want = norm(value);
  if (!want) return undefined;
  const mark = "data-cm-named";
  const pick = async (): Promise<Locator | undefined> => {
    for (const role of ["combobox", "listbox"] as const) {
      const exact = page.getByRole(role, { name: control, exact: true });
      if ((await exact.count().catch(() => 0)) === 1) return exact;
      const ctx = await page.getByRole(role, { includeHidden: true }).evaluateAll((els, a) => {
        const named = (new Function("els", "name", `${a.kit} return (${a.fn})(els, name)`) as (els: Element[], name: string) => { i: number[] })(els, a.name);
        if (named.i.length !== 1) return false;
        els[named.i[0]!]!.setAttribute(a.mark, "1");
        return true;
      }, { fn: namedByContext.toString(), kit: FACE_KIT, name: control, mark }).catch(() => false);
      if (ctx) return page.locator(`[${mark}]`);
    }
    return undefined;
  };
  try {
    const box = await pick();
    if (!box) return undefined;
    let options = (await box.evaluateAll(optionsOf).catch(() => [] as string[][]))[0] ?? [];
    // Only a list known whole says the value isn't there: a list that filters, scrolls or loads more may hold it (NOT SURE).
    let complete = options.length ? await box.evaluateAll(listComplete).catch(() => false) : false;
    if (!options.length) {
      const native = await box.evaluate((e) => e instanceof HTMLSelectElement).catch(() => true);
      if (native) return undefined;
      await box.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(400);
      options = (await box.evaluateAll(optionsOf).catch(() => [] as string[][]))[0] ?? [];
      complete = options.length ? await box.evaluateAll(listComplete).catch(() => false) : false;
      await page.keyboard.press("Escape").catch(() => {});
    }
    if (!options.length || options.some((o) => norm(o) === want)) return undefined;
    return { options, complete };
  } finally {
    await page.locator(`[${mark}]`).evaluateAll((els, m) => els.forEach((e) => e.removeAttribute(m)), mark).catch(() => {});
  }
}

/**
 * Whether the dropdown the words name offers an option of this label, read from that control alone: "yes",
 * "no" (its options were read and none is the value; `complete` when its list is known whole), or "unknown"
 * (no one control of that name was found, or its options couldn't be read). A native select's options are
 * read without opening it; nothing is pressed. For a check of what a dropdown offers that passed on some
 * dropdown: it must be the one named.
 */
export async function namedOffers(page: Page, control: string, value: string): Promise<{ is: "yes" | "unknown" } | { is: "no"; options: string[]; complete: boolean }> {
  const want = norm(value);
  if (!want) return { is: "unknown" };
  const mark = "data-cm-offers";
  try {
    let box: Locator | undefined;
    for (const role of ["combobox", "listbox"] as const) {
      const exact = page.getByRole(role, { name: control, exact: true });
      if ((await exact.count().catch(() => 0)) === 1) {
        box = exact;
        break;
      }
      const ctx = await page.getByRole(role, { includeHidden: true }).evaluateAll((els, a) => {
        const named = (new Function("els", "name", `${a.kit} return (${a.fn})(els, name)`) as (els: Element[], name: string) => { i: number[] })(els, a.name);
        if (named.i.length !== 1) return false;
        els[named.i[0]!]!.setAttribute(a.mark, "1");
        return true;
      }, { fn: namedByContext.toString(), kit: FACE_KIT, name: control, mark }).catch(() => false);
      if (ctx) {
        box = page.locator(`[${mark}]`);
        break;
      }
    }
    if (!box) return { is: "unknown" };
    const options = (await box.evaluateAll(optionsOf).catch(() => [] as string[][]))[0] ?? [];
    if (!options.length) return { is: "unknown" };
    if (options.some((o) => norm(o) === want)) return { is: "yes" };
    return { is: "no", options, complete: await box.evaluateAll(listComplete).catch(() => false) };
  } finally {
    await page.locator(`[${mark}]`).evaluateAll((els, m) => els.forEach((e) => e.removeAttribute(m)), mark).catch(() => {});
  }
}

/** Words that call a dropdown by its kind alone ("the dropdown", "the select menu"), naming none. */
const KIND_ALONE = /\b(?:the|this|its)\s+(?:drop-?down|select)\b/i;

/**
 * Whether the words call the dropdown only by its kind ("the dropdown on the form offers …") and the page has
 * just one dropdown that a person opens (one combobox shown, a native single select), which offers this value:
 * then "the dropdown" can only be that one. A list shown open (a multiple select) is no dropdown here. Nothing
 * is pressed.
 */
export async function onlyDropdownOffers(page: Page, words: string, value: string): Promise<boolean> {
  if (!KIND_ALONE.test(words)) return false;
  const want = norm(value);
  if (!want) return false;
  const boxes = page.getByRole("combobox");
  const shown: number[] = [];
  const n = Math.min(await boxes.count().catch(() => 0), 20);
  for (let i = 0; i < n && shown.length < 2; i++) if (await boxes.nth(i).isVisible().catch(() => false)) shown.push(i);
  if (shown.length !== 1) return false;
  const box = boxes.nth(shown[0]!);
  if (!(await box.evaluate((e) => e instanceof HTMLSelectElement && !e.multiple).catch(() => false))) return false;
  const options = (await box.evaluateAll(optionsOf).catch(() => [] as string[][]))[0] ?? [];
  return options.some((o) => norm(o) === want);
}

/** The NOT SURE's words: the named dropdown's list may hold more than it draws, so the value's absence proves nothing. */
export const mayHoldWords = (control: string, value: string) =>
  `the "${control}" dropdown's list may hold more than it shows (it filters as you type, scrolls or loads more), so whether it offers "${value}" can't be told`;

/** The FAIL's words: the named dropdown doesn't offer the value. */
export const lacksWords = (control: string, value: string, options: readonly string[]) =>
  `the "${control}" dropdown has no "${value}" option: it offers ${options.slice(0, 8).map((o) => `"${o.length > 40 ? `${o.slice(0, 39)}…` : o}"`).join(", ")}${options.length > 8 ? ` and ${options.length - 8} more` : ""}, so "${value}" can't be chosen there`;
