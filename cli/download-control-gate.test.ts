// A goal that only names a download control to see ("open Downloads, download Widget button with version
// number") with an AI goal card that over-reads it as a download: the planner is refused a file check
// (planProblem), so the card's download outcome is left to the steps' look at the control, never owed as a
// file. Only when a step's own check saw that control, usable, holding all the goal says more of it (a
// number for "with version number"). Goals that ask for a file keep their download outcome; a control with
// no version, a heading in its place, a greyed-out one or none at all never PASS. Our own small local
// pages, a scripted planner and actor (no AI).
//   node --test cli/download-control-gate.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { controlMoreNeeds, controlOnlyDownload, downloadControlOf, goalAsksForFile, nameHoldsControl, namesControl, versionInName } from "../packages/scanner/src/tester/intent.ts";
import { cardGate, seenControl, type GateInput } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { controlMoreUnmeasured, controlsSeenBy, planProblem, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, StepResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const SEE_GOAL = "open Downloads, download Widget button with version number";
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const card = (goal: string, over: Partial<GoalCard> = {}): GoalCard => ({
  version: 1,
  goal,
  host: "127.0.0.1",
  actions: ["open Downloads", "press the Download Widget button with the version number"],
  effect: "download",
  outcomes: [{ kind: "download", target: "Widget", place: "Downloads" }],
  tokens: [],
  ...over,
});
const gateOf = (c: GoalCard, more: Partial<GateInput> = {}) =>
  cardGate({ card: c, end: { outcomes: c.outcomes.map(() => undefined) } as unknown as GateInput["end"], start: undefined, beforeLast: undefined, actionsDone: 1, write: false, keptProof: false, downloaded: false, ...more });

describe("one reading of a download control named to see (intent.ts controlOnlyDownload)", () => {
  it("the control and what the goal says more of it", () => {
    const c = controlOnlyDownload(SEE_GOAL)!;
    assert.equal(c.name, "download Widget");
    assert.equal(c.more, "with version number");
    assert.deepEqual(controlMoreNeeds(c), { digit: true });
    const polite = controlOnlyDownload("Hello! Could you please go to the Downloads page from the main menu and make sure it shows a button for downloading Widget that has a version number on it? Thanks.")!;
    assert.deepEqual(controlMoreNeeds(polite), { digit: true });
    assert.deepEqual(controlMoreNeeds(controlOnlyDownload("open Downloads, download Widget button labelled Get Widget 2")!), { words: ["get", "widget", "2"] });
    assert.deepEqual(controlMoreNeeds(controlOnlyDownload("check the Download Widget link shows on the Downloads page")!), {});
  });
  it("what a name can't measure (a word before it, a release date) needs what no name gives", () => {
    assert.equal(controlMoreNeeds(downloadControlOf("open Downloads, the green download Widget button")!), undefined);
    assert.equal(controlMoreNeeds(downloadControlOf("open Downloads, download Widget button with a release date")!), undefined);
    assert.equal(nameHoldsControl(downloadControlOf("open Downloads, download Widget button with a release date")!, "Download Widget 2.1"), false);
  });
  it("a name holds the control only with the goal's words and its number", () => {
    const c = controlOnlyDownload(SEE_GOAL)!;
    assert.equal(nameHoldsControl(c, "Download Widget 2"), true);
    assert.equal(nameHoldsControl(c, "Download Widget"), false);
    assert.equal(nameHoldsControl(c, "Widget 2.1"), false);
  });
  it("guard: a number that is no version (a system's, a width, a size, a year) never stands for one (fails without versionInName)", () => {
    const c = controlOnlyDownload(SEE_GOAL)!;
    for (const n of ["Download Widget for Windows 11", "Download Widget (64-bit)", "Download Widget 64bit", "Download Widget 2024 edition", "Download Widget (12 MB)", "Download Widget for macOS 14.2", "Download Widget for Windows 10 and 11", "Download Widget x64", "Download Widget for Android 13"]) {
      assert.equal(nameHoldsControl(c, n), false, n);
    }
    for (const n of ["Download Widget 2.1", "Download Widget v3", "Download Widget 3", "Download Widget 3.12.4 for Windows 11", "Download Widget 2.1 (64-bit)"]) {
      assert.equal(nameHoldsControl(c, n), true, n);
    }
    assert.equal(versionInName("Download Widget 2", ["download", "widget", "2"]), false, "the goal's own number for the control is no version of it");
  });
  it("guard: 'the latest/current version' can't be read from a name: unmeasured, never passed on an old number", () => {
    for (const g of ["open Downloads, download Widget button with the latest version", "open Downloads, download Widget button with the current version number"]) {
      const c = controlOnlyDownload(g)!;
      assert.equal(controlMoreNeeds(c), undefined, g);
      assert.equal(nameHoldsControl(c, "Download Widget 1.0"), false, g);
    }
  });
  it("guard: the control's words count only whole (not 'downloads', 'widgetry')", () => {
    const c = controlOnlyDownload(SEE_GOAL)!;
    assert.equal(nameHoldsControl(c, "Downloads Widget 2"), false);
    assert.equal(nameHoldsControl(c, "Download Widgetry 2"), false);
    assert.equal(namesControl(c, "Downloads Widgetry"), false);
    assert.equal(namesControl(c, "Download Widget"), true);
  });
  it("twins that ask for a file read no control to see: their download stays owed", () => {
    for (const g of ["download the report as CSV", "click Download Widget", "click the Download Widget link", "download Widget button and check the file holds the licence", "make sure you can download the app", "export the orders"]) {
      assert.equal(goalAsksForFile(g), true, g);
      assert.equal(controlOnlyDownload(g), undefined, g);
    }
    assert.equal(controlOnlyDownload("Download the report from the Reports page"), undefined, "names a page, no download control");
  });
});

describe("the card gate leaves a named control's download to the steps (cardGate seenControl)", () => {
  const c = card(SEE_GOAL);
  it("seen with its version number: no file owed, the steps decide", () => {
    const g = gateOf(c, { controlsSeen: [{ role: "link", name: "Download Widget 2" }] });
    assert.notEqual(g.status, "not_held", g.why);
    assert.match(g.why, /to see, not a file to get/);
  });
  it("guard: seen with no version number: the download stays not held (fails without the number rule)", () => {
    assert.equal(gateOf(c, { controlsSeen: [{ role: "link", name: "Download Widget" }] }).status, "not_held");
  });
  it("guard: nothing seen, or only words of another kind (a heading): not held", () => {
    assert.equal(gateOf(c).status, "not_held");
    assert.equal(gateOf(c, { controlsSeen: [{ role: "heading", name: "Download Widget 2.1" }] }).status, "not_held");
  });
  it("guard: a control seen with only a system's number, a width or a year: not held", () => {
    for (const name of ["Download Widget for Windows 11", "Download Widget (64-bit)", "Download Widget 2024 edition"]) {
      assert.equal(gateOf(c, { controlsSeen: [{ role: "link", name }] }).status, "not_held", name);
    }
  });
  it("guard: 'with the latest version', seen with an old number: not held", () => {
    const g = "open Downloads, download Widget button with the latest version";
    assert.equal(gateOf(card(g), { controlsSeen: [{ role: "link", name: "Download Widget 1.0" }] }).status, "not_held");
  });
  it("guard: what the goal says more can't be read from a name: not held, even on a named control", () => {
    const g = "open Downloads, download Widget button with a release date";
    assert.equal(gateOf(card(g), { controlsSeen: [{ role: "link", name: "Download Widget 2.1" }] }).status, "not_held");
  });
  it("twins that ask for a file keep their download not held, whatever control was seen", () => {
    for (const g of ["download the report as CSV", "click Download Widget", "open Downloads and click the Download Widget link", "Download the report from the Reports page", "make sure you can download the app", "export the orders"]) {
      assert.equal(gateOf(card(g), { controlsSeen: [{ role: "link", name: "Download Widget 2.1" }, { role: "link", name: "Download CSV 1" }] }).status, "not_held", g);
      assert.equal(seenControl(g, [{ role: "link", name: "Download Widget 2.1" }]), undefined, g);
    }
  });
  it("an effect-download card with no download outcome is held to the same rule", () => {
    const bare = card(SEE_GOAL, { outcomes: [] });
    assert.equal(gateOf(bare).status, "not_held");
    assert.notEqual(gateOf(bare, { controlsSeen: [{ role: "button", name: "Download Widget 2.1" }] }).status, "not_held");
  });
  it("only a passed step's own check counts as seen: not judged, not loosened", () => {
    const base = { n: 1, title: "t", intent: "t", actions: [], ms: 1, at: 0 } as unknown as StepResult;
    const check: Check = { kind: "element_visible", role: "link", name: "Download Widget 2" };
    assert.deepEqual(controlsSeenBy([{ ...base, check, verdict: "passed" }]), [{ role: "link", name: "Download Widget 2" }]);
    assert.deepEqual(controlsSeenBy([{ ...base, check, verdict: "passed", weak: "its check already held before the step, so it proves little" }]).length, 1);
    assert.deepEqual(controlsSeenBy([{ ...base, check, verdict: "failed" }]), []);
    assert.deepEqual(controlsSeenBy([{ ...base, check, verdict: "passed", judged: { by: "check", reason: "x", image: true } }]), []);
    assert.deepEqual(controlsSeenBy([{ ...base, check, verdict: "passed", weak: "its check was a guess at the page's wording from the goal's words, and the page shows \"x\"" }]), []);
  });
});

describe("the planner's look must hold what the goal says more of the control (planProblem controlMoreUnmeasured)", () => {
  const open = step("Open the Downloads page", { kind: "url_contains", text: "/downloads" });
  it("a name with no number for 'with version number' is sent back; one with it is kept", () => {
    assert.ok(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "link", name: "Download Widget" }), SEE_GOAL));
    assert.ok(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "link", name: "Download Widget for Windows 11" }), SEE_GOAL), "a system's number is no version");
    assert.equal(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "link", name: "Download Widget 2" }), SEE_GOAL), undefined);
    assert.match(planProblem([open, step("See it", { kind: "element_visible", role: "link", name: "Download Widget" })], SEE_GOAL) ?? "", /leaves out what the goal says more of it/);
  });
  it("checks of other things on the way are never sent back for it (words, not a control; other words)", () => {
    // Words on screen are no look at the control (the end gate counts only controls), so not sent back for it.
    assert.equal(controlMoreUnmeasured(step("See the heading", { kind: "text_visible", text: "Download Widget" }), SEE_GOAL), undefined);
    assert.equal(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "heading", name: "Download Widget" }), SEE_GOAL), undefined);
    const label = "open Downloads, download Widget button labelled Get it now";
    for (const name of ["Items", "Submit", "Known issues", "Now playing"]) {
      assert.equal(controlMoreUnmeasured(step("Other", { kind: "element_visible", role: "button", name }), label), undefined, name);
    }
    assert.ok(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "button", name: "Get it" }), label), "most of the label, not all of it");
    assert.ok(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "button", name: "Download Widget" }), label), "the control's words, not its label");
    assert.equal(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "button", name: "Get it now" }), label), undefined);
  });
  it("the --check and polite wordings are held to it too", () => {
    for (const g of ["Open the Downloads page and check it shows a button to download Widget with a version number", "Hello! Could you please go to the Downloads page from the main menu and make sure it shows a button for downloading Widget that has a version number on it? Thanks."]) {
      assert.ok(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "link", name: "Download Widget" }), g), g);
      assert.equal(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "link", name: "Download Widget 3" }), g), undefined, g);
    }
  });
  it("twin: a goal that says nothing more of the control, or asks for a file, is never sent back by it", () => {
    assert.equal(controlMoreUnmeasured(step("See it", { kind: "element_visible", role: "link", name: "Download Widget" }), "check the Download Widget link shows on the Downloads page"), undefined);
    assert.equal(controlMoreUnmeasured(step("Get it", { kind: "element_visible", role: "link", name: "Download Widget" }), "click the Download Widget link with version number"), undefined);
    assert.equal(controlMoreUnmeasured(step("Other", { kind: "url_contains", text: "/downloads" }), SEE_GOAL), undefined, "a check that doesn't name the control");
  });
});

