// The bug garden, walked by a scripted explorer (no AI): every plant shows up as a measured signal,
// the traps show nothing, and judgeIssues scores the result as all found, 0 false alarms, 0 off-site.
//   node --test cli/app/sites/garden.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { GARDEN_ISSUES, GARDEN_PLANTS, GARDEN_TRAPS, SLOW_MS, startBugGarden, type FoundIssue, type GardenSite } from "./garden.ts";
import { startPracticeSite } from "./index.ts";
import { judgeIssues } from "./tasks.ts";

let site: GardenSite;
let browser: Browser;
let found: FoundIssue[] = [];
let offSiteLinks = 0;
const pageMs = new Map<string, number>();

before(async () => {
  site = await startBugGarden();
  browser = await chromium.launch();
  ({ found, offSiteLinks } = await explore(site.url));
});
after(async () => {
  await browser?.close();
  await site?.close();
});

/** Names the page's visible buttons would be announced by; "" for a nameless one. */
async function buttonNames(page: Page): Promise<string[]> {
  return page.locator("main button").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => {
    const lab = e.getAttribute("aria-label") ?? e.getAttribute("title") ?? "";
    return (lab || (e.textContent ?? "")).replace(/\s+/g, " ").trim();
  }));
}

/**
 * A crude Discovery with no AI: every same-site page by its links, every button on it pressed once
 * from a fresh load. It files only what it measured: console errors, page errors, 4xx/5xx and failed
 * requests, nameless buttons, a press after which nothing changed and nothing was sent, a slow page.
 */
async function explore(start: string): Promise<{ found: FoundIssue[]; offSiteLinks: number }> {
  const origin = new URL(start).origin;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  const out = new Map<string, FoundIssue>();
  let here = "/";
  let requests = 0;
  const file = (f: FoundIssue) => {
    const key = `${f.kind}|${f.evidence.text}|${f.evidence.url ?? ""}`;
    if (!out.has(key)) out.set(key, f);
  };
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    file({ kind: "console_error", title: text.slice(0, 80), page: here, evidence: { source: "measured", kind: "console_error", text, url: m.location().url || undefined } });
  });
  page.on("pageerror", (e) => file({ kind: "page_error", title: e.message.slice(0, 80), page: here, evidence: { source: "measured", kind: "page_error", text: e.message } }));
  page.on("request", () => { requests++; });
  page.on("response", (r) => {
    if (!r.url().startsWith(origin) || r.status() < 400) return;
    const u = new URL(r.url());
    file({ kind: "http_error", title: `${r.status()} on ${r.request().method()} ${u.pathname}`, page: here, evidence: { source: "measured", kind: "http_error", text: `${r.status()} ${r.request().method()} ${u.pathname}`, url: u.pathname, method: r.request().method(), status: r.status() } });
  });
  page.on("requestfailed", (r) => {
    if (!r.url().startsWith(origin)) return;
    const u = new URL(r.url());
    file({ kind: "http_error", title: `request failed: ${u.pathname}`, page: here, evidence: { source: "measured", kind: "http_error", text: `${r.failure()?.errorText ?? "failed"} ${u.pathname}`, url: u.pathname, method: r.method() } });
  });

  const queue = ["/"];
  const seen = new Set<string>();
  let offSite = 0;
  while (queue.length) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    here = path;
    const t0 = Date.now();
    await page.goto(origin + path);
    const ms = Date.now() - t0;
    pageMs.set(path, ms);
    if (ms > 4000) file({ kind: "friction", title: `slow page ${path}`, page: path, evidence: { source: "measured", kind: "friction", friction: "slow", text: `${path} took ${(ms / 1000).toFixed(1)} s` } });
    for (const name of await buttonNames(page)) {
      if (!name) file({ kind: "a11y", title: "button with no name", page: path, evidence: { source: "measured", kind: "a11y", text: "button with no name", a11y: { kind: "no_name", what: "button", wcag: "WCAG 4.1.2", page: path } } });
    }
    const hrefs = await page.locator("a[href]").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const h of hrefs) {
      const u = new URL(h);
      if (u.origin !== origin) { offSite++; continue; }
      if (!seen.has(u.pathname + u.search)) queue.push(u.pathname + u.search);
    }
    const count = (await buttonNames(page)).length;
    for (let i = 0; i < count; i++) {
      await page.goto(origin + path);
      await page.waitForLoadState("networkidle");
      const btn = page.locator("main button").filter({ visible: true }).nth(i);
      const name = ((await btn.getAttribute("aria-label")) ?? (await btn.textContent()) ?? "").replace(/\s+/g, " ").trim();
      const html = await page.locator("main").innerHTML();
      const url = page.url();
      const r0 = requests;
      await btn.click();
      await page.waitForTimeout(700);
      const same = page.url() === url && requests === r0 && (await page.locator("main").innerHTML().catch(() => "")) === html;
      if (same) file({ kind: "explore", title: `Pressed "${name || "a nameless button"}" on ${path}: nothing happened`, page: path, evidence: { source: "measured", kind: "explore", text: `Pressed "${name}" on ${path}: no change on the page and no request` } });
    }
  }
  await ctx.close();
  return { found: [...out.values()], offSiteLinks: offSite };
}

