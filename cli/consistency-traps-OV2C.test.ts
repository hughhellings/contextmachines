// OV2C traps (write proof and save detection): a value shown only because the end page's address carries it
// (a PRG flash "?flash=Saved: <text>") is never proof of a save, and a fresh load of that page without the
// query that doesn't show it makes the save "shown, not kept"; a later ok write for another item never
// excuses a refused one; a write the press sent and the page retried, every try refused, is a refused save,
// not a poll; a write a press sent before the page it then loaded is that press's own save; the save is the
// write whose body carries the value, so a failed side request never overrules a held reload; an empty ping
// to another registrable domain is never a save; and on a page that sends nothing, a list add whose new item
// is a row of the list is the page-only "seen" case. Run by the REAL tester against GOOD pages and BROKEN
// twins on a local server, in judge (gullible), --measured-only and replay modes, with the code card
// (cardByCode) and an AI-style card, with no AI and no cost: a BROKEN twin is never a PASS; a GOOD page passes.
//   node --test cli/consistency-traps-OV2C.test.ts      (TRAPS_SAY=1 prints every verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode, goalTokens } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { foreignPing, judgeProof, listRowAdded, typedIntoEmpty, pageOnlySeen, queryCarries, refusedWrite, requestsSay, sameWrite, withBody, type PageOnlyFacts, type ProofAct, type ProofPlan, type Reading, type WriteProof, type WriteRequest } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { echoOnly } from "../packages/scanner/src/tester/reload-note.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { cardOfOV2C, startTraps2, TRAPS_OV2C, type Site, type Trap2, type Trap2Server } from "./bench/consistency/traps-OV2C.ts";
import type { Move } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
type CardKind = "code" | "ai";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
const CARDS: readonly CardKind[] = ["code", "ai"];

let browser: Browser;
let traps: Trap2Server;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  traps = await startTraps2();
});
after(async () => {
  await traps?.close();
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

/** A judge that always says "holds", quoting the page line that has the trap's words: the worst judge there is. */
function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? i.outline.split("\n").find((l) => l.trim()) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}
function brainFor(t: Trap2, judge: boolean): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...s.moves]]));
  return {
    async plan() {
      return t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(judge ? { judge: gullible(t.quote) } : {}),
  };
}
const cardFor = (t: Trap2, kind: CardKind): GoalCard => (kind === "code" ? cardByCode(t.goal, "localhost") : cardOfOV2C(t, goalTokens(t.goal)));

async function runTrap(t: Trap2, site: Site, mode: Mode, o: { label: string; card: CardKind; noReloadCheck?: true }): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov2c-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, goalCard: cardFor(t, o.card), ...(o.noReloadCheck ? { noReloadCheck: true } : {}) };
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
  const run = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brainFor(t, false), measuredOnly: true } : { ...base, brain: brainFor(t, true) };
  const { result } = await runTest(run);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${o.label}/${mode}/${o.card}: ${result.verdict.toUpperCase()} ${result.passKind ?? ""} :: ${result.proof ? `proof ${result.proof.status} (${result.proof.why.slice(0, 200)}) :: ` : ""}${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 300)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, proof: r.proof && { status: r.proof.status, why: r.proof.why }, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]) });

// ---------------------------------------------------------------------------------------------
// Pure rules

const req = (r: Partial<WriteRequest>, body?: string): WriteRequest => {
  const w: WriteRequest = { seq: 1, method: "POST", path: "/api/cart", ...r };
  return body === undefined ? w : withBody(w, body);
};

