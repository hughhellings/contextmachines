// One text fold for every check (packages/scanner/src/tester/fold.ts), clean judge quotes (judge.ts pageQuote),
// whole-word matching for short or all-capital words, icon titles and a select's options in the outline (observe.ts),
// and a choice never checked by its option being listed (dropdown.ts).
//   node --test cli/fold.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { allCaps, fold, foldLower, matchFor, nameQuery, textHas, wholeNameQuery, wordsPattern, wordsSource } from "../packages/scanner/src/tester/fold.ts";
import { judgedOutcome, pageQuote } from "../packages/scanner/src/tester/judge.ts";
import { compact, OPTIONS_KEPT, OPTIONS_LEAST, OPTIONS_MAX, optionsListedUnder } from "../packages/scanner/src/tester/observe.ts";
import { optionChoiceProblem, optionListedForChoice } from "../packages/scanner/src/tester/dropdown.ts";
import { cssWordsShown, nameStartsOnScreen, wholeName, wordsOnScreen } from "../packages/scanner/src/tester/check.ts";
import { itemFacts, nativeOptionShown } from "../packages/scanner/src/tester/count-items.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { nativeSelectWords, planProblem } from "../packages/scanner/src/tester/run.ts";

describe("fold: quote and dash shapes alike, nothing else", () => {
  it("apostrophes, double quotes and dashes are one shape each", () => {
    assert.equal(fold("Prestations de l’assurance‑emploi"), "Prestations de l'assurance-emploi");
    assert.equal(fold("“Quoted” — and ‘single’ – ok"), `"Quoted" - and 'single' - ok`);
    assert.equal(fold("a  b\n\tc"), "a b c");
    assert.equal(fold("ﬁle"), "file");
  });
  it("letters, accents and words still differ", () => {
    assert.notEqual(foldLower("l'assurance-emplois"), foldLower("l’assurance-emploi"));
    assert.notEqual(fold("café"), fold("cafe"));
    assert.equal(foldLower("ABC"), "abc");
  });
});

