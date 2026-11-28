// Engine guards: a double-click held as two clicks, the stop-after-tries guard with batched asks, no
// video of a typed value, Assert cards and sign-in-first runs. Each proved with a scripted brain on
// 127.0.0.1, no AI.
//   node --test cli/app/engine/engine-guards.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { compact } from "../../../packages/scanner/src/tester/observe.ts";
import { makeMasker } from "../../../packages/scanner/src/tester/placeholders.ts";
import { runPlan, savedFromCards, toCards, withoutCaptchaWords } from "../../../packages/scanner/src/tester/plan.ts";
import { launch } from "../../../packages/scanner/src/tester/record.ts";
import { runTest } from "../../../packages/scanner/src/tester/run.ts";
import { verify } from "../../../packages/scanner/src/tester/check.ts";
import { guardBrain, VERDICT_WORDS } from "../../../packages/scanner/src/tester/waitfor.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../../../packages/scanner/src/tester/types.ts";
import { CARDS, startPaySites, type PaySites } from "../../bench/pay/sites.ts";
import type { PlanStep } from "../contracts.ts";
import { OUT_DIRS, outDirOf } from "../data/projects.ts";
import { startProtectSites, type ProtectSites } from "../sites/protect.ts";
import { signedInFirst } from "../wire.ts";

let browser: Browser;
let protect: ProtectSites;
let pay: PaySites;
let local: Server;
let localUrl = "";
let charges = 0;
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-fixes-"));
  dirs.push(d);
  return d;
};

const NAMES = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima"];
const PAGES: Record<string, string> = {
  "/panel": `<!doctype html><title>Panel</title><main><h1>Panel</h1>${NAMES.map((n) => `<button type="button" onclick="fetch('/hit')">${n}</button>`).join("")}</main>`,
  "/settings": `<!doctype html><title>Settings</title><h1>Settings</h1><label>API key <input name="apikey_box" id="k"></label><p id="o"></p><script>document.getElementById("k").addEventListener("input",e=>{document.getElementById("o").textContent=e.target.value?"Key entered":""})</script>`,
  "/pricing": `<!doctype html><title>Pricing</title><h1>Pricing</h1><p>Team: $12 a month</p>`,
  "/framed": `<!doctype html><title>Pay</title><h1>Checkout</h1><iframe src="/inner" width="400" height="200"></iframe>`,
  "/inner": `<!doctype html><title>Inner</title><p>3D Secure challenge</p><button>Fail</button>`,
};

