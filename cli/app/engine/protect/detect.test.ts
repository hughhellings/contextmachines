// Each protection is found and named from pages that copy its markup (no real widget script: every
// outside address is answered by a local stub, and nothing leaves 127.0.0.1). A test key is told apart
// from a real one, and the setup line is given only for an owned host. The probe makes no input at all.
//   node --test cli/app/engine/protect/detect.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext } from "playwright";
import { launch } from "../../../../packages/scanner/src/tester/record.ts";
import { canHandOver, detectProtection, HCAPTCHA_TEST, probePage, protectionEnd, RECAPTCHA_TEST, TURNSTILE_TEST, type ProbePlus } from "../../../../packages/scanner/src/tester/detect-botwall.ts";

/** Counts every input the page sees: the probe must make none. */
const COUNTER = `<script>window.__inputs=0;for(const t of ["click","pointerdown","keydown","focusin","input","change"])addEventListener(t,()=>window.__inputs++,true)</script>`;
const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title>${COUNTER}</head><body>${body}</body></html>`;
const FORM = `<h1>Contact us</h1><p>We answer within a day. Tell us what you need and we'll get back to you.</p><form><label>Email <input name=email></label><label>Message <textarea name=msg></textarea></label>`;
const REAL_RC = "6LcREALkeyREALkeyREALkeyREALkeyREALkey1";
const REAL_HC = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const REAL_TS = "0x4AAAAAAAREALKEYabcdef";

const RESET_TOKEN = "Rk7Qp2Lm9X" + "v4Tz8Wb1Nc";
const COOKIE = "sid=cookieSECRET0123456789abc";

