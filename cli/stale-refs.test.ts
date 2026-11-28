// Stale element numbers and the loop guards. A page that draws itself again between the look and the
// press (a list a timer rebuilds in another order), an embedded page its own page writes (srcdoc), and
// an AI that names a number the look doesn't have: the run looks again and asks again, a few times,
// instead of ending NOT SURE at once. A step that asks for one thing done N times isn't a loop. The
// traps hold: a record drawn in another's place, and a delete-like button, are never pressed by a
// look that no longer matches; an AI that keeps naming numbers that aren't there still ends the step.
//   node --test cli/stale-refs.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { observe, ownerAddress } from "../packages/scanner/src/tester/observe.ts";
import { refind } from "../packages/scanner/src/tester/act.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { loopGuard, MAX_REF_MISSES, missingRef, refMissProblem, repeatsAsked, runTest, type Turn } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

// ---------------------------------------------------------------------------------------------
// The rules.

describe("how many times a step asks for one thing", () => {
  it("reads numbers and words, and nothing else", () => {
    assert.equal(repeatsAsked("Click Tap me 3 times"), 3);
    assert.equal(repeatsAsked("press the plus button five times"), 5);
    assert.equal(repeatsAsked("Click it twice"), 2);
    assert.equal(repeatsAsked("tap Next x4"), 4);
    assert.equal(repeatsAsked("Click it 3 more times"), 3);
    assert.equal(repeatsAsked("Open the menu and choose Settings"), undefined);
    assert.equal(repeatsAsked("Click it 1 time"), undefined, "once is no repeat");
    assert.equal(repeatsAsked("Click it 500 times"), undefined, "more than 20 isn't allowed past the guard");
    assert.equal(repeatsAsked("Sometimes it opens a dialog"), undefined);
  });
});

const turn = (key: string, keys = "p", o: Partial<Turn> = {}): Turn => ({ key, type: "click", label: `Clicking on '${key}'`, keys, screen: "s", result: "no change", ...o });

describe("the loop guard, with a step that asks for a repeat", () => {
  it("the same press on a page that shows no count: that many and a margin, then it stops", () => {
    const five = Array.from({ length: 5 }, () => turn("plus"));
    assert.equal(loopGuard(five.slice(0, 3))?.guard, "repeat", "without a count asked, 3 is a loop");
    assert.equal(loopGuard(five, { repeats: 5 }), undefined, "5 asked: 5 is the step");
    assert.equal(loopGuard(Array.from({ length: 7 }, () => turn("plus")), { repeats: 5 }), undefined, "and a margin of 2");
    assert.ok(loopGuard(Array.from({ length: 8 }, () => turn("plus")), { repeats: 5 }), "more than that is a loop again");
  });
  it("a repeat whose presses couldn't be done (covered, gone) is still a loop", () => {
    const covered = Array.from({ length: 3 }, () => turn("plus", "p", { result: "covered" }));
    assert.ok(loopGuard(covered, { repeats: 5 }));
    const gone = Array.from({ length: 3 }, () => turn("plus", "p", { result: "stale" }));
    assert.ok(loopGuard(gone, { repeats: 5 }));
  });
  it("other actions that change nothing still stall, and cycles are still cycles", () => {
    assert.equal(loopGuard([turn("a"), turn("b"), turn("c")], { repeats: 5 })?.guard, "stalled");
    assert.equal(loopGuard([turn("a", "1"), turn("b", "2"), turn("a", "1"), turn("b", "2")], { repeats: 3 })?.guard, "cycle");
  });
  it("a press that changes the page each time (a count going up) is never a loop, asked or not", () => {
    assert.equal(loopGuard([turn("plus", "1", { result: "changed" }), turn("plus", "2", { result: "changed" }), turn("plus", "3", { result: "changed" }), turn("plus", "4", { result: "changed" })]), undefined);
  });
});

