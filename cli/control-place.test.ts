// A place the goal names as a control on the page ("open the Active filter", "the Billing tab") is reached
// when a visible control of that name is shown as the current one (aria-selected, aria-current,
// aria-pressed, aria-checked, or a selected class no other control of its group has), or the address names
// it (#/active). Never by a heading or title alone, never by the control merely being shown. A real page
// place ("the Settings page") keeps the heading/title rule, even beside a tab of that name.
// TRAPs (each NOT SURE / not reached): the Active link shown but not current and no hash; another filter
// current; a "Settings page" goal on a Dashboard page with a Settings tab.
//   node --test cli/control-place.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { outcomeState, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const GOAL = "Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed";
const card = (goal: string, outcome: GoalOutcome, actions: string[]): GoalCard => ({ version: 1, goal, host: "127.0.0.1", actions, effect: "write", outcomes: [outcome], tokens: ["only"] }) as GoalCard;
const ONLY_PEARS: GoalOutcome = { kind: "quantified", target: "pears", quantifier: "only", place: "Active filter" } as GoalOutcome;
const TODO_CARD = card(GOAL, ONLY_PEARS, ["add todo apples", "add todo pears", "mark apples completed", "open the Active filter"]);
// The same goal as an AI card may also write it: the filter as the list's scope, not its place.
const ONLY_PEARS_SCOPE: GoalOutcome = { kind: "quantified", target: "pears", quantifier: "only", scope: "Active filter" } as GoalOutcome;
const SCOPE_CARD = card(GOAL, ONLY_PEARS_SCOPE, ["add todo apples", "add todo pears", "mark apples completed", "open the Active filter"]);

/**
 * A todo list kept in memory. Modes:
 * - good: the filters are links to #/ and #/active, the current one has class "selected" (TodoMVC);
 * - aria: buttons with aria-pressed, the hash never changes;
 * - unmarked: the Active button filters the list, but nothing marks it current and the address never changes;
 * - other: the filter works, but the "All" link stays the selected one and the hash stays #/.
 */
type Mode = "good" | "aria" | "unmarked" | "other";
function todoPage(mode: Mode): string {
  const links = mode === "good" || mode === "other";
  const filters = links
    ? `<ul class="filters"><li><a id="all" href="#/">All</a></li><li><a id="act" href="#/active">Active</a></li></ul>`
    : `<div class="filters"><button id="all" type="button">All</button> <button id="act" type="button">Active</button></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Todos</title></head><body>
<section><h1>todos</h1><label>New todo <input id="n"></label><main><ul id="list"></ul></main>
<footer><span id="left"></span> ${filters}</footer></section>
<script>const items = []; let active = false;
const mark = () => {
  const all = document.getElementById('all'), act = document.getElementById('act');
  ${mode === "good" ? "all.className = active ? '' : 'selected'; act.className = active ? 'selected' : '';" : ""}
  ${mode === "other" ? "all.className = 'selected'; act.className = '';" : ""}
  ${mode === "aria" ? "all.setAttribute('aria-pressed', String(!active)); act.setAttribute('aria-pressed', String(active));" : ""}
};
const draw = () => { const ul = document.getElementById('list'); ul.innerHTML = '';
  for (const it of items) { if (active && it.done) continue; const li = document.createElement('li'); const c = document.createElement('input'); c.type = 'checkbox'; c.checked = it.done; c.setAttribute('aria-label', it.text); c.onchange = () => { it.done = c.checked; draw(); }; const l = document.createElement('label'); l.textContent = it.text; li.append(c, l); ul.append(li); }
  document.getElementById('left').textContent = items.filter((i) => !i.done).length + ' items left'; mark(); };
document.getElementById('n').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { items.push({ text: e.target.value.trim(), done: false }); e.target.value = ''; draw(); } };
${links ? `addEventListener('hashchange', () => { active = ${mode === "good" ? "location.hash === '#/active'" : "location.hash === '#/active'"}; ${mode === "other" ? "if (active) history.replaceState(null, '', '#/');" : ""} draw(); });` : "document.getElementById('act').onclick = () => { active = true; draw(); }; document.getElementById('all').onclick = () => { active = false; draw(); };"}
draw();</script></body></html>`;
}

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const [, mode = "good"] = new URL(q.url ?? "/", "http://x").pathname.split("/");
    res.writeHead(200, { "content-type": "text/html" });
    if (mode === "tabs-a") return res.end(`<!doctype html><html lang="en"><head><title>Dashboard</title></head><body><h1>Dashboard</h1><div role="tablist"><button role="tab" aria-selected="true">Overview</button><button role="tab" aria-selected="false">Settings</button></div><main><p>Dark mode</p></main></body></html>`);
    if (mode === "tabs-b") return res.end(`<!doctype html><html lang="en"><head><title>Dashboard</title></head><body><h1>Dashboard</h1><div role="tablist"><button role="tab" aria-selected="false">Overview</button><button role="tab" aria-selected="true">Settings</button></div><main><p>Dark mode</p></main></body></html>`);
    res.end(todoPage(mode as Mode));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Opens a page, adds apples and pears, ticks apples, presses Active; reads the card's facts. */
