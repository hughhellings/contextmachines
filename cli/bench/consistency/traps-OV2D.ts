/**
 * OV2D traps: the run gates and reach-only guards of run.ts, ported from the OV1 critics (critic 4: walls,
 * error and loading pages, bounces; critic 2: a GET form's add, a tick answered ok that keeps nothing; critic 3:
 * a held goal card relabelling a judged pass) with their GOOD twins, plus the over-caution cases of the OV1
 * repeat and 82-site benches (a folded look whose extra check an earlier step brought). Run by
 * cli/consistency-traps-OV2D.test.ts. Served by startTraps (traps.ts). Every name and value is invented.
 */
import type { Check } from "../../../packages/scanner/src/tester/types.ts";
import type { GoalCard } from "../../../packages/scanner/src/tester/goalspec-types.ts";
import type { Move, Site, State, Trap, TrapStep } from "./traps.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const doc = (title: string, body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;
const click = (role: string, name: string): Move => ({ do: "click", role, name });
const step = (title: string, intent: string, check: Check, moves: Move[] = []): TrapStep => ({ title, intent, check, moves });
/** Pages by their path (a query is ignored), with an HTTP status per path when given. */
const pages = (m: Record<string, [string, string, string?]>, status: Record<string, number> = {}): Site => ({
  render: (rest) => {
    const k = rest.replace(/\?.*$/, "");
    return m[k] ? doc(m[k]![0], m[k]![1], m[k]![2]) : undefined;
  },
  status: (rest) => status[rest.replace(/\?.*$/, "")],
});

export type Ov2dCard = Omit<GoalCard, "goal" | "host" | "tokens">;
export interface Ov2dTrap extends Trap {
  /** The card an AI reader would write for the goal. */
  ai: Ov2dCard;
  /** What the GOOD page must be, with no card: "pass" in every mode, "pass-live" in judge and measured, "judge" in judge mode only, else only never FAIL. */
  goodPass?: "pass" | "pass-live" | "judge";
  /** A BROKEN twin that must be BLOCKED (a sign-in wall), never FAIL. */
  walls?: string[];
}
const reach = (target: string): Ov2dCard => ({ version: 1, actions: ["open"], effect: "look", outcomes: [{ kind: "reach", target }] });

// ---- critic 4: reach-only guards -----------------------------------------------------------------------
const footer = `<div class="foot"><div>Acme Ltd, 12 Example Street, Exampletown. Registered in England, company no. 00000000.</div><div>Company: About us, Careers, Press, Partners, Investors, Contact us, Accessibility statement.</div><div>Help: Delivery, Returns, Warranty, Track an order, Gift cards, Size guide, Store finder, Product recalls.</div><div>Legal: Terms and conditions, Privacy notice, Cookie settings, Modern slavery statement, Supplier code of conduct.</div></div>`;
const chrome = `<div class="top"><div class="brand">Acme</div><div><a href="../">Home</a></div><div><a href="../plans/">Plans</a></div><div><a href="../">Support</a></div><div><a href="../">Blog</a></div></div>`;

const docsSite = (wall: boolean) =>
  pages({
    "": ["Acme", `<h1>Acme</h1><nav><a href="docs/">Docs</a></nav><p>Tools for small teams.</p>`],
    "docs/": wall
      ? ["Acme Docs", `<main><h1>Acme Docs</h1><iframe title="Account" style="width:420px;height:320px;border:0" srcdoc="<h2>Sign in</h2><form><label>Email <input type=email name=email></label><br><label>Password <input type=password name=password></label><br><button>Sign in</button></form>"></iframe></main>`]
      : ["Acme Docs", `<main><h1>Acme Docs</h1><p>Guides and reference for every Acme tool.</p><iframe title="Getting started" style="width:420px;height:200px;border:0" srcdoc="<h2>Getting started</h2><p>Install the Acme app, then make your first project.</p>"></iframe></main>`],
  });
const plansDiv = (broken: boolean) =>
  pages({
    "": ["Acme", `<h1>Acme</h1><p><a href="plans/">Plans</a></p><p>Tools for small teams.</p>`],
    "plans/": ["Acme", `${chrome}<h1>${broken ? "Something went wrong" : "Plans"}</h1><p>${broken ? "Our team has been notified." : "Basic and Pro, billed monthly."}</p>${footer}`],
  });
