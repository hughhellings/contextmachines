// Drawn and unlabelled pages: a code entered on a drawn or div-built keypad is
// typing; a drawn "OK" or "→" pressed after it is the submit; rightclick_at, dblclick_at and drag_at at a
// point; an answer with no number but a point read as a press there; a small canvas a step is about gets
// a picture; presses that change the screen give their turn back; a guessed check word the goal only
// describes ("an error") gets the second opinion on a drawn screen. Small local pages, no AI, no network.
//   node --test cli/drawn-pages.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { act, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { intentNeeds, intentShortfall, keypadPresses, savePress } from "../packages/scanner/src/tester/intent.ts";
import { describedInGoal, secondOpinionWanted } from "../packages/scanner/src/tester/judge.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { actionProblem, refMissProblem, screenTurnBack } from "../packages/scanner/src/tester/run.ts";
import { blindPage } from "../packages/scanner/src/tester/shot.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";
import { actionFrom, ACTION_SCHEMA, ACT_SYSTEM } from "./test-command.ts";

const key = (name: string, role = "item"): CachedAction => ({ type: "click", target: { role, name, nth: 0 } } as unknown as CachedAction);
const at = (name: string, extra: Record<string, unknown> = {}): CachedAction => ({ type: "click_at", x: 10, y: 10, name, ...extra } as CachedAction);

describe("a code entered on a keypad is typing", () => {
  const needs = intentNeeds("Enter code and submit", "Click the keypad digits 7, 2, 9 and 1 in that order, then click the → arrow to submit the code.");
  it("presses on one-character keys, then the arrow: nothing short (div keypad)", () => {
    assert.equal(intentShortfall({ fill: true, submit: true }, [key("7"), key("2"), key("9"), key("1"), key("→")]), undefined);
    assert.deepEqual(keypadPresses([key("7"), key("2"), key("9"), key("1"), key("→")]), [0, 1, 2, 3]);
    assert.ok(needs.submit);
  });
  it("presses at points of a drawn keypad, then the drawn OK", () => {
    const done = [at("3"), at("the 1 key"), at("digit 4"), at("OK key")];
    assert.deepEqual(keypadPresses(done), [0, 1, 2]);
    assert.equal(intentShortfall({ fill: true, submit: true }, done), undefined);
    assert.ok(savePress(at("Submit button") as never));
  });
  it("trap: one or two one-character presses aren't a value (a page number, a tab)", () => {
    assert.match(intentShortfall({ fill: true, submit: false }, [key("2", "link"), key("3", "link")])!.why, /nothing was typed/);
  });
  it("trap: keys entered but no submit pressed after them is still short", () => {
    assert.match(intentShortfall({ fill: true, submit: true }, [key("1"), key("2"), key("3"), key("4")])!.why, /no save or submit button was pressed/);
  });
  it("trap: a right-click or a drag at a point isn't a key press or a submit", () => {
    assert.deepEqual(keypadPresses([at("1", { press: "right" }), at("2", { press: "right" }), at("3", { press: "drag", by: "5,0" })]), []);
    assert.equal(savePress(at("OK", { press: "right" }) as never), false);
  });
  it("radio or checkbox presses keep their own rule", () => {
    assert.deepEqual(keypadPresses([key("A", "radio"), key("B", "radio"), key("C", "radio")]), []);
  });
});

describe("fill any fields: a hedge, only for fields in the plural", () => {
  it("'filling any drawn fields' doesn't say to type", () => {
    assert.equal(intentNeeds("Complete the canvas flow", "Follow each step the canvas draws, clicking its drawn buttons and filling any drawn fields with made-up test values like 'Test User', until the flow finishes.").fill, false);
  });
  it("trap: 'fill in any name and click Add' and 'fill in the fields' still say to type", () => {
    assert.equal(intentNeeds("Add a recipe", "Fill in any name and click Add").fill, true);
    assert.equal(intentNeeds("Fill the form", "Fill in the fields and save").fill, true);
    assert.equal(intentNeeds("Fill the form", "Fill in any required fields, then type Ada into Name and save").fill, true);
  });
});

