// BW1: a find gets a "Found:" line proven on the page it ended on, and the site's own background requests never move
// a look-only verdict. The real tester runs each goal on a local site with a scripted AI (no AI, no network).
//  - A give/show/find-me goal: code reads the end page's own title, address and owner (structured data, the author
//    tag, the byline by the heading). A named owner the page doesn't give is NOT SURE, naming whose it is; "latest"
//    passes only when the list it was opened from was sorted newest first with it on top, or its dates prove it.
//  - A refused request lowers a look-only goal only when the run's own press sent it then: not one the page sent as it
//    loaded, a beacon, or one the new view a pressed link opened sent (a plain note instead). Goals that save, send,
//    buy or claim keep the rule that any refused write is NOT SURE.
// Each trap has a GOOD twin, so neither rule can pass the suite by always saying NOT SURE.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-BW1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { foundOf, itemAskOf, latestOf, sortParam, type ListRead } from "../packages/scanner/src/tester/found.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { backgroundRefusal, refusedOwnWrite, refusedWrite, type WriteRequest } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { lookOnly, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";
import { colors } from "./term.ts";
import { passLine } from "./result-view.ts";
import { foundSection } from "./test-report.ts";
import { shapeTest } from "./mcp-tools.ts";

const page = (title: string, body: string, script = "") => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><header><nav><a href="/">Home</a></nav></header><main>${body}</main>${script ? `<script>${script}</script>` : ""}</body></html>`;
/** A video's own page: its heading, then a byline (or none), with an optional sidebar and structured data. */
const video = (title: string, o: { byline?: string; ld?: { name: string; author: string }; aside?: string } = {}) =>
  page(title, `<article><h1>${title}</h1>${o.byline ? `<div class="byline">${o.byline}</div>` : ""}<p>Watch it now.</p></article>${o.aside ? `<aside><h2>Up next</h2>${o.aside}</aside>` : ""}${o.ld ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "VideoObject", name: o.ld.name, author: { "@type": "Person", name: o.ld.author } })}</script>` : ""}`);
/** A list of videos: each [address, name, its card's date words]. */
const list = (items: [string, string, string][], o: { sort?: boolean; pinned?: boolean } = {}) =>
  `<div role="tablist"><button role="tab" aria-selected="true">Videos</button><button role="tab" aria-selected="false">Shorts</button></div>${o.sort ? '<div><button aria-pressed="true">Latest</button><button aria-pressed="false">Popular</button></div>' : ""}<ul>${items.map(([href, name, when], k) => `<li><a href="${href}">${name}</a> <span>${k === 0 && o.pinned ? "Pinned · " : ""}${when}</span></li>`).join("")}</ul>`;

const ARTIST = "Jane Example";
const SONG = `${ARTIST} - Sports Car (Official Music Video)`;
const FAN = "Fan Uploads 99";

/**
 * A single-page app's video list (sorted Latest): a link press shows the video in place with no page load, then that
 * view sends a request the server refuses; the page also posts feedback as it loads, refused too.
 */
const SPA = page(
  "Videos",
  `<div id="view">${list([["/watch?v=1", "Sports Car", "2 days ago"], ["/watch?v=2", "Old Song", "3 weeks ago"]], { sort: true })}</div>`,
  `fetch('/api/feedback',{method:'POST',body:JSON.stringify({c:1})});
  const show=()=>{document.getElementById('view').innerHTML='<article><h1>${SONG}</h1><div class="byline">${ARTIST}</div></article>';setTimeout(()=>fetch('/api/next-up',{method:'POST',body:JSON.stringify({v:1})}),150);};
  for (const a of document.querySelectorAll('#view a')) a.onclick=(e)=>{e.preventDefault();history.pushState({},'',a.getAttribute('href'));show();};`,
);

