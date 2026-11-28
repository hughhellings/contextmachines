// A goal counts as view-only (no save proof needed) only when every action in it is a looking,
// navigating or finding one (open, go to, view, search, filter, sort, scroll, hover, expand, pick a
// filter or a date to view, type into a search...) followed by checks. Any other verb (sign up,
// register, reserve, insert, check out, confirm a booking, continue, set, submit...) or an unknown one
// keeps the normal proof rules.
// TRAP: a server-backed page where "Sign up as X and check X is in the Members list" only draws the name
// locally (nothing sent): never a PASS.
//   node --test cli/view-only-allowlist.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { VIEW_ONLY_SEEN, viewOnlyGoal } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("viewOnlyGoal is an allowlist", () => {
  it("looking, navigating and finding verbs, then checks: view-only", () => {
    for (const g of [
      "Open the Active filter and check only pears is listed",
      "Go to the Pricing page and check the Pro plan shows $12",
      "Search for trail mix and check Trail Mix 500 g is listed",
      "Type trail mix into the search box and verify Trail Mix 500 g shows",
      "Filter by Shoes, sort by price, then check the first item is Runner",
      "Scroll to the footer and confirm that the address shows 12 Rosewood Lane",
      "Hover over the avatar and check the tooltip says Bob",
      "Expand the FAQ and make sure it reads Free returns",
      "Switch to the Details tab and check the weight shows 2 kg",
      "Select 15 March 2025 in the Select Date picker and check it shows 03/15/2025",
      "Pick Large in the Size list and check the price shows $12",
      "Visit /about, view the team section and look for Alice",
    ]) assert.ok(viewOnlyGoal(g), g);
  });
  it("TRAP any other verb, or an unknown one: not view-only", () => {
    for (const g of [
      "Sign up as Dana and check Dana is in the Members list",
      "Register as Dana and check Dana is listed",
      "Transfer $50 to savings and check the balance shows $150",
      "Reserve table 4 and check it shows Reserved",
      "Insert a row and check the table has 4 rows",
      "Check out and check the page says Thank you",
      "Confirm the booking and check it says Booked",
      "Continue to step 2 and check the Address field shows",
      "Set the theme to dark and check the page turns dark",
      "Tick Remember me and check it is ticked",
      "Complete the survey and check it says Thanks",
      "Add todos apples and pears, mark apples completed, check only pears is active",
      "Submit the form and check it says Sent",
      "Click Join and check it says Welcome",
      "Frobnicate the widget and check it glows",
      "Open the form, enter Dana as the name and check Dana shows",
      "Search for trail mix and add Trail Mix 500 g to the cart",
    ]) assert.ok(!viewOnlyGoal(g), g);
  });
});

// ---------------------------------------------------------------------------------------------
// A server-backed members page whose Sign up only draws the name on screen

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];

const members = `<!doctype html><html><head><title>Members</title></head><body><main>
<h1>Members</h1><ul id="list"></ul>
<label for="n">Name</label> <input id="n"> <button id="go">Sign up</button>
<script>
const ul = document.getElementById('list');
const draw = (t) => { const li = document.createElement('li'); li.textContent = t; ul.append(li); };
fetch('/api/members').then((r) => r.json()).then((rows) => rows.forEach(draw));
document.getElementById('go').addEventListener('click', () => {
  const v = document.getElementById('n').value.trim(); if (!v) return;
  draw(v); document.getElementById('n').value = '';
});
</script></main></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/api/members") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('["Alice","Bob"]');
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(members);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${reEsc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
type Move = (i: DecideInput) => Action;
const done: Move = () => ({ type: "done" }) as Action;

describe("sign up on a server-backed page that only draws the name, run", () => {
  it("TRAP Sign up as Dana and check Dana is in the Members list: never a PASS, never the view-only label", async () => {
    const steps: PlannedStep[] = [{ title: "Sign up as Dana", intent: "Fill in the sign-up form with the name Dana and submit it, then check Dana is in the Members list.", check: { kind: "element_visible", role: "listitem", name: "Dana" } }];
    const left: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Name"), value: "Dana" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Sign up") }), done];
    const brain: TesterBrain = {
      async plan() {
        return steps;
      },
      async decide(i: DecideInput) {
        return (left.shift() ?? done)(i);
      },
    };
    const d = mkdtempSync(join(tmpdir(), "cm-view-only-"));
    dirs.push(d);
    const r = await runTest({ goal: "Sign up as Dana and check Dana is in the Members list", url: `${origin}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
    const dump = JSON.stringify(r.result, null, 1).slice(0, 4000);
    if (process.env.DUMP) console.log(dump);
    assert.notEqual(r.result.verdict, "pass", dump);
    assert.doesNotMatch(JSON.stringify(r.result.steps), new RegExp(reEsc(VIEW_ONLY_SEEN)), dump);
  });
});
