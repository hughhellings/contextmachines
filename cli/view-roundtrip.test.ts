// The view's words say every field a check measures by, and read back to it: with the test's steps before the
// edit (the unchanged-line rule) and with none at all (the words alone), the same steps come back, field for
// field. The fields the tester's own wording leaves out (an element's "only a real button", an item claim's
// subject, the goal's list, "only a list labelled so", soft, a sign-in's address beside its words) are said in
// the view so a person sees them, and read back from those words.
//   node --test cli/view-roundtrip.test.ts
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { describe, it } from "node:test";
import type { Check, PlannedStep } from "../packages/scanner/src/tester/types.ts";
import { buildView, editableLines, viewLines } from "../packages/scanner/src/tester/view.ts";
import { detailWords, passesWhenWords, readCheckWords, readView, stepsOfView, viewRoundTrip } from "../packages/scanner/src/tester/viewread.ts";

const CHECKS: Check[] = [
  { kind: "text_visible", text: "Thanks, we got your message" },
  { kind: "text_visible", text: "Hi", inView: true },
  { kind: "url_contains", text: "/done" },
  { kind: "element_visible", role: "button", name: "Send" },
  { kind: "element_visible", role: "button", name: "Send", inView: true },
  { kind: "element_visible", role: "checkbox", name: "Pear", count: 2, only: true },
  { kind: "element_visible", role: "link", name: "Edit", ownRole: true },
  { kind: "element_visible", role: "button", name: "Delete", count: 3, ownRole: true },
  { kind: "title_contains", text: "Shop" },
  { kind: "element_state", role: "checkbox", name: "Agree", state: "checked" },
  { kind: "element_state", role: "checkbox", name: "", state: "checked", count: 2 },
  { kind: "element_state", role: "switch", name: "", state: "disabled" },
  { kind: "field_value", role: "textbox", name: "Email", value: "{email}" },
  { kind: "field_value", role: "textbox", name: "", value: "x" },
  { kind: "password_gone" },
  { kind: "signed_in", text: "Welcome" },
  { kind: "signed_in", url: "/home", left: "/login" },
  { kind: "signed_in", text: "Welcome", url: "/home" },
  { kind: "signed_in", text: "Welcome", url: "/home", left: "/login" },
  { kind: "video_playing" },
  { kind: "video_paused" },
  { kind: "judged", claim: "the total is right" },
  { kind: "download_contains", text: "Invoice" },
  { kind: "text_formatted", text: "Sale", format: "bold" },
  { kind: "every_item", mode: "every", text: "longterm" },
  { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 20, currency: "£" }, within: "Results" },
  { kind: "every_item", mode: "only", role: "link", name: "edit" },
  { kind: "every_item", mode: "none", text: "Sold out", scope: "Orders", named: true },
  { kind: "every_item", mode: "every", text: "paid", about: "invoice" },
  { kind: "every_item", mode: "every", text: "paid", about: "invoice", scope: "Billing", named: true, soft: true },
  { kind: "every_item", mode: "only", text: "pears", soft: true },
  { kind: "every_item", mode: "every", price: true, bound: { op: ">=", value: 5, currency: "$" }, scope: "Deals" },
  { kind: "none" },
];

const mk = (c: Check, i: number, extra: Partial<PlannedStep & { assert: true }> = {}): PlannedStep & { assert?: true } => ({ title: `Step ${i}`, intent: `do thing ${i}`, check: c, ...extra });
const VARIANTS: [string, (c: Check, i: number) => PlannedStep & { assert?: true }][] = [
  ["a step", (c, i) => mk(c, i)],
  ["a check-only step", (c, i) => mk(c, i, { assert: true })],
  ["with an and: line", (c, i) => mk(c.kind === "judged" || c.kind === "none" ? { kind: "none" } : c, i, { also: [{ kind: "text_visible", text: "also" }] })],
  ["as an and: line", (c, i) => mk({ kind: "url_contains", text: "/x" }, i, c.kind === "judged" || c.kind === "none" ? {} : { also: [c] })],
];

