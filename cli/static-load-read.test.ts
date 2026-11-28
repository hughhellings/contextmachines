// A page-load read of a static file (a docs sidebar filled from /learn.json, the TodoMVC shape) is not the
// page talking to a server: on a page that otherwise keeps nothing anywhere, a list add whose new items are
// rows of a list that held no rows before the first action passes, labelled PAGE_ONLY_SEEN. The exemption is
// narrow: it needs Last-Modified, no private or no-store cache, no query, a data file ending, a GET before the
// first action never asked again, and a list with no seeded rows; and it counts only toward the page-only
// list add (never sentNothing, browser-kept, a wizard's done line, a "saved X" line, or the no-reload rule).
// TRAPs (each NOT SURE): a seeded static list with no save, a dynamic api list, a private cache, no
// Last-Modified, the file read again on the press, a POST the server ignores, a localStorage write, an echo
// in a status line only, a "Saved" line, and a judge that only quoted the typed words. The sidebar's fixed footnote
// ("…no longer work…", there before the first move) doesn't stop the add; with it, the echo and seeded twins stay NOT SURE.
//   node --test cli/static-load-read.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { listRowAdded, notPageOnly, PAGE_ONLY_SEEN, pageOnlyProof, pageOnlySavedLine, pageOnlySeen, sentNothing, staticLoadRead, wizardDoneSeen, type LoadRead, type PageOnlyFacts, type ProofAct, type ProofPlan, type Reading, type WriteProof } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { echoOnly, noReloadBlock } from "../packages/scanner/src/tester/reload-note.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

// ---------------------------------------------------------------------------------------------
// staticLoadRead (pure)

const LEARN = "http://site.test/learn.json";
const read = (o: Partial<LoadRead> = {}): LoadRead => ({ url: LEARN, method: "GET", type: "xhr", status: 200, lastModified: "Wed, 01 Jan 2025 00:00:00 GMT", cacheControl: "public, max-age=600", ...o });
const early = [{ type: "xmlhttprequest", start: 50, end: 60 }];
const isStatic = (url: string, reads: LoadRead[], entries: { type: string; start: number; end?: number }[] = early, firstAt: number | null = 1000) => staticLoadRead(url, { reads, entries, firstAt: firstAt ?? undefined });

describe("staticLoadRead (pure)", () => {
  it("a GET of /learn.json by XHR as the page loaded, 200, Last-Modified, public cache, never asked again: static", () => {
    assert.equal(isStatic(LEARN, [read()]), true);
    assert.equal(isStatic(LEARN, [read({ status: 304, type: "fetch" })], [{ type: "fetch", start: 10, end: 20 }]), true, "a 304 by fetch");
    assert.equal(isStatic(LEARN, [read({ cacheControl: undefined })]), true, "no Cache-Control at all");
  });
  it("TRAP an address with no file ending (/api/list): not static", () => {
    assert.equal(isStatic("http://site.test/api/list", [read({ url: "http://site.test/api/list" })]), false);
  });
  it("TRAP a script or page ending, not a data file: not static", () => {
    for (const u of ["http://site.test/app.js", "http://site.test/list.php", "http://site.test/list"]) assert.equal(isStatic(u, [read({ url: u })]), false, u);
  });
  it("TRAP no Last-Modified: not static", () => {
    assert.equal(isStatic(LEARN, [read({ lastModified: undefined })]), false);
    assert.equal(isStatic(LEARN, [read({ lastModified: " " })]), false);
  });
  it("TRAP Cache-Control private, or no-store: not static", () => {
    assert.equal(isStatic(LEARN, [read({ cacheControl: "private, max-age=0" })]), false);
    assert.equal(isStatic(LEARN, [read({ cacheControl: "no-store" })]), false);
  });
  it("TRAP a query (/data.json?user=1): not static", () => {
    const u = "http://site.test/data.json?user=1";
    assert.equal(isStatic(u, [read({ url: u })]), false);
  });
  it("TRAP a POST, a failed answer, or one answer of two that doesn't qualify: not static", () => {
    assert.equal(isStatic(LEARN, [read({ method: "POST" })]), false);
    assert.equal(isStatic(LEARN, [read({ status: 500 })]), false);
    assert.equal(isStatic(LEARN, [read({ status: 404 })]), false);
    assert.equal(isStatic(LEARN, [read(), read({ cacheControl: "private" })], [...early, { type: "xmlhttprequest", start: 60, end: 70 }]), false);
  });
  it("TRAP asked again after the first action, or first asked after it: not static", () => {
    assert.equal(isStatic(LEARN, [read(), read()], [...early, { type: "xmlhttprequest", start: 2000, end: 2010 }]), false);
    assert.equal(isStatic(LEARN, [read()], [{ type: "xmlhttprequest", start: 2000, end: 2010 }]), false);
  });
  it("TRAP asked before the first action but answered after it (a slow file that drew its rows after the stamp): not static", () => {
    assert.equal(isStatic(LEARN, [read()], [{ type: "xmlhttprequest", start: 50, end: 1500 }]), false);
    assert.equal(isStatic(LEARN, [read()], [{ type: "fetch", start: 50, end: 1000 }]), false, "answered at the very moment of the first action");
    assert.equal(isStatic(LEARN, [read()], [{ type: "fetch", start: 50, end: 0 }]), false, "no answer time");
    assert.equal(isStatic(LEARN, [read()], [{ type: "fetch", start: 50 }]), false, "answer time missing");
  });
  it("TRAP no stamp of the first action, no answer recorded, fewer answers than entries, or a beacon: not static", () => {
    assert.equal(isStatic(LEARN, [read()], early, null), false);
    assert.equal(isStatic(LEARN, [], early), false);
    assert.equal(isStatic(LEARN, [read()], [...early, { type: "xmlhttprequest", start: 70, end: 80 }]), false);
    assert.equal(isStatic(LEARN, [read()], [{ type: "beacon", start: 10, end: 20 }]), false);
    assert.equal(isStatic(LEARN, [read()], []), false);
  });
});

