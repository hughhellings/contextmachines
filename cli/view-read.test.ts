// The readable view read back by code: every check kind reads back to itself, a line whose words are unchanged
// keeps its check exactly (hidden fields too), a one-line edit changes only that line, and a line that can't be
// read is refused with nearby wordings that can (never a judged check without "judged:").
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nearestWordings, passesWhenWords, readCheckWords, readView, stepsOfView, viewSteps, VIEW_FORMAT } from "../packages/scanner/src/tester/viewread.ts";
import { ELEMENT_STATES, TEXT_FORMATS, type Check, type PlannedStep } from "../packages/scanner/src/tester/types.ts";

/** Checks whose every field the words say: each must read back to itself. */
const VISIBLE: Check[] = [
  { kind: "text_visible", text: "Thanks, we got your message" },
  { kind: "text_visible", text: "Free shipping", inView: true },
  { kind: "text_visible", text: "She said \"hi\" twice" },
  { kind: "url_contains", text: "/checkout?step=2" },
  { kind: "title_contains", text: "Pricing | Shop" },
  { kind: "element_visible", role: "button", name: "Add to cart" },
  { kind: "element_visible", role: "dialog", name: "" },
  { kind: "element_visible", role: "link", name: "Docs", inView: true },
  { kind: "element_visible", role: "button", name: "Delete", count: 1 },
  { kind: "element_visible", role: "button", name: "Delete", count: 3 },
  { kind: "element_visible", role: "checkbox", name: "Pears", count: 2 },
  { kind: "element_visible", role: "listitem", name: "pears", count: 1, only: true },
  { kind: "element_visible", role: "switch", name: "Dark", count: 4 },
  ...ELEMENT_STATES.map((state): Check => ({ kind: "element_state", role: "checkbox", name: "I agree", state })),
  { kind: "element_state", role: "checkbox", name: "", state: "checked", count: 2 },
  { kind: "element_state", role: "radio", name: "", state: "unchecked", count: 1 },
  { kind: "element_state", role: "switch", name: "", state: "enabled" },
  { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" },
  { kind: "field_value", role: "combobox", name: "Country", value: "United Kingdom" },
  { kind: "field_value", role: "spinbutton", name: "", value: "3" },
  { kind: "field_value", role: "textbox", name: "Email", value: "{email}" },
  { kind: "password_gone" },
  { kind: "signed_in" },
  { kind: "signed_in", left: "/login" },
  { kind: "signed_in", text: "Welcome back" },
  { kind: "signed_in", url: "/dashboard" },
  { kind: "signed_in", left: "/sign-in", text: "My account" },
  { kind: "video_playing" },
  { kind: "video_paused" },
  { kind: "judged", claim: "the total is right" },
  { kind: "judged", claim: "the chart shows three bars [beta]" },
  { kind: "download_contains", text: "invoice-2026" },
  ...TEXT_FORMATS.map((format): Check => ({ kind: "text_formatted", text: "hello world", format })),
  { kind: "every_item", mode: "every", text: "longterm" },
  { kind: "every_item", mode: "every", text: "In stock", within: "Results" },
  { kind: "every_item", mode: "every", price: true },
  { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 20, currency: "£" } },
  { kind: "every_item", mode: "every", price: true, bound: { op: "<=", value: 19.99, currency: "$" } },
  { kind: "every_item", mode: "every", price: true, bound: { op: ">", value: 5, currency: "€" } },
  { kind: "every_item", mode: "every", price: true, bound: { op: ">=", value: 100, currency: "¥" }, within: "Plans" },
  { kind: "every_item", mode: "every", role: "link", name: "edit" },
  { kind: "every_item", mode: "only", role: "button", name: "Remove", within: "Cart" },
  { kind: "every_item", mode: "none", text: "Sold out" },
  { kind: "every_item", mode: "none", role: "button", name: "Delete" },
  { kind: "every_item", mode: "none", price: true, within: "Free plans" },
  { kind: "none" },
];

