/** Regression tests for the app's data layer: one test per problem, each failing without its fix. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { LiveEventNew, PlanStep, Project, RunSummary, TestDef } from "../contracts.ts";
import { createDataApi, type DataDeps } from "./api.ts";
import { exportRun } from "./export.ts";
import { cleanup, result, step, tmp, unzip, writeRunDir } from "./fixtures.ts";
import { History, RATING_FILE } from "./history.ts";
import { IssueStore, signalsOf } from "./issues.ts";
import { AppStore } from "./projects.ts";
import { AppScheduler, type ScheduledJob } from "./schedule.ts";

after(cleanup);

function setup(extra: Partial<DataDeps> = {}) {
  const projectDir = tmp();
  const events: LiveEventNew[] = [];
  const api = createDataApi({ dataDir: join(tmp(), "app"), defaultDir: projectDir, emit: (e) => events.push(e), ...extra });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await api.dispatch(method, path, body);
    return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string; busy?: boolean } };
  };
  return { api, call, projectDir, events };
}

const steps = (): PlanStep[] => [
  { id: "s1", title: "Open billing", intent: "Click Billing", check: { kind: "none" }, kind: "act", checkMode: "measured", enabled: true },
  { id: "s2", title: "Billing shows", intent: "Look at the page", check: { kind: "text_visible", text: "Billing" }, kind: "assert", checkMode: "measured", enabled: true },
];

const run = (id: string, startedAt: string): Pick<RunSummary, "id" | "name" | "startedAt"> => ({ id, name: "t", startedAt });
const fail500 = signalsOf({ result: result(), log: [{ kind: "http_error", level: "error", text: "500", step: 1, at: 1, url: "http://127.0.0.1:4000/api/cart", method: "POST", status: 500 }] });

describe("the data layer's guards", () => {
  it("a run or Discovery asked for while one is going is refused 409 busy, never started beside it", async () => {
    let started = 0;
    const { call } = setup({ runner: { busy: () => true, start: () => undefined }, startRun: async () => (started++, "run_aaaaaaaaaaaa"), explore: async () => (started++, "run_bbbbbbbbbbbb") });
    const p = (await call("POST", "/api/projects", { url: "http://127.0.0.1:4000" })).body.project as Project;
    const r = await call("POST", "/api/runs", { projectId: p.id, goal: "See the home page" });
    assert.equal(r.status, 409);
    assert.equal(r.body.busy, true);
    const e = await call("POST", "/api/explore", { projectId: p.id });
    assert.equal(e.status, 409);
    assert.equal(started, 0);
  });

  it("a group or schedule can't hold another project's test", async () => {
    const { call } = setup();
    const a = (await call("POST", "/api/projects", { url: "http://127.0.0.1:4000" })).body.project as Project;
    const b = (await call("POST", "/api/projects", { url: "http://127.0.0.1:4001" })).body.project as Project;
    const tb = (await call("POST", `/api/projects/${b.id}/tests`, { name: "B", goal: "B works", steps: steps(), origin: "describe" })).body.test as TestDef;
    const ta = (await call("POST", `/api/projects/${a.id}/tests`, { name: "A", goal: "A works", steps: steps(), origin: "describe" })).body.test as TestDef;
    assert.equal((await call("POST", `/api/projects/${a.id}/groups`, { name: "mixed", testIds: [ta.id, tb.id] })).status, 400);
    assert.equal((await call("POST", `/api/projects/${a.id}/groups`, { name: "fake", testIds: ["tst_000000000000"] })).status, 400);
    assert.equal((await call("POST", `/api/projects/${a.id}/groups`, { name: "mine", testIds: [ta.id] })).status, 200);
    assert.equal((await call("POST", `/api/projects/${a.id}/schedules`, { preset: "hourly", timeZone: "UTC", target: { test: tb.id }, enabled: true })).status, 400);
    assert.equal((await call("POST", `/api/projects/${a.id}/schedules`, { preset: "hourly", timeZone: "UTC", target: { test: ta.id }, enabled: true })).status, 200);
  });

  it("a runner that throws doesn't crash the scheduler; the next schedule still gets its turn", async () => {
    const store = new AppStore(join(tmp(), "app"));
    const p = store.createProject({ url: "http://127.0.0.1:4000", dir: tmp() });
    const started: ScheduledJob[] = [];
    let calls = 0;
    const sched = new AppScheduler(store, { busy: () => false, start: (j) => { if (calls++ === 0) throw new Error("That environment isn't one of this project's."); started.push(j); return undefined; } });
    sched.save(p.id, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    sched.save(p.id, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    const out = await sched.tick(new Date("2026-11-17T10:00:05Z"));
    assert.equal(out.length, 1);
    assert.equal(started.length, 1);
    assert.match(String((store.data.schedules[0] as { lastError?: string }).lastError), /environment/);
  });

  it("past 5000 filed runs, filing an old run again (syncIssues) still counts once, also after a restart", () => {
    const dir = join(tmp(), "app");
    const s = new IssueStore(dir);
    for (let i = 0; i < 5001; i++) s.fileRun("prj_a", run(`run_${String(i).padStart(12, "0")}`, "2026-11-17T10:00:00.000Z"), i === 0 ? fail500 : []);
    assert.deepEqual(s.fileRun("prj_a", run("run_000000000000", "2026-11-17T10:00:00.000Z"), fail500), []);
    const again = new IssueStore(dir);
    assert.deepEqual(again.fileRun("prj_a", run("run_000000000000", "2026-11-17T10:00:00.000Z"), fail500), []);
    assert.equal(again.list("prj_a").issues[0]!.count, 1);
  });

  it("a bot-wall run files nothing, not even the wall's own 403 or console lines", () => {
    const log = [
      { kind: "http_error" as const, level: "warn" as const, text: "403", step: 1, at: 1, url: "http://127.0.0.1:4000/", method: "GET", status: 403 },
      { kind: "console" as const, level: "error" as const, text: "challenge script failed", step: 1, at: 1 },
    ];
    assert.deepEqual(signalsOf({ result: result({ verdict: "blocked", botWall: "Cloudflare's bot check" }), log }), []);
    // BLOCKED by a captcha a step met (no botWall field): same.
    assert.deepEqual(signalsOf({ result: result({ verdict: "blocked", steps: [step(1, { verdict: "blocked", reason: "A captcha stood in the way" })] }), log }), []);
    // A run that isn't walled still files them.
    assert.equal(signalsOf({ result: result(), log }).length, 2);
  });

  it("a stale 'running' in the meta reads as over once result.json exists; 'stopped by you' is cancelled whatever the meta says", () => {
    const projectDir = tmp();
    const store = new AppStore(join(tmp(), "app"));
    const p = store.createProject({ url: "http://127.0.0.1:4000", dir: projectDir });
    const h = new History(store);
    writeRunDir(projectDir, "a", "20261117-100000", result(), { meta: { status: "running" } });
    writeRunDir(projectDir, "b", "20261117-100001", result({ verdict: "fail", stopped: "stopped by you", steps: [step(1, { verdict: "failed" })] }), { meta: { status: "completed" } });
    const runs = h.index(p.id).runs;
    const a = runs.find((r) => r.dir.includes("/a/"))!;
    const b = runs.find((r) => r.dir.includes("/b/"))!;
    assert.equal(a.status, "completed");
    assert.equal(a.verdict, "pass");
    assert.equal(b.status, "cancelled");
    assert.equal(b.verdict, undefined);
  });

  it("FLAKY never hides a BLOCKED or NOT SURE, and is never counted as a pass", async () => {
    const { api, projectDir } = setup();
    const p = api.store.createProject({ url: "http://127.0.0.1:4000", dir: projectDir });
    writeRunDir(projectDir, "a", "20261117-100000", result({ verdict: "blocked", steps: [step(1, { verdict: "blocked", reason: "needs --var password" })] }), { meta: { verdict: "flaky" } });
    writeRunDir(projectDir, "b", "20261117-100001", result({ verdict: "not_sure", startedAt: "2026-11-17T10:01:00.000Z", steps: [step(1, { verdict: "not_sure" })] }), { meta: { verdict: "flaky" } });
    writeRunDir(projectDir, "c", "20261117-100002", result({ startedAt: "2026-11-17T10:02:00.000Z" }), { meta: { verdict: "flaky" } });
    const runs = api.history.index(p.id).runs;
    const by = (slug: string) => runs.find((r) => r.dir.includes(`/${slug}/`))!;
    assert.equal(by("a").verdict, "blocked");
    assert.equal(by("a").blockedGroup, "credentials");
    assert.equal(by("b").verdict, "not_sure");
    assert.equal(by("c").verdict, "flaky");
    const { passRate } = await import("./tests.ts");
    assert.equal(passRate([by("c")]), 0);
  });

  it("the export leaves out rating.json (the person's note never leaves the run folder)", () => {
    const projectDir = tmp();
    const runDir = writeRunDir(projectDir, "a", "20261117-100000", result(), { files: { [RATING_FILE]: JSON.stringify({ helpful: false, note: "private note" }), "report.html": "<html></html>" } });
    const file = exportRun(runDir, join(tmp(), "exports"), { name: "r" });
    const names = [...unzip(readFileSync(file)).keys()];
    assert.ok(!names.includes(RATING_FILE), names.join(","));
    assert.ok(names.includes("result.json"));
  });

  it("a test whose environment was removed can still be saved (falls back to the default)", async () => {
    const { call } = setup();
    const p = (await call("POST", "/api/projects", { url: "http://127.0.0.1:4000" })).body.project as Project;
    const two = (await call("POST", `/api/projects/${p.id}`, { envs: [...p.envs, { name: "Staging", url: "http://127.0.0.1:4001", kind: "staging" }] })).body.project as Project;
    const staging = two.envs.find((e) => e.kind === "staging")!;
    const t = (await call("POST", `/api/projects/${p.id}/tests`, { name: "T", goal: "Billing works", steps: steps(), origin: "describe", envId: staging.id })).body.test as TestDef;
    assert.equal(t.envId, staging.id);
    assert.equal((await call("POST", `/api/projects/${p.id}`, { envs: [p.envs[0]] })).status, 200);
    const renamed = await call("POST", `/api/tests/${t.id}`, { name: "T2" });
    assert.equal(renamed.status, 200, String(renamed.body.error));
    assert.equal((renamed.body.test as TestDef).envId, undefined);
  });

  it("onRunWritten finds the run from a path with a trailing slash or a relative part", () => {
    const { api, projectDir, events } = setup();
    api.store.createProject({ url: "http://127.0.0.1:4000", dir: projectDir });
    const runDir = writeRunDir(projectDir, "a", "20261117-100000", result({ verdict: "fail", steps: [step(1, { verdict: "failed", reason: "no Billing" })] }));
    const out = api.onRunWritten(`${runDir}/./`, { source: "manual" });
    assert.ok(out.summary, "indexed");
    assert.equal(out.changed.length, 1);
    assert.ok(events.some((e) => e.type === "run"));
  });
});
