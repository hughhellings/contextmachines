/**
 * The test view in the terminal (view.ts): printed right after the goal, once the plan is made and
 * before the first action ("planned, not run yet"), again after the run with ticks and crosses, and by
 * `test show <name|file>`. Display only: nothing here changes a step, a check or a verdict.
 */
import { basename, relative } from "node:path";
import { readSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { findTest } from "../packages/scanner/src/tester/testid.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import type { PlannedStep, TestResult } from "../packages/scanner/src/tester/types.ts";
import { buildView, ranSource, viewLines, type TestView, type ViewSource } from "../packages/scanner/src/tester/view.ts";
import { publicUrl } from "./report.ts";
import { safe, type Colors } from "./term.ts";

/** One view line painted for a terminal: tags dim, NOT CHECKED yellow, ticks green, crosses red. Already made safe. */
function paint(line: string, c: Colors): string {
  return line
    .replace(/^(\s*)✓ /, (_m, s: string) => `${s}${c.green("✓")} `)
    .replace(/^(\s*)([✗■]) /, (_m, s: string, m: string) => `${s}${c.red(m)} `)
    .replace(/<- NOT CHECKED$/, c.yellow("<- NOT CHECKED"))
    .replace(/(\[(?:measured|judged by AI|nothing measured|not measured)\])$/, (t) => (t === "[judged by AI]" ? c.yellow(t) : c.dim(t)))
    .replace(/^(This test passes when:)$/, (t) => c.bold(t));
}

/** The view as terminal lines, each indented, masked and made safe (a site's or the goal's words never move the cursor). */
export function viewTerminalLines(view: TestView, c: Colors, mask: (s: string) => string = (s) => s): string[] {
  return viewLines(view).map((l) => (l ? `  ${paint(safe(mask(l), 2000), c)}` : ""));
}

export interface PlannedContext {
  goal: string;
  url: string;
  goalCard?: GoalCard;
  /** A saved test replayed: its steps are the saved ones. */
  replay: boolean;
  name?: string;
  /** The saved test's own id (cache.ts TEST_ID), when it has one. */
  id?: string;
  noReloadCheck?: boolean;
}

/** The planned view: what the run is about to do and when it passes, before the first action. */
export function plannedView(steps: readonly PlannedStep[], ctx: PlannedContext): TestView {
  const source: ViewSource = { goal: ctx.goal, url: publicUrl(ctx.url), steps, ...(ctx.goalCard ? { goalCard: ctx.goalCard } : {}), ...(ctx.id ? { id: ctx.id } : {}) };
  return buildView(source, { state: ctx.replay ? "replaying" : "planned", ...(ctx.name ? { name: ctx.name } : {}), ...(ctx.noReloadCheck ? { noReloadCheck: true } : {}) });
}

/** The view after a run: the steps that ran, each with its tick or cross, the outcomes with theirs. */
export function ranView(result: TestResult, planned?: { steps: readonly PlannedStep[]; goalCard?: GoalCard }, name?: string): TestView {
  return buildView(ranSource({ ...result, url: publicUrl(result.url) }, planned), { state: "ran", result, ...(name ? { name } : {}) });
}

export interface ShowOptions {
  testsDir: string;
  json: boolean;
  out: NodeJS.WriteStream;
  c: Colors;
  usage: (said: string, fix?: string) => number;
}

/** A saved test named (its file, the start of its file name, or its id) as `test` finds it, or why not. */
export function findNamed(testsDir: string, name: string): { path: string } | { error: string } {
  const found = findTest(testsDir, name);
  return "error" in found ? found : { path: found.path };
}

/** The view of a saved test, as `show` prints it. */
export function savedView(saved: SavedTest, path: string): TestView {
  return buildView(saved, { name: basename(path, ".json") });
}

/** `test show <name|file>`: the saved test in plain words. Runs nothing, opens no browser, asks no AI. Exit 0, or 2. */
export function runShow(names: readonly string[], o: ShowOptions): number {
  if (names.length !== 1) return o.usage("show takes one saved test: its name or its file.", "npx contextmachines test show open-the-docs");
  const found = findNamed(o.testsDir, names[0]!);
  if ("error" in found) return o.usage(found.error);
  let saved: SavedTest;
  try {
    saved = readSaved(found.path);
  } catch (error) {
    return o.usage(error instanceof Error ? error.message : String(error));
  }
  const view = savedView(saved, found.path);
  if (o.json) {
    process.stdout.write(`${JSON.stringify({ ok: true, exit: 0, file: relative(process.cwd(), found.path) || found.path, view, lines: viewLines(view) }, null, 2)}\n`);
    return 0;
  }
  o.out.write(`\n${viewTerminalLines(view, o.c).join("\n")}\n\n`);
  return 0;
}
