// A consent banner fixed over the page: it covers a link the step needs; "Essential only" folds it into
// a "Manage cookies" tab on the page's left edge, which opens it again. The tester answers the banner
// "no" itself when it's in the way (never accept) and retries the click; a "Manage cookies" press is
// refused in a test not about cookies, so the actor can't loop. Our own small local page; no outside
// network.
//   node --test cli/cookie-bar.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { reopensConsent } from "../packages/scanner/src/tester/act.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const PAGE = `<!doctype html><html><head><title>Forecast</title></head><body style="margin:0;font-family:sans-serif">
<h1>Forecast for Kestrel Bay</h1>
<p>Light rain this afternoon, clearing by evening. High 14°, low 8°.</p>
<div style="height:900px"></div>
<a href="/radar" id="go" style="position:fixed;top:45%;right:24px">Open radar</a>
<section id="banner" aria-label="Consent" style="position:fixed;top:30%;left:0;right:0;height:40%;background:#e8f1fb;color:#123;border-top:3px solid #3a7bd5">
  <p>This site stores a few things in your browser (cookies): your saved places, and how often the radar is opened.</p>
  <button id="no">Essential only</button> <button id="yes">Accept everything</button>
</section>
<button id="tab" style="position:fixed;left:0;top:40%;transform:rotate(-90deg);transform-origin:left top;background:#3a7bd5;color:#fff;border:0;padding:6px 10px;display:none">Manage cookies</button>
<script>
const banner = document.getElementById('banner'), tab = document.getElementById('tab');
document.getElementById('no').onclick = () => { banner.style.display = 'none'; tab.style.display = 'block'; document.title = 'essential'; };
document.getElementById('yes').onclick = () => { banner.style.display = 'none'; tab.style.display = 'block'; document.title = 'ACCEPTED'; };
tab.onclick = () => { banner.style.display = 'block'; tab.style.display = 'none'; };
</script></body></html>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/radar" ? "<!doctype html><title>Radar</title><h1>Rain radar</h1>" : PAGE);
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
const STEP: PlannedStep = { title: "Open the radar", intent: "Click Open radar.", check: { kind: "text_visible", text: "Rain radar" } };

async function go(moves: ((i: DecideInput) => Action)[], goal = "open the rain radar") {
  const left = [...moves];
  const problems: string[] = [];
  const brain: TesterBrain = {
    async plan() { return [STEP]; },
    async decide(input: DecideInput) {
      if (input.problem) problems.push(input.problem);
      return (left.shift() ?? (() => ({ type: "done" }) as Action))(input);
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-cookie-"));
  dirs.push(d);
  const r = await runTest({ goal, url: `${origin}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
  return { ...r, problems };
}

describe("a control that only reopens the cookie choices", () => {
  it("is named as one", () => {
    for (const n of ["Manage cookies", "Cookie settings", "Privacy settings", "Your privacy choices", "Cookie preferences", "Change consent"]) assert.ok(reopensConsent(n), n);
    for (const n of ["Essential only", "Accept everything", "Open radar", "Privacy policy", "Settings"]) assert.equal(reopensConsent(n), undefined, n);
  });
});

describe("a cookie bar in the way", () => {
  it("covered by the banner: the tester answers it 'no' itself and the click goes through (PASS, never accepted)", async () => {
    const r = await go([(i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Open radar") }), () => ({ type: "done" }) as Action]);
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    const labels = r.result.steps[0]!.actions.map((a) => `${a.label} ${a.error ?? ""}`).join("\n");
    assert.doesNotMatch(labels, /Accept everything/);
  });
  it("TRAP the actor presses 'Manage cookies' to reopen it: refused, with words that say go on", async () => {
    const r = await go([
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Essential only") }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Manage cookies") }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Open radar") }),
      () => ({ type: "done" }) as Action,
    ]);
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    assert.ok(r.result.steps[0]!.actions.some((a) => /only opens the cookie choices again/.test(`${a.label} ${a.error ?? ""} ${(a as { blocked?: string }).blocked ?? ""}`) ) || r.problems.some((p) => /only opens the cookie choices again/.test(p)), JSON.stringify(r.result.steps[0]!.actions) + r.problems.join("\n"));
  });
  it("a test about cookies may press it", async () => {
    const r = await go([
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Essential only") }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Manage cookies") }),
      () => ({ type: "done" }) as Action,
    ], "reopen the cookie settings");
    assert.ok(!r.problems.some((p) => /only opens the cookie choices again/.test(p)));
  });
});
