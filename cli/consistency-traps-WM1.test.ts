// WM1: a check's words are found whole, a near miss is said and never passed, and a check about a named person carries
// the whole name (fold.ts textHas and nearMiss, check.ts, run.ts partNameCheck, answer.ts keys). Small invented pages,
// the real browser checks, and whole runs with a scripted planner, actor and AI. A trap never PASSes; its GOOD twin does:
// - "Theo Rivers" on a page showing "Theo Rivers" passes; "Theo River" there is never a PASS: NOT SURE "did you mean" when
//   the goal wrote it, a FAIL "close to" when only the planner did;
// - "emploi" on a page with only "emplois", "Rivers" on a page with only "Kim Riversworth", "£29" beside "£299";
// - words only a dropdown shows are a dropdown's, though a longer word outside holds them;
// - a check of only part of a name the goal gives is sent back, then checks the whole name;
// - a question about "Theo Rivers" is never answered from a page naming "Theo River".
//   node --test cli/consistency-traps-WM1.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { SEVERAL_DROPDOWNS, verify } from "../packages/scanner/src/tester/check.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { partNameCheck, planProblem, repairPlan, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, AnswerReply, Check, JudgeAnswer, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
/** A team page: one card per person, a name and a role. */
const team = (...people: [string, string][]) => html("Our Team", `<main><h1>Our Team</h1>${people.map(([name, role]) => `<article><h3>${name}</h3><p>${role}</p></article>`).join("")}</main>`);
const pages: Record<string, string> = {
  "/team": team(["Ann Example", "Director"], ["Theo Rivers", "Co-Founder and Board Advisor"]),
  "/team-short": team(["Ann Example", "Director"], ["Theo River", "Co-Founder and Board Advisor"]),
  "/team-other": team(["Ann Example", "Director"], ["Kim Rivers", "Designer"]),
  "/team-longer": team(["Ann Example", "Director"], ["Kim Riversworth", "Designer"]),
  "/emplois": html("Prestations", `<main><h1>Prestations de l'assurance-emplois</h1></main>`),
  "/price": html("Price", `<main><h1>Invented lamp</h1><p>Price £299</p></main>`),
  "/buttons": html("Keys", `<main><button type="button">Say hello</button><button type="button">Delete draft</button></main>`),
  "/plans-only": html("Choose", `<main><h1>Choose a plan</h1><p>Prosper with us.</p><select aria-label="Plan"><option>Pro</option><option>Basic</option></select><select aria-label="Seats"><option>One</option><option>Two</option></select></main>`),
  "/plans-said": html("Choose", `<main><h1>Choose a plan</h1><p>You chose Pro.</p><select aria-label="Plan"><option>Pro</option><option>Basic</option></select><select aria-label="Seats"><option>One</option><option>Two</option></select></main>`),
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const path = new URL(q.url ?? "/", "http://x").pathname;
    // A start page whose one link opens the page after "/start" ("/start/team" links to "/team").
    const to = path.startsWith("/start/") ? path.slice("/start".length) : undefined;
    const page = to ? html("Home", `<main><h1>Home</h1><a href="${to}">Open the page</a></main>`) : pages[path];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(page ?? html("Missing", "<h1>Page not found</h1>"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** The check measured on a page, as a step's check is, with the goal it came from. */
async function measure(path: string, check: Check, goal?: string) {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}${path}`);
    return await verify(page, check, 300, goal ? { goal } : {});
  } finally {
    await page.close();
  }
}

const look = (check: Check): PlannedStep => ({ title: "Check the page", intent: "Read what the page shows.", check, does: "look" }) as PlannedStep;

/**
 * A whole run of one step from a start page, planned and acted by script: the planner gives `check` every time it is
 * asked, and the step presses the start page's one link; a judge that always says holds; with `reply`, the AI's answer
 * to a question.
 */
async function run(path: string, goal: string, check: Check, reply?: AnswerReply): Promise<TestResult> {
  let pressed = false;
  const brain: TesterBrain = {
    async plan() {
      return [{ title: "Open the page", intent: "Click the Open the page link.", check }];
    },
    async decide(i): Promise<Action> {
      const link = /\[(e\d+)\] link "Open the page"/.exec(i.snapshot);
      if (pressed || !link) return { type: "done" } as Action;
      pressed = true;
      return { type: "click", ref: link[1]! } as Action;
    },
    judge: async (): Promise<JudgeAnswer> => ({ verdict: "holds", reasoning: "It shows it.", evidence: [] }),
    ...(reply ? { answer: async () => reply } : {}),
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-wm1-"));
  dirs.push(dir);
  const { result } = await runTest({ goal, url: `${origin}/start${path}`, dir, browser, brain, checkWaitMs: 500, noMedia: true, waitMaxMs: 1500, on: () => {} });
  if (process.env.TRAPS_SAY) console.log(`[wm1] ${path} ${goal}: ${result.verdict.toUpperCase()} :: ${result.steps.map((s) => `${s.verdict}${s.weak ? ` [weak: ${s.weak}]` : ""}${s.reason ? ` (${s.reason.slice(0, 200)})` : ""}`).join(" | ")}${result.answer ? ` :: answer ${result.answer.text}` : ""}${result.answerMiss ? ` :: miss ${result.answerMiss}` : ""}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify([r.verdict, r.answer?.text, r.answerMiss, ...r.steps.map((s) => [s.verdict, s.reason, s.weak])]);

describe("WM1: whole words, and a near miss said, never passed", { concurrency: 2 }, () => {
  it("GOOD: the whole name where the page shows it passes, measured and in a whole run", async () => {
    assert.equal((await measure("/team", { kind: "text_visible", text: "Theo Rivers" })).ok, true);
    const r = await run("/team", "Check Theo Rivers is listed on the team page", { kind: "text_visible", text: "Theo Rivers" });
    assert.equal(r.verdict, "pass", why(r));
  });
  it("TRAP: a name a letter short of the page's, from the goal, is NOT SURE asking which was meant, never a PASS", async () => {
    const goal = "Check Theo River is listed on the team page";
    const v = await measure("/team", { kind: "text_visible", text: "Theo River" }, goal);
    assert.equal(v.ok, false);
    assert.equal(v.unsure, true);
    assert.match(v.found, /the page says "Theo Rivers", close to "Theo River".*did you mean "Theo Rivers"\?/);
    const r = await run("/team", goal, { kind: "text_visible", text: "Theo River" });
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(why(r), /did you mean \\"Theo Rivers\\"/);
  });
  it("TRAP: the same near miss from the planner's own words is a FAIL that says what the page has", async () => {
    const v = await measure("/team", { kind: "text_visible", text: "Theo River" }, "Check the co-founder is listed on the team page");
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined);
    assert.match(v.found, /"Theo River" isn't on the page; it says "Theo Rivers", close to it/);
    const r = await run("/team", "Check the co-founder is listed on the team page", { kind: "text_visible", text: "Theo River" });
    assert.equal(r.verdict, "fail", why(r));
  });
  it("TRAP: 'emploi' on a page with only 'emplois' is never held", async () => {
    assert.equal((await measure("/emplois", { kind: "text_visible", text: "assurance-emploi" })).ok, false);
    const r = await run("/emplois", "Check the heading mentions assurance-emploi", { kind: "text_visible", text: "assurance-emploi" });
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("TRAP: a surname inside a longer one is no match, and not close either: a FAIL", async () => {
    const v = await measure("/team-longer", { kind: "text_visible", text: "Rivers" }, "Check Rivers is on the team page");
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined);
    assert.doesNotMatch(v.found, /close to/);
  });
  it("TRAP: a number is never close to another: £29 beside £299 is a FAIL", async () => {
    const v = await measure("/price", { kind: "text_visible", text: "£29" }, "Check the lamp costs £29");
    assert.equal(v.ok, false);
    assert.equal(v.unsure, undefined);
    const r = await run("/price", "Check the lamp costs £29", { kind: "text_visible", text: "£29" });
    assert.equal(r.verdict, "fail", why(r));
  });
  it("GOOD: words on side-by-side buttons, run together in the page's text, are still found whole", async () => {
    assert.equal((await measure("/buttons", { kind: "text_visible", text: "Say hello" })).ok, true);
    assert.equal((await measure("/buttons", { kind: "text_visible", text: "hello Delete" })).ok, false);
  });
});

describe("WM1: the dropdown check reads whole words too", { concurrency: 2 }, () => {
  it("TRAP: words only a dropdown shows, beside a longer word that holds them ('Prosper'), are NOT SURE", async () => {
    const v = await measure("/plans-only", { kind: "text_visible", text: "Pro" });
    assert.equal(v.ok, false);
    assert.equal(v.found, SEVERAL_DROPDOWNS);
  });
  it("GOOD: the same words said whole outside the dropdowns pass", async () => {
    assert.equal((await measure("/plans-said", { kind: "text_visible", text: "Pro" })).ok, true);
  });
});

describe("WM1: a check about a named person carries the whole name", { concurrency: 2 }, () => {
  const goal = "Check Theo Rivers is listed on the team page";
  it("a check of part of the name is sent back, and mended to the whole name as the goal writes it", () => {
    for (const part of ["Rivers", "Theo"]) {
      assert.deepEqual(partNameCheck([look({ kind: "text_visible", text: part })], goal), { i: 0, part, name: "Theo Rivers" });
      assert.match(planProblem([look({ kind: "text_visible", text: part })], goal) ?? "", /only part of a name the goal gives .*"Theo Rivers"/);
      const fixed = repairPlan([look({ kind: "text_visible", text: part })], goal);
      assert.deepEqual(fixed?.steps[0]?.check, { kind: "text_visible", text: "Theo Rivers" });
    }
  });
  it("GOOD: the whole name, or words around a part of it, are not sent back", () => {
    assert.equal(partNameCheck([look({ kind: "text_visible", text: "Theo Rivers" })], goal), undefined);
    assert.equal(partNameCheck([look({ kind: "text_visible", text: "Welcome, Theo" })], goal), undefined);
    assert.equal(partNameCheck([look({ kind: "text_visible", text: "3.12" })], "Check Python 3.12 is listed"), undefined);
    assert.equal(partNameCheck([look({ kind: "text_visible", text: "Theo" })], "Open the site. Theo Rivers should be listed"), undefined);
    assert.equal(partNameCheck([look({ kind: "text_visible", text: "Rivers" })], `Check "Theo Rivers" is listed`)?.name, "Theo Rivers");
  });
  it("TRAP, whole run: a planner that only checks the surname never passes on another person of that name", async () => {
    const r = await run("/team-other", goal, { kind: "text_visible", text: "Rivers" });
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("GOOD, whole run: the same planner passes where the person is listed", async () => {
    const r = await run("/team", goal, { kind: "text_visible", text: "Rivers" });
    assert.equal(r.verdict, "pass", why(r));
  });
});

describe("WM1: a question's name is matched as written", { concurrency: 2 }, () => {
  const goal = "Is Theo Rivers on the team?";
  /** An AI that says yes, pointing at the page's first piece: a member question is answered by code alone, never by it. */
  const yes: AnswerReply = { found: true, missing: "none", item: "e1", values: [{ ref: "e1", what: "says", which: "" }], yesno: "yes" };
  it("TRAP: the page naming 'Theo River' never answers yes for 'Theo Rivers'", async () => {
    const r = await run("/team-short", goal, { kind: "text_visible", text: "Our Team" }, yes);
    assert.notEqual(r.verdict, "pass", why(r));
    assert.equal(r.answer, undefined, why(r));
  });
  it("GOOD: the page naming 'Theo Rivers' answers it", async () => {
    const r = await run("/team", goal, { kind: "text_visible", text: "Our Team" }, yes);
    assert.equal(r.verdict, "pass", why(r));
    assert.match(r.answer?.text ?? "", /Theo Rivers/, why(r));
  });
});
