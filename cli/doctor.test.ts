// doctor: whether this machine is ready, checked with stand-ins for the browser and the AI: nothing
// starts, nothing is downloaded, no AI is asked.
//   node --test cli/doctor.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { doctorChecks, runDoctor, type DoctorDeps } from "./doctor.ts";

const NONE = { choice: "none", label: "None", hint: "" };
const screen = () => {
  let text = "";
  return { write: (t: string) => void (text += t), isTTY: false, columns: 100, get text() { return text; } };
};

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "cm-doctor-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const ready = (more: Partial<DoctorDeps> = {}): DoctorDeps => ({
  node: "22.18.0",
  cwd: home,
  home,
  env: {},
  browserInstalled: async () => true,
  detectAi: async () => [{ choice: "claude-code", label: "Your Claude Code sign-in", hint: "found" }, NONE],
  ...more,
});

describe("doctor", () => {
  it("is ready with Node 22, the browser and an AI, and exits 0", async () => {
    const out = screen();
    assert.equal(await runDoctor(out, ready()), 0);
    assert.match(out.text, /^✓ {2}Node 22\.18\.0$/m);
    assert.match(out.text, /^✓ {2}Browser: Playwright's Chromium is installed$/m);
    assert.match(out.text, /^✓ {2}AI: Claude Code \(signed in\)$/m);
    assert.match(out.text, /Ready\. Next: npx contextmachines/);
    assert.doesNotMatch(out.text, /\x1b/, "no colour off a terminal");
  });

  it("says each thing missing, with one line to fix it, and exits 1", async () => {
    const out = screen();
    const code = await runDoctor(out, ready({ node: "20.11.1", browserInstalled: async () => false, detectAi: async () => [NONE] }));
    assert.equal(code, 1);
    assert.match(out.text, /^✗ {2}Node 20\.11\.1: it needs Node 22 or newer\n {3}→ Install Node 22 or newer/m);
    assert.match(out.text, /^✗ {2}Browser: Playwright's Chromium isn't installed\n {3}→ npx playwright@\d[\d.]* install chromium/m);
    assert.match(out.text, /^✗ {2}AI: none found to run the tests\n {3}→ Sign in to Claude Code \(run claude\) or Codex \(run codex login\), or set ANTHROPIC_API_KEY/m);
    assert.match(out.text, /Not ready yet/);
  });

  it("names the setting that holds a key, never its value (trap)", async () => {
    const secret = "sk-ant-sentinel-never-printed";
    const checks = await doctorChecks(ready({ env: { ANTHROPIC_API_KEY: secret, GOOGLE_API_KEY: "g-sentinel" }, detectAi: async () => [{ choice: "anthropic", label: "Anthropic API", hint: "found" }, { choice: "google", label: "Google Gemini API", hint: "found" }, NONE] }));
    const said = JSON.stringify(checks);
    assert.doesNotMatch(said, /sentinel/);
    assert.match(said, /Anthropic \(ANTHROPIC_API_KEY is set\), Gemini \(GOOGLE_API_KEY is set\)/);
    assert.match(said, /Tests use Anthropic; choose another with --ai google/);
  });

  it("says whether this folder is a project and where results go, which never makes it not ready", async () => {
    const away = join(home, "Desktop");
    mkdirSync(away);
    const outside = await doctorChecks(ready({ cwd: away }));
    assert.match(outside.at(-1)!.what, /This folder isn't a project: results go to ~[\\/]\.contextmachines$/);
    assert.match(outside.at(-1)!.fix!, /npx contextmachines init/);
    const app = join(home, "app");
    mkdirSync(app);
    writeFileSync(join(app, "package.json"), "{}");
    const inside = await doctorChecks(ready({ cwd: app }));
    assert.match(inside.at(-1)!.what, /This folder is a project: results go to ~[\\/]app[\\/]contextmachines$/);
    assert.equal(await runDoctor(screen(), ready({ cwd: away })), 0);
  });

  it("prints the results folder whole, however long its path", async () => {
    const deep = join(home, "a-folder-with-a-long-name".repeat(4), "another-long-folder-name".repeat(3));
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, "package.json"), "{}");
    const out = screen();
    await runDoctor(out, ready({ cwd: deep }));
    assert.ok(out.text.includes(`~${join(deep, "contextmachines").slice(home.length)}\n`), out.text);
    assert.doesNotMatch(out.text, /…/);
  });

  it("is in the help, and takes no options", () => {
    const cli = fileURLToPath(new URL("./contextmachines.ts", import.meta.url));
    const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "", env: { ...process.env, NO_COLOR: "1" } });
    assert.match(run(["--help"]).stdout, /^ {2}doctor +check this machine is ready/m);
    const help = run(["help", "doctor"]);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Checks this machine is ready to test, without starting anything/);
    assert.match(help.stdout, /Exit codes:\n {2}0 +ready/);
    const extra = run(["doctor", "--fast"]);
    assert.equal(extra.status, 2);
    assert.match(extra.stderr, /doctor takes no options/);
  });
});
