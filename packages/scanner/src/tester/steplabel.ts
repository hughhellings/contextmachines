/**
 * The typed step label (wave 2, change 5a): the planner says, for each step, what kind of step it is
 * (look, press, fill, fill-and-save, download) in a field of its own, so the rules that apply to a step
 * no longer rest only on how its title and intent happen to be worded.
 *
 * The label is still the AI's own word, so it can only ADD strictness ("label can only add"): what a
 * step is held to is the strictest of the step's words as read today (intentNeeds), its label, and
 * what the browser saw it do. A label lower than the words, the goal or the browser is ignored, and
 * said as a plan note; it never lowers a requirement. A step with no label (every test saved before
 * labels existed, and plans from the app's cards) is held to exactly what it was held to before. Pure.
 */
import type { IntentNeeds } from "./intent.ts";
import { STEP_LABELS, type CachedAction, type StepLabel } from "./types.ts";

/** The label from a planner's answer or a saved test, or nothing for anything that isn't one ("fill and save", "Fill_And_Save" read as fill-and-save). */
export function labelFrom(raw: unknown): StepLabel | undefined {
  if (typeof raw !== "string") return undefined;
  const k = raw.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-and-then-|-then-|-&-/g, "-and-");
  return (STEP_LABELS as readonly string[]).includes(k) ? (k as StepLabel) : undefined;
}

/** What a label says the step must do: fill in values; fill in and send them. Look, press and download add no need of their own. */
export function labelNeeds(label: StepLabel | undefined): IntentNeeds {
  return { fill: label === "fill" || label === "fill-and-save", submit: label === "fill-and-save" };
}

/** A label that says the step acts on the page (presses, types, downloads): such a step that did nothing is never let off as a look. */
export function labelActs(label: StepLabel | undefined): boolean {
  return label !== undefined && label !== "look";
}

/**
 * The strictest of the step's words and its label: a need either one gives is kept. "savesFile" (a
 * download counts as the save) is the words' alone: a label never makes a download stand in for a save.
 */
export function strictestNeeds(words: IntentNeeds, label: StepLabel | undefined): IntentNeeds {
  if (!label) return words;
  const by = labelNeeds(label);
  const fill = words.fill || by.fill;
  const submit = words.submit || by.submit;
  return { fill, submit, ...(words.savesFile && submit ? { savesFile: true } : {}) };
}

/** How strict a set of needs is, by rank: nothing < fill < send. */
const rank = (n: IntentNeeds) => (n.submit ? 2 : n.fill ? 1 : 0);
const LABEL_RANK: Record<StepLabel, number> = { look: 0, press: 0, download: 0, fill: 1, "fill-and-save": 2 };

const TYPED = new Set(["fill", "type"]);
const PRESSES = new Set(["click", "dblclick", "long_press", "click_at", "press", "select", "check", "uncheck", "upload", "slide", "drag", "drag_at"]);

export interface LabelledStep {
  title: string;
  /** The label the planner gave, if any. */
  does?: StepLabel | undefined;
}

/**
 * Where a step's label is lower than its own words, the goal or what the browser did: one plain note
 * each, for the run's report (a plan problem, never a verdict). `words`: the step's needs as read from
 * its words today. `goalChanges`: the goal asks for something to be made, changed or sent. `done`: what
 * the browser did in the step, when it ran. Nothing for a step with no label.
 */
export function labelIgnored(n: number, s: LabelledStep, words: IntentNeeds, o: { goalChanges?: boolean; done?: readonly CachedAction[] | undefined } = {}): string | undefined {
  const label = s.does;
  if (!label) return undefined;
  const at = `step ${n} ("${s.title.slice(0, 60)}") was labelled "${label}"`;
  if (LABEL_RANK[label] < rank(words)) return `${at}, but its own words say to ${words.submit ? (words.fill ? "fill in values and save them" : "save or submit") : "fill in values"}: the label was ignored and the step held to its words`;
  const done = o.done ?? [];
  if (label === "look" && done.some((a) => TYPED.has(a.type))) return `${at}, but it typed into the page: the label was ignored and the step held to what it did`;
  if (label === "look" && done.some((a) => PRESSES.has(a.type) && !(a.type === "click_at" && a.press === "hover"))) return `${at}, but it pressed something on the page: the label was ignored and the step held to what it did`;
  if ((label === "look" || label === "press" || label === "download") && done.some((a) => TYPED.has(a.type)) && done.some((a) => a.type !== "fill" && a.type !== "type" && PRESSES.has(a.type))) return `${at}, but it typed a value and pressed after it: the label was ignored and the step held to the write rules as well`;
  return undefined;
}

/**
 * The plan's label notes, once: each step's own (labelIgnored), and one for a plan whose every step is
 * labelled look while the goal asks for something to be made, changed or sent (the goal's words win).
 */
export function labelNotes(steps: readonly (LabelledStep & { words: IntentNeeds; done?: readonly CachedAction[] | undefined })[], goalChanges: boolean): string[] {
  const out: string[] = [];
  for (const [i, s] of steps.entries()) {
    const note = labelIgnored(i + 1, s, s.words, { goalChanges, ...(s.done ? { done: s.done } : {}) });
    if (note) out.push(note);
  }
  if (goalChanges && steps.length > 0 && steps.every((s) => s.does === "look")) out.push(`every step was labelled "look", but the goal asks for something to be made, changed or sent: the labels were ignored and the goal's own words decide what must be done`);
  return out.slice(0, 5);
}
