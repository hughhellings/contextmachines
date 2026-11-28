// TodoMVC: a step that adds several values ended before all were added. One run quoted
// them with single quotes ('milk' … 'eggs' … 'bread'), which typedLeft didn't read, so its check ("items
// left") ended it after two. Another filled "apples" then "pears" into the same box with no Enter between (the
// second replaced the first). typedLeft now reads single quotes and bracketed lists, and in a step that
// adds each value counts one only once it was committed (Enter or a click after it); a fill that would
// replace a value never added is said back once (uncommittedIn). Never passes anything.
//   node --test cli/added-each.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { committedValues, typedLeft, uncommittedIn } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const box = { role: "textbox", name: "What to do", nth: 0 };
const other = { role: "textbox", name: "Last name", nth: 0 };
const fill = (value: string, target = box): CachedAction => ({ type: "fill", target, value });
const enter: CachedAction = { type: "press", key: "Enter" };
const SINGLE = "In the 'What to do' box, type 'milk' and press Enter, then 'eggs' and press Enter, then 'bread' and press Enter.";
const DOUBLE = 'Type "apples" in the What to do box and press Enter, then type "pears" and press Enter.';

describe("typedLeft, values added one at a time", () => {
  it("reads single-quoted values chained by 'and press Enter, then', never the box's quoted name", () => {
    assert.deepEqual(typedLeft(`Add three todos. ${SINGLE}`, []), ["milk", "eggs", "bread"]);
    assert.deepEqual(typedLeft(`Add three todos. ${SINGLE}`, [fill("milk"), enter, fill("eggs"), enter]), ["bread"]);
    assert.deepEqual(typedLeft(`Add three todos. ${SINGLE}`, [fill("milk"), enter, fill("eggs"), enter, fill("bread"), enter]), []);
  });
  it("a value typed but not committed (no Enter after it) is still left", () => {
    assert.deepEqual(typedLeft(SINGLE, [fill("milk"), enter, fill("eggs"), enter, fill("bread")]), ["bread"]);
  });
  it("a value replaced by a second fill of the same box before Enter was never added", () => {
    assert.deepEqual(typedLeft(DOUBLE, [fill("apples"), fill("pears"), enter]), ["apples"]);
    assert.deepEqual(typedLeft(DOUBLE, [fill("apples"), enter, fill("pears"), enter]), []);
  });
  it("an add control's click commits too, and fields of one form are kept until its save", () => {
    const w = 'Add a contact: type "Ada" in First name, type "Lovelace" in Last name, then click Save';
    assert.deepEqual(typedLeft(w, [fill("Ada"), fill("Lovelace", other)]), ["Ada", "Lovelace"]);
    assert.deepEqual(typedLeft(w, [fill("Ada"), fill("Lovelace", other), { type: "click", target: { role: "button", name: "Save", nth: 0 } }]), []);
  });
  it("a step that adds nothing counts typing alone, as before", () => {
    assert.deepEqual(typedLeft('Enter "Ada" and "Lovelace" in the name boxes', [fill("Ada"), fill("Lovelace", other)]), []);
    assert.deepEqual(committedValues([fill("a")], false), ["a"]);
  });
  it("a bracketed list after an add verb names each value", () => {
    assert.deepEqual(typedLeft("Add three todos (milk, eggs, bread)", []), ["milk", "eggs", "bread"]);
    assert.deepEqual(typedLeft("Add three todos (milk, eggs and bread)", [fill("milk"), enter, fill("eggs"), enter]), ["bread"]);
  });
  it("an apostrophe is never a quote", () => {
    assert.deepEqual(typedLeft("Open the user's page and check it's there", []), []);
    assert.deepEqual(typedLeft("Click the 'Active' filter link", []), []);
    assert.deepEqual(typedLeft("type 'a' and click 'Save'", [fill("a"), { type: "click", target: { role: "button", name: "Save", nth: 0 } }]), []);
  });
});

