/**
 * `npx contextmachines guide "how to invite a teammate" --url <app>`: a step-by-step guide written from the
 * live site and proven there. The goal runs through the test path (test-command.ts): the same planner, the
 * same safety rules, signed out unless --as, saved as a test so it can be checked again. Then the guide
 * writer (guide-writer.ts) turns the run into guide.md, guide.html and a photo per step with its highlight,
 * in contextmachines/guides/<host>/<slug>/ (its saved test there too, as test.json), and --out copies that folder into a docs folder too (D2).
 *
 * A guide's run differs from a test's in two ways:
 *   - every photo is masked for personal data too (personal-mask.ts), and one that can't be masked is never
 *     kept: that step has no photo and is marked weak;
 *   - it stops before its last press when that press can't be taken back (a send, an invite, a delete, a
 *     payment, an order: act.ts irreversiblePress). The guide shows it as "Press **Invite** (not pressed)",
 *     highlighted, and says it is proven up to that step (D3a). It is never pressed. A stop anywhere else is
 *     never called proven.
 *
 * Its goal is read once for a visible end (goal-line.ts guideLineFor: "Find the zephyr plugin, and check you end up
 * on the zephyr page."), so a guide that only looks is proven only on that page; its title keeps the person's words.
 *
 * The terminal says little: "Finding the route…" while it runs, how its goal was read ("I read this as: …"), then
 * the steps and whether they are proven, the guide's paths, and one Next line. The detail is in guide.html.
 */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { cpSync, existsSync, readdirSync, readFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { hostSlug, readSaved, slugOf } from "../packages/scanner/src/tester/cache.ts";
import { fenceRoute, routeLines } from "../packages/scanner/src/tester/knownroute.ts";
import { scrubText } from "../packages/scanner/src/tester/personal-mask.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { finalStop, guideMarkdown, walkedOf, writeGuide, type Guide, type Painter } from "./guide-writer.ts";
import { publicUrl, redact, startUrl } from "./report.ts";
import { liveWanted } from "./run-screen.ts";
import { colors, colorWanted, safe, type Colors } from "./term.ts";
import { defaultOut, nearPath, underHome } from "./where.ts";

export const GUIDE_ABOUT =
  "Writes a step-by-step guide for your app from the live site, and proves it there: a real browser finds the route and does each step, under the same rules as test. You get guide.md, guide.html (one file, works offline) and a photo per step with the control to press highlighted, with personal data masked. It says \"Proven on <date>\" only when every step ran and its checks were measured, and the end page was confirmed; \"Walked on <date>\" when every step was done and checked but the end page wasn't confirmed (look at the last photo); otherwise it says where it stopped. It stops before a last press that can't be taken back (send, invite, delete, pay, place an order) and shows it as not pressed. The run is saved as a test, so the guide can be checked again with no AI.";
export const GUIDE_USAGE = 'guide "<how to …>" --url <address> [options]';
export const GUIDE_OPTIONS: [string, string][] = [
  ["--url <address>", "the app to write it for (default: the address init saved)"],
  ["--as <account>", "sign in as a test account from contextmachines.config.json first, as test --as does; without it the guide is written signed out"],
  ["--out <dir>", "also copy the guide's folder into this docs folder (<dir>/<slug>/)"],
  ["--dir <dir>", "where tests, runs and guides go (default: ./contextmachines inside a project, else ~/.contextmachines)"],
  ["--ai <which>", "claude-code, codex, anthropic… (default: the first you have)"],
  ["--model <id>", "the model to ask"],
  ["--headed", "show the browser while it runs"],
  ["--minutes <n>", "most time for the run"],
  ["--allow-host <host>", "another host it may go to (repeat for more)"],
  ["--measured-only", "no check is judged by an AI: every verdict is measured by the browser"],
  ["--yes", "with --as: say yes to signing in on this host, with no one at a terminal to ask"],
  ["--json", "print the guide's verdict, its Markdown and its paths as JSON on stdout"],
  ["-h, --help", "show this help"],
];
export const GUIDE_EXAMPLES = [
  'npx contextmachines guide "how to invite a teammate" --url http://localhost:3000',
  'npx contextmachines guide "how to export invoices" --url https://staging.yourapp.com --as admin --out docs/guides',
  "npx contextmachines guide check --all",
  "npx contextmachines guide accept invite-a-teammate",
];
export const GUIDE_EXIT = { proven: 0, failed: 1, usage: 2, couldNot: 3, notProven: 4 } as const;
export const GUIDE_EXIT_MEANINGS: [number, string][] = [
  [0, "the guide is proven, proven up to a last press it stopped before, or walked (every step done and checked, the end not confirmed)"],
  [1, "the route failed: a step's check didn't hold"],
  [2, "something typed wrong"],
  [3, "it couldn't run: no browser, no AI, or the site didn't load"],
  [4, "not proven: not sure, blocked before the last press, or a step the guide can't show"],
];

/** "how to …", "how do I …", "show me how to …": the words a guide's title starts with, taken off for its goal. */
const HOW = /^\s*(?:(?:please\s+)?(?:show|tell)\s+me\s+)?how\s+(?:to|do\s+(?:i|you|we)|can\s+(?:i|you|we)|should\s+(?:i|you|we)|would\s+(?:i|you|we)|does\s+(?:one|a\s+user|someone))\s+/i;

/** Whether words ask how to do something ("how to …", "how do I …", "show me how to …"): a guide's words (ask-command.ts). */
export const asksHow = (typed: string) => HOW.test(typed.replace(/\s+/g, " "));

/**
 * The goal a guide runs: "how to invite a teammate?" → "Invite a teammate". Words with no "how" run as they
 * are. Leading dashes are taken off, so the goal is never read as an option ("--allow-host=…").
 */
export function guideGoal(typed: string): string {
  const goal = typed.replace(/\s+/g, " ").trim().replace(/^[-\s]+/, "").replace(HOW, "").replace(/[?.!\s]+$/u, "").trim();
  return goal ? goal[0]!.toUpperCase() + goal.slice(1) : "";
}

/** Words test reads as a saved test's name or file, not a goal: one word ("2fa", after guideGoal) or a .json name. */
export function loneWord(goal: string): boolean {
  return /\.json$/i.test(goal) || /^[\w.-]+$/.test(goal);
}

/** A guide's title: "How to invite a teammate". */
export function guideTitle(goal: string): string {
  // "Invite …" reads "invite"; a name ("GitHub", "Acme") keeps its capitals.
  return `How to ${/^[A-Z][a-z]*(?![\p{L}\p{N}])/u.test(goal) && !/^I\b/.test(goal) ? goal[0]!.toLowerCase() + goal.slice(1) : goal}`;
}

/**
 * What a guide's folder, saved test and run folder are named from: the goal itself, or, when it holds personal
 * data, its masked words and a short stable hash of the goal as typed ("Invite jane@acme.com as an admin" →
 * invite-email-as-an-admin-1f2e3d4c), so two goals that mask alike never share a guide, and no email is in a name.
 */
export function guideName(goal: string): string {
  const masked = scrubText(goal);
  if (masked === goal) return goal;
  const hash = createHash("sha256").update(goal).digest("hex").slice(0, 8);
  // Short enough that slugOf keeps the hash: its words, cut at a word, then the hash.
  let slug = "";
  for (const word of slugOf(masked).split("-")) {
    const longer = slug ? `${slug}-${word}` : word;
    if (longer.length > 31) break;
    slug = longer;
  }
  return slug ? `${slug}-${hash}` : hash;
}

/** Where a guide is written: <root>/guides/<host>/<slug>/, named as guideName says. */
export function guideDirFor(root: string, url: string, goal: string): string {
  return join(root, "guides", hostSlug(url), slugOf(guideName(goal)));
}

/** The words a guide's personal data is masked with in its words (personal-mask.ts scrubText). */
export const scrubGuide = (words: string) => scrubText(words);

/**
 * How a guide came out, in a few words, its exit code, and whether it is proven (in full, or up to its last press).
 * Walked exits 0 as proven does, and is never proven.
 */
export function guideVerdict(g: Pick<Guide, "proven" | "stoppedBefore" | "walked" | "verdict" | "steps">): { word: "proven" | "proven up to the last press" | "walked" | "not proven"; exit: number; proven: boolean } {
  if (g.proven) return { word: "proven", exit: GUIDE_EXIT.proven, proven: true };
  if (g.stoppedBefore) return { word: "proven up to the last press", exit: GUIDE_EXIT.proven, proven: true };
  if (g.walked) return { word: "walked", exit: GUIDE_EXIT.proven, proven: false };
  return { word: "not proven", exit: g.verdict === "fail" ? GUIDE_EXIT.failed : GUIDE_EXIT.notProven, proven: false };
}

/** How far a guide goes: 2 proven (in full, or up to its last press), 1 walked, 0 neither. A try lower than the guide there waits in draft/. */
export const guideRank = (g: Pick<Guide, "proven" | "stoppedBefore" | "walked">) => (g.proven || g.stoppedBefore ? 2 : g.walked ? 1 : 0);

/** The guide written in this folder, whatever it says; none when there is none or it can't be read. */
function guideAt(dir: string): Guide | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, "guide.json"), "utf8")) as Guide;
  } catch {
    return undefined;
  }
}

