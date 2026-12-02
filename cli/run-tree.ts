/**
 * How a `test` run reads in the terminal, as a tree: a line for the site, a line for each test under it
 * (and, for one test, a line for each of its steps), then a section for each test that didn't pass with
 * its whole reason, then the summary rows, labels right-aligned so every value starts at one column.
 *
 * Colour only on marks, verdict words, counts and badges; dim for every label and every number that isn't
 * a count. The four verdicts keep their four marks (result-view.ts). A test's one-line reason in the tree
 * may be cut, because its section below says it whole; nothing that explains a FAIL, NOT SURE or BLOCKED is
 * left to the report. Without colour (NO_COLOR, a pipe, CI) a badge is its words, the site's in brackets.
 * Pure: nothing here runs a test or decides a verdict (run-tree.test.ts).
 */
import { JUDGED_LABEL } from "../packages/scanner/src/tester/judge.ts";
import type { StepResult, TestResult, TestVerdict } from "../packages/scanner/src/tester/types.ts";
import { checkTag, stateWords, type TestView } from "../packages/scanner/src/tester/view.ts";
import { LOOSENED_LABEL } from "../packages/scanner/src/tester/viewguard.ts";
import { ANSWER_WORD, asksForLink, decidingStep, fileLink, passKindOf, verdictMark, verdictOf, VERDICT_WORD, type Verdict } from "./result-view.ts";
import { cut, safe, seconds, visibleWidth, wrapPainted, wrapTo, type Colors, type Links } from "./term.ts";

/** The widest a summary label is, right-aligned to it: "   Duration". */
export const LABEL_WIDTH = 11;
/** Where a summary row's value starts: past its label and two spaces. */
export const VALUE_COLUMN = LABEL_WIDTH + 2;
/** Where a section's report path starts: past " ❯ report ". */
const REPORT_AT = 10;
/** Where the lines under a Failed / Not sure / Blocked row start. */
const UNDER_ROW = VALUE_COLUMN + 2;
/** How wide a section's rule is drawn in a log, where the width is no screen's. */
const LOG_RULE = 80;
/** Where the header's second lines start: under the badge's words. */
const ABOUT_COLUMN = 6;
/** The widest a rule is drawn on a screen. */
const MOST_RULE = 100;
/** The character a section's rules are drawn with. */
const RULE = "⎯";
/** What a goal part no step measures is said with in the plan: its words are on the NOT CHECKED line before it. */
const NOT_CHECKED_WHY = "only the goal's end check looks for it";
/** The end of a step's "proves little" reason, left off under a PASS: its line already says "proves little". */
const PROVES_LITTLE_END = /, so it proves little$/;
/** The width the step verbs are padded to, so the words after them line up ("do   ", "check"). */
const VERB_WIDTH = 5;
/** The most of an answer a test's line carries in a run of several: its section-free summary. */
const ANSWER_ON_LINE = 60;

/** How a test of a run ended, as the tree shows it: a verdict, or that it couldn't run or wasn't run. */
export type Shown = TestVerdict | "couldnt_run" | "not_run";

/** The background of each badge: of the 16 colours every terminal has, so it follows the person's theme. */
const BLOCKS = { run: 46, site: 103, fail: 41, not_sure: 43, blocked: 100 } as const;

/** Words on a block of colour, black, a space each side: a badge. Without colour, the words alone. */
function block(code: number, words: string, c: Colors): string {
  return c.enabled ? c.bold(`\x1b[${code};30m ${words} \x1b[39;49m`) : words;
}

/** The site's badge: its host on bright yellow; "[host]" without colour. */
export function siteBadge(host: string, c: Colors): string {
  return c.enabled ? `\x1b[${BLOCKS.site};30m ${safe(host, 200)} \x1b[39;49m` : `[${safe(host, 200)}]`;
}

