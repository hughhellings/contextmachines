// Unit tests for a saved test's id and matching (packages/scanner/src/tester/testid.ts, cache.ts): no browser, no AI.
//   node --test cli/testid.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { checksHash, readSaved, TEST_ID, writeSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode, CARD_RULES_VERSION } from "../packages/scanner/src/tester/goalspec.ts";
import { editedGoalProblem, fileRun, findById, findTest, goalBeforeEdit, idAt, renameSaved, reviewReword, rewordGoal, testNameFrom } from "../packages/scanner/src/tester/testid.ts";
import type { CachedAction, Check } from "../packages/scanner/src/tester/types.ts";
import { LOOSENED_LABEL } from "../packages/scanner/src/tester/viewguard.ts";

const HOST = "shop.example";
const URL_ = `https://${HOST}/contact`;
const GOAL = 'fill the contact form and send it, it says "Thanks, we got your message"';
const roots: string[] = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});
const tests = () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-testid-"));
  roots.push(dir);
  mkdirSync(join(dir, "shop.example"), { recursive: true });
  return dir;
};
const press: CachedAction = { type: "click", target: { role: "button", name: "Send", nth: 0 } } as CachedAction;
const thanks: Check = { kind: "text_visible", text: "Thanks, we got your message" };
const steps = (): SavedTest["steps"] => [
  { title: "Type the name", intent: 'type "Test Visitor" in the Name box', check: { kind: "field_value", role: "textbox", name: "Name", value: "Test Visitor" } as Check, actions: [{ type: "fill", target: { role: "textbox", name: "Name", nth: 0 }, value: "Test Visitor" } as CachedAction] },
  { title: "Send", intent: "press the Send button", check: thanks, actions: [press] },
];
const save = (path: string, goal = GOAL, extra: Partial<SavedTest> = {}) => writeSaved(path, { rules: 2, goal, url: URL_, steps: steps(), goalCard: cardByCode(goal, HOST), goalCardRules: CARD_RULES_VERSION, ...extra });
const raw = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
const TTY = { source: "editor" as const, interactive: true };
const CI = { source: "git" as const, interactive: false };

describe("a saved test's id", () => {
  it("is made on the first save, read back, and kept when the test is written again (a replay, a heal, an edit)", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const id = readSaved(path).id!;
    assert.match(id, TEST_ID);
    assert.equal(Object.keys(raw(path))[1], "id");
    save(path); // replay
    assert.equal(readSaved(path).id, id);
    const edited = readSaved(path);
    edited.steps[0]!.intent = 'type "Test Visitor" in the Full name box';
    writeSaved(path, edited); // an edit
    assert.equal(readSaved(path).id, id);
    writeSaved(path, { ...readSaved(path), id: "00000000" }); // another id given never replaces the file's own
    assert.equal(readSaved(path).id, id);
  });
  it("two new tests get two ids; a bad id in a file is not read as one", () => {
    const dir = tests();
    const a = join(dir, "shop.example", "a.json");
    const b = join(dir, "shop.example", "b.json");
    save(a);
    save(b);
    assert.notEqual(readSaved(a).id, readSaved(b).id);
    const data = raw(a);
    data.id = "NOT-AN-ID";
    writeFileSync(a, JSON.stringify(data));
    assert.equal(readSaved(a).id, undefined);
  });
  it("an old saved test without an id still loads, and gets one the next time it is written", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "old.json");
    const old = { version: 1, rules: 2, goal: GOAL, url: URL_, steps: steps(), savedAt: "2026-01-01T00:00:00.000Z" };
    writeFileSync(path, JSON.stringify(old, null, 2));
    const read = readSaved(path);
    assert.equal(read.id, undefined);
    assert.deepEqual(read.steps, old.steps);
    writeSaved(path, read);
    assert.match(readSaved(path).id!, TEST_ID);
    assert.deepEqual(readSaved(path).steps, old.steps);
  });
  it("is never masked: a --var value inside it is left alone", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "m.json");
    save(path);
    const id = readSaved(path).id!;
    writeSaved(path, readSaved(path), (s) => s.split(id.slice(2, 5)).join("{secret}"));
    assert.equal(readSaved(path).id, id);
  });
});

