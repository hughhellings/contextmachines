// A judged verdict counts only when the AI judge gives it twice from the same page reading (judgetwice.ts):
// agreement keeps the verdict, a disagreement is NOT SURE saying the two judgements differed, a first
// "not sure" is never asked again, and a replay with the same answers gives the same verdict every time.
// Never a lift: nothing here turns anything into a PASS.
//   node --test cli/judge-twice.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { judgedOutcome, secondLookWanted, type JudgedOutcome } from "../packages/scanner/src/tester/judge.ts";
import { agreedOutcome, confirmJudged, decides, HOLDS_THEN_UNSURE, judgedTwice, judgeOnlyUnsure, JUDGEMENTS_DIFFERED, unsureSaid } from "../packages/scanner/src/tester/judgetwice.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { JudgeAnswer, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const H: JudgedOutcome = { verdict: "holds", reason: "the total is the sum" };
const F: JudgedOutcome = { verdict: "fails", reason: "the total is wrong" };
const N: JudgedOutcome = { verdict: "not_sure", reason: "the AI judge wasn't sure: can't tell" };

describe("two judgements of one reading", () => {
  it("agreeing keep the first; differing are not sure, saying both", () => {
    assert.deepEqual(agreedOutcome(H, { ...H, reason: "other words" }), H);
    assert.deepEqual(agreedOutcome(F, F), F);
    for (const [a, b] of [[H, N], [H, F], [F, H], [F, N]] as const) {
      const out = agreedOutcome(a, b);
      assert.equal(out.verdict, "not_sure", `${a.verdict} then ${b.verdict}`);
      assert.ok(out.reason.startsWith(JUDGEMENTS_DIFFERED), out.reason);
      assert.match(out.reason, /the first said .* the second said /);
    }
  });
  it("a disagreement never asks for a second look with a picture (that could lift it)", () => {
    assert.equal(secondLookWanted({ ...agreedOutcome(H, N), image: false }), false);
  });
  it("a holds and a not sure read as no more than a not sure; a disagreement with a fails never does", () => {
    for (const [a, b] of [[H, N], [N, H]] as const) {
      const out = agreedOutcome(a, b);
      assert.ok(out.reason.startsWith(HOLDS_THEN_UNSURE), out.reason);
      assert.equal(judgeOnlyUnsure(out.reason), true);
      assert.equal(judgeOnlyUnsure(`no save was seen sent to the site after the typing; ${out.reason}`, true), true);
      assert.equal(unsureSaid(`no save was seen; ${out.reason}`), out.reason, "said in full, never cut inside");
    }
    assert.equal(judgeOnlyUnsure(N.reason), true);
    assert.equal(unsureSaid(`no save was seen; ${N.reason}`), "can't tell");
    for (const [a, b] of [[H, F], [F, H], [F, N]] as const) {
      const out = agreedOutcome(a, b);
      assert.ok(!out.reason.startsWith(HOLDS_THEN_UNSURE), out.reason);
      assert.equal(judgeOnlyUnsure(out.reason), false, `${a.verdict} then ${b.verdict}`);
      assert.equal(judgeOnlyUnsure(out.reason, true), false, `${a.verdict} then ${b.verdict}`);
    }
    // TRAP: a judgement's own words inside a disagreement with a fails never make it a not sure.
    const tricky = agreedOutcome({ verdict: "fails", reason: "the total is wrong; the AI judge wasn't sure: maybe" }, H);
    assert.equal(judgeOnlyUnsure(tricky.reason, true), false, tricky.reason);
    assert.equal(judgeOnlyUnsure("the AI judge said it doesn't hold"), false);
  });
  it("only holds and fails decide", () => {
    assert.equal(decides(H), true);
    assert.equal(decides(F), true);
    assert.equal(decides(N), false);
  });
});

