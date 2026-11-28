// Unit tests for the edit guards (packages/scanner/src/tester/viewguard.ts): pure, no browser, no AI.
//   node --test cli/viewguard.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import type { Check } from "../packages/scanner/src/tester/types.ts";
import { aiCheckProblem, alignSteps, capVerdict, checkHolds, coverage, goalEditProblem, goalGuards, goalWeaker, judgedLines, LOOSENED_LABEL, loosenedSteps, notChecked, reviewEdit, weakerCheck } from "../packages/scanner/src/tester/viewguard.ts";

const HOST = "shop.example";
const step = (intent: string, check: Check, also?: Check[]): SavedTest["steps"][number] => ({ title: intent, intent, check, ...(also ? { also } : {}), actions: [] });
const test = (goal: string, steps: SavedTest["steps"], card = true): SavedTest => ({ version: 1, goal, url: `https://${HOST}/`, steps, savedAt: "2026-11-27T00:00:00.000Z", ...(card ? { goalCard: cardByCode(goal, HOST) } : {}) });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const TTY = { source: "editor" as const, interactive: true };
const CI = { source: "git" as const, interactive: false };

describe("weakerCheck", () => {
  const tv = (text: string, inView?: true): Check => ({ kind: "text_visible", text, ...(inView ? { inView } : {}) });
  it("the same check, or a longer quote holding the old words, is not weaker", () => {
    assert.deepEqual(weakerCheck(tv("Thanks"), tv("Thanks")), []);
    assert.deepEqual(weakerCheck(tv("Thanks"), tv("Thanks, we got your message")), []);
    assert.deepEqual(weakerCheck(tv("Thanks"), tv("Thanks", true)), []);
  });
  it("a shortened, changed or case-changed quote is weaker: quotes are exact", () => {
    assert.match(weakerCheck(tv("Thanks, we got your message"), tv("Thanks"))[0]!, /shortened/);
    assert.match(weakerCheck(tv("Order placed"), tv("Welcome"))[0]!, /changed/);
    assert.equal(weakerCheck(tv("Thanks"), tv("thanks")).length, 1);
  });
  it("in view dropped, removed, made judged or none are weaker", () => {
    assert.match(weakerCheck(tv("Hi", true), tv("Hi"))[0]!, /in view/);
    assert.match(weakerCheck(tv("Hi"), undefined)[0]!, /removed/);
    assert.match(weakerCheck(tv("Hi"), { kind: "none" })[0]!, /removed/);
    assert.match(weakerCheck(tv("Hi"), { kind: "judged", claim: "it says Hi" })[0]!, /made judged/);
  });
  it("from none anything goes; judged made measured holding the claim's exact words is not weaker", () => {
    assert.deepEqual(weakerCheck({ kind: "none" }, tv("Hi")), []);
    assert.deepEqual(weakerCheck({ kind: "judged", claim: "the total is £42" }, tv("Total £42")), []);
  });
  it("element_visible: count, only, inView, ownRole, role and name", () => {
    const ev: Check = { kind: "element_visible", role: "button", name: "Delete", count: 3, only: true, ownRole: true };
    assert.deepEqual(weakerCheck(ev, ev), []);
    const lost = (k: string) => {
      const n = clone(ev) as Record<string, unknown>;
      delete n[k];
      return weakerCheck(ev, n as Check);
    };
    assert.match(lost("count")[0]!, /count 3 dropped/);
    assert.match(lost("only")[0]!, /nothing else/);
    assert.match(lost("ownRole")[0]!, /real button/);
    assert.match(weakerCheck(ev, { ...ev, count: 2 })[0]!, /count changed/);
    assert.match(weakerCheck(ev, { ...ev, role: "link" })[0]!, /role changed/);
    assert.match(weakerCheck(ev, { ...ev, name: "Del" })[0]!, /name changed on a counted check/);
  });
  it("element_state: every one showing made at least n, or one named, is weaker; a count lowered too", () => {
    const every: Check = { kind: "element_state", role: "checkbox", name: "", state: "checked" };
    assert.equal(weakerCheck(every, { ...every, count: 2 }).length, 1);
    assert.equal(weakerCheck(every, { ...every, name: "Terms" }).length, 1);
    assert.match(weakerCheck({ ...every, count: 2 }, every)[0]!, /count dropped/);
    assert.equal(weakerCheck({ ...every, count: 3 }, { ...every, count: 2 }).length, 1);
    assert.equal(weakerCheck(every, { ...every, state: "unchecked" }).length, 1);
  });
  it("field_value: a value changed, or made a field only showing, is weaker; case and spaces aside it is the same", () => {
    const fv: Check = { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" };
    assert.deepEqual(weakerCheck(fv, { ...fv, value: "test  visitor" }), []);
    assert.equal(weakerCheck(fv, { ...fv, value: "Someone" }).length, 1);
    assert.match(weakerCheck(fv, { kind: "element_visible", role: "textbox", name: "Name" })[0]!, /value no longer checked/);
  });
  it("every_item: every to only is stricter; only to every, a list scope lost, soft added, a bound loosened are weaker", () => {
    const ei: Check = { kind: "every_item", mode: "every", text: "Paid", scope: "Orders", named: true };
    assert.deepEqual(weakerCheck(ei, { ...ei, mode: "only" }), []);
    assert.equal(weakerCheck({ ...ei, mode: "only" }, ei).length, 1);
    assert.match(weakerCheck(ei, { kind: "every_item", mode: "every", text: "Paid", named: true })[0]!, /scope/);
    assert.equal(weakerCheck(ei, { ...ei, soft: true }).length, 1);
    assert.match(weakerCheck(ei, { kind: "text_visible", text: "Paid" })[0]!, /every item/);
    const pb: Check = { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 20, currency: "£" } };
    assert.deepEqual(weakerCheck(pb, { ...pb, bound: { op: "<", value: 15, currency: "£" } }), []);
    assert.equal(weakerCheck(pb, { ...pb, bound: { op: "<", value: 25, currency: "£" } }).length, 1);
    assert.equal(weakerCheck(pb, { ...pb, bound: { op: "<=", value: 20, currency: "£" } }).length, 1);
  });
  it("signed_in and password_gone", () => {
    assert.deepEqual(weakerCheck({ kind: "password_gone" }, { kind: "signed_in" }), []);
    assert.equal(weakerCheck({ kind: "signed_in", text: "Hi Ada" }, { kind: "signed_in" }).length, 1);
  });
});

