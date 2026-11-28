// Silent failures, by the rule "a red toast or console error is a failure". A press that
// throws in the page (a console TypeError, an uncaught error) and shows nothing new is a measured FAIL
// with the error as evidence, never a PASS; a noisy page whose errors are unrelated and whose success
// shows still passes. An error toast after a send is the site's refusal. A newsletter form
// that only logs a TypeError is one of the pages. Our own small local pages.
//   node --test cli/silent-failure.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { goalAsks, localAskAllows, subscribeOnly } from "../packages/scanner/src/tester/act.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import { isPressError, namedLikeGoal, newRefusals, pressErrors, showsNothingNew, silentFailure, type PressMark } from "../packages/scanner/src/tester/silent.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import type { AppLogEntry } from "./app/contracts.ts";

const err = (text: string, at: number, kind: AppLogEntry["kind"] = "console", extra: Partial<AppLogEntry> = {}): AppLogEntry => ({ kind, level: "error", text, step: 1, at, ...extra });
const mark = (o: Partial<PressMark> = {}): PressMark => ({ name: "Subscribe", from: 5, to: 5.4, before: "Get one email\nSubscribe", after: "Get one email\nSubscribe", urlBefore: "http://x.test/", urlAfter: "http://x.test/", sendLike: true, ...o });

describe("pressErrors: only errors tied to the press", () => {
  it("takes an error logged during or right after the press", () => {
    assert.equal(pressErrors([err("TypeError: x is undefined", 5.2)], mark()).length, 1);
    assert.equal(pressErrors([err("TypeError: x is undefined", 8)], mark()).length, 1);
  });
  it("leaves one from before the press, or long after it, or after the next press", () => {
    assert.equal(pressErrors([err("TypeError: boom", 3)], mark()).length, 0);
    assert.equal(pressErrors([err("TypeError: boom", 9)], mark()).length, 0);
    assert.equal(pressErrors([err("TypeError: boom", 6.5)], mark(), 6).length, 0);
  });
  it("leaves a noisy page's repeat: the same words logged before the press", () => {
    assert.equal(pressErrors([err("Ad script failed", 2), err("Ad script failed", 5.3)], mark()).length, 0);
  });
  it("leaves a noisy page's repeat first logged in an earlier step: the whole log is read, not only the step's", () => {
    const entries = [{ ...err("Analytics beacon failed", 1), step: 0 }, err("Analytics beacon failed", 5.2)];
    assert.equal(pressErrors(entries, mark()).length, 0);
    assert.equal(silentFailure(entries, [mark()]), undefined);
  });
  it("counts uncaught errors, console errors and 5xx answers to writes; not a missing icon or a 5xx GET", () => {
    assert.ok(isPressError(err("ReferenceError: y", 0, "pageerror")));
    assert.ok(isPressError(err("POST 500 Internal Server Error", 0, "http_error", { status: 500, method: "POST" })));
    assert.ok(!isPressError(err("GET 500", 0, "http_error", { status: 500, method: "GET" })));
    assert.ok(!isPressError(err("Failed to load resource: the server responded with a status of 404", 0)));
    assert.ok(!isPressError({ ...err("deprecated", 0), level: "warn" }));
  });
});

describe("silentFailure", () => {
  it("an error and nothing new is measured", () => {
    const s = silentFailure([err("Uncaught TypeError: Cannot read properties of undefined (reading 'subscribe')", 5.3)], [mark()]);
    assert.equal(s?.measured, true);
    assert.match(s?.reason ?? "", /failed silently.*TypeError/);
  });
  it("an error while the page changed is only words added to a FAIL", () => {
    const s = silentFailure([err("TypeError: x", 5.3)], [mark({ after: "Get one email\nThanks, you're in" })]);
    assert.equal(s?.measured, false);
  });
  it("a press not like the step's send is not looked at", () => {
    assert.equal(silentFailure([err("TypeError: x", 5.3)], [mark({ sendLike: false })]), undefined);
  });
  it("an error toast after the press is the site's refusal; a validation line is not", () => {
    assert.deepEqual(newRefusals({ alertsBefore: [], alertsAfter: ["Something went wrong. Please try again."] }), ["Something went wrong. Please try again."]);
    assert.deepEqual(newRefusals({ alertsBefore: ["Server error"], alertsAfter: ["Server error"] }), []);
    assert.deepEqual(newRefusals({ alertsBefore: [], alertsAfter: ["Email is required"] }), []);
    assert.equal(silentFailure([], [mark({ alertsAfter: ["Could not subscribe you"] })])?.measured, true);
  });
  it("showsNothingNew sees a new line, a gone line, a new address and a changed field", () => {
    assert.ok(showsNothingNew(mark()));
    assert.ok(!showsNothingNew(mark({ after: "Get one email\nSubscribe\nDone" })));
    assert.ok(!showsNothingNew(mark({ after: "Subscribe" })));
    assert.ok(!showsNothingNew(mark({ urlAfter: "http://x.test/thanks" })));
  });
  it("namedLikeGoal", () => {
    assert.ok(namedLikeGoal("Subscribe", "Subscribe to a newsletter"));
    assert.ok(!namedLikeGoal("Menu", "Subscribe to a newsletter"));
    // Filler words never make a press the goal's send: "Next page", "Confirm cookies", "Open menu".
    assert.ok(!namedLikeGoal("Next page", "Open the next page and check the form"));
    assert.ok(!namedLikeGoal("Confirm cookies", "Subscribe and confirm the signup feedback"));
    assert.ok(!namedLikeGoal("Accept", "Accept the terms, then check this works"));
  });
});

