// F1: a numbered scope ("Section 3") keeps its number, and words the main page lacks that a same-site frame shows
// make a text outcome unmeasured, never contrary. Words absent from every frame stay a contrary; another site's frame
// changes nothing. Invented text only.
//   node --test --test-concurrency=3 cli/consistency-traps-F1.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec-types.ts";
import { bothEyes, readCardFacts, scopeWordsOf } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

describe("scopeWordsOf", () => {
  it("a number or single letter after a word keeps its place, with the structural word before it", () => {
    assert.deepEqual(scopeWordsOf("Section 3"), ["section", "3"]);
    assert.deepEqual(scopeWordsOf("Step 4"), ["step", "4"]);
    assert.deepEqual(scopeWordsOf("Tab B"), ["tab", "b"]);
    assert.deepEqual(scopeWordsOf("the Syntax section"), ["syntax"]);
    assert.deepEqual(scopeWordsOf("Action column"), ["action"]);
    assert.deepEqual(scopeWordsOf("the 3"), [], "a number after a grammar word alone is no name");
  });
});

const DEMO = (s3: string) => `<!doctype html><title>Demo</title><body><h3>Section 1</h3><div><p>Ferns grow by the lantern hall.</p></div><h3>Section 2</h3><div><p>The ledger lists every lamp.</p></div><h3>Section 3</h3><div><p>${s3}</p></div></body>`;
const MAIN = (frame: string, extra = "") => `<!doctype html><title>Accordion</title><h1>Accordion</h1><p>Show and hide panels of content.</p>${extra}<iframe src="${frame}" width="600" height="400"></iframe>`;

let browser: Browser;
let tab: Page;
let server: Server;
let origin = "";
let port = 0;
before(async () => {
  browser = await launch();
  tab = await browser.newPage();
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (path === "/demo") res.end(DEMO("Quillon tarn begins the third panel."));
    else if (path === "/demo-other") res.end(DEMO("Another text entirely."));
    else if (path === "/framed") res.end(MAIN("/demo"));
    else if (path === "/framed-without") res.end(MAIN("/demo-other", "<p>Status: Ledger closed</p>"));
    else if (path === "/ad") res.end(MAIN(`http://localhost:${port}/demo`));
    else if (path === "/plain") res.end(`<!doctype html><title>Sections</title><h3>Section 1</h3><p>Quillon tarn begins the third panel.</p><h3>Section 3</h3><p>Another text entirely.</p>`);
    else res.end("<!doctype html><title>Other</title>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
});

const card = (o: GoalOutcome): GoalCard => ({ version: 1, goal: "Open Section 3 in the accordion demo and check its text starts with 'Quillon tarn'", host: "127.0.0.1", actions: ["open Section 3 in the accordion demo"], effect: "look", outcomes: [o], tokens: ["3", "Quillon tarn"] });
const state = async (path: string, o: GoalOutcome) => {
  await tab.goto(`${origin}${path}`);
  await tab.waitForLoadState("load");
  const c = card(o);
  return bothEyes(o, await readCardFacts(tab, c), 0, c);
};
const IN_S3: GoalOutcome = { kind: "text", target: "Quillon tarn", scope: "Section 3" };
const BARE: GoalOutcome = { kind: "text", target: "Quillon tarn" };

describe("F1: frames and numbered scopes", () => {
  it("an iframe demo with the words, scope Section 3: unmeasured (the step check decides)", async () => {
    assert.equal((await state("/framed", IN_S3)).held, undefined);
  });
  it("an iframe demo with the words, no scope: unmeasured, never contrary", async () => {
    const s = await state("/framed", BARE);
    assert.equal(s.held, undefined, s.why);
  });
  it("TRAP an iframe without the words, the main page showing something else: not held", async () => {
    const s = await state("/framed-without", BARE);
    assert.equal(s.held, false, s.why);
  });
  it("TRAP another site's frame holding the words changes nothing: not held", async () => {
    const s = await state("/ad", BARE);
    assert.equal(s.held, false, s.why);
  });
  it("TRAP Section 3 whose own section lacks the words (they are in Section 1): not held", async () => {
    const s = await state("/plain", IN_S3);
    assert.equal(s.held, false, s.why);
  });
});