/** The guide written in this folder, when it is proven (in full, or up to its last press); else none. */
function provenAt(dir: string): Guide | undefined {
  const g = guideAt(dir);
  return g && guideVerdict(g).proven ? g : undefined;
}

/**
 * The route this guide took when it was last proven here, for the planner (knownroute.ts): its saved test's steps,
 * fenced. Only from this folder, and only when the guide there is of this same goal, word for word: a folder is
 * named from the goal cut at a word (slugOf), so two long goals that start alike share one, and its route is
 * never told to the other. None when the guide there isn't proven or its test can't be read, and none in the home
 * folder's shared one (where.ts defaultOut outside a project): that folder holds guides of every app run from
 * outside a project, so a guide there may be another project's on the same host. Writing is still a fresh plan:
 * nothing is replayed.
 */
export function knownRouteAt(dir: string, goal: string, home = homedir()): string | undefined {
  const was = provenAt(dir);
  // Its guide.json holds the goal's whole title, masked as it was written (writeGuide): a goal with personal data
  // masks alike only in a folder named by its own hash (guideName), so this is the same goal or none.
  if (!was || was.goal !== scrubGuide(guideTitle(goal)) || underHome(dir, join(home, ".contextmachines"))) return undefined;
  try {
    return fenceRoute(routeLines(readSaved(join(dir, "test.json")))) || undefined;
  } catch {
    return undefined;
  }
}

