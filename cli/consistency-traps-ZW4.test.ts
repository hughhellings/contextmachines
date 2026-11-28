// Wave 2 trap tests (ZW4): an echo is not a save, and a PASS with no reload proof needs a run that
// talked to nobody, with a visible "not checked after reload" note. The same harness as
// consistency-traps.test.ts (the real tester, scripted plan and actor, local GOOD/BROKEN pages, no AI):
// every BROKEN twin runs with a gullible judge, with --measured-only and as a replay of the GOOD run's
// saved test, and must never PASS. Pure tests of reload-note.ts first.
//   node --test cli/consistency-traps-ZW4.test.ts      (TRAPS_SAY=1 prints every run's verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { PageOnlyFacts, ProofAct, WriteProof } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { carriesValue, echoOnly, givenValues, noReloadBlock, NOT_RELOADED, notReloadedNote, saysWrite, setOnlyNoReloadBlock, typedThenPressed } from "../packages/scanner/src/tester/reload-note.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, TRAPS, TRAPS_ZW4, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";
import { passLine } from "./result-view.ts";

type Mode = "judge" | "measured" | "replay";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];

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


const quiet = (o: Partial<PageOnlyFacts> = {}): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid: "", files: [], lines: [], ...o });
const failed: WriteProof = { status: "failed", kind: "persists", why: "a fresh load shows it nowhere" };
const typedAdd: ProofAct[] = [{ seq: 0, type: "fill", role: "textbox", name: "Note", value: "Pack lunch 7Q" }, { seq: 1, type: "click", role: "button", name: "Add" }];