describe("alignSteps", () => {
  it("the same Do line twice pairs in order; a step inserted is added, one deleted removed", () => {
    const a = [{ intent: "press Next" }, { intent: "type a name" }, { intent: "press Next" }];
    assert.deepEqual(alignSteps(a, a), { pairs: [[0, 0], [1, 1], [2, 2]], removed: [], added: [] });
    const ins = alignSteps(a, [{ intent: "press Next" }, { intent: "wait" }, { intent: "type a name" }, { intent: "press Next" }]);
    assert.deepEqual(ins.pairs, [[0, 0], [1, 2], [2, 3]]);
    assert.deepEqual(ins.added, [1]);
    const del = alignSteps(a, [{ intent: "press Next" }, { intent: "press Next" }]);
    assert.deepEqual(del.removed, [1]);
  });
  it("a reworded Do line between two kept ones pairs by place", () => {
    const r = alignSteps([{ intent: "a" }, { intent: "b" }, { intent: "c" }], [{ intent: "a" }, { intent: "B, reworded" }, { intent: "c" }]);
    assert.deepEqual(r.pairs, [[0, 0], [1, 1], [2, 2]]);
  });
});

describe("loosenedSteps", () => {
  const goal = 'fill the contact form and send it, it says "Thanks, we got your message"';
  const base = test(goal, [step("type the name", { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }), step("press Send", { kind: "text_visible", text: "Thanks, we got your message" }, [{ kind: "url_contains", text: "/thanks" }])]);
  it("no edit, or a reworded Do line, loosens nothing", () => {
    assert.deepEqual(loosenedSteps(base, clone(base)), []);
    const n = clone(base);
    n.steps[1]!.intent = "press the Send button";
    assert.deepEqual(loosenedSteps(base, n), []);
  });
  it("an 'and' check dropped, a step removed are loosened", () => {
    const n = clone(base);
    delete n.steps[1]!.also;
    assert.equal(loosenedSteps(base, n).length, 1);
    const m = clone(base);
    m.steps.splice(0, 1);
    assert.equal(loosenedSteps(base, m)[0]!.step, 0);
  });
  it("checks moved between a step's own line and its 'and' lines still hold", () => {
    const n = clone(base);
    n.steps[1]!.check = { kind: "url_contains", text: "/thanks" };
    n.steps[1]!.also = [{ kind: "text_visible", text: "Thanks, we got your message" }];
    assert.deepEqual(loosenedSteps(base, n), []);
  });
});

