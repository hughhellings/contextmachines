// A window the page opens is followed by everything that watches the run, not only by what the actor
// sees: a tab slow to load is waited for before the next look, and its console, failed requests and
// saves join the app log and the write proof. On our own small local pages with a scripted actor (no AI).
// The traps: watchers unbind from every tab they listened on (a Proxy for the shown tab would unbind
// from the wrong one), and a window the guard leaves open is never waited on for long.
//   node --test cli/tabs-follow.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { attachAppLog } from "../packages/scanner/src/tester/applog.ts";
import { popupSettled } from "../packages/scanner/src/tester/act.ts";
import { WriteWatch } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { blankWindowAddress, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { networkWatch } from "../packages/scanner/src/tester/waitfor.ts";
import { Tabs } from "../packages/scanner/src/tester/widgets.ts";

const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-tabs-follow-"));
  dirs.push(d);
  return d;
};

const SLOW_MS = 4500;
const PAGES: Record<string, string> = {
  "/start": `<!doctype html><title>Start</title><main><p>Open the report in a new tab.</p><button id="o">Open report</button><button id="l">Log here</button></main>
<script>
document.getElementById("o").onclick = () => { window.open("/slow-report", "_blank"); };
document.getElementById("l").onclick = () => { console.error("first tab says hello"); };
</script>`,
  "/slow-report": `<!doctype html><title>Report</title><main><h1>Report</h1><button id="s">Save report</button><p id="r"></p></main>
<script>
document.getElementById("s").onclick = async () => { console.error("report tab broke a little"); const r = await fetch("/save", { method: "POST", body: "x" }); document.getElementById("r").textContent = r.ok ? "Report saved" : "Not saved"; };
</script>`,
  "/plain": `<!doctype html><title>Plain</title><p>plain</p>`,
  // A plain link to a new tab (no script opens it), and a form on the first tab that needs what it shows.
  "/link": `<!doctype html><title>Link</title><main><a href="/code" target="_blank">Get your code</a><label>Code <input id="c"></label><button id="v">Verify</button><p id="m"></p></main>
<script>document.getElementById("v").onclick = () => { document.getElementById("m").textContent = document.getElementById("c").value === "K-2291" ? "Code accepted" : "Wrong code"; };</script>`,
  // A window the page writes itself (window.open("") then document.write): its address stays about:blank.
  "/written": `<!doctype html><title>Written</title><main><button id="o">Show code</button><label>Code <input id="c"></label><button id="v">Verify</button><p id="m"></p></main>
<script>
document.getElementById("o").onclick = () => { const w = window.open("", "_blank"); w.document.write("<title>Code</title><h1>Your code is Q-7310</h1>"); w.document.close(); };
document.getElementById("v").onclick = () => { document.getElementById("m").textContent = document.getElementById("c").value === "Q-7310" ? "Code accepted" : "Wrong code"; };
</script>`,
  "/code": `<!doctype html><title>Your code</title><main><h1>Your code is K-2291</h1><p>Code accepted elsewhere is not this page.</p></main>`,
  // A window to another site (never loaded: the guard stops it before it goes, and nothing resolves .invalid).
  "/away": `<!doctype html><title>Away</title><main><button id="a">Open partner</button></main>
<script>document.getElementById("a").onclick = () => { window.open("http://partner.invalid/landing", "_blank"); };</script>`,
};

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain & { seen: DecideInput[] } {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  let waits = 0;
  const brain = {
    seen: [] as DecideInput[],
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      brain.seen.push(input);
      const m = left[input.n]?.shift() ?? { type: "done" };
      const a = typeof m === "function" ? m(input) : m;
      if ("ref" in a && a.ref === "e9999" && waits++ < 6) {
        left[input.n]!.unshift(m);
        return { type: "wait", ms: 500 };
      }
      return a;
    },
  };
  return brain as TesterBrain & { seen: DecideInput[] };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name) });

