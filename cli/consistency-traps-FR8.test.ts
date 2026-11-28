// FR8 traps: the verdict follows the end page's evidence. The REAL tester on our own small local pages, with a
// scripted actor and a scripted judge (no AI):
//   8a  a last step whose press worked and whose actor says the page states otherwise: the goal judge's "fails"
//       is a FAIL only when it quotes the page's own words; without a quote it stays NOT SURE.
//   8b  a field named before a language switch, gone after it while another of its role shows: NOT SURE, never
//       FAIL; a second opinion's "holds" passes only quoting the page; with no judge, the other field holding the
//       value never passes it. A form that really lost its field, with no switch, stays FAIL.
//   8c  (not built: see the report) its guards still hold: a missing number or footer line stays FAIL.
//   node --test cli/consistency-traps-FR8.test.ts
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
import type { Action, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const RELEASES = `<!doctype html><html lang="en"><head><title>Previous releases</title></head><body>
<h1>Previous releases</h1>
<table><thead><tr><th>Version</th><th>Codename</th><th>Status</th><th></th></tr></thead><tbody>
<tr><td>v22</td><td>Jod</td><td>Maintenance LTS</td><td><button onclick="show('v22')">Details</button></td></tr>
<tr><td>v20</td><td>Iron</td><td>EOL</td><td><button onclick="show('v20')">Details</button></td></tr>
</tbody></table>
<div id="d" role="dialog" aria-label="Release details" style="display:none"><p id="dt"></p></div>
<script>function show(v){document.getElementById('d').style.display='block';document.getElementById('dt').textContent=v==='v20'?'v20 Iron: This version is out of maintenance. Please use a currently supported version.':'v22 Jod: Maintenance LTS';}</script>
</body></html>`;

const docs = (lang: "en" | "pl") => `<!doctype html><html lang="${lang}"><head><title>${lang === "en" ? "Install" : "Instalacja"}</title></head><body>
<header><label>${lang === "en" ? "Select language" : "Wybierz język"} <select onchange="location.href='/'+this.value+'/docs'"><option value="en"${lang === "en" ? " selected" : ""}>English</option><option value="pl"${lang === "pl" ? " selected" : ""}>Polski</option></select></label></header>
<main><h1>${lang === "en" ? "Install the tool" : "Zainstaluj narzędzie"}</h1><p>${lang === "en" ? "Run the installer." : "Uruchom instalator."}</p></main>
</body></html>`;

const FORM = `<!doctype html><html lang="en"><head><title>Contact</title></head><body><h1>Contact us</h1>
<form><label>Name <input value="Ada Quill"></label><label>Topic <input value="Billing"></label></form></body></html>`;

const CONTACT = `<!doctype html><html lang="en"><head><title>Help centre</title></head><body><h1>Help centre</h1><p>Answers to common questions.</p>
<footer><h2>Contact centre</h2><p>Call 1-800-555-0100, Monday to Friday.</p></footer></body></html>`;

/** A help page and the sign-up form it links to: both say lang="en"; the form has no Email field, only a search box. */
const FAQ = `<!doctype html><html lang="en"><head><title>FAQ</title></head><body><h1>Questions</h1><a href="/app/signup">Sign up</a></body></html>`;
const SIGNUP = `<!doctype html><html lang="en"><head><title>Sign up</title></head><body><header><label>Search <input type="search"></label></header>
<main><h1>Join Quillstone</h1><form><label>Name <input></label></form></main></body></html>`;

/** A shop whose language picker switches it to Polish, where the Country dropdown is "Kraj" and offers no Polska. */
const shop = (lang: "en" | "pl") => `<!doctype html><html lang="${lang}"><head><title>${lang === "en" ? "Shop" : "Sklep"}</title></head><body>
<header><label>${lang === "en" ? "Select language" : "Wybierz język"} <select onchange="location.href='/'+this.value+'/shop'"><option value="en"${lang === "en" ? " selected" : ""}>English</option><option value="pl"${lang === "pl" ? " selected" : ""}>Polski</option></select></label></header>
<main><h1>${lang === "en" ? "Choose your country" : "Wybierz kraj"}</h1><label>${lang === "en" ? "Country" : "Kraj"} <select><option>${lang === "en" ? "Germany" : "Niemcy"}</option><option>${lang === "en" ? "France" : "Francja"}</option></select></label></main>
</body></html>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const body = path === "/releases" ? RELEASES : path === "/en/docs" ? docs("en") : path === "/pl/docs" ? docs("pl") : path === "/form" ? FORM : path === "/help" ? CONTACT : path === "/faq" ? FAQ : path === "/app/signup" ? SIGNUP : path === "/en/shop" ? shop("en") : path === "/pl/shop" ? shop("pl") : "<!doctype html><title>Other</title><h1>Other</h1>";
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

const refOf = (snapshot: string, role: string, name: string, nth = 0) => {
  const all = [...snapshot.matchAll(new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g"))];
  if (!all[nth]) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return all[nth]![1]!;
};

/** A judge that answers `verdict`, quoting the outline's line holding `quote` (or `quote` itself when the page has none). */
const judgeSaying = (verdict: JudgeAnswer["verdict"], quote: string) => async (i: JudgeInput): Promise<JudgeAnswer> => {
  const line = i.outline.split("\n").find((l) => l.includes(quote))?.trim() ?? quote;
  return { verdict, reasoning: `The page ${verdict === "holds" ? "shows" : "doesn't show"} it.`, evidence: [line] };
};

async function go(path: string, steps: PlannedStep[], moves: Record<number, ((i: DecideInput) => Action)[]>, goal: string, judge?: (i: JudgeInput) => Promise<JudgeAnswer>): Promise<TestResult> {
  const left = new Map(Object.entries(moves).map(([k, v]) => [Number(k), [...v]]));
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(input: DecideInput) {
      return (left.get(input.n)?.shift() ?? (() => ({ type: "done" }) as Action))(input);
    },
    ...(judge ? { judge } : {}),
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-fr8-"));
  dirs.push(dir);
  return (await runTest({ goal, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 600, noMedia: true, on: () => {} })).result;
}
const say = (r: TestResult) => JSON.stringify(r.steps.map((s) => ({ v: s.verdict, reason: s.reason, judged: s.judged, actions: s.actions })), null, 1);

describe("FR8 8a: a press that worked, then the page states otherwise", () => {
  const GOAL = "Check the releases table shows v20 (Iron) is still an LTS release";
  const STEPS: PlannedStep[] = [
    { title: "Find the v20 Iron row", intent: "Find the v20 row, whose codename is Iron.", check: { kind: "text_visible", text: "Iron" } },
    { title: "Open v20 release details", intent: "Press the Details button in the v20 (Iron) row and read whether it is LTS.", check: { kind: "text_visible", text: "Maintenance LTS" } },
  ];
  const moves = {
    2: [(i: DecideInput): Action => ({ type: "click", ref: refOf(i.snapshot, "button", "Details", 1) }), (): Action => ({ type: "stuck", why: `The v20 Iron details are open, but they do not show "LTS": the table lists v20 as EOL.` }) as Action],
  };
  it("the judge's 'fails' quoting the page's own words: FAIL", async () => {
    const r = await go("/releases", STEPS, moves, GOAL, judgeSaying("fails", "out of maintenance"));
    assert.equal(r.verdict, "fail", say(r));
    assert.match(r.steps[1]!.reason ?? "", /every action of this step worked/);
  });
  it("TRAP the judge's 'fails' quoting nothing the page says: NOT SURE, never FAIL", async () => {
    const r = await go("/releases", STEPS, moves, GOAL, judgeSaying("fails", "Version 20 reached end of life in 1999"));
    assert.equal(r.verdict, "not_sure", say(r));
  });
  it("TRAP the judge's 'holds': NOT SURE, never a pass", async () => {
    const r = await go("/releases", STEPS, moves, GOAL, judgeSaying("holds", "Maintenance LTS"));
    assert.equal(r.verdict, "not_sure", say(r));
  });
});

describe("FR8 8b: a field named before a language switch", () => {
  const GOAL = "Check the docs can be read in Polish (Polski) from the language picker";
  const STEPS: PlannedStep[] = [
    { title: "Choose Polski", intent: "In the 'Select language' dropdown, choose Polski.", check: { kind: "url_contains", text: "/pl/" } },
    { title: "Confirm Polski is selected", intent: "Look at the language dropdown and confirm it shows Polski.", check: { kind: "field_value", role: "combobox", name: "Select language", value: "Polski" } as never },
  ];
  const moves = { 1: [(i: DecideInput): Action => ({ type: "select", ref: refOf(i.snapshot, "combobox", "Select language"), value: "Polski" })] };
  it("TRAP no judge: the other dropdown holding the value never passes it; NOT SURE, never FAIL", async () => {
    const r = await go("/en/docs", STEPS, moves, GOAL);
    assert.equal(r.verdict, "not_sure", say(r));
    assert.match(r.steps.at(-1)!.reason ?? "", /switched language since the steps began \(en → pl\)/);
  });
  it("a second opinion's 'holds' quoting the page: PASS, labelled as judged", async () => {
    const r = await go("/en/docs", STEPS, moves, GOAL, judgeSaying("holds", "Zainstaluj narzędzie"));
    assert.equal(r.verdict, "pass", say(r));
    assert.equal(r.steps.at(-1)!.judged?.by, "second opinion", say(r));
  });
  it("TRAP a second opinion's 'holds' quoting nothing the page says: NOT SURE", async () => {
    const r = await go("/en/docs", STEPS, moves, GOAL, judgeSaying("holds", "The docs are fully available in Polish"));
    assert.equal(r.verdict, "not_sure", say(r));
  });
  it("TRAP a form that really lost its Email field, with no language switch: FAIL", async () => {
    const steps: PlannedStep[] = [{ title: "Check the email", intent: "Read the Email field.", check: { kind: "field_value", role: "textbox", name: "Email", value: "ada@example.test" } as never }];
    const r = await go("/form", steps, {}, "Check the contact form's Email field holds ada@example.test");
    assert.equal(r.verdict, "fail", say(r));
  });
});

describe("FR8 8c's guards (8c itself not built)", () => {
  it("TRAP find a phone number and check it is X, while another number shows: FAIL", async () => {
    const steps: PlannedStep[] = [{ title: "Read the phone number", intent: "Read the contact centre's phone number.", check: { kind: "text_visible", text: "1-800-555-0199" } }];
    const r = await go("/help", steps, {}, "Find the contact centre phone number and check it is 1-800-555-0199");
    assert.equal(r.verdict, "fail", say(r));
  });
  it("TRAP check the footer shows X, with X missing: FAIL", async () => {
    const steps: PlannedStep[] = [{ title: "Check the footer", intent: "Read the footer.", check: { kind: "text_visible", text: "Open on Sundays" } }];
    const r = await go("/help", steps, {}, "Check the footer shows Open on Sundays");
    assert.equal(r.verdict, "fail", say(r));
  });
});

describe("FR8 review: 8a doesn't hang on the actor's words", () => {
  const GOAL = "Check the releases table shows v20 (Iron) is still an LTS release";
  const STEPS: PlannedStep[] = [
    { title: "Find the v20 Iron row", intent: "Find the v20 row, whose codename is Iron.", check: { kind: "text_visible", text: "Iron" } },
    { title: "Open v20 release details", intent: "Press the Details button in the v20 (Iron) row and read whether it is LTS.", check: { kind: "text_visible", text: "Maintenance LTS" } },
  ];
  for (const why of [`The v20 Iron details are open, but they do not show "LTS".`, `I couldn't confirm LTS from the v20 details.`, `The v20 row reads EOL.`]) {
    it(`the same end page and the same judge give the same verdict (FAIL), however the actor says it: "${why}"`, async () => {
      const moves = { 2: [(i: DecideInput): Action => ({ type: "click", ref: refOf(i.snapshot, "button", "Details", 1) }), (): Action => ({ type: "stuck", why }) as Action] };
      const r = await go("/releases", STEPS, moves, GOAL, judgeSaying("fails", "out of maintenance"));
      assert.equal(r.verdict, "fail", say(r));
    });
  }
});

