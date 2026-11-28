// A count the goal asks to be right without stating it ("tick off eggs, and that the count of what's left is
// right"): code works out the expected number from the list itself (its ticked and unticked items) and measures
// the shown counter against it (outcome.ts listCount). Never a number an AI worked out. Twins that must stay
// strict: a counter stuck at the wrong number, a counter off by one, a counter the run never changed, a goal
// that states its own number, a list with no tick boxes, a filtered view.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=4 cli/count-measured.test.ts
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { cardGate, listCount, OutcomeWatch, outcomeState, readCardFacts, type GateInput, type OutcomeFacts } from "../packages/scanner/src/tester/outcome.ts";

const VAGUE = "Make sure I can add milk, eggs and bread to the chores list and tick off eggs, and that the count of what's left is right";
const left: GoalOutcome = { kind: "count", target: "items left", scope: "chores list" };
const f = (x: Partial<OutcomeFacts>): OutcomeFacts => ({ scope: "missing", ...x });

describe("listCount (pure)", () => {
  const three = { items: ["milk", "eggs", "bread"], ticks: ["unchecked", "checked", "unchecked"] };
  it("the shown number equal to the list's unticked items holds, with the number kept", () => {
    const s = listCount(left, f({ ...three, shownCounts: ["2"] }), VAGUE);
    assert.equal(s?.held, true);
    assert.equal(s?.shown, "2");
  });
  it("a done count is the ticked items", () => {
    assert.equal(listCount({ kind: "count", target: "completed" }, f({ ...three, shownCounts: ["1"] }), VAGUE)?.held, true);
    assert.equal(listCount({ kind: "count", target: "completed" }, f({ ...three, shownCounts: ["2"] }), VAGUE)?.held, false);
  });
  it("trap: a counter stuck at 3 with one item ticked is contrary", () => {
    assert.equal(listCount(left, f({ ...three, shownCounts: ["3"] }), VAGUE)?.held, false);
  });
  it("trap: a goal that gives a number of its own never uses the list's", () => {
    for (const g of ["tick off eggs and check 3 items are left", "tick off eggs and check two items are left, so the count is right", "tick off eggs and make sure no items are left out, count right"])
      assert.equal(listCount(left, f({ ...three, shownCounts: ["2"] }), g), undefined, g);
  });
  it("a goal that only reads the count (no right, correct, matches) is left as today", () => {
    assert.equal(listCount(left, f({ ...three, shownCounts: ["2"] }), "tick off eggs and read how many are left"), undefined);
  });
  it("nothing to measure: no tick boxes, a box missing, no counter, two numbers, a word beside the target, a total count", () => {
    assert.equal(listCount(left, f({ items: three.items, ticks: ["", "", ""], shownCounts: ["2"] }), VAGUE), undefined);
    assert.equal(listCount(left, f({ items: three.items, ticks: ["unchecked", "", "unchecked"], shownCounts: ["2"] }), VAGUE), undefined);
    assert.equal(listCount(left, f({ ...three, shownCounts: [] }), VAGUE), undefined);
    assert.equal(listCount(left, f({ ...three, shownCounts: ["2", "3"] }), VAGUE), undefined);
    assert.equal(listCount(left, f({ ...three, shownCounts: ["2", "loading"] }), VAGUE), undefined);
    assert.equal(listCount({ kind: "count", target: "items" }, f({ ...three, shownCounts: ["3"] }), VAGUE), undefined, "a total may count items a page hides");
    assert.equal(listCount({ ...left, count: 2 }, f({ ...three, shownCounts: ["2"] }), VAGUE), undefined, "a card with a number keeps the exact path");
  });
  it("a filtered view (every item ticked, counter of hidden ones) is never contrary", () => {
    assert.equal(listCount(left, f({ items: ["eggs"], ticks: ["checked"], shownCounts: ["2"] }), VAGUE), undefined);
    assert.equal(listCount(left, f({ items: ["milk", "bread"], ticks: ["unchecked", "unchecked"], shownCounts: ["3"] }), VAGUE), undefined);
  });
  it("a filtered view whose counter equals its visible unticked items holds (the number is right there)", () => {
    assert.equal(listCount(left, f({ items: ["milk", "bread"], ticks: ["unchecked", "unchecked"], shownCounts: ["2"] }), VAGUE)?.held, true);
  });
  it("cardGate: held before only when the same number showed then", () => {
    const card: GoalCard = { version: 1, goal: VAGUE, host: "localhost", actions: ["add milk", "tick off eggs"], effect: "write", outcomes: [left], tokens: [] };
    const g = (beforeCount: string) =>
      cardGate({ card, end: { outcomes: [f({ ...three, shownCounts: ["2"] })] }, start: { outcomes: [f({})] }, beforeLast: { outcomes: [f({ items: three.items, ticks: ["unchecked", beforeCount === "2" ? "checked" : "unchecked", "unchecked"], shownCounts: [beforeCount] })] }, actionsDone: 2, write: true, keptProof: false, downloaded: false } satisfies GateInput);
    assert.equal(g("3").status, "held");
    assert.equal(g("2").status, "not_held");
  });
  const four = ["milk", "eggs", "bread", "tea"];
  const gate = (end: Partial<OutcomeFacts>, beforeLast: Partial<OutcomeFacts> | undefined) => {
    const card: GoalCard = { version: 1, goal: VAGUE, host: "localhost", actions: ["add milk", "tick off eggs", "tick off tea"], effect: "write", outcomes: [left], tokens: [] };
    return cardGate({ card, end: { outcomes: [f(end)] }, start: { outcomes: [f({})] }, beforeLast: beforeLast ? { outcomes: [f(beforeLast)] } : undefined, actionsDone: 3, write: true, keptProof: false, downloaded: false } satisfies GateInput);
  };
  it("trap: a counter of the ticked items under \"items left\" that matches only at the end is never held", () => {
    // 1 of 4 ticked before the last tick: the page shows 1, and 3 are left (wrong). 2 of 4 after: shows 2, 2 left (matches by chance).
    const g = gate({ items: four, ticks: ["unchecked", "checked", "unchecked", "checked"], shownCounts: ["2"] }, { items: four, ticks: ["unchecked", "checked", "unchecked", "unchecked"], shownCounts: ["1"] });
    assert.notEqual(g.status, "held", g.why);
    assert.equal(g.status, "not_held", g.why);
  });
  it("trap: a matching counter with nothing measured before the last action (no counter then, or no tick boxes) is never held", () => {
    const end = { items: four, ticks: ["unchecked", "checked", "unchecked", "checked"], shownCounts: ["2"] };
    assert.equal(gate(end, { items: four, ticks: ["unchecked", "checked", "unchecked", "unchecked"], shownCounts: [] }).status, "not_held");
    assert.equal(gate(end, { items: four, ticks: ["", "", "", ""], shownCounts: ["3"] }).status, "not_held");
  });
  it("twin: a counter right before the last tick (3 left) and after it (2 left) holds", () => {
    const g = gate({ items: four, ticks: ["unchecked", "checked", "unchecked", "checked"], shownCounts: ["2"] }, { items: four, ticks: ["unchecked", "checked", "unchecked", "unchecked"], shownCounts: ["3"] });
    assert.equal(g.status, "held", g.why);
  });
});

