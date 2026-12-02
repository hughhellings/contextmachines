/**
 * A test as a person reads it: "This test passes when" (the goal card's outcomes, each linked to the
 * step whose measured check names it, or NOT CHECKED), then each step as "Do:" and "Passes when:",
 * every check tagged as measured by the browser or judged by an AI. Shown before a run (planned),
 * after it (with ticks and crosses), by `show`, and in the report and JUnit.
 *
 * Display only: nothing here reads a page, asks an AI or changes a verdict. Pure.
 */
import { outcomeWords } from "./goalspec.ts";
import { LOOSENED_LABEL } from "./viewguard.ts";
import { passesWhenWords } from "./viewread.ts";
import type { GoalCard, GoalOutcome } from "./goalspec-types.ts";
import type { Check, PlannedStep, StepResult, StepVerdict, TestResult } from "./types.ts";

/** A step as the view reads it: a planned or saved step (a SavedStep fits). */
export type ViewStepSource = Pick<PlannedStep, "title" | "intent" | "check" | "also"> & { assert?: true; actions?: readonly unknown[] };

/** A test as the view reads it: a SavedTest fits, and so does a plan with its goal and address. */
export interface ViewSource {
  goal: string;
  url: string;
  steps: readonly ViewStepSource[];
  goalCard?: GoalCard;
  draft?: true;
  pendingFrom?: number;
  /** A stable id, when the test has one. */
  id?: string;
  /** A person saved a check that checks less than before (typed "weaker"). */
  loosened?: true;
}

/** Where the view stands: planned (not run yet), saved, a draft, or after a run. */
export type ViewState = "planned" | "replaying" | "saved" | "draft" | "ran";

/** How a check is decided: by the browser, by an AI, or not at all (a step on the way). */
export type CheckTag = "measured" | "judged by AI" | "nothing measured";

/**
 * Every trailing "[tag]" the view writes at the end of a line: the check tags, and "not measured" for a
 * fresh-load line that couldn't be measured. One list, for a reader of the view to strip (only words decide).
 */
export const VIEW_LINE_TAGS = ["measured", "judged by AI", "nothing measured", "not measured"] as const;

/** The labels a step's lines start with (plan section 4): an action step, a check-only step, its checks. */
export const STEP_LABELS = { do: "Do:", checkOnly: "Check:", passes: "Passes when:", and: "and:" } as const;

export interface ViewOptions {
  /** The test's name (its file name without .json). */
  name?: string;
  state?: ViewState;
  /** The run's result: ticks and crosses beside each step and outcome. */
  result?: Pick<TestResult, "steps" | "verdict"> & Partial<Pick<TestResult, "proof" | "reloadCheckOff" | "cardCheck" | "loosened" | "answer">>;
  /** The reload check is off for this run (a project that keeps no data across reloads). */
  noReloadCheck?: boolean;
}

export interface ViewLine {
  text: string;
  tag: CheckTag;
}

export interface ViewStep {
  n: number;
  /** What to do: the step's own words. */
  do: string;
  /** A check only: nothing is done, its check is measured where the step before left the page. */
  checkOnly: boolean;
  /** A draft's step that is done live next run, against this same check. */
  live: boolean;
  passesWhen: ViewLine;
  /** More measured checks the step must also meet (a folded step's). */
  and: ViewLine[];
  /** After a run: how the step ended. */
  verdict?: StepVerdict;
  /** After a run: an AI judged it because the planned check didn't hold (a second opinion). */
  secondOpinion?: string;
}

export interface ViewBullet {
  letter: string;
  words: string;
  /** The steps whose measured checks name this outcome, word for word. Empty: NOT CHECKED by any step. */
  steps: number[];
  /** After a run: how its steps ended (passed only when every one of them passed). */
  verdict?: StepVerdict;
  /** After a question's PASS: no step names it, and the proven answer read it from the page. */
  byAnswer?: true;
}

export interface TestView {
  name?: string;
  id?: string;
  goal: string;
  url: string;
  state: ViewState;
  changesSite: boolean;
  /** A check was loosened by a person: said in the header ("check loosened by person"). */
  loosened?: true;
  /** The goal card had no outcome to list: the steps' own checks are all there is. */
  noOutcomes: boolean;
  bullets: ViewBullet[];
  /** The fresh-load guard: a goal that writes is also checked after a reload. A goal-level guard, never a step's. */
  freshLoad?: { status?: "held" | "failed" | "unmeasured"; why?: string; off?: string };
  /** After a run: the goal card's own end check. */
  cardCheck?: TestResult["cardCheck"];
  steps: ViewStep[];
  /** The draft step from which steps are done live next run. */
  pendingFrom?: number;
  verdict?: TestResult["verdict"];
}

