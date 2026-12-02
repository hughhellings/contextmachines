// A start page that is a block page: the first document answers 403 with a few words that say it blocks bots
// (or a bot service's own headers), nothing of a site (no fields, no menus, hardly a link, nothing in a shadow
// root or a frame, nothing still drawing), and nothing about signing in (in its words, in a few languages, or
// where its links go). That is the site refusing the test browser: the run ends BLOCKED (bot_wall) before any
// AI is asked, the look that suggests tasks says the same words, and nothing says "sign in" or suggests the
// notes. Never got past (botwall.ts THE RULE).
// Unchanged (TRAPs): a server's stock "403 Forbidden", a 401, a 403 with a sign-in form (in a shadow root
// too) or a link to sign in, a non-English sign-in page, an app still drawing over a 403 shell, a long real
// 403 page, a 200, a page on a local host, a signed-in run, and a goal about a refusal or being kept out.
// A real browser on a tiny local site (a real-looking host mapped to this machine), a scripted AI: no network.
//   node --test cli/start-block-page.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { blockPageName, blockPageNext, blockPageWords, BotWalled, botServiceAnswered, goalAboutNoAccess, isStartBlock, startBlock, type StartMarks } from "../packages/scanner/src/tester/botwall.ts";
import { lookAt } from "../packages/scanner/src/tester/look.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, PlannedStep, StepResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { blockedFix } from "./app/data/history.ts";
import { notesNudge } from "./knowledge.ts";
import { deadStart } from "./report.ts";
import { verdictOf } from "./result-view.ts";

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const BLOCK = "Hardcore hacker detected. Countermeasures deployed. You will be blocked after too many attempts.";
const NAV = `<header><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/help">Help</a></nav></header>`;
const LONG = `${NAV}<main><h1>Forbidden</h1><p>${"This part of the shop is closed to the public while we restock the shelves. ".repeat(20)}</p></main><footer><a href="/contact">Contact</a></footer>`;

interface Site {
  url: string;
  server: Server;
  hits: Record<string, number>;
}

