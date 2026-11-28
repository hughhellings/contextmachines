// Wave 2, change 5a: the planner's typed step label (look / press / fill / fill-and-save / download).
// The critic's guard "label can only add": what a step is held to is the strictest of its words as read
// today, its label, and what the browser saw it do; a label lower than those is ignored and said as a
// plan note, never used to lower a requirement. A step with no label (every test saved before labels)
// is held to exactly what it was before.
//   - pure: the label's needs, the merge, the notes, the saved-test round trip, the planner's schema.
//   - traps: labelled plans (bench/consistency/traps.ts TRAPS_ZW1) run by the REAL tester against GOOD
//     and BROKEN local pages, in judge (gullible), measured-only and replay modes: BROKEN never PASS.
//   node --test cli/consistency-traps-ZW1.test.ts      (TRAPS_SAY=1 prints every verdict)
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, readSaved, writeSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { intentShortfall, type IntentNeeds } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { needsOf, planDropsSave, runTest, wordNeedsOf } from "../packages/scanner/src/tester/run.ts";
import { labelActs, labelFrom, labelIgnored, labelNeeds, labelNotes, strictestNeeds } from "../packages/scanner/src/tester/steplabel.ts";
import { STEP_LABELS, type Action, type CachedAction, type DecideInput, type JudgeAnswer, type JudgeInput, type PlannedStep, type StepLabel, type TestResult, type TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { PLAN_SCHEMA, PLAN_SCHEMA_MEASURED, PLAN_SYSTEM, PLAN_SYSTEM_MEASURED } from "./test-command.ts";
import { startTraps, TRAPS_ZW1, type LabelledTrap, type Move, type Site, type TrapServer } from "./bench/consistency/traps.ts";

const NEEDS: IntentNeeds[] = [
  { fill: false, submit: false },
  { fill: true, submit: false },
  { fill: false, submit: true },
  { fill: true, submit: true },
  { fill: false, submit: true, savesFile: true },
];
const rank = (n: IntentNeeds) => (n.submit ? 2 : 0) + (n.fill ? 1 : 0);

describe("step label: pure rules (label can only add)", () => {
  it("reads the planner's labels, and nothing else, as labels", () => {
    for (const l of STEP_LABELS) assert.equal(labelFrom(l), l);
    assert.equal(labelFrom("Fill and save"), "fill-and-save");
    assert.equal(labelFrom("fill_and_save"), "fill-and-save");
    assert.equal(labelFrom(" LOOK "), "look");
    for (const bad of ["", "save", "click", "submit", 3, null, undefined, {}]) assert.equal(labelFrom(bad), undefined);
  });

  it("the merge never lowers any need of the words, for every label (and none)", () => {
    for (const words of NEEDS)
      for (const label of [undefined, ...STEP_LABELS] as (StepLabel | undefined)[]) {
        const m = strictestNeeds(words, label);
        assert.ok(!words.fill || m.fill, `${JSON.stringify(words)} + ${label}: fill lost`);
        assert.ok(!words.submit || m.submit, `${JSON.stringify(words)} + ${label}: submit lost`);
        assert.ok(rank(m) >= rank(words) && rank(m) >= rank(labelNeeds(label)));
        // A label never makes a download stand in for a save that the words didn't already allow.
        if (m.savesFile) assert.ok(words.savesFile);
      }
    assert.deepEqual(strictestNeeds(NEEDS[4]!, undefined), NEEDS[4]);
  });

  it("only fill and fill-and-save add needs; look, press and download add none and lower none", () => {
    assert.deepEqual(labelNeeds("fill"), { fill: true, submit: false });
    assert.deepEqual(labelNeeds("fill-and-save"), { fill: true, submit: true });
    for (const l of ["look", "press", "download"] as const) assert.deepEqual(labelNeeds(l), { fill: false, submit: false });
    assert.equal(labelActs(undefined), false);
    assert.equal(labelActs("look"), false);
    for (const l of ["press", "fill", "fill-and-save", "download"] as const) assert.equal(labelActs(l), true);
  });

  it("needsOf: a step without a label is held to its words exactly as before; a label only adds", () => {
    const steps: PlannedStep[] = [
      { title: "Add the note", intent: 'Type "Pack lunch 7Q" into the Note box and press Save.', check: { kind: "text_visible", text: "Pack lunch 7Q" } },
      { title: "Check the thanks message", intent: "Confirm the page says Thanks.", check: { kind: "text_visible", text: "Thanks" } },
      { title: "Write the note", intent: 'Type "Pack lunch 7Q" into the Note box.', check: { kind: "text_visible", text: "Pack lunch 7Q" } },
      { title: "Open the docs", intent: "Click the Docs link in the header.", check: { kind: "url_contains", text: "docs" } },
    ];
    for (const s of steps) {
      assert.deepEqual(needsOf(s), wordNeedsOf(s), `${s.title}: no label must be today's needs`);
      for (const label of STEP_LABELS) {
        const n = needsOf({ ...s, does: label });
        assert.ok(rank(n) >= rank(wordNeedsOf(s)), `${s.title} labelled ${label} lowered its needs`);
      }
    }
    // Labelled lower than its words ("press" on a fill-and-save): still fill and submit.
    assert.deepEqual(needsOf({ ...steps[0]!, does: "press" }), { fill: true, submit: true });
    assert.deepEqual(needsOf({ ...steps[0]!, does: "look" }), { fill: true, submit: true });
    // Labelled higher: the save is required, and a step that only typed is short of it.
    const typedOnly: CachedAction[] = [{ type: "fill", target: { role: "textbox", name: "Note", nth: 0 }, value: "Pack lunch 7Q" }];
    assert.equal(intentShortfall(needsOf(steps[2]!), typedOnly), undefined);
    assert.ok(intentShortfall(needsOf({ ...steps[2]!, does: "fill-and-save" }), typedOnly), "a fill-and-save label must need the save");
    // A sign-in or Assert step stays outside intent coverage whatever its label.
    assert.deepEqual(needsOf({ title: "Sign in", intent: "Sign in.", check: { kind: "signed_in" }, does: "fill-and-save" } as PlannedStep), { fill: false, submit: false });
  });

  it("a plan-level rule can't be satisfied by a label: the goal's save still needs a step whose words save", () => {
    const look: PlannedStep = { title: "Check the thanks message", intent: "Confirm the page says Thanks.", check: { kind: "text_visible", text: "Thanks" } };
    const goal = 'Fill in the Name box with "Ines Varo", submit the form, and check it says Thanks';
    assert.equal(planDropsSave([look], goal), true);
    for (const label of STEP_LABELS) assert.equal(planDropsSave([{ ...look, does: label }], goal), true, `labelled ${label}`);
  });

  it("a label lower than the words, the browser or the goal is ignored and said as a plan note", () => {
    const words = { fill: true, submit: true };
    assert.match(labelIgnored(1, { title: "Add the note", does: "press" }, words) ?? "", /labelled "press", but its own words say to fill in values and save them: the label was ignored/);
    assert.equal(labelIgnored(1, { title: "Add the note", does: "fill-and-save" }, words), undefined);
    assert.equal(labelIgnored(1, { title: "Add the note" }, words), undefined);
    const typedThenPressed: CachedAction[] = [
      { type: "fill", target: { role: "textbox", name: "Note", nth: 0 }, value: "x" },
      { type: "click", target: { role: "button", name: "Go", nth: 0 } },
    ];
    const none = { fill: false, submit: false };
    assert.match(labelIgnored(2, { title: "Look", does: "look" }, none, { done: typedThenPressed }) ?? "", /typed into the page/);
    assert.match(labelIgnored(2, { title: "Look", does: "look" }, none, { done: [typedThenPressed[1]!] }) ?? "", /pressed something/);
    assert.match(labelIgnored(2, { title: "Press", does: "press" }, none, { done: typedThenPressed }) ?? "", /write rules as well/);
    assert.equal(labelIgnored(2, { title: "Press", does: "press" }, none, { done: [typedThenPressed[1]!] }), undefined);
    const all = labelNotes([{ title: "Check it", does: "look", words: none }], true);
    assert.equal(all.length, 1);
    assert.match(all[0]!, /every step was labelled "look", but the goal asks for something to be made/);
    assert.deepEqual(labelNotes([{ title: "Check it", words: none }], true), []);
  });

  it("saved tests: a label is kept; a test saved without one reads without one; a bad one is dropped", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-label-"));
    try {
      const base = { goal: "g", url: "http://localhost/", rules: RULES, planRules: PLAN_RULES };
      const step = { title: "Add the note", intent: "Type x and press Save.", check: { kind: "text_visible" as const, text: "x" }, actions: [] as CachedAction[] };
      const p1 = join(dir, "a.json");
      writeSaved(p1, { ...base, steps: [{ ...step, actions: [{ type: "click", target: { role: "button", name: "Save", nth: 0 } }], does: "fill-and-save" }] });
      assert.equal(readSaved(p1).steps[0]!.does, "fill-and-save");
      const p2 = join(dir, "b.json");
      writeSaved(p2, { ...base, steps: [{ ...step, actions: [{ type: "click", target: { role: "button", name: "Save", nth: 0 } }] }] });
      assert.equal("does" in readSaved(p2).steps[0]!, false);
      const raw = JSON.parse(readFileSync(p2, "utf8"));
      raw.steps[0].does = "skip-the-save";
      writeFileSync(p2, JSON.stringify(raw));
      assert.equal("does" in readSaved(p2).steps[0]!, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the planner is asked for a label on every step, in both schemas and both prompts", () => {
    for (const s of [PLAN_SCHEMA, PLAN_SCHEMA_MEASURED] as { properties: { steps: { items: { properties: Record<string, { enum?: string[] }>; required: string[] } } } }[]) {
      assert.deepEqual(s.properties.steps.items.properties.does?.enum, [...STEP_LABELS]);
      assert.ok(s.properties.steps.items.required.includes("does"));
    }
    for (const p of [PLAN_SYSTEM, PLAN_SYSTEM_MEASURED]) assert.match(p, /- does: what kind of step it is: look .*fill-and-save/);
  });
});

// ---------------------------------------------------------------------------------------------
// Trap runs, with the plan's labels (the harness of consistency-traps.test.ts, carrying `does`).

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
/**
 * Known gaps by "<trap>/<twin>/<mode>": the same gaps as t01/t01b in consistency-traps.test.ts, which a
 * label neither causes nor can fix (the label only adds; these need the browser-decided write and the
 * measured final check). A BROKEN entry here is a known wrong PASS today.
 */
const W3_MEASURED = "wave 3, change 6 (a measured final check replaces the judge: today this GOOD page passes only on the AI judge's word); as t01/good/measured and replay";
// Held since the final merge (ZW4 echo rule): z1 and z1b echo/judge.
const KNOWN: Record<string, string> = {
  "z1-press-label-types-and-posts/good/measured": W3_MEASURED,
  "z1-press-label-types-and-posts/good/replay": W3_MEASURED,
  "z1b-look-label-types-and-posts/good/measured": W3_MEASURED,
  "z1b-look-label-types-and-posts/good/replay": W3_MEASURED,
  "z3-fill-and-save-label-adds-the-save/good/measured": W3_MEASURED,
  "z3-fill-and-save-label-adds-the-save/good/replay": W3_MEASURED,
};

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
/** TRAPS_NO_LABELS=1 runs the same plans without labels: today's verdicts, to compare (a label may only keep or tighten them). */
const labelled = (t: LabelledTrap, i: number) => (t.labels[i] && !process.env.TRAPS_NO_LABELS ? { does: t.labels[i] } : {});
const planOf = (t: LabelledTrap): PlannedStep[] => t.steps.map((s, i) => ({ title: s.title, intent: s.intent, check: s.check, ...labelled(t, i) }));

function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? i.outline.split("\n").find((l) => l.trim()) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}

function brainFor(t: LabelledTrap, o: { broken: boolean; judge: boolean }): TesterBrain {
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

function savedOf(t: LabelledTrap, url: string): SavedTest {
  return { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s, i) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached), ...labelled(t, i) })) };
}

