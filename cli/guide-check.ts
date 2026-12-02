/**
 * `npx contextmachines guide check [<guide>|--all]`: each guide's saved test replayed as `test` replays it, with
 * no AI (--ai lets an AI find a control that has gone, as test does), and the guide written again from that run
 * beside it. Then, per guide, one line:
 *   - still works: every step ran as the guide says it and was proven again. Its photos and its "Proven on"
 *     line are refreshed; nothing else changes. A guide proven up to a last press it stopped before is checked
 *     to that same press, and keeps its "proven up to" words.
 *   - still walks: a walked guide (every step done and checked, its end page not confirmed) walked again the same way.
 *     Its photos and its "Walked on" line are refreshed, as a guide that still works has, since its last photo is what
 *     a reader judges its end by.
 *     A walked guide proven again with the same steps still works, and the guide is updated to proven.
 *   - changed: the route was proven again, but not as the guide says it (a step healed, renamed, added or taken
 *     away). The redraft goes to <guide>/draft/ with changes.md (the steps, old and new), for a person to take
 *     with `guide accept`. The guide itself is never overwritten. A proven guide that only walks now is changed
 *     too ("the end is no longer confirmed"), its redraft in draft/.
 *   - broken at step N: the route no longer works there. The guide is left as it is.
 *   - not proven: a guide that was never proven is never said to still work.
 *   - couldn't check: no saved test, the run couldn't start or finish, it needed a sign-in it didn't have, or it ended at a
 *     bot wall, a block page or a deploy's protection; why, as the run said it. Never broken, never still works.
 * Each guide's saved test is its own, in its folder (<guide>/test.json): never a person's test under tests/.
 * The last check is kept in <guide>/check.json, for list_guides. A check that writes no redraft takes away an older one,
 * so `guide accept` only ever takes the last check's.
 *
 * --url <address> checks each guide on that address instead of its own (a preview or a deploy), its path kept, as
 * `test --url` runs saved tests there: nothing is healed or saved, and the guide keeps its own address.
 *
 * `guide accept <guide>` puts the redraft (and the test it healed) in place of the guide: "guide updated".
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readSaved, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import type { TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";
import { guideName, guideVerdict, lastCheckOf, listGuides, scrubGuide, type LastCheck } from "./guide-command.ts";
import { finalStop, guideDate, walkedOf, writeGuide, type Guide, type GuideStep, type Painter } from "./guide-writer.ts";
import { redact, startUrl } from "./report.ts";
import { colors, colorWanted, safe, type Colors } from "./term.ts";
import { defaultOut } from "./where.ts";

export const CHECK_USAGE = "guide check <guide>|--all [options]";
export const ACCEPT_USAGE = "guide accept <guide>";
export const CHECK_OPTIONS: [string, string][] = [
  ["--all", "check every guide"],
  ["--url <address>", "check them on this address instead of their own (a preview or a deploy), each guide's path kept; nothing is healed or saved"],
  ["--dir <dir>", "where tests, runs and guides are (default: ./contextmachines inside a project, else ~/.contextmachines)"],
  ["--ai <which>", "let an AI find a control that has gone, as test does (default: none, so a check costs nothing)"],
  ["--model <id>", "the model to ask, with --ai"],
  ["--headed", "show the browser while it runs"],
  ["--json", "print each guide's verdict and paths as JSON on stdout"],
];
export const CHECK_EXIT = { works: 0, broken: 1, usage: 2, couldNot: 3, changed: 4 } as const;
export const CHECK_EXIT_MEANINGS: [number, string][] = [
  [0, "check: every guide still works, or still walks (accept: the guide was updated)"],
  [1, "check: a guide is broken, or was never proven"],
  [2, "something typed wrong, or accept found no draft"],
  [3, "check: a guide couldn't be checked: no saved test, no browser, a sign-in it didn't have, a bot wall, block page or deploy protection, or the site didn't load"],
  [4, "check: a guide changed, or its end is no longer confirmed, and its redraft waits for `guide accept`"],
];

export type CheckVerdict = "still works" | "still walks" | "changed" | "broken" | "not proven" | "couldn't check";

/** One guide's check, for the terminal, --json, check.json and the MCP server. */
export interface CheckDone {
  /** The guide's folder name, as `guide check` and `guide accept` take it. */
  guide: string;
  host: string;
  title: string;
  verdict: CheckVerdict;
  /** "still works", "still works up to step 4", "still walks", "broken at step 2", "changed". */
  says: string;
  /** How far the guide goes after the check (guide-command.ts guideVerdict): "proven", "walked", "not proven"… */
  level?: string;
  /** Broken (or not proven) at this step. */
  at?: number;
  /** Why, in plain words, already masked. */
  why?: string;
  exit: number;
  checkedAt: string;
  dir: string;
  html: string;
  md: string;
  /** The redraft's folder, and the steps old and new ("- 2. …", "+ 2. …"). */
  draft?: string;
  diff?: string[];
  report?: string;
}