async function serve(): Promise<Site> {
  const hits: Record<string, number> = {};
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    hits[path] = (hits[path] ?? 0) + 1;
    const html = (body: string, status = 200, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
      res.end(body);
    };
    if (path === "/block") return html(BLOCK, 403, { server: "openresty" });
    if (path === "/block401") return html(page("401", "<p>Go away.</p>"), 401);
    if (path === "/bearer") return html(page("401", "<p>Unauthorized</p>"), 401, { "www-authenticate": 'Bearer realm="api"' });
    if (path === "/signin") return html(page("Members", `<h1>Forbidden</h1><form><label>Email <input name="email"></label><label>Password <input type="password" name="password"></label><button>Sign in</button></form>`), 403);
    if (path === "/please-sign-in") return html(page("Forbidden", "<h1>Forbidden</h1><p>Please sign in to see this page.</p>"), 403);
    if (path === "/long") return html(page("Forbidden · Shop", LONG), 403);
    if (path === "/admin") return html(page("Forbidden", "<h1>Forbidden</h1>"), 403);
    // A server's stock 403 (wrong file permissions after a deploy): the site's own error, no sign of a bot check.
    if (path === "/nginx") return html(`<html><head><title>403 Forbidden</title></head><body><center><h1>403 Forbidden</h1></center><hr><center>nginx</center></body></html>`, 403, { server: "nginx" });
    if (path === "/admins") return html(page("Forbidden", "<p>Only admins can see this.</p>"), 403);
    // A plain "Access denied" behind Cloudflare: cf-ray is on every page it passes along, so it says nothing.
    if (path === "/cf-own") return html(page("Error", "<p>Access denied</p>"), 403, { server: "cloudflare", "cf-ray": "8a1b2c3d4e5f-AMS" });
    // The same words, answered by a firewall service itself (its own header).
    if (path === "/waf") return html(page("Error", "<p>Access denied</p>"), 403, { "x-sucuri-block": "BL1" });
    // An app whose shell answers 403 and says a check is running, then draws itself.
    if (path === "/shell") return html(page("App", `<div id="app">Running a security check…</div><script>setTimeout(() => { document.getElementById("app").innerHTML = '<header><nav><a href="/">Home</a> <a href="/reports">Reports</a></nav></header><main><h1>Dashboard</h1><p>Three new orders.</p></main>'; }, 800);</script>`), 403);
    // A sign-in form in a shadow root, under words a block page would use.
    if (path === "/shadow") return html(page("Forbidden", `<p>Request blocked.</p><sign-in-box></sign-in-box><script>customElements.define("sign-in-box", class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = '<form><input type="email" placeholder="Email"><input type="password" placeholder="Password"><button>Continue</button></form>'; } });</script>`), 403);
    // Only a link to sign in: the words don't say it, where it goes does.
    if (path === "/link-only") return html(page("Forbidden", `<p>Forbidden. Request blocked: you need to be authorised first.</p><a href="/login?next=/link-only">Continue</a>`), 403);
    // German: "Access blocked. Please sign in."
    if (path === "/de") return html(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>403</title></head><body><p>Zugriff blockiert. Bitte melden Sie sich an.</p><a href="/konto">Anmelden</a></body></html>`, 403);
    return html(page("Fixture Shop", `${NAV}<main><h1>Welcome to Fixture Shop</h1><p>New in this week.</p></main>`));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  // A real-looking host mapped to this machine (the browser's resolver rule below): a local host is never a block page.
  return { url: `http://${HOST}:${(server.address() as AddressInfo).port}/`, server, hits };
}

function scriptedBrain(plan: PlannedStep[]): TesterBrain & { planned: number; decided: number } {
  const brain = {
    planned: 0,
    decided: 0,
    async plan() {
      brain.planned++;
      return plan;
    },
    async decide(): Promise<Action> {
      brain.decided++;
      return { type: "done" } as Action;
    },
  };
  return brain;
}

const HOST = "shop.example";
let browser: Browser;
let site: Site;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-block-"));
  dirs.push(d);
  return d;
};
const at = (path: string) => new URL(path, site.url).href;
const host = () => new URL(site.url).host;
/** The same page on the local address it is served from. */
const local = (path: string) => `http://127.0.0.1:${new URL(site.url).port}/${path}`;
const WAIT = 300;