describe("finding a test by its file, its name or its id", () => {
  it("finds by name first, then by id; a copied file's shared id is refused, never a guess", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact-form.json");
    save(path);
    const id = idAt(path)!;
    assert.deepEqual(findById(dir, id), [path]);
    assert.deepEqual(findTest(dir, "contact-form"), { path, by: "name" });
    assert.deepEqual(findTest(dir, id), { path, by: "id" });
    assert.deepEqual(findTest(dir, path), { path, by: "file" });
    assert.match((findTest(dir, "ffffffff") as { error: string }).error, /no saved test named/);
    copyFileSync(path, join(dir, "shop.example", "copy.json"));
    assert.match((findTest(dir, id) as { error: string }).error, /2 saved tests have the id/);
    assert.deepEqual(findById(dir, "nope"), []);
  });
});

describe("renaming a test", () => {
  it("keeps the same test: its id, steps, actions and checks; the old file is gone and the id finds the new one", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const before = readSaved(path);
    const done = renameSaved(path, "sends-the-contact-form");
    assert.ok("path" in done);
    assert.equal(done.path, join(dir, "shop.example", "sends-the-contact-form.json"));
    assert.equal(existsSync(path), false);
    const now = readSaved(done.path);
    assert.deepEqual(now, before);
    assert.equal(done.id, before.id);
    assert.deepEqual(findTest(dir, before.id!), { path: done.path, by: "id" });
  });
  it("gives a test saved before ids one, and changes nothing else in it", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "old.json");
    const old = { version: 1, goal: GOAL, url: URL_, steps: steps(), savedAt: "2026-01-01T00:00:00.000Z" };
    writeFileSync(path, JSON.stringify(old, null, 2));
    const done = renameSaved(path, "renamed.json");
    assert.ok("path" in done);
    const now = raw(done.path);
    assert.match(String(now.id), TEST_ID);
    const { id: _id, ...rest } = now;
    assert.deepEqual(rest, old);
  });
  it("is refused over another test, for a name that can't be a file's, or for a file that isn't a test", () => {
    const dir = tests();
    const a = join(dir, "shop.example", "a.json");
    save(a);
    save(join(dir, "shop.example", "b.json"));
    assert.match((renameSaved(a, "b") as { error: string }).error, /already a saved test/);
    assert.match((renameSaved(a, "../escape") as { error: string }).error, /can't be a test's name/);
    assert.equal(testNameFrom(".hidden"), undefined);
    assert.equal(testNameFrom("ok-name.json"), "ok-name");
    const junk = join(dir, "shop.example", "junk.json");
    writeFileSync(junk, "{}");
    assert.ok("error" in renameSaved(junk, "c"));
    assert.ok(existsSync(a) && existsSync(junk));
  });
});

