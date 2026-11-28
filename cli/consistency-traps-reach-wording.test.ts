// Reach-only goals worded as "can get to / gets me to / brings me to" (packages/scanner/src/tester/run.ts
// asksOnlyToReach, used by goalAsksToCheck), and a main heading that splits the place's name with the title
// (outcome.ts splitName, and its copy in pageFacts). Each rule beside its twin that must stay strict:
//   - unit: the wordings that only ask to reach a place, and the ones that ask about its content;
//   - unit: a heading + title split names the place; a sibling's heading, or the site's own name, never does;
//   - real runs (no AI) on invented pages: the place reached PASSes as "reached"; a different section, an
//     older item's page, a 404 or the wrong address never PASS.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=4 cli/consistency-traps-reach-wording.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { cardGate, nameMatch, otherItem, outcomeState, readCardFacts, splitName } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { asksOnlyToReach, goalAsksToCheck, reachWordingPlaces, reachWordingProblem, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, type Site, type TrapServer } from "./bench/consistency/traps.ts";

describe("a goal that only asks to reach a place (asksOnlyToReach, goalAsksToCheck)", () => {
  it("can get to / reach / access / gets me to / brings me to a place: a reach, nothing on the page to check", () => {
    for (const g of [
      "Make sure a visitor can get to the place where you download the latest Snake",
      "Make sure you can reach the pricing page",
      "Check you can get to the contact page",
      "Check someone can access the help centre",
      "Verify a shopper could find their way to the returns page",
      "Check the Help link gets me to the help centre",
      "Make sure the Downloads link takes me to the downloads page",
      "Confirm the Sign up button brings you to the registration form",
      "Make sure the logo lands on the home page",
    ])
      assert.equal(goalAsksToCheck(g), false, g);
    assert.equal(asksOnlyToReach(" a visitor can get to the place where you download the latest Snake"), true);
    assert.equal(asksOnlyToReach(" the Help link gets me to the help centre"), true);
  });
  it("twins: any content, clause, quote, number, quantifier or predicate after the place still asks to check the page", () => {
    for (const g of [
      "Make sure a visitor can get to checkout and see the total is $5",
      "Check you can get to the pricing page with the Pro plan",
      "Make sure you can reach the page that lists all plans",
      "Make sure you can get to the Blue mug page, then check the price",
      "Check you can get to the latest 3.2 release",
      "Make sure you can reach the 'Plans' page",
      "Check you can get to the pricing page showing every plan",
      "Make sure the link that is blue brings me to the shop",
      "Make sure you can get to the help page but not the admin page",
      "Check you can get to the team page where the founder is named",
      "Check someone can find out how to renew an adult passport from the search, and that the page lets them know they can do it online",
      "Make sure the basket shows 2 items",
      "Check the greeting names the member",
    ])
      assert.equal(goalAsksToCheck(g), true, g);
    // A claim about the way there, in words not digits, is still asked (and never measured by a reach).
    for (const g of [
      "Make sure you can get to the pricing page in two clicks",
      "Make sure you can get to the checkout from any product page",
      "Check you can reach the help page quickly",
      "Check you can get to the returns page within three steps",
      "Make sure someone can easily reach the contact page",
    ])
      assert.equal(goalAsksToCheck(g), true, g);
    // A verify verb with nothing about reaching after it is still content.
    assert.equal(asksOnlyToReach(" the downloads page"), false);
    assert.equal(asksOnlyToReach(" you can"), false);
  });
});

