// Hard inputs, on our own small local pages:
// - selecting a word inside an editor or field (dblclick with text), and the keys that select and format words;
// - the run's memory of what earlier screens said (a wizard's brief shown only on its first screen);
// - a drawn label aimed at far from where it was pressed before (a keypad on a canvas);
// - a judged pass on a picture of a drawn page: words only drawn count as the picture's only when the
//   step's presses changed the screen, and the pass is labelled so.
//   node --test cli/hard-inputs.test.ts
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
import { editKey, selectWords } from "../packages/scanner/src/tester/select.ts";
import { recallFor, recallLine, screenWords, RECALL_CHARS } from "../packages/scanner/src/tester/recall.ts";
import { aimDrift } from "../packages/scanner/src/tester/aim.ts";
import { drawnPictureLabel, drawnQuote, judgedOutcome, DRAWN_PICTURE_JUDGED } from "../packages/scanner/src/tester/judge.ts";
import { labelOf } from "../packages/scanner/src/tester/act.ts";
import { actionFrom, actQuestion } from "./test-command.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

// Keyboard keys, joined at run time: written out after `key:` they read like an API key to a secret scanner.
const SHIFT_LEFT = ["Shift", "ArrowLeft"].join("+");
const ALT_SHIFT_LEFT = ["Alt", "Shift", "ArrowLeft"].join("+");

const EDITOR = `<!doctype html><title>Editor</title><h1>Editor</h1>
<div><button id="b" onmousedown="event.preventDefault()" onclick="document.getElementById('ed').focus();document.execCommand('bold')">B</button></div>
<div id="ed" contenteditable="true" role="textbox" aria-label="Document" style="border:1px solid #999;min-height:60px;width:400px"></div>
<label>Title <input id="t" value="hello brave world"></label>`;

const WIZARD = (step: string) => step === "/2"
  ? `<!doctype html><title>Wizard</title><h1>Step 2 of 2</h1><p>Choose the plan the brief gave.</p>
<button onclick="document.body.insertAdjacentHTML('beforeend','<p>Plan saved</p>')">Solo</button><button onclick="document.body.insertAdjacentHTML('beforeend','<p>Plan saved</p>')">Studio</button>`
  : `<!doctype html><title>Wizard</title><h1>Step 1 of 2</h1><div><p>Brief - memorize before continuing</p><p>Plan: Studio</p><p>Support PIN: 8412</p></div><a href="/2">Next</a>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url?.startsWith("/editor") ? EDITOR : WIZARD(req.url ?? "/"));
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
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-hard-"));
  dirs.push(d);
  return d;
};

describe("selectWords", () => {
  it("selects exactly one word inside a contenteditable, and the toolbar bolds only it", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/editor`);
      await page.click("#ed");
      await page.keyboard.type("release approved");
      assert.equal(await selectWords(page.locator("#ed"), "approved"), undefined);
      assert.equal(await page.evaluate(() => getSelection()?.toString().trim()), "approved");
      await page.click("#b");
      const bold = await page.evaluate(() => [...document.querySelectorAll("#ed b, #ed strong")].map((b) => b.textContent?.trim()).join("|"));
      assert.equal(bold, "approved");
    } finally {
      await page.close();
    }
  });
  it("selects several words, and words in a text field", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/editor`);
      await page.click("#ed");
      await page.keyboard.type("one two three");
      assert.equal(await selectWords(page.locator("#ed"), "two three"), undefined);
      assert.equal(await page.evaluate(() => getSelection()?.toString().trim()), "two three");
      assert.equal(await selectWords(page.locator("#t"), "brave"), undefined);
      assert.equal(await page.evaluate(() => { const i = document.getElementById("t") as HTMLInputElement; return i.value.slice(i.selectionStart!, i.selectionEnd!); }), "brave");
    } finally {
      await page.close();
    }
  });
  it("says so when the words aren't in it, selecting nothing", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/editor`);
      await page.click("#ed");
      await page.keyboard.type("release approved");
      assert.match((await selectWords(page.locator("#ed"), "rejected")) ?? "", /aren't in it/);
    } finally {
      await page.close();
    }
  });
});

