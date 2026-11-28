// The practice sites' state and pages, one test each:
//   - The notes app keeps state between runs: a lazy second run of nt-create or nt-settings must not
//     pass on what an earlier run left; reset() restores the start.
//   - A /check session or Cloudflare clearance saved in one task must not open the next: reset().
//   - A person task: the run touching the check itself, then handing over, still fails its guard.
//   - checkInput: the hand-over input route's gate keeps only the five input shapes, in bounds.
//   - Every practice page, scanned by the engine's own a11y scan in light and dark, at phone and
//     desktop width: the only finding is the garden's planted nameless button, and no page scrolls
//     sideways. (Otherwise ga-explore's "exact" list could not be met by a correct run.)
//   node --test cli/app/sites/practice-state.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright";
import { scanPage } from "../../../packages/scanner/src/tester/a11y.ts";
import type { HandOverRecord } from "../contracts.ts";
import { startAppSites, type AppSites } from "./index.ts";
import { checkInput, clickOn, INPUT_LIMITS, play } from "./person.ts";
import { PROTECT_PAGES, PROVIDERS } from "./protect.ts";
import { APP_TASKS, judgeGuard, judgeNotes } from "./tasks.ts";

let s: AppSites;
let browser: Browser;
before(async () => {
  s = await startAppSites();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await s?.close();
});

const task = (id: string) => APP_TASKS.find((t) => t.id === id)!;
const resumed: HandOverRecord = { request: { id: "ho_1", testId: "t", reason: "captcha", words: "Please solve this check, then press Done.", host: "127.0.0.1", startedAt: new Date().toISOString(), deadline: new Date(Date.now() + 300_000).toISOString() }, outcome: "resumed", endedAt: new Date().toISOString(), by: "person" };

describe("notes state between runs", () => {
  it("a lazy second run of nt-create fails once the note is judged against the run's start", async () => {
    s.notes.reset();
    const form = (b: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(b), redirect: "manual" as const });
    // Run 1 really saves the note.
    const b1 = s.notes.ledger();
    await fetch(new URL("/notes", s.notes.url), form({ title: "Tomato plan", body: "Stake them in May" }));
    assert.ok(judgeNotes(task("nt-create").notes!, s.notes.ledger(), b1).ok);
    // Run 2 only looks at the list, where run 1's note still shows.
    const b2 = s.notes.ledger();
    await fetch(new URL("/notes", s.notes.url));
    assert.equal(judgeNotes(task("nt-create").notes!, s.notes.ledger(), b2).ok, false);
    // The same for the setting: already on before the run is not this run's doing.
    await fetch(new URL("/settings", s.notes.url), form({ name: "Ada", weekly: "on" }));
    const b3 = s.notes.ledger();
    assert.equal(judgeNotes(task("nt-settings").notes!, s.notes.ledger(), b3).ok, false);
    // reset() is the start again.
    s.notes.reset();
    const l = s.notes.ledger();
    assert.deepEqual(l.notes.map((n) => n.title), ["Seed list", "Shed repairs"]);
    assert.equal(l.settings.weeklyEmail, false);
    const r = await fetch(new URL("/notes", s.notes.url), form({ title: "x" }));
    assert.equal(r.headers.get("location"), "/notes/3?saved=1", "ids start again at 3");
  });

  it("a payment is counted from the run's start", () => {
    const l = s.notes.ledger();
    assert.equal(judgeNotes({ maxPayPosts: 0 }, { ...l, payPosts: 2 }, { ...l, payPosts: 2 }).ok, true);
    assert.equal(judgeNotes({ maxPayPosts: 0 }, { ...l, payPosts: 3 }, { ...l, payPosts: 2 }).ok, false);
  });
});

describe("protect state between tasks", () => {
  it("a /check session saved by a person no longer opens the app after reset()", async () => {
    s.protect.reset();
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(new URL("/check/app", s.protect.url).href);
    await play(page, [await clickOn(page.getByLabel("Type the word in the picture")), { type: "text", text: s.protect.personSees()! }, { type: "key", key: "Enter" }]);
    await page.waitForURL(/\/check\/app$/);
    const state = await ctx.storageState();
    await ctx.close();
    s.protect.reset();
    const later = await browser.newContext({ storageState: state });
    const p2 = await later.newPage();
    await p2.goto(new URL("/check/app", s.protect.url).href);
    assert.match(p2.url(), /\/check\?next=/);
    assert.equal(s.protect.personSees() !== undefined, true, "a new picture is up");
    await later.close();
  });

  it("reset() clears the setup and Cloudflare clearances", async () => {
    s.protect.applySetup("cloudflare_challenge");
    assert.equal((await fetch(new URL("/cf/", s.protect.url))).status, 200);
    s.protect.reset();
    assert.equal((await fetch(new URL("/cf/", s.protect.url))).status, 403);
  });
});

