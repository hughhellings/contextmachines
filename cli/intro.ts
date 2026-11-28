/**
 * The brand moment at the top of the guided start. On a window wide and tall enough, the name is drawn
 * big, two words in block letters, and fades in with shade characters, light to solid (░ ▒ ▓ █), in a
 * wave from the top left: about 1.4 s, never more than INTRO_MAX_MS. It stays on screen, a blank row
 * under it, and the title (the one-line welcome) follows straight below. On a narrower window the name
 * sweeps in, letter by letter, on the title's own row instead (about half a second) and settles into it.
 *
 * Any key skips to the last frame, and what was typed (other than Enter, Esc or Space) is kept for the
 * first question; Ctrl-C (or a signal) stops the start as a question would, and wipes what was drawn. Only for a person at a terminal with colour: a pipe, CI, NO_COLOR, a dumb terminal, a
 * coding agent, a very narrow window or CONTEXTMACHINES_NO_INTRO=1 gets the title straight away.
 */
import { agentCalling, colorWanted, columnsOf, type Colors } from "./term.ts";
import type { PromptInput, PromptOutput } from "./prompts.ts";

/** The longest the intro may take, whatever the timers do. */
export const INTRO_MAX_MS = 1600;
/** Narrower than this, no intro at all. */
export const INTRO_MIN_COLUMNS = 40;
/** As wide as this (and tall enough), the big mark; narrower, the one-line sweep. */
export const LOGO_MIN_COLUMNS = 60;
/** A window shorter than this would scroll the mark off before the first question: the sweep instead. */
export const LOGO_MIN_ROWS = 22;

/** The fade: this many frames, each FRAME_MS, then the whole mark held for HOLD_MS. 15 × 80 + 200 = 1.4 s. */
export const LOGO_FRAMES = 16;
export const LOGO_FRAME_MS = 80;
export const LOGO_HOLD_MS = 200;

/** The sweep: each letter's time, and the pause once the name is whole. 15 letters: about 0.5 s. */
export const SWEEP_MAX_MS = 800;
export const INTRO_LETTER_MS = 26;
export const INTRO_HOLD_MS = 110;

const WORD = "contextmachines";
/** Where "machines" starts: the two words in two tones, as in the wordmark. */
const SPLIT = "context".length;

/** Keys that only skip the intro: nothing to give the first question. */
const SKIP_KEYS = new Set(["\r", "\n", "\r\n", "\x1b", " "]);

/** How the intro ended: played, skipped by a key, stopped (Ctrl-C), or not wanted here. */
export type IntroEnd = "shown" | "skipped" | "stopped" | "off";

/** Whether the intro may play: a person at a terminal with colour, and nobody asked for it off. */
export function introWanted(io: { input: { isTTY?: boolean }; output: { isTTY?: boolean; columns?: number } }, env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    Boolean(io.input.isTTY) &&
    Boolean(io.output.isTTY) &&
    colorWanted(io.output, env) &&
    !env.CI &&
    env.TERM !== "dumb" &&
    !agentCalling(env) &&
    env.CONTEXTMACHINES_NO_INTRO !== "1" &&
    columnsOf(io.output) >= INTRO_MIN_COLUMNS
  );
}

/** Which intro fits this window: the big mark, or the one-line sweep. */
export function introKind(output: { columns?: number; rows?: number }): "logo" | "sweep" {
  if (columnsOf(output) < LOGO_MIN_COLUMNS) return "sweep";
  if (typeof output.rows === "number" && output.rows > 0 && output.rows < LOGO_MIN_ROWS) return "sweep";
  return "logo";
}

// ---------------------------------------------------------------------------------------------------
// The big mark.

/** Our block letters, five rows tall, strokes two cells wide so they read as bold. */
const GLYPHS: Record<string, string[]> = {
  c: [" ████ ", "██    ", "██    ", "██    ", " ████ "],
  o: [" ████ ", "██  ██", "██  ██", "██  ██", " ████ "],
  n: ["██  ██", "███ ██", "██████", "██ ███", "██  ██"],
  t: ["██████", "  ██  ", "  ██  ", "  ██  ", "  ██  "],
  e: ["██████", "██    ", "█████ ", "██    ", "██████"],
  x: ["██  ██", " ████ ", "  ██  ", " ████ ", "██  ██"],
  m: ["██   ██", "███ ███", "███████", "██ █ ██", "██   ██"],
  a: [" ████ ", "██  ██", "██████", "██  ██", "██  ██"],
  h: ["██  ██", "██  ██", "██████", "██  ██", "██  ██"],
  i: ["████", " ██ ", " ██ ", " ██ ", "████"],
  s: [" █████", "██    ", " ████ ", "    ██", "█████ "],
};
/** Where the mark starts: under the title's words, past its "◆  ". */
const INDENT = 3;

function block(word: string): string[] {
  return [0, 1, 2, 3, 4].map((row) => [...word].map((letter) => GLYPHS[letter]![row]).join(" "));
}

