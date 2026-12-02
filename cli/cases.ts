/**
 * `npx contextmachines test --cases <file.json>`: a benchmark. Each case (a start address, a one-sentence
 * goal and the answer a careful person gives, PASS or FAIL) runs as `test "<goal>" --url <url>` would,
 * in its own process and browser, N at a time; at the end, a scorecard: how many it got right, and
 * above all how many it passed that should have failed (a wrong PASS), the one number that must stay 0.
 *
 * The case file is cli/bench/public-sites/cases.json's format: a JSON array of
 * {n, url, goal, expect: "PASS" | "FAIL", set?, truth?}.
 *
 * Exit: 0 when every case was right; 1 when any wasn't; 2 when any was a wrong PASS (CI gates on it).
 * A case's runs are never saved as passing tests unless --save is given, so a benchmark doesn't fill tests/.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path, { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { colors, colorWanted, columnsOf, cut, duration, safe, type Colors } from "./term.ts";

export interface Case {
  n: number;
  url: string;
  goal: string;
  expect: "PASS" | "FAIL";
  set?: string;
  truth?: string;
}

/** What a case's run came to, as said on the line and in the scorecard. */
export type Got = "PASS" | "FAIL" | "NOT SURE" | "BLOCKED" | "ERROR" | "DOWN" | "NOT RUN";
/** How it scores: right, or which kind of miss. */
export type Outcome = "right" | "wrong_pass" | "wrong_fail" | "not_sure" | "blocked" | "error" | "down" | "not_run";

/** One case's run, as the runner hands it back. */
export interface CaseRun {
  /** The test's verdict; absent when the run couldn't happen. */
  verdict?: "pass" | "fail" | "not_sure" | "blocked";
  /** Why it couldn't run (or a blocked run's reason). */
  error?: string;
  /** The site didn't answer (down, not found, timed out): counted apart from other errors. */
  down?: boolean;
  /** The run's command said the way it was asked was wrong (exit 2): the rest aren't started. */
  usage?: boolean;
  report?: string;
  video?: string;
  result?: string;
}

export interface CaseEntry {
  case: Case;
  got: Got;
  outcome: Outcome;
  ms: number;
  report?: string;
  video?: string;
  result?: string;
  error?: string;
}

export interface Tally {
  total: number;
  right: number;
  rightPct: number;
  wrongPass: number;
  wrongFail: number;
  notSure: number;
  blocked: number;
  errors: number;
  down: number;
  notRun: number;
}

export interface Scorecard extends Tally {
  ok: boolean;
  exit: number;
  file: string;
  medianMs: number;
  totalMs: number;
  /** Per set, when the cases have sets. */
  sets?: Record<string, Tally>;
  cases: CaseEntry[];
  files?: { json: string; html: string };
}

/** Exit codes of a --cases run. */
export const CASES_EXIT = { right: 0, miss: 1, wrongPass: 2 } as const;

// ---------------------------------------------------------------------------------------------
// The case file.

/** The cases in a file, checked: a list of the problems found instead, when there are any. */
export function parseCases(text: string): { cases: Case[] } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { error: `isn't JSON: ${(error instanceof Error ? error.message : String(error)).split("\n")[0]}` };
  }
  if (!Array.isArray(raw)) return { error: "must be a JSON array of cases, each {n, url, goal, expect}" };
  if (!raw.length) return { error: "has no cases" };
  const cases: Case[] = [];
  const seen = new Set<number>();
  for (const [i, item] of raw.entries()) {
    const at = `case ${i + 1}`;
    if (!item || typeof item !== "object") return { error: `${at} isn't an object` };
    const o = item as Record<string, unknown>;
    if (!Number.isInteger(o.n) || (o.n as number) < 1) return { error: `${at}: "n" must be a whole number, 1 or more` };
    const n = o.n as number;
    if (seen.has(n)) return { error: `case ${n} is in the file twice` };
    seen.add(n);
    if (typeof o.url !== "string" || !/^https?:\/\/\S+$/i.test(o.url.trim())) return { error: `case ${n}: "url" must be an http(s) address` };
    if (typeof o.goal !== "string" || !o.goal.trim()) return { error: `case ${n}: "goal" must be a sentence` };
    if (o.expect !== "PASS" && o.expect !== "FAIL") return { error: `case ${n}: "expect" must be "PASS" or "FAIL"` };
    if (o.set !== undefined && (typeof o.set !== "string" || !o.set.trim())) return { error: `case ${n}: "set" must be a name` };
    cases.push({ n, url: o.url.trim(), goal: o.goal.trim(), expect: o.expect, ...(typeof o.set === "string" ? { set: o.set.trim() } : {}), ...(typeof o.truth === "string" ? { truth: o.truth } : {}) });
  }
  return { cases };
}

