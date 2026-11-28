# Changelog

What each release does, for the people running it. Versions follow [semantic versioning](https://semver.org).

## 1.0.0 - 2026-11-28

First release.

Say in plain words what should work. A real browser does it, step by step. The browser, not the AI, measures each check and says PASS or FAIL; when it can't tell, it says NOT SURE, and when something stands in the way, BLOCKED with what to do.

### Measured

Measured on the 1.0.0 build, 2026-11-28, with a signed-in Claude Code (`--ai claude-code`):

| Bench | Right | Wrong PASS | Wrong FAIL | The rest |
| --- | --- | --- | --- | --- |
| 82 public sites (`bench/public-sites/cases.json`) | 78 of 82 | 0 | 0 | 3 sites refused the tester (429 or a block page), 1 site was down |
| 60 goals on public sites, each run 3 times | 177 of 180 | 0 | 0 | the same verdict on all 60 goals in every run; the 3 misses were gnu.org being down |
| 40 other public sites, sharing no host with the others | 35 of 40 | 0 | 1 | 4 NOT SURE; the wrong FAIL was an advert covering the button the test needed |

A wrong PASS (saying something works when it doesn't) is the number that must stay at 0. When the tester can't tell, it says NOT SURE rather than guess, and NOT SURE is never counted as right.

### Start here

- **A guided setup.** `npx contextmachines init` asks for your site and which AI runs the tests, suggests a few things a visitor can do there, and runs the ones you pick. Each one that passes is saved. Last, one yes sets the project up for your coding agent. `npx contextmachines start` (or plain `npx contextmachines`) is the same without that step.
- **Write your own test there.** The last line of the list takes up to five goals in your own words.
- **A workflow, on a yes.** Once a test is saved, in a git folder, it offers to add `.github/workflows/contextmachines.yml`.
- **`doctor`** checks this machine is ready (Node, the browser, an AI, where results go), with the one thing to do for anything missing. It never prints a key.
- **`init --yes`** sets up your app's folder without asking or running tests: the address, the AI, and your coding agents. Without `--yes` off a terminal, it says to add it.
- **Your plan, not a key.** A signed-in Claude Code or Codex is used first, with no key and no separate bill: it runs on your plan. API keys for Anthropic, OpenAI, Gemini, Vercel AI Gateway and OpenRouter, any OpenAI-compatible server, and Ollama on your machine work too.
- **The first run just works.** `test`, `ui`, `learn` and `accounts setup` offer the one-time browser download at a terminal.
- **Short help.** `npx contextmachines --help` fits on one screen; `help <command>` has each command's options and exit codes.

### Testing

- **One sentence.** `npx contextmachines test "<what should work>" --url <site>` plans the steps, does them in a real browser, and gives a verdict, a video and a report.
- **A URL alone.** `test --url <site>` suggests 5 to 10 tasks a signed-out visitor would do, and you tick the ones to run. `--pick` and `--all` do the same in a pipe.
- **`--explore`** runs every suggested task on one budget and writes one page for the site.
- **The test in plain words.** Before the first action it prints "This test passes when", then each step as `Do:` and `Passes when:`, each check tagged `[measured]` or `[judged by AI]`. Enter runs it, `e` edits it, `q` quits. After the run it prints again, ticked or crossed.
- **`test show` and `test edit`.** Print a saved test in those words, or edit them in `$EDITOR` and save them back, read by code with no AI.
- **A change that checks less needs the word `weaker`.** Cutting a quote, a number or a check is kept only when you type `weaker`, and every report then says "check loosened by person". The AI can never loosen a check you kept.
- **Stable ids.** Each test has an id that never changes. `test <id>` runs it, whatever its file is called, and `--file` rewords its goal while keeping its steps and checks.
- **Saved tests replay with no AI,** in a few seconds, with the checks still measured. A renamed or moved button is healed: the AI is asked about that step only, and the change is shown.
- **A suite.** `npx contextmachines test` replays every saved test. `--grep`, `--last-failed`, `--retries` (a pass on a retry is FLAKY) and `--junit` pick and report them.
- **Setup and clean-up.** `--before` and `--after`, in words or as one request to your app's own server, saved with the test.
- **Sign-in.** Test accounts (`--as`), a session saved once (`--setup`), authenticator codes, a local mail catcher, and a by-hand sign-in window for codes a run can't read.
- **The app.** `npx contextmachines ui` opens a local app to write, run and review tests, with projects, runs, issues, accounts and settings. It listens on 127.0.0.1 only.
- **Screen sizes, languages and time zones.** `--viewport`, `--phone`, `--locale` and `--timezone`.
- **Results to a webhook.** `--notify` posts to Slack, Discord or any JSON webhook when a test didn't pass.
- **An accessibility scan** on every page a run reaches, eight measured rules. It never changes a verdict.
- **A benchmark runner.** `test --cases <file.json>` runs every case in a file and prints a scorecard: right, wrong PASS, wrong FAIL, not sure, blocked. Two cases never run on one host at once; `--host-at-once` (1 to 8) allows more. It exits 2 on any wrong PASS.

### Honest results

- **The browser measures, the AI plans.** Words on the page, the address, the title, an element, a count, a control's state or a field's value. The AI never decides a measured check.
- **Judged checks are labelled.** When nothing measured fits, a separate AI sees only the final screen. Its "holds" must quote the page, and the result says "judged by AI" everywhere. `--measured-only` turns it off.
- **The judge is asked twice.** A judgement counts only when both answers agree; otherwise NOT SURE.
- **A judge's "fails" counts as a FAIL only when it quotes the page.**
- **NOT CHECKED.** Each thing the goal says must be true is tied to a measured check. One that nothing measures shows as NOT CHECKED, and the test ends at most NOT SURE.
- **Whole-list claims** ("the cheapest", "the newest", "more than any other") are measured like "every": one item being shown proves nothing.
- **Every-item checks on a long list** are measured item by item.
- **What the page really shows is read:** text inside shadow roots, a table named only by the page title, units spelt another way, and caption rows.
- **Same-site frames.** Text in a same-site frame leaves an outcome unmeasured, never counted against it.
- **Numbers are matched whole,** so "2.7" is never found in "2.7.18". A price limit works with no currency sign.
- **Lists are read where the goal means them,** outside menus, side panels and footers unless the goal says so.
- **Redirects.** A page that redirects by script gets the same verdict whether the check is its address or its heading.
- **A change has to be kept.** After something is made, changed or deleted, the page is opened again in a fresh browser. A change sent to a server and gone on the reload is NOT SURE, never a pass.
- **BLOCKED, not FAIL, when the site refuses.** A step's own page answering 403 or 429, or a consent wall it couldn't answer "no" to, ends BLOCKED. That says nothing about the site working.
- **Checks that prove nothing are sent back.** A check that already holds on the start page, or repeats words the step typed, is flagged.
- **Made-up values are said.** A value that isn't in your goal, steps or a `--var` is marked "made-up". A password, a code or card details are never made up.

### Coding agents and MCP

- **An MCP server.** `npx contextmachines mcp` gives Claude Code, Codex, Cursor or any MCP client five tools: `suggest_tasks`, `run_test`, `run_saved`, `get_result` and `list_tests`. Tests run signed out, one at a time, and only verdicts, reasons and paths come back.
- **`init` sets it up** for Claude Code, Cursor and Codex, with a skill file that tells the agent how to test and never to call a flow working without a PASS.
- **`--json`** prints a result for an agent to read, with progress on stderr.
- **`learn`** walks your own app like a new user and writes `FIX.md`: problems it proved, and predictions marked as such, each with a file and line where it can find one. It answers saves in the browser.
- **`diff`** compares two `learn` runs: what a change did to the product.
- **Tests in code.** `contextmachines/sdk` mixes your own Playwright steps with agent steps, with the same checks and safety stops.

### CI

- **`action/ci`** replays saved tests on every pull request or preview, with no AI for a replay. It writes JUnit and the job summary, keeps one comment up to date and sets a commit status.
- **`action`** learns the app before and after a pull request and keeps one comment saying what changed.
- **Any other CI:** `npx contextmachines test --ai none --junit results.xml`.
- **A spend cap.** `--max-tokens` and `--max-usd`. In CI, an AI billed per token with no cap is refused before the run starts.
- **Exit codes** a pipeline can gate on: 0 pass, 1 fail, 3 couldn't run, 4 blocked or not sure.

### Safety and privacy

- **It stays on the site it starts on.**
- **It never pays, buys, sends, posts, subscribes or deletes on a real site.** That step ends BLOCKED, and there is no flag to allow it. A few stops lift on your own local or test host when the goal asks.
- **Test payments only with `--pay`,** in a provider's test mode, on a host you've marked as yours.
- **Bot checks and CAPTCHAs are never answered.** The test ends BLOCKED.
- **Secrets stay hidden.** Values passed by name are typed into the page, drawn as dots on screen and in the video, and never sent to the AI or saved ([PRIVACY.md](https://github.com/hughhellings/contextmachines/blob/main/PRIVACY.md) has the limits).
- **Page text is untrusted.** It reaches the AI marked as page data, and a page that talks to the judge is never believed.
- **No telemetry and no account.** It connects only to the site, the AI you chose, a webhook you set, and the one-time browser download.
