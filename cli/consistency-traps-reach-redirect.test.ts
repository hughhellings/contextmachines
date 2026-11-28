// A link followed on (a script redirect) to a page whose name only a small heading gives, checked two ways by the planner: by the
// address (url_contains) or by the heading (element_visible). The same end page must give the same verdict and the
// same kind of pass either way (packages/scanner/src/tester/run.ts reachVerdict). Each loosening beside its trap:
//   - errorLine: a page that only names errors in an example or a list ("(e.g. Billing, Delivery, Client Error,
//     Server Error)") isn't failing; a page that says it failed, with a list beside it, still is (unlisted);
//   - goalAsksToCheck: "check you end up on the X page" asks only which page is open (onPagePlace); with content
//     after the place it still asks to check the page;
//   - reachWordingProblem: such a goal stands only on a goal card whose reach is held, measured and found by a
//     heading naming it (CardGate.byName);
//   - real runs (no AI) on invented pages: the good page PASSes measured with either plan; a server error, an error
//     heading, a bounce back, a welcome page, a sibling's page or "Something went wrong" under the right address
//     never PASS;
//   - reachProblemOn: on a reach goal the heading plan reads the same guards (error line, server error, a bounce back
//     showing what the start page showed) as the address plan; the good page still PASSes;
//   - judgedReachProblem: a judge's holds never overrules a reach goal's measured miss on a bounce or error page, nor
//     unless a quote names the place; a judge quoting the heading of the right page at another address still passes.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-reach-redirect.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { cardGate, reachByName } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { claimOutside, errorAsked, errorLine, goalAsksToCheck, judgedReachProblem, quoteNamesPlace, reachGoalPlaces, reachProblem, onPagePlace, REACHED_NOTHING_NAMED, REACHED_UNNAMED, reachVerdict, reachWordingPlaces, reachWordingProblem, runTest, unlisted, verifyClauses, type ReachFacts } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, type Site, type TrapServer } from "./bench/consistency/traps.ts";

const GOAL = "Click the hours link to follow it on and check you end up on the Opening Hours page";
const ABOUT = "The Pinecrest help desk sorts every call it takes by kind (e.g. Billing, Delivery, Client Error, Server Error). The times we answer are below.";
const LINES = ["Opening Hours", ABOUT, "This week:", "Mon 9 to 5", "Tue 9 to 5", "Sat closed"];

describe("errorLine: words that only name errors in an example or a list (unlisted)", () => {
  it("a page about status codes isn't an error page", () => {
    assert.equal(errorLine(LINES, { heading: "" }), undefined);
    assert.equal(errorLine(LINES, { heading: "Opening Hours" }), undefined);
    assert.equal(errorLine(["Help", "We explain errors such as server error, bad gateway and timeouts.", "More help below."]), undefined);
    assert.equal(errorLine(["Glossary", "Kinds of failure (e.g. server error, bad gateway, service unavailable) and what they mean."]), undefined);
    assert.equal(errorLine(["Glossary", "We sort calls by kind (Billing, Delivery, Server Error) and answer each in a day."]), undefined);
    assert.equal(unlisted(ABOUT).includes("Server Error"), false);
  });
  it("twins: a page that says it failed still does, a list beside it or not", () => {
    assert.equal(errorLine(["Something went wrong (error 500)."]), "Something went wrong (error 500).");
    assert.equal(errorLine(["Server error", ...LINES.slice(1)], { heading: "Server error" }), "Server error");
    assert.equal(errorLine(["Pricing", "Sorry, a server error occurred right now (502, 503, 504)"]), "Sorry, a server error occurred right now (502, 503, 504)");
    assert.equal(errorLine(["Sorry, something went wrong. Features such as search, cart and login are off."]), "Sorry, something went wrong. Features such as search, cart and login are off.");
    assert.equal(errorLine(["Internal Server Error", "The server hit a problem."]), "Internal Server Error");
    // "including" with no list after it is no list.
    assert.equal(errorLine(["Something went wrong, including your last order."]), "Something went wrong, including your last order.");
    // A bracket of errors alone, with no example word, is read: it may be the error itself (the safe side).
    assert.equal(errorLine(["Glossary", "Kinds of failure (server error, bad gateway, service unavailable) and what they mean."]), "Kinds of failure (server error, bad gateway, service unavailable) and what they mean.");
    // A line that is only a list stays as it is.
    assert.equal(unlisted("(server error, bad gateway, timeout)"), "(server error, bad gateway, timeout)");
  });
});

