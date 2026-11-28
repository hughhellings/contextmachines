// A download check only where the goal's own words ask for a file. A goal that names a Download button,
// link or page to see ("open Downloads, download Widget button with version number") is planned as a look
// at that control, never failed on a file it never asked for; a goal that asks for a file ("download the
// report as CSV and check it has 3 rows", "click the Download button") keeps its download check, and a
// binary file still FAILs it. Our own small local pages, a scripted planner and actor (no AI).
//   node --test cli/download-asked.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { effectFloor } from "../packages/scanner/src/tester/goalspec.ts";
import { goalAsksForFile, goalDoings } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { lookAtNamedDownload, namedDownloadControl, planProblem, repairPlan, runTest, wantsFileUnasked } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const step = (title: string, check: Check, intent = title, does?: PlannedStep["does"]): PlannedStep => ({ title, intent, check, ...(does ? { does } : {}) });

describe("which goals ask for a file (goalAsksForFile)", () => {
  const see = [
    "open Downloads, download Widget button with version number",
    "Open the Downloads page and check it shows a button to download Widget with a version number",
    "go to the Downloads page from the main menu and make sure it shows a button for downloading Widget",
    "check the download link for the app is on the home page",
    "open the Downloads section and find the Widget 2.1 entry",
  ];
  const file = [
    "download the report as CSV and check it has 3 rows",
    "download the voucher and upload the same file back",
    "export the orders",
    "click the Download button",
    "press Download on the invoice",
    "make sure you can download the latest Widget",
    "save it as 'orders.csv'",
    "open Downloads and check the installer holds the licence",
    "check there's a Download PDF button and that the PDF lists 3 items",
    "open the reports page, then check the exported file has the total",
  ];
  for (const g of see) it(`names a control or place to see: ${g}`, () => assert.equal(goalAsksForFile(g), false));
  for (const g of file) it(`asks for a file: ${g}`, () => assert.equal(goalAsksForFile(g), true));
  it("agrees with the goal card: whenever the card's floor is a download, a file is asked for", () => {
    for (const g of [...see, ...file]) if (effectFloor(g) === "download") assert.equal(goalAsksForFile(g), true, g);
  });
  it("a Download control named to see is no doing owed; a press of it, or a file asked for, still is", () => {
    assert.deepEqual(goalDoings("open Downloads, download Widget button with version number"), []);
    assert.ok(goalDoings("click the Download Widget button").length === 1);
    assert.ok(goalDoings("download Widget button and check the file holds the licence").some((c) => /^download/.test(c)), "a file asked for: the download is owed");
    assert.ok(goalDoings("download the report as CSV").some((c) => /^download/.test(c)));
  });
  it("no goal: nothing to read it by, so no step is refused", () => {
    assert.equal(wantsFileUnasked(step("Get it", { kind: "download_contains", text: "x" }), ""), false);
  });
});

