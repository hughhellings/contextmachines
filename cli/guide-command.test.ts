// M3 the guide command: `guide "how to …" --url <app>` runs the route through the test path and writes the guide.
// On our own small local app (127.0.0.1), each case's route planned by a stand-in for the AI (its steps given, as a
// plan), run by the real test path: a proven guide with its steps and highlights; one not proven; one that stops
// before a last press that can't be taken back (shown, highlighted, not pressed, proven up to it); --finish now an
// unknown option; a page whose personal data can't be masked (no photo for that step, the step weak); and --out
// copying the guide into a docs folder. (A guide written again, planned fresh: guide-check.test.ts.) No AI, no network.
//   node --test --test-concurrency=6 cli/guide-command.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, relative, sep, win32 } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { FORM_SEND, irreversiblePress, RULES, stepNames } from "../packages/scanner/src/tester/act.ts";
import { savedPathFor, writeSaved, type SavedStep } from "../packages/scanner/src/tester/cache.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { finalStop, guideOf } from "./guide-writer.ts";
import { guideDirFor, guideGoal, guideJson, guideLines, guideName, guideSummary, guideTitle, guideVerdict, listGuides, runGuideCommand, type GuideDone } from "./guide-command.ts";
import { colors } from "./term.ts";
import { runTestCommand } from "./test-command.ts";
import { nearPath } from "./where.ts";

const cli = fileURLToPath(new URL("./contextmachines.ts", import.meta.url));
const EMAIL = "jo.fixture@example.test";

const HOME = `<!doctype html><title>Home · Acme</title><body style="margin:0;font:16px sans-serif">
<p>Signed in as ${EMAIL}</p><a href="/team" style="position:absolute;left:40px;top:80px">Team</a></body>`;
const TEAM = `<!doctype html><title>Team</title><body style="margin:0;font:16px sans-serif">
<h1>Team</h1><p>Contact: ${EMAIL}</p>
<button style="position:absolute;left:40px;top:120px;width:160px;height:36px" onclick="document.getElementById('out').textContent='3 members'">Show members</button>
<label style="position:absolute;left:40px;top:180px">Email <input aria-label="Email"></label>
<button style="position:absolute;left:40px;top:240px;width:160px;height:36px" onclick="document.getElementById('out').textContent='Invite sent'">Send invite</button>
<p id="out" style="position:absolute;left:40px;top:300px"></p></body>`;
// More words that may be personal (each holds a digit) than personal-mask.ts reads whole: its photo can't be masked, so none is kept.
const BIG = `<!doctype html><title>Big</title><body style="margin:0"><a href="/team" style="position:absolute;left:40px;top:40px">Team</a>
<div id="many" style="position:absolute;top:100px;font-size:2px"></div><script>const m=document.getElementById('many');for(let i=0;i<21000;i++){const e=document.createElement('i');e.textContent=String(i%10);m.appendChild(e)}</script></body>`;

