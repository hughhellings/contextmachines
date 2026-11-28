// A refusal-only goal ("submit it with no @ and check the page refuses it") passes on the AI judge
// only when the refusal is measured by machine. Beside a quote saying it failed, these count, each new
// since the step began: the browser's own validation (an `invalid` event), a line the page marks as an
// error (role="alert", an error class or test id, red text), red newly painted on a canvas. Also: a
// confirm box cancelled as it opened is the step's action of a step that asks to cancel it, and a code
// typed into split boxes with a short run ("27") counts as boxes the page sends by itself.
// Our own small local pages.
//   node --test cli/refusal-measured.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { NO_MARKS, RED_PX_MIN, refusalMarksOnPage, refusalNewlyMarked, watchInvalid, type RefusalMarks } from "../packages/scanner/src/tester/refusal.ts";
import { cancelledBoxStep, refusalMeasured } from "../packages/scanner/src/tester/run.ts";
import { codeTypedInBoxes } from "../packages/scanner/src/tester/intent.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";

const m = (o: Partial<RefusalMarks>): RefusalMarks => ({ ...NO_MARKS, ...o });

describe("refusalNewlyMarked (pure)", () => {
  it("a new error-marked line, a new browser validation message, or new red on a canvas", () => {
    assert.match(refusalNewlyMarked(NO_MARKS, m({ lines: ["Choose a gift card amount"] })) ?? "", /Choose a gift card amount/);
    assert.match(refusalNewlyMarked(NO_MARKS, m({ invalid: ["Please include an '@' in the email address."] })) ?? "", /browser's own validation/);
    assert.match(refusalNewlyMarked(m({ red: 10 }), m({ red: 1500 })) ?? "", /drawn screen/);
  });
  it("trap: nothing new, a done line, the test's own typing, or too little red is no refusal", () => {
    assert.equal(refusalNewlyMarked(m({ lines: ["Enter a valid email"] }), m({ lines: ["Enter a valid email"] })), undefined, "there before the press");
    assert.equal(refusalNewlyMarked(NO_MARKS, m({ lines: ["Gift card sent successfully"] })), undefined, "a done line in an alert");
    assert.equal(refusalNewlyMarked(NO_MARKS, m({ lines: ["Thank you, saved"] })), undefined);
    assert.equal(refusalNewlyMarked(NO_MARKS, m({ lines: ["WRONG-00"] }), ["WRONG-00"]), undefined, "only what the test typed");
    assert.equal(refusalNewlyMarked(NO_MARKS, m({ red: RED_PX_MIN - 1 })), undefined);
    assert.equal(refusalNewlyMarked(m({ red: 1000 }), m({ red: 1500 })), undefined, "red that was mostly there already");
    assert.equal(refusalNewlyMarked(m({ invalid: ["x"] }), m({ invalid: ["x"] })), undefined);
  });
});

describe("refusalMeasured with a machine-measured refusal", () => {
  it("a judged step passes on a quote saying it failed, or on a measured refusal; else not", () => {
    const steps = [{ judged: { by: "check" } }];
    assert.equal(refusalMeasured(steps, new Map([[0, "Wrong access code"]])), true);
    assert.equal(refusalMeasured(steps, new Map([[0, "Enter a valid recipient email"]])), false, "trap: an instruction quote alone");
    assert.equal(refusalMeasured(steps, new Map([[0, "Enter a valid recipient email"]]), new Map([[0, "a line the page marks as an error"]])), true);
    assert.equal(refusalMeasured(steps, new Map(), new Map([[1, "x"]])), false, "measured on another step");
  });
});

describe("cancelledBoxStep", () => {
  it("a step asking to cancel the box, cancelled in this step or the one before", () => {
    assert.equal(cancelledBoxStep(1, 2, "Cancel the confirm box. Cancel the confirm box that asks about clearing the whole board"), true);
    assert.equal(cancelledBoxStep(2, 2, "Dismiss the confirm dialog"), true);
  });
  it("trap: no box cancelled, cancelled long before, or a step that doesn't ask to cancel", () => {
    assert.equal(cancelledBoxStep(0, 2, "Cancel the confirm box"), false);
    assert.equal(cancelledBoxStep(1, 3, "Cancel the confirm box"), false);
    assert.equal(cancelledBoxStep(1, 2, "Clear the whole board"), false);
    assert.equal(cancelledBoxStep(1, 2, "Don't cancel the confirm box, accept it"), false);
  });
});

describe("codeTypedInBoxes with a short run into the last boxes", () => {
  const box = (k: number, v: string, type: "fill" | "type" = "fill") => ({ type, target: { role: "textbox", name: "", nth: k }, value: v }) as CachedAction;
  it("four single digits, then '27' typed (running on into the next box), then '7' again", () => {
    assert.equal(codeTypedInBoxes([box(0, "4"), box(1, "9"), box(2, "3"), box(3, "0"), box(4, "27", "type"), box(5, "7", "type")]), true);
  });
  it("trap: the whole code in one box, a short run with too few single boxes, or a word after", () => {
    assert.equal(codeTypedInBoxes([box(0, "493027", "type")]), false);
    assert.equal(codeTypedInBoxes([box(0, "49", "type"), box(1, "30", "type"), box(2, "27", "type")]), false);
    assert.equal(codeTypedInBoxes([box(0, "4"), box(1, "9"), box(2, "27", "type")]), false, "two single boxes");
    assert.equal(codeTypedInBoxes([box(0, "4"), box(1, "9"), box(2, "3"), box(3, "0"), box(4, "Jo Bloggs", "type")]), false);
  });
});

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const at = async (html: string, run: (p: Page) => Promise<void>) => {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    await run(page);
  } finally {
    await page.close();
  }
};
const measure = async (page: Page, press: () => Promise<void>) => {
  await page.evaluate(watchInvalid);
  const before = await page.evaluate(refusalMarksOnPage);
  await press();
  await page.waitForTimeout(100);
  return refusalNewlyMarked(before, await page.evaluate(refusalMarksOnPage));
};

