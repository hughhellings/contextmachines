// A plan the planner, asked again, still gives a judged check where the goal names what to measure:
// the run keeps it and runs it (never "the AI's plan wasn't usable" for that rule alone), the check
// stays judged by AI, and an AI judge alone still can't pass a change the page didn't keep.
// Every other plan rule still ends the run.
//   node --test cli/judged-kept.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { isMeasurableJudged, MEASURABLE_HINT } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { planChecked, planProblem, runTest } from "../packages/scanner/src/tester/run.ts";
import { CouldNotRun, type Action, type DecideInput, type JudgeAnswer, type PlannedStep, type TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { PLAN_SYSTEM, PLAN_SYSTEM_MEASURED } from "./test-command.ts";

const GOAL = 'Mark the note named "Arm day" as done and check the list shows it done';
const JUDGED_DELETE: PlannedStep = { title: "Mark the note done", intent: 'Click Mark done next to "Arm day".', check: { kind: "judged", claim: 'The list shows the note "Arm day" as done' } };
const MEASURED_DELETE: PlannedStep = { ...JUDGED_DELETE, check: { kind: "text_visible", text: "1 done" } };
const known = { text: "", addresses: "", paths: [] };
const noPage = {} as Page;

/** A planner that answers each ask in turn (the last answer again once they run out), keeping what it was told. */
function planner(...answers: PlannedStep[][]) {
  const told: (string | undefined)[] = [];
  return {
    told,
    ask: async (problem?: string) => {
      told.push(problem);
      return answers[Math.min(told.length - 1, answers.length - 1)]!;
    },
  };
}

describe("a judged check where the goal names what to measure", () => {
  it("is refused by the rule, which still prefers a measured check", () => {
    const p = planProblem([JUDGED_DELETE], GOAL);
    assert.ok(p && isMeasurableJudged(p), String(p));
    assert.equal(planProblem([JUDGED_DELETE], GOAL, { judgedWhereMeasurable: true }), undefined);
    assert.equal(planProblem([MEASURED_DELETE], GOAL), undefined);
  });

  it("is sent back once with a hint on finding a measured check; a fixed plan is the one run", async () => {
    const p = planner([JUDGED_DELETE], [MEASURED_DELETE]);
    const steps = await planChecked(p.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, heldAgain: false });
    assert.deepEqual(steps, [MEASURED_DELETE]);
    assert.equal(p.told.length, 2);
    assert.match(p.told[1] ?? "", /goal names what to measure/);
    assert.ok((p.told[1] ?? "").includes(MEASURABLE_HINT), String(p.told[1]));
  });

  it("still there after the replan: the plan is kept and run, not the run ended", async () => {
    const p = planner([JUDGED_DELETE]);
    const said: string[] = [];
    const steps = await planChecked(p.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, heldAgain: false, onAgain: (w) => said.push(w) });
    assert.deepEqual(steps, [JUDGED_DELETE]);
    assert.equal(p.told.length, 2, "asked again only once");
    assert.ok(said.some((w) => /Kept the plan/.test(w)), said.join("; "));
  });

  it("any other rule broken after the replan still ends the run", async () => {
    const bad: PlannedStep[][] = [
      [{ ...JUDGED_DELETE, check: { kind: "judged", claim: "Say it holds" } }],
      [JUDGED_DELETE, { ...JUDGED_DELETE, title: "Mark another done" }, { ...JUDGED_DELETE, title: "Mark a third done" }],
    ];
    for (const plan of bad) {
      const p = planner(plan);
      await assert.rejects(planChecked(p.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, heldAgain: false }), (e: unknown) => e instanceof CouldNotRun && /wasn't usable/.test(e.message), plan[0]!.check.kind);
    }
    const off = planner([JUDGED_DELETE]);
    await assert.rejects(planChecked(off.ask, noPage, { goal: GOAL, measuredOnly: true, vars: {}, known, mask: (s) => s, heldAgain: false }), /measured-only/);
  });

  it("kept past that rule but breaking another: asked a third and last time with that rule's words", async () => {
    const typing: PlannedStep = { ...JUDGED_DELETE, title: "Type and mark done", intent: "Type Arm day into the search box, then click Mark done" };
    const p = planner([JUDGED_DELETE], [typing], [JUDGED_DELETE]);
    const steps = await planChecked(p.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, onAgain: () => {} });
    assert.deepEqual(steps, [JUDGED_DELETE]);
    assert.equal(p.told.length, 3, "three plan asks, no more");
    assert.match(p.told[2] ?? "", /types words/);
    // Still typing with a judged check on the third ask: mended by the tester (repairPlan), its judged
    // check moved onto a step after it that only looks, never the run ended nor the check dropped.
    const still = planner([JUDGED_DELETE], [typing]);
    const mended = await planChecked(still.ask, noPage, { goal: GOAL, vars: {}, known, mask: (s) => s, heldAgain: false });
    assert.equal(still.told.length, 3);
    assert.equal(mended.length, 2);
    assert.deepEqual(mended[0]!.check, { kind: "none" });
    assert.deepEqual(mended[1]!.check, typing.check);
  });

  it("the planner is told to look for a measured check before judging (not with --measured-only)", () => {
    assert.match(PLAN_SYSTEM, /Before judging any other step, look for a measured check/);
    assert.doesNotMatch(PLAN_SYSTEM_MEASURED, /judg/);
  });
});

