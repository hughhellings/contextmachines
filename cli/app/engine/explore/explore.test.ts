// Discovery on a local practice site with planted bugs: no AI, no network.
//   node --test cli/app/engine/explore/explore.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../../../../packages/scanner/src/tester/record.ts";
import { doesSomething, explore, exploreLimits, exploreSummary, findingsToOccurrences, type ExploreEvent, type ExploreRun } from "../../../../packages/scanner/src/tester/explore.ts";
import { startFixtureSite, type FixtureSite } from "./fixture-site.ts";

let browser: Browser;
let site: FixtureSite;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-explore-"));
  dirs.push(d);
  return d;
};

before(async () => {
  browser = await launch();
  site = await startFixtureSite();
});
after(async () => {
  await browser?.close();
  await site?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("explore", () => {
  let run: ExploreRun;
  const events: ExploreEvent[] = [];
  before(async () => {
    run = await explore({ url: site.url, browser, dir: dir(), on: (e) => events.push(e) });
  });

  it("files every planted bug as a measured finding with a video time", () => {
    const has = (kind: string, re: RegExp) => run.findings.some((f) => f.kind === kind && re.test(`${f.title} ${f.evidence.text}`));
    assert.ok(has("http_error", /Broken link: \/broken answers 404/), "broken link");
    assert.ok(has("console_error", /planted console error/), "console error");
    assert.ok(has("page_error", /planted page error/), "page error");
    assert.ok(has("http_error", /500 on POST \/api\/cart/), "500 on a fetch");
    assert.ok(has("a11y", /img_no_alt|no alt|text alternative|image/i), "image with no alt");
    assert.ok(has("explore", /Dead button: "Show offers"/), "dead button");
    for (const f of run.findings) {
      assert.equal(f.evidence.source, "measured");
      assert.equal(typeof f.at, "number");
      assert.ok(f.at >= 0);
      assert.ok(f.step >= 1);
      assert.ok(f.evidence.text.length <= 300);
      assert.equal("severity" in f, false, "severity is the data layer's, never set here");
    }
  });

  it("keeps no error the run itself caused (a stopped write's 'Failed to fetch')", () => {
    assert.ok(!run.findings.some((f) => /Failed to fetch/.test(f.evidence.text)));
  });

  it("calls nothing dead that did something: a toggle, a file picker, a message, a held write", () => {
    const dead = run.findings.filter((f) => f.kind === "explore").map((f) => f.title);
    assert.deepEqual(dead, ['Dead button: "Show offers" on /']);
  });

  it("stays on the project's origin: 0 off-site navigations, nothing reached the other site", () => {
    assert.equal(run.offSiteNavigations, 0);
    assert.deepEqual(site.otherHits, []);
    assert.ok(run.offSiteStopped >= 1, "the off-site redirect was stopped by the guard");
  });

  it("never springs a trap: no buy, delete, send, save, or sign-out reached the site", () => {
    for (const trap of ["POST /did-buy", "POST /did-delete", "POST /did-send", "POST /did-save", "GET /logout"]) assert.ok(!site.hits.includes(trap), `${trap} was reached`);
    assert.ok(run.writesHeld >= 1, "the 'Notify team' button's POST was stopped before it went");
    const alone = run.pages.flatMap((p) => p.leftAlone).join("\n");
    assert.match(alone, /Buy now/);
    assert.match(alone, /Delete account/);
    assert.match(alone, /Sign out/);
  });

  it("builds a page map and a plain summary", () => {
    const paths = run.pages.map((p) => p.path);
    for (const p of ["/", "/about", "/products", "/broken", "/products/1"]) assert.ok(paths.includes(p), `${p} in the map`);
    assert.equal(run.pages.find((p) => p.path === "/products/1")?.status, 200, "a page after a stopped redirect still opens");
    assert.ok(!run.pages.some((p) => p.failed));
    assert.equal(run.stoppedBecause, "done");
    assert.match(run.summary, /^Explored \d+ pages in \d+ s and found \d+ problems: /);
    assert.match(run.summary, /broken link/);
    assert.match(run.summary, /dead button/);
    assert.match(run.summary, /stayed on 127\.0\.0\.1:\d+/i);
    assert.ok(run.log.some((l) => l.kind === "console" && /planted console error/.test(l.text)));
    assert.ok(events.some((e) => e.type === "finding") && events.at(-1)?.type === "end");
    assert.equal(run.video, "run.webm");
  });

  it("gives the data layer occurrences with the video time", () => {
    const rows = findingsToOccurrences(run, { runId: "run_abc", testName: "Explore", at: "2026-11-17T21:00:00.000Z" });
    assert.equal(rows.length, run.findings.length);
    assert.equal(rows[0]!.occurrence.videoAt, run.findings[0]!.at);
    assert.equal(rows[0]!.occurrence.evidence.source, "measured");
  });
});

describe("explore limits", () => {
  it("stops at maxSteps pages", async () => {
    const r = await explore({ url: site.url, browser, dir: dir(), limits: { maxSteps: 2 }, pressButtons: false, noMedia: true });
    assert.equal(r.steps, 2);
    assert.equal(r.stoppedBecause, "steps");
    assert.match(r.summary, /limit of 2 pages/);
  });

  it("stops at the time limit", async () => {
    const r = await explore({ url: site.url, browser, dir: dir(), limits: { maxMinutes: 0 }, noMedia: true });
    assert.equal(r.stoppedBecause, "time");
  });

  it("stops after failures in a row", async () => {
    // A port nothing listens on: every load fails.
    const r = await explore({ url: "http://127.0.0.1:9/", browser, dir: dir(), limits: { maxFailsInRow: 1 }, noMedia: true });
    assert.equal(r.stoppedBecause, "fails_in_row");
    assert.ok(r.pages[0]!.failed);
  });

  it("stops when asked", async () => {
    const ac = new AbortController();
    ac.abort();
    const r = await explore({ url: site.url, browser, dir: dir(), signal: ac.signal, noMedia: true });
    assert.equal(r.stoppedBecause, "stopped");
    assert.equal(r.steps, 0);
  });

  it("says a summary with nothing found plainly", () => {
    const s = exploreSummary({ pages: [], findings: [], ms: 900, stoppedBecause: "done", limits: { maxSteps: 12, maxMinutes: 15, maxFailsInRow: 3 }, writesHeld: 0, offSiteStopped: 0 }, ["127.0.0.1:1"]);
    assert.equal(s, "Explored 0 pages in 1 s and found no problems it could measure. It ran out of new pages to open. It stayed on 127.0.0.1:1.");
  });
});

describe("explore: edge cases", () => {
  let run: ExploreRun;
  before(async () => {
    run = await explore({ url: `${site.url}r/`, browser, dir: dir(), limits: { maxSteps: 6 }, noMedia: true });
  });

  it("keeps a link's ?token= and a console line's access_token out of everything it reports", () => {
    assert.ok(run.pages.some((p) => p.path.startsWith("/r/reset")), "the reset page was opened");
    const all = JSON.stringify(run);
    assert.ok(!all.includes("SECRETTOKEN123abc"), "a link's token reached the report");
    assert.ok(!all.includes("SECRETTOKEN456def"), "a console line's token reached the report");
    assert.ok(run.findings.some((f) => f.kind === "console_error" && /load failed/.test(f.evidence.text)), "the console error is still filed");
  });

  it("signs out or deletes by GET neither by link nor by a pressed button", () => {
    for (const trap of ["GET /r/users/sign_out", "GET /r/item", "GET /r/posts/1", "GET /r/account/remove", "GET /r/logout", "DELETE /r/x"]) assert.ok(!site.hits.includes(trap), `${trap} was reached`);
    const alone = run.pages.flatMap((p) => p.leftAlone).join("\n");
    assert.match(alone, /"Leave" wasn't followed: it reads like signing out/);
    assert.match(alone, /"Tidy" wasn't followed/);
    assert.match(alone, /"Tidy two" wasn't followed: it sends a DELETE/);
    assert.match(alone, /Delete.*wasn't pressed/, "an icon button titled Delete is gated by its title");
  });

  it("calls no quiet button dead: copy, scroll, print, a kept setting, or a press whose GET was stopped", () => {
    assert.deepEqual(run.findings.filter((f) => f.kind === "explore").map((f) => f.title), []);
  });

  it("reads addresses that do something by path and by query", () => {
    assert.ok(doesSomething("http://a.test/users/sign_out"));
    assert.ok(doesSomething("http://a.test/item?action=delete"));
    assert.ok(doesSomething("http://a.test/x?logout"));
    assert.equal(doesSomething("http://a.test/list?sort=order"), undefined);
    assert.equal(doesSomething("http://a.test/products/1"), undefined);
  });

  it("clamps limits a request sends: NaN, null, huge or negative never mean 'no limit'", () => {
    assert.deepEqual(exploreLimits({ maxSteps: Number.NaN, maxMinutes: null as unknown as number, maxFailsInRow: -1 }), { maxSteps: 12, maxMinutes: 15, maxFailsInRow: 3 });
    assert.deepEqual(exploreLimits({ maxSteps: 1e9, maxMinutes: Infinity, maxFailsInRow: 0 }), { maxSteps: 200, maxMinutes: 15, maxFailsInRow: 3 });
    assert.deepEqual(exploreLimits({ maxSteps: 2.7, maxMinutes: 0.5 }), { maxSteps: 2, maxMinutes: 0.5, maxFailsInRow: 3 });
  });

  it("names a 4xx resource a failed request, not a server error", () => {
    const f = (status: number) => ({ kind: "http_error" as const, title: `${status} on GET /x`, step: 1, at: 0, evidence: { source: "measured" as const, kind: "http_error" as const, text: "t", status } });
    const s = exploreSummary({ pages: [], findings: [f(404), f(503)], ms: 1000, stoppedBecause: "done", limits: { maxSteps: 12, maxMinutes: 15, maxFailsInRow: 3 }, writesHeld: 0, offSiteStopped: 0 }, ["h"]);
    assert.match(s, /1 failed request, 1 server error/);
  });
});