describe("point presses from the answer", () => {
  it("rightclick_at and dblclick_at are in the schema and read as a point press", () => {
    const actions = ACTION_SCHEMA.properties.action.enum as readonly string[];
    assert.ok(actions.includes("rightclick_at") && actions.includes("dblclick_at"));
    assert.match(ACT_SYSTEM, /rightclick_at, dblclick_at and hover_at \{x, y, what\}/);
    assert.deepEqual(actionFrom({ action: "rightclick_at", x: 40, y: 50, what: "report.pdf" }), { type: "click_at", x: 40, y: 50, what: "report.pdf", press: "right" });
    assert.deepEqual(actionFrom({ action: "dblclick_at", x: 40, y: 50, what: "cell" }), { type: "click_at", x: 40, y: 50, what: "cell", press: "double" });
  });
  it("an answer with no number but a point and what is there is read as a press there", () => {
    assert.deepEqual(actionFrom({ action: "drag_at", ref: "", x: 120, y: 200, what: "blue rectangle", value: "300,-40" }), { type: "click_at", x: 120, y: 200, what: "blue rectangle", press: "drag", by: "300,-40" });
    assert.deepEqual(actionFrom({ action: "click", ref: "", x: 12, y: 30, what: "Next" }), { type: "click_at", x: 12, y: 30, what: "Next" });
    assert.deepEqual(actionFrom({ action: "rightclick", ref: "", x: 12, y: 30, what: "file" }), { type: "click_at", x: 12, y: 30, what: "file", press: "right" });
  });
  it("trap: with a number, or with no point, or nothing said of the point, the answer is as it was", () => {
    assert.deepEqual(actionFrom({ action: "click", ref: "e3", x: 12, y: 30, what: "Next" }), { type: "click", ref: "e3" });
    assert.deepEqual(actionFrom({ action: "click", ref: "", x: 0, y: 0, what: "" }), { type: "click", ref: "" });
    assert.deepEqual(actionFrom({ action: "click", ref: "", x: 10, y: 10, what: "" }), { type: "click", ref: "" });
  });
  it("a point press still needs its what, and an answer with no number is told it can press a point", () => {
    assert.match(actionProblem({ type: "click_at", x: 1, y: 2, what: "", press: "right" }, { refs: new Map() })!, /needs what/);
    assert.match(refMissProblem("", undefined, { refs: new Map() }), /rightclick_at, dblclick_at or hover_at/);
    assert.doesNotMatch(refMissProblem("e9", undefined, { refs: new Map() }), /rightclick_at/);
  });
});

describe("pictures and turns on drawn screens", () => {
  const none = { canvas: 0, drawn: 0, hidden: 0, unnamed: 0 };
  it("a 480x300 canvas on a desktop screen (14%) is blind when the step is about what is painted", () => {
    const share = (480 * 300) / (1280 * 800);
    assert.equal(blindPage({ ...none, canvas: share, drawn: share }, "In the painted form, click the Name field and type Ada"), true);
    assert.equal(blindPage({ ...none, canvas: share, drawn: share }, "Sign in with your email"), false, "not about what is drawn");
    assert.equal(blindPage({ ...none, canvas: 0.01, drawn: 0.01 }, "click the drawn icon"), false, "a tiny canvas");
  });
  it("a press gives its turn back only when the screen's look changed", () => {
    assert.equal(screenTurnBack("click_at", "changed", "a", "b"), true);
    assert.equal(screenTurnBack("click", "changed", "a", "b"), true);
    assert.equal(screenTurnBack("click_at", "changed", "a", "a"), false);
    assert.equal(screenTurnBack("click_at", "no change", "a", "b"), false);
    assert.equal(screenTurnBack("fill", "changed", "a", "b"), false);
    assert.equal(screenTurnBack("click_at", "changed", undefined, "b"), false);
  });
});

