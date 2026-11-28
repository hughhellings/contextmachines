// The project's test accounts are used by every run that signs in: the picker, each
// path a person can run from (Generate then Run, Run straight from the goal, a saved test, Run all,
// schedules), the first account becoming the default, and BLOCKED (never FAIL) when there's none.
//   node --test cli/app/use-account.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { kindOf } from "../../packages/scanner/src/tester/plan.ts";
import { afterSignIn } from "../../packages/scanner/src/tester/signedin.ts";
import { NOT_SIGNING_IN } from "../../packages/scanner/src/tester/types.ts";
import { markSignInOk } from "../accounts.ts";
import { redact } from "../report.ts";
import { codeFix } from "../signin.ts";
import type { PlanStep } from "./contracts.ts";
import { createDataApi } from "./data/api.ts";
import { blockedGroupOf } from "./data/history.ts";
import { goalSignsIn, PICK_ACCOUNT, pickAccount, quietAboutSignIn, SIGNS_IN } from "./pick-account.ts";
import { blockedResult, createApp, signedInFirst, type AppHost, type AppItem } from "./wire.ts";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-use-account-"));
  dirs.push(d);
  return d;
};

const login = (id: string, accountLabel?: string): PlanStep => ({ id, title: "Sign in", intent: "Sign in", check: { kind: "signed_in" }, kind: "login", checkMode: "measured", enabled: true, ...(accountLabel ? { accountLabel } : {}) });
const look = (id: string): PlanStep => ({ id, title: "See the dashboard", intent: "Look at the dashboard", check: { kind: "text_visible", text: "Dashboard" }, kind: "assert", checkMode: "measured", enabled: true });

