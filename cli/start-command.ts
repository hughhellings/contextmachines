/**
 * The guided start: `npx contextmachines` with nothing after it, in a real terminal, `npx contextmachines start`,
 * or `npx contextmachines init` there. One first run on one rail:
 *
 *   1. the site, checked that it loads (the saved one first, else an app answering in this folder)
 *   2. the AI that runs it (what's found here, the free one first)
 *   3. "What do you want to know or do on <host>?": a box to type in, with up to 3 suggestions under it (a question
 *      the page answers first, then how to do what a visitor would do there); Enter on an empty box takes the one
 *      picked. The words go where ask sends them (ask-command.ts askWay): a question to a proven answer, "how to …"
 *      to a guide; the plain words of a route (find what's broken, set up my coding agent, run tests on every
 *      change, open it in my browser) hand on to StartRoutes instead
 *   4. a question as the run reads it, then its plan as soon as it's made, then the run (the `test --pick` path)
 *   5. one result: the ANSWER of a question or why there is none, or the guide's verdict and paths, and the report
 *   6. in a project, "Let your coding agent use this?": init's MCP entries, skill and map line, ticked for
 *      the agents found here, the changes listed, then one "Apply?"
 *   7. a GitHub workflow, after a yes; then one "Next:" line (ask it again) and, once something was saved, a star box
 *
 * It runs as a visitor, signed out, under the same safety rules as `test --url`: the site is never
 * posted to. Esc or Ctrl-C at any point stops, saying what was kept. Anything else (a pipe, CI,
 * NO_COLOR, an agent) gets the plain help instead: questions need a person at a terminal.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { answered, confirm, end, multiselect, oneRow, RAIL, rail, railRaw, room, select, Stopped, text, title, type Io, type Option, type PromptInput, type PromptOutput } from "./prompts.ts";
import { ASK_NEITHER, askWay } from "./ask-command.ts";
import { questionOf } from "../packages/scanner/src/tester/answer.ts";
import { publicUrl, redact, startUrl } from "./report.ts";
import { addressProblem, agentOfferFor, agentSetupFor, answeringHere, detectAi, projectIdentity, readProjectConfig, saveAddress, savedAddress } from "./init.ts";
import { agentCalling, colors, colorWanted, fit, LiveRow, linked, linksWanted, padTo, safe, type Colors, type Links } from "./term.ts";
import { introWanted, playIntro, type IntroEnd } from "./intro.ts";
import type { AgentOffer, AgentSetup } from "./init.ts";
import type { GuidedHooks, Task, TaskEntry } from "./test-tasks.ts";
import type { GuideDone } from "./guide-command.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { defaultOut, inProject } from "./where.ts";
import { vagueGoal } from "../packages/scanner/src/tester/goalcheck.ts";

export const START_ABOUT =
  "One first run, in a terminal. It asks for your site (checked that it loads: the saved one, or the app answering in this folder, comes first) and the AI to use (not asked when only one is found), then what you want to know or do there, with a few suggestions under the box: a question a visitor would ask first, then how to do what they'd do. Enter on an empty box takes the one picked. A question gets an ANSWER only when the page's own words prove it, or why not, with the report that proves it; \"how to …\" gets a step-by-step guide, proven on the live site, as ask does. A question that's answered is saved, to ask again any time. In a project, it then offers to let your coding agent use it (the MCP server, the skill and a line in AGENTS.md or CLAUDE.md, ticked for the agents found here), lists the changes and asks once before writing. Last, it can add a GitHub workflow. In the box you can also ask in plain words to find what's broken (as learn does), set up my coding agent, run tests on every change, or open it in my browser (as ui does). npx contextmachines init in a terminal is the same. It asks only in a terminal: in a pipe, CI, with NO_COLOR or from a coding agent, plain npx contextmachines prints the help.";
export const START_EXIT_MEANINGS: [number, string][] = [
  [0, "a proven answer, or a guide proven or walked; for find what's broken and open it in my browser, learn's and ui's own exit codes"],
  [1, "a question's run or a guide's route failed"],
  [2, "no terminal to ask in: a pipe, CI, NO_COLOR or a coding agent"],
  [3, "it couldn't go on: no AI found, the site didn't load, nothing could be suggested, or what you asked for can't be done here (not a project or git folder)"],
  [4, "not proven: no answer the page proves, a guide not proven, or it wasn't run"],
  [130, "stopped with Esc or Ctrl-C"],
];
/** A suggestion under the box (D9): how to do a thing a visitor would do there, written as a guide. */
export const guideOffer = (goal: string) => `How to ${lowerFirstWord(goal)}`;
/** "Search for a recipe" → "search for a recipe"; a name ("GitHub", "Acme") keeps its capitals. */
const lowerFirstWord = (s: string) => (/^[A-Z][a-z]*(?![\p{L}\p{N}])/u.test(s) && !/^I\b/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
/** Most suggestions kept for the run (`test --pick`), questions first, and most shown under the box. */
export const START_MAX_TASKS = 4;
export const START_MAX_OFFERS = 3;
export const WORKFLOW_PATH = ".github/workflows/contextmachines.yml";
const AGAIN = "npx contextmachines test";

/** Whether the guided start may ask: a person at a terminal, with no CI, NO_COLOR, dumb terminal or agent. */
export function guidedWanted(io: { input: { isTTY?: boolean }; output: { isTTY?: boolean } }, env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(io.input.isTTY) && Boolean(io.output.isTTY) && !env.CI && !env.NO_COLOR && env.TERM !== "dumb" && !agentCalling(env);
}

/**
 * Whether `init` opens the guided start: init with nothing after it, or with only an address (`--url <address>`
 * or the address alone), for a person at a terminal, not in CI, a dumb terminal or a coding agent. NO_COLOR only
 * takes the colour away. Anything else (--yes, --help, a word that isn't an address, a pipe) keeps init's own setup.
 */
export function initOpensStart(args: readonly string[], io: { input: { isTTY?: boolean }; output: { isTTY?: boolean } }, env: NodeJS.ProcessEnv = process.env): boolean {
  const only = args.length === 0 || initUrl(args) !== undefined;
  return only && Boolean(io.input.isTTY) && Boolean(io.output.isTTY) && !env.CI && env.TERM !== "dumb" && !agentCalling(env);
}

/** The address init was given, when that's all it was given and it is one: `--url <address>`, `--url=<address>` or the address alone. */
export function initUrl(args: readonly string[]): string | undefined {
  const given = args.length === 2 && args[0] === "--url" ? args[1] : args.length === 1 && args[0]!.startsWith("--url=") ? args[0]!.slice(6) : args.length === 1 && !args[0]!.startsWith("-") ? args[0] : undefined;
  // One that carries a sign-in or a token is left to init's own refusal: the config is committed.
  return given && startUrl(given) && !addressProblem(given) ? given : undefined;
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
  /** Opened by init: its words name init. */
  init?: boolean;
  /** The address given on the command line (init --url): checked, and not asked when it loads. */
  givenUrl?: string;
  /** The address init saved, to offer first. */
  savedUrl(): string | undefined;
  /** An app answering now from this folder, offered when nothing is saved (init's own finding). */
  localSite?(): Promise<string | undefined>;
  /** The AI init saved, to choose first when it's found. */
  savedAi?(): string | undefined;
  checkSite(url: string): Promise<SiteCheck>;
  findAis(): Promise<FoundAi[]>;
  /**
   * Looks at the site and asks the AI for tasks and questions; `phase` says what it's doing. The address the tasks
   * run from comes back, and `keep`, which writes the list where `test --pick` reads it: called only once the pick is
   * answered, so stopping before then leaves the project as it was.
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
   * The coding-agent step, after the result: what can be set up for this site and AI, ticked for the agents found
   * here (`signedIn`: the AIs found, by their --ai choice). Without it the step isn't offered.
   */
  setUp?(site: string, ai: string, signedIn: readonly string[]): AgentOffer | undefined;
  /**
   * The other things the start can do, said in plain words in the box of step 3 (routeIntent). Without it what's
   * written there is always a test.
   */
  menu?: StartRoutes;
  /**
   * Writes a guide for "how to …" on the site (guide-command.ts), as `guide "<how>" --url <site> --ai <ai>` does,
   * signed out: what it wrote, or why it couldn't. Without it no guide is offered.
   */
  guide?(url: string, ai: string, how: string): Promise<{ exit: number; done?: GuideDone; problem?: string }>;
  /**
   * Reads a typed goal once into its plain line (goal-line.ts), as `test` does: the goal to run, and the line to say
   * under it ("I read this as: …") when it differs from what was typed. Without it goals run as typed.
   */
  readGoal?(typed: string, url: string, ai: string): Promise<{ goal: string; shown?: string }>;
}

/** What each route of the box hands on to: the commands that already do it. */
export interface StartRoutes {
  /** Find what's broken: explore the site and write the fix list, as `learn <site> --ai <ai>` does. Its exit code is the start's. */
  learn(site: string, ai: string): Promise<number>;
  /** Set up my coding agent: what init --yes writes for coding agents, keeping the files that are there. */
  agentSetup(site: string, ai: string): AgentSetup | undefined;
  /** Use it in my browser: the app on this machine, as `ui --url <site> --ai <ai>`. Its exit code is the start's. */
  openUi(site: string, ai: string): Promise<number>;
}

/** Where the plain words typed in the box go: one of the other routes, or "test" for none (ask decides the rest). */
export type Intent = "learn" | "agent" | "workflow" | "ui" | "test";
/** The box of step 3, as asked of <host>, its example, and the keys said under its suggestions. */
export const askQuestion = (host: string) => `What do you want to know or do on ${host}?`;
export const ASK_PLACEHOLDER = "Ask a question, or say how to do something";
export const ASK_HINT = "↑/↓ to pick one, or type your own · Enter to ask";

// The words of each route. The whole answer must be the request (anchored), so a test goal that only
// mentions a word ("check the GitHub link in the footer opens") stays a test. Words that are also
// everyday goals on some site ("launch the app", "list issues", "add an agent", "check every commit")
// are left out: those go to a test, which only looks, and never to a route that writes a file or
// explores the whole site.
// Where: the whole site, never one page ("check for errors on the page" is a test of that page).
const ON_SITE = String.raw`(?: (?:on|in|with|across|of|for|through|around) (?:it|this|everything|all (?:the )?pages|every page|(?:the|my|this|our) (?:whole |entire )?(?:site|website|app|pages)|\x00))`;
const SITE = `${ON_SITE}?`;
// What's wrong. "issues" only with the site after it ("issues on my site"): an issue tracker lists issues.
const BROKEN = String.raw`broken (?:things|stuff|links|pages|bits|images|buttons|forms)|dead links`;
const PROBLEMS = String.raw`(?:(?:the |any |all |some |all the |my |its )?(?:bugs|problems|errors|faults|${BROKEN})|what(?:'s| is) (?:broken|wrong)|anything (?:broken|wrong)|whatever(?:'s| is) broken)`;
const ISSUES = String.raw`(?:the |any |all |some |all the )?issues (?:on|in|with|across) (?:it|this|(?:the|my|this|our) (?:whole |entire )?(?:site|website|app)|\x00)`;
const HUNT = String.raw`(?:find|find and fix|hunt(?: for| down)?|look for|check for|scan for|spot|catch|tell me)`;
const WHOLE = String.raw`(?:it|this|everything|(?:the|my|this|our) (?:whole |entire )?(?:site|website|app)|\x00)`;
// Coding agents by name: never a bare "agent", "claude" or "a cursor", which are things on other sites.
const AGENTS = String.raw`(?:(?:my|the|our) )?(?:claude code|codex|windsurf|cline|copilot|github copilot|gemini(?: cli)?|vs ?code|agents\.md|claude\.md|(?:ai )?coding (?:agents?|assistant)|mcp(?: server)?)|(?:my )?cursor(?: ide| editor)?|my (?:ai )?agent`;
const EVENTS = String.raw`(?:changes?|push(?:es)?|commits?|pull requests?|prs?|merges?|deploys?|deployments?|releases?)`;
const TESTS = String.raw`(?: (?:it|them|my tests|the tests|tests|my site|the site|everything))?(?: automatically)?`;
const CI = String.raw`(?:ci|a ci|the ci|ci workflow|ci tests|continuous integration|github actions?|(?:a |the )?(?:github )?(?:workflow|action))`;
// This tool's own app, in the browser: never a bare "the app", a button on many sites ("Launch App").
const BROWSER = String.raw`(?:my |the |a )?(?:(?:web )?browser|web view|webview|web ui)`;
const OURS = String.raw`(?:gui|web ui|web interface|web view|webview|browser app|browser ui|contextmachines(?: app| ui)?|context machines(?: app| ui)?|the tester(?:'s)?(?: app| ui)?|point[ -]and[ -]click(?: (?:app|ui|version|mode|tool))?)`;
const INTENTS: [Exclude<Intent, "test">, RegExp][] = [
  ["learn", new RegExp(String.raw`^(?:${HUNT} (?:${PROBLEMS}${SITE}|${ISSUES})|${PROBLEMS}${ON_SITE}|what(?:'s| is) (?:broken|wrong)(?: (?:on|in|with) ${WHOLE})?|(?:is )?(?:there )?anything (?:broken|wrong)${SITE}|are there (?:any )?(?:bugs|problems|errors|${BROKEN})${SITE}|(?:check|scan|test) ${WHOLE} for ${PROBLEMS}|(?:explore|audit|crawl|scan)(?: ${WHOLE})?(?: and ${HUNT} ${PROBLEMS})?|(?:check|test) (?:everything|it all|all (?:the )?pages|every page|(?:the|my) (?:whole|entire) (?:site|website|app))|(?:make|write|build|give me|get|show me)(?: me)? (?:a |the |my )?fix ?list|(?:the |a )?fix ?list|bug ?hunt(?:ing)?${SITE})$`)],
  ["agent", new RegExp(String.raw`^(?:(?:set up|setup|connect|hook up|hook|add|install|configure|wire up|integrate|link|plug in|use)(?: (?:it|this|contextmachines|context machines))?(?: (?:with|to|for|into|in|up to|up with))? (?:${AGENTS})(?: (?:files|setup|integration|config|server))?(?: (?:for me|here|in this (?:project|folder|repo)|for (?:this|my) (?:project|repo|app)))?|(?:${AGENTS}) (?:setup|set up|files|integration))$`)],
  ["workflow", new RegExp(String.raw`^(?:run${TESTS} (?:(?:on|for|at|after|with|in) )?(?:every|each|all|any) ${EVENTS}|(?:on|after) (?:every|each) ${EVENTS}|(?:run|test)${TESTS} on (?:every |each )?push(?:es)?|(?:(?:set up|setup|add|use|make|create|run${TESTS}(?: in| on| with)?) )?${CI}(?: (?:for me|workflow))?|add (?:it |them |my tests |the tests |this )?to (?:ci|github actions?|my ci|the ci)|automate (?:it|them|my tests|the tests|tests)|run (?:them|my tests|the tests|tests) automatically)$`)],
  ["ui", new RegExp(String.raw`^(?:(?:open|use|show|run|launch|start|see|view|show me)(?: (?:it|this|contextmachines|context machines|the tester|the app|this app|the contextmachines app))? (?:in|on|with|from|through) ${BROWSER}|(?:open|use|show|launch|start|give me|show me|see)(?: (?:the|a|an))? ${OURS}|point[ -]and[ -]click(?: (?:app|ui|version|mode))?)$`)],
];

/** Said after "I read this as: …" under a typed question (StartDeps.readGoal). */
export const READ_AS_WORDS = "Not right? Press Esc: nothing has run yet.";
/** Said beside the live row while a typed question is read into its line. */
export const READING_WORDS = "Reading your question…";
/** The dim line said before a route is handed on to: what it's doing. */
const ROUTE_WORDS: Record<Exclude<Intent, "test">, (host: string) => string> = {
  learn: (host) => `Exploring ${host} to find what's broken…`,
  agent: () => "Setting up your coding agent…",
  workflow: () => "A GitHub workflow, so your tests run on every change.",
  ui: (host) => `Opening ${host} in the app in your browser…`,
};

/** Words before or after a request that change nothing: "please", "I want to", "for me". */
const POLITE_HEAD = /^(?:(?:please|pls|just|can you|could you|would you|will you|help me|let me|let's|lets|i want to|i wanna|i'd like to|i would like to|i need to|i want you to|i'd like you to|go ahead and|ok|okay|now|so)\s+)+/;
const POLITE_TAIL = /(?:\s+(?:please|pls|for me|now|thanks|thank you))+$/;

/**
 * Where the plain words typed in the box go. No AI: the same words give the same
 * route every time. A route is taken only when the whole answer asks for it (a short request, the
 * route's words most of it); anything else is "test": none of them.
 */
export function routeIntent(typed: string, site?: string): Intent {
  let s = typed.toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u2010-\u2014]/g, "-").replace(/\s+/g, " ").trim();
  s = s.replace(/[.!?…]+$/u, "").trim();
  // Spellings that change nothing: "set-up", "whats".
  s = s.replace(/\bset-up\b/g, "set up").replace(/\bwhats\b/g, "what's");
  // The site being tested, by its address ("find bugs on example.com"): only that one, never another.
  const own = siteNames(site);
  if (own.length) s = s.replace(/(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d+)?\/?(?=$|[\s,])/g, (m) => (own.includes(m.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "")) ? "\x00" : m));
  for (let before = ""; before !== s; ) {
    before = s;
    s = s.replace(POLITE_HEAD, "").replace(POLITE_TAIL, "").replace(/[,.!?]+$/, "").trim();
  }
  if (!s || s.length > 80) return "test";
  for (const [intent, words] of INTENTS) if (words.test(s)) return intent;
  return "test";
}

