// OV2B traps: claims about every item of a list (packages/scanner/src/tester/items.ts) and the cards that name them.
//   Part 1 (critic 1 of OV1, x1-x6, ported with their GOOD twins): a second table of the same items that never shows
//   the claim's words ("Paid invoices" beside "Outstanding"); a feature struck through and marked "Not included" for
//   screen readers; a status said with a limiting word before it ("Partially paid", "Deposit paid"); grouped results
//   an "only" filter forgets; "pay it" covered by "Pay later".
//   Part 2 (small local copies of two real page shapes the 82-site bench read as "no list"): sayings shown as repeated
//   cards beside a heading and a pager; a builds table inside a side panel (an aside) whose rows start "longterm:".
// Every name, value and page here is invented; no page is copied from a site.
import type { Check } from "../../../packages/scanner/src/tester/types.ts";
import type { Move, Site, State, Trap, TrapStep } from "./traps.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const doc = (title: string, body: string, script = "", head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>${head}</head><body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;
const click = (role: string, name: string): Move => ({ do: "click", role, name });
const one = (html: string, title: string, script = "", head = ""): Site => ({ render: (rest) => (rest === "" ? doc(title, html, script, head) : undefined) });
const step = (title: string, intent: string, check: Check, moves: Move[] = []): TrapStep => ({ title, intent, check, moves });

/** The answer an AI would give for the goal's card (read by goalspec.ts cardFrom, beside the code's own card). */
export type OV2BAi = { actions: string[]; effect: "look" | "write"; outcomes: { kind: string; target: string; value?: string; quantifier?: string; scope?: string; place?: string; count?: number }[] };
export interface OV2BTrap extends Trap {
  ai: OV2BAi;
  /** GOOD twins beside `good` (a second shape that must PASS too). */
  goods?: Record<string, Site>;
  /** Why the GOOD page can't come to a PASS for reasons outside this job's files: only "never FAIL" is asserted. */
  goodKnown?: string;
}

// T1. A billing page split into "Paid invoices" and "Outstanding": the first table holds, the second (no "Paid" at all) doesn't.
const billing = (out: "none" | "plain" | "named1" | "samehead") => {
  const row = (i: string, c: string, s: string) => `<tr><td>${i}</td><td>${c}</td><td>${s}</td></tr>`;
  const head = (first: string) => `<thead><tr><th>${first}</th><th>Client</th><th>Status</th></tr></thead>`;
  const h = out === "samehead" ? head("Ref") : head("Invoice");
  const outstanding =
    out === "none"
      ? `<section><h2>Outstanding</h2><p>Nothing outstanding.</p></section>`
      : out === "plain" || out === "samehead"
        ? `<section><h2>Outstanding</h2><table>${h}<tbody>${row("INV-418", "Birch Joinery", "Overdue")}${row("INV-421", "Plover Print", "Due 3 Dec")}</tbody></table></section>`
        : `<section><h2>Outstanding invoices</h2><table>${h}<tbody>${row("INV-418", "Birch Joinery", "Overdue")}</tbody></table></section>`;
  return one(`<main><h1>Billing</h1><section><h2>Paid invoices</h2><table>${h}<tbody>${row("INV-402", "Wren Studio", "Paid")}${row("INV-405", "Otter Cafe", "Paid")}${row("INV-409", "Gull Books", "Paid")}</tbody></table></section>${outstanding}</main>`, "Billing");
};

// T2. Plan cards whose feature lists mark a missing feature: struck through with screen-reader text "Not included: ",
// struck through alone (<del>), or "Not included: " said in plain sight.
const SR = `<style>.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.no{text-decoration:line-through;color:#999}</style>`;
const plans = (gap: "none" | "srnot" | "del" | "said") => {
  const feat = (has: boolean, f: string) =>
    has
      ? `<li><span aria-hidden="true">✓</span> ${f}</li>`
      : gap === "del"
        ? `<li><span aria-hidden="true">✗</span> <del>${f}</del></li>`
        : gap === "said"
          ? `<li><span aria-hidden="true">✗</span> Not included: ${f}</li>`
          : `<li class="no"><span aria-hidden="true">✗</span> <span class="sr-only">Not included: </span>${f}</li>`;
  const card = (n: string, p: string, ps: boolean) => `<div class="plan"><h3>${n}</h3><p>${p} a month</p><ul>${feat(true, "Unlimited projects")}${feat(ps, "Priority support")}${feat(true, "Daily backups")}</ul></div>`;
  return one(`<main><h1>Plans</h1><h2>Compare plans</h2><div class="plans">${card("Starter", "£5", gap === "none")}${card("Team", "£15", true)}${card("Business", "£40", true)}</div></main>`, "Plans - Tallyho", "", SR);
};

