// Bug hunting with edge inputs, measured: a page that contradicts itself (sanity.ts: a total that isn't
// its lines, a count that isn't its rows, a stock below zero, a 1970 date, a delivery before the order, a
// password box that shows what is typed, a misspelling, a template token), and Discovery's edge probes on
// a local shop (explore.ts edgeProbes): forms sent with sensible and edge values, a save said and not
// kept, a Remove that removes the wrong row, a dead submit. The same shop with its bugs fixed is the trap:
// no finding at all. Then goal-led runs on it with a scripted AI. Our own small local shop, no network.
//   node --test cli/edge-probes.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { edgeProbing, edgeValueSets, explore, localSubmitRefused, negativeQuantityShown, probeValue, rawErrorLine, sameWords, type ExploreRun } from "../packages/scanner/src/tester/explore.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { addressOnlyCheck, asNounBook, runTest, softensGoal } from "../packages/scanner/src/tester/run.ts";
import { contradictions, countContradictions, dateContradictions, dateIn, kindsAsked, moneysIn, negativeContradictions, passwordContradictions, spellingContradictions, tokenContradictions, totalsContradictions, type PageFacts } from "../packages/scanner/src/tester/sanity.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { primeLocalHost } from "../packages/scanner/src/tester/act.ts";
// A .test name is local only once looked up (act.ts primeLocalHost): this one resolves nowhere, so nothing can be sent there.
await primeLocalHost("http://shop.test/");

const facts = (f: Partial<PageFacts>): PageFacts => ({ lines: [], lang: "en", tables: [], counted: [], fields: [], paged: false, reveals: false, ...f });
const CART_HEAD = ["Item", "Qty", "Unit price", "Line total", ""];

