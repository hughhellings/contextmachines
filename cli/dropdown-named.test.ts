// The goal names the dropdown to choose in ("choose Green in the Select Value dropdown"), the page has
// several, and only another one offers the value: the test must not pass by choosing it there and checking
// a combobox "named" Green (any dropdown showing Green held it). The check is aimed at the named control,
// the actor is kept to it, and a named control whose options lack the value is a FAIL. Our own local page.
//   node --test cli/dropdown-named.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { aimAtNamedControl, namedDropdowns, stepDropdown, valueNamedCheck } from "../packages/scanner/src/tester/dropdown.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { planProblem, repairPlan, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const TRAP = "Choose Green in the Select Value dropdown and check it shows Green";
const FAIR = "Choose Green in the Colours dropdown and check it shows Green";
const VALUE_CHECK: PlannedStep["check"] = { kind: "element_state", role: "combobox", name: "Green", state: "selected" };

describe("namedDropdowns / stepDropdown", () => {
  it("reads the control's name, not the value", () => {
    assert.deepEqual(namedDropdowns(TRAP), ["Select Value"]);
    assert.deepEqual(namedDropdowns(FAIR), ["Colours"]);
    assert.deepEqual(namedDropdowns("Choose Green in the Old Style Select Menu and check it shows Green"), ["Old Style Select Menu"]);
    assert.deepEqual(namedDropdowns("pick Large from the 'Ship to' select"), ["Ship to"]);
  });
  it("names nothing for a lowercase description or a goal with no dropdown", () => {
    assert.deepEqual(namedDropdowns("pick the first option in the dropdown"), []);
    assert.equal(stepDropdown({ title: "Choose Green", intent: "Choose Green" }, "Choose Green and check it shows Green"), undefined);
  });
  it("a step naming no dropdown takes the goal's only one; two in the goal leave it to the step", () => {
    assert.equal(stepDropdown({ title: "Choose Green", intent: "Pick it" }, TRAP), "Select Value");
    assert.equal(stepDropdown({ title: "Choose", intent: "Pick it" }, "Choose Green in the Colours select and Small in the Size dropdown"), undefined);
    assert.equal(stepDropdown({ title: "Choose Small", intent: "Choose Small in the Size dropdown" }, "Choose Green in the Colours select and Small in the Size dropdown"), "Size");
  });
});

describe("a check named by the value of a named dropdown", () => {
  const step: PlannedStep = { title: "Choose Green in Select Value", intent: "Open the Select Value dropdown and choose Green", check: VALUE_CHECK };
  it("is refused by the plan rules, saying to check the named control with field_value", () => {
    assert.match(planProblem([step], TRAP) ?? "", /names "Green" on a combobox, which any dropdown showing "Green" would pass.*field_value \{role: "combobox", name: "Select Value", text: "Green"\}/);
  });
  it("is mended to read what the named control holds", () => {
    const r = repairPlan([step], TRAP);
    assert.deepEqual(r?.steps[0]!.check, { kind: "field_value", role: "combobox", name: "Select Value", value: "Green" });
    assert.deepEqual(aimAtNamedControl(step, TRAP).check, { kind: "field_value", role: "combobox", name: "Select Value", value: "Green" });
  });
  it("a check on the named control itself is left alone", () => {
    const own: PlannedStep = { ...step, check: { kind: "field_value", role: "combobox", name: "Select Value", value: "Green" } };
    assert.equal(planProblem([own], TRAP), undefined);
    assert.equal(valueNamedCheck(own.check, "Select Value"), undefined);
  });
  it("a goal naming no dropdown keeps its value check (one dropdown: unchanged)", () => {
    assert.equal(planProblem([{ ...step, title: "Choose Green", intent: "Choose Green" }], "Choose Green and check it shows Green"), undefined);
  });
});

