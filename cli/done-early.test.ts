// EY4: a step whose work an earlier step of the same run already did, node --test cli/done-early.test.ts
// Pure: doneEarlyBy (done-early.ts) is given what the browser measured (atStart, firstHeld, heldBefore) and the
// run's own record of actions and typing. A split plan gets the verdict the merged step would: never more proof.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { controlsNamed, doneEarlyBy, goalTypes, touchedBy, valuesAsked } from "../packages/scanner/src/tester/done-early.ts";
import type { CachedAction, Check, Target } from "../packages/scanner/src/tester/types.ts";

const t = (role: string, name: string): Target => ({ role, name, nth: 0 }) as Target;
const fill = (role: string, name: string, value: string): CachedAction => ({ type: "fill", target: t(role, name), value });
const click = (role: string, name: string): CachedAction => ({ type: "click", target: t(role, name) });
const STATE: Check = { kind: "field_value", role: "combobox", name: "State", value: "Alabama" };
const GOAL = "Type Ala in the State field, choose Alabama, and check the field shows Alabama";
const FILLS = { fill: true, submit: false };
const ECHO = "the test typed its check's words itself, so it proves little";
const OWN_STATE = "the test set its check's state itself (ticked, chose or pressed it), which the form shows before anything is saved, so it proves little";
/** #46's own step 2 words. */
const STEP2 = 'Choose Alabama from list. Click the "Alabama" option in the popup list so it becomes the State field\'s value.';

/** #46: step 1 typed "Ala" into State and chose Alabama; step 2 did nothing, its check held. */
const base = (over: Partial<Parameters<typeof doneEarlyBy>[0]> = {}): Parameters<typeof doneEarlyBy>[0] => ({
  i: 1,
  check: STATE,
  wants: FILLS,
  atStart: [false, false],
  firstHeld: [undefined, 0],
  heldBefore: true,
  steps: [{ done: [fill("combobox", "State", "Ala"), click("option", "Alabama")], verdict: "passed" }],
  doneHere: [],
  typed: ["Ala"],
  goal: GOAL,
  words: STEP2,
  ...over,
});

describe("doneEarlyBy: an earlier step did this step's work", () => {
  it("1. #46: typed Ala and chose Alabama in step 1, step 2's check held after it: done by step 1", () => {
    assert.deepEqual(doneEarlyBy(base()), { by: 0 });
  });
  it("2. the check held when the test began: never", () => {
    assert.equal(doneEarlyBy(base({ atStart: [false, true] })), undefined);
  });
  it("3. untold whether it held after an earlier step (-1): never", () => {
    assert.equal(doneEarlyBy(base({ firstHeld: [undefined, -1] })), undefined);
  });
  it("4. it didn't hold as this step began (this step made it hold again): never", () => {
    assert.equal(doneEarlyBy(base({ heldBefore: false })), undefined);
  });
  it("5. echo: step 1 typed the check's own value into State: never", () => {
    assert.equal(doneEarlyBy(base({ steps: [{ done: [fill("combobox", "State", "Alabama")], verdict: "passed" }], typed: ["Alabama"] })), undefined);
  });
  it("6. echo, #14 shape: 75 typed into the Value box, its check reads 75: never", () => {
    const check: Check = { kind: "field_value", role: "textbox", name: "Value", value: "75" };
    const r = doneEarlyBy(base({ check, steps: [{ done: [fill("textbox", "Value", "75")], verdict: "passed" }], typed: ["75"], goal: "Move the slider to 75 and check the box shows 75" }));
    assert.equal(r, undefined);
  });
  it("7. echo, but the goal itself says to type that value: done, with the echo label as its weak", () => {
    const r = doneEarlyBy(base({ steps: [{ done: [fill("combobox", "State", "Alabama")], verdict: "passed" }], typed: ["Alabama"], goal: "Type Alabama in State and check it shows Alabama" }));
    assert.deepEqual(r, { by: 0, weak: ECHO });
  });
  it("8. step 1 typed into another control (City), the check reads State: never", () => {
    assert.equal(doneEarlyBy(base({ steps: [{ done: [fill("textbox", "City", "Ala")], verdict: "passed" }] })), undefined);
  });
  it("9. this step's words ask to save, and the earlier step only typed: never", () => {
    assert.equal(doneEarlyBy(base({ wants: { fill: true, submit: true } })), undefined);
    // A save pressed after the typing, by the steps together, covers it.
    const saved = doneEarlyBy(base({ wants: { fill: true, submit: true }, steps: [{ done: [fill("combobox", "State", "Ala"), click("option", "Alabama"), click("button", "Save")], verdict: "passed" }] }));
    assert.deepEqual(saved, { by: 0 });
  });
  it("10. the earlier step's pass was weak: the label is carried, never a stronger standing", () => {
    const weak = "its check already held before the step, so it proves little";
    const r = doneEarlyBy(base({ steps: [{ done: [fill("combobox", "State", "Ala"), click("option", "Alabama")], verdict: "passed", weak }] }));
    assert.deepEqual(r, { by: 0, weak: `done by step 1: ${weak}` });
  });
  it("11. a step between them ended NOT SURE: never", () => {
    const r = doneEarlyBy(base({ i: 2, atStart: [false, false, false], firstHeld: [undefined, undefined, 0], steps: [{ done: [fill("combobox", "State", "Ala"), click("option", "Alabama")], verdict: "passed" }, { done: [], verdict: "not_sure" }] }));
    assert.equal(r, undefined);
    const ok = doneEarlyBy(base({ i: 2, atStart: [false, false, false], firstHeld: [undefined, undefined, 0], steps: [{ done: [fill("combobox", "State", "Ala"), click("option", "Alabama")], verdict: "passed" }, { done: [], verdict: "passed" }] }));
    assert.deepEqual(ok, { by: 0 });
  });
  it("12. a judged or address check, an Assert step or a person's own check: never", () => {
    assert.equal(doneEarlyBy(base({ check: { kind: "judged", claim: "State shows Alabama" } })), undefined);
    assert.equal(doneEarlyBy(base({ check: { kind: "url_contains", text: "alabama" } })), undefined);
    assert.equal(doneEarlyBy(base({ check: { kind: "none" } })), undefined);
    assert.equal(doneEarlyBy(base({ own: true })), undefined);
  });
  it("a text check needs the earlier step to have given, sent or picked something (not only waited or scrolled)", () => {
    const check: Check = { kind: "text_visible", text: "Alabama chosen" };
    assert.equal(doneEarlyBy(base({ check, wants: { fill: true, submit: false }, steps: [{ done: [{ type: "wait", ms: 500 }, { type: "scroll", direction: "down" }], verdict: "passed" }], typed: [] })), undefined);
    assert.deepEqual(doneEarlyBy(base({ check, steps: [{ done: [fill("combobox", "State", "Ala"), click("option", "Alabama")], verdict: "passed" }] })), { by: 0 });
  });
  it("a judged earlier step lends no measured standing: never", () => {
    assert.equal(doneEarlyBy(base({ steps: [{ done: [fill("combobox", "State", "Ala"), click("option", "Alabama")], verdict: "passed", judged: true }] })), undefined);
  });
  it("firstHeld at or after this step is no earlier step: never", () => {
    assert.equal(doneEarlyBy(base({ firstHeld: [undefined, 1] })), undefined);
  });
});

