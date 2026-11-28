/**
 * "Re-run only what failed" (a common test-runner option): the saved tests whose
 * most recent run did not pass. Worked out from the run folders already on disk
 * (contextmachines/runs/<slug of the goal>/<stamp>/result.json, and app-run.json beside it when the
 * app ran it): nothing else is kept. A saved test never run is not a failure, so it is left out.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { folderFor, slugOf, type SavedTest } from "../packages/scanner/src/tester/cache.ts";

/** A run's last word on a test: the engine's verdict, or "cancelled" for one the person stopped. */
export type LastWord = "pass" | "flaky" | "fail" | "not_sure" | "blocked" | "cancelled";

export interface LastRun {
  word: LastWord;
  startedAt: string;
  dir: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

/** Whether a last run counts as passed: PASS, or FLAKY (it passed on a retry). Anything else did not pass. */
export const passedWord = (w: LastWord): boolean => w === "pass" || w === "flaky";

/**
 * Whether a test's last run (as the app lists it) did not pass: a run that ended FAIL, NOT SURE or
 * BLOCKED, one that was stopped, or one that couldn't run. No run yet: false (never run is not failed).
 */
export function lastDidntPass(last: { status: string; verdict?: string } | undefined): boolean {
  if (!last) return false;
  if (last.status === "queued" || last.status === "running") return false;
  return !(last.status === "completed" && (last.verdict === "pass" || last.verdict === "flaky"));
}

/**
 * The most recent run of a saved test, from `runsDir` (contextmachines/runs): runs of the same goal,
 * on the test's own site (its folder: the app's name or its host), or on `origin` when the suite moves
 * tests to another address (--url). Undefined when it has never run.
 */
export function lastRunOf(runsDir: string, file: string, saved: Pick<SavedTest, "goal" | "identity">, o: { testsDir?: string; origin?: string } = {}): LastRun | undefined {
  const folder = basename(dirname(file));
  // A test filed straight in tests/ (not in a site's folder) matches by its goal alone.
  const anySite = o.testsDir !== undefined && resolve(dirname(file)) === resolve(o.testsDir);
  const movedTo = o.origin ? safeOrigin(o.origin) : undefined;
  const slugDir = join(runsDir, slugOf(saved.goal));
  let stamps: string[];
  try {
    stamps = readdirSync(slugDir);
  } catch {
    return undefined;
  }
  let best: LastRun | undefined;
  for (const stamp of stamps) {
    if (stamp.startsWith(".") || stamp === "latest") continue;
    const dir = join(slugDir, stamp);
    const st = lstatSync(dir, { throwIfNoEntry: false });
    if (!st || st.isSymbolicLink() || !st.isDirectory()) continue;
    const r = readJson(join(dir, "result.json"));
    if (!isObj(r) || r.goal !== saved.goal || typeof r.url !== "string" || typeof r.verdict !== "string") continue;
    if (!["pass", "fail", "not_sure", "blocked"].includes(r.verdict)) continue;
    let hostOk = anySite;
    try {
      hostOk ||= folderFor(r.url, saved.identity) === folder || (movedTo !== undefined && new URL(r.url).origin === movedTo);
    } catch {
      continue;
    }
    if (!hostOk) continue;
    const meta = readJson(join(dir, "app-run.json"));
    const m = isObj(meta) ? meta : {};
    const stopped = r.stopped === "stopped by you" || m.status === "cancelled";
    const word: LastWord = stopped ? "cancelled" : m.verdict === "flaky" && (r.verdict === "pass" || r.verdict === "fail") ? "flaky" : (r.verdict as LastWord);
    const startedAt = typeof r.startedAt === "string" ? r.startedAt : "";
    const run = { word, startedAt, dir };
    // Newest first by when it started; the same start: the later folder (a retry's "-2").
    if (!best || startedAt > best.startedAt || (startedAt === best.startedAt && stamp > basename(best.dir))) best = run;
  }
  return best;
}

function safeOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * The saved tests whose most recent run did not pass, in the order given. A file that can't be read
 * has no goal to find its runs by, so it is left out (it says "couldn't run" whenever the suite runs).
 */
export function pickLastFailed<T extends { file: string; saved?: Pick<SavedTest, "goal" | "identity"> | undefined }>(tests: readonly T[], runsDir: string, o: { testsDir?: string; origin?: string } = {}): { failed: (T & { last: LastRun })[]; neverRun: number } {
  const failed: (T & { last: LastRun })[] = [];
  let neverRun = 0;
  for (const t of tests) {
    if (!t.saved) continue;
    const last = lastRunOf(runsDir, t.file, t.saved, o);
    if (!last) neverRun++;
    else if (!passedWord(last.word)) failed.push({ ...t, last });
  }
  return { failed, neverRun };
}
