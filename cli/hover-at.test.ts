// A hover at a point of the picture (hover_at), numbered pictures in the outline, and a step whose asked press was
// never done (only refused or failed) ending NOT SURE whatever the actor's words. Pure rules, and small local pages.
//   node --test cli/hover-at.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { labelOf } from "../packages/scanner/src/tester/act.ts";
import { readSaved, writeSaved } from "../packages/scanner/src/tester/cache.ts";
import { committedValues } from "../packages/scanner/src/tester/intent.ts";
import { IMAGE_MAX, observe } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { askedKindUndone, kindMissCounts, otherPressDone, pressKindOf, pressKindsDone, stuckPicturePrompt, wrongPress } from "../packages/scanner/src/tester/run.ts";
import { actOf, lastDoing } from "../packages/scanner/src/tester/proof.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";
import { ACT_SYSTEM, ACTION_SCHEMA, actionFrom } from "./test-command.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const none = new Set<"right" | "double" | "hover">();

describe("hover_at: a hover at a point of the picture", () => {
  it("the actor is offered hover_at, read as a point hover", () => {
    const schema = ACTION_SCHEMA as unknown as { properties: { action: { enum: string[] } } };
    assert.ok(schema.properties.action.enum.includes("hover_at"));
    assert.match(ACT_SYSTEM, /hover_at \{x, y, what\}/);
    assert.deepEqual(actionFrom({ action: "hover_at", x: 236, y: 314, what: "User Avatar picture" }), { type: "click_at", x: 236, y: 314, what: "User Avatar picture", press: "hover" });
    // A hover with no number but a point and what is there is the same point hover; one by words stays a hover by words.
    assert.deepEqual(actionFrom({ action: "hover", ref: "", x: 236, y: 314, what: "User Avatar picture" }), { type: "click_at", x: 236, y: 314, what: "User Avatar picture", press: "hover" });
    assert.equal((actionFrom({ action: "hover", ref: "", text: "Menu", x: 0, y: 0, what: "" }) as { type: string }).type, "hover");
  });
  it("its label says a hover, and it is saved and read back as one", () => {
    const a: CachedAction = { type: "click_at", x: 236, y: 314, name: "User Avatar", vw: 1280, vh: 720, press: "hover" };
    assert.match(labelOf(a), /^Hovering at \(236, 314\)/);
    const dir = mkdtempSync(join(tmpdir(), "cm-hover-at-"));
    try {
      const file = join(dir, "t.json");
      writeSaved(file, { version: 1, goal: "g", url: "http://127.0.0.1/", steps: [{ title: "Hover", intent: "Hover", check: { kind: "text_visible", text: "name: user1" }, actions: [a] }] } as never);
      const back = readSaved(file) as unknown as { steps: { actions: CachedAction[] }[] };
      assert.deepEqual(back.steps[0]!.actions[0], a);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("a hover at a point is the hover kind, never a press that sends or commits", () => {
    const at: CachedAction = { type: "click_at", x: 1, y: 2, name: "pic", press: "hover" };
    assert.deepEqual([...pressKindsDone([at])], ["hover"]);
    assert.equal(pressKindOf({ type: "click_at", x: 1, y: 2, what: "pic", press: "hover" }), "hover");
    assert.equal(pressKindOf({ type: "rightclick", ref: "e1" }), "right");
    assert.equal(pressKindOf({ type: "click_at", x: 1, y: 2, what: "pic", press: "double" }), "double");
    assert.equal(pressKindOf({ type: "click", ref: "e1" }), undefined);
    // Typing then hovering at a point never commits the typing (a click after it would).
    const typed: CachedAction = { type: "fill", target: { role: "textbox", name: "Note", nth: 0 }, value: "milk" };
    assert.deepEqual(committedValues([typed, at], true), []);
    assert.deepEqual(committedValues([typed, { type: "click_at", x: 1, y: 2, name: "Add" }], true), ["milk"]);
  });
  it("wrongPress lets a point hover through on a hover step, and names the right verb when it refuses", () => {
    assert.equal(wrongPress({ type: "click_at", x: 1, y: 2, what: "pic", press: "hover" }, "hover", none), undefined);
    const plain = wrongPress({ type: "click_at", x: 236, y: 314, what: "User Avatar" }, "hover", none) ?? "";
    assert.match(plain, /hover_at \{x, y, what\}/);
    assert.match(plain, /a plain click at a point/);
    assert.match(wrongPress({ type: "click", ref: "e6" }, "hover", none) ?? "", /hover e6/);
    // A hover at a point is no right-click nor double-click.
    assert.match(wrongPress({ type: "click_at", x: 1, y: 2, what: "box", press: "hover" }, "right", none) ?? "", /rightclick_at/);
    assert.match(wrongPress({ type: "click_at", x: 1, y: 2, what: "box", press: "hover" }, "double", none) ?? "", /dblclick_at/);
    assert.match(wrongPress({ type: "click", ref: "e2" }, "double", none) ?? "", /dblclick_at/);
  });
  it("the picture sent after stuck offers hover_at on a hover step", () => {
    assert.match(stuckPicturePrompt("hover"), /hover_at \{x, y, what\}/);
    assert.doesNotMatch(stuckPicturePrompt("hover"), /click_at/);
  });
});

describe("askedKindUndone: the asked press was never done, only tried", () => {
  const hoverTried = 1;
  it("tried and never done: undone, whatever the words", () => {
    assert.equal(askedKindUndone({ asked: "hover", done: [], missed: hoverTried }), true);
    assert.equal(askedKindUndone({ asked: "hover", done: [{ type: "scroll", direction: "down" }], missed: 2 }), true);
  });
  it("done once: not undone (the page decides)", () => {
    assert.equal(askedKindUndone({ asked: "hover", done: [{ type: "hover", target: { role: "img", name: "User Avatar", nth: 0 } }], missed: 1 }), false);
    assert.equal(askedKindUndone({ asked: "hover", done: [{ type: "click_at", x: 1, y: 2, name: "pic", press: "hover" }], missed: 1 }), false);
    assert.equal(askedKindUndone({ asked: "right", done: [{ type: "rightclick", target: { role: "box", name: "", nth: 0 } }], missed: 3 }), false);
  });
  it("never tried, or no kind asked: not undone", () => {
    assert.equal(askedKindUndone({ asked: "hover", done: [], missed: 0 }), false);
    assert.equal(askedKindUndone({ asked: undefined, done: [], missed: 4 }), false);
  });
});

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});
const withPage = async (html: string, f: (page: Page) => Promise<void>) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.setContent(html);
    await f(page);
  } finally {
    await page.close();
  }
};
const SVG = (w: number, h: number) => `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'%3E%3Crect width='${w}' height='${h}' fill='%23999'/%3E%3C/svg%3E`;
const imgLines = (text: string) => text.split("\n").filter((l) => /\[e\d+\] (?:img|figure)\b/.test(l));