// ---------------------------------------------------------------------------------------------
// Where the exemption counts (pure): only the page-only list add

const acts: ProofAct[] = [
  { seq: 0, type: "fill", role: "textbox", name: "New todo", value: "apples" },
  { seq: 1, type: "press", key: "Enter" },
  { seq: 2, type: "fill", role: "textbox", name: "New todo", value: "pears" },
  { seq: 3, type: "press", key: "Enter" },
  { seq: 4, type: "click", role: "checkbox", name: "apples" },
  { seq: 5, type: "click", role: "link", name: "Active" },
];
const plan: ProofPlan = { kind: "persists", values: ["pears"], since: 2, press: 3, from: "typed" };
const box = (seq: number) => (seq === 1 ? "New todo\u0001apples" : seq === 3 ? "New todo\u0001pears" : "");
const readings: Reading[] = [0, 1, 2].map((seq) => ({ seq, url: "http://localhost/", text: "todos", said: seq < 2 ? "todos quick start" : "todos apples 1 items left quick start", fields: box(seq) })).concat([3, 4, 5].map((seq) => ({ seq, url: "http://localhost/", text: "todos apples pears", said: "todos apples pears 2 items left quick start", fields: box(seq) })));
const facts = (o: Partial<PageOnlyFacts> = {}): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [LEARN], staticReads: [LEARN], sockets: [], storageChanged: false, endSaid: "todos pears 1 items left all active quick start", files: [], lines: ["todos", "pears", "1 items left all active", "quick start"], rows: ["pears ×", "quick start"], freshRows: ["pears ×"], ...o });
const failed: WriteProof = { status: "failed", kind: "persists", why: "shown, not kept", freshBox: true };