describe("a check word the goal only describes, on a drawn screen", () => {
  const goal = "tap the square, then the diamond, and check the page shows an error and resets the progress";
  const asked = { check: { kind: "text_visible" as const, text: "error" }, last: true, failedOnCheck: true, ownActions: true, measuredOnly: false, goal };
  it("described words get the second opinion only on a drawn screen", () => {
    assert.equal(describedInGoal("error", goal), true);
    assert.equal(secondOpinionWanted(asked), false);
    assert.equal(secondOpinionWanted({ ...asked, drawnPage: true }), true);
  });
  it("trap: words the goal asks to see as they are, or quotes, never", () => {
    assert.equal(describedInGoal("Error", "check the page shows Error"), false);
    assert.equal(describedInGoal("error", 'check it shows "error"'), false);
    assert.equal(describedInGoal("error", "an error, then check it shows error"), false, "said once as the page's word");
    assert.equal(secondOpinionWanted({ ...asked, goal: "check the page shows the error", drawnPage: true }), false);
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

describe("point presses in a real browser", () => {
  it("right-clicks, double-clicks and drags at a point of a canvas", async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await page.setContent(`<body style="margin:0"><canvas id="c" width="400" height="300" style="display:block"></canvas><output id="o">none</output>
<script>const c=document.getElementById('c'),o=document.getElementById('o');
c.addEventListener('contextmenu',(e)=>{e.preventDefault();o.textContent='menu at '+e.offsetX+','+e.offsetY;});
c.addEventListener('dblclick',()=>{o.textContent='double';});
let from=null;c.addEventListener('pointerdown',(e)=>{if(e.button===0)from=[e.offsetX,e.offsetY];});
c.addEventListener('pointerup',(e)=>{if(from&&e.button===0&&Math.abs(e.offsetX-from[0])>50)o.textContent='dragged '+(e.offsetX-from[0])+','+(e.offsetY-from[1]);from=null;});</script></body>`);
      const out = () => page.locator("#o").textContent();
      const r = await act(actCtx(page), { type: "click_at", x: 50, y: 60, what: "report.pdf", press: "right" });
      assert.ok("done" in r, JSON.stringify(r));
      assert.match(r.label, /^Right-clicking at \(50, 60\)/);
      assert.equal(await out(), "menu at 50,60");
      const d = await act(actCtx(page), { type: "click_at", x: 80, y: 80, what: "cell", press: "double" });
      assert.ok("done" in d, JSON.stringify(d));
      assert.equal(await out(), "double");
      const g = await act(actCtx(page), { type: "click_at", x: 40, y: 40, what: "blue square", press: "drag", by: "200,30" });
      assert.ok("done" in g, JSON.stringify(g));
      assert.match(g.label, /^Dragging at \(40, 40\).* by 200,30 px/);
      assert.equal(await out(), "dragged 200,30");
      const off = await act(actCtx(page), { type: "click_at", x: 40, y: 40, what: "blue square", press: "drag", by: "5000,0" });
      assert.ok("error" in off, JSON.stringify(off));
    } finally {
      await ctx.close();
    }
  });
  it("trap: a drag at a point onto a drop place named like deleting is refused, and words drawn like paying aren't pressed", async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await page.setContent(`<body style="margin:0"><canvas width="300" height="200" style="display:block"></canvas><div aria-label="Trash" style="position:absolute;left:320px;top:0;width:200px;height:200px">Trash</div></body>`);
      const g = await act(actCtx(page), { type: "click_at", x: 40, y: 40, what: "card", press: "drag", by: "340,20" });
      assert.ok("blocked" in g, JSON.stringify(g));
      const p = await act(actCtx(page), { type: "click_at", x: 40, y: 40, what: "Pay now", press: "right" });
      assert.ok("blocked" in p, JSON.stringify(p));
    } finally {
      await ctx.close();
    }
  });
});