describe("a number the look didn't have", () => {
  const refs = new Map([["e3", { ref: "e3", role: "button", name: "Save", nth: 0 }]]);
  it("is found in the action's ref or drop target, not in words", () => {
    assert.equal(missingRef({ type: "click", ref: "e12" }, { refs }), "e12");
    assert.equal(missingRef({ type: "fill", ref: "f2e4", value: "x" }, { refs }), "f2e4");
    assert.equal(missingRef({ type: "click", ref: "e3" }, { refs }), undefined);
    assert.equal(missingRef({ type: "drag", ref: "e3", to: "e40" }, { refs }), "e40");
    assert.equal(missingRef({ type: "drag", ref: "e3", to: "Done column" }, { refs }), undefined);
    assert.equal(missingRef({ type: "done" }, { refs }), undefined);
  });
  it("the AI is told the page was looked at again, what it was, and a real number to use", () => {
    const said = refMissProblem("e12", { role: "button", name: "Apply" }, { refs });
    assert.match(said, /"e12" isn't an element on the page now/);
    assert.match(said, /button "Apply" in an earlier look/);
    assert.match(said, /like e3/);
    assert.doesNotMatch(refMissProblem("e9", undefined, { refs }), /earlier look/);
  });
});

describe("a frame the page writes is the page's own", () => {
  const frame = (url: string, parent: unknown = null) => ({ url: () => url, parentFrame: () => parent }) as unknown as Parameters<typeof ownerAddress>[0];
  it("srcdoc and about:blank take their parent's address, up the chain; others keep their own", () => {
    const top = frame("http://shop.test/checkout");
    assert.equal(ownerAddress(frame("about:srcdoc", top)), "http://shop.test/checkout");
    assert.equal(ownerAddress(frame("about:blank", frame("about:srcdoc", top))), "http://shop.test/checkout");
    const ad = frame("https://ads.example/slot", top);
    assert.equal(ownerAddress(frame("about:srcdoc", ad)), "https://ads.example/slot", "a written frame inside an advert is the advert's");
    assert.equal(ownerAddress(frame("https://pay.example/card", top)), "https://pay.example/card");
    assert.equal(ownerAddress(frame("about:srcdoc")), "", "no parent: no address");
  });
});

// ---------------------------------------------------------------------------------------------
// Through the run, on our own pages.

/** Rows in an order that changes: every 400 ms by a timer, or (auto false) only when the test calls redraw(). */
const ROTATE = (button: string, decoy: string, done: string, auto = true) => `<!doctype html><html><body>
<h1>Rows</h1><p id="p">Progress: 0 / 3</p><div id="list"></div><p id="msg"></p>
<script>
let gen = 0, progress = 0;
function draw() {
  const list = document.getElementById("list");
  list.innerHTML = "";
  for (let pos = 0; pos < 5; pos++) {
    const row = (pos + gen) % 5;
    const div = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = "Slot " + (pos + 1) + " ";
    const b = document.createElement("button");
    b.textContent = row === 2 ? ${JSON.stringify(button)} : ${JSON.stringify(decoy)};
    b.onclick = () => {
      if (row === 2) { progress++; document.getElementById("p").textContent = "Progress: " + progress + " / 3"; if (progress >= 3) document.getElementById("msg").textContent = ${JSON.stringify(done)}; }
      else { progress = 0; document.getElementById("p").textContent = "Progress: 0 / 3"; }
    };
    div.append(label, b);
    list.append(div);
  }
}
draw();
window.redraw = () => { gen++; draw(); };
${auto ? "setInterval(window.redraw, 400);" : ""}
</script></body></html>`;

/** One record shown at a time, a new one every 400 ms (or, auto false, when the test calls redraw()), with its own Approve button. */
const RECORDS_PAGE = (auto = true) => `<!doctype html><html><body><h1>Queue</h1><div id="r"></div><p id="msg"></p>
<script>
let n = 1;
function draw() {
  const r = document.getElementById("r");
  r.innerHTML = "";
  const name = document.createElement("span");
  name.textContent = "Invoice " + n + " ";
  const b = document.createElement("button");
  b.textContent = "Approve";
  const mine = n;
  b.onclick = () => { document.getElementById("msg").textContent = "Approved invoice " + mine; };
  r.append(name, b);
}
draw();
window.redraw = () => { n++; draw(); };
${auto ? "setInterval(window.redraw, 400);" : ""}
</script></body></html>`;
const RECORDS = RECORDS_PAGE();

const FRAMES = `<!doctype html><html><body><h1>Coupon</h1>
<iframe id="a" srcdoc="<p>Your code: OAK-77</p>"></iframe>
<iframe id="b" srcdoc="<input id=c placeholder='Code' aria-label='Code'><button id=go>Use code</button><script>document.getElementById('go').onclick=function(){parent.postMessage(document.getElementById('c').value,'*')}</script>"></iframe>
<p id="msg"></p>
<script>window.addEventListener("message", (e) => { document.getElementById("msg").textContent = e.data === "OAK-77" ? "Code accepted" : "Wrong code"; });</script>
</body></html>`;

const PLAIN = `<!doctype html><html><body><h1>Form</h1><button onclick="document.getElementById('m').textContent='Sent ok'">Go</button><p id="m"></p></body></html>`;

/** A list scrolled inside the page: what is on screen moves, the page holds the same. */
const SCROLLER = `<!doctype html><html><body><h1>Terms</h1><div id="box" style="height:200px;overflow:auto;border:1px solid">${Array.from({ length: 40 }, (_, k) => `<p>Clause ${k + 1}</p>`).join("")}<button onclick="document.getElementById('m').textContent='Terms accepted'">Accept</button></div><p id="m"></p></body></html>`;

const PAGES: Record<string, string> = { "/rotate": ROTATE("Tap me", "Decoy", "All three"), "/rotate-once": ROTATE("Tap me", "Decoy", "All three", false), "/rotate-run": ROTATE("Tap me", "Decoy", "All three", false), "/rotate-delete": ROTATE("Delete", "Keep", "Deleted three"), "/rotate-delete-once": ROTATE("Delete", "Keep", "Deleted three", false), "/records": RECORDS, "/records-once": RECORDS_PAGE(false), "/frames": FRAMES, "/plain": PLAIN, "/scroller": SCROLLER };

let browser: Browser;
let server: Server;
let base = "";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-stale-refs-"));
  dirs.push(d);
  return d;
};

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const page = PAGES[new URL(req.url ?? "/", "http://x").pathname];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    res.end(page ?? "no");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Move = (input: DecideInput) => Action | Promise<Action>;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function refOf(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${esc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in the snapshot:\n${snapshot.slice(0, 3000)}`);
  return m[1]!;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A press on the element named in this look, answered late: by then the list has drawn itself again. */
const lateClick = (role: string, name: string, ms = 700): Move => async (i) => {
  const ref = refOf(i.snapshot, role, name);
  await sleep(ms);
  return { type: "click", ref };
};
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });

function scripted(plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain & { asks: DecideInput[] } {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  const brain = {
    asks: [] as DecideInput[],
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      brain.asks.push(input);
      const m = left[input.n]?.shift();
      return m ? m(input) : { type: "done" };
    },
  };
  return brain;
}

const run = (path: string, goal: string, brain: TesterBrain) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 1500, goal, brain, noMedia: true });
const why = (r: Awaited<ReturnType<typeof run>>) => JSON.stringify(r.result.steps.map((s) => [s.verdict, s.reason, s.actions]));

describe("through the run", { concurrency: 3 }, () => {
  it("a list rebuilt in another order between the look and the press: the one 'Tap me' is pressed where it is now, 3 times", async () => {
    const goal = "click the Tap me button 3 times";
    // As the AI does: press it again until the page says it is done. Between each look and its press the list is
    // drawn once more in another order (the run's own page is told to, so no machine is too slow to race a timer).
    // Its own address, opened by no other test here, so the page found is the run's and no other test's.
    const page = () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url() === `${base}/rotate-run`);
    let stale = 0;
    const redrawnClick: Move = async (i) => {
      if (/All three/.test(i.snapshot)) return { type: "done" };
      const ref = refOf(i.snapshot, "button", "Tap me");
      const at = page();
      assert.ok(at, "the run's page is open");
      await at.evaluate("redraw()");
      // The ref the press is given is stale on the run's own page: the press can only land through a refind.
      if ((await at.locator(`aria-ref=${ref}`).count()) === 0) stale++;
      return { type: "click", ref };
    };
    const brain = scripted([step("Click Tap me 3 times", { kind: "text_visible", text: "All three" })], { 1: Array.from({ length: 8 }, () => redrawnClick) });
    const r = await run("/rotate-run", goal, brain);
    assert.equal(r.result.verdict, "pass", why(r));
    const landed = r.result.steps[0]!.actions.filter((a) => !a.error).length;
    assert.equal(landed, 3, "three presses landed, on Tap me (a decoy would have reset the count)");
    assert.ok(stale >= 3, `every press was given a ref drawn away since the look (${stale} stale of ${landed} landed)`);
  });

  it("trap: refind by the look finds a moved 'Tap me', never a moved delete-like button, never a record drawn in another's place", async () => {
    const found = async (path: string, name: string) => {
      const page = await browser.newPage();
      try {
        await page.goto(`${base}${path}`);
        await page.waitForTimeout(100);
        const look = await observe(page);
        const t = [...look.refs.values()].find((x) => x.role === "button" && x.name === name)!;
        assert.ok(t, `${name} is numbered`);
        // Drawn again once between the look and the refind, by the test (no timer to race on a slow machine).
        await page.evaluate("redraw()");
        assert.equal(await page.locator(`aria-ref=${t.ref}`).count(), 0, "drawn again since the look");
        return Boolean(await refind(page, { ...t, look: look.keys }));
      } finally {
        await page.close();
      }
    };
    assert.equal(await found("/rotate-once", "Tap me"), true);
    assert.equal(await found("/rotate-delete-once", "Delete"), false, "a delete-like control needs the same row");
    assert.equal(await found("/records-once", "Approve"), false, "another record: not the look");
  });

  it("trap: another record drawn in the old one's place: its Approve is never pressed", async () => {
    const brain = scripted([step("Approve the invoice", { kind: "text_visible", text: "Approved invoice" })], { 1: [lateClick("button", "Approve"), lateClick("button", "Approve")] });
    const r = await run("/records", "approve the invoice shown", brain);
    assert.notEqual(r.result.verdict, "pass", why(r));
    assert.ok(r.result.steps[0]!.actions.every((a) => a.error), "no press landed");
  });

  it("frames the page writes (srcdoc) are numbered: the code is read in one and typed into the other", async () => {
    const brain = scripted([step("Use the code from the first frame in the second", { kind: "text_visible", text: "Code accepted" })], {
      1: [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Code"), value: "OAK-77" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Use code") })],
    });
    const r = await run("/frames", "read the code in one frame and use it in the other", brain);
    assert.equal(r.result.verdict, "pass", why(r));
  });

  it("an off-site frame's written frame stays words only", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/frames`);
      await page.waitForTimeout(300);
      const s = await observe(page, (x) => x, undefined, undefined, { onSite: () => false });
      assert.ok(![...s.refs.keys()].some((r) => r.startsWith("f")), [...s.refs.keys()].join(" "));
      const on = await observe(page, (x) => x, undefined, undefined, { onSite: (u) => u.startsWith(base) });
      assert.ok([...on.refs.values()].some((t) => t.role === "textbox" && t.name === "Code" && t.frame), "on the site, the written frame's box is numbered");
    } finally {
      await page.close();
    }
  });

  it("a number the look didn't have is asked again on a fresh look, and the step goes on", async () => {
    const brain = scripted([step("Press Go", { kind: "text_visible", text: "Sent ok" })], { 1: [() => ({ type: "click", ref: "e99" }), () => ({ type: "click", ref: "e98" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Go") })] });
    const r = await run("/plain", "press Go", brain);
    assert.equal(r.result.verdict, "pass", why(r));
    assert.match(brain.asks[1]!.problem ?? "", /looked at again/);
  });

  it("an AI that keeps naming numbers that aren't there still ends the step, not sure, after a few asks", async () => {
    const bad: Move = () => ({ type: "click", ref: "e99" });
    const brain = scripted([step("Press Go", { kind: "text_visible", text: "Sent ok" })], { 1: Array.from({ length: 20 }, () => bad) });
    const r = await run("/plain", "press Go", brain);
    assert.equal(r.result.verdict, "not_sure", why(r));
    assert.match(r.result.steps[0]!.reason ?? "", /couldn't be used/);
    assert.equal(brain.asks.length, MAX_REF_MISSES + 2, "a few more asks, then it ends");
  });

  it("a step that only scrolls, going round on a page that already shows its check: the check decides, and the next step runs", async () => {
    const scroll: Move = () => ({ type: "scroll_to", text: "Accept" });
    const brain = scripted([step("Scroll to the Accept button", { kind: "text_visible", text: "Clause 40" }), step("Press Accept", { kind: "text_visible", text: "Terms accepted" })], {
      1: Array.from({ length: 8 }, () => scroll),
      2: [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Accept") })],
    });
    const r = await run("/scroller", "scroll to Accept and press it", brain);
    assert.equal(r.result.verdict, "pass", why(r));
    assert.ok(r.result.steps[0]!.actions.some((a) => /kept scrolling, but the check already holds/.test(a.label)), why(r));
  });

  it("trap: a step that only scrolls, whose check doesn't hold, is still stopped, not passed", async () => {
    const scroll: Move = () => ({ type: "scroll_to", text: "Accept" });
    const brain = scripted([step("Scroll to the Accept button", { kind: "text_visible", text: "Clause 99" }), step("Press Accept", { kind: "text_visible", text: "Terms accepted" })], { 1: Array.from({ length: 8 }, () => scroll) });
    const r = await run("/scroller", "scroll to Accept and press it", brain);
    assert.notEqual(r.result.verdict, "pass", why(r));
    assert.notEqual(r.result.steps[0]!.verdict, "passed", why(r));
  });

  it("a scroll-only step with no check, on the way to a step with one: the next step runs; as the last step, never a pass", async () => {
    let k = 0;
    const scroll: Move = () => (k++ % 2 ? { type: "press", key: "End" } : { type: "scroll_to", text: "Accept" });
    const on = scripted([step("Scroll to the Accept button", { kind: "none" }), step("Press Accept", { kind: "text_visible", text: "Terms accepted" })], { 1: Array.from({ length: 8 }, () => scroll), 2: [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Accept") })] });
    const r = await run("/scroller", "scroll to Accept and press it", on);
    assert.equal(r.result.verdict, "pass", why(r));
    const last = scripted([step("Scroll to the Accept button", { kind: "none" })], { 1: Array.from({ length: 8 }, () => scroll) });
    // A plan whose last step has no check isn't run at all (the plan rules), so it can't pass this way.
    await assert.rejects(run("/scroller", "scroll to the Accept button", last), /must have a real check/);
  });

  it("a scroll inside a list that moves what is on screen is said as a change, not 'no change'", async () => {
    const brain = scripted([step("Scroll to Accept and press it", { kind: "text_visible", text: "Terms accepted" })], {
      1: [() => ({ type: "scroll_to", text: "Accept" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Accept") })],
    });
    const r = await run("/scroller", "scroll to Accept and press it", brain);
    assert.equal(r.result.verdict, "pass", why(r));
    const line = brain.asks[1]!.history.at(-1) ?? "";
    assert.doesNotMatch(line, /no change on the page/, line);
  });
});