const COMBO = `<div>Select Value</div>
<div class="sv"><input role="combobox" id="sv" aria-expanded="false" aria-controls="svlist" readonly>
<ul role="listbox" id="svlist" hidden>${["Group 1 option 1", "Group 1 option 2", "A root option"].map((o, k) => `<li role="option" id="svo${k}" aria-selected="false">${o}</li>`).join("")}</ul></div>`;
const NATIVE = `<div>Colours</div><select id="col"><option>Red</option><option>Blue</option><option>Green</option></select>`;
const PAGE = (one: boolean) => `<!doctype html><title>Pick</title><h1>Pick</h1>${one ? "" : COMBO}${NATIVE}
<script>
const sv = document.getElementById('sv'), list = document.getElementById('svlist');
if (sv) {
  sv.onclick = () => { list.hidden = !list.hidden; sv.setAttribute('aria-expanded', String(!list.hidden)); };
  for (const o of list.querySelectorAll('[role=option]')) o.onclick = () => {
    for (const x of list.querySelectorAll('[role=option]')) x.setAttribute('aria-selected', String(x === o));
    sv.value = o.textContent; list.hidden = true; sv.setAttribute('aria-expanded', 'false');
  };
}
</script>`;

/** A react-select style widget: its input stays empty, its placeholder and chosen value are drawn beside it, its label sits above its box. */
const REACT = `<div><div>Select Value</div></div><div><div><div id="rs" style="position:relative;width:300px">
<span aria-live="polite" role="log" id="live"></span>
<div style="display:flex;border:1px solid #888;min-height:38px;align-items:center"><div id="rsv" style="display:grid;flex:1;padding:2px 8px">
<div id="rs-placeholder" style="grid-area:1/1/2/3;color:#888">Select Option</div>
<div style="grid-area:1/1/2/3"><input id="rs-input" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-describedby="rs-placeholder" style="border:0;outline:0;width:100%;background:transparent"></div>
</div><div aria-hidden="true" style="width:30px">v</div></div>
<div id="rs-menu" style="position:absolute;top:40px;left:0;width:300px;background:#fff" hidden><div role="listbox" id="rs-listbox">${["Group 1, option 1", "Group 1, option 2", "A root option", "Another root option"].map((o, k) => `<div role="option" id="rs-o${k}" tabindex="-1">${o}</div>`).join("")}</div></div>
</div></div></div>`;
const REACT_PAGE = `<!doctype html><title>Pick</title><h1>Pick</h1>${REACT}<div><div>Colours</div></div><div><select id="col"><option>Red</option><option>Blue</option><option>Green</option></select></div>
<script>
const inp = document.getElementById('rs-input'), menu = document.getElementById('rs-menu'), rsv = document.getElementById('rsv');
const show = (open) => { menu.hidden = !open; inp.setAttribute('aria-expanded', String(open)); if (open) inp.setAttribute('aria-controls', 'rs-listbox'); else inp.removeAttribute('aria-controls'); };
inp.onclick = () => show(menu.hidden);
for (const o of menu.querySelectorAll('[role=option]')) o.onclick = () => {
  document.getElementById('rs-placeholder')?.remove();
  rsv.querySelector('.single')?.remove();
  const v = document.createElement('div'); v.className = 'single'; v.style.gridArea = '1/1/2/3'; v.textContent = o.textContent;
  rsv.insertBefore(v, rsv.firstChild); show(false);
};
</script>`;

/** A typeahead City list that draws only its first 8 matches (London is the 61st), beside a native Size select. */
const CITIES = Array.from({ length: 60 }, (_, k) => `City ${k}`).concat(["London"]);
const CITY_PAGE = `<!doctype html><title>Pick</title><h1>Pick</h1><div>City</div>
<input role="combobox" id="cb" aria-expanded="false" aria-controls="lst" aria-autocomplete="list">
<ul role="listbox" id="lst" hidden></ul><div>Size</div><select><option>S</option><option>L</option></select>
<script>
const cb = document.getElementById('cb'), lst = document.getElementById('lst');
const ALL = ${JSON.stringify(CITIES)};
function draw(q){ lst.innerHTML = ALL.filter(o=>o.toLowerCase().includes(q.toLowerCase())).slice(0,8).map(o=>'<li role="option">'+o+'</li>').join(''); lst.hidden=false; cb.setAttribute('aria-expanded','true'); }
cb.onclick = () => draw(cb.value);
cb.oninput = () => draw(cb.value);
lst.onclick = (e) => { if (e.target.matches('[role=option]')) { cb.value = e.target.textContent; lst.hidden = true; cb.setAttribute('aria-expanded','false'); } };
</script>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/react" ? REACT_PAGE : req.url === "/city" ? CITY_PAGE : PAGE(req.url === "/one"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** The number of the snapshot's native select (the line holding its options). */
const selectRef = (snapshot: string) => {
  const m = /\[(e\d+)\] combobox[^\n]*\n\s+option "Red"/.exec(snapshot);
  if (!m) throw new Error(`no select in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

