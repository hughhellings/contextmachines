// The Action's comment, its escaping and its one-comment rule, checked against a stand-in GitHub
// API and a stand-in learner (no browser, no network):
//   node --test action/run.test.ts
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { redact as cliRedact } from "../cli/report.ts";
import { AI_MAX_TOKENS, cell, code, diffBlocks, fit, hasChanged, issueLine, learnedBlocks, learnerEnv, learnFailure, marker, redact, testsBlocks, testsFailure, testsVersionProblem, upsertComment, type Comparison, type Finding, type SuiteResult } from "./run.ts";

const none: Comparison = { screensAdded: [], screensGone: [], actionsAdded: [], actionsGone: [], actionsRenamed: [], actionsMoved: [], mainAction: null, journeysChanged: [], issuesNew: [], issuesFixed: [] };
const foot = { version: "0.1.0", seconds: 134, url: "https://pr-12.preview.example/", photos: "https://github.com/o/r/actions/runs/1#artifacts" };
const broken: Finding = { kind: "request_fails", screen: "/reports", target: "GET /api/stats", evidence: "500", count: 2 };

describe("site text in markdown", () => {
  it("never pings, links an issue or links a site", () => {
    for (const live of ["@everyone", "@octocat/team", "#1", "fixes#12", "GH-7", "https://evil.example", "www.evil.example", "me@mail.example"]) {
      const out = cell(`see ${live} now`);
      assert.match(out, new RegExp(`\`${live.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\``), `${live} should be code: ${out}`);
    }
    // An entity is no way round it.
    assert.equal(cell("&#64;everyone"), "`&#64;everyone`");
    assert.equal(cell("&#x40;everyone"), "&amp;\\#x40;everyone");
  });
  it("can't open HTML, formatting, links or a table", () => {
    assert.equal(cell("<details><summary>x"), "&lt;details&gt;&lt;summary&gt;x");
    assert.equal(cell("**bold** _it_ [a](b) ~~s~~ |c| !x"), "\\*\\*bold\\*\\* \\_it\\_ \\[a\\]\\(b\\) \\~\\~s\\~\\~ \\|c\\| \\!x");
    assert.equal(cell("# Heading"), "\\# Heading");
    assert.equal(cell("1. first"), "1\\. first");
  });
  it("stays on one line, without hidden characters, and short", () => {
    assert.equal(cell("Save\nnow\r\n- item"), "Save now \\- item");
    assert.equal(cell("pay\u202Eexe.png\u001b[31m"), "pay exe.png \\[31m");
    const long = cell("x".repeat(500), 300);
    assert.equal([...long].length, 300);
    assert.ok(long.endsWith("…"));
  });
  it("keeps backticks inside code", () => {
    assert.equal(code("/a`b"), "``/a`b``");
    assert.equal(code("`x`"), "`` `x` ``");
    assert.equal(code("/@admin"), "`/@admin`");
  });
  it("words an issue the way the CLI does, every part escaped", () => {
    assert.equal(issueLine(broken), "`GET /api/stats` failed on `/reports` (500, seen 2 times)");
    assert.equal(issueLine({ kind: "does_nothing", screen: "/", target: "Ping @everyone", evidence: "", count: 1 }), '"Ping `@everyone`" does nothing when pressed on `/`');
    assert.equal(issueLine({ kind: "crashes", screen: "/", target: "x is undefined", evidence: "https://cdn.example/app.js", after: "Save", count: 1 }), 'Script error: x is undefined on `/` (in `https://cdn.example/app.js`, after pressing "Save")');
  });
});