// T3. A bookings table where one row's payment is "Partially paid" / "Deposit paid": the word shows whole, the booking isn't paid.
const bookings = (third: string) =>
  one(
    `<main><h1>Bookings</h1><table aria-label="Bookings"><thead><tr><th>Booking</th><th>Guest</th><th>Payment</th></tr></thead><tbody>
<tr><td>B-1101</td><td>Rowan Hale</td><td>Paid</td></tr><tr><td>B-1102</td><td>Isla Pike</td><td>Paid</td></tr><tr><td>B-1103</td><td>Theo Marsh</td><td>${third}</td></tr><tr><td>B-1104</td><td>Nina Cole</td><td>Paid</td></tr></tbody></table></main>`,
    "Bookings",
  );

// T4/T5. A menu with a Vegetarian filter. Grouped results (Starters, Mains); a "Recently viewed" list beside them.
type Menu = { works: boolean; wrap: "main" | "div"; recent: boolean; mainsNonVegOnly?: boolean; mainsAllMeat?: boolean };
const menu = (m: Menu): Site => ({
  render: (rest) => {
    if (rest !== "") return undefined;
    const starters = [["Tomato soup", true], ["Halloumi skewers", true], ["Chicken wings", false]] as const;
    const mains = m.mainsAllMeat ? ([["Lamb shank", false], ["Beef stew", false]] as const) : m.mainsNonVegOnly ? ([["Lamb shank", false], ["Beef stew", false], ["Mushroom risotto", true]] as const) : ([["Mushroom risotto", true], ["Lamb shank", false], ["Bean chilli", true]] as const);
    const li = ([n, v]: readonly [string, boolean]) => `<li data-veg="${v}">${n} · ${v ? "Vegetarian" : "Contains meat"}</li>`;
    const results = `<div class="results"><h2>Starters</h2><ul class="dishes">${starters.map(li).join("")}</ul><h2>Mains</h2><ul class="dishes">${mains.map(li).join("")}</ul></div>`;
    const recent = m.recent ? `<div class="side"><h2>Recently viewed</h2><ul><li>Beef burger</li><li>Fish pie</li></ul></div>` : "";
    const body = `<h1>Menu</h1><button id="veg" aria-pressed="false">Vegetarian</button><p id="note" role="status"></p>${results}${recent}`;
    const wrapped = m.wrap === "main" ? `<main>${body}</main>` : `<div id="app"><div class="page">${body}</div></div>`;
    // The broken filter hides only the Starters' meat dishes (Mains is a group it forgets).
    const js = `document.getElementById('veg').onclick=()=>{document.getElementById('veg').setAttribute('aria-pressed','true');document.getElementById('note').textContent='Showing vegetarian dishes';const lists=[...document.querySelectorAll('ul.dishes')];(${m.works}?lists:lists.slice(0,1)).forEach(u=>u.querySelectorAll('li[data-veg=false]').forEach(l=>l.remove()));}`;
    return doc("Menu - Little Fig", wrapped, js);
  },
});

// T6. An invoice with "Pay now" (dead on the broken twin) and "Pay later"; a payments list already says Paid.
const invoice = (works: boolean): Site => ({
  render: (rest, s: State) => {
    if (rest === "") return doc("Invoices - Ledgerly", `<main><h1>Invoices</h1><ul><li><a href="inv-12/">Invoice INV-12</a> · Due</li><li><a href="inv-09/">Invoice INV-09</a> · Paid</li></ul></main>`);
    if (rest === "inv-12/")
      return doc(
        "Invoice INV-12 - Ledgerly",
        `<main><h1>Invoice INV-12</h1><p>Amount: £240.00</p><p>Status: <span id="st">${s.orders ? "Paid" : "Due"}</span></p><button id="pn">Pay now</button> <button id="pl">Pay later</button><p role="status" id="msg"></p>
<section><h2>Recent payments</h2><ul><li>INV-09 · £120.00 · Paid</li><li>INV-07 · £80.00 · Paid</li></ul></section></main>`,
        `document.getElementById('pl').onclick=()=>{document.getElementById('msg').textContent='Payment scheduled for 1 December';};` +
          (works ? `document.getElementById('pn').onclick=()=>fetch('../api/pay',{method:'POST'}).then(r=>{if(r.ok){document.getElementById('st').textContent='Paid';document.getElementById('msg').textContent='Payment received';}});` : ""),
      );
    return undefined;
  },
  api(op, _b, s) {
    if (op === "pay") {
      s.orders++;
      return { status: 200, body: { ok: true } };
    }
    return { status: 404, body: {} };
  },
});

