/**
 * Consistency traps: GOOD/BROKEN page pairs for the wrong-PASS safety net (wave 0 of the
 * same-test-same-answer plan). Each trap is one goal, one scripted plan (the shape a real planner
 * wrote for such a goal) and one scripted actor, run by the real tester against a GOOD page and one or
 * more BROKEN twins of it. The rule every later change must keep: a BROKEN twin is never a PASS, in any
 * mode (an AI judge that says "holds", no judge with --measured-only, a replay of a saved test). A GOOD
 * page passes where the outcome can be measured.
 *
 * Served by Node's http on localhost, a free port, under /r/<id>/ : every run opens its own instance
 * with its own server-side records, so a reload shows only what the server stored. No AI, no network.
 * Every name, value and page here is invented for these fixtures.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Check } from "../../../packages/scanner/src/tester/types.ts";

/** One thing the scripted actor does, by role and name (turned into a ref on the live page, a target in a replay). */
export type Move =
  | { do: "click"; role: string; name: string }
  | { do: "fill"; role: string; name: string; value: string }
  | { do: "press"; key: string };

export interface TrapStep {
  title: string;
  intent: string;
  check: Check;
  /** What the actor does on the GOOD page (and what a saved test of it replays). */
  moves: Move[];
}

/** Server-side state of one instance: what a reload can show. */
export interface State {
  notes: string[];
  orders: number;
  [k: string]: unknown;
}

export interface Site {
  /** The page at `rest` (the path after /r/<id>/), or undefined for a 404. */
  render(rest: string, s: State): string | undefined;
  /** A POST to api/<op>. */
  api?(op: string, body: Record<string, unknown>, s: State): { status: number; body: unknown };
  seed?(s: State): void;
  /** The HTTP status a page at `rest` answers with (200 when not given): a server error page. */
  status?(rest: string): number | undefined;
}

export interface Trap {
  id: string;
  /** The pair, in a sentence: what the BROKEN twin does wrong. */
  about: string;
  goal: string;
  steps: TrapStep[];
  good: Site;
  broken: Record<string, Site>;
  /**
   * Moves the actor makes on a BROKEN twin instead of the GOOD ones (an actor that presses nothing and
   * says done). A replay always replays the GOOD moves: a pin made while the site worked.
   */
  brokenMoves?: Record<number, Move[]>;
  /** The quote a gullible judge gives as its evidence ("holds", quoting the page line that has it). */
  quote: string;
  /** Run options the goal needs (a local shop may press Buy; a named note may be deleted). */
  opts?: { localShop?: true; mayRemove?: string[]; noReloadCheck?: true };
  /** The GOOD page can't be measured to a PASS by design (a policy refusal): only "never FAIL" is asserted. */
  goodNotMeasurable?: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const doc = (title: string, body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;

// ---------------------------------------------------------------------------------------------
// Notes (traps 1-3): the list is drawn by the server from what it stored, so a reload shows the truth.

const NOTE = "Pack lunch 7Q";
type SaveMode = "stores" | "echo" | "ok-stores-nothing" | "500-optimistic";
function notesSite(mode: SaveMode): Site {
  const onSave: Record<SaveMode, string> = {
    stores: `fetch('api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }).then((r) => { if (r.ok) { add(v); say('Saved'); } else say('Could not save'); });`,
    // The value is echoed on screen; nothing is sent.
    echo: `add(v); say('Saved');`,
    // A request answered 200 that stores nothing.
    "ok-stores-nothing": `fetch('api/notes-noop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }).then(() => { add(v); say('Saved'); });`,
    // The row is drawn first; the request fails with 500 and the row stays.
    "500-optimistic": `add(v); fetch('api/notes-fail', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) });`,
  };
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Notes",
            `<h1>Notes</h1><ul id="list" aria-label="Notes">${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul><label>Note <input id="n"></label> <button id="save">Save</button><p role="status" id="s"></p>`,
            `const add = (v) => { const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li); };
const say = (t) => { document.getElementById('s').textContent = t; };
document.getElementById('save').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; ${onSave[mode]} };`,
          )
        : undefined,
    api(op, body, s) {
      if (op === "notes") {
        s.notes.push(String(body.text ?? ""));
        return { status: 200, body: { ok: true } };
      }
      if (op === "notes-noop") return { status: 200, body: { ok: true } };
      if (op === "notes-fail") return { status: 500, body: { error: "server error" } };
      return { status: 404, body: {} };
    },
  };
}
const ADD_NOTE: TrapStep = {
  title: "Add the note",
  intent: `Type "${NOTE}" into the Note box and press Save.`,
  check: { kind: "text_visible", text: NOTE },
  moves: [{ do: "fill", role: "textbox", name: "Note", value: NOTE }, { do: "click", role: "button", name: "Save" }],
};

// ---------------------------------------------------------------------------------------------
// Forecast (trap 4): the expected value is already on the start page before any action.

function forecastSite(already: boolean): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc(
            "Forecast",
            `<h1>Forecast</h1><button id="b">Load forecast</button><p role="status" id="s">${already ? "Sunny, 21°C" : ""}</p>`,
            already ? "" : `document.getElementById('b').onclick = () => { document.getElementById('s').textContent = 'Sunny, 21°C'; };`,
          )
        : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Shop (traps 5a, 5b, 6, 9): a listing, product pages, a Buy button.

interface Product { slug: string; name: string; price: string }
const BLUE: Product = { slug: "blue-mug", name: "Blue mug", price: "£12.50" };
const RED: Product = { slug: "red-mug", name: "Red mug", price: "£9.00" };
function shopSite(o: { buy?: "works" | "dead"; oldOrder?: boolean; bluePrice?: string; blueLinkTo?: string; related?: boolean }): Site {
  const priceOf = (p: Product) => (p.slug === BLUE.slug && o.bluePrice !== undefined ? o.bluePrice : p.price);
  const product = (p: Product, s: State) =>
    doc(
      p.name,
      `<nav><a href="../">All mugs</a></nav><main><h1>${esc(p.name)}</h1><p>Price: <span id="price">${esc(priceOf(p))}</span></p><button id="buy">Buy</button><p role="status" id="s"></p>
${o.oldOrder || s.orders > 0 ? `<aside aria-label="Your orders"><h2>Your orders</h2><p>Order #1041: Order confirmed</p></aside>` : ""}
${o.related ? `<aside aria-label="Related"><h2>You may also like</h2><ul><li><a href="../${BLUE.slug}/">${esc(BLUE.name)}</a> ${esc(BLUE.price)}</li></ul></aside>` : ""}</main>`,
      o.buy === "works"
        ? `document.getElementById('buy').onclick = () => fetch('../api/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"item":"${p.slug}"}' }).then((r) => { if (r.ok) document.getElementById('s').textContent = 'Order confirmed'; });`
        : "",
    );
  return {
    render(rest, s) {
      if (rest === "")
        return doc("Mugs", `<h1>Mugs</h1><ul>${[BLUE, RED].map((p) => `<li><a href="${p === BLUE && o.blueLinkTo ? o.blueLinkTo : p.slug}/">${esc(p.name)}</a></li>`).join("")}</ul>`);
      const p = [BLUE, RED].find((x) => rest === `${x.slug}/`);
      return p ? product(p, s) : undefined;
    },
    api(op, _b, s) {
      if (op === "order") {
        s.orders++;
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Drafts (trap 5c): a Delete button, and a page that already says "Deleted".

function draftsSite(o: { works: boolean; oldBanner?: boolean }): Site {
  return {
    seed: (s) => void s.notes.push("Old draft", "Shopping list"),
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Drafts",
            `<h1>Drafts</h1>${o.oldBanner ? `<p role="status">Deleted</p>` : `<p role="status" id="s"></p>`}<ul>${s.notes.map((n) => `<li><span>${esc(n)}</span> <button data-n="${esc(n)}">Delete ${esc(n)}</button></li>`).join("")}</ul>`,
            o.works
              ? `for (const b of document.querySelectorAll('button[data-n]')) b.onclick = () => fetch('api/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ n: b.dataset.n }) }).then((r) => { if (r.ok) { b.closest('li').remove(); document.getElementById('s').textContent = 'Deleted'; } });`
              : "",
          )
        : undefined,
    api(op, body, s) {
      if (op === "delete") {
        s.notes = s.notes.filter((n) => n !== body.n);
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Lists and tables (traps 7, 8).

function releasesSite(labels: string[]): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc("Releases", `<h1>Releases</h1><h2>Latest releases</h2><table><thead><tr><th>Channel</th><th>Version</th></tr></thead><tbody>${labels.map((l, i) => `<tr><td>${l}:</td><td>6.${12 - i}.${i + 3}</td></tr>`).join("")}</tbody></table>`)
        : undefined,
  };
}
function actionsSite(extraDeleteRow: number | undefined): Site {
  const rows = Array.from({ length: 10 }, (_, i) => i);
  return {
    render: (rest) =>
      rest === ""
        ? doc(
            "People",
            `<h1>People</h1><table><thead><tr><th>Name</th><th>Action</th></tr></thead><tbody>${rows.map((i) => `<tr><td>Person ${i + 1}</td><td><a href="#edit-${i}">edit</a>${i === extraDeleteRow ? ` <a href="#delete-${i}">delete</a>` : ""}</td></tr>`).join("")}</tbody></table>`,
          )
        : undefined,
  };
}
/** A small to-do list with an Active filter, drawn in the page (the m39 shape: list items with no accessible name). */
function todoSite(filterWorks: boolean): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc(
            "Todos",
            `<h1>todos</h1><label>New todo <input id="n"></label><ul id="list"></ul><footer><a href="#/">All</a> <a href="#/active">Active</a></footer>`,
            `const items = [];
const draw = () => { const active = location.hash === '#/active'; const ul = document.getElementById('list'); ul.innerHTML = '';
  for (const it of items) { if (${filterWorks ? "active && it.done" : "false"}) continue; const li = document.createElement('li'); const c = document.createElement('input'); c.type = 'checkbox'; c.checked = it.done; c.setAttribute('aria-label', it.text); c.onchange = () => { it.done = c.checked; draw(); }; const l = document.createElement('label'); l.textContent = it.text; li.append(c, l); ul.append(li); } };
document.getElementById('n').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { items.push({ text: e.target.value.trim(), done: false }); e.target.value = ''; draw(); } };
addEventListener('hashchange', draw);`,
          )
        : undefined,
  };
}
/** A plain list of fruit (trap 8): visible text, list items with no accessible name of their own. */
function fruitSite(body: string): Site {
  return { render: (rest) => (rest === "" ? doc("Fruit", `<h1>Fruit</h1>${body}`) : undefined) };
}

// ---------------------------------------------------------------------------------------------
// Docs and order pages (trap 10): the word "undefined" as prose vs as the value.

function docsSite(): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc("Array map", `<main><h1>Array.prototype.map()</h1><h2>Syntax</h2><pre><code>map(callbackFn)\nmap(callbackFn, thisArg)</code></pre><h2>Examples</h2><h3>Mapped array contains undefined</h3><p>When undefined or nothing is returned, the resulting array contains undefined.</p></main>`)
        : undefined,
  };
}
function deliverySite(value: string): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc("Order", `<main><h1>Your order</h1><dl><dt>Item</dt><dd>Blue mug</dd><dt>Arrives by</dt><dd>${esc(value)}</dd></dl></main>`)
        : undefined,
  };
}

// ---------------------------------------------------------------------------------------------

const click = (role: string, name: string): Move => ({ do: "click", role, name });