/** A made-up chores app: an add box, a list with a tick box per row, a counter in the footer. */
const app = (counter: "good" | "stuck" | "offByOne" | "none", word = "left") => `<!doctype html><main><h1>Chores</h1>
<input id="new" aria-label="New chore"><ul id="list"></ul><footer id="foot" hidden><span id="count"></span><a href="#all" id="all">All</a></footer>
<script>
const items = []; let initial;
const draw = () => {
  list.innerHTML = items.map((it, i) => '<li><input type="checkbox" id="c' + i + '"' + (it.done ? ' checked' : '') + '><label for="c' + i + '">' + it.name + '</label></li>').join('');
  items.forEach((it, i) => document.getElementById('c' + i).onchange = (e) => { it.done = e.target.checked; draw(); });
  foot.hidden = items.length === 0;
  const open = items.filter((x) => !x.done).length;
  const n = ${JSON.stringify(counter)} === "stuck" ? items.length : ${JSON.stringify(counter)} === "offByOne" ? open + (items.some((x) => x.done) ? 1 : 0) : open;
  count.innerHTML = ${JSON.stringify(counter)} === "none" ? '' : '<strong>' + n + '</strong> ' + (n === 1 ? 'item' : 'items') + ' ${word}';
};
document.getElementById('new').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { items.push({ name: e.target.value.trim(), done: false }); e.target.value = ''; draw(); } };
draw();
</script></main>`;

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch({ headless: true });
});
// A fresh page for every test: one test's page never carries into the next.
beforeEach(async () => {
  page = await browser.newPage();
});
afterEach(async () => {
  await page?.close();
});
after(async () => {
  await browser?.close();
});