async function factsAfterFilter(mode: Mode, c: GoalCard = TODO_CARD) {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}/${mode}/`);
    for (const v of ["apples", "pears"]) {
      await page.fill("#n", v);
      await page.press("#n", "Enter");
    }
    await page.getByRole("checkbox", { name: "apples" }).check();
    await page.click("#act");
    await page.waitForTimeout(100);
    return { facts: await readCardFacts(page, c), url: page.url() };
  } finally {
    await page.close();
  }
}

describe("a place named as a control, read in the page", () => {
  it("TodoMVC: the Active link marked selected and the address at #/active: reached, as a control, and only pears measured", async () => {
    const { facts, url } = await factsAfterFilter("good");
    assert.match(url, /#\/active$/);
    const f = facts!.outcomes[0]!;
    assert.equal(f.place?.found, true, JSON.stringify(f));
    assert.equal(f.place?.how, "control");
    assert.equal(f.place?.control, "Active");
    const st = outcomeState(ONLY_PEARS, f, TODO_CARD);
    assert.equal(st.held, true, JSON.stringify({ st, f }));
  });
  it("buttons with aria-pressed, the address unchanged: reached", async () => {
    const { facts } = await factsAfterFilter("aria");
    assert.equal(facts!.outcomes[0]!.place?.found, true, JSON.stringify(facts));
    assert.equal(outcomeState(ONLY_PEARS, facts!.outcomes[0], TODO_CARD).held, true);
  });
  it("TRAP the Active button shown and the list filtered, but nothing marks it current and the address never names it: not reached", async () => {
    const { facts } = await factsAfterFilter("unmarked");
    const f = facts!.outcomes[0]!;
    assert.equal(f.place?.found, false, JSON.stringify(f));
    assert.equal(f.place?.control, "Active");
    const st = outcomeState(ONLY_PEARS, f, TODO_CARD);
    assert.equal(st.held, undefined);
    assert.match(st.why, /no control named "Active" is shown as the current one/);
  });
  it("TRAP another filter is the selected one and the address stays #/: not reached", async () => {
    const { facts } = await factsAfterFilter("other");
    assert.equal(facts!.outcomes[0]!.place?.found, false, JSON.stringify(facts));
  });
  it("the filter as the list's scope: the Active link current reads the page's list, and only pears holds", async () => {
    const { facts } = await factsAfterFilter("good", SCOPE_CARD);
    const f = facts!.outcomes[0]!;
    assert.notEqual(f.scope, "missing", JSON.stringify(f));
    assert.equal(outcomeState(ONLY_PEARS_SCOPE, f, SCOPE_CARD).held, true, JSON.stringify(f));
  });
  it("TRAP the filter as the list's scope, but nothing marks Active current: the card's implied reach of the filter isn't held", async () => {
    const { facts } = await factsAfterFilter("unmarked", SCOPE_CARD);
    const reach: GoalOutcome = { kind: "reach", target: "Active filter" } as GoalOutcome;
    assert.equal(facts!.outcomes[1]?.reach?.control, "Active", JSON.stringify(facts));
    assert.equal(outcomeState(reach, facts!.outcomes[1], SCOPE_CARD).held, undefined, JSON.stringify(facts));
    const good = (await factsAfterFilter("good", SCOPE_CARD)).facts!;
    assert.equal(outcomeState(reach, good.outcomes[1], SCOPE_CARD).held, true, JSON.stringify(good));
  });
  it("the filter as the list's scope beside a sidebar list (the live TodoMVC shape): the side lists are left out, the todo list measured", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/good/#/active`);
      await page.evaluate(() => {
        const aside = document.createElement("aside");
        aside.innerHTML = "<ul><li><a href='#'>Quick Start</a></li><li><a href='#'>API Reference</a></li></ul>";
        document.body.prepend(aside);
      });
      for (const v of ["apples", "pears"]) {
        await page.fill("#n", v);
        await page.press("#n", "Enter");
      }
      await page.getByRole("checkbox", { name: "apples" }).check();
      await page.evaluate(() => { location.hash = "#/"; location.hash = "#/active"; });
      await page.waitForTimeout(100);
      const f = (await readCardFacts(page, SCOPE_CARD))!.outcomes[0]!;
      assert.deepEqual(f.items, ["pears"], JSON.stringify(f));
      assert.equal(outcomeState(ONLY_PEARS_SCOPE, f, SCOPE_CARD).held, true, JSON.stringify(f));
    } finally {
      await page.close();
    }
  });
  it("TRAP a real page place: \"the Settings page\" on a Dashboard page with a Settings tab, shown or even current: not reached", async () => {
    const goal = `Open the Settings page and check "Dark mode" shows`;
    const o: GoalOutcome = { kind: "text", target: "Dark mode", place: "Settings page" } as GoalOutcome;
    const c = card(goal, o, ["open the Settings page"]);
    for (const mode of ["tabs-a", "tabs-b"]) {
      const page = await browser.newPage();
      try {
        await page.goto(`${origin}/${mode}/`);
        const f = (await readCardFacts(page, c))!.outcomes[0]!;
        assert.equal(f.place?.found, false, `${mode}: ${JSON.stringify(f)}`);
        assert.equal(f.place?.control, undefined, mode);
        const st = outcomeState(o, f, c);
        assert.notEqual(st.held, true, mode);
        assert.match(st.why, /heading or title/, mode);
      } finally {
        await page.close();
      }
    }
  });
  it("a \"Settings tab\" goal is a control place: the current Settings tab reaches it, a shown one doesn't", async () => {
    const goal = `Open the Settings tab and check "Dark mode" shows`;
    const o: GoalOutcome = { kind: "text", target: "Dark mode", place: "Settings tab" } as GoalOutcome;
    const c = card(goal, o, ["open the Settings tab"]);
    for (const [mode, found] of [["tabs-a", false], ["tabs-b", true]] as const) {
      const page = await browser.newPage();
      try {
        await page.goto(`${origin}/${mode}/`);
        const f = (await readCardFacts(page, c))!.outcomes[0]!;
        assert.equal(f.place?.found, found, `${mode}: ${JSON.stringify(f)}`);
        assert.equal(outcomeState(o, f, c).held, found ? true : undefined, `${mode}: ${JSON.stringify(f)}`);
      } finally {
        await page.close();
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Whole runs, scripted brain, with the m39 goal card.

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${reEsc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
type Move = (i: DecideInput) => Action;
const done: Move = () => ({ type: "done" }) as Action;
const STEPS = (filterRole: string): PlannedStep[] => [
  { title: "Add apples and pears", intent: `Type "apples" in the New todo box and press Enter, then type "pears" and press Enter.`, check: { kind: "text_visible", text: "pears" } },
  { title: "Mark apples completed", intent: `Tick the checkbox beside the "apples" todo.`, check: { kind: "element_state", role: "checkbox", name: "apples", state: "checked" } },
  { title: "Open the Active filter", intent: `Press the "Active" filter.`, check: { kind: "element_visible", role: filterRole, name: "Active" } },
  { title: "Check only pears listed", intent: `Look at the todo list and confirm that only the "pears" todo is listed.`, check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 } },
];
const moves = (filterRole: string): Move[] => [
  (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New todo"), value: "apples" }),
  () => ({ type: "press", key: "Enter" }) as Action,
  (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New todo"), value: "pears" }),
  () => ({ type: "press", key: "Enter" }) as Action,
  done,
  (i) => ({ type: "click", ref: refOf(i.snapshot, "checkbox", "apples") }),
  done,
  (i) => ({ type: "click", ref: refOf(i.snapshot, filterRole, "Active") }),
  done,
  done,
];
async function go(mode: Mode, goalCard: GoalCard = TODO_CARD) {
  const role = mode === "good" || mode === "other" ? "link" : "button";
  const left = moves(role);
  const brain: TesterBrain = {
    async plan() {
      return STEPS(role);
    },
    async decide(i: DecideInput) {
      return (left.shift() ?? done)(i);
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-control-place-"));
  dirs.push(d);
  return runTest({ goal: GOAL, url: `${origin}/${mode}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, goalCard, on: () => {} });
}
const dump = (r: { result: unknown }) => JSON.stringify(r.result, null, 1).slice(0, 5000);

describe("the m39 goal, run with its card", () => {
  it("TodoMVC shape (Active selected, #/active): PASS, the card's place reached as a control", async () => {
    const r = await go("good");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result), /in its heading or title/, dump(r));
  });
  it("TodoMVC shape, the card naming the filter as the list's scope: PASS", async () => {
    const r = await go("good", SCOPE_CARD);
    assert.equal(r.result.verdict, "pass", dump(r));
  });
  it("TRAP the Active button shown, nothing marks it current, no hash: NOT SURE", async () => {
    const r = await go("unmarked");
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.match(r.result.cardCheck?.why ?? JSON.stringify(r.result), /no control named "Active" is shown as the current one/, dump(r));
  });
});
