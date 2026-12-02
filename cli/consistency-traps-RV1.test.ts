// RV1: the answers review's wrong-PASS holes, closed. Each trap has a GOOD twin, so no rule can pass the suite by
// always saying NOT SURE. The real tester runs each goal on a local site with a scripted AI (no AI, no network); the
// page readers (peopleIn, readItem, readList, verify) run in a real browser on local pages.
//  - A person is "listed" only on cards right under a short heading of the site's people: never testimonials ("Trusted
//    by teams worldwide"), nor a set of cards after the team's (a sidebar, clients, quotes) taking the team's heading.
//  - The role asked is the head of the card's role ("Assistant to the Director" is no director); a role no longer
//    held ("Former Director") is never a yes.
//  - A find's owner is the whole name asked ("Jane Example Fans" is not "Jane Example"), read from a name before the
//    made work too ("a Jane Example music video"), from one byline only; the newest-first sort never from a sidebar,
//    and a pinned first item is never the latest by the sort alone.
//  - A refused write is excused only as the very request the page sent by itself, never by its address alone.
//  - Typed words in a wrapped editor never pass a text check; a name never matches part of a hyphenated name.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-RV1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { foundOf, itemAskOf, latestOf, readItem, readList } from "../packages/scanner/src/tester/found.ts";
import { backgroundRefusal, graphqlOperation, refusedOwnWrite, refusedWrite, withBody, type WriteRequest } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { fullNames, partNameCheck, repairPlan, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";

const page = (title: string, body: string, script = "") => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>.people{display:flex;gap:16px}.person,.q,.quote{border:1px solid #ccc;padding:12px}</style></head><body><header><nav><a href="/">Home</a></nav></header>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;
/** One person's card: a bold name, then the role line. */
const person = (name: string, role: string, cls = "person") => `<div class="${cls}"><b>${name}</b><p>${role}</p></div>`;
/** One testimonial card: the quote, then the name and the role. */
const quote = (name: string, role: string) => `<div class="quote"><p>"It made our week."</p><strong>${name}</strong><p>${role}</p></div>`;
const TEAM = `<div class="people">${person("Theo Carter", "Engineer")}${person("Robin Fairley", "Head of Design")}</div>`;

const PAGES: Record<string, string> = {
  "/trusted": page("About", `<main><h2>Trusted by teams worldwide</h2><div class="people">${quote("Jane Roe", "CTO, Example Ltd")}${quote("Ann Lee", "COO, Sample Co")}</div></main>`),
  "/team-quotes": page("About", `<main><h2>Our Team</h2><div class="people">${quote("Jane Roe", "CTO")}${quote("Ann Lee", "COO")}</div></main>`),
  "/team-sidebar": page("Team", `<main><h1>Our Team</h1>${TEAM}</main><div class="widget"><div class="widget-title">Latest comments</div><ul><li><b>Jane Roe</b><br>Great post!</li><li><b>Ann Lee</b><br>Thanks for this</li></ul></div>`),
  "/team-sidebar-h3": page("Team", `<main><h1>Our Team</h1><div class="people"><div class="person"><h3>Theo Carter</h3><p>Engineer</p></div><div class="person"><h3>Ann Lee</h3><p>Designer</p></div></div></main><ul class="comments"><li><b>Jane Roe</b><br>Great post!</li><li><b>Max Doe</b><br>Thanks</li></ul>`),
  "/team-clients": page("About", `<main><h2>Our Team</h2>${TEAM}<p class="section-title">Some of our clients</p><div class="people">${person("Jane Roe", "CEO, Example Ltd")}${person("Ann Lee", "CTO, Sample Co")}</div></main>`),
  "/team-quotes-after": page("About", `<main><h2>Our Team</h2><div class="people"><div class="m"><strong>Theo Carter</strong><p>Engineer</p></div><div class="m"><strong>Robin Fairley</strong><p>Head of Design</p></div></div><div class="quotes"><div class="q"><strong>Jane Roe</strong><p>Happy client</p></div><div class="q"><strong>Ann Lee</strong><p>Loved it</p></div></div></main>`),
  "/team-testimonials-h3": page("About", `<main><h2>Our Team</h2><div class="people"><div class="m"><h3>Theo Carter</h3><p>Engineer</p></div><div class="m"><h3>Robin Fairley</h3><p>Head of Design</p></div></div><h3>Testimonials</h3><div class="quotes"><div class="q"><h3>Jane Roe</h3><p>Client, Example Ltd</p></div><div class="q"><h3>Ann Lee</h3><p>Client, Sample Co</p></div></div></main>`),
  "/team-contacts": page("Team", `<main><h2>Our Team</h2><div class="people">${["Theo Carter", "Robin Fairley"].map((n) => `<div class="person"><h3>${n}</h3><p class="job-title">Partner</p><p><strong>T:</strong> 0100 000 000</p><p><strong>E:</strong> office@example.com</p></div>`).join("")}</div></main>`),
  // A page builder's team: the heading in a title area, rows of columns whose width class differs, each column three
  // text blocks (name, role, about) that are a repeated set of their own.
  "/team-builder": page("Team", `<div class="title_outer"><h1><span>Our Team</span></h1></div><div class="row"><div class="col col-intro"><div class="text"><p>Join us as a <strong>consultant</strong>.</p></div></div></div>${[["col-third", ["Ann Lee", "Theo Carter", "Max Doe"]], ["col-half", ["Robin Fairley", "Alex Morgan"]]].map(([w, names]) => `<div class="row">${(names as string[]).map((n) => `<div class="col ${w}"><div class="text"><h2><a href="/p">${n}</a></h2></div><div class="text"><h4>Partner</h4></div><div class="text"><p>Based in London</p></div></div>`).join("")}</div>`).join("")}`),
  "/roles": page("Team", `<main><h1>Our Team</h1><div class="people">${person("Jane Roe", "Assistant to the Director")}${person("Alex Morgan", "Managing Director")}${person("Max Doe", "Former Director")}</div></main>`),
  // A find: a list of videos sorted Latest, a fan's upload and the artist's own.
  "/videos": page("Videos", `<main><div role="tablist"><button role="tab" aria-selected="true">Latest</button><button role="tab" aria-selected="false">Popular</button></div><ul><li><a href="/v/fan">Sports Car</a> <span>1 day ago</span></li><li><a href="/v/own">Old Song</a> <span>3 weeks ago</span></li></ul></main>`),
  "/v/fan": page("Video", `<main><article><h1>Jane Example - Sports Car (Official Music Video)</h1><div class="byline">Jane Example Fans</div></article></main>`),
  "/own/videos": page("Videos", `<main><div role="tablist"><button role="tab" aria-selected="true">Latest</button><button role="tab" aria-selected="false">Popular</button></div><ul><li><a href="/v/own">Sports Car</a> <span>1 day ago</span></li><li><a href="/v/old">Old Song</a> <span>3 weeks ago</span></li></ul></main>`),
  "/v/own": page("Video", `<main><article><h1>Jane Example - Sports Car (Official Music Video)</h1><div class="byline">Jane Example</div></article></main>`),
  // A save to a GraphQL endpoint whose first query goes out after the page has loaded: the save is refused.
  "/gql-late": page("Notes", `<main><h1>Notes</h1><input id="n" aria-label="Note" value="hello"><button id="b">Save</button><p id="s"></p></main>`, `addEventListener('load',()=>setTimeout(()=>fetch('/graphql',{method:'POST',body:JSON.stringify({operationName:'Viewer',query:'query Viewer{me{id}}'})}),50));document.getElementById('b').onclick=()=>{fetch('/graphql',{method:'POST',body:JSON.stringify({operationName:'SaveNote',query:'mutation SaveNote{save{id}}',variables:{t:document.getElementById('n').value}})});document.getElementById('s').textContent='Saved';};`),
};
PAGES["/"] = page("Acme", `<main><h1>Acme</h1><ul>${Object.keys(PAGES).map((k) => `<li><a href="${k}">Open ${k.slice(1)}</a></li>`).join("")}</ul></main>`);

let site: Server;
let base = "";
let host = "";
let browser: Browser;
const dirs: string[] = [];
before(async () => {
  site = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method === "POST") {
        const refused = path === "/graphql" && body.includes("SaveNote");
        return void res.writeHead(refused ? 500 : 200, { "content-type": "application/json" }).end(refused ? '{"error":"refused"}' : '{"data":{}}');
      }
      const html = PAGES[path];
      if (html) res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
      else res.writeHead(404).end();
    });
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  host = new URL(base).host;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  site?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A scripted AI with no answer ask: step 1 presses the link or button named `press` once, then says done. */
function brain(plan: PlannedStep[], press: string): TesterBrain {
  let pressed = false;
  return {
    async plan() {
      return plan;
    },
    async decide(i: DecideInput): Promise<Action> {
      if (pressed || i.n !== 1) return { type: "done" };
      pressed = true;
      const m = new RegExp(`\\[(e\\d+)\\] (?:link|button) "${press}"`).exec(i.snapshot);
      return { type: "click", ref: m ? m[1]! : "e9999" };
    },
  };
}
const shows = (text: string): Check => ({ kind: "text_visible", text });
async function run(goal: string, start: string, press: string, check: Check, o: { noReloadCheck?: true } = {}): Promise<TestResult> {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-rv1-"));
  dirs.push(dir);
  const { result } = await runTest({ url: `${base}${start}`, dir, browser, checkWaitMs: 1500, goal, brain: brain([{ title: `Press ${press}`, intent: `Press ${press}`, check }], press), noMedia: true, measuredOnly: true, ...o });
  return result;
}
/** Open a page from the home page by its link. */
const opens = (goal: string, path: string, heading: string) => run(goal, "/", `Open ${path.slice(1)}`, shows(heading));
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, miss: r.answerMiss, answer: r.answer?.text, found: r.found?.text, steps: r.steps.map((s) => [s.verdict, s.reason]) });
/** A page of its own for one test (tests run side by side). */
async function onTab(use: (tab: Page) => Promise<void>): Promise<void> {
  const tab = await browser.newPage();
  try {
    await use(tab);
  } finally {
    await tab.close();
  }
}
function noYes(r: TestResult) {
  assert.equal(r.verdict, "not_sure", why(r));
  assert.equal(r.answer, undefined, why(r));
}

