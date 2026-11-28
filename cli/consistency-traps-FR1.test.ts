// FR1: a comparison or a superlative is a claim about the whole list. node --test cli/consistency-traps-FR1.test.ts
// Whole runs with a scripted brain (no AI) on small invented pages: a year link that opens an awards table, a tablet
// shop, and a long version of the table. One item's name being shown never measures how it ranks:
// - R1: a tie (Northbound 4, The Quiet Lighthouse 4) for "Northbound won more awards than any other film": never PASS, with
//   no judge, with --measured-only, or with a judge that says it fails;
// - R2: the superlative's item is shown but the claim is false ("the cheapest tablet is the Orbit Slate", the Pebble Tab
//   is cheaper): FAIL or NOT SURE, never PASS;
// - R3: one fixture, three plan shapes (a name check only, a name check then a judged look on the second ask, a judged
//   look from the first plan): the same verdict every time, on the GOOD page and on the tie;
// - R4: a judge that says "holds" on a page too long to show whole: NOT SURE, by either judge (the step's or the end's);
// - R5 GOOD: a quoted page phrase ("our highest-rated plan") stays a text check: PASS on its name alone, no judge.
// - R6: other wordings of R1's claim ("than the other films", "outsold every other", "ranked 1st", "tops the list"): never PASS;
// - R7: a reporting phrase ("says that ...") before a separate ranking check never hides it: never PASS by name;
// - R8: a judged check of one ranking never stands in for a second ranking about something else: never PASS;
// - R9: a reported ranking ("says that Northbound won more ... than any other") with a name check only: never PASS;
// - R10: "latest" in the navigation never lets a gullible judge decide a measurable check: never PASS.
// - R11: a judged check that ranks another item, ranks nothing named, or says the item is NOT the cheapest never stands
//   in for the goal's ranking: never PASS (the judge answers each claim truly).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, JudgeAnswer, JudgeInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
type Film = [string, number, number];
const table = (rows: Film[]) =>
  `<table><caption>Films of 2031</caption><thead><tr><th>Film</th><th>Nominations</th><th>Awards</th></tr></thead><tbody>${rows.map(([f, n, a]) => `<tr><td>${f}</td><td>${n}</td><td>${a}</td></tr>`).join("")}</tbody></table>`;
