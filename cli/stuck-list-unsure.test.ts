// A goal that asks to see things listed ("check your orders are listed"), whose last step the loop guard
// stopped while its check held on the tab's heading: a page still showing only "Loading your orders..."
// after a bounded wait is a measured FAIL, not NOT SURE. The rules first, then whole runs on a local site
// with a scripted AI (no AI, no network). Trap: a list that loads never turns the unfinished step into a PASS.
//   node --test cli/stuck-list-unsure.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { listedStillLoading, loadingTiesGoal } from "../packages/scanner/src/tester/defects.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const GOAL = "open the Orders tab and check your orders are listed";

describe("a NOT SURE last step of a listed goal, on a page still loading what the goal lists", () => {
  const base = { verdict: "not_sure", last: true, submits: false, listedGoal: true, goal: GOAL, line: "Loading your orders..." };
  it("ties the loading line to the goal's own words", () => {
    assert.equal(loadingTiesGoal("Loading your orders...", GOAL), true);
    assert.equal(loadingTiesGoal("Loading recommendations...", GOAL), false);
    assert.equal(loadingTiesGoal("Please wait…", GOAL), false);
  });
  it("is waited on, then failed", () => assert.equal(listedStillLoading(base), true));
  it("never a step that passed, failed, saves, isn't last, or whose goal lists nothing", () => {
    assert.equal(listedStillLoading({ ...base, verdict: "passed" }), false);
    assert.equal(listedStillLoading({ ...base, verdict: "failed" }), false);
    assert.equal(listedStillLoading({ ...base, submits: true }), false);
    assert.equal(listedStillLoading({ ...base, last: false }), false);
    assert.equal(listedStillLoading({ ...base, listedGoal: false }), false);
  });
  it("never a loading line the goal doesn't name, nor none", () => {
    assert.equal(listedStillLoading({ ...base, line: "Loading recommendations..." }), false);
    assert.equal(listedStillLoading({ ...base, line: undefined }), false);
  });
});

const shell = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const PAGES: Record<string, string> = {
  "/orders-stuck": shell("Account", `<h1>Order History</h1><nav><button id="a">Overview</button><button id="o">Orders</button></nav><div id="v"><p>Welcome back</p></div><script>document.getElementById("o").onclick=()=>{document.getElementById("v").innerHTML="<p>Loading your orders...</p>"}</script>`),
  "/orders-good": shell("Account", `<h1>Order History</h1><nav><button id="a">Overview</button><button id="o">Orders</button></nav><div id="v"><p>Welcome back</p></div><script>document.getElementById("o").onclick=()=>{const v=document.getElementById("v");v.innerHTML="<p>Loading your orders...</p>";setTimeout(()=>{v.innerHTML="<ul><li>Order 1041 shipped</li><li>Order 1042 packed</li></ul>"},2500)}</script>`),
};

let site: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-stuck-list-"));
  dirs.push(d);
  return d;
};
before(async () => {
  site = createServer((req, res) => {
    const page = PAGES[(req.url ?? "/").split("?")[0]!];
    if (!page) return void res.writeHead(404).end("not found");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  site?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name) });
function scripted(plan: PlannedStep[], moves: Move[]): TesterBrain {
  const left = [...moves];
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.shift() ?? { type: "done" };
      return typeof m === "function" ? m(input) : m;
    },
  };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const run = async (path: string, brain: TesterBrain) => (await runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 1500, goal: GOAL, brain, noMedia: true })).result;

// The check holds on the page's heading at once; the actor keeps clicking and waiting on a list that never comes.
const plan = [step("Open the Orders tab", { kind: "text_visible", text: "Order History" }, "Click the Orders button and look at the list of your orders it shows")];
const moves = (): Move[] => [click("button", "Orders"), { type: "wait", ms: 1000 }, click("button", "Orders"), click("button", "Orders"), click("button", "Orders"), click("button", "Orders"), click("button", "Orders"), click("button", "Orders")];

describe("whole runs: the loop guard stops a step whose check held, on a list still loading", { concurrency: 2 }, () => {
  it("a list stuck on 'Loading your orders...': FAIL, quoting the line", async () => {
    const out = await run("/orders-stuck", scripted(plan, moves()));
    assert.equal(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    assert.match(out.steps[0]!.reason ?? "", /still shows only "Loading your orders\.\.\."/);
  });
  it("trap: a list that loads never turns the unfinished step into a PASS, nor a FAIL", async () => {
    const out = await run("/orders-good", scripted(plan, moves()));
    assert.notEqual(out.verdict, "fail", JSON.stringify(out.steps.map((s) => [s.verdict, s.reason])));
    if (out.verdict === "pass") assert.doesNotMatch(out.steps[0]!.reason ?? "", /loop guard/);
  });
});