/** What a guide's run wrote, for the terminal, --json, the guided start and the MCP server. */
export interface GuideDone {
  guide: Guide;
  exit: number;
  /** The guide's folder and files. */
  dir: string;
  html: string;
  md: string;
  json: string;
  /** The folder --out copied it into. */
  copied?: string;
  /** The saved test that checks it again, and the run's report. */
  test?: string;
  /** The guide is proven and `test` is a saved test, not a draft: kept, as a passed test's is (the guided start). */
  kept?: true;
  /** Written again lower than the guide there (not proven over proven or walked, walked over proven): this try's folder (<guide>/draft/), the guide left as it was. */
  draft?: string;
  /** With a draft: the guide kept there is walked, not proven. */
  overWalked?: true;
  report?: string;
}

/** "4 steps · proven", "4 steps · proven up to step 4 · Invite not pressed", "4 steps · walked (end not confirmed)", "not proven: …". */
export function guideSummary(g: Guide): string {
  const steps = `${g.steps.length} step${g.steps.length === 1 ? "" : "s"}`;
  if (g.proven) return `${steps} · proven`;
  if (g.walked) return `${steps} · walked (end not confirmed)`;
  const stop = g.stoppedBefore ? g.steps.find((s) => s.n === g.stoppedBefore) : undefined;
  if (stop) return `${steps} · proven up to step ${stop.n} · ${stop.says.replace(/^Press \*\*(.*)\*\* \(not pressed\)$/, "$1").replace(/\\(.)/g, "$1")} not pressed`;
  return `not proven: ${g.why ?? g.status.replace(/^Not proven: /, "")}`;
}