const cardFor = (goal: string, outcomes: GoalOutcome[] = [left], acts = ["add milk to the chores list", "add eggs to the chores list", "add bread to the chores list", "tick off eggs"]): GoalCard => ({ version: 1, goal, host: "localhost", actions: acts, effect: "write", outcomes, tokens: [] });

/** Runs the moves as the tester does around actions (atStart, before, did), then the final check. */
async function run(html: string, card: GoalCard, extra: Array<(p: Page) => Promise<void>> = []) {
  await page.setContent(html);
  const watch = new OutcomeWatch(card);
  await watch.atStart(page);
  const moves: Array<(p: Page) => Promise<void>> = [
    ...["milk", "eggs", "bread"].map((name) => async (p: Page) => {
      await p.fill("#new", name);
      await p.press("#new", "Enter");
    }),
    async (p: Page) => p.check("#list li:nth-child(2) input"),
    ...extra,
  ];
  for (const m of moves) {
    const seen = await watch.before(page);
    await m(page);
    await watch.did(seen, page);
  }
  return watch.gate(page, { write: true, keptProof: false, downloaded: false });
}

describe("a counter measured against the list, on real pages", () => {
  it("a right counter after the tick holds (old code: not held, the card names no number)", async () => {
    const g = await run(app("good"), cardFor(VAGUE));
    assert.equal(g.status, "held", g.why);
    assert.match(g.why, /shows 2 beside "items left", and 2 of the list's 3 items are not ticked/);
  });
  it("a remaining counter read in the singular too (1 item remaining)", async () => {
    const card = cardFor(VAGUE.replace("add milk, eggs and bread", "add milk and eggs"), [{ kind: "count", target: "items remaining" }], ["add milk", "add eggs", "tick off eggs"]);
    await page.setContent(app("good", "remaining"));
    const watch = new OutcomeWatch(card);
    await watch.atStart(page);
    for (const m of [
      async () => (await page.fill("#new", "milk"), page.press("#new", "Enter")),
      async () => (await page.fill("#new", "eggs"), page.press("#new", "Enter")),
      async () => page.check("#list li:nth-child(2) input"),
    ]) {
      const seen = await watch.before(page);
      await m();
      await watch.did(seen, page);
    }
    const g = await watch.gate(page, { write: true, keptProof: false, downloaded: false });
    assert.equal(g.status, "held", g.why);
  });
  it("trap: a counter stuck at 3 after the tick is not held", async () => {
    const g = await run(app("stuck"), cardFor(VAGUE));
    assert.equal(g.status, "not_held");
    assert.match(g.why, /shows 3 beside "items left", but 2 of the list's 3 items are not ticked/);
  });
  it("trap: a counter that changes but to the wrong number is not held", async () => {
    const g = await run(app("offByOne"), cardFor(VAGUE));
    assert.equal(g.status, "not_held");
  });
  it("trap: a right counter the run's last action never changed is not held", async () => {
    const g = await run(app("good"), cardFor(VAGUE, [left], ["add milk", "add eggs", "add bread", "tick off eggs", "open all"]), [async (p) => p.click("#all")]);
    assert.equal(g.status, "not_held");
    assert.match(g.why, /already held right before the run's last action/);
  });
  it("trap: an items-left counter that really counts the ticked items, right only at the end (2 of 4), is not held", async () => {
    const wrong = app("good").replace("const open = items.filter((x) => !x.done).length;", "const open = items.filter((x) => x.done).length;");
    assert.notEqual(wrong, app("good"));
    await page.setContent(wrong);
    const card = cardFor(VAGUE.replace("milk, eggs and bread", "milk, eggs, bread and tea"), [left], ["add milk", "add eggs", "add bread", "add tea", "tick off eggs", "tick off tea"]);
    const watch = new OutcomeWatch(card);
    await watch.atStart(page);
    const moves = [
      ...["milk", "eggs", "bread", "tea"].map((name) => async () => (await page.fill("#new", name), page.press("#new", "Enter"))),
      async () => page.check("#list li:nth-child(2) input"),
      async () => page.check("#list li:nth-child(4) input"),
    ];
    for (const m of moves) {
      const seen = await watch.before(page);
      await m();
      await watch.did(seen, page);
    }
    const g = await watch.gate(page, { write: true, keptProof: false, downloaded: false });
    assert.equal(g.status, "not_held", g.why);
  });
  it("a remaining counter whose last word is the plural (1 remaining item) is read in the singular", async () => {
    const html = app("good").replace(`'<strong>' + n + '</strong> ' + (n === 1 ? 'item' : 'items') + ' left'`, `'<strong>' + n + '</strong> remaining ' + (n === 1 ? 'item' : 'items')`);
    assert.notEqual(html, app("good"));
    const card = cardFor(VAGUE.replace("add milk, eggs and bread", "add milk and eggs"), [{ kind: "count", target: "remaining items" }], ["add milk", "add eggs", "tick off eggs"]);
    await page.setContent(html);
    const watch = new OutcomeWatch(card);
    await watch.atStart(page);
    for (const m of [
      async () => (await page.fill("#new", "milk"), page.press("#new", "Enter")),
      async () => (await page.fill("#new", "eggs"), page.press("#new", "Enter")),
      async () => page.check("#list li:nth-child(2) input"),
    ]) {
      const seen = await watch.before(page);
      await m();
      await watch.did(seen, page);
    }
    const g = await watch.gate(page, { write: true, keptProof: false, downloaded: false });
    assert.equal(g.status, "held", g.why);
  });
  it("a large page (thousands of elements without the count's words) still reads the counter", async () => {
    await page.setContent(app("good").replace("<h1>Chores</h1>", `<h1>Chores</h1><div>${"<p><span>filler text</span></p>".repeat(4000)}</div>`));
    for (const name of ["milk", "eggs"]) {
      await page.fill("#new", name);
      await page.press("#new", "Enter");
    }
    const card = cardFor(VAGUE);
    const facts = await readCardFacts(page, card);
    assert.deepEqual(facts?.outcomes[0]?.shownCounts, ["2"]);
  });
  it("trap: no counter on the page stays strict", async () => {
    const g = await run(app("none"), cardFor(VAGUE));
    assert.equal(g.status, "not_held");
  });
  it("trap: a goal that states its own count (3 items left, 2 are) is never the list's", async () => {
    const said = "Add milk, eggs and bread to the chores list, tick off eggs, and check the count says 3 items left";
    assert.equal((await run(app("good"), cardFor(said))).status, "not_held", "card without the number: refused");
    await page.close();
    page = await browser.newPage();
    assert.equal((await run(app("good"), cardFor(said, [{ ...left, count: 3 }]))).status, "not_held", "card with the number: the exact path");
  });
  it("trap: a list with no tick boxes stays strict", async () => {
    const plain = app("good").replace(`'<li><input type="checkbox" id="c' + i + '"' + (it.done ? ' checked' : '') + '><label for="c' + i + '">' + it.name + '</label></li>'`, `'<li><button id="c' + i + '">' + it.name + '</button></li>'`).replace("document.getElementById('c' + i).onchange = (e) => { it.done = e.target.checked; draw(); }", "document.getElementById('c' + i).onclick = () => { it.done = true; draw(); }");
    await page.setContent(plain);
    const watch = new OutcomeWatch(cardFor(VAGUE));
    await watch.atStart(page);
    for (const name of ["milk", "eggs", "bread"]) {
      const seen = await watch.before(page);
      await page.fill("#new", name);
      await page.press("#new", "Enter");
      await watch.did(seen, page);
    }
    const seen = await watch.before(page);
    await page.click("#c1");
    await watch.did(seen, page);
    assert.equal((await watch.gate(page, { write: true, keptProof: false, downloaded: false })).status, "not_held");
  });
});

/** A made-up todo app shaped like the common one: rows of a view with a toggle, a footer counter and filter links. */
const todoApp = (stuck: boolean) => `<!doctype html><section class="app"><header><h1>todos</h1><input class="new-todo" placeholder="What needs to be done?"></header>
<section class="main"><ul class="todo-list"></ul></section>
<footer class="footer" hidden><span class="todo-count"></span><ul class="filters"><li><a href="#/">All</a></li><li><a href="#/active">Active</a></li><li><a href="#/completed">Completed</a></li></ul><button class="clear">Clear completed</button></footer>
<script>
const todos = [];
const list = document.querySelector('.todo-list'), foot = document.querySelector('.footer'), count = document.querySelector('.todo-count');
const draw = () => {
  list.innerHTML = todos.map((t, i) => '<li' + (t.done ? ' class="completed"' : '') + '><div class="view"><input class="toggle" type="checkbox" data-i="' + i + '"' + (t.done ? ' checked' : '') + '><label>' + t.title + '</label><button class="destroy" aria-label="Delete"></button></div></li>').join('');
  list.querySelectorAll('.toggle').forEach((b) => b.onchange = () => { todos[b.dataset.i].done = b.checked; draw(); });
  foot.hidden = !todos.length;
  const n = ${stuck} ? todos.length : todos.filter((t) => !t.done).length;
  count.innerHTML = '<strong>' + n + '</strong> ' + (n === 1 ? 'item' : 'items') + ' left';
};
document.querySelector('.new-todo').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { todos.push({ title: e.target.value.trim(), done: false }); e.target.value = ''; draw(); } };
draw();
</script></section>`;

describe("a goal card with the count beside other outcomes, on a common todo layout", () => {
  const goal = "Make sure I can add milk, eggs and bread to the todo list and tick off eggs, and that the count of what's left is right";
  const card: GoalCard = {
    version: 1,
    goal,
    host: "localhost",
    actions: ["add milk to the todo list", "add eggs to the todo list", "add bread to the todo list", "tick off eggs"],
    effect: "write",
    outcomes: [
      { kind: "text", target: "milk", scope: "todo list" },
      { kind: "text", target: "eggs", scope: "todo list" },
      { kind: "text", target: "bread", scope: "todo list" },
      { kind: "state", target: "eggs", value: "ticked off", scope: "todo list" },
      { kind: "count", target: "items left", scope: "todo list" },
    ],
    tokens: [],
  };
  const go = async (stuck: boolean) => {
    await page.setContent(todoApp(stuck));
    const watch = new OutcomeWatch(card);
    await watch.atStart(page);
    for (const name of ["milk", "eggs", "bread"]) {
      const seen = await watch.before(page);
      await page.fill(".new-todo", name);
      await page.press(".new-todo", "Enter");
      await watch.did(seen, page);
    }
    const seen = await watch.before(page);
    await page.check(".todo-list li:nth-child(2) .toggle");
    await watch.did(seen, page);
    return watch.gate(page, { write: true, keptProof: false, downloaded: false });
  };
  const countOnEnd = async () => {
    const facts = await readCardFacts(page, card);
    return outcomeState(card.outcomes[4]!, facts?.outcomes[4], card);
  };
  it("2 items left after ticking eggs of 3: the count holds, so the card no longer refuses the run (old code: not held, the card names no number)", async () => {
    const g = await go(false);
    // The list names no "todo list" section, so the item words stay unmeasured: the steps' verdict stands.
    assert.equal(g.status, "unmeasured", g.why);
    assert.match(g.why, /no section named "todo list"/);
    const c = await countOnEnd();
    assert.equal(c.held, true, c.why);
    assert.match(c.why, /shows 2 beside "items left", and 2 of the list's 3 items are not ticked/);
  });
  it("trap: the counter stuck at 3 items left: not held", async () => {
    const g = await go(true);
    assert.equal(g.status, "not_held", g.why);
    assert.match(g.why, /shows 3 beside "items left", but 2 of the list's 3 items are not ticked/);
    assert.equal((await countOnEnd()).held, false);
  });
});
