// PQ2: the PQ1 review's holes, closed. Each BROKEN trap has a GOOD twin, so no rule can pass the suite by always
// saying NOT SURE.
//  - "Latest" by date: a card never takes another item's date (a wider box that holds a card of another set, or two
//    items' links), a Popular or sidebar block is never the list, an "Updated" date is no date, a pinned post is never
//    the latest, and a later page of the list ("?page=2", a "Newer posts" link) proves nothing.
//  - A find that asks for the thing to be made ("get me a post published", "… and leave a comment", "get me updates
//    by email") stays a change: no Found line, the write proof on.
//  - A person's role is a line that reads as one: never an email, a sentence or a "Position:" label; never from under
//    a "Former Directors" heading; two different roles are no answer; "who is X" goes to the people cards only when X
//    is one of them.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-PQ2.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { memberAnswer, peopleIn, questionOf, roleLine } from "../packages/scanner/src/tester/answer.ts";
import { dateOf, itemAskOf, laterPage, latestOf, readList } from "../packages/scanner/src/tester/found.ts";
import { effectFloor } from "../packages/scanner/src/tester/goalspec.ts";
import { asksOnlyToRead, goalAsks } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>.people,.board{display:flex;gap:16px}.person,.m{border:1px solid #ccc;padding:12px}</style></head><body><header><nav><a href="/">Home</a></nav></header><main>${body}</main></body></html>`;
/** One person's card: a name heading, then its lines. */
const person = (name: string, ...lines: string[]) => `<div class="person"><h3>${name}</h3>${lines.join("")}</div>`;
const team = (heading: string, ...cards: string[]) => `<h1>${heading}</h1><div class="people">${cards.join("")}</div>`;
/** A plain blog index: each [address, title, the words after the link]. */
const index = (posts: [string, string, string][]) => `<ul>${posts.map(([href, title, rest]) => `<li><a href="${href}">${title}</a> ${rest}</li>`).join("")}</ul>`;
const time = (iso: string, words = iso) => `<time datetime="${iso}">${words}</time>`;

const PAGES: Record<string, string> = {
  // 1. Two sections: an old release with a written date beside a newer announcement with a time tag.
  "/sections": page("Blog", `<h1>Blog</h1><section><article><a href="/b/release/r1">Release 1</a><p>1 March 2025</p></article><article><a href="/b/news/a1">Announcement</a>${time("2026-11-30")}</article></section><section><article><a href="/b/release/r2">Release 2</a>${time("2026-10-01")}</article></section>`),
  // 1. Two items' links in one row, each in a box of another class: neither takes the other's date.
  "/row": page("Blog", `<h1>Blog</h1><div class="row"><div class="lead"><a href="/b/p/old">Old post</a></div><div class="side-note"><a href="/b/n/new">New note</a>${time("2026-11-28")}</div></div><div class="row2"><a href="/b/p/mid">Mid post</a>${time("2026-11-01")}</div>`),
  // 2. A Popular block in a sidebar div before the list, its item "Updated 2 days ago".
  "/popular": page("Blog", `<div class="sidebar"><h2>Popular</h2>${index([["/b/p/pop", "Popular old", "<span>Updated 2 days ago</span>"]])}</div><h1>Blog</h1>${index([["/b/p/new", "New", time("2026-11-20")], ["/b/p/old", "Old", time("2026-10-01")]])}`),
  // 2. GOOD: a body classed "has-sidebar" holds the whole page: its list is read.
  "/has-sidebar": `<!doctype html><html><head><meta charset="utf-8"><title>Blog</title></head><body class="has-sidebar"><main><h1>Blog</h1>${index([["/b/p/new", "New", time("2026-11-20")], ["/b/p/old", "Old", time("2026-10-01")]])}</main></body></html>`,
  // 2. Each card published long ago, one updated lately: the update is no date.
  "/updated": page("Blog", `<h1>Blog</h1>${index([["/b/p/fixed", "Fixed post", "<span>Published 3 Mar 2025 · Updated 2 days ago</span>"], ["/b/p/new", "New", "<span>Published 20 Nov 2026</span>"]])}`),
  // 3. A pinned post with the newest (updated) time tag.
  "/pinned": page("Blog", `<h1>Blog</h1>${index([["/b/p/rules", "Welcome and rules", `<span>Pinned</span> ${time("2026-11-29", "updated")}`], ["/b/p/new", "New", time("2026-11-20")]])}`),
  // 3. A pinned post with a newer publish date than any other.
  "/pinned-new": page("Blog", `<h1>Blog</h1>${index([["/b/p/rules", "Welcome and rules", `<span>Featured</span> ${time("2026-11-29")}`], ["/b/p/new", "New", time("2026-11-20")]])}`),
  // 4. A later page: a "Newer posts" link back to page 1.
  "/page-two": page("Blog", `<h1>Blog</h1>${index([["/b/p/old1", "Old 1", time("2024-05-01")], ["/b/p/old2", "Old 2", time("2024-04-01")]])}<a href="/page-one">Newer posts</a>`),
  // 4. GOOD: the first page, with only an "Older posts" link.
  "/page-one": page("Blog", `<h1>Blog</h1>${index([["/b/p/new", "New", time("2026-11-20")], ["/b/p/old", "Old", time("2026-10-01")]])}<a href="/page-two">Older posts</a>`),
  // 6-9. People.
  "/team-email": page("Team", team("Our Team", person("Theo Rivers", "<p>theo@example.com</p>"), person("Ann Vale", "<p>Director</p>"))),
  "/team-bio": page("Team", team("Our Team", `<div class="person"><p class="role">Finance Director</p><h3>Theo Rivers</h3><p>Joined us in 2019 from Example Bank.</p></div>`, `<div class="person"><p class="role">Director</p><h3>Ann Vale</h3><p>Leads our sales.</p></div>`)),
  "/team-label": page("Team", team("Our Team", person("Theo Rivers", "<p>Position:</p>", "<p>Director</p>"), person("Ann Vale", "<p>Position:</p>", "<p>Chair</p>"))),
  "/team-label-heading": page("Team", team("Our Team", person("Theo Rivers", "<h4>Position</h4>", "<p>Director</p>"), person("Ann Vale", "<h4>Position</h4>", "<p>Chair</p>"))),
  "/former": page("Team", team("Former Directors", person("Theo Rivers", "<p>Director</p>"), person("Ann Vale", "<p>Chair</p>"))),
  "/two-roles": page("Team", `${team("Our Team", person("Theo Rivers", "<p>Advisor</p>"), person("Ann Vale", "<p>CEO</p>"))}<h2>Board of Directors</h2><div class="board"><div class="m"><h3>Theo Rivers</h3><p>Chair</p></div><div class="m"><h3>Kit Moss</h3><p>Trustee</p></div></div>`),
  "/home": page("Acme Widgets", `<h1>Acme Widgets</h1><p>Acme Widgets makes widgets for small kitchens.</p><h2>Our Team</h2><div class="people">${person("Theo Rivers", "<p>CEO</p>")}${person("Ann Vale", "<p>CTO</p>")}</div>`),
};
PAGES["/"] = page("Start", `<h1>Start</h1><ul>${["home", "former", "team-email"].map((k) => `<li><a href="/${k}">Open ${k}</a></li>`).join("")}</ul>`);

let site: Server;
let base = "";
let browser: Browser;
let tab: Page;
const dirs: string[] = [];
before(async () => {
  site = createServer((req, res) => {
    const html = req.method === "GET" ? PAGES[new URL(req.url ?? "/", "http://x").pathname] : undefined;
    if (html) res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  browser = await launch();
  tab = await browser.newPage();
});
after(async () => {
  await browser?.close();
  site?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** The list at `path` as readList reads it, and whether the item at `item` is proven latest of it. */
async function latestOn(path: string, item: string) {
  await tab.goto(`${base}${path}`);
  const list = await readList(tab);
  return { list, got: latestOf(`${base}${item}`, [list]) };
}
const said = (x: unknown) => JSON.stringify(x);

describe("PQ2 'latest' by date never rests on another item's date, a side block, an update, a pin or a later page", { concurrency: 1 }, () => {
  it("BROKEN an old release in a section with a newer announcement: never takes its time tag, so not proven latest", async () => {
    const { list, got } = await latestOn("/sections", "/b/release/r1");
    assert.equal(list.items.find((i) => i.href.endsWith("/b/release/r1"))?.at, undefined, said(list.items));
    assert.equal(list.items.find((i) => i.href.endsWith("/b/news/a1"))?.at, "2026-11-30", said(list.items));
    assert.ok("why" in got, said(got));
  });
  it("GOOD the same layout: the announcement keeps its own date, and the newest release is still beaten by it", async () => {
    const { got } = await latestOn("/sections", "/b/release/r2");
    assert.ok("why" in got, said(got));
  });
  it("BROKEN two items' links in one row: each is cut to its own box, the old post never takes the new note's date", async () => {
    const { list, got } = await latestOn("/row", "/b/p/old");
    assert.equal(list.items.find((i) => i.href.endsWith("/b/p/old"))?.at, undefined, said(list.items));
    assert.equal(list.items.find((i) => i.href.endsWith("/b/n/new"))?.at, "2026-11-28", said(list.items));
    assert.ok("why" in got, said(got));
  });
  it("BROKEN a Popular block in a sidebar div: never the list, so its item isn't proven latest", async () => {
    const { list, got } = await latestOn("/popular", "/b/p/pop");
    assert.equal(list.heading, "Blog", said(list));
    assert.ok(!list.items.some((i) => i.href.endsWith("/b/p/pop")), said(list.items));
    assert.ok("why" in got, said(got));
  });
  it("GOOD the list below the Popular block: its newest post is proven latest", async () => {
    const { got } = await latestOn("/popular", "/b/p/new");
    assert.deepEqual(got, { proven: "the newest date of the 2 on the list it was opened from" });
  });
  it("GOOD a page whose body is classed has-sidebar: its own list is still read", async () => {
    const { got } = await latestOn("/has-sidebar", "/b/p/new");
    assert.deepEqual(got, { proven: "the newest date of the 2 on the list it was opened from" });
  });
  it("BROKEN an old post updated lately: the update is no date, so it isn't proven latest", async () => {
    const { got } = await latestOn("/updated", "/b/p/fixed");
    assert.ok("why" in got, said(got));
  });
  it("GOOD the same list: the newest published post is proven latest", async () => {
    const { got } = await latestOn("/updated", "/b/p/new");
    assert.deepEqual(got, { proven: "the newest date of the 2 on the list it was opened from" });
  });
  it("BROKEN a pinned post with an updated time tag, or a featured one with the newest date: never latest", async () => {
    for (const path of ["/pinned", "/pinned-new"]) {
      const { got } = await latestOn(path, "/b/p/rules");
      assert.ok("why" in got, `${path} ${said(got)}`);
    }
  });
  it("BROKEN page 2 of the list (a Newer posts link): NOT SURE, it isn't the list's first page", async () => {
    const { list, got } = await latestOn("/page-two", "/b/p/old1");
    assert.equal(list.later, true, said(list));
    assert.match("why" in got ? got.why : "", /isn't the list's first page/, said(got));
  });
  it("GOOD page 1 with only an Older posts link: the newest post is proven latest", async () => {
    const { list, got } = await latestOn("/page-one", "/b/p/new");
    assert.equal(list.later, undefined, said(list));
    assert.deepEqual(got, { proven: "the newest date of the 2 on the list it was opened from" });
  });
  it("the pure readers: a later page's address, and an update's date on a card", () => {
    for (const u of ["https://blog.example.com/blog?page=2", "https://blog.example.com/blog/page/3/", "https://blog.example.com/news?paged=4"]) assert.equal(laterPage(u), true, u);
    for (const u of ["https://blog.example.com/blog", "https://blog.example.com/blog?page=1", "https://blog.example.com/blog/page/1/", "https://blog.example.com/pages/2"]) assert.equal(laterPage(u), false, u);
    const at = Date.parse("2026-11-30T12:00:00Z");
    assert.equal(dateOf({ href: "x", card: "Old post Updated 2 days ago" }, at), undefined);
    assert.equal(dateOf({ href: "x", card: "Old post Last modified: 3 May 2026" }, at), undefined);
    assert.equal(dateOf({ href: "x", card: "New post 2 days ago" }, at), at - 2 * 86_400_000);
    assert.equal(dateOf({ href: "x", card: "Published 3 Mar 2025 · Updated yesterday" }, at), Date.parse("3 Mar 2025"));
    assert.equal("why" in latestOf("https://blog.example.com/b/1", [{ url: "https://blog.example.com/blog", readAt: at, items: [{ href: "https://blog.example.com/b/1", card: "One", at: "2026-11-29", pinned: true }, { href: "https://blog.example.com/b/2", card: "Two", at: "2026-11-20" }] }]), true);
  });
});

describe("PQ2 a find that asks for the thing to be made or sent stays a change", () => {
  const BROKEN = ["get me a post published on the blog", "get me a new post up on the blog", "get me a comment posted on the latest article", "show me the latest post and leave a comment", "find me the latest post and reply to it", "show me the latest post and comment on it", "get me updates by email"];
  it("BROKEN each one: a write, no Found line, the write proof's goal words on", () => {
    for (const g of BROKEN) {
      assert.equal(effectFloor(g), "write", g);
      assert.equal(itemAskOf(g), undefined, g);
      assert.equal(goalAsks(g).changes, true, g);
      assert.equal(asksOnlyToRead(g), false, g);
    }
  });
  it("GOOD a find that only reads, with words that say which one or a look after it: still a look-only find", () => {
    for (const g of ["give me the latest post", "give me the latest post on the blog", "give me the latest post written by Jane Example", "show me the newest videos sorted by date", "find me the newest blog post, then check its date", "give me the latest post and tell me its title"]) {
      assert.equal(effectFloor(g), "look", g);
      assert.deepEqual(goalAsks(g), { saves: false, changes: false }, g);
      assert.equal(itemAskOf(g)?.latest, true, g);
    }
  });
});

/** The people cards at `path` and the member gate's answer to `goal` there. */
async function memberOn(path: string, goal: string) {
  await tab.goto(`${base}${path}`);
  const cards = await tab.evaluate(peopleIn);
  const q = questionOf(goal)!;
  const text = await tab.evaluate(() => document.body.innerText);
  return { cards, got: memberAnswer((q.member ?? q.whoIs)!, cards, { text, url: tab.url() }) };
}

describe("PQ2 a person's role is a line that reads as one, from a present heading, and only one", { concurrency: 1 }, () => {
  it("BROKEN an email after the name: no role, never 'Theo Rivers: theo@example.com'", async () => {
    const { got } = await memberOn("/team-email", "what is Theo Rivers' position?");
    assert.match(got.ok ? "" : got.why, /their card gives no role$/, said(got));
    const yes = await memberOn("/team-email", "does Theo Rivers work for them?");
    assert.equal(yes.got.ok, false, said(yes.got));
  });
  it("GOOD the other card on that page: its role line is the role", async () => {
    const { got } = await memberOn("/team-email", "what is Ann Vale's role?");
    assert.equal(got.ok && got.role, "Director", said(got));
  });
  it("BROKEN a sentence after the name, the role above it marked by its class: the marked role, never the sentence", async () => {
    const { got } = await memberOn("/team-bio", "what is Theo Rivers' role?");
    assert.equal(got.ok && got.role, "Finance Director", said(got));
  });
  it("BROKEN a 'Position:' label or a Position heading: the line after it, and the label lines are no people", async () => {
    for (const path of ["/team-label", "/team-label-heading"]) {
      const { cards, got } = await memberOn(path, "what is Theo Rivers' position?");
      assert.equal(got.ok && got.text, `Theo Rivers: Director (listed on "Our Team", ${new URL(base).host}${path}).`, `${path} ${said(got)}`);
      assert.deepEqual(cards.map((c) => c.name), ["Theo Rivers", "Ann Vale"], path);
    }
  });
  it("BROKEN a 'Former Directors' heading: no role answer and never a yes", async () => {
    for (const goal of ["what is Theo Rivers' position?", "does Theo Rivers work for them?"]) {
      const { got } = await memberOn("/former", goal);
      assert.match(got.ok ? "" : got.why, /"Former Directors" .*a heading of people who may no longer be there/, `${goal} ${said(got)}`);
    }
  });
  it("BROKEN two cards with two roles: asked the role, no answer naming one and dropping the other", async () => {
    const { got } = await memberOn("/two-roles", "what is Theo Rivers' role?");
    assert.match(got.ok ? "" : got.why, /as "Advisor", and on "Board of Directors" as "Chair": more than one role/, said(got));
  });
  it("GOOD two cards: asked whether they hold one of the roles, the card that holds it answers", async () => {
    const { got } = await memberOn("/two-roles", "is Theo Rivers a chair of the board?");
    assert.equal(got.ok && got.text, `Yes: Theo Rivers is listed on "Board of Directors" (${new URL(base).host}/two-roles), as Chair.`, said(got));
  });
  it("roleLine: a role reads as one; an email, a phone, a sentence or a label alone never", () => {
    for (const r of ["Head of Design", "CEO & Founder", "Co-Founder and Board Advisor", "Position: Director", "Sr. Engineer"]) assert.equal(roleLine(r), true, r);
    for (const r of ["theo@example.com", "www.example.com", "+44 20 7946 0000", "Joined us in 2019 from Example Bank.", "Leads our sales", "Position", "Job title:", "She has led the design team at three companies over ten years"]) assert.equal(roleLine(r), false, r);
  });
});

/** A scripted AI with no answer ask: step 1 presses the link named `press` once, then says done. */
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
/** Runs `goal` from the start page, its one step pressing `press` and checked by `check`. */
async function run(goal: string, press: string, check: Check): Promise<TestResult> {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-pq2-"));
  dirs.push(dir);
  const { result } = await runTest({ url: `${base}/`, dir, browser, checkWaitMs: 1500, goal, brain: brain([{ title: `Press ${press}`, intent: `Click the ${press} link`, check }], press), noMedia: true, measuredOnly: true });
  return result;
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, miss: r.answerMiss, answer: r.answer?.text, steps: r.steps.map((s) => [s.verdict, s.reason]) });

describe("PQ2 'who is X' goes to the people cards only when X is one of them", { concurrency: 2 }, () => {
  it("BROKEN 'who is Acme Widgets?' on a home page with a team section: read like any fact (no AI here: NOT SURE), never 'not on a card'", async () => {
    const r = await run("who is Acme Widgets?", "Open home", shows("Acme Widgets"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.answerMiss ?? "", /no AI to read the answer/, why(r));
    assert.doesNotMatch(r.answerMiss ?? "", /not on a card/, why(r));
  });
  it("GOOD 'who is Theo Rivers?' on the same page: the role from his card", async () => {
    const r = await run("who is Theo Rivers?", "Open home", shows("Acme Widgets"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.answer?.text, `Theo Rivers: CEO (listed on "Our Team", ${new URL(base).host}/home).`, why(r));
  });
  it("BROKEN 'does Theo Rivers work for them?' under Former Directors, in a full run: NOT SURE, never a yes", async () => {
    const r = await run("does Theo Rivers work for them?", "Open former", shows("Former Directors"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.equal(r.answer, undefined, why(r));
    assert.match(r.answerMiss ?? "", /a heading of people who may no longer be there/, why(r));
  });
});
