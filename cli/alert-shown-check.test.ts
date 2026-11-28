// A step's words said by a native browser alert its own action raised count as shown (text_visible),
// as an AI judge reads them: "Right-click the box, and check an alert says You selected a context menu".
// Traps: an alert raised on page load, before the step acted, never counts; an alert that says other
// words never counts. Our own small local page.
//   node --test cli/alert-shown-check.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const PAGE = (path: string) => `<!doctype html><title>Menu</title><h1>Context menu</h1><p>Use the button below.</p>
<button id="b">Show menu</button>
<script>
${path === "/onload" ? "alert('You selected a context menu');" : ""}
document.getElementById('b').onclick = () => alert(${path === "/other" ? "'Something else happened'" : "'You selected a context menu'"});
</script>`;
let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(PAGE(req.url ?? "/"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};
const GOAL = "Press Show menu, and check an alert says You selected a context menu";
const PLAN: PlannedStep[] = [{ title: "Press Show menu", intent: "Press the Show menu button to bring up its alert.", check: { kind: "text_visible", text: "You selected a context menu" } }];
const go = async (path: string, press = true) => {
  const moves: ((i: DecideInput) => Action)[] = [...(press ? [(i: DecideInput) => ({ type: "click", ref: refOf(i.snapshot, "button", "Show menu") }) as Action] : []), () => ({ type: "done" }) as Action, () => ({ type: "done" }) as Action];
  const brain: TesterBrain = { async plan() { return PLAN; }, async decide(i) { return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i); } };
  const d = mkdtempSync(join(tmpdir(), "cm-alert-"));
  dirs.push(d);
  return (await runTest({ goal: GOAL, url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
};

describe("words a browser alert said", () => {
  it("the step's own press raised the alert with the words: its check holds", async () => {
    const r = await go("/");
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
  it("trap: an alert that said other words never holds", async () => {
    const r = await go("/other");
    assert.notEqual(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.notEqual(r.verdict, "pass");
  });
  it("trap: an alert on page load, before the step acted, never holds", async () => {
    const r = await go("/onload", false);
    assert.notEqual(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.notEqual(r.verdict, "pass");
  });
});

describe("a judged check is told what the step's alert said", () => {
  const JUDGED: PlannedStep[] = [{ title: "Press Show menu", intent: "Press the Show menu button to bring up its alert.", check: { kind: "judged", claim: "A browser alert says the context menu was selected" } }];
  const judgedRun = async (path: string, press = true) => {
    const seen: JudgeInput[] = [];
    const moves: ((i: DecideInput) => Action)[] = [...(press ? [(i: DecideInput) => ({ type: "click", ref: refOf(i.snapshot, "button", "Show menu") }) as Action] : []), () => ({ type: "done" }) as Action, () => ({ type: "done" }) as Action];
    const brain: TesterBrain = {
      async plan() { return JUDGED; },
      async decide(i) { return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i); },
      async judge(i) { seen.push(i); return { verdict: "not_sure", reasoning: "test", evidence: [] }; },
    };
    const d = mkdtempSync(join(tmpdir(), "cm-alert-j-"));
    dirs.push(d);
    await runTest({ goal: "Press Show menu, and check an alert says the context menu was selected", url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });
    return seen;
  };
  it("the judge's outline holds 'a browser alert said ...' for the step's own alert", async () => {
    const seen = await judgedRun("/");
    assert.ok(seen.some((j) => j.outline.includes('a browser alert said "You selected a context menu"')), seen.map((j) => j.outline.slice(-300)).join("\n---\n"));
  });
  it("trap: an alert on page load, before the step acted, is never told to the judge", async () => {
    const seen = await judgedRun("/onload", false);
    assert.ok(seen.length > 0, "the judge was asked");
    assert.ok(seen.every((j) => !j.outline.includes("a browser alert said")));
  });
});