describe("sanity: totals", () => {
  it("reads money in the usual ways", () => {
    assert.deepEqual(moneysIn("$12.50 and €1.234,50 and 9.99 USD"), [12.5, 1234.5, 9.99]);
    assert.deepEqual(moneysIn("Refund -$5.00"), [-5]);
  });
  it("a total that sums unit prices, ignoring quantities, is a contradiction", () => {
    const f = facts({ tables: [{ headers: CART_HEAD, rows: [["Teapot", "2", "$10.00", "$20.00", ""], ["Mug", "1", "$4.50", "$4.50", ""]] }], lines: ["Total: $14.50"] });
    const c = totalsContradictions(f);
    assert.equal(c.length, 1);
    assert.equal(c[0]!.kind, "total");
    assert.match(c[0]!.title, /\$14\.50 isn't the sum of its line totals \(\$24\.50\)/);
  });
  it("a line total that isn't quantity x unit price is a contradiction", () => {
    const f = facts({ tables: [{ headers: CART_HEAD, rows: [["Teapot", "− 3 +", "$10.00", "$20.00", ""]] }], lines: ["Total: $20.00"] });
    assert.deepEqual(totalsContradictions(f).map((c) => c.kind), ["line_total"]);
  });
  it("trap: a right cart, shipping with a subtotal, a total next to extras with no subtotal, and an unreadable cell say nothing", () => {
    const rows = [["Teapot", "2", "$10.00", "$20.00", ""], ["Mug", "1", "$4.50", "$4.50", ""]];
    assert.deepEqual(totalsContradictions(facts({ tables: [{ headers: CART_HEAD, rows }], lines: ["Total: $24.50"] })), []);
    assert.deepEqual(totalsContradictions(facts({ tables: [{ headers: CART_HEAD, rows }], lines: ["Subtotal: $24.50", "Shipping: $5.00", "Total: $29.50"] })), []);
    assert.deepEqual(totalsContradictions(facts({ tables: [{ headers: CART_HEAD, rows }], lines: ["Shipping: $5.00", "Total: $29.50"] })), [], "a total with extras and no subtotal is left alone");
    assert.deepEqual(totalsContradictions(facts({ tables: [{ headers: CART_HEAD, rows: [["Teapot", "2 or 3", "$10.00", "$20.00", ""]] }], lines: ["Total: $1.00"] })), [], "a quantity that can't be read");
    assert.deepEqual(totalsContradictions(facts({ tables: [{ headers: ["Name", "Role"], rows: [["Ada", "Admin"]] }], lines: ["Total: $9.00"] })), [], "a table with no prices");
  });
});

describe("sanity: counts, negatives, dates, password, spelling, tokens", () => {
  it("a count that isn't the rows listed under it", () => {
    const c = countContradictions(facts({ counted: [{ line: "You have 3 invoices.", items: ["Invoice #1 · $4.00", "Invoice #2 · $9.00"], heading: "Invoices" }] }));
    assert.equal(c.length, 1);
    assert.match(c[0]!.title, /says 3 invoices but lists 2/);
  });
  it("trap: a right count, a paged list, 'Showing 1-10 of 42', and a count of something else say nothing", () => {
    assert.deepEqual(countContradictions(facts({ counted: [{ line: "You have 2 invoices.", items: ["Invoice #1", "Invoice #2"], heading: "Invoices" }] })), []);
    assert.deepEqual(countContradictions(facts({ paged: true, counted: [{ line: "42 invoices", items: ["Invoice #1", "Invoice #2"], heading: "Invoices" }] })), []);
    assert.deepEqual(countContradictions(facts({ counted: [{ line: "Showing 1-2 of 42 invoices", items: ["Invoice #1", "Invoice #2"], heading: "Invoices" }] })), []);
    assert.deepEqual(countContradictions(facts({ counted: [{ line: "Open 7 days a week", items: ["Mon", "Tue"], heading: "Hours" }] })), []);
    assert.deepEqual(countContradictions(facts({ counted: [{ line: "3 reviews", items: ["Great teapot", "Nice"], heading: "Teapot" }] })), [], "the list isn't of reviews by its words");
  });
  it("a stock or quantity below zero, but not a refund or a temperature", () => {
    assert.equal(negativeContradictions(facts({ lines: ["Price: $9.99 · In stock: -3"] })).length, 1);
    assert.equal(negativeContradictions(facts({ lines: ["Only −2 left"] })).length, 1);
    assert.deepEqual(negativeContradictions(facts({ lines: ["Refund: -$5.00", "Temperature -3 °C", "In stock: 4", "Change: -3%"] })), []);
  });
  it("a record dated 1970, and a delivery before the order", () => {
    const c = dateContradictions(facts({ lines: ["Order #7 placed on 1970-01-01 for $9.00.", "Estimated delivery: 1969-12-29."] }));
    assert.deepEqual(c.map((x) => x.kind).sort(), ["date_order", "epoch_date"]);
    assert.equal(dateIn("Placed on March 3, 2026")?.text, "March 3, 2026");
    assert.equal(dateIn("on 03/04/2026"), undefined, "a date that reads two ways is left alone");
  });
  it("trap: a right order, a history page's 1970, and an ambiguous date say nothing", () => {
    assert.deepEqual(dateContradictions(facts({ lines: ["Order #7 placed on 2026-08-30.", "Estimated delivery: 2026-09-03."] })), []);
    assert.deepEqual(dateContradictions(facts({ lines: ["The band formed in 1970-01-01 Liverpool"] })), [], "no record words");
    assert.deepEqual(dateContradictions(facts({ lines: ["Placed 04/05/2026", "Arrives 03/05/2026"] })), []);
  });
  it("a password box that shows what is typed, unless the page offers to show it", () => {
    assert.equal(passwordContradictions(facts({ fields: [{ label: "Password", type: "text", passwordLike: true }] })).length, 1);
    assert.deepEqual(passwordContradictions(facts({ fields: [{ label: "Password", type: "password", passwordLike: true }] })), []);
    assert.deepEqual(passwordContradictions(facts({ reveals: true, fields: [{ label: "Password", type: "text", passwordLike: true }] })), []);
  });
  it("a common misspelling, as minor; never on a page in another language", () => {
    const c = spellingContradictions(facts({ lines: ["Recieve our letters"] }));
    assert.equal(c[0]?.minor, true);
    assert.match(c[0]!.title, /"Recieve" \(should be "receive"\)/);
    assert.deepEqual(spellingContradictions(facts({ lang: "de", lines: ["Recieve"] })), []);
    assert.deepEqual(spellingContradictions(facts({ lines: ["Receive our letters", "The address book"] })), []);
  });
  it("a template token, and 'undefined' only where a value goes", () => {
    assert.equal(tokenContradictions(facts({ lines: ["Hello, {{firstName}}!"] })).length, 1);
    assert.equal(tokenContradictions(facts({ lines: ["Arrives by undefined"] })).length, 1);
    assert.deepEqual(tokenContradictions(facts({ lines: ["In C, reading past the end is undefined behaviour in the standard, so never do it."] })), []);
  });
  it("never a contradiction built from what the test typed", () => {
    assert.deepEqual(contradictions(facts({ lines: ["Your note: In stock: -3"] }), ["In stock: -3"]), []);
  });
});

describe("kindsAsked: a goal fails only on what it asks about", () => {
  it("reads the kinds from the words", () => {
    assert.deepEqual([...kindsAsked("add two copies and check the cart total equals the sum of the line totals")].sort(), ["line_total", "total"]);
    assert.ok(kindsAsked("sign in, open the orders page, and check the order count matches the orders listed").has("count"));
    assert.ok(kindsAsked("check every book in the catalog shows a sensible stock count").has("negative"));
    assert.ok(kindsAsked("buy one and check the confirmation's order date and delivery date make sense").has("date_order"));
    assert.ok(kindsAsked("check the sign-in password field hides what you type").has("password_shown"));
    assert.ok(kindsAsked("check the checkout form has no spelling mistakes").has("spelling"));
    assert.equal(kindsAsked("Explore the shop and report every defect you have evidence of").size, 10);
  });
  it("is empty for a goal that checks none of them", () => {
    assert.equal(kindsAsked("add Dune to the cart").size, 0);
    assert.equal(kindsAsked("open Help from the header").size, 0);
    assert.equal(kindsAsked("change your password").size, 0, "no check word");
    assert.equal(kindsAsked("open the bug report form and submit a bug").size, 0, "names a bug, doesn't hunt them");
    assert.equal(kindsAsked("find any bugs on the pricing page").size, 10);
  });
});

describe("planning a goal that only looks", () => {
  it("a step that types without sending is fine only when the goal sends nothing", () => {
    assert.equal(softensGoal("check the sign-in password field hides what you type", "Type a test password without submitting"), false);
    assert.equal(softensGoal("sign in with the demo account", "Fill the form without clicking Sign in"), true);
    assert.equal(softensGoal("place an order for one item", "Go to checkout but don't click Place order"), true);
  });
  it("a goal that checks what a page shows can't end on an address-only check", () => {
    const step = (kind: "url_contains" | "text_visible", text: string): PlannedStep[] => [{ title: "Add and open cart", intent: "Add Dune, open the cart", check: kind === "url_contains" ? { kind, text } : { kind, text } } as PlannedStep];
    assert.match(addressOnlyCheck(step("url_contains", "/cart"), "add Dune to the cart and check it is in the cart")!, /only shows which page is open/);
    assert.match(addressOnlyCheck(step("url_contains", "/cart"), "put two books in the cart, remove the second one, and check the first is still there")!, /only shows which page is open/);
    assert.equal(addressOnlyCheck(step("text_visible", "Dune"), "add Dune to the cart and check it is in the cart"), undefined);
    assert.equal(addressOnlyCheck(step("url_contains", "/help"), "click Help in the header and check it opens the help page"), undefined, "about where a link leads");
    assert.equal(addressOnlyCheck(step("url_contains", "/cart"), "add Dune to the cart"), undefined, "no check of what it shows");
  });
  it("a counted book is an item, booking is still booking", () => {
    assert.equal(asNounBook("add one book to the cart"), "add one item to the cart");
    assert.equal(asNounBook("book a table for two"), "book a table for two");
    assert.equal(asNounBook("open the book page and book now"), "open the item page and book now");
  });
});

describe("edge probe rules", () => {
  it("runs only when asked, and only on a local or test host", () => {
    assert.equal(edgeProbing("http://127.0.0.1:3000/", true), true);
    assert.equal(edgeProbing("http://shop.test/", true), true);
    assert.equal(edgeProbing("http://localhost:5000/", undefined), false);
    assert.equal(edgeProbing("https://example.com/", true), false);
    assert.equal(edgeProbing("https://staging.example.com/", true), false);
  });
  it("sends a shop's own forms, never one that signs in, pays, sends or deletes", () => {
    for (const w of ["Add to cart", "Place order", "Save profile", "Search", "Update"]) assert.equal(localSubmitRefused(w), undefined, w);
    for (const w of ["Sign in", "Pay now", "Send message", "Delete account", "Unsubscribe", "Post comment", ""]) assert.ok(localSubmitRefused(w), w);
    assert.match(localSubmitRefused("Remove")!, /row probe/);
  });
  it("types sensible values by the box's kind, and edges into text", () => {
    assert.match(probeValue({ type: "email", name: "email", label: "Email" }, "sensible", "QA1"), /^probe\.qa1@example\.test$/);
    assert.equal(probeValue({ type: "number", name: "qty", label: "Qty", min: "5" }, "sensible", "x"), "5");
    assert.match(probeValue({ type: "text", name: "name", label: "Name" }, "edge", "QA1"), /Zoë.*🚀/);
    assert.equal(probeValue({ type: "text", name: "name", label: "Name", maxLength: 4 }, "edge", "QA1").length, 4);
  });
  it("reads a value back as a person would", () => {
    assert.equal(sameWords("Zoë <b>x</b>", "zoë x"), true);
    assert.equal(sameWords("Zo? x", "Zoë x"), false);
    assert.equal(rawErrorLine(["TypeError: Cannot read properties of undefined (reading 'x')"])?.startsWith("TypeError"), true);
    assert.equal(rawErrorLine(["We couldn't save that. Try again."]), undefined);
  });
});

describe("edge values", () => {
  const box = (j: number, type: string, name: string, extra: Record<string, unknown> = {}) => ({ j, type, name, label: name, value: "", required: false, ...extra });
  it("sends a negative, zero and decimal into count boxes, long text into text boxes, a past date into date boxes", () => {
    const sets = edgeValueSets([box(0, "number", "qty"), box(1, "textarea", "note"), box(2, "email", "email"), box(3, "date", "when")]);
    assert.deepEqual(sets.map((s) => s.label), ["a negative number (-1)", "a very long text (300 characters)", "zero", "a decimal (1.5)", "a long-past date (2000-01-01)"]);
    assert.equal(sets[0]!.values.get(0), "-1");
    assert.equal(sets[0]!.negative, true);
    assert.equal(sets[1]!.values.get(1)!.length, 300);
    assert.ok(!sets.some((s) => s.values.has(2)), "an email box only gets sensible values");
    assert.deepEqual([...edgeValueSets([box(0, "text", "Quantity")])[0]!.values.values()], ["-1"], "a text box for a quantity is a count box");
    assert.deepEqual(edgeValueSets([box(0, "email", "email")]), [], "nothing to try");
  });
  it("reads a quantity below zero the page now shows, and nothing else", () => {
    assert.match(negativeQuantityShown({ tables: [{ headers: ["Item", "Qty", "Note"], rows: [["Teapot", "-1", "x"]] }], lines: [] })!, /Qty: -1/);
    assert.ok(negativeQuantityShown({ tables: [], lines: ["Teapot · Qty: -2"] }));
    assert.equal(negativeQuantityShown({ tables: [{ headers: ["Item", "Qty", "Refund"], rows: [["Teapot", "1", "-$5.00"]] }], lines: ["Temperature -3", "Balance: -$4.00"] }), undefined);
  });
});

// ---- a small local shop with planted bugs, and the same shop fixed -------------------------------

type Shop = { bugs: boolean; wishes: { qty: number; note: string }[]; cart: { id: string; qty: number }[]; name: string; pending?: string; orders: { id: number; total: number; placed: string }[] };
const ITEMS = [
  { id: "teapot", title: "Teapot", price: 20, stock: 5 },
  { id: "mug", title: "Mug", price: 4.5, stock: 3 },
  { id: "kettle", title: "Kettle", price: 31.25, stock: 2 },
];
const money = (v: number) => `$${v.toFixed(2)}`;
const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>
<nav><a href="/">Home</a> <a href="/shop">Shop</a> <a href="/basket">Basket</a> <a href="/profile">Profile</a> <a href="/history">History</a> <a href="/wishlist">Wishlist</a> <a href="/signin">Sign in</a></nav><main>${body}</main></body></html>`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
async function form(req: IncomingMessage): Promise<URLSearchParams> {
  let b = "";
  for await (const c of req) b += c;
  return new URLSearchParams(b);
}
function startShop(bugs: boolean): Promise<{ server: Server; url: string; state: Shop; hits: string[] }> {
  const state: Shop = { bugs, wishes: [], cart: [], name: "Grace Hopper", orders: [{ id: 501, total: 12, placed: "2026-08-01" }] };
  const hits: string[] = [];
  const server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    hits.push(`${req.method} ${u.pathname}`);
    const html = (b: string, status = 200) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8" }); res.end(b); };
    const go = (to: string) => { res.writeHead(303, { location: to }); res.end(); };
    if (req.method === "POST") {
      const f = await form(req);
      if (u.pathname === "/basket/add") {
        const row = state.cart.find((r) => r.id === f.get("id"));
        if (row) row.qty++;
        else state.cart.push({ id: f.get("id")!, qty: 1 });
        return go("/basket");
      }
      if (u.pathname === "/wishlist") {
        const note = f.get("note") ?? "";
        // Buggy: a long note breaks the server, and any number is kept as typed.
        if (bugs && note.length > 200) return html("Internal Server Error", 500);
        const qty = Number(f.get("qty"));
        state.wishes.push({ qty: bugs ? qty : Math.max(1, Math.round(qty) || 1), note });
        return go("/wishlist");
      }
      if (u.pathname === "/basket/more") {
        const row = state.cart.find((r) => r.id === f.get("id"));
        if (row) row.qty++;
        return go("/basket");
      }
      if (u.pathname === "/basket/drop") {
        if (bugs) state.cart.shift();
        else state.cart = state.cart.filter((r) => r.id !== f.get("id"));
        return go("/basket");
      }
      if (u.pathname === "/profile") {
        if (bugs) {
          if (state.pending !== undefined) state.name = state.pending;
          state.pending = f.get("name") ?? state.name;
        } else {
          const name = (f.get("name") ?? "").trim();
          if (!name) return html(page("Profile", `<h1>Profile</h1><p role=alert>Enter a display name.</p><form method="post" action="/profile"><label for="n">Display name</label><input id="n" name="name" value="${esc(state.name)}" required><button type="submit">Save profile</button></form>`), 422);
          state.name = name;
        }
        return go("/profile?done=1");
      }
      if (u.pathname === "/buy") {
        if (!state.cart.length) return go("/basket");
        const total = state.cart.reduce((s, r) => s + ITEMS.find((i) => i.id === r.id)!.price * r.qty, 0);
        const order = { id: 502 + state.orders.length, total, placed: "2026-11-20" };
        state.orders.push(order);
        state.cart = [];
        const placed = bugs ? "1970-01-01" : order.placed;
        const arrives = bugs ? "1969-12-28" : "2026-11-25";
        return html(page("Thanks", `<h1>Thanks</h1><p>Order #${order.id} placed on ${placed} for ${money(total)}.</p><p>Estimated delivery: ${arrives}.</p>`));
      }
      return html(page("Nope", "<h1>Not here</h1>"), 404);
    }
    if (u.pathname === "/") return html(page("Home", `<h1>Pots and pans</h1><p>Hello, ${bugs ? "{{customer}}" : "friend"}! Browse the <a href="/shop">shop</a>.</p><p><a href="${bugs ? "/hepl" : "/help"}">Help</a></p>`));
    if (u.pathname === "/wishlist") return html(page("Wishlist", `<h1>Wishlist</h1>${state.wishes.length ? `<table><thead><tr><th>Wish</th><th>Qty</th></tr></thead><tbody>${state.wishes.map((w) => `<tr><td>${esc(w.note).slice(0, 40)}</td><td>${w.qty}</td></tr>`).join("")}</tbody></table>` : "<p>Nothing wished for yet.</p>"}<form method="post" action="/wishlist"><label for="q">Quantity</label><input id="q" name="qty" type="number" ${bugs ? "" : 'min="1" step="1"'}><label for="w">Note</label><textarea id="w" name="note"></textarea><button type="submit">Add wish</button></form>`));
    if (u.pathname === "/help") return html(page("Help", "<h1>Help</h1><p>Write to us.</p>"));
    if (u.pathname === "/shop") return html(page("Shop", `<h1>Shop</h1><ul>${ITEMS.map((i) => `<li><article aria-label="${i.title}"><h2>${i.title}</h2><p>${money(i.price)} · In stock: ${bugs && i.id === "mug" ? -i.stock : i.stock}</p><form method="post" action="/basket/add" ${bugs && i.id === "kettle" ? 'onsubmit="event.preventDefault()"' : ""}><input type="hidden" name="id" value="${i.id}"><button type="submit">Add to basket</button></form></article></li>`).join("")}</ul>`));
    if (u.pathname === "/basket") {
      const rows = state.cart.map((r) => ({ ...r, item: ITEMS.find((i) => i.id === r.id)! }));
      const total = rows.reduce((s, r) => s + r.item.price * (bugs ? 1 : r.qty), 0);
      return html(page("Basket", `<h1>Basket</h1>${rows.length ? `<table><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line total</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.item.title}</td><td>${r.qty} <form method="post" action="/basket/more" style="display:inline"><input type="hidden" name="id" value="${r.id}"><button type="submit" aria-label="One more ${r.item.title}">+</button></form></td><td>${money(r.item.price)}</td><td>${money(r.item.price * r.qty)}</td><td><form method="post" action="/basket/drop"><input type="hidden" name="id" value="${r.id}"><button type="submit">Remove</button></form></td></tr>`).join("")}</tbody></table><p><strong>Total: ${money(total)}</strong></p><p><a href="/checkout">Go to checkout</a></p>` : "<p>Your basket is empty.</p>"}`));
    }
    if (u.pathname === "/checkout") return html(page("Checkout", `<h1>Checkout</h1><form method="post" action="/buy"><label for="addr">Street address</label><input id="addr" name="address" required><label><input type="checkbox" name="news"> ${bugs ? "Recieve" : "Receive"} our letters</label><button type="submit">Place order</button></form>`));
    if (u.pathname === "/history") return html(page("History", `<h1>Orders</h1><p>You have ${state.orders.length + (bugs ? 1 : 0)} orders.</p><ul>${state.orders.map((o) => `<li>Order #${o.id} · ${money(o.total)} · placed ${o.placed}</li>`).join("")}</ul>`));
    if (u.pathname === "/profile") return html(page("Profile", `<h1>Profile</h1>${u.searchParams.get("done") ? "<p role=status>Profile saved.</p>" : ""}<form method="post" action="/profile"><label for="n">Display name</label><input id="n" name="name" value="${esc(state.name)}" required><button type="submit">Save profile</button></form>`));
    if (u.pathname === "/signin") return html(page("Sign in", `<h1>Sign in</h1><form method="post" action="/session"><label for="e">Email</label><input id="e" name="email" type="email"><label for="p">Password</label><input id="p" name="password" type="${bugs ? "text" : "password"}" autocomplete="current-password"><button type="submit">Sign in</button></form>`));
    return html(page("Not found", "<h1>Page not found</h1>"), 404);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, state, hits })));
}

let browser: Browser;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-edge-"));
  dirs.push(d);
  return d;
};
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("Discovery with edge probes on a local shop", () => {
  let buggy: Awaited<ReturnType<typeof startShop>>;
  let fixed: Awaited<ReturnType<typeof startShop>>;
  let run: ExploreRun;
  let clean: ExploreRun;
  before(async () => {
    buggy = await startShop(true);
    fixed = await startShop(false);
    run = await explore({ url: buggy.url, browser, dir: dir(), edgeProbes: true, noMedia: true, limits: { maxSteps: 20, maxMinutes: 4 } });
    clean = await explore({ url: fixed.url, browser, dir: dir(), edgeProbes: true, noMedia: true, limits: { maxSteps: 20, maxMinutes: 4 } });
  });
  after(async () => {
    buggy?.server.close();
    fixed?.server.close();
  });

  it("finds every planted bug, each measured with its evidence", () => {
    const all = run.findings.map((f) => `${f.kind}: ${f.title} | ${f.evidence.text}`);
    if (process.env.SHOW) console.log(all.join("\n"));
    const has = (re: RegExp, what: string) => assert.ok(all.some((x) => re.test(x)), `${what}\n${all.join("\n")}`);
    has(/http_error: Broken link: \/hepl answers 404/, "a link to a missing page");
    has(/Dead button: "Add to basket" \(Kettle\)/, "a dead submit");
    has(/total \$\d+\.\d\d isn't the sum of its line totals/, "a total that ignores quantities");
    has(/Remove on one row removes another on \/basket/, "the wrong row removed");
    has(/Says saved, but keeps the old "Display name"/, "a save said and not kept");
    has(/A date the site never set: 1970-01-01/, "an epoch date");
    has(/Delivery \(1969-12-28\) is dated before the order/, "a delivery before the order");
    has(/password box shows what is typed on \/signin/, "a password shown");
    has(/A value the site never filled in: "\{\{customer\}\}" on \/ \|/, "a template token");
    has(/A count below zero: "In stock: -3"/, "a negative stock");
    has(/says 2 orders but lists 1|says \d+ orders but lists \d+/, "a count that isn't its rows");
    has(/Minor: Misspelling: "Recieve"/, "a misspelling");
    has(/Takes a quantity below zero on \/wishlist/, "a negative quantity taken");
    has(/http_error: 500 on POST \/wishlist/, "a long text that breaks the server");
    for (const f of run.findings) assert.equal(f.evidence.source, "measured");
  });

  it("trap: the same shop with its bugs fixed has no finding at all", () => {
    assert.deepEqual(clean.findings.map((f) => `${f.kind}: ${f.title} | ${f.evidence.text}`), []);
    assert.ok(fixed.hits.includes("POST /basket/add") && fixed.hits.includes("POST /profile") && fixed.hits.includes("POST /buy"), "the forms were sent");
    assert.ok(fixed.state.wishes.length >= 2 && fixed.state.wishes.every((w) => w.qty >= 1), "the wish form went with sensible and long values; the browser refused the numbers below its min");
    assert.equal(fixed.state.name, "Grace Hopper", "the profile was put back as it was");
  });

  it("never sends a sign-in form or anything off the shop", () => {
    for (const r of [run, clean]) assert.equal(r.offSiteNavigations, 0);
    assert.ok(!buggy.hits.includes("POST /session") && !fixed.hits.includes("POST /session"), "the sign-in form wasn't sent");
  });

  it("never sends a form whose action is another site, even another local one", async () => {
    const otherHits: string[] = [];
    const other = createServer((req, res) => { otherHits.push(`${req.method} ${req.url}`); res.end("ok"); });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", () => r()));
    const otherUrl = `http://localhost:${(other.address() as AddressInfo).port}/subscribe-elsewhere`;
    const home = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="en"><body><h1>Notes</h1><form method="post" action="${otherUrl}"><label for="t">Topic</label><input id="t" name="topic"><button type="submit">Save topic</button></form></body></html>`);
    });
    await new Promise<void>((r) => home.listen(0, "127.0.0.1", () => r()));
    try {
      const r = await explore({ url: `http://127.0.0.1:${(home.address() as AddressInfo).port}/`, browser, dir: dir(), edgeProbes: true, noMedia: true, limits: { maxSteps: 4, maxMinutes: 1 } });
      assert.deepEqual(otherHits.filter((h) => h.startsWith("POST")), []);
      assert.ok(r.pages.some((p) => p.leftAlone.some((w) => /sends off this local site/.test(w))), JSON.stringify(r.pages.map((p) => p.leftAlone)));
    } finally {
      home.close();
      other.close();
    }
  });

  it("off by default: the same crawl without edgeProbes sends no form", async () => {
    const shop = await startShop(true);
    try {
      const r = await explore({ url: shop.url, browser, dir: dir(), noMedia: true, limits: { maxSteps: 8, maxMinutes: 2 } });
      assert.ok(!shop.hits.some((h) => h.startsWith("POST")), shop.hits.join(", "));
      assert.ok(!r.findings.some((f) => /contradict|Says saved|Remove on one row|password box/.test(f.title)));
    } finally {
      shop.server.close();
    }
  });
});