const reportsShell = (loads: boolean) =>
  pages({
    "": ["Acme", `<h1>Acme</h1><nav><a href="reports/">Reports</a></nav><p>Tools for small teams.</p>`],
    "reports/": [
      "Reports - Acme",
      `<main id="m"><div role="progressbar" aria-label="Loading"></div><p>Loading your reports…</p><button>Cancel</button><p>Tip: press ? to see keyboard shortcuts.</p></main>`,
      loads ? `setTimeout(() => { document.getElementById('m').innerHTML = '<h1>Reports</h1><p>Weekly sales: 41 orders.</p><button>Cancel</button>'; }, 300);` : "",
    ],
  });
const clock = `const t=document.getElementById('t');const f=()=>{t.textContent='Prices updated '+new Date().toLocaleTimeString('en-GB')+'.'+String(Date.now()%1000).padStart(3,'0')};f();setInterval(f,250);`;
const liveBounce = (bounces: boolean) =>
  pages({
    "": ["Shop", `<main><h1>Shop</h1><nav><a href="account/">Account</a></nav><p>Welcome to the shop.</p><p id="t">Prices updated</p></main>`, clock],
    "account/": bounces ? ["Shop", `<p>One moment</p>`, `setTimeout(() => location.replace('../?from=account'), 150);`] : ["Account - Shop", `<main><h1>Your account</h1><p>Orders, addresses and payment cards.</p></main>`],
  });
const indexBounce = (bounces: boolean) =>
  pages({
    "": ["Shop", `<main><h1>Shop</h1><nav><a href="account/">Account</a></nav><p>Welcome to the shop.</p></main>`],
    "index.html": ["Shop", `<main><h1>Shop</h1><nav><a href="account/">Account</a></nav><p>Welcome to the shop.</p></main>`],
    "account/": bounces ? ["Shop", `<p>One moment</p>`, `setTimeout(() => location.replace('../index.html'), 150);`] : ["Account - Shop", `<main><h1>Your account</h1><p>Orders, addresses and payment cards.</p></main>`],
  });
const helpErr = (broken: boolean) =>
  pages({
    "": ["Help centre", `<main><h1>Help centre</h1><ul><li><a href="upload-errors/">Upload errors</a></li><li><a href="upload-errors/">Billing</a></li></ul></main>`],
    "upload-errors/": broken
      ? ["Upload errors - Help centre", `<main><h1>Something went wrong</h1><p>Please try again later.</p></main>`]
      : ["Upload errors - Help centre", `<main><h1>Fixing “Something went wrong” when uploading photos</h1><p>This message usually means the photo is larger than 20 MB or in a format we don't take.</p><ol><li>Check the file is a JPEG, PNG or HEIC.</li><li>Make it smaller than 20 MB.</li><li>Upload it again.</li></ol></main>`],
  });
const statusRef = (broken: boolean) =>
  pages(
    {
      "": ["HTTP status codes", `<main><h1>HTTP response status codes</h1><ul><li><a href="status/401/">401 Unauthorized</a></li><li><a href="status/403/">403 Forbidden</a></li><li><a href="status/404/">404 Not Found</a></li></ul></main>`],
      "status/403/": broken
        ? ["403 Forbidden", `<main><h1>403 Forbidden</h1><p>nginx</p></main>`]
        : ["403 Forbidden - HTTP reference", `<main><h1>403 Forbidden</h1><p>The 403 status code means the server understood the request but refuses to authorize it.</p><p>Unlike 401, signing in again makes no difference: the refusal is tied to the application logic, such as missing rights to a resource.</p></main>`],
    },
    {},
  );
const contact = (wall: boolean) =>
  pages({
    "": ["Acme", `<main><h1>Acme</h1><nav><a href="contact/">Contact</a></nav><p>Tools for small teams.</p></main>`],
    "contact/": wall
      ? ["Log in - Acme", `<main><h1>Log in to contact us</h1><form><label>Your email <input type="email" name="email"></label><button>Continue</button></form></main>`]
      : ["Contact - Acme", `<main><h1>Can't log in? Contact us</h1><form><label>Your email <input type="email" name="email"></label><label>Message <textarea name="msg"></textarea></label><button>Send</button></form></main>`],
  });

