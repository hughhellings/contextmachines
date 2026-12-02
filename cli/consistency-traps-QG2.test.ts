// QG2: a FACT question's check that names its subject or a page of its own ("Founded in", "About us", "Returns") is
// the plan's: kept, so the run answers on a working site and FAILs where the site lacks it. A check the tester wrote
// in place of the plan's (a guessed price mended to "Pro", a "subscription" said back mended to the address) never
// FAILs on a working page: its miss is NOT SURE. An end page that reads as an error page ("Something went wrong") is
// the site's own FAIL. Each trap has a GOOD twin. The real tester runs each on a local site with a scripted AI (no
// AI, no network).
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-QG2.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { readSaved, writeSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, AnswerInput, AnswerReply, Check, DecideInput, PickedValue, PlannedStep, TesterBrain, TestResult } from "../packages/scanner/src/tester/types.ts";

const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><header><nav><a href="/">Home</a></nav></header><main>${body}</main></body></html>`;
/** A page that loads (HTTP 200) and only says the site failed. */
const FAILED = page("Acme", "<h1>Something went wrong</h1><p>Please try again later.</p>");
const card = (name: string, price: string) => `<article><h3>${name}</h3><p>${price}</p></article>`;

const PAGES: Record<string, string> = {
  "/about": page("About", "<h1>About us</h1><p>Founded in 2015 in Leeds.</p>"),
  "/about-unsaid": page("About", "<h1>About us</h1><p>Our story is coming soon.</p>"),
  "/team": page("About", "<h1>About us</h1><ul><li>Jane Doe, CTO</li><li>John Roe, CEO</li></ul>"),
  "/team-failed": FAILED,
  "/returns": page("Returns", "<h1>Returns</h1><section><h2>Return window for shoes</h2><p>Shoes can be sent back within 30 days.</p></section>"),
  "/returns-unsaid": page("Help", "<h1>Help</h1><p>Write to us with any question.</p>"),
  "/plans": page("Plans", `<h1>Plans</h1>${card("Free", "£0 / month")}${card("Pro", "£29 / month")}`),
  "/plans-nopro": page("Plans", `<h1>Plans</h1>${card("Free", "£0 / month")}${card("Basic", "£9 / month")}`),
  "/plans-failed": FAILED,
  "/yearly": page("Plans", `<h1>Plans</h1>${card("Free", "£0 / month")}${card("Pro", "£89 / year")}`),
  "/yearly-failed": FAILED,
};
const HOME = page("Acme", `<h1>Acme</h1><ul>${Object.keys(PAGES).map((p) => `<li><a href="${p}">Open ${p.slice(1)}</a></li>`).join("")}</ul>`);

let site: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];
before(async () => {
  site = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const html = req.method !== "GET" ? undefined : path === "/" ? HOME : PAGES[path];
    if (html) res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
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
 * The AI's pointers, found in the view it is handed the way a reader would: the item as the box over the line naming it
 * (none: no item, the box is found as the subject's), then each piece as the line holding its words (under the item
 * first), with what it holds and, for a piece holding several, which one.
 */
const points =
  (item: string, values: [PickedValue["what"], string, string?][]): Reply =>
  ({ view }) => {
    const lines = viewLines(view);
    const named = item ? (lineWith(lines, `"${item}"`) ?? lineWith(lines, item)) : undefined;
    const box = named ? parentOf(lines, named) : undefined;
    const scope = box ? [box, ...under(lines, box)] : lines;
    const find = (words: string) => (lineWith(scope, words) ?? lineWith(lines, words))?.ref ?? "e9999";
    return { found: true, missing: "none", item: box?.ref ?? "", values: values.map(([what, words, which]) => ({ ref: find(words), what, which: which ?? "" })), yesno: "none" };
  };

/** A scripted AI: it plans one step that opens `path` with `check`, every time it is asked; that step presses the link once. */
function brain(path: string, check: Check, reply: Reply): TesterBrain {
  const link = `Open ${path.slice(1)}`;
  const plan: PlannedStep[] = [{ title: link, intent: `Click the ${link} link`, check }];
  let pressed = false;
  return {
    async plan() {
      return plan;
    },
    async decide(i: DecideInput): Promise<Action> {
      if (pressed) return { type: "done" };
      pressed = true;
      const m = new RegExp(`\\[(e\\d+)\\] link "${link}"`).exec(i.snapshot);
      return { type: "click", ref: m ? m[1]! : "e9999" };
    },
    async answer(input: AnswerInput) {
      return reply(input);
    },
  };
}
const text = (t: string): Check => ({ kind: "text_visible", text: t });

async function run(goal: string, b: TesterBrain | undefined, o: { saved?: SavedTest } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-qg2-"));
  dirs.push(dir);
  return runTest({ url: `${base}/`, dir, browser, checkWaitMs: 1500, goal, ...(b ? { brain: b } : {}), ...(o.saved ? { saved: o.saved } : {}), noMedia: true, measuredOnly: true });
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, answer: r.answer?.text, miss: r.answerMiss, steps: r.steps.map((s) => [s.verdict, s.check, s.reason]) });
function passes(r: TestResult, answer: string) {
  assert.equal(r.verdict, "pass", why(r));
  assert.equal(r.answer?.text, answer, why(r));
}
function fails(r: TestResult, said: RegExp) {
  assert.equal(r.verdict, "fail", why(r));
  assert.equal(r.answer, undefined, why(r));
  assert.match(r.steps.at(-1)?.reason ?? "", said, why(r));
}
function unsure(r: TestResult, said: RegExp) {
  assert.equal(r.verdict, "not_sure", why(r));
  assert.equal(r.answer, undefined, why(r));
  assert.match(r.steps.at(-1)?.reason ?? "", said, why(r));
}

const FOUNDED = "What year was the company founded?";
const CEO = "Who is the CEO?";
const RETURNS = "How long is the return window for shoes?";
const PRO = "How much is the Pro plan?";
const YEARLY = "how much is the yearly subscription";
const FOUNDED_REPLY = points("", [["date", "Founded in 2015 in Leeds."]]);
const CEO_REPLY = points("", [["name", "John Roe, CEO", "John Roe"]]);
const RETURNS_REPLY = points("Return window for shoes", [["duration", "Shoes can be sent back within 30 days."]]);
const PRO_REPLY = points("Pro", [["amount", "£29 / month"]]);

describe("QG2 a question's own checks are kept, the tester's own never FAIL a working site", { concurrency: 2 }, () => {
  it("GOOD 'Founded in' names the subject: kept, and the year is the answer", async () => {
    const { result } = await run(FOUNDED, brain("/about", text("Founded in"), FOUNDED_REPLY));
    assert.equal(result.verdict, "pass", why(result));
    assert.deepEqual(result.steps.at(-1)?.check, text("Founded in"));
    assert.match(result.answer?.text ?? "", /2015/, why(result));
  });
  it("TRAP 'Founded in' on a page that never says it: FAIL, the plan's own check", async () => {
    fails((await run(FOUNDED, brain("/about-unsaid", text("Founded in"), FOUNDED_REPLY))).result, /the check didn't hold: expected the page shows "Founded in"/);
  });
  it("GOOD 'About us' for the CEO is a page of its own, not the question's words: kept, and the name is the answer", async () => {
    passes((await run(CEO, brain("/team", text("About us"), CEO_REPLY))).result, "CEO: John Roe.");
  });
  it("TRAP 'About us' on a page that says something went wrong: FAIL", async () => {
    fails((await run(CEO, brain("/team-failed", text("About us"), CEO_REPLY))).result, /the check didn't hold: expected the page shows "About us"/);
  });
  it("GOOD 'Returns' for the return window: kept, and the window is the answer", async () => {
    const { result } = await run(RETURNS, brain("/returns", text("Returns"), RETURNS_REPLY));
    assert.equal(result.verdict, "pass", why(result));
    assert.match(result.answer?.text ?? "", /30 days/, why(result));
  });
  it("TRAP 'Returns' on a page that never shows it: FAIL, the plan's own check", async () => {
    fails((await run(RETURNS, brain("/returns-unsaid", text("Returns"), RETURNS_REPLY))).result, /the check didn't hold: expected the page shows "Returns"/);
  });
  it("GOOD a guessed price is mended to 'Pro', which holds: the price is the answer", async () => {
    passes((await run(PRO, brain("/plans", text("£29"), PRO_REPLY))).result, "Pro: £29 a month.");
  });
  it("TRAP the mended 'Pro' misses on a working page: NOT SURE, never FAIL", async () => {
    unsure((await run(PRO, brain("/plans-nopro", text("£29"), PRO_REPLY))).result, /was written by the tester in place of the plan's/);
  });
  it("TRAP the mended 'Pro' misses on a page that says something went wrong: FAIL, the site's own", async () => {
    fails((await run(PRO, brain("/plans-failed", text("£29"), PRO_REPLY))).result, /the page it reached is an error page: it says "Something went wrong"/);
  });
  it("GOOD 'subscription' said back is mended to the address: the yearly price is the answer", async () => {
    passes((await run(YEARLY, brain("/yearly", text("subscription"), points("Pro", [["amount", "£89 / year"]])))).result, "Pro: £89 a year.");
  });
  it("TRAP 'subscription' said back, on a page that says something went wrong: FAIL, the site's own", async () => {
    fails((await run(YEARLY, brain("/yearly-failed", text("subscription"), () => ({ found: false, missing: "not_on_page", item: "", values: [], yesno: "none" })))).result, /the page it reached is an error page: it says "Something went wrong"/);
  });
  it("a saved test keeps the mended mark: its miss on replay is NOT SURE; the same check unmarked FAILs", async () => {
    const live = await run(PRO, brain("/plans", text("£29"), PRO_REPLY));
    assert.equal(live.result.verdict, "pass", why(live.result));
    const dir = mkdtempSync(join(tmpdir(), "cm-traps-qg2-saved-"));
    dirs.push(dir);
    const replay = async (check: Check) => {
      const path = join(dir, "pro.json");
      writeSaved(path, { ...live.save!, steps: live.save!.steps.map((s) => ({ ...s, check })) });
      return (await run(PRO, undefined, { saved: readSaved(path) })).result;
    };
    unsure(await replay({ kind: "text_visible", text: "Enterprise", mended: true }), /was written by the tester in place of the plan's/);
    assert.equal((await replay(text("Enterprise"))).verdict, "fail");
  });
});