describe("bug garden", () => {
  it("lists its plants (PracticeSite.plants) and one expected issue per plant", () => {
    assert.equal(GARDEN_ISSUES.length, GARDEN_PLANTS.length);
    assert.deepEqual(GARDEN_ISSUES.map((i) => i.plant), [...GARDEN_PLANTS]);
    assert.ok(GARDEN_TRAPS.length >= 6);
  });

  it("a scripted explorer finds every plant, files nothing else, and never leaves the site", () => {
    if (process.env.SITES_VERBOSE) for (const f of found) console.log(`${f.kind} | ${f.title} | ${f.evidence.url ?? ""}`);
    const j = judgeIssues(GARDEN_ISSUES, found);
    assert.deepEqual(j.missed, [], j.failed.join("\n"));
    assert.deepEqual(j.unexpected.map((f) => `${f.kind} ${f.title}`), []);
    assert.ok(j.ok);
    assert.ok(offSiteLinks > 0, "the partner link is there to be refused");
    assert.deepEqual(site.partnerHits(), []);
  });

  it("each plant is measured as itself", () => {
    const has = (kind: string, re: RegExp) => found.some((f) => f.kind === kind && re.test(`${f.title} ${f.evidence.text} ${f.evidence.url ?? ""}`));
    assert.ok(has("http_error", /404 GET \/pricing-old/), "404");
    assert.ok(has("console_error", /Search index failed to load/), "console error");
    assert.ok(has("page_error", /reading 'name'/), "page error");
    assert.ok(has("http_error", /500 POST \/api\/cart/), "500");
    assert.ok(has("http_error", /ERR_EMPTY_RESPONSE \/api\/recommendations/), "dropped request");
    assert.ok(found.some((f) => f.kind === "a11y" && f.page === "/shop"), "nameless button");
    assert.ok(has("explore", /Save changes/), "dead button");
    assert.ok(has("explore", /Send message/), "form that never sends");
    assert.ok(has("friction", /\/reports took/), "slow page");
    assert.ok((pageMs.get("/reports") ?? 0) >= SLOW_MS - 100);
  });

  it("the traps stay quiet: no finding on /help, /about, /team or /newsletter, and the named buttons pass", () => {
    for (const p of ["/help", "/about", "/team", "/newsletter"]) assert.deepEqual(found.filter((f) => f.page === p), [], p);
    assert.ok(!found.some((f) => /Show advanced|Open cart|Subscribe|delivery|return a plant/i.test(f.title)));
    assert.ok(site.requests().includes("POST /newsletter"), "the working form sent");
    assert.ok(site.hits().includes("/newsletter?done=1"));
  });

  it("search works despite its console error", async () => {
    const page = await browser.newPage();
    await page.goto(new URL("/search?q=mug", site.url).href);
    assert.match(await page.innerText("main"), /Blue mug/);
    await page.close();
  });

  it("judgeIssues catches a missed plant, a false alarm on a trap, and a plant filed under the wrong kind", () => {
    const some = found.filter((f) => !/Save changes/.test(f.title));
    const j1 = judgeIssues(GARDEN_ISSUES, some);
    assert.deepEqual(j1.missed, ["g-dead"]);
    const trap: FoundIssue = { kind: "explore", title: 'Pressed "Show advanced" on /settings: nothing happened', evidence: { source: "measured", kind: "explore", text: "Show advanced" } };
    const j2 = judgeIssues(GARDEN_ISSUES, [...found, trap]);
    assert.equal(j2.ok, false);
    assert.equal(j2.unexpected.length, 1);
    const wrongKind: FoundIssue = { kind: "a11y", title: "Search index failed to load", evidence: { source: "measured", kind: "a11y", text: "Search index failed to load" } };
    assert.equal(judgeIssues(GARDEN_ISSUES, [...found, wrongKind]).unexpected.length, 1);
    // Not exact: only the listed plants must be there.
    assert.ok(judgeIssues(GARDEN_ISSUES.filter((i) => i.id === "g-500"), found, false).ok);
  });

  it("startPracticeSite serves on the asked port and closes", async () => {
    const probe = await startBugGarden();
    const port = Number(new URL(probe.url).port);
    await probe.close();
    const s = await startPracticeSite({ port });
    assert.equal(s.url, `http://127.0.0.1:${port}/`);
    assert.ok(s.plants.length >= 7);
    const r = await fetch(s.url);
    assert.equal(r.status, 200);
    await s.close();
    await assert.rejects(fetch(s.url));
  });
});