/** Checks with a field the words never say: they come back only through the unchanged-line rule. */
const HIDDEN: { name: string; check: Check }[] = [
  { name: "element_visible ownRole", check: { kind: "element_visible", role: "button", name: "Save", ownRole: true } },
  { name: "every_item about", check: { kind: "every_item", mode: "every", text: "paid", about: "invoice" } },
  { name: "every_item scope", check: { kind: "every_item", mode: "every", text: "paid", scope: "Orders" } },
  { name: "every_item soft", check: { kind: "every_item", mode: "none", text: "error", soft: true } },
  { name: "every_item named", check: { kind: "every_item", mode: "every", price: true, named: true } },
  { name: "every_item only with words", check: { kind: "every_item", mode: "only", text: "Vegan" } },
  { name: "signed_in url beside text", check: { kind: "signed_in", text: "Hi Robin", url: "/home" } },
];

const step = (intent: string, check: Check, also?: Check[]): PlannedStep => ({ title: intent.slice(0, 30), intent, check, ...(also ? { also } : {}) });

describe("check words read back to the same check", () => {
  for (const c of VISIBLE) {
    it(`${c.kind}: ${passesWhenWords(c)}`, () => {
      const r = readCheckWords(passesWhenWords(c));
      assert.ok("check" in r, `refused: ${"why" in r ? r.why : ""}`);
      assert.deepEqual(r.check, c);
    });
  }
  it("covers every check kind", () => {
    const kinds = new Set([...VISIBLE, ...HIDDEN.map((h) => h.check)].map((c) => c.kind));
    for (const k of ["text_visible", "url_contains", "element_visible", "element_state", "field_value", "title_contains", "password_gone", "signed_in", "video_playing", "video_paused", "judged", "download_contains", "text_formatted", "every_item", "none"]) assert.ok(kinds.has(k as Check["kind"]), k);
  });
  it("case and spaces outside quotes don't matter; inside quotes they do", () => {
    assert.deepEqual(readCheckWords('The   PAGE shows "Order placed"'), { check: { kind: "text_visible", text: "Order placed" } });
    assert.deepEqual(readCheckWords('the page shows "order PLACED"'), { check: { kind: "text_visible", text: "order PLACED" } });
    assert.deepEqual(readCheckWords('the TEXTBOX "Name"  holds "Ann"'), { check: { kind: "field_value", role: "textbox", name: "Name", value: "Ann" } });
  });
  it("reads a few plain alternatives a person may write", () => {
    assert.deepEqual(readCheckWords('the checkbox "Terms" is ticked'), { check: { kind: "element_state", role: "checkbox", name: "Terms", state: "checked" } });
    assert.deepEqual(readCheckWords('the button "Menu" is open'), { check: { kind: "element_state", role: "button", name: "Menu", state: "expanded" } });
    assert.deepEqual(readCheckWords('exactly three buttons named "Delete" are visible'), { check: { kind: "element_visible", role: "button", name: "Delete", count: 3 } });
    assert.deepEqual(readCheckWords("the textbox \"Email\" holds {email}"), { check: { kind: "field_value", role: "textbox", name: "Email", value: "{email}" } });
    assert.deepEqual(readCheckWords('an AI judges: "the total is right"'), { check: { kind: "judged", claim: "the total is right" } });
  });
});

