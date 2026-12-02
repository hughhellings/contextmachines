// The test view (view.ts, test-view.ts): "This test passes when", then each step as "Do:" and "Passes
// when:", every check tagged measured or judged. Printed before the run (planned), after it (ticks and
// crosses), by `test show`, and in the report and JUnit. Display only: verdicts and --json never change.
//   node --test --test-concurrency=2 cli/test-view.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { stripVTControlCharacters } from "node:util";
import type { Browser } from "playwright";
import { expected } from "../packages/scanner/src/tester/check.ts";
import { writeSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import { CHECK_KINDS, type Action, type Check, type DecideInput, type PlannedStep, type StepResult, type TestEvent, type TestResult, type TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { keepOrEditPlanned } from "../packages/scanner/src/tester/viewedit.ts";
import { buildView, checkLine, checkNames, editableLines, showPlanFirst, NOT_CHECKED_NOTE, renderView, STEP_LABELS, stepsNaming, VIEW_LINE_TAGS, viewLines, type ViewSource } from "../packages/scanner/src/tester/view.ts";
import { junitXml } from "./test-junit.ts";
import { testReportPage } from "./test-report.ts";
import { findNamed, plannedView, ranView, runShow, viewTerminalLines } from "./test-view.ts";
import { colors } from "./term.ts";
import { runTestCommand } from "./test-command.ts";

const plain = colors(false);

/** One check of every kind, with the "Passes when" words and tag each must read as. */
const KINDS: [Check, string, string][] = [
  [{ kind: "text_visible", text: "Order placed" }, 'the page shows "Order placed"', "measured"],
  [{ kind: "url_contains", text: "/thanks" }, 'the address contains "/thanks"', "measured"],
  [{ kind: "element_visible", role: "button", name: "Save" }, 'a button named "Save" is visible', "measured"],
  [{ kind: "title_contains", text: "Checkout" }, 'the title contains "Checkout"', "measured"],
  [{ kind: "element_state", role: "checkbox", name: "Remember me", state: "checked" }, 'the checkbox "Remember me" is ticked', "measured"],
  [{ kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }, 'the textbox "Name" holds "Test Visitor"', "measured"],
  [{ kind: "password_gone" }, "the sign-in form is gone (no password field shows)", "measured"],
  [{ kind: "signed_in", text: "Dashboard" }, 'signed in: no password or code field shows, and the page shows "Dashboard"', "measured"],
  [{ kind: "video_playing" }, "the page's video is playing (its time moves on)", "measured"],
  [{ kind: "video_paused" }, "the page's video is paused (it has played, and its time stands still)", "measured"],
  [{ kind: "judged", claim: "the total is right" }, "judged: the total is right", "judged by AI"],
  [{ kind: "download_contains", text: "invoice-42" }, 'a file downloaded in this run holds "invoice-42"', "measured"],
  [{ kind: "text_formatted", text: "Hello", format: "bold" }, 'exactly "Hello" is bold on the page', "measured"],
  [{ kind: "every_item", mode: "every", text: "in stock" }, 'every item in the list or table shows "in stock" (at least one item, each read by its own shown words)', "measured"],
  [{ kind: "none" }, "nothing to measure (a step on the way)", "nothing measured"],
];

const card = (goal: string, outcomes: GoalCard["outcomes"], effect: GoalCard["effect"] = "look"): GoalCard => ({ version: 1, goal, host: "shop.example", actions: [], effect, outcomes, tokens: [] });

const CONTACT_GOAL = 'fill the contact form and send it, it says "Thanks, we got your message"';
const contact: ViewSource = {
  goal: CONTACT_GOAL,
  url: "https://shop.example/contact",
  goalCard: card(CONTACT_GOAL, [{ kind: "text", target: "Thanks, we got your message" }], "write"),
  steps: [
    { title: "Type the name", intent: 'type "Test Visitor" in the Name box', check: { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" } },
    { title: "Type the email", intent: "type {email} in the Email box", check: { kind: "field_value", role: "textbox", name: "Email", value: "{email}" } },
    { title: "Send", intent: "press the Send button", check: { kind: "text_visible", text: "Thanks, we got your message" }, also: [{ kind: "url_contains", text: "/sent" }] },
  ],
};

describe("every Check kind as a Passes when line", () => {
  it("covers all 15 kinds, each with its words and tag", () => {
    assert.deepEqual(new Set(KINDS.map(([c]) => c.kind)), new Set(CHECK_KINDS));
    for (const [check, words, tag] of KINDS) assert.deepEqual(checkLine(check), { text: words, tag }, check.kind);
  });
  it("a measured line is check.ts expected() word for word (the reader in wave 2 reads these words back)", () => {
    for (const [check] of KINDS) if (check.kind !== "judged") assert.equal(checkLine(check).text, expected(check));
  });
  it("the variants: in view, a count with only, a state with no name, a field with no name, every_item none and bound", () => {
    const lines = ([
      { kind: "text_visible", text: "Pricing", inView: true },
      { kind: "element_visible", role: "button", name: "Delete", count: 3, only: true },
      { kind: "element_state", role: "checkbox", name: "", state: "checked", count: 2 },
      { kind: "field_value", role: "searchbox", name: "", value: "shoes" },
      { kind: "every_item", mode: "none", text: "sold out", within: "Results" },
      { kind: "every_item", mode: "every", price: true, bound: { op: "<", value: 20, currency: "£" } },
      { kind: "signed_in", left: "/login", url: "/home" },
    ] as Check[]).map((c) => checkLine(c).text);
    assert.deepEqual(lines, [
      '"Pricing" shows inside the window (in view)',
      'exactly 3 buttons named "Delete" are visible, and nothing else in their list',
      "at least 2 checkboxes showing are ticked",
      'the searchbox holds "shoes"',
      'no item in "Results" shows "sold out"',
      "every item in the list or table shows a price under £20 (at least one item, each read by its own shown words)",
      'signed in: no password or code field shows, the address has left /login, and the address contains "/home"',
    ]);
  });
  it("a whole test with one step of every kind renders as a snapshot", () => {
    const steps = KINDS.map(([check], i) => ({ title: `Step ${i + 1}`, intent: `do thing ${i + 1}`, check }));
    const text = renderView({ goal: "try every kind", url: "https://x.example/", steps }, { name: "every-kind" });
    const want = [
      "Test:  every-kind",
      "Site:  https://x.example/",
      "Goal:  try every kind",
      "State: saved: the next run replays it",
      "",
      "This test passes when:",
      "  every step's check below holds (the goal names no exact text, number or amount to look for)",
      "",
      ...KINDS.flatMap(([, words, tag], i) => {
        const pad = " ".repeat(String(i + 1).length + 2);
        const line = `${pad}Passes when: ${words}`;
        return [`${i + 1}. Do: do thing ${i + 1}`, `${line.length + 2 < 64 ? line.padEnd(64) : `${line}  `}[${tag}]`];
      }),
    ].join("\n");
    assert.equal(text, want);
  });
});

describe("This test passes when: bullets, step links, NOT CHECKED", () => {
  it("the plan's example: one outcome linked to step 3, the fresh-load line for a goal that writes, an and: line", () => {
    const text = renderView(contact, { name: "contact-form-sends", state: "planned" });
    assert.equal(
      text,
      [
        "Test:  contact-form-sends",
        "Site:  https://shop.example/contact",
        `Goal:  ${CONTACT_GOAL}`,
        "Note:  this test changes the site",
        "State: planned, not run yet",
        "",
        "This test passes when:",
        `${'  a. the page shows "Thanks, we got your message"   <- step 3'.padEnd(64)}[measured]`,
        `${"  (and the site still shows it after a reload)".padEnd(64)}[measured]`,
        "",
        '1. Do: type "Test Visitor" in the Name box',
        `${'   Passes when: the textbox "Name" holds "Test Visitor"'.padEnd(64)}[measured]`,
        "2. Do: type {email} in the Email box",
        `${'   Passes when: the textbox "Email" holds "{email}"'.padEnd(64)}[measured]`,
        "3. Do: press the Send button",
        `${'   Passes when: the page shows "Thanks, we got your message"'.padEnd(64)}[measured]`,
        `${'   and: the address contains "/sent"'.padEnd(64)}[measured]`,
      ].join("\n"),
    );
  });
  it("an outcome no measured line names is NOT CHECKED, with the note once; a judged line never covers one", () => {
    const goal = 'buy the mug, the total is "£12.00" and it says "Order placed"';
    const v = buildView({ goal, url: "https://shop.example/", goalCard: card(goal, [{ kind: "value", target: "the total", value: "£12.00" }, { kind: "text", target: "Order placed" }]), steps: [{ title: "Buy", intent: "press Buy", check: { kind: "judged", claim: "the total is £12.00" } }, { title: "See", intent: "look", check: { kind: "text_visible", text: "Order placed" } }] });
    assert.deepEqual(v.bullets.map((b) => b.steps), [[], [2]]);
    const lines = viewLines(v);
    assert.ok(lines.includes('  a. the total is £12.00   <- NOT CHECKED'), lines.join("\n"));
    assert.equal(lines.filter((l) => l.includes(NOT_CHECKED_NOTE)).length, 1);
    assert.ok(lines.some((l) => l.startsWith("   Passes when: judged: the total is £12.00") && l.endsWith("[judged by AI]")));
  });
  it("a shorter quote never names an outcome; a number must be whole; a download only by a download check", () => {
    assert.equal(checkNames({ kind: "text", target: "Thanks, we got your message" }, { kind: "text_visible", text: "Thanks" }), false);
    assert.equal(checkNames({ kind: "text", target: "Thanks" }, { kind: "text_visible", text: "Thanks, we got your message" }), true);
    assert.equal(checkNames({ kind: "count", target: "results", count: 3 }, { kind: "element_visible", role: "link", name: "Result", count: 3 }), true);
    assert.equal(checkNames({ kind: "count", target: "results", count: 3 }, { kind: "text_visible", text: "13 results" }), false);
    assert.equal(checkNames({ kind: "count", target: "results", count: 3 }, { kind: "text_visible", text: "3 results" }), true);
    assert.equal(checkNames({ kind: "download", target: "a downloaded file" }, { kind: "text_visible", text: "Downloaded" }), false);
    assert.equal(checkNames({ kind: "download", target: "a downloaded file" }, { kind: "download_contains", text: "id" }), true);
    assert.equal(checkNames({ kind: "text", target: "Order placed" }, { kind: "none" }), false);
    assert.equal(checkNames({ kind: "state", target: "Remember me", value: "checked" }, { kind: "element_state", role: "checkbox", name: "Remember me", state: "checked" }), true);
    assert.deepEqual(stepsNaming({ kind: "text", target: "/sent" }, contact.steps), [3], "an and: check covers too");
  });
  it("a card for another goal is never shown; no card says the steps' checks are all there is", () => {
    const v = buildView({ ...contact, goalCard: card("another goal", [{ kind: "text", target: "x" }]) });
    assert.equal(v.noOutcomes, true);
    assert.equal(v.bullets.length, 0);
    assert.equal(v.freshLoad, undefined);
  });
  it("the reload check off: the fresh-load line is not claimed", () => {
    assert.equal(buildView(contact, { noReloadCheck: true }).freshLoad, undefined);
  });
  it("a draft says which steps are done live next run; a check-only step says so", () => {
    const draft = { ...contact, draft: true as const, pendingFrom: 1, steps: contact.steps.map((s, i) => (i === 0 ? { ...s, assert: true as const } : s)) };
    const lines = viewLines(buildView(draft));
    assert.ok(lines.includes("State: draft: steps 1 to 1 replay, step 2 on is done live next run against these same checks"), lines.join("\n"));
    assert.ok(lines.includes('1. Check: type "Test Visitor" in the Name box'), lines.join("\n"));
    assert.ok(lines.includes("2. Do: type {email} in the Email box"), "a step's Do words carry no note");
    assert.ok(viewLines(buildView({ ...draft, pendingFrom: 0 })).includes("State: draft: every step is done live next run against these same checks"));
  });
});

// The steps part of the view, in the plan's format (section 4), written out here on its own so the
// renderer can't drift from what a reader reads back: "N. Do: <words>" ("N. Check:" for a check only),
// then "Passes when: <check words>" and each "and: <check words>", a check judged by AI as "judged: <claim>".
const refWords = (c: Check) => (c.kind === "judged" ? `judged: ${c.claim}` : expected(c));
const refStepLines = (s: ViewSource["steps"][number], n: number) => [`${n}. ${s.assert ? "Check:" : "Do:"} ${s.intent || s.title}`, `Passes when: ${refWords(s.check)}`, ...(s.also ?? []).map((c) => `and: ${refWords(c)}`)];
/** A view's lines from the first step on, with each trailing tag taken off and the indent trimmed. */
const stepPart = (lines: string[]) => {
  const tag = new RegExp(`\\s+\\[(?:${VIEW_LINE_TAGS.join("|")})\\]$`);
  const from = lines.findIndex((l) => /^\d+\. /.test(l));
  return lines.slice(from).filter(Boolean).map((l) => l.replace(tag, "").trim());
};

describe("the editable view: only what a reader reads back", () => {
  const mixed: ViewSource = {
    ...contact,
    draft: true,
    pendingFrom: 1,
    steps: [
      { ...contact.steps[0]!, assert: true },
      contact.steps[1]!,
      contact.steps[2]!,
      { title: "On the way", intent: "", check: { kind: "none" }, also: [{ kind: "judged", claim: "the page looks calm" }] },
      ...KINDS.map(([check], i) => ({ title: `Kind ${i}`, intent: `step of kind ${check.kind}`, check })),
    ],
  };
  it("matches the plan's format line for line: Check: for a check only, no note on a Do line, every kind", () => {
    const lines = editableLines(mixed);
    assert.deepEqual(stepPart(lines), mixed.steps.flatMap((s, i) => refStepLines(s, i + 1)));
    assert.ok(!lines.some((l) => /\((?:check only|done live)/.test(l)), lines.join("\n"));
    assert.ok(lines.some((l) => l.startsWith("State: draft: steps 1 to 1 replay, step 2 on")), "a draft's live steps are said once, in the State line");
  });
  it("every tag it writes is in the one exported list, and every step line starts with an exported label", () => {
    const lines = viewLines(buildView(mixed));
    for (const l of lines) {
      const t = /\[([^\]]+)\]$/.exec(l);
      if (t) assert.ok((VIEW_LINE_TAGS as readonly string[]).includes(t[1]!), `tag ${t[1]} isn't exported`);
    }
    const labels = Object.values(STEP_LABELS);
    for (const l of stepPart(lines)) assert.ok(labels.some((x) => l.replace(/^\d+\. /, "").startsWith(x)), l);
    assert.ok(lines.some((l) => l.endsWith("[nothing measured]")));
  });
  it("is never a ran view: no tick, cross, block, question mark or after-run note, whatever ran before", () => {
    const r = ranResult(["blocked", "not_sure", "skipped"]);
    r.steps[2] = { ...r.steps[2]!, verdict: "passed", judged: { by: "second opinion", reason: "ok", image: false, overruled: "the planned check didn't hold" } };
    const ranLines = viewLines(ranView(r, { steps: contact.steps as PlannedStep[] }));
    assert.ok(ranLines.some((l) => l.startsWith("■ 1. ")) && ranLines.some((l) => l.includes("(the planned check didn't hold)")), "the ran view still shows them");
    const ed = editableLines(contact);
    assert.ok(!ed.some((l) => /^\s*[✓✗■?-] /.test(l) || /^\s*\(/.test(l.trim()) && !l.includes("after a reload")), ed.join("\n"));
    assert.deepEqual(stepPart(ed), contact.steps.flatMap((s, i) => refStepLines(s, i + 1)));
  });
  it("the second-opinion note is in no view that isn't a ran one", () => {
    const r = ranResult(["passed", "passed", "passed"]);
    r.steps[2] = { ...r.steps[2]!, judged: { by: "second opinion", reason: "ok", image: false, overruled: "SECOND-OPINION-NOTE" } };
    const v = buildView(contact, { state: "saved", result: r });
    assert.ok(!viewLines(v).some((l) => l.includes("SECOND-OPINION-NOTE")));
  });
});

describe("handing the plan to the hook", () => {
  const plan = [{ title: "A", intent: "do a", check: { kind: "text_visible", text: "Done" } as Check }];
  it("an error in the hook never reaches the run", async () => {
    await assert.doesNotReject(showPlanFirst(async () => { throw new Error("the view broke"); }, plan, { replay: false }));
  });
  it("the hook gets a copy: a change to it leaves the plan as it was", async () => {
    await showPlanFirst(async (p: typeof plan) => { (p[0]!.check as { text: string }).text = "Changed"; p.length = 0; }, plan, { replay: true });
    assert.equal(plan.length, 1);
    assert.deepEqual(plan[0]!.check, { kind: "text_visible", text: "Done" });
  });
  it("says how long the hook took, so the run's clock gets it back", async () => {
    let t = 1000;
    const waited = await showPlanFirst(async () => { t += 45_000; }, plan, { replay: false }, () => t);
    assert.equal(waited.ms, 45_000);
    assert.equal(waited.back, undefined);
    let u = 0;
    assert.equal((await showPlanFirst(async () => { u += 7; throw new Error("x"); }, plan, { replay: false }, () => u)).ms, 7, "a failed hook's time is given back too");
  });
  it("gives back what the hook hands back (a plan a person edited), never the copy it changed in place", async () => {
    const edited = [{ ...plan[0]!, intent: "do b" }];
    const r = await showPlanFirst(async () => ({ plan: edited }), plan, { replay: false });
    assert.deepEqual(r.back, { plan: edited });
    assert.equal(plan[0]!.intent, "do a");
  });
});

const stepResult = (n: number, s: Pick<StepResult, "title" | "intent" | "check">, verdict: StepResult["verdict"], more: Partial<StepResult> = {}): StepResult => ({ n, ...s, verdict, actions: [], ms: 10, at: 0, ...more });
const ranResult = (verdicts: StepResult["verdict"][], more: Partial<TestResult> = {}): TestResult => ({
  goal: contact.goal,
  url: contact.url,
  verdict: verdicts.every((v) => v === "passed") ? "pass" : "fail",
  steps: contact.steps.map((s, i) => stepResult(i + 1, s, verdicts[i]!)),
  passed: verdicts.filter((v) => v === "passed").length,
  ms: 100,
  startedAt: new Date(0).toISOString(),
  actions: 3,
  friction: [],
  goalCard: contact.goalCard!,
  ...more,
});

describe("after the run: ticks and crosses", () => {
  it("each step and outcome ticked or crossed, the fresh load as measured, and the verdict in the header", () => {
    const r = ranResult(["passed", "passed", "failed"], { proof: { status: "failed", kind: "persists", why: "the message was gone after a reload" } as TestResult["proof"] });
    const lines = viewLines(ranView(r, { steps: contact.steps as PlannedStep[] }, "contact-form-sends"));
    assert.ok(lines.includes("State: ran: FAIL"));
    assert.ok(lines.some((l) => l.startsWith('✗ a. the page shows "Thanks, we got your message"   <- step 3')), lines.join("\n"));
    assert.ok(lines.some((l) => l.startsWith("✗ (and the site still shows it after a reload)")));
    assert.ok(lines.includes("     the message was gone after a reload"));
    assert.ok(lines.includes('✓ 1. Do: type "Test Visitor" in the Name box'));
    assert.ok(lines.includes("✗ 3. Do: press the Send button"));
    assert.ok(lines.some((l) => l.startsWith('     and: the address contains "/sent"')), "the planned and: line is kept for the same step");
  });
  it("a step an AI judged as a second opinion is tagged judged by AI, with what it overruled", () => {
    const r = ranResult(["passed", "passed", "passed"]);
    r.steps[2] = { ...r.steps[2]!, judged: { by: "second opinion", reason: "it says thanks", image: false, overruled: "the planned check didn't hold: the page shows \"Thanks!\"" } };
    const lines = viewLines(ranView(r));
    assert.ok(lines.some((l) => l.startsWith('     Passes when: the page shows "Thanks, we got your message"') && l.endsWith("[judged by AI]")), lines.join("\n"));
    assert.ok(lines.includes('     (the planned check didn\'t hold: the page shows "Thanks!")'));
  });
  it("the goal's end check is said with its status", () => {
    const lines = viewLines(ranView(ranResult(["passed", "passed", "passed"], { cardCheck: { status: "not_held", why: "the page never showed it" } })));
    assert.ok(lines.includes("  ✗ goal's end check: not held (the page never showed it)"), lines.join("\n"));
  });
  it("steps that differ from the plan keep no and: line from it", () => {
    const r = ranResult(["passed", "passed", "passed"]);
    r.steps[2] = { ...r.steps[2]!, title: "Send again" };
    assert.ok(!viewLines(ranView(r, { steps: contact.steps as PlannedStep[] })).some((l) => l.includes("and: ")));
  });
});

describe("printing", () => {
  it("the planned view: masked, made safe, replay said as replaying", () => {
    const steps: PlannedStep[] = [{ title: "Log in", intent: "type s3cret-pw in the box \u001b[31mred", check: { kind: "text_visible", text: "Welcome s3cret-pw" } }];
    const lines = viewTerminalLines(plannedView(steps, { goal: "log in with s3cret-pw", url: "https://me:pw@app.example/?token=abcdefabcdefabcdefabcdef1", replay: true, name: "log-in" }), plain, (s) => s.split("s3cret-pw").join("{password}"));
    const text = lines.join("\n");
    assert.doesNotMatch(text, /s3cret-pw|\u001b|abcdefabcdef|me:pw/);
    assert.match(text, /State: saved, replaying now/);
    assert.match(text, /Do: type \{password\} in the box/);
    assert.ok(lines.every((l) => l === "" || l.startsWith("  ")));
  });
  it("in colour, the tags are dim and NOT CHECKED stands out; the words stay the same", () => {
    const c = colors(true);
    const goal = 'it says "Done"';
    const v = buildView({ goal, url: "https://x.example/", goalCard: card(goal, [{ kind: "text", target: "Done" }]), steps: [{ title: "a", intent: "a", check: { kind: "judged", claim: "it is done" } }] });
    const painted = viewTerminalLines(v, c).join("\n");
    assert.match(painted, /\u001b\[/);
    assert.equal(painted.replace(/\u001b\[[\d;]*m/g, ""), viewTerminalLines(v, plain).join("\n"));
  });
  it("the Keep/Edit hook keeps the plan and never waits off a terminal, or with no way to ask", async () => {
    const t = { goal: contact.goal, url: contact.url, steps: contact.steps.map((s) => ({ ...s, actions: [] })) };
    assert.deepEqual(await keepOrEditPlanned(t, { interactive: false }), { choice: "keep" });
    assert.deepEqual(await keepOrEditPlanned(t, { interactive: true }), { choice: "keep" });
  });
});

describe("test show <name|file>", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-show-"));
  const testsDir = join(dir, "tests");
  const file = join(testsDir, "shop.example", "contact-form-sends.json");
  mkdirSync(join(testsDir, "shop.example"), { recursive: true });
  writeSaved(file, { goal: contact.goal, url: contact.url, goalCard: contact.goalCard!, steps: contact.steps.map((s) => ({ ...s, actions: [] })) } as Omit<SavedTest, "version" | "savedAt">);
  after(() => rmSync(dir, { recursive: true, force: true }));
  const capture = (fn: () => number) => {
    let stdout = "";
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((s: string) => ((stdout += s), true)) as typeof process.stdout.write;
    try {
      return { code: fn(), stdout };
    } finally {
      process.stdout.write = write;
    }
  };
  it("finds a test by its name or its file", () => {
    assert.deepEqual(findNamed(testsDir, "contact-form"), { path: file });
    assert.deepEqual(findNamed(testsDir, file), { path: file });
    assert.match((findNamed(testsDir, "nope") as { error: string }).error, /no saved test named "nope"/);
    assert.match((findNamed(testsDir, "a b") as { error: string }).error, /isn't a saved test's name/);
  });
  it("prints the view of the saved test, and --json gives it as data", () => {
    let out = "";
    const fake = { write: (s: string) => ((out += s), true), isTTY: false } as unknown as NodeJS.WriteStream;
    const usage = (s: string) => {
      throw new Error(s);
    };
    assert.equal(runShow(["contact-form-sends"], { testsDir, json: false, out: fake, c: plain, usage }), 0);
    assert.match(out, /Test: {2}contact-form-sends/);
    assert.match(out, /State: saved: the next run replays it/);
    assert.match(out, /a\. the page shows "Thanks, we got your message" {3}<- step 3/);
    const { code, stdout } = capture(() => runShow([file], { testsDir, json: true, out: fake, c: plain, usage }));
    assert.equal(code, 0);
    const data = JSON.parse(stdout) as { ok: boolean; view: { bullets: { steps: number[] }[] }; lines: string[] };
    assert.equal(data.ok, true);
    assert.deepEqual(data.view.bullets[0]!.steps, [3]);
    assert.ok(data.lines.includes("3. Do: press the Send button"));
  });
  it("through the test command, with no browser and no AI; a missing name is a usage error", async () => {
    const err = process.stderr.write.bind(process.stderr);
    const out = process.stdout.write.bind(process.stdout);
    let said = "";
    process.stderr.write = ((s: string) => ((said += s), true)) as typeof process.stderr.write;
    process.stdout.write = ((s: string) => ((said += s), true)) as typeof process.stdout.write;
    try {
      assert.equal(await runTestCommand(["show", "contact-form-sends", "--out", dir], { help: () => "" }), 0);
      assert.match(said, /This test passes when:/);
      assert.equal(await runTestCommand(["show", "--out", dir], { help: () => "" }), 2);
      assert.equal(await runTestCommand(["show", "nope", "--out", dir], { help: () => "" }), 2);
    } finally {
      process.stderr.write = err;
      process.stdout.write = out;
    }
    assert.match(said, /show takes one saved test/);
  });
});

describe("the report and JUnit use the view", () => {
  it("report.html: This test passes when, and each step's Passes when with its tag", () => {
    const html = testReportPage(ranResult(["passed", "passed", "passed"]), { dir: "." });
    assert.match(html, /<h2>This test passes when<\/h2>/);
    assert.match(html, /✓ the page shows &quot;Thanks, we got your message&quot; <span class="tag">step 3 · measured<\/span>/);
    assert.match(html, /Passes when: the text box &quot;Name&quot; holds &quot;Test Visitor&quot; <span class="tag">measured<\/span>|Passes when: the [a-z ]+ &quot;Name&quot; holds &quot;Test Visitor&quot; <span class="tag">measured<\/span>/);
    const goal = 'it says "Done"';
    const notChecked = testReportPage({ ...ranResult(["passed", "passed", "passed"]), goal, goalCard: card(goal, [{ kind: "text", target: "Done" }]) }, { dir: "." });
    assert.match(notChecked, /class="tag notchecked">NOT CHECKED</);
    const none = testReportPage({ ...ranResult(["passed", "passed", "passed"]), goalCard: undefined }, { dir: "." });
    assert.doesNotMatch(none, /This test passes when/);
  });
  it("JUnit: the bullets and each step's do and passes when lines in system-out", () => {
    const xml = junitXml([{ name: "t", host: "h", ms: 1, result: ranResult(["passed", "passed", "failed"]) }], 1);
    assert.match(xml, /this test passes when:\n {2}a\. the page shows &quot;Thanks, we got your message&quot; &lt;- step 3 \[measured\]/);
    assert.match(xml, /\n {4}do: press the Send button\n {4}passes when: the page shows &quot;Thanks, we got your message&quot; \[measured\]/);
    assert.match(xml, /<failure type="fail"/);
  });
});

describe("whole runs: the planned view's hook changes no verdict, and --json is unchanged", () => {
  const PAGE = `<!doctype html><title>Welcome</title><h1>Shop</h1><button onclick="document.getElementById('m').textContent='Welcome aboard'">Show welcome</button><p id="m"></p>`;
  let browser: Browser;
  let server: Server;
  let origin = "";
  const dirs: string[] = [];
  const tmp = () => {
    const d = mkdtempSync(join(tmpdir(), "cm-view-run-"));
    dirs.push(d);
    return d;
  };
  before(async () => {
    browser = await launch();
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PAGE);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await browser?.close();
    await new Promise<void>((r) => server?.close(() => r()));
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const GOAL = 'press Show welcome and check it says "Welcome aboard"';
  const brain = (): TesterBrain => ({
    async plan(): Promise<PlannedStep[]> {
      return [{ title: "Show the welcome", intent: "Click the Show welcome button", check: { kind: "text_visible", text: "Welcome aboard" } }];
    },
    async decide(i: DecideInput): Promise<Action> {
      if (i.snapshot.includes("Welcome aboard")) return { type: "done" } as Action;
      const ref = /\[(e\d+)\] button "Show welcome/.exec(i.snapshot)![1]!;
      return { type: "click", ref };
    },
  });
  const run = (o: { hook?: Parameters<typeof runTest>[0]["beforeFirstAction"]; events?: string[]; saved?: SavedTest; goal?: string }) =>
    runTest({ goal: o.goal ?? GOAL, url: `${origin}/`, dir: tmp(), browser, brain: brain(), checkWaitMs: 800, noMedia: true, noReloadCheck: true, ...(o.saved ? { saved: o.saved } : {}), ...(o.hook ? { beforeFirstAction: o.hook } : {}), on: (e: TestEvent) => void o.events?.push(e.type) });
  const same = (r: TestResult) => ({ verdict: r.verdict, passed: r.passed, steps: r.steps.map((s) => [s.n, s.title, s.verdict, JSON.stringify(s.check)]) });

  it("the hook runs once, after planned and before the first step, and a change to its copy changes nothing", async () => {
    const events: string[] = [];
    const without = (await run({})).result;
    let plans = 0;
    const withHook = (
      await run({
        events,
        hook: async (plan) => {
          plans++;
          events.push("hook");
          // The hook gets a copy: what it does to it never reaches the run.
          (plan[0]!.check as { text: string }).text = "Never on the page";
          plan.length = 0;
        },
      })
    ).result;
    assert.equal(plans, 1);
    assert.equal(withHook.verdict, "pass", JSON.stringify(withHook.steps));
    assert.deepEqual(same(withHook), same(without));
    assert.deepEqual(events.slice(0, events.indexOf("hook") + 2).filter((e) => e !== "phase").slice(-3), ["planned", "hook", "step"]);
  });
  it("a hook that throws (a view that couldn't be shown) ends no run and changes no verdict", async () => {
    const without = (await run({})).result;
    const broken = (await run({ hook: async () => { throw new Error("the view broke"); } })).result;
    assert.equal(broken.verdict, "pass", JSON.stringify(broken.steps));
    assert.deepEqual(same(broken), same(without));
  });
  it("a FAIL stays a FAIL with the hook", async () => {
    const wrong = 'press Show welcome and check it says "Goodbye"';
    const b = brain();
    const plan = async (): Promise<PlannedStep[]> => [{ title: "Show the welcome", intent: "Click the Show welcome button", check: { kind: "text_visible", text: "Goodbye" } }];
    const go = (hook?: boolean) => runTest({ goal: wrong, url: `${origin}/`, dir: tmp(), browser, brain: { ...b, plan }, checkWaitMs: 500, noMedia: true, noReloadCheck: true, maxActions: 4, ...(hook ? { beforeFirstAction: async () => {} } : {}), on: () => {} });
    const [a, h] = [(await go()).result, (await go(true)).result];
    assert.notEqual(a.verdict, "pass");
    assert.deepEqual(same(h), same(a));
  });
  it("--json: stdout is the one JSON result, the same keys as before; the views go to stderr", async () => {
    // A saved test (from a fresh pass) replayed by the command itself, with no AI.
    const fresh = await run({});
    assert.ok(fresh.save);
    const d = tmp();
    const file = join(d, "cm", "tests", "127.0.0.1", "show-welcome.json");
    writeSaved(file, fresh.save!);
    writeFileSync(join(d, "contextmachines.config.json"), "{}");
    const cwd = process.cwd();
    const write = process.stdout.write.bind(process.stdout);
    const errWrite = process.stderr.write.bind(process.stderr);
    let out = "";
    let err = "";
    process.chdir(d);
    process.stdout.write = ((s: string) => ((out += s), true)) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => ((err += s), true)) as typeof process.stderr.write;
    let code: number;
    try {
      code = await runTestCommand([file, "--json", "--ai", "none", "--out", join(d, "cm"), "--no-reload-check"], { help: () => "" });
    } finally {
      process.stdout.write = write;
      process.stderr.write = errWrite;
      process.chdir(cwd);
    }
    assert.equal(code, 0, err);
    const said = JSON.parse(out) as Record<string, unknown>;
    assert.equal(said.verdict, "pass");
    // The result's own fields, plus what the command always added: nothing from the view.
    const keys = new Set(Object.keys(said));
    for (const k of ["ok", "exit", "goal", "url", "verdict", "steps", "passed", "ms", "ai", "files"]) assert.ok(keys.has(k), k);
    assert.ok(![...keys].some((k) => /view|bullet|passesWhen/i.test(k)), [...keys].join(","));
    assert.doesNotMatch(out, /This test passes when|Passes when:/);
    // The views as they read on screen: CI turns colour on (term.ts colorWanted), and the words are what's checked.
    // The site's badge (run-screen.ts badge) is "[127.0.0.1:port]" in plain text and " 127.0.0.1:port " in colour.
    const plainErr = stripVTControlCharacters(err);
    assert.match(plainErr, /○ (?:\[127\.0\.0\.1:\d+\]| 127\.0\.0\.1:\d+ ) press Show welcome and check it says "Welcome aboard"\n {5}○ do {4}Click the Show welcome button\n/);
    assert.match(plainErr, /\n {3}saved, replaying now\n/);
    assert.match(plainErr, /\n {3}✓ press Show welcome and check it says "Welcome aboard" [\d.]+s\n {5}✓ do {4}Show the welcome [\d.]+s · measured · replayed\n/);
  });
});