/**
 * The lines said at the end, after the working line: the verdict, the guide's paths (html, then md), where
 * it was copied, and one Next line.
 */
export function guideLines(d: GuideDone, o: { c: Colors; shown: (p: string) => string; again: string }): string[] {
  const { c } = o;
  const g = d.guide;
  const mark = g.proven ? c.green("✓") : g.stoppedBefore ? c.yellow("■") : g.walked ? c.cyan("☑") : c.red("×");
  const lines = [`${mark} ${safe(guideSummary(g), 600)}`, `  ${c.dim(d.draft ? "Draft" : "Guide")}  ${o.shown(d.html)} ${c.dim("·")} ${o.shown(d.md)}`];
  if (d.draft) lines.push(`  ${c.dim("Kept")}   the ${d.overWalked ? "walked" : "proven"} guide as it was; npx contextmachines guide accept ${basename(d.dir)} takes this draft instead`);
  if (d.copied) lines.push(`  ${c.dim("Copied")} ${o.shown(d.copied)}`);
  lines.push(`  ${c.dim("Next")}   ${c.cyan(safe(guideNext(d, o), 600))}`);
  return lines;
}

/** The one thing to do next: check it again (proven, or up to its last press), look at its last photo (walked), open it (no saved test), or see why. */
export function guideNext(d: GuideDone, o: { shown: (p: string) => string; again: string }): string {
  const g = d.guide;
  if (g.walked) return `open ${o.shown(d.html)} and look at the last step's photo`;
  if (g.proven || g.stoppedBefore) return d.test ? `npx contextmachines guide check ${basename(d.dir)} checks it again, with no AI` : `open ${o.shown(d.html)}`;
  return d.report ? `see why in ${o.shown(d.report)}` : `${o.again}, to try again`;
}

export interface GuideCommandHooks {
  help(): string;
  /** Runs the goal as test does (test-command.ts runTestCommand); a test gives its own. */
  runTest?: typeof import("./test-command.ts").runTestCommand;
  /** Draws the highlights (guide-writer.ts); by default a headless page of its own. */
  painter?: Painter;
  /** Told what was written, for the guided start; with `silent`, nothing is printed at the end. */
  report?(done: GuideDone): void;
  silent?: boolean;
  /** With --json, told the guide in place of printing guideJson's: ask prints its own (ask-command.ts). */
  json?(done: GuideDone, shown: (p: string) => string): void;
}

