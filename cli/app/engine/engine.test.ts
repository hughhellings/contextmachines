// The engine parts, plugged into the real engine (runTest), proved end to end on the practice sites
// (cli/app/sites) with scripted brains: no AI, a real Chromium, 127.0.0.1 and *.localhost only.
//   node --test cli/app/engine/engine.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { explore, findingsToOccurrences } from "../../../packages/scanner/src/tester/explore.ts";
import { planTest, runPlan } from "../../../packages/scanner/src/tester/plan.ts";
import { launch } from "../../../packages/scanner/src/tester/record.ts";
import { screencast } from "../../../packages/scanner/src/tester/screencast.ts";
import { runWithRetries } from "../../../packages/scanner/src/tester/retry.ts";
import { runTest, type RunOptions } from "../../../packages/scanner/src/tester/run.ts";
import { guardBrain, VERDICT_WORDS } from "../../../packages/scanner/src/tester/waitfor.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../../../packages/scanner/src/tester/types.ts";
import { leakHits } from "../../leak.ts";
import { startBugGarden, type GardenSite } from "../sites/garden.ts";
import { startProtectSites, type ProtectSites } from "../sites/protect.ts";
import { judgeIssues } from "../sites/tasks.ts";
import { GARDEN_ISSUES, type FoundIssue } from "../sites/garden.ts";

let browser: Browser;
let protect: ProtectSites;
let garden: GardenSite;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-engine-"));
  dirs.push(d);
  return d;
};