const MARK: Record<StepVerdict, string> = { passed: "✓", failed: "✗", blocked: "■", not_sure: "?", skipped: "-" };
const VERDICT_WORDS: Record<TestResult["verdict"], string> = { pass: "PASS", fail: "FAIL", blocked: "BLOCKED", not_sure: "NOT SURE" };
/** What NOT CHECKED means, said once under the bullets. */
export const NOT_CHECKED_NOTE = "NOT CHECKED: no step's measured check names it word for word (the goal's own end check still looks for it).";

/** How a check is decided. */
export function checkTag(check: Check): CheckTag {
  return check.kind === "judged" ? "judged by AI" : check.kind === "none" ? "nothing measured" : "measured";
}

/**
 * A check as a "Passes when" line: the measured words (check.ts expected, with every field those words leave out
 * said too: viewread.ts passesWhenWords), or "judged: <claim>" for a judged one.
 */
export function checkLine(check: Check): ViewLine {
  return { text: passesWhenWords(check), tag: checkTag(check) };
}

const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/** Every word a check measures by: its texts, names, values, state and count. */
function checkTexts(check: Check): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(check)) {
    if (k === "kind") continue;
    if (typeof v === "string") out.push(v);
    else if (typeof v === "number") out.push(String(v));
    else if (k === "bound" && v && typeof v === "object") {
      const b = v as { currency?: string; value?: number };
      out.push(`${b.currency ?? ""}${b.value ?? ""}`, String(b.value ?? ""));
    }
  }
  return out.map(norm).filter(Boolean);
}

/** What an outcome's words must find in a check, each whole: its quoted text or value, its count. */
function needlesOf(o: GoalOutcome): string[] {
  const value = o.value?.trim();
  switch (o.kind) {
    case "text":
      return [value || o.target];
    case "value":
    case "quantified":
      return [value || o.target];
    case "count":
      return o.count !== undefined ? [String(o.count), ...(value ? [value] : [])] : [o.target];
    case "state":
      return [o.target, ...(value ? [value] : [])];
    case "reach":
      return [o.target];
    case "download":
      return o.target && o.target !== "a downloaded file" ? [o.target] : [];
  }
}

/**
 * Whether one measured check names an outcome, word for word: every needle of the outcome is inside one
 * of the check's own words (case and spaces aside). A judged check, or one that measures nothing, never
 * does. Display only: it never decides a verdict. Pure.
 */
export function checkNames(o: GoalOutcome, check: Check): boolean {
  if (check.kind === "judged" || check.kind === "none") return false;
  if (o.kind === "download" && check.kind !== "download_contains") return false;
  const texts = checkTexts(check);
  const needles = needlesOf(o).map(norm).filter(Boolean);
  if (!needles.length) return o.kind === "download";
  return needles.every((n) => texts.some((t) => (/^\d+$/.test(n) ? t === n || new RegExp(`(^|\\D)${n}(\\D|$)`).test(t) : t.includes(n))));
}

/** The steps (1-based) whose check, or any of its "and" checks, names the outcome. */
export function stepsNaming(o: GoalOutcome, steps: readonly ViewStepSource[]): number[] {
  const out: number[] = [];
  steps.forEach((s, i) => {
    if ([s.check, ...(s.also ?? [])].some((c) => checkNames(o, c))) out.push(i + 1);
  });
  return out;
}

const worst = (vs: readonly StepVerdict[]): StepVerdict | undefined => {
  if (!vs.length) return undefined;
  for (const v of ["failed", "blocked", "not_sure", "skipped"] as const) if (vs.includes(v)) return v;
  return "passed";
};

/** A run's step for the view's step n: the result step with that number. */
const resultFor = (result: ViewOptions["result"], n: number): StepResult | undefined => result?.steps.find((s) => s.n === n);

