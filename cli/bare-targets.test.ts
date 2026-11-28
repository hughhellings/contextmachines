// Bare targets: a drawn box with no role and no name (a dashed context-menu area, a drop zone) that the outline
// leaves out though it has a number, put back as a "box" line the actor can press by number, and found again on
// replay by its place among the like boxes under the same heading. Local pages only.
//   node --test cli/bare-targets.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { bareBox, boxMoved, locateSaved, RULES, savedBox } from "../packages/scanner/src/tester/act.ts";
import { bareTargets, markEditable, newWordLines, observe } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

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
const CTX = `<h3>Context Menu</h3><p>Right-click in the box below.</p><div id="hot-spot" style="border:5px dashed black;width:250px;height:150px" oncontextmenu="alert('You selected a context menu'); return false"></div><p>end</p>`;
const boxLines = (text: string) => text.split("\n").filter((l) => /\[e\d+\] box\b/.test(l));

describe("bare targets in the outline", () => {
  it("a dashed empty box with oncontextmenu is a numbered box that answers a right-click", async () => {
    await withPage(CTX, async (page) => {
      const snap = await observe(page);
      const lines = boxLines(snap.text);
      assert.equal(lines.length, 1, snap.text);
      assert.match(lines[0]!, /\[on right-click\]/);
      const ref = /\[(e\d+)\] box/.exec(lines[0]!)![1]!;
      assert.equal(snap.refs.get(ref)?.role, "box");
      assert.equal(snap.refs.get(ref)?.name, "");
      assert.equal(await page.locator(`aria-ref=${ref}`).getAttribute("id"), "hot-spot");
    });
  });
  it("an empty painted drop zone with no handler is a box with no [on …]", async () => {
    await withPage(`<h3>Upload</h3><div style="border:2px dashed #888;width:200px;height:80px"></div><p>after</p>`, async (page) => {
      const lines = boxLines((await observe(page)).text);
      assert.equal(lines.length, 1);
      assert.doesNotMatch(lines[0]!, /\[on /);
    });
  });
  it("spacers, dots, page wrappers, unpainted, hidden boxes and boxes inside a button are left out", async () => {
    const html = `<div style="background:#eef;width:1280px;height:700px;position:absolute;top:0;left:0"></div>
<div style="position:relative"><h3>Things</h3>
<div style="border-top:1px solid #000;width:300px;height:1px"></div>
<div style="border:1px solid #000;width:8px;height:8px"></div>
<div style="width:100px;height:100px"></div>
<div style="visibility:hidden;border:2px solid #000;width:100px;height:100px"></div>
<button>Go <span style="display:inline-block;border:2px solid red;width:20px;height:20px"></span></button>
<p>end</p></div>`;
    await withPage(html, async (page) => {
      const snap = await observe(page);
      assert.deepEqual(boxLines(snap.text), [], snap.text);
    });
  });
  it("at most 20 boxes, the first 20 in page order, and two looks read the same", async () => {
    const boxes = Array.from({ length: 30 }, (_x, k) => `<div id="b${k}" style="border:1px solid #000;width:20px;height:20px;display:inline-block"></div>`).join("");
    await withPage(`<h3>Grid</h3>${boxes}<p>end</p>`, async (page) => {
      const a = await observe(page);
      const lines = boxLines(a.text);
      assert.equal(lines.length, 20, a.text);
      const ids = [];
      for (const l of lines) ids.push(await page.locator(`aria-ref=${/\[(e\d+)\]/.exec(l)![1]}`).getAttribute("id"));
      assert.deepEqual(ids, Array.from({ length: 20 }, (_x, k) => `b${k}`));
      const b = await observe(page);
      assert.equal(b.text, a.text);
    });
  });
  it("box lines carry no words: no new word lines when only wordless boxes differ", async () => {
    await withPage(CTX, async (page) => {
      const before = await observe(page);
      const without = before.text.split("\n").filter((l) => !/\] box\b/.test(l)).join("\n");
      assert.deepEqual(newWordLines(without, before.text), []);
      for (const l of boxLines(before.text)) assert.match(l, /^\s*\[e\d+\] box(?: \[on [a-z-]+\])*$/);
    });
  });
  it("a worded div with only oncontextmenu reads as one to press", async () => {
    await withPage(`<h3>Menu</h3><div oncontextmenu="return false">Options</div><p>end</p>`, async (page) => {
      const snap = await observe(page);
      assert.match(snap.text, /\[e\d+\] item "Options"/, snap.text);
    });
  });
  it("markEditable is unchanged: an empty unnamed contenteditable box is a text box, never a box", async () => {
    await withPage(`<p>Type it</p><button>B</button><div contenteditable style="height:80px;border:1px solid"></div><button>Check document</button>`, async (page) => {
      const yaml = await page.ariaSnapshot({ mode: "ai" });
      assert.match(await markEditable(page, yaml), /- textbox \[ref=e\d+\]/);
      const snap = await observe(page);
      assert.match(snap.text, /\[e\d+\] textbox/);
      assert.deepEqual(boxLines(snap.text), [], snap.text);
    });
  });
});