/** `contextmachines guide …`: reads its words, runs the route as a guide, writes it. Returns the exit code. */
export async function runGuideCommand(argv: string[], hooks: GuideCommandHooks): Promise<number> {
  // `guide check …` and `guide accept …`: a written guide checked again, or its redraft taken (guide-check.ts).
  if (argv[0] === "check" || argv[0] === "accept") return (await import("./guide-check.ts")).runGuideCheck(argv, { help: hooks.help, ...(hooks.runTest ? { runTest: hooks.runTest } : {}), ...(hooks.painter ? { painter: hooks.painter } : {}) });
  const json = argv.includes("--json");
  const out = json ? process.stderr : process.stdout;
  const c = colors(colorWanted(out));
  const ec = colors(colorWanted(process.stderr));
  const usage = (said: string, fix?: string): number => {
    process.stderr.write(`${ec.red("×")} ${safe(said, 2000)} ${ec.dim("(add --help for usage)")}\n${fix ? `  ${ec.dim("Try:")} ${ec.cyan(fix)}\n` : ""}`);
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, exit: GUIDE_EXIT.usage, error: said })}\n`);
    return GUIDE_EXIT.usage;
  };
  let values: Record<string, string | boolean | string[] | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        url: { type: "string" }, as: { type: "string" }, out: { type: "string" }, dir: { type: "string" },
        ai: { type: "string" }, model: { type: "string" }, headed: { type: "boolean" }, minutes: { type: "string" }, "allow-host": { type: "string", multiple: true },
        yes: { type: "boolean" }, "measured-only": { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    return usage((error instanceof Error ? error.message : String(error)).split("\n")[0]!.replace(/\. To specify a positional.*$/, ""));
  }
  if (values.help) {
    process.stdout.write(hooks.help());
    return GUIDE_EXIT.proven;
  }
  const str = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : undefined);
  const [typed, extra] = positionals;
  if (extra) return usage(`Put what the guide is for in quotes: "${positionals.join(" ")}".`);
  if (!typed?.trim()) return usage("Say what the guide is for, like \"how to invite a teammate\".", GUIDE_EXAMPLES[0]);
  const goal = guideGoal(typed);
  if (!goal) return usage("Say what the guide is for, like \"how to invite a teammate\".", GUIDE_EXAMPLES[0]);
  // One word left ("how to 2fa" → "2fa") would be run as a saved test's name: a guide's goal is a sentence.
  if (loneWord(goal)) return usage(`Say what the guide is for as a sentence, like "how to turn on two-factor sign-in" (got "${safe(goal, 60)}").`, GUIDE_EXAMPLES[0]);
  const as = str("as")?.trim();
  let typedUrl = str("url");
  if (!typedUrl) {
    try {
      typedUrl = (await import("./init.ts")).readProjectConfig().url;
    } catch {
      // asked for below
    }
  }
  if (!typedUrl) return usage("Say which app: --url <address>.", `npx contextmachines guide "${safe(typed, 60).replace(/"/g, "'")}" --url http://localhost:3000`);
  const url = startUrl(typedUrl)?.href;
  if (!url) return usage(`"${safe(redact(typedUrl), 80)}" isn't an address.`);
  const root = str("dir") ? resolve(str("dir")!) : defaultOut();
  const copyTo = str("out") ? resolve(str("out")!) : undefined;
  const title = guideTitle(goal);
  const again = `npx contextmachines guide "${safe(typed, 200).replace(/"/g, "'")}" --url ${publicUrl(url)}`;
  const { runTestCommand, shown } = await import("./test-command.ts");
  const runTest = hooks.runTest ?? runTestCommand;

  // The goal runs as test runs it: signed out unless --as, the guide's own rules on (run.ts RunOptions.guide).
  // --json keeps the run's own lines off stdout; the goal goes last, after "--", so it is never read as an option.
  const pass: string[] = ["--url", url, "--out", root, ...(as ? ["--as", as] : ["--signed-out"])];
  for (const k of ["ai", "model", "minutes"]) if (str(k) !== undefined) pass.push(`--${k}`, str(k)!);
  for (const h of Array.isArray(values["allow-host"]) ? (values["allow-host"] as string[]) : []) pass.push("--allow-host", h);
  if (values.headed) pass.push("--headed");
  if (values.yes) pass.push("--yes");
  if (values["measured-only"]) pass.push("--measured-only");
  if (json) pass.push("--json");
  pass.push("--", goal);
  const working = "Finding the route…";
  if (!hooks.silent && !liveWanted(out)) out.write(`${working}\n`);
  const dir = guideDirFor(root, url, goal);
  // Written (again): the route is always planned fresh from the goal, never its saved test replayed (guide check
  // does that). The run and its guide go here first; they become the guide, or, not proven while a proven guide
  // is there, its draft (guide-check.ts accept takes it), the proven guide and its test left as they were.
  const stage = join(dir, ".write");
  rmSync(stage, { recursive: true, force: true });
  // Written again here: the route it was proven by, told to the planner, so the same guide takes the same route.
  const route = knownRouteAt(dir, goal);
  const got: { done?: GuideDone } = {};
  let code: number;
  try {
    code = await runTest(pass, {
      help: hooks.help,
      guide: {
        working,
        // "I read this as: …, and check you end up on the … page.": the goal the run is given (goal-line.ts guideLineFor).
        showsRead: !hooks.silent,
        // Its run folder and saved test are named as its own folder is (guideName): no personal data, and never another goal's.
        named: guideName,
        // Its saved test lives in its own folder, never under tests/: a person's own test of the same goal is never
        // replaced by it, and a suite never runs it. Saved in the fresh stage first, so there is none to replay.
        testAt: join(stage, "test.json"),
        ...(route ? { route } : {}),
        // Stopped before its last press: its steps up to it are saved as its test, so guide check can prove it there again.
        keepsStop: (result) => Boolean(finalStop(result)),
        // Walked: every step saved as its test, so guide check walks it again with no AI.
        keepsWalk: walkedOf,
        done: async ({ result, runDir, savedPath, files }) => {
          mkdirSync(stage, { recursive: true });
          // The saved test this run wrote (in the stage), if any: never one from before it.
          const test = files.saved ?? files.draft ?? (existsSync(savedPath) ? savedPath : undefined);
          const at = join(dir, "test.json");
          // From the project folder, with "/" between names: never a path of this machine in a guide people commit.
          const guide = await writeGuide(guideResult(result, title), runDir, stage, { scrub: scrubGuide, ...(test ? { test: scrubGuide(nearPath(at, dirname(root))) } : {}), ...(hooks.painter ? { painter: hooks.painter } : {}) });
          const was = guideAt(dir);
          const { changesMarkdown, moveGuide, stepDiff } = await import("./guide-check.ts");
          if (was && guideRank(guide) < guideRank(was)) {
            // Lower than the guide there (not proven over proven or walked, walked over proven): that guide and its
            // test stay; this try waits in draft/.
            const draft = join(dir, "draft");
            writeFileSync(join(stage, "changes.md"), changesMarkdown(was, guide, basename(dir), stepDiff(was.steps, guide.steps)));
            rmSync(draft, { recursive: true, force: true });
            renameSync(stage, draft);
            got.done = { guide, exit: guideVerdict(guide).exit, dir, draft, ...(guideRank(was) === 1 ? { overWalked: true as const } : {}), html: join(draft, "guide.html"), md: join(draft, "guide.md"), json: join(draft, "guide.json"), ...(test ? { test: join(draft, "test.json") } : {}), ...(files.report ? { report: files.report } : {}) };
            return got.done.exit;
          }
          // Written again: an older check's redraft and verdict (guide-check.ts) are for the guide this replaces,
          // and so is its saved test: the guide and its test always come from the same run.
          rmSync(join(dir, "draft"), { recursive: true, force: true });
          rmSync(join(dir, "check.json"), { force: true });
          moveGuide(stage, dir);
          rmSync(at, { force: true });
          if (test) renameSync(test, at);
          let copied: string | undefined;
          if (copyTo) {
            copied = join(copyTo, basename(dir));
            // A fresh copy: no photo from an earlier, longer guide is left beside it.
            rmSync(copied, { recursive: true, force: true });
            mkdirSync(copied, { recursive: true });
            // The guide itself: never a redraft waiting for accept, a check's or a write's own files, nor its saved test.
            cpSync(dir, copied, { recursive: true, filter: (from) => !/^(?:draft|\.check|\.write|check\.json|test\.json)$/.test(basename(from)) });
          }
          const kept = guide.proven && test !== undefined && test !== files.draft;
          got.done = { guide, exit: guideVerdict(guide).exit, ...(kept ? { kept: true as const } : {}), dir, html: join(dir, "guide.html"), md: join(dir, "guide.md"), json: join(dir, "guide.json"), ...(copied ? { copied } : {}), ...(test ? { test: at } : {}), ...(files.report ? { report: files.report } : {}) };
          return got.done.exit;
        },
      },
    });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  const d = got.done;
  if (!d) return code;
  hooks.report?.(d);
  if (json) {
    if (hooks.json) hooks.json(d, shown);
    else process.stdout.write(`${JSON.stringify(guideJson(d, shown), null, 2)}\n`);
    return d.exit;
  }
  if (!hooks.silent) for (const line of guideLines(d, { c, shown, again })) out.write(`${line}\n`);
  return d.exit;
}

