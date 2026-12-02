/**
 * Editing a test in plain words, at the terminal (viewedit.ts does the reading and the guards):
 *
 *   - the Keep/Edit moment of a run, right after the planned view prints and before the first action
 *     ("Enter run · e edit · q quit"), only on a terminal: never with --json, in CI or in a pipe;
 *   - `test edit <name|file>`: the saved test opened in $EDITOR, or `--view <file>` (an edited view read from a
 *     file, for a run with no one to ask). A loosened check needs the typed word "weaker" at a terminal; off one
 *     it is refused unless --accept-weaker, and in CI always.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { readSaved, writeSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { editableLines } from "../packages/scanner/src/tester/view.ts";
import { EDITOR_NOTES, keepOrEditPlanned, writeBack, type KeepEditIO } from "../packages/scanner/src/tester/viewedit.ts";
import { LOOSENED_LABEL, WEAKER_WORD } from "../packages/scanner/src/tester/viewguard.ts";
import { findNamed, savedView, viewTerminalLines } from "./test-view.ts";
import { safe, type Colors } from "./term.ts";

/** Whether a run may stop to ask a person: a terminal on both ends, no --json, not CI. */
export function mayAsk(o: { json: boolean; stdinTTY: boolean | undefined; outTTY: boolean | undefined; env?: NodeJS.ProcessEnv }): boolean {
  const env = o.env ?? process.env;
  return !o.json && Boolean(o.stdinTTY) && Boolean(o.outTTY) && !env.CI;
}

/** The editor a person set ($VISUAL, then $EDITOR), as a program and its words ("code -w"); vi when none. */
export function editorOf(env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] } {
  const said = (env.VISUAL || env.EDITOR || "vi").trim().split(/\s+/).filter(Boolean);
  return { command: said[0] ?? "vi", args: said.slice(1) };
}

/** How the editor is started: a test passes its own (the text written, the file the editor saved). */
export type RunEditor = (command: string, args: string[]) => { status: number | null };

/**
 * Opens the text in the person's editor, in a private file of its own, and gives back what they saved
 * (undefined when the editor didn't exit cleanly). The file is removed afterwards.
 */
