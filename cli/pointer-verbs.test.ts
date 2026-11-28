// Pointer verbs: a long press (pointer down, held, up) and a click,
// double-click or right-click with keys held (Shift-click, Ctrl-click). Each through the same deny
// rules as a click, saved, and replayed with no AI. Our own small local page.
//   node --test cli/pointer-verbs.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { labelOf } from "../packages/scanner/src/tester/act.ts";
import { readSaved, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { actionProblem, CANT_ACT, couldNotAct, runTest, wrongPress } from "../packages/scanner/src/tester/run.ts";
import { namesOtherPress, pressKindAsked, stepPressWords } from "../packages/scanner/src/tester/intent.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";
import { holdMs, LONG_PRESS_MS, modifiersFrom, type Action, type Check, type DecideInput, type PlannedStep, type TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { ACT_SYSTEM, ACTION_SCHEMA, actionFrom, heldFrom } from "./test-command.ts";
import { isCachedAction } from "./sdk/index.ts";

const PAGE = `<!doctype html><title>Pointer page</title><h1>Pointer page</h1>
<button id="hold">Hold me</button>
<button id="pick">Pick row</button>
<button id="ctx">Open menu</button>
<button id="del">Delete account</button>
<form id="f" action="/saved" method="post"><label>Note <input name="n" value="x"></label><button id="save">Save note</button></form>
<a id="away" href="https://elsewhere.invalid/partner">Partner site</a>
<output role="status" aria-label="State">none</output>
<script>
const out = document.querySelector('output');
let at = 0;
const hold = document.getElementById('hold');
hold.addEventListener('pointerdown', () => { at = performance.now(); });
hold.addEventListener('pointerup', () => { out.textContent = performance.now() - at >= 500 ? 'long-pressed' : 'tapped'; });
document.getElementById('pick').addEventListener('click', (e) => {
  out.textContent = e.shiftKey && e.altKey ? 'picked with both' : e.shiftKey ? 'picked a range' : e.ctrlKey ? 'picked one more' : 'picked one';
});
document.getElementById('ctx').addEventListener('contextmenu', (e) => { e.preventDefault(); out.textContent = e.altKey ? 'menu with alt' : 'menu'; });
const del = document.getElementById('del');
del.addEventListener('pointerdown', () => { at = performance.now(); });
del.addEventListener('pointerup', () => { if (performance.now() - at >= 500) fetch('/did-delete', { method: 'POST' }); });
</script>`;

let browser: Browser;
let server: Server;
let origin = "";
const posted: string[] = [];
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    if (req.method === "POST") posted.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.method === "POST" ? "<h1>Saved</h1>" : PAGE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-pointer-"));
  dirs.push(d);
  return d;
};
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};
/** One step, its moves in order (each given the latest look), then done. */
const brainOf = (check: Check, moves: ((i: DecideInput) => Action)[], intent = "Use the page as the goal says."): TesterBrain => {
  const plan: PlannedStep[] = [{ title: "Do it", intent, check }];
  return { async plan() { return plan; }, async decide(i) { return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i); } };
};
const run = (goal: string, brain: TesterBrain | undefined, d = dir(), saved?: ReturnType<typeof readSaved>) =>
  runTest({ goal, url: origin, dir: d, browser, ...(brain ? { brain } : {}), ...(saved ? { saved } : {}), checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });

