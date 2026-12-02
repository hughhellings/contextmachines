// Walked, the guide's middle level: every step done and its own check measured, only the end page not confirmed
// against the goal (the engine's TestResult.endUnconfirmed). Trap-style: a step that failed, was blocked, refused a
// press or was passed by an AI judge is never walked; nor a fact guide with no fact read, a bot wall, a stopped run,
// or a stop before a last press (that stays proven up to it); a strict proven run stays proven. Then how a walked
// guide is said (guide.json, guide.md, guide.html, the terminal, --json), checked again, and where the engine says
// the end alone fell short (reachVerdict's `end`).
//   node --test --test-concurrency=6 cli/guide-walked.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { guideOnlyLooks, reachVerdict, type ReachFacts } from "../packages/scanner/src/tester/run.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { checkOf, CHECK_EXIT } from "./guide-check.ts";
import { guideJson, guideLines, guideRank, guideSummary, guideVerdict, GUIDE_EXIT } from "./guide-command.ts";
import { guideHtml, guideMarkdown, guideOf, walkedOf, WALKED_LOOK, type Guide, type GuideStep } from "./guide-writer.ts";
import { colors } from "./term.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "guide");
/** The invite run: two steps, both passed and measured (element_visible, text_visible). */
const fixture = (): TestResult => JSON.parse(readFileSync(join(FIXTURE, "result.json"), "utf8"));
const END = "the page's main heading (\"Team\") doesn't name the invite page alone";
/** A goal that only looks: the fixture's own goal ("Invite a teammate as an editor") changes something, never walked. */
const LOOKS = "Open the team settings, and check you end up on the invite page";

/** The fixture as a NOT SURE whose last step only the end page's check lowered. */
function endOnly(more: (r: TestResult) => void = () => {}): TestResult {
  const r = fixture();
  r.goal = LOOKS;
  r.verdict = "not_sure";
  r.passed = 1;
  delete r.passKind;
  Object.assign(r.steps[1]!, { verdict: "not_sure", reason: `every step passed (…), but reaching the page the goal asks for isn't shown: ${END}` });
  r.endUnconfirmed = END;
  more(r);
  return r;
}

/** The fixture as a reach-only PASS whose goal named nothing to check on the page. */
function reachedOnly(more: (r: TestResult) => void = () => {}): TestResult {
  const r = fixture();
  r.goal = LOOKS;
  r.passKind = "reached";
  r.reached = "reached the page; the goal named nothing to check on it";
  r.endUnconfirmed = r.reached;
  more(r);
  return r;
}

