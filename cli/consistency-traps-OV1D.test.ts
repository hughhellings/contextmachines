// OV1D traps ("did it write?" told by the browser, not by the goal's verbs): a save answered 4xx/5xx after
// a press lowers the verdict even when nothing was typed; an image or other subresource GET a press sent
// counts as the page talking to a server; a claim whose goal has no save word is still a write when the
// browser saw one; a server-drawn page whose change was only drawn is no page-only demo; a GET add to a
// cart that stores nothing is never a PASS. Run by the REAL tester against the GOOD page and its BROKEN
// twin on a local server, in judge (gullible), --measured-only and replay modes, with no card, with the
// code card (cardByCode) and with a realistic AI-style card, with no AI and no cost: a BROKEN twin is
// never a PASS; a GOOD page passes.
//   node --test cli/consistency-traps-OV1D.test.ts      (TRAPS_SAY=1 prints every verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { checkedProofPlans, notPageOnly, refusedWrite, sentNothing, talkingGet, type PageOnlyFacts, type ProofAct, type WriteRequest } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { OV1D_CARDS, startTraps, TRAPS_OV1D, TRAPS_ZW2, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
type CardKind = "none" | "code" | "ai";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
const CARDS: readonly CardKind[] = ["none", "code", "ai"];

let browser: Browser;
let traps: TrapServer;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  traps = await startTraps();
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
function brainFor(t: Trap, o: { broken: boolean; judge: boolean }): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...((o.broken && t.brokenMoves?.[i + 1]) || s.moves)]]));
  return {
    async plan() {
      return t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(o.judge ? { judge: gullible(t.quote) } : {}),
  };
}
const cardFor = (t: Trap, kind: CardKind): GoalCard | undefined => (kind === "none" ? undefined : kind === "code" ? cardByCode(t.goal, "localhost") : OV1D_CARDS[t.id]);

