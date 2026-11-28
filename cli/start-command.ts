/**
 * The guided start: `npx contextmachines` with nothing after it, in a real terminal (or
 * `npx contextmachines start`). Five steps on one rail; four ask a question and keep its answer:
 *
 *   1. the site, checked that it loads
 *   2. the AI that runs the tests (what's found here, the free one first)
 *      then what you want to do (StartRoutes): test the site (below, the first and the default), find
 *      what's broken (learn), set up your coding agent (init --yes's agent files), run the tests on
 *      every change (the GitHub workflow of step 5) or use it in your browser (ui)
 *   3. what a visitor can do there (the tasks `test --suggest` suggests), pick some
 *   4. the picked ones run (the `test --pick` path), one result line each
 *   5. what was saved, and how to run it again; a GitHub workflow, after a yes; then one "Next:" line
 *      and, once something was saved, a small box asking for a star
 *
 * Every task is a visitor's, signed out, under the same safety rules as `test --url`: the site is
 * never posted to. Esc or Ctrl-C at any point stops, saying what was kept. Anything else (a pipe, CI,
 * NO_COLOR, an agent) gets the plain help instead: questions need a person at a terminal.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { answered, confirm, end, multiselect, oneRow, rail, railRaw, room, select, Stopped, text, title, type Io, type Option, type PromptInput, type PromptOutput } from "./prompts.ts";
import { publicUrl, redact, startUrl } from "./report.ts";
import { agentSetupFor, CONFIG_FILE, detectAi, projectIdentity, readProjectConfig, saveAddress } from "./init.ts";
import { agentCalling, colors, colorWanted, LiveRow, linked, linksWanted, padTo, safe, seconds, wrapTo, type Colors, type Links } from "./term.ts";
import { introWanted, playIntro, type IntroEnd } from "./intro.ts";
import type { AgentSetup } from "./init.ts";
import type { GuidedHooks, Task, TaskEntry } from "./test-tasks.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { asksForLink } from "./result-view.ts";
import { defaultOut, inProject } from "./where.ts";
import { vagueGoal } from "../packages/scanner/src/tester/goalcheck.ts";

export const START_ABOUT =
  "Asks your site (checked that it loads) and the AI to use (not asked when only one is found), then what you want to do: test your site, find what's broken (as learn does), set up your coding agent (as init --yes does, keeping your files), run your tests on every change (a GitHub workflow) or use it in your browser (as ui does). To test your site, it suggests a few things a visitor can do there to pick from. Each picked one runs as a signed-out visitor, under the same safety rules as test; each that passes is saved, to run again any time with npx contextmachines test. Last, it can add a GitHub workflow so they run on every change. npx contextmachines init is the same, and then offers to set the project up for your coding agent. It asks only in a terminal: in a pipe, CI, with NO_COLOR or from a coding agent, plain npx contextmachines prints the help.";
export const START_EXIT_MEANINGS: [number, string][] = [
  [0, "every picked test passed (or nothing was picked); for Find what's broken and Use it in my browser, learn's and ui's own exit codes"],
  [1, "a picked test failed"],
  [2, "no terminal to ask in: a pipe, CI, NO_COLOR or a coding agent"],
  [3, "it couldn't go on: no AI found, the site didn't load, or no task could be suggested"],
  [4, "a test was not sure or blocked, or one picked wasn't run"],
  [130, "stopped with Esc or Ctrl-C"],
];
/** The last line of the pick list: write your own goal instead of (or as well as) a suggested one. */
export const OWN_LABEL = "✎ Write my own test…";
/** Most goals typed in one go. */
const START_MAX_OWN = 5;
/** Most tasks offered, and how many are picked to begin with. */
export const START_MAX_TASKS = 6;
export const START_TICKED = 2;
export const WORKFLOW_PATH = ".github/workflows/contextmachines.yml";
const AGAIN = "npx contextmachines test";

/** Whether the guided start may ask: a person at a terminal, with no CI, NO_COLOR, dumb terminal or agent. */
export function guidedWanted(io: { input: { isTTY?: boolean }; output: { isTTY?: boolean } }, env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(io.input.isTTY) && Boolean(io.output.isTTY) && !env.CI && !env.NO_COLOR && env.TERM !== "dumb" && !agentCalling(env);
}

/**
 * Whether `init` opens the guided start: plain init (nothing after it) for a person at a terminal, not
 * in CI, a dumb terminal or a coding agent. NO_COLOR only takes the colour away. Anything else (--yes,
 * --url, an address, a pipe) keeps init's own setup, which needs no tests.
 */
export function initOpensStart(args: readonly string[], io: { input: { isTTY?: boolean }; output: { isTTY?: boolean } }, env: NodeJS.ProcessEnv = process.env): boolean {
  return args.length === 0 && Boolean(io.input.isTTY) && Boolean(io.output.isTTY) && !env.CI && env.TERM !== "dumb" && !agentCalling(env);
}

/** An AI found on this machine, as `--ai` takes it. */
export interface FoundAi {
  choice: string;
  label: string;
}

