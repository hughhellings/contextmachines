// A flat <label> (no for=, no control inside) is never owned by a text field written BEFORE it: only a
// checkbox or radio before it may own it (a label after a box). And a flat label with no owner by these
// rules never names a field through the "only one showing" caption rule.
// Traps: "Last name" right after the "First name" input, with its own field wrapped in a <div> or out of
// the form, never reads "Smith"; a lone unlabeled field never takes an unowned flat label's name.
//   node --test cli/flat-label-owner.test.ts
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
  page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
});
after(async () => {
  await browser?.close();
});

const holds = async (html: string, check: Check) => {
  await page.setContent(html);
  return verify(page, check, 0, {});
};
const LAST = (value: string): Check => ({ kind: "field_value", role: "textbox", name: "Last name", value });

describe("a text field before a flat label never owns it", () => {
  it("trap: the next field wrapped in a <div> - Last name = Smith fails", async () => {
    const v = await holds(`<!doctype html><form><label>First name</label><input value="Smith"><label>Last name</label><div><input value=""></div></form>`, LAST("Smith"));
    assert.equal(v.ok, false, v.found);
  });
  it("trap: the next field out of the form - Last name = Smith fails", async () => {
    const v = await holds(`<!doctype html><form><label>First name</label><input value="Smith"><label>Last name</label></form><p><input value=""></p>`, LAST("Smith"));
    assert.equal(v.ok, false, v.found);
  });
  it("trap: a flat label after the only field never names it", async () => {
    const v = await holds(`<!doctype html><form><input value="Smith"><label>Last name</label></form>`, LAST("Smith"));
    assert.equal(v.ok, false, v.found);
  });
  it("trap: an unowned flat label never names a lone field by the single-control rule", async () => {
    const v = await holds(`<!doctype html><form><label>Last name</label></form><p>Then fill this in:</p><p><input value="Smith"></p>`, LAST("Smith"));
    assert.equal(v.ok, false, v.found);
  });
  it("the wrapped field still takes its own value by the words before it", async () => {
    const v = await holds(`<!doctype html><form><label>First name</label><input value="Smith"><label>Last name</label><div><input value="Jones"></div></form>`, LAST("Jones"));
    assert.equal(v.ok, true, v.found);
  });
  it("a label after a checkbox is still that box's", async () => {
    const v = await holds(`<!doctype html><div><input type="checkbox" checked><label>Remember me</label></div>`, { kind: "element_state", role: "checkbox", name: "Remember me", state: "checked" });
    assert.equal(v.ok, true, v.found);
  });
  it("a caption that is not a label still names the only field", async () => {
    const v = await holds(`<!doctype html><h3>Last name</h3><section><div><input value="Smith"></div></section>`, LAST("Smith"));
    assert.equal(v.ok, true, v.found);
  });
});

describe("a label tied to another control", () => {
  it("doesn't name the only text field after it", async () => {
    const r = await holds(`<input type=checkbox id=x><label for=x>Last name</label><input value="Smith">`, LAST("Smith"));
    assert.equal(r.ok, false, JSON.stringify(r));
  });
});