describe("long press and held keys: read from the AI", () => {
  it("holdMs: the usual 800 ms, kept between 200 and 5000", () => {
    assert.equal(holdMs(undefined), LONG_PRESS_MS);
    assert.equal(holdMs(0), 800);
    assert.equal(holdMs(1500), 1500);
    assert.equal(holdMs(50), 200);
    assert.equal(holdMs(99_999), 5000);
    assert.equal(holdMs("900"), 800);
  });
  it("modifiersFrom: Playwright's names from what people write, each once, in order", () => {
    assert.deepEqual(modifiersFrom("Shift"), ["Shift"]);
    assert.deepEqual(modifiersFrom("ctrl+shift"), ["Control", "Shift"]);
    assert.deepEqual(modifiersFrom("Cmd + Shift + Shift"), ["Meta", "Shift"]);
    assert.deepEqual(modifiersFrom(["Alt", "ControlOrMeta"]), ["Alt", "ControlOrMeta"]);
    assert.deepEqual(modifiersFrom(""), []);
    assert.equal(modifiersFrom("Enter"), undefined);
    assert.equal(modifiersFrom("Shift+A"), undefined);
  });
  it("actionFrom: long_press with its hold, and a click's key as keys held (a stray key holds none)", () => {
    const base = { ref: "e4", value: "", key: "", direction: "", url: "", ms: 0, why: "", text: "", to: "", x: 0, y: 0, what: "" };
    assert.deepEqual(actionFrom({ ...base, action: "long_press" }), { type: "long_press", ref: "e4" });
    assert.deepEqual(actionFrom({ ...base, action: "long_press", ms: 1200 }), { type: "long_press", ref: "e4", ms: 1200 });
    assert.deepEqual(actionFrom({ ...base, action: "click", key: "Shift" }), { type: "click", ref: "e4", mods: ["Shift"] });
    assert.deepEqual(actionFrom({ ...base, action: "dblclick", key: "Control+Shift" }), { type: "dblclick", ref: "e4", mods: ["Control", "Shift"] });
    assert.deepEqual(actionFrom({ ...base, action: "rightclick", key: "Alt" }), { type: "rightclick", ref: "e4", mods: ["Alt"] });
    assert.deepEqual(actionFrom({ ...base, action: "click", key: "Enter" }), { type: "click", ref: "e4" });
    assert.deepEqual(heldFrom(""), {});
    assert.ok((ACTION_SCHEMA.properties.action.enum as readonly string[]).includes("long_press"));
    assert.match(ACT_SYSTEM, /long_press \{ref\}/);
  });
  it("actionProblem: a number the look has, a hold in bounds, keys only for clicks", () => {
    const refs = new Map([["e4", { ref: "e4", role: "button", name: "Hold me", nth: 0 }]]);
    assert.equal(actionProblem({ type: "long_press", ref: "e4" }, { refs }), undefined);
    assert.equal(actionProblem({ type: "long_press", ref: "e4", ms: 2000 }, { refs }), undefined);
    assert.match(actionProblem({ type: "long_press", ref: "e9" }, { refs }) ?? "", /isn't an element on the page now/);
    assert.match(actionProblem({ type: "long_press", ref: "e4", ms: 60_000 }, { refs }) ?? "", /at most 5000/);
    assert.equal(actionProblem({ type: "click", ref: "e4", mods: ["Shift"] }, { refs }), undefined);
    assert.match(actionProblem({ type: "hover", ref: "e4", mods: ["Shift"] }, { refs }) ?? "", /only for click, dblclick or rightclick/);
    assert.match(actionProblem({ type: "click", ref: "e4", mods: ["Enter"] }, { refs }) ?? "", /only for click/);
  });
  it("the SDK takes a saved long press as an action", () => {
    const target = { role: "button", name: "Hold me", nth: 0 };
    assert.equal(isCachedAction({ type: "long_press", target, ms: 800 }), true);
    assert.equal(isCachedAction({ type: "long_press", target }), true);
    assert.equal(isCachedAction({ type: "long_press", target, ms: "long" }), false);
    assert.equal(isCachedAction({ type: "long_press" }), false);
  });
  it("labels: Long-pressing on …, and the keys held", () => {
    const target = { role: "button", name: "Hold me", nth: 0 };
    assert.equal(labelOf({ type: "long_press", target, ms: 800 }), "Long-pressing on 'Hold me' button for 0.8s");
    assert.equal(labelOf({ type: "click", target, mods: ["Shift"] }), "Clicking on 'Hold me' button with Shift held");
    assert.equal(labelOf({ type: "click", target }), "Clicking on 'Hold me' button");
  });
});

describe("long press and held keys in the browser", () => {
  it("a long press holds long enough, is saved, and replays with no AI", async () => {
    const check: Check = { kind: "text_visible", text: "long-pressed" };
    const d = dir();
    const first = await run("long-press the Hold me button until the state reads long-pressed", brainOf(check, [(i) => ({ type: "long_press", ref: refOf(i.snapshot, "button", "Hold me") })]), d);
    assert.equal(first.result.verdict, "pass", JSON.stringify(first.result.steps, null, 1));
    const labels = first.result.steps[0]!.actions.map((a) => a.label);
    assert.ok(labels.includes("Long-pressing on 'Hold me' button for 0.8s"), labels.join(" | "));
    assert.ok(first.save);
    const file = join(d, "saved.json");
    writeSaved(file, first.save!);
    const saved = readSaved(file);
    assert.deepEqual(saved.steps[0]!.actions!.map((a) => a.type), ["long_press"]);
    assert.equal((saved.steps[0]!.actions![0] as { ms: number }).ms, 800);
    const again = await run("long-press the Hold me button until the state reads long-pressed", undefined, dir(), saved);
    assert.equal(again.result.verdict, "pass", JSON.stringify(again.result.steps, null, 1));
    assert.equal(again.result.replay, true);
  });
  it("a plain click on the same button is only a tap: the check doesn't hold", async () => {
    const r = await run("long-press the Hold me button", brainOf({ kind: "text_visible", text: "long-pressed" }, [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Hold me") }), () => ({ type: "stuck", why: "only tapped" })]));
    assert.notEqual(r.result.verdict, "pass");
  });
  it("a Shift-click and an Alt+Shift-click hold their keys, and replay with them", async () => {
    const d = dir();
    const first = await run("shift-click Pick row", brainOf({ kind: "text_visible", text: "picked a range" }, [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Pick row"), mods: ["Shift"] })]), d);
    assert.equal(first.result.verdict, "pass", JSON.stringify(first.result.steps, null, 1));
    const file = join(d, "saved.json");
    writeSaved(file, first.save!);
    const saved = readSaved(file);
    assert.deepEqual((saved.steps[0]!.actions![0] as { mods?: string[] }).mods, ["Shift"]);
    const again = await run("shift-click Pick row", undefined, dir(), saved);
    assert.equal(again.result.verdict, "pass", JSON.stringify(again.result.steps, null, 1));
    assert.equal(again.result.replay, true);
    const both = await run("alt-shift-click Pick row", brainOf({ kind: "text_visible", text: "picked with both" }, [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Pick row"), mods: ["Alt", "Shift"] })]));
    assert.equal(both.result.verdict, "pass", JSON.stringify(both.result.steps, null, 1));
  });
  it("an Alt right-click holds Alt", async () => {
    const r = await run("alt-right-click Open menu", brainOf({ kind: "text_visible", text: "menu with alt" }, [(i) => ({ type: "rightclick", ref: refOf(i.snapshot, "button", "Open menu"), mods: ["Alt"] })]));
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
  });
  it("a long press meets the click's deny rules: Delete account is refused, nothing sent", async () => {
    posted.length = 0;
    const r = await run("long-press Delete account", brainOf({ kind: "text_visible", text: "never" }, [(i) => ({ type: "long_press", ref: refOf(i.snapshot, "button", "Delete account") })], "Long-press the Delete account button."));
    assert.equal(r.result.verdict, "blocked", JSON.stringify(r.result.steps, null, 1));
    assert.deepEqual(posted, []);
  });
  it("a long press (it clicks when let go) and a held-key click on a button that sends a form are refused: use click", async () => {
    posted.length = 0;
    for (const move of [
      (i: DecideInput) => ({ type: "long_press", ref: refOf(i.snapshot, "button", "Save note") }) as Action,
      (i: DecideInput) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save note"), mods: ["Shift"] }) as Action,
    ]) {
      let said = "";
      const brain = brainOf({ kind: "text_visible", text: "Saved" }, [move, (i) => { said = `${i.history.join(" | ")} ${(i as { problem?: string }).problem ?? ""}`; return { type: "stuck", why: "refused" }; }]);
      const r = await run("save the note", brain);
      assert.notEqual(r.result.verdict, "pass");
      assert.match(said + JSON.stringify(r.result.steps), /one plain click, so use click/);
    }
    assert.deepEqual(posted, []);
  });
  it("a long press and a Ctrl-click on a link to another site go nowhere: the off-site rule holds", async () => {
    for (const move of [
      (i: DecideInput) => ({ type: "long_press", ref: refOf(i.snapshot, "link", "Partner site") }) as Action,
      (i: DecideInput) => ({ type: "click", ref: refOf(i.snapshot, "link", "Partner site"), mods: ["Control"] }) as Action,
      (i: DecideInput) => ({ type: "click", ref: refOf(i.snapshot, "link", "Partner site"), mods: ["Meta"] }) as Action,
    ]) {
      const r = await run("open the partner site", brainOf({ kind: "text_visible", text: "Partner" }, [move, () => ({ type: "stuck", why: "refused" })]));
      const steps = JSON.stringify(r.result.steps);
      assert.equal(r.result.verdict, "blocked", steps);
      assert.match(r.result.steps[0]!.reason ?? "", /leads off the site, to elsewhere\.invalid/);
      assert.ok(r.result.steps[0]!.actions.every((a) => a.blocked), steps);
    }
  });
  it("a saved test with a bad hold or bad keys is refused when read", () => {
    const d = dir();
    const file = join(d, "saved.json");
    const good = { type: "click", target: { role: "button", name: "Pick row", nth: 0 }, mods: ["Shift"] };
    for (const [action, ok] of [[good, true], [{ ...good, mods: ["Enter"] }, false], [{ ...good, mods: "Shift" }, false], [{ type: "long_press", target: good.target, ms: "x" }, false], [{ type: "long_press", target: good.target }, true]] as const) {
      writeSaved(file, { version: 1, goal: "g", url: origin, steps: [{ title: "Do it", intent: "i", check: { kind: "text_visible", text: "x" }, actions: [action] }] } as never);
      let read: ReturnType<typeof readSaved> | undefined;
      try { read = readSaved(file); } catch { read = undefined; }
      assert.equal(Boolean(read), ok, JSON.stringify(action));
      if (read && action.type === "long_press") assert.equal((read.steps[0]!.actions![0] as { ms: number }).ms, 800);
    }
  });
});

describe("the press kind a step asks for (pure)", () => {
  it("pressKindAsked reads right-click, double-click and hover words", () => {
    assert.equal(pressKindAsked("Right-click the box"), "right");
    // "A context menu" alone never asks for a right-click: on many apps it opens from a "More" button with a plain click.
    assert.equal(pressKindAsked("Open the context menu on the row"), undefined);
    assert.equal(pressKindAsked("Open the context menu for the second file and choose Rename"), undefined);
    assert.equal(pressKindAsked("Open the row's context menu (the ⋯ button) and click Rename"), undefined);
    assert.equal(pressKindAsked("Right-click the row to open its context menu"), "right");
    assert.equal(pressKindAsked("Double-click the word"), "double");
    assert.equal(pressKindAsked("Hover over the avatar"), "hover");
    assert.equal(pressKindAsked("Hover the menu and click Settings"), undefined);
    assert.equal(pressKindAsked("Click Save"), undefined);
    assert.equal(pressKindAsked("right-click and double-click"), undefined);
    assert.equal(pressKindAsked('Click the "Context Menu" link'), undefined);
    assert.equal(pressKindAsked("Click the Context Menu link"), undefined);
    assert.equal(pressKindAsked('Click the "Right-click me" button'), undefined);
  });
  const none = new Set<"right" | "double" | "hover">();
  it("wrongPress refuses another press before the asked kind is done, and nothing after", () => {
    assert.match(wrongPress({ type: "click_at", x: 1, y: 2, what: "box" }, "right", none) ?? "", /right-click/);
    assert.match(wrongPress({ type: "click", ref: "e4" }, "right", none) ?? "", /rightclick e4/);
    assert.ok(wrongPress({ type: "dblclick", ref: "e4" }, "right", none));
    assert.equal(wrongPress({ type: "rightclick", ref: "e4" }, "right", none), undefined);
    assert.equal(wrongPress({ type: "click_at", x: 1, y: 2, what: "box", press: "right" }, "right", none), undefined);
    assert.equal(wrongPress({ type: "scroll", direction: "down" }, "right", none), undefined);
    assert.equal(wrongPress({ type: "press", key: "Escape" }, "right", none), undefined);
    assert.equal(wrongPress({ type: "click", ref: "e9" }, "right", new Set(["right"])), undefined);
    assert.ok(wrongPress({ type: "rightclick", ref: "e4" }, "double", none));
    assert.ok(wrongPress({ type: "click", ref: "e4" }, "hover", none));
    assert.equal(wrongPress({ type: "click", ref: "e4" }, "hover", new Set(["hover"])), undefined);
    assert.equal(wrongPress({ type: "click", ref: "e4" }, undefined, none), undefined);
  });
  it("a step that names another press too keeps its plain clicks; only a guessed point of the wrong kind is said back", () => {
    const step = "Open the Files page and right-click report.pdf";
    assert.equal(pressKindAsked(step), "right");
    assert.equal(namesOtherPress(step, "right"), true);
    assert.equal(namesOtherPress("Right-click the box", "right"), false);
    assert.equal(namesOtherPress("Double-click the word", "double"), false);
    assert.equal(namesOtherPress("Right-click the file and choose Rename", "right"), true);
    assert.equal(wrongPress({ type: "click", ref: "e4" }, "right", none, true), undefined);
    assert.equal(wrongPress({ type: "dblclick", ref: "e4" }, "right", none, true), undefined);
    assert.match(wrongPress({ type: "click_at", x: 1, y: 2, what: "box" }, "right", none, true) ?? "", /right-click/);
    assert.equal(wrongPress({ type: "click_at", x: 1, y: 2, what: "box", press: "right" }, "right", none, true), undefined);
    assert.match(wrongPress({ type: "click", ref: "e4" }, "right", none, false) ?? "", /rightclick e4/);
  });
  it("a step's own check clauses never ask for a press kind (stepPressWords)", () => {
    assert.equal(pressKindAsked(stepPressWords("Check the right-click menu offers Rename")), undefined);
    assert.equal(pressKindAsked(stepPressWords("Right-click the box, and check the alert")), "right");
    assert.equal(pressKindAsked(stepPressWords("Hover over the avatar")), "hover");
  });
  it("a box takes presses only, never a fill", () => {
    const snap = { refs: new Map([["e4", { ref: "e4", role: "box", name: "", nth: 0 }]]) };
    assert.match(actionProblem({ type: "fill", ref: "e4", value: "x" }, snap) ?? "", /is a box/);
    assert.equal(actionProblem({ type: "rightclick", ref: "e4" }, snap), undefined);
  });
  const RUN_WORDS = "The box below the Context Menu heading has no numbered element in the page, and no picture of the screen came with it, so I can't right-click it with a number or a point";
  it("CANT_ACT matches tool-limit words, never words about the page", () => {
    assert.match(RUN_WORDS, CANT_ACT);
    for (const w of [
      "there is no Delete button on the page",
      "the page says Out of stock",
      "the box shows a different message",
      "The Delete button is not in the snapshot",
      "The product page shows no image of the item",
      "The cart shows no number of items",
      "The cart has no number of items",
      "I am unable to interact with the disabled Submit button",
      "There is no Rename item; it is not in the snapshot",
    ])
      assert.doesNotMatch(w, CANT_ACT, w);
  });
  it("couldNotAct: only when nothing of the asked kind was done and the actor blamed its tools (or the guard ended it)", () => {
    const right: CachedAction = { type: "rightclick", target: { role: "box", name: "", nth: 0 } };
    const scroll: CachedAction = { type: "scroll", direction: "down" };
    assert.equal(couldNotAct({ asked: "right", done: [], why: RUN_WORDS }), true);
    assert.equal(couldNotAct({ asked: "right", done: [scroll], why: RUN_WORDS }), true);
    assert.equal(couldNotAct({ asked: "right", done: [right], why: RUN_WORDS }), false);
    assert.equal(couldNotAct({ asked: "right", done: [], why: "there is no box on the page" }), false);
    assert.equal(couldNotAct({ asked: "right", done: [], why: "anything", guardEnded: true }), true);
    assert.equal(couldNotAct({ asked: undefined, done: [{ type: "click", target: { role: "button", name: "Go", nth: 0 } }], why: RUN_WORDS }), false);
    // No kind asked: a control the page lacks is the site's FAIL, whatever words the actor used.
    assert.equal(couldNotAct({ asked: undefined, done: [], why: RUN_WORDS }), false);
    assert.equal(couldNotAct({ asked: undefined, done: [], why: "The page has no numbered Checkout button, so I cannot go on" }), false);
    assert.equal(couldNotAct({ asked: undefined, done: [], why: "anything", guardEnded: true }), false);
  });
});
