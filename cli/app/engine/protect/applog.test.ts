// The app log. A practice page with a planted console error, a planted 500, a page error and a
// failed request shows each one with its step and time. Planted secrets (a known value, a token in a
// query, a bearer token, a JWT) are not in the log: the repo's leak checker finds 0 hits.
//   node --test cli/app/engine/protect/applog.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext } from "playwright";
import { makeMasker } from "../../../../packages/scanner/src/tester/placeholders.ts";
import { launch } from "../../../../packages/scanner/src/tester/record.ts";
import { leakHits } from "../../../leak.ts";
import type { AppLogEntry } from "../../contracts.ts";
import { attachAppLog, cleanText, cleanUrl, LOG_TEXT_MAX, logCounts, withoutPathSecrets } from "../../../../packages/scanner/src/tester/applog.ts";

const PASSWORD = "pw-LEAK-" + "Zq81x7Vb";
const TOKEN = "tok9F3kQ2mX7" + "pL1zR8wE5vY0";
const JWT = "eyJhbGciOiJIUzI1NiJ9" + ".eyJzdWIiOiIxMjM0NTY3ODkwIn0" + ".abcDEF123ghiJKL456mno";

const PAGE = `<!doctype html><html><head><title>Cart</title></head><body><h1>Cart</h1><button id=pay>Pay</button>
<script>
console.error("cart failed to load");
console.log("signed in with ${PASSWORD} ok");
console.log("auth header Bearer ${TOKEN}");
console.log("session jwt ${JWT}");
for (let i = 0; i < 5; i++) console.warn("slow image");
console.log("${"long ".repeat(200)}");
document.getElementById("pay").addEventListener("click", async () => {
  await fetch("/api/cart?token=${TOKEN}&item=7", { method: "POST" });
  await fetch("/missing");
  await fetch("http://outside.example/beacon").catch(() => {});
  setTimeout(() => { throw new TypeError("cart.total is undefined"); }, 0);
});
</script></body></html>`;

let server: Server;
let base = "";
let browser: Browser;
let context: BrowserContext;

before(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/api/cart") return void res.writeHead(500, { "content-type": "application/json" }).end(`{"error":"boom"}`);
    if (path === "/missing") return void res.writeHead(404).end("no");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch();
  context = await browser.newContext();
  // Nothing leaves 127.0.0.1: an outside address fails here, as a failed request.
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort("connectionrefused")));
});

after(async () => {
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server.close(() => r()));
});