describe("asking twice", () => {
  const scripted = (answers: JudgedOutcome[]) => {
    let asked = 0;
    return { ask: async () => answers[asked++]!, get asked() { return asked; } };
  };
  it("a first not sure is asked once only", async () => {
    const s = scripted([N, H]);
    const r = await judgedTwice(() => s.ask(), (a) => a);
    assert.equal(r.asks, 1);
    assert.equal(s.asked, 1);
    assert.deepEqual(r.out, N);
  });
  it("a first holds or fails is asked again; only agreement counts", async () => {
    for (const [answers, want] of [[[H, H], "holds"], [[F, F], "fails"], [[H, N], "not_sure"], [[H, F], "not_sure"], [[F, N], "not_sure"]] as const) {
      const s = scripted([...answers]);
      const r = await judgedTwice(() => s.ask(), (a) => a);
      assert.equal(r.asks, 2);
      assert.equal(s.asked, 2);
      assert.equal(r.out.verdict, want, answers.map((a) => a.verdict).join(","));
    }
  });
  it("a second ask that doesn't answer is not sure, never the first alone", async () => {
    const r = await confirmJudged({ answer: "first", out: H }, async () => { throw new Error("timed out"); }, () => H);
    assert.equal(r.out.verdict, "not_sure");
    assert.match(r.out.reason, /asked a second time .* didn't answer: timed out/);
    assert.equal(r.answer, "first");
  });
  it("the machine check is the same on both: a second holds with no quotes is no agreement", async () => {
    const outline = "- paragraph: Total £5.00";
    const answers: JudgeAnswer[] = [{ verdict: "holds", reasoning: "sum", evidence: ["Total £5.00"] }, { verdict: "holds", reasoning: "sum", evidence: [] }];
    let k = 0;
    const r = await judgedTwice(async () => answers[k++]!, (a) => judgedOutcome(a, outline, false));
    assert.equal(r.out.verdict, "not_sure");
    assert.match(r.out.reason, /quoted nothing/);
  });
});

// End to end: a judged step on a page, the real tester, a fake judge.
let browser: Browser;
let server: Server;
let base = "";
const dirs: string[] = [];
const BASKET = "<!doctype html><meta charset=\"utf-8\"><title>Basket</title><h1>Basket</h1><ul><li>Tea £2.00</li><li>Cake £3.00</li></ul><p>Total £5.00</p>";
before(async () => {
  browser = await launch();
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(BASKET);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  server?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-judge-twice-"));
  dirs.push(d);
  return d;
};

const GOAL = "check the basket total is right";
const CLAIM = "The basket total equals the sum of the two items";
const STEP: PlannedStep = { title: "Check the total", intent: "Look at the basket's total.", check: { kind: "judged", claim: CLAIM } };
const holds: JudgeAnswer = { verdict: "holds", reasoning: "Tea and cake add up to the total shown.", evidence: ["Total £5.00"] };
const fails: JudgeAnswer = { verdict: "fails", reasoning: "The total isn't the sum.", evidence: ["Total £5.00"] };
const unsure: JudgeAnswer = { verdict: "not_sure", reasoning: "Can't tell what is in the basket.", evidence: [] };

/** A brain whose step judge says `answers` in turn (the last one again after them); the goal judge, when asked, holds. */
function brainOf(answers: JudgeAnswer[], asked: JudgeInput[]): TesterBrain {
  let k = 0;
  return {
    async plan() { return [STEP]; },
    async decide() { return { type: "done" }; },
    async judge(input: JudgeInput) {
      if (input.done) return holds;
      asked.push(input);
      return answers[Math.min(k++, answers.length - 1)]!;
    },
  };
}
const saved = (): SavedTest => ({ version: 1, goal: GOAL, url: `${base}/`, savedAt: new Date(0).toISOString(), steps: [{ ...STEP, actions: [] }] } as unknown as SavedTest);
const run = (answers: JudgeAnswer[], asked: JudgeInput[], replay = false) =>
  runTest({ goal: GOAL, url: `${base}/`, dir: dir(), browser, brain: brainOf(answers, asked), checkWaitMs: 500, noMedia: true, on: () => {}, ...(replay ? { saved: saved() } : {}) }).then((r) => r.result);
const why = (r: Awaited<ReturnType<typeof run>>) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, r: s.reason, j: s.judged })), null, 1);

describe("a judged step, end to end", () => {
  it("two agreeing holds pass it, labelled judged; both asks had the same reading", async () => {
    const asked: JudgeInput[] = [];
    const r = await run([holds, holds], asked);
    assert.equal(r.verdict, "pass", why(r));
    assert.ok(r.steps[0]!.judged, "a judged pass says so");
    assert.equal(asked.length, 2);
    assert.deepEqual(asked[1], asked[0], "the second ask is sent the same page reading");
  });
  it("holds then not sure is NOT SURE, saying the two judgements differed", async () => {
    const asked: JudgeInput[] = [];
    const r = await run([holds, unsure], asked);
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps[0]!.reason ?? "", new RegExp(JUDGEMENTS_DIFFERED));
    assert.equal(asked.length, 2, "no second look with a picture after a disagreement");
  });
  it("holds then fails is NOT SURE, never a FAIL or a PASS", async () => {
    const asked: JudgeInput[] = [];
    const r = await run([holds, fails], asked);
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps[0]!.reason ?? "", new RegExp(JUDGEMENTS_DIFFERED));
  });
  it("two agreeing fails are the FAIL", async () => {
    const asked: JudgeInput[] = [];
    const r = await run([fails, fails], asked);
    assert.equal(r.verdict, "fail", why(r));
  });
  it("a first not sure is asked once (no picture can go: none is taken in this run)", async () => {
    const asked: JudgeInput[] = [];
    const r = await run([unsure, holds], asked);
    assert.equal(r.verdict, "not_sure", why(r));
    assert.equal(asked.length, 1, "a first not sure is never asked again");
  });
  it("a replay with the same answers gives the same verdict and reason every time", async () => {
    for (const [answers, want] of [[[holds, unsure], "not_sure"], [[holds, holds], "pass"]] as const) {
      const seen: string[] = [];
      for (let i = 0; i < 3; i++) {
        const asked: JudgeInput[] = [];
        const r = await run([...answers], asked, true);
        assert.equal(r.verdict, want, why(r));
        seen.push(`${r.verdict}|${r.steps[0]!.reason ?? ""}`);
      }
      assert.equal(new Set(seen).size, 1, seen.join("\n"));
    }
  });
});
