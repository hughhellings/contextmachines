// Keep or edit at the planned view, and `test edit`, scripted: a fake terminal (lines typed, lines said) and a
// fake editor (the text it opened, the text it saves). Enter keeps and runs, q quits, e edits; what the editor
// gives back goes through the guards against the plan as first shown; off a terminal nothing ever waits.
//   node --test cli/test-edit.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, describe, it } from "node:test";
import { readSaved, writeSaved, type SavedStep, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import type { CachedAction, Check } from "../packages/scanner/src/tester/types.ts";
import { showPlanFirst } from "../packages/scanner/src/tester/view.ts";
import { KEEP_EDIT_PROMPT, KEEP_EDIT_ROUNDS, keepOrEditPlanned, type EditableTest, type KeepEditIO } from "../packages/scanner/src/tester/viewedit.ts";
import { askLine, editorOf, mayAsk, openInEditor, runEdit, terminalIO } from "./test-edit.ts";
import { colors } from "./term.ts";

const HOST = "shop.example";
const GOAL = 'fill the contact form and send it, it says "Thanks, we got your message"';
const click = (name: string): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } });
const step = (intent: string, check: Check, more: Partial<SavedStep> = {}): SavedStep => ({ title: intent, intent, check, actions: [click(intent)], ...more });
const PLAN: EditableTest = {
  goal: GOAL,
  url: `https://${HOST}/contact`,
  goalCard: cardByCode(GOAL, HOST),
  steps: [
    step("type Test Visitor in the Name box", { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" }),
    step("press the Send button", { kind: "element_visible", role: "button", name: "Send" }),
    step("wait for the reply", { kind: "text_visible", text: "Thanks, we got your message" }),
  ],
};
const REPLY = 'Passes when: the page shows "Thanks, we got your message"';

/** A fake terminal: the answers typed in turn (undefined: the input closed), every line said, every text the editor opened. */
function fake(answers: (string | undefined)[], edits: ((text: string) => string | undefined)[]) {
  const said: string[] = [];
  const asked: string[] = [];
  const opened: string[] = [];
  const io: KeepEditIO = {
    ask: async (q) => {
      asked.push(q);
      return answers.length ? answers.shift() : undefined;
    },
    say: (lines) => said.push(...lines),
    edit: async (text) => {
      opened.push(text);
      const f = edits.shift();
      return f ? f(text) : undefined;
    },
  };
  return { io, said, asked, opened };
}
const swap = (from: string, to: string) => (t: string) => {
  assert.ok(t.includes(from), `"${from}" is in the editor's text`);
  return t.replace(from, to);
};

describe("keep or edit at the planned view", () => {
  it("asks the one question, and Enter keeps the plan as it is", async () => {
    const f = fake([""], []);
    assert.deepEqual(await keepOrEditPlanned(PLAN, { interactive: true, io: f.io }), { choice: "keep" });
    assert.equal(f.asked[0]!.trim(), KEEP_EDIT_PROMPT);
    assert.equal(KEEP_EDIT_PROMPT, "Enter = keep and run, e = edit, q = quit");
  });
  it("q quits before anything is done", async () => {
    assert.deepEqual(await keepOrEditPlanned(PLAN, { interactive: true, io: fake(["q"], []).io }), { choice: "quit" });
  });
  it("e opens the editor on the view; a tightened check is used, the new view shown, the question asked again", async () => {
    const f = fake(["e", ""], [swap(REPLY, 'Passes when: the page shows "Thanks, we got your message today"')]);
    const r = await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.equal(r.choice, "keep");
    assert.ok(r.choice === "keep" && r.plan);
    assert.deepEqual(r.plan![2]!.check, { kind: "text_visible", text: "Thanks, we got your message today" });
    assert.deepEqual(r.plan![2]!.actions, PLAN.steps[2]!.actions, "its Do line is unchanged: it replays as recorded");
    assert.equal(r.loosened, undefined);
    assert.match(f.opened[0]!, /^# Edit the Do: and Passes when: lines/);
    assert.ok(f.said.some((l) => /Edited: every step replays as recorded/.test(l)));
    assert.ok(f.said.some((l) => l.includes("Thanks, we got your message today")), "the new view is shown");
    assert.equal(f.asked.length, 2);
  });
  it("a changed Do line is done live this run, and said so", async () => {
    const f = fake(["e", ""], [swap("Do: press the Send button", "Do: press the Send message button")]);
    const r = await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.ok(r.choice === "keep" && r.plan);
    assert.equal(r.plan![1]!.actions, undefined);
    assert.ok(f.said.some((l) => /step 2 done live this run/.test(l)));
  });
  it("a weaker edit without the word is not used; e opens the person's own text again", async () => {
    const looser = swap(REPLY, 'Passes when: the page shows "Thanks"');
    const f = fake(["e", "yes", "e", ""], [looser, (t) => t]);
    const r = await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.deepEqual(r, { choice: "keep" }, "the plan as first shown runs");
    assert.ok(f.said.some((l) => /checks less than before/.test(l)));
    assert.ok(f.said.some((l) => /"weaker" wasn't typed/.test(l)));
    assert.ok(f.opened[1]!.includes('Passes when: the page shows "Thanks"'), "the person's text, as they left it");
    assert.equal(f.asked[1], "> ", "the word is asked for");
  });
  it("a weaker edit with the typed word is used and labelled", async () => {
    const f = fake(["e", "weaker", ""], [swap(REPLY, 'Passes when: the page shows "Thanks"')]);
    const r = await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.ok(r.choice === "keep" && r.plan);
    assert.equal(r.loosened, true);
    assert.ok(f.said.some((l) => /check loosened by person/.test(l)));
  });
  it("two edits are both compared with the plan as first shown: loosening in two goes is still asked", async () => {
    const tighter = swap(REPLY, 'Passes when: the page shows "Thanks, we got your message today"');
    const backToShort = swap('Passes when: the page shows "Thanks, we got your message today"', 'Passes when: the page shows "Thanks"');
    const f = fake(["e", "e", "no", ""], [tighter, backToShort]);
    const r = await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.ok(r.choice === "keep" && r.plan, "the first edit stands");
    assert.deepEqual(r.plan![2]!.check, { kind: "text_visible", text: "Thanks, we got your message today" });
    assert.ok(f.said.some((l) => /checks less than before/.test(l)));
  });
  it("a line that can't be read is said with wordings that can be, and the plan stays", async () => {
    const f = fake(["e", ""], [swap(REPLY, 'Passes when: it looks finished "Thanks"')]);
    const r = await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.deepEqual(r, { choice: "keep" });
    assert.ok(f.said.some((l) => /^Line \d+: /.test(l)));
    assert.ok(f.said.some((l) => /^ {4}try: /.test(l)));
  });
  it("an edit of the Goal line is refused", async () => {
    const f = fake(["e", ""], [swap(`Goal:  ${GOAL}`, "Goal:  send it")]);
    assert.deepEqual(await keepOrEditPlanned(PLAN, { interactive: true, io: f.io }), { choice: "keep" });
    assert.ok(f.said.some((l) => /Goal line can't be changed here/.test(l)));
  });
  it("an editor that fails or isn't saved changes nothing", async () => {
    const f = fake(["e", ""], [() => undefined]);
    assert.deepEqual(await keepOrEditPlanned(PLAN, { interactive: true, io: f.io }), { choice: "keep" });
    assert.ok(f.said.some((l) => /didn't give the text back/.test(l)));
  });
  it("an answer it doesn't know says what the keys are", async () => {
    const f = fake(["maybe", ""], []);
    await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.ok(f.said.some((l) => /Press Enter to keep the plan and run, e to edit it, or q to quit/.test(l)));
  });
  it("the input closing keeps what was edited so far", async () => {
    const f = fake(["e", undefined], [swap(REPLY, 'Passes when: the page shows "Thanks, we got your message today"')]);
    const r = await keepOrEditPlanned(PLAN, { interactive: true, io: f.io });
    assert.ok(r.choice === "keep" && r.plan);
  });
  it("a stuck input never holds the run for ever", async () => {
    const f = fake(Array(100).fill("?"), []);
    assert.deepEqual(await keepOrEditPlanned(PLAN, { interactive: true, io: f.io }), { choice: "keep" });
    assert.equal(f.asked.length, KEEP_EDIT_ROUNDS);
  });
});

describe("off a terminal nothing waits", () => {
  const never: KeepEditIO = { ask: () => new Promise(() => {}), say: () => assert.fail("nothing is said"), edit: () => new Promise(() => {}) };
  it("with --json, in CI, in a pipe: the plan is kept at once and the terminal never touched", async () => {
    const t0 = Date.now();
    assert.deepEqual(await keepOrEditPlanned(PLAN, { interactive: false, io: never }), { choice: "keep" });
    assert.ok(Date.now() - t0 < 1000);
  });
  it("a run may ask only on a terminal at both ends, without --json, outside CI", () => {
    assert.equal(mayAsk({ json: false, stdinTTY: true, outTTY: true, env: {} }), true);
    assert.equal(mayAsk({ json: true, stdinTTY: true, outTTY: true, env: {} }), false);
    assert.equal(mayAsk({ json: false, stdinTTY: false, outTTY: true, env: {} }), false);
    assert.equal(mayAsk({ json: false, stdinTTY: undefined, outTTY: true, env: {} }), false);
    assert.equal(mayAsk({ json: false, stdinTTY: true, outTTY: false, env: {} }), false);
    assert.equal(mayAsk({ json: false, stdinTTY: true, outTTY: true, env: { CI: "true" } }), false);
  });
  it("the run's hook off a terminal hands back nothing, and the run's clock loses no time", async () => {
    const hook = async (plan: SavedStep[]) => {
      const chose = await keepOrEditPlanned({ ...PLAN, steps: plan }, { interactive: mayAsk({ json: false, stdinTTY: false, outTTY: false, env: {} }), io: never });
      return chose.choice === "keep" && chose.plan ? { plan: chose.plan } : undefined;
    };
    let t = 0;
    const r = await showPlanFirst(hook, PLAN.steps, { replay: true }, () => t);
    assert.equal(r.back, undefined);
    assert.equal(r.ms, 0);
  });
  it("time spent at the Keep/Edit moment is given back to the run", async () => {
    let t = 0;
    const r = await showPlanFirst(async () => {
      t += 90_000;
      return { plan: PLAN.steps };
    }, PLAN.steps, { replay: true }, () => t);
    assert.equal(r.ms, 90_000);
  });
});

describe("the editor and the terminal", () => {
  it("$VISUAL, then $EDITOR, then vi; words after the program are kept", () => {
    assert.deepEqual(editorOf({ VISUAL: "code -w", EDITOR: "nano" }), { command: "code", args: ["-w"] });
    assert.deepEqual(editorOf({ EDITOR: "nano" }), { command: "nano", args: [] });
    assert.deepEqual(editorOf({}), { command: "vi", args: [] });
  });
  it("opens a private file, gives back what the editor saved, and removes it", () => {
    let file = "";
    const back = openInEditor("hello", {
      env: { EDITOR: "fake-editor --wait" },
      run: (cmd, args) => {
        assert.equal(cmd, "fake-editor");
        assert.equal(args[0], "--wait");
        file = args[1]!;
        assert.equal(readFileSync(file, "utf8"), "hello\n");
        writeFileSync(file, "edited\n");
        return { status: 0 };
      },
    });
    assert.equal(back, "edited\n");
    assert.throws(() => readFileSync(file), "the file is gone");
  });
  it("an editor that exits with an error gives nothing back", () => {
    assert.equal(openInEditor("x", { env: { EDITOR: "e" }, run: () => ({ status: 1 }) }), undefined);
  });
  it("a line typed is read; the input closing reads as nothing", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = askLine("Q? ", input, output);
    input.write("e\n");
    assert.equal(await p, "e");
    const closed = new PassThrough();
    const q = askLine("Q? ", closed, output);
    closed.end();
    assert.equal(await q, undefined);
  });
  it("the terminal's lines are masked and indented", () => {
    const out = new PassThrough();
    let said = "";
    out.on("data", (d) => (said += String(d)));
    terminalIO({ out, mask: (s) => s.replace("secret", "•••") }).say(["the secret word", ""]);
    assert.equal(said, "  the ••• word\n\n");
  });
});

describe("test edit <name|file>", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-test-edit-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const out = new PassThrough() as unknown as NodeJS.WriteStream;
  const c = colors(false);
  const usage = () => 2;
  const save = (name: string) => {
    const path = join(dir, `${name}.json`);
    writeSaved(path, { goal: PLAN.goal, url: PLAN.url, steps: PLAN.steps as SavedStep[], ...(PLAN.goalCard ? { goalCard: PLAN.goalCard } : {}) });
    return path;
  };
  const edited = async (path: string, f: (t: string) => string) => {
    const { editableLines } = await import("../packages/scanner/src/tester/view.ts");
    const text = f(editableLines(readSaved(path)).join("\n"));
    const file = `${path}.view.txt`;
    writeFileSync(file, text);
    return file;
  };
  const looser = swap(REPLY, 'Passes when: the page shows "Thanks"');

  it("--view off a terminal: a weaker edit is refused and the file left as it was", async () => {
    const path = save("weak");
    const before = readFileSync(path, "utf8");
    const code = await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: false, viewFile: await edited(path, looser), env: {} });
    assert.equal(code, 1);
    assert.equal(readFileSync(path, "utf8"), before);
  });
  it("--view with --accept-weaker: saved and labelled", async () => {
    const path = save("accept");
    const code = await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: false, viewFile: await edited(path, looser), acceptWeaker: true, env: {} });
    assert.equal(code, 0);
    const t = readSaved(path) as SavedTest;
    assert.equal(t.loosened, true);
    assert.equal(t.checksBy, "person");
  });
  it("in CI, --accept-weaker is not enough: refused", async () => {
    const path = save("ci");
    const before = readFileSync(path, "utf8");
    const code = await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: false, viewFile: await edited(path, looser), acceptWeaker: true, env: { CI: "1" } });
    assert.equal(code, 1);
    assert.equal(readFileSync(path, "utf8"), before);
  });
  it("at a terminal: the editor opens on the view, a tightened check is saved as the person's", async () => {
    const path = save("tty");
    const f = fake([], [swap(REPLY, 'Passes when: the page shows "Thanks, we got your message today"')]);
    const code = await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: true, io: f.io, env: {} });
    assert.equal(code, 0);
    const t = readSaved(path);
    assert.deepEqual(t.steps[2]!.check, { kind: "text_visible", text: "Thanks, we got your message today" });
    assert.deepEqual(t.steps[2]!.actions, PLAN.steps[2]!.actions);
    assert.equal(t.checksBy, "person");
    assert.match(t.id ?? "", /^[0-9a-f]{8}$/);
  });
  it("at a terminal, a weaker edit asks for the word; anything else leaves the file as it was", async () => {
    const path = save("tty-weak");
    const before = readFileSync(path, "utf8");
    const f = fake(["no"], [looser]);
    assert.equal(await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: true, io: f.io, env: {} }), 1);
    assert.equal(readFileSync(path, "utf8"), before);
    const g = fake(["weaker"], [looser]);
    assert.equal(await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: true, io: g.io, env: {} }), 0);
    assert.equal(readSaved(path).loosened, true);
  });
  it("no terminal and no --view: it says how, and waits for nothing", async () => {
    const path = save("none");
    assert.equal(await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: false, env: {} }), 2);
  });
  it("nothing changed: exit 0 and the file untouched", async () => {
    const path = save("same");
    const before = readFileSync(path, "utf8");
    assert.equal(await runEdit([path], { testsDir: dir, json: false, out, c, usage, interactive: false, viewFile: await edited(path, (t) => t), env: {} }), 0);
    assert.equal(readFileSync(path, "utf8"), before);
  });
});
