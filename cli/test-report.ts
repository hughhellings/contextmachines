/**
 * report.html for one `contextmachines test` run: the goal, the verdict, and each step with what was
 * done in it, how long it took, the photo at its end and a button that jumps the video to where the
 * step began. It works offline: the video (run.webm) and the photos sit beside it, nothing loads from the web.
 * Light and dark follow the reader's system. Every word from the site or the AI is escaped.
 */
import { a11yGroups, a11yNotes, a11ySummary, type A11yResult } from "../packages/scanner/src/tester/a11y.ts";
import { BLOCKED_BY_WALL } from "../packages/scanner/src/tester/botwall.ts";
import { publicUrl } from "./report.ts";
import { buildView, checkLine, NOT_CHECKED_NOTE, ranSource } from "../packages/scanner/src/tester/view.ts";
import { fillLine } from "../packages/scanner/src/tester/fill.ts";
import type { StepResult, TestResult } from "../packages/scanner/src/tester/types.ts";
import { blockedNote, missedTry, passedNote, plainFound, plainRoles, plainWords } from "./report-words.ts";
import { answerMissParts } from "./result-view.ts";

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** "0:12": a place in the video; "0:12.4" in a video under a minute, where seconds apart matter. */
export const videoClock = (s: number, fine = false) =>
  fine ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const VERDICT_WORDS: Record<TestResult["verdict"], string> = { pass: "PASS", fail: "FAIL", blocked: "BLOCKED", not_sure: "NOT SURE" };
const STEP_WORDS: Record<StepResult["verdict"], string> = { passed: "passed", failed: "failed", blocked: "blocked", not_sure: "not sure", skipped: "not run" };
const MARK: Record<StepResult["verdict"], string> = { passed: "✓", failed: "✗", blocked: "■", not_sure: "?", skipped: "–" };

export interface ReportExtras {
  /** The run's folder. */
  dir: string;
  /** Who answered, as the terminal said it: "your Claude Code sign-in". */
  via?: string;
  tokens?: string;
}

/** The photo at a step's end, beside the page; or, when nothing changed since an earlier step, a word saying so. */
function photo(step: StepResult): string {
  if (step.sameShotAs) return `<p class="same">The page looked the same as at the end of step ${step.sameShotAs}.</p>`;
  return step.screenshot ? `<img class="shot" alt="The page at the end of this step" loading="lazy" src="${esc(step.screenshot)}">` : "";
}

