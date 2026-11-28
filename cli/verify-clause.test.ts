// A goal that asks to check what a page shows, with any predicate ("filter by a tag and check every
// result shown is by one author"), never passes on the address alone:
// (a) a plan ending on url_contains / title_contains for such a goal is sent back (addressOnlyCheck);
// (b) asked again over a check that held on the start page, the planner is told to keep the claim on the
// result view, and an answer with fewer checks of what the page shows is refused (replanDropsMore);
// (c) a run whose checks measured nothing the page shows asks the goal judge: "fails" is FAIL, "holds"
// is PASS only on an outline read whole, anything else (or no judge) is NOT SURE, and never saved.
//   node --test cli/verify-clause.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { addressOnlyCheck, contentChecks, contentMeasured, goalClauses, heldProblem, outlineCut, planProblem, replanDropsMore, runTest, unmeasuredClause, verifyClause, verifyClauses } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const GOAL = "Filter items by the tag 'blue' and check every item shown is by Ada Lane";

describe("verifyClause: a goal that asks to check what a page shows, any predicate", () => {
  it("finds the clause", () => {
    assert.equal(verifyClause(GOAL), "check every item shown is by Ada Lane");
    assert.ok(verifyClause("search for lamps and verify the results contain the word lamp"));
    assert.ok(verifyClause("sort by price and make sure the first row has the lowest price"));
    assert.ok(verifyClause("open the docs and confirm the install command reads npm i thing"));
    assert.ok(verifyClause("sign in and ensure the dashboard shows your name"));
    assert.ok(verifyClause("check that the total equals $12.00"));
  });
  it("TRAP not a clause about the address, title, where a link goes, a page being open, a box, or checking out", () => {
    assert.equal(verifyClause("check the link goes to the pricing page"), undefined);
    assert.equal(verifyClause("verify the page title is Pricing"), undefined);
    assert.equal(verifyClause("check the url contains /pricing"), undefined);
    assert.equal(verifyClause("check you are on the checkout page"), undefined);
    assert.equal(verifyClause("click Help and check it opens the help page"), undefined);
    assert.equal(verifyClause("check the box that says Remember me and continue"), undefined);
    assert.equal(verifyClause("check out the cart"), undefined);
    assert.equal(verifyClause("add the lamp to the cart"), undefined);
    assert.equal(verifyClause("check the search works"), undefined);
  });
});

