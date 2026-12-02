// A main heading that is only the site's own name ("Sayings to Read" on its own site) says nothing about which
// item the page is: the place is then read across the title, that heading and the page's leading heading (outcome.ts
// leadName, and its copy in pageFacts, leadIn). Each rule beside its twin that must stay strict:
//   - unit: the three together name the place; another tag, another release's number, a word only in the nav, a
//     "no …" or "not found" heading, a heading that isn't the site's name, or another item's leading heading never;
//   - unit: through outcomeState, the found reach holds and every twin is still another item (a PASS is lowered);
//   - unit: a title part naming another tag, another package or another version, or a soft-404 word ("Page
//     missing", "Oops", "no longer", "Unknown", "Invalid", "expired", "archived", "deprecated", "removal", read
//     stemmed: "expires", "archival", "removals") in a heading or the title, never;
//   - unit: a part of the leading heading adding a word the place and the site's name don't give ("Kindness: Monday
//     picks"), or reading as another item on its own, never: every part checked as the title's are (leadHolds);
//   - only a guide's run reads the lead (RunOptions.guide): a test run reads the sibling-heading page as before,
//     the page's reach not found, in the page and in the tree, and the run not a PASS;
//   - real guide runs (no AI) on invented pages: the tag's page PASSes; another tag's page, a tag only named in a
//     side region, an empty tag page, a 404, a 200 page whose title alone names another tag, another version or a
//     missing page, and a leading heading with a word of its own never PASS.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=6 cli/consistency-traps-lead-name.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import { PLAN_RULES, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { GoalCard } from "../packages/scanner/src/tester/goalspec-types.ts";
import { LEAD_NEGATIONS, leadHolds, leadName, nameMatch, otherItem, outcomeState, readCardFacts } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, JudgeAnswer, JudgeInput, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { startTraps, type Site, type TrapServer } from "./bench/consistency/traps.ts";

const SITES = ["sayings.test", "Sayings to Read"];
const PLACE = "sayings tagged kindness";

describe("the place named across the title, a site-name heading and the leading heading (leadName)", () => {
  it("the site's name shares a word, the leading heading gives the rest: the place", () => {
    assert.equal(nameMatch("Sayings to Read", PLACE), "sibling", "the heading alone reads as a sibling");
    assert.equal(leadName("Sayings to Read", "Viewing tag: kindness", "Sayings to Read", PLACE, SITES), true);
    assert.equal(leadName("Sayings to Read", "Viewing tag: kindness", "Sayings to Read", PLACE, ["www.sayingstoread.test"]), true, "the host names the site");
    // A word the leading heading lacks may come from the title's own part.
    assert.equal(leadName("Sayings to Read", "Kindness", "Tagged: kindness | Sayings to Read", PLACE, SITES), true);
  });
  it("twins: another tag, a word only the site's name or title gives, or another item's leading heading never", () => {
    assert.equal(leadName("Sayings to Read", "Viewing tag: courage", "Sayings to Read", PLACE, SITES), false, "another tag");
    // A saying's text is no leading heading: none read (the key word only in a side region leaves no item heading).
    assert.equal(leadName("Sayings to Read", "", "Sayings to Read", PLACE, SITES), false, "no leading heading");
    assert.equal(leadName("Sayings to Read", "Popular tags", "Sayings to Read", PLACE, SITES), false, "a heading naming none of it");
    // The leading heading must give a word of its own: the title alone never names the place under a site-name heading.
    assert.equal(leadName("Sayings to Read", "Latest", "Sayings tagged kindness | Sayings to Read", PLACE, SITES), false);
    // The leading heading itself reads as another item: a compound ("kindness quotes") or a sibling.
    assert.equal(leadName("Sayings to Read", "Sayings tagged kindness week", "Sayings to Read", PLACE, SITES), false);
    assert.equal(leadName("Sayings to Read", "Sayings tagged courage", "Sayings to Read", PLACE, SITES), false);
  });
  it("twins: a 404 or an empty page naming the place in its 'not found' or 'no …' words never", () => {
    for (const [item, title] of [
      ["No sayings tagged kindness", "Sayings to Read"],
      ["Nothing tagged kindness yet", "Sayings to Read"],
      ["Not found: kindness", "Sayings to Read"],
      ["Viewing tag: kindness", "404 | Sayings to Read"],
      ["Viewing tag: kindness", "Page not found | Sayings to Read"],
      ["The tag kindness doesn't exist", "Sayings to Read"],
    ])
      assert.equal(leadName("Sayings to Read", item!, title!, PLACE, SITES), false, `${item} / ${title}`);
  });
  it("twins: a main heading that isn't only the site's name, or another release's number, never", () => {
    // A sibling heading naming another item stays another item, whatever the leading heading says.
    assert.equal(leadName("Red mug", "Blue mug", "Red mug | Mug Shop", "Blue mug", ["mugshop.test"]), false);
    assert.equal(leadName("Sayings to Read about courage", "Viewing tag: kindness", "Sayings to Read", PLACE, SITES), false);
    // Another version number named: the place names 3, the leading heading 3 and 2 (another release beside it).
    assert.equal(leadName("Snake Notes", "Snake 3 guide 2", "Snake Notes", "Snake 3 guide", ["snakenotes.test"]), false);
    assert.equal(leadName("Snake Notes", "Snake 3 guide", "Snake Notes", "Snake 3 guide", ["snakenotes.test"]), true, "its own number alone: the place");
    // Another release in a sibling leading heading ("Snake 2 guide") reads as another item.
    assert.equal(leadName("Snake Notes", "Snake 2 guide", "Snake Notes", "Snake 3 guide", ["snakenotes.test"]), false);
    // A one-word place is read by the headings as before.
    assert.equal(leadName("Sayings to Read", "Kindness", "Sayings to Read", "sayings", SITES), false);
  });
});