function stepRow(step: StepResult, video: boolean, fine: boolean): string {
  const time = step.verdict === "skipped" ? "" : `${(step.ms / 1000).toFixed(1)}s`;
  // A sub-action's own go-to only where it lands somewhere else than its step's.
  const go = (at: number) => (video && Math.abs(at - step.at) >= 0.5 ? ` <button class="go" data-at="${at.toFixed(2)}">${videoClock(at, fine)}</button>` : "");
  const subs = step.actions.length
    ? `<ol class="subs">${step.actions.map((a) => `<li${a.blocked ? ' class="stopped"' : a.error ? (step.verdict === "passed" ? ' class="missed"' : ' class="err"') : ""}>${esc(plainRoles(a.label))}${a.error ? ` <span class="why">(${esc(missedTry(step, a.error))})</span>` : ""}${a.blocked ? "" : go(a.at)}</li>`).join("")}</ol>`
    : "";
  const evidence = step.evidence ? `<dl class="evidence"><dt>Expected</dt><dd>${esc(plainWords(step.evidence.expected))}</dd><dt>Found</dt><dd>${esc(plainFound(step.check, step.evidence.found))}</dd></dl>` : "";
  // A passed step's reason is a note beside its pass (kept in this browser, say), never an amber warning.
  const reason =
    step.reason && step.verdict === "passed"
      ? `<p class="note">${esc(passedNote(step.evidence && / \(.+\)$/.test(step.reason) ? step.reason.slice(step.reason.indexOf(" (") + 2, -1) : step.reason))}</p>`
      : step.reason && !step.evidence
      ? `<p class="reason">${esc(plainWords(step.reason))}</p>`
      : step.reason && / \(.+\)$/.test(step.reason)
      ? `<p class="note">${esc(plainWords(step.reason.slice(step.reason.indexOf(" (") + 1)))}</p>`
      : "";
  const safety = step.verdict === "blocked" ? blockedNote(step.reason ?? step.actions.find((a) => a.blocked)?.error) : undefined;
  const rule = safety ? `<p class="note rule">${esc(safety)}</p>` : "";
  const weak = step.weak ? `<p class="note">Note: ${esc(plainWords(step.weak))}.</p>` : "";
  // Nothing was left for this step to do: the earlier step that did its work, said beside the pass.
  const doneBy = step.doneBy && step.verdict === "passed" ? `<p class="note">Done early: ${esc(plainWords(step.doneBy))}.</p>` : "";
  // The form's own words are said only when they matter: fields were left empty or the step didn't pass
  // (on a pass they were read before the last press, so a list's counter can be one behind). A single add
  // box filled on a pass says nothing new.
  const fill = step.fill && step.verdict === "passed" && !step.fill.empty.length ? { ...step.fill, status: undefined } : step.fill;
  const single = step.verdict === "passed" && fill && !fill.empty.length && fill.shown <= 1;
  const filled = fill && step.verdict !== "skipped" && !single ? `<p class="note">${esc(fillLine(fill).replace(/^f/, "F"))}.</p>` : "";
  const healed = step.healed?.finished
    ? `<p class="healed"><strong>Finished by the AI:</strong> the saved actions stopped short of what the step says (${step.healed.from.map(esc).join("; ")}); the AI did <span class="new">${step.healed.to.map(esc).join(" → ")}</span> to finish it, and the saved test now does that.</p>`
    : step.healed
    ? `<p class="healed"><strong>Healed:</strong> <span class="old">${step.healed.from.map(esc).join(" → ")}</span> no longer worked; the AI did <span class="new">${step.healed.to.map(esc).join(" → ") || "nothing more, as nothing more was needed"}</span> instead, and the saved test now does that.</p>`
    : "";
  // A step an AI judged, not the browser: a badge on its line, the judge's reason, and any check it overruled.
  const judgedBy = step.judged && step.verdict === "passed" ? step.judged : undefined;
  const badge = judgedBy ? `<span class="judged-badge" title="An AI that saw only the final screen judged this step; the browser didn't measure it">Judged by AI</span>` : "";
  const judged = judgedBy
    ? `<p class="judged"><strong>Judged by AI${judgedBy.by === "second opinion" ? " (a second opinion)" : ""}, not measured:</strong> ${esc(plainWords(judgedBy.reason))}${judgedBy.image ? " (it was sent a picture of the screen, secret fields blacked out)" : ""}</p>${judgedBy.overruled ? `<p class="note">Overruled: ${esc(plainWords(judgedBy.overruled))}.</p>` : ""}`
    : "";
  const jump = video && step.verdict !== "skipped" ? `<button class="go big" data-at="${step.at.toFixed(2)}">Go to ${videoClock(step.at, fine)}</button>` : "";
  return `<li class="step ${step.verdict}${judgedBy ? " judged-step" : ""}">
  <div class="head"><span class="mark">${MARK[step.verdict]}</span><span class="n">${step.n}</span><span class="title">${esc(step.title)}</span>${badge}<span class="state">${STEP_WORDS[step.verdict]}${step.replayed ? " · replayed" : ""}</span><span class="time">${time}</span>${jump}</div>
  <div class="body">
    <p class="intent">${esc(step.intent)}</p>
    <p class="check">Passes when: ${esc(plainRoles(checkLine(step.check).text))} <span class="tag">${judgedBy?.by === "second opinion" ? "judged by AI" : checkLine(step.check).tag}</span></p>
    ${subs}${reason}${rule}${evidence}${judged}${weak}${doneBy}${filled}${healed}
    ${photo(step)}
  </div>
</li>`;
}