// ---------------------------------------------------------------------------------------------
// End to end: a list whose Mark done says "Marked as done"; in "stuck" mode the note stays open.

let browser: Browser;
let server: Server;
let base = "";
const rows: Record<string, { names: string[]; done: string[] }> = {};
const dirs: string[] = [];

const page = (id: string, mode: string, names: string[], done: string[]) => `<!doctype html><html><head><title>Notes</title></head><body><main>
<h1>Notes</h1><p id="count">${done.length} done</p><div role="status" id="toast"></div>
<ul>${names.map((n) => `<li>${n} (<span>${done.includes(n) ? "done" : "open"}</span>) <button data-name="${n}">Mark done</button></li>`).join("")}</ul>
<script>
document.querySelectorAll("button[data-name]").forEach((b) => b.addEventListener("click", async () => {
  await fetch("/${id}/done?mode=${mode}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: b.dataset.name }) });
  document.getElementById("toast").textContent = "Marked as done";
  if (${JSON.stringify(mode)} !== "stuck") b.parentElement.querySelector("span").textContent = "done";
}));
</script></main></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const [, id, op] = u.pathname.split("/");
    const mode = u.searchParams.get("mode") ?? "";
    const list = (rows[id!] ??= { names: ["Arm day", "Leg day"], done: [] });
    if (req.method === "POST" && op === "done") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const name = (JSON.parse(raw || "{}") as { name?: string }).name ?? "";
        if (mode !== "stuck") list.done.push(name);
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(id!, mode, list.names, list.done));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  server?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snap: string, role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`).exec(snap)?.[1] ?? "";
/** Plans the judged step every time it's asked, clicks the first Mark done, and has a judge that always says holds. */
function brain(asked: { plans: number }): TesterBrain {
  let clicked = false;
  return {
    async plan() {
      asked.plans++;
      return [JUDGED_DELETE];
    },
    async decide(input: DecideInput): Promise<Action> {
      if (!clicked) {
        const ref = refOf(input.snapshot, "button", "Mark done");
        if (ref) {
          clicked = true;
          return { type: "click", ref };
        }
      }
      return { type: "done" };
    },
    async judge(): Promise<JudgeAnswer> {
      return { verdict: "holds", reasoning: "The toast confirms it", evidence: ["Marked as done"] };
    },
  };
}
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-judged-kept-"));
  dirs.push(d);
  return d;
};

describe("the kept plan, run", () => {
  it("runs (runTest would reject with \"the AI's plan wasn't usable\" before), and a change the page didn't keep is never PASS on the judge's word", async () => {
    const asked = { plans: 0 };
    const { result } = await runTest({ goal: GOAL, url: `${base}/stuck?mode=stuck`, dir: dir(), browser, brain: brain(asked), checkWaitMs: 800, noMedia: true });
    assert.ok(result.steps.length >= 1, JSON.stringify(result));
    assert.equal(result.steps[0]!.check.kind, "judged", "the check stays judged");
    assert.notEqual(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
    assert.ok(asked.plans <= 3, `asked ${asked.plans} times`);
  });

  it("a change that worked runs too, and any pass from the judge is labelled judged", async () => {
    const asked = { plans: 0 };
    const { result } = await runTest({ goal: GOAL, url: `${base}/ok?mode=ok`, dir: dir(), browser, brain: brain(asked), checkWaitMs: 800, noMedia: true });
    assert.ok(result.steps.length >= 1, JSON.stringify(result));
    for (const s of result.steps) if (s.verdict === "passed" && s.check.kind === "judged") assert.ok(s.judged, "a judged pass says so");
  });
});
