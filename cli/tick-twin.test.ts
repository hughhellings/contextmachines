// A checked/unchecked check names a checkbox or a switch: <input type=checkbox role=switch> is the same kind of
// control, read on both roles (check.ts TICK_TWINS). Traps: a switch that is off never passes "checked"; a button of
// the same name is never taken; a checkbox and a switch of the same name are ambiguous, never a pass.
//   node --test --test-concurrency=4 cli/tick-twin.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import type { Check } from "../packages/scanner/src/tester/types.ts";

let browser: Browser;
let page: Page;
before(async () => {
  browser = await launch();
  page = await browser.newPage();
});
after(async () => {
  await browser?.close();
});

const st = (role: string, name: string, state: string): Check => ({ kind: "element_state", role, name, state }) as Check;
const on = async (html: string, c: Check) => {
  await page.setContent(`<!doctype html><html lang="en"><body>${html}</body></html>`);
  return verify(page, c, 0);
};

describe("a checkbox and a switch are one kind of control, ticked or not", () => {
  const SWITCH = (checked: boolean) => `<label><input type="checkbox" role="switch" ${checked ? "checked" : ""}> Dark mode</label>`;
  const BOX = (checked: boolean) => `<label><input type="checkbox" ${checked ? "checked" : ""}> Dark mode</label>`;

  it("a checkbox check finds <input type=checkbox role=switch> on, and it holds", async () => {
    const v = await on(SWITCH(true), st("checkbox", "Dark mode", "checked"));
    assert.equal(v.ok, true, v.found);
    assert.match(v.found, /drawn as a switch, not a checkbox/);
  });
  it("and the reverse: a switch check finds a plain checkbox", async () => {
    assert.equal((await on(BOX(true), st("switch", "Dark mode", "checked"))).ok, true);
    assert.equal((await on(BOX(false), st("switch", "Dark mode", "unchecked"))).ok, true);
  });
  it("TRAP: the switch is off when checked is asked: fails", async () => {
    const v = await on(SWITCH(false), st("checkbox", "Dark mode", "checked"));
    assert.equal(v.ok, false);
    assert.notEqual(v.unsure, true);
  });
  it("TRAP: the checkbox is on when unchecked is asked of a switch: fails", async () => {
    assert.equal((await on(BOX(true), st("switch", "Dark mode", "unchecked"))).ok, false);
  });
  it("TRAP: a button of the same name is never taken", async () => {
    const v = await on(`<button aria-pressed="true">Dark mode</button>`, st("checkbox", "Dark mode", "checked"));
    assert.equal(v.ok, false);
  });
  it("TRAP: a checkbox and a switch of the same name are ambiguous, never a pass", async () => {
    for (const [a, b] of [[true, true], [true, false], [false, true]] as const) {
      const v = await on(`${BOX(a)}${SWITCH(b)}`, st("checkbox", "Dark mode", "checked"));
      assert.equal(v.ok, false, `${a}/${b}: ${v.found}`);
      const w = await on(`${BOX(a)}${SWITCH(b)}`, st("switch", "Dark mode", "checked"));
      assert.equal(w.ok, false, `${a}/${b}: ${w.found}`);
    }
  });
  it("other states are not twinned: a switch is never read for a checkbox's 'disabled'", async () => {
    assert.equal((await on(`<label><input type="checkbox" role="switch" disabled> Dark mode</label>`, st("checkbox", "Dark mode", "disabled"))).ok, false);
  });
  it("a plain checkbox alone still holds as before", async () => {
    const v = await on(BOX(true), st("checkbox", "Dark mode", "checked"));
    assert.equal(v.ok, true);
    assert.equal(v.found, "");
  });
});
