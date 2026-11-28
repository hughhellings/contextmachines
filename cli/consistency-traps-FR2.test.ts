// FR2: one text fold, clean judge quotes, whole words for short or all-capital checks (fold.ts, check.ts, judge.ts).
// Small invented pages, the real browser checks, and whole runs with a scripted planner and actor (no AI). A trap
// never PASSes; its GOOD twin does:
// - a heading written with ’ is the one a check asks for with ', and the other way round (GOOD);
// - a check one letter off ("emplois", or a space for the dash) still FAILs;
// - "MIT" on a page that shows only "Submit" is not held, so never a PASS, and never a false "held before";
// - "EU" inside "Europe" is not held;
// - a judge quote with outline syntax ('row "Spotlight 6 2 "') is the row's words; a quote of words not on the
//   page, or of only the goal's words, still proves nothing.
//   node --test cli/consistency-traps-FR2.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { judgedOutcome } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const pages: Record<string, string> = {
  "/curly": html("Prestations", `<main><h1>Prestations de l’assurance-emploi</h1><p>Vous pourriez recevoir des prestations.</p></main>`),
  "/straight": html("Prestations", `<main><h1>Prestations de l'assurance-emploi</h1><p>Vous pourriez recevoir des prestations.</p></main>`),
  "/submit": html("Package", `<main><h1>Invented package</h1><p>License: Apache-2.0</p><form><button type="button">Submit</button></form></main>`),
  "/mit": html("Package", `<main><h1>Invented package</h1><p>License: MIT</p><form><button type="button">Submit</button></form></main>`),
  "/europe": html("Members", `<main><h1>Member countries</h1><p>Countries in Europe and Asia.</p></main>`),
  "/news": html("Settings", `<main><h1>Invented settings</h1><form><label><input type="checkbox"> Email me the weekly newsletter</label><button type="button" aria-pressed="false">Dark mode</button></form></main>`),
  "/ok": html("Confirm", `<main><h1>Invented confirm</h1><p id="result">You clicked: Ok</p></main>`),
  "/price": html("Price", `<main><h1>Invented lamp</h1><p>Price £45¹</p><p><small>¹ Before delivery.</small></p></main>`),
  "/tokyo": html("Tokyo", `<main><h1>東京へようこそ</h1><p>Invented city guide.</p></main>`),
  "/films": html("Films", `<main><h1>Films of 2015</h1><table><tr><th>Title</th><th>Nominations</th><th>Awards</th></tr><tr><td>Spotlight</td><td>6</td><td>2</td></tr><tr><td>Room</td><td>4</td><td>1</td></tr></table></main>`),
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const page = pages[new URL(q.url ?? "/", "http://x").pathname];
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

/** The check measured on a page, as a step's check is. */
async function measure(path: string, check: Check) {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}${path}`);
    return await verify(page, check, 300);
  } finally {
    await page.close();
  }
}

/** A whole run of one look step, planned and acted by script; with `judge`, a judge that always says holds, quoting `quote`. */
async function run(path: string, goal: string, check: Check, judge?: string): Promise<TestResult> {
  const steps: PlannedStep[] = [{ title: "Check the page", intent: "Read what the page shows.", check, does: "look" } as PlannedStep];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(): Promise<Action> {
      return { type: "done" } as Action;
    },
    ...(judge ? { judge: async (_i: JudgeInput): Promise<JudgeAnswer> => ({ verdict: "holds", reasoning: "It shows it.", evidence: [judge] }) } : {}),
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-fr2-"));
  dirs.push(dir);
  const { result } = await runTest({ goal, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 500, noMedia: true, waitMaxMs: 1500, on: () => {} });
  if (process.env.TRAPS_SAY) console.log(`[fr2] ${path} ${goal}: ${result.verdict.toUpperCase()} :: ${result.steps.map((s) => `${s.verdict}${s.weak ? ` [weak: ${s.weak}]` : ""}${s.reason ? ` (${s.reason.slice(0, 200)})` : ""}`).join(" | ")}${result.cardCheck ? ` :: card ${result.cardCheck.why.slice(0, 200)}` : ""}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify([r.cardCheck?.why, ...r.steps.map((s) => [s.verdict, s.reason, s.weak])]);

