/**
 * The guide for one run: guide.json, guide.md and guide.html (one file, works offline), and img/step-N.png
 * with the highlight drawn in. One photo per action, and actions whose photos look the same share one step.
 * Step words come from fixed templates on each action's role and name ("Click the **Invite** button"),
 * never from an AI, and never with a typed value: a fill says its placeholder ("{email}") or nothing. The
 * top line says "Proven on <date>" only for a PASS that measured something and that the guide shows in full
 * (every action the run did has a step); "Walked on <date>" for a run whose every step was done and measured but whose
 * end page wasn't confirmed against the goal (walkedOf); every other run says where it stopped, or which step is
 * missing. The one AI part, an intro sentence, is passed in and off by default.
 *
 * guideOf and the page writers are pure. writeGuide reads the photos and writes the folder; the painter
 * draws the highlight in a headless page of our own (Playwright, loaded only when it is used).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { ONE_PLACEHOLDER, usesPlaceholder } from "../packages/scanner/src/tester/placeholders.ts";
import { BLOCKED_BY_WALL } from "../packages/scanner/src/tester/botwall.ts";
import { FORM_SEND, irreversiblePress, stepNames } from "../packages/scanner/src/tester/act.ts";
import { guideFactUnread, guideOnlyLooks } from "../packages/scanner/src/tester/run.ts";
import type { ActionRecord, StepResult, SubAction, TestResult, TestVerdict } from "../packages/scanner/src/tester/types.ts";
import { publicUrl } from "./report.ts";
import { plainWords } from "./report-words.ts";
import { passKindOf } from "./result-view.ts";
import { esc } from "./test-report.ts";

export type { ActionRecord };

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GuideStep {
  n: number;
  /** What to do, in Markdown, one sentence: "Click the **Invite** button". */
  says: string;
  /** The photo, relative to the guide's folder ("img/step-2.png"), once drawn. */
  image?: string;
  /** The highlight boxes, in CSS px of the photo: one per action that had one on the photo. */
  boxes: Box[];
  viewport?: { width: number; height: number };
  /** Where the step is done (redacted), and the page's title. */
  url: string;
  title: string;
  /** Why a reader should look twice: no highlight, or no photo. */
  weak?: string;
  /** In the part of the run that wasn't proven. */
  unproven?: true;
  /** The press the run stopped before (D3a): shown, highlighted, never pressed. */
  notPressed?: true;
}

export interface Guide {
  goal: string;
  url: string;
  host: string;
  verdict: TestVerdict;
  proven: boolean;
  /**
   * Not proven, but walked (walkedOf): every step done and its own check measured, only the end page unconfirmed
   * against the goal. A reader looks at the last photo. Never with `proven` or `stoppedBefore`.
   */
  walked?: true;
  /** "Proven on 1 December 2026", "Walked on 1 December 2026: …", or "Not proven: stopped at step 4". */
  status: string;
  /** Why it isn't proven, in plain words. */
  why?: string;
  /** Not proven: the step it stopped at, when one didn't pass. */
  stoppedAt?: number;
  /** When the run that proves it (or not) began. */
  checkedAt: string;
  /**
   * The run stopped before its last press, one that can't be taken back (a send, an invite, a delete): the
   * step that shows it, not pressed. The guide is proven up to that step and no further, and `proven` is false.
   */
  stoppedBefore?: number;
  /** The saved test that re-checks it (relative to the guide's project), when the run saved one. */
  test?: string;
  /** The one optional AI sentence above the steps. */
  intro?: string;
  steps: GuideStep[];
}

/** The run photo each guide step is drawn from, by step number: what writeGuide paints. */
export type GuidePhotos = Map<number, string>;

/** Role names in plain words, for the templates. A role not here is said without one. */
const ROLE_WORDS: Record<string, string> = {
  button: "button",
  link: "link",
  checkbox: "tick box",
  switch: "switch",
  textbox: "box",
  searchbox: "search box",
  combobox: "drop-down box",
  listbox: "list",
  spinbutton: "number box",
  slider: "slider",
  menuitemcheckbox: "tick box",
  treeitem: "item",
  row: "row",
  cell: "cell",
  gridcell: "cell",
};

