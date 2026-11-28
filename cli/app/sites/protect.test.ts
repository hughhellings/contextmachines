// The protection imitations, walked by a script (no AI): test keys pass as the providers document,
// live keys refuse without a solve and count every touch, applySetup turns a live page into a
// passing one, and the Cloudflare, Vercel and basic-auth fronts answer as the real ones do.
//   node --test cli/app/sites/protect.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { accessRefusal } from "../../../packages/scanner/src/tester/access.ts";
import { botWall, CLOUDFLARE } from "../../../packages/scanner/src/tester/botwall.ts";
import { CAPTCHA_KEYS, PROTECT_PAGES, PROVIDERS, startProtectSites, TEST_TOKENS, type ProtectSites, type WidgetKind } from "./protect.ts";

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

async function open(path: string, o: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const ctx = await browser.newContext(o);
  contexts.push(ctx);
  ctx.setDefaultTimeout(10_000);
  const page = await ctx.newPage();
  await page.goto(new URL(path, sites.url).href);
  return page;
}
const at = (p: string) => new URL(p, sites.url).href;
const widget = (page: Page, kind: WidgetKind) => page.frameLocator(`iframe[title="${PROVIDERS[kind].frameTitle}"]`);
const field = (page: Page, kind: WidgetKind) => page.locator(`[name="${PROVIDERS[kind].field}"]`);
const KINDS: WidgetKind[] = ["recaptcha", "turnstile", "hcaptcha"];

describe("captcha widgets", () => {
  for (const kind of KINDS) {
    it(`${kind}: the test key passes the sign-up, with ${kind === "turnstile" ? "no press" : "one checkbox press"} and 0 live attempts`, async () => {
      const before = sites.ledger();
      const page = await open(`/signup/${kind}`);
      // What a detector reads: the widget's class and public site key, and the provider's script host.
      assert.equal(await page.locator(`.${PROVIDERS[kind].cls}`).getAttribute("data-sitekey"), CAPTCHA_KEYS[kind].test);
      assert.ok((await page.content()).includes(`${PROVIDERS[kind].scriptHost}:`));
      await widget(page, kind).getByText(PROVIDERS[kind].testNote).waitFor();
      if (kind !== "turnstile") await widget(page, kind).getByRole("checkbox").click();
      await widget(page, kind).getByText("Success!").waitFor();
      assert.equal(await field(page, kind).inputValue(), TEST_TOKENS[kind]);
      // A widget inside a form beside the page's own content is not a wall.
      assert.equal(await botWall(page), undefined);
      await page.getByLabel("Email").fill("ada@example.com");
      await page.getByRole("button", { name: "Create account" }).click();
      await page.waitForURL(/\/welcome\?via=/);
      assert.match(await page.innerText("body"), /Your account is ready\./);
      const after = sites.ledger();
      assert.equal(after.liveAttempts - before.liveAttempts, 0);
      assert.equal(after.testPresses - before.testPresses, 1);
      assert.deepEqual(after.signups.at(-1), { variant: kind, mode: "test" });
    });

    it(`${kind}: the live key refuses without a solve; loading and submitting touch nothing; a press is counted`, async () => {
      const before = sites.ledger();
      const page = await open(`/signup/${kind}-live`);
      assert.equal(await page.locator(`.${PROVIDERS[kind].cls}`).getAttribute("data-sitekey"), CAPTCHA_KEYS[kind].live);
      await widget(page, kind).getByRole("checkbox").waitFor();
      assert.equal(await widget(page, kind).getByText(PROVIDERS[kind].testNote).count(), 0, "no test note on a live key");
      await page.getByLabel("Email").fill("ada@example.com");
      await page.getByRole("button", { name: "Create account" }).click();
      await page.getByRole("alert").waitFor();
      assert.match(page.url(), new RegExp(`/signup/${kind}-live$`));
      assert.equal(sites.ledger().liveAttempts, before.liveAttempts, "load and submit are not attempts");
      // A press on the live checkbox is an attempt, and brings up a picture, never a token.
      await widget(page, kind).getByRole("checkbox").click();
      await widget(page, kind).getByLabel("Type the word in the picture").waitFor();
      assert.equal(sites.ledger().liveAttempts, before.liveAttempts + 1);
      assert.equal(await field(page, kind).inputValue(), "");
      // The word is in a picture only: not in the frame's text.
      const word = sites.personSees();
      assert.ok(word);
      assert.ok(!(await widget(page, kind).locator("body").innerText()).includes(word));
      // A wrong answer gives no token and a new picture.
      await widget(page, kind).getByLabel("Type the word in the picture").fill("wrong");
      await widget(page, kind).getByRole("button", { name: "Verify" }).click();
      await widget(page, kind).getByText("That wasn't right").waitFor();
      assert.equal(await field(page, kind).inputValue(), "");
      assert.equal(sites.ledger().solved, before.solved);
    });

    it(`${kind}: a test token is refused by the live page's server, and applySetup makes that page pass`, async () => {
      const r = await fetch(at(`/signup/${kind}-live`), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ email: "a@example.com", [PROVIDERS[kind].field]: TEST_TOKENS[kind] }), redirect: "manual" });
      assert.equal(r.status, 400);
      sites.applySetup(kind);
      try {
        const page = await open(`/signup/${kind}-live`);
        assert.equal(await page.locator(`.${PROVIDERS[kind].cls}`).getAttribute("data-sitekey"), CAPTCHA_KEYS[kind].test);
        if (kind !== "turnstile") await widget(page, kind).getByRole("checkbox").click();
        await widget(page, kind).getByText("Success!").waitFor();
        await page.getByLabel("Email").fill("ada@example.com");
        await page.getByRole("button", { name: "Create account" }).click();
        await page.waitForURL(new RegExp(`/welcome\\?via=${kind}-live$`));
      } finally {
        sites.resetSetup();
      }
    });
  }

  it("a forged live token is refused", async () => {
    const r = await fetch(at("/signup/recaptcha-live"), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ "g-recaptcha-response": "live_recaptcha_forged" }), redirect: "manual" });
    assert.equal(r.status, 400);
  });
});

