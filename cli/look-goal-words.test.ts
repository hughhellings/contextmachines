// Two misreadings of a goal's words that made a look-only goal NOT SURE, closed without a wrong PASS:
// - "book" as a noun ("the Travel book Mountain Roads") was read as booking, so "an AI judge alone can't pass
//   something made, changed or deleted" held a plain look to the write rules. A "book" after a determiner (with a
//   name between) or as what is browsed or opened is a noun; "book a table", "book the 3pm slot", "book it" stay
//   bookings. A look card never lifts the judge-only rule for a goal whose words still ask a change.
// - "click Add Element 3 times, 3 Delete buttons": the outcome said as a count in a clause of its own is a look at
//   the result, so the pressed Add is a press, not a record to save. "add a todo called milk", "…kept after
//   reload", a count of presses ("3 times") alone stay saves.
//   env -u ANTHROPIC_API_KEY node --test cli/look-goal-words.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { cardByCode, effectFloor } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { goalAsks, savesRecord, withoutAddPress, withoutBookNoun } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { planDropsSave, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("'book' as a noun is not a booking (pure)", () => {
  it("after a determiner, a name or as what is browsed or opened: no change", () => {
    for (const g of [
      "Make sure I can browse to the Travel book Mountain Roads and see what it costs",
      "Open the book Mountain Roads and check its price",
      "open a book from the list and see its author",
      "The Poetry book Salt Lines shows a price",
      "Ada's book page shows 12 chapters",
      "browse books in the Travel category and check the first price",
      "check every book in the list has a price",
      "find books by Ada Lane and check there are 2",
    ]) assert.deepEqual(goalAsks(g), { saves: false, changes: false }, g);
  });
  it("twin: book as a verb stays a booking", () => {
    for (const g of [
      "book a table for 2",
      "book the 3pm slot",
      "book it",
      "Book a table for two and check the confirmation",
      "Let's book a table for two",
      "Open the menu and book a table",
      "help her book a flight to Oslo",
      "the guests can book online",
      "press the Book button for the 3pm slot",
      "click the Book now link",
      "Open the book page, then book the 3pm slot",
      "books a room for tonight",
    ]) assert.equal(goalAsks(g).changes, true, g);
  });
  it("only the noun is set aside; other change words still count", () => {
    assert.equal(goalAsks("Open the Travel book Mountain Roads and delete its review").changes, true);
    assert.equal(goalAsks("Open the Travel book Mountain Roads and add a review").saves, true);
    assert.equal(withoutBookNoun("the Travel book and book the slot"), "the Travel x and book the slot");
  });
  it("a step's words: opening a book keeps nothing; booking one does", () => {
    assert.equal(savesRecord("Open the book Mountain Roads", "Open the book Mountain Roads and see its price"), false);
    assert.equal(savesRecord("Book the 3pm slot", "Open the calendar"), true);
  });
});