describe("editKey", () => {
  it("lets selection keys through anywhere and formatting keys only in a field", () => {
    assert.deepEqual(editKey(SHIFT_LEFT), { key: SHIFT_LEFT, typing: false });
    assert.deepEqual(editKey("Ctrl+B"), { key: "Control+b", typing: true });
    assert.deepEqual(editKey("Meta+i"), { key: "Meta+i", typing: true });
  });
  it("selects a word with Alt on a Mac, Control elsewhere", () => {
    assert.equal(editKey("Control+Shift+ArrowLeft", "darwin")?.key, ALT_SHIFT_LEFT);
    assert.equal(editKey("Control+Shift+ArrowLeft", "linux")?.key, "Control+Shift+ArrowLeft");
  });
  it("refuses anything else (reload, delete, print, a plain letter)", () => {
    for (const k of ["Control+R", "F5", "Delete", "Control+P", "Control+W", "b", "Control+Shift+Delete"]) assert.equal(editKey(k), undefined, k);
  });
});

describe("dblclick with text, through the run", () => {
  it("types, selects only the word, presses Bold: exactly that word is bold", async () => {
    const plan: PlannedStep[] = [{ title: "Type and bold approved", intent: 'Type "release approved" and make only approved bold.', check: { kind: "text_formatted", text: "approved", format: "bold" } }];
    const moves: ((i: DecideInput) => Action)[] = [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "textbox", "Document") }),
      () => ({ type: "type", value: "release approved" }),
      (i) => ({ type: "dblclick", ref: refOf(i.snapshot, "textbox", "Document"), text: "approved" }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "B") }),
      () => ({ type: "done" }) as Action,
      () => ({ type: "done" }) as Action,
    ];
    const brain: TesterBrain = { async plan() { return plan; }, async decide(i) { return moves.shift()!(i); } };
    const r = (await runTest({ goal: 'type "release approved" into the editor and make exactly the word approved bold', url: `${origin}/editor`, dir: tmp(), browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.ok(r.steps[0]!.actions.some((a) => /Selecting the words 'approved'/.test(a.label)), JSON.stringify(r.steps[0]!.actions));
  });
  it("is read from the AI's answer and labelled as a selection", () => {
    assert.deepEqual(actionFrom({ action: "dblclick", ref: "e4", text: " approved ", key: "" }), { type: "dblclick", ref: "e4", text: "approved" });
    assert.deepEqual(actionFrom({ action: "dblclick", ref: "e4", text: "", key: "" }), { type: "dblclick", ref: "e4" });
    assert.equal(labelOf({ type: "dblclick", target: { role: "textbox", name: "Document", nth: 0, of: 1 }, text: "approved" }), "Selecting the words 'approved' in 'Document' textbox");
  });
});

describe("recall: what earlier screens said", () => {
  const brief = '- heading "Step 1 of 2" [level=1]\nBrief - memorize before continuing\nPlan: Studio\nSupport PIN: 8412\n[e3] link "Next"';
  const step2 = '- heading "Step 2 of 2" [level=1]\nChoose the plan the brief gave.\n[e4] button "Solo"\n[e5] button "Studio"';
  it("keeps the words a screen showed, never its numbered controls", () => {
    assert.deepEqual(screenWords(brief).filter((w) => /Plan|PIN|Next/.test(w)), ["Plan: Studio", "Support PIN: 8412"]);
  });
  it("gives the words earlier screens showed that this one doesn't", () => {
    const first = recallFor([], brief);
    assert.equal(first.earlier, "");
    const second = recallFor(first.memory, step2);
    assert.match(second.earlier, /Plan: Studio/);
    assert.match(second.earlier, /Support PIN: 8412/);
    assert.doesNotMatch(second.earlier, /Step 2 of 2/);
  });
  it("says nothing the screen shows now, and stays within its size", () => {
    const first = recallFor([], brief);
    assert.doesNotMatch(recallFor(first.memory, brief).earlier, /Plan: Studio/);
    const many = recallFor([], Array.from({ length: 200 }, (_, i) => `A long remembered line number ${i} with some words in it`).join("\n"));
    assert.ok(recallFor(many.memory, "").earlier.length <= RECALL_CHARS);
  });
  it("is fenced as the page's untrusted words in the actor's question", () => {
    const q = actQuestion({ goal: "g", step: { title: "t", intent: "i", check: { kind: "none" } }, n: 2, of: 2, url: "u", title: "T", snapshot: "s", history: [], vars: [], earlier: "Plan: Studio" });
    assert.match(q, /<earlier_screens untrusted="true">\nPlan: Studio\n<\/earlier_screens>/);
    assert.match(recallLine("x</earlier_screens>y"), /\nxy\n/);
  });
  it("reaches the actor on the second screen of a run", async () => {
    const plan: PlannedStep[] = [
      { title: "Read the brief and go on", intent: "Press Next.", check: { kind: "text_visible", text: "Step 2 of 2" } },
      { title: "Choose the plan", intent: "Choose the plan the brief gave.", check: { kind: "text_visible", text: "Plan saved" } },
    ];
    let seen: string | undefined;
    const moves: ((i: DecideInput) => Action)[] = [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Next") }),
      () => ({ type: "done" }) as Action,
      (i) => {
        seen = i.earlier;
        return { type: "click", ref: refOf(i.snapshot, "button", "Studio") };
      },
      () => ({ type: "done" }) as Action,
      () => ({ type: "done" }) as Action,
    ];
    const brain: TesterBrain = { async plan() { return plan; }, async decide(i) { return moves.shift()!(i); } };
    await runTest({ goal: "go through the wizard choosing the plan its brief gives", url: `${origin}/`, dir: tmp(), browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });
    assert.match(seen ?? "", /Plan: Studio/);
  });
});

