// Drawn pages, read: a press at a point keeps what the AI aimed at in its label
// (the history of a long drawn run); a text check whose words are only drawn on a canvas is judged on a
// picture, only on an exact reading; a judge's picture quote isn't counted "already there" on a screen
// that changed; the planner keeps drawn words off text_visible and a run of screens in one step.
// Small local pages, no AI, no network.
//   node --test cli/drawn-reading.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { act, type ActContext, labelOf, pointSaid } from "../packages/scanner/src/tester/act.ts";
import { drawnTextClaim, drawnTextRead, drawnTextWanted, judgedOutcome, pictureQuoteNew } from "../packages/scanner/src/tester/judge.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { blindFacts, blindPage, screenHash } from "../packages/scanner/src/tester/shot.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";
import { actQuestion, PLAN_SYSTEM, PLAN_SYSTEM_MEASURED } from "./test-command.ts";

describe("a point press says what the AI aimed at", () => {
  it("a key drawn on a canvas has no words of its own: the label keeps the AI's reading", () => {
    const l = labelOf({ type: "click_at", x: 364, y: 363, name: "", what: "3" } as CachedAction);
    assert.equal(l, "Clicking at (364, 363) (the AI aimed at '3')");
  });
  it("words of the element itself win; nothing said, nothing added", () => {
    assert.equal(labelOf({ type: "click_at", x: 1, y: 2, name: "Next", what: "next arrow" } as CachedAction), "Clicking at (1, 2) on 'Next'");
    assert.equal(labelOf({ type: "click_at", x: 1, y: 2, name: "" } as CachedAction), "Clicking at (1, 2)");
    assert.equal(pointSaid("   "), "");
  });
  it("a drag keeps its pixels after the reading", () => {
    assert.match(labelOf({ type: "click_at", x: 4, y: 5, name: "", what: "blue square", press: "drag", by: "300,0" } as CachedAction), /^Dragging at \(4, 5\) \(the AI aimed at 'blue square'\) by 300,0 px$/);
  });
  it("trap: a --var value in the reading is masked", () => {
    const mask = makeMasker({ code: "S3CRET99" });
    assert.doesNotMatch(labelOf({ type: "click_at", x: 1, y: 1, name: "", what: "S3CRET99" } as CachedAction, mask), /S3CRET99/);
  });
});

describe("a text check on words only drawn", () => {
  const base = { kind: "text_visible", text: "3141592653", inText: false, blind: true, pressedAt: true, screenChanged: true, typed: [] as string[] };
  it("is judged on a picture when the screen is drawn, pressed at points, and changed", () => {
    assert.equal(drawnTextWanted(base), true);
    assert.match(drawnTextClaim("3141592653"), /"3141592653".*exactly/);
  });
  it("trap: words in the page's text keep the measured check", () => assert.equal(drawnTextWanted({ ...base, inText: true }), false));
  it("trap: a screen the outline shows keeps the measured check", () => assert.equal(drawnTextWanted({ ...base, blind: false }), false));
  it("trap: no press at a point keeps the measured check", () => assert.equal(drawnTextWanted({ ...base, pressedAt: false }), false));
  it("trap: a screen that looks as it did, or wasn't measured, keeps it", () => {
    assert.equal(drawnTextWanted({ ...base, screenChanged: false }), false);
    assert.equal(drawnTextWanted({ ...base, screenChanged: undefined }), false);
  });
  it("trap: words the test typed itself never count", () => assert.equal(drawnTextWanted({ ...base, typed: ["code 3141592653"] }), false));
  it("trap: only text checks", () => assert.equal(drawnTextWanted({ ...base, kind: "url_contains" }), false));
  it("a holds is taken only when the judge's own words repeat the text exactly", () => {
    assert.equal(drawnTextRead("The drawn display reads 3141592653 above the keypad.", "3141592653"), true);
    assert.equal(drawnTextRead("display: 3 1 4 1 5 9 2 6 5 3", "3141592653"), false);
  });
  it("trap: a misread, an extra digit or a longer number is never the text", () => {
    assert.equal(drawnTextRead("The display reads 3141592658.", "3141592653"), false);
    assert.equal(drawnTextRead("The display reads 31415926533.", "3141592653"), false);
    assert.equal(drawnTextRead("The display reads x3141592653.", "3141592653"), false);
    assert.equal(drawnTextRead("The display shows the code.", "3141592653"), false);
  });
});