describe("the comment", () => {
  it("says there is no change, in green, when nothing differs", () => {
    const body = fit(diffBlocks(none, foot));
    assert.match(body, /^### 🟢 Context Machines: no change to the product\n/);
    assert.equal(hasChanged(none), false);
  });
  it("leads with a verdict and counts, shows new issues and folds the rest", () => {
    const c: Comparison = { ...none, screensAdded: ["/a", "/b"], actionsGone: [{ name: "Delete", request: "DELETE /api/x" }], issuesNew: [broken], issuesFixed: [{ ...broken, screen: "/old" }] };
    const body = fit(diffBlocks(c, foot));
    assert.equal(body.split("\n")[0], "### 🔴 Context Machines: 1 new issue · 2 screens added · 1 action gone · 1 issue fixed");
    assert.match(body, /\*\*New issues\*\*, each seen happening:\n\n- 🐞 `GET \/api\/stats` failed on `\/reports`/);
    assert.ok(body.indexOf("🐞") < body.indexOf("<details>"), "new issues are never folded");
    assert.match(body, /<details><summary>What this change does to the product \(3\)<\/summary>\n\n- ➕ New screen `\/a`/);
    assert.match(body, /<details><summary>Issues fixed \(1\)<\/summary>/);
    assert.match(body, /<sub>\[Context Machines\]\(https:\/\/github.com\/hughhellings\/contextmachines\) 0\.1\.0 · 2m 14s · `https:\/\/pr-12\.preview\.example\/` · \[screen photos\]\(https:\/\/github.com\/o\/r\/actions\/runs\/1#artifacts\)<\/sub>$/);
  });
  it("folds predictions apart from issues, never in the headline or the verdict", () => {
    const guess = { kind: "unclear_button", screen: "/reports", target: "@team Submit", why: "It may be unclear which save it is." };
    const c: Comparison = { ...none, predictionsNew: [guess], predictionsGone: [{ ...guess, screen: "/old" }] };
    const body = fit(diffBlocks(c, foot));
    assert.match(body, /^### 🟢 Context Machines: no change to the product\n/);
    assert.match(body, /<details><summary>Might trip people up: predictions, not proven \(2\)<\/summary>\n\n- ❔ `\/reports`: `@team` Submit: It may be unclear/);
    assert.match(body, /- ➖ no longer predicted: `\/old`/);
    assert.equal(hasChanged(c), false);
  });
  it("is green when the product changed but nothing broke", () => {
    assert.match(fit(diffBlocks({ ...none, screensGone: ["/x"] }, foot)), /^### 🟢 Context Machines: 1 screen gone/);
  });
  it("ignores fields it doesn't know when deciding whether anything changed", () => {
    assert.equal(hasChanged({ ...none, schemaVersion: "diff-1" } as Comparison), false);
  });
  it("shows 30 of a long list and says where the rest are", () => {
    const body = fit(diffBlocks({ ...none, screensAdded: Array.from({ length: 45 }, (_, i) => `/s${i}`) }, foot));
    assert.equal((body.match(/New screen/g) ?? []).length, 30);
    assert.match(body, /- …and 15 more in the job summary/);
  });
  it("stays under GitHub's limit by dropping folded parts, never the new issues", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...broken, screen: `/${"p".repeat(250)}${i}` }));
    const c: Comparison = { ...none, issuesNew: many, issuesFixed: many, actionsAdded: many.map((f) => ({ name: "n".repeat(300), request: f.screen })) };
    const body = fit(diffBlocks(c, foot), 20_000);
    assert.ok(body.length <= 20_000, `${body.length}`);
    assert.equal((body.match(/🐞/g) ?? []).length, 30);
    assert.doesNotMatch(body, /Issues fixed/);
    assert.match(body, /Cut short to fit a comment; the full comparison is in the job summary/);
    assert.match(body, /<\/sub>$/);
  });
  it("doesn't count what a made-up user saw as the product", () => {
    const body = fit(learnedBlocks({ url: "http://localhost:3000", product: null, mainAction: null, screens: [{}, { seenWith: "stand-in" }, { seenWith: "stand-in" }], actions: [{ kind: "create" }, { kind: "create", seenWith: "stand-in" }], findings: [] }, foot));
    assert.match(body, /1 screen · 1 action/);
  });

  it("without a base, describes the product and points to base-url", () => {
    const map = { url: "https://x.example/", product: "Invoices for @everyone. <b>Free</b>", mainAction: { label: "Save invoice" }, screens: [1, 2], actions: [{ kind: "create" }, { kind: "read" }], findings: [broken] };
    const body = fit(learnedBlocks(map, foot));
    assert.match(body, /^### 🔴 Context Machines: 1 issue · 2 screens · 1 action\n/);
    assert.match(body, /Invoices for `@everyone\.` &lt;b&gt;Free&lt;\/b&gt;/);
    assert.match(body, /Set `base-url`/);
  });
});

describe("the learner's surroundings", () => {
  it("never hands the learner a GitHub credential", () => {
    const env = learnerEnv({ PATH: "/bin", ANTHROPIC_API_KEY: "k", GITHUB_TOKEN: "t", GH_TOKEN: "t", INPUT_GITHUB_TOKEN: "t", CONTEXTMACHINES_GITHUB_TOKEN: "t", ACTIONS_RUNTIME_TOKEN: "t", ACTIONS_ID_TOKEN_REQUEST_URL: "u" });
    assert.deepEqual(Object.keys(env).sort(), ["ANTHROPIC_API_KEY", "PATH"]);
  });
  it("tells a refused input from a site that's down", () => {
    assert.match(learnFailure(2, "https://x"), /refused its inputs/);
    assert.match(learnFailure(3, "https://x"), /couldn't reach or read https:\/\/x/);
    assert.match(learnFailure(1, "https://x"), /\(exit 1\)/);
  });
  it("shows an address without the secrets that get into a protected preview", () => {
    assert.equal(redact("https://admin:hunter2@pr-12-app.vercel.app/?x-vercel-protection-bypass=SECRET123"), "https://pr-12-app.vercel.app/?x-vercel-protection-bypass=REDACTED");
    assert.equal(redact("https://app.example/?token=abc&tab=2&x-vercel-set-bypass-cookie=true"), "https://app.example/?token=REDACTED&tab=2&x-vercel-set-bypass-cookie=true");
    assert.equal(redact("https://app.example/invoices?page=2"), "https://app.example/invoices?page=2");
    // The copy and the CLI's own rule (which writes map.json and PRODUCT.md) must say the same.
    for (const url of ["https://u:p@h.example/a?sig=x1&q=hello", "https://h.example/?keyword=shoes&api_key=k", "https://h.example/#access_token=eyJhbGciOiJIUzI1NiJ9abc&state=s", "https://h.example/?id=8f14e45fceea167a5a36dedd4bea2543", "http://localhost:3000/"]) {
      assert.equal(redact(url), cliRedact(url), url);
    }
  });
  it("says the same as the CLI on every form a secret takes in free text", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
    const forms = [
      `Error: config failed: Authorization: Bearer ${jwt}`, "got Bearer abc123def456ghi", "Authorization: Basic dXNlcjpwYXNz", "sent Basic dXNlcjpwYXNz", `cookie ${jwt}`,
      "db connect failed password=hunter2 api_key: sk_live_EXAMPLE-NOT-A-KEY", '{"password":"two words","client_secret": "x"}', "X-Auth-Token: 12345", "x-api-key: abc",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "xoxb-1234567890-abcdefghij", "AKIAIOSFODNN7EXAMPLE", "sk-proj-abcdefghijklmnopqrstuv",
      "https://app.example/invite/INVITETOKENabc123def456", "postgres://user:pass@db.example/x",
      "Unauthorized for token 8f3a9c1d2e4b5a6f7c8d9e0f1a2b3c4d5e6f7a8b", "Rejected dGhpc2lzYXNlY3JldHRva2VuMTIzNDU2Nzg5",
      "TypeError: Cannot read properties of undefined (reading 'token')", "Error code: 500", "token: undefined", "Password: required", "Basic Settings", "Bearer of bad news",
      "failed in main.8f3a9c1d2e4b5a6f7c8d9e0f1a2b3c4d.js", "Uint8ClampedArray2Float64Converter is not a function", "MuiGrid-grid-xs-12-sm-6-md-4-lg-3",
    ];
    for (const text of forms) assert.equal(redact(text), cliRedact(text), text);
    assert.doesNotMatch(forms.slice(0, 13).map(redact).join("\n"), /eyJhbGci|hunter2|sk_live|two words|12345|ghp_|xoxb|AKIA|sk-proj|dXNlcjpwYXNz/);
    assert.equal(redact(forms[15]!), "Unauthorized for token REDACTED");
    assert.equal(redact(forms[16]!), "Rejected REDACTED");
    assert.equal(redact("failed in main.8f3a9c1d2e4b5a6f7c8d9e0f1a2b3c4d.js"), "failed in main.8f3a9c1d2e4b5a6f7c8d9e0f1a2b3c4d.js");
  });
  it("uses the same rules as the CLI, word for word", () => {
    const rules = (file: string) => (readFileSync(new URL(file, import.meta.url), "utf8").match(/^const (SECRET_NAME|SWITCH|TOKEN_LIKE|OPAQUE_SEGMENT|SECRET_LABEL|NOT_A_SECRET|KNOWN_KEY|LONG_HEX|OPAQUE_RUN) = .*$/gm) ?? []).sort();
    assert.equal(rules("./run.ts").length, 9);
    assert.deepEqual(rules("./run.ts"), rules("../cli/report.ts"));
  });
  it("takes a secret out of a script error, through to the comment and the summary", () => {
    const crash: Finding = { kind: "crashes", screen: "/", target: "Error: db connect failed password=hunter2 api_key: sk_live_EXAMPLE-NOT-A-KEY", evidence: "https://app.example/app.js?token=abc123", count: 1 };
    const body = fit(diffBlocks({ ...none, issuesNew: [crash] }, { version: "1", seconds: 1, url: "https://app.example" }));
    assert.doesNotMatch(body, /hunter2|sk\\?_live|abc123/);
    assert.match(body, /Script error/);
  });
  it("keeps what one run saw and the other didn't out of the verdict and `changed`", () => {
    const seen = { screens: ["/links"], actions: [{ name: "Save", request: "POST /s" }], issues: [] };
    const c: Comparison = { ...none, seenOnlyNow: seen, seenOnlyBefore: { screens: ["/old"], actions: [], issues: [] } };
    assert.equal(hasChanged(c), false);
    const body = fit(diffBlocks(c, { version: "1", seconds: 1, url: "https://app.example" }));
    assert.match(body, /🟢 Context Machines: no change to the product/);
    assert.match(body, /the same in what both runs saw/);
    assert.match(body, /Seen in only one run: a run stopped at a limit, so not a change \(3\)/);
    assert.match(body, /`\/links`: seen only in this run/);
    assert.match(body, /`\/old`: seen only in the earlier run/);
    assert.doesNotMatch(body, /New screen|Screen gone/);
  });
  it("marks its comment with the workflow, job and key, safely", () => {
    assert.equal(marker("PR checks", "product", "shop"), "<!-- contextmachines kind=diff workflow=PR%20checks job=product key=shop -->");
    assert.doesNotMatch(marker("a-->b", "j", ""), /-->b/);
  });
});

// A stand-in for GitHub's REST API: comments in memory, and a switch for each way GitHub says no.
interface Comment { id: number; body: string; user: { login: string; type: string } }
const gh = {
  comments: [] as Comment[],
  /** /user: a login, or 403 as the workflow's own token gets. */
  user: 403 as 403 | 401 | string,
  /** A status to answer the comment list, or the post or update, with instead. */
  failList: 0,
  failWrite: 0,
  rateLimited: false,
  requests: [] as string[],
};
let api = "";
const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const url = new URL(req.url!, api);
  gh.requests.push(`${req.method} ${url.pathname}${url.search}`);
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  assert.equal(req.headers.authorization, "Bearer secret-token");
  if (url.pathname === "/user") {
    if (typeof gh.user === "string") return send(200, { login: gh.user });
    return send(gh.user, { message: gh.user === 403 ? "Resource not accessible by integration" : "Bad credentials" });
  }
  const list = url.pathname.match(/^\/repos\/o\/r\/issues\/7\/comments$/);
  if (list && req.method === "GET") {
    if (gh.failList) return send(gh.failList, { message: "no" }, gh.rateLimited ? { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1893456000" } : {});
    // Two to a page, so paging is exercised.
    const page = Number(url.searchParams.get("page") ?? "1");
    const next: Record<string, string> = page * 2 < gh.comments.length ? { link: `<${api}/repos/o/r/issues/7/comments?per_page=100&page=${page + 1}>; rel="next"` } : {};
    return send(200, gh.comments.slice((page - 1) * 2, page * 2), next);
  }
  if (gh.failWrite) return send(gh.failWrite, { message: "no" }, gh.rateLimited ? { "x-ratelimit-remaining": "0" } : {});
  const body = (JSON.parse(Buffer.concat(chunks).toString()) as { body: string }).body;
  if (list && req.method === "POST") {
    const user = typeof gh.user === "string" ? { login: gh.user, type: "User" } : { login: "github-actions[bot]", type: "Bot" };
    const c = { id: 100 + gh.comments.length, body, user };
    gh.comments.push(c);
    return send(201, c);
  }
  const one = url.pathname.match(/^\/repos\/o\/r\/issues\/comments\/(\d+)$/);
  if (one && req.method === "PATCH") {
    const c = gh.comments.find((x) => x.id === Number(one[1]))!;
    c.body = body;
    return send(200, c);
  }
  send(404, { message: "Not Found" });
});
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address() as { port: number };
  api = `http://127.0.0.1:${address.port}`;
});
after(() => server.close());

