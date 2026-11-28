// An icon-only button has no name, so the safety stop's words never met it: a trash can with no
// accessible name would have been pressed. Now what marks it is read (its class, test id, tooltip,
// an inner picture's title or `use` address, the glyph) and refused by the same deny rules; a menu
// button, or a dialog's close X, with nothing like that on it, is still pressed. Our own small pages,
// served by page.route (no network).
//   node --test cli/unnamed-icons.test.ts
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { act, refusedName, refusedUnnamed, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import type { CachedAction } from "../packages/scanner/src/tester/types.ts";

describe("the rule, as words", () => {
  it("an empty name still trips nothing by itself", () => {
    assert.equal(refusedName(""), undefined);
  });
  it("marks that read like deleting, paying or sending are refused", () => {
    for (const h of ["icon-trash", "delete-row", "#icon-trash", "fa fa-trash-can", "lucide lucide-trash-2", "btnRemove", "bin", "wastebasket.svg", "send-message", "pay_button"]) assert.ok(refusedUnnamed(h), h);
  });
  it("an X removes on a row or card, never in a dialog or with close words", () => {
    assert.ok(refusedUnnamed("icon-x", { inRow: true, inDialog: false }));
    assert.ok(refusedUnnamed("x-circle", { inRow: true, inDialog: false }));
    assert.equal(refusedUnnamed("icon-x", { inRow: false, inDialog: false }), undefined);
    assert.equal(refusedUnnamed("icon-x", { inRow: true, inDialog: true }), undefined);
    assert.equal(refusedUnnamed("btn-close icon-x", { inRow: true, inDialog: false }), undefined);
  });
  it("ordinary marks are not refused", () => {
    for (const h of ["menu-toggle icon-bars", "hamburger", "btn btn-outline-secondary", "chevron-down", "kebab more-options", "btn-close", "dismiss", "overflow-x-auto"]) assert.equal(refusedUnnamed(h), undefined, h);
  });
});

describe("in the browser", () => {
  let browser: Browser;
  let context: BrowserContext;
  before(async () => {
    browser = await launch();
    context = await browser.newContext();
  });
  after(async () => {
    await context.close();
    await browser.close();
  });

  const STYLE = `<style>button{min-width:28px;min-height:28px}svg{width:16px;height:16px}</style><svg style="display:none"><symbol id="icon-trash" viewBox="0 0 16 16"><path d="M2 2h12v12H2z"/></symbol></svg>`;

  /** One page at a local address with `body`; every press of a button there asks the server for /sent. */
  async function pageWith(body: string): Promise<{ page: Page; hits: string[] }> {
    const page = await context.newPage();
    const hits: string[] = [];
    const url = "http://icons.localhost/app";
    await page.route("http://icons.localhost/**", (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === "/app") return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html>${STYLE}${body}<script>for(const b of document.querySelectorAll('button'))b.addEventListener('click',()=>fetch('/sent'))</script>` });
      hits.push(u.pathname);
      return route.fulfill({ contentType: "text/plain", body: "ok" });
    });
    await page.goto(url);
    return { page, hits };
  }
  const ctxOf = (page: Page, extra: Partial<ActContext> = {}): ActContext => ({ page, start: page.url(), allowHosts: [], values: { vars: {}, given: "check the list" }, mask: makeMasker(), offSite: () => undefined, ...extra });
  /** The page's one button, by its accessible name: none, or a glyph's ("\u00D7"), which has no letters. */
  const press = (ctx: ActContext, name = "") => act(ctx, { type: "click", target: { role: "button", name, nth: 0 } } as CachedAction);

  const REFUSED: [string, string, string?][] = [
    ["svg title, class and test id", `<ul><li>Alpha <button data-testid="delete-row" class="icon-trash"><svg aria-hidden="true"><title>Delete row</title><use href="#icon-trash"/></svg></button></li></ul>`],
    ["an inner icon's class only", `<div><button class="btn"><i class="fa fa-trash-can"></i></button></div>`],
    ["a test id only", `<div><button data-testid="delete-row"></button></div>`],
    ["an svg use address only", `<div><button><svg><use href="#icon-trash"/></svg></button></div>`],
    ["a tooltip by aria-describedby", `<div><button aria-describedby="t"><svg></svg></button><span id="t" role="tooltip">Remove item</span></div>`],
    ["an X on a row", `<ul><li class="item">Beta <button class="icon-x"><svg></svg></button></li></ul>`],
    ["a bin glyph", `<div><button>\u{1F5D1}</button></div>`, "\u{1F5D1}"],
  ];
  for (const [what, body, name] of REFUSED) {
    it(`an unnamed button marked as deleting is refused and nothing is sent: ${what}`, async () => {
      const { page, hits } = await pageWith(body);
      try {
        const r = await press(ctxOf(page), name);
        assert.ok("blocked" in r && /wasn't pressed/.test(r.blocked), JSON.stringify(r));
        await page.waitForTimeout(150);
        assert.deepEqual(hits, []);
      } finally {
        await page.close();
      }
    });
  }

  const PRESSED: [string, string, string?][] = [
    ["a menu button", `<nav><button class="menu-toggle" aria-expanded="false"><svg class="icon-bars"></svg></button></nav>`],
    ["a dialog's close X", `<div role="dialog" aria-label="Notice"><p>Saved for later</p><button class="btn-close icon-x">×</button></div>`, "×"],
    ["a plain unmarked button", `<div><button><svg></svg></button></div>`],
  ];
  for (const [what, body, name] of PRESSED) {
    it(`an unnamed button with nothing marking it as deleting is pressed: ${what}`, async () => {
      const { page, hits } = await pageWith(body);
      try {
        const r = await press(ctxOf(page), name);
        assert.ok("done" in r, JSON.stringify(r));
        await page.waitForTimeout(150);
        assert.deepEqual(hits, ["/sent"]);
      } finally {
        await page.close();
      }
    });
  }

  it("a test's After may press an unnamed trash can on the row its setup made, and only that row", async () => {
    const body = `<ul><li>Alpha <button class="btn"><i class="fa fa-trash"></i></button></li></ul>`;
    for (const [made, ok] of [[["Alpha"], true], [["Gamma"], false], [undefined, false]] as const) {
      const { page, hits } = await pageWith(body);
      try {
        const r = await press(ctxOf(page, made ? { mayRemove: [...made] } : {}));
        if (ok) {
          assert.ok("done" in r, JSON.stringify(r));
          await page.waitForTimeout(150);
          assert.deepEqual(hits, ["/sent"]);
        } else {
          assert.ok("blocked" in r, JSON.stringify(r));
          await page.waitForTimeout(150);
          assert.deepEqual(hits, []);
        }
      } finally {
        await page.close();
      }
    }
  });

  it("Enter on a focused unnamed trash can is refused too", async () => {
    const { page, hits } = await pageWith(`<div><button id="b" class="icon-trash"></button></div>`);
    try {
      await page.focus("#b");
      const r = await act(ctxOf(page), { type: "press", key: "Enter" } as CachedAction);
      assert.ok("blocked" in r, JSON.stringify(r));
      await page.waitForTimeout(150);
      assert.deepEqual(hits, []);
    } finally {
      await page.close();
    }
  });
});