describe("a reworded goal", () => {
  const G2 = 'fill in the contact form and send it, it says "Thanks, we got your message"';
  const G_SHORT = 'fill the contact form and send it, it says "Thanks"';
  it("keeps the id, steps, actions and checks, and drops the card so it is read again", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const was = readSaved(path);
    const next = rewordGoal(was, G2);
    assert.equal(next.goal, G2);
    assert.equal(next.id, was.id);
    assert.deepEqual(next.steps, was.steps);
    assert.equal(next.goalCard, undefined);
    assert.equal(next.goalCardRules, undefined);
    // With the card read again from the new words: nothing checks less, so it may run and be saved.
    const carded = { ...next, goalCard: cardByCode(G2, HOST) };
    const r = reviewReword(was, carded, CI);
    assert.equal(r.ok, true);
    // Saved back to the same file: the same test, with the new goal and its new card.
    writeSaved(path, { ...carded, goalCardRules: CARD_RULES_VERSION });
    const now = readSaved(path);
    assert.equal(now.id, was.id);
    assert.equal(now.goal, G2);
    assert.equal(now.goalCard?.goal, G2);
    assert.deepEqual(now.steps, was.steps);
  });
  it("a card that checks less goes through the edit guards: asked at a terminal, saved only with 'weaker', refused off one", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const was = readSaved(path);
    const next = { ...rewordGoal(was, G_SHORT), goalCard: cardByCode(G_SHORT, HOST) };
    const asked = reviewReword(was, next, TTY);
    assert.equal(asked.ok, false);
    assert.match(asked.ask!, /no longer says/);
    assert.equal(reviewReword(was, next, { ...TTY, answer: "yes" }).ok, false);
    const yes = reviewReword(was, next, { ...TTY, answer: "weaker" });
    assert.equal(yes.ok, true);
    assert.ok(yes.labels.includes(LOOSENED_LABEL));
    assert.match(reviewReword(was, next, CI).refused!, /checks? less/);
    // A goal that no longer changes the site drops the fresh-load guard: weaker too.
    const look = 'look at the contact page, it says "Thanks, we got your message"';
    assert.ok(reviewReword(was, { ...rewordGoal(was, look), goalCard: cardByCode(look, HOST) }, TTY).goalWeaker.some((w) => /fresh load/.test(w)));
  });
  it("the old card kept with the new words is refused: the card is read only from the goal's own words", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const was = readSaved(path);
    const kept = { ...rewordGoal(was, G2), goalCard: was.goalCard! };
    assert.match(reviewReword(was, kept, TTY).refused!, /read again/);
  });
  it("reworded in the file itself (a git edit): found from its card, still loads, and a weaker one can't run off a terminal", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const id = idAt(path);
    assert.equal(goalBeforeEdit(path), undefined);
    const fine = raw(path);
    fine.goal = G2;
    writeFileSync(path, JSON.stringify(fine, null, 2));
    assert.equal(goalBeforeEdit(path)?.goal, GOAL);
    const read = readSaved(path);
    assert.equal(read.goal, G2);
    assert.equal(read.goalCard, undefined, "the card for the old words isn't used for the new ones");
    assert.equal(read.id, id);
    assert.equal(editedGoalProblem(path, read), undefined);
    const weaker = raw(path);
    weaker.goal = G_SHORT;
    writeFileSync(path, JSON.stringify(weaker, null, 2));
    assert.match(editedGoalProblem(path, readSaved(path))!, /reworded in the file.*no longer says/s);
    // Saved again with its new card, the edit is no longer pending: the same test, the same id.
    writeSaved(path, { ...readSaved(path), goal: G2, goalCard: cardByCode(G2, HOST), goalCardRules: CARD_RULES_VERSION });
    assert.equal(goalBeforeEdit(path), undefined);
    assert.equal(idAt(path), id);
  });
});