/** The mark's rows, plain: a blank row, "context", a blank row, "machines". Which word each row is, for its tone. */
const MARK: { cells: string; word: 0 | 1 | -1 }[] = [
  { cells: "", word: -1 },
  ...block("context").map((cells) => ({ cells, word: 0 as const })),
  { cells: "", word: -1 },
  ...block("machines").map((cells) => ({ cells, word: 1 as const })),
];
/** The mark's height and width in cells, its indent included. */
export const LOGO_ROWS = MARK.length;
export const LOGO_WIDTH = INDENT + Math.max(...MARK.map((r) => r.cells.length));

const SHADES = [" ", "░", "▒", "▓", "█"] as const;
/** How much of the fade each cell takes, as a share of the whole: the rest is the wave crossing the mark. */
const CELL_SPAN = 0.45;

/** How solid a cell is at progress p (0 to 1): 0 is not there yet, 4 is solid. Every cell is solid at p = 1. */
function shadeAt(row: number, col: number, p: number): number {
  // The wave runs from the top left to the bottom right; a row counts double, as a cell is twice as tall as it is wide.
  const far = LOGO_WIDTH + 2 * LOGO_ROWS;
  const begins = ((col + 2 * row) / far) * (1 - CELL_SPAN);
  const done = Math.min(1, Math.max(0, (p - begins) / CELL_SPAN));
  // A cell whose wave has begun shows at least the lightest shade: no frame is blank.
  return p >= 1 ? 4 : done <= 0 ? 0 : Math.min(4, Math.max(1, Math.floor(done * 4 + 1e-9)));
}

/** One row of the mark at progress p, painted: light shades dim, solid ones bold, "machines" in cyan. */
function paintRow(c: Colors, r: number, p: number): string {
  const { cells, word } = MARK[r]!;
  if (!cells) return "";
  const tone = (s: string) => (word === 1 ? c.cyan(s) : s);
  const style = (level: number, s: string) => (level === 0 ? s : level <= 2 ? c.dim(tone(s)) : level === 3 ? tone(s) : c.bold(tone(s)));
  let out = " ".repeat(INDENT);
  let run = "";
  let runLevel = -1;
  const flush = () => {
    if (run) out += style(runLevel, run);
    run = "";
  };
  for (let x = 0; x < cells.length; x++) {
    const level = cells[x] === " " ? 0 : shadeAt(r, INDENT + x, p);
    if (level !== runLevel) {
      flush();
      runLevel = level;
    }
    run += SHADES[level];
  }
  flush();
  return out.trimEnd();
}

/** The fade's frames, each the whole mark (LOGO_ROWS rows); the last is the mark solid. */
export function logoFrames(c: Colors, count = LOGO_FRAMES): string[][] {
  return Array.from({ length: count }, (_, k) => MARK.map((_, r) => paintRow(c, r, (k + 1) / count)));
}

/** The planned time of each fade frame: what playIntro waits after drawing it. */
export function logoSchedule(frames: number): number[] {
  return Array.from({ length: frames }, (_, k) => (k === frames - 1 ? LOGO_HOLD_MS : LOGO_FRAME_MS));
}

// ---------------------------------------------------------------------------------------------------
// The one-line sweep, for a narrower window.

/**
 * The rows the sweep draws, in order: the marker, then one more letter each frame with a bright
 * scan head after it; the last frame is the whole name in its two tones, ready for the title.
 */
export function sweepFrames(c: Colors): string[] {
  const tone = (letter: string, at: number) => (at < SPLIT ? c.bold(letter) : c.cyan(letter));
  const frames: string[] = [];
  for (let n = 0; n <= WORD.length; n++) {
    const shown = [...WORD.slice(0, n)].map((letter, at) => (at === n - 1 ? c.bold(c.cyan(letter)) : tone(letter, at))).join("");
    frames.push(`${c.bold("◆")}  ${shown}${n < WORD.length ? c.cyan("▌") : ""}`);
  }
  frames.push(`${c.bold("◆")}  ${[...WORD].map(tone).join("")}`);
  return frames;
}

/** The planned time of each sweep frame. */
export function sweepSchedule(frames: number): number[] {
  return Array.from({ length: frames }, (_, k) => (k === frames - 1 ? INTRO_HOLD_MS : INTRO_LETTER_MS));
}

// ---------------------------------------------------------------------------------------------------

export interface IntroIo {
  input: PromptInput;
  output: PromptOutput;
  c: Colors;
  signals?: { on(event: "SIGINT" | "SIGTERM", f: () => void): unknown; off(event: "SIGINT" | "SIGTERM", f: () => void): unknown };
}

/** Each frame in one synchronized write, so the terminal shows it whole: no flicker. */
const synced = (s: string) => `\x1b[?2026h${s}\x1b[?2026l`;

