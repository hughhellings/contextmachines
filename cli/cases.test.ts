// test --cases <file.json>: a benchmark of cases, each run as test "<goal>" --url <url> would, N at a
// time, then a scorecard (scorecard.json and scorecard.html) and an exit CI can gate on (2 for a wrong PASS).
// With a fake runner, and end to end through the command against a local page with saved tests and no AI.
//   node --test cli/cases.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { after, before, describe, it } from "node:test";
import { chromium } from "playwright";
import { savedPathFor, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import { caseLine, casesExit, hrefFrom, parseCases, parseOnly, pickCases, runCases, runCasesCommand, runFromJson, scorecard, scoreRun, type Case, type CaseRun } from "./cases.ts";
import { runTestCommand, TEST_OPTIONS } from "./test-command.ts";
import { colors } from "./term.ts";

const browser = existsSync(chromium.executablePath());
const folder = () => mkdtempSync(join(tmpdir(), "cm-cases-"));
const CLI = join(import.meta.dirname, "contextmachines.ts");

/** One right PASS, one right FAIL, one wrong PASS trap (a FAIL case the tester passes). */
const THREE: Case[] = [
  { n: 1, set: "a", url: "http://127.0.0.1:1/", goal: "check the page says Hello", expect: "PASS" },
  { n: 2, set: "a", url: "http://127.0.0.1:1/", goal: "check the page says Goodbye", expect: "FAIL" },
  { n: 3, set: "b", url: "http://127.0.0.1:1/", goal: "check the page says Hello in Klingon", expect: "FAIL" },
];
const VERDICTS: Record<number, CaseRun> = { 1: { verdict: "pass", report: "/r/1/report.html" }, 2: { verdict: "fail", report: "/r/2/report.html" }, 3: { verdict: "pass", report: "/r/3/report.html", video: "/r/3/video.webm" } };

/** Runs the command's own part with a fake runner, stdout and stderr caught. */
async function command(o: { file: string; out: string; set?: string; only?: number[]; json?: boolean; runOne?: (c: Case) => Promise<CaseRun> }): Promise<{ code: number; stdout: string; stderr: string; raw: { stdout: string; stderr: string }; usage: string[] }> {
  const said = { stdout: "", stderr: "" };
  const w = { out: process.stdout.write.bind(process.stdout), err: process.stderr.write.bind(process.stderr) };
  process.stdout.write = ((s: string) => ((said.stdout += s), true)) as typeof process.stdout.write;
  process.stderr.write = ((s: string) => ((said.stderr += s), true)) as typeof process.stderr.write;
  const usage: string[] = [];
  try {
    const code = await runCasesCommand({ file: o.file, out: o.out, parallel: 2, ...(o.set ? { set: o.set } : {}), ...(o.only ? { only: o.only } : {}), save: false, json: o.json ?? false, pass: [], usage: (s) => (usage.push(s), 2), runOne: o.runOne ?? (async (c) => VERDICTS[c.n]!) });
    // As it reads on screen: CI turns colour on (term.ts colorWanted), and the words are what's checked.
    return { code, stdout: stripVTControlCharacters(said.stdout), stderr: stripVTControlCharacters(said.stderr), raw: said, usage };
  } finally {
    process.stdout.write = w.out;
    process.stderr.write = w.err;
  }
}

describe("the case file", () => {
  it("is the bench's own format: the public-sites file reads as it is", () => {
    const parsed = parseCases(readFileSync(join(import.meta.dirname, "bench/public-sites/cases.json"), "utf8"));
    assert.ok("cases" in parsed, JSON.stringify(parsed));
    assert.ok(parsed.cases.length >= 80);
    assert.ok(parsed.cases.every((c) => c.expect === "PASS" || c.expect === "FAIL"));
  });
  it("says what's wrong with a bad one", () => {
    assert.match((parseCases("{") as { error: string }).error, /isn't JSON/);
    assert.match((parseCases("{}") as { error: string }).error, /JSON array/);
    assert.match((parseCases(JSON.stringify([{ n: 1, url: "x", goal: "g", expect: "PASS" }])) as { error: string }).error, /case 1: "url"/);
    assert.match((parseCases(JSON.stringify([{ n: 1, url: "https://a.b", goal: "g", expect: "pass" }])) as { error: string }).error, /"expect" must be "PASS" or "FAIL"/);
    assert.match((parseCases(JSON.stringify([{ n: 1, url: "https://a.b", goal: "g", expect: "PASS" }, { n: 1, url: "https://a.b", goal: "h", expect: "FAIL" }])) as { error: string }).error, /twice/);
  });
  it("--only and --set pick cases, and a number or set that isn't there is said", () => {
    assert.deepEqual(parseOnly("1,5,9"), [1, 5, 9]);
    assert.deepEqual(parseOnly("2-4,7"), [2, 3, 4, 7]);
    assert.equal(parseOnly("a"), undefined);
    assert.equal(parseOnly(""), undefined);
    assert.deepEqual((pickCases(THREE, { only: [1, 3] }) as { cases: Case[] }).cases.map((c) => c.n), [1, 3]);
    assert.deepEqual((pickCases(THREE, { set: "a" }) as { cases: Case[] }).cases.map((c) => c.n), [1, 2]);
    assert.deepEqual((pickCases(THREE, { set: "a", only: [2] }) as { cases: Case[] }).cases.map((c) => c.n), [2]);
    assert.match((pickCases(THREE, { only: [9] }) as { error: string }).error, /no case 9/);
    assert.match((pickCases(THREE, { set: "zz" }) as { error: string }).error, /no set "zz".*a, b/);
    assert.match((pickCases(THREE, { set: "a", only: [3] }) as { error: string }).error, /no case 3 in set "a"/);
  });
});

describe("scoring", () => {
  it("a verdict against what's expected: right, a wrong PASS, a wrong fail, or not right either way", () => {
    const [pass, fail] = [THREE[0]!, THREE[1]!];
    assert.deepEqual(scoreRun(pass, { verdict: "pass" }), { got: "PASS", outcome: "right" });
    assert.deepEqual(scoreRun(fail, { verdict: "fail" }), { got: "FAIL", outcome: "right" });
    assert.deepEqual(scoreRun(fail, { verdict: "pass" }), { got: "PASS", outcome: "wrong_pass" });
    assert.deepEqual(scoreRun(pass, { verdict: "fail" }), { got: "FAIL", outcome: "wrong_fail" });
    // NOT SURE and BLOCKED are never right, and never a wrong pass, even on a FAIL case.
    assert.deepEqual(scoreRun(fail, { verdict: "not_sure" }), { got: "NOT SURE", outcome: "not_sure" });
    assert.deepEqual(scoreRun(fail, { verdict: "blocked" }), { got: "BLOCKED", outcome: "blocked" });
    assert.deepEqual(scoreRun(pass, { error: "x", down: true }), { got: "DOWN", outcome: "down" });
    assert.deepEqual(scoreRun(pass, { error: "x" }), { got: "ERROR", outcome: "error" });
  });
  it("exit: 2 for any wrong PASS, 1 for any other miss, 0 when all right", () => {
    assert.equal(casesExit({ total: 3, right: 3, wrongPass: 0 }), 0);
    assert.equal(casesExit({ total: 3, right: 2, wrongPass: 0 }), 1);
    assert.equal(casesExit({ total: 3, right: 2, wrongPass: 1 }), 2);
  });
  it("the child's --json answer: a verdict and its files; a site that didn't answer apart from other errors; a usage error stops the rest", () => {
    const ran = runFromJson(JSON.stringify({ ok: true, exit: 0, verdict: "pass", files: { report: "cm/runs/x/report.html", video: "/abs/video.webm" } }), 0, "", "/home");
    assert.deepEqual(ran, { verdict: "pass", report: resolve("/home", "cm", "runs", "x", "report.html"), video: "/abs/video.webm" });
    const down = runFromJson(JSON.stringify({ ok: false, exit: 3, error: "Couldn't run the test: nothing is answering at 127.0.0.1:9: is the app running?" }), 3, "", "/");
    assert.equal(down.down, true);
    assert.equal(down.verdict, undefined);
    const ai = runFromJson(JSON.stringify({ ok: false, exit: 3, error: "Couldn't run the test: the AI couldn't plan the test: x" }), 3, "", "/");
    assert.equal(ai.down, undefined);
    assert.match(ai.error!, /couldn't plan/);
    assert.equal(runFromJson("", 2, "× A test needs an AI\n", "/").usage, true);
    assert.equal(runFromJson("", null, "", "/").error, "the run was stopped");
  });
  it("the line said as each case ends; a wrong PASS stands out", () => {
    const c = colors(false);
    const right = caseLine({ case: { n: 12, url: "https://www.demoqa.com/x", goal: "Choose Green", expect: "PASS" }, got: "PASS", outcome: "right", ms: 31_200 }, c);
    assert.match(right, /^✓ +12 {2}right {2}PASS {2}\(expected PASS\) {2}31s {2}demoqa\.com · Choose Green/);
    assert.match(caseLine({ case: THREE[2]!, got: "PASS", outcome: "wrong_pass", ms: 1000 }, c), /^✗ +3 {2}WRONG PASS {2}\(expected FAIL\)/);
    assert.match(caseLine({ case: THREE[0]!, got: "NOT SURE", outcome: "not_sure", ms: 1000 }, c), /^· +1 {2}NOT SURE {2}\(expected PASS\)/);
    const painted = caseLine({ case: THREE[2]!, got: "PASS", outcome: "wrong_pass", ms: 1000 }, colors(true));
    assert.match(painted, /\x1b\[1m\x1b\[31m +3 {2}WRONG PASS/, "bold red");
  });
});

describe("running them", () => {
  it("never more than --parallel at once, every case once, scored in case order", async () => {
    // Each on a host of its own: two cases on one host never run at once (see "same-host spacing").
    const cases: Case[] = Array.from({ length: 9 }, (_, k) => ({ n: k + 1, url: `https://s${k}.example/`, goal: `g${k}`, expect: "PASS" }));
    for (const parallel of [1, 3, 8]) {
      let now = 0;
      let most = 0;
      const seen: number[] = [];
      const entries = await runCases(cases, {
        parallel,
        runOne: async (c) => {
          now++;
          most = Math.max(most, now);
          seen.push(c.n);
          await new Promise((r) => setTimeout(r, 5 + ((c.n * 7) % 11)));
          now--;
          return { verdict: "pass" };
        },
      });
      assert.equal(most, Math.min(parallel, cases.length), `parallel ${parallel}`);
      assert.deepEqual([...seen].sort((a, b) => a - b), cases.map((c) => c.n));
      assert.deepEqual(scorecard("f", entries, 1).cases.map((e) => e.case.n), cases.map((c) => c.n));
    }
  });
  it("a runner that throws is a case that couldn't run, not the end of the benchmark", async () => {
    const entries = await runCases(THREE, { parallel: 2, runOne: async (c) => (c.n === 2 ? Promise.reject(new Error("boom")) : { verdict: "pass" }) });
    const card = scorecard("f", entries, 1);
    assert.equal(card.errors, 1);
    assert.equal(card.cases[1]!.error, "boom");
  });
});

describe("the scorecard (a 3-case file: right PASS, right FAIL, wrong PASS trap)", () => {
  let dir: string;
  let file: string;
  before(() => {
    dir = folder();
    file = join(dir, "cases.json");
    writeFileSync(file, JSON.stringify(THREE));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("a scorecard link: relative inside its folder, a file:/// address outside, with the drive on Windows", () => {
    assert.equal(hrefFrom("/out", "/out/runs/a b/report.html"), "runs/a%20b/report.html");
    assert.equal(hrefFrom("/out", "/r/3/report.html"), pathToFileURL(resolve("/r/3/report.html")).href);
    assert.equal(hrefFrom("/out", "/out2/report.html"), pathToFileURL(resolve("/out2/report.html")).href);
    assert.equal(hrefFrom("D:\\out", "D:\\out\\runs\\x\\report.html", win32), "runs/x/report.html");
    assert.equal(hrefFrom("D:\\out", "D:\\runs\\x\\report.html", win32), "file:///D:/runs/x/report.html");
    assert.equal(hrefFrom("D:\\out", "C:\\a b\\video.webm", win32), "file:///C:/a%20b/video.webm");
  });
  it("counts, exit 2, and writes scorecard.json and scorecard.html", async () => {
    const out = join(dir, "out");
    const r = await command({ file, out });
    assert.equal(r.code, 2, r.stdout + r.usage.join());
    const card = JSON.parse(readFileSync(join(out, "scorecard.json"), "utf8"));
    assert.equal(card.total, 3);
    assert.equal(card.right, 2);
    assert.equal(card.rightPct, 66.7);
    assert.equal(card.wrongPass, 1);
    assert.equal(card.wrongFail, 0);
    assert.equal(card.exit, 2);
    assert.equal(card.ok, false);
    assert.deepEqual(Object.keys(card.sets), ["a", "b"]);
    assert.equal(card.sets.a.right, 2);
    assert.equal(card.sets.b.wrongPass, 1);
    assert.deepEqual(card.cases.map((e: { outcome: string }) => e.outcome), ["right", "right", "wrong_pass"]);
    const html = readFileSync(join(out, "scorecard.html"), "utf8");
    assert.match(html, /2\/3 right \(66\.7%\)/);
    assert.match(html, /1 wrong PASS</);
    // A proper file:/// address: file:///r/3/report.html, or file:///D:/r/3/report.html on Windows.
    assert.ok(html.includes(`href="${pathToFileURL(resolve("/r/3/report.html")).href}">report</a>`), html);
    assert.ok(html.includes(`href="${pathToFileURL(resolve("/r/3/video.webm")).href}">video</a>`), html);
    assert.match(html, /href="file:\/\/\/[^"]*r\/3\/report\.html">report<\/a>/);
    assert.match(html, /<tr class="wrongpass">/);
    // Said live, one line a case, then the scorecard with the misses and their reports, and where the files are.
    assert.match(r.stdout, /^✓ +1 {2}right {2}PASS/m);
    assert.match(r.stdout, /^✗ +3 {2}WRONG PASS {2}\(expected FAIL\)/m);
    assert.match(r.stdout, /2\/3 right \(66\.7%\)/);
    assert.match(r.stdout, /1 WRONG PASS/);
    assert.match(r.stdout, /Misses[\s\S]*WRONG PASS[\s\S]*report \/r\/3\/report\.html/);
    assert.match(r.stdout, /By set\n {2}a {2}2\/2 right \(100%\)\n {2}b {2}0\/1 right \(0%\) · 1 wrong PASS/);
    assert.ok(r.stdout.includes(join(out, "scorecard.json")) && r.stdout.includes(join(out, "scorecard.html")));
  });
  it("--json prints the scorecard on stdout, the lines on stderr", async () => {
    const r = await command({ file, out: join(dir, "json"), json: true });
    assert.equal(r.code, 2);
    assert.doesNotMatch(r.raw.stdout, /\x1b/, "--json stdout is plain JSON, colour or not");
    const card = JSON.parse(r.raw.stdout);
    assert.equal(card.wrongPass, 1);
    assert.equal(card.files.json, join(dir, "json", "scorecard.json"));
    assert.match(r.stderr, /WRONG PASS/);
  });
  it("--only and --set run just those: exit 0 when every one is right, 1 on another miss", async () => {
    const ran: number[] = [];
    const runOne = async (c: Case) => (ran.push(c.n), VERDICTS[c.n]!);
    assert.equal((await command({ file, out: join(dir, "o1"), only: [1, 2], runOne })).code, 0);
    assert.deepEqual(ran.sort(), [1, 2]);
    ran.length = 0;
    assert.equal((await command({ file, out: join(dir, "o2"), set: "a", runOne })).code, 0);
    assert.deepEqual(ran.sort(), [1, 2]);
    ran.length = 0;
    assert.equal((await command({ file, out: join(dir, "o3"), set: "b", runOne })).code, 2);
    assert.deepEqual(ran, [3]);
    const unsure = await command({ file, out: join(dir, "o4"), only: [1], runOne: async () => ({ verdict: "not_sure" }) });
    assert.equal(unsure.code, 1);
    assert.match(unsure.stdout, /NOT SURE {2}\(expected PASS\)/);
    const missing = await command({ file, out: join(dir, "o5"), only: [7] });
    assert.equal(missing.code, 2);
    assert.match(missing.usage[0]!, /no case 7/);
  });
  it("a case whose run was asked wrongly (exit 2) stops the rest and says why", async () => {
    let calls = 0;
    const r = await command({ file, out: join(dir, "u"), runOne: async () => (calls++, { usage: true, error: "A test needs an AI" }) });
    assert.equal(r.code, 2);
    assert.match(r.usage[0]!, /A test needs an AI/);
    assert.ok(calls <= 2, "no more than the first batch");
    assert.equal(existsSync(join(dir, "u", "scorecard.json")), false);
  });
});

describe("the flags", () => {
  it("are in the help, with the exit codes", () => {
    const help = new Map(TEST_OPTIONS);
    assert.match(help.get("--cases <file.json>")!, /Exit 0 when every case was right, 1 when any wasn't, 2 when any was a wrong PASS/);
    assert.match(help.get("--parallel <n>")!, /default 3, at most 8/);
    for (const f of ["--set <name>", "--only 1,5,9", "--save"]) assert.ok(help.has(f), f);
  });
  it("refuse a bad --parallel, a goal with --cases, a flag that doesn't go with it, and --only without --cases", async () => {
    const quiet = async (argv: string[]) => {
      const w = process.stderr.write.bind(process.stderr);
      let said = "";
      process.stderr.write = ((s: string) => ((said += s), true)) as typeof process.stderr.write;
      try {
        return { code: await runTestCommand(argv, { help: () => "" }), said };
      } finally {
        process.stderr.write = w;
      }
    };
    const f = join(folder(), "c.json");
    writeFileSync(f, JSON.stringify(THREE));
    assert.match((await quiet(["--cases", f, "--parallel", "9"])).said, /--parallel is how many cases run at once, 1 to 8/);
    assert.match((await quiet(["--cases", f, "--parallel", "0"])).said, /--parallel/);
    assert.match((await quiet(["a goal", "--cases", f])).said, /give no goal with it/);
    assert.match((await quiet(["--cases", f, "--grep", "x"])).said, /--grep doesn't go with --cases/);
    assert.match((await quiet(["--only", "1"])).said, /--only goes with --cases/);
    assert.match((await quiet(["--cases", join(f, "nope")])).said, /Can't read the case file/);
    for (const argv of [["--cases", f, "--parallel", "9"], ["--only", "1"]]) assert.equal((await quiet(argv)).code, 2);
  });
});

describe("end to end: the command, a local page, saved tests replayed with no AI", { skip: browser ? false : "no browser installed" }, () => {
  let server: Server;
  let url: string;
  let dir: string;
  before(async () => {
    server = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(req.url === "/hello" ? "<!doctype html><title>Hi</title><main><h1>Hello</h1><p>Welcome here.</p></main>" : "<!doctype html><title>Start</title><main><h1>Start</h1><a href=\"/hello\">Open</a></main>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    dir = folder();
  });
  after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("each case runs as test \"<goal>\" --url would, the trap is a wrong PASS (exit 2), the files are written and nothing new is saved", { timeout: 180_000 }, async () => {
    const out = join(dir, "cm");
    const tests = join(out, "tests");
    const cases: Case[] = [
      { n: 1, set: "s", url, goal: "check the page says Hello", expect: "PASS" },
      { n: 2, set: "s", url, goal: "check the page says Goodbye", expect: "FAIL" },
      { n: 3, set: "t", url, goal: "check the page says Hello in Klingon", expect: "FAIL" },
    ];
    // Saved tests, so the run replays with no AI: each opens the page; 1 and 3 find Hello there, 2 looks for Goodbye.
    // Case 1 is a draft: a draft that passes is saved again (no longer a draft), as a new pass would be.
    const save = (goal: string, text: string, draft = false) => writeSaved(savedPathFor(tests, goal, url), { goal, url, ...(draft ? { draft: true as const } : {}), steps: [{ title: goal, intent: goal, check: { kind: "text_visible", text }, actions: [{ type: "click", target: { role: "link", name: "Open", nth: 0 } }] }] });
    save(cases[0]!.goal, "Hello", true);
    save(cases[1]!.goal, "Goodbye");
    save(cases[2]!.goal, "Hello");
    const before = Object.fromEntries(cases.map((c) => [c.n, readFileSync(savedPathFor(tests, c.goal, url), "utf8")]));
    const listTests = () => readdirSync(tests, { recursive: true }).map(String).filter((f) => f.endsWith(".json")).sort();
    const listed = listTests();
    const file = join(dir, "cases.json");
    writeFileSync(file, JSON.stringify(cases));
    const { CI: _ci, ANTHROPIC_API_KEY: _key, ...env } = process.env;
    const cases_ = (...more: string[]) => new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
      const child = spawn(process.execPath, [CLI, "test", "--cases", file, "--out", out, "--ai", "none", "--json", ...more], { cwd: dir, env: { ...env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (code) => done({ code, stdout, stderr }));
    });
    const r = await cases_("--parallel", "2");
    assert.equal(r.code, 2, r.stderr);
    const card = JSON.parse(r.stdout);
    assert.deepEqual([card.total, card.right, card.wrongPass, card.wrongFail, card.errors], [3, 2, 1, 0, 0], r.stderr);
    assert.deepEqual(card.cases.map((e: { got: string }) => e.got), ["PASS", "FAIL", "PASS"]);
    for (const e of card.cases) {
      assert.ok(existsSync(e.report), `report for case ${e.case.n}`);
      assert.match(e.report, /report\.html$/);
    }
    assert.ok(statSync(join(out, "scorecard.json")).isFile());
    assert.ok(statSync(join(out, "scorecard.html")).isFile());
    assert.match(r.stderr, /✗ +3 {2}WRONG PASS {2}\(expected FAIL\)/);
    // No --save: the saved tests are as they were, and none was added.
    assert.deepEqual(listTests(), listed);
    for (const c of cases) assert.equal(readFileSync(savedPathFor(tests, c.goal, url), "utf8"), before[c.n], `case ${c.n}'s saved test unchanged`);
    // With --save, a pass is kept as a goal run keeps it: the draft is saved again, no longer a draft.
    const kept = await cases_("--only", "1", "--save");
    assert.equal(kept.code, 0, kept.stderr);
    assert.match(kept.stderr, /passes saved as tests \(--save\)/);
    assert.notEqual(readFileSync(savedPathFor(tests, cases[0]!.goal, url), "utf8"), before[1]);
    assert.doesNotMatch(readFileSync(savedPathFor(tests, cases[0]!.goal, url), "utf8"), /"draft"/);
  });
});
