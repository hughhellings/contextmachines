/**
 * The shell with the other modules' real code: the data layer's handlers (cli/app/data/api.ts) on a
 * temp folder, and the run screens and their overlay (cli/app/ui/run/index.ts). No AI, no
 * real site: the "site" is an address that is never visited. Skipped when a module's folder is missing.
 * Run: node --test cli/app/ui/shell/*.test.ts
 */
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import type { Handlers, SetupState } from "../../contracts.ts";
import { loadRunScreens, startShellServer } from "./serve.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DATA = join(HERE, "..", "..", "data", "api.ts");
const FIX = join(HERE, "..", "..", "data", "fixtures.ts");
const RUN = join(HERE, "..", "run", "index.ts");
const SHOTS = process.env.SHELL_SHOTS || join(tmpdir(), "cm-shell-shots");
const SCRATCH = process.env.SHELL_SCRATCH || join(tmpdir(), "cm-shell-work");
const ready = existsSync(DATA) && existsSync(RUN) && existsSync(FIX);

let browser: Browser;
before(async () => { if (ready) browser = await chromium.launch(); });
after(async () => { if (ready) await browser.close(); });

test("with the data layer and the run screens: the first screen to a stored project, run screens mount, settings persist, runs list from disk", { skip: !ready && "a module folder is missing" }, async () => {
  mkdirSync(SCRATCH, { recursive: true });
  const root = mkdtempSync(join(SCRATCH, "mounted-"));
  const { createDataApi } = (await import(pathToFileURL(DATA).href)) as typeof import("../../data/api.ts");
  const fx = (await import(pathToFileURL(FIX).href)) as typeof import("../../data/fixtures.ts");
  const setup: SetupState = { ai: { via: null, ready: false, words: "Neither Claude Code nor Codex is signed in on this computer." }, browser: { ready: true, words: "Chromium is installed." } };
  const data = createDataApi({ dataDir: join(root, "data"), defaultDir: join(root, "site"), setup: async () => setup, runner: { busy: () => false, start: () => undefined } as never });
  const screens = await loadRunScreens();
  assert.ok(screens.some((s) => s.routes.includes("/p/:pid/live")), "the run screens' live screen loads");
  const s = await startShellServer({ handlers: data.handlers as Handlers, screens });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  try {
    await page.goto(s.url + "#/");
    await page.getByText("No AI signed in").waitFor();
    assert.ok(await page.getByText("Neither Claude Code nor Codex is signed in").isVisible(), "the data layer's own words");
    assert.equal(await page.locator(".overlay-root").count() >= 1, true, "the hand-over overlay is mounted once");
    await page.fill("#s1-url", "localhost:4999");
    await page.getByRole("button", { name: "Just create the project" }).click();
    await page.waitForFunction(() => /^#\/p\/prj_[^/]+\/tests$/.test(location.hash));
    const pid = (await page.evaluate(() => location.hash)).split("/")[2]!;
    const stored = data.store.project(pid);
    assert.equal(stored.url, "http://localhost:4999/");
    assert.equal(stored.envs[0]!.kind, "local");
    await page.getByText("No tests yet").waitFor();
    // The run screens' editor takes the tests/new route.
    await page.goto(s.url + `#/p/${pid}/tests/new?mode=describe&goal=${encodeURIComponent("A visitor can search")}`);
    await page.waitForSelector('[data-screen]:not([data-screen^="shell-"])');
    const screenId = await page.locator("[data-screen]").getAttribute("data-screen");
    assert.ok(screenId && !screenId.startsWith("shell-"), "a run screen, not the shell's: " + screenId);
    await page.screenshot({ path: `${SHOTS}/mounted-newtest-light.png`, fullPage: true });
    // Settings persist in the data layer's store.
    await page.goto(s.url + `#/p/${pid}/settings`);
    await page.getByLabel("Rules for the tester").fill("Dismiss the cookie banner first.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Project saved").waitFor();
    assert.equal(data.store.project(pid).instructions, "Dismiss the cookie banner first.");
    await page.getByLabel("Rules for the tester").fill("x".repeat(4001));
    assert.ok(await page.getByRole("button", { name: "Save", exact: true }).isDisabled());
    // A schedule through the data layer: AI none.
    await page.getByLabel("When", { exact: true }).selectOption("weekdays");
    await page.getByRole("button", { name: "Add schedule" }).click();
    await page.locator("li[data-schedule]").first().waitFor();
    // Runs from disk: one run folder in the project's folder.
    fx.writeRunDir(stored.dir, "search", "2026-11-17T10-00-00", fx.result({ url: "http://localhost:4999/", goal: "A visitor can search" }));
    await page.goto(s.url + `#/p/${pid}/runs`);
    await page.locator("li[data-run]").first().waitFor();
    assert.equal(await page.locator("li[data-run] .pill").first().textContent(), "PASS");
    await page.screenshot({ path: `${SHOTS}/mounted-runs-light.png`, fullPage: true });
    await page.locator("li[data-run] a").first().click();
    await page.waitForFunction(() => /\/runs\/run_/.test(location.hash));
    await page.waitForSelector('[data-screen]:not([data-screen^="shell-"])');
    await page.screenshot({ path: `${SHOTS}/mounted-result-light.png`, fullPage: true });
    assert.deepEqual(errors.filter((e) => !/404|501/.test(e)), []);
  } finally {
    await page.close();
    await s.close();
    data.scheduler?.stop?.();
    rmSync(root, { recursive: true, force: true });
  }
});