describe("the unchanged-line rule keeps hidden fields (and the view now says them)", () => {
  for (const h of HIDDEN) {
    it(h.name, () => {
      const words = passesWhenWords(h.check);
      const r = readCheckWords(words);
      // The view says the field in words (viewread.ts detailWords), so read fresh it is read back too.
      assert.deepEqual("check" in r ? r.check : r, h.check);
      const steps = [step("look at the list", h.check)];
      const read = readView(viewSteps(steps), steps);
      assert.ok(read.ok, JSON.stringify(read.refusals));
      assert.equal(read.steps[0]!.check.kept, true);
      assert.deepEqual(read.steps[0]!.check.check, h.check);
      assert.deepEqual(stepsOfView(read, steps), steps);
    });
  }
  it("a changed line is read from its words, not kept", () => {
    const c: Check = { kind: "element_visible", role: "button", name: "Save", ownRole: true };
    const steps = [step("save it", c)];
    const read = readView(viewSteps(steps).replace('"Save"', '"Save draft"'), steps);
    assert.ok(read.ok);
    assert.equal(read.steps[0]!.check.kept, false);
    assert.deepEqual(read.steps[0]!.check.check, { kind: "element_visible", role: "button", name: "Save draft", ownRole: true }, "its words still say only a real button");
  });
  it("a changed case inside quotes is a change", () => {
    const steps = [step("look", { kind: "every_item", mode: "every", text: "paid", about: "invoice" })];
    const read = readView(viewSteps(steps).replace('"paid"', '"Paid"'), steps);
    assert.equal(read.steps[0]!.check.kept, false);
  });
  it("a changed case outside quotes is not a change", () => {
    const c: Check = { kind: "element_visible", role: "button", name: "Save", ownRole: true };
    const steps = [step("save it", c)];
    const read = readView(viewSteps(steps).replace("is visible", "IS   Visible"), steps);
    assert.equal(read.steps[0]!.check.kept, true);
    assert.deepEqual(read.steps[0]!.check.check, c);
  });
  it("without the test's steps, nothing is kept, and the words alone give the same check", () => {
    const steps = [step("save it", { kind: "element_visible", role: "button", name: "Save", ownRole: true })];
    const read = readView(viewSteps(steps));
    assert.equal(read.steps[0]!.check.kept, false);
    assert.deepEqual(read.steps[0]!.check.check, { kind: "element_visible", role: "button", name: "Save", ownRole: true });
  });
});

describe("a whole view round-trips", () => {
  const all: PlannedStep[] = [...VISIBLE, ...HIDDEN.map((h) => h.check)].map((c, i) => step(`do thing ${i}`, c));
  it("every fixture step, unchanged, reads back to the same steps", () => {
    const read = readView(viewSteps(all), all);
    assert.ok(read.ok, JSON.stringify(read.refusals.slice(0, 3)));
    assert.ok(read.steps.every((s) => s.check.kept));
    assert.deepEqual(stepsOfView(read, all), all);
  });
  it("steps with and: lines, check-only steps and empty also lists", () => {
    const steps: (PlannedStep & { assert?: true })[] = [
      { title: "Add", intent: "press Add to cart", check: { kind: "text_visible", text: "Added" }, also: [{ kind: "element_visible", role: "link", name: "Cart (1)" }, { kind: "url_contains", text: "/cart" }], does: "press" },
      { title: "Look", intent: "look at the cart", check: { kind: "text_visible", text: "Total" }, assert: true },
      { title: "Go", intent: "go on", check: { kind: "none" }, also: [] },
    ];
    const read = readView(viewSteps(steps), steps);
    assert.ok(read.ok, JSON.stringify(read.refusals));
    assert.deepEqual(stepsOfView(read, steps), steps);
  });
  it("reads the full view: header, outcomes, tags, ticks and a bare placeholder", () => {
    const view = [
      "Test:  contact-form-sends            id 91be04c2",
      "Site:  https://shop.example/contact",
      'Goal:  fill the contact form and send it, it says "Thanks, we got your message"',
      "Note:  this test changes the site",
      "",
      "This test passes when:",
      '  a. the page shows "Thanks, we got your message"        <- step 3   [measured]',
      "  (and the site still shows it after a reload)                       [measured]",
      "",
      '1. Do: type "Test Visitor" in the Name box',
      '   Passes when: the textbox "Name" holds "Test Visitor"              [measured]',
      "✓ 2. Do: type {email} in the Email box",
      '   Passes when: the textbox "Email" holds {email}                    [measured]',
      "3. ✗ Do: press the Send button",
      '   Passes when: the page shows "Thanks, we got your message"         [measured]',
    ].join("\n");
    const read = readView(view);
    assert.ok(read.ok, JSON.stringify(read.refusals));
    assert.equal(read.header.name, "contact-form-sends");
    assert.equal(read.header.id, "91be04c2");
    assert.equal(read.header.site, "https://shop.example/contact");
    assert.equal(read.header.goal, 'fill the contact form and send it, it says "Thanks, we got your message"');
    assert.equal(read.outcomes.length, 2);
    assert.deepEqual(
      read.steps.map((s) => [s.do, s.check.check]),
      [
        ['type "Test Visitor" in the Name box', { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }],
        ["type {email} in the Email box", { kind: "field_value", role: "textbox", name: "Email", value: "{email}" }],
        ["press the Send button", { kind: "text_visible", text: "Thanks, we got your message" }],
      ],
    );
  });
  it("a judged line reads as judged only with judged:, tag or not", () => {
    const read = readView("1. Do: open the basket\n   Passes when: judged: the total is right   [judged by AI]");
    assert.deepEqual(read.steps[0]!.check.check, { kind: "judged", claim: "the total is right" });
    const bare = readView("1. Do: open the basket\n   Passes when: the total is right   [judged by AI]");
    assert.equal(bare.ok, false);
    assert.equal(bare.steps.length, 0);
    assert.ok(bare.refusals[0]!.suggestions.length > 0);
  });
  it("only the format's own tags are dropped", () => {
    const read = readView("1. Do: look\n   Passes when: judged: the badge says [beta]");
    assert.deepEqual(read.steps[0]!.check.check, { kind: "judged", claim: "the badge says [beta]" });
  });
});