describe("uncommittedIn", () => {
  it("names the value a new fill of the same box would replace, in a step that adds each", () => {
    assert.equal(uncommittedIn(DOUBLE, [fill("apples")], fill("pears")), "apples");
  });
  it("nothing after Enter or a click, in another box, for the same value, or in a step that adds nothing", () => {
    assert.equal(uncommittedIn(DOUBLE, [fill("apples"), enter], fill("pears")), undefined);
    assert.equal(uncommittedIn(DOUBLE, [fill("apples"), { type: "click", target: { role: "button", name: "Add", nth: 0 } }], fill("pears")), undefined);
    assert.equal(uncommittedIn(DOUBLE, [fill("apples")], fill("pears", other)), undefined);
    assert.equal(uncommittedIn(DOUBLE, [fill("apples")], fill("Apples")), undefined);
    assert.equal(uncommittedIn('Type "x" in the search box', [fill("x")], fill("y")), undefined);
  });
});

// A todo list: Enter adds a row and empties the box; a footer counts the rows. DEAD: Enter does nothing.
const page = (live: boolean) => `<!doctype html><html lang="en"><head><title>todos</title></head><body><main>
<h1>todos</h1><label for="n">What to do</label> <input id="n"><ul id="list"></ul><footer id="f" hidden><span id="c"></span></footer>
<script>
document.getElementById('n').addEventListener('keydown', (e) => {
  if (${live ? "false" : "true"} || e.key !== 'Enter') return;
  const v = e.target.value.trim(); if (!v) return;
  const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li);
  e.target.value = ''; const n = document.getElementById('list').children.length;
  document.getElementById('c').textContent = n + (n === 1 ? ' item left' : ' items left'); document.getElementById('f').hidden = false;
});
</script></main></body></html>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(!req.url?.startsWith("/dead")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
const put = (value: string) => (i: DecideInput): Action => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "What to do"), value });
const press = (): Action => ({ type: "press", key: "Enter" });

async function go(path: string, steps: PlannedStep[], moves: Array<(i: DecideInput) => Action>, problems: string[] = []) {
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      if (i.problem) problems.push(i.problem);
      return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i);
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-added-each-"));
  dirs.push(d);
  return runTest({ goal: "Add todos and check the count", url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });
}
const dump = (r: { result: unknown }) => JSON.stringify(r.result, null, 1).slice(0, 3000);
const ADD3: PlannedStep = { title: "Add three todos", intent: SINGLE, check: { kind: "text_visible", text: "items left" } };
const COUNT3: PlannedStep = { title: "Look at the count", intent: "Look at the footer count.", check: { kind: "text_visible", text: "3 items left" } };

describe("a step that adds three values, run", () => {
  it("its check holding after two doesn't end it: the third is added too, and the count says 3", async () => {
    const moves = [put("milk"), press, put("eggs"), press, put("bread"), press];
    const r = await go("/", [ADD3, COUNT3], moves);
    assert.equal(moves.length, 0, `every move was asked for: ${dump(r)}`);
    const labels = r.result.steps.flatMap((s) => s.actions.map((a) => a.label)).join("\n");
    assert.match(labels, /bread/, dump(r));
    assert.equal(r.result.steps[1]!.verdict, "passed", dump(r));
  });

  it("a second fill into the box before Enter is said back once; then each is added", async () => {
    const problems: string[] = [];
    const ADD2: PlannedStep = { title: "Add apples and pears", intent: DOUBLE, check: { kind: "text_visible", text: "pears" } };
    const COUNT2: PlannedStep = { title: "Look at the count", intent: "Look at the footer count.", check: { kind: "text_visible", text: "2 items left" } };
    const moves = [put("apples"), put("pears"), press, put("pears"), press];
    const r = await go("/", [ADD2, COUNT2], moves, problems);
    assert.ok(problems.some((p) => /still holds "apples"/.test(p)), problems.join("\n"));
    assert.equal(r.result.steps[1]!.verdict, "passed", dump(r));
  });

  it("TRAP a page where Enter adds nothing: the words still in the box never make its check hold, never a pass", async () => {
    const ADD1: PlannedStep = { title: "Add milk", intent: "Type 'milk' in the What to do box and press Enter.", check: { kind: "text_visible", text: "milk" } };
    const r = await go("/dead", [ADD1], [put("milk"), press]);
    assert.notEqual(r.result.steps[0]!.verdict, "passed", dump(r));
    assert.notEqual(r.result.verdict, "pass", dump(r));
  });
});
