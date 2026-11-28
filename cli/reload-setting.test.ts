// The project setting "This site doesn't keep data across reloads (a demo or prototype)": off by default,
// the reopen check (proof.ts) stays and catches a row that shows only until a reload. On: the reopen check
// is skipped, the log and the result say so, and the steps' own measured checks decide. A write passed by an
// AI judge alone is still NOT SURE: the setting never adds a pass. Paths: the engine (runTest
// noReloadCheck), the CLI (--no-reload-check, "reloadCheck": false in contextmachines.config.json) and the
// app (the project's setting, passed to its runs).
//   node --test cli/reload-setting.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { RELOAD_CHECK_OFF, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, PlannedStep, TestEvent, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { AppStore } from "./app/data/projects.ts";
import { createApp, type AppHost, type AppItem } from "./app/wire.ts";
import { reloadCheckOff, TEST_OPTIONS } from "./test-command.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-reload-"));
  dirs.push(d);
  return d;
};
let browser: Browser;
let server: Server;
let base = "";

/** A demo app: Save sends the note to the server, which keeps nothing, and adds the row on screen; a reload shows the list empty. */
const DEMO = `<!doctype html><html><head><title>Notes demo</title></head><body>
<h1>Notes</h1>
<label>Name <input id="name"></label> <button type="button" id="save">Save</button>
<div role="status" id="msg"></div>
<table><tbody id="rows"><tr><td>Arm day</td></tr></tbody></table>
<script>
document.getElementById("save").addEventListener("click", () => {
  const tr = document.createElement("tr"); const td = document.createElement("td");
  td.textContent = document.getElementById("name").value; tr.append(td);
  document.getElementById("rows").append(tr);
  document.getElementById("msg").textContent = "Note saved";
  fetch("/notes", { method: "POST", body: td.textContent });
});
</script></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(DEMO);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/notes`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Move = (input: DecideInput) => Action;
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${reEsc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
function brainOf(plan: PlannedStep[], moves: Move[], judge?: () => JudgeAnswer): TesterBrain {
  const left = [...moves];
  return {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      return (left.shift() ?? (() => ({ type: "done" }) as Action))(input);
    },
    ...(judge ? { async judge() {
      return judge();
    } } : {}),
  };
}
const STEP = (check: PlannedStep["check"]): PlannedStep => ({ title: "Add the note", intent: 'Type "Leg day" into Name and press Save to save it.', check });
const moves: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Name"), value: "Leg day" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save") })];
const GOAL = 'Add a note named "Leg day", save it';
const go = (plan: PlannedStep[], o: { noReloadCheck?: boolean; judge?: () => JudgeAnswer } = {}) => {
  const events: TestEvent[] = [];
  return runTest({ goal: GOAL, url: base, dir: tmp(), browser, brain: brainOf(plan, moves, o.judge), checkWaitMs: 800, noMedia: true, ...(o.noReloadCheck ? { noReloadCheck: true } : {}), on: (e) => void events.push(e) }).then((r) => ({ ...r, events }));
};
const said = (events: TestEvent[]) => events.flatMap((e) => (e.type === "phase" || e.type === "working" ? [e.words] : []));