// ---------------------------------------------------------------------------------------------
// Through the run, on a local site, with the AI's over-read download card given to the run.

const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Widget</title><nav><a href="/downloads/">Downloads</a></nav><h1>Widget</h1>`,
  "/downloads/": `<!doctype html><title>Download Widget</title><h1>Download the latest version</h1><a href="/files/widget-2.1.pkg">Download Widget 2.1</a>`,
  "/start-nover": `<!doctype html><title>Widget</title><nav><a href="/nover/">Downloads</a></nav><h1>Widget</h1>`,
  "/nover/": `<!doctype html><title>Downloads</title><h1>Downloads</h1><a href="/files/widget-2.1.pkg">Download Widget</a>`,
  "/start-h1": `<!doctype html><title>Widget</title><nav><a href="/h1ver/">Downloads</a></nav><h1>Widget</h1>`,
  "/h1ver/": `<!doctype html><title>Downloads</title><h1>Download Widget 2.1</h1><p>Coming soon.</p>`,
  "/start-dead": `<!doctype html><title>Widget</title><nav><a href="/dead/">Downloads</a></nav><h1>Widget</h1>`,
  "/dead/": `<!doctype html><title>Downloads</title><h1>Downloads</h1><button disabled>Download Widget 2.1</button>`,
  "/start-old": `<!doctype html><title>Widget</title><nav><a href="/old/">Downloads</a></nav><h1>Widget</h1>`,
  "/old/": `<!doctype html><title>Downloads</title><h1>Download the latest version</h1><p>No downloads right now.</p>`,
  "/start-os": `<!doctype html><title>Widget</title><nav><a href="/os/">Downloads</a></nav><h1>Widget</h1>`,
  "/os/": `<!doctype html><title>Downloads</title><h1>Downloads</h1><a href="/files/widget-2.1.pkg">Download Widget for Windows 11</a>`,
  "/reports": `<!doctype html><title>Reports</title><nav><a href="/reports">Reports</a></nav><h1>Reports</h1><a href="/files/report.csv" download="report.csv">Download CSV</a>`,
};
const BIN = Buffer.from([0x78, 0x61, 0x72, 0x21, 0, 1, 2, 3, 0xff, 0xfe, 0, 0, 9, 8, 7, 0, 0x50, 0x4b, 3, 4]);

let browser: Browser;
let site: Server;
let base = "";
let binHits = 0;
const dirs: string[] = [];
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
      return r.end("name,amount\nTea,3\nTotal,3\n");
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
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-download-gate-"));
  dirs.push(d);
  return d;
};
const runOn = (path: string, goal: string, brain: TesterBrain, goalCard: GoalCard = card(goal)) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 1500, goal, brain, noMedia: true, measuredOnly: true, goalCard });
/** The verdict, or "no plan" when the run ends because no usable plan came (never a PASS). */
const verdictOf = async (run: ReturnType<typeof runOn>) => {
  try {
    return (await run).result.verdict;
  } catch (e) {
    assert.match(String(e), /plan wasn't usable/);
    return "no plan";
  }
};
const why = (r: { steps: { reason?: string; actions: unknown }[]; cardCheck?: unknown }) => JSON.stringify([r.cardCheck, r.steps.map((s) => [s.reason, s.actions])]);

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(first: PlannedStep[], again: PlannedStep[] | undefined, moves: Record<number, Move[]>): TesterBrain & { problems: string[]; downloads: number } {
  let left: Record<string, Move[]> = {};
  const brain = {
    problems: [] as string[],
    downloads: 0,
    async plan(_g: string, _u: string, _given?: string[], _start?: unknown, problem?: string) {
      if (problem) brain.problems.push(problem);
      left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
      return problem && again ? again : first;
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
const openDownloads = (path = "/downloads/") => step("Open the Downloads page", { kind: "url_contains", text: path }, "Click the Downloads link in the main navigation");
const clickDownloads: Record<number, Move[]> = { 1: [(i) => ({ type: "click", ref: refIn(i.snapshot, "link", "Downloads") })] };
const look = (name: string, role = "link") => step("Find versioned Download button", { kind: "element_visible", role, name }, "Look for the Download Widget button that shows a version number, without pressing it");

describe("through the run: an over-read download card on a goal that names a Download button to see", { concurrency: 2 }, () => {
  it("the control seen with its version number: PASS, nothing downloaded, no file asked for", async () => {
    binHits = 0;
    const brain = scripted([openDownloads(), look("Download Widget 2")], undefined, clickDownloads);
    const { result } = await runOn("/", SEE_GOAL, brain);
    assert.equal(result.verdict, "pass", why(result));
    assert.doesNotMatch(why(result), /asks for a file/);
    assert.equal(brain.downloads, 0);
    assert.equal(binHits, 0, "the installer was never fetched");
  });
  it("strict twin: the page's Download link has no version, checked with one: FAIL, never PASS", async () => {
    const brain = scripted([openDownloads("/nover/"), look("Download Widget 2")], undefined, clickDownloads);
    const { result } = await runOn("/start-nover", SEE_GOAL, brain);
    assert.equal(result.verdict, "fail", why(result));
  });
  it("strict twin: the planner checks the link with no version, and keeps doing so: never PASS", async () => {
    const brain = scripted([openDownloads("/nover/"), look("Download Widget")], [openDownloads("/nover/"), look("Download Widget")], clickDownloads);
    assert.notEqual(await verdictOf(runOn("/start-nover", SEE_GOAL, brain)), "pass");
    assert.ok(brain.problems.some((p) => /leaves out what the goal says more of it/.test(p)), "sent back for the version");
  });
  it("trap: the words only in a heading, no control: never PASS", async () => {
    const brain = scripted([openDownloads("/h1ver/"), step("See it", { kind: "text_visible", text: "Download Widget 2.1" })], undefined, clickDownloads);
    const { result } = await runOn("/start-h1", SEE_GOAL, brain);
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("trap: a dead (disabled) Download button: never PASS", async () => {
    const brain = scripted([openDownloads("/dead/"), look("Download Widget 2", "button")], undefined, clickDownloads);
    const { result } = await runOn("/start-dead", SEE_GOAL, brain);
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("trap: the only number is the system's ('for Windows 11'), checked by that name: never PASS", async () => {
    const brain = scripted([openDownloads("/os/"), look("Download Widget for Windows 11")], [openDownloads("/os/"), look("Download Widget for Windows 11")], clickDownloads);
    assert.notEqual(await verdictOf(runOn("/start-os", SEE_GOAL, brain)), "pass");
  });
  it("trap: no such control at all: never PASS", async () => {
    const brain = scripted([openDownloads("/old/"), look("Download Widget 2")], undefined, clickDownloads);
    const { result } = await runOn("/start-old", SEE_GOAL, brain);
    assert.notEqual(result.verdict, "pass", why(result));
  });
});

describe("through the run: goals that ask for a file keep their download card", { concurrency: 2 }, () => {
  it("trap: 'Download the report from the Reports page' with its download check refused, a look at a link instead: never PASS", async () => {
    const g = "Download the report from the Reports page";
    const brain = scripted([step("See the report link", { kind: "element_visible", role: "link", name: "Download CSV" })], undefined, {});
    const { result } = await runOn("/reports", g, brain, card(g, { actions: ["open the Reports page", "download the report"], outcomes: [{ kind: "download", target: "report", place: "Reports" }] }));
    assert.notEqual(result.verdict, "pass", why(result));
  });
  it("twin: 'download the report as CSV' keeps its file check and passes on the file", async () => {
    const g = "download the report as CSV";
    const brain = scripted([step("Download the report", { kind: "download_contains", text: "Total,3" }, "Click Download CSV and read the file")], undefined, { 1: [(i) => ({ type: "download", ref: refIn(i.snapshot, "link", "Download CSV") })] });
    const { result } = await runOn("/reports", g, brain, card(g, { actions: ["download the report as CSV"], outcomes: [{ kind: "download", target: "report" }] }));
    assert.equal(brain.problems.filter((p) => /download check/.test(p)).length, 0);
    assert.equal(result.steps[0]!.check.kind, "download_contains");
    assert.equal(result.verdict, "pass", why(result));
  });
  it("trap twin: 'click Download Widget' keeps file intent: a look at the link alone never PASSes", async () => {
    const g = "open Downloads and click Download Widget";
    const brain = scripted([openDownloads(), step("Click Download Widget", { kind: "element_visible", role: "link", name: "Download Widget 2" }, "Click the Download Widget link")], undefined, clickDownloads);
    const { result } = await runOn("/", g, brain);
    assert.notEqual(result.verdict, "pass", why(result));
    assert.match(why(result), /asks for a file/, "the card's file stays owed");
  });
});
