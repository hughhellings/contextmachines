// A last step whose check the planner guessed from the goal's own words ("complete" in "complete the
// purchase"), unquoted, on a page that changed to say it went through another way ("Gift card sent"): not a
// FAIL outright. The goal judge is asked once; PASS only on its "holds" with quotes from the page (not the
// goal's words, not the typing, not there before), otherwise NOT SURE. A clear error on the page stays FAIL;
// a quoted check, the person's own steps, or a page that didn't change get no second opinion.
// Our own small local pages; no outside network, no AI.
//   node --test cli/guessed-goal-check.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { guessedFromGoalWords, judgedOutcome, pageErrorLine, secondOpinionWanted, successShift, type SecondOpinionCase } from "../packages/scanner/src/tester/judge.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("guessedFromGoalWords", () => {
  it("a word or two the planner took from the goal's words", () => {
    assert.equal(guessedFromGoalWords("complete", "buy a gift card for a@example.com and complete the purchase"), true);
    assert.equal(guessedFromGoalWords("Purchase complete", "complete the purchase"), true);
  });
  it("TRAP never one the goal quotes, asks to see, or the person's own steps name", () => {
    assert.equal(guessedFromGoalWords("complete", 'finish the order and check it says "Order complete"'), false);
    assert.equal(guessedFromGoalWords("welcome", "sign in and check the page says welcome"), false);
    assert.equal(guessedFromGoalWords("saved", "save the form and see saved"), false);
    assert.equal(guessedFromGoalWords("complete", "complete the purchase", ["Check it shows complete"]), false);
  });
  it("not words the goal doesn't have, nor a long check", () => {
    assert.equal(guessedFromGoalWords("thank you", "complete the purchase"), false);
    assert.equal(guessedFromGoalWords("the purchase is complete now", "the purchase is complete now"), false);
  });
});

describe("successShift and pageErrorLine", () => {
  const before = `  heading "Gift card" [level=1]\n  [e3] textbox "Email": \n  [e4] button "Complete purchase"`;
  it("a new line saying it went through", () => {
    const now = `  heading "Gift card" [level=1]\n  paragraph: Gift card sent to a@example.com\n  [e4] button "Complete purchase"`;
    assert.equal(successShift(before, now, ["a@example.com"]), "Gift card sent to a@example.com");
    assert.equal(pageErrorLine(now, before), undefined);
  });
  it("TRAP not a control's words, not a line that was there, not only the typing, not with no before", () => {
    assert.equal(successShift(before, `${before}\n  [e9] button "Done"`), undefined, "a button");
    assert.equal(successShift(`${before}\n  paragraph: Orders are sent in 2 days`, `${before}\n  paragraph: Orders are sent in 2 days`), undefined, "there before");
    assert.equal(successShift(before, `${before}\n  paragraph: done@example.org`, ["done@example.org"]), undefined, "only typed");
    assert.equal(successShift(undefined, `${before}\n  paragraph: Gift card sent`), undefined);
  });
  it("TRAP a new heading asking to complete or a bare 'done' is not a page saying it went through", () => {
    assert.equal(successShift(before, `${before}\n  heading "Complete your order" [level=2]`), undefined, "an ask, not an outcome");
    assert.equal(successShift(before, `${before}\n  paragraph: Done`), undefined, "a bare done");
    assert.equal(successShift(before, `${before}\n  paragraph: Your order is completed`), "Your order is completed");
  });
  it("TRAP an error said with a plain or curly apostrophe is an error", () => {
    assert.equal(pageErrorLine(`${before}\n  paragraph: We can't send this card`, before), "We can't send this card");
    assert.equal(pageErrorLine(`${before}\n  paragraph: We can’t send this card`, before), "We can’t send this card");
  });
  it("TRAP an error line: never success, and said as the error", () => {
    const now = `${before}\n  alert: Payment could not be completed`;
    assert.equal(successShift(before, now), undefined);
    assert.equal(pageErrorLine(now, before), "Payment could not be completed");
    assert.equal(pageErrorLine(`${before}\n  paragraph: Something went wrong`, before), "Something went wrong");
  });
});

describe("secondOpinionWanted with goalWordGuess", () => {
  const base: SecondOpinionCase = { check: { kind: "text_visible", text: "complete" }, last: true, failedOnCheck: true, ownActions: true, measuredOnly: false, goal: "buy a gift card and complete the purchase" };
  it("goal words alone: none, as before; with the measured success shift: one", () => {
    assert.equal(secondOpinionWanted(base), false);
    assert.equal(secondOpinionWanted({ ...base, goalWordGuess: true }), true);
  });
  it("TRAP never a quoted check, nor with --measured-only or on a step on the way", () => {
    assert.equal(secondOpinionWanted({ ...base, goal: 'buy a gift card and see "complete"', goalWordGuess: true }), false);
    assert.equal(secondOpinionWanted({ ...base, measuredOnly: true, goalWordGuess: true }), false);
    assert.equal(secondOpinionWanted({ ...base, last: false, goalWordGuess: true }), false);
  });
});

