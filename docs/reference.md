# Reference

- [What `test` writes](#what-test-writes)
- [Saved-test format](#saved-test-format)
- [Where a new user might get stuck](#where-a-new-user-might-get-stuck)
- [Accessibility checks](#accessibility-checks)
- [The config file](#the-config-file)
- [Environment variables](#environment-variables)
- [Set up a project](#set-up-a-project)
- [Bring your own AI](#bring-your-own-ai)
- [Exit codes](#exit-codes)

What `learn` writes is in [docs/learn.md](learn.md#what-it-writes). [Exit codes](#exit-codes) are below.

## What `test` writes

Everything goes to `--out`. With no `--out`, that is `./contextmachines` inside a project (this folder or one above it has a `package.json`, a `.git`, a `contextmachines.config.json` or a `contextmachines/` folder), in CI, or in a folder outside your home folder. Anywhere else it is `~/.contextmachines`, so trying a public site from the Desktop leaves no stray folder:

| Path | What's in it |
| --- | --- |
| `runs/<goal>/<time>/report.html` | the page to read: the verdict, each step with what was done, its time, a photo, and a button that jumps the video to it |
| `runs/<goal>/<time>/run.webm`, `step-N.jpg` | the video of the run and a photo at each step's end; every box a stored value (a `--var`, an account's) is typed into shows dots (a card covers the page instead where that can't be made sure of, or where the page's own words may show a password or code). A run that signed in as an account just before also keeps `sign-in.webm`, the sign-in's own video, its boxes as dots |
| `runs/<goal>/<time>/result.json` | the same as `report.html`, as data |
| `runs/<goal>/latest` | the newest run; earlier runs stay, so a failing run can be compared with the last good one |
| `tests/<host>/<goal>.json` | the saved test, after a PASS: one per goal and host (with its port, as `localhost-3000`), so staging and production don't overwrite each other. `learn` writes starters here too, marked `"draft": true` until their first pass; a suggested task's test is marked `"visitor": true`, so it replays signed out with the consent wall answered "no" |
| `runs/suggested-<host>.json` | the tasks last suggested for a site, so `--pick` and `--all` run the numbers that were printed (kept for a day) |
| `runs/<host>-explore-<time>/index.html`, `explore.json` | `--explore`'s page for the whole site, linking each task's report |
| `.auth/<host>.json` | the saved session from `--setup`: a live sign-in, owner-only and git-ignored |
| `.auth/<host>.setup.json` | the sign-in's steps, with `--var` values as `{name}`, to replay the next `--setup` |
| `.auth/<host>@<label>.json`, `.auth/<host>@<label>.setup.json` | a test account's session and its sign-in steps (owner-only) |
| `.auth/owned.json`, `.auth/created.jsonl`, `.auth/secrets.json` | the hosts you've marked as yours on this machine, the accounts sign-up tests made, and (where there's no Keychain) the stored secrets: owner-only, git-ignored |
| `.auth/signin-ok.json` | the hosts where you said you sign in with your own account (doesn't make them yours): owner-only, git-ignored |

## Saved-test format

A saved test is plain JSON you can edit. Each step has its words, its check, and the actions that did it, with each element found by role and name (`--var` values stay `{name}`):

```json
{
  "version": 1,
  "goal": "open the docs and search for locator",
  "url": "https://playwright.dev/",
  "steps": [
    {
      "title": "Open the docs",
      "intent": "Click the Docs link in the header",
      "check": { "kind": "url_contains", "text": "/docs" },
      "actions": [{ "type": "click", "target": { "role": "link", "name": "Docs", "nth": 0 } }]
    }
  ]
}
```

**Checks:**

| Check | Holds when |
| --- | --- |
| `text_visible {text}` | the words are on the page (with `"inView": true`, inside the window) |
| `url_contains {text}` | the address has them |
| `element_visible {role, name}` | that element shows (with `count`, exactly that many of them) |
| `element_state {role, name, state}` | that control is `checked`, `unchecked`, `selected`, `pressed`, `expanded`, `collapsed`, `disabled` or `enabled`, read from the page |
| `field_value {role, name, value}` | that field (a `textbox`, `combobox`, `spinbutton` or `searchbox`) holds the value, case and spaces aside |
| `text_formatted {text, format}` | exactly those words are `bold`, `italic`, `underline` or `strikethrough` |
| `title_contains {text}` | the page's title has them |
| `video_playing` | the page's main video's time moves on and it isn't paused |
| `video_paused` | it has played and its time stands still |
| `download_contains {text}` | a file this run downloaded holds the words (a CSV, JSON, text or PDF file) |
| `password_gone` | a sign-in's form has gone (an old saved sign-in that ends with it is read as `signed_in`) |
| `signed_in {text?, url?, left?}` | a sign-in really finished: no password or code field, no "check your email" or "wrong password", and the account's own signed-in words or address |
| `judged {claim}` | an AI that sees only the final screen says the claim holds ([How a test decides](test.md#how-a-test-decides)) |
| `none` | a step on the way |

**Actions:**

| Action | What it does |
| --- | --- |
| `click`, `dblclick`, `rightclick` | with a `target`; `mods` lists keys held for it (`Shift`, `Control`, `Alt`, `Meta`, `ControlOrMeta`) |
| `hover` | with a `target` |
| `long_press {ms}` | presses a `target` and holds it |
| `check`, `uncheck` | ticks or clears a `target` |
| `fill`, `select` | with a `target` and a `value` |
| `type {value}` | typed into what has focus, with the field as `into` when it could be named |
| `press {key}` | Enter, Escape, Tab, the arrows and the like, and the search shortcuts `Control+K`, `Meta+K` and `/` |
| `slide {value}` | sets a slider `target` to a number |
| `upload {value}` | gives a file field `target` a file ([which files](test.md#what-it-cant-do-yet)) |
| `download` | presses a `target` and keeps the file it downloads (a local or test address only) |
| `drag` | drags a `target` (or the words in `from`) onto `to` (or the words in `onto`) |
| `drag_at {value}` | drags a `target` by `"x,y"` pixels |
| `scroll {direction}` | scrolls the page, or the box in `target` |
| `scroll_to {text}` | scrolls until the words show, in the page or the list in `target` |
| `navigate {url}` | goes to an address; one on the test's own site is saved as a path |
| `back` | goes back a page |
| `switch_tab {value}` | goes to another open tab, by its number |
| `click_at {x, y, name}` | presses a point of the screen, only where the same words are at the same screen size (`vw`, `vh`); `press` makes it a `right` or `double` click or a `drag` by `by` |
| `wait {ms}` | waits |

**Targets.**

- A plain clickable row with no role (a search result, a language in a menu) is a target of role `item`, found by its words.
- A test saved now has `"rules": 2`: its targets may also keep how many matched (`of`), a test id, a link's address or its words, what an item is in (`within`) and the same-site embedded page it is in (`frame`).
- On replay a target that more or fewer elements now match is never clicked by its place alone: it is healed (and flagged) or the step is not sure.
- A test with no `rules` replays exactly as before, and one made by a newer version is refused.

Other keys a saved test may have: `"draft": true` for a starter from `learn`, or a test that hasn't passed yet, until its first pass (a draft the tester kept after a NOT SURE or FAIL also has `"pendingFrom"`, the place of its first step that didn't pass), `"visitor": true` for a suggested task's test (it replays signed out with the consent wall answered "no"), and `"before"` and `"after"` for [a setup and a clean-up](test.md#setup-and-clean-up).

Keys for [reading and editing a test](test.md#read-and-edit-a-test):

- `"id"`: the test's own id, eight lower-case hex characters, made when it is first saved and kept on every replay, heal, edit and rename. `test <id>` runs it. Two files with the same id (a file copied whole) are refused until you name one.
- `"goalCard"`: what the goal says must be true, read from its words: the "This test passes when" lines. Read again when the goal, the host or the card rules change.
- `"checksBy": "person"` and `"checksHash"`: a person kept or edited the checks. A re-plan never goes over them, and a run never saves them looser.
- `"loosened": true`: a person kept a change that checks less (typed `weaker`, or `--accept-weaker`). Every report says "check loosened by person".
- `"answer"`: a question's answer as it was proven when saved (`text`, `quotes` with where each was seen, `subject`, and `period` for a price). A replay checks every quote again on the page, and never shows it unchecked.

You can edit the JSON by hand, but `test edit` is easier: it shows the same test in plain words and checks your change the same way.

## Where a new user might get stuck

Each run notes what it met on the way, as the browser measured it:

- a pop-up it had to close (a cookie banner, a dialog, a browser alert);
- a step that took more than 3 things to do (filling in one form and sending it is one) or a second try;
- a control with no accessible name it had to use;
- a validation error the page showed;
- a step that waited more than 5 seconds on the page.

They're in `report.html` under "Where a new user might get stuck", in `result.json` as `friction`, and counted in one dim line in the terminal (`2 places a user might get stuck → report`). Waiting for a saved element that has gone, or for a check that never held, is the test's own wait and isn't counted as the page being slow. Facts only: no AI is asked about them.

## Accessibility checks

Each run also checks every page of the site it reaches (the page it starts on and each page a step ends on, once per address and at most 20 a run) against eight rules, measured by the browser with no AI and no extra library.

| Rule | WCAG |
| --- | --- |
| A control with no name, confirmed against Chromium's own accessibility tree | 4.1.2 |
| An image with no text alternative | 1.1.1 |
| A page with no language set | 3.1.1 |
| A form field with no label | 1.3.1, 3.3.2 |
| A field labelled only by its placeholder | 1.3.1, 3.3.2 |
| A page with no main heading, or a skipped heading level | 1.3.1 |
| An id on show more than once | a best practice: WCAG 2.2 removed 4.1.1 |
| A target smaller than 24 by 24 pixels with too little room around it | 2.5.8 |

**What it leaves out on purpose:**

- hidden and `aria-hidden` elements;
- decorative images (`alt=""`) and images under 2x2 pixels;
- ids inside an SVG's `<defs>`;
- visually hidden controls of 2 pixels or less (a "Skip to content" link until it has focus);
- links inside a sentence of text and small controls with room around them (2.5.8's inline and spacing exceptions);
- checkboxes, radios and text fields the page hasn't sized (2.5.8's browser-size exception).

**How it runs.** It only reads: it never clicks, focuses or scrolls, and takes a few milliseconds a page (at most 1.5 seconds and 5,000 elements; a page cut short is said). Embedded pages and other sites aren't scanned. At most 10 of one kind are listed per page, and the rest are counted.

**Where the results are:** in `report.html` under "Accessibility" (each kind with its WCAG reference and why it matters), in `result.json` as `accessibility`, in the web view, on `--explore`'s page for the whole site, in the MCP result, and in one dim line in the terminal (`Accessibility: 7 issues on 2 pages (see the report)`).

It is a quick check of eight common problems, not a full audit, and it never changes a test's verdict.

## The config file

`npx contextmachines init` saves your answers in `contextmachines.config.json`:

```json
{ "url": "http://localhost:3000", "ai": "claude-code", "readCode": true }
```

It holds no key or password, so it's safe to commit. `learn` uses it for whatever you don't type (an address or `--ai` on the command line wins), and `test` starts at its `url` when you give none.

| Key | What it does |
| --- | --- |
| `url` | The app's address |
| `ai` | Which AI to use, as `--ai` |
| `model` | The AI's model, as `--model`: for Codex, a model your plan has |
| `readCode` | Whether `learn` may have your AI read your code at a sign-in |
| `app` | The app's folder, when it isn't the one `init` ran in: where `learn` reads code from |
| `identity` | A name for your app (letters, digits, `.`, `_`, `-`), like `"shop"`: new tests are filed under `tests/shop/`, and with `--url` they replay, heal and save on any address of that app (a preview), not only their own |
| `reloadCheck` | `false` for a site that keeps nothing across reloads ([A change has to be kept](test.md#a-change-has-to-be-kept)) |
| `tools` | Requests to your app's own server that a test's setup or clean-up may make, each with a `name`, `method` and `path` (and optionally a `description`, a JSON `body` and the `site` it is for), like `{ "name": "seed_invoices", "method": "POST", "path": "/api/test/seed" }` |
| `accounts`, `sites`, `environments` | Test accounts, what a site's owner issued for it, and your deployments ([Accounts and sign-in](accounts.md#test-accounts)) |

`init --yes --url <address>` takes the defaults without asking, for scripts.

## Environment variables

| Variable | What it does |
| --- | --- |
| `CM_VAR_<NAME>` | A value to type as `{name}`, as `--var` (`CM_VAR_PASSWORD` is `{password}`) |
| `CM_ACCOUNT_<LABEL>_PASSWORD`, `_USERNAME`, `_TOTP` | A test account's values, in CI |
| `CM_SITE_VERCEL_BYPASS`, `CM_SITE_CF_ID`, `CM_SITE_CF_SECRET`, `CM_SITE_BASIC_USERNAME`, `CM_SITE_BASIC_PASSWORD`, `CM_SITE_HEADER`, `CM_SITE_CLERK_SECRET_KEY` | [What a site's owner issued for it](accounts.md#your-own-site-behind-a-firewall-or-bot-check) |
| `CM_NOTIFY_WEBHOOK` | Where to post a saved-test run's results, as `--notify` |
| `CONTEXTMACHINES_MAX_TOKENS`, `CONTEXTMACHINES_MAX_USD` | The most the AI may take in a run, as `--max-tokens` and `--max-usd` |
| `CONTEXTMACHINES_UNATTENDED=1` | Run as in CI or a schedule (as `CI` does): an AI billed per token then needs a cap |
| `CONTEXTMACHINES_DEBUG=1` | Print the full error when something unexpected stops it |
| `CONTEXTMACHINES_NO_PROMPT=1` | No menu at the end of `learn`, as `--no-prompt` |
| `CONTEXTMACHINES_NO_INTRO=1` | No name drawn at the top of the guided start (the big mark or, in a small window, the one-line sweep) |
| `NO_COLOR=1` | Turn colour off |

The AI's keys and addresses (`ANTHROPIC_API_KEY`, `OPENAI_BASE_URL`, `OLLAMA_HOST` and the rest) are in [Bring your own AI](#bring-your-own-ai).

## Set up a project

**What you need.**

- Node 22 or newer.
- An AI to plan the steps: a signed-in Claude Code or Codex (no key, it runs on your plan), or an API key ([Bring your own AI](#bring-your-own-ai)).
- A browser, which it downloads once on the first run (about 270 MB, after asking). In CI, run `npx playwright@1.61.0 install chromium` first.

```bash
npx contextmachines init
npx contextmachines doctor
```

In a terminal, `init` is the guided first run (the [guided start](test.md#the-guided-start)): your site, your AI, then a question answered or a guide written and proven, then your coding agent set up to use it, after one "Apply?". `init --url <address>` uses that address without asking for it. With `--yes`, or in CI or from a coding agent, it sets up your app's folder without running tests: it finds your app and where it runs, the AI to use, and your coding agents' files, with the MCP server (`npx contextmachines mcp`) for Claude Code (`.mcp.json`), Cursor (`.cursor/mcp.json`) and Codex (`.codex/config.toml`), and a skill file that tells them how to ask, guide and test with it. It shows every file it will touch and asks before writing any. `doctor` checks that this machine is ready, without starting anything: Node, the browser, an AI, and where results will go, with what to do for anything missing.

- **`init`** saves your answers in `contextmachines.config.json`, which holds no key or password, so it's safe to commit ([the config file](#the-config-file)). `init --yes --url <address>` takes the defaults without asking, for scripts.
- **`doctor`** prints one ✓ or ✗ line for each check, with what to do. It never prints a key, only the name of the setting that holds one.

The browser is the Chromium of the Playwright version it uses, installed once by `init`, by saying yes when `learn`, `test` or `ui` offers it in a terminal, or with `npx playwright@1.61.0 install chromium`. With the version in it, `npx` fetches that Playwright's browser and not whichever a bare `npx playwright` would.

## Bring your own AI

It uses the first AI you already have, your subscription before any key:

| You have | It uses |
| --- | --- |
| Claude Code, signed in | Your Claude subscription. No key. |
| Codex, signed in | Your ChatGPT subscription. No key. |
| `ANTHROPIC_API_KEY` | Anthropic, billed per token to that key |
| `OPENAI_BASE_URL` | Any OpenAI-compatible server: LM Studio, vLLM, your company's proxy (with `--model`) |
| `OPENAI_API_KEY` | OpenAI, billed per token |
| `GEMINI_API_KEY` or `GOOGLE_API_KEY` | Google Gemini, billed per token |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway (any model it serves), billed per token |
| `OPENROUTER_API_KEY` | OpenRouter, billed per token |
| `--ai ollama` | Ollama on this machine (`OLLAMA_HOST` to point elsewhere), no key; `--model` picks one you've pulled |

- Choose with `--ai` and `--model`; `--ai none` uses none.
- With a local model (`--ai ollama`), nothing leaves your machine.
- With a signed-in Claude Code or Codex, only the question is sent: none of your settings, tools, skills or connected servers are loaded.
- An API that says to slow down (429) or is briefly down (5xx) is asked again up to 3 times, waiting what it asks (at most 30 seconds). A key is never printed, in an error or anywhere else.

**A cap on what a run may spend.** `--max-tokens 200000` stops asking the AI once the run has taken that many tokens, as the AI counted them; `--max-usd 2` does the same in dollars, only where the provider says a price (OpenRouter). In CI or a schedule (`CI` set, or `CONTEXTMACHINES_UNATTENDED=1`), an AI billed per token needs one: without it the run is refused before it starts. `CONTEXTMACHINES_MAX_TOKENS` and `CONTEXTMACHINES_MAX_USD` set it too. Asks already sent when the cap is reached still finish, so a run can go over by those.

**What the AI sees.**

- **`test`** asks on every step. It sends the goal, a text outline of the page (roles, names, the text on screen, table text included, the address and title), what the last actions did and your notes about the site. A screenshot goes only when one helps (a canvas, a check judged by AI), with every field that could hold a secret blacked out. Values you pass by name (`--var`, a test account's) are typed into the page but never sent to the AI.
- **`learn`** asks two questions per run, none when the product hasn't changed. The AI sees screen titles and headings, button and field labels, and each action's request and field names. For its review it also sees the text drawn on pages reached without a sign-in, with table cells left out, so names and amounts drawn outside a table can go, and so can a name in a button's label. Never what's in a field, and never the photos. If you said yes to reading your code, some of your source code goes too, and `map.json` lists every file.

To send none of it, use `--ai none`. [PRIVACY.md](../PRIVACY.md#the-tester-test-ui-mcp) has the details.

## Exit codes

| Code | `test` | `test --cases` | `ask` | `learn`, `diff` | `start` | `doctor` |
| --- | --- | --- | --- | --- | --- | --- |
| `0` | PASS: every step's check held (with no goal: every saved test passed) | every case was right | a proven answer, or a guide proven or walked | learned it, with or without issues | a proven answer, or a guide proven or walked | the machine is ready |
| `1` | FAIL: a check didn't hold | a case wasn't right | | something proven to fix, with `--fail-on-issues` (`diff`: new proven items, with `--fail-on-new-issues`) | a question's run or a guide's route failed | something is missing |
| `2` | something typed wrong | a wrong PASS (a FAIL it passed) | something typed wrong, or neither a question nor how to do something | something typed wrong | no terminal to ask in | |
| `3` | couldn't run: no browser, the site didn't open, the AI couldn't plan | | couldn't run: no browser, no AI, or the site didn't load | couldn't learn the site: it didn't answer, the browser is missing, or something unexpected | it couldn't go on: no AI, the site didn't load, nothing could be suggested, or what you asked for can't be done here (not a project or git folder) | |
| `4` | blocked by a safety stop, or not sure (the AI got stuck, or a budget ran out) | | not proven: no answer the page proves, or a guide not proven or walked | | not proven: no answer the page proves, a guide not proven, or it wasn't run | |
| `130` | stopped with Ctrl-C | | stopped with Ctrl-C | stopped with Ctrl-C | stopped with Esc or Ctrl-C | |

`guide`, `guide check` and `guide accept` have their own codes ([Guides](guide.md#check-it-again)).

`CONTEXTMACHINES_DEBUG=1` prints the full error when something unexpected stops it, and `NO_COLOR=1` turns colour off ([environment variables](#environment-variables)).
