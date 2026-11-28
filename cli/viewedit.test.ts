// Write-back of an edited view into the saved test (viewedit.ts): an unchanged Do line keeps what it recorded, a
// changed one is done live, the guards decide what may be saved, and a test written back is the person's (its id,
// mark and checks' hash kept by every save, no re-plan over it, no run saving it looser).
//   node --test cli/viewedit.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { checksHash, readSaved, TEST_ID, writeSaved, type SavedStep, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import { replanOf } from "../packages/scanner/src/tester/run.ts";
import type { CachedAction, Check } from "../packages/scanner/src/tester/types.ts";
import { buildView, editableLines, viewLines } from "../packages/scanner/src/tester/view.ts";
import { applyViewText, editedPlanProblem, withoutNotes, writeBack } from "../packages/scanner/src/tester/viewedit.ts";
import { LOOSENED_LABEL, type EditContext } from "../packages/scanner/src/tester/viewguard.ts";

const HOST = "shop.example";
const GOAL = 'fill the contact form and send it, it says "Thanks, we got your message"';
const click = (name: string): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } });
const step = (intent: string, check: Check, more: Partial<SavedStep> = {}): SavedStep => ({ title: intent, intent, check, actions: [click(intent)], ...more });
const kept = (): SavedTest => ({
  version: 1,
  goal: GOAL,
  url: `https://${HOST}/contact`,
  savedAt: "2026-11-27T00:00:00.000Z",
  goalCard: cardByCode(GOAL, HOST),
  steps: [
    step("type Test Visitor in the Name box", { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }),
    step("press the Send button", { kind: "element_visible", role: "button", name: "Send", ownRole: true }),
    step("wait for the reply", { kind: "text_visible", text: "Thanks, we got your message" }, { also: [{ kind: "url_contains", text: "/thanks" }] }),
  ],
});
const TTY: EditContext = { source: "editor", interactive: true };
const OFF: EditContext = { source: "editor", interactive: false };
const text = (t: SavedTest) => editableLines(t, { name: "contact" }).join("\n");
const swap = (t: string, from: string, to: string) => {
  assert.ok(t.includes(from), `"${from}" is in the view`);
  return t.replace(from, to);
};