/** A verdict that isn't a PASS as a badge: " FAIL " on red, " NOT SURE " on amber, " BLOCKED " on grey. */
export function verdictBadge(v: Exclude<TestVerdict, "pass">, c: Colors): string {
  return block(BLOCKS[v], VERDICT_WORD[v], c);
}

/** A verdict's colour, for its words: green, red, amber, dim. */
export function toneOf(v: Shown, c: Colors): (s: string) => string {
  return { pass: c.green, fail: c.red, not_sure: c.yellow, blocked: c.dim, couldnt_run: c.red, not_run: c.dim }[v];
}

/** A test's mark: the verdict's own, a red cross for one that couldn't run, a dim dash for one not run. */
function markOf(v: Shown, c: Colors): string {
  if (v === "couldnt_run") return c.red("✗");
  if (v === "not_run") return c.dim("–");
  return verdictMark(v, c);
}

/** What goes before a badge at the start of a line: nothing, as the badge carries its own space; a space without colour, where it is only words. */
const beforeBadge = (c: Colors) => (c.enabled ? "" : " ");

/** The run's first lines: "TEST  contextmachines 1.0.0 ~/acme" on its badge, then what it runs on and with, dim. */
export function headerLines(o: { version: string; project: string; about: readonly string[] }, c: Colors, width: number): string[] {
  const badge = block(BLOCKS.run, "TEST", c);
  const about = o.about.filter(Boolean).flatMap((line) => wrapTo(safe(line, 600), Math.max(20, width - ABOUT_COLUMN), { whole: true }).map((l) => `${" ".repeat(ABOUT_COLUMN)}${c.dim(l)}`));
  // The project's folder is only where it ran: cut to the line, never wrapped.
  return ["", cut(`${beforeBadge(c)}${badge} ${c.cyan(`contextmachines ${o.version}`)} ${c.grey(safe(o.project, 400))}`, width), ...about, ""];
}

/** One test of a run, as the tree and the summary show it. */
export interface TreeEntry {
  name: string;
  host: string;
  result?: TestResult;
  /** Why it couldn't run (no result). */
  couldNot?: string;
  /** Why it wasn't run (no result). */
  notRun?: string;
  report?: string;
  /** More words for its line, dim: "replayed", "draft", "healed"… */
  tail?: readonly string[];
  /** It was tried again after a FAIL or NOT SURE that changed nothing: the line under it that says so. */
  retried?: string;
  /** For the section: what to do for a BLOCKED, and where to tell the tester about the site for a NOT SURE. */
  fix?: string;
  nudge?: string;
  /** More notes for its section, whole (a check kept from a draft). */
  notes?: readonly string[];
  /** How long it took over every try, when it was tried more than once: its time on its line and its site's. */
  ms?: number;
}

/** How long an entry took: over every try, or its one run. */
const timeOf = (e: TreeEntry) => e.ms ?? e.result?.ms ?? 0;

/** How an entry ended. */
export function shownOf(e: Pick<TreeEntry, "result" | "notRun">): Shown {
  return e.result?.verdict ?? (e.notRun ? "not_run" : "couldnt_run");
}

/** The words a count of tests is said in, in the order a summary says them. */
const COUNTED: [Shown, string][] = [["fail", "failed"], ["not_sure", "not sure"], ["blocked", "blocked"], ["couldnt_run", "couldn't run"], ["not_run", "not run"]];

/** A site's line: its worst mark, its badge, how many tests and how many of each that didn't pass, and the time. */
export function groupLine(host: string, entries: readonly TreeEntry[], c: Colors, noun = "test"): string {
  const shown = entries.map(shownOf);
  const worst = (["couldnt_run", "fail", "not_sure", "blocked", "not_run"] as const).find((v) => shown.includes(v)) ?? "pass";
  const counts = COUNTED.filter(([v]) => shown.includes(v)).map(([v, words]) => toneOf(v, c)(`${shown.filter((s) => s === v).length} ${words}`));
  const n = entries.length;
  const bracket = [c.dim(`${n} ${noun}${n === 1 ? "" : "s"}`), ...counts].join(c.dim(" | "));
  const ms = entries.reduce((sum, e) => sum + timeOf(e), 0);
  return ` ${markOf(worst, c)} ${siteBadge(host, c)} ${c.dim("(")}${bracket}${c.dim(")")} ${c.dim(seconds(ms))}`;
}