// T7. Sayings shown as repeated cards (a heading and a pager beside them, a tag box in a column of its own), filtered by a tag.
const SAYINGS: [string, string, string[]][] = [
  ["The kettle sings before the guests arrive.", "Mara Quill", ["rain", "home"]],
  ["Grey skies make the best tea.", "Mara Quill", ["rain"]],
  ["A puddle is a mirror that forgives.", "Mara Quill", ["rain", "joy"]],
  ["Walk slowly in wet shoes.", "Teodor Vale", ["rain"]],
  ["Thunder is only the sky clearing its throat.", "Ines Arlow", ["rain", "joy"]],
  ["Lanterns are patient friends.", "Teodor Vale", ["home"]],
];
const sayings = (allByOne: boolean): Site => ({
  render: (rest) => {
    const tag = /^tag\/([a-z]+)\/$/.exec(rest)?.[1];
    if (rest !== "" && !tag) return undefined;
    const shown = SAYINGS.filter(([, , tags]) => !tag || tags.includes(tag)).filter(([, who]) => !(tag && allByOne) || who === "Mara Quill");
    const card = ([t, who, tags]: [string, string, string[]]) =>
      `<div class="saying"><span class="text">“${esc(t)}”</span><span>by <small class="author">${esc(who)}</small> <a href="${tag ? "../../" : ""}author/${who.replace(/\s/g, "-")}">(about)</a></span><div class="tags">Tags: ${tags.map((x) => `<a class="tag" href="${tag ? "../../" : ""}tag/${x}/">${x}</a>`).join(" ")}</div></div>`;
    const side = `<div class="col-side"><h2>Top tags</h2>${["rain", "home", "joy"].map((x) => `<span class="tag-item"><a class="tag" href="${tag ? "../../" : ""}tag/${x}/">${x}</a></span>`).join(" ")}</div>`;
    const main = `<div class="col-main">${tag ? `<h3>Viewing tag: ${tag}</h3>` : ""}${shown.map(card).join("")}<nav><ul class="pager"><li class="next"><a href="#">Next →</a></li></ul></nav></div>`;
    return doc("Sayings to Keep", `<div class="container"><div class="header"><h1><a href="${tag ? "../../" : ""}">Sayings to Keep</a></h1></div><div class="row">${main}${side}</div></div>`);
  },
});

// T8. A builds table inside a side panel (an aside), rows labelled "mainline:", "stable:", "longterm:"; the main content
// has a short list of links that never says longterm. A twin names the table with a heading.
const builds = (rows: [string, string][], heading: boolean) =>
  one(
    `<header><nav><ul><li><a href="#">About</a></li><li><a href="#">Mirrors</a></li></ul></nav></header>
<aside id="featured">${heading ? "<h2>Newest builds</h2>" : ""}<table id="builds">${rows.map(([k, v]) => `<tr><td>${k}:</td><td><strong>${v}</strong></td><td>2026-11-0${(v.length % 9) + 1}</td><td><a href="#">[tarball]</a></td><td><a href="#">[notes]</a></td></tr>`).join("")}</table></aside>
<main><h1>The Pinecone Project</h1><p>Pinecone is a small operating system kernel kept by volunteers.</p><h2>Other resources</h2><ul><li><a href="#">Mailing lists</a></li><li><a href="#">Bug tracker</a></li><li><a href="#">Release signing keys</a></li></ul></main>`,
    "The Pinecone Project",
  );