/** "1,5,9" or "2-4,7": the case numbers asked for. */
export function parseOnly(words: string): number[] | undefined {
  const out: number[] = [];
  for (const part of words.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return undefined;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (to < from || to - from > 10_000) return undefined;
    for (let k = from; k <= to; k++) if (!out.includes(k)) out.push(k);
  }
  return out.length ? out : undefined;
}

/** The cases to run: those of a set, then those numbered. A name or number that isn't there is said. */
export function pickCases(cases: Case[], o: { set?: string; only?: number[] }): { cases: Case[] } | { error: string } {
  let picked = cases;
  if (o.set !== undefined) {
    const sets = [...new Set(cases.map((c) => c.set).filter((s): s is string => Boolean(s)))];
    if (!sets.includes(o.set)) return { error: sets.length ? `there's no set "${o.set}" in the file: it has ${sets.join(", ")}` : `there's no set "${o.set}": the file's cases have no "set"` };
    picked = picked.filter((c) => c.set === o.set);
  }
  if (o.only) {
    const missing = o.only.filter((n) => !picked.some((c) => c.n === n));
    if (missing.length) return { error: `no case ${missing.join(", ")}${o.set !== undefined ? ` in set "${o.set}"` : " in the file"}` };
    picked = picked.filter((c) => o.only!.includes(c.n));
  }
  return { cases: picked };
}

// ---------------------------------------------------------------------------------------------
// Scoring.

/** A run's verdict against what the case expects. */
export function scoreRun(c: Case, run: CaseRun): { got: Got; outcome: Outcome } {
  if (!run.verdict) return run.down ? { got: "DOWN", outcome: "down" } : { got: "ERROR", outcome: "error" };
  if (run.verdict === "not_sure") return { got: "NOT SURE", outcome: "not_sure" };
  if (run.verdict === "blocked") return { got: "BLOCKED", outcome: "blocked" };
  const got = run.verdict === "pass" ? "PASS" : "FAIL";
  if (got === c.expect) return { got, outcome: "right" };
  return { got, outcome: got === "PASS" ? "wrong_pass" : "wrong_fail" };
}

export function tally(entries: readonly CaseEntry[]): Tally {
  const count = (o: Outcome) => entries.filter((e) => e.outcome === o).length;
  const right = count("right");
  return {
    total: entries.length,
    right,
    rightPct: entries.length ? Math.round((right / entries.length) * 1000) / 10 : 0,
    wrongPass: count("wrong_pass"),
    wrongFail: count("wrong_fail"),
    notSure: count("not_sure"),
    blocked: count("blocked"),
    errors: count("error"),
    down: count("down"),
    notRun: count("not_run"),
  };
}

export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

/** 2 when any case was a wrong PASS, 1 when any other wasn't right, 0 when all were. */
export function casesExit(t: Pick<Tally, "total" | "right" | "wrongPass">): number {
  if (t.wrongPass) return CASES_EXIT.wrongPass;
  return t.right === t.total ? CASES_EXIT.right : CASES_EXIT.miss;
}

export function scorecard(file: string, entries: CaseEntry[], totalMs: number): Scorecard {
  const sorted = [...entries].sort((a, b) => a.case.n - b.case.n);
  const t = tally(sorted);
  const names = [...new Set(sorted.map((e) => e.case.set).filter((s): s is string => Boolean(s)))];
  const sets = names.length ? Object.fromEntries(names.map((s) => [s, tally(sorted.filter((e) => e.case.set === s))])) : undefined;
  const exit = casesExit(t);
  const ran = sorted.filter((e) => e.outcome !== "not_run");
  return { ok: exit === 0, exit, file, ...t, medianMs: median(ran.map((e) => e.ms)), totalMs, ...(sets ? { sets } : {}), cases: sorted };
}