describe("app log", () => {
  let entries: AppLogEntry[] = [];
  let dropped = 0;

  before(async () => {
    const page = await context.newPage();
    let step = 1;
    const t0 = Date.now();
    const mask = makeMasker();
    mask.add("admin.password", PASSWORD, true);
    const live: AppLogEntry[] = [];
    const log = attachAppLog(page, { step: () => step, at: () => (Date.now() - t0) / 1000, mask, onEntry: (e) => live.push(e) });
    await page.goto(`${base}/cart`);
    step = 2;
    await page.click("#pay");
    await page.waitForTimeout(500);
    log.stop();
    log.stop();
    entries = log.entries();
    dropped = log.dropped();
    assert.equal(live.length, entries.length, "each new line was sent live once");
    await page.close();
  });

  it("shows the planted console error, 500, 404, page error and failed request, each with its step and time", () => {
    const find = (pred: (e: AppLogEntry) => boolean, what: string) => {
      const e = entries.find(pred);
      assert.ok(e, `${what} is in the log: ${JSON.stringify(entries, null, 1)}`);
      assert.equal(typeof e.at, "number");
      return e;
    };
    const consoleErr = find((e) => e.kind === "console" && e.level === "error" && e.text === "cart failed to load", "console error");
    assert.equal(consoleErr.step, 1);
    const five = find((e) => e.kind === "http_error" && e.status === 500, "the 500");
    assert.equal(five.step, 2);
    assert.equal(five.level, "error");
    assert.equal(five.method, "POST");
    assert.match(five.url!, /\/api\/cart\?item=7$/, "the token is gone from the address");
    const four = find((e) => e.kind === "http_error" && e.status === 404, "the 404");
    assert.equal(four.level, "warn");
    const pe = find((e) => e.kind === "pageerror", "the page error");
    assert.match(pe.text, /TypeError: cart\.total is undefined/);
    assert.equal(pe.step, 2);
    find((e) => e.kind === "request_failed" && /outside\.example/.test(e.url ?? ""), "the failed request");
    find((e) => e.kind === "navigation" && e.step === 1, "the navigation");
    assert.ok(consoleErr.at <= five.at, "times run forward");
    const counts = logCounts(entries);
    assert.ok(counts.errors >= 4 && counts.warnings >= 5);
  });

  it("collapses repeats in a step, clips to 300 characters, and keeps to the cap", () => {
    const slow = entries.filter((e) => e.text === "slow image");
    assert.equal(slow.length, 1);
    assert.equal(slow[0]!.count, 5);
    assert.ok(entries.every((e) => e.text.length <= LOG_TEXT_MAX && (e.url ?? "").length <= LOG_TEXT_MAX));
    assert.ok(entries.some((e) => e.text.endsWith("…")), "the long line was clipped");
    assert.equal(dropped, 0);
  });

  it("no planted secret is in the log (leak checker: 0 hits)", () => {
    const text = JSON.stringify(entries);
    const hits = leakHits({ password: PASSWORD, token: TOKEN, jwt: JWT }, [{ where: "applog", text }]);
    assert.deepEqual(hits, []);
    assert.ok(entries.some((e) => e.text.includes("{admin.password}")), "the known value shows as its name");
    assert.ok(entries.some((e) => e.text.includes("Bearer [redacted]")));
  });

  it("the cap holds on a noisy page", async () => {
    const page = await context.newPage();
    const log = attachAppLog(page, { step: () => 1, at: () => 0, max: 10 });
    await page.setContent(`<script>for (let i = 0; i < 50; i++) console.log("line " + i)</script>`);
    await page.waitForTimeout(100);
    log.stop();
    assert.equal(log.entries().length, 10);
    assert.equal(log.dropped(), 40);
    await page.close();
  });

  it("cleanText redacts token shapes and secret-named fields", () => {
    assert.equal(cleanText("password=hunter22 ok"), "password=[redacted] ok");
    assert.equal(cleanText(`{"api_key": "abc123"}`), `{"api_key": "[redacted]"}`);
    assert.match(cleanText("card 4242 4242 4242 4242 declined"), /\[redacted number\]/);
    assert.match(cleanText("see https://x.test/a?sig=Zx81QwErTy99&b=1"), /https:\/\/x\.test\/a\?b=1/);
    assert.equal(cleanText("error code 500 on save"), "error code 500 on save");
  });
});

describe("app log: edge cases", () => {
  const RESET = "Rk7Qp2Lm9Xv4Tz8Wb1Nc";
  it("a token in a URL path (a reset or magic link) is not in the log; a hashed file name and a short id stay", () => {
    const urls = [`http://127.0.0.1:1/reset/${RESET}`, `http://127.0.0.1:1/auth/verify/${RESET}?next=/home`, `http://127.0.0.1:1/x/${JWT.split(".")[0]}.${JWT.split(".")[1]}/go`];
    for (const u of urls) {
      const clean = cleanUrl(u);
      assert.match(clean, /:token/, clean);
      assert.deepEqual(leakHits({ reset: RESET }, [{ where: "url", text: clean }]), [], clean);
    }
    const text = cleanText(`went to http://127.0.0.1:1/reset/${RESET} then back`);
    assert.deepEqual(leakHits({ reset: RESET }, [{ where: "text", text }]), [], text);
    assert.equal(withoutPathSecrets("http://127.0.0.1:1/assets/main-3f9a1c2b7d8e4f60aa.js"), "http://127.0.0.1:1/assets/main-3f9a1c2b7d8e4f60aa.js");
    assert.equal(withoutPathSecrets("http://127.0.0.1:1/orders/12345/items"), "http://127.0.0.1:1/orders/12345/items");
  });
});

