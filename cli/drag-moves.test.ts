// Hard moves: a thing dragged into a drop zone, a card dragged between a board's columns,
// as Playwright practice does it: a real pointer sequence onto a point of the drop place the pointer
// really reaches; the browser's own drag events (one DataTransfer) only when that changed nothing on an
// HTML5 draggable, and dropped only where the page takes it; what the drop did said to the actor (the
// words of the box it landed in), and a press that put words on the page said with them. A drag goal
// judged by the AI passes only when every drag was measured landing in its box; never otherwise.
// Our own small local pages; no outside network.
//   node --test cli/drag-moves.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { dropSaid, html5Drop, landedIn } from "../packages/scanner/src/tester/drag.ts";
import { reachProblem } from "../packages/scanner/src/tester/act.ts";
import { changeOf, newWordLines, type Snapshot } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { MoveTally, movedThings, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { failedLine } from "../packages/scanner/src/tester/waitfor.ts";
import { actOf, onlyMoved } from "../packages/scanner/src/tester/proof.ts";

describe("what a drop and a press are said to have done", () => {
  it("landedIn: the thing's words show in the box after and not before; never from too few letters", () => {
    assert.equal(landedIn("Banana", "Drop here", "Banana"), true);
    assert.equal(landedIn("Fix  payment\nbug", "DONE\nEmpty", "DONE\nFix payment bug"), true);
    assert.equal(landedIn("Banana", "Banana", "Banana\nCherry"), false, "already there before");
    assert.equal(landedIn("Cherry", "Banana", "Banana"), false, "not there after");
    assert.equal(landedIn("A", "", "A"), false, "too short to show anything");
    assert.equal(landedIn("Banana", undefined, "Banana"), false, "the box couldn't be read before");
  });
  it("dropSaid: the box's words, how it was dropped, or that nothing changed", () => {
    assert.match(dropSaid(true, "pointer", "Banana\nCherry"), /^the page changed; where it was dropped now reads: "Banana Cherry"$/);
    assert.match(dropSaid(true, "events", ""), /drag events \(a pointer drag changed nothing\)/);
    assert.match(dropSaid(false, "pointer", "x"), /^nothing on the page changed/);
  });
  it("reachProblem: covered, off screen, not shown; nothing for a point it reaches", () => {
    assert.equal(reachProblem({ fx: 0.5, fy: 0.5 }, "where it goes"), undefined);
    assert.equal(reachProblem(undefined, "where it goes"), undefined);
    assert.match(reachProblem({ covered: "Promo" }, "where it goes")!, /where it goes is covered by 'Promo'/);
    assert.match(reachProblem({ offscreen: true }, "where it goes")!, /off screen/);
    assert.match(reachProblem({ hidden: true }, "the thing to drag")!, /isn't visible/);
  });
  it("MoveTally: every drag landed, or not; a drag by pixels never counts as landed; other actions don't count", () => {
    const drag = { type: "drag" } as CachedAction;
    const t = new MoveTally();
    assert.equal(t.allLanded(), false, "no drag at all");
    t.count({ done: { type: "click" } as CachedAction });
    t.count({ done: drag, landed: true });
    assert.equal(t.allLanded(), true);
    t.count({ done: { type: "drag_at" } as CachedAction });
    assert.equal(t.allLanded(), false);
    const typed = new MoveTally();
    typed.count({ done: { type: "fill" } as CachedAction });
    typed.count({ done: drag, landed: true });
    assert.equal(typed.allLanded(), false, "a value typed too: a record made, which a landing can't vouch for");
    assert.equal(movedThings([{ type: "fill" }, { type: "drag" }] as CachedAction[]), true);
    assert.equal(movedThings([{ type: "click" }] as CachedAction[]), false);
  });
  it("newWordLines: only new lines of words, never controls, notes or bare roles", () => {
    const a = '  main\n      [e4] link "Back"\n      paragraph: Move the card\n      [e19] button "Submit board"\n  alert';
    const b = '(open now: the focused button "Submit board")\n  main\n      [e4] link "Back"\n      paragraph: Move the card\n      [e19] button "Submit board" [focused]\n      paragraph: Board matches the goal\n      [e30] button "Undo"\n  alert';
    assert.deepEqual(newWordLines(a, b), ["Board matches the goal"]);
    assert.deepEqual(newWordLines(a, a), []);
  });
  it("changeOf: a press that only moved the focus but put words on the page says them, and isn't a failed try", () => {
    const look = (text: string, words: string, focused?: string): Snapshot => ({ url: "http://x/", title: "", text, refs: new Map(), keys: `${words}${focused ?? ""}`, allRefs: new Set(), hidden: 0, open: [], usable: new Set(["e19"]), screen: "s", words, ...(focused ? { focused } : {}) });
    const before = look('  main\n      [e19] button "Submit board"', "w1");
    const after = look('  main\n      [e19] button "Submit board" [focused]\n      paragraph: Board matches the goal', "w2", '[e19] button "Submit board" [focused]');
    const said = changeOf(before, after);
    assert.match(said, /focus moved to \[e19\] button "Submit board" \[focused\]; new words on the page: "Board matches the goal"$/);
    assert.equal(failedLine(`Clicking on 'Submit board' button ${said}`), false);
    // Only the focus moved (the words are the same): still the failed try it was.
    const same = look('  main\n      [e19] button "Submit board" [focused]', "w1", '[e19] button "Submit board" [focused]');
    assert.equal(failedLine(`Clicking on 'Submit board' button ${changeOf(before, same)}`), true);
  });
});

describe("onlyMoved: when a measured drop may stand for the write", () => {
  const dragA = actOf(1, { type: "drag", target: { role: "listitem", name: "Card A" } });
  const submit = actOf(2, { type: "click", target: { role: "button", name: "Submit board" } });
  it("drags and a plain press: only moved", () => {
    assert.equal(onlyMoved("Move Card A to Done and submit the board", [dragA, submit]), true);
  });
  it("TRAP no drag at all: never", () => {
    assert.equal(onlyMoved("Submit the board", [submit]), false);
  });
  it("TRAP a delete goal, even with no quoted name to count: never", () => {
    assert.equal(onlyMoved("Drag Card A to Done, then delete it", [dragA, submit]), false);
  });
  it("TRAP a delete-like press in the run: never", () => {
    assert.equal(onlyMoved("Tidy the board", [dragA, actOf(2, { type: "click", target: { role: "button", name: "Remove card" } })]), false);
  });
  it("TRAP something typed, ticked or uploaded too, strong or weak: never", () => {
    assert.equal(onlyMoved("Move Card A to Done and add a note", [dragA, actOf(2, { type: "fill", value: "Ship it", target: { role: "textbox", name: "Note" } }), submit]), false);
    assert.equal(onlyMoved("Move Card A to Done and set points", [dragA, actOf(2, { type: "fill", value: "5", target: { role: "textbox", name: "Points" } }), submit]), false);
    assert.equal(onlyMoved("Move Card A and tick urgent", [dragA, actOf(2, { type: "check", target: { role: "checkbox", name: "Urgent" } })]), false);
    assert.equal(onlyMoved("Move Card A and attach a file", [dragA, actOf(2, { type: "upload", value: "a.png", target: { role: "button", name: "Attach" } })]), false);
  });
});

// ---------------------------------------------------------------------------------------------
// The pages.

const DND = (takes: boolean) => `<!doctype html><html><head><title>Drag and drop</title></head><body>
<p>Drag Banana into the dropzone, then Cherry. Leave Apple alone.</p>
<div style="display:flex;gap:12px">${["Apple", "Banana", "Cherry"].map((n) => `<div class="item" draggable="true" data-name="${n}" style="padding:12px;border:1px solid #ccc">${n}</div>`).join("")}</div>
<div class="dropzone" style="margin-top:20px;min-height:120px;border:2px dashed #ccc;display:flex;gap:8px;align-items:center;justify-content:center"><span id="empty">Drop items here</span></div>
<p id="msg"></p>
<script>
const zone = document.querySelector(".dropzone");
const order = ["Banana", "Cherry"];
const got = [];
for (const it of document.querySelectorAll(".item")) it.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", it.dataset.name); });
${takes ? `zone.addEventListener("dragover", (e) => e.preventDefault());` : ""}
zone.addEventListener("drop", (e) => {
  e.preventDefault();
  const name = e.dataTransfer.getData("text/plain");
  if (!name) return;
  document.getElementById("empty")?.remove();
  if (name !== order[got.length]) { got.length = 0; zone.innerHTML = ""; document.getElementById("msg").textContent = "Wrong order, starting over"; return; }
  got.push(name);
  const s = document.createElement("span"); s.textContent = name; zone.appendChild(s);
  for (const it of document.querySelectorAll(".item")) if (it.dataset.name === name) { it.draggable = false; it.style.opacity = "0.3"; }
  if (got.length === order.length) document.getElementById("msg").textContent = "Dropped in the right order";
});
</script></body></html>`;

// A board moved by pointer events only (no HTML5 drag): the drop column is where the pointer lets go.
const BOARD = (covered: boolean) => `<!doctype html><html><head><title>Board</title></head><body>
<p>Move Card A to Done, then press Submit board.</p>
<div style="display:flex;gap:12px">${["Todo", "Done"].map((c) => `<div class="col" data-col="${c}" style="flex:1;min-height:220px;border:1px solid #ccc;padding:12px"><p>${c}</p>${c === "Todo" ? `<div class="card" style="padding:10px;border:1px solid #999;touch-action:none;user-select:none">Card A</div>` : ""}</div>`).join("")}</div>
<button id="submit">Submit board</button>
<p id="msg"></p>
${covered ? `<div style="position:fixed;left:50%;top:0;width:50%;height:100%;background:rgba(255,255,255,0.9)">Promo banner</div>` : ""}
<script>
let drag = null;
document.addEventListener("pointerdown", (e) => { const c = e.target.closest(".card"); if (c) drag = { c, x: e.clientX, y: e.clientY, on: false }; });
document.addEventListener("pointermove", (e) => { if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) drag.on = true; });
document.addEventListener("pointerup", (e) => {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.on) return;
  for (const col of document.querySelectorAll(".col")) { const r = col.getBoundingClientRect(); if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { col.appendChild(d.c); break; } }
});
document.getElementById("submit").addEventListener("click", () => {
  const done = document.querySelector('[data-col="Done"]');
  document.getElementById("msg").textContent = done.textContent.includes("Card A") ? "Board matches the goal" : "Not yet";
});
</script></body></html>`;

const PAGES: Record<string, string> = { dnd: DND(true), refuses: DND(false), board: BOARD(false), covered: BOARD(true) };

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-drag-"));
  dirs.push(d);
  return d;
};

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const key = new URL(req.url ?? "/", "http://x").pathname.slice(1);
    if (key in PAGES) {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(PAGES[key]);
    }
    res.writeHead(404);
    res.end("no");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Move = (input: DecideInput) => Action;
const done: Move = () => ({ type: "done" }) as Action;
const drag = (text: string, to: string): Move => () => ({ type: "drag", ref: "", text, to }) as Action;

async function go(path: string, goal: string, plan: PlannedStep[], moves: Move[], judge?: (claim: string) => JudgeAnswer) {
  const left = [...moves];
  const histories: string[][] = [];
  const brain: TesterBrain = {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      histories.push([...input.history]);
      return (left.shift() ?? done)(input);
    },
    ...(judge ? { judge: async (i: { claim: string }) => judge(i.claim) } : {}),
  };
  const r = await runTest({ goal, url: `${origin}/${path}`, dir: tmp(), browser, brain, checkWaitMs: 800, noMedia: true });
  return { ...r, history: histories.at(-1) ?? [], histories };
}
const dump = (r: { result: { steps: unknown[] } }) => JSON.stringify(r.result.steps.map((s) => { const { actions: _a, ...rest } = s as { actions: unknown }; return rest; }), null, 1);

