// A saved test keeps the account its run signed in as (a goal like "sign in and take me to the
// reports page": the app signs in first, so the saved test is only "Open the reports page", and
// without the account its replay would run signed out into /login, BLOCKED AUTH_ACCOUNT_NEEDED). Each
// way to run honours it; a saved test with no Login card or account whose goal signs in picks its
// account as the goal path does; a saved step that opens a page is an Act, and its replay keeps the
// saved clicks.
//   node --test cli/app/saved-account.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { readSaved, savedPathFor, writeSaved, type SavedStep } from "../../packages/scanner/src/tester/cache.ts";
import { cardsFromSaved, savedFromCards, savedKind } from "../../packages/scanner/src/tester/plan.ts";
import type { CachedAction } from "../../packages/scanner/src/tester/types.ts";
import { markSignInOk } from "../accounts.ts";
import type { Project, TestDef } from "./contracts.ts";
import { outDirOf } from "./data/projects.ts";
import { createApp, signedInFirst, type AppHost, type AppItem } from "./wire.ts";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const URL0 = "http://127.0.0.1:4567/";
const CLICK: CachedAction[] = [{ type: "press", key: "Enter" }];
const reports = (actions = true): SavedStep => ({ title: "Open the reports page", intent: "Use the app's navigation menu to open the Reports page.", check: { kind: "url_contains", text: "reports" }, ...(actions ? { actions: CLICK } : {}) });

async function rig(o: { accounts: string[]; signInOk?: boolean; defaultAccount?: string }) {
  const dir = mkdtempSync(join(tmpdir(), "cm-saved-account-"));
  dirs.push(dir);
  const outDir = join(dir, "contextmachines");
  const ran: AppItem[][] = [];
  const host = {
    outDir, projectDir: dir, ai: undefined, vars: {}, mask: (s: string) => s, allowHosts: [], headed: false,
    emit: () => {}, busy: () => false, stop: async () => false, run: (items: AppItem[]) => void ran.push(items), begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
    viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1",
    accountsView: () => ({ ok: true, host: "127.0.0.1:4567", accounts: o.accounts.map((label) => ({ label, first: "password", set: { password: true } })) }),
  } as unknown as AppHost;
  if (o.signInOk !== false) markSignInOk(outDir, "127.0.0.1:4567");
  const app = createApp(host);
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.data.dispatch(method, path, body);
    return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
  };
  const made = await call("POST", "/api/projects", { name: "Fixture", url: URL0 });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const project = made.body.project as Project;
  if (o.defaultAccount) assert.equal((await call("POST", `/api/projects/${project.id}`, { defaultAccount: o.defaultAccount })).status, 200);
  /** A saved test on disk, as a goal run that passed writes it (ui-server: the account in `as`). */
  const save = (goal: string, steps: SavedStep[], as?: string) => {
    const path = savedPathFor(join(outDirOf(project), "tests"), goal, URL0);
    writeSaved(path, { rules: 2, goal, url: URL0, steps, ...(as ? { as } : {}) });
    return path;
  };
  const tests = async () => ((await call("GET", `/api/projects/${project.id}/tests`)).body.tests as TestDef[]);
  return { app, call, pid: project.id, ran, outDir, save, tests };
}