describe("FR8 review: 8b only for a real language switch, and only once the step's own work is done", () => {
  it("TRAP /faq to /app/signup, both lang en, and the form really lost its Email field: FAIL, never a judged PASS", async () => {
    const steps: PlannedStep[] = [
      { title: "Open sign-up", intent: "Click Sign up.", check: { kind: "url_contains", text: "/app/" } },
      { title: "Check the email field", intent: "Read the Email field.", check: { kind: "field_value", role: "textbox", name: "Email", value: "ada@example.test" } as never },
    ];
    const moves = { 1: [(i: DecideInput): Action => ({ type: "click", ref: refOf(i.snapshot, "link", "Sign up") })] };
    const r = await go("/faq", steps, moves, "Open sign-up and check the Email field holds ada@example.test", judgeSaying("holds", "Join Quillstone"));
    assert.equal(r.verdict, "fail", say(r));
  });
  const STEPS: PlannedStep[] = [
    { title: "Choose Polski", intent: "In the 'Select language' dropdown, choose Polski.", check: { kind: "url_contains", text: "/pl/" } },
    { title: "Choose Polska", intent: "In the Country dropdown, choose Polska.", check: { kind: "field_value", role: "combobox", name: "Country", value: "Polska" } as never },
  ];
  const first = (i: DecideInput): Action => ({ type: "select", ref: refOf(i.snapshot, "combobox", "Select language"), value: "Polski" });
  const GOAL = "Switch the shop to Polski and choose Polska as the country";
  it("TRAP the step's own pick was never made (the actor says stuck): NOT SURE, never a judged PASS", async () => {
    const r = await go("/en/shop", STEPS, { 1: [first], 2: [(): Action => ({ type: "stuck", why: "There is no Polska in the country list." }) as Action] }, GOAL, judgeSaying("holds", "Wybierz kraj"));
    assert.notEqual(r.verdict, "pass", say(r));
  });
  it("TRAP every try of the step's pick was refused: NOT SURE, never a judged PASS", async () => {
    const pick = (i: DecideInput): Action => ({ type: "select", ref: refOf(i.snapshot, "combobox", "Kraj"), value: "Polska" });
    const r = await go("/en/shop", STEPS, { 1: [first], 2: [pick, pick, (): Action => ({ type: "stuck", why: "Polska can't be chosen." }) as Action] }, GOAL, judgeSaying("holds", "Wybierz kraj"));
    assert.notEqual(r.verdict, "pass", say(r));
  });
});