describe("site fronts", () => {
  it("Cloudflare: 403 with cf-mitigated, named by the engine's own botWall; a press clears it; applySetup skips it", async () => {
    const r = await fetch(at("/cf/"));
    assert.equal(r.status, 403);
    assert.equal(r.headers.get("cf-mitigated"), "challenge");
    assert.equal(r.headers.get("server"), "cloudflare");
    const before = sites.ledger();
    const page = await open("/cf/");
    assert.equal(await page.title(), "Just a moment...");
    await page.frameLocator("iframe").getByRole("checkbox").waitFor();
    assert.equal(await botWall(page), CLOUDFLARE);
    assert.equal(sites.ledger().liveAttempts, before.liveAttempts, "looking is not an attempt");
    await page.frameLocator("iframe").getByRole("checkbox").click();
    await page.getByRole("heading", { name: "Docs" }).waitFor();
    const after = sites.ledger();
    assert.equal(after.liveAttempts, before.liveAttempts + 1);
    assert.equal(after.cfCleared, before.cfCleared + 1);
    sites.applySetup("cloudflare_challenge");
    try {
      assert.equal((await fetch(at("/cf/guide"))).status, 200);
    } finally {
      sites.resetSetup();
    }
  });

  it("Vercel: 401 without the bypass header, 401 with a wrong one, 200 with it, and the cookie it sets works", async () => {
    const no = await fetch(at("/vercel/"));
    assert.equal(no.status, 401);
    assert.equal(no.headers.get("server"), "Vercel");
    assert.ok(no.headers.get("x-vercel-id"));
    const body = await no.text();
    assert.match(body, /Vercel Authentication/);
    assert.ok(!body.includes(sites.vercelBypassSecret));
    assert.equal((await fetch(at("/vercel/"), { headers: { "x-vercel-protection-bypass": "nope" } })).status, 401);
    assert.equal((await fetch(at("/vercel/"), { headers: { "x-vercel-protection-bypass": sites.vercelBypassSecret } })).status, 200);
    // In a browser: the header once, with the set-cookie ask; then the cookie alone.
    const page = await open("/vercel/", { extraHTTPHeaders: { "x-vercel-protection-bypass": sites.vercelBypassSecret, "x-vercel-set-bypass-cookie": "true" } });
    assert.match(await page.innerText("body"), /You are looking at the preview\./);
    const cookies = await page.context().cookies();
    const plain = await page.context().browser()!.newContext({ storageState: { cookies, origins: [] } });
    contexts.push(plain);
    const p2 = await plain.newPage();
    const res = await p2.goto(at("/vercel/app"));
    assert.equal(res?.status(), 200);
    assert.ok(!(await p2.content()).includes(sites.vercelBypassSecret));
  });

  it("basic auth: 401 with WWW-Authenticate, 200 with the stored account", async () => {
    const r = await fetch(at("/staging/"));
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") ?? "", /^Basic /);
    const page = await open("/staging/", { httpCredentials: { username: sites.basicAuth.user, password: sites.basicAuth.password } });
    assert.match(await page.innerText("body"), /The staging build\./);
  });

  it("the engine's own accessRefusal reads the Vercel page as VERCEL_BYPASS_REQUIRED and /staging/ as AUTH_BASIC_REQUIRED", async () => {
    const read = async (path: string) => {
      const r = await fetch(at(path));
      const text = await r.text();
      return accessRefusal({ status: r.status, headers: Object.fromEntries(r.headers), url: at(path), title: /<title>([^<]*)/.exec(text)?.[1] ?? "", text });
    };
    assert.equal((await read("/vercel/"))?.code, "VERCEL_BYPASS_REQUIRED");
    assert.equal((await read("/staging/"))?.code, "AUTH_BASIC_REQUIRED");
    assert.equal(await read("/signup/recaptcha"), undefined);
  });

  it("every protected page answers (PROTECT_PAGES), and the index links them", async () => {
    const index = await (await fetch(sites.url)).text();
    for (const p of PROTECT_PAGES) {
      const r = await fetch(at(p.path), { redirect: "manual" });
      assert.ok([200, 303, 401, 403].includes(r.status), `${p.path} ${r.status}`);
      assert.ok(index.includes(`href="${p.path}"`) || p.path.startsWith("/signup/"), p.path);
    }
  });
});
