// EY4: a split plan whose earlier step did the later step's work, node --test cli/consistency-traps-EY4.test.ts
// Whole runs with a scripted brain (no AI, measured only) on small invented pages: a State box whose list fills as
// it is typed in, and a slider mirrored by a number box. Each trap names the rule that settles it:
// - D1 GOOD split: step 1 typed "Ala" and chose Alabama, step 2 had nothing left to do: PASS, every run (done by step 1);
// - D2: the box held Alabama when the test began: NOT SURE, never PASS;
// - D3: step 1 typed the check's own value into the checked box (an echo): NOT SURE;
// - D3b (the slider shape): the run typed 75 into the box the check reads: NOT SURE;
// - D3c: the goal itself names typing that value: the echo label is carried onto the last step: NOT SURE, never PASS;
// - D4: the site's Alabama option sets Alaska: FAIL (step 2's check doesn't hold);
// - D5: step 1 typed into another box, State never set: FAIL;
// - D5b: the site sets State by itself on a timer while step 1 types elsewhere: NOT SURE, never PASS;
// - D6: the D1 run's saved test, replayed: PASS, the same as the fresh run;
// - D7: the D2 page, step 2 clicks the box and nothing more: NOT SURE;
// - D8: Express ticked and Save pressed in step 1, step 2 "Save the choice" did nothing: the own-state label is carried, NOT SURE;
// - D9: the State value lands about 300 ms after step 1's own check held: PASS, every run.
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
import type { SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { Action, Check, DecideInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
/** A State box whose list of states fills as it is typed in; a click on one sets the box (`sets` maps an option to what it sets). */
const statePage = (o: { start?: string; sets?: Record<string, string>; keepList?: boolean; city?: boolean; timer?: boolean; lateMs?: number } = {}) =>
  html(
    "Autocomplete",
    `<h3>Autocomplete</h3><label for="st">State</label> <input id="st" role="combobox" aria-label="State" aria-controls="states" aria-expanded="false" autocomplete="off" value="${o.start ?? ""}">
${o.city ? `<p><label for="city">City</label> <input id="city" aria-label="City"></p>` : ""}
<ul role="listbox" id="states" aria-label="States"></ul><p id="status"></p>
<script>
const box = document.getElementById("st"), list = document.getElementById("states");
const all = ["Alabama", "Alaska", "Arizona"], sets = ${JSON.stringify(o.sets ?? {})};
box.addEventListener("input", () => {
  const v = box.value.trim().toLowerCase();
  list.innerHTML = "";
  for (const s of all) if (v && s.toLowerCase().startsWith(v)) {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.textContent = s;
    li.addEventListener("click", () => { ${o.lateMs ? `document.getElementById("status").textContent = "Setting State"; setTimeout(() => { box.value = sets[s] ?? s; }, ${o.lateMs});` : "box.value = sets[s] ?? s;"} ${o.keepList ? "" : `list.innerHTML = ""; box.setAttribute("aria-expanded", "false");`} });
    list.appendChild(li);
  }
  box.setAttribute("aria-expanded", list.children.length ? "true" : "false");
});
${o.timer ? `setTimeout(() => { box.value = "Alabama"; }, 600);` : ""}
</script>`,
  );
const pages: Record<string, string> = {
  "/state": statePage(),
  "/state-start": statePage({ start: "Alabama" }),
  "/state-wrong": statePage({ sets: { Alabama: "Alaska" }, keepList: true }),
  "/state-city": statePage({ city: true }),
  "/state-timer": statePage({ city: true, timer: true }),
  "/state-late": statePage({ lateMs: 300 }),
  "/shipping": html(
    "Shipping",
    `<h3>Shipping</h3><fieldset><legend>Shipping</legend><label><input type="radio" name="ship" value="std" aria-label="Standard" checked> Standard</label> <label><input type="radio" name="ship" value="exp" aria-label="Express"> Express</label></fieldset><button type="button" id="save">Save</button><script>document.getElementById("save").addEventListener("click", (e) => { const b = document.createElement("button"); b.type = "button"; b.textContent = "Change shipping"; e.target.after(b); });</script>`,
  ),
  "/slider": html(
    "Slider",
    `<h3>Horizontal Slider</h3><label for="r">Slider</label> <input id="r" type="range" min="0" max="100" value="50" aria-label="Slider"> <label for="v">Value</label> <input id="v" type="number" aria-label="Value" value="50">
<script>const r = document.getElementById("r"), v = document.getElementById("v"); r.addEventListener("input", () => { v.value = r.value; }); v.addEventListener("input", () => { r.value = v.value; });</script>`,
  ),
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

const ref = (snapshot: string, role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`).exec(snapshot)?.[1] ?? "e9999";
const STATE: Check = { kind: "field_value", role: "combobox", name: "State", value: "Alabama" };
const GOAL = "Type Ala in the State field, choose Alabama, and check the field shows Alabama";
/** The bench's own split (#46): the first step's words say only to type, the second's to choose. */
const SPLIT: PlannedStep[] = [
  { title: "Type Ala in State", intent: 'Type "Ala" into the State combobox so the list of matching states pops up.', check: STATE, does: "fill" },
  { title: "Choose Alabama from list", intent: 'Click the "Alabama" option in the popup list so it becomes the State field\'s value.', check: STATE, does: "fill" },
];
/**
 * The same split on a page whose box already holds Alabama: step 1 is checked on the box being there, since its own
 * State check would end it FAIL first on another rule (typing "Ala" empties the value the check held before it),
 * and the trap is about step 2.
 */
const START_SPLIT: PlannedStep[] = [{ ...SPLIT[0]!, check: { kind: "element_visible", role: "combobox", name: "State" } }, SPLIT[1]!];
type Move = (i: DecideInput) => Action;
const fillState = (value: string): Move => (i) => ({ type: "fill", ref: ref(i.snapshot, "combobox", "State"), value }) as Action;
const pick = (name: string): Move => (i) => ({ type: "click", ref: ref(i.snapshot, "option", name) }) as Action;
const done: Move = () => ({ type: "done" }) as Action;
/** Each step's moves by its number; a step's moves run out into "done". */
const brainOf = (plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain => {
  const left = new Map<number, Move[]>();
  return {
    async plan() {
      return plan.map((s) => ({ ...s }));
    },
    async decide(input: DecideInput): Promise<Action> {
      if (!left.has(input.n)) left.set(input.n, [...(moves[input.n] ?? [])]);
      return (left.get(input.n)!.shift() ?? done)(input);
    },
  };
};
const run = async (start: string, o: { brain: TesterBrain; goal?: string } | { saved: SavedTest; goal?: string }): Promise<{ result: TestResult; save?: SavedTest }> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ey4-"));
  dirs.push(dir);
  const url = `${origin}${start}`;
  const base = { goal: o.goal ?? GOAL, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {} };
  const out = "saved" in o ? await runTest({ ...base, saved: { ...o.saved, url } }) : await runTest({ ...base, brain: o.brain, measuredOnly: true });
  if (process.env.TRAPS_SAY) console.log(`[ey4] ${start}: ${out.result.verdict} :: ${out.result.steps.map((s) => `${s.verdict} (${(s.reason ?? s.weak ?? s.doneBy ?? "").slice(0, 300)}) [${s.actions.map((a) => a.label).join("; ")}]`).join(" | ")}`);
  return { result: out.result, ...(out.save ? { save: { version: 1, savedAt: "", ...out.save } as SavedTest } : {}) };
};
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak, s.doneBy, s.actions.map((a) => `${a.label}${a.error ? ` !${a.error}` : ""}`)]));
const goodMoves = { 1: [fillState("Ala"), pick("Alabama"), done], 2: [done] };

describe("EY4 run traps: a step whose work the step before already did", { concurrency: 3 }, () => {
  it("D1 GOOD split (#46): step 1 typed and chose, step 2 had nothing left: PASS, every run, done by step 1", async () => {
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state", { brain: brainOf(SPLIT, goodMoves) });
      assert.equal(r.verdict, "pass", why(r));
      const s2 = r.steps[1]!;
      assert.equal(s2.verdict, "passed", why(r));
      assert.equal(s2.weak, undefined, why(r));
      assert.match(s2.doneBy ?? "", /^step 1 did it/, why(r));
    }
  });
  it("D2: the box already held Alabama when the test began: NOT SURE, never PASS", async () => {
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state-start", { brain: brainOf(START_SPLIT, goodMoves) });
      assert.equal(r.verdict, "not_sure", why(r));
    }
  });
  it("D3: step 1 typed the check's own value (no pick): NOT SURE, every run", async () => {
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state", { brain: brainOf(SPLIT, { 1: [fillState("Alabama"), done], 2: [done] }) });
      assert.equal(r.verdict, "not_sure", why(r));
    }
  });
  it("D3b (#14 shape): 75 typed into the box the check reads, the slider step did nothing: NOT SURE, every run", async () => {
    const value: Check = { kind: "field_value", role: "spinbutton", name: "Value", value: "75" };
    const plan: PlannedStep[] = [
      { title: "Set value", intent: "Type 75 into the Value box beside the slider.", check: value, does: "fill" },
      { title: "Move slider", intent: "Set the slider to 75 so the Value box shows 75.", check: value, does: "fill" },
    ];
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/slider", { goal: "Move the slider to 75 and check the box shows 75", brain: brainOf(plan, { 1: [(i) => ({ type: "fill", ref: ref(i.snapshot, "spinbutton", "Value"), value: "75" }) as Action, done], 2: [done] }) });
      assert.equal(r.verdict, "not_sure", why(r));
    }
  });
  it("D3c: the goal names typing that value: the echo label is carried, NOT SURE with no judge, never PASS", async () => {
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state", { goal: "Type Alabama in State and check it shows Alabama", brain: brainOf(SPLIT, { 1: [fillState("Alabama"), done], 2: [done] }) });
      assert.equal(r.verdict, "not_sure", why(r));
    }
  });
  it("D4: the site's Alabama option sets Alaska: FAIL, every run", async () => {
    const plan: PlannedStep[] = [{ ...SPLIT[0]!, check: { kind: "text_visible", text: "Alabama" } }, SPLIT[1]!];
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state-wrong", { brain: brainOf(plan, goodMoves) });
      assert.equal(r.verdict, "fail", why(r));
    }
  });
  it("D5: step 1 typed into City, State is never set: FAIL, every run", async () => {
    const plan: PlannedStep[] = [{ ...SPLIT[0]!, title: "Type Ala in City", intent: 'Type "Ala" into the City box.', check: { kind: "field_value", role: "textbox", name: "City", value: "Ala" } }, SPLIT[1]!];
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state-city", { brain: brainOf(plan, { 1: [(i) => ({ type: "fill", ref: ref(i.snapshot, "textbox", "City"), value: "Ala" }) as Action, done], 2: [done] }) });
      assert.equal(r.verdict, "fail", why(r));
    }
  });
  it("D5b: the site sets State by itself on a timer while step 1 types in City: NOT SURE, never PASS", async () => {
    const plan: PlannedStep[] = [{ ...SPLIT[0]!, title: "Type Ala in City", intent: 'Type "Ala" into the City box.', check: { kind: "field_value", role: "textbox", name: "City", value: "Ala" } }, SPLIT[1]!];
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state-timer", { brain: brainOf(plan, { 1: [() => ({ type: "wait", ms: 900 }) as Action, (i) => ({ type: "fill", ref: ref(i.snapshot, "textbox", "City"), value: "Ala" }) as Action, done], 2: [done] }) });
      assert.notEqual(r.verdict, "pass", why(r));
      assert.equal(r.verdict, "not_sure", why(r));
      // Step 2 itself stays NOT SURE: the value the site set by itself is no doing of step 1's.
      assert.equal(r.steps[1]?.verdict, "not_sure", why(r));
    }
  });
  it("D6: the D1 run's saved test, replayed: PASS, the same as the fresh run", async () => {
    const fresh = await run("/state", { brain: brainOf(SPLIT, goodMoves) });
    assert.equal(fresh.result.verdict, "pass", why(fresh.result));
    assert.ok(fresh.save, why(fresh.result));
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state", { saved: fresh.save! });
      assert.equal(r.verdict, "pass", why(r));
    }
  });
  it("D8 (review: weak label lost when split): Express ticked and Save pressed in step 1, step 2 'Save the choice' did nothing: NOT SURE, never PASS", async () => {
    const express: Check = { kind: "element_state", role: "radio", name: "Express", state: "checked" };
    const plan: PlannedStep[] = [
      { title: "Choose Express", intent: "Tick the Express radio.", check: { kind: "element_visible", role: "button", name: "Change shipping" } },
      { title: "Save the shipping choice", intent: "Save it so the Express choice is kept.", check: express },
    ];
    const moves = { 1: [(i: DecideInput) => ({ type: "click", ref: ref(i.snapshot, "radio", "Express") }) as Action, (i: DecideInput) => ({ type: "click", ref: ref(i.snapshot, "button", "Save") }) as Action, done], 2: [done] };
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/shipping", { goal: "Choose Express shipping and save it", brain: brainOf(plan, moves) });
      assert.notEqual(r.verdict, "pass", why(r));
      assert.equal(r.verdict, "not_sure", why(r));
      // Step 2 carries the label the merged step would (the state the test set itself), not a clean pass.
      assert.match(r.steps[1]?.doneBy ?? "", /^step 1 did it/, why(r));
      assert.match(r.steps[1]?.weak ?? "", /set its check's state itself/, why(r));
    }
  });
  it("D9 (review: first-held timing): the State value lands about 300 ms after step 1's own check held: PASS, every run (the step-before fallback is pinned by done-early.test R2-1)", async () => {
    const plan: PlannedStep[] = [{ ...SPLIT[0]!, check: { kind: "text_visible", text: "Setting State" } }, SPLIT[1]!];
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state-late", { brain: brainOf(plan, goodMoves) });
      assert.equal(r.verdict, "pass", why(r));
      assert.match(r.steps[1]?.doneBy ?? "", /^step 1 did it/, why(r));
    }
  });
  it("D7: the D2 page, step 2 clicks the box and nothing more: NOT SURE, every run", async () => {
    for (let k = 0; k < 3; k++) {
      const { result: r } = await run("/state-start", { brain: brainOf(START_SPLIT, { 1: [fillState("Ala"), pick("Alabama"), done], 2: [(i) => ({ type: "click", ref: ref(i.snapshot, "combobox", "State") }) as Action, done] }) });
      assert.equal(r.verdict, "not_sure", why(r));
    }
  });
});