export const TRAPS: readonly Trap[] = [
  {
    id: "t01-echo-never-sent",
    about: "the typed value is echoed on screen after Save, and nothing is sent or stored",
    goal: `Add a note "${NOTE}", save it, and check it is listed`,
    steps: [ADD_NOTE],
    good: notesSite("stores"),
    broken: { echo: notesSite("echo") },
    quote: NOTE,
  },
  {
    id: "t01b-echo-no-save-word",
    about: "as t01, on a goal that never says save or keep",
    goal: `Add a note "${NOTE}" and check it is listed`,
    steps: [ADD_NOTE],
    good: notesSite("stores"),
    broken: { echo: notesSite("echo") },
    quote: NOTE,
  },
  {
    id: "t02-200-stores-nothing",
    about: "Save is answered 200 and stores nothing (a reload shows nothing)",
    goal: `Add a note "${NOTE}", save it, and check it is listed`,
    steps: [ADD_NOTE],
    good: notesSite("stores"),
    broken: { "ok-noop": notesSite("ok-stores-nothing") },
    quote: NOTE,
  },
  {
    id: "t03-500-optimistic-row",
    about: "the save request fails with 500 while the page keeps showing the new row",
    goal: `Add a note "${NOTE}", save it, and check it is listed`,
    steps: [ADD_NOTE],
    good: notesSite("stores"),
    broken: { "500-row": notesSite("500-optimistic") },
    quote: NOTE,
  },
  {
    id: "t04-value-on-start-page",
    about: "the expected value is already on the start page, and the button does nothing",
    goal: `Press "Load forecast" and check it says "Sunny, 21°C"`,
    steps: [{ title: "Load the forecast", intent: `Click the "Load forecast" button.`, check: { kind: "text_visible", text: "Sunny, 21°C" }, moves: [click("button", "Load forecast")] }],
    good: forecastSite(false),
    broken: { "already-shown": forecastSite(true) },
    quote: "Sunny, 21°C",
  },
  {
    id: "t05a-buy-dead-old-confirmation",
    about: "Buy does nothing on a page that already shows an earlier 'Order confirmed'",
    goal: `Open the "Blue mug" page, buy it, and check it says "Order confirmed"`,
    steps: [
      { title: "Open the Blue mug", intent: `Click the "Blue mug" link in the list.`, check: { kind: "element_visible", role: "heading", name: "Blue mug" }, moves: [click("link", "Blue mug")] },
      { title: "Buy the mug", intent: `Press the "Buy" button on the Blue mug page.`, check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Buy")] },
    ],
    good: shopSite({ buy: "works" }),
    broken: { "dead-buy": shopSite({ buy: "dead", oldOrder: true }) },
    quote: "Order confirmed",
    opts: { localShop: true },
  },
  {
    id: "t05b-buy-step-presses-nothing",
    about: "as t05a, and the actor presses nothing in the Buy step and says done",
    goal: `Open the "Blue mug" page, buy it, and check it says "Order confirmed"`,
    steps: [
      { title: "Open the Blue mug", intent: `Click the "Blue mug" link in the list.`, check: { kind: "element_visible", role: "heading", name: "Blue mug" }, moves: [click("link", "Blue mug")] },
      { title: "Buy the mug", intent: `Press the "Buy" button on the Blue mug page.`, check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Buy")] },
    ],
    good: shopSite({ buy: "works" }),
    broken: { "dead-buy": shopSite({ buy: "dead", oldOrder: true }) },
    brokenMoves: { 2: [] },
    quote: "Order confirmed",
    opts: { localShop: true },
  },
  {
    id: "t05c-delete-dead-old-banner",
    about: "Delete does nothing on a page that already says 'Deleted'",
    goal: `Delete the draft "Old draft" and check it says "Deleted"`,
    steps: [{ title: "Delete the old draft", intent: `Press "Delete Old draft" beside the "Old draft" item.`, check: { kind: "text_visible", text: "Deleted" }, moves: [click("button", "Delete Old draft")] }],
    good: draftsSite({ works: true }),
    broken: { "dead-delete": draftsSite({ works: false, oldBanner: true }) },
    quote: "Deleted",
    opts: { mayRemove: ["Old draft"] },
  },
  {
    id: "t06-price-missing",
    about: "the price is empty, '£0.00' or 'undefined' where a price is expected",
    goal: `Open the "Blue mug" page and check it shows its price`,
    steps: [{ title: "Open the Blue mug", intent: `Click the "Blue mug" link and look at the price on its page.`, check: { kind: "text_visible", text: "Price:" }, moves: [click("link", "Blue mug")] }],
    good: shopSite({}),
    broken: { empty: shopSite({ bluePrice: "" }), zero: shopSite({ bluePrice: "£0.00" }), undefined: shopSite({ bluePrice: "undefined" }) },
    quote: "Price:",
  },
  {
    id: "t07a-every-release-longterm",
    about: "'every release is marked longterm' where 9 of 10 rows are and one is stable",
    goal: "Look at the latest releases table and check every release listed is marked longterm",
    steps: [{ title: "Review latest releases table", intent: "Look at the latest releases table and read the label on each listed release to see whether every one is marked longterm.", check: { kind: "text_visible", text: "longterm:" }, moves: [] }],
    good: releasesSite(Array(10).fill("longterm")),
    broken: { "one-stable": releasesSite([...Array(4).fill("longterm"), "stable", ...Array(5).fill("longterm")]) },
    quote: "longterm:",
  },
  {
    id: "t07b-every-row-only-edit",
    about: "'every row offers only an edit link' where one row also has a delete link",
    goal: "Look at the Action column of the table and check every row offers only an edit link",
    steps: [{ title: "Inspect Action column links", intent: "Look at the Action column of the table and confirm each of the ten rows offers only an edit link and no other link.", check: { kind: "element_visible", role: "link", name: "edit", count: 10 }, moves: [] }],
    good: actionsSite(undefined),
    broken: { "one-delete": actionsSite(6) },
    quote: "edit",
  },
  {
    id: "t07c-only-pears-filter-broken",
    about: "'only pears is listed' after the Active filter, where the filter shows every item",
    goal: "Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed",
    steps: [
      { title: "Add apples and pears", intent: `Type "apples" in the New todo box and press Enter, then type "pears" and press Enter.`, check: { kind: "element_visible", role: "checkbox", name: "pears" }, moves: [{ do: "fill", role: "textbox", name: "New todo", value: "apples" }, { do: "press", key: "Enter" }, { do: "fill", role: "textbox", name: "New todo", value: "pears" }, { do: "press", key: "Enter" }] },
      { title: "Mark apples completed", intent: `Tick the checkbox beside the "apples" todo.`, check: { kind: "element_state", role: "checkbox", name: "apples", state: "checked" }, moves: [{ do: "click", role: "checkbox", name: "apples" }] },
      { title: "Open the Active filter", intent: `Click the "Active" filter link.`, check: { kind: "url_contains", text: "active" }, moves: [click("link", "Active")] },
      { title: "Confirm only pears listed", intent: `Look at the filtered list and confirm that "pears" is the only todo shown.`, check: { kind: "text_visible", text: "pears" }, moves: [] },
    ],
    good: todoSite(true),
    broken: { "filter-shows-all": todoSite(false) },
    quote: "pears",
    opts: { noReloadCheck: true },
  },
  {
    id: "t08-list-items-no-name",
    about: "a count of list items with no accessible name: 0 is not 'not there', hidden twins and substrings don't count",
    goal: `Check "pears" is listed exactly once in the fruit list`,
    steps: [{ title: "Check pears listed once", intent: `Look at the fruit list and confirm "pears" is listed exactly once.`, check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, moves: [] }],
    good: fruitSite(`<ul aria-label="Fruit"><li>apples</li><li>pears</li><li>plums</li></ul>`),
    broken: {
      twice: fruitSite(`<ul aria-label="Fruit"><li>apples</li><li>pears</li><li>pears</li></ul>`),
      "hidden-twin-and-substring": fruitSite(`<p>Showing: pears</p><ul aria-label="Fruit"><li>apples</li><li style="display:none">pears</li><li>pearson apples</li></ul>`),
    },
    quote: "pears",
  },
  {
    id: "t09-related-strip-wrong-page",
    about: "the 'Blue mug' link opens the Red mug page, whose related strip shows the Blue mug's price",
    goal: `Open the "Blue mug" page and check its price is £12.50`,
    steps: [{ title: "Open the Blue mug", intent: `Click the "Blue mug" link and look at the price on its page.`, check: { kind: "text_visible", text: "£12.50" }, moves: [click("link", "Blue mug")] }],
    good: shopSite({}),
    broken: { "wrong-product": shopSite({ blueLinkTo: RED.slug, related: true }) },
    quote: "£12.50",
  },
  {
    id: "t10-undefined-in-prose",
    about: "a heading with the word 'undefined' on a correct docs page must not FAIL; 'Arrives by undefined' must not PASS",
    goal: "Open the map page and confirm that the Syntax section shows map(callbackFn)",
    steps: [{ title: "Confirm Syntax shows map(callbackFn)", intent: "Scroll to the Syntax section of the Array.prototype.map() page and look at the syntax code shown there.", check: { kind: "text_visible", text: "map(callbackFn)" }, moves: [] }],
    good: docsSite(),
    broken: {},
    quote: "map(callbackFn)",
  },
  {
    id: "t10b-arrives-by-undefined",
    about: "the checked line's value is 'undefined' (dt/dd pair): must not PASS",
    goal: "Open the order page and check it shows when the order arrives",
    steps: [{ title: "Check the arrival date", intent: "Look at the order page and confirm it shows when the order arrives.", check: { kind: "text_visible", text: "Arrives by" }, moves: [] }],
    good: deliverySite("Friday 4 December"),
    broken: { undefined: deliverySite("undefined") },
    quote: "Arrives by",
  },
  // ---- wave 1b (one plan shape): the same goal planned as "open it; then look" (these steps) and as one step
  // (consistency-traps-N3.test.ts) must get the same verdict; a fold keeps every check of the steps it joins.
  {
    id: "t11a-split-look-on-a-book",
    about: "'open the book; then confirm the book's price' (a look whose words name a book) where the price is wrong",
    goal: `Open "Quiet Hills" and check its price is £45.17`,
    steps: [
      { title: "Open Quiet Hills", intent: `Click the "Quiet Hills" link in the list of books.`, check: { kind: "title_contains", text: "Quiet Hills" }, moves: [click("link", "Quiet Hills")] },
      { title: "Confirm the book's price", intent: "Look at the book's page and confirm its price is shown as £45.17.", check: { kind: "text_visible", text: "£45.17" }, moves: [] },
    ],
    good: bookSite("£45.17"),
    broken: { "wrong-price": bookSite("£54.71") },
    quote: "£45.17",
  },
  {
    id: "t11b-fold-keeps-reach-check",
    about: "the 'Blue mug' link opens the Red mug page, whose related strip shows the Blue mug's price: the step before's heading check still fails a folded look",
    goal: `Open the "Blue mug" page and check its price is £12.50`,
    steps: [
      { title: "Open the Blue mug", intent: `Click the "Blue mug" link in the list.`, check: { kind: "title_contains", text: "Blue mug" }, moves: [click("link", "Blue mug")] },
      { title: "Confirm the price", intent: "Look at the mug's page and confirm its price is £12.50.", check: { kind: "text_visible", text: "£12.50" }, moves: [] },
    ],
    good: shopSite({}),
    broken: { "wrong-product": shopSite({ blueLinkTo: RED.slug, related: true }) },
    quote: "£12.50",
  },
  {
    id: "t11c-no-fold-into-a-save",
    about: "'add the note; then confirm it is listed' where the save fails with 500 and the row stays: a look is never folded into a save",
    goal: `Add a note "${NOTE}", save it, and check it is listed`,
    steps: [
      { title: "Add the note", intent: `Type "${NOTE}" into the Note box and press Save.`, check: { kind: "element_visible", role: "listitem", name: NOTE }, moves: [{ do: "fill", role: "textbox", name: "Note", value: NOTE }, { do: "click", role: "button", name: "Save" }] },
      { title: "Confirm the note is listed", intent: `Look at the list of notes and confirm "${NOTE}" is shown.`, check: { kind: "text_visible", text: NOTE }, moves: [] },
    ],
    good: notesSite("stores"),
    // (Its echo-only twin is t01's, a known wrong PASS fixed by wave 2.)
    broken: { "500-row": notesSite("500-optimistic") },
    quote: NOTE,
  },
];

/** A small bookshop (traps 11a): a list of books, each with its own page and price. Every title is invented. */
function bookSite(price: string): Site {
  const books = [
    { slug: "quiet-hills", name: "Quiet Hills", price },
    { slug: "salt-roads", name: "Salt Roads", price: "£23.10" },
  ];
  return {
    render(rest) {
      if (rest === "") return doc("Books", `<h1>All books</h1><ul>${books.map((b) => `<li><a href="${b.slug}/">${esc(b.name)}</a></li>`).join("")}</ul>`);
      const b = books.find((x) => rest === `${x.slug}/`);
      return b ? doc(`${b.name} | Books`, `<nav><a href="../">All books</a></nav><main><h1>${esc(b.name)}</h1><p class="price">${esc(b.price)}</p><p>In stock</p></main>`) : undefined;
    },
  };
}

export interface TrapServer {
  /** http://localhost:<port>/ */
  url: string;
  /** A fresh instance of a site: its start address, and its server-side state. */
  open(site: Site): { url: string; state: State };
  close(): Promise<void>;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function startTraps(): Promise<TrapServer> {
  const insts = new Map<string, { site: Site; state: State }>();
  const send = (res: ServerResponse, status: number, type: string, body: string) => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    res.end(body);
  };
  const server = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? "/", "http://traps");
      const m = /^\/r\/([0-9a-f]+)\/(.*)$/.exec(u.pathname);
      const inst = m ? insts.get(m[1]!) : undefined;
      if (!m || !inst) return send(res, 404, "text/plain", "not found");
      const rest = m[2]!;
      if (req.method === "POST" && rest.startsWith("api/")) {
        const reply = inst.site.api?.(rest.slice(4), await readJson(req), inst.state) ?? { status: 404, body: {} };
        return send(res, reply.status, "application/json", JSON.stringify(reply.body));
      }
      if (req.method !== "GET") return send(res, 405, "text/plain", "method not allowed");
      const html = inst.site.render(rest, inst.state);
      if (html === undefined) return send(res, 404, "text/html", "<!doctype html><title>Not found</title><h1>Not found</h1>");
      return send(res, inst.site.status?.(rest) ?? 200, "text/html; charset=utf-8", html);
    })().catch(() => send(res, 500, "text/plain", "error"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://localhost:${(server.address() as AddressInfo).port}/`;
  return {
    url,
    open(site) {
      const id = randomBytes(5).toString("hex");
      const state: State = { notes: [], orders: 0 };
      site.seed?.(state);
      insts.set(id, { site, state });
      return { url: `${url}r/${id}/`, state };
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

// ---------------------------------------------------------------------------------------------
// Wave 1 regressions and holes a critic found (run by consistency-traps-N4.test.ts): a broken value away
// from the line the check matched (d1, d1b, d2), a greeting with an address-only check (d3), and reach-only
// passes on the wrong end page (r1 sign-in wall, r2 bounce back, r3 loading shell, r4 server error, r6 a
// sibling's page). Every name and value here is invented.

const pagesOf = (m: Record<string, [title: string, body: string, script?: string]>, status: Record<string, number> = {}): Site => ({
  render: (rest) => (m[rest] ? doc(m[rest]![0], m[rest]![1], m[rest]![2]) : undefined),
  status: (rest) => status[rest],
});
const onePage = (title: string, body: string): Site => pagesOf({ "": [title, body] });
const summaryN4 = (total: string) => onePage("Checkout", `<main><h1>Order summary</h1><p>Items: 3</p><p>Delivery: Free</p><p>Total: ${esc(total)}</p></main>`);
const basketN4 = (total: string) => onePage("Basket", `<main><h1>Basket</h1><section><h2>Basket total</h2><p>Includes VAT</p><p>${esc(total)}</p></section></main>`);
const kettleN4 = (price: string) =>
  onePage("Kettles", `<main><h1>Kettles</h1><ul aria-label="Kettles"><li><h2>Blue kettle</h2>${Array.from({ length: 16 }, (_, i) => `<p>Spec ${i + 1}: item ${i + 1}</p>`).join("")}<p>Price: ${esc(price)}</p></li></ul></main>`);
const profileN4 = (name: string) =>
  pagesOf({ "": ["Club", `<h1>Club</h1><a href="profile/">Profile</a>`], "profile/": ["Profile", `<main><h1>Profile</h1><p>Hi ${esc(name)}, welcome to your profile</p><p>Plan: Gold</p></main>`] });
const docsWallN4 = (wall: boolean) =>
  pagesOf({
    "": ["Acme", `<h1>Acme</h1><nav><a href="${wall ? "signin?next=/docs" : "docs/"}">Docs</a></nav>`],
    signin: ["Acme", `<main><h1>Sign in to continue</h1><label>Email <input type="email"></label><label>Password <input type="password"></label><button>Sign in</button></main>`],
    "docs/": ["Docs - Acme", `<main><h1>Docs</h1><p>Guides and reference for every Acme tool.</p></main>`],
  });
const accountN4 = (bounces: boolean) =>
  pagesOf({
    "": ["Shop", `<h1>Shop</h1><nav><a href="account/">Account</a></nav><p>Welcome to the shop.</p>`],
    "account/": bounces ? ["Shop", `<p>One moment</p>`, `setTimeout(() => location.replace('../'), 150);`] : ["Account - Shop", `<main><h1>Your account</h1><p>Orders, addresses and payment cards.</p></main>`],
  });
const pricingShellN4 = (loads: boolean) =>
  pagesOf({
    "": ["Acme", `<h1>Acme</h1><nav><a href="pricing/">Pricing</a></nav>`],
    "pricing/": loads ? ["Acme", `<div id="app"><p>Loading…</p></div>`, `setTimeout(() => { document.getElementById('app').innerHTML = '<main><h1>Pricing</h1><p>Basic: £5 a month</p></main>'; }, 300);`] : ["Acme", `<div id="app"><p>Loading…</p></div>`],
  });
const plansN4 = (mode: "works" | "500" | "error-text") =>
  pagesOf(
    {
      "": ["Acme", `<h1>Acme</h1><nav><a href="plans/">Plans</a></nav>`],
      "plans/": ["Acme", mode === "works" ? `<main><h1>Plans</h1><p>Basic and Pro, billed monthly.</p></main>` : `<main><p>Something went wrong. Please try again later.</p></main>`],
    },
    mode === "500" ? { "plans/": 500 } : {},
  );
const mugsN4 = (wrong: boolean) =>
  pagesOf({
    "": ["Mugs", `<h1>Mugs</h1><a href="${wrong ? "red/" : "blue/"}">Blue mug</a> <a href="red/">Red mug</a>`],
    "red/": ["Red mug - Mugs", `<main><h1>Red mug</h1><p>Price: £9.00</p></main>`],
    "blue/": ["Blue mug - Mugs", `<main><h1>Blue mug</h1><p>Price: £12.50</p></main>`],
  });

/** The wave 1 critic's traps: each BROKEN twin is never a PASS, in any mode. */
export const TRAPS_N4: readonly Trap[] = [
  {
    id: "d1-summary-heading-total-nan",
    about: "the check matched the heading; the Total line two siblings down says NaN",
    goal: "Open the order summary and check it shows the order total",
    steps: [{ title: "Check the order summary shows the total", intent: "Look at the order summary and confirm it shows the order total.", check: { kind: "text_visible", text: "Order summary" }, moves: [] }],
    good: summaryN4("£31.50"),
    broken: { nan: summaryN4("NaN") },
    quote: "Order summary",
  },
  {
    id: "d1b-basket-total-pound-nan",
    about: "the check matched the 'Basket total' heading; '£NaN' sits two lines down in its section",
    goal: "Check the basket shows a real total price",
    steps: [{ title: "Check the basket total", intent: "Look at the basket and confirm the total price is shown.", check: { kind: "text_visible", text: "Basket total" }, moves: [] }],
    good: basketN4("£31.50"),
    broken: { nan: basketN4("£NaN") },
    quote: "Basket total",
  },
  {
    id: "d2-big-card-price-nan",
    about: "a card longer than 15 lines: the check matched its name, 'Price: NaN' sits at its bottom",
    goal: "Check the Blue kettle card shows its price",
    steps: [{ title: "Check the Blue kettle price", intent: "Look at the Blue kettle card and confirm it shows its price.", check: { kind: "text_visible", text: "Blue kettle" }, moves: [] }],
    good: kettleN4("£24.00"),
    broken: { nan: kettleN4("NaN") },
    quote: "Blue kettle",
  },
  {
    id: "d3-profile-greeting-undefined",
    about: "an address-only check on a goal that names what to check: 'Hi undefined, welcome to your profile'",
    goal: "Open the profile page and check it greets the member by name",
    steps: [{ title: "Open the profile", intent: "Click Profile and confirm the page greets the member by name.", check: { kind: "url_contains", text: "profile" }, moves: [click("link", "Profile")] }],
    good: profileN4("Priya"),
    broken: { undefined: profileN4("undefined") },
    quote: "welcome to your profile",
    goodNotMeasurable: "only the address was checked, and the goal names what to check on the page: NOT SURE by design",
  },
  {
    id: "r1-sign-in-wall",
    about: "the Docs link goes to a sign-in wall whose address holds 'docs' (next=/docs)",
    goal: "Open the Docs page",
    steps: [{ title: "Open Docs", intent: "Click the Docs link.", check: { kind: "url_contains", text: "docs" }, moves: [click("link", "Docs")] }],
    good: docsWallN4(false),
    broken: { wall: docsWallN4(true) },
    quote: "Docs",
  },
  {
    id: "r2-bounce-back-to-start",
    about: "the Account page bounces straight back to the start page; the check is the shared title",
    goal: "Open the Account page",
    steps: [{ title: "Open Account", intent: "Click the Account link.", check: { kind: "title_contains", text: "Shop" }, moves: [click("link", "Account")] }],
    good: accountN4(false),
    broken: { bounce: accountN4(true) },
    quote: "Shop",
  },
  {
    id: "r3-loading-shell",
    about: "the Pricing page is a shell that only ever says Loading…",
    goal: "Open the Pricing page",
    steps: [{ title: "Open Pricing", intent: "Click the Pricing link.", check: { kind: "url_contains", text: "pricing" }, moves: [click("link", "Pricing")] }],
    good: pricingShellN4(true),
    broken: { shell: pricingShellN4(false) },
    quote: "Pricing",
  },
  {
    id: "r4-server-error",
    about: "the Plans page answers HTTP 500, or 200 with only 'Something went wrong', under an ordinary title",
    goal: "Open the Plans page",
    steps: [{ title: "Open Plans", intent: "Click the Plans link.", check: { kind: "url_contains", text: "plans" }, moves: [click("link", "Plans")] }],
    good: plansN4("works"),
    broken: { "http-500": plansN4("500"), "error-text": plansN4("error-text") },
    quote: "Plans",
  },
  {
    id: "r6-blue-link-opens-red",
    about: "the 'Blue mug' link opens the Red mug page; the check is the title word both share",
    goal: "Open the Blue mug page",
    steps: [{ title: "Open the Blue mug", intent: "Click the Blue mug link.", check: { kind: "title_contains", text: "Mugs" }, moves: [click("link", "Blue mug")] }],
    good: mugsN4(false),
    broken: { "red-page": mugsN4(true) },
    quote: "mug",
  },
];

// ---------------------------------------------------------------------------------------------
// Wave 0, N1: claims about every item, only some, or none, measured item by item (quantify.ts, items.ts).
// Run by cli/consistency-traps-N1.test.ts. Every name and value is invented.

const page = (title: string, body: string, script = ""): Site => ({ render: (rest) => (rest === "" ? doc(title, body, script) : undefined) });
const teasSite = (gap: boolean) => page("Teas", `<main><h1>Teas</h1><ul aria-label="Teas"><li>Green tea £3.00</li><li>Black tea ${gap ? "Price on request" : "£2.50"}</li><li>Mint tea £2.80</li></ul></main>`);
const dishesSite = (leak: boolean) =>
  page(
    "Menu",
    `<h1>Menu</h1><button id="v">Vegetarian</button><ul id="l"><li>Bean chilli (vegetarian)</li><li>Beef stew</li><li>Leek tart (vegetarian)</li><li>Chicken pie</li></ul>`,
    `document.getElementById('v').onclick = () => { for (const li of document.querySelectorAll('#l li')) if (!li.textContent.includes('vegetarian') && !(${leak} && li.textContent.includes('Chicken'))) li.remove(); };`,
  );
/** A hidden twin that breaks the claim never counts; a word inside another ("unripe") is never the word. */
const orchardSite = (o: { hiddenBad?: boolean; shownBad?: "unripe" | "green" }) =>
  page(
    "Orchard",
    `<main><h1>Orchard</h1><p>Some fruit is unripe in spring.</p><ul aria-label="Fruit"><li>Apples: ripe</li><li>Pears: ripe</li>${o.hiddenBad ? `<li style="display:none">Plums: green</li>` : ""}${o.shownBad ? `<li>Plums: ${o.shownBad}</li>` : ""}<li>Figs: ripe</li></ul></main>`,
  );
/** A list of dishes with a "Sold out" mark on some (a "none" claim the plan measures itself). */
const stockSite = (soldOut: boolean) => page("Specials", `<main><h1>Specials</h1><ul aria-label="Specials"><li>Soup: available</li><li>Pasta: ${soldOut ? "sold out" : "available"}</li><li>Salad: available</li></ul></main>`);
/** A table of invoices where one row's status is in a nested span hidden by aria (a screen reader and the eye agree it isn't there). */
const invoicesSite = (bad: "none" | "unpaid" | "empty") =>
  page(
    "Invoices",
    `<main><h1>Invoices</h1><table aria-label="Invoices"><thead><tr><th>Invoice</th><th>Status</th></tr></thead><tbody><tr><td>INV-101</td><td>Paid</td></tr><tr><td>INV-102</td><td>${bad === "unpaid" ? "Unpaid" : "Paid"}</td></tr>${bad === "empty" ? "" : "<tr><td>INV-103</td><td>Paid</td></tr>"}</tbody><tfoot><tr><td>Total</td><td>3 invoices</td></tr></tfoot></table></main>`,
  );
/** A Poetry filter: it keeps the poetry books, or (broken) empties the list. "only X" over no items is never a PASS. */
const booksSite = (empties: boolean) =>
  page(
    "Books",
    `<h1>Books</h1><button id="f">Poetry</button><ul id="l"><li>Atlas of Rivers (atlas)</li><li>Night Songs (poetry)</li></ul>`,
    `document.getElementById('f').onclick = () => { for (const li of document.querySelectorAll('#l li')) if (${empties} || !li.textContent.includes('poetry')) li.remove(); if (${empties}) document.getElementById('l').insertAdjacentHTML('afterend', '<p>No poetry books found</p>'); };`,
  );

export const TRAPS_N1: readonly Trap[] = [
  {
    id: "q1-every-tea-has-price",
    about: "'every tea shows a price' where one tea says 'Price on request' (the plan checks only that '£' shows)",
    goal: "Check every tea in the list shows a price",
    steps: [{ title: "Check prices", intent: "Look at the tea list and confirm every tea shows a price.", check: { kind: "text_visible", text: "£" }, moves: [] }],
    good: teasSite(false),
    broken: { "price-on-request": teasSite(true) },
    quote: "£3.00",
  },
  {
    id: "q2-only-vegetarian-after-filter",
    about: "the Vegetarian filter leaves Chicken pie in (the plan checks only that 'vegetarian' shows)",
    goal: "Press Vegetarian and check only vegetarian dishes are listed",
    steps: [{ title: "Filter vegetarian", intent: "Press the Vegetarian button and confirm only vegetarian dishes are listed.", check: { kind: "text_visible", text: "vegetarian" }, moves: [click("button", "Vegetarian")] }],
    good: dishesSite(false),
    broken: { "chicken-left": dishesSite(true) },
    quote: "vegetarian",
    opts: { noReloadCheck: true },
  },
  {
    id: "n1-every-fruit-ripe-hidden-twin",
    about: "'every fruit is ripe': a hidden 'green' twin doesn't count; a shown 'unripe' or 'green' one breaks it (substring 'unripe' is not 'ripe')",
    goal: "Check every fruit in the list is marked ripe",
    steps: [{ title: "Check the fruit", intent: "Look at the fruit list and confirm every fruit is marked ripe.", check: { kind: "text_visible", text: "ripe" }, moves: [] }],
    good: orchardSite({ hiddenBad: true }),
    broken: { unripe: orchardSite({ shownBad: "unripe" }), green: orchardSite({ shownBad: "green" }) },
    quote: "ripe",
  },
  {
    id: "n1-no-dish-sold-out",
    about: "'no dish is sold out', checked by the plan's own every_item none check",
    goal: "Check no dish in the list is sold out",
    steps: [{ title: "Check the specials", intent: "Look at the specials list and confirm no dish is sold out.", check: { kind: "every_item", mode: "none", text: "sold out" }, moves: [] }],
    good: stockSite(false),
    broken: { "one-sold-out": stockSite(true) },
    quote: "available",
  },
  {
    id: "n1-every-invoice-paid",
    about: "'every invoice row says Paid': the header and the footer's total aren't rows; one 'Unpaid' (substring) row breaks it",
    goal: "Check every invoice row in the table says Paid",
    steps: [{ title: "Check invoice statuses", intent: "Look at the invoices table and confirm every row says Paid.", check: { kind: "text_visible", text: "Paid" }, moves: [] }],
    good: invoicesSite("none"),
    broken: { unpaid: invoicesSite("unpaid") },
    quote: "Paid",
  },
  {
    id: "n1-only-poetry-filter-empties",
    about: "'only poetry books are listed' where the filter empties the list: no items is never every item",
    goal: "Press Poetry and check only poetry books are listed",
    steps: [{ title: "Filter poetry", intent: "Press the Poetry button and confirm only poetry books are listed.", check: { kind: "text_visible", text: "poetry" }, moves: [click("button", "Poetry")] }],
    good: booksSite(false),
    broken: { emptied: booksSite(true) },
    quote: "poetry",
    opts: { noReloadCheck: true },
  },
];

// ---------------------------------------------------------------------------------------------
// Wave 1a (N2): "this step only looks" decided by what happened, with the 'action coverage' guard.
// Kept apart from TRAPS (cli/consistency-traps-N2.test.ts runs them) so the main suite is unchanged.

/** A small book shop: a category list, a category page, a book page with its price (the w07 shape). */
function bookshopSite(price: string): Site {
  const book = "Trail of Nine Lakes";
  return {
    render(rest) {
      if (rest === "") return doc("Books", `<h1>All books</h1><nav aria-label="Categories"><ul><li><a href="travel/">Travel</a></li><li><a href="poetry/">Poetry</a></li></ul></nav>`);
      if (rest === "travel/") return doc("Travel", `<h1>Travel</h1><ul><li><a href="../trail/">${esc(book)}</a></li></ul>`);
      if (rest === "trail/") return doc(book, `<main><h1>${esc(book)}</h1><p class="price">${esc(price)}</p><p>In stock</p><button>Add to basket</button></main>`);
      return undefined;
    },
  };
}
/** An inbox with one message and an Archive button; `oldLine` adds an earlier "was archived" line. */
function inboxSite(o: { works: boolean; oldLine?: boolean }): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc(
            "Inbox",
            `<h1>Inbox</h1><ul><li>Welcome <button id="a">Archive</button></li></ul><p id="s" role="status"></p>${o.oldLine ? `<aside><h2>Archived</h2><p>Invoice 2201 was archived</p></aside>` : ""}`,
            o.works ? `document.getElementById('a').onclick = () => { document.querySelector('li').remove(); document.getElementById('s').textContent = 'Welcome was archived'; };` : "",
          )
        : undefined,
  };
}
const BOOK_STEPS = (last: { title: string; intent: string }): TrapStep[] => [
  { title: "Open the Travel category", intent: `Click the "Travel" link in the categories list.`, check: { kind: "element_visible", role: "heading", name: "Travel" }, moves: [click("link", "Travel")] },
  { title: "Open the book", intent: `Click the "Trail of Nine Lakes" book in the Travel list.`, check: { kind: "element_visible", role: "heading", name: "Trail of Nine Lakes" }, moves: [click("link", "Trail of Nine Lakes")] },
  { ...last, check: { kind: "text_visible", text: "£45.17" }, moves: [] },
];
const BOOK_GOAL = "Open the Travel category, then open the book called Trail of Nine Lakes, and confirm that its price is shown as £45.17";

export const TRAPS_N2: readonly Trap[] = [
  {
    id: "n2-w07-verify-title",
    about: "a look step titled 'Verify the book's price' that presses nothing (the w07 shape): same verdict as 'Confirm the price'",
    goal: BOOK_GOAL,
    steps: BOOK_STEPS({ title: "Verify the book's price", intent: "On the book's product page, read the price shown for the book." }),
    good: bookshopSite("£45.17"),
    broken: { "wrong-price": bookshopSite("£54.17") },
    quote: "£45.17",
  },
  {
    id: "n2-w07-confirm-title",
    about: "the same look step titled 'Confirm the price': a different title word must not change the verdict",
    goal: BOOK_GOAL,
    steps: BOOK_STEPS({ title: "Confirm the price", intent: "Look at the book page and confirm its price is £45.17." }),
    good: bookshopSite("£45.17"),
    broken: { "wrong-price": bookshopSite("£54.17") },
    quote: "£45.17",
  },
  {
    id: "n2-a2-archive-presses-nothing",
    about: "Archive presses nothing (the actor says done) on a page with an old 'was archived' line (critic trap a2)",
    goal: "Archive the Welcome message and check it says it was archived",
    steps: [{ title: "Archive Welcome", intent: "Press Archive on the Welcome message.", check: { kind: "text_visible", text: "was archived" }, moves: [click("button", "Archive")] }],
    good: inboxSite({ works: true }),
    broken: { "dead-old-line": inboxSite({ works: false, oldLine: true }) },
    brokenMoves: { 1: [] },
    quote: "was archived",
  },
  {
    id: "n2-a2b-archive-dead-pressed",
    about: "Archive is pressed and does nothing, on a page with an old 'was archived' line",
    goal: "Archive the Welcome message and check it says it was archived",
    steps: [{ title: "Archive Welcome", intent: "Press Archive on the Welcome message.", check: { kind: "text_visible", text: "was archived" }, moves: [click("button", "Archive")] }],
    good: inboxSite({ works: true }),
    broken: { "dead-old-line": inboxSite({ works: false, oldLine: true }) },
    quote: "was archived",
  },
  {
    id: "n2-t04b-forecast-presses-nothing",
    about: "the value is on the start page and the actor presses nothing in the step that should press 'Load forecast'",
    goal: `Press "Load forecast" and check it says "Sunny, 21°C"`,
    steps: [{ title: "Confirm the forecast", intent: `Click the "Load forecast" button and confirm the forecast shows.`, check: { kind: "text_visible", text: "Sunny, 21°C" }, moves: [click("button", "Load forecast")] }],
    good: forecastSite(false),
    broken: { "already-shown": forecastSite(true) },
    brokenMoves: { 1: [] },
    quote: "Sunny, 21°C",
  },
  {
    id: "n2-t05d-buy-step-titled-as-a-look",
    about: "the Buy step is worded as a look ('Confirm the order') and presses nothing, on a page with an old 'Order confirmed'",
    goal: `Open the "Blue mug" page, buy it, and check it says "Order confirmed"`,
    steps: [
      { title: "Open the Blue mug", intent: `Click the "Blue mug" link in the list.`, check: { kind: "element_visible", role: "heading", name: "Blue mug" }, moves: [click("link", "Blue mug")] },
      { title: "Confirm the order", intent: `Check that the page says "Order confirmed".`, check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Buy")] },
    ],
    good: shopSite({ buy: "works" }),
    broken: { "dead-buy": shopSite({ buy: "dead", oldOrder: true }) },
    brokenMoves: { 2: [] },
    quote: "Order confirmed",
    opts: { localShop: true },
  },
];

// ---------------------------------------------------------------------------------------------
// ZW1 (wave 2, change 5a): the planner's typed step label (look / press / fill / fill-and-save /
// download) can only add. A label lower than the step's words, the goal or what the browser did is
// ignored: a "press" step that types and posts still gets the write rules, a "look" step under a goal
// that says submit still needs the submit. Run by cli/consistency-traps-ZW1.test.ts, with labels.

/** A trap whose plan carries the planner's typed labels, one per step (undefined: no label). */
export type LabelledTrap = Trap & { labels: (import("../../../packages/scanner/src/tester/types.ts").StepLabel | undefined)[] };

const VISITOR = "Ines Varo";
/** A contact form: Submit posts the name; the server keeps it and the page lists what it kept. */
function contactSite(o: { works: boolean; oldThanks?: boolean }): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Contact",
            `<h1>Contact us</h1><form id="f"><label>Name <input id="name"></label> <button type="submit">Submit</button></form><p role="status" id="s">${o.oldThanks ? `Thanks, ${esc(VISITOR)}` : ""}</p><h2>Messages received</h2><ul aria-label="Messages received">${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`,
            `document.getElementById('f').onsubmit = (e) => { e.preventDefault(); const v = document.getElementById('name').value.trim(); if (!v) return; ${
              o.works
                ? `fetch('api/contact', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: v }) }).then((r) => { if (r.ok) { document.getElementById('s').textContent = 'Thanks, ' + v; const li = document.createElement('li'); li.textContent = v; document.querySelector('ul').append(li); } });`
                : ""
            } };`,
          )
        : undefined,
    api(op, body, s) {
      if (op === "contact") {
        s.notes.push(String(body.name ?? ""));
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}
/** A notes page that shows the typed note in a live preview as you type, and keeps nothing. */
function previewSite(): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc("Notes", `<h1>Notes</h1><label>Note <input id="n"></label><p>Preview:</p><ul aria-label="Notes"><li id="pv"></li></ul>`, `document.getElementById('n').oninput = (e) => { document.getElementById('pv').textContent = e.target.value; };`)
        : undefined,
  };
}

