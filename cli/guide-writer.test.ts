// M1 guide writer: a run's result.json and photos -> guide.json, guide.md, guide.html and img/step-N.png. Step
// words from fixed templates, one photo per action with look-alike photos merged, "Proven" only on a measured PASS,
// and no typed value anywhere but as its placeholder. The fixture is a run of a small invite form (fixtures/guide/).
//   node --test --test-concurrency=6 cli/guide-writer.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { actionWords, finalStop, guideHtml, guideMarkdown, guideOf, headlessPainter, inlineHtml, onPhoto, oneSentence, writeGuide, type ActionRecord, type Painter } from "./guide-writer.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "guide");
const TYPED = "tovi.fixture@example.test";
const fixture = (): TestResult => JSON.parse(readFileSync(join(FIXTURE, "result.json"), "utf8"));
const VIEW = { width: 800, height: 500 };
/** An action's record in a result read from JSON. */
const recordAt = (r: TestResult, step: number, i: number) => (r.steps[step]!.actions[i] as unknown as { record: ActionRecord }).record;
const rec = (r: Partial<ActionRecord> & Pick<ActionRecord, "kind">): ActionRecord => ({ viewport: VIEW, url: "https://app.example.test/team", title: "Team", ...r });

/** A painter with no browser: the photo back as it is, and two photos alike only when their bytes are. */
const fakePainter: Painter = {
  draw: async (photo) => photo,
  alike: async (a, b) => a.equals(b),
  close: async () => {},
};