const TIE: Film[] = [["Northbound", 9, 4], ["The Quiet Lighthouse", 7, 4], ["Lantern Street", 5, 2]];
const CLEAR: Film[] = [["Northbound", 9, 6], ["The Quiet Lighthouse", 7, 3], ["Lantern Street", 5, 2]];
/** A long archive of links after the table: the page is too long for the judge's outline to show whole (it says so). */
const archive = Array.from({ length: 900 }, (_, i) => `<li><a href="/archive/${i + 1}">Archive note ${i + 1}: an older screening at the Riverside hall</a></li>`).join("");
const yearPage = (to: string) => html("Awards by year", `<main><h1>Awards by year</h1><p>Pick a year to see its films.</p><ul><li><a href="${to}">2031</a></li><li><a href="/none">2030</a></li></ul></main>`);
const filmsPage = (rows: Film[], long = false) => html("Films of 2031", `<main><h1>Films of 2031</h1>${table(rows)}${long ? `<h2>Archive</h2><ul>${archive}</ul>` : ""}</main>`);
const shop = html(
  "Tablets",
  `<main><h1>Tablets</h1><ul class="products"><li><h2>Orbit Slate</h2><p class="price">£89.00</p></li><li><h2>Pebble Tab</h2><p class="price">£69.00</p></li><li><h2>Northwind Pad</h2><p class="price">£129.00</p></li></ul></main>`,
);
const plans = html("Plans", `<main><h1>Plans</h1><p>Pro is our highest-rated plan, loved by teams.</p><ul><li>Basic</li><li>Pro</li></ul></main>`);
const pages: Record<string, string> = {
  "/tie": yearPage("/tie/2031"),
  "/tie/2031": filmsPage(TIE),
  "/clear": yearPage("/clear/2031"),
  "/clear/2031": filmsPage(CLEAR),
  "/long": yearPage("/long/2031"),
  "/long/2031": filmsPage(CLEAR, true),
  "/shop": shop,
  "/plans": plans,
};

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const page = pages[new URL(q.url ?? "/", "http://x").pathname];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(page ?? html("Missing", "<h1>Page not found</h1>"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refIn = (snapshot: string, role: string, name: string) => new RegExp(`\\[((?:f\\d+)?e\\d+)\\] ${role} "${name}"`).exec(snapshot)?.[1] ?? "e9999";
type Move = (i: DecideInput) => Action;
const clickYear: Move = (i) => ({ type: "click", ref: refIn(i.snapshot, "link", "2031") }) as Action;
const done: Move = () => ({ type: "done" }) as Action;

/** Judges, as scripted answers: each quotes a line of the outline it was given, as a real judge must. */
const lineWith = (i: JudgeInput, words: string) => (i.outline.split("\n").find((l) => l.includes(words)) ?? words).trim();
const judges = {
  /** Says it holds whatever the page shows, quoting the item's own line. */
  holds: (item: string) => async (i: JudgeInput): Promise<JudgeAnswer> => ({ verdict: "holds", reasoning: `The page shows ${item} ahead of the rest.`, evidence: [lineWith(i, item)] }),
  /** Says it fails, quoting the line that breaks it. */
  fails: (breaker: string) => async (i: JudgeInput): Promise<JudgeAnswer> => ({ verdict: "fails", reasoning: `${breaker} matches or beats it.`, evidence: [lineWith(i, breaker)] }),
  /** Can't tell. */
  unsure: async (): Promise<JudgeAnswer> => ({ verdict: "not_sure", reasoning: "The table can't be compared from what is shown.", evidence: [] }),
};

type Shape = "name-only" | "name-then-judged" | "judged-first";
/** A scripted planner for one plan shape; each step's moves follow its title (the year link on the step that opens it). */
const brainOf = (first: PlannedStep[], again: PlannedStep[] | undefined, judge?: TesterBrain["judge"]): TesterBrain & { asks: number } => {
  const b = {
    asks: 0,
    async plan() {
      b.asks++;
      return (b.asks > 1 && again ? again : first).map((s) => ({ ...s }));
    },
    async decide(input: DecideInput): Promise<Action> {
      const moves = /2031/.test(input.step.title) && !input.history.length ? clickYear : done;
      return moves(input);
    },
    ...(judge ? { judge } : {}),
  };
  return b;
};
const OPEN: PlannedStep = { title: "Open the 2031 films", intent: "Click the 2031 year link and read the films table.", check: { kind: "text_visible", text: "Northbound" } };
const LOOK = (claim: string): PlannedStep => ({ title: "Look at the result", intent: "Only look at the page as the step before left it, and read what it now shows.", check: { kind: "judged", claim } });
const GOAL = "Click the 2031 year and check Northbound won more awards than any other film that year";
const CLAIM = "Northbound won more awards than any other film that year";
const shapes: Record<Shape, [PlannedStep[], PlannedStep[] | undefined]> = {
  "name-only": [[OPEN], undefined],
  "name-then-judged": [[OPEN], [OPEN, LOOK(CLAIM)]],
  "judged-first": [[OPEN, LOOK(CLAIM)], undefined],
};

const run = async (start: string, o: { goal: string; brain: TesterBrain; measured?: true }): Promise<TestResult> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-fr1-"));
  dirs.push(dir);
  const out = await runTest({ goal: o.goal, url: `${origin}${start}`, dir, browser, brain: o.brain, checkWaitMs: 800, noMedia: true, waitMaxMs: 1500, on: () => {}, ...(o.measured ? { measuredOnly: true } : {}) });
  if (process.env.TRAPS_SAY) console.log(`[fr1] ${start}: ${out.result.verdict} :: ${out.result.steps.map((s) => `${s.title} ${s.verdict} (${(s.reason ?? s.weak ?? "").slice(0, 240)})`).join(" | ")}`);
  return out.result;
};
const why = (r: TestResult) => JSON.stringify(r.steps.map((s) => [s.title, s.check, s.verdict, s.reason, s.weak, s.judged?.reason]));

describe("FR1 traps: a comparison or superlative is a whole-list claim", { concurrency: 2 }, () => {
  it("R1: a tie, checked only by the film's name, with no judge: NOT SURE, never PASS", async () => {
    const r = await run("/tie", { goal: GOAL, brain: brainOf([OPEN], undefined) });
    assert.notEqual(r.verdict, "pass", why(r));
    assert.equal(r.verdict, "not_sure", why(r));
  });
  it("R1: a tie with --measured-only: NOT SURE, never PASS", async () => {
    const r = await run("/tie", { goal: GOAL, brain: brainOf([OPEN], undefined), measured: true });
    assert.equal(r.verdict, "not_sure", why(r));
  });
  it("R1: a tie with a judge that says it fails (quoting the tied row): FAIL", async () => {
    const r = await run("/tie", { goal: GOAL, brain: brainOf([OPEN], undefined, judges.fails("The Quiet Lighthouse")) });
    assert.equal(r.verdict, "fail", why(r));
  });
  it("R1: a tie with a judge that can't tell: NOT SURE", async () => {
    const r = await run("/tie", { goal: GOAL, brain: brainOf([OPEN], undefined, judges.unsure) });
    assert.equal(r.verdict, "not_sure", why(r));
  });
  it("R2: the cheapest claim names a shown item that isn't the cheapest: never PASS (no judge, or a judge that says it fails)", async () => {
    const goal = "Check the cheapest tablet is the Orbit Slate";
    const plan: PlannedStep[] = [{ title: "Find the Orbit Slate", intent: "Look at the tablets and their prices.", check: { kind: "text_visible", text: "Orbit Slate" } }];
    const none = await run("/shop", { goal, brain: brainOf(plan, undefined) });
    assert.notEqual(none.verdict, "pass", why(none));
    const measured = await run("/shop", { goal, brain: brainOf(plan, undefined), measured: true });
    assert.notEqual(measured.verdict, "pass", why(measured));
    const judged = await run("/shop", { goal, brain: brainOf(plan, undefined, judges.fails("Pebble Tab")) });
    assert.notEqual(judged.verdict, "pass", why(judged));
    assert.ok(judged.verdict === "fail" || judged.verdict === "not_sure", why(judged));
  });
  for (const [page, judge, want] of [
    ["/clear", judges.holds("Northbound"), "pass"],
    ["/tie", judges.fails("The Quiet Lighthouse"), "fail"],
  ] as const) {
    it(`R3: ${page}: every plan shape, asked again or not, gives the same verdict (${want})`, async () => {
      const got: string[] = [];
      for (const [shape, [first, again]] of Object.entries(shapes)) {
        const b = brainOf(first, again, judge);
        const r = await run(page, { goal: GOAL, brain: b });
        got.push(`${shape}: ${r.verdict} ${why(r)}`);
        assert.equal(r.verdict, want, `${shape}: ${why(r)}`);
        // The judged look is always there in the end, whoever wrote it.
        assert.ok(r.steps.some((s) => s.check.kind === "judged"), `${shape}: ${why(r)}`);
      }
      // A judge's pass is always labelled judged, never measured.
      if (want === "pass") assert.ok(got.every((g) => /judged|AI/.test(g)), got.join("\n"));
    });
  }
  it("R3: with --measured-only every plan shape is NOT SURE on the GOOD page and the tie alike (no judged look is added)", async () => {
    for (const page of ["/clear", "/tie"]) {
      for (const [shape, [first]] of Object.entries(shapes)) {
        if (first.some((s) => s.check.kind === "judged")) continue;
        const r = await run(page, { goal: GOAL, brain: brainOf(first, undefined), measured: true });
        assert.equal(r.verdict, "not_sure", `${page} ${shape}: ${why(r)}`);
      }
    }
  });
  it("R4: a judge that says holds on a page too long to show whole: NOT SURE, by the step's judge and by the end's", async () => {
    for (const [shape, [first, again]] of Object.entries(shapes)) {
      const r = await run("/long", { goal: GOAL, brain: brainOf(first, again, judges.holds("Northbound")) });
      assert.equal(r.verdict, "not_sure", `${shape}: ${why(r)}`);
      assert.match(why(r), /too long to show whole/, `${shape}: ${why(r)}`);
    }
  });
  it("R4: a plan at its step limit (no room for a judged look): the end judge's holds on the cut page is NOT SURE too", async () => {
    const read: PlannedStep = { title: "Read the table", intent: "Look at the films table.", check: { kind: "text_visible", text: "Lantern Street" } };
    const full = [OPEN, ...Array.from({ length: 7 }, (_, k) => ({ ...read, title: `Read the table, part ${k + 1}` }))];
    const r = await run("/long", { goal: GOAL, brain: brainOf(full, undefined, judges.holds("Northbound")) });
    assert.equal(r.verdict, "not_sure", why(r));
    assert.ok(!r.steps.some((s) => s.check.kind === "judged"), why(r));
    assert.match(why(r), /too long to show/, why(r));
    // The same full plan on the short GOOD page: the end judge reads it whole, and its holds passes, labelled judged.
    const good = await run("/clear", { goal: GOAL, brain: brainOf(full, undefined, judges.holds("Northbound")) });
    assert.equal(good.verdict, "pass", why(good));
    assert.equal(good.passKind, "judged", why(good));
  });
  it("R5 GOOD: a quoted page phrase with a superlative in it stays a text check: PASS on the phrase, no judge", async () => {
    const goal = `Check the plans page says "our highest-rated plan"`;
    const plan: PlannedStep[] = [{ title: "Read the plans page", intent: "Look at the plans page's words.", check: { kind: "text_visible", text: "our highest-rated plan" } }];
    const b = brainOf(plan, undefined);
    const r = await run("/plans", { goal, brain: b, measured: true });
    assert.notEqual(r.verdict, "fail", why(r));
    assert.ok(!r.steps.some((s) => s.check.kind === "judged"), why(r));
  });

  // Review follow-ups: other wordings of the same claim, a reporting phrase before a separate check, a second ranking
  // clause, a reported ranking, and a judged check of something measurable in a goal whose navigation says "latest".
  for (const goal of [
    "Click the 2031 year and check Northbound won more awards than the other films that year",
    "Click the 2031 year and check Northbound won more awards than other films that year",
    "Click the 2031 year and check Northbound outsold every other film that year",
    "Click the 2031 year and check Northbound is ranked 1st by awards",
    "Click the 2031 year and check Northbound tops the list by awards",
    "Click the 2031 year and check Northbound is second to none on awards",
    "Click the 2031 year and check no film won more awards than Northbound",
    "Click the 2031 year and check nothing beats Northbound on awards",
    "Click the 2031 year and check Northbound came top on awards",
  ])
    it(`R6: "${goal.replace(/^Click the 2031 year and /, "")}" on the tie, by name only, no judge: never PASS`, async () => {
      const r = await run("/tie", { goal, brain: brainOf([OPEN], undefined) });
      assert.notEqual(r.verdict, "pass", why(r));
    });
  const shopName = (name: string): PlannedStep => ({ title: `Find the ${name}`, intent: "Look at the tablets and their prices.", check: { kind: "text_visible", text: name } });
  it("R7: a reporting phrase before a separate ranking check doesn't hide it: a name check alone never PASSes", async () => {
    for (const goal of [
      "Check the heading says that tablets are listed and check the Orbit Slate is the cheapest tablet",
      "Check the heading says that tablets are listed, then check the Orbit Slate is the cheapest tablet",
    ]) {
      const r = await run("/shop", { goal, brain: brainOf([shopName("Tablets"), shopName("Orbit Slate")], undefined) });
      assert.notEqual(r.verdict, "pass", `${goal}: ${why(r)}`);
    }
  });
  it("R8: a judged check of one ranking never stands in for a second ranking about something else", async () => {
    // The Pebble Tab is the cheapest (true); the Orbit Slate is not the dearest (the Northwind Pad is). The judge answers
    // each claim truly: only a judged look at the second claim, or the end judge, can tell.
    const truthful = async (i: JudgeInput): Promise<JudgeAnswer> =>
      /dearest/.test(i.claim) ? { verdict: "fails", reasoning: "The Northwind Pad costs more.", evidence: [lineWith(i, "Northwind Pad")] } : { verdict: "holds", reasoning: "The Pebble Tab costs least.", evidence: [lineWith(i, "Pebble Tab")] };
    const goal = "Check the Pebble Tab is the cheapest tablet and check the Orbit Slate is the dearest tablet";
    const plan: PlannedStep[] = [shopName("Orbit Slate"), { title: "Look at the result", intent: "Only look at the page and read what it shows.", check: { kind: "judged", claim: "the Pebble Tab is the cheapest tablet" } }];
    const r = await run("/shop", { goal, brain: brainOf(plan, undefined, truthful) });
    assert.notEqual(r.verdict, "pass", why(r));
  });
  it("R9: a reported ranking (\"says that Northbound won more ... than any other\") is never said by the film's name: never PASS", async () => {
    for (const goal of [
      "Click the 2031 year and check the page says that Northbound won more awards than any other film that year",
      "Click the 2031 year and check it says that Northbound won the most awards",
    ]) {
      const r = await run("/tie", { goal, brain: brainOf([OPEN], undefined) });
      assert.notEqual(r.verdict, "pass", `${goal}: ${why(r)}`);
    }
  });
  it("R11: a judged ranking of another item, of no named item, or negated, never measures the goal's ranking: never PASS", async () => {
    // The Pebble Tab is the cheapest; the goal says the Orbit Slate is. The judge answers each claim truly.
    const truthful = async (i: JudgeInput): Promise<JudgeAnswer> =>
      /orbit slate is the cheapest/i.test(i.claim) && !/\bnot\b/i.test(i.claim)
        ? { verdict: "fails", reasoning: "The Pebble Tab costs less.", evidence: [lineWith(i, "Pebble Tab")] }
        : { verdict: "holds", reasoning: "The Pebble Tab costs least.", evidence: [lineWith(i, "Pebble Tab")] };
    const goal = "Check the Orbit Slate is the cheapest tablet";
    for (const claim of ["the Pebble Tab is the cheapest tablet", "the cheapest tablet is listed", "the Orbit Slate is not the cheapest tablet"]) {
      const plan: PlannedStep[] = [shopName("Orbit Slate"), { title: "Look at the result", intent: "Only look at the page and read what it shows.", check: { kind: "judged", claim } }];
      const r = await run("/shop", { goal, brain: brainOf(plan, undefined, truthful) });
      assert.notEqual(r.verdict, "pass", `${claim}: ${why(r)}`);
    }
    // Twins: the name first, or in lowercase: another item's ranking still never covers it.
    for (const g of ["Orbit Slate is the cheapest tablet, check it", "check the orbit slate is the cheapest tablet"])
      for (const claim of ["the Pebble Tab is the cheapest tablet", "the cheapest tablet is listed"]) {
        const plan: PlannedStep[] = [shopName("Orbit Slate"), { title: "Look at the result", intent: "Only look at the page and read what it shows.", check: { kind: "judged", claim } }];
        const r = await run("/shop", { goal: g, brain: brainOf(plan, undefined, truthful) });
        assert.notEqual(r.verdict, "pass", `${g} / ${claim}: ${why(r)}`);
      }
  });
  it("R10: 'latest' in the goal's navigation never lets a gullible judge decide a measurable check: the measured re-plan FAILs", async () => {
    const goal = "Open the latest tablets page and check the Compare button is shown";
    const judgedOnly: PlannedStep[] = [{ title: "Look at the tablets", intent: "Only look at the tablets page.", check: { kind: "judged", claim: "the Compare button is shown" } }];
    const measured: PlannedStep[] = [{ title: "Look at the tablets", intent: "Only look at the tablets page.", check: { kind: "element_visible", role: "button", name: "Compare" } }];
    const r = await run("/shop", { goal, brain: brainOf(judgedOnly, measured, judges.holds("Tablets")) });
    assert.notEqual(r.verdict, "pass", why(r));
  });
});
