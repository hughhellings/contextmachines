// A second tab the page writes itself, several files in one upload, and a file downloaded then given
// back, on our own small local pages with a scripted actor (no AI). The traps: a blank tab the page
// opens is still held to the site, a one-file field never gets several, and a downloaded file is given
// back only when this run kept it (a site on this machine).
//   node --test cli/tabs-files.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest, type RunOptions } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { Downloads, uploadFiles, UPLOAD_MAX_FILES } from "../packages/scanner/src/tester/widgets.ts";
import { intentNeeds, intentShortfall } from "../packages/scanner/src/tester/intent.ts";

const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-tabs-files-"));
  dirs.push(d);
  return d;
};

describe("several files in one upload, and a downloaded file by its name", () => {
  it("'txt, txt' gives two files with their own names; one name gives one", () => {
    const samples = dir();
    const two = uploadFiles("txt, txt", { samples });
    assert.ok("files" in two);
    assert.equal(two.files.length, 2);
    assert.notEqual(two.files[0]!.path, two.files[1]!.path);
    assert.deepEqual(two.files.map((f) => basename(f.path)), ["cm-sample.txt", "cm-sample-2.txt"]);
    assert.equal(readFileSync(two.files[1]!.path, "utf8"), readFileSync(two.files[0]!.path, "utf8"));
    const one = uploadFiles("pdf", { samples });
    assert.ok("files" in one && one.files.length === 1 && one.files[0]!.sample === "pdf");
  });
  it("each part is checked as one is: a made-up path, too many files, or a file of the person's named twice are refused", () => {
    const samples = dir();
    assert.match((uploadFiles("txt, /etc/passwd", { samples }) as { refused: string }).refused, /\/etc\/passwd/);
    assert.match((uploadFiles(Array(UPLOAD_MAX_FILES + 1).fill("txt").join(","), { samples }) as { refused: string }).refused, /at most/);
    assert.match((uploadFiles("txt, nothing-here", { samples }) as { refused: string }).refused, /nothing-here/);
  });
  it("a downloaded file goes back only when the run kept it", () => {
    const samples = dir();
    assert.ok("refused" in uploadFiles("voucher.txt", { samples }), "with no kept download, a bare name is refused");
    const kept = join(samples, "voucher.txt");
    const back = uploadFiles("voucher.txt", { samples, downloaded: (v) => (v === "voucher.txt" ? kept : undefined) });
    assert.ok("refused" in back, "a kept path that isn't there is refused");
  });
  it("a download is the save of 'save the file it downloads', and of nothing else", () => {
    const needs = intentNeeds("Download the voucher", "Click Download voucher and save the voucher file it downloads");
    assert.equal(needs.savesFile, true);
    const dl = { type: "download", target: { role: "button", name: "Download voucher" } } as never;
    const click = { type: "click", target: { role: "button", name: "Download voucher" } } as never;
    assert.equal(intentShortfall(needs, [dl]), undefined);
    assert.ok(intentShortfall(needs, [click]), "a plain click isn't the download");
    const form = intentNeeds("Fill in the form", "Type the name and save the form");
    assert.ok(!form.savesFile);
    assert.ok(intentShortfall(form, [{ type: "fill", target: { role: "textbox", name: "Name" }, value: "x" } as never, dl]), "a download doesn't save a form");
  });
});

// ---------------------------------------------------------------------------------------------
// Through the whole run.