describe("pickAccount: which account a run signs in as", () => {
  const two = [{ label: "admin", whenToUse: "billing and settings" }, { label: "viewer", whenToUse: "read-only checks of reports" }];
  it("the step's own, then the goal's 'as <label>', then the default, then the only one", () => {
    assert.deepEqual(pickAccount({ goal: "Sign in", step: "viewer", defaultAccount: "admin", accounts: two }), { label: "viewer", why: "step" });
    assert.deepEqual(pickAccount({ goal: "Sign in as viewer and see reports", defaultAccount: "admin", accounts: two }), { label: "viewer", why: "named" });
    assert.deepEqual(pickAccount({ goal: "Sign in and see reports", defaultAccount: "admin", accounts: two }), { label: "admin", why: "default" });
    assert.deepEqual(pickAccount({ goal: "Sign in", accounts: [{ label: "avery" }] }), { label: "avery", why: "only" });
    // The step's own account missing here (another environment, or deleted): asked, never swapped.
    const gone = pickAccount({ goal: "Sign in", step: "gone", accounts: [{ label: "avery" }] });
    assert.ok("ask" in gone && gone.missing === "gone", JSON.stringify(gone));
    assert.match((gone as { ask: string }).ask, /The Login step signs in as gone, and there's no gone account on this address \(it has avery\)/);
  });
  it("several and no default: the one whose 'when to use' the goal matches, else it asks", () => {
    assert.deepEqual(pickAccount({ goal: "Sign in and change the billing settings", accounts: two }), { label: "admin", why: "matched" });
    const asked = pickAccount({ goal: "Sign in and check the dashboard loads", accounts: two });
    assert.ok("ask" in asked);
    assert.ok(asked.ask.startsWith(PICK_ACCOUNT));
    assert.match(asked.ask, /admin, viewer/);
    assert.deepEqual(pickAccount({ goal: "Sign in", accounts: [] }), { none: true });
  });
  it("a sign-in goal is seen as one ('Sign in…', 'log in as admin', 'login')", () => {
    for (const g of ["Sign in and check the Dashboard page loads", "log in as admin", "Login, then open reports", "signs in"]) assert.ok(SIGNS_IN.test(g), g);
    assert.ok(!SIGNS_IN.test("Open the pricing page"));
  });
});

describe("a planned step that types a password and signs in is a Login card (the user's step 1)", () => {
  it("'Sign in with email' / 'Fill the Email address and Password fields … press the Sign in button' is login", () => {
    assert.equal(kindOf({ title: "Sign in with email", intent: "Fill the Email address and Password fields with test values (auto) and press the Sign in button.", check: { kind: "element_visible", role: "link", name: "Dashboard" } }), "login");
    assert.equal(kindOf({ title: "Enter your details", intent: "Fill the Email address and Password fields and press the Sign in button.", check: { kind: "element_visible", role: "link", name: "Dashboard" } }), "login");
    assert.equal(kindOf({ title: "Open the Dashboard page", intent: "Click the Dashboard link", check: { kind: "url_contains", text: "dashboard" } }), "act");
  });
});

/** The app with a fake host: runs are captured, accounts come from `accounts`. */
async function rig(o: { accounts: { label: string; whenToUse?: string }[]; signInOk?: boolean; defaultAccount?: string }) {
  const dir = tmp();
  const outDir = join(dir, "contextmachines");
  const ran: AppItem[][] = [];
  const host = {
    outDir, projectDir: dir, ai: undefined, vars: {}, mask: (s: string) => s, allowHosts: [], headed: false,
    emit: () => {}, busy: () => false, stop: async () => false, run: (items: AppItem[]) => void ran.push(items), begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
    viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1",
    accountsView: () => ({ ok: true, host: "127.0.0.1:4567", accounts: o.accounts.map((a) => ({ label: a.label, first: "password", ...(a.whenToUse ? { whenToUse: a.whenToUse } : {}), set: { password: true } })) }),
  } as unknown as AppHost;
  if (o.signInOk !== false) markSignInOk(outDir, "127.0.0.1:4567");
  const app = createApp(host);
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.data.dispatch(method, path, body);
    return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
  };
  const made = await call("POST", "/api/projects", { name: "Fixture", url: "http://127.0.0.1:4567/" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const pid = (made.body.project as { id: string }).id;
  if (o.defaultAccount) assert.equal((await call("POST", `/api/projects/${pid}`, { defaultAccount: o.defaultAccount })).status, 200);
  return { app, call, pid, ran, outDir };
}

describe("every way to run signs in as the project's account", () => {
  it("Run straight from the goal, one account, no default: signs in as it (the user's path)", async () => {
    const r = await rig({ accounts: [{ label: "avery" }] });
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, goal: "Sign in and check the Dashboard page loads", source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(r.ran[0]![0]!.as, "avery");
  });
  it("Run straight from the goal, two accounts, the goal says 'as viewer': viewer", async () => {
    const r = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }] });
    await r.call("POST", "/api/runs", { projectId: r.pid, goal: "Sign in as viewer and check the dashboard loads", source: "manual" });
    assert.equal(r.ran[0]![0]!.as, "viewer");
  });
  it("Run straight from the goal, two accounts, nothing said: asks 'Pick the account to sign in as.' and runs nothing", async () => {
    const r = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }] });
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, goal: "Sign in and check the dashboard loads", source: "manual" });
    assert.equal(res.status, 409);
    assert.match(res.body.error!, /^Pick the account to sign in as\./);
    assert.equal(r.ran.length, 0);
  });
  it("two accounts with a default: the default", async () => {
    const r = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }], defaultAccount: "admin" });
    await r.call("POST", "/api/runs", { projectId: r.pid, goal: "Sign in and check the dashboard loads", source: "manual" });
    assert.equal(r.ran[0]![0]!.as, "admin");
  });
  it("a goal quiet about signing in runs as the clear account; an address not confirmed as your own never signs in", async () => {
    const r = await rig({ accounts: [{ label: "avery" }] });
    await r.call("POST", "/api/runs", { projectId: r.pid, goal: "Open the pricing page", source: "manual" });
    assert.equal(r.ran[0]![0]!.as, "avery");
    const no = await rig({ accounts: [{ label: "avery" }], signInOk: false });
    await no.call("POST", "/api/runs", { projectId: no.pid, goal: "Sign in and check the Dashboard page loads", source: "manual" });
    assert.equal(no.ran[0]![0]!.as, undefined);
  });
  it("Generate then Run: a Login card with no account takes the default; several and none said is asked in the editor (409)", async () => {
    const r = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }], defaultAccount: "viewer" });
    await r.call("POST", "/api/runs", { projectId: r.pid, goal: "Sign in and check the dashboard loads", steps: [login("s1"), look("s2")], source: "manual" });
    assert.equal(r.ran[0]![0]!.as, "viewer");
    assert.equal(r.ran[0]![0]!.cards![0]!.accountLabel, "viewer");
    const ask = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }] });
    const res = await ask.call("POST", "/api/runs", { projectId: ask.pid, goal: "Sign in and check the dashboard loads", steps: [login("s1"), look("s2")], source: "manual" });
    assert.equal(res.status, 409);
    assert.match(res.body.error!, /^Pick the account to sign in as\./);
  });
  it("a saved test and Run all with several accounts and nothing said: BLOCKED ACCOUNT_NOT_CHOSEN, written as a run (no one to ask)", async () => {
    const r = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }] });
    const t = await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Dash", goal: "Sign in and check the dashboard loads", steps: [login("s1"), look("s2")], origin: "describe" });
    const id = (t.body.test as { id: string }).id;
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: id, source: "manual" });
    const item = r.ran[0]![0]!;
    assert.equal(item.blocked?.code, "ACCOUNT_NOT_CHOSEN");
    assert.match(item.blocked!.reason, /Pick the account to sign in as\./);
    const result = blockedResult(item);
    assert.equal(result.verdict, "blocked");
    assert.equal(result.code, "ACCOUNT_NOT_CHOSEN");
    assert.deepEqual(result.steps.map((s) => s.verdict), ["blocked", "skipped"]);
    assert.equal(blockedGroupOf(result), "credentials");
    const g = await r.call("POST", `/api/projects/${r.pid}/groups`, { name: "All", testIds: [id] });
    await r.call("POST", "/api/runs", { projectId: r.pid, groupId: (g.body.group as { id: string }).id, source: "group" });
    assert.equal(r.ran[1]![0]!.blocked?.code, "ACCOUNT_NOT_CHOSEN");
  });
  it("a saved test with one account: signs in as it", async () => {
    const r = await rig({ accounts: [{ label: "avery" }] });
    const t = await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Dash", goal: "Sign in and check the dashboard loads", steps: [login("s1"), look("s2")], origin: "describe" });
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: (t.body.test as { id: string }).id, source: "manual" });
    assert.equal(r.ran[0]![0]!.as, "avery");
    assert.equal(r.ran[0]![0]!.blocked, undefined);
  });
});

