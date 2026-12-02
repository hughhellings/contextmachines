// A guide's visible end, through the guide command and the real test run, on our own small local app (127.0.0.1):
// "how to find the zephyr plugin" is read (its line cache, as the AI's reading is kept) as "Find the zephyr plugin,
// and check you end up on the zephyr page.", shown as "I read this as: …", and proven only when the run really ends
// on the zephyr plugin's own page. The traps end on a list of results naming it, and on another plugin's page, by an
// address check and by a heading check: never proven, only walked (every step done and checked, the end page not
// confirmed: exit 0, "walked", the reader told to look at the last photo). A fact guide with no fact read is never
// walked either. Each route is planned by a stand-in for the AI (its steps
// given as the plan), the goal card kept as the AI's would be. No AI, no network.
//   node --test --test-concurrency=6 cli/guide-end.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { RULES } from "../packages/scanner/src/tester/act.ts";
import type { SavedAnswer, SavedStep } from "../packages/scanner/src/tester/cache.ts";
import { cacheGuideLine, guideLine } from "../packages/scanner/src/tester/goalline.ts";
import { cacheCard } from "../packages/scanner/src/tester/goalspec.ts";
import { cardCacheFor } from "./goal-card.ts";
import { lineCacheFor } from "./goal-line.ts";
import { CHECK_EXIT, runGuideCheck } from "./guide-check.ts";
import { guideDirFor } from "./guide-command.ts";
import type { Guide } from "./guide-writer.ts";

const page = (title: string, body: string) => `<!doctype html><title>${title}</title><body style="margin:0;font:16px sans-serif">${body}</body>`;
const HOME = page("Plugins · Windmill", `<h1>Plugins</h1><ul>
<li><a href="/plugins/zephyr">zephyr</a></li><li><a href="/plugins/zephyr-pro">zephyr-pro</a></li><li><a href="/search?q=zephyr">Search zephyr</a></li><li><a href="/plans">Plans</a></li></ul>`);
const ZEPHYR = page("zephyr · Windmill", `<main><h1>zephyr</h1><p>A plugin that turns the blades by the wind.</p><p>Version 2.1</p></main>`);
const ZEPHYR_PRO = page("zephyr-pro · Windmill", `<main><h1>zephyr-pro</h1><p>The paid zephyr, with storms.</p></main>`);
const PLANS = page("Plans · Windmill", `<main><h1>zephyr</h1><p>A plugin that turns the blades by the wind.</p><p class="price">$9 /month</p></main>`);
const RESULTS = page("Search · Windmill", `<main><h1>Results for "zephyr"</h1><ul><li><a href="/plugins/zephyr">zephyr</a></li><li><a href="/plugins/zephyr-pro">zephyr-pro</a></li></ul></main>`);