const PAGES: Record<string, string> = {
  "/videos": SPA,
  "/ld/videos": page("Videos", list([["/ld/v/1", "Sports Car", "2 days ago"], ["/ld/v/2", "Old Song", "3 weeks ago"]], { sort: true })),
  "/ld/v/1": video(SONG, { ld: { name: SONG, author: ARTIST } }),
  "/fan/videos": page("Videos", list([["/fan/v/1", "Sports Car", "2 days ago"], ["/fan/v/2", "Old Song", "3 weeks ago"]], { sort: true })),
  "/fan/v/1": video(`${ARTIST} Sports Car (Official Music Video)`, { byline: FAN }),
  "/unsorted/videos": page("Videos", list([["/unsorted/v/1", "Sports Car", "2 days ago"], ["/unsorted/v/2", "New Song", "1 day ago"]])),
  "/unsorted/v/1": video(SONG, { byline: ARTIST }),
  "/unsorted/v/2": video(`${ARTIST} - New Song`, { byline: ARTIST }),
  "/side/videos": page("Videos", list([["/side/v/1", "Sports Car", "2 days ago"], ["/side/v/2", "Old Song", "3 weeks ago"]], { sort: true })),
  "/side/v/1": video("Sports Car (Official Music Video)", { aside: `<a href="/x">${ARTIST} - Old Song</a><p>${ARTIST}</p>` }),
  "/pinned/videos": page("Videos", list([["/pinned/v/1", "Sports Car", "1 year ago"], ["/pinned/v/2", "New Song", "2 days ago"]], { sort: true, pinned: true })),
  "/pinned/v/1": video(SONG, { byline: ARTIST }),
  "/shop": page("Shop", `<h1>Bags</h1><ul><li><a href="/shop/duffel">Weekender Duffel Bag</a></li><li><a href="/shop/tote">Canvas Tote</a></li></ul>`),
  "/shop/duffel": page("Weekender Duffel Bag", `<h1>Weekender Duffel Bag</h1><p>£45</p><button>Add to basket</button>`),
  // A link press that sends a beacon (refused) before the next page loads.
  "/beacon": page("Home", `<h1>Acme</h1><a id="t" href="/team">Our team</a>`, `document.getElementById('t').addEventListener('click',()=>navigator.sendBeacon('/api/click-trail',JSON.stringify({el:'team'})));`),
  "/team": page("Our team", `<h1>Our team</h1><p>Chris Example, Director</p>`),
  // A button that changes the address, then posts a claim the server refuses.
  "/desks": page("Desks", `<h1>Desks</h1><button id="b">Show desk 4</button><p id="s"></p>`, `document.getElementById('b').onclick=()=>{history.pushState({},'','/desks/4');document.getElementById('s').textContent='Desk 4 claimed';fetch('/api/claim',{method:'POST',body:JSON.stringify({desk:4})});};`),
  "/claim": page("Desks", `<h1>Desks</h1><button id="b">Claim desk 4</button><p id="s"></p>`, `document.getElementById('b').onclick=()=>{fetch('/api/claim',{method:'POST',body:JSON.stringify({desk:4})});document.getElementById('s').textContent='Desk 4 claimed';};`),
  // A save to the address the page read from as it loaded (a GraphQL endpoint): the save is refused.
  "/gql": page("Notes", `<h1>Notes</h1><input id="n" aria-label="Note" value="hello"><button id="b">Save</button><p id="s"></p>`, `fetch('/graphql',{method:'POST',body:JSON.stringify({operationName:'Viewer',query:'query Viewer{me{id}}'})});document.getElementById('b').onclick=()=>{fetch('/graphql',{method:'POST',body:JSON.stringify({operationName:'SaveNote',query:'mutation SaveNote{save{id}}',variables:{t:document.getElementById('n').value}})});document.getElementById('s').textContent='Saved';};`),
  // A search whose own form request is refused: the screen shows the failure, or (a cached list) the results anyway.
  "/search": page("Kettles", `<h1>Kettles</h1><button id="b">Search kettles</button><p id="s"></p>`, `document.getElementById('b').onclick=()=>{fetch('/api/search',{method:'POST',body:'q=red'}).then(r=>{document.getElementById('s').textContent=r.ok?'Red kettle 1.7L':'Something went wrong';});};`),
  "/search-cached": page("Kettles", `<h1>Kettles</h1><button id="b">Search kettles</button><p id="s"></p>`, `document.getElementById('b').onclick=()=>{fetch('/api/search',{method:'POST',body:'q=red'});document.getElementById('s').textContent='Red kettle 1.7L';};`),
};
/** What each POST answers: refused ones by their status. */
const REFUSED: Record<string, number> = { "/api/feedback": 400, "/api/next-up": 400, "/api/click-trail": 400, "/api/claim": 409, "/api/search": 500 };

