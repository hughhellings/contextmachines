// Test credentials on a local or test host (testcreds.ts): a password the goal writes out, or a demo
// login a local page shows, is this run's {password}: typed through the --var path and masked
// everywhere (the AI's asks, the JSON result, the app log). On any other host nothing is taken: a
// password field still only takes a --var value, as before. Our own small local pages; no outside network.
//   node --test cli/test-credentials.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright";
import { masker, runTest } from "../packages/scanner/src/tester/run.ts";
import { goalCredentials, mayTakeTestCredentials, shownCredentials, takeGoalCredentials, takeShownCredentials } from "../packages/scanner/src/tester/testcreds.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { primeLocalHost } from "../packages/scanner/src/tester/act.ts";
// A .test name is local only once looked up (act.ts primeLocalHost): this one resolves nowhere, so nothing can be sent there.
await primeLocalHost("http://shop.test/");

const PASSWORD = "s3cret-demo-77";
const EMAIL = "demo@shop.test";

describe("which hosts may take test credentials", () => {
  it("exactly localhost, 127.x, [::1], *.localhost and *.test", () => {
    for (const u of ["http://localhost:3000/login", "http://127.0.0.1:4310/", "http://127.4.5.6/", "http://[::1]:8080/", "http://app.localhost/", "https://shop.test/login"]) assert.equal(mayTakeTestCredentials(u, "log in"), true, u);
  });
  it("TRAP never a real host, nor one that only looks local", () => {
    for (const u of ["https://example.com/login", "https://localhost.example.com/", "http://10.0.0.5/", "http://192.168.1.2/", "https://mytest.dev/", "https://test.example.org/", "https://shop.testing/"]) assert.equal(mayTakeTestCredentials(u, "log in"), false, u);
  });
  it("TRAP never for a goal about a wrong password", () => {
    assert.equal(mayTakeTestCredentials("http://localhost/", "log in with a wrong password and see the error"), false);
  });
});

describe("credentials a goal writes out", () => {
  it("reads the common ways of saying them", () => {
    assert.equal(goalCredentials("log in with user ada@example.test and password bookworm1").password, "bookworm1");
    assert.equal(goalCredentials('sign in as admin, password: "correct horse"').password, "correct horse");
    assert.equal(goalCredentials("log in, the password is hunter7").password, "hunter7");
    assert.equal(goalCredentials("log in, the password is 'hunter'").password, "hunter");
    assert.equal(goalCredentials("log in as admin/admin-pass and open the dashboard").password, "admin-pass");
    assert.equal(goalCredentials("log in with email ada@example.test and password bookworm1").username, "ada@example.test");
  });
  it("TRAP takes nothing that isn't a value", () => {
    assert.equal(goalCredentials("log in with {email} and {password}").password, undefined);
    assert.equal(goalCredentials("check the password field shows dots").password, undefined);
    assert.equal(goalCredentials("reset the password and log in again").password, undefined);
    assert.equal(goalCredentials("log in with the given credentials").password, undefined);
    assert.equal(goalCredentials("the password manager button works").password, undefined);
    assert.equal(goalCredentials("the checkout should pass: 100% of the time").password, undefined);
    assert.equal(goalCredentials("check that the password is required").password, undefined);
    assert.equal(goalCredentials("check the password is masked after typing").password, undefined);
    assert.equal(goalCredentials("sign in with Google/GitHub and see the dashboard").password, undefined);
    assert.equal(goalCredentials("log in with email/password and open settings").password, undefined);
  });
  it("local: the goal says {password}, the value is a secret run value, masked", () => {
    const vars: Record<string, string> = {};
    const mask = masker(vars);
    const took = takeGoalCredentials(`log in with ${EMAIL} and password ${PASSWORD} and check the admin panel`, "http://localhost:3000/login", vars, mask);
    assert.equal(took.goal, `log in with ${EMAIL} and password {password} and check the admin panel`);
    assert.deepEqual(took.taken, ["password"]);
    assert.equal(vars.password, PASSWORD);
    assert.equal(mask(`typed ${PASSWORD} into Password`), "typed {password} into Password");
  });
  it("local: a quoted password goes with its quotes; a whole-word match only", () => {
    const vars: Record<string, string> = {};
    const took = takeGoalCredentials('log in as ada with password "red1" then buy red10 widgets', "http://127.0.0.1:4310/", vars);
    assert.equal(took.goal, "log in as ada with password {password} then buy red10 widgets");
  });
  it("TRAP a password that is also part of the email leaves the email whole", () => {
    const vars: Record<string, string> = {};
    const took = takeGoalCredentials("log in with ada@example.test and password: ada", "http://localhost/", vars);
    assert.equal(took.goal, "log in with ada@example.test and password: {password}");
  });
  it("a --var password already given wins: nothing changes", () => {
    const vars: Record<string, string> = { password: "given" };
    const took = takeGoalCredentials(`log in with password ${PASSWORD}`, "http://localhost/", vars);
    assert.equal(took.goal, `log in with password ${PASSWORD}`);
    assert.equal(vars.password, "given");
  });
  it("TRAP on a non-local host: refused, the goal and the values left as they were", () => {
    const vars: Record<string, string> = {};
    const goal = `log in with ${EMAIL} and password ${PASSWORD}`;
    for (const url of ["https://example.com/login", "https://staging.example.com/", "http://10.0.0.5/"]) {
      const took = takeGoalCredentials(goal, url, vars);
      assert.equal(took.goal, goal);
      assert.deepEqual(took.taken, []);
      assert.deepEqual(vars, {});
    }
  });
});