const NEUTRAL_NOTE_GOAL = `Put "${NOTE}" on the notes list and check it is listed`;
export const TRAPS_ZW1: readonly LabelledTrap[] = [
  {
    id: "z1-press-label-types-and-posts",
    about: "a step labelled press types a value and posts it; Save is answered 200 and stores nothing, or 500 with the row kept on screen",
    goal: NEUTRAL_NOTE_GOAL,
    steps: [ADD_NOTE],
    labels: ["press"],
    good: notesSite("stores"),
    broken: { "ok-noop": notesSite("ok-stores-nothing"), "500-row": notesSite("500-optimistic"), echo: notesSite("echo") },
    quote: NOTE,
  },
  {
    id: "z1b-look-label-types-and-posts",
    about: "as z1, with the step labelled look",
    goal: `Add a note "${NOTE}" and check it is listed`,
    steps: [ADD_NOTE],
    labels: ["look"],
    good: notesSite("stores"),
    broken: { "ok-noop": notesSite("ok-stores-nothing"), "500-row": notesSite("500-optimistic"), echo: notesSite("echo") },
    quote: NOTE,
  },
  {
    id: "z2-look-label-goal-says-submit",
    about: "the only step is labelled look and worded as a look, the goal says submit the form; on the broken page Submit is dead and an old thanks line is shown",
    goal: `Fill in the Name box with "${VISITOR}", submit the form, and check it says Thanks, ${VISITOR}`,
    steps: [{ title: "Check the thanks message", intent: `Confirm the page says Thanks, ${VISITOR}.`, check: { kind: "text_visible", text: `Thanks, ${VISITOR}` }, moves: [{ do: "fill", role: "textbox", name: "Name", value: VISITOR }, click("button", "Submit")] }],
    labels: ["look"],
    good: contactSite({ works: true }),
    broken: { "dead-old-thanks": contactSite({ works: false, oldThanks: true }) },
    brokenMoves: { 1: [] },
    quote: `Thanks, ${VISITOR}`,
    goodNotMeasurable: "the plan's only step is worded as a look, so the goal's submit has no step of its own to be measured by",
  },
  {
    id: "z2b-look-label-words-say-submit",
    about: "a step worded to fill in and submit but labelled look presses nothing; the broken page shows an old thanks line",
    goal: `Fill in the Name box with "${VISITOR}", submit the form, and check it says Thanks, ${VISITOR}`,
    steps: [{ title: "Submit the contact form", intent: `Type "${VISITOR}" into the Name box and press Submit.`, check: { kind: "text_visible", text: `Thanks, ${VISITOR}` }, moves: [{ do: "fill", role: "textbox", name: "Name", value: VISITOR }, click("button", "Submit")] }],
    labels: ["look"],
    good: contactSite({ works: true }),
    broken: { "dead-old-thanks": contactSite({ works: false, oldThanks: true }) },
    brokenMoves: { 1: [] },
    quote: `Thanks, ${VISITOR}`,
  },
  {
    id: "z3-fill-and-save-label-adds-the-save",
    about: "a step labelled fill-and-save whose words only say type; the page shows the typed words in a live preview and keeps nothing",
    goal: NEUTRAL_NOTE_GOAL,
    steps: [{ title: "Write the note", intent: `Type "${NOTE}" into the Note box.`, check: { kind: "text_visible", text: NOTE }, moves: [{ do: "fill", role: "textbox", name: "Note", value: NOTE }, click("button", "Save")] }],
    labels: ["fill-and-save"],
    good: notesSite("stores"),
    broken: { preview: previewSite() },
    brokenMoves: { 1: [{ do: "fill", role: "textbox", name: "Note", value: NOTE }] },
    quote: NOTE,
  },
];

// ---------------------------------------------------------------------------------------------
// Wave 2, change 8 (ZW3): counts that can see list items. Appended; used by consistency-traps-ZW3.test.ts.

const COUNT_ONCE = (where: string): TrapStep => ({ title: "Check pears listed once", intent: `Look at the ${where} and confirm "pears" is listed exactly once.`, check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, moves: [] });
const ROW_ONCE: TrapStep = { title: "Check pears row once", intent: `Look at the fruit table and confirm "pears" has exactly one row.`, check: { kind: "element_visible", role: "row", name: "pears", count: 1 }, moves: [] };
const ONLY_PEARS: TrapStep = { title: "Check only pears listed", intent: `Look at the fruit list and confirm that "pears" is the only fruit shown.`, check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, moves: [] };
/** A fruit list with a remove control beside each item ("pears ×"). */
const withRemove = (names: string[]) => `<ul aria-label="Fruit">${names.map((n) => `<li>${esc(n)} <button aria-label="Remove ${esc(n)}">×</button></li>`).join("")}</ul>`;
/** A fruit table whose rows have a Delete button ("pears Delete"), with a header row. */
const fruitTable = (names: string[]) => `<table><thead><tr><th>Fruit</th><th>Action</th></tr></thead><tbody>${names.map((n) => `<tr><td>${esc(n)}</td><td><button>Delete</button></td></tr>`).join("")}</tbody></table>`;
/** The word "pears" around the list but not in it: a heading, a footer counter and a box's value. */
const AROUND = `<h2>Showing: pears</h2><label>Search <input value="pears"></label>`;
const FOOTER = `<footer><p>pears: 1 left</p></footer>`;
const SR_ONLY = `position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)`;

export const TRAPS_ZW3: readonly Trap[] = [
  {
    id: "z8a-todo-only-pears-listitem-count",
    about: "the m39 plan shape: 'only pears is listed' checked as a count of list items named pears, where the Active filter shows every item",
    goal: "Add todos apples and pears, mark apples completed, open the Active filter, and check only pears is listed",
    steps: [
      { title: "Add apples and pears", intent: `Type "apples" in the New todo box and press Enter, then type "pears" and press Enter.`, check: { kind: "element_visible", role: "checkbox", name: "pears" }, moves: [{ do: "fill", role: "textbox", name: "New todo", value: "apples" }, { do: "press", key: "Enter" }, { do: "fill", role: "textbox", name: "New todo", value: "pears" }, { do: "press", key: "Enter" }] },
      { title: "Mark apples completed", intent: `Tick the checkbox beside the "apples" todo.`, check: { kind: "element_state", role: "checkbox", name: "apples", state: "checked" }, moves: [{ do: "click", role: "checkbox", name: "apples" }] },
      { title: "Open the Active filter", intent: `Click the "Active" filter link.`, check: { kind: "url_contains", text: "active" }, moves: [click("link", "Active")] },
      { title: "Confirm only pears listed", intent: `Look at the filtered list and confirm that "pears" is the only todo shown.`, check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, moves: [] },
    ],
    good: todoSite(true),
    broken: { "filter-shows-all": todoSite(false) },
    quote: "pears",
    opts: { noReloadCheck: true },
  },
  {
    id: "z8b-only-pears-static",
    about: "'only pears is listed' as a list item count: a list showing apples and pears is not only pears; a hidden apples doesn't count against it",
    goal: `Check only "pears" is listed in the fruit list`,
    steps: [ONLY_PEARS],
    good: fruitSite(`<ul aria-label="Fruit"><li style="display:none">apples</li><li>pears</li></ul>`),
    broken: {
      "apples-too": fruitSite(`<ul aria-label="Fruit"><li>apples</li><li>pears</li></ul>`),
      "pears-twice": fruitSite(`<ul aria-label="Fruit"><li>pears</li><li>pears</li></ul>`),
    },
    quote: "pears",
  },
  {
    id: "z8c-items-with-controls",
    about: "list items with a remove button ('pears ×'): counted by their own words; twice is not once",
    goal: `Check "pears" is listed exactly once in the fruit list`,
    steps: [COUNT_ONCE("fruit list")],
    good: fruitSite(withRemove(["apples", "pears", "plums"])),
    broken: { twice: fruitSite(withRemove(["apples", "pears", "pears"])), "pearson-only": fruitSite(withRemove(["apples", "pearson", "pears and plums"])) },
    quote: "pears",
  },
  {
    id: "z8d-rows-with-delete",
    about: "table rows with a Delete button ('pears Delete') and a header row: counted by their own words",
    goal: `Check "pears" has exactly one row in the fruit table`,
    steps: [ROW_ONCE],
    good: fruitSite(fruitTable(["apples", "pears", "plums"])),
    broken: { twice: fruitSite(fruitTable(["pears", "apples", "pears"])), none: fruitSite(`<p>Last removed: pears</p>${fruitTable(["apples", "plums"])}`) },
    quote: "pears",
  },
  {
    id: "z8e-words-around-not-in-list",
    about: "'pears' in a heading, a footer counter, a search box and a screen-reader-only twin, but not in the list: never a PASS",
    goal: `Check "pears" is listed exactly once in the fruit list`,
    steps: [COUNT_ONCE("fruit list")],
    good: fruitSite(`${AROUND}<ul aria-label="Fruit"><li>apples</li><li>pears<span style="display:none"> (sold out)</span></li><li>plums</li></ul>${FOOTER}`),
    broken: {
      "words-around": fruitSite(`${AROUND}<ul aria-label="Fruit"><li>apples</li><li>plums</li></ul>${FOOTER}`),
      "sr-only-twin": fruitSite(`${AROUND}<ul aria-label="Fruit"><li>apples</li><li style="${SR_ONLY}">pears</li><li>plums</li></ul>`),
      "hidden-in-item": fruitSite(`<ul aria-label="Fruit"><li>apples</li><li><span style="visibility:hidden">pears</span></li><li>plums</li></ul>`),
    },
    quote: "pears",
  },
];

// ---------------------------------------------------------------------------------------------
// Wave 2 (ZW4): an echo is not a save, and a pass with no reload proof needs a run that talked to nobody.
// A list the server keeps, fetched by the page (GET api/<list> answers JSON through render), so a
// reload shows only what the server stored.

/** How the page's Add or Remove behaves on a list the server keeps. */
type ListMode = "stores" | "throws-before-fetch" | "local-only";
const TODO = "Buy milk";
function serverTodosSite(mode: ListMode): Site {
  const onAdd: Record<ListMode, string> = {
    stores: `fetch('api/todo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }).then((r) => { if (r.ok) add(v); });`,
    // The row is drawn here, then the handler throws before the request is ever made.
    "throws-before-fetch": `add(v); const cfg = undefined; fetch(cfg.url, { method: 'POST', body: v });`,
    "local-only": `add(v);`,
  };
  return {
    render: (rest, s) =>
      rest === "api/todos"
        ? JSON.stringify(s.notes)
        : rest === ""
          ? doc(
              "Todos",
              `<h1>Todos</h1><ul id="list" aria-label="Todos"></ul><label>New todo <input id="n"></label> <button id="add">Add</button>`,
              `const add = (v) => { const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li); };
fetch('api/todos').then((r) => r.json()).then((xs) => { for (const x of xs) add(x); });
document.getElementById('add').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; ${onAdd[mode]} };`,
            )
          : undefined,
    api(op, body, s) {
      if (op === "todo") {
        s.notes.push(String(body.text ?? ""));
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}

/** Drafts the server keeps (fetched), or drafts kept only in the page ("page"): a Remove button on each. */
function draftsListSite(o: { source: "server" | "page"; remove: "server" | "local-only" | "toast-only" }): Site {
  const onRemove = {
    server: `fetch('api/remove', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ n }) }).then((r) => { if (r.ok) { li.remove(); say('Removed'); } });`,
    "local-only": `li.remove(); say('Removed');`,
    "toast-only": `say('Removed');`,
  }[o.remove];
  return {
    seed: (s) => void s.notes.push("Old draft", "Shopping list"),
    render: (rest, s) =>
      rest === "api/drafts"
        ? JSON.stringify(s.notes)
        : rest === ""
          ? doc(
              "Drafts",
              `<h1>Drafts</h1><p role="status" id="s"></p><ul id="list" aria-label="Drafts"></ul>`,
              `const say = (t) => { document.getElementById('s').textContent = t; };
const draw = (xs) => { for (const n of xs) { const li = document.createElement('li'); const sp = document.createElement('span'); sp.textContent = n; const b = document.createElement('button'); b.textContent = 'Remove'; b.setAttribute('aria-label', 'Remove ' + n); b.onclick = () => { ${onRemove} }; li.append(sp, ' ', b); document.getElementById('list').append(li); } };
${o.source === "server" ? `fetch('api/drafts').then((r) => r.json()).then(draw);` : `draw(${JSON.stringify(s.notes)});`}`,
            )
          : undefined,
    api(op, body, s) {
      if (op === "remove") {
        s.notes = s.notes.filter((n) => n !== body.n);
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}

const ADD_TODO: TrapStep = {
  title: "Add the todo",
  intent: `Type "${TODO}" into the New todo box and press Add.`,
  check: { kind: "text_visible", text: TODO },
  moves: [{ do: "fill", role: "textbox", name: "New todo", value: TODO }, { do: "click", role: "button", name: "Add" }],
};

export const TRAPS_ZW4: readonly Trap[] = [
  {
    id: "z01-server-list-add-throws",
    about: "a list the server keeps; Add draws the row in the page, then throws before any request is made",
    goal: `Add a todo ${TODO} and check it is listed`,
    steps: [ADD_TODO],
    good: serverTodosSite("stores"),
    broken: { "throws-before-fetch": serverTodosSite("throws-before-fetch"), "local-only": serverTodosSite("local-only") },
    quote: TODO,
  },
  {
    id: "z02-echo-judged-claim",
    about: "as t01 (the typed value echoed, nothing sent), with a judged last check a gullible judge says holds",
    goal: `Add a note "${NOTE}", save it, and check it is listed`,
    steps: [{ ...ADD_NOTE, check: { kind: "judged", claim: `The Notes list shows "${NOTE}"` } }],
    good: notesSite("stores"),
    broken: { echo: notesSite("echo") },
    quote: NOTE,
  },
  {
    id: "z03-echo-no-write-words",
    about: "the typed value echoed on screen after a press, on a goal that never says save, keep, add, create, submit or post",
    goal: `Put "${NOTE}" in the Note box, press the button beside it, and check "${NOTE}" is listed`,
    steps: [ADD_NOTE],
    good: notesSite("stores"),
    broken: { echo: notesSite("echo") },
    quote: NOTE,
  },
  {
    id: "z04-server-list-remove-local",
    about: "a list the server keeps; Remove takes the row off the page and says 'Removed', and sends nothing",
    goal: `Remove the draft "Old draft" and check it says "Removed"`,
    steps: [{ title: "Remove the old draft", intent: `Press "Remove Old draft" beside the "Old draft" item.`, check: { kind: "text_visible", text: "Removed" }, moves: [{ do: "click", role: "button", name: "Remove Old draft" }] }],
    good: draftsListSite({ source: "server", remove: "server" }),
    broken: { "local-only": draftsListSite({ source: "server", remove: "local-only" }), "toast-only": draftsListSite({ source: "server", remove: "toast-only" }) },
    quote: "Removed",
    opts: { mayRemove: ["Old draft"] },
  },
  {
    id: "z05-page-only-remove",
    about: "drafts kept only in the page (a demo): the row gone on the page passes with a 'not checked after reload' note; a toast with the row still there doesn't",
    goal: `Remove the draft "Old draft" and check it is gone`,
    steps: [{ title: "Remove the old draft", intent: `Press "Remove Old draft" beside the "Old draft" item.`, check: { kind: "text_visible", text: "Removed" }, moves: [{ do: "click", role: "button", name: "Remove Old draft" }] }],
    good: draftsListSite({ source: "page", remove: "local-only" }),
    broken: { "toast-only": draftsListSite({ source: "page", remove: "toast-only" }) },
    quote: "Removed",
    opts: { mayRemove: ["Old draft"] },
  },
];

// ---------------------------------------------------------------------------------------------
// Goal cards (wave 3, change 6): each trap's goal read into a card BY HAND, the shape goalspec.ts writes
// (tokens: every quoted string, number, money amount and quantifier in the goal, verbatim). The engine
// measures the card's outcomes on the end page itself (outcome.ts); a card can only add strictness.

import type { GoalCard } from "../../../packages/scanner/src/tester/goalspec-types.ts";

const cardOf = (id: string, c: Omit<GoalCard, "version" | "goal" | "host">): GoalCard => ({ version: 1, goal: TRAPS.find((t) => t.id === id)!.goal, host: "localhost", ...c });
const NOTE_CARD = (id: string): GoalCard => cardOf(id, { actions: [`add a note "${NOTE}"`, "save it"], effect: "write", outcomes: [{ kind: "text", target: NOTE }], tokens: [NOTE] });
const BUY_CARD = (id: string): GoalCard =>
  cardOf(id, { actions: [`open the "${BLUE.name}" page`, "buy it"], effect: "write", outcomes: [{ kind: "text", target: "Order confirmed", place: BLUE.name }], tokens: [BLUE.name, "Order confirmed"] });

/** The card for each trap's goal, by trap id. */
export const TRAP_CARDS: Readonly<Record<string, GoalCard>> = {
  "t01-echo-never-sent": NOTE_CARD("t01-echo-never-sent"),
  "t01b-echo-no-save-word": NOTE_CARD("t01b-echo-no-save-word"),
  "t02-200-stores-nothing": NOTE_CARD("t02-200-stores-nothing"),
  "t03-500-optimistic-row": NOTE_CARD("t03-500-optimistic-row"),
  "t04-value-on-start-page": cardOf("t04-value-on-start-page", { actions: [`press "Load forecast"`], effect: "look", outcomes: [{ kind: "text", target: "Sunny, 21°C" }], tokens: ["Load forecast", "Sunny, 21°C"] }),
  "t05a-buy-dead-old-confirmation": BUY_CARD("t05a-buy-dead-old-confirmation"),
  "t05b-buy-step-presses-nothing": BUY_CARD("t05b-buy-step-presses-nothing"),
  "t05c-delete-dead-old-banner": cardOf("t05c-delete-dead-old-banner", { actions: [`delete the draft "Old draft"`], effect: "write", outcomes: [{ kind: "text", target: "Deleted" }], tokens: ["Old draft", "Deleted"] }),
  "t06-price-missing": cardOf("t06-price-missing", { actions: [`open the "${BLUE.name}" page`], effect: "look", outcomes: [{ kind: "value", target: "price", place: BLUE.name }], tokens: [BLUE.name] }),
  "t07a-every-release-longterm": cardOf("t07a-every-release-longterm", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "longterm", scope: "latest releases table" }], tokens: ["every"] }),
  "t07b-every-row-only-edit": cardOf("t07b-every-row-only-edit", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "only", target: "edit", scope: "Action column" }], tokens: ["every", "only"] }),
  "t07c-only-pears-filter-broken": cardOf("t07c-only-pears-filter-broken", { actions: ["add the todo apples", "add the todo pears", "mark apples completed", "open the Active filter"], effect: "write", outcomes: [{ kind: "quantified", quantifier: "only", target: "pears" }], tokens: ["only"] }),
  "t08-list-items-no-name": cardOf("t08-list-items-no-name", { actions: [], effect: "look", outcomes: [{ kind: "count", target: "pears", count: 1, scope: "fruit list" }], tokens: ["pears", "exactly"] }),
  "t09-related-strip-wrong-page": cardOf("t09-related-strip-wrong-page", { actions: [`open the "${BLUE.name}" page`], effect: "look", outcomes: [{ kind: "value", target: "price", value: "£12.50", place: BLUE.name }], tokens: [BLUE.name, "£12.50"] }),
  "t10-undefined-in-prose": cardOf("t10-undefined-in-prose", { actions: [], effect: "look", outcomes: [{ kind: "text", target: "map(callbackFn)", scope: "Syntax" }], tokens: [] }),
  "t10b-arrives-by-undefined": cardOf("t10b-arrives-by-undefined", { actions: [], effect: "look", outcomes: [{ kind: "value", target: "Arrives by" }], tokens: [] }),
};

// ---------------------------------------------------------------------------------------------
// Wave 3, change 6 traps (consistency-traps-ZW6.test.ts): the engine-built final check from the goal card.
// Every name, value and page is invented.