before(async () => {
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] });
  site = await serve();
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => site?.server.close(ok));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("isStartBlock (pure)", () => {
  const base: StartMarks = { status: 403, text: BLOCK, length: BLOCK.length, links: 0, fields: 0, controls: 0, chrome: 0 };
  const said = (t: string, more: Partial<StartMarks> = {}) => isStartBlock({ ...base, text: t, length: t.length, ...more });
  it("a 403 with a few words that say it blocks bots, and nothing of a site, is a block page", () => {
    assert.equal(isStartBlock(base), true);
    for (const t of ["Sorry, you have been blocked. Cloudflare Ray ID: 8a1b2c3d4e5f", "Access Denied. You don't have permission to access this server. Reference #18.2f3c.1732441234", "Request blocked.", "Automated requests aren't allowed."]) assert.equal(said(t), true, t);
    assert.equal(said("Access denied", { botService: true }), true, "a bot service's own header is a sign too");
  });
  it("TRAP: a 401 is never one: it asks for a sign-in (the dead start's 401 words say so)", () => {
    assert.equal(isStartBlock({ ...base, status: 401 }), false);
  });
  it("TRAP: a 200, a 404, a login of its own kind, fields, menus, many links, long words or sign-in words are not", () => {
    assert.equal(isStartBlock({ ...base, status: 200 }), false);
    assert.equal(isStartBlock({ ...base, status: 404 }), false);
    assert.equal(isStartBlock({ ...base, asksLogin: true }), false);
    assert.equal(isStartBlock({ ...base, fields: 1 }), false);
    assert.equal(isStartBlock({ ...base, chrome: 1 }), false);
    assert.equal(isStartBlock({ ...base, links: 3 }), false);
    assert.equal(isStartBlock({ ...base, controls: 3 }), false);
    assert.equal(isStartBlock({ ...base, length: 601 }), false);
    for (const t of ["Please sign in to continue.", "Log in first.", "Your account can't see this page.", "Members only.", "Wrong password.", "Forbidden. You need to be authenticated.", "Request blocked. Your session has expired.", "Blocked: use SSO to continue."]) assert.equal(said(t), false, t);
  });
  it("TRAP: sign-in words in other languages are not a block page", () => {
    for (const t of ["Zugriff blockiert. Bitte melden Sie sich an.", "Accès bloqué. Connectez-vous pour continuer.", "Acceso bloqueado. Iniciar sesión", "Accesso bloccato. Accedi al tuo profilo.", "Toegang geblokkeerd. Inloggen", "Доступ заблокирован. Войти", "アクセスがブロックされました。ログイン", "访问被阻止。登录"]) assert.equal(said(t), false, t);
  });
  it("TRAP: a link or a form that goes to a sign-in is not a block page, whatever its words", () => {
    for (const to of ["/login", "/signin?next=/", "/auth/start", "/sso", "/account", "/users/sign_in", "/oauth2/authorize?client_id=x"]) assert.equal(isStartBlock({ ...base, links: 1, targets: [to] }), false, to);
    assert.equal(isStartBlock({ ...base, links: 1, targets: ["/blog/how-we-block-bots"] }), true, "a link elsewhere is no way in");
  });
  it("TRAP: a page with a shadow root or a frame, or one a script is still drawing, is not a block page", () => {
    assert.equal(isStartBlock({ ...base, hidden: 1 }), false);
    assert.equal(isStartBlock({ ...base, drawing: true }), false);
  });
  it("TRAP: no sign of a bot check (a server's stock 403, the app's own refusal) is the site's own error, not a block page", () => {
    for (const t of ["403 Forbidden nginx", "Forbidden", "Access denied", "Only admins can see this.", "You don't have permission to view this page.", "403 Forbidden Apache/2.4.58 (Ubuntu) Server at shop.example Port 443"]) assert.equal(said(t), false, t);
  });
  it("a bot service's own headers count; the ones on every page it passes along don't", () => {
    for (const h of [{ "cf-mitigated": "challenge" }, { "x-datadome": "protected" }, { "x-sucuri-block": "BL1" }, { "x-amzn-waf-action": "block" }, { server: "AkamaiGHost" }] as Record<string, string>[]) assert.equal(botServiceAnswered(h), true, JSON.stringify(h));
    for (const h of [{ server: "cloudflare", "cf-ray": "8a1b-AMS" }, { server: "nginx" }, { server: "openresty" }, { "x-cache": "Error from cloudfront" }, {}] as Record<string, string>[]) assert.equal(botServiceAnswered(h), false, JSON.stringify(h));
  });
  it("TRAP: a goal about being kept out is told from one that isn't", () => {
    for (const g of ["check a viewer can't open the admin page", "make sure guests cannot see the billing page", "verify a signed-out visitor shouldn't be able to view /orders", "the report isn't visible to viewers", "check a visitor is redirected away from /admin", "check it redirects to the login page"]) assert.equal(goalAboutNoAccess(g), true, g);
    for (const g of ["search for a domain and check a price is shown", "check the home page loads", "open the pricing page and see the plans"]) assert.equal(goalAboutNoAccess(g), false, g);
  });
  it("the words: what the site did, that it isn't got past, what to do; never a sign-in or the notes", () => {
    const w = blockPageWords("shop.example", 403);
    assert.equal(w, "shop.example refused the test browser at its first page (it answered 403 Forbidden) and showed only a block page; Context Machines doesn't get past that. Try a site you own, its staging address, or ask the owner to let the tester through.");
    assert.ok(w.endsWith(blockPageNext()));
    assert.doesNotMatch(w, /sign[\s-]?in|log[\s-]?in|context\.md/i);
    assert.equal(notesNudge({ verdict: "blocked", steps: [{ verdict: "blocked", reason: w }] }, "contextmachines/context.md"), undefined, "no nudge to write a rule");
    assert.equal(notesNudge({ verdict: "blocked", steps: [{ verdict: "blocked", reason: `ACCESS_TOKEN_REQUIRED: ${blockPageWords("shop.example", 403, true)}` }] }, "contextmachines/context.md"), undefined);
  });
  it("the Next line says the block page's own next step, never 'turn the bot check off'; a real check keeps its own", () => {
    const step = { n: 1, title: "Search", intent: "Search", check: { kind: "text_visible", text: "$" }, verdict: "blocked", reason: blockPageWords("www.shop.example", 403), actions: [], ms: 0, at: 0 } as unknown as StepResult;
    const blocked = { url: "https://www.shop.example/", botWall: blockPageName(403), steps: [step] };
    const fix = blockedFix(blocked);
    assert.equal(fix, blockPageNext());
    assert.doesNotMatch(fix ?? "", /turn it off|captcha|shop\.example/i, "no second host, no check to turn off");
    const view = verdictOf({ ...blocked, goal: "search", verdict: "blocked" } as never);
    assert.equal(view.next, blockPageNext());
    assert.match(blockedFix({ ...blocked, botWall: "Cloudflare's bot check" }) ?? "", /bot check or captcha/);
  });
  it("learn's dead start says the same, never 'a sign-in', for a block page; a WWW-Authenticate still says sign in", () => {
    const start = new URL("https://shop.example/");
    assert.equal(deadStart(start, { status: 403, visited: 0, screens: [], saves: 0, blockPage: true }), blockPageWords("shop.example", 403));
    assert.match(deadStart(start, { status: 401, visited: 0, screens: [], saves: 0, asksSignIn: true, blockPage: true }) ?? "", /needs a sign-in/);
  });
});