describe("an edit to one line changes only that line", () => {
  const steps: PlannedStep[] = [
    step("open the form", { kind: "element_visible", role: "textbox", name: "Name", ownRole: true }),
    step("type the name", { kind: "field_value", role: "textbox", name: "Name", value: "Ann" }),
    step("press Send", { kind: "text_visible", text: "Thanks" }, [{ kind: "every_item", mode: "every", text: "sent", scope: "Messages" }]),
  ];
  const view = viewSteps(steps);
  it("tightening a quote", () => {
    const read = readView(view.replace('"Thanks"', '"Thanks, we got your message"'), steps);
    assert.ok(read.ok);
    const out = stepsOfView(read, steps);
    assert.deepEqual(out[0], steps[0]);
    assert.deepEqual(out[1], steps[1]);
    assert.deepEqual(out[2]!.check, { kind: "text_visible", text: "Thanks, we got your message" });
    assert.deepEqual(out[2]!.also, steps[2]!.also, "the unchanged and: line keeps its scope");
    assert.deepEqual(read.steps.map((s) => [s.check.kept, ...s.also.map((a) => a.kept)]), [[true], [true], [false, true]]);
  });
  it("rewording a Do line keeps its unchanged check", () => {
    const read = readView(view.replace("Do: open the form", "Do: open the contact form"), steps);
    assert.ok(read.ok);
    assert.equal(read.steps[0]!.from, 0);
    assert.deepEqual(read.steps[0]!.check.check, steps[0]!.check);
    const out = stepsOfView(read, steps);
    assert.equal(out[0]!.intent, "open the contact form");
  });
  it("inserting a step keeps the others' checks", () => {
    const lines = view.split("\n");
    lines.splice(2, 0, "2. Do: wait", "   Passes when: nothing to measure");
    const read = readView(lines.join("\n"), steps);
    assert.ok(read.ok, JSON.stringify(read.refusals));
    assert.deepEqual(read.steps.map((s) => s.from), [0, undefined, 1, 2]);
    assert.deepEqual(read.steps[0]!.check.check, steps[0]!.check);
    assert.deepEqual(read.steps[3]!.also[0]!.check, steps[2]!.also![0]);
  });
  it("deleting an and: line removes only it", () => {
    const read = readView(view.split("\n").filter((l) => !l.includes("and:")).join("\n"), steps);
    assert.ok(read.ok);
    assert.deepEqual(read.steps[2]!.also, []);
    assert.equal(stepsOfView(read, steps)[2]!.also, undefined);
  });
  it("a repeated Do line matches by its repeat", () => {
    const rep: PlannedStep[] = [step("press Next", { kind: "element_visible", role: "button", name: "Next", ownRole: true }), step("press Next", { kind: "element_visible", role: "button", name: "Finish", ownRole: true })];
    const read = readView(viewSteps(rep), rep);
    assert.deepEqual(read.steps.map((s) => s.from), [0, 1]);
    assert.deepEqual(stepsOfView(read, rep), rep);
  });
});