let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url?.startsWith("/team") ? TEAM : req.url?.startsWith("/big") ? BIG : HOME);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(async () => {
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A project folder of its own. */
function project(): string {
  const d = mkdtempSync(join(tmpdir(), "cm-guide-"));
  dirs.push(d);
  return d;
}

/**
 * The run as test runs it, its route planned by a stand-in for the AI: these steps, given as the plan where the
 * guide's run looks for one, each replayed as planned. No AI.
 */
const planned = (goal: string, steps: SavedStep[], at = origin) =>
  ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => {
    writeSaved(h.guide!.testAt!, { goal, url: at, rules: RULES, steps });
    return runTestCommand(argv, h);
  }) as typeof runTestCommand;

/**
 * The guide command in this process, as a person runs it in `d` (its folder: --dir d/contextmachines), with no AI:
 * what it wrote, and the lines it ends with (or, with --json, its JSON), paths shown from `d` as the CLI shows them.
 */
async function written(d: string, args: string[], runTest: typeof runTestCommand): Promise<{ code: number; out: string; done?: GuideDone }> {
  const got: { done?: GuideDone } = {};
  const code = await runGuideCommand([...args, "--dir", join(d, "contextmachines"), "--ai", "none"], { help: () => "", runTest, silent: true, report: (x) => (got.done = x) });
  const shown = (p: string) => nearPath(p, d);
  const out = !got.done ? "" : args.includes("--json") ? JSON.stringify(guideJson(got.done, shown)) : guideLines(got.done, { c: colors(false), shown, again: "again" }).join("\n");
  return { code, out, ...(got.done ? { done: got.done } : {}) };
}
const click = (role: string, name: string) => ({ type: "click" as const, target: { role, name, nth: 0 } });
const TO_TEAM: SavedStep = { title: "Open the Team page", intent: "Open the Team page", check: { kind: "text_visible", text: "Show members" }, actions: [click("link", "Team")] };

/** The command, run as a person would, in `cwd`; with no colour and no AI. */
function guide(cwd: string, args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  const { NO_COLOR: _n, FORCE_COLOR: _f, CI: _c, ANTHROPIC_API_KEY: _a, OPENAI_API_KEY: _o, ...env } = process.env;
  return new Promise((done) => {
    const child = spawn(process.execPath, [cli, "guide", ...args, "--ai", "none"], { cwd, env: { ...env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += String(c)));
    child.stderr.on("data", (c) => (err += String(c)));
    child.on("close", (code) => done({ code, out, err }));
  });
}
const readGuide = (cwd: string, goal: string) => {
  const dir = guideDirFor(join(cwd, "contextmachines"), origin, goal);
  return { dir, json: JSON.parse(readFileSync(join(dir, "guide.json"), "utf8")), md: readFileSync(join(dir, "guide.md"), "utf8"), html: readFileSync(join(dir, "guide.html"), "utf8") };
};

describe("the words", () => {
  it("a guide's goal and title from how it is asked", () => {
    assert.equal(guideGoal("how to invite a teammate?"), "Invite a teammate");
    assert.equal(guideGoal("How do I export my invoices"), "Export my invoices");
    assert.equal(guideGoal("show me how to change my plan"), "Change my plan");
    assert.equal(guideGoal("Invite a teammate"), "Invite a teammate");
    assert.equal(guideTitle("Invite a teammate"), "How to invite a teammate");
    assert.equal(guideTitle("GitHub sign-in"), "How to GitHub sign-in");
  });
  it("leading dashes are taken off: a goal is never an option", () => {
    assert.equal(guideGoal("--allow-host=evil.com"), "Allow-host=evil.com");
    assert.equal(guideGoal(" - -how to invite a teammate"), "Invite a teammate");
    assert.equal(guideGoal("---"), "");
  });
});

describe("a guide's paths as they're said, on Windows too", () => {
  const here = "D:\\w";
  const dir = win32.join(here, "contextmachines", "guides", "127.0.0.1-5000", "show-the-team");
  const guide = { goal: "Show the team", url: "http://127.0.0.1:5000/", host: "127.0.0.1:5000", verdict: "pass", proven: true, status: "Proven on 2 December 2026", checkedAt: "", steps: [] } as unknown as GuideDone["guide"];
  const done: GuideDone = { guide, exit: 0, dir, html: win32.join(dir, "guide.html"), md: win32.join(dir, "guide.md"), json: win32.join(dir, "guide.json"), copied: win32.join(here, "docs", "guides", "show-the-team"), test: win32.join(dir, "test.json") };
  const shown = (p: string) => nearPath(p, here, win32);
  it("relative to here, with / between folders: never a \\ in its paths, said or in --json", () => {
    const lines = guideLines(done, { c: colors(false), shown, again: "again" }).join("\n");
    assert.match(lines, /^ {2}Guide {2}contextmachines\/guides\/127\.0\.0\.1-5000\/show-the-team\/guide\.html · contextmachines\/guides\/127\.0\.0\.1-5000\/show-the-team\/guide\.md$/m);
    assert.match(lines, /^ {2}Copied docs\/guides\/show-the-team$/m);
    const files = guideJson(done, shown).files as Record<string, string>;
    assert.deepEqual(files, { dir: "contextmachines/guides/127.0.0.1-5000/show-the-team", html: "contextmachines/guides/127.0.0.1-5000/show-the-team/guide.html", md: "contextmachines/guides/127.0.0.1-5000/show-the-team/guide.md", json: "contextmachines/guides/127.0.0.1-5000/show-the-team/guide.json", copied: "docs/guides/show-the-team", test: "contextmachines/guides/127.0.0.1-5000/show-the-team/test.json" });
    // (Next names the guide by its folder's name, read by this OS's basename: here a Windows path isn't split.)
    assert.doesNotMatch(lines.replace(/^ {2}Next .*$/m, "") + JSON.stringify(files), /\\/);
  });
});

describe("a guide's name", () => {
  it("two goals that mask alike get two folders and two saved tests; no email in either; the same goal the same name every time", async () => {
    const [a, b] = ["Invite jane@acme.com as an admin", "Invite bob@other.org as an admin"];
    assert.notEqual(guideName(a), guideName(b));
    assert.notEqual(guideDirFor("/x", origin, a), guideDirFor("/x", origin, b));
    assert.notEqual(savedPathFor("/t", guideName(a), origin), savedPathFor("/t", guideName(b), origin));
    for (const name of [guideName(a), guideName(b), guideDirFor("/x", origin, a), savedPathFor("/t", guideName(b), origin)]) assert.ok(!/jane|acme|bob|other/.test(name), name);
    assert.match(guideName(a), /^invite-email-as-an-admin-[0-9a-f]{8}$/);
    assert.equal(guideName(a), guideName(a));
    assert.equal(guideDirFor("/x", origin, a), guideDirFor("/x", origin, a));
    // A long goal keeps its hash in every name made from it.
    const long = "Invite jane@acme.com to the finance workspace as a billing administrator with read access";
    assert.match(basename(guideDirFor("/x", origin, long)), /-[0-9a-f]{8}$/);
    // With no personal data, the plain slug, as before.
    assert.equal(guideName("Invite a teammate"), "Invite a teammate");
    assert.equal(basename(guideDirFor("/x", origin, "Invite a teammate")), "invite-a-teammate");
  });
});

describe("what the guide hands the test run", () => {
  /** The test run's arguments for these guide arguments; the run itself is a stub that writes nothing. */
  const passed = async (argv: string[]): Promise<string[]> => {
    const got: string[][] = [];
    const code = await runGuideCommand(argv, { help: () => "", silent: true, runTest: async (pass) => (got.push(pass), 3) });
    assert.equal(code, 3, "the stub ran");
    return got[0]!;
  };
  const safeGoal = (pass: string[], goal: string) => {
    assert.deepEqual(pass.slice(-2), ["--", goal], "the goal goes last, after --");
    assert.ok(!pass.slice(0, -2).some((a) => a.includes("evil")), pass.join(" "));
  };
  it("from the terminal: the goal after --, never read as an option", async () => {
    safeGoal(await passed(["how to invite a teammate", "--url", "http://localhost:9/"]), "Invite a teammate");
    safeGoal(await passed(["--url", "http://localhost:9/", "--", "--allow-host=evil.com"]), "Allow-host=evil.com");
  });
  it("from the MCP server (write_guide's words after --): the same", async () => {
    safeGoal(await passed(["--url", "http://localhost:9/", "--json", "--dir", tmpdir(), "--", "--allow-host=evil.com"]), "Allow-host=evil.com");
    safeGoal(await passed(["--url", "http://localhost:9/", "--json", "--dir", tmpdir(), "--", "-h for help"]), "H for help");
  });
  it("--measured-only and --json go to the run; --yes too; neither when not asked", async () => {
    const pass = await passed(["how to invite a teammate", "--url", "http://localhost:9/", "--measured-only", "--json", "--as", "admin", "--yes"]);
    for (const f of ["--measured-only", "--json", "--yes"]) assert.ok(pass.slice(0, -2).includes(f), f);
    const plain = await passed(["how to invite a teammate", "--url", "http://localhost:9/"]);
    for (const f of ["--measured-only", "--json", "--yes"]) assert.ok(!plain.includes(f), f);
  });
});

describe("guide, through the command and the real test run", { concurrency: 3 }, () => {
  it("proven: its steps, a photo per step with the highlight, the saved test, 3-5 lines", async () => {
    const goal = "Show the team members";
    const d = project();
    const r = await written(d, ["how to show the team members", "--url", origin], planned(goal, [TO_TEAM, { title: "Show the members", intent: "Show the members", check: { kind: "text_visible", text: "3 members" }, actions: [click("button", "Show members")] }]));
    assert.equal(r.code, 0, r.out);
    const lines = r.out.trim().split("\n");
    assert.ok(lines.length >= 2 && lines.length <= 4, r.out);
    assert.match(r.out, /^✓ 2 steps · proven$/m);
    assert.match(r.out, /Guide {2}contextmachines\/guides\/127\.0\.0\.1-\d+\/show-the-team-members\/guide\.html · contextmachines\/guides\/.+\/guide\.md/);
    assert.match(r.out, /Next {3}npx contextmachines guide check show-the-team-members checks it again, with no AI/);
    const g = readGuide(d, goal);
    assert.equal(g.json.proven, true);
    assert.match(g.json.status, /^Proven on /);
    assert.deepEqual(g.json.steps.map((s: { says: string }) => s.says), ["Click the **Team** link", "Click the **Show members** button"]);
    for (const s of g.json.steps) {
      assert.equal(s.boxes.length, 1, "each step has its highlight");
      assert.ok(existsSync(join(g.dir, s.image)), "and its photo");
      assert.equal(s.weak, undefined);
    }
    assert.match(g.md, /^# How to show the team members/);
    assert.match(g.json.test, /show-the-team-members[\\/]test\.json$/, "the saved test that checks it again, in the guide's folder");
    assert.doesNotMatch(g.md + g.html + JSON.stringify(g.json), new RegExp(EMAIL.replace(/\./g, "\\.")), "no email in the words");
  });

  it("not proven: a check that doesn't hold says where it stopped, and never Proven", async () => {
    const goal = "Show the whole team";
    const d = project();
    const r = await written(d, ["how to show the whole team", "--url", origin], planned(goal, [TO_TEAM, { title: "Show the members", intent: "Show the members", check: { kind: "text_visible", text: "12 members" }, actions: [click("button", "Show members")] }]));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /^× not proven: /m);
    assert.doesNotMatch(r.out, /· proven/);
    assert.match(r.out, /Next {3}see why in .*report\.html/);
    const g = readGuide(d, goal);
    assert.equal(g.json.proven, false);
    assert.match(g.json.status, /^Not proven: stopped at step 2/);
    assert.doesNotMatch(g.md, /Proven/);
  });

  it("stops before a last press that can't be taken back: shown, highlighted, not pressed, proven up to it", async () => {
    const goal = "Invite a teammate";
    const d = project();
    const r = await written(d, ["how to invite a teammate", "--url", origin], planned(goal, [TO_TEAM, { title: "Send the invite", intent: "Press Send invite", check: { kind: "text_visible", text: "Invite sent" }, actions: [click("button", "Send invite")] }]));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^■ 2 steps · proven up to step 2 · Send invite not pressed$/m);
    assert.match(r.out, /Next {3}npx contextmachines guide check invite-a-teammate checks it again, with no AI/);
    assert.doesNotMatch(r.out, /--finish/);
    const g = readGuide(d, goal);
    assert.equal(g.json.proven, false, "never called proven in full");
    assert.equal(g.json.stoppedBefore, 2);
    assert.match(g.json.status, /^Proven up to step 2 on .+: step 2 not pressed$/);
    const last = g.json.steps[1];
    assert.equal(last.says, "Press **Send invite** (not pressed)");
    assert.equal(last.notPressed, true);
    assert.equal(last.boxes.length, 1, "highlighted");
    assert.ok(existsSync(join(g.dir, last.image)));
    assert.match(g.md, /2\. Press \*\*Send invite\*\* \(not pressed\)\./);
    assert.match(g.md, /can't be taken back/);
    // The press was never made: the run's own result says the step stopped before it.
    const run = JSON.parse(readFileSync(join(d, "contextmachines", "runs", "invite-a-teammate", "latest", "result.json"), "utf8")) as TestResult;
    assert.equal(run.verdict, "blocked");
    assert.equal(run.steps[1]!.actions.at(-1)!.blocked, true);
  });

  it("--json: stdout is the guide's JSON alone", async () => {
    const goal = "Open the members page";
    const d = project();
    const r = await written(d, ["how to open the members page", "--url", origin, "--json"], planned(goal, [TO_TEAM]));
    assert.equal(r.code, 0, r.out);
    const j = JSON.parse(r.out);
    assert.equal(j.verdict, "proven");
    assert.equal(j.title, "How to open the members page");
  });

  it("one word left once \"how to\" is taken off is refused, before anything runs (never read as a saved test's name)", async () => {
    const d = project();
    const r = await guide(d, ["how to 2fa", "--url", origin]);
    assert.equal(r.code, 2, r.err + r.out);
    assert.match(r.err, /as a sentence/);
    assert.equal(existsSync(join(d, "contextmachines", "runs")), false, "no run was started");
  });

  it("the guide's folder is named from the goal with its personal data masked: never in the folder, --out, --json or the terminal", async () => {
    assert.match(basename(guideDirFor("/x", origin, "Invite jane@acme.com")), /^invite-email-[0-9a-f]{8}$/);
    assert.match(basename(guideDirFor("/x", origin, "Call +44 7700 900123")), /^call-phone-[0-9a-f]{8}$/);
    const named = basename(guideDirFor("/x", origin, `Open the team page for ${EMAIL}`));
    const goal = `Open the team page for ${EMAIL}`;
    const d = project();
    const r = await written(d, [`how to open the team page for ${EMAIL}`, "--url", origin, "--out", join(d, "docs", "guides"), "--json"], planned(goal, [TO_TEAM]));
    assert.equal(r.code, 0, r.out);
    const j = JSON.parse(r.out);
    for (const k of ["dir", "html", "md", "json", "copied"]) {
      assert.ok(j.files[k], k);
      assert.ok(!j.files[k].includes(EMAIL) && !j.files[k].includes("fixtureexample"), `${k}: ${j.files[k]}`);
    }
    assert.equal(basename(j.files.dir), named);
    assert.ok(existsSync(join(d, "docs", "guides", named, "guide.md")));
    const shown = await written(d, [`how to open the team page for ${EMAIL}`, "--url", origin, "--out", join(d, "docs", "guides")], planned(goal, [TO_TEAM]));
    const paths = shown.out.split("\n").filter((l) => /^\s+(Guide|Copied)\b/.test(l));
    assert.equal(paths.length, 2, shown.out);
    assert.ok(paths.every((l) => !l.includes(EMAIL) && !l.includes("fixtureexample")), paths.join("\n"));
  });

  it("an email in the goal is in no file name, nor guide.json, --json or the terminal: the run folder and saved test are named from the masked goal", async () => {
    const goal = "Invite jane@acme.com";
    const at = `${origin}team`;
    const d = project();
    const route = planned(goal, [{ title: "Show the members", intent: "Show the members", check: { kind: "text_visible", text: "3 members" }, actions: [click("button", "Show members")] }], at);
    const leaks = (s: string) => /jane|acme/i.test(s);
    const json = await written(d, ["how to invite jane@acme.com", "--url", at, "--json"], route);
    assert.equal(json.code, 0, json.out);
    assert.ok(!leaks(json.out), json.out);
    const shown = await written(d, ["how to invite jane@acme.com", "--url", at], route);
    assert.equal(shown.code, 0, shown.out);
    assert.ok(!leaks(shown.out), shown.out);
    const name = guideName(goal);
    assert.match(name, /^invite-email-[0-9a-f]{8}$/);
    assert.ok(shown.out.includes(`npx contextmachines guide check ${name} checks it again`), shown.out);
    const names = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => [e.name, ...(e.isDirectory() ? names(join(dir, e.name)) : [])]);
    const all = names(join(d, "contextmachines"));
    assert.ok(all.includes(name) && all.includes("test.json"), all.join(", "));
    assert.deepEqual(all.filter(leaks), []);
    const g = readGuide(d, goal);
    assert.ok(!leaks(JSON.stringify(g.json)), JSON.stringify(g.json));
    assert.equal(g.json.test, `contextmachines/${relative(join(d, "contextmachines"), g.dir).split(sep).join("/")}/test.json`);
  });

  it("--finish is an unknown option, refused before anything runs", async () => {
    const d = project();
    const r = await guide(d, ["how to invite a teammate", "--url", origin, "--as", "admin", "--finish"]);
    assert.equal(r.code, 2);
    assert.match(r.err, /Unknown option '--finish'/);
    assert.equal(existsSync(join(d, "contextmachines", "runs")), false, "no run was started");
  });

  it("a photo whose personal data can't be masked isn't kept: that step has no photo and is weak", async () => {
    const goal = "Open the team page";
    const at = `${origin}big`;
    const d = project();
    const r = await written(d, ["how to open the team page", "--url", at], planned(goal, [TO_TEAM], at));
    assert.equal(r.code, 0, r.out);
    const dir = guideDirFor(join(d, "contextmachines"), at, goal);
    const g = JSON.parse(readFileSync(join(dir, "guide.json"), "utf8"));
    assert.equal(g.steps[0].image, undefined, "no photo");
    assert.equal(g.steps[0].weak, "no photo of this step");
    assert.deepEqual(readdirSync(join(dir, "img")), []);
    const runDir = join(d, "contextmachines", "runs", "open-the-team-page", "latest");
    assert.deepEqual(readdirSync(runDir).filter((f) => f.startsWith("action-")), [], "the run kept no unmasked action photo either");
  });

  it("--out copies the guide's folder into a docs folder", async () => {
    const goal = "Show the team page";
    const d = project();
    // A photo from an earlier, longer guide in the same place: gone once copied again.
    const copy = join(d, "docs", "guides", "show-the-team-page");
    mkdirSync(join(copy, "img"), { recursive: true });
    writeFileSync(join(copy, "img", "step-9.png"), "old");
    const r = await written(d, ["how to show the team page", "--url", origin, "--out", join(d, "docs", "guides")], planned(goal, [TO_TEAM]));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Copied docs\/guides\/show-the-team-page/);
    assert.equal(existsSync(join(copy, "img", "step-9.png")), false, "no stale photo");
    for (const f of ["guide.md", "guide.html", "guide.json", "img/step-1.png"]) assert.ok(existsSync(join(copy, f)), f);
    assert.equal(readFileSync(join(copy, "guide.md"), "utf8"), readGuide(d, goal).md);
    const listed = listGuides(join(d, "contextmachines"));
    assert.deepEqual(listed.map((e) => [e.title, e.verdict, e.steps]), [["How to show the team page", "proven", 1]]);
  });
});