describe("the static-read exemption counts only toward the page-only list add (pure)", () => {
  it("notPageOnly: a static read blocks by default, and only staticOk excuses it", () => {
    assert.equal(notPageOnly(facts()), "the page fetches from a server");
    assert.equal(notPageOnly(facts(), { staticOk: true }), undefined);
    assert.equal(notPageOnly(facts({ talks: [LEARN, "http://site.test/api/list"] }), { staticOk: true }), "the page fetches from a server", "another fetch still blocks");
    assert.equal(notPageOnly(facts({ storageChanged: true }), { staticOk: true }), "the browser keeps something new since the first action");
    assert.equal(notPageOnly(facts({ talksFull: true }), { staticOk: true }), "what the page fetched can't all be told");
  });
  it("pageOnlyProof marks pageOnlyStatic (never pageOnly); pageOnlySeen measures the new row", () => {
    const p = pageOnlyProof(failed, { plan, facts: facts(), readings, acts });
    assert.equal(p.pageOnly, undefined);
    assert.equal(p.pageOnlyStatic, true);
    assert.match(p.why, /reads of static files/);
    assert.match(pageOnlySeen(p, { plan, facts: facts(), readings, acts }) ?? "", /"pears" shows as a new row/);
    assert.equal(echoOnly({ proof: p, facts: facts(), plan, acts }), undefined, "a row, not an echo");
    assert.equal(pageOnlyProof(failed, { plan, facts: facts({ staticReads: undefined }), readings, acts }).pageOnlyStatic, undefined, "no static read: nothing marked");
  });
  it("TRAP a seeded list (the new row isn't in a list that was empty before the first action): no page-only add, an echo", () => {
    const p = pageOnlyProof(failed, { plan, facts: facts({ freshRows: undefined }), readings, acts });
    assert.equal(listRowAdded({ proof: p, plan, facts: facts({ freshRows: undefined }), readings, acts }), undefined);
    assert.equal(pageOnlySeen(p, { plan, facts: facts({ freshRows: undefined }), readings, acts }), undefined);
    assert.deepEqual(echoOnly({ proof: p, facts: facts({ freshRows: undefined }), plan, acts }), ["pears"]);
    assert.equal(listRowAdded({ proof: p, plan, facts: facts({ freshRows: ["milk"] }), readings, acts }), undefined, "another row fresh, not the value's");
  });
  it("TRAP on a static-read page, a value newly shown but not as a new row, a pick's change line, or a delete: never seen", () => {
    const p: WriteProof = { ...failed, pageOnlyStatic: true };
    const status = facts({ rows: ["quick start"], freshRows: undefined, lines: ["todos", "you added pears", "quick start"], endSaid: "todos you added pears pears quick start" });
    assert.equal(pageOnlySeen(p, { plan, facts: status, readings, acts }), undefined);
    // The same facts on a page that fetched nothing pass by the value newly shown: the guard is the static path's alone.
    assert.ok(pageOnlySeen({ ...failed, pageOnly: {} }, { plan, facts: { ...status, talks: [], staticReads: undefined }, readings, acts }));
    const gone: ProofPlan = { kind: "gone", values: ["milk"], since: 1, press: 1 };
    const del: ProofAct[] = [{ seq: 0, type: "click", role: "button", name: "Open" }, { seq: 1, type: "click", role: "button", name: "Delete milk" }];
    const delR = [{ seq: 0, url: "u", text: "milk", said: "milk bread" }, { seq: 1, url: "u", text: "milk", said: "milk bread" }];
    const delF = facts({ endSaid: "bread", lines: ["bread"], rows: ["bread"], freshRows: undefined });
    assert.equal(pageOnlySeen({ ...p, kind: "gone" }, { plan: gone, facts: delF, readings: delR, acts: del }), undefined);
    assert.ok(pageOnlySeen({ ...failed, kind: "gone", pageOnly: {} }, { plan: gone, facts: { ...delF, talks: [], staticReads: undefined }, readings: delR, acts: del }), "the delete passes on a page that fetched nothing");
  });
  it("a not-done line that was on the page before the first action (a sidebar's fixed note) doesn't stop the list add; one the actions brought does", () => {
    const note = "if you find any of the links above no longer work, please let us know.";
    const p = pageOnlyProof(failed, { plan, facts: facts(), readings, acts });
    const fixed = facts({ lines: [...facts().lines!, note], newLines: ["pears", "1 items left all active"] });
    assert.deepEqual(listRowAdded({ proof: p, plan, facts: fixed, readings, acts }), ["pears"]);
    assert.equal(echoOnly({ proof: p, facts: fixed, plan, acts }), undefined, "a row, not an echo");
    assert.match(pageOnlySeen(p, { plan, facts: fixed, readings, acts }) ?? "", /"pears" shows as a new row/);
    // Twins: brought by the actions (in newLines), or no stamp to tell (no newLines): it still stops the add.
    assert.equal(listRowAdded({ proof: p, plan, facts: facts({ lines: [...facts().lines!, note], newLines: ["pears", note] }), readings, acts }), undefined);
    assert.equal(listRowAdded({ proof: p, plan, facts: facts({ lines: [...facts().lines!, note] }), readings, acts }), undefined);
    assert.deepEqual(echoOnly({ proof: p, facts: facts({ lines: [...facts().lines!, note] }), plan, acts }), ["pears"]);
    // A save claim blocks even among the page's fixed words.
    assert.equal(listRowAdded({ proof: p, plan, facts: facts({ lines: [...facts().lines!, "all changes saved"], newLines: ["pears"] }), readings, acts }), undefined);
    // A seeded list stays no page-only add.
    assert.equal(listRowAdded({ proof: p, plan, facts: { ...fixed, freshRows: undefined }, readings, acts }), undefined);
  });
  it("TRAP a wizard's done line, a 'saved X' line, sentNothing (browser-kept, quiet records) and the no-reload rule never take the exemption", () => {
    const p: WriteProof = { ...failed, pageOnlyStatic: true };
    const wizPlan: ProofPlan = { kind: "persists", values: ["Atlas"], since: 0, press: 2, from: "typed" };
    const wizActs: ProofAct[] = [{ seq: 0, type: "fill", role: "textbox", name: "Workspace name", value: "Atlas" }, { seq: 1, type: "click", role: "button", name: "Next" }, { seq: 2, type: "click", role: "button", name: "Create workspace" }];
    const wizR: Reading[] = [{ seq: 0, url: "u", text: "", said: "name" }, { seq: 1, url: "u", text: "", said: "name" }, { seq: 2, url: "u", text: "", said: "review name atlas" }];
    const wizF = facts({ endSaid: "workspace created saved workspace atlas", lines: ["workspace created", "saved workspace atlas"], rows: [], freshRows: undefined });
    assert.equal(wizardDoneSeen(p, { plan: wizPlan, facts: wizF, readings: wizR, acts: wizActs }), undefined);
    assert.equal(wizardDoneSeen({ ...p, pageOnly: {} }, { plan: wizPlan, facts: wizF, readings: wizR, acts: wizActs }), undefined, "strict even with pageOnly set");
    assert.equal(pageOnlySavedLine({ ...p, pageOnly: {} }, { plan: wizPlan, facts: wizF, readings: wizR, acts: wizActs }), undefined);
    // Twins on a page that fetched nothing: both rules do pass there, so the strict read is what stops them.
    const quietWiz = { ...wizF, talks: [], staticReads: undefined };
    assert.ok(wizardDoneSeen({ ...failed, pageOnly: {} }, { plan: wizPlan, facts: quietWiz, readings: wizR, acts: wizActs }));
    assert.ok(pageOnlySavedLine({ ...failed, pageOnly: {} }, { plan: wizPlan, facts: quietWiz, readings: wizR, acts: wizActs }));
    assert.equal(sentNothing(facts()), false, "browser-kept and the quiet-record rule still see a fetch");
    assert.equal(sentNothing(facts({ talks: [], staticReads: undefined })), true);
    assert.equal(noReloadBlock({ goal: "open the Active filter and check only pears is listed", facts: facts(), acts: [] }), "the page fetches from a server");
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages: a todo list kept in memory, with a sidebar filled from /learn.json as it loads.

type Mode = "notice" | "notice-echo" | "notice-seeded" | "seeded-slow" | "good" | "private" | "no-lm" | "again" | "post" | "stored" | "echo" | "saved" | "api" | "seeded" | "seeded-new-list";
const SIDEBAR = JSON.stringify({ links: ["Quick Start", "API Reference", "Philosophy"] });
// The TodoMVC sidebar's own footnote: fixed words with "if" and "no longer" in them, shown before the run does anything.
const NOTICE = "If you have other helpful links to share, or find any of the links above no longer work, please let us know.";
const SIDEBAR_NOTICE = JSON.stringify({ links: ["Quick Start", "API Reference", "Philosophy"], note: NOTICE });
const noticed = (m: Mode) => m.startsWith("notice");
const TODOS_JSON = JSON.stringify(["milk"]);
function todoPage(mode: Mode): string {
  const echo = mode === "echo" || mode === "notice-echo";
  const draw = echo
    ? "const draw = () => {};"
    : `const draw = () => { const active = location.hash === '#/active'; let ul = document.getElementById('list');
  ${mode === "seeded-new-list" ? "const fresh = document.createElement('ul'); fresh.id = 'list'; ul.replaceWith(fresh); ul = fresh;" : "ul.innerHTML = '';"}
  for (const it of items) { if (active && it.done) continue; const li = document.createElement('li'); const c = document.createElement('input'); c.type = 'checkbox'; c.checked = it.done; c.setAttribute('aria-label', it.text); c.onchange = () => { it.done = c.checked; draw(); }; const l = document.createElement('label'); l.textContent = it.text; li.append(c, l); ul.append(li); }
  document.getElementById('left').textContent = items.filter((i) => !i.done).length + ' items left'; };`;
  const onAdd = [
    mode === "again" ? "fetch('learn.json');" : "",
    mode === "post" ? "fetch('api/todos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) });" : "",
    mode === "stored" ? "localStorage.setItem('todos', JSON.stringify(items));" : "",
    echo ? "document.getElementById('s').textContent = 'You typed ' + v;" : "",
    mode === "saved" ? "document.getElementById('note').textContent = 'Saved';" : "",
  ].join(" ");
  const load = mode === "api" ? "fetch('api/list').then((r) => r.json()).then((xs) => { for (const t of xs) items.push({ text: t, done: false }); draw(); });"
    : mode === "seeded" || mode === "seeded-new-list" || mode === "seeded-slow" || mode === "notice-seeded" ? "fetch('todos.json').then((r) => r.json()).then((xs) => { for (const t of xs) items.push({ text: t, done: true }); draw(); });" : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Todos</title></head><body>
<aside id="learn"><h2>Learn</h2><ul id="links"></ul><p id="foot"></p></aside>
<section><h1>todos</h1><label>New todo <input id="n"></label><p role="status" id="s"></p><p id="note"></p><div><ul id="list"></ul></div><footer><span id="left"></span> <a href="#/">All</a> <a href="#/active">Active</a></footer></section>
<script>const items = [];
${draw}
${load}
const x = new XMLHttpRequest(); x.open('GET', 'learn.json'); x.onload = () => { for (const t of JSON.parse(x.responseText).links) { const li = document.createElement('li'); const a = document.createElement('a'); a.href = '#'; a.textContent = t; li.append(a); document.getElementById('links').append(li); } const n = JSON.parse(x.responseText).note; if (n) document.getElementById('foot').textContent = n; }; x.send();
document.getElementById('n').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { const v = e.target.value.trim(); items.push({ text: v, done: false }); e.target.value = ''; ${onAdd} draw(); } };
addEventListener('hashchange', draw);</script></body></html>`;
}

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const u = new URL(q.url ?? "/", "http://x");
    const [, mode = "good", file = ""] = u.pathname.split("/");
    const m = mode as Mode;
    const fileHeaders = (body: string) => ({ "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), ...(m === "no-lm" ? {} : { "last-modified": "Wed, 01 Jan 2025 00:00:00 GMT" }), "cache-control": m === "private" ? "private, max-age=0" : "public, max-age=600" });
    if (file === "learn.json") {
      const body = noticed(m) ? SIDEBAR_NOTICE : SIDEBAR;
      res.writeHead(200, fileHeaders(body));
      return res.end(body);
    }
    if (file === "todos.json") {
      // seeded-slow: the seeded list's file answers after the run's first move (a slow network), so its rows are drawn after the stamp.
      const send = () => {
        res.writeHead(200, fileHeaders(TODOS_JSON));
        res.end(TODOS_JSON);
      };
      if (m === "seeded-slow") setTimeout(send, 1500);
      else send();
      return;
    }
    if (file === "api") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(q.method === "GET" ? "[]" : '{"ok":true}');
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(todoPage(m));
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
const GOAL = "Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed";
const LAST: PlannedStep = { title: "Check only pears listed", intent: `Look at the todo list and confirm that only the "pears" todo is listed.`, check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 } };
const STEPS: PlannedStep[] = [
  { title: "Add apples and pears", intent: `Type "apples" in the New todo box and press Enter, then type "pears" and press Enter.`, check: { kind: "text_visible", text: "pears" } },
  { title: "Mark apples completed", intent: `Tick the checkbox beside the "apples" todo.`, check: { kind: "element_state", role: "checkbox", name: "apples", state: "checked" } },
  { title: "Open the Active filter", intent: `Click the "Active" filter link.`, check: { kind: "url_contains", text: "active" } },
];
const MOVES: Move[] = [
  (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New todo"), value: "apples" }),
  () => ({ type: "press", key: "Enter" }) as Action,
  (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "New todo"), value: "pears" }),
  () => ({ type: "press", key: "Enter" }) as Action,
  done,
  (i) => ({ type: "click", ref: refOf(i.snapshot, "checkbox", "apples") }),
  done,
  (i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Active") }),
  done,
  done,
];

async function go(mode: Mode, last: PlannedStep = LAST, judge?: JudgeAnswer, steps: PlannedStep[] = STEPS) {
  const left = [...MOVES];
  const brain: TesterBrain = {
    async plan() {
      return [...steps, last];
    },
    async decide(i: DecideInput) {
      return (left.shift() ?? done)(i);
    },
    ...(judge ? { judge: async () => judge } : {}),
  };
  const d = mkdtempSync(join(tmpdir(), "cm-static-read-"));
  dirs.push(d);
  return runTest({ goal: GOAL, url: `${origin}/${mode}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
}
const dump = (r: { result: unknown }) => JSON.stringify(r.result, null, 1).slice(0, 5000);
const LABEL = new RegExp(reEsc(PAGE_ONLY_SEEN));

describe("a todo list kept in memory beside a sidebar read from a static file, run", () => {
  it("the TodoMVC shape: PASS, labelled seen in this session only", async () => {
    const r = await go("good");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", LABEL, dump(r));
    assert.ok(r.result.proof?.pageOnly?.seen, dump(r));
    assert.equal(r.result.proof?.keptElsewhere?.reason, "the page fetches from a server", "the strict reason is kept for diagnosis");
    assert.match(JSON.stringify(r.result.proof?.keptElsewhere?.staticReads ?? []), /learn\.json/, dump(r));
  });
  for (const [mode, about] of [
    ["seeded", "a seeded static list (todos.json, Last-Modified, public) with no save"],
    ["seeded-new-list", "a seeded static list drawn into a new list element each time"],
    ["seeded-slow", "a seeded static list whose file answers after the first move"],
    ["api", "the list loads from a dynamic /api/list"],
    ["private", "learn.json is served Cache-Control private"],
    ["no-lm", "learn.json has no Last-Modified"],
    ["again", "the page reads learn.json again on the Enter press"],
    ["post", "adding sends a POST the server ignores"],
    ["stored", "adding writes localStorage"],
    ["echo", "the page only echoes the typed value in a status line"],
    ["saved", "the end page says Saved though nothing was sent"],
  ] as const) {
    it(`TRAP ${about}: NOT SURE`, async () => {
      const r = await go(mode);
      assert.equal(r.result.verdict, "not_sure", dump(r));
      assert.equal(r.result.proof?.pageOnly?.seen, undefined, dump(r));
    });
  }
  it("TRAP the last step's judge only quoted the typed words: NOT SURE (a static-read page lifts no unsure judge)", async () => {
    const judged: PlannedStep = { ...LAST, check: { kind: "judged", claim: 'Only the "pears" todo is listed' } };
    const r = await go("good", judged, { verdict: "holds", reasoning: "pears is listed", evidence: ["pears"] });
    assert.notEqual(r.result.verdict, "pass", dump(r));
  });
  it("TRAP a middle step passed only on a judge's holds: NOT SURE (a static-read page lifts no judged step)", async () => {
    const mid: PlannedStep[] = STEPS.map((s, k) => (k === 1 ? { ...s, check: { kind: "judged", claim: 'The "apples" todo is marked completed' } } : s));
    const r = await go("good", LAST, { verdict: "holds", reasoning: "the first todo is ticked and the count dropped", evidence: ["1 items left"] }, mid);
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.equal(r.result.proof?.pageOnly?.seen, undefined, dump(r));
  });
  it("the TodoMVC shape with the sidebar's fixed footnote (\"…no longer work…\", shown before the first move): PASS, seen in this session", async () => {
    const r = await go("notice");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", LABEL, dump(r));
    assert.equal(r.result.proof?.pageOnly?.static, true, dump(r));
    assert.doesNotMatch(r.result.proof?.why ?? "", /echoed on screen/, dump(r));
  });
  it("TRAP the same footnote, but the page only echoes the typed value in a status line: NOT SURE", async () => {
    const r = await go("notice-echo");
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.equal(r.result.proof?.pageOnly?.seen, undefined, dump(r));
  });
  it("TRAP the same footnote, on a seeded static list with no save: NOT SURE", async () => {
    const r = await go("notice-seeded");
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.equal(r.result.proof?.pageOnly?.seen, undefined, dump(r));
  });
  it("the static-read pass stays told apart from a true page-only one (pageOnly.static)", async () => {
    const r = await go("good");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.equal(r.result.proof?.pageOnly?.static, true, dump(r));
  });
});
