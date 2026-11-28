// The app, end to end, through the real `contextmachines ui` command against the bench's fixture site
// (cli/bench/site.ts). No network, no real AI:
//   1. runUiCommand (what `ui` runs) with a scripted AI: start screen -> project -> describe a test ->
//      step cards -> save -> run -> live -> result -> runs history -> a failing test -> issues.
//   2. The real CLI as a child process, `contextmachines ui --no-open --ai none`, in the same folder:
//      the saved test replays with no AI, and the history shows it.
// Light, dark and phone screenshots go to $APP_SHOTS (default: a temp folder).
//   node --test cli/app/app.test.ts
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import type { PlannedStep } from "../../packages/scanner/src/tester/types.ts";
import type { Ai } from "../ai.ts";
import { startFixtureSite, type FixtureSite } from "../bench/site.ts";
import { colors } from "../term.ts";
import { ACT_SYSTEM, PLAN_SYSTEM } from "../test-command.ts";
import { runUiCommand, startUi } from "../ui-server.ts";
import { createApp, exploreResult, macNotify, type AppHost } from "./wire.ts";
import type { ExploreRun } from "../../packages/scanner/src/tester/explore.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CLI = join(HERE, "..", "contextmachines.ts");
const SHOTS = process.env.APP_SHOTS || join(tmpdir(), "cm-app-shots");

type Move = { click: string; role?: string } | "done";
const PASSES = "Open the about page and see About us";
const FAILS = "Open the docs and see the API reference";
const PLANS: Record<string, { steps: PlannedStep[]; moves: Record<number, Move[]> }> = {
  [PASSES]: { steps: [{ title: "Open About", intent: "Click About in the header", check: { kind: "title_contains", text: "About — Fixture Florist" } }], moves: { 1: [{ click: "About", role: "link" }] } },
  [FAILS]: { steps: [{ title: "Open Docs", intent: "Click Docs", check: { kind: "text_visible", text: "API reference" } }], moves: { 1: [{ click: "Docs", role: "link" }] } },
};

/** A scripted AI for the planner and the actor, counting its asks. */
function scriptedAi(asks: { plan: number; act: number }): Ai {
  const left = new Map(Object.entries(PLANS).map(([goal, p]) => [goal, Object.fromEntries(Object.entries(p.moves).map(([n, m]) => [n, [...m]]))]));
  const refOf = (snapshot: string, name: string, role = "\\w+") => new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot)?.[1] ?? "e9999";
  return {
    via: "a scripted AI",
    async ask(system: string, question: string) {
      const goal = /^Goal(?: of the whole test)?: (.*)$/m.exec(question)?.[1] ?? "";
      if (system === PLAN_SYSTEM) {
        asks.plan++;
        return { text: JSON.stringify({ steps: PLANS[goal]?.steps.map((s) => ({ ...s, check: { text: "", role: "", name: "", ...s.check } })) ?? [] }) };
      }
      if (system === ACT_SYSTEM) {
        asks.act++;
        const n = Number(/^Step (\d+) of/m.exec(question)?.[1]);
        const move = left.get(goal)?.[n]?.shift() ?? "done";
        const snapshot = question.slice(question.indexOf("<page_snapshot"));
        const base = { ref: "", value: "", key: "", direction: "", url: "", ms: 0, why: "" };
        return { text: JSON.stringify({ ...base, ...(move === "done" ? { action: "done" } : { action: "click", ref: refOf(snapshot, move.click, move.role) }) }) };
      }
      throw new Error(`unexpected ask: ${system.slice(0, 40)}`);
    },
  } as unknown as Ai;
}

/** What the command prints, so the test reads the address with its token as a person would. */
function sink() {
  let text = "";
  const out = { write: (s: string) => ((text += s), true), isTTY: false, columns: 100 } as unknown as NodeJS.WriteStream;
  return { out, text: () => text };
}
const addressIn = (text: string) => /(http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]{64})/.exec(text)?.[1];

