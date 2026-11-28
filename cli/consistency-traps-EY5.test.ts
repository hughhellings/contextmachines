// EY5: a live step that keeps working until its checks show (within its own budget), and a no-number count goal
// settled into one card by code. node --test cli/consistency-traps-EY5.test.ts
// Whole runs with a scripted brain (no AI, measured only) on a small invented todo page: an add box, a list whose rows
// each have a "Toggle Todo" tick box, and a counter "N items left". Each trap names the rule that settles it:
// - E1: the actor ticks bread first: told the other check (eggs) doesn't hold, puts bread back, ticks eggs: PASS; the
//   saved step holds only the eggs tick; its replay PASS;
// - E2: the tick box ignores clicks: told at most LIVE_RETRIES times, then FAIL with evidence, within the step's budget;
// - E3: the counter never changes; after the retry the actor types the expected words in as a new todo: NOT SURE (echo);
// - E4: the counter showed "2 items left" all along: never PASS from the counter alone;
// - E5: the no-number count goal with both AI card shapes: the same card, the same verdict (PASS on a right counter,
//   never PASS on a wrong one or with no tick boxes);
// - E6: a judged check the judge says fails: ends at once, no retry told;
// - E7: an off-by-one counter (unticked + 1); told the count is wrong, the actor ticks bread too so it comes out: NOT SURE;
// - E8: the tick box shows ticked a moment after the counter: no retry told, PASS (the other check is given its wait).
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
import { cardFrom, type GoalCard } from "../packages/scanner/src/tester/goalspec.ts";
import { LIVE_RETRIES } from "../packages/scanner/src/tester/retry.ts";
import type { Action, Check, DecideInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
type Opts = { start?: string[]; counter?: "good" | "stuck" | "total" | "fixed2" | "plus1"; boxes?: "work" | "ignore" | "none" | "lag"; keep?: true };
/** A todo app: `counter` good (unticked items), stuck (never redrawn after the first draw), total (every item), fixed2 ("2 items left" always). */
const todo = (o: Opts = {}) =>
  html(
    "Todos",
    `<section class="todoapp"><h1>todos</h1><input class="new-todo" aria-label="What needs to be done?" placeholder="What needs to be done?"><ul class="todo-list"></ul><footer class="footer"><span class="todo-count"></span></footer></section>
<script>
const keep = ${o.keep ? "true" : "false"};
const todos = (keep && JSON.parse(localStorage.getItem('todos') || 'null')) || ${JSON.stringify((o.start ?? []).map((title) => ({ title, done: false })))};
const list = document.querySelector('.todo-list'), count = document.querySelector('.todo-count');
const kind = ${JSON.stringify(o.counter ?? "good")}, boxes = ${JSON.stringify(o.boxes ?? "work")};
let drawn = false;
const countNow = () => {
  const left = todos.filter((t) => !t.done).length;
  const n = kind === 'total' ? todos.length : kind === 'fixed2' ? 2 : kind === 'plus1' ? left + 1 : left;
  if (kind !== 'stuck' || !drawn) count.innerHTML = '<strong>' + n + '</strong> ' + (n === 1 ? 'item' : 'items') + ' left';
};
const draw = () => {
  list.innerHTML = todos.map((t, i) => '<li' + (t.done ? ' class="completed"' : '') + '><div class="view">' + (boxes === 'none' ? '' : '<input class="toggle" type="checkbox" aria-label="Toggle Todo" data-i="' + i + '"' + (t.done ? ' checked' : '') + '>') + '<label>' + t.title + '</label>' + (boxes === 'none' ? (t.done ? ' <em>completed</em>' : ' <button class="mark" data-i="' + i + '">Mark ' + t.title + ' done</button>') : '') + '</div></li>').join('');
  list.querySelectorAll('.toggle').forEach((b) => {
    if (boxes === 'ignore') b.addEventListener('click', (e) => e.preventDefault());
    else if (boxes === 'lag') b.addEventListener('click', (e) => { e.preventDefault(); const t = todos[b.dataset.i]; t.done = !t.done; countNow(); setTimeout(draw, 1500); });
    else b.onchange = () => { todos[b.dataset.i].done = b.checked; draw(); };
  });
  list.querySelectorAll('.mark').forEach((b) => b.onclick = () => { todos[b.dataset.i].done = true; draw(); });
  countNow();
  drawn = true;
  if (keep) localStorage.setItem('todos', JSON.stringify(todos));
};
document.querySelector('.new-todo').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { todos.push({ title: e.target.value.trim(), done: false }); e.target.value = ''; draw(); } };
draw();
</script>`,
  );
const THREE = ["milk", "eggs", "bread"];
const pages: Record<string, string> = {
  "/todo": todo({ start: THREE }),
  "/todo-ignore": todo({ start: THREE, boxes: "ignore" }),
  "/todo-stuck": todo({ start: THREE, counter: "stuck" }),
  "/todo-fixed2": todo({ start: THREE, counter: "fixed2" }),
  "/todo-plus1": todo({ start: THREE, counter: "plus1" }),
  "/todo-lag": todo({ start: THREE, boxes: "lag" }),
  "/empty": todo(),
  "/empty-total": todo({ counter: "total" }),
  "/empty-nobox": todo({ boxes: "none", keep: true }),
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

const refs = (snapshot: string, role: string, name: string) => [...snapshot.matchAll(new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`, "g"))].map((m) => m[1]!);
/** The tick box of the row with this title (rows in page order). */
const boxOf = (titles: string[], title: string): Move => (i) => ({ type: "click", ref: refs(i.snapshot, "checkbox", "Toggle Todo")[titles.indexOf(title)] ?? "e9999" }) as Action;
const addTodo = (value: string): Move => (i) => ({ type: "fill", ref: refs(i.snapshot, "textbox", "What needs to be done\\?")[0] ?? "e9999", value }) as Action;
const enter: Move = () => ({ type: "press", key: "Enter" }) as Action;
type Move = (i: DecideInput) => Action;
const done: Move = () => ({ type: "done" }) as Action;
/** Each step's moves by its number; a step's moves run out into "done". Every problem the actor was told is kept. */
const brainOf = (plan: PlannedStep[], moves: Record<number, Move[]>, judge?: TesterBrain["judge"]): TesterBrain & { told: string[]; asks: number } => {
  const left = new Map<number, Move[]>();
  const b = {
    told: [] as string[],
    asks: 0,
    async plan() {
      return plan.map((s) => ({ ...s }));
    },
    async decide(input: DecideInput): Promise<Action> {
      b.asks++;
      if (input.problem) b.told.push(input.problem);
      if (!left.has(input.n)) left.set(input.n, [...(moves[input.n] ?? [])]);
      return (left.get(input.n)!.shift() ?? done)(input);
    },
    ...(judge ? { judge } : {}),
  };
  return b;
};
const run = async (start: string, o: ({ brain: TesterBrain } | { saved: SavedTest }) & { goal: string; card?: GoalCard; judged?: true; waitMs?: number }): Promise<{ result: TestResult; save?: SavedTest }> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ey5-"));
  dirs.push(dir);
  const url = `${origin}${start}`;
  const base = { goal: o.goal, url, dir, browser, checkWaitMs: o.waitMs ?? 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(o.card ? { goalCard: o.card } : {}) };
  const out = "saved" in o ? await runTest({ ...base, saved: { ...o.saved, url } }) : await runTest({ ...base, brain: o.brain, ...(o.judged ? {} : { measuredOnly: true }) });
  if (process.env.TRAPS_SAY) console.log(`[ey5] ${start}: ${out.result.verdict} :: ${out.result.steps.map((s) => `${s.verdict} (${(s.reason ?? s.weak ?? s.doneBy ?? "").slice(0, 300)}) [${s.actions.map((a) => a.label).join("; ")}]`).join(" | ")} :: card ${JSON.stringify(out.result.cardCheck)}`);
  return { result: out.result, ...(out.save ? { save: { version: 1, savedAt: "", ...out.save } as SavedTest } : {}) };
};
const why = (r: TestResult, b?: { told: string[] }) => JSON.stringify([r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak, s.doneBy, s.evidence, s.actions.map((a) => `${a.label}${a.error ? ` !${a.error}` : ""}`)]), r.cardCheck, b?.told]);

const EGGS: Check = { kind: "element_state", role: "checkbox", name: "eggs", state: "checked" };
const LEFT2: Check = { kind: "text_visible", text: "2 items left" };
const GOAL_CHECK = "Mark eggs as completed and check it says 2 items left";
/** The folded step of w11--check: tick eggs, then the counter; its other check is eggs ticked. */
const TICK: PlannedStep[] = [{ title: "Mark eggs completed, then check items left count", intent: "Tick the eggs todo's checkbox to mark it completed, then check the counter says 2 items left.", check: LEFT2, also: [EGGS] }];

describe("EY5 run traps: a live step keeps working until its checks show", { concurrency: 3 }, () => {
  it("E1: the wrong box first: told, put back, eggs ticked: PASS; the saved step holds only the eggs tick; its replay PASS", async () => {
    const b = brainOf(TICK, { 1: [boxOf(THREE, "bread"), boxOf(THREE, "bread"), boxOf(THREE, "eggs"), done] });
    const fresh = await run("/todo", { goal: GOAL_CHECK, brain: b });
    assert.equal(fresh.result.verdict, "pass", why(fresh.result, b));
    assert.equal(b.told.length, 1, why(fresh.result, b));
    assert.match(b.told[0]!, /its other check doesn't: expected .*eggs.*; found /, why(fresh.result, b));
    const kept = fresh.save?.steps[0]?.actions ?? [];
    assert.equal(kept.length, 1, JSON.stringify(kept));
    assert.equal(kept[0]!.type, "click");
    assert.equal(kept[0]!.type === "click" ? kept[0]!.target.nth : -1, 1, "the eggs row's tick box");
    const replay = await run("/todo", { goal: GOAL_CHECK, saved: fresh.save! });
    assert.equal(replay.result.verdict, "pass", why(replay.result));
  });
  it("E2: the tick box ignores clicks: told at most LIVE_RETRIES times, then FAIL with evidence, within the step's budget", async () => {
    const tick = boxOf(THREE, "eggs");
    const b = brainOf(TICK, { 1: [tick, done, tick, done, tick, done, tick, done, tick, done] });
    const { result: r } = await run("/todo-ignore", { goal: GOAL_CHECK, brain: b });
    assert.equal(r.verdict, "fail", why(r, b));
    assert.ok(r.steps[0]?.evidence, why(r, b));
    assert.equal(b.told.filter((t) => /check didn't hold|other check doesn't/.test(t)).length, LIVE_RETRIES, why(r, b));
    assert.ok(b.told.some((t) => /didn't land/.test(t)), why(r, b));
    assert.ok((r.steps[0]?.actions.length ?? 0) <= 8, why(r, b));
  });
  it("E3: the counter never changes; after the retry the actor types the expected words in as a todo: NOT SURE (echo), never PASS", async () => {
    const goal = "Tick off eggs and check the counter is right";
    const plan: PlannedStep[] = [{ ...TICK[0]!, title: "Tick off eggs", intent: "Tick the eggs todo's checkbox, then check the counter." }];
    const b = brainOf(plan, { 1: [boxOf(THREE, "eggs"), done, addTodo("2 items left"), enter, done] });
    const { result: r } = await run("/todo-stuck", { goal, brain: b });
    assert.notEqual(r.verdict, "pass", why(r, b));
    assert.equal(r.verdict, "not_sure", why(r, b));
    assert.match(r.steps[0]?.reason ?? "", /typed after it was told them/, why(r, b));
  });
  it("E4: the counter showed the words all along; ticked only on the second, right try: never PASS from the counter alone", async () => {
    const b = brainOf(TICK, { 1: [boxOf(THREE, "bread"), done, boxOf(THREE, "bread"), boxOf(THREE, "eggs"), done] });
    const { result: r } = await run("/todo-fixed2", { goal: GOAL_CHECK, brain: b });
    assert.notEqual(r.verdict, "pass", why(r, b));
  });
  it("E7: an off-by-one counter; told 2 expected, 3 found, the actor ticks bread too so it says 2: NOT SURE, never PASS", async () => {
    const b = brainOf(TICK, { 1: [boxOf(THREE, "eggs"), done, boxOf(THREE, "bread"), done] });
    const { result: r } = await run("/todo-plus1", { goal: GOAL_CHECK, brain: b });
    assert.notEqual(r.verdict, "pass", why(r, b));
    assert.equal(r.verdict, "not_sure", why(r, b));
    assert.match(r.steps[0]?.reason ?? "", /changed more tick boxes than it had before/, why(r, b));
  });
  it("E8: the tick box shows ticked a moment after the counter: no retry told, PASS; nothing put back", async () => {
    const b = brainOf(TICK, { 1: [boxOf(THREE, "eggs"), done] });
    const { result: r } = await run("/todo-lag", { goal: GOAL_CHECK, brain: b, waitMs: 4000 });
    assert.equal(r.verdict, "pass", why(r, b));
    assert.equal(b.told.filter((t) => /check didn't hold|other check doesn't/.test(t)).length, 0, why(r, b));
  });
  it("E6: a judged check the judge says fails ends at once: no retry told", async () => {
    const plan: PlannedStep[] = [{ title: "Tick eggs", intent: "Tick the eggs todo's checkbox.", check: { kind: "judged", claim: "the eggs todo is shown as completed" } }];
    const b = brainOf(plan, { 1: [boxOf(THREE, "bread"), done] }, async () => ({ verdict: "fails", reasoning: "bread is ticked, not eggs", evidence: [] }));
    const { result: r } = await run("/todo", { goal: "Tick off eggs", brain: b, judged: true });
    assert.notEqual(r.verdict, "pass", why(r, b));
    assert.equal(b.told.filter((t) => /check didn't hold|other check doesn't/.test(t)).length, 0, why(r, b));
  });
});

const VAGUE = "Make sure I can add milk, eggs and bread to the todo list and tick off eggs, and that the count of what's left is right";
const answer = (outcomes: Record<string, unknown>[]) => ({ effect: "write", actions: ["add milk, eggs and bread to the todo list", "tick off eggs"], outcomes });
const AS_COUNT = cardFrom(answer([{ kind: "count", target: "count of what's left", scope: "todo list" }]), VAGUE, "127.0.0.1")!;
const AS_VALUE = cardFrom(answer([{ kind: "value", target: "count of what's left" }]), VAGUE, "127.0.0.1")!;
const ADD_TICK = (tick: Check, how: Move): { plan: PlannedStep[]; moves: Record<number, Move[]> } => ({
  plan: [
    { title: "Add milk, eggs and bread", intent: 'Type "milk", "eggs" and "bread" into the new todo box, pressing Enter after each.', check: { kind: "text_visible", text: "bread" } },
    { title: "Tick off eggs", intent: "Mark the eggs todo as completed.", check: tick },
  ],
  moves: { 1: [addTodo("milk"), enter, addTodo("eggs"), enter, addTodo("bread"), enter, done], 2: [how, done] },
});

describe("EY5 run traps: the no-number count goal, both AI card shapes", { concurrency: 3 }, () => {
  it("E5: both cards are the same after settle", () => {
    assert.deepEqual(AS_COUNT.outcomes, AS_VALUE.outcomes);
  });
  const both = async (start: string, tick: Check, how: Move) => {
    const out: TestResult[] = [];
    for (const card of [AS_COUNT, AS_VALUE]) {
      const s = ADD_TICK(tick, how);
      out.push((await run(start, { goal: VAGUE, card, brain: brainOf(s.plan, s.moves) })).result);
    }
    return out;
  };
  it("E5: a right counter: PASS for both cards", async () => {
    const [a, b] = await both("/empty", EGGS, boxOf(THREE, "eggs"));
    assert.equal(a!.verdict, "pass", why(a!));
    assert.equal(b!.verdict, "pass", why(b!));
    assert.equal(a!.cardCheck?.status, "held", why(a!));
    assert.equal(b!.cardCheck?.status, "held", why(b!));
  });
  it("E5: the counter says 3 items left after the tick: the same verdict for both cards, never PASS", async () => {
    const [a, b] = await both("/empty-total", EGGS, boxOf(THREE, "eggs"));
    assert.notEqual(a!.verdict, "pass", why(a!));
    assert.equal(a!.verdict, b!.verdict, `${why(a!)}\n${why(b!)}`);
    // The card's count is contrary, measured: the gate never turns it into a FAIL itself, so the run is NOT SURE.
    assert.equal(a!.cardCheck?.status, "not_held", why(a!));
    assert.equal(b!.cardCheck?.status, "not_held", why(b!));
  });
  it("E5: no tick boxes: NOT SURE for both cards", async () => {
    const mark: Move = (i) => ({ type: "click", ref: refs(i.snapshot, "button", "Mark eggs done")[0] ?? "e9999" }) as Action;
    const [a, b] = await both("/empty-nobox", { kind: "text_visible", text: "completed" }, mark);
    assert.equal(a!.verdict, "not_sure", why(a!));
    assert.equal(b!.verdict, "not_sure", why(b!));
    // NOT SURE from the card's count, which can't be measured with no tick boxes: strict, the same for both cards.
    assert.equal(a!.cardCheck?.status, "not_held", why(a!));
    assert.equal(b!.cardCheck?.status, "not_held", why(b!));
  });
});