describe("verifyClause: each clause on its own, more wordings, a content title", () => {
  it("cuts the goal at ' and ' + a verify verb or a new subject, ';', '.', ', then'", () => {
    assert.deepEqual(goalClauses("check the page title is Items and check every item is by Ada Lane"), ["check the page title is Items", "check every item is by Ada Lane"]);
    assert.deepEqual(goalClauses("verify you land on the tag page and every item is by Ada Lane"), ["verify you land on the tag page", "verify every item is by Ada Lane"]);
    assert.deepEqual(goalClauses("open the blue tag; all items are by Ada Lane"), ["open the blue tag", "all items are by Ada Lane"]);
    assert.deepEqual(goalClauses("Filter by blue. Every item shown should be by Ada Lane."), ["Filter by blue", "Every item shown should be by Ada Lane"]);
    assert.deepEqual(goalClauses("open the menu, then each link is underlined"), ["open the menu", "each link is underlined"]);
    assert.deepEqual(goalClauses("check Dune and Emma are listed"), ["check Dune and Emma are listed"], "two subjects of one claim stay together");
    assert.deepEqual(goalClauses("check the total equals $12.00"), ["check the total equals $12.00"], "a decimal point is no sentence end");
  });
  it("TRAP an address clause never exempts a content clause joined to it", () => {
    assert.equal(verifyClause("check the page title is Items and check every item is by Ada Lane"), "check every item is by Ada Lane");
    assert.equal(verifyClause("verify you land on the tag page and every item is by Ada Lane"), "verify every item is by Ada Lane");
    assert.equal(verifyClause("check the url contains /tag and the heading says Blue"), "check the heading says Blue");
    assert.deepEqual(verifyClauses("check the url contains /tag and check the page title is Items"), [], "both about the address: none");
  });
  it("TRAP a shipping, billing, email or postal address is content; only the page's own address is the location", () => {
    assert.equal(verifyClause("check the address shown on the order is 10 Main St"), "check the address shown on the order is 10 Main St");
    assert.equal(verifyClause("verify the shipping address is 10 Main St"), "verify the shipping address is 10 Main St");
    assert.ok(verifyClause("make sure the billing address contains Springfield"));
    assert.ok(verifyClause("confirm the email address shows ada@example.com"));
    const url = [step("Open the order", { kind: "url_contains", text: "/order" })];
    assert.match(addressOnlyCheck(url, "open the order and verify the shipping address is 10 Main St")!, /only shows which page is open/);
    for (const g of ["check the web address contains /order", "verify the address bar shows /order", "check the address is /order/42", "confirm the address contains https://shop.test/order"]) assert.equal(verifyClause(g), undefined, g);
  });
  it("TRAP a content clause before ' and you land on …' is kept on its own", () => {
    assert.deepEqual(goalClauses("make sure every quote is by Ada Lane and you land on the tag page"), ["make sure every quote is by Ada Lane", "make sure you land on the tag page"]);
    assert.equal(verifyClause("make sure every quote is by Ada Lane and you land on the tag page"), "make sure every quote is by Ada Lane");
    for (const tail of ["it goes to the tag page", "you are on the tag page", "you end up on the tag page", "the page is the tag page"]) {
      assert.equal(verifyClause(`check every item is by Ada Lane and ${tail}`), "check every item is by Ada Lane", tail);
    }
    const url = [step("Open the tag", { kind: "url_contains", text: "/tag/blue" })];
    assert.match(addressOnlyCheck(url, "make sure every quote is by Ada Lane and you land on the tag page")!, /only shows which page is open/);
    assert.deepEqual(goalClauses("check Dune and Emma are listed"), ["check Dune and Emma are listed"]);
  });
  it("TRAP a title shown on the page is content; only the page's own title is the address", () => {
    assert.equal(verifyClause("check every product title contains shirt"), "check every product title contains shirt");
    assert.ok(verifyClause("verify the title of the book is Dune"));
    assert.equal(verifyClause("check the title is Pricing"), undefined);
    assert.equal(verifyClause("check the tab title says Inbox"), undefined);
    assert.equal(verifyClause("verify the page title is Pricing"), undefined);
    const url = [step("Search shirts", { kind: "url_contains", text: "q=shirt" })];
    assert.match(addressOnlyCheck(url, "search for shirt and check every product title contains shirt")!, /only shows which page is open/);
  });
  it("finds more wordings: belongs to, appear(s), should be/show/only, only shows, has no, a claim with no verify verb", () => {
    assert.ok(verifyClause("check every item belongs to the blue tag"));
    assert.ok(verifyClause("make sure all results appear in the list"));
    assert.ok(verifyClause("check the total should be $12.00"));
    assert.ok(verifyClause("verify the list should only hold blue items"));
    assert.ok(verifyClause("check the list only shows blue items"));
    assert.ok(verifyClause("check the cart has no items"));
    assert.equal(verifyClause("Filter by blue. Every item shown should be by Ada Lane."), "Every item shown should be by Ada Lane");
    assert.equal(verifyClause("open the blue tag; all items are by Ada Lane"), "all items are by Ada Lane");
  });
  it("TRAP still not an action or a box", () => {
    assert.equal(verifyClause("Add all items to the cart"), undefined);
    assert.equal(verifyClause("Filter by blue and add each item to the cart"), undefined);
    assert.equal(verifyClause("check the box that says Remember me and continue"), undefined);
  });
});

describe("unmeasuredClause: a quantified claim needs a judged check", () => {
  const passed = (check: Check, weak?: string) => ({ verdict: "passed", ...(weak ? { weak } : {}), check });
  it("TRAP a content check unrelated to the claim (the filter page's own header) doesn't measure 'every item is by …'", () => {
    assert.equal(unmeasuredClause(GOAL, [passed({ kind: "text_visible", text: "Tag: blue" })]), "check every item shown is by Ada Lane");
  });
  it("a judged check measures it", () => {
    assert.equal(unmeasuredClause(GOAL, [passed({ kind: "judged", claim: "every item shown is by Ada Lane" })]), undefined);
    assert.equal(unmeasuredClause(GOAL, [passed({ kind: "judged", claim: "every item shown is by Ada Lane" }, "held before")]), "check every item shown is by Ada Lane", "a weak judged check measures nothing");
  });
  it("TRAP a text check that names the key value (a filter header 'Author: Ada Lane'), or part of the claim, never proves 'every'", () => {
    assert.equal(unmeasuredClause(GOAL, [passed({ kind: "text_visible", text: "Ada Lane" })]), "check every item shown is by Ada Lane");
    assert.equal(unmeasuredClause(GOAL, [passed({ kind: "text_visible", text: "by" })]), "check every item shown is by Ada Lane");
    assert.equal(unmeasuredClause(GOAL, [passed({ kind: "element_visible", role: "heading", name: "is by Ada Lane" })]), "check every item shown is by Ada Lane");
    for (const g of ["check only blue items are shown", "verify no item is sold out", "make sure all results contain lamp", "check each row has a price", "check none of the items are red"]) {
      assert.equal(unmeasuredClause(g, [passed({ kind: "text_visible", text: "blue lamp price red sold out" })]), verifyClause(g), g);
      assert.ok(verifyClause(g), g);
    }
    assert.equal(unmeasuredClause(GOAL, [passed({ kind: "text_visible", text: "Ada Lane" }, "held before")]), "check every item shown is by Ada Lane", "a weak check measures nothing");
  });
  it("a claim that isn't quantified is measured by any fresh content check, as before", () => {
    assert.equal(unmeasuredClause("check the total equals $12.00", [passed({ kind: "text_visible", text: "Total" })]), undefined);
    assert.equal(unmeasuredClause("check the total equals $12.00", [passed({ kind: "url_contains", text: "/cart" })]), "check the total equals $12.00");
    assert.equal(unmeasuredClause("filter by blue", [passed({ kind: "url_contains", text: "/tag/blue" })]), undefined);
  });
});

