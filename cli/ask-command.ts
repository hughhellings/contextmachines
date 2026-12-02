/**
 * `npx contextmachines ask "<anything>" --url <site>`: one way in, for a question or a how-to. It only routes to what
 * exists, and decides by code, the same words always the same way:
 *
 *   - "how to …", "how do I …", "show me how to …" (guide-command.ts asksHow): the guide command, its guide proven,
 *     walked or not proven, with its paths;
 *   - a question (answer.ts questionOf): the answers engine, as `test --question` runs it (the read-as line for casual
 *     words, the answer only when the page's own words prove it), then the answer, the report and the verdict;
 *   - anything else: one line saying what it can do, with two examples (exit 2). Nothing runs.
 *
 * It says little: the answer or the guide's verdict, its paths and one Next line, as guide does.
 */
import { parseArgs } from "node:util";
import { questionOf } from "../packages/scanner/src/tester/answer.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { asksHow, guideJson, guideVerdict, type GuideCommandHooks } from "./guide-command.ts";
import { publicUrl, redact, startUrl } from "./report.ts";
import { ANSWER_WORD, shortAddress, VERDICT_WORD, verdictMark, verdictOf } from "./result-view.ts";
import { colors, colorWanted, safe, type Colors } from "./term.ts";

export const ASK_ABOUT =
  "Point it at any website and ask how something works or how to do something. A question (\"How much is the Pro plan?\") gets an answer only when the page's own words prove it, with the report that shows where; \"how to …\" gets a step-by-step guide written from the live site and proven there, as guide does. A real browser does it, signed out unless --as, under the same safety rules as test. Anything else is refused before anything runs.";
export const ASK_USAGE = 'ask "<a question, or how to …>" --url <address> [options]';
export const ASK_OPTIONS: [string, string][] = [
  ["--url <address>", "the site to ask (default: the address init saved)"],
  ["--as <account>", "sign in as a test account from contextmachines.config.json first; without it, signed out"],
  ["--dir <dir>", "where tests, runs and guides go (default: ./contextmachines inside a project, else ~/.contextmachines)"],
  ["--ai <which>", "claude-code, codex, anthropic… (default: the first you have)"],
  ["--model <id>", "the model to ask"],
  ["--headed", "show the browser while it runs"],
  ["--minutes <n>", "most time for the run"],
  ["--yes", "with --as: say yes to signing in on this host, with no one at a terminal to ask"],
  ["--json", "print the answer or the guide, its verdict and its paths as JSON on stdout"],
  ["-h, --help", "show this help"],
];
export const ASK_EXAMPLES = [
  'npx contextmachines ask "How much is the Pro plan?" --url https://yourapp.com',
  'npx contextmachines ask "how to invite a teammate" --url http://localhost:3000',
  'npx contextmachines ask "how do I export invoices" --url https://staging.yourapp.com --as admin',
];
export const ASK_EXIT = { proven: 0, usage: 2, couldNot: 3, notProven: 4, interrupted: 130 } as const;
export const ASK_EXIT_MEANINGS: [number, string][] = [
  [ASK_EXIT.proven, "a proven answer, or a guide proven (in full or up to a last press it stopped before) or walked"],
  [ASK_EXIT.usage, "something typed wrong, or words that are neither a question nor how to do something"],
  [ASK_EXIT.couldNot, "it couldn't run: no browser, no AI, or the site didn't load"],
  [ASK_EXIT.notProven, "not proven: no answer the page proves, or a guide that isn't proven or walked"],
  [ASK_EXIT.interrupted, "stopped with Ctrl-C"],
];
/** Two ways to ask, said when the words are neither. */
export const ASK_WORDS = ["How much is the Pro plan?", "how to invite a teammate"] as const;
/** Said for words that are neither a question nor a how-to. */
export const ASK_NEITHER = `I can answer a question or show how to do something: try "${ASK_WORDS[0]}" or "${ASK_WORDS[1]}".`;

/** Where words go: a guide ("how to …"), an answer (a question), or nowhere. By code: the same words, the same way. Pure. */
export type AskWay = "guide" | "answer";
export function askWay(typed: string): AskWay | undefined {
  if (asksHow(typed)) return "guide";
  return questionOf(typed.trim()) ? "answer" : undefined;
}

/** A run's exit code as ask says it: a FAIL is not proven, as is anything that isn't proven or walked. */
export function askExit(code: number): number {
  return code === 1 ? ASK_EXIT.notProven : code;
}