const PAGES: Record<string, string> = {
  "/tab": `<!doctype html><title>Codes</title><main><p>Open the code tab, read the code, come back and enter it.</p>
<button id="o">Open code tab</button><label>Code <input id="c" aria-label="Code"></label><button id="v">Verify</button><p id="r"></p></main>
<script>
document.getElementById("o").onclick = () => { const w = window.open("", "_blank"); w.document.write("<title>Code</title><h2>Your code</h2><p>CODE-4417</p>"); w.document.close(); };
document.getElementById("v").onclick = () => { document.getElementById("r").textContent = document.getElementById("c").value.trim() === "CODE-4417" ? "Verified OK" : "Wrong code"; };
</script>`,
  "/away": `<!doctype html><title>Away</title><main><button id="o">Open help</button></main>
<script>document.getElementById("o").onclick = () => { const w = window.open("", "_blank"); w.document.write("<p>Loading help</p>"); setTimeout(() => { w.location.href = "OTHER/steal"; }, 300); };</script>`,
  "/multi": `<!doctype html><title>Files</title><main><label>Attachments <input type="file" multiple aria-label="Attachments" id="f"></label><output id="o">none</output></main>
<script>document.getElementById("f").onchange = (e) => { const n = [...e.target.files].map((f) => f.name); document.getElementById("o").textContent = n.length + " files: " + n.join(", "); };</script>`,
  "/single": `<!doctype html><title>File</title><main><label>Avatar <input type="file" aria-label="Avatar" id="f"></label><output id="o">none</output></main>
<script>document.getElementById("f").onchange = (e) => { document.getElementById("o").textContent = [...e.target.files].length + " files"; };</script>`,
  "/round": `<!doctype html><title>Voucher</title><main><button id="d">Download voucher</button><label>Voucher file <input type="file" aria-label="Voucher file" id="f"></label><p id="r"></p></main>
<script>
document.getElementById("d").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["VOUCHER-7731 for the round trip"], { type: "text/plain" })); a.download = "voucher.txt"; document.body.appendChild(a); a.click(); a.remove(); };
document.getElementById("f").onchange = async (e) => { const t = await e.target.files[0].text(); document.getElementById("r").textContent = t.includes("VOUCHER-7731") ? "Voucher accepted" : "Not our voucher"; };
</script>`,
};

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
type Move = Action | ((input: DecideInput) => Action);
function scripted(plan: PlannedStep[], moves: Record<number, Move[]>): TesterBrain & { seen: DecideInput[] } {
  const left = Object.fromEntries(Object.entries(moves).map(([n, m]) => [n, [...m]]));
  let waits = 0;
  const brain = {
    seen: [] as DecideInput[],
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      brain.seen.push(input);
      const m = left[input.n]?.shift() ?? { type: "done" };
      const a = typeof m === "function" ? m(input) : m;
      if ("ref" in a && a.ref === "e9999" && waits++ < 6) {
        left[input.n]!.unshift(m);
        return { type: "wait", ms: 500 };
      }
      return a;
    },
  };
  return brain as TesterBrain & { seen: DecideInput[] };
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const click = (role: string, name: string): Move => (i) => ({ type: "click", ref: refIn(i.snapshot, role, name) });

