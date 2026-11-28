// Stuck before typing, the box one press away: the panel shows the note
// as text, and the box to edit it is behind "Write a note". The actor is told once which controls it
// hasn't pressed, and goes on. Our own small local page; no outside network.
//   node --test cli/untried-controls.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest, untriedControls } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("untriedControls", () => {
  const refs = new Map([
    ["e1", { role: "button", name: "Close invoice detail" }],
    ["e2", { role: "link", name: "Write a note" }],
    ["e3", { role: "button", name: "Next" }],
    ["e4", { role: "button", name: "Delete invoice" }],
    ["e5", { role: "button", name: "Cookie choices" }],
    ["e6", { role: "button", name: "Reject non-essential cookies" }],
    ["e7", { role: "button", name: "Invoices" }],
    ["e8", { role: "textbox", name: "Search" }],
    ["e9", { role: "link", name: "Write a note" }],
    ["e10", { role: "link", name: "Log in" }],
  ]);
  it("names the ways in it hasn't pressed, once each, never closing, deleting or cookies", () => {
    assert.deepEqual(untriedControls(refs, []).map((u) => u.name), ["Write a note", "Invoices"]);
    assert.deepEqual(untriedControls(refs, ["Invoices"]).map((u) => u.name), ["Write a note"]);
  });
});

let note = "Old note";
const PANEL = () => `<!doctype html><title>Invoice</title><h1>Invoice INV-1</h1><section aria-label="Your note"><h2>Your note</h2><p>${note}</p></section><a href="/invoices/1/note">Write a note</a> <button>Next</button>`;
const NOTE_PAGE = `<!doctype html><title>Notes</title><h1>Invoice notes</h1><label>Notes for this invoice <textarea id="n"></textarea></label><button id="s">Save</button><p id="st"></p>
<script>document.getElementById('s').onclick = async () => { await fetch('/save', { method: 'POST', body: document.getElementById('n').value }); document.getElementById('st').textContent = 'Saved'; };</script>`;
let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/save") { note = body; res.writeHead(200); return res.end("ok"); }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(req.url === "/invoices/1/note" ? NOTE_PAGE : PANEL());
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

describe("stuck before typing, the box behind a link", () => {
  it("told the controls it hasn't pressed, it presses the way in and saves", async () => {
    const STEP: PlannedStep = { title: "Change the note and save", intent: 'Replace the note with "Called the client", then save it.', check: { kind: "text_visible", text: "Saved" } };
    const problems: string[] = [];
    const moves: ((i: DecideInput) => Action)[] = [
      () => ({ type: "stuck", why: "the note has no edit control" }) as Action,
      (i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Write a note") }),
      (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Notes for this invoice"), value: "Called the client" }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save") }),
      () => ({ type: "done" }) as Action,
    ];
    const brain: TesterBrain = {
      async plan() { return [STEP]; },
      async decide(input: DecideInput) {
        if (input.problem) problems.push(input.problem);
        return moves.shift()!(input);
      },
    };
    const d = mkdtempSync(join(tmpdir(), "cm-untried-"));
    dirs.push(d);
    const r = await runTest({ goal: 'change the note to "Called the client" and save', url: `${origin}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
    assert.ok(problems.some((p) => /haven.t pressed: .*"Write a note"/.test(p)), problems.join("\n") + JSON.stringify(r.result).slice(0, 1500));
    assert.ok(!problems.some((p) => /haven't pressed: .*"Next"/.test(p)), "never a control that moves on");
    assert.equal(note, "Called the client");
    assert.notEqual(r.result.steps[0]!.verdict, "failed", JSON.stringify(r.result.steps, null, 1));
  });
});
