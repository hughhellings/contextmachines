// Results to a team channel (Slack, Discord or any JSON webhook): the address checked and kept secret,
// the message's shape per kind, failures-only, and that a send that fails changes no result. The webhook
// is always a local HTTP server here, never Slack or Discord.
//   node --test cli/webhook.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { checkWebhook, hookHost, kindOfHook, notifyLines, notifyPayload, sendNotify, shouldNotify, testMessage, type NotifyReport } from "./webhook.ts";
import { notifyTests, newRunDir, runSuite, runTestCommand, TEST_EXIT, TEST_OPTIONS, writeRun } from "./test-command.ts";
import { colors } from "./term.ts";
import { blockedResult, createApp, type AppHost, type AppItem } from "./app/wire.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";
import { POSIX_MODES } from "./bench/modes.ts";

// Made-up fixture values, joined at run time so a secret scanner can't mistake them for real keys.
const URL_TOKEN = ["abcdef0123456789", "abcdef0123456789"].join("");

const dirs: string[] = [];
const servers: Server[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  for (const s of servers) s.close();
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-webhook-"));
  dirs.push(d);
  return d;
};

/** A local webhook: what it got, and how it answers (a status, or never). */
async function hook(answer: number | "never" = 200) {
  const got: { path: string; body: Record<string, unknown>; type: string }[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      got.push({ path: req.url ?? "", body: JSON.parse(text || "{}"), type: String(req.headers["content-type"]) });
      if (answer === "never") return;
      res.statusCode = answer;
      res.end("ok");
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { got, url: `http://127.0.0.1:${port}/services/T000/B000/s3cretPart`, port };
}

const report: NotifyReport = {
  project: "Shop",
  what: "Group Checkout",
  tests: [
    { name: "Add to basket", verdict: "pass", folder: "contextmachines/runs/add/2026-11-20T09-00" },
    { name: "Pay", verdict: "fail", reason: "Expected \"Thank you\" on the page; it showed \"Card declined\"", folder: "contextmachines/runs/pay/2026-11-20T09-01" },
    { name: "Coupon <!channel> @everyone", verdict: "not_sure", reason: `It got stuck at https://shop.example/redeem?token=${URL_TOKEN}` },
    { name: "Sign in", verdict: "blocked", reason: "CODE_NEEDS_PERSON: the site sent a code" },
    { name: "Search", verdict: "flaky", reason: "It failed, then passed on try 2" },
  ],
};

describe("the address", () => {
  it("takes https, and http only to this computer; never a user name and password in it", () => {
    assert.deepEqual(checkWebhook(" https://hooks.slack.com/services/T0/B0/x "), { url: "https://hooks.slack.com/services/T0/B0/x", kind: "slack" });
    assert.equal((checkWebhook("https://discord.com/api/webhooks/1/abc") as { kind: string }).kind, "discord");
    assert.equal((checkWebhook("https://example.com/hook") as { kind: string }).kind, "json");
    assert.equal((checkWebhook("http://127.0.0.1:9000/x") as { kind: string }).kind, "json");
    assert.match((checkWebhook("http://hooks.slack.com/services/x") as { error: string }).error, /https/);
    assert.match((checkWebhook("ftp://example.com/x") as { error: string }).error, /https/);
    assert.match((checkWebhook("https://me:pw@example.com/x") as { error: string }).error, /user name and password/);
    assert.ok("error" in checkWebhook("not a url"));
    assert.ok("error" in checkWebhook(""));
    // Discord's host without its webhook path is a JSON hook, not Discord's.
    assert.equal(kindOfHook("https://discord.com/other"), "json");
  });
  it("only its host is ever shown", () => {
    assert.equal(hookHost("https://hooks.slack.com/services/T0/B0/s3cret"), "hooks.slack.com");
  });
});

describe("when to send", () => {
  it("failures only: a run that all passed sends nothing; every run: it does; a run of nothing never", () => {
    const allPass: NotifyReport = { ...report, tests: [{ name: "A", verdict: "pass" }] };
    assert.equal(shouldNotify(allPass, "failures"), false);
    assert.equal(shouldNotify(allPass, "every"), true);
    assert.equal(shouldNotify(report, "failures"), true);
    // FLAKY, not run and couldn't run are not passes.
    for (const v of ["flaky", "not_run", "couldnt_run", "stopped"] as const) assert.equal(shouldNotify({ ...report, tests: [{ name: "A", verdict: v }] }, "failures"), true, v);
    assert.equal(shouldNotify({ ...report, tests: [] }, "every"), false);
  });
});

describe("the message", () => {
  it("says the project, the counts, and each test that didn't pass with its reason and run folder", () => {
    const m = notifyLines(report);
    assert.equal(m.title, "Shop · Group Checkout: 4 of 5 didn't pass");
    assert.equal(m.counts, "1 passed · 1 failed · 1 not sure · 1 blocked · 1 flaky");
    assert.equal(m.tests.length, 4, "a pass isn't listed");
    assert.equal(m.tests[0], "FAIL Pay: Expected \"Thank you\" on the page; it showed \"Card declined\" (contextmachines/runs/pay/2026-11-20T09-01)");
    assert.ok(!m.tests.join("\n").includes("abcdef0123456789abcdef"), "a token in a reason is masked again");
  });
  it("Slack: text, escaped so a name can't @channel; no link previews", () => {
    const p = notifyPayload("slack", report);
    assert.equal(typeof p.text, "string");
    assert.ok(String(p.text).includes("&lt;!channel&gt;"));
    assert.ok(!String(p.text).includes("<!channel>"));
    assert.equal(p.unfurl_links, false);
  });
  it("Discord: content of 2,000 characters at most, and no pings", () => {
    const many: NotifyReport = { ...report, tests: Array.from({ length: 40 }, (_, i) => ({ name: `Test ${i} ${"x".repeat(90)}`, verdict: "fail" as const, reason: "y".repeat(200) })) };
    const p = notifyPayload("discord", many);
    assert.ok(String(p.content).length <= 2000);
    assert.deepEqual(p.allowed_mentions, { parse: [] });
    assert.match(String(p.content), /\n- and \d+ more$/);
    assert.match(String(notifyPayload("discord", report).content), /^\*\*Shop · Group Checkout: 4 of 5 didn't pass\*\*\n1 passed/);
  });
  it("JSON: the counts and the failed tests as fields, and the text", () => {
    const p = notifyPayload("json", report) as { source: string; project: string; counts: Record<string, number>; failed: { name: string; verdict: string; folder?: string }[]; text: string };
    assert.equal(p.source, "contextmachines");
    assert.equal(p.project, "Shop");
    assert.equal(p.counts.failed, 1);
    assert.equal(p.counts.flaky, 1);
    assert.deepEqual(p.failed.map((f) => f.verdict), ["fail", "not_sure", "blocked", "flaky"]);
    assert.equal(p.failed[0]!.folder, "contextmachines/runs/pay/2026-11-20T09-01");
  });
  it("the test message runs nothing and says so", () => {
    const m = notifyLines(testMessage("Shop"));
    assert.match(m.title, /^Shop · a test message .*no tests were run/);
  });
});

describe("sending", () => {
  it("POSTs JSON to the webhook, in the shape of its kind", async () => {
    const h = await hook();
    for (const kind of ["slack", "discord", "json"] as const) {
      const r = await sendNotify(h.url, report, { kind });
      assert.deepEqual(r, { ok: true, host: `127.0.0.1:${h.port}` });
    }
    assert.equal(h.got.length, 3);
    assert.ok(h.got.every((g) => g.path === "/services/T000/B000/s3cretPart" && g.type === "application/json"));
    assert.equal(typeof h.got[0]!.body.text, "string");
    assert.equal(typeof h.got[1]!.body.content, "string");
    assert.equal(h.got[2]!.body.source, "contextmachines");
  });
  it("a refusal, a timeout or no server: said by host only, never the address, and it never throws", async () => {
    const bad = await hook(500);
    const r1 = await sendNotify(bad.url, report);
    assert.equal(r1.ok, false);
    assert.match((r1 as { words: string }).words, /answered 500/);
    const slow = await hook("never");
    const r2 = await sendNotify(slow.url, report, { timeoutMs: 200 });
    assert.match((r2 as { words: string }).words, /didn't answer within/);
    const gone = await hook();
    await new Promise<void>((r) => servers.pop()!.close(() => r()));
    const r3 = await sendNotify(gone.url, report);
    assert.match((r3 as { words: string }).words, /couldn't be reached/);
    for (const r of [r1, r2, r3]) assert.ok(!(r as { words: string }).words.includes("s3cretPart"));
  });
});

describe("a saved-test suite's results (the CLI's --notify)", () => {
  it("each entry: verdict, reason, run folder; a flaky pass is FLAKY, a test not run is not run", () => {
    const res = (verdict: TestResult["verdict"], reason?: string): TestResult => ({ goal: "g", url: "https://shop.example/", verdict, steps: reason ? [{ n: 1, title: "t", intent: "t", check: { kind: "none" }, verdict: verdict === "fail" ? "failed" : "blocked", reason, actions: [], ms: 0, at: 0 } as unknown as TestResult["steps"][number]] : [], passed: 0, ms: 0, startedAt: "", actions: 0, friction: [] });
    const out = notifyTests([
      { name: "a", host: "h", ms: 0, result: res("pass"), report: "/p/contextmachines/runs/a/1/report.html" },
      { name: "b", host: "h", ms: 0, result: res("fail", "Expected Total"), report: "/p/contextmachines/runs/b/1/report.html" },
      { name: "c", host: "h", ms: 0, result: res("pass"), flaky: 1 },
      { name: "d", host: "h", ms: 0, notRun: "the site's bot check stopped an earlier test" },
      { name: "e", host: "h", ms: 0, couldNot: "the browser is missing" },
    ]);
    assert.deepEqual(out.map((t) => t.verdict), ["pass", "fail", "flaky", "not_run", "couldnt_run"]);
    assert.equal(out[1]!.reason, "Expected Total");
    assert.match(out[1]!.folder ?? "", /contextmachines\/runs\/b\/1$/);
    assert.equal(out[4]!.reason, "the browser is missing");
  });
});

describe("contextmachines test --notify", () => {
  it("is in the flag help, with --notify-all", () => {
    assert.ok(TEST_OPTIONS.some(([f, says]) => f.startsWith("--notify ") && /only when a test didn't pass/.test(says) && /CM_NOTIFY_WEBHOOK/.test(says)));
    assert.ok(TEST_OPTIONS.some(([f]) => f === "--notify-all"));
  });
  it("goes with a saved-test run only; a bad address is refused without saying it back", async () => {
    const outDir = join(tmp(), "contextmachines");
    const said: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((t: string) => (said.push(String(t)), true)) as typeof process.stderr.write;
    try {
      assert.equal(await runTestCommand(["open the cart", "--notify", "https://hooks.slack.com/services/T/B/s3cretPart", "--out", outDir], { help: () => "" }), TEST_EXIT.usage);
      assert.equal(await runTestCommand(["--notify", "http://hooks.slack.com/services/T/B/s3cretPart", "--out", outDir], { help: () => "" }), TEST_EXIT.usage);
      assert.equal(await runTestCommand(["--notify-all", "--out", outDir], { help: () => "" }), TEST_EXIT.usage);
    } finally {
      process.stderr.write = write;
    }
    const all = said.join("");
    assert.match(all, /--notify posts a saved-test run's results: run it with no goal/);
    assert.match(all, /--notify: A webhook address must start with https/);
    assert.match(all, /--notify-all goes with --notify/);
    assert.ok(!all.includes("s3cretPart"), "the address is never said back");
  });
  it("posts the suite's results at the end; a send that fails is said once and leaves the exit as it was", async () => {
    const outDir = join(tmp(), "contextmachines");
    const testsDir = join(outDir, "tests");
    mkdirSync(join(testsDir, "shop.example"), { recursive: true });
    // A saved test that can't be read: it "couldn't run" with no browser opened.
    writeFileSync(join(testsDir, "shop.example", "broken.json"), "{ not json");
    const lines: string[] = [];
    const out = { write: (t: string) => (lines.push(String(t)), true), columns: 100 } as unknown as NodeJS.WriteStream;
    const base = { retries: 0, outDir, testsDir, vars: {}, mask: (t: string) => t, ai: undefined, out, c: colors(false), json: false, signedOut: false, minutes: 1, maxActions: 5, allowHosts: [], headed: false, usage: () => TEST_EXIT.usage, couldNot: () => TEST_EXIT.couldNot };
    const good = await hook();
    const ok = await runSuite({ ...base, notify: { url: good.url, when: "failures" } });
    assert.equal(good.got.length, 1);
    const sent = good.got[0]!.body as { what: string; failed: { name: string; verdict: string }[] };
    assert.equal(sent.what, "Saved tests");
    assert.deepEqual(sent.failed.map((f) => `${f.name}:${f.verdict}`), ["broken:couldnt_run"]);
    assert.match(lines.join(""), /Sent\s+results to 127\.0\.0\.1/);
    const bad = await hook(500);
    lines.length = 0;
    const failed = await runSuite({ ...base, notify: { url: bad.url, when: "failures" } });
    assert.equal(failed, ok, "a send that failed changes no exit code");
    assert.equal(lines.join("").match(/weren't sent/g)?.length, 1, "said once");
    assert.ok(!lines.join("").includes("s3cretPart"));
  });
});

/** The app with a host that runs nothing: a job's items are kept, its runs written by the test. */
async function appRig(fetcher?: typeof fetch) {
  const dir = tmp();
  const outDir = join(dir, "contextmachines");
  const ran: AppItem[][] = [];
  const events: Record<string, unknown>[] = [];
  const host = {
    outDir, projectDir: dir, ai: undefined, vars: {}, mask: (s: string) => s, allowHosts: [], headed: false,
    emit: (e: Record<string, unknown>) => void events.push(e), busy: () => false, stop: async () => false, run: (items: AppItem[]) => void ran.push(items), begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
    viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1",
    accountsView: () => ({ ok: true, accounts: [] }),
  } as unknown as AppHost;
  const app = createApp(host, fetcher ? { fetch: fetcher } : {});
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.data.dispatch(method, path, body);
    return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
  };
  const made = await call("POST", "/api/projects", { name: "Shop", url: "https://shop.example.test/" });
  const pid = (made.body.project as { id: string }).id;
  const step = { id: "s1", title: "See it", intent: "Look", check: { kind: "text_visible", text: "Shop" }, kind: "assert", checkMode: "measured", enabled: true };
  for (const name of ["Basket", "Pay"]) assert.equal((await call("POST", `/api/projects/${pid}/tests`, { name, goal: `check the ${name.toLowerCase()}`, steps: [step], origin: "describe" })).status, 201);
  /** Writes each item's run (Pay fails), as ui-server's job would, then ends the job. */
  const finish = async (verdicts: Record<string, TestResult["verdict"]>) => {
    for (const it of ran.at(-1)!) {
      const { runsDir, runDir } = newRunDir(outDir, it.goal);
      const v = verdicts[it.goal] ?? "pass";
      const base = blockedResult({ goal: it.goal, url: it.url, blocked: { reason: "Expected \"Paid\" on the page; it wasn't there", code: "ACCOUNT_NOT_CHOSEN" } });
      const result: TestResult = v === "pass" ? { ...base, verdict: "pass", steps: [], code: undefined } : { ...base, verdict: v };
      writeRun(runsDir, runDir, result, { tokens: "no AI", totals: undefined });
      app.afterRun("r1", it, runDir, result, undefined, 0);
    }
    await app.jobEnded({ notRun: [], couldNot: [] });
  };
  return { app, call, pid, ran, events, outDir, dir, finish };
}

describe("the app: a project's webhook", () => {
  it("is saved apart, shown only by its host, and never written into projects.json or a run", async () => {
    const h = await hook();
    const r = await appRig();
    const saved = await r.call("POST", `/api/projects/${r.pid}/notify`, { url: h.url });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual((saved.body.project as { notify: unknown }).notify, { host: `127.0.0.1:${h.port}`, kind: "json", when: "failures" });
    const got = await r.call("GET", `/api/projects/${r.pid}`);
    assert.ok(!JSON.stringify(got.body).includes("s3cretPart"), "the page never gets the address");
    assert.ok(!readFileSync(join(r.outDir, "app", "projects.json"), "utf8").includes("s3cretPart"));
    const kept = join(r.outDir, "app", "webhooks.json");
    assert.ok(readFileSync(kept, "utf8").includes("s3cretPart"));
    if (POSIX_MODES) assert.equal(statSync(kept).mode & 0o077, 0, "owner-only"); // else NO_POSIX_MODES: Windows has no file modes
    assert.equal((await r.call("POST", `/api/projects/${r.pid}/notify`, { url: "http://example.com/x" })).status, 400);
    assert.equal((await r.call("POST", `/api/projects/${r.pid}/notify`, { when: "sometimes" })).status, 400);
    assert.equal(((await r.call("POST", `/api/projects/${r.pid}/notify`, { when: "every" })).body.project as { notify: { when: string } }).notify.when, "every");
    // The test message.
    const sent = await r.call("POST", `/api/projects/${r.pid}/notify/test`);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(h.got.length, 1);
    assert.match(String(h.got[0]!.body.text), /no tests were run/);
    // Removed.
    const off = await r.call("POST", `/api/projects/${r.pid}/notify`, { url: null });
    assert.equal((off.body.project as { notify?: unknown }).notify, undefined);
    assert.equal((await r.call("POST", `/api/projects/${r.pid}/notify/test`)).status, 400);
  });
  it("a test message that can't be sent is a 502 with why, by host only", async () => {
    const h = await hook(404);
    const r = await appRig();
    await r.call("POST", `/api/projects/${r.pid}/notify`, { url: h.url });
    const sent = await r.call("POST", `/api/projects/${r.pid}/notify/test`);
    assert.equal(sent.status, 502);
    assert.match(String(sent.body.error), /answered 404/);
    assert.ok(!String(sent.body.error).includes("s3cretPart"));
  });
  it("Run all ends: failures only sends when a test didn't pass, with its name, reason and folder", async () => {
    const h = await hook();
    const r = await appRig();
    await r.call("POST", `/api/projects/${r.pid}/notify`, { url: h.url });
    assert.equal((await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" })).status, 202);
    await r.finish({});
    assert.equal(h.got.length, 0, "every test passed: nothing sent");
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    await r.finish({ "check the pay": "fail" });
    assert.equal(h.got.length, 1);
    const body = h.got[0]!.body as { project: string; what: string; counts: Record<string, number>; failed: { name: string; reason: string; folder: string }[] };
    assert.equal(body.project, "Shop");
    assert.equal(body.what, "Run all");
    assert.equal(body.counts.passed, 1);
    assert.equal(body.counts.failed, 1);
    assert.equal(body.failed[0]!.name, "Pay");
    assert.match(body.failed[0]!.reason, /Expected "Paid"/);
    assert.match(body.failed[0]!.folder, /^contextmachines\/runs\//);
    // Nothing of the webhook in the run folders.
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.isFile() ? [join(d, e.name)] : []));
    for (const f of walk(join(r.outDir, "runs"))) assert.ok(!readFileSync(f, "latin1").includes("s3cretPart"), f);
  });
  it("a test tried again is counted once: its last try replaces its first in the message", async () => {
    const h = await hook();
    const r = await appRig();
    await r.call("POST", `/api/projects/${r.pid}/notify`, { url: h.url, when: "every" });
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    const items = r.ran.at(-1)!;
    const pay = items.find((it) => it.goal === "check the pay")!;
    const { runsDir, runDir } = newRunDir(r.outDir, pay.goal);
    const failed = { ...blockedResult({ goal: pay.goal, url: pay.url, blocked: { reason: "x", code: "ACCOUNT_NOT_CHOSEN" } }), verdict: "fail" as const };
    writeRun(runsDir, runDir, failed, { tokens: "no AI", totals: undefined });
    r.app.afterRun("r1", pay, runDir, failed, undefined, 0);
    await r.finish({});
    const body = h.got.at(-1)!.body as { counts: Record<string, number> };
    assert.equal(Object.values(body.counts).reduce((a, b) => a + b, 0), 2, JSON.stringify(body.counts));
  });

  it("every run: a pass is sent too; a single test run from the app is never sent", async () => {
    const h = await hook();
    const r = await appRig();
    await r.call("POST", `/api/projects/${r.pid}/notify`, { url: h.url, when: "every" });
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    await r.finish({});
    assert.equal(h.got.length, 1);
    assert.match(String(h.got[0]!.body.text), /all 2 passed/);
    const tests = (await r.call("GET", `/api/projects/${r.pid}/tests`)).body.tests as { id: string }[];
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: tests[0]!.id, source: "manual" });
    await r.finish({ "check the basket": "fail" });
    assert.equal(h.got.length, 1, "one test, run by hand: not sent");
  });
  it("a group's run is sent, named for the group", async () => {
    const h = await hook();
    const r = await appRig();
    await r.call("POST", `/api/projects/${r.pid}/notify`, { url: h.url });
    const tests = (await r.call("GET", `/api/projects/${r.pid}/tests`)).body.tests as { id: string }[];
    const g = await r.call("POST", `/api/projects/${r.pid}/groups`, { name: "Checkout", testIds: tests.map((t) => t.id) });
    await r.call("POST", "/api/runs", { projectId: r.pid, groupId: (g.body.group as { id: string }).id, source: "group" });
    await r.finish({ "check the basket": "blocked" });
    assert.equal(h.got.length, 1);
    assert.equal(h.got[0]!.body.what, "Group Checkout");
  });
  it("a send that fails is said once on the page and changes no run's verdict", async () => {
    const h = await hook(500);
    const r = await appRig();
    await r.call("POST", `/api/projects/${r.pid}/notify`, { url: h.url });
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    await r.finish({ "check the pay": "fail" });
    const said = r.events.filter((e) => e.type === "notify");
    assert.equal(said.length, 1);
    assert.match(String(said[0]!.words), /answered 500/);
    assert.ok(!JSON.stringify(said).includes("s3cretPart"));
    const runs = (await r.call("GET", `/api/projects/${r.pid}/runs`)).body.runs as { name: string; verdict: string }[];
    assert.deepEqual(runs.map((x) => `${x.name}:${x.verdict}`).sort(), ["Basket:pass", "Pay:fail"]);
  });
});