describe("an edited view applied to a test", () => {
  const base = kept();
  it("the view as it is changes nothing", () => {
    const r = applyViewText(base, text(base), TTY, { name: "contact" });
    assert.equal(r.ok, true);
    assert.equal(r.changed, false);
    assert.deepEqual(r.steps, base.steps);
  });
  it("notes (lines starting with #) are never read", () => {
    assert.equal(withoutNotes("# a note\nGoal:  x\n  # another"), "Goal:  x");
    const r = applyViewText(base, `# edit below\n${text(base)}`, TTY, { name: "contact" });
    assert.equal(r.ok, true);
    assert.equal(r.changed, false);
  });
  it("a tightened check keeps the step's recorded actions (its Do line is unchanged)", () => {
    const r = applyViewText(base, swap(text(base), 'the address contains "/thanks"', 'the address contains "/thanks/sent"'), TTY);
    assert.equal(r.ok, true, String(r.refused));
    assert.equal(r.changed, true);
    assert.deepEqual(r.steps[2]!.actions, base.steps[2]!.actions);
    assert.deepEqual(r.steps[2]!.also, [{ kind: "url_contains", text: "/thanks/sent" }]);
    assert.deepEqual(r.live, []);
    assert.equal(r.loosened, false);
  });
  it("an unchanged line keeps its check object exactly, hidden fields too", () => {
    const r = applyViewText(base, swap(text(base), 'the address contains "/thanks"', 'the address contains "/thanks/sent"'), TTY);
    assert.deepEqual(r.steps[1]!.check, { kind: "element_visible", role: "button", name: "Send", ownRole: true });
  });
  it("a changed Do line drops what was recorded: the step is done live, against its checks", () => {
    const r = applyViewText(base, swap(text(base), "Do: press the Send button", "Do: press the Send message button"), TTY);
    assert.equal(r.ok, true, String(r.refused));
    assert.equal(r.steps[1]!.actions, undefined);
    assert.equal(r.steps[1]!.intent, "press the Send message button");
    assert.deepEqual(r.steps[1]!.check, base.steps[1]!.check);
    assert.deepEqual(r.live, [1]);
    assert.deepEqual(r.steps[0]!.actions, base.steps[0]!.actions, "the other steps keep theirs");
  });
  it("a new step is done live; \"Check:\" makes a check-only step that does nothing", () => {
    const added = `${text(base)}\n4. Check: the reply is still there\n   Passes when: the page shows "Thanks, we got your message"`;
    const r = applyViewText(base, added, TTY);
    assert.equal(r.ok, true, String(r.refused));
    assert.equal(r.steps.length, 4);
    assert.deepEqual(r.steps[3]!.actions, []);
    assert.equal(r.steps[3]!.assert, true);
    assert.deepEqual(r.live, []);
    const done = applyViewText(base, `${text(base)}\n4. Do: open the inbox\n   Passes when: the page shows "Inbox"`, TTY);
    assert.deepEqual(done.live, [3]);
  });
  it("a loosened check is refused off a terminal, asked for at one, and labelled once confirmed", () => {
    const looser = swap(text(base), 'Passes when: the page shows "Thanks, we got your message"', 'Passes when: the page shows "Thanks"');
    const off = applyViewText(base, looser, OFF);
    assert.equal(off.ok, false);
    assert.match(off.refused!, /checks less than before/);
    const ask = applyViewText(base, looser, TTY);
    assert.equal(ask.ok, false);
    assert.match(ask.ask!, /Type "weaker"/);
    const no = applyViewText(base, looser, { ...TTY, answer: "yes" });
    assert.equal(no.ok, false);
    const yes = applyViewText(base, looser, { ...TTY, answer: "weaker" });
    assert.equal(yes.ok, true);
    assert.equal(yes.loosened, true);
    assert.ok(yes.review!.labels.includes(LOOSENED_LABEL));
    assert.ok(yes.review!.notChecked.length > 0, "the outcome is NOT CHECKED now: the run can end at most NOT SURE");
    const accepted = applyViewText(base, looser, { ...OFF, acceptWeaker: true });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.loosened, true);
  });
  it("a hidden field dropped from its line is loosened too (\"only a real button\")", () => {
    const r = applyViewText(base, swap(text(base), ' (only a real button, never words standing for one)', ""), OFF);
    assert.equal(r.ok, false);
    assert.match(r.refused!, /only a real button/);
  });
  it("the Goal line, the Site line and the outcome lines can't be edited here", () => {
    assert.match(applyViewText(base, swap(text(base), `Goal:  ${GOAL}`, "Goal:  send the form"), TTY).refused!, /Goal line/);
    assert.match(applyViewText(base, swap(text(base), `Site:  https://${HOST}/contact`, "Site:  https://other.example/"), TTY).refused!, /Site line/);
    const outcome = viewLines(buildView(base, { state: "saved" })).find((l) => /^\s+a\. /.test(l))!;
    assert.match(applyViewText(base, swap(text(base), outcome, outcome.replace("Thanks", "Hello")), TTY).refused!, /come from the Goal line/);
  });
  it("a line that can't be read is refused with wordings that can be", () => {
    const r = applyViewText(base, swap(text(base), 'Passes when: the page shows "Thanks, we got your message"', 'Passes when: it looks done "Thanks"'), TTY);
    assert.equal(r.ok, false);
    assert.equal(r.refusals.length, 1);
    assert.ok(r.refusals[0]!.suggestions.length > 0);
  });
});