/** The run as the guide is written from it: its title for its goal ("How to invite a teammate"). */
const guideResult = (result: TestResult, title: string): TestResult => ({ ...result, goal: title });

/** A guide as --json (and the MCP server) gives it: its verdict, its Markdown and its paths; the words already masked. */
export function guideJson(d: GuideDone, shown: (p: string) => string = (p) => p): Record<string, unknown> {
  const g = d.guide;
  return {
    ok: d.exit === 0,
    exit: d.exit,
    verdict: guideVerdict(g).word,
    proven: g.proven,
    walked: g.walked === true,
    ...(g.stoppedBefore ? { stoppedBefore: g.stoppedBefore } : {}),
    status: g.status,
    ...(g.why ? { why: g.why } : {}),
    title: g.goal,
    url: g.url,
    steps: g.steps.length,
    markdown: guideMarkdown(g),
    files: { dir: shown(d.dir), html: shown(d.html), md: shown(d.md), json: shown(d.json), ...(d.draft ? { draft: shown(d.draft) } : {}), ...(d.copied ? { copied: shown(d.copied) } : {}), ...(d.test ? { test: shown(d.test) } : {}), ...(d.report ? { report: shown(d.report) } : {}) },
  };
}

/** A guide's last check (guide-check.ts), kept beside it in check.json: what list_guides shows. */
export interface LastCheck {
  /** "still works", "changed", "broken", "not proven" or "couldn't check". */
  verdict: string;
  /** In a few words: "still works up to step 4", "broken at step 2". */
  says: string;
  checkedAt: string;
  /** A redraft waits in draft/ for `guide accept`. */
  draft?: true;
}