async function waitFor<T>(f: () => T | undefined | Promise<T | undefined>, ms = 60_000, what = "a condition"): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

let browser: Browser;
let site: FixtureSite;
// The real path (macOS tmp is a link): the CLI child reads its folder as process.cwd(), which is real.
const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-app-")));
const projectDir = join(root, "shop");
mkdirSync(projectDir, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

/** Light, dark and phone pictures of the screen the page is on. */
async function shots(page: Page, name: string) {
  const size = page.viewportSize()!;
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: join(SHOTS, `${name}-light.png`), fullPage: true });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: join(SHOTS, `${name}-dark.png`), fullPage: true });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(wide, false, `${name}: no sideways scroll at 390 px`);
  await page.screenshot({ path: join(SHOTS, `${name}-phone.png`), fullPage: true });
  await page.setViewportSize(size);
}

before(async () => {
  browser = await chromium.launch();
  site = await startFixtureSite();
});
after(async () => {
  await browser?.close();
  await site?.close();
  rmSync(root, { recursive: true, force: true });
});

describe("contextmachines ui: the app, end to end", () => {
  let projectId = "";

  it("start screen -> project -> describe -> step cards -> run -> result -> history -> issues, with a scripted AI", async () => {
    const asks = { plan: 0, act: 0 };
    const signals = new EventEmitter();
    const printed = sink();
    const notified: string[][] = [];
    const ended = runUiCommand({
      outDir: join(projectDir, "contextmachines"), testsDir: join(projectDir, "contextmachines", "tests"), projectDir,
      ai: scriptedAi(asks), vars: {}, mask: (s) => s, allowHosts: [], headed: false, maxActions: 25, checkWaitMs: 1500,
      open: false, out: printed.out, c: colors(false), signals,
      app: { notify: (title, body) => notified.push([title, body]) },
    });
    const url = await waitFor(() => addressIn(printed.text()), 20_000, "the printed address");
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
    try {
      // The start screen, with the truthful checklist.
      await page.goto(url + "#/");
      await page.getByText("What do you want to test?").first().waitFor();
      await page.getByText("Using a scripted AI").waitFor();
      await shots(page, "start");
      const siteUrl = site.url; // http://localhost:<port>/
      await page.fill("#s1-url", siteUrl);
      await page.locator('[data-choice="describe"]').click();
      await page.getByPlaceholder("A new visitor can search").fill(PASSES);
      await page.locator('form button[type="submit"]').click();
      // The editor, with the sentence carried over from the start screen.
      await page.waitForFunction(() => /^#\/p\/prj_[^/]+\/tests\/new/.test(location.hash));
      projectId = (await page.evaluate(() => location.hash)).split("/")[2]!;
      assert.equal(await page.locator('[data-key="goal"]').inputValue(), PASSES, "the first screen's sentence is in the box");
      // "Describe a test" presses Generate itself: the sentence from the start screen is planned with no second click.
      await page.locator('[data-key^="title-"]').first().waitFor();
      assert.equal(asks.plan, 1, "Generate made exactly one plan ask");
      assert.equal(await page.locator('[data-key^="title-"]').first().inputValue(), "Open About");
      await shots(page, "step-cards");
      await page.locator('[data-key="save"]').click();
      // The test page, then Run.
      await page.waitForFunction(() => /\/tests\/tst_/.test(location.hash));
      await page.getByRole("button", { name: "Run", exact: true }).click();
      // Live, then the end of the run.
      await page.waitForFunction(() => /\/live$/.test(location.hash));
      const full = page.getByRole("link", { name: "See full result" });
      await full.waitFor({ timeout: 90_000 });
      assert.equal(asks.plan, 1, "Generate then Run: still one plan ask (the plan is the cards)");
      await shots(page, "live-done");
      // The stored result.
      await full.click();
      await page.waitForFunction(() => /\/runs\/run_[0-9a-f]{12}/.test(location.hash));
      const verdict = page.locator('[data-role="verdict"]').first();
      await verdict.waitFor();
      assert.match((await verdict.textContent()) ?? "", /PASS/);
      await shots(page, "result-pass");
      // The run's video is served by its app run id.
      const runId = (await page.evaluate(() => location.hash)).split("/")[4]!.split("?")[0]!;
      const video = await page.evaluate(async (id) => (await fetch(`/files/${new URLSearchParams(location.search).get("t")}/${id}/run.webm`, { method: "HEAD" })).status, runId);
      assert.equal(video, 200, "the result's video is served by app run id");
      // History.
      await page.goto(url + `#/p/${projectId}/runs`);
      await page.locator("li[data-run]").first().waitFor();
      assert.equal(await page.locator("li[data-run]").count(), 1);
      await shots(page, "runs");
      // A second test that fails: its failed check files an issue (measured, not judged).
      await page.goto(url + `#/p/${projectId}/tests/new?mode=describe&goal=${encodeURIComponent(FAILS)}`);
      await page.locator('[data-key="generate"]').click();
      await page.locator('[data-key^="title-"]').first().waitFor();
      await page.locator('[data-key="run"]').click();
      await page.waitForFunction(() => /\/live$/.test(location.hash));
      await page.getByRole("link", { name: "See full result" }).waitFor({ timeout: 90_000 });
      await waitFor(() => notified.length > 0 || undefined, 10_000, "the failure notification");
      assert.match(notified[0]![1]!, /Open the docs/, "one notification, for the failed run");
      // Issues.
      await page.goto(url + `#/p/${projectId}/issues`);
      const row = page.locator("a.rn-irow").first();
      await row.waitFor({ timeout: 20_000 });
      assert.match((await row.textContent()) ?? "", /API reference|Open Docs|failed/i);
      await shots(page, "issues");
      await row.click();
      await page.locator('[data-role="prompt"], [data-role="copy"]').first().waitFor();
      await shots(page, "issue");
      // The tests list and the settings.
      await page.goto(url + `#/p/${projectId}/tests`);
      await page.locator("li[data-test]").first().waitFor();
      await shots(page, "tests");
      await page.goto(url + `#/p/${projectId}/settings`);
      await page.getByLabel("Rules for the tester").waitFor();
      await shots(page, "settings");
      assert.deepEqual(errors.filter((e) => !/the server responded with a status of (404|409)/.test(e)), [], "no page errors");
    } finally {
      await page.close();
      signals.emit("SIGINT");
      assert.equal(await ended, 0);
    }
  });

  it("the real CLI with --ai none replays the saved test, and the history shows both runs of it", async () => {
    assert.ok(projectId, "the first part made a project");
    const child: ChildProcess = spawn(process.execPath, [CLI, "ui", "--no-open", "--ai", "none"], { cwd: projectDir, env: { ...process.env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout!.on("data", (c) => (text += String(c)));
    child.stderr!.on("data", (c) => (text += String(c)));
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    try {
      const url = await waitFor(() => addressIn(text), 30_000, `the CLI's address (said: ${text.slice(0, 300)})`);
      await page.goto(url + "#/");
      await page.getByText("No AI is set up for this session").waitFor();
      // No Mac notification from this run: it is switched off in the app's settings first.
      const token = new URL(url).searchParams.get("t")!;
      const off = await page.evaluate(async (t) => (await fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json", "x-cm-token": t }, body: JSON.stringify({ notifyOnFail: false }) })).status, token);
      assert.equal(off, 200);
      await page.goto(url + `#/p/${projectId}/tests`);
      const passing = page.locator("li[data-test]", { hasText: "Open the about page" });
      await passing.waitFor();
      await passing.getByRole("button", { name: /^Run / }).click();
      await page.waitForFunction(() => /\/live$/.test(location.hash));
      await page.getByRole("link", { name: "See full result" }).waitFor({ timeout: 90_000 });
      await page.getByRole("link", { name: "See full result" }).click();
      const verdict = page.locator('[data-role="verdict"]').first();
      await verdict.waitFor();
      assert.match((await verdict.textContent()) ?? "", /PASS/);
      await shots(page, "result-replay");
      await page.goto(url + `#/p/${projectId}/runs`);
      await page.locator("li[data-run]").nth(3).waitFor();
      // The failing test changed nothing, so it was tried once more (retries): two runs of it, each kept.
      assert.equal(await page.locator("li[data-run]").count(), 4, "two runs of the passing test and two tries of the failing one");
      assert.match((await page.locator("li[data-run]").first().textContent()) ?? "", /replay|PASS/i);
    } finally {
      await page.close();
      child.kill("SIGINT");
      await new Promise((r) => child.once("exit", r));
    }
    // The app's data stays in the project's own folder, owner-only.
    const appDir = join(projectDir, "contextmachines", "app");
    assert.ok(existsSync(join(appDir, "projects.json")));
    assert.equal(statSync(join(appDir, "projects.json")).mode & 0o077, 0, "projects.json is owner-only");
    assert.ok(readdirSync(join(projectDir, "contextmachines", "runs")).length >= 2);
  });

  it("the app's routes sit behind the server's locks: token, Host, header token, Origin, JSON; no GET starts work", async () => {
    const dir = join(root, "locks");
    const ui = await startUi({ outDir: join(dir, "contextmachines"), testsDir: join(dir, "contextmachines", "tests"), projectDir: dir, ai: undefined, vars: {}, mask: (s) => s, allowHosts: [], headed: false, maxActions: 5 });
    try {
      const at = (path: string, init: RequestInit & { host?: string } = {}) => fetch(`${ui.origin}${path}`, init).then(async (r) => ({ status: r.status, body: await r.text() }));
      const json = { "content-type": "application/json", "x-cm-token": ui.token };
      assert.equal((await at("/api/projects")).status, 403, "no token");
      assert.equal((await at(`/api/projects?t=${ui.token}`)).status, 200);
      assert.equal((await at("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "http://localhost:3000" }) })).status, 403, "a change needs the header token");
      assert.equal((await at("/api/projects", { method: "POST", headers: { ...json, origin: "https://evil.example" }, body: JSON.stringify({ url: "http://localhost:3000" }) })).status, 403, "another origin");
      assert.equal((await at("/api/projects", { method: "POST", headers: { "x-cm-token": ui.token, "content-type": "text/plain" }, body: "{}" })).status, 415, "JSON only");
      const made = await at("/api/projects", { method: "POST", headers: json, body: JSON.stringify({ url: "http://localhost:3000" }) });
      assert.equal(made.status, 201, made.body);
      const pid = (JSON.parse(made.body) as { project: { id: string } }).project.id;
      // GETs to the routes that start work start nothing.
      for (const path of ["/api/runs", "/api/explore", "/api/plan", "/api/stop"]) assert.notEqual((await at(`${path}?t=${ui.token}`)).status, 200, path);
      // Run with no AI: a sentence needs one; the server says so, nothing starts.
      const plan = await at("/api/plan", { method: "POST", headers: json, body: JSON.stringify({ projectId: pid, goal: "A visitor can search" }) });
      assert.equal(plan.status, 400);
      assert.match(plan.body, /New tests need an AI/);
      // A hand-over that isn't open answers 409, and nothing reaches a browser.
      const ho = await at("/api/handover/ho_0000000000000000/done", { method: "POST", headers: json, body: "{}" });
      assert.equal(ho.status, 409);
      // A login card on an address where you haven't said it's your own account is refused by the server, not only the page.
      const loginCard = JSON.stringify({ projectId: pid, goal: "Sign in", steps: [{ id: "s1", title: "Sign in", intent: "Sign in as demo", check: { kind: "signed_in" }, kind: "login", checkMode: "measured", enabled: true, accountLabel: "demo" }] });
      const login = await at("/api/runs", { method: "POST", headers: json, body: loginCard });
      assert.equal(login.status, 409, login.body);
      assert.match(login.body, /your own account/);
      // Saying so needs a yes; then the environment is "sign-in OK", never "owned", and the card gets past that gate.
      const envId = (JSON.parse(made.body) as { project: { envs: { id: string }[] } }).project.envs[0]!.id;
      assert.equal((await at(`/api/projects/${pid}/signin-ok`, { method: "POST", headers: json, body: JSON.stringify({ envId }) })).status, 403, "it needs a yes");
      const ok = await at(`/api/projects/${pid}/signin-ok`, { method: "POST", headers: json, body: JSON.stringify({ envId, yes: true }) });
      assert.equal(ok.status, 200, ok.body);
      const env = (JSON.parse(ok.body) as { project: { envs: { owned: boolean; signInOk: boolean }[] } }).project.envs[0]!;
      assert.equal(env.signInOk, true);
      assert.equal(env.owned, false, "saying it's your own account never makes the address yours");
      const again = await at("/api/runs", { method: "POST", headers: json, body: loginCard });
      assert.doesNotMatch(again.body, /your own account/, again.body);
      // A run file by an app run id that doesn't exist: 404, never a path outside the runs.
      assert.equal((await at(`/files/${ui.token}/run_000000000000/result.json`)).status, 404);
      assert.equal((await at(`/files/${ui.token}/run_000000000000/..%2Fapp%2Fprojects.json`)).status, 404);
    } finally {
      await ui.close();
    }
  });

  it("Test the whole site: Discovery runs as one job on the project's address, is kept in Runs, and files what it measured as issues", async () => {
    const dir = join(root, "explore");
    const ui = await startUi({ outDir: join(dir, "contextmachines"), testsDir: join(dir, "contextmachines", "tests"), projectDir: dir, ai: undefined, vars: {}, mask: (s) => s, allowHosts: [], headed: false, maxActions: 5 });
    try {
      const json = { "content-type": "application/json", "x-cm-token": ui.token };
      const call = async (method: string, path: string, body?: unknown) => {
        const r = await fetch(`${ui.origin}${path}${method === "GET" ? `?t=${ui.token}` : ""}`, { method, headers: json, ...(body ? { body: JSON.stringify(body) } : {}) });
        return { status: r.status, body: (await r.json()) as Record<string, unknown> };
      };
      const made = await call("POST", "/api/projects", { url: site.url });
      const pid = (made.body.project as { id: string }).id;
      const started = await call("POST", "/api/explore", { projectId: pid, limits: { maxSteps: 4, maxMinutes: 2, maxFailsInRow: 3 } });
      assert.equal(started.status, 202, JSON.stringify(started.body));
      // One browser at a time: a second start while it runs is refused, never run beside it.
      const second = await call("POST", "/api/explore", { projectId: pid });
      assert.equal(second.status, 409);
      const run = await waitFor(async () => {
        const r = await call("GET", `/api/projects/${pid}/runs`);
        return (r.body.runs as { source: string; status: string; steps: number }[]).find((x) => x.source === "explore");
      }, 120_000, "the Discovery run in Runs");
      assert.equal(run.status, "completed");
      assert.ok(run.steps >= 1 && run.steps <= 4, `pages opened: ${run.steps}`);
      const issues = await call("GET", `/api/projects/${pid}/issues`);
      assert.equal(issues.status, 200);
      // The bench's home page links to pages that answer; what Discovery files is measured evidence only, with a rule-table severity.
      for (const i of (issues.body.issues as { severity: number; occurrences: { evidence: unknown }[] }[]) ?? []) assert.ok(i.severity >= 1 && i.severity <= 5 && i.occurrences[0]!.evidence);
      // It reached the site (explore() itself throws on an off-site navigation, explore.test.ts proves it).
      assert.ok(site.hits().length > 0);
    } finally {
      await ui.close();
    }
  });

  it("a Mac notification passes a test's name as an argument, never inside the script", () => {
    const calls: string[][] = [];
    const fake = ((cmd: string, args: string[]) => { calls.push([cmd, ...args]); }) as unknown as typeof import("node:child_process").execFile;
    const evil = `" & do shell script "touch /tmp/x`;
    macNotify("A test failed", evil, fake);
    assert.equal(calls.length, 1);
    const [cmd, ...args] = calls[0]!;
    assert.equal(cmd, "osascript");
    const script = args.filter((_, i) => args[i - 1] === "-e").join("\n");
    assert.doesNotMatch(script, /do shell script|touch/, "the name never reaches the script text");
    assert.equal(args.at(-1), evil, "it is passed as an argument, as it was");
  });
  it("a Discovery you stopped, or one that opened no page, is never a PASS", () => {
    const base = { pages: [], log: [], findings: [], summary: "", ms: 5, writesHeld: 0, offSiteStopped: 0, stoppedBecause: "done", limits: { maxSteps: 4, maxMinutes: 2, maxFailsInRow: 3 } } as unknown as ExploreRun;
    const page = { n: 1, path: "/", title: "Home", at: 0, links: [], leftAlone: [] };
    assert.equal(exploreResult(base, "http://127.0.0.1:1/", new Date().toISOString()).verdict, "not_sure", "no page opened");
    const stopped = exploreResult({ ...base, pages: [page], stoppedBecause: "stopped" } as unknown as ExploreRun, "http://127.0.0.1:1/", new Date().toISOString());
    assert.equal(stopped.verdict, "not_sure", "stopped by you");
    assert.equal(stopped.stopped, "stopped by you", "history files it as cancelled");
    assert.equal(exploreResult({ ...base, pages: [page] } as unknown as ExploreRun, "http://127.0.0.1:1/", new Date().toISOString()).verdict, "pass", "a finished crawl with nothing found");
  });
  it("final fixes B: a Discovery FAIL says why: the page a finding was on fails, in the finding's words", () => {
    const base = { pages: [], log: [], findings: [], summary: "", ms: 5, writesHeld: 0, offSiteStopped: 0, stoppedBecause: "done", limits: { maxSteps: 4, maxMinutes: 2, maxFailsInRow: 3 } } as unknown as ExploreRun;
    const pages = [{ n: 1, path: "/", title: "Home", at: 0, links: [], leftAlone: [] }, { n: 2, path: "/reports", title: "Reports", at: 3, links: [], leftAlone: [] }];
    const findings = [{ kind: "slow", title: "GET /reports took 6.0 s", step: 2, at: 4, evidence: { source: "measured", kind: "slow", text: "6.0 s" } }];
    const r = exploreResult({ ...base, pages, findings } as unknown as ExploreRun, "http://127.0.0.1:1/", new Date().toISOString());
    assert.equal(r.verdict, "fail");
    assert.deepEqual(r.steps.map((s) => s.verdict), ["passed", "failed"]);
    assert.equal(r.steps[1]!.reason, "found: GET /reports took 6.0 s");
  });

  it("app-log lines are masked again before they reach the page (a --var value never shows)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-wire-"));
    const sent: Record<string, unknown>[] = [];
    try {
      const host = {
        outDir: dir, projectDir: dir, ai: undefined, vars: { pw: "hunter2-secret" }, mask: (s: string) => s.replaceAll("hunter2-secret", "{pw}"), allowHosts: [], headed: false,
        emit: (e: Record<string, unknown>) => sent.push(e), busy: () => false, stop: async () => false, run: () => {}, begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
        viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1", accountsView: () => ({ ok: false }),
      } as unknown as AppHost;
      const app = createApp(host);
      const extras = app.runExtras("r1", { goal: "g", url: "http://127.0.0.1:1/" }) as { onLog: (e: unknown) => void };
      extras.onLog({ kind: "console", level: "info", text: "typed hunter2-secret", step: 1, at: 0, url: "http://127.0.0.1:1/?p=hunter2-secret" });
      const line = sent.find((e) => e.type === "log");
      assert.ok(line, "the log line is sent");
      assert.doesNotMatch(JSON.stringify(line), /hunter2-secret/);
      assert.match(JSON.stringify(line), /\{pw\}/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