describe("walked only where the end alone is unconfirmed (traps)", () => {
  it("a run whose every step is measured and only its end page unconfirmed IS walked; a reached-only pass too", () => {
    assert.equal(walkedOf(endOnly()), true);
    assert.equal(walkedOf(reachedOnly()), true);
  });
  it("TRAP the strict proven run stays proven, never walked", () => {
    const { guide } = guideOf(fixture());
    assert.equal(guide.proven, true);
    assert.equal(guide.walked, undefined);
    assert.equal(guide.status, "Proven on 1 December 2026");
    // A measured pass is proven whatever else is set: walked is never above it.
    assert.equal(guideOf(reachedOnly((r) => (r.passKind = "measured"))).guide.proven, true);
  });
  it("TRAP no signal from the engine: never walked, whatever the step reasons say", () => {
    assert.equal(walkedOf(endOnly((r) => delete r.endUnconfirmed)), false);
    assert.equal(walkedOf(reachedOnly((r) => delete r.endUnconfirmed)), false);
  });
  it("TRAP a step check that failed is never walked", () => {
    const r = endOnly((x) => {
      x.verdict = "fail";
      Object.assign(x.steps[1]!, { verdict: "failed", reason: "the check didn't hold" });
    });
    assert.equal(walkedOf(r), false);
    assert.equal(guideOf(r).guide.walked, undefined);
    // An earlier step not passed, with the last lowered by the end: never walked.
    assert.equal(walkedOf(endOnly((x) => Object.assign(x.steps[0]!, { verdict: "not_sure", reason: "not sure" }))), false);
    assert.equal(walkedOf(endOnly((x) => Object.assign(x.steps[0]!, { verdict: "skipped" }))), false);
  });
  it("TRAP a step that passed only by the AI judge is never walked", () => {
    assert.equal(walkedOf(endOnly((r) => (r.steps[0]!.judged = { by: "check", reason: "looks right", image: true }))), false);
    assert.equal(walkedOf(endOnly((r) => (r.steps[1]!.check = { kind: "judged", claim: "the invite page shows" } as never))), false);
    assert.equal(walkedOf(reachedOnly((r) => (r.steps[1]!.judged = { by: "second opinion", reason: "fine", image: false }))), false);
    assert.equal(walkedOf(endOnly((r) => (r.goalJudge = { verdict: "fails", reason: "no invite" } as TestResult["goalJudge"]))), false);
  });
  it("TRAP a fact guide with no fact read is never walked", () => {
    const r = endOnly((x) => (x.goal = "How to find the price of the Pro plan"));
    assert.equal(walkedOf(r), false);
    assert.equal(guideOf(r).guide.walked, undefined);
    // The fact read: walked again.
    assert.equal(walkedOf(endOnly((x) => Object.assign(x, { goal: "How to find the price of the Pro plan", answer: { kind: "fact", text: "$9" } }))), true);
  });
  it("TRAP a bot wall, a stopped run, a sign-in code, a refused press, a blocked step: never walked", () => {
    assert.equal(walkedOf(endOnly((r) => (r.botWall = "a bot check"))), false);
    assert.equal(walkedOf(endOnly((r) => (r.stopped = "out of time"))), false);
    assert.equal(walkedOf(endOnly((r) => (r.code = "AUTH_ACCOUNT_NEEDED" as never))), false);
    assert.equal(walkedOf(endOnly((r) => (r.steps[0]!.actions[0]!.blocked = true as never))), false);
    assert.equal(walkedOf(endOnly((r) => Object.assign(r, { verdict: "blocked" }))), false);
    assert.equal(walkedOf(endOnly((r) => (r.steps[1]!.blockedGroup = "bot_wall" as never))), false);
  });
  it("TRAP a weak pass, or a reached pass that named what it should have checked, is never walked", () => {
    assert.equal(walkedOf(reachedOnly((r) => Object.assign(r, { passKind: "weak", passNote: "only a label" }))), false);
    assert.equal(walkedOf(reachedOnly((r) => Object.assign(r, { passKind: "judged" }))), false);
  });
  it("TRAP a goal that saves, makes, deletes or sends: never walked, its steps may hold by address on a form that never saved", () => {
    for (const goal of ["Save the report, and check you end up on the reports page", "Delete the draft, and check you end up on the drafts page", "Create a new project, and check you end up on the projects page", "Invite a teammate as an editor"]) {
      assert.equal(guideOnlyLooks(goal), false, goal);
      assert.equal(walkedOf(endOnly((r) => (r.goal = goal))), false, goal);
      assert.equal(walkedOf(reachedOnly((r) => (r.goal = goal))), false, goal);
      const { guide } = guideOf(endOnly((r) => (r.goal = goal)));
      assert.equal(guide.walked, undefined, goal);
      assert.match(guide.status, /^Not proven: /, goal);
    }
  });
  it("TRAP a looking goal whose goal card names an action: never walked by the engine", () => {
    assert.equal(guideOnlyLooks(LOOKS), true);
    assert.equal(guideOnlyLooks(LOOKS, { actions: ["Open the team settings"] }), true);
    assert.equal(guideOnlyLooks(LOOKS, { actions: ["Save the invite"] }), false);
  });
  it("a search on the way only looks; an action after it that changes something still counts", () => {
    assert.equal(guideOnlyLooks(LOOKS, { actions: ["search for the rails gem", "open the rails gem page"] }), true);
    assert.equal(guideOnlyLooks(LOOKS, { actions: ["Look up the wget formula"] }), true);
    assert.equal(guideOnlyLooks(LOOKS, { actions: ["search for the rails gem", "add it to my favourites"] }), false);
    assert.equal(guideOnlyLooks("Search for the rails gem and save it", { actions: ["search for the rails gem"] }), false);
  });
  it("TRAP no step that checked anything: never walked", () => {
    assert.equal(walkedOf(endOnly((r) => r.steps.forEach((s) => (s.check = { kind: "none" })))), false);
  });
  it("TRAP a stop before a last press stays proven up to it, never walked", () => {
    const shot = (n: number) => ({ viewport: { width: 800, height: 500 }, url: "https://app.example.test/team", title: "Team", shot: `action-${n}-1.jpg`, box: { x: 10, y: 10, width: 80, height: 30 } });
    const r = {
      goal: "Invite a member",
      url: "https://app.example.test/",
      verdict: "blocked",
      endUnconfirmed: END,
      steps: [
        { n: 1, title: "Open Team", intent: "Open Team", check: { kind: "text_visible", text: "Team" }, verdict: "passed", actions: [{ label: "Clicking Team", at: 0, record: { kind: "click", target: { role: "link", name: "Team" }, ...shot(1) } }], ms: 1, at: 0 },
        { n: 2, title: "Invite a member", intent: "Press Invite", check: { kind: "none" }, verdict: "blocked", actions: [{ label: "Stopped before Invite", at: 1, blocked: true, record: { kind: "click", target: { role: "button", name: "Invite" }, ...shot(2) } }], ms: 1, at: 1 },
      ],
      passed: 1,
      ms: 1,
      startedAt: "2026-12-01T12:00:00.000Z",
      actions: 2,
      friction: [],
    } as unknown as TestResult;
    assert.equal(walkedOf(r), false);
    const { guide } = guideOf(r);
    assert.equal(guide.walked, undefined);
    assert.match(guide.status, /^Proven up to step 2 on /);
  });
  it("TRAP a guide that can't show an action is not proven, never walked", () => {
    const r = endOnly((x) => delete (x.steps[1]!.actions[0] as { record?: unknown }).record);
    const { guide } = guideOf(r);
    assert.equal(guide.walked, undefined);
    assert.match(guide.status, /^Not proven: /);
    assert.ok(guide.steps.some((s) => s.unproven), "its steps from where it stopped are marked");
  });
});

