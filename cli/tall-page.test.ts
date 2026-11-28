// Seeing and scrolling on a tall page, on our own small pages with a real browser and a scripted AI:
// the notes box sits below a long, heavy page inside an inner scroll panel. The box the step names (or has
// filled) is always in the page outline, even off screen and past the room; the "cut" line names the
// hidden form fields; the next step's first look has the full room only when an earlier look cut form
// fields; scroll_to finds a box by its placeholder, aria-label or label, and words only whole ("Save" is
// never "Saved"), putting the boxes back when it finds nothing; a plain scroll moves the panel, and with
// the pointer left over an open drawer, the page, never the drawer. None of this can make a pass more likely.
//   node --test cli/tall-page.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { compact, namedBy, SNAPSHOT_CHARS } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import { makeSeeker, scrollInsteadOfPage, wheelSpot, wholeWords } from "../packages/scanner/src/tester/scrolling.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const rows = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => `<div class="row"><span>Record number ${from + k + 1} with its details</span> <button>Open record ${from + k + 1}</button></div>`).join("");

/** The page body is a little taller than the screen (30px); the panel holds the heavy page and, at its end, the notes box. */
const TALL = (fields: boolean) => `<!doctype html><html><head><title>Records</title><style>body{margin:0}#panel{height:calc(100vh - 30px);overflow:auto}header{height:60px}</style></head><body>
<header><h1>Records</h1><span id="said"></span></header>
<div id="panel">${rows(0, 250)}
${fields ? `<h2>Notes</h2><textarea id="notes" placeholder="Invoice notes go here"></textarea><p id="state">Saved</p>
<label for="ref">Reference code of the record you are looking at</label> <input id="ref"> <input aria-label="Hidden extra field for the whole record">` : `<p>The middle.</p>`}
${rows(250, 500)}</div>
<script>
const n = document.getElementById("notes");
document.addEventListener("click", (e) => { if (e.target.matches(".row button")) document.getElementById("said").textContent = "Opened " + e.target.textContent.replace("Open ", ""); });
if (n) n.addEventListener("input", () => { document.getElementById("state").textContent = "Notes kept: " + n.value; });
</script></body></html>`;

/** A long page that scrolls, with an open drawer on the right that scrolls by itself. */
const DRAWER = `<!doctype html><html><head><title>Drawer</title><style>body{margin:0}#bar{position:fixed;top:0;left:0;background:#fff}#drawer{position:fixed;right:0;top:40px;width:300px;height:400px;overflow:auto;background:#eee}</style></head><body>
<div id="bar"><span id="moved">Nothing moved yet</span></div>
<div style="height:5000px;padding-top:50px">${Array.from({ length: 100 }, (_, i) => `<p>Page line ${i + 1}</p>`).join("")}</div>
<div id="drawer"><button id="pin">Pin the drawer</button>${Array.from({ length: 80 }, (_, i) => `<p>Drawer item ${i + 1}</p>`).join("")}</div>
<script>
const said = (w) => { const m = document.getElementById("moved"); if (!m.textContent.includes(w)) m.textContent = (m.textContent === "Nothing moved yet" ? "" : m.textContent + "; ") + w; };
addEventListener("scroll", () => said("Page moved"));
document.getElementById("drawer").addEventListener("scroll", () => said("Drawer moved"));
</script></body></html>`;

let server: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-tallpage-"));
  dirs.push(d);
  return d;
};

