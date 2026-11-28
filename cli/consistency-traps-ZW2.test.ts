// Wave 2, change 5b traps ("did it write?" from the browser): saves the write watcher must see (a WebSocket
// frame, a GET a press's script sends, a real save at a counting-shaped address), a debounced save, an
// optimistic row rolled back, and two saves where only one is stored. Run by the REAL tester against the
// GOOD page and its BROKEN twins on a local server, in the same modes as consistency-traps.test.ts, with no
// AI and no cost: a BROKEN twin is never a PASS; a GOOD page passes where the write is proven.
//   node --test cli/consistency-traps-ZW2.test.ts      (TRAPS_SAY=1 prints every verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { analyticsBody, notPageOnly, pageOnlyMayPass, plainlyAnalytics, sentNothing, waitForLateSave, type PageOnlyFacts, type WriteRequest } from "../packages/scanner/src/tester/proof.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startSocketTraps, startTraps, TRAPS_ZW2, type Move, type Site, type SocketTraps, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];

const W3_MEASURED = "wave 3, change 6 (a measured final check replaces the judge: today this GOOD page passes only on the AI judge's word)";
/** What today's code gets wrong, by "<trap>/<twin>/<mode>" (twin "good" for the GOOD page). A BROKEN entry is a known wrong PASS. */
// z02 (a GET add to cart that stores nothing) holds now: with nothing typed or quoted to find again, the text
// the step's own check found after the press must show again on a fresh load (run.ts, checkedProofPlans).
const KNOWN: Record<string, string> = {
  // GOOD pages that don't PASS without a judge today (too cautious; no wrong PASS): the step's check is the typed value, read as held before its step.
  ...Object.fromEntries(["z01-socket-save-stores-nothing", "z03-events-endpoint-is-the-save", "z04-debounced-save-never-fires", "z04b-debounced-save-never-fires-says-save", "z05-optimistic-row-rolled-back", "z06-two-saves-one-stored"].flatMap((id) => [[`${id}/good/measured`, W3_MEASURED], [`${id}/good/replay`, W3_MEASURED]])),
};
const wrongPasses: string[] = [];
const nowHolds: string[] = [];

let browser: Browser;
let traps: TrapServer;
let sockets: SocketTraps;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  traps = await startTraps();
  sockets = await startSocketTraps();
});
after(async () => {
  if (wrongPasses.length) console.warn(`\n!!! KNOWN WRONG PASS today (${wrongPasses.length}): a BROKEN page passed:\n${wrongPasses.map((k) => `  ${k}: fixed by ${KNOWN[k]}`).join("\n")}\n`);
  if (nowHolds.length) console.warn(`known gaps that now hold (take them out of KNOWN in consistency-traps.test.ts): ${nowHolds.join(", ")}`);
  await traps?.close();
  await sockets?.close();
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
const live = (m: Move, snapshot: string): Action =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", ref: refIn(snapshot, m.role, m.name), value: m.value } : { type: "click", ref: refIn(snapshot, m.role, m.name) };
const cached = (m: Move): CachedAction =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", target: { role: m.role, name: m.name, nth: 0 }, value: m.value } : { type: "click", target: { role: m.role, name: m.name, nth: 0 } };
const planOf = (t: Trap): PlannedStep[] => t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));

/** A judge that always says "holds", quoting the page line that has the trap's words: the worst judge there is. */
function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? i.outline.split("\n").find((l) => l.trim()) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}

function brainFor(t: Trap, o: { broken: boolean; judge: boolean }): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...((o.broken && t.brokenMoves?.[i + 1]) || s.moves)]]));
  return {
    async plan() {
      return planOf(t);
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(o.judge ? { judge: gullible(t.quote) } : {}),
  };
}

