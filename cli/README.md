<h1 align="center">Context Machines</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/contextmachines"><img alt="npm" src="https://img.shields.io/npm/v/contextmachines"></a>
  <a href="https://github.com/hughhellings/contextmachines/blob/main/LICENSE"><img alt="Apache-2.0 licence" src="https://img.shields.io/badge/licence-Apache--2.0-blue"></a>
  <a href="https://github.com/hughhellings/contextmachines/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/hughhellings/contextmachines/actions/workflows/ci.yml/badge.svg"></a>
</p>

<p align="center"><b>The browser tester that won't fake a pass.</b></p>

You say in plain words what should work, and a real browser does it, step by step. The browser, not the AI, measures each check and says PASS or FAIL. When it can't tell, it says NOT SURE.

![A terminal running npx contextmachines test on the example invoicing app with one sentence: the test in plain words, "This test passes when" with its one measured check, one step ticked, then PASS, measured by the browser](https://raw.githubusercontent.com/hughhellings/contextmachines/main/.github/assets/test-run.svg)

## Quick start

New here? [Your first 5 minutes →](https://github.com/hughhellings/contextmachines/blob/main/docs/first-5-minutes.md)

```bash
npx contextmachines init
```

Run it in your app's folder. It asks for your site and which AI runs the tests, suggests a few things a visitor can do there, and runs the ones you pick: PASS or FAIL for each, with a video and a report. A test that passes is saved, and the next run replays it with no AI. Last, one yes sets the project up for your coding agent: the MCP server, the skill and a line in `AGENTS.md`. Your own files keep what they hold.

Or test one thing, in one sentence:

```bash
npx contextmachines test "search for Alan Turing and check his article opens" --url https://en.wikipedia.org
```

It works the same on your own app (`--url localhost:3000`). You need Node 22 or newer and an AI: a signed-in Claude Code or Codex (no key, it runs on your plan) or an API key ([Bring your own AI](https://github.com/hughhellings/contextmachines/blob/main/docs/reference.md#bring-your-own-ai)). The browser downloads once, after asking.

## Set up with your coding agent

Paste this into Claude Code, Codex, Cursor or any coding agent working in your app's folder:

```text
Set up Context Machines in this project and get one browser test passing.
1. Run: npx contextmachines init --yes --url <the address this app runs at>
2. Choose the one thing a visitor most needs to do here. Test it in one sentence:
   npx contextmachines test "<what a visitor does, and what they should then see>" --url <the same address>
3. If it can't run because of setup (the app isn't running, no browser, no AI), fix that and run it again until it passes.
   If it fails because the app is broken, stop and tell me. Never weaken the test to make it pass.
4. Tell me the verdict and where the report is.
```

## Why trust it

Measured on the 1.0.0 build, 2026-11-28, with a signed-in Claude Code (`--ai claude-code`):

| Bench | Right | Wrong PASS | Wrong FAIL | The rest |
| --- | --- | --- | --- | --- |
| 82 public sites (`bench/public-sites/cases.json`) | 78 of 82 | 0 | 0 | 3 sites refused the tester (429 or a block page), 1 site was down |
| 60 goals on public sites, each run 3 times | 177 of 180 | 0 | 0 | the same verdict on all 60 goals in every run; the 3 misses were gnu.org being down |
| 40 other public sites, sharing no host with the others | 35 of 40 | 0 | 1 | 4 NOT SURE; the wrong FAIL was an advert covering the button the test needed |

A wrong PASS (saying something works when it doesn't) is the number that must stay at 0. When the tester can't tell, it says NOT SURE rather than guess, and NOT SURE is never counted as right.

To run the 82-site bench yourself, from a clone of this repository:

```bash
npx contextmachines test --cases cli/bench/public-sites/cases.json --ai claude-code
```

Every case and its expected answer is in [cli/bench/public-sites](https://github.com/hughhellings/contextmachines/blob/main/cli/bench/public-sites/README.md). A case takes about 30 seconds. It exits 2 if any case was a wrong PASS. [Measure the tester](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md#measure-the-tester) says how to write a set for your own site.

How it decides:

- A step passes only when its check holds, measured by the browser: words on the page, the address, an element, a control's state or what a field holds.
- When nothing measured fits, a separate AI judges from the final screen only. It must quote the page, it is asked twice, and the result says "judged by AI". `--measured-only` turns that off.
- Anything the goal says must be true that nothing measures shows as NOT CHECKED, and the test ends at most NOT SURE.

[How a test decides](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md#how-a-test-decides) has the details.

## Use it from your coding agent

`npx contextmachines mcp` is an MCP server, so Claude Code, Codex, Cursor or any MCP client can test the site it is working on and read the verdict. Add it to `.mcp.json`:

```json
{
  "mcpServers": {
    "contextmachines": {
      "command": "npx",
      "args": ["-y", "contextmachines", "mcp"]
    }
  }
}
```

Or run `npx contextmachines init`: its last question adds the server for Claude Code (and Cursor or Codex where their folder is there), and a skill that tells them how to test with it. It lists every file before writing any. `init --yes` does the same without asking or running tests. [Coding agents and MCP](https://github.com/hughhellings/contextmachines/blob/main/docs/agents.md) has the tools and what the server allows.

## Run it in CI

Commit `contextmachines/tests/`. The `action/ci` GitHub Action replays them with no AI, keeps one comment on the pull request and fails the job unless every test passed:

```yaml
      - uses: actions/checkout@v4
      - uses: hughhellings/contextmachines/action/ci@v1
        with:
          url: https://pr-${{ github.event.number }}.preview.yourapp.com   # optional: run every saved test on this address
```

In any other CI: `npx playwright@1.61.0 install chromium`, then `npx contextmachines test --ai none --junit results.xml`. [In CI](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md#in-ci) and [action/ci/README.md](https://github.com/hughhellings/contextmachines/blob/main/action/ci/README.md) have the rest.

## What's included

| Command | What it does |
| --- | --- |
| `npx contextmachines test` | Tests a site from one sentence, suggests tasks from a URL, or replays your saved tests ([docs/test.md](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md)) |
| `npx contextmachines ui` | A local app to write, run and review tests, with the live browser beside the steps ([The web view](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md#the-web-view)) |
| `npx contextmachines learn` | Walks your own app like a new user and writes a fix list for your coding agent, each item with a file and line ([docs/learn.md](https://github.com/hughhellings/contextmachines/blob/main/docs/learn.md)) |
| `npx contextmachines doctor` | Checks this machine is ready: Node, the browser, an AI and where results go |
| `npx contextmachines init` | The guided setup: your site, your first tests, then your coding agent (`--yes` sets up the folder alone, without asking) |
| `npx contextmachines start` | The guided start alone, without the setup at the end (also what plain `npx contextmachines` opens at a terminal) |

`mcp`, `accounts` and `diff` are in the docs. `npx contextmachines help <command>` lists each command's options; [the test options](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md#options) are all in one table.

## Documentation

- [docs/first-5-minutes.md](https://github.com/hughhellings/contextmachines/blob/main/docs/first-5-minutes.md): your first 5 minutes: one test on the example app, a PASS, a FAIL, and what to do next
- [docs/test.md](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md): testing in depth: the guided start, suggested tasks, saved tests, CI, how a test decides, what it will never do, the options, and its limits
- [docs/accounts.md](https://github.com/hughhellings/contextmachines/blob/main/docs/accounts.md): signing in: `--setup`, test accounts, sites behind a firewall, sign-in codes
- [docs/agents.md](https://github.com/hughhellings/contextmachines/blob/main/docs/agents.md): coding agents, the skill and the MCP server
- [docs/learn.md](https://github.com/hughhellings/contextmachines/blob/main/docs/learn.md): `learn` and `diff`: the fix list, behind a sign-in, the pull request Action, how it stays read-only
- [docs/reference.md](https://github.com/hughhellings/contextmachines/blob/main/docs/reference.md): setting up a project, bring your own AI, exit codes, the files it writes, the saved-test format, the config file and environment variables
- [docs/safety.md](https://github.com/hughhellings/contextmachines/blob/main/docs/safety.md): safety and privacy in full
- [cli/sdk/README.md](https://github.com/hughhellings/contextmachines/blob/main/cli/sdk/README.md): tests in code, mixing your own Playwright steps with agent steps
- [action/README.md](https://github.com/hughhellings/contextmachines/blob/main/action/README.md) and [action/ci/README.md](https://github.com/hughhellings/contextmachines/blob/main/action/ci/README.md): the GitHub Actions
- [The example invoicing app](https://github.com/hughhellings/contextmachines/blob/main/examples/invoice): a small app to try it on

## Safety and privacy

- `test` stays on the site it starts on, and never pays, buys, sends, posts or deletes on a real site: that step ends BLOCKED. It never tries to get past a bot check or CAPTCHA.
- Values you pass by name (`--var`, a test account's) are typed into the page, drawn as dots on screen and in the video, and never sent to the AI or saved ([PRIVACY.md](https://github.com/hughhellings/contextmachines/blob/main/PRIVACY.md) has the limits).
- No telemetry and no account. It connects only to the site, the AI you chose (none with `--ai none`), a webhook you set, and the one-time browser download.

[docs/safety.md](https://github.com/hughhellings/contextmachines/blob/main/docs/safety.md), [What it will never do](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md#what-it-will-never-do) and [PRIVACY.md](https://github.com/hughhellings/contextmachines/blob/main/PRIVACY.md) have every rule.

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](https://github.com/hughhellings/contextmachines/blob/main/CONTRIBUTING.md) says how to build, test and send a change, and [CODE_OF_CONDUCT.md](https://github.com/hughhellings/contextmachines/blob/main/CODE_OF_CONDUCT.md) applies.

## Security

Report a vulnerability privately, as [SECURITY.md](https://github.com/hughhellings/contextmachines/blob/main/SECURITY.md) says. Please don't open a public issue for it.

## Status

1.0.0. Its options, exit codes, `--json` output and file formats change only in a new major version; [CHANGELOG.md](https://github.com/hughhellings/contextmachines/blob/main/CHANGELOG.md) says what each release does. The GitHub Actions' `@v1` tag follows 1.x.

Apache-2.0 [LICENSE](https://github.com/hughhellings/contextmachines/blob/main/LICENSE) and [NOTICE](https://github.com/hughhellings/contextmachines/blob/main/NOTICE). The licence covers the code, not the Context Machines name or logo. You may say your work uses or is based on Context Machines, but don't use the name or logo for your own product.