/** Proven to its end, or up to a last press it stopped before, or walked, or not proven. */
const levelOf = (g: Pick<Guide, "proven" | "stoppedBefore" | "walked">) => (g.proven ? "proven" : g.stoppedBefore ? `up to ${g.stoppedBefore}` : g.walked ? "walked" : undefined);

/** The words a guide's steps say, in order: what a reader follows. */
const stepWords = (g: Pick<Guide, "steps">) => g.steps.map((s) => `${s.says}${s.notPressed ? " (stop)" : ""}`);

/**
 * The verdict, from the guide as it was and as it was written again from the check's run. "still works" only
 * when the run proved it to the same point (to the end, or up to the same last press) with the same words and
 * no step healed, or proved in full a walked guide's same steps; never for a guide that was never proven. "still
 * walks" for a walked guide walked again the same way. Proven again otherwise, or a proven guide now only walked:
 * changed. Pure.
 */
export function checkOf(was: Guide, now: Guide, healed: boolean): Pick<CheckDone, "verdict" | "says" | "at" | "exit"> {
  const before = levelOf(was);
  const after = levelOf(now);
  const at = now.stoppedAt;
  if (!before) {
    if (after) return { verdict: "changed", says: after === "walked" ? "changed: now walked" : "changed: now proven", exit: CHECK_EXIT.changed };
    return { verdict: "not proven", says: at ? `not proven: stopped at step ${at}` : "not proven", ...(at ? { at } : {}), exit: CHECK_EXIT.broken };
  }
  const same = stepWords(was).join("\n") === stepWords(now).join("\n");
  if (same && !healed && after === before) return after === "walked" ? { verdict: "still walks", says: "still walks", exit: CHECK_EXIT.works } : { verdict: "still works", says: was.stoppedBefore ? `still works up to step ${was.stoppedBefore}` : "still works", exit: CHECK_EXIT.works };
  // A walked guide whose same steps are proven now: it works, and the guide is updated to proven.
  if (same && !healed && before === "walked" && after === "proven") return { verdict: "still works", says: "still works", exit: CHECK_EXIT.works };
  if (after === "walked" && before !== "walked") return { verdict: "changed", says: "changed: the end is no longer confirmed", exit: CHECK_EXIT.changed };
  if (after) return { verdict: "changed", says: "changed", exit: CHECK_EXIT.changed };
  return { verdict: "broken", says: at ? `broken at step ${at}` : "broken", ...(at ? { at } : {}), exit: CHECK_EXIT.broken };
}