describe("judgedOutcome with the goal's words", () => {
  const outline = `  heading "Complete the purchase" [level=1]\n  paragraph: Gift card sent to a@example.com`;
  const holds = (evidence: string[]): JudgeAnswer => ({ reasoning: "it was sent", evidence, verdict: "holds" });
  const goal = "buy a gift card for a@example.com and complete the purchase";
  it("a quote of the page's own words holds", () => {
    assert.equal(judgedOutcome(holds(["Gift card sent to a@example.com"]), outline, false, { typed: ["a@example.com"], goal }).verdict, "holds");
  });
  it("TRAP a quote of only the goal's words (and the typing) is not sure", () => {
    assert.equal(judgedOutcome(holds(["Complete the purchase"]), outline, false, { typed: ["a@example.com"], goal }).verdict, "not_sure");
    assert.equal(judgedOutcome(holds(["Complete the purchase"]), outline, false, { typed: ["a@example.com"] }).verdict, "holds", "without the goal option, as before");
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages, end to end with a scripted brain

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];

/** What pressing the button shows, per page. */
const OUTCOMES: Record<string, string> = {
  sent: "<p>Reminder set for tomorrow at 9:00. It is on its way to your calendar.</p>",
  error: "<p role='alert'>Something went wrong: the reminder could not be saved.</p>",
  nothing: "",
};
const page = (kind: string) => `<!doctype html><html><head><title>Reminders</title></head><body>
<h1>New reminder</h1>
<label>When <input id="when" type="text"></label>
<button id="go" type="button">Set reminder</button>
<div id="out"></div>
<script>
document.getElementById('go').addEventListener('click', () => {
  document.getElementById('out').innerHTML = ${JSON.stringify(OUTCOMES[kind] ?? "")};
  document.getElementById('go').remove();
});
</script></body></html>`;

/** A page that only shows facts (its maker is Globex), where a thank-you banner appears by itself a moment after it loads: nothing the run did. */
const infoPage = `<!doctype html><html><head><title>Widget</title></head><body>
<h1>Widget</h1>
<table><tr><th>Maker</th><td>Globex</td></tr><tr><th>First made</th><td>1991</td></tr></table>
<div id="banner"></div>
<script>
setTimeout(() => { document.getElementById('banner').innerHTML = '<p>Thank you for visiting this Friday, please consider a donation.</p>'; }, 1200);
</script></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const kind = (req.url ?? "/").replace(/^\/|\?.*$/g, "") || "sent";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(kind === "info" ? infoPage : page(kind));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const ref = (snapshot: string, role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`).exec(snapshot)?.[1];
const GOAL = "set a reminder for tomorrow and complete the setup";
const PLAN = (text: string): PlannedStep[] => [{ title: "Make the reminder", intent: "Type tomorrow into When and press Set reminder", check: { kind: "text_visible", text } }];

async function go(kind: string, judge: ((input: JudgeInput) => JudgeAnswer) | undefined, o: { goal?: string; check?: string; plan?: PlannedStep[]; waitMs?: number } = {}) {
  const judged: JudgeInput[] = [];
  const brain: TesterBrain = {
    async plan() {
      return o.plan ?? PLAN(o.check ?? "complete");
    },
    async decide(input: DecideInput): Promise<Action> {
      const done = input.history.join("\n");
      const box = ref(input.snapshot, "textbox", "When");
      if (box && !/Filling/.test(done)) return { type: "fill", ref: box, value: "tomorrow" };
      const btn = ref(input.snapshot, "button", "Set reminder");
      if (btn && !/Set reminder/.test(done)) return { type: "click", ref: btn };
      return { type: "done" };
    },
    ...(judge ? { async judge(input: JudgeInput) { judged.push(input); return judge(input); } } : {}),
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-guessed-"));
  dirs.push(dir);
  const r = await runTest({ goal: o.goal ?? GOAL, url: `${origin}/${kind}`, dir, browser, brain, checkWaitMs: o.waitMs ?? 600, noMedia: true, on: () => {} });
  return { ...r, judged };
}
const why = (r: { result: { steps: { verdict: string; reason?: string }[] } }) => JSON.stringify(r.result.steps.map((s) => [s.verdict, s.reason]));
const holdsWith = (q: string) => (): JudgeAnswer => ({ reasoning: "The page says the reminder is set.", evidence: [q], verdict: "holds" });

describe("a guessed last-step check, end to end", () => {
  it("the page changed to say it went through, the judge quotes it: PASS, labelled as a second opinion", async () => {
    const r = await go("sent", holdsWith("Reminder set for tomorrow at 9:00. It is on its way to your calendar."));
    assert.equal(r.result.verdict, "pass", why(r));
    assert.equal(r.judged.length >= 1, true);
    assert.equal(r.result.steps.at(-1)!.judged?.by, "second opinion");
  });
  it("TRAP the judge isn't sure: NOT SURE, never PASS, never the guess's FAIL", async () => {
    const r = await go("sent", () => ({ reasoning: "can't tell", evidence: [], verdict: "not_sure" }));
    assert.equal(r.result.verdict, "not_sure", why(r));
  });
  // A goal that names nothing the run typed: a judge's "fails" about typed words is discounted to not sure (judgedOutcome), which stays NOT SURE.
  it("the page changed to say it went through, but the judge says it doesn't hold: FAIL as measured, naming the change and the judge's reason", async () => {
    const r = await go("sent", () => ({ reasoning: "the page says the reminder is for tomorrow at 9:00, but the setup was never completed", evidence: [], verdict: "fails" }), { goal: "set a reminder and complete the setup" });
    assert.equal(r.result.verdict, "fail", why(r));
    assert.ok(r.judged.length >= 1, "the judge was asked");
    const reason = r.result.steps.at(-1)!.reason ?? "";
    assert.match(reason, /agreed it doesn't hold/, why(r));
    assert.match(reason, /Reminder set for tomorrow/, why(r));
    assert.match(reason, /setup was never completed/, why(r));
    assert.doesNotMatch(reason, /\.\./, "no double full stop where the check's reason meets the page's change");
  });
  it("TRAP the judge says it doesn't hold: never a PASS, never NOT SURE", async () => {
    const r = await go("sent", () => ({ reasoning: "the claim is contradicted", evidence: ["Reminder set for tomorrow at 9:00. It is on its way to your calendar."], verdict: "fails" }), { goal: "set a reminder and complete the setup" });
    assert.notEqual(r.result.verdict, "pass", why(r));
    assert.notEqual(r.result.verdict, "not_sure", why(r));
  });
  const INFO_GOAL = "look at the info box and check the widget was made by Acme";
  const INFO_PLAN: PlannedStep[] = [{ title: "Look at the info box", intent: "Look at the info box", check: { kind: "text_visible", text: "Acme" } }];
  it("a look-only goal, a guessed name that isn't on the page, a thank-you banner shows by itself, the judge says it doesn't hold: FAIL", async () => {
    const r = await go("info", () => ({ reasoning: "the maker in the info box is Globex, not Acme", evidence: [], verdict: "fails" }), { goal: INFO_GOAL, plan: INFO_PLAN, waitMs: 2500 });
    assert.equal(r.result.verdict, "fail", why(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", /Globex, not Acme/, why(r));
  });
  it("TRAP the same look-only page, the judge isn't sure: NOT SURE, never PASS", async () => {
    const r = await go("info", () => ({ reasoning: "can't tell", evidence: [], verdict: "not_sure" }), { goal: INFO_GOAL, plan: INFO_PLAN, waitMs: 2500 });
    assert.equal(r.result.verdict, "not_sure", why(r));
  });
  it("TRAP the judge quotes only the goal's words: NOT SURE", async () => {
    const r = await go("sent", holdsWith("Reminder set for tomorrow"));
    assert.equal(r.result.verdict, "not_sure", why(r));
  });
  it("TRAP a clear error on the page: FAIL, and the judge isn't asked to overrule it", async () => {
    const r = await go("error", holdsWith("Something went wrong: the reminder could not be saved."));
    assert.equal(r.result.verdict, "fail", why(r));
  });
  it("TRAP nothing on the page changed to say so: FAIL as measured", async () => {
    const r = await go("nothing", holdsWith("New reminder"));
    assert.equal(r.result.verdict, "fail", why(r));
  });
  it("TRAP the goal quotes the check's words: FAIL, no second opinion", async () => {
    const r = await go("sent", holdsWith("Reminder set for tomorrow at 9:00. It is on its way to your calendar."), { goal: 'set a reminder for tomorrow and check it says "setup complete"', check: "setup complete" });
    assert.equal(r.result.verdict, "fail", why(r));
  });
});