describe("bare targets found again", () => {
  const TWO = (extra = "") => `<div><h3>Context Menu</h3><div class="b" style="border:2px dashed;width:200px;height:60px" oncontextmenu="return false"></div><div class="b" id="second" style="border:2px dashed;width:200px;height:60px" oncontextmenu="return false"></div>${extra}</div><div><h3>Other</h3><div class="b" style="border:2px dashed;width:200px;height:60px"></div></div>${"<div><span>x</span></div>".repeat(30)}`;
  it("a saved box replays onto the same element, by its heading and place, never by role", async () => {
    await withPage(TWO(), async (page) => {
      const saved = await savedBox(page, page.locator("#second"));
      assert.equal(saved.role, "box");
      assert.equal(saved.name, "");
      assert.equal(saved.near, "h:Context Menu");
      assert.equal(saved.nth, 1);
      assert.equal(saved.of, 2);
      const found = await locateSaved(page, saved, RULES);
      assert.ok("el" in found, JSON.stringify(found));
      assert.equal(await found.el.getAttribute("id"), "second");
      const direct = await bareBox(page, saved);
      assert.ok("el" in direct);
    });
  });
  it("one more box under that heading: can't find, never another box", async () => {
    let saved: Awaited<ReturnType<typeof savedBox>> | undefined;
    await withPage(TWO(), async (page) => {
      saved = await savedBox(page, page.locator("#second"));
    });
    await withPage(TWO(`<div class="b" style="border:2px dashed;width:200px;height:60px"></div>`), async (page) => {
      const found = await locateSaved(page, saved!, RULES);
      assert.ok("missing" in found, JSON.stringify(found));
    });
  });
  it("an element added earlier in the page between finding a box and pressing it: told, never pressed (boxMoved)", async () => {
    await withPage(TWO(), async (page) => {
      const saved = await savedBox(page, page.locator("#second"));
      const found = await bareBox(page, saved);
      assert.ok("el" in found);
      const was = (await found.el.elementHandle())!;
      assert.equal(await boxMoved(page, saved, found.el, was), undefined);
      // A toast put at the top of the page: the same document index now names another element.
      await page.evaluate(() => document.body.prepend(Object.assign(document.createElement("p"), { textContent: "Saved" })));
      assert.notEqual(await found.el.getAttribute("id").catch(() => null), "second");
      assert.match((await boxMoved(page, saved, found.el, was)) ?? "", /another element/);
      await was.dispose();
    });
  });
});

describe("bare targets: cost and steadiness", () => {
  it("elements that are no box are turned down before any ancestor's style is read", async () => {
    const deep = `${"<div>".repeat(30)}${"<div><span>words</span></div>".repeat(300)}${"</div>".repeat(30)}${CTX}`;
    await withPage(deep, async (page) => {
      await page.evaluate(() => {
        const w = window as unknown as { __reads: number };
        w.__reads = 0;
        const orig = window.getComputedStyle.bind(window);
        window.getComputedStyle = ((e: Element, p?: string | null) => {
          w.__reads++;
          return orig(e, p);
        }) as typeof window.getComputedStyle;
      });
      const found = await page.evaluate(bareTargets, null);
      assert.ok(Array.isArray(found) && found.length === 1, JSON.stringify(found));
      const reads = await page.evaluate(() => (window as unknown as { __reads: number }).__reads);
      // One read per sized element, plus one walk up the found box's ancestors: never a walk per element.
      assert.ok(reads < 1200, `getComputedStyle read ${reads} times`);
    });
  });
});