describe("startBlock reads the page as it is now", () => {
  /** A page that answers the reader with these marks, at this address. */
  const stub = (url: string, m: Partial<StartMarks>) =>
    ({
      url: () => url,
      evaluate: async (fn: () => unknown) => fn.name !== "readStartMarks" ? undefined : ({ status: 0, text: BLOCK, length: BLOCK.length, links: 0, fields: 0, controls: 0, chrome: 0, targets: [], hidden: 0, drawing: false, ...m }),
      waitForLoadState: async () => {},
    }) as unknown as Page;
  const answer = (url: string, status = 403, headers: Record<string, string> = {}) => ({ url: () => url, status: () => status, headers: () => headers });
  it("TRAP: the first answer's 403 is used only while the page still shows its address", async () => {
    assert.equal(await startBlock(stub("https://shop.example/", {}), answer("https://shop.example/"), { watchMs: 10 }), 403);
    assert.equal(await startBlock(stub("https://shop.example/welcome", {}), answer("https://shop.example/"), { watchMs: 10 }), undefined, "a page a script swapped in isn't the old 403");
  });
  it("TRAP: never on a local or test host", async () => {
    for (const u of ["http://127.0.0.1:3000/", "http://localhost:5173/", "http://shop.test/", "http://app.localhost/"]) assert.equal(await startBlock(stub(u, { status: 403 }), answer(u)), undefined, u);
  });
  it("a page that never answers the reader is never one (each read is bounded)", async () => {
    const page = { url: () => "https://shop.example/", evaluate: () => new Promise(() => {}), waitForLoadState: async () => {} } as unknown as Page;
    const t = Date.now();
    assert.equal(await startBlock(page, null), undefined);
    assert.ok(Date.now() - t < 8_000);
  });
  it("TRAP: a page still drawing when read again is not one", async () => {
    let reads = 0;
    const page = {
      url: () => "https://shop.example/",
      evaluate: async (fn: () => unknown) => (fn.name === "readStartMarks" ? { status: 403, text: BLOCK, length: BLOCK.length, links: 0, fields: 0, controls: 0, chrome: 0, targets: [], hidden: 0, drawing: reads++ > 0 } : undefined),
      waitForLoadState: async () => {},
    } as unknown as Page;
    assert.equal(await startBlock(page, null, { watchMs: 10 }), undefined);
    assert.equal(reads, 2, "read twice: at once, then once it settled");
  });
});