describe("RV1 a person is listed only on cards right under a heading of the site's people", { concurrency: 2 }, () => {
  it("TRAP testimonials under 'Trusted by teams worldwide': NOT SURE, never Yes", async () => noYes(await opens("Is Jane Roe on the team?", "/trusted", "Trusted by teams worldwide")));
  it("GOOD the same cards under 'Our Team': Yes", async () => {
    const r = await opens("Is Jane Roe on the team?", "/team-quotes", "Our Team");
    assert.equal(r.answer?.text, `Yes: Jane Roe is listed on "Our Team" (${host}/team-quotes), as CTO.`, why(r));
  });
  it("TRAP a sidebar's comment cards after the team's never take 'Our Team': NOT SURE", async () => noYes(await opens("Is Jane Roe on the team?", "/team-sidebar", "Our Team")));
  it("TRAP with heading names on the team cards, a later set never takes the last name as its heading: NOT SURE", async () => noYes(await opens("does jane roe work for them?", "/team-sidebar-h3", "Our Team")));
  it("GOOD the team cards above that sidebar: Yes", async () => {
    const r = await opens("does robin fairley work for them?", "/team-sidebar", "Our Team");
    assert.equal(r.answer?.text, `Yes: Robin Fairley is listed on "Our Team" (${host}/team-sidebar), as Head of Design.`, why(r));
  });
  it("TRAP client cards like the team's after a titled block ('Some of our clients'): NOT SURE", async () => noYes(await opens("does jane roe work for them?", "/team-clients", "Our Team")));
  it("TRAP testimonials with no heading of their own, after the team cards: NOT SURE", async () => noYes(await opens("Is Jane Roe on the team?", "/team-quotes-after", "Our Team")));
  it("TRAP testimonials under a lower 'Testimonials' heading, names as headings: NOT SURE", async () => noYes(await opens("Is Jane Roe on the team?", "/team-testimonials-h3", "Our Team")));
  it("GOOD team cards that hold their own small bold lines and a job title: the second card is still under 'Our Team'", async () => {
    const r = await opens("does robin fairley work for them?", "/team-contacts", "Our Team");
    assert.equal(r.answer?.text, `Yes: Robin Fairley is listed on "Our Team" (${host}/team-contacts), as Partner.`, why(r));
  });
  it("GOOD a page builder's rows of columns, the width class differing per row: a second-row card is under 'Our Team'", async () => {
    const r = await opens("does robin fairley work for them?", "/team-builder", "Our Team");
    assert.equal(r.answer?.text, `Yes: Robin Fairley is listed on "Our Team" (${host}/team-builder), as Partner.`, why(r));
  });
  it("TRAP the same page, a name one letter off: NOT SURE, did you mean, with the card's role", async () => {
    const r = await opens("is robin fairly working for them", "/team-builder", "Our Team");
    noYes(r);
    assert.match(r.answerMiss ?? "", /it lists "Robin Fairley" \(Partner\): did you mean "Robin Fairley"\?$/, why(r));
  });
  it("GOOD the team card before those testimonials: Yes", async () => {
    const r = await opens("Is Theo Carter on the team?", "/team-testimonials-h3", "Our Team");
    assert.equal(r.answer?.text, `Yes: Theo Carter is listed on "Our Team" (${host}/team-testimonials-h3), as Engineer.`, why(r));
  });
});