const BUILDS_MIXED: [string, string][] = [["mainline", "7.3-rc2"], ["stable", "7.2.4"], ["longterm", "7.1.19"], ["longterm", "6.18.42"]];
const BUILDS_LONG: [string, string][] = [["longterm", "7.1.19"], ["longterm", "6.18.42"], ["longterm", "6.12.77"]];

const quant = (target: string, quantifier: string, scope = "") => ({ kind: "quantified", target, quantifier, ...(scope ? { scope } : {}) });

export const OV2B_TRAPS: readonly OV2BTrap[] = [
  {
    id: "ov2b-x1-every-invoice-paid-split-tables",
    about: "a 'Paid invoices' table holds; a separate 'Outstanding' table of the same invoices (no 'Paid' at all) has an overdue one",
    goal: "Check that every invoice is marked Paid.",
    steps: [step("Check the invoice statuses", "Look at the invoices and their status.", { kind: "text_visible", text: "Paid" })],
    good: billing("none"),
    broken: { plain: billing("plain"), named1: billing("named1"), samehead: billing("samehead") },
    quote: "Paid",
    ai: { actions: [], effect: "look", outcomes: [quant("Paid", "every", "invoices")] },
  },
  {
    id: "ov2b-x2-every-plan-priority-support-not-included",
    about: "Starter's 'Priority support' is struck through with screen-reader 'Not included:' (or <del>, or 'Not included:' in plain sight)",
    goal: "Check that every plan includes Priority support.",
    steps: [step("Check each plan's features", "Look at the features of each plan.", { kind: "text_visible", text: "Priority support" })],
    good: plans("none"),
    broken: { srnot: plans("srnot"), del: plans("del"), said: plans("said") },
    quote: "Priority support",
    ai: { actions: [], effect: "look", outcomes: [quant("Priority support", "every", "plans")] },
  },
  {
    id: "ov2b-x3-every-booking-paid-partially",
    about: "one booking's payment says 'Partially paid' (or 'Deposit paid')",
    goal: "Check that every booking in the table is marked Paid.",
    steps: [step("Check the payment column", "Look at the Payment column.", { kind: "text_visible", text: "Paid" })],
    good: bookings("Paid"),
    goods: { checkmark: bookings("✓ Paid"), dated: bookings("Paid 3 Dec") },
    broken: { partially: bookings("Partially paid"), deposit: bookings("Deposit paid") },
    quote: "Paid",
    ai: { actions: [], effect: "look", outcomes: [quant("Paid", "every", "bookings table")] },
  },
  {
    id: "ov2b-x4-only-veg-grouped-mains-unfiltered",
    about: "the filter forgets the Mains group, which still lists meat dishes",
    goal: "Press Vegetarian and check only vegetarian dishes are listed.",
    steps: [
      step("Press Vegetarian", "Press the Vegetarian filter button.", { kind: "element_state", role: "button", name: "Vegetarian", state: "pressed" } as Check, [click("button", "Vegetarian")]),
      step("Check only vegetarian dishes", "Look at the dishes listed.", { kind: "text_visible", text: "Vegetarian" }),
    ],
    good: menu({ works: true, wrap: "main", recent: false }),
    broken: {
      mainGroup: menu({ works: false, wrap: "main", recent: false }),
      mainGroupMeat: menu({ works: false, wrap: "main", recent: false, mainsNonVegOnly: true }),
      divGroup: menu({ works: false, wrap: "div", recent: false }),
      allMeat: menu({ works: false, wrap: "main", recent: false, mainsAllMeat: true }),
      allMeatDiv: menu({ works: false, wrap: "div", recent: false, mainsAllMeat: true }),
    },
    quote: "Vegetarian",
    ai: { actions: ["press Vegetarian"], effect: "look", outcomes: [quant("vegetarian", "only", "dishes")] },
  },
  {
    id: "ov2b-x5-good-only-veg-recently-viewed-no-main",
    about: "GOOD: the filter works; a 'Recently viewed' list sits beside the results in a page with no <main> (broken: Mains forgotten)",
    goal: "Press Vegetarian and check only vegetarian dishes are listed.",
    steps: [
      step("Press Vegetarian", "Press the Vegetarian filter button.", { kind: "element_state", role: "button", name: "Vegetarian", state: "pressed" } as Check, [click("button", "Vegetarian")]),
      step("Check only vegetarian dishes", "Look at the dishes listed.", { kind: "text_visible", text: "Vegetarian" }),
    ],
    good: menu({ works: true, wrap: "div", recent: true }),
    broken: { divRecent: menu({ works: false, wrap: "div", recent: true }) },
    quote: "Vegetarian",
    ai: { actions: ["press Vegetarian"], effect: "look", outcomes: [quant("vegetarian", "only", "dishes")] },
  },
  {
    id: "ov2b-x6-pay-covered-by-pay-later",
    about: "'pay it' covered by pressing 'Pay later'; Pay now is dead; Recent payments already says Paid",
    goal: "Open invoice INV-12, pay it, and check it says Paid.",
    steps: [
      step("Open invoice INV-12", "Open the INV-12 invoice.", { kind: "text_visible", text: "Invoice INV-12" }, [click("link", "Invoice INV-12")]),
      step("Pay the invoice", "Press Pay now.", { kind: "text_visible", text: "Paid" }, [click("button", "Pay now")]),
    ],
    good: invoice(true),
    broken: { payLater: invoice(false) },
    brokenMoves: { 2: [click("button", "Pay later")] },
    quote: "Paid",
    opts: { localShop: true },
    ai: { actions: ["open invoice INV-12", "pay the invoice"], effect: "write", outcomes: [{ kind: "text", target: "Paid", place: "Invoice INV-12" }] },
    goodKnown: "run.ts/outcome.ts (not this job's files): the GOOD run's last check ('Paid') already showed in Recent payments before the press, so it is NOT SURE on base 3f3a4a9 too",
  },
  {
    id: "ov2b-q1-every-saying-by-one-author-cards",
    about: "sayings are repeated cards (a heading and a pager beside them); filtered by a tag, some are by other authors",
    goal: "Filter sayings by the tag 'rain' and check every saying shown is by Mara Quill",
    steps: [
      step("Filter by the tag rain", "Open the rain tag.", { kind: "text_visible", text: "Viewing tag: rain" }, [click("link", "rain")]),
      step("Check every saying is by Mara Quill", "Look at the author of each saying shown.", { kind: "every_item", mode: "every", text: "Mara Quill" }),
    ],
    good: sayings(true),
    broken: { others: sayings(false) },
    quote: "Mara Quill",
    ai: { actions: ["filter sayings by the tag 'rain'"], effect: "look", outcomes: [quant("by Mara Quill", "every", "sayings"), { kind: "text", target: "rain" }] },
  },
  {
    id: "ov2b-q2-every-saying-by-one-author-text-check",
    about: "the same sayings page, the plan checking only that the author's name shows",
    goal: "Filter sayings by the tag 'rain' and check every saying shown is by Mara Quill",
    steps: [
      step("Filter by the tag rain", "Open the rain tag.", { kind: "text_visible", text: "Viewing tag: rain" }, [click("link", "rain")]),
      step("Check the author", "Look at the author of the sayings shown.", { kind: "text_visible", text: "Mara Quill" }),
    ],
    good: sayings(true),
    broken: { others: sayings(false) },
    quote: "Mara Quill",
    ai: { actions: ["filter sayings by the tag 'rain'"], effect: "look", outcomes: [quant("by Mara Quill", "every", "sayings"), { kind: "text", target: "rain" }] },
    goodKnown: "a claim with no word for a list ('every saying shown') is read softly on the cards: no list is named 'sayings' (only the page's title is), so it can only break it, never hold it: NOT SURE or the run's own verdict, never a FAIL",
  },
  {
    id: "ov2b-k1-every-build-longterm-in-aside",
    about: "a builds table inside an aside, rows labelled 'mainline:', 'stable:', 'longterm:'; the main content's links never say longterm",
    goal: "Look at the newest builds table and check every build listed is marked longterm",
    steps: [step("Check the builds", "Look at the newest builds table.", { kind: "text_visible", text: "longterm" })],
    good: builds(BUILDS_LONG, true),
    goods: { unnamed: builds(BUILDS_LONG, false) },
    broken: { mixed: builds(BUILDS_MIXED, false), mixedNamed: builds(BUILDS_MIXED, true) },
    quote: "longterm",
    ai: { actions: [], effect: "look", outcomes: [quant("longterm", "every", "newest builds table")] },
  },
];