describe("coverage", () => {
  it("an outcome's quote in a measured line covers it; a judged line never does", () => {
    const goal = 'fill the contact form and send it, it says "Thanks, we got your message"';
    const card = cardByCode(goal, HOST);
    assert.deepEqual(coverage(card, [{ check: { kind: "text_visible", text: "Thanks, we got your message" } }]).map((c) => [c.covered, c.step]), [[true, 0]]);
    assert.equal(coverage(card, [{ check: { kind: "text_visible", text: "Thanks" } }])[0]!.covered, false);
    assert.equal(coverage(card, [{ check: { kind: "judged", claim: 'it says "Thanks, we got your message"' } }])[0]!.covered, false);
    assert.equal(coverage(card, [{ check: { kind: "none" }, also: [{ kind: "text_visible", text: "Thanks, we got your message" }] }])[0]!.check, 1);
  });
  it("a count and its quantifier word must be in one line", () => {
    const goal = 'the basket shows exactly 3 "Remove" buttons';
    const card = { goal, outcomes: [{ kind: "count" as const, target: "Remove", count: 3, quantifier: "exactly" as const }] };
    const ev: Check = { kind: "element_visible", role: "button", name: "Remove", count: 3 };
    assert.ok(coverage(card, [{ check: ev }]).every((c) => c.covered), JSON.stringify(card));
    assert.ok(coverage(card, [{ check: { kind: "element_visible", role: "button", name: "Remove" } }]).some((c) => !c.covered));
  });
  it("every and a quote: an every_item check holds both, a plain text check only the quote", () => {
    const goal = 'check every order in the Orders table is "Paid"';
    assert.ok(checkHolds(goal, { kind: "every_item", mode: "every", text: "Paid" }, ["every", "Paid"]));
    assert.ok(!checkHolds(goal, { kind: "text_visible", text: "Paid" }, ["every", "Paid"]));
    assert.equal(notChecked(cardByCode(goal, HOST), [{ check: { kind: "text_visible", text: "Paid" } }]).length, 1);
  });
  it("no card, nothing NOT CHECKED", () => assert.deepEqual(notChecked(undefined, [{ check: { kind: "none" } }]), []));
});

describe("capVerdict", () => {
  it("only lowers a PASS", () => {
    assert.equal(capVerdict("pass", { notChecked: 1 }).verdict, "not_sure");
    assert.equal(capVerdict("pass", { notChecked: 0 }).verdict, "pass");
    assert.equal(capVerdict("fail", { notChecked: 2 }).verdict, "fail");
    assert.equal(capVerdict("blocked", { notChecked: 2 }).verdict, "blocked");
    assert.equal(capVerdict("pass", { personJudged: 1, measuredOnly: true }).verdict, "not_sure");
    assert.equal(capVerdict("pass", { personJudged: 1 }).verdict, "pass");
  });
});