describe("planProblem refuses a download check the goal never asked for", () => {
  const goal = "open Downloads, download Widget button with version number";
  const open = step("Open the Downloads page", { kind: "url_contains", text: "/downloads" });
  it("a download_contains check on a goal that names a Download button to see is sent back, saying to check the control instead", () => {
    const p = planProblem([open, step("Download Widget", { kind: "download_contains", text: "Widget" }, "Press Download Widget 2.1 to download the installer")], goal);
    assert.match(p ?? "", /^step 2's download check asks for a file.*element_visible.*don't press it/);
  });
  it("so is one folded in as an also check, and a step labelled download", () => {
    assert.match(planProblem([{ ...step("Open Downloads", { kind: "element_visible", role: "link", name: "Download Widget" }), also: [{ kind: "download_contains", text: "Widget" }] }], goal) ?? "", /^step 1's download check/);
    assert.match(planProblem([open, step("Get Widget", { kind: "element_visible", role: "link", name: "Download Widget" }, "Press it", "download")], goal) ?? "", /^step 2's download check/);
  });
  it("the plan a look makes is kept: the control checked as shown, with the version number the goal asks of it", () => {
    assert.equal(planProblem([open, step("See the Download Widget link", { kind: "element_visible", role: "link", name: "Download Widget 2" }, "Look for the Download Widget link; don't press it")], goal), undefined);
  });
  it("a look that leaves out the version number the goal asks of the control is sent back (a link with no version would pass it)", () => {
    assert.match(planProblem([open, step("See the Download Widget link", { kind: "element_visible", role: "link", name: "Download Widget" }, "Look for the Download Widget link; don't press it")], goal) ?? "", /^step 2's check of the download Widget button leaves out what the goal says more of it \("with version number"\).*a number is in the name/);
  });
  it("twin: a goal that asks for a file keeps its download check", () => {
    for (const g of ["download the report as CSV and check it has 3 rows", "click the Download button", "export the orders"]) {
      assert.equal(planProblem([step("Download the report", { kind: "download_contains", text: "Total" }, "Click Download CSV")], g), undefined, g);
    }
  });
  it("twin: steps the person gave that ask for a file keep it", () => {
    assert.equal(planProblem([step("Download the installer file", { kind: "download_contains", text: "Widget" })], "open Downloads, Widget button", { given: ["Download the installer file"] }), undefined);
  });
});

describe("a download check the planner keeps is mended into a look at the named control (repairPlan)", () => {
  const goal = "open Downloads, download Widget button with version number";
  const bare = "check the Download Widget link shows on the Downloads page";
  const open = step("Open the Downloads page", { kind: "url_contains", text: "/downloads" });
  const getIt = step("Download Widget", { kind: "download_contains", text: "Widget" }, "Press Download Widget to download the installer");
  it("the goal's own words for the control, as it says them (articles kept): before or after the control word, nothing when it names none", () => {
    assert.equal(namedDownloadControl(goal), "download Widget");
    assert.equal(namedDownloadControl(bare), "Download Widget");
    assert.equal(namedDownloadControl("open the Downloads page and check it shows a button to download Widget with a version number"), "download Widget");
    assert.equal(namedDownloadControl("make sure there's a link for downloading the Gizmo app on the home page"), "download the Gizmo app");
    assert.equal(namedDownloadControl("open Downloads and look for the download button"), undefined, "no words of its own: nothing to look for");
    assert.equal(namedDownloadControl("open the Downloads page"), undefined);
  });
  it("a goal that only names the control: the step checks an element of the goal's role by the goal's words, not labelled download, told not to press it", () => {
    const s = lookAtNamedDownload({ ...getIt, does: "download", also: [{ kind: "download_contains", text: "2.1" }] }, bare)!;
    assert.deepEqual(s.check, { kind: "element_visible", role: "link", name: "Download Widget", ownRole: true });
    assert.equal(s.does, undefined);
    assert.equal(s.also, undefined);
    assert.match(s.intent, /don't press it/);
    assert.deepEqual(lookAtNamedDownload(getIt, "make sure there's a button to download Gizmo on the home page")?.check, { kind: "element_visible", role: "button", name: "download Gizmo", ownRole: true });
  });
  it("strict twin: a goal that says more of the control (a version, a label, a word before it) is never mended, so that more is never dropped", () => {
    for (const g of [
      goal,
      "open the Downloads page and check it shows a button to download Widget with a version number",
      "check the Download Widget link shows on the Downloads page and it has a version number",
      "check the Download Widget link, which shows the release date",
      "check the Download Widget button labelled 2.1",
      "check the green Download Widget button shows",
      "check there's a big button to download Widget",
      "check the Download Widget icon shows on the home page",
    ]) assert.equal(lookAtNamedDownload(getIt, g), undefined, g);
  });
  it("a plan the planner won't change is mended and then passes every plan rule", () => {
    const fixed = repairPlan([open, getIt], bare);
    assert.ok(fixed, "mended");
    assert.equal(planProblem(fixed.steps, bare), undefined);
    assert.ok(fixed.steps.every((s) => s.check.kind !== "download_contains" && s.does !== "download"));
    assert.match(fixed.mended.join(" "), /never asked for/);
  });
  it("twin: a goal that says more of the control, or names none, is not mended (the run ends, never a guessed check)", () => {
    assert.equal(repairPlan([open, getIt], goal), undefined);
    assert.equal(repairPlan([open, step("Download it", { kind: "download_contains", text: "x" })], "open Downloads and look for the download button"), undefined);
  });
  it("twin: a goal that asks for a file is never mended away from its download check", () => {
    const plan = [step("Download the report", { kind: "download_contains", text: "Total" }, "Click Download CSV")];
    assert.equal(repairPlan(plan, "download the report as CSV and check it has 3 rows"), undefined, "nothing to mend: the plan stands as it is");
  });
  it("a saved check keeps ownRole; one with no name never has it", () => {
    assert.deepEqual(checkFrom({ kind: "element_visible", role: "link", name: "Download Widget", ownRole: true }), { kind: "element_visible", role: "link", name: "Download Widget", ownRole: true });
    assert.deepEqual(checkFrom({ kind: "element_visible", role: "link", name: "", ownRole: true }), { kind: "element_visible", role: "link", name: "" });
  });
});

// ---------------------------------------------------------------------------------------------
// Through the run, on a local site.

const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Widget</title><nav><a href="/downloads/">Downloads</a></nav><h1>Widget</h1>`,
  "/downloads/": `<!doctype html><title>Download Widget</title><h1>Download the latest version</h1><a href="/files/widget-2.1.pkg">Download Widget 2.1</a>`,
  "/reports": `<!doctype html><title>Reports</title><h1>Reports</h1><a href="/files/report.csv" download="report.csv">Download CSV</a>`,
  "/start-old": `<!doctype html><title>Widget</title><nav><a href="/old/">Downloads</a></nav><h1>Widget</h1>`,
  "/old/": `<!doctype html><title>Download Widget</title><h1>Download the latest version</h1><p>No downloads right now.</p>`,
  "/start-nover": `<!doctype html><title>Widget</title><nav><a href="/nover/">Downloads</a></nav><h1>Widget</h1>`,
  "/nover/": `<!doctype html><title>Downloads</title><h1>Downloads</h1><a href="/files/widget-2.1.pkg">Download Widget</a>`,
  "/start-h1": `<!doctype html><title>Widget</title><nav><a href="/h1only/">Downloads</a></nav><h1>Widget</h1>`,
  "/h1only/": `<!doctype html><title>Downloads</title><h1>Download Widget</h1><p>Coming soon.</p>`,
};
const BIN = Buffer.from([0x78, 0x61, 0x72, 0x21, 0, 1, 2, 3, 0xff, 0xfe, 0, 0, 9, 8, 7, 0, 0x50, 0x4b, 3, 4]);

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
/** A planner that answers its first ask with `first` and any ask sent back with `again`; an actor that plays `moves` by step. */
function scripted(first: PlannedStep[], again: PlannedStep[] | undefined, moves: (plan: PlannedStep[]) => Record<number, Move[]>): TesterBrain & { problems: string[]; downloads: number } {
  let left: Record<string, Move[]> = {};
  const brain = {
    problems: [] as string[],
    downloads: 0,
    async plan(_g: string, _u: string, _given?: string[], _start?: unknown, problem?: string) {
      if (problem) brain.problems.push(problem);
      const p = problem && again ? again : first;
      left = Object.fromEntries(Object.entries(moves(p)).map(([n, m]) => [n, [...m]]));
      return p;
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left[input.n]?.shift() ?? { type: "done" };
      const a = typeof m === "function" ? m(input) : m;
      if (a.type === "download") brain.downloads++;
      return a;
    },
  };
  return brain as unknown as TesterBrain & { problems: string[]; downloads: number };
}

let browser: Browser;
let site: Server;
let base = "";
let binHits = 0;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-download-asked-"));
  dirs.push(d);
  return d;
};
before(async () => {
  browser = await launch();
  site = createServer((q, r) => {
    const path = (q.url ?? "/").split("?")[0]!;
    if (path === "/files/widget-2.1.pkg") {
      binHits++;
      r.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="widget-2.1.pkg"' });
      return r.end(BIN);
    }
    if (path === "/files/report.csv") {
      r.writeHead(200, { "content-type": "text/csv", "content-disposition": 'attachment; filename="report.csv"' });
      return r.end("name,amount\nTea,3\nCake,5\nTotal,8\n");
    }
    const page = PAGES[path];
    r.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    r.end(page ?? "no");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((ok) => site?.close(ok));
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const runOn = (path: string, goal: string, brain: TesterBrain) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 1500, goal, brain, noMedia: true, measuredOnly: true });
const why = (r: { steps: { reason?: string; actions: unknown }[] }) => JSON.stringify(r.steps.map((s) => [s.reason, s.actions]));

const SEE_GOAL = "open Downloads, download Widget button with version number";
const BARE_GOAL = "open Downloads and check the Download Widget link shows";
const openDownloads = (path = "/downloads/") => step("Open the Downloads page", { kind: "url_contains", text: path }, "Click the Downloads link in the main navigation");
const downloadStep = step("Download Widget with version", { kind: "download_contains", text: "Widget" }, "Press the 'Download Widget' button that shows the version number to download the installer");
const lookStep = step("See the Download Widget link", { kind: "element_visible", role: "link", name: "Download Widget 2.1" }, "Look for the Download Widget link with its version number; don't press it");
const actor = (plan: PlannedStep[]): Record<number, Move[]> => {
  const moves: Record<number, Move[]> = { 1: [(i) => ({ type: "click", ref: refIn(i.snapshot, "link", "Downloads") })] };
  // Like a real actor, it presses Download only for a step that asks it to (a look step says not to).
  if (plan.some((s) => s.check.kind === "download_contains")) moves[2] = [(i) => (/don't press/.test(i.step.intent) ? { type: "done" } : { type: "download", ref: refIn(i.snapshot, "link", "Download Widget 2.1") })];
  return moves;
};

describe("through the run: a goal that names a Download button to see", { concurrency: 2 }, () => {
  it("the planner's download check is sent back; the control is checked as shown and nothing is downloaded: PASS", async () => {
    binHits = 0;
    const brain = scripted([openDownloads(), downloadStep], [openDownloads(), lookStep], actor);
    const { result } = await runOn("/", SEE_GOAL, brain);
    assert.equal(brain.problems.length, 1, "the plan was sent back once");
    assert.match(brain.problems[0]!, /download check asks for a file/);
    assert.equal(result.verdict, "pass", why(result));
    assert.ok(result.steps.every((s) => s.check.kind !== "download_contains"));
    assert.equal(brain.downloads, 0, "no download was asked for");
    assert.equal(binHits, 0, "the installer was never fetched");
  });
  it("a planner that keeps its download check when asked again, on a goal that only names the link: mended, the link checked as shown, nothing downloaded: PASS", async () => {
    binHits = 0;
    const brain = scripted([openDownloads(), downloadStep], [openDownloads(), downloadStep], actor);
    const { result } = await runOn("/", BARE_GOAL, brain);
    assert.ok(brain.problems.some((p) => /download check asks for a file/.test(p)));
    assert.equal(result.verdict, "pass", why(result));
    assert.ok(result.steps.every((s) => s.check.kind !== "download_contains"));
    assert.equal(binHits, 0, "the installer was never fetched");
  });
  it("trap: the same planner on a goal that asks for a version number is never mended, and a link with no version never PASSes", async () => {
    binHits = 0;
    const brain = scripted([openDownloads("/nover/"), downloadStep], [openDownloads("/nover/"), downloadStep], actor);
    await assert.rejects(runOn("/start-nover", SEE_GOAL, brain), /plan wasn't usable: step 2's download check asks for a file/, "the run ends: no weaker look at the words is made up");
    assert.equal(binHits, 0, "the installer was never fetched");
  });
  it("trap: mended on a page whose only such words are a heading (no link), it never PASSes", async () => {
    const brain = scripted([openDownloads("/h1only/"), downloadStep], [openDownloads("/h1only/"), downloadStep], actor);
    const { result } = await runOn("/start-h1", BARE_GOAL, brain);
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("trap: mended on a page with no such control, it still FAILs", async () => {
    const brain = scripted([openDownloads("/old/"), downloadStep], [openDownloads("/old/"), downloadStep], actor);
    const { result } = await runOn("/start-old", BARE_GOAL, brain);
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("twin: mended on a page with the link and no version, for a goal that asks no version: PASS", async () => {
    const brain = scripted([openDownloads("/nover/"), downloadStep], [openDownloads("/nover/"), downloadStep], actor);
    const { result } = await runOn("/start-nover", BARE_GOAL, brain);
    assert.equal(result.verdict, "pass", why(result));
  });
  it("trap: the same goal on a page with no such control still FAILs", async () => {
    const brain = scripted([openDownloads("/old/"), downloadStep], [openDownloads("/old/"), lookStep], actor);
    const { result } = await runOn("/start-old", SEE_GOAL, brain);
    assert.notEqual(result.verdict, "pass", why(result));
  });
});

describe("through the run: goals that ask for a file keep their download check", { concurrency: 2 }, () => {
  it("twin: 'download the report as CSV and check it has 3 rows' is planned and measured on the file: PASS", async () => {
    const plan = [step("Download the report", { kind: "download_contains", text: "Total,8" }, "Click Download CSV and read the file")];
    const brain = scripted(plan, undefined, () => ({ 1: [(i) => ({ type: "download", ref: refIn(i.snapshot, "link", "Download CSV") })] }));
    const { result } = await runOn("/reports", "download the report as CSV and check it has 3 rows", brain);
    assert.equal(brain.problems.filter((p) => /download check/.test(p)).length, 0, "never sent back for its download check");
    assert.equal(result.steps[0]!.check.kind, "download_contains");
    assert.equal(result.verdict, "pass", why(result));
  });
  it("trap twin: 'click the Download Widget link' keeps its download check, and a binary file never holds the words: not PASS", async () => {
    const brain = scripted([openDownloads(), downloadStep], [openDownloads(), lookStep], actor);
    const { result } = await runOn("/", "open Downloads and click the Download Widget link", brain);
    assert.equal(brain.problems.filter((p) => /download check/.test(p)).length, 0, "never sent back for its download check");
    assert.ok(result.steps.some((s) => s.check.kind === "download_contains"), "the download check was kept");
    assert.notEqual(result.verdict, "pass", why(result));
  });
});
