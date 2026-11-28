// A bot-protection "Access denied" page with a reference to quote is a wall (BLOCKED, plainly said);
// a site's own "Access denied" with no reference stays a normal page.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { botWall, THE_SITES } from "../packages/scanner/src/tester/botwall.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

let browser: Browser;
before(async () => {
  browser = await launch(false);
});
after(async () => {
  await browser?.close();
});
const wallOn = async (html: string) => {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    return await botWall(page);
  } finally {
    await page.close();
  }
};

describe("access denied block pages", () => {
  it("a block page with a reference number is the site's bot check", async () => {
    assert.equal(await wallOn(`<title>Access denied</title><h1>Access denied</h1><p>We invite you to return at a later time to complete your purchase.</p><p>Reference number: 18.4c2a1b2e.1732441234.5f3e</p>`), THE_SITES);
    assert.equal(await wallOn(`<title>Error</title><h1>Access Denied</h1><p>You don't have permission to access "http://shop.example/" on this server.</p><p>Reference #18.2f3c.1732441234</p>`), "Akamai's bot check", "Akamai's own block page is named as Akamai's");
  });
  it("the short 'REF #' form, beside the page's own words in two languages", async () => {
    assert.ok(await wallOn(`<title>Shop</title><p>REF<br>#0.cd0f0317.1795514394.e2b8576b</p><p>192.0.2.10</p><p>Access denied. We invite you to return at a later time to complete your purchase.</p><p>Accès refusé. Nous vous invitons à revenir plus tard pour effectuer votre achat.</p>`));
  });
  it("TRAP: a site's own access-denied page, or an ordinary page, is not a wall", async () => {
    assert.equal(await wallOn(`<title>Members only</title><h1>Access denied</h1><p>Sign in to see this page.</p><form><input name=email><button>Sign in</button></form>`), undefined);
    assert.equal(await wallOn(`<title>Help</title><h1>What does "access denied" mean?</h1><p>${"Long article text about permissions. ".repeat(60)}</p>`), undefined);
  });
});