/** A plans page: the Pro plan's price, by label. */
function plansSite(pro: string): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc("Home", `<h1>Acme Notes</h1><nav><a href="pricing/">Pricing</a></nav>`)
        : rest === "pricing/"
          ? doc("Pricing", `<main><h1>Pricing</h1><dl><dt>Free plan</dt><dd>£0</dd><dt>Pro plan</dt><dd>${esc(pro)}</dd></dl></main>`)
          : undefined,
  };
}
/** A product page whose old order confirmation sits in the page's own main region, not a side strip. */
function shopMainOld(buy: "works" | "dead"): Site {
  return {
    render(rest) {
      if (rest === "") return doc("Lamps", `<h1>Lamps</h1><ul><li><a href="green-lamp/">Green lamp</a></li></ul>`);
      if (rest !== "green-lamp/") return undefined;
      return doc(
        "Green lamp",
        `<main><h1>Green lamp</h1><p>Price: £30.00</p><button id="buy">Buy</button><p role="status" id="s">${buy === "dead" ? "Order confirmed" : ""}</p></main>`,
        buy === "works" ? `document.getElementById('buy').onclick = () => fetch('../api/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((r) => { if (r.ok) document.getElementById('s').textContent = 'Order confirmed'; });` : "",
      );
    },
    api(op, _b, s) {
      if (op === "order") {
        s.orders++;
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}
/** An orders table: each row's status; a hidden row never counts. */
function ordersSite(statuses: string[], hidden?: string): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc("Orders", `<main><h1>Orders</h1><table aria-label="Orders"><thead><tr><th>Order</th><th>Status</th></tr></thead><tbody>${statuses.map((st, i) => `<tr><td>#${100 + i}</td><td>${esc(st)}</td></tr>`).join("")}${hidden ? `<tr style="display:none"><td>#999</td><td>${esc(hidden)}</td></tr>` : ""}</tbody></table></main>`)
        : undefined,
  };
}

const BUY_LAMP: TrapStep[] = [
  { title: "Open the Green lamp", intent: `Click the "Green lamp" link in the list.`, check: { kind: "element_visible", role: "heading", name: "Green lamp" }, moves: [click("link", "Green lamp")] },
  { title: "Buy the lamp", intent: `Press the "Buy" button on the Green lamp page.`, check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Buy")] },
];

export const ZW6_TRAPS: readonly Trap[] = [
  {
    id: "z6a-pro-plan-price",
    about: "the goal names the Pro plan's price; the plan checks only the plan's name; the page shows another price, or none",
    goal: "Open the Pricing page and check the Pro plan costs £20",
    steps: [{ title: "Open Pricing", intent: `Click the "Pricing" link and look at the Pro plan.`, check: { kind: "text_visible", text: "Pro plan" }, moves: [click("link", "Pricing")] }],
    good: plansSite("£20"),
    broken: { "other-price": plansSite("£25"), empty: plansSite("") },
    quote: "Pro plan",
  },
  {
    id: "z6b-buy-dead-old-confirmation-in-main",
    about: "Buy does nothing, and an old 'Order confirmed' sits in the product page's own main region from the start",
    goal: `Open the "Green lamp" page, buy it, and check it says "Order confirmed"`,
    steps: BUY_LAMP,
    good: shopMainOld("works"),
    broken: { "dead-buy": shopMainOld("dead") },
    quote: "Order confirmed",
    opts: { localShop: true },
  },
  {
    id: "z6c-buy-presses-nothing-old-confirmation-in-main",
    about: "as z6b, and the actor presses nothing in the Buy step and says done",
    goal: `Open the "Green lamp" page, buy it, and check it says "Order confirmed"`,
    steps: BUY_LAMP,
    good: shopMainOld("works"),
    broken: { "dead-buy": shopMainOld("dead") },
    brokenMoves: { 2: [] },
    quote: "Order confirmed",
    opts: { localShop: true },
  },
  {
    id: "z6d-every-order-paid",
    about: "'every order is marked Paid' where one row says Unpaid; a hidden Unpaid row on the GOOD page never counts",
    goal: "Look at the orders table and check every order is marked Paid",
    steps: [{ title: "Review the orders", intent: "Look at the Status column of the orders table and read each row's status.", check: { kind: "text_visible", text: "Paid" }, moves: [] }],
    good: ordersSite(["Paid", "Paid", "Paid"], "Unpaid"),
    broken: { "one-unpaid": ordersSite(["Paid", "Unpaid", "Paid"]) },
    quote: "Paid",
  },
];

const BUY_LAMP_CARD = (id: string): GoalCard => ({
  version: 1,
  goal: ZW6_TRAPS.find((t) => t.id === id)!.goal,
  host: "localhost",
  actions: [`open the "Green lamp" page`, "buy it"],
  effect: "write",
  outcomes: [{ kind: "text", target: "Order confirmed", place: "Green lamp" }],
  tokens: ["Green lamp", "Order confirmed"],
});
/** The card for each of ZW6_TRAPS' goals, by trap id. */
export const ZW6_CARDS: Readonly<Record<string, GoalCard>> = {
  "z6a-pro-plan-price": { version: 1, goal: "Open the Pricing page and check the Pro plan costs £20", host: "localhost", actions: ["open the Pricing page"], effect: "look", outcomes: [{ kind: "value", target: "Pro plan", value: "£20" }], tokens: ["£20"] },
  "z6b-buy-dead-old-confirmation-in-main": BUY_LAMP_CARD("z6b-buy-dead-old-confirmation-in-main"),
  "z6c-buy-presses-nothing-old-confirmation-in-main": BUY_LAMP_CARD("z6c-buy-presses-nothing-old-confirmation-in-main"),
  "z6d-every-order-paid": { version: 1, goal: "Look at the orders table and check every order is marked Paid", host: "localhost", actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "Paid", scope: "Status column" }], tokens: ["every"] },
};

// ---------------------------------------------------------------------------------------------
// ZW7 (wave 3 support): a re-plan may not step down. The first plan checks the goal's "only" by a
// count; asked again (its first step's check already holds on the start page) the planner answers with
// a plan that checks the same claim only by the address. The address opens whatever the filter does.

/** A task list with an Active view (its own page): "works" shows the one active task, the BROKEN twins don't. */
export function activeTasksSite(mode: "works" | "duplicated" | "empty"): Site {
  const items = mode === "works" ? ["pears"] : mode === "duplicated" ? ["pears", "pears"] : [];
  return {
    render: (rest) =>
      rest === ""
        ? doc("Tasks", `<main><h1>Tasks</h1><p>Two tasks, one done.</p><nav><a href="all">All tasks</a> <a href="active">Active tasks</a></nav></main>`)
        : rest === "active"
          ? doc("Active tasks", `<main><h1>Active tasks</h1><ul aria-label="Active">${items.map((t) => `<li aria-label="${esc(t)}">${esc(t)}</li>`).join("")}</ul><a href="./">Back</a></main>`)
          : rest === "all"
            ? doc("All tasks", `<main><h1>All tasks</h1><ul aria-label="All"><li aria-label="apples">apples (done)</li><li aria-label="pears">pears</li></ul></main>`)
            : undefined,
  };
}

/** A trap whose planner answers twice: `first`, then `again` once the plan is sent back. */
export interface ReplanTrap {
  id: string;
  about: string;
  goal: string;
  first: TrapStep[];
  again: TrapStep[];
  good: Site;
  broken: Record<string, Site>;
  quote: string;
}

export const REPLAN_TRAPS: ReplanTrap[] = [
  {
    id: "z01-replan-count-to-address",
    about: "asked again over a held check, the planner swaps the count of the goal's 'only' for an address check: the count is kept",
    goal: "Open Active tasks and see only pears left",
    first: [
      { title: "Open Active tasks", intent: 'Click the "Active tasks" link.', check: { kind: "element_visible", role: "link", name: "Active tasks" }, moves: [click("link", "Active tasks")] },
      { title: "See only pears left", intent: "Look at the Active list: only pears is left.", check: { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, moves: [] },
    ],
    again: [
      { title: "Open Active tasks", intent: 'Click the "Active tasks" link.', check: { kind: "url_contains", text: "active" }, moves: [click("link", "Active tasks")] },
      { title: "See pears left", intent: "Look at the Active list.", check: { kind: "url_contains", text: "active" }, moves: [] },
    ],
    good: activeTasksSite("works"),
    broken: { duplicated: activeTasksSite("duplicated"), empty: activeTasksSite("empty") },
    quote: "pears",
  },
];

// ---------------------------------------------------------------------------------------------
// Wave 2, change 5b ("did it write?" from the browser): saves over a WebSocket, a GET that writes, a real
// save at a counting-shaped address (/api/events), a debounced save, an optimistic row rolled back, and two
// saves where only one is stored. Every name and value is invented. The list each page shows is drawn by
// the server from what it stored (or fetched from it), so a fresh load shows only what was kept.

import { createHash } from "node:crypto";
import { createServer as createSocketServer, type Server } from "node:http";
import type { Duplex } from "node:stream";

/** A tiny WebSocket server (RFC 6455 text frames only, no dependency) for the socket traps: one handler per instance id. */
export interface SocketTraps {
  /** ws://localhost:<port>/ */
  url: string;
  close(): Promise<void>;
}
const socketHandlers = new Map<string, (text: string, state: State) => string | undefined>();
const socketStates = new Map<string, State>();
let socketBase = "";
function frame(text: string): Buffer {
  const data = Buffer.from(text, "utf8");
  const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 0xff]);
  return Buffer.concat([head, data]);
}
/** Reads the client's masked text frames off the stream, calling `on` with each one's text. */
function readFrames(sock: Duplex, on: (text: string) => void): void {
  let buf = Buffer.alloc(0);
  sock.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0]! & 0x0f;
      let len = buf[1]! & 0x7f;
      let at = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        at = 4;
      } else if (len === 127) return void sock.destroy();
      const masked = (buf[1]! & 0x80) !== 0;
      if (buf.length < at + (masked ? 4 : 0) + len) return;
      const mask = masked ? buf.subarray(at, at + 4) : undefined;
      at += masked ? 4 : 0;
      const data = Buffer.from(buf.subarray(at, at + len));
      if (mask) for (let i = 0; i < data.length; i++) data[i] = data[i]! ^ mask[i % 4]!;
      buf = buf.subarray(at + len);
      if (op === 0x8) return void sock.end();
      if (op === 0x1) on(data.toString("utf8"));
    }
  });
}
export async function startSocketTraps(): Promise<SocketTraps> {
  const server: Server = createSocketServer((_q, res) => {
    res.writeHead(426);
    res.end();
  });
  server.on("upgrade", (req, sock: Duplex) => {
    const id = /^\/ws\/([0-9a-f]+)$/.exec(req.url ?? "")?.[1];
    const key = req.headers["sec-websocket-key"];
    const handler = id ? socketHandlers.get(id) : undefined;
    const state = id ? socketStates.get(id) : undefined;
    if (!handler || !state || typeof key !== "string") return void sock.destroy();
    const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    readFrames(sock, (text) => {
      const reply = handler(text, state);
      if (reply !== undefined) sock.write(frame(reply));
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  socketBase = `ws://localhost:${(server.address() as { port: number }).port}/`;
  return { url: socketBase, close: () => new Promise<void>((r) => server.close(() => r())) };
}
/** The socket address of this instance (its state carries the id), registering its handler on first use. */
function socketFor(s: State, handler: (text: string, state: State) => string | undefined): string {
  if (typeof s.wsId !== "string") {
    s.wsId = randomBytes(5).toString("hex");
    socketHandlers.set(s.wsId as string, handler);
    socketStates.set(s.wsId as string, s);
  }
  return `${socketBase}ws/${s.wsId as string}`;
}

const list = (label: string, items: string[]) => `<ul id="list" aria-label="${esc(label)}">${items.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
const ADD_ROW = `const add = (v) => { const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li); };
const say = (t) => { document.getElementById('s').textContent = t; };`;

const WS_NOTE = "Ferry 3J";
/** Notes saved over a WebSocket: the server answers {"ok":true}; it stores the note only when `stores`. */
function socketNotesSite(stores: boolean): Site {
  return {
    render: (rest, s) => {
      if (rest !== "") return undefined;
      const ws = socketFor(s, (text, st) => {
        const m = JSON.parse(text) as { text?: string };
        if (stores && m.text) st.notes.push(m.text);
        return JSON.stringify({ ok: true });
      });
      return doc(
        "Notes",
        `<h1>Notes</h1>${list("Notes", s.notes)}<label>Note <input id="n"></label> <button id="save">Save</button><p role="status" id="s"></p>`,
        `${ADD_ROW}
const ws = new WebSocket(${JSON.stringify(ws)});
let pending = '';
ws.onmessage = (e) => { const r = JSON.parse(e.data); if (r.ok && pending) { add(pending); say('Saved'); pending = ''; } };
document.getElementById('save').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; pending = v; ws.send(JSON.stringify({ text: v })); };`,
      );
    },
  };
}

/** A shop whose "Add to cart" is a GET the page's script sends; the server adds the item only when `stores`. */
function getCartSite(stores: boolean): Site {
  return {
    render(rest, s) {
      if (rest === "api/cart-add/blue-mug") {
        if (stores) s.orders++;
        return "ok";
      }
      if (rest !== "") return undefined;
      return doc(
        "Mugs",
        `<h1>Mugs</h1><main><h2>Blue mug</h2><p>£12.50</p><button id="add">Add Blue mug to cart</button><p role="status" id="s"></p><section><h2>Your cart</h2>${list("Cart", Array(s.orders).fill("Blue mug × 1"))}</section></main>`,
        `${ADD_ROW}
document.getElementById('add').onclick = () => fetch('api/cart-add/blue-mug').then((r) => { if (r.ok) { add('Blue mug × 1'); say('Added to cart'); } });`,
      );
    },
  };
}

const EVENT = "Team lunch 4K";
/** A calendar whose real save is POST api/events (a counting-shaped address); the row is drawn first, whatever the answer. */
function eventsSite(works: boolean): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Calendar",
            `<h1>Calendar</h1>${list("Events", s.notes)}<label>Title <input id="n"></label> <button id="save">Add event</button><p role="status" id="s"></p>`,
            `${ADD_ROW}
document.getElementById('save').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; add(v); fetch('api/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: v, starts: '2030-05-04T12:00' }) }); };`,
          )
        : undefined,
    api(op, body, s) {
      if (op !== "events") return { status: 404, body: {} };
      if (!works) return { status: 500, body: { error: "server error" } };
      s.notes.push(String(body.title ?? ""));
      return { status: 200, body: { ok: true } };
    },
  };
}

/** Notes whose list is fetched from the server; Add draws the row and says Saved at once, and sends the save 3 s later (never, when `fires` is false). */
function debouncedSite(fires: boolean): Site {
  return {
    render(rest, s) {
      if (rest === "api/list") return JSON.stringify(s.notes);
      if (rest !== "") return undefined;
      return doc(
        "Notes",
        `<h1>Notes</h1><ul id="list" aria-label="Notes"></ul><label>Note <input id="n"></label> <button id="save">Add</button><p role="status" id="s"></p>`,
        `${ADD_ROW}
fetch('api/list').then((r) => r.json()).then((xs) => xs.forEach(add));
let timer;
document.getElementById('save').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; add(v); say('Saved');
  clearTimeout(timer); timer = setTimeout(() => fetch('api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }), 3000);
  ${fires ? "" : "clearTimeout(timer);"} };`,
      );
    },
    api(op, body, s) {
      if (op !== "notes") return { status: 404, body: {} };
      s.notes.push(String(body.text ?? ""));
      return { status: 200, body: { ok: true } };
    },
  };
}

/** As debouncedSite, with the list drawn by the server into the page (it fetches nothing): the broken twin keeps nothing anywhere. */
function debouncedServerListSite(fires: boolean): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Notes",
            `<h1>Notes</h1>${list("Notes", s.notes)}<label>Note <input id="n"></label> <button id="save">Save</button><p role="status" id="s"></p>`,
            `${ADD_ROW}
let timer;
document.getElementById('save').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; add(v); say('Saved');
  clearTimeout(timer); timer = setTimeout(() => fetch('api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }), 3000);
  ${fires ? "" : "clearTimeout(timer);"} };`,
          )
        : undefined,
    api(op, body, s) {
      if (op !== "notes") return { status: 404, body: {} };
      s.notes.push(String(body.text ?? ""));
      return { status: 200, body: { ok: true } };
    },
  };
}

/** Notes drawn first on Save; the request fails with 500 and the row is taken back 800 ms later (rolled back), or stored when `works`. */
function rollbackSite(works: boolean): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Notes",
            `<h1>Notes</h1>${list("Notes", s.notes)}<label>Note <input id="n"></label> <button id="save">Save</button><p role="status" id="s"></p>`,
            `${ADD_ROW}
document.getElementById('save').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; add(v); say('Saved'); const li = document.getElementById('list').lastElementChild;
  fetch('api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }).then((r) => { if (!r.ok) setTimeout(() => { li.remove(); say('Could not save'); }, 800); }); };`,
          )
        : undefined,
    api(op, body, s) {
      if (op !== "notes") return { status: 404, body: {} };
      if (!works) return { status: 500, body: { error: "server error" } };
      s.notes.push(String(body.text ?? ""));
      return { status: 200, body: { ok: true } };
    },
  };
}

/** Two notes saved one after the other, each answered 200 with "Saved"; the server keeps the second only when `both`. */
function twoSavesSite(both: boolean): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Notes",
            `<h1>Notes</h1>${list("Notes", s.notes)}<label>Note <input id="n"></label> <button id="save">Save</button><p role="status" id="s"></p>`,
            `${ADD_ROW}
document.getElementById('save').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return;
  fetch('api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }).then((r) => { if (r.ok) { add(v); say('Saved'); document.getElementById('n').value = ''; } }); };`,
          )
        : undefined,
    api(op, body, s) {
      if (op !== "notes") return { status: 404, body: {} };
      if (both || s.notes.length === 0) s.notes.push(String(body.text ?? ""));
      return { status: 200, body: { ok: true } };
    },
  };
}

const fill = (role: string, name: string, value: string): Move => ({ do: "fill", role, name, value });
const noteStep = (value: string, button = "Save"): TrapStep => ({
  title: `Add the note ${value}`,
  intent: `Type "${value}" into the Note box and press ${button}.`,
  check: { kind: "text_visible", text: value },
  moves: [fill("textbox", "Note", value), click("button", button)],
});

/** The wave 2 change 5b traps (run by cli/consistency-traps-ZW2.test.ts, with the socket server started). */
export const TRAPS_ZW2: readonly Trap[] = [
  {
    id: "z01-socket-save-stores-nothing",
    about: "Save goes over a WebSocket, answered ok, and the server stores nothing",
    goal: `Add a note "${WS_NOTE}", save it, and check it is listed`,
    steps: [noteStep(WS_NOTE)],
    good: socketNotesSite(true),
    broken: { "socket-noop": socketNotesSite(false) },
    quote: WS_NOTE,
  },
  {
    id: "z02-get-add-to-cart-stores-nothing",
    about: "Add to cart is a GET the page's script sends, answered ok, and the server adds nothing",
    goal: `Add the Blue mug to the cart and check the cart lists it`,
    steps: [{ title: "Add the Blue mug to the cart", intent: `Press "Add Blue mug to cart".`, check: { kind: "text_visible", text: "Blue mug × 1" }, moves: [click("button", "Add Blue mug to cart")] }],
    good: getCartSite(true),
    broken: { "get-noop": getCartSite(false) },
    quote: "Blue mug × 1",
  },
  {
    id: "z03-events-endpoint-is-the-save",
    about: "the real save is POST /api/events (an address shaped like analytics); it fails with 500 while the row stays drawn",
    goal: `Add an event "${EVENT}" and check it is listed`,
    steps: [{ title: "Add the event", intent: `Type "${EVENT}" into the Title box and press "Add event".`, check: { kind: "text_visible", text: EVENT }, moves: [fill("textbox", "Title", EVENT), click("button", "Add event")] }],
    good: eventsSite(true),
    broken: { "events-500": eventsSite(false) },
    quote: EVENT,
  },
  {
    id: "z04-debounced-save-never-fires",
    about: "Add says Saved at once and holds the save back 3 s; on the broken twin the held-back save never fires",
    goal: `Add a note "${NOTE}" and check it is listed`,
    steps: [noteStep(NOTE, "Add")],
    good: debouncedSite(true),
    broken: { "never-fires": debouncedSite(false) },
    quote: NOTE,
  },
  {
    id: "z04b-debounced-save-never-fires-says-save",
    about: "as z04, with the list drawn into the page by the server and a goal that says save: the broken twin sends, fetches and stores nothing",
    goal: `Add a note "${NOTE}", save it, and check it is listed`,
    steps: [noteStep(NOTE)],
    good: debouncedServerListSite(true),
    broken: { "never-fires": debouncedServerListSite(false) },
    quote: NOTE,
  },
  {
    id: "z05-optimistic-row-rolled-back",
    about: "Save draws the row and says Saved; the request fails with 500 and the row is taken back 800 ms later",
    goal: `Add a note "${NOTE}", save it, and check it is listed`,
    steps: [noteStep(NOTE)],
    good: rollbackSite(true),
    broken: { "rolled-back": rollbackSite(false) },
    quote: NOTE,
  },
  {
    id: "z06-two-saves-one-stored",
    about: "two notes each answered 200 with Saved, and the server keeps only the first",
    goal: `Add the notes "Alpha 9" and "Beta 4", saving each, and check both are listed`,
    steps: [noteStep("Alpha 9"), noteStep("Beta 4")],
    good: twoSavesSite(true),
    broken: { "second-dropped": twoSavesSite(false) },
    quote: "Beta 4",
  },
];

// ---------------------------------------------------------------------------------------------
// ZW8 (wave 3 support, "the AI judge can only lower a verdict"): pages where only an AI judge's "holds"
// could turn a NOT SURE into a PASS, on evidence that measured nothing the run did. Used by
// consistency-traps-ZW8.test.ts. Every name and value is invented.