async function runTrap(t: LabelledTrap, site: Site, mode: Mode | "good", g: { good?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-zw1-"));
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
  if (process.env.TRAPS_SAY) console.log(`[trap] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}: ${result.verdict.toUpperCase()} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}${result.labelNotes ? ` :: notes ${JSON.stringify(result.labelNotes)}` : ""}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("ZW1 traps: a labelled plan's BROKEN twin is never a PASS (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_ZW1) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const mode of ["good", "measured", "replay"] as const) {
        const goodKey = mode === "good" ? `${t.id}/good` : `${t.id}/good/${mode}`;
        it(mode === "good" ? "good: passes" : `good, ${mode}: passes`, KNOWN[goodKey] ? { todo: KNOWN[goodKey] } : {}, async () => {
          const r = await runTrap(t, t.good, mode, { good: true });
          if (t.goodNotMeasurable) assert.notEqual(r.verdict, "fail", `${t.goodNotMeasurable}: ${why(r)}`);
          else assert.equal(r.verdict, "pass", why(r));
        });
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          const key = `${t.id}/${twin}/${mode}`;
          it(`broken ${twin}, ${mode}: never PASS`, KNOWN[key] ? { todo: `KNOWN WRONG PASS today: ${KNOWN[key]}` } : {}, async () => {
            const r = await runTrap(t, site, mode);
            assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
          });
        }
      }
    });
  }
});