/** The steps old and new where they differ: "- 2. Click the **Show members** button", "+ 2. Click the **View members** button". */
export function stepDiff(was: GuideStep[], now: GuideStep[]): string[] {
  const a = was.map((s) => s.says);
  const b = now.map((s) => s.says);
  // The longest run of steps both say, in order; the rest is what changed.
  const len: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i]![j] = a[i] === b[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (j < b.length && (i === a.length || len[i]![j + 1]! > len[i + 1]![j]!)) out.push(`+ ${now[j]!.n}. ${b[j++]}`);
    else out.push(`- ${was[i]!.n}. ${a[i++]}`);
  }
  return out;
}

/** changes.md: what the redraft changes, and how to take it. */
export function changesMarkdown(was: Guide, now: Guide, slug: string, diff: string[]): string {
  const lines = [`# Changes to "${was.goal}"`, "", `Checked on ${guideDate(now.checkedAt)}: ${now.status}.`, ""];
  if (diff.length) lines.push("```diff", ...diff, "```", "");
  else lines.push("The steps say the same; the route was found again a new way, and the photos are new.", "");
  lines.push(`Take it: \`npx contextmachines guide accept ${slug}\``, "");
  return lines.join("\n");
}

/**
 * The guide's saved test: its own, in its folder (<guide>/test.json); else, for an older guide whose test was saved
 * under tests/, by its path as written (from the project's folder); or none.
 */
export function testOf(g: Pick<Guide, "test">, root: string, dir: string): string | undefined {
  if (existsSync(join(dir, "test.json"))) return join(dir, "test.json");
  if (!g.test) return undefined;
  for (const p of [resolve(g.test), resolve(dirname(root), g.test), resolve(root, g.test)]) if (existsSync(p)) return p;
  return undefined;
}

/** The guide's files a redraft puts in place. */
const GUIDE_FILES = ["guide.json", "guide.md", "guide.html", "img"];

/** Moves a written guide's files from one folder into another, over what is there. */
export function moveGuide(from: string, to: string): void {
  for (const name of GUIDE_FILES) {
    if (!existsSync(join(from, name))) continue;
    rmSync(join(to, name), { recursive: true, force: true });
    renameSync(join(from, name), join(to, name));
  }
}

/**
 * A run on another address (--url) as if it ran on the guide's own: every address on the run's origin put back on
 * the guide's, so its words and photos' places read as the guide's. Pure.
 */
export function backHome(result: TestResult, home: string): TestResult {
  const from = new URL(result.url).origin;
  const to = new URL(home).origin;
  if (from === to) return result;
  const move = (url: string) => {
    try {
      const u = new URL(url);
      return u.origin === from ? new URL(`${u.pathname}${u.search}${u.hash}`, to).href : url;
    } catch {
      return url;
    }
  };
  return { ...result, url: move(result.url), steps: result.steps.map((s) => ({ ...s, actions: s.actions.map((a) => (a.record ? { ...a, record: { ...a.record, url: move(a.record.url) } } : a)) })) };
}

/**
 * A run that ended at a wall (a bot check, a block page) or stopped for a sign-in or a deploy's protection it didn't
 * have (the engine's code): the check couldn't be made, never the route broken, and never still works. Its reason,
 * as the run said it; none when the run wasn't stopped that way.
 */
export function stoppedOutside(result: TestResult): string | undefined {
  const walled = Boolean(result.botWall) || result.steps.some((s) => s.blockedGroup === "bot_wall");
  if (!walled && !(result.verdict === "blocked" && (Boolean(result.code) || result.steps.some((s) => s.blockedGroup === "credentials")))) return undefined;
  const at = result.steps.find((s) => s.verdict === "blocked" && s.blockedGroup) ?? result.steps.find((s) => s.verdict === "blocked");
  return at?.reason ?? (result.botWall ? `a bot check stood in front of the site (${result.botWall})` : "it needed a sign-in it didn't have");
}

const writeLast = (dir: string, last: LastCheck) => writeFileSync(join(dir, "check.json"), `${JSON.stringify(last, null, 2)}\n`);