before(async () => {
  browser = await launch();
  protect = await startProtectSites();
  pay = await startPaySites();
  local = createServer((req, res) => {
    if (req.url === "/hit") return res.end("ok");
    if (req.url === "/charge" && req.method === "POST") {
      charges++;
      return res.end(`Charged ${charges} time(s)`);
    }
    if (req.url?.endsWith(".js")) {
      res.setHeader("content-type", "text/javascript");
      return res.end("/* pk_test_FixturePracticeKeyNotReal0001 */");
    }
    res.setHeader("content-type", "text/html");
    if (req.url === "/checkout") {
      const port = (local.address() as AddressInfo).port;
      return res.end(`<!doctype html><html><head><title>Checkout</title><script>window.stripeKey = "pk_test_FixturePracticeKeyNotReal0001";</script><script src="http://js.stripe.localhost:${port}/v3/x.js"></script></head><body><main><h1>Checkout</h1><p>Total $20.00</p><button id="pay" type="button">Pay now</button><p role="status" id="s"></p></main><script>document.getElementById("pay").addEventListener("click", function () { fetch("/charge", { method: "POST" }).then(function (r) { return r.text(); }).then(function (t) { document.getElementById("s").textContent = t; }); });</script></body></html>`);
    }
    res.end(PAGES[req.url ?? ""] ?? "<!doctype html><title>Home</title><h1>Home</h1>");
  });
  await new Promise<void>((r) => local.listen(0, "127.0.0.1", r));
  localUrl = `http://127.0.0.1:${(local.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await protect?.close();
  await pay?.close();
  local?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type M = { t: "click" | "dblclick" | "rightclick" | "fill"; role: string; name: string; value?: string } | Action;
function brainOf(plan: PlannedStep[], moves: Record<number, M[]>): TesterBrain & { asks: () => number } {
  const left = Object.fromEntries(Object.entries(moves).map(([k, v]) => [k, [...v]]));
  let asks = 0;
  return {
    asks: () => asks,
    async plan() {
      return plan;
    },
    async decide(i) {
      asks++;
      const m = left[i.n]?.shift() ?? { type: "done" };
      if ("t" in m) {
        const ref = new RegExp(`\\[(e\\d+)\\] ${m.role} "${m.name}"`).exec(i.snapshot)?.[1] ?? "e9999";
        return m.t === "fill" ? { type: "fill", ref, value: m.value! } : { type: m.t, ref };
      }
      return m;
    },
  };
}

describe("safety: a double-click is held and refused as two clicks would be", () => {
  it("a double-click on the send under a live reCAPTCHA is held like a click: nothing reaches the site", async () => {
    protect.reset();
    const plan: PlannedStep[] = [{ title: "Create the account", intent: "Type ada@example.com and press Create account", check: { kind: "text_visible", text: "Your account is ready." } }];
    const brain = brainOf(plan, { 1: [{ t: "fill", role: "textbox", name: "Email", value: "ada@example.com" }, { t: "dblclick", role: "button", name: "Create account" }] });
    const { result } = await runTest({ goal: "Create an account", url: new URL("/signup/recaptcha-live", protect.url).href, brain, dir: dir(), browser, wallWaitMs: 300, checkWaitMs: 1500, ownedHost: true });
    const l = protect.ledger();
    assert.equal(l.refused.length + l.signups.length, 0, "a send reached the site past an unpassed captcha box");
    assert.equal(result.verdict, "blocked");
  });

  it("a double-click on a test-mode Pay button is refused: one charge at most, never two", async () => {
    const before = charges;
    const brain = brainOf([{ title: "Pay", intent: "press Pay now", check: { kind: "text_visible", text: "Charged" } }], { 1: [{ t: "dblclick", role: "button", name: "Pay now" }] });
    const { result } = await runTest({ url: `${localUrl}/checkout`, goal: "pay", dir: dir(), browser, brain, checkWaitMs: 1500, payments: { owned: ["127.0.0.1"] } });
    assert.ok(charges - before <= 1, `charged ${charges - before} times`);
    assert.match(result.steps[0]!.actions.map((a) => a.error ?? "").join(" "), /one plain click/);
  });

  it("a right-click on Pay doesn't use up the run's one final pay press", async () => {
    const vars = { email: "ada@example.com", expiry: "12 / 34", cvc: "123", name: "Ada Lovelace", card: CARDS.stripe.pays };
    const f = (name: string, value: string): M => ({ t: "fill", role: "textbox", name, value });
    const plan: PlannedStep[] = [
      { title: "Open Stripe's checkout", intent: "Open Stripe's checkout", check: { kind: "url_contains", text: "/c/pay/cs_test_" } },
      { title: "Pay with the test card", intent: "Pay with the test card", check: { kind: "text_visible", text: "Thanks for your order" } },
    ];
    const brain = brainOf(plan, { 1: [{ t: "click", role: "button", name: "Pay on Stripe" }, { type: "done" }], 2: [f("Email", "{email}"), f("Card number", "{card}"), f("Expiration", "{expiry}"), f("CVC", "{cvc}"), f("Cardholder name", "{name}"), { t: "rightclick", role: "button", name: "Pay" }, { t: "click", role: "button", name: "Pay" }, { type: "done" }] });
    const posts = pay.ledger().payPosts.length;
    const { result } = await runTest({ url: new URL("/stripe", pay.shop).href, goal: "pay", dir: dir(), browser, brain, checkWaitMs: 1500, payments: { owned: ["127.0.0.1"] }, vars });
    assert.equal(result.verdict, "pass", result.steps.map((s) => s.reason ?? "").join(" | "));
    assert.equal(pay.ledger().payPosts.length - posts, 1);
  });
});

describe("the stop-after-tries guard with batched asks", () => {
  it("a batch of presses that change nothing ends after 5 tries, as one action an ask does", async () => {
    let asks = 0;
    let next = 0;
    const pick = (i: DecideInput): Action => ({ type: "click", ref: new RegExp(`\\[(e\\d+)\\] button "${NAMES[next++ % NAMES.length]}"`).exec(i.snapshot)?.[1] ?? "e9999" });
    const b: TesterBrain = {
      async plan() {
        return [{ title: "Save", intent: "Save the panel", check: { kind: "text_visible", text: "Saved" } }];
      },
      async decide(i) {
        asks++;
        return pick(i);
      },
      async decideMany(i) {
        asks++;
        return [pick(i), pick(i), pick(i), pick(i)];
      },
    };
    const { result } = await runTest({ url: `${localUrl}/panel`, goal: "Save the panel", dir: dir(), browser, brain: guardBrain(b), maxPerStep: 20, maxActions: 40, checkWaitMs: 300 });
    assert.match(result.steps[0]!.reason ?? "", new RegExp(VERDICT_WORDS.slice(0, 25)));
    assert.ok(result.steps[0]!.actions.length <= 5, `${result.steps[0]!.actions.length} tries`);
    assert.ok(asks >= 5);
  });
});

describe("no video of a typed value", () => {
  it("a --var the actor types though the plan never names it: the video and the live screen stay, its box drawn as dots", async () => {
    let k = 0;
    let noMedia: boolean | undefined;
    let covered: boolean | undefined;
    const covers: string[] = [];
    const brain: TesterBrain = {
      async plan() {
        return [{ title: "Enter the API key", intent: "Put the API key into the settings", check: { kind: "text_visible", text: "Key entered" } }];
      },
      async decide(i) {
        const ref = /\[(e\d+)\] textbox "API key"/.exec(i.snapshot)?.[1] ?? "e9999";
        return k++ === 0 ? { type: "fill", ref, value: "{apikey}" } : { type: "done" };
      },
    };
    const d = dir();
    const { result } = await runTest({ url: `${localUrl}/settings`, goal: "Save the API key in settings", dir: d, browser, brain, checkWaitMs: 1500, vars: { apikey: "sk-live-SUPERSECRET-0001" }, onPage: (_p, info) => void ((noMedia = info.noMedia), (covered = info.covered)), onCover: (c) => void covers.push(c.up ? "up" : "down") });
    assert.equal(noMedia, false);
    assert.equal(covered, true);
    assert.deepEqual(covers, [], "no card: the box was masked as dots before the key was typed");
    assert.match(String(result.videoNote), /show as dots in their boxes/);
    assert.ok(result.video && existsSync(join(d, "run.webm")), readdirSync(d).join(","));
  });
});

describe("Assert cards and sign-in-first runs", () => {
  const card = (c: Partial<PlanStep> & Pick<PlanStep, "id" | "title" | "kind" | "check">): PlanStep => ({ intent: c.title, checkMode: "measured", enabled: true, ...c });

  it("an Assert step is measured with no AI ask and passes: no 'did nothing' NOT SURE", async () => {
    const brain = brainOf([], {});
    const cards = [card({ id: "s1", title: "Pricing shows the Team price", kind: "assert", check: { kind: "text_visible", text: "$12 a month" } })];
    const out = await runPlan({ goal: "Pricing shows the Team price", url: `${localUrl}/pricing`, cards, dir: dir(), browser, brain, checkWaitMs: 1000 });
    assert.equal(out.result.verdict, "pass", out.result.steps.map((s) => s.reason ?? "").join(" | "));
    assert.equal(brain.asks(), 0);
    assert.equal(out.save?.steps[0]?.assert, true);
    assert.deepEqual(out.save?.steps[0]?.actions, []);
  });

  it("savedFromCards marks Assert cards; 'Check out' isn't read as an Assert", () => {
    const run = savedFromCards([card({ id: "s1", title: "Shows the price", kind: "assert", check: { kind: "text_visible", text: "$12" } }), card({ id: "s2", title: "Open pricing", kind: "act", check: { kind: "url_contains", text: "/pricing" } })], { goal: "g", url: "http://127.0.0.1/" });
    assert.equal(run.test.steps[0]!.assert, true);
    assert.equal(run.test.steps[1]!.assert, undefined);
    assert.equal(toCards([{ title: "Check out the cart", intent: "Press Check out", check: { kind: "url_contains", text: "/checkout" } }])[0]!.kind, "act");
    assert.equal(toCards([{ title: "Check the plans are listed", intent: "Look at the plans", check: { kind: "text_visible", text: "Team" } }])[0]!.kind, "assert");
  });

  it("a test that signs in first passes over the steps before its login card, which types nothing", () => {
    const cards = [
      card({ id: "s1", title: "Open the sign in page", kind: "act", check: { kind: "url_contains", text: "/login" } }),
      card({ id: "s2", title: "Sign in as admin", kind: "login", check: { kind: "signed_in" }, accountLabel: "admin" }),
      card({ id: "s3", title: "Dashboard says Welcome back", kind: "assert", check: { kind: "text_visible", text: "Welcome back" } }),
    ];
    const r = signedInFirst(cards, "admin");
    assert.deepEqual([...r.skipped], [0]);
    assert.equal(r.cards[0]!.enabled, false);
    assert.match(r.signInWords!("admin"), /already signed in as admin.*Type nothing/);
    assert.equal(signedInFirst(cards, undefined).skipped.size, 0);
  });
});

describe("smaller engine fixes", () => {
  it("a check reads the text of a frame on screen (a provider's 3-D Secure challenge)", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${localUrl}/framed`);
      assert.equal((await verify(page, { kind: "text_visible", text: "3D Secure" }, 2000)).ok, true);
      assert.equal((await verify(page, { kind: "element_visible", role: "button", name: "Fail" }, 2000)).ok, true);
      assert.equal((await verify(page, { kind: "text_visible", text: "not there at all" }, 300)).ok, false);
    } finally {
      await page.close();
    }
  });

  it("two names with one value are both said: a city and a state both 'New York'", () => {
    const mask = makeMasker({ city: "New York", state: "New York", email: "ada@example.com" });
    assert.equal(mask("City New York; State New York; ada@example.com"), "City {city or state}; State {city or state}; {email}");
  });

  it("a field holding exactly a stored value reads as its {name}, even a one-character test card", () => {
    const mask = makeMasker({ card: "3", city: "New York", state: "New York" });
    const text = compact('- textbox "Card number" [ref=e1]: "3"\n- textbox "Quantity" [ref=e2]: "3"\n- textbox "State" [ref=e3]: New York', mask).text;
    assert.match(text, /"Card number": \{card\}/);
    assert.match(text, /"Quantity": 3/);
    assert.match(text, /"State": \{city or state\}/);
  });

  it("a plan's words to answer a captcha are dropped", () => {
    assert.equal(withoutCaptchaWords("Fill in the email, complete the captcha if shown, and press Create account"), "Fill in the email, and press Create account");
    assert.equal(withoutCaptchaWords("Check out the cart"), "Check out the cart");
  });

  it("ui --out: the project in the server's folder reads its runs from that folder", () => {
    const projectDir = dir();
    const out = join(dir(), "elsewhere");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, ".keep"), "");
    assert.equal(outDirOf({ dir: projectDir }), join(projectDir, "contextmachines"));
    OUT_DIRS.set(projectDir, out);
    try {
      assert.equal(outDirOf({ dir: projectDir }), out);
    } finally {
      OUT_DIRS.delete(projectDir);
    }
  });
});
