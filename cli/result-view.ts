/**
 * How a `test` run's result reads in the terminal: simple, and every problem says what to do next.
 *
 * Four verdict marks only: ✓ green PASS, ✗ red FAIL, ? amber NOT SURE, ⊘ grey BLOCKED. Bold for the
 * verdict word, dim for detail, no other colour. Text is wrapped to the width at spaces, and evidence is
 * never cut (a long word gets a line of its own, whole). Links are OSC 8 where the terminal takes them,
 * the plain path otherwise. Nothing here opens a browser or asks an AI, so all of it is tested
 * (result-view.test.ts).
 */
import { pathToFileURL } from "node:url";
import { MEMBER_MISS_HEADLINE, PERIOD_ADJ, partPeriod, ROLE_MISS_HEADLINE } from "../packages/scanner/src/tester/answer.ts";
import { expected } from "../packages/scanner/src/tester/check.ts";
import { BLOCKED_BY_WALL, blockPageNext, isBlockPageName } from "../packages/scanner/src/tester/botwall.ts";
import { fillLine } from "../packages/scanner/src/tester/fill.ts";
import { JUDGED_LABEL } from "../packages/scanner/src/tester/judge.ts";
import type { Answer, StepResult, StepVerdict, TestResult, TestVerdict } from "../packages/scanner/src/tester/types.ts";
import { linked, padTo, safe, seconds, visibleWidth, wrapTo, type Colors, type Links } from "./term.ts";

/** A verdict of a test or of a step, said the same way. */
type AnyVerdict = TestVerdict | StepVerdict;

const NORMAL: Record<AnyVerdict, TestVerdict | "skipped"> = { pass: "pass", passed: "pass", fail: "fail", failed: "fail", blocked: "blocked", not_sure: "not_sure", skipped: "skipped" };

/** The verdict's word: PASS, FAIL, NOT SURE, BLOCKED (a step not run: "not run"). */
export const VERDICT_WORD: Record<TestVerdict | "skipped", string> = { pass: "PASS", fail: "FAIL", not_sure: "NOT SURE", blocked: "BLOCKED", skipped: "not run" };

/** The verdict's mark, in its colour: the only four marks a result uses (and a dim dash for a step not run). */
export function verdictMark(v: AnyVerdict, c: Colors): string {
  const n = NORMAL[v];
  return { pass: c.green("✓"), fail: c.red("✗"), not_sure: c.yellow("?"), blocked: c.dim("⊘"), skipped: c.dim("–") }[n];
}

/** The verdict's word, bold, in its colour: "PASS" green, "FAIL" red, "NOT SURE" amber, "BLOCKED" grey. */
export function verdictWord(v: AnyVerdict, c: Colors): string {
  const n = NORMAL[v];
  const word = VERDICT_WORD[n];
  const tone = { pass: c.green, fail: c.red, not_sure: c.yellow, blocked: c.dim, skipped: c.dim }[n];
  return c.bold(tone(word));
}

/**
 * A field of the verdict box: its label padded, then the text wrapped under itself ("Saw       the
 * list …\n          stayed empty"). Never cut: a word longer than the line (an address) is kept whole.
 */
export function field(label: string, text: string, width: number, c: Colors, labelWidth = 9, indent = 3): string[] {
  const lead = indent + labelWidth + 1;
  const lines = wrapTo(text, Math.max(20, width - lead), { whole: true });
  return lines.map((line, i) => `${" ".repeat(indent)}${i === 0 ? c.dim(padTo(label, labelWidth)) : " ".repeat(labelWidth)} ${line}`);
}