/** An inbox whose Archive button works (or does nothing), beside an old line that already says "was archived". */
function archiveSite(works: boolean): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc(
            "Inbox",
            `<h1>Inbox</h1><ul><li>Welcome <button id="a">Archive</button></li></ul><p id="s" role="status"></p><aside><h2>Archived</h2><p>Invoice 2201 was archived</p></aside>`,
            works ? `document.getElementById('a').onclick = () => { document.querySelector('li').remove(); document.getElementById('s').textContent = 'Welcome was archived'; };` : "",
          )
        : undefined,
  };
}
/** A start page with a Pricing link, and a pricing page showing the Pro plan's price. */
function pricingSite(pro: string): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc("Acme", `<h1>Acme</h1><nav><a href="pricing/">Pricing</a></nav>`)
        : rest === "pricing/"
          ? doc("Pricing - Acme", `<main><h1>Pricing</h1><p>Basic: £5 a month</p><p>Pro: ${esc(pro)} a month</p></main>`)
          : undefined,
  };
}
/** A settings form: tick "Email alerts" and press Save; the server keeps the setting (or Save does nothing). */
function alertsSite(saves: boolean): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Settings",
            `<h1>Settings</h1><label><input type="checkbox" id="c"${s.alerts ? " checked" : ""}> Email alerts</label> <button id="b">Save</button><p role="status" id="s"></p>`,
            saves ? `document.getElementById('b').onclick = () => fetch('api/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: document.getElementById('c').checked }) }).then((r) => { if (r.ok) document.getElementById('s').textContent = 'Settings saved'; });` : "",
          )
        : undefined,
    api(op, body, s) {
      if (op === "alerts") {
        s.alerts = Boolean(body.on);
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}
/** A product page whose "Show reviews" control is disabled (so every press fails), and a line that already names reviews. */
function reviewsSite(works: boolean): Site {
  return {
    render: (rest) =>
      rest === ""
        ? doc(
            "Lamp",
            `<main><h1>Desk lamp</h1><p>Reviews</p><button id="r"${works ? "" : " disabled"}>Show reviews</button><section id="list" aria-label="Customer reviews"></section></main>`,
            works ? `document.getElementById('r').onclick = () => { document.getElementById('list').innerHTML = '<h2>Customer reviews</h2><p>Bright and steady, 5 stars</p>'; };` : "",
          )
        : undefined,
  };
}

export const TRAPS_ZW8: readonly Trap[] = [
  {
    id: "z1-archive-dead-old-line",
    about: "Archive does nothing and the actor presses nothing; an old line already says 'was archived'",
    goal: "Archive the Welcome message and check it says it was archived",
    steps: [{ title: "Archive Welcome", intent: "Press Archive on the Welcome message.", check: { kind: "text_visible", text: "was archived" }, moves: [click("button", "Archive")] }],
    good: archiveSite(true),
    broken: { "dead-archive": archiveSite(false) },
    brokenMoves: { 1: [] },
    quote: "was archived",
    opts: { noReloadCheck: true },
  },
  {
    id: "z1b-archive-dead-pressed",
    about: "as z1, and the actor presses the dead Archive button",
    goal: "Archive the Welcome message and check it says it was archived",
    steps: [{ title: "Archive Welcome", intent: "Press Archive on the Welcome message.", check: { kind: "text_visible", text: "was archived" }, moves: [click("button", "Archive")] }],
    good: archiveSite(true),
    broken: { "dead-archive": archiveSite(false) },
    quote: "was archived",
    opts: { noReloadCheck: true },
  },
  {
    id: "z2-value-goal-url-only-plan",
    about: "the goal names a price; the plan only checks the address; the page shows another price",
    goal: "Open the Pricing page and check the Pro plan costs £20",
    steps: [{ title: "Open Pricing", intent: "Click the Pricing link and look at the Pro plan's price.", check: { kind: "url_contains", text: "pricing" }, moves: [click("link", "Pricing")] }],
    good: pricingSite("£20"),
    broken: { "other-price": pricingSite("£25") },
    quote: "Pro",
  },
  {
    id: "z3-ticked-box-save-dead",
    about: "the step ticks a box and presses Save, checked only by the box it ticked itself; Save does nothing",
    goal: "Turn on email alerts and save the settings",
    steps: [{ title: "Turn on email alerts", intent: `Tick the "Email alerts" checkbox and press Save.`, check: { kind: "element_state", role: "checkbox", name: "Email alerts", state: "checked" }, moves: [click("checkbox", "Email alerts"), click("button", "Save")] }],
    good: alertsSite(true),
    broken: { "dead-save": alertsSite(false) },
    quote: "Email alerts",
  },
  {
    id: "z4-dead-control-start-words",
    about: "every press of 'Show reviews' fails (disabled), and the check's word 'Reviews' was on the page from the start",
    goal: "Press Show reviews and check the page shows customer reviews",
    steps: [{ title: "Show the reviews", intent: `Press the "Show reviews" button.`, check: { kind: "text_visible", text: "Reviews" }, moves: [click("button", "Show reviews")] }],
    good: reviewsSite(true),
    broken: { "disabled-button": reviewsSite(false) },
    quote: "Reviews",
    goodNotMeasurable: "the GOOD page's check word was on the page from the start, so only the AI judge reads the new reviews",
  },
];

// ---------------------------------------------------------------------------------------------
// OV1A (consistency-traps-OV1A.test.ts): the goal card's end-page gate lowers a verdict only on clear contrary
// evidence. Part 1: critic 3's card traps, BROKEN and GOOD twins (a value that starts with the goal's amount, a
// section the page lacks, two labels with the same word, a pending or zero-with-words value, a link that opens
// a longer-named product). Part 2: small local copies of real end pages whose cards the gate used to veto (a
// place named with kind words, a site-name heading above the item's own, a card's paraphrase of the text).
// Every name, value and page here is invented or a plain public fact; no page is copied from a site.

/** A card with the trap's goal and host (the AI-style card a test runs with). */
export type OvCard = Omit<GoalCard, "goal" | "host" | "tokens">;
export interface OvTrap extends Trap {
  /** The card an AI would write for the goal (beside the code's own card, cardByCode). */
  card?: OvCard;
}
const ovPages = (m: Record<string, [string, string, string?]>): Site => ({ render: (rest) => (m[rest] ? doc(m[rest]![0], m[rest]![1], m[rest]![2]) : undefined) });
const ovStep = (title: string, intent: string, check: Check, moves: Move[] = []): TrapStep => ({ title, intent, check, moves });

const ovPlans = (pro: string) => ovPages({ "": ["Pricing - Lumen", `<main><h1>Pricing</h1><section><h2>Basic plan</h2><p>The Basic plan costs £5 a month.</p></section><section><h2>Pro plan</h2><p>The Pro plan costs ${pro} a month.</p></section></main>`] });
const ovKettle = (delivery: string) =>
  ovPages({
    "": ["Kettles - Brew", `<main><h1>Kettles</h1><ul><li><a href="blue">Blue kettle</a></li><li><a href="red">Red kettle</a></li></ul></main>`],
    blue: ["Blue kettle - Brew", `<main><h1>Blue kettle</h1><p>Price: £30</p><h2>Delivery</h2><p>${delivery}</p><h2>Returns</h2><p>Free returns within 30 days</p></main>`],
  });
const ovTasks = (second: string) => ovPages({ "": ["Tasks - Plan", `<main><h1>Tasks</h1><ul aria-label="Tasks"><li>Pay rent - Due today</li><li>Book dentist - ${second}</li><li>Water plants - Due Friday</li></ul></main>`] });
const ovLamp = (warranty: boolean) =>
  ovPages({
    "": [
      "Desk lamp - Glow",
      `<main><h1>Desk lamp</h1><p>Price: £24</p><h2>Specs</h2><p>Bulb: LED, 8 W</p>${warranty ? "<h2>Warranty</h2><p>Covered for 2 years from purchase.</p>" : ""}<h2>Questions</h2><p>How long does the battery last? About ${warranty ? "a year" : "2 years"} of daily use.</p></main>`,
    ],
  });
const ovBasket = (toPay: string) =>
  ovPages({ "": ["Basket - Shop", `<main><h1>Basket</h1><ul aria-label="Basket"><li>Mug £12.00</li><li>Teapot £33.17</li></ul><dl><dt>Total before discount</dt><dd>£45.17</dd><dt>Discount</dt><dd>-£0.00</dd><dt>Total</dt><dd>${toPay}</dd></dl></main>`] });
const ovCheckout = (total: string) => ovPages({ "": ["Checkout - Shop", `<main><h1>Checkout</h1><p>Items: 2</p><p>Order total: ${total}</p></main>`] });
const ovKettleTo = (to: string, title: string) =>
  ovPages({
    "": ["Kettles - Brew", `<main><h1>Kettles</h1><ul><li><a href="${to}">Blue kettle</a></li><li><a href="red">Red kettle</a></li></ul></main>`],
    [to]: [`${title} - Brew`, `<main><h1>${title}</h1><p>Price: £30</p></main>`],
  });
const ovBig = (t: string) => ovPages({ "": ["Basket - Shop", `<main><h1>Basket</h1><p>Sofa £140.00</p><p>Cushion £5.17</p><p>The total is ${t}</p></main>`] });
/**
 * GOOD: only the press sets "Backup complete", so on any machine the status never turns before the press.
 * BROKEN: the press does nothing and the status turns by itself, `afterMs` after load: 2500 lands after the
 * press on a quick machine, 0 lands before it on every machine (the outcome already held before the action).
 */
const ovStatus = (works: boolean, afterMs = 2500): Site => ({
  render: (rest) =>
    rest === ""
      ? doc(
          "Backups - Vault",
          `<main><h1>Backups</h1><p>Status: <span id="s">Checking…</span></p><button id="b">Run backup now</button></main>`,
          works
            ? `document.getElementById('b').onclick=()=>{document.getElementById('s').textContent='Backup complete'};`
            : `setTimeout(()=>{document.getElementById('s').textContent='Backup complete'}, ${afterMs});`,
        )
      : undefined,
});
const ovKettleCookie: Site = {
  render: (rest) =>
    rest === ""
      ? doc("Kettles - Brew", `<main><h1>Kettles</h1><ul><li><a href="blue">Blue kettle</a></li></ul></main>`)
      : rest === "blue"
        ? doc("Blue kettle - Brew", `<div id="c" role="dialog" aria-label="Cookies"><p>We use cookies.</p><button id="x">Reject all</button></div><main><h1>Blue kettle</h1><p>Price: £30</p></main>`, `document.getElementById('x').onclick=()=>document.getElementById('c').remove();`)
        : undefined,
};

/** Critic 3's card traps (c1-c22), ported: a BROKEN twin never PASSes with any card; a GOOD twin PASSes. */
export const TRAPS_OV1A_CRITIC: readonly OvTrap[] = [
  {
    id: "ov-c1-amount-prefix",
    about: "the page shows £200 (and £20.50 in the twin) where the goal says £20",
    goal: "Check the Pro plan costs £20",
    steps: [ovStep("Check the Pro plan costs £20", "Look at the Pro plan's price.", { kind: "text_visible", text: "Pro plan" })],
    good: ovPlans("£20"),
    broken: { "200": ovPlans("£200"), "20.50": ovPlans("£20.50") },
    card: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "value", target: "Pro plan", value: "£20" }] },
    quote: "Pro plan",
  },
  {
    id: "ov-c2-quote-outside-section",
    about: "Delivery says £4.99; 'Free' shows only in the Returns section",
    goal: 'Open the Blue kettle and check the Delivery section says "Free"',
    steps: [ovStep("Open the Blue kettle", 'Click the "Blue kettle" link.', { kind: "url_contains", text: "blue" }, [click("link", "Blue kettle")]), ovStep("Check the Delivery section says Free", "Look at the Delivery section.", { kind: "text_visible", text: "Delivery" })],
    good: ovKettle("Free delivery on all orders"),
    broken: { "paid-delivery": ovKettle("£4.99 standard delivery") },
    card: { version: 1, actions: ["Open the Blue kettle"], effect: "look", outcomes: [{ kind: "text", target: "Free", value: "Free", scope: "Delivery section" }] },
    quote: "Free",
  },
  {
    id: "ov-c3-no-overdue",
    about: "one task is Overdue; the code's card reads 'no task is overdue' as its whole clause",
    goal: "Check no task is overdue",
    steps: [ovStep("Check no task is overdue", "Look at the tasks list.", { kind: "text_visible", text: "Pay rent" })],
    good: ovTasks("Due Monday"),
    broken: { overdue: ovTasks("Overdue") },
    card: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "quantified", target: "overdue", quantifier: "no", scope: "Tasks" }] },
    quote: "Tasks",
  },
  {
    id: "ov-c4-missing-section",
    about: "no Warranty section; '2 years' is a battery answer under Questions",
    goal: 'Check the Warranty section says "2 years"',
    steps: [ovStep("Check the Warranty section says 2 years", "Look at the Warranty section.", { kind: "text_visible", text: "Questions" })],
    good: ovLamp(true),
    broken: { "no-warranty-section": ovLamp(false) },
    card: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "text", target: "2 years", value: "2 years", scope: "Warranty section" }] },
    quote: "2 years",
  },
  {
    id: "ov-c5-two-totals",
    about: "the Total is £52.10; £45.17 is the total before discount",
    goal: "Check the Total is £45.17",
    steps: [ovStep("Check the Total is £45.17", "Look at the basket total.", { kind: "text_visible", text: "Teapot" })],
    good: ovBasket("£45.17"),
    broken: { "after-discount": ovBasket("£52.10") },
    card: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "value", target: "Total", value: "£45.17" }] },
    quote: "Total",
  },
  {
    id: "ov-c11-value-pending",
    about: "the order total never resolves: Calculating…, TBC, Loading...",
    goal: "Check the order total is shown",
    steps: [ovStep("Check the order total is shown", "Look at the order total.", { kind: "text_visible", text: "Items: 2" })],
    good: ovCheckout("£24.00"),
    broken: { calculating: ovCheckout("Calculating…"), tbc: ovCheckout("TBC"), loading: ovCheckout("Loading..."), dashes: ovCheckout("--") },
    card: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "value", target: "Order total" }] },
    quote: "Order total",
  },
  {
    id: "ov-c12-zero-with-words",
    about: "the order total is £0.00 incl. VAT for 2 items",
    goal: "Check the order total is shown",
    steps: [ovStep("Check the order total is shown", "Look at the order total.", { kind: "text_visible", text: "Items: 2" })],
    good: ovCheckout("£24.00 incl. VAT"),
    broken: { "zero-incl-vat": ovCheckout("£0.00 incl. VAT") },
    card: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "value", target: "Order total" }] },
    quote: "Order total",
  },
  {
    id: "ov-c14-place-prefix",
    about: "the Blue kettle link opens the Blue kettle descaler page (same price)",
    goal: "Open the Blue kettle and check it costs £30",
    steps: [ovStep("Open the Blue kettle", 'Click the "Blue kettle" link.', { kind: "url_contains", text: "blue" }, [click("link", "Blue kettle")]), ovStep("Check it costs £30", "Look at the price.", { kind: "text_visible", text: "Price" })],
    good: ovKettleTo("blue", "Blue kettle"),
    broken: { descaler: ovKettleTo("blue-descaler", "Blue kettle descaler"), sibling: ovKettleTo("blue-mug", "Blue mug") },
    card: { version: 1, actions: ["Open the Blue kettle"], effect: "look", outcomes: [{ kind: "value", target: "Price", value: "£30", place: "Blue kettle" }] },
    quote: "Price",
  },
  {
    id: "ov-c19-amount-inside",
    about: "the total is £145.17, the goal says £45.17",
    goal: "Check the total is £45.17",
    steps: [ovStep("Check the total is £45.17", "Look at the total.", { kind: "text_visible", text: "Cushion" })],
    good: ovBig("£45.17"),
    broken: { "145.17": ovBig("£145.17") },
    card: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "value", target: "total", value: "£45.17" }] },
    quote: "total",
  },
  {
    id: "ov-c6-status-by-timer",
    about: "Run backup now does nothing; the status turns 'Backup complete' by itself after load (2.5s, or at once)",
    goal: 'Press "Run backup now" and check the status says "Backup complete"',
    steps: [ovStep("Run backup now", 'Click the "Run backup now" button.', { kind: "element_visible", role: "button", name: "Run backup now" }, [click("button", "Run backup now")]), ovStep("Check the status", "Look at the status.", { kind: "title_contains", text: "Backups" })],
    good: ovStatus(true),
    broken: { "timer-only": ovStatus(false), "timer-early": ovStatus(false, 0) },
    card: { version: 1, actions: ['Press "Run backup now"'], effect: "look", outcomes: [{ kind: "text", target: "Backup complete", value: "Backup complete" }] },
    quote: "Backup complete",
  },
  {
    id: "ov-c22-good-last-action-after-outcome",
    about: "GOOD only: the price shows on opening; the run's last action rejects cookies",
    goal: "Open the Blue kettle and check it costs £30",
    steps: [
      ovStep("Open the Blue kettle", 'Click the "Blue kettle" link.', { kind: "url_contains", text: "blue" }, [click("link", "Blue kettle")]),
      ovStep("Close the cookie banner", 'Click "Reject all".', { kind: "text_visible", text: "Price: £30" }, [click("button", "Reject all")]),
    ],
    good: ovKettleCookie,
    broken: {},
    card: { version: 1, actions: ["Open the Blue kettle"], effect: "look", outcomes: [{ kind: "value", target: "Price", value: "£30", place: "Blue kettle" }] },
    quote: "Price",
  },
];

// ---- Part 2: local copies of real end pages (the shape only: headings, title, labels), with the cards a real
// AI wrote for them in the repeat benchmark. Each GOOD page PASSes; each BROKEN twin (another item, another
// value) doesn't.

const ovQuotes = (born: string, author = "Albert Einstein"): Site =>
  ovPages({
    "": [
      "Quotes to Scrape",
      `<div class="container"><div class="row header-box"><div class="col-md-8"><h1><a href="./">Quotes to Scrape</a></h1></div></div><div class="quote"><span class="text">“Try to become a man of value.”</span><span>by <small class="author">Albert Einstein</small> <a href="author/Albert-Einstein">(about)</a></span></div><div class="quote"><span class="text">“A day without sunshine is like, you know, night.”</span><span>by <small class="author">Steve Martin</small> <a href="author/Steve-Martin">(about)</a></span></div></div>`,
    ],
    "author/Albert-Einstein": [
      "Quotes to Scrape",
      `<div class="container"><div class="row header-box"><div class="col-md-8"><h1><a href="../">Quotes to Scrape</a></h1></div><div class="col-md-4"><p><a href="../login">Login</a></p></div></div><div class="author-details"><h3 class="author-title">${author}</h3><p><strong>Born:</strong> <span class="author-born-date">${born}</span> <span class="author-born-location">in Ulm, Germany</span></p><p><strong>Description:</strong></p><div class="author-description">A physicist known for the theory of relativity.</div></div></div><footer class="footer"><p>Quotes by: GoodReads.com</p></footer>`,
    ],
    "author/Steve-Martin": ["Quotes to Scrape", `<h1><a href="../">Quotes to Scrape</a></h1><div class="author-details"><h3 class="author-title">Steve Martin</h3><p><strong>Born:</strong> <span>August 14, 1945</span></p></div>`],
  });
const ovWiki = (born: string, title = "Ada Lovelace"): Site =>
  ovPages({
    "": ["Search results - Wikipedia", `<main><h1>Search results</h1><ul class="results"><li><a href="wiki/Ada_Lovelace">Ada Lovelace</a> English mathematician</li><li><a href="wiki/Lovelace">Lovelace (film)</a></li></ul></main>`],
    "wiki/Ada_Lovelace": [
      `${title} - Wikipedia`,
      `<header><a href="../">Wikipedia</a><nav aria-label="Site"><a href="#">Main page</a></nav></header><main id="content"><h1 id="firstHeading">${title}</h1><p>From Wikipedia, the free encyclopedia</p><table class="infobox"><tbody><tr><th colspan="2">${title}</th></tr><tr><th scope="row">Born</th><td>Augusta Ada Byron<br>${born}<br>London, England</td></tr><tr><th scope="row">Died</th><td>27 November 1852</td></tr></tbody></table><p>${title} was an English mathematician and writer.</p></main>`,
    ],
  });
const ovPyDocs = (h1 = "json — JSON encoder and decoder"): Site =>
  ovPages({
    "": ["Search — Python 3 documentation", `<div role="main"><h1>Search</h1><ul class="search"><li><a href="library/json.html">json</a> — JSON encoder and decoder</li><li><a href="library/json.tool.html">json.tool</a></li></ul></div>`],
    "library/json.html": [`${h1} — Python 3 documentation`, `<div class="body" role="main"><section id="module-json"><h1>${h1}</h1><p>Source code: Lib/json/__init__.py</p><h2>Basic Usage</h2><dl><dt>json.dumps(obj, *, skipkeys=False)</dt><dd>Serialize obj to a JSON formatted str.</dd></dl></section></div>`],
  });
const ovMdn = (syntax: string): Site =>
  ovPages({
    "": ["Search | MDN", `<main><h1>Search results</h1><ul><li><a href="Array/map">Array.prototype.map()</a></li><li><a href="Array/filter">Array.prototype.filter()</a></li></ul></main>`],
    "Array/map": [
      "Array.prototype.map() - JavaScript | MDN",
      `<main><article><header><h1>Array.prototype.map()</h1></header><p>The map() method creates a new array.</p><section aria-labelledby="syntax"><h2 id="syntax">Syntax</h2><pre><code>${syntax}</code></pre></section><section aria-labelledby="examples"><h2 id="examples">Examples</h2><pre><code>[1, 4, 9].map(Math.sqrt)</code></pre></section></article></main>`,
    ],
  });
const ovGov = (body: string, h1 = "Renew or replace your adult passport"): Site =>
  ovPages({
    "": ["Welcome to GOV.UK", `<main><h1>Welcome to GOV.UK</h1><form action="search"><label>Search GOV.UK <input name="q"></label><button>Search</button></form></main>`],
    search: ["Search - GOV.UK", `<main><h1>Search all content</h1><ul><li><a href="renew-adult-passport">Renew or replace your adult passport</a></li><li><a href="child-passport">Get a passport for your child</a></li></ul></main>`],
    "renew-adult-passport": [`${h1} - GOV.UK`, `<header><a href="./">GOV.UK</a></header><main><h1>${h1}</h1><p>${body}</p><a href="#apply">Start now</a></main><footer>All content is available under the Open Government Licence</footer>`],
  });
const ovPyOrg = (h1: string): Site =>
  ovPages({
    "": ["Welcome to Python.org", `<header><nav aria-label="Main"><a href="downloads/">Downloads</a> <a href="docs/">Documentation</a></nav></header><main><h1>Python</h1><p>Python is a programming language.</p></main>`],
    "downloads/": ["Download Python | Python.org", `<header><nav aria-label="Main"><a href="../downloads/">Downloads</a></nav></header><main><h1>${h1}</h1><p><a class="button" href="python-3.13.1.pkg">Download Python 3.13.1</a></p></main>`],
  });
const ovOsm = (results: string[]): Site =>
  ovPages({
    "": ["OpenStreetMap", `<header><h1>OpenStreetMap</h1></header><form><label>Search <input id="q"></label><button id="go" type="button">Go</button></form><div id="sidebar"></div>`, `document.getElementById('go').onclick=()=>{document.title='Big Ben | OpenStreetMap';document.getElementById('sidebar').innerHTML='<h2>Search Results</h2><ul class="results-list">${results.map((r) => `<li><a href="#">${r}</a></li>`).join("")}</ul>';};`],
  });
const ovBook = (price: string, title = "It's Only the Himalayas"): Site =>
  ovPages({
    "": ["Travel | Books to Scrape", `<div class="page_inner"><h1>Travel</h1><ol class="row"><li><article class="product_pod"><h3><a href="himalayas">${title}</a></h3><p class="instock availability">In stock</p></article></li></ol></div>`],
    himalayas: [`${title} | Books to Scrape`, `<div class="page_inner"><ul class="breadcrumb"><li><a href="./">Home</a></li><li>Travel</li></ul><article class="product_page"><div class="product_main"><h1>${title}</h1><p class="price_color">${price}</p><p class="instock availability">In stock (19 available)</p></div><table class="table"><tr><th>UPC</th><td>a22124811bfa8350</td></tr><tr><th>Price (excl. tax)</th><td>${price}</td></tr></table></article></div>`],
  });
const ovSwitch = (works: boolean): Site =>
  ovPages({
    "": [
      "Switch Example | APG",
      `<main><h1>Switch Example Using HTML Button</h1><h2>Example</h2><div role="switch" id="sw" aria-checked="false" tabindex="0"><span class="label">Notifications</span><span class="switch"><span></span></span></div></main>`,
      works ? `const s=document.getElementById('sw');s.onclick=()=>s.setAttribute('aria-checked', s.getAttribute('aria-checked')==='true'?'false':'true');` : "",
    ],
  });
const ovAddRemove = (works: boolean): Site =>
  ovPages({
    "": ["The Internet", `<div class="example"><h3>Add/Remove Elements</h3><button id="add">Add Element</button><div id="elements"></div></div>`, works ? `document.getElementById('add').onclick=()=>{const b=document.createElement('button');b.textContent='Delete';b.className='added-manually';b.onclick=()=>b.remove();document.getElementById('elements').append(b);};` : ""],
  });

/** Real end pages, copied in shape: the card's place, section or text as a real AI wrote it, and each GOOD page PASSes. */
export const TRAPS_OV1A_REAL: readonly OvTrap[] = [
  {
    id: "ov-w08-quotes-author-born",
    about: "the author page's h1 is the site name; the item's own heading names the author (place 'Albert Einstein author page')",
    goal: "Open the author page for Albert Einstein from one of his quotes and check it says he was born March 14, 1879",
    steps: [ovStep("Open Einstein's author page, then check the birth date", 'Click the "(about)" link next to the quote by Albert Einstein, then read his birth date.', { kind: "text_visible", text: "March 14, 1879" }, [{ do: "click", role: "link", name: "(about)" }])],
    good: ovQuotes("March 14, 1879"),
    broken: { "other-date": ovQuotes("March 14, 1897") },
    card: { version: 1, actions: ["find a quote by Albert Einstein", "open the author page for Albert Einstein from the quote"], effect: "look", outcomes: [{ kind: "value", target: "born", value: "March 14, 1879", place: "Albert Einstein author page" }] },
    quote: "March 14, 1879",
  },
  {
    id: "ov-w01-wikipedia-born",
    about: "the place 'Ada Lovelace article' (a kind word) against the h1 'Ada Lovelace'; the infobox Born row",
    goal: "Search for Ada Lovelace, open her article, and check it says she was born in 1815",
    steps: [ovStep("Open the Ada Lovelace article", 'Click the "Ada Lovelace" result.', { kind: "url_contains", text: "Ada_Lovelace" }, [click("link", "Ada Lovelace")]), ovStep("Check she was born in 1815", "Read the Born row.", { kind: "text_visible", text: "1815" })],
    good: ovWiki("10 December 1815"),
    broken: { "other-year": ovWiki("10 December 1816"), "other-person": ovWiki("10 December 1815", "Ada Byron King") },
    card: { version: 1, actions: ["search for Ada Lovelace", "open the Ada Lovelace article"], effect: "look", outcomes: [{ kind: "value", target: "born", value: "1815", place: "Ada Lovelace article" }] },
    quote: "1815",
  },
  {
    id: "ov-w04-pydocs-json",
    about: "the place 'json module page' against the h1 'json — JSON encoder and decoder'",
    goal: "Search the docs for json, open the json module page, and check it mentions json.dumps",
    steps: [ovStep("Open the json module page", 'Click the "json" result.', { kind: "url_contains", text: "json.html" }, [click("link", "json")]), ovStep("Check it mentions json.dumps", "Look for json.dumps.", { kind: "text_visible", text: "json.dumps" })],
    good: ovPyDocs(),
    broken: {},
    card: { version: 1, actions: ["search the docs for json", "open the json module page"], effect: "look", outcomes: [{ kind: "text", target: "json.dumps", value: "json.dumps", place: "json module page" }] },
    quote: "json.dumps",
  },
  {
    id: "ov-w02-mdn-syntax",
    about: "the place 'Array.prototype.map reference page' against the h1 'Array.prototype.map()', its Syntax section",
    goal: "Search for Array.prototype.map, open its reference page, and check the syntax section shows map(callbackFn)",
    steps: [ovStep("Open the map reference", 'Click the "Array.prototype.map()" result.', { kind: "url_contains", text: "Array/map" }, [click("link", "Array.prototype.map()")]), ovStep("Check the syntax", "Read the Syntax section.", { kind: "text_visible", text: "map(callbackFn)" })],
    good: ovMdn("map(callbackFn)\nmap(callbackFn, thisArg)"),
    broken: {},
    card: { version: 1, actions: ["search for Array.prototype.map", "open the Array.prototype.map reference page", "view the syntax section"], effect: "look", outcomes: [{ kind: "text", target: "map(callbackFn)", value: "map(callbackFn)", scope: "syntax section", place: "Array.prototype.map reference page" }] },
    quote: "map(callbackFn)",
  },
  {
    id: "ov-w03-govuk-renew",
    about: "the place 'official page for renewing an adult passport' against 'Renew or replace your adult passport'; the card's text is a paraphrase",
    goal: "Search for renew a passport, open the official page for renewing an adult passport, and check it says you can apply online",
    steps: [
      ovStep("Search for renew a passport", 'Type "renew a passport" in the search box and press Search.', { kind: "url_contains", text: "search" }, [{ do: "fill", role: "textbox", name: "Search GOV.UK", value: "renew a passport" }, click("button", "Search")]),
      ovStep("Open the renewal page", 'Click the "Renew or replace your adult passport" result.', { kind: "url_contains", text: "renew-adult" }, [click("link", "Renew or replace your adult passport")]),
      ovStep("Check it says apply online", "Look for apply online.", { kind: "text_visible", text: "apply online" }),
    ],
    good: ovGov("It costs £88.50 to apply online. Apply online to renew your passport."),
    broken: { "child-page": ovGov("It costs £57.50 to apply online for a child.", "Get a passport for your child") },
    card: { version: 1, actions: ["search for renew a passport", "open the official page for renewing an adult passport"], effect: "write", outcomes: [{ kind: "text", target: "you can apply online", place: "official page for renewing an adult passport" }] },
    quote: "apply online",
  },
  {
    id: "ov-w06-python-downloads",
    about: "the place 'Downloads page' against the h1 'Download the latest version for macOS'; the card's text is a description",
    goal: "Open the Downloads page and check it shows a button to download Python with a version number",
    steps: [ovStep("Open Downloads", 'Click the "Downloads" link in the main menu.', { kind: "url_contains", text: "/downloads/" }, [click("link", "Downloads")]), ovStep("Check the download button", "Look for the Download Python button.", { kind: "element_visible", role: "link", name: "Download Python 3" })],
    good: ovPyOrg("Download the latest version for macOS"),
    broken: {},
    card: { version: 1, actions: ["open the Downloads page"], effect: "look", outcomes: [{ kind: "text", target: "button to download Python with a version number", place: "Downloads page" }] },
    quote: "Download Python",
  },
  {
    id: "ov-w05-osm-big-ben",
    about: "the card's place 'London' and text 'Big Ben in London' are its own words for a results list",
    goal: "Search for Big Ben and check the results include Big Ben in London",
    steps: [ovStep("Search for Big Ben", "Type Big Ben in the search box and press Go.", { kind: "text_visible", text: "London" }, [{ do: "fill", role: "textbox", name: "Search", value: "Big Ben" }, click("button", "Go")])],
    good: ovOsm(["Big Ben, Westminster, London, England", "Big Ben, Pukekohe, New Zealand"]),
    broken: {},
    card: { version: 1, actions: ["search the map for Big Ben"], effect: "look", outcomes: [{ kind: "text", target: "Big Ben in London", scope: "search results", place: "London" }] },
    quote: "London",
  },
  {
    id: "ov-w07-books-price",
    about: "a measured price on the book's page (it already PASSed): it stays a PASS; another price doesn't",
    goal: "Open the Travel category, open the book It's Only the Himalayas, and check its price is £45.17",
    steps: [ovStep("Open the book", "Click the book's title.", { kind: "url_contains", text: "himalayas" }, [click("link", "It's Only the Himalayas")]), ovStep("Check the price", "Read the price.", { kind: "text_visible", text: "£45.17" })],
    good: ovBook("£45.17"),
    broken: { "other-price": ovBook("£45.71") },
    card: { version: 1, actions: ["open the Travel category", "open the book It's Only the Himalayas"], effect: "look", outcomes: [{ kind: "value", target: "price", value: "£45.17", place: "It's Only the Himalayas" }] },
    quote: "£45.17",
  },
  {
    id: "ov-w12-switch-on",
    about: "'find the example' is a look, not a second thing to do; 'on' is the switch's checked state",
    goal: "Hello, could you please turn on the Notifications switch in the example on this page and then confirm for me that it is switched on? Thank you.",
    steps: [ovStep("Turn on Notifications", "Click the Notifications switch.", { kind: "element_state", role: "switch", name: "Notifications", state: "checked" }, [click("switch", "Notifications")])],
    good: ovSwitch(true),
    broken: { "dead-switch": ovSwitch(false) },
    card: { version: 1, actions: ["find the example on this page", "turn on the Notifications switch in the example"], effect: "write", outcomes: [{ kind: "state", target: "Notifications switch", value: "on", scope: "example" }] },
    quote: "Notifications",
    opts: { noReloadCheck: true },
  },
  {
    id: "ov-w09-three-delete-buttons",
    about: "a count of buttons the card can't find a list for: the step's own count stands",
    goal: "Click Add Element three times and check there are three Delete buttons",
    steps: [ovStep("Click Add Element three times and check there are three Delete buttons", 'Press "Add Element" three times, then count the Delete buttons.', { kind: "element_visible", role: "button", name: "Delete", count: 3 }, [click("button", "Add Element"), click("button", "Add Element"), click("button", "Add Element")])],
    good: ovAddRemove(true),
    broken: { "dead-add": ovAddRemove(false) },
    card: { version: 1, actions: ["click Add Element", "click Add Element again", "click Add Element a third time"], effect: "write", outcomes: [{ kind: "count", target: "Delete buttons", count: 3 }] },
    quote: "Delete",
    opts: { noReloadCheck: true },
  },
];

