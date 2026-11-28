// Scrolling and waiting, on our own small pages with a real browser and a scripted AI: scroll_to finds
// words far down an endless feed in a box (never the hint on screen that names them), deep in a table
// that draws only the rows in view, and says so when they show nowhere else; a plain scroll on an app
// whose body doesn't scroll moves its box; a wait waits for the page to settle, for words, or for an
// element to enable, and a step that only waits for loading lets the next step go on. Nothing here makes
// a pass more likely where the work isn't done: the traps (no prize, a wrong code) never pass.
//   node --test cli/scroll-wait.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { loopGuard, runTest, type Turn } from "../packages/scanner/src/tester/run.ts";
import { makeSeeker, scrollInsteadOfPage } from "../packages/scanner/src/tester/scrolling.ts";
import { waitForChange, waitWords } from "../packages/scanner/src/tester/waitfor.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const FEED = (prizeAt: number | null) => `<!doctype html><html><head><title>Feed</title></head><body>
<p>Scroll the list until you find the Prize, then take it.</p><p id="got"></p>
<div id="feed" style="height:300px;overflow:auto;border:1px solid #ccc"></div>
<script>
const feed = document.getElementById("feed"); let n = 0; let busy = false;
function more() { for (let k = 0; k < 20 && n < 200; k++, n++) { const row = document.createElement("div"); row.style.padding = "12px";
  if (n === ${prizeAt ?? -1}) { row.innerHTML = '<span>Prize</span> <button>Take</button>'; row.querySelector("button").onclick = () => { document.getElementById("got").textContent = "Prize taken"; }; }
  else row.textContent = "Entry " + (n + 1); feed.appendChild(row); } }
more();
feed.addEventListener("scroll", () => { if (busy || n >= 200 || feed.scrollTop + feed.clientHeight < feed.scrollHeight - 150) return; busy = true; setTimeout(() => { more(); busy = false; }, 300); });
</script></body></html>`;

const TABLE = `<!doctype html><html><head><title>Table</title></head><body>
<p>Only the rows in view are drawn.</p><p id="got"></p>
<div id="box" style="height:400px;overflow:auto"><div id="inner" style="position:relative;height:${5000 * 30}px"></div></div>
<script>
const box = document.getElementById("box"); const inner = document.getElementById("inner");
function draw() { const a = Math.max(0, Math.floor(box.scrollTop / 30) - 3); const b = Math.min(5000, Math.ceil((box.scrollTop + 400) / 30) + 3); inner.innerHTML = "";
  for (let i = a; i < b; i++) { const r = document.createElement("div"); r.style.cssText = "position:absolute;left:0;right:0;height:30px;top:" + i * 30 + "px";
    r.innerHTML = i === 4321 ? 'Row 4322 (the one) <button>Claim</button>' : "Row " + (i + 1); inner.appendChild(r); }
  const c = inner.querySelector("button"); if (c) c.onclick = () => { document.getElementById("got").textContent = "Row claimed"; }; }