describe("a run that signed in first, saved: the test keeps its account", () => {
  it("the learned test carries the account (no Login card, as the app signed in first) and its step is an Act", async () => {
    const r = await rig({ accounts: ["avery"] });
    r.save("sign in please and take me to the reports page", [reports()], "avery");
    const [t] = await r.tests();
    assert.equal(t!.account, "avery");
    assert.deepEqual(t!.steps.map((s) => [s.title, s.kind, s.accountLabel]), [["Open the reports page", "act", undefined]]);
  });
  it("a first step that only mentions a Sign in link on its way stays an Act with its own check (never a Login card that loses it)", async () => {
    const r = await rig({ accounts: ["admin"] });
    const settings: SavedStep = { title: "Open the Settings page", intent: "Click the Sign in link, then Account settings", check: { kind: "url_contains", text: "settings" }, actions: CLICK };
    r.save("Sign in and open the Settings page", [settings], "admin");
    const [t] = await r.tests();
    assert.equal(t!.account, "admin");
    assert.deepEqual(t!.steps.map((s) => [s.kind, s.check.kind, s.accountLabel]), [["act", "url_contains", undefined]]);
    // A first step that does sign in is still the Login card, as before.
    const l = await rig({ accounts: ["admin"] });
    l.save("Sign in and open the Settings page", [{ title: "Sign in", intent: "Sign in with {admin.username} and {admin.password}", check: { kind: "signed_in" }, actions: CLICK }, settings], "admin");
    const [u] = await l.tests();
    assert.equal(u!.account, undefined);
    assert.deepEqual(u!.steps.map((s) => [s.kind, s.accountLabel]), [["login", "admin"], ["act", undefined]]);
  });
  it("Run signs in as it first, replays the saved clicks (replayable, nothing switched off)", async () => {
    const r = await rig({ accounts: ["avery", "viewer"] });
    r.save("sign in please and take me to the reports page", [reports()], "avery");
    const [t] = await r.tests();
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, testId: t!.id, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const item = r.ran[0]![0]!;
    assert.equal(item.as, "avery");
    assert.equal(item.blocked, undefined);
    assert.equal(item.replayable, true);
    // No Login card: signedInFirst leaves the cards as they are, and the step keeps its saved clicks.
    const first = signedInFirst(item.cards!, item.as);
    assert.equal(first.skipped.size, 0);
    assert.deepEqual(first.cards, item.cards);
    const plan = savedFromCards(first.cards, { goal: item.goal, url: item.url, previous: item.previous! });
    assert.deepEqual(plan.test.steps[0]!.actions, CLICK);
    assert.equal(plan.test.draft, undefined);
    assert.equal(plan.test.as, "avery");
  });
  it("Run all, a group and a schedule sign in as it too", async () => {
    const r = await rig({ accounts: ["avery", "viewer"] });
    r.save("sign in please and take me to the reports page", [reports()], "avery");
    const [t] = await r.tests();
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    assert.equal(r.ran[0]![0]!.as, "avery");
    const g = await r.call("POST", `/api/projects/${r.pid}/groups`, { name: "All", testIds: [t!.id] });
    await r.call("POST", "/api/runs", { projectId: r.pid, groupId: (g.body.group as { id: string }).id, source: "group" });
    assert.equal(r.ran[1]![0]!.as, "avery");
    r.app.data.scheduler.save(r.pid, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    await r.app.data.scheduler.tick(new Date("2026-11-18T10:00:05Z"));
    assert.equal(r.ran[2]![0]!.as, "avery");
    assert.equal(r.ran[2]![0]!.source, "scheduled");
  });
  it("editing the test keeps the account in its file (`as`), and it can be cleared", async () => {
    const r = await rig({ accounts: ["avery"] });
    const path = r.save("sign in please and take me to the reports page", [reports()], "avery");
    const [t] = await r.tests();
    const up = await r.call("POST", `/api/tests/${t!.id}`, { name: "Reports" });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.equal((up.body.test as TestDef).account, "avery");
    assert.equal(readSaved(path).as, "avery");
    const bad = await r.call("POST", `/api/tests/${t!.id}`, { account: "Avery Password!" });
    assert.equal(bad.status, 400);
    const cleared = await r.call("POST", `/api/tests/${t!.id}`, { account: null });
    assert.equal((cleared.body.test as TestDef).account, undefined);
  });
  it("an address not confirmed as your own never signs in as it: refused, and a schedule leaves it out", async () => {
    const r = await rig({ accounts: ["avery"], signInOk: false });
    r.save("sign in please and take me to the reports page", [reports()], "avery");
    const [t] = await r.tests();
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, testId: t!.id, source: "manual" });
    assert.equal(res.status, 409);
    r.app.data.scheduler.save(r.pid, { preset: "hourly", timeZone: "UTC", target: { all: true } });
    await r.app.data.scheduler.tick(new Date("2026-11-18T10:00:05Z"));
    assert.equal(r.ran.length, 0);
  });
  it("its account no longer on this address: BLOCKED with why, never signed in as another", async () => {
    const r = await rig({ accounts: ["admin", "viewer"] });
    r.save("sign in please and take me to the reports page", [reports()], "avery");
    const [t] = await r.tests();
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: t!.id, source: "manual" });
    const item = r.ran[0]![0]!;
    assert.equal(item.as, undefined);
    assert.equal(item.blocked?.code, "ACCOUNT_NOT_CHOSEN");
    assert.match(item.blocked!.reason, /signs in as avery, and there's no avery account/);
  });
});