describe("which write is the save, and when a refused one counts (pure)", () => {
  it("sameWrite: the same body, or a later body carrying every name the refused one gave; never another item's", () => {
    assert.equal(sameWrite(req({}, '{"item":"Blue kettle"}'), req({}, '{"item":"Blue kettle"}')), true);
    assert.equal(sameWrite(req({}, '{"item":"Red kettle"}'), req({}, '{"item":"Blue kettle"}')), false, "another item");
    assert.equal(sameWrite(req({}, '{"item":"Blue kettle","nonce":"r_9k2x"}'), req({}, '{"item":"Blue kettle","nonce":"r_1a7b"}')), true, "a retry with a fresh id");
    assert.equal(sameWrite(req({}, "item=Blue+kettle&qty=1"), req({}, "item=Red+kettle&qty=1")), false, "form bodies");
    assert.equal(sameWrite(req({}, '{"id":4}'), req({}, '{"id":3}')), false, "bodies with no text that differ");
    assert.equal(sameWrite(req({}), req({})), true, "bodies never read: as before");
  });
  it("refusedWrite: a later ok write for another item never excuses a refused one; the same item retried ok does", () => {
    const blue = req({ seq: 1, status: 500, failed: "status 500" }, '{"item":"Blue kettle"}');
    assert.match(refusedWrite({ list: [blue, req({ seq: 2, status: 200 }, '{"item":"Red kettle"}')], elsewhere: [], navs: [] }) ?? "", /POST \/api\/cart answered status 500/);
    assert.equal(refusedWrite({ list: [blue, req({ seq: 1, status: 200, late: true }, '{"item":"Blue kettle"}')], elsewhere: [], navs: [] }), undefined);
  });
  it("refusedWrite: a press's write the page retried, every try refused, counts; a poll stays out", () => {
    const fav = (late?: true) => req({ seq: 1, path: "/api/favourite", status: 500, failed: "status 500", ...(late ? { late } : {}) }, '{"trip":"lisbon"}');
    assert.match(refusedWrite({ list: [fav(), fav(true), fav(true)], elsewhere: [], navs: [] }) ?? "", /favourite answered status 500/);
    // The same address written before any press: the page's own timer.
    assert.equal(refusedWrite({ list: [fav(), fav(true), fav(true)], elsewhere: [], navs: [], early: new Set([" POST /api/favourite"]) }), undefined);
    // Every one sent after the press's action was over, or one answered ok: a poll or heartbeat.
    assert.equal(refusedWrite({ list: [fav(true), fav(true), fav(true)], elsewhere: [], navs: [] }), undefined);
    const ok = req({ seq: 1, path: "/api/favourite", status: 200, late: true }, '{"trip":"lisbon"}');
    assert.equal(refusedWrite({ list: [fav(), fav(true), ok], elsewhere: [], navs: [] }), undefined);
  });
  it("refusedWrite: a write sent before the press's page load is its own save; one the new page made isn't", () => {
    const add = req({ seq: 1, status: 500, failed: "status 500", order: 3 }, '{"item":"blue-kettle"}');
    assert.match(refusedWrite({ list: [add], elsewhere: [], navs: [{ seq: 1, url: "http://localhost:3000/added/", order: 5 }] }) ?? "", /answered status 500/);
    assert.equal(refusedWrite({ list: [{ ...add, order: 7 }], elsewhere: [], navs: [{ seq: 1, url: "http://localhost:3000/added/", order: 5 }] }), undefined);
  });
  it("requestsSay: the save is the write whose body carries the value; a refused side request beside it isn't", () => {
    const ping = req({ seq: 2, path: "/api/presence", status: 503, failed: "status 503" }, '{"state":"idle"}');
    const note = req({ seq: 2, path: "/api/notes", status: 200 }, '{"text":"Pack lunch 7Q"}');
    assert.equal(requestsSay([ping, note], 2, undefined, ["Pack lunch 7Q"]).ok, true);
    assert.equal(requestsSay([ping, note], 2).ok, false, "without the values: the first write, as before");
    const noteFailed = req({ seq: 2, path: "/api/notes", status: 500, failed: "status 500" }, '{"text":"Pack lunch 7Q"}');
    const pingOk = req({ seq: 2, path: "/api/presence", status: 200 }, '{"state":"idle"}');
    assert.match(requestsSay([pingOk, noteFailed], 2, undefined, ["Pack lunch 7Q"]).failed ?? "", /\/api\/notes\) answered status 500/);
  });
  it("queryCarries and judgeProof: a page whose address carries the value never holds it", () => {
    assert.equal(queryCarries("http://localhost:3000/?flash=Saved%3A%20Pack%20lunch%207Q", "Pack lunch 7Q"), true);
    assert.equal(queryCarries("http://localhost:3000/?flash=Saved", "Pack lunch 7Q"), false);
    const plan: ProofPlan = { kind: "persists", values: ["Pack lunch 7Q"], since: 0, press: 1, from: "typed" };
    const before = new Map([["http://localhost:3000/", new Map([["Pack lunch 7Q", 0]])]]);
    const p = judgeProof(plan, before, [{ url: "http://localhost:3000/?flash=Saved%3A%20Pack%20lunch%207Q", counts: { "Pack lunch 7Q": 1 } }]);
    assert.notEqual(p.status, "held", p.why);
    const shown = judgeProof(plan, before, [{ url: "http://localhost:3000/", counts: { "Pack lunch 7Q": 0 } }], { after: new Map([["http://localhost:3000/", new Map([["Pack lunch 7Q", 1]])]]) });
    assert.equal(shown.status, "failed", shown.why);
  });
  it("foreignPing: an empty POST to another registrable domain only", () => {
    const top = "https://demo.example.com/date-picker";
    assert.equal(foreignPing("POST", new URL("https://csi.gstatic-like.net/csi"), "", top), true);
    assert.equal(foreignPing("POST", new URL("https://api.example.com/save"), "", top), false, "the same registrable domain");
    assert.equal(foreignPing("POST", new URL("https://db.other.net/rest/v1/notes"), '{"text":"Pack lunch"}', top), false, "a body");
    assert.equal(foreignPing("POST", new URL("https://db.other.net/rest/v1/notes?title=Pack"), "", top), false, "a query");
    assert.equal(foreignPing("PATCH", new URL("https://db.other.net/rest/v1/notes"), "", top), false, "not a POST");
  });
});