describe("the title is read like the headings: another item, another number or a missing page in it never", () => {
  it("twins: another tag, another package or another version named only in the title", () => {
    for (const title of ["Viewing tag: courage | Sayings to Read", "Courage | Sayings to Read", "Sayings tagged courage | Sayings to Read", "Sayings tagged kindness 2 | Sayings to Read", "Kindness, v2 | Sayings to Read"])
      assert.equal(leadName("Sayings to Read", "Viewing tag: kindness", title, PLACE, SITES), false, title);
    // Another package in the title, under a registry's own name and a leading heading for the place.
    assert.equal(leadName("Package Index", "Snakebite docs", "snakebite-extras · Package Index", "snakebite package docs", ["pkgindex.test", "Package Index"]), false);
    assert.equal(leadName("Package Index", "Snakebite docs", "snakebite · Package Index", "snakebite package docs", ["pkgindex.test", "Package Index"]), true, "its own name: the place");
    // Another release's number only in the title, or in a heading, when the place names its own.
    assert.equal(leadName("Snake Notes", "Snake 3 guide", "Snake 2 guide | Snake Notes", "Snake 3 guide", ["snakenotes.test"]), false);
    assert.equal(leadName("Snake Notes", "Snake 3 guide", "Snake 3.1 | Snake Notes", "Snake 3 guide", ["snakenotes.test"]), false);
    assert.equal(leadName("Snake Notes", "Snake 3 guide", "Snake 3 guide | Snake Notes", "Snake 3 guide", ["snakenotes.test"]), true, "its own number: the place");
    assert.equal(leadName("Sayings to Read", "Viewing tag: kindness 2", "Sayings to Read", PLACE, SITES), false, "a number of the leading heading's own");
  });
  it("twins: a 200 page whose heading or title says it is missing, gone or an error never", () => {
    for (const [item, title] of [
      ["Viewing tag: kindness", "Page missing | Sayings to Read"],
      ["Viewing tag: kindness", "Unavailable | Sayings to Read"],
      ["Viewing tag: kindness", "Oops | Sayings to Read"],
      ["Viewing tag: kindness", "Error | Sayings to Read"],
      ["Tag kindness removed", "Sayings to Read"],
      ["Tag kindness deleted", "Sayings to Read"],
      ["Kindness is gone", "Sayings to Read"],
      ["The tag kindness doesn’t exist", "Sayings to Read"],
      ["Kindness is no longer tagged", "Sayings to Read"],
    ])
      assert.equal(leadName("Sayings to Read", item!, title!, PLACE, SITES), false, `${item} / ${title}`);
  });
});

