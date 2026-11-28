// A save the site refuses because of the data it would go into ("the shelf was archived"), with
// nothing on the form that could change that: the run ends BLOCKED SEED_DATA_MISSING with what to add
// on the site, never a pass and never a made-up record. Our own small local page, a scripted actor, no AI.
//   node --test cli/seed-data.test.ts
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
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const REFUSAL = "Nothing was saved. No jar can go on it, as the shelf was archived last week.";
const PAGE = `<!doctype html><title>Pantry</title>
<h1>Add a jar</h1>
<p>Shelf: Top shelf (archived)</p>
<form id="f"><label>Jar name <input name="jar"></label> <button type="submit">Save jar</button></form>
<p role="alert" id="msg"></p>
<script>
document.getElementById("f").onsubmit = async (e) => {
  e.preventDefault();
  await fetch("/pantry/refused?jar=" + encodeURIComponent(new FormData(e.target).get("jar") || ""));
  document.getElementById("msg").textContent = ${JSON.stringify(REFUSAL)};
};
</script>`;

let browser: Browser;
let server: Server;
let base = "";
const hits: string[] = [];
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    hits.push(req.url ?? "");
    if ((req.url ?? "").startsWith("/pantry/refused")) return void res.writeHead(200, { "content-type": "text/plain" }).end("refused");
    res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((done) => server.close(() => done()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-seed-data-"));
  dirs.push(d);
  return d;
};

type Move = (input: DecideInput) => Action;
const refOf = (snapshot: string, role: string, name: string): string => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in the snapshot`);
  return m[1]!;
};
const ONE: PlannedStep = { title: "Add a jar", intent: "Type a jar name and press Save jar.", check: { kind: "text_visible", text: "Jar saved" } };
function scripted(moves: Move[]): TesterBrain {
  const left = [...moves];
  return {
    async plan() {
      return [ONE];
    },
    async decide(input) {
      return (left.shift() ?? (() => ({ type: "stuck", why: "the save was refused" })))(input);
    },
    async judge() {
      return { reasoning: "the jar shows as saved", evidence: ["Jar saved"], verdict: "holds" };
    },
  };
}

describe("a refusal about the data, with nothing on the form to change it", () => {
  it("ends BLOCKED SEED_DATA_MISSING with what to add, in the setup group; never a pass", async () => {
    const from = hits.length;
    const brain = scripted([(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Jar name"), value: "Test jam" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save jar") })]);
    const { result } = await runTest({ goal: "add a jar called Test jam", url: `${base}/pantry/new`, dir: tmp(), browser, brain, checkWaitMs: 500 });
    assert.equal(result.verdict, "blocked", JSON.stringify(result.steps, null, 1));
    assert.equal(result.code, "SEED_DATA_MISSING");
    assert.equal(result.steps[0]!.blockedGroup, "setup");
    assert.match(result.steps[0]!.reason ?? "", /the shelf was archived last week.*Nothing on the form could change that.*Add a shelf the site accepts on the site itself/);
    assert.equal(hits.slice(from).filter((h) => h.startsWith("/pantry/refused")).length, 1, "the save was tried once, as typed");
    assert.equal(result.recoveries, undefined);
  });
});