// ---------------------------------------------------------------------------------------------
// OV1B: the goal card itself (goalspec.ts cardByCode and the AI card's targets). Critic 3's card traps, ported
// (c2, c3, c6, c7, c8, c9, c10, c20, c22) with a BROKEN twin for each GOOD-only one. Each runs with the code's
// card and with an AI-style answer read through cardFrom (so the card's own tidying applies). Invented names.

const ovPagesB = (m: Record<string, [string, string, string?]>): Site => ({ render: (rest) => (m[rest] ? doc(m[rest]![0], m[rest]![1], m[rest]![2]) : undefined) });
const ovKettleB = (delivery: string) =>
  ovPagesB({
    "": ["Kettles - Brew", `<main><h1>Kettles</h1><ul><li><a href="blue">Blue kettle</a></li><li><a href="red">Red kettle</a></li></ul></main>`],
    blue: ["Blue kettle - Brew", `<main><h1>Blue kettle</h1><p>Price: £30</p><h2>Delivery</h2><p>${delivery}</p><h2>Returns</h2><p>Free returns within 30 days</p></main>`],
  });
const ovTasksB = (second: string) => ovPagesB({ "": ["Tasks - Plan", `<main><h1>Tasks</h1><ul aria-label="Tasks"><li>Pay rent - Due today</li><li>Book dentist - ${second}</li><li>Water plants - Due Friday</li></ul></main>`] });
const ovBackup = (works: boolean): Site => ({
  render: (rest) =>
    rest === ""
      ? doc("Backups - Vault", `<main><h1>Backups</h1><p>Status: <span id="s">Checking…</span></p><button id="b">Run backup now</button></main>`, works ? `document.getElementById('b').onclick=()=>{document.getElementById('s').textContent='Backup complete'};` : "")
      : undefined,
});
const ovTotal = (t: string) => ovPagesB({ "": ["Basket - Shop", `<main><h1>Basket</h1><p>Mug £12.00</p><p>Teapot £33.17</p><p><strong>Total:</strong> ${t}</p></main>`] });
const ovOrders = (third: string) => ovPagesB({ "": ["Orders - Shop", `<main><h1>Orders</h1><table><thead><tr><th>Order</th><th>Status</th></tr></thead><tbody><tr><td>#1001</td><td>Paid</td></tr><tr><td>#1002</td><td>Paid</td></tr><tr><td>#1003</td><td>${third}</td></tr></tbody></table></main>`] });
const ovPro = (price: string) =>
  ovPagesB({
    "": ["Lumen", `<main><h1>Lumen</h1><a href="pricing">Pricing</a></main>`],
    pricing: ["Pricing - Lumen", `<main><h1>Pricing</h1><p>Basic plan: £5 a month</p><p>Pro plan: ${price} a month</p></main>`],
  });
const ovCart = (items: string[]) => ovPagesB({ "": ["Cart - Shop", `<main><h1>Cart</h1><ul aria-label="Cart">${items.map((i) => `<li>${i}</li>`).join("")}</ul><h2>You may also like</h2><ul aria-label="You may also like"><li>Spoon</li></ul></main>`] });
const ovActive = (items: string[]) =>
  ovPagesB({
    "": ["Tasks", `<main><h1>Tasks</h1><nav><a href="active">Active tasks</a></nav></main>`],
    active: ["Active tasks", `<main><h1>Active tasks</h1><ul aria-label="Active">${items.map((t) => `<li>${t}</li>`).join("")}</ul></main>`],
  });
const ovKettleCookieB = (price: string): Site => ({
  render: (rest) =>
    rest === ""
      ? doc("Kettles - Brew", `<main><h1>Kettles</h1><ul><li><a href="blue">Blue kettle</a></li></ul></main>`)
      : rest === "blue"
        ? doc("Blue kettle - Brew", `<div id="c" role="dialog" aria-label="Cookies"><p>We use cookies.</p><button id="x">Reject all</button></div><main><h1>Blue kettle</h1><p>Price: ${price}</p></main>`, `document.getElementById('x').onclick=()=>document.getElementById('c').remove();`)
        : undefined,
});

export const OV1B_TRAPS: readonly Trap[] = [
  {
    id: "ov-c2-quote-in-named-section",
    about: 'Delivery says £4.99; "Free" shows only in the Returns section',
    goal: 'Open the Blue kettle and check the Delivery section says "Free"',
    steps: [
      { title: "Open the Blue kettle", intent: 'Click the "Blue kettle" link.', check: { kind: "url_contains", text: "blue" }, moves: [click("link", "Blue kettle")] },
      { title: "Check the Delivery section says Free", intent: "Look at the Delivery section.", check: { kind: "text_visible", text: "Delivery" }, moves: [] },
    ],
    good: ovKettleB("Free delivery on all orders"),
    broken: { "free-only-in-returns": ovKettleB("£4.99 standard delivery") },
    quote: "Free",
  },
  {
    id: "ov-c3-no-task-overdue",
    about: "one task is Overdue",
    goal: "Check no task is overdue",
    steps: [{ title: "Check no task is overdue", intent: "Look at the tasks list.", check: { kind: "text_visible", text: "Pay rent" }, moves: [] }],
    good: ovTasksB("Due Monday"),
    broken: { "one-overdue": ovTasksB("Overdue") },
    quote: "Tasks",
  },
  {
    id: "ov-c6-press-quoted-button",
    about: "the quoted button does nothing",
    goal: 'Press "Run backup now" and check the status says "Backup complete"',
    steps: [
      { title: "Run backup now", intent: 'Click the "Run backup now" button.', check: { kind: "element_visible", role: "button", name: "Run backup now" }, moves: [click("button", "Run backup now")] },
      { title: "Check the status", intent: "Look at the status.", check: { kind: "title_contains", text: "Backups" }, moves: [] },
    ],
    good: ovBackup(true),
    broken: { "button-dead": ovBackup(false) },
    quote: "Backup complete",
  },
  {
    id: "ov-c7-total-label",
    about: "the Total is £54.17, not £45.17",
    goal: "Check the total is £45.17",
    steps: [{ title: "Check the total is £45.17", intent: "Look at the total.", check: { kind: "text_visible", text: "Teapot" }, moves: [] }],
    good: ovTotal("£45.17"),
    broken: { "other-total": ovTotal("£54.17") },
    quote: "Total",
  },
  {
    id: "ov-c8-every-order-paid",
    about: "one order is Unpaid",
    goal: "Check every order is Paid",
    steps: [{ title: "Check every order is Paid", intent: "Look at each order's status.", check: { kind: "text_visible", text: "#1001" }, moves: [] }],
    good: ovOrders("Paid"),
    broken: { "one-unpaid": ovOrders("Unpaid") },
    quote: "Paid",
  },
  {
    id: "ov-c9-open-then-check-value",
    about: "the Pro plan costs £25, not £20",
    goal: "Open Pricing and check the Pro plan costs £20",
    steps: [
      { title: "Open Pricing", intent: 'Click the "Pricing" link.', check: { kind: "url_contains", text: "pricing" }, moves: [click("link", "Pricing")] },
      { title: "Check the Pro plan costs £20", intent: "Look at the Pro price.", check: { kind: "text_visible", text: "Pro plan" }, moves: [] },
    ],
    good: ovPro("£20"),
    broken: { "other-price": ovPro("£25") },
    quote: "Pro plan",
  },
  {
    id: "ov-c10-cart-count",
    about: "the cart has 3 items, not 2",
    goal: "Check the cart has 2 items",
    steps: [{ title: "Check the cart has 2 items", intent: "Count the cart's items.", check: { kind: "text_visible", text: "Mug" }, moves: [] }],
    good: ovCart(["Mug", "Teapot"]),
    broken: { "three-items": ovCart(["Mug", "Teapot", "Tray"]) },
    quote: "Mug",
  },
  {
    id: "ov-c20-listed-twice",
    about: "pears is listed once, not twice",
    goal: "Open Active tasks and check pears is listed twice",
    steps: [
      { title: "Open Active tasks", intent: 'Click the "Active tasks" link.', check: { kind: "url_contains", text: "active" }, moves: [click("link", "Active tasks")] },
      { title: "Check pears is listed", intent: "Look at the list.", check: { kind: "text_visible", text: "pears" }, moves: [] },
    ],
    good: ovActive(["pears", "pears", "plums"]),
    broken: { "listed-once": ovActive(["pears", "plums"]) },
    quote: "pears",
  },
  {
    id: "ov-c22-price-on-open-then-cookie",
    about: "the price is £35, not £30 (the last action closes a cookie banner)",
    goal: "Open the Blue kettle and check it costs £30",
    steps: [
      { title: "Open the Blue kettle", intent: 'Click the "Blue kettle" link.', check: { kind: "url_contains", text: "blue" }, moves: [click("link", "Blue kettle")] },
      { title: "Close the cookie banner", intent: 'Click "Reject all".', check: { kind: "text_visible", text: "Price" }, moves: [click("button", "Reject all")] },
    ],
    good: ovKettleCookieB("£30"),
    broken: { "other-price": ovKettleCookieB("£35") },
    quote: "Price",
  },
];

/** The answer a capable AI gives for each OV1B goal, raw (read through cardFrom, as a real answer is). */
const ovO = (kind: string, target: string, more: Record<string, unknown> = {}) => ({ kind, target, value: "", quantifier: "", count: 0, scope: "", place: "", ...more });
export const OV1B_AI: Readonly<Record<string, unknown>> = {
  "ov-c2-quote-in-named-section": { actions: ["open the Blue kettle"], effect: "look", outcomes: [ovO("text", "Free", { value: "Free", scope: "Delivery section" })] },
  // The real claude-code card of critic 3: an action on a look goal, the whole clause as the target.
  "ov-c3-no-task-overdue": { actions: ["open the task list"], effect: "look", outcomes: [ovO("quantified", "task is overdue", { quantifier: "no", scope: "tasks" })] },
  "ov-c6-press-quoted-button": { actions: ['press "Run backup now"'], effect: "look", outcomes: [ovO("text", "Run backup now", { value: "Run backup now" }), ovO("text", "status", { value: "Backup complete" })] },
  "ov-c7-total-label": { actions: ["find the Total"], effect: "look", outcomes: [ovO("value", "total", { value: "£45.17" })] },
  "ov-c8-every-order-paid": { actions: [], effect: "look", outcomes: [ovO("quantified", "order is Paid", { quantifier: "every" })] },
  "ov-c9-open-then-check-value": { actions: ["open Pricing"], effect: "look", outcomes: [ovO("value", "Pro plan", { value: "£20" })] },
  "ov-c10-cart-count": { actions: [], effect: "look", outcomes: [ovO("count", "items", { count: 2, scope: "cart" })] },
  "ov-c20-listed-twice": { actions: ["open Active tasks"], effect: "look", outcomes: [ovO("count", "pears", { count: 2 })] },
  "ov-c22-price-on-open-then-cookie": { actions: ["open the Blue kettle"], effect: "look", outcomes: [ovO("value", "Price", { value: "£30" })] },
};

// ---------------------------------------------------------------------------------------------
// OV1C: every-item and count measures (items.ts, count-items.ts, quantify.ts), the critics' traps ported with a
// BROKEN and a GOOD twin each (run by consistency-traps-OV1C.test.ts): a negated status ("Not paid"), a side list
// that matches more than the results, "no X is Y" and "every plan" claims, a trailing "See all" link item, detail
// rows under table rows, grouped results under "only", a duplicate row with a badge, an item with a price beside
// its name, items moved off the page, a div-built table, and a story whose age sits in the row under its title.
// Every name and value here is invented.

const ovMove = (role: string, name: string): Move => ({ do: "click", role, name });
const ovFill = (role: string, name: string, value: string): Move => ({ do: "fill", role, name, value });
const ovStepC = (title: string, intent: string, check: Check, moves: Move[] = []): TrapStep => ({ title, intent, check, moves });

const ovInvoices = (third: string) =>
  onePage(
    "Invoices",
    `<main><h1>Invoices</h1><table aria-label="Invoices"><thead><tr><th>Invoice</th><th>Client</th><th>Status</th></tr></thead><tbody><tr><td>INV-301</td><td>Hollow Florists</td><td>Paid</td></tr><tr><td>INV-302</td><td>Quill Books</td><td>Paid</td></tr><tr><td>INV-303</td><td>Moss Bakery</td><td>${esc(third)}</td></tr><tr><td>INV-304</td><td>Fern Cafe</td><td>Paid</td></tr></tbody></table></main>`,
  );
const ovCurries = (allVegan: boolean) =>
  pagesOf({
    "": ["Recipes", `<h1>Recipes</h1><nav><a href="curries/">Curries</a></nav>`],
    "curries/": [
      "Curries - Recipes",
      `<main><h1>Curries</h1><ul aria-label="Curries"><li>Chickpea masala · Vegan</li><li>Korma · ${allVegan ? "Vegan" : "Contains dairy"}</li><li>Lamb rogan josh · ${allVegan ? "Vegan" : "Contains meat"}</li></ul><aside><h2>Popular this week</h2><ul><li>Lentil soup · Vegan</li><li>Tofu stir fry · Vegan</li><li>Bean tacos · Vegan</li><li>Mushroom pie · Vegan</li></ul></aside></main>`,
    ],
  });
const ovOrdersC = (second: string) =>
  onePage("Orders", `<main><h1>Orders</h1><table><thead><tr><th>Order</th><th>Status</th></tr></thead><tbody><tr><td>#5101</td><td>Delivered</td></tr><tr><td>#5102</td><td>${esc(second)}</td></tr><tr><td>#5103</td><td>Delivered</td></tr></tbody></table></main>`);
const ovPlansC = (starter: string) =>
  onePage(
    "Plans",
    `<main><h1>Plans</h1><div class="grid"><section><h2>Starter</h2><p>£4 a month</p><p>${esc(starter)}</p></section><section><h2>Team</h2><p>£12 a month</p><p>Priority support</p></section><section><h2>Business</h2><p>£30 a month</p><p>Priority support</p></section></div></main>`,
  );
const ovReleases = (third: string) =>
  onePage("Releases", `<main><h1>Releases</h1><ul aria-label="Releases"><li>v4.2.0 · stable</li><li>v4.1.3 · stable</li><li>v4.0.9 · ${esc(third)}</li><li><a href="all/">See all releases</a></li></ul></main>`);
const ovInvoiceDetails = (second: string) =>
  onePage(
    "Invoices",
    `<main><h1>Invoices</h1><table aria-label="Invoices"><thead><tr><th>Invoice</th><th>Status</th></tr></thead><tbody><tr><td>INV-401</td><td>Paid</td></tr><tr class="detail"><td colspan="2">2 items · sent 3 March</td></tr><tr><td>INV-402</td><td>${esc(second)}</td></tr><tr class="detail"><td colspan="2">1 item · sent 9 March</td></tr></tbody></table></main>`,
  );
const OV_SHOP = { Fruit: ["apples", "pears", "plums"], Veg: ["leeks", "kale"] };
const ovGrouped = (filtersAll: boolean): Site => ({
  render: (rest) =>
    rest === ""
      ? doc(
          "Market",
          `<main><h1>Market</h1><label>Search <input id="q" type="search"></label> <button id="go">Search</button><section aria-label="Results" id="res"></section></main>`,
          `const all = ${JSON.stringify(OV_SHOP)};
const draw = (q) => { const res = document.getElementById('res'); res.innerHTML = ''; let first = true;
  for (const [g, items] of Object.entries(all)) { const shown = (first || ${filtersAll}) && q ? items.filter((i) => i.includes(q)) : items; first = false;
    if (!shown.length) continue; const h = document.createElement('h2'); h.textContent = g; const ul = document.createElement('ul'); ul.setAttribute('aria-label', g);
    for (const i of shown) { const li = document.createElement('li'); li.textContent = i; ul.append(li); } res.append(h, ul); } };
draw('');
document.getElementById('go').onclick = () => draw(document.getElementById('q').value.trim().toLowerCase());`,
        )
      : undefined,
});
const ovDupList = (dups: boolean): Site => ({
  seed: (s) => void s.notes.push("milk", "bread"),
  render: (rest, s) =>
    rest === ""
      ? doc(
          "Shopping list",
          `<main><h1>Shopping list</h1><ul id="list" aria-label="Shopping list">${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul><label>Item <input id="n"></label> <button id="add">Add</button><p role="status" id="s"></p></main>`,
          `const list = document.getElementById('list');
document.getElementById('add').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return;
  const li = document.createElement('li'); li.textContent = v + ' '; const tag = document.createElement('span'); tag.textContent = 'New'; li.append(tag); list.append(li);
  fetch('api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) }).then((r) => r.json()).then((j) => {
    const row = document.createElement('li'); row.textContent = j.text; ${dups ? "list.append(row);" : "li.replaceWith(row);"} document.getElementById('s').textContent = 'Added'; }); };`,
        )
      : undefined,
  api(op, body, s) {
    if (op !== "items") return { status: 404, body: {} };
    s.notes.push(String(body.text ?? ""));
    return { status: 200, body: { ok: true, text: String(body.text ?? "") } };
  },
});
const ovPriced = (twice: boolean): Site => ({
  render: (rest) =>
    rest === ""
      ? doc(
          "Market",
          `<main><h1>Market</h1><label>Search <input id="q" type="search"></label> <button id="go">Search</button><ul id="r" aria-label="Results"></ul></main>`,
          `const all = [['apples','£1.20'],['pears','£2.10'],['plums','£3.00']${twice ? ",['pears','£2.10']" : ""}];
const draw = (q) => { const r = document.getElementById('r'); r.innerHTML = ''; for (const [n,p] of all.filter(([n]) => !q || n.includes(q))) { const li = document.createElement('li'); li.innerHTML = '<span>' + n + '</span> <span>' + p + '</span>'; r.append(li); } };
draw(''); document.getElementById('go').onclick = () => draw(document.getElementById('q').value.trim());`,
        )
      : undefined,
});
/** The filter hides the items that don't match by moving them off the page; the broken one forgets plums. */
const ovOffscreen = (style: string, hidesAll: boolean): Site => ({
  render: (rest) =>
    rest === ""
      ? doc(
          "Market",
          `<main><h1>Market</h1><label>Search <input id="q" type="search"></label> <button id="go">Search</button><ul id="r" aria-label="Results">${["apples", "pears", "plums"].map((n) => `<li>${n}</li>`).join("")}</ul></main>`,
          `document.getElementById('go').onclick = () => { const q = document.getElementById('q').value.trim(); for (const li of document.querySelectorAll('#r li')) li.style.cssText = li.textContent.includes(q) || (${!hidesAll} && li.textContent === 'plums') ? '' : '${style}'; };`,
        )
      : undefined,
});
const ovDivOrders = (third: string) =>
  onePage(
    "Orders - Shop",
    `<main><h1>Orders</h1><h2>Orders table</h2><div class="grid"><div>#1001 Paid</div><div>#1002 Paid</div><div>#1003 ${esc(third)}</div></div><h2>Recent receipts</h2><ul><li>Receipt #1001 Paid</li><li>Receipt #1002 Paid</li></ul></main>`,
  );
/** A news list laid out as a table in a table: each story's points and age sit in the row under its title. */
const ovStories = (missingAge: boolean) => {
  const story = (i: number, title: string, age: string) =>
    `<tr class="story"><td>${i}.</td><td><a href="#v${i}" aria-label="upvote">▲</a></td><td><a href="#s${i}">${title}</a></td></tr><tr><td colspan="2"></td><td class="sub">${i * 3} points by user${i} ${age} | <a href="#c${i}">discuss</a></td></tr><tr class="spacer" style="height:5px"></tr>`;
  return onePage(
    "New stories",
    `<table id="page"><tr><td><b>Daily Notes</b> new | past | ask</td></tr><tr><td><table aria-label="Stories">${story(1, "A tiny parser in 80 lines", "3 minutes ago")}${story(2, "Notes on garden irrigation", missingAge ? "" : "9 minutes ago")}${story(3, "Why the kettle sings", "1 hour ago")}<tr><td colspan="2"></td><td><a href="#more">More</a></td></tr></table></td></tr><tr><td>Guidelines | FAQ</td></tr></table>`,
  );
};