describe("how a walked guide is said", () => {
  const { guide } = guideOf(endOnly());
  it("guide.json: proven false, walked true, the walked status and why", () => {
    assert.equal(guide.proven, false);
    assert.equal(guide.walked, true);
    assert.equal(guide.status, "Walked on 1 December 2026: every step done and checked; the end page wasn't independently confirmed");
    assert.match(guide.why ?? "", /doesn't name the invite page alone/);
    assert.equal(guide.stoppedAt, undefined);
    assert.ok(!guide.steps.some((s) => s.unproven), "no step is marked not proven: each was checked");
  });
  it("guide.md and guide.html: the status line, and one line pointing to the last photo", () => {
    const md = guideMarkdown(guide);
    assert.match(md, /^\*\*Walked on 1 December 2026: every step done and checked; the end page wasn't independently confirmed\*\*/m);
    assert.equal(md.split(WALKED_LOOK).length, 2);
    assert.doesNotMatch(md, /Proven on|Not proven|_\(not proven\)_/);
    const html = guideHtml(guide);
    assert.match(html, /<span class="status walked">Walked on 1 December 2026/);
    assert.match(html, /<p class="look">Look at the last step&#39;s photo/);
    assert.doesNotMatch(html, /Proven on|Not proven/);
  });
  it("the terminal: ☑ N steps · walked (end not confirmed); exit 0, as proven; --json says walked", () => {
    assert.equal(guideSummary(guide), `${guide.steps.length} steps · walked (end not confirmed)`);
    assert.deepEqual(guideVerdict(guide), { word: "walked", exit: GUIDE_EXIT.proven, proven: false });
    const done = { guide, exit: 0, dir: "/g/invite", html: "/g/invite/guide.html", md: "/g/invite/guide.md", json: "/g/invite/guide.json" };
    const lines = guideLines(done, { c: colors(false), shown: (p) => p, again: "again" });
    assert.equal(lines[0], `☑ ${guide.steps.length} steps · walked (end not confirmed)`);
    const j = guideJson(done);
    assert.deepEqual([j.verdict, j.proven, j.walked, j.exit], ["walked", false, true, 0]);
  });
  it("ranks: proven and proven up to above walked, walked above not proven", () => {
    assert.equal(guideRank({ proven: true }), 2);
    assert.equal(guideRank({ proven: false, stoppedBefore: 3 }), 2);
    assert.equal(guideRank({ proven: false, walked: true }), 1);
    assert.equal(guideRank({ proven: false }), 0);
  });
});

describe("guide check of a walked guide", () => {
  const step = (n: number, says: string): GuideStep => ({ n, says, boxes: [], url: "x", title: "x" });
  const A = [step(1, "Click the **Team** link"), step(2, "Click the **Invite** button")];
  const proven = (steps = A): Guide => ({ goal: "How to x", url: "http://x/", host: "x", verdict: "pass", proven: true, status: "Proven on 1 December 2026", checkedAt: "2026-12-01T00:00:00.000Z", steps });
  const walked = (steps = A): Guide => ({ ...proven(steps), verdict: "not_sure", proven: false, walked: true, status: "Walked on 1 December 2026: …" });
  const notProven = (steps = A): Guide => ({ ...proven(steps), verdict: "not_sure", proven: false, status: "Not proven: stopped at step 2", stoppedAt: 2 });
  it("walked → walked: still walks (0)", () => {
    assert.deepEqual(checkOf(walked(), walked(), false), { verdict: "still walks", says: "still walks", exit: CHECK_EXIT.works });
  });
  it("TRAP proven → walked: changed, the end no longer confirmed (4), never still works", () => {
    assert.deepEqual(checkOf(proven(), walked(), false), { verdict: "changed", says: "changed: the end is no longer confirmed", exit: CHECK_EXIT.changed });
  });
  it("walked → proven, the same steps: still works (0); healed or other words: changed", () => {
    assert.deepEqual(checkOf(walked(), proven(), false), { verdict: "still works", says: "still works", exit: CHECK_EXIT.works });
    assert.equal(checkOf(walked(), proven(), true).verdict, "changed");
    assert.equal(checkOf(walked(), proven([A[0]!, step(2, "Click the **Add** button")]), false).verdict, "changed");
  });
  it("TRAP walked → worse: broken (1), never still walks; a heal or other words: changed, never still walks", () => {
    assert.deepEqual(checkOf(walked(), notProven(), false), { verdict: "broken", says: "broken at step 2", at: 2, exit: CHECK_EXIT.broken });
    assert.equal(checkOf(walked(), walked(), true).verdict, "changed");
    assert.equal(checkOf(walked(), walked([A[0]!]), false).verdict, "changed");
  });
  it("never proven → walked: changed, now walked (4)", () => {
    assert.deepEqual(checkOf(notProven(), walked(), false), { verdict: "changed", says: "changed: now walked", exit: CHECK_EXIT.changed });
  });
});

describe("the engine: only naming the end page marks a reach-only NOT SURE as the end's alone (reachVerdict end)", () => {
  const GOAL = "Find the zephyr plugin, and check you end up on the zephyr page.";
  const page: ReachFacts = { start: "http://x/", end: "http://x/search?q=zephyr", title: "Search", heading: 'Results for "zephyr"', headings: [], text: 400, mainLines: ['Results for "zephyr"', "zephyr", "zephyr-pro"], pressed: ["Search zephyr"] };
  const card = { has: true, status: "held" as const, held: "the page reached is zephyr", byName: false };
  it("a guide's end heading that doesn't name the place alone: the end's alone", () => {
    const v = reachVerdict(page, card, GOAL, { holds: false }, { guide: true });
    assert.equal(v.verdict, "not_sure");
    assert.equal(v.verdict === "not_sure" && v.end, true);
  });
  it("TRAP a fact guide, a page problem, a sign-in wall, a sibling's page: never the end's alone", () => {
    const end = (v: ReturnType<typeof reachVerdict>) => v.verdict === "not_sure" && v.end === true;
    assert.equal(end(reachVerdict(page, card, "Find the price of zephyr", { holds: false }, { guide: true })), false);
    assert.equal(end(reachVerdict({ ...page, status: 500 }, card, GOAL, { holds: false }, { guide: true })), false);
    assert.equal(end(reachVerdict({ ...page, end: page.start }, card, GOAL, { holds: false }, { guide: true })), false);
    assert.equal(end(reachVerdict({ ...page, wall: { password: true } }, card, GOAL, { holds: false }, { guide: true })), false);
    assert.equal(end(reachVerdict({ ...page, contra: { shown: "zephyr-pro", asked: "zephyr" } }, card, GOAL, { holds: false }, { guide: true })), false);
    assert.equal(end(reachVerdict(undefined, card, GOAL, { holds: false }, { guide: true })), false);
  });
  it("TRAP a goal that asks to check something nothing measured: never the end's alone", () => {
    const v = reachVerdict({ ...page, heading: "zephyr" }, { has: false }, "Open the zephyr page and check it says Version 2.1", { holds: false });
    assert.equal(v.verdict, "not_sure");
    assert.equal(v.verdict === "not_sure" && v.end, undefined);
  });
});
