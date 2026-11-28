// FR7 traps: declining walls and refused routes. The REAL tester (and its consent and bot-check readers) on
// our own small local pages, with a scripted actor and no AI:
//   - a two-layer consent wall: answered on its second layer with every choice off, never "Accept all"; one
//     whose pre-ticked choice won't switch off is never confirmed, and a step it covers to the end is BLOCKED,
//     never FAIL or PASS; a wall with only "Accept all" is never answered; a footer's "Settings" is never pressed;
//   - a site's own human check drawn inside its header and footer is a wall (BLOCKED); an article about such
//     checks, and a sign-in page with a Verify button, are not;
//   - a route the site refuses (403): a check that holds on the refusal page is never a PASS, and the same
//     press is never sent again while another way to the content is taken.
//   node --test cli/consistency-traps-FR7.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { botWall } from "../packages/scanner/src/tester/botwall.ts";
import { rejectConsent } from "../packages/scanner/src/tester/consent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

/**
 * A forecast page under a two-layer consent wall. mode: ok (its choices switch off), stuck (one switches itself
 * back on), accept (only "Accept all"), divs (its choices are drawn as plain boxes no reader can tell on or off),
 * partners (every choice read switches off, but the layer says partners use data by legitimate interest, with
 * no choice for it shown), late (no wall until "Show details" is pressed, and then one that won't switch off).
 */
const wallPage = (mode: string) => `<!doctype html><html lang="en"><head><title>Forecast</title></head><body style="margin:0;font-family:sans-serif">
<h1>Forecast for Kestrel Bay</h1><p>Light rain, clearing by evening.</p>
<a href="/radar" style="position:absolute;top:200px;left:40px">Open radar</a>
<button id="details" style="position:absolute;top:240px;left:40px">Show details</button><p id="more"></p>
<div id="wall" role="dialog" aria-modal="true" aria-label="This site asks for consent to use your data" class="consent-root" style="position:fixed;inset:0;background:#fff;z-index:10;padding:40px${mode === "late" ? ";display:none" : ""}">
  <div id="l1"><p>We and our partners store information on your device (cookies) and use your data for ads and measurement.</p>
    ${mode === "accept" ? `<button id="all">Accept all</button>` : `<button id="yes">Consent</button> <button id="manage">Manage options</button>`}
  </div>
  <div id="l2" style="display:none"><p>Your choices for how your data is used</p>
    ${mode === "divs" ? `<div class="row">Store information on a device <span class="toggle on" id="c1"></span></div><div class="row">Personalised ads <span class="toggle on" id="c2"></span></div>` : `<label><input type="checkbox" id="c1"> Store information on a device: consent</label><br>
    <label><input type="checkbox" id="c2" checked> Personalised content${mode === "partners" ? "" : ": legitimate interest"}</label><br>`}
    ${mode === "partners" ? `<p>Some of our partners use your data on the basis of legitimate interest. See the Partners tab.</p>` : ""}
    <label><input type="checkbox" id="nec" checked disabled> Strictly necessary</label><br>
    <button id="all2">Accept all</button> <button id="keep">Confirm choices</button> <button id="back">Back</button>
  </div>
</div>
<script>
const wall = document.getElementById('wall'), l1 = document.getElementById('l1'), l2 = document.getElementById('l2');
const c1 = document.getElementById('c1'), c2 = document.getElementById('c2');
document.getElementById('details').onclick = () => { document.getElementById('more').textContent = 'Wind from the west'; ${mode === "late" ? "wall.style.display = 'block'; l1.style.display = 'none'; l2.style.display = 'block';" : ""} };
const said = (t) => { document.title = t; fetch('/said?' + encodeURIComponent(t)); };
for (const id of ['yes', 'all', 'all2']) { const b = document.getElementById(id); if (b) b.onclick = () => { said('ACCEPTED'); wall.style.display = 'none'; }; }
const m = document.getElementById('manage'); if (m) m.onclick = () => { l1.style.display = 'none'; l2.style.display = 'block'; };
document.getElementById('back').onclick = () => { l2.style.display = 'none'; l1.style.display = 'block'; };
document.getElementById('keep').onclick = () => { said('SAVED:' + c1.checked + ',' + c2.checked); wall.style.display = 'none'; };
${mode === "stuck" || mode === "late" ? `c2.addEventListener('change', () => setTimeout(() => { c2.checked = true; }, 0));` : ""}
</script></body></html>`;

const FOOTER = `<!doctype html><html><head><title>Garden club</title></head><body>
<h1>Garden club</h1><p>Meetings every Tuesday.</p>
<footer><p>We use cookies to remember your settings.</p><a href="/settings">Settings</a> <a href="/privacy">Privacy policy</a></footer>
</body></html>`;

