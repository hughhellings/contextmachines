/**
 * The questions the guided start asks (start-command.ts), drawn on one vertical rail:
 *
 *   ◆  What's your site?          the question being asked, redrawn after each key
 *   │  https://example.com
 *   └
 *
 * Once answered it is erased and only its answer stays, dim, under a hollow ◇. Keys come through
 * Node's own parser (node:readline), which tells an arrow from a lone Esc. Esc, Ctrl-C and Ctrl-D
 * stop: the question goes and the promise rejects with Stopped, so the caller says what was kept.
 * Only ever used on a real terminal: a pipe, CI or NO_COLOR never gets here (guidedWanted).
 * No colour but bold and dim: the verdict colours belong to the results.
 */
import { emitKeypressEvents } from "node:readline";
import { fit, visibleWidth, wrapTo, type Colors } from "./term.ts";

/** The person stopped at a question (Esc, Ctrl-C, Ctrl-D, or a signal from outside). */
export class Stopped extends Error {
  constructor() {
    super("Stopped");
    this.name = "Stopped";
  }
}

export interface PromptInput {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
  resume(): unknown;
  pause(): unknown;
  setRawMode?(on: boolean): unknown;
  /** Puts read input back, for the next reader: what was typed during the intro reaches the first question. */
  unshift?(chunk: Buffer | string): unknown;
  isTTY?: boolean;
}
export interface PromptOutput {
  write(text: string): unknown;
  columns?: number;
  isTTY?: boolean;
}

/** Where the questions are asked: the keyboard, the screen and its paint. */
export interface Io {
  input: PromptInput;
  output: PromptOutput;
  c: Colors;
  /** Signals that stop a question as Esc does: process unless a test gives its own. */
  signals?: { on(event: "SIGINT" | "SIGTERM", f: () => void): unknown; off(event: "SIGINT" | "SIGTERM", f: () => void): unknown };
}

interface Key {
  name?: string;
  sequence?: string;
  ctrl?: boolean;
  meta?: boolean;
}

export const RAIL = "│";
const width = (io: Io) => Math.max(30, io.output.columns ?? 80);
/** Room for words beside the rail ("│  "), never the last column: a row that wraps can't be counted and erased. */
export const room = (io: Io) => width(io) - 4;

/** A plain line on the rail, words wrapped at spaces to fit. */
export function rail(io: Io, text = "", paint: (s: string) => string = (s) => s): void {
  const { c, output } = io;
  if (!text) {
    output.write(`${c.dim(RAIL)}\n`);
    return;
  }
  for (const line of wrapTo(text, room(io))) output.write(`${c.dim(RAIL)}  ${paint(line)}\n`);
}

/** A line on the rail as given, already painted and fitted by the caller. */
export function railRaw(io: Io, text: string): void {
  io.output.write(`${io.c.dim(RAIL)}  ${text}\n`);
}

/** The title: the first row of the rail. */
export function title(io: Io, words: string, dim = ""): void {
  io.output.write(`${io.c.bold("◆")}  ${io.c.bold(words)}${dim ? io.c.dim(` ${dim}`) : ""}\n${io.c.dim(RAIL)}\n`);
}

/** A step that's over: its question with a hollow marker, the answer dim under it, then any lines given. */
export function answered(io: Io, question: string, answer: readonly string[], extra: readonly string[] = []): void {
  const { c, output } = io;
  output.write(`${c.dim("◇")}  ${question}\n`);
  for (const a of answer) rail(io, a, c.dim);
  for (const line of extra) railRaw(io, line);
  output.write(`${c.dim(RAIL)}\n`);
}

/** The end of the rail; a long ending carries on under itself. */
export function end(io: Io, text: string): void {
  wrapTo(text, room(io)).forEach((line, i) => io.output.write(`${i ? " " : io.c.dim("└")}  ${line}\n`));
}

/** Words cut at a space to fit one row, with "…" when some were left off. */
export function oneRow(text: string, columns: number): string {
  const lines = wrapTo(text, Math.max(10, columns - 1));
  return lines.length > 1 ? `${lines[0]}…` : (lines[0] ?? "");
}