describe("reload-note (pure)", () => {
  it("a typed value pressed after, shown, nothing sent, gone after a fresh load: an echo", () => {
    assert.deepEqual(echoOnly({ proof: failed, facts: quiet(), plan: { kind: "persists", values: ["Pack lunch 7Q"], since: 0, press: 1, from: "typed" }, acts: typedAdd }), ["Pack lunch 7Q"]);
  });
  it("not an echo: a write was sent, the proof held, a pick (not typed), a search typed, or no press after the typing", () => {
    const plan = { kind: "persists" as const, values: ["Pack lunch 7Q"], since: 0, press: 1, from: "typed" as const };
    assert.equal(echoOnly({ proof: failed, facts: quiet({ writes: 1 }), plan, acts: typedAdd }), undefined);
    assert.equal(echoOnly({ proof: failed, facts: quiet({ navs: 1 }), plan, acts: typedAdd }), undefined);
    assert.equal(echoOnly({ proof: { ...failed, status: "held" }, facts: quiet(), plan, acts: typedAdd }), undefined);
    const pick: ProofAct[] = [{ seq: 0, type: "fill", role: "combobox", name: "Search", value: "trail mix" }, { seq: 1, type: "click", role: "option", name: "Trail Mix 500 g" }];
    assert.equal(echoOnly({ proof: failed, facts: quiet(), plan: { ...plan, values: ["Trail Mix 500 g"] }, acts: pick }), undefined);
    assert.equal(echoOnly({ proof: failed, facts: quiet(), plan, acts: typedAdd.slice(0, 1) }), undefined);
    assert.equal(echoOnly({ proof: failed, facts: undefined, plan, acts: typedAdd }), undefined);
  });
  it("typedThenPressed: typing a search, or typing with no press after, is not one", () => {
    assert.deepEqual(typedThenPressed(typedAdd), ["Pack lunch 7Q"]);
    assert.deepEqual(typedThenPressed([{ seq: 0, type: "fill", role: "searchbox", name: "Search", value: "shoes" }, { seq: 1, type: "press", key: "Enter" }]), []);
    assert.deepEqual(typedThenPressed([{ seq: 0, type: "click", role: "button", name: "Open" }, { seq: 1, type: "fill", role: "textbox", name: "Note", value: "Later 9" }]), []);
  });
  it("saysWrite reads the goal's own words, never a quoted name", () => {
    for (const g of ["Add a todo Buy milk and check it is listed", "Create a project", "submit the form", "Post a reply", "save the name", "keep it"]) assert.ok(saysWrite(g), g);
    for (const g of ['Press "Add Element" and check a Delete button shows', "Remove the draft and check it is gone", "Open the Active filter and check only pears is listed"]) assert.ok(!saysWrite(g), g);
  });
  it("noReloadBlock: a goal that says a write word stays as it was", () => {
    assert.equal(noReloadBlock({ goal: "Add a todo Buy milk and check it is listed", facts: quiet({ talks: ["http://x/api/todos"] }), acts: typedAdd }), undefined);
  });
  it("noReloadBlock: a pass without reload proof only when the run talked to nobody and typed-then-pressed nothing", () => {
    const goal = 'Remove "Old draft" and check it is gone';
    const press: ProofAct[] = [{ seq: 0, type: "click", role: "button", name: "Remove Old draft" }];
    assert.equal(noReloadBlock({ goal, facts: quiet(), acts: press }), undefined);
    for (const f of [{ writes: 1 }, { navs: 1 }, { talks: ["http://x/api/drafts"] }, { talksFull: true }, { sockets: ["ws://x"] }, { storageChanged: true }]) assert.ok(noReloadBlock({ goal, facts: quiet(f), acts: press }), JSON.stringify(f));
    assert.ok(noReloadBlock({ goal, facts: undefined, acts: press }));
    assert.ok(noReloadBlock({ goal: "Put Pack lunch 7Q in the box, press the button, and check it is listed", facts: quiet(), acts: typedAdd }));
    assert.ok(noReloadBlock({ goal: "Open the Settings tab and check it shows Ready", facts: quiet(), acts: [{ seq: 0, type: "click", role: "button", name: "Save" }] }));
    assert.ok(noReloadBlock({ goal: "Rename the file and check the list", facts: quiet(), acts: [{ seq: 0, type: "fill", role: "textbox", name: "Name", value: "Report 9" }] }));
  });
  // Case-13 shape: a set-only goal on a page whose only fetch was another site's ad config, carrying nothing the run gave.
  const SET_GOAL = "Set the Select Date field to 15 March 2025 and check it shows 03/15/2025";
  const pickActs: ProofAct[] = [
    { seq: 0, type: "click", role: "textbox", name: "Select Date" },
    { seq: 1, type: "select", role: "combobox", name: "Month", value: "March" },
    { seq: 2, type: "select", role: "combobox", name: "Year", value: "2025" },
    { seq: 3, type: "click", role: "gridcell", name: "Choose Saturday, March 15th, 2025" },
  ];
  const own = (u: string) => new URL(u).hostname.endsWith("shop.example");
  const AD = "https://ads.other.example/getconfig/sodar?sv=200&tid=gpt&tv=m202611170101&st=env";
  it("setOnlyNoReloadBlock: a set-only goal, a read to another site carrying none of the run's values: no block", () => {
    assert.equal(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [AD] }), acts: pickActs, own }), undefined);
    assert.equal(noReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [AD] }), acts: pickActs }), "the page fetches from a server", "noReloadBlock itself is unchanged");
  });
  it("TRAP setOnlyNoReloadBlock: a read on the page's own site still blocks, value or not", () => {
    for (const u of ["https://www.shop.example/api/config", "https://api.shop.example/prefs?x=1"]) assert.equal(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [AD, u] }), acts: pickActs, own }), "the page fetches from a server", u);
  });
  it("TRAP setOnlyNoReloadBlock: a read to another site whose address carries a value the run gave or the goal sets still blocks", () => {
    for (const u of ["https://x.other.example/api/prefs?date=03%2F15%2F2025", "https://x.other.example/save?month=March", "https://x.other.example/k?d=2025-03-15", "https://x.other.example/k/20250315", "https://x.other.example/k?d=15+March+2025", "https://x.other.example/k?d=15%2520March%25202025", "https://x.other.example/k?c=Choose%20Saturday%2C%20March%2015th%2C%202025"])
      assert.equal(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [u] }), acts: pickActs, own }), "the page fetches from a server", u);
  });
  it("TRAP setOnlyNoReloadBlock: every other blocker stands for a set-only goal", () => {
    for (const f of [{ pressReads: 1 }, { writes: 1 }, { navs: 1 }, { refused: ["POST /x answered status 500"] }, { talksFull: true }, { sockets: ["ws://x"] }, { storageChanged: true }]) assert.ok(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [AD], ...f }), acts: pickActs, own }), JSON.stringify(f));
    assert.ok(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: undefined, acts: pickActs, own }));
    assert.ok(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [AD] }), acts: [...pickActs, { seq: 4, type: "click", role: "button", name: "Apply" }], own }), "a save-like press");
    assert.ok(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [AD] }), acts: [{ seq: 0, type: "fill", role: "textbox", name: "Select Date", value: "15 March 2025" }, { seq: 1, type: "click", role: "gridcell", name: "Choose Saturday, March 15th, 2025" }], own }), "typed, then pressed");
    assert.ok(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: ["not a url"] }), acts: pickActs, own }), "an address that can't be read");
  });
  it("TRAP setOnlyNoReloadBlock: a goal that isn't set-only keeps noReloadBlock as it was", () => {
    for (const goal of ["Select 15 March 2025 in the picker and check it shows 03/15/2025", 'Remove "Old draft" and check it is gone', "Set the date to 15 March 2025 and save it"]) {
      assert.equal(setOnlyNoReloadBlock({ goal, facts: quiet({ talks: [AD] }), acts: pickActs, own }), noReloadBlock({ goal, facts: quiet({ talks: [AD] }), acts: pickActs }), goal);
    }
    assert.ok(setOnlyNoReloadBlock({ goal: "Select 15 March 2025 in the picker and check it shows 03/15/2025", facts: quiet({ talks: [AD] }), acts: pickActs, own }));
  });
  it("givenValues and carriesValue: the run's values and the goal's, with date forms; whole words only", () => {
    const v = givenValues(SET_GOAL, pickActs);
    for (const x of ["march", "2025", "15 march 2025", "2025-03-15", "20250315", "select date"]) assert.ok(v.includes(x), x);
    assert.ok(carriesValue("https://a.example/?q=Select%20Date", v));
    assert.ok(!carriesValue(AD, v), "m202611170101 holds no value as a word of its own");
    assert.ok(!carriesValue("https://a.example/marching/12025", v), "not inside other words");
    assert.ok(!carriesValue("https://a.example/k?d=2025-03-15x", ["2025-03-15"]), "a y-m-d date runs into letters other than a time: not the value");
  });
  it("TRAP setOnlyNoReloadBlock: a read to another site carrying the date as toISOString or unpadded writes it still blocks", () => {
    for (const u of ["https://x.other.example/k?d=2025-03-15T00:00:00.000Z", "https://x.other.example/k?d=2025-03-15t10%3A00", "https://x.other.example/k?d=20250315T000000Z", "https://x.other.example/k?d=3%2F15%2F2025", "https://x.other.example/k?d=15/3/2025"])
      assert.equal(setOnlyNoReloadBlock({ goal: SET_GOAL, facts: quiet({ talks: [u] }), acts: pickActs, own }), "the page fetches from a server", u);
    const typedUnpadded: ProofAct[] = [{ seq: 0, type: "fill", role: "textbox", name: "When", value: "3/5/2025" }];
    for (const x of ["03/05/2025", "2025-03-05", "2025-05-03", "5/3/2025"]) assert.ok(carriesValue(`https://x.other.example/k?d=${encodeURIComponent(x)}`, givenValues("Set the When field to 3/5/2025 and check it shows", typedUnpadded)), x);
  });
  it("notReloadedNote: only on a PASS whose reload proof ran and never held, and never with the reopen check off", () => {
    assert.equal(notReloadedNote({ pass: true, proofRan: true, proof: failed, reloadCheckOff: false }), NOT_RELOADED);
    assert.equal(notReloadedNote({ pass: true, proofRan: true, proof: { ...failed, status: "unmeasured" }, reloadCheckOff: false }), NOT_RELOADED);
    assert.equal(notReloadedNote({ pass: true, proofRan: true, proof: { ...failed, status: "held" }, reloadCheckOff: false }), undefined);
    assert.equal(notReloadedNote({ pass: false, proofRan: true, proof: failed, reloadCheckOff: false }), undefined);
    assert.equal(notReloadedNote({ pass: true, proofRan: true, proof: failed, reloadCheckOff: true }), undefined);
    assert.equal(notReloadedNote({ pass: true, proofRan: false, proof: undefined, reloadCheckOff: false }), undefined);
  });
  it("the PASS line shows the note", () => {
    const plain = { bold: (s: string) => s, dim: (s: string) => s, green: (s: string) => s, red: (s: string) => s, yellow: (s: string) => s, cyan: (s: string) => s } as never;
    const r = { goal: "g", url: "u", verdict: "pass", steps: [{ n: 1, title: "t", intent: "i", check: { kind: "text_visible", text: "Removed" }, verdict: "passed", actions: [], ms: 1 }], passed: 1, ms: 1, startedAt: "", actions: 1, friction: [], notReloaded: NOT_RELOADED } as unknown as TestResult;
    assert.match(passLine(r, plain, 100).join("\n"), /not checked after reload/);
  });
});