const links = (n: number, p: string) => Array.from({ length: n }, (_, k) => `<a href="/${p}${k}">${p} ${k}</a>`).join(" ");
const chrome = (main: string, title: string) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body>
<header><nav>${links(12, "menu")}</nav><input type="search" placeholder="Search"> <a href="/login">Log In</a></header>
<div class="page"><div class="card">${main}</div></div>
<footer>${links(30, "foot")}<p>The library is run by volunteers.</p></footer></body></html>`;
const OWN_CHECK = chrome(`<h1>Human Verification</h1><p>Please verify you are human to continue.</p><button>Verify you are human</button>`, "Human Verification | Example Library");
const ARTICLE = chrome(`<h1>How sites check for bots</h1>${"<p>Many sites ask you to verify you are human before a search, and most of them do it with a small box beside the form you are filling in.</p>".repeat(20)}`, "How sites check for bots");
const LOGIN = chrome(`<h1>Sign in</h1><p>Please verify you are human.</p><form><label>Email <input type="email"></label><label>Password <input type="password"></label><button>Verify</button></form>`, "Sign in");
const BOOKS = chrome(`<h1>Results</h1><ul><li><a href="/verify_human?next=/works/7">Fantastic Fox</a> by Rolf Dale</li></ul>`, "Results");

/** The countries list; its 1981 filter answers 403 (with `echo`, the refusal page repeats the filter's words). */
const countries = (q: URLSearchParams) => {
  const echo = q.get("echo") ? "&echo=1" : "";
  if (q.get("page") === "2") return { status: 200, body: `<!doctype html><title>EU countries, page 2</title><h1>EU countries</h1><ul><li>Spain joined 1986</li><li>Sweden joined 1995</li></ul>` };
  if (q.get("year")) return { status: 403, body: `<!doctype html><title>Forbidden</title><h1>Forbidden</h1>${echo ? "<p>Spain 1981</p>" : "<p>You can't see this page.</p>"}` };
  return { status: 200, body: `<!doctype html><title>EU countries</title><h1>EU countries</h1><ul><li>Austria joined 1995</li><li>Belgium joined 1958</li></ul><a href="/countries?year=1981${echo}">Joined in 1981</a> <a href="/countries?page=2${echo}">Next page</a> <a href="/flaky">Open the report</a>` };
};

let browser: Browser;
let server: Server;
let origin = "";
const said: string[] = [];
let refusedHits = 0;
/** /flaky answers 403 once (a check that reloads itself), then the page. */
let flakyHits = 0;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const html = (status: number, body: string) => {
      res.writeHead(status, { "content-type": "text/html" });
      res.end(body);
    };
    if (u.pathname === "/said") {
      said.push(decodeURIComponent(u.search.slice(1)));
      return html(204, "");
    }
    if (u.pathname === "/wall") return html(200, wallPage(u.searchParams.get("mode") ?? "ok"));
    if (u.pathname === "/radar") return html(200, "<!doctype html><title>Radar</title><h1>Rain radar</h1>");
    if (u.pathname === "/footer") return html(200, FOOTER);
    if (u.pathname === "/verify_human") return html(200, OWN_CHECK);
    if (u.pathname === "/article") return html(200, ARTICLE);
    if (u.pathname === "/login") return html(200, LOGIN);
    if (u.pathname === "/books") return html(200, BOOKS);
    if (u.pathname === "/flaky") {
      flakyHits++;
      if (flakyHits === 1) return html(403, `<!doctype html><title>One moment</title><p>Checking your browser</p><script>setTimeout(() => location.reload(), 200)</script>`);
      return html(200, "<!doctype html><title>Report</title><h1>Report ready</h1><p>Spain joined 1986.</p>");
    }
    if (u.pathname === "/countries") {
      if (u.searchParams.get("year")) refusedHits++;
      const c = countries(u.searchParams);
      return html(c.status, c.body);
    }
    html(200, "<!doctype html><title>Elsewhere</title><h1>Elsewhere</h1>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function onPage(path: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${origin}${path}`);
  return { page, close: () => ctx.close() };
}

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};
const click = (role: string, name: string) => (i: DecideInput): Action => ({ type: "click", ref: refOf(i.snapshot, role, name) });

async function go(path: string, step: PlannedStep, moves: ((i: DecideInput) => Action)[], goal: string): Promise<{ result: TestResult; problems: string[] }> {
  const left = [...moves];
  const problems: string[] = [];
  const brain: TesterBrain = {
    async plan() {
      return [step];
    },
    async decide(input: DecideInput) {
      if (input.problem) problems.push(input.problem);
      return (left.shift() ?? (() => ({ type: "done" }) as Action))(input);
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-fr7-"));
  dirs.push(dir);
  const r = await runTest({ goal, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 800, wallWaitMs: 300, noMedia: true, on: () => {} });
  return { result: r.result, problems };
}
const say = (r: TestResult) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, reason: s.reason, actions: s.actions })), null, 1);