describe("drags on real pages", () => {
  it("an HTML5 drop zone: the first by its words, the next by the box's own name once its words are gone (not the hint that mentions it); judged, every drop measured landing: PASS", async () => {
    const plan: PlannedStep[] = [
      { title: "Drag Banana", intent: "Drag Banana into the dropzone.", check: { kind: "none" } },
      { title: "Drag Cherry", intent: "Drag Cherry into the dropzone after Banana.", check: { kind: "judged", claim: "The page says the items were dropped in the right order." } },
    ];
    const judge = (): JudgeAnswer => ({ reasoning: "The page says so.", evidence: ["Dropped in the right order"], verdict: "holds" });
    const r = await go("dnd", "Drag the items into the dropzone in order", plan, [drag("Banana", "Drop items here"), done, drag("Cherry", "dropzone"), done], judge);
    assert.equal(r.result.verdict, "pass", dump(r));
    const all = r.histories.flat().join("\n");
    assert.match(all, /Dragging 'Banana' onto 'Drop items here': the page changed; where it was dropped now reads: "Banana"/);
    assert.match(all, /Dragging 'Cherry' onto 'dropzone': the page changed; where it was dropped now reads: "Banana Cherry"/);
  });

  it("the browser's drag events: dropped only where the page takes the dragover, with the item's data", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/dnd`);
      const zone = await page.locator(".dropzone").elementHandle();
      assert.equal(await page.locator('[data-name="Banana"]').evaluate(html5Drop, { to: zone!, fx: 0.5, fy: 0.5 }), true);
      assert.equal(await page.locator(".dropzone").innerText(), "Banana");
      await page.goto(`${origin}/refuses`);
      const no = await page.locator(".dropzone").elementHandle();
      assert.equal(await page.locator('[data-name="Banana"]').evaluate(html5Drop, { to: no!, fx: 0.5, fy: 0.5 }), false, "a zone that doesn't take the dragover gets no drop");
      assert.equal(await page.locator(".dropzone").innerText(), "Drop items here");
    } finally {
      await page.close();
    }
  });

  it("a pointer-driven board: the card dragged onto the column by its title, then Submit board, whose words are said: PASS", async () => {
    const plan: PlannedStep[] = [
      { title: "Move Card A", intent: "Drag Card A into Done.", check: { kind: "none" } },
      { title: "Submit", intent: "Press Submit board.", check: { kind: "judged", claim: "The page confirms the board matches the goal." } },
    ];
    const submit: Move = (i) => ({ type: "click", ref: /\[(e\d+)\] button "Submit board"/.exec(i.snapshot)![1]! }) as Action;
    const judge = (): JudgeAnswer => ({ reasoning: "The page says so.", evidence: ["Board matches the goal"], verdict: "holds" });
    const r = await go("board", "Move Card A to Done and submit the board", plan, [drag("Card A", "Done"), done, submit, done], judge);
    assert.equal(r.result.verdict, "pass", dump(r));
    const all = r.histories.flat().join("\n");
    assert.match(all, /Dragging 'Card A' onto 'Done': the page changed; where it was dropped now reads: "Done Card A"/);
    assert.match(all, /Clicking on 'Submit board' button → focus moved to [^\n]*; new words on the page: "Board matches the goal"/);
  });

  it("TRAP a drop place covered by a fixed banner: not dragged, said why; nothing moved", async () => {
    const plan: PlannedStep[] = [{ title: "Move Card A", intent: "Drag Card A into Done.", check: { kind: "text_visible", text: "Board matches the goal" } }];
    const r = await go("covered", "Move Card A to Done", plan, [drag("Card A", "Done"), () => ({ type: "stuck", why: "covered" }) as Action]);
    assert.notEqual(r.result.verdict, "pass", dump(r));
    assert.match(r.histories.flat().join("\n"), /didn't drag: where it goes is covered by 'Promo banner'/);
  });

  it("TRAP a judged drag goal passes only when every drag was measured landing: a zone that never takes it stays NOT SURE whatever the judge says", async () => {
    const plan: PlannedStep[] = [{ title: "Drag Banana", intent: "Drag Banana into the dropzone.", check: { kind: "judged", claim: "Banana sits in the dropzone." } }];
    const yes = (): JudgeAnswer => ({ reasoning: "It is there.", evidence: ["Drag Banana into the dropzone, then Cherry. Leave Apple alone."], verdict: "holds" });
    const bad = await go("refuses", "Drag Banana into the dropzone", plan, [drag("Banana", "Drop items here"), done], yes);
    assert.equal(bad.result.verdict, "not_sure", dump(bad));
    assert.match(bad.histories.flat().join("\n"), /nothing on the page changed: it wasn't taken there/);
    const good = await go("dnd", "Drag Banana into the dropzone", plan, [drag("Banana", "Drop items here"), done], () => ({ reasoning: "The dropzone holds Banana.", evidence: ["Banana"], verdict: "holds" }));
    assert.equal(good.result.verdict, "pass", dump(good));
  });
});