let site: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
before(async () => {
  site = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method === "POST") {
        const status = REFUSED[path] ?? (path === "/graphql" && body.includes("SaveNote") ? 500 : 200);
        return void res.writeHead(status, { "content-type": "application/json" }).end(status >= 400 ? '{"error":"refused"}' : '{"data":{}}');
      }
      const html = PAGES[path === "/watch" ? "/videos" : path === "/desks/4" ? "/desks" : path];
      if (html) res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
      else res.writeHead(404).end();
    });
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  site?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A scripted AI: step n presses the link or button named presses[n-1] once, then says done. */
function brain(plan: PlannedStep[], presses: string[]): TesterBrain {
  const pressed = new Set<number>();
  return {
    async plan() {
      return plan;
    },
    async decide(i: DecideInput): Promise<Action> {
      const name = presses[i.n - 1];
      if (!name || pressed.has(i.n)) return { type: "done" };
      pressed.add(i.n);
      const m = new RegExp(`\\[(e\\d+)\\] (?:link|button) "${name}"`).exec(i.snapshot);
      return { type: "click", ref: m ? m[1]! : "e9999" };
    },
  };
}
const step = (title: string, check: Check): PlannedStep => ({ title, intent: title, check });
const card = (goal: string, effect: GoalCard["effect"]): GoalCard => ({ version: 1, goal, host: "127.0.0.1", actions: [], effect, outcomes: [], tokens: [] });

async function run(goal: string, start: string, press: string, check: Check, o: { card?: GoalCard; noReloadCheck?: true } = {}): Promise<TestResult> {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-bw1-"));
  dirs.push(dir);
  const { result } = await runTest({ url: `${base}${start}`, dir, browser, checkWaitMs: 1500, goal, brain: brain([step(`Press ${press}`, check)], [press]), noMedia: true, measuredOnly: true, ...(o.card ? { goalCard: o.card } : {}), ...(o.noReloadCheck ? { noReloadCheck: true } : {}) });
  return result;
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, found: r.found?.text, notes: r.pageNotes, steps: r.steps.map((s) => [s.verdict, s.reason]) });
const shows = (text: string): Check => ({ kind: "text_visible", text });

const LATEST = "give me jane example last music video";

