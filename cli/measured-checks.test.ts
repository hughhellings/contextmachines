// Checks that measure what the goal asks (measured.ts), and the bench's end text keeping a user name.
// - "Bring the Footnote at the bottom into view": "Footnote" is in the DOM from the start, so a plain
//   visible check held without any scrolling and passed (a hidden wrong PASS).
// - A sign-in step checked only by the address ("dashboard") is checked as signed in instead.
// - The end text masked "admin" in "Welcome back, admin!" as a cut-off piece of the password
//   "admin-pass" (the run had signed in, the text was hidden).
//   node --test cli/measured-checks.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { markInView, measuredPlanChecks, signInMeasured } from "../packages/scanner/src/tester/measured.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { keepPlainValues, secretsOnly } from "../packages/scanner/src/tester/run.ts";
import type { Check, PlannedStep } from "../packages/scanner/src/tester/types.ts";

const step = (intent: string, check: Check, title = "Step"): PlannedStep => ({ title, intent, check });
const inView = (s: PlannedStep) => (s.check as { inView?: boolean }).inView === true;

describe("markInView", () => {
  it("marks a step that brings its words into view", () => {
    const [s] = markInView([step("Scroll down until the Footnote paragraph is in view.", { kind: "text_visible", text: "Footnote" })], "bring the footnote into view");
    assert.ok(inView(s!));
  });
  it("marks a step that scrolls to what its check names", () => {
    const [s] = markInView([step("Scroll down to the Pricing table", { kind: "element_visible", role: "table", name: "Pricing" })], "check the pricing");
    assert.ok(inView(s!));
  });
  it("marks the last visible check when only the goal says into view", () => {
    const out = markInView([step("Open the docs", { kind: "url_contains", text: "docs" }), step("Scroll down", { kind: "text_visible", text: "Footnote" })], "bring the footnote at the bottom into view");
    assert.ok(!inView(out[0]!) && inView(out[1]!));
  });
  it("leaves a plan with nothing about view as it was", () => {
    const plan = [step("Click Save", { kind: "text_visible", text: "Saved" })];
    assert.deepEqual(markInView(plan, "save the form"), plan);
  });
  it("never marks a goal about being out of view", () => {
    const plan = [step("Scroll back up", { kind: "text_visible", text: "Header" })];
    assert.deepEqual(markInView(plan, "check the footnote is out of view again"), plan);
  });
});

describe("signInMeasured", () => {
  it("turns an address check on a step typing the password into a signed-in check with that address", () => {
    const [s] = signInMeasured([step("Type {username} and {password}, press Sign in", { kind: "url_contains", text: "dashboard" })], "sign in with the given credentials");
    assert.deepEqual(s!.check, { kind: "signed_in", url: "dashboard" });
  });
  it("words checked become the signed-in words; an account-scoped password counts", () => {
    const [s] = signInMeasured([step("Type {admin.email} and {admin.password}", { kind: "text_visible", text: "Welcome back" })], "log in");
    assert.deepEqual(s!.check, { kind: "signed_in", text: "Welcome back" });
  });
  it("leaves a sign-in meant to fail as it is", () => {
    const plan = [step("Type {username} and {password}", { kind: "text_visible", text: "Invalid credentials" })];
    assert.deepEqual(signInMeasured(plan, "sign in with a wrong password and see the error"), plan);
    assert.deepEqual(signInMeasured(plan, "sign in"), plan, "an error message checked is never made a signed-in check");
  });
  it("leaves a step before a code is typed as it is (the sign-in isn't finished)", () => {
    const plan = [step("Type {email} and {password}", { kind: "url_contains", text: "verify" }), step("Type {otp}", { kind: "url_contains", text: "home" })];
    assert.deepEqual(signInMeasured(plan, "sign in")[0], plan[0]);
  });
  it("leaves steps that type no password as they are", () => {
    const plan = [step("Type {email} into Email and press Subscribe", { kind: "text_visible", text: "Thanks" })];
    assert.deepEqual(measuredPlanChecks(plan, "subscribe"), plan);
  });
});

describe("keepPlainValues / secretsOnly (the end text)", () => {
  it("keeps a user name that starts the password, and still masks the password and a cut-off piece of it", () => {
    const mask = makeMasker();
    mask.add("username", "admin", false);
    mask.add("password", "admin-pass", true);
    const only = secretsOnly(mask);
    assert.equal(only("Welcome back, admin!"), "Welcome back, admin!");
    assert.equal(only("pw admin-pass here"), "pw {password} here");
    assert.equal(only("clipped admin-pa…"), "clipped {password}…");
  });
  it("never keeps a plain value that holds a secret", () => {
    const secrets = makeMasker();
    secrets.add("password", "hunter22", true);
    assert.equal(keepPlainValues(secrets, ["xhunter22x"])("user xhunter22x"), "user x{password}x");
  });
});

let browser: Browser;
let page: Page;
before(async () => {
  browser = await launch();
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
});
after(async () => {
  await browser?.close();
});

const LONG = `<!doctype html><h1>Top</h1><button>Open details</button><div style="height:3000px"></div><p>Footnote</p><button>Load more</button>`;

describe("in-view checks on a page", () => {
  it("TRAP: words far below the window don't pass an in-view check (a plain one passes)", async () => {
    await page.setContent(LONG);
    assert.equal((await verify(page, { kind: "text_visible", text: "Footnote" }, 0)).ok, true, "the plain check holds without scrolling");
    assert.equal((await verify(page, { kind: "text_visible", text: "Footnote", inView: true }, 0)).ok, false);
    assert.equal((await verify(page, { kind: "element_visible", role: "button", name: "Load more", inView: true }, 0)).ok, false);
  });
  it("passes once scrolled into the window", async () => {
    await page.setContent(LONG);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    assert.equal((await verify(page, { kind: "text_visible", text: "Footnote", inView: true }, 0)).ok, true);
    assert.equal((await verify(page, { kind: "element_visible", role: "button", name: "Load more", inView: true }, 0)).ok, true);
    assert.equal((await verify(page, { kind: "element_visible", role: "button", name: "Open details", inView: true }, 0)).ok, false, "the top button is now out of view");
  });
  it("TRAP: an address holding 'dashboard' on the sign-in page isn't signed in", async () => {
    await page.setContent(`<!doctype html><form><input name=u><input type=password name=p><button>Sign in</button></form>`);
    const [s] = signInMeasured([step("Type {username} and {password}", { kind: "url_contains", text: "about" })], "sign in");
    // about:blank holds "about": the address check alone would pass; the password field still shows.
    assert.equal((await verify(page, { kind: "url_contains", text: "about" }, 0)).ok, true);
    assert.equal((await verify(page, s!.check, 0)).ok, false);
  });
});
