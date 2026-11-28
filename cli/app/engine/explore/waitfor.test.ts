// WaitFor (poll the page, ask the model only when it changed) and the failures-in-a-row guard.
// A real browser on the local fixture site, scripted brains: no AI, no network.
//   node --test cli/app/engine/explore/waitfor.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { verify } from "../../../../packages/scanner/src/tester/check.ts";
import { launch } from "../../../../packages/scanner/src/tester/record.ts";
import { runTest } from "../../../../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../../../../packages/scanner/src/tester/types.ts";
import { startFixtureSite, type FixtureSite } from "./fixture-site.ts";
import { CHANGE_APPROACH_WORDS, failedLine, guardBrain, pageSignature, VERDICT_WORDS, waitForChange, waitWords } from "../../../../packages/scanner/src/tester/waitfor.ts";

let browser: Browser;
let site: FixtureSite;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-waitfor-"));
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

describe("waitForChange", () => {
  it("polls without asking anything, and ends when the page changes", async () => {
    let t = 0;
    let reads = 0;
    const w = await waitForChange({ signature: async () => (++reads >= 4 ? "b" : "a"), everyMs: 3000, maxMs: 30_000, sleep: async (ms) => void (t += ms), now: () => t });
    assert.equal(w.end, "changed");
    assert.equal(w.polls, 3);
    assert.equal(w.ms, 9000, "every 3 s");
  });

  it("ends when the check holds, or when time is up", async () => {
    let t = 0;
    const held = await waitForChange({ signature: async () => "a", holds: async () => t >= 6000, sleep: async (ms) => void (t += ms), now: () => t });
    assert.equal(held.end, "held");
    t = 0;
    const out = await waitForChange({ signature: async () => "a", maxMs: 10_000, sleep: async (ms) => void (t += ms), now: () => t });
    assert.equal(out.end, "timeout");
    assert.equal(out.polls, 4);
    assert.match(waitWords(out), /nothing on the page changed/);
  });

  it("stops when asked", async () => {
    const ac = new AbortController();
    ac.abort();
    assert.equal((await waitForChange({ signature: async () => "a", signal: ac.signal, sleep: async () => {} })).end, "stopped");
  });

  it("a late result on a real page: at most 2 model calls while it waits", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${site.url}late?ms=1500`);
    const check: Check = { kind: "text_visible", text: "Report ready" };
    let calls = 0;
    /** The model: waits while the page says it is working, and says done once it shows the report. */
    const model = async (): Promise<Action> => {
      calls++;
      return (await page.locator("text=Report ready").count()) ? { type: "done" } : { type: "wait", ms: 3000 };
    };
    let action = await model();
    let rounds = 0;
    while (action.type === "wait" && rounds++ < 5) {
      const w = await waitForChange({ signature: pageSignature(page), holds: async () => (await verify(page, check, 0)).ok, everyMs: 300, maxMs: 10_000 });
      assert.notEqual(w.end, "timeout");
      action = await model();
    }
    assert.equal(action.type, "done");
    assert.ok((await verify(page, check, 0)).ok, "the check is measured, not believed");
    assert.ok(calls <= 2, `${calls} model calls`);
    await context.close();
  });

  it("a ticking clock alone is not a change", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setContent("<p id=c>0</p><script>let n=0;setInterval(()=>{document.getElementById('c').textContent=String(++n)},100)</script>");
    const w = await waitForChange({ signature: pageSignature(page), everyMs: 200, maxMs: 700 });
    assert.equal(w.end, "timeout");
    await context.close();
  });
});

describe("the failures-in-a-row guard", () => {
  const input = (history: string[], problem?: string): DecideInput => ({ goal: "g", step: { title: "t", intent: "t", check: { kind: "none" } }, n: 1, of: 1, url: "u", title: "t", snapshot: "", history, vars: [], ...(problem ? { problem } : {}) });
  const echo = (): TesterBrain & { seen: DecideInput[] } => {
    const b = { seen: [] as DecideInput[], plan: async () => [], decide: async (i: DecideInput): Promise<Action> => (b.seen.push(i), { type: "wait", ms: 1 }) };
    return b;
  };

  it("reads run.ts's lines", () => {
    assert.ok(failedLine("Clicking on 'Go' button: didn't work (it's covered)"));
    assert.ok(failedLine("Clicking on 'Go' button → no change on the page"));
    assert.ok(!failedLine("Clicking on 'Go' button → the page changed"));
    assert.ok(!failedLine("Waiting 2.0s → no change on the page"));
    assert.ok(failedLine(`Clicking on 'Option 1' button → focus moved to [e4] button "Option 1" [focused]`), "focus on the control pressed is no change");
    assert.ok(!failedLine(`Clicking on 'Search' button → focus moved to [e9] searchbox "Search the docs" [focused]`));
  });

  it("tells the actor to change approach at 3, once, and ends the step at 5 without asking the model", async () => {
    const inner = echo();
    const b = guardBrain(inner);
    const bad = (k: number) => `Clicking on 'Option ${k}' button → no change on the page`;
    await b.decide(input([bad(1), bad(2)]));
    assert.equal(inner.seen.at(-1)!.problem, undefined);
    await b.decide(input([bad(1), bad(2), bad(3)]));
    assert.equal(inner.seen.at(-1)!.problem, CHANGE_APPROACH_WORDS);
    await b.decide(input([bad(1), bad(2), bad(3), bad(4)]));
    assert.equal(inner.seen.at(-1)!.problem, undefined, "told once");
    const asked = inner.seen.length;
    const end = await b.decide(input([bad(1), bad(2), bad(3), bad(4), bad(5)]));
    assert.deepEqual(end, { type: "stuck", why: VERDICT_WORDS });
    assert.equal(inner.seen.length, asked, "the model wasn't asked");
  });

  it("a try that worked resets the count; unusable answers count too", async () => {
    const inner = echo();
    const b = guardBrain(inner);
    const bad = "Clicking on 'X' button: didn't work (it's disabled)";
    await b.decide(input([bad, bad, "Clicking on 'Y' button → the page changed"]));
    await b.decide(input([bad, bad, "Clicking on 'Y' button → the page changed", bad]));
    assert.equal(inner.seen.at(-1)!.problem, undefined);
    const inner2 = echo();
    const b2 = guardBrain(inner2);
    const h = ["ok", bad, bad];
    await b2.decide(input(h));
    await b2.decide(input(h, "the AI's answer couldn't be used: e99 isn't in the snapshot"));
    assert.match(inner2.seen.at(-1)!.problem ?? "", /Change approach/);
  });

  it("a brain kept across runs starts each run's count afresh", async () => {
    const problems: (string | undefined)[] = [];
    const g = guardBrain<TesterBrain>({ plan: async () => [], decide: async (i): Promise<Action> => (problems.push(i.problem), { type: "wait", ms: 1000 }) });
    const ask = (history: string[], problem?: string) => g.decide({ goal: "g", step: { title: "t", intent: "i", check: { kind: "none" } }, n: 1, of: 1, url: "u", title: "t", snapshot: "s", history, vars: [], ...(problem ? { problem } : {}) } as DecideInput);
    const bad = (k: number) => Array.from({ length: k }, (_, i) => `Clicking on 'Option ${i}' button: didn't work (gone)`);
    // Run 1: two failed tries, then three answers that couldn't be used or whose check didn't hold.
    await ask([]);
    await ask(bad(2));
    await ask(bad(2), "That answer couldn't be used");
    await ask(bad(2), "You said done, but the check didn't hold");
    assert.equal((await ask(bad(2), "That answer couldn't be used")).type, "stuck", "run 1 ends at 5 in a row");
    const ended = g.guard.ended;
    // Run 2, same brain, same step number: two failed tries don't end it, and the third gets its own warning.
    problems.length = 0;
    await ask([]);
    await ask(bad(1));
    assert.notEqual((await ask(bad(2))).type, "stuck");
    await ask(bad(3));
    assert.equal(g.guard.ended, ended);
    assert.ok(problems.at(-1)?.includes(CHANGE_APPROACH_WORDS), "run 2 is told to change approach at its own 3rd failure");
  });

  it("on today's runTest, with no engine edit: 5 failed tries in a row end the step with a verdict", async () => {
    const plan: PlannedStep[] = [{ title: "Pick an option", intent: "Pick the option that shows a result", check: { kind: "text_visible", text: "Result shown" } }];
    // Presses that change nothing, with a failed fill between, so the engine's own "3 that changed nothing" guard doesn't end it first.
    const moves: ({ click: string } | { fill: string })[] = [{ click: "Option 1" }, { click: "Option 2" }, { fill: "Option 3" }, { click: "Option 4" }, { click: "Option 5" }, { click: "Option 6" }];
    let asks = 0;
    const scripted: TesterBrain = {
      plan: async () => plan,
      async decide(i) {
        asks++;
        const m = moves.shift();
        if (!m) return { type: "stuck", why: "out of moves" };
        const name = "click" in m ? m.click : m.fill;
        const ref = new RegExp(`\\[(e\\d+)\\] button "${name}"`).exec(i.snapshot)?.[1] ?? "e9999";
        return "click" in m ? { type: "click", ref } : { type: "fill", ref, value: "x" };
      },
    };
    const brain = guardBrain(scripted);
    const { result } = await runTest({ goal: "pick an option", url: `${site.url}dead`, dir: dir(), browser, brain, checkWaitMs: 300 });
    const s = result.steps[0]!;
    assert.notEqual(s.verdict, "passed");
    assert.match(s.reason ?? "", /5 tries in a row didn't work/);
    assert.equal(brain.guard.ended, 1);
    assert.equal(asks, 5, "5 model asks for the 5 tries; the 6th answer came from the guard");
    assert.equal(moves.length, 1, "the 6th move was never asked for");
  });
});