describe("the test command", () => {
  const quiet = async (argv: string[], cwd: string): Promise<{ code: number; said: string }> => {
    const { runTestCommand } = await import("./test-command.ts");
    const out = process.stdout.write.bind(process.stdout);
    const err = process.stderr.write.bind(process.stderr);
    const was = process.cwd();
    let said = "";
    process.stdout.write = ((s: string) => ((said += s), true)) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => ((said += s), true)) as typeof process.stderr.write;
    process.chdir(cwd);
    try {
      return { code: await runTestCommand(argv, { help: () => "" }), said };
    } finally {
      process.stdout.write = out;
      process.stderr.write = err;
      process.chdir(was);
    }
  };
  // Nothing listens here: every case below is refused (or shown) before a browser opens.
  const LOCAL = "http://127.0.0.1:9/contact";
  const setup = () => {
    const d = tests();
    writeFileSync(join(d, "contextmachines.config.json"), "{}");
    const file = join(d, "cm", "tests", "127.0.0.1-9", "contact.json");
    writeSaved(file, { rules: 2, goal: GOAL, url: LOCAL, steps: steps(), goalCard: { ...cardByCode(GOAL, "127.0.0.1:9") }, goalCardRules: CARD_RULES_VERSION });
    return { d, file, before: readFileSync(file, "utf8") };
  };
  it("--file with a reworded goal that checks less is refused off a terminal, and the file is left as it was", async () => {
    const { d, file, before } = setup();
    const r = await quiet(['fill the contact form and send it, it says "Thanks"', "--file", file, "--json", "--ai", "none", "--out", join(d, "cm")], d);
    assert.equal(r.code, 2, r.said);
    assert.match(r.said, /reworded from .*no longer says/s);
    assert.equal(readFileSync(file, "utf8"), before);
  });
  it("a Goal line reworded in the file to check less doesn't run off a terminal", async () => {
    const { d, file } = setup();
    const data = raw(file);
    data.goal = 'fill the contact form and send it, it says "Thanks"';
    writeFileSync(file, JSON.stringify(data, null, 2));
    const r = await quiet([file, "--json", "--ai", "none", "--out", join(d, "cm")], d);
    assert.equal(r.code, 2, r.said);
    assert.match(r.said, /no longer says/);
  });
  it("show finds a test by its id, after its file was renamed", async () => {
    const { d, file } = setup();
    const id = idAt(file)!;
    const moved = renameSaved(file, "sends-the-form");
    assert.ok("path" in moved);
    const r = await quiet(["show", id, "--out", join(d, "cm")], d);
    assert.equal(r.code, 0, r.said);
    assert.match(r.said, new RegExp(`Test: +sends-the-form +id ${id}`));
  });
  it("--file names a saved file and goes with no --steps, --before or --after", async () => {
    const { d, file } = setup();
    assert.equal((await quiet([GOAL, "--file", join(d, "nope.json"), "--json", "--out", join(d, "cm")], d)).code, 2);
    assert.match((await quiet([GOAL, "--file", file, "--before", "make a contact", "--out", join(d, "cm")], d)).said, /doesn't go with/);
    assert.match((await quiet([GOAL, "--file", file, "--steps", "a; b", "--out", join(d, "cm")], d)).said, /doesn't go with --steps/);
  });
});

describe("review fixes: the reworded-goal guard has no way around it", () => {
  const quietRun = async (argv: string[], cwd: string): Promise<{ code: number; said: string }> => {
    const { runTestCommand } = await import("./test-command.ts");
    const out = process.stdout.write.bind(process.stdout);
    const err = process.stderr.write.bind(process.stderr);
    const was = process.cwd();
    let said = "";
    process.stdout.write = ((s: string) => ((said += s), true)) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => ((said += s), true)) as typeof process.stderr.write;
    process.chdir(cwd);
    try {
      return { code: await runTestCommand(argv, { help: () => "" }), said };
    } finally {
      process.stdout.write = out;
      process.stderr.write = err;
      process.chdir(was);
    }
  };
  const LOCAL = "http://127.0.0.1:9/contact";
  const WEAK = 'fill the contact form and send it, it says "Thanks"';
  const fileTest = () => {
    const d = tests();
    writeFileSync(join(d, "contextmachines.config.json"), "{}");
    const file = join(d, "cm", "tests", "127.0.0.1-9", "contact.json");
    writeSaved(file, { rules: 2, goal: GOAL, url: LOCAL, steps: steps(), goalCard: cardByCode(GOAL, "127.0.0.1:9"), goalCardRules: CARD_RULES_VERSION });
    return { d, file, before: readFileSync(file, "utf8") };
  };
  // An AI's card: an outcome more than code reads from the same words (the form cleared after sending).
  const aiCard = (goal: string, host: string) => {
    const c = cardByCode(goal, host);
    return { ...c, outcomes: [...c.outcomes, { kind: "state" as const, target: "contact form", value: "cleared" }] };
  };

  it("--file with --no-cache still reviews the reworded goal against the saved words, and keeps the test as the one reworded", () => {
    const { file } = fileTest();
    const id = idAt(file);
    const run = fileRun(file, WEAK, LOCAL, true);
    assert.ok(!("otherUrl" in run));
    assert.equal(run.saved, undefined, "--no-cache: new steps are planned");
    assert.equal(run.reworded?.goal, GOAL);
    assert.equal(run.reworded?.test.id, id);
    assert.match(reviewReword(run.reworded!, { ...run.reworded!.test, goalCard: cardByCode(WEAK, "127.0.0.1:9") }, CI).refused!, /no longer says/);
    // A Goal line already reworded by hand is weighed from before that edit, also when --file gives it again.
    const data = raw(file);
    data.goal = WEAK;
    writeFileSync(file, JSON.stringify(data, null, 2));
    const again = fileRun(file, WEAK, LOCAL, false);
    assert.ok(!("otherUrl" in again));
    assert.equal(again.reworded?.goal, GOAL);
    assert.equal(again.reworded?.source, "git");
    assert.deepEqual(fileRun(file, WEAK, "http://127.0.0.1:9/other", false), { otherUrl: LOCAL });
  });
  it("--file with another --url is refused, never planned afresh over the named test", async () => {
    const { d, file, before } = fileTest();
    const r = await quietRun([WEAK, "--file", file, "--url", "http://127.0.0.1:9/other", "--json", "--ai", "none", "--out", join(d, "cm")], d);
    assert.equal(r.code, 2, r.said);
    assert.match(r.said, /--file runs it there/);
    assert.equal(readFileSync(file, "utf8"), before);
  });
  it("with no AI, a refused reword says an AI is needed to read the new words", async () => {
    const { d, file } = fileTest();
    const r = await quietRun([WEAK, "--file", file, "--json", "--ai", "none", "--out", join(d, "cm")], d);
    assert.equal(r.code, 2, r.said);
    assert.match(r.said, /needs an AI to read the new words/);
  });
  it("a hand-edited Goal is weighed with the card the run will use, so an AI card's outcome is never dropped unasked", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path, GOAL, { goalCard: aiCard(GOAL, HOST) });
    assert.equal(readSaved(path).goalCard?.outcomes.length, 2);
    const data = raw(path);
    data.goal = GOAL.replace("the contact form", "the whole contact form"); // a word added, no quote or number dropped
    writeFileSync(path, JSON.stringify(data, null, 2));
    const now = readSaved(path);
    assert.equal(now.goalCard, undefined);
    assert.match(editedGoalProblem(path, now)!, /outcomes went from 2 to 1/);
  });
  it("a hand edit is found in a file that kept no card: the goal it was saved under is written beside it", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    writeSaved(path, { rules: 2, goal: GOAL, url: URL_, steps: steps() });
    assert.equal(raw(path).goalCard, undefined);
    assert.equal(raw(path).goalSaved, GOAL);
    assert.equal(goalBeforeEdit(path), undefined);
    const data = raw(path);
    data.goal = WEAK;
    writeFileSync(path, JSON.stringify(data, null, 2));
    assert.equal(goalBeforeEdit(path)?.goal, GOAL);
    assert.match(editedGoalProblem(path, readSaved(path))!, /no longer says/);
  });
  it("an old goal with no card is weighed with one read from its words: a dropped outcome is weaker", () => {
    const A = 'fill the contact form and send it, it says "Thanks, we got your message" and shows "Ticket 1"';
    const B = 'fill in the contact form and send it, it says "Thanks, we got your message" and shows "Ticket 1"';
    const merged = { ...cardByCode(B, HOST), outcomes: [{ kind: "text" as const, target: "Thanks, we got your message Ticket 1" }] };
    const r = reviewReword({ goal: A }, { version: 1, goal: B, url: URL_, steps: steps(), savedAt: "", goalCard: merged }, CI);
    assert.equal(r.ok, false);
    assert.ok(r.goalWeaker.some((w) => /outcomes went from 2 to 1/.test(w)), JSON.stringify(r.goalWeaker));
  });
  it("a different test replacing a file never takes its id; the same test, or its id given, keeps it", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const id = idAt(path)!;
    save(path, 'look at the "About" page'); // another test saved over this name
    assert.notEqual(idAt(path), id);
    const other = idAt(path)!;
    writeSaved(path, { ...readSaved(path), goal: GOAL, id: other }); // a reword: the caller says it is this test
    assert.equal(idAt(path), other);
    save(path); // a replay of the same goal
    assert.equal(idAt(path), other);
  });
  it("a file copied whole gets its own id the next time it is written; the original keeps its own", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const id = idAt(path)!;
    const copy = join(dir, "shop.example", "copy.json");
    copyFileSync(path, copy);
    writeSaved(copy, readSaved(copy));
    assert.notEqual(idAt(copy), id);
    assert.match(idAt(copy)!, TEST_ID);
    writeSaved(path, readSaved(path));
    assert.equal(idAt(path), id);
    assert.deepEqual(findById(dir, id), [path]);
  });
  it("the time spent answering 'weaker' is said, so the run's clock gives it back", async () => {
    const { confirmReword } = await import("./test-command.ts");
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    save(path);
    const was = readSaved(path);
    const next = { ...rewordGoal(was, WEAK), goalCard: cardByCode(WEAK, HOST) };
    let t = 1000;
    const asked: string[] = [];
    const r = await confirmReword(was, next, TTY, async () => ((t += 4500), { answer: "weaker" }), (s) => asked.push(s), () => t);
    assert.equal(r.review.ok, true);
    assert.equal(r.waitedMs, 4500);
    assert.equal(asked.length, 1);
    const off = await confirmReword(was, next, CI, async () => assert.fail("never asked off a terminal"), () => {}, () => t);
    assert.equal(off.review.ok, false);
    assert.equal(off.waitedMs, 0);
  });
  it("the AI timings are measured from the clock as it is at each ask (moved on by a wait given back)", async () => {
    const { timedAi } = await import("./ai.ts");
    const noted: import("./ai.ts").AskTiming[] = [];
    let begun = Date.now() + 60_000; // as if a minute of waiting had been given back
    const ai = timedAi({ via: "test", ask: async () => ({ text: "{}" }) } as unknown as import("./ai.ts").Ai, noted, () => begun);
    await ai.ask("system", "question", {});
    assert.ok(noted[0]!.at < 0, String(noted[0]!.at));
    begun = 0;
    await ai.ask("system", "question", {});
    assert.ok(noted[1]!.at > 1_000_000, String(noted[1]!.at));
  });
});