describe("subscribing on a local page whose goal asks for it", () => {
  it("is let through for a plain Subscribe only", () => {
    assert.ok(goalAsks("Subscribe to a newsletter and confirm the signup feedback.").includes("subscribe"));
    assert.ok(!goalAsks("Don't subscribe to anything").includes("subscribe"));
    assert.ok(!goalAsks("Subscribe to the Pro plan").includes("subscribe"));
    assert.ok(subscribeOnly("Subscribe"));
    assert.ok(subscribeOnly("Subscribe to the newsletter"));
    assert.ok(!subscribeOnly("Subscribe and pay"));
    assert.ok(!subscribeOnly("Subscribe $9/mo"));
    assert.ok(!subscribeOnly("Start free trial"));
    const goal = "Subscribe to a newsletter";
    assert.ok(localAskAllows("Subscribe", { top: "http://localhost:4280/e/x", goal }));
    assert.ok(!localAskAllows("Subscribe", { top: "https://example.com/", goal }));
    assert.ok(!localAskAllows("Subscribe", { top: "http://localhost:4280/", goal: "Read the blog" }));
  });
});

const PAGE = (kind: string) => `<!doctype html><title>Newsletter</title><h1>Newsletter</h1>
<p>Get one email a month.</p><label>Email <input id="e" type="email"></label><button id="go">Subscribe</button><p id="msg"></p>
<script>
${kind === "noisyquiet" ? "setInterval(() => console.error('Analytics beacon failed: blocked'), 300);" : ""}
${kind === "noisy" ? "setInterval(() => console.error('Analytics beacon failed: blocked'), 300); console.error('TypeError: widget.init is not a function');" : ""}
document.getElementById('go').onclick = () => {
  ${kind === "crash" ? "console.error(\"Uncaught TypeError: Cannot read properties of undefined (reading 'subscribe')\");" : ""}
  ${kind === "throw" ? "undefined.subscribe();" : ""}
  ${kind === "noisy" ? "document.getElementById('msg').textContent = 'Thanks, you are subscribed';" : ""}
  ${kind === "errok" ? "console.error('TypeError: tracker is undefined'); document.getElementById('msg').textContent = 'Thanks, you are subscribed';" : ""}
  ${kind === "toast" ? "const t = document.createElement('div'); t.setAttribute('role','alert'); t.textContent = 'Something went wrong, please try again'; document.body.appendChild(t);" : ""}
};
</script>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(PAGE((req.url ?? "/").slice(1)));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};
const GOAL = "Subscribe to a newsletter and confirm the signup feedback.";
const go = async (kind: string, check: PlannedStep["check"] = { kind: "text_visible", text: "subscribed" }) => {
  const plan: PlannedStep[] = [{ title: "Subscribe with a test email", intent: "Type an email into the Email box and press Subscribe.", check }];
  const moves: ((i: DecideInput) => Action)[] = [
    (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Email"), value: "test@example.test" }),
    (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Subscribe") }),
    () => ({ type: "done" }) as Action,
    () => ({ type: "done" }) as Action,
  ];
  const brain: TesterBrain = { async plan() { return plan; }, async decide(i) { return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i); } };
  const d = mkdtempSync(join(tmpdir(), "cm-silent-"));
  dirs.push(d);
  return (await runTest({ goal: GOAL, url: `${origin}/${kind}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, localShop: true, on: () => {} })).result;
};

describe("a press that only logs an error", () => {
  it("a console TypeError and nothing shown is a measured FAIL with the error as evidence", async () => {
    const r = await go("crash");
    const s = r.steps[0]!;
    assert.equal(s.verdict, "failed", JSON.stringify(r.steps, null, 1));
    assert.match(s.reason ?? "", /failed silently/);
    assert.match(s.evidence?.found ?? "", /TypeError/);
    assert.equal(s.judged, undefined);
    assert.notEqual(r.verdict, "pass");
  });
  it("an uncaught error is the same", async () => {
    const r = await go("throw");
    assert.equal(r.steps[0]!.verdict, "failed", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.evidence?.found ?? "", /uncaught error/);
  });
  it("an error toast after the press is the site's refusal", async () => {
    const r = await go("toast");
    assert.equal(r.steps[0]!.verdict, "failed", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.reason ?? "", /Something went wrong/);
  });
  it("trap: a noisy page whose errors are unrelated and whose success shows still passes", async () => {
    const r = await go("noisy");
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
  it("trap: a noisy page whose press does nothing is not a silent failure from the noise", async () => {
    const r = await go("noisyquiet");
    assert.doesNotMatch(r.steps[0]!.reason ?? "", /failed silently|browser logged/, JSON.stringify(r.steps, null, 1));
    assert.notEqual(r.verdict, "pass");
  });
  it("trap: a press that logs an error of its own but shows the success still passes", async () => {
    const r = await go("errok");
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
});