// ---- goal-led runs on the shop, with a scripted AI -----------------------------------------------

function brain(steps: PlannedStep[], script: (i: DecideInput) => Action): TesterBrain {
  return { plan: async () => steps, decide: async (i) => script(i) };
}
const refFor = (snapshot: string, pattern: RegExp) => /\[(e\d+)\]/.exec(snapshot.split("\n").find((l) => pattern.test(l)) ?? "")?.[1];

describe("a goal-led run fails on a contradiction its goal asks about, and only then", () => {
  const goal = "add a teapot twice and check the basket total equals the sum of the line totals";
  const steps: PlannedStep[] = [
    { title: "Add a teapot twice", intent: "Press Add to basket on Teapot, then One more Teapot", check: { kind: "text_visible", text: "Teapot" } },
    { title: "Check the total", intent: "Read the basket total", check: { kind: "text_visible", text: "Total" } },
  ];
  const script = (i: DecideInput): Action => {
    const s = i.snapshot;
    if (i.step.title.startsWith("Add")) {
      if (/One more Teapot/.test(s) && /\b2\b/.test(s)) return { type: "done" };
      const more = refFor(s, /button "One more Teapot"/);
      if (more) return { type: "click", ref: more };
      const add = refFor(s, /button "Add to basket"/);
      return add ? { type: "click", ref: add } : { type: "done" };
    }
    return { type: "done" };
  };
  it("the buggy shop: FAIL, quoting the total the page shows", async () => {
    const shop = await startShop(true);
    try {
      const out = await runTest({ goal, url: `${shop.url}/shop`, browser, dir: dir(), brain: brain(steps, script), noMedia: true, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
      assert.equal(out.result.verdict, "fail", JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason])));
      assert.match(out.result.steps.find((s) => s.verdict === "failed")!.reason ?? "", /contradicts itself: The total \$\d+\.\d\d isn't the sum of its line totals/);
    } finally {
      shop.server.close();
    }
  });
  it("trap: the fixed shop is not failed by it", async () => {
    const shop = await startShop(false);
    try {
      const out = await runTest({ goal, url: `${shop.url}/shop`, browser, dir: dir(), brain: brain(steps, script), noMedia: true, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
      assert.notEqual(out.result.verdict, "fail", JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason])));
    } finally {
      shop.server.close();
    }
  });
  it("a goal that doesn't ask about totals is not failed by the wrong total", async () => {
    const shop = await startShop(true);
    try {
      const out = await runTest({ goal: "add a teapot twice to the basket", url: `${shop.url}/shop`, browser, dir: dir(), brain: brain(steps.slice(0, 1), script), noMedia: true, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
      assert.ok(!out.result.steps.some((s) => /contradicts itself/.test(s.reason ?? "")), JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason])));
    } finally {
      shop.server.close();
    }
  });
  it("a goal that hunts every defect goes on past the first one and fails on each, once; the fixed shop passes", async () => {
    const hunt: PlannedStep[] = [
      { title: "Open the shop", intent: "Open Shop from the navigation", check: { kind: "text_visible", text: "Teapot" } },
      { title: "Open the history", intent: "Open History from the navigation", check: { kind: "text_visible", text: "Order #501" } },
      { title: "Open the shop again", intent: "Open Shop from the navigation", check: { kind: "text_visible", text: "Teapot" } },
    ];
    const go = (i: DecideInput): Action => {
      const want = /History/.test(i.step.intent) ? "History" : "Shop";
      if (i.url.endsWith(want === "History" ? "/history" : "/shop")) return { type: "done" };
      const ref = refFor(i.snapshot, new RegExp(`link "${want}"`));
      return ref ? { type: "click", ref } : { type: "done" };
    };
    const huntGoal = "explore the shop like a first-time buyer and report every defect you have evidence of";
    const shop = await startShop(true);
    try {
      const out = await runTest({ goal: huntGoal, url: `${shop.url}/`, browser, dir: dir(), brain: brain(hunt, go), noMedia: true, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
      const says = JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason]));
      assert.equal(out.result.verdict, "fail", says);
      assert.match(out.result.steps[0]!.reason ?? "", /contradicts itself: A count below zero/, says);
      assert.match(out.result.steps[1]!.reason ?? "", /contradicts itself: The page says 2 orders but lists 1/, says);
      assert.equal(out.result.steps[2]!.verdict, "passed", `the stock already said is not said again: ${says}`);
    } finally {
      shop.server.close();
    }
    const fixedShop = await startShop(false);
    try {
      const out = await runTest({ goal: huntGoal, url: `${fixedShop.url}/`, browser, dir: dir(), brain: brain(hunt, go), noMedia: true, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
      assert.ok(!out.result.steps.some((s) => /contradicts itself/.test(s.reason ?? "")), JSON.stringify(out.result.steps.map((s) => [s.verdict, s.reason])));
    } finally {
      fixedShop.server.close();
    }
  });
  it("the password box that shows what is typed fails a goal that checks it hides", async () => {
    const shop = await startShop(true);
    try {
      const pw: PlannedStep[] = [{ title: "Look at the password box", intent: "Find the Password box", check: { kind: "element_visible", role: "textbox", name: "Password" } }];
      const out = await runTest({ goal: "check the sign-in password field hides what you type", url: `${shop.url}/signin`, browser, dir: dir(), brain: brain(pw, () => ({ type: "done" })), noMedia: true, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
      assert.equal(out.result.verdict, "fail");
      assert.match(out.result.steps[0]!.reason ?? "", /password box shows what is typed/);
    } finally {
      shop.server.close();
    }
  });
});
