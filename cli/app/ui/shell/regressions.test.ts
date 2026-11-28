/**
 * Regression tests for the app shell: one per problem, each failing without its fix. Visits only
 * 127.0.0.1, on the fake data. Run: node --test cli/app/ui/shell/*.test.ts
 */
import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { Handlers, ScreenModule } from "../../contracts.ts";
import { fakeHandlers, seedState, type FakeState } from "./fake.ts";
import { fnSource } from "./page.ts";
import { startShellServer, type ShellServer } from "./serve.ts";
import { settingsScreen } from "./settings.ts";
import { readAddress, startScreen } from "./start.ts";

const kind = (s: string) => { const r = readAddress(s); assert.ok(!("error" in r), s); return (r as { kind: string }).kind; };
const url = (s: string) => (readAddress(s) as { url: string }).url;

test("only this computer is Local, and a top-level domain never makes a site Staging", () => {
  // Was: 127.0.0.1.evil.com read as Local and acme.dev, dev.to, test.com as Staging, so the production
  // warning and the one confirm before exploring were skipped (the data layer stores the kind it is sent).
  assert.equal(kind("127.0.0.1.evil.com"), "production");
  assert.equal(kind("https://127.0.0.1.nip.io/"), "production");
  assert.equal(kind("acme.dev"), "production");
  assert.equal(kind("dev.to"), "production");
  assert.equal(kind("test.com"), "production");
  assert.equal(kind("printer.local"), "production");
  assert.equal(url("127.0.0.1.evil.com"), "https://127.0.0.1.evil.com/", "not sent as plain http either");
  // Still right:
  assert.equal(kind("127.0.0.1:8080"), "local");
  assert.equal(kind("localhost:3000"), "local");
  assert.equal(kind("[::1]:3000"), "local");
  assert.equal(kind("shop.test"), "local");
  assert.equal(kind("app.localhost:5000"), "local");
  assert.equal(kind("staging.acme.com"), "staging");
  assert.equal(kind("qa.shop.example"), "staging");
  assert.equal(kind("staging.acme.co.uk"), "staging");
  assert.equal(kind("acme.com"), "production");
});

test("the address drops what the engine's withoutSecrets drops, so the server never refuses it", () => {
  assert.equal(url("https://acme.com/x?code=abc&q=1"), "https://acme.com/x?q=1");
  assert.equal(url("https://acme.com/?jwt=e30&x-vercel-protection-bypass=1&page=2"), "https://acme.com/?page=2");
  assert.equal(url("https://acme.com/?ref=a1b2c3d4e5f6g7h8i9j0k1&page=2"), "https://acme.com/?page=2", "a long token-like value");
  assert.equal(url("https://acme.com/search?q=mugs"), "https://acme.com/search?q=mugs");
});

test("the copies inlined into the page say the same as readAddress", () => {
  // render() is inlined by its source, so it keeps its own copy: the two must not drift.
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const body = (src: string) => norm(src.slice(src.indexOf("{")));
  const exported = body(Function.prototype.toString.call(readAddress));
  const render = fnSource(startScreen.render);
  const at = render.indexOf("function readAddr(");
  assert.ok(at > 0, "render has readAddr");
  let depth = 0;
  let end = render.indexOf("{", at);
  for (let i = end; i < render.length; i++) {
    if (render[i] === "{") depth++;
    else if (render[i] === "}" && --depth === 0) { end = i + 1; break; }
  }
  assert.equal(body(render.slice(at, end)), exported);
  // Settings' guess for a new environment uses the same two rules.
  const st = fnSource(settingsScreen.render);
  assert.ok(st.includes(String.raw`/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)`), "settings: strict 127 address");
  assert.ok(st.includes(`h.split(".").slice(0, -2)`), "settings: staging from a subdomain only");
  assert.ok(!/\|local\)\$/.test(st), "settings: .local is not this computer");
});

// ------------------------------------------------------------------------------------------------
// In the browser
// ------------------------------------------------------------------------------------------------

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

interface Rig { s: ShellServer; state: FakeState; ctx: BrowserContext; page: Page; errors: string[]; close(): Promise<void> }
async function rig(o: { screens?: ScreenModule[]; empty?: boolean } = {}): Promise<Rig> {
  const state = seedState({ empty: o.empty });
  const handlers: Handlers = fakeHandlers(state);
  const s = await startShellServer({ handlers, screens: o.screens ?? [], withRunLane: false });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  return { s, state, ctx, page, errors, close: async () => { await ctx.close(); await s.close(); } };
}
const settle = async (p: Page) => { await p.waitForSelector("#content .screen", { state: "attached", timeout: 5000 }).catch(() => undefined); await p.waitForFunction(() => !document.querySelector("#content .spin"), undefined, { timeout: 5000 }).catch(() => undefined); await p.waitForTimeout(150); };
const go = async (r: Rig, h: string) => { await r.page.goto(r.s.url + "#" + h); await settle(r.page); };

