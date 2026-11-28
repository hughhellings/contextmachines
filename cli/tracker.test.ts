// Send an issue to Linear, GitHub or Jira with no key: the settings checked, the new-issue links built
// (encoded, under the length cap, only for trackers set up), the Markdown, and that no secret, typed
// value or app file address gets in. No network: links are only built and parsed here.
//   node --test cli/tracker.test.ts
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { Issue, Project, RunRecord, TestDef, TrackerDraft } from "./app/contracts.ts";
import { createDataApi } from "./app/data/api.ts";
import { cleanup, result, step, tmp, writeRunDir } from "./app/data/fixtures.ts";
import { checkJiraSite, checkRepo, checkTeam, checkTrackers, draftMarkdown, LINK_MAX, rerunCommand, trackerDraft, verdictWords } from "./app/data/tracker.ts";

// Made-up fixture values, joined at run time so a secret scanner can't mistake them for real keys.
const URL_TOKEN = ["abcdef0123456789", "abcdef0123456789"].join("");

after(cleanup);

const project = (trackers?: Project["trackers"]): Pick<Project, "name" | "url" | "trackers"> => ({ name: "Shop", url: "https://shop.example/", ...(trackers ? { trackers } : {}) });

function run(over: Partial<RunRecord["summary"]> = {}, steps = [step(1, { title: "Open the cart" }), step(2, { title: "Pay with card", verdict: "failed", reason: "Expected \"Thank you\"; found \"Card declined\"", evidence: { expected: "text \"Thank you\"", found: "\"Card declined\"" }, actions: [{ label: "Typing 'hunter2-typed' into Card", at: 3 }] as never })]): RunRecord {
  const res = result({ goal: "Buy the mug", url: "https://shop.example/", verdict: "fail", steps });
  return {
    summary: { id: "run_1", projectId: "prj_1", testId: "tst_1", name: "Buy the mug", url: "https://shop.example/", status: "completed", verdict: "fail", source: "manual", startedAt: "2026-11-20T09:00:00.000Z", ms: 9000, steps: steps.length, passed: 1, replay: false, dir: "contextmachines/runs/buy-the-mug/2026-11-20T09-00", ...over },
    result: res,
  };
}

const params = (url: string) => new URL(url).searchParams;

describe("tracker settings", () => {
  it("takes owner/repo or a github.com address, and refuses anything else", () => {
    assert.deepEqual(checkRepo("acme/shop"), { repo: "acme/shop" });
    assert.deepEqual(checkRepo("https://github.com/acme/shop.git"), { repo: "acme/shop" });
    assert.deepEqual(checkRepo("github.com/acme/shop/issues/4"), { repo: "acme/shop" });
    for (const bad of ["acme", "acme/shop/x", "-acme/shop", "acme/..", "ac me/shop", "acme/sh?p", ""]) assert.ok("error" in checkRepo(bad), bad);
  });

  it("takes an https Jira site only, with nothing after ? or # and no user in it", () => {
    assert.deepEqual(checkJiraSite("your-team.atlassian.net"), { site: "https://your-team.atlassian.net" });
    assert.deepEqual(checkJiraSite("https://your-team.atlassian.net/jira/software/projects/ENG/boards/1"), { site: "https://your-team.atlassian.net" });
    assert.deepEqual(checkJiraSite("https://jira.acme.dev/tracker/"), { site: "https://jira.acme.dev/tracker" });
    for (const bad of ["http://your-team.atlassian.net", "https://me:pw@x.atlassian.net", "https://x.atlassian.net/?token=abc", "javascript:alert(1)", "https://"]) assert.ok("error" in checkJiraSite(bad), bad);
  });

  it("a Linear team key is optional and short; checkTrackers clears on null or nothing set", () => {
    assert.deepEqual(checkTeam(""), {});
    assert.deepEqual(checkTeam("eng"), { team: "ENG" });
    assert.ok("error" in checkTeam("my team"));
    assert.equal(checkTrackers(null), undefined);
    assert.equal(checkTrackers({}), undefined);
    assert.equal(checkTrackers({ github: "", jira: "" }), undefined);
    assert.deepEqual(checkTrackers({ linear: {}, github: { repo: "acme/shop" }, jira: { site: "https://x.atlassian.net" } }), { linear: {}, github: { repo: "acme/shop" }, jira: { site: "https://x.atlassian.net" } });
    assert.throws(() => checkTrackers({ github: "nope" }), /owner\/repo/);
    assert.throws(() => checkTrackers({ jira: "http://x.atlassian.net" }), /https/);
    assert.throws(() => checkTrackers("acme/shop"), /trackers/);
  });
});