describe("goal line and goal-level guards", () => {
  const goal = 'fill the contact form and send it, it says "Thanks, we got your message"';
  const base = test(goal, [step("press Send", { kind: "text_visible", text: "Thanks, we got your message" })]);
  it("the card's bullets don't change without the goal line", () => {
    const n = clone(base);
    n.goalCard!.outcomes = [{ kind: "text", target: "Thanks" }];
    assert.match(goalEditProblem(base, n)!, /Goal line/);
    assert.equal(goalEditProblem(base, clone(base)), undefined);
  });
  it("a reworded goal with its card read again is fine; the old card kept is refused", () => {
    const g2 = 'fill in the contact form and send it, it says "Thanks, we got your message"';
    assert.equal(goalEditProblem(base, { goal: g2, goalCard: cardByCode(g2, HOST) }), undefined);
    assert.match(goalEditProblem(base, { goal: g2, goalCard: base.goalCard })!, /read again/);
    assert.equal(goalEditProblem(base, { goal: g2 }), undefined);
  });
  it("a goal that writes keeps the fresh-load guard", () => {
    assert.deepEqual(goalGuards(base), ["the goal's outcomes, measured at the end", "the change still shows after a fresh load"]);
    assert.deepEqual(goalGuards({ goal: 'the home page shows "Welcome"' }), []);
  });
});

describe("aiCheckProblem", () => {
  const base = test('the page shows "Hi"', [step("open it", { kind: "text_visible", text: "Hi" })]);
  it("a heal that changes only actions and Do words is fine", () => {
    const n = clone(base);
    n.steps[0]!.intent = "open the page";
    n.steps[0]!.actions = [{ type: "navigate", url: "https://shop.example/" } as never];
    assert.equal(aiCheckProblem(base, n), undefined);
  });
  it("an added, dropped or changed check is refused", () => {
    const add = clone(base);
    add.steps[0]!.also = [{ kind: "url_contains", text: "/" }];
    assert.match(aiCheckProblem(base, add)!, /added/);
    const chg = clone(base);
    chg.steps[0]!.check = { kind: "text_visible", text: "Hi there" };
    assert.match(aiCheckProblem(base, chg)!, /added|dropped/);
    const more = clone(base);
    more.steps.push(step("more", { kind: "text_visible", text: "x" }));
    assert.match(aiCheckProblem(base, more)!, /number of steps/);
  });
});

