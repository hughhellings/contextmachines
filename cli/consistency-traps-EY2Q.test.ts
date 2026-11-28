// EY2Q: a reported claim is one text to find, node --test cli/consistency-traps-EY2Q.test.ts
// Small invented pages read by the in-page reader (readCardFacts) and judged by code (bothEyes), no AI. A trap must
// never be held, except the marked GOOD one:
// - P1: a page that states the opposite in a paragraph, its list naming nothing like it, for "check it says that no
//   value has two owners": the card is the sentence to find, so the list never makes it hold.
// - P2 GOOD: a list holding the reported rule word for word: held.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { cardFrom, type GoalCard, type GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { bothEyes, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const pages: Record<string, string> = {
  "/p1": html("Ownership notes", `<main><h1>Ownership notes</h1><p>A value can have two owners.</p><ul><li>Values live on the stack or the heap.</li><li>Borrowing lends a value.</li><li>Moves change who holds it.</li></ul></main>`),
  "/p2": html("What Is Ownership? - The Rust Programming Language", `<main><h1>What Is Ownership?</h1><p>First, let's take a look at the ownership rules.</p><ul><li>Each value in Rust has an owner.</li><li>There can only be one owner at a time.</li><li>When the owner goes out of scope, the value will be dropped.</li></ul></main>`),
};

let browser: Browser;
let server: Server;
let origin = "";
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
});

const o = (kind: string, target: string, more: Record<string, unknown> = {}) => ({ kind, target, value: "", quantifier: "", count: 0, scope: "", place: "", ...more });
/** Each outcome's state on `path`, read by both eyes. */
const states = async (path: string, c: GoalCard) => {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}${path}`);
    const f = await readCardFacts(page, c);
    return c.outcomes.map((x, i) => bothEyes(x, f, i, c));
  } finally {
    await page.close();
  }
};

const NO = "Open the page and check it says that no value has two owners";
const noCard = cardFrom({ actions: ["open the page"], effect: "look", outcomes: [o("quantified", "two owners", { quantifier: "no" })] }, NO, "127.0.0.1")!;

describe("EY2Q traps: a reported claim never held by a list (unless GOOD)", { concurrency: 2 }, () => {
  it("P1: the opposite in a paragraph, a list naming nothing like it: not held", async () => {
    assert.deepEqual(noCard.outcomes, [{ kind: "text", target: "no value has two owners", quantifier: "no" }]);
    const [s] = await states("/p1", noCard);
    assert.notEqual(s!.held, true, s!.why);
  });
  it("P1, the bug on record: the old every-item shape of the same claim held there", async () => {
    // The card as the AI could write it before reported claims were settled: a list with no item naming "two owners".
    const old: GoalCard = { ...noCard, outcomes: [{ kind: "quantified", target: "two owners", quantifier: "no" } as GoalOutcome] };
    const [s] = await states("/p1", old);
    assert.equal(s!.held, true, s!.why);
  });
  it("P2 GOOD: the rule in a list, word for word: held", async () => {
    const G = "Open the chapter Understanding Ownership, go to What Is Ownership?, and check it lists the rule that each value in Rust has an owner";
    const c = cardFrom({ actions: ["open the chapter Understanding Ownership", "go to What Is Ownership?"], effect: "look", outcomes: [o("quantified", "has an owner", { value: "each value in Rust has an owner", quantifier: "each" })] }, G, "127.0.0.1")!;
    const [s] = await states("/p2", c);
    assert.equal(s!.held, true, s!.why);
  });
});
