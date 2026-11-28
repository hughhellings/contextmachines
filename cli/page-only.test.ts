// A page that keeps nothing anywhere (a demo, a prototype, state only in memory): it sends no write,
// fetches from no server, keeps no socket and stores nothing in the browser. A fresh load can't ever show
// the change kept. The proof says why and that the reopen check can be turned off for such a site; a
// change measured on the page itself after the press passes, labelled as seen in this session only
// (page-only-seen.test.ts). pageOnlyProof alone never passes anything.
// TRAPS: a page that loads its list from a server and adds a row on screen only; a page that writes the
// browser's storage; a judge's pass where the name was already on screen before the last press.
//   node --test cli/page-only.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { DEV_TOOLING, lastDoing, notPageOnly, pageOnlyProof, type PageOnlyFacts, type WriteProof } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const quiet: PageOnlyFacts = { writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid: 'created "atlas"', files: [] };
const failed: WriteProof = { status: "failed", kind: "persists", why: "a fresh load shows it nowhere" };
const plan = { kind: "persists" as const, values: ["Atlas"], since: 0, press: 1, from: "typed" as const };
const acts = [{ seq: 0, type: "fill", role: "textbox", name: "Name", value: "Atlas" }, { seq: 1, type: "click", role: "button", name: "Create" }];

describe("pageOnlyProof (pure)", () => {
  it("a page that keeps nothing: still failed (never a pass by itself), page only, the value shown now, and what to do", () => {
    const p = pageOnlyProof(failed, { plan, facts: quiet, readings: [{ seq: 0, url: "u", text: "", said: "" }, { seq: 1, url: "u", text: "", said: "" }], acts });
    assert.equal(p.status, "failed");
    assert.deepEqual(p.pageOnly, { shown: ["Atlas"] });
    assert.match(p.why, /keep the change only on screen.*turn the reopen check off/);
  });
  it("TRAP the value already showed right before the last action: page only, but nothing shown", () => {
    const p = pageOnlyProof(failed, { plan, facts: quiet, readings: [{ seq: 1, url: "u", text: "", said: 'creating "atlas"' }], acts });
    assert.deepEqual(p.pageOnly, {});
  });
  it("TRAP any sign the page may keep it elsewhere: the proof stands as it was", () => {
    for (const f of [{ writes: 1 }, { navs: 1 }, { talks: ["http://x/api/list"] }, { talksFull: true }, { sockets: ["ws://x/live"] }, { storageChanged: true }]) {
      const facts = { ...quiet, ...f };
      assert.ok(notPageOnly(facts), JSON.stringify(f));
      assert.equal(pageOnlyProof(failed, { plan, facts, readings: [], acts }), failed);
    }
  });
  it("the same press made twice: the 'before' is the page right before the first of them", () => {
    const twice = [...acts, { seq: 2, type: "click", role: "button", name: "Create" }, { seq: 3, type: "wait", value: "1" }];
    assert.equal(lastDoing(twice), 1);
    const readings = [{ seq: 1, url: "u", text: "", said: "" }, { seq: 2, url: "u", text: "", said: 'created "atlas"' }];
    assert.deepEqual(pageOnlyProof(failed, { plan, facts: quiet, readings, acts: twice }).pageOnly, { shown: ["Atlas"] });
    assert.equal(lastDoing([...acts, { seq: 2, type: "click", role: "button", name: "Next" }]), 2, "a different press is the last one");
  });
  it("a held proof is never touched", () => {
    const held: WriteProof = { status: "held", kind: "persists", strength: "strong", why: "kept" };
    assert.equal(pageOnlyProof(held, { plan, facts: quiet, readings: [], acts }), held);
  });
  it("dev servers' hot reload is not the app's traffic; an app's own socket or API is", () => {
    for (const u of ["ws://localhost:3000/_next/hmr?id=1", "ws://localhost:3000/_next/webpack-hmr", "http://localhost:5173/@vite/client", "http://localhost:8080/sockjs-node/info", "http://l/main.abc.hot-update.json"]) assert.ok(DEV_TOOLING.test(u), u);
    for (const u of ["wss://app.example.com/live/websocket", "http://localhost:3000/api/addresses", "http://localhost:3000/graphql", "http://x/api/hmrc-returns"]) assert.ok(!DEV_TOOLING.test(u), u);
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];

/** How each page adds the row: all on screen only; "api" loads its list from the server first, "stored" writes the browser's storage. */
const list = (mode: string) => `<!doctype html><html><head><title>Addresses</title></head><body><main>
<h1>Saved addresses</h1><p role="status" id="toast"></p><ul id="list">${mode === "api" ? "" : "<li>Home 12 Rosewood Lane</li>"}</ul>
<input placeholder="Label" id="label"> <button id="add">Add address</button>
<script>
const ul = document.getElementById('list');
${mode === "api" ? "fetch('/api/list').then((r) => r.json()).then((rows) => { for (const t of rows) { const li = document.createElement('li'); li.textContent = t; ul.append(li); } });" : ""}
document.getElementById('add').addEventListener('click', () => {
  const v = document.getElementById('label').value.trim(); if (!v) return;
  const li = document.createElement('li'); li.textContent = v; ul.append(li);
  ${mode === "stored" ? "localStorage.setItem('n', String(ul.children.length));" : ""}
  document.getElementById('toast').textContent = 'Address saved';
  document.getElementById('label').value = '';
});
</script></main></body></html>`;

/** A wizard whose confirmation shows only in a status region; "echo" shows the name there before Create, and Create does nothing. */
const wizard = (mode: string) => `<!doctype html><html><head><title>Wizard</title></head><body><main>
<h1>Workspace wizard</h1><label for="n">Workspace name</label> <input id="n"> <button id="next">Next</button>
<button id="create">Create workspace</button><output role="status" aria-label="Summary" id="out"></output>
<script>
const out = document.getElementById('out');
document.getElementById('next').addEventListener('click', () => { ${mode === "echo" ? "out.textContent = 'Creating \"' + document.getElementById('n').value + '\"';" : ""} });
document.getElementById('create').addEventListener('click', () => { ${mode === "echo" ? "" : "out.textContent = 'Created \"' + document.getElementById('n').value + '\" on the Pro plan';"} });
</script></main></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/api/list") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('["Home 12 Rosewood Lane"]');
    }
    const [, kind, mode = ""] = u.pathname.split("/");
    res.writeHead(200, { "content-type": "text/html" });
    res.end(kind === "wizard" ? wizard(mode) : list(mode));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${reEsc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
type Move = (i: DecideInput) => Action;
const done: Move = () => ({ type: "done" }) as Action;

async function go(path: string, goal: string, steps: PlannedStep[], moves: Move[], judge?: JudgeAnswer) {
  const left = [...moves];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      return (left.shift() ?? done)(i);
    },
    ...(judge ? { judge: async () => judge } : {}),
  };
  const d = mkdtempSync(join(tmpdir(), "cm-page-only-"));
  dirs.push(d);
  return runTest({ goal, url: `${origin}/${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
}
const dump = (r: { result: unknown }) => JSON.stringify(r.result, null, 1).slice(0, 4000);

const ADD: PlannedStep = { title: "Add the Cabin 7 address", intent: 'Type "Cabin 7" into Label and press Add address.', check: { kind: "text_visible", text: "Cabin 7" } };
const addMoves: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Label"), value: "Cabin 7" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add address") }), done];
const holds: JudgeAnswer = { verdict: "holds", reasoning: "The summary says it was created", evidence: ["Created"] };
const WIZ: PlannedStep = { title: "Create the workspace", intent: 'Type "Atlas" as the name, press Next, then Create workspace.', check: { kind: "judged", claim: 'The page confirms the workspace "Atlas" was created' } };
const wizMoves: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Workspace name"), value: "Atlas" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Next") }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Create workspace") }), done];

