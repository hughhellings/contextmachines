// Retries and FLAKY. Fake results for the rules, and one real replay on a page that fails every other load.
//   node --test cli/app/engine/explore/retry.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import type { SavedTest } from "../../../../packages/scanner/src/tester/cache.ts";
import { launch } from "../../../../packages/scanner/src/tester/record.ts";
import { runTest } from "../../../../packages/scanner/src/tester/run.ts";
import type { StepResult, TestResult, TestVerdict } from "../../../../packages/scanner/src/tester/types.ts";
import { startFixtureSite, type FixtureSite } from "./fixture-site.ts";
import { noRetryWhy, runWithRetries, verdictWords } from "../../../../packages/scanner/src/tester/retry.ts";

const step = (o: Partial<StepResult> & Pick<StepResult, "verdict">): StepResult => ({ n: 1, title: "Open the report", intent: "Open the report", check: { kind: "none" }, actions: [], ms: 1, at: 0, ...o });
const result = (verdict: TestVerdict, steps: StepResult[] = [step({ verdict: verdict === "pass" ? "passed" : "failed" })], extra: Partial<TestResult> = {}): TestResult => ({ goal: "g", url: "http://127.0.0.1/", verdict, steps, passed: 0, ms: 1, startedAt: "", actions: 0, friction: [], ...extra });
const seq = (...rs: TestResult[]) => {
  let k = 0;
  return { once: async () => rs[k++]!, calls: () => k };
};

describe("runWithRetries", () => {
  it("fail then pass is FLAKY, never PASS", async () => {
    const s = seq(result("fail"), result("pass"));
    const out = await runWithRetries(s.once, { retries: 2 });
    assert.equal(out.verdict, "flaky");
    assert.equal(out.passedOn, 2);
    assert.equal(s.calls(), 2);
    assert.deepEqual(verdictWords(out.verdict), { label: "FLAKY", tone: "warn" });
  });

  it("a first-time pass is PASS with one attempt; all fails stay FAIL", async () => {
    assert.equal((await runWithRetries(seq(result("pass")).once)).attempts.length, 1);
    const s = seq(result("fail"), result("not_sure"));
    const out = await runWithRetries(s.once, { retries: 1 });
    assert.equal(out.verdict, "fail", "the first attempt's measured FAIL stands");
    assert.equal(s.calls(), 2);
  });

  it("never retries a run that may have committed, or a payment", async () => {
    const sent = result("fail", [step({ n: 1, verdict: "failed", title: "Send the message", intent: "Press Send", actions: [{ label: "Clicking on 'Send' button", at: 1 }] })]);
    const s = seq(sent, result("pass"));
    const out = await runWithRetries(s.once, { retries: 3 });
    assert.equal(s.calls(), 1, "not run again");
    assert.equal(out.verdict, "fail");
    assert.match(out.noRetry!, /may have committed/);
    const paid = result("not_sure", [step({ verdict: "not_sure", title: "Pay with the test card", intent: "Pay" })]);
    assert.match(noRetryWhy(paid)!, /payment is never repeated/);
  });

  it("never retries BLOCKED, a stopped run, a bot wall or a refused sign-in", () => {
    assert.match(noRetryWhy(result("blocked"))!, /BLOCKED/);
    assert.match(noRetryWhy(result("not_sure", undefined, { stopped: "stopped by you" }))!, /stopped/);
    assert.match(noRetryWhy(result("fail", undefined, { botWall: "a CAPTCHA" }))!, /bot check/);
    assert.match(noRetryWhy(result("fail", undefined, { code: "AUTH_CREDENTIAL_INVALID" }))!, /AUTH_CREDENTIAL_INVALID/);
  });

  it("a retry that ends NOT SURE or BLOCKED never softens a measured FAIL", async () => {
    assert.equal((await runWithRetries(seq(result("fail"), result("not_sure")).once, { retries: 1 })).verdict, "fail");
    assert.equal((await runWithRetries(seq(result("fail"), result("blocked")).once, { retries: 2 })).verdict, "fail");
    assert.equal((await runWithRetries(seq(result("not_sure"), result("not_sure")).once, { retries: 1 })).verdict, "not_sure");
  });

  it("an update, a like, a toggle or an Enter in a form may have committed: not retried", () => {
    const did = (title: string, label: string) => noRetryWhy(result("fail", [step({ verdict: "failed", title, intent: title, actions: [{ label, at: 1 }] })]));
    assert.match(did("Update the display name", "Clicking on 'Done' button")!, /may have committed/);
    assert.match(did("Find the report", "Pressing Enter")!, /may have committed/);
    assert.match(did("Turn on dark mode", "Clicking on 'Dark' switch")!, /may have committed/);
    assert.equal(did("Open the report", "Clicking on 'Reports' link"), undefined);
  });

  it("a step whose words say save but did nothing yet may be retried", () => {
    assert.equal(noRetryWhy(result("fail", [step({ verdict: "failed", title: "Save the note", intent: "Save" })])), undefined);
  });
});

describe("a real flaky page (replay, no AI)", () => {
  let browser: Browser;
  let site: FixtureSite;
  const dirs: string[] = [];
  before(async () => {
    browser = await launch();
    site = await startFixtureSite();
  });
  after(async () => {
    await browser?.close();
    await site?.close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it("fails on the first load, passes on the retry: FLAKY", async () => {
    const saved: SavedTest = { version: 1, rules: 2, goal: "the page is good", url: `${site.url}flaky`, savedAt: "", steps: [{ title: "Page is good", intent: "Look at the page", check: { kind: "text_visible", text: "All good" }, actions: [{ type: "click", target: { role: "button", name: "Load", nth: 0 } }] }] };
    const out = await runWithRetries(async () => {
      const d = mkdtempSync(join(tmpdir(), "cm-retry-"));
      dirs.push(d);
      return (await runTest({ goal: saved.goal, url: saved.url, saved, dir: d, browser, checkWaitMs: 300 })).result;
    }, { retries: 2 });
    assert.equal(out.attempts[0]!.result.verdict, "fail");
    assert.equal(out.verdict, "flaky");
    assert.notEqual(out.verdict, "pass");
  });
});