/** Whether an AI judged a step, not the browser. */
const judgedStep = (s: StepResult) => Boolean(s.judged) || s.check.kind === "judged";

/**
 * What a PASS rests on, when it isn't plain measurement, in the words every line and summary use: judged by
 * AI, proves little, reached the page only, its checks measured little, check loosened by person. `steps`:
 * the steps are shown under the test, so what they say themselves isn't said again on its line.
 */
export function honestWords(result: TestResult, o: { steps?: boolean } = {}): string[] {
  const out: string[] = [];
  if (result.verdict === "pass") {
    const kind = passKindOf(result);
    const judged = result.steps.some((s) => s.verdict === "passed" && judgedStep(s));
    if ((judged && !o.steps) || (kind === "judged" && !judged)) out.push(JUDGED_LABEL);
    if (!o.steps && result.steps.some((s) => s.verdict === "passed" && s.weak)) out.push("proves little");
    if (kind === "reached") out.push("reached the page only");
    if (kind === "weak") out.push("its checks measured little");
  }
  if (result.loosened) out.push(LOOSENED_LABEL);
  return out;
}

/** A test's one-line reason, for the tree: what was seen when a step decided it, else the headline; a question's miss, both. */
export function reasonOf(result: TestResult, v: Verdict = verdictOf(result)): string {
  const said = result.answerMiss && result.verdict === "not_sure" ? [v.headline, v.saw].filter(Boolean).join(": ") : decidingStep(result) ? (v.saw ?? v.headline) : v.headline;
  return said.replace(/\s+/g, " ");
}

/** Dim words after a line, " · "-joined: "ANSWER" green, "healed" amber, the rest dim. */
function tailOf(words: readonly string[], c: Colors): string {
  return words
    .filter(Boolean)
    .map((w) => (w.startsWith(`${ANSWER_WORD} `) ? `${c.dim(" · ")}${c.bold(c.green(ANSWER_WORD))}${w.slice(ANSWER_WORD.length)}` : w === "healed" ? `${c.dim(" · ")}${c.yellow(w)}` : c.dim(` · ${w}`)))
    .join("");
}

/**
 * A test's lines in the tree: "   ✓ <name> 3.2s · replayed", then for one that didn't pass its reason on one
 * line ("→ …", cut to the width: its section has it whole), a retry's line, and with `steps` each step.
 * The line never wraps: the name is what gets cut, never the words after it.
 */
