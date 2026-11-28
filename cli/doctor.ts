/**
 * `npx contextmachines doctor`: whether this machine is ready to test, checked without starting
 * anything (no browser, no AI asked, no site visited). Node, the browser, the AI, and where results
 * go: one ✓ or ✗ line each, and for a ✗ the one thing to do about it. Exit 0 when ready, 1 when not.
 * It never prints a key: only the name of the setting that holds one.
 */
import { homedir } from "node:os";
import { sep } from "node:path";
import { PROVIDERS } from "./providers/index.ts";
import { browserCommand, browserInstalled, detectAi, type AiOption } from "./init.ts";
import { colors, colorWanted, safe, wrapTo } from "./term.ts";
import { defaultOut, inProject } from "./where.ts";

export const DOCTOR_ABOUT = "Checks this machine is ready to test, without starting anything: the Node version, the browser, which AI is there to run the tests, and whether this folder is a project and where results will be written. Each line is ✓ or ✗, with what to do for each ✗. Nothing is downloaded, visited or asked; a key is never printed, only the name of the setting that holds it.";
export const DOCTOR_EXIT_MEANINGS: [number, string][] = [
  [0, "ready: Node, the browser and an AI are all there"],
  [1, "not ready yet: each ✗ says what to do"],
];

/** The oldest Node it runs on, as bin.mjs checks it. */
const NODE_MAJOR = 22;

export interface DoctorDeps {
  node?: string;
  cwd?: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  browserInstalled?: () => Promise<boolean>;
  detectAi?: () => Promise<AiOption[]>;
}

export interface Check {
  ok: boolean;
  /** Says what was found. */
  what: string;
  /** For a ✗ (or a note on a ✓): what to do, in one line. */
  fix?: string;
  /** Counts toward ready: the folder line is told, never failed. */
  needed: boolean;
}

/** The setting that holds the key for that AI, by name: whichever of its names is set. */
function keyName(choice: string, env: NodeJS.ProcessEnv): string | undefined {
  const spec = (PROVIDERS as Record<string, { keys: readonly string[] }>)[choice];
  return spec?.keys.find((name) => Boolean(env[name]?.trim()));
}

const AI_NAMES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", anthropic: "Anthropic", openai: "OpenAI", google: "Gemini", gateway: "Vercel AI Gateway", openrouter: "OpenRouter", ollama: "Ollama" };
/** How that AI was found: signed in, running, or the name of the setting with its key. */
function howFound(choice: string, env: NodeJS.ProcessEnv): string {
  if (choice === "claude-code" || choice === "codex") return "signed in";
  if (choice === "ollama") return "running on this machine";
  const key = keyName(choice, env);
  return key ? `${key} is set` : "found";
}

export async function doctorChecks(deps: DoctorDeps = {}): Promise<Check[]> {
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const node = deps.node ?? process.versions.node;
  const checks: Check[] = [];

  const major = Number(node.split(".")[0]);
  checks.push(major >= NODE_MAJOR
    ? { ok: true, what: `Node ${node}`, needed: true }
    : { ok: false, what: `Node ${node}: it needs Node ${NODE_MAJOR} or newer`, fix: `Install Node ${NODE_MAJOR} or newer (nodejs.org, or nvm install ${NODE_MAJOR}), then run this again.`, needed: true });

  const browser = await (deps.browserInstalled ?? browserInstalled)().catch(() => false);
  checks.push(browser
    ? { ok: true, what: "Browser: Playwright's Chromium is installed", needed: true }
    : { ok: false, what: "Browser: Playwright's Chromium isn't installed", fix: `${browserCommand()} (or let test offer it on its first run)`, needed: true });

  const found = (await (deps.detectAi ?? (() => detectAi()))().catch(() => [] as AiOption[])).filter((a) => a.choice !== "none");
  if (found.length) {
    const name = (choice: string) => AI_NAMES[choice] ?? choice;
    const said = found.map((a) => `${name(a.choice)} (${howFound(a.choice, env)})`);
    checks.push({ ok: true, what: `AI: ${said.join(", ")}`, ...(found.length > 1 ? { fix: `Tests use ${name(found[0]!.choice)}; choose another with --ai ${found[1]!.choice}.` } : {}), needed: true });
  } else {
    checks.push({ ok: false, what: "AI: none found to run the tests", fix: "Sign in to Claude Code (run claude) or Codex (run codex login), or set ANTHROPIC_API_KEY (or another AI key) in your shell.", needed: true });
  }

  const home = deps.home ?? homedir();
  const out = defaultOut(cwd, home, env);
  const project = inProject(cwd, home);
  const shown = out === home || out.startsWith(`${home}${sep}`) ? `~${out.slice(home.length)}` : out;
  checks.push({ ok: true, what: `${project ? "This folder is a project" : "This folder isn't a project"}: results go to ${safe(shown)}`, ...(project ? {} : { fix: "In your app's folder, npx contextmachines init sets it up there." }), needed: false });
  return checks;
}

/** Prints the checks and gives back the exit code. */
export async function runDoctor(output: { write(text: string): unknown; isTTY?: boolean; columns?: number } = process.stdout, deps: DoctorDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const c = colors(colorWanted(output, env));
  const width = Math.max(40, Math.min(output.columns ?? 80, 100));
  const checks = await doctorChecks(deps);
  const lines: string[] = [c.bold("Context Machines doctor"), ""];
  for (const check of checks) {
    const mark = check.ok ? c.green("✓") : c.red("✗");
    // Whole words only: a folder's path is printed to its end, so it can be read and copied.
    wrapTo(check.what, width - 4, { whole: true }).forEach((line, i) => lines.push(`${i ? " " : mark}  ${line}`));
    // A ✗'s fix leads with an arrow; a ✓'s note is only dim.
    if (check.fix) wrapTo(check.fix, width - 7).forEach((line, i) => lines.push(`   ${check.ok ? c.dim(line) : `${i ? "  " : c.cyan("→ ")}${line}`}`));
  }
  const ready = checks.every((check) => check.ok || !check.needed);
  lines.push("", ready ? `Ready. Next: ${c.cyan("npx contextmachines")}` : `Not ready yet: fix each ${c.red("✗")} above, then run npx contextmachines doctor again.`, "");
  output.write(lines.join("\n"));
  return ready ? 0 : 1;
}
