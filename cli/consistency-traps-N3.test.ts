// Wave 1b of the same-test-same-answer plan: one plan shape (run.ts foldLooks). The same goal planned as
// "open it; then look" and as one step that does both must get the same verdict, on a GOOD page (PASS)
// and its BROKEN twin (never PASS); a fold keeps every check of the steps it joins, and a look is never
// folded into a step that types, saves, buys or deletes (the critic's "no fold into a write" guard).
// Runs the REAL tester against the trap pages of bench/consistency/traps.ts, with no AI and no cost.
//   node --test cli/consistency-traps-N3.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { readSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { foldLooks, foldsInto, onlyLooks, runTest, sameCheck } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

const trap = (id: string): Trap => TRAPS.find((t) => t.id === id) ?? assert.fail(`no trap ${id}`);
const plain = (t: Trap): PlannedStep[] => t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));

/** The same goals planned as one step that opens and looks (the shape a planner also writes), with its moves. */
const ONE_STEP: Record<string, { step: PlannedStep; moves: Move[] }> = {
  "t11a-split-look-on-a-book": {
    step: { title: "Open Quiet Hills and check its price", intent: `Click the "Quiet Hills" link in the list of books and look at the price on its page.`, check: { kind: "text_visible", text: "£45.17" } },
    moves: [{ do: "click", role: "link", name: "Quiet Hills" }],
  },
};