describe("addressOnlyCheck with a general verify clause", () => {
  const url = [step("Filter by blue", { kind: "url_contains", text: "/tag/blue" })];
  it("TRAP a plan ending on the address for 'check every item shown is by …' is sent back", () => {
    assert.match(addressOnlyCheck(url, GOAL)!, /only shows which page is open/);
    assert.match(planProblem(url, GOAL)!, /only shows which page is open/);
    assert.match(addressOnlyCheck(url, GOAL)!, /judged check/);
    assert.doesNotMatch(addressOnlyCheck(url, GOAL, { measuredOnly: true })!, /judged/);
  });
  it("a check of the page's content, or a goal about the address, is kept", () => {
    assert.equal(addressOnlyCheck([...url, step("Check the authors", { kind: "judged", claim: "every item shown is by Ada Lane" })], GOAL), undefined);
    assert.equal(addressOnlyCheck([step("Open Pricing", { kind: "url_contains", text: "/pricing" })], "check the link goes to the pricing page"), undefined);
    assert.equal(addressOnlyCheck([step("Open Pricing", { kind: "title_contains", text: "Pricing" })], "verify the page title is Pricing"), undefined);
  });
});

describe("heldProblem and replanDropsMore with a verify clause", () => {
  const first = [step("Filter by blue", { kind: "text_visible", text: "Ada Lane" })];
  const urlOnly = [step("Filter by blue", { kind: "url_contains", text: "/tag/blue" })];
  const judged = [step("Filter by blue", { kind: "url_contains", text: "/tag/blue" }), step("Check the authors", { kind: "judged", claim: "every item shown is by Ada Lane" })];
  it("the advice keeps the claim on the result view, not the address", () => {
    assert.match(heldProblem(first, [0], GOAL), /never only its address or title/);
    assert.match(heldProblem(first, [0]), /the address or title it leads to/, "as before without a verify clause");
  });
  it("TRAP an answer with fewer content checks is refused; one that keeps them is taken", () => {
    assert.equal(contentChecks(urlOnly), 0);
    assert.equal(contentChecks(judged), 1);
    assert.ok(replanDropsMore(first, urlOnly, GOAL));
    assert.ok(!replanDropsMore(first, judged, GOAL));
    assert.ok(!replanDropsMore(first, urlOnly, "filter items by the tag blue"), "no verify clause: as before");
  });
  it("contentMeasured and outlineCut", () => {
    assert.ok(!contentMeasured([{ verdict: "passed", check: { kind: "url_contains" } }]));
    assert.ok(!contentMeasured([{ verdict: "passed", weak: "held before", check: { kind: "text_visible" } }]));
    assert.ok(contentMeasured([{ verdict: "passed", check: { kind: "text_visible" } }]));
    assert.ok(outlineCut("x\n(12 more elements on this page are not shown)"));
    assert.ok(outlineCut("x", 3));
    assert.ok(!outlineCut("x\n  paragraph: Ada Lane"));
  });
});