/** Markdown's own characters, escaped, so a site's name can't turn into a link, a heading or a picture. */
const mdEscape = (s: string) => s.replace(/([\\`*_{}[\]<>()#+!|~])/g, "\\$1");

/** A name as a step says it: on one line, not too long, escaped. */
function named(name: string): string {
  const one = name.replace(/\s+/g, " ").trim();
  return mdEscape(one.length > 80 ? `${one.slice(0, 79)}…` : one);
}

/** An address as a reader sees it: host and path, redacted, with no query. */
export function seenAt(url: string): string {
  const shown = publicUrl(url);
  try {
    const u = new URL(shown);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return shown;
  }
}

/** A key a step may name ("Enter", "Control+A"); anything else is a value and isn't said. */
const KEY = /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/;

/**
 * One action in words, from fixed templates on its kind, role and name. Typed words are never said: a fill
 * says its placeholder when it is one, and nothing otherwise. Undefined for a kind with no template.
 */
export function actionWords(r: ActionRecord): string | undefined {
  const name = r.target?.name.trim() ? named(r.target.name) : "";
  const role = r.target?.role ?? "";
  const it = name ? `**${name}**` : `the ${ROLE_WORDS[role] ?? "control"}`;
  switch (r.kind) {
    case "open": {
      const title = r.title.trim() ? named(r.title) : "";
      return title ? `Go to **${title}** (${mdEscape(seenAt(r.url))})` : `Go to ${mdEscape(seenAt(r.url))}`;
    }
    case "fill": {
      const value = r.value && ONE_PLACEHOLDER.test(r.value) ? r.value : undefined;
      return value ? `Type ${value} in ${it}` : `Fill in ${it}`;
    }
    case "select": {
      const value = r.value && (ONE_PLACEHOLDER.test(r.value) ? r.value : r.value.trim() ? `**${named(r.value)}**` : "");
      return value ? `Choose ${value} in ${it}` : `Choose an option in ${it}`;
    }
    case "press": {
      const key = r.value && KEY.test(r.value) && r.value.length <= 24 ? `**${r.value}**` : "a key";
      return name ? `Press ${key} in ${it}` : `Press ${key}`;
    }
    case "click": {
      if (!name) return `Click ${it}`;
      if (role === "tab") return `Open the ${it} tab`;
      if (role === "radio" || role === "option" || role === "menuitemradio") return `Choose ${it}`;
      if (role === "menuitem") return `Choose ${it} in the menu`;
      if (role === "textbox" || role === "searchbox") return `Click in ${it}`;
      const word = ROLE_WORDS[role];
      return word ? `Click the ${it} ${word}` : `Click ${it}`;
    }
  }
  return undefined;
}

/** Several actions on one photo as one sentence: "Type {email} in **Email**, then choose **Editor** in **Role**". */
const joined = (parts: string[]) => parts.map((p, i) => (i ? p[0]!.toLowerCase() + p.slice(1) : p)).join(", then ");

/** A box as drawn on its photo: kept inside the viewport, or none when it isn't on the photo at all. */
export function onPhoto(box: Box | undefined, viewport: { width: number; height: number }): Box | undefined {
  if (!box || !(box.width > 0 && box.height > 0)) return undefined;
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const right = Math.min(viewport.width, box.x + box.width);
  const bottom = Math.min(viewport.height, box.y + box.height);
  if (right - x < 2 || bottom - y < 2) return undefined;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(right - x), height: Math.round(bottom - y) };
}

const record = (a: SubAction) => a.record;

/** The date a guide was proven, as a reader says it: "1 December 2026". */
export const guideDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** The run's one safety stop, when it is the guide's last press (finalStop). */
export interface FinalStop {
  /** The run's step, and the action in it. */
  step: number;
  action: number;
  /** The control's name, and the deny rule's words for why it can't be taken back. */
  name: string;
  why: string;
}

/**
 * The run stopped before its last press, and only there (D3a): BLOCKED (never by a bot check) at the plan's
 * last step, every step before it passed, and the stop the step's last action and its only one, a click whose
 * control was found (its box read), that the step's own title or intent names, so a stray press met on the way
 * is never it, and with an action done before it (a fill or a click, in that step or an earlier one), so a run
 * whose only action is the refused press proves nothing. Its name reads like a press that can't be taken back
 * (act.ts irreversiblePress: a send, an invite, a delete, a payment, an order), or it was refused as a form's
 * send to someone else's site (act.ts FORM_SEND: "Submit"). Anything else is no such stop.
 * Never for a guide that asks for a fact with no fact read (factUnread): the steps up to a press don't show it.
 */
export function finalStop(result: TestResult): FinalStop | undefined {
  return factUnread(result) ? undefined : stopBeforeLast(result);
}

/** A guide that asks for a fact (run.ts guideFactUnread) whose run read no fact answer. Pure. */
const factUnread = (result: TestResult) => result.answer?.kind !== "fact" && Boolean(guideFactUnread(result.goal));

/** The stop before the last press (finalStop), whatever the goal asks. */
function stopBeforeLast(result: TestResult): FinalStop | undefined {
  if (result.verdict !== "blocked" || result.botWall) return undefined;
  const last = result.steps[result.steps.length - 1];
  if (!last || last.verdict !== "blocked" || result.steps.slice(0, -1).some((s) => s.verdict !== "passed")) return undefined;
  const k = last.actions.length - 1;
  const a = last.actions[k];
  if (!a?.blocked || last.actions.slice(0, k).some((x) => x.blocked)) return undefined;
  const r = a.record;
  if (!r || r.kind !== "click" || !r.target?.name.trim() || !r.box || !stepNames(last, r.target.name)) return undefined;
  const before = [...result.steps.slice(0, -1).flatMap((s) => s.actions), ...last.actions.slice(0, k)];
  if (!before.some((x) => !x.error && !x.blocked && DONE.has(x.record?.kind ?? ""))) return undefined;
  const why = irreversiblePress(r.target.name) ?? (last.reason?.includes(FORM_SEND) ? FORM_SEND : undefined);
  return why ? { step: last.n, action: k, name: r.target.name, why } : undefined;
}

/** What counts as done before a guide's stop: a fill or a click (a choice in a list is a fill). */
const DONE = new Set(["fill", "select", "click"]);

/**
 * Walked: the run did every planned step and each one's own check held, measured by the browser, and only the check of
 * the end page against the goal fell short, as the engine says (TestResult.endUnconfirmed, set only where that check
 * lowers it). Never with a step that failed, was blocked, refused a press, or was passed or doubted by an AI judge;
 * never at a bot wall, for a run that stopped, for a goal judge's "fails", for a fact goal with no fact read, or for a
 * goal that changes something (guideOnlyLooks); and never with no step that checked anything. Pure.
 */
export function walkedOf(result: TestResult): boolean {
  if (!result.endUnconfirmed || result.botWall || result.stopped || result.code || factUnread(result) || result.goalJudge?.verdict === "fails") return false;
  // A goal that changes something is never walked: its steps may hold by address on a form that never saved.
  if (!guideOnlyLooks(result.goal)) return false;
  if (result.verdict === "pass" ? result.passKind !== "reached" : result.verdict !== "not_sure") return false;
  const steps = result.steps;
  const last = steps.length - 1;
  if (last < 0) return false;
  // Every step passed; the last is NOT SURE only on a NOT SURE run (the end's check lowered it).
  if (steps.some((s, k) => s.verdict !== "passed" && !(k === last && s.verdict === "not_sure" && result.verdict === "not_sure"))) return false;
  if (steps.some((s) => s.judged || s.check.kind === "judged" || s.blockedGroup || s.actions.some((a) => a.blocked))) return false;
  return steps.some((s) => s.check.kind !== "none");
}

/** "Walked on 1 December 2026: …": the top line of a walked guide. */
export const walkedStatus = (iso: string) => `Walked on ${guideDate(iso)}: every step done and checked; the end page wasn't independently confirmed`;

/** The line under a walked guide's status: what a reader does. */
export const WALKED_LOOK = "Look at the last step's photo: it shows where the guide ends, which wasn't checked against what the guide is for.";

/** The first action the run did that the guide can't show, at the step it would have been. */
interface Gap {
  at: number;
  /** "has no record", or "has no words". */
  what: string;
  why: string;
}

/**
 * Proven or not, and where it stopped. Proven only on a PASS whose checks measured something and whose
 * guide shows every action the run did: a run that only reached a page, or whose checks proved little, is
 * not proven, nor a guide with no steps or with an action left out, and neither is any other verdict.
 */
function statusOf(result: TestResult, firstOf: Map<number, number>, count: number, gap: Gap | undefined, stop?: { at: number; name: string; why: string }): Pick<Guide, "proven" | "walked" | "status" | "why" | "stoppedAt"> {
  // A fact goal with no fact read is never proven up to a stop, whatever the stop: only the fact proves it.
  if (factUnread(result) && stopBeforeLast(result)) return { proven: false, status: "Not proven: the guide asks for a fact, and no answer to it was read", why: "the run stopped before its last press, and no fact was read on the way" };
  if (stop) {
    if (gap) return { proven: false, status: `Not proven: step ${gap.at} ${gap.what}`, why: gap.why };
    const up = stop.at > 1 ? `Proven up to step ${stop.at} on ${guideDate(result.startedAt)}` : `Step 1 found on ${guideDate(result.startedAt)}`;
    return { proven: false, status: `${up}: step ${stop.at} not pressed`, why: `it stopped before pressing ${one(stop.name)}, as ${stop.why.replace(/^it /, "that ")}, which can't be taken back` };
  }
  const kind = passKindOf(result);
  const reachOnly = kind === "reached" || kind === "weak";
  if (result.verdict === "pass" && !reachOnly) {
    if (gap) return { proven: false, status: `Not proven: step ${gap.at} ${gap.what}`, why: gap.why };
    if (!count) return { proven: false, status: "Not proven: the run recorded no steps", why: "the run passed, but recorded nothing a guide can show" };
    return { proven: true, status: `Proven on ${guideDate(result.startedAt)}${kind === "judged" ? " (its last check judged by AI, not measured)" : ""}` };
  }
  // Walked: every step done and measured, the end alone unconfirmed, and the guide shows every action the run did.
  if (walkedOf(result) && !gap && count) return { proven: false, walked: true, status: walkedStatus(result.startedAt), why: plainWords(result.endUnconfirmed!) };
  const stuck = result.steps.find((s) => s.verdict !== "passed");
  const why = result.botWall
    ? BLOCKED_BY_WALL
    : stuck?.reason
    ? plainWords(stuck.reason)
    : result.stopped
    ? plainWords(result.stopped)
    : result.verdict === "pass"
    ? plainWords(result.reached ?? result.passNote ?? "the run's checks measured little")
    : result.goalJudge?.verdict === "fails"
    ? plainWords(result.goalJudge.reason)
    : undefined;
  if (!stuck) return { proven: false, status: "Not proven: every step ran, but the end wasn't proven", ...(why ? { why } : {}) };
  const at = firstOf.get(stuck.n) ?? count + 1;
  return { proven: false, status: `Not proven: stopped at step ${at}`, stoppedAt: at, ...(why ? { why } : {}) };
}

/** A name on one line, short, for a sentence. */
const one = (name: string) => {
  const s = name.replace(/\s+/g, " ").trim();
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
};

export interface GuideOptions {
  /** Two run photos look the same to a person (by file name in the run's folder). Default: never. */
  same?: (a: string, b: string) => boolean;
  /** Masks words before they are written (personal data). Default: as they are. */
  scrub?: (words: string) => string;
  /** The saved test that re-checks it, as the guide names it (Guide.test). */
  test?: string;
}

/**
 * The guide from a run's result: one step per action that was done (tries that didn't work are left out),
 * consecutive actions whose photos look the same merged into one step with each one's box. An action that
 * was done but has no record, or no template for its kind, has no step, and the guide isn't proven. Pure.
 */
export function guideOf(result: TestResult, o: GuideOptions = {}): { guide: Guide; photos: GuidePhotos } {
  const scrub = o.scrub ?? ((s: string) => s);
  const steps: (GuideStep & { parts: string[]; shot?: string; runStep: number })[] = [];
  const firstOf = new Map<number, number>();
  const stop = finalStop(result);
  // Stopped before its last press (D3a): the steps up to it are proven, that press is shown not pressed.
  const stuckAt = stop ? undefined : result.steps.find((s: StepResult) => s.verdict !== "passed")?.n;
  let gap: Gap | undefined;
  let stopAt: number | undefined;
  for (const step of result.steps) {
    for (const [k, action] of step.actions.entries()) {
      if (stop && step.n === stop.step && k === stop.action && action.record) {
        const r = action.record;
        const box = r.box ? onPhoto(r.box, r.viewport) : undefined;
        stopAt = steps.length + 1;
        if (!firstOf.has(step.n)) firstOf.set(step.n, stopAt);
        steps.push({
          n: stopAt,
          says: "",
          parts: [`Press **${named(stop.name)}** (not pressed)`],
          boxes: box ? [box] : [],
          viewport: r.viewport,
          url: seenAt(r.url),
          title: r.title,
          notPressed: true,
          ...(!r.shot ? { weak: "no photo of this step" } : !box ? { weak: "no highlight, as its place on the page wasn't read" } : {}),
          ...(r.shot ? { shot: r.shot } : {}),
          runStep: step.n,
        });
        continue;
      }
      if (action.error || action.blocked) continue;
      const r = record(action);
      if (!r) {
        gap ??= { at: steps.length + 1, what: "has no record", why: "the run didn't record one of its actions, so the guide can't show it" };
        continue;
      }
      const words = actionWords(r);
      if (!words) {
        gap ??= { at: steps.length + 1, what: "has no words", why: "the run did an action the guide can't put in words, so it can't show it" };
        continue;
      }
      const box = r.box ? onPhoto(r.box, r.viewport) : undefined;
      // A box is drawn only for a control; "open" has nothing to point at, and isn't weak for it.
      const missing = r.kind === "open" ? undefined : !r.shot ? "no photo of this step" : !box ? "no highlight, as its place on the page wasn't read" : undefined;
      const last = steps[steps.length - 1];
      if (last && !last.notPressed && r.shot && last.shot && last.runStep === step.n && o.same?.(last.shot, r.shot)) {
        last.parts.push(words);
        if (box) last.boxes.push(box);
        if (missing && !last.weak) last.weak = missing;
        continue;
      }
      const n = steps.length + 1;
      if (!firstOf.has(step.n)) firstOf.set(step.n, n);
      steps.push({
        n,
        says: "",
        parts: [words],
        boxes: box ? [box] : [],
        viewport: r.viewport,
        url: seenAt(r.url),
        title: r.title,
        ...(missing ? { weak: missing } : {}),
        ...(r.shot ? { shot: r.shot } : {}),
        runStep: step.n,
      });
    }
  }
  const status = statusOf(result, firstOf, steps.length, gap, stop && stopAt !== undefined ? { at: stopAt, name: stop.name, why: stop.why } : undefined);
  // The steps from where it stopped are marked not proven; a walked guide's none, as each was done and checked.
  const unprovenFrom = status.walked ? undefined : stuckAt;
  const photos: GuidePhotos = new Map();
  const out: GuideStep[] = steps.map(({ parts, shot, runStep, ...s }) => {
    if (shot) photos.set(s.n, shot);
    return { ...s, says: scrub(joined(parts)), title: scrub(s.title), url: scrub(s.url), ...(unprovenFrom !== undefined && runStep >= unprovenFrom ? { unproven: true as const } : {}) };
  });
  const url = publicUrl(result.url);
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // Not an address: shown as it is.
  }
  return {
    guide: { goal: scrub(result.goal), url, host, verdict: result.verdict, ...status, ...(status.why ? { why: scrub(status.why) } : {}), checkedAt: result.startedAt, ...(stopAt !== undefined && !gap ? { stoppedBefore: stopAt } : {}), ...(o.test ? { test: o.test } : {}), steps: out },
    photos,
  };
}

/** Markdown in a step's words (only **bold** and escapes) as HTML, escaped. */
export function inlineHtml(md: string): string {
  let html = "";
  let bold = false;
  for (let i = 0; i < md.length; i++) {
    const ch = md[i]!;
    if (ch === "\\" && i + 1 < md.length) html += esc(md[++i]);
    else if (ch === "*" && md[i + 1] === "*") {
      html += bold ? "</b>" : "<b>";
      bold = !bold;
      i++;
    } else html += esc(ch);
  }
  return bold ? `${html}</b>` : html;
}

/** The note under the steps when the guide asks the reader for their own values. */
const VALUES_NOTE = "Words in braces, like {email}, stand for your own values: the guide never shows what was typed.";

export function guideMarkdown(g: Guide): string {
  const lines = [`# ${mdEscape(g.goal)}`, "", `**${g.status}** · ${mdEscape(g.host)}`];
  if (g.why) lines.push("", `${g.proven ? "" : "Why: "}${mdEscape(g.why)}`);
  if (g.walked) lines.push("", WALKED_LOOK);
  if (g.intro) lines.push("", mdEscape(g.intro));
  lines.push("");
  for (const s of g.steps) {
    lines.push(`${s.n}. ${s.says}.${s.unproven ? " _(not proven)_" : ""}`);
    if (s.notPressed) lines.push("", "   _The guide stopped here: this press can't be taken back, so it wasn't made._");
    if (s.weak) lines.push("", `   _Note: ${s.weak}._`);
    if (s.image) lines.push("", `   ![Step ${s.n}](${s.image})`);
    lines.push("");
  }
  if (g.steps.some((s) => usesPlaceholder(s.says))) lines.push(VALUES_NOTE, "");
  return lines.join("\n");
}

/**
 * guide.html: the same guide as one page in the run report's look. `images` maps a step's image path to the
 * data it is shown from ("data:image/png;base64,…"), so the file works on its own; without it, img/ beside it.
 */
export function guideHtml(g: Guide, images: Record<string, string> = {}): string {
  const steps = g.steps.map((s) => {
    const src = s.image ? (images[s.image] ?? s.image) : undefined;
    return `<li class="step${s.unproven ? " unproven" : ""}${s.notPressed ? " stop" : ""}">
  <div class="head"><span class="n">${s.n}</span><span class="title">${inlineHtml(s.says)}.</span>${s.unproven ? '<span class="state">not proven</span>' : ""}</div>
  <div class="body">${s.notPressed ? '<p class="note">The guide stopped here: this press can\'t be taken back, so it wasn\'t made.</p>' : ""}${s.weak ? `<p class="note">Note: ${esc(s.weak)}.</p>` : ""}${src ? `<img class="shot" alt="Step ${s.n}: ${esc(s.title)}" src="${esc(src)}">` : ""}</div>
</li>`;
  });
  const values = g.steps.some((s) => usesPlaceholder(s.says)) ? `<p class="note">${esc(VALUES_NOTE)}</p>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(g.goal)}</title>
<style>
:root { --bg: #ffffff; --fg: #17181c; --muted: #5d6270; --line: #e3e5ea; --card: #f6f7f9; --pass: #16794a; --walk: #2f6690; --warn: #a15c00; --mark: #ff5a1f; }
@media (prefers-color-scheme: dark) { :root { --bg: #111317; --fg: #e8e9ec; --muted: #9aa0ac; --line: #2a2d34; --card: #181b20; --pass: #4cc38a; --walk: #6fa8d6; --warn: #f0a640; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 980px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 22px; margin: 0 0 8px; overflow-wrap: anywhere; }
.status { display: inline-block; font-weight: 700; padding: 2px 10px; border-radius: 6px; color: #fff; margin-right: 8px; }
.status.proven { background: var(--pass); } .status.walked { background: var(--walk); } .status.unproven { background: var(--warn); }
.meta { color: var(--muted); margin: 0 0 16px; }
.why { color: var(--warn); margin: 0 0 16px; overflow-wrap: anywhere; }
.look { margin: 0 0 16px; }
.intro { margin: 0 0 16px; }
ol.steps { list-style: none; padding: 0; margin: 0; }
.step { border: 1px solid var(--line); border-radius: 8px; margin-bottom: 10px; background: var(--card); }
.step.unproven { opacity: .7; }
.step.stop { border-color: var(--mark); }
.head { display: flex; gap: 10px; align-items: baseline; padding: 10px 12px; flex-wrap: wrap; }
.n { font-weight: 700; color: var(--mark); min-width: 1.2em; }
.title { flex: 1; min-width: 12em; overflow-wrap: anywhere; }
.state { color: var(--warn); font-size: 13px; }
.body { padding: 0 12px 12px 40px; }
.body:empty { display: none; }
.note { color: var(--muted); font-size: 13px; margin: 6px 0; }
.shot { max-width: 100%; border: 1px solid var(--line); border-radius: 6px; margin-top: 6px; display: block; }
</style>
</head>
<body>
<main>
<h1>${esc(g.goal)}</h1>
<p class="meta"><span class="status ${g.proven || g.stoppedBefore ? "proven" : g.walked ? "walked" : "unproven"}">${esc(g.status)}</span>${esc(g.host)}</p>
${g.why ? `<p class="why">Why: ${esc(g.why)}</p>` : ""}
${g.walked ? `<p class="look">${esc(WALKED_LOOK)}</p>` : ""}
${g.intro ? `<p class="intro">${esc(g.intro)}</p>` : ""}
<ol class="steps">
${steps.join("\n")}
</ol>
${values}
</main>
</body>
</html>
`;
}

/** Draws on photos and compares them, in a headless page of our own: no new dependency. */
export interface Painter {
  /** The photo as a PNG at the viewport's size, with each box drawn on it; with no boxes, the photo as it is. */
  draw(photo: Buffer, type: string, viewport: { width: number; height: number }, boxes: Box[]): Promise<Buffer>;
  /** Two photos look the same to a person (a blinking caret or a JPEG's noise aside). */
  alike(a: Buffer, b: Buffer, type: string): Promise<boolean>;
  close(): Promise<void>;
}

const dataUrl = (bytes: Buffer, type: string) => `data:${type};base64,${bytes.toString("base64")}`;
const typeOf = (file: string) => (/\.png$/i.test(extname(file)) ? "image/png" : "image/jpeg");

/** The highlight: a rounded orange frame a little outside the box, numbered when a photo has more than one. */
function highlights(boxes: Box[]): string {
  return boxes
    .map((b, i) => {
      const frame = `<div style="position:absolute;left:${b.x - 4}px;top:${b.y - 4}px;width:${b.width + 8}px;height:${b.height + 8}px;border:3px solid #ff5a1f;border-radius:6px;box-shadow:0 0 0 2px rgba(255,255,255,.85)"></div>`;
      const badge = boxes.length > 1 ? `<div style="position:absolute;left:${Math.max(0, b.x - 14)}px;top:${Math.max(0, b.y - 14)}px;width:20px;height:20px;border-radius:10px;background:#ff5a1f;color:#fff;font:bold 12px/20px system-ui,sans-serif;text-align:center">${i + 1}</div>` : "";
      return frame + badge;
    })
    .join("");
}

/** The painter in a headless Chromium page, opened once and reused for every photo. */
export async function headlessPainter(): Promise<Painter> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  return {
    async draw(photo, type, viewport, boxes) {
      await page.setViewportSize(viewport);
      await page.setContent(`<body style="margin:0;position:relative"><img style="display:block;width:${viewport.width}px" src="${dataUrl(photo, type)}">${highlights(boxes)}</body>`);
      await page.waitForFunction(() => document.images[0]?.complete === true);
      return page.screenshot({ type: "png", clip: { x: 0, y: 0, ...viewport } });
    },
    async alike(a, b, type) {
      if (a.equals(b)) return true;
      // Both drawn at a quarter of their size, then the pixels that changed clearly: a caret or a JPEG's noise
      // changes none or a couple; a ticked box, a typed word or a highlight changes many.
      return page.evaluate(
        async ([x, y]) => {
          const pixels = async (src: string) => {
            const img = new Image();
            img.src = src;
            await img.decode();
            const c = document.createElement("canvas");
            c.width = Math.max(1, Math.round(img.naturalWidth / 4));
            c.height = Math.max(1, Math.round(img.naturalHeight / 4));
            const g = c.getContext("2d")!;
            g.drawImage(img, 0, 0, c.width, c.height);
            return { data: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
          };
          const [p, q] = [await pixels(x!), await pixels(y!)];
          if (p.w !== q.w || p.h !== q.h) return false;
          let changed = 0;
          for (let i = 0; i < p.data.length; i += 4) if (Math.abs(p.data[i]! - q.data[i]!) + Math.abs(p.data[i + 1]! - q.data[i + 1]!) + Math.abs(p.data[i + 2]! - q.data[i + 2]!) > 48) changed++;
          return changed <= 2;
        },
        [dataUrl(a, type), dataUrl(b, type)],
      );
    },
    async close() {
      await browser.close().catch(() => {});
    },
  };
}

export interface WriteGuideOptions extends Omit<GuideOptions, "same"> {
  /** Draws the highlights; by default a headless page opened for this guide and closed after. */
  painter?: Painter;
  /** The one AI sentence above the steps. Off unless given; a failure leaves it out. */
  intro?: (facts: { goal: string; steps: string[] }) => Promise<string | undefined>;
}

/** An intro as written: its first sentence, on one line, not too long. */
export function oneSentence(text: string): string | undefined {
  const line = text.replace(/\s+/g, " ").trim();
  const first = /^.+?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  return first ? (first.length > 240 ? `${first.slice(0, 239)}…` : first) : undefined;
}

/**
 * Writes the guide for the run in `runDir` into `outDir`: guide.json, guide.md, guide.html and img/step-N.png.
 * A photo that can't be read or drawn is left out and its step marked weak; nothing else is guessed.
 */
export async function writeGuide(result: TestResult, runDir: string, outDir: string, o: WriteGuideOptions = {}): Promise<Guide> {
  const painter = o.painter ?? (await headlessPainter());
  try {
    const read = (file: string) => {
      try {
        return readFileSync(join(runDir, file));
      } catch {
        return undefined;
      }
    };
    // Which consecutive photos look the same, asked once per pair before the guide is laid out.
    const shots = result.steps.flatMap((s) => s.actions.map(record).filter((r) => r?.shot).map((r) => r!.shot!));
    const same = new Set<string>();
    for (let i = 1; i < shots.length; i++) {
      const [a, b] = [read(shots[i - 1]!), read(shots[i]!)];
      if (a && b && (await painter.alike(a, b, typeOf(shots[i]!)).catch(() => false))) same.add(`${shots[i - 1]}\n${shots[i]}`);
    }
    const { guide, photos } = guideOf(result, { ...(o.scrub ? { scrub: o.scrub } : {}), ...(o.test ? { test: o.test } : {}), same: (a, b) => same.has(`${a}\n${b}`) });
    rmSync(join(outDir, "img"), { recursive: true, force: true });
    mkdirSync(join(outDir, "img"), { recursive: true });
    const images: Record<string, string> = {};
    for (const step of guide.steps) {
      const shot = photos.get(step.n);
      const bytes = shot ? read(shot) : undefined;
      const png = bytes && step.viewport ? await painter.draw(bytes, typeOf(shot!), step.viewport, step.boxes).catch(() => undefined) : undefined;
      if (!png) {
        if (shot) step.weak = "no photo of this step";
        continue;
      }
      step.image = `img/step-${step.n}.png`;
      writeFileSync(join(outDir, step.image), png);
      images[step.image] = dataUrl(png, "image/png");
    }
    if (o.intro) {
      const said = await o.intro({ goal: guide.goal, steps: guide.steps.map((s) => s.says) }).catch(() => undefined);
      const intro = said ? oneSentence(o.scrub ? o.scrub(said) : said) : undefined;
      if (intro) guide.intro = intro;
    }
    writeFileSync(join(outDir, "guide.json"), `${JSON.stringify(guide, null, 2)}\n`);
    writeFileSync(join(outDir, "guide.md"), guideMarkdown(guide));
    writeFileSync(join(outDir, "guide.html"), guideHtml(guide, images));
    return guide;
  } finally {
    if (!o.painter) await painter.close();
  }
}