/** Whether a question's run gave a proven answer: a PASS with the answer written from the page's words, never less. */
export const provenAnswer = (r: Pick<TestResult, "verdict" | "answer">) => r.verdict === "pass" && Boolean(r.answer?.text);

/** The read-as line of a question's run, when its words were read into another line ("I read this as: …"). */
const readLineOf = (r: TestResult) => (r.readAs && "line" in r.readAs && r.typedGoal ? r.readAs.line : undefined);

/**
 * The lines said at the end of a question's run: the answer and where the page shows it, or the verdict and why;
 * then its report and one Next line.
 */
export function answerEndLines(r: TestResult, o: { c: Colors; report?: string; again: string }): string[] {
  const { c } = o;
  const a = provenAnswer(r) ? r.answer : undefined;
  const lines: string[] = [];
  if (a) {
    lines.push(`${verdictMark("pass", c)} ${c.bold(c.green(ANSWER_WORD))}  ${safe(a.text, 400)}`);
    const where = shortAddress(a.url) ?? a.url;
    const quote = a.quotes[0]?.text;
    lines.push(`  ${c.dim("Seen")}   ${safe(where, 200)}${quote ? ` ${c.dim(`"${safe(quote, 120)}"`)}` : ""}`);
  } else {
    // Never an answer here: a PASS with none is not proven either.
    const verdict = r.verdict === "pass" ? "not_sure" : r.verdict;
    lines.push(`${verdictMark(verdict, c)} ${c.bold(VERDICT_WORD[verdict])}  ${safe(r.verdict === "pass" ? "no answer the page proves" : verdictOf(r).headline, 400)}`);
  }
  if (o.report) lines.push(`  ${c.dim("Report")} ${o.report}`);
  lines.push(`  ${c.dim("Next")}   ${c.cyan(safe(a ? `${o.again}, to ask again` : o.report ? `see why in ${o.report}` : `${o.again}, to try again`, 600))}`);
  return lines;
}

/** A question's run as --json gives it: the answer (or why not), its verdict and its paths; the words already masked. */
export function answerJson(r: TestResult, exit: number, files: Record<string, string>, shown: (p: string) => string): Record<string, unknown> {
  const a = provenAnswer(r) ? r.answer : undefined;
  return {
    ok: exit === ASK_EXIT.proven,
    exit,
    kind: "answer",
    verdict: a ? "proven" : "not proven",
    testVerdict: r.verdict,
    ...(readLineOf(r) ? { readAs: readLineOf(r) } : {}),
    question: r.goal,
    url: r.url,
    ...(a ? { answer: { text: a.text, kind: a.kind, url: a.url, quotes: a.quotes, ...(a.route ? { route: a.route } : {}) } } : { why: r.verdict === "pass" ? "no answer the page proves" : verdictOf(r).headline, ...(r.answerMiss ? { answerMiss: r.answerMiss } : {}) }),
    files: Object.fromEntries(Object.entries(files).map(([k, p]) => [k, shown(p)])),
  };
}

export interface AskCommandHooks {
  help(): string;
  /** Runs a question as test does (test-command.ts runTestCommand), and a guide's route; a test gives its own. */
  runTest?: typeof import("./test-command.ts").runTestCommand;
  /** Writes a guide as guide does (guide-command.ts runGuideCommand); a test gives its own. */
  runGuide?: typeof import("./guide-command.ts").runGuideCommand;
  /** Handed on to the guide command (a test's highlights). */
  painter?: GuideCommandHooks["painter"];
  /** Where ask's own lines, its JSON and its problems go: stdout and stderr unless a test gives its own. */
  stdout?: Writes;
  stderr?: Writes;
}

/** Somewhere words are written: a stream, or a test's stand-in for one. */
type Writes = { write(text: string): unknown; isTTY?: boolean };

