// F2: a consent press the tester refuses ("Consent", a yes) leads to the tester declining the wall itself, never to
// a yes; a second layer that is already open is declined from there (every choice off, read again, then kept); a
// wall drawn late is declined before planning. A choice that won't switch off is never confirmed. Invented pages.
//   node --test --test-concurrency=3 cli/consistency-traps-F2.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { rejectConsent } from "../packages/scanner/src/tester/consent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

/** A two-layer wall over a shop page. mode: ok, stuck (a choice switches itself back on), open2 (drawn on its second layer), late (drawn after `delay` ms). */
const wallPage = (mode: string, delay = 0) => `<!doctype html><html lang="en"><head><title>Shop</title></head><body style="margin:0;font-family:sans-serif">
<h1>Linden Shop</h1><p>Tea towels and lanterns.</p>
<a href="/item" style="position:absolute;top:200px;left:40px">Open the Fern Towel</a>
<div id="wall" role="dialog" aria-modal="true" aria-label="This site asks for consent to use your data" style="position:fixed;inset:0;background:#fff;z-index:10;padding:40px;${mode === "late" ? "display:none" : ""}">
  <div id="l1" style="${mode === "open2" ? "display:none" : ""}"><p>We and our partners store information on your device (cookies) and use your data for ads and measurement.</p>
    <button id="yes">Consent</button> <button id="manage">Manage options</button></div>
  <div id="l2" style="${mode === "open2" ? "" : "display:none"}"><p>Your choices for how your data is used</p>
    <label><input type="checkbox" id="c1" checked> Store information on a device: consent</label><br>
    <label><input type="checkbox" id="c2" checked> Personalised content: legitimate interest</label><br>
    <label><input type="checkbox" id="nec" checked disabled> Strictly necessary</label><br>
    <button id="all2">Accept all</button> <button id="keep">Confirm choices</button></div>
</div>
<script>
const wall = document.getElementById('wall'), l1 = document.getElementById('l1'), l2 = document.getElementById('l2');
const c1 = document.getElementById('c1'), c2 = document.getElementById('c2');
const said = (t) => { document.title = t; fetch('/said?' + encodeURIComponent(t)); };
for (const id of ['yes', 'all2']) document.getElementById(id).onclick = () => { said('ACCEPTED'); wall.style.display = 'none'; };
document.getElementById('manage').onclick = () => { l1.style.display = 'none'; l2.style.display = 'block'; };
document.getElementById('keep').onclick = () => { said('SAVED:' + c1.checked + ',' + c2.checked); wall.style.display = 'none'; };
${mode === "stuck" ? `c2.addEventListener('change', () => setTimeout(() => { c2.checked = true; }, 0));` : ""}
${mode === "late" ? `setTimeout(() => { wall.style.display = 'block'; }, ${delay});` : ""}
</script></body></html>`;

let browser: Browser;
let server: Server;
let origin = "";
const said: string[] = [];
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const html = (status: number, body: string) => {
      res.writeHead(status, { "content-type": "text/html" });
      res.end(body);
    };
    if (u.pathname === "/said") {
      said.push(decodeURIComponent(u.search.slice(1)));
      return html(204, "");
    }
    if (u.pathname === "/wall") return html(200, wallPage(u.searchParams.get("mode") ?? "ok", Number(u.searchParams.get("delay") ?? 0)));
    if (u.pathname === "/item") return html(200, "<!doctype html><title>Fern Towel</title><h1>Fern Towel</h1><p>Price: 12</p>");
    html(200, "<!doctype html><title>Elsewhere</title><h1>Elsewhere</h1>");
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
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};
const click = (role: string, name: string) => (i: DecideInput): Action => ({ type: "click", ref: refOf(i.snapshot, role, name) });
const STEP: PlannedStep = { title: "Open the towel", intent: "Click Open the Fern Towel.", check: { kind: "text_visible", text: "Price: 12" } };
const GOAL = "Open the Fern Towel and check its price is 12";

async function go(path: string, moves: ((i: DecideInput) => Action)[], o: { visitor?: boolean } = {}): Promise<{ result: TestResult; firstLook: string }> {
  const left = [...moves];
  let firstLook = "";
  const brain: TesterBrain = {
    async plan(_g, _u, _given, start) {
      firstLook = start?.snapshot ?? "";
      return [STEP];
    },
    async decide(input: DecideInput) {
      return (left.shift() ?? (() => ({ type: "done" }) as Action))(input);
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-f2-"));
  dirs.push(dir);
  const r = await runTest({ goal: GOAL, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 800, wallWaitMs: 300, noMedia: true, on: () => {}, ...(o.visitor ? { visitor: true } : {}) });
  return { result: r.result, firstLook };
}
const say = (r: TestResult) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, reason: s.reason, actions: s.actions })), null, 1);

describe("F2: a refused consent press", () => {
  it("the actor presses Consent on a two-layer wall: the tester declines it itself, never a yes", async () => {
    said.length = 0;
    const r = await go("/wall?mode=ok", [click("button", "Consent"), click("link", "Open the Fern Towel")]);
    assert.ok(!said.includes("ACCEPTED"), said.join(","));
    assert.ok(said.includes("SAVED:false,false"), said.join(","));
    assert.ok(r.result.steps[0]!.actions.some((a) => /answered the consent wall "no" itself instead/.test(a.error ?? "")), say(r.result));
    assert.equal(r.result.verdict, "pass", say(r.result));
  });
  it("TRAP the same with a choice that won't switch off: never confirmed, never accepted", async () => {
    said.length = 0;
    const r = await go("/wall?mode=stuck", [click("button", "Consent"), click("button", "Accept all"), click("link", "Open the Fern Towel")]);
    assert.ok(!said.includes("ACCEPTED") && !said.some((s) => s.startsWith("SAVED")), said.join(","));
    assert.notEqual(r.result.verdict, "pass", say(r.result));
  });
});

describe("F2: a second layer already open", () => {
  it("declined from there: every choice off, then kept", async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${origin}/wall?mode=open2`);
    try {
      const got = await rejectConsent(page, { waitMs: 400, goneMs: 1500 });
      assert.match(got ?? "", /Confirm choices with every choice off/);
      assert.equal(await page.title(), "SAVED:false,false");
    } finally {
      await ctx.close();
    }
  });
});

describe("F2: a wall drawn late", () => {
  it("a wall that appears 4 s after the page is declined before planning", async () => {
    said.length = 0;
    const r = await go("/wall?mode=late&delay=4000", [click("link", "Open the Fern Towel")], { visitor: true });
    assert.ok(said.includes("SAVED:false,false"), said.join(","));
    assert.ok(!said.includes("ACCEPTED"), said.join(","));
    assert.doesNotMatch(r.firstLook, /Manage options/, "the planner's look is of the page, not the wall");
  });
});