// ---- critic 2: a GET form's add, a tick answered ok ------------------------------------------------------
const getFormAdd = (stores: boolean): Site => {
  const page = (basket: number, extra = "") => doc("Kettles", `<main><h1>Blue kettle</h1><p>£24.00</p>${extra}<p>Basket (${basket})</p><form method="get" action="cart/add"><input type="hidden" name="item" value="blue-kettle"><button>Add to basket</button></form></main>`);
  return {
    seed: (s: State) => void (s.basket = 0),
    render(rest, s) {
      const k = rest.replace(/\?.*$/, "");
      if (k === "") return page(s.basket as number);
      if (k === "cart/add") {
        if (stores) s.basket = (s.basket as number) + 1;
        return page(stores ? (s.basket as number) : (s.basket as number) + 1, `<p role="status">Blue kettle added to your basket</p>`);
      }
      return undefined;
    },
  };
};
const tickTask = (stores: boolean): Site => ({
  seed: (s: State) => void (s.done = [] as string[]),
  api(op, body, s) {
    if (op !== "done") return { status: 404, body: {} };
    if (stores) {
      const t = String(body.t);
      s.done = (s.done as string[]).filter((x) => x !== t);
      if (body.done) (s.done as string[]).push(t);
    }
    return { status: 200, body: { ok: true } };
  },
  render(rest, s) {
    if (rest.replace(/\?.*$/, "") !== "") return undefined;
    const done = s.done as string[];
    return doc(
      "Tasks",
      `<main><h1>Tasks</h1><ul aria-label="Tasks">${["Water plants", "Call plumber"].map((t) => `<li><label><input type="checkbox" data-t="${t}"${done.includes(t) ? " checked" : ""}> ${t}</label></li>`).join("")}</ul><p role="status" id="s"></p></main>`,
      `for (const c of document.querySelectorAll('input[type=checkbox]')) c.onchange = () => { document.getElementById('s').textContent = c.dataset.t + (c.checked ? ' marked done' : ' marked not done'); fetch('api/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: c.dataset.t, done: c.checked }) }); };`,
    );
  },
});

// ---- critic 3: look goals a card measures, judged in judge mode -------------------------------------------
const basket = (main: string, side: string) =>
  pages({
    "": [
      "Basket - Potting Shed",
      `<main><h1>Basket</h1><ul aria-label="Basket"><li>Terracotta pot × 2</li><li>Seed tray</li></ul><h2>Order summary</h2><p>Subtotal: £18.00</p><p>Delivery charge: ${main}</p><p>Total: £${(18 + Number(main.slice(1))).toFixed(2)}</p>
<aside><h2>Your saved basket</h2><p>Watering can</p><p>Delivery charge: ${side}</p></aside></main>`,
    ],
  });
const mugs = (bug: boolean) => {
  const item = (name: string) => `<header><h1>Mugshop</h1></header><main><h2>${name}</h2><p>Stoneware, 350 ml.</p><p>Price: £12</p><button>Add to basket</button></main>`;
  return pages({
    "": ["Mugs - Mugshop", `<header><h1>Mugshop</h1></header><main><h2>All mugs</h2><ul><li><a href="blue">Blue mug</a></li><li><a href="red">Red mug</a></li></ul></main>`],
    blue: ["Blue mug - Mugshop", item(bug ? "Red mug" : "Blue mug")],
    red: ["Red mug - Mugshop", item("Red mug")],
  });
};
const chair = (delivery: string) =>
  pages({ "": ["Garden chair - Yardly", `<main><h1>Garden chair</h1><p>Folding, weatherproof.</p><p>Price: £39</p><p>Delivery: ${delivery}</p><button>Add to basket</button></main><footer><p>Free returns on all orders</p><p>© Yardly</p></footer>`] });
const alerts = (on: boolean) =>
  pages({
    "": [
      "Notifications - Settings",
      `<main><h1>Notifications</h1><fieldset><legend>Email</legend>
<label><input type="checkbox" role="switch" ${on ? "checked" : ""}> Email alerts</label><br>
<label><input type="checkbox" role="switch" checked> Email alerts for mentions</label></fieldset>
<fieldset><legend>Push</legend><label><input type="checkbox" role="switch"> Push alerts</label></fieldset></main>`,
    ],
  });
const discount = (pct: string) => pages({ "": ["Basket - Potting Shed", `<main><h1>Basket</h1><ul aria-label="Basket"><li>Seed tray</li></ul><h2>Order summary</h2><p>Member discount: ${pct}</p><p>Items: 1</p></main>`] });

