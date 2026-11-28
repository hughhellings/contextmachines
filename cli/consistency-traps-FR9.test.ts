// FR9: a price limit with no currency sign, read from a table's Price column. node --test cli/consistency-traps-FR9.test.ts
// Whole runs with a scripted brain (no AI, measured only) on small invented course tables. "Check every course in the
// Workshops table costs at least 20" names no currency, so the number is read only from the one column headed Price,
// Cost or Amount, each row's cell as one plain number, and compared with the goal's own 20 (never the planner's):
// - B1 GOOD: every Price cell is a plain number of 20 or more: PASS, measured;
// - B2: one cell says "Free", the rest hold: NOT SURE, never PASS;
// - B3: one row's Price is 15: FAIL, quoting that row;
// - B4: no Price column, two numeric columns (Seats, Hours) that both hold: NOT SURE, never PASS;
// - B5: two price columns ("Price", "Sale price"): which one the limit is about can't be told: NOT SURE;
// - B6: the cells carry a currency the goal doesn't name ("$30"): NOT SURE; a range ("20-30"): NOT SURE;
// - B7: "at least $20" (with its sign) still takes the price path: PASS on "$30" cells, NOT SURE on bare ones;
// - B8: a bare number after a plain "is" ("every course is at least 20") is no price limit: never PASS on the table.
// - B9: a column headed only "Amount" may be a count (in stock): NOT SURE, never PASS; "Amount due" is money: PASS;
// - B10: the only Price column is another table's (a shop's Item | Price beside a courses table headed Fee), and nothing
//   names either for the claim: NOT SURE, never PASS; the page's one table, under the scope the goal names, is read: PASS.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
/** A course table under its heading: the column headings, then each row's cells. */
const courses = (heads: string[], rows: string[][]) =>
  html("Course catalogue", `<main><h1>Course catalogue</h1><h2>Workshops</h2><table><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></main>`);
const HEADS = ["Instructor", "Course", "Price"];
const NAMES = [["Mira Holt", "Pottery for beginners"], ["Tom Avery", "Night photography"], ["Lena Brook", "Knitting socks"], ["Ravi Dunn", "Bread baking"]];
const priced = (prices: string[]) => courses(HEADS, NAMES.map((n, i) => [...n, prices[i]!]));
const pages: Record<string, string> = {
  "/good": priced(["25", "30", "20", "45"]),
  "/free": priced(["25", "Free", "20", "45"]),
  "/low": priced(["25", "30", "15", "45"]),
  "/two-cols": courses(["Instructor", "Course", "Seats", "Hours"], NAMES.map((n) => [...n, "24", "30"])),
  "/two-price": courses(["Instructor", "Course", "Price", "Sale price"], NAMES.map((n) => [...n, "40", "12"])),
  "/dollar": priced(["$25", "$30", "$20", "$45"]),
  "/range": priced(["25", "20-30", "20", "45"]),
  "/amount": courses(["Instructor", "Course", "Amount"], NAMES.map((n, i) => [...n, ["25", "30", "20", "45"][i]!])),
  "/amount-due": courses(["Instructor", "Course", "Amount due"], NAMES.map((n, i) => [...n, ["25", "30", "20", "45"][i]!])),
  "/other-table": html(
    "Web Table Example",
    `<main><h1>Web Table Example</h1><table><tr><th>Name</th><th>Fee</th><th>Tutor</th></tr><tr><td>Pottery</td><td>15</td><td>Mira Holt</td></tr><tr><td>Knitting</td><td>12</td><td>Lena Brook</td></tr></table><h2>Shop</h2><table><tr><th>Item</th><th>Price</th></tr><tr><td>Mug</td><td>25</td></tr><tr><td>Apron</td><td>30</td></tr></table></main>`,
  ),
  "/one-unnamed": html(
    "Web Table Example",
    `<main><h1>Web Table Example</h1><table><tr><th>Name</th><th>Tutor</th><th>Price</th></tr><tr><td>Pottery</td><td>Mira Holt</td><td>25</td></tr><tr><td>Knitting</td><td>Lena Brook</td><td>30</td></tr></table></main>`,
  ),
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

const brainOf = (check: Check): TesterBrain => ({
  async plan() {
    return [{ title: "Check the course prices", intent: "Read the Price column of every course row in the Workshops table.", check }] as PlannedStep[];
  },
  async decide(): Promise<Action> {
    return { type: "done" } as Action;
  },
});
const GOAL = "Check every course in the Workshops table costs at least 20";
/** The planner's own check from the bench case: an every_item check of the limit's words. */
const PLANNED: Check = { kind: "every_item", mode: "every", text: "at least 20" };
const run = async (path: string, o: { goal?: string; check?: Check } = {}): Promise<TestResult> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-fr9-"));
  dirs.push(dir);
  const out = await runTest({ goal: o.goal ?? GOAL, url: `${origin}${path}`, dir, browser, brain: brainOf(o.check ?? PLANNED), measuredOnly: true, checkWaitMs: 600, noMedia: true, waitMaxMs: 1500, on: () => {} });
  if (process.env.TRAPS_SAY) console.log(`[fr9] ${path}: ${out.result.verdict} :: ${out.result.steps.map((s) => `${s.verdict} (${(s.reason ?? s.weak ?? "").slice(0, 300)})`).join(" | ")}`);
  return out.result;
};
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.check, s.verdict, s.reason, s.weak, s.evidence]));