/** `contextmachines ask …`: reads its words, routes them to an answer or a guide, and says the end. Returns the exit code. */
export async function runAskCommand(argv: string[], hooks: AskCommandHooks): Promise<number> {
  const json = argv.includes("--json");
  const stdout = hooks.stdout ?? process.stdout;
  const stderr = hooks.stderr ?? process.stderr;
  const out = json ? stderr : stdout;
  const c = colors(colorWanted(out as NodeJS.WriteStream));
  const ec = colors(colorWanted(stderr as NodeJS.WriteStream));
  const usage = (said: string, fix?: string, help = true): number => {
    stderr.write(`${ec.red("×")} ${safe(said, 2000)}${help ? ` ${ec.dim("(add --help for usage)")}` : ""}\n${fix ? `  ${ec.dim("Try:")} ${ec.cyan(fix)}\n` : ""}`);
    if (json) stdout.write(`${JSON.stringify({ ok: false, exit: ASK_EXIT.usage, error: said })}\n`);
    return ASK_EXIT.usage;
  };
  let values: Record<string, string | boolean | string[] | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        url: { type: "string" }, as: { type: "string" }, dir: { type: "string" }, ai: { type: "string" }, model: { type: "string" },
        headed: { type: "boolean" }, minutes: { type: "string" }, yes: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    return usage((error instanceof Error ? error.message : String(error)).split("\n")[0]!.replace(/\. To specify a positional.*$/, ""));
  }
  if (values.help) {
    stdout.write(hooks.help());
    return ASK_EXIT.proven;
  }
  const str = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : undefined);
  const [typed, extra] = positionals;
  if (extra) return usage(`Put what you ask in quotes: "${positionals.join(" ")}".`);
  if (!typed?.trim()) return usage(`Say what you want to know or do, like "${ASK_WORDS[0]}" or "${ASK_WORDS[1]}".`, ASK_EXAMPLES[0]);
  const way = askWay(typed);
  if (!way) return usage(ASK_NEITHER, undefined, false);
  let typedUrl = str("url");
  if (!typedUrl) {
    try {
      typedUrl = (await import("./init.ts")).readProjectConfig().url;
    } catch {
      // asked for below
    }
  }
  if (!typedUrl) return usage("Say which site: --url <address>.", `npx contextmachines ask "${safe(typed, 60).replace(/"/g, "'")}" --url https://yoursite.com`);
  const url = startUrl(typedUrl)?.href;
  if (!url) return usage(`"${safe(redact(typedUrl), 80)}" isn't an address.`);
  const as = str("as")?.trim();
  const again = `npx contextmachines ask "${safe(typed, 200).replace(/"/g, "'")}" --url ${publicUrl(url)}`;
  // What both ways are handed on, as typed: the guide and the test read them again the same way.
  const pass: string[] = [];
  for (const k of ["ai", "model", "minutes"]) if (str(k) !== undefined) pass.push(`--${k}`, str(k)!);
  if (values.headed) pass.push("--headed");
  if (values.yes) pass.push("--yes");
  if (as) pass.push("--as", as);
  if (json) pass.push("--json");

  if (way === "guide") {
    const runGuide = hooks.runGuide ?? (await import("./guide-command.ts")).runGuideCommand;
    // The guide command itself, its own lines and Next; the words go first, so they are never read as an option.
    const code = await runGuide([typed, "--url", url, ...(str("dir") ? ["--dir", str("dir")!] : []), ...pass], {
      help: hooks.help,
      ...(hooks.runTest ? { runTest: hooks.runTest } : {}),
      ...(hooks.painter ? { painter: hooks.painter } : {}),
      json: (d, shown) => {
        const exit = askExit(d.exit);
        stdout.write(`${JSON.stringify({ ...guideJson(d, shown), ok: exit === ASK_EXIT.proven, exit, kind: "guide", verdict: guideVerdict(d.guide).word }, null, 2)}\n`);
      },
    });
    return askExit(code);
  }

  // A question: the answers engine, as test --question runs it, signed out unless --as, the question after "--".
  const { runTestCommand, shown } = await import("./test-command.ts");
  const runTest = hooks.runTest ?? runTestCommand;
  const got: { exit?: number } = {};
  const code = await runTest(["--url", url, "--question", "--quiet", ...(str("dir") ? ["--out", str("dir")!] : []), ...(as ? [] : ["--signed-out"]), ...pass, "--", typed], {
    help: hooks.help,
    asked: ({ result, files }) => {
      const exit = provenAnswer(result) ? ASK_EXIT.proven : ASK_EXIT.notProven;
      got.exit = exit;
      if (json) stdout.write(`${JSON.stringify(answerJson(result, exit, files, shown), null, 2)}\n`);
      else for (const line of answerEndLines(result, { c, ...(files.report ? { report: shown(files.report) } : {}), again })) out.write(`${line}\n`);
      return exit;
    },
  });
  // A run that ended before its answer was told (a word typed wrong, no browser) keeps its own code; never a 0 with no answer.
  return got.exit ?? (code === 0 ? ASK_EXIT.notProven : askExit(code));
}