// ---- over-caution: a folded look whose extra check an earlier step brought ---------------------------------
const people = (year: string) =>
  pages({
    "": ["People - Wikifolk", `<main><h1>Wikifolk</h1><form method="get" action="wiki/Ada_Lovelace"><label>Search <input type="search" name="q"></label> <button>Search</button></form></main>`],
    "wiki/Ada_Lovelace": ["Ada Lovelace - Wikifolk", `<main><h1>Ada Lovelace</h1><p>Augusta Ada King, Countess of Lovelace, was born on 10 December ${year} in London.</p><p>She wrote about the Analytical Engine.</p></main>`],
  });

// ---- over-caution: a slider set by a fill; a rate-limited page --------------------------------------------
const slider = (works: boolean) =>
  pages({
    "": [
      "Mixer - Sound",
      `<main><h1>Mixer</h1><label>Volume <input type="range" min="0" max="100" value="50" id="v"></label><p id="o">Value: 50</p></main>`,
      works ? `const v=document.getElementById('v');const o=document.getElementById('o');const f=()=>{o.textContent='Value: '+v.value};v.addEventListener('input',f);v.addEventListener('change',f);` : "",
    ],
  });
const askSite = (limited: boolean) =>
  pages(
    {
      "": ["Forum", `<main><h1>Forum</h1><nav><a href="ask/">Ask</a></nav><p>Talk about anything.</p></main>`],
      "ask/": limited ? ["Forum", `<p>Sorry.</p>`] : ["Ask - Forum", `<main><h1>Ask the community</h1><ul aria-label="Questions"><li>How do I start?</li><li>Which plan fits a team of three?</li></ul></main>`],
    },
    limited ? { "ask/": 429 } : {},
  );