describe("BW1 a find's Found line is proven on the page it ended on", { concurrency: 2 }, () => {
  it("GOOD the artist's own video, first under a Latest sort, owner in its structured data: PASS with the Found line", async () => {
    const r = await run(LATEST, "/ld/videos", "Sports Car", shows("Sports Car"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.found?.text, `Found: "${SONG}" by ${ARTIST}: ${base}/ld/v/1. Latest: first under "Videos", sorted "Latest".`, why(r));
    assert.equal(r.found?.ownerFrom, "structured data");
  });
  it("TRAP a fan upload with the artist in its title but another owner: NOT SURE naming whose it is", async () => {
    const r = await run(LATEST, "/fan/videos", "Sports Car", shows(ARTIST));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.equal(r.found, undefined);
    assert.match(r.steps.at(-1)?.reason ?? "", new RegExp(`by ${FAN}, not by jane example`), why(r));
  });
  it("TRAP the first one shown on a list with no newest-first sort, its dates not newest: NOT SURE, not proven latest", async () => {
    const r = await run(LATEST, "/unsorted/videos", "Sports Car", shows("Sports Car"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /can't show it's the latest: it was the first one shown under "Videos"/, why(r));
  });
  it("GOOD the newest by its list's dates, though not first and with no sort: PASS, latest by date", async () => {
    const r = await run(LATEST, "/unsorted/videos", "New Song", shows("New Song"));
    assert.equal(r.verdict, "pass", why(r));
    assert.match(r.found?.text ?? "", /Latest: the newest date of the 2 on the list it was opened from\.$/, why(r));
  });
  it("TRAP a pinned older video first under a Latest sort: NOT SURE, not proven latest", async () => {
    const r = await run(LATEST, "/pinned/videos", "Sports Car", shows("Sports Car"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /can't show it's the latest/, why(r));
  });
  it("TRAP the artist's name only in the sidebar, the video's page giving no owner: never PASS", async () => {
    const r = await run(LATEST, "/side/videos", "Sports Car", shows(ARTIST));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /doesn't say who it's by, so it can't show it's by jane example/, why(r));
  });
  it("UNCHANGED the duffel-bag request is still a find with the same verdict: PASS, now with a Found line", async () => {
    const r = await run("I am wanting to buy a duffel bag. Are you able to find me one?", "/shop", "Weekender Duffel Bag", shows("Duffel"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.found?.text, `Found: "Weekender Duffel Bag": ${base}/shop/duffel.`, why(r));
  });
});

describe("BW1 the site's own background requests never move a look-only verdict", { concurrency: 2 }, () => {
  it("GOOD a link opens a video view in place; the page's load-time feedback and the new view's request are refused: PASS, a note", async () => {
    const r = await run(LATEST, "/videos", "Sports Car", shows("Sports Car"));
    assert.equal(r.verdict, "pass", why(r));
    assert.match(r.found?.text ?? "", new RegExp(`^Found: "${SONG.replace(/[()]/g, "\\$&")}" by ${ARTIST}: ${base}/watch\\?v=1\\. Latest: first under "Videos", sorted "Latest"\\.$`), why(r));
    assert.match((r.pageNotes ?? []).join(" "), /the page's own request POST \/api\/(?:feedback|next-up) was refused \(status 400\).*the goal only looks, so this doesn't change the verdict/, why(r));
  });
  it("GOOD a link press that sends a refused beacon before the next page loads: PASS", async () => {
    const r = await run("show me the our team page", "/beacon", "Our team", shows("Chris Example"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.found?.title, "Our team", why(r));
  });
  it("TRAP a look goal whose button changes the address and then sends a refused claim: NOT SURE", async () => {
    const r = await run("show me desk 4", "/desks", "Show desk 4", shows("Desk 4"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /the site refused a change this test sent: POST \/api\/claim answered status 409/, why(r));
  });
  it("TRAP a look goal whose own search request is refused: the screen's failure FAILs; results shown anyway are NOT SURE", async () => {
    const failed = await run("find me a red kettle", "/search", "Search kettles", shows("Red kettle 1.7L"));
    assert.equal(failed.verdict, "fail", why(failed));
    const cached = await run("find me a red kettle", "/search-cached", "Search kettles", shows("Red kettle 1.7L"));
    assert.equal(cached.verdict, "not_sure", why(cached));
    assert.match(cached.steps.at(-1)?.reason ?? "", /POST \/api\/search answered status 500/, why(cached));
  });
  it("TRAP 'Claim desk 4' refused with 409 is NOT SURE, even when its goal card wrongly says it only looks", async () => {
    for (const c of [undefined, card("Claim desk 4", "look")]) {
      const r = await run("Claim desk 4", "/claim", "Claim desk 4", shows("Desk 4 claimed"), { ...(c ? { card: c } : {}), noReloadCheck: true });
      assert.equal(r.verdict, "not_sure", why(r));
      assert.match(r.steps.at(-1)?.reason ?? "", /the site refused a change this test sent: POST \/api\/claim answered status 409, so the change may not have been kept/, why(r));
    }
  });
  it("TRAP a refused save to the address the page read from as it loaded (GraphQL): never PASS", async () => {
    for (const noReloadCheck of [false, true]) {
      const r = await run("save the note", "/gql", "Save", shows("Saved"), noReloadCheck ? { noReloadCheck: true } : {});
      assert.notEqual(r.verdict, "pass", why(r));
    }
  });
});

describe("BW1 the rules, pure", () => {
  it("itemAskOf: give, show or find me one thing, its owner and whether it must be the latest", () => {
    assert.deepEqual(itemAskOf("give me tate example last music video"), { owner: "tate example", latest: true });
    assert.deepEqual(itemAskOf("Show me the latest video by Jane Example"), { owner: "Jane Example", latest: true });
    assert.deepEqual(itemAskOf("find me Jane Example's newest video"), { owner: "Jane Example", latest: true });
    assert.deepEqual(itemAskOf("can you give me the most recent jane example music video"), { latest: true });
    assert.deepEqual(itemAskOf("show me the newest videos sorted by date"), { latest: true });
    assert.deepEqual(itemAskOf("I am wanting to buy a duffel bag. Are you able to find me one?"), { latest: false });
    assert.deepEqual(itemAskOf("give me last week's report"), { latest: false });
    for (const g of ["give me a booking for 2", "show me how to change my plan", "find me a kettle and add it to the basket", "Open the pricing page", "How much is the Pro plan?"]) assert.equal(itemAskOf(g), undefined, g);
  });
  it("lookOnly: a question or a find only looks when its words and card agree; a save, a claim or a booking never", () => {
    assert.equal(lookOnly("give me jane example last music video", { proofOn: false, asks: true }), true);
    assert.equal(lookOnly("give me jane example last music video", { proofOn: false, asks: true, card: "write" }), false);
    assert.equal(lookOnly("give me a booking for 2", { proofOn: false, asks: Boolean(itemAskOf("give me a booking for 2")) }), false);
    assert.equal(lookOnly("Claim desk 4", { proofOn: false, asks: false, card: "look" }), false);
    assert.equal(lookOnly("save the note", { proofOn: true, asks: false }), false);
    assert.equal(lookOnly("I am wanting to buy a duffel bag. Are you able to find me one?", { proofOn: false, asks: true }), false);
  });
  const req = (o: Partial<WriteRequest>): WriteRequest => ({ seq: 0, method: "POST", path: "/api/x", status: 400, failed: "status 400", order: 3, ...o });
  it("refusedOwnWrite: the press's own refused write counts; one the page sent as it loaded, a beacon, a late one or the new view's never", () => {
    assert.match(refusedOwnWrite({ list: [req({})], elsewhere: [], navs: [] }) ?? "", /the site refused a change this test sent: POST \/api\/x answered status 400/);
    assert.equal(refusedOwnWrite({ list: [req({})], elsewhere: [], navs: [], atLoad: [req({})] }), undefined);
    assert.equal(refusedOwnWrite({ list: [req({ beacon: true })], elsewhere: [], navs: [] }), undefined);
    assert.equal(refusedOwnWrite({ list: [req({ late: true })], elsewhere: [], navs: [] }), undefined);
    assert.equal(refusedOwnWrite({ list: [req({ order: 3 })], elsewhere: [], navs: [], views: [{ seq: 0, url: "http://127.0.0.1/watch?v=1", order: 2 }] }), undefined);
    assert.match(refusedOwnWrite({ list: [req({ order: 1 })], elsewhere: [], navs: [], views: [{ seq: 0, url: "http://127.0.0.1/watch?v=1", order: 2 }] }) ?? "", /POST \/api\/x/, "sent before the view opened: the press's own");
  });
  it("refusedWrite: the page's load-time writes never excuse a save goal's refused write (only early ones after the load)", () => {
    assert.match(refusedWrite({ list: [req({ path: "/graphql", status: 500, failed: "status 500" })], elsewhere: [], navs: [] }) ?? "", /POST \/graphql answered status 500/);
  });
  it("backgroundRefusal: says when the refused request went, never for analytics", () => {
    assert.match(backgroundRefusal({ list: [req({ late: true })], elsewhere: [], navs: [] }) ?? "", /^the page's own request POST \/api\/x was refused \(status 400\) after the test's click was over; the goal only looks/);
    assert.match(backgroundRefusal({ list: [req({ beacon: true })], elsewhere: [], navs: [] }) ?? "", /as a beacon/);
    assert.equal(backgroundRefusal({ list: [req({ analytics: true })], elsewhere: [], navs: [] }), undefined);
  });
  const lists = (sort: string | undefined, cards: string[]): ListRead[] => [{ url: "https://example.com/videos", heading: "Videos", ...(sort ? { sort } : {}), readAt: Date.parse("2026-11-30T12:00:00Z"), items: cards.map((card, k) => ({ href: `https://example.com/v/${k + 1}`, card })) }];
  it("latestOf: first under a newest-first sort, or the newest by every item's date; never a pinned one, nor one a newer date beats", () => {
    assert.deepEqual(latestOf("https://example.com/v/1?ref=list", lists("Latest", ["A 2 days ago", "B 3 weeks ago"])), { proven: 'first under "Videos", sorted "Latest"' });
    assert.match(JSON.stringify(latestOf("https://example.com/v/1", lists("Latest", ["Pinned A 1 year ago", "B 2 days ago"]))), /wasn't seen sorted/);
    assert.match(JSON.stringify(latestOf("https://example.com/v/1", lists("Latest", ["A 1 year ago", "B 2 days ago"]))), /wasn't seen sorted/);
    assert.deepEqual(latestOf("https://example.com/v/2", lists(undefined, ["A 3 days ago", "B 1 day ago"])), { proven: "the newest date of the 2 on the list it was opened from" });
    assert.match(JSON.stringify(latestOf("https://example.com/v/2", lists(undefined, ["A 3 days ago", "B 1 day ago", "C, no date"]))), /number 2 shown/);
    assert.deepEqual(latestOf("https://example.com/v/9", lists("Latest", ["A"])), { why: "it wasn't opened from a list the test could read" });
    assert.equal(sortParam("https://example.com/videos?sort=newest"), "newest");
    assert.equal(sortParam("https://example.com/videos?sort=popular"), undefined);
  });
  it("foundOf: the Found line from the page's own words; a named owner the page doesn't give is NOT SURE", () => {
    const item = { title: SONG, owner: ARTIST, url: "https://example.com/v/1" };
    assert.deepEqual(foundOf({ latest: false }, item, []), { found: { text: `Found: "${SONG}" by ${ARTIST}: https://example.com/v/1.`, title: SONG, url: "https://example.com/v/1", owner: ARTIST } });
    assert.match(foundOf({ owner: "Jane Exampl", latest: false }, item, []).unsure ?? "", /not by Jane Exampl/, "whole words: one letter off is another owner");
    assert.match(foundOf({ owner: "Jane Example", latest: false }, { title: SONG, url: item.url }, []).unsure ?? "", /doesn't say who it's by/);
    assert.deepEqual(foundOf({ latest: false }, { url: item.url }, []), {});
    assert.match(foundOf({ latest: true }, { url: item.url }, []).unsure ?? "", /has no title, so it can't say what it found/);
  });
  it("the Found line shows under the PASS, in the report and in MCP; never on a run that didn't pass", () => {
    const found = { text: `Found: "${SONG}" by ${ARTIST}: https://example.com/v/1.`, title: SONG, url: "https://example.com/v/1", owner: ARTIST, ownerFrom: "byline" as const };
    const result = { goal: LATEST, url: "https://example.com/", verdict: "pass", steps: [{ n: 1, title: "Open it", intent: "Open it", check: shows("Sports Car"), verdict: "passed", actions: [] }], passed: 1, ms: 1, startedAt: new Date(0).toISOString(), actions: 1, friction: [], found } as unknown as TestResult;
    assert.match(passLine(result, colors(false), 200).join("\n"), /Found: "Jane Example - Sports Car \(Official Music Video\)" by Jane Example/);
    assert.match(foundSection(result), /<h2>Found<\/h2>[\s\S]*who it&#39;s by from the page&#39;s byline/);
    assert.equal(foundSection({ ...result, verdict: "not_sure" }), "");
    assert.deepEqual((shapeTest({ ...result, exit: 0 } as unknown as Record<string, unknown>, "/") as { found: unknown }).found, found);
    assert.equal((shapeTest({ ...result, verdict: "not_sure", exit: 4 } as unknown as Record<string, unknown>, "/") as { found?: unknown }).found, undefined);
  });
});
