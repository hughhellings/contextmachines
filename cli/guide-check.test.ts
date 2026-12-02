// M4 guide check and accept: a written guide checked again on the live site with its saved test, no AI.
// On our own small local app (127.0.0.1), started and stopped here, each case a guide written through the real
// command, then the site changed under it and `guide check` run. Trap-style: a route that no longer works is
// never "still works", and the guide is never overwritten by a check. A heal (an AI finding a control again)
// is a scripted brain here: no AI, no network.
//   node --test --test-concurrency=6 cli/guide-check.test.ts
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { readSaved, savedPathFor, writeSaved, type SavedStep, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { holdsStop, NOTES_CHANGED, replanOf, runTest, STOP_GONE } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";
import { backHome, checkExit, checkOf, runGuideCheck, stepDiff, stoppedOutside, testOf, CHECK_EXIT } from "./guide-check.ts";
import { guideDirFor, guideLines, guideName, listGuides, runGuideCommand, type GuideDone } from "./guide-command.ts";
import { writeGuide, type Guide, type GuideStep, type Painter } from "./guide-writer.ts";
import { colors } from "./term.ts";
import { replanHere, runTestCommand } from "./test-command.ts";

const cli = fileURLToPath(new URL("./contextmachines.ts", import.meta.url));

/** The site, per test: each test has its own path prefix and the shape its Team page has now. */
type Shape = "base" | "moved" | "renamed" | "removed" | "step" | "nostop" | "form" | "form-renamed" | "stop-renamed" | "link-renamed" | "wall";
const shapes = new Map<string, Shape>();
const button = (style: string, words: string, testid = 'data-testid="show"') => `<button ${testid} style="position:absolute;${style};width:160px;height:36px" onclick="document.getElementById('out').textContent='3 members'">${words}</button>`;
/** The invite's press tells the site (GET <prefix>/sent), so a test can say it was never made. */
const invite = (words = "Send invite") => `<button style="position:absolute;left:40px;top:200px;width:160px;height:36px" onclick="fetch('sent');document.getElementById('out').textContent='Invite sent'">${words}</button>`;
/** Each prefix's invite presses, as the site saw them. */
const sent = new Map<string, number>();
/** Shaped like Cloudflare's challenge page: a bot check in front of the site. */
const CHALLENGE = `<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title><meta name="robots" content="noindex,nofollow"></head>
<body><div class="main-wrapper" role="main"><div class="main-content"><h1 class="zone-name-title h1">shop.fixture</h1>
<h2>Performing security verification</h2><div class="spinner" aria-hidden="true">◌</div>
<label><input type="checkbox"> Verify you are human</label>
<p>This website uses a security service to protect against malicious bots. This page is displayed while the website verifies you are not a bot.</p></div></div>
<div class="footer"><div>Ray ID: <code>8f1a2b3c4d5e6f70</code></div><div>Performance &amp; security by Cloudflare</div></div>
<script>window._cf_chl_opt = { cvId: "3" };</script></body></html>`;
/** A form whose field and button are found by their test ids: named "Email" and "Send invite", or renamed. */
const form = (renamed: boolean) => `<input data-testid="email" aria-label="${renamed ? "Work email" : "Email"}" style="position:absolute;left:40px;top:140px;width:200px;height:28px">
<button data-testid="send" style="position:absolute;left:40px;top:200px;width:160px;height:36px" onclick="document.getElementById('out').textContent='Invite sent'">${renamed ? "Send the invite" : "Send invite"}</button>`;
function team(shape: Shape): string {
  if (shape === "form" || shape === "form-renamed") return `<!doctype html><title>Team</title><body style="margin:0;font:16px sans-serif"><h1 style="margin:0;position:absolute;left:40px;top:40px">Team page</h1>
${form(shape === "form-renamed")}<p id="out" style="position:absolute;left:40px;top:340px"></p></body>`;
  const control =
    shape === "base" ? button("left:40px;top:120px", "Show members")
    : shape === "moved" ? button("left:420px;top:320px", "Show members")
    : shape === "renamed" ? button("left:40px;top:120px", "View members")
    : shape === "stop-renamed" ? button("left:40px;top:120px", "Show members")
    : shape === "step" ? `<button style="position:absolute;left:40px;top:120px;width:160px;height:36px" onclick="document.getElementById('more').style.display='block'">More</button><div id="more" style="display:none;position:absolute;left:40px;top:260px">${button("left:0;top:0", "Show members", "")}</div>`
    : "";
  return `<!doctype html><title>Team</title><body style="margin:0;font:16px sans-serif"><h1 style="margin:0;position:absolute;left:40px;top:40px">Team page</h1>
${control}${shape === "nostop" ? "" : invite(shape === "stop-renamed" ? "Send the invite" : undefined)}<p id="out" style="position:absolute;left:40px;top:340px"></p></body>`;
}

let server: Server;
let origin = "";
/** The same site on another port (a deploy, for --url): its own shapes, so a check shows which one it ran on. */
let deploy: Server;
let deployOrigin = "";
const deployShapes = new Map<string, Shape>();
const dirs: string[] = [];
const site = (of: Map<string, Shape>) => createServer((req, res) => {
  const [, prefix = "", page = ""] = (req.url ?? "/").split("/");
  if (page === "sent") {
    sent.set(prefix, (sent.get(prefix) ?? 0) + 1);
    res.writeHead(204).end();
    return;
  }
  if (of.get(prefix) === "wall") {
    res.writeHead(403, { "content-type": "text/html" }).end(CHALLENGE);
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(page.startsWith("team") ? team(of.get(prefix) ?? "base") : `<!doctype html><title>Home</title><body style="margin:0;font:16px sans-serif"><a href="/${prefix}/team" style="position:absolute;left:40px;top:80px">${of.get(prefix) === "link-renamed" ? "People" : "Team"}</a></body>`);
});
before(async () => {
  server = site(shapes);
  deploy = site(deployShapes);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => deploy.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  deployOrigin = `http://127.0.0.1:${(deploy.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((r) => server?.close(() => r()));
  await new Promise<void>((r) => deploy?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const click = (role: string, name: string, testid?: string) => ({ type: "click" as const, target: { role, name, nth: 0, ...(testid ? { testid } : {}) } });
const TO_TEAM: SavedStep = { title: "Open the Team page", intent: "Open the Team page", check: { kind: "text_visible", text: "Team page" }, actions: [click("link", "Team")] };
const SHOW = (testid?: string, text = "3 members"): SavedStep => ({ title: "Show the members", intent: "Show the members", check: { kind: "text_visible", text }, actions: [click("button", "Show members", testid)] });
const SEND: SavedStep = { title: "Send the invite", intent: "Press Send invite", check: { kind: "text_visible", text: "Invite sent" }, actions: [click("button", "Send invite")] };

/** The command, run as a person would, in `cwd`; with no colour and no AI. */
function cm(cwd: string, args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  const { NO_COLOR: _n, FORCE_COLOR: _f, CI: _c, ANTHROPIC_API_KEY: _a, OPENAI_API_KEY: _o, ...env } = process.env;
  return new Promise((done) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env: { ...env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += String(c)));
    child.stderr.on("data", (c) => (err += String(c)));
    child.on("close", (code) => done({ code, out, err }));
  });
}

/**
 * A project with its guide written through the guide command on the site as it is now, its route planned by a
 * stand-in for the AI: these steps, given as the plan where the guide's run looks for one, each replayed as planned.
 */
async function written(prefix: string, how: string, goal: string, steps: SavedStep[], code = 0, shape: Shape = "base"): Promise<{ d: string; url: string; dir: string; slug: string; guide: Guide; test: string }> {
  shapes.set(prefix, shape);
  const d = mkdtempSync(join(tmpdir(), "cm-guide-check-"));
  dirs.push(d);
  const url = `${origin}/${prefix}/`;
  const dir = guideDirFor(join(d, "contextmachines"), url, goal);
  const planned = ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => {
    writeSaved(h.guide!.testAt!, { goal, url, rules: RULES, steps });
    return runTestCommand(argv, h);
  }) as typeof runTestCommand;
  assert.equal(await runGuideCommand([how, "--url", url, "--dir", join(d, "contextmachines"), "--ai", "none"], { help: () => "", runTest: planned, silent: true }), code);
  return { d, url, dir, slug: basename(dir), guide: JSON.parse(readFileSync(join(dir, "guide.json"), "utf8")), test: join(dir, "test.json") };
}
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const lastCheck = (dir: string) => readJson(join(dir, "check.json"));

/** A brain for a heal: clicks these controls by name in turn, then says done. */
function healer(names: string[]): TesterBrain & { asked: number } {
  const left = [...names];
  const brain = {
    asked: 0,
    async plan(): Promise<never> {
      throw new Error("a replay is never planned again here");
    },
    async decide(i: DecideInput): Promise<Action> {
      brain.asked++;
      const name = left.shift();
      if (!name) return { type: "done" };
      const ref = new RegExp(`\\[(e\\d+)\\] button "${name}"`).exec(i.snapshot)?.[1];
      return ref ? { type: "click", ref } : { type: "stuck", why: `no ${name}` };
    },
  };
  return brain as TesterBrain & { asked: number };
}

describe("guide check: the verdict from the guide as it was and as written again", () => {
  const step = (n: number, says: string, more: Partial<GuideStep> = {}): GuideStep => ({ n, says, boxes: [], url: "x", title: "x", ...more });
  const guide = (steps: GuideStep[], o: Partial<Guide> = {}): Guide => ({ goal: "How to x", url: "http://x/", host: "x", verdict: "pass", proven: true, status: "Proven on 1 December 2026", checkedAt: "2026-12-01T00:00:00.000Z", steps, ...o });
  const A = [step(1, "Click the **Team** link"), step(2, "Click the **Show members** button")];
  it("the same words, proven again, no heal: still works", () => {
    assert.equal(checkOf(guide(A), guide(A), false).verdict, "still works");
  });
  it("a heal, or other words, proven again: changed; never still works", () => {
    assert.equal(checkOf(guide(A), guide(A), true).verdict, "changed");
    assert.equal(checkOf(guide(A), guide([A[0]!, step(2, "Click the **View members** button")]), false).verdict, "changed");
  });
  it("not proven again: broken at the step it stopped at, whatever the words", () => {
    const c = checkOf(guide(A), guide(A.slice(0, 1), { proven: false, verdict: "not_sure", status: "Not proven: stopped at step 2", stoppedAt: 2 }), false);
    assert.deepEqual(c, { verdict: "broken", says: "broken at step 2", at: 2, exit: CHECK_EXIT.broken });
    // Every step ran with the same words, but the end wasn't proven: broken, never still works.
    assert.equal(checkOf(guide(A), guide(A, { proven: false, status: "Not proven: every step ran, but the end wasn't proven" }), false).verdict, "broken");
  });
  it("proven up to a last press: still works only up to that same press", () => {
    const stop = [A[0]!, step(2, "Press **Send invite** (not pressed)", { notPressed: true })];
    const up = guide(stop, { proven: false, verdict: "blocked", stoppedBefore: 2, status: "Proven up to step 2 on 1 December 2026: step 2 not pressed" });
    assert.deepEqual(checkOf(up, up, false), { verdict: "still works", says: "still works up to step 2", exit: 0 });
    // Now proven to the end, or stopped elsewhere: never the same guide.
    assert.equal(checkOf(up, guide(A), false).verdict, "changed");
    assert.equal(checkOf(up, guide(A.slice(0, 1), { proven: false, verdict: "fail", status: "Not proven: stopped at step 2", stoppedAt: 2 }), false).verdict, "broken");
  });
  it("a guide that was never proven is never still works", () => {
    const never = guide(A, { proven: false, verdict: "fail", status: "Not proven: stopped at step 2", stoppedAt: 2 });
    assert.equal(checkOf(never, never, false).verdict, "not proven");
    assert.equal(checkOf(never, never, false).exit, CHECK_EXIT.broken);
    assert.equal(checkOf(never, guide(A), false).verdict, "changed", "proven now: a redraft for a person to take");
  });
  it("the step diff: what was taken out and what was put in, numbered as each guide numbers it", () => {
    assert.deepEqual(stepDiff(A, [A[0]!, step(2, "Click the **View members** button")]), ["- 2. Click the **Show members** button", "+ 2. Click the **View members** button"]);
    assert.deepEqual(stepDiff(A, [A[0]!, step(2, "Click the **More** button"), step(3, A[1]!.says)]), ["+ 2. Click the **More** button"]);
    assert.deepEqual(stepDiff(A, A), []);
  });
  it("the exit for several: broken, then couldn't check, then changed, else 0", () => {
    assert.equal(checkExit([{ exit: 0 }, { exit: 4 }, { exit: 1 }]), 1);
    assert.equal(checkExit([{ exit: 4 }, { exit: 3 }]), 3);
    assert.equal(checkExit([{ exit: 0 }, { exit: 4 }]), 4);
    assert.equal(checkExit([{ exit: 0 }]), 0);
  });
});

describe("what the check hands the test run", () => {
  it("the guide's saved test, signed out, with no AI unless asked; a heal saved beside the redraft, never over the test", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-guide-check-args-"));
    dirs.push(root);
    const url = "http://localhost:9/";
    const test = savedPathFor(join(root, "tests"), "Show the members", url);
    writeSaved(test, { goal: "Show the members", url, rules: RULES, steps: [TO_TEAM] });
    const dir = join(root, "guides", "localhost-9", "show-the-members");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "guide.json"), JSON.stringify({ goal: "How to show the members", url, host: "localhost:9", verdict: "pass", proven: true, status: "Proven on 1 December 2026", checkedAt: "2026-12-01T00:00:00.000Z", test, steps: [] }));
    const got: { argv: string[]; saveTo?: string }[] = [];
    const runTest = (async (argv: string[], h: { guide?: { saveTo?: string } }) => (got.push({ argv, ...(h.guide?.saveTo ? { saveTo: h.guide.saveTo } : {}) }), 3)) as unknown as typeof import("./test-command.ts").runTestCommand;
    const code = await runGuideCheck(["check", "show-the-members", "--dir", root], { help: () => "", runTest });
    assert.equal(code, CHECK_EXIT.couldNot, "the stub couldn't run: couldn't check, never still works");
    const [{ argv, saveTo }] = got as [{ argv: string[]; saveTo?: string }];
    assert.equal(argv[0], test);
    assert.ok(argv.includes("--signed-out"));
    assert.equal(argv[argv.indexOf("--ai") + 1], "none", "no AI: an unchanged site costs nothing");
    assert.ok(saveTo !== undefined && saveTo.startsWith(dir) && saveTo !== test, String(saveTo));
    assert.equal(lastCheck(dir).verdict, "couldn't check");
    await runGuideCheck(["check", "show-the-members", "--dir", root, "--ai", "claude-code"], { help: () => "", runTest });
    assert.equal(got[1]!.argv[got[1]!.argv.indexOf("--ai") + 1], "claude-code");
  });
  it("names a guide, or --all; one that isn't there, or both, is refused", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-guide-check-none-"));
    dirs.push(root);
    assert.equal(await runGuideCheck(["check", "--dir", root], { help: () => "" }), CHECK_EXIT.usage);
    assert.equal(await runGuideCheck(["check", "nope", "--dir", root], { help: () => "" }), CHECK_EXIT.usage);
    assert.equal(await runGuideCheck(["check", "nope", "--all", "--dir", root], { help: () => "" }), CHECK_EXIT.usage);
  });
});

describe("guide check, through the real command", { concurrency: 3 }, () => {
  it("an unchanged site: still works, with no AI; its photos and Proven line refreshed, nothing else", async () => {
    const g = await written("plain", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    const photo = readFileSync(join(g.dir, g.guide.steps[1]!.image ?? "missing"));
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, 0, r.err + r.out);
    assert.deepEqual(r.out.trim().split("\n"), ["✓ How to show the members · still works"]);
    const now = readJson(join(g.dir, "guide.json"));
    assert.equal(now.proven, true);
    assert.match(now.status, /^Proven on /);
    assert.notEqual(now.checkedAt, g.guide.checkedAt, "the Proven line is from this check");
    assert.deepEqual(now.steps.map((s: GuideStep) => s.says), g.guide.steps.map((s) => s.says));
    assert.ok(existsSync(join(g.dir, now.steps[1].image)) && photo.length > 0);
    assert.equal(existsSync(join(g.dir, "draft")), false);
    assert.equal(existsSync(join(g.dir, ".check")), false);
    assert.equal(lastCheck(g.dir).verdict, "still works");
    // Again with --json: the run asked no AI ($0), a plain replay with nothing healed.
    const json = await cm(g.d, ["guide", "check", g.slug, "--json"]);
    const j = JSON.parse(json.out);
    assert.deepEqual([j.exit, j.guides[0].verdict], [0, "still works"]);
    const result = readJson(join(g.d, j.guides[0].files.report.replace(/report\.html$/, "result.json")));
    assert.equal(result.replay, true);
    assert.ok(result.steps.every((s: { healed?: unknown }) => !s.healed));
    assert.equal(result.ai ?? null, null, "no AI asked");
  });

  it("the button moved on the page, same name: still works, and its highlight moved with it", async () => {
    const g = await written("moved", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    shapes.set("moved", "moved");
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, 0, r.err + r.out);
    const now = readJson(join(g.dir, "guide.json"));
    assert.deepEqual(now.steps[1].boxes[0], { x: 420, y: 320, width: 160, height: 36 });
    assert.notDeepEqual(now.steps[1].boxes[0], g.guide.steps[1]!.boxes[0]);
  });

  it("the button renamed (found by its test id): changed, a redraft with the steps old and new, the guide untouched", async () => {
    const g = await written("renamed", "how to show the members", "Show the members", [TO_TEAM, SHOW("show")]);
    const before = readFileSync(join(g.dir, "guide.json"), "utf8");
    shapes.set("renamed", "renamed");
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, CHECK_EXIT.changed, r.err + r.out);
    assert.match(r.out, /^~ How to show the members · changed: redraft in .*draft, take it with npx contextmachines guide accept show-the-members$/m);
    assert.equal(readFileSync(join(g.dir, "guide.json"), "utf8"), before, "never overwritten by a check");
    const draft = readJson(join(g.dir, "draft", "guide.json"));
    assert.equal(draft.steps[1].says, "Click the **View members** button");
    const changes = readFileSync(join(g.dir, "draft", "changes.md"), "utf8");
    assert.match(changes, /^- 2\. Click the \*\*Show members\*\* button$/m);
    assert.match(changes, /^\+ 2\. Click the \*\*View members\*\* button$/m);
    assert.deepEqual(lastCheck(g.dir), { verdict: "changed", says: "changed", checkedAt: draft.checkedAt, draft: true });
    const json = await cm(g.d, ["guide", "check", g.slug, "--json"]);
    const j = JSON.parse(json.out);
    assert.equal(j.exit, 4);
    assert.deepEqual(j.guides[0].diff, ["- 2. Click the **Show members** button", "+ 2. Click the **View members** button"]);
  });

  it("the button removed: broken at step 2, never still works; the guide left as it is, no redraft", async () => {
    const g = await written("removed", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    const before = readFileSync(join(g.dir, "guide.json"), "utf8");
    shapes.set("removed", "removed");
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, CHECK_EXIT.broken, r.err + r.out);
    assert.match(r.out, /^× How to show the members · broken at step 2: /m);
    assert.doesNotMatch(r.out, /still works/);
    assert.equal(readFileSync(join(g.dir, "guide.json"), "utf8"), before);
    assert.equal(existsSync(join(g.dir, "draft")), false);
    assert.equal(lastCheck(g.dir).verdict, "broken");
    assert.equal(lastCheck(g.dir).says, "broken at step 2");
    // The saved test is the guide's still: a failed check writes no draft over it.
    assert.equal(readSaved(g.test).draft, undefined);
  });

  it("the flow gains a step, with no AI: broken at step 2, never still works", async () => {
    const g = await written("step-noai", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    shapes.set("step-noai", "step");
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, CHECK_EXIT.broken, r.err + r.out);
    assert.match(r.out, /broken at step 2/);
  });

  it("proven up to a last press: checked to that same press, keeps its words; the press gone, broken", async () => {
    const g = await written("stop", "how to invite a teammate", "Invite a teammate", [TO_TEAM, SEND]);
    assert.equal(g.guide.stoppedBefore, 2);
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, 0, r.err + r.out);
    assert.deepEqual(r.out.trim().split("\n"), ["✓ How to invite a teammate · still works up to step 2"]);
    const now = readJson(join(g.dir, "guide.json"));
    assert.equal(now.proven, false, "never proven in full");
    assert.equal(now.stoppedBefore, 2);
    assert.match(now.status, /^Proven up to step 2 on .+: step 2 not pressed$/);
    shapes.set("stop", "nostop");
    const gone = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(gone.code, CHECK_EXIT.broken, gone.err + gone.out);
    assert.match(gone.out, /broken at step 2/);
  });

  it("a guide that was never proven is never still works", async () => {
    const g = await written("never", "how to show the whole team", "Show the whole team", [TO_TEAM, SHOW(undefined, "12 members")], 1);
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, CHECK_EXIT.broken, r.err + r.out);
    assert.match(r.out, /· not proven/);
    assert.doesNotMatch(r.out, /still works/);
  });
});

describe("guide check with a heal, and guide accept", () => {
  it("renamed with no test id, no AI: broken; with an AI that finds it again: changed, the heal kept beside the redraft", async () => {
    const g = await written("heal", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    shapes.set("heal", "renamed");
    const root = join(g.d, "contextmachines");
    const noAi = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(noAi.code, CHECK_EXIT.broken, noAi.err + noAi.out);
    const testBefore = readFileSync(g.test, "utf8");
    const brain = healer(["View members"]);
    const code = await runGuideCheck(["check", g.slug, "--dir", root], { help: () => "", brain });
    assert.equal(code, CHECK_EXIT.changed);
    assert.ok(brain.asked > 0, "the heal asked the brain");
    assert.equal(readFileSync(g.test, "utf8"), testBefore, "the guide's saved test is untouched until accepted");
    assert.ok(existsSync(join(g.dir, "draft", "test.json")), "the healed test waits beside the redraft");
    assert.match(readFileSync(join(g.dir, "draft", "changes.md"), "utf8"), /^\+ 2\. Click the \*\*View members\*\* button$/m);

    // accept: the redraft and its test put in place, "guide updated"; then the check says still works, with no AI.
    const id = readSaved(g.test).id;
    const ok = await cm(g.d, ["guide", "accept", g.slug]);
    assert.equal(ok.code, 0, ok.err + ok.out);
    assert.match(ok.out, /^✓ guide updated · /);
    assert.equal(readJson(join(g.dir, "guide.json")).steps[1].says, "Click the **View members** button");
    assert.equal(existsSync(join(g.dir, "draft")), false);
    const saved = readSaved(g.test);
    assert.equal(saved.id, id, "the same test, healed");
    const pressed = saved.steps[1]!.actions?.[0];
    assert.equal(pressed && "target" in pressed ? pressed.target?.name : "", "View members");
    const again = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(again.code, 0, again.err + again.out);
    assert.match(again.out, /still works/);
    // No draft left: accept says so.
    const none = await cm(g.d, ["guide", "accept", g.slug]);
    assert.equal(none.code, 2);
    assert.match(none.err, /There's no draft for show-the-members: nothing to accept/);
  });

  it("the flow gains a step, with an AI that finds the way: changed, the new step in the diff", async () => {
    const g = await written("step", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    shapes.set("step", "step");
    const code = await runGuideCheck(["check", g.slug, "--dir", join(g.d, "contextmachines")], { help: () => "", brain: healer(["More", "Show members"]) });
    assert.equal(code, CHECK_EXIT.changed);
    const draft = readJson(join(g.dir, "draft", "guide.json"));
    assert.deepEqual(draft.steps.map((s: GuideStep) => s.says), ["Click the **Team** link", "Click the **More** button", "Click the **Show members** button"]);
    assert.match(readFileSync(join(g.dir, "draft", "changes.md"), "utf8"), /^\+ 2\. Click the \*\*More\*\* button$/m);
    assert.equal(readJson(join(g.dir, "guide.json")).steps.length, 2, "the guide itself untouched");
  });

  it("--all: one line per guide, the worst exit; list_guides shows each one's last check", async () => {
    const g = await written("all-a", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    // A second guide in the same project, on another prefix, then broken.
    shapes.set("all-b", "base");
    const urlB = `${origin}/all-b/`;
    const planned = ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => {
      writeSaved(h.guide!.testAt!, { goal: "Invite a teammate", url: urlB, rules: RULES, steps: [TO_TEAM, SHOW()] });
      return runTestCommand(argv, h);
    }) as typeof runTestCommand;
    assert.equal(await runGuideCommand(["how to invite a teammate", "--url", urlB, "--dir", join(g.d, "contextmachines"), "--ai", "none"], { help: () => "", runTest: planned, silent: true }), 0);
    shapes.set("all-b", "removed");
    const r = await cm(g.d, ["guide", "check", "--all"]);
    assert.equal(r.code, CHECK_EXIT.broken, r.err + r.out);
    const lines = r.out.trim().split("\n");
    assert.equal(lines.length, 2, r.out);
    assert.ok(lines.some((l) => /^✓ How to show the members · still works$/.test(l)), r.out);
    assert.ok(lines.some((l) => /^× How to invite a teammate · broken at step 2/.test(l)), r.out);
    const listed = listGuides(join(g.d, "contextmachines"));
    assert.deepEqual(listed.map((e) => e.lastCheck?.verdict).sort(), ["broken", "still works"]);
  });
});

/** A brain that plans these steps and, in each, clicks the control named for it once, then says done: no AI. */
function scripted(plan: PlannedStep[], names: string[]): TesterBrain {
  const did = new Set<number>();
  return {
    async plan() {
      return plan;
    },
    async decide(i: DecideInput): Promise<Action> {
      const name = names[i.n - 1];
      if (!name || did.has(i.n)) return { type: "done" };
      const ref = new RegExp(`\\[(e\\d+)\\] (?:button|link) "${name}"`).exec(i.snapshot)?.[1];
      if (!ref) return { type: "stuck", why: `no ${name}` };
      did.add(i.n);
      return { type: "click", ref };
    },
  };
}

describe("a guide proven up to its last press, written fresh (no saved test before it)", () => {
  it("its steps up to the press are its test, the press kept as a stop: checked to that same press; the press gone, broken", async () => {
    shapes.set("fresh", "base");
    const d = mkdtempSync(join(tmpdir(), "cm-guide-check-fresh-"));
    dirs.push(d);
    const root = join(d, "contextmachines");
    const url = `${origin}/fresh/`;
    const goal = "Invite a teammate";
    const brain = scripted([{ title: TO_TEAM.title, intent: TO_TEAM.intent, check: TO_TEAM.check }, { title: SEND.title, intent: SEND.intent, check: SEND.check }], ["Team", "Send invite"]);
    // The real test run, with the scripted brain in place of an AI.
    const runTest = ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => runTestCommand(argv, { ...h, guide: { ...h.guide!, brain } })) as typeof runTestCommand;
    const code = await runGuideCommand(["how to invite a teammate", "--url", url, "--dir", root, "--ai", "none"], { help: () => "", runTest, silent: true });
    assert.equal(code, 0);
    const dir = guideDirFor(root, url, goal);
    const g = readJson(join(dir, "guide.json")) as Guide;
    assert.equal(g.stoppedBefore, 2);
    assert.equal(g.proven, false);
    // The saved test, in the guide's own folder: its steps up to the press, the press kept as the stop, never a press.
    const test = join(dir, "test.json");
    // Named from the project folder, never by this machine's path, and found again from there.
    assert.equal(g.test, `contextmachines/guides/${basename(dirname(dir))}/${basename(dir)}/test.json`);
    assert.equal(testOf(g, root, join(d, "elsewhere")), test);
    assert.equal(existsSync(savedPathFor(join(root, "tests"), guideName(goal), url)), false, "nothing under tests/");
    const saved = readSaved(test);
    assert.equal(saved.draft, undefined);
    const stop = saved.steps[1]!.actions!.at(-1)!;
    assert.deepEqual(stop.type === "click" ? [stop.target.name, stop.stop] : [], ["Send invite", true]);

    const r = await cm(d, ["guide", "check", basename(dir)]);
    assert.equal(r.code, 0, r.err + r.out);
    assert.deepEqual(r.out.trim().split("\n"), ["✓ How to invite a teammate · still works up to step 2"]);
    // Replayed as a plain test too, the stop is never pressed: BLOCKED there, never a pass.
    const plain = await cm(d, ["test", test, "--ai", "none", "--json"]);
    assert.equal(JSON.parse(plain.out).verdict, "blocked", plain.err + plain.out);
    shapes.set("fresh", "nostop");
    const gone = await cm(d, ["guide", "check", basename(dir)]);
    assert.equal(gone.code, CHECK_EXIT.broken, gone.err + gone.out);
    assert.match(gone.out, /broken at step 2/);
  });

  it("without the writer saying the stop is the guide's last press, a stopped run saves nothing, as before", async () => {
    shapes.set("fresh-test", "base");
    const d = mkdtempSync(join(tmpdir(), "cm-guide-check-plain-"));
    dirs.push(d);
    const root = join(d, "contextmachines");
    const url = `${origin}/fresh-test/`;
    const brain = scripted([{ title: TO_TEAM.title, intent: TO_TEAM.intent, check: TO_TEAM.check }, { title: SEND.title, intent: SEND.intent, check: SEND.check }], ["Team", "Send invite"]);
    const code = await runTestCommand(["--url", url, "--out", root, "--signed-out", "--ai", "none", "--", "Invite a teammate"], { help: () => "", guide: { working: "", brain, done: async () => 0 } });
    assert.equal(code, 0);
    assert.equal(existsSync(savedPathFor(join(root, "tests"), "Invite a teammate", url)), false, "a blocked run saves no test");
  });
});

describe("a renamed field and stop found by their test ids", () => {
  it("say the names they have now: changed, never still works", async () => {
    const fill = { type: "fill" as const, target: { role: "textbox", name: "Email", nth: 0, testid: "email" }, value: "Tovi" };
    const press = { type: "click" as const, target: { role: "button", name: "Send invite", nth: 0, testid: "send" }, stop: true as const };
    const steps: SavedStep[] = [TO_TEAM, { title: "Send the invite", intent: "Fill in the email and press Send invite", check: { kind: "text_visible", text: "Invite sent" }, actions: [fill, press] }];
    const g = await written("form", "how to invite a teammate", "Invite a teammate", steps, 0, "form");
    const was = g.guide;
    assert.deepEqual(was.steps.map((s) => s.says), ["Click the **Team** link", "Fill in **Email**", "Press **Send invite** (not pressed)"]);
    assert.equal(was.stoppedBefore, 3);
    shapes.set("form", "form-renamed");
    const r = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(r.code, CHECK_EXIT.changed, r.err + r.out);
    const draft = readJson(join(g.dir, "draft", "guide.json")) as Guide;
    assert.deepEqual(draft.steps.map((s) => s.says), ["Click the **Team** link", "Fill in **Work email**", "Press **Send the invite** (not pressed)"]);
    assert.equal(draft.stoppedBefore, 3);
  });
});

const FIXTURE = join(import.meta.dirname, "fixtures", "guide");
const fixture = (): TestResult => JSON.parse(readFileSync(join(FIXTURE, "result.json"), "utf8"));
/** A painter with no browser: the photo back as it is. */
const fakePainter: Painter = { draw: async (photo) => photo, alike: async (a, b) => a.equals(b), close: async () => {} };
/** The fixture's run, its last check no longer holding. */
const failed = (): TestResult => {
  const r = fixture();
  const last = r.steps.length - 1;
  return { ...r, verdict: "fail", steps: r.steps.map((s, k) => (k === last ? { ...s, verdict: "failed", reason: "its check didn't hold" } : s)) };
};
/** The fixture's run, stopped at its first step for a sign-in it didn't have. */
const signInBlocked = (): TestResult => {
  const r = fixture();
  return { ...r, verdict: "blocked", code: "AUTH_ACCOUNT_NEEDED", steps: [{ ...r.steps[0]!, verdict: "blocked", reason: "AUTH_ACCOUNT_NEEDED: this step signs in, and no account was given", blockedGroup: "credentials" }] };
};

/** A guide written from the fixture's run, with its saved test, in a folder of its own. */
async function fixtureGuide(): Promise<{ root: string; dir: string }> {
  const root = mkdtempSync(join(tmpdir(), "cm-guide-check-stub-"));
  dirs.push(root);
  const r = fixture();
  const test = savedPathFor(join(root, "tests"), "Invite a teammate", r.url);
  writeSaved(test, { goal: r.goal, url: r.url, rules: RULES, steps: [TO_TEAM] });
  const dir = join(root, "guides", "app", "invite");
  mkdirSync(dir, { recursive: true });
  await writeGuide(r, FIXTURE, dir, { painter: fakePainter, test });
  return { root, dir };
}

/** A run that hands back these in turn: a run's result (written as the guide again), or why it couldn't run. */
function runs(results: (TestResult | { couldNot: string })[]): typeof runTestCommand {
  return (async (argv: string[], h: Parameters<typeof runTestCommand>[1]) => {
    const next = results.shift();
    if (!next) return 3;
    if ("couldNot" in next) {
      h.guide!.couldNot?.(next.couldNot);
      return 3;
    }
    return h.guide!.done({ result: next, runDir: FIXTURE, savedPath: argv[0]!, files: {} });
  }) as typeof runTestCommand;
}
const check = (root: string, results: Parameters<typeof runs>[0]) => runGuideCheck(["check", "invite", "--dir", root], { help: () => "", painter: fakePainter, runTest: runs(results) });

describe("what a check's run says decides it", () => {
  it("planned again from its goal (a stale saved test): changed, a redraft for a person, never still works", async () => {
    const { root, dir } = await fixtureGuide();
    assert.equal(await check(root, [fixture()]), CHECK_EXIT.works, "the same run: still works");
    assert.equal(await check(root, [{ ...fixture(), replanned: "The saved test was planned again" }]), CHECK_EXIT.changed);
    assert.equal(lastCheck(dir).verdict, "changed");
    assert.ok(existsSync(join(dir, "draft", "guide.json")));
  });

  it("a check with no redraft takes away an older one: accept never takes a stale draft", async () => {
    const { root, dir } = await fixtureGuide();
    const replanned = () => ({ ...fixture(), replanned: "The saved test was planned again" });
    for (const [then, verdict] of [[failed(), "broken"], [{ couldNot: "no browser" }, "couldn't check"], [fixture(), "still works"]] as const) {
      assert.equal(await check(root, [replanned()]), CHECK_EXIT.changed);
      assert.equal(lastCheck(dir).draft, true);
      await check(root, [then]);
      assert.equal(lastCheck(dir).verdict, verdict);
      assert.equal(existsSync(join(dir, "draft")), false, `${verdict}: no draft left`);
      assert.equal(lastCheck(dir).draft, undefined, "check.json says no draft waits");
      assert.equal(await runGuideCheck(["accept", "invite", "--dir", root], { help: () => "" }), CHECK_EXIT.usage, "accept: nothing to take");
    }
  });

  it("couldn't check says the run's own reason: a sign-in it didn't have, never \"no browser\"", async () => {
    const { root } = await fixtureGuide();
    const said = await jsonOf(root, [{ couldNot: "Couldn't run the test: AUTH_ACCOUNT_NEEDED: there's no saved session for app.example.test" }]);
    assert.deepEqual([said.exit, said.guides[0].verdict], [CHECK_EXIT.couldNot, "couldn't check"]);
    assert.equal(said.guides[0].why, "it couldn't run: AUTH_ACCOUNT_NEEDED: there's no saved session for app.example.test");
    // A run that stopped at a sign-in it didn't have: couldn't check with that reason, never "broken".
    const blocked = await jsonOf(root, [signInBlocked()]);
    assert.deepEqual([blocked.exit, blocked.guides[0].verdict], [CHECK_EXIT.couldNot, "couldn't check"]);
    assert.match(blocked.guides[0].why, /AUTH_ACCOUNT_NEEDED: this step signs in/);
    // With nothing said, the words as before.
    assert.equal((await jsonOf(root, [])).guides[0].why, "it couldn't run: no browser, or the site didn't load");
  });

  it("through the real command: a saved test signed in as an account that isn't there says so", async () => {
    const g = await written("as", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    const saved = readSaved(g.test);
    writeSaved(g.test, { ...saved, as: "admin" });
    const r = await cm(g.d, ["guide", "check", g.slug, "--json"]);
    assert.equal(r.code, CHECK_EXIT.couldNot, r.err + r.out);
    const why = JSON.parse(r.out).guides[0].why as string;
    assert.match(why, /admin/, why);
    assert.doesNotMatch(why, /no browser/);
  });
});

/** guide check --json, in this process with a stub run: what it printed on stdout. */
async function jsonOf(root: string, results: Parameters<typeof runs>[0]) {
  const write = process.stdout.write.bind(process.stdout);
  let out = "";
  process.stdout.write = ((chunk: string | Uint8Array) => ((out += String(chunk)), true)) as typeof process.stdout.write;
  try {
    await runGuideCheck(["check", "invite", "--dir", root, "--json"], { help: () => "", painter: fakePainter, runTest: runs(results) });
  } finally {
    process.stdout.write = write;
  }
  return JSON.parse(out);
}

describe("guide check --url: on another address (a deploy), each guide's path kept", () => {
  it("replays there, not where it was written; the guide keeps its own address", async () => {
    const g = await written("url", "how to show the members", "Show the members", [TO_TEAM, SHOW("show")]);
    deployShapes.set("url", "base");
    const r = await cm(g.d, ["guide", "check", g.slug, "--url", deployOrigin, "--json"]);
    assert.equal(r.code, 0, r.err + r.out);
    const j = JSON.parse(r.out);
    assert.equal(j.guides[0].verdict, "still works");
    const result = readJson(join(g.d, j.guides[0].files.report.replace(/report\.html$/, "result.json")));
    assert.equal(result.url, `${deployOrigin}/url/`, "the deploy, with the guide's path");
    const now = readJson(join(g.dir, "guide.json")) as Guide;
    assert.equal(now.url, g.guide.url, "the guide's own address");
    assert.ok(now.steps.every((s) => s.url.startsWith(new URL(origin).host)), JSON.stringify(now.steps.map((s) => s.url)));
    // The deploy renamed the button: changed there, while the site it was written on is as it was.
    deployShapes.set("url", "renamed");
    const there = await cm(g.d, ["guide", "check", g.slug, "--url", deployOrigin]);
    assert.equal(there.code, CHECK_EXIT.changed, there.err + there.out);
    deployShapes.set("url", "removed");
    const broken = await cm(g.d, ["guide", "check", g.slug, "--url", deployOrigin]);
    assert.equal(broken.code, CHECK_EXIT.broken, broken.err + broken.out);
    assert.equal(readFileSync(g.test, "utf8").includes(deployOrigin), false, "nothing saved for the deploy's address");
    const home = await cm(g.d, ["guide", "check", g.slug]);
    assert.equal(home.code, 0, home.err + home.out);
    assert.equal((await cm(g.d, ["guide", "check", g.slug, "--url", "not an address"])).code, CHECK_EXIT.usage);
  });

  it("a run elsewhere reads as one on the guide's own address", () => {
    const r = fixture();
    const away = { ...r, url: "https://preview.example.test/home", steps: r.steps.map((s) => ({ ...s, actions: s.actions.map((a) => (a.record ? { ...a, record: { ...a.record, url: a.record.url.replace("https://app.example.test", "https://preview.example.test") } } : a)) })) };
    const back = backHome(away, r.url);
    assert.equal(new URL(back.url).origin, new URL(r.url).origin);
    assert.deepEqual(back.steps.flatMap((s) => s.actions.map((a) => a.record?.url)), r.steps.flatMap((s) => s.actions.map((a) => a.record?.url)));
  });
});

/** The guides workflow people copy: its "Gather the redrafts" step's script, as the job runs it. */
const WORKFLOW = join(import.meta.dirname, "..", "examples", "github-action", "contextmachines-guides.yml");
const gatherScript = () => {
  const block = /- name: Gather the redrafts\n(?: {8}.*\n)*? {8}run: \|\n((?: {10}.*\n)+)/.exec(readFileSync(WORKFLOW, "utf8"))?.[1];
  assert.ok(block, "the workflow gathers the redrafts");
  return block.replace(/^ {10}/gm, "");
};
/** Every file under a folder, by its path from there with "/" between names. */
const filesUnder = (top: string, at = ""): string[] => readdirSync(join(top, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(top, at ? `${at}/${e.name}` : e.name) : [at ? `${at}/${e.name}` : e.name]));

describe("a changed guide from CI: the redrafts artifact downloaded into contextmachines/guides", () => {
  it("holds only each changed guide's draft/, laid out as under guides/; downloaded where the guides are committed, never over a file; accept takes it", async () => {
    const g = await written("ci", "how to show the members", "Show the members", [TO_TEAM, SHOW("show")]);
    shapes.set("ci", "renamed");
    // The CI job: a fresh checkout with the committed guides (each with its own test).
    const job = mkdtempSync(join(tmpdir(), "cm-guide-check-ci-"));
    dirs.push(job);
    cpSync(join(g.d, "contextmachines", "guides"), join(job, "contextmachines", "guides"), { recursive: true });
    const r = await cm(job, ["guide", "check", "--all"]);
    assert.equal(r.code, CHECK_EXIT.changed, r.err + r.out);
    // The workflow's own gather step, run where the job runs it; upload-artifact uploads what is inside its folder.
    const temp = mkdtempSync(join(tmpdir(), "cm-guide-check-runner-"));
    dirs.push(temp);
    const ran = spawnSync("bash", ["-e", "-c", gatherScript()], { cwd: job, env: { ...process.env, RUNNER_TEMP: temp }, encoding: "utf8" });
    assert.equal(ran.status, 0, ran.stderr);
    const artifact = join(temp, "guide-redrafts");
    const files = filesUnder(artifact);
    assert.ok(files.length > 0 && files.every((f) => /^[^/]+\/show-the-members\/draft\//.test(f)), files.join(", "));
    assert.ok(files.some((f) => f.endsWith("/draft/changes.md")) && files.some((f) => f.endsWith("/draft/guide.json")), files.join(", "));
    // `gh run download … --dir contextmachines/guides` never writes over a file: a copy that fails on one.
    for (const f of files) {
      mkdirSync(dirname(join(g.d, "contextmachines", "guides", f)), { recursive: true });
      copyFileSync(join(artifact, f), join(g.d, "contextmachines", "guides", f), constants.COPYFILE_EXCL);
    }
    assert.ok(existsSync(join(g.dir, "draft", "guide.json")));
    const ok = await cm(g.d, ["guide", "accept", g.slug]);
    assert.equal(ok.code, 0, ok.err + ok.out);
    assert.equal(readJson(join(g.dir, "guide.json")).steps[1].says, "Click the **View members** button");
    // A check with nothing changed gathers nothing: no artifact is uploaded.
    const none = mkdtempSync(join(tmpdir(), "cm-guide-check-runner-"));
    dirs.push(none);
    rmSync(join(job, "contextmachines", "guides", basename(dirname(g.dir)), g.slug, "draft"), { recursive: true, force: true });
    assert.equal(spawnSync("bash", ["-e", "-c", gatherScript()], { cwd: job, env: { ...process.env, RUNNER_TEMP: none } }).status, 0);
    assert.deepEqual(filesUnder(join(none, "guide-redrafts")), []);
  });
});

describe("a guide's saved test is its own, in its folder", () => {
  it("a person's own test of the same goal is byte for byte as it was after a guide run; a suite run never runs the guide's test", async () => {
    shapes.set("own", "base");
    const d = mkdtempSync(join(tmpdir(), "cm-guide-check-own-"));
    dirs.push(d);
    const root = join(d, "contextmachines");
    const url = `${origin}/own/`;
    const goal = "Invite a teammate";
    // The person's own full test of this goal, at the name a guide's test once took (savedPathFor of guideName).
    const mine = savedPathFor(join(root, "tests"), guideName(goal), url);
    writeSaved(mine, { goal, url, rules: RULES, steps: [TO_TEAM, SHOW()] });
    const before = readFileSync(mine);
    const brain = scripted([{ title: TO_TEAM.title, intent: TO_TEAM.intent, check: TO_TEAM.check }, { title: SEND.title, intent: SEND.intent, check: SEND.check }], ["Team", "Send invite"]);
    const runTest = ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => runTestCommand(argv, { ...h, guide: { ...h.guide!, brain } })) as typeof runTestCommand;
    assert.equal(await runGuideCommand(["how to invite a teammate", "--url", url, "--dir", root, "--ai", "none"], { help: () => "", runTest, silent: true }), 0);
    assert.deepEqual(readFileSync(mine), before, "the person's test untouched");
    const dir = guideDirFor(root, url, goal);
    const stop = readSaved(join(dir, "test.json")).steps.at(-1)!.actions!.at(-1)!;
    assert.equal(stop.type === "click" && stop.stop, true, "the guide's stop test is in its own folder");
    // A suite run (test with no goal): the person's test runs, the guide's never does.
    const suite = await cm(d, ["test", "--ai", "none", "--json"]);
    const ran = (JSON.parse(suite.out) as { tests: { file: string }[] }).tests.map((t) => t.file);
    assert.equal(ran.length, 1, suite.err + suite.out);
    assert.ok(ran[0]!.endsWith(`tests/${basename(dirname(mine))}/${basename(mine)}`), String(ran[0]));
  });
});

describe("a check that ends at a wall, or can't finish", () => {
  it("a bot check in front of the checked address: couldn't check with the run's reason, never broken or still works", async () => {
    const g = await written("wall", "how to show the members", "Show the members", [TO_TEAM, SHOW()]);
    shapes.set("wall", "wall");
    const r = await cm(g.d, ["guide", "check", g.slug, "--json"]);
    assert.equal(r.code, CHECK_EXIT.couldNot, r.err + r.out);
    const j = JSON.parse(r.out).guides[0];
    assert.equal(j.verdict, "couldn't check");
    assert.match(j.why, /bot check|Cloudflare/i, j.why);
    assert.equal(lastCheck(g.dir).verdict, "couldn't check");
  });

  it("a block page, a deploy's protection or a sign-in in the way: stoppedOutside says why; a guide's own stop is none of them", () => {
    const r = fixture();
    const blocked = (more: Partial<TestResult["steps"][number]>, top: Partial<TestResult> = {}): TestResult => ({ ...r, verdict: "blocked", ...top, steps: [{ ...r.steps[0]!, verdict: "blocked", reason: "x", ...more }] });
    assert.match(stoppedOutside(blocked({ reason: "app.example.test refused the test browser at its first page (it answered 403 Forbidden) and showed only a block page", blockedGroup: "bot_wall" }, { botWall: "a 403 block page" }))!, /block page/);
    assert.match(stoppedOutside(blocked({ reason: "VERCEL_BYPASS_REQUIRED: the deployment is protected" }, { code: "VERCEL_BYPASS_REQUIRED" as TestResult["code"] }))!, /VERCEL_BYPASS_REQUIRED/);
    assert.match(stoppedOutside(blocked({ reason: "ACCESS_TOKEN_REQUIRED: a bot check" }, { code: "ACCESS_TOKEN_REQUIRED" as TestResult["code"] }))!, /ACCESS_TOKEN_REQUIRED/);
    assert.equal(stoppedOutside(blocked({ reason: "it wasn't pressed: it is the press a guide stopped before, which is never made", blockedGroup: "safety_gate" })), undefined);
    assert.equal(stoppedOutside(fixture()), undefined);
  });

  it("through a run that ends at a block page: couldn't check, never broken", async () => {
    const { root, dir } = await fixtureGuide();
    const r = fixture();
    const walled: TestResult = { ...r, verdict: "blocked", botWall: "a 403 block page", steps: [{ ...r.steps[0]!, verdict: "blocked", reason: "app.example.test refused the test browser at its first page (it answered 403 Forbidden) and showed only a block page", blockedGroup: "bot_wall" }] };
    const said = await jsonOf(root, [walled]);
    assert.deepEqual([said.exit, said.guides[0].verdict], [CHECK_EXIT.couldNot, "couldn't check"]);
    assert.match(said.guides[0].why, /block page/);
    assert.equal(lastCheck(dir).verdict, "couldn't check");
  });

  it("a check that throws: the older redraft is taken away, and check.json says it couldn't finish", async () => {
    const { root, dir } = await fixtureGuide();
    assert.equal(await check(root, [{ ...fixture(), replanned: "The saved test was planned again" }]), CHECK_EXIT.changed);
    assert.equal(lastCheck(dir).draft, true);
    const throws = (async () => {
      throw new Error("the disk is full");
    }) as unknown as typeof runTestCommand;
    assert.equal(await runGuideCheck(["check", "invite", "--dir", root], { help: () => "", painter: fakePainter, runTest: throws }), CHECK_EXIT.couldNot);
    assert.equal(existsSync(join(dir, "draft")), false, "no stale redraft for accept to take");
    const last = lastCheck(dir);
    assert.deepEqual([last.verdict, last.draft], ["couldn't check", undefined]);
    assert.equal(await runGuideCheck(["accept", "invite", "--dir", root], { help: () => "" }), CHECK_EXIT.usage);
  });
});

describe("a stop test is never healed or planned again", () => {
  /** A guide proven up to its last press, written fresh with a scripted brain: its stop test in its folder. */
  async function stopGuide(prefix: string): Promise<{ d: string; root: string; url: string; dir: string; test: string }> {
    shapes.set(prefix, "base");
    const d = mkdtempSync(join(tmpdir(), "cm-guide-check-stop-"));
    dirs.push(d);
    const root = join(d, "contextmachines");
    const url = `${origin}/${prefix}/`;
    const brain = scripted([{ title: TO_TEAM.title, intent: TO_TEAM.intent, check: TO_TEAM.check }, { title: SEND.title, intent: SEND.intent, check: SEND.check }], ["Team", "Send invite"]);
    const runTest = ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => runTestCommand(argv, { ...h, guide: { ...h.guide!, brain } })) as typeof runTestCommand;
    assert.equal(await runGuideCommand(["how to invite a teammate", "--url", url, "--dir", root, "--ai", "none"], { help: () => "", runTest, silent: true }), 0);
    const dir = guideDirFor(root, url, "Invite a teammate");
    return { d, root, url, dir, test: join(dir, "test.json") };
  }
  /** A brain that would press whatever it is asked to find: it must never be asked. */
  const presser = (): TesterBrain & { asked: number } => {
    const b = {
      asked: 0,
      async plan(): Promise<PlannedStep[]> {
        b.asked++;
        return [{ title: SEND.title, intent: SEND.intent, check: SEND.check }];
      },
      async decide(i: DecideInput): Promise<Action> {
        b.asked++;
        const ref = /\[(e\d+)\] button "[^"]*invite[^"]*"/i.exec(i.snapshot)?.[1];
        return ref ? { type: "click", ref } : { type: "done" };
      },
    };
    return b;
  };

  it("a plain test run, the stop's button renamed (no test id), with an AI there: BLOCKED, the AI never asked, nothing pressed", async () => {
    const g = await stopGuide("stop-renamed");
    shapes.set("stop-renamed", "stop-renamed");
    const brain = presser();
    const { result } = await runTest({ goal: "Invite a teammate", url: g.url, dir: mkdtempSync(join(tmpdir(), "cm-stop-run-")), saved: readSaved(g.test), brain, localShop: true, noMedia: true });
    assert.equal(brain.asked, 0, "no heal, no plan");
    assert.equal(result.verdict, "blocked");
    assert.match(result.steps.at(-1)!.reason ?? "", new RegExp(STOP_GONE));
    assert.ok(!result.steps.some((s) => s.healed));
    assert.equal(sent.get("stop-renamed") ?? 0, 0, "never pressed");
  });

  it("the site's notes changed since it was saved: it isn't planned again", async () => {
    const g = await stopGuide("stop-notes");
    const saved = readSaved(g.test);
    assert.equal(holdsStop(saved), true);
    assert.equal(replanOf(saved, { ai: true, notes: "f".repeat(64) }).why, NOTES_CHANGED, "a test with no stop would be planned again");
    const brain = presser();
    const { result } = await runTest({ goal: "Invite a teammate", url: g.url, dir: mkdtempSync(join(tmpdir(), "cm-stop-run-")), saved, brain, siteNotes: "An invite needs a role.", localShop: true, noMedia: true });
    assert.equal(brain.asked, 0, "never planned again");
    assert.equal(result.replanned, undefined);
    assert.equal(sent.get("stop-notes") ?? 0, 0, "never pressed");
  });

  it("guide check --ai, the stop gone: broken or couldn't check, never pressed, the AI never asked", async () => {
    const g = await stopGuide("stop-ai");
    shapes.set("stop-ai", "stop-renamed");
    const brain = presser();
    const code = await runGuideCheck(["check", basename(g.dir), "--dir", g.root, "--ai", "claude-code"], { help: () => "", brain });
    assert.ok(code === CHECK_EXIT.broken || code === CHECK_EXIT.couldNot, String(code));
    assert.equal(brain.asked, 0);
    assert.equal(sent.get("stop-ai") ?? 0, 0, "never pressed");
    assert.ok(["broken", "couldn't check"].includes(lastCheck(g.dir).verdict), lastCheck(g.dir).verdict);
    assert.equal(existsSync(join(g.dir, "draft")), false);
  });

  it("test's own reading of it, stale under today's rules, with an AI: never planned again, as runTest decides (no \"planned again\", no goal card read by AI)", () => {
    const stop = { type: "click" as const, target: { role: "button", name: "Send invite", nth: 0 }, stop: true as const };
    const stale: SavedTest = { goal: "Invite a teammate", url: "http://127.0.0.1:9/", rules: RULES, planRules: 0, steps: [TO_TEAM, { ...SEND, intent: "Type tovi@example.test into Email and press Send invite", actions: [stop] }] } as SavedTest;
    assert.equal(holdsStop(stale), true);
    assert.ok(replanOf(stale, { ai: true }).why, "stale: a test with no stop would be planned again");
    const re = replanHere(stale, true);
    assert.equal(re.why, undefined);
    assert.equal(re.stale.any, true, "still said to be stale");
    const { stop: _s, ...press } = stop;
    assert.ok(replanHere({ ...stale, steps: [TO_TEAM, { ...stale.steps[1]!, actions: [press] }] }, true).why, "the same test with no stop is planned again");
    assert.equal(replanHere({ ...stale, steps: [TO_TEAM, { ...stale.steps[1]!, actions: [press] }] }, false).why, undefined, "never with no AI");
  });
});

describe("a guide written again always plans its route fresh", () => {
  /** A guide proven up to its last press, written with a scripted brain on the site as it is: its folder and files. */
  async function stopGuide(prefix: string): Promise<{ root: string; url: string; dir: string }> {
    shapes.set(prefix, "base");
    const d = mkdtempSync(join(tmpdir(), "cm-guide-rewrite-"));
    dirs.push(d);
    const root = join(d, "contextmachines");
    const url = `${origin}/${prefix}/`;
    assert.equal(await write(root, url, ["Team", "Send invite"]).then((r) => r.code), 0);
    return { root, url, dir: guideDirFor(root, url, "Invite a teammate") };
  }
  /** `guide "how to invite a teammate"`, its route planned by a scripted brain clicking these names: what it wrote, and how often it planned. */
  async function write(root: string, url: string, names: string[]): Promise<{ code: number; done?: GuideDone; plans: number }> {
    const plan = [{ title: TO_TEAM.title, intent: TO_TEAM.intent, check: TO_TEAM.check }, { title: SEND.title, intent: SEND.intent, check: SEND.check }];
    const brain = scripted(plan, names);
    const counted = { plans: 0 };
    const planning: TesterBrain = { ...brain, plan: async (...a: Parameters<TesterBrain["plan"]>) => (counted.plans++, brain.plan(...a)) };
    const runTest = ((argv: string[], h: Parameters<typeof runTestCommand>[1]) => runTestCommand(argv, { ...h, guide: { ...h.guide!, brain: planning } })) as typeof runTestCommand;
    const got: { done?: GuideDone } = {};
    const code = await runGuideCommand(["how to invite a teammate", "--url", url, "--dir", root, "--ai", "none"], { help: () => "", runTest, silent: true, report: (x) => (got.done = x) });
    return { code, ...(got.done ? { done: got.done } : {}), plans: counted.plans };
  }

  it("a stop guide whose earlier link was renamed: written again, it is planned fresh (never its stop test replayed) and proven up to its last press again", async () => {
    const g = await stopGuide("rewrite");
    shapes.set("rewrite", "link-renamed");
    // Checked, it can't get there: its stop test is never healed (run.ts holdsStop).
    const check = await runGuideCheck(["check", basename(g.dir), "--dir", g.root], { help: () => "" });
    assert.notEqual(check, CHECK_EXIT.works);
    const r = await write(g.root, g.url, ["People", "Send invite"]);
    assert.equal(r.code, 0);
    assert.equal(r.plans, 1, "planned from its goal, once");
    const now = readJson(join(g.dir, "guide.json")) as Guide;
    assert.equal(now.stoppedBefore, 2);
    assert.deepEqual(now.steps.map((s) => s.says), ["Click the **People** link", "Press **Send invite** (not pressed)"]);
    const saved = readSaved(join(g.dir, "test.json"));
    const first = saved.steps[0]!.actions![0]!;
    assert.deepEqual(first.type === "click" ? first.target.name : "", "People", "its test is the new route");
    assert.equal(holdsStop(saved), true);
    assert.equal(existsSync(join(g.dir, "draft")), false);
    assert.equal(existsSync(join(g.dir, ".write")), false, "no stage left behind");
    assert.equal(sent.get("rewrite") ?? 0, 0, "never pressed");
    const again = await runGuideCheck(["check", basename(g.dir), "--dir", g.root], { help: () => "" });
    assert.equal(again, CHECK_EXIT.works);
    assert.equal(lastCheck(g.dir).says, "still works up to step 2");
  });

  it("a fresh try that isn't proven keeps the proven guide and its test as they were, and leaves the try in draft/", async () => {
    const g = await stopGuide("rewrite-fails");
    const files = ["guide.json", "guide.md", "guide.html", "test.json"];
    const before = files.map((f) => readFileSync(join(g.dir, f), "utf8"));
    shapes.set("rewrite-fails", "link-renamed");
    // Planned fresh, but the brain still looks for "Team": stuck at step 1, not proven.
    const r = await write(g.root, g.url, ["Team", "Send invite"]);
    assert.notEqual(r.code, 0);
    assert.equal(r.plans, 1);
    assert.deepEqual(files.map((f) => readFileSync(join(g.dir, f), "utf8")), before, "the proven guide and its test, untouched");
    const draft = readJson(join(g.dir, "draft", "guide.json")) as Guide;
    assert.equal(draft.proven, false);
    assert.equal(draft.stoppedBefore, undefined);
    assert.ok(existsSync(join(g.dir, "draft", "changes.md")));
    assert.equal(r.done?.draft, join(g.dir, "draft"));
    const lines = guideLines(r.done!, { c: colors(false), shown: (p) => p, again: "again" });
    assert.ok(lines[0]!.startsWith("× not proven"), lines.join("\n"));
    assert.equal(lines.filter((l) => /^ {2}Kept {3}the proven guide as it was; npx contextmachines guide accept invite-a-teammate takes this draft instead$/.test(l)).length, 1, lines.join("\n"));
    assert.ok(lines.some((l) => l.startsWith(`  Draft  ${join(g.dir, "draft", "guide.html")}`)), lines.join("\n"));
    assert.equal(sent.get("rewrite-fails") ?? 0, 0, "never pressed");
    // Taken anyway, it is the guide, and never said to still work.
    assert.equal(await runGuideCheck(["accept", basename(g.dir), "--dir", g.root], { help: () => "" }), CHECK_EXIT.works);
    assert.equal((readJson(join(g.dir, "guide.json")) as Guide).proven, false);
    assert.deepEqual([lastCheck(g.dir).verdict, lastCheck(g.dir).says], ["not proven", "not proven"]);
  });
});