describe("credentials a page shows as its demo login", () => {
  it("reads a demo box's user and password", () => {
    assert.deepEqual(shownCredentials(`Login Form\nUse ${EMAIL} / ${PASSWORD}\nEmail\nPassword\nLog in`), { username: EMAIL, password: PASSWORD });
    assert.deepEqual(shownCredentials("Demo account\nUsername: demo\nPassword: demo123"), { username: "demo", password: "demo123" });
    assert.deepEqual(shownCredentials("Test credentials — user: qa, pass: qa-pass-1"), { username: "qa", password: "qa-pass-1" });
  });
  it("TRAP not words that only mention a password", () => {
    assert.deepEqual(shownCredentials("Password: at least 8 characters\nEmail"), {});
    assert.deepEqual(shownCredentials("Forgot your password? Use the reset link / help page"), {});
    assert.deepEqual(shownCredentials("Password: hunter2"), {}, "no word says it is a test login");
    assert.deepEqual(shownCredentials("Use 3 / 4 cups of flour"), {});
  });
  it("TRAP on a non-local host: nothing taken", () => {
    const vars: Record<string, string> = {};
    assert.deepEqual(takeShownCredentials(`Use ${EMAIL} / ${PASSWORD}`, "https://shop.example.com/login", "log in", vars), []);
    assert.deepEqual(vars, {});
  });
  it("local: {email} and {password}, the password a secret", () => {
    const vars: Record<string, string> = {};
    const mask = masker(vars);
    assert.deepEqual(takeShownCredentials(`Use ${EMAIL} / ${PASSWORD}`, "http://localhost/login", "log in with the given credentials", vars, mask), ["email", "password"]);
    assert.deepEqual(vars, { email: EMAIL, password: PASSWORD });
    assert.equal(mask(`Use ${EMAIL} / ${PASSWORD}`), "Use {email} / {password}");
  });
});

// A local login page that prints its demo credentials, and logs the password to the console (so the app log would carry it unmasked).
const LOGIN = `<!doctype html><title>Login</title><main><h1>Login Form</h1><p>Use ${EMAIL} / ${PASSWORD}</p>
<form method="post" action="/login"><label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password"></label><button>Log in</button></form>
<script>console.log("demo login is ${PASSWORD}")</script></main>`;
const WELCOME = `<!doctype html><title>Home</title><main><h1>Logged in successfully</h1><button>Log out</button></main>`;
const WRONG = `<!doctype html><title>Login</title><main><p role="alert">Invalid email or password</p></main>`;

let server: Server;
let port = 0;
let browser: Browser;
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-testcreds-"));
  dirs.push(d);
  return d;
};