/** The step read back from its view: with the steps before it, and from the words alone. */
function both(step: PlannedStep & { assert?: true }) {
  const text = editableLines({ goal: "g", url: "https://x.test/", steps: [step] }, { name: "t" }).join("\n");
  const kept = readView(text, [step]);
  const fresh = readView(text, []);
  return { text, kept, fresh, keptStep: kept.ok ? stepsOfView(kept, [step])[0] : undefined, freshStep: fresh.ok ? stepsOfView(fresh, [])[0] : undefined };
}

describe("every check reads back from its view, with and without the test before it", () => {
  for (const [label, f] of VARIANTS) {
    for (const [i, c] of CHECKS.entries()) {
      it(`${label}: ${JSON.stringify(c)}`, () => {
        const step = f(c, i);
        const r = both(step);
        assert.ok(r.kept.ok, JSON.stringify(r.kept.refusals));
        assert.ok(r.fresh.ok, JSON.stringify(r.fresh.refusals));
        assert.deepEqual(r.keptStep, step, "with the steps before it");
        // The words alone give the same checks (a step's title is made from its Do words on a fresh read).
        assert.deepEqual(r.freshStep!.check, step.check);
        assert.deepEqual(r.freshStep!.also ?? [], step.also ?? []);
        assert.equal(r.freshStep!.assert, step.assert);
        assert.ok(isDeepStrictEqual(r.fresh.steps.map((s) => [s.check.check, s.also.map((a) => a.check)]), r.kept.steps.map((s) => [s.check.check, s.also.map((a) => a.check)])), "with and without the steps before it: identical checks");
      });
    }
  }
  it("the reference round trip holds for every check kind", () => {
    for (const [i, c] of CHECKS.entries()) assert.equal(viewRoundTrip([mk(c, i)]), undefined, JSON.stringify(c));
  });
});

describe("what the tester's own wording leaves out is said in the view", () => {
  const line = (c: Check) => viewLines(buildView({ goal: "g", url: "u", steps: [mk(c, 1)] })).find((l) => l.includes("Passes when:"))!;
  it("an element that must be the real role, never words standing for one", () => {
    assert.match(line({ kind: "element_visible", role: "link", name: "Edit", ownRole: true }), /a link named "Edit" is visible \(only a real link, never words standing for one\)/);
  });
  it("an item claim's subject, the goal's list, named and soft", () => {
    const l = line({ kind: "every_item", mode: "none", text: "Sold out", about: "order", scope: "Orders", named: true, soft: true });
    for (const w of ['about "order"', `in the goal's "Orders"`, "only a list labelled so is read", "if it can't be settled, the verdict stays as it was"]) assert.ok(l.includes(w), `${w} in ${l}`);
  });
  it("a sign-in check's address beside its words", () => {
    assert.match(line({ kind: "signed_in", text: "Welcome", url: "/home" }), /the page shows "Welcome", and the address contains "\/home"/);
  });
  it("a check with nothing left out reads as the tester's own words", () => {
    for (const c of CHECKS) if (c.kind !== "judged" && detailWords(c) === "" && !(c.kind === "signed_in" && c.text && c.url)) assert.ok(passesWhenWords(c).length > 0);
    assert.equal(detailWords({ kind: "text_visible", text: "x" }), "");
  });
});

describe("the details are read strictly", () => {
  it("an ownRole whose role isn't the element's is refused", () => {
    assert.ok("why" in readCheckWords('a link named "Edit" is visible (only a real button, never words standing for one)'));
  });
  it("an ownRole with no name is refused (the saved-test reader keeps it only with one)", () => {
    assert.ok("why" in readCheckWords("a dialog is visible (only a real dialog, never words standing for one)"));
  });
  it("item details on a check that isn't an item claim are refused", () => {
    assert.ok("why" in readCheckWords(`the page shows "x" (in the goal's "Orders")`));
  });
  it("empty item details are refused", () => {
    assert.ok("why" in readCheckWords(`no item in the list or table shows "x" (in the goal's "")`));
  });
  it("words in brackets that aren't a detail stay part of the quote's line, never a detail", () => {
    const r = readCheckWords('the page shows "Total (incl. VAT)"');
    assert.ok("check" in r && r.check.kind === "text_visible" && r.check.text === "Total (incl. VAT)");
  });
  it("a detail dropped by a person is read as dropped (the guards then see a looser check)", () => {
    const r = readCheckWords('a link named "Edit" is visible');
    assert.ok("check" in r && r.check.kind === "element_visible" && !r.check.ownRole);
  });
});