/** The echo twins of the base suite (t01, t01b) and the wave 2 traps: BROKEN is never a PASS in any mode. */
const ECHO_BASE = TRAPS.filter((t) => t.id === "t01-echo-never-sent" || t.id === "t01b-echo-no-save-word");
describe("wave 2 traps: an echo is not a save; no reload proof needs a run that talked to nobody (no AI)", { concurrency: 4 }, () => {
  for (const t of [...ECHO_BASE, ...TRAPS_ZW4]) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      if (t.id.startsWith("z")) {
        it("good: passes", async () => {
          const r = await runTrap(t, t.good, "judge", { good: true });
          assert.equal(r.verdict, "pass", why(r));
          if (t.id === "z05-page-only-remove") assert.equal(r.notReloaded, NOT_RELOADED, `a page-only pass carries the note: ${why(r)}`);
          else assert.equal(r.notReloaded, undefined, `a pass proved after a fresh load carries no note: ${why(r)}`);
        });
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          it(`broken ${twin}, ${mode}: never PASS`, async () => {
            // A judged check under --measured-only is refused before the run (the plan isn't usable): never a PASS either.
            const r = await runTrap(t, site, mode).catch((e: unknown) => {
              if (mode === "measured" && e instanceof Error && /judged checks are off/.test(e.message)) return undefined;
              throw e;
            });
            if (r) assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
          });
        }
      }
    });
  }
  it("the echo is said in plain words (t01 echo, gullible judge)", async () => {
    const t = ECHO_BASE[0]!;
    const r = await runTrap(t, t.broken.echo!, "judge");
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)!.reason ?? "", /echoed on screen is not a save/, why(r));
  });
});
