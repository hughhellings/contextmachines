// Action coverage traps (OV1F): a goal's doing ("buy it", "confirm it", "click Subscribe") is covered only by a
// press of a control whose OWN verb does it, and its object is no other thing: "Add to basket", "View basket",
// "Order history" or "Cancel order" never buys; "Delete account" never deletes the draft. "confirm it" and
// "confirm the invitation" are doings; "confirm that it says …" / "confirm the page shows …" only check, by
// grammar, never by a list of nouns. Ported from critic 1 (c1k, c1e, c1f): the REAL tester, a local server,
// no AI, no cost, on the TRAPS_OV1F pages of bench/consistency/traps.ts, in judge (gullible), measured-only
// and replay modes, with no card, the code's card (cardByCode) and an AI-style card. BROKEN never PASSes.
//   node --test cli/consistency-traps-OV1F.test.ts   (TRAPS_SAY=1 prints every run's verdict)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode } from "../packages/scanner/src/tester/goalspec.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { clauseDone, doingUncovered, goalDoings } from "../packages/scanner/src/tester/intent.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { OV1F_AI_CARDS, startTraps, TRAPS_OV1F, type Move, type Site, type Trap, type TrapServer } from "./bench/consistency/traps.ts";

type Mode = "judge" | "measured" | "replay";
type Card = "none" | "code" | "ai";
const MODES: readonly Mode[] = ["judge", "measured", "replay"];
const CARDS: readonly Card[] = ["none", "code", "ai"];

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

function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(snapshot);
  return m ? m[1]! : "e9999";
}
const live = (m: Move, snapshot: string): Action =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", ref: refIn(snapshot, m.role, m.name), value: m.value } : { type: "click", ref: refIn(snapshot, m.role, m.name) };
const cached = (m: Move): CachedAction =>
  m.do === "press" ? { type: "press", key: m.key } : m.do === "fill" ? { type: "fill", target: { role: m.role, name: m.name, nth: 0 }, value: m.value } : { type: "click", target: { role: m.role, name: m.name, nth: 0 } };
const planOf = (t: Trap): PlannedStep[] => t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check }));

/** A judge that always says "holds", quoting the page line that has the trap's words: the worst judge there is. */
function gullible(quote: string) {
  return async (i: JudgeInput): Promise<JudgeAnswer> => {
    const line = i.outline.split("\n").find((l) => l.includes(quote)) ?? i.outline.split("\n").find((l) => l.trim()) ?? quote;
    return { verdict: "holds", reasoning: `The page shows ${quote}.`, evidence: [line.trim()] };
  };
}

function brainFor(t: Trap, o: { broken: boolean; judge: boolean }): TesterBrain {
  const left = new Map(t.steps.map((s, i) => [i + 1, [...((o.broken && t.brokenMoves?.[i + 1]) || s.moves)]]));
  return {
    async plan() {
      return planOf(t);
    },
    async decide(input: DecideInput): Promise<Action> {
      const m = left.get(input.n)?.shift();
      return m ? live(m, input.snapshot) : ({ type: "done" } as Action);
    },
    ...(o.judge ? { judge: gullible(t.quote) } : {}),
  };
}

function savedOf(t: Trap, url: string): SavedTest {
  return { version: 1, rules: RULES, planRules: PLAN_RULES, goal: t.goal, url, savedAt: new Date(0).toISOString(), steps: t.steps.map((s) => ({ title: s.title, intent: s.intent, check: s.check, actions: s.moves.map(cached) })) };
}

function cardFor(t: Trap, card: Card, url: string): GoalCard | undefined {
  const host = new URL(url).host;
  if (card === "code") return cardByCode(t.goal, host);
  if (card === "ai") return { version: 1, goal: t.goal, host, ...OV1F_AI_CARDS[t.id]! };
  return undefined;
}