describe("lines that can't be read are refused, with wordings that can", () => {
  const refusedAt = (view: string) => {
    const read = readView(view);
    assert.equal(read.ok, false);
    assert.equal(read.steps.length, 0);
    return read.refusals;
  };
  const allReadable = (s: string[]) => {
    for (const w of s) {
      const r = readCheckWords(w);
      assert.ok("check" in r, w);
      assert.notEqual(r.check.kind, "judged");
    }
  };
  it("words that fit no check", () => {
    const [r] = refusedAt('1. Do: open the cart\n   Passes when: the cart says "Empty"');
    assert.equal(r!.line, 2);
    assert.ok(r!.suggestions.length >= 1 && r!.suggestions.length <= 3);
    assert.ok(r!.suggestions.includes('the page shows "Empty"'));
    allReadable(r!.suggestions);
  });
  it("curly quotes", () => {
    const [r] = refusedAt("1. Do: open\n   Passes when: the page shows “Order placed”");
    assert.equal(r!.suggestions[0], 'the page shows "Order placed"');
    allReadable(r!.suggestions);
  });
  it("an unknown state, with the role and name kept in the wordings", () => {
    const [r] = refusedAt('1. Do: tick it\n   Passes when: the checkbox "Terms" is on');
    assert.ok(r!.suggestions.some((s) => s.startsWith('the checkbox "Terms" is')), r!.suggestions.join(" | "));
    allReadable(r!.suggestions);
  });
  it("an unknown format, an unknown field role, empty quotes, zero", () => {
    refusedAt('1. Do: x\n   Passes when: exactly "hi" is shiny on the page');
    refusedAt('1. Do: x\n   Passes when: the button "Go" holds "1"');
    refusedAt('1. Do: x\n   Passes when: the page shows ""');
    refusedAt('1. Do: x\n   Passes when: the page shows " padded"');
    refusedAt('1. Do: x\n   Passes when: exactly 0 buttons named "A" are visible');
  });
  it("a price limit where none is read, and a currency it can't read", () => {
    refusedAt('1. Do: x\n   Passes when: no item in the list or table shows a price under £20');
    refusedAt('1. Do: x\n   Passes when: every item in the list or table shows a price under USD20 (at least one item, each read by its own shown words)');
  });
  it("a judged claim over 200 characters, or none", () => {
    refusedAt(`1. Do: x\n   Passes when: judged: ${"a".repeat(201)}`);
    refusedAt("1. Do: x\n   Passes when: judged:");
  });
  it("judged or nothing on an and: line", () => {
    refusedAt('1. Do: x\n   Passes when: the page shows "A"\n   and: judged: it looks right');
    refusedAt('1. Do: x\n   Passes when: the page shows "A"\n   and: nothing to measure');
  });
  it("a step with no Passes when, two of them, and: before it", () => {
    refusedAt("1. Do: x\n2. Do: y\n   Passes when: nothing to measure");
    refusedAt('1. Do: x\n   Passes when: the page shows "A"\n   Passes when: the page shows "B"');
    refusedAt('1. Do: x\n   and: the page shows "A"\n   Passes when: the page shows "B"');
  });
  it("a check line outside a step, a stray line, an empty Do, no steps", () => {
    refusedAt('This test passes when:\n   Passes when: the page shows "A"\n1. Do: x\n   Passes when: nothing to measure');
    refusedAt("just some words\n1. Do: x\n   Passes when: nothing to measure");
    refusedAt('1. Do: x\n   Passes when: nothing to measure\nmake sure it works');
    refusedAt("1. Do:\n   Passes when: nothing to measure");
    refusedAt("Goal: something");
  });
  it("a refusal carries every unreadable line, not only the first", () => {
    const rs = refusedAt('1. Do: x\n   Passes when: it works\n2. Do: y\n   Passes when: it really works');
    assert.deepEqual(rs.map((r) => r.line), [2, 4]);
  });
  it("wordings are built by code, readable, measured, at most three", () => {
    for (const w of ['the "Save" button shows', "Order placed", 'field "Name" is "Ann"', "3 items in the basket", "the heading is bold", '‘Done’ appears']) {
      const s = nearestWordings(w);
      assert.ok(s.length >= 1 && s.length <= 3, w);
      allReadable(s);
    }
  });
  it("the format's labels are the reader's", () => {
    assert.equal(VIEW_FORMAT.passesLabel, "Passes when:");
    assert.equal(VIEW_FORMAT.judgedPrefix, "judged:");
  });
});