/** Back to the start of a block of rows, and clear it. */
const erase = (rows: number) => (rows === 0 ? "" : `\r${rows > 1 ? `\x1b[${rows - 1}A` : ""}\x1b[J`);

/**
 * One live question: painted, repainted after each key, erased once answered. `press` gives the answer,
 * or undefined to keep asking (and may take a while: keys wait meanwhile, but Esc still stops).
 */
function live<T>(io: Io, question: string, body: () => string[], press: (key: Key) => T | undefined | Promise<T | undefined>): Promise<T> {
  const { input, output, c } = io;
  const signals = io.signals ?? process;
  return new Promise((resolve, reject) => {
    let rows = 0;
    let busy = false;
    const paint = () => {
      const lines = [`${c.bold("◆")}  ${question}`, ...body().map((line) => `${c.dim(RAIL)}  ${line}`), c.dim("└")].map((line) => fit(line, width(io) - 1));
      output.write(`\x1b[?2026h${erase(rows)}${lines.join("\n")}\x1b[?2026l`);
      rows = lines.length;
    };
    const finish = () => {
      input.off("keypress", onKey);
      input.off("end", onStop);
      signals.off("SIGINT", onStop);
      signals.off("SIGTERM", onStop);
      input.setRawMode?.(false);
      input.pause();
      output.write(`${erase(rows)}\x1b[?25h`);
    };
    const onStop = () => {
      finish();
      reject(new Stopped());
    };
    const onKey = (_text: string | undefined, key: Key | undefined) => {
      if (!key) return;
      if (key.name === "escape" || (key.ctrl && (key.name === "c" || key.name === "d"))) return onStop();
      if (busy) return;
      const answer = press(key);
      const settle = (value: T | undefined) => {
        if (value === undefined) return paint();
        finish();
        resolve(value);
      };
      if (answer instanceof Promise) {
        busy = true;
        paint();
        answer.then(
          (value) => {
            busy = false;
            settle(value);
          },
          (error: unknown) => {
            finish();
            reject(error);
          },
        );
      } else settle(answer);
    };
    emitKeypressEvents(input as unknown as NodeJS.ReadableStream);
    input.on("keypress", onKey);
    input.on("end", onStop);
    signals.on("SIGINT", onStop);
    signals.on("SIGTERM", onStop);
    input.setRawMode?.(true);
    input.resume();
    output.write("\x1b[?25l");
    paint();
  });
}

const enter = (key: Key) => key.name === "return" || key.name === "enter";

export interface TextOptions {
  /** Typed in already, to keep with Enter or change. */
  initial?: string;
  /** Shown dim when nothing is typed: an example, never taken as the answer. */
  placeholder?: string;
  /** Said dim under the field. */
  hint?: string;
  /** What's wrong with the answer, or nothing: it may take a while (`working` is shown meanwhile). */
  check?: (value: string) => string | undefined | Promise<string | undefined>;
  /** Shown while check runs. */
  working?: string;
  /**
   * Offered under the field, each on its own row: while nothing is typed, ↑/↓ picks one and Enter takes it (the
   * first to begin with). Typing writes your own instead.
   */
  suggestions?: readonly string[];
}

/** A typed answer, checked before it's taken; or, with suggestions and nothing typed, the one picked. */
export async function text(io: Io, question: string, o: TextOptions = {}): Promise<string> {
  const { c } = io;
  let typed = o.initial ?? "";
  let at = typed.length;
  let problem = "";
  let checking = false;
  const offered = o.suggestions ?? [];
  let pick = 0;
  // The arrow says which Enter takes, and only while nothing is typed: with no colour, nothing else would.
  const offers = () => offered.map((s, i) => (!typed && i === pick ? `${c.bold("›")} ${oneRow(s, room(io) - 2)}` : `  ${c.dim(oneRow(s, room(io) - 2))}`));
  const caret = (ch: string) => `\x1b[7m${ch}\x1b[27m`;
  const field = () => {
    if (!typed && o.placeholder) return `${caret(o.placeholder[0]!)}${c.dim(o.placeholder.slice(1))}`;
    // A long answer slides left, so the end being typed stays in view.
    const space = room(io) - 1;
    const from = Math.max(0, at + 1 - space);
    const shown = typed.slice(from, from + space);
    const here = at - from;
    return `${shown.slice(0, here)}${caret(shown[here] ?? " ")}${shown.slice(here + 1)}`;
  };
  const value = await live(
    io,
    question,
    () => [field(), ...offers(), ...(checking ? [c.dim(o.working ?? "Checking…")] : problem ? wrapTo(problem, room(io)) : o.hint ? wrapTo(o.hint, room(io)).map(c.dim) : [])],
    (key) => {
      if (offered.length && !typed && (key.name === "up" || key.name === "down")) {
        pick = (pick + offered.length + (key.name === "up" ? -1 : 1)) % offered.length;
        problem = "";
        return undefined;
      }
      if (enter(key)) {
        const v = typed.trim() || (offered[pick] ?? "");
        if (!o.check) return v || undefined;
        checking = true;
        problem = "";
        return Promise.resolve(o.check(v)).then((said) => {
          checking = false;
          problem = said ?? "";
          return said ? undefined : v;
        });
      }
      problem = "";
      if (key.name === "left") at = Math.max(0, at - 1);
      else if (key.name === "right") at = Math.min(typed.length, at + 1);
      else if (key.name === "home" || (key.ctrl && key.name === "a")) at = 0;
      else if (key.name === "end" || (key.ctrl && key.name === "e")) at = typed.length;
      else if (key.name === "backspace" && at > 0) {
        typed = `${typed.slice(0, at - 1)}${typed.slice(at)}`;
        at--;
      } else if (key.ctrl && key.name === "u") {
        typed = "";
        at = 0;
      } else if (!key.ctrl && !key.meta && key.sequence && /^[^\u0000-\u001f\u007f]+$/u.test(key.sequence)) {
        typed = `${typed.slice(0, at)}${key.sequence}${typed.slice(at)}`;
        at += key.sequence.length;
      }
      return undefined;
    },
  );
  return value;
}

export interface Option<T> {
  value: T;
  label: string;
  /** Said dim after the label, in brackets. */
  hint?: string;
}

/** A choice's row: the label bright when it's the one at hand, its hint dim; a row too narrow for both drops the hint. */
function optionText(io: Io, o: Option<unknown>, lead: number, on: boolean): string {
  const { c } = io;
  const space = room(io) - lead;
  const hint = o.hint ? ` (${o.hint})` : "";
  if (visibleWidth(`${o.label}${hint}`) <= space) return `${on ? o.label : c.dim(o.label)}${c.dim(hint)}`;
  const label = oneRow(o.label, space);
  return on ? label : c.dim(label);
}

/** One of a list: ↑/↓ and Enter. */
export async function select<T>(io: Io, question: string, options: readonly Option<T>[], initial = 0): Promise<Option<T>> {
  const { c } = io;
  let at = Math.max(0, Math.min(options.length - 1, initial));
  return live(
    io,
    question,
    () => [
      ...options.map((o, i) => `${i === at ? c.bold("●") : c.dim("○")} ${optionText(io, o, 2, i === at)}`),
      c.dim("↑/↓ to move · Enter to choose · Esc to stop"),
    ],
    (key) => {
      if (key.name === "up" || key.name === "k") at = (at + options.length - 1) % options.length;
      if (key.name === "down" || key.name === "j") at = (at + 1) % options.length;
      return enter(key) ? options[at]! : undefined;
    },
  );
}

export interface MultiOptions {
  /** Ticked to begin with. */
  ticked?: readonly number[];
  /** Most that may be ticked. */
  max?: number;
  /** What Enter does, for the hint: "run". */
  enterWord?: string;
  /** Enter with none picked is an answer too: none. */
  none?: boolean;
}

/** Any of a list: ↑/↓ to move, Space to pick, Enter to go on. At least one must be picked, unless `none` says otherwise. */
export async function multiselect<T>(io: Io, question: string, options: readonly Option<T>[], o: MultiOptions = {}): Promise<Option<T>[]> {
  const { c } = io;
  const ticked = new Set((o.ticked ?? []).filter((i) => i >= 0 && i < options.length));
  let at = 0;
  let problem = "";
  return live(
    io,
    question,
    () => [
      // The arrow, not the brightness, says which row Space will pick: with no colour, nothing else would.
      ...options.map((opt, i) => `${i === at ? c.bold("›") : " "} ${ticked.has(i) ? c.bold("■") : c.dim("□")} ${optionText(io, opt, 4, i === at || ticked.has(i))}`),
      problem || c.dim(`↑/↓ to move · Space to pick · Enter to ${o.enterWord ?? "go on"} · Esc to stop`),
    ],
    (key) => {
      problem = "";
      if (key.name === "up" || key.name === "k") at = (at + options.length - 1) % options.length;
      if (key.name === "down" || key.name === "j") at = (at + 1) % options.length;
      if (key.name === "space") {
        if (ticked.has(at)) ticked.delete(at);
        else if (o.max && ticked.size >= o.max) problem = `At most ${o.max}: press Space on one to unpick it first.`;
        else ticked.add(at);
      }
      if (!enter(key)) return undefined;
      if (!ticked.size && !o.none) {
        problem = "Pick at least one with Space, or press Esc to stop.";
        return undefined;
      }
      return options.filter((_, i) => ticked.has(i));
    },
  );
}

/** Yes or no: y, n, or ←/→ and Enter. */
export async function confirm(io: Io, question: string, initial = false): Promise<boolean> {
  const { c } = io;
  let yes = initial;
  return live(
    io,
    question,
    () => [`${yes ? `${c.bold("●")} Yes` : c.dim("○ Yes")} ${c.dim("/")} ${yes ? c.dim("○ No") : `${c.bold("●")} No`}`, c.dim("y or n · Enter to choose · Esc to stop")],
    (key) => {
      if (key.name === "y") return "yes" as const;
      if (key.name === "n") return "no" as const;
      if (["left", "right", "up", "down", "tab"].includes(key.name ?? "")) yes = !yes;
      return enter(key) ? (yes ? ("yes" as const) : ("no" as const)) : undefined;
    },
  ).then((a) => a === "yes");
}