/** The view of a test: what a person reads. Pure. */
export function buildView(test: ViewSource, o: ViewOptions = {}): TestView {
  const state: ViewState = o.state ?? (o.result ? "ran" : test.draft ? "draft" : "saved");
  const card = test.goalCard && test.goalCard.goal === test.goal ? test.goalCard : undefined;
  const pendingFrom = test.draft && test.pendingFrom !== undefined ? test.pendingFrom : undefined;
  const steps: ViewStep[] = test.steps.map((s, i) => {
    const r = resultFor(o.result, i + 1);
    const judgedInstead = r?.judged?.by === "second opinion" && r.verdict === "passed";
    const line = checkLine(s.check);
    return {
      n: i + 1,
      do: s.intent || s.title,
      checkOnly: s.assert === true,
      live: pendingFrom !== undefined && i >= pendingFrom,
      passesWhen: judgedInstead ? { ...line, tag: "judged by AI" } : line,
      and: (s.also ?? []).map(checkLine),
      ...(r ? { verdict: r.verdict } : {}),
      ...(judgedInstead ? { secondOpinion: r!.judged!.overruled ?? "the planned check didn't hold, so an AI judged the step" } : {}),
    };
  });
  const answered = o.result?.verdict === "pass" && o.result.answer?.kind === "fact";
  const bullets: ViewBullet[] = (card?.outcomes ?? []).map((out, i) => {
    const at = stepsNaming(out, test.steps);
    const verdict = o.result && at.length ? worst(at.map((n) => resultFor(o.result, n)?.verdict ?? "skipped")) : answered ? "passed" : undefined;
    return { letter: String.fromCharCode(97 + (i % 26)), words: outcomeWords(out), steps: at, ...(verdict ? { verdict } : {}), ...(answered && !at.length ? { byAnswer: true as const } : {}) };
  });
  const cardCheck = o.result?.cardCheck && !(answered && o.result.cardCheck.status === "unmeasured") ? o.result.cardCheck : undefined;
  const writes = card?.effect === "write";
  const proof = o.result?.proof;
  const off = o.result?.reloadCheckOff;
  const freshLoad = proof ? { status: proof.status, why: proof.why } : off ? { off } : writes && !o.noReloadCheck ? {} : undefined;
  return {
    ...(o.name ? { name: o.name } : {}),
    ...(test.id ? { id: test.id } : {}),
    goal: test.goal,
    url: test.url,
    state,
    changesSite: writes,
    ...(test.loosened || o.result?.loosened ? { loosened: true as const } : {}),
    noOutcomes: !card || !card.outcomes.length,
    bullets,
    ...(freshLoad ? { freshLoad } : {}),
    ...(cardCheck ? { cardCheck } : {}),
    steps,
    ...(pendingFrom !== undefined ? { pendingFrom } : {}),
    ...(o.result ? { verdict: o.result.verdict } : {}),
  };
}

/** The column a line's tag starts at, when the line is shorter. */
const TAG_COLUMN = 64;
const tagged = (text: string, tag: string) => `${text.length + 2 < TAG_COLUMN ? text.padEnd(TAG_COLUMN) : `${text}  `}[${tag}]`;

/** The state in words, for the header. */
export function stateWords(view: Pick<TestView, "state" | "pendingFrom" | "verdict">): string {
  switch (view.state) {
    case "planned":
      return "planned, not run yet";
    case "replaying":
      return "saved, replaying now";
    case "saved":
      return "saved: the next run replays it";
    case "draft":
      if (view.pendingFrom === 0) return "draft: every step is done live next run against these same checks";
      return view.pendingFrom !== undefined ? `draft: steps 1 to ${view.pendingFrom} replay, step ${view.pendingFrom + 1} on is done live next run against these same checks` : "draft: not passed yet, its first full pass saves it";
    case "ran":
      return view.verdict ? `ran: ${VERDICT_WORDS[view.verdict]}` : "ran";
  }
}