describe("never signed in behind the person's back, never as another", () => {
  it("every account gone from this address: BLOCKED with why, never run signed out into /login", async () => {
    const r = await rig({ accounts: [] });
    r.save("sign in please and take me to the reports page", [reports()], "avery");
    const [t] = await r.tests();
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: t!.id, source: "manual" });
    const item = r.ran[0]![0]!;
    assert.equal(item.as, undefined);
    assert.equal(item.blocked?.code, "ACCOUNT_NOT_CHOSEN");
    assert.match(item.blocked!.reason, /signs in as avery, and there's no avery account/);
  });
  it("its own account missing while the default is there: BLOCKED, never swapped for the default", async () => {
    const r = await rig({ accounts: ["admin", "viewer"], defaultAccount: "admin" });
    r.save("sign in please and take me to the reports page", [reports()], "avery");
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    assert.equal(r.ran[0]![0]!.as, undefined);
    assert.equal(r.ran[0]![0]!.blocked?.code, "ACCOUNT_NOT_CHOSEN");
  });
  it("a Login card the person switched off runs signed out, though the goal signs in", async () => {
    const r = await rig({ accounts: ["avery"] });
    const signIn: SavedStep = { title: "Sign in", intent: "Sign in with {avery.username} and {avery.password}", check: { kind: "signed_in" }, actions: CLICK };
    r.save("sign in please and take me to the reports page", [signIn, reports()], "avery");
    const [t] = await r.tests();
    assert.equal(t!.steps[0]!.kind, "login");
    const steps = t!.steps.map((s, i) => (i === 0 ? { ...s, enabled: false } : s));
    const res = await r.call("POST", "/api/runs", { projectId: r.pid, testId: t!.id, steps, source: "manual" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(r.ran[0]![0]!.as, undefined);
    assert.equal(r.ran[0]![0]!.blocked, undefined);
  });
  it("a visitor's saved test (replayed signed out) never gets an account", async () => {
    const r = await rig({ accounts: ["avery"] });
    const p = r.save("Open the reports page", [reports()], "avery");
    writeSaved(p, { ...readSaved(p), visitor: true });
    const [t] = await r.tests();
    assert.equal(t!.account, undefined);
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    assert.equal(r.ran[0]![0]!.as, undefined);
  });
});

describe("a saved test with no Login card or account whose goal signs in", () => {
  it("picks the account as the goal path does: the only one", async () => {
    const r = await rig({ accounts: ["avery"] });
    r.save("sign in please and take me to the reports page", [reports()]);
    const [t] = await r.tests();
    assert.equal(t!.account, undefined);
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: t!.id, source: "manual" });
    assert.equal(r.ran[0]![0]!.as, "avery");
    assert.equal(r.ran[0]![0]!.replayable, true);
  });
  it("the default, or the one the goal names; several and nothing said: BLOCKED ACCOUNT_NOT_CHOSEN", async () => {
    const d = await rig({ accounts: ["admin", "viewer"], defaultAccount: "viewer" });
    d.save("sign in please and take me to the reports page", [reports()]);
    await d.call("POST", "/api/runs", { projectId: d.pid, all: true, source: "manual" });
    assert.equal(d.ran[0]![0]!.as, "viewer");
    const n = await rig({ accounts: ["admin", "viewer"] });
    n.save("sign in as admin and open the reports page", [reports()]);
    await n.call("POST", "/api/runs", { projectId: n.pid, all: true, source: "manual" });
    assert.equal(n.ran[0]![0]!.as, "admin");
    const a = await rig({ accounts: ["admin", "viewer"] });
    a.save("sign in please and take me to the reports page", [reports()]);
    await a.call("POST", "/api/runs", { projectId: a.pid, all: true, source: "manual" });
    assert.equal(a.ran[0]![0]!.blocked?.code, "ACCOUNT_NOT_CHOSEN");
  });
  it("never for a goal that doesn't sign in, is about being signed out, or a sign-in meant to fail", async () => {
    for (const goal of ["Open the reports page", "Check the reports page sends you to the login page when signed out", "A wrong password stays on the sign in page"]) {
      const r = await rig({ accounts: ["avery"] });
      r.save(goal, [reports()]);
      await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
      assert.equal(r.ran[0]![0]!.as, undefined, goal);
      assert.equal(r.ran[0]![0]!.blocked, undefined, goal);
    }
  });
});

describe("a saved step's badge", () => {
  it("a step whose words open, click or go somewhere is an Act, though its check is measured", () => {
    assert.equal(savedKind(reports(false)), "act");
    assert.equal(savedKind(reports()), "act");
    assert.equal(cardsFromSaved({ steps: [reports(false)] })[0]!.kind, "act");
  });
  it("a step that only checks what shows stays an Assert; a sign-in check is a Login; checking nothing is an Act", () => {
    assert.equal(savedKind({ title: "Check the heading", intent: "Make sure the page shows 'Open orders'", check: { kind: "text_visible", text: "Open orders" } }), "assert");
    assert.equal(savedKind({ title: "Signed in", intent: "You are signed in", check: { kind: "signed_in" } }), "login");
    assert.equal(savedKind({ title: "Wait", intent: "Wait", check: { kind: "none" }, actions: [] }), "act");
  });
});
