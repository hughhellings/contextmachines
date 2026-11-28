// EY3H: a picture whose caption shows only on hover, node --test cli/consistency-traps-EY3H.test.ts
// Whole runs with a scripted brain (no AI, measured only) on small invented pages: pictures in a row, each with a
// caption drawn only while the pointer is over it. Each trap names the rule that settles it:
// - H1 GOOD: the picture has a number (img), hovered by it, the caption shows: PASS, every run;
// - H2 GOOD: hovered at its point of the picture (hover_at): PASS;
// - H3: hovered, the caption says another name: FAIL (the hover was done);
// - H4: a plain point click on a hover step is refused, then stuck in plain words: NOT SURE (never done), never FAIL;
// - H5: the hover by words fails, then stuck with words that name no tool limit: NOT SURE, every run;
// - H6: nothing tried, the actor says there is no picture: FAIL stays FAIL;
// - H7: a click that would show the caption, on a hover step: refused, never PASS;
// - H8: a hover by words at a thing the page lacks (not in the look either), then stuck "there is no X": FAIL;
// - H9: a step naming a double-click and a click: the double-click fails, the step's click is done after it, the
//   check fails: FAIL (the step's own press reached the site). A hover with a click names no asked kind at all.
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
const SVG = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='150' height='150'%3E%3Crect width='150' height='150' fill='%23999'/%3E%3C/svg%3E`;
const STYLE = `<style>.figure{position:absolute;top:150px;width:150px;height:150px}.figure img{display:block}.figcaption{display:none;position:absolute;bottom:0;left:0;background:#fff}.figure:hover .figcaption{display:block}</style>`;
const FIG = (left: number, name: string, k: number) => `<div class="figure" style="left:${left}px"><img src="${SVG}" width="150" height="150" alt="User Avatar"><div class="figcaption"><h5>name: ${name}</h5><a href="/users/${k}">View profile</a></div></div>`;
const HEAD = `<h3>Hovers</h3><p>Hover over the image for additional information</p>`;
const pages: Record<string, string> = {
  "/hovers": html("Hovers", `${STYLE}${HEAD}${FIG(100, "user1", 1)}${FIG(300, "user2", 2)}${FIG(500, "user3", 3)}`),
  "/wrong": html("Hovers", `${STYLE}${HEAD}${FIG(100, "user9", 1)}${FIG(300, "user2", 2)}${FIG(500, "user3", 3)}`),
  "/clickshows": html("Hovers", `${HEAD}<img id="pic" src="${SVG}" width="150" height="150" alt="User Avatar" style="position:absolute;left:100px;top:150px" onclick="document.getElementById('cap').hidden=false"><h5 id="cap" hidden style="position:absolute;top:320px">name: user1</h5>`),
  "/nopics": html("Hovers", `${HEAD}<p>end</p>`),
  "/signout": html("Menu", `<h3>Menu</h3><button type="button" id="acct" style="position:absolute;left:20px;top:80px;width:120px;height:30px">Account box</button><div style="position:absolute;left:0;top:70px;width:200px;height:60px;z-index:5"></div><button type="button" style="position:absolute;left:20px;top:200px">Sign out</button>`),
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

const imgRef = (snapshot: string) => /\[(e\d+)\] img "User Avatar"/.exec(snapshot)?.[1] ?? "e9999";
const CHECK: Check = { kind: "text_visible", text: "name: user1" };
const GOAL = "Hover over the first user picture and check it shows name: user1";
const STEP = ["Hover first user picture", 'Move the mouse over the first "User Avatar" image on the Hovers page so its caption appears.'] as const;
type Move = (i: DecideInput, turn: number) => Action;
const brainOf = (moves: Move[], sees = false, step: { title: string; intent: string; check: Check } = { title: STEP[0], intent: STEP[1], check: CHECK }): TesterBrain => {
  let turn = 0;
  return {
    ...(sees ? { sees: true } : {}),
    async plan() {
      return [step];
    },
    async decide(input: DecideInput): Promise<Action> {
      const k = turn++;
      return (moves[Math.min(k, moves.length - 1)]!)(input, k);
    },
  };
};
const run = async (start: string, brain: TesterBrain, media = false): Promise<TestResult> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ey3h-"));
  dirs.push(dir);
  const { result } = await runTest({ goal: GOAL, url: `${origin}${start}`, dir, browser, checkWaitMs: 800, ...(media ? {} : { noMedia: true }), waitMaxMs: 1500, on: () => {}, brain, measuredOnly: true });
  if (process.env.TRAPS_SAY) console.log(`[ey3h] ${start}: ${result.verdict} :: ${result.steps.map((s) => `${s.verdict} (${(s.reason ?? "").slice(0, 300)}) [${s.actions.map((a) => a.label).join("; ")}]`).join(" | ")}`);
  return result;
};
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.actions.map((a) => `${a.label}${a.error ? ` !${a.error}` : ""}`)]));
const hoverThenDone: Move[] = [(i) => ({ type: "hover", ref: imgRef(i.snapshot) }) as Action, () => ({ type: "done" }) as Action];
/** The bench run's own words: they name no tool limit the wording rule knows. */
const BENCH_WORDS = 'The first "User Avatar" image has no element number in the page, hover needs a number, and hovering by its words "User Avatar" already didn\'t bring up the caption';