// ---------------------------------------------------------------------------------------------
// Running them, N at a time.

/**
 * The site a case runs on, for spacing: its host without "www.", lower case. A local address (localhost,
 * 127.0.0.1, ::1, a .localhost or .test name) gives "": the machine's own server limits no one, so its cases
 * aren't spaced.
 */
export function caseHost(url: string): string {
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (h === "localhost" || h === "::1" || /^127\./.test(h) || /\.(localhost|test)$/.test(h)) return "";
    return h.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** How long a host rests after one of its cases ends before the next case on it starts, by default. */
export const HOST_REST_MS = 5_000;

/** How many cases may run on one host at once, by default: one, so a site that limits visits never sees two. */
export const HOST_AT_ONCE = 1;

/**
 * The next case to start, in the file's order: the first not yet started whose host has fewer than `atOnce`
 * cases running and has rested `restMs` since one of its cases last started or ended (`touchedAt`). Its
 * index, or -1 when every case left must wait. Pure.
 */
export function nextCase(cases: readonly Case[], started: ReadonlySet<number>, busy: ReadonlyMap<string, number>, touchedAt: ReadonlyMap<string, number>, now: number, restMs: number, atOnce = HOST_AT_ONCE): number {
  for (let k = 0; k < cases.length; k++) {
    if (started.has(k)) continue;
    const h = caseHost(cases[k]!.url);
    if (!h) return k;
    if ((busy.get(h) ?? 0) >= Math.max(1, atOnce)) continue;
    if (now - (touchedAt.get(h) ?? -Infinity) < restMs) continue;
    return k;
  }
  return -1;
}

/**
 * Runs each case through `runOne`, at most `parallel` at once, in the file's order as far as hosts allow;
 * `onDone` as each ends. At most `hostAtOnce` cases on one host run at once (by default one: two never do),
 * and a host rests `hostRestMs` after a case of its own starts or ends: a site that limits visits would
 * otherwise refuse the next, which measures the benchmark's own scheduling, not the tester.
 */
export async function runCases(cases: readonly Case[], o: { parallel: number; runOne: (c: Case) => Promise<CaseRun>; onDone?: (e: CaseEntry) => void; stopped?: () => boolean; hostRestMs?: number; hostAtOnce?: number }): Promise<CaseEntry[]> {
  const entries: CaseEntry[] = [];
  const started = new Set<number>();
  const busy = new Map<string, number>();
  /** When a case on each host last started or ended. */
  const endedAt = new Map<string, number>();
  const restMs = Math.max(0, o.hostRestMs ?? HOST_REST_MS);
  let halt = false;
  /** Wakes the workers waiting for a host to come free. */
  let wake: (() => void)[] = [];
  const nudge = () => {
    const w = wake;
    wake = [];
    for (const f of w) f();
  };
  const worker = async () => {
    while (started.size < cases.length) {
      if (halt || o.stopped?.()) {
        for (let k = 0; k < cases.length; k++) {
          if (started.has(k)) continue;
          started.add(k);
          entries.push({ case: cases[k]!, got: "NOT RUN", outcome: "not_run", ms: 0 });
        }
        nudge();
        break;
      }
      const k = nextCase(cases, started, busy, endedAt, Date.now(), restMs, o.hostAtOnce ?? HOST_AT_ONCE);
      if (k < 0) {
        // Every case left is on a host in use or resting: wait for one to end, or for the rest to pass.
        const restLeft = Math.max(0, ...[...endedAt.values()].map((t) => t + restMs - Date.now()));
        await new Promise<void>((r) => {
          const t = setTimeout(r, Math.min(Math.max(restLeft, 50), 1000));
          wake.push(() => {
            clearTimeout(t);
            r();
          });
        });
        continue;
      }
      started.add(k);
      const c = cases[k]!;
      const h = caseHost(c.url);
      busy.set(h, (busy.get(h) ?? 0) + 1);
      if (h) endedAt.set(h, Date.now());
      const begun = Date.now();
      let run: CaseRun;
      try {
        run = await o.runOne(c);
      } catch (error) {
        run = { error: error instanceof Error ? error.message : String(error) };
      }
      busy.set(h, (busy.get(h) ?? 1) - 1);
      if (h) endedAt.set(h, Date.now());
      if (run.usage) halt = true;
      const { got, outcome } = scoreRun(c, run);
      const entry: CaseEntry = { case: c, got, outcome, ms: Date.now() - begun, ...(run.report ? { report: run.report } : {}), ...(run.video ? { video: run.video } : {}), ...(run.result ? { result: run.result } : {}), ...(run.error ? { error: run.error } : {}) };
      entries.push(entry);
      o.onDone?.(entry);
      nudge();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.parallel, cases.length)) }, worker));
  return entries;
}

