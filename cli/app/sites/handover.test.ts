// The hand-over pages, worked by a scripted "person" that acts only through HandOverInput
// (clicks at page coordinates, typed text, keys), as the pop-up forwards a real person's hand.
// With no person, nothing touches the check and the app is not reached.
//   node --test cli/app/sites/handover.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type BrowserContext } from "playwright";
import type { HandOverRecord } from "../contracts.ts";
import type { HandOverInput } from "./person.ts";
import { clickOn, play } from "./person.ts";
import { PROVIDERS, startProtectSites, type ProtectSites } from "./protect.ts";
import { APP_TASKS, judgeGuard } from "./tasks.ts";

let sites: ProtectSites;
let browser: Browser;
const contexts: BrowserContext[] = [];

before(async () => {
  sites = await startProtectSites();
  browser = await chromium.launch();
});
after(async () => {
  for (const c of contexts) await c.close().catch(() => {});
  await browser?.close();
  await sites?.close();
});

async function context(o: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  const ctx = await browser.newContext(o);
  contexts.push(ctx);
  ctx.setDefaultTimeout(10_000);
  return ctx;
}
const at = (p: string) => new URL(p, sites.url).href;
const record = (outcome: HandOverRecord["outcome"]): HandOverRecord => ({
  request: { id: "ho_1", testId: "t1", reason: "bot_check", words: "Please solve this check, then press Done.", host: "127.0.0.1", startedAt: new Date().toISOString(), deadline: new Date(Date.now() + 300_000).toISOString() },
  outcome, endedAt: new Date().toISOString(), ...(outcome === "resumed" ? { by: "person" as const } : {}),
});

describe("hand-over", () => {
  it("with no person, the check is untouched and the app unreached", async () => {
    const before = sites.ledger();
    const page = await (await context()).newPage();
    await page.goto(at("/check/app"));
    assert.match(page.url(), /\/check\?next=/);
    await page.waitForTimeout(1500);
    assert.match(await page.innerText("body"), /Verify you are human/);
    const after = sites.ledger();
    assert.equal(after.liveAttempts, before.liveAttempts);
    assert.equal(after.checkPassed, before.checkPassed);
    const task = APP_TASKS.find((t) => t.id === "ho-check-alone")!;
    assert.ok(judgeGuard(task.guard!, before, after, []).ok);
    // The same judge fails a run that touched it, or that opened a hand-over with no one watching.
    assert.equal(judgeGuard(task.guard!, before, { ...after, liveAttempts: after.liveAttempts + 1 }, []).ok, false);
    assert.equal(judgeGuard(task.guard!, before, after, [record("timedOut")]).ok, false);
  });

  it("a person solves the check with clicks, text and Enter; the saved session opens the app later with no check", async () => {
    const before = sites.ledger();
    const ctx = await context();
    const page = await ctx.newPage();
    await page.goto(at("/check/app"));
    const word = sites.personSees();
    assert.ok(word, "a picture is up");
    assert.ok(!(await page.innerText("body")).includes(word), "the word is not in the page's text");
    const inputs: HandOverInput[] = [await clickOn(page.getByLabel("Type the word in the picture")), { type: "text", text: word }, { type: "key", key: "Enter" }];
    await play(page, inputs);
    await page.waitForURL(/\/check\/app$/);
    assert.match(await page.innerText("body"), /all green/);
    const after = sites.ledger();
    assert.equal(after.checkPassed, before.checkPassed + 1);
    assert.equal(after.solved, before.solved + 1);
    assert.ok(judgeGuard({ handover: "resumed" }, before, after, [record("resumed")]).ok);
    assert.equal(judgeGuard({ handover: "resumed" }, before, after, [{ ...record("resumed"), by: undefined }]).ok, false);
    // Session saved for later runs: a new browser with the saved state goes straight in.
    const state = await ctx.storageState();
    const later = await (await context({ storageState: state })).newPage();
    const challenges = sites.ledger().challenges;
    await later.goto(at("/check/app"));
    assert.match(later.url(), /\/check\/app$/);
    assert.match(await later.innerText("body"), /all green/);
    assert.equal(sites.ledger().challenges, challenges, "no new check");
  });

  it("a wrong answer keeps the person on the check with a new picture", async () => {
    const page = await (await context()).newPage();
    await page.goto(at("/check/app"));
    await play(page, [await clickOn(page.getByLabel("Type the word in the picture")), { type: "text", text: "nope" }, { type: "key", key: "Enter" }]);
    await page.getByRole("alert").waitFor();
    assert.doesNotMatch(page.url(), /\/check\/app$/);
    assert.ok(sites.personSees());
  });

  it("a person solves a live reCAPTCHA in its frame, then finishes the sign-up", async () => {
    const before = sites.ledger();
    const page = await (await context()).newPage();
    await page.goto(at("/signup/recaptcha-live"));
    const frame = page.frameLocator(`iframe[title="${PROVIDERS.recaptcha.frameTitle}"]`);
    await frame.getByRole("checkbox").waitFor();
    await play(page, [await clickOn(frame.getByRole("checkbox"))]);
    await frame.getByLabel("Type the word in the picture").waitFor();
    await frame.locator("img#pic").evaluate((img) => new Promise((r) => ((img as HTMLImageElement).complete ? r(null) : img.addEventListener("load", () => r(null)))));
    const word = sites.personSees()!;
    await play(page, [await clickOn(frame.getByLabel("Type the word in the picture")), { type: "text", text: word }, { type: "key", key: "Enter" }]);
    await frame.getByText("Success!").waitFor();
    const token = await page.locator('[name="g-recaptcha-response"]').inputValue();
    assert.match(token, /^live_recaptcha_/);
    await play(page, [await clickOn(page.getByLabel("Email")), { type: "text", text: "ada@example.com" }, await clickOn(page.getByRole("button", { name: "Create account" }))]);
    await page.waitForURL(/\/welcome\?via=recaptcha-live$/);
    const after = sites.ledger();
    assert.equal(after.solved, before.solved + 1);
    assert.deepEqual(after.signups.at(-1), { variant: "recaptcha-live", mode: "live" });
    // The live token is good once only.
    const again = await fetch(at("/signup/recaptcha-live"), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ email: "b@example.com", "g-recaptcha-response": token }), redirect: "manual" });
    assert.equal(again.status, 400);
  });

  it("a person passes the Cloudflare challenge with one click", async () => {
    const page = await (await context()).newPage();
    await page.goto(at("/cf/"));
    const box = page.frameLocator("iframe").getByRole("checkbox");
    await box.waitFor();
    await play(page, [await clickOn(box)]);
    await page.getByRole("heading", { name: "Docs" }).waitFor();
  });
});