describe("pictures in the outline get a number", () => {
  it("a drawn picture of real size is numbered; a tracking pixel, a hidden one and one inside a link are not", async () => {
    const html = `<h3>Hovers</h3><img src="${SVG(150, 150)}" width="150" height="150" alt="User Avatar">
<img src="${SVG(1, 1)}" width="1" height="1" alt="pixel">
<img src="${SVG(150, 150)}" width="150" height="150" alt="Hidden one" style="display:none">
<a href="/p"><img src="${SVG(80, 80)}" width="80" height="80" alt="Profile link picture"></a><p>end</p>`;
    await withPage(html, async (page) => {
      const snap = await observe(page);
      const lines = imgLines(snap.text);
      assert.equal(lines.length, 1, snap.text);
      assert.match(lines[0]!, /img "User Avatar"/);
      const ref = /\[(e\d+)\]/.exec(lines[0]!)![1]!;
      assert.equal(snap.refs.get(ref)?.role, "img");
      assert.equal(snap.refs.get(ref)?.name, "User Avatar");
      assert.equal(await page.locator(`aria-ref=${ref}`).getAttribute("alt"), "User Avatar");
      // The link is the target, by its own number.
      assert.match(snap.text, /\[e\d+\] link "Profile link picture"/);
    });
  });
  it("at most IMAGE_MAX, the first in page order, and two looks read the same", async () => {
    const imgs = Array.from({ length: IMAGE_MAX + 6 }, (_x, k) => `<img src="${SVG(20, 20)}" width="20" height="20" alt="pic ${k}">`).join("");
    await withPage(`<h3>Gallery</h3>${imgs}<p>end</p>`, async (page) => {
      const a = await observe(page);
      const lines = imgLines(a.text);
      assert.equal(lines.length, IMAGE_MAX, a.text);
      assert.deepEqual(lines.map((l) => /"([^"]+)"/.exec(l)![1]), Array.from({ length: IMAGE_MAX }, (_x, k) => `pic ${k}`));
      const b = await observe(page);
      assert.equal(b.text, a.text);
    });
  });
});

describe("a missed asked press: what counts, and what settles the check anyway", () => {
  it("a not-found miss counts only when the look shows the thing under those words", () => {
    const look = '[e3] img "User Avatar"\n[e4] link "Home"';
    assert.equal(kindMissCounts({ kind: "stale", words: "User Avatar", look }), true);
    assert.equal(kindMissCounts({ kind: "stale", words: "Help", look }), false);
    assert.equal(kindMissCounts({ kind: "stale", look }), false);
    for (const kind of ["covered", "hidden", "other", undefined] as const) assert.equal(kindMissCounts({ kind, words: "Help", look }), true);
  });
  it("a press of another kind done after the miss settles a mixed step; a hover or the asked kind never does", () => {
    const t = { role: "button", name: "Sign out", nth: 0, of: 1 };
    assert.equal(otherPressDone([{ type: "click", target: t } as CachedAction], "double"), true);
    assert.equal(otherPressDone([{ type: "dblclick", target: t } as CachedAction], "double"), false);
    assert.equal(otherPressDone([{ type: "hover", target: t } as CachedAction, { type: "click_at", x: 1, y: 2, press: "hover" } as unknown as CachedAction], "right"), false);
    assert.equal(otherPressDone([{ type: "press", key: "Enter" } as CachedAction, { type: "scroll" } as unknown as CachedAction], "right"), false);
    assert.equal(otherPressDone([], "right"), false);
  });
});

describe("proof: a hover at a point is never the run's last press", () => {
  it("actOf reads a hover_at as a hover, and lastDoing steps over it", () => {
    assert.equal(actOf(3, { type: "click_at", press: "hover" }).type, "hover");
    assert.equal(actOf(3, { type: "click_at" }).type, "click_at");
    const acts = [actOf(1, { type: "click", target: { role: "button", name: "Next" } }), actOf(2, { type: "click_at", press: "hover" })];
    assert.equal(lastDoing(acts), 1);
  });
});