describe("RV1 the role asked is the card's role, still held", { concurrency: 2 }, () => {
  it("TRAP 'Assistant to the Director' is no director: NOT SURE", async () => noYes(await opens("is jane roe a director of acme?", "/roles", "Our Team")));
  it("TRAP 'Former Director', asked whether they still work there: NOT SURE", async () => noYes(await opens("is max doe still working for them", "/roles", "Our Team")));
  it("GOOD 'Managing Director' is a director: Yes", async () => {
    const r = await opens("is alex morgan a director of acme?", "/roles", "Our Team");
    assert.equal(r.answer?.text, `Yes: Alex Morgan is listed on "Our Team" (${host}/roles), as Managing Director.`, why(r));
  });
});

describe("RV1 a find's owner is the whole name asked, from one byline, and the latest is proven", { concurrency: 2 }, () => {
  it("TRAP a fan account's upload for 'give me a Jane Example music video': NOT SURE, by another owner", async () => {
    const r = await run("give me a Jane Example music video", "/videos", "Sports Car", shows("Sports Car"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /by Jane Example Fans, not by Jane Example/, why(r));
  });
  it("GOOD the artist's own upload: PASS with its Found line", async () => {
    const r = await run("give me a Jane Example music video", "/own/videos", "Sports Car", shows("Sports Car"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.found?.owner, "Jane Example", why(r));
  });
  it("itemAskOf reads a name with capitals or quotes before the made work, and never a time, an order or a describing word", () => {
    assert.deepEqual(itemAskOf("give me the latest Tate Example music video"), { owner: "Tate Example", latest: true });
    assert.deepEqual(itemAskOf("give me a Tate Example music video"), { owner: "Tate Example", latest: false });
    assert.deepEqual(itemAskOf(`show me the newest "Tate Example" song`), { owner: "Tate Example", latest: true });
    assert.deepEqual(itemAskOf("show me trains from London by Friday"), { latest: false });
    assert.deepEqual(itemAskOf("show me 5 results by relevance"), { latest: false });
    assert.deepEqual(itemAskOf("give me the Latest Music video"), { latest: true });
    assert.deepEqual(itemAskOf("Show me the latest video by Jane Example"), { owner: "Jane Example", latest: true });
  });
  it("foundOf: an owner that only holds the name asked is another owner; the same name in any case is the owner", () => {
    const item = (owner: string) => ({ title: "Sports Car", owner, url: "https://example.com/v/1" });
    for (const owner of ["Jane Example Fans", "Best of Jane Example", "Jane Example-Smith"]) assert.match(foundOf({ owner: "Jane Example", latest: false }, item(owner), []).unsure ?? "", new RegExp(`by ${owner}, not by Jane Example`), owner);
    for (const owner of ["Jane Example", "JANE EXAMPLE", "Jane  Example."]) assert.equal(foundOf({ owner: "jane example", latest: false }, item(owner), []).found?.owner, owner, owner);
  });
  it("readItem: never a byline in the description or a link in a sentence; two names near the heading give no owner; one does", () =>
    onTab(async (tab) => {
      const at = async (body: string) => {
        await tab.setContent(page("Video", `<main><article>${body}</article></main>`));
        return readItem(tab);
      };
      assert.equal((await at(`<h1>Jane Example - Sports Car</h1><span class="channel">FAN_ACCOUNT</span><p>Song by <a class="song-author">Jane Example</a> and friends</p>`)).owner, undefined);
      assert.equal((await at(`<h1>Jane Example - Sports Car</h1><div class="description"><span class="author">Jane Example</span></div>`)).owner, undefined);
      assert.equal((await at(`<h1>Jane Example - Sports Car</h1><div class="byline">FAN_ACCOUNT</div><div class="author">Jane Example</div>`)).owner, undefined);
      assert.equal((await at(`<h1>Jane Example - Sports Car</h1><div class="byline"><a class="author" href="/c">Jane Example</a></div><div class="comments"><span class="author">FAN_ACCOUNT</span></div>`)).owner, "Jane Example");
    }));
  it("readList: a sidebar's chosen 'Recent' is no sort; a list's own chosen Popular tab beside Latest is none either; its chosen Latest is", () =>
    onTab(async (tab) => {
      const list = (tabs: string, aside = "") => page("Videos", `<main>${tabs}<ul><li><a href="/v/1">A</a></li><li><a href="/v/2">B</a></li></ul></main>${aside}`);
      await tab.setContent(list(`<div role="tablist"><button role="tab" aria-selected="true">Popular</button><button role="tab" aria-selected="false">Latest</button></div>`, `<aside><a class="active" href="/r">Recent</a></aside>`));
      assert.equal((await readList(tab)).sort, undefined);
      await tab.setContent(list(`<div role="tablist"><button role="tab" aria-selected="true">Popular</button><button role="tab" class="active">Latest</button></div>`));
      assert.equal((await readList(tab)).sort, undefined);
      await tab.setContent(list(`<div role="tablist"><button role="tab" aria-selected="true">Latest</button><button role="tab" aria-selected="false">Popular</button></div>`));
      assert.equal((await readList(tab)).sort, "Latest");
    }));
  it("readList and latestOf: a first item pinned by an icon, a 'Featured' badge or a late badge is never the latest by the sort alone", () =>
    onTab(async (tab) => {
      const long = "x".repeat(400);
      for (const badge of [`<span aria-label="Pinned video"></span>`, `<span>Featured</span>`, `<span>📌</span>`, `<span>${long} sticky</span>`]) {
        await tab.setContent(page("Videos", `<main><button aria-pressed="true">Latest</button><ul><li><a href="${base}/v/1">Old hit</a>${badge}</li><li><a href="${base}/v/2">New song</a></li></ul></main>`));
        const read = { ...(await readList(tab)), readAt: Date.now() };
        assert.equal(read.items[0]?.pinned, true, badge.slice(0, 40));
        assert.ok("why" in latestOf(`${base}/v/1`, [read]), badge.slice(0, 40));
      }
      await tab.setContent(page("Videos", `<main><button aria-pressed="true">Latest</button><ul><li><a href="${base}/v/1">New song</a></li><li><a href="${base}/v/2">Old hit</a></li></ul></main>`));
      assert.deepEqual(latestOf(`${base}/v/1`, [{ ...(await readList(tab)), readAt: Date.now() }]), { proven: 'first, sorted "Latest"' });
    }));
});

describe("RV1 a refused write is excused only as the very request the page sent by itself", { concurrency: 2 }, () => {
  const req = (o: Partial<WriteRequest>, body: string): WriteRequest => withBody({ seq: 0, method: "POST", path: "/graphql", order: 3, ...o }, body);
  const viewer = JSON.stringify({ operationName: "Viewer", query: "query Viewer{me{id}}" });
  const save = JSON.stringify({ operationName: "SaveNote", query: "mutation SaveNote{save{id}}", variables: { t: "hello" } });
  it("TRAP a refused GraphQL save beside the page's own query to the same address counts; the same query refused again doesn't", () => {
    const refused = req({ status: 500, failed: "status 500" }, save);
    assert.match(refusedWrite({ list: [refused], elsewhere: [], navs: [], early: [req({ seq: -1 }, viewer)] }) ?? "", /POST \/graphql answered status 500/);
    assert.match(refusedOwnWrite({ list: [refused], elsewhere: [], navs: [], atLoad: [req({ seq: -1 }, viewer)] }) ?? "", /POST \/graphql answered status 500/);
    assert.equal(refusedWrite({ list: [req({ status: 500, failed: "status 500" }, viewer)], elsewhere: [], navs: [], early: [req({ seq: -1 }, viewer)] }), undefined);
  });
  it("TRAP a look goal's refused search beside the page's own search at load counts; the very same request doesn't", () => {
    const search = (q: string, o: Partial<WriteRequest> = {}) => req({ path: "/api/search", ...o }, `q=${q}`);
    assert.match(refusedOwnWrite({ list: [search("red kettle", { status: 500, failed: "status 500" })], elsewhere: [], navs: [], atLoad: [search("")] }) ?? "", /POST \/api\/search answered status 500/);
    assert.equal(refusedOwnWrite({ list: [search("red kettle", { status: 500, failed: "status 500" })], elsewhere: [], navs: [], atLoad: [search("red kettle")] }), undefined);
  });
  it("graphqlOperation reads the operation from its name or its query", () => {
    assert.equal(graphqlOperation(save), "SaveNote");
    assert.equal(graphqlOperation(JSON.stringify({ query: "mutation AddItem($x:Int){add(x:$x)}" })), "AddItem");
    assert.equal(graphqlOperation("q=1"), undefined);
  });
  it("TRAP whole run: 'save the note' refused while the page's own query went out after load: never PASS", async () => {
    for (const noReloadCheck of [false, true]) {
      const r = await run("save the note", "/gql-late", "Save", shows("Saved"), noReloadCheck ? { noReloadCheck: true } : {});
      assert.notEqual(r.verdict, "pass", why(r));
    }
  });
  it("backgroundRefusal: no note when a later same write went through; the page's own wording only for the page's own request", () => {
    const fb = (o: Partial<WriteRequest>) => req({ path: "/api/feedback", ...o }, '{"c":1}');
    assert.equal(backgroundRefusal({ list: [fb({ status: 400, failed: "status 400" }), fb({ status: 200, order: 4 })], elsewhere: [], navs: [] }), undefined);
    assert.equal(backgroundRefusal({ list: [fb({ status: 400, failed: "status 400" })], elsewhere: [], navs: [] }), undefined);
    assert.match(backgroundRefusal({ list: [fb({ status: 400, failed: "status 400" })], elsewhere: [], navs: [], atLoad: [fb({ seq: -1 })] }) ?? "", /the same as one the page sends by itself/);
  });
});

describe("RV1 typed words and hyphenated names never pass a text check", { concurrency: 2 }, () => {
  it("TRAP words typed into an editor inside a wrapper never pass; a real line beside it does", () =>
    onTab(async (tab) => {
      await tab.setContent(page("Notes", `<main><h1>Notes</h1><div class="wrap"><div contenteditable="true">Order confirmed today</div></div><p>Saved</p></main>`));
      assert.equal((await verify(tab, shows("Order confirmed"), 0)).ok, false);
      assert.equal((await verify(tab, shows("Saved"), 0)).ok, true);
    }));
  it("TRAP a name on a page that only lists a longer hyphenated name: not found; the name itself is", () =>
    onTab(async (tab) => {
      await tab.setContent(page("Team", `<main><h1>Our Team</h1><p>Theo Rivers-Smith, Director</p></main>`));
      assert.equal((await verify(tab, shows("Theo Rivers"), 0)).ok, false);
      await tab.setContent(page("Team", `<main><h1>Our Team</h1><p>Theo Rivers, Director</p></main>`));
      assert.equal((await verify(tab, shows("Theo Rivers"), 0)).ok, true);
    }));
});

describe("RV1 only a person's name is mended whole; a control's label is not", () => {
  const look = (check: Check, title = "Look", intent = "Look at the page"): PlannedStep => ({ title, intent, check });
  it("a label of the site is no person's name: never sent back nor mended", () => {
    for (const [goal, part] of [
      ["Go to Account Settings and check the Notifications section shows", "Settings"],
      ["Open the Pricing Page and check the Pro Plan costs £29", "Pro"],
      ["Click Contact Us and check the form shows", "Contact"],
      ["Open Order History and check Order History shows", "History"],
    ] as const) {
      assert.equal(partNameCheck([look(shows(part))], goal), undefined, goal);
      assert.deepEqual(repairPlan([look(shows(part))], goal)?.steps[0]?.check ?? shows(part), shows(part), goal);
    }
  });
  it("a person's name is: beside 'named', 'by' or 'is listed', or quoted; never one a step presses", () => {
    assert.deepEqual(fullNames("Check the author named Theo Rivers shows"), ["Theo Rivers"]);
    assert.deepEqual(fullNames("Check Theo Rivers is listed on the team page"), ["Theo Rivers"]);
    assert.equal(partNameCheck([look(shows("Rivers"))], "Check the post by Theo Rivers shows")?.name, "Theo Rivers");
    assert.equal(partNameCheck([look(shows("History"), "Open it", `Click "Order History"`)], `Open "Order History" and check "History" shows`), undefined);
  });
});