let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(path === "/plugins/zephyr" ? ZEPHYR : path === "/plugins/zephyr-pro" ? ZEPHYR_PRO : path === "/search" ? RESULTS : path === "/plans" ? PLANS : HOME);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(async () => {
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const TYPED = "how to find the zephyr plugin";
const GOAL = "Find the zephyr plugin";
const LINE = guideLine(GOAL, "zephyr");

/** What the person asked ("how to …"), its goal, and the line the run is planned for. */
interface Asked {
  typed: string;
  goal: string;
  line: string;
}
const ITEM: Asked = { typed: TYPED, goal: GOAL, line: LINE };
/** A guide that asks for a fact: never read for a page, so with no AI it runs as typed. */
const fact = (goal: string): Asked => ({ typed: `how to ${goal[0]!.toLowerCase()}${goal.slice(1)}`, goal, line: goal });

/**
 * A project folder whose guide reading and goal card are kept as the AI's would be: the goal read for its end page
 * ("zephyr"), and the line's card a reach of the zephyr page.
 */
function project(g: Asked = ITEM, o: { card?: boolean } = {}): string {
  const d = mkdtempSync(join(tmpdir(), "cm-guide-end-"));
  dirs.push(d);
  const out = join(d, "contextmachines");
  cacheGuideLine(lineCacheFor(out), g.goal, { line: guideLine(g.goal, "zephyr"), kind: "guide", page: "zephyr" });
  if (o.card !== false) cacheCard(cardCacheFor(out), { version: 1, goal: g.line, host: new URL(origin).host, actions: [g.goal.toLowerCase()], effect: "look", outcomes: [{ kind: "reach", target: "zephyr page" }], tokens: [] });
  return d;
}

/**
 * The guide command as a person runs it in `d`, with no AI, in a process of its own (so what it prints is its own),
 * its route planned by a stand-in for the AI: these steps, for the line, given where the guide's run looks for a
 * plan, replayed. Its exit code, what it printed, and the guide it wrote (none when it wrote none).
 */
async function written(d: string, steps: SavedStep[], g: Asked = ITEM, answer?: SavedAnswer): Promise<{ code: number | null; printed: string; guide: Guide | undefined }> {
  // A file:// address, not a path: Windows takes "D:\…" for an address of the scheme "d:".
  const at = (f: string) => JSON.stringify(new URL(f, import.meta.url).href);
  const runner = join(d, "runner.ts");
  writeFileSync(runner, `import { RULES } from ${at("../packages/scanner/src/tester/act.ts")};
import { writeSaved } from ${at("../packages/scanner/src/tester/cache.ts")};
import { runGuideCommand } from ${at("./guide-command.ts")};
import { runTestCommand } from ${at("./test-command.ts")};
const { args, saved } = JSON.parse(process.argv[2]);
const code = await runGuideCommand(args, { help: () => "", runTest: (argv, h) => (writeSaved(h.guide.testAt, saved), runTestCommand(argv, h)) });
process.exit(code);
`);
  const root = join(d, "contextmachines");
  const cfg = { args: [g.typed, "--url", origin, "--dir", root, "--ai", "none"], saved: { goal: g.line, url: origin, rules: RULES, steps, ...(answer ? { answer } : {}) } };
  const { NO_COLOR: _n, FORCE_COLOR: _f, CI: _c, ANTHROPIC_API_KEY: _a, OPENAI_API_KEY: _o, ...env } = process.env;
  const r = await new Promise<{ code: number | null; printed: string }>((done) => {
    const child = spawn(process.execPath, [runner, JSON.stringify(cfg)], { cwd: d, env: { ...env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let printed = "";
    child.stdout.on("data", (c) => (printed += String(c)));
    child.stderr.on("data", (c) => (printed += String(c)));
    child.on("close", (code) => done({ code, printed }));
  });
  const file = join(guideDirFor(root, origin, g.goal), "guide.json");
  return { ...r, guide: existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Guide) : undefined };
}

/** Never proven, only walked: exit 0 as walked exits, its status and terminal line saying so, the last photo pointed to. */
function walkedOnly(r: { code: number | null; printed: string; guide: Guide | undefined }): void {
  assert.notEqual(r.guide?.proven, true, r.guide?.status ?? r.printed);
  assert.equal(r.guide?.stoppedBefore, undefined);
  assert.equal(r.guide?.walked, true, r.guide?.status ?? r.printed);
  assert.match(r.guide?.status ?? "", /^Walked on .*: every step done and checked; the end page wasn't independently confirmed$/);
  assert.equal(r.code, 0, r.printed);
  assert.match(r.printed, /^☑ 1 step · walked \(end not confirmed\)$/m);
  assert.doesNotMatch(r.printed, /· proven/);
}

const click = (role: string, name: string) => ({ type: "click" as const, target: { role, name, nth: 0 } });
const open = (name: string, check: SavedStep["check"]): SavedStep => ({ title: `Open ${name}`, intent: `Open ${name}`, check, actions: [click("link", name)] });

describe("a guide's visible end, through the command and the real test run", { concurrency: 3 }, () => {
  it("GOOD ends on the zephyr plugin's own page: proven, the read-as line shown, the title the person's words", async () => {
    const r = await written(project(), [open("zephyr", { kind: "url_contains", text: "/plugins/zephyr" })]);
    assert.equal(r.code, 0, r.printed);
    assert.match(r.printed, new RegExp(`I read this as: ${LINE.replace(/[.,]/g, "\\$&")}`));
    assert.match(r.printed, /^✓ 1 step · proven$/m);
    assert.equal(r.guide?.proven, true, r.guide?.status ?? r.printed);
    assert.equal(r.guide?.goal, "How to find the zephyr plugin", "the title keeps the person's words");
  });

  it("TRAP ends on a list of results whose heading names it (an address check holds): never proven, only walked", async () => {
    const r = await written(project(), [open("Search zephyr", { kind: "url_contains", text: "zephyr" })]);
    walkedOnly(r);
    assert.match(r.guide?.why ?? "", /Results for|zephyr page/, r.guide?.why ?? "");
  });

  it("a walked guide checked again with no AI: still walks (exit 0), never still works; its guide still walked", async () => {
    const d = project();
    const r = await written(d, [open("Search zephyr", { kind: "url_contains", text: "zephyr" })]);
    walkedOnly(r);
    const root = join(d, "contextmachines");
    const dir = guideDirFor(root, origin, GOAL);
    assert.ok(existsSync(join(dir, "test.json")), "its test is kept, every step");
    // An older walk: its date and a photo this check never took. The last photo is all a walked guide's end is judged by.
    const old = JSON.parse(readFileSync(join(dir, "guide.json"), "utf8")) as Guide;
    writeFileSync(join(dir, "guide.json"), JSON.stringify({ ...old, checkedAt: "2026-01-01T00:00:00.000Z", status: "Walked on 1 January 2026: old" }));
    writeFileSync(join(dir, "img", "stale.jpg"), "an older photo");
    const code = await runGuideCheck(["check", basename(dir), "--dir", root], { help: () => "" });
    const last = JSON.parse(readFileSync(join(dir, "check.json"), "utf8")) as { verdict: string; says: string };
    assert.deepEqual([code, last.verdict, last.says], [CHECK_EXIT.works, "still walks", "still walks"]);
    const now = JSON.parse(readFileSync(join(dir, "guide.json"), "utf8")) as Guide;
    assert.equal(now.walked, true);
    assert.notEqual(now.proven, true);
    // Still walks refreshes the photos and the date, as still works does: never an older photo to judge the end by.
    assert.notEqual(now.checkedAt, "2026-01-01T00:00:00.000Z");
    assert.match(now.status, /^Walked on /);
    assert.doesNotMatch(now.status, /January/);
    assert.equal(existsSync(join(dir, "img", "stale.jpg")), false, "the older photos are replaced");
    assert.ok(existsSync(join(dir, "guide.html")) && !existsSync(join(dir, ".check")));
  });

  it("TRAP ends on another plugin's page (an address check holds): never proven, only walked", async () => {
    const r = await written(project(), [open("zephyr-pro", { kind: "url_contains", text: "/plugins/zephyr" })]);
    walkedOnly(r);
  });

  it("TRAP ends on the list of results by a heading check that holds there: never proven, only walked", async () => {
    const r = await written(project(), [open("Search zephyr", { kind: "text_visible", text: "zephyr" })]);
    walkedOnly(r);
    assert.match(r.guide?.why ?? "", /doesn't name the zephyr page alone/, r.guide?.why ?? "");
  });

  // The right item's own page, without what the goal asked for. A guide reading kept for a page ("zephyr", as old
  // rules or a wrong AI gave it) is checked again and dropped, so the run never reads as "end up on the zephyr page".
  // A goal card that wrongly reads the fact as a reach of the zephyr page, as a wrong AI might, or no card at all.
  for (const goal of ["Find the price of zephyr", "Find out whether zephyr supports Windows"]) for (const card of [true, false]) {
    it(`TRAP "${goal}" ends on zephyr's own page, which never shows it (an address check holds, ${card ? "a reach card" : "no card"}): never proven`, async () => {
      const g = fact(goal);
      const r = await written(project(g, { card }), [open("zephyr", { kind: "url_contains", text: "/plugins/zephyr" })], g);
      assert.notEqual(r.code, 0, r.printed);
      assert.notEqual(r.guide?.proven, true, r.guide?.status ?? r.printed);
      assert.doesNotMatch(r.printed, /· proven/);
      assert.doesNotMatch(r.printed, /end up on the zephyr page/, "never read as reaching a page");
      assert.notEqual(r.guide?.walked, true, "a fact guide with no fact read is never walked");
      assert.ok(r.guide, r.printed);
    });
  }

  it("TRAP the right item page, by a heading check that holds there, without what the goal asked: never proven", async () => {
    const g = fact("Find the price of zephyr");
    const r = await written(project(g), [open("zephyr", { kind: "text_visible", text: "zephyr" })], g);
    assert.notEqual(r.code, 0, r.printed);
    assert.notEqual(r.guide?.proven, true, r.guide?.status ?? r.printed);
    assert.notEqual(r.guide?.walked, true, "a fact guide with no fact read is never walked");
    assert.doesNotMatch(r.printed, /· proven/);
  });

  // Whatever the plan's shape, a guide that asks for a fact is proven only by the fact read off the page: no reach
  // card, a heading check that holds on the item's own page, and no price shown there, is never proven.
  it("TRAP a fact guide run as typed (no card, a text check that holds) on the item's own page with no price: never proven", async () => {
    const g = fact("Find the price of zephyr");
    const r = await written(project(g, { card: false }), [open("zephyr", { kind: "text_visible", text: "zephyr" })], g);
    assert.notEqual(r.code, 0, r.printed);
    assert.notEqual(r.guide?.proven, true, r.guide?.status ?? r.printed);
    assert.notEqual(r.guide?.walked, true, "a fact guide with no fact read is never walked");
    assert.doesNotMatch(r.printed, /· proven/);
  });

  it("GOOD a fact guide whose answer is read off the page (a saved answer, checked again with no AI): proven", async () => {
    const g: Asked = { typed: "how much is zephyr?", goal: "How much is zephyr", line: "How much is zephyr" };
    const answer: SavedAnswer = { kind: "fact", text: "zephyr: $9 a month.", quotes: [{ text: "$9 /month", url: `${origin}plans` }], subject: ["zephyr"], item: "zephyr", parts: [{ value: "$9", kind: "money", quote: "$9 /month", rate: "month" }], at: "2026-12-01T00:00:00.000Z" };
    const r = await written(project(g, { card: false }), [open("Plans", { kind: "text_visible", text: "zephyr" })], g, answer);
    assert.equal(r.code, 0, r.printed);
    assert.equal(r.guide?.proven, true, r.guide?.why ?? r.printed);
  });
});
