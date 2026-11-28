/** The history index over run folders on disk. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { cleanup, result, step, tmp, writeRunDir } from "./fixtures.ts";
import { blockedGroupOf, History, RATING_FILE, resultFiles } from "./history.ts";
import { AppStore } from "./projects.ts";
import { DataError } from "./util.ts";

after(cleanup);

function setup() {
  const projectDir = tmp();
  const store = new AppStore(join(tmp(), "app"));
  const p = store.createProject({ url: "http://127.0.0.1:4000", dir: projectDir });
  return { projectDir, store, p, history: new History(store) };
}

const stampOf = (i: number) => `20261117-${String(100000 + i).slice(1)}`;

describe("history", () => {
  it("a card run that asked the AI isn't a replay; a person's hand-over in result.json reaches the record", () => {
    const { projectDir, p, history } = setup();
    const ho = { request: { id: "ho_1", host: "127.0.0.1:4000" }, outcome: "resumed", endedAt: "2026-11-17T10:00:05.000Z", by: "person" };
    writeRunDir(projectDir, "asked", stampOf(1), result({ replay: true, ai: { asks: 2 } }));
    writeRunDir(projectDir, "plain", stampOf(2), result({ replay: true, handovers: [ho] as never }));
    const runs = history.index(p.id).runs;
    const asked = runs.find((r) => r.dir.includes("/asked/"))!;
    const plain = runs.find((r) => r.dir.includes("/plain/"))!;
    assert.equal(asked.replay, false);
    assert.equal(asked.aiAsks, 2);
    assert.equal(plain.replay, true);
    assert.equal(history.record(plain.id).handovers?.[0]?.outcome, "resumed");
  });

  it("indexes 200 fixture runs in under 1 s, and the list matches the disk exactly", () => {
    const { projectDir, p, history } = setup();
    const verdicts = ["pass", "fail", "blocked", "not_sure"] as const;
    for (let i = 0; i < 200; i++) {
      const v = verdicts[i % 4]!;
      writeRunDir(projectDir, `test-${i % 7}`, stampOf(i), result({ goal: `Goal ${i % 7}`, verdict: v, startedAt: new Date(Date.UTC(2026, 10, 17, 0, i)).toISOString(), steps: [step(1), step(2, { verdict: v === "pass" ? "passed" : v === "fail" ? "failed" : v === "blocked" ? "blocked" : "not_sure" })] }));
    }
    const t0 = performance.now();
    const { runs, skipped } = history.index(p.id);
    const ms = performance.now() - t0;
    assert.ok(ms < 1000, `took ${ms} ms`);
    assert.equal(skipped.length, 0);
    assert.equal(runs.length, 200);
    const onDisk = new Set<string>();
    for (const slug of readdirSync(join(projectDir, "contextmachines", "runs"))) for (const stamp of readdirSync(join(projectDir, "contextmachines", "runs", slug))) onDisk.add(`contextmachines/runs/${slug}/${stamp}`);
    assert.deepEqual(new Set(runs.map((r) => r.dir)), onDisk);
    assert.equal(new Set(runs.map((r) => r.id)).size, 200, "ids are unique");
    assert.ok(runs.every((r, i) => i === 0 || runs[i - 1]!.startedAt >= r.startedAt), "newest first");
    // A second index (cached) is faster still, and a removed folder leaves the list.
    rmSync(join(projectDir, "contextmachines", "runs", "test-0", stampOf(0)), { recursive: true });
    const again = history.index(p.id);
    assert.equal(again.runs.length, 199);
  });

  it("skips a corrupt or wrong result.json and reports it, never crashes", () => {
    const { projectDir, p, history } = setup();
    writeRunDir(projectDir, "good", stampOf(1), result());
    writeRunDir(projectDir, "broken", stampOf(2), "{ not json");
    writeRunDir(projectDir, "wrong", stampOf(3), { hello: "world" });
    writeRunDir(projectDir, "badsteps", stampOf(4), { ...result(), steps: [null] });
    const { runs, skipped } = history.index(p.id);
    assert.equal(runs.length, 1);
    assert.deepEqual(skipped.map((s) => s.path.split("/")[2]).sort(), ["badsteps", "broken", "wrong"]);
    assert.ok(skipped.find((s) => s.path.includes("broken"))!.why.startsWith("not JSON"));
  });

  it("never follows the latest link or leaves the runs folder", () => {
    const { projectDir, p, history } = setup();
    const dir = writeRunDir(projectDir, "a", stampOf(1), result());
    symlinkSync(stampOf(1), join(dir, "..", "latest"));
    const outside = tmp();
    writeRunDir(outside, "x", stampOf(1), result());
    symlinkSync(join(outside, "contextmachines", "runs", "x"), join(projectDir, "contextmachines", "runs", "escape"));
    assert.equal(history.index(p.id).runs.length, 1);
    assert.equal(resultFiles(join(projectDir, "contextmachines", "runs")).length, 1);
  });

  it("only lists runs on the project's own origins", () => {
    const { projectDir, p, history } = setup();
    writeRunDir(projectDir, "mine", stampOf(1), result());
    writeRunDir(projectDir, "other", stampOf(2), result({ url: "https://elsewhere.example.com/" }));
    const { runs } = history.index(p.id);
    assert.deepEqual(runs.map((r) => r.dir.split("/")[2]), ["mine"]);
    assert.equal(runs[0]!.envId, p.envs[0]!.id);
  });

  it("keeps status apart from verdict: stopped by you is cancelled, never FAIL; BLOCKED says why", () => {
    const { projectDir, p, history } = setup();
    writeRunDir(projectDir, "stopped", stampOf(1), result({ verdict: "fail", stopped: "stopped by you" }));
    writeRunDir(projectDir, "wall", stampOf(2), result({ verdict: "blocked", botWall: "Cloudflare's bot check", startedAt: "2026-11-17T10:01:00.000Z" }));
    writeRunDir(projectDir, "cred", stampOf(3), result({ verdict: "blocked", code: "AUTH_CREDENTIAL_INVALID", startedAt: "2026-11-17T10:02:00.000Z" }));
    writeRunDir(projectDir, "flaky", stampOf(4), result({ startedAt: "2026-11-17T10:03:00.000Z" }), { meta: { verdict: "flaky", source: "scheduled", aiAsks: 3 } });
    const byName = new Map(history.index(p.id).runs.map((r) => [r.dir.split("/")[2], r]));
    assert.equal(byName.get("stopped")!.status, "cancelled");
    assert.equal(byName.get("stopped")!.verdict, undefined);
    assert.equal(byName.get("wall")!.blockedGroup, "bot_wall");
    assert.equal(byName.get("cred")!.blockedGroup, "credentials");
    assert.equal(byName.get("flaky")!.verdict, "flaky");
    assert.equal(byName.get("flaky")!.source, "scheduled");
    assert.equal(byName.get("flaky")!.aiAsks, 3);
    assert.equal(blockedGroupOf({ steps: [step(1, { verdict: "blocked", reason: "won't buy: the buy gate is on" })] }), "safety_gate");
    assert.equal(blockedGroupOf({ steps: [], code: "VERCEL_BYPASS_REQUIRED" }), "environment");
  });

  it("opens a run in full, masks its address, and keeps a rating owner-only", () => {
    const { projectDir, p, history } = setup();
    writeRunDir(projectDir, "a", stampOf(1), result({ url: "http://127.0.0.1:4000/?token=abcdef", video: "video.webm", ai: { asks: 0 }, replay: true }), { meta: { log: [{ kind: "console", level: "error", text: "boom", step: 1, at: 1 }] } });
    const [s] = history.index(p.id).runs;
    const rec = history.record(s!.id);
    assert.equal(rec.result.url, "http://127.0.0.1:4000/");
    assert.equal(rec.summary.video, "video.webm");
    assert.equal(rec.summary.replay, true);
    assert.equal(rec.summary.aiAsks, 0);
    assert.equal(rec.log?.length, 1);
    history.rate(s!.id, { helpful: false, note: "missed the error" });
    assert.equal(history.record(s!.id).rating?.helpful, false);
    assert.equal(statSync(join(projectDir, s!.dir, RATING_FILE)).mode & 0o777, 0o600);
    assert.throws(() => history.rate(s!.id, { helpful: "yes" }), DataError);
    assert.throws(() => history.record("run_000000000000"), DataError);
    assert.throws(() => history.record("../../etc"), DataError);
  });

  it("a run folder with only a video (still running) is not listed until its result is written", () => {
    const { projectDir, p, history } = setup();
    const dir = join(projectDir, "contextmachines", "runs", "a", stampOf(1));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "video.webm"), "x");
    assert.equal(history.index(p.id).runs.length, 0);
    writeFileSync(join(dir, "result.json"), JSON.stringify(result()));
    assert.equal(history.index(p.id).runs.length, 1);
  });
});