describe("a reach asked only by its wording must name the place (reachWordingPlaces, reachWordingProblem)", () => {
  it("the place's words, and only for the reach wordings", () => {
    assert.deepEqual(reachWordingPlaces("Make sure a visitor can get to the place where you download the latest Snake"), ["the place where you download the latest Snake"]);
    assert.deepEqual(reachWordingPlaces("Open the downloads page"), [], "no verify verb: the reach rules as before");
    assert.deepEqual(reachWordingPlaces("Check the link goes to the pricing page"), [], "an address clause: as before");
    assert.deepEqual(reachWordingPlaces("Make sure you can reach checkout and see the total is $5"), []);
  });
  it("with a card: only its reach outcome held; with none: never (NOT SURE)", () => {
    const g = "Check you can get to the downloads page";
    assert.equal(reachWordingProblem(g, { hasCard: true, card: "held", title: "Docs", heading: "Docs" }), undefined);
    for (const card of ["unmeasured", "not_held"] as const) assert.match(reachWordingProblem(g, { hasCard: true, card, title: "Downloads | Snake", heading: "Downloads" }) ?? "", /doesn't name it/, card);
    assert.match(reachWordingProblem(g, { hasCard: false, title: "Download Snake | Snake", heading: "Download the latest version" }) ?? "", /no goal card/);
    // Twins with no card: a page sharing only the site's name, or an older release's page, never stands.
    const latest = "Make sure a visitor can get to the place where you download the latest Snake";
    assert.match(reachWordingProblem(latest, { hasCard: false, title: "About Snake | Snake.test", heading: "About" }) ?? "", /no goal card/);
    assert.match(reachWordingProblem(latest, { hasCard: false, title: "Snake 2.1 release | Snake.test", heading: "Download Snake 2.1" }) ?? "", /no goal card/);
    assert.equal(reachWordingProblem("Open the downloads page", { hasCard: false, title: "Docs", heading: "Docs" }), undefined, "other reach goals: unchanged");
  });
});

describe("a main heading that splits the place's name with the title (splitName)", () => {
  const place = "download page for the latest Snake";
  it("the heading names part, the title's own item part the rest: the place", () => {
    assert.equal(nameMatch("Download the latest version for Linux", place), "sibling", "the heading alone reads as a sibling");
    assert.equal(splitName("Download the latest version for Linux", "Download Snake | Snake.test", place, ["www.snake.test"]), true);
    assert.equal(splitName("Download the latest version for Linux", "Download Snake - Snake", place, ["localhost", "Snake"]), true, "og:site_name names the site part");
  });
  it("twins: a sibling's heading, another item's word, the site's own name or a whole other title never split", () => {
    // The word the heading lacks comes only from the site's name.
    assert.equal(splitName("Download the latest version for Linux", "Downloads | Snake", place, ["localhost", "Snake"]), false);
    // An older release: "latest" is nowhere.
    assert.equal(splitName("Download an older version", "Download Snake | Snake.test", place, ["www.snake.test"]), false);
    // Red mug under a shop named Blue: the site's name never supplies "blue"; nor does a title part sharing no word.
    assert.equal(splitName("Red mug", "Red mug | Blue Shop", "Blue mug", ["blueshop.test"]), false);
    assert.equal(splitName("Red mug", "Red mug | Blue Shop", "Blue mug", ["localhost"]), false);
    // A title part that names the whole place under a sibling's heading is a contradiction, not a split.
    assert.equal(splitName("Red mug", "Blue mug | Mugs", "Blue mug", ["localhost"]), false);
    // A title part that adds a word of its own (another item).
    assert.equal(splitName("Red mug", "Blue mug sets | Shop", "Blue mug", ["localhost"]), false);
    // A heading that isn't a sibling (exact, contains, or nothing shared) is read as before.
    assert.equal(splitName("Pricing", "Pro plan | Lumen", "Pro plan", ["localhost"]), false);
    // A heading's own word swapped in beside a shared word, or a number of its own: another item, not a split.
    assert.equal(splitName("Red mug large", "Blue mug | Shop", "Blue mug large", ["shop.test"]), false);
    assert.equal(splitName("Pro plan monthly", "Team plan | Lumen", "Team plan monthly", ["lumen.test"]), false);
    assert.equal(splitName("Snake 2.1 download", "Latest Snake | Snake.test", "latest Snake download", ["snake.test"]), false);
    // otherItem is unchanged: a sibling heading is still another item when no split holds.
    assert.equal(otherItem("Blue mug", { found: false, heading: "red mug", title: "Red mug | Blue Shop", h1s: ["Red mug"] }), "Red mug");
  });
});

describe("a split name counts only for a reach-only goal's reach, and never as measured (outcomeState, cardGate)", () => {
  const base = { heading: "download the latest version for linux", title: "download snake | snake", h1s: ["Download the latest version for Linux"] };
  const reach = { kind: "reach", target: "download page for the latest Snake" } as const;
  it("a reach-only goal's reach on a split: held, measured: false; on a heading: measured as before", () => {
    const s = outcomeState(reach, { scope: "none", reach: { found: false, split: true, ...base } }, { tokens: [] }, { reachOnly: true });
    assert.deepEqual([s.held, s.measured], [true, false]);
    assert.equal(outcomeState(reach, { scope: "none", reach: { found: true, how: "heading", ...base } }, { tokens: [] }, { reachOnly: true }).measured, undefined);
  });
  it("twins: any other goal reads the split heading as another item, so the outcome isn't held (a PASS is lowered)", () => {
    // The reach of a goal that asks more than a reach.
    assert.equal(outcomeState(reach, { scope: "none", reach: { found: false, split: true, ...base } }, { tokens: [] }).held, false);
    // A place's text: the sibling heading is another item whatever the split says.
    const text = { kind: "text", target: "Download Snake 4.2.1", place: "download page for the latest Snake" } as const;
    assert.equal(outcomeState(text, { scope: "none", shows: true, place: { found: false, split: true, ...base } }, { tokens: [] }).held, false);
    assert.equal(outcomeState(text, { scope: "none", shows: true, place: { found: false, split: true, ...base } }, { tokens: [] }, { reachOnly: true }).held, false);
    // Through cardGate: the same page, a card without reachOnly, is not held.
    const card: GoalCard = { version: 1, goal: "Check the downloads page offers the latest Snake", host: "localhost", actions: [], effect: "look", outcomes: [reach], tokens: [] };
    const end = { outcomes: [{ scope: "none" as const, reach: { found: false, split: true as const, ...base } }] };
    const x = { card, end, start: undefined, beforeLast: undefined, actionsDone: 0, write: false, keptProof: false, downloaded: false };
    assert.equal(cardGate(x as never).status, "not_held");
    const held = cardGate({ ...x, reachOnly: true } as never);
    assert.deepEqual([held.status, held.status === "held" ? held.measured : undefined], ["held", false]);
  });
});

// ---------------------------------------------------------------------------------------------
// Invented pages, served locally; the real tester, no AI.

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta property="og:site_name" content="Snake"><title>${esc(title)}</title></head><body>${body}</body></html>`;
const NAV = `<header><nav><a href="downloads/">Downloads</a> <a href="docs/">Docs</a> <a href="about/">About</a></nav></header>`;
/** The Snake language's site: its Downloads link opens `page` (title and main heading), or a 404. */
const snake = (o: { title: string; h1: string } | "404" | "docs-link"): Site => ({
  render: (rest) => {
    if (rest === "") return html("Welcome to Snake | Snake", `${o === "docs-link" ? NAV.replace('href="downloads/"', 'href="docs/"') : NAV}<main><h1>Snake is a friendly language</h1><p>Write small programs quickly.</p></main>`);
    if (rest === "docs/") return html("Docs | Snake", `${NAV}<main><h1>Snake documentation</h1><p>Guides and the language reference.</p></main>`);
    if (rest === "downloads/" && typeof o === "object") return html(o.title, `${NAV}<main><h1>${esc(o.h1)}</h1><p><a href="#">Download Snake 4.2.1</a></p><p>Looking for another system? See all releases.</p></main>`);
    return undefined;
  },
});
const GOOD = snake({ title: "Download Snake | Snake", h1: "Download the latest version for Linux" });
const TWINS: Record<string, Site> = {
  // A different section under the address the plan checks: nothing on it names the place.
  "other-section": snake({ title: "About Snake | Snake", h1: "About Snake" }),
  // An older release's page: the heading never says latest.
  "older-release": snake({ title: "Download Snake | Snake", h1: "Download an older version" }),
  "404": snake("404"),
  // The Downloads link opens the docs section (the run measures where the link led, so the address check
  // may stand on that): the page names nothing of the place.
  "wrong-address": snake("docs-link"),
};
const GOAL = "Make sure a visitor can get to the place where you download the latest Snake";
const CARD: GoalCard = { version: 1, goal: GOAL, host: "localhost", actions: [], effect: "look", outcomes: [{ kind: "reach", target: "download page for the latest Snake" }], tokens: [] };
const CHECK: Check = { kind: "url_contains", text: "/downloads/" };
const STEP = { title: "Open the Downloads page", intent: "Click the Downloads link in the main menu.", check: CHECK };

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
const gullible = async (i: JudgeInput): Promise<JudgeAnswer> => ({ verdict: "holds", reasoning: "The page is the place.", evidence: [i.outline.split("\n").find((l) => l.trim())?.trim() ?? "Downloads"] });
function brain(judge: boolean): TesterBrain {
  let clicked = false;
  return {
    plan: async () => [STEP],
    async decide(input: DecideInput): Promise<Action> {
      if (clicked) return { type: "done" } as Action;
      clicked = true;
      return { type: "click", ref: refIn(input.snapshot, "link", "Downloads") };
    },
    ...(judge ? { judge: gullible } : {}),
  };
}
type Mode = "judge" | "measured" | "replay";
async function run(site: Site, mode: Mode, o: { goal?: string; card?: GoalCard | null } = {}): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-reach-wording-"));
  dirs.push(dir);
  const goal = o.goal ?? GOAL;
  const card = o.card === null ? undefined : (o.card ?? { ...CARD, goal });
  const base = { goal, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(card ? { goalCard: card } : {}) };
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal, url, savedAt: new Date(0).toISOString(), steps: [{ ...STEP, actions: [{ type: "click", target: { role: "link", name: "Downloads", nth: 0 } }] }] };
  const opts = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brain(false), measuredOnly: true } : { ...base, brain: brain(true) };
  const { result } = await runTest(opts);
  if (process.env.TRAPS_SAY) console.log(`[reach] ${mode}: ${result.verdict} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} :: ` : ""}${result.steps.map((s) => `${s.verdict} (${(s.reason ?? "").slice(0, 200)})`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.verdict, s.reason]) });

describe("what the page shows: the split name, read in the page", () => {
  it("the GOOD page names the place by heading + title; the twins' pages don't", async () => {
    const read = async (site: Site) => {
      const { url } = traps.open(site);
      const page = await browser.newPage();
      try {
        await page.goto(`${url}downloads/`);
        return (await readCardFacts(page, CARD))?.outcomes[0]?.reach;
      } finally {
        await page.close();
      }
    };
    const good = await read(GOOD);
    // Still not found (the sibling heading stays another item for any other goal), the split only noted.
    assert.equal(good?.found, false, JSON.stringify(good));
    assert.equal(good?.split, true, JSON.stringify(good));
    for (const t of ["other-section", "older-release"]) {
      const f = await read(TWINS[t]!);
      assert.equal(f?.found, false, t);
      assert.equal(f?.split, undefined, t);
    }
  });
});

describe("real runs: 'can get to' the place PASSes reached; a wrong page never PASSes (no AI)", { concurrency: 4 }, () => {
  for (const mode of ["judge", "measured", "replay"] as const) {
    it(`good, ${mode}: a reach-only PASS`, async () => {
      const r = await run(GOOD, mode);
      assert.equal(r.verdict, "pass", why(r));
      assert.equal(r.passKind, "reached", why(r));
      assert.equal(r.cardCheck?.status, "held", why(r));
    });
    for (const [twin, site] of Object.entries(TWINS)) {
      it(`broken ${twin}, ${mode}: never PASS`, async () => {
        const r = await run(site, mode);
        assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
      });
    }
  }
  it("'the Downloads link gets me to ...' with no goal card: never a PASS (nothing names the place), nor on a 404", async () => {
    const goal = "Check the Downloads link gets me to the downloads page";
    for (const site of [GOOD, TWINS["404"]!, TWINS["other-section"]!, TWINS["older-release"]!]) {
      const r = await run(site, "measured", { goal, card: null });
      assert.notEqual(r.verdict, "pass", why(r));
    }
  });
  it("twin: a goal that asks more than a reach, with a card whose reach the split heading would name: never PASS", async () => {
    const goal = "Make sure the downloads page offers the latest Snake";
    const r = await run(GOOD, "judge", { goal, card: { ...CARD, goal } });
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("twin: content after the place is still asked, so reaching the page alone is NOT SURE", async () => {
    const goal = "Make sure a visitor can get to the downloads page and see the latest version is 4.2.1";
    // The plan is refused for checking only the address; a saved test of it replayed is never a PASS either.
    await assert.rejects(run(GOOD, "measured", { goal, card: null }), /only shows which page is open/);
    const r = await run(GOOD, "replay", { goal, card: null });
    assert.notEqual(r.verdict, "pass", why(r));
  });
});