/** The guide's three files, written for a result into a new folder. */
async function written(result: TestResult, o: Parameters<typeof writeGuide>[3] = {}) {
  const out = mkdtempSync(join(tmpdir(), "guide-"));
  try {
    const guide = await writeGuide(result, FIXTURE, out, { painter: fakePainter, ...o });
    const read = (f: string) => readFileSync(join(out, f), "utf8");
    return { guide, md: read("guide.md"), html: read("guide.html"), json: read("guide.json"), imgs: [1, 2, 3, 4, 5].filter((n) => existsSync(join(out, "img", `step-${n}.png`))) };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const SNAPSHOT_MD = `# Invite a teammate as an editor

**Proven on 1 December 2026** · app.example.test

1. Go to **Home · Acme** (app.example.test/home), then click the **Team** link.

   _Note: no highlight, as its place on the page wasn't read._

   ![Step 1](img/step-1.png)

2. Click the **Invite** button.

   ![Step 2](img/step-2.png)

3. Type {email} in **Email**, then choose **Editor** in **Role**.

   ![Step 3](img/step-3.png)

4. Click the **Send invite** button.

   ![Step 4](img/step-4.png)

Words in braces, like {email}, stand for your own values: the guide never shows what was typed.
`;

describe("the fixture's guide (snapshot)", () => {
  it("guide.md, word for word", async () => {
    const { md, imgs } = await written(fixture());
    assert.equal(md, SNAPSHOT_MD);
    assert.deepEqual(imgs, [1, 2, 3, 4]);
  });
  it("guide.json: steps, boxes, verdict and when it was checked", async () => {
    const g = JSON.parse((await written(fixture())).json);
    assert.equal(g.proven, true);
    assert.equal(g.status, "Proven on 1 December 2026");
    assert.equal(g.verdict, "pass");
    assert.equal(g.checkedAt, "2026-12-01T12:00:00.000Z");
    assert.deepEqual(
      g.steps.map((s: { n: number; boxes: unknown[]; image?: string; weak?: string }) => [s.n, s.boxes.length, s.image, Boolean(s.weak)]),
      [
        [1, 0, "img/step-1.png", true],
        [2, 1, "img/step-2.png", false],
        [3, 2, "img/step-3.png", false],
        [4, 1, "img/step-4.png", false],
      ],
    );
    assert.deepEqual(g.steps[2].boxes, [
      { x: 49, y: 209, width: 460, height: 34 },
      { x: 49, y: 275, width: 460, height: 34 },
    ]);
    assert.equal(g.intro, undefined, "no AI intro unless one is passed in");
  });
  it("guide.html stands alone: photos embedded, words escaped, status at the top", async () => {
    const { html } = await written(fixture());
    assert.match(html, /<span class="status proven">Proven on 1 December 2026<\/span>/);
    assert.equal((html.match(/src="data:image\/png;base64,/g) ?? []).length, 4, "every step's photo is inside the file");
    assert.doesNotMatch(html, /src="img\//);
    assert.doesNotMatch(html, /<script|https?:\/\/(?!app\.example\.test)/, "nothing loads from the web");
    assert.match(html, /Type \{email\} in <b>Email<\/b>, then choose <b>Editor<\/b> in <b>Role<\/b>\./);
  });
});

describe("no typed value, only its placeholder", () => {
  it("the fixture's labels hold the typed email; no file the guide writes does", async () => {
    assert.ok(readFileSync(join(FIXTURE, "result.json"), "utf8").includes(TYPED), "the fixture must carry the value for this test to mean anything");
    const { md, html, json } = await written(fixture());
    for (const text of [md, html, json]) {
      assert.ok(!text.includes(TYPED));
      assert.ok(!text.includes("tovi.fixture"));
      assert.ok(text.includes("{email}"));
    }
  });
  it("a fill whose value isn't a placeholder says no value at all", async () => {
    const r = fixture();
    recordAt(r, 1, 2).value = "Quarterly plan for Tovi";
    const { md, html, json } = await written(r);
    for (const text of [md, html, json]) assert.ok(!text.includes("Quarterly plan"));
    assert.match(md, /Fill in \*\*Email\*\*, then choose/);
  });
  it("a press with a value that isn't a key name doesn't say it", () => {
    assert.equal(actionWords(rec({ kind: "press", value: "hunter two" })), "Press a key");
    assert.equal(actionWords(rec({ kind: "press", value: "Enter", target: { role: "searchbox", name: "Search" } })), "Press **Enter** in **Search**");
  });
});

describe("Proven only on a measured PASS", () => {
  const notProven = (text: string) => {
    assert.doesNotMatch(text, /Proven on/);
    assert.match(text, /Not proven/);
  };
  it("a failed check: not proven, stopped at the failed step's first action, its steps marked", async () => {
    const r = fixture();
    r.verdict = "fail";
    r.passed = 1;
    Object.assign(r.steps[1]!, { verdict: "failed", reason: 'expected the words "Invite sent." on the page' });
    const { guide, md, html, json } = await written(r);
    for (const text of [md, html, json]) notProven(text);
    assert.equal(guide.status, "Not proven: stopped at step 2");
    assert.equal(guide.proven, false);
    assert.deepEqual(guide.steps.map((s) => Boolean(s.unproven)), [false, true, true, true]);
    assert.match(md, /^2\. Click the \*\*Invite\*\* button\. _\(not proven\)_$/m);
    assert.match(md, /Why: expected the words "Invite sent\." on the page/);
  });
  it("a step with no action left: stopped at the step after the last one shown", () => {
    const r = fixture();
    r.verdict = "not_sure";
    r.steps.push({ ...r.steps[1]!, n: 3, title: "Check the list", verdict: "not_sure", actions: [], reason: "the list didn't show the invite" });
    const { guide } = guideOf(r);
    assert.equal(guide.status, `Not proven: stopped at step ${guide.steps.length + 1}`);
  });
  it("blocked by a bot check, not sure, a reached-only pass, a weak pass: never proven", () => {
    const cases: ((r: TestResult) => void)[] = [
      (r) => Object.assign(r, { verdict: "blocked", botWall: "a bot check" }, { steps: [{ ...r.steps[0]!, verdict: "blocked", actions: [] }] }),
      (r) => Object.assign(r, { verdict: "not_sure", goalJudge: { verdict: "fails", reason: "no invite shows" } }),
      (r) => Object.assign(r, { passKind: "reached", reached: "reached the page; nothing on it was checked" }),
      (r) => Object.assign(r, { passKind: "weak", passNote: "only a label was measured" }),
    ];
    for (const make of cases) {
      const r = fixture();
      make(r);
      const { guide } = guideOf(r);
      assert.equal(guide.proven, false);
      notProven(guide.status);
      notProven(guideMarkdown(guide));
      notProven(guideHtml(guide));
    }
  });
  it("a pass an AI judged says so beside Proven", () => {
    const r = fixture();
    r.passKind = "judged";
    assert.equal(guideOf(r).guide.status, "Proven on 1 December 2026 (its last check judged by AI, not measured)");
  });
  it("a pass the goal judge held, with no passKind written, keeps the AI note", () => {
    const r = fixture();
    delete r.passKind;
    r.goalJudge = { verdict: "holds", reason: "the invite shows" } as TestResult["goalJudge"];
    assert.equal(guideOf(r).guide.status, "Proven on 1 December 2026 (its last check judged by AI, not measured)");
  });
  it("a pass with no records at all: no steps, not proven", () => {
    const r = fixture();
    for (const step of r.steps) for (const a of step.actions) delete (a as { record?: ActionRecord }).record;
    const { guide } = guideOf(r);
    assert.equal(guide.steps.length, 0);
    assert.equal(guide.proven, false);
    assert.equal(guide.status, "Not proven: step 1 has no record");
    notProven(guideMarkdown(guide));
  });
  it("a pass with no actions at all: no steps, not proven", () => {
    const r = fixture();
    for (const step of r.steps) step.actions = [];
    const { guide } = guideOf(r);
    assert.equal(guide.proven, false);
    assert.equal(guide.status, "Not proven: the run recorded no steps");
  });
  it("a pass with one done action missing its record: not proven, says which step", () => {
    const r = fixture();
    delete (r.steps[1]!.actions[0] as { record?: ActionRecord }).record;
    const { guide } = guideOf(r);
    assert.equal(guide.proven, false);
    assert.equal(guide.status, "Not proven: step 3 has no record", "with no photos alike, step 1 is two steps");
    assert.match(guide.why!, /didn't record/);
    notProven(guideHtml(guide));
  });
  it("a pass with an action of a kind the guide can't say: not proven", () => {
    const r = fixture();
    (recordAt(r, 1, 0) as { kind: string }).kind = "drag";
    const { guide } = guideOf(r);
    assert.equal(guide.proven, false);
    assert.equal(guide.status, "Not proven: step 3 has no words");
  });
  it("a try that didn't work needs no record", () => {
    const r = fixture();
    const extra = { ...r.steps[1]!.actions[0]!, error: "not clickable" };
    delete (extra as { record?: ActionRecord }).record;
    r.steps[1]!.actions.push(extra);
    assert.equal(guideOf(r).guide.proven, true);
  });
});

describe("a guide that asks for a fact is never proven up to a stop (trap)", () => {
  // "How much does it cost to invite a member": Settings > Members opened, the last press "Invite" stopped, no price read.
  const shot = (n: number) => ({ viewport: VIEW, url: "https://app.example.test/settings", title: "Settings", shot: `action-${n}-1.jpg`, box: { x: 10, y: 10, width: 80, height: 30 } });
  const stopped = (more: Partial<TestResult> = {}): TestResult => ({
    goal: "How much does it cost to invite a member",
    url: "https://app.example.test/",
    verdict: "blocked",
    steps: [
      { n: 1, title: "Open Settings", intent: "Open Settings", check: { kind: "none" }, verdict: "passed", actions: [{ label: "Clicking Settings", at: 0, record: { kind: "click", target: { role: "link", name: "Settings" }, ...shot(1) } }], ms: 1, at: 0 },
      { n: 2, title: "Invite a member", intent: "Open Members and press Invite", check: { kind: "none" }, verdict: "blocked", actions: [{ label: "Clicking Members", at: 1, record: { kind: "click", target: { role: "link", name: "Members" }, ...shot(2) } }, { label: "Stopped before Invite", at: 2, blocked: true, record: { kind: "click", target: { role: "button", name: "Invite" }, ...shot(3) } }], ms: 1, at: 1 },
    ],
    passed: 1,
    ms: 1,
    startedAt: "2026-12-01T12:00:00.000Z",
    actions: 3,
    friction: [],
    ...more,
  }) as unknown as TestResult;
  it("no fact read: no stop, and not proven, saying why", () => {
    const r = stopped();
    assert.equal(finalStop(r), undefined, "never saved up to the stop");
    const { guide } = guideOf(r);
    assert.equal(guide.proven, false);
    assert.equal(guide.status, "Not proven: the guide asks for a fact, and no answer to it was read");
    assert.equal(guide.stoppedBefore, undefined);
    assert.ok(!guide.steps.some((s) => s.notPressed));
    assert.doesNotMatch(guideMarkdown(guide), /Proven up to/);
  });
  it("a howto answer is no fact: still not proven", () => {
    const { guide } = guideOf(stopped({ answer: { kind: "howto", text: "1. Open Settings  2. Members" } as TestResult["answer"] }));
    assert.equal(guide.status, "Not proven: the guide asks for a fact, and no answer to it was read");
  });
  it("the same stop on a goal that asks no fact is proven up to it", () => {
    const r = stopped({ goal: "Invite a member" });
    assert.equal(finalStop(r)?.name, "Invite");
    assert.match(guideOf(r).guide.status, /^Proven up to step 3 on .+: step 3 not pressed$/);
  });
  it("a fact read keeps the stop", () => {
    const r = stopped({ answer: { kind: "fact", text: "$10 a member" } as TestResult["answer"] });
    assert.equal(finalStop(r)?.name, "Invite");
    assert.match(guideOf(r).guide.status, /^Proven up to step 3 on /);
  });
});

describe("step words: fixed templates on role and name", () => {
  it("each kind and role", () => {
    const cases: [ActionRecord, string][] = [
      [rec({ kind: "click", target: { role: "button", name: "Invite" } }), "Click the **Invite** button"],
      [rec({ kind: "click", target: { role: "link", name: "Team" } }), "Click the **Team** link"],
      [rec({ kind: "click", target: { role: "tab", name: "Members" } }), "Open the **Members** tab"],
      [rec({ kind: "click", target: { role: "menuitem", name: "Rename" } }), "Choose **Rename** in the menu"],
      [rec({ kind: "click", target: { role: "radio", name: "Yearly" } }), "Choose **Yearly**"],
      [rec({ kind: "click", target: { role: "checkbox", name: "Send a copy" } }), "Click the **Send a copy** tick box"],
      [rec({ kind: "click", target: { role: "heading", name: "Plans" } }), "Click **Plans**"],
      [rec({ kind: "click", target: { role: "button", name: "  " } }), "Click the button"],
      [rec({ kind: "fill", target: { role: "textbox", name: "Email" }, value: "{email}" }), "Type {email} in **Email**"],
      [rec({ kind: "fill", target: { role: "textbox", name: "Password" }, value: "{admin.password}" }), "Type {admin.password} in **Password**"],
      [rec({ kind: "select", target: { role: "combobox", name: "Billing" }, value: "Yearly" }), "Choose **Yearly** in **Billing**"],
      [rec({ kind: "select", target: { role: "combobox", name: "Billing" } }), "Choose an option in **Billing**"],
      [rec({ kind: "open", url: "https://app.example.test/settings?tab=team", title: "Settings" }), "Go to **Settings** (app.example.test/settings)"],
    ];
    for (const [r, want] of cases) assert.equal(actionWords(r), want);
  });
  it("a site's name can't become Markdown or HTML", () => {
    const says = actionWords(rec({ kind: "click", target: { role: "button", name: "**Buy** [now](http://x) <img src=x>" } }))!;
    assert.equal(says, "Click the **\\*\\*Buy\\*\\* \\[now\\]\\(http://x\\) \\<img src=x\\>** button");
    assert.equal(inlineHtml(says), "Click the <b>**Buy** [now](http://x) &lt;img src=x&gt;</b> button");
  });
  it("a long name is cut, and spread over lines it is put on one", () => {
    assert.equal(actionWords(rec({ kind: "click", target: { role: "link", name: `Read\n  more ${"a".repeat(100)}` } }))!.length < 110, true);
    assert.equal(actionWords(rec({ kind: "click", target: { role: "link", name: "Read\n  more" } })), "Click the **Read more** link");
  });
});

describe("photos, boxes and merging", () => {
  it("a box is kept inside the photo, and dropped when it isn't on it", () => {
    assert.deepEqual(onPhoto({ x: -10, y: 480, width: 50, height: 40 }, VIEW), { x: 0, y: 480, width: 40, height: 20 });
    assert.equal(onPhoto({ x: 10, y: 600, width: 50, height: 40 }, VIEW), undefined);
    assert.equal(onPhoto({ x: 10, y: 10, width: 0, height: 40 }, VIEW), undefined);
  });
  it("a box off the photo: the step keeps its photo, with no highlight, and is weak", async () => {
    const r = fixture();
    recordAt(r, 1, 0).box = { x: 10, y: 900, width: 60, height: 30 };
    const { guide } = await written(r);
    assert.equal(guide.steps[1]!.boxes.length, 0);
    assert.equal(guide.steps[1]!.image, "img/step-2.png");
    assert.match(guide.steps[1]!.weak ?? "", /no highlight/);
  });
  it("tries that didn't work are left out", () => {
    const { guide } = guideOf(fixture());
    assert.ok(!guide.steps.some((s) => s.says.includes("Invite email")));
  });
  it("photos that look different are one step each; no look-alike check means no merging", () => {
    const { guide } = guideOf(fixture());
    assert.equal(guide.steps.length, 6);
  });
  it("a photo that can't be read: the step has no picture and is weak", async () => {
    const r = fixture();
    recordAt(r, 1, 0).shot = "missing.jpg";
    const { guide } = await written(r);
    assert.equal(guide.steps[1]!.image, undefined);
    assert.equal(guide.steps[1]!.weak, "no photo of this step");
  });
});

describe("the AI intro: passed in, off by default", () => {
  it("one sentence, on one line, escaped", async () => {
    const { guide, html } = await written(fixture(), { intro: async () => "This guide shows <b>how</b> to\ninvite a teammate. More words here." });
    assert.equal(guide.intro, "This guide shows <b>how</b> to invite a teammate.");
    assert.match(html, /<p class="intro">This guide shows &lt;b&gt;how&lt;\/b&gt; to invite a teammate\.<\/p>/);
  });
  it("an intro that fails is left out", async () => {
    const { guide } = await written(fixture(), {
      intro: async () => {
        throw new Error("no AI");
      },
    });
    assert.equal(guide.intro, undefined);
  });
  it("oneSentence cuts a long line", () => {
    assert.equal(oneSentence("x".repeat(300))!.length, 240);
    assert.equal(oneSentence("  "), undefined);
  });
});

describe("the headless painter (a real page)", () => {
  let painter: Painter;
  before(async () => {
    painter = await headlessPainter();
  });
  after(async () => {
    await painter?.close();
  });
  const photo = (f: string) => readFileSync(join(FIXTURE, f));
  const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  it("burns the box into a PNG at the viewport's size; no box keeps the photo as it was", async () => {
    const plain = await painter.draw(photo("action-2-1.jpg"), "image/jpeg", VIEW, []);
    const boxed = await painter.draw(photo("action-2-1.jpg"), "image/jpeg", VIEW, [{ x: 32, y: 108, width: 67, height: 36 }]);
    for (const png of [plain, boxed]) {
      assert.equal(png.subarray(1, 4).toString(), "PNG");
      assert.deepEqual(size(png), [800, 500]);
    }
    assert.ok(!plain.equals(boxed));
    assert.equal(await painter.alike(plain, boxed, "image/png"), false, "the highlight is a change a person sees");
  });
  it("tells the same screen from a changed one", async () => {
    assert.equal(await painter.alike(photo("action-2-2.jpg"), photo("action-2-3.jpg"), "image/jpeg"), true);
    assert.equal(await painter.alike(photo("action-2-1.jpg"), photo("action-2-2.jpg"), "image/jpeg"), false);
    assert.equal(await painter.alike(photo("action-2-3.jpg"), photo("action-2-4.jpg"), "image/jpeg"), false, "one word changed in a drop-down box");
    // The same screen in other bytes: drawn again with no box, the pixels are the photo's.
    const again = await painter.draw(photo("action-2-2.jpg"), "image/jpeg", VIEW, []);
    const first = await painter.draw(photo("action-2-2.jpg"), "image/jpeg", { width: 800, height: 499 }, []);
    assert.equal(await painter.alike(photo("action-2-2.jpg"), again, "image/jpeg"), true, "the browser reads each picture by its own bytes");
    assert.equal(await painter.alike(first, again, "image/png"), false, "a different size is never the same photo");
  });
});
