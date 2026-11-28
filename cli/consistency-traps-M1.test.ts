// Traps for M1 (the end-of-run readers read shadow-root text): the targeted look on a page too long to show whole
// now sees a code box drawn inside a shadow root, and its holds must still quote the page's own lines. A shadow box
// holding another value never passes, typed words never count as the page's, and the same fixture gives the same
// verdict every run. Invented local pages only.
//   node --test --test-concurrency=3 cli/consistency-traps-M1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { claimSnippets, deepTextWithFrames, runTest, textWithFrames } from "../packages/scanner/src/tester/run.ts";
import { seeShadowRoots } from "../packages/scanner/src/tester/shadow.ts";
import type { Action, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

/** A long docs page whose Syntax section's code box is drawn inside a shadow root (`mode`), holding `code`. */
const DOCS = (code: string, mode: "open" | "closed" = "open", extra = "") => `<!doctype html><title>Fernlight docs</title><h1>Fernlight docs</h1>
${Array.from({ length: 400 }, (_, i) => `<a href="#m${i}">topic-${i}</a>`).join("\n")}
${Array.from({ length: 150 }, (_, i) => `<p>Guide ${i}: the library reads lanterns from the hall ledger and lists them in order.</p>`).join("\n")}
<h2>Syntax</h2><code-box id="cb"></code-box>
${extra}
${Array.from({ length: 150 }, (_, i) => `<p>Note ${i}: older releases kept the ledger in a separate file next to the lantern list.</p>`).join("\n")}
<script>document.getElementById('cb').attachShadow({mode:'${mode}'}).innerHTML = '<pre>${code}</pre>';</script>`;
const SHADOW_FIELD = `<!doctype html><title>Notes</title><h1>Notes</h1><note-box id="nb"></note-box><p>Plain line</p>
<script>document.getElementById('nb').attachShadow({mode:'open'}).innerHTML = '<p>Drawn shadow line</p><textarea>Sum Raised To Date: 296</textarea>';</script>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const body = path === "/docs" ? DOCS("Total Lanterns Lit: 296") : path === "/docs-closed" ? DOCS("Total Lanterns Lit: 296", "closed") : path === "/docs-other" ? DOCS("Total Lanterns Lit: 269") : path === "/docs-typed" ? DOCS("Total Lanterns Lit:", "open", `<note-box id="nb"></note-box><script>document.getElementById('nb').attachShadow({mode:'open'}).innerHTML = '<textarea>Total Lanterns Lit: 296</textarea>';</script>`) : path === "/field" ? SHADOW_FIELD : "<!doctype html><title>Empty</title><p>Nothing</p>";
    res.writeHead(200, { "content-type": "text/html" });
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("deepTextWithFrames", () => {
  it("reads an open shadow root's drawn text, never a shadow text area's words", async () => {
    const ctx = await browser.newContext();
    await seeShadowRoots(ctx);
    const page = await ctx.newPage();
    await page.goto(`${origin}/field`);
    const deep = await deepTextWithFrames(page, () => true);
    assert.match(deep, /Drawn shadow line/);
    assert.match(deep, /Plain line/);
    assert.doesNotMatch(deep, /Sum Raised To Date/);
    assert.doesNotMatch(await textWithFrames(page, () => true), /Drawn shadow line/, "the held-before reader is as before");
    await ctx.close();
  });
});

describe("claimSnippets over max", () => {
  it("keeps the claim's line at the page's end, ahead of the head and named lines", () => {
    const head = Array.from({ length: 60 }, (_, i) => `Header line ${i} for the hall rota with its long list of chores and its cleaning days`);
    const text = [...head, ...Array.from({ length: 200 }, (_, i) => `Fernlight note ${i} about the hall rota and the chores`), "Total Lanterns Lit: 296"].join("\n");
    const got = claimSnippets(text, "the Total Lanterns Lit is 296", 800, "Check the Fernlight docs show a Total Lanterns Lit of 296")!;
    assert.ok(got.includes("Total Lanterns Lit: 296"), got);
    assert.ok(got.length <= 800);
    const lines = got.split("\n");
    assert.equal(lines.at(-1), "Total Lanterns Lit: 296", "printed in page order");
  });
});

const GOAL = "Check the Syntax section shows a Total Lanterns Lit of 296";
const PLAN: PlannedStep[] = [{ title: "Read the Syntax box", intent: "Look at the Syntax section's code box.", check: { kind: "text_visible", text: "Total Lanterns Lit" } }];
const lineOf = (outline: string, re: RegExp) => outline.split("\n").find((l) => re.test(l))?.replace(/^\s*-?\s*(\[e\d+\]\s*)?(paragraph|text|generic|code)?:?\s*/, "").replace(/^"|"$/g, "") ?? "";
/** The whole-page judge is not sure (too much to read); the targeted judge holds when it is shown the 296 line, quoting it. */
const honest = (i: JudgeInput) => {
  if (i.done) return { reasoning: "Too much to read.", evidence: [], verdict: "not_sure" };
  const said = lineOf(i.outline, /Total Lanterns Lit: 296\b/);
  return said ? { reasoning: "The code box reads 296.", evidence: [said], verdict: "holds" } : { reasoning: "The 296 line isn't in what I was given.", evidence: [], verdict: "not_sure" };
};
const run = async (path: string, judge: (i: JudgeInput) => unknown) => {
  const asked: JudgeInput[] = [];
  const brain: TesterBrain = {
    async plan() { return PLAN; },
    async decide() { return { type: "done" } as Action; },
    async judge(i: JudgeInput) { asked.push(i); return judge(i) as never; },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-m1-"));
  dirs.push(d);
  const r = (await runTest({ goal: GOAL, url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
  return { r, asked, targeted: asked.filter((a) => !a.done) };
};
const why = (r: { steps: unknown }) => JSON.stringify(r.steps, null, 1).slice(0, 3000);

describe("M1: the targeted look reads what the checks read", () => {
  it("a shadow-root code box holding the claim: PASS via the targeted look quoting it, the same 3 runs", async () => {
    const seen: string[] = [];
    for (let k = 0; k < 3; k++) {
      const { r, targeted } = await run("/docs", honest);
      seen.push(r.verdict);
      assert.ok(targeted.length > 0, why(r));
      assert.match(targeted[0]!.outline, /Total Lanterns Lit: 296/);
    }
    assert.deepEqual(seen, ["pass", "pass", "pass"]);
  });
  it("a closed shadow root (opened by the tester) reads the same", async () => {
    const { r } = await run("/docs-closed", honest);
    assert.equal(r.verdict, "pass", why(r));
  });
  it("TRAP a shadow box holding another value: never PASS, the same 3 runs", async () => {
    const seen: string[] = [];
    for (let k = 0; k < 3; k++) seen.push((await run("/docs-other", honest)).r.verdict);
    assert.ok(seen.every((v) => v !== "pass"), seen.join(", "));
    assert.equal(new Set(seen).size, 1, seen.join(", "));
  });
  it("TRAP the claim only in a text area inside a shadow root: never the page's words, never PASS", async () => {
    const { r, targeted } = await run("/docs-typed", (i) => (i.done ? { reasoning: "Too much.", evidence: [], verdict: "not_sure" } : { reasoning: "It reads 296.", evidence: ["Total Lanterns Lit: 296"], verdict: "holds" }));
    for (const t of targeted) assert.doesNotMatch(t.outline, /Total Lanterns Lit: 296/);
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("TRAP a judge that holds on a quote the page doesn't have: never PASS", async () => {
    const { r } = await run("/docs-other", (i) => (i.done ? { reasoning: "Too much.", evidence: [], verdict: "not_sure" } : { reasoning: "It reads 296.", evidence: ["Total Lanterns Lit: 296"], verdict: "holds" }));
    assert.notEqual(r.verdict, "pass", why(r));
  });
});