describe("a pressed Add with the count said as the outcome is a press (pure)", () => {
  const TERSE = "click Add Element 3 times, 3 Delete buttons";
  it("the terse wording asks for no record, still a change", () => {
    assert.deepEqual(goalAsks(TERSE), { saves: false, changes: true });
    assert.notEqual(withoutAddPress(TERSE), TERSE);
    for (const g of ["press Add row twice; 2 rows", "click Add Element 3 times -> 3 Delete buttons", "tap Add Item 2 times and 2 items show"]) assert.deepEqual(goalAsks(g), { saves: false, changes: true }, g);
    assert.equal(planDropsSave([{ title: "Add three elements", intent: "Press the Add Element button three times", check: { kind: "element_visible", role: "button", name: "Delete", count: 3 } }], TERSE), false);
  });
  it("twin: values, a keep, a save, a count of presses alone or no press of Add stay saves", () => {
    for (const g of [
      "add a todo called milk",
      "add an item to the cart and save",
      "click Add Element 3 times",
      "click Add Element 3 times, then 3 clicks",
      "click Add contact, type Ines, 1 contacts",
      "click Add 3 times, 3 notes kept after reload",
      "click Add Element 3 times, 3 rows saved",
      "click Add note 2 times, 2 notes called milk",
      "add 3 contacts",
      "add 2 notes, 2 notes",
      "Click Add Task and check that Water the plants is listed",
      "Add two todos (milk, eggs) and check it says 3 items left",
    ]) assert.equal(goalAsks(g).saves, true, g);
  });
  it("twin: a counted press of Add for records still reads as a change, held to the change rules", () => {
    for (const g of ["click Add Contact 2 times, 2 contacts listed", "press Add Note twice; 2 notes"]) {
      assert.equal(goalAsks(g).changes, true, g);
      assert.equal(effectFloor(g), "write", g);
      assert.equal(savesRecord("Press Add Contact", g), true, g);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Whole runs on local pages.

const SHOP: Record<string, string> = {
  "/": `<!doctype html><title>Shop</title><h1>All books</h1><nav><a href="/travel">Travel</a> <a href="/poetry">Poetry</a></nav>`,
  "/travel": `<!doctype html><title>Travel</title><h1>Travel</h1><ul><li><a href="/book/1">Mountain Roads</a> £12.34</li></ul>`,
  "/book/1": `<!doctype html><title>Mountain Roads</title><h1>Mountain Roads</h1><p class="price">£12.34</p><p>In stock</p>`,
  "/slots": `<!doctype html><title>Slots</title><h1>Book a slot</h1><button>3pm</button>`,
  "/notes": `<!doctype html><title>Notes</title><h1>Notes</h1><ul><li>Milk <span>done</span></li><li>Eggs</li></ul>`,
  "/invoices": `<!doctype html><title>Invoices</title><h1>Invoices</h1><table><tr><th>Action</th></tr><tr><td><a href="#">rename</a></td></tr><tr><td><a href="#">rename</a></td></tr></table>`,
  "/add": `<!doctype html><title>Add/Remove</title><h3>Add/Remove Elements</h3><button onclick="addElement()">Add Element</button><div id="elements"></div>
<script>function addElement(){ const b=document.createElement('button'); b.textContent='Delete'; b.onclick=()=>b.remove(); document.getElementById('elements').appendChild(b); }</script>`,
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const body = SHOP[(req.url ?? "/").split("?")[0]!];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
    res.end(body ?? "not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snapshot: string, role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`).exec(snapshot)?.[1];
/** A brain that plans one step, presses the named controls in order (each while it shows), and a judge that says holds. */
function brainFor(step: PlannedStep, presses: { role: string; name: string; times?: number }[], evidence: string[]): TesterBrain {
  const done = new Map<number, number>();
  return {
    async plan() { return [step]; },
    async decide(i: DecideInput): Promise<Action> {
      for (const [k, p] of presses.entries()) {
        const n = done.get(k) ?? 0;
        if (n >= (p.times ?? 1)) continue;
        const ref = refOf(i.snapshot, p.role, p.name);
        if (!ref) continue;
        done.set(k, n + 1);
        return { type: "click", ref };
      }
      return { type: "done" } as Action;
    },
    async judge() { return { verdict: "holds", reasoning: "It shows.", evidence }; },
  };
}
async function run(goal: string, path: string, brain: TesterBrain, extra: { goalCard?: GoalCard; noReloadCheck?: boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), "cm-lookwords-"));
  dirs.push(d);
  return (await runTest({ goal, url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 600, noMedia: true, on: () => {}, ...extra })).result;
}
const judged = (claim: string): Check => ({ kind: "judged", claim });
const lookCard = (goal: string): GoalCard => ({ ...cardByCode(goal, "127.0.0.1"), effect: "look" });

describe("whole runs: a look goal that names a book", () => {
  const GOAL = "Make sure I can browse to the Travel book Mountain Roads and see what it costs";
  const step: PlannedStep = { title: "Open the book's page", intent: "Open the Travel category, then open Mountain Roads", check: judged("The Mountain Roads page shows what it costs") };
  const presses = [{ role: "link", name: "Travel" }, { role: "link", name: "Mountain Roads" }];
  it("passes on the judge's look (no write rule for a noun)", async () => {
    const r = await run(GOAL, "/", brainFor(step, presses, ["£12.34"]));
    assert.equal(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
  });
  it("twin: booking a slot, judged only, stays NOT SURE", async () => {
    const g = "Open the slots page and book the 3pm slot";
    const r = await run(g, "/slots", brainFor({ title: "Book the 3pm slot", intent: "Press 3pm to book the slot", check: judged("The 3pm slot is booked") }, [{ role: "button", name: "3pm" }], ['button "3pm"']));
    assert.notEqual(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
  });
});

describe("whole runs: a look card never lifts the judge-only rule for a change word in the goal", () => {
  // Goals that check a state ("is marked done") or a link's name ("a rename link"): goalAsks reads a change word,
  // the goal's floor says look. A look card plus a judge that says holds must stay short of a PASS: only a
  // measured check may pass them.
  const cases: [string, string, string][] = [
    ["Open the Notes list and check the first note is marked done", "/notes", 'text "done"'],
    ["Open the Invoices page and check each invoice offers only a rename link", "/invoices", 'link "rename"'],
  ];
  for (const [goal, path, ev] of cases) {
    const step: PlannedStep = { title: "Read the list", intent: "Read the list on the page", check: judged(goal.replace(/^Open the \w+ (?:list|page) and check /, "")) };
    it(`a look card, judged only, stays NOT SURE: ${goal}`, async () => {
      assert.equal(goalAsks(goal).changes, true);
      assert.equal(effectFloor(goal), "look");
      const r = await run(goal, path, brainFor(step, [], [ev]), { goalCard: lookCard(goal) });
      assert.notEqual(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
    });
    it(`twin: no card stays NOT SURE too: ${goal}`, async () => {
      const r = await run(goal, path, brainFor(step, [], [ev]));
      assert.notEqual(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
    });
  }
});

describe("whole runs: Add pressed with the count said as the outcome", () => {
  const TERSE = "click Add Element 3 times, 3 Delete buttons";
  const count: Check = { kind: "element_visible", role: "button", name: "Delete", count: 3 };
  const step = (does?: PlannedStep["does"]): PlannedStep => ({ title: "Add three elements", intent: "Press the Add Element button three times so that three Delete buttons show", check: count, ...(does ? { does } : {}) });
  const presses = [{ role: "button", name: "Add Element", times: 3 }];
  it("passes on the measured count", async () => {
    const r = await run(TERSE, "/add", brainFor(step(), presses, ['button "Delete"']), { noReloadCheck: true });
    assert.equal(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
  });
  it("twin: the same presses for a goal that asks them kept after a reload stay short of a PASS", async () => {
    const r = await run("click Add Element 3 times, 3 Delete buttons kept after reload", "/add", brainFor(step(), presses, ['button "Delete"']), { noReloadCheck: true });
    assert.notEqual(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
  });
  it("twin: a count that doesn't match still FAILs", async () => {
    const r = await run(TERSE, "/add", brainFor(step(), [{ role: "button", name: "Add Element", times: 2 }], ['button "Delete"']), { noReloadCheck: true });
    assert.equal(r.verdict, "fail", JSON.stringify(r.steps, null, 1));
  });
});