describe("a stop is proven up to it only when it is the run's last press", () => {
  const rec = (name: string) => ({ kind: "click" as const, target: { role: "button", name }, box: { x: 10, y: 10, width: 80, height: 30 }, viewport: { width: 800, height: 500 }, url: "https://app.example.test/team", title: "Team", shot: "action-2-1.jpg" });
  const step = (n: number, verdict: "passed" | "blocked" | "skipped", actions: TestResult["steps"][number]["actions"], intent = "") => ({ n, title: `Step ${n}`, intent, check: { kind: "none" }, verdict, actions, ms: 1, at: 0 }) as unknown as TestResult["steps"][number];
  const blocked = (steps: TestResult["steps"], more: Partial<TestResult> = {}) => ({ goal: "Invite", url: "https://app.example.test/", verdict: "blocked", steps, passed: 1, ms: 1, startedAt: "2026-12-01T12:00:00.000Z", actions: 2, friction: [], ...more }) as TestResult;
  const team = step(1, "passed", [{ label: "Clicking Team", at: 0, record: { ...rec("Team"), target: { role: "link", name: "Team" }, shot: "action-1-1.jpg" } }]);
  it("at the last step, after steps that passed: stopped before it", () => {
    const r = blocked([team, step(2, "blocked", [{ label: "Stopped before Send invite", at: 1, blocked: true, record: rec("Send invite") }], "Press Send invite")]);
    assert.deepEqual(finalStop(r), { step: 2, action: 0, name: "Send invite", why: "it reads like sending or publishing a message, an email or an invite" });
    const { guide } = guideOf(r);
    assert.equal(guide.stoppedBefore, 2);
    assert.equal(guide.proven, false);
    assert.equal(guideVerdict(guide).word, "proven up to the last press");
    assert.equal(guideSummary(guide), "2 steps · proven up to step 2 · Send invite not pressed");
  });
  it("anywhere else, or for anything else, it is not proven", () => {
    const stop = step(2, "blocked", [{ label: "Stopped before Send invite", at: 1, blocked: true, record: rec("Send invite") }], "Press Send invite");
    const stray = (name: string, intent: string) => step(2, "blocked", [{ label: `Stopped before ${name}`, at: 1, blocked: true, record: rec(name) }], intent);
    const cases: [string, TestResult][] = [
      ["a step after it", blocked([team, stop, step(3, "skipped", [])])],
      ["a step before it that didn't pass", blocked([{ ...team, verdict: "failed" }, stop])],
      ["a bot check", blocked([team, stop], { botWall: { kind: "captcha" } as unknown as TestResult["botWall"] })],
      ["a press that can be taken back", blocked([team, step(2, "blocked", [{ label: "Stopped", at: 1, blocked: true, record: rec("Sign up") }])])],
      ["no box read", blocked([team, step(2, "blocked", [{ label: "Stopped", at: 1, blocked: true, record: { ...rec("Send invite"), box: undefined } as never }])])],
      ["a stop with no record", blocked([team, step(2, "blocked", [{ label: "Stopped", at: 1, blocked: true }])])],
      ["a one-step run", blocked([{ ...stop, n: 1 }], { passed: 0 })],
      ["a stray press its step doesn't name", blocked([team, stray("Send feedback", "Open the Members page")])],
      ["a stray press at a step that isn't the plan's last", blocked([team, stray("Send feedback", "Press Send invite"), step(3, "skipped", [], "Press Send feedback")])],
      ["a step that names only part of it", blocked([team, stray("Send invite", "Invite Jo to the team")])],
    ];
    for (const [what, r] of cases) {
      assert.equal(finalStop(r), undefined, what);
      const { guide } = guideOf(r);
      assert.equal(guide.stoppedBefore, undefined, what);
      assert.equal(guideVerdict(guide).word, "not proven", what);
      assert.match(guide.status, /^Not proven/, what);
    }
  });
});