describe("reviewEdit", () => {
  const goal = 'fill the contact form and send it, it says "Thanks, we got your message"';
  const base = test(goal, [step("type the name", { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }), step("press Send", { kind: "text_visible", text: "Thanks, we got your message" })]);
  const looser = () => {
    const n = clone(base);
    n.steps[0]!.check = { kind: "element_visible", role: "textbox", name: "Name" };
    return n;
  };
  it("an edit that loosens nothing saves, from any source", () => {
    const n = clone(base);
    n.steps[0]!.intent = "type Test Visitor in the Name box";
    for (const ctx of [TTY, CI, { source: "ai" as const, interactive: false }]) assert.equal(reviewEdit(base, n, ctx).ok, true);
  });
  it("at a terminal a loosened check asks, and saves only on the typed word", () => {
    const r = reviewEdit(base, looser(), TTY);
    assert.equal(r.ok, false);
    assert.match(r.ask!, /Type "weaker"/);
    assert.equal(reviewEdit(base, looser(), { ...TTY, answer: "yes" }).ok, false);
    const ok = reviewEdit(base, looser(), { ...TTY, answer: " Weaker " });
    assert.equal(ok.ok, true);
    assert.ok(ok.labels.includes(LOOSENED_LABEL));
  });
  it("off a terminal a loosened check is refused unless --accept-weaker, and then labelled", () => {
    const r = reviewEdit(base, looser(), CI);
    assert.equal(r.ok, false);
    assert.ok(r.refused);
    assert.equal(r.ask, undefined);
    const ok = reviewEdit(base, looser(), { ...CI, acceptWeaker: true });
    assert.ok(ok.ok && ok.labels.includes(LOOSENED_LABEL));
  });
  it("an unreadable line, a last step checking nothing, a judged 'and' line are refused", () => {
    const n = clone(base);
    (n.steps[1] as unknown as { check: unknown }).check = { kind: "shows_somehow" };
    assert.match(reviewEdit(base, n, TTY).refused!, /can't be read/);
    const m = clone(base);
    m.steps[1]!.check = { kind: "none" };
    assert.match(reviewEdit(base, m, { ...TTY, answer: "weaker" }).refused!, /last step/);
    const j = clone(base);
    j.steps[1]!.also = [{ kind: "judged", claim: "it looks right" }];
    assert.match(reviewEdit(base, j, TTY).refused!, /judged "and"/);
  });
  it("lists NOT CHECKED outcomes and judged lines in its labels", () => {
    const n = clone(base);
    n.steps.push(step("look at it", { kind: "judged", claim: "the form is cleared" }));
    const r = reviewEdit(base, n, TTY);
    assert.equal(r.ok, true);
    assert.deepEqual(r.labels, ["1 line judged by AI"]);
    assert.deepEqual(judgedLines(n.steps), [{ step: 2, check: 0, claim: "the form is cleared" }]);
  });
});

// The reviewer's bypasses (wave-1 review, PE3 items 1-7): each of these got through before the fix.
describe("review fixes: loosening that used to get through", () => {
  it("1. a 'no item shows' check given longer words is looser; shorter words are stricter", () => {
    const none: Check = { kind: "every_item", mode: "none", text: "Sold out" };
    assert.equal(weakerCheck(none, { ...none, text: "Sold out today" }).length, 1);
    assert.deepEqual(weakerCheck(none, { ...none, text: "Sold" }), []);
    assert.deepEqual(weakerCheck(none, none), []);
    assert.equal(weakerCheck(none, { kind: "every_item", mode: "none" }).length, 1);
  });
  it("2. a 'no item' or 'every item' check narrowed by within, scope, about or a named list is looser", () => {
    for (const mode of ["none", "every"] as const) {
      const ei: Check = { kind: "every_item", mode, text: "Sold out" };
      for (const k of ["within", "scope", "about"]) assert.match(weakerCheck(ei, { ...ei, [k]: "Basket" } as Check)[0]!, /narrowed/, `${mode} ${k}`);
      assert.match(weakerCheck(ei, { ...ei, named: true })[0]!, /narrowed/);
    }
  });
  it("3. a state check's count dropped (at least 2 made every one showing) is looser", () => {
    const two: Check = { kind: "element_state", role: "checkbox", name: "", state: "checked", count: 2 };
    assert.match(weakerCheck(two, { kind: "element_state", role: "checkbox", name: "", state: "checked" })[0]!, /count dropped/);
    assert.deepEqual(weakerCheck(two, { ...two, count: 3 }), []);
  });
  it("4. a counted check given a longer name is looser: it counts another set", () => {
    const ev: Check = { kind: "element_visible", role: "button", name: "Remove", count: 3 };
    assert.match(weakerCheck(ev, { ...ev, name: "Remove item" })[0]!, /counted check/);
    assert.deepEqual(weakerCheck({ kind: "element_visible", role: "button", name: "Remove" }, { kind: "element_visible", role: "button", name: "Remove item" }), []);
  });
  it("5. judged claims: made measured needs the claim's exact words; any rewording is looser", () => {
    const j = (claim: string): Check => ({ kind: "judged", claim });
    assert.match(weakerCheck(j("the total is £42"), { kind: "url_contains", text: "h" })[0]!, /doesn't hold/);
    assert.match(weakerCheck(j("the total is right"), { kind: "text_visible", text: "Total" })[0]!, /no exact words/);
    assert.match(weakerCheck(j("the total is right"), j("the total is right or the page is still loading"))[0]!, /claim changed/);
    assert.deepEqual(weakerCheck(j("the total is right"), j("the total  is right ")), []);
  });
  it("6. coverage counts only what a line asserts: not where it looks, not 'no item', not a page left, not the opposite state", () => {
    const goal = 'fill the contact form and send it, it says "Thanks, we got your message"';
    const card = cardByCode(goal, HOST);
    const msg = "Thanks, we got your message";
    const lines: Check[] = [
      { kind: "every_item", mode: "none", text: msg },
      { kind: "every_item", mode: "every", text: "x", within: msg },
      { kind: "every_item", mode: "every", text: "x", scope: msg },
      { kind: "every_item", mode: "every", text: "x", about: msg },
      { kind: "signed_in", left: msg },
    ];
    for (const c of lines) assert.equal(coverage(card, [{ check: c }])[0]!.covered, false, JSON.stringify(c));
    assert.equal(coverage(card, [{ check: { kind: "text_visible", text: msg } }])[0]!.covered, true);
    // A "no item" outcome is still covered by a "no item" check, and by nothing positive.
    const ng = 'no item in the list shows "Sold out"';
    const nc = cardByCode(ng, HOST);
    assert.equal(coverage(nc, [{ check: { kind: "every_item", mode: "none", text: "Sold out" } }])[0]!.covered, true);
    assert.equal(coverage(nc, [{ check: { kind: "text_visible", text: "Sold out" } }])[0]!.covered, false);
    // A state outcome: only a state check in the state asked for.
    const sg = 'tick "Remember me" so it is ticked';
    const sc = { goal: sg, outcomes: [{ kind: "state" as const, target: "Remember me", value: "ticked" }] };
    const st = (state: "checked" | "unchecked"): Check => ({ kind: "element_state", role: "checkbox", name: "Remember me", state });
    assert.equal(coverage(sc, [{ check: st("checked") }])[0]!.covered, true);
    assert.equal(coverage(sc, [{ check: st("unchecked") }])[0]!.covered, false);
    assert.equal(coverage(sc, [{ check: { kind: "text_visible", text: "Remember me" } }])[0]!.covered, false);
    const ug = { goal: sg, outcomes: [{ kind: "state" as const, target: "Remember me", value: "unticked" }] };
    assert.equal(coverage(ug, [{ check: st("checked") }])[0]!.covered, false);
    assert.equal(coverage(ug, [{ check: st("unchecked") }])[0]!.covered, true);
  });
  it("7. a reworded Goal line that drops a goal word, an outcome or the fresh-load guard needs 'weaker'", () => {
    const goal = 'fill the contact form and send it, it says "Thanks, we got your message"';
    const base = test(goal, [step("press Send", { kind: "text_visible", text: "Thanks, we got your message" })]);
    const g2 = 'fill the contact form and send it, it says "Thanks"';
    assert.ok(goalWeaker(base, { goal: g2, goalCard: cardByCode(g2, HOST) }).some((w) => /no longer says/.test(w)));
    const g3 = 'look at the contact page, it says "Thanks, we got your message"';
    const c3 = cardByCode(g3, HOST);
    assert.equal(c3.effect, "look");
    assert.ok(goalWeaker(base, { goal: g3, goalCard: c3 }).some((w) => /fresh load/.test(w)));
    const g4 = 'fill in the contact form and send it, it says "Thanks, we got your message"';
    assert.deepEqual(goalWeaker(base, { goal: g4, goalCard: cardByCode(g4, HOST) }), []);
    const n = { ...clone(base), goal: g2, goalCard: cardByCode(g2, HOST) };
    assert.equal(goalEditProblem(base, n), undefined);
    const r = reviewEdit(base, n, TTY);
    assert.equal(r.ok, false);
    assert.match(r.ask!, /no longer says/);
    assert.equal(reviewEdit(base, n, { ...TTY, answer: "weaker" }).ok, true);
    assert.ok(reviewEdit(base, n, CI).refused);
    assert.match(reviewEdit(base, n, { source: "ai", interactive: false }).refused!, /AI loosened the Goal/);
  });
});