const PAGES: Record<string, { status?: number; headers?: Record<string, string>; html: string }> = {
  [`/u/bristol-user/reset/${RESET_TOKEN}`]: { headers: { "set-cookie": COOKIE }, html: page("Reset", `${FORM}<div class="g-recaptcha" data-sitekey="${REAL_RC}" style="width:304px;height:78px"></div><script src="https://www.google.com/recaptcha/api.js" async defer></script><button>Send</button></form>`) },
  "/recaptcha-real": { html: page("Contact", `${FORM}<div class="g-recaptcha" data-sitekey="${REAL_RC}" style="width:304px;height:78px"></div><script src="https://www.google.com/recaptcha/api.js" async defer></script><button>Send</button></form>`) },
  "/recaptcha-test": { html: page("Contact", `${FORM}<div class="g-recaptcha" data-sitekey="${RECAPTCHA_TEST.site}" data-size="invisible"></div><script src="https://www.google.com/recaptcha/api.js" async defer></script><button>Send</button></form>`) },
  "/recaptcha-v3": { html: page("Contact", `${FORM}<button>Send</button></form><div class="grecaptcha-badge" style="width:256px;height:60px"></div><script src="https://www.google.com/recaptcha/api.js?render=${REAL_RC}"></script>`) },
  "/hcaptcha-real": { html: page("Sign up", `${FORM}<div class="h-captcha" data-sitekey="${REAL_HC}" style="width:303px;height:78px"></div><script src="https://js.hcaptcha.com/1/api.js" async defer></script><button>Send</button></form>`) },
  "/hcaptcha-test": { html: page("Sign up", `${FORM}<div class="h-captcha" data-sitekey="${HCAPTCHA_TEST.site}" data-size="invisible"></div><script src="https://js.hcaptcha.com/1/api.js" async defer></script><button>Send</button></form>`) },
  "/turnstile-real": { html: page("Sign in", `${FORM}<div class="cf-turnstile" data-sitekey="${REAL_TS}" style="width:300px;height:65px"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script><button>Send</button></form>`) },
  "/turnstile-test": { html: page("Sign in", `${FORM}<div class="cf-turnstile" data-sitekey="${TURNSTILE_TEST.passVisible}" style="width:300px;height:65px"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script><button>Send</button></form>`) },
  "/turnstile-block": { html: page("Sign in", `${FORM}<div class="cf-turnstile" data-sitekey="${TURNSTILE_TEST.blockVisible}" style="width:300px;height:65px"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script><button>Send</button></form>`) },
  "/turnstile-frame": { html: page("Sign in", `${FORM}<iframe style="width:300px;height:65px;border:0" src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/if/ov2/av0/rcv0/0/abc/${REAL_TS}/light/normal"></iframe><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script><button>Send</button></form>`) },
  "/cf-challenge": { status: 403, headers: { "cf-mitigated": "challenge", server: "cloudflare" }, html: page("Just a moment...", `<p>Performing security verification</p><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=1"></script>`) },
  "/clerk": { html: page("Sign up", `<h1>Create your account</h1><form><label>Email <input name=email></label><div id="clerk-captcha"></div><button>Continue</button></form><script src="https://clerk.example.test/npm/@clerk/clerk-js@5/dist/clerk.browser.js" data-clerk-publishable-key="pk_test_${""}Y2xlcmsuZXhhbXBsZS50ZXN0JA"></script><iframe style="width:300px;height:65px;border:0" src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/if/ov2/av0/rcv0/0/abc/${REAL_TS}/light/normal"></iframe>`) },
  "/auth0": { html: page("Log in | Acme", `<h1>Welcome</h1><form><label>Email <input name=username></label><div class="ulp-captcha-container"><img alt="captcha"><input name="captcha"></div><button>Continue</button></form><script src="https://cdn.auth0.com/ulp/react-components/1.0/js/main.js"></script><script src="https://www.google.com/recaptcha/api.js"></script>`) },
  "/vercel": { status: 401, headers: { server: "Vercel", "x-vercel-id": "iad1::abc" }, html: page("Authentication Required", `<p>Authentication Required. Log in to Vercel to continue.</p>`) },
  "/vercel-checkpoint": { status: 429, headers: { server: "Vercel", "x-vercel-id": "iad1::abc", "x-vercel-mitigated": "challenge" }, html: page("Vercel Security Checkpoint", `<p>We're verifying your browser</p>`) },
  "/netlify": { status: 401, headers: { server: "Netlify", "x-nf-request-id": "01ABC" }, html: page("Password protected", `<p>This site is password protected.</p><form action="/.netlify/functions/password" method="post"><input type=password name=password><button>Submit</button></form>`) },
  "/basic": { status: 401, headers: { "www-authenticate": 'Basic realm="staging"' }, html: page("401", `<p>Unauthorized</p>`) },
  "/mentions": { html: page("Why we dropped our CAPTCHA", `<h1>Why we dropped our CAPTCHA</h1><p>For years our sign-up used a reCAPTCHA box. Users hated it. Here is what we did instead, and what we learned about bots, spam and friction on forms.</p>`) },
};

let server: Server;
let base = "";
let browser: Browser;
let context: BrowserContext;
/** Every address outside 127.0.0.1 the pages asked for: each answered by the stub below, never fetched. */
const outside: string[] = [];

before(async () => {
  server = createServer((req, res) => {
    const p = PAGES[new URL(req.url ?? "/", "http://x").pathname];
    if (!p) {
      res.writeHead(204).end();
      return;
    }
    res.writeHead(p.status ?? 200, { "content-type": "text/html; charset=utf-8", ...(p.headers ?? {}) });
    res.end(p.html);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch();
  context = await browser.newContext();
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1") return route.continue();
    outside.push(u.href);
    const js = /\.js($|\?)/.test(u.pathname + u.search) || route.request().resourceType() === "script";
    return route.fulfill({ status: 200, contentType: js ? "application/javascript" : "text/html", body: js ? "/* local stub */" : "<!doctype html><title>stub</title>" });
  });
});

after(async () => {
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server.close(() => r()));
});

async function probe(path: string): Promise<{ probe: ProbePlus; inputs: number }> {
  const p = await context.newPage();
  try {
    const response = await p.goto(`${base}${path}`, { waitUntil: "load" });
    const pr = await probePage(p, { response });
    const inputs = await p.evaluate(() => (window as unknown as { __inputs: number }).__inputs);
    return { probe: pr, inputs };
  } finally {
    await p.close();
  }
}