/**
 * "This test passes when": the goal card's outcomes (view.ts), each with the step whose measured check
 * names it, or NOT CHECKED, and the fresh-load line when that guard applied. Nothing when there is no card.
 */
export function passesWhenSection(result: TestResult): string {
  const view = buildView(ranSource(result), { state: "ran", result });
  // A check a person loosened (typed "weaker"): said in every report, with or without the goal's outcomes.
  const loosened = result.loosened ? `<p class="note notchecked">${esc(result.loosened)}</p>` : "";
  if (view.noOutcomes) return loosened ? `<section class="confirm passes">\n<h2>This test passes when</h2>\n${loosened}\n</section>` : "";
  const items = view.bullets.map((b) => `<li${b.verdict && b.verdict !== "passed" ? ' class="bad"' : ""}>${b.verdict ? `${MARK[b.verdict]} ` : ""}${esc(b.words)} ${b.steps.length ? `<span class="tag">step${b.steps.length === 1 ? "" : "s"} ${b.steps.join(", ")} · measured</span>` : b.byAnswer ? `<span class="tag">the ANSWER · measured</span>` : `<span class="tag notchecked">NOT CHECKED</span>`}</li>`);
  if (view.freshLoad && !view.freshLoad.off) items.push(`<li${view.freshLoad.status === "failed" ? ' class="bad"' : ""}>(and the site still shows it after a reload) <span class="tag">${view.freshLoad.status === "unmeasured" ? "not measured" : "measured"}</span></li>`);
  const note = view.bullets.some((b) => !b.steps.length) ? `<p class="note">${esc(NOT_CHECKED_NOTE)}</p>` : "";
  return `<section class="confirm passes">
<h2>This test passes when</h2>
<ul>${items.join("")}</ul>${note}${loosened}
</section>`;
}

/**
 * "How the goal was confirmed": what stands behind the whole verdict beyond each step's own check. The
 * fresh-load proof that a change was kept (measured by the browser), and the final check of the goal by an
 * AI (judged, not measured), each said as what it is. Nothing when the run had neither.
 */
export function confirmSection(result: Pick<TestResult, "proof" | "goalJudge" | "reloadCheckOff">): string {
  const lines: string[] = [];
  const p = result.proof;
  if (p?.status === "held")
    lines.push(`<li><b>Kept after a fresh load</b> <span class="tag">${p.strength === "weak" ? "measured, weaker: it shows after the save, but an earlier run could have left it" : "measured"}</span> ${esc(plainWords(p.why))}</li>`);
  else if (p?.status === "failed") lines.push(`<li class="bad"><b>Not kept after a fresh load</b> <span class="tag">measured</span> ${esc(plainWords(p.why))}</li>`);
  else if (p?.status === "unmeasured") lines.push(`<li><b>Not measured</b> ${esc(plainWords(p.why))}</li>`);
  if (result.reloadCheckOff) lines.push(`<li><b>Reload check off</b> ${esc(plainWords(result.reloadCheckOff))}</li>`);
  const g = result.goalJudge;
  if (g) {
    const said = g.verdict === "holds" ? "the goal was met" : g.verdict === "fails" ? "the goal wasn't met" : "not sure";
    lines.push(`<li${g.verdict === "fails" ? ' class="bad"' : ""}><b>Final check by AI: ${said}</b> <span class="tag">judged, not measured</span> ${esc(plainWords(g.reason))}</li>`);
  }
  if (!lines.length) return "";
  return `<section class="confirm">
<h2>How the goal was confirmed</h2>
<ul>${lines.join("")}</ul>
</section>`;
}

/**
 * "Where a new user might get stuck": what the run met on its way, as the browser measured it. Facts,
 * not advice: each line says what happened and in which step, and the reader decides.
 */