describe("goalAsksToCheck: which page is open (onPagePlace)", () => {
  it("'end up on', 'arrive at', 'get to', 'are on' a page with no content words: only a reach", () => {
    for (const g of [GOAL, "Click Help and check you arrive at the help page", "Check you get to the contact page", "Verify you are on the checkout page", "Make sure you end up at the login screen"]) {
      assert.equal(goalAsksToCheck(g), false, g);
      assert.equal(reachWordingPlaces(g).length, 1, g);
    }
    assert.deepEqual(reachWordingPlaces(GOAL), ["the Opening Hours page"]);
    assert.deepEqual(onPagePlace("check you end up on the Opening Hours page"), { place: "the Opening Hours page" });
  });
  it("twins: content after the place, or another clause, still asks to check the page", () => {
    for (const g of [
      "Add Dune to the cart and check you end up on the cart page and it lists Dune",
      "Check you are on the checkout page showing £20",
      "Click Orders and check you land on the orders page with 3 orders",
      "Check you end up on the cart page with 2 items",
      "Check you end up on the Pro plan page, then check the price is £20",
      "Make sure you arrive at the results page that lists every hotel",
    ])
      assert.equal(goalAsksToCheck(g), true, g);
    assert.deepEqual(verifyClauses("Add Dune to the cart and check you end up on the cart page and it lists Dune"), ["check it lists Dune"]);
    assert.equal(onPagePlace("check you land on the orders page with 3 orders").dirty, true);
    // An item, not a person: "it is on the sale page" is about what a page shows.
    assert.equal(onPagePlace("check it is on the sale page").place, undefined);
    assert.equal(goalAsksToCheck("Add the lamp and check it is on the sale page"), true);
  });
});