describe("tracker links and Markdown", () => {
  it("links only for the trackers set up; Copy as Markdown is always there", () => {
    const none = trackerDraft({ project: project(), run: run() });
    assert.deepEqual(none.links, {});
    assert.equal(none.jira, undefined);
    assert.match(none.markdown, /^# FAIL: Buy the mug\n/);
    const all = trackerDraft({ project: project({ linear: { team: "ENG" }, github: { repo: "acme/shop" }, jira: { site: "https://x.atlassian.net" } }), run: run() });
    assert.ok(all.links.linear!.startsWith("https://linear.app/team/ENG/new?title="));
    assert.ok(all.links.github!.startsWith("https://github.com/acme/shop/issues/new?title="));
    assert.equal(all.jira, "https://x.atlassian.net");
    const lin = trackerDraft({ project: project({ linear: {} }), run: run() });
    assert.ok(lin.links.linear!.startsWith("https://linear.app/new?title="));
    assert.equal(lin.links.github, undefined);
  });

  it("encodes the title and description so they come back exactly", () => {
    const r = run({ name: "Pay & ship #2 ?x=1 100%" });
    const d = trackerDraft({ project: project({ linear: {}, github: { repo: "acme/shop" } }), run: r });
    const gh = params(d.links.github!);
    assert.equal(gh.get("title"), "FAIL: Pay & ship #2 ?x=1 100%");
    assert.equal(gh.get("body"), draftMarkdown({ project: project(), run: r }));
    assert.deepEqual([...gh.keys()], ["title", "body"]);
    const li = params(d.links.linear!);
    assert.equal(li.get("title"), d.title);
    assert.match(li.get("description")!, /\*\*Steps:\*\*\n1\. passed: Open the cart\n2\. FAILED: Pay with card/);
    assert.ok(!d.links.github!.includes(" ") && !d.links.github!.includes("\n"));
  });

  it("says what was tested, the verdict and why, the steps, the run folder and how to run it again", () => {
    const md = draftMarkdown({ project: project(), run: run(), test: { file: "contextmachines/tests/shop.example/buy-the-mug.json", goal: "Buy the mug", name: "Buy the mug" } });
    assert.match(md, /\*\*Verdict:\*\* FAIL\. Step 2, Pay with card: `Expected "Thank you"; found "Card declined"`/);
    assert.match(md, /\*\*What was tested:\*\* "Buy the mug", run 2026-11-20 09:00 UTC, on https:\/\/shop\.example\/?$/m);
    assert.match(md, /2\. FAILED: Pay with card `Expected .*` \(expected `text "Thank you"`, found `"Card declined"`\)/);
    assert.match(md, /\*\*Run folder:\*\* `contextmachines\/runs\/buy-the-mug\/2026-11-20T09-00`/);
    assert.match(md, /```sh\nnpx contextmachines test buy-the-mug\n```/);
    // A test with no saved file: the goal on the site, quoted for the shell.
    assert.equal(rerunCommand({ goal: 'say "hi" $HOME `x`', url: "https://shop.example/a?b=1" }), 'npx contextmachines test "say \\"hi\\" \\$HOME \\`x\\`" --url https://shop.example');
  });

  it("never calls a flaky, cancelled or skipped run a pass; a skipped step is said as not run", () => {
    assert.match(verdictWords(run({ verdict: "flaky" })), /^FLAKY .*not a pass/);
    assert.match(verdictWords(run({ status: "cancelled", verdict: undefined })), /^CANCELLED .*not a pass/);
    assert.match(verdictWords(run({ status: "skipped_busy", verdict: undefined })), /^SKIPPED .*not a pass/);
    const md = draftMarkdown({ project: project(), run: run({ verdict: "pass" }, [step(1), step(2, { verdict: "skipped" })]) });
    assert.match(md, /2\. skipped \(not run\): Step 2/);
  });

  it("keeps every link under the cap: the steps cut with …and n more, then the text cut and said so", () => {
    const many = Array.from({ length: 30 }, (_, i) => step(i + 1, { title: `Step number ${i + 1} ${"with quite a lot of words in its title ".repeat(4)}`, verdict: i === 29 ? "failed" : "passed", reason: i === 29 ? "nope ".repeat(40) : undefined }));
    const d = trackerDraft({ project: project({ linear: {}, github: { repo: "acme/shop" } }), run: run({}, many) });
    for (const url of [d.links.linear!, d.links.github!]) {
      assert.ok(url.length <= LINK_MAX, `${url.length} characters`);
      assert.match(params(url).get(url.includes("github") ? "body" : "description")!, /…and \d+ more/);
    }
    assert.ok(!/…and \d+ more/.test(d.markdown), "Copy as Markdown has every step");
    // A reason so long that even no steps don't fit: the text is cut, and it says so.
    const huge = run({ name: "€".repeat(300) }, [step(1, { title: "€".repeat(300), verdict: "failed", reason: "€".repeat(400) })]);
    huge.result.goal = "€".repeat(400);
    const h = trackerDraft({ project: project({ github: { repo: "acme/shop" } }), run: huge });
    assert.ok(h.links.github!.length <= LINK_MAX);
    assert.match(params(h.links.github!).get("body")!, /cut to fit the link: use Copy as Markdown/);
  });

  it("puts no secret, typed value or app file address in, and keeps the site's words in code", () => {
    const secret = "s3cret-Value-42";
    const steps = [
      step(1, { title: "Sign in", actions: [{ label: `Typing '${secret}' into Password`, at: 1 }] as never }),
      step(2, { title: "Check", verdict: "failed", reason: `Saw ${secret} and https://shop.example/cb?token=${URL_TOKEN} and http://127.0.0.1:5000/files/0123456789abcdef0123/run_1/shot.png <img src=x onerror=alert(1)> @everyone [click](https://evil.example)` }),
    ];
    const d = trackerDraft({ project: project({ github: { repo: "acme/shop" } }), run: run({}, steps), secrets: { password: secret } });
    for (const text of [d.markdown, params(d.links.github!).get("body")!, d.title]) {
      assert.ok(!text.includes(secret), "the secret is taken out");
      assert.ok(!text.includes("hunter2-typed") && !text.includes("Typing"), "typed values (actions) never go in");
      assert.ok(!text.includes(URL_TOKEN), "a token in an address is taken out");
      assert.ok(!text.includes("0123456789abcdef0123"), "the app's file token is taken out");
    }
    assert.match(d.markdown, /\{password\}/);
    assert.match(d.markdown, /\*\*Verdict:\*\* FAIL\. Step 2, Check: `Saw .*<img src=x onerror=alert\(1\)> @everyone \[click\]\(https:\/\/evil\.example\/?\)`\n/, "the site's words sit in inline code");
  });

  it("an issue: its kind, severity and counts, the measured words fenced, and its run's steps", () => {
    const issue: Issue = {
      id: "iss_1", projectId: "prj_1", key: "k", kind: "http_error", title: "500 on POST /api/cart", severity: 4, status: "open", firstSeen: "2026-11-18T09:00:00.000Z", lastSeen: "2026-11-20T09:00:00.000Z", count: 3,
      occurrences: [{ runId: "run_1", testId: "tst_1", testName: "Buy the mug", step: 2, videoAt: 4, at: "2026-11-20T09:00:00.000Z", evidence: { source: "measured", kind: "http_error", text: "Internal ~~~ Server Error", url: "https://shop.example/api/cart", method: "POST", status: 500 } }],
    };
    const d = trackerDraft({ project: project({ github: { repo: "acme/shop" } }), issue, run: run() });
    assert.equal(d.title, "500 on POST /api/cart");
    assert.match(d.markdown, /\*\*Issue:\*\* HTTP error, severity 4 of 5 \(from a fixed rule, not an AI\)\. Seen 3 times/);
    assert.match(d.markdown, /~~~text\nBuy the mug, step 2:\n  POST 500\n  at https:\/\/shop\.example\/api\/cart\n  Internal ''' Server Error\n~~~/);
    assert.match(d.markdown, /\*\*Steps:\*\*/);
  });
});

describe("tracker through the data API", () => {
  it("saves checked trackers on the project, refuses bad ones, and drafts a run and an issue", async () => {
    const projectDir = tmp();
    const api = createDataApi({ dataDir: join(tmp(), "app"), defaultDir: projectDir, secrets: () => ({ card: "4242-9999-secret" }) });
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await api.dispatch(method, path, body);
      return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
    };
    const p = (await call("POST", "/api/projects", { url: "http://127.0.0.1:4000" })).body.project as Project;
    assert.equal((await call("POST", `/api/projects/${p.id}`, { trackers: { github: { repo: "not a repo" } } })).status, 400);
    assert.equal((await call("POST", `/api/projects/${p.id}`, { trackers: { jira: { site: "http://x.atlassian.net" } } })).status, 400);
    const saved = await call("POST", `/api/projects/${p.id}`, { trackers: { github: { repo: "https://github.com/acme/shop" }, linear: { team: "eng" } } });
    assert.equal(saved.status, 200, String(saved.body.error));
    assert.deepEqual((saved.body.project as Project).trackers, { linear: { team: "ENG" }, github: { repo: "acme/shop" } });
    assert.deepEqual(((await call("GET", `/api/projects/${p.id}`)).body.project as Project).trackers, { linear: { team: "ENG" }, github: { repo: "acme/shop" } });

    const t = (await call("POST", `/api/projects/${p.id}/tests`, { goal: "Log in and see the dashboard", steps: [{ id: "s1", title: "Billing shows", intent: "Look at the page", check: { kind: "text_visible", text: "Billing" }, kind: "assert", checkMode: "measured", enabled: true }] })).body.test as TestDef;
    const log = [{ kind: "http_error", level: "error", text: "Internal Server Error 4242-9999-secret", step: 2, at: 4, url: "http://127.0.0.1:4000/api/cart/1", method: "POST", status: 500 }];
    writeRunDir(projectDir, "log-in", "20261120-090000", result({ verdict: "fail", startedAt: "2026-11-20T09:00:00.000Z", steps: [step(1), step(2, { verdict: "failed", reason: "no Dashboard for 4242-9999-secret" })] }), { meta: { testId: t.id, log: log as never } });
    const runs = (await call("GET", `/api/projects/${p.id}/runs`)).body.runs as { id: string }[];
    const d = (await call("GET", `/api/runs/${runs[0]!.id}/tracker`)).body as unknown as TrackerDraft & { ok: boolean };
    assert.equal(d.ok, true);
    assert.ok(d.links.github && d.links.linear && !d.jira);
    assert.ok(!JSON.stringify(d).includes("4242-9999-secret"), "the run's secrets never come back");
    assert.match(d.markdown, /npx contextmachines test /);

    const issues = (await call("GET", `/api/projects/${p.id}/issues`)).body.issues as Issue[];
    assert.ok(issues.length >= 1);
    const di = (await call("GET", `/api/issues/${issues[0]!.id}/tracker`)).body as unknown as TrackerDraft & { ok: boolean };
    assert.equal(di.ok, true);
    assert.ok(di.links.github!.startsWith("https://github.com/acme/shop/issues/new?title="));
    assert.ok(!JSON.stringify(di).includes("4242-9999-secret"));

    // Cleared: no links, Copy as Markdown still drafted.
    await call("POST", `/api/projects/${p.id}`, { trackers: null });
    const none = (await call("GET", `/api/runs/${runs[0]!.id}/tracker`)).body as unknown as TrackerDraft;
    assert.deepEqual(none.links, {});
    assert.ok(none.markdown.length > 0);
    assert.equal(((await call("GET", `/api/projects/${p.id}`)).body.project as Project).trackers, undefined);
    assert.equal((await call("GET", "/api/runs/run_nope/tracker")).status, 404);
  });
});