before(async () => {
  server = createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/login") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const p = new URLSearchParams(body);
      res.writeHead(200, { "content-type": "text/html" });
      res.end(p.get("email") === EMAIL && p.get("password") === PASSWORD ? WELCOME : WRONG);
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(LOGIN);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  // A real-looking host mapped to this machine, for the non-local refusal (nothing leaves the machine).
  browser = await chromium.launch({ args: ["--host-resolver-rules=MAP shop.example.com 127.0.0.1"] });
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const STEP: PlannedStep = { title: "Log in", intent: "Type the email and the password the page gives into the boxes, then press Log in.", check: { kind: "text_visible", text: "Logged in successfully" } };
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

/** A brain that types what it is told it may ({email}, {password}), else the words it sees; every ask it gets is kept. */
function brain(seen: string[]): TesterBrain {
  let n = 0;
  return {
    async plan(goal, _url, _given, start, problem, instructions) {
      seen.push(JSON.stringify({ goal, start, problem, instructions }));
      return [STEP];
    },
    async decide(input: DecideInput): Promise<Action> {
      seen.push(JSON.stringify(input));
      const has = (v: string) => input.vars.includes(v);
      const said = /Use (\S+) \/ (\S+)/.exec(input.snapshot);
      n++;
      if (n === 1) return { type: "fill", ref: refOf(input.snapshot, "textbox", "Email"), value: has("email") ? "{email}" : (said?.[1] ?? "x") };
      if (n === 2) return { type: "fill", ref: refOf(input.snapshot, "textbox", "Password"), value: has("password") ? "{password}" : (said?.[2] ?? "x") };
      if (n === 3) return { type: "click", ref: refOf(input.snapshot, "button", "Log in") };
      return { type: "done" } as Action;
    },
  };
}

describe("a run on a local login page that shows its demo credentials", () => {
  it("signs in with them (PASS), and the password is in no ask, no result and no app log line", async () => {
    const seen: string[] = [];
    const r = await runTest({ goal: "log in with the given credentials", url: `http://127.0.0.1:${port}/login`, dir: tmp(), browser, brain: brain(seen), checkWaitMs: 800, on: () => {} });
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    const json = JSON.stringify(r.result);
    assert.ok(!json.includes(PASSWORD), `the password is in the result: ${json.slice(0, 2000)}`);
    assert.ok((r.result.log ?? []).some((e) => /demo login is \{password\}/.test(JSON.stringify(e))), `the console line is logged, masked: ${JSON.stringify(r.result.log)}`);
    for (const ask of seen) assert.ok(!ask.includes(PASSWORD), `the password reached the AI: ${ask.slice(0, 1500)}`);
    assert.ok(seen.some((a) => a.includes("{password}")));
    // The replay of what it saved types {email} and {password} again, taken from the page again (no AI).
    assert.ok(r.save, "a pass is saved");
    assert.ok(!JSON.stringify(r.save).includes(PASSWORD), "the saved test keeps no password");
    const again = await runTest({ goal: "log in with the given credentials", url: `http://127.0.0.1:${port}/login`, dir: tmp(), browser, saved: { ...r.save!, version: 1, savedAt: "" }, checkWaitMs: 800, on: () => {} });
    assert.equal(again.result.verdict, "pass", JSON.stringify(again.result.steps, null, 1));
    assert.ok(!JSON.stringify(again.result).includes(PASSWORD));
  });

  it("a password the goal writes out (as the CLI takes it): PASS, never in the result or the asks", async () => {
    const vars: Record<string, string> = {};
    const mask = masker(vars);
    const url = `http://localhost:${port}/login`;
    const { goal } = takeGoalCredentials(`log in with ${EMAIL} and password ${PASSWORD}`, url, vars, mask);
    assert.ok(!goal.includes(PASSWORD));
    const seen: string[] = [];
    // The page here shows no credentials: only the goal's are typed.
    const r = await runTest({ goal, url, dir: tmp(), browser, brain: brain(seen), vars, masker: mask, checkWaitMs: 800, noMedia: true, on: () => {} });
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    assert.ok(!JSON.stringify(r.result).includes(PASSWORD));
    for (const ask of seen) assert.ok(!ask.includes(PASSWORD), ask.slice(0, 1500));
  });

  it("TRAP the same page on a non-local host: nothing taken, the password never typed, never a PASS", async () => {
    const seen: string[] = [];
    const r = await runTest({ goal: "log in with the given credentials", url: `http://shop.example.com:${port}/login`, dir: tmp(), browser, brain: brain(seen), checkWaitMs: 800, noMedia: true, minutes: 1, on: () => {} });
    assert.notEqual(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    const actions = JSON.stringify(r.result.steps.map((s) => s.actions));
    assert.match(actions, /a password field only takes a --var value/);
    for (const ask of seen.slice(1)) assert.ok(!/"vars":\[[^\]]*"password"/.test(ask), "the AI was offered {password}");
  });
});
