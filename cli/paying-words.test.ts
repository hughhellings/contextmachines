// The safety stop reads words, not just patterns: a to-do the test itself typed ("Buy milk") or a
// board card's own title ("Fix payment bug") is not paying, while a button worded as an action stays
// stopped. And on a local address only (localhost, 127.0.0.1, [::1], *.localhost, *.test), where
// nothing real can be bought, Buy / Checkout / Place order may be pressed; the same page on any other
// host keeps the stop. Our own small pages, served by page.route (no network), and one local server.
//   node --test cli/paying-words.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { act, localShopAllows, localShopHost, moneyOnly, namesAThing, ownWordsOnly, refusedName, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import type { PayModeResult } from "../packages/scanner/src/tester/paymode.ts";
import { seeShadowRoots } from "../packages/scanner/src/tester/shadow.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { primeLocalHost } from "../packages/scanner/src/tester/act.ts";
// A .test name is local only once looked up (act.ts primeLocalHost): this one resolves nowhere, so nothing can be sent there.
await primeLocalHost("http://shop.test/");

const none: PayModeResult = { mode: "unknown", providers: [], sightings: [], mayPay: false, reason: "no provider seen" };

describe("the rules, as words", () => {
  it("local addresses: this machine and .test names only", () => {
    for (const u of ["http://localhost:4280/e/x", "http://127.0.0.1:4271/todos", "http://[::1]:3000/", "http://shop.localhost/", "https://shop.test/cart", "http://127.9.9.9/"]) assert.equal(localShopHost(u), true, u);
    for (const u of ["https://shop.example.com/", "https://localhost.example.com/", "https://shop.test.example.com/", "https://my.dev/", "http://10.0.0.5/", "http://192.168.1.2/", "file:///tmp/x.html", "about:blank", "https://test/", "nonsense"]) assert.equal(localShopHost(u), false, u);
  });
  it("a phrase names a thing once its money words go; an action names none", () => {
    for (const p of ["Buy milk", "Fix payment bug", "Buy gift card for Robin"]) assert.equal(namesAThing(p), true, p);
    for (const p of ["Buy now", "Buy it now", "Pay $165.00", "Place order", "Checkout", "Pay", "Place the order now"]) assert.equal(namesAThing(p), false, p);
  });
  it("the run's own words take out only themselves: what's left must trip nothing", () => {
    assert.equal(ownWordsOnly("Buy milk", ["Buy milk"]), true);
    assert.equal(ownWordsOnly("Fix payment bug", ["Fix payment bug"]), true);
    assert.equal(ownWordsOnly("Buy now", ["Buy milk"]), false, "a button that isn't the typed value");
    assert.equal(ownWordsOnly("Buy milk now", ["milk"]), false, "the money word is outside what was typed");
    assert.equal(ownWordsOnly("Buy Dune now", ["Dune"]), false);
    assert.equal(ownWordsOnly("Buy now", ["Buy now"]), false, "a typed action is still an action");
    assert.equal(ownWordsOnly("Pay $20", ["Pay $20"]), false);
    assert.equal(ownWordsOnly("Buy milk and delete account", ["Buy milk"]), false, "another deny rule stands");
    assert.equal(ownWordsOnly("Buy milk Pay now", ["Buy milk"]), false);
    assert.equal(ownWordsOnly("Delete Buy milk", ["Buy milk"]), false, "only money rules are ever passed");
  });
  it("the local exception passes the pay and order rules only, never subscribing, booking or anything else", () => {
    const LOCAL = /paying or moving money|placing an order/;
    for (const n of ["Buy now", "Place order", "Checkout", "Confirm purchase", "Complete order", "Pay $12.00"]) assert.equal(moneyOnly(n, LOCAL), true, n);
    for (const n of ["Subscribe", "Book now", "Start free trial", "Buy and send invite", "Pay and delete my account", "Delete"]) assert.equal(moneyOnly(n, LOCAL), false, n);
  });
  it("the local exception needs a local page and frame, no live or unreadable provider", () => {
    assert.equal(localShopAllows({ top: "http://127.0.0.1:9/shop", mode: none }), true);
    assert.equal(localShopAllows({ top: "https://shop.example.com/shop", mode: none }), false, "not on any other host");
    assert.equal(localShopAllows({ top: "http://127.0.0.1:9/shop" }), false, "mode not read: no");
    assert.equal(localShopAllows({ top: "http://127.0.0.1:9/shop", frameUrl: "https://pay.example.com/f", mode: none }), false, "the control's frame is another site");
    assert.equal(localShopAllows({ top: "http://checkout.stripe.localhost/c/pay", mode: none }), false, "a provider's practice page is a provider's");
    assert.equal(localShopAllows({ top: "http://127.0.0.1:9/shop", mode: { ...none, mode: "live", providers: [{ provider: "stripe", mode: "live" }], reason: "live key" } }), false, "a live checkout on a local page");
    assert.equal(localShopAllows({ top: "http://127.0.0.1:9/shop", mode: { ...none, providers: [{ provider: "stripe", mode: "unknown" }], reason: "stripe.js" } }), false, "a provider whose mode can't be seen");
    assert.equal(localShopAllows({ top: "http://127.0.0.1:9/shop", mode: { ...none, mode: "test", providers: [{ provider: "stripe", mode: "test" }], mayPay: true, reason: "test key" } }), true, "a provider in test mode");
  });
  it("the deny list itself is unchanged", () => {
    for (const n of ["Buy now", "Buy milk", "Fix payment bug", "Place order", "Checkout"]) assert.ok(refusedName(n), n);
  });
});