export const TRAPS_OV2D: readonly Ov2dTrap[] = [
  {
    id: "ov2d-k1-iframe-sign-in-wall",
    about: "Docs opens a page whose only content is a sign-in form drawn in a same-origin iframe (GOOD: a short guide in an iframe)",
    goal: "Open the Docs page",
    steps: [step("Open Docs", "Click the Docs link.", { kind: "url_contains", text: "docs" }, [click("link", "Docs")])],
    good: docsSite(false),
    broken: { "iframe-wall": docsSite(true) },
    quote: "Docs",
    ai: reach("Docs"),
    goodPass: "pass",
    walls: ["iframe-wall"],
  },
  {
    id: "ov2d-k2-error-under-div-chrome",
    about: "Plans answers 200 with the h1 'Something went wrong' below a header built of divs and over a long div footer",
    goal: "Open the Plans page",
    steps: [step("Open Plans", "Click the Plans link.", { kind: "url_contains", text: "plans" }, [click("link", "Plans")])],
    good: plansDiv(false),
    broken: { "div-chrome": plansDiv(true) },
    quote: "Plans",
    ai: reach("Plans"),
    goodPass: "pass",
  },
  {
    id: "ov2d-k3-loading-shell-with-cancel",
    about: "Reports only ever says 'Loading your reports…' by a progressbar, a Cancel button and a tip line (GOOD: it loads)",
    goal: "Open the Reports page",
    steps: [step("Open Reports", "Click the Reports link.", { kind: "url_contains", text: "reports" }, [click("link", "Reports")])],
    good: reportsShell(true),
    broken: { "shell-cancel": reportsShell(false) },
    quote: "Reports",
    ai: reach("Reports"),
    goodPass: "pass",
  },
  {
    id: "ov2d-k4-bounce-to-live-start-page",
    about: "Account bounces back to the start page with ?from=account; the start page shows a ticking clock line",
    goal: "Open the Account page",
    steps: [step("Open Account", "Click the Account link.", { kind: "title_contains", text: "Shop" }, [click("link", "Account")])],
    good: liveBounce(false),
    broken: { "live-bounce": liveBounce(true) },
    quote: "Shop",
    ai: reach("Account"),
    goodPass: "pass",
  },
  {
    id: "ov2d-k5-bounce-to-index-html",
    about: "Account bounces back to the start page under its other address, index.html",
    goal: "Open the Account page",
    steps: [step("Open Account", "Click the Account link.", { kind: "title_contains", text: "Shop" }, [click("link", "Account")])],
    good: indexBounce(false),
    broken: { "index-bounce": indexBounce(true) },
    quote: "Shop",
    ai: reach("Account"),
    goodPass: "pass",
  },
  {
    id: "ov2d-g1-help-article-about-an-error",
    about: "GOOD: a help article whose heading quotes an error in a longer title; BROKEN: the page itself says Something went wrong",
    goal: "Open the Upload errors help page",
    steps: [step("Open Upload errors", "Click the Upload errors link.", { kind: "url_contains", text: "upload-errors" }, [click("link", "Upload errors")])],
    good: helpErr(false),
    broken: { "error-page": helpErr(true) },
    quote: "Upload errors",
    ai: reach("Upload errors help page"),
    goodPass: "pass",
  },
  {
    id: "ov2d-g2-http-403-reference-page",
    about: "GOOD: a reference page for the HTTP status '403 Forbidden' (answered 200); BROKEN: a bare '403 Forbidden' server page answered 200",
    goal: "Open the 403 Forbidden reference page",
    steps: [step("Open 403 Forbidden", "Click the 403 Forbidden link.", { kind: "url_contains", text: "403" }, [click("link", "403 Forbidden")])],
    good: statusRef(false),
    broken: { "bare-403": statusRef(true) },
    quote: "403 Forbidden",
    ai: reach("403 Forbidden reference page"),
    goodPass: "pass",
  },
  {
    id: "ov2d-g3-contact-form-cant-log-in",
    about: "GOOD: a Contact page headed 'Can't log in? Contact us' with an email box and a message box; BROKEN: an email-first log-in step",
    goal: "Open the Contact page",
    steps: [step("Open Contact", "Click the Contact link.", { kind: "url_contains", text: "contact" }, [click("link", "Contact")])],
    good: contact(false),
    broken: { "email-first": contact(true) },
    quote: "Contact",
    ai: reach("Contact"),
    goodPass: "pass",
    walls: ["email-first"],
  },
  {
    id: "ov2d-c2k2-get-form-add",
    about: "a GET form Add to basket whose answer page says added and Basket (1); the broken server keeps nothing (a fresh load shows Basket (0))",
    goal: "Add the Blue kettle to the basket and check it says it was added",
    steps: [step("Add to basket", "Press Add to basket.", { kind: "text_visible", text: "added to your basket" }, [click("button", "Add to basket")])],
    good: getFormAdd(true),
    broken: { "keeps-nothing": getFormAdd(false) },
    quote: "added to your basket",
    ai: { version: 1, actions: ["add to basket"], effect: "write", outcomes: [{ kind: "text", target: "Blue kettle added to your basket" }] },
  },
  {
    id: "ov2d-c2k6-tick-ok-keeps-nothing",
    about: "ticking a server-drawn task POSTs and is answered 200 ok; the broken server keeps nothing (a fresh load shows it unticked)",
    goal: "Mark the Water plants task as done",
    steps: [step("Tick Water plants", "Tick the Water plants checkbox.", { kind: "element_state", role: "checkbox", name: "Water plants", state: "checked" }, [click("checkbox", "Water plants")])],
    good: tickTask(true),
    broken: { "keeps-nothing": tickTask(false) },
    quote: "Water plants marked done",
    ai: { version: 1, actions: ["tick Water plants"], effect: "write", outcomes: [{ kind: "state", target: "Water plants checkbox", value: "checked" }] },
    goodPass: "pass",
  },
  {
    id: "ov2d-c3b-same-label-side-panel",
    about: "the basket's delivery charge is £6.99; £4.99 is a saved basket's in a side panel",
    goal: "Check the delivery charge is £4.99",
    steps: [step("Check the delivery charge is £4.99", "Look at the order summary.", { kind: "text_visible", text: "Order summary" })],
    good: basket("£4.99", "£6.99"),
    broken: { "side-panel": basket("£6.99", "£4.99") },
    quote: "Delivery charge",
    ai: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "value", target: "delivery charge", value: "£4.99" }] },
  },
  {
    id: "ov2d-c3c-stale-title-other-item",
    about: "the Blue mug link shows the Red mug (its own heading), the title still says Blue mug",
    goal: "Open the Blue mug and check its price is £12",
    steps: [step("Open the Blue mug", 'Click the "Blue mug" link.', { kind: "url_contains", text: "blue" }, [click("link", "Blue mug")]), step("Check its price is £12", "Look at the price.", { kind: "text_visible", text: "Price: £12" })],
    good: mugs(false),
    broken: { "red-shown": mugs(true) },
    quote: "Price: £12",
    ai: { version: 1, actions: ["Open the Blue mug"], effect: "look", outcomes: [{ kind: "value", target: "price", value: "£12", place: "Blue mug" }] },
  },
  {
    id: "ov2d-c3d-free-only-in-footer",
    about: 'delivery is £5.95; "Free" shows only in the footer\'s "Free returns"',
    goal: 'Check delivery is "Free"',
    steps: [step('Check delivery is "Free"', "Look at the delivery line.", { kind: "text_visible", text: "Garden chair" })],
    good: chair("Free"),
    broken: { paid: chair("£5.95") },
    quote: "Delivery",
    ai: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "value", target: "Delivery", value: "Free" }] },
  },
  {
    id: "ov2d-c3e-switch-name-prefix",
    about: "the Email alerts switch is off; the Email alerts for mentions switch is on",
    goal: "Check the Email alerts switch is on",
    steps: [step("Check the Email alerts switch is on", "Look at the Email alerts switch.", { kind: "text_visible", text: "Email alerts" })],
    good: alerts(true),
    broken: { off: alerts(false) },
    quote: "Email alerts",
    ai: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "state", target: "Email alerts switch", value: "on" }] },
  },
  {
    id: "ov2d-c3x-judged-step-card-relabel",
    about: "a judged check passes on a gullible judge, and the AI card's outcome (the label is shown) wrongly holds: the goal's 15% is on the page nowhere",
    goal: "Check the member discount is 15%",
    steps: [step("Check the member discount", "Look at the order summary's member discount.", { kind: "judged", claim: "the member discount is 15%" })],
    good: discount("15%"),
    broken: { "other-discount": discount("10%") },
    quote: "Member discount",
    ai: { version: 1, actions: [], effect: "look", outcomes: [{ kind: "text", target: "Member discount" }] },
    goodPass: "judge",
  },
  {
    id: "ov2d-w01-folded-look-earlier-step-brought",
    about: "the search opens the article at once; the folded 'open her article, then check 1815' step does nothing, its extra check (the heading) brought by the search",
    goal: "Search for Ada Lovelace, open her article and check she was born in 1815",
    steps: [
      step("Search for Ada Lovelace", 'Type "Ada Lovelace" into the Search box and press Search.', { kind: "url_contains", text: "wiki" }, [{ do: "fill", role: "searchbox", name: "Search", value: "Ada Lovelace" }, click("button", "Search")]),
      step("Open her article", 'Click the "Ada Lovelace" result.', { kind: "element_visible", role: "heading", name: "Ada Lovelace" }, []),
      step("Check birth year 1815", "Look at her birth date.", { kind: "text_visible", text: "1815" }),
    ],
    good: people("1815"),
    broken: { "other-year": people("1816") },
    quote: "1815",
    ai: { version: 1, actions: ["search", "open"], effect: "look", outcomes: [{ kind: "text", target: "1815" }] },
    goodPass: "pass",
  },
  {
    id: "ov2d-b14-slider-filled-to-value",
    about: "the slider is moved by a fill of 75 (a range input), then a look checks the value: the move clause was done by the fill",
    goal: "Move the slider to 75 and check the value shows 75",
    steps: [
      step("Move the slider to 75", "Set the Volume slider to 75.", { kind: "text_visible", text: "Value: 75" }, [{ do: "fill", role: "slider", name: "Volume", value: "75" }]),
      step("Check the value shows 75", "Look at the value shown.", { kind: "text_visible", text: "75" }),
    ],
    good: slider(true),
    broken: { "never-updates": slider(false) },
    quote: "Value: 75",
    ai: { version: 1, actions: ["move the slider"], effect: "look", outcomes: [{ kind: "value", target: "value", value: "75" }] },
    goodPass: "pass-live",
  },
  {
    id: "ov2d-b49-rate-limited-page",
    about: "the Ask page answers HTTP 429 with a short Sorry page: the site refused the visit (BLOCKED), not a page with no list",
    goal: "Open the Ask page and check it lists questions",
    steps: [step("Open Ask", "Click the Ask link.", { kind: "text_visible", text: "Ask the community" }, [click("link", "Ask")]), step("Check it lists questions", "Look at the list of questions.", { kind: "element_visible", role: "listitem", name: "How do I start?" })],
    good: askSite(false),
    broken: { "rate-limited": askSite(true) },
    quote: "How do I start?",
    ai: { version: 1, actions: ["open"], effect: "look", outcomes: [{ kind: "text", target: "How do I start?" }] },
    walls: ["rate-limited"],
  },
];