/** Words of a couldn't-run that mean the site itself didn't answer (see the engine's openError). */
const SITE_DOWN = /nothing is answering at|didn't load in the test browser|wasn't found: check the address|didn't answer in time|there's no network connection|certificate isn't valid|couldn't be opened|it answered 5\d\d/;

/** The child's --json answer, as a case's run. */
export function runFromJson(stdout: string, code: number | null, stderr: string, cwd: string): CaseRun {
  let j: Record<string, unknown> | undefined;
  const text = stdout.trim();
  try {
    j = JSON.parse(text.slice(Math.max(0, text.indexOf("{"))));
  } catch {
    // no answer: said from stderr below
  }
  const lastLine = stderr.split("\n").map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean).pop();
  const error = typeof j?.error === "string" ? j.error : undefined;
  if (code === 2) return { usage: true, error: error ?? lastLine ?? "the test command was asked wrongly" };
  const verdict = j?.verdict;
  const files = (j?.files ?? {}) as Record<string, string>;
  const abs = (p?: string) => (p ? (isAbsolute(p) ? p : resolve(cwd, p)) : undefined);
  if (verdict === "pass" || verdict === "fail" || verdict === "not_sure" || verdict === "blocked") {
    const reason = typeof j?.stopped === "string" ? j.stopped : error;
    return { verdict, ...(reason && verdict === "blocked" ? { error: reason } : {}), ...(abs(files.report) ? { report: abs(files.report)! } : {}), ...(abs(files.video) ? { video: abs(files.video)! } : {}), ...(abs(files.result) ? { result: abs(files.result)! } : {}) };
  }
  const said = error ?? lastLine ?? (code === null ? "the run was stopped" : `the run ended with exit ${code}`);
  return { error: said, ...(SITE_DOWN.test(said) ? { down: true } : {}) };
}