/** The names a person may give the site being tested: its host, with or without www. */
function siteNames(site: string | undefined): string[] {
  if (!site) return [];
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(site) ? site : `http://${site}`);
    const host = u.host.toLowerCase().replace(/^www\./, "");
    const name = u.hostname.toLowerCase().replace(/^www\./, "");
    return host === name ? [host] : [host, name];
  } catch {
    return [];
  }
}

/** An address as the person sees it: the origin alone when that's all it is. */
const addressOf = (url: URL) => (url.pathname === "/" && !url.search && !url.hash ? url.origin : String(url));
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** A path as it's shown: relative to here when inside it, with this OS's separators ("\\" on Windows); else the whole path. */
export function nearPath(path: string, cwd: string): string {
  const rel = relative(cwd, path);
  return rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : path;
}

/** A path or address that opens when clicked, where the terminal takes links; else as it is. */
function link(path: string, links: Links | undefined, cwd: string): string {
  return links ? linked(links.file(path), nearPath(path, cwd)) : nearPath(path, cwd);
}

/** The one thing to do next, at the end of a first run: ask it again, as the ask command does. */
export function askNext(typed: string, site: string): string {
  return `npx contextmachines ask "${safe(typed, 200).replace(/"/g, "'")}" --url ${publicUrl(site)}, to ask again`;
}
const nextLine = (command: string, c: Colors) => `Next: ${c.cyan(command)}`;

