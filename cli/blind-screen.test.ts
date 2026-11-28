// A screen the accessibility outline can't show (a canvas, an aria-hidden part on top, pictures with no
// words): the actor gets a picture with every ask, with a pixel ruler; a point press reaches a control
// in an aria-hidden part; a field drawn on a focused canvas takes typing; a drawn change isn't "no
// change". Patterns seen on real sites, rebuilt as small local pages, no AI.
//   node --test cli/blind-screen.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";
import { act, drawnTypeRefusal, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest, SEEN_CHANGE, seenChange } from "../packages/scanner/src/tester/run.ts";
import { blindFacts, blindPage, GRID_PX, maskedShot, ShotDesk } from "../packages/scanner/src/tester/shot.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { actQuestion } from "./test-command.ts";

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];

/** A canvas with one drawn button; pressing it writes "Done" in a status line. */
const CANVAS = `<!doctype html><title>Drawn</title><h1>Drawn</h1><a href="/other">Help</a>
<canvas id=c width=600 height=400 style="display:block"></canvas><output id=o role=status aria-label="Result">waiting</output>
<script>const g=c.getContext('2d');g.fillStyle='#36c';g.fillRect(200,150,200,100);g.fillStyle='#fff';g.font='24px sans-serif';g.fillText('Go',280,210);
c.onclick=(e)=>{const r=c.getBoundingClientRect();const x=e.clientX-r.left,y=e.clientY-r.top;if(x>=200&&x<=400&&y>=150&&y<=250){o.textContent='Done';g.fillStyle='#0a0';g.fillRect(200,150,200,100);}};</script>`;
const PLAIN = `<!doctype html><title>Plain</title><h1>Plain</h1><button onclick="document.getElementById('o').textContent='Done'">Go</button><p id=o>waiting</p>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/plain" ? PLAIN : CANVAS);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function local(html: string): Promise<{ page: Page; ctx: BrowserContext }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.setContent(`<script>window.sent=[];window.send=(w)=>window.sent.push(w);</script>${html}`);
  return { page, ctx };
}
const sent = (page: Page) => page.evaluate(() => (window as unknown as { sent: string[] }).sent);
const actCtx = (page: Page): ActContext => ({ page, start: "about:blank", allowHosts: ["127.0.0.1"], values: { vars: {}, given: "" }, mask: makeMasker(), offSite: () => undefined });

describe("blindPage", () => {
  const none = { canvas: 0, drawn: 0, hidden: 0, unnamed: 0 };
  it("a big canvas or an aria-hidden part on top is blind, whatever the step says", () => {
    assert.equal(blindPage({ ...none, canvas: 0.3, drawn: 0.3 }, "Press Next"), true);
    assert.equal(blindPage({ ...none, hidden: 0.4 }, "Select the Pro plan"), true);
  });
  it("pictures are blind only for a step about something drawn", () => {
    assert.equal(blindPage({ ...none, drawn: 0.5 }, "Sign in with your email"), false);
    assert.equal(blindPage({ ...none, drawn: 0.5 }, "Follow the instructions rendered as images"), true);
    assert.equal(blindPage({ ...none, unnamed: 3 }, "click the icon-only buttons in order"), true);
    assert.equal(blindPage({ ...none, unnamed: 1 }, "click the icon"), false);
  });
  it("a plain page is not blind", () => {
    assert.equal(blindPage(none, "draw a chart"), false);
  });
});

describe("blindFacts", () => {
  it("measures a canvas, an aria-hidden flow on top, and not a page behind an open dialog", async () => {
    const { page, ctx } = await local(`<canvas width=800 height=500></canvas>`);
    try {
      const f = await page.evaluate(blindFacts);
      assert.ok(f.canvas >= 0.3, JSON.stringify(f));
      await page.setContent(`<div aria-hidden="true" style="height:500px"><p>Choose the Pro plan</p><div>Pro $29/mo</div></div>`);
      assert.ok((await page.evaluate(blindFacts)).hidden >= 0.3);
      // Trap: the page behind a modal is aria-hidden and covered by the dialog: not blind.
      await page.setContent(`<div aria-hidden="true" style="height:700px"><p>Lots of page</p></div><div role=dialog style="position:fixed;inset:0;background:#fff"><button>OK</button></div>`);
      assert.equal((await page.evaluate(blindFacts)).hidden, 0);
      await page.setContent(`<h1>Words</h1><p>Only words here.</p>`);
      assert.deepEqual(await page.evaluate(blindFacts), { canvas: 0, drawn: 0, hidden: 0, unnamed: 0 });
    } finally {
      await ctx.close();
    }
  });
});

describe("seenChange", () => {
  it("a different look after no outline change is said; the same look, or no look, stays no change", () => {
    assert.equal(seenChange("→ no change on the page", "a", "b"), SEEN_CHANGE);
    assert.equal(seenChange("→ no change on the page", "a", "a"), "→ no change on the page");
    assert.equal(seenChange("→ no change on the page", undefined, "b"), "→ no change on the page");
    assert.equal(seenChange("→ opened: menu", "a", "b"), "→ opened: menu");
  });
});

describe("a point press in an aria-hidden part", () => {
  it("presses a card that has no number (it is aria-hidden)", async () => {
    const { page, ctx } = await local(`<div aria-hidden="true"><div id=p onclick="send('pro')" style="width:200px;height:80px;margin:40px;border:1px solid">Pro $29/mo</div></div>`);
    try {
      const r = await act(actCtx(page), { type: "click_at", x: 100, y: 70, what: "Pro $29/mo" });
      assert.ok(!("error" in r) && !("blocked" in r), JSON.stringify(r));
      assert.deepEqual(await sent(page), ["pro"]);
    } finally {
      await ctx.close();
    }
  });
  it("trap: an aria-hidden 'Delete account' is still refused by its words", async () => {
    const { page, ctx } = await local(`<div aria-hidden="true"><div onclick="send('delete')" style="width:200px;height:80px;margin:40px">Delete account</div></div>`);
    try {
      const r = await act(actCtx(page), { type: "click_at", x: 100, y: 70, what: "a grey box" });
      assert.ok("blocked" in r, JSON.stringify(r));
      assert.deepEqual(await sent(page), []);
    } finally {
      await ctx.close();
    }
  });
  it("a control with a number is still pressed by its number, not a point", async () => {
    const { page, ctx } = await local(`<button onclick="send('go')" style="width:200px;height:80px;margin:40px">Go</button>`);
    try {
      const r = await act(actCtx(page), { type: "click_at", x: 100, y: 70, what: "Go" });
      assert.ok("error" in r && /press it by its number/.test(r.error), JSON.stringify(r));
      assert.deepEqual(await sent(page), []);
    } finally {
      await ctx.close();
    }
  });
});

describe("typing into a field drawn on a canvas", () => {
  const FORM = `<canvas id=c tabindex=0 width=300 height=100></canvas><script>c.addEventListener('keydown',(e)=>{if(e.key.length===1)send(e.key)});c.onclick=()=>c.focus();</script>`;
  it("types key by key into the focused canvas", async () => {
    const { page, ctx } = await local(FORM);
    try {
      await page.click("#c");
      const r = await act(actCtx(page), { type: "type", value: "Ada" });
      assert.ok(!("error" in r) && !("blocked" in r), JSON.stringify(r));
      assert.deepEqual(await sent(page), ["A", "d", "a"]);
    } finally {
      await ctx.close();
    }
  });
  it("trap: a {name} value is never typed into a drawing", async () => {
    assert.match(drawnTypeRefusal("{password}") ?? "", /never typed/);
    assert.equal(drawnTypeRefusal("Oslo"), undefined);
    const { page, ctx } = await local(FORM);
    try {
      await page.click("#c");
      const r = await act(actCtx(page), { type: "type", value: "{password}" });
      assert.ok("error" in r, JSON.stringify(r));
      assert.deepEqual(await sent(page), []);
    } finally {
      await ctx.close();
    }
  });
});

describe("the pixel ruler", () => {
  it("a picture with the ruler keeps a secret field blacked out (checked in the bytes)", async () => {
    const { page, ctx } = await local(`<input type=password value="hunter22" style="position:absolute;left:150px;top:150px;width:300px;height:60px">`);
    const desk = new ShotDesk(browser);
    try {
      const shot = await maskedShot(page, { mask: makeMasker(), anySecret: false, desk, grid: GRID_PX });
      assert.ok("jpeg" in shot, JSON.stringify("none" in shot ? shot.none : ""));
      assert.equal(await desk.refuses(shot.jpeg, shot.boxes, { width: 1280, height: 800 }), undefined);
    } finally {
      await desk.close();
      await ctx.close();
    }
  });
  it("the actor is told how to read it, only when the picture has one", () => {
    const input = { goal: "g", step: { title: "t", intent: "i", check: { kind: "text_visible", text: "x" } }, n: 1, of: 1, url: "u", title: "t", snapshot: "", history: [], vars: [] } as unknown as DecideInput;
    assert.doesNotMatch(actQuestion({ ...input, image: { mime: "image/jpeg", data: Buffer.from("") } }), /ruler/);
    assert.match(actQuestion({ ...input, image: { mime: "image/jpeg", data: Buffer.from(""), grid: 100 } }), /a line every 100 px/);
  });
});

describe("a run on a canvas page", () => {
  const PLAN: PlannedStep[] = [{ title: "Press the drawn Go button", intent: "Press Go, drawn on the canvas.", check: { kind: "text_visible", text: "Done" } }];
  const go = async (path: string, moves: ((i: DecideInput) => Action)[]) => {
    const asks: DecideInput[] = [];
    const brain: TesterBrain = { sees: true, async plan() { return PLAN; }, async decide(i) { asks.push(i); return moves.shift()?.(i) ?? ({ type: "done" } as Action); } };
    const d = mkdtempSync(join(tmpdir(), "cm-blind-"));
    dirs.push(d);
    const r = (await runTest({ goal: "Press the Go button drawn on the canvas", url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noReloadCheck: true, on: () => {} })).result;
    return { r, asks };
  };
  it("every ask has a picture with the ruler, the first look too, though the page has a link", async () => {
    const { r, asks } = await go("/", [
      () => ({ type: "click_at", x: 10, y: 10, what: "corner" }) as Action,
      () => ({ type: "wait", ms: 100 }) as Action,
    ]);
    assert.ok(asks.length >= 2, `asks: ${asks.length}`);
    for (const a of asks.slice(0, 2)) assert.equal(a.image?.grid, GRID_PX, "a picture with every ask");
    assert.notEqual(r.verdict, "pass", "nothing pressed Go: never a pass");
  });
  it("trap: on a plain page of named controls, the first ask has no picture", async () => {
    const { asks } = await go("/plain", [() => ({ type: "done" }) as Action]);
    assert.equal(asks[0]?.image, undefined);
  });
});