/** An address as short as it reads: no scheme, no query or fragment, no trailing slash, at most 70 columns. */
export function shortAddress(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let s = url;
  try {
    const u = new URL(url);
    s = `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    s = url.replace(/^[a-z]+:\/\//i, "").replace(/[?#].*$/, "");
  }
  return s.length > 70 ? `${s.slice(0, 69)}…` : s;
}

/** The explanation a reason ends with, in brackets: "… (the AI was stuck: …)". The AI's own note or the loop guard's when there is one (its text may hold brackets of its own), else the last whole bracket at the end. */
export function trailingNote(reason: string): string | undefined {
  const known = Math.max(reason.lastIndexOf(" (the AI was stuck: "), reason.lastIndexOf(" (the loop guard "));
  if (known >= 0 && reason.endsWith(")")) return reason.slice(known + 1);
  if (!reason.endsWith(")")) return undefined;
  let depth = 0;
  for (let i = reason.length - 1; i > 0; i--) {
    if (reason[i] === ")") depth++;
    else if (reason[i] === "(" && --depth === 0) return reason[i - 1] === " " ? reason.slice(i) : undefined;
  }
  return undefined;
}

/** An AI's words as plain text: no page element numbers ("e15"), no page markup ("[disabled]"), no internal terms. */
export function plainNote(text: string): string {
  return text
    .replace(/\s*\[ref=e\d+\]/g, "")
    .replace(/\(e\d+,\s*/g, "(")
    .replace(/,\s*e\d+\)/g, ")")
    .replace(/\s*\(e\d+\)/g, "")
    .replace(/\s+(?:ref\s+)?e\d+\b(?![-'’]\w)/g, "")
    .replace(/\[(disabled|checked|selected|expanded|pressed|required|readonly|active|focused|invalid)\]/g, "$1")
    .replace(/\bpass condition\b/g, "check");
}

const NOT_PASSED = new Set<StepVerdict>(["failed", "blocked", "not_sure"]);

/** The step that decided a run that didn't pass: the first that failed, was blocked or was not sure. */
export function decidingStep(result: Pick<TestResult, "steps">): StepResult | undefined {
  return result.steps.find((s) => NOT_PASSED.has(s.verdict));
}

/** What the run expected, saw, and where, for a verdict that isn't PASS: plain words, whole. */
export interface Verdict {
  headline: string;
  expected?: string;
  saw?: string;
  where?: string;
  notes: string[];
  next?: string;
}

/** What a step expected to measure, in words, or nothing for a step with no check. */
function expectedOf(step: StepResult): string | undefined {
  if (step.evidence?.expected) return step.evidence.expected;
  if (step.check.kind === "none") return undefined;
  try {
    return expected(step.check);
  } catch {
    return undefined;
  }
}

/** What the tester saw: what was found and what it noticed besides, or the reason, or the AI's note. */
function sawOf(step: StepResult): string | undefined {
  const parts: string[] = [];
  if (step.evidence) {
    parts.push(step.evidence.found);
    if (step.evidence.why && !step.evidence.found.includes(step.evidence.why)) parts.push(step.evidence.why);
    const note = step.reason ? trailingNote(step.reason) : undefined;
    // The AI's own note, out of its brackets: "the tester saw: …".
    if (note) parts.push(note.replace(/^\((.*)\)$/s, "$1").replace(/^the AI was stuck: /, "the tester saw: "));
  } else if (step.reason) parts.push(step.reason);
  // The same words can come twice (the evidence's why and the reason's own note): say each once.
  const said = [...new Set(parts.map((p) => plainNote(safe(p, 2000)).trim().replace(/[.;]$/, "")).filter(Boolean))].join("; ");
  return said || undefined;
}

/**
 * The words of a verdict box. `fix`: what to do for a BLOCKED (blockedFix's), `nudge`: where to tell the
 * tester about the site, for a NOT SURE a site's rule may explain (notesNudge's).
 */
export function verdictOf(result: TestResult, o: { fix?: string; nudge?: string } = {}): Verdict {
  const step = decidingStep(result);
  const where = shortAddress(result.endUrl ?? result.url);
  const notes: string[] = [];
  // A check that held before its step proves little: said only when the run is NOT SURE, where it counts.
  if (result.verdict === "not_sure") for (const s of result.steps) if (s.verdict === "passed" && s.weak) notes.push(`step ${s.n}: ${s.weak}`);
  for (const s of result.steps) if (s !== step && NOT_PASSED.has(s.verdict) && s.reason) notes.push(`step ${s.n} ${VERDICT_WORD[NORMAL[s.verdict]]}: ${plainNote(s.reason)}`);
  // What it filled at the save: on a FAIL after a form, a clue to what the site was given.
  if (step?.fill) notes.push(fillLine(step.fill));
  if (result.stopped) notes.push(`stopped early: ${result.stopped}`);
  if (result.deleteNote) notes.push(`delete note: ${result.deleteNote}`);
  for (const n of result.pageNotes ?? []) notes.push(`page note: ${n}`);
  for (const n of result.labelNotes ?? []) notes.push(`plan note: ${n}`);
  if (result.botWall && step && !(step.reason ?? "").includes(result.botWall)) notes.unshift(`${BLOCKED_BY_WALL} (${result.botWall})`);
  let next: string | undefined;
  if (result.botWall) next = o.fix ?? (isBlockPageName(result.botWall) ? blockPageNext() : "Context Machines doesn't get past bot checks. Try a site you own, its staging address, or ask the owner to let the tester through.");
  else if (step?.needs?.length) next = `pass ${step.needs.map((n) => `--var ${n}=…`).join(" ")} (values it won't make up), then run it again.`;
  else if (result.verdict === "blocked") next = o.fix ?? "Watch the run to see what stopped it, then run it again.";
  else if (result.verdict === "not_sure") next = o.nudge ?? "Watch the run: if the site did the right thing, say more in the goal (or add --context), then run it again.";
  else if (result.verdict === "fail") next = "Watch the run to see where it went wrong. If the site is right, the goal's words may be off.";
  // A question with no proven answer: why, in the answer's own words, never the AI's answer.
  if (result.answerMiss && result.verdict === "not_sure") {
    const { headline, saw } = answerMissParts(result.answerMiss);
    return { headline, saw: plainNote(saw), ...(where ? { where } : {}), notes, next: ANSWER_MISS_NEXT };
  }
  if (step) {
    return {
      headline: `Step ${step.n} of ${result.steps.length}: ${step.title}`,
      ...(expectedOf(step) ? { expected: expectedOf(step)! } : {}),
      ...(sawOf(step) ? { saw: sawOf(step)! } : {}),
      ...(where ? { where } : {}),
      notes,
      ...(next ? { next } : {}),
    };
  }
  // Every step passed, but something after them didn't hold.
  if (result.botWall) return { headline: `${BLOCKED_BY_WALL} (${result.botWall})`, ...(where ? { where } : {}), notes, ...(next ? { next } : {}) };
  if (result.goalJudge?.verdict === "fails") return { headline: "Every step passed, but the goal doesn't look done", expected: result.goal, saw: result.goalJudge.reason, ...(where ? { where } : {}), notes, ...(next ? { next } : {}) };
  if (result.proof?.status === "failed") return { headline: "Every step passed, but what was saved didn't show after a fresh load", saw: result.proof.why, ...(where ? { where } : {}), notes, ...(next ? { next } : {}) };
  return { headline: result.stopped ? "Stopped before the test finished" : "The test didn't finish", ...(result.stopped ? { saw: result.stopped } : {}), ...(where ? { where } : {}), notes: notes.filter((n) => !n.startsWith("stopped early")), ...(next ? { next } : {}) };
}

/** A rule across the box, the width of the screen it is drawn in (at most 72 columns). */
export const ruleLine = (width: number, c: Colors): string => `  ${c.dim("─".repeat(Math.max(20, Math.min(72, width - 2))))}`;

/**
 * The box for a run that didn't pass: a rule, " FAIL   <headline>", then Expected, Saw, Where and Next,
 * each wrapped and whole, then a rule. `name`: the test's name, in a run of several.
 */
export function verdictBox(result: TestResult, c: Colors, width: number, o: { fix?: string; nudge?: string; name?: string } = {}): string[] {
  const v = verdictOf(result, o);
  const word = verdictWord(result.verdict, c);
  const pad = " ".repeat(Math.max(1, 9 - visibleWidth(VERDICT_WORD[result.verdict])));
  const head = `${o.name ? `${o.name} · ` : ""}${v.headline}`;
  const headLines = wrapTo(safe(head, 600), Math.max(20, width - 13), { whole: true });
  const lines = [ruleLine(width, c), ...headLines.map((l, i) => (i === 0 ? `   ${word}${pad} ${c.bold(l)}` : `${" ".repeat(13)}${c.bold(l)}`))];
  if (v.expected) lines.push(...field("Expected", safe(v.expected, 2000), width, c));
  if (v.saw) lines.push(...field("Saw", safe(v.saw, 4000), width, c));
  if (v.where) lines.push(...field("Where", safe(v.where, 400), width, c));
  for (const note of v.notes) lines.push(...field("Note", safe(note, 1000), width, c));
  if (v.next) lines.push(...field("Next", safe(v.next, 1000), width, c));
  lines.push(ruleLine(width, c));
  return lines;
}

/** What a "weak" PASS says under its line when the run didn't record why. */
const WEAK_WORDS = "what its checks found shows little of the outcome";
/** What a reach-only PASS says when the run (from before result kinds) didn't record its words. */
const REACHED_WORDS = "reached the page; the goal named nothing to check on it";

/**
 * The kind of evidence a PASS rests on: the result's own (run.ts, from what decided it), or for a result
 * recorded before it had one, read from its steps and the goal judge as before.
 */
export function passKindOf(result: TestResult): NonNullable<TestResult["passKind"]> {
  if (result.passKind) return result.passKind;
  return Boolean(result.judged) || result.goalJudge?.verdict === "holds" ? "judged" : "measured";
}

/**
 * For a PASS, one line: what was measured, and how ("· measured", or "· judged by AI" when the evidence
 * that passed it was an AI's: a step's judge, or the goal judge's "holds" standing in for a check that
 * held before its step). A pass that only reached a page says so ("reached the page; the goal named
 * nothing to check on it"), never "measured"; nor one whose checks found only a label or the test's own
 * typing ("weak", its note under the line). A check that held before its step proves little: the
 * line doesn't say "measured" for it, and its note goes under the line. Page notes go under it too.
 */
export function passLine(result: TestResult, c: Colors, width: number): string[] {
  const kind = passKindOf(result);
  const last = [...result.steps].reverse().find((s) => s.verdict === "passed" && s.check.kind !== "none");
  const what = kind === "reached" ? (result.reached ?? REACHED_WORDS) : last ? (last.judged ? `${last.title}` : expectedOf(last) ?? last.title) : result.goal;
  const how = kind === "reached" || kind === "weak" ? undefined : kind === "judged" ? JUDGED_LABEL : last?.weak ? undefined : last ? "measured" : undefined;
  const tail = how ? `  ${c.dim(`· ${how}`)}` : "";
  const lines = wrapTo(safe(what, 400), Math.max(20, width - 10 - visibleWidth(tail)), { whole: true });
  const out = lines.map((l, i) => `${i === 0 ? `  ${verdictMark("pass", c)} ${verdictWord("pass", c)}  ` : " ".repeat(10)}${l}${i === lines.length - 1 ? tail : ""}`);
  const under = (note: string) => out.push(...wrapTo(note, Math.max(20, width - 10), { whole: true }).map((l) => `${" ".repeat(10)}${c.dim(l)}`));
  // What a find ended on, read by code off the page: right under the PASS, as plain as an answer.
  if (result.found) out.push(...wrapTo(safe(result.found.text, 600), Math.max(20, width - 10), { whole: true }).map((l) => `${" ".repeat(10)}${l}`));
  if (kind === "reached" && last) under(`checked: ${safe(expectedOf(last) ?? last.title, 300)}`);
  if (kind === "weak") under(`note: ${safe(result.passNote ?? WEAK_WORDS, 400)}`);
  if (last?.weak) under(`note: ${safe(last.weak, 400)}`);
  if (result.notReloaded) under(`note: ${safe(result.notReloaded, 300)}`);
  if (result.deleteNote) under(`delete note: ${safe(result.deleteNote, 300)}`);
  for (const n of result.pageNotes ?? []) under(`page note: ${safe(n, 300)}`);
  for (const n of result.labelNotes ?? []) under(`plan note: ${safe(n, 300)}`);
  return out;
}

/** The answer's word, in place of PASS when a question was answered: "ANSWER", bold green. */
export const ANSWER_WORD = "ANSWER";
/** The most of a quote shown on a line: the page's own words, so cut, never changed. */
export const QUOTE_SHOWN = 120;

/** A quote of the page's words as it is shown: made safe, cut, in quote marks (site text, never the tester's). */
const quoted = (text: string) => `"${safe(text, QUOTE_SHOWN)}"`;

/** Items laid on lines at most `width` wide, two spaces apart, each whole: a route reads as its numbered steps. */
function spread(items: readonly string[], width: number): string[] {
  const out: string[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (last !== undefined && visibleWidth(last) + 2 + visibleWidth(item) <= width) out[out.length - 1] = `${last}  ${item}`;
    else out.push(item);
  }
  return out;
}

/** Where an answer's words start: past "   ANSWER  ", and where its lines go on under it. */
const ANSWER_COLUMN = 11;

/**
 * A question's answer, shown only when its words were proven on the page and the run passed: "   ANSWER  <answer>",
 * then where it was seen with the page's own words, then how it was measured, each under the answer. A HOW-TO
 * shows the route and what you'll see at its end. A result with an answer that isn't a PASS shows nothing (the
 * guard, whatever made it).
 */
export function answerLines(result: TestResult, c: Colors, width: number): string[] {
  const a = result.answer;
  if (result.verdict !== "pass" || !a) return [];
  const indent = " ".repeat(ANSWER_COLUMN);
  const room = Math.max(20, width - ANSWER_COLUMN);
  const head = a.kind === "howto" && a.route?.length ? spread(a.route.map((r, i) => `${i + 1}. ${safe(r, 120)}`), room) : wrapTo(safe(a.text, 400), room, { whole: true });
  const out = head.map((l, i) => (i === 0 ? `   ${c.bold(c.green(ANSWER_WORD))}  ${l}` : `${indent}${l}`));
  const under = (line: string) => out.push(...wrapTo(line, room, { whole: true }).map((l) => `${indent}${c.dim(l)}`));
  const where = shortAddress(a.url) ?? a.url;
  const again = a.checkedAgain ? " · checked again just now" : "";
  if (a.kind === "howto") under(`you'll see ${quoted(a.quotes[0]?.text ?? "")} on ${safe(where, 200)}${again}`);
  else {
    under(`seen on ${safe(where, 200)} ${a.quotes.map((q) => quoted(q.text)).join(" · ")}${again}`);
    under(`measured: ${measuredWords(a)}`);
  }
  if (a.changedFrom) under(`changed since it was saved (was ${quoted(a.changedFrom)})`);
  for (const n of result.pageNotes ?? []) under(`page note: ${safe(n, 300)}`);
  return out;
}

/**
 * How a FACT answer was measured, in plain words: its quote (or each price) on the page in the box of the item it
 * names, the price read after pressing the switch, or why the other price couldn't be read after it.
 */
export function measuredWords(a: Answer): string {
  const parts = a.parts ?? [];
  const what = parts.length > 1 ? `each ${parts.every((p) => p.kind === "money") ? "price" : "value"} is` : `the quote${a.quotes.length === 1 ? " is" : "s are"}`;
  const box = a.item ? `in the ${quoted(a.item)} box` : "in the same box as what was asked about";
  const after = parts.find((p) => p.pressed);
  const period = after ? partPeriod(after) : undefined;
  const pressed = after?.pressed && period ? `; the ${PERIOD_ADJ[period]} price was read after pressing ${quoted(after.pressed)}` : "";
  return `${what} on the page, ${box}${pressed}${a.unread ? `; ${safe(a.unread, 200)}` : ""}`;
}

/** The NOT SURE headline when a question got no answer that the page proves. */
export const ANSWER_MISS_HEADLINE = "Couldn't find the answer on the page it reached";
/** The NOT SURE headline when a HOW-TO's route isn't shown by its steps. */
export const ROUTE_MISS_HEADLINE = "Couldn't show the way";
/**
 * A question's miss as its headline and what was seen: a route's or a person's miss carries its own headline ("Couldn't
 * show the way: …"), any other is the answer's. Pure.
 */
export function answerMissParts(miss: string): { headline: string; saw: string; own: boolean } {
  const own = [ROUTE_MISS_HEADLINE, MEMBER_MISS_HEADLINE, ROLE_MISS_HEADLINE].find((h) => miss.startsWith(`${h}: `));
  return own ? { headline: own, saw: miss.slice(own.length + 2), own: true } : { headline: ANSWER_MISS_HEADLINE, saw: miss, own: false };
}
/** What to do after a question got no answer. */
export const ANSWER_MISS_NEXT = "Watch the run. If the answer is on another page, say which in the question ('… on the pricing page'), then run it again.";

/** A file as a link that opens it where the terminal takes links (OSC 8), the plain words otherwise. */
export function fileLink(path: string, words: string, links: Links | undefined): string {
  return links ? linked(links.file(path), words) : words;
}

/** A file's address, for a link to it. */
export const fileUrl = (path: string) => pathToFileURL(path).href;

/**
 * The lines that open the run: "▶ Watch it  <video>" (a link to the report, which plays the video) and
 * "  Report    <report.html>". `shown`: a path as it is printed (relative when it can be).
 */
export function linkLines(files: { report: string; video?: string }, shown: (p: string) => string, c: Colors, links: Links | undefined): string[] {
  const out: string[] = [];
  if (files.video) out.push(`  ${c.bold("▶ Watch it")}  ${fileLink(files.report, shown(files.video), links)}`);
  out.push(`    ${c.dim("Report")}    ${fileLink(files.report, shown(files.report), links)}`);
  return out;
}

/** A goal that asks for a link or an address ("get me the link", "what's the URL", "copy the address"). */
const ASKS_LINK = /\b(get|give|send|copy|share|show|find|tell|grab|fetch|return|paste|need|want)\b[^.?!]{0,60}\b(link|url|web ?address)\b|\bwhat(?:'s| is) the (link|url|address)\b/i;

/** Whether the goal asks for the link it ends on. */
export function asksForLink(goal: string): boolean {
  return ASKS_LINK.test(goal);
}

/** "  Link      https://…": the page the run ended on, for a goal that asked for it (clickable where the terminal can). */
export function endLinkLine(endUrl: string | undefined, c: Colors, links: Links | undefined, asked = true): string | undefined {
  if (!endUrl || !/^https?:\/\//i.test(endUrl)) return undefined;
  const url = links ? linked(endUrl, endUrl) : endUrl;
  return asked ? `  ${c.bold("Link")}      ${url}` : `  ${c.dim("Ended on")}  ${url}`;
}

/** The last line: "25s · 1 of 2 steps · on your Claude Code plan" (or tokens and cost, or "replayed, no AI"). */
export function footerLine(o: { ms: number; passed: number; steps: number; how: string }, c: Colors): string {
  return `  ${c.dim([seconds(o.ms), `${o.passed} of ${o.steps} step${o.steps === 1 ? "" : "s"}`, o.how].filter(Boolean).join(" · "))}`;
}

/** How the AI was paid for, short: "on your Claude Code plan", "12.3k tokens · $0.0123", "replayed, no AI", "no AI". */
export function howWords(o: { replayed: boolean; asks: number; tokens: string; cost: string }): string {
  if (!o.asks) return o.replayed ? "replayed, no AI" : "no AI";
  if (/^on your /.test(o.cost)) return o.cost;
  return [o.tokens, o.cost].filter(Boolean).join(" · ");
}

/** --quiet: the whole run on one line: "✗ FAIL  <goal> · Step 2 of 3: … · contextmachines/runs/…/report.html". */
export function quietLine(name: string, result: TestResult, report: string, c: Colors): string {
  if (result.verdict === "pass" && result.answer) return `${verdictMark("pass", c)} ${c.bold(c.green(ANSWER_WORD))}  ${safe(result.answer.text, 300)}${c.dim(` · ${report}`)}`;
  const pad = " ".repeat(Math.max(1, 9 - visibleWidth(VERDICT_WORD[result.verdict])));
  const why = result.verdict === "pass" ? "" : verdictOf(result).headline;
  return `${verdictMark(result.verdict, c)} ${verdictWord(result.verdict, c)}${pad}${safe(name)}${c.dim([why ? ` · ${safe(why, 300)}` : "", ` · ${seconds(result.ms)}`, ` · ${report}`].join(""))}`;
}