/** The last check written beside a guide, or none (never checked, or a file that can't be read). */
export function lastCheckOf(dir: string): LastCheck | undefined {
  try {
    const c = JSON.parse(readFileSync(join(dir, "check.json"), "utf8")) as Partial<LastCheck>;
    if (typeof c.verdict !== "string" || typeof c.says !== "string" || typeof c.checkedAt !== "string") return undefined;
    return { verdict: c.verdict, says: c.says, checkedAt: c.checkedAt, ...(c.draft === true ? { draft: true as const } : {}) };
  } catch {
    return undefined;
  }
}

/** One guide as listed: its title, site, verdict and where it is, and its last check. */
export interface GuideEntry {
  title: string;
  host: string;
  verdict: string;
  status: string;
  steps: number;
  checkedAt: string;
  dir: string;
  html: string;
  md: string;
  lastCheck?: LastCheck;
}

/** The guides written under `root` (guides/<host>/<slug>/guide.json); one that can't be read is left out. */
export function listGuides(root: string): GuideEntry[] {
  const top = join(root, "guides");
  const entries: GuideEntry[] = [];
  if (!existsSync(top)) return entries;
  for (const host of readdirSync(top, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const slug of readdirSync(join(top, host.name), { withFileTypes: true }).filter((e) => e.isDirectory())) {
      const dir = join(top, host.name, slug.name);
      try {
        const g = JSON.parse(readFileSync(join(dir, "guide.json"), "utf8")) as Guide;
        const last = lastCheckOf(dir);
        entries.push({ title: g.goal, host: g.host, verdict: guideVerdict(g).word, status: g.status, steps: g.steps.length, checkedAt: g.checkedAt, dir, html: join(dir, "guide.html"), md: join(dir, "guide.md"), ...(last ? { lastCheck: last } : {}) });
      } catch {
        // not a guide's folder, or one half written
      }
    }
  }
  return entries;
}
