# Learning your app with `learn`

`learn` finds what to fix in your web app. In a few minutes it walks your product the way a new user would, and gives you a short list to hand to your coding agent: problems it proved, and predictions marked as such, each with a file and line where it can find one.

- [Getting started](#getting-started)
- [The menu at the end](#the-menu-at-the-end)
- [What it writes](#what-it-writes)
- [How is this different?](#how-is-this-different)
- [Behind a sign-in](#behind-a-sign-in)
- [Journeys](#journeys)
- [Fix first](#fix-first)
- [Issues it can prove](#issues-it-can-prove)
- [Might trip people up](#might-trip-people-up)
- [What a change does to the product](#what-a-change-does-to-the-product)
- [On every pull request](#on-every-pull-request)
- [What the AI sees](#what-the-ai-sees)
- [How it stays read-only](#how-it-stays-read-only)
- [Options](#options)
- [Limits](#limits)

## Getting started

From your app's folder, while it runs:

```bash
npx contextmachines learn localhost:3000
```

On [the example invoicing app](../examples/invoice):

```
ℹ learning localhost:3000 · AI: your Claude Code sign-in · saves stopped
  up to 3 min exploring, up to 2 min more at a sign-in · v1.0.0
✓ browser ready 1.3s

✓  public  7 screens · sign-in at / · 1 found  38s
  × /dashboard  8.7s  1 found
    ⚑ "Import invoices" does nothing when pressed
  ✓ /  6.2s
  ✓ /clients/new  9.1s
  ✓ /invoices/new  3.1s
  ✓ /reports  3.4s
  ✓ /settings/payments  4.2s
  ✓ /invoices/:id  2.9s
✓  new user  no sign-up seen  2s
✓  ai review  7 reviewed · none predicted  16s  ai 12.6k tokens · 90% cached

──────────────────────────────── Fix first 1 ─────────────────────────────────

  1. proven     "Import invoices" does nothing when pressed
     where      index.html:100
     seen       /dashboard
     evidence   contextmachines/screens/dashboard.jpg

  Findings  1 proven
   Screens  7 seen
        AI  12.6k tokens · 90% cached · 2 asks
            claude-haiku-5-5 + claude-opus-5-5 · on your Claude Code plan
  Start at  09:46:46
  Duration  55s · first finding at 34s

 → Hand contextmachines/FIX.md to your coding agent
  No starter tests written: Journeys weren't walked: they need the made-up user past the sign-in, and it didn't get past it this run. Try npx contextmachines test --url http://localhost:3000 to pick tasks
  The page: contextmachines/report.html
```

Every item's evidence and instruction are in `FIX.md`; hand it to your coding agent. Behind a sign-in, on a local app, a stand-in user with made-up data gets past it for you; anywhere else, sign in once yourself with `--login`.

- Run from the folder, so each fix gets its file and line. From anywhere else it says there's no app code to point a fix at (on a local app, unless `--no-code`).
- It never writes into a `contextmachines/` folder it didn't make (one that holds other files and no `.contextmachines.json`), so give it `--out` there.
- The first time, it offers to download its browser (once, about 270 MB). In CI, run `npx playwright@1.61.0 install chromium` first.
- It uses your Claude Code or Codex sign-in if you have one ([Bring your own AI](reference.md#bring-your-own-ai)); `--ai none` sends nothing to an AI.
- The new-user walk works on your own machine where the browser decides who's signed in: `supabase-js` in a client-rendered app, or a client-rendered app that asks its own `/api`. For anything else, use `--login` with a test account.

**With `init`.** `npx contextmachines init` sets the folder up once, and then plain `npx contextmachines learn` is enough. It works your project out: which app, how it starts, where it's running, how people sign in, and which AI reads it.

- If the app isn't running, it offers to start it, and stops it again afterwards.
- Reading your code, which is how screens behind a sign-in get mapped, takes `learn --code`: it is never assumed.
- It lists exactly which files it will change and asks first.
- On a local app a stand-in user usually gets past the sign-in for you; anywhere else, you sign in once yourself in a browser window with `--login` ([Behind a sign-in](#behind-a-sign-in)).

**What it does.** A browser follows links, opens menus and pop-ups, fills in forms with test values and presses their buttons. **Saves are answered in the browser, and anything it can't be sure is only a read is held back** ([How it stays read-only](#how-it-stays-read-only)). Then it works out what it saw.

The terminal shows the short version: every item's evidence and instruction are in `FIX.md`, and journeys, setup steps, every action and what happened to each save are in what it writes to `./contextmachines`. `--verbose` prints them too.

**Colours.** Its colours are your terminal's own 16, as a test runner's are, so they follow your theme: each part's badge is black words on one of them (the AI review's is your theme's own text and background swapped), green ticks, running times in bold yellow, and finished times and details dimmed.

**What the AI took.** The AI row says what your AI took, as it said it: the tokens and how many were read from its cache, how many asks, and the models that answered. On a Claude Code or Codex sign-in that's on your plan, and no dollars are shown; with an API key, the cost only where the provider reports one. Each part that asked the AI says what it took at the end of its line, and `map.json` keeps the totals (`learner.ai`).

## The menu at the end

The last line is a menu, at a terminal only, and it stays until you press Enter (or `q`, Esc), so a stray key never reaches your shell:

| Key | What it does |
| --- | --- |
| `f` | Starts the coding agent the run used (`--ai claude-code` starts `claude`, `--ai codex` starts `codex`) right there, on your repository, with one short ask: fix the problems in `FIX.md`, proven first, checking each one's evidence. The run then ends with the agent's exit code. Not offered with an API key, when that agent isn't on your `PATH`, or when there's no app code in the folder you ran it from |
| `o` | Opens `report.html` in your browser |
| `a` | Lists the rest of the items there, with more than five, numbered as in `FIX.md` (or add `--all`) |
| `c` | Copies `FIX.md`, to paste into any other coding agent (where there's a clipboard tool: `pbcopy`, `clip`, `wl-copy`, `xclip`), its photos named from the folder you ran it in |

- When you're done, the menu's place says where the list and the page are.
- In a pipe, CI, under `--json` or run by a coding agent, there's no menu: the hand-off line, then one plain line naming `report.html`. `NO_COLOR` keeps the menu.
- In a terminal that opens links (iTerm2, WezTerm, VS Code, Cursor, Ghostty, kitty, Windows Terminal, and Terminal on macOS 15), each item's `where` opens its file (at its line, in VS Code and Cursor's own terminals) and its evidence is its photo's short name (`screens/fix-….jpg`), linked.

## What it writes

| File | What's in it |
| --- | --- |
| `FIX.md` | What to fix, proven first: each item with where to change it, its evidence and a suggested change. Hand it to your coding agent |
| `PRODUCT.md` | The product explained, for people and for coding agents: what it's for, the main action, setup steps, journeys, every screen and every action with the request it sends, and the issues it found |
| `report.html` | The page to read, plain like a test runner's report ([what's on it](#the-report-page)) |
| `map.json` | The same, as data (`--json` prints it instead) |
| `screens/` | A photo of each screen |

<a id="the-report-page"></a>**The report page.** `report.html` has, from the top:

- one line with the site, when, how long, how many problems (proven and predicted, the plain rules' predictions counted as on the terminal), the AI and any big gap (public pages only, a time limit), and links to the files beside it with how many screens and journeys;
- the problems in `FIX.md`'s order, filtered by proven, predicted or new, each with where to change it (each place with its own copy button, and the line as it stands), what it was seen on, its evidence and its screenshot (the problem boxed in red where it was measured, opened full size with a click), and "Copy for your coding agent";
- what this run didn't check;
- folded away: the screens, the journeys grouped by how they came out, issues the list doesn't already say, and what it understood.

It is light and dark, readable on a phone and with scripts off, and nothing on it loads from the web.

[examples/invoice](../examples/invoice) has a run's `PRODUCT.md`, `map.json` and photos, and the app itself, to try it on.

## How is this different?

- **From asking Claude Code or Codex to find bugs:** they read your code. This uses your app, in a real browser, and only calls something broken when it saw it happen. Then it hands them what it proved, with the evidence and the line.
- **From Playwright or Cypress tests:** there's nothing to write by hand to start. It explores like someone who has never seen the app, so it can find what nobody thought to test (and what it didn't reach, it says it didn't check).
- **From hosted AI testing services:** this runs on your machine, with the AI plan you already pay for, and is open source with no account. We haven't measured it against any of them, so no comparison of results is claimed.

It isn't a replacement for your tests. It's the new user you don't have, before your real ones arrive.

## Behind a sign-in

On a local address, nobody has to sign in. As soon as a look through the public pages shows a sign-in in the way, `learn` carries on by itself, while it goes on pressing through the public pages in a browser of their own:

1. **It reads your code**, if you pass `--code` (or said yes to it before). Your AI lists the screens and actions behind the sign-in. Each claim has to cite a real line of code to be kept.
2. **It walks those screens as a stand-in user with made-up data.** The browser is told it has a user, and every data call is answered in the browser, with rows your AI made up or an empty result.

```text
  ✓ 12 screens and 40 actions read from code, none seen
  Trying a stand-in user with made-up data

      Screens  15 seen · 11 with made-up data · 12 read from code
      Sign-in  not needed for this run: a stand-in user
```

Be clear about what that is:

- **Stand-in screens are your real screens with made-up data.** They show how the product is built, and nothing about any real account. That pass only looks: it presses nothing, and ends once every screen it can reach has been looked at. They're marked wherever they're shown. Numbers, names and rows on them are never judged. Their layout, fixed wording and flow are real, so what's measured there can be on the fix list, marked as seen with a made-up user, and those items are compared by `diff`. Nothing about real accounts is proven.
- **"Read from the code, not seen" is what it says.** A cited line exists, but that doesn't show what's said about it is right. It stays in a section of its own (`fromCode` in `map.json`), and `diff` ignores it.
- **It reaches nothing real.** That browser can't reach anything, your dev server included. Node reads only your dev server's own files and hands them over. No request with that user reaches any server ([how](../PRIVACY.md#the-stand-in-user)).
- **On your machine, the browser stays on your dev server, from the first request.** The public pages are walked too, but the browser reaches no other host, and an address your project's config hands on to another server (a dev proxy) counts as one: not a hosted database or sign-in, not fonts or trackers. Your dev server itself runs as usual and talks to whatever database it's set up for, so point it at a local or test one ([details](../PRIVACY.md#the-stand-in-user)). The result lists the hosts it stayed away from, and a public page that needs one may look different. `--login` and `--create` are the exceptions, as they ask for the real thing.
- **A screen counts only when it really drew.** A sign-in of any kind, a paywall, an error screen, a spinner or a blank page isn't a screen, and it says which it was. Nor is anything drawn at two addresses, or what your app also draws at an address that can't exist: a screen needs made-up data of its own on it, or something no other address draws.
- **It works where the browser decides who's signed in:** `supabase-js` in a client-rendered app, keeping its session in browser storage, or a client-rendered app that asks its own `/api` who's signed in. Where your server decides (server-rendered pages, other sign-in libraries for now) the stand-in says so and stops, the code read still works, and the result names `--login` with a test account as the next step.

## Journeys

**It walks your journeys.** Beside the stand-in pass, sealed browsers of their own go through what a new account is offered, as far as each journey goes: onboarding past the first step, adding a record, an import, and the rest.

```text
  Finished: "Borrow a book" from /books, 4 steps, and what was saved showed afterwards.
  1 stops at a file choice: "Add a cover" on /books/new. A person would choose a real file there, and none was given. Where the walk took one of several choices to get there, it's that choice that ends, not the journey.
  1 stops at an outside account: "Link a school account" on /account. It reads like it connects an outside account, so the walk stopped before it.

     Journeys  9 found · 3 finished
```

What the walk says, and what it doesn't:

- **"Finished" means the screens moved on with saves answered in the browser.** It says nothing about your real server. The browser pretends each save worked and keeps it, so a list shows what was added where it can. A save only "showed afterwards" when a fresh load drew it from a read of what was kept, not from the app's own memory. Otherwise it's unknown.
- **An ending it can't follow is the walk's, not your app's.** A pretend answer can make an app stop in a way a real server wouldn't, so it says the walk couldn't follow it, past which step, and no more.
- **What's real is "stopped here".** Payments, emails, invites, outside accounts (banks, OAuth, webhooks), a real file and any other site are never pressed. The walk ends the moment a press heads for one, by the seal's record of what the page tried, or when a card box shows up or the screen says it's taken money or sent mail. A `DELETE` ends it the same way, whatever the button said. Nothing reaches any of them.
- **Word lists can be wrong,** so what it went by is worded "reads like". Where the walk took one of several choices and that led to a stop, it says so, tries the other choices if it has time, and the stop is that choice's, not the journey's.
- **Destructive and sign-out controls are left alone,** and counted. Forms get plainly made-up values, a file chooser is never given a file, and every question a page asks gets a no.
- **It only comes from what was walked.** Every journey this run found is listed with its screen, walked or not, with what couldn't be reached and why and what a time limit left undone. What's found isn't every way through an app. Steps to first value are counted from that walk up to the first save, and it says where the count starts and what's left out.
- **Nothing here is proven.** No check or finding comes from the walk. It can add two predicted items, each resting on a line really drawn: an upgrade asked of a new account on a screen with nothing on it, and a wait for value.
- **The list never waits for it.** It starts as soon as the new account has drawn where it begins, in one browser, and takes the new account's other screens as they're drawn. Once that walk is over it goes on in up to three browsers side by side (fewer on a small machine), each under a seal of its own.
- **Each journey starts from nothing,** whichever browser it's in: what an earlier one saved, its session and what it left in the browser's storage are cleared first. Each journey is listed in the order it began, whichever ended first.
- **It stops when the list is written,** at 2m 30s at most, and on a run with nothing else left it's given 30 seconds.

It runs where the stand-in does: `--login`, `--session` and `--create` press nothing and say so, and any other address says why there's no walk. `--no-journeys` leaves it out.

On any other address there's no stand-in user. It says what it can offer instead: run your app locally, `--code`, or `--login` with a test account. `--no-code` and `--no-stand-in` turn each part off.

## Fix first

The result opens with what to fix, at most five in the terminal, and all of it in `FIX.md`. Proven and predicted are never in one list.

**Proven** means the browser saw it or measured it, with no AI: the issues below, and what's measured wrong on a screen (a label cut off, something sitting over a field or button, a plural bug like "1 invoices", a page running off sideways at phone width, a control out of reach, a broken image, an error logged as the page loads).

**Predicted** means an AI's reading, and never more. With an AI, it reviews what was drawn on each screen, the rules in your code and what a brand-new account found, and asks one question: where does a person get stuck, wait, pay before they see value, or lose work, and what should change? It sends text, not photos, since only text can be checked. Everything it says is checked by the CLI:

- Each item must quote words really on that screen, or a line really in that file. No evidence, no item.
- Anything built on a made-up number or row is dropped.
- So is taste, and any claim about what real users do. Nobody real was watched.

It would rather miss something than tell you something wrong. `map.json` records how many items were raised and why each was thrown away, under `learner.review`. A rule can add a predicted item with no AI: an empty state a new account met with nothing to do next, or a first-run screen your code names that a new account never reached.

**Where to change it** comes from searching your repository for the drawn words, on your machine, with no AI: a file and line when it's sure, the files to look in when several hold the same words, and nothing when it can't tell. A file your app really runs comes before a mock or a generated copy of it, a label in a shared menu goes to the menu, and an item about something covered names what's on top. It needs to run in your project's git folder. The answer to a same-looking product is kept in `.review.json`, so an unchanged app isn't asked about again.

When it finds nothing it says so, with what it looked at and what it couldn't see. That's never a clean bill of health. Run into the same folder again and `FIX.md` marks what's new since the last run, and lists what the last run had and this one doesn't: gone from the list isn't the same as fixed.

## Issues it can prove

While it explores, it notes what it saw go wrong:

| Kind | What happened |
| --- | --- |
| Does nothing | A button was pressed and nothing happened: no change on the page, no request, no navigation, no dialog |
| Crashes | The page's own script threw an error after a press or a page load |
| Request fails | A request to the site or its API got a 5xx (other than a 503, a busy server's passing state) or no answer at all; a read got a 404 from a framework's error page, or the page then said it failed (a bare 404 is often how an app says "none yet"); or an image of the site's own is on show, broken |
| Broken link | Pressing a link to another page on the same site leads to a 404, 410 or 5xx (other than a 503), or to a page that only says it isn't there. A 404 for an address a router in the browser draws isn't one |

Only what the browser saw happen, each with the screen and the button, link or request involved. Never opinions about design or wording. A false alarm costs more trust than a missed issue, so each kind is tested against traps that look like it but aren't (a button that opens a menu, a request the page expects to 404) and stays quiet on them.

## Might trip people up

After the issues, it lists a few places where a new person is likely to get stuck. These are **predictions, not findings**: nothing was seen to go wrong, and both the terminal and `PRODUCT.md` label them that way. Each comes from a plain rule over what the run mapped, and says what it rests on:

- the first screen asks people to sign in, and no way to sign up was seen anywhere
- an action needs a setup step first, but the journey to it never passes that step
- a button whose words ("Save", "Submit") don't say which of several saves on the screen it is
- something destructive sits beside the main action
- a long journey with no step count

A map too thin to judge gives none. No AI decides these, and no opinions about taste are made. They are in `map.json` under `predictions`, and `diff` lists the ones that are new or gone in a section of their own, never as issues.

## What a change does to the product

Learn before and after a change, and compare:

```bash
npx contextmachines diff before/map.json after/map.json
```

On the example app, before and after a change that renames "Send invoice", adds "Duplicate invoice" and moves "Export CSV" to its own screen (`node examples/invoice/server.mjs --changed`):

```
### What this change does to the product

- ➕ New screen `/settings/exports`
- ➕ New action **Duplicate invoice** (`POST /api/invoices/:id/duplicate`)
- ✏️ **Send invoice** is now **Email invoice** (`POST /api/invoices/:id/send`)
- ↪️ **Export CSV** moved: `/reports` → `/settings/exports`
```

It also says which items on the fix list are fixed and which are new, measured ones on stand-in screens included and marked. Predictions sit apart: one that's gone is "no longer raised", never fixed, and an item on a screen the other run didn't see isn't judged.

It's markdown, ready for a pull request comment (`--json` for builds, `--fail-on-new-issues` to fail one).

## On every pull request

The GitHub Action learns your app before and after the change and keeps one comment on the pull request up to date (or, with `tests: true`, runs your saved tests: see [In CI](test.md#in-ci)). Add `.github/workflows/contextmachines.yml`:

```yaml
name: Product diff
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  contextmachines:
    runs-on: ubuntu-latest
    steps:
      - uses: hughhellings/contextmachines/action@v1
        with:
          url: https://pr-${{ github.event.number }}.preview.yourapp.com   # the app after this change
          base-url: https://yourapp.com                                     # the app before it
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}               # optional
          ai-max-tokens: 200000                                             # the most tokens the AI may take in each run
```

With a key, keep `ai-max-tokens` (200000 when left out): no one watches a CI run, so an AI billed per token is refused unless it has a cap.

It learns the apps at the addresses you give it; it never builds or runs the pull request's code. The same text goes to the job summary, the screen photos are uploaded as an artifact, and `changed` and `issues` are outputs, for labelling or failing the job (`fail-on-new-issues: true` does that for you). An unchanged product reuses its last AI reading: no cost, same words. On a pull request from a fork the token can't comment, so the result goes to the job summary only. [action/action.yml](../action/action.yml) lists every input.

For a preview deployed by another workflow, run this after it, with that workflow's preview address as `url`. A user name and password or a bypass token in `url` (`?x-vercel-protection-bypass=…`) is used to get in and left out of the comment and the summary; keep it in a repository secret so GitHub masks it in the log too.

`@v1` moves to each 1.x release and never to 2.0, which may change the comment or the inputs; moving up is your choice. Pin `@v1.0.0` or a commit SHA to never move. [action/README.md](../action/README.md) has the rest.

**Saved tests on every pull request or preview.** `hughhellings/contextmachines/action/ci@v1` replays your saved tests with no AI, asks an AI only for a test that needs healing (and only with both `anthropic-api-key` and `ai-max-tokens` set, as its templates do), writes JUnit and the job summary, keeps one comment up to date and sets a commit status a Vercel Deployment Check can wait for. Name your app once with `"identity"` in `contextmachines.config.json` and the tests heal and save on every preview address too. [action/ci/README.md](../action/ci/README.md) has the inputs and workflow templates.

## What the AI sees

With an AI, it says what the product is for, names every action and picks the main one. That's two questions per run, none when the product hasn't changed (with `--ai ollama` it stays on your machine, with `--ai none` there is none).

- The AI sees screen titles and headings, button and field labels, and each action's request and field names.
- For its review it also sees the text drawn on pages reached without a sign-in, on a local app too, with table cells left out. So names and amounts drawn outside a table can go, and so can a name in a button's label, one in a table row included.
- Never what's in a field, and never the photos.
- If you said yes to reading your code, some of your source code goes to that AI too, in a handful of questions, and `map.json` lists every file.

To send none of it, use `--ai none`. [PRIVACY.md](../PRIVACY.md) has the details.

An unchanged product reuses its last reading, so repeat runs cost nothing. Without an AI you still get every screen, action and issue.

## How it stays read-only

Everything the browser sends goes through one rule first (`packages/scanner/src/scan.ts`): a request goes out only if it can be shown to be a read, and what can't be shown is held back. Its tests check each line below against a site that records every request it gets. While it explores:

- **Saves are answered in the browser.** That's every request but GET, HEAD, OPTIONS and QUERY, and any GraphQL that isn't a query it can read (a persisted id can't be read, so it counts as a write). The page gets a harmless "OK" of the learner's own and carries on as if it had saved. To another address, a write the page's code sends right after a press is answered the same way and listed as a stopped save with its host; any other is refused. Neither leaves the browser.
- **A request carrying what it typed is a save**, whatever its method or host: a form sent by GET, a mailing list's JSONP. A search box is the exception, since a search is a read.
- **Links and reads that say they act are held back.** An address with a command in it (`/logout`, `/items/4/delete`, `?action=trash`), a link whose words or `data-method` say it acts, or one carrying a CSRF-style token. Signed in, a word that only might be a command is held too. The summary and `map.json` say how many links were held.
- **After a press that says it acts**, everything but a named file is held for five seconds, on any host, sockets included, because the button's request may follow it. Words on the control decide (its text, label, title, icons and the dialog around it), and a confirmation gets a yes only in that window.
- **Every redirect hop** goes through the same rule as the first request. Pop-up windows are refused.
- **Live connections carry only reads.** A WebSocket stays open so pages still draw, and a message reaches the server only if it has the exact shape of a known protocol's upkeep or read. WebSockets inside workers never connect. WebTransport, WebRTC and shared workers are taken away, because nothing can filter them. Service workers are blocked and downloads refused.
- **Risky buttons aren't pressed.** Those that sign out, pay, buy or check out, sign in with another provider (Google, Apple, Microsoft, GitHub), print or close an account.

After a stopped save, the browser's `localStorage`, `sessionStorage` and any cookies scripts can set go back to how they were, so a made-up reply isn't kept. Requests the page sends by itself (trackers and the like) are stopped too, but counted apart and never listed as actions.

### What it can't prove

- **A GET with an innocent name that writes can't be told from a read.** `/api/save-get?name=x` behind a button that says "Refresh stats" reaches the server. From outside it looks like any read; only the server knows. Signed in, that write would land. **So when signed in, use a test account or staging.**
- **Files always load.** An `<img src="/items/7/delete">` the site loads by itself isn't stopped, because scripts, images and fonts are what draw a page. During a hold, only assets with a file name load.
- **Reads to other addresses go out**, unless they carry what it typed or fall inside a hold. The address rule covers the site's own hosts.
- **The word lists are English and a few other languages.** A command in another language behind a plain address isn't recognised.
- **Another site in an iframe** runs in its own process, so its redirect hops aren't paused.

### Signed in

With `--login` or `--session` it acts as that account: everything it reads, it reads as them, and a site may count that (last seen, read receipts, view counts). The rule above is the same, and so are its limits. The browser window you sign in to with `--login` is yours until you press Enter: nothing is stopped there, since you are the one using it.

### With `--create`

Saves go through, so it can reach what only exists after creating something. A write passes only if nothing in its address, its headers or its body says it destroys, and a press on a control that says it destroys, or says nothing at all, isn't made. That's best effort: a destructive write with a neutral name and body goes through, and commands that don't destroy (Publish, Approve, Send) are pressed, and what they send goes through. Writes to other addresses are never sent. Use it on test accounts only.

## Options

`npx contextmachines learn --help` and `npx contextmachines diff --help` list them all, with their ranges and defaults. [The config file](reference.md#the-config-file) sets defaults for whatever you don't type: an address or `--ai` on the command line wins.

| Option | |
| --- | --- |
| `--out <dir>` | Where to write (default: `./contextmachines` inside a project, else `~/.contextmachines`) |
| `--minutes <n>` | How long to explore, 1 to 30 (default 3) |
| `--pages <n>` | Most screens to visit, 1 to 500 (default 60) |
| `--login` | Sign in by hand in a browser window first, and it acts as that account. Only the session is saved (in the output folder, readable only by you on macOS and Linux), never a password. Use a test account or staging. |
| `--session <file>` | Reuse a saved sign-in: it acts as that account |
| `--code` | At a sign-in, have your AI read the code for this run. Source files go to the AI you chose, never `.env` files or anything shaped like a secret. `init` saves this as a yes for your local address. |
| `--no-code` | Don't read the code, whatever was saved |
| `--no-stand-in` | Don't use a stand-in user on a local address |
| `--no-journeys` | Don't walk the journeys (onboarding, the main action and the rest) in the sealed browser |
| `--create` | Let its saves really happen, to reach screens that only exist after creating something. **Test accounts only.** Asks first. A write that says it destroys something is stopped; one that doesn't say so goes through. |
| `--yes` | Don't ask before `--create` |
| `--ai <which>` | `anthropic`, `openai`, `google`, `gateway`, `openrouter`, `ollama`, `openai-compatible`, `claude-code`, `codex` or `none` |
| `--model <id>` | The model to ask (each AI has a default) |
| `--max-tokens <n>`, `--max-usd <n>` | The most the AI may take in this run; needed with an API key in CI or a schedule |
| `--reading-cache <file>` | Where the AI reading is kept for reuse (default `<out>/.reading.json`) |
| `--json` | Print the result as JSON; progress goes to stderr |
| `--html` | Accepted and ignored: `report.html` is always written |
| `--verbose` | List every screen under its part, and end with the full summary: journeys, setup steps, every action and what happened to the saves |
| `--fail-on-issues` | Exit 1 when it proved something to fix. A prediction never counts |
| `--all` | List every item to fix at the end, not the first five (in a pipe too) |
| `--no-prompt` | No menu at the end. It's only shown at a terminal: never under `--json`, in a pipe, in CI, in the background, or to a coding agent running it. A script run from a terminal waits for a key (up to 10 minutes), so give it this |
| `-v`, `--version` | Print the version |

Exit codes are in [the reference](reference.md#exit-codes). `CONTEXTMACHINES_NO_PROMPT=1` does what `--no-prompt` does ([environment variables](reference.md#environment-variables)).

## Limits

- **Signed-in areas take a local address or `--login`.** On your own machine, a stand-in user gets past a sign-in the browser decides. Elsewhere, or where your server decides, it sees what a signed-out visitor sees unless you use `--login`.
- **A stand-in user sees empty states or made-up rows.** A screen that needs a real record, a paid plan or a staff account stays out of reach, and it says which ones turned it away.
- **A screen needs proof, and some real ones won't have it.** With no rows on screen and only one address, or only empty states, nothing counts: it says nothing was shown rather than guess. Once something is proven, a paywall on one screen is listed as that screen, and two paywalls that each carry a different list could still pass.
- **Sites that turn away automated browsers answer 403.** Its browser is headless and says what it is, which bot protection on many public sites refuses, so it can't learn them. Your own app, its staging and its previews are what it's for.
- **Some screens only exist after creating something** (a record's own page, an editor). `--create` reaches them by letting saves through: use it on test accounts only.
- **Being careful costs some screens.** A link that may act is held back, not followed, and it says how many in the summary and in `map.json`. Apps that send only unreadable GraphQL (persisted queries) draw less, since an operation it can't read counts as a write.
- **Reads aren't all harmless to a site.** See [what it can't prove](#what-it-cant-prove).
- **It's slower on sites with many buttons**, since it presses them to find out what they do. `--minutes` and `--pages` bound the run; the summary says when it stopped at a limit.
- **It explores like one new user.** It finds what's there and what's broken, not how real people use the product: where they hesitate, what they never find. That takes real visits.
- **An issue it didn't see isn't proof there is none.** It reports what it pressed and saw; a button it didn't reach in the time it had isn't checked.
- **A GET that writes under an innocent name can't be seen from outside.** It looks like any read, so it's sent.
- **A redirect to another host is followed on GET.** Reads to other hosts are allowed, and a hop is one.
- **A page whose own address looks like a cart command is treated as one.** `/blog/add-to-cart` is stopped, not read.
- **State kept only in the browser means no main action is named.** With nothing sent to a server, it sees no save to pick from.
- **The default of a few minutes can stop before the whole product is seen.** Raise `--minutes` for a bigger one.
- **How long a run takes depends on the app, the machine and your AI.** A first run takes longer than later ones, and a bigger app takes longer: the browser's part follows `--minutes` and `--pages`, and the AI's follows your model and your account's limits. Each run records its own times in `map.json`, under `learner.timing`.
- **A first run reads the code it has time for.** The screens get about a minute, a new person's first, staff ones last, and at most 15. What didn't get read is listed, and the next run starts there. A file that changes costs a question about that screen only.
- **A smaller model reads the code where your AI lets it choose.** It's checked the same way as any other, so what it misses is missed, not made up. When the small model's routes can't be tied to the site, it asks once more, then your main model, which adds a minute or two. Why is in `map.json`, under `learner.codeRead.routesAgain`. The review of the screens, where judgement counts, always uses your main model, and so does everything with `--model` or Codex.
- **The journeys' browser asks for less motion** (`prefers-reduced-motion`), as a person may, so an app's animations don't hold up each step. An app that draws different screens for that is walked as it draws them then. Nothing that browser sees is a finding.
- **Journeys walk as a new, empty account.** What needs a record to exist already is listed as out of reach, and a sign-up is shown as stopped at its last press: it's never sent. What's behind it is walked as the made-up account instead, so steps to first value start after it.
- **The journey list changes from run to run,** with what the code read names and what the time limit leaves, so one found this run may be missing the next. The main action can change too, and a predicted item may come and go.
- **A wait for value only shows if the walk gets that far.** Where it needs real data, or a first run the walk can't finish, it's a miss, not a claim.
- **What stops a journey goes by words,** in English first. A payment or email with a plain label, an address outside those words and a screen that doesn't say so can read as finished. Nothing reaches it either way. An `/api/charges` list that only stores rows reads as a payment.
- **Most choices aren't walked.** Of a catalogue, up to three others are tried, the first of each other group and the card that reads least like the one that stopped, time allowing. The line says one of how many it took, and a choice that only moves a screen on, with nothing saved, doesn't count as finished.
- **Screens are looked at once something's saved, 16 at most.** An ask that needs more data than that session holds isn't seen.
- **A save an app makes by replacing rows ends the walk there,** as a `DELETE`. A background call to the app's own `/api` on a press can read as that press saving.
- **The first file named for an item can be another screen's,** when the same words are on both.
- **The stand-in user only knows `supabase-js` and a client app's own `/api`.** Other sign-in libraries stop with a clear message. For an API of its own, the made-up user's shape is a guess, so a screen needing more of it won't draw.
- **Real-app testing so far is limited.** Most frameworks were tried only on hand-written copies of how they behave. On Windows, its tests run on every change, and Claude Code and Codex installed there are started in CI; a whole run with a Windows sign-in hasn't been tried yet, so tell us how it goes.
- **A local dev server on `https` with its own certificate won't work with the stand-in.** It ends with nothing reached, and nothing leaves.
- **Page addresses are read once, signed out, before the stand-in opens them.** That's how it tells who decides. A read that might act is skipped, and so is anything your dev config says goes to another server. A proxy it can't read from your config would get that one signed-out GET, as it would from any visitor.
- **A file only a dev server knows about can fail to load.** A file in no folder your app's own page loads from isn't believed to be a file. The screen may lose an image, or fail to draw and be reported as not reached.
- **Public pages may differ on a local run.** Fonts, trackers and anything else from another host don't load. A page that needed a script it wasn't given gives no issues on that load, so a real fault there can be missed.
- **Photos carry no made-up mark in the image.** A stand-in photo pasted on its own looks real. The mark is in `PRODUCT.md` and `map.json`.
- **Cookie banners are declined before the photo**, where they offer a way to decline, on a run with no real session. Chat bubbles stay in the photos, and can cover the bottom of a screen.
- **Sample rows have flaws of their own.** A screen may show a blank name or two numbers that disagree. That comes from the made-up rows, not your app.
- **Sign-in is called "not needed for this run" only when rows really drew.** Without an AI to make rows, screens show their empty state, and it says so.
- **A quote check proves a line exists, not that a claim about it is right.** When the same line appears twice, the citation can point at the wrong one.
- **Action names read from code can leak code,** such as `store.saveDraft`.
- **The secret filter is best effort.** It knows many shapes, but a plain value under an innocent name still goes to your AI. Keep secrets out of tracked source.