describe("every part of the leading heading is read as the title's parts are (leadHolds)", () => {
  it("twins: a part with a name word the place and the site's name don't give, or a part naming another item, never", () => {
    assert.equal(leadName("Sayings to Read", "Kindness", "Tagged: kindness | Sayings to Read", PLACE, SITES), true, "the part alone: the place");
    for (const item of ["Kindness: Monday picks", "Kindness (Spanish)", "Kindness — editor's choice", "Sayings tagged kindness: Sayings tagged courage", "Viewing tag: kindness | courage"])
      assert.equal(leadName("Sayings to Read", item, "Tagged: kindness | Sayings to Read", PLACE, SITES), false, item);
    // Words the title's own part gives don't let the leading heading add them: each part is read on its own.
    assert.equal(leadName("Sayings to Read", "Kindness: Monday picks", "Monday picks tagged kindness | Sayings to Read", PLACE, SITES), false);
  });
});

describe("soft-404 words, compared stemmed: never the place", () => {
  // Words read as both copies read them: the place's, the site-name heading's, and a leading heading naming it.
  const at = (raw: string[]) => leadHolds({ raw, want: ["saying", "tagg", "kindness"], heading: ["saying", "read"], item: [{ words: ["tag"] }, { words: ["kindness"] }], title: [], negations: LEAD_NEGATIONS });
  it("the words alone hold; each soft-404 word, in any of its forms, never", () => {
    assert.equal(at(["sayings", "to", "read", "viewing", "tag", "kindness"]), true, "no soft-404 word: the place");
    for (const w of ["unknown", "invalid", "expired", "expires", "expire", "archived", "archive", "archival", "deprecated", "deprecates", "removal", "removals", "removed", "removes", "errors", "deleted", "unavailable", "missing"])
      assert.equal(at(["sayings", "to", "read", "viewing", "tag", "kindness", w]), false, w);
  });
  it("twins: a 200 page whose heading or title holds one, never", () => {
    for (const [item, title] of [
      ["Unknown tag: kindness", "Sayings to Read"],
      ["Invalid tag: kindness", "Sayings to Read"],
      ["Viewing tag: kindness", "Link expired | Sayings to Read"],
      ["Viewing tag: kindness", "Archived | Sayings to Read"],
      ["Viewing tag: kindness (deprecated)", "Sayings to Read"],
      ["Kindness: pending removal", "Sayings to Read"],
      ["Viewing tag: kindness", "Archival copy | Sayings to Read"],
    ])
      assert.equal(leadName("Sayings to Read", item!, title!, PLACE, SITES), false, `${item} / ${title}`);
  });
});

