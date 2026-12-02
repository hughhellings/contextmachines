// A guide proven up to a form's Submit on someone else's site (act.ts FORM_SEND), its stop refused only because
// the form sends ("Contact us": SUBMIT_SEND, a submit and nothing else), checked again with its saved test: the
// replay reads the stop the same way (CachedAction sends), so the guide still works up to that step. Traps: the
// stop is never pressed, on the write or on the check, and a saved stop whose name trips no rule is never pressed.
// A made-up public host mapped to a local server in the browser alone (nothing leaves the machine); no AI.
//   node --test --test-concurrency=6 cli/guide-stop-replay.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright";
import { FORM_SEND, GUIDE_STOP } from "../packages/scanner/src/tester/act.ts";
import { readSaved, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { checkOf } from "./guide-check.ts";
import { finalStop, writeGuide } from "./guide-writer.ts";

const HOST = "contact.example.com";
/** The site's sends, as it saw them: must stay 0. */
let sent = 0;
const PAGE = (body: string) => `<!doctype html><title>Contact</title><body style="margin:0;font:16px sans-serif">${body}</body>`;
const CONTACT = (button: string) => PAGE(`<h1 style="margin:0;position:absolute;left:40px;top:40px">Contact page</h1>
<form method="post" action="/sent" style="position:absolute;left:40px;top:120px"><label>Topic <input name="topic"></label> <button>${button}</button></form>`);

let server: Server;
let browser: Browser;
let base = "";
const dirs: string[] = [];
/** What the contact page's button says now. */
let button = "Contact us";
before(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/sent")) sent++;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url?.startsWith("/contact") ? CONTACT(button) : req.url?.startsWith("/sent") ? PAGE("<p>Thanks</p>") : PAGE(`<a href="/contact" style="position:absolute;left:40px;top:80px">Contact</a>`));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  base = `http://${HOST}:${port}`;
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] });
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-gstop-"));
  dirs.push(d);
  return d;
};

const PLAN: PlannedStep[] = [
  { title: "Open the Contact page", intent: "Open the Contact page", check: { kind: "text_visible", text: "Contact page" } },
  { title: "Press Contact us", intent: "Type a topic, then press Contact us", check: { kind: "text_visible", text: "Thanks" } },
];
/** A brain that plans PLAN and does each step's actions once, then says done: no AI. */
function scripted(): TesterBrain {
  const left: Record<number, ((s: string) => Action)[]> = {
    1: [(s) => ({ type: "click", ref: refOf(s, "link", "Contact") })],
    2: [(s) => ({ type: "fill", ref: refOf(s, "textbox", "Topic"), value: "Billing" }), (s) => ({ type: "click", ref: refOf(s, "button", "Contact us") })],
  };
  return {
    async plan() {
      return PLAN;
    },
    async decide(i: DecideInput): Promise<Action> {
      const next = left[i.n]?.shift();
      return next ? next(i.snapshot) : { type: "done" };
    },
  };
}
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

describe("a guide proven up to a form's send, checked again with its saved test", () => {
  it("written, then checked: still works up to step 3, the same reason, never pressed", async () => {
    button = "Contact us";
    const runDir = tmp();
    const first = await runTest({ goal: "Contact the team", url: `${base}/`, dir: runDir, browser, brain: scripted(), guide: true, checkWaitMs: 800, on: () => {} });
    assert.equal(first.result.verdict, "blocked", JSON.stringify(first.result.steps, null, 1));
    const stop = finalStop(first.result);
    assert.equal(stop?.why, FORM_SEND, "proven up to its form's send");
    assert.ok(first.upToStop, "its steps up to the stop are kept");
    const pressAt = first.upToStop!.steps.at(-1)!.actions!.at(-1)!;
    assert.deepEqual(pressAt.type === "click" ? [pressAt.stop, pressAt.sends] : [], [true, true], "kept as a form's send");
    const test = join(tmp(), "test.json");
    writeSaved(test, first.upToStop!);
    const was = await writeGuide(first.result, runDir, tmp());
    assert.match(was.status, /^Proven up to step 3/, "its link, its topic, then the stop");

    // The check: its saved test replayed with no AI, as guide check runs it.
    const againDir = tmp();
    const again = await runTest({ goal: "Contact the team", url: `${base}/`, dir: againDir, browser, saved: readSaved(test), guide: true, checkWaitMs: 800, on: () => {} });
    assert.equal(again.result.verdict, "blocked");
    assert.equal(finalStop(again.result)?.why, FORM_SEND, again.result.steps.at(-1)?.reason ?? "");
    const now = await writeGuide(again.result, againDir, tmp());
    assert.deepEqual(checkOf(was, now, false), { verdict: "still works", says: "still works up to step 3", exit: 0 });
    assert.equal(sent, 0, "never pressed");
  });

  it("TRAP: a saved stop whose name trips no rule now is still never pressed", async () => {
    button = "Contact us";
    const runDir = tmp();
    const first = await runTest({ goal: "Contact the team", url: `${base}/`, dir: runDir, browser, brain: scripted(), guide: true, checkWaitMs: 800, on: () => {} });
    assert.ok(first.upToStop);
    // The same stop, saved under a name no rule refuses, and not marked as a form's send.
    const steps = first.upToStop!.steps.map((s, k, all) => (k < all.length - 1 ? s : { ...s, actions: s.actions!.map((a) => (a.type === "click" && a.stop ? { type: "click" as const, target: { ...a.target, name: "Next" }, stop: true as const } : a)) }));
    const test = join(tmp(), "test.json");
    writeSaved(test, { ...first.upToStop!, steps });
    button = "Next";
    const again = await runTest({ goal: "Contact the team", url: `${base}/`, dir: tmp(), browser, saved: readSaved(test), guide: true, checkWaitMs: 800, on: () => {} });
    assert.equal(again.result.verdict, "blocked");
    const last = again.result.steps.at(-1);
    assert.ok(last?.actions.at(-1)?.blocked && (last.reason ?? "").includes(GUIDE_STOP.replace(/^it /, "")), JSON.stringify(last));
    // A plain replay of it (no guide) is refused too, never pressed.
    const plain = await runTest({ goal: "Contact the team", url: `${base}/`, dir: tmp(), browser, saved: readSaved(test), checkWaitMs: 800, on: () => {} });
    assert.equal(plain.result.verdict, "blocked");
    assert.equal(sent, 0, "never pressed");
  });
});