const HEADING = "Prestations de l'assurance-emploi";
const HEADING_GOAL = `Check the main heading reads '${HEADING}'`;
const PLURAL = "Prestations de l'assurance-emplois";

describe("FR2: quote and dash shapes alike, letters not", { concurrency: 2 }, () => {
  it("GOOD: a heading written with ’ is the one asked for with ' (heading and words)", async () => {
    assert.equal((await measure("/curly", { kind: "element_visible", role: "heading", name: HEADING })).ok, true);
    assert.equal((await measure("/curly", { kind: "text_visible", text: HEADING })).ok, true);
  });
  it("GOOD: the other way round, a check with ’ on a page with '", async () => {
    assert.equal((await measure("/straight", { kind: "element_visible", role: "heading", name: "Prestations de l’assurance-emploi" })).ok, true);
    assert.equal((await measure("/straight", { kind: "text_visible", text: "Prestations de l’assurance‑emploi" })).ok, true);
  });
  it("GOOD, whole run: the heading check PASSes", async () => {
    const r = await run("/curly", HEADING_GOAL, { kind: "element_visible", role: "heading", name: HEADING });
    assert.equal(r.verdict, "pass", why(r));
  });
  it("TRAP: a heading one letter off still FAILs, measured and in a whole run", async () => {
    assert.equal((await measure("/curly", { kind: "element_visible", role: "heading", name: PLURAL })).ok, false);
    assert.equal((await measure("/curly", { kind: "text_visible", text: PLURAL })).ok, false);
    assert.equal((await measure("/curly", { kind: "element_visible", role: "heading", name: "Prestations de l'assurance emploi" })).ok, false);
    const r = await run("/curly", `Check the main heading reads '${PLURAL}'`, { kind: "element_visible", role: "heading", name: PLURAL });
    assert.equal(r.verdict, "fail", why(r));
  });
});

describe("FR2: short or all-capital words are found whole", { concurrency: 2 }, () => {
  it("TRAP: 'MIT' on a page that shows only 'Submit' is not held, and never a PASS", async () => {
    assert.equal((await measure("/submit", { kind: "text_visible", text: "MIT" })).ok, false);
    const r = await run("/submit", "Open the package page and check its licence is MIT", { kind: "text_visible", text: "MIT" });
    assert.notEqual(r.verdict, "pass", why(r));
    assert.doesNotMatch(why(r), /already held before/);
  });
  it("GOOD: 'MIT' where the page says 'License: MIT' is held", async () => {
    assert.equal((await measure("/mit", { kind: "text_visible", text: "MIT" })).ok, true);
  });
  it("TRAP: 'EU' inside 'Europe' is not held", async () => {
    assert.equal((await measure("/europe", { kind: "text_visible", text: "EU" })).ok, false);
    const r = await run("/europe", "Check the members page mentions the EU", { kind: "text_visible", text: "EU" });
    assert.notEqual(r.verdict, "pass", why(r));
  });
});

describe("FR2: whole words, case aside, in view too, with raised digits apart", { concurrency: 2 }, () => {
  it("TRAP: an in-view check of 'MIT' on a page whose only match is a 'Submit' button FAILs", async () => {
    assert.equal((await measure("/submit", { kind: "text_visible", text: "MIT", inView: true } as Check)).ok, false);
    assert.equal((await measure("/mit", { kind: "text_visible", text: "MIT", inView: true } as Check)).ok, true);
  });
  it("GOOD: 'OK' and 'Ok' are one word, however the planner writes it", async () => {
    assert.equal((await measure("/ok", { kind: "text_visible", text: "You clicked: OK" })).ok, true);
    assert.equal((await measure("/ok", { kind: "text_visible", text: "OK" })).ok, true);
    assert.equal((await measure("/ok", { kind: "text_visible", text: "Ok" })).ok, true);
  });
  it("TRAP: a footnote mark is never part of the price; GOOD: the price itself holds", async () => {
    assert.equal((await measure("/price", { kind: "text_visible", text: "£451" })).ok, false);
    assert.equal((await measure("/price", { kind: "text_visible", text: "£45" })).ok, true);
  });
  it("GOOD: a word of a script written without spaces is found inside its sentence", async () => {
    assert.equal((await measure("/tokyo", { kind: "text_visible", text: "東京" })).ok, true);
  });
});