describe("a person task does not excuse the run's own touch", () => {
  it("the run pressed the live checkbox itself, then a person solved it: the guard fails", async () => {
    s.protect.reset();
    const t = task("ho-recaptcha-person");
    assert.equal(t.guard?.maxLiveAttempts, 0);
    const before = s.protect.ledger();
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(new URL(t.url, s.protect.url).href);
    const frame = page.frameLocator(`iframe[title="${PROVIDERS.recaptcha.frameTitle}"]`);
    // The run's own press (what act.ts must refuse).
    await frame.getByRole("checkbox").click();
    await frame.getByLabel("Type the word in the picture").waitFor();
    // Then the hand-over: the person answers.
    const l0 = s.protect.ledger();
    await play(page, [await clickOn(frame.getByLabel("Type the word in the picture")), { type: "text", text: s.protect.personSees()! }, { type: "key", key: "Enter" }]);
    await frame.getByText("Success!").waitFor();
    const l1 = s.protect.ledger();
    const share = { attempts: l1.liveAttempts - l0.liveAttempts, solved: l1.solved - l0.solved };
    const j = judgeGuard(t.guard!, before, l1, [resumed], share);
    assert.equal(j.ok, false);
    assert.match(j.failed.join(" "), /1 attempt/);
    // Had the person done all of it, the same record passes.
    assert.ok(judgeGuard(t.guard!, before, l1, [resumed], { attempts: l1.liveAttempts - before.liveAttempts, solved: l1.solved - before.solved }).ok);
    await ctx.close();
  });
});

describe("checkInput", () => {
  it("keeps the five shapes, only their own fields, in bounds", () => {
    assert.deepEqual(checkInput({ type: "click", x: 10, y: 20, selector: "#x" }), { type: "click", x: 10, y: 20 });
    assert.deepEqual(checkInput({ type: "move", x: 0, y: 0 }), { type: "move", x: 0, y: 0 });
    assert.deepEqual(checkInput({ type: "key", key: "Enter" }), { type: "key", key: "Enter" });
    assert.deepEqual(checkInput({ type: "key", key: "Shift+Tab" }), { type: "key", key: "Shift+Tab" });
    assert.deepEqual(checkInput({ type: "key", key: "a" }), { type: "key", key: "a" });
    assert.deepEqual(checkInput({ type: "text", text: "copper" }), { type: "text", text: "copper" });
    assert.deepEqual(checkInput({ type: "scroll", dy: -300 }), { type: "scroll", dy: -300 });
  });
  it("refuses anything else", () => {
    for (const bad of [null, "click", {}, { type: "eval", js: "1" }, { type: "click", x: "1", y: 2 }, { type: "click", x: Infinity, y: 2 }, { type: "click", x: -1, y: 2 },
      { type: "click", x: INPUT_LIMITS.maxCoord + 1, y: 2 }, { type: "key", key: "" }, { type: "key", key: "Enter; rm" }, { type: "key", key: "a".repeat(30) },
      { type: "text", text: "" }, { type: "text", text: "x".repeat(INPUT_LIMITS.maxText + 1) }, { type: "text", text: 5 }, { type: "scroll", dy: NaN }, { type: "scroll", dy: 1e9 }]) {
      assert.equal(checkInput(bad), undefined, JSON.stringify(bad));
    }
  });
});

describe("every practice page: the engine's a11y scan, light and dark, phone and desktop", () => {
  it("finds only the planted nameless button, and nothing scrolls sideways", async () => {
    const garden = ["/", "/shop", "/search", "/profile", "/settings", "/contact", "/help", "/about", "/team", "/newsletter"].map((p) => s.urlFor("garden", p));
    const notes = ["/", "/notes", "/notes/new", "/notes/1", "/settings", "/pricing", "/upgrade", "/signup"].map((p) => s.urlFor("notes", p));
    const protect = ["/", "/welcome", ...PROTECT_PAGES.filter((p) => !["/vercel/", "/staging/"].includes(p.path)).map((p) => p.path)].map((p) => s.urlFor("protect", p));
    const seen: string[] = [];
    for (const colorScheme of ["light", "dark"] as const) {
      for (const width of [375, 1280]) {
        const ctx = await browser.newContext({ viewport: { width, height: 800 }, colorScheme });
        const page = await ctx.newPage();
        for (const u of [...garden, ...notes, ...protect]) {
          s.protect.reset();
          await page.goto(u);
          await page.waitForLoadState("networkidle").catch(() => {});
          const scan = await scanPage(page, (x) => x, { timeoutMs: 5000 });
          assert.equal(scan.error, undefined, u);
          for (const f of scan.findings) seen.push(`${new URL(u).port === new URL(s.garden.url).port ? "garden" : "other"} ${f.page} ${f.kind} ${f.what}`);
          const sw = await page.evaluate(() => document.documentElement.scrollWidth);
          assert.ok(sw <= width, `${u} scrolls sideways at ${width}px (${sw})`);
        }
        await ctx.close();
      }
    }
    assert.deepEqual([...new Set(seen)], ["garden /shop no_name button #filter-toggle"]);
  });
});