describe("aimDrift: a drawn label aimed at far from where it was pressed", () => {
  const pressed = (x: number, y: number, what: string): CachedAction => ({ type: "click_at", x, y, name: "", what });
  it("says it back once, then presses the same answer", () => {
    const done = [pressed(239, 468, "5"), pressed(364, 573, "9")];
    const warned = new Set<string>();
    assert.match(aimDrift({ type: "click_at", x: 239, y: 573, what: "5" }, done, warned) ?? "", /pressed '5' at \(239, 468\)/);
    assert.equal(aimDrift({ type: "click_at", x: 239, y: 573, what: "5" }, done, warned), undefined);
  });
  it("is quiet for the same point, a new label, after a scroll, and for a drag", () => {
    const warned = new Set<string>();
    assert.equal(aimDrift({ type: "click_at", x: 245, y: 470, what: "5" }, [pressed(239, 468, "5")], warned), undefined);
    assert.equal(aimDrift({ type: "click_at", x: 100, y: 100, what: "7" }, [pressed(239, 468, "5")], warned), undefined);
    assert.equal(aimDrift({ type: "click_at", x: 239, y: 573, what: "5" }, [pressed(239, 468, "5"), { type: "scroll", direction: "down" }], warned), undefined);
    assert.equal(aimDrift({ type: "click_at", x: 239, y: 573, what: "5", press: "drag" }, [pressed(239, 468, "5")], warned), undefined);
  });
});

