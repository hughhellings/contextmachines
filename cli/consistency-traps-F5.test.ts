// F5: a click on the submit control of the same form as the field typed in counts as the save, whatever its name (an
// unnamed magnifier). A plain button (type=button), another form's submit, or a submit with no typing before it in its
// form never counts; a contact form's unnamed submit still meets the send refusal off a local host. Invented pages.
//   node --test --test-concurrency=3 cli/consistency-traps-F5.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { offsiteSendWhy } from "../packages/scanner/src/tester/act.ts";
import { intentShortfall, sameFormSubmits } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { needsOf, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const fill = (name: string): CachedAction => ({ type: "fill", target: { role: "searchbox", name, nth: 0 }, value: "Lantern Tales" });
const click = (name = ""): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } });

describe("sameFormSubmits (pure)", () => {
  const needs = { fill: true, submit: true };
  it("the typed form's own submit, unnamed: the save", () => {
    const f = fill("Search");
    const c = click();
    const forms = new Map([[f, { key: "doc|0||/search", submits: false }], [c, { key: "doc|0||/search", submits: true }]]);
    const set = sameFormSubmits([f, c], forms);
    assert.ok(set.has(c));
    assert.equal(intentShortfall(needs, [f, c], [], undefined, { formSubmits: set }), undefined);
    assert.ok(intentShortfall(needs, [f, c]), "without the form reading, as before: the shortfall");
  });
  it("TRAP a plain button (not a submit) after typing: the shortfall stays", () => {
    const f = fill("Search");
    const c = click();
    const forms = new Map([[f, { key: "doc|0||", submits: false }], [c, { key: "doc|0||", submits: false }]]);
    assert.ok(intentShortfall(needs, [f, c], [], undefined, { formSubmits: sameFormSubmits([f, c], forms) }));
  });
  it("TRAP another form's submit: the shortfall stays", () => {
    const f = fill("Search");
    const c = click();
    const forms = new Map([[f, { key: "doc|0||/search", submits: false }], [c, { key: "doc|1||/newsletter", submits: true }]]);
    assert.ok(intentShortfall(needs, [f, c], [], undefined, { formSubmits: sameFormSubmits([f, c], forms) }));
  });
  it("TRAP a submit before the typing: no save after it", () => {
    const f = fill("Search");
    const c = click();
    const forms = new Map([[f, { key: "doc|0||", submits: false }], [c, { key: "doc|0||", submits: true }]]);
    assert.ok(intentShortfall(needs, [c, f], [], undefined, { formSubmits: sameFormSubmits([c, f], forms) }));
  });
  it("TRAP a contact form's unnamed submit off a local host: still refused", () => {
    assert.ok(offsiteSendWhy({ name: "", top: "https://linden-shop.example/contact", submits: true, details: "its form takes a person's contact details" }));
  });
});

const SEARCH = (button: string, more = "") => `<!doctype html><title>Linden Books</title><h1>Linden Books</h1>
<form action="/results" method="get" role="search"><input type="search" name="q" aria-label="Search books">${button}</form>${more}`;
const ICON = `<svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6"/></svg>`;
let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (u.pathname === "/submit") res.end(SEARCH(`<button type="submit">${ICON}</button>`));
    else if (u.pathname === "/plain") res.end(SEARCH(`<button type="button" onclick="location.href='/results?q='+encodeURIComponent(this.form.q.value)">${ICON}</button>`));
    else if (u.pathname === "/other") res.end(SEARCH("", `<form action="/results" method="get"><input type="hidden" name="q" value="Lantern Tales"><button type="submit">${ICON}</button></form>`));
    else if (u.pathname === "/results") res.end(`<!doctype html><title>Results</title><h1>Results for ${u.searchParams.get("q") ?? ""}</h1><p>Lantern Tales by Orla Fenwick, first published 1971</p>`);
    else res.end("<!doctype html><title>Other</title>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const GOAL = "Search for Lantern Tales and check the results list Orla Fenwick";
// The planner labels the step fill-and-save (as it did on the bench's search), so a save must follow the typing.
const STEP: PlannedStep = { title: "Search for Lantern Tales", intent: "Type Lantern Tales into the search box and submit the search with the search button.", check: { kind: "text_visible", text: "Orla Fenwick" }, does: "fill-and-save" };
const refs = (snap: string, re: RegExp) => [...snap.matchAll(re)].map((m) => m[1]!);
async function go(path: string, nth = 0): Promise<TestResult> {
  let k = 0;
  const brain: TesterBrain = {
    async plan() {
      return [STEP];
    },
    async decide(i: DecideInput): Promise<Action> {
      k++;
      if (k === 1) return { type: "fill", ref: refs(i.snapshot, /\[((?:f\d+)?e\d+)\] searchbox/g)[0]!, value: "Lantern Tales" };
      if (k === 2) return { type: "click", ref: refs(i.snapshot, /\[((?:f\d+)?e\d+)\] button(?! ")/g)[nth]! };
      return { type: "done" };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-f5-"));
  dirs.push(dir);
  return (await runTest({ goal: GOAL, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 600, noMedia: true, on: () => {} })).result;
}
const say = (r: TestResult) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, reason: s.reason, actions: s.actions })), null, 1);

describe("F5 end to end", () => {
  it("the intent asks to submit", () => {
    assert.ok(needsOf(STEP).submit);
  });
  it("an unnamed submit of the typed form: PASS", async () => {
    const r = await go("/submit");
    assert.equal(r.verdict, "pass", say(r));
  });
  it("TRAP an unnamed plain button that searches by script: never PASS (the shortfall stays)", async () => {
    const r = await go("/plain");
    assert.notEqual(r.verdict, "pass", say(r));
  });
  it("TRAP an unnamed submit of another form: never PASS", async () => {
    const r = await go("/other");
    assert.notEqual(r.verdict, "pass", say(r));
  });
});