describe("the data layer", () => {
  it("Generate: the Login cards come back with the account the goal names, else the default, else the only one", async () => {
    const plan = (steps: PlanStep[]) => async () => steps.map((s) => ({ ...s }));
    const mk = (accounts: { label: string }[], defaultAccount?: string) => {
      const dir = tmp();
      const api = createDataApi({ dataDir: join(dir, "app"), defaultDir: dir, isSignInOk: () => true, accounts: () => accounts.map((a) => ({ ...a, host: "h", firstStep: "password" })), plan: plan([login("s1"), look("s2")]) });
      const pid = api.store.createProject({ name: "P", url: "http://127.0.0.1:4567/", dir }).id;
      if (defaultAccount) api.store.updateProject(pid, { defaultAccount });
      return { api, pid };
    };
    const go = async (m: ReturnType<typeof mk>, goal: string) => ((await m.api.dispatch("POST", "/api/plan", { projectId: m.pid, goal })).body as unknown as { steps: PlanStep[] }).steps;
    assert.equal((await go(mk([{ label: "admin" }, { label: "viewer" }]), "Sign in as viewer and check the dashboard"))[0]!.accountLabel, "viewer");
    assert.equal((await go(mk([{ label: "admin" }, { label: "viewer" }], "admin"), "Sign in and check the dashboard"))[0]!.accountLabel, "admin");
    assert.equal((await go(mk([{ label: "avery" }]), "Sign in and check the dashboard"))[0]!.accountLabel, "avery");
    assert.equal((await go(mk([{ label: "admin" }, { label: "viewer" }]), "Sign in and check the dashboard"))[0]!.accountLabel, undefined, "unsure: left for the editor to ask");
  });
  it("the first account saved becomes the project's default; a second doesn't replace it; no password in the answer", async () => {
    const dir = tmp();
    const saved: string[] = [];
    const api = createDataApi({ dataDir: join(dir, "app"), defaultDir: dir, isSignInOk: () => true, saveAccount: (r) => void saved.push(r.label), accounts: () => saved.map((label) => ({ label, host: "h", firstStep: "password" })) });
    const pid = api.store.createProject({ name: "P", url: "http://127.0.0.1:4567/", dir }).id;
    const first = await api.dispatch("POST", `/api/projects/${pid}/accounts`, { label: "avery", username: "avery@example.test", password: "s3cret-pw-" + "123456" });
    assert.equal(first.status, 200);
    assert.equal((first.body as unknown as { project: { defaultAccount?: string } }).project.defaultAccount, "avery");
    assert.doesNotMatch(JSON.stringify(first.body), /s3cret-pw-123456/);
    await api.dispatch("POST", `/api/projects/${pid}/accounts`, { label: "viewer", password: "another-pw-123456" });
    assert.equal(api.store.project(pid).defaultAccount, "avery");
  });
});