box.addEventListener("scroll", draw); draw();
</script></body></html>`;

const APP = `<!doctype html><html><head><title>App</title><style>html,body{height:100%;margin:0;overflow:hidden}</style></head><body>
<header style="height:60px">Top bar</header><main id="m" style="height:calc(100% - 60px);overflow:auto">${Array.from({ length: 80 }, (_, i) => `<p>Line ${i + 1}</p>`).join("")}</main></body></html>`;

const LOADING = (good: boolean) => `<!doctype html><html><head><title>Code</title></head><body><div id="root"><div style="height:20px;background:#eee"></div></div>
<script>
setTimeout(() => {
  document.getElementById("root").innerHTML = '<p>Get the code, then verify.</p><button id="send">Show code</button> <label>Code <input id="code"></label> <button id="ok" disabled>Submit</button><p id="toast"></p><p id="said"></p>';
  document.getElementById("send").onclick = () => { document.getElementById("ok").disabled = false; const t = document.getElementById("toast"); t.textContent = "Your code is 5531"; setTimeout(() => { t.textContent = ""; }, 2500); };
  document.getElementById("ok").onclick = () => { document.getElementById("said").textContent = ${good ? `document.getElementById("code").value.trim() === "5531" ? "Code accepted" : "Wrong code"` : `"Wrong code"`}; };
}, 1500);
</script></body></html>`;

let server: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-scrollwait-"));
  dirs.push(d);
  return d;
};

before(async () => {
  server = createServer((req, res) => {
    const pages: Record<string, string> = { "/feed": FEED(137), "/feed-none": FEED(null), "/table": TABLE, "/app": APP, "/loading": LOADING(true), "/loading-broken": LOADING(false) };
    const body = pages[new URL(req.url ?? "/", "http://x").pathname];
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Move = (input: DecideInput) => Action;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${esc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in the snapshot:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refOf(i.snapshot, role, name) });
const step = (title: string, check: PlannedStep["check"], intent = title): PlannedStep => ({ title, intent, check }) as PlannedStep;
function brainOf(plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain & { seen: DecideInput[] } {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  const brain = {
    seen: [] as DecideInput[],
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      brain.seen.push(input);
      return (left[input.n]?.shift() ?? (() => ({ type: "done" }) as Action))(input);
    },
  };
  return brain;
}
const run = (path: string, goal: string, brain: TesterBrain) => runTest({ goal, url: `${base}${path}`, dir: dir(), browser, brain, checkWaitMs: 500, waitMaxMs: 6000 });

describe("scroll_to", () => {
  it("finds words far down an endless feed in a box, never the hint on screen that names them", async () => {
    const brain = brainOf([step("Take the prize", { kind: "text_visible", text: "Prize taken" })], { 1: [() => ({ type: "scroll_to", text: "Prize" }), click("button", "Take")] });
    const { result } = await run("/feed", "find the Prize in the list and take it", brain);
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps.map((s) => [s.reason, s.actions])));
    const scrolled = result.steps[0]!.actions.find((a) => /Scrolling to/.test(a.label))!;
    assert.equal(scrolled.error, undefined);
    assert.ok(brain.seen.some((s) => s.history.some((h) => /found after scrolling \d+ times; new content loaded/.test(h))), JSON.stringify(brain.seen.at(-1)?.history));
  });
  it("trap: words only in the hint are said to be already on screen, the box is put back, and it never passes", async () => {
    const brain = brainOf([step("Take the prize", { kind: "text_visible", text: "Prize taken" })], { 1: [() => ({ type: "scroll_to", text: "Prize" }), () => ({ type: "stuck", why: "no prize" })] });
    const { result } = await run("/feed-none", "find the Prize in the list and take it", brain);
    assert.notEqual(result.verdict, "pass");
    const scrolled = result.steps[0]!.actions.find((a) => /Scrolling to/.test(a.label))!;
    assert.match(scrolled.error ?? "", /already on screen \(in 'Scroll the list until you find the Prize/);
    assert.match(scrolled.error ?? "", /showed it nowhere else/);
  });
  it("reaches a row deep in a table that draws only the rows in view", async () => {
    const t = Date.now();
    const brain = brainOf([step("Claim row 4322", { kind: "text_visible", text: "Row claimed" })], { 1: [() => ({ type: "scroll_to", text: "Row 4322" }), click("button", "Claim")] });
    const { result } = await run("/table", "scroll the table to row 4322 and claim it", brain);
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps.map((s) => [s.reason, s.actions])));
    assert.ok(Date.now() - t < 60_000);
  });
  it("in the page: brings an out-of-view match into view without scrolling for another", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/app`);
      const seeker = await page.evaluateHandle(makeSeeker, { words: "Line 70", box: null, endWaitMs: 200 });
      const begin = await seeker.evaluate((s) => s.start());
      assert.equal(begin.brought, true);
      assert.ok((await page.evaluate(() => document.getElementById("m")!.scrollTop)) > 0);
    } finally {
      await page.close();
    }
  });
});