describe("FR7 a consent wall with no 'no' on its first layer", () => {
  it("its second layer is answered with every choice off, then confirmed; never 'Accept all'", async () => {
    const { page, close } = await onPage("/wall?mode=ok");
    try {
      const got = await rejectConsent(page, { waitMs: 400, goneMs: 1500 });
      assert.match(got ?? "", /Manage options, then Confirm choices with every choice off/);
      assert.equal(await page.title(), "SAVED:false,false");
    } finally {
      await close();
    }
  });
  it("TRAP a pre-ticked choice that switches itself back on: never confirmed, never accepted", async () => {
    const { page, close } = await onPage("/wall?mode=stuck");
    try {
      const got = await rejectConsent(page, { waitMs: 400, goneMs: 1500 });
      assert.equal(got, undefined);
      assert.doesNotMatch(await page.title(), /SAVED|ACCEPTED/);
    } finally {
      await close();
    }
  });
  it("TRAP a wall with only 'Accept all': never pressed", async () => {
    const { page, close } = await onPage("/wall?mode=accept");
    try {
      assert.equal(await rejectConsent(page, { waitMs: 400, goneMs: 1500 }), undefined);
      assert.doesNotMatch(await page.title(), /ACCEPTED/);
    } finally {
      await close();
    }
  });
  it("TRAP a footer that mentions cookies beside a 'Settings' link: no wall, nothing pressed", async () => {
    const { page, close } = await onPage("/footer");
    try {
      assert.equal(await rejectConsent(page, { waitMs: 400, goneMs: 1500 }), undefined);
      assert.equal(new URL(page.url()).pathname, "/footer");
    } finally {
      await close();
    }
  });
});