/**
 * Plays the intro, the cursor hidden while it does and shown again after. The big mark is drawn from
 * the current row down and left in place, the cursor on a fresh row a blank row under it; the sweep
 * clears its row again. Either way the caller then writes the title where the cursor is. After Ctrl-C
 * the mark is wiped too, and the caller writes the title and "Stopped" there. Keys typed while it plays
 * skip it and are put back for the first question, all but a skip key alone (Enter, Esc, Space). A window
 * resized narrower than the mark while it plays would wrap its rows: the fade ends and the screen is
 * cleared instead, the title at the top. `sleep` and `now` are the clock, for tests.
 */
export async function playIntro(io: IntroIo, o: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<IntroEnd> {
  const { input, output } = io;
  const signals = io.signals ?? process;
  const now = o.now ?? Date.now;
  let ended: IntroEnd | undefined;
  let wake: () => void = () => {};
  const stop = (how: IntroEnd) => {
    ended ??= how;
    wake();
  };
  // What was typed, to give back: a paste or the first letters of the address.
  const typed: (Buffer | string)[] = [];
  const onData = (chunk: Buffer | string) => {
    const text = String(chunk);
    if (text.includes("\x03")) return stop("stopped");
    if (!SKIP_KEYS.has(text)) typed.push(chunk);
    stop("skipped");
  };
  // Narrower than the mark, its rows wrap and moving back to its top lands elsewhere.
  let narrowed = false;
  const onResize = () => {
    if (columnsOf(output as { columns?: number }) >= LOGO_WIDTH) return;
    narrowed = true;
    stop("skipped");
  };
  const screen = output as { on?: (event: "resize", f: () => void) => unknown; off?: (event: "resize", f: () => void) => unknown };
  const onSignal = () => stop("stopped");
  // Waits the frame's time, or less if a key or a signal comes first.
  const wait = (ms: number) =>
    o.sleep
      ? o.sleep(ms)
      : new Promise<void>((done) => {
          const timer = setTimeout(done, ms);
          wake = () => {
            clearTimeout(timer);
            done();
          };
        });
  const kind = introKind(output as { columns?: number; rows?: number });
  // The big mark is many rows: once drawn, the cursor sits on its last row.
  let drawn = false;
  const toTop = () => `\x1b[${LOGO_ROWS - 1}A\r`;
  const drawLogo = (rows: string[]) => {
    output.write(synced(`${drawn ? toTop() : "\r"}${rows.map((row) => `\x1b[2K${row}`).join("\n")}`));
    drawn = true;
  };
  input.on("data", onData);
  if (kind === "logo") screen.on?.("resize", onResize);
  signals.on("SIGINT", onSignal);
  signals.on("SIGTERM", onSignal);
  input.setRawMode?.(true);
  input.resume();
  output.write("\x1b[?25l");
  const began = now();
  try {
    if (kind === "sweep") {
      const frames = sweepFrames(io.c);
      const times = sweepSchedule(frames.length);
      for (let k = 0; k < frames.length && !ended; k++) {
        output.write(synced(`\r\x1b[2K${frames[k]}`));
        // Never longer than the cap, however slow the timers run.
        const left = SWEEP_MAX_MS - (now() - began);
        if (left <= 0) break;
        await wait(Math.min(times[k]!, left));
      }
      return ended ?? "shown";
    }
    const frames = logoFrames(io.c);
    const times = logoSchedule(frames.length);
    let last = -1;
    for (let k = 0; k < frames.length && !ended; k++) {
      drawLogo(frames[k]!);
      last = k;
      const left = INTRO_MAX_MS - (now() - began);
      if (left <= 0) break;
      await wait(Math.min(times[k]!, left));
    }
    if (ended === "stopped" || narrowed) return ended ?? "skipped";
    // Skipped, or out of time: straight to the mark whole.
    if (last !== frames.length - 1) drawLogo(frames[frames.length - 1]!);
    return ended ?? "shown";
  } finally {
    input.off("data", onData);
    screen.off?.("resize", onResize);
    signals.off("SIGINT", onSignal);
    signals.off("SIGTERM", onSignal);
    input.setRawMode?.(false);
    input.pause();
    // Paused first, so nothing reads it before the first question does.
    if (ended !== "stopped" && typed.length && input.unshift)
      input.unshift(typed.every((t) => typeof t === "string") ? typed.join("") : Buffer.concat(typed.map((t) => (typeof t === "string" ? Buffer.from(t) : t))));
    if (kind === "sweep") output.write("\r\x1b[2K\x1b[?25h");
    // Resized narrower than the mark: its wrapped rows can't be found again, so the screen is cleared.
    else if (narrowed && drawn) output.write("\x1b[2J\x1b[H\x1b[?25h");
    // Stopped: wiped, so the title and "Stopped" go where the mark was.
    else if (ended === "stopped" || !drawn) output.write(`${drawn ? `${toTop()}\x1b[J` : "\r\x1b[2K"}\x1b[?25h`);
    // Left on screen: a blank row under it, and the cursor on the row after, for the title.
    else output.write("\n\n\x1b[?25h");
  }
}