let browser: Browser;
let site: Server;
let base = "";
let saves = 0;
before(async () => {
  browser = await launch();
  site = createServer((q, r) => {
    const path = (q.url ?? "/").split("?")[0]!;
    if (path === "/save") {
      saves++;
      r.writeHead(200, { "content-type": "application/json" });
      r.end("{}");
      return;
    }
    const page = PAGES[path];
    const send = () => {
      r.writeHead(page ? 200 : 404, { "content-type": "text/html" });
      r.end(page ?? "no");
    };
    // A page that takes longer than an action's settle (3 s) to answer, as a cold dev server does.
    if (path === "/slow-report") setTimeout(send, SLOW_MS);
    else send();
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((ok) => site?.close(ok));
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const why = (r: { steps: { reason?: string; actions: unknown }[] }) => JSON.stringify(r.steps.map((s) => [s.reason, s.actions]));

describe("a new tab, followed by the whole run", () => {
  it("a tab slow to load is waited for: the next look is of it, and its console and save join the log", async () => {
    saves = 0;
    const brain = scripted(
      [step("Open the report", { kind: "none" }, "Click Open report"), step("Save the report", { kind: "text_visible", text: "Report saved" }, "In the report tab, click Save report")],
      { 1: [click("button", "Open report")], 2: [click("button", "Save report")] },
    );
    const { result } = await runTest({ url: `${base}/start`, dir: dir(), browser, checkWaitMs: 1500, goal: "open the report in its new tab and save it", brain, noMedia: true });
    assert.equal(result.verdict, "pass", why(result));
    assert.equal(saves, 1);
    const firstLook = brain.seen.find((s) => s.n === 2);
    assert.ok(firstLook?.snapshot.includes("Save report"), "the first look after the click is of the new tab, not the old one");
    assert.match(brain.seen.flatMap((s) => s.history).join("\n"), /opened a new window/);
    const log = result.log ?? [];
    assert.ok(log.some((e) => e.kind === "console" && /report tab broke a little/.test(e.text)), `the new tab's console is in the app log: ${JSON.stringify(log)}`);
    assert.ok(log.some((e) => e.kind === "write" && /\/save/.test(e.url ?? "")), "the new tab's save is in the app log");
  });
});

describe("a link that opens a new tab, then back to the first", () => {
  it("the link's tab is shown and read; switch_tab 1 goes back, and the first tab's form and check are of the first tab", async () => {
    const brain = scripted(
      [step("Get the code", { kind: "text_visible", text: "Your code is" }, "Click Get your code"), step("Enter it back", { kind: "text_visible", text: "Code accepted" }, "Go back to the first tab, enter the code and verify")],
      { 1: [click("link", "Get your code")], 2: [{ type: "switch_tab", value: "1" }, (i) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", "Code"), value: "K-2291" }), click("button", "Verify")] },
    );
    const { result } = await runTest({ url: `${base}/link`, dir: dir(), browser, checkWaitMs: 1500, goal: "get the code from its tab and enter it back on the first", brain, noMedia: true });
    assert.equal(result.verdict, "pass", why(result));
    const second = brain.seen.filter((s) => s.n === 2);
    assert.ok(second[0]?.snapshot.includes("Your code is K-2291"), "the first look after the link is of the new tab");
    assert.ok(second.some((s) => s.snapshot.includes("Verify")), "after switch_tab 1 the look is of the first tab");
  });
  it("trap: a check the first tab does not meet is not met by text in the other tab", async () => {
    const brain = scripted(
      [step("Get the code", { kind: "text_visible", text: "Your code is" }, "Click Get your code"), step("Enter it back", { kind: "text_visible", text: "Code accepted" }, "Go back to the first tab, enter the code and verify")],
      // A wrong code: the first tab says "Wrong code"; only the other tab's text has the words "Code accepted".
      { 1: [click("link", "Get your code")], 2: [{ type: "switch_tab", value: "1" }, (i) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", "Code"), value: "K-0000" }), click("button", "Verify")] },
    );
    const { result } = await runTest({ url: `${base}/link`, dir: dir(), browser, checkWaitMs: 1500, goal: "get the code from its tab and enter it back on the first", brain, noMedia: true });
    assert.notEqual(result.verdict, "pass", `the other tab's text passed the first tab's check: ${why(result)}`);
  });
});

describe("an address check in a window the page wrote itself (about:blank)", () => {
  const plan = (first: Check, last: Check) => [step("Show the code", first, "Click Show code and read the code in the new tab"), step("Enter it back", last, "Go back to the first tab, enter the code and verify")];
  const moves = (code: string) => ({ 1: [click("button", "Show code")], 2: [{ type: "switch_tab", value: "1" } as Action, (i: DecideInput) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", "Code"), value: code }) as Action, click("button", "Verify")] });
  it("on a step on the way it can't be measured there: passed weak, and the next step's check decides", async () => {
    const brain = scripted(plan({ kind: "url_contains", text: "code" }, { kind: "text_visible", text: "Code accepted" }), moves("Q-7310"));
    const { result } = await runTest({ url: `${base}/written`, dir: dir(), browser, checkWaitMs: 1500, goal: "show the code in its tab and enter it back on the first", brain, noMedia: true });
    assert.equal(result.verdict, "pass", why(result));
    assert.match(result.steps[0]!.weak ?? "", /about:blank/);
  });
  it("trap: the next step's check still decides: a wrong code is not a pass", async () => {
    const brain = scripted(plan({ kind: "url_contains", text: "code" }, { kind: "text_visible", text: "Code accepted" }), moves("Q-0000"));
    const { result } = await runTest({ url: `${base}/written`, dir: dir(), browser, checkWaitMs: 1500, goal: "show the code in its tab and enter it back on the first", brain, noMedia: true });
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("trap: on the last step, an address that stayed blank is not passed", async () => {
    const brain = scripted([step("Show the code", { kind: "url_contains", text: "code" }, "Click Show code")], { 1: [click("button", "Show code")] });
    const { result } = await runTest({ url: `${base}/written`, dir: dir(), browser, checkWaitMs: 1500, goal: "show the code in its tab", brain, noMedia: true });
    assert.notEqual(result.verdict, "pass", why(result));
  });
});

describe("blankWindowAddress: only an address check, on the way, in a kept window at about:blank", () => {
  const base0 = { kind: "url_contains", last: false, keptWindow: true, shownUrl: "about:blank", check: "the address contains \"x\"" };
  it("is said for that case", () => assert.match(blankWindowAddress(base0) ?? "", /next steps' checks decide/));
  it("refused: the last step, the first tab, a real address, another kind of check", () => {
    assert.equal(blankWindowAddress({ ...base0, last: true }), undefined);
    assert.equal(blankWindowAddress({ ...base0, keptWindow: false }), undefined);
    assert.equal(blankWindowAddress({ ...base0, shownUrl: "http://127.0.0.1/code" }), undefined);
    assert.equal(blankWindowAddress({ ...base0, kind: "text_visible" }), undefined);
  });
});

describe("refused: a window to another site is not kept, followed or waited on", () => {
  it("trap: the click that opens it ends quickly, no tab is shown, and the run still looks at the first tab", async () => {
    const brain = scripted([step("Open the partner", { kind: "text_visible", text: "Partner landing" }, "Click Open partner")], { 1: [click("button", "Open partner")] });
    const t = Date.now();
    const { result } = await runTest({ url: `${base}/away`, dir: dir(), browser, checkWaitMs: 1500, goal: "open the partner page", brain, noMedia: true });
    const took = Date.now() - t;
    const said = brain.seen.flatMap((s) => s.history).join("\n");
    assert.doesNotMatch(said, /shown now as tab/, "an off-site window is never kept as a tab");
    assert.notEqual(result.verdict, "pass", `an off-site window is not a pass: ${why(result)}`);
    assert.ok(took < 15_000, `the run took ${took} ms: an off-site window must not add the 10 s new-window wait`);
  });
});

describe("watchers follow every tab and let go of every tab", () => {
  it("the app log, the network wait and the write proof hear a kept window, and stop() unbinds both tabs", async () => {
    const context = await browser.newContext();
    try {
      const first = await context.newPage();
      await first.goto(`${base}/plain`);
      const tabs = new Tabs(first);
      let step = 1;
      const log = attachAppLog(tabs.page, { step: () => step, at: () => 0 });
      const net = networkWatch(tabs.page);
      const writes = new WriteWatch(tabs.page, () => true);
      tabs.each((p) => {
        log.add?.(p);
        net.add(p);
        writes.add(p);
      });
      const second = await context.newPage();
      await second.goto(`${base}/plain`);
      tabs.add(second, "Plain");
      writes.begin(0);
      await second.evaluate(() => console.error("from the second tab"));
      await second.evaluate(async () => void (await fetch("/save", { method: "POST", body: "x" })));
      writes.end();
      assert.ok(log.entries().some((e) => e.text.includes("from the second tab")), "the second tab's console is heard");
      assert.ok(writes.list.some((w) => w.path === "/save"), "the second tab's save is a write");
      // Back on the first tab: it is still heard, and a stop while it is shown unbinds the other too.
      assert.equal(tabs.switchTo("1"), undefined);
      await first.evaluate(() => console.error("from the first tab"));
      assert.ok(log.entries().some((e) => e.text.includes("from the first tab")));
      step = 2;
      log.stop();
      net.stop();
      writes.stop();
      await second.evaluate(() => console.error("after stop, second"));
      await first.evaluate(() => console.error("after stop, first"));
      assert.equal(log.forStep(2).length, 0, "nothing heard after stop, from either tab");
      // each() on a run that already kept a window calls it for that window too.
      const seen: Page[] = [];
      tabs.each((p) => seen.push(p));
      assert.deepEqual(seen, [second]);
    } finally {
      await context.close();
    }
  });
});

describe("a window an action opened is waited for, briefly", () => {
  const fake = (o: { closedAfter?: number; loadAfter?: number }) => {
    const t0 = Date.now();
    return {
      isClosed: () => o.closedAfter !== undefined && Date.now() - t0 >= o.closedAfter,
      waitForLoadState: () => new Promise<void>((ok) => void setTimeout(ok, o.loadAfter ?? 0).unref()),
    } as unknown as Page;
  };
  const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  it("is done once the window is kept as a tab", async () => {
    const p = fake({ loadAfter: 5000 });
    const kept = new Set<Page>();
    setTimeout(() => kept.add(p), 300);
    const t = Date.now();
    assert.equal(await popupSettled([p], { has: (x) => kept.has(x!) }, 10_000, wait), true);
    assert.ok(Date.now() - t < 2000);
  });
  it("is done once the window is closed (followed in the first tab)", async () => {
    const t = Date.now();
    assert.equal(await popupSettled([fake({ closedAfter: 200, loadAfter: 5000 })], { has: () => false }, 10_000, wait), true);
    assert.ok(Date.now() - t < 2000);
  });
  it("trap: a window the guard leaves open (a sign-in window) is not waited on for long once loaded", async () => {
    const t = Date.now();
    await popupSettled([fake({ loadAfter: 100 })], { has: () => false }, 10_000, wait);
    assert.ok(Date.now() - t < 2500, `waited ${Date.now() - t} ms`);
  });
  it("trap: never longer than its most", async () => {
    const t = Date.now();
    assert.equal(await popupSettled([fake({ loadAfter: 60_000 })], { has: () => false }, 600, wait), false);
    assert.ok(Date.now() - t < 1500);
  });
});