const MARK = marker("PR", "product", "");
function reset(comments: Comment[] = []) {
  Object.assign(gh, { comments, user: 403, failList: 0, failWrite: 0, rateLimited: false, requests: [] });
}
async function upsert(body: string) {
  const warnings: string[] = [];
  const done = await upsertComment({ api, repo: "o/r", pr: 7, token: "secret-token", marker: MARK, body, warn: (m) => warnings.push(m) });
  return { done, warnings };
}

describe("one comment per pull request", () => {
  it("posts, then updates the same comment on the next push", async () => {
    reset([{ id: 1, body: "Looks good", user: { login: "alice", type: "User" } }]);
    assert.deepEqual(await upsert("first"), { done: "posted", warnings: [] });
    assert.deepEqual(await upsert("second"), { done: "updated", warnings: [] });
    assert.equal(gh.comments.length, 2);
    assert.equal(gh.comments[1]!.body, `${MARK}\nsecond`);
  });
  it("leaves a person's comment with our marker alone, and one with it lower down", async () => {
    const foreign = { id: 5, body: `${MARK}\nfake`, user: { login: "mallory", type: "User" } };
    const quoted = { id: 6, body: `> earlier\n${MARK}\nquoted`, user: { login: "github-actions[bot]", type: "Bot" } };
    reset([foreign, quoted]);
    assert.equal((await upsert("ours")).done, "posted");
    assert.equal(foreign.body, `${MARK}\nfake`);
    assert.equal(quoted.body, `> earlier\n${MARK}\nquoted`);
  });
  it("matches by login when the token can say who it is", async () => {
    const bots = { id: 5, body: `${MARK}\nbot's`, user: { login: "github-actions[bot]", type: "Bot" } };
    reset([bots]);
    gh.user = "release-bot-user";
    assert.equal((await upsert("mine")).done, "posted");
    assert.equal(bots.body, `${MARK}\nbot's`);
    assert.equal((await upsert("mine again")).done, "updated");
  });
  it("finds its comment on a later page", async () => {
    const people = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, body: `hi ${i}`, user: { login: "alice", type: "User" } }));
    reset([...people, { id: 50, body: `${MARK}\nold`, user: { login: "github-actions[bot]", type: "Bot" } }]);
    assert.equal((await upsert("new")).done, "updated");
    assert.ok(gh.requests.some((r) => r.includes("page=3")));
  });
  it("posts nothing when it can't read the comments (no duplicate), and only warns", async () => {
    reset([{ id: 9, body: `${MARK}\nold`, user: { login: "github-actions[bot]", type: "Bot" } }]);
    gh.failList = 500;
    const { done, warnings } = await upsert("new");
    assert.equal(done, "skipped");
    assert.ok(!gh.requests.some((r) => r.startsWith("POST")));
    assert.match(warnings[0]!, /GitHub answered 500 while reading the pull request's comments\. The result is in the job summary\./);
  });
  it("explains a missing permission or a fork (403)", async () => {
    reset();
    gh.failWrite = 403;
    const { done, warnings } = await upsert("x");
    assert.equal(done, "skipped");
    assert.match(warnings[0]!, /pull-requests: write.*fork/);
  });
  it("explains a rate limit apart from a permission", async () => {
    reset();
    gh.failList = 403;
    gh.rateLimited = true;
    assert.match((await upsert("x")).warnings[0]!, /rate limit .*\(403\) until \d\d:\d\d UTC/);
    reset();
    gh.failWrite = 429;
    assert.match((await upsert("x")).warnings[0]!, /rate limit .*\(429\)/);
  });
  it("explains a token GitHub doesn't accept (401)", async () => {
    reset();
    gh.user = 401;
    const { done, warnings } = await upsert("x");
    assert.equal(done, "skipped");
    assert.match(warnings[0]!, /didn't accept the token .*\(401\)\. Check the github-token input/);
  });
  it("warns, without throwing, when GitHub can't be reached", async () => {
    const warnings: string[] = [];
    const done = await upsertComment({ api: "http://127.0.0.1:1", repo: "o/r", pr: 7, token: "t", marker: MARK, body: "x", warn: (m) => warnings.push(m) });
    assert.equal(done, "skipped");
    assert.match(warnings[0]!, /couldn't reach GitHub/);
  });
});

// The whole Action, with a stand-in learner in place of the published package.
describe("a run", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-action-"));
  const learner = join(dir, "learner.mjs");
  // Learns by writing a map; records whether it could see a GitHub credential; "down" sites exit 3 as the CLI does.
  writeFileSync(learner, `
import { mkdirSync, writeFileSync } from "node:fs";
const [cmd, target, , out] = process.argv.slice(2);
if (cmd === "learn") {
  if (target.includes("down")) { console.error("site down"); process.exit(3); }
  mkdirSync(out, { recursive: true });
  writeFileSync(out + "/saw-token", String(Boolean(process.env.GITHUB_TOKEN || process.env.INPUT_GITHUB_TOKEN || process.env.GH_TOKEN)));
  writeFileSync(out + "/args.json", JSON.stringify(process.argv.slice(2)));
  console.log("::warning::from the site");
  writeFileSync(out + "/map.json", JSON.stringify({ url: target, product: null, mainAction: null, screens: [], actions: [], findings: target.includes("after") ? [{ kind: "does_nothing", screen: "/", target: "@everyone", evidence: "", count: 1 }] : [] }));
} else {
  console.log(JSON.stringify({ schemaVersion: "diff-1", screensAdded: [], screensGone: [], actionsAdded: [], actionsGone: [], actionsRenamed: [], actionsMoved: [], mainAction: null, journeysChanged: [], issuesNew: [{ kind: "does_nothing", screen: "/", target: "@everyone", evidence: "", count: 1 }], issuesFixed: [] }));
}
`);
  const event = join(dir, "event.json");
  writeFileSync(event, JSON.stringify({ pull_request: { number: 7 } }));
  // Not spawnSync: the stand-in GitHub API answers from this process, so it must keep running.
  const action = async (extra: Record<string, string>) => {
    const output = join(dir, `out-${Math.random()}`);
    const summary = join(dir, `summary-${Math.random()}`);
    writeFileSync(output, "");
    writeFileSync(summary, "");
    const child = spawn(process.execPath, [fileURLToPath(new URL("./run.ts", import.meta.url))], {
      env: { PATH: process.env.PATH, INPUT_CLI: learner, INPUT_WORK_DIR: join(dir, `work-${Math.random()}`), INPUT_GITHUB_TOKEN: "secret-token", GITHUB_TOKEN: "secret-token", GITHUB_REPOSITORY: "o/r", GITHUB_API_URL: api, GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, GITHUB_WORKFLOW: "PR", GITHUB_JOB: "product", GITHUB_RUN_ID: "42", ...extra },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const status = await new Promise<number | null>((done) => child.on("close", done));
    return { status, stdout, stderr, outputs: readFileSync(output, "utf8"), summary: readFileSync(summary, "utf8") };
  };

  it("compares, comments, and says how many new issues, with the token kept from the learner", async () => {
    reset();
    const r = await action({ INPUT_URL: "https://after.example", INPUT_BASE_URL: "https://before.example" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const work = r.outputs.match(/^work-dir=(.*)$/m)![1]!;
    assert.equal(readFileSync(join(work, "after", "saw-token"), "utf8"), "false");
    assert.match(r.outputs, /^changed=true$/m);
    assert.match(r.outputs, /^issues=1$/m);
    assert.match(r.summary, /^### 🔴 Context Machines: 1 new issue/);
    assert.equal(gh.comments.length, 1);
    assert.match(gh.comments[0]!.body, /^<!-- contextmachines kind=diff workflow=PR job=product key= -->\n### 🔴/);
    assert.match(gh.comments[0]!.body, /"`@everyone`" does nothing/);
    assert.match(gh.comments[0]!.body, /\[screen photos\]\(https:\/\/github.com\/o\/r\/actions\/runs\/42#artifacts\)/);
    // What the site printed can't act as a workflow command.
    assert.match(r.stdout, /::stop-commands::([0-9a-f-]{36})\n[^]*::warning::from the site\n[^]*::\1::/);
  });
  it("fails the job on new issues only when asked, after commenting", async () => {
    reset();
    const r = await action({ INPUT_URL: "https://after.example", INPUT_BASE_URL: "https://before.example", INPUT_FAIL_ON_NEW_ISSUES: "true" });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /::error::Context Machines found 1 new issue \(fail-on-new-issues is on\)/);
    assert.equal(gh.comments.length, 1);
  });
  it("never fails the job because it couldn't comment", async () => {
    reset();
    gh.failWrite = 403;
    const r = await action({ INPUT_URL: "https://after.example" });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /::warning::GitHub didn't allow commenting on the pull request \(403\)/);
  });
  it("passes on the CLI's exit code with words for it", async () => {
    const r = await action({ INPUT_URL: "https://down.example" });
    assert.equal(r.status, 3);
    assert.match(r.stdout, /::error::Context Machines couldn't reach or read https:\/\/down\.example \(exit 3\)/);
    assert.match(r.outputs, /^work-dir=/m);
  });
  it("never publishes the credentials or bypass token in the address it was given", async () => {
    reset();
    const secret = "https://admin:hunter2@pr-12-after.example/?x-vercel-protection-bypass=SECRET123";
    const r = await action({ INPUT_URL: secret, INPUT_BASE_URL: "https://before.example/?token=base-secret" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const everything = [gh.comments[0]!.body, r.summary, r.stdout, r.stderr].join("\n");
    for (const leak of ["admin", "hunter2", "SECRET123", "base-secret"]) assert.ok(!everything.includes(leak), `${leak} was published`);
    assert.match(gh.comments[0]!.body, /`https:\/\/pr-12-after\.example\/\?x-vercel-protection-bypass=REDACTED`/);
    assert.match(r.summary, /`https:\/\/pr-12-after\.example\/\?x-vercel-protection-bypass=REDACTED`/);
    assert.match(r.stdout, /::group::Learning https:\/\/pr-12-after\.example\/\?x-vercel-protection-bypass=REDACTED\n/);
    // The learner itself still gets the address as given: it needs the secret to get in.
    const work = r.outputs.match(/^work-dir=(.*)$/m)![1]!;
    assert.equal(JSON.parse(readFileSync(join(work, "after", "map.json"), "utf8")).url, secret);
  });
  it("names a site that's down without its secrets", async () => {
    const r = await action({ INPUT_URL: "https://admin:hunter2@down.example/?token=SECRET123" });
    assert.equal(r.status, 3);
    assert.match(r.stdout, /::error::Context Machines couldn't reach or read https:\/\/down\.example\/\?token=REDACTED \(exit 3\)/);
    assert.ok(!/hunter2|SECRET123/.test(r.stdout), r.stdout);
  });
  it("refuses a missing url or a key it can't use, as a wrong input", async () => {
    assert.equal((await action({})).status, 2);
    const r = await action({ INPUT_URL: "https://after.example", INPUT_KEY: "a b" });
    assert.equal(r.status, 2);
    assert.match(r.stdout, /`key` may hold letters/);
  });

  // No one watches CI: the CLI refuses an AI billed per token that has no cap, so every learn is given one.
  const learnArgs = (r: { outputs: string }, side: "before" | "after") => JSON.parse(readFileSync(join(r.outputs.match(/^work-dir=(.*)$/m)![1]!, side, "args.json"), "utf8")) as string[];
  const capOf = (args: string[]) => (args.includes("--max-tokens") ? args[args.indexOf("--max-tokens") + 1] : undefined);
  it("gives each learn a token cap: the default, or ai-max-tokens", async () => {
    reset();
    const usual = await action({ INPUT_URL: "https://after.example", INPUT_BASE_URL: "https://before.example", CI: "true", ANTHROPIC_API_KEY: "sk-ant-test-key-123456789" });
    assert.equal(usual.status, 0, usual.stdout + usual.stderr);
    assert.equal(capOf(learnArgs(usual, "after")), AI_MAX_TOKENS);
    assert.equal(capOf(learnArgs(usual, "before")), AI_MAX_TOKENS, "the app before the change is a run of its own, capped too");
    reset();
    const chosen = await action({ INPUT_URL: "https://after.example", INPUT_AI_MAX_TOKENS: "50000", CI: "true", ANTHROPIC_API_KEY: "sk-ant-test-key-123456789" });
    assert.equal(chosen.status, 0, chosen.stdout + chosen.stderr);
    assert.equal(capOf(learnArgs(chosen, "after")), "50000");
  });
  it("refuses an ai-max-tokens that isn't a whole number, before learning anything", async () => {
    for (const bad of ["lots", "0", "2.5", "-1"]) {
      const r = await action({ INPUT_URL: "https://after.example", INPUT_AI_MAX_TOKENS: bad });
      assert.equal(r.status, 2, bad);
      assert.match(r.stdout, /::error::Context Machines: `ai-max-tokens` is a whole number of tokens, like 200000/);
      assert.doesNotMatch(r.stdout, /::group::Learning/);
    }
  });
  it("action.yml hands ai-max-tokens to the script, with the same default", () => {
    const yml = readFileSync(join(import.meta.dirname, "action.yml"), "utf8");
    assert.match(yml, new RegExp(`\\n  ai-max-tokens:\\n[^]*?\\n    default: "${AI_MAX_TOKENS}"\\n`));
    assert.match(yml, /^ {8}INPUT_AI_MAX_TOKENS: \$\{\{ inputs\.ai-max-tokens \}\}$/m);
    assert.match(AI_MAX_TOKENS, /^[1-9]\d*$/);
  });
});

// What people copy: a workflow that hands either Action an API key must hand it a token cap too, or
// the key is refused (action/) or never used (action/ci) on a runner, where no one is watching.
describe("the workflows people copy", () => {
  const samples = ["./README.md", "./ci/README.md", "./ci/workflows/contextmachines-pr.yml", "./ci/workflows/contextmachines-vercel.yml", "../examples/github-action/contextmachines.yml"];
  const indent = (line: string) => line.length - line.trimStart().length;
  /** The lines of the `with:` map a line belongs to: its neighbours at its own indentation or deeper. */
  const mapAround = (lines: string[], at: number) => {
    const depth = indent(lines[at]!);
    const inMap = (l: string | undefined) => l !== undefined && (l.trim() === "" || indent(l) >= depth) && !l.startsWith("```");
    let from = at;
    let to = at;
    while (inMap(lines[from - 1])) from--;
    while (inMap(lines[to + 1])) to++;
    return lines.slice(from, to + 1);
  };
  it("pass ai-max-tokens wherever they pass anthropic-api-key", () => {
    let seen = 0;
    for (const sample of samples) {
      const lines = readFileSync(fileURLToPath(new URL(sample, import.meta.url)), "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!/^\s*anthropic-api-key: \$\{\{/.test(line)) return;
        seen++;
        assert.ok(mapAround(lines, i).some((l) => /^\s*ai-max-tokens: [1-9]\d*(\s|$)/.test(l)), `${sample}:${i + 1} passes a key with no ai-max-tokens beside it`);
      });
    }
    assert.ok(seen >= 4, `only ${seen} samples pass a key: the check is reading the wrong files`);
  });
});

// The Action against the CLI itself (no stand-in): with an API key in CI, the CLI's spend guard is the
// one that decides. Nothing is listening at the address, so a run that gets past the guard ends as
// "couldn't reach" (exit 3) without asking an AI or needing a browser.
describe("a key in CI, with the real CLI", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-action-cap-"));
  const cli = fileURLToPath(new URL("../cli/contextmachines.ts", import.meta.url));
  const nowhere = "http://127.0.0.1:9";
  // An empty PATH: no coding agent is found, so the key is the AI; HOME is a folder with no sign-in.
  const ci = { PATH: join(dir, "no-commands"), HOME: dir, CI: "true", ANTHROPIC_API_KEY: "sk-ant-test-key-123456789" };
  const action = (env: Record<string, string>) => {
    const output = join(dir, `out-${Math.random()}`);
    writeFileSync(output, "");
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("./run.ts", import.meta.url))], { env: { ...ci, INPUT_CLI: cli, INPUT_WORK_DIR: join(dir, `work-${Math.random()}`), GITHUB_OUTPUT: output, ...env }, encoding: "utf8" });
    return { status: r.status, text: r.stdout + r.stderr };
  };

  it("the CLI refuses that key without a cap: the guard is on here", () => {
    const r = spawnSync(process.execPath, [cli, "learn", nowhere, "--out", join(dir, "bare")], { env: ci, cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /bills per token and no one is watching this run/);
  });
  it("learning isn't refused: the Action's cap satisfies the guard", () => {
    const r = action({ INPUT_URL: nowhere });
    assert.doesNotMatch(r.text, /bills per token/);
    assert.match(r.text, /AI: Anthropic API/, "the key is used, not dropped");
    assert.equal(r.status, 3, r.text);
    assert.match(r.text, /::error::Context Machines couldn't reach or read http:\/\/127\.0\.0\.1:9 \(exit 3\)/);
  });
  it("the saved tests aren't refused either (tests: true)", () => {
    const root = mkdtempSync(join(dir, "repo-"));
    mkdirSync(join(root, "contextmachines", "tests", "localhost-3000"), { recursive: true });
    // Not a saved test: the CLI gets as far as reading it, which is past the guard, and runs nothing.
    writeFileSync(join(root, "contextmachines", "tests", "localhost-3000", "not-a-test.json"), "{}");
    const r = action({ INPUT_TESTS: "true", GITHUB_WORKSPACE: root });
    assert.doesNotMatch(r.text, /bills per token/);
    assert.equal(r.status, 3, r.text);
    assert.match(r.text, /::error::Context Machines couldn't run 1 saved test \(exit 3\)/);
  });
});

// tests: true, with a stand-in for `contextmachines test` that reads the saved tests it was handed.
describe("the saved tests (tests: true)", () => {
  const suite = (over: Partial<SuiteResult> = {}): SuiteResult => ({
    ok: false, exit: 1,
    summary: { tests: 3, passed: 1, failed: 1, notSure: 1, blocked: 0, couldNot: 0 },
    tests: [
      { name: "create-invoice", host: "localhost-3000", verdict: "pass", passed: 3, steps: 3, healed: 1 },
      { name: "ping @everyone", host: "localhost-3000", verdict: "fail", passed: 1, steps: 2 },
      { name: "new-client", host: "localhost-3000", verdict: "not_sure", passed: 0, steps: 2, draft: true, friction: [{}, {}] },
    ],
    ...over,
  });
  const foot = { version: "0.2.0", seconds: 12, url: "https://pr-1.example/?token=SECRET9" };
  it("leads with pass and fail counts, one row per test, escaped and redacted", () => {
    const text = testsBlocks(suite(), foot).map((b) => b.text).join("\n\n");
    assert.match(text, /^### 🔴 Context Machines: 3 saved tests · 1 passed · 1 failed · 1 not sure · 1 healed\n/);
    // A heal lands in the runner, not the checkout: it says to commit it.
    assert.match(text, /1 saved test healed: the updated file is in the workflow artifact \(tests-run\/tests\/\)\. .*commit/);
    assert.match(text, /\| `create-invoice` \| `localhost-3000` \| ✅ pass \| 3\/3 \| 1 step healed \|/);
    assert.match(text, /\| `ping @everyone` \| `localhost-3000` \| ❌ fail \| 1\/2 \|/);
    assert.match(text, /❔ not sure \| 0\/2 \| draft: run it once with an AI to record it; 2 places a user might get stuck \|/);
    assert.ok(!text.includes("SECRET9"));
  });
  it("is green only when every test passed, and says why nothing ran", () => {
    assert.match(testsBlocks(suite({ ok: true, exit: 0, summary: { tests: 1, passed: 1, failed: 0, notSure: 0, blocked: 0, couldNot: 0 }, tests: [{ name: "a", host: "h", verdict: "pass", passed: 1, steps: 1 }] }), foot)[0]!.text, /^### 🟢 /);
    assert.match(testsBlocks(suite({ summary: { tests: 1, passed: 0, failed: 0, notSure: 1, blocked: 0, couldNot: 0 } }), foot)[0]!.text, /^### 🟡 /);
    assert.match(testsBlocks({ ok: false, exit: 2, error: "There are no saved tests" }, foot)[0]!.text, /didn't run\n\nThere are no saved tests/);
  });
  it("refuses a package too old to have the test command, before running anything", () => {
    assert.match(testsVersionProblem("0.1.5")!, /0\.1\.5 .*has no `test` command.*needs 1\.0\.0 or later/);
    assert.equal(testsVersionProblem("1.0.0"), undefined);
    assert.equal(testsVersionProblem("1.2.3"), undefined);
    assert.equal(testsVersionProblem("from source"), undefined);
    // The Action as shipped: the version it pins must have the command, while it offers tests: true.
    const pinned = readFileSync(join(import.meta.dirname, "version.txt"), "utf8").trim();
    if (/\btests:/.test(readFileSync(join(import.meta.dirname, "action.yml"), "utf8"))) assert.equal(testsVersionProblem(pinned), undefined, `version.txt pins ${pinned}, which can't run tests: true`);
  });
  it("words each exit code", () => {
    assert.match(testsFailure(1, suite()), /1 saved test failed/);
    assert.match(testsFailure(4, suite()), /not sure.*anthropic-api-key/);
    assert.match(testsFailure(3, undefined), /couldn't run the saved tests \(exit 3\)/);
  });

  const dir = mkdtempSync(join(tmpdir(), "cm-action-tests-"));
  const cli = join(dir, "cli.mjs");
  // Each saved test passes, unless its name says "broken"; what it was asked is kept beside the results.
  writeFileSync(cli, `
import { mkdirSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
if (args[0] !== "test") process.exit(9);
const out = opt("--out");
const names = [];
for (const host of readdirSync(join(out, "tests"))) for (const f of readdirSync(join(out, "tests", host))) names.push([host, f.replace(/\\.json$/, "")]);
writeFileSync(join(out, "asked.json"), JSON.stringify({ args, sawToken: Boolean(process.env.GITHUB_TOKEN || process.env.INPUT_GITHUB_TOKEN), cmVar: process.env.CM_VAR_PASSWORD ?? null }));
// A healed test is written back where the CLI was pointed: never the checkout.
appendFileSync(join(out, "tests", names[0][0], names[0][1] + ".json"), "\\n");
console.error("::warning::from the site");
const tests = names.map(([host, name]) => ({ name, host, verdict: name.includes("broken") ? "fail" : "pass", passed: 1, steps: 1 }));
const failed = tests.filter((t) => t.verdict === "fail").length;
writeFileSync(opt("--junit"), "<testsuites/>");
console.log(JSON.stringify({ ok: !failed, exit: failed ? 1 : 0, summary: { tests: tests.length, passed: tests.length - failed, failed, notSure: 0, blocked: 0, couldNot: 0 }, tests }));
process.exit(failed ? 1 : 0);
`);
  const repo = (tests: string[]) => {
    const root = mkdtempSync(join(dir, "repo-"));
    for (const t of tests) {
      mkdirSync(join(root, "contextmachines", "tests", "localhost-3000"), { recursive: true });
      writeFileSync(join(root, "contextmachines", "tests", "localhost-3000", `${t}.json`), "{}");
    }
    return root;
  };
  const action = async (env: Record<string, string>) => {
    const output = join(dir, `out-${Math.random()}`);
    const summary = join(dir, `summary-${Math.random()}`);
    writeFileSync(output, "");
    writeFileSync(summary, "");
    const child = spawn(process.execPath, [fileURLToPath(new URL("./run.ts", import.meta.url))], {
      env: { PATH: process.env.PATH, INPUT_CLI: cli, INPUT_WORK_DIR: join(dir, `work-${Math.random()}`), INPUT_TESTS: "true", INPUT_GITHUB_TOKEN: "secret-token", GITHUB_TOKEN: "secret-token", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env },
    });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stdout += d));
    const status = await new Promise<number | null>((done) => child.on("close", done));
    return { status, stdout, outputs: readFileSync(output, "utf8"), summary: readFileSync(summary, "utf8") };
  };

  it("replays every saved test with no AI and no url, and says pass in the job summary", async () => {
    const root = repo(["create-invoice", "open-the-docs"]);
    const r = await action({ GITHUB_WORKSPACE: root, CM_VAR_PASSWORD: "pw-from-secret" });
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.summary, /^### 🟢 Context Machines: 2 saved tests · 2 passed · 0 failed · 0 not sure/);
    assert.match(r.outputs, /^passed=2$/m);
    assert.match(r.outputs, /^failed=0$/m);
    const work = r.outputs.match(/^work-dir=(.*)$/m)![1]!;
    assert.match(r.outputs, new RegExp(`^junit=${join(work, "junit.xml").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    const asked = JSON.parse(readFileSync(join(work, "tests-run", "asked.json"), "utf8"));
    assert.deepEqual(asked.args.slice(0, 6), ["test", "--out", join(work, "tests-run"), "--junit", join(work, "junit.xml"), "--json"]);
    assert.ok(asked.args.join(" ").includes("--ai none"), "no key: no AI");
    assert.ok(!asked.args.includes("--max-tokens"), "no AI: nothing to cap");
    assert.ok(!asked.args.includes("--url"));
    assert.equal(asked.sawToken, false, "the GitHub token is kept from the CLI");
    assert.equal(asked.cmVar, "pw-from-secret", "CM_VAR_ values reach the tests");
    // The checkout's tests are as they were: the run wrote to its copy.
    assert.equal(readFileSync(join(root, "contextmachines", "tests", "localhost-3000", "create-invoice.json"), "utf8"), "{}");
    // What the site printed can't act as a workflow command.
    assert.match(r.stdout, /::stop-commands::([0-9a-f-]{36})\n[^]*::warning::from the site\n[^]*::\1::/);
  });
  it("fails the job when a test fails, after the summary, and runs on the url's origin when given", async () => {
    const root = repo(["broken-checkout", "create-invoice"]);
    const r = await action({ GITHUB_WORKSPACE: root, INPUT_URL: "https://pr-9.preview.example", INPUT_ANTHROPIC_API_KEY: "", ANTHROPIC_API_KEY: "sk-ant-test-key-123456789" });
    assert.equal(r.status, 1);
    assert.match(r.summary, /^### 🔴 Context Machines: 2 saved tests · 1 passed · 1 failed/);
    assert.match(r.summary, /\| `broken-checkout` \| `localhost-3000` \| ❌ fail \|/);
    assert.match(r.stdout, /::error::Context Machines: 1 saved test failed/);
    const work = r.outputs.match(/^work-dir=(.*)$/m)![1]!;
    const asked = JSON.parse(readFileSync(join(work, "tests-run", "asked.json"), "utf8"));
    assert.ok(asked.args.join(" ").includes("--url https://pr-9.preview.example"));
    assert.ok(asked.args.join(" ").includes(`--ai anthropic --max-tokens ${AI_MAX_TOKENS}`), "a key: the AI heals, with the cap an unwatched run needs");
  });
  it("says where the saved tests should be when there are none", async () => {
    const root = mkdtempSync(join(dir, "empty-"));
    const r = await action({ GITHUB_WORKSPACE: root });
    assert.equal(r.status, 2);
    assert.match(r.stdout, /::error::Context Machines: there are no saved tests in .*contextmachines[\\/]tests\. Run `npx contextmachines test/);
  });
  it("still refuses a missing url when learning", async () => {
    const r = await action({ INPUT_TESTS: "false", GITHUB_WORKSPACE: dir });
    assert.equal(r.status, 2);
    assert.match(r.stdout, /set `url`.*or `tests: true`/);
    assert.ok(existsSync(dir) && readdirSync(dir).length > 0);
  });
});