export function openInEditor(text: string, o: { env?: NodeJS.ProcessEnv; run?: RunEditor } = {}): string | undefined {
  const dir = mkdtempSync(join(tmpdir(), "cm-edit-"));
  const file = join(dir, "test-view.txt");
  try {
    writeFileSync(file, `${text}\n`, { mode: 0o600 });
    const { command, args } = editorOf(o.env);
    const run: RunEditor = o.run ?? ((cmd, a) => spawnSync(cmd, a, { stdio: "inherit" }));
    const r = run(command, [...args, file]);
    if (r.status !== 0) return undefined;
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A line typed at the terminal (undefined when the input closed, or on Ctrl-C). */
export function askLine(question: string, input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<string | undefined> {
  return new Promise((done) => {
    const rl = createInterface({ input, output, terminal: false });
    let answer: string | undefined;
    rl.on("SIGINT", () => rl.close());
    rl.on("close", () => done(answer));
    output.write(question);
    rl.once("line", (line) => {
      answer = line;
      rl.close();
    });
  });
}

/** The Keep/Edit moment's talk at a real terminal: lines asked on stdin, said on `out`, the editor started for real. */
export function terminalIO(o: { input?: NodeJS.ReadableStream; out: NodeJS.WritableStream; env?: NodeJS.ProcessEnv; run?: RunEditor; mask?: (s: string) => string; paint?: (s: string) => string }): KeepEditIO {
  const input = o.input ?? process.stdin;
  const mask = o.mask ?? ((s: string) => s);
  const paint = o.paint ?? ((s: string) => s);
  return {
    ask: (q) => askLine(`   ${paint(q)}`, input, o.out),
    say: (lines) => {
      for (const l of lines) o.out.write(l ? `  ${safe(mask(l), 2000)}\n` : "\n");
    },
    edit: async (text) => openInEditor(text, { ...(o.env ? { env: o.env } : {}), ...(o.run ? { run: o.run } : {}) }),
  };
}

export { keepOrEditPlanned };

export interface EditOptions {
  testsDir: string;
  json: boolean;
  out: NodeJS.WriteStream;
  c: Colors;
  usage: (said: string, fix?: string) => number;
  /** --view <file>: the edited view read from a file instead of the editor. */
  viewFile?: string;
  /** --accept-weaker: off a terminal, a loosened check may be saved (labelled). Never in CI. */
  acceptWeaker?: boolean;
  /** A person at a terminal who can be asked. */
  interactive: boolean;
  io?: KeepEditIO;
  env?: NodeJS.ProcessEnv;
}

/**
 * `test edit <name|file>`: the saved test in plain words, edited and written back through the guards. At a
 * terminal (no --view) the editor opens on its view; a line that can't be read or a loosened check without
 * "weaker" leaves the file as it was. Exit 0 (saved, or nothing changed), 1 (refused), or 2 (usage).
 */
export async function runEdit(names: readonly string[], o: EditOptions): Promise<number> {
  if (names.length !== 1) return o.usage("edit takes one saved test: its name or its file.", "npx contextmachines test edit open-the-docs");
  const found = findNamed(o.testsDir, names[0]!);
  if ("error" in found) return o.usage(found.error);
  let saved: SavedTest;
  try {
    saved = readSaved(found.path);
  } catch (error) {
    return o.usage(error instanceof Error ? error.message : String(error));
  }
  const env = o.env ?? process.env;
  const name = basename(found.path, ".json");
  const shown = relative(process.cwd(), found.path) || found.path;
  const say = (lines: readonly string[]) => {
    for (const l of lines) (o.json ? process.stderr : o.out).write(l ? `  ${safe(l, 2000)}\n` : "\n");
  };
  const done = (code: number, body: Record<string, unknown>) => {
    if (o.json) process.stdout.write(`${JSON.stringify({ ok: code === 0, exit: code, file: shown, ...body }, null, 2)}\n`);
    return code;
  };
  let text: string | undefined;
  const fromFile = o.viewFile !== undefined;
  if (fromFile) {
    try {
      text = readFileSync(o.viewFile!, "utf8");
    } catch (error) {
      return o.usage(`${o.viewFile} couldn't be read: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
    }
  } else {
    if (!o.interactive || !o.io) return o.usage("Editing a test needs a terminal: there's no one to ask here. Give the edited view as a file with --view <file>.", `npx contextmachines test edit ${name} --view edited.txt`);
    text = await o.io.edit([...EDITOR_NOTES, "", ...editableLines(saved, { name })].join("\n"));
    if (text === undefined) {
      say(["The editor didn't give the text back: nothing was saved."]);
      return done(1, { saved: false, why: "the editor didn't give the text back" });
    }
  }
  const interactive = o.interactive && !fromFile && Boolean(o.io);
  // In CI no one confirms a looser check, whatever the flags say.
  const acceptWeaker = Boolean(o.acceptWeaker) && !env.CI;
  let r = writeBack(saved, text, { source: "editor", interactive, ...(acceptWeaker ? { acceptWeaker } : {}) }, { name });
  if (!r.ok && r.edit.ask && interactive) {
    say(r.edit.ask.split("\n"));
    const answer = await o.io!.ask("> ");
    r = writeBack(saved, text, { source: "editor", interactive, ...(answer !== undefined ? { answer } : {}) }, { name });
    if (!r.ok && r.edit.ask) {
      say([`Not saved: "${WEAKER_WORD}" wasn't typed, so ${shown} is as it was.`]);
      return done(1, { saved: false, why: `"${WEAKER_WORD}" wasn't typed` });
    }
  }
  if (!r.ok) {
    const lines = r.edit.refusals.length ? r.edit.refusals.flatMap((f) => [`Line ${f.line}: ${f.text ? `"${f.text}": ` : ""}${f.why}`, ...f.suggestions.map((s) => `    try: ${s}`)]) : [`Not saved: ${r.why}`];
    say([...lines, `${shown} is as it was.`]);
    return done(1, { saved: false, why: r.why, refusals: r.edit.refusals });
  }
  if (!r.changed) {
    say(["Nothing changed: the test is as it was."]);
    return done(0, { saved: false, changed: false });
  }
  const refused = writeSaved(found.path, r.test, (s) => s, { by: "person" });
  if (refused) {
    say([refused]);
    return done(1, { saved: false, why: refused });
  }
  const after = readSaved(found.path);
  const live = r.edit.live.length ? `step${r.edit.live.length === 1 ? "" : "s"} ${r.edit.live.map((i) => i + 1).join(", ")} done live next run` : "every step replays as recorded";
  if (!o.json) {
    o.out.write(`\n${viewTerminalLines(savedView(after, found.path), o.c).join("\n")}\n\n`);
    say([`Saved ${shown}: ${live}${r.edit.loosened ? `; ${LOOSENED_LABEL}` : ""}.`]);
  }
  return done(0, { saved: true, changed: true, live: r.edit.live.map((i) => i + 1), ...(r.edit.loosened ? { loosened: LOOSENED_LABEL } : {}) });
}