describe("a goal run as an account starts signed in", () => {
  it("planned steps that open the sign-in page or sign in are dropped; the others as planned", () => {
    const out = afterSignIn([
      { title: "Open the sign-in page", intent: "Click Sign in in the header", check: { kind: "url_contains", text: "/login" } },
      { title: "Sign in as viewer", intent: "Sign in", check: { kind: "signed_in" } },
      { title: "Check the dashboard loads", intent: "Look at the dashboard", check: { kind: "title_contains", text: "Dashboard" } },
    ], "Sign in and check the dashboard loads", "viewer");
    assert.deepEqual(out.steps.map((s) => s.check.kind), ["title_contains"]);
    // A sign-in step's guessed address is passed by the session (dropped); a later step's address check stays.
    const guessed = afterSignIn([
      { title: "Sign in with test credentials", intent: "Fill the form and press Sign in", check: { kind: "url_contains", text: "dashboard" } },
      { title: "Open reports", intent: "Click Reports", check: { kind: "url_contains", text: "/reports" } },
    ], "Sign in and open reports", "viewer");
    assert.deepEqual(guessed.steps.map((s) => s.check.kind), ["url_contains"]);
    assert.equal(guessed.steps[0]!.title, "Open reports");
  });
});

describe("a goal that says nothing about signing in", () => {
  it("runs as the only account, so the tester never meets the sign-in page with no account to use", async () => {
    const r = await rig({ accounts: [{ label: "owner" }] });
    for (const goal of ["pop a new fern on the windowsill", "add a contact called Robin", "book a table for two"]) {
      const res = await r.call("POST", "/api/runs", { projectId: r.pid, goal, source: "manual" });
      assert.equal(res.status, 202, JSON.stringify(res.body));
      assert.equal(r.ran.at(-1)![0]!.as, "owner", goal);
    }
  });
  it("runs as the default of several, or the one it names; with several and none clear it runs signed out (never a guess, never a 409)", async () => {
    const d = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }], defaultAccount: "viewer" });
    await d.call("POST", "/api/runs", { projectId: d.pid, goal: "add a new booking", source: "manual" });
    assert.equal(d.ran[0]![0]!.as, "viewer");
    const n = await rig({ accounts: [{ label: "admin" }, { label: "viewer" }] });
    await n.call("POST", "/api/runs", { projectId: n.pid, goal: "as admin, add a new booking", source: "manual" });
    assert.equal(n.ran[0]![0]!.as, "admin");
    const res = await n.call("POST", "/api/runs", { projectId: n.pid, goal: "add a new booking", source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(n.ran.at(-1)![0]!.as, undefined);
  });
  it("a saved test replays as it was saved: one with no account and a quiet goal stays signed out", async () => {
    const r = await rig({ accounts: [{ label: "owner" }] });
    const t = await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Add", goal: "add a contact called Robin", steps: [look("s1")], origin: "describe" });
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: (t.body.test as { id: string }).id, source: "manual" });
    assert.equal(r.ran[0]![0]!.as, undefined);
  });
  it("quietAboutSignIn: sign-in, sign-out and failing sign-in goals aren't quiet", () => {
    for (const g of ["pop a new fern on the windowsill", "open the reports page", "add a contact"]) assert.ok(quietAboutSignIn(g), g);
    for (const g of ["Sign in and check the dashboard", "Open the Log in page and check the form shows", "Log out and check the home page", "Check /app redirects when signed out", "a wrong password is refused"]) assert.ok(!quietAboutSignIn(g), g);
  });
});