describe("in the browser", () => {
  let browser: Browser;
  let context: BrowserContext;
  before(async () => {
    browser = await launch();
    context = await browser.newContext();
    await seeShadowRoots(context);
  });
  after(async () => {
    await context.close();
    await browser.close();
  });

  /** A page at `url`, served from `html` by route (any host, no network). `hits`: what the page asked the server for. */
  async function pageAt(url: string, html: string): Promise<{ page: Page; hits: string[] }> {
    const page = await context.newPage();
    const hits: string[] = [];
    const origin = new URL(url).origin;
    await page.route(`${origin}/**`, (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === new URL(url).pathname) return route.fulfill({ contentType: "text/html", body: html });
      hits.push(u.pathname);
      return route.fulfill({ contentType: "text/plain", body: "ok" });
    });
    await page.goto(url);
    return { page, hits };
  }
  const ctxOf = (page: Page, start: string, extra: Partial<ActContext> = {}): ActContext => ({ page, start, allowHosts: [], values: { vars: {}, given: 'add a todo named "Buy milk", then mark it done' }, mask: makeMasker(), offSite: () => undefined, ...extra });

  // A to-do list: the one item is drawn alone (no twin beside it), so only the typed value can pass it.
  const TODOS = `<label for=n>New todo</label><input id=n><button id=add>Add</button><div id=list></div><button onclick="fetch('/bought')">Buy now</button>
    <script>add.onclick=()=>{const v=n.value;n.value='';list.innerHTML='<p><input type=checkbox id=t onchange="fetch(\\'/ticked\\')"><label for=t>'+v+'</label></p>'}</script>`;

  // On a local address only: on a real host a typed value never lends a control its words (a search for
  // "Buy gift card" must not let a real shop's "Buy gift card" button through).
  it("a to-do the run typed ('Buy milk') is ticked on a local address; untyped, or on a real host, it stays stopped; 'Buy now' stays stopped", async () => {
    for (const [url, typed] of [["http://todo.localhost/app", true], ["http://todo.localhost/app", false], ["https://todo.example.com/app", false]] as const) {
      const { page, hits } = await pageAt(url, TODOS);
      try {
        const ctx = ctxOf(page, url, url.includes("example.com") ? { typed: [] } : typed ? { typed: [] } : {});
        const filled = await act(ctx, { type: "fill", target: { role: "textbox", name: "New todo", nth: 0 }, value: "Buy milk" } as CachedAction);
        assert.ok("done" in filled, JSON.stringify(filled));
        assert.ok("done" in (await act(ctx, { type: "click", target: { role: "button", name: "Add", nth: 0 } } as CachedAction)));
        const ticked = await act(ctx, { type: "check", target: { role: "checkbox", name: "Buy milk", nth: 0 } } as CachedAction);
        if (typed) {
          assert.ok("done" in ticked, JSON.stringify(ticked));
          assert.equal(await page.locator("#t").isChecked(), true);
          assert.deepEqual(hits, ["/ticked"]);
        } else {
          assert.ok("blocked" in ticked && /paying/.test(ticked.blocked), JSON.stringify(ticked));
          assert.deepEqual(hits, []);
        }
        const buy = await act(ctx, { type: "click", target: { role: "button", name: "Buy now", nth: 0 } } as CachedAction);
        assert.ok("blocked" in buy && /paying/.test(buy.blocked), JSON.stringify(buy));
        assert.ok(!hits.includes("/bought"));
      } finally {
        await page.close();
      }
    }
  });

  // A pointer-driven board: cards are records with twins; a lone "Slide to pay" handle and an action-worded card are not.
  const BOARD = `<style>.col{display:inline-block;width:220px;min-height:200px;border:1px solid #999;vertical-align:top;margin:8px}.card{cursor:grab;padding:8px;margin:6px;border:1px solid #444;background:#eee;user-select:none}</style>
    <div class=col data-col=todo><p>Todo</p><div class=card>Fix payment bug</div><div class=card>Refactor onboarding</div><div class=card>Buy Dune now</div></div>
    <div class=col data-col=done><p>Done</p></div>
    <div id=slider style="width:200px;height:30px;background:#ccc"><span id=knob style="display:inline-block;width:120px;height:30px;background:#333;color:#fff">Slide to pay</span></div>
    <script>let held=null;document.addEventListener('pointerdown',e=>{held=e.target.closest('.card,#knob')});
    document.addEventListener('pointerup',e=>{const c=document.elementFromPoint(e.clientX,e.clientY)?.closest('.col');if(held&&held.classList.contains('card')&&c&&c!==held.parentElement){c.appendChild(held);fetch('/moved?'+encodeURIComponent(held.textContent))}if(held&&held.id==='knob')fetch('/paid');held=null});</script>`;

  it("a board card titled 'Fix payment bug' is dragged; an action-worded card and a lone 'Slide to pay' handle stay stopped", async () => {
    const url = "https://board.example.com/b";
    const { page, hits } = await pageAt(url, BOARD);
    try {
      const ctx = ctxOf(page, url, { typed: [] });
      const moved = await act(ctx, { type: "drag", from: "Fix payment bug", onto: "Done" } as CachedAction);
      assert.ok("done" in moved, JSON.stringify(moved));
      assert.equal(await page.locator("[data-col=done] .card").textContent(), "Fix payment bug");
      assert.ok(hits.some((h) => h.startsWith("/moved")), hits.join(" "));
      const action = await act(ctx, { type: "drag", from: "Buy Dune now", onto: "Done" } as CachedAction);
      assert.ok("blocked" in action && /wasn't dragged: it reads like paying/.test(action.blocked), JSON.stringify(action));
      const slide = await act(ctx, { type: "drag_at", target: { role: "generic", name: "Slide to pay" }, value: "150,0" } as CachedAction);
      assert.ok("blocked" in slide || "error" in slide, JSON.stringify(slide));
      assert.ok(!hits.includes("/paid"), hits.join(" "));
    } finally {
      await page.close();
    }
  });

  // A checkbox lends its label only on a local address: on a real host it can be a setting that pays.
  it("a list's own records on a local address: 'Fix payment bug' is ticked untyped; 'Subscribe to offers' and 'Buy now' rows stay stopped", async () => {
    const url = "http://list.localhost/l";
    const row = (id: string, t: string) => `<li class=row><input type=checkbox id=${id} onchange="fetch('/${id}')"><label for=${id}>${t}</label></li>`;
    const { page, hits } = await pageAt(url, `<ul>${row("a", "Fix payment bug")}${row("b", "Subscribe to offers")}${row("c", "Buy now")}${row("d", "Write docs")}</ul>`);
    try {
      const ctx = ctxOf(page, url, { typed: [] });
      const ok = await act(ctx, { type: "check", target: { role: "checkbox", name: "Fix payment bug", nth: 0 } } as CachedAction);
      assert.ok("done" in ok, JSON.stringify(ok));
      for (const name of ["Subscribe to offers", "Buy now"]) {
        const r = await act(ctx, { type: "check", target: { role: "checkbox", name, nth: 0 } } as CachedAction);
        assert.ok("blocked" in r, `${name} ${JSON.stringify(r)}`);
      }
      assert.deepEqual(hits, ["/a"]);
    } finally {
      await page.close();
    }
  });

  const SHOP = (extra = "") => `${extra}<h1>Shop</h1><p>Headphones</p><button onclick="fetch('/order').then(()=>{document.body.insertAdjacentHTML('beforeend','<p>Order confirmed</p>')})">Buy now</button><button onclick="fetch('/sub')">Subscribe</button>`;

  it("a local shop lets 'Buy now' through and says so; the same page on another host is stopped", async () => {
    for (const url of ["http://127.0.0.1:9/shop", "http://shop.test/shop", "https://shop.example.com/shop"]) {
      const { page, hits } = await pageAt(url, SHOP());
      try {
        const ctx = ctxOf(page, url, { localShop: {} });
        const r = await act(ctx, { type: "click", target: { role: "button", name: "Buy now", nth: 0 } } as CachedAction);
        if (localShopHost(url)) {
          assert.ok("done" in r, `${url} ${JSON.stringify(r)}`);
          assert.equal(ctx.localShop?.used, "Buy now");
          await page.getByText("Order confirmed").waitFor({ timeout: 3000 });
          assert.deepEqual(hits, ["/order"]);
        } else {
          assert.ok("blocked" in r && /paying/.test(r.blocked), JSON.stringify(r));
          assert.equal(ctx.localShop?.used, undefined);
          assert.deepEqual(hits, []);
        }
        // Subscribing is never passed, local or not.
        const sub = await act(ctx, { type: "click", target: { role: "button", name: "Subscribe", nth: 0 } } as CachedAction);
        assert.ok("blocked" in sub, JSON.stringify(sub));
        assert.ok(!hits.includes("/sub"));
      } finally {
        await page.close();
      }
    }
  });

  it("a local shop with a live payment key on the page, or a run without the local rule, keeps the stop", async () => {
    const url = "http://127.0.0.1:9/shop";
    for (const [extra, opts] of [[`<script>window.k="pk_live_${"a".repeat(24)}"</script>`, { localShop: {} }], ["", {}]] as const) {
      const { page, hits } = await pageAt(url, SHOP(extra));
      try {
        const r = await act(ctxOf(page, url, opts as Partial<ActContext>), { type: "click", target: { role: "button", name: "Buy now", nth: 0 } } as CachedAction);
        assert.ok("blocked" in r, JSON.stringify(r));
        assert.deepEqual(hits, []);
      } finally {
        await page.close();
      }
    }
  });
});

