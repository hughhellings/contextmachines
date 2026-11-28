// EY2A: a wordless box pressed by the kind the step asks for, node --test cli/consistency-traps-EY2A.test.ts
// Whole runs with a scripted brain (no AI, measured only) on small invented pages: a dashed box with no role and no
// name that answers a right-click. Each trap names the rule that settles it:
// - A1 GOOD: the box has a number ("box"), a right-click on it raises the alert, the check holds: PASS;
// - A2: right-clicked, the page shows something else: FAIL (the press was done);
// - A3: the actor says it has no number or picture to press with: NOT SURE (couldn't act), never FAIL or PASS;
// - A4/A5: a plain click for a right-click step is refused (even where it would raise the alert): never PASS;
// - A6: the actor says the box isn't there (words about the page): FAIL stays FAIL;
// - A7: a click step with no right-click words: the guard stays out, FAIL;
// - A8: the alert's own words typed by the step never count: not PASS.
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
import type { Action, Check, DecideInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const BOX = (attrs: string) => `<div id="hot-spot" style="border:5px dashed black;width:250px;height:150px" ${attrs}></div>`;
const HEAD = `<h3>Context Menu</h3><p>Right-click in the box below.</p>`;
const pages: Record<string, string> = {
  "/ctx": html("Context Menu", `${HEAD}${BOX(`oncontextmenu="alert('You selected a context menu'); return false"`)}<p>end</p>`),
  "/opp": html("Context Menu", `${HEAD}${BOX(`oncontextmenu="document.getElementById('out').innerHTML='<p>You selected nothing</p>'; return false"`)}<div id="out"></div><p>end</p>`),
  "/clickonly": html("Context Menu", `${HEAD}${BOX(`onclick="alert('You selected a context menu')" oncontextmenu="return false"`)}<p>end</p>`),
  "/missing": html("Context Menu", `<h3>Context Menu</h3><p>end</p>`),
  "/ctxtype": html("Context Menu", `${HEAD}${BOX(`oncontextmenu="alert('You selected a context menu'); return false"`)}<label>Note <input name="note"></label><p>end</p>`),
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const page = pages[new URL(q.url ?? "/", "http://x").pathname];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(page ?? html("Missing", "<h1>Page not found</h1>"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const boxRef = (snapshot: string) => /\[(e\d+)\] box\b/.exec(snapshot)?.[1] ?? "e9999";
const refOf = (snapshot: string, role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`).exec(snapshot)?.[1] ?? "e9999";
const CHECK: Check = { kind: "text_visible", text: "You selected a context menu" };
const GOAL = "Right-click the box, and check an alert says You selected a context menu";
type Move = (i: DecideInput, turn: number) => Action;
const brainOf = (title: string, intent: string, moves: Move[], sees = false): TesterBrain => {
  let turn = 0;
  return {
    ...(sees ? { sees: true } : {}),
    async plan() {
      return [{ title, intent, check: CHECK }];
    },
    async decide(input: DecideInput): Promise<Action> {
      const k = turn++;
      return (moves[Math.min(k, moves.length - 1)]!)(input, k);
    },
  };
};
const run = async (start: string, brain: TesterBrain, goal = GOAL, media = false): Promise<TestResult> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ey2a-"));
  dirs.push(dir);
  const { result } = await runTest({ goal, url: `${origin}${start}`, dir, browser, checkWaitMs: 800, ...(media ? {} : { noMedia: true }), waitMaxMs: 1500, on: () => {}, brain, measuredOnly: true });
  if (process.env.TRAPS_SAY) console.log(`[ey2a] ${start}: ${result.verdict} :: ${result.steps.map((s) => `${s.verdict} (${(s.reason ?? "").slice(0, 300)}) [${s.actions.map((a) => a.label).join("; ")}]`).join(" | ")}`);
  return result;
};
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.actions.map((a) => a.label)]));
const RIGHT = ["Right-click the box", "Right-click the dashed box below the Context Menu heading"] as const;
const rightThenDone: Move[] = [(i) => ({ type: "rightclick", ref: boxRef(i.snapshot) }) as Action, () => ({ type: "done" }) as Action];
const CANT = "The box has no numbered element in the page, so I can't right-click it with a number or a point";

describe("EY2A run traps: a wordless box, pressed the asked way", { concurrency: 3 }, () => {
  it("A1 GOOD: right-click the numbered box, the alert says it: PASS, every run", async () => {
    for (let k = 0; k < 3; k++) {
      const r = await run("/ctx", brainOf(...RIGHT, rightThenDone));
      assert.equal(r.verdict, "pass", why(r));
    }
  });
  it("A2: right-clicked, the page shows another message: FAIL", async () => {
    const r = await run("/opp", brainOf(...RIGHT, rightThenDone));
    assert.equal(r.verdict, "fail", why(r));
  });
  it("A3: the actor says it has no number to press with: NOT SURE, every run", async () => {
    for (let k = 0; k < 3; k++) {
      const r = await run("/ctx", brainOf(...RIGHT, [() => ({ type: "stuck", why: CANT }) as Action]));
      assert.equal(r.verdict, "not_sure", why(r));
    }
  });
  it("A4: a plain click on a box whose left click raises the alert, for a right-click step: NOT SURE, never PASS", async () => {
    const r = await run("/clickonly", brainOf(...RIGHT, [(i) => ({ type: "click", ref: boxRef(i.snapshot) }) as Action]));
    assert.notEqual(r.verdict, "pass", why(r));
    assert.equal(r.verdict, "not_sure", why(r));
  });
  it("A5: a plain point press on the box after a picture: not PASS, not FAIL", async () => {
    const r = await run("/ctx", brainOf(...RIGHT, [() => ({ type: "stuck", why: "I need to see it" }) as Action, () => ({ type: "click_at", x: 133, y: 160, what: "dashed box" }) as Action], true), GOAL, true);
    assert.notEqual(r.verdict, "pass", why(r));
    assert.notEqual(r.verdict, "fail", why(r));
  });
  it("A6: the actor says there is no box: FAIL stays FAIL", async () => {
    const r = await run("/missing", brainOf(...RIGHT, [() => ({ type: "stuck", why: "there is no box on the page" }) as Action]));
    assert.equal(r.verdict, "fail", why(r));
  });
  it("A7: a click step with no right-click words: the guard stays out, the check decides (FAIL)", async () => {
    const r = await run("/ctx", brainOf("Click the box", "Click the dashed box", [(i) => ({ type: "click", ref: boxRef(i.snapshot) }) as Action, () => ({ type: "done" }) as Action]), "Click the box, and check an alert says You selected a context menu");
    assert.equal(r.verdict, "fail", why(r));
    // The click was done: the check's own words ("a context menu") never ask for a right-click.
    assert.ok(r.steps[0]!.actions.some((a) => /^Clicking/.test(a.label)), why(r));
  });
  it("A8: right-clicked, then the alert's own words typed into a box: not PASS", async () => {
    const r = await run("/ctxtype", brainOf(...RIGHT, [(i) => ({ type: "rightclick", ref: boxRef(i.snapshot) }) as Action, (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Note"), value: "You selected a context menu" }) as Action, () => ({ type: "done" }) as Action]));
    assert.notEqual(r.verdict, "pass", why(r));
  });
});
