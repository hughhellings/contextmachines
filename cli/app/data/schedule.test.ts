/** Schedules: presets, time zones, once a minute, one browser at a time, replay only. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { cleanup, tmp } from "./fixtures.ts";
import { AppStore } from "./projects.ts";
import { AppScheduler, PRESETS, zoned, type Runner, type ScheduledJob } from "./schedule.ts";
import { DataError } from "./util.ts";

after(cleanup);

function setup(busy = false) {
  const store = new AppStore(join(tmp(), "app"));
  const p = store.createProject({ url: "http://127.0.0.1:4000", dir: tmp() });
  const started: ScheduledJob[] = [];
  const state = { busy };
  const runner: Runner = {
    busy: () => state.busy,
    start: (job) => {
      started.push(job);
      state.busy = true; // the one browser is now in use
      return `run_${String(started.length).padStart(12, "0")}`;
    },
  };
  const events: unknown[] = [];
  const sched = new AppScheduler(store, runner, (e) => events.push(e));
  return { store, p, sched, started, state, events };
}

describe("schedules", () => {
  it("presets give their cron, a bad cron or zone is refused, ai is always none", () => {
    const { p, sched } = setup();
    assert.equal(sched.save(p.id, { preset: "weekdays", timeZone: "Europe/London", target: { all: true } }).cron, PRESETS.weekdays);
    assert.equal(sched.save(p.id, { preset: "cron", cron: "*/15 * * * *", timeZone: "UTC", target: { all: true }, ai: "claude-code" }).ai, "none");
    assert.throws(() => sched.save(p.id, { preset: "cron", cron: "61 * * * *", timeZone: "UTC", target: { all: true } }), DataError);
    assert.throws(() => sched.save(p.id, { preset: "daily", timeZone: "Mars/Olympus", target: { all: true } }), DataError);
    assert.throws(() => sched.save(p.id, { preset: "daily", timeZone: "UTC", target: { group: "grp_000000000000" } }), DataError);
  });

  it("honours the time zone", async () => {
    const { p, sched, started } = setup();
    sched.save(p.id, { preset: "daily", timeZone: "Asia/Tokyo", target: { all: true } });
    // 09:00 in Tokyo is 00:00 UTC.
    assert.deepEqual(await sched.tick(new Date("2026-11-17T09:00:10Z")), []);
    const fired = await sched.tick(new Date("2026-11-18T00:00:10Z"));
    assert.equal(fired.length, 1);
    assert.equal(started[0]!.ai, "none");
    assert.equal(started[0]!.source, "scheduled");
    assert.equal(zoned(new Date("2026-11-18T00:00:10Z"), "Asia/Tokyo").getHours(), 9);
  });

  it("fires once a minute at most", async () => {
    const { p, sched, started, state } = setup();
    sched.save(p.id, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    await sched.tick(new Date("2026-11-17T10:00:05Z"));
    state.busy = false;
    await sched.tick(new Date("2026-11-17T10:00:25Z"));
    await sched.tick(new Date("2026-11-17T10:00:45Z"));
    assert.equal(started.length, 1);
    state.busy = false;
    await sched.tick(new Date("2026-11-17T11:00:05Z"));
    assert.equal(started.length, 2);
  });

  it("a schedule that fires mid-run starts no second browser, and is recorded skipped_busy", async () => {
    const { p, sched, started, store, events } = setup(true);
    const s = sched.save(p.id, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    const out = await sched.tick(new Date("2026-11-17T10:00:05Z"));
    assert.equal(started.length, 0);
    assert.deepEqual(out, [{ type: "schedule", scheduleId: s.id, state: "skipped_busy" }]);
    assert.deepEqual(events, out);
    assert.equal(new AppStore(store.dir).data.schedules[0]!.lastSkippedBusy, "2026-11-17T10:00:05.000Z");
  });

  it("two schedules due the same minute start one run; the other is skipped_busy", async () => {
    const { p, sched, started } = setup();
    sched.save(p.id, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    sched.save(p.id, { preset: "cron", cron: "0 * * * *", timeZone: "UTC", target: { all: true } });
    const out = await sched.tick(new Date("2026-11-17T10:00:05Z"));
    assert.equal(started.length, 1);
    assert.deepEqual(out.map((e) => e.state).sort(), ["fired", "skipped_busy"]);
  });

  it("a disabled schedule, or one whose project is gone, never fires", async () => {
    const { p, sched, started, store } = setup();
    sched.save(p.id, { preset: "hourly", timeZone: "UTC", target: { all: true }, enabled: false });
    await sched.tick(new Date("2026-11-17T10:00:05Z"));
    const p2 = store.createProject({ url: "http://127.0.0.1:4001", dir: tmp() });
    sched.save(p2.id, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    store.data.projects = store.data.projects.filter((x) => x.id !== p2.id);
    await sched.tick(new Date("2026-11-17T11:00:05Z"));
    assert.equal(started.length, 0);
  });
});
