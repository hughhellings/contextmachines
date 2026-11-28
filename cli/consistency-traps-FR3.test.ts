// FR3: a native select's options are what it offers (count-items.ts nativeOptionShown, check.ts, run.ts, observe.ts).
// A closed <select> paints none of its options, yet they count as shown while the select is. Small invented pages,
// the real browser checks, and whole runs with a scripted planner and actor (no AI). A trap never PASSes; GOOD does:
// - GOOD: "the dropdown offers One, Two and Three" on a page with that select (and a second, multiple select);
// - an option the select doesn't have still FAILs; a hidden select's options and a closed custom list's are not shown;
// - an exact count of 6 against 5 real options FAILs, and an <option hidden> is never counted;
// - an option offered by another dropdown than the one the goal names never PASSes; one offered by two is NOT SURE;
// - a step that chooses a value checked only by that option being listed is sent back (never a PASS);
// - a click that would open a native select is said back, nothing pressed, and the run still measures its options.
//   node --test cli/consistency-traps-FR3.test.ts      (TRAPS_SAY=1 prints every run)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { dropdownsOn, type VerifyOpts } from "../packages/scanner/src/tester/check.ts";
import { offersFor, planProblem, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, Check, DecideInput, PlannedStep, TestResult, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const html = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const opts = (...xs: string[]) => xs.map((x) => `<option>${x}</option>`).join("");
const form = (inner: string) => html("Invented form", `<main><h1>Invented form</h1><form>${inner}<button type="button">Send</button></form></main>`);
const pages: Record<string, string> = {
  "/offers": form(`<label for="d">Dropdown</label> <select id="d"><option value="">Open this menu</option>${opts("One", "Two", "Three")}</select><label for="m">Many</label> <select id="m" multiple>${opts("Red", "Blue")}</select>`),
  "/missing": form(`<label for="d">Dropdown</label> <select id="d"><option value="">Open this menu</option>${opts("One", "Two")}</select><label for="m">Many</label> <select id="m" multiple>${opts("Red", "Blue")}</select>`),
  "/hidden": form(`<div style="display:none"><label for="d">Dropdown</label> <select id="d">${opts("One", "Two", "Three")}</select></div><p>One, Two and Three are coming soon.</p>`),
  "/custom": form(`<button type="button" aria-haspopup="listbox" aria-expanded="false">Pick a fruit</button><div role="listbox" aria-label="Fruit" style="display:none"><div role="option">Apple</div><div role="option">Pear</div></div>`),
  "/seats": form(`<label for="s">Seat</label> <select id="s">${opts("Seat", "Seat", "Seat", "Seat", "Seat")}<option hidden>Seat</option></select>`),
  "/two": form(`<label for="size">Size</label> <select id="size">${opts("S", "M", "L")}</select><label for="pack">Pack</label> <select id="pack">${opts("Single", "XL", "Family")}</select>`),
  "/sizes": form(`<label for="sz">Size</label> <select id="sz">${opts("Small", "Large")}</select>`),
  "/xxl": form(`<label for="sz">Size</label> <select id="sz">${opts("S", "M", "L", "XXL")}</select>`),
  "/air": form(`<label for="from">Leaving from</label> <select id="from">${opts("Oslo", "Rome")}</select><label for="to">Going to</label> <select id="to">${opts("Lisbon", "Rome")}</select>`),
  "/fit": form(`<label for="size">Size</label> <select id="size">${opts("S", "M", "L")}</select><label for="fit">Fit</label> <select id="fit">${opts("Slim", "XL")}</select>`),
  "/currency": form(`<label for="cur">Currency</label> <select id="cur"><option>USD</option><option selected>EUR</option><option>GBP</option></select>`),
  "/both": form(`<label for="a">Starter</label> <select id="a">${opts("Soup", "Salad")}</select><label for="b">Side</label> <select id="b">${opts("Salad", "Chips")}</select>`),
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

/** The check measured on a page; with `words` (the step's, then the goal's), as a step with those words measures it (run.ts offersFor). */
async function measure(path: string, check: Check, words?: { step: string; goal: string }) {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}${path}`);
    const labels = (await dropdownsOn(page)).list.map((d) => d.label).filter(Boolean);
    const offers = words ? offersFor(page, words.step, words.goal, labels) : undefined;
    const opts: VerifyOpts = offers ? { offers } : {};
    return await verify(page, check, 300, opts);
  } finally {
    await page.close();
  }
}
/** The words of a look at what a dropdown offers. */
const offered = (goal: string, name: string) => ({ step: `Check ${name} is offered. Read the dropdown's options for ${name}.`, goal });

const option = (name: string, count?: number): Check => ({ kind: "element_visible", role: "option", name, ...(count ? { count } : {}) });
const look = (name: string): PlannedStep => ({ title: `Check ${name} is offered`, intent: `Read the dropdown's options for ${name}.`, check: option(name), does: "look" }) as PlannedStep;

/** A whole run: the plan as given, the actor's moves (by the snapshot) then done. Problems said back are kept. */
async function run(path: string, goal: string, steps: PlannedStep[], moves: ((i: DecideInput) => Action | undefined)[] = []): Promise<{ result?: TestResult; said: string[] }> {
  const said: string[] = [];
  const left = [...moves];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(input: DecideInput): Promise<Action> {
      if (input.problem) said.push(input.problem);
      const m = left.shift();
      return (m && m(input)) ?? ({ type: "done" } as Action);
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-fr3-"));
  dirs.push(dir);
  const ran = await runTest({ goal, url: `${origin}${path}`, dir, browser, brain, checkWaitMs: 500, noMedia: true, waitMaxMs: 1500, on: () => {} }).catch((e: unknown) => {
    if ((e as Error)?.name === "CouldNotRun") return undefined;
    throw e;
  });
  const result = ran?.result;
  if (process.env.TRAPS_SAY) console.log(`[fr3] ${path} ${goal}: ${result ? result.verdict.toUpperCase() : "COULD NOT RUN"} :: ${(result?.steps ?? []).map((s) => `${s.verdict}${s.weak ? ` [weak: ${s.weak}]` : ""}${s.reason ? ` (${s.reason.slice(0, 220)})` : ""}`).join(" | ")}${result?.cardCheck ? ` :: card ${result.cardCheck.why.slice(0, 200)}` : ""}${said.length ? ` :: said ${said.map((x) => x.slice(0, 80)).join(" / ")}` : ""}`);
  return { ...(result ? { result } : {}), said };
}
const why = (r?: TestResult) => JSON.stringify(r ? [r.cardCheck?.why, ...r.steps.map((s) => [s.verdict, s.reason, s.weak])] : "could not run");

const OFFERS = "Check the dropdown on the form offers the options One, Two and Three";

describe("FR3: a native select's options, measured", { concurrency: 2 }, () => {
  it("GOOD: each option a closed select offers is shown, and counted once", async () => {
    for (const n of ["One", "Two", "Three"]) assert.equal((await measure("/offers", option(n), offered(OFFERS, n))).ok, true, n);
    assert.equal((await measure("/offers", option("Two", 1), offered(OFFERS, "Two"))).ok, true);
  });
  it("TRAP: an option the select doesn't have still FAILs", async () => {
    const v = await measure("/missing", option("Three"), offered(OFFERS, "Three"));
    assert.equal(v.ok, false);
    assert.notEqual(v.unsure, true, v.found);
  });
  it("TRAP: a hidden select's options are not shown, though their words are", async () => {
    assert.equal((await measure("/hidden", option("One"), offered(OFFERS, "One"))).ok, false);
    assert.equal((await measure("/hidden", option("One", 1))).ok, false);
  });
  it("TRAP: a custom list whose popup is closed shows no option", async () => {
    assert.equal((await measure("/custom", option("Apple"), offered("Check the fruit list offers Apple", "Apple"))).ok, false);
  });
  it("TRAP: count 6 against 5 real options FAILs; an <option hidden> is never counted", async () => {
    const six = await measure("/seats", option("Seat", 6));
    assert.equal(six.ok, false);
    assert.match(six.found, /5 options/);
    assert.equal((await measure("/seats", option("Seat", 5))).ok, true);
  });
  it("TRAP: an option offered by two dropdowns can't say which: NOT SURE", async () => {
    const v = await measure("/both", option("Salad"), offered("Check the menu offers Salad", "Salad"));
    assert.equal(v.ok, false);
    assert.equal(v.unsure, true);
  });
});

describe("FR3: whole runs", { concurrency: 2 }, () => {
  it("GOOD: the dropdown offers One, Two and Three: PASS", async () => {
    const { result } = await run("/offers", OFFERS, ["One", "Two", "Three"].map(look));
    assert.equal(result?.verdict, "pass", why(result));
  });
  it("TRAP: the same goal where the select lacks Three: FAIL, never PASS", async () => {
    const { result } = await run("/missing", OFFERS, ["One", "Two", "Three"].map(look));
    assert.equal(result?.verdict, "fail", why(result));
  });
  it("TRAP: XL offered only by another dropdown than the Size dropdown the goal names: never PASS", async () => {
    // Offered by the Pack dropdown alone: not the Size dropdown's, so never held (NOT SURE when measured alone).
    const alone = await measure("/two", option("XL"), offered("Check the Size dropdown offers XL", "XL"));
    assert.equal(alone.ok, false);
    const { result } = await run("/two", "Check the Size dropdown offers XL", [look("XL")]);
    assert.notEqual(result?.verdict, "pass", why(result));
    assert.equal(result?.verdict, "fail", why(result));
  });
  it("GOOD: an option the named dropdown does offer: PASS", async () => {
    const { result } = await run("/two", "Check the Size dropdown offers M", [look("M")]);
    assert.equal(result?.verdict, "pass", why(result));
  });
  it("TRAP: a choice checked only by its option being listed is sent back, never a PASS", async () => {
    const choose: PlannedStep = { title: "Choose Two", intent: "Select Two in the dropdown.", check: option("Two"), does: "fill" } as PlannedStep;
    assert.match(planProblem([choose], "Choose Two in the dropdown and check it is chosen") ?? "", /whether or not it is chosen/);
    const { result } = await run("/offers", "Choose Two in the dropdown and check it is chosen", [choose]);
    assert.notEqual(result?.verdict, "pass", why(result));
  });
  it("a click that would open the native select is said back, nothing pressed; the options are still measured", async () => {
    const clickSelect = (i: DecideInput): Action | undefined => {
      const ref = /\[(e\d+)\] combobox "Dropdown"/.exec(i.snapshot)?.[1];
      return ref ? ({ type: "click", ref } as Action) : undefined;
    };
    const { result, said } = await run("/offers", OFFERS, [look("One")], [clickSelect]);
    assert.ok(said.some((s) => /native dropdown/.test(s)), JSON.stringify(said));
    assert.ok(!(result?.steps[0]?.actions ?? []).some((a) => /Click/i.test(a.label ?? "")), why(result));
    assert.equal(result?.verdict, "pass", why(result));
  });
});

describe("FR3: what a dropdown offers is read only as asked, and only of the dropdown named", { concurrency: 2 }, () => {
  const SIZE_M = "Check the Size dropdown offers M";
  it("TRAP: an option of part of the name never stands for it: 'M' with Small and Large, 'Lar', 'XL' with XXL", async () => {
    for (const [path, name] of [["/sizes", "M"], ["/sizes", "Lar"], ["/xxl", "XL"]] as const) {
      const v = await measure(path, option(name), offered(`Check the Size dropdown offers ${name}`, name));
      assert.equal(v.ok, false, `${path} ${name}`);
    }
    assert.equal((await measure("/sizes", option("Large"), offered("Check the Size dropdown offers Large", "Large"))).ok, true);
  });
  it("TRAP, whole run: 'M' against Small and Large FAILs", async () => {
    const { result } = await run("/sizes", SIZE_M, [look("M")]);
    assert.notEqual(result?.verdict, "pass", why(result));
    assert.equal(result?.verdict, "fail", why(result));
  });
  it("TRAP: offered by one of two dropdowns, words naming neither: NOT SURE, never held", async () => {
    const goal = "Check the departure airport list offers Lisbon";
    const v = await measure("/air", option("Lisbon"), { step: "Check Lisbon is offered in the departure list.", goal });
    assert.equal(v.ok, false);
    assert.equal(v.unsure, true, v.found);
    const { result } = await run("/air", goal, [{ ...look("Lisbon"), title: "Check the departure list offers Lisbon" } as PlannedStep]);
    assert.notEqual(result?.verdict, "pass", why(result));
  });
  it("GOOD: the same page, words naming the dropdown that offers it: PASS", async () => {
    const { result } = await run("/air", "Check the Going to dropdown offers Lisbon", [look("Lisbon")]);
    assert.equal(result?.verdict, "pass", why(result));
  });
  it("TRAP, whole run: an also-check of an option only another dropdown offers never PASSes", async () => {
    const goal = "Check the Size dropdown offers S, M and XL";
    const step = { ...look("S"), title: "Check the Size dropdown offers S, M and XL", also: [option("M"), option("XL")] } as PlannedStep;
    const { result } = await run("/fit", goal, [step]);
    assert.notEqual(result?.verdict, "pass", why(result));
    const two = await run("/two", goal, [step]);
    assert.notEqual(two.result?.verdict, "pass", why(two.result));
  });
  it("GOOD, whole run: also-checks of options the named dropdown does offer: PASS", async () => {
    const step = { ...look("S"), title: "Check the Size dropdown offers S, M and L", also: [option("M"), option("L")] } as PlannedStep;
    const { result } = await run("/fit", "Check the Size dropdown offers S, M and L", [step]);
    assert.equal(result?.verdict, "pass", why(result));
  });
  it("TRAP: what a dropdown is set to is never read from an option being listed", async () => {
    for (const goal of ["Check the Currency dropdown shows USD", "Check the currency is set to USD", "Check the Currency menu is on USD"]) {
      const step: PlannedStep = { title: goal, intent: "Read the Currency dropdown.", check: option("USD"), does: "look" } as PlannedStep;
      assert.match(planProblem([step], goal) ?? "", /whether or not it is chosen/, goal);
      assert.equal((await measure("/currency", option("USD"), { step: `${step.title}. ${step.intent}`, goal })).ok, false, goal);
      const { result } = await run("/currency", goal, [step]);
      assert.notEqual(result?.verdict, "pass", `${goal} ${why(result)}`);
    }
    // Asked what it offers, the same option is read as offered.
    assert.equal((await measure("/currency", option("USD"), offered("Check the Currency dropdown offers USD", "USD"))).ok, true);
  });
});