describe("goalTypes: the goal's own words ask to type the check's value", () => {
  it("says yes only for a typed value the check holds", () => {
    assert.equal(goalTypes("Type Alabama in State and check it shows Alabama", STATE), true);
    assert.equal(goalTypes('Enter "Alabama" into the State box', STATE), true);
    assert.equal(goalTypes(GOAL, STATE), false);
    assert.equal(goalTypes("Move the slider to 75 and check the box shows 75", { kind: "field_value", role: "textbox", name: "Value", value: "75" }), false);
    assert.equal(goalTypes("Choose Alabama in State", STATE), false);
  });
});

describe("doneEarlyBy: review fixes (EY4)", () => {
  const login: CachedAction[] = [fill("textbox", "Username", "tomsmith"), fill("textbox", "Password", "x"), click("button", "Login")];
  it("R1-1: a text that held by coincidence after an unrelated step (a login whose page lists it): never", () => {
    const check: Check = { kind: "text_visible", text: "Order 42" };
    const r = doneEarlyBy(base({ check, wants: { fill: true, submit: true }, steps: [{ done: login, verdict: "passed", check: { kind: "text_visible", text: "Dashboard" } }], typed: ["tomsmith", "x"], words: "Search for the order. Search for Order 42 and press Enter.", goal: "Log in, then search for Order 42 and check it shows" }));
    assert.equal(r, undefined);
    // An element or a title the same way.
    assert.equal(doneEarlyBy(base({ check: { kind: "element_visible", role: "row", name: "Order 42" }, wants: { fill: true, submit: true }, steps: [{ done: login, verdict: "passed" }], typed: ["tomsmith", "x"], words: "Find the order." })), undefined);
    assert.equal(doneEarlyBy(base({ check: { kind: "title_contains", text: "Orders" }, wants: { fill: true, submit: true }, steps: [{ done: login, verdict: "passed" }], typed: ["tomsmith", "x"], words: "Open the orders." })), undefined);
  });
  it("R1-1: words step k chose, or that its own check was on, still count", () => {
    const check: Check = { kind: "text_visible", text: "Order 42" };
    const chose = doneEarlyBy(base({ check, steps: [{ done: [fill("combobox", "Order", "42"), click("option", "Order 42")], verdict: "passed" }], typed: ["42"], words: "Pick the order." }));
    assert.deepEqual(chose, { by: 0 });
    const ownCheck = doneEarlyBy(base({ check, wants: { fill: true, submit: true }, steps: [{ done: login, verdict: "passed", check: { kind: "text_visible", text: "Order 42 is ready" } }], typed: ["tomsmith", "x"], words: "Open the order." }));
    assert.deepEqual(ownCheck, { by: 0 });
  });
  it("R1-2: this step's words name a value to type that nobody typed (City): never", () => {
    assert.equal(doneEarlyBy(base({ words: "Type 'Bham' in City. Type 'Bham' into the City box." })), undefined);
    assert.equal(doneEarlyBy(base({ words: "Type Bham in City." })), undefined);
    // A control named to work in that the span never worked in, and isn't the one checked.
    assert.equal(doneEarlyBy(base({ words: "Choose it in the City dropdown." })), undefined);
    // The control the check reads, named: fine.
    assert.deepEqual(doneEarlyBy(base({ words: "Choose Alabama in the State combobox." })), { by: 0 });
  });
  it("R1-3: a save checked only by the state the run set, split over two steps: the same own-state label", () => {
    const check: Check = { kind: "element_state", role: "radio", name: "Express", state: "checked" };
    const steps = [{ done: [{ type: "check", target: t("radio", "Express") } as CachedAction, click("button", "Save")], verdict: "passed" as const }];
    const r = doneEarlyBy(base({ check, wants: { fill: false, submit: true }, steps, typed: [], words: "Save the shipping choice.", goal: "Choose Express shipping and save it" }));
    assert.deepEqual(r, { by: 0, weak: OWN_STATE });
    // A press in the span brought a new "done" block: the save's own proof, no label (as the merged step).
    assert.deepEqual(doneEarlyBy(base({ check, wants: { fill: false, submit: true }, steps: [{ ...steps[0]!, doneShown: true }], typed: [], words: "Save the shipping choice." })), { by: 0 });
  });
  it("R2-1: measured not holding at every end, holding as the step began: the step before did it", () => {
    assert.deepEqual(doneEarlyBy(base({ firstHeld: [undefined, undefined] })), { by: 0 });
    // and every other rule still applies to it: an unrelated step before stays untold.
    assert.equal(doneEarlyBy(base({ firstHeld: [undefined, undefined], steps: [{ done: [fill("textbox", "City", "Ala")], verdict: "passed" }] })), undefined);
    assert.equal(doneEarlyBy(base({ firstHeld: [undefined, undefined], heldBefore: false })), undefined);
  });
  it("R2-minor: a hover, scroll or download on the checked control is no doing on it", () => {
    for (const a of [{ type: "hover", target: t("combobox", "State") }, { type: "scroll", direction: "down", target: t("combobox", "State") }, { type: "scroll_to", text: "x", target: t("combobox", "State") }, { type: "download", target: t("combobox", "State") }] as CachedAction[]) assert.equal(touchedBy(STATE, [a]), false, a.type);
    assert.equal(touchedBy(STATE, [click("combobox", "State")]), true);
  });
  it("valuesAsked and controlsNamed read a step's words", () => {
    assert.deepEqual(valuesAsked("Type Bham in City"), ["Bham"]);
    assert.deepEqual(valuesAsked(STEP2), []);
    assert.deepEqual(controlsNamed('Type "Ala" into the State combobox so the list pops up.'), ["state"]);
    assert.deepEqual(controlsNamed(STEP2), []);
  });
});