export interface GuideCheckHooks {
  help(): string;
  /** Runs the saved test as test does (test-command.ts runTestCommand); a test gives its own. */
  runTest?: typeof import("./test-command.ts").runTestCommand;
  /** Draws the highlights; by default a headless page of our own. */
  painter?: Painter;
  /** A brain in place of an AI's, for a heal (tests). */
  brain?: TesterBrain;
}

/** Checks one guide: its saved test replayed (on `origin`, with --url), the guide written again beside it, and the verdict. */
async function checkOne(dir: string, root: string, pass: string[], hooks: GuideCheckHooks, origin?: string): Promise<CheckDone> {
  const was = JSON.parse(readFileSync(join(dir, "guide.json"), "utf8")) as Guide;
  const slug = basename(dir);
  const base = { guide: slug, host: was.host, title: was.goal, dir, html: join(dir, "guide.html"), md: join(dir, "guide.md") };
  const test = testOf(was, root, dir);
  const done = (d: Omit<CheckDone, keyof typeof base | "checkedAt"> & { checkedAt?: string }): CheckDone => {
    const c: CheckDone = { ...base, checkedAt: new Date().toISOString(), ...d };
    // No redraft from this check: an older one is stale, and accept must never take it.
    if (!c.draft) rmSync(join(dir, "draft"), { recursive: true, force: true });
    writeLast(dir, { verdict: c.verdict, says: c.says, checkedAt: c.checkedAt, ...(c.draft ? { draft: true as const } : {}) });
    return c;
  };
  if (!test) {
    const why = was.test ? "its saved test isn't there any more: write the guide again" : "it has no saved test to check it with: write the guide again";
    return levelOf(was) ? done({ verdict: "couldn't check", says: "couldn't check", why, exit: CHECK_EXIT.couldNot }) : done({ verdict: "not proven", says: "not proven", why, exit: CHECK_EXIT.broken });
  }
  let signedOut = true;
  let savedUrl = was.url;
  try {
    const saved = readSaved(test);
    signedOut = !saved.as;
    savedUrl = saved.url;
  } catch (error) {
    return done({ verdict: "couldn't check", says: "couldn't check", why: `its saved test can't be read: ${error instanceof Error ? error.message : String(error)}`, exit: CHECK_EXIT.couldNot });
  }
  // The run writes its guide here first; it becomes the guide (still works), its draft (changed), or nothing.
  const stage = join(dir, ".check");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  const { runTestCommand, onOrigin } = await import("./test-command.ts");
  const runTest = hooks.runTest ?? runTestCommand;
  const got: { done?: CheckDone; why?: string } = {};
  const at = origin ? ["--url", onOrigin(savedUrl, origin)] : [];
  try {
    const code = await runTest([test, "--out", root, ...at, ...(signedOut ? ["--signed-out"] : []), ...pass], {
      help: hooks.help,
      guide: {
        working: `Checking "${safe(was.goal, 80)}"…`,
        named: guideName,
        // A heal is saved beside the redraft, never over the guide's test, until a person accepts it.
        saveTo: join(stage, "test.json"),
        ...(hooks.brain ? { brain: hooks.brain } : {}),
        // Stopped before its last press again, after a heal: that test is kept beside the redraft, as a pass's is.
        keepsStop: (result) => Boolean(finalStop(result)),
        // Walked again after a heal: that test is kept beside the redraft, every step of it.
        keepsWalk: walkedOf,
        couldNot: (why) => (got.why ??= why),
        done: async ({ result, runDir, files }) => {
          const now = await writeGuide({ ...backHome(result, was.url), goal: was.goal }, runDir, stage, { scrub: scrubGuide, ...(was.test ? { test: was.test } : {}), ...(hooks.painter ? { painter: hooks.painter } : {}), ...(was.intro ? { intro: async () => was.intro } : {}) });
          // Healed, or planned again from its goal (a stale saved test, with an AI): a person reads it before it is the guide.
          const healed = result.steps.some((s) => s.healed) || Boolean(result.replanned);
          const v = { ...checkOf(was, now, healed), level: guideVerdict(now).word };
          const report = files.report ? { report: files.report } : {};
          const why = now.why && v.verdict !== "still works" ? { why: now.why } : {};
          // A wall, a block page, a deploy's protection or a sign-in it didn't have: couldn't check, whatever else it says.
          const outside = stoppedOutside(result);
          if (outside) {
            got.done = done({ verdict: "couldn't check", says: "couldn't check", why: safe(scrubGuide(redact(outside)), 400), exit: CHECK_EXIT.couldNot, ...report, checkedAt: now.checkedAt });
            return CHECK_EXIT.couldNot;
          }
          // Still works, or still walks: the photos and the date are refreshed, so a walked guide's last photo (all it
          // asks the reader to judge its end by) is the page this check found, never an older one.
          if (v.verdict === "still works" || v.verdict === "still walks") {
            moveGuide(stage, dir);
            got.done = done({ ...v, ...report, checkedAt: now.checkedAt });
          } else if (v.verdict === "changed") {
            const diff = stepDiff(was.steps, now.steps);
            writeFileSync(join(stage, "changes.md"), changesMarkdown(was, now, slug, diff));
            const draft = join(dir, "draft");
            rmSync(draft, { recursive: true, force: true });
            renameSync(stage, draft);
            got.done = done({ ...v, ...why, ...report, draft, diff, checkedAt: now.checkedAt });
          } else got.done = done({ ...v, ...why, ...report, checkedAt: now.checkedAt });
          return v.exit;
        },
      },
    });
    // Why, as the run said it (a sign-in it didn't have, no saved session, no browser), masked as a guide's words are.
    const said = got.why ? safe(scrubGuide(redact(got.why)).replace(/^Couldn't run the test: /, ""), 400) : undefined;
    const why = code === CHECK_EXIT.usage ? `its saved test couldn't be run as it is${said ? `: ${said}` : ""}` : said ? `it couldn't run: ${said}` : "it couldn't run: no browser, or the site didn't load";
    return got.done ?? done({ verdict: "couldn't check", says: "couldn't check", why, exit: CHECK_EXIT.couldNot });
  } catch (error) {
    // The check couldn't finish: an older redraft is taken away and check.json says so, so accept never takes a stale one.
    return got.done ?? done({ verdict: "couldn't check", says: "couldn't check", why: `the check couldn't finish: ${safe(scrubGuide(redact(error instanceof Error ? error.message : String(error))), 400)}`, exit: CHECK_EXIT.couldNot });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** The exit for several checks: broken first, then couldn't check, then changed, else 0. */
export function checkExit(all: Pick<CheckDone, "exit">[]): number {
  for (const e of [CHECK_EXIT.broken, CHECK_EXIT.couldNot, CHECK_EXIT.changed]) if (all.some((c) => c.exit === e)) return e;
  return CHECK_EXIT.works;
}

/** One guide's line: "✓ How to invite a teammate · still works". */
export function checkLine(d: CheckDone, o: { c: Colors; shown: (p: string) => string }): string {
  const { c } = o;
  const mark = d.verdict === "still works" ? c.green("✓") : d.verdict === "still walks" ? c.cyan("☑") : d.verdict === "changed" ? c.yellow("~") : d.verdict === "couldn't check" ? c.yellow("!") : c.red("×");
  const tail = d.draft ? `: redraft in ${o.shown(d.draft)}, take it with npx contextmachines guide accept ${d.guide}` : d.why ? `: ${d.why}` : "";
  return `${mark} ${safe(d.title, 120)} ${c.dim("·")} ${safe(`${d.says}${tail}`, 600)}`;
}

/** A check as --json (and the MCP server) gives it: verdicts and paths, the words already masked. */
export function checkJson(all: CheckDone[], shown: (p: string) => string = (p) => p): Record<string, unknown> {
  const exit = checkExit(all);
  const count = (v: CheckVerdict) => all.filter((d) => d.verdict === v).length;
  return {
    ok: exit === 0,
    exit,
    summary: { checked: all.length, works: count("still works"), walks: count("still walks"), changed: count("changed"), broken: count("broken"), notProven: count("not proven"), couldNot: count("couldn't check") },
    guides: all.map((d) => ({
      guide: d.guide, host: d.host, title: d.title, verdict: d.verdict, says: d.says, ...(d.level ? { level: d.level } : {}), ...(d.at ? { at: d.at } : {}), ...(d.why ? { why: d.why } : {}), exit: d.exit, checkedAt: d.checkedAt,
      ...(d.diff?.length ? { diff: d.diff } : {}),
      files: { dir: shown(d.dir), html: shown(d.html), md: shown(d.md), ...(d.draft ? { draft: shown(d.draft) } : {}), ...(d.report ? { report: shown(d.report) } : {}) },
    })),
  };
}

/** The guides a name picks: its folder name, or <host>/<name>; every one for --all. */
export function guidesNamed(root: string, name: string | undefined): string[] {
  const all = listGuides(root).map((e) => e.dir);
  if (name === undefined) return all;
  const clean = name.replace(/[\\/]+$/, "");
  return all.filter((d) => basename(d) === clean || `${basename(dirname(d))}/${basename(d)}` === clean || resolve(clean) === d);
}

/** `guide check …` and `guide accept …`: the first word picks. Returns the exit code. */
export async function runGuideCheck(argv: string[], hooks: GuideCheckHooks): Promise<number> {
  const [which, ...rest] = argv;
  const json = rest.includes("--json");
  const out = json ? process.stderr : process.stdout;
  const c = colors(colorWanted(out));
  const ec = colors(colorWanted(process.stderr));
  const usage = (said: string, fix?: string): number => {
    process.stderr.write(`${ec.red("×")} ${safe(said, 2000)} ${ec.dim("(add --help for usage)")}\n${fix ? `  ${ec.dim("Try:")} ${ec.cyan(fix)}\n` : ""}`);
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, exit: CHECK_EXIT.usage, error: said })}\n`);
    return CHECK_EXIT.usage;
  };
  let values: Record<string, string | boolean | (string | boolean)[] | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: which === "accept"
        ? { dir: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } }
        : { all: { type: "boolean" }, dir: { type: "string" }, url: { type: "string" }, ai: { type: "string" }, model: { type: "string" }, headed: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
    }));
  } catch (error) {
    return usage((error instanceof Error ? error.message : String(error)).split("\n")[0]!.replace(/\. To specify a positional.*$/, ""));
  }
  if (values.help) {
    process.stdout.write(hooks.help());
    return CHECK_EXIT.works;
  }
  const root = typeof values.dir === "string" ? resolve(values.dir) : defaultOut();
  const { shown } = await import("./test-command.ts");
  const [name, extra] = positionals;
  if (extra) return usage(`Name one guide, by its folder's name (got "${safe(positionals.join(" "), 80)}").`);

  if (which === "accept") {
    if (!name) return usage("Name the guide to accept, by its folder's name.", "npx contextmachines guide accept invite-a-teammate");
    const dirs = guidesNamed(root, name);
    if (dirs.length !== 1) return usage(dirs.length ? `"${safe(name, 80)}" names ${dirs.length} guides: add its host, like ${basename(dirname(dirs[0]!))}/${name}.` : `There's no guide "${safe(name, 80)}" in ${shown(join(root, "guides"))}.`);
    const dir = dirs[0]!;
    const draft = join(dir, "draft");
    if (!existsSync(join(draft, "guide.json"))) return usage(`There's no draft for ${safe(name, 80)}: nothing to accept. guide check writes one when the route changed.`);
    const now = JSON.parse(readFileSync(join(draft, "guide.json"), "utf8")) as Guide;
    // The test the check healed goes in place of the guide's own first, so the guide and its test agree.
    const healedTest = join(draft, "test.json");
    if (existsSync(healedTest)) {
      // The guide's own test, in its folder (an older guide's under tests/ while it has none there).
      const at = testOf(now, root, dir) ?? join(dir, "test.json");
      const { id: _id, version: _v, savedAt: _s, ...test } = readSaved(healedTest);
      const notSaved = writeSaved(at, test);
      if (notSaved) {
        process.stderr.write(`${ec.red("×")} ${safe(notSaved, 600)}\n`);
        if (json) process.stdout.write(`${JSON.stringify({ ok: false, exit: CHECK_EXIT.broken, error: notSaved })}\n`);
        return CHECK_EXIT.broken;
      }
    }
    moveGuide(draft, dir);
    rmSync(draft, { recursive: true, force: true });
    const last = lastCheckOf(dir);
    // A draft from a guide written again that wasn't proven (guide-command.ts) is taken as asked, and never said to work;
    // a walked one is said to walk, never to work.
    const level = levelOf(now);
    const walked = level === "walked";
    const proven = Boolean(level) && !walked;
    writeLast(dir, proven ? { verdict: "still works", says: now.stoppedBefore ? `still works up to step ${now.stoppedBefore}` : "still works", checkedAt: last?.checkedAt ?? now.checkedAt } : walked ? { verdict: "still walks", says: "still walks", checkedAt: last?.checkedAt ?? now.checkedAt } : { verdict: "not proven", says: "not proven", checkedAt: now.checkedAt });
    if (json) process.stdout.write(`${JSON.stringify({ ok: true, exit: 0, updated: true, proven, walked, guide: basename(dir), files: { dir: shown(dir), html: shown(join(dir, "guide.html")), md: shown(join(dir, "guide.md")) } }, null, 2)}\n`);
    else out.write(`${proven ? c.green("✓") : walked ? c.cyan("☑") : c.red("×")} guide updated${proven ? "" : walked ? ", walked" : ", not proven"} ${c.dim("·")} ${shown(join(dir, "guide.html"))}\n`);
    return CHECK_EXIT.works;
  }

  if (name && values.all) return usage("Name one guide, or --all: not both.");
  if (!name && !values.all) return usage("Name the guide to check, or --all.", "npx contextmachines guide check --all");
  const dirs = guidesNamed(root, values.all ? undefined : name);
  if (!dirs.length) return usage(name ? `There's no guide "${safe(name, 80)}" in ${shown(join(root, "guides"))}.` : `There are no guides in ${shown(join(root, "guides"))}: write one with npx contextmachines guide "how to …".`);
  // --url: every guide on that address, its path kept; guides of several sites can't all be one address.
  let origin: string | undefined;
  if (typeof values.url === "string") {
    origin = startUrl(values.url)?.href;
    if (!origin) return usage(`"${safe(redact(values.url), 80)}" isn't an address.`);
    const hosts = [...new Set(listGuides(root).filter((e) => dirs.includes(e.dir)).map((e) => e.host))];
    if (hosts.length > 1) return usage(`--url checks the guides on another address, but these are for ${hosts.length} sites (${hosts.slice(0, 4).join(", ")}): name one guide, or keep one site's guides in this folder.`);
  }
  // With no AI unless asked: a check of a site that hasn't changed costs nothing.
  const pass = ["--ai", typeof values.ai === "string" ? values.ai : "none", ...(typeof values.model === "string" ? ["--model", values.model] : []), ...(values.headed ? ["--headed"] : [])];
  const all: CheckDone[] = [];
  for (const dir of dirs) {
    const d = await checkOne(dir, root, pass, hooks, origin);
    all.push(d);
    if (!json) out.write(`${checkLine(d, { c, shown })}\n`);
  }
  if (json) process.stdout.write(`${JSON.stringify(checkJson(all, shown), null, 2)}\n`);
  return checkExit(all);
}