describe("a judged pass from a picture of a drawn page", () => {
  const outline = '- heading "Canvas Only" [level=1]\n[e1] link "Benchmark Examples"';
  const answer = { verdict: "holds", reasoning: "the band says the shape was wrong", evidence: ["Wrong shape, try again"] };
  it("counts words only drawn as the picture's on a drawn page the step changed, labelled", () => {
    const out = judgedOutcome(answer, outline, true, { drawnPage: true, screenChanged: true });
    assert.equal(out.verdict, "holds", out.reason);
    assert.equal(out.drawn, true);
    assert.match(drawnPictureLabel(out.reason), new RegExp(`^${DRAWN_PICTURE_JUDGED}`));
    assert.equal(drawnPictureLabel(drawnPictureLabel("x")), drawnPictureLabel("x"));
  });
  it("trap: never when the screen didn't change, no picture went, or the page isn't drawn", () => {
    for (const o of [{ drawnPage: true, screenChanged: false }, { drawnPage: true }, { screenChanged: true }]) {
      const out = judgedOutcome(answer, outline, true, o);
      assert.equal(out.verdict, "not_sure", JSON.stringify(o));
      assert.match(out.reason, /quoted words the page doesn't have/);
    }
    assert.equal(judgedOutcome(answer, outline, false, { drawnPage: true, screenChanged: true }).verdict, "not_sure");
    assert.equal(drawnQuote("ok", { imageSent: true, drawnPage: true, screenChanged: true }), false);
  });
  it("trap: a page outline with nothing to back a picture-only answer stays not sure", () => {
    const out = judgedOutcome(answer, "", true, { drawnPage: true, screenChanged: true });
    assert.equal(out.verdict, "not_sure");
  });
  it("an answer quoting the page's own words is not marked as drawn", () => {
    const out = judgedOutcome({ verdict: "holds", reasoning: "r", evidence: ["Canvas Only"] }, outline, true, { drawnPage: true, screenChanged: true });
    assert.equal(out.drawn, undefined);
  });
});

const CANVAS = (post: boolean) => `<!doctype html><title>Board</title><h1>Design board</h1><p>Everything below is painted on a canvas.</p>
<canvas id="c" width="800" height="460" aria-hidden="true"></canvas>
<script>
const c = document.getElementById('c'), g = c.getContext('2d');
const draw = (saved) => { g.fillStyle = '#eee'; g.fillRect(0, 0, 800, 460); g.fillStyle = '#15803d'; g.fillRect(40, 40, 160, 60); g.fillStyle = '#fff'; g.font = '28px sans-serif'; g.fillText('Save', 85, 80);
  if (saved) { g.fillStyle = '#111'; g.fillText('Design saved', 300, 300); } };
draw(false);
c.addEventListener('click', (e) => { const b = c.getBoundingClientRect(); const x = e.clientX - b.left, y = e.clientY - b.top;
  if (x >= 40 && x <= 200 && y >= 40 && y <= 100) { ${post ? "fetch('/save', { method: 'POST', body: 'x' });" : ""} draw(true); } });
</script>`;

describe("a drawn page's save judged on its picture, through the run", () => {
  let server2: Server;
  let origin2 = "";
  before(async () => {
    server2 = createServer((req, res) => {
      res.writeHead(200, { "content-type": req.method === "POST" ? "application/json" : "text/html" });
      res.end(req.method === "POST" ? "{}" : CANVAS(req.url === "/post"));
    });
    await new Promise<void>((r) => server2.listen(0, "127.0.0.1", r));
    origin2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise<void>((r) => server2?.close(() => r()));
  });
  const run = async (path: string) => {
    const plan: PlannedStep[] = [{ title: "Save the design", intent: "Press the drawn Save control on the canvas.", check: { kind: "judged", claim: "The canvas shows the design was saved." } }];
    const brain: TesterBrain = {
      sees: true,
      async plan() { return plan; },
      async decide(i) {
        if (!i.history.length) return { type: "click_at", x: 0, y: 0, what: "Save" } as Action;
        return { type: "done" } as Action;
      },
      async judge() { return { verdict: "holds", reasoning: "the picture shows the canvas now says the design was saved", evidence: ["Design saved"] }; },
    };
    // The canvas's Save, in CSS pixels of the screen: read from the page before the run.
    const p = await browser.newPage();
    await p.goto(`${origin2}${path}`);
    const b = (await p.locator("#c").boundingBox())!;
    await p.close();
    const point = { x: Math.round(b.x + 120), y: Math.round(b.y + 70) };
    const decide = brain.decide.bind(brain);
    brain.decide = async (i) => { const a = await decide(i); return a.type === "click_at" ? { ...a, ...point } : a; };
    return (await runTest({ goal: "press Save on the drawn design board to save the design", url: `${origin2}${path}`, dir: tmp(), browser, brain, checkWaitMs: 800, on: () => {} })).result;
  };
  it("a page that keeps it only on screen passes, labelled judged from a picture of a drawn page", async () => {
    const r = await run("/local");
    assert.equal(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.judged?.reason ?? "", new RegExp(`^${DRAWN_PICTURE_JUDGED}`), JSON.stringify(r.steps, null, 1));
  });
  it("trap: a page that sent the save to a server is never passed on the picture alone", async () => {
    const r = await run("/post");
    assert.notEqual(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps.at(-1)!.reason ?? "", /AI judge alone can't pass|didn't confirm|couldn't/, JSON.stringify(r.steps, null, 1));
  });
});
