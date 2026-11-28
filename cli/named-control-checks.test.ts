// Checks and guards that got a working flow wrong, each with
// a trap so none of them makes a wrong PASS more likely. Our own small local pages only.
//   node --test cli/named-control-checks.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { contextsWith, freshAgain } from "../packages/scanner/src/tester/fresh.ts";
import { markEditable, observe } from "../packages/scanner/src/tester/observe.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { guessedLinkAddress, keepSeen, linkNameFits, namedControlMissing, nearWording } from "../packages/scanner/src/tester/run.ts";
import type { SnapTarget } from "../packages/scanner/src/tester/observe.ts";

const t = (ref: string, role: string, name: string) => ({ ref, role, name, nth: 0 }) as unknown as SnapTarget;

describe("keepSeen and the named-control guard", () => {
  it("keeps a control seen in an earlier look though its number now names another", () => {
    const one = keepSeen(undefined, [t("e5", "item", "Account")]);
    const two = keepSeen(one, [t("e5", "item", "Billing ›")]);
    assert.deepEqual(two.map((x) => x.name), ["Account", "Billing ›"]);
    assert.equal(namedControlMissing("find Redeem voucher under the Account menu", "Hover the Account menu", two), undefined);
  });
  it("counts the control a step's own action used (a hovered menu)", () => {
    const seen = [{ role: "item", name: "Billing ›" }];
    assert.equal(namedControlMissing("find Redeem voucher under the Account menu", "Hover the Account menu", [...seen, { role: "item", name: "Account" }]), undefined);
  });
  it("trap: still names the menu when no look and no action had it", () => {
    assert.equal(namedControlMissing("find Redeem voucher under the Account menu", "Hover the Account menu", [{ role: "item", name: "Billing ›" }])?.name, "Account");
  });
});

describe("nearWording", () => {
  const goal = "move the Design review card into the Done column";
  it("takes the page's new line said in other small words", () => {
    assert.equal(nearWording("Design review is in done", goal, "Board\nDesign review is done\nDone column", "Board\nDesign review is in todo"), "Design review is done");
    assert.equal(nearWording("Design review is done", goal, "Design review is now in done", "x"), "Design review is now in done");
  });
  it("trap: never a line that says not", () => {
    assert.equal(nearWording("Design review is in done", goal, "Design review is not done", ""), undefined);
    assert.equal(nearWording("Design review is in done", goal, "Design review isn't done", ""), undefined);
  });
  it("trap: never a line the step began with, the exact check, a quoted check or another word", () => {
    assert.equal(nearWording("Design review is in done", goal, "Design review is done", "Design review is done"), undefined);
    assert.equal(nearWording("Design review is in done", goal, "Design review is in done", ""), undefined);
    assert.equal(nearWording("Design review is in done", 'check it says "Design review is in done"', "Design review is done", ""), undefined);
    assert.equal(nearWording("Design review is in done", goal, "Design review is in todo", ""), undefined);
    assert.equal(nearWording("Design review is in done", goal, "Design review is really done", ""), undefined);
  });
  it("trap: never a check of one or two words", () => {
    assert.equal(nearWording("in done", goal, "done", ""), undefined);
  });
});

describe("guessedLinkAddress and linkNameFits", () => {
  it("knows a word guessed from the link's name", () => {
    assert.equal(guessedLinkAddress("docs", "open the Docs link, then go back to the controls page", 'Open the Docs link Click the "Docs" link (Documentation)'), true);
    assert.equal(linkNameFits("Documentation", "docs"), true);
    assert.equal(linkNameFits("Docs", "/docs"), true);
  });
  it("trap: not when the person names an address, or the step opens no link", () => {
    assert.equal(guessedLinkAddress("docs", "open the Docs link; the url should have /docs", "Open the Docs link"), false);
    assert.equal(guessedLinkAddress("docs", "open the Docs page", "Go to the Docs page"), false);
    assert.equal(guessedLinkAddress("docs/v2", "open the Docs link", "Open the Docs link"), false);
    assert.equal(linkNameFits("Pricing", "docs"), false);
  });
});

describe("freshAgain", () => {
  it("a done line this step's press brought again next to another thing", () => {
    assert.deepEqual(freshAgain(["Order confirmed"], [["Wireless Headphones $40.00 Order confirmed"]], [["Pocket Speaker $35.00 Order confirmed"]]), ["Order confirmed"]);
  });
  it("trap: a press that changed nothing brings no line", () => {
    assert.deepEqual(freshAgain(["Order confirmed"], [["Wireless Headphones $40.00 Order confirmed"]], [["Wireless Headphones $40.00 Order confirmed"]]), []);
  });
  it("trap: never next to an error", () => {
    assert.deepEqual(freshAgain(["Order confirmed"], [["A Order confirmed"]], [["B Order confirmed; payment failed"]]), []);
  });
});

describe("in a browser", () => {
  let browser: Browser;
  before(async () => {
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
  });
  it("contextsWith says the card around a done line", async () => {
    const page = await browser.newPage();
    await page.setContent(`<ul><li><p>Wireless Headphones</p><button>Buy now</button></li><li><p>Pocket Speaker</p><p>Order confirmed</p></li></ul>`);
    const c = await page.evaluate(contextsWith, "Order confirmed");
    assert.deepEqual(c.map((x) => x.replace(/\s+/g, " ")), ["Pocket Speaker Order confirmed"]);
    await page.close();
  });
  it("an empty contenteditable box with no role is numbered as a text box the actor can type in", async () => {
    const page = await browser.newPage();
    await page.setContent(`<p>Type "release approved"</p><button>B</button><div contenteditable aria-label="Editor" style="height:80px;border:1px solid"></div><button>Check document</button>`);
    const snap = await observe(page);
    const box = [...snap.refs.entries()].find(([, x]) => x.role === "textbox");
    assert.ok(box, snap.text);
    await page.locator(`aria-ref=${box![0]}`).fill("release approved");
    assert.equal(await page.locator("[contenteditable]").innerText(), "release approved");
    const again = await markEditable(page, await page.ariaSnapshot({ mode: "ai" }));
    assert.match(again, /textbox "Editor" \[.*ref=e\d+\]: release approved/);
    await page.close();
  });
  it("an empty unnamed contenteditable box the outline skipped is put back at its number", async () => {
    const page = await browser.newPage();
    await page.setContent(`<p>Type it</p><button>B</button><div contenteditable style="height:80px;border:1px solid"></div><button>Check document</button>`);
    const snap = await observe(page);
    const box = [...snap.refs.entries()].find(([, x]) => x.role === "textbox");
    assert.ok(box, snap.text);
    await page.locator(`aria-ref=${box![0]}`).fill("release approved");
    assert.equal(await page.locator("[contenteditable]").innerText(), "release approved");
    await page.close();
  });
  it("trap: a page with no bare editable box keeps its outline as it was", async () => {
    const page = await browser.newPage();
    await page.setContent(`<p>Hello</p><div></div><button>Go</button><div role="textbox" contenteditable aria-label="Body"></div>`);
    const yaml = await page.ariaSnapshot({ mode: "ai" });
    assert.equal(await markEditable(page, yaml), yaml);
    await page.close();
  });
});
