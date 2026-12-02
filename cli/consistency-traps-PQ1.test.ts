// PQ1: two kinds of goal that only read the site.
//  - A question about a person's role ("what is Theo Rivers' position in the company?", "who is Theo Rivers?" on a
//    page that lists the site's people) is answered by the member gate's own proof: the full name on one card of a
//    repeated set under a people heading, the role from that same card, a former role NOT SURE. The answer reads
//    "Theo Rivers: Co-Founder and Board Advisor (listed on "Our Team", <where>)." A name one letter off is a
//    did-you-mean; a role only on another person's card, or the name only in a testimonial, is NOT SURE, never a guess.
//  - A give/show/find-me goal about something to read ("give me the latest post") only looks: it gets the Found line,
//    with "latest" claimed only when the list's dates prove it, never a "this test changes the site" judge. Things made
//    by asking ("give me a booking for 2") stay changes.
// Each trap has a GOOD twin, so neither rule can pass the suite by always saying NOT SURE.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-PQ1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { questionOf } from "../packages/scanner/src/tester/answer.ts";
import { itemAskOf } from "../packages/scanner/src/tester/found.ts";
import { cardByCode, effectFloor } from "../packages/scanner/src/tester/goalspec.ts";
import { goalAsks } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { lookOnly, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";

/** One person's card: a name heading, then the role line (none: the card gives no role). */
const person = (name: string, role?: string) => `<div class="person"><h3>${name}</h3>${role ? `<p>${role}</p>` : ""}<a href="/">Read more</a></div>`;
/** A grid of people's cards. */
const grid = (...cards: string[]) => `<div class="people">${cards.join("")}</div>`;
const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>.people{display:flex;gap:16px}.person,.quote{border:1px solid #ccc;padding:12px}</style></head><body><header><nav><a href="/">Home</a></nav></header><main>${body}</main></body></html>`;
/** A blog index: each [address, title, its card's date words, or none]. */
const blog = (posts: [string, string, string?][]) => `<h1>Blog</h1><ul>${posts.map(([href, title, when]) => `<li><a href="${href}">${title}</a>${when ? ` <span>${when}</span>` : ""}</li>`).join("")}</ul>`;
/** A blog index of cards, each a post's link, its category's link, its author and a time tag: each [address, title, category address, ISO date]. */
const cardBlog = (posts: [string, string, string, string][]) =>
  `<h1>Blog</h1><div class="grid">${posts.map(([href, title, category, at]) => `<article><a href="${href}">${title}</a><a href="${category}">${category.split("/").pop()}</a><footer><p>Theo Rivers</p><time datetime="${at}">${new Date(at).toDateString()}</time></footer></article>`).join("")}</div>`;
/** A post's own page. */
const post = (title: string) => page(title, `<article><h1>${title}</h1><p>Read the notes.</p></article>`);

const TEAM = grid(person("Theo Rivers", "Co-Founder and Board Advisor"), person("Robin Fairley", "Head of Design"), person("Alex Morgan", "Former Director"), person("Ada Carter"));
const PAGES: Record<string, string> = {
  "/team": page("Team", `<h1>Our Team</h1>${TEAM}`),
  "/reviews": page("Reviews", `<h1>About us</h1><p>We help small teams.</p><h2>What our clients say</h2><div class="people"><blockquote class="quote"><p>Great service, would use again.</p><strong>Theo Rivers</strong></blockquote><blockquote class="quote"><p>Quick and friendly.</p><strong>Robin Fairley</strong></blockquote></div>`),
  "/about": page("About", `<h1>About Acme</h1><p>Acme makes kettles. Theo Rivers started it in 2010.</p>`),
  "/blog": page("Blog", blog([["/blog/spring", "Spring release notes", "Nov 10, 2026"], ["/blog/winter", "Winter release notes", "Nov 26, 2026"]])),
  "/blog/spring": post("Spring release notes"),
  "/blog/winter": post("Winter release notes"),
  "/notes": page("Blog", blog([["/notes/one", "Our first note"], ["/notes/two", "Another note"]])),
  "/notes/one": post("Our first note"),
  "/cards": page("Blog", cardBlog([["/cards/release/two", "Release two", "/cards/release", "2026-11-26T10:00:00Z"], ["/cards/release/one", "Release one", "/cards/release", "2026-11-12T10:00:00Z"]])),
  "/cards/release/two": post("Release two"),
  "/mixed": page("Blog", cardBlog([["/mixed/release/two", "Release two", "/mixed/release", "2026-11-26T10:00:00Z"], ["/mixed/release/one", "Release one", "/mixed/release", "2026-11-12T10:00:00Z"], ["/mixed/news/office", "New office", "/mixed/news", "2026-11-28T10:00:00Z"]])),
  "/mixed/release/two": post("Release two"),
};
PAGES["/"] = page("Acme", `<h1>Acme</h1><ul>${["team", "reviews", "about"].map((k) => `<li><a href="/${k}">Open ${k}</a></li>`).join("")}</ul>`);

let site: Server;
let base = "";
let host = "";
let browser: Browser;
const dirs: string[] = [];
before(async () => {
  site = createServer((req, res) => {
    const html = req.method === "GET" ? PAGES[new URL(req.url ?? "/", "http://x").pathname] : undefined;
    if (html) res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
    else res.writeHead(404).end();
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

/** Runs `goal` from `start`, its one step pressing `press` and checked by `check`. */
async function run(goal: string, start: string, press: string, check: Check): Promise<TestResult> {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-pq1-"));
  dirs.push(dir);
  const { result } = await runTest({ url: `${base}${start}`, dir, browser, checkWaitMs: 1500, goal, brain: brain([{ title: `Press ${press}`, intent: `Click the ${press} link`, check }], press), noMedia: true, measuredOnly: true });
  return result;
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, miss: r.answerMiss, answer: r.answer?.text, found: r.found?.text, steps: r.steps.map((s) => [s.verdict, s.reason]) });
/** A NOT SURE with no answer, its miss saying `said`. */
function noAnswer(r: TestResult, said: RegExp) {
  assert.equal(r.verdict, "not_sure", why(r));
  assert.equal(r.answer, undefined, why(r));
  assert.match(r.answerMiss ?? "", said, why(r));
}

describe("PQ1 a person's role is answered from their own card on the site's list of people", { concurrency: 2 }, () => {
  it("GOOD the role question as asked, no possessive: the role from the same card, listed on the heading", async () => {
    const r = await run("what is theo rivers position in the company?", "/", "Open team", shows("Our Team"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.answer?.text, `Theo Rivers: Co-Founder and Board Advisor (listed on "Our Team", ${host}/team).`, why(r));
    assert.equal(r.answer?.item, "Our Team");
  });
  it("GOOD 'who is X' on a page that lists the site's people: the same answer", async () => {
    const r = await run("Who is Robin Fairley?", "/", "Open team", shows("Our Team"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.answer?.text, `Robin Fairley: Head of Design (listed on "Our Team", ${host}/team).`, why(r));
  });
  it("TRAP the person's card gives no role, other cards do: NOT SURE, never another person's role", async () => {
    const r = await run("what is ada carter's role?", "/", "Open team", shows("Our Team"));
    noAnswer(r, /^Couldn't confirm their role: "Ada Carter" is listed on "Our Team" on .+\/team, but their card gives no role$/);
  });
  it("TRAP the name only in a testimonial: NOT SURE, not on a team card", async () => {
    const r = await run("what is theo rivers' job title?", "/", "Open reviews", shows("About us"));
    noAnswer(r, /^Couldn't confirm their role: "theo rivers" is on .+\/reviews, but not on a card under a heading such as Team, Staff or Board$/);
  });
  it("TRAP a former role: NOT SURE, may be a role no longer held", async () => {
    const r = await run("What's Alex Morgan's position at the firm?", "/", "Open team", shows("Our Team"));
    noAnswer(r, /"Alex Morgan" is listed on "Our Team" on .+\/team, as "Former Director", which may be a role no longer held/);
  });
  it("TRAP a name one letter off: NOT SURE, did you mean, never the near name's role", async () => {
    const r = await run("what is robin fairly's role in the company?", "/", "Open team", shows("Our Team"));
    noAnswer(r, /^Couldn't confirm their role: no one named "robin fairly" is listed on "Our Team" on .+\/team; it lists "Robin Fairley" \(Head of Design\): did you mean "Robin Fairley"\?$/);
  });
  it("TRAP 'who is X' on a page that lists no one: not answered from cards, read like any fact (no AI here: NOT SURE)", async () => {
    const r = await run("who is theo rivers?", "/", "Open about", shows("About Acme"));
    noAnswer(r, /no AI to read the answer/);
  });
});

describe("PQ1 a give-me goal about something to read only looks, and claims latest only when proven", { concurrency: 2 }, () => {
  it("GOOD 'give me the latest post' on a dated blog index, then the post: PASS with the Found line, latest by date", async () => {
    const r = await run("give me the latest post", "/blog", "Winter release notes", shows("Winter release notes"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.found?.text, `Found: "Winter release notes": ${base}/blog/winter. Latest: the newest date of the 2 on the list it was opened from.`, why(r));
  });
  it("TRAP the first post of a dated index that isn't the newest: NOT SURE, not proven latest", async () => {
    const r = await run("give me the latest post", "/blog", "Spring release notes", shows("Spring release notes"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /can't show it's the latest: it was the first one shown under "Blog"/, why(r));
  });
  it("TRAP an undated list: the first one shown, not proven latest: NOT SURE", async () => {
    const r = await run("give me the latest post", "/notes", "Our first note", shows("Our first note"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.equal(r.found, undefined, why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /can't show it's the latest: it was the first one shown under "Blog", and that list wasn't seen sorted newest first, nor do its dates show it's the newest/, why(r));
  });
  it("GOOD post cards that hold a category link and an author: each card's own time tag is read, latest by date", async () => {
    const r = await run("give me the latest post", "/cards", "Release two", shows("Release two"));
    assert.equal(r.verdict, "pass", why(r));
    assert.equal(r.found?.text, `Found: "Release two": ${base}/cards/release/two. Latest: the newest date of the 2 on the list it was opened from.`, why(r));
  });
  it("TRAP the newest release, but a newer post of another kind on the same list: NOT SURE, not proven latest", async () => {
    const r = await run("give me the latest post", "/mixed", "Release two", shows("Release two"));
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(r.steps.at(-1)?.reason ?? "", /can't show it's the latest/, why(r));
  });
  it("the goal's words: a look-only find, never a change or a save", () => {
    for (const g of ["give me the latest post", "find me the newest blog post", "show me the latest release", "get me the newest review", "give me the latest Node.js release"]) {
      assert.deepEqual(goalAsks(g), { saves: false, changes: false }, g);
      assert.equal(effectFloor(g), "look", g);
      assert.equal(cardByCode(g, "example.com").effect, "look", g);
      assert.equal(itemAskOf(g)?.latest, true, g);
      assert.equal(lookOnly(g, { proofOn: false, asks: true }), true, g);
    }
  });
  it("UNCHANGED things made by asking, or a doing after the find, stay changes", () => {
    assert.equal(itemAskOf("give me a booking for 2"), undefined);
    assert.equal(goalAsks("give me a booking for 2").changes, true);
    assert.equal(itemAskOf("find me one and add it to the basket"), undefined);
    assert.equal(itemAskOf("get me a quote"), undefined);
    assert.equal(goalAsks("show me how to post a comment").saves, true);
    assert.equal(effectFloor("give me the latest post and comment on it"), "write");
    assert.equal(goalAsks("post a comment saying hello").saves, true);
  });
  it("the role questions read as role questions; a thing's 'what does it do' and a market position never", () => {
    assert.deepEqual(questionOf("what is theo rivers position in the company?")?.member, { name: "theo rivers", asks: "role" });
    assert.equal(questionOf("what is theo rivers position in the company?")?.yesno, undefined);
    assert.deepEqual(questionOf("who is Theo Rivers?")?.whoIs, { name: "Theo Rivers", asks: "role" });
    assert.equal(questionOf("who is Theo Rivers?")?.member, undefined);
    for (const g of ["what does dark mode do?", "what is the page title?", "what is acme's position in the market?", "who is the ceo?", "what is my role?"]) {
      assert.equal(questionOf(g)?.member, undefined, g);
      assert.equal(questionOf(g)?.whoIs, undefined, g);
    }
  });
});
