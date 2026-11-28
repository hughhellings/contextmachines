// A menu that opens only on hover, whose name is drawn as plain words: no role, no pointer cursor, its
// opening only in script (mouseenter), so no look ever gives it a number. A person's test reaches it with
// getByText('Account').hover(); the actor does the same with hover {text} (or names the words where the
// number goes). The pointer then stays there, so the submenu it opened is still open for the next hover and
// click. The rules hold: words several things show are never guessed between, words inside a sentence
// aren't a menu's name, and a hover by words meets the deny list as any hover does.
//   node --test cli/hover-words.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { hoverWords, shownWords } from "../packages/scanner/src/tester/act.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { actionProblem, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { actionFrom } from "./test-command.ts";

// ---------------------------------------------------------------------------------------------
// The rules.

describe("a hover named by words", () => {
  const refs = new Map([["e3", { ref: "e3", role: "button", name: "Save", nth: 0 }]]);
  it("is its text, or a ref that is no number, only when the look has no such ref", () => {
    assert.equal(hoverWords({ type: "hover", ref: "", text: "Account" }, refs), "Account");
    assert.equal(hoverWords({ type: "hover", ref: "Account" }, refs), "Account");
    assert.equal(hoverWords({ type: "hover", ref: " My  account " }, refs), "My account");
    assert.equal(hoverWords({ type: "hover", ref: "e3", text: "Account" }, refs), undefined, "a number the look has wins");
    assert.equal(hoverWords({ type: "hover", ref: "e13", text: "Account" }, refs), "Account", "a number gone since: its words");
    assert.equal(hoverWords({ type: "hover", ref: "e13" }, refs), undefined, "a number gone, no words: looked at again as ever");
    assert.equal(hoverWords({ type: "click", ref: "Account" }, refs), undefined, "only hover: nothing is pressed by words");
    assert.equal(hoverWords({ type: "hover", target: { role: "item", name: "Account", nth: 0 } }), undefined, "a saved hover has its target");
    assert.equal(hoverWords({ type: "hover", ref: "", text: "x".repeat(81) }, refs), undefined, "a sentence is no menu name");
  });
  it("is an action the loop takes; a click by words still isn't", () => {
    assert.equal(actionProblem({ type: "hover", ref: "", text: "Account" }, { refs }), undefined);
    assert.equal(actionProblem({ type: "hover", ref: "Account" }, { refs }), undefined);
    assert.match(actionProblem({ type: "hover", ref: "" }, { refs }) ?? "", /isn't an element/);
    assert.match(actionProblem({ type: "click", ref: "Account" }, { refs }) ?? "", /isn't an element/);
  });
  it("the AI's answer keeps hover's words", () => {
    assert.deepEqual(actionFrom({ action: "hover", ref: "", text: " Account " }), { type: "hover", ref: "", text: "Account" });
    assert.deepEqual(actionFrom({ action: "hover", ref: "e4", text: "" }), { type: "hover", ref: "e4" });
  });
});

// ---------------------------------------------------------------------------------------------
// Fixture pages.

const MENU = `<!doctype html><html><head><title>Menus</title><style>
  .wrap{position:relative;display:inline-block;margin:0 16px} .top{cursor:default;font-weight:600;padding:6px}
  .sub,.fly{position:absolute;background:#fff;border:1px solid #ccc;display:flex;flex-direction:column;min-width:140px}
  .sub{top:100%;left:0} .fly{top:0;left:100%} .row{position:relative;display:flex;flex-direction:column} .leaf{cursor:pointer;padding:6px}
</style></head><body>
<p>Hover the Account menu to find what you need.</p>
<nav><div class="wrap" id="products"><span class="top">Products</span></div><div class="wrap" id="account"><span class="top">Account</span></div></nav>
<p id="out"></p>
<script>
  let closeT, flyT;
  const acc = document.getElementById("account");
  acc.addEventListener("mouseenter", () => {
    clearTimeout(closeT);
    if (acc.querySelector(".sub")) return;
    const sub = document.createElement("div"); sub.className = "sub";
    const row = document.createElement("div"); row.className = "row";
    const billing = document.createElement("span"); billing.className = "leaf"; billing.textContent = "Billing ›";
    row.appendChild(billing); sub.appendChild(row);
    const profile = document.createElement("span"); profile.className = "leaf"; profile.textContent = "Profile";
    profile.addEventListener("click", () => { document.getElementById("out").textContent = "Wrong item"; });
    sub.appendChild(profile);
    row.addEventListener("mouseenter", () => {
      clearTimeout(flyT);
      if (row.querySelector(".fly")) return;
      const fly = document.createElement("div"); fly.className = "fly";
      const leaf = document.createElement("span"); leaf.className = "leaf"; leaf.textContent = "Redeem voucher";
      leaf.addEventListener("click", () => { document.getElementById("out").textContent = "Voucher redeemed"; });
      fly.appendChild(leaf); row.appendChild(fly);
    });
    row.addEventListener("mouseleave", () => { flyT = setTimeout(() => row.querySelector(".fly")?.remove(), 200); });
    acc.appendChild(sub);
  });
  acc.addEventListener("mouseleave", () => { closeT = setTimeout(() => acc.querySelector(".sub")?.remove(), 200); });
</script></body></html>`;

const TWICE = `<!doctype html><html><head><title>Two</title></head><body>
<div><span>Account</span></div><footer><span>Account</span></footer></body></html>`;

const PAGES: Record<string, string> = { "/menu": MENU, "/twice": TWICE };

let browser: Browser;
let server: Server;
let base = "";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-hover-words-"));
  dirs.push(d);
  return d;
};

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const page = PAGES[new URL(req.url ?? "/", "http://x").pathname];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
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

describe("words on the page", () => {
  it("the one element showing just them, not the box or sentence around them; several: none", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/menu`);
      const one = await shownWords(page, "Account");
      assert.ok("el" in one, JSON.stringify(one));
      assert.equal(await one.el.evaluate((e) => e.tagName), "SPAN");
      assert.ok("error" in (await shownWords(page, "find what you")), "words inside a sentence aren't an element's own");
      await page.goto(`${base}/twice`);
      const two = await shownWords(page, "Account");
      assert.ok("error" in two && /2 things/.test(two.error));
    } finally {
      await page.close();
    }
  });
});

type Move = (input: DecideInput) => Action | Promise<Action>;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function refOf(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${esc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in the snapshot: ${JSON.stringify(snapshot.slice(0, 3000))}`);
  return m[1]!;
}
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

describe("through the run", () => {
  const goal = "find Redeem voucher under the Account menu and redeem it";
  const plan = [step("Hover the Account menu", { kind: "text_visible", text: "Billing" }), step("Redeem the voucher", { kind: "text_visible", text: "Voucher redeemed" }, "Hover Billing, then click Redeem voucher")];
  const rest: Move[] = [(i) => ({ type: "hover", ref: refOf(i.snapshot, "item", "Billing ›") }), (i) => ({ type: "click", ref: refOf(i.snapshot, "item", "Redeem voucher") })];

  it("a menu name with no number is hovered by its words, and the menus it opens stay open for the click", async () => {
    const brain = scripted(plan, { 1: [() => ({ type: "hover", ref: "", text: "Account" })], 2: rest });
    const r = await run("/menu", goal, brain);
    assert.equal(r.result.verdict, "pass", why(r));
    assert.match(r.result.steps[0]!.actions[0]!.label, /Hovering over 'Account'/);
  });
  it("its words where the number goes are taken as its words", async () => {
    const brain = scripted(plan, { 1: [() => ({ type: "hover", ref: "Account" })], 2: rest });
    const r = await run("/menu", goal, brain);
    assert.equal(r.result.verdict, "pass", why(r));
  });
  it("words the page doesn't show by themselves: the actor is told, nothing is hovered, no PASS", async () => {
    const brain = scripted([plan[0]!], { 1: [() => ({ type: "hover", ref: "", text: "Accounts and billing" })] });
    const r = await run("/menu", goal, brain);
    assert.notEqual(r.result.verdict, "pass", why(r));
    assert.match(brain.asks[1]?.problem ?? JSON.stringify(r.result.steps[0]!.actions), /no words 'Accounts and billing' show/);
  });
  it("a hover by words meets the deny list as any hover does", async () => {
    const brain = scripted([plan[0]!], { 1: [() => ({ type: "hover", ref: "", text: "Delete account" })] });
    const r = await run("/menu", goal, brain);
    assert.notEqual(r.result.verdict, "pass", why(r));
    assert.match(why(r), /wasn't touched|blocked|refused/i);
  });
});
