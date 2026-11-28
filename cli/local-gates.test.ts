// Sign-in and admin gates on local test sites: a goal that asks to reset or clear all of something asks
// for the deletes that do it (local only); a demo login a local page shows in more of the ways pages show
// one (a "Demo login: x / y" label, a credentials table, an admin gate's demo password) is taken; and a
// password box the goal never asked to get past tells the AI to find another way, never to guess.
//   node --test cli/local-gates.test.ts
import assert from "node:assert/strict";
import { describe, it, after, before } from "node:test";
import { chromium, type Browser } from "playwright";
import { goalAsks, localAskAllows, localDialogAnswer } from "../packages/scanner/src/tester/act.ts";
import { passwordGateHint, shownCredentials, takeShownCredentialsOn } from "../packages/scanner/src/tester/testcreds.ts";

const LOCAL = "http://127.0.0.1:4310/";
const REAL = "https://expenses.example.com/";

describe("reset or clear all asks for the deletes", () => {
  it("reads reset / clear / empty / wipe all as asking to remove", () => {
    for (const g of ["reset all expenses and reload, then file an expense", "clear all items from the list", "empty out all the drafts", "wipe everything and start again", "Reset every record"]) assert.deepEqual(goalAsks(g), ["remove"], g);
  });

  it("not a reset of one thing, nor a negated one", () => {
    for (const g of ["reset the form and type again", "clear the search box", "reset your password", "don't reset all expenses, just add one", "empty the search field"]) assert.deepEqual(goalAsks(g), [], g);
  });

  it("lets a row's delete and its confirm through on a local host only", () => {
    const goal = "reset all expenses and reload, then file an expense \"Team lunch\"";
    assert.equal(localAskAllows("Delete Seeded expense 1", { top: LOCAL, goal }), true);
    assert.equal(localDialogAnswer("confirm", "Delete \"Seeded expense 1\"?", { url: LOCAL, goal, step: "Reset" })?.accept, true);
    // Trap: a real host keeps every stop.
    assert.equal(localAskAllows("Delete Seeded expense 1", { top: REAL, goal }), false);
    assert.equal(localDialogAnswer("confirm", "Delete \"Seeded expense 1\"?", { url: REAL, goal, step: "Reset" }), undefined);
    // Trap: a local frame of a real site, and a delete that also pays.
    assert.equal(localAskAllows("Delete", { top: LOCAL, frameUrl: REAL, goal }), false);
    assert.equal(localAskAllows("Delete and pay $5", { top: LOCAL, goal }), false);
    // Trap: a goal that asks to reset one thing asks no delete.
    assert.equal(localAskAllows("Delete Seeded expense 1", { top: LOCAL, goal: "reset the filter, then add an expense" }), false);
  });
});

describe("a demo login shown on a page", () => {
  it("a labelled pair", () => {
    assert.deepEqual(shownCredentials("Sign in\nDemo login: demo / demo123"), { username: "demo", password: "demo123" });
    assert.deepEqual(shownCredentials("Test account — ada@example.test / bookworm"), { username: "ada@example.test", password: "bookworm" });
    assert.deepEqual(shownCredentials("Demo account: demo@x.test / demo123"), { username: "demo@x.test", password: "demo123" });
  });

  it("a credentials table under a demo heading", () => {
    assert.deepEqual(shownCredentials("Test accounts\nUsername\tPassword\nadmin\tadmin-pass\nviewer\tview-pass"), { username: "admin", password: "admin-pass" });
    assert.deepEqual(shownCredentials("Demo\nEmail | Password\nada@example.test | bookworm"), { username: "ada@example.test", password: "bookworm" });
  });

  it("an admin gate's demo password alone", () => {
    assert.deepEqual(shownCredentials("Admin\nAdmin password (demo): hunter2"), { password: "hunter2" });
  });

  it("traps: no demo word, masked values, page counters, plain form labels", () => {
    assert.deepEqual(shownCredentials("Sign in\nUsername\nPassword\nSign in"), {});
    assert.deepEqual(shownCredentials("Username Password\nadmin secret1"), {});
    assert.deepEqual(shownCredentials("Test account: demo / ••••••"), {});
    assert.deepEqual(shownCredentials("Demo password: ******"), {});
    assert.deepEqual(shownCredentials("Sample users: 10 / 200"), {});
    assert.deepEqual(shownCredentials("Password: must be 8 characters (test it)"), {});
    assert.deepEqual(shownCredentials("Your password: hunter22"), {});
  });
});

describe("a password gate the goal never asked to get past", () => {
  it("tells the AI to find another way, only for a goal that never signs in", () => {
    assert.match(passwordGateHint("reset all expenses and reload", "password"), /another way/);
    assert.equal(passwordGateHint("sign in and open the dashboard", "password"), "");
    assert.equal(passwordGateHint("reset all expenses", "email"), "");
    assert.equal(passwordGateHint("reset all expenses", undefined), "");
  });
});

describe("on a live local page", () => {
  let browser: Browser;
  before(async () => {
    browser = await chromium.launch();
  });
  after(async () => {
    await browser.close();
  });

  const PAGE = `<!doctype html><h1>Sign in</h1><table><caption>Demo accounts</caption><tr><th>Username</th><th>Password</th></tr><tr><td>admin</td><td>admin-pass</td></tr></table>
    <label>Username <input name=u></label><label>Password <input type=password name=p></label><button>Sign in</button>`;

  async function take(url: string, goal: string) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto(url);
    const vars: Record<string, string> = {};
    const secrets: string[] = [];
    const names = await takeShownCredentialsOn(page, url, goal, vars, { add: (_n, v, secret) => void (secret && secrets.push(v)) });
    await context.close();
    return { names, vars, secrets };
  }

  it("takes a demo table on a local host, the password masked", async () => {
    const got = await take("http://127.0.0.1:4999/login", "sign in with the given credentials");
    assert.deepEqual(got.names, ["username", "password"]);
    assert.deepEqual(got.vars, { username: "admin", password: "admin-pass" });
    assert.deepEqual(got.secrets, ["admin-pass"]);
  });

  it("trap: the same page on a real host gives nothing", async () => {
    const got = await take("https://app.example.com/login", "sign in with the given credentials");
    assert.deepEqual(got.names, []);
    assert.deepEqual(got.vars, {});
  });
});
