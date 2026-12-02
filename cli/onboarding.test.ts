// The way in: plain init opens the guided start and ends with the coding-agent setup, the brand intro
// at its top, and the help that names init first. A fake keyboard, site, AI and run: no browser, no
// network, no AI.
//   node --test cli/onboarding.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { agentOfferFor, agentSetupFor, CONFIG_FILE } from "./init.ts";
import { INTRO_MAX_MS, introKind, introWanted, LOGO_FRAMES, LOGO_MIN_COLUMNS, LOGO_MIN_ROWS, LOGO_ROWS, LOGO_WIDTH, logoFrames, logoSchedule, playIntro, SWEEP_MAX_MS, sweepFrames, sweepSchedule, type IntroEnd } from "./intro.ts";
import { text, type Io } from "./prompts.ts";
import { initOpensStart, initUrl, liveStartDeps, menuArgs, ownCommand, runStart, type FoundAi, type StartDeps } from "./start-command.ts";
import { colors, visibleWidth } from "./term.ts";
import type { GuidedHooks, Task } from "./test-tasks.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";

const ENTER = "\r";
const ASK = /What do you want to know or do/;
/** The one Next line of a first run that asked the first suggestion: ask it again. */
const NEXT = /└ {2}Next: npx contextmachines ask "When was Alan Turing born" --url https:\/\/example\.org, to ask again\n/;
const ESC = "\x1b";
const CTRL_C = "\x03";
const cli = fileURLToPath(new URL("./contextmachines.ts", import.meta.url));
/** This shell's environment with no coding agent's marks, so the CLI acts as it would for a person. */
const personEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDECODE|CLAUDE_CODE_|CODEX_|CURSOR_AGENT|GEMINI_CLI|AIDER_|CONTEXTMACHINES_NO_PROMPT|CI$)/.test(name)));

class Screen extends Writable {
  isTTY = true;
  columns: number;
  text = "";
  onText: () => void = () => {};
  constructor(columns = 120) {
    super();
    this.columns = columns;
  }
  override _write(chunk: Buffer, _encoding: string, done: () => void): void {
    this.text += chunk.toString();
    done();
    this.onText();
  }
  get plain(): string {
    return stripVTControlCharacters(this.text);
  }
}

function terminal(script: [RegExp, string[]][], columns = 120) {
  const input = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (on: boolean) => void; raw: boolean[] };
  input.isTTY = true;
  input.raw = [];
  input.setRawMode = (on) => void input.raw.push(on);
  const out = new Screen(columns);
  const steps = [...script];
  let looked = 0;
  out.onText = () => {
    const [question, keys] = steps[0] ?? [];
    if (!question || !keys) return;
    if (!question.test(out.plain.slice(looked))) return;
    looked = out.plain.length;
    steps.shift();
    keys.forEach((key, i) => setTimeout(() => input.write(key), 5 * (i + 1)));
  };
  const signals = { on: () => {}, off: () => {} };
  const io: Io = { input, output: out, c: colors(false), signals };
  return { input, out, io, left: () => steps.map(([q]) => q) };
}

// A question first: the box's first suggestion, so Enter on an empty box asks it.
const TASKS: Task[] = [
  { goal: "When was Alan Turing born", area: "question", question: true },
  { goal: "Open the Featured article from the home page", area: "article" },
];
const pass = (): TestResult => ({ goal: "g", url: "https://example.org", verdict: "pass", steps: [], passed: 0, ms: 4200, startedAt: "", actions: 0, friction: [] }) as unknown as TestResult;

async function guided(script: [RegExp, string[]][], cwd: string, more: Partial<StartDeps> & { ais?: FoundAi[]; saves?: boolean } = {}) {
  const t = terminal(script);
  let listed = TASKS;
  const deps: StartDeps = {
    input: t.input,
    output: t.out,
    version: "9.9.9",
    env: {},
    cwd,
    home: dirname(cwd),
    savedUrl: () => undefined,
    checkSite: async (url) => ({ ok: true, url }),
    findAis: async () => more.ais ?? [{ choice: "claude-code", label: "Claude Code" }, { choice: "anthropic", label: "Anthropic API key" }],
    suggest: async (url) => ({ url, tasks: TASKS, keep: (final) => void (listed = final ?? TASKS) }),
    run: async (_url, _ai, picked, hooks: GuidedHooks) => {
      picked.forEach((i, k) => {
        hooks.begin(listed[i]!, k, picked.length);
        hooks.ended({ task: listed[i]!, n: i + 1, ms: 4200, result: pass(), ...(more.saves === false ? {} : { saved: `/t/${i}.json` }), report: join(cwd, "contextmachines", "runs", `r${i}`, "report.html") }, k, picked.length);
      });
      return { exit: 0 };
    },
    ...more,
  };
  const code = await runStart(deps);
  assert.deepEqual(t.left(), [], "every question was asked");
  return { code, out: t.out.plain };
}

