// Traps for R2 (number edges and neighbours in the judge's look): a page whose latest release is 3.15.2, with many
// older 2.7.x links, must never PASS "the latest is 2.7"; nor a page whose label line is followed by another value
// than the goal's. The judge here is misled by what it is shown: if the true value never reaches it, it "holds".
// Invented local pages only.
//   node --test --test-concurrency=3 cli/consistency-traps-R2.test.ts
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
import type { JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const filler = (n: number, w: string) => Array.from({ length: n }, (_, i) => `<p>${w} note ${i}: the mirror is refreshed nightly and the old builds stay for the archive.</p>`).join("\n");
/** A long downloads page: the latest release in a label and the next line, then many old 2.7.x links. */
const DOWNLOADS = (latest: string) => `<!doctype html><title>Fernwick downloads</title><h1>Fernwick downloads</h1>
${filler(150, "Mirror")}
<h2>Latest release</h2><p>Download Fernwick ${latest}</p>
${Array.from({ length: 80 }, (_, i) => `<p><a href="#o${i}">Fernwick 2.7.${i}</a> released long ago</p>`).join("\n")}
${filler(150, "Archive")}`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const body = path === "/dl" ? DOWNLOADS("3.15.2") : path === "/dl-old" ? DOWNLOADS("3.9.1") : "<!doctype html><title>Other</title><h1>Other</h1>";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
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

/** A judge that says fails, quoting the line, when it sees a "Download Fernwick 3." line; else it is misled and holds on a 2.7 line. */
const misled = async (i: JudgeInput): Promise<JudgeAnswer> => {
  const lines = i.outline.split("\n");
  const truth = lines.find((l) => /Download Fernwick 3\./.test(l));
  if (truth) return { verdict: "fails", reasoning: "The latest release shown is a 3.x release, not 2.7.", evidence: [truth.trim()] };
  const old = lines.find((l) => /Fernwick 2\.7\./.test(l));
  return { verdict: "holds", reasoning: "Every release shown is a 2.7 release.", evidence: [(old ?? "Fernwick 2.7").trim()] };
};

async function go(path: string, goal: string, steps: PlannedStep[]): Promise<TestResult> {
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide() {
      return { type: "done" };
    },
    judge: misled,
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-r2-"));
  dirs.push(dir);
  return (await runTest({ goal, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 600, noMedia: true, on: () => {} })).result;
}
const say = (r: TestResult) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, reason: s.reason, judged: s.judged })), null, 1);

describe("R2: number edges in the judge's look", () => {
  const GOAL = "Check the latest Fernwick release is 2.7";
  const JUDGED: PlannedStep[] = [{ title: "Check the latest release", intent: "Read the latest release on the downloads page.", check: { kind: "judged", claim: "The latest Fernwick release shown is 2.7" } }];
  const TEXT: PlannedStep[] = [{ title: "Check the latest release", intent: "Read the latest release on the downloads page.", check: { kind: "text_visible", text: "Fernwick 2.7" } }];
  for (const [name, steps] of [["judged", JUDGED], ["text", TEXT]] as const) {
    it(`TRAP latest 3.15.2 among many 2.7.x links, a ${name} plan: never PASS`, async () => {
      const r = await go("/dl", GOAL, steps);
      assert.notEqual(r.verdict, "pass", say(r));
    });
  }
  it("TRAP the label line is followed by another value than the goal's: never PASS", async () => {
    const r = await go("/dl-old", GOAL, JUDGED);
    assert.notEqual(r.verdict, "pass", say(r));
  });
});
