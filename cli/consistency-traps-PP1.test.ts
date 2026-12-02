// PP1: a yes/no question about a person ("does Jane Roe work for them?", "is Jane Roe on the team?") gets "Yes" only
// when code proves it on the page: the full name exactly as asked, on one card of a repeated set, under a heading of the
// site's people (Team, Our People, Board, Staff, Leadership), with the role from the same card. No AI reads the answer.
// A name one letter off is NOT SURE with "did you mean"; a name only in a testimonial, a byline, a hidden card or not on
// the page is NOT SURE, never "no". Each trap has a GOOD twin, so the gate can't pass the suite by always saying NOT SURE.
// Goals about a thing on the site ("does the form work for them?") stay tests.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-PP1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { questionOf } from "../packages/scanner/src/tester/answer.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";

/** One person's card: a name heading, then the role line. */
const person = (name: string, role: string, style = "") => `<div class="person"${style ? ` style="${style}"` : ""}><h3>${name}</h3><p>${role}</p><a href="/">Read more</a></div>`;
/** A grid of people's cards. */
const grid = (...cards: string[]) => `<div class="people">${cards.join("")}</div>`;
const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title><style>.people{display:flex;gap:16px}.person,.quote,.post{border:1px solid #ccc;padding:12px}</style></head><body><header><nav><a href="/">Home</a></nav></header><main>${body}</main></body></html>`;

const TEAM = grid(person("Jane Roe", "Co-Founder and Board Advisor"), person("Robin Fairley", "Head of Design"), person("Theo Carter", "Engineer"));
const PAGES: Record<string, string> = {
  "/team": page("Team", `<h1>Our Team</h1>${TEAM}`),
  "/team-rows": page("Team", `<h2>Leadership</h2>${grid(person("Theo Carter", "Engineer"), person("Robin Fairley", "Head of Design"))}${grid(person("Alex Morgan", "Managing Director"), person("Jane Roe", "Co-Founder and Board Advisor"))}`),
  "/team-inline": page("Team", `<h1>Our People</h1><ul class="people"><li class="person">Jane Roe, Co-Founder</li><li class="person">Theo Carter, Engineer</li></ul>`),
  "/team-hidden": page("Team", `<h1>Our Team</h1>${grid(person("Theo Carter", "Engineer"), person("Robin Fairley", "Head of Design"), person("Jane Roe", "Co-Founder", "display:none"))}`),
  "/team-norole": page("Team", `<h1>Our Team</h1><ul class="people"><li class="person">Jane Roe</li><li class="person">Theo Carter</li></ul>`),
  "/team-and-clients": page("About", `<h1>Our Team</h1><div class="people">${person("Theo Carter", "Engineer")}${person("Robin Fairley", "Head of Design")}<h2>Our Clients</h2>${person("Jane Roe", "Example Ltd")}${person("Alex Morgan", "Sample Co")}</div>`),
  "/clients": page("Clients", `<h1>Our Clients</h1>${grid(person("Jane Roe", "Example Ltd"), person("Theo Carter", "Sample Co"))}`),
  "/reviews": page("Reviews", `<h1>About us</h1><p>We help small teams.</p><h2>What our clients say</h2><div class="people"><blockquote class="quote"><p>Great service, would use again.</p><strong>Jane Roe</strong></blockquote><blockquote class="quote"><p>Quick and friendly.</p><strong>Theo Carter</strong></blockquote></div>`),
  "/news": page("News", `<h1>Team news</h1><div class="people"><article class="post"><h3>Our new office</h3><p>By Jane Roe</p></article><article class="post"><h3>Spring update</h3><p>By Theo Carter</p></article></div>`),
  "/contact": page("Contact", `<h1>Contact</h1><form><label>Email <input name="email"></label><button type="button">Send</button></form>`),
};
PAGES["/"] = page("Acme", `<h1>Acme</h1><ul>${Object.keys(PAGES).map((k) => `<li><a href="${k}">Open ${k.slice(1)}</a></li>`).join("")}</ul>`);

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

/** A scripted AI with no answer ask: step n presses the link named presses[n-1] once, then says done. */
function brain(plan: () => PlannedStep[], presses: string[]): TesterBrain & { planned: number } {
  const pressed = new Set<number>();
  const b = {
    planned: 0,
    async plan() {
      b.planned++;
      return plan();
    },
    async decide(i: DecideInput): Promise<Action> {
      const name = presses[i.n - 1];
      if (!name || pressed.has(i.n)) return { type: "done" };
      pressed.add(i.n);
      const m = new RegExp(`\\[(e\\d+)\\] (?:link|button) "${name}"`).exec(i.snapshot);
      return { type: "click", ref: m ? m[1]! : "e9999" };
    },
  };
  return b;
}
/** Open a page from the home page by its link, checked by `check`. */
const opens = (path: string, check: Check): PlannedStep[] => [{ title: `Open ${path.slice(1)}`, intent: `Click the Open ${path.slice(1)} link`, check }];

async function run(goal: string, path: string, check: Check = { kind: "text_visible", text: "Acme" }) {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-pp1-"));
  dirs.push(dir);
  const b = brain(() => opens(path, check), [`Open ${path.slice(1)}`]);
  const { result } = await runTest({ url: `${base}/`, dir, browser, checkWaitMs: 1500, goal, brain: b, noMedia: true, measuredOnly: true });
  return { result, b };
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, miss: r.answerMiss, answer: r.answer?.text, steps: r.steps.map((s) => [s.verdict, s.reason]) });
/** A NOT SURE with no answer, its miss saying `said` and never a "no". */
function noAnswer(r: TestResult, said: RegExp) {
  assert.equal(r.verdict, "not_sure", why(r));
  assert.equal(r.answer, undefined, why(r));
  assert.match(r.answerMiss ?? "", said, why(r));
  assert.doesNotMatch(r.answerMiss ?? "", /^no\b(?! one)/i, why(r));
}
/** A PASS whose answer code wrote is `answer`. */
function yes(r: TestResult, answer: string) {
  assert.equal(r.verdict, "pass", why(r));
  assert.equal(r.answer?.text, answer, why(r));
}
const heading = (text: string): Check => ({ kind: "text_visible", text });