describe("writing an edit back into the saved test", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-writeback-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const base = kept();
  const tighter = () => swap(text(base), 'the address contains "/thanks"', 'the address contains "/thanks/sent"');

  it("marks the test as the person's: an id, checksBy and the hash of its checks", () => {
    const r = writeBack(base, tighter(), TTY, { id: () => "0badc0de" });
    assert.ok(r.ok && r.changed);
    const t = r.test as SavedTest;
    assert.equal(t.id, "0badc0de");
    assert.equal(t.checksBy, "person");
    assert.equal(t.checksHash, checksHash(t.steps));
    assert.equal(t.draft, undefined, "every step still has what it recorded");
    assert.equal(t.loosened, undefined);
  });
  it("keeps an id it already had", () => {
    const r = writeBack({ ...base, id: "feedface" }, tighter(), TTY, { id: () => "0badc0de" });
    assert.ok(r.ok);
    assert.equal((r.test as SavedTest).id, "feedface");
  });
  it("a step done live makes it a draft (held as a first run is: no engine-draft place)", () => {
    const r = writeBack({ ...base, draft: true, pendingFrom: 1 }, swap(text({ ...base, draft: true, pendingFrom: 1 }), "Do: press the Send button", "Do: press Send"), TTY);
    assert.ok(r.ok && r.changed);
    assert.equal((r.test as SavedTest).draft, true);
    assert.equal((r.test as SavedTest).pendingFrom, undefined);
  });
  it("nothing changed: the test is given back as it was", () => {
    const r = writeBack(base, text(base), TTY);
    assert.ok(r.ok && !r.changed);
    assert.equal(r.test, base);
  });
  it("a confirmed weaker edit keeps the label", () => {
    const r = writeBack(base, swap(text(base), 'Passes when: the page shows "Thanks, we got your message"', 'Passes when: the page shows "Thanks"'), { ...TTY, answer: "weaker" });
    assert.ok(r.ok);
    assert.equal((r.test as SavedTest).loosened, true);
    assert.match(viewLines(buildView(r.test)).join("\n"), /Note:  check loosened by person/);
  });
  it("a refused edit says why and gives nothing to save", () => {
    const r = writeBack(base, swap(text(base), 'Passes when: the page shows "Thanks, we got your message"', 'Passes when: the page shows "Thanks"'), OFF);
    assert.equal(r.ok, false);
  });
  it("is saved and read back with its person fields; a later save keeps them", () => {
    const path = join(dir, "contact.json");
    const r = writeBack(base, tighter(), TTY, { id: () => "0badc0de" });
    assert.ok(r.ok);
    assert.equal(writeSaved(path, r.test, (s) => s, { by: "person" }), undefined);
    const read = readSaved(path);
    assert.equal(read.id, "0badc0de");
    assert.equal(read.checksBy, "person");
    assert.equal(read.checksHash, checksHash(read.steps));
    // A run saving it again (a heal: new actions, the same checks) keeps the id and the mark.
    const healed = { ...read, steps: read.steps.map((s, i) => (i === 1 ? { ...s, actions: [click("Send now")] } : s)) };
    const { version: _v, savedAt: _s, id: _i, checksBy: _c, checksHash: _h, ...run } = healed;
    assert.equal(writeSaved(path, run), undefined);
    const again = readSaved(path);
    assert.equal(again.id, "0badc0de");
    assert.equal(again.checksBy, "person");
  });
  it("a run may not save a person's test looser: nothing is written, and why is said", () => {
    const path = join(dir, "contact-loose.json");
    const r = writeBack(base, tighter(), TTY);
    assert.ok(r.ok);
    writeSaved(path, r.test, (s) => s, { by: "person" });
    const before = readFileSync(path, "utf8");
    const looser = { goal: base.goal, url: base.url, steps: r.test.steps.map((s, i) => (i === 2 ? { ...s, check: { kind: "text_visible", text: "Thanks" } as Check } : s)) };
    const why = writeSaved(path, looser);
    assert.match(why!, /a person kept this test's checks/);
    assert.equal(readFileSync(path, "utf8"), before);
    // The person's own save (test edit, or a run whose plan they edited at the Keep/Edit moment, where the guards ran) is written.
    assert.equal(writeSaved(path, { ...looser, editedBy: "person" }), undefined);
    assert.equal(readSaved(path).checksBy, "person", "still the person's");
    assert.ok(!JSON.parse(readFileSync(path, "utf8")).editedBy, "the marker itself is never written");
  });
  it("a test no person kept is saved by a run as before (no person fields; its own id, testid.ts)", () => {
    const path = join(dir, "plain.json");
    writeSaved(path, { goal: base.goal, url: base.url, steps: base.steps });
    const looser = { goal: base.goal, url: base.url, steps: base.steps.map((s, i) => (i === 2 ? { ...s, check: { kind: "text_visible", text: "Thanks" } as Check } : s)) };
    assert.equal(writeSaved(path, looser), undefined);
    const raw = JSON.parse(readFileSync(path, "utf8"));
    for (const k of ["checksBy", "checksHash", "loosened"]) assert.equal(raw[k], undefined, k);
    assert.match(raw.id, TEST_ID, "every saved test has its own id (cache.ts idFor)");
  });
  it("bad person fields in a file are never read", () => {
    const path = join(dir, "bad.json");
    writeSaved(path, { goal: base.goal, url: base.url, steps: base.steps });
    const raw = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...raw, id: "not hex!", checksBy: "ai", checksHash: "x", loosened: "yes" }));
    const read = readSaved(path);
    for (const k of ["id", "checksBy", "checksHash", "loosened"] as const) assert.equal(read[k], undefined, k);
  });
});