// A run: the start page already shows "Ada Lane", so the planned check held before anything was done
// (weak); the tag page decides through the goal judge.
let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
const item = (text: string, by: string) => `<div class="item"><p>${text}</p><p>by <b>${by}</b></p></div>`;
const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Items</title><h1>Items</h1>${item("First thing", "Ada Lane")}${item("Second thing", "Bo Tran")}<p><a href="/tag/blue">blue</a> <a href="/tag/red">red</a> <a href="/tag/long">long</a></p>`,
  "/tag/blue": `<!doctype html><title>Items</title><h1>Tag: blue</h1>${item("Blue one", "Ada Lane")}${item("Blue two", "Cy Moss")}`,
  "/tag/red": `<!doctype html><title>Items</title><h1>Tag: red</h1>${item("Red one", "Ada Lane")}${item("Red two", "Ada Lane")}`,
  "/tag/long": `<!doctype html><title>Items</title><h1>Tag: long</h1>${item("Long one", "Ada Lane")}${Array.from({ length: 700 }, (_, i) => `<a href="/x${i}">More link number ${i}</a>`).join(" ")}`,
};
before(async () => {
  browser = await launch();
  server = createServer((q, r) => {
    const p = PAGES[(q.url ?? "/").split("?")[0]!];
    r.writeHead(p ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    r.end(p ?? "<!doctype html><title>Not found</title><h1>Not found</h1>");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((ok) => server?.close(() => ok()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const ref = (snapshot: string, role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`).exec(snapshot)?.[1] ?? "e9999";
async function go(tag: string, judge: ((input: JudgeInput) => JudgeAnswer) | undefined, check: Check = { kind: "text_visible", text: "Ada Lane" }) {
  const judged: JudgeInput[] = [];
  const plan = [step(`Filter by ${tag}`, check, `Click the "${tag}" tag link.`)];
  const brain: TesterBrain = {
    async plan() {
      return plan;
    },
    async decide(input: DecideInput): Promise<Action> {
      if (!input.history.some((h) => /Click/i.test(h))) return { type: "click", ref: ref(input.snapshot, "link", tag) };
      return { type: "done" };
    },
    ...(judge ? { async judge(input: JudgeInput) { judged.push(input); return judge(input); } } : {}),
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-verify-"));
  dirs.push(dir);
  const r = await runTest({ goal: GOAL.replace("blue", tag), url: `${origin}/`, dir, browser, brain, checkWaitMs: 600, noMedia: true, on: () => {} });
  return { ...r, judged };
}
const why = (r: { steps: { verdict: string; reason?: string; weak?: string }[] }) => JSON.stringify(r.steps.map((s) => [s.verdict, s.reason, s.weak]));

describe("the goal judge when no check measured what the goal asks to check", () => {
  it("TRAP an item by someone else: the judge says it fails, the run FAILs and nothing is saved", async () => {
    const r = await go("blue", () => ({ reasoning: "Blue two is by Cy Moss.", evidence: ["Cy Moss"], verdict: "fails" }));
    assert.equal(r.judged.length, 2, `its fails is asked twice from one reading: ${why(r.result)}`);
    assert.equal(r.result.verdict, "fail", why(r.result));
    assert.equal(r.save, undefined);
  });
  it("every item by her, read whole: the judge's holds passes", async () => {
    const r = await go("red", () => ({ reasoning: "Both items are by Ada Lane.", evidence: ["Ada Lane"], verdict: "holds" }));
    assert.equal(r.result.verdict, "pass", why(r.result));
  });
  it("TRAP the judge isn't sure: NOT SURE, not saved", async () => {
    const r = await go("red", () => ({ reasoning: "Can't tell.", evidence: [], verdict: "not_sure" }));
    assert.equal(r.result.verdict, "not_sure", why(r.result));
    assert.equal(r.save, undefined);
  });
  it("TRAP a holds on a page too long to show whole: NOT SURE", async () => {
    const r = await go("long", () => ({ reasoning: "The item is by Ada Lane.", evidence: ["Ada Lane"], verdict: "holds" }));
    assert.equal(r.result.verdict, "not_sure", why(r.result));
    assert.equal(r.save, undefined);
  });
  it("TRAP no judge at all: NOT SURE, never a pass on checks that held from the start", async () => {
    const r = await go("red", undefined);
    assert.equal(r.result.verdict, "not_sure", why(r.result));
  });
  it("TRAP a fresh check of the filter page's header only: the judge still decides 'every', and its fails is FAIL", async () => {
    const r = await go("blue", () => ({ reasoning: "Blue two is by Cy Moss.", evidence: ["Cy Moss"], verdict: "fails" }), { kind: "text_visible", text: "Tag: blue" });
    assert.equal(r.judged.length, 2, `its fails is asked twice from one reading: ${why(r.result)}`);
    assert.equal(r.result.verdict, "fail", why(r.result));
    assert.equal(r.save, undefined);
  });
});
