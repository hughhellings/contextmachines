// A native <select>'s options are read for a card's state outcome the way the browser reports them
// (HTMLOptionElement.selected), not by ARIA attributes, and the select is never named by the text of every
// option it holds. "Option 2 is selected" holds only when that option is the chosen one.
// TRAPs (each not held or unmeasured, never held): another option chosen; nothing chosen; a longer label
// holding the target's words chosen ("Extra Large" for "Large"); two options alike by words; two selects
// that disagree; the option already chosen on the start page; a select's own name standing for an option;
// a negated option holding the target's words ("No gift wrap" for "Gift wrap"); an option in a disabled
// <optgroup> or a select in a disabled <fieldset> read as enabled; a native select disagreeing with an ARIA
// option of the same name.
//   node --test cli/card-select-state.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { cardGate, type GateInput, outcomeState, type PageFacts, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const card = (outcome: GoalOutcome, over: Partial<GoalCard> = {}): GoalCard =>
  ({ version: 1, goal: "Choose Option 2 in the dropdown and check Option 2 is selected", host: "127.0.0.1", actions: ["choose Option 2 in the dropdown"], effect: "look", outcomes: [outcome], tokens: ["2"], ...over }) as GoalCard;
const OPTION2: GoalOutcome = { kind: "state", target: "Option 2", value: "selected", scope: "dropdown" } as GoalOutcome;
const CASE9 = card(OPTION2);

