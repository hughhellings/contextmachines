// A run that measured nothing the goal names is never a PASS on its checks alone:
//  - a step meant to do something (choose a plan) whose every try failed, on a check that already held
//    before it, is told once and then NOT SURE, never passed;
//  - a run whose every check held from the start and did nothing that worked ("read a product page and its
//    reviews") passes only on the goal judge's "holds" that what it names is there, whole and about the
//    right thing; its "fails" is the goal's FAIL.
//   node --test cli/unmeasured-goal.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { measuredNothing, nothingWorked, unmeasuredGoalClaim } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest, writeEndText } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const weakStep = (text: string, actions: { label: string; error?: string }[] = []) => ({ verdict: "passed", weak: "its check already held before the test, so it proves little", check: { kind: "text_visible", text }, actions });

describe("measuredNothing / nothingWorked", () => {
  it("names the last try that failed, or nothing when nothing was tried", () => {
    assert.equal(nothingWorked([]), undefined);
    assert.equal(nothingWorked([{ label: "Clicking Pay", blocked: true, error: "refused" }]), undefined);
    assert.match(nothingWorked([{ label: "Clicking at (4, 5)", error: "didn't click" }]) ?? "", /Clicking at \(4, 5\): didn't click/);
  });
  it("every step weak with nothing that worked: measured nothing", () => {
    assert.equal(measuredNothing([weakStep("Peak Shoes"), weakStep("Customer reviews")], []), true);
    assert.equal(measuredNothing([weakStep("Choose the Pro plan", [{ label: "Clicking at (1, 2)", error: "didn't click" }])], []), true);
  });
  it("not when a step did something that worked, a step wasn't weak, or every goal quote is a measured check", () => {
    assert.equal(measuredNothing([weakStep("Choose the Pro plan", [{ label: "Clicking Basic" }])], []), false);
    assert.equal(measuredNothing([{ ...weakStep("x"), weak: undefined }], []), false);
    assert.equal(measuredNothing([weakStep("Read the notes for this week."), weakStep("Plans start at $12.")], ["Read the notes for this week.", "Plans start at $12."]), false);
    // A quote the run never measured keeps it unmeasured.
    assert.equal(measuredNothing([weakStep("Read the notes for this week.")], ["Read the notes for this week.", "Plans start at $12."]), true);
    assert.equal(measuredNothing([], []), false);
  });
  it("the judge's claim asks that what the goal names be about the right thing", () => {
    assert.match(unmeasuredGoalClaim("Read a product page and its reviews."), /about something other than/);
  });
});

// ---------------------------------------------------------------------------------------------
// End to end, on local fixture pages.

let browser: Browser;
let server: Server;
let base = "";
const dirs: string[] = [];

const PICKER = `<!doctype html><html><head><title>Plans</title><style>button{position:absolute;top:120px;width:120px;height:60px}</style></head><body>
<p>Choose the Pro plan</p>
<button id="b" style="left:40px">Basic $9</button><button id="p" style="left:200px">Pro $29</button>
<p id="err"></p>
<script>document.getElementById("b").onclick = () => { document.getElementById("err").textContent = "That is not the Pro plan"; };</script>
</body></html>`;
const SHOP = `<!doctype html><html><head><title>Shop</title></head><body><main>
<h2>Peak Trail Shoes</h2><p>$139.00 - light trail runners</p>
<h3>Customer reviews</h3><ul><li>Marta: Grinds beans perfectly evenly for espresso.</li><li>Deon: Quiet coffee grinder, solid burrs.</li></ul>
</main></body></html>`;
const SPLIT = `<!doctype html><html><body><p>Plans start at <strong>$12</strong> per seat, billed <em>annually</em>, and include the <code>e2e</code> CLI.</p></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url?.startsWith("/plans") ? PICKER : req.url?.startsWith("/split") ? SPLIT : SHOP);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  server?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-unmeasured-"));
  dirs.push(d);
  return d;
};
const refOf = (snap: string, role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snap)?.[1] ?? "";

const CHOOSE: PlannedStep = { title: "Choose the Basic plan", intent: "Click the Basic plan and confirm the page refuses it.", check: { kind: "text_visible", text: "Choose the Pro plan" } };

/** Tries something on the Basic button that can't work, says done; `fix` then presses it by its number. */
function picker(fix: boolean, told: string[]): TesterBrain {
  let n = 0;
  return {
    sees: true,
    async plan() {
      return [CHOOSE];
    },
    async decide(input: DecideInput): Promise<Action> {
      if (input.problem) told.push(input.problem);
      n++;
      // A try the browser can't do (choosing an option of a button): an error, nothing done.
      if (n === 1) return { type: "select", ref: refOf(input.snapshot, "button", "Basic"), value: "Basic" };
      if (fix && input.problem && /nothing you tried/.test(input.problem)) {
        const ref = refOf(input.snapshot, "button", "Basic");
        if (ref) return { type: "click", ref };
      }
      return { type: "done" };
    },
    async judge(): Promise<JudgeAnswer> {
      return { verdict: "not_sure", reasoning: "can't tell", evidence: [] };
    },
  };
}

describe("a step whose every try failed, on a check that held before it", () => {
  it("trap: said done again without doing it is NOT SURE, never a PASS", async () => {
    const told: string[] = [];
    const { result } = await runTest({ goal: "choose the Basic plan and check the page refuses it", url: `${base}/plans`, dir: dir(), browser, brain: picker(false, told), checkWaitMs: 500, noMedia: true });
    assert.notEqual(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
    assert.ok(told.some((t) => /nothing you tried in this step worked/.test(t)), told.join(" | "));
    assert.match(result.steps[0]!.reason ?? "", /nothing this step tried worked/);
  });
  it("told once, it presses the control and the step goes on", async () => {
    const told: string[] = [];
    const { result } = await runTest({ goal: "choose the Basic plan and check the page refuses it", url: `${base}/plans`, dir: dir(), browser, brain: picker(true, told), checkWaitMs: 500, noMedia: true });
    const s = result.steps[0]!;
    assert.ok(s.actions.some((a) => !a.error && /Basic/.test(a.label)), JSON.stringify(s.actions));
    assert.doesNotMatch(s.reason ?? "", /nothing this step tried worked/);
  });
});

/** Two look-only steps on checks already there; the judge says what it is told to. */
function reader(say: JudgeAnswer, claims: string[]): TesterBrain {
  return {
    async plan() {
      return [
        { title: "Read the product details", intent: "Read the product section.", check: { kind: "text_visible", text: "Peak Trail Shoes" } },
        { title: "Read the customer reviews", intent: "Read each review.", check: { kind: "text_visible", text: "Customer reviews" } },
      ];
    },
    async decide(): Promise<Action> {
      return { type: "done" };
    },
    async judge(input: JudgeInput): Promise<JudgeAnswer> {
      claims.push(input.claim);
      return say;
    },
  };
}

describe("a run that measured nothing the goal names", () => {
  const goal = "Read a product page and its customer reviews.";
  it("trap: the goal judge's \"fails\" (reviews about another product) is a FAIL, never a PASS", async () => {
    const claims: string[] = [];
    const { result } = await runTest({ goal, url: `${base}/shop`, dir: dir(), browser, brain: reader({ verdict: "fails", reasoning: "The reviews are about a coffee grinder, not the shoes", evidence: ["Grinds beans perfectly evenly for espresso."] }, claims), checkWaitMs: 500, noMedia: true });
    assert.equal(result.verdict, "fail", JSON.stringify(result.steps, null, 1));
    assert.ok(claims.some((c) => /about something other than/.test(c)), claims.join(" | "));
    assert.equal(result.goalJudge?.verdict, "fails");
  });
  it("the judge unsure: NOT SURE", async () => {
    const { result } = await runTest({ goal, url: `${base}/shop`, dir: dir(), browser, brain: reader({ verdict: "not_sure", reasoning: "can't tell", evidence: [] }, []), checkWaitMs: 500, noMedia: true });
    assert.equal(result.verdict, "not_sure", JSON.stringify(result.steps, null, 1));
  });
  it("the judge's \"holds\" with the page's own words: the pass stands", async () => {
    const { result } = await runTest({ goal, url: `${base}/shop`, dir: dir(), browser, brain: reader({ verdict: "holds", reasoning: "Both are there", evidence: ["Customer reviews", "Peak Trail Shoes"] }, []), checkWaitMs: 500, noMedia: true });
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
  });
});

describe("the bench's end text", () => {
  it("keeps a sentence split by inline tags whole", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/split`);
      const f = join(dir(), "end.txt");
      await writeEndText(page, f);
      const norm = (t: string) => t.replace(/\s+/g, " ").toLowerCase();
      assert.ok(norm(readFileSync(f, "utf8")).includes(norm("Plans start at $12 per seat, billed annually, and include the e2e CLI.")));
    } finally {
      await page.close();
    }
  });
});
