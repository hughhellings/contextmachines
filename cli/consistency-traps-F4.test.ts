// F4: a table named only by the page's own title or main heading ("Quill Releases" for "the releases table") is the
// one named only when it is the page's only content table. A wrong value in its row is still contrary, two tables
// are never a pick, and a near row (v22.1) is no row. Invented names only.
//   node --test --test-concurrency=3 cli/consistency-traps-F4.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { bothEyes, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const TABLE = (rows: string) => `<table><thead><tr><th>Version</th><th>Codename</th><th>First released</th></tr></thead><tbody>${rows}</tbody></table>`;
const ROWS = `<tr><td>Quill v24</td><td>Krill</td><td>May 6, 2025</td></tr><tr><td>Quill v22</td><td>Jod</td><td>Apr 24, 2024</td></tr><tr><td>Quill v20</td><td>Iron</td><td>Apr 18, 2023</td></tr>`;
const PAGE = (body: string) => `<!doctype html><title>Quill Releases | Quill</title><nav><a href="/">Home</a></nav><main><h1>Quill Releases</h1><p>Major versions enter LTS after six months.</p><h2>Versions in support</h2>${body}</main>`;
const CODENAME = (value: string): GoalOutcome => ({ kind: "value", target: "codename", value, scope: "releases table", place: "Quill v22" });
const card = (o: GoalOutcome): GoalCard => ({ version: 1, goal: `Check the releases table says Quill v22 is codenamed ${o.value}`, host: "127.0.0.1", actions: [], effect: "look", outcomes: [o], tokens: [] });

let browser: Browser;
let tab: Page;
before(async () => {
  browser = await launch();
  tab = await browser.newPage();
});
after(async () => {
  await browser?.close();
});
const state = async (html: string, o: GoalOutcome) => {
  await tab.setContent(html);
  const c = card(o);
  return bothEyes(o, await readCardFacts(tab, c), 0, c);
};

describe("F4: a table named by the page's own heading", () => {
  it("the only content table under h1 'Quill Releases', no caption: v22 is Jod, held", async () => {
    const s = await state(PAGE(TABLE(ROWS)), CODENAME("Jod"));
    assert.equal(s.held, true, s.why);
  });
  it("TRAP the same table, claim v22 is Krill: not held", async () => {
    const s = await state(PAGE(TABLE(ROWS)), CODENAME("Krill"));
    assert.equal(s.held, false, s.why);
  });
  it("TRAP two tables under a 'Releases' h1: never a row pick, never held", async () => {
    const s = await state(PAGE(TABLE(ROWS) + TABLE(ROWS.replace("Jod", "Krill"))), CODENAME("Jod"));
    assert.notEqual(s.held, true, s.why);
  });
  it("TRAP only a v22.1 row: no row, never held", async () => {
    const s = await state(PAGE(TABLE(ROWS.replace("<td>Quill v22</td>", "<td>Quill v22.1</td>"))), CODENAME("Jod"));
    assert.notEqual(s.held, true, s.why);
  });
  it("TRAP a heading that doesn't say the scope's words: no table is named", async () => {
    const s = await state(PAGE(TABLE(ROWS)).replace(/Quill Releases/g, "Quill Downloads"), CODENAME("Jod"));
    assert.notEqual(s.held, true, s.why);
  });
});