test("the first screen asks before exploring a project stored as production, whatever the address looks like", async () => {
  const r = await rig({ empty: true });
  try {
    // A project the person marked production although its name reads like staging.
    const made = await fakeHandlers(r.state)["POST /api/projects"]!({}, { url: "https://qa.acme.com/", kind: "production" });
    assert.ok(made.body.ok);
    await go(r, "/");
    await r.page.getByText("AI ready").waitFor();
    await r.page.fill("#s1-url", "qa.acme.com");
    assert.equal(await r.page.locator(".kindline .chip").textContent(), "Staging", "the guess for a new address");
    await r.page.locator('[data-choice="whole"]').click();
    await r.page.getByRole("button", { name: /Explore the site/ }).click();
    await r.page.getByText("Explore a live site?").waitFor();
    assert.equal(r.state.started.length, 0, "nothing starts before the confirm");
    await r.page.getByRole("button", { name: "Explore the live site" }).click();
    await r.page.waitForFunction(() => location.hash.endsWith("/live"));
    assert.equal(r.state.started.length, 1);
    assert.equal((r.state.started[0]!.body as { confirmedProduction?: boolean }).confirmedProduction, true);
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("Settings can set the default account back to None", async () => {
  const r = await rig();
  try {
    const shop = r.state.projects[0]!;
    shop.defaultAccount = "demo";
    await go(r, `/p/${shop.id}/settings`);
    await r.page.locator("li[data-account]").first().waitFor();
    assert.equal(await r.page.getByLabel("Default test account").inputValue(), "demo");
    await r.page.getByLabel("Default test account").selectOption("");
    await r.page.getByRole("button", { name: "Save", exact: true }).click();
    await r.page.getByText("Project saved").waitFor();
    assert.equal(r.state.projects[0]!.defaultAccount, undefined, "was: undefined was sent, so nothing cleared");
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("a pill never reads a word off the object prototype; the Running chip follows 'replayed'; overlays follow every route", async () => {
  const overlay: ScreenModule = {
    id: "ov",
    routes: [],
    css: "",
    render(root, ctx) {
      (window as unknown as { ov: unknown }).ov = ctx;
      root.append(ctx.ui.pill("toString" as never), ctx.ui.pill("constructor" as never), ctx.ui.pill("flaky"), ctx.ui.pill("cancelled"));
    },
  };
  const r = await rig({ screens: [overlay] });
  try {
    const shop = r.state.projects[0]!;
    await go(r, `/p/${shop.id}/tests`);
    const pills = r.page.locator('[data-overlay="ov"] .pill');
    assert.deepEqual(await pills.allTextContents(), ["toString", "constructor", "FLAKY", "Cancelled"]);
    assert.deepEqual(await pills.evaluateAll((ps) => ps.map((p) => p.className)), ["pill status", "pill status", "pill flaky", "pill status"]);
    // The replay's last word on busy wins: a stale "busy" in a trimmed log doesn't leave the chip on.
    r.s.emit({ type: "busy", busy: "run" });
    await r.page.locator("#running:not([hidden])").waitFor();
    r.s.emit({ type: "replayed", busy: null });
    await r.page.locator("#running[hidden]").waitFor({ state: "attached" });
    r.s.emit({ type: "replayed", busy: "run" });
    await r.page.locator("#running:not([hidden])").waitFor();
    // Overlays see the route's params on "Not found", "Project not found" and "Coming soon" pages too.
    await go(r, "/p/prj_gone/tests");
    await r.page.getByText("Project not found").waitFor();
    assert.equal(await r.page.evaluate(() => (window as unknown as { ov: { params: { pid?: string } } }).ov.params.pid), "prj_gone");
    await go(r, `/p/${shop.id}/live`);
    await r.page.getByText("Coming soon").waitFor();
    assert.equal(await r.page.evaluate(() => (window as unknown as { ov: { params: { pid?: string }; project?: { id: string } } }).ov.project?.id), shop.id);
    assert.deepEqual(r.errors, []);
  } finally { await r.close(); }
});

test("the first screen's goal box takes 500 characters, as the editor and ui-server do", async () => {
  const r = await rig({ empty: true });
  try {
    await go(r, "/");
    await r.page.locator('[data-choice="describe"]').click();
    assert.equal(await r.page.getByPlaceholder("A new visitor can search").getAttribute("maxlength"), "500");
  } finally { await r.close(); }
});