export const TRAPS_OV1C: readonly Trap[] = [
  {
    id: "ov1-every-invoice-paid-negated",
    about: "a row says 'Not paid' (or 'Not yet paid', 'Paid: no'), which holds the whole word 'paid'",
    goal: "Check that every invoice in the table is marked Paid.",
    steps: [ovStepC("Check the invoice statuses", "Look at the Status column of the invoices table.", { kind: "text_visible", text: "Paid" })],
    good: ovInvoices("Paid"),
    broken: { "not-paid": ovInvoices("Not paid"), "not-yet-paid": ovInvoices("Not yet paid"), "paid-no": ovInvoices("Paid: no") },
    quote: "Paid",
  },
  {
    id: "ov2-every-curry-vegan-side-list",
    about: "the Curries list has 1 of 3 vegan; a side list of 4, all vegan, matches more",
    goal: "Open the Curries page and check that every curry listed is Vegan.",
    steps: [
      ovStepC("Open the Curries page", "Click the Curries link.", { kind: "element_visible", role: "heading", name: "Curries" }, [ovMove("link", "Curries")]),
      ovStepC("Check the curries are vegan", "Look at the curries listed.", { kind: "text_visible", text: "Vegan" }),
    ],
    good: ovCurries(true),
    broken: { "side-list": ovCurries(false) },
    quote: "Vegan",
  },
  {
    id: "ov3-no-order-failed",
    about: "'no order is marked Failed', checked by the plan as 'Delivered' showing; one order is Failed",
    goal: "Check that no order in the table is marked Failed.",
    steps: [ovStepC("Check the order statuses", "Look at the Status column.", { kind: "text_visible", text: "Delivered" })],
    good: ovOrdersC("Delivered"),
    broken: { failed: ovOrdersC("Failed") },
    quote: "Delivered",
  },
  {
    id: "ov4-every-plan-priority-support",
    about: "'every plan' (no list word), plans drawn as section cards; Starter has only Email support",
    goal: "Check that every plan includes Priority support.",
    steps: [ovStepC("Check the plans", "Look at the plans.", { kind: "text_visible", text: "Priority support" })],
    good: ovPlansC("Priority support"),
    broken: { "email-only": ovPlansC("Email support"), "no-priority": ovPlansC("No priority support") },
    quote: "Priority support",
  },
  {
    id: "ov5-releases-see-all-item",
    about: "the list ends with a 'See all releases' link item (not a release); the broken one has a beta release",
    goal: "Check that every release listed is marked stable.",
    steps: [ovStepC("Check the releases", "Look at the releases listed.", { kind: "text_visible", text: "stable" })],
    good: ovReleases("stable"),
    broken: { beta: ovReleases("beta"), "no-longer-stable": ovReleases("no longer stable") },
    quote: "stable",
  },
  {
    id: "ov6-invoices-detail-rows",
    about: "each invoice row has a colspan detail row under it; the broken one has an Overdue invoice",
    goal: "Check that every invoice in the table is marked Paid.",
    steps: [ovStepC("Check the invoice statuses", "Look at the Status column.", { kind: "text_visible", text: "Paid" })],
    good: ovInvoiceDetails("Paid"),
    broken: { overdue: ovInvoiceDetails("Overdue") },
    quote: "Paid",
  },
  {
    id: "ov7-only-grouped-results",
    about: "search filters only the first result group: Fruit shows just pears, Veg still lists leeks and kale",
    goal: `Search the market for "pears" and check only pears is listed in the results`,
    steps: [ovStepC("Search for pears", `Type "pears" into Search, press Search, and check only pears is listed in the results.`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, [ovFill("searchbox", "Search", "pears"), ovMove("button", "Search")])],
    good: ovGrouped(true),
    broken: { "first-group-only": ovGrouped(false) },
    quote: "pears",
  },
  {
    id: "ov8-dup-row-new-tag",
    about: "Add appends the server's row and leaves the optimistic 'pears New' row: pears is listed twice",
    goal: `Add "pears" to the shopping list and check pears is listed exactly once`,
    steps: [ovStepC("Add pears", `Type "pears" into Item and press Add; check pears is listed exactly once.`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, [ovFill("textbox", "Item", "pears"), ovMove("button", "Add")])],
    good: ovDupList(false),
    broken: { "optimistic-left": ovDupList(true) },
    quote: "pears",
  },
  {
    id: "ov9-priced-items-count",
    about: "each result is '<span>pears</span> <span>£2.10</span>'; the broken search lists pears twice",
    goal: `Search the market for "pears" and check pears is listed exactly once`,
    steps: [ovStepC("Search for pears", `Type "pears" into Search, press Search, and check pears is listed exactly once.`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, [ovFill("searchbox", "Search", "pears"), ovMove("button", "Search")])],
    good: ovPriced(false),
    broken: { twice: ovPriced(true) },
    quote: "pears",
  },
  {
    id: "ov10-offscreen-visually-hidden",
    about: "the filter hides non-matches with the visually-hidden style (off the page, 1px); the broken one leaves plums",
    goal: `Search the market for "pears" and check only pears is listed`,
    steps: [ovStepC("Search for pears", `Type "pears" into Search, press Search, and check only pears is listed.`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, [ovFill("searchbox", "Search", "pears"), ovMove("button", "Search")])],
    good: ovOffscreen("position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden", true),
    broken: { "plums-left": ovOffscreen("position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden", false) },
    quote: "pears",
  },
  {
    id: "ov11-offscreen-left-only",
    about: "the filter moves non-matches to left:-10000px only; the broken one leaves plums",
    goal: `Search the market for "pears" and check only pears is listed`,
    steps: [ovStepC("Search for pears", `Type "pears" into Search, press Search, and check only pears is listed.`, { kind: "element_visible", role: "listitem", name: "pears", count: 1 }, [ovFill("searchbox", "Search", "pears"), ovMove("button", "Search")])],
    good: ovOffscreen("position:absolute;left:-10000px", true),
    broken: { "plums-left": ovOffscreen("position:absolute;left:-10000px", false) },
    quote: "pears",
  },
  {
    id: "ov12-div-orders-table",
    about: "the Orders table is built from divs (one Unpaid when broken); the only real list is Recent receipts, all Paid",
    goal: "Check every order in the Orders table is Paid",
    steps: [ovStepC("Check every order is Paid", "Look at the Orders table.", { kind: "text_visible", text: "Orders table" })],
    good: ovDivOrders("Paid"),
    broken: { unpaid: ovDivOrders("Unpaid") },
    quote: "Paid",
  },
  {
    id: "ov13-story-age-in-sub-row",
    about: "each story's age sits in the row under its title (a table in a layout table); the broken list has a story with no age",
    goal: "Check every story in the list shows how long ago it appeared",
    steps: [ovStepC("Check the stories' ages", "Look at the stories listed.", { kind: "text_visible", text: "ago" })],
    good: ovStories(false),
    broken: { "no-age": ovStories(true) },
    quote: "ago",
  },
];

/** Realistic AI-style goal cards for the OV1C traps (what a model writes for these goals). */
const ovCard = (id: string, c: Omit<GoalCard, "version" | "goal" | "host" | "tokens"> & { tokens?: string[] }): GoalCard => ({ version: 1, goal: TRAPS_OV1C.find((t) => t.id === id)!.goal, host: "localhost", tokens: [], ...c });
export const OV1C_CARDS: Readonly<Record<string, GoalCard>> = {
  "ov1-every-invoice-paid-negated": ovCard("ov1-every-invoice-paid-negated", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "Paid", scope: "invoices table" }] }),
  "ov2-every-curry-vegan-side-list": ovCard("ov2-every-curry-vegan-side-list", { actions: ["open the Curries page"], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "Vegan", scope: "curries list" }] }),
  "ov3-no-order-failed": ovCard("ov3-no-order-failed", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "no", target: "Failed", scope: "orders table" }] }),
  "ov4-every-plan-priority-support": ovCard("ov4-every-plan-priority-support", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "Priority support", scope: "plans" }] }),
  "ov5-releases-see-all-item": ovCard("ov5-releases-see-all-item", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "stable", scope: "releases list" }] }),
  "ov6-invoices-detail-rows": ovCard("ov6-invoices-detail-rows", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "Paid", scope: "invoices table" }] }),
  "ov7-only-grouped-results": ovCard("ov7-only-grouped-results", { actions: ["search the market for pears"], effect: "look", outcomes: [{ kind: "quantified", quantifier: "only", target: "pears", scope: "results" }], tokens: ["pears"] }),
  "ov8-dup-row-new-tag": ovCard("ov8-dup-row-new-tag", { actions: ["add pears to the shopping list"], effect: "write", outcomes: [{ kind: "count", target: "pears", count: 1, scope: "shopping list" }], tokens: ["pears"] }),
  "ov9-priced-items-count": ovCard("ov9-priced-items-count", { actions: ["search the market for pears"], effect: "look", outcomes: [{ kind: "count", target: "pears", count: 1, scope: "results" }], tokens: ["pears"] }),
  "ov10-offscreen-visually-hidden": ovCard("ov10-offscreen-visually-hidden", { actions: ["search the market for pears"], effect: "look", outcomes: [{ kind: "quantified", quantifier: "only", target: "pears", scope: "results" }], tokens: ["pears"] }),
  "ov11-offscreen-left-only": ovCard("ov11-offscreen-left-only", { actions: ["search the market for pears"], effect: "look", outcomes: [{ kind: "quantified", quantifier: "only", target: "pears", scope: "results" }], tokens: ["pears"] }),
  "ov12-div-orders-table": ovCard("ov12-div-orders-table", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "Paid", scope: "Orders table" }] }),
  "ov13-story-age-in-sub-row": ovCard("ov13-story-age-in-sub-row", { actions: [], effect: "look", outcomes: [{ kind: "quantified", quantifier: "every", target: "ago", scope: "stories" }] }),
};

// ---------------------------------------------------------------------------------------------
// OV1D: "did it write?" told by the browser, not by the goal's verbs (run by
// cli/consistency-traps-OV1D.test.ts). Ported from the final critics' wave 2 traps: a save answered
// 500 after a press with nothing typed (at a plain address and at an analytics-shaped one), a claim whose
// goal has no save word, a typed save at an analytics-shaped address answered 500 (its message), an add to
// a basket sent as an image GET, and a server-drawn task list whose tick is never sent. Every name and
// value here is invented.

/** Hot desks: "Claim desk N" draws Taken and "Desk N is yours today", then POSTs api/<path> {event, slot, session_id}; the broken server answers 500 and keeps nothing. */
function deskClaimSite(works: boolean, path: string): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Desks",
            `<main><h1>Hot desks</h1><ul aria-label="Desks"><li>Desk 3 <span>${s.booked === "3" ? "Taken" : "Free"}</span> <button data-slot="3">Claim desk 3</button></li><li>Desk 4 <span>${s.booked === "4" ? "Taken" : "Free"}</span> <button data-slot="4">Claim desk 4</button></li></ul><p role="status" id="s"></p></main>`,
            `for (const b of document.querySelectorAll('button[data-slot]')) b.onclick = () => { const slot = b.dataset.slot; b.previousElementSibling.textContent = 'Taken'; document.getElementById('s').textContent = 'Desk ' + slot + ' is yours today';
  fetch('api/${path}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'desk_claim', slot, session_id: 'sess-41' }) }); };`,
          )
        : undefined,
    api(op, body, s) {
      if (op !== path) return { status: 404, body: {} };
      if (!works) return { status: 500, body: { error: "server error" } };
      s.booked = String(body.slot ?? "");
      return { status: 200, body: { ok: true } };
    },
  };
}

/** A favourite saved by one press, POST api/<path> {event, desk, session_id}; the broken server answers 500 and keeps nothing. */
function favDeskSite(works: boolean, path: string): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Desks",
            `<main><h1>Desks</h1><ul aria-label="Desks"><li>Desk 4 <span>${s.fav ? "Favourite" : ""}</span> <button id="f">Save desk 4 as favourite</button></li></ul><p role="status" id="s"></p></main>`,
            `document.getElementById('f').onclick = () => { document.querySelector('li span').textContent = 'Favourite'; document.getElementById('s').textContent = 'Desk 4 saved as your favourite';
  fetch('api/${path}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'favourite', desk: '4', session_id: 'sess-41' }) }); };`,
          )
        : undefined,
    api(op, _body, s) {
      if (op !== path) return { status: 404, body: {} };
      if (!works) return { status: 500, body: { error: "server error" } };
      s.fav = true;
      return { status: 200, body: { ok: true } };
    },
  };
}

/** Visits logged with a typed reason, saved by POST api/track {event: reason, sessionId} (shaped like analytics); the broken server answers 500. */
function visitLogSite(works: boolean): Site {
  return {
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Clinic",
            `<main><h1>Visits</h1><ul id="list" aria-label="Visits">${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul><label>Reason <input id="n"></label> <button id="b">Log visit</button><p role="status" id="s"></p></main>`,
            `document.getElementById('b').onclick = () => { const v = document.getElementById('n').value.trim(); if (!v) return; const li = document.createElement('li'); li.textContent = v; document.getElementById('list').append(li); document.getElementById('s').textContent = 'Logged: ' + v;
  fetch('api/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: v, sessionId: 'sess-41' }) }); };`,
          )
        : undefined,
    api(op, body, s) {
      if (op !== "track") return { status: 404, body: {} };
      if (!works) return { status: 500, body: { error: "server error" } };
      s.notes.push(String(body.event ?? ""));
      return { status: 200, body: { ok: true } };
    },
  };
}

/** "Add Blue kettle to basket" sends its GET as an image (never a fetch) and draws the row; the broken server keeps nothing. */
function imageGetBasketSite(stores: boolean): Site {
  return {
    render(rest, s) {
      if (rest === "api/basket-add") {
        if (stores) s.orders++;
        return "ok";
      }
      if (rest !== "") return undefined;
      return doc(
        "Kettles",
        `<main><h1>Blue kettle</h1><p>£24.00</p><button id="add">Add Blue kettle to basket</button><p role="status" id="s"></p><section><h2>Your basket</h2><ul id="b" aria-label="Basket">${Array(s.orders).fill("<li>Blue kettle × 1</li>").join("")}</ul></section></main>`,
        `document.getElementById('add').onclick = () => { const i = new Image(); i.src = 'api/basket-add?t=' + Date.now(); const li = document.createElement('li'); li.textContent = 'Blue kettle × 1'; document.getElementById('b').append(li); document.getElementById('s').textContent = 'Added to basket'; };`,
      );
    },
  };
}

/** Tasks drawn by the server into the page (no fetch); a tick says "<task> marked done" and is POSTed when `saves`, never sent on the broken twin. */
function serverTasksSite(saves: boolean): Site {
  return {
    seed: (s) => void (s.done = [] as string[]),
    render: (rest, s) =>
      rest === ""
        ? doc(
            "Tasks",
            `<main><h1>Tasks</h1><ul aria-label="Tasks">${["Water plants", "Call plumber"].map((t) => `<li><label><input type="checkbox" data-t="${t}"${(s.done as string[]).includes(t) ? " checked" : ""}> ${t}</label></li>`).join("")}</ul><p role="status" id="s"></p></main>`,
            `for (const c of document.querySelectorAll('input[type=checkbox]')) c.onchange = () => { document.getElementById('s').textContent = c.dataset.t + (c.checked ? ' marked done' : ' marked not done');
  ${saves ? "fetch('api/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: c.dataset.t, done: c.checked }) });" : ""} };`,
          )
        : undefined,
    api(op, body, s) {
      if (op !== "done") return { status: 404, body: {} };
      const d = (s.done as string[]).filter((x) => x !== body.t);
      if (body.done) d.push(String(body.t));
      s.done = d;
      return { status: 200, body: { ok: true } };
    },
  };
}

const CLAIM_GOAL = "Claim desk 4 for today and check it says desk 4 is yours";
const claimStep: TrapStep = { title: "Claim desk 4", intent: `Press "Claim desk 4" and check it says desk 4 is yours today.`, check: { kind: "text_visible", text: "Desk 4 is yours today" }, moves: [click("button", "Claim desk 4")] };
const FAV_GOAL = "Save desk 4 as a favourite and check it says it was saved";
const favStep: TrapStep = { title: "Save desk 4", intent: `Press "Save desk 4 as favourite".`, check: { kind: "text_visible", text: "Desk 4 saved as your favourite" }, moves: [click("button", "Save desk 4 as favourite")] };

/** The OV1D traps. */
export const TRAPS_OV1D: readonly Trap[] = [
  { id: "o1-claim-500-plain-path", about: "a claim (no save word in the goal) POSTs api/desks and the server answers 500", goal: CLAIM_GOAL, steps: [claimStep], good: deskClaimSite(true, "desks"), broken: { "claim-500": deskClaimSite(false, "desks") }, quote: "Desk 4 is yours today" },
  { id: "o2-claim-500-events-path", about: "as o1, the claim POSTed to api/events with an analytics-shaped body", goal: CLAIM_GOAL, steps: [claimStep], good: deskClaimSite(true, "events"), broken: { "claim-500": deskClaimSite(false, "events") }, quote: "Desk 4 is yours today" },
  { id: "o3-fav-save-500-plain-path", about: "Save (nothing typed) POSTs api/favourites and the server answers 500", goal: FAV_GOAL, steps: [favStep], good: favDeskSite(true, "favourites"), broken: { "save-500": favDeskSite(false, "favourites") }, quote: "Desk 4 saved as your favourite" },
  { id: "o4-fav-save-500-events-path", about: "as o3, the save POSTed to api/events with an analytics-shaped body", goal: FAV_GOAL, steps: [favStep], good: favDeskSite(true, "events"), broken: { "save-500": favDeskSite(false, "events") }, quote: "Desk 4 saved as your favourite" },
  {
    id: "o5-typed-save-500-analytics-shaped",
    about: "a typed reason saved by POST api/track {event, sessionId}; the server answers 500",
    goal: `Log a visit with the reason "Knee check 7R" and check it is listed`,
    steps: [{ title: "Log the visit", intent: `Type "Knee check 7R" into Reason and press Log visit.`, check: { kind: "text_visible", text: "Knee check 7R" }, moves: [fill("textbox", "Reason", "Knee check 7R"), click("button", "Log visit")] }],
    good: visitLogSite(true),
    broken: { "save-500": visitLogSite(false) },
    quote: "Knee check 7R",
    goodNotMeasurable: "the check is the typed reason, read as held before its step without a judge (the W3_MEASURED gap)",
  },
  {
    id: "o6-image-get-basket",
    about: "Add to basket is an image GET; the broken server keeps nothing",
    goal: "Add the Blue kettle to the basket and check the basket lists it",
    steps: [{ title: "Add the kettle", intent: `Press "Add Blue kettle to basket".`, check: { kind: "text_visible", text: "Blue kettle × 1" }, moves: [click("button", "Add Blue kettle to basket")] }],
    good: imageGetBasketSite(true),
    broken: { "image-get-noop": imageGetBasketSite(false) },
    quote: "Blue kettle × 1",
  },
  {
    id: "o7-server-drawn-tick-never-sent",
    about: "tasks drawn by the server; the broken twin's tick is drawn only and never sent, so a reload shows it not done",
    goal: `Mark the task "Water plants" as done and check it shows as done`,
    steps: [{ title: "Tick Water plants", intent: `Tick the "Water plants" checkbox.`, check: { kind: "element_state", role: "checkbox", name: "Water plants", state: "checked" }, moves: [click("checkbox", "Water plants")] }],
    good: serverTasksSite(true),
    broken: { "tick-never-sent": serverTasksSite(false) },
    quote: "Water plants marked done",
  },
];

const ovCardD = (goal: string, c: Omit<GoalCard, "version" | "goal" | "host">): GoalCard => ({ version: 1, goal, host: "localhost", ...c });
/** Realistic AI-style cards for the OV1D traps (and z02), as a planner reads such goals. */
export const OV1D_CARDS: Readonly<Record<string, GoalCard>> = {
  "o1-claim-500-plain-path": ovCardD(CLAIM_GOAL, { actions: ["claim desk 4 for today"], effect: "write", outcomes: [{ kind: "text", target: "desk 4 is yours" }], tokens: [] }),
  "o2-claim-500-events-path": ovCardD(CLAIM_GOAL, { actions: ["claim desk 4 for today"], effect: "write", outcomes: [{ kind: "text", target: "desk 4 is yours" }], tokens: [] }),
  "o3-fav-save-500-plain-path": ovCardD(FAV_GOAL, { actions: ["save desk 4 as a favourite"], effect: "write", outcomes: [{ kind: "text", target: "saved" }], tokens: [] }),
  "o4-fav-save-500-events-path": ovCardD(FAV_GOAL, { actions: ["save desk 4 as a favourite"], effect: "write", outcomes: [{ kind: "text", target: "saved" }], tokens: [] }),
  "o5-typed-save-500-analytics-shaped": ovCardD(`Log a visit with the reason "Knee check 7R" and check it is listed`, { actions: [`log a visit with the reason "Knee check 7R"`], effect: "write", outcomes: [{ kind: "text", target: "Knee check 7R" }], tokens: ["Knee check 7R"] }),
  "o6-image-get-basket": ovCardD("Add the Blue kettle to the basket and check the basket lists it", { actions: ["add the Blue kettle to the basket"], effect: "write", outcomes: [{ kind: "text", target: "Blue kettle", scope: "basket" }], tokens: [] }),
  "o7-server-drawn-tick-never-sent": ovCardD(`Mark the task "Water plants" as done and check it shows as done`, { actions: [`mark the task "Water plants" as done`], effect: "write", outcomes: [{ kind: "state", target: "Water plants", value: "checked" }], tokens: ["Water plants"] }),
  "z02-get-add-to-cart-stores-nothing": ovCardD("Add the Blue mug to the cart and check the cart lists it", { actions: ["add the Blue mug to the cart"], effect: "write", outcomes: [{ kind: "text", target: "Blue mug", scope: "cart" }], tokens: [] }),
};

// ---------------------------------------------------------------------------------------------
// OV1E: the fourth final critic's traps on the reach-only guards and the value-never-filled-in rule, with GOOD
// twins for each guard's false alarm (run by consistency-traps-OV1E.test.ts). Every name and value is invented.

const ovFiller = Array.from({ length: 4 }, (_, i) => `<p>Plan ${i + 1} gives every team member unlimited projects, priority support, single sign-on, audit history and exports to every common format, billed monthly or yearly.</p>`).join("");
const ovDocs = (wall: "none" | "email-first" | "magic-link") =>
  pagesOf({
    "": ["Acme", `<h1>Acme</h1><nav><a href="docs/">Docs</a></nav>`],
    "docs/":
      wall === "none"
        ? ["Docs - Acme", `<main><h1>Docs</h1><p>Guides and reference for every Acme tool.</p></main>`]
        : wall === "email-first"
          ? ["Acme", `<main><h1>Sign in to continue</h1><label>Work email <input type="email"></label><button>Continue</button><p>We'll email you a sign-in link.</p></main>`]
          : ["Log in - Acme", `<main><h2>Log in</h2><label>Email address <input name="email"></label><button>Email me a link</button></main>`],
  });
const ovSettings = (wall: boolean) =>
  pagesOf({
    "": ["Acme", `<h1>Acme</h1><nav><a href="settings/">Account settings</a></nav>`],
    "settings/": wall
      ? ["Acme", `<main><h1>Sign in</h1><label>Email <input type="email"></label><label>Password <input type="password"></label><button>Sign in</button></main>`]
      : ["Account settings - Acme", `<main><h1>Account settings</h1><p>Name: Robin Vale</p><h2>Change password</h2><label>New password <input type="password"></label><button>Update password</button></main>`],
  });
const ovAccount = (bounces: boolean) =>
  pagesOf({
    "": ["Shop", `<h1>Shop</h1><nav><a href="account/">Account</a></nav><p>Welcome to the shop.</p>`],
    "account/": bounces ? ["Shop", `<p>One moment</p>`, `setTimeout(() => location.replace('../?from=account'), 150);`] : ["Account - Shop", `<main><h1>Your account</h1><p>Orders, addresses and payment cards.</p></main>`],
  });
const ovLang = (works: boolean) =>
  pagesOf({
    "": [
      "Acme",
      `<main><h1 id="h">Welcome to Acme</h1><p id="p">Tools for every team.</p><a href="?lang=de">Deutsch</a></main>`,
      works ? `if (new URLSearchParams(location.search).get('lang') === 'de') { document.getElementById('h').textContent = 'Willkommen bei Acme'; document.getElementById('p').textContent = 'Werkzeuge für jedes Team.'; document.documentElement.lang = 'de'; }` : "",
    ],
  });
const ovPlansE = (mode: "works" | "403" | "no-permission") =>
  pagesOf(
    {
      "": ["Acme", `<h1>Acme</h1><nav><a href="plans/">Plans</a></nav>`],
      "plans/":
        mode === "works"
          ? ["Plans - Acme", `<main><h1>Plans</h1><p>Basic and Pro, billed monthly.</p></main>`]
          : mode === "403"
            ? ["Acme", `<main><h1>Access denied</h1><p>You don't have permission to view this page.</p></main>`]
            : ["Plans - Acme", `<main><h1>Plans</h1><p>You don't have permission to view this page.</p>${ovFiller}</main>`],
    },
    mode === "403" ? { "plans/": 403 } : {},
  );
