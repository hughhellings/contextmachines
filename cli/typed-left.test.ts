// On TodoMVC, a step "Type "apples" … and press Enter, then type "pears" and press Enter" ended
// after "apples" alone, because its check (the Active link) held as soon as one row showed. typedLeft names
// the values the step quotes to type that weren't typed yet, so the early end waits for them and the actor
// is told once. It never passes anything.
//   node --test cli/typed-left.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { typedLeft } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const box = { role: "textbox", name: "New Todo Input", nth: 0 };
const fill = (value: string): CachedAction => ({ type: "fill", target: box, value });
const WORDS = 'Add apples and pears. Type "apples" in the New Todo Input box and press Enter, then type "pears" and press Enter.';

describe("typedLeft", () => {
  it("names each quoted value to type that wasn't typed yet", () => {
    assert.deepEqual(typedLeft(WORDS, []), ["apples", "pears"]);
    assert.deepEqual(typedLeft(WORDS, [fill("apples"), { type: "press", key: "Enter" }]), ["pears"]);
    // The step says to press Enter after each: "pears" typed with no Enter after it isn't added yet.
    assert.deepEqual(typedLeft(WORDS, [fill("Apples"), { type: "press", key: "Enter" }, { type: "type", value: "pears" }]), ["pears"]);
    assert.deepEqual(typedLeft(WORDS, [fill("Apples"), { type: "press", key: "Enter" }, { type: "type", value: "pears" }, { type: "press", key: "Enter" }]), []);
  });
  it("a list after one verb counts each value", () => {
    assert.deepEqual(typedLeft('Enter "Ada" and "Lovelace" in the name boxes', [fill("Ada")]), ["Lovelace"]);
  });
  it("a box's quoted name, a button, a link or a placeholder is never a value to type", () => {
    assert.deepEqual(typedLeft('Type "Leg day 7" into the "Name" box and click "Save"', [fill("Leg day 7")]), []);
    assert.deepEqual(typedLeft('Type into the "Search" field', []), []);
    assert.deepEqual(typedLeft('Fill in "{email}" and press "Continue" button', []), []);
    assert.deepEqual(typedLeft('Click the "Active" filter link', []), []);
    assert.deepEqual(typedLeft('Open "Settings", then check "Dark mode"', []), []);
  });
});

// A todo list that adds a row on Enter and shows its "Active" filter link once a row is there (no server).
const TODOS = `<!doctype html><html lang="en"><head><title>todos</title></head><body><main>
<h1>todos</h1><label for="n">New Todo Input</label> <input id="n"><ul id="list"></ul><footer id="f" hidden><a href="#/active">Active</a></footer>
<script>
document.getElementById('n').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const v = e.target.value.trim(); if (!v) return;
  const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li);
  e.target.value = ''; document.getElementById('f').hidden = false;
});
</script></main></body></html>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(TODOS);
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

const ADD2: PlannedStep = { title: "Add apples and pears", intent: WORDS.replace(/^Add apples and pears\. /, ""), check: { kind: "element_visible", role: "link", name: "Active" } };
const LOOK: PlannedStep = { title: "Look at the list", intent: "Look at the todo list.", check: { kind: "text_visible", text: "pears" } };
const addBoth = (): Array<(i: DecideInput) => Action> => [
  (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New Todo Input"), value: "apples" }),
  () => ({ type: "press", key: "Enter" }),
  (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New Todo Input"), value: "pears" }),
  () => ({ type: "press", key: "Enter" }),
];
async function go(steps: PlannedStep[], moves: Array<(i: DecideInput) => Action>) {
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i);
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-typed-left-"));
  dirs.push(d);
  return runTest({ goal: "Add todos apples and pears", url: `${origin}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });
}
const dump = (r: { result: unknown }) => JSON.stringify(r.result, null, 1).slice(0, 3000);

describe("a step that quotes two values to type, run", () => {
  it("its check holding after the first value doesn't end it: the second is typed too; on the way, it goes on weak", async () => {
    const moves = addBoth();
    const r = await go([ADD2, LOOK], moves);
    const labels = r.result.steps.flatMap((s) => s.actions.map((a) => a.label)).join("\n");
    assert.match(labels, /pears/, dump(r));
    assert.equal(moves.length, 0, "every move was asked for");
    assert.equal(r.result.steps[0]!.verdict, "passed", dump(r));
    assert.match(r.result.steps[0]!.weak ?? "", /came to hold after an earlier save in this step/, dump(r));
  });

  it("TRAP the same step as the last one: its check held before the last save, so NOT SURE, never a pass", async () => {
    const r = await go([ADD2], addBoth());
    assert.equal(r.result.steps[0]!.verdict, "not_sure", dump(r));
    assert.notEqual(r.result.verdict, "pass", dump(r));
  });
});
