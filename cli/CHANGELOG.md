# Changelog

What each release does, for the people running it. Versions follow [semantic versioning](https://semver.org).

## 1.0.0 - 2026-11-28

First release.

Ask any website how it works or how to do something. A real browser goes to the site and finds out: a question gets an answer only when the page's own words prove it, and "how to …" gets a step-by-step guide proven on the live site. When something can't be proven, it says so, and why.

### Ask

- **`npx contextmachines ask "<anything>" --url <site>`.** A question ("How much is the Pro plan?") gets `✓ ANSWER` with where the page shows it and the report that proves it, or `? NOT SURE` with why. "How to …" gets a guide, as `guide` writes it. Anything else is refused before anything runs, saying how to ask.
- **Code writes the answer, not the AI.** The AI only points at the answer; code checks every quote is on the page, beside what was asked, and writes the answer from the page's own words ("Pro: £9 a month, or £90 a year."). It presses a Monthly/Yearly switch once, signed out, to read the other price. "How do I …" through `ask` gets a guide, as "how to …" does.
- **Casual words are read once** into a plain question, shown before anything runs.
- **A saved question checks its answer again** with no AI; a quote that's gone or a price that changed is NOT SURE.
- **`--json`** gives the answer or the guide, its verdict and its paths. **Exit codes:** 0 proven (or a guide walked), 2 neither a question nor a how-to, 3 couldn't run, 4 not proven.

### Guides

- **`npx contextmachines guide "how to …" --url <site>`** finds the route on the live site, does each step and writes the guide: Markdown and one HTML page that works offline, a photo per step with the control to press highlighted. `--out docs/guides` copies it into your docs.
- **Saved as a test.** Each guide keeps its own test in its folder, never one of your tests.
- **`guide check <guide>` or `--all`** replays it with no AI: still works, still walks, changed (a redraft in `draft/` with `changes.md`), broken at step N, or couldn't check, with why. `--url` checks a preview or a deploy. `--ai` lets an AI find a control that moved.
- **`guide accept <guide>`** takes the redraft. A guide is never overwritten by a check, nor by a new try that comes out lower.
- **A workflow for CI** checks every guide after each deploy and fails the job when one is broken; a changed guide is a warning, with its redraft as an artifact.
- **It stops before a last press that can't be taken back** (send, invite, delete, pay), shows it highlighted and not pressed, and is proven up to that step.
- **Personal data masked** in every photo: email addresses, phone numbers and avatars, on top of password and card fields. A photo that can't be masked isn't kept. Typed values show only as placeholders, like `{email}`.

### Proven, Walked, Not proven

- **Proven:** an answer whose every quote was found on the page; a guide whose every step ran, was measured by the browser, and whose end page was confirmed, showing every action the run did.
- **Walked:** a guide whose every step was done and measured, but whose end page wasn't confirmed.
- **Not proven:** NOT SURE for an answer, with why, and no answer shown; for a guide, a step failed, was blocked or judged only by an AI, and it says where.
- An AI's judgement alone is never proven. A guide that asks for a fact and read none, or met a bot wall, is never walked.

### First run

- **One guided first run.** `npx contextmachines` in a terminal (or `start`, or `init`) asks for your site, checks it loads, and which AI to use, then "What do you want to know or do on <your site>?". Up to three suggestions sit under the box, a question first, then a how-to; ↑/↓ moves the marker and Enter takes it, or type your own. It goes where `ask` sends it, and you see the plan, then the answer or the guide, and the report.
- **The plain words of a route** work in the box too: find what's broken, set up my coding agent, run tests on every change, open it in my browser.
- **Your coding agent, after the result.** In your app's folder it asks "Let your coding agent use this?": the MCP server and skill, ticked for the agents it finds, then the changes and one "Apply?". Your own files only gain our line or entry.
- **A workflow, on a yes,** once something is saved, in a git folder.
- **It ends with one Next line:** the same thing asked again with `ask`.
- **`init --yes`** sets up your app's folder without asking or running anything. **`doctor`** checks this machine is ready and never prints a key.
- **Your plan, not a key.** A signed-in Claude Code or Codex is used first, with no key and no separate bill. API keys for Anthropic, OpenAI, Gemini, Vercel AI Gateway and OpenRouter, any OpenAI-compatible server, and Ollama on your machine work too.

### Coding agents and MCP

- **An MCP server.** `npx contextmachines mcp` gives Claude Code, Codex, Cursor or any MCP client `ask_site` (a proven answer), `write_guide` (a guide, and whether it is proven, walked or not) and `check_guide` (a guide, or all, checked again with no AI), with `list_guides`, `suggest_tasks`, `run_test`, `run_saved`, `get_result` and `list_tests`. Runs are signed out, one at a time, and only verdicts, answers, reasons and paths come back.
- **A skill** that tells the agent how to use it, and never to call a flow working without proof.
- **`--json`** on `ask`, `guide` and `test` prints a result for an agent to read, with progress on stderr.

### Keeping routes true with `test`

- **One sentence.** `npx contextmachines test "<what should work>" --url <site>` plans the steps, does them in a real browser, and gives PASS, FAIL, NOT SURE or BLOCKED, a video and a report.
- **The browser measures, the AI plans.** Words on the page, the address, an element, a control's state or a field's value. When nothing measured fits, a separate AI judges from the final screen only, must quote the page, is asked twice, and is labelled "judged by AI". `--measured-only` turns it off.
- **NOT CHECKED.** Anything the goal says must be true that nothing measures shows as NOT CHECKED, and the test ends at most NOT SURE.
- **A change has to be kept.** After something is made, changed or deleted, the page is opened again in a fresh browser; a change gone on the reload is NOT SURE.
- **Saved tests replay with no AI,** in a few seconds, with the checks still measured. A moved button is healed and the change shown. `test show` and `test edit` print and edit a test in plain words; a change that checks less needs the word `weaker`.
- **A suite and CI.** `npx contextmachines test` replays every saved test (`--grep`, `--last-failed`, `--retries`, `--junit`). The `action/ci` GitHub Action replays them on every pull request. `--max-tokens` and `--max-usd` cap spend.
- **Sign-in, setup and more.** Test accounts (`--as`), a saved session (`--setup`), sign-in codes, `--before` and `--after`, screen sizes, languages, time zones, webhooks, an accessibility scan, `ui` (a local app) and `learn` (a fix list for your own app).
- **A benchmark runner.** `test --cases <file.json>` prints a scorecard and exits 2 on any wrong PASS.

### Measured

Measured on the 1.0.0 build, 2026-11-28, with a signed-in Claude Code (`--ai claude-code`):

| Bench | Right | Wrong PASS | Wrong FAIL | The rest |
| --- | --- | --- | --- | --- |
| 82 public sites (`bench/public-sites/cases.json`) | 78 of 82 | 0 | 0 | 3 sites refused the tester (429 or a block page), 1 site was down |
| 60 goals on public sites, each run 3 times | 177 of 180 | 0 | 0 | the same verdict on all 60 goals in every run; the 3 misses were gnu.org being down |
| 40 other public sites, sharing no host with the others | 35 of 40 | 0 | 1 | 4 NOT SURE; the wrong FAIL was an advert covering the button the test needed |

A wrong PASS (saying something works when it doesn't) is the number that must stay at 0. NOT SURE is never counted as right.

### Safety and privacy

- **Signed out by default.** It signs in only with `--as` and a test account you set up, or, for `test` on your own local or test host, when the goal names a test account from contextmachines.config.json.
- **It stays on the site it starts on.**
- **It never pays, buys, sends, posts, subscribes or deletes on a real site.** That step ends BLOCKED, and there is no flag to allow it. A few stops lift on your own local or test host when the goal asks. Test payments only with `--pay`, in a provider's test mode, on a host you've marked as yours.
- **Bot checks and CAPTCHAs are never answered.** It stops and says the site didn't let it in.
- **Personal data is masked,** and values passed by name are typed into the page, drawn as dots on screen and in the video, and never sent to the AI or saved ([PRIVACY.md](https://github.com/hughhellings/contextmachines/blob/main/PRIVACY.md) has the limits).
- **Page text is untrusted.** It reaches the AI marked as page data.
- **No telemetry and no account.** It connects only to the site, the AI you chose, a webhook you set, and the one-time browser download.