before(async () => {
  browser = await launch();
  [protect, garden] = await Promise.all([startProtectSites(), startBugGarden()]);
});
after(async () => {
  await browser?.close();
  await protect?.close();
  await garden?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Move = { click: [string, string] } | { fill: [string, string, string] } | { press: string } | "wait" | "done" | "stuck";

interface Scripted extends TesterBrain {
  plans: number;
  decides: DecideInput[];
}

/** A scripted planner and actor: the plan as given; per step title, these moves in order, then done. */
function scripted(plan: PlannedStep[], moves: Record<string, Move[]>): Scripted {
  const at = new Map<string, number>();
  const b: Scripted = {
    plans: 0,
    decides: [],
    async plan() {
      b.plans++;
      return plan;
    },
    async decide(i): Promise<Action> {
      b.decides.push(i);
      const list = moves[i.step.title] ?? [];
      // A step's first ask (nothing done yet in it) starts its moves again: a brain kept across runs replays its script.
      const k = i.history.length === 0 && !i.problem ? 0 : (at.get(i.step.title) ?? 0);
      at.set(i.step.title, k + 1);
      const m = list[k] ?? "done";
      if (m === "done") return { type: "done" };
      if (m === "wait") return { type: "wait", ms: 1000 };
      if (m === "stuck") return { type: "stuck", why: "scripted" };
      const ref = (role: string, name: string) => new RegExp(`\\[(e\\d+)\\] ${role} "${name}"`).exec(i.snapshot)?.[1] ?? "e9999";
      if ("click" in m) return { type: "click", ref: ref(...m.click) };
      if ("fill" in m) return { type: "fill", ref: ref(m.fill[0], m.fill[1]), value: m.fill[2] };
      return { type: "press", key: m.press };
    },
  };
  return b;
}

const run = (o: Omit<RunOptions, "dir" | "browser">) => runTest({ dir: dir(), browser, wallWaitMs: 300, checkWaitMs: 1500, ...o });

/** Every file of a run's folder, as text (binary too: a value in a JPEG's bytes would show). */
const folderText = (d: string): string => {
  const out: string[] = [];
  const walk = (p: string) => {
    for (const e of readdirSync(p)) {
      const f = join(p, e);
      if (statSync(f).isDirectory()) walk(f);
      else out.push(readFileSync(f).toString("latin1"));
    }
  };
  walk(d);
  return out.join("\n");
};

const SIGNUP: PlannedStep[] = [{ title: "Create the account", intent: "Type ada@example.com as the email and press Create account", check: { kind: "text_visible", text: "Your account is ready." } }];
const SIGNUP_MOVES = { "Create the account": [{ fill: ["textbox", "Email", "ada@example.com"] }, { click: ["button", "Create account"] }] as Move[] };

describe("a protection that stands is named, with its setup line only for an owned host", () => {
  it("a live reCAPTCHA on an owned site: BLOCKED before the send, the setup line given, 0 attempts on the check", async () => {
    protect.reset();
    const brain = scripted(SIGNUP, SIGNUP_MOVES);
    const { result } = await run({ goal: "Create an account and check it says the account is ready", url: new URL("/signup/recaptcha-live", protect.url).href, brain, ownedHost: true });
    assert.equal(result.verdict, "blocked");
    const step = result.steps[0]!;
    assert.equal(step.blockedGroup, "bot_wall");
    assert.match(step.reason ?? "", /Google reCAPTCHA v2/);
    assert.match(step.reason ?? "", /6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI/, "the setup line names Google's test key");
    assert.ok(step.actions.some((a) => a.blocked && /Create account/.test(a.label)), "the send was stopped, not done");
    const f = result.protection?.find((x) => x.kind === "recaptcha");
    assert.ok(f && f.blocking && !f.testMode && f.owned && f.setup && f.docUrl);
    assert.equal(result.botWall, "Google reCAPTCHA v2");
    assert.equal(protect.ledger().liveAttempts, 0);
    assert.equal(protect.ledger().refused.length, 0, "no send reached the site");
    assert.equal(protect.ledger().signups.length, 0);
  });

  it("an AI that says stuck in front of the box (it won't press it): BLOCKED with the setup line, not a FAIL", async () => {
    protect.reset();
    const brain = scripted(SIGNUP, { "Create the account": [{ fill: ["textbox", "Email", "ada@example.com"] }, "stuck"] });
    const { result } = await run({ goal: "Create an account and check it says the account is ready", url: new URL("/signup/recaptcha-live", protect.url).href, brain, ownedHost: true });
    assert.equal(result.verdict, "blocked");
    assert.equal(result.steps[0]!.blockedGroup, "bot_wall");
    assert.match(result.steps[0]!.reason ?? "", /6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI/);
    assert.equal(protect.ledger().liveAttempts, 0);
  });

  it("the same page on a host that isn't the person's: BLOCKED, named, no setup line and no key", async () => {
    protect.reset();
    const { result } = await run({ goal: "Create an account", url: new URL("/signup/recaptcha-live", protect.url).href, brain: scripted(SIGNUP, SIGNUP_MOVES) });
    assert.equal(result.verdict, "blocked");
    assert.doesNotMatch(result.steps[0]!.reason ?? "", /6LeIx|npx contextmachines|test key/);
    const f = result.protection?.find((x) => x.kind === "recaptcha");
    assert.ok(f && f.blocking && !f.owned && f.setup === undefined && f.docUrl === undefined);
    assert.equal(protect.ledger().liveAttempts, 0);
  });

  it("a Cloudflare challenge page: BLOCKED at the first look, named, no AI asked", async () => {
    protect.reset();
    const brain = scripted([{ title: "Open the guide", intent: "Open the guide", check: { kind: "url_contains", text: "/cf/guide" } }], {});
    const { result } = await run({ goal: "Open the docs and then the guide", url: new URL("/cf/", protect.url).href, brain, ownedHost: true });
    assert.equal(result.verdict, "blocked");
    assert.equal(brain.plans, 0);
    assert.equal(result.steps[0]!.blockedGroup, "bot_wall");
    const f = result.protection?.find((x) => x.kind === "cloudflare_challenge");
    assert.ok(f?.setup && /WAF|skip/i.test(f.setup));
    assert.match(result.steps[0]!.reason ?? "", /Setup: In Cloudflare/);
    assert.equal(protect.ledger().liveAttempts, 0);
  });
});

describe("a run never waits for a person (no mid-run hand-over)", () => {
  const CHECK_PLAN: PlannedStep[] = [{ title: "Read the dashboard", intent: "Check the dashboard says all green", check: { kind: "text_visible", text: "all green" } }];

  it("the human-check page ends BLOCKED, untouched, nothing planned, no hand-over", async () => {
    protect.reset();
    const brain = scripted(CHECK_PLAN, {});
    const { result } = await run({ goal: "Open the dashboard and check it says all green", url: new URL("/check/app", protect.url).href, brain });
    assert.equal(result.verdict, "blocked");
    assert.equal(brain.plans, 0);
    assert.equal(result.steps[0]!.blockedGroup, "bot_wall");
    assert.ok(result.protection?.some((f) => f.kind === "unknown_captcha" && f.blocking));
    assert.equal(result.handovers, undefined);
    assert.equal(protect.ledger().liveAttempts, 0);
    assert.equal(protect.ledger().checkPassed, 0);
  });

  it("a live reCAPTCHA box on a run whose screen is shown (someone may be watching): BLOCKED before the send, nothing waited for", async () => {
    protect.reset();
    const signupsBefore = protect.ledger().signups.length;
    const solvedBefore = protect.ledger().solved;
    const t0 = Date.now();
    const { result } = await run({
      goal: "Create an account and check it says the account is ready", url: new URL("/signup/recaptcha-live", protect.url).href, ownedHost: true,
      brain: scripted(SIGNUP, SIGNUP_MOVES), onPage: () => {},
    });
    assert.equal(result.verdict, "blocked", JSON.stringify(result.steps.map((s) => [s.verdict, s.reason])));
    assert.equal(result.handovers, undefined);
    assert.equal(protect.ledger().signups.length, signupsBefore);
    assert.equal(protect.ledger().solved, solvedBefore);
    assert.ok(Date.now() - t0 < 120_000, "no five-minute wait for a person");
  });

  it("the engine has no hand-over option and no pop-up words left", () => {
    const src = readFileSync(new URL("../../../packages/scanner/src/tester/run.ts", import.meta.url), "utf8");
    assert.doesNotMatch(src, /handOver|askCode|\.pause\(/);
  });
});

describe("the app log, and masked pictures", () => {
  it("a run on the garden's search keeps its console error in the log, with its step; the verdict stays PASS", async () => {
    const brain = scripted([{ title: "Search for mug", intent: "Type mug in the search box and press Enter", check: { kind: "text_visible", text: "Blue mug" } }], {
      "Search for mug": [{ fill: ["textbox", "Search the shop", "mug"] }, { press: "Enter" }],
    });
    const lines: unknown[] = [];
    const { result } = await run({ goal: "Search for mug and check Blue mug is in the results", url: new URL("/search", garden.url).href, brain, onLog: (e) => lines.push(e) });
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps));
    const err = result.log?.find((e) => e.kind === "console" && /Search index failed to load/.test(e.text));
    assert.ok(err, JSON.stringify(result.log));
    assert.ok(typeof err.at === "number" && err.step >= 0);
    assert.ok(lines.length >= 1, "told live");
    const found: FoundIssue[] = (result.log ?? []).filter((e) => e.level === "error").map((e) => ({ kind: "console_error", title: e.text, page: "/search", evidence: { source: "measured", kind: "console_error", text: e.text, ...(e.url ? { url: e.url } : {}) } }));
    assert.deepEqual(judgeIssues([GARDEN_ISSUES.find((i) => i.id === "g-console")!], found, false).missed, []);
  });

  let card: Server;
  let cardUrl = "";
  before(async () => {
    card = createServer((req, res) => {
      if (req.url?.startsWith("/paid")) return res.end(`<!doctype html><title>Paid</title><h1>Thanks</h1>`);
      res.setHeader("content-type", "text/html");
      res.end(`<!doctype html><title>Card</title><style>body{background:#fff;margin:0;padding:40px}input{display:block;width:300px;height:40px;margin:10px 0;font-size:22px;background:#fff}</style>
<form action="/paid"><label for="n">Name</label><input id="n" name="fullname"><label for="c">Card number</label><input id="c" name="cardnumber" autocomplete="cc-number"><button>Pay later</button></form>
<script>console.error("token=abc123secretvalue456 in a log line")</script>`);
    });
    await new Promise<void>((r) => card.listen(0, "127.0.0.1", r));
    cardUrl = `http://127.0.0.1:${(card.address() as AddressInfo).port}/`;
  });
  after(() => card?.close());

  it("a card number typed on the page is painted over in the step photo; the name beside it is not; the log redacts a token", async () => {
    const brain = scripted([{ title: "Fill the card", intent: "Type Ada as the name and 4242424242424242 as the card number", check: { kind: "element_visible", role: "textbox", name: "Card number" } }], {
      "Fill the card": [{ fill: ["textbox", "Name", "Ada"] }, { fill: ["textbox", "Card number", "4242424242424242"] }],
    });
    const d = dir();
    const { result } = await runTest({ dir: d, browser, wallWaitMs: 300, checkWaitMs: 1500, goal: "Fill the card form", url: cardUrl, brain });
    const shot = result.steps[0]!.screenshot;
    assert.ok(shot, JSON.stringify(result.steps));
    // Decode the JPEG in the browser and sample the two fields' boxes.
    const page = await (await browser.newContext()).newPage();
    await page.goto(cardUrl);
    const boxes = await page.evaluate(() => ["#n", "#c"].map((s) => document.querySelector(s)!.getBoundingClientRect()).map((r) => ({ x: r.x + 6, y: r.y + 6, w: r.width - 12, h: r.height - 12 })));
    const jpeg = readFileSync(join(d, shot)).toString("base64");
    const share = await page.evaluate(async ({ jpeg, boxes }) => {
      const img = new Image();
      img.src = `data:image/jpeg;base64,${jpeg}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      return boxes.map((b) => {
        const d = g.getImageData(b.x, b.y, b.w, b.h).data;
        let near = 0;
        for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k]! - 0x3a) < 14 && Math.abs(d[k + 1]! - 0x3a) < 14 && Math.abs(d[k + 2]! - 0x3a) < 14) near++;
        return near / (d.length / 4);
      });
    }, { jpeg, boxes });
    await page.context().close();
    assert.ok(share[1]! > 0.95, `card field masked (${share[1]})`);
    assert.ok(share[0]! < 0.2, `name field not masked (${share[0]})`);
    const log = JSON.stringify(result.log ?? []);
    assert.doesNotMatch(log, /abc123secretvalue456/);
    // The page's token in a console line: in no file of the run, in any form (leak checker).
    assert.deepEqual(leakHits({ token: "abc123secretvalue456" }, [{ where: "run folder", text: folderText(d) }]), []);
  });
});

describe("the live screen once a secret shows", () => {
  // Raw frames stop once a secure field holds a value; masked photos then keep coming between actions,
  // so a person at a hand-over still sees the page. They stop with the screencast.
  it("masked photos keep coming between actions, and stop with stop()", async () => {
    const page = await (await browser.newContext()).newPage();
    try {
      const srv = createServer((_q, r) => r.end(`<!doctype html><title>P</title><input type="password" id="p">`));
      await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
      try {
        await page.goto(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`);
        await page.fill("#p", "hunter2-secret");
        const frames: number[] = [];
        const cast = await screencast(page, () => frames.push(Date.now()));
        assert.equal(cast.mode, "screencast");
        await cast.after();
        const n = frames.length;
        await page.waitForTimeout(2600);
        assert.ok(frames.length - n >= 2, `masked photos between actions: ${frames.length - n}`);
        await cast.stop();
        const m = frames.length;
        await page.waitForTimeout(1500);
        assert.equal(frames.length, m, "none after stop");
      } finally {
        srv.close();
      }
    } finally {
      await page.context().close();
    }
  });
});