/** The view as plain lines (no colour): header, "This test passes when", then each step. Pure. */
export function viewLines(view: TestView): string[] {
  const ran = view.state === "ran";
  const lines: string[] = [];
  if (view.name || view.id) lines.push(`Test:  ${view.name ?? ""}${view.id ? `${view.name ? "  " : ""}id ${view.id}` : ""}`);
  lines.push(`Site:  ${view.url}`, `Goal:  ${view.goal}`);
  if (view.changesSite) lines.push("Note:  this test changes the site");
  if (view.loosened) lines.push(`Note:  ${LOOSENED_LABEL}`);
  lines.push(`State: ${stateWords(view)}`, "", "This test passes when:");
  if (view.noOutcomes) lines.push("  every step's check below holds (the goal names no exact text, number or amount to look for)");
  for (const b of view.bullets) {
    const lead = `${ran ? `${b.verdict ? MARK[b.verdict] : " "} ` : "  "}${b.letter}. ${b.words}`;
    lines.push(b.steps.length ? tagged(`${lead}   <- step${b.steps.length === 1 ? "" : "s"} ${b.steps.join(", ")}`, "measured") : b.byAnswer ? tagged(`${lead}   <- the ANSWER`, "measured") : `${lead}   <- NOT CHECKED`);
  }
  if (view.freshLoad) {
    const f = view.freshLoad;
    if (f.off) lines.push(`  (reload check off: ${f.off})`);
    else {
      const mark = ran ? (f.status === "held" ? "✓ " : f.status === "failed" ? "✗ " : "? ") : "  ";
      lines.push(tagged(`${mark}(and the site still shows it after a reload)`, f.status === "unmeasured" ? "not measured" : "measured"));
      if (ran && f.status && f.status !== "held" && f.why) lines.push(`     ${f.why}`);
    }
  }
  if (view.cardCheck) lines.push(`  ${view.cardCheck.status === "held" ? "✓" : view.cardCheck.status === "not_held" ? "✗" : "?"} goal's end check: ${view.cardCheck.status === "held" ? "held" : view.cardCheck.status === "not_held" ? "not held" : "couldn't be measured"}${view.cardCheck.why ? ` (${view.cardCheck.why})` : ""}`);
  if (view.bullets.some((b) => !b.steps.length && !b.byAnswer)) lines.push(`  ${NOT_CHECKED_NOTE}`);
  lines.push("");
  for (const s of view.steps) {
    const lead = ran ? `${s.verdict ? MARK[s.verdict] : " "} ` : "";
    const pad = " ".repeat(lead.length + String(s.n).length + 2);
    // The step's lines carry only what a reader reads back: its label and words, its checks and their tags.
    // Which steps a draft does live is said once, in the State line; a check-only step says "Check:".
    lines.push(`${lead}${s.n}. ${s.checkOnly ? STEP_LABELS.checkOnly : STEP_LABELS.do} ${s.do}`);
    lines.push(tagged(`${pad}${STEP_LABELS.passes} ${s.passesWhen.text}`, s.passesWhen.tag));
    for (const a of s.and) lines.push(tagged(`${pad}${STEP_LABELS.and} ${a.text}`, a.tag));
    // After a run only (a ran view is never the text a person edits).
    if (ran && s.secondOpinion) lines.push(`${pad}(${s.secondOpinion})`);
  }
  return lines;
}

/**
 * The view a person edits: always as planned or saved (a draft as a draft), never as ran, so it carries
 * no tick, cross or after-run note, whatever run came before. Pure.
 */
export function editableLines(test: ViewSource, o: Pick<ViewOptions, "name" | "noReloadCheck"> & { planned?: boolean } = {}): string[] {
  const state: ViewState = o.planned ? "planned" : test.draft ? "draft" : "saved";
  return viewLines(buildView(test, { state, ...(o.name ? { name: o.name } : {}), ...(o.noReloadCheck ? { noReloadCheck: true } : {}) }));
}

/** The view of a test as text, lines joined. Pure. */
export function renderView(test: ViewSource, o: ViewOptions = {}): string {
  return viewLines(buildView(test, o)).join("\n");
}

/**
 * A test as it ran: the result's own steps (what was checked, in order), with each planned step's
 * "and" checks and check-only mark where the step is the same one (same title and words). Pure.
 */
export function ranSource(result: Pick<TestResult, "goal" | "url" | "steps"> & { goalCard?: GoalCard }, planned?: Pick<ViewSource, "steps"> & { goalCard?: GoalCard }): ViewSource {
  const steps = result.steps.map((r, i): ViewStepSource => {
    const p = planned?.steps[i];
    const same = p && p.title === r.title && p.intent === r.intent;
    return { title: r.title, intent: r.intent, check: r.check, ...(same && p.also?.length ? { also: p.also } : {}), ...(same && p.assert ? { assert: true as const } : {}) };
  });
  const card = result.goalCard ?? planned?.goalCard;
  return { goal: result.goal, url: result.url, steps, ...(card ? { goalCard: card } : {}) };
}

/**
 * Hands the plan to the before-first-action hook (the planned view, then Keep/Edit) and says how long it
 * took, so the run can give that time back to its own clock (a person reading or editing the view doesn't use
 * up the run's minutes), with what the hook handed back (a plan the person edited; the run checks it again).
 * The hook gets a deep copy, and an error in it is swallowed: showing the view never ends the run.
 */
export async function showPlanFirst<T, R = unknown>(hook: (plan: T[], o: { replay: boolean }) => Promise<R>, plan: readonly T[], o: { replay: boolean }, now: () => number = Date.now): Promise<{ ms: number; back?: R }> {
  const start = now();
  let back: R | undefined;
  try {
    back = await hook(structuredClone(plan as T[]), { ...o });
  } catch {
    // Display only: a view that couldn't be shown leaves the run as it was.
  }
  return { ms: Math.max(0, now() - start), ...(back !== undefined && back !== null ? { back } : {}) };
}