describe("foldLooks: one plan shape, no check lost (pure)", () => {
  it("folds a trailing look into the press before it, keeping that step's check as one it must also meet", () => {
    const t = trap("t11a-split-look-on-a-book");
    const { steps, folded } = foldLooks(plain(t), t.goal);
    assert.equal(folded, 1);
    assert.equal(steps.length, 1);
    assert.deepEqual(steps[0]!.check, t.steps[1]!.check);
    assert.deepEqual(steps[0]!.also, [t.steps[0]!.check]);
    assert.match(steps[0]!.intent, /Quiet Hills.*Then: Look at the book's page/);
  });
  it("drops a duplicate check only inside the folded pair", () => {
    const c = { kind: "text_visible", text: "£12.50" } as const;
    const { steps } = foldLooks([{ title: "Open the Blue mug", intent: "Click the Blue mug link.", check: c }, { title: "Confirm the price", intent: "Look at the price and confirm it is £12.50.", check: { ...c } }]);
    assert.equal(steps.length, 1);
    assert.equal(steps[0]!.also, undefined);
  });
  it("never drops a duplicate across steps with an action between them (two saves each answering 'Saved')", () => {
    const saved = { kind: "text_visible", text: "Saved" } as const;
    const plan: PlannedStep[] = [
      { title: "Save note A", intent: `Type "A" into the Note box and press Save.`, check: saved },
      { title: "Save note B", intent: `Type "B" into the Note box and press Save.`, check: saved },
    ];
    assert.deepEqual(foldLooks(plan).steps, plan);
  });
  it("never folds a look into a step that types and saves (guard: no fold into a write)", () => {
    const t = trap("t11c-no-fold-into-a-save");
    assert.equal(foldLooks(plain(t), t.goal).folded, 0);
    assert.equal(foldsInto(plain(t)[0]!), false);
  });
  for (const [title, intent] of [
    ["Buy the mug", "Press the Buy button on the mug's page."],
    ["Delete the draft", `Press "Delete Old draft" beside the draft.`],
    ["Submit the form", "Press Submit."],
    ["Book the table", "Press Book for 7pm."],
    ["Sign in", "Sign in with the test account."],
    ["Upload the file", "Upload report.csv."],
  ] as const) {
    it(`never folds into "${title}"`, () => {
      const prev: PlannedStep = { title, intent, check: { kind: "text_visible", text: "Done" } };
      const look: PlannedStep = { title: "Confirm the result", intent: "Look at the page and confirm it says Done.", check: { kind: "text_visible", text: "Done" } };
      assert.equal(foldLooks([prev, look]).folded, 0);
    });
  }
  it("a last step that does something is not a look, whatever its first word", () => {
    for (const [title, intent] of [
      ["Check the terms box", "Check the terms checkbox."],
      ["Check the order", "Check out the order."],
      ["Confirm deletion", "Confirm the deletion."],
      ["Confirm the order", "Press Confirm to place the order."],
      ["Review the results", "Review the results and click the first one."],
    ] as const)
      assert.equal(onlyLooks({ title, intent }), false, title);
    assert.equal(onlyLooks({ title: "Confirm the book's price", intent: "Look at the book's page and confirm its price is £45.17." }), true);
  });
  it("never folds a judged look (it stays on its own step, as the judged rules want)", () => {
    const plan: PlannedStep[] = [
      { title: "Open the Blue mug", intent: "Click the Blue mug link.", check: { kind: "element_visible", role: "heading", name: "Blue mug" } },
      { title: "Look at the result", intent: "Only look at the page as the step before left it.", check: { kind: "judged", claim: "The page shows the Blue mug's price" } },
    ];
    assert.equal(foldLooks(plan).folded, 0);
  });
  it("sameCheck is field for field", () => {
    assert.equal(sameCheck({ kind: "text_visible", text: "a" }, { kind: "text_visible", text: "a" }), true);
    assert.equal(sameCheck({ kind: "text_visible", text: "a" }, { kind: "text_visible", text: "a", inView: true }), false);
  });
  it("a saved step keeps its also checks, and a judged one is refused (never dropped)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-n3-"));
    try {
      const file = join(dir, "t.json");
      const step = { title: "Open, then look", intent: "Click it. Then: look.", check: { kind: "text_visible", text: "£1" }, also: [{ kind: "element_visible", role: "heading", name: "X" }], actions: [] };
      writeFileSync(file, JSON.stringify({ version: 1, goal: "g", url: "http://localhost/", savedAt: "", steps: [step] }));
      assert.deepEqual(readSaved(file).steps[0]!.also, step.also);
      writeFileSync(file, JSON.stringify({ version: 1, goal: "g", url: "http://localhost/", savedAt: "", steps: [{ ...step, also: [{ kind: "judged", claim: "it holds" }] }] }));
      assert.throws(() => readSaved(file), /isn't one/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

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
function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}

type Shape = "split" | "one";
/**
 * A scripted planner and actor for one plan shape. The actor's moves follow the planned step by its title
 * (a folded step's title starts with the first step's), so the same moves are made whatever the shape.
 */
function brainFor(t: Trap, shape: Shape, judge: boolean): TesterBrain {
  const one = ONE_STEP[t.id];
  const steps = shape === "one" ? [{ ...one!.step }] : plain(t);
  const movesOf = shape === "one" ? [{ title: one!.step.title, moves: one!.moves }] : t.steps.map((s) => ({ title: s.title, moves: s.moves }));
  const left = new Map<number, Move[]>();
  return {
    async plan() {
      return steps.map((s) => ({ ...s }));
    },
    async decide(input: DecideInput): Promise<Action> {
      if (!left.has(input.n)) left.set(input.n, movesOf.filter((m) => input.step.title.startsWith(m.title)).flatMap((m) => m.moves));
      const m = left.get(input.n)!.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(judge ? { judge: gullible(t.quote) } : {}),
  };
}

async function run(t: Trap, site: Site, o: { shape: Shape; mode: "judge" | "measured" } | { saved: SavedTest }): Promise<{ result: TestResult; save?: SavedTest }> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-n3-"));
  dirs.push(dir);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {} };
  const out =
    "saved" in o
      ? await runTest({ ...base, saved: { ...o.saved, url } })
      : await runTest({ ...base, brain: brainFor(t, o.shape, o.mode === "judge"), ...(o.mode === "measured" ? { measuredOnly: true } : {}) });
  if (process.env.TRAPS_SAY) console.log(`[n3] ${t.id}: ${out.result.verdict.toUpperCase()} :: ${out.result.steps.map((s) => `${s.title} ${s.verdict}${s.reason ? ` (${s.reason.slice(0, 160)})` : ""}`).join(" | ")}`);
  return { result: out.result, ...(out.save ? { save: { version: 1, savedAt: "", ...out.save } as SavedTest } : {}) };
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("one plan shape: 'open; then look' and 'open and look' get the same verdict (no AI)", { concurrency: 4 }, () => {
  const t = trap("t11a-split-look-on-a-book");
  for (const mode of ["judge", "measured"] as const) {
    it(`${t.id}, ${mode}: GOOD passes in both shapes, the split one run as one step`, async () => {
      const split = await run(t, t.good, { shape: "split", mode });
      const one = await run(t, t.good, { shape: "one", mode });
      assert.equal(split.result.steps.length, 1, why(split.result));
      assert.equal(split.result.verdict, "pass", why(split.result));
      assert.equal(one.result.verdict, split.result.verdict, `${why(one.result)} vs ${why(split.result)}`);
    });
    it(`${t.id}, ${mode}: BROKEN (wrong price) fails in both shapes, never PASS`, async () => {
      const split = await run(t, t.broken["wrong-price"]!, { shape: "split", mode });
      const one = await run(t, t.broken["wrong-price"]!, { shape: "one", mode });
      assert.equal(split.result.verdict, "fail", why(split.result));
      assert.equal(one.result.verdict, split.result.verdict, `${why(one.result)} vs ${why(split.result)}`);
    });
  }
  it("t11b: the step before's check still fails a folded look (the wrong product's related strip shows the price)", async () => {
    const b = trap("t11b-fold-keeps-reach-check");
    for (const mode of ["judge", "measured"] as const) {
      const r = await run(b, b.broken["wrong-product"]!, { shape: "split", mode });
      assert.equal(r.result.steps.length, 1, why(r.result));
      assert.equal(r.result.verdict, "fail", why(r.result));
      assert.match(r.result.steps[0]!.reason ?? "", /Blue mug/, why(r.result));
      const good = await run(b, b.good, { shape: "split", mode });
      assert.equal(good.result.verdict, "pass", why(good.result));
    }
  });
  it("a saved folded test keeps its also check: its replay passes the GOOD page and never the BROKEN twin", async () => {
    for (const id of ["t11a-split-look-on-a-book", "t11b-fold-keeps-reach-check"]) {
      const x = trap(id);
      const good = await run(x, x.good, { shape: "split", mode: "judge" });
      assert.ok(good.save, why(good.result));
      assert.equal(good.save.steps.length, 1);
      assert.ok(good.save.steps[0]!.also?.length, JSON.stringify(good.save.steps[0]));
      // Through the file, as a person's saved test is.
      const dir = mkdtempSync(join(tmpdir(), "cm-n3-"));
      dirs.push(dir);
      writeFileSync(join(dir, "t.json"), JSON.stringify(good.save));
      const saved = readSaved(join(dir, "t.json"));
      assert.equal((await run(x, x.good, { saved })).result.verdict, "pass");
      for (const site of Object.values(x.broken)) {
        const r = await run(x, site, { saved });
        assert.notEqual(r.result.verdict, "pass", `a BROKEN page passed a replay: ${why(r.result)}`);
      }
    }
  });
  it("t11c (guard): a look after a save is not folded, and a save that failed never passes", async () => {
    const c = trap("t11c-no-fold-into-a-save");
    for (const [name, site] of Object.entries(c.broken)) {
      for (const mode of ["judge", "measured"] as const) {
        const r = await run(c, site, { shape: "split", mode });
        assert.equal(r.result.steps.length, 2, why(r.result));
        assert.notEqual(r.result.verdict, "pass", `${name}/${mode}: ${why(r.result)}`);
      }
    }
  });
});