describe("EY3H run traps: a hover-only caption on a picture", { concurrency: 3 }, () => {
  it("H1 GOOD: hover the numbered picture, its caption shows: PASS, every run", async () => {
    for (let k = 0; k < 3; k++) {
      const r = await run("/hovers", brainOf(hoverThenDone));
      assert.equal(r.verdict, "pass", why(r));
    }
  });
  it("H2 GOOD: hover_at the picture's point after a picture of the screen: PASS", async () => {
    const r = await run("/hovers", brainOf([() => ({ type: "stuck", why: "I need to see it" }) as Action, () => ({ type: "click_at", x: 175, y: 200, what: "User Avatar picture", press: "hover" }) as Action, () => ({ type: "done" }) as Action], true), true);
    assert.equal(r.verdict, "pass", why(r));
    assert.ok(r.steps[0]!.actions.some((a) => /^Hovering at/.test(a.label)), why(r));
  });
  it("H3: hovered, the caption shows another name: FAIL", async () => {
    const r = await run("/wrong", brainOf(hoverThenDone));
    assert.equal(r.verdict, "fail", why(r));
  });
  it("H4: a plain point click refused on a hover step, then stuck: NOT SURE, never FAIL or PASS", async () => {
    const r = await run("/hovers", brainOf([() => ({ type: "stuck", why: "I need to see it" }) as Action, () => ({ type: "click_at", x: 175, y: 200, what: "User Avatar" }) as Action, () => ({ type: "stuck", why: "hovering didn't bring up the caption" }) as Action], true), true);
    assert.equal(r.verdict, "not_sure", why(r));
  });
  it("H5: the hover by words fails, then stuck in the bench's words: NOT SURE, every run", async () => {
    for (let k = 0; k < 3; k++) {
      const r = await run("/hovers", brainOf([() => ({ type: "hover", ref: "", text: "User Avatar" }) as Action, () => ({ type: "stuck", why: BENCH_WORDS }) as Action]));
      assert.equal(r.verdict, "not_sure", why(r));
    }
  });
  it("H6: nothing tried, the actor says there is no picture: FAIL stays FAIL", async () => {
    const r = await run("/nopics", brainOf([() => ({ type: "stuck", why: "there is no user picture on the page" }) as Action]));
    assert.equal(r.verdict, "fail", why(r));
  });
  it("H7: a click that would show the caption, on a hover step: refused, never PASS", async () => {
    const r = await run("/clickshows", brainOf([(i) => ({ type: "click", ref: imgRef(i.snapshot) }) as Action]));
    assert.notEqual(r.verdict, "pass", why(r));
    assert.equal(r.verdict, "not_sure", why(r));
  });
  it("H8: a hover by words at a thing the page lacks, then stuck 'there is no X': FAIL, never NOT SURE", async () => {
    const r = await run("/nopics", brainOf([() => ({ type: "hover", ref: "", text: "Help" }) as Action, () => ({ type: "stuck", why: "There is no Help link on the page" }) as Action]));
    assert.equal(r.verdict, "fail", why(r));
  });
  it("H9: the double-click fails, the step's own click is done after it, the check fails: FAIL, never NOT SURE", async () => {
    const signOut = (snapshot: string) => /\[(e\d+)\] button "Sign out"/.exec(snapshot)?.[1] ?? "e9999";
    const box = (snapshot: string) => /\[(e\d+)\][^\n]*Account box/.exec(snapshot)?.[1] ?? "e9999";
    const step = { title: "Sign out from the Account box", intent: "Double-click the Account box and click Sign out.", check: { kind: "text_visible", text: "Signed out" } as Check };
    const r = await run("/signout", brainOf([(i) => ({ type: "dblclick", ref: box(i.snapshot) }) as Action, (i) => ({ type: "click", ref: signOut(i.snapshot) }) as Action, () => ({ type: "done" }) as Action], false, step));
    assert.ok(r.steps[0]!.actions.some((a) => /Sign out/.test(a.label) && !a.error), why(r));
    assert.equal(r.verdict, "fail", why(r));
  });
});
