// Steadying steps that passed in one run and missed in the next (steady.ts), on our own small pages with
// a real browser and a scripted AI:
// - an endless feed many screens long, scrolled a screen at a time: after the second plain scroll down
//   the browser scrolls on for the check's words (a scroll_to), so the step doesn't run out of turns;
// - scroll_to for words a hint on screen also says, whose real match sits out of view down a box: found
//   and brought into view (it was never "already on screen");
// - scroll_to for words on screen that a sticky bar covers: put in the middle of their box, clear of it,
//   and the actor told when nothing covers them;
// - a check that held before the step, taken away by the step's own press (a tab that shows nothing) and
//   back only after the actor went back: its "done" is sent back once, and the step is decided on the tab;
//   said done again there after the step's own press, the tab's measure is a FAIL.
// None of this can make a pass more likely.
//   node --test cli/steady.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import { makeSeeker } from "../packages/scanner/src/tester/scrolling.ts";
import { namedIn } from "../packages/scanner/src/tester/fill.ts";
import { backProblem, checkWords, movesOnly, ownPressLost, sameView, seekInsteadOfScroll } from "../packages/scanner/src/tester/steady.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

/** A feed box that loads 20 more rows a short while after it is scrolled near its end; row 137 holds the prize. */
const FEED = `<!doctype html><html><head><title>Feed</title><style>body{margin:0}#feed{height:400px;overflow:auto;border:1px solid #ccc}.row{padding:14px;border-bottom:1px solid #eee}</style></head><body>
<p>Scroll until you find the prize, then collect it.</p><p id="got"></p>
<div id="feed"></div>
<script>
const feed = document.getElementById("feed");
let n = 0, loading = false;
const more = () => { for (let k = 0; k < 20 && n < 200; k++, n++) { const d = document.createElement("div"); d.className = "row"; d.innerHTML = n === 137 ? '<b>Prize</b> <button>Collect</button>' : 'Entry ' + (n + 1); feed.appendChild(d); } };
more();
feed.addEventListener("scroll", () => { if (loading || feed.scrollTop + feed.clientHeight < feed.scrollHeight - 150) return; loading = true; setTimeout(() => { more(); loading = false; }, 150); });
document.addEventListener("click", (e) => { if (e.target.textContent === "Collect") document.getElementById("got").textContent = "Prize collected"; });
</script></body></html>`;

/** A hint on screen names the button; the button itself sits at the end of a tall box, out of view. */
const HINT = `<!doctype html><html><head><title>Terms</title><style>body{margin:0}#box{height:300px;overflow:auto}</style></head><body>
<p>Scroll to the Agree button at the bottom and press it.</p>
<div id="box">${Array.from({ length: 30 }, (_, i) => `<p style="height:80px">Clause ${i + 1}</p>`).join("")}<button id="agree">Agree</button></div>
</body></html>`;

/** A box whose sticky footer, on top, covers a button that is on screen at the box's bottom. */
const COVERED = `<!doctype html><html><head><title>Covered</title><style>body{margin:0}#box{height:400px;overflow:auto;position:relative}#foot{position:sticky;bottom:0;height:90px;background:#222;color:#fff;z-index:5}</style></head><body>
<div id="box"><p style="height:330px">Terms</p><button id="ok" style="height:40px">Accept</button><p style="height:500px">More terms</p><div id="foot">Promo bar</div></div>
</body></html>`;

/** A shop that lists a product, and a saved tab that never lists what was saved. */
const TABS = `<!doctype html><html><head><title>Shop</title></head><body>
<nav><button id="shop">Shop</button> <button id="saved">Saved items</button> <button id="reload">Reload list</button></nav>
<main id="view"></main>
<script>
const view = document.getElementById("view");
const shop = () => { view.innerHTML = '<h2>Products</h2><p>Blue Mug</p>'; };
document.getElementById("shop").onclick = shop;
document.getElementById("reload").onclick = () => { view.innerHTML = '<p>Loading</p>'; setTimeout(shop, 900); };
document.getElementById("saved").onclick = () => { view.innerHTML = '<h2>Saved items</h2><p>Nothing saved yet.</p>'; };
shop();
</script></body></html>`;

