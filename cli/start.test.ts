// The guided start and its prompts, driven by a fake keyboard, with a fake site, AI, suggest and run:
// no browser, no network, no AI.
//   node --test cli/start.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { confirm, multiselect, select, Stopped, text, type Io } from "./prompts.ts";
import { checkSite, guidedWanted, isLocal, resultLines, runStart, starBox, USE_CASES, whyNot, workflowFor, WORKFLOW_PATH, type FoundAi, type RunOutcome, type StartDeps, type StartRoutes } from "./start-command.ts";
import type { AgentSetup } from "./init.ts";
import { colors } from "./term.ts";
import type { GuidedHooks, Task, TaskEntry } from "./test-tasks.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";

const ENTER = "\r";
const DOWN = "\x1b[B";
const UP = "\x1b[A";
const SPACE = " ";
const ESC = "\x1b";
const CTRL_C = "\x03";
const BACKSPACE = "\x7f";

class Screen extends Writable {
  isTTY = true;
  columns: number;
  text = "";
  onText: () => void = () => {};
  constructor(columns = 80) {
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

/** A keyboard and a screen; `script` presses keys once each question shows. */
function terminal(script: [RegExp, string[]][], columns = 80) {
  const input = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (on: boolean) => void };
  input.isTTY = true;
  input.setRawMode = () => {};
  const out = new Screen(columns);
  const steps = [...script];
  let looked = 0;
  out.onText = () => {
    const [question, keys] = steps[0] ?? [];
    if (!question || !keys) return;
    if (!question.test(out.plain.slice(looked))) return;
    looked = out.plain.length;
    steps.shift();
    // Each key on its own tick, as a person types: a lone Esc then reads as Esc, not the start of an arrow.
    keys.forEach((key, i) => setTimeout(() => input.write(key), 5 * (i + 1)));
  };
  const signals = { on: () => {}, off: () => {} };
  const io: Io = { input, output: out, c: colors(false), signals };
  return { input, out, io, left: () => steps.map(([q]) => q) };
}

describe("prompts", () => {
  it("text: types, edits and takes it with Enter, checked first", async () => {
    const t = terminal([[/Name\?/, ["a", "b", "x", BACKSPACE, "c", ENTER]]]);
    const got = await text(t.io, "Name?", { check: (v) => (v.length < 2 ? "too short" : undefined) });
    assert.equal(got, "abc");
  });
  it("text: a problem keeps asking, and says what to do; a prefill is kept with Enter", async () => {
    const t = terminal([[/Site\?/, [ENTER]], [/Type one/, ["b", ENTER]]]);
    let calls = 0;
    const got = await text(t.io, "Site?", { initial: "a", check: async (v) => (++calls === 1 ? `Type one: ${v}` : undefined) });
    assert.equal(got, "ab");
    assert.match(t.out.plain, /Type one: a/);
  });
  it("select: arrows move round, Enter chooses", async () => {
    const t = terminal([[/Pick/, [DOWN, DOWN, DOWN, UP, ENTER]]]);
    const got = await select(t.io, "Pick", [{ value: 1, label: "one" }, { value: 2, label: "two", hint: "found" }, { value: 3, label: "three" }]);
    assert.equal(got.value, 3);
    assert.match(t.out.plain, /● two \(found\)/);
  });
  it("multiselect: Space picks, the ticked start, Enter needs one, and at most `max` can be picked (2 here)", async () => {
    const t = terminal([[/Tests/, [SPACE, DOWN, SPACE, ENTER]], [/Pick at least one/, [DOWN, SPACE, DOWN, SPACE, DOWN, SPACE, ENTER]]]);
    const got = await multiselect(t.io, "Tests", ["a", "b", "c", "d"].map((l, i) => ({ value: i, label: l })), { ticked: [0, 1], max: 2 });
    assert.deepEqual(got.map((o) => o.value), [2, 3], "both unpicked, then two others; a third is refused");
    assert.match(t.out.plain, /At most 2/);
  });
  it("confirm: No by default, y says yes", async () => {
    assert.equal(await confirm(terminal([[/Add\?/, [ENTER]]]).io, "Add?"), false);
    assert.equal(await confirm(terminal([[/Add\?/, ["y"]]]).io, "Add?"), true);
  });
  it("Esc and Ctrl-C stop with Stopped, the cursor given back", async () => {
    for (const key of [ESC, CTRL_C]) {
      const t = terminal([[/Q/, [key]]]);
      await assert.rejects(select(t.io, "Q", [{ value: 1, label: "one" }]), Stopped);
      assert.ok(t.out.text.endsWith("\x1b[?25h"), "cursor shown again");
    }
  });
  it("a row never wraps: long choices are cut at a word, with …", async () => {
    const t = terminal([[/Pick/, [ENTER]]], 40);
    await select(t.io, "Pick", [{ value: 1, label: "Search for something long enough to need more than one row here" }]);
    for (const line of t.out.plain.split(/\n|\x1b\[J/)) assert.ok(line.length <= 40, line);
    assert.match(t.out.plain, /Search for something long enough…/);
  });
});

const TASKS: Task[] = [
  { goal: "Search for Alan Turing and open his article", area: "search" },
  { goal: "Open the Featured article from the home page", area: "article" },
  { goal: "Open a random article", area: "navigation" },
];
const result = (verdict: TestResult["verdict"], more: Partial<TestResult> = {}): TestResult =>
  ({ goal: "g", url: "https://example.org", verdict, steps: [], passed: 0, ms: 4200, startedAt: "", actions: 0, friction: [], ...more }) as TestResult;

interface Fake {
  url?: string;
  ais?: FoundAi[];
  check?: StartDeps["checkSite"];
  suggest?: StartDeps["suggest"];
  ends?: (picked: number[]) => TaskEntry[];
  outcome?: RunOutcome;
  menu?: StartRoutes;
  setUp?: StartDeps["setUp"];
}

async function start(script: [RegExp, string[]][], fake: Fake = {}, cwd = tmpdir(), columns = 200) {
  const t = terminal(script, columns);
  const calls: { picked?: number[]; checked: string[]; saved?: string; kept: number; suggested: number } = { checked: [], kept: 0, suggested: 0 };
  let listed: Task[] = TASKS;
  const deps: StartDeps = {
    input: t.input,
    output: t.out,
    version: "9.9.9",
    env: {},
    cwd,
    savedUrl: () => fake.url,
    checkSite: fake.check ?? (async (url) => (calls.checked.push(url), { ok: true, url })),
    findAis: async () => fake.ais ?? [{ choice: "claude-code", label: "Claude Code" }, { choice: "anthropic", label: "Anthropic API key" }],
    suggest: fake.suggest ?? (async (url, _ai, phase) => (calls.suggested++, phase("Asking the AI"), { url, tasks: TASKS, keep: (final?: Task[]) => { calls.kept++; listed = final ?? TASKS; } })),
    run: async (_url, _ai, picked, hooks: GuidedHooks) => {
      calls.picked = picked;
      const ends = fake.ends?.(picked) ?? picked.map((i) => ({ task: listed[i]!, n: i + 1, result: result("pass"), saved: `/t/${i}.json`, ms: 4200 }));
      ends.forEach((e, k) => {
        hooks.begin(e.task, k, ends.length);
        hooks.event({ type: "planned", steps: [], replay: false });
        hooks.ended(e, k, ends.length);
      });
      return fake.outcome ?? { exit: 0 };
    },
    saveUrl: (url) => {
      calls.saved = url;
    },
    workflowText: (url) => `name: contextmachines\nurl: ${url}\n`,
    home: dirname(cwd),
    ...(fake.menu ? { menu: fake.menu } : {}),
    ...(fake.setUp ? { setUp: fake.setUp } : {}),
  };
  const code = await runStart(deps);
  assert.deepEqual(t.left(), [], "every question was asked");
  return { code, out: t.out.plain, calls };
}

describe("the guided start", () => {
  it("site, AI, pick, run, saved: each question answered on the rail", async () => {
    const r = await start([
      [/What's your site\?/, [..."example.org", ENTER]],
      [/Which AI/, [ENTER]],
      [/Pick some to test/, [ENTER]],
    ]);
    assert.equal(r.code, 0);
    assert.deepEqual(r.calls.picked, [0, 1], "the first two are picked to begin with");
    assert.match(r.out, /◆ {2}contextmachines 9\.9\.9/);
    assert.match(r.out, /◇ {2}What's your site\?\n│ {2}https:\/\/example\.org\n│ {2}✓ it loads/);
    assert.match(r.out, /Claude Code \(found · no key, no bill\)/);
    assert.match(r.out, /◇ {2}Which AI should run the tests\?\n│ {2}Claude Code/);
    assert.match(r.out, /Here's what a visitor can do on example\.org\. Pick some to test, or write your own:/);
    assert.match(r.out, /✎ Write my own test…/);
    assert.match(r.out, /│ {2}✓ PASS {6}Search for Alan Turing and open his article/);
    assert.match(r.out, /Saved 2\. Run them again any time: npx contextmachines test/);
    assert.match(r.out, /└ {2}Next: npx contextmachines init --yes --url https:\/\/example\.org in your app's folder, to set it up\n/, "one next step, outside a project");
    assert.match(r.out, /╭─+╮\n {2}│ {2}★ Like it\? Star Context Machines on GitHub → github\.com\/hughhellings\/contextmachines {2}│\n {2}╰─+╯/);
    assert.equal(r.calls.saved, "https://example.org", "the address is kept for next time");
    assert.doesNotMatch(r.out, /GitHub workflow/, "not a git folder: no workflow offered");
  });
  it("write your own: the last line asks for goals in plain words, checked like a typed goal, run with the picked ones", async () => {
    const r = await start([
      [/What's your site\?/, [..."example.org", ENTER]],
      [/Which AI/, [ENTER]],
      [/Pick some to test/, [UP, SPACE, ENTER]],
      [/What should work\?/, [..."your sentence here", ENTER]],
      [/isn't a goal the tester can run/, [...Array(18).fill(BACKSPACE), ..."Search for pasta and check the results show recipes", ENTER]],
      [/Another test\?/, [ENTER]],
    ]);
    const own = r.calls.picked!.filter((i: number) => i >= 2);
    assert.equal(own.length, 1, "the typed goal runs as one more task");
    assert.deepEqual(r.calls.picked!.slice(0, 2), [0, 1], "the ticked suggestions still run");
    assert.match(r.out, /· Search for pasta and check the results show recipes/);
  });
  it("prefills the saved address, and a saved AI is chosen first", async () => {
    const r = await start([[/What's your site\?/, [ENTER]], [/Which AI/, [ENTER]], [/Pick some/, [DOWN, DOWN, SPACE, ENTER]]], { url: "http://localhost:3000" });
    assert.match(r.out, /│ {2}http:\/\/localhost:3000\n/);
    assert.deepEqual(r.calls.picked, [0, 1, 2]);
    assert.equal(r.calls.saved, undefined, "the same address isn't written again");
  });
  it("a site that doesn't load says what to do and asks again; a 404 can be kept with a second Enter", async () => {
    let n = 0;
    const check: StartDeps["checkSite"] = async (url) => (++n === 1 ? { ok: false, problem: "Nothing answers at localhost:3000. Start your app (npm run dev, say), then press Enter again." } : n === 2 ? { ok: false, soft: true, problem: 'example.org shows "not found" (404).' } : { ok: true, url });
    const r = await start([
      [/What's your site\?/, [..."localhost:3000", ENTER]],
      [/Start your app/, [...Array(14).fill(BACKSPACE), ..."example.org/x", ENTER]],
      [/Press Enter again to test it anyway/, [ENTER]],
      [/Which AI/, [ENTER]],
      [/Pick some/, [ENTER]],
    ], { check });
    assert.equal(n, 2, "the second Enter on the same address isn't checked again");
    assert.match(r.out, /\? example\.org shows "not found" \(404\)\. Testing it anyway\./);
  });
  it("no AI found: says how to get one, nothing changed (exit 3)", async () => {
    const r = await start([[/What's your site\?/, [..."example.org", ENTER]]], { ais: [] });
    assert.equal(r.code, 3);
    assert.match(r.out, /Sign in to Claude Code \(run claude\) or Codex \(run codex login\), or set ANTHROPIC_API_KEY/);
    assert.doesNotMatch(r.out, /sk-/);
  });
  it("FAIL and NOT SURE get a reason and the report; BLOCKED says what to do", async () => {
    const ends = (): TaskEntry[] => [
      { task: TASKS[0]!, n: 1, ms: 9000, report: "/w/runs/a/report.html", result: result("fail", { steps: [{ n: 2, title: "Open his article", verdict: "failed", reason: "The heading Alan Turing (e15) never showed" } as TestResult["steps"][number]] }) },
      { task: TASKS[1]!, n: 2, ms: 9000, report: "/w/runs/b/report.html", result: result("not_sure", { goalJudge: { verdict: "fails", reason: "The page shows a different article" } }) },
      { task: TASKS[2]!, n: 3, ms: 9000, report: "/w/runs/c/report.html", result: result("blocked", { botWall: "Cloudflare's bot check" }) },
    ];
    const r = await start([[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [DOWN, ENTER]], [/Pick some/, [ENTER]]], { ends, outcome: { exit: 1 } });
    assert.equal(r.code, 1);
    assert.match(r.out, /✗ FAIL {6}Search for Alan Turing/);
    assert.match(r.out, /Step 2, Open his article: The heading Alan Turing never showed\./, "no element numbers");
    assert.match(r.out, /Report: \/w\/runs\/a\/report\.html/);
    assert.match(r.out, /\? NOT SURE {2}Open the Featured article/);
    assert.match(r.out, /The page shows a different article\./);
    assert.match(r.out, /⊘ BLOCKED {3}Open a random article/);
    assert.match(r.out, /Cloudflare's bot check kept the browser out\. .*staging/);
    assert.match(r.out, /Nothing saved: a test is saved once it passes/);
    assert.match(r.out, /└ {2}Next: npx contextmachines test "<what a visitor does>" --url https:\/\/example\.org\n$/, "nothing saved: no star box");
    assert.match(r.out, /AI: Anthropic API key/);
  });
  it("Esc at any question: Stopped. Nothing was changed. (exit 130)", async () => {
    for (const script of [
      [[/What's your site\?/, [ESC]]],
      [[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ESC]]],
      [[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [/Pick some/, [CTRL_C]]],
    ] as [RegExp, string[]][][]) {
      const r = await start(script);
      assert.equal(r.code, 130);
      assert.match(r.out, /└ {2}Stopped\. Nothing was changed\.\n$/);
      assert.equal(r.calls.picked, undefined, "nothing ran");
      assert.equal(r.calls.saved, undefined, "nothing saved");
      assert.equal(r.calls.kept, 0, "the suggested list isn't written before the pick is answered");
    }
  });
  it("the suggested list is written once the pick is answered, before the run", async () => {
    const r = await start([[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [/Pick some/, [ENTER]]]);
    assert.equal(r.calls.kept, 1);
  });
  it("a couldn't-run reason and a suggest failure are shown redacted", async () => {
    const r = await start([[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]]], { suggest: async () => { throw new Error("net::ERR at https://example.org/?token=abc123secretvalue Authorization: Bearer abcdefgh12345678"); } });
    assert.equal(r.code, 3);
    assert.doesNotMatch(r.out, /abc123secretvalue|abcdefgh12345678/);
    assert.match(r.out, /token=REDACTED/);
    const why = whyNot({ couldNot: "page https://user:hunter2@example.org/?api_key=s3cr3tvalue99 closed" })!;
    assert.doesNotMatch(why, /hunter2|s3cr3tvalue99/);
    assert.match(why, /^It couldn't run: page https:\/\/example\.org\/\?api_key=REDACTED closed\.$/);
  });
  it("suggest failing says why and what to do instead", async () => {
    const r = await start([[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]]], { suggest: async () => { throw new Error("Couldn't look at the site: the page never loaded."); } });
    assert.equal(r.code, 3);
    assert.match(r.out, /Couldn't find what to test on example\.org: Couldn't look at the site: the page never loaded\. Try again, or give a goal yourself: npx contextmachines test/);
  });
  describe("the GitHub workflow", () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "cm-start-"));
      mkdirSync(join(dir, ".git"));
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));
    it("is offered in a git folder once something is saved, No by default", async () => {
      const r = await start([[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [/Pick some/, [ENTER]], [/Add a GitHub workflow/, [ENTER]]], {}, dir);
      assert.match(r.out, /◇ {2}Add a GitHub workflow so they run on every change\?\n│ {2}No/);
      assert.throws(() => readFileSync(join(dir, WORKFLOW_PATH)));
    });
    it("after a yes, written from the shipped template", async () => {
      const r = await start([[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [/Pick some/, [ENTER]], [/Add a GitHub workflow/, ["y"]]], {}, dir);
      assert.match(readFileSync(join(dir, WORKFLOW_PATH), "utf8"), /url: https:\/\/example\.org/);
      assert.match(r.out, /│ {2}Wrote \.github[\\/]workflows[\\/]contextmachines\.yml\. Commit it with contextmachines\/tests\//);
      assert.doesNotMatch(r.out, /fill in the step/);
    });
    it("ends with one next step: init --yes for this site in a project that isn't set up, a run again in one that is", async () => {
      const keys: [RegExp, string[]][] = [[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [/Pick some/, [ENTER]], [/Add a GitHub workflow/, [ENTER]]];
      const inside = await start(keys, {}, dir);
      assert.match(inside.out, /└ {2}Next: npx contextmachines init --yes --url https:\/\/example\.org, to set up this project\n/);
      assert.equal(inside.out.match(/Next:/g)?.length, 1);
      writeFileSync(join(dir, "contextmachines.config.json"), "{}\n");
      assert.match((await start(keys, {}, dir)).out, /└ {2}Next: npx contextmachines test, to run them again\n/);
    });
    it("for a local site, says to fill in the step that starts the app first", async () => {
      const r = await start([[/What's your site\?/, [..."localhost:5173", ENTER]], [/Which AI/, [ENTER]], [/Pick some/, [ENTER]], [/Add a GitHub workflow/, ["y"]]], {}, dir);
      assert.match(readFileSync(join(dir, WORKFLOW_PATH), "utf8"), /url: http:\/\/localhost:5173/);
      assert.match(r.out, /First, in that file, fill in the step that starts your app: in GitHub nothing answers at localhost:5173 until it does/);
    });
  });
});

describe("the menu: what do you want to do?", () => {
  /** Routes that only say they were taken, with what. */
  const routes = (exits: { learn?: number; ui?: number } = {}, plan?: AgentSetup) => {
    const took: string[] = [];
    const menu: StartRoutes = {
      learn: async (site, ai) => (took.push(`learn ${site} ${ai}`), exits.learn ?? 0),
      agentSetup: (site, ai) => (took.push(`agent ${site} ${ai}`), plan),
      openUi: async (site, ai) => (took.push(`ui ${site} ${ai}`), exits.ui ?? 0),
    };
    return { menu, took };
  };
  const upTo: [RegExp, string[]][] = [[/What's your site\?/, [..."example.org", ENTER]], [/Which AI/, [DOWN, ENTER]]];
  const choose = (n: number): [RegExp, string[]] => [/What do you want to do\?/, [...Array(n).fill(DOWN), ENTER]];
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cm-menu-"));
    mkdirSync(join(dir, ".git"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("comes after the site and the AI, five short choices with a hint each, the first to begin with", async () => {
    const { menu } = routes();
    const r = await start([...upTo, choose(0), [/Pick some/, [ENTER]], [/Add a GitHub workflow/, [ENTER]]], { menu }, dir);
    assert.ok(r.out.indexOf("Which AI should run the tests?") < r.out.indexOf("What do you want to do?"));
    assert.ok(r.out.indexOf("What do you want to do?") < r.out.indexOf("Pick some to test"));
    for (const o of USE_CASES) assert.match(r.out, new RegExp(`${o.label.replace(/[?']/g, ".")} \\(${o.hint!.replace(/[?:]/g, ".")}\\)`));
    assert.match(r.out, /● Test my site/, "the first chosen to begin with");
    assert.equal(USE_CASES.length, 5);
  });
  it("1. Test my site: the tests are suggested, picked and run, as without the menu", async () => {
    const { menu, took } = routes();
    const r = await start([...upTo, choose(0), [/Pick some/, [ENTER]], [/Add a GitHub workflow/, [ENTER]]], { menu }, dir);
    assert.equal(r.code, 0);
    assert.match(r.out, /◇ {2}What do you want to do\?\n│ {2}Test my site\n/);
    assert.deepEqual(r.calls.picked, [0, 1]);
    assert.deepEqual(took, [], "no other route");
  });
  it("1. under init, the coding-agent step is still asked last", async () => {
    const { menu, took } = routes();
    let asked = 0;
    const setUp = (): AgentSetup => (asked++, { changes: [], warnings: [], apply: () => ({ applied: 0 }) });
    const r = await start([...upTo, choose(0), [/Pick some/, [ENTER]], [/Add a GitHub workflow/, [ENTER]]], { menu, setUp }, dir);
    assert.equal(r.code, 0);
    assert.equal(asked, 1);
    assert.match(r.out, /Set up this project for your coding agent\?\n│ {2}Already set up/);
    assert.deepEqual(took, []);
  });
  it("2. Find what's broken: hands the site and AI to learn, its exit code the start's; nothing suggested or run", async () => {
    const { menu, took } = routes({ learn: 4 });
    const r = await start([...upTo, choose(1)], { menu }, dir);
    assert.equal(r.code, 4);
    assert.deepEqual(took, ["learn https://example.org anthropic"]);
    assert.equal(r.calls.suggested, 0);
    assert.equal(r.calls.picked, undefined);
    assert.match(r.out, /◇ {2}What do you want to do\?\n│ {2}Find what's broken\n/);
    assert.match(r.out, /└ {2}Exploring example\.org, as npx contextmachines learn https:\/\/example\.org does:\n$/);
  });
  it("3. Set up my coding agent: lists the files, one yes writes them, and init's last step isn't asked again", async () => {
    let applied = 0;
    const plan: AgentSetup = { changes: [{ verb: "create", path: ".mcp.json", why: "the MCP server" }] as AgentSetup["changes"], warnings: [], apply: () => (applied++, { applied: 1 }) };
    const { menu, took } = routes({}, plan);
    let initAsked = 0;
    const setUp = () => (initAsked++, plan);
    const r = await start([...upTo, choose(2), [/◆ {2}Set up this project for your coding agent\?/, [ENTER]]], { menu, setUp }, dir);
    assert.equal(r.code, 0);
    assert.deepEqual(took, ["agent https://example.org anthropic"]);
    assert.equal(applied, 1);
    assert.equal(initAsked, 0, "init's own setup step isn't asked after it");
    assert.equal(r.out.match(/Set up this project for your coding agent\?/g)?.length, 2, "asked once (its live row, then its answer)");
    assert.match(r.out, /create +\.mcp\.json +the MCP server/);
    assert.match(r.out, /Yes: 1 file set up/);
    assert.equal(r.calls.suggested, 0);
    assert.match(r.out, /└ {2}Next: npx contextmachines learn https:\/\/example\.org, to write the map your coding agent reads\n$/);
  });
  it("3. outside a project it writes nothing and says where to run it", async () => {
    const home = mkdtempSync(join(tmpdir(), "cm-menu-home-"));
    try {
      const { menu, took } = routes();
      const t = terminal([...upTo, choose(2)], 200);
      const code = await runStart({ input: t.input, output: t.out, version: "9.9.9", env: {}, cwd: home, home, savedUrl: () => undefined, checkSite: async (url) => ({ ok: true, url }), findAis: async () => [{ choice: "claude-code", label: "Claude Code" }, { choice: "anthropic", label: "Anthropic API key" }], suggest: async () => assert.fail("not suggested"), run: async () => assert.fail("not run"), menu });
      assert.equal(code, 3);
      assert.deepEqual(took, []);
      assert.match(t.out.plain.replace(/\s+/g, " "), /run npx contextmachines init --yes --url https:\/\/example\.org in your app's folder\. └ Nothing was changed\./);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it("4. Run my tests on every change: writes the workflow at once, nothing suggested or run", async () => {
    const { menu, took } = routes();
    const r = await start([...upTo, choose(3)], { menu }, dir);
    assert.equal(r.code, 0);
    assert.deepEqual(took, []);
    assert.equal(r.calls.suggested, 0);
    assert.match(readFileSync(join(dir, WORKFLOW_PATH), "utf8"), /url: https:\/\/example\.org/);
    assert.match(r.out, /Wrote \.github[\\/]workflows[\\/]contextmachines\.yml\./);
    assert.match(r.out, /└ {2}Next: npx contextmachines, then Test my site, to save the tests it runs\n$/, "no saved tests here yet");
    const again = await start([...upTo, choose(3)], { menu }, dir);
    assert.match(again.out, /contextmachines\.yml is already there\. Nothing was changed\./, "never over one that's there");
  });
  it("4. outside a git folder: says why, writes nothing (exit 3)", async () => {
    rmSync(join(dir, ".git"), { recursive: true });
    const r = await start([...upTo, choose(3)], { menu: routes().menu }, dir);
    assert.equal(r.code, 3);
    assert.match(r.out, /isn't a git repository/);
    assert.throws(() => readFileSync(join(dir, WORKFLOW_PATH)));
  });
  it("5. Use it in my browser: opens ui with the site and AI, its exit code the start's", async () => {
    const { menu, took } = routes({ ui: 0 });
    const r = await start([...upTo, choose(4)], { menu }, dir);
    assert.equal(r.code, 0);
    assert.deepEqual(took, ["ui https://example.org anthropic"]);
    assert.equal(r.calls.suggested, 0);
    assert.match(r.out, /└ {2}Opening the app with example\.org in its address box, as npx contextmachines ui does:\n$/);
  });
  it("Esc or Ctrl-C at the menu: exit 130, nothing taken, nothing written", async () => {
    for (const key of [ESC, CTRL_C]) {
      const { menu, took } = routes();
      const r = await start([...upTo, [/What do you want to do\?/, [key]]], { menu }, dir);
      assert.equal(r.code, 130);
      assert.match(r.out, /└ {2}Stopped\. Nothing was changed\.\n$/);
      assert.deepEqual(took, []);
      assert.equal(r.calls.suggested, 0);
      assert.equal(r.calls.saved, undefined);
      assert.deepEqual(readdirSync(dir), [".git"], "no file written");
    }
  });
});

describe("its pieces", () => {
  it("the star box: one row where there's room, two where there isn't, none when too narrow", () => {
    const plain = colors(false);
    const wide = starBox(plain, 120)!;
    assert.equal(wide.length, 3);
    assert.match(wide[1]!, /★ Like it\? Star Context Machines on GitHub → github\.com\/hughhellings\/contextmachines/);
    const narrow = starBox(plain, 80)!;
    assert.equal(narrow.length, 4);
    for (const row of narrow) assert.ok(row.length < 80, row);
    assert.equal(new Set(narrow.map((row) => row.length)).size, 1, "its sides line up");
    assert.equal(starBox(plain, 40), undefined);
  });
  it("the star box is never drawn without a terminal or with NO_COLOR (its gate is guidedWanted and colour)", () => {
    const t = terminal([], 200);
    assert.equal(guidedWanted({ input: t.input, output: t.out }, { NO_COLOR: "1" }), false);
    assert.equal(guidedWanted({ input: t.input, output: { isTTY: false } }, {}), false);
    assert.equal(guidedWanted({ input: t.input, output: t.out }, { CI: "1" }), false);
  });
  it("asks only at a terminal, never in CI, with NO_COLOR, a dumb terminal or an agent", () => {
    const tty = { input: { isTTY: true }, output: { isTTY: true } };
    assert.equal(guidedWanted(tty, {}), true);
    assert.equal(guidedWanted({ input: { isTTY: false }, output: { isTTY: true } }, {}), false);
    assert.equal(guidedWanted({ input: { isTTY: true }, output: { isTTY: false } }, {}), false);
    for (const env of [{ CI: "1" }, { NO_COLOR: "1" }, { TERM: "dumb" }, { CLAUDECODE: "1" }]) assert.equal(guidedWanted(tty, env), false, JSON.stringify(env));
  });
  it("a result's lines wrap at words beside the verdict, never mid-word", () => {
    const entry: TaskEntry = { task: { goal: "Search for Alan Turing and open his article, then scroll to the references", area: "search" }, n: 1, ms: 1000, report: "/r.html", result: result("fail", { stopped: "the 3-minute budget ran out" }) };
    const lines = resultLines(entry, colors(false), 40, undefined, "/");
    for (const l of lines) assert.ok(l.length <= 40, l);
    assert.equal(lines[0], "✗ FAIL      Search for Alan Turing and");
    assert.ok(lines.some((l) => l.startsWith("            It stopped early: the")), lines.join("\n"));
  });
  it("a report is a clickable link where the terminal takes links", () => {
    const entry: TaskEntry = { task: TASKS[0]!, n: 1, ms: 1, report: "/w/r.html", result: result("not_sure") };
    const lines = resultLines(entry, colors(false), 80, { file: (p) => `file://${p}` }, "/w");
    assert.ok(lines.at(-1)!.includes("\x1b]8;;file:///w/r.html\x1b\\r.html"));
  });
  it("a report outside this folder shows its whole path, a look-alike sibling folder too", () => {
    const at = (report: string) => resultLines({ task: TASKS[0]!, n: 1, ms: 1, report, result: result("not_sure") }, colors(false), 200, undefined, resolve("/w")).at(-1)!;
    assert.ok(at(resolve("/w", "sub", "r.html")).endsWith(join("sub", "r.html")) && !at(resolve("/w", "sub", "r.html")).includes(resolve("/w")));
    assert.ok(at(resolve("/wx", "r.html")).endsWith(resolve("/wx", "r.html")));
    assert.ok(at(resolve("/r.html")).endsWith(resolve("/r.html")));
  });
  it("why a task didn't pass, plainly", () => {
    assert.equal(whyNot({ notRun: "a bot check stopped the first task" }), "Not run: a bot check stopped the first task.");
    assert.equal(whyNot({ couldNot: "the browser closed" }), "It couldn't run: the browser closed.");
    assert.equal(whyNot({ result: result("pass") }), undefined);
  });
  it("the site check: loads, moves, 404 and 5xx are soft, nothing answering is not; only ever a GET", async () => {
    const methods: string[] = [];
    const fake = (status: number, url = "https://example.org/") => (async (_u: unknown, init?: RequestInit) => (methods.push(init?.method ?? "GET"), { status, url, body: null })) as unknown as typeof fetch;
    assert.deepEqual(await checkSite("https://example.org/", fake(200)), { ok: true, url: "https://example.org/" });
    assert.deepEqual(await checkSite("https://example.org/", fake(200, "https://www.example.com/")), { ok: true, url: "https://www.example.com/", note: "it moves to www.example.com" });
    assert.equal((await checkSite("https://example.org/", fake(403))).ok, true, "a guard against scripts: the browser tries");
    assert.deepEqual(await checkSite("https://example.org/", fake(404)), { ok: false, soft: true, problem: 'example.org shows "not found" (404).' });
    assert.equal((await checkSite("https://example.org/", fake(502)) as { soft?: boolean }).soft, true);
    const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    assert.match((await checkSite("http://localhost:3000/", down) as { problem: string }).problem, /Start your app/);
    assert.ok(methods.every((m) => m === "GET"));
  });
  it("the workflow comes from the repository's template, pointed at a public site", () => {
    const text = workflowFor("https://example.org");
    assert.ok(text, "the template is found");
    assert.match(text!, /hughhellings\/contextmachines\/action\/ci@/);
    assert.match(text!, /url: https:\/\/example\.org/);
    assert.match(workflowFor("http://localhost:3000")!, /url: http:\/\/localhost:3000/);
    assert.match(workflowFor("http://localhost:5173")!, /url: http:\/\/localhost:5173/, "a local site's own port");
    assert.match(workflowFor("http://localhost:5173")!, /# Start your app here/, "the start step is left for the person to fill in");
    assert.equal(isLocal("http://localhost:5173"), true);
    assert.equal(isLocal("http://127.0.0.1"), true);
    assert.equal(isLocal("https://localhost.example.com"), false);
  });
});

describe("the command line", () => {
  const cli = fileURLToPath(new URL("./contextmachines.ts", import.meta.url));
  const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "", env: { ...process.env, NO_COLOR: "1" } });
  it("with no terminal, plain npx contextmachines prints the help as before", () => {
    const r = run([]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^contextmachines \d/);
    assert.match(r.stdout, /^ {2}start +the guided start/m);
  });
  it("start with no terminal says what to run instead (exit 2)", () => {
    const r = run(["start"]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /start asks you questions, so it needs a terminal/);
    assert.match(r.stderr, /Try: npx contextmachines test --url https:\/\/yoursite\.com --suggest/);
  });
  it("help start explains it, with its keys and exit codes", () => {
    const r = run(["help", "start"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Asks your site .* then what you want to do: test your site, find what's broken/s);
    assert.match(r.stdout, /Esc, Ctrl-C +stop/);
    assert.match(r.stdout, /Exit codes:\n {2}0 +every picked test passed/);
  });
});