function frictionSection(result: TestResult): string {
  const notes = result.friction ?? [];
  if (!notes.length) return "";
  const title = (n: number) => result.steps.find((s) => s.n === n)?.title ?? "";
  return `<section class="friction">
<h2>Where a new user might get stuck</h2>
<p class="note">What this run met on its way, as the browser measured it: no AI opinion.</p>
<ul>${notes.map((f) => `<li><span class="where">Step ${f.step}${title(f.step) ? ` · ${esc(title(f.step))}` : ""}</span> ${esc(f.says)}</li>`).join("")}</ul>
</section>`;
}

/**
 * "Accessibility": the scan of each same-site page the run reached (a11y.ts), measured by the browser
 * with no AI. Grouped by kind, each with its WCAG reference and why it matters; the capped rest counted.
 */
export function a11ySection(r: A11yResult | undefined, scope = "this run"): string {
  if (!r?.pages) return "";
  const groups = a11yGroups(r);
  const total = groups.reduce((n, g) => n + g.items.length + g.more.reduce((m, x) => m + x.n, 0), 0);
  return `<details class="a11y"${total && total <= 12 ? " open" : ""}>
<summary><h2>Accessibility</h2> <span class="lead">${esc(a11ySummary(r))}</span></summary>
<p class="note">Each page on the site ${esc(scope)} reached, checked once against 8 rules by the browser: no AI opinion, and not a full audit.</p>
${groups.map((g) => `<h3>${esc(g.title)} <span class="wcag">${esc(g.wcag)}</span></h3>
<p class="note">${esc(g.why)}</p>
<ul>${g.items.map((f) => `<li>${esc(f.what)} <span class="where">on ${esc(f.page)}</span></li>`).join("")}${g.more.map((m) => `<li class="more">and ${m.n} more on ${esc(m.page)}</li>`).join("")}</ul>`).join("\n")}
${a11yNotes(r).map((n) => `<p class="note">${esc(n)}</p>`).join("")}
</details>`;
}

/** The CSS for a11ySection, shared by the run's report and the site page. */
export const A11Y_CSS = `.a11y { border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 8px; padding: 10px 14px; margin: 16px 0; }
.a11y summary { cursor: pointer; }
.a11y summary h2 { display: inline; font-size: 16px; margin: 0 8px 0 0; }
.a11y .lead { color: var(--muted); font-size: 14px; }
.a11y h3 { font-size: 14px; margin: 12px 0 0; }
.a11y .wcag { color: var(--muted); font-weight: 400; font-size: 12px; margin-left: 6px; }
.a11y ul { margin: 4px 0 0; padding-left: 18px; }
.a11y li { margin: 2px 0; overflow-wrap: anywhere; font-size: 14px; }
.a11y li.more, .a11y .where { color: var(--muted); font-size: 13px; }`;

/** An address as a reader sees it in a "Seen on" line: host and path, redacted. */
function seenOn(url: string): string {
  const shown = publicUrl(url);
  try {
    const u = new URL(shown);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return shown;
  }
}

/**
 * A question's answer at the top of the report, only on a PASS: the answer, each quote of the page's own words with
 * where it was seen (a HOW-TO: its route), and how it was measured. A question with no proven answer: why, in a box.
 */