describe("a page that keeps nothing anywhere, run", () => {
  // Wave 2 (reload-note.ts): a typed value echoed on screen, with nothing sent and gone after a fresh load, is not a save.
  it("TRAP a typed row added on screen only, nothing sent, fetched or stored (an echo): NOT SURE, said so", async () => {
    const r = await go("list/mem", 'add a new address labelled "Cabin 7"', [ADD], addMoves);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.equal(r.result.proof?.status, "failed", "the reload still didn't find it");
    assert.ok(r.result.proof?.pageOnly, dump(r));
    assert.equal(r.result.proof?.pageOnly?.seen, undefined, dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", /echoed on screen is not a save/);
  });

  it("TRAP the page loads its list from a server, the new row is on screen only: NOT SURE, not page only", async () => {
    const r = await go("list/api", 'add a new address labelled "Cabin 7"', [ADD], addMoves);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.equal(r.result.proof?.pageOnly, undefined);
  });

  it("TRAP the page writes the browser's storage: not page only, NOT SURE", async () => {
    const r = await go("list/stored", 'add a new address labelled "Cabin 7"', [ADD], addMoves);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.equal(r.result.proof?.pageOnly, undefined);
  });

  it("a wizard's judged step on a page that keeps nothing: passes only on the site's own new confirmation, said as not reopened", async () => {
    const r = await go("wizard/ok", 'create a workspace named "Atlas" by walking through the wizard', [WIZ], wizMoves, holds);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(JSON.stringify(r.result.steps[0]), /not reopened/, dump(r));
  });
});