describe("the fix words", () => {
  it("each new code has a one-line fix", () => {
    assert.match(codeFix("AUTH_ACCOUNT_NEEDED", { label: "x" }, "http://127.0.0.1:4567/"), /add one under Accounts and confirm it's your own account on 127\.0\.0\.1:4567/);
    assert.match(codeFix("ACCOUNT_NOT_CHOSEN", { label: "x" }, "http://127.0.0.1:4567/"), /set a default test account in Settings/);
    assert.match(codeFix("VALUE_NEEDED", { label: "x" }, "http://127.0.0.1:4567/"), /--var/);
  });
});

describe("signing in: edge cases", () => {
  it("a goal about being signed out, a sign-in meant to fail, or a visit to the sign-in page doesn't sign in", () => {
    for (const g of ["Check /dashboard sends you to the login page when signed out", "Sign in with a wrong password and check you stay on /login", "Open the Log in page and check the form shows", "Log out and check the home page", "Visit /app without signing in and check it redirects to the login page", "Sign in with {bad.email} and see the error"]) assert.ok(!goalSignsIn(g), g);
    for (const g of ["Sign in and check the Dashboard page loads", "Go to the login page and sign in, then check the dashboard", "log in as admin", "Login, then open reports"]) assert.ok(goalSignsIn(g), g);
  });
  it("such goals run signed out in the app; afterSignIn keeps their checks", async () => {
    const r = await rig({ accounts: [{ label: "avery" }] });
    for (const goal of ["Check /dashboard sends you to the login page when signed out", "Sign in with a wrong password and check you stay on /login", "Open the Log in page and check the form shows"]) {
      const res = await r.call("POST", "/api/runs", { projectId: r.pid, goal, source: "manual" });
      assert.equal(res.status, 202, JSON.stringify(res.body));
      assert.equal(r.ran.at(-1)![0]!.as, undefined, goal);
    }
    const kept = afterSignIn([{ title: "Open /dashboard and confirm it goes to the login page", intent: "Open /dashboard while signed out", check: { kind: "url_contains", text: "login" } }], "Check /dashboard sends you to the login page when signed out", "avery");
    assert.equal(kept.steps[0]!.check.kind, "url_contains");
  });
  it("a Login card that is a negative test keeps no account", async () => {
    const r = await rig({ accounts: [{ label: "avery" }] });
    const bad: PlanStep = { id: "b1", title: "Sign in with a wrong password", intent: "Type {bad.email} and {bad.password} and press Sign in", check: { kind: "text_visible", text: "Sign in" }, kind: "login", checkMode: "measured", enabled: true };
    const t = await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Bad", goal: "A wrong password is refused", steps: [bad], origin: "describe" });
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: (t.body.test as { id: string }).id, source: "manual" });
    assert.equal(r.ran[0]![0]!.as, undefined);
    assert.equal(r.ran[0]![0]!.cards![0]!.accountLabel, undefined);
  });
  it("a saved Login card whose account isn't on this environment is BLOCKED with why, not run as another", async () => {
    const r = await rig({ accounts: [{ label: "admin" }] });
    const t = await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Dash", goal: "Sign in and check the dashboard loads", steps: [login("s1", "viewer"), look("s2")], origin: "describe" });
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: (t.body.test as { id: string }).id, source: "manual" });
    const item = r.ran[0]![0]!;
    assert.notEqual(item.as, "admin");
    assert.equal(item.blocked?.code, "ACCOUNT_NOT_CHOSEN");
    assert.match(item.blocked!.reason, /signs in as viewer, and there's no viewer account/);
  });
  it("Generate asks for the accounts on the environment's address, and skips switched-off cards", async () => {
    const dir = tmp();
    const asked: string[] = [];
    const off: PlanStep = { ...login("s0"), enabled: false };
    const api = createDataApi({ dataDir: join(dir, "app"), defaultDir: dir, isSignInOk: () => true, accounts: (_p, env) => (asked.push(env?.url ?? "project"), [{ label: "avery", host: "h", firstStep: "password" }]), plan: async () => [{ ...off }, login("s1"), look("s2")] });
    const pid = api.store.createProject({ name: "P", url: "http://127.0.0.1:4567/", dir }).id;
    const steps = ((await api.dispatch("POST", "/api/plan", { projectId: pid, goal: "Sign in and check the dashboard" })).body as unknown as { steps: PlanStep[] }).steps;
    assert.deepEqual(asked, ["http://127.0.0.1:4567/"]);
    assert.equal(steps[0]!.accountLabel, undefined);
    assert.equal(steps[1]!.accountLabel, "avery");
  });
  it("Run all runs every test in the project", async () => {
    const r = await rig({ accounts: [{ label: "avery" }] });
    await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Dash", goal: "Sign in and check the dashboard loads", steps: [login("s1"), look("s2")], origin: "describe" });
    await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Look", goal: "See the dashboard", steps: [look("s3")], origin: "describe" });
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(r.ran[0]!.length, 2);
    assert.equal(r.ran[0]!.find((i) => i.goal.startsWith("Sign in"))!.as, "avery");
  });
  it("a generated Login card's address guess is passed by the session the app signed in (proof issue 1)", () => {
    const card: PlanStep = { ...login("s1", "admin"), check: { kind: "url_contains", text: "dashboard" } };
    const out = signedInFirst([card, look("s2")], "admin");
    assert.equal(out.cards[0]!.check.kind, "signed_in");
    assert.equal(out.cards[1]!.check.kind, "text_visible");
  });
  it("the wrong-password fix reads whole once masked (proof issue 4)", () => {
    const words = codeFix("AUTH_CREDENTIAL_INVALID", { label: "admin" }, "http://127.0.0.1:4567/");
    assert.equal(redact(words), words);
    assert.match(words, /refused admin's password, so store the right one/);
    const none = codeFix("AUTH_CREDENTIAL_UNAVAILABLE", { label: "admin" }, "http://127.0.0.1:4567/");
    assert.doesNotMatch(redact(none), /REDACTED/);
  });
  it("the editor's copy of the negative-test words is the engine's", () => {
    const page = readFileSync(join(import.meta.dirname, "ui/run/newtest.ts"), "utf8");
    assert.ok(page.includes(`const NOT_SIGNING_IN = ${NOT_SIGNING_IN.toString()};`));
  });
});