export function answerSection(result: TestResult): string {
  const a = result.verdict === "pass" ? result.answer : undefined;
  if (!a) {
    const miss = result.answerMiss && result.verdict === "not_sure" ? answerMissParts(result.answerMiss) : undefined;
    return miss ? `<p class="wall">${miss.headline}: ${esc(plainWords(miss.saw))}</p>` : "";
  }
  const pressedFor = (quote: string) => a.parts?.find((p) => p.pressed && p.quote === quote)?.pressed;
  const quotes = a.quotes.map((q) => `<blockquote>${esc(q.text)}<footer>Seen on <a href="${esc(publicUrl(q.url))}">${esc(seenOn(q.url))}</a>${pressedFor(q.text) ? ` · after pressing "${esc(pressedFor(q.text)!)}"` : ""}${a.checkedAgain ? " · checked again just now" : ""}</footer></blockquote>`).join("\n");
  const body = a.kind === "howto" ? `<ol>${(a.route ?? []).map((r) => `<li>${esc(r)}</li>`).join("")}</ol>\n<p class="note">You'll see:</p>\n${quotes}` : `<p class="said">${esc(a.text)}</p>\n${quotes}\n<p class="note">Measured: every quote is on the page, in the same box as what was asked about. It says where it was seen, not that the site is right.</p>`;
  return `<section class="answer">\n<h2>Answer</h2>\n${body}${a.changedFrom ? `\n<p class="note">Changed since it was saved (was "${esc(a.changedFrom)}").</p>` : ""}\n</section>`;
}

/**
 * What a find ended on, at the top of the report, only on a PASS: the Found line code wrote from the page's own title,
 * address and owner, and where the owner and "latest" were read.
 */
export function foundSection(result: TestResult): string {
  const f = result.verdict === "pass" ? result.found : undefined;
  if (!f) return "";
  const read = [f.owner && f.ownerFrom ? `who it's by from the page's ${f.ownerFrom}` : "", f.latest ? `"latest" from the list it was opened from (${f.latest})` : ""].filter(Boolean);
  return `<section class="answer">\n<h2>Found</h2>\n<p class="said">${esc(f.text)}</p>\n<p class="note">Read off the page it ended on: its title and address${read.length ? `, ${esc(read.join(", and "))}` : ""}. It says what the page says, not that the site is right.</p>\n</section>`;
}