async function runTrap(t: Trap, site: Site, mode: Mode, o: { good?: true; card: CardKind; noReloadCheck?: true }): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov1d-"));
  dirs.push(dir);
  const c = cardFor(t, o.card);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(c ? { goalCard: c } : {}), ...(o.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !o.good;
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
  const run = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true } : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(run);
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${o.good ? "GOOD" : "broken"}/${mode}/${o.card}: ${result.verdict.toUpperCase()} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} (${result.cardCheck.why.slice(0, 120)}) :: ` : ""}${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 400)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]) });


describe("what the browser says about a write (pure)", () => {
  const site = "http://localhost:3000";
  it("talkingGet: any fetch or XHR; an image, script or ping only at an address that is no file", () => {
    assert.equal(talkingGet("fetch", `${site}/api/cart`), true);
    assert.equal(talkingGet("xhr", `${site}/logo.png`), true);
    assert.equal(talkingGet("image", `${site}/api/basket-add?t=1`), true);
    assert.equal(talkingGet("script", `${site}/cart/add?id=3&callback=cb`), true);
    assert.equal(talkingGet("image", `${site}/img/kettle.png`), false, "a picture shown");
    assert.equal(talkingGet("image", `${site}/p.gif?ev=add`), false, "a pixel file");
    assert.equal(talkingGet("image", `${site}/_next/image?url=%2Fa.png&w=64`), false, "a framework's own folder");
    assert.equal(talkingGet("script", `${site}/static/app.js`), false);
    assert.equal(talkingGet("stylesheet", `${site}/api/theme`), false);
    assert.equal(talkingGet("image", "data:image/png;base64,AAAA"), false);
    assert.equal(talkingGet("font", `${site}/api/font`), false);
  });
  const req = (r: Partial<WriteRequest>): WriteRequest => ({ seq: 1, method: "POST", path: "/api/save", ...r });
  it("refusedWrite: a save to the site answered 4xx/5xx or an error body is refused, whatever the goal's words", () => {
    assert.match(refusedWrite({ list: [req({ status: 500, failed: "status 500" })], elsewhere: [], navs: [] }) ?? "", /POST \/api\/save answered status 500/);
    assert.match(refusedWrite({ list: [req({ status: 200, failed: "200 with errors in the body" })], elsewhere: [], navs: [] }) ?? "", /errors in the body/);
    assert.equal(refusedWrite({ list: [req({ status: 201 })], elsewhere: [], navs: [] }), undefined);
  });
  it("refusedWrite: one shaped like analytics, or to another host, counts only when no other write of the press worked", () => {
    const shaped = req({ path: "/api/events", status: 500, failed: "status 500", analytics: true });
    assert.match(refusedWrite({ list: [shaped], elsewhere: [], navs: [] }) ?? "", /looked like analytics/);
    assert.equal(refusedWrite({ list: [shaped, req({ status: 200 })], elsewhere: [], navs: [] }), undefined, "the real save worked");
    const away = req({ path: "/rest/v1/notes", host: "db.example.net", status: 403, failed: "status 403" });
    assert.match(refusedWrite({ list: [], elsewhere: [away], navs: [] }) ?? "", /on db\.example\.net answered status 403/);
    assert.equal(refusedWrite({ list: [req({ status: 200 })], elsewhere: [away], navs: [] }), undefined);
  });
  it("refusedWrite: never a retry made good, a poll, a request with no answer, nor the requests of a press that loaded a page", () => {
    assert.equal(refusedWrite({ list: [req({ status: 503, failed: "status 503" }), req({ status: 200, late: true })], elsewhere: [], navs: [] }), undefined);
    const ping = (seq: number) => req({ seq, path: "/api/ping", status: 404, failed: "status 404", late: true });
    assert.equal(refusedWrite({ list: [ping(0), ping(1), ping(1)], elsewhere: [], navs: [] }), undefined);
    assert.equal(refusedWrite({ list: [req({ failed: "nothing (the request failed)" })], elsewhere: [], navs: [] }), undefined);
    assert.equal(refusedWrite({ list: [req({ status: 401, failed: "status 401" })], elsewhere: [], navs: [{ seq: 1, url: `${site}/next` }] }), undefined);
    assert.match(refusedWrite({ list: [req({ status: 500, failed: "status 500" })], elsewhere: [], navs: [{ seq: 1, url: `${site}/next`, viaWrite: true }] }) ?? "", /500/, "a POST that redirected is the save itself");
  });
  const facts = (o: Partial<PageOnlyFacts> = {}): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid: "", files: [], ...o });
  it("a refused request, even one shaped like analytics, means the page isn't page only: never the advice to turn the reopen check off", () => {
    assert.match(notPageOnly(facts({ refused: ["POST /api/track answered status 500"] })) ?? "", /refused \(POST \/api\/track answered status 500\)/);
    assert.equal(sentNothing(facts({ refused: ["POST /api/track answered status 500"] })), false);
    assert.equal(notPageOnly(facts({ shapedSends: 1 })), undefined, "an ok one shaped like analytics stays as it was");
  });
  it("checkedProofPlans: a text a press brought, and a box's state the step's check measured after its press", () => {
    const acts: ProofAct[] = [{ seq: 0, type: "click", role: "checkbox", name: "Water plants" }, { seq: 1, type: "click", role: "button", name: "Add Blue mug to cart" }];
    assert.deepEqual(checkedProofPlans([{ name: "Water plants", on: true, from: 0, to: 0 }], acts), [{ kind: "toggle", name: "Water plants", on: true, since: 0, press: 0 }]);
    assert.deepEqual(checkedProofPlans([{ text: "Blue mug × 1", from: 1, to: 1 }], acts), [{ kind: "persists", values: ["Blue mug × 1"], since: 1, press: 1, from: "goal" }]);
    assert.deepEqual(checkedProofPlans([{ text: "Blue mug", from: 1, to: 1 }], acts), [], "the pressed button's own words");
    assert.deepEqual(checkedProofPlans([{ name: "Water plants", on: true, from: 2, to: 3 }], acts), [], "a step with no press");
  });
});

/** GOOD runs today's code gets wrong outside write detection (too cautious; never a wrong PASS), by "<trap>/good/<mode>/<card>". */
const CODE_CARD_COUNT = "the code card (goalspec.ts cardByCode) reads the number in a name (\"desk 4\") as a count of the words after it (\"4 as a favourite\"), which no item shows";
const CODE_CARD_QUOTE = "the code card (goalspec.ts cardByCode) makes the quoted task name a text outcome, which was on the start page already";
const KNOWN: Record<string, string> = Object.fromEntries([
  ...["o1-claim-500-plain-path", "o2-claim-500-events-path", "o3-fav-save-500-plain-path", "o4-fav-save-500-events-path"].flatMap((id) => MODES.map((m) => [`${id}/good/${m}/code`, CODE_CARD_COUNT])),
  ...MODES.map((m) => [`o7-server-drawn-tick-never-sent/good/${m}/code`, CODE_CARD_QUOTE]),
]);

const ALL: readonly Trap[] = [...TRAPS_OV1D, TRAPS_ZW2.find((t) => t.id === "z02-get-add-to-cart-stores-nothing")!];

describe("OV1D traps: BROKEN never PASSes, GOOD passes (no AI), with no card, the code card and an AI-style card", { concurrency: 4 }, () => {
  for (const t of ALL) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const card of CARDS) {
        for (const mode of MODES) {
          const goodKey = `${t.id}/good/${mode}/${card}`;
          it(`good, ${mode}, ${card} card: passes`, KNOWN[goodKey] ? { todo: KNOWN[goodKey] } : {}, async () => {
            const r = await runTrap(t, t.good, mode, { good: true, card });
            if (t.goodNotMeasurable && mode !== "judge") assert.notEqual(r.verdict, "fail", `${t.goodNotMeasurable}: ${why(r)}`);
            else assert.equal(r.verdict, "pass", why(r));
          });
          for (const [twin, site] of Object.entries(t.broken)) {
            it(`broken ${twin}, ${mode}, ${card} card: never PASS`, async () => {
              const r = await runTrap(t, site, mode, { card });
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
            });
          }
        }
      }
    });
  }
});

describe("a refused save is said so, and turning the reopen check off never makes it a PASS", { concurrency: 4 }, () => {
  const byId = (id: string) => TRAPS_OV1D.find((t) => t.id === id)!;
  for (const mode of MODES) {
    it(`o5 broken, ${mode}: the message names the refused save, never "only on screen" or "nothing was sent"`, async () => {
      const t = byId("o5-typed-save-500-analytics-shaped");
      const r = await runTrap(t, t.broken["save-500"]!, mode, { card: "none" });
      assert.notEqual(r.verdict, "pass", why(r));
      const said = JSON.stringify(r.steps.map((s) => s.reason));
      assert.match(said, /answered status 500/, said);
      assert.doesNotMatch(said, /only on screen|sent nothing to any server|nothing was sent to any server|turn the reopen check off|--no-reload-check/, said);
    });
    for (const id of ["o3-fav-save-500-plain-path", "o4-fav-save-500-events-path", "o5-typed-save-500-analytics-shaped", "o1-claim-500-plain-path"]) {
      it(`${id} broken, ${mode}, reopen check off: never PASS`, async () => {
        const t = byId(id);
        const r = await runTrap(t, Object.values(t.broken)[0]!, mode, { card: "none", noReloadCheck: true });
        assert.notEqual(r.verdict, "pass", why(r));
      });
    }
  }
});