describe("plan first, waitFor and the 3/5 guard, retries", () => {
  it("plan first on the garden: exactly 1 plan ask; Run asks no planner; an edited card loses its saved clicks", async () => {
    const plan: PlannedStep[] = [
      { title: "Open Search", intent: "Click Search in the menu", check: { kind: "url_contains", text: "/search" } },
      { title: "Search for mug", intent: "Type mug in the search box and press Search", check: { kind: "text_visible", text: "Blue mug" } },
    ];
    const brain = scripted(plan, { "Open Search": [{ click: ["link", "Search"] }], "Search for mug": [{ fill: ["textbox", "Search the shop", "mug"] }, { click: ["button", "Search"] }] });
    const url = garden.url;
    const planned = await planTest({ goal: "Search the shop for mug", url, brain, browser });
    assert.equal(planned.asks, 1);
    assert.equal(brain.plans, 1);
    assert.deepEqual(planned.steps.map((c) => c.kind), ["act", "act"]);
    const first = await runPlan({ goal: "Search the shop for mug", url, cards: planned.steps, brain, browser, dir: dir(), wallWaitMs: 300 });
    assert.equal(first.result.verdict, "pass", JSON.stringify(first.result.steps.map((s) => [s.verdict, s.reason])));
    assert.equal(brain.plans, 1, "Generate then Run: 1 plan ask in all");
    assert.ok(first.save);
    const saved = { version: 1 as const, savedAt: new Date().toISOString(), ...first.save! };
    // The second card edited: only it asks the AI again; the first replays its saved click.
    const asked = brain.decides.length;
    const edited = planned.steps.map((c, i) => (i === 1 ? { ...c, intent: `${c.intent}, then read the results`, edited: true as const } : c));
    const second = await runPlan({ goal: "Search the shop for mug", url, cards: edited, previous: saved, brain, browser, dir: dir(), wallWaitMs: 300 });
    assert.equal(second.result.verdict, "pass");
    assert.equal(second.result.steps[0]!.replayed, true);
    assert.ok(!second.result.steps[1]!.replayed);
    assert.ok(brain.decides.slice(asked).every((d) => d.n === 2), "only the edited step asked the AI");
    assert.equal(brain.plans, 1);
  });

  it("waitFor: the garden's slow report page (6 s) is waited for by the browser: a click, one wait and done, 3 model asks", async () => {
    const brain = scripted([{ title: "Open Reports", intent: "Click Reports and wait for the report", check: { kind: "text_visible", text: "Reports" } }], { "Open Reports": [{ click: ["link", "Reports"] }, "wait", "done"] });
    const { result } = await run({ goal: "Open the reports", url: garden.url, brain, checkWaitMs: 500 });
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps.map((s) => [s.verdict, s.reason, s.actions.map((a) => a.label)])));
    assert.ok(brain.decides.length <= 3, `asks: ${brain.decides.length}`);
  });

  it("the 3/5 guard: a dead Save button ends the step after 5 tries that didn't work, without a 6th model call", async () => {
    let asks = 0;
    // Presses that change nothing, with failed fills between, so the engine's own loop guards don't end it first.
    const press: Move = { click: ["button", "Save changes"] };
    const fill: Move = { fill: ["button", "Save changes", "x"] };
    const inner = scripted([{ title: "Save", intent: "Press Save changes", check: { kind: "text_visible", text: "Saved" } }], { Save: [press, fill, press, fill, press, fill, press] });
    const counting: TesterBrain = { plan: (...a) => inner.plan(...a), decide: (i) => ((asks++), inner.decide(i)) };
    const guarded = guardBrain(counting);
    const { result } = await run({ goal: "Save the settings", url: new URL("/settings", garden.url).href, brain: guarded, maxPerStep: 12 });
    assert.notEqual(result.verdict, "pass");
    // The dead-press rule (silent.ts deadPress) may end it first, as the measured FAIL it is: a button pressed
    // 3 times that changed nothing and sent nothing. Either way it ends without more model calls than tries.
    if (/does nothing: pressed \d+ times/.test(result.steps[0]?.reason ?? "")) {
      assert.equal(result.verdict, "fail");
      assert.ok(asks <= 5, `${asks} model asks`);
      return;
    }
    assert.match(JSON.stringify(result.steps[0]), new RegExp(VERDICT_WORDS.slice(0, 30)));
    assert.equal(guarded.guard.ended, 1, JSON.stringify(result.steps.map((s) => [s.verdict, s.reason, s.actions.map((a) => a.label)])));
    assert.equal(asks, 5, "5 model asks for the 5 tries; the 6th answer came from the guard");
  });

  it("retries: a fail then a pass is FLAKY, never PASS; a BLOCKED run is not retried", async () => {
    let n = 0;
    const flaky = await runWithRetries(async () => {
      n++;
      const want = n === 1 ? "Nowhere to be seen" : "Blue mug";
      return (await run({ goal: "See the mug", url: new URL("/shop", garden.url).href, brain: scripted([{ title: "Look", intent: "Look at the shop", check: { kind: "text_visible", text: want } }], {}) })).result;
    }, { retries: 1 });
    assert.equal(flaky.verdict, "flaky");
    assert.equal(flaky.attempts.length, 2);
    protect.reset();
    const blocked = await runWithRetries(async () => (await run({ goal: "Open the dashboard", url: new URL("/check/app", protect.url).href, brain: scripted([], {}) })).result, { retries: 2 });
    assert.equal(blocked.verdict, "blocked");
    assert.equal(blocked.attempts.length, 1);
  });
});

