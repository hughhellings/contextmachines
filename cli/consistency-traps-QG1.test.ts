// QG1: a price question that asks for a billing period ("how much is there yearly subscription") reads the period as
// which price is asked, never as a plan's name, and its steps' checks never decide it. A check that only says the
// question's words back ("year", where the page says "billed yearly") is sent back, then mended; one that still reaches
// a run is NOT SURE, never FAIL. The run ends with the asked period's price proven on the page (an ANSWER that leads
// with it), NOT SURE, or a FAIL that the site earned (a link to a missing page). The real tester runs each on a local
// site with a scripted AI (no AI, no network).
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-QG1.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { questionOf } from "../packages/scanner/src/tester/answer.ts";
import { readSaved, writeSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, AnswerInput, AnswerReply, Check, DecideInput, PickedValue, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";

const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title><style>.plans{display:flex;gap:16px}.plan{border:1px solid #ccc;padding:12px}</style></head><body><header><nav><a href="/">Home</a></nav></header><main>${body}</main></body></html>`;
const card = (name: string, price: string, id = "") => `<article class="plan"><h3>${name}</h3><div class="price"${id ? ` id="${id}"` : ""}><p>${price}</p></div><button>Choose ${name}</button></article>`;
/** The Pro card's monthly lines, the price said twice as on many pricing pages. */
const MONTHLY_PRO = "$15.99 / month</p><p>Then $15.99 billed monthly.";
/** A free plan and a Pro plan under a Monthly/Yearly switch (Monthly pressed) whose script runs `swap` with y true for Yearly. */
const switched = (swap: string, title = "Pricing") =>
  page(
    title,
    `<h1>Pricing</h1><div role="group" aria-label="Billing period"><button type="button" id="m" aria-pressed="true" onclick="pick(false)">Monthly</button><button type="button" id="y" aria-pressed="false" onclick="pick(true)">Yearly <span>Save 53%</span></button></div><div class="plans">${card("Free", "$0 / month")}${card("Pro", MONTHLY_PRO, "pro")}</div><script>function pick(y){${swap}}</script>`,
  );
/** The switch turns to Yearly and the Pro card then says "billed yearly": the page never has the word "year". */
const WORKS = `document.getElementById('m').setAttribute('aria-pressed',String(!y));document.getElementById('y').setAttribute('aria-pressed',String(y));document.getElementById('pro').innerHTML=y?'<p>$7.50 / month</p><p>$89.99 billed yearly</p>':'<p>${MONTHLY_PRO}</p>';`;

/** The switch only turns: the Pro card keeps its monthly lines under Yearly. */
const TURNS = `document.getElementById('m').setAttribute('aria-pressed',String(!y));document.getElementById('y').setAttribute('aria-pressed',String(y));`;

/** A page title that names a price the page also shows: never shown words of the page itself. */
const TITLE = "Pricing: Free, or Pro at $15.99 a month";

const PAGES: Record<string, { status?: number; html: string }> = {
  "/": { html: page("Acme", `<h1>Acme</h1><ul><li><a href="/pricing">Open pricing</a></li><li><a href="/pricing-dead">Open pricing-dead</a></li><li><a href="/pricing-half">Open pricing-half</a></li><li><a href="/pricing-monthly">Open pricing-monthly</a></li><li><a href="/pricing-gone">Open pricing-gone</a></li><li><a href="/pricing-titled">Open pricing-titled</a></li><li><a href="/pricing-twice">Open pricing-twice</a></li><li><a href="/pricing-two-monthly">Open pricing-two-monthly</a></li></ul>`) },
  "/pricing": { html: switched(WORKS) },
  "/pricing-dead": { html: switched("") },
  "/pricing-half": { html: switched(TURNS) },
  "/pricing-titled": { html: switched(WORKS, TITLE) },
  "/pricing-monthly": { html: page("Pricing", `<h1>Pricing</h1><div class="plans">${card("Free", "$0 / month")}${card("Pro", "$15.99 / month")}</div>`) },
  "/pricing-gone": { html: page("Pricing", `<h1>Pricing</h1><p><a href="/pricing-gone/yearly">Yearly</a></p><div class="plans">${card("Free", "$0 / month")}${card("Pro", "$15.99 / month")}</div>`) },
  "/pricing-twice": { html: page("Pricing", `<h1>Pricing</h1><div class="plans">${card("Free", "$0 / month")}${card("Pro", MONTHLY_PRO)}</div>`) },
  "/pricing-two-monthly": { html: page("Pricing", `<h1>Pricing</h1><div class="plans">${card("Free", "$0 / month")}${card("Pro", "$15.99 / month</p><p>$19.99 / month")}</div>`) },
  "/pricing-gone/yearly": { status: 404, html: page("Page not found", "<h1>Page not found</h1>") },
};

let site: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
before(async () => {
  site = createServer((req, res) => {
    const found = req.method === "GET" ? PAGES[new URL(req.url ?? "/", "http://x").pathname] : undefined;
    if (found) res.writeHead(found.status ?? 200, { "content-type": "text/html; charset=utf-8" }).end(found.html);
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  site?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** The AI's reply to the view it is handed. */
type Reply = (input: AnswerInput) => AnswerReply;
/** One line of the view: its indent, its number and its words. */
interface ViewLine {
  indent: number;
  ref: string;
  words: string;
}
const viewLines = (view: string): ViewLine[] =>
  view.split("\n").flatMap((l) => {
    const m = /^(\s*)\[([\w.]+)\] (.*)$/.exec(l);
    return m ? [{ indent: m[1]!.length, ref: m[2]!, words: m[3]! }] : [];
  });
/** The lines under one line (deeper, until the indent comes back). */
const under = (lines: ViewLine[], at: ViewLine) => {
  const i = lines.indexOf(at);
  const end = lines.findIndex((l, k) => k > i && l.indent <= at.indent);
  return lines.slice(i + 1, end < 0 ? undefined : end);
};
/** The line holding these words that holds no deeper line with them. */
const lineWith = (lines: ViewLine[], words: string) => lines.find((l) => l.words.includes(words) && !under(lines, l).some((d) => d.words.includes(words)));
const parentOf = (lines: ViewLine[], l: ViewLine) => lines.slice(0, lines.indexOf(l)).reverse().find((p) => p.indent < l.indent);
/**
 * The AI's pointers, found in the view it is handed the way a reader would: the item as the box over the line naming it,
 * then each piece as the line holding its words (under the item first), with what it holds. Words the view never
 * printed (the page's title) point at a number it never gave ("e9999").
 */
const points =
  (item: string, values: [PickedValue["what"], string][]): Reply =>
  ({ view }) => {
    const lines = viewLines(view);
    const named = lineWith(lines, `"${item}"`) ?? lineWith(lines, item);
    const box = named ? parentOf(lines, named) : undefined;
    const scope = box ? [box, ...under(lines, box)] : lines;
    const find = (words: string) => (lineWith(scope, words) ?? lineWith(lines, words))?.ref ?? "e9999";
    return { found: true, missing: "none", item: box?.ref ?? "", values: values.map(([what, words]) => ({ ref: find(words), what, which: "" })), yesno: "none" };
  };

/** A scripted AI: step n presses the link or button named presses[n-1] once, then says done; it plans the same plan every time it is asked. */
function brain(plan: PlannedStep[], presses: string[], reply: Reply): TesterBrain & { planned: number } {
  const pressed = new Set<number>();
  const b = {
    planned: 0,
    async plan() {
      b.planned++;
      return plan;
    },
    async decide(i: DecideInput): Promise<Action> {
      const name = presses[i.n - 1];
      if (!name || pressed.has(i.n)) return { type: "done" };
      pressed.add(i.n);
      const m = new RegExp(`\\[(e\\d+)\\] (?:link|button) "${name}"`).exec(i.snapshot);
      return { type: "click", ref: m ? m[1]! : "e9999" };
    },
    async answer(input: AnswerInput) {
      return reply(input);
    },
  };
  return b;
}
const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
const YEAR: Check = { kind: "text_visible", text: "year" };
/** Open a pricing page from the home page, then find the yearly price with the planner's guessed "year" check. */
const yearlyPlan = (path: string): PlannedStep[] => [step(`Open ${path.slice(1)}`, { kind: "url_contains", text: path }, `Click the Open ${path.slice(1)} link`), step("Find the yearly subscription price", YEAR, "Switch the billing toggle to yearly and find the Pro plan's yearly price")];
const YEARLY_PRO = points("Pro", [["amount", "$89.99 billed yearly"]]);

const GOAL = "how much is there yearly subscription";

async function run(goal: string, b: TesterBrain | undefined, o: { saved?: SavedTest } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-qg1-"));
  dirs.push(dir);
  return runTest({ url: `${base}/`, dir, browser, checkWaitMs: 1500, goal, ...(b ? { brain: b } : {}), ...(o.saved ? { saved: o.saved } : {}), noMedia: true, measuredOnly: true });
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, miss: r.answerMiss, steps: r.steps.map((s) => [s.verdict, s.check, s.reason]) });
const checksSaid = (r: TestResult) => r.steps.map((s) => JSON.stringify(s.check));

describe("QG1 a price question's period is the price asked, and its steps' checks never decide it", { concurrency: 2 }, () => {
  it("questionOf reads the period out of the subject, whatever 'there' or 'their'", () => {
    for (const goal of [GOAL, "how much is their yearly subscription"]) assert.deepEqual(questionOf(goal), { kind: "fact", subject: [], asked: goal, written: [], keys: [], period: "year" });
    assert.deepEqual(questionOf("what's the annual price"), { kind: "fact", subject: [], asked: "what's the annual price", written: [], keys: [], period: "year" });
    assert.deepEqual(questionOf("monthly cost of Pro"), { kind: "fact", subject: ["pro"], asked: "monthly cost of pro", written: ["Pro"], keys: ["pro"], period: "month" });
  });
  it("GOOD a planner that checks 'year' where the switch reveals 'billed yearly': sent back, mended, and the ANSWER leads with the yearly price", async () => {
    const b = brain(yearlyPlan("/pricing"), ["Open pricing", "Yearly Save 53%"], YEARLY_PRO);
    const { result } = await run(GOAL, b);
    assert.equal(result.verdict, "pass", why(result));
    assert.equal(result.answer?.text, "Pro: $89.99 a year (save 53%), or $15.99 a month.", why(result));
    assert.equal(result.passKind, "measured");
    assert.deepEqual(result.question, { kind: "fact", subject: [], period: "year" });
    assert.ok(b.planned >= 2, "sent back once");
    assert.ok(!checksSaid(result).includes(JSON.stringify(YEAR)), why(result));
  });
  it("GOOD a plan that only opens the pricing page under Monthly: the switch is pressed to Yearly before the answer is read", async () => {
    const { result } = await run(GOAL, brain([step("Open pricing", { kind: "url_contains", text: "/pricing" }, "Click the Open pricing link")], ["Open pricing"], YEARLY_PRO));
    assert.equal(result.verdict, "pass", why(result));
    assert.equal(result.answer?.text, "Pro: $89.99 a year (save 53%), or $15.99 a month.", why(result));
  });
  it("TRAP the yearly link goes to a missing page: still FAIL, the site's own fault", async () => {
    const plan = [step("Open pricing-gone", { kind: "url_contains", text: "/pricing-gone" }, "Click the Open pricing-gone link"), step("Find the yearly subscription price", YEAR, "Click the Yearly link and find the Pro plan's yearly price")];
    const { result } = await run(GOAL, brain(plan, ["Open pricing-gone", "Yearly"], YEARLY_PRO));
    assert.equal(result.verdict, "fail", why(result));
    assert.equal(result.answer, undefined);
    assert.match(result.steps.at(-1)?.reason ?? "", /isn't there/, why(result));
  });
  it("TRAP a page with no yearly price: NOT SURE, never PASS, the monthly price never passed off as the answer", async () => {
    const { result } = await run(GOAL, brain(yearlyPlan("/pricing-monthly"), ["Open pricing-monthly"], points("Pro", [["amount", "$15.99 / month"]])));
    assert.equal(result.verdict, "not_sure", why(result));
    assert.equal(result.answer, undefined);
    assert.match(result.answerMiss ?? "", /the page shows no yearly price/, why(result));
  });
  it("TRAP a Yearly switch that does nothing: NOT SURE with why, never PASS and never a FAIL on the planner's 'year'", async () => {
    const { result } = await run(GOAL, brain(yearlyPlan("/pricing-dead"), ["Open pricing-dead", "Yearly Save 53%"], points("Pro", [["amount", "$15.99 / month"]])));
    assert.equal(result.verdict, "not_sure", why(result));
    assert.equal(result.answer, undefined);
    assert.match(result.answerMiss ?? "", /the page shows no yearly price \(the yearly price couldn't be read after pressing "Yearly Save 53%"/, why(result));
  });
  it("TRAP a switch the gate presses to Yearly that turns but changes no price: NOT SURE, the monthly price never 'billed yearly'", async () => {
    const plan = [step("Open pricing-half", { kind: "url_contains", text: "/pricing-half" }, "Click the Open pricing-half link")];
    const { result } = await run(GOAL, brain(plan, ["Open pricing-half"], points("Pro", [["amount", "$15.99 / month"]])));
    assert.equal(result.verdict, "not_sure", why(result));
    assert.equal(result.answer, undefined);
    assert.match(result.answerMiss ?? "", /the page shows no yearly price \(the monthly price couldn't be read after pressing "Monthly": it shows no other monthly price\)/, why(result));
  });
  const titled = [step("Open pricing-titled", { kind: "text_visible", text: "Pricing" }, "Click the Open pricing-titled link")];
  it("GOOD a page whose title names a price: the title is no piece of the view, the page's own prices answer", async () => {
    const { result } = await run(GOAL, brain(titled, ["Open pricing-titled"], points("Pro", [["amount", "$89.99 billed yearly"]])));
    assert.equal(result.verdict, "pass", why(result));
    assert.equal(result.answer?.text, "Pro: $89.99 a year (save 53%), or $15.99 a month.", why(result));
  });
  it("TRAP the AI points at a price in the page's title, which has no number in the view: NOT SURE, no answer", async () => {
    let shown = "";
    const { result } = await run(GOAL, brain(titled, ["Open pricing-titled"], (input) => ((shown = input.view), points("Pro", [["amount", TITLE]])(input))));
    assert.ok(shown && !shown.includes(TITLE), "the view never prints the title");
    assert.equal(result.verdict, "not_sure", why(result));
    assert.equal(result.answer, undefined);
    assert.match(result.answerMiss ?? "", /pointed at a part that isn't on the page it was shown/, why(result));
  });
  const PRO = "How much is the Pro plan?";
  const proOn = (path: string) => [step(`Open ${path.slice(1)}`, { kind: "text_visible", text: "Pro" }, `Click the Open ${path.slice(1)} link`)];
  it("GOOD the same monthly price said twice in the Pro box is one price", async () => {
    const { result } = await run(PRO, brain(proOn("/pricing-twice"), ["Open pricing-twice"], points("Pro", [["amount", "$15.99 / month"], ["amount", "Then $15.99 billed monthly."]])));
    assert.equal(result.verdict, "pass", why(result));
    assert.equal(result.answer?.text, "Pro: $15.99 a month.", why(result));
  });
  it("TRAP two different monthly prices in the Pro box: NOT SURE, never one of them picked", async () => {
    const { result } = await run(PRO, brain(proOn("/pricing-two-monthly"), ["Open pricing-two-monthly"], points("Pro", [["amount", "$15.99 / month"], ["amount", "$19.99 / month"]])));
    assert.equal(result.verdict, "not_sure", why(result));
    assert.equal(result.answer, undefined);
    assert.match(result.answerMiss ?? "", /which price is monthly and which yearly couldn't be read|sits in another item's box|the page shows two different prices for "Pro"/, why(result));
  });
  it("TRAP a saved step whose check still says 'year' back, replayed: NOT SURE, never FAIL", async () => {
    const live = await run(GOAL, brain(yearlyPlan("/pricing"), ["Open pricing", "Yearly Save 53%"], YEARLY_PRO));
    assert.equal(live.result.verdict, "pass", why(live.result));
    const dir = mkdtempSync(join(tmpdir(), "cm-traps-qg1-saved-"));
    dirs.push(dir);
    const path = join(dir, "yearly.json");
    const save = live.save!;
    writeSaved(path, { ...save, steps: save.steps.map((s, i) => (i === save.steps.length - 1 ? { ...s, check: YEAR } : s)) });
    const { result } = await run(GOAL, undefined, { saved: readSaved(path) });
    assert.equal(result.verdict, "not_sure", why(result));
    assert.equal(result.answer, undefined);
    assert.match(result.steps.find((s) => s.verdict !== "passed")?.reason ?? "", /only says the question's own words back/, why(result));
  });
});