describe("matchFor and textHas: short or all-capital words are whole", () => {
  it("which words are matched whole (case is never kept)", () => {
    assert.equal(matchFor("MIT"), "words");
    assert.equal(matchFor("GPL-3.0"), "words");
    assert.equal(matchFor("EU"), "words");
    assert.equal(matchFor("OK"), "words");
    assert.equal(matchFor("BEST PICTURE"), "words");
    assert.equal(matchFor("Paid"), "words");
    assert.equal(matchFor("1815"), "words");
    assert.equal(matchFor("Order confirmed"), "anywhere");
    assert.equal(matchFor("Prestations"), "anywhere");
    assert.equal(allCaps("A"), false);
    assert.equal(allCaps("USD/EUR"), true);
  });
  it("a short token is never found inside a longer word", () => {
    assert.equal(textHas("Submit your form", "MIT"), false);
    assert.equal(textHas("Europe and Asia", "EU"), false);
    assert.equal(textHas("OKAY", "OK"), false);
    assert.equal(textHas("Unpaid invoices", "Paid"), false);
    assert.equal(textHas("born in 18150", "1815"), false);
  });
  it("whole words still match beside punctuation and in any case for non-capital words", () => {
    assert.equal(textHas("License: MIT", "MIT"), true);
    assert.equal(textHas("USD/EUR rate", "USD"), true);
    assert.equal(textHas("json.dumps() writes", "dumps"), true);
    assert.equal(textHas("PAID in full", "Paid"), true);
    assert.equal(textHas("Born:\n14 March", "Born:"), true);
    assert.equal(textHas("Price £45.17", "£"), true);
    assert.equal(textHas("Release v1.2.3", "v1."), true);
    assert.equal(textHas("Rs. 500", "Rs. 500"), true);
    assert.equal(textHas("ORDER CONFIRMED", "Order confirmed"), true);
  });
  it("how the planner writes a capital word never changes the verdict: OK and Ok are one word", () => {
    assert.equal(textHas("You clicked: Ok", "OK"), true);
    assert.equal(textHas("You clicked: OK", "Ok"), true);
    assert.equal(textHas("Covid-19 rules", "COVID-19"), true);
    assert.equal(textHas("licensed under MIT terms", "mit"), true);
    // whole words still keep a capital token out of a longer word, in any case
    assert.equal(textHas("Submit", "mit"), false);
    assert.equal(textHas("SUBMIT", "MIT"), false);
  });
  it("the pattern only bounds an edge that is a letter or digit", () => {
    assert.equal(wordsPattern("£", "words").source, "£");
    assert.match(wordsPattern("MIT", "words").source, /^\(\?<!/);
  });
  it("words of a script written without spaces are found inside a sentence; other letters still bound them", () => {
    assert.equal(textHas("東京へようこそ", "東京"), true);
    assert.equal(textHas("ยินดีต้อนรับสู่กรุงเทพ", "กรุงเทพ"), true);
    assert.equal(textHas("東京Tokyo駅", "Tokyo"), true);
    assert.equal(textHas("Tokyoites", "Tokyo"), false);
  });
  it("a number: never part of a longer number, nor of one after a point; a unit may follow it", () => {
    assert.equal(textHas("Open 9:00am to 5pm", "9:00"), true);
    assert.equal(textHas("Run 5km today", "5"), true);
    assert.equal(textHas("Price £45.17", "45"), false);
    assert.equal(textHas("Price £45.17", "17"), false);
    assert.equal(textHas("Price £45.17", "£45.17"), true);
    assert.equal(textHas("Paper size A5", "5"), false);
    assert.equal(textHas("1,815 people", "815"), false);
    assert.equal(textHas("Born in 1815.", "1815"), true);
  });
  it("a raised digit (a footnote mark, a power) is never joined to the number before it", () => {
    assert.equal(fold("Price £45¹"), "Price £45");
    assert.equal(textHas("Price £45¹", "£45"), true);
    assert.equal(textHas("Price £45¹", "£451"), false);
    assert.equal(textHas("Area 20 m²", "20 m"), true);
    assert.equal(textHas("H₂O", "H2O"), false);
  });
});

describe("nameQuery: a role query that takes any quote or dash shape", () => {
  it("a name without shapes is passed as it was", () => {
    assert.equal(nameQuery("Sign in"), "Sign in");
    assert.equal(nameQuery("Sign in", true), "Sign in");
  });
  it("a name with shapes takes their twins, and only them", () => {
    const q = nameQuery("Prestations de l'assurance-emploi") as RegExp;
    assert.ok(q.test("Prestations de l’assurance‑emploi"));
    assert.ok(q.test("prestations de l'assurance-emploi"));
    assert.ok(!q.test("Prestations de lassurance emploi"));
    const exact = nameQuery("Rock ’n’ roll", true) as RegExp;
    assert.ok(exact.test("Rock 'n' roll"));
    assert.ok(!exact.test("rock 'n' roll"));
    assert.ok(!exact.test("Rock 'n' roll forever"));
  });
  it("its pattern carries no bare quote mark (a selector would end there)", () => {
    for (const n of [`l'assurance`, `say "hi"`, "a–b"]) assert.doesNotMatch((nameQuery(n) as RegExp).source, /['"]/);
  });
  it("a whole name stays whole", () => {
    assert.ok(wholeNameQuery("Delete").test(" delete "));
    assert.ok(!wholeNameQuery("Delete").test("Delete all"));
    assert.ok(wholeName("Item 1 – new").test("Item 1 - new"));
  });
});

describe("pageQuote: a judge quote as the page's own words", () => {
  it("outline syntax around a quoted name is left off", () => {
    assert.equal(pageQuote(`row "Spotlight 6 2 "`), "Spotlight 6 2");
    assert.equal(pageQuote(`- [e12] heading "Pricing plans"`), "Pricing plans");
    assert.equal(pageQuote(`- [e12] heading "Pricing plans" [level=2]`, `- [e3] heading "Pricing plans" [level=2]`), "Pricing plans");
    assert.equal(pageQuote(`“Spotlight won Best Picture”`), "Spotlight won Best Picture");
    assert.equal(pageQuote(`' Spotlight '`), "Spotlight");
  });
  it("anything else stays as written", () => {
    assert.equal(pageQuote(`he said "hello there"`), `he said "hello there"`);
    assert.equal(pageQuote(`cell "Total": 296`), `cell "Total": 296`);
    assert.equal(pageQuote(`row ""`), `row ""`);
  });
  it("a role word or state the outline doesn't have on that name is the judge's own claim: kept, so the quote isn't the page's", () => {
    const page = `- [e4] checkbox "Email me the weekly newsletter"\n- [e5] button "Dark mode" [pressed=false]\n- [e6] cell "Spotlight 6 2"`;
    assert.equal(pageQuote(`checkbox "Email me the weekly newsletter" [checked]`, page), `checkbox "Email me the weekly newsletter" [checked]`);
    assert.equal(pageQuote(`checkbox "Email me the weekly newsletter" [checked]`), `checkbox "Email me the weekly newsletter" [checked]`);
    assert.equal(pageQuote(`button "Dark mode" [pressed]`, page), `button "Dark mode" [pressed]`);
    assert.equal(pageQuote(`row "Spotlight 6 2"`, page), `row "Spotlight 6 2"`);
    assert.equal(pageQuote(`cell "Spotlight 6 2 "`, page), "Spotlight 6 2");
    assert.equal(pageQuote(`checkbox "Email me the weekly newsletter"`, page), "Email me the weekly newsletter");
    assert.equal(pageQuote(`button "Dark mode" [pressed=false]`, page), "Dark mode");
  });
});

describe("judgedOutcome with clean quotes", () => {
  const outline = `main\n  heading "Prestations de l’assurance-emploi" [level=1]\n  table\n    row "Spotlight 6 2 "\n      cell "Spotlight"\n      cell "6"\n      cell "2"`;
  const holds = (...evidence: string[]) => ({ verdict: "holds", reasoning: "It shows it.", evidence });
  it("a quote with outline syntax is the row's words", () => {
    assert.equal(judgedOutcome(holds(`row "Spotlight 6 2 "`), outline, false).verdict, "holds");
  });
  it("a quote with a straight apostrophe finds the page's curly one", () => {
    assert.equal(judgedOutcome(holds("Prestations de l'assurance-emploi"), outline, false).verdict, "holds");
  });
  it("a quote of words not on the page is still not sure", () => {
    assert.equal(judgedOutcome(holds(`row "Spotlight 6 2 Best Picture"`), outline, false).verdict, "not_sure");
  });
  it("a role word never makes a short quote long", () => {
    assert.equal(judgedOutcome(holds(`cell "6"`), outline, false).verdict, "not_sure");
  });
  it("a role word never makes a quote of the goal's words the page's", () => {
    const r = judgedOutcome(holds(`cell "Spotlight"`), outline, false, { goal: "Check Spotlight is listed" });
    assert.equal(r.verdict, "not_sure");
  });
});

describe("compact: icon titles as words, a select's options kept and capped", () => {
  it("an icon's title inside a list item shows; one its cell already says doesn't repeat", () => {
    const yaml = [`- list [ref=e1]:`, `  - listitem [ref=e2]:`, `    - text: Plan A`, `    - generic "Included"`, `- table [ref=e3]:`, `  - row "Room Best Picture" [ref=e4]:`, `    - cell "Room" [ref=e5]`, `    - cell "Best Picture" [ref=e6]:`, `      - generic "Best Picture"`].join("\n");
    const t = compact(yaml).text;
    assert.match(t, /^\s*Included$/m);
    assert.equal((t.match(/Best Picture/g) ?? []).length, 2);
  });
  it("an icon inside a control adds nothing (the control is named by it)", () => {
    const yaml = [`- button "Delete" [ref=e1]:`, `  - generic "Delete"`, `- link "Home" [ref=e2]:`, `  - generic "House"`].join("\n");
    const t = compact(yaml).text;
    assert.doesNotMatch(t, /House/);
  });
  it("a select's options are listed, at most OPTIONS_MAX, then counted", () => {
    const n = OPTIONS_MAX + 15;
    const yaml = [`- combobox "Country" [ref=e1]:`, ...Array.from({ length: n }, (_, i) => `  - option "Land ${i + 1}"`)].join("\n");
    const t = compact(yaml).text;
    assert.equal((t.match(/option "Land/g) ?? []).length, OPTIONS_MAX);
    assert.match(t, /… 15 more options/);
    assert.equal(optionsListedUnder(t, "e1"), n);
  });
  it("several long selects keep at most OPTIONS_KEPT options in all, each says how many more, and the page's words stay", () => {
    const sel = (ref: string, name: string, k: number) => [`- combobox "${name}" [ref=${ref}]:`, ...Array.from({ length: k }, (_, i) => `  - option "${name} ${i + 1}"`)];
    const words = Array.from({ length: 40 }, (_, i) => `- paragraph: Invented page words line ${i + 1} about the shop`);
    const yaml = [...sel("e1", "Country", 200), ...sel("e2", "Day", 31), ...sel("e3", "Month", 12), ...sel("e4", "Year", 100), ...words].join("\n");
    const t = compact(yaml).text;
    assert.ok((t.match(/^\s*(?:\[e\d+\] )?option "/gm) ?? []).length <= OPTIONS_KEPT + OPTIONS_LEAST * 3, t.slice(0, 400));
    for (const [ref, k] of [["e1", 200], ["e2", 31], ["e4", 100]] as const) assert.equal(optionsListedUnder(t, ref), k, ref);
    assert.match(t, /Invented page words line 40/);
  });
  it("a list cut short says so even when the outline is cut: the more-options line is kept with the options", () => {
    const yaml = [`- combobox "Country" [ref=e1]:`, ...Array.from({ length: 300 }, (_, i) => `  - option "Land ${i + 1}"`), ...Array.from({ length: 2000 }, (_, i) => `- paragraph: Filler words number ${i + 1} on an invented page`)].join("\n");
    const t = compact(yaml).text;
    if (/option "Land 1"/.test(t)) assert.match(t, /… \d+ more options/);
  });
  it("optionsListedUnder counts only the combobox's own options", () => {
    const t = `[e1] combobox "Size"\n  option "S"\n  option "M"\n[e2] button "Go"\n  option "X"`;
    assert.equal(optionsListedUnder(t, "e1"), 2);
    assert.equal(optionsListedUnder(t, "e2"), 0);
    assert.equal(optionsListedUnder(t, "e9"), 0);
  });
  it("the actor's words for a native select's click name what to do instead", () => {
    assert.match(nativeSelectWords("e7"), /use select with e7/);
  });
});

describe("a choice is never checked by its option being listed", () => {
  const step = (title: string, intent: string, name: string) => ({ title, intent, check: { kind: "element_visible" as const, role: "option", name } });
  it("a step that chooses the value it checks as an option", () => {
    assert.equal(optionListedForChoice(step("Choose Two", "Select Two in the dropdown", "Two"), "Choose Two and check it is chosen"), "Two");
    assert.match(optionChoiceProblem([step("Choose Two", "Select Two in the dropdown", "Two")], "Choose Two") ?? "", /element_state/);
    assert.match(planProblem([step("Pick Large", "Pick Large from the list", "Large")], "Pick Large and check it shows") ?? "", /whether or not it is chosen/);
  });
  it("a look at what a dropdown offers is no choice", () => {
    assert.equal(optionListedForChoice(step("Look at the dropdown", "Read the options it offers", "Two"), "Check the dropdown offers One, Two and Three"), undefined);
    assert.equal(planProblem([step("Look at the dropdown", "Read the options it offers", "Two")], "Check the dropdown offers One, Two and Three"), undefined);
  });
});

describe("in the page: the carried folds agree with fold.ts", () => {
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launch();
    page = await browser.newPage();
  });
  after(async () => {
    await browser?.close();
  });
  it("wordsOnScreen and nameStartsOnScreen take any quote or dash shape", async () => {
    await page.setContent(`<p>Prestations de l’assurance‑emploi</p><span>Rock ’n’ roll now</span><p>Submit</p>`);
    assert.equal(await page.evaluate(wordsOnScreen, "Prestations de l'assurance-emploi"), "p");
    assert.equal(await page.evaluate(wordsOnScreen, "Prestations de l'assurance-emplois"), "");
    assert.equal(await page.evaluate(nameStartsOnScreen, "Rock 'n' roll"), "span");
  });
  it("cssWordsShown matches whole words when asked", async () => {
    await page.setContent(`<style>.a::before{content:"Submit"}.b::before{content:"MIT licence"}</style><div class="a"></div><div class="b"></div>`);
    assert.equal(await page.evaluate(cssWordsShown, { text: "MIT", how: "words" as const, ...wordsSource("MIT", "words") }), true);
    await page.setContent(`<style>.a::before{content:"Submit"}</style><div class="a"></div>`);
    assert.equal(await page.evaluate(cssWordsShown, { text: "MIT", how: "words" as const, ...wordsSource("MIT", "words") }), false);
    assert.equal(await page.evaluate(cssWordsShown, "mit"), true);
  });
  it("a native option is shown while its select is; itemFacts says so with its label", async () => {
    await page.setContent(`<select id="s"><option>One</option><option hidden>Ghost</option><optgroup label="G" hidden><option>In group</option></optgroup></select><div hidden><select><option>Far</option></select></div><div role="listbox" style="display:none"><div role="option">Custom</div></div>`);
    const shown = await page.locator("option,[role=option]").evaluateAll(nativeOptionShown);
    assert.deepEqual(shown, [true, false, false, false, false]);
    const facts = await page.locator("#s option").evaluateAll(itemFacts);
    assert.deepEqual(facts.map((f) => [f.text, f.shown, f.native]), [["One", true, true], ["Ghost", false, true], ["In group", false, true]]);
  });
});