describe("refusal marks measured on local pages", () => {
  it("a red error line shown by a press (no role, no form)", async () => {
    await at(`<p>Send a gift card.</p><input aria-label="Recipient email"><p id="msg" style="color:#c00"></p><button onclick="document.getElementById('msg').textContent='Choose a gift card amount'">Buy gift card</button>`, async (p) => {
      assert.match((await measure(p, () => p.click("button"))) ?? "", /Choose a gift card amount/);
    });
  });
  it("the browser's own validation blocking a submit", async () => {
    await at(`<form onsubmit="event.preventDefault();document.body.append('Sent')"><input type="email" required name="e"><button>Send</button></form>`, async (p) => {
      await p.fill("input", "no-at-sign");
      assert.match((await measure(p, () => p.click("button"))) ?? "", /browser's own validation/);
    });
  });
  it("an error line inside an open shadow root, by role=alert", async () => {
    await at(`<div id="host"></div><script>const r=document.getElementById('host').attachShadow({mode:'open'});r.innerHTML='<button>Submit</button><div id="o"></div>';r.querySelector('button').onclick=()=>{const d=r.getElementById('o');d.setAttribute('role','alert');d.textContent='Access denied'}</script>`, async (p) => {
      assert.match((await measure(p, () => p.locator("button").click())) ?? "", /Access denied/);
    });
  });
  it("red painted on a canvas after a tap", async () => {
    await at(`<canvas width="400" height="200"></canvas><script>const c=document.querySelector('canvas'),x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,400,200);c.onclick=()=>{x.fillStyle='#c00';x.font='bold 24px sans-serif';x.fillText('Wrong shape, try again',20,100)}</script>`, async (p) => {
      assert.match((await measure(p, () => p.click("canvas"))) ?? "", /drawn screen/);
    });
  });
  it("trap: a success shown by the press is no refusal (green text, an alert saying it was sent)", async () => {
    await at(`<p id="a" role="alert"></p><p id="b" style="color:#0a0"></p><button onclick="document.getElementById('a').textContent='Gift card sent';document.getElementById('b').textContent='All good here'">Buy</button>`, async (p) => {
      assert.equal(await measure(p, () => p.click("button")), undefined);
    });
  });
  it("trap: a red error line already on the page before the press is no new refusal", async () => {
    await at(`<p style="color:#c00">Fields marked * are required</p><button onclick="document.body.append('ok')">Go</button>`, async (p) => {
      assert.equal(await measure(p, () => p.click("button")), undefined);
    });
  });
});
