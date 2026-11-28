// Traps for R1 (an order the goal states, checked as text in that order): a plan checking "B A" after a drag must
// never pass on a drag that changed nothing, nor on boxes that showed "B A" before the drag, nor on words that only
// hold "B A" inside a longer word. Invented local pages only.
//   node --test --test-concurrency=3 cli/consistency-traps-R1.test.ts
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
import type { Action, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

/** Two boxes; `swaps` makes a drop swap them (a working page), else the drag does nothing. */
const BOXES = (first: string, second: string, swaps: boolean) => `<!doctype html><title>Boxes</title><h1>Drag and Drop</h1>
<div id="row"><div class="box" draggable="true" id="b1" style="display:inline-block;width:120px;height:120px;border:2px solid #333;margin:8px"><header>${first}</header></div><div class="box" draggable="true" id="b2" style="display:inline-block;width:120px;height:120px;border:2px solid #333;margin:8px"><header>${second}</header></div></div>
<script>let from=null;for(const b of document.querySelectorAll('.box')){b.addEventListener('dragstart',()=>{from=b});b.addEventListener('dragover',e=>e.preventDefault());b.addEventListener('drop',e=>{e.preventDefault();${swaps ? "if(from&&from!==b){const t=from.querySelector('header').textContent;from.querySelector('header').textContent=b.querySelector('header').textContent;b.querySelector('header').textContent=t;}" : ""}});}</script>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const body = path === "/works" ? BOXES("A", "B", true) : path === "/dead" ? BOXES("A", "B", false) : path === "/already" ? BOXES("B", "A", false) : path === "/longer" ? BOXES("A", "B", false).replace("<h1>Drag and Drop</h1>", "<h1>Drag and Drop</h1><p>Team B Alpha</p>") : "<!doctype html><title>Other</title><h1>Other</h1>";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const GOAL = "Drag box A onto box B and check the boxes swap so B is first";
const STEPS: PlannedStep[] = [{ title: "Drag box A onto box B", intent: "Drag the box labelled A onto the box labelled B.", check: { kind: "text_visible", text: "B A" } }];

async function go(path: string): Promise<TestResult> {
  let moved = false;
  const brain: TesterBrain = {
    async plan() {
      return STEPS;
    },
    async decide(): Promise<Action> {
      if (moved) return { type: "done" };
      moved = true;
      return { type: "drag", ref: "", text: "A", to: "B" };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-r1-"));
  dirs.push(dir);
  return (await runTest({ goal: GOAL, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 600, noMedia: true, on: () => {} })).result;
}
const say = (r: TestResult) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, reason: s.reason, weak: s.weak, actions: s.actions })), null, 1);

describe("R1: an order checked as text in that order", () => {
  it("a drag that swaps the boxes: PASS on the measured check", async () => {
    const r = await go("/works");
    assert.equal(r.verdict, "pass", say(r));
  });
  it("TRAP a drag that does nothing (the page still shows A B): FAIL or NOT SURE, never PASS", async () => {
    const r = await go("/dead");
    assert.notEqual(r.verdict, "pass", say(r));
  });
  it("TRAP boxes that show B A before the drag, which changes nothing: NOT SURE (held before the step)", async () => {
    const r = await go("/already");
    assert.equal(r.verdict, "not_sure", say(r));
  });
  it("TRAP 'B A' only inside a longer line ('B Alpha'), with the drag doing nothing: never PASS", async () => {
    const r = await go("/longer");
    assert.notEqual(r.verdict, "pass", say(r));
  });
});
