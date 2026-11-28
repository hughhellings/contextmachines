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
});

describe("help", () => {
  it("--help lists the accounts command", () => {
    const r = run(["--help"]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^ {2}accounts +the test accounts a run signs in as/m);
    assert.match(run(["help", "accounts"]).stdout, /npx contextmachines accounts \[mine <host>/, "its usage is in its own help");
  });
  it("--help is short: one line a command, init (the guided setup), start and test first, then More", () => {
    const r = run(["--help"]);
    assert.equal(r.status, 0);
    const start = r.stdout.indexOf("Start here:");
    const more = r.stdout.indexOf("More:");
    assert.ok(start > 0 && more > start, r.stdout);
    const names = (from: number, to: number) => [...r.stdout.slice(from, to).matchAll(/^ {2}([a-z]+) {2,}/gm)].map((m) => m[1]);
    assert.deepEqual(names(start, more), ["init", "start", "test"]);
    assert.match(r.stdout, /^ {2}init +the guided setup/m);
    assert.deepEqual(names(more, r.stdout.indexOf("Environment:")), ["ui", "mcp", "accounts", "learn", "diff", "doctor"]);
    assert.match(r.stdout, /npx contextmachines help <command>/);
    assert.ok(r.stdout.trim().split("\n").length <= 30, `${r.stdout.split("\n").length} rows`);
    assert.doesNotMatch(r.stdout, /Exit codes:/, "each command's own help has those");
  });
  it("help accounts explains it, with its exit codes", () => {
    const r = run(["help", "accounts"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /CM_ACCOUNT_<LABEL>_PASSWORD/);
    assert.match(r.stdout, /Exit codes:\n {2}0 +done/);
    assert.doesNotMatch(r.stdout, /learned it/, "not learn's exit codes");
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
