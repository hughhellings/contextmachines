// "Set up sign-in" is the only wait for a person. The waiter only waits for Done or Give up (or the
// time running out); with no app page open it asks nothing. It has no way to act on a page, and the
// engine has no mid-run hand-over left (a run never waits for a person).
//   node --test cli/app/engine/protect/handover.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { HandOver, SET_UP_WORDS, type HandOverEvent } from "../../../../packages/scanner/src/tester/handover.ts";

function setup(viewers: number, timeoutMs = 10_000) {
  const events: HandOverEvent[] = [];
  const controller = new HandOver({ viewers: () => viewers, emit: (e) => events.push(e), timeoutMs });
  const opened = () => {
    const e = events.find((x) => x.state === "needed");
    return e && e.state === "needed" ? e.request : undefined;
  };
  return { events, controller, opened };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("Set up sign-in waits for the person's Done, nothing else", () => {
  it("Done: true, the request says sign_in_setup with the account, and the words say where to sign in", async () => {
    const s = setup(1);
    const p = s.controller.pauseByHand({ testId: "setup-admin", host: "127.0.0.1:3000", label: "admin" });
    await tick();
    const req = s.opened();
    assert.ok(req);
    assert.equal(req.reason, "sign_in_setup");
    assert.equal(req.account, "admin");
    assert.equal(req.words, SET_UP_WORDS("admin"));
    assert.match(req.words, /type the code from your email or phone, open the sign-in link, or solve the check there/);
    assert.equal(s.controller.pendingFor("setup-admin")?.id, req.id);
    assert.deepEqual(s.controller.done(req.id), { ok: true });
    assert.equal(await p, true);
    assert.deepEqual(s.events.map((e) => e.state), ["needed", "resumed"]);
    assert.equal(s.controller.pendingFor("setup-admin"), undefined);
    assert.equal(s.controller.done(req.id).ok, false, "a second Done finds nothing open");
  });

  it("Give up: false, nothing more asked", async () => {
    const s = setup(1);
    const p = s.controller.pauseByHand({ testId: "setup-a", host: "h", label: "a" });
    await tick();
    assert.deepEqual(s.controller.cancel(s.opened()!.id), { ok: true });
    assert.equal(await p, false);
    assert.deepEqual(s.events.map((e) => e.state), ["needed", "cancelled"]);
  });

  it("no app page open: false at once, no request", async () => {
    const s = setup(0);
    assert.equal(await s.controller.pauseByHand({ testId: "t", host: "h", label: "a" }), false);
    assert.equal(s.events.length, 0);
    assert.equal(s.controller.watched(), false);
  });

  it("time-out: false (timedOut)", async () => {
    const s = setup(1, 60);
    assert.equal(await s.controller.pauseByHand({ testId: "t", host: "h", label: "a" }), false);
    assert.deepEqual(s.events.map((e) => e.state), ["needed", "timedOut"]);
  });

  it("stopped: false", async () => {
    const s = setup(1);
    const stop = new AbortController();
    const p = s.controller.pauseByHand({ testId: "t", host: "h", label: "a", signal: stop.signal });
    await tick();
    stop.abort();
    assert.equal(await p, false);
  });

  it("the waiter has no way to act on a page, and the engine has no mid-run hand-over", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const waiter = readFileSync(join(here, "../../../../packages/scanner/src/tester/handover.ts"), "utf8");
    assert.doesNotMatch(waiter, /from "playwright"|\.mouse\.|\.keyboard\.|\.click\(|\.fill\(|evaluate\(/);
    assert.doesNotMatch(waiter, /askCode|pause\(p: PauseRequest|input\(id/);
    const run = readFileSync(join(here, "../../../../packages/scanner/src/tester/run.ts"), "utf8");
    assert.doesNotMatch(run, /handOver|askCode|pageSink/);
    const api = readFileSync(join(here, "../../data/api.ts"), "utf8");
    assert.doesNotMatch(api, /handover\/:id\/input/, "no route passes a person's input or code into a page");
  });
});