describe("a picture quote on a screen that changed", () => {
  const outline = 'heading "Canvas Whiteboard" [level=1]\nimg "whiteboard"';
  const answer = { verdict: "holds", reasoning: "The canvas now shows a green Design saved banner.", evidence: ['heading "Canvas Whiteboard" [level=1]', '[screenshot] green text "Design saved" under the board'] };
  it("isn't 'already there' when the screen's look changed since the step began", () => {
    const out = judgedOutcome(answer, outline, true, { before: outline, screenChanged: true });
    assert.equal(out.verdict, "holds", out.reason);
    assert.equal(pictureQuoteNew(1, true), true);
  });
  it("trap: on a screen that looks as it did, the old outline quotes keep the doubt", () => {
    const out = judgedOutcome(answer, outline, true, { before: outline, screenChanged: false });
    assert.equal(out.verdict, "not_sure");
    assert.match(out.reason, /already on the page/);
  });
  it("trap: a screen not measured keeps the doubt", () => {
    assert.equal(judgedOutcome(answer, outline, true, { before: outline }).verdict, "not_sure");
  });
  it("trap: with no picture quote, a changed screen changes nothing", () => {
    const only = { ...answer, evidence: ['heading "Canvas Whiteboard" [level=1]'] };
    assert.equal(judgedOutcome(only, outline, true, { before: outline, screenChanged: true }).verdict, "not_sure");
    assert.equal(pictureQuoteNew(0, true), false);
  });
  it("trap: a picture quote with no picture sent is never taken", () => {
    assert.equal(judgedOutcome(answer, outline, false, { before: outline, screenChanged: true }).verdict, "not_sure");
  });
});

describe("the prompts", () => {
  it("the planner keeps drawn words off text_visible and a run of screens in one step", () => {
    assert.match(PLAN_SYSTEM, /drawn on a canvas.*never text_visible on words only drawn/);
    assert.match(PLAN_SYSTEM, /check them with judged, or with the page's own text/);
    assert.match(PLAN_SYSTEM, /is ONE step checked by how it ends/);
    assert.match(PLAN_SYSTEM_MEASURED, /check them with the page's own text/);
    assert.doesNotMatch(PLAN_SYSTEM_MEASURED, /judged/);
  });
  it("the actor is told to read where things stand from the picture", () => {
    const q = actQuestion({ goal: "g", step: { title: "t", intent: "i", check: { kind: "none" } }, n: 1, of: 1, url: "http://127.0.0.1/", title: "", snapshot: "", history: [], vars: [], image: { mime: "image/jpeg", data: Buffer.from("x"), grid: 100 } } as never);
    assert.match(q, /read from the picture where things stand/);
  });
});

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});
const actCtx = (page: Page): ActContext => ({ page, start: "about:blank", allowHosts: ["127.0.0.1"], values: { vars: {}, given: "" }, mask: makeMasker(), offSite: () => undefined });

describe("in a real browser", () => {
  it("a drawn keypad: the press keeps its reading, the display is drawn only, and the screen's look changes", async () => {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const page = await ctx.newPage();
    try {
      await page.setContent(`<body style="margin:0"><h1>Drawn keypad</h1><canvas id="c" width="420" height="400" aria-hidden="true" style="display:block"></canvas><output role="status">waiting</output>
<script>const c=document.getElementById('c'),x=c.getContext('2d');let v='';
function draw(){x.fillStyle='#fff';x.fillRect(0,0,420,400);x.fillStyle='#000';x.font='30px sans-serif';x.fillText(v||'-',20,40);x.fillRect(20,100,100,80);}
draw();c.addEventListener('click',(e)=>{if(e.offsetY>100&&e.offsetY<180&&e.offsetX>20&&e.offsetX<120){v+='3';draw();}});</script></body>`);
      const about = "Enter code on the drawn keypad";
      assert.equal(blindPage(await page.evaluate(blindFacts), about), true);
      const before = await screenHash(page);
      const r = await act(actCtx(page), { type: "click_at", x: 60, y: 180, what: "3" });
      assert.ok("done" in r, JSON.stringify(r));
      assert.match(r.label, /\(the AI aimed at '3'\)/);
      const now = await screenHash(page);
      assert.ok(before && now && before !== now);
      // The drawn "3" is in no page text: the measured text check can't see it.
      assert.equal((await page.evaluate(() => document.body.innerText)).includes("3"), false);
    } finally {
      await ctx.close();
    }
  });
  it("instructions drawn into pictures with no words and icon-only tiles: the screen is pictured", async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    try {
      const icon = `<svg width="48" height="48" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/></svg>`;
      await page.setContent(`<body><h1>Image UI</h1><img alt="" width="640" height="48" src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='640' height='48'><text x='10' y='30'>Click the star</text></svg>"><div style="display:flex;gap:40px"><div>${icon}</div><div>${icon}</div><div>${icon}</div></div></body>`);
      assert.equal(blindPage(await page.evaluate(blindFacts), "Follow the instructions shown as images, clicking each icon-only button"), true);
    } finally {
      await ctx.close();
    }
  });
});
