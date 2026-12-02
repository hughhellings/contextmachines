// Release hygiene: the browser download is offered by test, ui and accounts setup as learn offers it, its
// hint is pinned to the Playwright this runs with, help lists the accounts command, and the Action's
// action.yml has no plain scalar a YAML reader would split at ": ". No browser, no network, no AI.
//   node --test cli/release-hygiene.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { browserInstallHint } from "../packages/scanner/src/tester/record.ts";
import { offersBrowser } from "./init.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const cli = here("./contextmachines.ts");
const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "", env: { ...process.env, NO_COLOR: "1" } });

describe("the browser download offer (test, ui, accounts setup)", () => {
  it("is offered in a terminal, for a run", () => {
    assert.equal(offersBrowser(["search for x", "--url", "https://example.org"], true), true);
    assert.equal(offersBrowser([], true), true);
  });
  it("is never offered where it can't be asked, or for help (trap)", () => {
    assert.equal(offersBrowser(["search for x"], false), false, "a pipe or CI: the run ends saying how, never downloads by itself");
    for (const flag of ["--json", "--help", "-h", "--version"]) assert.equal(offersBrowser(["goal", flag], true), false, flag);
  });
  it("the hint names the exact Playwright this runs with, the one package.json pins", () => {
    const pinned = (JSON.parse(readFileSync(here("./package.json"), "utf8")) as { dependencies: { playwright: string } }).dependencies.playwright;
    const installed = (createRequire(import.meta.url)("playwright/package.json") as { version: string }).version;
    assert.equal(browserInstallHint(), `npx playwright@${installed} install chromium`);
    assert.equal(installed, pinned, "the installed Playwright is the pinned one");
    assert.doesNotMatch(browserInstallHint(), /npx playwright install/, "never the bare command, which may fetch another version's browser");
  });
  it("the README says the same command for CI, so a Playwright bump can't leave it behind (CI checks it too)", () => {
    const pinned = (JSON.parse(readFileSync(here("./package.json"), "utf8")) as { dependencies: { playwright: string } }).dependencies.playwright;
    assert.ok(readFileSync(here("../README.md"), "utf8").includes(`npx playwright@${pinned} install chromium`), `README.md names npx playwright@${pinned} install chromium`);
  });
});