describe("a run whose start page is a block page", () => {
  const PLAN: PlannedStep[] = [{ title: "Search", intent: "Search for the domain", check: { kind: "text_visible", text: "$" } }];

  it("403 with a short block text: BLOCKED (bot_wall) with the new words, no AI asked, not got past", async () => {
    const brain = scriptedBrain(PLAN);
    const before = site.hits["/block"] ?? 0;
    const { result } = await runTest({ goal: "search for the domain example-shop.com and check a price is shown", url: at("block"), dir: dir(), browser, brain, wallWaitMs: WAIT });
    assert.equal(brain.planned, 0, "no AI asked to plan a block page");
    assert.equal(brain.decided, 0);
    assert.equal(result.verdict, "blocked");
    assert.equal(result.steps.length, 1);
    const step = result.steps[0]!;
    assert.equal(step.verdict, "blocked");
    assert.equal(step.blockedGroup, "bot_wall");
    assert.equal(step.reason, blockPageWords(host(), 403));
    assert.equal(result.botWall, blockPageName(403));
    assert.doesNotMatch(JSON.stringify(result.steps), /sign[\s-]?in|context\.md/i);
    assert.equal(notesNudge(result, "contextmachines/context.md"), undefined);
    assert.ok((site.hits["/block"] ?? 0) - before <= 2, "opened once at the look (and no more than once again), never retried");
  });

  it("a visitor's run (the guided start's) says the same", async () => {
    const brain = scriptedBrain(PLAN);
    const { result } = await runTest({ goal: "search for a domain", url: at("block"), dir: dir(), browser, brain, visitor: true, wallWaitMs: WAIT });
    assert.equal(brain.planned, 0);
    assert.equal(result.verdict, "blocked");
    assert.equal(result.steps[0]!.reason, blockPageWords(host(), 403));
  });

  it("a firewall service's own answer (its header) with a bare 'Access denied': BLOCKED too", async () => {
    const brain = scriptedBrain(PLAN);
    const { result } = await runTest({ goal: "see the shop", url: at("waf"), dir: dir(), browser, brain, wallWaitMs: WAIT });
    assert.equal(brain.planned, 0);
    assert.equal(result.verdict, "blocked");
    assert.equal(result.steps[0]!.reason, blockPageWords(host(), 403));
  });

  for (const [path, why] of [
    ["signin", "a 403 with a sign-in form"],
    ["please-sign-in", "a 403 that says to sign in"],
    ["long", "a long real 403 page with its menus"],
    ["bearer", "a 401 that asks for a login of its own kind"],
    ["block401", "a 401 with a few words and no login asked for (it asks for a sign-in all the same)"],
    ["nginx", "a server's stock '403 Forbidden' (the site's own error, which may be the bug)"],
    ["admins", "the app's own short refusal ('Only admins can see this.')"],
    ["cf-own", "a plain 'Access denied' behind Cloudflare (cf-ray is on every page)"],
    ["shell", "an app whose 403 shell says a check is running, then draws itself"],
    ["shadow", "a 403 whose sign-in form is in a shadow root"],
    ["link-only", "a 403 whose only link goes to sign in"],
    ["de", "a German 403 that says to sign in"],
    ["", "a 200"],
  ] as const) {
    it(`TRAP: ${why} is unchanged: planned as before, never this block`, async () => {
      const brain = scriptedBrain(PLAN);
      const { result } = await runTest({ goal: "see the shop and check a price is shown", url: at(path), dir: dir(), browser, brain, wallWaitMs: WAIT });
      assert.equal(brain.planned, 1, "the AI planned as before");
      assert.notEqual(result.verdict, "passed", "the check ($) never shows");
      assert.ok(!result.steps.some((s) => /refused the test browser/.test(s.reason ?? "")), JSON.stringify(result.steps.map((s) => s.reason)));
      assert.equal(result.botWall, undefined);
    });
  }

  it("TRAP: on a local host the same block page is the app's own: planned as before", async () => {
    const brain = scriptedBrain(PLAN);
    const { result } = await runTest({ goal: "see the shop and check a price is shown", url: local("block"), dir: dir(), browser, brain, wallWaitMs: WAIT });
    assert.equal(brain.planned, 1);
    assert.ok(!result.steps.some((s) => /refused the test browser/.test(s.reason ?? "")));
    assert.equal(result.botWall, undefined);
  });

  it("TRAP: a signed-in run (a saved session) is never this block: a refusal is the app's answer to that account", async () => {
    const state = join(dir(), "state.json");
    writeFileSync(state, JSON.stringify({ cookies: [], origins: [] }));
    const brain = scriptedBrain(PLAN);
    const { result } = await runTest({ goal: "see the shop and check a price is shown", url: at("block"), dir: dir(), browser, brain, wallWaitMs: WAIT, storageState: state });
    assert.equal(brain.planned, 1);
    assert.ok(!result.steps.some((s) => /refused the test browser/.test(s.reason ?? "")));
    assert.equal(result.botWall, undefined);
  });

  it("TRAP: a goal about being kept out ('check a viewer can't open the admin page') is not BLOCKED", async () => {
    const brain = scriptedBrain([{ title: "See it", intent: "Look at the page", check: { kind: "text_visible", text: "Hardcore hacker" } }]);
    const { result } = await runTest({ goal: "check a viewer can't open the admin page", url: at("block"), dir: dir(), browser, brain, wallWaitMs: WAIT });
    assert.ok(brain.planned >= 1, "the AI planned as before");
    assert.ok(!result.steps.some((s) => /refused the test browser/.test(s.reason ?? "")));
    assert.equal(result.botWall, undefined);
  });

  it("TRAP: a goal about seeing the refusal ('check /admin says Forbidden') is not BLOCKED", async () => {
    const brain = scriptedBrain([{ title: "See it", intent: "Look at the page", check: { kind: "text_visible", text: "Forbidden" } }]);
    const { result } = await runTest({ goal: "check /admin says Forbidden", url: at("admin"), dir: dir(), browser, brain, wallWaitMs: WAIT });
    assert.ok(brain.planned >= 1, "the AI planned as before");
    assert.notEqual(result.verdict, "blocked");
    assert.ok(!result.steps.some((s) => /refused the test browser/.test(s.reason ?? "")));
  });
});