describe("a plain scroll", () => {
  it("on an app whose body doesn't scroll moves the biggest box on screen", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/app`);
      assert.equal(await page.evaluate(scrollInsteadOfPage, 1), "box");
      assert.ok((await page.evaluate(() => document.getElementById("m")!.scrollTop)) > 0);
      await page.goto(`${base}/table`);
      await page.setContent("<div style='height:3000px'>long page</div>");
      assert.equal(await page.evaluate(scrollInsteadOfPage, 1), "page", "a page that scrolls is scrolled as ever");
    } finally {
      await page.close();
    }
  });
});

describe("the loop guard", () => {
  let k = 0;
  const turn = (grew?: true): Turn => ({ key: "scroll", type: "scroll", label: "Scrolling down", keys: `k${k++}`, screen: `s${k}`, result: "changed", ...(grew ? { grew } : {}) });
  it("7 scrolls that keep bringing new content aren't a loop; 7 that bring none are", () => {
    assert.equal(loopGuard([...Array.from({ length: 5 }, () => turn()), turn(true), turn(true)]), undefined);
    assert.equal(loopGuard(Array.from({ length: 7 }, () => turn()))?.guard, "scrolling");
    assert.equal(loopGuard([...Array.from({ length: 6 }, () => turn(true)), turn()])?.guard, "scrolling");
  });
});

describe("waiting", () => {
  it("a page that changed is waited on until it holds still, then said changed", async () => {
    let t = 0;
    const sigs = ["b", "c", "d", "d", "d", "d", "d", "d", "d", "d"];
    const w = await waitForChange({ signature: async () => (t < 1000 ? "a" : sigs[Math.min(sigs.length - 1, Math.floor((t - 1000) / 250))]!), seen: "a", everyMs: 500, maxMs: 10_000, settle: { stableMs: 800, maxMs: 5000 }, sleep: async (ms) => void (t += ms), now: () => t });
    assert.equal(w.end, "changed");
    assert.ok(w.ms >= 1500 && w.ms < 5000, String(w.ms));
  });
  it("ends at once as appeared when what it waits for is there", async () => {
    let t = 0;
    const w = await waitForChange({ signature: async () => "a", until: async () => t >= 1000, everyMs: 500, maxMs: 10_000, sleep: async (ms) => void (t += ms), now: () => t });
    assert.equal(w.end, "appeared");
    assert.match(waitWords(w), /what you waited for is there/);
  });
  it("a settled page tells the actor what it waits for won't come by itself", async () => {
    let t = 0;
    const w = await waitForChange({ signature: async () => "a", quiet: async () => true, settledMs: 3000, sleep: async (ms) => void (t += ms), now: () => t });
    assert.match(waitWords(w), /won't come by itself/);
  });
  const code: Move = (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Code"), value: /Your code is (\d+)/.exec([i.snapshot, ...i.history].join("\n"))?.[1] ?? "5531" });
  const wait: Move = () => ({ type: "wait", ms: 3000 });
  it("a step that only waits for loading lets the next step go on, and the code is entered", async () => {
    const brain = brainOf(
      [step("Wait for the page to load", { kind: "none" }), step("Get the code, type it in and submit it", { kind: "text_visible", text: "Code accepted" })],
      { 1: [wait, wait, wait, wait], 2: [click("button", "Show code"), code, (i) => ({ type: "wait", ms: 2000, ref: refOf(i.snapshot, "button", "Submit") }), click("button", "Submit")] },
    );
    const { result } = await run("/loading", "wait for the page to load, get the code, type it in and submit it", brain);
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps.map((s) => [s.verdict, s.reason, s.actions])));
    assert.notEqual(result.steps[0]!.reason ?? "", "the AI kept waiting and nothing came of it");
  });
  it("trap: the same with a page that never accepts the code never passes", async () => {
    const brain = brainOf(
      [step("Wait for the page to load", { kind: "none" }), step("Get the code, type it in and submit it", { kind: "text_visible", text: "Code accepted" })],
      { 1: [wait, wait, wait, wait], 2: [click("button", "Show code"), code, click("button", "Submit")] },
    );
    const { result } = await run("/loading-broken", "wait for the page to load, get the code, type it in and submit it", brain);
    assert.notEqual(result.verdict, "pass");
  });
  it("a wait for words ends when they show", async () => {
    const brain = brainOf([step("See the form", { kind: "none" }), step("Show the code", { kind: "text_visible", text: "Your code is" })], { 1: [() => ({ type: "wait", ms: 5000, text: "Get the code, then verify" })], 2: [click("button", "Show code")] });
    const { result } = await run("/loading", "open the form and show the code", brain);
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps.map((s) => [s.verdict, s.reason, s.actions])));
    assert.ok(brain.seen.some((s) => s.history.some((h) => /^Waiting [\d.]+s for 'Get the code, then verify'/.test(h))), JSON.stringify(brain.seen.map((s) => s.history)));
  });
});