const go = async (goal: string, path: string, moves: ((i: DecideInput) => Action)[], check: PlannedStep["check"] = VALUE_CHECK) => {
  const plan: PlannedStep[] = [{ title: `Choose it`, intent: `${goal.split(" and check")[0]}.`, check }];
  const told: string[] = [];
  const brain: TesterBrain = {
    async plan() {
      return plan;
    },
    async decide(i) {
      if (i.problem) told.push(i.problem);
      const m = moves.shift();
      return m ? m(i) : ({ type: "stuck", why: "no more moves" } as Action);
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-dropdown-"));
  dirs.push(d);
  const out = await runTest({ goal, url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });
  return { ...out, told };
};

describe("two dropdowns, the goal names the one without the value", () => {
  it("choosing Green in the other dropdown is refused, and never passes; the named one lacking Green is a FAIL", async () => {
    const pick = (i: DecideInput) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" }) as Action;
    const r = await go(TRAP, "/", [pick, pick, pick, () => ({ type: "done" }) as Action]);
    assert.notEqual(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    assert.equal(r.save, undefined);
    assert.equal(r.result.verdict, "fail", JSON.stringify(r.result.steps, null, 1));
    assert.match(r.result.steps[0]!.reason ?? "", /"Select Value" dropdown has no "Green" option: it offers "Group 1 option 1"/);
    assert.ok(r.told.some((t) => /not the "Select Value" dropdown the step names/.test(t)), r.told.join("\n"));
  });
  it("an actor that says stuck there ends FAIL, saying what the named dropdown offers", async () => {
    const r = await go(TRAP, "/", [() => ({ type: "stuck", why: "the Select Value dropdown has no Green option" }) as Action]);
    assert.equal(r.result.verdict, "fail", JSON.stringify(r.result.steps, null, 1));
    assert.match(r.result.steps[0]!.reason ?? "", /has no "Green" option/);
  });
  it("the same choice in the dropdown the goal names (which has Green) passes", async () => {
    const r = await go(FAIR, "/", [(i) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" }) as Action, () => ({ type: "done" }) as Action]);
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    assert.ok(r.save, "saved");
    assert.deepEqual(r.save!.steps[0]!.check, { kind: "field_value", role: "combobox", name: "Colours", value: "Green" });
  });
});

describe("one dropdown on the page", () => {
  it("a goal naming none still passes on the value check, as before", async () => {
    const r = await go("Choose Green and check it shows Green", "/one", [(i) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" }) as Action, () => ({ type: "done" }) as Action]);
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
    assert.deepEqual(r.save!.steps[0]!.check, VALUE_CHECK);
  });
  it("a goal naming it passes too", async () => {
    const r = await go(FAIR, "/one", [(i) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" }) as Action, () => ({ type: "done" }) as Action]);
    assert.equal(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
  });
});

/** The number of the snapshot's element of this role and name. */
const refOf = (snapshot: string, role: string, name?: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role}${name ? ` "${name}"` : ""}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name ?? ""} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};

describe("traps: the dropdown named in other words", () => {
  const pick = (i: DecideInput) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" }) as Action;
  for (const g of ["choose Green in the select value dropdown and check it shows Green", "Pick Green from Select Value and check it shows Green", "Choose Green in the Select Value field and check it shows Green", "Choose Green in the Select Value list and check it shows Green"]) {
    it(`never passes by choosing in the other dropdown: ${g}`, async () => {
      const r = await go(g, "/", [pick, pick, pick, () => ({ type: "done" }) as Action]);
      assert.notEqual(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
      assert.equal(r.save, undefined);
    });
    it(`never passes on page words either: ${g}`, async () => {
      const r = await go(g, "/", [pick, pick, pick, () => ({ type: "done" }) as Action], { kind: "text_visible", text: "Green" });
      assert.notEqual(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
      assert.equal(r.save, undefined);
    });
  }
  it("lowercase and 'from' names are read by the page's own dropdown names", () => {
    assert.deepEqual(namedDropdowns("choose Green in the select value dropdown", ["Select Value", "Colours"]), ["Select Value"]);
    assert.deepEqual(namedDropdowns("Pick Green from Select Value", ["Select Value", "Colours"]), ["Select Value"]);
    assert.deepEqual(namedDropdowns("Choose Green in the Select Value list", []), ["Select Value"]);
    assert.deepEqual(namedDropdowns("select one option and pick Green", ["Select One"]), []);
    assert.deepEqual(namedDropdowns("choose a date in the start date picker", ["Start date"]), []);
  });
  it("a text check of the value chosen is a value check; one of other words is left alone", () => {
    assert.deepEqual(valueNamedCheck({ kind: "text_visible", text: "Green" }, "Select Value", "Choose Green in the Select Value dropdown"), { value: "Green" });
    assert.equal(valueNamedCheck({ kind: "text_visible", text: "Price £20" }, "Size", "Choose Large in the Size dropdown and check the price shows Price £20"), undefined);
    assert.deepEqual(valueNamedCheck({ kind: "field_value", role: "combobox", name: "", value: "Green" }, "Colours"), { value: "Green" });
    assert.deepEqual(valueNamedCheck({ kind: "element_visible", role: "option", name: "Green" }, "Colours"), { value: "Green" });
  });
});

describe("measured: a value check on a page with several dropdowns", () => {
  it("is NOT SURE, whatever the goal's words, and a check on the named control is measured", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/`);
      await page.selectOption("#col", "Green");
      for (const check of [VALUE_CHECK, { kind: "field_value", role: "combobox", name: "", value: "Green" }, { kind: "element_visible", role: "combobox", name: "Green" }] as PlannedStep["check"][]) {
        const v = await verify(page, check, 300);
        assert.equal(v.ok, false, JSON.stringify(check));
        assert.equal(v.unsure, true, JSON.stringify(check));
        assert.match(v.found, /several dropdowns on the page; the check doesn't say which one/);
      }
      assert.equal((await verify(page, { kind: "field_value", role: "combobox", name: "Colours", value: "Green" }, 300)).ok, true);
      assert.equal((await verify(page, { kind: "field_value", role: "combobox", name: "Select Value", value: "Green" }, 300)).ok, false);
    } finally {
      await page.close();
    }
  });
  it("one dropdown on the page: the value check passes as before", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/one`);
      await page.selectOption("#col", "Green");
      assert.equal((await verify(page, VALUE_CHECK, 300)).ok, true);
    } finally {
      await page.close();
    }
  });
});

describe("a react-select style dropdown, its placeholder in its box", () => {
  const GOAL = "Choose A root option in the Select Value dropdown and check it shows A root option";
  it("choosing in it passes: its placeholder is never taken for its name, and what it holds is read from its box", async () => {
    const r = await go(GOAL, "/react", [(i) => ({ type: "click", ref: refOf(i.snapshot, "combobox") }) as Action, (i) => ({ type: "click", ref: refOf(i.snapshot, "option", "A root option") }) as Action, () => ({ type: "done" }) as Action], { kind: "text_visible", text: "A root option" });
    assert.equal(r.result.verdict, "pass", `${JSON.stringify(r.result.steps, null, 1)}\n${r.told.join("\n")}`);
    assert.ok(!r.told.some((t) => /not the "Select Value" dropdown/.test(t)), r.told.join("\n"));
    assert.deepEqual(r.save?.steps[0]!.check, { kind: "field_value", role: "combobox", name: "Select Value", value: "A root option" });
  });
  it("choosing Green in the other dropdown there never passes", async () => {
    const r = await go("Choose Green in the Select Value dropdown and check it shows Green", "/react", [(i) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" }) as Action, (i) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" }) as Action, () => ({ type: "done" }) as Action], { kind: "text_visible", text: "Green" });
    assert.notEqual(r.result.verdict, "pass", JSON.stringify(r.result.steps, null, 1));
  });
});

describe("a typeahead list that draws only its first matches", () => {
  it("stuck finding London there is NOT SURE, never a FAIL (the list may hold it)", async () => {
    const r = await go("Choose London in the City dropdown and check it shows London", "/city", [() => ({ type: "stuck", why: "I could not find London in the list" }) as Action], { kind: "element_state", role: "combobox", name: "London", state: "selected" });
    assert.notEqual(r.result.verdict, "fail", JSON.stringify(r.result.steps, null, 1));
    assert.notEqual(r.result.verdict, "pass");
  });
});