/** A saved tab that takes a while to load its list (as a slow server does), with a sort button once loaded. */
const SLOW = `<!doctype html><html><head><title>Shop</title></head><body>
<nav><button id="shop">Shop</button> <button id="saved">Saved items</button></nav>
<main id="view"></main>
<script>
const view = document.getElementById("view");
const shop = () => { view.innerHTML = '<h2>Products</h2><p>Blue Mug</p>'; };
document.getElementById("shop").onclick = shop;
document.getElementById("saved").onclick = () => { view.innerHTML = '<p>Loading</p>'; setTimeout(() => { view.innerHTML = '<h2>Saved items</h2><button>Sort</button><p>Blue Mug</p>'; }, 1600); };
shop();
</script></body></html>`;

/** A saved tab that opens on an empty "Recent" view; its "All" view lists what was saved. */
const SUB = `<!doctype html><html><head><title>Shop</title></head><body>
<nav><button id="shop">Shop</button> <button id="saved">Saved items</button></nav>
<main id="view"></main>
<script>
const view = document.getElementById("view");
const shop = () => { view.innerHTML = '<h2>Products</h2><p>Blue Mug</p>'; };
document.getElementById("shop").onclick = shop;
document.getElementById("saved").onclick = () => { view.innerHTML = '<h2>Saved items</h2><button id="all">All</button><p>Nothing recent.</p>'; document.getElementById("all").onclick = () => { view.innerHTML = '<h2>Saved items: all</h2><p>Blue Mug</p>'; }; };
shop();
</script></body></html>`;

let server: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-steady-"));
  dirs.push(d);
  return d;
};

