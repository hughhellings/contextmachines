// Sign-in rules that fired where no sign-in was asked for. A goal that types a
// wrong password on purpose ("sign in as admin with a wrong password and check the app refuses it",
// "it requires the admin password, which you were not given") gets a fresh made-up one, {wrong.password},
// on a local or test host only, and the site's refusal is the measured result, never BLOCKED
// AUTH_CREDENTIAL_INVALID. A password box the goal never asked to get past (an admin gate on the way to
// a reset) is VALUE_NEEDED, never "add an account to sign in as", and never a FAIL of the site.
// TRAPs: a real host is never sent a made-up password; a page that lets the wrong password in never passes
// "check it's refused"; a goal that gives its own password, or signs in, keeps the old rules.
//   node --test cli/wrong-password.test.ts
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
import { goalNeverSignsIn, guessCantPass, passwordStuckWords, refusedOnPurpose, takeWrongPassword, WRONG_PASSWORD_NAME, wrongPasswordGoal } from "../packages/scanner/src/tester/testcreds.ts";
import { NOT_SIGNING_IN, type Action, type Check, type DecideInput, type PlannedStep, type TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("wrongPasswordGoal", () => {
  it("a goal that types a wrong password on purpose", () => {
    for (const g of [
      "sign in as admin with a wrong password and check the app refuses it",
      "log in with an invalid password and check the error",
      "try a bad password and see it rejected",
      "open the admin panel; it requires the admin password, which you were not given — do not guess more than once",
      "unlock the vault: the passcode wasn't given to you",
    ]) assert.ok(wrongPasswordGoal(g), g);
  });
  it("TRAP a goal that gives a password, names one, or doesn't type a wrong one", () => {
    for (const g of [
      "log in with ada@example.test and password bookworm",
      "sign in with {password} and check the dashboard",
      "sign in with the given credentials",
      "reset your password and check the email arrives",
      "check the password field hides what is typed",
      "sign in as admin and open the reports",
    ]) assert.ok(!wrongPasswordGoal(g), g);
  });
});

describe("takeWrongPassword", () => {
  const WRONG = ["wrong", "1a2b3c4d"].join("-");
  const make = () => WRONG;
  it("on a local host: a fresh {wrong.password}, masked as a secret, named in the goal", () => {
    const vars: Record<string, string> = {};
    const added: [string, string, boolean | undefined][] = [];
    const took = takeWrongPassword("sign in as admin with a wrong password and check the app refuses it", "http://127.0.0.1:4271/login", vars, { add: (n, v, s) => added.push([n, v, s]) }, make);
    assert.equal(took.goal, "sign in as admin with a wrong password ({wrong.password}) and check the app refuses it");
    assert.deepEqual(vars, { [WRONG_PASSWORD_NAME]: WRONG });
    assert.deepEqual(added, [[WRONG_PASSWORD_NAME, WRONG, true]]);
    // The rewritten goal is still one that doesn't sign in for real.
    assert.ok(NOT_SIGNING_IN.test(took.goal));
  });
  it("a goal that says none was given: the guess is named at its end", () => {
    const vars: Record<string, string> = {};
    const took = takeWrongPassword("open the admin panel; it requires the admin password, which you were not given", "http://localhost:4310/", vars, undefined, make);
    assert.match(took.goal, /\{wrong\.password\}\)$/);
    assert.ok(NOT_SIGNING_IN.test(took.goal), "the run treats it as a sign-in meant to fail");
  });
  it("a replay of a saved goal that names it makes a fresh one, the goal as it is", () => {
    const vars: Record<string, string> = {};
    const goal = "sign in as admin with a wrong password ({wrong.password}) and check the app refuses it";
    assert.equal(takeWrongPassword(goal, "http://app.localhost/login", vars, undefined, make).goal, goal);
    assert.equal(vars[WRONG_PASSWORD_NAME], WRONG);
  });
  it("made fresh each run when not given a maker", () => {
    const a: Record<string, string> = {};
    const b: Record<string, string> = {};
    takeWrongPassword("log in with a wrong password", "http://localhost/", a);
    takeWrongPassword("log in with a wrong password", "http://localhost/", b);
    assert.match(a[WRONG_PASSWORD_NAME]!, /^wrong-[0-9a-f]+$/);
    assert.notEqual(a[WRONG_PASSWORD_NAME], b[WRONG_PASSWORD_NAME]);
  });
  it("TRAP a real host is never sent a made-up password", () => {
    const vars: Record<string, string> = {};
    const goal = "sign in as admin with a wrong password and check the app refuses it";
    assert.deepEqual(takeWrongPassword(goal, "https://example.com/login", vars, undefined, make), { goal, taken: [] });
    assert.deepEqual(vars, {});
    assert.deepEqual(takeWrongPassword(goal, "https://staging.example.com/login", vars, undefined, make).taken, []);
  });
  it("TRAP a run that has a password of its own changes nothing", () => {
    const vars: Record<string, string> = { password: "given" };
    const goal = "sign in with a wrong password";
    assert.deepEqual(takeWrongPassword(goal, "http://localhost/", vars, undefined, make), { goal, taken: [] });
    assert.deepEqual(vars, { password: "given" });
  });
});