describe("saved tests in bulk", () => {
  it("a saved step with actions round-trips, actions aside", async () => {
    const { viewRoundTrip } = await import("../packages/scanner/src/tester/viewread.ts");
    const saved = [{ ...step("press Go", { kind: "element_visible", role: "button", name: "Go", ownRole: true }), actions: [{ type: "click" }] }];
    assert.equal(viewRoundTrip(saved as PlannedStep[]), undefined);
  });
  // Point CM_VIEW_CORPUS at a folder of saved tests (contextmachines/tests) to check every one.
  const dir = process.env.CM_VIEW_CORPUS;
  it("every saved test under CM_VIEW_CORPUS", { skip: !dir }, async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { viewRoundTrip } = await import("../packages/scanner/src/tester/viewread.ts");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (e.endsWith(".json")) files.push(p);
      }
    };
    walk(dir!);
    const bad: string[] = [];
    for (const f of files) {
      let t: { steps?: PlannedStep[] };
      try {
        t = JSON.parse(readFileSync(f, "utf8"));
      } catch {
        continue;
      }
      if (!Array.isArray(t.steps)) continue;
      const p = viewRoundTrip(t.steps);
      if (p) bad.push(`${f}: ${p}`);
    }
    assert.deepEqual(bad, []);
  });
});

describe("the renderer's marks, tags and notes are ignored (review fixes)", () => {
  const steps: PlannedStep[] = [
    { title: "Open the menu", intent: "open the menu", check: { kind: "none" } },
    { title: "Press Save", intent: "press Save", check: { kind: "text_visible", text: "Saved" } },
    { title: "Press Send", intent: "press Send", check: { kind: "text_visible", text: "Sent" } },
    { title: "Press Close", intent: "press Close", check: { kind: "text_visible", text: "Closed" } },
  ];
  it('reads "[nothing measured]" and "[not measured]" as tags', () => {
    const read = readView("1. Do: open the menu\n   Passes when: nothing to measure (a step on the way)   [nothing measured]\n2. Do: press Save\n   Passes when: the page shows \"Saved\"   [not measured]", steps);
    assert.equal(read.ok, true, JSON.stringify(read.refusals));
    assert.deepEqual(read.steps[0]!.check.check, { kind: "none" });
    assert.equal(read.steps[0]!.check.kept, true);
  });
  it("reads a ran view whose steps are marked blocked, not sure or skipped", () => {
    const view = ["✓ 1. Do: open the menu", "     Passes when: nothing to measure (a step on the way)   [nothing measured]", "■ 2. Do: press Save", '     Passes when: the page shows "Saved"   [measured]', "? 3. Do: press Send", '     Passes when: the page shows "Sent"   [measured]', "- 4. Do: press Close", '     Passes when: the page shows "Closed"   [measured]'].join("\n");
    const read = readView(view, steps);
    assert.equal(read.ok, true, JSON.stringify(read.refusals));
    assert.deepEqual(stepsOfView(read, steps), steps);
  });
  it("skips a note line wrapped whole in brackets under a step", () => {
    const read = readView(viewSteps(steps).replace("2. Do: press Save", "2. Do: press Save\n   (a second look agreed)"), steps);
    assert.equal(read.ok, true, JSON.stringify(read.refusals));
    assert.deepEqual(stepsOfView(read, steps), steps);
  });
  it("matches a step with no intent by its title, as the Do line shows it", () => {
    const untitled: PlannedStep[] = [{ title: "Press Save", intent: "", check: { kind: "text_visible", text: "Saved", inView: true } }];
    const view = viewSteps(untitled);
    assert.match(view, /1\. Do: Press Save/);
    const read = readView(view, untitled);
    assert.equal(read.ok, true, JSON.stringify(read.refusals));
    assert.equal(read.steps[0]!.from, 0);
    assert.deepEqual(stepsOfView(read, untitled), untitled);
  });
});
