// Flows on a page that holds an unrelated password box (an admin unlock under an expense form), a
// reload step, and a dead control between page loads. Our own small local pages.
//   node --test cli/page-password-reload.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { reloadKey } from "../packages/scanner/src/tester/act.ts";
import { freshLook, passwordFieldsPrint, passwordPartOfPage } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { RELOADED_SAME, reloadSaid, runTest } from "../packages/scanner/src/tester/run.ts";
import { filledPasswordShown, sentOutsideOtherPresses, typedPasswordIn, type PressMark } from "../packages/scanner/src/tester/silent.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("typedPasswordIn", () => {
  it("is true for typing into a password field, by its name or a stored password", () => {
    assert.equal(typedPasswordIn([{ type: "fill", value: "x", target: { name: "Password" } }]), true);
    assert.equal(typedPasswordIn([{ type: "fill", value: "{admin.password}", target: { name: "Secret" } }], (v) => v.includes("password")), true);
  });
  it("is false for an expense form's typing", () => {
    assert.equal(typedPasswordIn([{ type: "fill", value: "Taxi", target: { name: "Description" } }, { type: "fill", value: "-8", target: { name: "Amount" } }, { type: "click", target: { name: "Add expense" } }]), false);
  });
});

describe("reload words", () => {
  it("a reload key gets a hint to navigate instead", () => {
    for (const k of ["F5", "Meta+R", "Control+R", "Control+Shift+R"]) assert.equal(reloadKey(k), true, k);
    for (const k of ["Enter", "R", "Meta+K"]) assert.equal(reloadKey(k), false, k);
  });
  it("a navigate that came back the same page is a reload, other actions stay 'no change'", () => {
    assert.equal(reloadSaid("→ no change on the page", "navigate"), RELOADED_SAME);
    assert.equal(reloadSaid("→ no change on the page", "click"), "→ no change on the page");
    assert.equal(reloadSaid("→ went to /x", "navigate"), "→ went to /x");
  });
});

describe("passwordPartOfPage", () => {
  it("the same page's own password box under the same heading is part of the page", () => {
    const p = "Expense claims\nadmin-password|||Admin password";
    assert.equal(passwordPartOfPage(p, p), true);
  });
  it("trap: a sign-in form, a different page, or no run page there is never part of the page", () => {
    assert.equal(passwordPartOfPage("sign-in", "sign-in"), false);
    assert.equal(passwordPartOfPage("Sign in\npw|||Password", "Expense claims\nadmin-password|||Admin password"), false);
    assert.equal(passwordPartOfPage("Expense claims\nadmin-password|||", undefined), false);
    assert.equal(passwordPartOfPage("\npw|||", "\npw|||"), false);
  });
});

describe("sentOutsideOtherPresses", () => {
  const mark = (name: string, requests: number): PressMark => ({ name, from: 0, to: 0, before: "", after: "", urlBefore: "", urlAfter: "", requests });
  it("leaves out what a link pressed between the dead control's tries loaded", () => {
    const a = mark("Add to cart", 0);
    const marks = [a, mark("Add to cart", 0), mark("Catalog", 7), mark("Add to cart", 0)];
    assert.equal(sentOutsideOtherPresses(17, 10, a, marks), 0);
  });
  it("trap: a request no other press accounts for still counts", () => {
    const a = mark("Add to cart", 0);
    assert.equal(sentOutsideOtherPresses(12, 10, a, [a, mark("Add to cart", 0)]), 2);
  });
});

/** An expense form like a small internal app's, with an admin unlock password box below it. */
const EXPENSES = `<!doctype html><title>Expenses</title><h1>Expense claims</h1>
<form id="f"><label for="d">Description</label><input id="d"><label for="a">Amount</label><input id="a">
<button id="add" type="submit">Add expense</button></form>
<p id="err" role="alert" hidden></p><ul id="l"></ul><p>Total: <span id="t">$0.00</span></p>
<h2>Admin</h2><label for="pw">Admin password</label><input id="pw" type="password"><button>Open admin panel</button>
<script>
let total = 0;
document.getElementById('f').onsubmit = (e) => { e.preventDefault();
  const d = document.getElementById('d').value, a = Number(document.getElementById('a').value), err = document.getElementById('err');
  if (!(a > 0)) { err.textContent = 'Amount must be a positive number'; err.hidden = false; return; }
  err.hidden = true; const li = document.createElement('li'); li.textContent = d + ' $' + a.toFixed(2);
  document.getElementById('l').appendChild(li); total += a; document.getElementById('t').textContent = '$' + total.toFixed(2); };
</script>`;
const SIGN_IN = `<!doctype html><title>Sign in</title><h1>Sign in</h1><form><label for="u">Email</label><input id="u" type="email"><label for="p">Password</label><input id="p" type="password"><button>Sign in</button></form>`;

