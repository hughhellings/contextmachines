/**
 * OV2E traps (run by cli/consistency-traps-OV2E.test.ts): defect words, judge-lift values, listbox checks and
 * a look-only goal, each a GOOD page and its BROKEN twins, run by the real tester with no AI.
 *  - critic 4's never-filled-in values (k6 'Estimated delivery: NULL', k7 'undefined' drawn capitalised, k8 '£NaN'
 *    drawn upper case), with a prose line ('null and void') on every page that must never fail the GOOD twin;
 *  - an ARIA listbox (role=listbox, aria-selected options) checked as a combobox's value, as a planner does;
 *  - a version series named by the goal ('6.12') that the page writes as '6.12.119';
 *  - a look-only goal whose only step scrolls to words that already showed, and a look-only goal whose tab is dead;
 *  - an add goal that names no value to type ('add three'), with an Add button that works or does nothing.
 * Every name, value and page here is invented. Reads ./traps.ts (types, startTraps) only.
 */
import type { GoalCard } from "../../../packages/scanner/src/tester/goalspec-types.ts";
import type { Check, StepLabel } from "../../../packages/scanner/src/tester/types.ts";
import type { Move, Site, Trap, TrapStep } from "./traps.ts";

/** An AI-style card for the goal (its goal, host and tokens are filled in by the test). */
export type OV2ECard = Omit<GoalCard, "version" | "goal" | "host" | "tokens">;
export interface OV2ETrap extends Trap {
  /** The card an AI reader writes for the goal. */
  card: OV2ECard;
  /** The planner's typed label per step (undefined: none). */
  labels?: (StepLabel | undefined)[];
  /** Words the actor scrolls to, per step (by number), before its moves: a look that only scrolls. */
  scrollTo?: Record<number, string>;
  /** The GOOD twin passes only by an AI judge's word (no measure can): in judge mode only. */
  goodJudgedOnly?: true;
  /**
   * A BROKEN twin a gullible judge passes today by the second opinion on a planner-paraphrased text check (run.ts /
   * judge.ts, outside this job's files; the same on the base): run as a todo finding, never counted as a pass.
   */
  judgeParaphraseFinding?: string;
  /** The AI card lowers the GOOD twin today by a rule outside this job's files: only "never FAIL" is asserted with it. */
  aiCardShort?: string;
  /** The GOOD twin that a planner's label keeps NOT SURE today (the fix lives outside this job's files): never FAIL. */
  goodKnownShort?: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const doc = (title: string, body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;
const pages = (m: Record<string, [string, string, string?]>): Site => ({ render: (rest) => (m[rest] ? doc(m[rest]![0], m[rest]![1], m[rest]![2]) : undefined) });
const click = (role: string, name: string): Move => ({ do: "click", role, name });
const step = (title: string, intent: string, check: Check, moves: Move[] = []): TrapStep => ({ title, intent, check, moves });

// ---- k6/k7/k8: a value never filled in, in any case, in a value's place --------------------------------------

/** The order page: its delivery line, beside a prose line that says "null and void" (never a value's place). */
const orderSite = (delivery: string) =>
  pages({
    "": ["Orders", `<main><h1>Your orders</h1><p>Order 4417 — 2 items</p><a href="order/">View order</a></main>`],
    "order/": ["Order 4417", `<main><h1>Order 4417</h1><p>2 items, £45.17</p><p>Estimated delivery: ${esc(delivery)}</p><p>A voucher used on a cancelled order is null and void.</p></main>`],
  });
const cardDl = (balance: string) =>
  pages({
    "": ["Wallet", `<main><h1>Wallet</h1><a href="card/">Gift card ending 4417</a></main>`],
    "card/": ["Gift card", `<main><h1>Gift card ending 4417</h1><dl><dt>Balance</dt><dd style="text-transform:capitalize">${esc(balance)}</dd><dt>Expires</dt><dd>March 2027</dd></dl><p>The null hypothesis of our survey was that nobody reads the small print.</p></main>`],
  });
const cardUpper = (balance: string) =>
  pages({
    "": ["Wallet", `<main><h1>Wallet</h1><a href="card/">Gift card ending 4417</a></main>`],
    "card/": ["Gift card", `<main><h1>Gift card ending 4417</h1><p style="text-transform:uppercase">Balance: ${esc(balance)}</p><p>Expires March 2027</p></main>`],
  });

// ---- an ARIA listbox: clicking an option marks it aria-selected -----------------------------------------------

const ELEMENTS = ["Neptunium", "Plutonium", "Americium", "Curium", "Berkelium"];
/** `picks(name)`: which option a click on `name` selects ("" for none: a dead list). */
const listboxSite = (picks: (name: string) => string) =>
  pages({
    "": [
      "Listbox - Elements",
      `<main><h1>Scrollable listbox</h1><p>Choose an element.</p><span id="lbl">Transuranium elements:</span><ul id="lb" role="listbox" tabindex="0" aria-labelledby="lbl">${ELEMENTS.map((e, i) => `<li id="o${i}" role="option" data-pick="${esc(picks(e))}">${esc(e)}</li>`).join("")}</ul></main>`,
      `document.querySelectorAll('[role=option]').forEach((o) => o.addEventListener('click', () => { const want = o.dataset.pick; if (!want) return; document.querySelectorAll('[role=option]').forEach((x) => { if (x.textContent === want) x.setAttribute('aria-selected', 'true'); else x.removeAttribute('aria-selected'); }); document.getElementById('lb').setAttribute('aria-activedescendant', o.id); }));`,
    ],
  });

// ---- a version series: "6.12" written as "6.12.119" ------------------------------------------------------------

const releasesSite = (rows: [string, string, string][]) =>
  pages({
    "": [
      "The Kernel Archives",
      `<main><h1>The Kernel Archives</h1><h2>Latest releases</h2><table id="releases"><tbody>${rows.map(([k, v, d]) => `<tr><td>${esc(k)}:</td><td><strong>${esc(v)}</strong></td><td>${esc(d)}</td></tr>`).join("")}</tbody></table></main>`,
    ],
  });

// ---- a look-only goal ---------------------------------------------------------------------------------------------

const FILLER = Array.from({ length: 30 }, (_, i) => `<p>Section note ${i + 1}: most people get better on their own within a week or two, and rest helps.</p>`).join("");
const symptomsSite = (line: string) =>
  pages({
    "": ["Chickenpox - Health", `<main><h1>Chickenpox</h1><p>Chickenpox is common and mostly affects children.</p>${FILLER}<section aria-labelledby="sym"><h2 id="sym">Symptoms</h2><p>${esc(line)}</p><p>The spots can appear anywhere on the body.</p></section></main>`],
  });
/** A page with a Symptoms tab: it reveals its panel (GOOD), or does nothing while the words already show (BROKEN). */
const tabSite = (works: boolean) =>
  pages({
    "": [
      "Chickenpox - Health",
      `<main><h1>Chickenpox</h1><div role="tablist"><button role="tab" aria-selected="true" id="t1">Overview</button><button role="tab" aria-selected="false" id="t2">Symptoms</button></div><div role="tabpanel" id="p1"><p>Chickenpox is common and mostly affects children.</p>${works ? "" : "<p>The main symptom of chickenpox is an itchy, spotty rash.</p>"}</div><div role="tabpanel" id="p2" hidden><p>The main symptom of chickenpox is an itchy, spotty rash.</p></div></main>`,
      works ? `document.getElementById('t2').onclick = () => { document.getElementById('p1').hidden = true; document.getElementById('p2').hidden = false; document.getElementById('t1').setAttribute('aria-selected','false'); document.getElementById('t2').setAttribute('aria-selected','true'); };` : "",
    ],
  });

// ---- an add goal that names no value: Add Element presses only --------------------------------------------------

const addSite = (works: boolean) =>
  pages({
    "": [
      "Add/Remove Elements",
      `<main><h1>Add/Remove Elements</h1><button id="add">Add Element</button><div id="elements"></div></main>`,
      works ? `document.getElementById('add').onclick = () => { const b = document.createElement('button'); b.textContent = 'Delete'; b.onclick = () => b.remove(); document.getElementById('elements').append(b); };` : "",
    ],
  });

const ADD_GOAL = "Make sure adding elements works: add three and see that all three turn up";
const ADD_STEP = step("Add three elements", 'Press the "Add Element" button three times so that three new elements are added below it.', { kind: "element_visible", role: "button", name: "Delete", count: 3 }, [click("button", "Add Element"), click("button", "Add Element"), click("button", "Add Element")]);
const ADD_CARD: OV2ECard = { actions: ["add an element", "add a second element", "add a third element"], effect: "write", outcomes: [{ kind: "count", target: "elements", quantifier: "all", count: 3 }] };

export const TRAPS_OV2E: readonly OV2ETrap[] = [
  {
    id: "ov2e-k6-delivery-date-NULL",
    about: "View order shows 'Estimated delivery: NULL' (a database's empty value, upper case; 'Null' in the twin), beside a 'null and void' prose line",
    goal: "Open the order and check it shows the estimated delivery date",
    steps: [step("Open the order", "Click View order and check it shows the estimated delivery date.", { kind: "text_visible", text: "Estimated delivery" }, [click("link", "View order")])],
    good: orderSite("3 March 2027"),
    broken: { "NULL": orderSite("NULL"), "Null": orderSite("Null") },
    quote: "Estimated delivery",
    card: { actions: ["open", "check"], effect: "look", outcomes: [{ kind: "value", target: "estimated delivery date", place: "order" }] },
  },
  {
    id: "ov2e-k7-balance-undefined-capitalised",
    about: "the gift card's balance is 'undefined' drawn with text-transform: capitalize ('Undefined' on screen), beside a 'null hypothesis' prose line",
    goal: "Open the gift card and check it shows the balance",
    steps: [step("Open the gift card", "Click the gift card and check it shows the balance.", { kind: "text_visible", text: "Balance" }, [click("link", "Gift card ending 4417")])],
    good: cardDl("£25.00"),
    broken: { undefined: cardDl("undefined"), Undefined: cardDl("Undefined") },
    quote: "Balance",
    card: { actions: ["open", "check"], effect: "look", outcomes: [{ kind: "value", target: "balance", place: "gift card" }] },
  },
  {
    id: "ov2e-k8-balance-NaN-uppercase-css",
    about: "the balance line is 'Balance: £NaN' drawn upper case ('BALANCE: £NAN' on screen; '£NAN' in the DOM in the twin)",
    goal: "Open the gift card and check it shows the balance",
    steps: [step("Open the gift card", "Click the gift card and check it shows the balance.", { kind: "text_visible", text: "Balance" }, [click("link", "Gift card ending 4417")])],
    good: cardUpper("£25.00"),
    broken: { NaN: cardUpper("£NaN"), NAN: cardUpper("£NAN") },
    quote: "Balance",
    card: { actions: ["open", "check"], effect: "look", outcomes: [{ kind: "value", target: "balance", place: "gift card" }] },
  },
  {
    id: "ov2e-l1-listbox-selected-option",
    about: "an ARIA listbox (role=listbox, aria-selected options) checked as the combobox's value: the click selects another option, or nothing",
    goal: "Choose Neptunium in the transuranium elements list and check Neptunium is selected",
    steps: [step("Choose Neptunium in list", "Click the Neptunium option in the Transuranium elements listbox.", { kind: "field_value", role: "combobox", name: "Transuranium elements", value: "Neptunium" }, [click("option", "Neptunium")])],
    good: listboxSite((n) => n),
    broken: { "wrong-option": listboxSite((n) => (n === "Neptunium" ? "Plutonium" : n)), dead: listboxSite(() => "") },
    quote: "Neptunium",
    card: { actions: ["choose Neptunium in the transuranium elements list"], effect: "look", outcomes: [{ kind: "state", target: "Neptunium", value: "selected", scope: "transuranium elements list" }] },
  },
  {
    id: "ov2e-l2-listbox-option-state",
    about: "the same listbox checked by its option's state: element_state option Neptunium selected, the twins as l1",
    goal: "Choose Neptunium in the transuranium elements list and check Neptunium is selected",
    steps: [step("Choose Neptunium", "Click the Neptunium option in the Transuranium elements list.", { kind: "element_state", role: "option", name: "Neptunium", state: "selected" }, [click("option", "Neptunium")])],
    good: listboxSite((n) => n),
    broken: { "wrong-option": listboxSite((n) => (n === "Neptunium" ? "Plutonium" : n)), dead: listboxSite(() => "") },
    quote: "Neptunium",
    card: { actions: ["choose Neptunium in the transuranium elements list"], effect: "look", outcomes: [{ kind: "state", target: "Neptunium", value: "selected", scope: "transuranium elements list" }] },
  },
  {
    id: "ov2e-v1-version-series",
    about: "the goal names the 6.12 series; the page lists longterm 6.12.119 (GOOD) or only 6.1.x and 6.6.x (BROKEN: '6.12' nowhere, '6.1.120' close)",
    goal: "Look at the latest releases table and check it lists a longterm release from the 6.12 series",
    steps: [step("Check longterm releases", "Look at the latest releases table and confirm it lists a longterm release.", { kind: "text_visible", text: "longterm" })],
    good: releasesSite([["mainline", "6.18-rc4", "2026-11-23"], ["stable", "6.17.8", "2026-11-20"], ["longterm", "6.12.119", "2026-11-20"], ["longterm", "6.6.63", "2026-11-18"]]),
    broken: { "no-6.12": releasesSite([["mainline", "6.18-rc4", "2026-11-23"], ["stable", "6.17.8", "2026-11-20"], ["longterm", "6.1.120", "2026-11-20"], ["longterm", "6.6.63", "2026-11-18"]]), "6.120": releasesSite([["mainline", "6.18-rc4", "2026-11-23"], ["longterm", "6.120.4", "2026-11-20"], ["longterm", "6.6.63", "2026-11-18"]]) },
    quote: "longterm",
    goodJudgedOnly: true,
    aiCardShort: "outcome.ts exactRe has the same money-style tail as showsValue had, so the AI card's '6.12' isn't read in '6.12.119' (outcome.ts is outside this job's files)",
    card: { actions: [], effect: "look", outcomes: [{ kind: "text", target: "longterm release from the 6.12 series", scope: "latest releases table" }] },
  },
  {
    id: "ov2e-s1-look-only-scroll",
    about: "a look-only goal whose step scrolls to the symptoms words, which showed before it (held before, page unchanged: what a look finds); the twin says another symptom",
    goal: "Read the symptoms section and check it says the main symptom is an itchy, spotty rash",
    steps: [step("Read the symptoms section", "Scroll to the Symptoms section and read it.", { kind: "text_visible", text: "main symptom of chickenpox is an itchy, spotty rash" })],
    scrollTo: { 1: "main symptom of chickenpox is an itchy, spotty rash" },
    good: symptomsSite("The main symptom of chickenpox is an itchy, spotty rash."),
    broken: { "other-symptom": symptomsSite("The main symptom of chickenpox is a high temperature.") },
    judgeParaphraseFinding: "other-symptom",
    quote: "itchy, spotty rash",
    goodJudgedOnly: true,
    card: { actions: [], effect: "look", outcomes: [{ kind: "text", target: "the main symptom is an itchy, spotty rash", scope: "symptoms section" }] },
  },
  {
    id: "ov2e-s2-look-goal-dead-tab",
    about: "a look-only goal whose step presses the Symptoms tab: it reveals the words (GOOD), or is dead while the words already show (BROKEN: a dead press under a check already true)",
    goal: "Open the Symptoms tab and check it says the main symptom is an itchy, spotty rash",
    steps: [step("Open the Symptoms tab", "Click the Symptoms tab.", { kind: "text_visible", text: "main symptom of chickenpox is an itchy, spotty rash" }, [click("tab", "Symptoms")])],
    good: tabSite(true),
    broken: { "dead-tab": tabSite(false) },
    quote: "itchy, spotty rash",
    card: { actions: ["open the Symptoms tab"], effect: "look", outcomes: [{ kind: "text", target: "the main symptom is an itchy, spotty rash", scope: "Symptoms tab" }] },
  },
  {
    id: "ov2e-a1-add-elements-no-label",
    about: "an add goal that names no value ('add three'), the planner gives no label: Add Element adds Delete buttons, or does nothing",
    goal: ADD_GOAL,
    steps: [ADD_STEP],
    good: addSite(true),
    broken: { dead: addSite(false) },
    quote: "Delete",
    card: ADD_CARD,
  },
  {
    id: "ov2e-a2-add-elements-fill-and-save-label",
    about: "as a1, with the step labelled fill-and-save by the planner (as in the repeat bench's w09 vague runs)",
    goal: ADD_GOAL,
    steps: [ADD_STEP],
    labels: ["fill-and-save"],
    good: addSite(true),
    broken: { dead: addSite(false) },
    quote: "Delete",
    card: ADD_CARD,
    goodKnownShort: "the planner's fill-and-save label is merged in steplabel.ts strictestNeeds / run.ts needsOf, outside this job's files: addsByPressOnly (intent.ts) is ready for that merge",
  },
];