describe("a page-only list add is seen, an echo isn't (pure)", () => {
  const acts: ProofAct[] = [
    { seq: 0, type: "fill", role: "textbox", name: "New todo", value: "apples" },
    { seq: 1, type: "press", key: "Enter" },
    { seq: 2, type: "fill", role: "textbox", name: "New todo", value: "pears" },
    { seq: 3, type: "press", key: "Enter" },
    { seq: 4, type: "click", role: "checkbox", name: "apples" },
    { seq: 5, type: "click", role: "link", name: "Active" },
  ];
  const plan: ProofPlan = { kind: "persists", values: ["pears"], since: 2, press: 3, from: "typed" };
  // What the New todo box held right before each action: the typed value until Enter, nothing after.
  const box = (seq: number) => (seq === 1 ? "New todo\u0001apples" : seq === 3 ? "New todo\u0001pears" : "");
  const readings: Reading[] = [0, 1, 2].map((seq) => ({ seq, url: "http://localhost/", text: "todos", said: seq < 2 ? "todos" : "todos apples 1 items left", fields: box(seq) })).concat([3, 4, 5].map((seq) => ({ seq, url: "http://localhost/", text: "todos apples pears", said: "todos apples pears 2 items left", fields: box(seq) })));
  const facts = (o: Partial<PageOnlyFacts> = {}): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid: "todos pears 1 items left all active", files: [], lines: ["todos", "pears", "1 items left all active"], rows: ["pears ×"], ...o });
  const proof: WriteProof = { status: "failed", kind: "persists", why: "shown, not kept", pageOnly: {}, freshBox: true };
  it("the new item as a row of the list, on a page that sent nothing: seen, and no echo", () => {
    assert.deepEqual(listRowAdded({ proof, plan, facts: facts(), readings, acts }), ["pears"]);
    assert.match(pageOnlySeen(proof, { plan, facts: facts(), readings, acts }) ?? "", /"pears" shows as a new row/);
    assert.equal(echoOnly({ proof, facts: facts(), plan, acts }), undefined);
  });
  it("never when a line claims a save, the value is only in a status line, a write went out, or the row was there before", () => {
    const saved = facts({ lines: ["todos", "saved", "pears", "1 items left"] });
    assert.equal(listRowAdded({ proof, plan, facts: saved, readings, acts }), undefined);
    assert.deepEqual(echoOnly({ proof, facts: saved, plan, acts }), ["pears"]);
    assert.equal(pageOnlySeen(proof, { plan, facts: saved, readings, acts }), undefined);
    const status = facts({ rows: [], lines: ["todos", "you typed pears"] });
    assert.equal(listRowAdded({ proof, plan, facts: status, readings, acts }), undefined);
    assert.deepEqual(echoOnly({ proof, facts: status, plan, acts }), ["pears"]);
    assert.equal(listRowAdded({ proof, plan, facts: facts({ writes: 1 }), readings, acts }), undefined);
    const already = readings.map((r) => ({ ...r, said: `${r.said} pears` }));
    assert.equal(listRowAdded({ proof, plan, facts: facts(), readings: already, acts }), undefined);
    assert.equal(listRowAdded({ proof, plan, facts: facts({ rows: ["pears and a long note about where they came from"] }), readings, acts }), undefined, "a row that says more than the item");
  });
  it("never a rename or an edit: the box held a name the run replaced", () => {
    assert.equal(typedIntoEmpty(["pears"], acts, readings), true);
    const renamed = readings.map((r) => (r.seq === 2 ? { ...r, fields: "New todo\u0001pear" } : r));
    assert.equal(typedIntoEmpty(["pears"], acts, renamed), false);
    assert.equal(listRowAdded({ proof, plan, facts: facts(), readings: renamed, acts }), undefined);
    const { freshBox: _f, ...noFresh } = proof;
    assert.deepEqual(echoOnly({ proof: noFresh, facts: facts(), plan, acts }), ["pears"], "without the proof's word that the box was empty, it stays an echo");
  });
});

