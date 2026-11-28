// A run with no account, stuck because the site needs a sign-in (the AI never reached a form): BLOCKED
// with "add an account", never FAIL. The words rule, and the page's own sign-in control, measured.
//   node --test cli/signin-stuck.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { signInOffered, signInStuckWords } from "../packages/scanner/src/tester/run.ts";

describe("stuck words that say a sign-in is needed", () => {
  it("reads the AI saying it can't get past a sign-in", () => {
    assert.equal(signInStuckWords('Going to /expenses redirects back to the home page each time, and the only route into the app is "Log in", which needs an account sign-in I can\'t do'), true);
    assert.equal(signInStuckWords("The dashboard requires login"), true);
    assert.equal(signInStuckWords("You must be signed in to see orders"), true);
  });
  it("leaves other stuck reasons alone", () => {
    assert.equal(signInStuckWords("No invoice row is on the page and nothing to click"), false);
    assert.equal(signInStuckWords("The Save button is disabled"), false);
    assert.equal(signInStuckWords("Logged in fine, but the notes box is missing"), false);
  });
});

describe("the page offers a sign-in", () => {
  let browser: Browser;
  before(async () => { browser = await launch(); });
  after(async () => { await browser?.close(); });
  const offered = async (html: string) => {
    const page = await browser.newPage();
    await page.setContent(html);
    try { return await signInOffered(page); } finally { await page.close(); }
  };
  it("a Log in link, a Sign in button, or a password box", async () => {
    assert.equal(await offered('<nav><a href="/login">Log in</a></nav>'), true);
    assert.equal(await offered("<button>Sign in</button>"), true);
    assert.equal(await offered('<form><input type="password"></form>'), true);
  });
  it("not a hidden one, and not a page with none", async () => {
    assert.equal(await offered('<a href="/login" style="display:none">Log in</a><p>Invoices</p>'), false);
    assert.equal(await offered("<h1>Invoices</h1><button>Save</button><a href=\"/blog\">Blog post about logins</a>"), false);
  });
});