export function testReportPage(result: TestResult, extras: ReportExtras): string {
  const video = Boolean(result.video);
  const fine = result.ms < 60_000;
  // The video opens on the first step's photo, not on the blank page it starts with.
  const poster = result.steps.find((s) => s.screenshot)?.screenshot;
  const host = (() => {
    try {
      return new URL(result.url).host;
    } catch {
      return result.url;
    }
  })();
  // Runs from older versions only (a run then could pause for a person): what a person did mid-run is said, never
  // left as a bare PASS. A code typed is said as a code, not as a bot check. No run waits for a person now.
  const byHand = (result.handovers ?? []).filter((h) => h.outcome === "resumed");
  const codes = byHand.filter((h) => h.request.reason === "sign_in_code").length;
  const checks = byHand.length - codes;
  const handWhen = byHand.map((h) => `${h.request.host}, ${new Date(h.endedAt).toLocaleTimeString("en-GB")}`).join("; ");
  const handWords = byHand.length ? `${[checks ? `a person passed ${checks === 1 ? "a bot check" : `${checks} bot checks`} by hand` : "", codes ? `a person typed ${codes === 1 ? "a sign-in code" : `${codes} sign-in codes`}` : ""].filter(Boolean).join(" and ")} (${handWhen})` : "";
  const meta = [`${result.passed}/${result.steps.length} steps`, result.judged ? `${result.judged} step${result.judged === 1 ? "" : "s"} judged by AI, not measured` : "", handWords, `${(result.ms / 1000).toFixed(1)}s`, `${result.actions} action${result.actions === 1 ? "" : "s"}`, result.replay ? "replayed from the saved test" : "", extras.tokens ?? "", extras.via ? `AI: ${extras.via}` : "", new Date(result.startedAt).toLocaleString("en-GB")].filter(Boolean);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${result.verdict === "pass" && result.answer ? "Answer" : `Test ${esc(VERDICT_WORDS[result.verdict])}`}: ${esc(result.goal)}</title>
<style>
:root { --bg: #ffffff; --fg: #17181c; --muted: #5d6270; --line: #e3e5ea; --card: #f6f7f9; --pass: #16794a; --fail: #c62828; --warn: #a15c00; --accent: #2b59c3; }
@media (prefers-color-scheme: dark) { :root { --bg: #111317; --fg: #e8e9ec; --muted: #9aa0ac; --line: #2a2d34; --card: #181b20; --pass: #4cc38a; --fail: #ff6b6b; --warn: #f0a640; --accent: #7aa2ff; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 980px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 22px; margin: 0 0 4px; overflow-wrap: anywhere; }
.verdict { display: inline-block; font-weight: 700; padding: 2px 10px; border-radius: 6px; color: #fff; margin-right: 8px; }
.verdict.pass { background: var(--pass); } .verdict.fail { background: var(--fail); } .verdict.blocked, .verdict.not_sure { background: var(--warn); }
.meta { color: var(--muted); margin: 0 0 16px; }
.stopped { color: var(--warn); }
.answer { border: 1px solid var(--line); border-left: 3px solid var(--pass); border-radius: 8px; padding: 10px 14px; margin: 0 0 16px; overflow-wrap: anywhere; }
.answer h2 { font-size: 16px; margin: 0 0 2px; }
.answer .said { font-size: 18px; font-weight: 600; margin: 4px 0 8px; }
.answer blockquote { margin: 6px 0; padding-left: 10px; border-left: 2px solid var(--line); }
.answer footer { color: var(--muted); font-size: 13px; }
.answer ol { margin: 6px 0; padding-left: 22px; }
.wall { color: var(--warn); border: 1px solid var(--line); border-left: 3px solid var(--warn); border-radius: 8px; padding: 10px 14px; margin: 0 0 16px; overflow-wrap: anywhere; }
video { width: 100%; border-radius: 8px; border: 1px solid var(--line); background: #000; margin-bottom: 16px; position: sticky; top: 0; z-index: 1; max-height: 45vh; }
.signinvideo { margin: 0 0 16px; font-size: 14px; }
.signinvideo video { position: static; margin: 8px 0 0; }
ol.steps { list-style: none; padding: 0; margin: 0; }
.step { border: 1px solid var(--line); border-radius: 8px; margin-bottom: 10px; background: var(--card); }
.head { display: flex; gap: 10px; align-items: center; padding: 10px 12px; flex-wrap: wrap; }
.mark { font-weight: 700; width: 1em; }
.passed .mark { color: var(--pass); } .failed .mark { color: var(--fail); } .blocked .mark, .not_sure .mark { color: var(--warn); } .skipped { opacity: .6; }
.n { color: var(--muted); }
.title { font-weight: 600; flex: 1; min-width: 12em; overflow-wrap: anywhere; }
.state, .time { color: var(--muted); font-size: 13px; }
.body { padding: 0 12px 12px 40px; }
.intent { margin: 0 0 4px; } .check { margin: 0 0 8px; color: var(--muted); font-size: 13px; }
.subs { margin: 0 0 8px; padding-left: 18px; color: var(--muted); font-size: 14px; }
.subs li.err { color: var(--warn); }
.subs li.missed .why { color: var(--muted); }
.subs li.stopped { color: var(--warn); font-weight: 600; }
.note, .same { color: var(--muted); font-size: 13px; margin: 6px 0; }
.why { font-size: 12px; }
.reason { color: var(--warn); margin: 6px 0; }
.failed .reason { color: var(--fail); }
.evidence { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 8px 0; font-size: 14px; }
.evidence dt { font-weight: 600; } .evidence dd { margin: 0; overflow-wrap: anywhere; }
.healed { border-left: 3px solid var(--warn); padding-left: 8px; font-size: 14px; }
.judged { border-left: 3px solid var(--warn); padding-left: 8px; font-size: 14px; }
.judged-badge { font-size: 12px; font-weight: 600; color: var(--warn); border: 1px solid var(--warn); border-radius: 4px; padding: 0 6px; }
.passed.judged-step .mark { color: var(--warn); }
.healed .old { text-decoration: line-through; color: var(--muted); }
.shot { max-width: 100%; border: 1px solid var(--line); border-radius: 6px; margin-top: 6px; }
button.go { font: inherit; font-size: 12px; color: var(--accent); background: none; border: 1px solid var(--line); border-radius: 4px; padding: 0 6px; cursor: pointer; }
button.go.big { font-size: 13px; padding: 2px 8px; }
button.go:hover { border-color: var(--accent); }
.confirm { border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 8px; padding: 10px 14px; margin: 0 0 16px; }
.confirm h2 { font-size: 16px; margin: 0 0 2px; }
.confirm ul { margin: 6px 0 0; padding-left: 18px; }
.confirm li { margin: 2px 0; overflow-wrap: anywhere; font-size: 14px; }
.confirm li.bad b { color: var(--fail); }
.confirm .tag { color: var(--muted); font-size: 12px; margin: 0 4px; }
.check .tag { color: var(--muted); font-size: 12px; margin: 0 4px; }
.confirm .tag.notchecked { color: var(--warn); font-weight: 600; }
.note.rule { border-left: 3px solid var(--warn); padding-left: 8px; }
.friction { border: 1px solid var(--line); border-left: 3px solid var(--warn); border-radius: 8px; padding: 10px 14px; margin: 16px 0; }
.friction h2 { font-size: 16px; margin: 0 0 2px; }
.friction ul { margin: 6px 0 0; padding-left: 18px; }
.friction li { margin: 2px 0; overflow-wrap: anywhere; }
.friction .where { color: var(--muted); font-size: 13px; margin-right: 6px; }
${A11Y_CSS}
</style>
</head>
<body>
<main>
<h1><span class="verdict ${result.verdict}">${VERDICT_WORDS[result.verdict]}</span>${esc(result.goal)}</h1>
${result.typedGoal ? `<p class="meta typed">As you typed it: ${esc(result.typedGoal)}</p>` : ""}
<p class="meta">${esc(host)} · ${meta.map(esc).join(" · ")}</p>
${result.endUrl ? `<p class="meta addresses">Started at <code>${esc(publicUrl(result.url))}</code> · ended at <code>${esc(publicUrl(result.endUrl))}</code></p>` : ""}
${answerSection(result)}${foundSection(result)}
${passesWhenSection(result)}
${confirmSection(result)}
${result.replanned ? `<p class="stopped">${esc(plainWords(result.replanned))}</p>` : ""}
${result.startWarning ? `<p class="stopped">${esc(publicUrl(result.startWarning))}: is this the address you meant?</p>` : ""}
${result.stopped ? `<p class="stopped">Stopped early: ${esc(plainWords(result.stopped))}.</p>` : ""}
${result.botWall ? `<p class="wall"><b>${esc(BLOCKED_BY_WALL)}</b> (${esc(result.botWall)}): the site didn't let the test browser in. Context Machines doesn't get past bot checks: try a site you own, its staging address, or ask the owner to let the tester through.</p>` : ""}
${video ? `<video id="video" src="${esc(result.video)}"${poster ? ` poster="${esc(poster)}"` : ""} controls preload="metadata" playsinline></video>` : ""}
${video && result.videoNote ? `<p class="meta videonote">${esc(result.videoNote)}</p>` : ""}
${video && result.signInVideo ? `<details class="signinvideo"><summary>The sign-in, in its own video (its boxes show dots)</summary><video src="${esc(result.signInVideo)}" controls preload="none" playsinline></video></details>` : ""}
<ol class="steps">
${result.steps.map((s) => stepRow(s, video, fine)).join("\n")}
</ol>
${frictionSection(result)}
${a11ySection(result.accessibility)}
</main>
<script>
document.addEventListener("click", function (e) {
  var b = e.target.closest && e.target.closest("button.go");
  var v = document.getElementById("video");
  if (!b || !v) return;
  v.currentTime = Number(b.getAttribute("data-at")) || 0;
  v.play().catch(function () {});
  v.scrollIntoView({ block: "nearest" });
});
</script>
</body>
</html>
`;
}