describe("a person's checks are theirs", () => {
  it("a re-plan from the goal never goes over them", () => {
    const stale: Pick<SavedTest, "goal" | "steps" | "planRules" | "checksBy"> = { goal: "add an invoice and save it", steps: [step("click New invoice", { kind: "text_visible", text: "New invoice" })] };
    const free = replanOf(stale, { ai: true });
    const mine = replanOf({ ...stale, checksBy: "person" }, { ai: true });
    assert.equal(mine.owned, true);
    assert.equal(mine.why, undefined);
    assert.equal(free.owned, false);
  });
});

describe("the run's last check of an edited plan", () => {
  const ok = kept().steps;
  it("a plan the guards let through passes it", () => assert.equal(editedPlanProblem(ok), undefined));
  it("an empty plan, an unreadable check, a judged \"and\", or a last step checking nothing fails it", () => {
    assert.ok(editedPlanProblem([]));
    assert.ok(editedPlanProblem([{ ...ok[0]!, check: { kind: "nope" } as unknown as Check }]));
    assert.ok(editedPlanProblem([{ ...ok[0]!, also: [{ kind: "judged", claim: "fine" }] }]));
    assert.ok(editedPlanProblem([...ok, step("go on", { kind: "none" })]));
  });
});

describe("every report says a check was loosened by a person", () => {
  const result = {
    goal: GOAL,
    url: `https://${HOST}/contact`,
    verdict: "not_sure" as const,
    steps: [{ n: 1, title: "a", intent: "a", check: { kind: "text_visible", text: "Thanks" } as Check, verdict: "passed" as const, actions: [], ms: 1, at: 0 }],
    passed: 1,
    ms: 1,
    startedAt: new Date(0).toISOString(),
    actions: 1,
    friction: [],
    loosened: LOOSENED_LABEL,
  };
  it("the terminal's view, the HTML report and the JUnit file", async () => {
    const { ranView } = await import("./test-view.ts");
    assert.match(viewLines(ranView(result)).join("\n"), /Note:  check loosened by person/);
    const { passesWhenSection } = await import("./test-report.ts");
    assert.match(passesWhenSection(result), /check loosened by person/);
    assert.match(passesWhenSection({ ...result, goalCard: cardByCode(GOAL, HOST) }), /check loosened by person/);
    const { junitXml } = await import("./test-junit.ts");
    assert.match(junitXml([{ name: "contact", host: HOST, result, ms: 1 }], 1), /note: check loosened by person/);
  });
  it("and none says it when no check was loosened", async () => {
    const { loosened: _l, ...plain } = result;
    const { passesWhenSection } = await import("./test-report.ts");
    assert.doesNotMatch(passesWhenSection(plain), /loosened/);
    const { junitXml } = await import("./test-junit.ts");
    assert.doesNotMatch(junitXml([{ name: "contact", host: HOST, result: plain, ms: 1 }], 1), /loosened/);
  });
});