describe("the engine: runTest noReloadCheck", () => {
  it("TRAP off (the default): a save sent to the server that a reload shows gone is NOT SURE, shown not kept; the reopen check ran", async () => {
    const { result, events } = await go([STEP({ kind: "text_visible", text: "Leg day" })]);
    assert.equal(result.verdict, "not_sure", JSON.stringify(result.steps, null, 1));
    assert.match(result.steps.at(-1)!.reason ?? "", /didn.t confirm the change was kept/);
    assert.equal(result.proof?.status, "failed");
    assert.equal(result.reloadCheckOff, undefined);
    assert.ok(said(events).some((w) => /Opening the page again/.test(w)), said(events).join("\n"));
  });

  it("on: the step's own measured check decides (PASS), the page isn't opened again, and the log and result say so", async () => {
    const { result, events } = await go([STEP({ kind: "text_visible", text: "Leg day" })], { noReloadCheck: true });
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
    assert.equal(result.proof, undefined);
    assert.equal(result.reloadCheckOff, RELOAD_CHECK_OFF);
    assert.match(result.reloadCheckOff!, /^the reopen check is off for this site: /);
    assert.ok(said(events).some((w) => w.includes(RELOAD_CHECK_OFF)), said(events).join("\n"));
    assert.ok(!said(events).some((w) => /Opening the page again/.test(w)), said(events).join("\n"));
  });

  it("on: a step whose measured check doesn't hold still doesn't pass", async () => {
    const { result } = await go([STEP({ kind: "text_visible", text: "Shin day" })], { noReloadCheck: true });
    assert.notEqual(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
  });

  it("TRAP on: a write passed only by the AI judge stays NOT SURE, and says the reopen check is off", async () => {
    const { result } = await go([STEP({ kind: "judged", claim: 'The list shows a note named "Leg day"' })], { noReloadCheck: true, judge: () => ({ reasoning: "the list shows it", evidence: ["Note saved"], verdict: "holds" }) });
    assert.equal(result.verdict, "not_sure", JSON.stringify(result.steps, null, 1));
    assert.match(result.steps.at(-1)!.reason ?? "", /an AI judge alone can't pass something made, changed or deleted/);
    assert.ok((result.steps.at(-1)!.reason ?? "").includes(RELOAD_CHECK_OFF), result.steps.at(-1)!.reason ?? "");
    assert.equal(result.proof, undefined);
  });

  it("TRAP on: the AI judge unsure about the write: still NOT SURE (nothing measured to settle it)", async () => {
    const { result } = await go([STEP({ kind: "judged", claim: 'The list shows a note named "Leg day"' })], { noReloadCheck: true, judge: () => ({ reasoning: "can't tell", evidence: [], verdict: "not_sure" }) });
    assert.equal(result.verdict, "not_sure", JSON.stringify(result.steps, null, 1));
  });
});

describe("the CLI: --no-reload-check and \"reloadCheck\": false", () => {
  it("the flag is in the test options (and so in docs/test.md, access.test.ts)", () => {
    assert.ok(TEST_OPTIONS.some(([f]) => f === "--no-reload-check"));
  });
  it("the flag turns it off; the project config's \"reloadCheck\": false does too; anything else leaves it on", () => {
    const d = tmp();
    assert.equal(reloadCheckOff(true, d), true);
    assert.equal(reloadCheckOff(undefined, d), false, "no config file");
    writeFileSync(join(d, "contextmachines.config.json"), JSON.stringify({ url: "http://127.0.0.1:1/", reloadCheck: false }));
    assert.equal(reloadCheckOff(undefined, d), true);
    writeFileSync(join(d, "contextmachines.config.json"), JSON.stringify({ reloadCheck: true }));
    assert.equal(reloadCheckOff(undefined, d), false);
    writeFileSync(join(d, "contextmachines.config.json"), JSON.stringify({ reloadCheck: "no" }));
    assert.equal(reloadCheckOff(undefined, d), false, "only false turns it off");
    writeFileSync(join(d, "contextmachines.config.json"), "{ broken");
    assert.equal(reloadCheckOff(undefined, d), false, "a broken config leaves it on");
  });
});

describe("the app: the project's setting", () => {
  it("is stored with the project: true sets it, false clears it, anything else is refused", () => {
    const s = new AppStore(tmp());
    const p = s.createProject({ url: "http://127.0.0.1:4000", dir: tmp() });
    assert.equal(p.noReloadCheck, undefined);
    assert.equal(s.updateProject(p.id, { noReloadCheck: true }).noReloadCheck, true);
    assert.equal(s.updateProject(p.id, { name: "Demo" }).noReloadCheck, true, "another edit keeps it");
    assert.equal(s.updateProject(p.id, { noReloadCheck: false }).noReloadCheck, undefined);
    assert.throws(() => s.updateProject(p.id, { noReloadCheck: "yes" }));
  });

  it("a run of the project's items gets noReloadCheck only while it is on", async () => {
    const dir = tmp();
    const ran: AppItem[][] = [];
    const host = {
      outDir: join(dir, "contextmachines"), projectDir: dir, ai: undefined, vars: {}, mask: (w: string) => w, allowHosts: [], headed: false,
      emit: () => {}, busy: () => false, stop: async () => false, run: (items: AppItem[]) => void ran.push(items), begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
      viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1",
      accountsView: () => ({ ok: true, host: "127.0.0.1", accounts: [] }),
    } as unknown as AppHost;
    const app = createApp(host);
    const call = async (method: string, path: string, body?: unknown) => (await app.data.dispatch(method, path, body)).body as Record<string, unknown>;
    const pid = ((await call("POST", "/api/projects", { name: "Demo", url: "http://127.0.0.1:4999/" })).project as { id: string }).id;
    const other = ((await call("POST", "/api/projects", { name: "Real", url: "http://127.0.0.1:4998/" })).project as { id: string }).id;
    await call("POST", `/api/projects/${pid}`, { noReloadCheck: true });
    await call("POST", "/api/runs", { projectId: pid, goal: "Add a note named Leg day", source: "manual" });
    const item = ran.at(-1)![0]!;
    assert.equal((app.runExtras("a", item) as { noReloadCheck?: boolean }).noReloadCheck, true);
    await call("POST", "/api/runs", { projectId: other, goal: "Add a note named Leg day", source: "manual" });
    assert.equal((app.runExtras("b", ran.at(-1)![0]!) as { noReloadCheck?: boolean }).noReloadCheck, undefined, "another project's run keeps it on");
    await call("POST", `/api/projects/${pid}`, { noReloadCheck: false });
    assert.equal((app.runExtras("c", item) as { noReloadCheck?: boolean }).noReloadCheck, undefined);
  });
});