export function testLines(e: TreeEntry, c: Colors, width: number, o: { steps?: boolean } = {}): string[] {
  const v = shownOf(e);
  const r = e.result;
  const tone = v === "pass" ? (s: string) => s : toneOf(v, c);
  const words = [...(r ? honestWords(r, o) : []), ...(e.tail ?? [])];
  if (r?.verdict === "pass" && r.answer && !o.steps) words.push(`${ANSWER_WORD} ${cut(safe(r.answer.text, 400), ANSWER_ON_LINE)}`);
  if (v === "couldnt_run") words.unshift("couldn't run");
  if (v === "not_run") words.unshift("not run");
  const time = r ? ` ${c.dim(seconds(timeOf(e)))}` : "";
  const tail = `${time}${tailOf(words, c)}`;
  const room = Math.max(12, width - 5 - visibleWidth(tail));
  const lines = [`   ${markOf(v, c)} ${tone(cut(safe(e.name, 400), room))}${tail}`];
  const why = r && r.verdict !== "pass" ? reasonOf(r, verdictOf(r, { ...(e.fix ? { fix: e.fix } : {}), ...(e.nudge ? { nudge: e.nudge } : {}) })) : (e.couldNot ?? e.notRun);
  if (why) lines.push(`     ${(v === "not_run" ? c.dim : tone)(cut(`→ ${safe(why, 2000)}`, Math.max(12, width - 5)))}`);
  if (e.retried) lines.push(`     ${c.dim(cut(`↻ ${e.retried}`, Math.max(12, width - 5)))}`);
  if (r && o.steps) for (const s of r.steps) lines.push(stepLine(s, c, width));
  // The page a goal asked the link of: under its test in a run of several (one test has its own Link row).
  if (r?.verdict === "pass" && !o.steps && r.endUrl && /^https?:\/\//i.test(r.endUrl) && asksForLink(r.goal)) lines.push(`     ${c.dim("link")} ${safe(r.endUrl, 2000)}`);
  if (r?.verdict === "pass") lines.push(...passNotes(r, c, width));
  return lines;
}

/** What a PASS says under its line, dim and whole: what a find read off the page, and the run's notes. */
export function passNotes(result: TestResult, c: Colors, width: number): string[] {
  const out: string[] = [];
  const under = (note: string, paint = c.dim) => out.push(...wrapTo(note, Math.max(20, width - 5), { whole: true }).map((l) => `     ${paint(l)}`));
  if (result.found) under(safe(result.found.text, 600), (s) => s);
  if (passKindOf(result) === "weak" && result.passNote) under(`note: ${safe(result.passNote, 400)}`);
  for (const s of result.steps) if (s.verdict === "passed" && s.weak) under(`step ${s.n}: ${safe(s.weak.replace(PROVES_LITTLE_END, ""), 400)}`);
  if (result.notReloaded) under(`note: ${safe(result.notReloaded, 300)}`);
  if (result.deleteNote) under(`delete note: ${safe(result.deleteNote, 300)}`);
  for (const n of result.pageNotes ?? []) under(`page note: ${safe(n, 300)}`);
  for (const n of result.labelNotes ?? []) under(`plan note: ${safe(n, 300)}`);
  return out;
}

/** The words a step is shown by: what it does when it passed or didn't run, what it checked when it didn't pass. */
function stepWords(step: StepResult): { verb: string; words: string } {
  const decided = step.verdict !== "passed" && step.verdict !== "skipped";
  const expected = step.evidence?.expected;
  return decided && expected ? { verb: "check", words: expected } : { verb: "do", words: step.title };
}

/** How a step's check was decided, for the words after its time. */
function stepTags(step: StepResult): string[] {
  if (step.verdict === "skipped") return [];
  const tags: string[] = [];
  if (step.verdict === "passed" && judgedStep(step)) tags.push(JUDGED_LABEL);
  else if (step.check.kind !== "none") tags.push(checkTag(step.check));
  if (step.verdict === "passed" && step.weak) tags.push("proves little");
  if (step.healed) tags.push("healed");
  else if (step.replayed) tags.push("replayed");
  return tags;
}

/** A step's line under its test: "     ✓ do    Open the docs 3.1s · measured". Cut to the width, its tags never. */
export function stepLine(step: StepResult, c: Colors, width: number): string {
  const { verb, words } = stepWords(step);
  const skipped = step.verdict === "skipped";
  const tail = skipped ? ` ${c.dim("not run")}` : ` ${c.dim(seconds(step.ms))}${tailOf(stepTags(step), c)}`;
  const room = Math.max(12, width - 7 - VERB_WIDTH - 1 - visibleWidth(tail));
  const said = cut(safe(words, 600), room);
  return `     ${verdictMark(step.verdict, c)} ${c.dim(verb.padEnd(VERB_WIDTH))} ${skipped ? c.dim(said) : said}${tail}`;
}

/**
 * The test as planned, before its first action: the goal on the site's line, each step with a pending mark,
 * its check and how it is decided, then what isn't checked, and the card's words ("I will check: …"). Every
 * step said whole: a person decides on these lines whether to run it.
 */
export function planLines(view: TestView, c: Colors, width: number, o: { host: string; card?: string }): string[] {
  const pending = c.dim("○");
  const head = ` ${pending} ${siteBadge(o.host, c)} ${safe(view.goal, 2000)}`;
  const lines = wrapPainted(head, width, 3 + visibleWidth(siteBadge(o.host, c)) + 1);
  const verbLine = (verb: string, words: string, tag?: string) => {
    const line = `     ${verb === "and" ? " " : pending} ${c.dim(verb.padEnd(VERB_WIDTH))} ${safe(words, 2000)}${tag ? `   ${c.dim(tag)}` : ""}`;
    lines.push(...wrapPainted(line, width, 7 + VERB_WIDTH + 1));
  };
  for (const s of view.steps) {
    if (!s.checkOnly) verbLine("do", s.do);
    verbLine("check", s.passesWhen.text, s.passesWhen.tag);
    for (const a of s.and) verbLine("and", a.text, a.tag);
  }
  const under = (words: string) => lines.push(...wrapPainted(`   ${words}`, width, 3));
  const unchecked = notCheckedParts(view);
  for (const b of unchecked) under(`${c.yellow("NOT CHECKED")} ${safe(b.words, 600)} ${c.dim(`· ${NOT_CHECKED_WHY}`)}`);
  if (view.changesSite) under(c.dim("note: this test changes the site"));
  if (view.loosened) under(c.yellow(`note: ${LOOSENED_LABEL}`));
  if (view.state !== "planned") under(c.dim(stateWords(view)));
  // The card's words, unless they are only the goal parts the NOT CHECKED lines have just said.
  if (o.card && o.card !== cardOf(unchecked)) under(c.dim(safe(o.card, 400)));
  return lines;
}

/** The goal parts no step's check measures (and no answer gave): each said NOT CHECKED in the plan. */
export function notCheckedParts(view: Pick<TestView, "bullets">): TestView["bullets"] {
  return view.bullets.filter((b) => !b.steps.length && !b.byAnswer);
}

/** Of the goal parts the plan said NOT CHECKED, how many still are once it ran: none when a proven answer measured them (view.ts byAnswer). */
export function stillNotChecked(result: TestResult, planned: number): number {
  return result.verdict === "pass" && result.answer?.kind === "fact" ? 0 : planned;
}

/** The card's line for these goal parts alone, as goalspec.ts cardLine says it. */
const cardOf = (parts: TestView["bullets"]) => (parts.length ? `I will check: ${parts.map((b) => b.words).join("; ")}`.replace(/\s+/g, " ").trim() : undefined);

/** The order the sections come in, with each one's heading. */
const SECTIONS: [Exclude<TestVerdict, "pass">, string][] = [["fail", "Failed"], ["not_sure", "Not sure"], ["blocked", "Blocked"]];

/** A rule across the screen, the words (if any) in a badge in its middle, or "[k/n]" near its end. */
function ruleOf(width: number, c: Colors, paint: (s: string) => string, o: { label?: string; code?: number; count?: string }): string {
  const across = width > MOST_RULE * 2 ? LOG_RULE : Math.min(width, MOST_RULE);
  if (o.label) {
    const badge = c.enabled ? block(o.code!, o.label, c) : ` ${o.label} `;
    const left = Math.max(2, Math.floor((across - visibleWidth(badge)) / 2));
    return `${paint(RULE.repeat(left))}${badge}${paint(RULE.repeat(Math.max(2, across - left - visibleWidth(badge))))}`;
  }
  const count = o.count ?? "";
  return paint(`${RULE.repeat(Math.max(2, across - count.length - 1))}${count}${RULE}`);
}

/**
 * A section for each test that didn't pass, FAIL first, then NOT SURE, then BLOCKED, each the whole of what
 * its verdict box says: the headline, expected, saw, every note, the step that decided it under its number,
 * where it was, the report, and what to do. Nothing in it is cut.
 */
export function sectionLines(entries: readonly TreeEntry[], c: Colors, width: number, o: { shown: (p: string) => string; links?: Links }): string[] {
  const out: string[] = [];
  const bad = SECTIONS.flatMap(([v]) => entries.filter((e) => e.result?.verdict === v));
  let k = 0;
  for (const [v, heading] of SECTIONS) {
    const these = bad.filter((e) => e.result!.verdict === v);
    if (!these.length) continue;
    const tone = toneOf(v, c);
    const rulePaint = v === "fail" ? c.red : tone;
    out.push("", ruleOf(width, c, rulePaint, { label: `${heading} ${these.length}`, code: BLOCKS[v] }));
    for (const e of these) {
      k++;
      out.push("", ...entryBlock(e, c, width, o), "", ruleOf(width, c, (s) => c.dim(rulePaint(s)), { count: `[${k}/${bad.length}]` }));
    }
  }
  return out;
}

/** One test's block in its section (see sectionLines). */
function entryBlock(e: TreeEntry, c: Colors, width: number, o: { shown: (p: string) => string; links?: Links }): string[] {
  const r = e.result!;
  const v = r.verdict as Exclude<TestVerdict, "pass">;
  const tone = toneOf(v, c);
  const said = verdictOf(r, { ...(e.fix ? { fix: e.fix } : {}), ...(e.nudge ? { nudge: e.nudge } : {}) });
  const whole = (text: string, paint: (s: string) => string, hang = 0) => wrapTo(text, Math.max(20, width - hang), { whole: true }).map((l, i) => `${i ? " ".repeat(hang) : ""}${paint(l)}`);
  const lines = [`${beforeBadge(c)}${verdictBadge(v, c)} ${siteBadge(e.host, c)} ${safe(e.name, 600)}`];
  lines.push(...whole(safe(said.headline, 600), (s) => c.bold(tone(s))));
  if (said.expected) lines.push(...whole(`expected: ${safe(said.expected, 2000)}`, tone));
  if (said.saw) lines.push(...whole(`saw: ${safe(said.saw, 4000)}`, tone));
  for (const note of [...said.notes, ...(e.notes ?? [])]) lines.push(...whole(`note: ${safe(note, 1000)}`, tone));
  const step = decidingStep(r);
  if (step) lines.push(...stepFrame(step, c, width));
  if (said.where) lines.push(` ${c.cyan("❯")} ${c.dim("at")} ${safe(said.where, 400)}`);
  if (e.report) lines.push(` ${c.cyan("❯")} ${c.dim("report")} ${pathLink(e.report, o.shown(e.report), width - REPORT_AT, o.links)}`);
  if (said.next) lines.push(...(v === "blocked" ? whole(`fix: ${safe(said.next, 1000)}`, (s) => s, 3).map((l, i) => (i ? l : `   ${l}`)) : whole(`next: ${safe(said.next, 1000)}`, c.dim, 3).map((l, i) => (i ? l : `   ${l}`))));
  return lines;
}

/** The step that decided a test, under its number in a grey gutter, with a caret at its check: as code is shown at a failing line. */
function stepFrame(step: StepResult, c: Colors, width: number): string[] {
  const gutter = (n: string) => c.grey(`${n.padStart(6)}|`);
  const room = Math.max(20, width - 8 - VERB_WIDTH - 1);
  const lines = wrapTo(safe(step.intent || step.title, 2000), room, { whole: true }).map((l, i) => `${gutter(i ? "" : String(step.n))} ${c.dim((i ? "" : "do").padEnd(VERB_WIDTH))} ${l}`);
  const expected = step.evidence?.expected;
  if (expected) lines.push(...wrapTo(safe(expected, 2000), room, { whole: true }).map((l, i) => `${gutter("")} ${c.dim((i ? "" : "check").padEnd(VERB_WIDTH))} ${l}${i ? "" : `   ${c.dim(checkTag(step.check))}`}`));
  lines.push(`${gutter("")} ${toneOf(step.verdict === "failed" ? "fail" : step.verdict === "blocked" ? "blocked" : "not_sure", c)("^")}`);
  return lines;
}

/** How many of a run's tests ended each way. */
export interface Tally {
  passed: number;
  failed: number;
  notSure: number;
  blocked: number;
  couldNot: number;
  notRun: number;
  off?: number;
  flaky?: number;
}

/** The tally of a run's entries. */
export function tallyOf(entries: readonly TreeEntry[]): Tally {
  const n = (v: Shown) => entries.filter((e) => shownOf(e) === v).length;
  return { passed: n("pass"), failed: n("fail"), notSure: n("not_sure"), blocked: n("blocked"), couldNot: n("couldnt_run"), notRun: n("not_run") };
}

/** The Tests row's words: "1 failed | 1 not sure | 2 passed (4)": each that isn't a pass first, the passes, the total (`of`: while a run goes, all it will run). */
export function testsWords(t: Tally, c: Colors, of?: number): string {
  const parts = [
    t.failed ? c.bold(c.red(`${t.failed} failed`)) : "",
    t.notSure ? c.bold(c.yellow(`${t.notSure} not sure`)) : "",
    t.blocked ? c.bold(`${t.blocked} blocked`) : "",
    t.couldNot ? c.bold(c.red(`${t.couldNot} couldn't run`)) : "",
    t.notRun ? c.dim(`${t.notRun} not run`) : "",
    t.off ? c.dim(`${t.off} turned off`) : "",
    c.bold(c.green(`${t.passed} passed`)) + (t.flaky ? c.yellow(` (${t.flaky} flaky)`) : ""),
  ].filter(Boolean);
  const total = of ?? t.passed + t.failed + t.notSure + t.blocked + t.couldNot + t.notRun;
  return `${parts.join(c.dim(" | "))} ${c.grey(`(${total})`)}`;
}

/** The Steps row's words for one test: "1 failed | 0 passed (1)". */
export function stepsWords(steps: readonly StepResult[], c: Colors): string {
  const n = (v: StepResult["verdict"]) => steps.filter((s) => s.verdict === v).length;
  return testsWords({ passed: n("passed"), failed: n("failed"), notSure: n("not_sure"), blocked: n("blocked"), couldNot: 0, notRun: n("skipped") }, c);
}

/**
 * The Checks row's words: how the passed steps were decided, "2 measured · 1 judged by AI · 1 proves little",
 * each PASS that rests on less ("1 reached the page only"), and the goal parts no step measured
 * (`notChecked`, from the plan). Undefined when there is nothing to say.
 */
export function checksWords(results: readonly TestResult[], o: { notChecked?: number } = {}): string | undefined {
  let measured = 0;
  let judged = 0;
  let weak = 0;
  let reached = 0;
  let little = 0;
  let loosened = 0;
  for (const r of results) {
    for (const s of r.steps) {
      if (s.verdict !== "passed") continue;
      if (judgedStep(s)) judged++;
      else if (s.check.kind !== "none") measured++;
      if (s.weak) weak++;
    }
    if (r.verdict === "pass") {
      const kind = passKindOf(r);
      if (kind === "judged" && !r.steps.some((s) => s.verdict === "passed" && judgedStep(s))) judged++;
      if (kind === "reached") reached++;
      if (kind === "weak") little++;
    }
    if (r.loosened) loosened++;
  }
  const words = [
    measured ? `${measured} measured` : "",
    judged ? `${judged} ${JUDGED_LABEL}` : "",
    weak ? `${weak} ${weak === 1 ? "proves" : "prove"} little` : "",
    reached ? `${reached} reached the page only` : "",
    little ? `${little} measured little` : "",
    loosened ? `${loosened} ${LOOSENED_LABEL}` : "",
    o.notChecked ? `${o.notChecked} goal part${o.notChecked === 1 ? "" : "s"} only the end check looked for` : "",
  ].filter(Boolean);
  return words.length ? words.join(" · ") : undefined;
}

/**
 * A file's path as a row or a section shows it, as a link to it where the terminal opens links: cut in
 * its middle to fit `room` when it would wrap, since the link still opens it whole. Without a link it is
 * whole, so it can be copied (a terminal wraps it; a log is never cut).
 */
export function pathLink(path: string, shownAs: string, room: number, links: Links | undefined): string {
  return fileLink(path, links ? cutMiddle(shownAs, room) : shownAs, links);
}

/** Words cut in their middle to `room` columns, "…" where they were cut: a path keeps its start and its file's name. */
function cutMiddle(words: string, room: number): string {
  const chars = Array.from(words);
  if (chars.length <= room || room < MIDDLE_CUT_LEAST) return words;
  const tail = Math.floor((room - 1) / 2);
  return `${chars.slice(0, room - 1 - tail).join("")}…${chars.slice(-tail).join("")}`;
}

/** The narrowest a path is cut to: less would leave too little to tell it by. */
const MIDDLE_CUT_LEAST = 20;

/** A summary row: its label dim and right-aligned, its value after; a long value goes on under itself. */
export function row(label: string, value: string, c: Colors, width: number): string[] {
  return wrapPainted(`${labelOf(label, c)}${value}`, width, VALUE_COLUMN);
}

/** A row's label, right-aligned, and the space after it, so its value starts at VALUE_COLUMN: one wider than the rest ("Couldn't run") keeps one space. */
function labelOf(label: string, c: Colors): string {
  return `${c.dim(label.padStart(LABEL_WIDTH))}${" ".repeat(Math.max(1, VALUE_COLUMN - Math.max(LABEL_WIDTH, label.length)))}`;
}

/**
 * The rows that end a run whose tests didn't all pass, one for each, so the end of a log still says what
 * broke: "      Failed  ✗ <name>", under it the headline whole (its report is in its section above).
 */
export function notPassedRows(entries: readonly TreeEntry[], c: Colors, width: number): string[] {
  const labels: [Shown, string][] = [["fail", "Failed"], ["not_sure", "Not sure"], ["blocked", "Blocked"], ["couldnt_run", "Couldn't run"], ["not_run", "Not run"]];
  const out: string[] = [];
  const under = (text: string, paint: (s: string) => string) => out.push(...wrapTo(text, Math.max(20, width - UNDER_ROW), { whole: true }).map((l) => `${" ".repeat(UNDER_ROW)}${paint(l)}`));
  for (const [v, label] of labels) {
    for (const e of entries.filter((x) => shownOf(x) === v)) {
      const tone = toneOf(v, c);
      out.push(`${labelOf(label, c)}${markOf(v, c)} ${safe(e.name, 600)}`);
      if (e.result) under(safe(verdictOf(e.result).headline, 600), tone);
      // Its label already says it couldn't run or wasn't run: under it, only why.
      else under(safe(e.notRun ?? e.couldNot ?? "", 1000), tone);
    }
  }
  return out.length ? ["", ...out] : [];
}

/**
 * What erases lines just written, and `more` rows under them (a question answered), so what comes next
 * takes their place: nothing when they don't all fit on the screen, as the cursor can't go up into what
 * has scrolled off (the top would stay, and what follows would print under it).
 */
export function eraseWritten(lines: readonly string[], more: number, screen: { columns: number; rows?: number }): string {
  const taken = rowsTaken(lines, screen.columns) + more;
  return taken < (screen.rows ?? 0) ? `\x1b[${taken}F\x1b[0J` : "";
}

/** How many rows lines take on a screen `columns` wide: a line wider than the screen wraps onto more. */
export function rowsTaken(lines: readonly string[], columns: number): number {
  return lines.reduce((rows, line) => rows + Math.max(1, Math.ceil(visibleWidth(line) / columns)), 0);
}