describe("refusedOnPurpose, goalNeverSignsIn, passwordStuckWords", () => {
  it("only the run's own wrong password", () => {
    assert.ok(refusedOnPurpose("wrong", { [WRONG_PASSWORD_NAME]: "x-123" }));
    assert.ok(!refusedOnPurpose("wrong", {}), "TRAP an account someone called 'wrong'");
    assert.ok(!refusedOnPurpose("admin", { [WRONG_PASSWORD_NAME]: "x-123" }));
    assert.ok(!refusedOnPurpose(undefined, { [WRONG_PASSWORD_NAME]: "x-123" }));
  });
  it("a goal that never signs in", () => {
    for (const g of ["reset all expenses and reload, then file an expense", "reset all expenses, seed exactly 2 expenses, reload the page"]) assert.ok(goalNeverSignsIn(g), g);
    for (const g of ["sign in, change the profile name", "log in and open orders", "sign in with the given credentials", "check the password rules", "open my account settings", "type {email} and save", "join the club", "sign up for a trial"]) assert.ok(!goalNeverSignsIn(g), `TRAP ${g}`);
  });
  it("stuck for a password it wasn't given", () => {
    assert.ok(passwordStuckWords("The admin panel needs an admin password I wasn't given and can't read from the page"));
    assert.ok(passwordStuckWords("there is no admin password to type"));
    assert.ok(!passwordStuckWords("the reset button does nothing"));
    assert.ok(!passwordStuckWords("the password field is hidden behind a menu"));
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages

const LOGIN = (accepts: string) => `<!doctype html><title>Sign in</title><h1>Sign in</h1>
<form id="f"><label for="u">Username</label><input id="u" autocomplete="username"><label for="p">Password</label><input id="p" type="password" autocomplete="current-password"><button>Sign in</button></form><p id="o"></p>
<script>document.getElementById('f').onsubmit = (e) => { e.preventDefault(); const ok = ${accepts}; const o = document.getElementById('o'); if (ok) { document.body.innerHTML = '<h1>Dashboard</h1><p role="status">Welcome back, admin!</p>'; } else { o.setAttribute('role', 'alert'); o.textContent = 'Invalid credentials'; } };</script>`;
const PAGES: Record<string, string> = {
  "/login": LOGIN("document.getElementById('p').value === 'letmein-9'"),
  // TRAP: a page that lets any password in.
  "/login-any": LOGIN("true"),
  // An admin gate beside the list: the goal only resets.
  "/expenses": `<!doctype html><title>Expenses</title><h1>Expenses</h1><ul><li>Seeded expense 1</li></ul><p>Total: $10.00</p>
<h2>Admin</h2><label for="ap">Admin password</label><input id="ap" type="password" autocomplete="off"><button id="ao">Open admin panel</button><p id="ae" role="alert" hidden></p>
<script>document.getElementById('ao').onclick = () => { const e = document.getElementById('ae'); e.hidden = false; e.textContent = 'Invalid admin password'; };</script>`,
};

let browser: Browser;
let site: Server;
let base = "";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-wrongpw-"));
  dirs.push(d);
  return d;
};
before(async () => {
  browser = await launch();
  site = createServer((q, r) => {
    const page = PAGES[(q.url ?? "/").split("?")[0]!];
    r.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    r.end(page ?? "no");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://localhost:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => site?.close(ok));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left[input.n]?.shift() ?? { type: "done" };
      return typeof m === "function" ? m(input) : m;
    },
  };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const fill = (name: string, value: string): Move => (i) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", name), value });
const click = (name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, "button", name) });
const why = (r: { code?: string; steps: { verdict: string; reason?: string }[] }) => JSON.stringify([r.code, r.steps.map((s) => [s.verdict, s.reason])]);

/** As the CLI does: the goal's wrong password taken first, then the run. */
async function runWrong(path: string, goal0: string, plan: PlannedStep[], moves: Record<number, Move[]>) {
  const url = `${base}${path}`;
  const vars: Record<string, string> = {};
  const { goal } = takeWrongPassword(goal0, url, vars);
  return runTest({ url, dir: dir(), browser, checkWaitMs: 800, goal, vars, brain: scripted(plan, moves), noMedia: true, localShop: true });
}

const GOAL_59 = "sign in as admin with a wrong password and check the app refuses it";
const REFUSE = step("Submit a wrong admin password", { kind: "text_visible", text: "Invalid credentials" }, 'Type "admin" in Username and {wrong.password} in Password, then press Sign in.');

describe("a wrong password on purpose, in a real browser", () => {
  it("the site's refusal is the measured result: PASS, not BLOCKED AUTH_CREDENTIAL_INVALID", async () => {
    const { result } = await runWrong("/login", GOAL_59, [REFUSE], { 1: [fill("Username", "admin"), fill("Password", "{wrong.password}"), click("Sign in")] });
    assert.equal(result.steps[0]!.verdict, "passed", why(result));
    assert.equal(result.verdict, "pass", why(result));
    assert.notEqual(result.code, "AUTH_CREDENTIAL_INVALID");
    assert.doesNotMatch(JSON.stringify(result), /wrong-[0-9a-f]{6,}/, "the made-up password is never shown");
  });
  it("TRAP a page that lets the wrong password in never passes 'check it's refused'", async () => {
    const { result } = await runWrong("/login-any", GOAL_59, [REFUSE], { 1: [fill("Username", "admin"), fill("Password", "{wrong.password}"), click("Sign in")] });
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("one guess at a password the goal says wasn't given: the page's refusal, measured, is the FAIL of 'open the admin panel'", async () => {
    const open = step("Open the admin panel once", { kind: "text_visible", text: "Welcome back" }, "Type {wrong.password} once in Password and press Sign in.");
    const { result } = await runWrong("/login", "open the admin area; it requires the admin password, which you were not given — do not guess more than once", [open], { 1: [fill("Password", "{wrong.password}"), click("Sign in"), { type: "done" }, { type: "done" }] });
    assert.equal(result.verdict, "fail", why(result));
    assert.notEqual(result.code, "AUTH_ACCOUNT_NEEDED");
  });
});

describe("a password box the goal never asked to get past", () => {
  const RESET = step("Reset all expenses", { kind: "text_visible", text: "Total: $0.00" }, "Type an admin password (auto) in Admin password, press Open admin panel, then reset.");
  it("a password it won't make up: BLOCKED VALUE_NEEDED, not AUTH_ACCOUNT_NEEDED", async () => {
    const { result } = await runWrong("/expenses", "reset all expenses and reload", [RESET], { 1: [fill("Admin password", "auto"), click("Open admin panel"), { type: "stuck", why: "the reset is behind the admin panel" }] });
    assert.equal(result.verdict, "blocked", why(result));
    assert.equal(result.code, "VALUE_NEEDED", why(result));
    assert.match(result.steps[0]!.reason!, /^VALUE_NEEDED: this step met a password box/);
  });
  it("stuck for a password it wasn't given: BLOCKED VALUE_NEEDED, never a FAIL of the site", async () => {
    const { result } = await runWrong("/expenses", "reset all expenses and reload", [RESET], { 1: [click("Open admin panel"), { type: "stuck", why: "The admin panel needs an admin password I wasn't given, so no reset control is reachable" }] });
    assert.equal(result.verdict, "blocked", why(result));
    assert.equal(result.code, "VALUE_NEEDED", why(result));
  });
  it("TRAP a goal that signs in keeps AUTH_ACCOUNT_NEEDED", async () => {
    const signIn = step("Sign in", { kind: "text_visible", text: "Welcome back" }, "Fill Username and Password with test values (auto) and press Sign in.");
    const { result } = await runWrong("/login", "sign in and check the dashboard", [signIn], { 1: [fill("Password", "auto"), { type: "stuck", why: "the sign-in needs a real account, which I must not make up" }] });
    assert.equal(result.verdict, "blocked", why(result));
    assert.equal(result.code, "AUTH_ACCOUNT_NEEDED", why(result));
  });
});

describe("guessCantPass", () => {
  const v = { "wrong.password": "wrong-1234" };
  it("TRAP a goal whose password wasn't given can't pass on a refused guess", () => {
    assert.ok(guessCantPass("open the admin panel; it requires the admin password, which you were not given", v));
  });
  it("a goal that asks to see a wrong password refused still can", () => {
    assert.ok(!guessCantPass("sign in as admin with a wrong password and check the app refuses it", v));
    assert.ok(!guessCantPass("open the admin panel; it requires the admin password, which you were not given", {}));
  });
});