/** Every file under a folder, to prove what was written. */
function files(dir: string): string[] {
  const found: string[] = [];
  const walk = (folder: string, prefix = "") => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) walk(join(folder, entry.name), `${name}/`);
      else found.push(name);
    }
  };
  walk(dir);
  return found.sort();
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cm-onb-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("init's routing", () => {
  const tty = { input: { isTTY: true }, output: { isTTY: true } };
  it("init at a terminal opens the guided run, alone or with only an address; NO_COLOR only takes the colour", () => {
    assert.equal(initOpensStart([], tty, {}), true);
    assert.equal(initOpensStart([], tty, { NO_COLOR: "1" }), true);
    for (const args of [["--url", "http://localhost:3000"], ["--url=localhost:3000"], ["example.org"]]) assert.equal(initOpensStart(args, tty, {}), true, args.join(" "));
    assert.equal(initUrl(["--url", "http://localhost:3000"]), "http://localhost:3000");
    assert.equal(initUrl(["example.org"]), "example.org");
    assert.equal(initUrl([]), undefined);
  });
  it("--yes, --help, or anything that isn't only an address keep init's own setup, as before", () => {
    for (const args of [["--yes"], ["-y"], ["--yes", "--url", "http://localhost:3000"], ["--url", "http://localhost:3000", "--yes"], ["--help"], ["--url"], ["not an address"], ["a", "b"]]) assert.equal(initOpensStart(args, tty, {}), false, args.join(" "));
  });
  it("an address holding a sign-in or a token is refused as before: usage error, nothing written", () => {
    for (const url of ["https://example.org/?token=abc123secretvalue", "https://user:pw@example.org/"]) {
      assert.equal(initUrl(["--url", url]), undefined);
      assert.equal(initOpensStart(["--url", url], tty, {}), false, "left to init's own refusal");
      const r = spawnSync(process.execPath, [cli, "init", "--url", url], { cwd: dir, encoding: "utf8", input: "", env: { ...personEnv(), NO_COLOR: "1" } });
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /holds a sign-in or a token/);
      assert.deepEqual(files(dir), []);
    }
  });
  it("no terminal, CI, a dumb terminal or a coding agent keep init's own setup", () => {
    assert.equal(initOpensStart([], { input: { isTTY: false }, output: { isTTY: true } }, {}), false);
    assert.equal(initOpensStart([], { input: { isTTY: true }, output: { isTTY: false } }, {}), false);
    for (const env of [{ CI: "1" }, { TERM: "dumb" }, { CLAUDECODE: "1" }, { CODEX_SANDBOX: "seatbelt" }, { CURSOR_AGENT: "1" }, { CONTEXTMACHINES_NO_PROMPT: "1" }]) assert.equal(initOpensStart([], tty, env), false, JSON.stringify(env));
  });
  it("off a terminal, plain init still says to use --yes, exit 2, and writes nothing", () => {
    for (const extra of [{}, { CLAUDECODE: "1" }]) {
      const r = spawnSync(process.execPath, [cli, "init"], { cwd: dir, encoding: "utf8", input: "", env: { ...personEnv(), NO_COLOR: "1", ...extra } });
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /npx contextmachines init --yes --url/);
      assert.deepEqual(files(dir), []);
    }
  });
});

