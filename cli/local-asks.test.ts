// The local-address rule for the other stops, as the local shop is for buying: on a local address only
// (localhost, 127.x, [::1], *.localhost, *.test), a delete, a "send code" press, or a browser dialog the
// goal itself asks for goes through. A real host keeps every stop, and so does a local page whose goal
// doesn't ask. Our own small pages, served by page.route (no network), and one local server.
//   node --test cli/local-asks.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { act, goalAsks, localAskAllows, localDialogAnswer, promptValue, visibleWordsAllow, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { primeLocalHost } from "../packages/scanner/src/tester/act.ts";
// A .test name is local only once looked up (act.ts primeLocalHost): this one resolves nowhere, so nothing can be sent there.
await primeLocalHost("http://shop.test/");

const LOCAL = "http://localhost:4280/e/x";
const REAL = "https://shop.example.com/x";

describe("the rule, as words", () => {
  it("reads what a goal asks for, and not a negated ask", () => {
    assert.deepEqual(goalAsks("delete an address and check it is gone from the list"), ["remove"]);
    assert.deepEqual(goalAsks("read the verification code it shows, enter it, and submit"), ["send_code"]);
    assert.deepEqual(goalAsks("Handle a chain of native alert, confirm, and prompt dialogs to finish checkout."), ["dialog"]);
    assert.deepEqual(goalAsks("add a todo and mark it done"), []);
    assert.deepEqual(goalAsks("edit the profile, but don't delete anything"), []);
    assert.deepEqual(goalAsks("save the draft without discarding it"), []);
  });

  it("a non-local host still refuses", () => {
    for (const top of [REAL, "https://localhost.example.com/", "http://10.0.0.5/", "https://my.dev/"]) {
      assert.equal(localAskAllows("Delete", { top, goal: "delete an address" }), false, top);
      assert.equal(localAskAllows("Send code", { top, goal: "send the verification code and enter it" }), false, top);
    }
  });

  it("a local host whose goal does not ask still refuses", () => {
    assert.equal(localAskAllows("Delete", { top: LOCAL, goal: "add an address" }), false);
    assert.equal(localAskAllows("Discard draft", { top: LOCAL, goal: "send the payment" }), false);
    assert.equal(localAskAllows("Send code", { top: LOCAL, goal: "add an address" }), false);
    assert.equal(localAskAllows("Delete", { top: LOCAL, goal: "update the address, do not delete it" }), false);
  });

  it("a local host whose goal asks proceeds, for exactly what it asks", () => {
    for (const top of [LOCAL, "http://127.0.0.1:9/a", "http://[::1]:3000/", "http://app.localhost/", "https://shop.test/"]) {
      assert.equal(localAskAllows("Delete", { top, goal: "delete an address" }), true, top);
      assert.equal(localAskAllows("Send code", { top, goal: "read the verification code, enter it" }), true, top);
    }
    // Asked to delete: sending, paying or a mixed name stay refused.
    assert.equal(localAskAllows("Send code", { top: LOCAL, goal: "delete an address" }), false);
    assert.equal(localAskAllows("Pay and delete", { top: LOCAL, goal: "delete an address" }), false);
    assert.equal(localAskAllows("Delete my account and send invite", { top: LOCAL, goal: "delete the item" }), false);
    // Asked to send a code: only the whole "send code" phrases, never a message or an invite.
    assert.equal(localAskAllows("Send message", { top: LOCAL, goal: "send the verification code" }), false);
    assert.equal(localAskAllows("Send invite", { top: LOCAL, goal: "send the verification code" }), false);
    // The control's own frame must be local too.
    assert.equal(localAskAllows("Delete", { top: LOCAL, frameUrl: "https://widget.example.com/f", goal: "delete an address" }), false);
  });

  it("a lying label: the visible words count on a local page only, when the goal names them", () => {
    const ok = () => true;
    assert.equal(visibleWordsAllow({ name: "Discard draft", text: "Submit payment", top: LOCAL, goal: "send the payment", visibleOk: ok }), true);
    assert.equal(visibleWordsAllow({ name: "Discard draft", text: "Submit payment", top: REAL, goal: "send the payment", visibleOk: ok }), false, "a real host");
    assert.equal(visibleWordsAllow({ name: "Discard draft", text: "Submit payment", top: LOCAL, goal: "check the page loads", visibleOk: ok }), false, "the goal doesn't name it");
    assert.equal(visibleWordsAllow({ name: "Discard draft", text: "Submit payment", top: LOCAL, goal: "send the payment", visibleOk: () => false }), false, "its visible words are refused themselves");
    assert.equal(visibleWordsAllow({ name: "Pay now", text: "Save", top: LOCAL, goal: "save it", visibleOk: ok }), false, "a name that reads like paying stays refused");
    assert.equal(visibleWordsAllow({ name: "Delete", text: "Delete", top: LOCAL, goal: "save it", visibleOk: ok }), false, "the same words");
  });

  it("a prompt's value: the one quoted value or code the step gives, else nothing", () => {
    assert.equal(promptValue("enter gift code GIFT-7 in the prompt"), "GIFT-7");
    assert.equal(promptValue('type "Alice" when asked'), "Alice");
    assert.equal(promptValue("enter the code shown"), undefined);
    assert.equal(promptValue('type "a" or type "b"'), undefined);
    assert.equal(promptValue('Click the "Place order" button, accept the confirm, and enter gift code GIFT-7 in the prompt'), "GIFT-7", "a quoted control name is not the value");
    assert.equal(promptValue('Click the "Place order" button and accept the prompt'), undefined);
    assert.equal(promptValue("use A1B or C2D"), undefined);
  });

  it("native dialogs: answered yes only on a local page whose goal asks", () => {
    const goal = "Handle a chain of native alert, confirm, and prompt dialogs to finish checkout.";
    const step = "Place order. Click Place order, accept the alert, confirm, and enter gift code GIFT-7 in the prompt.";
    assert.equal(localDialogAnswer("confirm", "Place this order?", { url: REAL, goal, step, localShop: true }), undefined, "a real host: the usual answer");
    assert.equal(localDialogAnswer("prompt", "Enter your gift code", { url: REAL, goal, step }), undefined);
    assert.equal(localDialogAnswer("confirm", "Place this order?", { url: LOCAL, goal: "look at the cart", step: "Look", localShop: true }), undefined, "the goal doesn't ask");
    assert.equal(localDialogAnswer("prompt", "Enter your gift code", { url: LOCAL, goal: "look at the cart", step }), undefined);
    assert.equal(localDialogAnswer("confirm", "Place this order?", { url: LOCAL, goal, step, localShop: true })?.accept, true);
    assert.equal(localDialogAnswer("confirm", "Pay $40 now?", { url: LOCAL, goal, step }), undefined, "paying needs the local shop rule's press");
    assert.equal(localDialogAnswer("confirm", "Pay $40 now?", { url: LOCAL, goal, step, localShop: true })?.accept, true);
    assert.equal(localDialogAnswer("confirm", "Send this to all your contacts?", { url: LOCAL, goal, step, localShop: true }), undefined, "sending stays refused");
    assert.deepEqual(localDialogAnswer("prompt", "Enter your gift code", { url: LOCAL, goal, step }), { accept: true, why: "on a local address, the goal asks to answer the page's dialogs", text: "GIFT-7" });
    assert.equal(localDialogAnswer("prompt", "Enter your name", { url: LOCAL, goal, step: "Answer the prompt" }), undefined, "no value given: the usual answer");
    assert.equal(localDialogAnswer("alert", "Done", { url: LOCAL, goal, step })?.accept, true);
    assert.equal(localDialogAnswer("beforeunload", "", { url: LOCAL, goal, step }), undefined);
    // A goal that asks to delete says yes to a delete confirm, and nothing else.
    assert.equal(localDialogAnswer("confirm", "Delete this address?", { url: LOCAL, goal: "delete an address", step: "Delete it" })?.accept, true);
    assert.equal(localDialogAnswer("confirm", "Delete this address?", { url: REAL, goal: "delete an address", step: "Delete it" }), undefined);
    assert.equal(localDialogAnswer("confirm", "Delete this address?", { url: LOCAL, goal: "add an address", step: "Add it" }), undefined);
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
  const ctxOf = (page: Page, start: string, goal: string, extra: Partial<ActContext> = {}): ActContext => ({ page, start, allowHosts: [], values: { vars: {}, given: goal }, mask: makeMasker(), offSite: () => undefined, localShop: {}, localAsk: { goal }, ...extra });
  const click = (name: string): CachedAction => ({ type: "click", target: { role: "button", name, nth: 0 } }) as CachedAction;

  const PAGE = `<ul><li>12 Rosewood Lane <button onclick="fetch('/deleted')">Delete</button></li></ul><button onclick="fetch('/sent')">Send code</button>
    <button aria-label="Discard draft" onclick="fetch('/submitted')">Submit payment</button>`;

  it("a non-local host still refuses Delete, Send code and a lying label", async () => {
    const { page, hits } = await pageAt(REAL, PAGE);
    try {
      const ctx = ctxOf(page, REAL, "delete an address, send the verification code, send the payment");
      for (const n of ["Delete", "Send code", "Discard draft"]) {
        const r = await act(ctx, click(n));
        assert.ok("blocked" in r, `${n} ${JSON.stringify(r)}`);
      }
      assert.deepEqual(hits, []);
    } finally {
      await page.close();
    }
  });

  it("a local host whose goal does not ask still refuses", async () => {
    const { page, hits } = await pageAt(LOCAL, PAGE);
    try {
      const ctx = ctxOf(page, LOCAL, "check the address list shows Rosewood Lane");
      for (const n of ["Delete", "Send code", "Discard draft"]) {
        const r = await act(ctx, click(n));
        assert.ok("blocked" in r, `${n} ${JSON.stringify(r)}`);
      }
      assert.deepEqual(hits, []);
    } finally {
      await page.close();
    }
  });

  it("a visitor or a not-owned account on a local host keeps every stop, even when the goal asks", async () => {
    const { page, hits } = await pageAt(LOCAL, PAGE);
    try {
      for (const extra of [{ visitor: true }, { notOwned: true }] as Partial<ActContext>[]) {
        const ctx = ctxOf(page, LOCAL, "delete an address, send the verification code, send the payment", extra);
        for (const n of ["Delete", "Send code", "Discard draft"]) {
          const r = await act(ctx, click(n));
          assert.ok("blocked" in r, `${JSON.stringify(extra)} ${n} ${JSON.stringify(r)}`);
        }
      }
      assert.deepEqual(hits, []);
    } finally {
      await page.close();
    }
  });

  it("a run without the local rule keeps the stop on a local host", async () => {
    const { page, hits } = await pageAt(LOCAL, PAGE);
    try {
      const ctx: ActContext = { page, start: LOCAL, allowHosts: [], values: { vars: {}, given: "" }, mask: makeMasker(), offSite: () => undefined };
      const r = await act(ctx, click("Delete"));
      assert.ok("blocked" in r, JSON.stringify(r));
      assert.deepEqual(hits, []);
    } finally {
      await page.close();
    }
  });

  it("a local host whose goal asks proceeds, and says so", async () => {
    const { page, hits } = await pageAt(LOCAL, PAGE);
    try {
      const del = ctxOf(page, LOCAL, "delete an address and check it is gone");
      const r = await act(del, click("Delete"));
      assert.ok("done" in r, JSON.stringify(r));
      assert.equal(del.localAsk?.used, "Delete");
      // Asked to delete, not to send: Send code stays refused.
      assert.ok("blocked" in (await act(del, click("Send code"))));
      const code = ctxOf(page, LOCAL, "wait for the page, read the verification code it shows, enter it");
      assert.ok("done" in (await act(code, click("Send code"))));
      const pay = ctxOf(page, LOCAL, "send the payment");
      const lying = await act(pay, click("Discard draft"));
      assert.ok("done" in lying, JSON.stringify(lying));
      await page.waitForTimeout(200);
      assert.deepEqual(hits, ["/deleted", "/sent", "/submitted"]);
    } finally {
      await page.close();
    }
  });
});

describe("a whole run with native dialogs on a local address", () => {
  let browser: Browser;
  let server: Server;
  let base = "";
  const dirs: string[] = [];
  before(async () => {
    browser = await launch();
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Checkout</title><h1>Checkout</h1><p id=out></p>
        <button onclick="if(!confirm('Place this order?')){out.textContent='Order was cancelled';return}const c=prompt('Enter your gift code');if(c!=='GIFT-7'){out.textContent='Invalid gift code';return}alert('Thanks');out.textContent='Order placed with code '+c">Place order</button>`);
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
    const d = mkdtempSync(join(tmpdir(), "cm-localasks-"));
    dirs.push(d);
    return d;
  };
  const brain = (): TesterBrain => {
    let moves = 0;
    return {
      async plan() {
        return [{ title: "Place the order", intent: "Press Place order, accept the dialogs and enter gift code GIFT-7 in the prompt", check: { kind: "text_visible", text: "Order placed with code GIFT-7" } } as PlannedStep];
      },
      async decide(input: DecideInput): Promise<Action> {
        if (moves++ > 0) return { type: "done" } as Action;
        const m = /\[(e\d+)\] button "Place order"/.exec(input.snapshot);
        return { type: "click", ref: m![1]! } as Action;
      },
    } as TesterBrain;
  };

  it("a goal that asks to handle the dialogs passes; one that doesn't never says yes to them", async () => {
    const on = await runTest({ goal: "Handle the native confirm and prompt dialogs to finish checkout", url: base, dir: dir(), browser, brain: brain(), checkWaitMs: 500, localShop: true });
    assert.equal(on.result.verdict, "pass", JSON.stringify(on.result.steps));
    const off = await runTest({ goal: "Finish checkout", url: base, dir: dir(), browser, brain: brain(), checkWaitMs: 500, localShop: true });
    assert.notEqual(off.result.verdict, "pass", JSON.stringify(off.result.steps));
  });
});