describe("the look that suggests tasks, on a block page", () => {
  it("BotWalled with the same words, a photo, and nothing more opened", async () => {
    const error = await lookAt(at("block"), { browser, wallWaitMs: WAIT }).then(() => undefined, (e: unknown) => e);
    assert.ok(error instanceof BotWalled, String(error));
    assert.equal(error.blockPage, 403);
    assert.equal(error.check, blockPageName(403));
    assert.equal(error.message, blockPageWords(host(), 403));
    assert.doesNotMatch(error.message, /sign[\s-]?in|log[\s-]?in/i);
    assert.ok(error.shot && error.shot.length > 500, "a photo of the page");
  });
  for (const path of ["signin", "long", "nginx", "shell", "shadow", "link-only", "de", ""]) {
    it(`TRAP: /${path} (a 403 with a sign-in form or a link to one, a shadow root's, a German one, a stock 403, an app still drawing, a long real 403 page, or a 200) is looked at as before`, async () => {
      const look = await lookAt(at(path), { browser, wallWaitMs: WAIT, pages: 0 });
      assert.ok(look.home, path);
    });
  }
  it("TRAP: a local host's block page is looked at as the app's own", async () => {
    const look = await lookAt(local("block"), { browser, wallWaitMs: WAIT, pages: 0 });
    assert.ok(look.home);
  });
});
