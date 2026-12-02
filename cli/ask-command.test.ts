// The ask command: `ask "<anything>" --url <site>` routes by code. A question goes to the answers engine as
// test --question runs it (a stand-in for the run hands back its result), "how to …" to the guide command (a stand-in,
// then the real guide path on our own small local app, its route planned by a stand-in for the AI), and anything else
// stops with one line, exit 2, before anything runs. The exit codes: 0 proven, 4 not proven, 2 usage, 3 couldn't run.
// No AI, no network.
//   node --test --test-concurrency=6 cli/ask-command.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { writeSaved, type SavedStep } from "../packages/scanner/src/tester/cache.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { ASK_EXIT_MEANINGS, ASK_NEITHER, askExit, askWay, provenAnswer, runAskCommand } from "./ask-command.ts";
import type { runGuideCommand } from "./guide-command.ts";
import { runTestCommand } from "./test-command.ts";

const cli = fileURLToPath(new URL("./contextmachines.ts", import.meta.url));
const SITE = "http://localhost:9/";
const REPORT = "/w/runs/pro/report.html";

const result = (verdict: TestResult["verdict"], more: Partial<TestResult> = {}): TestResult =>
  ({ goal: "How much is the Pro plan?", url: SITE, verdict, steps: [], passed: 0, ms: 4200, startedAt: "", actions: 0, friction: [], ...more }) as TestResult;
const ANSWER: TestResult["answer"] = { kind: "fact", text: "$12 a month", quotes: [{ text: "$12/mo", url: "http://localhost:9/pricing" }], url: "http://localhost:9/pricing" };

/**
 * What ask printed and gave back: its own lines and JSON, and its problems, as plain words. Colour follows the
 * environment (a CI log gets it, see colorWanted), so the words are compared without it.
 */
async function asked(argv: string[], hooks: Partial<Parameters<typeof runAskCommand>[1]> = {}): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await runAskCommand(argv, { help: () => "HELP\n", stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) }, ...hooks });
  return { code, out: stripVTControlCharacters(out), err: stripVTControlCharacters(err) };
}

/** A question's run as test --question gives it: the argv it was handed, then this result told to ask. */
function answering(r: TestResult, calls: string[][] = []): typeof runTestCommand {
  return (async (argv, h) => {
    calls.push(argv);
    return h.asked!({ result: r, files: { report: REPORT, result: "/w/runs/pro/result.json" }, exit: r.verdict === "pass" ? 0 : 4 });
  }) as typeof runTestCommand;
}
const never = (async () => assert.fail("nothing runs")) as unknown as typeof runTestCommand;
const noGuide = (async () => assert.fail("no guide is written")) as unknown as typeof runGuideCommand;

describe("askWay: where words go, by code", () => {
  it("a question → its answer; how to do something → a guide; anything else → nowhere", () => {
    for (const q of ["How much is the Pro plan?", "What are the opening hours?", "Does it have SSO?", "can u tell me whats the pro price"]) assert.equal(askWay(q), "answer", q);
    for (const h of ["how to invite a teammate", "How do I export my invoices?", "show me how to change my plan", "how can I change my email?"]) assert.equal(askWay(h), "guide", h);
    for (const n of ["invite a teammate", "Open the pricing page and check Pro shows", "hello there", "asdf", ""]) assert.equal(askWay(n), undefined, n);
  });
  it("the same words go the same way every time", () => {
    for (let i = 0; i < 3; i++) assert.equal(askWay("How do I invite a teammate"), "guide");
  });
  it("exit codes: a FAIL is not proven (4); the rest are kept", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 130].map(askExit), [0, 4, 2, 3, 4, 130]);
  });
  it("its help lists every code it can exit with, Ctrl-C's 130 too", () => {
    assert.deepEqual(ASK_EXIT_MEANINGS.map(([code]) => code), [0, 2, 3, 4, 130]);
  });
  it("an answer is proven only on a PASS with its words (trap: a PASS with none is not)", () => {
    assert.equal(provenAnswer(result("pass", { answer: ANSWER })), true);
    assert.equal(provenAnswer(result("pass")), false);
    assert.equal(provenAnswer(result("not_sure", { answer: ANSWER })), false);
  });
});

