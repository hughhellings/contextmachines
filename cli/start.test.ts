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
import type { GuideDone } from "./guide-command.ts";
import { ASK_NEITHER } from "./ask-command.ts";
import { checkSite, guideOffer, guidedWanted, isLocal, runStart, starLine, READ_AS_WORDS, routeIntent, workflowFor, WORKFLOW_PATH, type FoundAi, type RunOutcome, type StartDeps, type StartRoutes } from "./start-command.ts";
import { notPassedRows, sectionLines, testLines } from "./run-tree.ts";
import { taskTree } from "./test-tasks.ts";
import type { AgentOffer, AgentSetup } from "./init.ts";
import { colors } from "./term.ts";
import { nearPath } from "./where.ts";
import type { GuidedHooks, Task, TaskEntry } from "./test-tasks.ts";
import type { PlannedStep, TestResult } from "../packages/scanner/src/tester/types.ts";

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
  it("text with suggestions: Enter on an empty box takes the one marked, ↑/↓ moves it, typing writes your own", async () => {
    const offers = ["How much is Pro?", "How to invite a teammate", "What are the hours?"];
    const first = terminal([[/Ask\?/, [ENTER]]]);
    assert.equal(await text(first.io, "Ask?", { placeholder: "Ask a question", suggestions: offers }), offers[0]);
    assert.match(first.out.plain, /│ {2}Ask a question\n│ {2}› How much is Pro\?\n│ {4}How to invite a teammate\n│ {4}What are the hours\?\n/);
    const moved = terminal([[/Ask\?/, [DOWN, DOWN, DOWN, UP, ENTER]]]);
    assert.equal(await text(moved.io, "Ask?", { suggestions: offers }), offers[2], "round, then back one");
    const own = terminal([[/Ask\?/, [..."hi", DOWN, ENTER]]]);
    assert.equal(await text(own.io, "Ask?", { suggestions: offers }), "hi", "↓ doesn't take a suggestion once words are typed");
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

// A question first: the box's first suggestion, so Enter on an empty box asks it.
const TASKS: Task[] = [
  { goal: "When was Alan Turing born", area: "question", question: true },
  { goal: "Open the Featured article from the home page", area: "article" },
  { goal: "Open a random article", area: "navigation" },
];
const QUESTIONS: Task[] = [
  { goal: "How much is the cheapest plan?", area: "question", question: true },
  { goal: "What are the opening hours?", area: "question", question: true },
];
const result = (verdict: TestResult["verdict"], more: Partial<TestResult> = {}): TestResult =>
  ({ goal: "g", url: "https://example.org", verdict, steps: [], passed: 0, ms: 4200, startedAt: "", actions: 0, friction: [], ...more }) as TestResult;
const PLAN = [{ title: "Open the home page" }, { title: "Search for Alan Turing" }, { title: "Open his article" }] as PlannedStep[];

interface Fake {
  url?: string;
  ais?: FoundAi[];
  check?: StartDeps["checkSite"];
  suggest?: StartDeps["suggest"];
  ends?: (picked: number[]) => TaskEntry[];
  outcome?: RunOutcome;
  menu?: StartRoutes;
  setUp?: StartDeps["setUp"];
  readGoal?: StartDeps["readGoal"];
  givenUrl?: string;
  localSite?: StartDeps["localSite"];
  plan?: PlannedStep[];
  guide?: StartDeps["guide"];
}
const CTRL_U = "\x15";

async function start(script: [RegExp, string[]][], fake: Fake = {}, cwd = tmpdir(), columns = 200) {
  const t = terminal(script, columns);
  const calls: { picked?: number[]; checked: string[]; saved?: string; kept: number; suggested: number; listed?: Task[]; guided?: [string, string, string] } = { checked: [], kept: 0, suggested: 0 };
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
    suggest: fake.suggest ?? (async (url, _ai, phase) => (calls.suggested++, phase("Asking the AI"), { url, tasks: TASKS, keep: (final?: Task[]) => { calls.kept++; listed = final ?? TASKS; calls.listed = listed; } })),
    run: async (_url, _ai, picked, hooks: GuidedHooks) => {
      calls.picked = picked;
      const ends = fake.ends?.(picked) ?? picked.map((i) => ({ task: listed[i]!, n: i + 1, result: result("pass"), saved: `/t/${i}.json`, report: `/w/runs/${i}/report.html`, ms: 4200 }));
      ends.forEach((e, k) => {
        hooks.begin(e.task, k, ends.length);
        hooks.event({ type: "planned", steps: fake.plan ?? PLAN, replay: false });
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
    ...(fake.readGoal ? { readGoal: fake.readGoal } : {}),
    ...(fake.givenUrl ? { givenUrl: fake.givenUrl } : {}),
    ...(fake.localSite ? { localSite: fake.localSite } : {}),
    ...(fake.guide ? { guide: async (url: string, ai: string, how: string) => ((calls.guided = [url, ai, how]), fake.guide!(url, ai, how)) } : {}),
  };
  const code = await runStart(deps);
  assert.deepEqual(t.left(), [], "every question was asked");
  return { code, out: t.out.plain, calls };
}
/** A guide as the guide command writes it: proven, two steps, its saved test kept. */
const guideWritten = (more: Partial<GuideDone["guide"]> = {}, test: string | undefined = "/p/contextmachines/tests/example.org/search-for-alan-turing-and-open-his-article.json"): GuideDone => ({
  guide: { goal: "How to search for Alan Turing and open his article", url: "https://example.org/", host: "example.org", verdict: "pass", proven: true, status: "Proven on 1 December 2026", checkedAt: "2026-12-01T12:00:00.000Z", steps: [{ n: 1, says: "Type {text} in **Search**", boxes: [], url: "example.org", title: "Home" }, { n: 2, says: "Click the **Alan Turing** link", boxes: [], url: "example.org", title: "Search" }], ...more },
  exit: 0, dir: "/p/g", html: "/p/g/guide.html", md: "/p/g/guide.md", json: "/p/g/guide.json", ...(test ? { test } : {}), ...(test && (more.proven ?? true) ? { kept: true as const } : {}),
});
const ASK = /What do you want to know or do/;
/** The one Next line of a first run that asked the first suggestion: ask it again. */
const NEXT = /└ {2}Next: npx contextmachines ask "When was Alan Turing born" --url https:\/\/example\.org, to ask again\n/;
const upTo: [RegExp, string[]][] = [[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]]];

describe("the guided start", () => {
  it("site, AI, ask one thing, run, saved: each question answered on the rail", async () => {
    const r = await start([...upTo, [ASK, [ENTER]]]);
    assert.equal(r.code, 0);
    assert.deepEqual(r.calls.picked, [0], "Enter runs the first");
    assert.match(r.out, /◆ {2}contextmachines 9\.9\.9/);
    assert.match(r.out, /◇ {2}Which site\?\n│ {2}https:\/\/example\.org\n│ {2}✓ it loads/);
    assert.match(r.out, /Claude Code \(found · no key, no bill\)/);
    assert.match(r.out, /◇ {2}Which AI should do the work\?\n│ {2}Claude Code/);
    assert.match(r.out, /◆ {2}What do you want to know or do on example\.org\?\n│ {2}Ask a question, or say how to do something\n│ {2}› When was Alan Turing born\n/, "a box, its suggestion under it");
    assert.doesNotMatch(r.out, /Write my own|Open the Featured article/, "no pick-list; a task that's no question isn't offered without a guide writer");
    assert.match(r.out, /◇ {2}What do you want to know or do on example\.org\?\n│ {2}When was Alan Turing born\n/);
    assert.match(r.out, /│ {3}✓ When was Alan Turing born 4\.2s · saved\n/);
    assert.match(r.out, /│ {4}Report {4}\/w\/runs\/0\/report\.html\n/, "the proof, for a pass too");
    assert.match(r.out, /Saved: npx contextmachines test runs it again with no AI/);
    assert.match(r.out, NEXT, "ask it again");
    assert.equal(r.out.match(/Next:/g)?.length, 1, "one next step");
    assert.match(r.out, /\n★ {2}Like it\? Star Context Machines on GitHub: github\.com\/hughhellings\/contextmachines\n/);
    assert.equal(r.calls.saved, "https://example.org", "the address is kept for next time");
    assert.doesNotMatch(r.out, /GitHub workflow|learn|tokens|cached|Duration/, "no workflow outside git; no learn, tokens or rows");
  });
  it("up to three suggestions under the box, a question first, then a how-to; Enter on an empty box asks the first", async () => {
    const tasks = [...TASKS.slice(1), { goal: "Open the About page", area: "about" }, ...QUESTIONS];
    const suggest: StartDeps["suggest"] = async (url) => ({ url, tasks, keep: () => {} });
    const r = await start([...upTo, [ASK, [ENTER]]], { suggest, guide: async () => assert.fail("not a how-to"), ends: () => [{ task: QUESTIONS[0]!, n: 1, ms: 4200, result: result("pass"), report: "/w/r.html" }] });
    const rows = r.out.slice(r.out.indexOf("◆  What do you want")).split("└")[0]!;
    const order = ["› How much is the cheapest plan?", "  How to open the Featured article from the home page", "  What are the opening hours?"].map((w) => rows.indexOf(w));
    assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]!)), rows);
    assert.doesNotMatch(rows, /How to open a random article|About page/, "at most three");
    assert.match(rows, /↑\/↓ to pick one, or type your own · Enter to ask/);
    assert.deepEqual(r.calls.picked, [0]);
    assert.match(r.out, /◇ {2}What do you want to know or do on example\.org\?\n│ {2}How much is the cheapest plan\?\n/);
  });
  it("↓ picks the next suggestion: a how-to writes a guide", async () => {
    const r = await start([...upTo, [ASK, [DOWN, ENTER]]], { guide: async () => ({ exit: 0, done: guideWritten() }) }, "/p");
    assert.deepEqual(r.calls.guided, ["https://example.org", "claude-code", "How to open the Featured article from the home page"]);
    assert.equal(r.calls.picked, undefined, "no question run");
  });
  it("the plan is said before the run's result, the goal before the plan", async () => {
    const r = await start([...upTo, [ASK, [ENTER]]]);
    const goal = r.out.indexOf("◇  What do you want");
    const plan = r.out.indexOf("Plan\n");
    const verdict = r.out.indexOf("✓ When was Alan Turing born");
    assert.ok(goal > 0 && goal < plan && plan < verdict, r.out);
    assert.match(r.out, /│ {2}Plan\n│ {4}1\. Open the home page\n│ {4}2\. Search for Alan Turing\n│ {4}3\. Open his article\n/);
  });
  it("a question that passes shows its ANSWER and the report; never tokens or model names", async () => {
    const answer = { kind: "fact", text: "£9 a month", quotes: [{ text: "£9/mo", url: "https://example.org/pricing" }], url: "https://example.org/pricing" } as TestResult["answer"];
    const suggest: StartDeps["suggest"] = async (url) => ({ url, tasks: [...QUESTIONS, ...TASKS], keep: () => {} });
    const ends = () => [{ task: QUESTIONS[0]!, n: 1, ms: 4200, saved: "/t/q.json", report: "/w/runs/q/report.html", result: result("pass", { answer }) }];
    const r = await start([...upTo, [ASK, [ENTER]]], { suggest, ends });
    assert.match(r.out, /│ {3}✓ How much is the cheapest plan\? 4\.2s · saved\n│ {2} ANSWER {2}£9 a month\n/);
    assert.equal(r.out.match(/£9 a month/g)?.length, 1, "the answer once, on its own line");
    assert.match(r.out, /seen on example\.org\/pricing "£9\/mo"/);
    assert.match(r.out, /Report {4}\/w\/runs\/q\/report\.html/);
    assert.doesNotMatch(r.out, /tokens|claude-|% cached|sonnet|opus|haiku/i);
  });
  it("FAIL: one reason line and the report; no sections or summary rows; Next asks it again", async () => {
    const ends = (): TaskEntry[] => [{ task: TASKS[0]!, n: 1, ms: 9000, report: "/w/runs/a/report.html", result: result("fail", { steps: [{ n: 2, title: "Open his article", intent: "Open his article", check: { kind: "text_visible", text: "Alan Turing" }, verdict: "failed", reason: "The heading Alan Turing (e15) never showed" } as TestResult["steps"][number]] }) }];
    const r = await start([[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [DOWN, ENTER]], [ASK, [ENTER]]], { ends, outcome: { exit: 1 } });
    assert.equal(r.code, 1);
    assert.match(r.out, /│ {3}✗ When was Alan Turing born 4\.2s\n│ {5}→ The heading Alan Turing never showed\n│ {4}Report {4}\/w\/runs\/a\/report\.html\n/, "no element numbers");
    assert.doesNotMatch(r.out, /\(e15\)|Failed {2}✗|Tests {2}|Saved:/);
    assert.match(r.out, /└ {2}Next: npx contextmachines ask "When was Alan Turing born" --url https:\/\/example\.org, to ask again\n$/, "nothing saved: no star box");
    assert.match(r.out, /AI: Anthropic API key/);
  });
  it("NOT SURE and BLOCKED say why in one line; BLOCKED with what to do", async () => {
    for (const [res, words] of [[result("not_sure", { goalJudge: { verdict: "fails", reason: "The page shows a different article" } }), /│ {3}\? When was Alan Turing born 4\.2s\n│ {5}→ /], [result("blocked", { botWall: "Cloudflare's bot check" }), /│ {3}⊘ When was Alan Turing born 4\.2s\n│ {5}→ .*Cloudflare's bot check/]] as [TestResult, RegExp][]) {
      const r = await start([...upTo, [ASK, [ENTER]]], { ends: () => [{ task: TASKS[0]!, n: 1, ms: 9000, report: "/w/r.html", result: res }], outcome: { exit: 4 } });
      assert.equal(r.code, 4);
      assert.match(r.out, words);
      assert.match(r.out, /Report {4}\/w\/r\.html/);
    }
  });
  it("your own words: neither a question nor a how-to is asked again, a vague one too; a question runs, kept after the suggestions", async () => {
    const r = await start([
      ...upTo,
      [ASK, [..."Search for pasta and check the results show recipes", ENTER]],
      [/I can answer a question or show how to do something/, [CTRL_U, ..."What is it?", ENTER]],
      [/isn't a question the page can answer/, [CTRL_U, ..."How much is the pasta?", ENTER]],
    ]);
    assert.ok(r.out.includes(ASK_NEITHER), "said in ask's own words");
    assert.deepEqual(r.calls.picked, [3], "after the three offered");
    assert.deepEqual(r.calls.listed?.[3], { goal: "How much is the pasta?", area: "your own", own: true, question: true });
    assert.match(r.out, /◇ {2}What do you want to know or do on example\.org\?\n│ {2}How much is the pasta\?\n/);
    assert.match(r.out, /└ {2}Next: npx contextmachines ask "How much is the pasta\?" --url https:\/\/example\.org, to ask again\n/);
  });
  it("a how-to typed with no guide writer here is asked as a question: its answer is the route", async () => {
    const r = await start([...upTo, [ASK, [..."how do I search for pasta", ENTER]]]);
    assert.deepEqual(r.calls.listed?.at(-1), { goal: "how do I search for pasta", area: "your own", own: true, question: true });
  });
  it("nothing suggested: the box alone; Enter on it empty asks for words", async () => {
    const r = await start([...upTo, [ASK, [ENTER]], [/Type a question, or how to do something/, [..."How much is the pasta?", ENTER]]], { suggest: async (url) => ({ url, tasks: [], keep: () => {} }) });
    assert.equal(r.code, 0);
    assert.deepEqual(r.calls.picked, [0]);
    assert.doesNotMatch(r.out, /↑\/↓ to pick/);
  });
  it("the site: the saved address first, else the app answering here; a saved one isn't written again", async () => {
    const saved = await start([[/Which site\?/, [ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], { url: "http://localhost:3000", localSite: async () => assert.fail("the saved one comes first") });
    assert.match(saved.out, /◇ {2}Which site\?\n│ {2}http:\/\/localhost:3000\n/);
    assert.equal(saved.calls.saved, undefined, "the same address isn't written again");
    const project = mkdtempSync(join(tmpdir(), "cm-local-"));
    try {
      writeFileSync(join(project, "package.json"), "{}\n");
      const local = await start([[/Which site\?/, [ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], { localSite: async () => "http://localhost:5301" }, project);
      assert.match(local.out, /◇ {2}Which site\?\n│ {2}http:\/\/localhost:5301\n/);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
  it("outside a project, as in the home folder, an app answering there isn't offered: it may be another project's", async () => {
    let asked = 0;
    const r = await start([[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], { localSite: async () => (asked++, "http://localhost:5301") });
    assert.equal(asked, 0);
    assert.doesNotMatch(r.out, /localhost:5301/);
  });
  it("never keeps a sign-in or a token in the saved address: the config is committed", async () => {
    const r = await start([[/Which site\?/, [..."example.org/app?token=abc123secretvalue", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]]);
    assert.equal(r.calls.saved, "https://example.org");
    const plain = await start([[/Which site\?/, [..."example.org/docs", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]]);
    assert.equal(plain.calls.saved, "https://example.org/docs", "an address with nothing secret is kept whole");
  });
  it("an address given (init --url) is checked and not asked; one that doesn't load is asked, prefilled", async () => {
    const r = await start([[/Which AI/, [ENTER]], [ASK, [ENTER]]], { givenUrl: "example.org" });
    assert.doesNotMatch(r.out, /◆ {2}Which site\?/);
    assert.match(r.out, /◇ {2}Which site\?\n│ {2}https:\/\/example\.org\n│ {2}✓ it loads/);
    let n = 0;
    const check: StartDeps["checkSite"] = async (url) => (++n === 1 ? { ok: false, problem: "Nothing answers at localhost:3000. Start your app (npm run dev, say), then press Enter again." } : { ok: true, url });
    const down = await start([[/Which site\?/, [ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]]], { givenUrl: "localhost:3000", check });
    assert.match(down.out, /◇ {2}Which site\?\n│ {2}http:\/\/localhost:3000\n/);
    const soft = await start([[/Which AI/, [ENTER]], [ASK, [ENTER]]], { givenUrl: "example.org/x", check: async () => ({ ok: false, soft: true, problem: 'example.org shows "not found" (404).' }) });
    assert.match(soft.out, /\? example\.org shows "not found" \(404\)\. Testing it anyway\./, "a soft problem with a given address is meant");
  });
  it("a site that doesn't load says what to do and asks again; a 404 can be kept with a second Enter", async () => {
    let n = 0;
    const check: StartDeps["checkSite"] = async (url) => (++n === 1 ? { ok: false, problem: "Nothing answers at localhost:3000. Start your app (npm run dev, say), then press Enter again." } : n === 2 ? { ok: false, soft: true, problem: 'example.org shows "not found" (404).' } : { ok: true, url });
    const r = await start([
      [/Which site\?/, [..."localhost:3000", ENTER]],
      [/Start your app/, [...Array(14).fill(BACKSPACE), ..."example.org/x", ENTER]],
      [/Press Enter again to test it anyway/, [ENTER]],
      [/Which AI/, [ENTER]],
      [ASK, [ENTER]],
    ], { check });
    assert.equal(n, 2, "the second Enter on the same address isn't checked again");
    assert.match(r.out, /\? example\.org shows "not found" \(404\)\. Testing it anyway\./);
    assert.doesNotMatch(r.out, /Nothing's answering yet/);
  });
  it("no AI found: says how to get one, nothing changed (exit 3)", async () => {
    const r = await start([[/Which site\?/, [..."example.org", ENTER]]], { ais: [] });
    assert.equal(r.code, 3);
    assert.match(r.out, /Sign in to Claude Code \(run claude\) or Codex \(run codex login\), or set ANTHROPIC_API_KEY/);
    assert.doesNotMatch(r.out, /sk-/);
  });
  it("Esc at any question: Stopped. Nothing was changed. (exit 130)", async () => {
    for (const script of [
      [[/Which site\?/, [ESC]]],
      [[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [ESC]]],
      [...upTo, [ASK, [CTRL_C]]],
      [...upTo, [ASK, [..."How much is it", ESC]]],
    ] as [RegExp, string[]][][]) {
      const r = await start(script);
      assert.equal(r.code, 130);
      assert.match(r.out, /└ {2}Stopped\. Nothing was changed\.\n$/);
      assert.equal(r.calls.picked, undefined, "nothing ran");
      assert.equal(r.calls.saved, undefined, "nothing saved");
      assert.equal(r.calls.kept, 0, "the suggested list isn't written before the pick is answered");
    }
  });
  it("the list is written once the pick is answered, before the run: the four shown and your own", async () => {
    const r = await start([...upTo, [ASK, [ENTER]]]);
    assert.equal(r.calls.kept, 1);
    assert.deepEqual(r.calls.listed, TASKS);
  });
  it("a couldn't-run reason and a suggest failure are shown redacted", async () => {
    const r = await start(upTo, { suggest: async () => { throw new Error("net::ERR at https://example.org/?token=abc123secretvalue Authorization: Bearer abcdefgh12345678"); } });
    assert.equal(r.code, 3);
    assert.doesNotMatch(r.out, /abc123secretvalue|abcdefgh12345678/);
    assert.match(r.out, /token=REDACTED/);
    const why = testLines(taskTree({ task: TASKS[0]!, n: 1, ms: 0, couldNot: "page https://user:hunter2@example.org/?api_key=s3cr3tvalue99 closed" }, "example.org"), colors(false), 200).join("\n");
    assert.doesNotMatch(why, /hunter2|s3cr3tvalue99/);
    assert.match(why, /\n {5}→ page https:\/\/example\.org\/\?api_key=REDACTED closed$/);
  });
  it("suggest failing says why and what to do instead", async () => {
    const r = await start(upTo, { suggest: async () => { throw new Error("Couldn't look at the site: the page never loaded."); } });
    assert.equal(r.code, 3);
    assert.match(r.out, /Couldn't look at example\.org: Couldn't look at the site: the page never loaded\. Try again, or ask it yourself: npx contextmachines ask "<a question, or how to …>" --url https:\/\/example\.org/);
  });
  describe("the GitHub workflow", () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "cm-start-"));
      mkdirSync(join(dir, ".git"));
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));
    const keys = (key: string): [RegExp, string[]][] => [...upTo, [ASK, [ENTER]], [/Add a GitHub workflow/, [key]]];
    it("is offered in a git folder once something is saved, No by default; Esc is a no", async () => {
      for (const key of [ENTER, ESC]) {
        const r = await start(keys(key), {}, dir);
        assert.equal(r.code, 0);
        assert.match(r.out, /◇ {2}Add a GitHub workflow so it runs on every change\?\n│ {2}No/);
        assert.throws(() => readFileSync(join(dir, WORKFLOW_PATH)));
      }
    });
    it("after a yes, written from the shipped template", async () => {
      const r = await start(keys("y"), {}, dir);
      assert.match(readFileSync(join(dir, WORKFLOW_PATH), "utf8"), /url: https:\/\/example\.org/);
      assert.match(r.out, /│ {2}Wrote \.github[\\/]workflows[\\/]contextmachines\.yml\. Commit it with contextmachines\/tests\//);
      assert.doesNotMatch(r.out, /fill in the step/);
    });
    it("isn't offered when nothing was saved", async () => {
      const r = await start([...upTo, [ASK, [ENTER]]], { ends: () => [{ task: TASKS[0]!, n: 1, ms: 1, result: result("fail"), report: "/w/r.html" }], outcome: { exit: 1 } }, dir);
      assert.doesNotMatch(r.out, /GitHub workflow/);
    });
    it("in a project, with no coding agent set up, one next step: ask it again", async () => {
      const r = await start(keys(ENTER), {}, dir);
      assert.match(r.out, NEXT);
      assert.equal(r.out.match(/Next:/g)?.length, 1);
    });
    it("for a local site, says to fill in the step that starts the app first", async () => {
      const r = await start([[/Which site\?/, [..."localhost:5173", ENTER]], [/Which AI/, [ENTER]], [ASK, [ENTER]], [/Add a GitHub workflow/, ["y"]]], {}, dir);
      assert.match(readFileSync(join(dir, WORKFLOW_PATH), "utf8"), /url: http:\/\/localhost:5173/);
      assert.match(r.out, /First, in that file, fill in the step that starts your app: in GitHub nothing answers at localhost:5173 until it does/);
    });
  });
});

describe("let your coding agent use this?", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cm-agent-"));
    writeFileSync(join(dir, "package.json"), "{}\n");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  /** An offer that only says what it was asked for: Claude Code ticked, Cursor not. */
  const offer = (o: { options?: AgentOffer["options"]; changes?: AgentSetup["changes"] } = {}) => {
    const seen: { signedIn?: readonly string[]; chosen?: readonly string[]; applied: number } = { applied: 0 };
    const setUp: StartDeps["setUp"] = (_site, _ai, signedIn) => {
      seen.signedIn = signedIn;
      return {
        options: o.options ?? [
          { value: "mcp:.mcp.json", label: "Claude Code: add the MCP server to .mcp.json", short: ".mcp.json", ticked: true, agent: "Claude Code" },
          { value: "mcp:.cursor/mcp.json", label: "Cursor: add the MCP server to .cursor/mcp.json", short: ".cursor/mcp.json", ticked: false, agent: "Cursor" },
          { value: "skill", label: "The skill, in .agents/skills/contextmachines", short: "the skill", ticked: true },
        ],
        found: ["Claude Code"],
        plan: (chosen) => {
          seen.chosen = chosen;
          return { changes: o.changes ?? [{ verb: "create", path: ".mcp.json", why: "MCP server for Claude Code" }, { verb: "create", path: "contextmachines.config.json", why: "your setup" }], warnings: [], apply: () => (seen.applied++, { applied: 2 }) };
        },
      };
    };
    return { setUp, seen };
  };
  const ran: [RegExp, string[]][] = [...upTo, [ASK, [ENTER]]];

  it("comes after the result: the ticked list, the changes, one Apply?, folded to one line; Next asks it again", async () => {
    const { setUp, seen } = offer();
    const r = await start([...ran, [/◆ {2}Let your coding agent use this\?/, [ENTER]], [/◆ {2}Apply\?/, [ENTER]]], { setUp }, dir);
    assert.equal(r.code, 0);
    assert.ok(r.out.indexOf("Report") < r.out.indexOf("Let your coding agent use this?"), "after the result");
    assert.match(r.out, /› ■ Claude Code: add the MCP server to \.mcp\.json\n│ {4}□ Cursor: add the MCP server/, "only the agents found are ticked");
    assert.deepEqual(seen.chosen, ["mcp:.mcp.json", "skill"]);
    assert.deepEqual(seen.signedIn, ["claude-code", "anthropic"], "the AIs found say who's signed in");
    assert.match(r.out, /◇ {2}Let your coding agent use this\?\n│ {2}\.mcp\.json, the skill\n/);
    assert.match(r.out, /◇ {2}Changes:\n│ {2}create \.mcp\.json {20}MCP server for Claude Code\n│ {2}create contextmachines\.config\.json {2}your setup\n/);
    assert.match(r.out, /◇ {2}Applied 2 changes\n/);
    assert.equal(seen.applied, 1);
    assert.match(r.out, NEXT);
    assert.equal(r.out.match(/Next:/g)?.length, 1, "one next step");
    assert.doesNotMatch(r.out, /learn/i, "learn is no part of it");
  });
  it("Esc at the list or at Apply?: the saved test is kept, no files are changed (exit 130)", async () => {
    for (const keys of [[[/◆ {2}Let your coding agent use this\?/, [ESC]]], [[/◆ {2}Let your coding agent use this\?/, [ENTER]], [/◆ {2}Apply\?/, [CTRL_C]]]] as [RegExp, string[]][][]) {
      const { setUp, seen } = offer();
      const r = await start([...ran, ...keys], { setUp }, dir);
      assert.equal(r.code, 130);
      assert.equal(seen.applied, 0);
      assert.match(r.out, /└ {2}Stopped\. Your saved test is kept; no files were changed\.\n$/);
    }
  });
  it("none picked, or Apply? answered no: nothing written, and Next asks it again", async () => {
    const none = offer();
    const r = await start([...ran, [/◆ {2}Let your coding agent use this\?/, [SPACE, DOWN, DOWN, SPACE, ENTER]]], { setUp: none.setUp }, dir);
    assert.equal(r.code, 0);
    assert.equal(none.seen.chosen, undefined, "nothing worked out");
    assert.match(r.out, /◇ {2}Let your coding agent use this\?\n│ {2}None: no files written\n/);
    assert.match(r.out, NEXT);
    const no = offer();
    const s = await start([...ran, [/◆ {2}Let your coding agent use this\?/, [ENTER]], [/◆ {2}Apply\?/, ["n"]]], { setUp: no.setUp }, dir);
    assert.equal(no.seen.applied, 0);
    assert.match(s.out, /◇ {2}Apply\?\n│ {2}No: nothing written\n/);
    assert.match(s.out, NEXT);
  });
  it("with the step offered, the address is saved only by Apply: Esc or No leaves the config as it was", async () => {
    for (const keys of [[[/◆ {2}Let your coding agent use this\?/, [ESC]]], [[/◆ {2}Let your coding agent use this\?/, [ENTER]], [/◆ {2}Apply\?/, ["n"]]]] as [RegExp, string[]][][]) {
      const { setUp } = offer();
      const r = await start([...ran, ...keys], { setUp }, dir);
      assert.equal(r.calls.saved, undefined, "no address written outside Apply");
    }
  });
  it("only the map line applied: Next asks it again", async () => {
    const { setUp, seen } = offer({ options: [
      { value: "mcp:.mcp.json", label: "Claude Code: add the MCP server to .mcp.json", short: ".mcp.json", ticked: true, agent: "Claude Code" },
      { value: "skill", label: "The skill, in .agents/skills/contextmachines", short: "the skill", ticked: true },
      { value: "map:AGENTS.md", label: "Create AGENTS.md with @contextmachines/PRODUCT.md", short: "AGENTS.md", ticked: true },
    ] });
    const r = await start([...ran, [/◆ {2}Let your coding agent use this\?/, [SPACE, DOWN, SPACE, ENTER]], [/◆ {2}Apply\?/, [ENTER]]], { setUp }, dir);
    assert.deepEqual(seen.chosen, ["map:AGENTS.md"]);
    assert.equal(seen.applied, 1);
    assert.match(r.out, NEXT);
  });
  it("all set up already: said, not asked, and Next asks it again", async () => {
    const { setUp } = offer({ options: [], changes: [] });
    const r = await start(ran, { setUp }, dir);
    assert.match(r.out, /◇ {2}Let your coding agent use this\?\n│ {2}Already set up\n/);
    assert.match(r.out, NEXT);
  });
  it("all set up but the address or AI is new: that change is listed and applied like any other", async () => {
    const { setUp, seen } = offer({ options: [], changes: [{ verb: "edit", path: "contextmachines.config.json", why: "your setup" }] });
    const r = await start([...ran, [/◆ {2}Apply\?/, [ENTER]]], { setUp }, dir);
    assert.deepEqual(seen.chosen, []);
    assert.equal(seen.applied, 1);
    assert.match(r.out, /◇ {2}Let your coding agent use this\?\n│ {2}Already set up\n[\s\S]*edit {3}contextmachines\.config\.json/);
  });
  it("is offered when the test didn't pass too, and comes before the workflow question", async () => {
    mkdirSync(join(dir, ".git"));
    const { setUp } = offer();
    const r = await start([...ran, [/◆ {2}Let your coding agent use this\?/, [ENTER]], [/◆ {2}Apply\?/, [ENTER]], [/Add a GitHub workflow/, [ENTER]]], { setUp }, dir);
    assert.ok(r.out.indexOf("Applied 2 changes") < r.out.indexOf("Add a GitHub workflow"));
    const failed = offer();
    const f = await start([...ran, [/◆ {2}Let your coding agent use this\?/, [ENTER]], [/◆ {2}Apply\?/, [ENTER]]], { setUp: failed.setUp, ends: () => [{ task: TASKS[0]!, n: 1, ms: 1, result: result("fail"), report: "/w/r.html" }], outcome: { exit: 1 } }, dir);
    assert.equal(f.code, 1);
    assert.equal(failed.seen.applied, 1);
  });
  it("outside a project it isn't offered: the next step asks it again", async () => {
    const { setUp, seen } = offer();
    const r = await start(ran, { setUp });
    assert.equal(seen.signedIn, undefined, "not even worked out");
    assert.doesNotMatch(r.out, /coding agent/);
    assert.match(r.out, NEXT);
  });
});

describe("the routes, in plain words in the box", () => {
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
  const toOwn: [RegExp, string[]][] = [[/Which site\?/, [..."example.org", ENTER]], [/Which AI/, [DOWN, ENTER]]];
  const say = (words: string): [RegExp, string[]] => [ASK, [...words, ENTER]];
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cm-menu-"));
    mkdirSync(join(dir, ".git"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("a question in casual words: the line it was read into is said before anything runs, and runs with the words kept", async () => {
    const typed = "whats mara quill position";
    const line = "What is Mara Quill's role?";
    const readGoal: StartDeps["readGoal"] = async (words) => (words === typed ? { goal: line, shown: `I read this as: ${line}` } : { goal: words });
    const r = await start([...toOwn, say(typed), [/Add a GitHub workflow/, [ENTER]]], { menu: routes().menu, readGoal }, dir);
    assert.equal(r.code, 0);
    assert.match(r.out, new RegExp(`◇ {2}What do you want to know or do on example\\.org\\?\\n│ {2}${typed}\\n│ {2}I read this as: What is Mara Quill's role\\? ${READ_AS_WORDS.replace(/[?.]/g, "\\$&")}\\n`));
    assert.deepEqual(r.calls.listed?.at(-1), { goal: line, area: "your own", own: true, question: true, typed });
    assert.ok(r.out.indexOf("I read this as") < r.out.indexOf("Plan\n"), "the question as read, before the plan");
  });
  it("read into a line that isn't a question: it runs as typed, never as a test", async () => {
    const typed = "whats mara quill position";
    const readGoal: StartDeps["readGoal"] = async () => ({ goal: "Open the team page", shown: "I read this as: Open the team page" });
    const r = await start([...toOwn, say(typed), [/Add a GitHub workflow/, [ENTER]]], { menu: routes().menu, readGoal }, dir);
    assert.deepEqual(r.calls.listed?.at(-1), { goal: typed, area: "your own", own: true, question: true });
    assert.doesNotMatch(r.out, /I read this as/);
  });
  it("route words that aren't a whole request are neither a question nor a how-to: asked again", async () => {
    const { menu, took } = routes();
    const r = await start([...toOwn, say("check every commit"), [/I can answer a question/, [CTRL_U, ..."How much is the pasta?", ENTER]], [/Add a GitHub workflow/, [ENTER]]], { menu }, dir);
    assert.equal(r.code, 0);
    assert.deepEqual(took, []);
    assert.deepEqual(r.calls.listed?.at(-1), { goal: "How much is the pasta?", area: "your own", own: true, question: true });
  });
  it("find what's broken: hands the site and AI to learn, its exit code the start's; nothing run", async () => {
    const { menu, took } = routes({ learn: 4 });
    const r = await start([...toOwn, say("Find what's broken")], { menu }, dir);
    assert.equal(r.code, 4);
    assert.deepEqual(took, ["learn https://example.org anthropic"]);
    assert.equal(r.calls.picked, undefined);
    assert.equal(r.calls.kept, 0);
    assert.match(r.out, /◇ {2}What do you want to know or do on example\.org\?\n│ {2}Find what's broken\n│ {2}Exploring example\.org to find what's broken…\n/);
    assert.match(r.out, /└ {2}Exploring example\.org, as npx contextmachines learn https:\/\/example\.org does:\n$/);
  });
  it("set up my coding agent: lists the files, one yes writes them", async () => {
    let applied = 0;
    const plan: AgentSetup = { changes: [{ verb: "create", path: ".mcp.json", why: "the MCP server" }], warnings: [], apply: () => (applied++, { applied: 1 }) };
    const { menu, took } = routes({}, plan);
    const r = await start([...toOwn, say("set up my coding agent"), [/◆ {2}Set up this project for your coding agent\?/, [ENTER]]], { menu }, dir);
    assert.equal(r.code, 0);
    assert.deepEqual(took, ["agent https://example.org anthropic"]);
    assert.equal(applied, 1);
    assert.match(r.out, /Setting up your coding agent…/);
    assert.match(r.out, /create +\.mcp\.json +the MCP server/);
    assert.match(r.out, /Yes: 1 file set up/);
    assert.match(r.out, /└ {2}Next: npx contextmachines test "<what a visitor does>" --url https:\/\/example\.org, to give your coding agent a test to run\n$/);
    assert.doesNotMatch(r.out, /learn/);
  });
  it("set up my coding agent, outside a project: writes nothing and says where to run it", async () => {
    const home = mkdtempSync(join(tmpdir(), "cm-menu-home-"));
    try {
      const { menu, took } = routes();
      const t = terminal([...toOwn, say("connect claude code")], 200);
      const code = await runStart({ input: t.input, output: t.out, version: "9.9.9", env: {}, cwd: home, home, savedUrl: () => undefined, checkSite: async (url) => ({ ok: true, url }), findAis: async () => [{ choice: "claude-code", label: "Claude Code" }, { choice: "anthropic", label: "Anthropic API key" }], suggest: async (url) => ({ url, tasks: TASKS }), run: async () => assert.fail("not run"), menu });
      assert.equal(code, 3);
      assert.deepEqual(took, []);
      assert.match(t.out.plain.replace(/\s+/g, " "), /run npx contextmachines init --yes --url https:\/\/example\.org in your app's folder\. └ Nothing was changed\./);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  const wfYes = (key: string): [RegExp, string[]] => [/◆ {2}Add \.github\/workflows\/contextmachines\.yml, so your tests run on every change\?/, [key]];
  it("run tests on every change: one yes, then the workflow is written; nothing run", async () => {
    const { menu, took } = routes();
    const r = await start([...toOwn, say("run tests on every change"), wfYes("y")], { menu }, dir);
    assert.equal(r.code, 0);
    assert.deepEqual(took, []);
    assert.equal(r.calls.picked, undefined);
    assert.match(r.out, /A GitHub workflow, so your tests run on every change\./);
    assert.match(readFileSync(join(dir, WORKFLOW_PATH), "utf8"), /url: https:\/\/example\.org/);
    assert.match(r.out, /└ {2}Next: npx contextmachines, then ask one thing, to save the tests it runs\n$/, "no saved tests here yet");
    const again = await start([...toOwn, say("set up CI")], { menu }, dir);
    assert.match(again.out, /contextmachines\.yml is already there\. Nothing was changed\./, "never over one that's there");
  });
  it("run tests on every change: No by default (exit 0); Esc stops (exit 130); outside git it says why (exit 3)", async () => {
    const r = await start([...toOwn, say("add it to ci"), wfYes(ENTER)], { menu: routes().menu }, dir);
    assert.equal(r.code, 0);
    assert.match(r.out, /└ {2}Nothing was changed\. To ask example\.org something instead, run npx contextmachines\.\n$/);
    const s = await start([...toOwn, say("set up CI"), wfYes(ESC)], { menu: routes().menu }, dir);
    assert.equal(s.code, 130);
    assert.deepEqual(readdirSync(dir), [".git"], "no file written");
    rmSync(join(dir, ".git"), { recursive: true });
    const t = await start([...toOwn, say("github actions")], { menu: routes().menu }, dir);
    assert.equal(t.code, 3);
    assert.match(t.out, /isn't a git repository/);
  });
  it("open it in my browser: opens ui with the site and AI, its exit code the start's", async () => {
    const { menu, took } = routes({ ui: 0 });
    const r = await start([...toOwn, say("open it in my browser")], { menu }, dir);
    assert.equal(r.code, 0);
    assert.deepEqual(took, ["ui https://example.org anthropic"]);
    assert.match(r.out, /└ {2}Opening the app with example\.org in its address box, as npx contextmachines ui does:\n$/);
  });
});

describe("routeIntent: plain words to a route, the same every time", () => {
  const table: [string, ReturnType<typeof routeIntent>][] = [
    // Find what's broken.
    ["find what's broken", "learn"],
    ["Find what’s broken", "learn"],
    ["FIND WHAT IS BROKEN", "learn"],
    ["find bugs", "learn"],
    ["Find bugs.", "learn"],
    ["find the bugs on my site", "learn"],
    ["hunt for bugs", "learn"],
    ["look for problems", "learn"],
    ["look for issues on the site", "learn"],
    ["find whats broken", "learn"],
    ["find bugs on example.org", "learn"],
    ["find bugs on https://example.org/", "learn"],
    ["find bugs on www.example.org", "learn"],
    ["check my site for bugs", "learn"],
    ["test my whole site", "learn"],
    ["test all pages", "learn"],
    ["is anything broken", "learn"],
    ["are there any bugs", "learn"],
    ["find and fix bugs", "learn"],
    ["explore the site and find bugs", "learn"],
    ["find broken images", "learn"],
    ["bugs on my site", "learn"],
    ["bug hunt", "learn"],
    ["what's broken?", "learn"],
    ["what is wrong with my site", "learn"],
    ["please find all the bugs", "learn"],
    ["I want to find what's wrong with my site", "learn"],
    ["can you find broken links", "learn"],
    ["explore", "learn"],
    ["explore the site", "learn"],
    ["audit my site", "learn"],
    ["crawl it", "learn"],
    ["check everything", "learn"],
    ["give me a fix list", "learn"],
    ["fix list", "learn"],
    // Set up my coding agent.
    ["set up my coding agent", "agent"],
    ["Set up my coding agent please", "agent"],
    ["setup codex", "agent"],
    ["connect claude code", "agent"],
    ["connect it to my coding agent", "agent"],
    ["hook up cursor", "agent"],
    ["add mcp", "agent"],
    ["add the MCP server", "agent"],
    ["install the mcp server for me", "agent"],
    ["set up claude code for this project", "agent"],
    ["configure my agent", "agent"],
    ["set-up my coding agent", "agent"],
    ["set up copilot", "agent"],
    ["set up github copilot", "agent"],
    ["set up gemini", "agent"],
    ["set up cline", "agent"],
    ["set up vs code", "agent"],
    ["use it with claude code", "agent"],
    ["set up AGENTS.md", "agent"],
    ["coding agent setup", "agent"],
    // Run tests on every change.
    ["run tests on every change", "workflow"],
    ["run my tests on every push", "workflow"],
    ["run the tests on each pull request", "workflow"],
    ["run on every commit", "workflow"],
    ["add to ci", "workflow"],
    ["add it to ci", "workflow"],
    ["set up a workflow", "workflow"],
    ["add a workflow", "workflow"],
    ["test on push", "workflow"],
    ["automate my tests", "workflow"],
    ["run on every PR", "workflow"],
    ["on every change", "workflow"],
    ["ci", "workflow"],
    ["CI", "workflow"],
    ["set up CI", "workflow"],
    ["run the tests in ci", "workflow"],
    ["github actions", "workflow"],
    ["add a GitHub workflow", "workflow"],
    ["run in GitHub Actions", "workflow"],
    // Open it in my browser.
    ["open it in my browser", "ui"],
    ["open in browser", "ui"],
    ["use it in my browser", "ui"],
    ["open the app in my browser", "ui"],
    ["show me in the browser", "ui"],
    ["let me see it in the browser", "ui"],
    ["open the gui", "ui"],
    ["open contextmachines ui", "ui"],
    ["open the web interface", "ui"],
    ["open the web ui", "ui"],
    ["open the web view", "ui"],
    ["point and click", "ui"],
    ["use the point and click app", "ui"],
    // Test goals that only mention a route's words stay tests.
    ["Check I can add an item to the basket", "test"],
    ["check the browser tab title says Home", "test"],
    ["check the GitHub link in the footer opens", "test"],
    ["find the pricing page and check it shows £10", "test"],
    ["open the app store link", "test"],
    ["find the issues page and check it lists open issues", "test"],
    ["explore the menu and open About", "test"],
    ["add a coding agent course to the basket", "test"],
    ["open the app and check the title", "test"],
    ["check every page loads", "test"],
    ["find all errors in the console on the about page", "test"],
    ["check the ci badge shows passing", "test"],
    ["use the browser back button and check the cart is kept", "test"],
    ["check all commits show on the history page", "test"],
    ["connect with us form shows an email field", "test"],
    ["search for bugs in the bug tracker and check one shows", "test"],
    ["report a problem link opens the help page", "test"],
    ["set up an account page shows a name field", "test"],
    ["open", "test"],
    ["add", "test"],
    ["browser", "test"],
    ["bugs bunny merchandise shows on the shop page", "test"],
    // Everyday goals on some site that sound like a route: tests, never a route that writes or explores.
    ["check every commit", "test"],
    ["test every commit", "test"],
    ["check each release", "test"],
    ["check all releases", "test"],
    ["check all deployments", "test"],
    ["check all pull requests", "test"],
    ["check every merge", "test"],
    ["launch the app", "test"],
    ["Launch App", "test"],
    ["open app", "test"],
    ["open the web app", "test"],
    ["start the app", "test"],
    ["use the app", "test"],
    ["show the app", "test"],
    ["start the ui", "test"],
    ["add an agent", "test"],
    ["add agent", "test"],
    ["set up an agent", "test"],
    ["connect an agent", "test"],
    ["configure the agent", "test"],
    ["link the agent", "test"],
    ["hook up an agent", "test"],
    ["install an agent", "test"],
    ["add claude", "test"],
    ["add a cursor", "test"],
    ["list issues", "test"],
    ["find issues", "test"],
    ["search for issues", "test"],
    ["show me the issues", "test"],
    ["see the issues on the page", "test"],
    ["list the bugs", "test"],
    ["search for bugs", "test"],
    ["list all errors", "test"],
    ["list the problems", "test"],
    ["bugs", "test"],
    ["issues", "test"],
    ["errors", "test"],
    ["problems", "test"],
    ["check for errors on the page", "test"],
    ["check for broken links on the page", "test"],
    ["find bugs on another.example.com", "test"],
  ];
  for (const [words, want] of table) it(`"${words}" → ${want}`, () => assert.equal(routeIntent(words, "https://example.org"), want));
  it("the same words give the same route every time, whatever the spaces and case", () => {
    for (const [words, want] of table) {
      assert.equal(routeIntent(`  ${words.toUpperCase()}  `, "https://example.org"), want, words);
      assert.equal(routeIntent(words.replace(/ /g, "   "), "https://example.org"), want, words);
    }
  });
  it("an address is the site's own only: another host, or no site given, is a test", () => {
    assert.equal(routeIntent("find bugs on localhost:3999", "http://localhost:3999"), "learn");
    assert.equal(routeIntent("find what's broken on localhost", "http://localhost:3999"), "learn");
    assert.equal(routeIntent("find bugs on localhost:4000", "http://localhost:3999"), "test");
    assert.equal(routeIntent("find bugs on example.org"), "test");
  });
  it("a long answer is always a test", () => assert.equal(routeIntent(`find bugs ${"and more words ".repeat(10)}`), "test"));
});

describe("its pieces", () => {
  it("the star ask: one quiet line where there's room, none when too narrow", () => {
    const plain = colors(false);
    assert.equal(starLine(plain, 120), "★  Like it? Star Context Machines on GitHub: github.com/hughhellings/contextmachines");
    assert.ok(starLine(plain, 90)!.length < 90);
    assert.equal(starLine(plain, 60), undefined);
  });
  it("the star ask is never drawn without a terminal or with NO_COLOR (its gate is guidedWanted and colour)", () => {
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
  it("a task's line never wraps: its goal is cut, its time and its reason's start kept", () => {
    const entry: TaskEntry = { task: { goal: "Search for Alan Turing and open his article, then scroll to the references", area: "search" }, n: 1, ms: 1000, report: "/r.html", result: result("fail", { stopped: "the 3-minute budget ran out" }) };
    const lines = testLines(taskTree(entry, "example.org"), colors(false), 40);
    for (const l of lines) assert.ok(l.length <= 40, l);
    assert.match(lines[0]!, /^ {3}✗ Search for Alan Turing and .*… \d+\.\ds$/);
    assert.match(lines[1]!, /^ {5}→ /);
  });
  it("a report is a clickable link where the terminal takes links", () => {
    const entry: TaskEntry = { task: TASKS[0]!, n: 1, ms: 1, report: "/w/r.html", result: result("not_sure") };
    const lines = sectionLines([taskTree(entry, "example.org")], colors(false), 80, { shown: (p) => nearPath(p, "/w"), links: { file: (p) => `file://${p}` } });
    assert.ok(lines.some((l) => l.includes("\x1b]8;;file:///w/r.html\x1b\\r.html")), lines.join("\n"));
    // The row at the end names it; its report is in its section.
    assert.ok(!notPassedRows([taskTree(entry, "example.org")], colors(false), 80).some((l) => l.includes("r.html")));
  });
  it("a report outside this folder shows its whole path, a look-alike sibling folder too", () => {
    const at = (report: string) => nearPath(report, resolve("/w"));
    assert.ok(at(resolve("/w", "sub", "r.html")).endsWith("sub/r.html") && !at(resolve("/w", "sub", "r.html")).includes(resolve("/w")));
    assert.ok(at(resolve("/wx", "r.html")).endsWith(resolve("/wx", "r.html")));
    assert.ok(at(resolve("/r.html")).endsWith(resolve("/r.html")));
  });
  it("why a task didn't pass, plainly: not run, couldn't run, nothing for a pass", () => {
    const lines = (e: Omit<TaskEntry, "task" | "n" | "ms">) => testLines(taskTree({ task: TASKS[0]!, n: 1, ms: 0, ...e }, "example.org"), colors(false), 200);
    assert.match(lines({ notRun: "a bot check stopped the first task" }).join("\n"), /· not run\n {5}→ a bot check stopped the first task$/);
    assert.match(lines({ couldNot: "the browser closed" }).join("\n"), /· couldn't run\n {5}→ the browser closed$/);
    assert.equal(lines({ result: result("pass") }).length, 1);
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
    assert.match(r.stdout, /^ {2}start +the same first run as init, with no options/m);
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
    assert.match(r.stdout.replace(/\s+/g, " "), /One first run, in a terminal\. It asks for your site .* then what you want to know or do there, with a few suggestions under the box/);
    assert.match(r.stdout, /Esc, Ctrl-C +stop/);
    assert.match(r.stdout, /Exit codes:\n {2}0 +a proven answer, or a guide proven or walked/);
  });
});

describe("a how-to writes a guide (D9)", () => {
  const written = guideWritten;
  /** A how-to first: no question suggested, so the first suggestion is how to do the first thing a visitor would do. */
  const suggest: StartDeps["suggest"] = async (url) => ({ url, tasks: [{ goal: "Search for Alan Turing and open his article", area: "search" }, ...TASKS.slice(1)], keep: () => {} });
  it("is suggested as how to do a thing a visitor would do there, after a question", async () => {
    const r = await start([...upTo, [ASK, [ENTER]]], { guide: async () => assert.fail("the question is first"), ends: () => [{ task: TASKS[0]!, n: 1, ms: 4200, result: result("pass"), report: "/w/r.html" }] });
    const box = r.out.slice(r.out.indexOf("What do you want"));
    assert.ok(box.indexOf("› When was Alan Turing born") < box.indexOf("  How to open the Featured article from the home page"), box);
    assert.deepEqual(r.calls.picked, [0], "Enter: the first question, answered");
  });
  it("Enter writes the guide: its verdict and both paths on the rail, then one Next line; no test is run", async () => {
    const r = await start([...upTo, [ASK, [ENTER]]], { suggest, guide: async () => ({ exit: 0, done: written() }) }, "/p");
    assert.equal(r.code, 0);
    assert.deepEqual(r.calls.guided, ["https://example.org", "claude-code", "How to search for Alan Turing and open his article"]);
    assert.equal(r.calls.picked, undefined, "no test run");
    assert.match(r.out, /◇ {2}What do you want to know or do on example\.org\?\n│ {2}How to search for Alan Turing and open his article\n/);
    assert.match(r.out, /Writing it as a signed-out visitor · AI: Claude Code/);
    assert.match(r.out, /│ {2}✓ 2 steps · proven\n/);
    assert.match(r.out, /│ {4}Guide {2}g\/guide\.html · g\/guide\.md\n/);
    assert.match(r.out, /└ {2}Next: npx contextmachines ask "How to search for Alan Turing and open his article" --url https:\/\/example\.org, to ask again\n/);
    assert.equal(r.out.match(/Next/g)?.length, 1, "the guide's own Next line is left off");
  });
  it("a how-to typed in your own words writes a guide of those words", async () => {
    const r = await start([...upTo, [ASK, [..."how do I search for socks", ENTER]]], { guide: async () => ({ exit: 0, done: written() }) }, "/p");
    assert.deepEqual(r.calls.guided, ["https://example.org", "claude-code", "how do I search for socks"]);
  });
  it("a guide stopped before its last press says so", async () => {
    const stopped = written({ proven: false, verdict: "blocked", stoppedBefore: 2, status: "Proven up to step 2 on 1 December 2026: step 2 not pressed", steps: [{ n: 1, says: "Click the **Team** link", boxes: [], url: "example.org", title: "Home" }, { n: 2, says: "Press **Send invite** (not pressed)", boxes: [], url: "example.org", title: "Team", notPressed: true }] });
    const r = await start([...upTo, [ASK, [ENTER]]], { suggest, guide: async () => ({ exit: 0, done: stopped }) }, "/p");
    assert.match(r.out, /■ 2 steps · proven up to step 2 · Send invite not pressed/);
    assert.doesNotMatch(r.out, /--finish/);
  });
  it("only a proven guide's test is kept: a not-proven one (its test a draft) gets no workflow and no \"saved test is kept\"", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-start-guide-"));
    try {
      mkdirSync(join(dir, ".git"));
      writeFileSync(join(dir, "package.json"), "{}\n");
      const setUp: StartDeps["setUp"] = () => ({ options: [{ value: "skill", label: "The skill", short: "the skill", ticked: true }], found: [], plan: () => ({ changes: [], warnings: [], apply: () => ({ applied: 0 }) }) });
      const draft = written({ proven: false, verdict: "blocked", status: "Not proven: stopped at step 2", why: "a check didn't hold" }, join(dir, "contextmachines", "tests", "example.org", "draft.json"));
      assert.equal(draft.kept, undefined);
      const notProven = await start([...upTo, [ASK, [ENTER]], [/◆ {2}Let your coding agent use this\?/, [ESC]]], { suggest, setUp, guide: async () => ({ exit: 4, done: draft }) }, dir);
      assert.match(notProven.out, /Stopped\. No files were changed\./);
      assert.doesNotMatch(notProven.out, /saved test is kept/);
      const plain = await start([...upTo, [ASK, [ENTER]]], { suggest, guide: async () => ({ exit: 4, done: draft }) }, dir);
      assert.doesNotMatch(plain.out, /GitHub workflow/);
      // A proven one is kept, as a passed test is: the workflow is offered.
      const proven = await start([...upTo, [ASK, [ENTER]], [/Add a GitHub workflow/, [ENTER]]], { suggest, guide: async () => ({ exit: 0, done: written() }) }, dir);
      assert.match(proven.out, /Add a GitHub workflow/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("one that couldn't be written ends with why, and its exit code", async () => {
    const r = await start([...upTo, [ASK, [ENTER]]], { suggest, guide: async () => ({ exit: 3, problem: "the browser isn't installed" }) });
    assert.equal(r.code, 3);
    assert.match(r.out, /✗ the browser isn't installed/);
  });
  it("isn't suggested without a guide writer, or with only questions to go on", async () => {
    const plain = await start([...upTo, [ASK, [ENTER]]]);
    assert.doesNotMatch(plain.out, /How to /);
    const questions = await start([...upTo, [ASK, [ENTER]]], { suggest: async (url) => ({ url, tasks: QUESTIONS, keep: () => {} }), guide: async () => ({ exit: 0, done: written() }), ends: () => [{ task: QUESTIONS[0]!, n: 1, ms: 4200, result: result("pass"), report: "/w/r.html" }] });
    assert.doesNotMatch(questions.out, /How to /);
  });
  it("says it in plain words: a name keeps its capitals", () => {
    assert.equal(guideOffer("Invite a teammate"), "How to invite a teammate");
    assert.equal(guideOffer("GitHub sign-in from the header"), "How to GitHub sign-in from the header");
  });
  it("the title and the AI question say what it does now", async () => {
    const r = await start([...upTo, [ASK, [ENTER]]]);
    assert.match(r.out, /◆ {2}contextmachines 9\.9\.9 · ask any site, get proven answers and guides/);
    assert.match(r.out, /◇ {2}Which AI should do the work\?/);
    assert.doesNotMatch(r.out, /run the tests\?/);
  });
});