describe("reachWordingProblem: 'end up on' stands only on a card's reach held, measured and found by a heading", () => {
  it("NOT SURE with no card, an unmeasured card, a card not held, or a hold not by a heading", () => {
    const f = { title: "Pinecrest Desk", heading: "Opening Hours" };
    assert.match(reachWordingProblem(GOAL, { hasCard: false, ...f }) ?? "", /no goal card/);
    assert.match(reachWordingProblem(GOAL, { hasCard: true, card: "unmeasured", ...f }) ?? "", /doesn't name it/);
    assert.match(reachWordingProblem(GOAL, { hasCard: true, card: "not_held", ...f }) ?? "", /doesn't name it/);
    assert.match(reachWordingProblem(GOAL, { hasCard: true, card: "held", measured: false, byName: true, ...f }) ?? "", /isn't measured there/);
    assert.match(reachWordingProblem(GOAL, { hasCard: true, card: "held", measured: true, byName: false, ...f }) ?? "", /isn't measured there/);
    assert.equal(reachWordingProblem(GOAL, { hasCard: true, card: "held", measured: true, byName: true, ...f }), undefined);
  });
  it("the 'can get to' wordings are as before: a held card stands", () => {
    assert.equal(reachWordingProblem("Check you can get to the downloads page", { hasCard: true, card: "held", title: "Docs", heading: "Docs" }), undefined);
  });
});

describe("review traps: the error is the bracket, the place is plain, the card checked the page", () => {
  it("errorLine: a bracket or list that is the error itself, or a line that says it failed now, still flags", () => {
    for (const l of [
      "Error (500, Internal Server Error, request abc)",
      "Oops (Server error, 502, try again)",
      "Sorry (Internal Server Error, Bad Gateway, Timeout)",
      "Error: request failed (Internal Server Error, code 500, req 9)",
      "Your request failed (i.e. 500 Internal Server Error)",
      "Oops (internal server error, code 500, please retry)",
      "Checkout is unavailable, including: server error, timeout",
      "We hit a problem, such as a server error, a timeout or a lost connection, right now.",
      "Your order (e.g. 500 Internal Server Error) could not be placed",
    ])
      assert.equal(errorLine([l]), l, l);
    // Twins: the same list words on a page about kinds of call still read clean.
    assert.equal(errorLine(["Opening Hours", "Calls are sorted (e.g. Billing, Delivery, Server Error) by the desk."]), undefined);
    assert.equal(errorLine(["Opening Hours", "We answer questions such as billing, delivery, server error and refunds."]), undefined);
  });
  it("goalAsksToCheck: a plain 'lands on' with a new action or an address clause after it, or a place with other words, as before", () => {
    for (const g of [
      "Click Pricing, check you land on the pricing page, then click Buy",
      "Click Login and check the user lands on the sign in screen",
      "Click Login and check you land on the Log in page",
      "Click Shop and check you land on the Shop All page",
      "Click New and check you land on the What's New page",
      "Click Docs and check you land on the docs page and that the URL contains /docs",
      "Click Pricing and check you end up on the pricing page, then click Buy",
    ])
      assert.equal(goalAsksToCheck(g), false, g);
    // Twins: content after the place, said in its own words, still asks to check the page.
    for (const g of [
      "Click Orders and check you land on the orders page with 3 orders",
      "Check you end up on the cart page, then the total is £5",
      "Check you end up on the 404 page",
      "Check you end up on the Shop All page",
    ])
      assert.equal(goalAsksToCheck(g), true, g);
  });
  it("claimOf reads 'which page is open' as goalAsksToCheck does: content after the place is a claim", () => {
    assert.deepEqual(verifyClauses("Check you are on the checkout page showing £20"), ["Check you are on the checkout page showing £20"]);
    assert.deepEqual(verifyClauses("Verify you are on the checkout page"), []);
    assert.deepEqual(verifyClauses(GOAL), []);
  });
  it("reachVerdict: a held, measured card that also checked the page passes measured on 'end up on', as a heading plan does", () => {
    const g = "Add the Brass Lamp to the cart, check you end up on the cart page";
    const page: ReachFacts = { start: "http://x.test/shop", end: "http://x.test/cart", title: "Pinecrest Shop", heading: "Your cart", text: 300, mainLines: ["Your cart", "Brass Lamp £12"], status: 200, pressed: ["Add to cart"] };
    const mixed = { has: true, status: "held" as const, held: "the page reached is \"cart page\"; it shows \"Brass Lamp\"", byName: false, checksPage: true };
    assert.deepEqual(reachVerdict(page, mixed, g, { holds: false }).verdict, "measured");
    assert.equal(reachVerdict(page, { has: false }, g, { holds: false }).verdict, "not_sure");
    assert.equal(reachVerdict(page, { has: true, status: "not_held", checksPage: true } as never, g, { holds: false }).verdict, "not_sure");
    assert.equal(reachVerdict(page, { has: true, status: "unmeasured", checksPage: true } as never, g, { holds: false }).verdict, "not_sure");
    assert.equal(reachVerdict({ ...page, status: 500 }, mixed, g, { holds: false }).verdict, "not_sure");
  });
});

describe("reachByName: a heading names the reach, in both readings", () => {
  const fact = (how: "heading" | "item" | "title" | "anchor" | "tab", extra: Record<string, unknown> = {}) => ({ scope: "none" as const, reach: { found: true, how, heading: "opening hours", title: "pinecrest desk", ...extra } });
  it("heading or item: by name; title, anchor, tab or a split: never", () => {
    assert.equal(reachByName({ outcomes: [fact("heading")] } as never, 0), true);
    assert.equal(reachByName({ outcomes: [fact("item")] } as never, 0), true);
    for (const how of ["title", "anchor", "tab"] as const) assert.equal(reachByName({ outcomes: [fact(how)] } as never, 0), false, how);
    assert.equal(reachByName({ outcomes: [{ scope: "none", reach: { found: false, split: true, heading: "x", title: "y" } }] } as never, 0), false);
    // The tree disagrees (found by the title only there), or couldn't be read: not by name.
    assert.equal(reachByName({ outcomes: [fact("heading")], tree: { ok: true, outcomes: [{ reach: { found: true, how: "title", heading: "", title: "opening hours" } }] } } as never, 0), false);
    // The tree was read but read no reach for it: only the DOM's reading isn't both readings.
    assert.equal(reachByName({ outcomes: [fact("heading")], tree: { ok: true, outcomes: [{}] } } as never, 0), false);
    assert.equal(reachByName({ outcomes: [fact("heading")], tree: { ok: true, outcomes: [] } } as never, 0), false);
    assert.equal(reachByName({ outcomes: [fact("heading")], tree: { ok: true, outcomes: [{ reach: { found: true, how: "heading", heading: "opening hours", title: "" } }] } } as never, 0), true);
    assert.equal(reachByName({ outcomes: [fact("heading")], tree: { ok: false, outcomes: [] } } as never, 0), false);
  });
  it("cardGate marks byName only on a measured hold of reaches alone", () => {
    const card: GoalCard = { version: 1, goal: GOAL, host: "localhost", actions: [], effect: "look", outcomes: [{ kind: "reach", target: "Opening Hours page" }], tokens: [] };
    const base = { card, start: undefined, beforeLast: undefined, actionsDone: 0, write: false, keptProof: false, downloaded: false, reachOnly: true };
    const held = cardGate({ ...base, end: { outcomes: [fact("heading")] } } as never);
    assert.deepEqual([held.status, held.status === "held" && held.byName], ["held", true]);
    const byTitle = cardGate({ ...base, end: { outcomes: [fact("title")] } } as never);
    assert.deepEqual([byTitle.status, byTitle.status === "held" && byTitle.byName], ["held", undefined]);
  });
});

describe("reachVerdict (pure): the same end page, the same verdict", () => {
  const page: ReachFacts = { start: "http://x.test/desk", end: "http://x.test/opening_hours", title: "Pinecrest Desk", heading: "", headings: ["Opening Hours"], text: 400, mainLines: LINES, status: 200, pressed: ["hours"] };
  const held = { has: true, status: "held" as const, held: "the page reached is \"Opening Hours page\"", byName: true, checksPage: false };
  it("a measured reach by a heading, no judge: measured, as a heading check would be", () => {
    const v = reachVerdict(page, held, GOAL, { holds: false });
    assert.equal(v.verdict, "measured", JSON.stringify(v));
  });
  it("traps: never measured or reached on a server error, an error heading, a bounce, a sibling, a wall, or no card", () => {
    const notSure = (f: ReachFacts | undefined, c = held) => assert.equal(reachVerdict(f, c, GOAL, { holds: false }).verdict, "not_sure", JSON.stringify(f));
    notSure({ ...page, status: 500 });
    notSure({ ...page, heading: "Internal Server Error", mainLines: ["Internal Server Error", "The server hit a problem."] });
    notSure({ ...page, end: page.start });
    notSure({ ...page, mainLines: ["Opening Hours", "Something went wrong. Please try again.", "Mon 9 to 5"] });
    notSure({ ...page, contra: { shown: "Closing Times", asked: "Opening Hours" } });
    notSure({ ...page, wall: { password: true } });
    notSure(undefined);
    notSure(page, { has: false } as never);
    notSure(page, { has: true, status: "unmeasured" } as never);
    notSure(page, { has: true, status: "not_held" } as never);
    notSure(page, { ...held, byName: false });
    notSure(page, { has: true, status: "held", byName: true, checksPage: false } as never);
  });
  it("a 'can get to' goal held but not by a heading: a reach-only pass, said as such; named by a heading of any level", () => {
    const g = "Check you can get to the Opening Hours page";
    const v = reachVerdict(page, { ...held, byName: false }, g, { holds: false });
    assert.deepEqual(v, { verdict: "reached", reached: REACHED_NOTHING_NAMED });
    const unnamed = reachVerdict({ ...page, headings: ["Welcome"] }, { ...held, byName: false }, g, { holds: false });
    assert.deepEqual(unnamed, { verdict: "reached", reached: `${REACHED_NOTHING_NAMED}; ${REACHED_UNNAMED}` });
  });
  it("a judge's holds is the judge's: the page's own guards still lower it", () => {
    assert.equal(reachVerdict(page, { has: false }, GOAL, { holds: true }).verdict, "judged");
    assert.equal(reachVerdict({ ...page, status: 500 }, { has: false }, GOAL, { holds: true }).verdict, "not_sure");
  });
});

describe("reach goals whatever the check: the same guards, and a judge never overrules a measured miss", () => {
  it("reachGoalPlaces: the goal's reach wording, or a card of reaches only", () => {
    assert.deepEqual(reachGoalPlaces(GOAL), ["the Opening Hours page"]);
    assert.deepEqual(reachGoalPlaces("Open the help desk", { outcomes: [{ kind: "reach", target: "Help desk page" }] }), ["Help desk page"]);
    // Twins: a card that checks something besides a reach, or a goal that asks to check content, names no place.
    assert.deepEqual(reachGoalPlaces("Open the help desk and check it lists Mon 9 to 5", { outcomes: [{ kind: "reach", target: "Help desk page" }, { kind: "text", target: "Mon 9 to 5" }] }), []);
    assert.deepEqual(reachGoalPlaces("Check you end up on the cart page and it lists Dune"), []);
  });
  it("quoteNamesPlace: every word of the place's own, never 'page' or 'the' alone", () => {
    assert.equal(quoteNamesPlace('[e4] heading "Opening Hours"', "the Opening Hours page"), true);
    assert.equal(quoteNamesPlace("Pinecrest Desk", "the Opening Hours page"), false);
    assert.equal(quoteNamesPlace("Our hours are moving to a new page soon.", "the Opening Hours page"), false);
    assert.equal(quoteNamesPlace("Welcome to the home page", "the home page"), false);
  });
  it("judgedReachProblem: a bounce or error refuses even a naming quote; no naming quote refuses; a naming quote on a clean page stands", () => {
    const places = ["the Opening Hours page"];
    assert.match(judgedReachProblem({ places, quotes: ["Opening Hours"], problem: "the test ended on the page it began on" }) ?? "", /wasn't reached/);
    assert.match(judgedReachProblem({ places, quotes: ["Help desk"] }) ?? "", /none of its quotes names/);
    assert.match(judgedReachProblem({ places, quotes: [] }) ?? "", /none of its quotes names/);
    assert.equal(judgedReachProblem({ places, quotes: ['heading "Opening Hours"'] }), undefined);
    // Not a reach goal: the judge's own rules decide, as before.
    assert.equal(judgedReachProblem({ places: [], quotes: [] }), undefined);
  });
  it("reachProblem bounceNeedsSig: back on the start address is a bounce only when it shows what it showed then", () => {
    const f = { start: "http://x.test/app", end: "http://x.test/app", text: 300, mainLines: ["Opening Hours", "Mon 9 to 5"], heading: "Opening Hours" };
    assert.match(reachProblem({ ...f, startSig: "Help desk", endSig: "Help desk", bounceNeedsSig: true }) ?? "", /began on/);
    assert.equal(reachProblem({ ...f, startSig: "Help desk", endSig: "Opening Hours Mon", bounceNeedsSig: true }), undefined);
    assert.match(reachProblem({ ...f, startSig: "Help desk", endSig: "Opening Hours Mon" }) ?? "", /began on/);
    // The error line is read either way.
    assert.match(reachProblem({ ...f, end: "http://x.test/hours", mainLines: ["Opening Hours", "Something went wrong. Please try again."], bounceNeedsSig: true }) ?? "", /went wrong/);
  });
  it("errorAsked: a goal that names an error page is read for a bounce only", () => {
    for (const g of ["Check you end up on the 404 page", "Check you end up on the error page", "Verify an invalid code is rejected"]) assert.equal(errorAsked(g), true, g);
    for (const g of [GOAL, "Check you can get to the downloads page"]) assert.equal(errorAsked(g), false, g);
  });
});

describe("review traps, round 2: what the goal says beside 'end up on', error lines, error words", () => {
  it("a noun or hyphen word after the place is content, never a new action: NOT SURE on a reach-only plan", () => {
    for (const g of [
      "Check you end up on the Pickup page and pick-up times are shown",
      "Check you end up on the Pickup page and add-ons are listed",
      "Check you end up on the Pickup page and sign-up is free",
      "Check you end up on the Pickup page and select items are on sale",
      "Check you end up on the Pickup page and log-in help is shown",
      "Check you end up on the Pickup page and check-in times are shown",
      "Check you end up on the Pickup page, then click Pro and the price is £5",
    ]) {
      assert.equal(goalAsksToCheck(g), true, g);
      assert.deepEqual(reachWordingPlaces(g), [], g);
      const page: ReachFacts = { start: "http://x.test/", end: "http://x.test/pickup", title: "Pinecrest", heading: "Pickup", text: 300, mainLines: ["Pickup", "Find us at the back door."], status: 200, pressed: ["Pickup"] };
      assert.equal(reachVerdict(page, { has: true, status: "held", held: 'the page reached is "Pickup page"', byName: true }, g, { holds: false }).verdict, "not_sure", g);
    }
    // Twins: a new action after the place is its own clause; the goal stays a reach.
    for (const g of ["Check you end up on the Pickup page, then click Pickup times", "Click Pickup and check you end up on the Pickup page and click Help", "Click Pricing and check you end up on the pricing page, then click Buy"]) {
      assert.equal(goalAsksToCheck(g), false, g);
      assert.equal(reachWordingPlaces(g).length, 1, g);
    }
  });
  it("a claim in another sentence or ';' part keeps the goal a check of the page", () => {
    for (const g of ["Check you end up on the Pickup page. Pickup times are 9 to 5.", "Check you get to the Pickup page; it is open on Sundays", "Check you get to the Pricing page; Pro costs £10", "Pro costs £10. Click Pricing and check you end up on the Pricing page"]) {
      assert.equal(claimOutside(g), true, g);
      assert.equal(goalAsksToCheck(g), true, g);
      assert.deepEqual(reachWordingPlaces(g), [], g);
    }
    // Twins: action sentences beside it are no claim.
    for (const g of [GOAL, "Log in as Ann. Click Pickup and check you end up on the Pickup page.", "Add 2 lamps to the cart; then check you end up on the cart page"]) {
      assert.equal(claimOutside(g), false, g);
      assert.equal(goalAsksToCheck(g), false, g);
    }
  });
  it("errorLine: a line that says this page hit a snag or broke stays an error line, a list beside it or not", () => {
    for (const l of ["We hit a snag (e.g. Server Error, Timeout, Gateway)", "Our checkout hit a snag, such as a server error, timeout or bad gateway", "Something broke: errors such as Server Error, Gateway Timeout", "Errors such as Server Error, Gateway Timeout"])
      assert.equal(errorLine([l]), l, l);
    // Twins: a docs page listing kinds of error still reads clean.
    assert.equal(errorLine(["Opening Hours", "Calls are sorted (e.g. Billing, Delivery, Server Error) by the desk."]), undefined);
    assert.equal(errorLine(["Help", "We explain errors such as server error, bad gateway and timeouts.", "More help below."]), undefined);
    assert.equal(errorLine(["Glossary", "Kinds of failure (e.g. server error, bad gateway, service unavailable) and what they mean."]), undefined);
  });
  it("errorAsked reads what the goal asks to check, never what it does first", () => {
    for (const g of ["Retry the failed payment and check you end up on the Orders page", "Turn off offline mode and check you end up on the Home page", "Skip the failed-call notice, click the hours link and check you end up on the Opening Hours page"]) assert.equal(errorAsked(g), false, g);
    // Twins: the error in the check or the place is still asked.
    for (const g of ["Retry the payment and check you end up on the payment failed page", "Open the Maintenance link and check you end up on the Maintenance schedule page", "Click Pay and check an error shows"]) assert.equal(errorAsked(g), true, g);
  });
});

// ---------------------------------------------------------------------------------------------
// Invented pages, served locally; the real tester, no AI.

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const html = (title: string, body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;
const frame = (inner: string) => `<header><p>Pinecrest Desk</p></header><main><section>${inner}</section></main><footer><p>Pinecrest Desk, help for every order</p></footer>`;
const HOURS = frame(`<h3>Opening Hours</h3><p>${esc(ABOUT)}</p><p>This week:</p><ul><li>Mon 9 to 5</li><li>Tue 9 to 5</li><li>Sat closed</li></ul>`);
/** Pinecrest Desk's start page: its "hours" link goes to forward, which sends the browser on to `to`, where `end` is shown (with its status). */
/** `note`: the bounce leaves a line on the start page (sessionStorage), so the page isn't just as it was. `at`: where the end page lives. */
const desk = (o: { to?: string; at?: string; note?: string; end?: { body: string; status?: number } } = {}): Site => ({
  render: (rest) => {
    const at = o.at ?? "opening_hours";
    const noteJs = o.note ? `try { const n = sessionStorage.getItem("note"); if (n) { const p = document.createElement("p"); p.textContent = n; document.querySelector("section").append(p); } } catch {}` : "";
    if (rest === "") return html("Pinecrest Desk", frame(`<h3>Help desk</h3><p>Ask us anything about an order.</p><p>See our <a id="forward" href="forward">hours</a> before you call.</p>`), noteJs);
    if (rest === "forward") return html("Pinecrest Desk", "<p>One moment…</p>", `${o.note ? `try { sessionStorage.setItem("note", ${JSON.stringify(o.note)}); } catch {}` : ""}location.replace(${JSON.stringify(o.to ?? at)})`);
    if (rest === at) return html("Pinecrest Desk", o.end?.body ?? HOURS);
    return undefined;
  },
  status: (rest) => (rest === (o.at ?? "opening_hours") ? o.end?.status : undefined),
});
const GOOD = desk();
const TWINS: Record<string, Site> = {
  "500": desk({ end: { body: frame("<h1>Internal Server Error</h1><p>The server hit a problem.</p>"), status: 500 } }),
  "error-heading": desk({ end: { body: frame("<h1>Internal Server Error</h1><p>The server hit a problem.</p>") } }),
  bounce: desk({ to: "./" }),
  // Back on the start page with a line the bounce left there: the page isn't just as the step began, so a judge is asked.
  "bounce-note": desk({ to: "./", note: "Our hours are moving to a new page soon." }),
  welcome: desk({ end: { body: frame("<h3>Welcome</h3><p>Pick a topic from the list to read about it.</p><ul><li><a href=\"a\">Orders</a></li><li><a href=\"b\">Returns</a></li></ul>") } }),
  sibling: desk({ end: { body: frame("<h3>Closing Times</h3><p>When each shop shuts on a holiday, for example Easter and New Year.</p><ul><li>Easter 2pm</li><li>New Year 4pm</li></ul>") } }),
  "went-wrong": desk({ end: { body: frame("<h3>Opening Hours</h3><p>Something went wrong. Please try again.</p>") } }),
};
const CARD: GoalCard = { version: 1, goal: GOAL, host: "localhost", actions: ["click the hours link"], effect: "look", outcomes: [{ kind: "reach", target: "Opening Hours page" }], tokens: [] };
const PLAN_A: Check = { kind: "url_contains", text: "opening_hours" };
const PLAN_B: Check = { kind: "element_visible", role: "heading", name: "Opening Hours" } as Check;
const stepOf = (check: Check) => ({ title: "Click the hours link", intent: "Click the 'hours' link and follow it on.", check });

let browser: Browser;
let traps: TrapServer;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  traps = await startTraps();
});
after(async () => {
  await traps?.close();
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refIn = (snapshot: string, role: string, name: string) => new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name}"`).exec(snapshot)?.[1] ?? "e9999";
const gullible = async (i: JudgeInput): Promise<JudgeAnswer> => ({ verdict: "holds", reasoning: "The page is the place.", evidence: [i.outline.split("\n").find((l) => l.trim())?.trim() ?? "Opening Hours"] });
/** A judge that quotes the outline's line naming the place (or, with none, its first line). */
const naming = async (i: JudgeInput): Promise<JudgeAnswer> => {
  const lines = i.outline.split("\n").map((l) => l.trim()).filter(Boolean);
  return { verdict: "holds", reasoning: "The page is the Opening Hours page.", evidence: [lines.find((l) => /opening hours/i.test(l)) ?? lines[0] ?? "Opening Hours"] };
};
function brain(check: Check, judge: boolean | ((i: JudgeInput) => Promise<JudgeAnswer>)): TesterBrain {
  let clicked = false;
  return {
    plan: async () => [stepOf(check)],
    async decide(input: DecideInput): Promise<Action> {
      if (clicked) return { type: "done" } as Action;
      clicked = true;
      return { type: "click", ref: refIn(input.snapshot, "link", "hours") };
    },
    ...(judge ? { judge: judge === true ? gullible : judge } : {}),
  };
}
type Mode = "judge" | "measured" | "replay";
async function run(site: Site, mode: Mode, check: Check, o: { card?: GoalCard | null; judge?: (i: JudgeInput) => Promise<JudgeAnswer>; goal?: string } = {}): Promise<TestResult> {
  const GOAL_HERE = o.goal ?? GOAL;
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-reach-redirect-"));
  dirs.push(dir);
  const card = o.card === null ? undefined : (o.card ?? { ...CARD, goal: GOAL_HERE });
  const base = { goal: GOAL_HERE, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(card ? { goalCard: card } : {}) };
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: GOAL_HERE, url, savedAt: new Date(0).toISOString(), steps: [{ ...stepOf(check), actions: [{ type: "click", target: { role: "link", name: "hours", nth: 0 } }] }] };
  const opts = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brain(check, false), measuredOnly: true } : { ...base, brain: brain(check, o.judge ?? true) };
  const { result } = await runTest(opts);
  if (process.env.TRAPS_SAY) console.log(`[redirect] ${mode} ${check.kind}: ${result.verdict} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} :: ` : ""}${result.steps.map((s) => `${s.verdict} (${(s.reason ?? "").slice(0, 220)})`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, passKind: r.passKind, steps: r.steps.map((s) => [s.verdict, s.reason]) });

describe("real runs: the good page PASSes measured with either plan; a wrong page never PASSes (no AI)", { concurrency: 2 }, () => {
  for (const mode of ["measured", "replay"] as const) {
    it(`good, ${mode}: plan A (address) and plan B (heading) give the same verdict and kind of pass`, async () => {
      const a = await run(GOOD, mode, PLAN_A);
      const b = await run(GOOD, mode, PLAN_B);
      assert.equal(b.verdict, "pass", why(b));
      assert.equal(a.verdict, b.verdict, `A ${why(a)} / B ${why(b)}`);
      assert.equal(a.passKind, b.passKind, `A ${why(a)} / B ${why(b)}`);
      assert.equal(a.passKind, "measured", why(a));
    });
  }
  // The heading plan reads the same error line and bounce as the address plan (run.ts reachProblemOn on a reach goal
  // whatever the check), and a judge's holds never overrules a measured miss of a reach goal (judgedReachProblem).
  for (const mode of ["judge", "measured", "replay"] as const)
    for (const [twin, site] of Object.entries(TWINS))
      for (const check of [PLAN_A, PLAN_B])
        it(`broken ${twin}, ${mode}, ${check.kind}: never PASS`, async () => {
          const r = await run(site, mode, check);
          assert.notEqual(r.verdict, "pass", `a BROKEN page passed (${check.kind}): ${why(r)}`);
        });
  it("twin: the good page PASSes in judge mode with either plan, and the heading plan isn't lowered by the new guard", async () => {
    for (const check of [PLAN_A, PLAN_B]) {
      const r = await run(GOOD, "judge", check);
      assert.equal(r.verdict, "pass", why(r));
    }
  });
  it("twin: the Opening Hours page at another address, a judge quoting its heading: its holds overrules the address guess", async () => {
    const moved = desk({ at: "hours-and-times" });
    const r = await run(moved, "judge", PLAN_A, { judge: naming });
    assert.equal(r.verdict, "pass", why(r));
    // The gullible judge quoting a line that doesn't name the place: no overrule, never a PASS.
    const g = await run(moved, "judge", PLAN_A);
    assert.notEqual(g.verdict, "pass", why(g));
  });
  it("a judge quoting the place's name still can't overrule a bounce back or an error line", async () => {
    for (const site of [TWINS["bounce-note"]!, TWINS["went-wrong"]!]) {
      const r = await run(site, "judge", PLAN_A, { judge: naming });
      assert.notEqual(r.verdict, "pass", why(r));
    }
  });
  it("review trap: an error word in the goal's action part never turns off the heading plan's guards", async () => {
    const goal = "Skip the failed-call notice, click the hours link and check you end up on the Opening Hours page";
    for (const mode of ["measured", "replay"] as const) {
      const r = await run(TWINS["went-wrong"]!, mode, PLAN_B, { goal });
      assert.notEqual(r.verdict, "pass", why(r));
      assert.equal(r.verdict, "not_sure", why(r));
    }
    // Twin: the good page under the same goal still PASSes.
    const g = await run(GOOD, "measured", PLAN_B, { goal });
    assert.equal(g.verdict, "pass", why(g));
  });
  it("no goal card: the address plan alone never PASSes on 'end up on' (nothing names the page)", async () => {
    for (const site of [GOOD, TWINS.welcome!, TWINS.sibling!]) {
      const r = await run(site, "measured", PLAN_A, { card: null });
      assert.notEqual(r.verdict, "pass", why(r));
    }
  });
});