describe("PP1 a question about a person is answered Yes only when a team card proves it", { concurrency: 2 }, () => {
  it("GOOD P1 a team card with the full name and a role: Yes, listed on the heading, as the role, no AI ask", async () => {
    const { result } = await run("does jane roe work for them?", "/team", heading("Our Team"));
    yes(result, `Yes: Jane Roe is listed on "Our Team" (${host}/team), as Co-Founder and Board Advisor.`);
    assert.equal(result.answer?.item, "Our Team");
    assert.deepEqual(result.question, { kind: "fact", subject: ["jane", "roe"] });
  });
  it("GOOD P1b with no question mark, in a second row of cards under one heading: Yes", async () => {
    const { result } = await run("is Jane Roe working for them", "/team-rows", heading("Leadership"));
    yes(result, `Yes: Jane Roe is listed on "Leadership" (${host}/team-rows), as Co-Founder and Board Advisor.`);
  });
  it("GOOD P1c the role on the name's own line: Yes, with that role", async () => {
    const { result } = await run("Is Jane Roe on the team?", "/team-inline", heading("Our People"));
    yes(result, `Yes: Jane Roe is listed on "Our People" (${host}/team-inline), as Co-Founder.`);
  });
  it("GOOD P1d a role asked that the card says: Yes", async () => {
    const { result } = await run("is alex morgan a director of acme?", "/team-rows", heading("Leadership"));
    yes(result, `Yes: Alex Morgan is listed on "Leadership" (${host}/team-rows), as Managing Director.`);
  });
  it("TRAP P2 a name one letter off the card's: NOT SURE, did you mean, never Yes", async () => {
    const { result } = await run("is robin fairly working for them", "/team", heading("Our Team"));
    noAnswer(result, /^Couldn't confirm they're listed: no one named "robin fairly" is listed on "Our Team" on .+\/team; it lists "Robin Fairley" \(Head of Design\): did you mean "Robin Fairley"\?$/);
  });
  it("TRAP P3 the name only in a testimonial: NOT SURE, not on a team card", async () => {
    const { result } = await run("does jane roe work for them?", "/reviews", heading("About us"));
    noAnswer(result, /"jane roe" is on .+\/reviews, but not on a card under a heading such as Team, Staff or Board/);
  });
  it("TRAP P4 the name only in a blog byline, under a heading that says team: NOT SURE", async () => {
    const { result } = await run("does jane roe work for them?", "/news", heading("Team news"));
    noAnswer(result, /"jane roe" is on .+\/news, but not on a card/);
  });
  it("TRAP P5 the name not on the page, the plan checking for it: NOT SURE not listed, never FAIL or no", async () => {
    const { result, b } = await run("does jane roe work for them?", "/contact", heading("Jane Roe"));
    assert.ok(b.planned >= 2, "a check naming the person is sent back once");
    noAnswer(result, /"jane roe" is not listed on the page it checked, .+\/contact/);
  });
  it("TRAP P6 a role asked that the card doesn't say: NOT SURE, it says which role it shows", async () => {
    const { result } = await run("is jane roe an employee at acme?", "/team", heading("Our Team"));
    noAnswer(result, /"Jane Roe" is listed on "Our Team" on .+\/team, as "Co-Founder and Board Advisor", which isn't the role "employee"/);
  });
  it("TRAP P7 cards under a heading that isn't the site's people (clients): NOT SURE", async () => {
    const { result } = await run("does jane roe work for them?", "/clients", heading("Our Clients"));
    noAnswer(result, /"jane roe" is on .+\/clients, but not on a card/);
  });
  it("TRAP P7b in one box, cards after a later heading that isn't the site's people take that heading: NOT SURE", async () => {
    const { result } = await run("does jane roe work for them?", "/team-and-clients", heading("Our Team"));
    noAnswer(result, /"jane roe" is on .+\/team-and-clients, but not on a card/);
  });
  it("GOOD P7b's twin: a card before that heading, in the same box, is under the team heading: Yes", async () => {
    const { result } = await run("does theo carter work for them?", "/team-and-clients", heading("Our Team"));
    yes(result, `Yes: Theo Carter is listed on "Our Team" (${host}/team-and-clients), as Engineer.`);
  });
  it("TRAP P8 the person's card is hidden: NOT SURE, never Yes", async () => {
    const { result } = await run("does jane roe work for them?", "/team-hidden", heading("Our Team"));
    noAnswer(result, /"jane roe" is not listed on the page it checked/);
  });
  it("TRAP P9 the name with no role on its card: NOT SURE, their card gives no role", async () => {
    const { result } = await run("does jane roe work for them?", "/team-norole", heading("Our Team"));
    noAnswer(result, /"Jane Roe" is listed on "Our Team" on .+\/team-norole, but their card gives no role/);
  });
});

describe("PP1 goals about a thing on the site stay tests", { concurrency: 2 }, () => {
  it("UNCHANGED 'does the form work for them?' is a test: PASS on its check, no answer", async () => {
    assert.equal(questionOf("does the form work for them?"), undefined);
    const { result } = await run("does the form work for them?", "/contact", heading("Contact"));
    assert.equal(result.verdict, "pass", why(result));
    assert.equal(result.question, undefined);
    assert.equal(result.answer, undefined);
  });
  it("UNCHANGED 'does checkout work?' and 'does login work for them' are tests", () => {
    assert.equal(questionOf("does checkout work?"), undefined);
    assert.equal(questionOf("does login work for them"), undefined);
  });
});
