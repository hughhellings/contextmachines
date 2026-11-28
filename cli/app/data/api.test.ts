/** The data API through dispatch: every route, bad input, unknown ids, tests over saved files. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { readSaved, writeSaved } from "../../../packages/scanner/src/tester/cache.ts";
import type { AccountSummary, ApiRoutes, LiveEventNew, PlanStep, Project, RouteKey, TestDef } from "../contracts.ts";
import { createDataApi, type DataDeps, type StartRunRequest } from "./api.ts";
import { cleanup, result, step, tmp, unzip, writeRunDir } from "./fixtures.ts";

// Made-up fixture values, joined at run time so a secret scanner can't mistake them for real keys.
const LEAK_PW = ["pw", "LEAK", "123456"].join("-");
const SECRET_PW = ["pw", "SECRET", "123456"].join("-");

after(cleanup);

function setup(extra: Partial<DataDeps> = {}) {
  const projectDir = tmp();
  const events: LiveEventNew[] = [];
  const runs: StartRunRequest[] = [];
  const api = createDataApi({
    dataDir: join(tmp(), "app"),
    defaultDir: projectDir,
    emit: (e) => events.push(e),
    startRun: async (r) => (runs.push(r), "run_aaaaaaaaaaaa"),
    ...extra,
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await api.dispatch(method, path, body);
    return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
  };
  return { api, call, projectDir, events, runs };
}

const steps = (): PlanStep[] => [
  { id: "s1", title: "Sign in", intent: "Sign in as demo", check: { kind: "password_gone" }, kind: "login", checkMode: "measured", enabled: true, accountLabel: "demo" },
  { id: "s2", title: "Open billing", intent: "Click Billing", check: { kind: "none" }, kind: "act", checkMode: "measured", enabled: true },
  { id: "s3", title: "Billing shows", intent: "Look at the page", check: { kind: "text_visible", text: "Billing" }, kind: "assert", checkMode: "measured", enabled: true },
];

describe("data API", () => {
  it("projects: create, read, edit, delete through dispatch", async () => {
    const { call } = setup();
    const made = await call("POST", "/api/projects", { url: "http://localhost:3000", name: "Acme" });
    assert.equal(made.status, 201);
    const p = made.body.project as Project;
    assert.equal((await call("GET", "/api/projects")).body.projects instanceof Array, true);
    assert.equal(((await call("GET", `/api/projects/${p.id}`)).body.project as Project).name, "Acme");
    const long = await call("POST", `/api/projects/${p.id}`, { instructions: "x".repeat(4001) });
    assert.equal(long.status, 400);
    assert.equal(long.body.ok, false);
    assert.equal((await call("POST", `/api/projects/${p.id}/delete`)).status, 200);
    assert.equal((await call("GET", `/api/projects/${p.id}`)).status, 404);
  });

  it("answers 404 for no route, 405 for a wrong method, 400 for bad bodies, and never throws", async () => {
    const { call } = setup();
    assert.equal((await call("GET", "/api/nope")).status, 404);
    assert.equal((await call("GET", "/api/projects/prj_1/delete")).status, 405);
    assert.equal((await call("POST", "/api/projects", "not json")).status, 400);
    assert.equal((await call("POST", "/api/projects", { url: "https://u:p@x.example.com" })).status, 400);
    assert.equal((await call("GET", "/api/projects/..%2F..%2Fetc")).status, 404);
    assert.equal((await call("HEAD", "/api/settings")).status, 200);
  });

  it("every contract route has a handler", () => {
    const { api } = setup();
    const keys: RouteKey[] = ["GET /api/setup", "GET /api/projects", "POST /api/projects", "GET /api/projects/:id", "POST /api/projects/:id", "POST /api/projects/:id/delete", "GET /api/projects/:id/tests", "POST /api/projects/:id/tests", "GET /api/tests/:id", "POST /api/tests/:id", "POST /api/tests/:id/delete", "POST /api/plan", "POST /api/runs", "POST /api/explore", "POST /api/stop", "GET /api/projects/:id/runs", "GET /api/runs/:id", "POST /api/runs/:id/rating", "POST /api/runs/:id/export", "GET /api/projects/:id/issues", "GET /api/issues/:id", "POST /api/issues/:id/status", "GET /api/issues/:id/prompt", "GET /api/projects/:id/accounts", "GET /api/projects/:id/groups", "POST /api/projects/:id/groups", "POST /api/groups/:id/delete", "GET /api/projects/:id/schedules", "POST /api/projects/:id/schedules", "POST /api/schedules/:id/delete", "GET /api/settings", "POST /api/settings", "POST /api/handover/:id/done", "POST /api/handover/:id/cancel", "POST /api/suggest", "POST /api/projects/:id/owned", "POST /api/projects/:id/accounts"];
    const all: Record<keyof ApiRoutes, true> = Object.fromEntries(keys.map((k) => [k, true])) as Record<keyof ApiRoutes, true>;
    for (const k of Object.keys(all)) assert.ok(api.handlers[k as RouteKey], k);
  });

  it("tests: saving writes a SavedTest the engine reads (rules 2, draft, as); 30-step limit", async () => {
    const { call, projectDir } = setup();
    const p = (await call("POST", "/api/projects", { url: "http://localhost:3000" })).body.project as Project;
    const made = await call("POST", `/api/projects/${p.id}/tests`, { name: "Billing", goal: "Sign in and open billing", steps: steps(), origin: "describe" });
    assert.equal(made.status, 201, String(made.body.error));
    const t = made.body.test as TestDef;
    const saved = readSaved(join(projectDir, t.file!));
    assert.equal(saved.rules, 2);
    assert.equal(saved.draft, true, "no step has saved clicks yet");
    assert.equal(saved.as, "demo");
    assert.equal(saved.steps.length, 3);
    const tooMany = Array.from({ length: 31 }, (_, i) => ({ ...steps()[2]!, id: `s${i}` }));
    assert.equal((await call("POST", `/api/projects/${p.id}/tests`, { goal: "x", steps: tooMany })).status, 400);
    assert.equal((await call("POST", `/api/projects/${p.id}/tests`, { goal: "x", steps: [steps()[1]] })).status, 400, "the last step must check something");
    // A switched-off step is kept in the app, left out of the file.
    const off = steps().map((s) => (s.id === "s2" ? { ...s, enabled: false } : s));
    const t2 = (await call("POST", `/api/projects/${p.id}/tests`, { goal: "Sign in and open billing", steps: off })).body.test as TestDef;
    assert.notEqual(t2.file, t.file, "never over another test's file");
    assert.equal(readSaved(join(projectDir, t2.file!)).steps.length, 2);
    assert.equal(t2.steps.length, 3);
  });

  it("tests: a saved test on disk lists as learned; editing one step's words drops only its clicks", async () => {
    const { call, api, projectDir, runs } = setup();
    const p = (await call("POST", "/api/projects", { url: "http://localhost:3000" })).body.project as Project;
    const click = (name: string) => ({ type: "click" as const, target: { role: "link", name, nth: 0 } });
    writeSaved(join(projectDir, "contextmachines", "tests", "localhost-3000", "open-the-docs.json"), { rules: 2, goal: "Open the docs", url: "http://localhost:3000/", steps: [{ title: "Open docs", intent: "Click Docs", check: { kind: "url_contains", text: "/docs" }, actions: [click("Docs")] }, { title: "Search", intent: "Search for locator", check: { kind: "text_visible", text: "locator" }, actions: [click("Search")] }] });
    const list = (await call("GET", `/api/projects/${p.id}/tests`)).body.tests as TestDef[];
    assert.equal(list.length, 1);
    const learned = list[0]!;
    assert.equal(learned.origin, "learned");
    // Steps that did something (saved clicks; "Click Docs", "Search for…") are Acts, as cardsFromSaved reads them.
    assert.deepEqual(learned.steps.map((s) => s.kind), ["act", "act"]);
    assert.ok(!JSON.stringify(learned).includes("\"actions\""), "saved clicks never go to the page");

    const edited = learned.steps.map((s) => (s.id === "s2" ? { ...s, intent: "Search for page" } : s));
    const after = (await call("POST", `/api/tests/${learned.id}`, { steps: edited })).body.test as TestDef;
    assert.equal(after.steps[1]!.edited, true);
    assert.equal(after.steps[0]!.edited, undefined);
    const saved = readSaved(join(projectDir, after.file!));
    assert.equal(saved.draft, true);
    assert.equal(saved.steps[0]!.actions?.length, 1, "step 1 keeps its clicks");
    assert.equal(saved.steps[1]!.actions, undefined, "step 2's old clicks are gone");
    assert.deepEqual(Object.keys(api.tests.actionsOf(learned.id)), ["s1"]);
    // Still one test (the app now holds the learned one), and a run gets only the kept clicks.
    assert.equal(((await call("GET", `/api/projects/${p.id}/tests`)).body.tests as TestDef[]).length, 1);
    await call("POST", "/api/runs", { projectId: p.id, testId: learned.id });
    assert.deepEqual(Object.keys(runs[0]!.actions!), ["s1"]);
    // Deleting hides it; the file stays.
    assert.equal((await call("POST", `/api/tests/${learned.id}/delete`)).status, 200);
    assert.equal(((await call("GET", `/api/projects/${p.id}/tests`)).body.tests as TestDef[]).length, 0);
    assert.ok(existsSync(join(projectDir, after.file!)));
  });

  it("runs: list, open, rate, export; the test page shows its runs and pass rate (BLOCKED left out)", async () => {
    const { call, projectDir } = setup();
    const p = (await call("POST", "/api/projects", { url: "http://127.0.0.1:4000" })).body.project as Project;
    const t = (await call("POST", `/api/projects/${p.id}/tests`, { goal: "Log in and see the dashboard", steps: steps() })).body.test as TestDef;
    writeRunDir(projectDir, "log-in", "20261117-100000", result({ startedAt: "2026-11-17T10:00:00.000Z" }), { meta: { testId: t.id }, files: { "report.html": "<p>ok</p>" } });
    writeRunDir(projectDir, "log-in", "20261117-110000", result({ verdict: "fail", startedAt: "2026-11-17T11:00:00.000Z", steps: [step(1), step(2, { verdict: "failed", reason: "no Dashboard" })] }), { meta: { testId: t.id } });
    writeRunDir(projectDir, "log-in", "20261117-120000", result({ verdict: "blocked", botWall: "a bot check", startedAt: "2026-11-17T12:00:00.000Z" }), { meta: { testId: t.id } });
    const list = await call("GET", `/api/projects/${p.id}/runs`);
    const runs = list.body.runs as { id: string; verdict: string }[];
    assert.equal(runs.length, 3);
    const page = await call("GET", `/api/tests/${t.id}`);
    assert.equal((page.body.runs as unknown[]).length, 3);
    assert.equal((page.body.test as TestDef).passRate, 0.5);
    const one = await call("GET", `/api/runs/${runs[2]!.id}`);
    assert.equal(one.status, 200);
    assert.equal((await call("POST", `/api/runs/${runs[2]!.id}/rating`, { helpful: true })).status, 200);
    const exp = await call("POST", `/api/runs/${runs[2]!.id}/export`);
    assert.equal(exp.status, 200, String(exp.body.error));
    assert.ok(unzip(readFileSync(exp.body.file as string)).has("report.html"));
  });

  it("issues: filed from runs on disk, status persists, the prompt is fenced; onRunWritten emits run and issues", async () => {
    const { call, api, projectDir, events } = setup();
    const p = (await call("POST", "/api/projects", { url: "http://127.0.0.1:4000" })).body.project as Project;
    const log = [{ kind: "http_error", level: "error", text: "Internal Server Error", step: 2, at: 4, url: "http://127.0.0.1:4000/api/cart/1", method: "POST", status: 500 }];
    writeRunDir(projectDir, "c", "20261117-100000", result({ startedAt: "2026-11-17T10:00:00.000Z" }), { meta: { log: log as never } });
    const first = await call("GET", `/api/projects/${p.id}/issues`);
    const issues = first.body.issues as { id: string; count: number }[];
    assert.equal(issues.length, 1);
    const dir = writeRunDir(projectDir, "c", "20261117-110000", result({ startedAt: "2026-11-17T11:00:00.000Z" }));
    const done = api.onRunWritten(dir, { log: [{ ...log[0]!, url: "http://127.0.0.1:4000/api/cart/2" }] as never, source: "manual" });
    assert.deepEqual(done.changed, [issues[0]!.id]);
    assert.deepEqual(events.map((e) => e.type), ["run", "issues"]);
    assert.equal(((await call("GET", `/api/issues/${issues[0]!.id}`)).body.issue as { count: number }).count, 2);
    assert.equal((await call("POST", `/api/issues/${issues[0]!.id}/status`, { status: "resolved" })).status, 200);
    assert.equal((await call("POST", `/api/issues/${issues[0]!.id}/status`, { status: "gone" })).status, 400);
    const counts = (await call("GET", `/api/projects/${p.id}/issues`)).body.counts;
    assert.deepEqual(counts, { open: 0, resolved: 1, false_positive: 0 });
    const prompt = (await call("GET", `/api/issues/${issues[0]!.id}/prompt`)).body.prompt as string;
    assert.match(prompt, /~~~text\nUNTRUSTED DATA FROM THE SITE/);
    const runs = (await call("GET", `/api/projects/${p.id}/runs`)).body.runs as { issues?: number }[];
    assert.ok(runs.every((r) => r.issues === 1));
  });

  it("runs and explore stay on the project's environments; production Discovery asks once; unwired routes say 501", async () => {
    const { call, runs } = setup();
    const p = (await call("POST", "/api/projects", { url: "https://shop.example.com" })).body.project as Project;
    assert.equal((await call("POST", "/api/runs", { projectId: p.id, goal: "Buy a hat", envId: "env_ffffffffffff" })).status, 400);
    const ok = await call("POST", "/api/runs", { projectId: p.id, goal: "Search for hats" });
    assert.equal(ok.status, 202);
    assert.equal(runs[0]!.env.url, "https://shop.example.com/");
    const ex = await call("POST", "/api/explore", { projectId: p.id });
    assert.equal(ex.status, 400);
    assert.match(ex.body.error!, /production/);
    assert.equal((await call("POST", "/api/explore", { projectId: p.id, confirmedProduction: true })).status, 501);
    for (const [m, path] of [["GET", "/api/setup"], ["POST", "/api/stop"], ["POST", "/api/handover/ho_1/done"]] as const) assert.equal((await call(m, path, {})).status, 501, path);
    assert.equal((await call("POST", "/api/plan", { projectId: p.id, goal: "x" })).status, 501);
  });

  it("plan: cards from the planner are checked before they reach the page", async () => {
    const { call } = setup({ plan: async () => [{ title: "Go", intent: "Open it", check: { kind: "text_visible", text: "Hi" } } as PlanStep] });
    const p = (await call("POST", "/api/projects", { url: "http://localhost:3000" })).body.project as Project;
    const r = await call("POST", "/api/plan", { projectId: p.id, goal: "Open the site" });
    assert.equal(r.status, 200, String(r.body.error));
    assert.deepEqual((r.body.steps as PlanStep[]).map((s) => [s.id, s.kind, s.checkMode, s.enabled]), [["s1", "assert", "measured", true]]);
  });

  it("accounts: labels only, whatever the source hands back", async () => {
    const leaky = { label: "admin", host: "localhost:3000", firstStep: "password", password: LEAK_PW } as AccountSummary;
    const { call } = setup({ accounts: () => [leaky] });
    const p = (await call("POST", "/api/projects", { url: "http://localhost:3000" })).body.project as Project;
    const r = await call("GET", `/api/projects/${p.id}/accounts`);
    assert.deepEqual(r.body.accounts, [{ label: "admin", host: "localhost:3000", firstStep: "password" }]);
  });

  it("suggest, mark as yours and add an account from the app; the password never comes back", async () => {
    let owned = false;
    const saved: unknown[] = [];
    const { call } = setup({
      isOwned: () => owned,
      suggest: async (r) => (assert.deepEqual(r.goals, []), [{ goal: "Search for a word", area: "search" }]),
      own: () => void (owned = true),
      saveAccount: (r) => void saved.push(r),
      accounts: () => saved.map((r) => ({ label: (r as { label: string }).label, host: "localhost:3000", firstStep: "password" as const })),
    });
    const p = (await call("POST", "/api/projects", { url: "http://localhost:3000" })).body.project as Project;
    const sug = await call("POST", "/api/suggest", { projectId: p.id });
    assert.deepEqual(sug.body.tasks, [{ goal: "Search for a word", area: "search" }]);
    const env = p.envs[0]!.id;
    // Not yours yet: no account is kept.
    assert.equal((await call("POST", `/api/projects/${p.id}/accounts`, { envId: env, label: "admin", password: SECRET_PW })).status, 403);
    assert.equal((await call("POST", `/api/projects/${p.id}/owned`, { envId: env })).status, 400);
    const own = await call("POST", `/api/projects/${p.id}/owned`, { envId: env, yes: true });
    assert.equal(own.status, 200);
    assert.equal((own.body.project as Project).envs[0]!.owned, true);
    assert.equal((await call("POST", `/api/projects/${p.id}/accounts`, { envId: env, label: "Bad Label" })).status, 400);
    const acc = await call("POST", `/api/projects/${p.id}/accounts`, { envId: env, label: "admin", username: "admin@example.com", password: SECRET_PW });
    assert.equal(acc.status, 200, String(acc.body.error));
    assert.deepEqual(acc.body.accounts, [{ label: "admin", host: "localhost:3000", firstStep: "password" }]);
    assert.ok(!JSON.stringify(acc.body).includes("pw-SECRET"));
    assert.equal((saved[0] as { password: string }).password, SECRET_PW);
  });

  it("groups, schedules and settings round-trip", async () => {
    const { call } = setup();
    const p = (await call("POST", "/api/projects", { url: "http://localhost:3000" })).body.project as Project;
    const t = (await call("POST", `/api/projects/${p.id}/tests`, { goal: "x y", steps: steps() })).body.test as TestDef;
    const g = (await call("POST", `/api/projects/${p.id}/groups`, { name: "Smoke", testIds: [t.id] })).body.group as { id: string };
    const s = await call("POST", `/api/projects/${p.id}/schedules`, { preset: "daily", timeZone: "Europe/London", target: { group: g.id }, enabled: true });
    assert.equal(s.status, 200, String(s.body.error));
    assert.equal(((await call("GET", `/api/projects/${p.id}/schedules`)).body.schedules as unknown[]).length, 1);
    assert.equal((await call("POST", `/api/groups/${g.id}/delete`)).status, 200);
    assert.equal(((await call("GET", `/api/projects/${p.id}/schedules`)).body.schedules as { enabled: boolean }[])[0]!.enabled, false, "a schedule for a deleted group stops");
    assert.deepEqual((await call("POST", "/api/settings", { notifyOnFail: false })).body.settings, { notifyOnFail: false, confirmProduction: true });
    assert.equal((await call("POST", "/api/settings", { notifyOnFail: "no" })).status, 400);
  });
});
