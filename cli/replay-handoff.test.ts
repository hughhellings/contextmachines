// A saved test replayed with no AI used to press its first control the moment it was attached, and to end
// FAIL when the step's check didn't hold after its saved actions. Seen on the W3C switch example: PASS live,
// then FAIL on every replay (the press came before the page's script was ready). Now:
//  - a replay waits for the page's own load before its first press;
//  - a replayed step whose check doesn't hold after its saved actions is handed to the AI once, under the
//    same measured check. With no AI it still fails, and a switch that never works never passes.
//   node --test cli/replay-handoff.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import type { SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { replayMissed, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const SWITCH = `<button role="switch" id="sw" aria-checked="false">Notifications</button>`;
const TOGGLE = `document.getElementById("sw").addEventListener("click", (e) => { const b = e.currentTarget; b.setAttribute("aria-checked", b.getAttribute("aria-checked") === "true" ? "false" : "true"); });`;
const page = (body: string) => `<!doctype html><html><head><title>Switch</title></head><body><main><h1>Switch example</h1>${body}</main></body></html>`;
const PAGES: Record<string, string> = {
  // The handler is attached only on the page's load event, and a slow image holds that back.
  "/onload/": page(`${SWITCH}<img src="/slow.png" alt="decor"><script>addEventListener("load", () => { ${TOGGLE} });</script>`),
  // The handler comes 1.5 s after load: a replayed press is lost however long the load wait.
  "/late/": page(`${SWITCH}<script>addEventListener("load", () => setTimeout(() => { ${TOGGLE} }, 1500));</script>`),
  // A switch that never works.
  "/broken/": page(SWITCH),
};

let server: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-replay-handoff-"));
  dirs.push(d);
  return d;
};

before(async () => {
  server = createServer((req, res) => {
    if (req.url === "/slow.png") {
      setTimeout(() => {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex"));
      }, 1200);
      return;
    }
    const html = PAGES[req.url ?? ""];
    if (!html) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const GOAL = "turn the Notifications switch on and check it is on";
const STEP: PlannedStep = { title: "Turn on Notifications switch", intent: "Click the Notifications switch so it changes from Off to On.", check: { kind: "element_state", role: "switch", name: "Notifications", state: "checked" } };
const saved = (path: string): SavedTest => ({
  version: 1,
  rules: 2,
  goal: GOAL,
  url: base + path,
  savedAt: "2026-11-26T10:00:00.000Z",
  steps: [{ ...STEP, actions: [{ type: "click", target: { role: "switch", name: "Notifications", nth: 0, of: 1 } }] }],
});

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${esc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
/** The AI, when asked: clicks the switch once (if it is still off), then says done. Counts its asks. */
function clicker(): TesterBrain & { asks: number; problems: string[] } {
  let clicked = false;
  const brain = {
    asks: 0,
    problems: [] as string[],
    async plan() {
      brain.asks++;
      return [STEP];
    },
    async decide(input: DecideInput): Promise<Action> {
      brain.asks++;
      if (input.problem) brain.problems.push(input.problem);
      if (!clicked && /switch "Notifications"/.test(input.snapshot) && !/switch "Notifications"[^\n]*checked(?!=false)/.test(input.snapshot)) {
        clicked = true;
        return { type: "click", ref: refOf(input.snapshot, "switch", "Notifications") };
      }
      return { type: "done" };
    },
  };
  return brain;
}

describe("replayMissed", () => {
  it("says what the saved actions were for, with the check and what was found", () => {
    assert.equal(replayMissed({ expected: 'the switch "Notifications" is ticked', found: "it is not ticked" }), `its saved actions ran, but its check (the switch "Notifications" is ticked) didn't hold after them (it is not ticked)`);
  });
});

describe("a replay of a saved switch test", () => {
  it("waits for the page's load: a handler attached on load is pressed for real, with no AI", async () => {
    const out = await runTest({ goal: GOAL, url: `${base}/onload/`, dir: dir(), browser, saved: saved("/onload/"), checkWaitMs: 1000 });
    assert.equal(out.result.verdict, "pass", out.result.steps.map((s) => s.reason).join(" | "));
  });

  it("a press lost to a late script: with an AI the step is handed over once and passes on the same measured check", async () => {
    const brain = clicker();
    const out = await runTest({ goal: GOAL, url: `${base}/late/`, dir: dir(), browser, saved: saved("/late/"), brain, checkWaitMs: 1000 });
    assert.equal(out.result.verdict, "pass", out.result.steps.map((s) => s.reason).join(" | "));
    assert.ok(brain.asks >= 1, "the AI was asked");
    assert.ok(brain.problems.some((p) => /saved actions ran/.test(p)), "the AI was told what the saved actions were for");
    assert.equal(out.result.steps[0]?.judged, undefined, "measured, not judged");
  });

  it("the same with no AI: FAIL, as before", async () => {
    const out = await runTest({ goal: GOAL, url: `${base}/late/`, dir: dir(), browser, saved: saved("/late/"), checkWaitMs: 500 });
    assert.equal(out.result.verdict, "fail");
  });

  it("a switch that never works never passes, even handed to the AI", async () => {
    const brain = clicker();
    const out = await runTest({ goal: GOAL, url: `${base}/broken/`, dir: dir(), browser, saved: saved("/broken/"), brain, checkWaitMs: 500 });
    assert.notEqual(out.result.verdict, "pass");
  });
});