describe("ask: a question goes to the answers engine", () => {
  it("runs as test --question does, signed out, the words after --; a proven answer is 0, in a few lines", async () => {
    const calls: string[][] = [];
    const r = await asked(["How much is the Pro plan?", "--url", SITE, "--ai", "none"], { runTest: answering(result("pass", { answer: ANSWER }), calls), runGuide: noGuide });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(calls[0], ["--url", SITE, "--question", "--quiet", "--signed-out", "--ai", "none", "--", "How much is the Pro plan?"]);
    const lines = r.out.trim().split("\n");
    assert.ok(lines.length >= 3 && lines.length <= 5, r.out);
    assert.match(lines[0]!, /^✓ ANSWER {2}\$12 a month$/);
    assert.match(r.out, /^ {2}Seen {3}localhost:9\/pricing "\$12\/mo"$/m);
    assert.match(r.out, /^ {2}Report \/w\/runs\/pro\/report\.html$/m);
    assert.match(r.out, /^ {2}Next {3}npx contextmachines ask "How much is the Pro plan\?" --url http:\/\/localhost:9\/?, to ask again$/m);
  });
  it("--as signs in instead of signed out; --dir is where the run goes", async () => {
    const calls: string[][] = [];
    await asked(["How much is the Pro plan?", "--url", SITE, "--as", "admin", "--dir", "/tmp/cm-x"], { runTest: answering(result("pass", { answer: ANSWER }), calls) });
    assert.ok(!calls[0]!.includes("--signed-out"));
    assert.deepEqual(calls[0]!.slice(calls[0]!.indexOf("--as"), calls[0]!.indexOf("--as") + 2), ["--as", "admin"]);
    assert.deepEqual(calls[0]!.slice(calls[0]!.indexOf("--out"), calls[0]!.indexOf("--out") + 2), ["--out", "/tmp/cm-x"]);
  });
  it("no answer the page proves: the honest verdict and why, the report, exit 4", async () => {
    const r = await asked(["How much is the Pro plan?", "--url", SITE], { runTest: answering(result("not_sure", { answerMiss: "Couldn't find the answer on the page it reached: it shows no price" })) });
    assert.equal(r.code, 4);
    assert.match(r.out, /^\? NOT SURE {2}Couldn't find the answer on the page it reached/m);
    assert.match(r.out, /Next {3}see why in \/w\/runs\/pro\/report\.html/);
    assert.doesNotMatch(r.out, /ANSWER/);
  });
  it("a FAIL, and a PASS with no answer, are not proven: exit 4, never an ANSWER (trap)", async () => {
    for (const r of [result("fail"), result("pass")]) {
      const got = await asked(["How much is the Pro plan?", "--url", SITE], { runTest: answering(r) });
      assert.equal(got.code, 4, r.verdict);
      assert.doesNotMatch(got.out, /ANSWER|✓/);
    }
  });
  it("a run that ends before it's told the answer keeps its own code, and a 0 with no answer is 4", async () => {
    for (const [code, want] of [[3, 3], [2, 2], [0, 4], [1, 4]] as const) {
      const r = await asked(["How much is the Pro plan?", "--url", SITE], { runTest: (async () => code) as unknown as typeof runTestCommand });
      assert.equal(r.code, want, `${code}`);
    }
  });
  it("--json: stdout is the answer's JSON alone, with its kind and exit", async () => {
    const r = await asked(["How much is the Pro plan?", "--url", SITE, "--json"], { runTest: answering(result("pass", { answer: ANSWER, readAs: { line: "How much is the Pro plan?", kind: "question", from: "ai" }, typedGoal: "pro price?" })) });
    assert.equal(r.code, 0);
    const j = JSON.parse(r.out);
    assert.equal(j.kind, "answer");
    assert.equal(j.ok, true);
    assert.equal(j.exit, 0);
    assert.equal(j.verdict, "proven");
    assert.equal(j.answer.text, "$12 a month");
    assert.equal(j.readAs, "How much is the Pro plan?");
    assert.ok(j.files.report.endsWith("report.html"));
    const miss = JSON.parse((await asked(["How much is the Pro plan?", "--url", SITE, "--json"], { runTest: answering(result("not_sure")) })).out);
    assert.equal(miss.ok, false);
    assert.equal(miss.exit, 4);
    assert.equal(miss.answer, undefined);
  });
});

describe("ask: how to do something goes to the guide command", () => {
  it("hands the words first, then the site and options; a guide proven or walked is 0, one not proven 4", async () => {
    const calls: string[][] = [];
    const guide = (code: number) => (async (argv: string[]) => (calls.push(argv), code)) as unknown as typeof runGuideCommand;
    const r = await asked(["how to invite a teammate", "--url", SITE, "--dir", "/tmp/cm-g", "--ai", "none", "--as", "admin"], { runGuide: guide(0), runTest: never });
    assert.equal(r.code, 0);
    assert.deepEqual(calls[0], ["how to invite a teammate", "--url", SITE, "--dir", "/tmp/cm-g", "--ai", "none", "--as", "admin"]);
    assert.equal((await asked(["how to invite a teammate", "--url", SITE], { runGuide: guide(1) })).code, 4, "a route that failed is not proven");
    assert.equal((await asked(["how to invite a teammate", "--url", SITE], { runGuide: guide(4) })).code, 4);
    assert.equal((await asked(["how to invite a teammate", "--url", SITE], { runGuide: guide(3) })).code, 3);
  });
});

describe("ask: anything else", () => {
  it("one line saying what it can do, with two ways to ask; exit 2, nothing run", async () => {
    for (const words of ["invite a teammate", "Open the pricing page and check Pro shows"]) {
      const r = await asked([words, "--url", SITE], { runTest: never, runGuide: noGuide });
      assert.equal(r.code, 2, words);
      assert.equal(r.err, `× ${ASK_NEITHER}\n`);
      assert.match(ASK_NEITHER, /"How much is the Pro plan\?" or "how to invite a teammate"/);
    }
    const j = await asked(["hello there", "--url", SITE, "--json"], { runTest: never, runGuide: noGuide });
    assert.equal(j.code, 2);
    assert.deepEqual(JSON.parse(j.out), { ok: false, exit: 2, error: ASK_NEITHER });
  });
  it("no words, words not in quotes, an address that isn't one, an unknown option: exit 2", async () => {
    for (const argv of [[], ["  "], ["how", "much", "--url", SITE], ["How much is Pro?", "--url", "not a site"], ["How much is Pro?", "--finish"]]) {
      const r = await asked(argv, { runTest: never, runGuide: noGuide });
      assert.equal(r.code, 2, argv.join(" "));
    }
  });
});

describe("ask on the command line", () => {
  const run = (args: string[], cwd: string) => {
    const { CI: _c, ANTHROPIC_API_KEY: _a, OPENAI_API_KEY: _o, ...env } = process.env;
    return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", input: "", env: { ...env, NO_COLOR: "1" } });
  };
  it("neither, no site and --help, as a person runs it", () => {
    const d = mkdtempSync(join(tmpdir(), "cm-ask-cli-"));
    try {
      const neither = run(["ask", "invite a teammate", "--url", SITE], d);
      assert.equal(neither.status, 2, neither.stderr);
      assert.match(neither.stderr, /I can answer a question or show how to do something/);
      const noSite = run(["ask", "How much is the Pro plan?"], d);
      assert.equal(noSite.status, 2);
      assert.match(noSite.stderr, /Say which site: --url <address>\./);
      const help = run(["ask", "--help"], d);
      assert.equal(help.status, 0);
      assert.match(help.stdout, /npx contextmachines ask "<a question, or how to …>" --url <address>/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

// The real guide path: ask → guide → the test run, on our own small local app, the route planned by a stand-in.
const HOME = `<!doctype html><title>Home · Acme</title><body style="margin:0;font:16px sans-serif"><a href="/team" style="position:absolute;left:40px;top:80px">Team</a></body>`;
const TEAM = `<!doctype html><title>Team</title><body style="margin:0;font:16px sans-serif"><h1>Team</h1>
<button style="position:absolute;left:40px;top:120px;width:160px;height:36px" onclick="document.getElementById('out').textContent='3 members'">Show members</button>
<p id="out" style="position:absolute;left:40px;top:300px"></p></body>`;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url?.startsWith("/team") ? TEAM : HOME);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(async () => {
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const click = (role: string, name: string) => ({ type: "click" as const, target: { role, name, nth: 0 } });
const TO_TEAM: SavedStep = { title: "Open the Team page", intent: "Open the Team page", check: { kind: "text_visible", text: "Show members" }, actions: [click("link", "Team")] };
/** The guide's run as test runs it, its route these steps, given as the plan where the guide's run looks for one. No AI. */
const planned = (goal: string, steps: SavedStep[]) =>
  ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => {
    writeSaved(h.guide!.testAt!, { goal, url: origin, rules: RULES, steps });
    return runTestCommand(argv, h);
  }) as typeof runTestCommand;

describe("ask → guide, through the real guide and test path", { concurrency: 2 }, () => {
  const steps = (members: string): SavedStep[] => [TO_TEAM, { title: "Show the members", intent: "Show the members", check: { kind: "text_visible", text: members }, actions: [click("button", "Show members")] }];
  it("proven: the guide's own lines and paths, exit 0; --json says it is a guide", async () => {
    const d = mkdtempSync(join(tmpdir(), "cm-ask-guide-"));
    dirs.push(d);
    const r = await asked(["how to show the team members", "--url", origin, "--dir", join(d, "contextmachines"), "--ai", "none", "--json"], { runTest: planned("Show the team members", steps("3 members")) });
    assert.equal(r.code, 0, r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.kind, "guide");
    assert.equal(j.verdict, "proven");
    assert.equal(j.exit, 0);
    assert.equal(j.ok, true);
    assert.match(j.files.html, /show-the-team-members[\\/]guide\.html$/);
  });
  it("not proven: a check that doesn't hold is exit 4, never proven (trap)", async () => {
    const d = mkdtempSync(join(tmpdir(), "cm-ask-guide-"));
    dirs.push(d);
    const r = await asked(["how to show the whole team", "--url", origin, "--dir", join(d, "contextmachines"), "--ai", "none", "--json"], { runTest: planned("Show the whole team", steps("12 members")) });
    assert.equal(r.code, 4, r.out + r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.exit, 4, "a route that failed is not proven");
    assert.equal(j.ok, false);
    assert.equal(j.verdict, "not proven");
  });
});