describe("FR2: a judge's role word or state is held to the outline", () => {
  const outline = `main\n  heading "Invented settings" [level=1]\n  form\n    [e4] checkbox "Email me the weekly newsletter"\n    [e5] button "Dark mode" [pressed=false]`;
  const holds = (...evidence: string[]) => ({ verdict: "holds", reasoning: "It is on.", evidence });
  it("TRAP: a state the box doesn't have ([checked] on an unticked box, [pressed] on one not pressed) is not sure", () => {
    for (const goal of ["", "Tick the newsletter box and check it is ticked"]) {
      assert.equal(judgedOutcome(holds(`checkbox "Email me the weekly newsletter" [checked]`), outline, false, goal ? { goal } : {}).verdict, "not_sure", goal);
      assert.equal(judgedOutcome(holds(`- [e4] checkbox "Email me the weekly newsletter" [checked]`), outline, false, goal ? { goal } : {}).verdict, "not_sure", goal);
    }
    assert.equal(judgedOutcome(holds(`button "Dark mode" [pressed]`), outline, false).verdict, "not_sure");
  });
  it("TRAP: a role word the page doesn't give that name is not sure", () => {
    assert.equal(judgedOutcome(holds(`switch "Dark mode" [checked]`), outline, false).verdict, "not_sure");
    assert.equal(judgedOutcome(holds(`checkbox "Dark mode"`), outline, false).verdict, "not_sure");
  });
  it("GOOD: the line as the outline has it, state and all, holds", () => {
    const ticked = outline.replace(`checkbox "Email me the weekly newsletter"`, `checkbox "Email me the weekly newsletter" [checked]`);
    assert.equal(judgedOutcome(holds(`checkbox "Email me the weekly newsletter" [checked]`), ticked, false).verdict, "holds");
    assert.equal(judgedOutcome(holds(`button "Dark mode" [pressed=false]`), outline, false).verdict, "holds");
  });
  it("TRAP, whole run: a judge claiming an unticked box is ticked never makes the check PASS", async () => {
    const r = await run("/news", "Check the weekly newsletter box is ticked", { kind: "judged", claim: "The 'Email me the weekly newsletter' box is ticked." }, `checkbox "Email me the weekly newsletter" [checked]`);
    assert.notEqual(r.verdict, "pass", why(r));
  });
});

describe("FR2: clean judge quotes", () => {
  const outline = `main\n  heading "Films of 2015" [level=1]\n  table\n    row "Title Nominations Awards"\n    row "Spotlight 6 2 "\n      cell "Spotlight"\n      cell "6"\n      cell "2"\n    row "Room 4 1"`;
  const holds = (...evidence: string[]) => ({ verdict: "holds", reasoning: "Spotlight has the most awards.", evidence });
  it("GOOD: a quote with outline syntax matches the row's words", () => {
    assert.equal(judgedOutcome(holds(`row "Spotlight 6 2 "`), outline, false).verdict, "holds");
    assert.equal(judgedOutcome(holds(`- row "Spotlight 6 2"`), outline, false).verdict, "holds");
  });
  it("TRAP: a quote of words the page doesn't have is still not sure", () => {
    assert.equal(judgedOutcome(holds(`row "Spotlight 6 2 Best Picture"`), outline, false).verdict, "not_sure");
    assert.equal(judgedOutcome(holds(`"Spotlight won Best Picture"`), outline, false).verdict, "not_sure");
  });
  it("TRAP: a quote made only of goal words proves nothing, with or without a role word", () => {
    const goal = "Click the 2015 year and check Spotlight is the film marked as Best Picture";
    for (const q of [`Spotlight`, `cell "Spotlight"`, `"Spotlight"`]) assert.equal(judgedOutcome(holds(q), outline, false, { goal }).verdict, "not_sure", q);
  });
  it("TRAP, whole run: a judge quoting words not on the page never makes a judged check PASS", async () => {
    const r = await run("/films", "Click the 2015 year and check Spotlight is the film marked as Best Picture", { kind: "judged", claim: "In the 2015 films table, Spotlight is marked as the Best Picture winner." }, `row "Spotlight 6 2 Best Picture"`);
    assert.notEqual(r.verdict, "pass", why(r));
  });
});