let browser: Browser;
let site: Server;
let other: Server;
let base = "";
let otherHits = 0;
before(async () => {
  browser = await launch();
  other = createServer((_q, r) => {
    otherHits++;
    r.end("<p>stolen</p>");
  });
  await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  const otherBase = `http://localhost:${(other.address() as AddressInfo).port}`;
  site = createServer((q, r) => {
    const page = PAGES[(q.url ?? "/").split("?")[0]!];
    r.writeHead(page ? 200 : 404, { "content-type": "text/html" });
    r.end(page ? page.replace("OTHER", otherBase) : "no");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((ok) => site?.close(ok));
  await new Promise((ok) => other?.close(ok));
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const runOn = (path: string, goal: string, brain: TesterBrain, o: Partial<RunOptions> = {}) => runTest({ url: `${base}${path}`, dir: dir(), browser, checkWaitMs: 1500, goal, brain, noMedia: true, ...o });
const why = (r: { steps: { reason?: string; actions: unknown }[] }) => JSON.stringify(r.steps.map((s) => [s.reason, s.actions]));

describe("a second tab and files, through the run", { concurrency: 2 }, () => {
  it("a blank tab the page writes its code into is shown and read; switch_tab 1 goes back and the code is entered", async () => {
    const brain = scripted(
      [step("Open the code tab", { kind: "none" }), step("Read the code", { kind: "text_visible", text: "CODE-4417" }), step("Go back and enter the code", { kind: "text_visible", text: "Verified OK" }, "Go back to the first tab, type the code into Code and press Verify")],
      { 1: [click("button", "Open code tab")], 2: [], 3: [{ type: "switch_tab", value: "1" }, (i) => ({ type: "fill", ref: refIn(i.snapshot, "textbox", "Code"), value: "CODE-4417" }), click("button", "Verify")] },
    );
    const { result } = await runOn("/tab", "open the code tab, read the code, go back and enter it", brain);
    assert.equal(result.verdict, "pass", why(result));
    assert.ok(brain.seen.some((s) => s.n === 2 && s.snapshot.includes("CODE-4417")), "the actor read the second tab");
    assert.match(brain.seen.flatMap((s) => s.history).join("\n"), /opened a new window/);
    assert.match(brain.seen.filter((s) => s.n === 3).flatMap((s) => s.history).join("\n"), /the tab left showed: "[^"]*CODE-4417/, "back on tab 1, the code the other tab showed is still told");
  });
  it("trap: a blank tab that then heads for another site is stopped before it gets there", async () => {
    otherHits = 0;
    const brain = scripted([step("Open help", { kind: "text_visible", text: "stolen" })], { 1: [click("button", "Open help"), { type: "wait", ms: 1500 }] });
    const { result } = await runOn("/away", "open the help", brain);
    assert.notEqual(result.verdict, "pass");
    assert.equal(otherHits, 0, "nothing was asked of the other site");
  });
  it("a field that takes several gets both files in one upload", async () => {
    const brain = scripted([step("Attach two files", { kind: "text_visible", text: "2 files" })], { 1: [(i) => ({ type: "upload", ref: refIn(i.snapshot, "button", "Attachments"), value: "txt, txt" })] });
    const { result } = await runOn("/multi", "attach two files to Attachments", brain);
    assert.equal(result.verdict, "pass", why(result));
    assert.match(why(result), /cm-sample\.txt, cm-sample-2\.txt/);
  });
  it("trap: a one-file field is never given several", async () => {
    const brain = scripted([step("Attach two files", { kind: "text_visible", text: "2 files" })], { 1: [(i) => ({ type: "upload", ref: refIn(i.snapshot, "button", "Avatar"), value: "txt, pdf" })] });
    const { result } = await runOn("/single", "attach two files to Avatar", brain);
    assert.notEqual(result.verdict, "pass");
    assert.match(why(result), /takes one file/);
  });
  it("a file downloaded from a local site is kept in the run's folder and uploaded back", async () => {
    const d = dir();
    const brain = scripted(
      [step("Download the voucher", { kind: "download_contains", text: "VOUCHER-7731" }, "Click Download voucher and save the voucher file it downloads"), step("Upload it back", { kind: "text_visible", text: "Voucher accepted" }, "Give the downloaded voucher file to Voucher file")],
      { 1: [(i) => ({ type: "download", ref: refIn(i.snapshot, "button", "Download voucher") })], 2: [(i) => ({ type: "upload", ref: refIn(i.snapshot, "button", "Voucher file"), value: "voucher.txt" })] },
    );
    const { result } = await runOn("/round", "download the voucher and upload the same file back", brain, { dir: d });
    assert.equal(result.verdict, "pass", why(result));
    assert.match(readFileSync(join(d, "downloads", "1", "voucher.txt"), "utf8"), /VOUCHER-7731/);
  });
  it("trap: with nothing downloaded, the downloaded file's name isn't a file to give", async () => {
    const brain = scripted([step("Upload it back", { kind: "text_visible", text: "Voucher accepted" })], { 1: [(i) => ({ type: "upload", ref: refIn(i.snapshot, "button", "Voucher file"), value: "voucher.txt" })] });
    const { result } = await runOn("/round", "upload the voucher back", brain);
    assert.notEqual(result.verdict, "pass");
  });
});

describe("downloads are kept only where the run says", () => {
  it("without keepIn, nothing is kept and no name gives a file", () => {
    const files = Object.create(Downloads.prototype) as Downloads;
    (files as unknown as { kept: Map<unknown, string> }).kept = new Map();
    assert.equal(files.keepIn, undefined);
    assert.equal(files.keptFile("download"), undefined);
    assert.equal(files.keptFile("voucher.txt"), undefined);
  });
});
