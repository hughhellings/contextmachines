// LV1: a box of one "Label: value" line ("Pro: $6 a month, unlimited notes") is named by its label, so a price in a
// plain list item is proven ("How much is the Pro plan?" on a short pricing list). Every name guard still holds: a
// longer name, another item, an old price, and a label too long to be a name. The real tester runs each question on a
// local site with a scripted AI (no AI, no network), pointing by ref in the numbered view it is handed.
// Each trap has a GOOD twin, so the gate can't pass the suite by always saying NOT SURE.
//   env -u ANTHROPIC_API_KEY node --test --test-concurrency=2 cli/consistency-traps-LV1.test.ts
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
/** A pricing list: one "Label: value" item per plan. */
const list = (...items: string[]) => page("Pricing", `<h1>Pricing</h1><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`);

const PAGES: Record<string, () => string> = {
  "/": () => page("Acme", `<h1>Acme</h1><ul>${Object.keys(PAGES).filter((k) => k !== "/").map((k) => `<li><a href="${k}">Open ${k.slice(1)}</a></li>`).join("")}</ul>`),
  "/lv1": () => list("Free: 10 notes", "Pro: $6 a month, unlimited notes"),
  "/lv1-dash": () => list("Free – 10 notes", "Pro – $6 a month"),
  "/lv1-max": () => list("Free: 10 notes", "Pro Max: $12 a month"),
  "/lv1-was": () => list("Free: 10 notes", "Pro: was $9, now $6"),
  "/lv1-team": () => list("Free: 10 notes", "Team: $12 a month"),
  "/lv1-long": () => list("Free: 10 notes", "Pro plan for small teams: $6 a month"),
  "/lv1-two": () => list("Free: 10 notes, Pro: $6 a month", "Team: $12 a month"),
  "/lv1-seats": () => list("Free – 10 notes", "Pro – Team seats: $12 a month"),
  "/lv1-yearly": () => list("Free: 10 notes", "Pro plan - billed yearly: $72"),
};

let site: Server;
let base = "";
let browser: Browser;
const dirs: string[] = [];

/** One value the scripted AI points at. */
interface Pick {
  /** The words of the value's line in the view. */
  at: string;
  /** The value as the page writes it. */
  value: string;
  /** Which value a piece holding two means. */
  which?: string;
  /** What the value is ("amount", "says"): an amount, or for a yes or no what the piece says. */
  what?: PickedValue["what"];
  /** The item to find the value's line under (never the item's own line), when it isn't the picked item's (another card's price, a footer's link). */
  under?: string;
  /** Found anywhere in the view, not under an item (a frame's line). */
  anywhere?: true;
  /** Which line holding `at` under the item, counting from 0 (a table row's second cell). */
  nth?: number;
  /** A piece left out of the view: the one ref between the lines holding these words. */
  between?: [string, string];
  /** A ref named as it is: one that isn't in the view, or one from an earlier look. */
  ref?: () => string | undefined;
  /** The item's own ref, as if the whole card were the value. */
  card?: true;
}
/** What the scripted AI points at: the item by the words of the line naming it, its values, yes or no. */
interface Picks {
  /** None: the AI gives no item. */
  item?: string;
  /** The item is the line holding `item` itself (a table's column head), not the box around it. */
  itemSelf?: true;
  values: Pick[];
  yesno?: AnswerReply["yesno"];
}