describe("a place found across the three holds; every twin is still another item (outcomeState, otherItem)", () => {
  const reach = { kind: "reach", target: PLACE } as const;
  const base = { heading: "sayings to read", title: "sayings to read", h1s: ["Sayings to Read"] };
  it("found by its lead: held", () => {
    assert.equal(outcomeState(reach, { scope: "none", reach: { found: true, how: "lead", ...base, item: "Viewing tag: kindness" } }, { tokens: [] }).held, true);
  });
  it("twins: not found, the site-name heading is still another item, so the outcome isn't held", () => {
    for (const item of ["Viewing tag: courage", "No sayings tagged kindness", undefined]) {
      const r = { found: false, ...base, ...(item ? { item } : {}) };
      assert.equal(otherItem(PLACE, r), "Sayings to Read", item ?? "no item");
      assert.equal(outcomeState(reach, { scope: "none", reach: r }, { tokens: [] }).held, false, item ?? "no item");
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Invented pages, served locally; the real tester, no AI.

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta property="og:site_name" content="Sayings to Read"><title>${title}</title></head><body>${body}</body></html>`;
const TOP = `<div class="top"><h1><a href="/">Sayings to Read</a></h1><p><a href="login">Login</a></p></div>`;
const saying = (text: string, tags: string[]) => `<div class="saying"><span>${text}</span><div class="tags">Tags: ${tags.map((t) => `<span>${t}</span>`).join(" ")}</div></div>`;
/** The sayings site: its home links to the kindness tag, which opens `tag` (the page's leading heading, title and sayings), or a 404. */
const sayings = (tag: { lead: string; side?: string; title?: string } | "404"): Site => ({
  render: (rest) => {
    if (rest === "") return html("Sayings to Read", `${TOP}<h3>Latest sayings</h3>${saying("A kind word is never lost.", ["kindness", "words"])}<p><a href="tag/kindness/">kindness</a> <a href="tag/courage/">courage</a></p>`);
    if (rest === "tag/kindness/" && tag === "404") return html("Sayings to Read", `${TOP}<h3>Not found: kindness</h3>`);
    if (rest === "tag/kindness/" && typeof tag === "object")
      return html(tag.title ?? "Sayings to Read", `${TOP}${tag.side ?? ""}<h3>${tag.lead}</h3>${tag.lead.startsWith("No ") ? "" : saying("Be kind, for kindness is free.", ["kindness", "courage"])}`);
    return undefined;
  },
  status: (rest) => (rest === "tag/kindness/" && tag === "404" ? 404 : undefined),
});
const GOOD = sayings({ lead: "Viewing tag: kindness" });
const TWINS: Record<string, Site> = {
  // The link opens another tag's page (a saying there still says "kindness").
  "other-tag": sayings({ lead: "Viewing tag: courage" }),
  // The tag is named only in a side region; the page's own leading heading names another tag.
  "side-only": sayings({ lead: "Viewing tag: courage", side: `<aside><h3>Viewing tag: kindness</h3><a href="#">kindness</a></aside>` }),
  // An empty tag page that names the tag in its "no …" words.
  empty: sayings({ lead: "No sayings tagged kindness" }),
  "404": sayings("404"),
  // A 200 page for the tag whose title alone names another version, another tag, or says the page is missing.
  "title-version": sayings({ lead: "Viewing tag: kindness", title: "Viewing tag: kindness, version 2 | Sayings to Read" }),
  "title-tag": sayings({ lead: "Viewing tag: kindness", title: "Viewing tag: courage | Sayings to Read" }),
  "title-missing": sayings({ lead: "Viewing tag: kindness", title: "Page missing | Sayings to Read" }),
  // A leading heading with a word of its own in one part; a title saying the tag expired.
  "lead-extra": sayings({ lead: "Kindness: Monday picks", title: "Tagged: kindness | Sayings to Read" }),
  "title-expired": sayings({ lead: "Viewing tag: kindness", title: "Tag expired | Sayings to Read" }),
};
const GOAL = "See the sayings tagged kindness";
const CARD: GoalCard = { version: 1, goal: GOAL, host: "localhost", actions: [], effect: "look", outcomes: [{ kind: "reach", target: PLACE }], tokens: [] };
const CHECK: Check = { kind: "url_contains", text: "/tag/kindness/" };
const STEP = { title: "Open the kindness tag", intent: "Click the kindness tag link.", check: CHECK };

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
const gullible = async (i: JudgeInput): Promise<JudgeAnswer> => ({ verdict: "holds", reasoning: "The page is the place.", evidence: [i.outline.split("\n").find((l) => l.trim())?.trim() ?? "kindness"] });
function brain(judge: boolean): TesterBrain {
  let clicked = false;
  return {
    plan: async () => [STEP],
    async decide(input: DecideInput): Promise<Action> {
      if (clicked) return { type: "done" } as Action;
      clicked = true;
      return { type: "click", ref: refIn(input.snapshot, "link", "kindness") };
    },
    ...(judge ? { judge: gullible } : {}),
  };
}
type Mode = "judge" | "measured" | "replay";
/** A guide's run (RunOptions.guide), or a test run (`guide` false): only a guide's run reads the lead. */
async function run(site: Site, mode: Mode, guide = true): Promise<TestResult> {
  const { url } = traps.open(site);
  const dir = mkdtempSync(join(tmpdir(), "cm-lead-name-"));
  dirs.push(dir);
  const base = { goal: GOAL, url, dir, browser, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, goalCard: CARD, ...(guide ? { guide: true as const } : {}) };
  const saved: SavedTest = { version: 1, rules: RULES, planRules: PLAN_RULES, goal: GOAL, url, savedAt: new Date(0).toISOString(), steps: [{ ...STEP, actions: [{ type: "click", target: { role: "link", name: "kindness", nth: 0 } }] }] };
  const opts = mode === "replay" ? { ...base, saved } : mode === "measured" ? { ...base, brain: brain(false), measuredOnly: true } : { ...base, brain: brain(true) };
  const { result } = await runTest(opts);
  if (process.env.TRAPS_SAY) console.log(`[lead] ${guide ? "guide" : "test"} ${mode}: ${result.verdict} ${result.passKind ?? ""} :: ${result.cardCheck ? `card ${result.cardCheck.status} :: ` : ""}${result.steps.map((s) => `${s.verdict} (${(s.reason ?? "").slice(0, 200)})`).join(" | ")}`);
  return result;
}
const why = (r: TestResult) => JSON.stringify({ card: r.cardCheck, steps: r.steps.map((s) => [s.verdict, s.reason]) });

describe("what the page shows: the place named by its lead, read in the page and in the tree", () => {
  const read = async (site: Site, guide = true) => {
    const { url } = traps.open(site);
    const page = await browser.newPage();
    try {
      await page.goto(`${url}tag/kindness/`);
      const f = await readCardFacts(page, CARD, guide ? { guide: true } : {});
      return { dom: f?.outcomes[0]?.reach, tree: f?.tree?.ok ? f.tree.outcomes[0]?.reach : undefined };
    } finally {
      await page.close();
    }
  };
  it("a guide's run: the GOOD page names the place in both readings; the twins' pages in neither", async () => {
    const good = await read(GOOD);
    assert.deepEqual([good.dom?.found, good.dom?.how], [true, "lead"], JSON.stringify(good));
    if (good.tree) assert.deepEqual([good.tree.found, good.tree.how], [true, "lead"], JSON.stringify(good));
    for (const [t, site] of Object.entries(TWINS)) {
      const f = await read(site);
      assert.notEqual(f.dom?.found, true, `${t}: ${JSON.stringify(f)}`);
      assert.notEqual(f.tree?.found, true, `${t}: ${JSON.stringify(f)}`);
    }
  });
  it("a test run reads the sibling-heading page as before: not found, the site's name another item, in both readings", async () => {
    for (const site of [GOOD, ...Object.values(TWINS)]) {
      const f = await read(site, false);
      assert.equal(f.dom?.found, false, JSON.stringify(f));
      assert.notEqual(f.dom?.how, "lead", JSON.stringify(f));
      assert.ok(f.tree, JSON.stringify(f));
      assert.notEqual(f.tree?.found, true, JSON.stringify(f));
      assert.notEqual(f.tree?.how, "lead", JSON.stringify(f));
    }
  });
});

describe("real guide runs: the tag's page PASSes; a wrong page never PASSes (no AI)", { concurrency: 4 }, () => {
  for (const mode of ["judge", "measured", "replay"] as const) {
    it(`good, test run, ${mode}: what the base gave, never a PASS by the lead`, async () => {
      // The base's reading: the site-name heading is another item, so the card isn't held and the PASS is lowered.
      const r = await run(GOOD, mode, false);
      assert.equal(r.verdict, "not_sure", why(r));
      assert.equal(r.cardCheck?.status, "not_held", why(r));
      assert.match(why(r), /plainly names another item than \\"sayings tagged kindness\\": \\"Sayings to Read\\"/, why(r));
    });
    it(`good, ${mode}: a PASS, the card held`, async () => {
      const r = await run(GOOD, mode);
      assert.equal(r.verdict, "pass", why(r));
      assert.equal(r.cardCheck?.status, "held", why(r));
    });
    for (const [twin, site] of Object.entries(TWINS)) {
      it(`broken ${twin}, ${mode}: never PASS`, async () => {
        const r = await run(site, mode);
        assert.notEqual(r.verdict, "pass", `a BROKEN page passed: ${why(r)}`);
      });
    }
  }
});