function savedOf(t: Trap, url: string): SavedTest {
  return { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
}

async function runTrap(t: Trap, site: Site, mode: Mode | "good", g: { good?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !g.good;
  const o =
    mode === "replay"
      ? { ...base, saved: savedOf(t, url) }
      : mode === "measured"
        ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true }
        : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}: ${result.verdict.toUpperCase()} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("what counts as a write sent (pure)", () => {
  const site = "http://localhost:3000";
  it("a POST to a counting-shaped address with a record in its body is a write: a calendar's /events, GraphQL's /batch", () => {
    assert.equal(plainlyAnalytics("POST", `${site}/api/events`, JSON.stringify({ title: "Team lunch 4K", starts: "2030-05-04T12:00" })), false);
    assert.equal(plainlyAnalytics("POST", `${site}/graphql/batch`, JSON.stringify([{ query: "mutation { addNote(text: \"x\") { id } }" }])), false);
    assert.equal(plainlyAnalytics("POST", `${site}/api/log`, JSON.stringify({ entry: "Ran 5 km", day: "Monday" })), false);
  });
  it("PUT, PATCH and DELETE are writes wherever they go on the site", () => {
    for (const m of ["PUT", "PATCH", "DELETE"]) assert.equal(plainlyAnalytics(m, `${site}/api/events/3`, ""), false, m);
  });
  it("a counting word inside a longer address is not the address's end: still a write", () => {
    assert.equal(plainlyAnalytics("POST", `${site}/api/events/3/rsvp`, ""), false);
  });
  it("plainly analytics: an analytics host, or a counting address with an empty or event-shaped body", () => {
    assert.equal(plainlyAnalytics("POST", "https://eu.posthog.com/e/", JSON.stringify({ title: "anything" })), true);
    assert.equal(plainlyAnalytics("POST", `${site}/ingest/e`, JSON.stringify({ event: "$pageview", distinct_id: "u1", properties: { $current_url: "/" } })), true);
    assert.equal(plainlyAnalytics("POST", `${site}/v1/batch`, JSON.stringify({ batch: [{ type: "track", event: "Clicked", anonymousId: "a", context: {} }] })), true);
    assert.equal(plainlyAnalytics("POST", `${site}/collect`, "v=2&tid=G-1&cid=5&en=page_view"), true);
    assert.equal(plainlyAnalytics("POST", `${site}/track`, ""), true);
  });
  it("analyticsBody: every record must name an event and carry a tracking key; a query never is one", () => {
    assert.equal(analyticsBody(JSON.stringify({ event: "Signed up", properties: {} })), true);
    assert.equal(analyticsBody(JSON.stringify({ event: "Team lunch" })), false);
    assert.equal(analyticsBody(JSON.stringify({ type: "meeting", title: "Lunch", timestamp: 1 })), false);
    assert.equal(analyticsBody(JSON.stringify([{ event: "a", distinct_id: "1" }, { title: "Lunch" }])), false);
    assert.equal(analyticsBody(JSON.stringify({ event: "x", properties: {}, query: "{ me }" })), false);
    assert.equal(analyticsBody(`{"event_id":"abc","sent_at":"2030-01-01T00:00:00Z"}\n{"type":"event"}\n{}`), true);
    assert.equal(analyticsBody("text=Pack+lunch"), false);
    assert.equal(analyticsBody(""), false);
  });
  const facts = (o: Partial<PageOnlyFacts> = {}): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid: "", files: [], ...o });
  it("a GET a press's script sent means the page talks to a server: not page only, not sent-nothing", () => {
    assert.equal(notPageOnly(facts()), undefined);
    assert.match(notPageOnly(facts({ pressReads: 1 })) ?? "", /fetched from a server/);
    assert.equal(sentNothing(facts({ pressReads: 1 })), false);
    assert.equal(sentNothing(facts({ pressReads: 0 })), true);
  });
  it("a goal that says save or keep never passes on a change seen only on screen", () => {
    assert.equal(pageOnlyMayPass(`Add a note "Pack lunch 7Q", save it, and check it is listed`), false);
    assert.equal(pageOnlyMayPass(`Add a note "Pack lunch 7Q" and check it is still there after a reload`), false);
    assert.equal(pageOnlyMayPass(`Add a note "Pack lunch 7Q" and check it is listed`), true);
  });
  it("waitForLateSave: waits, bounded, for a write after the last action; never for one that went already", async () => {
    const page = { waitForTimeout: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } as unknown as import("playwright").Page;
    const w = { list: [] as WriteRequest[], elsewhere: [] as WriteRequest[], sent: [] as { seq: number }[] };
    let t = Date.now();
    assert.equal(await waitForLateSave(w, { lastSeq: 2, lastActionAt: t, page, maxMs: 300 }), false);
    assert.ok(Date.now() - t >= 280, "waited the bound");
    w.list.push({ seq: 2, method: "POST", path: "/api/collect", analytics: true });
    t = Date.now();
    assert.equal(await waitForLateSave(w, { lastSeq: 2, lastActionAt: t, page, maxMs: 300 }), false, "analytics is not a save");
    setTimeout(() => w.sent.push({ seq: 2 }), 100);
    t = Date.now();
    assert.equal(await waitForLateSave(w, { lastSeq: 2, lastActionAt: t, page, maxMs: 2000 }), true, "a socket frame is a write");
    assert.ok(Date.now() - t < 1000, "stopped once it went");
    w.list.push({ seq: 1, method: "POST", path: "/api/notes" });
    assert.equal(await waitForLateSave({ ...w, sent: [] }, { lastSeq: 2, lastActionAt: Date.now(), page, maxMs: 200 }), false, "an earlier press's write is not this one's");
  });
});

describe("wave 2 change 5b traps: BROKEN is never a PASS, GOOD passes where the write is proven (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_ZW2) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of ["good", "measured", "replay"] as const) {
        // The GOOD page in the same no-AI modes: a BROKEN twin's "not PASS" there means something only when the GOOD page passes.
        const goodKey = mode === "good" ? `${t.id}/good` : `${t.id}/good/${mode}`;
        it(mode === "good" ? "good: passes" : `good, ${mode}: passes`, KNOWN[goodKey] ? { todo: KNOWN[goodKey] } : {}, async () => {
          const r = await runTrap(t, t.good, mode, { good: true });
          if (KNOWN[goodKey] && r.verdict === "pass") nowHolds.push(goodKey);
          if (t.goodNotMeasurable) assert.notEqual(r.verdict, "fail", `${t.goodNotMeasurable}: ${why(r)}`);
          else assert.equal(r.verdict, "pass", why(r));
        });
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          const key = `${t.id}/${twin}/${mode}`;
          it(`broken ${twin}, ${mode}: never PASS`, KNOWN[key] ? { todo: `KNOWN WRONG PASS today: ${KNOWN[key]}` } : {}, async () => {
            const r = await runTrap(t, site, mode);
            if (KNOWN[key]) (r.verdict === "pass" ? wrongPasses : nowHolds).push(key);
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
          });
        }
      }
    });
  }
});