export const STAR_URL = "https://github.com/hughhellings/contextmachines";
/**
 * The quiet ask for a star at the end of a guided start that saved something: one dim line, its star in
 * amber, or nothing in a terminal too narrow for it. Only ever drawn for a person at a terminal with colour
 * (runStart checks): never in a pipe, CI or NO_COLOR.
 */
export function starLine(c: Colors, columns: number, links?: Links): string | undefined {
  const shown = STAR_URL.replace(/^https:\/\//, "");
  const ask = "Like it? Star Context Machines on GitHub:";
  if (3 + ask.length + 1 + shown.length >= columns) return undefined;
  return `${c.yellow("★")}  ${c.dim(ask)} ${c.cyan(links ? linked(STAR_URL, shown) : shown)}`;
}

/** A found AI's note: what it costs to use. */
export function aiNote(choice: string): string {
  if (choice === "claude-code" || choice === "codex") return "found · no key, no bill";
  if (choice === "ollama") return "found · runs on this machine";
  return "found · API key, billed per use";
}

/** A result as the first run shows it, its answer aside: a passed question's ANSWER gets lines of its own (answerLines). */
const withoutAnswer = ({ answer: _answer, ...rest }: TestResult): TestResult => rest;

/**
 * The flow. Gives back the exit code and never exits by itself, except at Ctrl-C while the test runs,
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
  title(io, `contextmachines ${deps.version}`, "· ask any site, get proven answers and guides");
  if (intro === "stopped") return stopped();

  const workflow = join(cwd, WORKFLOW_PATH);
  try {
    // 1. The site: given (init --url), saved, answering in this folder, or typed.
    const siteQ = "Which site?";
    let refused: string | undefined;
    let refusedWhy = "";
    let note = "";
    let site = "";
    const loads = async (typed: string): Promise<string | undefined> => {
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
    };
    // An address given on the command line that loads isn't asked again; a soft problem with it is meant.
    if (deps.givenUrl && (await loads(deps.givenUrl)) && refused) await loads(deps.givenUrl);
    if (!site) {
      // An app answering here is offered only in a project: from the home folder it would be another project's.
      const local = inProject(cwd, deps.home) ? await deps.localSite?.().catch(() => undefined) : undefined;
      const initial = deps.givenUrl ?? deps.savedUrl() ?? local ?? "";
      await text(io, siteQ, { initial, placeholder: "https://yoursite.com", hint: "A live site, a staging one, or localhost:3000", working: "Checking it loads…", check: loads });
    }
    answered(io, siteQ, [site], [note]);

    // 2. The AI.
    const aiQ = "Which AI should do the work?";
    const ais = await deps.findAis();
    if (!ais.length) {
      answered(io, aiQ, ["None found on this machine."]);
      const setUpInstead = deps.init ? " To set the folder up without tests: npx contextmachines init --yes" : "";
      end(io, `Sign in to Claude Code (run claude) or Codex (run codex login), or set ANTHROPIC_API_KEY, then run npx contextmachines${deps.init ? " init" : ""} again. Nothing was changed.${setUpInstead}`);
      return 3;
    }
    const saved = deps.savedAi?.();
    const first = Math.max(0, ais.findIndex((a) => a.choice === saved));
    const options: Option<string>[] = ais.map((a) => ({ value: a.choice, label: a.label, hint: aiNote(a.choice) }));
    // One found: nothing to choose, so it's said, not asked.
    const ai = options.length === 1 ? options[0]! : await select(io, aiQ, options, first);
    answered(io, aiQ, [options.length === 1 ? `${ai.label} (${ai.hint})` : ai.label]);

    // 3. Ask one thing: a question a visitor would ask first, then how to do what they'd do, or your own words.
    const host = hostOf(site);
    const spin = new LiveRow(deps.output as NodeJS.WriteStream, (frame) => `${c.dim(RAIL)}  ${frame} ${c.dim(phaseNow)}`);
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
      end(io, `${c.red("✗")} Couldn't look at ${safe(host)}: ${safe(redact(said), 400)} Try again, or ask it yourself: npx contextmachines ask "<a question, or how to …>" --url ${publicUrl(site)}`);
      return 3;
    } finally {
      process.off("SIGINT", onStop);
      spin.stop();
    }
    const offered = [...suggested.tasks.filter((t) => t.question), ...suggested.tasks.filter((t) => !t.question)].slice(0, START_MAX_TASKS);
    const questions = offered.filter((t) => t.question);
    // How to do what a visitor would do there, only where a guide can be written (D9).
    const hows = deps.guide ? offered.filter((t) => !t.question).map((t) => safe(guideOffer(t.goal), 300)) : [];
    // A question first, then a how-to, in turn.
    const offers = Array.from({ length: Math.max(questions.length, hows.length) }, (_, i) => [questions[i] ? safe(questions[i]!.goal, 300) : undefined, hows[i]]).flat().filter((o): o is string => Boolean(o)).slice(0, START_MAX_OFFERS);
    const tryQ = askQuestion(safe(host));
    /** Where the words go: ask's way, a question when no guide can be written here and they read as one. */
    const wayOf = (v: string) => {
      const way = askWay(v);
      return way === "guide" && !deps.guide ? (questionOf(v) ? "answer" : undefined) : way;
    };
    // Your own words or a suggestion: the plain words of a route go there; anything else goes where ask sends it.
    let route = "test" as Intent;
    const typed = (await text(io, tryQ, {
      placeholder: ASK_PLACEHOLDER,
      suggestions: offers,
      ...(offers.length ? { hint: ASK_HINT } : {}),
      check: (v: string) => {
        route = deps.menu ? routeIntent(v, site) : "test";
        if (route !== "test") return undefined;
        if (!v) return "Type a question, or how to do something; or press Esc to stop.";
        const way = wayOf(v);
        if (!way) return ASK_NEITHER;
        return way === "answer" ? goalCheck(v) : undefined;
      },
    })).trim();
    if (route !== "test" && deps.menu) {
      answered(io, tryQ, [safe(typed, 300)], [c.dim(ROUTE_WORDS[route](safe(host)))]);
      return await elsewhere(route, deps.menu);
    }
    if (wayOf(typed) === "guide" && deps.guide) return await guideRun(typed, deps.guide);
    // A question: one suggested runs as suggested; your own is read into its line first, as test reads it.
    let task = questions.find((t) => safe(t.goal, 300) === typed);
    let readAs: string[] = [];
    if (!task) {
      const read = await readOwn(typed);
      // Read into a line that isn't a question: it runs as typed, so a question is never run as a test.
      const goal = questionOf(read.goal) ? read.goal : typed;
      task = { goal, area: "your own", own: true, question: true, ...(goal !== typed ? { typed } : {}) };
      readAs = read.shown && goal !== typed ? [c.dim(`${safe(read.shown, 300)} ${READ_AS_WORDS}`)] : [];
    }
    answered(io, tryQ, [safe(task.own ? (task.typed ?? task.goal) : task.goal, 300)], readAs);
    const asked = task;
    const runList = task.own ? [...offered, task] : offered;
    const runIndex = runList.indexOf(task);
    suggested.keep?.(runList);

    // 4. Run it: the plan as soon as it's made, then its result (run-tree.ts), the engine loaded only now.
    const { taskTree } = await import("./test-tasks.ts");
    const tree = await import("./run-tree.ts");
    const { answerLines, linkLines } = await import("./result-view.ts");
    const width = room(io);
    const runUrl = suggested.url;
    let entry: TaskEntry | undefined;
    let steps = 0;
    let step = 0;
    let planShown = false;
    const running = new LiveRow(deps.output as NodeJS.WriteStream, (frame) => `${c.dim(RAIL)}  ${frame} ${c.dim(oneRow(steps ? `step ${Math.max(1, step)} of ${steps}` : "Planning…", width - 2))}`);
    let stoppedSaid = false;
    const hooks: GuidedHooks = {
      begin: () => running.start(),
      event: (e) => {
        if (e.type === "planned") {
          steps = e.steps.length;
          // The plan once, before the first step's result: what it will do, in its own few words.
          if (!planShown && steps) {
            planShown = true;
            running.log([`${c.dim(RAIL)}  ${c.dim("Plan")}`, ...e.steps.map((s, i) => `${c.dim(RAIL)}    ${c.dim(oneRow(`${i + 1}. ${safe(s.title, 200)}`, width - 2))}`)].join("\n"));
          }
        } else if (e.type === "step") step = e.n;
      },
      ended: (done) => {
        running.stop();
        entry = done;
      },
      stopped: (so) => {
        running.stop();
        stoppedSaid = true;
        rail(io);
        stopped(so.some((e) => e.saved) ? `Saved the test: run it again with ${AGAIN}` : "No test was saved; the report so far is in contextmachines/runs.");
      },
    };
    rail(io, `Running it as a signed-out visitor · AI: ${ai.label}`, c.dim);
    let outcome: RunOutcome;
    try {
      outcome = await deps.run(runUrl, ai.value, [runIndex], hooks);
    } finally {
      running.stop();
    }
    if (stoppedSaid) return 130;
    if (outcome.problem && !entry) {
      end(io, `${c.red("✗")} ${safe(redact(outcome.problem), 600)}`);
      return outcome.exit;
    }

    // 5. The result: its verdict line (and one reason), a passed question's ANSWER, and the report that proves it.
    const kept = Boolean(entry?.saved);
    if (entry) {
      const t = taskTree(entry, hostOf(runUrl));
      const answer = entry.result?.verdict === "pass" && entry.result.answer ? entry.result : undefined;
      const shownHere = (p: string) => nearPath(p, cwd);
      const lines = [...tree.testLines(answer ? { ...t, result: withoutAnswer(answer) } : t, c, width), ...(answer ? answerLines(answer, c, width) : []), ...(entry.report ? linkLines({ report: entry.report }, shownHere, c, links) : [])];
      for (const line of lines) railRaw(io, line.slice(2));
      rail(io);
    }
    if (kept) rail(io, `Saved: ${AGAIN} runs it again with no AI`, c.dim);
    return await afterResult(kept, askNext(asked.typed ?? asked.goal, site), outcome.exit);

    /** 6 to 8, after a result (an answer's or a guide's): the coding agent, the workflow once a test is saved, and one Next line. */
    async function afterResult(kept: boolean, next: string, exit: number): Promise<number> {
      const keptStop = kept ? "Your saved test is kept; no files were changed." : "No files were changed.";

      // 6. The coding agent: only in a project, since from the home folder it would edit the agents' own global files.
      const offer = deps.setUp && inProject(cwd, deps.home) ? deps.setUp(site, ai.value, ais.map((a) => a.choice)) : undefined;
      // Without that step the address is kept for next time here; with it, only on Apply (its config change). Never
      // a sign-in or a token in it: the config is committed.
      const toSave = savedAddress(site);
      if (!offer && toSave !== deps.savedUrl()) deps.saveUrl?.(toSave);
      if (offer) {
        const agentQ = "Let your coding agent use this?";
        try {
          rail(io);
          const chosen = offer.options.length ? await multiselect(io, agentQ, offer.options.map(({ value, label, hint }) => ({ value, label, ...(hint ? { hint } : {}) })), { ticked: offer.options.flatMap((o, i) => (o.ticked ? [i] : [])), none: true }) : [];
          const picks = offer.options.filter((o) => chosen.some((ch) => ch.value === o.value));
          // All set up already: the config's address and AI may still be new, and are listed and applied as any change.
          const plan = picks.length || !offer.options.length ? offer.plan(picks.map((o) => o.value)) : undefined;
          if (!plan) answered(io, agentQ, ["None: no files written"]);
          else {
            answered(io, agentQ, [offer.options.length ? picks.map((o) => o.short).join(", ") : "Already set up"]);
            for (const warning of plan.warnings) rail(io, `! ${warning}`, c.yellow);
            if (!plan.changes.length) {
              if (offer.options.length) answered(io, "Nothing to change: it's set up already", []);
            } else {
              const wide = Math.max(...plan.changes.map((ch) => ch.path.length));
              answered(io, "Changes:", [], plan.changes.map((ch) => fit(`${padTo(ch.verb, 6)} ${padTo(ch.path, wide)}  ${c.dim(ch.why)}`, width)));
              const applyQ = "Apply?";
              if (!(await confirm(io, applyQ, true))) answered(io, applyQ, ["No: nothing written"]);
              else {
                const done = plan.apply();
                const changes = (n: number) => `${n} change${n === 1 ? "" : "s"}`;
                answered(io, done.failed ? `Couldn't write ${done.failed}. ${changes(done.applied)} made before it.` : `Applied ${changes(done.applied)}`, []);
              }
            }
          }
        } catch (error) {
          if (error instanceof Stopped) return stopped(keptStop);
          throw error;
        }
      }

      // 7. The GitHub workflow, once a test is saved for it to run. Esc or Ctrl-C here means no: the test is already saved.
      const words = kept ? deps.workflowText?.(site) : undefined;
      if (words && existsSync(join(cwd, ".git")) && !existsSync(workflow)) {
        const wfQ = "Add a GitHub workflow so it runs on every change?";
        const yes = await confirm(io, wfQ, false).catch((error) => {
          if (error instanceof Stopped) return false;
          throw error;
        });
        answered(io, wfQ, [yes ? "Yes" : "No"]);
        if (yes) {
          writeWorkflow(words);
          rail(io);
        }
      }

      // 8. One next step.
      end(io, nextLine(next, c));
      const star = kept ? starLine(c, room(io) + 4, links) : undefined;
      if (star && guidedWanted({ input: deps.input, output: deps.output }, env) && colorWanted(deps.output, env)) deps.output.write(`\n${star}\n\n`);
      return exit;
    }

    /** A how-to asked at step 3: written as `guide` does, its verdict and paths on the rail, then the rest of the flow. */
    async function guideRun(how: string, write: NonNullable<StartDeps["guide"]>): Promise<number> {
      answered(io, tryQ, [safe(how, 300)]);
      rail(io, `Writing it as a signed-out visitor · AI: ${ai.label}`, c.dim);
      const wrote = await write(suggested.url, ai.value, how);
      if (!wrote.done) {
        end(io, `${c.red("✗")} ${safe(redact(wrote.problem ?? "The guide couldn't be written."), 600)}`);
        return wrote.exit;
      }
      const { guideLines } = await import("./guide-command.ts");
      const shownHere = (p: string) => nearPath(p, cwd);
      const next = askNext(how, suggested.url);
      // Its own Next line is left off: the start ends with one.
      for (const line of guideLines(wrote.done, { c, shown: shownHere, again: next }).slice(0, -1)) railRaw(io, line);
      rail(io);
      return await afterResult(wrote.done.kept === true, next, wrote.exit);
    }

    /** Reads a typed question into its line (deps.readGoal), a live row while the AI is asked; as typed when it can't be read. */
    async function readOwn(typed: string): Promise<{ goal: string; shown?: string }> {
      if (!deps.readGoal) return { goal: typed };
      const reading = new LiveRow(deps.output as NodeJS.WriteStream, (frame) => `${c.dim(RAIL)}  ${frame} ${c.dim(READING_WORDS)}`);
      reading.start();
      try {
        return await deps.readGoal(typed, site, ai.value);
      } catch {
        // a question that can't be read runs as typed
        return { goal: typed };
      } finally {
        reading.stop();
      }
    }

    /** The GitHub workflow, written once it's wanted: never over one that's there. */
    function writeWorkflow(yml: string): void {
      mkdirSync(dirname(workflow), { recursive: true });
      writeFileSync(workflow, yml, { flag: "wx" });
      const startFirst = isLocal(site)
        ? ` First, in that file, fill in the step that starts your app: in GitHub nothing answers at ${hostOf(site)} until it does, so every run would fail.`
        : "";
      rail(io, `Wrote ${link(workflow, links, cwd)}.${startFirst} Commit it with contextmachines/tests/, and add ANTHROPIC_API_KEY as a repository secret if a test needs healing (a replay needs no AI; ai-max-tokens in that file is the most tokens the AI may take).`);
    }

    /** The coding-agent route: one yes for every file init --yes writes, Yes by default. Esc or Ctrl-C here is a stop. */
    async function agentYes(plan: AgentSetup | undefined): Promise<"done" | "no" | "stopped"> {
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
    }

    /** The other routes of the box: each hands on to what already does it, and its end is the start's. */
    async function elsewhere(use: Exclude<Intent, "test">, routes: StartRoutes): Promise<number> {
      const shown = publicUrl(site);
      if (use === "learn") {
        end(io, `Exploring ${safe(hostOf(site))}, as npx contextmachines learn ${shown} does:`);
        return await routes.learn(site, ai.value);
      }
      if (use === "ui") {
        end(io, `Opening the app with ${safe(hostOf(site))} in its address box, as npx contextmachines ui does:`);
        return await routes.openUi(site, ai.value);
      }
      if (use === "agent") {
        if (!inProject(cwd, deps.home)) {
          rail(io, `To set up your coding agent, run npx contextmachines init --yes --url ${shown} in your app's folder.`);
          end(io, "Nothing was changed.");
          return 3;
        }
        const said = await agentYes(routes.agentSetup(site, ai.value));
        if (said === "stopped") return stopped();
        if (said === "no") {
          end(io, "Nothing was changed.");
          return 0;
        }
        end(io, nextLine(`${AGAIN} "<what a visitor does>" --url ${shown}, to give your coding agent a test to run`, c));
        return 0;
      }
      // Run my tests on every change: the workflow the start offers after a test, written after one yes.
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
      // One yes first, No by default: a file is added to the project only when it's wanted.
      const wfQ = `Add ${WORKFLOW_PATH}, so your tests run on every change?`;
      const yes = await confirm(io, wfQ, false);
      answered(io, wfQ, [yes ? "Yes" : "No: nothing written"]);
      if (!yes) {
        end(io, `Nothing was changed. To ask ${safe(hostOf(site))} something instead, run npx contextmachines.`);
        return 0;
      }
      writeWorkflow(yml);
      rail(io);
      // It runs the saved tests: where none are saved yet, testing the site comes first.
      const saved = deps.hasSavedTests ? deps.hasSavedTests() : existsSync(join(cwd, "contextmachines", "tests"));
      end(io, nextLine(saved ? "commit it and push: the tests run on every pull request" : "npx contextmachines, then ask one thing, to save the tests it runs", c));
      return 0;
    }
  } catch (error) {
    if (error instanceof Stopped) return stopped();
    throw error;
  }
}