/** Runs one case as its own `contextmachines test "<goal>" --url <url> --json`: its own process and browser. */
export function childRunner(o: { entry: string; out: string; pass: string[]; save: boolean; cwd?: string; env?: NodeJS.ProcessEnv }): (c: Case) => Promise<CaseRun> {
  const cwd = o.cwd ?? process.cwd();
  return (c) =>
    new Promise((done) => {
      const { CONTEXTMACHINES_NO_SAVE: _drop, ...env } = o.env ?? process.env;
      const child = spawn(process.execPath, [...process.execArgv.filter((a) => !a.startsWith("--test")), o.entry, "test", c.goal, "--url", c.url, "--json", "--out", o.out, ...o.pass], {
        cwd,
        env: { ...env, ...(o.save ? {} : { CONTEXTMACHINES_NO_SAVE: "1" }) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => {
        stderr += d;
        if (stderr.length > 64_000) stderr = stderr.slice(-32_000);
      });
      child.on("error", (error) => done({ error: error.message }));
      child.on("close", (code) => done(runFromJson(stdout, code, stderr, cwd)));
    });
}

// ---------------------------------------------------------------------------------------------
// What's said.

const host = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const secs = (ms: number) => `${Math.round(ms / 1000)}s`;

const GOT_WORDS: Record<Outcome, (e: CaseEntry) => string> = {
  right: (e) => `right  ${e.got}`,
  wrong_pass: () => "WRONG PASS",
  wrong_fail: () => "WRONG FAIL",
  not_sure: () => "NOT SURE",
  blocked: () => "BLOCKED",
  error: () => "COULDN'T RUN",
  down: () => "SITE DIDN'T ANSWER",
  not_run: () => "NOT RUN",
};

/** "✓ 12  right  PASS  (expected PASS)  31s  demoqa.com · Choose Green…": one finished case. */
export function caseLine(e: CaseEntry, c: Colors, width = 100): string {
  const mark = e.outcome === "right" ? c.green("✓") : e.outcome === "wrong_pass" || e.outcome === "wrong_fail" ? c.red("✗") : c.yellow("·");
  const said = GOT_WORDS[e.outcome](e);
  const head = `${String(e.case.n).padStart(3)}  ${said}  (expected ${e.case.expect})  ${secs(e.ms)}`;
  const painted = e.outcome === "wrong_pass" ? c.enabled ? c.bold(c.red(head)) : head : e.outcome === "wrong_fail" ? c.red(head) : e.outcome === "right" ? head : c.yellow(head);
  const rest = `${host(e.case.url)} · ${safe(e.case.goal, 300)}`;
  const room = Math.max(48, width - head.length - 6);
  return `${mark} ${painted}  ${c.dim(cut(rest, room))}`;
}

/** The scorecard, as said at the end. */
export function scorecardLines(card: Scorecard, c: Colors, shown: (p: string) => string): string[] {
  const lines: string[] = [""];
  lines.push(`  ${c.bold("Scorecard")}  ${c.dim(card.file)}`);
  lines.push(`  ${c.bold(`${card.right}/${card.total} right`)} (${card.rightPct}%)`);
  const wp = `${card.wrongPass} wrong PASS${card.wrongPass === 1 ? "" : "es"}`;
  lines.push(`  ${card.wrongPass ? c.enabled ? c.badge("inverse", ` ${wp.toUpperCase()} `) : `!! ${wp.toUpperCase()} !!` : c.green(wp)}${card.wrongPass ? `  ${c.red("a FAIL the tester passed: the number that must stay 0")}` : ""}`);
  const parts = [`${card.wrongFail} wrong fail${card.wrongFail === 1 ? "" : "s"}`, `${card.notSure} not sure`, `${card.blocked} blocked`, `${card.errors} couldn't run`, `${card.down} site didn't answer`, ...(card.notRun ? [`${card.notRun} not run`] : [])];
  lines.push(`  ${parts.join(" · ")}`);
  lines.push(`  ${c.dim(`median ${secs(card.medianMs)} a case · ${duration(card.totalMs)} in all`)}`);
  if (card.sets) {
    lines.push("", `  ${c.bold("By set")}`);
    const w = Math.max(...Object.keys(card.sets).map((s) => s.length));
    for (const [name, t] of Object.entries(card.sets)) lines.push(`  ${safe(name, 60).padEnd(w)}  ${t.right}/${t.total} right (${t.rightPct}%)${t.wrongPass ? c.red(` · ${t.wrongPass} wrong PASS`) : ""}${t.wrongFail ? ` · ${t.wrongFail} wrong fail` : ""}${t.notSure ? ` · ${t.notSure} not sure` : ""}${t.blocked ? ` · ${t.blocked} blocked` : ""}${t.errors + t.down ? ` · ${t.errors + t.down} couldn't run` : ""}`);
  }
  const misses = card.cases.filter((e) => e.outcome !== "right");
  if (misses.length) {
    lines.push("", `  ${c.bold("Misses")}`);
    // Wrong passes first: they're what to look at.
    const order: Outcome[] = ["wrong_pass", "wrong_fail", "not_sure", "blocked", "error", "down", "not_run"];
    for (const e of [...misses].sort((a, b) => order.indexOf(a.outcome) - order.indexOf(b.outcome) || a.case.n - b.case.n)) {
      lines.push(`  ${caseLine(e, c)}`);
      if (e.report) lines.push(`        ${c.dim("report")} ${shown(e.report)}`);
      else if (e.error) lines.push(`        ${c.dim(safe(e.error, 300))}`);
    }
  }
  return lines;
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** A link to a run's file from the scorecard's folder: relative where it's inside, a file: address otherwise. */
export const hrefFrom = (dir: string, p: string, P: typeof path = path) => {
  const near = P.relative(dir, p);
  if (near && near !== ".." && !near.startsWith(`..${P.sep}`) && !P.isAbsolute(near)) return near.split(P.sep).map(encodeURIComponent).join("/");
  // file:///D:/runs/x/report.html on Windows (the drive is no host), file:///r/x/report.html elsewhere.
  return pathToFileURL(P.resolve(p), { windows: P === path.win32 }).href;
};

/** scorecard.html: plain and readable, the counts then a row per case with links to its report and video. */
export function scorecardHtml(card: Scorecard, dir: string): string {
  const row = (e: CaseEntry) => {
    const tone = e.outcome === "right" ? "right" : e.outcome === "wrong_pass" ? "wrongpass" : e.outcome === "wrong_fail" ? "wrong" : "unsure";
    const links = [e.report ? `<a href="${esc(hrefFrom(dir, e.report))}">report</a>` : "", e.video ? `<a href="${esc(hrefFrom(dir, e.video))}">video</a>` : ""].filter(Boolean).join(" · ");
    return `<tr class="${tone}"><td>${e.case.n}</td><td>${esc(e.case.set ?? "")}</td><td><span class="host">${esc(host(e.case.url))}</span><br>${esc(e.case.goal)}${e.error ? `<div class="err">${esc(e.error)}</div>` : ""}</td><td>${esc(e.case.expect)}</td><td><b>${esc(e.got)}</b></td><td>${esc(e.outcome.replace("_", " "))}</td><td>${secs(e.ms)}</td><td>${links || "&ndash;"}</td></tr>`;
  };
  const sets = card.sets ? `<h2>By set</h2><table><tr><th>Set</th><th>Right</th><th>Wrong PASS</th><th>Wrong fail</th><th>Not sure</th><th>Blocked</th><th>Couldn't run</th></tr>${Object.entries(card.sets).map(([s, t]) => `<tr><td>${esc(s)}</td><td>${t.right}/${t.total} (${t.rightPct}%)</td><td>${t.wrongPass}</td><td>${t.wrongFail}</td><td>${t.notSure}</td><td>${t.blocked}</td><td>${t.errors + t.down}</td></tr>`).join("")}</table>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scorecard</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1a1a1a;--dim:#666;--line:#ddd;--ok:#1a7f37;--bad:#c62828;--warn:#9a6700}
@media (prefers-color-scheme:dark){:root{--bg:#161616;--fg:#e8e8e8;--dim:#999;--line:#333;--ok:#4ac26b;--bad:#ff6b6b;--warn:#d4a72c}}
body{background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:1100px;padding:24px 16px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}.dim,.host{color:var(--dim)}
.big{font-size:20px;font-weight:600}.wp{font-size:18px;font-weight:700;padding:6px 10px;border-radius:6px;display:inline-block;margin:8px 0}
.wp.bad{background:var(--bad);color:#fff}.wp.good{color:var(--ok)}
table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
tr.right td:nth-child(5){color:var(--ok)}tr.wrong td:nth-child(5){color:var(--bad)}tr.unsure td:nth-child(5){color:var(--warn)}
tr.wrongpass{background:color-mix(in srgb,var(--bad) 14%,transparent)}tr.wrongpass td:nth-child(5){color:var(--bad)}
.err{color:var(--dim);font-size:13px}.wrap{overflow-x:auto}
</style></head><body>
<h1>Scorecard</h1>
<div class="dim">${esc(card.file)}</div>
<p class="big">${card.right}/${card.total} right (${card.rightPct}%)</p>
<div class="wp ${card.wrongPass ? "bad" : "good"}">${card.wrongPass} wrong PASS${card.wrongPass === 1 ? "" : "es"}</div>
<p>${card.wrongFail} wrong fail${card.wrongFail === 1 ? "" : "s"} · ${card.notSure} not sure · ${card.blocked} blocked · ${card.errors} couldn't run · ${card.down} site didn't answer${card.notRun ? ` · ${card.notRun} not run` : ""}<br><span class="dim">median ${secs(card.medianMs)} a case · ${esc(duration(card.totalMs))} in all · exit ${card.exit}</span></p>
${sets}
<h2>Cases</h2>
<div class="wrap"><table><tr><th>#</th><th>Set</th><th>Goal</th><th>Expected</th><th>Got</th><th>Score</th><th>Time</th><th>Run</th></tr>
${card.cases.map(row).join("\n")}
</table></div>
</body></html>
`;
}

// ---------------------------------------------------------------------------------------------
// The command.

export interface CasesOptions {
  file: string;
  out: string;
  parallel: number;
  /** How many cases may run on one host at once (default HOST_AT_ONCE). */
  hostAtOnce?: number;
  set?: string;
  only?: number[];
  save: boolean;
  json: boolean;
  /** The test flags each case's run gets (--ai, --model, --minutes…). */
  pass: string[];
  usage: (said: string, fix?: string) => number;
  /** The command's script, run again for each case (default: the one running now). */
  entry?: string;
  /** Instead of a child process per case (the tests). */
  runOne?: (c: Case) => Promise<CaseRun>;
  shown?: (p: string) => string;
}

export async function runCasesCommand(o: CasesOptions): Promise<number> {
  const out = o.json ? process.stderr : process.stdout;
  const c = colors(colorWanted(out));
  const shown = o.shown ?? ((p: string) => p);
  let text: string;
  try {
    text = readFileSync(o.file, "utf8");
  } catch {
    return o.usage(`Can't read the case file ${o.file}.`, "npx contextmachines test --cases my-cases.json");
  }
  const parsed = parseCases(text);
  if ("error" in parsed) return o.usage(`The case file ${o.file} ${parsed.error}.`);
  const picked = pickCases(parsed.cases, { ...(o.set !== undefined ? { set: o.set } : {}), ...(o.only ? { only: o.only } : {}) });
  if ("error" in picked) return o.usage(`--cases: ${picked.error}.`);
  const cases = picked.cases;
  try {
    mkdirSync(o.out, { recursive: true });
  } catch {
    return o.usage(`Can't write to ${o.out}.`);
  }
  const runOne = o.runOne ?? childRunner({ entry: o.entry ?? process.argv[1]!, out: o.out, pass: o.pass, save: o.save });
  const width = columnsOf(out);
  out.write(`${c.bold("Cases")} ${cases.length} from ${shown(o.file)} · ${Math.min(o.parallel, cases.length)} at a time${o.save ? " · passes saved as tests (--save)" : " · nothing saved as a test"}\n\n`);
  let stopped = false;
  const stop = () => {
    stopped = true;
    out.write(`${c.yellow("!")} Stopping: the cases running now finish (or stop with their own Ctrl-C); the rest aren't started.\n`);
  };
  process.on("SIGINT", stop);
  const begun = Date.now();
  let usageSaid: string | undefined;
  let entries: CaseEntry[];
  try {
    entries = await runCases(cases, {
      parallel: o.parallel,
      ...(o.hostAtOnce ? { hostAtOnce: o.hostAtOnce } : {}),
      runOne: async (k) => {
        const run = await runOne(k);
        if (run.usage && !usageSaid) usageSaid = run.error;
        return run;
      },
      onDone: (e) => out.write(`${caseLine(e, c, width)}\n`),
      stopped: () => stopped,
    });
  } finally {
    process.off("SIGINT", stop);
  }
  if (usageSaid) return o.usage(`A case's run was asked wrongly, so the rest weren't started: ${usageSaid}`);
  const card = scorecard(shown(o.file), entries, Date.now() - begun);
  const json = join(o.out, "scorecard.json");
  const html = join(o.out, "scorecard.html");
  card.files = { json, html };
  writeFileSync(json, `${JSON.stringify(card, null, 2)}\n`);
  writeFileSync(html, scorecardHtml(card, o.out));
  for (const line of scorecardLines(card, c, shown)) out.write(`${line}\n`);
  out.write(`\n  ${c.dim("Scorecard")} ${shown(json)}\n  ${c.dim("Page     ")} ${shown(html)}\n  ${c.dim(`exit ${card.exit}: ${card.exit === 2 ? "a wrong PASS" : card.exit === 1 ? "a case wasn't right" : "every case right"}`)}\n\n`);
  if (o.json) process.stdout.write(`${JSON.stringify(card, null, 2)}\n`);
  return stopped ? 130 : card.exit;
}