const dropdown = (chosen: string | undefined, extra = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Dropdown</title></head><body>
<main><h3>Dropdown List</h3>
<select id="dropdown"><option value="" disabled ${chosen === undefined ? "selected" : ""}>Please select an option</option>
<option value="1">Option 1</option><option value="2">Option 2</option></select>${extra}</main></body></html>`;

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser.close();
});

/** The card's facts on a page, after choosing `pick` in #dropdown (if given). */
async function factsOn(html: string, c: GoalCard, pick?: { sel: string; value: string }): Promise<{ start: PageFacts | undefined; end: PageFacts | undefined }> {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    const start = await readCardFacts(page, c);
    if (pick) await page.selectOption(pick.sel, pick.value);
    return { start, end: await readCardFacts(page, c) };
  } finally {
    await page.close();
  }
}
const gate = (c: GoalCard, f: { start: PageFacts | undefined; end: PageFacts | undefined }, over: Partial<GateInput> = {}) =>
  cardGate({ card: c, end: f.end, start: f.start, beforeLast: f.start, actionsDone: 1, write: false, keptProof: false, downloaded: false, ...over });
const stateOf = (c: GoalCard, f: PageFacts | undefined) => outcomeState(c.outcomes[0]!, f?.outcomes[0], c);

describe("a card's state outcome on a native <select>", () => {
  it("case 9 shape: Option 2 chosen in an unlabelled select holds, and the select's own 'enabled' isn't credited to it", async () => {
    const f = await factsOn(dropdown(undefined), CASE9, { sel: "#dropdown", value: "2" });
    const end = f.end!.outcomes[0]!;
    assert.deepEqual(end.states, ["selected", "enabled"]);
    assert.equal(stateOf(CASE9, f.end).held, true);
    // On the start page nothing was chosen: the option reports itself not selected, so the outcome came from the run.
    assert.deepEqual(f.start!.outcomes[0]!.states, ["not selected", "enabled"]);
    const g = gate(CASE9, f);
    assert.equal(g.status, "held");
    assert.equal(g.status === "held" && g.measured, true);
  });

  it("TRAP: Option 1 chosen instead: not held, the reason says not selected, and the gate is not_held", async () => {
    const f = await factsOn(dropdown(undefined), CASE9, { sel: "#dropdown", value: "1" });
    const s = stateOf(CASE9, f.end);
    assert.equal(s.held, false);
    assert.match(s.why, /not selected/);
    assert.equal(gate(CASE9, f).status, "not_held");
  });

  it("TRAP: nothing chosen at all: not held", async () => {
    const f = await factsOn(dropdown(undefined), CASE9);
    assert.equal(stateOf(CASE9, f.end).held, false);
    assert.equal(gate(CASE9, f, { actionsDone: 0, beforeLast: undefined }).status, "not_held");
  });

  it("TRAP: 'Large' is not held when 'Extra Large' is chosen (an equal label wins over a word match)", async () => {
    const c = card({ kind: "state", target: "Large", value: "selected" } as GoalOutcome, { goal: "Choose Large and check Large is selected", actions: ["choose Large"], tokens: [] });
    const html = `<!doctype html><html lang="en"><body><main><label>Size <select id="s"><option>Small</option><option>Large</option><option>Extra Large</option></select></label></main></body></html>`;
    const f = await factsOn(html, c, { sel: "#s", value: "Extra Large" });
    assert.equal(stateOf(c, f.end).held, false);
    const g = await factsOn(html, c, { sel: "#s", value: "Large" });
    assert.equal(stateOf(c, g.end).held, true);
  });

  it("TRAP: two options alike only by words: nothing read from the select (unmeasured, never held)", async () => {
    const c = card({ kind: "state", target: "Gold", value: "selected" } as GoalOutcome, { goal: "Pick Gold and check Gold is selected", actions: ["pick Gold"], tokens: [] });
    const html = `<!doctype html><html lang="en"><body><main><select id="s"><option>Gold plan</option><option>Gold plus plan</option></select></main></body></html>`;
    const f = await factsOn(html, c, { sel: "#s", value: "Gold plan" });
    assert.deepEqual(f.end!.outcomes[0]!.states, []);
    assert.equal(stateOf(c, f.end).held, undefined);
  });

  it("TRAP: two selects with the target option, one chosen and one not: nothing read, unmeasured", async () => {
    const second = `<select id="other"><option>Option 1</option><option>Option 2</option></select>`;
    const f = await factsOn(dropdown(undefined, second), CASE9, { sel: "#dropdown", value: "2" });
    assert.deepEqual(f.end!.outcomes[0]!.states, []);
    assert.equal(stateOf(CASE9, f.end).held, undefined);
    assert.notEqual(gate(CASE9, f).status, "held");
    // Both chosen alike: read.
    const both = await factsOn(dropdown(undefined, second.replace("<option>Option 2", "<option selected>Option 2")), CASE9, { sel: "#dropdown", value: "2" });
    assert.equal(stateOf(CASE9, both.end).held, true);
  });

  it("TRAP: Option 2 already chosen on the start page: the gate never measures it as the run's", async () => {
    const html = dropdown("2").replace('<option value="2">', '<option value="2" selected>');
    const f = await factsOn(html, CASE9, { sel: "#dropdown", value: "2" });
    assert.equal(stateOf(CASE9, f.start).held, true);
    const g = gate(CASE9, f);
    assert.ok(g.status !== "held" || !g.measured, `a default choice measured as the run's: ${JSON.stringify(g)}`);
    // A card whose action changes something: already held before, so not held.
    const w = card(OPTION2, { effect: "write", actions: ["set the dropdown to Option 2"] });
    assert.equal(gate(w, await factsOn(html, w, { sel: "#dropdown", value: "2" })).status, "not_held");
  });

  it("a select named by its <label>: its own disabled/enabled is read, and its name never stands for an option being selected", async () => {
    const html = `<!doctype html><html lang="en"><body><main><label>Size <select id="s" disabled><option>Small</option><option selected>Medium</option></select></label></main></body></html>`;
    const dis = card({ kind: "state", target: "Size", value: "disabled" } as GoalOutcome, { goal: "Check Size is disabled", actions: [], tokens: [] });
    const f = await factsOn(html, dis);
    assert.equal(stateOf(dis, f.end).held, true);
    const sel = card({ kind: "state", target: "Size", value: "selected" } as GoalOutcome, { goal: "Check Size is selected", actions: [], tokens: [] });
    const g = await factsOn(html, sel);
    assert.equal(stateOf(sel, g.end).held, false);
  });

  it("an unlabelled select is not named by the text of its options", async () => {
    const c = card({ kind: "state", target: "Option 1", value: "enabled" } as GoalOutcome, { goal: "Check Option 1 is enabled", actions: [], tokens: [] });
    const html = `<!doctype html><html lang="en"><body><main><select id="s"><option>Option 1</option><option disabled>Option 2</option></select></main></body></html>`;
    const f = await factsOn(html, c);
    assert.deepEqual(f.end!.outcomes[0]!.states, ["selected", "enabled"]);
    const d = card({ kind: "state", target: "Option 2", value: "enabled" } as GoalOutcome, { goal: "Check Option 2 is enabled", actions: [], tokens: [] });
    assert.equal(stateOf(d, (await factsOn(html, d)).end).held, false);
  });

  it("regression: an ARIA listbox option is still read by aria-selected", async () => {
    const html = `<!doctype html><html lang="en"><body><main><ul role="listbox" aria-label="Elements"><li role="option" aria-selected="true">Neptunium</li><li role="option" aria-selected="false">Plutonium</li></ul></main></body></html>`;
    const nep = card({ kind: "state", target: "Neptunium", value: "selected" } as GoalOutcome, { goal: "Check Neptunium is selected", actions: [], tokens: [] });
    assert.equal(stateOf(nep, (await factsOn(html, nep)).end).held, true);
    const plu = card({ kind: "state", target: "Plutonium", value: "selected" } as GoalOutcome, { goal: "Check Plutonium is selected", actions: [], tokens: [] });
    assert.equal(stateOf(plu, (await factsOn(html, plu)).end).held, false);
  });

  it("TRAP: 'Gift wrap' is not read from a chosen 'No gift wrap' (no match by words alone)", async () => {
    const c = card({ kind: "state", target: "Gift wrap", value: "selected" } as GoalOutcome, { goal: "Choose gift wrap and check Gift wrap is selected", actions: ["choose gift wrap"], tokens: [] });
    const html = `<!doctype html><html lang="en"><body><main><select id="s"><option>Add card</option><option>No gift wrap</option></select></main></body></html>`;
    const f = await factsOn(html, c, { sel: "#s", value: "No gift wrap" });
    assert.deepEqual(f.end!.outcomes[0]!.states, []);
    assert.notEqual(stateOf(c, f.end).held, true);
    assert.notEqual(gate(c, f).status, "held");
    for (const other of ["Without gift wrap", "Not gift wrap", "Extra gift wrap"]) {
      const h = html.replace("No gift wrap", other);
      const g = await factsOn(h, c, { sel: "#s", value: other });
      assert.notEqual(stateOf(c, g.end).held, true, other);
    }
  });

  it("TRAP: an option in a disabled <optgroup>, or in a select inside a disabled <fieldset>, is not enabled", async () => {
    const c = card({ kind: "state", target: "Express", value: "enabled" } as GoalOutcome, { goal: "Check Express is enabled", actions: [], tokens: [] });
    const grp = `<!doctype html><html lang="en"><body><main><select id="s"><option>Standard</option><optgroup label="Fast" disabled><option>Express</option></optgroup></select></main></body></html>`;
    const f = await factsOn(grp, c);
    assert.deepEqual(f.end!.outcomes[0]!.states, ["not selected", "disabled"]);
    assert.equal(stateOf(c, f.end).held, false);
    const fs = `<!doctype html><html lang="en"><body><main><fieldset disabled><select id="s"><option>Standard</option><option>Express</option></select></fieldset></main></body></html>`;
    assert.equal(stateOf(c, (await factsOn(fs, c)).end).held, false);
    const sz = card({ kind: "state", target: "Size", value: "enabled" } as GoalOutcome, { goal: "Check Size is enabled", actions: [], tokens: [] });
    const lab = `<!doctype html><html lang="en"><body><main><fieldset disabled><label>Size <select id="s"><option>Small</option></select></label></fieldset></main></body></html>`;
    assert.equal(stateOf(sz, (await factsOn(lab, sz)).end).held, false);
  });

  it("TRAP: an ARIA option named like the target and not selected beside a native select with it chosen: unmeasured", async () => {
    const aria = (sel: string) => `<ul role="listbox" aria-label="Choices"><li role="option" aria-selected="${sel}">Option 2</li><li role="option" aria-selected="false">Option 3</li></ul>`;
    const f = await factsOn(dropdown(undefined, aria("false")), CASE9, { sel: "#dropdown", value: "2" });
    assert.ok(!f.end!.outcomes[0]!.states!.includes("selected"), JSON.stringify(f.end!.outcomes[0]!.states));
    assert.notEqual(stateOf(CASE9, f.end).held, true);
    assert.notEqual(gate(CASE9, f).status, "held");
    // The reverse: the ARIA option says selected while the native option is not chosen: no "selected" either.
    const r = await factsOn(dropdown(undefined, aria("true")), CASE9, { sel: "#dropdown", value: "1" });
    assert.ok(!r.end!.outcomes[0]!.states!.includes("selected"), JSON.stringify(r.end!.outcomes[0]!.states));
    assert.notEqual(stateOf(CASE9, r.end).held, true);
    // Both agree: held.
    const both = await factsOn(dropdown(undefined, aria("true")), CASE9, { sel: "#dropdown", value: "2" });
    assert.equal(stateOf(CASE9, both.end).held, true);
  });
});