/** What's wrong with a question typed at step 3, or nothing: checked the same way a typed goal is. */
function goalCheck(v: string): string | undefined {
  const said = vagueGoal(v);
  return said.verdict === "vague" ? `That isn't a question the page can answer (${said.why}). Say what you want to know, like "How much is the Pro plan?".` : undefined;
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
    localSite: () => answeringHere(process.cwd()),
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
        const tasks = await suggestTasks(ai, look, savedGoals(testsDir, from), { questions: true });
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
    guide: async (url, choice, how) => {
      // The guide command itself, quiet at its end: the start says the verdict and paths on its rail.
      const { runGuideCommand } = await import("./guide-command.ts");
      const got: { done?: GuideDone } = {};
      const exit = await runGuideCommand([how, "--url", url, "--ai", choice], { help: () => "", silent: true, report: (d) => (got.done = d) });
      return { exit, ...(got.done ? { done: got.done } : { problem: "The guide couldn't be written: what stopped it is said above." }) };
    },
    saveUrl: (url) => saveAddress(process.cwd(), url),
    workflowText: (url) => workflowFor(url),
    hasSavedTests: () => existsSync(testsDir),
    readGoal: async (typed, url, choice) => {
      const { goalLineFor, ignoreLineCache, lineCacheFor, lineToShow } = await import("./goal-line.ts");
      const read = await goalLineFor({ typed, url, ai: await theAi(choice), testsDir, ...(projectIdentity() ? { identity: projectIdentity()! } : {}), cacheFile: lineCacheFor(outDir) });
      if (read.read) ignoreLineCache(outDir);
      const shown = lineToShow(typed, read);
      return { goal: read.goal, ...(shown ? { shown } : {}) };
    },
    setUp: (site, ai, signedIn) => agentOfferFor(process.cwd(), site, ai, { claude: signedIn.includes("claude-code"), codex: signedIn.includes("codex") }),
    intro: async (io, env) => (introWanted(io, env) ? playIntro(io) : "off"),
    menu: {
      learn: (site, ai) => ownCommand(menuArgs("learn", site, ai)),
      agentSetup: (site, ai) => agentSetupFor(process.cwd(), site, ai),
      openUi: (site, ai) => ownCommand(menuArgs("ui", site, ai)),
    },
  };
}

/**
 * The arguments learn and ui are handed on are run with: the site as it was typed, never the redacted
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
