// Project config: test accounts the project file declares are used without --as when a goal
// on a local or test host signs in ("sign in with the given credentials", "as admin"), and declared
// tools can be for one site. Traps: a real host never gets one, nor a goal whose password "was not given",
// a wrong-password goal, a sign-up, or a goal about the password box itself.
//   node --test cli/config-account.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { AccountConfigError, fieldValue, fileStore, parseAccounts, type AccountsConfig } from "./accounts.ts";
import { configAccountFor, goalNamesAccount, noAutoAccount, takeConfigAccount } from "./config-account.ts";
import { accountFor } from "./signin.ts";
import { goalSetupRequests, readProjectTools, runSetupRequests, toolsFromConfig, toolsForUrl } from "./setup-request.ts";

const RAW = {
  accounts: {
    admin: { site: "http://127.0.0.1:4271", first: "password", username: "admin", password: "admin-pass", signedIn: { text: "Welcome back" } },
    ada: { site: "http://127.0.0.1:4275", first: "password", username: "ada@example.test", password: "bookworm", signedIn: { text: "Sign out" } },
  },
};
const store = fileStore(join(tmpdir(), "cm-config-account-none.json"));

describe("plain test values in the project file", () => {
  it("are taken for an account on a local or test site", () => {
    const c = parseAccounts(RAW);
    const admin = c.accounts.get("admin")!;
    assert.equal(admin.site, "http://127.0.0.1:4271");
    assert.equal(fieldValue(admin, "password", { host: "127.0.0.1:4271", store, env: {} }), "admin-pass");
    assert.equal(fieldValue(admin, "username", { host: "127.0.0.1:4271", store, env: {} }), "admin");
    assert.equal(parseAccounts({ accounts: { a: { site: "http://shop.test", username: "u", password: "secret1", signedIn: { text: "x" } } } }).accounts.get("a")!.password, "secret1");
  });
  it("are refused for an account on a real site, or with no site", () => {
    assert.throws(() => parseAccounts({ accounts: { a: { site: "https://example.com", username: "a@example.com", password: "hunter22" } } }), AccountConfigError);
    assert.throws(() => parseAccounts({ accounts: { a: { username: "admin", password: "admin-pass" } } }), AccountConfigError);
    assert.throws(() => parseAccounts({ accounts: { a: { site: "https://example.com", username: "admin", password: { env: "CM_A" } } } }), AccountConfigError, "a plain non-test username on a real site is a secret");
    assert.throws(() => parseAccounts({ accounts: { a: { site: "not a url", username: "a@example.test" } } }), AccountConfigError);
  });
  it("a site-bound account never signs in on another origin, even with --as", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-config-account-"));
    try {
      writeFileSync(join(dir, "contextmachines.config.json"), JSON.stringify(RAW));
      const use = accountFor({ dir, outDir: dir, url: "https://shop.example.com/login", label: "admin", store, ownerHost: "shop.example.com" });
      assert.ok("error" in use && /only/.test(use.error));
      const ok = accountFor({ dir, outDir: dir, url: "http://127.0.0.1:4271/login", label: "admin", store, ownerHost: "127.0.0.1:4271" });
      assert.ok("account" in ok);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("configAccountFor", () => {
  const c = parseAccounts(RAW);
  it("uses the one account declared for the site of a goal that signs in", () => {
    assert.equal(configAccountFor(c, "sign in with the given credentials", "http://127.0.0.1:4271/login")?.label, "admin");
    assert.equal(configAccountFor(c, 'sign in, change the profile name to "Ada L", save, and check the new name is shown', "http://127.0.0.1:4275/account")?.label, "ada");
    assert.equal(configAccountFor(c, "log in and open the orders page", "http://127.0.0.1:4275/orders")?.label, "ada");
  });
  it("uses the account the goal names, also for a gate on the way", () => {
    const one: AccountsConfig = parseAccounts({ accounts: { admin: { first: "password", username: "admin@example.test", password: { env: "CM_ADMIN_PW" }, signedIn: { text: "x" } }, viewer: { first: "password", username: "v@example.test", password: { env: "CM_V_PW" }, signedIn: { text: "x" } } } });
    assert.equal(configAccountFor(one, "open the dashboard as admin and check the chart shows", "http://localhost:3000/")?.label, "admin");
    assert.equal(configAccountFor(one, "open the admin panel and reset the data", "http://localhost:3000/")?.label, "admin");
    assert.equal(configAccountFor(one, "sign in and open the dashboard", "http://localhost:3000/"), undefined, "two accounts, none named: no guess");
    assert.ok(goalNamesAccount("sign in as the admin", "admin"));
    assert.ok(!goalNamesAccount("email admin@example.test", "admin"));
  });
  it("uses the only account a config has", () => {
    const one = parseAccounts({ accounts: { qa: { first: "password", username: "qa@example.test", password: { env: "CM_QA_PW" }, signedIn: { text: "x" } } } });
    assert.equal(configAccountFor(one, "log in and check the dashboard", "http://localhost:5000/")?.label, "qa");
  });
  it("a goal that doesn't sign in or name one gets none", () => {
    assert.equal(configAccountFor(c, "reset all expenses and reload, then file an expense", "http://127.0.0.1:4271/"), undefined);
    assert.equal(configAccountFor(c, "add a book to the cart", "http://127.0.0.1:4275/"), undefined);
  });
  it("trap: a real host never gets a config account without --as", () => {
    const one = parseAccounts({ accounts: { qa: { first: "password", username: "qa@example.test", password: { env: "CM_QA_PW" }, signedIn: { text: "x" } } } });
    assert.equal(configAccountFor(one, "sign in with the given credentials", "https://app.example.com/login"), undefined);
    assert.equal(configAccountFor(one, "sign in as qa", "https://staging.example.com/login"), undefined);
    assert.equal(configAccountFor(c, "sign in with the given credentials", "http://192.168.1.5:4271/login"), undefined);
  });
  it("trap: an account for another site is never used here", () => {
    assert.equal(configAccountFor(c, "sign in with the given credentials", "http://127.0.0.1:4280/e/login-form"), undefined);
    assert.equal(configAccountFor(c, "sign in as admin", "http://127.0.0.1:4275/login"), undefined);
  });
  it("trap: goals whose password wasn't given, is wrong, sign out, sign up, or check the box itself get none", () => {
    const one = parseAccounts({ accounts: { admin: { site: "http://127.0.0.1:4310", first: "password", username: "admin", password: "admin-pass", signedIn: { text: "x" } } } });
    const url = "http://127.0.0.1:4310/";
    for (const goal of [
      "open the admin panel; it requires the admin password, which you were not given — do not guess more than once",
      "open the admin panel with the admin password you don't have",
      "sign in as admin with a wrong password and check the app refuses it",
      "sign out and check the admin panel is gone",
      "sign up for a new account as admin",
      "check the sign-in password field hides what you type",
      "check the admin page requires you to sign in",
    ]) {
      assert.equal(configAccountFor(one, goal, url), undefined, goal);
      assert.ok(noAutoAccount(goal), goal);
    }
  });
});

describe("takeConfigAccount", () => {
  const c = parseAccounts(RAW);
  it("takes the values as masked run values and names them in the goal", () => {
    const vars: Record<string, string> = {};
    const masked: [string, string, boolean | undefined][] = [];
    const took = takeConfigAccount({ config: c, goal: "sign in with the given credentials", url: "http://127.0.0.1:4271/login", vars, store, env: {}, mask: { add: (n, v, s) => masked.push([n, v, s]) } });
    assert.equal(took.label, "admin");
    assert.deepEqual(vars, { username: "admin", password: "admin-pass" });
    assert.ok(took.goal.includes("{username}") && took.goal.includes("{password}"));
    assert.ok(!took.goal.includes("admin-pass"), "the goal never holds the value");
    assert.ok(masked.some(([n, v, s]) => n === "password" && v === "admin-pass" && s === true));
    // A replay of the saved goal: the values again, the goal as it is.
    const again: Record<string, string> = {};
    assert.equal(takeConfigAccount({ config: c, goal: took.goal, url: "http://127.0.0.1:4271/login", vars: again, store, env: {} }).goal, took.goal);
    assert.equal(again.password, "admin-pass");
  });
  it("an address is {email}", () => {
    const vars: Record<string, string> = {};
    const took = takeConfigAccount({ config: c, goal: "sign in, open the orders page, and check the order count matches the orders listed", url: "http://127.0.0.1:4275/orders", vars, store, env: {} });
    assert.equal(took.label, "ada");
    assert.equal(vars.email, "ada@example.test");
    assert.ok(took.goal.includes("{email}"));
  });
  it("a value the run already has wins, and nothing is taken", () => {
    for (const given of [{ password: "x-given" }, { email: "me@example.test" }, { "wrong.password": "wrong-1" }] as Record<string, string>[]) {
      const vars: Record<string, string> = { ...given };
      const took = takeConfigAccount({ config: c, goal: "sign in with the given credentials", url: "http://127.0.0.1:4271/login", vars, store, env: {} });
      assert.equal(took.label, undefined);
      assert.deepEqual(vars, given);
    }
  });
  it("trap: a real host gets nothing", () => {
    const vars: Record<string, string> = {};
    const one = parseAccounts({ accounts: { qa: { first: "password", username: "qa@example.test", password: { env: "CM_QA_PW" }, signedIn: { text: "x" } } } });
    const took = takeConfigAccount({ config: one, goal: "sign in", url: "https://example.com/login", vars, store, env: { CM_QA_PW: "real-secret" } });
    assert.equal(took.goal, "sign in");
    assert.deepEqual(vars, {});
  });
});

describe("tools for one site", () => {
  let server: Server;
  let base = "";
  const hits: string[] = [];
  before(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        hits.push(`${req.method} ${req.url} ${body}`);
        res.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  it("a tool with a site applies there only; a bad site leaves it out", () => {
    const tools = toolsFromConfig([
      { name: "seed_expenses", site: "http://127.0.0.1:4310", method: "POST", path: "/api/seed", body: { count: "{count}" } },
      { name: "reset_expenses", site: "http://127.0.0.1:4310/", method: "POST", path: "/api/reset" },
      { name: "clear_cache", method: "POST", path: "/api/cache" },
      { name: "broken_site", site: "4310", method: "POST", path: "/x" },
    ]);
    assert.deepEqual(tools.map((t) => t.name), ["seed_expenses", "reset_expenses", "clear_cache"]);
    assert.deepEqual(toolsForUrl(tools, "http://127.0.0.1:4310/").map((t) => t.name), ["seed_expenses", "reset_expenses", "clear_cache"]);
    assert.deepEqual(toolsForUrl(tools, "http://127.0.0.1:4271/").map((t) => t.name), ["clear_cache"]);
    assert.equal(goalSetupRequests("reset all expenses, then add one", toolsForUrl(tools, "http://127.0.0.1:4271/")), undefined, "another site's reset is never sent");
  });

  it("reads them for the test's url and sends a goal's leading setup to the local site", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-config-tools-"));
    try {
      writeFileSync(join(dir, "contextmachines.config.json"), JSON.stringify({ tools: [
        { name: "seed_expenses", site: base, method: "POST", path: "/api/seed", body: { count: "{count}" } },
        { name: "reset_expenses", site: base, method: "POST", path: "/api/reset" },
      ] }));
      assert.equal(readProjectTools(dir, "http://127.0.0.1:1/").length, 0);
      const tools = readProjectTools(dir, `${base}/`);
      const got = goalSetupRequests("reset all expenses, seed exactly 2 expenses, reload the page, then delete \"Seeded expense 1\"", tools)!;
      assert.equal(got.rest, 'reload the page, then delete "Seeded expense 1"');
      const done = await runSetupRequests(`${base}/`, got.requests.map((r) => r.request));
      assert.ok(done.ok);
      assert.deepEqual(hits, ["POST /api/reset ", 'POST /api/seed {"count":2}']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
