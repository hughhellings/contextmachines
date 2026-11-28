// A page that saves as you type, with no Save button: the step isn't held to
// a save press it can't make, but it never passes on the write or the page's "Saved" alone. It waits for
// its own fresh-page-load proof: only a strong "kept" of that step's own typed values keeps it passed.
// Unmeasured, weak, the reopen check off, a stopped run or a later step that didn't pass: NOT SURE.
// Same-site writes only. Our own small local pages; no outside network.
//   node --test cli/autosave.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { AUTOSAVED_LABEL, intentNeeds, intentShortfall } from "../packages/scanner/src/tester/intent.ts";
import { proofPlan, requestsSay, type ProofAct } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { RELOAD_CHECK_OFF, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TestEvent, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("intentShortfall: three results", () => {
  const needs = intentNeeds("Write the notes", "Type the notes and save them.");
  const fill: CachedAction = { type: "fill", target: { role: "textbox", name: "Notes", nth: 0 }, value: "Calm entry, waited" } as CachedAction;
  const save: CachedAction = { type: "click", target: { role: "button", name: "Save", nth: 0 } } as CachedAction;
  it("a save pressed after the typing: nothing short", () => {
    assert.equal(intentShortfall(needs, [fill, save]), undefined);
  });
  it("no save pressed and nothing seen: the shortfall, as before", () => {
    const s = intentShortfall(needs, [fill]);
    assert.ok(s && !s.autosaved && !s.tried);
    assert.match(s.why, /no save or submit button was pressed/);
  });
  it("no save pressed, a write tied to the typing and no save-like control left: autosaved, waiting for proof", () => {
    const s = intentShortfall(needs, [fill], [], { wrote: true });
    assert.equal(s?.autosaved, true);
    assert.equal(s?.why, AUTOSAVED_LABEL);
  });
  it("TRAP a save-like control still on the page (a draft with Publish): the shortfall stays", () => {
    const s = intentShortfall(needs, [fill], [], { wrote: true, saveControl: "Publish" });
    assert.ok(s && !s.autosaved);
  });
  it("TRAP no write seen (a page that only says Saved): the shortfall stays", () => {
    assert.ok(!intentShortfall(needs, [fill], [], { wrote: false })?.autosaved);
  });
  it("TRAP only a search typed: never autosaved", () => {
    const search = { type: "fill", target: { role: "combobox", name: "Find", nth: 0 }, value: "apple" } as CachedAction;
    assert.ok(!intentShortfall(needs, [search], [], { wrote: true })?.autosaved);
  });
  it("saved by itself to another host: said so, not autosaved, not 'no save pressed'", () => {
    const s = intentShortfall(needs, [fill], [], { wrote: false, elsewhere: "db.example.test" });
    assert.ok(s && s.elsewhere && !s.autosaved && !s.tried);
    assert.match(s.why, /another address \(db\.example\.test\)/);
    assert.ok(!intentShortfall(needs, [fill], [], { wrote: false, elsewhere: "db.example.test", saveControl: "Publish" })?.elsewhere, "a Publish still to press keeps the shortfall");
  });
  it("TRAP a save tried and refused: still the FAIL that says so", () => {
    const s = intentShortfall(needs, [fill], [save], { wrote: true });
    assert.equal(s?.tried, true);
  });
});

describe("requestsSay: writes tied to the typing (no press)", () => {
  it("late writes count; the save failed only when every one failed", () => {
    const reqs = [
      { seq: 3, method: "POST", path: "/track", status: 500, failed: "status 500" },
      { seq: 3, method: "POST", path: "/api/note", status: 200, late: true },
    ];
    assert.equal(requestsSay(reqs, undefined, 3).ok, true);
    assert.equal(requestsSay(reqs, undefined, 3).failed, undefined);
    const bad = [{ seq: 3, method: "POST", path: "/api/note", status: 500, failed: "status 500", late: true }];
    assert.match(requestsSay(bad, undefined, 3).failed ?? "", /every write sent after the typing failed/);
    assert.equal(requestsSay([], undefined, 3).failed, undefined);
  });
});

describe("proofPlan: a step's own values", () => {
  it("the acts of one step measure that step's typing, not a later group's", () => {
    const acts: ProofAct[] = [
      { seq: 0, type: "fill", role: "textbox", name: "Notes", value: "Calm entry, waited" },
      { seq: 1, type: "fill", role: "textbox", name: "Title", value: "Kick-off notes" },
      { seq: 2, type: "click", role: "button", name: "Save" },
    ];
    const whole = proofPlan("", acts);
    assert.equal(whole.kind, "persists");
    if (whole.kind === "persists") assert.ok(whole.values.includes("Kick-off notes"));
    const mine = proofPlan("", acts.filter((a) => a.seq === 0));
    assert.deepEqual(mine.kind === "persists" ? [mine.values, mine.press] : mine, [["Calm entry, waited"], undefined]);
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-autosave-"));
  dirs.push(d);
  return d;
};
/** Each page's note as the server keeps it, and the mixed page's saved titles. */
const notes = new Map<string, string>();
const titles: string[] = [];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** How each page saves its notes box. */
const SAVES: Record<string, string> = {
  good: "await fetch('/api/note?m=good', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: box.value }) });",
  edit: "await fetch('/api/note?m=edit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: box.value }) });",
  draft: "await fetch('/api/note?m=draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: box.value }) });",
  draftlink: "await fetch('/api/note?m=draftlink', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: box.value }) });",
  sticky: "await fetch('/api/note?m=sticky', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: box.value }) });",
  telemetry: "await fetch('/api/track', { method: 'POST', body: '{\"e\":\"typing\"}' });",
  mixed: "await fetch('/api/track', { method: 'POST', body: '{\"e\":\"typing\"}' });",
  fake: "",
  local: "localStorage.setItem('notes', box.value);",
  // A database service on another host (localhost, not 127.0.0.1): plain text, so no preflight.
  away: "await fetch(location.origin.replace('127.0.0.1', 'localhost') + '/rest/v1/expenses?m=away', { method: 'PATCH', body: box.value });",
  // The same, held back 2.5 s after the typing (debounced) before it goes.
  awayslow: "st.textContent = 'Saved'; await new Promise((r) => setTimeout(r, 2500)); await fetch(location.origin.replace('127.0.0.1', 'localhost') + '/rest/v1/expenses?m=awayslow', { method: 'PATCH', body: box.value });",
  // The same, with the page's own "Add a folder" button outside the notes (not this box's save).
  awayadd: "await fetch(location.origin.replace('127.0.0.1', 'localhost') + '/rest/v1/expenses?m=awayadd', { method: 'PATCH', body: box.value });",
  // Sent to another host, which answers 200 and keeps nothing.
  awaylost: "await fetch(location.origin.replace('127.0.0.1', 'localhost') + '/rest/v1/expenses?m=lost', { method: 'PATCH', body: box.value });",
};

/** The mixed page's summary: a separate form with a real Save, on its own page (never beside the notes box). */
const titleForm = (saved: boolean) => `<form method="post" action="/title"><label>Title <input name="title" id="title"></label> <button>Save</button></form>${saved ? "<p>Title saved</p>" : ""}<ul>${titles.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`;

function page(m: string): string {
  const stored = notes.get(m) ?? "";
  return `<!doctype html><html><head><title>Invoice notes</title></head><body>
<h1>Invoice 1</h1>
<nav><a href="/summary?m=${m}">Summary</a></nav>
<section class="card" aria-label="Invoice details" style="border:1px solid #ccc;padding:8px;max-height:300px;overflow:auto">
  <h2>Notes</h2>
  <label for="notes">Notes</label>
  <textarea id="notes" placeholder="Add notes">${esc(stored)}</textarea>
  <p role="status" id="st"></p>
  ${m === "draft" ? '<button type="button" id="pub">Publish</button>' : ""}
  ${m === "draftlink" ? '<a class="btn" href="#" id="pub">Publish</a>' : ""}
</section>
${m === "awayadd" ? '<aside><button type="button">Add a folder</button></aside>' : ""}
${m === "sticky" ? '<footer style="position:sticky;bottom:0;background:#eee"><button type="button">Save changes</button></footer>' : ""}
<script>
const box = document.getElementById('notes'), st = document.getElementById('st'); let t;
${m === "local" ? "box.value = localStorage.getItem('notes') || '';" : ""}
box.addEventListener('input', () => { st.textContent = 'Saving…'; clearTimeout(t); t = setTimeout(async () => { ${SAVES[m] ?? ""} st.textContent = 'Saved'; }, 300); });
</script></body></html>`;
}

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const m = u.searchParams.get("m") ?? "";
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method === "POST" && u.pathname === "/api/note") {
        notes.set(m, (JSON.parse(body) as { text: string }).text);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end('{"ok":true}');
      }
      if (req.method === "PATCH" && u.pathname === "/rest/v1/expenses") {
        if (m !== "lost") notes.set(m, body);
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
        return res.end("[]");
      }
      if (req.method === "POST" && u.pathname === "/api/track") {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === "POST" && u.pathname === "/title") {
        titles.push(new URLSearchParams(body).get("title") ?? "");
        res.writeHead(303, { location: "/summary?m=mixed&saved=1" });
        return res.end();
      }
      if (u.pathname === "/summary") {
        res.writeHead(200, { "content-type": "text/html" });
        return res.end(`<!doctype html><html><head><title>Summary</title></head><body><h1>Summary page</h1><p>${esc(notes.get(m) ?? "")}</p>${m === "mixed" ? titleForm(u.searchParams.has("saved")) : ""}</body></html>`);
      }
      const key = u.pathname.slice(1);
      if (key in SAVES) {
        res.writeHead(200, { "content-type": "text/html" });
        return res.end(page(key));
      }
      res.writeHead(404);
      res.end("no");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
const NOTE = "Calm entry, waited for the pullback";
const NOTES_STEP: PlannedStep = { title: "Write the invoice notes", intent: `Type "${NOTE}" into Notes and save it (press Save if there is one; some pages save as you type).`, check: { kind: "text_visible", text: "Saved" } };
const SUMMARY_STEP = (text = "Summary page"): PlannedStep => ({ title: "Open the summary", intent: "Click Summary.", check: { kind: "text_visible", text } });
const fillNotes: Move = (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Notes"), value: NOTE });
const done: Move = () => ({ type: "done" }) as Action;
const clickSummary: Move = (i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Summary") });

async function go(path: string, plan: PlannedStep[], moves: Move[], o: { noReloadCheck?: boolean; checkWaitMs?: number } = {}) {
  const left = [...moves];
  const problems: string[] = [];
  const brain: TesterBrain = {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      if (input.problem) problems.push(input.problem);
      return (left.shift() ?? done)(input);
    },
  };
  const events: TestEvent[] = [];
  const r = await runTest({ goal: "Write invoice notes and save them", url: `${origin}/${path}`, dir: tmp(), browser, brain, checkWaitMs: o.checkWaitMs ?? 800, noMedia: true, ...(o.noReloadCheck ? { noReloadCheck: true } : {}), on: (e) => void events.push(e) });
  return { ...r, problems, events };
}
const dump = (r: { result: { steps: unknown[] } }) => JSON.stringify(r.result.steps.map((s) => { const { actions: _a, ...rest } = s as { actions: unknown }; return rest; }), null, 1);

describe("a page that saves as you type", () => {
  it("autosave-good (the box inside a panel): PASS through the fresh load, never told to press save", async () => {
    notes.delete("good");
    const r = await go("good", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.ok(!r.problems.some((p) => /Not finished/.test(p)), r.problems.join("\n"));
    assert.match(r.result.steps[0]!.autosaved ?? "", /^saved by itself as you typed, and kept: .*holds/);
    assert.equal(r.result.proof?.status, "held");
    assert.equal(r.result.proof?.strength, "strong");
  });

  it("autosave-edit: old text changed, saved by itself, a later step runs: PASS with every step run", async () => {
    notes.set("edit", "Old note from last week");
    const r = await go("edit", [NOTES_STEP, SUMMARY_STEP(NOTE)], [fillNotes, done, clickSummary, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.deepEqual(r.result.steps.map((s) => s.verdict), ["passed", "passed"]);
    assert.match(r.result.steps[0]!.autosaved ?? "", /and kept/);
  });

  it("TRAP autosave-fake: says Saved, sends nothing: NOT SURE, still short of a save", async () => {
    const r = await go("fake", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.match(r.result.steps[0]!.reason ?? "", /no save or submit button was pressed/);
    assert.equal(r.result.steps[0]!.autosaved, undefined);
  });

  it("TRAP autosave-local: kept only in this browser's storage: NOT SURE", async () => {
    const r = await go("local", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
  });

  it("TRAP autosave-telemetry: typing sends a same-site analytics write, nothing is kept: NOT SURE", async () => {
    const r = await go("telemetry", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.match(r.result.steps[0]!.reason ?? "", /seemed to save this as you typed, but opening the page again didn't show it was kept/);
  });

  it("autosave-away: saved as typed to another host (a database service): passed for now, the fresh load in a new browser settles it (PASS)", async () => {
    notes.delete("away");
    const r = await go("away", [NOTES_STEP], [fillNotes, done]);
    assert.equal(notes.get("away"), NOTE, "the page really saved it, elsewhere");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(r.result.steps[0]!.autosaved ?? "", /^saved by itself as you typed, and kept: /);
    assert.ok(!r.problems.some((p) => /Not finished/.test(p)), "the actor is never told to press save");
    const wrote = (r.result.log ?? []).find((e) => e.kind === "write" && /localhost.*\/rest\/v1\/expenses/.test(e.url ?? ""));
    assert.ok(wrote && wrote.method === "PATCH" && wrote.status === 200, `the run's log names the save and where it went: ${JSON.stringify(r.result.log)}`);
    assert.doesNotMatch(JSON.stringify(r.result.log), new RegExp(NOTE), "never what was saved");
  });

  it("autosave-away, debounced 2.5 s: the save is waited for, not 'no save pressed' (PASS)", async () => {
    notes.delete("awayslow");
    const r = await go("awayslow", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.ok(!r.problems.some((p) => /Not finished/.test(p)), r.problems.join("\n"));
  });

  it("autosave-away beside the page's own 'Add a folder' button: that's not this box's save (PASS)", async () => {
    notes.delete("awayadd");
    const r = await go("awayadd", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.ok(!r.problems.some((p) => /Not finished/.test(p)), r.problems.join("\n"));
  });

  it("TRAP autosave-away, the other host keeps nothing: NOT SURE, never a pass", async () => {
    const r = await go("awaylost", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
  });

  const unsureRun = async (path: string, plan: PlannedStep[], moves: Move[]) => {
    const left = [...moves];
    const brain: TesterBrain = {
      async plan() { return plan; },
      async decide(input: DecideInput) { return (left.shift() ?? done)(input); },
      async judge() { return { reasoning: "only in the box", evidence: [], verdict: "not_sure" }; },
    };
    return runTest({ goal: "Write invoice notes and save them, then open the summary", url: `${origin}/${path}`, dir: tmp(), browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
  };
  const JUDGED_NOTES: PlannedStep = { ...NOTES_STEP, check: { kind: "judged", claim: `The notes read ${NOTE} outside an edit box` } };

  it("a save step the judge is unsure of, saved to another host, a step after it: runs on, the fresh load settles it (PASS, measured)", async () => {
    notes.delete("away");
    const r = await unsureRun("away", [JUDGED_NOTES, SUMMARY_STEP(NOTE)], [fillNotes, done, clickSummary, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.deepEqual(r.result.steps.map((s) => s.verdict), ["passed", "passed"]);
    assert.match(r.result.steps[0]!.reason ?? "", /^measured, not judged: .*\(the AI judge alone wasn't sure: only in the box\)/);
  });

  it("reload step: the saved note shows only inside its box after a fresh load: not a FAIL; the end's proof decides (PASS)", async () => {
    notes.delete("away");
    const reload: PlannedStep = { title: "Reload and check the notes", intent: "Reload the page and look at the notes.", check: { kind: "text_visible", text: NOTE } };
    const r = await unsureRun("away", [JUDGED_NOTES, reload], [fillNotes, done, () => ({ type: "navigate", url: `${origin}/away` }) as Action, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(r.result.steps[1]!.weak ?? "", /shows in its box on a page loaded fresh/);
  });

  it("TRAP reload step, the note kept only in this browser (it shows after the reload, from its own copy): NOT SURE", async () => {
    const reload: PlannedStep = { title: "Reload and check the notes", intent: "Reload the page and look at the notes.", check: { kind: "text_visible", text: NOTE } };
    const r = await unsureRun("local", [JUDGED_NOTES, reload], [fillNotes, done, () => ({ type: "navigate", url: `${origin}/local` }) as Action, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
  });

  it("TRAP reload step, the box holds it only because nothing reloaded (the typing still there): still FAIL", async () => {
    notes.delete("away");
    const look: PlannedStep = { title: "Check the notes", intent: "Look at the notes.", check: { kind: "text_visible", text: NOTE } };
    const r = await unsureRun("away", [JUDGED_NOTES, look], [fillNotes, done, done]);
    assert.notEqual(r.result.steps[1]!.verdict, "passed", dump(r));
  });

  it("trap: the same, but the note kept only in this browser: NOT SURE, saying the fresh load didn't settle it", async () => {
    const r = await unsureRun("local", [JUDGED_NOTES, SUMMARY_STEP("Summary page")], [fillNotes, done, clickSummary, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.match(r.result.steps[0]!.reason ?? "", /the AI judge wasn't sure.*opening the page again didn't settle it/);
  });

  it("the last step the judge is unsure of, saved to another host: the reason says where it went, and the fresh load still decides", async () => {
    notes.delete("away");
    const r = await unsureRun("away", [JUDGED_NOTES], [fillNotes, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(r.result.steps[0]!.reason ?? "", /^measured, not judged: .*the site kept it/);
  });

  it("TRAP draft-needs-publish: a draft saved as typed, Publish still in the card: the shortfall stays", async () => {
    notes.delete("draft");
    const r = await go("draft", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.ok(r.problems.some((p) => /Not finished/.test(p)), "the actor is still told to save");
    assert.match(r.result.steps[0]!.reason ?? "", /no save or submit button was pressed/);
  });

  it("TRAP draft-needs-publish, Publish styled as a link (href #): the shortfall stays", async () => {
    notes.delete("draftlink");
    const r = await go("draftlink", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.match(r.result.steps[0]!.reason ?? "", /no save or submit button was pressed/);
  });

  it("TRAP draft autosave + a sticky page-level Save outside the card: the shortfall stays", async () => {
    notes.delete("sticky");
    const r = await go("sticky", [NOTES_STEP], [fillNotes, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.match(r.result.steps[0]!.reason ?? "", /no save or submit button was pressed/);
  });
});

describe("an autosaved step in the middle of a run", () => {
  it("good: provisionally passed, later steps run, its own proof settles it: PASS", async () => {
    notes.delete("good");
    const r = await go("good", [NOTES_STEP, SUMMARY_STEP()], [fillNotes, done, clickSummary, done]);
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(r.result.steps[0]!.autosaved ?? "", /and kept/);
  });

  it("TRAP its own proof unmeasured (the write was analytics), a later step passes: the step and run NOT SURE", async () => {
    const r = await go("telemetry", [NOTES_STEP, SUMMARY_STEP()], [fillNotes, done, clickSummary, done]);
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.equal(r.result.steps[0]!.verdict, "not_sure");
    assert.equal(r.result.steps[1]!.verdict, "passed");
    assert.match(r.result.steps[0]!.reason ?? "", /seemed to save this as you typed/);
  });

  it("TRAP a later step's save is proved, never the autosaved step's: still NOT SURE", async () => {
    titles.length = 0;
    const TITLE = "Kick-off meeting plan";
    const titleStep: PlannedStep = { title: "Add a title", intent: `Click Summary, fill in "${TITLE}" as the Title and press Save.`, check: { kind: "text_visible", text: "Title saved" } };
    const r = await go("mixed", [NOTES_STEP, titleStep], [fillNotes, done, clickSummary, (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Title"), value: TITLE }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save") }), done]);
    assert.equal(r.result.proof?.status, "held", "the run's own proof holds, for the title");
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.equal(r.result.steps[0]!.verdict, "not_sure");
    assert.equal(r.result.steps[1]!.verdict, "passed");
    assert.match(r.result.steps[0]!.reason ?? "", /seemed to save this as you typed/);
  });

  it("TRAP a later step fails: the autosaved step is NOT SURE, never left passed", async () => {
    notes.delete("good");
    const r = await go("good", [NOTES_STEP, SUMMARY_STEP("Words this page never shows")], [fillNotes, done, clickSummary, done, done, done]);
    assert.equal(r.result.steps[0]!.verdict, "not_sure", dump(r));
    assert.notEqual(r.result.verdict, "pass");
    assert.match(r.result.steps[0]!.reason ?? "", /a later step didn't pass/);
  });

  it("TRAP the reopen check off: an autosaved step is NOT SURE", async () => {
    notes.delete("good");
    const r = await go("good", [NOTES_STEP], [fillNotes, done], { noReloadCheck: true });
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.ok((r.result.steps[0]!.reason ?? "").includes(RELOAD_CHECK_OFF));
  });
});

// The AI judge asked twice (judgetwice.ts): a "holds" then a "not sure" from the same reading is no more than a
// "not sure", so it goes the same way a first "not sure" does: the browser's fresh-load proof decides a save, and
// a judged step on the way lets the run go on to find a later FAIL. The verdict never hangs on the answers' order.
// A disagreement with a "fails" in it never goes that way: never a PASS the judge once said fails.
describe("the AI judge asked twice: a disagreement is no more than a not sure", () => {
  const holdsAns = { reasoning: "the page says it saved", evidence: ["Saved"], verdict: "holds" as const };
  const unsureAns = { reasoning: "only in the box", evidence: [], verdict: "not_sure" as const };
  const failsAns = { reasoning: "the page doesn't say it saved", evidence: ["Saved"], verdict: "fails" as const };
  type Ans = typeof holdsAns | typeof unsureAns | typeof failsAns;
  /** The step judges say `answers` in turn, then "not sure"; the goal judge is not sure, as in the runs above. */
  const scriptedRun = async (path: string, plan: PlannedStep[], moves: Move[], answers: Ans[]) => {
    const left = [...moves];
    const said = [...answers];
    const brain: TesterBrain = {
      async plan() { return plan; },
      async decide(input: DecideInput) { return (left.shift() ?? done)(input); },
      async judge(input) { return input.done ? unsureAns : (said.shift() ?? unsureAns); },
    };
    return runTest({ goal: "Write invoice notes and save them, then open the summary", url: `${origin}/${path}`, dir: tmp(), browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
  };
  const JUDGED_NOTES: PlannedStep = { ...NOTES_STEP, check: { kind: "judged", claim: "The page says the notes were saved" } };

  it("the last step: not sure, and holds then not sure, end the same (the fresh load decides)", async () => {
    const seen: string[] = [];
    for (const answers of [[unsureAns], [holdsAns, unsureAns]]) {
      notes.delete("away");
      const r = await scriptedRun("away", [JUDGED_NOTES], [fillNotes, done], answers);
      seen.push(`${r.result.verdict} ${r.result.steps.map((s) => s.verdict).join(",")}`);
      assert.equal(r.result.verdict, "pass", `${answers.map((a) => a.verdict).join(",")}: ${dump(r)}`);
      assert.match(r.result.steps[0]!.reason ?? "", /^measured, not judged: .*\(the AI judge alone wasn't sure: /);
      if (answers.length > 1) assert.match(r.result.steps[0]!.reason ?? "", /the two AI judgements of the same page reading differed/);
    }
    assert.equal(new Set(seen).size, 1, seen.join("\n"));
  });

  it("a step on the way that saves: not sure, and holds then not sure, end the same", async () => {
    const seen: string[] = [];
    for (const answers of [[unsureAns], [holdsAns, unsureAns]]) {
      notes.delete("away");
      const r = await scriptedRun("away", [JUDGED_NOTES, SUMMARY_STEP(NOTE)], [fillNotes, done, clickSummary, done], answers);
      seen.push(`${r.result.verdict} ${r.result.steps.map((s) => s.verdict).join(",")}`);
      assert.equal(r.result.verdict, "pass", `${answers.map((a) => a.verdict).join(",")}: ${dump(r)}`);
    }
    assert.equal(new Set(seen).size, 1, seen.join("\n"));
  });

  it("a judged step on the way that saves nothing: not sure, and holds then not sure, both go on to the later FAIL", async () => {
    const LOOK: PlannedStep = { title: "Open the summary", intent: "Click Summary.", check: { kind: "judged", claim: "The summary page lists the invoice notes" } };
    const seen: string[] = [];
    const holdsSummary = { ...holdsAns, reasoning: "the summary shows", evidence: ["Summary page"] };
    for (const answers of [[unsureAns], [holdsSummary, unsureAns]]) {
      const r = await scriptedRun("fake", [LOOK, { title: "Check the total", intent: "Look at the total.", check: { kind: "text_visible", text: "Words this page never shows" } }], [clickSummary, done, done, done, done], answers);
      seen.push(`${r.result.verdict} ${r.result.steps.map((s) => s.verdict).join(",")}`);
      assert.equal(r.result.steps.length, 2, `${answers.map((a) => a.verdict).join(",")}: ${dump(r)}`);
      assert.equal(r.result.verdict, "fail", dump(r));
      if (answers.length > 1) assert.match(r.result.steps[0]!.reason ?? "", /the two AI judgements of the same page reading differed/);
    }
    assert.equal(new Set(seen).size, 1, seen.join("\n"));
  });

  it("TRAP a disagreement with a fails in it is never measured into a PASS", async () => {
    for (const answers of [[holdsAns, failsAns], [failsAns, holdsAns], [failsAns, unsureAns]]) {
      notes.delete("away");
      const r = await scriptedRun("away", [JUDGED_NOTES], [fillNotes, done], answers);
      assert.notEqual(r.result.verdict, "pass", `${answers.map((a) => a.verdict).join(",")}: ${dump(r)}`);
      assert.notEqual(r.result.steps[0]!.verdict, "passed", dump(r));
    }
  });
});
