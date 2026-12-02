<h1 align="center">Context Machines</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/contextmachines"><img alt="npm" src="https://img.shields.io/npm/v/contextmachines"></a>
  <a href="https://github.com/hughhellings/contextmachines/blob/main/LICENSE"><img alt="Apache-2.0 licence" src="https://img.shields.io/badge/licence-Apache--2.0-blue"></a>
  <a href="https://github.com/hughhellings/contextmachines/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/hughhellings/contextmachines/actions/workflows/ci.yml/badge.svg"></a>
</p>

<p align="center"><b>Ask any website how it works or how to do something. Get a proven answer or a step-by-step guide, checked on the live site.</b></p>

A real browser goes to the site and finds out. The AI finds the way; the browser and code check it. You get an answer only when the page's own words prove it, and a guide is called proven only when every step ran and was measured. When something can't be proven, it says so, and why.

![A terminal running npx contextmachines ask twice on a small notes site: "How much is the Pro plan?" gets ANSWER Pro: $6 a month, with the pricing page's own words that prove it, then "how to open the pricing page" gets a one-step guide, proven](https://raw.githubusercontent.com/hughhellings/contextmachines/main/.github/assets/ask-run.svg)

## Quick start

```bash
npx contextmachines
```

In a terminal, that is the first run. It asks for your site (a live one, staging or `localhost:3000`) and which AI to use, then **"What do you want to know or do on your site?"** Type a question or how to do something, or press Enter to take a suggestion under the box. You get the answer or the guide, with the report that proves it. In your app's folder it then offers to let your coding agent use it. [Your first 5 minutes →](https://github.com/hughhellings/contextmachines/blob/main/docs/first-5-minutes.md)

You need Node 22 or newer and an AI: a signed-in Claude Code or Codex (no key, it runs on your plan) or an API key ([Bring your own AI](https://github.com/hughhellings/contextmachines/blob/main/docs/reference.md#bring-your-own-ai)). The browser downloads once, after asking; in CI, run `npx playwright@1.61.0 install chromium` first.

## Ask

A question gets an answer, with the page's own words that prove it:

```bash
npx contextmachines ask "How much is the Pro plan?" --url https://yourapp.com
```

```
✓ ANSWER  Pro: £29 a month, or £290 a year.
  Seen   yourapp.com/pricing "£29 /month"
  Report contextmachines/runs/how-much-is-the-pro-plan/20261202-091500/report.html
  Next   npx contextmachines ask "How much is the Pro plan?" --url https://yourapp.com, to ask again
```

"How to …" gets a step-by-step guide:

```bash
npx contextmachines ask "how to invite a teammate" --url http://localhost:3000
```

Anything else is refused before anything runs. [Ask →](https://github.com/hughhellings/contextmachines/blob/main/docs/ask.md)

## Guides

`guide` writes a guide from the live site: Markdown and one HTML page, with a photo per step and the control to press highlighted.

```bash
npx contextmachines guide "how to invite a teammate" --url http://localhost:3000
```

Each guide is saved with its own test, so it can be checked again with no AI:

```bash
npx contextmachines guide check --all
```

Each one says still works, changed (a redraft waits for `guide accept`), or broken at step N. In CI, [the GitHub workflow](https://github.com/hughhellings/contextmachines/blob/main/examples/github-action/contextmachines-guides.yml) checks every guide after each deploy and fails the job when one is broken. [Guides →](https://github.com/hughhellings/contextmachines/blob/main/docs/guide.md)

## Proven, Walked, Not proven

Every answer and guide says how sure it is:

| Level | An answer | A guide |
| --- | --- | --- |
| **Proven** | `✓ ANSWER`: every quote was found on the page, beside what you asked about, and the answer is written from the page's own words | every step ran, its check was measured by the browser, and the end page was confirmed |
| **Walked** | | every step was done and measured, but the end page wasn't confirmed: look at the last photo |
| **Not proven** | `? NOT SURE`, with why. No answer is shown | a step failed, was blocked or judged only by an AI; it says where |

An AI's judgement alone is never proven. `ask` exits 0 for proven or walked and 4 for not proven, so a script can tell.

## For coding agents

`npx contextmachines mcp` is an MCP server, so Claude Code, Codex, Cursor or any MCP client can ask the site it is working on:

| Tool | What it does |
| --- | --- |
| `ask_site` | a question: the answer with the page's own words that prove it, or why not |
| `write_guide` | how to do something: a step-by-step guide, and whether it is proven, walked or not |
| `check_guide` | a guide, or `all`, checked again with no AI |

Add it to `.mcp.json`:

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

Or let the first run add it: in your app's folder it asks "Let your coding agent use this?" and lists every file before writing any. `npx contextmachines init --yes` does it without asking. [Coding agents and MCP](https://github.com/hughhellings/contextmachines/blob/main/docs/agents.md) has every tool.

## Safety

- **Signed out by default.** It signs in only with `--as` and a test account you set up, or, for `test` on your own local or test host, when the goal names a test account from contextmachines.config.json ([Accounts](https://github.com/hughhellings/contextmachines/blob/main/docs/accounts.md)).
- **It never presses what can't be undone.** It never pays, buys, sends, posts or deletes on a real site. A guide stops before that press and shows it highlighted, not pressed.
- **It never gets past a bot check.** At a CAPTCHA or bot wall it stops and says the site didn't let it in.
- **It masks personal data.** Guide photos mask email addresses, phone numbers and avatars. Values you pass by name are typed into the page, drawn as dots, and never sent to the AI or saved.
- **No telemetry and no account.** It connects only to the site, the AI you chose, a webhook you set, and the one-time browser download.

[docs/safety.md](https://github.com/hughhellings/contextmachines/blob/main/docs/safety.md) and [PRIVACY.md](https://github.com/hughhellings/contextmachines/blob/main/PRIVACY.md) have every rule.

## Keeping routes true with `test`

Under `ask` and `guide` is a browser tester that won't fake a pass. Say in plain words what should work, and the browser, not the AI, measures each check: PASS, FAIL, or NOT SURE when it can't tell.

```bash
npx contextmachines test "search for Alan Turing and check his article opens" --url https://en.wikipedia.org
```

A pass is saved and replays with no AI, so `npx contextmachines test` in CI keeps your app's routes working ([In CI](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md#in-ci)). On the 1.0.0 build, across 82 public sites and 60 goals run 3 times each, it gave 0 wrong PASS ([the cases](https://github.com/hughhellings/contextmachines/blob/main/cli/bench/public-sites/README.md)). [Testing →](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md)

## Commands

| Command | What it does |
| --- | --- |
| `npx contextmachines` | The first run (also `start`, or `init` in a terminal) |
| `npx contextmachines ask` | A proven answer, or a step-by-step guide ([docs/ask.md](https://github.com/hughhellings/contextmachines/blob/main/docs/ask.md)) |
| `npx contextmachines guide` | Writes a guide; `guide check` and `guide accept` keep it true ([docs/guide.md](https://github.com/hughhellings/contextmachines/blob/main/docs/guide.md)) |
| `npx contextmachines test` | Tests a site from one sentence, or replays your saved tests ([docs/test.md](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md)) |
| `npx contextmachines mcp` | The MCP server for coding agents ([docs/agents.md](https://github.com/hughhellings/contextmachines/blob/main/docs/agents.md)) |
| `npx contextmachines doctor` | Checks this machine is ready: Node, the browser, an AI and where results go |

`ui`, `learn`, `accounts` and `diff` are in the docs. `npx contextmachines help <command>` lists each command's options.

## Documentation

- [docs/first-5-minutes.md](https://github.com/hughhellings/contextmachines/blob/main/docs/first-5-minutes.md): the first run, then an answer and a guide on the example app
- [docs/ask.md](https://github.com/hughhellings/contextmachines/blob/main/docs/ask.md): asking a site: questions, how-tos, what it prints and its exit codes
- [docs/guide.md](https://github.com/hughhellings/contextmachines/blob/main/docs/guide.md): guides: what they hold, when they say proven, checking them again, CI
- [docs/agents.md](https://github.com/hughhellings/contextmachines/blob/main/docs/agents.md): coding agents, the skill and the MCP server
- [docs/test.md](https://github.com/hughhellings/contextmachines/blob/main/docs/test.md): testing in depth: saved tests, CI, how a test decides, the options
- [docs/accounts.md](https://github.com/hughhellings/contextmachines/blob/main/docs/accounts.md): signing in: test accounts, `--setup`, sign-in codes
- [docs/learn.md](https://github.com/hughhellings/contextmachines/blob/main/docs/learn.md): `learn` and `diff`: a fix list for your own app
- [docs/reference.md](https://github.com/hughhellings/contextmachines/blob/main/docs/reference.md): setup, bring your own AI, exit codes, the files it writes, the config file
- [docs/safety.md](https://github.com/hughhellings/contextmachines/blob/main/docs/safety.md): safety and privacy in full
- [The example invoicing app](https://github.com/hughhellings/contextmachines/blob/main/examples/invoice): a small app to try it on

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](https://github.com/hughhellings/contextmachines/blob/main/CONTRIBUTING.md) says how to build, test and send a change, and [CODE_OF_CONDUCT.md](https://github.com/hughhellings/contextmachines/blob/main/CODE_OF_CONDUCT.md) applies.

## Security

Report a vulnerability privately, as [SECURITY.md](https://github.com/hughhellings/contextmachines/blob/main/SECURITY.md) says. Please don't open a public issue for it.

## Status

1.0.0. Its options, exit codes, `--json` output and file formats change only in a new major version; [CHANGELOG.md](https://github.com/hughhellings/contextmachines/blob/main/CHANGELOG.md) says what each release does. The GitHub Actions' `@v1` tag follows 1.x.

Apache-2.0 [LICENSE](https://github.com/hughhellings/contextmachines/blob/main/LICENSE) and [NOTICE](https://github.com/hughhellings/contextmachines/blob/main/NOTICE). The licence covers the code, not the Context Machines name or logo. You may say your work uses or is based on Context Machines, but don't use the name or logo for your own product.