describe("firstHeldAfter: one read of a later step's check at a step's end", async () => {
  const { firstHeldAfter } = await import("../packages/scanner/src/tester/done-early.ts");
  it("R2-2: a read that couldn't be measured tells nothing: untold (-1), never 'not held'", () => {
    assert.equal(firstHeldAfter(undefined, { ok: false, expected: "x", found: "it couldn't be measured: Execution context was destroyed" }, true, 0), -1);
    assert.equal(firstHeldAfter(undefined, { ok: false, expected: "x", found: "x", unsure: true }, true, 0), -1);
    assert.equal(firstHeldAfter(undefined, undefined, true, 0), -1);
  });
  it("measured: held after a passed step is that step; not held stays undefined; stopped holding is -1", () => {
    assert.equal(firstHeldAfter(undefined, { ok: true, expected: "x", found: "x" }, true, 2), 2);
    assert.equal(firstHeldAfter(undefined, { ok: true, expected: "x", found: "x" }, false, 2), -1);
    assert.equal(firstHeldAfter(undefined, { ok: false, expected: "x", found: "y" }, true, 2), undefined);
    assert.equal(firstHeldAfter(1, { ok: false, expected: "x", found: "y" }, true, 2), -1);
    assert.equal(firstHeldAfter(1, { ok: true, expected: "x", found: "x" }, true, 2), 1);
    assert.equal(firstHeldAfter(-1, { ok: true, expected: "x", found: "x" }, true, 2), -1);
  });
});