describe("protection detection", () => {
  it("names each provider from its markup, with no input made to the page", async () => {
    const want: [string, string, string][] = [
      ["/recaptcha-real", "recaptcha", "Google reCAPTCHA v2"],
      ["/recaptcha-test", "recaptcha", "Google reCAPTCHA v2"],
      ["/recaptcha-v3", "recaptcha", "Google reCAPTCHA v3"],
      ["/hcaptcha-real", "hcaptcha", "hCaptcha"],
      ["/hcaptcha-test", "hcaptcha", "hCaptcha"],
      ["/turnstile-real", "turnstile", "Cloudflare Turnstile"],
      ["/turnstile-test", "turnstile", "Cloudflare Turnstile"],
      ["/turnstile-frame", "turnstile", "Cloudflare Turnstile"],
      ["/cf-challenge", "cloudflare_challenge", "Cloudflare challenge page"],
      ["/clerk", "clerk_bot", "Clerk bot protection"],
      ["/auth0", "auth0_bot", "Auth0 Bot Detection"],
      ["/vercel", "vercel_protection", "Vercel Deployment Protection"],
      ["/vercel-checkpoint", "vercel_protection", "Vercel Security Checkpoint"],
      ["/netlify", "netlify_protection", "Netlify site protection"],
      ["/basic", "basic_auth", "HTTP basic auth"],
    ];
    for (const [path, kind, name] of want) {
      const { probe: pr, inputs } = await probe(path);
      const found = detectProtection(pr, true);
      assert.equal(found.length, 1, `${path}: exactly one finding, got ${JSON.stringify(found.map((f) => f.kind))}`);
      assert.equal(found[0]!.kind, kind, path);
      assert.equal(found[0]!.name, name, path);
      assert.equal(inputs, 0, `${path}: the probe made no input`);
      assert.ok(found[0]!.evidence.length > 0, `${path}: evidence is given`);
    }
  });

  it("a page that only talks about captchas is not one", async () => {
    const { probe: pr } = await probe("/mentions");
    assert.deepEqual(detectProtection(pr, true), []);
  });

  it("a test key is test mode and doesn't block; a real key blocks", async () => {
    const cases: [string, boolean, boolean][] = [
      ["/recaptcha-real", false, true],
      ["/recaptcha-test", true, false],
      ["/hcaptcha-real", false, true],
      ["/hcaptcha-test", true, false],
      ["/turnstile-real", false, true],
      ["/turnstile-test", true, false],
      ["/turnstile-block", true, true],
      ["/recaptcha-v3", false, false],
    ];
    for (const [path, testMode, blocking] of cases) {
      const f = detectProtection((await probe(path)).probe, true)[0]!;
      assert.equal(f.testMode, testMode, `${path} testMode`);
      assert.equal(f.blocking, blocking, `${path} blocking`);
      // A check already in test mode that doesn't block needs nothing set up: no setup line, even on an owned host.
      assert.equal(Boolean(f.setup), !(testMode && !blocking), `${path} setup line`);
    }
    // The site key is read from the frame's address too, when no data-sitekey is on the page.
    const framed = (await probe("/turnstile-frame")).probe;
    assert.ok(framed.sitekeys.some((k) => k.kind === "turnstile" && k.key === REAL_TS));
  });

  it("Clerk with a Testing Token set is test mode; its Turnstile is not named apart", async () => {
    const pr = (await probe("/clerk")).probe;
    const without = detectProtection(pr, true);
    assert.deepEqual(without.map((f) => [f.kind, f.blocking]), [["clerk_bot", true]]);
    const withToken = detectProtection(pr, true, { clerkToken: true });
    assert.deepEqual(withToken.map((f) => [f.kind, f.testMode, f.blocking]), [["clerk_bot", true, false]]);
  });

  it("the setup line and doc link are given only for an owned host", async () => {
    for (const path of ["/recaptcha-real", "/hcaptcha-real", "/turnstile-real", "/cf-challenge", "/clerk", "/auth0", "/vercel", "/netlify", "/basic"]) {
      const pr = (await probe(path)).probe;
      const mine = detectProtection(pr, true)[0]!;
      const theirs = detectProtection(pr, false)[0]!;
      assert.ok(mine.setup && mine.setup.length > 20 && !mine.setup.includes("\n"), `${path}: one setup line when owned`);
      assert.ok(mine.docUrl?.startsWith("https://"), `${path}: a doc link when owned`);
      assert.equal(theirs.setup, undefined, `${path}: no setup line when not owned`);
      assert.equal(theirs.docUrl, undefined, `${path}: no doc link when not owned`);
      const end = protectionEnd([theirs])!;
      assert.equal(end.verdict, "blocked");
      assert.match(end.reason, /Only the site's owner can turn on a test mode/);
      assert.doesNotMatch(end.reason, /npx contextmachines|test keys/);
    }
    // The owner's line names the provider's own test keys.
    assert.match(detectProtection((await probe("/turnstile-real")).probe, true)[0]!.setup!, new RegExp(TURNSTILE_TEST.passVisible));
    assert.match(detectProtection((await probe("/recaptcha-real")).probe, true)[0]!.setup!, new RegExp(RECAPTCHA_TEST.site));
    assert.match(detectProtection((await probe("/hcaptcha-real")).probe, true)[0]!.setup!, new RegExp(HCAPTCHA_TEST.site));
    assert.match(detectProtection((await probe("/vercel")).probe, true)[0]!.setup!, /accounts site vercel/);
  });

  it("BLOCKED groups: a login wall is environment, a check is bot_wall; only checks are handed to a person", async () => {
    const wall = detectProtection((await probe("/cf-challenge")).probe, false);
    assert.equal(protectionEnd(wall)!.blockedGroup, "bot_wall");
    assert.ok(canHandOver(wall[0]!));
    const basic = detectProtection((await probe("/basic")).probe, false);
    assert.equal(protectionEnd(basic)!.blockedGroup, "environment");
    assert.equal(canHandOver(basic[0]!), false);
    assert.equal(protectionEnd(detectProtection((await probe("/turnstile-test")).probe, true)), undefined, "a passing test key ends nothing");
  });

  it("nothing left 127.0.0.1: every outside address was answered by the local stub", () => {
    assert.ok(outside.length > 0, "the pages did ask for the widget scripts");
    for (const u of outside) assert.match(u, /^https:\/\/(www\.google\.com|js\.hcaptcha\.com|challenges\.cloudflare\.com|clerk\.example\.test|cdn\.auth0\.com)\//, u);
  });

  it("pure: an unknown check that stands is named honestly", () => {
    const pr: ProbePlus = { scripts: [], frames: [], headers: {}, status: 200, url: "https://shop.example/", title: "Shop", text: "", sitekeys: [], marks: { widgets: [], clerkCaptcha: false, auth0Captcha: false, recaptchaBadge: false, netlifyPassword: false, wall: "DataDome's bot check" } };
    const f = detectProtection(pr, false);
    assert.deepEqual(f.map((x) => [x.kind, x.name, x.blocking, x.setup]), [["unknown_captcha", "DataDome's bot check", true, undefined]]);
  });
});

describe("protection detection fixes", () => {
  it("the probe and finding carry no path token, no cookie, and the run's values masked", async () => {
    const p = await context.newPage();
    try {
      const response = await p.goto(`${base}/u/bristol-user/reset/${RESET_TOKEN}`, { waitUntil: "load" });
      const pr = await probePage(p, { response, mask: (s) => s.split("bristol-user").join("{who}") });
      assert.equal(pr.headers["set-cookie"], undefined, "no set-cookie kept");
      const found = detectProtection(pr, false);
      assert.equal(found[0]?.kind, "recaptcha");
      assert.match(found[0]!.page, /^\/u\/\{who\}\/reset\/:token$/, found[0]!.page);
      const all = JSON.stringify({ pr, found });
      assert.ok(!all.includes(RESET_TOKEN), "no reset token");
      assert.ok(!all.includes("cookieSECRET"), "no cookie");
      assert.ok(!all.includes("bristol-user"), "the run's value is masked");
    } finally {
      await p.close();
    }
  });
});