before(async () => {
  server = createServer((req, res) => {
    const pages: Record<string, string> = { "/feed": FEED, "/hint": HINT, "/tabs": TABS, "/covered": COVERED, "/slow": SLOW, "/sub": SUB };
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
const run = (path: string, goal: string, brain: TesterBrain) => runTest({ goal, url: `${base}${path}`, dir: dir(), browser, brain, checkWaitMs: 500, waitMaxMs: 3000 });
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in the snapshot:\n${snapshot.slice(-1500)}`);
  return m[1]!;
};

describe("the rules, without a page", () => {
  it("a plain scroll down after a scroll down seeks the check's words; anything else goes as asked", () => {
    const text = { kind: "text_visible", text: "Prize" } as const;
    const down = { type: "scroll", direction: "down" };
    assert.equal(seekInsteadOfScroll(down, text, [down], false), "Prize");
    assert.equal(seekInsteadOfScroll(down, text, [], false), undefined, "the first scroll is a look");
    assert.equal(seekInsteadOfScroll(down, text, [{ type: "click" }], false), undefined, "not after a press");
    assert.equal(seekInsteadOfScroll(down, text, [down], true), undefined, "a check that holds needs no seeking");
    assert.equal(seekInsteadOfScroll({ type: "scroll", direction: "up" }, text, [down], false), undefined, "never up");
    assert.equal(seekInsteadOfScroll(down, { kind: "url_contains", text: "/done" }, [down], false), undefined, "an address isn't on the page");
    assert.equal(seekInsteadOfScroll(down, { kind: "element_visible", role: "button", name: "Collect" }, [down], false), "Collect");
    assert.equal(checkWords({ kind: "text_visible", text: " ! " }), undefined, "words with no letter are no words to seek");
  });
  it("only presses and typing open another view; scrolls, hovers and scrolling keys don't", () => {
    const keys = new Set(["End", "PageDown"]);
    assert.equal(movesOnly({ type: "scroll" }, keys), true);
    assert.equal(movesOnly({ type: "press", key: "End" }, keys), true);
    assert.equal(movesOnly({ type: "press", key: "Enter" }, keys), false);
    assert.equal(movesOnly({ type: "click" }, keys), false);
    assert.match(backProblem('the page shows "Blue Mug"', "Clicking on 'Saved items'", "Nothing saved yet."), /already held when the step began, stopped holding after 'Clicking on 'Saved items''/);
    assert.match(backProblem("x", "y", "z"), /wrong turn .* say done again/, "a step that went on past a wrong turn may say done again");
  });
  it("a press is the step's own when the step's title or intent names its control", () => {
    const tab = { title: "Open the wishlist tab", intent: "Click the wishlist tab and check it lists the planner" };
    assert.equal(ownPressLost("Wishlist (1)", tab, namedIn), true);
    assert.equal(ownPressLost("Deals", tab, namedIn), false, "a control the step doesn't name may be a wrong turn");
    assert.equal(ownPressLost(undefined, tab, namedIn), false, "a press with no name is never the step's own");
    assert.equal(ownPressLost("  ", tab, namedIn), false);
    assert.equal(ownPressLost("Choose owner", { title: "Open the picker and look back", intent: "Open the owner picker, then go back to the form" }, namedIn), false, "a step that goes back itself is decided where it went back to");
    assert.equal(ownPressLost("Details", { title: "Open details", intent: "Open the details panel and close it again" }, namedIn), false);
  });
});

describe("the same view", () => {
  it("is the same address and nearly the same lines; anything unread is never the same", () => {
    const a = { url: "http://x/shop", lines: ["Shop", "Saved items", "Products", "Blue Mug"] };
    assert.equal(sameView(a, { ...a }), true);
    assert.equal(sameView(a, { url: "http://x/saved", lines: a.lines }), false, "another address");
    assert.equal(sameView(a, { url: a.url, lines: ["Shop", "Saved items", "Saved items: all", "Blue Mug"] }), false, "another view on the same address");
    assert.equal(sameView(a, undefined), false);
    const long = Array.from({ length: 40 }, (_, k) => `Line ${k}`);
    assert.equal(sameView({ url: "u", lines: long }, { url: "u", lines: [...long.slice(1), "12:01"] }), true, "a clock that ticked is the same view");
  });
});

describe("on the pages", () => {
  it("an endless feed scrolled a screen at a time: the browser scrolls on for the check's words, and the step passes", async () => {
    const brain = brainOf([step("Scroll to the prize", { kind: "element_visible", role: "button", name: "Collect" }, "Scroll the feed until the prize loads")], {
      1: Array.from({ length: 12 }, () => () => ({ type: "scroll", direction: "down" }) as Action),
    });
    const { result } = await run("/feed", "scroll the feed until the prize loads", brain);
    const s = result.steps[0]!;
    assert.equal(s.verdict, "passed", JSON.stringify([s.reason, s.actions]));
    assert.ok(s.actions.some((a) => /Scrolling to 'Collect'/.test(a.label) && !a.error), JSON.stringify(s.actions));
    assert.ok(s.actions.length <= 3, `found within the step's budget: ${JSON.stringify(s.actions)}`);
  });
  it("in the page: words a hint on screen says, whose real match is out of view down a box, are found and brought", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/hint`);
      const seeker = await page.evaluateHandle(makeSeeker, { words: "Agree", box: null, endWaitMs: 50 });
      const begin = await seeker.evaluate((s) => s.start());
      assert.equal(begin.inView, 1, "the hint is on screen");
      const r = await seeker.evaluate((s) => s.step());
      assert.equal(r.found, true, "the button down the box is new to the screen");
      const top = await page.evaluate(() => document.getElementById("box")!.scrollTop);
      assert.ok(top > 1500, `the box was scrolled to it (${top})`);
    } finally {
      await page.close();
    }
  });
  it("in the page: words on screen that a sticky bar covers are put in the middle of their box, clear of it", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/covered`);
      const covered = () => page.evaluate(() => { const b = document.getElementById("ok")!.getBoundingClientRect(); const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return t?.id !== "ok"; });
      assert.equal(await covered(), true, "the bar covers the button at first");
      const seeker = await page.evaluateHandle(makeSeeker, { words: "Accept", box: null, endWaitMs: 50 });
      const begin = await seeker.evaluate((s) => s.start());
      assert.equal(begin.brought, true, JSON.stringify(begin));
      assert.equal(await covered(), false, "now clear of the bar");
      const again = await (await page.evaluateHandle(makeSeeker, { words: "Accept", box: null, endWaitMs: 50 })).evaluate((s) => s.start());
      assert.equal(again.brought, false);
      assert.equal(again.covered, "", "on screen, and nothing covers it now");
    } finally {
      await page.close();
    }
  });
  it("a check that held before, gone on the tab the step opened, back only on the start page: done is sent back, and the step fails on the tab", async () => {
    const brain = brainOf([step("Open the saved tab", { kind: "text_visible", text: "Blue Mug" }, "Open the saved items tab and check it lists the Blue Mug")], {
      1: [
        (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Saved items") }),
        (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Shop") }),
        () => ({ type: "done" }),
        (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Saved items") }),
        () => ({ type: "stuck", why: "the saved tab says Nothing saved yet" }),
      ],
    });
    const { result } = await run("/tabs", "open the saved items tab and check it lists the Blue Mug", brain);
    assert.ok(brain.seen.some((i) => /already held when the step began/.test(i.problem ?? "")), "the done was sent back");
    assert.equal(result.steps[0]!.verdict, "failed", JSON.stringify([result.steps[0]!.reason, result.steps[0]!.actions]));
    assert.equal(result.verdict, "fail");
  });
  it("a check gone only for a moment while the page re-draws was not taken away: its done is not sent back", async () => {
    const brain = brainOf([step("Reload the list", { kind: "text_visible", text: "Blue Mug" }, "Reload the list and check it still lists the Blue Mug")], {
      1: [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Reload list") }), () => ({ type: "done" })],
    });
    await run("/tabs", "reload the list and check it still lists the Blue Mug", brain);
    assert.ok(!brain.seen.some((i) => /already held when the step began/.test(i.problem ?? "")), "no send-back for a re-draw");
  });
  it("said done again on the start page after the step's own press took the check away: FAIL, with what that press opened", async () => {
    const brain = brainOf([step("Open the saved tab", { kind: "text_visible", text: "Blue Mug" }, "Open the saved items tab and check it lists the Blue Mug")], {
      1: [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Saved items") }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Shop") }), () => ({ type: "done" }), () => ({ type: "done" })],
    });
    const { result } = await run("/tabs", "open the saved items tab and check it lists the Blue Mug", brain);
    assert.equal(brain.seen.filter((i) => /already held when the step began/.test(i.problem ?? "")).length, 1, "sent back once only");
    const s = result.steps[0]!;
    assert.equal(s.verdict, "failed", JSON.stringify([s.reason, s.actions]));
    assert.match(s.evidence?.found ?? "", /Nothing saved yet/, "what the saved tab showed is the evidence");
    assert.equal(result.verdict, "fail");
  });
  it("said done again after a wrong turn the step doesn't name: taken as before (no fail made by this rule)", async () => {
    const brain = brainOf([step("Look at the shop", { kind: "text_visible", text: "Blue Mug" }, "Check the shop lists the Blue Mug")], {
      1: [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Saved items") }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Shop") }), () => ({ type: "done" }), () => ({ type: "done" })],
    });
    const { result } = await run("/tabs", "check the shop lists the Blue Mug", brain);
    assert.equal(brain.seen.filter((i) => /already held when the step began/.test(i.problem ?? "")).length, 1, "sent back once only");
    assert.notEqual(result.steps[0]!.verdict, "failed");
    assert.notEqual(result.verdict, "fail", "a wrong turn fails nothing");
  });
  it("a view the step opened that loads slowly is not taken away: no send-back and no FAIL, whatever is pressed there", async () => {
    const brain = brainOf([step("Open the saved tab", { kind: "text_visible", text: "Blue Mug" }, "Open the saved items tab and check it lists the Blue Mug")], {
      1: [
        (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Saved items") }),
        () => ({ type: "wait", ms: 1500 }),
        (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Sort") }),
        () => ({ type: "done" }),
        () => ({ type: "done" }),
      ],
    });
    const { result } = await run("/slow", "open the saved items tab and check it lists the Blue Mug", brain);
    assert.ok(!brain.seen.some((i) => /already held when the step began/.test(i.problem ?? "")), "no send-back for a slow load");
    assert.notEqual(result.steps[0]!.verdict, "failed", JSON.stringify([result.steps[0]!.reason, result.steps[0]!.actions]));
  });
  it("a check back on another view the step's press led to (not the start view): no send-back and no FAIL", async () => {
    const brain = brainOf([step("Open the saved tab", { kind: "text_visible", text: "Blue Mug" }, "Open the saved items tab and check it lists the Blue Mug")], {
      1: [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Saved items") }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "All") }), () => ({ type: "done" }), () => ({ type: "done" })],
    });
    const { result } = await run("/sub", "open the saved items tab and check it lists the Blue Mug", brain);
    assert.ok(!brain.seen.some((i) => /already held when the step began/.test(i.problem ?? "")), "the All view isn't where the step began");
    assert.notEqual(result.steps[0]!.verdict, "failed", JSON.stringify([result.steps[0]!.reason, result.steps[0]!.actions]));
  });
});
