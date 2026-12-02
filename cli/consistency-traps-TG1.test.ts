// TG1: "X is selected" is about which option is chosen, not how it is drawn. A check "the tab Yearly is selected"
// holds on whichever control shows Yearly chosen by its own state (a tab's aria-selected, a toggle button's
// aria-pressed, a radio's or switch's ticked state, an option's selected), named "Yearly" whole or as its leading
// words ("Yearly Save 53%"), never "Pay yearly". A control only styled as chosen, the other option pressed, or a
// pressed "Yearly" in another group while the billing switch's isn't, is never a PASS, whatever role was guessed:
// every chosen check reads every role together by leading-words names only. A chosen "Yearly" is still NOT SURE
// beside an option drawn alike with no state (a link, a plain box), beside another control holding the word that
// says it is off ("Billed yearly"), or standing alone in no set of options (a "Yearly report" toggle).
//   - Pure (check.ts, fold.ts): which checks read any role, the role-free wording, the leading-words name.
//   - In a browser (check.ts verify): GOOD and BROKEN pages for the same check.
//   - The goal card's "Yearly option is selected" (outcome.ts): held on a pressed toggle button only when the step
//     check's own reading (optionChosen) agrees; never beside an unpressed one named alike, a stateless lookalike,
//     nor on one only styled as chosen or only holding the word ("Pay yearly") (both readings, bothEyes).
//   node --test cli/consistency-traps-TG1.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { chosenAnyRole, expected, verify } from "../packages/scanner/src/tester/check.ts";
import { leadingWordsQuery } from "../packages/scanner/src/tester/fold.ts";
import { readCheckWords } from "../packages/scanner/src/tester/viewread.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec.ts";
import { bothEyes, chosenBy, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import type { Check } from "../packages/scanner/src/tester/types.ts";

type StateCheck = Extract<Check, { kind: "element_state" }>;

/** The check the planner wrote on a real run: it guessed a tab, and the site drew a toggle button. */
const YEARLY_TAB: StateCheck = { kind: "element_state", role: "tab", name: "Yearly", state: "selected" };

/** How long a check waits on a trap page: the page is still, so a short wait is enough. */
const WAIT_MS = 300;

describe("which option is chosen, whatever the role guessed (pure)", () => {
  it("a named 'selected' check on a choice control reads any role; a dropdown, a count or another state doesn't", () => {
    assert.equal(chosenAnyRole(YEARLY_TAB), true);
    assert.equal(chosenAnyRole({ ...YEARLY_TAB, role: "button" }), true);
    assert.equal(chosenAnyRole({ ...YEARLY_TAB, role: "radio" }), true);
    assert.equal(chosenAnyRole({ ...YEARLY_TAB, role: "combobox" }), false);
    assert.equal(chosenAnyRole({ ...YEARLY_TAB, role: "link" }), false);
    assert.equal(chosenAnyRole({ ...YEARLY_TAB, name: "" }), false);
    assert.equal(chosenAnyRole({ ...YEARLY_TAB, state: "pressed" }), false);
    assert.equal(chosenAnyRole({ ...YEARLY_TAB, state: "expanded" }), false);
  });
  it("never claims the guessed role is how it is drawn, and reads back to the same check", () => {
    assert.equal(expected(YEARLY_TAB), '"Yearly" is selected, as a tab or any control showing it chosen');
    assert.equal(expected({ ...YEARLY_TAB, role: "option" }), '"Yearly" is selected, as an option or any control showing it chosen');
    for (const role of ["tab", "button", "radio", "option"]) {
      const c = { ...YEARLY_TAB, role };
      const r = readCheckWords(expected(c));
      assert.ok("check" in r, expected(c));
      assert.deepEqual(r.check, c);
    }
    assert.equal(expected({ ...YEARLY_TAB, role: "combobox" }), 'the combobox "Yearly" is selected');
  });
  it("a name's leading whole words only: never a longer word, never words in front", () => {
    const q = leadingWordsQuery("Yearly");
    for (const n of ["Yearly", "yearly", "Yearly Save 53%", "Yearly, 2 months free", "  Yearly (save 20%)"]) assert.equal(q.test(n), true, n);
    for (const n of ["Yearlyish", "Pay yearly", "Half-yearly", "Monthly"]) assert.equal(q.test(n), false, n);
  });
});

describe("the goal card's 'selected' on a chosen control (pure)", () => {
  it("pressed or ticked shows it chosen, unless a control named alike says it is off", () => {
    assert.equal(chosenBy(["pressed", "enabled"]), "pressed");
    assert.equal(chosenBy(["checked", "enabled"]), "checked");
    assert.equal(chosenBy(["pressed", "enabled", "not pressed", "enabled"]), undefined);
    assert.equal(chosenBy(["pressed", "unchecked"]), undefined);
    assert.equal(chosenBy(["enabled"]), undefined);
    assert.equal(chosenBy(["expanded", "enabled"]), undefined);
  });
});

describe("TRAPS: an option chosen, drawn as any control (in a browser)", () => {
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launch();
    page = await browser.newPage();
  });
  after(async () => {
    await page?.close();
    await browser?.close();
  });
  const on = async (html: string, check: StateCheck = YEARLY_TAB) => {
    await page.setContent(`<!doctype html><html><head><style>.on{font-weight:700;background:#111;color:#fff}</style></head><body><h1>Pricing</h1>${html}</body></html>`);
    return verify(page, check, WAIT_MS);
  };
  /** The billing switch drawn as two toggle buttons, Yearly carrying a saving badge, as on a real site. */
  const toggles = (monthly: string, yearly: string) => `<div aria-label="Billing period"><button type="button" ${monthly}>Monthly</button><button type="button" ${yearly}>Yearly <span>Save 53%</span></button></div>`;

  it("GOOD: a toggle button 'Yearly Save 53%' with aria-pressed=true passes the tab check", async () => {
    const r = await on(toggles('aria-pressed="false"', 'aria-pressed="true" class="on"'));
    assert.equal(r.ok, true, r.found);
    assert.match(r.found, /drawn as a button, not a tab/);
  });
  it("GOOD: a ticked radio 'Yearly' passes", async () => {
    const r = await on(`<fieldset><legend>Billing</legend><label><input type="radio" name="b"> Monthly</label><label><input type="radio" name="b" checked> Yearly</label></fieldset>`);
    assert.equal(r.ok, true, r.found);
  });
  it("GOOD: a real tab 'Yearly' with aria-selected=true passes as before", async () => {
    const r = await on(`<div role="tablist"><button role="tab" aria-selected="false">Monthly</button><button role="tab" aria-selected="true">Yearly</button></div>`);
    assert.equal(r.ok, true, r.found);
  });
  it("GOOD: a button check reads a toggle button's aria-pressed as selected", async () => {
    const r = await on(toggles('aria-pressed="false"', 'aria-pressed="true"'), { ...YEARLY_TAB, role: "button" });
    assert.equal(r.ok, true, r.found);
  });
  it("BROKEN: Monthly pressed while the check asks Yearly is a FAIL", async () => {
    const r = await on(toggles('aria-pressed="true" class="on"', 'aria-pressed="false"'));
    assert.equal(r.ok, false);
    assert.equal(r.unsure, undefined);
    assert.match(r.found, /not selected/);
  });
  it("BROKEN: a Yearly button only styled as chosen (bold, dark), no pressed state, is a FAIL", async () => {
    const r = await on(toggles("", 'class="on"'));
    assert.equal(r.ok, false);
    assert.match(r.found, /says nothing of being selected/);
  });
  it("BROKEN: 'Yearly' pressed in a filter group while the billing switch's Yearly isn't is never a PASS", async () => {
    const filter = `<div aria-label="Report filter"><button type="button" aria-pressed="false">Weekly</button><button type="button" aria-pressed="true">Yearly</button></div>`;
    const r = await on(filter + toggles('aria-pressed="true"', 'aria-pressed="false"'));
    assert.equal(r.ok, false, r.found);
  });
  it("BROKEN: 'Pay yearly' pressed is not an option named Yearly: a FAIL", async () => {
    const r = await on(`<button type="button" aria-pressed="true">Pay yearly</button>`);
    assert.equal(r.ok, false, r.found);
  });
  /** The card of a real run: "see the Yearly option shown as selected" on the Pricing page. */
  const CARD = { version: 1, goal: "Open the Pricing page from the home page, switch the billing view from Monthly to Yearly, and see the Yearly option shown as selected.", host: "127.0.0.1", actions: ["switch the billing view from Monthly to Yearly"], effect: "look", outcomes: [{ kind: "state", target: "Yearly option", value: "selected" }], tokens: [] } as unknown as GoalCard;
  const cardOn = async (html: string) => {
    await page.setContent(`<!doctype html><html lang="en"><head><title>Pricing</title><style>.on{font-weight:700}</style></head><body><main><h1>Pricing</h1>${html}</main></body></html>`);
    return bothEyes(CARD.outcomes[0]!, await readCardFacts(page, CARD), 0, CARD);
  };
  it("GOOD card: the Yearly toggle button pressed holds the card's 'selected'", async () => {
    const s = await cardOn(toggles('aria-pressed="false"', 'aria-pressed="true"'));
    assert.equal(s.held, true, s.why);
  });
  it("BROKEN card: Monthly pressed, or Yearly only styled bold, never holds", async () => {
    assert.notEqual((await cardOn(toggles('aria-pressed="true"', 'aria-pressed="false"'))).held, true);
    assert.notEqual((await cardOn(toggles("", 'class="on"'))).held, true);
  });
  it("BROKEN card: a pressed 'Yearly' filter beside the billing switch's unpressed Yearly never holds", async () => {
    const filter = `<div aria-label="Report filter"><button type="button" aria-pressed="true">Yearly</button></div>`;
    assert.notEqual((await cardOn(filter + toggles('aria-pressed="true"', 'aria-pressed="false"'))).held, true);
  });
  /** A "Yearly" filter pressed in its own group (a report's period), not the billing switch. */
  const FILTER = `<div aria-label="Report filter"><button type="button" aria-pressed="false">Weekly</button><button type="button" aria-pressed="true">Yearly</button></div>`;
  /** The billing switch drawn with no state at all: links (Monthly styled and aria-current), or plain boxes. */
  const LINKS = `<nav aria-label="Billing"><a href="#m" class="on" aria-current="true">Monthly</a> <a href="#y">Yearly</a></nav>`;
  const BOXES = `<div class="seg"><div class="on">Monthly</div><div>Yearly</div></div>`;
  /** The billing switch as two buttons with no pressed state, Monthly only styled as chosen. */
  const STATELESS = `<div><button type="button" class="on">Monthly</button><button type="button">Yearly</button></div>`;
  const RADIOS = `<fieldset><legend>Billing</legend><label><input type="radio" name="b" checked> Monthly</label><label><input type="radio" name="b"> Yearly</label></fieldset>`;
  const SELECT = `<label>Period <select><option>Monthly</option><option selected>Yearly</option></select></label>`;
  const notPass = (r: { ok: boolean; found: string }) => assert.equal(r.ok, false, r.found);
  const notSure = (r: { ok: boolean; found: string; unsure?: true }) => {
    assert.equal(r.ok, false, r.found);
    assert.equal(r.unsure, true, r.found);
  };

  it("BROKEN: a button check, the filter's Yearly pressed beside the billing switch's unpressed Yearly, is a FAIL (the right role guessed)", async () => {
    notPass(await on(FILTER + toggles('aria-pressed="true"', 'aria-pressed="false"'), { ...YEARLY_TAB, role: "button" }));
  });
  it("BROKEN: a button check, the filter's Yearly pressed beside the billing radio's unticked Yearly, is a FAIL", async () => {
    notPass(await on(FILTER + RADIOS, { ...YEARLY_TAB, role: "button" }));
  });
  it("BROKEN: a radio check, a ticked Yearly radio in a Period fieldset beside the billing switch's unpressed Yearly, is a FAIL", async () => {
    const period = `<fieldset><legend>Period</legend><label><input type="radio" name="p" checked> Yearly</label></fieldset>`;
    notPass(await on(period + toggles('aria-pressed="true"', 'aria-pressed="false"'), { ...YEARLY_TAB, role: "radio" }));
  });
  it("BROKEN: a button check, only a pressed 'Pay yearly' (the billing options links), is a FAIL", async () => {
    notPass(await on(`<button type="button" aria-pressed="true">Pay yearly</button>` + LINKS, { ...YEARLY_TAB, role: "button" }));
  });
  it("BROKEN: the filter's Yearly pressed while the billing options are links is NOT SURE, never a PASS", async () => {
    notSure(await on(FILTER + LINKS));
  });
  it("BROKEN: the filter's Yearly pressed while the billing options are plain boxes is NOT SURE", async () => {
    notSure(await on(FILTER + BOXES));
  });
  it("BROKEN: the filter's Yearly pressed beside an unpressed 'Billed yearly' toggle is NOT SURE", async () => {
    notSure(await on(FILTER + `<div><button type="button" aria-pressed="true">Billed monthly</button><button type="button" aria-pressed="false">Billed yearly</button></div>`));
  });
  it("BROKEN: a pressed 'Yearly report' toggle beside billing boxes is never a PASS; alone it is NOT SURE", async () => {
    notSure(await on(`<button type="button" aria-pressed="true">Yearly report</button>` + BOXES));
    notSure(await on(`<button type="button" aria-pressed="true">Yearly report</button>`));
  });
  it("BROKEN: a ticked 'Yearly' filter tick box beside billing boxes is NOT SURE", async () => {
    notSure(await on(`<aside><label><input type="checkbox" checked> Yearly</label><label><input type="checkbox"> Weekly</label></aside>` + BOXES));
  });
  it("BROKEN: a Period select set to Yearly beside billing boxes is NOT SURE", async () => {
    notSure(await on(SELECT + BOXES));
  });
  it("GOOD: a pressed Yearly that is also aria-disabled (the current choice, locked) passes in its set; alone it is NOT SURE", async () => {
    const r = await on(toggles('aria-pressed="false"', 'aria-pressed="true" aria-disabled="true"'));
    assert.equal(r.ok, true, r.found);
    notSure(await on(`<button type="button" aria-pressed="true" aria-disabled="true">Yearly</button>`));
  });
  it("GOOD: a price note 'billed yearly' and a 'Pay yearly' button with no state never stop the pressed Yearly passing", async () => {
    const r = await on(toggles('aria-pressed="false"', 'aria-pressed="true"') + `<p>$8 a month, <span>billed yearly</span></p><button type="button">Pay yearly</button>`);
    assert.equal(r.ok, true, r.found);
  });
  it("BROKEN card: the filter's Yearly pressed beside stateless billing buttons, links or boxes never holds", async () => {
    for (const billing of [STATELESS, LINKS, BOXES]) assert.notEqual((await cardOn(FILTER + billing)).held, true, billing);
  });
  it("BROKEN card: a pressed 'Yearly report' or 'Pay yearly' beside billing boxes never holds", async () => {
    assert.notEqual((await cardOn(`<button type="button" aria-pressed="true">Yearly report</button>` + BOXES)).held, true);
    assert.notEqual((await cardOn(`<button type="button" aria-pressed="true">Pay yearly</button>` + BOXES)).held, true);
  });
  it("BROKEN: a part-ticked (mixed) checkbox 'Yearly' isn't selected", async () => {
    const r = await on(`<div role="checkbox" aria-checked="mixed" tabindex="0">Yearly</div>`);
    assert.equal(r.ok, false, r.found);
  });
});