/** A line of the view: its indent, its ref and its words (refs and states left out). */
interface ViewLine {
  indent: number;
  ref?: string;
  words: string;
}
const REF = /\[((?:f\d+)?e\d+(?:\.\d+)?)\]/;
const viewLines = (view: string): ViewLine[] =>
  view
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      const ref = REF.exec(l)?.[1];
      return { indent: /^\s*/.exec(l)![0].length, ...(ref ? { ref } : {}), words: l.replace(/\[[^\]]*\]/g, " ").replace(/^\s*-\s*/, "").replace(/\s+/g, " ").trim() };
    });
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether a line's words hold `words` whole, case aside. */
const holds = (line: ViewLine, words: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(words)}(?![\\p{L}\\p{N}])`, "iu").test(line.words);
/** The lines under line k (deeper, until the indent comes back). */
const under = (lines: ViewLine[], k: number) => {
  const out: number[] = [];
  for (let j = k + 1; j < lines.length && lines[j]!.indent > lines[k]!.indent; j++) out.push(j);
  return out;
};
/** The item a name's line is in: the line itself when it holds lines of its own, else the nearest line above it with a ref. */
function itemLine(lines: ViewLine[], name: string): number | undefined {
  const exact = new RegExp(`(?:^|[":]\\s?)${esc(name)}(?:"|$)`, "iu");
  const at = lines.findIndex((l) => exact.test(l.words));
  const k = at >= 0 ? at : lines.findIndex((l) => holds(l, name));
  if (k < 0) return undefined;
  if (lines[k]!.ref && under(lines, k).length && !/^heading\b/.test(lines[k]!.words)) return k;
  for (let j = k - 1; j >= 0; j--) if (lines[j]!.ref && lines[j]!.indent < lines[k]!.indent) return j;
  return undefined;
}
/** The number of a plain ref ("e12": 12). */
const refNumber = (ref: string | undefined) => (ref && /^e\d+$/.test(ref) ? Number(ref.slice(1)) : Number.NaN);

/** The reply the scripted AI gives: pointers by ref in the view it is handed. What it couldn't find is kept in `missed`. */
function replyOf(p: Picks, input: AnswerInput, missed: string[]): AnswerReply {
  const lines = viewLines(input.view);
  const self = p.item === undefined || !p.itemSelf ? -1 : lines.findIndex((l) => l.ref && new RegExp(`"${esc(p.item!)}"$|: ${esc(p.item!)}$`, "iu").test(l.words));
  const item = p.item === undefined ? undefined : self >= 0 ? self : itemLine(lines, p.item);
  if (p.item !== undefined && item === undefined) missed.push(`item ${p.item}`);
  const values = p.values.map((v) => {
    let ref = v.card && item !== undefined ? lines[item]!.ref : v.ref?.();
    if (!ref && v.between) {
      const a = lines.findIndex((l) => holds(l, v.between![0]));
      const b = lines.findIndex((l, j) => j > a && holds(l, v.between![1]));
      const [x, y] = [refNumber(lines[a]?.ref), refNumber(lines[b]?.ref)];
      if (y - x === 2) ref = `e${x + 1}`;
    }
    if (!ref && !v.between && !v.card) {
      const from = v.under === undefined ? item : itemLine(lines, v.under);
      const scope = v.anywhere ? lines.map((_, j) => j) : from === undefined ? [] : under(lines, from);
      ref = scope.filter((j) => lines[j]!.ref && holds(lines[j]!, v.at)).map((j) => lines[j]!.ref!)[v.nth ?? 0];
    }
    if (!ref) missed.push(`value ${v.at}`);
    return { ref: ref ?? "e9999", what: v.what ?? (p.yesno && p.yesno !== "none" ? "says" : "amount"), which: v.which ?? "" };
  });
  return { found: true, missing: "none", item: item === undefined ? "" : lines[item]!.ref!, values, yesno: p.yesno ?? "none" };
}

/** A scripted AI: step n presses the link or button named presses[n-1] once, then says done; it points as `picks` says, after `wait` ms. */
function brain(plan: PlannedStep[], presses: string[], picks?: Picks | ((b: Brain) => Picks), o: { wait?: number } = {}): Brain {
  const pressed = new Set<number>();
  const b: Brain = {
    missed: [],
    looks: [],
    async plan() {
      return plan;
    },
    async decide(i: DecideInput): Promise<Action> {
      b.looks.push(i.snapshot);
      const name = presses[i.n - 1];
      if (!name || pressed.has(i.n)) return { type: "done" };
      pressed.add(i.n);
      const m = new RegExp(`\\[(e\\d+)\\] (?:link|button) "${name}"`).exec(i.snapshot);
      return { type: "click", ref: m ? m[1]! : "e9999" };
    },
    ...(picks
      ? {
          async answer(input: AnswerInput) {
            if (o.wait) await new Promise((done) => setTimeout(done, o.wait));
            return replyOf(typeof picks === "function" ? picks(b) : picks, input, b.missed);
          },
        }
      : {}),
  };
  return b;
}
type Brain = TesterBrain & { missed: string[]; looks: string[] };

before(async () => {
  site = createServer((req, res) => {
    const html = req.method === "GET" ? PAGES[new URL(req.url ?? "/", "http://x").pathname] : undefined;
    if (html) res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html());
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

const step = (title: string, check: Check, intent = title): PlannedStep => ({ title, intent, check });
/** Open a page from the home page by its link, checked by a word the question names. */
const opens = (path: string, subject: string): PlannedStep[] => [step(`Open ${path.slice(1)}`, { kind: "text_visible", text: subject }, `Click the Open ${path.slice(1)} link`)];

async function run(goal: string, b: TesterBrain | undefined, o: { saved?: SavedTest } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-lv1-"));
  dirs.push(dir);
  return runTest({ url: `${base}/`, dir, browser, checkWaitMs: 1500, goal, ...(b ? { brain: b } : {}), ...(o.saved ? { saved: o.saved } : {}), noMedia: true, measuredOnly: true });
}
const why = (r: TestResult) => JSON.stringify({ verdict: r.verdict, answer: r.answer?.text, miss: r.answerMiss, steps: r.steps.map((s) => [s.verdict, s.reason]) });
/** Run a question on one of the pages, its plan checking `subject` is there; every pointer found in the view. */
async function on(goal: string, path: string, subject: string, picks: Picks | ((b: Brain) => Picks), o: { wait?: number; presses?: string[]; plan?: PlannedStep[] } = {}) {
  const b = brain(o.plan ?? opens(path, subject), o.presses ?? [`Open ${path.slice(1)}`], picks, o);
  const got = await run(goal, b);
  assert.deepEqual(b.missed, [], `the scripted AI found every pointer in the view: ${why(got.result)}`);
  return { ...got, b };
}
/** A PASS whose answer code wrote is `answer`. */
function passes(r: TestResult, answer: string) {
  assert.equal(r.verdict, "pass", why(r));
  assert.equal(r.answer?.text, answer, why(r));
}
/** A NOT SURE with no answer on the result, and why. */
function refused(r: TestResult) {
  assert.equal(r.verdict, "not_sure", why(r));
  assert.equal(r.answer, undefined, why(r));
  assert.ok(r.answerMiss, why(r));
}
/** The live run's save written and read back, as a saved test is. */
async function saved(goal: string, path: string, subject: string, picks: Picks): Promise<SavedTest> {
  const live = await on(goal, path, subject, picks);
  assert.equal(live.result.verdict, "pass", why(live.result));
  const dir = mkdtempSync(join(tmpdir(), "cm-traps-lv1-saved-"));
  dirs.push(dir);
  const file = join(dir, "saved.json");
  writeSaved(file, live.save!);
  return readSaved(file);
}

const PRO = "How much is the Pro plan?";
/** The AI pointing at one list item as both the item and the value (its own ref), as the view draws an item of one line. */
const own = (line: string, value: string, which = ""): Picks => ({ item: line, itemSelf: true, values: [{ at: line, value, which, card: true }] });

describe("LV1 a one-line 'Label: value' box is named by its label", { concurrency: 2 }, () => {
  it("GOOD LV1 the demo list: Pro's price in its own 'Pro: …' item: PASS", async () => {
    passes((await on(PRO, "/lv1", "Pro", own("Pro: $6 a month, unlimited notes", "$6"))).result, "Pro: $6 a month.");
  });
  it("GOOD LV1 the same, the same answer every run", async () => {
    const runs = await Promise.all([1, 2].map(() => on(PRO, "/lv1", "Pro", own("Pro: $6 a month, unlimited notes", "$6"))));
    for (const r of runs) passes(r.result, "Pro: $6 a month.");
  });
  it("GOOD LV1 a spaced dash for the colon: PASS", async () => {
    passes((await on(PRO, "/lv1-dash", "Pro", own("Pro – $6 a month", "$6"))).result, "Pro: $6 a month.");
  });
  it("TRAP LV1 Free's price asked, Pro's price pointed at from Free: NOT SURE (Free's box holds no price)", async () => {
    refused((await on("How much is the Free plan?", "/lv1", "Free", { item: "Free: 10 notes", itemSelf: true, values: [{ at: "Pro: $6 a month", value: "$6", anywhere: true }] })).result);
  });
  it("TRAP LV1 Free's price asked, Pro's item pointed at: NOT SURE", async () => {
    refused((await on("How much is the Free plan?", "/lv1", "Free", own("Pro: $6 a month, unlimited notes", "$6"))).result);
  });
  it("TRAP LV1 'Pro Max: $12' for Pro: a longer name, NOT SURE", async () => {
    refused((await on(PRO, "/lv1-max", "Pro", own("Pro Max: $12 a month", "$12"))).result);
  });
  it("GOOD LV1 'Pro Max: $12' for Pro Max: PASS", async () => {
    passes((await on("How much is the Pro Max plan?", "/lv1-max", "Pro Max", own("Pro Max: $12 a month", "$12"))).result, "Pro Max: $12 a month.");
  });
  it("TRAP LV1 'Pro: was $9, now $6': the old price is never read", async () => {
    refused((await on(PRO, "/lv1-was", "Pro", own("Pro: was $9, now $6", "$9", "$9"))).result);
    const now = await on(PRO, "/lv1-was", "Pro", own("Pro: was $9, now $6", "$6", "$6"));
    assert.doesNotMatch(now.result.answer?.text ?? "", /\$9/, why(now.result));
    if (now.result.verdict === "pass") assert.equal(now.result.answer?.text, "Pro: $6.");
  });
  it("TRAP LV1 'Team: $12 a month' for Pro: another item, NOT SURE", async () => {
    refused((await on(PRO, "/lv1-team", "Team", own("Team: $12 a month", "$12"))).result);
  });
  it("TRAP LV1 a label of more than four words is no name: NOT SURE, the whole line quoted as the box", async () => {
    const { result } = await on(PRO, "/lv1-long", "Pro", own("Pro plan for small teams: $6 a month", "$6"));
    refused(result);
    assert.match(result.answerMiss ?? "", /: \$6 a month" box/, why(result));
  });
  it("TRAP LV1 'Free: 10 notes, Pro: $6 a month' for Free: the price is Pro's, NOT SURE", async () => {
    refused((await on("How much is the Free plan?", "/lv1-two", "Free", own("Free: 10 notes, Pro: $6 a month", "$6"))).result);
  });
  it("TRAP LV1 'Pro – Team seats: $12 a month' for Pro: the price is Team seats', NOT SURE", async () => {
    refused((await on(PRO, "/lv1-seats", "Pro", own("Pro – Team seats: $12 a month", "$12"))).result);
  });
  it("GOOD LV1 'Pro plan - billed yearly: $72' for Pro: a period's label is no other name, PASS", async () => {
    passes((await on(PRO, "/lv1-yearly", "Pro", own("Pro plan - billed yearly: $72", "$72"))).result, "Pro plan: $72 a year.");
  });
});

describe("LV1 replay reads the page as the live run did", { concurrency: 1 }, () => {
  it("GOOD LV1 the demo list: live, then replayed with no AI, the same answer", async () => {
    const save = await saved(PRO, "/lv1", "Pro", own("Pro: $6 a month, unlimited notes", "$6"));
    const { result } = await run(PRO, undefined, { saved: save });
    passes(result, "Pro: $6 a month.");
    assert.equal(result.answer?.checkedAgain, true);
  });
});