describe("help", () => {
  it("--help lists the accounts command", () => {
    const r = run(["--help"]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^ {2}accounts +the test accounts a run signs in as/m);
    assert.match(run(["help", "accounts"]).stdout, /npx contextmachines accounts \[mine <host>/, "its usage is in its own help");
  });
  it("--help is short: one line a command, init (the guided first run), start, ask, guide and test first, then More", () => {
    const r = run(["--help"]);
    assert.equal(r.status, 0);
    const start = r.stdout.indexOf("Start here:");
    const more = r.stdout.indexOf("More:");
    assert.ok(start > 0 && more > start, r.stdout);
    const names = (from: number, to: number) => [...r.stdout.slice(from, to).matchAll(/^ {2}([a-z]+) {2,}/gm)].map((m) => m[1]);
    assert.deepEqual(names(start, more), ["init", "start", "ask", "guide", "test"]);
    assert.match(r.stdout, /^ {2}ask +ask any site: a proven answer, or a proven step-by-step guide$/m);
    assert.match(r.stdout, /^ {2}init +the guided first run, then sets up your coding agent/m);
    assert.match(r.stdout, /^ {2}start +the same first run as init, with no options/m, "start and init say different things");
    assert.deepEqual(names(more, r.stdout.indexOf("Environment:")), ["ui", "mcp", "accounts", "learn", "diff", "doctor"]);
    assert.match(r.stdout, /^ {2}mcp +an MCP server, so your coding agent can ask, guide and test$/m);
    assert.doesNotMatch(r.stdout, /the tester/, "it says what each command does, not whose part it is");
    assert.match(r.stdout, /npx contextmachines help <command>/);
    assert.ok(r.stdout.trim().split("\n").length <= 30, `${r.stdout.split("\n").length} rows`);
    assert.doesNotMatch(r.stdout, /Exit codes:/, "each command's own help has those");
  });
  it("help ui and help mcp say what they do, never \"the tester\"", () => {
    for (const name of ["ui", "mcp"]) {
      const r = run(["help", name]);
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout, /the tester/, name);
    }
    assert.match(run(["help", "mcp"]).stdout.replace(/\s+/g, " "), /ask the site it is working on a question, write a step-by-step guide, run a test from one sentence/);
  });
  it("help accounts explains it, with its exit codes", () => {
    const r = run(["help", "accounts"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /CM_ACCOUNT_<LABEL>_PASSWORD/);
    assert.match(r.stdout, /Exit codes:\n {2}0 +done/);
    assert.doesNotMatch(r.stdout, /learned it/, "not learn's exit codes");
  });
  it("help ask says what it routes where, its options and its exit codes", () => {
    const r = run(["help", "ask"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^ {2}npx contextmachines ask "<a question, or how to …>" --url <address> \[options\]$/m);
    assert.match(r.stdout.replace(/\s+/g, " "), /A question .* gets an answer only when the page's own words prove it/);
    for (const flag of ["--url", "--as", "--dir", "--ai", "--json"]) assert.match(r.stdout, new RegExp(`^ {2}${flag}\\b`, "m"), flag);
    assert.match(r.stdout, /Exit codes:\n {2}0 +a proven answer/);
    assert.match(r.stdout, /^ {2}2 +something typed wrong/m);
    assert.match(r.stdout, /^ {2}3 +it couldn't run/m);
    assert.match(r.stdout, /^ {2}4 +not proven/m);
    assert.doesNotMatch(r.stdout, /^ {2}1 /m, "a FAIL is not proven: exit 4");
  });
  it("help guide lists check and accept, their exit codes and the CI workflow", () => {
    const r = run(["help", "guide"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^ {2}npx contextmachines guide check <guide>\|--all \[options\]$/m);
    assert.match(r.stdout, /^ {2}npx contextmachines guide accept <guide>$/m);
    assert.match(r.stdout, /Exit codes for guide check and accept:\n {2}0 /);
    assert.match(r.stdout, /\$ npx contextmachines guide check --all/);
    assert.match(r.stdout.replace(/\s+/g, " "), /contextmachines-guides\.yml/);
  });
});

describe("action.yml", () => {
  it("quotes every one-line value that holds \": \" (a plain YAML scalar can't)", () => {
    const yml = readFileSync(here("../action/action.yml"), "utf8");
    const bad = yml.split("\n").map((line, n) => ({ line, n: n + 1 })).filter(({ line }) => {
      const m = /^\s*[\w-]+:\s+(.*)$/.exec(line);
      const value = m?.[1] ?? "";
      return value !== "" && !/^["'>|]/.test(value) && /: /.test(value);
    });
    assert.deepEqual(bad.map((b) => `${b.n}: ${b.line.trim().slice(0, 60)}`), []);
  });
});

describe("the Action's tag in what init installs and the skill", () => {
  it("follows action/version.txt's major (v1 for 1.x)", () => {
    const [major, minor] = readFileSync(here("../action/version.txt"), "utf8").trim().split(".");
    const tag = major === "0" ? `v0.${minor}` : `v${major}`;
    for (const file of [
      here("../examples/github-action/contextmachines.yml"),
      here("../skills/contextmachines/SKILL.md"),
    ]) {
      const pins = [...readFileSync(file, "utf8").matchAll(/contextmachines\/action@(v[\d.]+)/g)].map((m) => m[1]);
      assert.ok(pins.length > 0, `${file} names the Action`);
      for (const pin of pins) assert.equal(pin, tag, `${file} pins ${pin}, version.txt says ${tag}`);
    }
  });
});

// The guides workflow: guide check --all on the address of every successful deploy, the job failing unless every
// guide still works or only changed. It ships in the npm package and the public copy, as the others do.
describe("the guides workflow people copy", () => {
  const yml = readFileSync(here("../examples/github-action/contextmachines-guides.yml"), "utf8");
  it("checks every guide on the address each successful deploy went to (trap: never the address it was written on)", () => {
    assert.match(yml, /^on:\n {2}deployment_status:\n(?: {2}#.*\n)*\n/m);
    assert.doesNotMatch(yml, /^ {2}pull_request:/m, "a pull request runs only where the app is started in the job: left as a comment");
    assert.match(yml, /^ {2}# pull_request:$/m);
    assert.match(yml, /^ {4}if: github\.event\.deployment_status\.state == 'success'$/m);
    assert.match(yml, /SITE_URL: \$\{\{ github\.event\.deployment_status\.environment_url \|\| github\.event\.deployment_status\.target_url \}\}/);
    assert.match(yml, /npx --yes contextmachines@\d+ guide check --all --url "\$SITE_URL" \|\| code=\$\?/);
    assert.doesNotMatch(yml, /guide check[^\n]*--ai/, "no AI and no key: a check costs nothing");
  });
  it("its production-only filter, left as a comment, reads the deploy's production flag, never an environment's name", () => {
    assert.match(yml, /^ {4}# if: github\.event\.deployment_status\.state == 'success' && github\.event\.deployment\.production_environment == true$/m);
    assert.doesNotMatch(yml, /environment == '/, "a name differs by host and by case");
  });
  it("a changed guide's warning says how to take its redraft: the artifact into contextmachines/guides, then accept", () => {
    assert.match(yml, /gh run download \$RUN_ID --name guide-redrafts --dir contextmachines\/guides/);
    assert.match(yml, /npx contextmachines guide accept <guide>/);
    // The artifact is only the draft/ folders, in the guides folder's own layout (guide-check.test.ts runs the gather
    // step): downloaded into it, each draft/ is where accept looks, and no file the project has is in it.
    assert.match(yml, /name: guide-redrafts\n {10}path: \$\{\{ runner\.temp \}\}\/guide-redrafts\/\n/);
    assert.doesNotMatch(yml, /path: contextmachines\/guides\//, "never the whole guides folder: gh run download never writes over a file");
  });
  it("fails the job on anything but 0, or 4 (changed, a warning) (trap: a broken guide never passes)", () => {
    const script = /run: \|\n((?: {10}.*\n)+)/.exec(yml)?.[1] ?? "";
    const exits = (code: number) => spawnSync("bash", ["-c", script.replace(/npx --yes contextmachines@\d+ guide check --all --url "\$SITE_URL"/, `(exit ${code})`)], { encoding: "utf8" }).status;
    assert.equal(exits(0), 0);
    assert.equal(exits(4), 0, "a changed guide waits for accept: a warning");
    for (const code of [1, 2, 3]) assert.equal(exits(code), code, `exit ${code} fails the job`);
  });
  it("pins the package to version.txt's major, and every action to a commit", () => {
    const major = readFileSync(here("../action/version.txt"), "utf8").trim().split(".")[0];
    const pins = [...yml.matchAll(/contextmachines@(\d+)/g)].map((m) => m[1]);
    assert.ok(pins.length >= 2);
    for (const pin of pins) assert.equal(pin, major);
    const uses = [...yml.matchAll(/uses: (\S+)/g)].map((m) => m[1]!);
    assert.ok(uses.length >= 3);
    for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, u);
  });
  it("gives the npm package the pitch cli/package.json and the README give, never a copy of its own", () => {
    assert.match(readFileSync(here("./build.mjs"), "utf8"), /\bdescription: own\.description,/);
    const pitch = JSON.parse(readFileSync(here("./package.json"), "utf8")).description as string;
    assert.match(pitch, /^Ask any website\b/);
  });
  it("gives the npm package keywords for what it does first, asking and guides for AI agents, and keeps a couple for testing", () => {
    const keywords = JSON.parse(/keywords: (\[[^\]]*\])/.exec(readFileSync(here("./build.mjs"), "utf8"))![1]!) as string[];
    for (const k of ["ask", "answers", "guide", "mcp", "ai-agents"]) assert.ok(keywords.includes(k), k);
    assert.ok(keywords.filter((k) => /test/.test(k)).length >= 2 && keywords.filter((k) => /test/.test(k)).length <= 3, keywords.join(" "));
    assert.ok(keywords.indexOf("ask") < keywords.findIndex((k) => /test/.test(k)), "asking first");
    assert.equal(new Set(keywords).size, keywords.length);
  });
  it("has no plain scalar a YAML reader would split at \": \"", () => {
    const bad = yml.split("\n").filter((line) => /: /.test(/^\s*-?\s*[\w-]+:\s+([^"'>|].*)$/.exec(line)?.[1] ?? ""));
    assert.deepEqual(bad, []);
  });
  it("ships in the npm package and the public copy, and the README and guide docs link to it", () => {
    assert.match(readFileSync(here("./build.mjs"), "utf8"), /cpSync\(here\("\.\.\/examples\/github-action"\), `\$\{out\}\/examples\/github-action`/);
    // Public layout: the README at the root, docs/ beside examples/.
    assert.match(readFileSync(here("../README.md"), "utf8"), /\]\(examples\/github-action\/contextmachines-guides\.yml\)/);
    assert.match(readFileSync(here("../docs/guide.md"), "utf8"), /\]\(\.\.\/examples\/github-action\/contextmachines-guides\.yml\)/);
    assert.match(readFileSync(here("../examples/README.md"), "utf8"), /\(github-action\/contextmachines-guides\.yml\)/);
  });
});
