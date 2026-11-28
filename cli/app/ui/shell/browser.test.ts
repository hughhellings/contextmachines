/**
 * The shell in a real browser (Playwright's Chromium, headless), against the dev server and the fake
 * data. Visits only 127.0.0.1. Also saves the screenshots of every shell screen (light, dark, phone).
 * Run: node --test cli/app/ui/shell/*.test.ts
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { Handlers, ScreenModule } from "../../contracts.ts";
import { fakeHandlers, seedState, type FakeState } from "./fake.ts";
import { startShellServer, type ShellServer } from "./serve.ts";

const SHOTS = process.env.SHELL_SHOTS || join(tmpdir(), "cm-shell-shots");
mkdirSync(SHOTS, { recursive: true });

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

interface Rig { s: ShellServer; state: FakeState; ctx: BrowserContext; page: Page; errors: string[]; stops: number; close(): Promise<void> }

async function rig(o: { ai?: boolean; empty?: boolean; width?: number; dark?: boolean; screens?: ScreenModule[]; extra?: Handlers } = {}): Promise<Rig> {
  const state = seedState({ ai: o.ai, empty: o.empty });
  const handlers: Handlers = { ...fakeHandlers(state), ...(o.extra ?? {}) };
  const r = { stops: 0 } as Rig;
  const realStop = handlers["POST /api/stop"]!;
  handlers["POST /api/stop"] = async (p, b) => { r.stops++; return realStop(p, b); };
  const s = await startShellServer({ handlers, screens: o.screens ?? [], withRunLane: false });
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 820 }, colorScheme: o.dark ? "dark" : "light", deviceScaleFactor: o.width && o.width < 500 ? 2 : 1 });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  Object.assign(r, { s, state, ctx, page, errors, close: async () => { await ctx.close(); await s.close(); } });
  return r;
}
const go = async (r: Rig, hash: string) => { await r.page.goto(r.s.url + "#" + hash); await settle(r.page); };
const settle = async (p: Page) => { await p.waitForSelector("#content .screen", { state: "attached", timeout: 5000 }).catch(() => undefined); await p.waitForFunction(() => !document.querySelector("#content .spin"), undefined, { timeout: 5000 }).catch(() => undefined); await p.waitForTimeout(200); };
const hash = (p: Page) => p.evaluate(() => location.hash);
const noSideScroll = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const shot = (p: Page, name: string, full = true) => p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full });

test("a new user goes from a localhost address to a project in one screen", async () => {
  const r = await rig({ empty: true });
  try {
    await go(r, "/");
    await r.page.getByText("AI ready: Claude Code").waitFor();
    assert.ok(await r.page.getByText("Browser ready").isVisible());
    assert.ok(await r.page.getByRole("button", { name: "Try the practice site" }).isVisible());
    await r.page.fill("#s1-url", "localhost:3000");
    assert.equal(await r.page.locator(".kindline .chip").textContent(), "Local");
    await r.page.getByRole("button", { name: "Suggest tests", exact: false }).last().click();
    await r.page.waitForFunction(() => location.hash.includes("/tests/new"));
    assert.equal(r.state.projects.length, 1);
    assert.equal(r.state.projects[0]!.url, "http://localhost:3000/");
    assert.equal(r.state.projects[0]!.envs[0]!.kind, "local");
    assert.equal(await hash(r.page), `#/p/${r.state.projects[0]!.id}/tests/new?mode=suggest`);
    // No run screens mounted here: the route shows a calm "Coming soon", not an error.
    await r.page.getByText("Coming soon").waitFor();
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("the four choices route to the right place; production warns and Explore asks once", async () => {
  const r = await rig({ empty: true });
  try {
    await go(r, "/");
    await r.page.getByText("AI ready").waitFor();
    // Test a path
    await r.page.fill("#s1-url", "127.0.0.1:8080");
    await r.page.locator('[data-choice="path"]').click();
    await r.page.getByRole("button", { name: /Test this path/ }).click();
    assert.ok(await r.page.getByText("Put in the path to test").isVisible(), "a path is asked for");
    await r.page.getByPlaceholder("/checkout").fill("/checkout?step=1");
    await r.page.getByRole("button", { name: /Test this path/ }).click();
    await r.page.waitForFunction(() => location.hash.includes("mode=path"));
    assert.match(await hash(r.page), /mode=path&path=%2Fcheckout%3Fstep%3D1$/);
    // Describe
    await go(r, "/");
    await r.page.fill("#s1-url", "127.0.0.1:8080");
    await r.page.locator('[data-choice="describe"]').click();
    await r.page.locator("textarea").fill("A visitor can add a mug to the cart");
    await r.page.getByRole("button", { name: /Generate steps/ }).click();
    await r.page.waitForFunction(() => location.hash.includes("mode=describe"));
    assert.match(await hash(r.page), /goal=A%20visitor%20can%20add%20a%20mug%20to%20the%20cart$/);
    assert.equal(r.state.projects.length, 1, "the same address reuses its project");
    // Production + whole site
    await go(r, "/");
    await r.page.fill("#s1-url", "shop.example.com");
    assert.equal(await r.page.locator(".kindline .chip").textContent(), "Production");
    assert.ok(await r.page.getByText("never buys, posts, sends or deletes").first().isVisible());
    await r.page.locator('[data-choice="whole"]').click();
    await r.page.getByRole("button", { name: /Explore the site/ }).click();
    await r.page.getByText("Explore a live site?").waitFor();
    assert.equal(r.state.started.length, 0, "nothing starts before the confirm");
    await shot(r.page, "s1-production-confirm");
    await r.page.getByRole("button", { name: "Explore the live site" }).click();
    await r.page.waitForFunction(() => location.hash.endsWith("/live"));
    assert.equal(r.state.started.length, 1);
    assert.equal((r.state.started[0]!.body as { confirmedProduction?: boolean }).confirmedProduction, true);
    // Credentials in the address are refused
    await go(r, "/");
    await r.page.fill("#s1-url", "https://bob:hunter2@shop.example.com");
    await r.page.getByRole("button", { name: /Suggest tests/ }).last().click();
    await r.page.getByText("Leave the user name and password out").waitFor();
    assert.equal(r.state.projects.length, 2);
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("with no AI the checklist says so, AI choices are off, and a project can still be made", async () => {
  const r = await rig({ ai: false, empty: true });
  try {
    await go(r, "/");
    await r.page.getByText("No AI signed in").waitFor();
    assert.ok(await r.page.getByText("Neither Claude Code nor Codex is signed in").isVisible());
    assert.ok(await r.page.getByText(/New tests need an AI/).isVisible());
    for (const c of ["suggest", "path", "whole", "describe"]) assert.equal(await r.page.locator(`[data-choice="${c}"]`).isDisabled(), true, c);
    assert.equal(await r.page.locator('button[type="submit"]').isDisabled(), true);
    await shot(r.page, "s1-start-no-ai-light");
    await r.page.fill("#s1-url", "localhost:5173");
    await r.page.getByRole("button", { name: "Just create the project" }).click();
    await r.page.waitForFunction(() => /\/tests$/.test(location.hash));
    await r.page.getByText("No tests yet").waitFor();
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("rail, picker, top bar, running chip; reload keeps the screen; moving never stops a run", async () => {
  const r = await rig();
  try {
    const [shop, docs] = r.state.projects as [FakeState["projects"][number], FakeState["projects"][number]];
    await go(r, `/p/${shop.id}/tests`);
    await r.page.getByText("Login works").waitFor();
    assert.equal(await r.page.locator(".picker select").inputValue(), shop.id);
    assert.equal(await r.page.locator('.nav a[aria-current="page"]').textContent(), "Tests");
    assert.equal(await r.page.locator(".nav .count").textContent(), "2", "open issues count");
    assert.equal(await r.page.locator(".top .chip.local").textContent(), "Local");
    assert.equal(await r.page.locator(".top .url").textContent(), shop.url);
    await shot(r.page, "s2-tests-light");
    // Section kept when the project changes.
    await r.page.locator('.nav a:has-text("Runs")').click();
    await r.page.locator('.nav a[aria-current="page"]:has-text("Runs")').waitFor();
    await r.page.locator("li[data-run]").first().waitFor();
    await r.page.locator(".picker select").selectOption(docs.id);
    await r.page.waitForFunction((id) => location.hash === `#/p/${id}/runs`, docs.id, { timeout: 5000 });
    assert.equal(await r.page.locator(".top .chip.production").textContent(), "Production");
    // Reload on a deep route shows the same screen.
    await go(r, `/p/${shop.id}/settings`);
    await r.page.reload();
    await settle(r.page);
    await r.page.getByRole("heading", { name: "Settings" }).waitFor();
    // Running chip from live events, linking to the live screen.
    r.s.emit({ type: "busy", busy: "run" });
    await r.page.locator("#running:not([hidden])").waitFor();
    assert.equal(await r.page.locator("#running").getAttribute("href"), `#/p/${shop.id}/live`);
    for (const s of ["tests", "runs", "issues", "accounts", "settings"]) await r.page.locator(`.nav a[href$="/${s}"]`).click();
    await settle(r.page);
    assert.equal(r.stops, 0, "moving between screens never calls stop");
    assert.ok(await r.page.locator("#running").isVisible());
    r.s.emit({ type: "jobEnd", id: "j1", ms: 1000, summary: "1 passed", counts: {}, replay: true, sites: 1 });
    await r.page.locator("#running[hidden]").waitFor({ state: "attached" });
    // Unknown route and unknown project.
    await go(r, "/nowhere");
    await r.page.getByText("Not found").waitFor();
    await go(r, "/p/prj_gone/tests");
    await r.page.getByText("Project not found").waitFor();
    // Back works.
    await go(r, `/p/${shop.id}/tests`);
    await r.page.locator('.nav a:has-text("Issues")').click();
    await r.page.getByRole("heading", { name: "Issues" }).waitFor();
    await r.page.goBack();
    await r.page.getByText("Login works").waitFor();
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("runs history keeps status apart from verdict, filters, opens a run with working Go to", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/runs`);
    await r.page.locator("li[data-run]").first().waitFor();
    assert.equal(await r.page.locator("li[data-run]").count(), 7);
    const pills = await r.page.locator("li[data-run] .pill").allTextContents();
    assert.deepEqual(pills, ["PASS", "FAIL", "FLAKY", "BLOCKED", "Cancelled", "PASS· judged", "NOT SURE"]);
    assert.ok(await r.page.getByText("AI · 3 asks").isVisible());
    assert.ok(await r.page.getByText("scheduled", { exact: true }).isVisible());
    await shot(r.page, "s6-runs-light");
    await r.page.getByLabel("Verdict").selectOption("fail");
    assert.equal(await r.page.locator("li[data-run]").count(), 1);
    await r.page.getByLabel("Verdict").selectOption("other");
    assert.deepEqual(await r.page.locator("li[data-run] .pill").allTextContents(), ["Cancelled"]);
    await r.page.getByLabel("Verdict").selectOption("");
    await r.page.getByLabel("Test").selectOption({ label: "Search finds a product" });
    assert.equal(await r.page.locator("li[data-run]").count(), 3);
    await r.page.getByLabel("Test").selectOption("");
    // A new run arrives: the list refreshes.
    const extra = structuredClone(r.state.runs[0]!);
    extra.summary.id = "run_new000000001";
    extra.summary.startedAt = new Date().toISOString();
    r.state.runs.push(extra);
    r.s.emit({ type: "run", id: "t1", summary: extra.summary });
    await r.page.waitForFunction(() => document.querySelectorAll("li[data-run]").length === 8);
    // Open a run.
    await r.page.locator("li[data-run]").nth(1).locator("a").click();
    await r.page.waitForFunction(() => /\/runs\/run_/.test(location.hash));
    await r.page.getByRole("heading", { level: 1 }).waitFor();
    await r.page.getByText("← All runs").waitFor();
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("a run with a video seeks on Go to", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    const run = r.state.runs[1]!;
    run.summary.video = "video.webm";
    await go(r, `/p/${shop.id}/runs/${run.summary.id}`);
    const btns = r.page.getByRole("button", { name: /^Go to / });
    assert.equal(await btns.count(), run.result.steps.length);
    assert.equal(await r.page.locator("video").getAttribute("src"), `/files/${r.s.token}/${run.summary.id}/video.webm`);
    await btns.nth(2).click();
    assert.equal(await r.page.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime), 6);
    await shot(r.page, "s5-fallback-run-light");
    // The 404 for the fake video is expected; nothing else may fail.
    assert.deepEqual(r.errors.filter((e) => !e.includes("404")), []);
  } finally { await r.close(); }
});

test("an account on a site that isn't yours: confirm first, then its password, and only then is it saved", async () => {
  const saved: Record<string, unknown>[] = [];
  const r = await rig({ extra: { "POST /api/projects/:id/accounts": async (_p, b) => { saved.push(b as Record<string, unknown>); return { status: 200, body: { ok: true as const, accounts: [] } }; } } });
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/settings`);
    await r.page.getByPlaceholder("https://staging.acme.com").fill("qa.shop.example");
    await r.page.getByPlaceholder("Staging", { exact: true }).fill("QA");
    await r.page.getByRole("button", { name: "Add", exact: true }).click();
    await r.page.locator('li[data-env]:has-text("QA")').waitFor();
    await r.page.locator('li[data-env]:has-text("QA")').getByRole("button", { name: "Make default" }).click();
    await r.page.waitForFunction(() => document.querySelector(".top .url")?.textContent === "https://qa.shop.example/");
    const form = r.page.locator('[data-role="account-form"]');
    assert.equal(await form.locator('input[type="password"]:visible').count(), 0, "no secret field before the yes");
    await form.getByLabel("Label").fill("me");
    await form.getByLabel("Email or user name").fill("me@example.test");
    let asked = "";
    r.page.once("dialog", (d) => { asked = d.message(); void d.accept(); });
    await form.getByRole("button", { name: "Save account" }).click();
    await r.page.getByText("Now type the password (if the account has one), then press Save account.").waitFor();
    assert.equal(asked, "I'm signing in with my own account on qa.shop.example. The tester still won't post, pay, send or delete there.");
    assert.equal(saved.length, 0, "nothing saved yet: the account isn't kept without its password");
    await form.locator('input[type="password"]').fill("pw-test-account-1");
    await form.getByRole("button", { name: "Save account" }).click();
    await r.page.waitForFunction(() => (document.querySelector('[data-role="account-form"] input[type="password"]') as HTMLInputElement).value === "");
    assert.equal(saved.length, 1);
    assert.equal(saved[0]!.label, "me");
    assert.equal(saved[0]!.password, "pw-test-account-1");
  } finally { await r.close(); }
});

test("What the tester should know about this site: its own box, 4,000 at most, a secret refused, saved as context", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/settings`);
    const box = r.page.getByLabel("What the tester should know about this site");
    await box.waitFor();
    await box.fill("x".repeat(4001));
    assert.equal(await r.page.locator(".notes-counter").textContent(), "4,001 / 4,000");
    assert.ok(await r.page.getByRole("button", { name: "Save notes" }).isDisabled());
    await box.fill("token: " + "abc123def456");
    await r.page.getByRole("button", { name: "Save notes" }).click();
    await r.page.getByText("look like they hold a password, key or token").waitFor();
    assert.equal(r.state.projects[0]!.context, undefined);
    const notes = "An invoice is only sent once it has at least one line item.";
    await box.fill(notes);
    await r.page.getByRole("button", { name: "Save notes" }).click();
    for (const end = Date.now() + 10_000; r.state.projects[0]!.context !== notes && Date.now() < end; ) await new Promise((res) => setTimeout(res, 50));
    assert.equal(r.state.projects[0]!.context, notes);
    assert.equal(r.state.projects[0]!.instructions, undefined, "the agent instructions are a separate field");
  } finally { await r.close(); }
});

test("project, instructions limit, environments, accounts as labels, schedules, app settings", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/settings`);
    await r.page.locator("li[data-account]").first().waitFor();
    // Name save updates the picker.
    await r.page.getByLabel("Name", { exact: true }).first().fill("Mug shop");
    await r.page.getByRole("button", { name: "Save", exact: true }).click();
    await r.page.waitForFunction(() => (document.querySelector(".picker select") as HTMLSelectElement).selectedOptions[0]?.textContent === "Mug shop");
    assert.equal(r.state.projects[0]!.name, "Mug shop");
    // Instructions: over 4,000 is refused.
    await r.page.getByLabel("Rules for the tester").fill("x".repeat(4001));
    assert.equal(await r.page.locator(".counter").textContent(), "4,001 / 4,000");
    assert.ok(await r.page.getByRole("button", { name: "Save", exact: true }).isDisabled());
    await r.page.getByLabel("Rules for the tester").fill("Dismiss the cookie banner first.");
    await r.page.getByRole("button", { name: "Save", exact: true }).click();
    // Under load the first save's toast can still be showing: wait for this save to land, then for a toast.
    for (const end = Date.now() + 10_000; r.state.projects[0]!.instructions !== "Dismiss the cookie banner first." && Date.now() < end; ) await new Promise((res) => setTimeout(res, 50));
    await r.page.getByText("Project saved").last().waitFor();
    assert.equal(r.state.projects[0]!.instructions, "Dismiss the cookie banner first.");
    // Default account: labels only.
    const opts = await r.page.getByLabel("Default test account").locator("option").allTextContents();
    assert.deepEqual(opts, ["None: signed out, as a visitor", "demo", "admin"]);
    // Environments: add, guessed kind, owned from the server, make default.
    await r.page.getByPlaceholder("https://staging.acme.com").fill("qa.shop.example");
    assert.equal(await r.page.getByLabel("Kind").inputValue(), "staging");
    await r.page.getByPlaceholder("Staging", { exact: true }).fill("QA");
    await r.page.getByRole("button", { name: "Add", exact: true }).click();
    await r.page.locator('li[data-env]:has-text("QA")').waitFor();
    assert.ok(await r.page.locator('li[data-env]:has-text("QA") .tag:has-text("not yours")').isVisible());
    await r.page.locator('li[data-env]:has-text("QA")').getByRole("button", { name: "Make default" }).click();
    await r.page.waitForFunction(() => document.querySelector(".top .url")?.textContent === "https://qa.shop.example/");
    assert.equal(r.state.projects[0]!.url, "https://qa.shop.example/");
    // Accounts: labels and state, no values.
    const acc = await r.page.locator("li[data-account]").allTextContents();
    assert.equal(acc.length, 2);
    assert.ok(acc[0]!.includes("Signed in"));
    assert.ok(acc[1]!.includes("No password stored"));
    assert.equal(await r.page.locator('input[type="password"]:visible').count(), 0, "no secret field shown: the password shows only once you've said it's your own account there");
    // Schedules: add daily for the Smoke group, AI none.
    await r.page.getByLabel("When", { exact: true }).selectOption("daily");
    await r.page.getByLabel("What", { exact: true }).selectOption({ label: "Group: Smoke" });
    await r.page.getByRole("button", { name: "Add schedule" }).click();
    await r.page.locator('li[data-schedule]:has-text("Every day at 9:00 · Group: Smoke")').waitFor();
    const added = r.state.schedules.at(-1)!;
    assert.equal(added.ai, "none");
    assert.equal(added.cron, "0 9 * * *");
    assert.ok(await r.page.getByText("Scheduled runs use no AI, whatever the default: they replay saved tests only, $0.").isVisible());
    await r.page.getByLabel("When", { exact: true }).selectOption("cron");
    await r.page.getByPlaceholder("0 9 * * 1-5").fill("bad");
    await r.page.getByRole("button", { name: "Add schedule" }).click();
    await r.page.getByText("A cron line has 5 parts").waitFor();
    await r.page.locator('li[data-schedule]:has-text("Every day")').getByRole("button", { name: "Delete schedule" }).click();
    await r.page.waitForFunction(() => !document.body.textContent!.includes("Every day at 9:00 · Group: Smoke"));
    // App settings persist.
    await r.page.getByLabel("Show a Mac notification when a run fails").uncheck();
    await r.page.waitForFunction(() => true);
    await settle(r.page);
    assert.equal(r.state.settings.notifyOnFail, false);
    await shot(r.page, "s8-settings-light");
    // Accounts route: only that panel.
    await r.page.locator('.nav a:has-text("Accounts")').click();
    await r.page.getByRole("heading", { name: "Accounts", level: 1 }).waitFor();
    assert.equal(await r.page.locator(".st .card").count(), 1);
    await shot(r.page, "s8-accounts-light");
    // Delete asks twice.
    await r.page.locator('.nav a:has-text("Settings")').click();
    await r.page.getByRole("button", { name: "Delete project" }).click();
    assert.equal(r.state.projects.length, 2);
    await r.page.getByRole("button", { name: "Click again to delete" }).click();
    await r.page.waitForFunction(() => location.hash === "#/");
    assert.equal(r.state.projects.length, 1);
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("a run screen mounts in place of the shell's for its route", async () => {
  const runLane: ScreenModule = {
    id: "run-result",
    routes: ["/p/:pid/runs/:rid", "/p/:pid/live"],
    css: ".s5x { color: var(--pass); }",
    render(root, ctx) {
      const b = ctx.ui.el("div", "s5x", "Result for " + ctx.params.rid);
      root.append(b, ctx.ui.pill("flaky"), ctx.ui.pill("cancelled"));
      return () => { (window as unknown as { cleaned: number }).cleaned = 1; };
    },
  };
  const r = await rig({ screens: [runLane] });
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/runs/run_x`);
    assert.equal(await r.page.locator(".s5x").textContent(), "Result for run_x");
    assert.deepEqual(await r.page.locator(".pill").allTextContents(), ["FLAKY", "Cancelled"]);
    await r.page.locator('.nav a:has-text("Runs")').click();
    await r.page.locator("li[data-run]").first().waitFor();
    assert.equal(await r.page.evaluate(() => (window as unknown as { cleaned?: number }).cleaned), 1, "cleanup ran on leaving");
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("phone width: no side scroll on any shell screen; the menu opens the rail", async () => {
  const r = await rig({ width: 390 });
  try {
    const shop = r.state.projects[0]!;
    const run = r.state.runs[1]!;
    for (const [h, name] of [["/", "s1-start"], [`/p/${shop.id}/tests`, "s2-tests"], [`/p/${shop.id}/runs`, "s6-runs"], [`/p/${shop.id}/runs/${run.summary.id}`, "s5-fallback-run"], [`/p/${shop.id}/settings`, "s8-settings"], [`/p/${shop.id}/accounts`, "s8-accounts"], [`/p/${shop.id}/issues`, "s7-issues-fallback"]] as const) {
      await go(r, h);
      assert.ok(await noSideScroll(r.page), "no side scroll on " + h);
      await shot(r.page, name + "-phone");
    }
    await go(r, `/p/${shop.id}/runs`);
    assert.equal(await r.page.locator(".rail").evaluate((e) => e.getBoundingClientRect().right <= 0), true, "rail hidden");
    await r.page.getByRole("button", { name: "Menu" }).click();
    await r.page.waitForTimeout(250);
    assert.equal(await r.page.locator(".rail").evaluate((e) => e.getBoundingClientRect().left >= 0), true, "rail shown");
    await shot(r.page, "s2-rail-phone", false);
    await r.page.locator('.nav a:has-text("Settings")').click();
    await r.page.waitForFunction(() => location.hash.endsWith("/settings"));
    assert.equal(await r.page.locator(".app.open").count(), 0, "the rail closes after a pick");
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("screenshots: every shell screen, light and dark", async () => {
  for (const dark of [false, true]) {
    const r = await rig({ dark });
    try {
      const shop = r.state.projects[0]!;
      const run = r.state.runs[1]!;
      const theme = dark ? "dark" : "light";
      for (const [h, name] of [["/", "s1-start"], [`/p/${shop.id}/tests`, "s2-tests"], [`/p/${shop.id}/runs`, "s6-runs"], [`/p/${shop.id}/runs/${run.summary.id}`, "s5-fallback-run"], [`/p/${shop.id}/settings`, "s8-settings"], [`/p/${shop.id}/accounts`, "s8-accounts"], [`/p/${shop.id}/issues`, "s7-issues-fallback"]] as const) {
        await go(r, h);
        if (name === "s1-start") { await r.page.fill("#s1-url", "localhost:3000"); await r.page.locator("#s1-url").blur(); }
        await shot(r.page, `${name}-${theme}`);
      }
      const bg = await r.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.equal(bg, dark ? "rgb(12, 12, 14)" : "rgb(255, 255, 255)");
      assert.deepEqual(r.errors, []);
    } finally { await r.close(); }
  }
});

test("Settings: a group with its own setup and a stop at the first failure is made, then run", async () => {
  const saved: Record<string, unknown>[] = [];
  const ran: Record<string, unknown>[] = [];
  const r = await rig({ extra: {
    "POST /api/projects/:id/groups": async (p, b) => { saved.push(b as Record<string, unknown>); return { status: 200, body: { ok: true as const, group: { id: "grp_1", projectId: p.id!, name: String((b as { name: string }).name), testIds: (b as { testIds: string[] }).testIds, before: String((b as { before: string }).before), stopOnFail: true } } }; },
    "POST /api/runs": async (_p, b) => { ran.push(b as Record<string, unknown>); return { status: 202, body: { ok: true as const, runId: "run_pending_1" } }; },
  } });
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/settings`);
    const box = r.page.locator('[data-role="group-tests"]');
    await box.locator("label").first().waitFor();
    await r.page.getByPlaceholder("Billing").fill("Checkout");
    await box.locator("input").nth(1).check();
    await box.locator("input").nth(0).check();
    await r.page.getByPlaceholder("Make a customer called 'CM test' if there isn't one").fill("Make a cart with one mug");
    await r.page.getByText("Stop at the first test that doesn't pass").click();
    await r.page.locator('[data-role="group-save"]').click();
    await r.page.locator('li[data-group="grp_1"]').waitFor();
    assert.equal(saved.length, 1);
    assert.equal(saved[0]!.name, "Checkout");
    assert.equal(saved[0]!.before, "Make a cart with one mug");
    assert.equal(saved[0]!.stopOnFail, true);
    assert.equal((saved[0]!.testIds as string[]).length, 2);
    assert.match(await r.page.locator('li[data-group="grp_1"]').textContent() ?? "", /2 tests · setup first · stops at the first failure/);
    await r.page.locator('li[data-group="grp_1"] [data-role="group-run"]').click();
    await r.page.waitForFunction(() => location.hash.endsWith("/live"));
    assert.deepEqual(ran[0], { projectId: shop.id, groupId: "grp_1", source: "manual" });
    assert.deepEqual(r.errors, []);
  } finally {
    await r.close();
  }
});

test("Tests: Run failed (n) runs only the tests whose last run didn't pass, and is hidden when none did", async () => {
  const r = await rig();
  try {
    const [shop, docs] = r.state.projects as [FakeState["projects"][number], FakeState["projects"][number]];
    await go(r, `/p/${shop.id}/tests`);
    await r.page.getByText("Login works").waitFor();
    // Login passed last, Checkout failed last, Search has no last run: one to run again.
    const btn = r.page.locator('[data-act="run-failed"]');
    assert.equal(await btn.isVisible(), true);
    assert.equal((await btn.textContent())?.trim(), "Run failed (1)");
    await btn.click();
    await r.page.waitForFunction(() => location.hash.endsWith("/live"));
    assert.equal(r.state.started.length, 1);
    assert.deepEqual(r.state.started[0]!.body, { projectId: shop.id, source: "manual", failed: true });
    // Every last run passed: the button is gone.
    for (const t of r.state.tests) if (t.last) t.last = { ...t.last, status: "completed", verdict: "pass" };
    await go(r, `/p/${shop.id}/tests`);
    await r.page.getByText("Login works").waitFor();
    assert.equal(await btn.isVisible(), false);
    // A project with no tests: no button either.
    await go(r, `/p/${docs.id}/tests`);
    await r.page.getByText("No tests yet").waitFor();
    assert.equal(await btn.isVisible(), false);
    assert.deepEqual(r.errors, []);
  } finally {
    await r.close();
  }
});

test("Tests: a test's switch turns it off (shown Off) and on; Run all says how many were left out", async () => {
  const posted: Record<string, unknown>[] = [];
  let r!: Rig;
  r = await rig({ extra: {
    "POST /api/tests/:id": async (p, b) => {
      posted.push(b as Record<string, unknown>);
      const t = r.state.tests.find((x) => x.id === p.id)!;
      if ((b as { disabled?: boolean }).disabled) t.disabled = true;
      else delete t.disabled;
      return { status: 200, body: { ok: true as const, test: t } };
    },
    "POST /api/runs": async () => ({ status: 202, body: { ok: true as const, runId: "run_pending_1", off: 1 } }),
  } });
  try {
    const shop = r.state.projects[0]!;
    const t = r.state.tests.find((x) => x.projectId === shop.id)!;
    await go(r, `/p/${shop.id}/tests`);
    const row = r.page.locator(`li[data-test="${t.id}"]`);
    const sw = row.locator('[data-act="on-off"]');
    await sw.waitFor();
    assert.equal(await sw.isChecked(), true);
    assert.equal(await row.locator(".tag", { hasText: "Off" }).count(), 0);
    await sw.click();
    await row.locator(".tag", { hasText: "Off" }).waitFor();
    assert.deepEqual(posted[0], { disabled: true });
    assert.equal(await row.locator('[data-act="on-off"]').isChecked(), false);
    // The switch never opens the test.
    assert.match(await hash(r.page), /\/tests$/);
    await r.page.getByRole("button", { name: "Run all" }).click();
    await r.page.getByText("1 test is turned off: not run.").waitFor();
    await r.page.waitForFunction(() => location.hash.endsWith("/live"));
    await go(r, `/p/${shop.id}/tests`);
    await row.locator('[data-act="on-off"]').click();
    await r.page.waitForFunction((id) => !document.querySelector(`li[data-test="${id}"] .tag`), t.id);
    assert.deepEqual(posted[1], { disabled: false });
    assert.deepEqual(r.errors, []);
  } finally {
    await r.close();
  }
});

test("Results to a channel: saves a webhook, shows only its host, sends a test message, changes when, removes it", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/settings`);
    const card = r.page.locator("section[data-notify]");
    await card.getByText("No webhook yet").waitFor();
    // http (not this computer) is refused, said in the card.
    await card.getByLabel("Webhook address").fill("http://hooks.slack.com/services/T0/B0/abc");
    await card.getByRole("button", { name: "Save webhook" }).click();
    await card.getByText("must start with https://").waitFor();
    const secret = "https://hooks.slack.com/services/T000/B000/s3cretPart";
    await card.getByLabel("Webhook address").fill(secret);
    await card.getByRole("button", { name: "Save webhook" }).click();
    await card.getByText("Sends to hooks.slack.com (Slack)").waitFor();
    assert.equal(r.state.hooks[shop.id], secret);
    assert.equal(await card.getByLabel("Webhook address").isVisible(), false, "the address box is hidden once saved");
    assert.equal(await card.getByLabel("Webhook address").inputValue(), "", "the address isn't left in the page");
    assert.ok(!(await r.page.content()).includes("s3cretPart"), "the address never shows after saving");
    assert.equal(await card.getByLabel("When to send").inputValue(), "failures", "failures only by default");
    await card.getByRole("button", { name: "Send a test message" }).click();
    await r.page.getByText("Test message sent to hooks.slack.com").waitFor();
    assert.deepEqual(r.state.hookTests, [shop.id]);
    await card.getByLabel("When to send").selectOption("every");
    await r.page.waitForTimeout(300);
    assert.equal(r.state.projects[0]!.notify?.when, "every");
    await card.getByRole("button", { name: "Remove" }).click();
    await card.getByText("No webhook yet").waitFor();
    assert.equal(r.state.hooks[shop.id], undefined);
    // The refused http address is a 400 the page said; nothing else went wrong.
    assert.deepEqual(r.errors.filter((e) => !e.includes("400 (Bad Request)")), []);
  } finally {
    await r.close();
  }
});

test("Send issues to a tracker: refuses a bad repo and an http Jira, saves the good ones, clears them", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/settings`);
    const card = r.page.locator("section[data-trackers]");
    await card.getByText("None set up: issues and results have Copy as Markdown only.").waitFor();
    await card.getByLabel("GitHub repository").fill("just-a-name");
    await card.getByRole("button", { name: "Save trackers" }).click();
    await card.getByText('The GitHub repository is "owner/repo"').waitFor();
    assert.equal(r.state.projects[0]!.trackers, undefined);
    await card.getByLabel("GitHub repository").fill("https://github.com/acme/shop");
    await card.getByLabel("Jira site").fill("http://acme.atlassian.net");
    await card.getByRole("button", { name: "Save trackers" }).click();
    await card.getByText("The Jira site must start with https://.").waitFor();
    await card.getByLabel("Jira site").fill("acme.atlassian.net");
    await card.getByText("Linear", { exact: true }).click();
    await card.getByLabel("Linear team key (optional)").fill("eng");
    await card.getByRole("button", { name: "Save trackers" }).click();
    await card.getByText("Set up: Linear (team ENG), GitHub (acme/shop), Jira (https://acme.atlassian.net).").waitFor();
    assert.deepEqual(r.state.projects[0]!.trackers, { linear: { team: "ENG" }, github: { repo: "acme/shop" }, jira: { site: "https://acme.atlassian.net" } });
    assert.equal(await card.getByLabel("GitHub repository").inputValue(), "acme/shop", "the saved value shows as stored");
    await card.getByText("Linear", { exact: true }).click();
    await card.getByLabel("Linear team key (optional)").fill("");
    await card.getByLabel("GitHub repository").fill("");
    await card.getByLabel("Jira site").fill("");
    await card.getByRole("button", { name: "Save trackers" }).click();
    await card.getByText("None set up").waitFor();
    assert.equal(r.state.projects[0]!.trackers, undefined);
    assert.deepEqual(r.errors.filter((e) => !e.includes("400 (Bad Request)")), []);
  } finally {
    await r.close();
  }
});

test("Files: lists the project's files, adds one through the app (by name), and deletes one", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    r.state.files[shop.id] = [{ name: "invoice.pdf", bytes: 2048, data: "" }];
    await go(r, `/p/${shop.id}/settings`);
    await r.page.locator('li[data-file="invoice.pdf"]').waitFor();
    assert.match(await r.page.locator('li[data-file="invoice.pdf"]').textContent() ?? "", /@invoice\.pdf\s*2 KB/);
    await r.page.getByText("Name one in a goal or step with @").waitFor();
    await r.page.getByLabel("Choose a file to add").setInputFiles({ name: "expenses.csv", mimeType: "text/csv", buffer: Buffer.from("date,amount\n2026-01-02,10\n") });
    await r.page.locator('li[data-file="expenses.csv"]').waitFor();
    const kept = r.state.files[shop.id]!.find((f) => f.name === "expenses.csv")!;
    assert.equal(Buffer.from(kept.data, "base64").toString("utf8"), "date,amount\n2026-01-02,10\n", "the file's bytes reach the API");
    await r.page.getByRole("button", { name: "Delete invoice.pdf" }).click();
    await r.page.locator('li[data-file="invoice.pdf"]').waitFor({ state: "detached" });
    assert.deepEqual(r.state.files[shop.id]!.map((f) => f.name), ["expenses.csv"]);
    assert.deepEqual(r.errors, []);
  } finally {
    await r.close();
  }
});