/** What the site check found: it loads, or why not (a soft problem may be kept with a second Enter). */
export type SiteCheck = { ok: true; url: string; note?: string } | { ok: false; problem: string; soft?: boolean };

/** What running the picked tasks came to. */
export interface RunOutcome {
  exit: number;
  /** Said when it ended before any task ran: the run's own words. */
  problem?: string;
}

/** Everything the guided start does to the world, so a test can stand in for each. */
export interface StartDeps {
  input: PromptInput;
  output: PromptOutput;
  version: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** The home folder, for whether cwd is a project (where.ts): a test gives its own. */
  home?: string;
  /** The address init saved, to offer first. */
  savedUrl(): string | undefined;
  /** The AI init saved, to choose first when it's found. */
  savedAi?(): string | undefined;
  checkSite(url: string): Promise<SiteCheck>;
  findAis(): Promise<FoundAi[]>;
  /**
   * Looks at the site and asks the AI for tasks; `phase` says what it's doing. The address the tasks
   * run from comes back, and `keep`, which writes the list where `test --pick` reads it: called only
   * once the pick is answered, so stopping before then leaves the project as it was.
   */
  suggest(url: string, ai: string, phase: (words: string) => void): Promise<{ url: string; tasks: Task[]; keep?: (tasks?: Task[]) => void }>;
  /** Runs the picked tasks (0-based), as `test --pick` does, telling `hooks` as it goes. */
  run(url: string, ai: string, picked: number[], hooks: GuidedHooks): Promise<RunOutcome>;
  /** The address kept for next time, where a project config is there to keep it. */
  saveUrl?(url: string): void;
  /** The workflow's text for this site, or nothing when it isn't shipped. */
  workflowText?(url: string): string | undefined;
  /** Whether tests are saved where the workflow runs them from; without it, contextmachines/tests in cwd. */
  hasSavedTests?(): boolean;
  /** The brand intro, drawn where the title goes: the live start's only (see intro.ts). */
  intro?(io: Io, env: NodeJS.ProcessEnv): Promise<IntroEnd>;
  /**
   * The coding-agent setup to offer last, for this site and AI (init's guided setup): one yes/no,
   * Yes by default. Without it the question isn't asked.
   */
  setUp?(site: string, ai: string): AgentSetup | undefined;
  /**
   * The other things the start can do, asked after the site and the AI ("What do you want to do?").
   * Without it there's no menu: the start goes straight to testing the site.
   */
  menu?: StartRoutes;
}

/** What each of the menu's choices hands on to: the commands that already do it. */
export interface StartRoutes {
  /** Find what's broken: explore the site and write the fix list, as `learn <site> --ai <ai>` does. Its exit code is the start's. */
  learn(site: string, ai: string): Promise<number>;
  /** Set up my coding agent: what init --yes writes for coding agents, keeping the files that are there. */
  agentSetup(site: string, ai: string): AgentSetup | undefined;
  /** Use it in my browser: the app on this machine, as `ui --url <site> --ai <ai>`. Its exit code is the start's. */
  openUi(site: string, ai: string): Promise<number>;
}

export type UseCase = "test" | "fix" | "agent" | "ci" | "browser";
export const USE_CASE_Q = "What do you want to do?";
/** The menu after the site and the AI, the first chosen to begin with. */
export const USE_CASES: readonly Option<UseCase>[] = [
  { value: "test", label: "Test my site", hint: "pick what a visitor does, and run it" },
  { value: "fix", label: "Find what's broken", hint: "explore the site and write the fix list" },
  { value: "agent", label: "Set up my coding agent", hint: "Claude Code, Cursor or Codex: MCP server and agent files" },
  { value: "ci", label: "Run my tests on every change", hint: "add a GitHub workflow" },
  { value: "browser", label: "Use it in my browser", hint: "open the app on this machine" },
];

/** An address as the person sees it: the origin alone when that's all it is. */
const addressOf = (url: URL) => (url.pathname === "/" && !url.search && !url.hash ? url.origin : String(url));
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Each verdict's mark and word, in its colour: the only four there are. */
export function verdictMark(verdict: TestResult["verdict"] | "couldnt_run" | "not_run", c: Colors): { mark: string; word: string } {
  if (verdict === "pass") return { mark: c.green("✓"), word: c.bold(c.green("PASS")) };
  if (verdict === "fail") return { mark: c.red("✗"), word: c.bold(c.red("FAIL")) };
  if (verdict === "not_sure") return { mark: c.yellow("?"), word: c.bold(c.yellow("NOT SURE")) };
  return { mark: c.dim("⊘"), word: c.bold("BLOCKED") };
}