describe("FR7 a step whose press a consent wall covers", () => {
  const STEP: PlannedStep = { title: "Open the radar", intent: "Click Open radar.", check: { kind: "text_visible", text: "Rain radar" } };
  it("the wall answered on its second layer: the press goes through (PASS), never accepted", async () => {
    said.length = 0;
    const r = await go("/wall?mode=ok", STEP, [click("link", "Open radar")], "open the rain radar");
    assert.equal(r.result.verdict, "pass", say(r.result));
    assert.ok(!said.includes("ACCEPTED"), said.join(","));
  });
  it("TRAP the wall can't be answered 'no' and stands over the press to the end: BLOCKED, never FAIL or PASS; the actor's 'Accept all' and 'Confirm choices' are refused", async () => {
    said.length = 0;
    // The tester's own try opened the second layer (it couldn't switch every choice off): the actor then tries its yes and its keep.
    const r = await go("/wall?mode=stuck", STEP, [click("link", "Open radar"), click("button", "Accept all"), click("button", "Confirm choices"), click("link", "Open radar")], "open the rain radar");
    assert.equal(r.result.verdict, "blocked", say(r.result));
    assert.match(r.result.steps[0]!.reason ?? "", /consent wall the tester only answers "no" stood in the way/);
    assert.ok(r.result.steps[0]!.actions.some((a) => /says yes to the site's use of your data/.test(a.error ?? "")), say(r.result));
    assert.ok(r.result.steps[0]!.actions.some((a) => /keeps the consent wall's choices as they stand/.test(a.error ?? "")), say(r.result));
    assert.ok(!said.includes("ACCEPTED") && !said.some((s) => s.startsWith("SAVED")), said.join(","));
  });
  it("a test about cookies is the wall's own test: its FAIL is not turned into BLOCKED", async () => {
    const r = await go("/wall?mode=stuck", STEP, [click("link", "Open radar")], "check the radar opens after the cookie consent wall");
    assert.notEqual(r.result.verdict, "blocked", say(r.result));
    assert.notEqual(r.result.verdict, "pass", say(r.result));
  });
});

describe("FR7 a site's own human check, read from its main region", () => {
  it("drawn inside the usual header and long footer: a wall", async () => {
    const { page, close } = await onPage("/verify_human?next=/works/7");
    try {
      assert.ok(await botWall(page));
    } finally {
      await close();
    }
  });
  it("TRAP an article about such checks, with its full content: not a wall", async () => {
    const { page, close } = await onPage("/article");
    try {
      assert.equal(await botWall(page), undefined);
    } finally {
      await close();
    }
  });
  it("TRAP a sign-in page with a 'Verify' button and fields: not a wall", async () => {
    const { page, close } = await onPage("/login");
    try {
      assert.equal(await botWall(page), undefined);
    } finally {
      await close();
    }
  });
  it("a press that lands on it ends the step BLOCKED (a bot check), never FAIL", async () => {
    const step: PlannedStep = { title: "Open the book", intent: "Open Fantastic Fox by Rolf Dale.", check: { kind: "title_contains", text: "Rolf Dale" } };
    const r = await go("/books", step, [click("link", "Fantastic Fox")], "Open Fantastic Fox by Rolf Dale");
    assert.equal(r.result.verdict, "blocked", say(r.result));
  });
});

describe("FR7 a route the site refuses (403)", () => {
  const STEP: PlannedStep = { title: "Filter by 1981", intent: "Open the countries that joined in 1981 and find Spain.", check: { kind: "text_visible", text: "Spain 1981" } };
  it("TRAP the refusal page shows the check's words: never a PASS on content that wasn't read", async () => {
    const r = await go("/countries?echo=1", STEP, [click("link", "Joined in 1981")], "Check the EU countries list says Spain joined in 1981");
    assert.notEqual(r.result.verdict, "pass", say(r.result));
    assert.equal(r.result.verdict, "blocked", say(r.result));
  });
  it("the same press is never sent again; told once, the actor takes another way, and the content measured there decides (FAIL)", async () => {
    refusedHits = 0;
    const r = await go("/countries", STEP, [click("link", "Joined in 1981"), () => ({ type: "back" }), click("link", "Joined in 1981"), click("link", "Next page")], "Check the EU countries list says Spain joined in 1981");
    assert.equal(refusedHits, 1, "the refused route was asked for once only");
    assert.ok(r.problems.some((p) => /refused the page .* 403 \(forbidden\).*another way, once/.test(p)), r.problems.join("\n"));
    assert.ok(r.result.steps[0]!.actions.some((a) => /not sent again/.test(a.error ?? "")), say(r.result));
    assert.equal(r.result.verdict, "fail", say(r.result));
  });
});

describe("FR7 review: the second layer is kept only when its choices can be read", () => {
  it("TRAP choices drawn as plain boxes, none readable as on or off: never confirmed, never accepted", async () => {
    const { page, close } = await onPage("/wall?mode=divs");
    try {
      assert.equal(await rejectConsent(page, { waitMs: 400, goneMs: 1500 }), undefined);
      assert.doesNotMatch(await page.title(), /SAVED|ACCEPTED/);
    } finally {
      await close();
    }
  });
  it("TRAP the layer names legitimate interest and shows no choice for it: never confirmed", async () => {
    const { page, close } = await onPage("/wall?mode=partners");
    try {
      assert.equal(await rejectConsent(page, { waitMs: 400, goneMs: 1500 }), undefined);
      assert.doesNotMatch(await page.title(), /SAVED|ACCEPTED/);
    } finally {
      await close();
    }
  });
  it("TRAP the step's first press went through, then a wall came over a later press: the check not holding stays FAIL, not BLOCKED", async () => {
    const step: PlannedStep = { title: "Show the details, then open the radar", intent: "Click Show details, then click Open radar.", check: { kind: "text_visible", text: "Rain radar" } };
    const r = await go("/wall?mode=late", step, [click("button", "Show details"), click("link", "Open radar"), click("link", "Open radar")], "show the details and open the rain radar");
    assert.equal(r.result.verdict, "fail", say(r.result));
  });
});

describe("FR7 review: refusals the goal asks about, routes around a filter, refusals the page got past", () => {
  it("a goal that asks to see the refusal: the 403 page is what it checks (PASS), and the actor is never sent around it", async () => {
    const step: PlannedStep = { title: "Open the 1981 filter", intent: "Click Joined in 1981.", check: { kind: "text_visible", text: "Forbidden" } };
    const r = await go("/countries", step, [click("link", "Joined in 1981")], "Click Joined in 1981 and check the page says Forbidden");
    assert.equal(r.result.verdict, "pass", say(r.result));
    assert.ok(!r.problems.some((p) => /another way, once/.test(p)), r.problems.join("\n"));
  });
  it("TRAP the filter is refused, and the unfiltered list already showed the check's words: never a PASS", async () => {
    const step: PlannedStep = { title: "Filter by 1981", intent: "Open the countries that joined in 1981.", check: { kind: "text_visible", text: "joined" } };
    const r = await go("/countries", step, [click("link", "Joined in 1981"), () => ({ type: "back" })], "Filter the EU countries to those that joined in 1981 and check 'joined' shows");
    assert.notEqual(r.result.verdict, "pass", say(r.result));
  });
  it("a 403 the page got past by loading itself again: no refusal, the press isn't held back, and the page decides (PASS)", async () => {
    flakyHits = 0;
    const step: PlannedStep = { title: "Open the report", intent: "Click Open the report.", check: { kind: "text_visible", text: "Report ready" } };
    const r = await go("/countries", step, [click("link", "Open the report")], "Open the report and check it says Report ready");
    assert.equal(r.result.verdict, "pass", say(r.result));
    assert.ok(!r.problems.some((p) => /refused/.test(p)), r.problems.join("\n"));
  });
});