describe("Discovery on the bug garden", () => {
  it("finds every planted bug, 0 off-site navigations, 0 hits on the partner site, and gives the issues store its rows", async () => {
    const before = garden.partnerHits().length;
    const r = await explore({ url: garden.url, origins: [garden.url], browser, dir: dir(), limits: { maxSteps: 14, maxMinutes: 5 }, owned: true });
    assert.equal(r.offSiteNavigations, 0);
    assert.equal(garden.partnerHits().length - before, 0);
    const found: FoundIssue[] = r.findings.map((f) => ({ kind: f.kind as FoundIssue["kind"], title: f.title, evidence: f.evidence, ...(f.evidence.url ? { page: new URL(f.evidence.url, garden.url).pathname } : {}) }));
    const judged = judgeIssues(GARDEN_ISSUES, found, false);
    // g-nosend ("Send message" never sends) is a form's submit named "send": Discovery never presses it (the
    // deny list), so it is the test run's to find (ga-contact, a failed step), not Discovery's.
    assert.deepEqual(judged.missed, ["g-nosend"], `missed: ${judged.missed.join(", ")}\n${r.summary}`);
    assert.deepEqual(judged.unexpected.map((f) => f.title), [], "nothing filed on a trap");
    const rows = findingsToOccurrences(r, { runId: "run_1", testName: "Explore", at: new Date().toISOString() });
    assert.equal(rows.length, r.findings.length);
    assert.ok(rows.every((x) => typeof x.occurrence.videoAt === "number"));
  });
});