describe("a form's Submit on someone else's site: proven up to it, even in the plan's first step", () => {
  const SITE = "https://forms.example.com/text-box";
  const rec = (kind: "click" | "fill", name: string, k: number) => ({ kind, target: { role: kind === "fill" ? "textbox" : "button", name }, box: { x: 10, y: 10 + 40 * k, width: 80, height: 30 }, viewport: { width: 800, height: 500 }, url: SITE, title: "Text Box", shot: `action-1-${k}.jpg` });
  const refused = `"Submit" wasn't pressed: ${FORM_SEND}, and this site isn't a local address or one you've marked as yours (npx contextmachines accounts mine <host>)`;
  const fill = (name: string, k: number) => ({ label: `Filling ${name}`, at: k, record: { ...rec("fill", name, k), value: "Test" } });
  const submit = (k: number) => ({ label: "Stopped before Submit", at: k, blocked: true as const, record: rec("click", "Submit", k) });
  const step = (n: number, verdict: "passed" | "blocked" | "skipped", actions: TestResult["steps"][number]["actions"], title = "Fill and submit the form", reason?: string) => ({ n, title, intent: "Fill in Full Name and Email, then press the Submit button.", check: { kind: "none" }, verdict, actions, ms: 1, at: 0, ...(reason ? { reason } : {}) }) as unknown as TestResult["steps"][number];
  const blocked = (steps: TestResult["steps"]) => ({ goal: "Fill in the form and submit it", url: SITE, verdict: "blocked", steps, passed: 0, ms: 1, startedAt: "2026-12-01T12:00:00.000Z", actions: 3, friction: [] }) as unknown as TestResult;
  it("fills, then the refused Submit, in one step: shown not pressed, proven up to it", () => {
    const r = blocked([step(1, "blocked", [fill("Full Name", 1), fill("Email", 2), submit(3)], undefined, refused)]);
    assert.deepEqual(finalStop(r), { step: 1, action: 2, name: "Submit", why: FORM_SEND });
    const { guide } = guideOf(r);
    assert.equal(guide.stoppedBefore, 3);
    assert.equal(guide.proven, false);
    assert.equal(guideVerdict(guide).word, "proven up to the last press");
    assert.match(guide.status, /^Proven up to step 3 on .+: step 3 not pressed$/);
    assert.equal(guide.steps.at(-1)?.says, "Press **Submit** (not pressed)");
  });
  it("TRAP: not proven when the refused press is the run's only action, or what came before didn't work", () => {
    const failed = { ...fill("Full Name", 1), error: "can't find it" };
    const cases: [string, TestResult][] = [
      ["only the press", blocked([step(1, "blocked", [submit(1)], undefined, refused)])],
      ["only an action that didn't work before it", blocked([step(1, "blocked", [failed, submit(2)], undefined, refused)])],
      ["an action with no record before it", blocked([step(1, "blocked", [{ label: "Filling", at: 1 }, submit(2)], undefined, refused)])],
    ];
    for (const [what, r] of cases) {
      assert.equal(finalStop(r), undefined, what);
      assert.match(guideOf(r).guide.status, /^Not proven/, what);
    }
  });
  it("TRAP: a stray Submit that isn't the goal's final planned press is not proven", () => {
    const cases: [string, TestResult][] = [
      ["a planned step after it", blocked([step(1, "blocked", [fill("Full Name", 1), submit(2)], undefined, refused), step(2, "skipped", [], "Check the summary")])],
      ["its step doesn't name it", blocked([step(1, "blocked", [fill("Full Name", 1), submit(2)], "Fill in the name", refused)].map((s) => ({ ...s, intent: "Fill in Full Name." })))],
      ["refused for another reason than a form send", blocked([step(1, "blocked", [fill("Full Name", 1), submit(2)], undefined, `"Submit" wasn't pressed: it would send a message (its form has a field for a message)`)])],
      ["a step before it that didn't pass", blocked([step(1, "failed" as "passed", [fill("Full Name", 1)], "Open the form"), step(2, "blocked", [submit(1)], undefined, refused)])],
    ];
    for (const [what, r] of cases) {
      assert.equal(finalStop(r), undefined, what);
      assert.match(guideOf(r).guide.status, /^Not proven/, what);
    }
  });
});

describe("which presses can't be taken back: the engine's own deny rules", () => {
  it("a send, an invite, a delete, a payment, an order; never a bot check's control or a sign-up", () => {
    for (const name of ["Send invite", "Invite", "Delete project", "Pay now", "Place order", "Publish"]) assert.ok(irreversiblePress(name), name);
    for (const name of ["Sign up", "I'm not a robot", "Next", "Save", "Like"]) assert.equal(irreversiblePress(name), undefined, name);
  });
  it("the last press is the one the step's own title or intent names", () => {
    assert.equal(stepNames({ title: "Send the invite", intent: "Click Send invite" }, "Send invite"), true);
    assert.equal(stepNames({ title: "Send the invite", intent: "Click Send invite" }, "Invite member"), false);
    assert.equal(stepNames({ title: "Send the invite", intent: "Click Send invite" }, "Remove"), false);
    assert.equal(stepNames({ title: "Send the invite" }, ""), false);
  });
});