describe("the intro", () => {
  const tty = { input: { isTTY: true }, output: { isTTY: true, columns: 100 } };
  /** The frames as drawn: each synchronized write, its escape codes stripped. */
  const drawnFrames = (text: string) => text.split("\x1b[?2026h").slice(1).map((s) => stripVTControlCharacters(s.split("\x1b[?2026l")[0]!).replaceAll("\r", ""));
  const finalMark = logoFrames(colors(false)).at(-1)!.join("\n");
  it("plays only for a person at a terminal with colour", () => {
    assert.equal(introWanted(tty, {}), true);
  });
  it("is skipped off a terminal, in CI, with NO_COLOR, a dumb terminal, a coding agent, CONTEXTMACHINES_NO_INTRO=1 or a very narrow window", () => {
    assert.equal(introWanted({ input: { isTTY: false }, output: { isTTY: true, columns: 100 } }, {}), false);
    assert.equal(introWanted({ input: { isTTY: true }, output: { isTTY: false, columns: 100 } }, {}), false);
    assert.equal(introWanted({ input: { isTTY: true }, output: { isTTY: true, columns: 30 } }, {}), false);
    for (const env of [{ CI: "1" }, { NO_COLOR: "1" }, { TERM: "dumb" }, { CLAUDECODE: "1" }, { CODEX_SANDBOX: "x" }, { CONTEXTMACHINES_NO_INTRO: "1" }]) assert.equal(introWanted(tty, env), false, JSON.stringify(env));
  });
  it("where it's skipped, the live start writes nothing and doesn't wait", async () => {
    const deps = liveStartDeps("9.9.9");
    for (const env of [{ CI: "1" }, { NO_COLOR: "1" }, { TERM: "dumb" }, { CLAUDECODE: "1" }, { CONTEXTMACHINES_NO_INTRO: "1" }]) {
      const t = terminal([]);
      const began = Date.now();
      assert.equal(await deps.intro!(t.io, env), "off");
      assert.ok(Date.now() - began < 50);
      assert.equal(t.out.text, "", JSON.stringify(env));
    }
  });
  it("draws the big mark from 60 columns and a tall enough window; the one-line sweep below that", () => {
    assert.equal(introKind({ columns: 120 }), "logo");
    assert.equal(introKind({ columns: LOGO_MIN_COLUMNS }), "logo");
    assert.equal(introKind({ columns: LOGO_MIN_COLUMNS - 1 }), "sweep");
    assert.equal(introKind({ columns: 45 }), "sweep");
    assert.equal(introKind({ columns: 120, rows: LOGO_MIN_ROWS - 1 }), "sweep", "too short: it would scroll off");
    assert.equal(introKind({ columns: 120, rows: LOGO_MIN_ROWS }), "logo");
    assert.ok(LOGO_WIDTH <= LOGO_MIN_COLUMNS, `${LOGO_WIDTH} columns`);
  });
  it("the mark fits in 60 columns in every frame, and fades in light to solid, never back", () => {
    const plain = logoFrames(colors(false));
    assert.equal(plain.length, LOGO_FRAMES);
    for (const frame of logoFrames(colors(true))) {
      assert.equal(frame.length, LOGO_ROWS);
      for (const row of frame) assert.ok(visibleWidth(row) <= LOGO_MIN_COLUMNS, row);
    }
    const level = (ch: string) => " ░▒▓█".indexOf(ch);
    for (let k = 1; k < plain.length; k++)
      plain[k]!.forEach((row, r) => [...row].forEach((ch, x) => assert.ok(level(ch) >= level(plain[k - 1]![r]![x] ?? " "), `frame ${k} row ${r} col ${x}`)));
    // Early frames light, a middle frame with every shade, the last one solid.
    const all = (k: number) => plain[k]!.join("");
    assert.match(all(2), /░/);
    assert.doesNotMatch(all(2), /█/);
    for (const shade of ["░", "▒", "▓", "█"]) assert.ok(all(7).includes(shade), shade);
    assert.match(all(LOGO_FRAMES - 1), /█/);
    assert.doesNotMatch(all(LOGO_FRAMES - 1), /[░▒▓]/);
    // Whole and solid, the shape is the same as the frames' shape: no cell that never fills.
    plain.forEach((frame) => frame.forEach((row, r) => [...row].forEach((ch, x) => ch !== " " && assert.equal(plain.at(-1)![r]![x], "█"))));
  });
  it("in our two tones: \"context\" bold, \"machines\" bold cyan", () => {
    const final = logoFrames(colors(true)).at(-1)!;
    const rows = final.filter((row) => row.trim());
    assert.equal(rows.length, 10);
    for (const row of rows.slice(0, 5)) {
      assert.match(row, /\x1b\[1m/);
      assert.doesNotMatch(row, /\x1b\[36m/);
    }
    for (const row of rows.slice(5)) assert.match(row, /\x1b\[1m\x1b\[36m█/);
  });
  it("takes about 1.2 to 1.5 s, at most INTRO_MAX_MS (1.6 s), however slow the clock, and still ends whole", async () => {
    assert.ok(INTRO_MAX_MS <= 1600);
    const planned = logoSchedule(LOGO_FRAMES).reduce((a, b) => a + b, 0);
    assert.ok(planned >= 1200 && planned <= 1500, `${planned} ms`);
    assert.ok(sweepSchedule(sweepFrames(colors(false)).length).reduce((a, b) => a + b, 0) <= SWEEP_MAX_MS);
    for (const step of [0, 120, 400]) {
      let clock = 0;
      const waits: number[] = [];
      const t = terminal([]);
      const end = await playIntro(t.io, { now: () => (clock += step), sleep: async (ms) => void waits.push(ms) });
      assert.equal(end, "shown");
      assert.ok(waits.reduce((a, b) => a + b, 0) <= INTRO_MAX_MS, `${waits}`);
      assert.equal(drawnFrames(t.out.text).at(-1), finalMark, `step ${step}: the last frame is the whole mark`);
    }
  });
  it("leaves the mark on screen, a blank row under it, the cursor shown and raw mode off; each frame one synchronized write", async () => {
    const t = terminal([]);
    assert.equal(await playIntro(t.io, { sleep: async () => {} }), "shown");
    assert.ok(t.out.text.startsWith("\x1b[?25l"), "cursor hidden while it plays");
    assert.ok(t.out.text.endsWith("\n\n\x1b[?25h"), "a blank row, then the cursor back on a fresh row");
    assert.equal(t.out.text.split("\x1b[?2026h").length, t.out.text.split("\x1b[?2026l").length);
    const frames = drawnFrames(t.out.text);
    assert.equal(frames.length, LOGO_FRAMES);
    assert.equal(frames.at(-1), finalMark);
    // Every redraw goes back to the mark's top row first, so frames land on each other.
    assert.equal(t.out.text.split(`\x1b[${LOGO_ROWS - 1}A`).length - 1, LOGO_FRAMES - 1);
    assert.doesNotMatch(t.out.text, /\x1b\[J/, "nothing wiped");
    assert.deepEqual(t.input.raw, [true, false]);
  });
  it("under 60 columns, the old sweep: it settles into the title's row and leaves no lines", async () => {
    const t = terminal([], 50);
    await playIntro(t.io, { sleep: async () => {} });
    assert.ok(t.out.text.startsWith("\x1b[?25l"));
    assert.ok(t.out.text.endsWith("\r\x1b[2K\x1b[?25h"), "row cleared, cursor back");
    assert.doesNotMatch(t.out.text, /\n/, "no stray lines");
    assert.doesNotMatch(t.out.plain, /[░▒▓█]/);
    assert.match(t.out.plain, /◆ {2}contextmachines/);
    assert.deepEqual(t.input.raw, [true, false]);
  });
  it("any key skips straight to the whole mark; Ctrl-C stops it and wipes it, and the start says so", async () => {
    for (const [key, want] of [["x", "skipped"], [ENTER, "skipped"], [CTRL_C, "stopped"]] as [string, IntroEnd][]) {
      const t = terminal([]);
      const began = Date.now();
      const playing = playIntro(t.io);
      setTimeout(() => t.input.write(key), 5);
      assert.equal(await playing, want);
      assert.ok(Date.now() - began < 1000, "cut short");
      assert.ok(t.out.text.endsWith("\x1b[?25h"));
      if (want === "skipped") {
        assert.equal(drawnFrames(t.out.text).at(-1), finalMark, "the last frame drawn is the whole mark");
        assert.ok(drawnFrames(t.out.text).length < LOGO_FRAMES, "the fade was cut");
        assert.ok(t.out.text.endsWith("\n\n\x1b[?25h"));
      } else assert.ok(t.out.text.endsWith(`\x1b[${LOGO_ROWS - 1}A\r\x1b[J\x1b[?25h`), "wiped from its top row down");
    }
    const r = await guided([], dir, { intro: async () => "stopped" });
    assert.equal(r.code, 130);
    assert.match(r.out, /◆ {2}contextmachines 9\.9\.9[^\n]*\n│\n└ {2}Stopped\. Nothing was changed\.\n$/);
  });
  it("what's typed while it plays skips it and reaches the first question: a letter, a paste; a skip key alone doesn't", async () => {
    for (const [typed, rest, want] of [["l", "ocalhost:3999\r", "localhost:3999"], ["localhost:3999", "\r", "localhost:3999"], [ENTER, "x\r", "x"], [" ", "x\r", "x"]] as const) {
      const t = terminal([]);
      const playing = playIntro(t.io);
      setTimeout(() => t.input.write(typed), 5);
      assert.equal(await playing, "skipped");
      const asked = text(t.io, "What's your site?");
      setTimeout(() => t.input.write(rest), 5);
      assert.equal(await asked, want, JSON.stringify(typed));
    }
  });
  it("the first frame already shows the mark beginning: no blank frame", () => {
    assert.match(logoFrames(colors(false))[0]!.join(""), /░/);
  });
  it("a window made narrower than the mark while it plays ends the fade and clears the screen, instead of redrawing over wrapped rows", async () => {
    const t = terminal([], 100);
    const playing = playIntro(t.io);
    setTimeout(() => {
      t.out.columns = 50;
      t.out.emit("resize");
    }, 5);
    assert.equal(await playing, "skipped");
    assert.ok(drawnFrames(t.out.text).length < LOGO_FRAMES, "the fade was cut");
    assert.ok(t.out.text.endsWith("\x1b[2J\x1b[H\x1b[?25h"));
    // Wider is fine: it plays on.
    const wide = terminal([], 100);
    const going = playIntro(wide.io, { sleep: async () => {} });
    wide.out.columns = 140;
    wide.out.emit("resize");
    assert.equal(await going, "shown");
  });
  it("in the start, the mark comes first, then the one-line welcome, then the first question", async () => {
    const r = await guided([[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], dir, { intro: (io) => playIntro({ ...io, signals: { on: () => {}, off: () => {} } }, { sleep: async () => {} }) });
    assert.equal(r.code, 0);
    const mark = r.out.lastIndexOf(finalMark);
    const welcome = r.out.indexOf("◆  contextmachines 9.9.9 · ask any site, get proven answers and guides");
    assert.ok(mark >= 0 && welcome > mark, "welcome under the mark");
    assert.equal(r.out.slice(mark + finalMark.length, welcome), "\n\n", "one blank row between them");
    assert.ok(r.out.indexOf("Which site?") > welcome);
  });
  it("never runs between the questions or the tests: only once, before the title", async () => {
    let calls = 0;
    const r = await guided([[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], dir, { intro: async () => (calls++, "shown") });
    assert.equal(calls, 1);
    assert.equal(r.code, 0);
  });
});
describe("the start's screens", () => {
  it("one AI found: said, not asked", async () => {
    const r = await guided([[/Which site\?/, [..."example.org", ENTER]], [ASK, [ENTER]]], dir, { ais: [{ choice: "codex", label: "Codex" }] });
    assert.equal(r.code, 0);
    assert.doesNotMatch(r.out, /◆ {2}Which AI/);
    assert.match(r.out, /◇ {2}Which AI should do the work\?\n│ {2}Codex \(found · no key, no bill\)/);
  });
  it("ends with the question's line, its report, and how to ask it again", async () => {
    const r = await guided([[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], dir);
    assert.match(r.out, /│ {3}✓ When was Alan Turing born \d+\.\ds · saved\n│ {4}Report {4}contextmachines[\\/]runs[\\/]r0[\\/]report\.html\n/);
    assert.match(r.out, /Saved: npx contextmachines test runs it again with no AI/);
  });
  it("outside a project the coding agent isn't offered, and nothing is written", async () => {
    const r = await guided([[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], dir, { setUp: (site, ai, signedIn) => agentOfferFor(dir, site, ai, { claude: signedIn.includes("claude-code") }) });
    assert.doesNotMatch(r.out, /coding agent/);
    assert.deepEqual(files(dir), []);
  });
});

describe("init's coding-agent step, after the result", () => {
  const setUp: StartDeps["setUp"] = (site, ai, signedIn) => agentOfferFor(dir, site, ai, { claude: signedIn.includes("claude-code"), codex: signedIn.includes("codex") });
  const ran: [RegExp, string[]][] = [[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]];
  const keys = (list: string[], apply?: string[]): [RegExp, string[]][] => [...ran, [/◆ {2}Let your coding agent use this\?/, list], ...(apply ? [[/◆ {2}Apply\?/, apply] as [RegExp, string[]]] : [])];
  // A project folder: the step is offered only in one. An empty .git folder holds no file.
  beforeEach(() => mkdirSync(join(dir, ".git")));

  it("one ticked list, the changes, then Apply? (Yes): it writes what init --yes writes for the agents found", async () => {
    const r = await guided(keys([ENTER], [ENTER]), dir, { setUp, init: true });
    assert.equal(r.code, 0);
    assert.match(r.out, /● Yes \/ ○ No/, "Yes to begin with");
    assert.ok(r.out.indexOf("◇  Changes:") < r.out.indexOf("◆  Apply?"), "the changes are listed before the question");
    assert.match(r.out, /◇ {2}Applied \d+ changes\n/);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, CONFIG_FILE), "utf8")), { url: "https://example.org", ai: "claude-code" });
    assert.match(readFileSync(join(dir, ".mcp.json"), "utf8"), /"contextmachines"/);
    assert.match(readFileSync(join(dir, "AGENTS.md"), "utf8"), /@contextmachines\/PRODUCT\.md/);
    assert.ok(existsSync(join(dir, ".agents/skills/contextmachines/SKILL.md")), "the skill");
    assert.ok(!existsSync(join(dir, ".cursor")) && !existsSync(join(dir, ".codex")), "only the agents found");
    assert.match(readFileSync(join(dir, ".gitignore"), "utf8"), /contextmachines\/\.session\.json/);
    assert.ok(!existsSync(join(dir, ".github")), "never a pull request check without its own yes");
    assert.match(r.out, NEXT);
    assert.equal(r.out.match(/Next:/g)?.length, 1);
    assert.doesNotMatch(r.out, /Learn your app now|Let your AI read your code|Give your coding agent the map|Nothing's answering yet/);
  });
  it("Cursor's folder here: its entry is ticked, and Claude Code's isn't unless it's signed in", async () => {
    mkdirSync(join(dir, ".cursor"));
    await guided(keys([ENTER], [ENTER]), dir, { setUp, ais: [{ choice: "anthropic", label: "Anthropic API key" }] });
    assert.match(readFileSync(join(dir, ".cursor", "mcp.json"), "utf8"), /"contextmachines"/);
    assert.ok(!existsSync(join(dir, ".mcp.json")), "Claude Code not found here");
  });
  it("Apply? no writes nothing, and the next step is to ask it again", async () => {
    const r = await guided(keys([ENTER], ["n"]), dir, { setUp });
    assert.equal(r.code, 0);
    assert.match(r.out, /◇ {2}Apply\?\n│ {2}No: nothing written/);
    assert.match(r.out, NEXT);
    assert.deepEqual(files(dir), []);
  });
  it("Esc or Ctrl-C there stops: exit 130, the test is kept, no files are changed", async () => {
    for (const script of [keys([ESC]), keys([CTRL_C]), keys([ENTER], [ESC])]) {
      const r = await guided(script, dir, { setUp });
      assert.equal(r.code, 130);
      assert.match(r.out, /└ {2}Stopped\. Your saved test is kept; no files were changed\.\n$/);
      assert.deepEqual(files(dir), []);
    }
  });
  it("Ctrl-C at the AI, at the box or with words typed in it stops with 130 and writes nothing", async () => {
    const site: [RegExp, string[]] = [/Which site\?/, [..."example.org", ENTER]];
    const scripts: [RegExp, string[]][][] = [
      [site, [/Which AI/, [CTRL_C]]],
      [site, [/Which AI/, [ENTER]], [ASK, [CTRL_C]]],
      [site, [/Which AI/, [ENTER]], [ASK, [..."How much", CTRL_C]]],
    ];
    for (const script of scripts) {
      const r = await guided(script, dir, { setUp });
      assert.equal(r.code, 130, r.out);
      assert.match(r.out, /Stopped\. Nothing was changed\.\n$/);
      assert.doesNotMatch(r.out, /coding agent use this/);
      assert.deepEqual(files(dir), []);
    }
  });
  it("outside a project, as in the home folder, it isn't offered, and the agents' global files stay as they are", async () => {
    const home = mkdtempSync(join(tmpdir(), "cm-home-"));
    try {
      mkdirSync(join(home, ".codex"));
      writeFileSync(join(home, ".codex", "config.toml"), "model = \"x\"\n");
      mkdirSync(join(home, ".cursor"));
      mkdirSync(join(home, ".claude"));
      const before = files(home);
      const r = await guided(ran, home, { setUp: (s, a, signedIn) => agentOfferFor(home, s, a, { claude: signedIn.includes("claude-code") }), home });
      assert.equal(r.code, 0);
      assert.doesNotMatch(r.out, /coding agent use this/);
      assert.match(r.out, NEXT);
      assert.deepEqual(files(home), before);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it("keeps existing files: they only gain our line or entry", async () => {
    writeFileSync(join(dir, "CLAUDE.md"), "# My rules\n\nBe kind.\n");
    writeFileSync(join(dir, ".mcp.json"), `${JSON.stringify({ mcpServers: { mine: { command: "mine" } } }, null, 2)}\n`);
    writeFileSync(join(dir, CONFIG_FILE), `${JSON.stringify({ url: "https://old.example", mine: true }, null, 2)}\n`);
    await guided(keys([ENTER], [ENTER]), dir, { setUp });
    const claude = readFileSync(join(dir, "CLAUDE.md"), "utf8");
    assert.ok(claude.startsWith("# My rules\n\nBe kind.\n"), claude);
    assert.match(claude, /@contextmachines\/PRODUCT\.md/);
    assert.ok(!existsSync(join(dir, "AGENTS.md")), "no second agent file");
    const mcp = JSON.parse(readFileSync(join(dir, ".mcp.json"), "utf8"));
    assert.deepEqual(Object.keys(mcp.mcpServers).sort(), ["contextmachines", "mine"]);
    const config = JSON.parse(readFileSync(join(dir, CONFIG_FILE), "utf8"));
    assert.equal(config.mine, true, "a person's own key stays");
    assert.equal(config.url, "https://example.org");
  });
  it("is offered even when the test wasn't saved", async () => {
    const r = await guided(keys([ENTER], [ENTER]), dir, { setUp, saves: false });
    assert.ok(existsSync(join(dir, CONFIG_FILE)));
    assert.match(r.out, NEXT);
  });
  it("no AI found: init says how to set the folder up without tests", async () => {
    const r = await guided([[/Which site\?/, [..."example.org", ENTER]]], dir, { setUp, ais: [], init: true });
    assert.equal(r.code, 3);
    assert.match(r.out.replace(/\s+/g, " "), /To set the folder up without tests: npx contextmachines init --yes/);
    assert.deepEqual(files(dir), []);
  });
});

describe("help", () => {
  const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "", env: { ...personEnv(), NO_COLOR: "1" } });
  it("lists init first under Start here, as the guided first run", () => {
    const r = run(["--help"]);
    assert.equal(r.status, 0, r.stderr);
    const block = r.stdout.slice(r.stdout.indexOf("Start here:"), r.stdout.indexOf("More:"));
    assert.match(block, /^Start here:\n {2}init +the guided first run, then sets up your coding agent\n/m);
    assert.match(r.stdout, /Ask any website how it works or how to do something/);
    assert.doesNotMatch(r.stdout, /Tests any web app/);
    assert.match(r.stdout, /new here\? npx contextmachines init/);
  });
  it("help init explains both ways: guided at a terminal, the setup alone with --yes; never learn", () => {
    const r = run(["help", "init"]);
    assert.equal(r.status, 0, r.stderr);
    const words = r.stdout.replace(/\s+/g, " ");
    assert.match(words, /In a terminal, init is the guided first run/);
    assert.match(words, /With --yes, or in CI or from a coding agent, it sets the folder up without running anything/);
    assert.doesNotMatch(words, /learn/);
    assert.match(r.stdout, /Exit codes:\n {2}0 /);
    // The guided run is start's: a question gets an answer, "how to …" a guide; never "the test".
    assert.match(words, /A question gets an ANSWER only when the page's own words prove it/);
    assert.match(words, /step-by-step guide/);
    assert.doesNotMatch(words, /one thing (?:to try|tried)|the test (?:passed|failed|was not sure)/);
  });
});

describe("your own words, under init", () => {
  const setUp: StartDeps["setUp"] = (site, ai) => agentOfferFor(dir, site, ai);
  const routes = (took: string[]): NonNullable<StartDeps["menu"]> => ({
    learn: async (site) => (took.push(`learn ${site}`), 0),
    agentSetup: (site, ai) => (took.push("agent"), agentSetupFor(dir, site, ai)),
    openUi: async (site) => (took.push(`ui ${site}`), 0),
  });
  const upTo = (words: string, site = "example.org"): [RegExp, string[]][] => [[/Which site\?/, [...site, ENTER]], [/Which AI/, [ENTER]], [ASK, [...words, ENTER]]];
  beforeEach(() => mkdirSync(join(dir, ".git")));

  it("offers the skill as how to ask, guide and test with it, not as a tester's", () => {
    const skill = agentOfferFor(dir, "example.org", "claude-code").options.find((o) => o.value === "skill");
    assert.equal(skill?.hint, "how to ask, guide and test with it");
  });

  it("set up my coding agent writes what init --yes writes, keeps your files, and isn't asked again", async () => {
    writeFileSync(join(dir, "CLAUDE.md"), "# My rules\n\nBe kind.\n");
    const took: string[] = [];
    const r = await guided([...upTo("set up my coding agent"), [/◆ {2}Set up this project for your coding agent\?/, [ENTER]]], dir, { setUp, menu: routes(took) });
    assert.equal(r.code, 0);
    assert.deepEqual(took, ["agent"]);
    assert.ok(readFileSync(join(dir, "CLAUDE.md"), "utf8").startsWith("# My rules\n\nBe kind.\n"));
    assert.match(readFileSync(join(dir, ".mcp.json"), "utf8"), /"contextmachines"/);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, CONFIG_FILE), "utf8")), { url: "https://example.org", ai: "claude-code" });
    assert.equal(r.out.match(/◇ {2}Set up this project for your coding agent\?/g)?.length, 1, "asked once");
    assert.doesNotMatch(r.out, /Let your coding agent use this/);
  });
  it("a question in your own words is answered, and the coding-agent step follows it", async () => {
    const took: string[] = [];
    const r = await guided([...upTo("How much are the socks?"), [/◆ {2}Let your coding agent use this\?/, [ENTER]], [/◆ {2}Apply\?/, ["n"]], [/Add a GitHub workflow/, [ENTER]]], dir, { setUp, menu: routes(took), workflowText: () => "name: x\n" });
    assert.equal(r.code, 0);
    assert.deepEqual(took, []);
    assert.match(r.out, /✓ How much are the socks\?/);
    assert.match(r.out, /No: nothing written/);
  });
  it("Ctrl-C at the question: exit 130, nothing written", async () => {
    const took: string[] = [];
    const r = await guided([[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [ASK, [CTRL_C]]], dir, { setUp, menu: routes(took) });
    assert.equal(r.code, 130);
    assert.deepEqual(took, []);
    assert.deepEqual(files(dir), []);
  });
  it("find what's broken and open it in my browser get the site as typed, never the redacted address", async () => {
    const site = "https://preview.example.com/?token=not-a-real-token";
    for (const [words, want] of [["find what's broken", `learn ${site}`], ["open it in my browser", `ui ${site}`]] as const) {
      const took: string[] = [];
      const r = await guided(upTo(words, site), dir, { setUp, menu: routes(took) });
      assert.equal(r.code, 0);
      assert.deepEqual(took, [want]);
    }
    assert.deepEqual(menuArgs("learn", site, "codex"), ["learn", site, "--ai", "codex"]);
    assert.deepEqual(menuArgs("ui", "https://user:pw@staging.example.com/", "codex"), ["ui", "--url", "https://user:pw@staging.example.com/", "--ai", "codex"]);
    assert.deepEqual(menuArgs("learn", "https://example.com/share/8f3a9c2e7b1d4f6a", "codex")[1], "https://example.com/share/8f3a9c2e7b1d4f6a");
  });
  it("run tests on every change asks where the tests are saved, not a fixed folder", async () => {
    for (const saved of [true, false]) {
      rmSync(join(dir, ".github"), { recursive: true, force: true });
      const r = await guided([...upTo("run tests on every change"), [/◆ {2}Add \.github\/workflows\/contextmachines\.yml/, ["y"]]], dir, { setUp, menu: routes([]), workflowText: () => "name: contextmachines\n", hasSavedTests: () => saved });
      assert.equal(r.code, 0);
      assert.match(r.out, saved ? /commit it and push/ : /then ask one thing, to save the tests/);
    }
  });
  it("the live start has every route and the coding-agent step, and hands on to its own commands with their exit code", async () => {
    const live = liveStartDeps("9.9.9");
    const menu = live.menu!;
    assert.equal(typeof menu.learn, "function");
    assert.equal(typeof menu.agentSetup, "function");
    assert.equal(typeof menu.openUi, "function");
    assert.equal(typeof live.setUp, "function", "plain start has the step too");
    assert.equal(typeof live.localSite, "function");
    const fake = join(dir, "fake-cli.mjs");
    writeFileSync(fake, "process.exit(process.argv[2] === 'learn' && process.argv[3] === 'https://example.org' ? 4 : 1);\n");
    assert.equal(await ownCommand(["learn", "https://example.org", "--ai", "codex"], fake), 4);
  });
});