before(async () => {
  server = createServer((req, res) => {
    const pages: Record<string, string> = { "/tall": TALL(true), "/tall-plain": TALL(false), "/drawer": DRAWER };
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

describe("whole words", () => {
  it("'Save' never matches 'Saved', and words match whole across spaces, case aside", () => {
    const save = wholeWords("Save");
    assert.equal(save.test("Saved"), false);
    assert.equal(save.test("Saved just now"), false);
    assert.equal(save.test("Unsaved"), false);
    assert.equal(save.test("Save"), true);
    assert.equal(save.test("press save, then go"), true);
    assert.equal(wholeWords("invoice  notes").test("Your Invoice notes here"), true);
    assert.equal(wholeWords("$5 (off)").test("take $5 (off) now"), true, "signs and brackets are taken as they are");
    assert.equal(wholeWords("note").test("notes"), false);
  });
  it("a box is named by the step only by a whole word that says something", () => {
    assert.equal(namedBy("Invoice notes go here", "Add notes to the invoice"), true);
    assert.equal(namedBy("Notes", "Add a note"), false, "not part of a word");
    assert.equal(namedBy("Enter text here", "Enter the text"), false, "filler words alone name nothing");
    assert.equal(namedBy("", "anything"), false);
  });
});

describe("the outline", () => {
  const button = (k: number) => `  - button "Open record ${k} with its details" [ref=e${k + 2}] [box=0,${2000 + k * 40},200,30]`;
  // The boxes in the middle of a long page: neither its start nor its end, which are kept when there is room.
  const heavy = (extra: string[]) => ['- main [ref=e1]:', ...Array.from({ length: 350 }, (_, k) => button(k)), ...extra, ...Array.from({ length: 350 }, (_, k) => button(k + 350))].join("\n");
  const vp = { width: 1280, height: 800 };
  it("keeps the text box the step names and a filled one, off screen and past the room; the cut line lists the hidden fields", () => {
    const yaml = heavy(['  - textbox "Invoice notes go here" [ref=e900] [box=0,40000,200,30]', '  - textbox "Title" [ref=e901] [box=0,40100,200,30]: Kick-off call', '  - textbox "Hidden extra field for the whole record" [ref=e902] [box=0,40200,200,30]', '  - checkbox "Starred as one of the records to look at" [ref=e903] [box=0,40300,20,20]']);
    const c = compact(yaml, (x) => x, SNAPSHOT_CHARS, [], { viewport: vp, keepFor: "Add notes to the invoice" });
    assert.ok(c.refs.has("e900") && c.text.includes('[e900] textbox "Invoice notes go here"'), "the box the step names is there");
    assert.ok(c.refs.has("e901"), "a filled box is there");
    assert.ok(!c.refs.has("e902"), "an empty box the step doesn't name is cut as ever");
    assert.match(c.text, /among them form fields: text box "Hidden extra field for the whole record", checkbox "Starred as one of the records to look at"\)$/);
    assert.deepEqual(c.cutFields, ['text box "Hidden extra field for the whole record"', 'checkbox "Starred as one of the records to look at"']);
    const without = compact(yaml, (x) => x, SNAPSHOT_CHARS, [], { viewport: vp });
    assert.ok(!without.refs.has("e900"), "without the step's words, it is cut as before");
    const cut = compact(yaml, (x) => x, SNAPSHOT_CHARS, [], { viewport: vp, restCap: 4000, keepFor: "Add notes" });
    assert.ok(cut.refs.has("e900"), "kept in a second look's shorter room too");
    assert.match(cut.text, /cut short after your first look in this step: \d+ more elements not shown, among them form fields: [^;]+; scroll if what you need isn't here\)$/);
  });
  it("a page cut with no form fields among what is cut says so as before, with no list", () => {
    const c = compact(heavy([]), (x) => x, SNAPSHOT_CHARS, [], { viewport: vp });
    assert.match(c.text, /^\(\d+ more elements on this page are not shown\)$/m);
    assert.equal(c.cutFields, undefined);
  });
});

describe("on the tall page", () => {
  it("the notes box is in the outline; scroll_to by its placeholder brings it; the step fills it", async () => {
    const brain = brainOf([step("Write in the notes box", { kind: "text_visible", text: "Notes kept: hello" }, "Type hello in the notes box")], {
      1: [() => ({ type: "scroll_to", text: "Invoice notes go here" }), (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Invoice notes go here"), value: "hello" })],
    });
    const { result } = await run("/tall", "write hello in the notes box", brain);
    assert.match(brain.seen[0]!.snapshot, /textbox "Invoice notes go here"/, "in the first look, though far down the panel");
    const scrolled = result.steps[0]!.actions.find((a) => /Scrolling to/.test(a.label));
    assert.ok(scrolled && scrolled.error === undefined, JSON.stringify(result.steps[0]!.actions));
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps.map((s) => [s.reason, s.actions])));
  });
  it("in the page: scroll_to finds a box by placeholder, label and aria-label; 'Save' never finds 'Saved'; not found, the boxes are put back", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/tall`);
      const top = () => page.evaluate(() => document.getElementById("panel")!.scrollTop);
      for (const words of ["Invoice notes go here", "Reference code", "hidden extra field"]) {
        await page.evaluate(() => (document.getElementById("panel")!.scrollTop = 0));
        const seeker = await page.evaluateHandle(makeSeeker, { words, box: null, endWaitMs: 100 });
        assert.equal((await seeker.evaluate((s) => s.start())).brought, true, words);
        assert.ok((await top()) > 1000, words);
      }
      await page.evaluate(() => (document.getElementById("panel")!.scrollTop = 0));
      const save = await page.evaluateHandle(makeSeeker, { words: "Save", box: null, endWaitMs: 50 });
      const begin = await save.evaluate((s) => s.start());
      assert.equal(begin.brought, false, "'Saved' is no match for 'Save'");
      assert.equal(begin.inView, 0);
      let r: { found?: true; done?: true } = {};
      for (let k = 0; k < 200 && !r.found && !r.done; k++) r = await save.evaluate((s) => s.step());
      assert.equal(r.found, undefined);
      await save.evaluate((s) => s.restore());
      assert.equal(await top(), 0, "put back");
    } finally {
      await page.close();
    }
  });
  it("the tester's scroll_to that finds nothing puts the panel back and says so", async () => {
    // "Note" is in "Notes" (the heading), never whole.
    const brain = brainOf([step("Find the Note heading", { kind: "text_visible", text: "Note heading found" })], { 1: [() => ({ type: "scroll_to", text: "Note" }), () => ({ type: "stuck", why: "no such heading" })] });
    const { result } = await run("/tall", "find the Note heading", brain);
    assert.notEqual(result.verdict, "pass");
    const scrolled = result.steps[0]!.actions.find((a) => /Scrolling to/.test(a.label))!;
    assert.match(scrolled.error ?? "", /didn't find 'Note'.*put back where it was/);
  });
  it("a plain scroll moves the panel (the page moves only a few pixels)", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/tall`);
      assert.equal(await page.evaluate(scrollInsteadOfPage, 1), "box");
      assert.ok((await page.evaluate(() => document.getElementById("panel")!.scrollTop)) > 100);
      assert.equal(await page.evaluate(() => document.scrollingElement!.scrollTop), 0);
    } finally {
      await page.close();
    }
  });
});

describe("the next step's first look", () => {
  const plan = [step("Open record 1", { kind: "text_visible", text: "Opened record 1" }), step("Open record 2", { kind: "text_visible", text: "Opened record 2" })];
  const open = (k: number): Move => (i) => ({ type: "click", ref: refOf(i.snapshot, "button", `Open record ${k}`) });
  const moves = () => ({ 1: [open(1)], 2: [open(2)] });
  const firstOf = (brain: { seen: DecideInput[] }, n: number) => brain.seen.find((s) => s.n === n)?.snapshot ?? "";
  it("has the full room when the earlier look cut form fields", async () => {
    const brain = brainOf(plan, moves());
    const { result } = await run("/tall", "look at the records twice", brain);
    assert.match(firstOf(brain, 1), /among them form fields/);
    assert.ok(firstOf(brain, 2), `the second step was asked: ${JSON.stringify(result.steps.map((s) => [s.verdict, s.reason, s.actions]))}`);
    assert.doesNotMatch(firstOf(brain, 2), /cut short after your first look/);
  });
  it("is cut short as before when nothing cut was a form field", async () => {
    const brain = brainOf(plan, moves());
    await run("/tall-plain", "look at the records twice", brain);
    assert.doesNotMatch(firstOf(brain, 1), /form fields/);
    assert.match(firstOf(brain, 2), /cut short after your first look/);
  });
});

describe("a plain scroll with a drawer open", () => {
  it("in the page: the spot for the wheel is over the page, never the drawer or the bar", async () => {
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 1000, height: 700 });
      await page.goto(`${base}/drawer`);
      const spot = await page.evaluate(wheelSpot);
      assert.ok(spot);
      assert.equal(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)!.closest("#drawer, #bar")), spot), false);
    } finally {
      await page.close();
    }
  });
  it("after a click in the drawer, the scroll moves the page, not the drawer", async () => {
    const brain = brainOf([step("Pin the drawer and scroll down", { kind: "text_visible", text: "Page moved" })], {
      1: [(i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Pin the drawer") }), () => ({ type: "scroll", direction: "down" })],
    });
    const { result } = await run("/drawer", "pin the drawer and scroll the page down", brain);
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps.map((s) => [s.reason, s.actions])));
    const last = brain.seen.at(-1)?.snapshot ?? "";
    assert.doesNotMatch(last, /Drawer moved/, last.slice(0, 400));
  });
});