describe("a reworded test whose checks a person kept (testid.ts with viewedit.ts writeSaved's person guard)", () => {
  const G2 = 'fill in the contact form and send it, it says "Thanks, we got your message"';
  const G_SHORT = 'fill the contact form and send it, it says "Thanks"';
  const personKept = (path: string) => {
    save(path);
    assert.equal(writeSaved(path, { ...readSaved(path), checksBy: "person" }, undefined, { by: "person" }), undefined);
    const was = readSaved(path);
    assert.equal(was.checksBy, "person");
    return was;
  };
  it("saves under a run's save when its checks are no looser: same id, the new goal, still the person's", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    const was = personKept(path);
    const next = { ...rewordGoal(was, G2), goalCard: cardByCode(G2, HOST) };
    assert.equal(reviewReword(was, next, CI).ok, true);
    // The run's own save (not by the person): writeSaved's guard compares the checks, and lets it through.
    assert.equal(writeSaved(path, { ...next, goalCardRules: CARD_RULES_VERSION, id: was.id! }), undefined);
    const now = readSaved(path);
    assert.equal(now.goal, G2);
    assert.equal(now.id, was.id);
    assert.equal(now.checksBy, "person");
    assert.equal(now.checksHash, checksHash(was.steps));
    assert.deepEqual(now.steps, was.steps);
    assert.equal(now.loosened, undefined);
  });
  it("a reword kept with 'weaker' is saved with the loosened label; a run's save that loosens a step is still refused", () => {
    const dir = tests();
    const path = join(dir, "shop.example", "contact.json");
    const was = personKept(path);
    const next = { ...rewordGoal(was, G_SHORT), goalCard: cardByCode(G_SHORT, HOST) };
    const yes = reviewReword(was, next, { ...TTY, answer: "weaker" });
    assert.ok(yes.ok && yes.labels.includes(LOOSENED_LABEL));
    assert.equal(writeSaved(path, { ...next, id: was.id!, loosened: true }), undefined);
    assert.equal(readSaved(path).loosened, true);
    assert.equal(readSaved(path).id, was.id);
    // The reword never opens a way around the guard: a looser check from a run is refused, the file left as it was.
    const before = readFileSync(path, "utf8");
    const looser = readSaved(path);
    looser.steps[1] = { ...looser.steps[1]!, check: { kind: "text_visible", text: "Thanks" } };
    assert.match(writeSaved(path, { ...looser, goal: G2 }) ?? "", /not saved: a person kept/);
    assert.equal(readFileSync(path, "utf8"), before);
  });
});