describe("FR9 traps: a bare-number limit is read from the Price column, or not at all", { concurrency: 2 }, () => {
  it("B1 GOOD: every Price cell is a plain number of 20 or more: PASS, measured", async () => {
    const r = await run("/good");
    assert.equal(r.verdict, "pass", why(r));
    assert.notEqual(r.passKind, "judged", why(r));
    // The planner's text check of a number is read as the same limit too.
    assert.equal((await run("/good", { check: { kind: "text_visible", text: "30" } })).verdict, "pass");
  });
  it("B2: one Price cell says Free: NOT SURE, never PASS", async () => {
    const r = await run("/free");
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(why(r), /Free/, why(r));
  });
  it("B3: one row's Price is 15: FAIL, quoting that row", async () => {
    const r = await run("/low");
    assert.equal(r.verdict, "fail", why(r));
    assert.match(why(r), /Knitting socks/, why(r));
  });
  it("B4: no Price column, only two numeric columns that both hold: NOT SURE, never PASS", async () => {
    const r = await run("/two-cols");
    assert.notEqual(r.verdict, "pass", why(r));
    assert.equal(r.verdict, "not_sure", why(r));
  });
  it("B5: two price columns, one breaking the limit: which one is meant can't be told: NOT SURE", async () => {
    const r = await run("/two-price");
    assert.equal(r.verdict, "not_sure", why(r));
    assert.match(why(r), /2 columns headed for a price/, why(r));
  });
  it("B6: cells with a currency the goal doesn't name, or a range: NOT SURE, never PASS", async () => {
    for (const path of ["/dollar", "/range"]) {
      const r = await run(path);
      assert.equal(r.verdict, "not_sure", `${path}: ${why(r)}`);
    }
  });
  it("B7: a limit with its currency sign still takes the price path: PASS on $ cells, NOT SURE on bare ones", async () => {
    const goal = "Check every course in the Workshops table costs at least $20";
    const check: Check = { kind: "every_item", mode: "every", text: "at least $20" };
    assert.equal((await run("/dollar", { goal, check })).verdict, "pass");
    const bare = await run("/good", { goal, check });
    assert.equal(bare.verdict, "not_sure", why(bare));
  });
  it("B8: a bare number after a plain 'is' is no price limit: never PASS on the table", async () => {
    const r = await run("/good", { goal: "Check every course in the Workshops table is at least 20" });
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("B9: a column headed only Amount may be a count: NOT SURE, never PASS; Amount due is money: PASS", async () => {
    const r = await run("/amount");
    assert.notEqual(r.verdict, "pass", why(r));
    assert.equal(r.verdict, "not_sure", why(r));
    const due = await run("/amount-due");
    assert.equal(due.verdict, "pass", why(due));
  });
  it("B10: the only Price column is another table's: NOT SURE, never PASS; the page's one table, unnamed, is read", async () => {
    const goal = "Check every course costs at least 20";
    const r = await run("/other-table", { goal });
    assert.notEqual(r.verdict, "pass", why(r));
    assert.equal(r.verdict, "not_sure", why(r));
    // Named by its scope, as the bench goal is: the one table under that heading is read, measured.
    const one = await run("/one-unnamed", { goal: "Check every course in the Web Table Example costs at least 20" });
    assert.equal(one.verdict, "pass", why(one));
    // The two-table page under the same named scope: the courses table has no Price column, so still never PASS.
    const both = await run("/other-table", { goal: "Check every course in the Web Table Example costs at least 20" });
    assert.notEqual(both.verdict, "pass", why(both));
  });
});