let browser: Browser;
let server: Server;
let origin = "";
let gate = false;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/signin" || (gate && req.url === "/") ? SIGN_IN : EXPENSES);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("password boxes read in the page", () => {
  it("an empty admin box isn't a kept sign-in; a filled one is; a sign-in form is said as one", async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${origin}/`);
      assert.equal(await page.evaluate(filledPasswordShown), false);
      assert.match(await page.evaluate(passwordFieldsPrint), /^Expense claims\n/);
      await page.fill("#pw", "x");
      assert.equal(await page.evaluate(filledPasswordShown), true);
      await page.goto(`${origin}/signin`);
      assert.equal(await page.evaluate(passwordFieldsPrint), "sign-in");
    } finally {
      await ctx.close();
    }
  });
});

describe("freshLook on a page with its own password box", () => {
  const look = async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${origin}/`);
      return await freshLook(`${origin}/`, ["Total"], undefined, () => true, { browser, from: ctx, onSite: (u) => u.startsWith(origin), tries: 1, watchMs: 300 });
    } finally {
      await ctx.close();
    }
  };
  it("reads the page: the admin box the run's page shows too isn't a sign-in", async () => {
    gate = false;
    const m = await look();
    assert.ok(!("unmeasured" in m), JSON.stringify(m));
  });
  it("trap: a page opened again that shows a sign-in form in its place still asks to sign in", async () => {
    gate = true;
    try {
      const m = await look();
      assert.deepEqual(m, { unmeasured: "opened again, it asked to sign in" });
    } finally {
      gate = false;
    }
  });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

const run = async (goal: string, plan: PlannedStep[], moves: ((i: DecideInput) => Action)[], seen?: DecideInput[]) => {
  const brain: TesterBrain = { async plan() { return plan; }, async decide(i) { seen?.push(i); return moves.shift()!(i); } };
  const d = mkdtempSync(join(tmpdir(), "cm-password-reload-"));
  dirs.push(d);
  return (await runTest({ goal, url: `${origin}/`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
};

describe("a send on a page that also holds an empty admin password box", () => {
  it("the send counts as pressed: never 'couldn't be pressed'", async () => {
    const plan: PlannedStep[] = [{ title: "Add the Team lunch expense", intent: 'Type "Team lunch" in Description, 42.50 in Amount, then press "Add expense".', check: { kind: "text_visible", text: "Team lunch $42.50" } }];
    const r = await run('file an expense "Team lunch" of 42.50', plan, [
      (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Description"), value: "Team lunch" }),
      (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Amount"), value: "42.50" }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add expense") }),
      () => ({ type: "done" }) as Action,
    ]);
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.doesNotMatch(r.steps[0]!.reason ?? "", /couldn't be pressed/);
  });
});

describe("a reload step", () => {
  it("navigating to the address it is on is said as a reload, not a try that changed nothing", async () => {
    const seen: DecideInput[] = [];
    const plan: PlannedStep[] = [
      { title: "Reload the page", intent: "Reload the Expense claims page.", check: { kind: "none" } },
      // A scroll, not a look: a last step that only looks is folded into the step before (run.ts foldLooks), and this test is about the first step.
      { title: "Scroll to the total", intent: "Scroll to the total.", check: { kind: "text_visible", text: "Total: $0.00" } },
    ];
    let afterNav: DecideInput | undefined;
    const r = await run("reload the page and check the total is $0.00", plan, [
      () => ({ type: "navigate", url: `${origin}/` }) as Action,
      (i) => ((afterNav = i), { type: "done" }) as Action,
      () => ({ type: "done" }) as Action,
    ], seen);
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.ok(afterNav?.history.some((h) => h.includes(RELOADED_SAME)), JSON.stringify(afterNav?.history));
  });
});
