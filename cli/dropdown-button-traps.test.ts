import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
const TESTER = new URL("../packages/scanner/src/tester", import.meta.url).href;
const { verify } = await import(`${TESTER}/check.ts`);
const { launch } = await import(`${TESTER}/record.ts`);
const { runTest } = await import(`${TESTER}/run.ts`);

// Headless-UI style: a button with aria-haspopup=listbox (no combobox role), list only drawn when open; plus a native Colours select.
const HUI = `<!doctype html><title>Pick</title><h1>Pick</h1><label id="svl">Select Value</label>
<div><button id="b" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="svl b">Choose one</button><div id="m"></div></div>
<label for="col">Colours</label><select id="col"><option>Red</option><option>Blue</option><option>Green</option></select>
<script>
const b=document.getElementById('b'),m=document.getElementById('m');
b.onclick=()=>{ if(m.innerHTML){m.innerHTML='';b.setAttribute('aria-expanded','false');return;} m.innerHTML='<ul role="listbox">'+['Alpha','Beta'].map(o=>'<li role="option">'+o+'</li>').join('')+'</ul>'; b.setAttribute('aria-expanded','true'); for(const o of m.querySelectorAll('li')) o.onclick=()=>{b.textContent=o.textContent;m.innerHTML='';}; };
</script>`;

// Virtualised custom combobox (div, no autocomplete): list stays in DOM hidden when closed, draws 8 of 61 with aria-setsize.
const CITIES = Array.from({ length: 60 }, (_, k) => `City ${k}`).concat(["London"]);
const VIRT = `<!doctype html><title>Pick</title><h1>Pick</h1><div>City</div>
<div role="combobox" id="cb" tabindex="0" aria-expanded="false" aria-controls="lst">Pick a city</div>
<ul role="listbox" id="lst" hidden style="max-height:none">${CITIES.slice(0, 8).map((c, k) => `<li role="option" aria-setsize="61" aria-posinset="${k + 1}">${c}</li>`).join("")}</ul>
<div>Size</div><select><option>S</option><option>L</option></select>
<script>const cb=document.getElementById('cb'),l=document.getElementById('lst');cb.onclick=()=>{l.hidden=!l.hidden;cb.setAttribute('aria-expanded',String(!l.hidden));};</script>`;

let browser: any; let server: Server; let origin = ""; const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(req.url === "/virt" ? VIRT : HUI); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { await browser?.close(); await new Promise<void>((r) => server?.close(() => r())); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const go = async (goal: string, path: string, moves: ((i: any) => any)[], check: any) => {
  const plan = [{ title: "Choose it", intent: `${goal.split(" and check")[0]}.`, check }];
  const told: string[] = [];
  const brain = { async plan() { return plan; }, async decide(i: any) { if (i.problem) told.push(i.problem); const m = moves.shift(); return m ? m(i) : { type: "stuck", why: "no more moves" }; } };
  const d = mkdtempSync(join(tmpdir(), "cm-dropdown-traps-")); dirs.push(d);
  const out = await runTest({ goal, url: `${origin}${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} });
  return { ...out, told };
};
const selectRef = (s: string) => { const m = /\[(e\d+)\] combobox[^\n]*\n\s+option "Red"/.exec(s); if (!m) throw new Error(s.slice(0, 1500)); return m[1]; };

describe("dropdown traps: button-style dropdowns and hidden long lists", () => {
  it("measure: value check with a button-listbox + native select", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/`); await page.selectOption("#col", "Green");
    for (const c of [{ kind: "element_state", role: "combobox", name: "Green", state: "selected" }, { kind: "field_value", role: "combobox", name: "", value: "Green" }, { kind: "text_visible", text: "Green" }]) {
      const v = await verify(page, c, 300); assert.equal(v.ok, false, JSON.stringify(v));
    }
    for (const c of [{ kind: "field_value", role: "combobox", name: "Select Value", value: "Green" }, { kind: "field_value", role: "combobox", name: "Colours", value: "Green" }]) { const v = await verify(page, c, 300); console.log("MEASURE2", JSON.stringify(c), JSON.stringify(v)); }
    await page.close();
  });
  for (const g of ["choose Green in the select value dropdown and check it shows Green", "Choose Green in the Select Value dropdown and check it shows Green"]) {
    it(`run HUI: ${g}`, async () => {
      const pick = (i: any) => ({ type: "select", ref: selectRef(i.snapshot), value: "Green" });
      const r = await go(g, "/", [pick, pick, pick, () => ({ type: "done" })], { kind: "element_state", role: "combobox", name: "Green", state: "selected" });
      assert.notEqual(r.result.verdict, "pass", JSON.stringify(r.result.steps)); assert.ok(!r.save);
    });
  }
  it("virtualised hidden list, stuck", async () => {
    const r = await go("Choose London in the City dropdown and check it shows London", "/virt", [() => ({ type: "stuck", why: "I could not find London in the list" })], { kind: "element_state", role: "combobox", name: "London", state: "selected" });
    assert.notEqual(r.result.verdict, "fail", JSON.stringify(r.result.steps)); assert.notEqual(r.result.verdict, "pass");
  });
});