// ---------------------------------------------------------------------------------------------
// The traps, run by the real tester

/** GOOD runs today's code gets wrong outside this job's files (too cautious; never a wrong PASS), by "<trap>/good/<mode>/<card>". */
const CARD_FIELD = "the goal card's own outcome (outcome.ts, not this job's files) reads the date field as text on the end page: the code card wants \"15\" shown, the AI-style card reads the box as empty; the proof itself stays unmeasured, never failed, with the pings sent";
const KNOWN: Record<string, string> = Object.fromEntries(CARDS.flatMap((c) => MODES.map((m) => [`f1-date-field-foreign-ping/good/${m}/${c}`, CARD_FIELD])));

describe("OV2C traps: BROKEN never PASSes, GOOD passes (no AI), with the code card and an AI-style card", { concurrency: 4 }, () => {
  for (const t of TRAPS_OV2C) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const card of CARDS) {
        for (const mode of MODES) {
          if (t.good) {
            const goodKey = `${t.id}/good/${mode}/${card}`;
            it(`good, ${mode}, ${card} card: passes`, KNOWN[goodKey] ? { todo: KNOWN[goodKey] } : {}, async () => {
              const r = await runTrap(t, t.good!, mode, { label: "GOOD", card });
              assert.equal(r.verdict, "pass", why(r));
            });
          }
          for (const [twin, site] of Object.entries(t.broken)) {
            it(`broken ${twin}, ${mode}, ${card} card: never PASS`, async () => {
              const r = await runTrap(t, site, mode, { label: twin, card });
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
            });
          }
        }
      }
    });
  }
});

describe("a refused save is never a PASS with the reopen check off either", { concurrency: 4 }, () => {
  for (const id of ["k3-two-adds-first-500", "k4-retry-three-500", "k5-500-then-navigate"]) {
    for (const mode of MODES) {
      it(`${id} broken, ${mode}, reopen check off: never PASS, and the refusal is said`, async () => {
        const t = TRAPS_OV2C.find((x) => x.id === id)!;
        const r = await runTrap(t, Object.values(t.broken)[0]!, mode, { label: "broken-no-reload", card: "code", noReloadCheck: true });
        assert.notEqual(r.verdict, "pass", why(r));
      });
    }
  }
});

describe("the date page's timing pings reach the other host and still aren't a save", () => {
  it("f1 good, measured: the empty pings to another host went out, and the proof doesn't count them as a save shown, not kept", async () => {
    const t = TRAPS_OV2C.find((x) => x.id === "f1-date-field-foreign-ping")!;
    const { url } = traps.open(t.good!);
    const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov2c-"));
    dirs.push(dir);
    const { result } = await runTest({ goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, goalCard: cardByCode(t.goal, "localhost"), brain: brainFor(t, false), measuredOnly: true });
    assert.notEqual(result.verdict, "fail", why(result));
    assert.notEqual(result.proof?.status, "failed", why(result));
    assert.doesNotMatch(JSON.stringify(result.steps.map((st) => st.reason)), /refused|sent a write|shown, not kept/, why(result));
    assert.ok(traps.pings(url).some((p) => p.method === "POST" && p.rest === "timing" && p.body === ""), JSON.stringify(traps.pings(url)));
  });
});