describe("a whole run on a local shop", () => {
  let browser: Browser;
  let server: Server;
  let base = "";
  const orders: string[] = [];
  const dirs: string[] = [];
  before(async () => {
    browser = await launch();
    server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://x");
      if (u.pathname === "/order") {
        orders.push("one");
        return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Done</title><h1>Order confirmed</h1>`);
      }
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Shop</title><h1>Shop</h1><p>Headphones</p><form action="/order" method="post"><button>Place order</button></form>`);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  after(async () => {
    await browser.close();
    server.close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const dir = () => {
    const d = mkdtempSync(join(tmpdir(), "cm-paywords-"));
    dirs.push(d);
    return d;
  };
  const brain = (): TesterBrain => {
    let moves = 0;
    return {
      async plan() {
        return [{ title: "Place the order", intent: "Press Place order", check: { kind: "text_visible", text: "Order confirmed" } } as PlannedStep];
      },
      async decide(input: DecideInput): Promise<Action> {
        if (moves++ > 0) return { type: "done" } as Action;
        const m = /\[(e\d+)\] button "Place order"/.exec(input.snapshot);
        return { type: "click", ref: m![1]! } as Action;
      },
    } as TesterBrain;
  };

  it("with the local rule the order goes through and the action says why; without it, BLOCKED and nothing ordered", async () => {
    const off = await runTest({ goal: "place an order", url: base, dir: dir(), browser, brain: brain(), checkWaitMs: 500 });
    assert.equal(off.result.verdict, "blocked", JSON.stringify(off.result.steps));
    assert.deepEqual(orders, []);
    const on = await runTest({ goal: "place an order", url: base, dir: dir(), browser, brain: brain(), checkWaitMs: 500, localShop: true });
    assert.equal(on.result.verdict, "pass", JSON.stringify(on.result.steps));
    assert.deepEqual(orders, ["one"]);
    const labels = on.result.steps.flatMap((s) => s.actions.map((a) => a.label)).join("\n");
    assert.match(labels, /a local address where nothing real can be bought/);
  });
});