/** Why a task didn't pass, in one plain sentence, from what the run said. */
export function whyNot(entry: Pick<TaskEntry, "result" | "couldNot" | "notRun">): string | undefined {
  if (entry.notRun) return `Not run: ${entry.notRun}.`;
  if (!entry.result) return `It couldn't run: ${entry.couldNot ? safe(redact(entry.couldNot), 500) : "the browser stopped"}.`;
  const r = entry.result;
  if (r.verdict === "pass") return undefined;
  if (r.botWall) return `${r.botWall} kept the browser out. Context Machines never gets past bot checks: test a copy of the site you run, or a staging address.`;
  if (r.goalJudge?.verdict === "fails" && r.goalJudge.reason) return sentence(r.goalJudge.reason);
  const step = r.steps.find((s) => s.verdict !== "passed" && s.verdict !== "skipped");
  if (step?.reason) return sentence(`Step ${step.n}, ${step.title}: ${plain(step.reason)}`);
  if (r.stopped) return sentence(`It stopped early: ${r.stopped}`);
  return undefined;
}
/** An AI's words with no page element numbers ("e15"), as test-command's plainNote does, without loading the engine. */
const plain = (t: string) => t.replace(/\s*\[ref=e\d+\]/g, "").replace(/\s*\(e\d+\)/g, "").replace(/\s+(?:ref\s+)?e\d+\b(?![-'’]\w)/g, "");
const sentence = (t: string) => {
  const s = safe(t, 600).trim();
  return /[.!?]$/.test(s) ? s : `${s}.`;
};

/** A path or address that opens when clicked, where the terminal takes links; else as it is. */
function link(path: string, links: Links | undefined, cwd: string): string {
  // Relative to here when inside it, with this OS's separators ("\\" on Windows); else the whole path.
  const rel = relative(cwd, path);
  const near = rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : path;
  return links ? linked(links.file(path), near) : near;
}

/** A task's result: its mark and verdict, the goal wrapped beside it; for anything but a pass, why and its report. */
export function resultLines(entry: TaskEntry, c: Colors, columns: number, links?: Links, cwd = process.cwd()): string[] {
  const verdict = entry.result?.verdict ?? (entry.notRun ? "not_run" : "couldnt_run");
  const { mark, word } = verdictMark(verdict, c);
  const words = { pass: "PASS", fail: "FAIL", not_sure: "NOT SURE", blocked: "BLOCKED", couldnt_run: "BLOCKED", not_run: "BLOCKED" }[verdict];
  const pad = " ".repeat(8 - words.length);
  const indent = " ".repeat(2 + 8 + 2);
  // A pass keeps room on its first line for the time, so it never breaks onto the next.
  const time = verdict === "pass" ? `  ${seconds(entry.ms)}` : "";
  const goal = wrapTo(safe(entry.task.goal, 300), Math.max(20, columns - indent.length - time.length));
  const lines = goal.map((g, i) => (i ? `${indent}${g}` : `${mark} ${word}${pad}  ${g}`));
  // The page each test ended on, to open in a click: "Link" when the goal asked for one.
  const end = entry.result?.endUrl;
  const endLine = end && /^https?:\/\//i.test(end) ? `${indent}${asksForLink(entry.task.goal) ? c.bold("Link:") : c.dim("Ended on:")} ${links ? linked(end, end) : end}` : undefined;
  if (verdict === "pass") {
    lines[0] += c.dim(time);
    if (endLine) lines.push(endLine);
    return lines;
  }
  const why = whyNot(entry);
  if (why) for (const w of wrapTo(why, Math.max(20, columns - indent.length))) lines.push(`${indent}${c.dim(w)}`);
  if (endLine) lines.push(endLine);
  if (entry.report) lines.push(`${indent}${c.dim("Report:")} ${link(entry.report, links, cwd)}`);
  return lines;
}

/**
 * The one thing to do next, once tests are saved: run them again where the project is set up; else
 * set it up for this site (init --yes needs no second run of the tests), or go to the app's folder.
 */
export function nextStep(cwd: string, home?: string, site?: string): string {
  if (existsSync(join(cwd, CONFIG_FILE))) return `${AGAIN}, to run them again`;
  const setUp = `npx contextmachines init --yes${site ? ` --url ${publicUrl(site)}` : ""}`;
  return inProject(cwd, home) ? `${setUp}, to set up this project` : `${setUp} in your app's folder, to set it up`;
}
const nextLine = (command: string, c: Colors) => `Next: ${c.cyan(command)}`;

export const STAR_URL = "https://github.com/hughhellings/contextmachines";
/**
 * The small box at the end of a guided start that saved something: a quiet ask for a star. On one row
 * where there's room, on two where there isn't, and nothing in a terminal too narrow for either.
 * Only ever drawn for a person at a terminal with colour (runStart checks): never in a pipe, CI or NO_COLOR.
 */
export function starBox(c: Colors, columns: number, links?: Links): string[] | undefined {
  const shown = STAR_URL.replace(/^https:\/\//, "");
  const url = c.cyan(links ? linked(STAR_URL, shown) : shown);
  const ask = "Like it? Star Context Machines on GitHub";
  // Each row as [painted, visible width]. A row of the box is its words, two spaces each side and a border each side, indented two.
  const oneRow: [string, number][] = [[`${c.yellow("★")} ${ask} → ${url}`, 2 + ask.length + 3 + shown.length]];
  const twoRows: [string, number][] = [[`${c.yellow("★")} ${ask}`, 2 + ask.length], [`  ${url}`, 2 + shown.length]];
  const fits = (rows: [string, number][]) => Math.max(...rows.map(([, w]) => w)) + 8 < columns;
  const rows = fits(oneRow) ? oneRow : fits(twoRows) ? twoRows : undefined;
  if (!rows) return undefined;
  const inner = Math.max(...rows.map(([, w]) => w)) + 4;
  return [
    `  ${c.dim(`╭${"─".repeat(inner)}╮`)}`,
    ...rows.map(([text, w]) => `  ${c.dim("│")}  ${text}${" ".repeat(inner - 2 - w)}${c.dim("│")}`),
    `  ${c.dim(`╰${"─".repeat(inner)}╯`)}`,
  ];
}

/** A found AI's note: what it costs to use. */
export function aiNote(choice: string): string {
  if (choice === "claude-code" || choice === "codex") return "found · no key, no bill";
  if (choice === "ollama") return "found · runs on this machine";
  return "found · API key, billed per use";
}

/**
 * The flow. Gives back the exit code and never exits by itself, except at Ctrl-C while tests run,
 * when the run's own handler ends the process once the stop is said.
 */
export async function runStart(deps: StartDeps): Promise<number> {
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const c = colors(colorWanted(deps.output, env));
  const io: Io = { input: deps.input, output: deps.output, c };
  const links = linksWanted(deps.output, env);
  const stopped = (what = "Nothing was changed.") => {
    end(io, `Stopped. ${what}`);
    return 130;
  };

  const intro = deps.intro ? await deps.intro(io, env) : "off";
  title(io, `contextmachines ${deps.version}`, "· test your site in a minute");
  if (intro === "stopped") return stopped();

  try {
    // 1. The site.
    const siteQ = "What's your site?";
    let refused: string | undefined;
    let refusedWhy = "";
    let note = "";
    let site = "";
    await text(io, siteQ, {
      initial: deps.savedUrl() ?? "",
      placeholder: "https://yoursite.com",
      hint: "A live site, a staging one, or localhost:3000",
      working: "Checking it loads…",
      check: async (typed) => {
        if (!typed) return "Type your site's address, like https://yoursite.com or localhost:3000.";
        const url = startUrl(typed);
        if (!url) return `"${safe(typed, 80)}" isn't a web address. Type one like https://yoursite.com or localhost:3000.`;
        const shown = addressOf(url);
        if (refused === shown) {
          // Typed again after a soft problem: meant.
          note = `${c.yellow("?")} ${c.dim(`${refusedWhy} Testing it anyway.`)}`;
          site = shown;
          return undefined;
        }
        const found = await deps.checkSite(url.href);
        if (found.ok) {
          site = addressOf(new URL(found.url));
          note = `${c.green("✓")} ${c.dim(found.note ? `it loads (${found.note})` : "it loads")}`;
          return undefined;
        }
        if (found.soft) {
          refused = shown;
          refusedWhy = found.problem;
          return `${found.problem} Press Enter again to test it anyway, or type another address.`;
        }
        return found.problem;
      },
    });
    answered(io, siteQ, [site], [note]);

    // 2. The AI.
    const aiQ = "Which AI should run the tests?";
    const ais = await deps.findAis();
    if (!ais.length) {
      answered(io, aiQ, ["None found on this machine."]);
      const setUpInstead = deps.setUp ? " To set the folder up without tests: npx contextmachines init --yes" : "";
      end(io, `Sign in to Claude Code (run claude) or Codex (run codex login), or set ANTHROPIC_API_KEY, then run npx contextmachines${deps.setUp ? " init" : ""} again. Nothing was changed.${setUpInstead}`);
      return 3;
    }
    const saved = deps.savedAi?.();
    const first = Math.max(0, ais.findIndex((a) => a.choice === saved));
    const options: Option<string>[] = ais.map((a) => ({ value: a.choice, label: a.label, hint: aiNote(a.choice) }));
    // One found: nothing to choose, so it's said, not asked.
    const ai = options.length === 1 ? options[0]! : await select(io, aiQ, options, first);
    answered(io, aiQ, [options.length === 1 ? `${ai.label} (${ai.hint})` : ai.label]);

    // The coding agent: one yes for every file init --yes writes. Only in a project: from the home
    // folder one Enter would edit the coding agents' own global files. Esc or Ctrl-C here is a stop,
    // never a no that leads on. Init asks it last, after the tests; the menu's third choice asks it alone.
    const setUp = async (planFor: StartDeps["setUp"] = deps.setUp): Promise<"done" | "no" | "stopped" | "elsewhere"> => {
      if (!inProject(cwd, deps.home)) {
        rail(io, `To set up your coding agent, run npx contextmachines init --yes --url ${publicUrl(site)} in your app's folder.`);
        return "elsewhere";
      }
      const plan = planFor?.(site, ai.value);
      if (!plan) return "done";
      const setUpQ = "Set up this project for your coding agent?";
      for (const warning of plan.warnings) rail(io, `! ${warning}`, c.yellow);
      if (!plan.changes.length) {
        answered(io, setUpQ, ["Already set up"]);
        return "done";
      }
      rail(io, "The MCP server, the skill and the map. Your own files keep what they hold:", c.dim);
      const wide = Math.max(...plan.changes.map((ch) => ch.path.length));
      for (const ch of plan.changes) railRaw(io, c.dim(oneRow(`  ${padTo(ch.verb, 6)} ${padTo(ch.path, wide)}  ${ch.why}`, room(io))));
      rail(io);
      const yes = await confirm(io, setUpQ, true).catch((error) => { if (error instanceof Stopped) return undefined; throw error; });
      if (yes === undefined) return "stopped";
      if (!yes) {
        answered(io, setUpQ, ["No: nothing written"]);
        return "no";
      }
      const done = plan.apply();
      const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
      answered(io, setUpQ, [done.failed ? `Couldn't write ${done.failed}. ${files(done.applied)} written before it.` : `Yes: ${files(done.applied)} set up`]);
      return "done";
    };
    // The GitHub workflow, written once it's wanted: never over one that's there.
    const workflow = join(cwd, WORKFLOW_PATH);
    const writeWorkflow = (words: string) => {
      mkdirSync(dirname(workflow), { recursive: true });
      writeFileSync(workflow, words, { flag: "wx" });
      const startFirst = isLocal(site)
        ? ` First, in that file, fill in the step that starts your app: in GitHub nothing answers at ${hostOf(site)} until it does, so every run would fail.`
        : "";
      rail(io, `Wrote ${link(workflow, links, cwd)}.${startFirst} Commit it with contextmachines/tests/, and add ANTHROPIC_API_KEY as a repository secret if a test needs healing (a replay needs no AI; ai-max-tokens in that file is the most tokens the AI may take).`);
    };

    // What to do, where the start can hand on to each choice: testing the site goes on below.
    if (deps.menu) {
      const use = await select(io, USE_CASE_Q, USE_CASES, 0);
      answered(io, USE_CASE_Q, [use.label]);
      if (use.value !== "test") return await elsewhere(use.value, deps.menu);
    }

    // 3. What a visitor can do.
    const host = hostOf(site);
    const spin = new LiveRow(deps.output as NodeJS.WriteStream, (frame) => `${c.dim("│")}  ${frame} ${c.dim(phaseNow)}`);
    let phaseNow = `Looking at ${host}…`;
    let suggested: { url: string; tasks: Task[]; keep?: (tasks?: Task[]) => void };
    spin.start();
    // Ctrl-C while it looks: no question is open to take it, so it's said here.
    const onStop = () => {
      spin.stop();
      stopped();
      process.exit(130);
    };
    process.once("SIGINT", onStop);
    try {
      suggested = await deps.suggest(site, ai.value, (words) => {
        phaseNow = words;
      });
    } catch (error) {
      spin.stop();
      const said = error instanceof Error ? error.message.split("\n")[0]! : String(error);
      end(io, `${c.red("✗")} Couldn't find what to test on ${safe(host)}: ${safe(redact(said), 400)} Try again, or give a goal yourself: npx contextmachines test "<what a visitor does>" --url ${publicUrl(site)}`);
      return 3;
    } finally {
      process.off("SIGINT", onStop);
      spin.stop();
    }
    const tasks = suggested.tasks.slice(0, START_MAX_TASKS);
    if (!tasks.length) {
      end(io, `The AI suggested nothing a signed-out visitor can do safely on ${safe(host)}. Give a goal yourself: npx contextmachines test "<what a visitor does>" --url ${publicUrl(site)}`);
      return 3;
    }
    const pickQ = `Here's what a visitor can do on ${safe(host)}. Pick some to test, or write your own:`;
    const OWN = tasks.length;
    const chosen = await multiselect(io, pickQ, [...tasks.map((t, i) => ({ value: i, label: safe(t.goal, 300) })), { value: OWN, label: OWN_LABEL }], { ticked: [...Array(Math.min(START_TICKED, tasks.length)).keys()], enterWord: "run" });
    const ownGoals: string[] = [];
    if (chosen.some((o) => o.value === OWN)) {
      // Your own goals, in plain words: checked the same way a typed goal is, then run with the picked ones.
      for (;;) {
        const ownQ = ownGoals.length ? "Another test? (Enter on an empty line when you're done)" : "What should work? Say what a visitor does and what they should see:";
        const goal = (await text(io, ownQ, {
          placeholder: "Search for a recipe and check the results show it",
          check: (v: string) => {
            if (!v.trim()) return ownGoals.length ? undefined : "Type a goal, or press Esc to stop.";
            const said = vagueGoal(v);
            return said.verdict === "vague" ? `That isn't a goal the tester can run (${said.why}). Say what a visitor does and what they should see.` : undefined;
          },
        })).trim();
        if (!goal) break;
        ownGoals.push(goal);
        if (ownGoals.length >= START_MAX_OWN) break;
      }
    }
    const runList: Task[] = [...tasks, ...ownGoals.map((goal) => ({ goal, area: "your own", own: true as const }))];
    const picked = [...chosen.filter((o) => o.value !== OWN).map((o) => o.value), ...ownGoals.map((_, k) => OWN + k)];
    answered(io, pickQ, picked.map((i) => `· ${safe(runList[i]!.goal, 300)}`));
    if (!picked.length) {
      end(io, "Nothing picked, so nothing ran. Run npx contextmachines again any time.");
      return 0;
    }
    suggested.keep?.(runList);

    // 4. Run them.
    const width = room(io);
    const entries: TaskEntry[] = [];
    let at = "";
    let steps = 0;
    let step = 0;
    const running = new LiveRow(deps.output as NodeJS.WriteStream, (frame) => `${c.dim("│")}  ${frame} ${c.dim(oneRow(`${at}${steps ? ` · step ${Math.max(1, step)} of ${steps}` : ""}`, width - 2))}`);
    let stoppedSaid = false;
    const hooks: GuidedHooks = {
      begin: (task, k, total) => {
        at = `${total > 1 ? `${k + 1}/${total}  ` : ""}${safe(task.goal, 200)}`;
        steps = 0;
        step = 0;
        running.start();
      },
      event: (e) => {
        if (e.type === "planned") steps = e.steps.length;
        else if (e.type === "step") step = e.n;
      },
      ended: (entry) => {
        running.stop();
        entries.push(entry);
        for (const line of resultLines(entry, c, width, links, cwd)) railRaw(io, line);
      },
      stopped: (so) => {
        running.stop();
        stoppedSaid = true;
        const kept = so.filter((e) => e.saved).length;
        rail(io);
        stopped(kept ? `Saved ${kept} test${kept === 1 ? "" : "s"}: run ${kept === 1 ? "it" : "them"} again with ${AGAIN}` : "No test was saved; the reports so far are in contextmachines/runs.");
      },
    };
    rail(io, `Running ${picked.length} test${picked.length === 1 ? "" : "s"} as a signed-out visitor · AI: ${ai.label}`, c.dim);
    let outcome: RunOutcome;
    try {
      outcome = await deps.run(suggested.url, ai.value, picked, hooks);
    } finally {
      running.stop();
    }
    if (stoppedSaid) return 130;
    if (outcome.problem && !entries.length) {
      end(io, `${c.red("✗")} ${safe(redact(outcome.problem), 600)}`);
      return outcome.exit;
    }
    rail(io);
    if (site !== deps.savedUrl()) deps.saveUrl?.(site);

    // Where the reports are, once: the folder that holds each run's report.html.
    const reported = entries.find((e) => e.report)?.report;
    const reportsLine = () => {
      if (reported) rail(io, `Reports: ${link(dirname(dirname(reported)), links, cwd)}`);
    };

    // 5. What was kept.
    const kept = entries.filter((e) => e.saved).length;
    if (!kept) {
      rail(io, "Nothing saved: a test is saved once it passes. Read the reports above, then run npx contextmachines again, or give a goal yourself.");
      reportsLine();
      if (deps.setUp) {
        rail(io);
        if ((await setUp()) === "stopped") return stopped("No agent files were written.");
      }
      end(io, nextLine(`npx contextmachines test "<what a visitor does>" --url ${publicUrl(site)}`, c));
      return outcome.exit;
    }
    rail(io, `Saved ${kept}. Run them again any time: ${AGAIN}`);
    reportsLine();
    // The workflow question ends on a blank rail row of its own.
    let railed = false;
    // Ctrl-C or Esc at the workflow question: under init a stop, so no further question is asked.
    let stoppedAt = false;
    const keptStop = "Your saved tests are kept; nothing else was written.";
    const finish = async () => {
      let next: string | undefined;
      if (deps.setUp) {
        if (stoppedAt) return stopped(keptStop);
        if (!railed) rail(io);
        const said = await setUp();
        if (said === "stopped") return stopped(keptStop);
        // Declined, or said where to do it instead: the next step isn't the setup again.
        if (said !== "done") next = `${AGAIN}, to run them again`;
      }
      end(io, nextLine(next ?? nextStep(cwd, deps.home, site), c));
      const box = starBox(c, room(io) + 4, links);
      if (box && guidedWanted({ input: deps.input, output: deps.output }, env) && colorWanted(deps.output, env)) deps.output.write(`\n${box.join("\n")}\n\n`);
      return outcome.exit;
    };
    const words = deps.workflowText?.(site);
    if (words && existsSync(join(cwd, ".git")) && !existsSync(workflow)) {
      rail(io);
      const wfQ = "Add a GitHub workflow so they run on every change?";
      // Esc or Ctrl-C here means no: the tests are already saved, so "nothing was changed" would be untrue.
      const yes = await confirm(io, wfQ, false).catch((error) => {
        if (!(error instanceof Stopped)) throw error;
        stoppedAt = true;
        return false;
      });
      if (stoppedAt && deps.setUp) return finish();
      answered(io, wfQ, [yes ? "Yes" : "No"]);
      railed = true;
      if (yes) {
        writeWorkflow(words);
        rail(io);
      }
    }
    return await finish();

    /** The menu's other choices: each hands on to what already does it, and its end is the start's. */
    async function elsewhere(use: Exclude<UseCase, "test">, routes: StartRoutes): Promise<number> {
      const shown = publicUrl(site);
      if (use === "fix") {
        end(io, `Exploring ${safe(hostOf(site))}, as npx contextmachines learn ${shown} does:`);
        return await routes.learn(site, ai.value);
      }
      if (use === "browser") {
        end(io, `Opening the app with ${safe(hostOf(site))} in its address box, as npx contextmachines ui does:`);
        return await routes.openUi(site, ai.value);
      }
      if (use === "agent") {
        const said = await setUp(routes.agentSetup);
        if (said === "stopped") return stopped();
        if (said === "elsewhere") {
          end(io, "Nothing was changed.");
          return 3;
        }
        if (said === "no") {
          end(io, "Nothing was changed.");
          return 0;
        }
        end(io, nextLine(`npx contextmachines learn ${shown}, to write the map your coding agent reads`, c));
        return 0;
      }
      // Run my tests on every change: the workflow the start offers after tests, written at once.
      const yml = deps.workflowText?.(site);
      if (!yml) {
        end(io, "This copy of Context Machines has no workflow to add. Nothing was changed.");
        return 3;
      }
      if (!existsSync(join(cwd, ".git"))) {
        end(io, "This folder isn't a git repository, so GitHub won't run it. Run npx contextmachines in your app's folder and choose this again. Nothing was changed.");
        return 3;
      }
      if (existsSync(workflow)) {
        end(io, `${link(workflow, links, cwd)} is already there. Nothing was changed.`);
        return 0;
      }
      writeWorkflow(yml);
      rail(io);
      // It runs the saved tests: where none are saved yet, testing the site comes first.
      const saved = deps.hasSavedTests ? deps.hasSavedTests() : existsSync(join(cwd, "contextmachines", "tests"));
      end(io, nextLine(saved ? "commit it and push: the tests run on every pull request" : "npx contextmachines, then Test my site, to save the tests it runs", c));
      return 0;
    }
  } catch (error) {
    if (error instanceof Stopped) return stopped();
    throw error;
  }
}
// ---------------------------------------------------------------------------------------------
// The real world: the site, the AI, the browser and the files.

/**
 * Whether the site loads for a visitor: it answers, and not with "not found" or a server error. Only
 * a GET of the page, as a browser's first visit: nothing is ever posted.
 */
export async function checkSite(url: string, fetcher: typeof fetch = fetch): Promise<SiteCheck> {
  const host = hostOf(url);
  try {
    const res = await fetcher(url, { headers: { accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(10_000) });
    void res.body?.cancel().catch(() => {});
    const landed = res.url || url;
    if (res.status === 404 || res.status === 410) return { ok: false, soft: true, problem: `${host} shows "not found" (${res.status}).` };
    if (res.status >= 500) return { ok: false, soft: true, problem: `${host} answers with a server error (${res.status}).` };
    // www. or not is the same site: only a move to another host is worth saying.
    const bare = (h: string) => h.replace(/^www\./i, "").toLowerCase();
    const moved = bare(hostOf(landed)) !== bare(host) ? `it moves to ${hostOf(landed)}` : undefined;
    // 401, 403 and 429 are often a guard against scripts that a browser gets past: it's tried.
    const guarded = res.status >= 400 ? `it answered ${res.status} here; the browser will try` : undefined;
    return { ok: true, url: landed, ...(moved || guarded ? { note: [moved, guarded].filter(Boolean).join("; ") } : {}) };
  } catch (error) {
    const timeout = error instanceof Error && /timeout|aborted/i.test(`${error.name} ${error.message}`);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
    return {
      ok: false,
      problem: timeout
        ? `${host} didn't answer in 10 seconds. Check the address, or try again once it's up.`
        : local
          ? `Nothing answers at ${host}. Start your app (npm run dev, say), then press Enter again.`
          : `Couldn't reach ${host}. Check the address and your connection, then press Enter again.`,
    };
  }
}

const AI_LABELS: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", anthropic: "Anthropic API key", openai: "OpenAI API key", google: "Gemini API key", gateway: "Vercel AI Gateway key", openrouter: "OpenRouter key", ollama: "Ollama" };

/** The workflow that runs the saved tests on every pull request: the one shipped beside the bundle, or the repository's. */
export function workflowFor(url: string, source = shippedWorkflow()): string | undefined {
  if (!source) return undefined;
  // The tests run where they were saved. A local address answers in GitHub only once the step that
  // starts the app is filled in: runStart says so after writing it.
  return readFileSync(source, "utf8").replace(/^(\s*url:) http:\/\/localhost:3000\s*$/m, `$1 ${publicUrl(url)}`);
}
/** Whether an address is this machine's own: nothing answers there in CI until the app is started. */
export function isLocal(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);
}
function shippedWorkflow(): string | undefined {
  return ["./examples/github-action/contextmachines-tests.yml", "../action/ci/workflows/contextmachines-pr.yml"].map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) => existsSync(p));
}

/** The guided start as it really runs: this terminal, this machine's AI, a real browser. */
export function liveStartDeps(version: string): StartDeps {
  const outDir = defaultOut();
  const testsDir = join(outDir, "tests");
  const saved: { url?: string; ai?: string; model?: string } = (() => {
    try {
      return readProjectConfig();
    } catch {
      return {};
    }
  })();
  const theAi = async (choice: string) => {
    const { pickAi } = await import("./ai.ts");
    const { guardSpend, readCap, unattended } = await import("./providers/spend.ts");
    const ai = pickAi(choice, saved.ai === choice ? saved.model : undefined);
    const kept = guardSpend(ai, readCap({}), { unattended: unattended() });
    if ("refuse" in kept) throw new Error(kept.refuse);
    if (!kept.ai) throw new Error("that AI isn't set up here.");
    return kept.ai;
  };
  return {
    input: process.stdin,
    output: process.stdout,
    version,
    savedUrl: () => saved.url,
    savedAi: () => saved.ai,
    checkSite: (url) => checkSite(url),
    findAis: async () => {
      return (await detectAi()).filter((a) => a.choice !== "none").map((a) => ({ choice: a.choice, label: AI_LABELS[a.choice] ?? a.label }));
    },
    suggest: async (url, choice, phase) => {
      const ai = await theAi(choice);
      const { launch } = await import("../packages/scanner/src/tester/record.ts");
      const { lookAt } = await import("../packages/scanner/src/tester/look.ts");
      const { savedGoals, suggestTasks, suggestedPathFor, writeSuggested } = await import("./test-tasks.ts");
      const browser = await launch(false);
      try {
        const look = await lookAt(url, { browser });
        const from = look.movedFrom ? look.url : url;
        phase("Asking the AI what a visitor would do…");
        const tasks = (await suggestTasks(ai, look, savedGoals(testsDir, from))).slice(0, START_MAX_TASKS);
        // Kept where `test --pick` reads it, so the run is the one --pick does; written once picked.
        const keep = (final?: Task[]) => writeSuggested(suggestedPathFor(outDir, from), from, final ?? tasks, look.movedFrom?.url);
        return { url: from, tasks, keep };
      } finally {
        await browser.close().catch(() => {});
      }
    },
    run: async (url, choice, picked, hooks) => {
      const ai = await theAi(choice);
      const { runFromUrl } = await import("./test-tasks.ts");
      const { masker, DEFAULTS } = await import("../packages/scanner/src/tester/run.ts");
      const { reloadCheckOff, varsFromEnv } = await import("./test-command.ts");
      const vars = varsFromEnv(process.env);
      let problem: string | undefined;
      const identity = projectIdentity();
      const exit = await runFromUrl({
        url, outDir, testsDir, ai, vars, mask: masker(vars), out: process.stdout, c: colors(false), json: false,
        maxActions: DEFAULTS.maxActions, allowHosts: [], headed: false, noCache: false, suggest: false, all: false, explore: false,
        pick: picked.map((i) => i + 1).join(","), ...(identity ? { identity } : {}), ...(reloadCheckOff(undefined) ? { noReloadCheck: true } : {}),
        usage: (said) => ((problem = said), 2),
        couldNot: (said) => ((problem = said), 3),
        guided: hooks,
      });
      return { exit, ...(problem ? { problem } : {}) };
    },
    saveUrl: (url) => saveAddress(process.cwd(), url),
    workflowText: (url) => workflowFor(url),
    hasSavedTests: () => existsSync(testsDir),
    intro: async (io, env) => (introWanted(io, env) ? playIntro(io) : "off"),
    menu: {
      learn: (site, ai) => ownCommand(menuArgs("learn", site, ai)),
      agentSetup: (site, ai) => agentSetupFor(process.cwd(), site, ai),
      openUi: (site, ai) => ownCommand(menuArgs("ui", site, ai)),
    },
  };
}

/**
 * The arguments the menu's learn and ui are run with: the site as it was typed, never the redacted
 * address that is printed (a token, a sign-in or an id in it is part of where to go).
 */
export function menuArgs(command: "learn" | "ui", site: string, ai: string): string[] {
  return command === "learn" ? ["learn", site, "--ai", ai] : ["ui", "--url", site, "--ai", ai];
}

/**
 * One of this CLI's own commands, run as typed, in this terminal; its exit code back. Ctrl-C reaches
 * it on its own (each says what it kept), so this one waits for it instead of stopping first.
 */
export function ownCommand(args: readonly string[], cli = process.argv[1]!): Promise<number> {
  return new Promise((done) => {
    const wait = () => {};
    process.on("SIGINT", wait);
    const child = spawn(process.execPath, [cli, ...args], { stdio: "inherit" });
    const over = (code: number) => {
      process.off("SIGINT", wait);
      done(code);
    };
    child.on("error", () => over(3));
    child.on("close", (code, signal) => over(code ?? (signal === "SIGINT" ? 130 : 3)));
  });
}