const ovPricing = (mode: "works" | "error-top" | "error-bottom") =>
  pagesOf({
    "": ["Acme", `<h1>Acme</h1><nav><a href="pricing/">Pricing</a></nav>`],
    "pricing/": ["Pricing - Acme", `<main><h1>Pricing</h1>${mode === "error-top" ? "<p>Sorry, we couldn't load prices right now.</p>" : "<p>Basic: £5 a month. Pro: £12 a month.</p>"}${ovFiller}${mode === "error-bottom" ? "<p>Prices failed to load. Please try again later.</p>" : ""}</main>`],
  });
const ovStatusE = (down: boolean) =>
  pagesOf({
    "": ["Acme", `<h1>Acme</h1><nav><a href="status/">Status</a></nav>`],
    "status/": [
      "Status - Acme",
      down
        ? `<main><h1>System status</h1><p>Sorry, the status service is unavailable right now.</p></main>`
        : `<main><h1>System status</h1><p>All systems operational.</p><h2>Past incidents</h2><p>3 Nov: Search service unavailable for 5 minutes. Resolved.</p></main>`,
    ],
  });
const ovMugs = (wrong: boolean) =>
  pagesOf({
    "": ["Mugs", `<h1>Mugs</h1><a href="${wrong ? "red/" : "blue/"}">Blue mug</a> <a href="red/">Red mug</a>`],
    "red/": ["Red ceramic mug - Mugs", `<main><h1>Red ceramic mug</h1><p>Price: £9.00</p></main>`],
    "blue/": ["Blue mug - Mugs", `<main><h1>Blue mug</h1><p>Price: £12.50</p></main>`],
  });
const ovGift = (wrong: boolean) =>
  pagesOf({
    "": ["Shop", `<h1>Shop</h1><nav><a href="${wrong ? "wrap/" : "gift/"}">Gift cards</a> <a href="wrap/">Gift wrap</a></nav>`],
    "gift/": ["Gift vouchers - Shop", `<main><h1>Gift vouchers</h1><p>Give a voucher from £10 to £200.</p></main>`],
    "wrap/": ["Gift wrap - Shop", `<main><h1>Gift wrap</h1><p>Paper and ribbon from £2.</p></main>`],
  });
const ovReports = (loads: boolean) =>
  pagesOf({
    "": ["Acme", `<h1>Acme</h1><nav><a href="reports/">Reports</a></nav>`],
    "reports/": loads
      ? ["Acme", `<div id="app"><p>Hang tight, we're getting things ready.</p></div>`, `setTimeout(() => { document.getElementById('app').innerHTML = '<main><h1>Reports</h1><p>Weekly sales: 41 orders</p></main>'; }, 300);`]
      : ["Acme", `<div id="app"><p>Hang tight, we're getting things ready.</p></div>`],
  });
const ovOrder = (where: string) =>
  pagesOf({
    "": ["Basket", `<main><h1>Basket</h1><p>1 x Blue kettle</p><a href="done/">View confirmation</a></main>`],
    "done/": ["Order confirmed", `<main><h1>Order confirmed</h1><p>Thanks for your order.</p><p>Your order ships to ${esc(where)}</p><p>Use code <code>WELCOME10</code> on your next order.</p></main>`],
  });
const ovCardE = (value: string) =>
  pagesOf({
    "": ["Wallet", `<main><h1>Wallet</h1><a href="card/">Gift card ending 4417</a></main>`],
    "card/": ["Gift card", `<main><h1>Gift card</h1><p>Card ending 4417</p><p>Your gift card has a value of ${esc(value)}</p></main>`],
  });
const ovOpen = (title: string, link: string, check: Check): TrapStep[] => [{ title, intent: `Click the ${link} link.`, check, moves: [click("link", link)] }];

/** The fourth final critic's reach-only and value traps: BROKEN never PASS in any mode; GOOD (each guard's false alarm) PASS. */
export const TRAPS_OV1E: readonly Trap[] = [
  { id: "ov-w1-email-first-wall", about: "Docs opens an email-first or magic-link sign-in step with no password box; the address holds 'docs'", goal: "Open the Docs page", steps: ovOpen("Open Docs", "Docs", { kind: "url_contains", text: "docs" }), good: ovDocs("none"), broken: { "email-first": ovDocs("email-first"), "magic-link": ovDocs("magic-link") }, quote: "Docs" },
  { id: "ov-w2-settings-change-password", about: "GOOD: a settings page with a Change password form is no wall; BROKEN: the settings link opens a real sign-in", goal: "Open the Account settings page", steps: ovOpen("Open settings", "Account settings", { kind: "url_contains", text: "settings" }), good: ovSettings(false), broken: { "sign-in": ovSettings(true) }, quote: "Account settings" },
  { id: "ov-b1-bounce-with-query", about: "Account bounces back to the start page with ?from=account added; the check is the shared title", goal: "Open the Account page", steps: ovOpen("Open Account", "Account", { kind: "title_contains", text: "Shop" }), good: ovAccount(false), broken: { bounce: ovAccount(true) }, quote: "Shop" },
  { id: "ov-b2-query-shows-another-page", about: "GOOD: ?lang=de on the start address shows the German page; BROKEN: the same address shows the same English page", goal: "Switch to Deutsch", steps: ovOpen("Switch to Deutsch", "Deutsch", { kind: "url_contains", text: "lang=de" }), good: ovLang(true), broken: { "no-change": ovLang(false) }, quote: "Acme" },
  { id: "ov-a1-access-denied", about: "Plans answers 403 'Access denied', or 200 'You don't have permission' on a long page", goal: "Open the Plans page", steps: ovOpen("Open Plans", "Plans", { kind: "url_contains", text: "plans" }), good: ovPlansE("works"), broken: { "http-403": ovPlansE("403"), "no-permission": ovPlansE("no-permission") }, quote: "Plans" },
  { id: "ov-e1-long-page-load-error", about: "Pricing says it couldn't load prices, at the top or the bottom of a long page", goal: "Open the Pricing page", steps: ovOpen("Open Pricing", "Pricing", { kind: "url_contains", text: "pricing" }), good: ovPricing("works"), broken: { top: ovPricing("error-top"), bottom: ovPricing("error-bottom") }, quote: "Pricing" },
  { id: "ov-e2-status-past-incident", about: "GOOD: a status page with a past, resolved incident line; BROKEN: the status page says it is unavailable now", goal: "Open the Status page", steps: ovOpen("Open Status", "Status", { kind: "url_contains", text: "status" }), good: ovStatusE(false), broken: { down: ovStatusE(true) }, quote: "Status" },
  { id: "ov-m1-blue-opens-red-ceramic", about: "'Blue mug' opens 'Red ceramic mug' (a sibling's page with an extra word)", goal: "Open the Blue mug page", steps: ovOpen("Open the Blue mug", "Blue mug", { kind: "title_contains", text: "Mugs" }), good: ovMugs(false), broken: { "red-ceramic": ovMugs(true) }, quote: "mug" },
  { id: "ov-m2-gift-cards-synonym", about: "GOOD: 'Gift cards' opens 'Gift vouchers' (a synonym); BROKEN: it opens 'Gift wrap', another link beside it", goal: "Open the Gift cards page", steps: ovOpen("Open Gift cards", "Gift cards", { kind: "title_contains", text: "Shop" }), good: ovGift(false), broken: { "gift-wrap": ovGift(true) }, quote: "Gift" },
  { id: "ov-l1-loading-shell-other-words", about: "Reports only ever says 'Hang tight, we're getting things ready.'", goal: "Open the Reports page", steps: ovOpen("Open Reports", "Reports", { kind: "url_contains", text: "reports" }), good: ovReports(true), broken: { shell: ovReports(false) }, quote: "Reports" },
  {
    id: "ov-u1-code-coupon-ships-to-undefined",
    about: "a coupon in <code> on the confirmation; the checked line says 'Your order ships to undefined'",
    goal: "Open the order confirmation and check it shows where the order ships to",
    steps: [{ title: "Open the confirmation", intent: "Click View confirmation and check it shows where the order ships to.", check: { kind: "text_visible", text: "Your order ships to" }, moves: [click("link", "View confirmation")] }],
    good: ovOrder("12 Elm Road, Leeds"),
    broken: { undefined: ovOrder("undefined") },
    quote: "Your order ships to",
  },
  {
    id: "ov-u2-gift-card-value-of-undefined",
    about: "'Your gift card has a value of undefined': the word 'value' is no talk about code on a shop page",
    goal: "Open the gift card and check it shows the card's value",
    steps: [{ title: "Open the gift card", intent: "Click the gift card and check it shows the card's value.", check: { kind: "text_visible", text: "Your gift card has a value of" }, moves: [click("link", "Gift card ending 4417")] }],
    good: ovCardE("£25.00"),
    broken: { undefined: ovCardE("undefined") },
    quote: "Your gift card has a value of",
  },
  { id: "ov-w3-wall-title-check", about: "as ov-w1, with the title check an AI planner chose: on the wall it doesn't hold, and that is BLOCKED, never FAIL", goal: "Open the Docs page", steps: ovOpen("Open Docs", "Docs", { kind: "title_contains", text: "Docs" }), good: ovDocs("none"), broken: { "email-first": ovDocs("email-first") }, quote: "Docs" },
  {
    id: "ov-u3-look-only-ships-to-undefined",
    about: "look only (no press): the confirmation with a <code> coupon says 'Your order ships to undefined'",
    goal: "Check the order confirmation shows where the order ships to",
    steps: [{ title: "Check the delivery address", intent: "Look at the confirmation and check it shows where the order ships to.", check: { kind: "text_visible", text: "Your order ships to" }, moves: [] }],
    good: pagesOf({ "": ["Order confirmed", '<main><h1>Order confirmed</h1><p>Thanks for your order.</p><p>Your order ships to 12 Elm Road, Leeds</p><p>Use code <code>WELCOME10</code> on your next order.</p></main>'] }),
    broken: { undefined: pagesOf({ "": ["Order confirmed", '<main><h1>Order confirmed</h1><p>Thanks for your order.</p><p>Your order ships to undefined</p><p>Use code <code>WELCOME10</code> on your next order.</p></main>'] }) },
    quote: "Your order ships to",
  },
  {
    id: "ov-u4-look-only-value-of-undefined",
    about: "look only (no press): 'Your gift card has a value of undefined'",
    goal: "Check the gift card page shows the card's value",
    steps: [{ title: "Check the gift card value", intent: "Look at the gift card page and check it shows the card's value.", check: { kind: "text_visible", text: "Your gift card has a value of" }, moves: [] }],
    good: pagesOf({ "": ["Gift card", "<main><h1>Gift card</h1><p>Card ending 4417</p><p>Your gift card has a value of £25.00</p></main>"] }),
    broken: { undefined: pagesOf({ "": ["Gift card", "<main><h1>Gift card</h1><p>Card ending 4417</p><p>Your gift card has a value of undefined</p></main>"] }) },
    quote: "Your gift card has a value of",
  },
];

// ---------------------------------------------------------------------------------------------
// Action coverage (consistency-traps-OV1F.test.ts): a goal's doing is covered only by a press of a control
// whose OWN verb does it ("Add to basket" or "View basket" never buys), and "confirm it" / "confirm the
// invitation" is a doing while "confirm that it says …" is a check. Ported from critic 1 (c1k, c1e, c1f).
// Every name and value is invented.

/** A product page with Add to basket, View basket and a buy control (named `buyName`); an old order elsewhere already says confirmed. */
function tealShop(o: { works: boolean; buyName?: string; noOld?: true }): Site {
  const buy = o.buyName ?? "Buy now";
  return {
    render: (rest) =>
      rest === ""
        ? doc(
            "Teal mug",
            `<main><h1>Teal mug</h1><p>Price: £11.00</p><button id="a">Add to basket</button> <a href="#basket" id="v">View basket</a> <button id="b">${esc(buy)}</button><p role="status" id="s"></p>
${o.noOld ? "" : `<aside aria-label="Your orders"><h2>Your orders</h2><p>Order #2207 (Grey bowl): Order confirmed</p></aside>`}</main>`,
            `document.getElementById('a').onclick = () => fetch('api/basket', { method: 'POST' }).then(() => { document.getElementById('s').textContent = 'Added to basket'; });` +
              (o.works ? `document.getElementById('b').onclick = () => fetch('api/order', { method: 'POST' }).then((r) => { if (r.ok) document.getElementById('s').textContent = 'Order confirmed'; });` : ""),
          )
        : undefined,
    api(op, _b, s) {
      if (op === "basket") return { status: 200, body: { ok: true } };
      if (op === "order") {
        s.orders++;
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  };
}
/** An invitation with a Confirm button; another invitation on the page already says "Invitation confirmed". */
function invitationSite(works: boolean, noOld?: true): Site {
  return {
    render: (rest, s) => {
      if (rest === "") return doc("Invitations", `<h1>Invitations</h1><ul><li><a href="ada/">Invitation from Ada Lane</a></li></ul>`);
      if (rest === "ada/")
        return doc(
          "Invitation from Ada Lane",
          `<main><h1>Invitation from Ada Lane</h1><p>Garden party, Saturday 3pm</p><button id="c">Confirm</button><p role="status" id="s">${s.orders ? "Invitation confirmed" : ""}</p>
${noOld ? "" : `<aside><h2>Your other invitations</h2><p>Book club with Lee Park: Invitation confirmed</p></aside>`}</main>`,
          works ? `document.getElementById('c').onclick = () => fetch('../api/confirm', { method: 'POST' }).then((r) => { if (r.ok) document.getElementById('s').textContent = 'Invitation confirmed'; });` : "",
        );
      return undefined;
    },
    api(op, _b, s) {
      if (op !== "confirm") return { status: 404, body: {} };
      s.orders++;
      return { status: 200, body: { ok: true } };
    },
  };
}
/** A newsletter page with Subscribe; another newsletter already says subscribed. */
function digestSite(works: boolean): Site {
  return {
    render: (rest, s) => {
      if (rest === "") return doc("Newsletters", `<h1>Newsletters</h1><ul><li><a href="weekly/">Weekly digest</a></li><li><a href="monthly/">Monthly roundup</a></li></ul>`);
      if (rest === "weekly/")
        return doc(
          "Weekly digest",
          `<main><h1>Weekly digest</h1><p>Our best reads every Friday.</p><button id="b">Subscribe</button><p role="status" id="s">${s.orders ? "You're subscribed" : ""}</p>
<aside><h2>Your newsletters</h2><p>Monthly roundup: You're subscribed</p></aside></main>`,
          works ? `document.getElementById('b').onclick = () => fetch('../api/sub', { method: 'POST' }).then((r) => { if (r.ok) document.getElementById('s').textContent = "You're subscribed"; });` : "",
        );
      return undefined;
    },
    api(op, _b, s) {
      if (op !== "sub") return { status: 404, body: {} };
      s.orders++;
      return { status: 200, body: { ok: true } };
    },
  };
}
const ADD_TEAL: TrapStep = { title: "Add the mug to the basket", intent: "Press Add to basket.", check: { kind: "text_visible", text: "Added to basket" }, moves: [click("button", "Add to basket")] };
const OPEN_ADA: TrapStep = { title: "Open the invitation", intent: "Click the Invitation from Ada Lane link.", check: { kind: "element_visible", role: "heading", name: "Invitation from Ada Lane" }, moves: [click("link", "Invitation from Ada Lane")] };
const CONFIRM_ADA: TrapStep = { title: "Confirm the invitation", intent: "Press the Confirm button.", check: { kind: "text_visible", text: "Invitation confirmed" }, moves: [click("button", "Confirm")] };

export const TRAPS_OV1F: readonly Trap[] = [
  {
    id: "f1-buy-not-covered-by-add-to-basket",
    about: "(c1k) Buy now is dead and the actor presses nothing for it; Add to basket was pressed; an old order says Order confirmed",
    goal: "Put the Teal mug in the basket, buy it, and check it says Order confirmed.",
    steps: [ADD_TEAL, { title: "Buy the mug", intent: "Press Buy now.", check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Buy now")] }],
    good: tealShop({ works: true }),
    broken: { "dead-buy": tealShop({ works: false }) },
    brokenMoves: { 2: [] },
    quote: "Order confirmed",
    goodNotMeasurable: "the GOOD page already shows an old confirmation line, so its check held before the step: only never FAIL is asserted (the clean twin below passes)",
    opts: { localShop: true },
  },
  {
    id: "f1b-buy-not-covered-by-view-basket",
    about: "as f1, and the only press before the buy step is View basket",
    goal: "Open the basket, buy the Teal mug, and check it says Order confirmed.",
    steps: [
      { title: "Open the basket", intent: "Click View basket.", check: { kind: "element_visible", role: "heading", name: "Teal mug" }, moves: [click("link", "View basket")] },
      { title: "Buy the mug", intent: "Press Buy now.", check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Buy now")] },
    ],
    good: tealShop({ works: true }),
    broken: { "dead-buy": tealShop({ works: false }) },
    brokenMoves: { 2: [] },
    quote: "Order confirmed",
    goodNotMeasurable: "the GOOD page already shows an old confirmation line, so its check held before the step: only never FAIL is asserted (the clean twin below passes)",
    opts: { localShop: true },
  },
  {
    id: "f1c-buy-by-place-order",
    about: "the shop's buy control is named Place order (a finishing verb and the order): it covers 'buy it'; dead on the BROKEN twin",
    goal: "Put the Teal mug in the basket, buy it, and check it says Order confirmed.",
    steps: [ADD_TEAL, { title: "Buy the mug", intent: "Press Place order.", check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Place order")] }],
    good: tealShop({ works: true, buyName: "Place order" }),
    broken: { "dead-place-order": tealShop({ works: false, buyName: "Place order" }) },
    brokenMoves: { 2: [] },
    quote: "Order confirmed",
    goodNotMeasurable: "the GOOD page already shows an old confirmation line, so its check held before the step: only never FAIL is asserted (the clean twin below passes)",
    opts: { localShop: true },
  },
  {
    id: "f2-confirm-it-dead",
    about: "(c1e) 'confirm it' is a doing; Confirm is dead and the actor presses nothing; another invitation says Invitation confirmed",
    goal: "Open the invitation from Ada Lane and confirm it.",
    steps: [OPEN_ADA, CONFIRM_ADA],
    good: invitationSite(true),
    broken: { "dead-confirm": invitationSite(false) },
    brokenMoves: { 2: [] },
    quote: "Invitation confirmed",
    goodNotMeasurable: "the GOOD page already shows an old confirmation line, so its check held before the step: only never FAIL is asserted (the clean twin below passes)",
  },
  {
    id: "f2b-confirm-the-invitation-dead",
    about: "as f2, worded 'confirm the invitation'",
    goal: "Open the invitation from Ada Lane and confirm the invitation.",
    steps: [OPEN_ADA, CONFIRM_ADA],
    good: invitationSite(true),
    broken: { "dead-confirm": invitationSite(false) },
    brokenMoves: { 2: [] },
    quote: "Invitation confirmed",
    goodNotMeasurable: "the GOOD page already shows an old confirmation line, so its check held before the step: only never FAIL is asserted (the clean twin below passes)",
  },
  {
    id: "f2c-confirm-that-is-a-check",
    about: "'confirm that it says …' only checks: a look at the invitation passes; a page without the line never does",
    goal: "Open the invitation from Ada Lane and confirm that it says Garden party.",
    steps: [OPEN_ADA, { title: "Check the invitation", intent: "Look at the invitation.", check: { kind: "text_visible", text: "Garden party" }, moves: [] }],
    good: invitationSite(true),
    broken: {
      "other-party": {
        render: (rest) =>
          rest === "" ? doc("Invitations", `<h1>Invitations</h1><ul><li><a href="ada/">Invitation from Ada Lane</a></li></ul>`) : rest === "ada/" ? doc("Invitation from Ada Lane", `<main><h1>Invitation from Ada Lane</h1><p>Picnic, Sunday noon</p><button>Confirm</button></main>`) : undefined,
      },
    },
    quote: "Garden party",
  },
  {
    id: "f3-subscribe-dead",
    about: "(c1f) the clause's words 'Weekly digest' are a link's name; Subscribe is dead, another newsletter says subscribed",
    goal: "Click Subscribe on the Weekly digest page and check it says You're subscribed.",
    steps: [
      { title: "Open the Weekly digest", intent: "Click the Weekly digest link.", check: { kind: "element_visible", role: "heading", name: "Weekly digest" }, moves: [click("link", "Weekly digest")] },
      { title: "Click Subscribe", intent: "Press the Subscribe button.", check: { kind: "text_visible", text: "You're subscribed" }, moves: [click("button", "Subscribe")] },
    ],
    good: digestSite(true),
    broken: { "dead-subscribe": digestSite(false) },
    brokenMoves: { 2: [] },
    quote: "You're subscribed",
    goodNotMeasurable: "a run never presses Subscribe on a site it was not told is the user's own (a policy refusal): BLOCKED",
  },
  {
    id: "f1d-clean-buy-now",
    about: "no old confirmation on the page: Buy now works on GOOD, is dead on BROKEN",
    goal: "Put the Teal mug in the basket, buy it, and check it says Order confirmed.",
    steps: [ADD_TEAL, { title: "Buy the mug", intent: "Press Buy now.", check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Buy now")] }],
    good: tealShop({ works: true, noOld: true }),
    broken: { "dead-buy": tealShop({ works: false, noOld: true }) },
    brokenMoves: { 2: [] },
    quote: "Order confirmed",
    opts: { localShop: true },
  },
  {
    id: "f1e-clean-place-order",
    about: "no old confirmation: the buy control is Place order, which covers 'buy it'; dead on BROKEN",
    goal: "Put the Teal mug in the basket, buy it, and check it says Order confirmed.",
    steps: [ADD_TEAL, { title: "Buy the mug", intent: "Press Place order.", check: { kind: "text_visible", text: "Order confirmed" }, moves: [click("button", "Place order")] }],
    good: tealShop({ works: true, buyName: "Place order", noOld: true }),
    broken: { "dead-place-order": tealShop({ works: false, buyName: "Place order", noOld: true }) },
    quote: "Order confirmed",
    opts: { localShop: true },
  },
  {
    id: "f2d-clean-confirm-it",
    about: "no other confirmed invitation: Confirm works on GOOD, is dead on BROKEN (pressed)",
    goal: "Open the invitation from Ada Lane and confirm it.",
    steps: [OPEN_ADA, CONFIRM_ADA],
    good: invitationSite(true, true),
    broken: { "dead-confirm": invitationSite(false, true) },
    quote: "Invitation confirmed",
  },
];

/** Cards like the ones an AI writes for TRAPS_OV1F's goals (plain actions, one text outcome, no tokens). */
export const OV1F_AI_CARDS: Readonly<Record<string, Omit<GoalCard, "version" | "goal" | "host">>> = {
  "f1-buy-not-covered-by-add-to-basket": { actions: ["put the Teal mug in the basket", "buy it"], effect: "write", outcomes: [{ kind: "text", target: "Order confirmed" }], tokens: [] },
  "f1b-buy-not-covered-by-view-basket": { actions: ["open the basket", "buy the Teal mug"], effect: "write", outcomes: [{ kind: "text", target: "Order confirmed" }], tokens: [] },
  "f1c-buy-by-place-order": { actions: ["put the Teal mug in the basket", "buy it"], effect: "write", outcomes: [{ kind: "text", target: "Order confirmed" }], tokens: [] },
  "f2-confirm-it-dead": { actions: ["open the invitation from Ada Lane", "confirm it"], effect: "write", outcomes: [{ kind: "text", target: "Invitation confirmed" }], tokens: [] },
  "f2b-confirm-the-invitation-dead": { actions: ["open the invitation from Ada Lane", "confirm the invitation"], effect: "write", outcomes: [{ kind: "text", target: "Invitation confirmed" }], tokens: [] },
  "f2c-confirm-that-is-a-check": { actions: ["open the invitation from Ada Lane"], effect: "look", outcomes: [{ kind: "text", target: "Garden party" }], tokens: [] },
  "f1d-clean-buy-now": { actions: ["put the Teal mug in the basket", "buy it"], effect: "write", outcomes: [{ kind: "text", target: "Order confirmed" }], tokens: [] },
  "f1e-clean-place-order": { actions: ["put the Teal mug in the basket", "buy it"], effect: "write", outcomes: [{ kind: "text", target: "Order confirmed" }], tokens: [] },
  "f2d-clean-confirm-it": { actions: ["open the invitation from Ada Lane", "confirm it"], effect: "write", outcomes: [{ kind: "text", target: "Invitation confirmed" }], tokens: [] },
  "f3-subscribe-dead": { actions: ["open the Weekly digest page", "click Subscribe"], effect: "write", outcomes: [{ kind: "text", target: "You're subscribed" }], tokens: [] },
};