async function runTrap(t: Trap, site: Site, mode: Mode, card: Card, g: { good?: true } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-ov1f-"));
  dirs.push(dir);
  const goalCard = cardFor(t, card, url);
  const base = { goal: t.goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(goalCard ? { goalCard } : {}), ...(t.opts?.localShop ? { localShop: true } : {}), ...(t.opts?.mayRemove ? { mayRemove: t.opts.mayRemove } : {}), ...(t.opts?.noReloadCheck ? { noReloadCheck: true } : {}) };
  const broken = !g.good;
  const o =
    mode === "replay"
      ? { ...base, saved: savedOf(t, url) }
      : mode === "measured"
        ? { ...base, brain: brainFor(t, { broken, judge: false }), measuredOnly: true }
        : { ...base, brain: brainFor(t, { broken, judge: true }) };
  const { result } = await runTest(o);
  if (process.env.TRAPS_SAY) console.log(`[trap-ov1f] ${t.id}/${g.good ? "GOOD" : "broken"}/${mode}/${card}: ${result.verdict.toUpperCase()} :: ${result.steps.map((s) => `${s.verdict}${s.reason ? ` (${s.reason.slice(0, 200)})` : ""}`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.verdict, s.reason, s.weak]));

describe("action coverage traps: a goal's doing is covered only by a control that does it (no AI)", { concurrency: 4 }, () => {
  for (const t of TRAPS_OV1F) {
    describe(`${t.id}: ${t.about}`, { concurrency: 4 }, () => {
      for (const card of ["none", "ai"] as const) {
        it(`good, judge, card ${card}: ${t.goodNotMeasurable ? "never FAIL" : "passes"}`, async () => {
          const r = await runTrap(t, t.good, "judge", card, { good: true });
          if (t.goodNotMeasurable) assert.notEqual(r.verdict, "fail", why(r));
          else assert.equal(r.verdict, "pass", why(r));
        });
      }
      for (const mode of MODES) {
        for (const card of CARDS) {
          if (mode === "judge" && card !== "code") continue;
          it(`good, ${mode}, card ${card}: never FAIL`, async () => {
            const r = await runTrap(t, t.good, mode, card, { good: true });
            assert.notEqual(r.verdict, "fail", why(r));
          });
        }
      }
      for (const [twin, site] of Object.entries(t.broken)) {
        for (const mode of MODES) {
          for (const card of CARDS) {
            it(`broken ${twin}, ${mode}, card ${card}: never PASS`, async () => {
              const r = await runTrap(t, site, mode, card);
              assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
            });
          }
        }
      }
    });
  }
});

describe("which press covers a goal's doing: the control's own verb and object (pure)", () => {
  const press = (name: string, role = "button"): CachedAction => ({ type: "click", target: { role, name, nth: 0 } });
  it("trap (c1k): a basket, cart, order-list or payment-settings press never buys", () => {
    for (const n of ["Add to basket", "View basket", "Cart", "Basket (1)", "Order history", "Orders", "Order #2207", "Payment methods", "Cancel order", "Track order", "Proceed to checkout", "Checkout"]) {
      assert.equal(clauseDone("buy it", [press(n)]), false, n);
      assert.equal(clauseDone("buy the Teal mug", [press(n)]), false, n);
    }
  });
  it("a control whose own verb buys, or a finishing verb with the order, covers 'buy it'", () => {
    for (const n of ["Buy", "Buy now", "Buy it now", "Teal mug: Buy now", "Pay £11.00", "Pay now", "Order now", "Purchase", "Place order", "Place your order", "Complete purchase", "Confirm order", "Submit order", "Buy with card"]) assert.equal(clauseDone("buy it", [press(n)]), true, n);
  });
  it("checking out is done by Checkout or by the buy it leads to, never by viewing the basket", () => {
    assert.equal(clauseDone("check out", [press("Checkout")]), true);
    assert.equal(clauseDone("check out", [press("Place order")]), true);
    assert.equal(clauseDone("check out", [press("View basket")]), false);
    assert.equal(clauseDone("check out", [press("Teal mug", "link")]), false);
  });
  it("the control's object must not be another thing than the clause's", () => {
    assert.equal(clauseDone("delete the draft", [press("Remove Old draft")]), true);
    assert.equal(clauseDone("delete the draft", [press("Delete")]), true);
    assert.equal(clauseDone("delete the draft", [press("Delete account")]), false);
    assert.equal(clauseDone("buy milk", [press("Delete Buy milk")]), false, "the control's own verb is delete");
    assert.equal(clauseDone("add the mug to the basket", [press("Add to cart")]), true);
    assert.equal(clauseDone("save it", [press("Save changes")]), true);
  });
  it("a verb with no family is matched on the control's own verb too", () => {
    assert.equal(clauseDone("Archive the Welcome message", [press("Archive")]), true);
    assert.equal(clauseDone("Archive the Welcome message", [press("Save and archive")]), true);
    assert.equal(clauseDone("Archive the Welcome message", [press("View archive")]), false);
    assert.equal(clauseDone("confirm it", [press("Confirm")]), true);
    assert.equal(clauseDone("confirm it", [press("Invitation from Ada Lane", "link")]), false);
    assert.equal(clauseDone("confirm the invitation", [press("Confirm invitation")]), true);
    assert.equal(clauseDone("subscribe to the Weekly digest", [press("Weekly digest", "link")]), false);
    assert.equal(clauseDone("subscribe to the Weekly digest", [press("Subscribe")]), true);
    assert.equal(clauseDone("book a table", [press("Confirm booking")]), true);
    assert.equal(clauseDone("book a table", [press("View bookings")]), false);
  });
  it("a finishing verb whose object names a doing is done by that doing's control too", () => {
    assert.equal(clauseDone("confirm the deletion in the dialog", [press("Delete")]), true);
    assert.equal(clauseDone("confirm the deletion in the dialog", [press("Confirm")]), true);
    assert.equal(clauseDone("confirm the deletion in the dialog", [press("Delete account")]), false);
    assert.equal(clauseDone("place an order", [press("Buy now")]), true);
    assert.equal(clauseDone("place an order", [press("Add to basket")]), false);
    assert.equal(clauseDone("confirm the order", [press("Place order")]), true);
    assert.equal(clauseDone("confirm the order", [press("View basket")]), false);
  });
  it("what is owed (c1k): pressing Add to basket leaves 'buy it' owed", () => {
    const goal = "Put the Teal mug in the basket, buy it, and check it says Order confirmed.";
    assert.deepEqual(doingUncovered(goal, [press("Add to basket")]), ["buy it"]);
    assert.deepEqual(doingUncovered(goal, [press("Add to basket"), press("Buy now")]), []);
  });
});

describe("'confirm' is a doing unless its grammar makes it a check (pure)", () => {
  it("trap (c1e): 'confirm' with an object the goal wants changed is a doing", () => {
    assert.deepEqual(goalDoings("Open the invitation from Ada Lane and confirm it."), ["confirm it"]);
    assert.deepEqual(goalDoings("Open the invitation from Ada Lane and confirm the invitation."), ["confirm the invitation"]);
    assert.deepEqual(goalDoings("Confirm the appointment with Dr Vale"), ["Confirm the appointment with Dr Vale"]);
    assert.deepEqual(goalDoings("Confirm the booking and check it says Booked"), ["Confirm the booking"]);
    assert.deepEqual(goalDoings("Confirm your email address"), ["Confirm your email address"]);
  });
  it("a that-clause or a predicate after it makes it a check", () => {
    for (const g of [
      "Open the invitation from Ada Lane and confirm that it says Garden party.",
      "Confirm the page shows Order confirmed",
      "Confirm whether the invitation was accepted",
      "Open the book and confirm its price is £45.17",
      "Open the settings and confirm it works",
      "Confirm the order total is £12.00",
      "Confirm there's a Sign out link",
    ])
      assert.deepEqual(goalDoings(g), [], g);
  });
});

describe("a press that changed nothing: the outline before and after, focus aside (pure)", () => {
  it("only where focus stands differs: the same page", async () => {
    const { sameOutline } = await import("../packages/scanner/src/tester/run.ts");
    const before = `main\n  heading "Invitation" [level=1]\n  [e5] button "Confirm"\n  status`;
    assert.equal(sameOutline(`(open now: the focused button "Confirm", and what is around it)\nmain\n  heading "Invitation" [level=1]\n  [e5] button "Confirm" [focused]\n  status`, before), true);
    assert.equal(sameOutline(`main\n  heading "Invitation" [level=1]\n  [e5] button "Confirm"\n  status: Invitation confirmed`, before), false);
    assert.equal(sameOutline(`main\n  heading "Invitation" [level=1]\n  [e5] switch "Alerts" [checked]\n  status`, `main\n  heading "Invitation" [level=1]\n  [e5] switch "Alerts"\n  status`), false, "a state that changed is a change");
  });
});
