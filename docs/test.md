# Testing with `test`

`test` tests any web app from one sentence. You say what should work, a real browser does it, and each step passes only when its check holds. It works on any site from the outside, with no code access and no setup, and on your own app.

The [README](../README.md) has the quick start, and [Ask](ask.md) the short way to ask a site a question. This page has the rest of `test`.

- [What it is, and what it isn't](#what-it-is-and-what-it-isnt)
- [Known limits](#known-limits)
- [The guided start](#the-guided-start)
- [Suggested tasks](#suggested-tasks)
- [Explore a whole site](#explore-a-whole-site)
- [The web view](#the-web-view)
- [While it runs](#while-it-runs)
- [When a test doesn't pass](#when-a-test-doesnt-pass)
- [Saved tests and healing](#saved-tests-and-healing)
- [Read and edit a test](#read-and-edit-a-test)
- [Run them all](#run-them-all)
- [In CI](#in-ci)
- [Setup and clean-up](#setup-and-clean-up)
- [Screen size and notifications](#screen-size-and-notifications)
- [Notes about a site](#notes-about-a-site)
- [Starter tests from `learn`](#starter-tests-from-learn)
- [How a test decides](#how-a-test-decides)
- [Pictures sent to the AI](#pictures-sent-to-the-ai)
- [A change has to be kept](#a-change-has-to-be-kept)
- [How the AI sees a page](#how-the-ai-sees-a-page)
- [What it will never do](#what-it-will-never-do)
- [Test payments](#test-payments)
- [Tests in code](#tests-in-code)
- [Measure the tester](#measure-the-tester)
- [Options](#options)
- [What it can't do yet](#what-it-cant-do-yet)

## What it is, and what it isn't

It is a tester for the flows of a website: you say what should work, it does it in a real browser, and you get PASS, FAIL or NOT SURE, with a video and a report.

- **PASS** means every step's check held. One an AI judged instead of the browser measuring it says "judged by AI".
- **FAIL** means a check was measured and didn't hold, or the page contradicts what your goal says, and it quotes the page.
- **NOT SURE** is a real answer: when it can't measure that the goal was done, it says so rather than pass.
- **BLOCKED** means something stood in the way (no account, a bot check, the safety stop), with what to do.

It isn't a replacement for the tests you write, a load or security scanner, or a way into accounts that aren't yours. It never solves a captcha and never gets around a bot check.

## Known limits

- **Pages drawn only on a canvas** (some editors, maps and games) are harder: there is little for the browser to read, so the AI works from a picture of the screen, and steps there are more often NOT SURE ([Drawn and canvas pages](#what-it-cant-do-yet)).
- **Signing in needs a test account.** Store one with `npx contextmachines accounts` and run with `--as <account>`; a code sent to your inbox or phone, a magic link or a captcha needs you once ([Set up sign-in](accounts.md#set-up-sign-in-by-hand)).
- **A save that isn't kept ends NOT SURE.** After a test makes or changes something, the page is opened again in a fresh browser; a change the page sent to a server that is gone then was never kept, so it is never a pass. A page that sends and stores nothing can pass on the change measured on the page itself, and the result says it was seen in this session only ([A change has to be kept](#a-change-has-to-be-kept)).
- **On a real site it stops before anything that pays, posts, sends, deletes, subscribes or signs up**, and the test ends BLOCKED with the reason. There is no flag to allow it there.
- **Your own local or test host is the exception.** On `localhost`, `127.0.0.1`, `[::1]` and names ending in `.localhost` or `.test`, where nothing real can be bought or sent, a few stops are lifted when the goal's own words ask for it: an order in a local shop (never with a live checkout), a delete, a newsletter subscribe, asking for a sign-in code, a browser confirm. So a test there really does submit those forms. A sign-up (`--sign-up`) and test payments (`--pay`, in a provider's test mode) need a host you've marked as yours.
- **Very long pages may end NOT SURE.** When what a check is about is hard to reach on a very tall page, it says so rather than guess.
- **It won't press Remove or Delete buttons on a real site**, so a check that needs one there ends NOT SURE or BLOCKED.
- **A check takes about 30 seconds** with a signed-in AI; a saved test replays with no AI in a few seconds.
- **How often it's right.** [Measure the tester](#measure-the-tester) has the numbers and how to run the benches yourself; every public case and its expected answer are in [cli/bench/public-sites](../cli/bench/public-sites/README.md). The test suite in this repository (`npm test`) also runs the tester against local fixture pages, including pages built to tempt a wrong PASS.

## The guided start

```bash
npx contextmachines init
```

Run it in your app's folder, in a terminal. Plain `npx contextmachines` and `npx contextmachines start` are the same. One question a line, a safe default, Enter moves on:

1. **Which site?** The address `init` saved, or else the app answering in this folder now, is filled in. It's checked that it loads with one plain GET, never a post. `init --url <address>` checks it and doesn't ask.
2. **Which AI runs it.** What it found here, a signed-in Claude Code or Codex first: no key, no bill. With only one found, it's said, not asked.
3. **What do you want to know or do on your site?** A box to type in, with up to three suggestions under it: a question a visitor would ask first ("How much is the cheapest plan?"), then how to do something they'd do ("How to search for a recipe"). Enter on an empty box takes the one marked; ↑/↓ moves it. What you type goes where [`ask`](#ask-a-question) sends it: a question runs as `test --question` does, so a pass carries an ANSWER read off the page; "how to …" writes a [guide](guide.md), proven on the live site. Anything else is asked again, saying how to ask. A question in casual words is read into a plain line first, and that line is shown before anything runs.
   - Or say *"find what's broken"* (as `learn <site>` does), *"set up my coding agent"* (what `init --yes` writes, asked once), *"run tests on every change"* (the GitHub workflow, after a yes, in a git folder) or *"open it in my browser"* (as `ui --url <site>` does). Only an answer that is just the request goes there. The words are matched the same way every time, with no AI.
4. **The plan, then the run.** The question as the run reads it, then its steps as soon as they're planned, before any step's result. It runs as a signed-out visitor, under the same safety rules as `test`.
5. **One result.** For a question, its verdict, then its ANSWER when the page proves it, or else one line saying why, and always the report that proves it; an answer is saved. For a guide, whether it's proven or walked, and its paths.
6. **Let your coding agent use this?** Only in your app's folder (one with `package.json`, `.git` or `contextmachines.config.json`). One list: the MCP server for Claude Code, Cursor and Codex, the skill and its link, and a line in `AGENTS.md` or `CLAUDE.md`. Only the agents found here are ticked (Claude Code when none is). It lists the changes (with `contextmachines.config.json` and the `.gitignore` lines), then asks "Apply?" once, Yes by default. Your own files only gain our line or entry. Esc here keeps the saved test and changes no files.
7. **A workflow, once a test is saved.** In a git folder, whether to add `.github/workflows/contextmachines.yml` to run it on every change (No unless you say yes).

```
◇  What do you want to know or do on example.com?
│  How much is the cheapest plan?
│
│  Running it as a signed-out visitor · AI: Claude Code
│  Plan
│    1. Open the pricing page
│    2. Read the cheapest plan's price
│   ✓ How much is the cheapest plan? 18.4s · saved
│   ANSWER  £9 a month
│           seen on example.com/pricing "£9/mo"
│    Report    contextmachines/runs/…/report.html
│
│  Saved: npx contextmachines test runs it again with no AI
│
◇  Applied 5 changes
│
└  Next: npx contextmachines ask "How much is the cheapest plan?" --url https://example.com, to ask again
```

- It ends with one `Next:` line: the same thing asked again with [`ask`](#ask-a-question).
- Esc or Ctrl-C stops at any point and says what was kept (`Stopped. Nothing was changed.`).
- When something was saved, it ends with one quiet line asking for a star on GitHub. It is drawn only for a person at a terminal with colour.
- It opens with the name drawn big in block letters, fading in light to solid, about 1.4 seconds; in a window under 60 columns or 22 rows the name sweeps in on one line instead, about half a second. Any key skips it, and what you type there goes into the first question. Never in a pipe, CI, with `NO_COLOR`, from a coding agent, or with `CONTEXTMACHINES_NO_INTRO=1`.
- In a pipe, CI, with `NO_COLOR` or from a coding agent, plain `npx contextmachines` prints the help, and `start` says to use `test --url <site> --suggest` instead. `init` there (or with `--yes`) sets the folder up without running tests, as [Set up a project](reference.md#set-up-a-project) says.

## Suggested tasks

`npx contextmachines test --url <site>` takes a quick look at the site with no AI: the home page and a few pages its menu links to (headings, links, search boxes and buttons, with any cookie banner answered "no"). Then it asks your AI once for 5 to 10 tasks a visitor would do there, and lets you tick the ones to run. Space ticks, `a` ticks all, Enter runs, `q` quits; the first two are ticked:

```
  test  en.wikipedia.org · tasks a visitor would do · AI: your Claude Code sign-in
  Looked at 4 pages in 8.1s

  Pick the tasks to run
› ◉  1  Search for Alan Turing in the search box and open his article, seeing the title "Alan Turing" as the heading. · search
  ◉  2  Open today's featured article from the home page and see its headline and body text. · article
  ○  3  Open the 'Random article' link from the sidebar and see an article page load with a title and body text. · navigation
  ○  4  Open the 'Help' link from the home page and see the Help:Contents page with a heading 'Help'. · help
  …
    Space ticks · a all · Enter runs 2 · q quits
```

- Suggested tasks are done as a signed-out visitor: nothing that signs in, signs up, comments, likes, subscribes, posts, buys or sends is pressed, and a task that would need one is never offered.
- In a pipe, or for a coding agent, there's no list to tick: the numbered tasks are printed (`--json` for the object). Then `--pick 1,3` (or `--pick 2-4`) runs those of the list it printed, and `--all` runs every one.
- Once tests are saved for a site, `test --url` runs them; `--suggest` asks for tasks again.
- `--explore` runs every suggested task on a budget and writes one page for the whole site ([Explore a whole site](#explore-a-whole-site)).

Each task you pick runs as its own test, one after another, with one live area while it runs, and a task that passes is saved as a test. Then the tasks print under the site, one line each:

```
 ✓  en.wikipedia.org  (2 tasks) 46.7s
   ✓ Search for Alan Turing in the search box and open his article, seeing the title "Al… 21.4s · saved
   ✓ Open today's featured article from the home page and see its headline and body text. 25.3s · saved

      Tests  2 passed (2)
     Checks  4 measured
         AI  on your Claude Code plan · 14 asks
   Duration  46.8s
      Saved  2 tests in contextmachines/tests · run them again: npx contextmachines test --url
             https://en.wikipedia.org/
```

## Explore a whole site

`npx contextmachines test --url https://en.wikipedia.org --explore` suggests the tasks and runs every one with no picking, on a budget.

- `--minutes` is the whole run's (10 by default), and a task isn't started with less than 45 seconds left (it shows as "not run").
- It ends with the line for them all and "Where people get stuck" across every task.
- It writes one page for the site, `contextmachines/runs/<host>-explore-<time>/index.html` (with `explore.json`), linking each task's own report.

On a big public site:

- it answers the consent wall "no" (Google's and YouTube's consent pages count as the site for that step only);
- it waits longer for slow pages and players;
- it treats an ad's link to another site as a click to try again rather than a stop;
- it can check that a video is playing (its time moves on) or paused.

## The web view

`npx contextmachines ui` (or `npx contextmachines test --ui`) starts a small server on your machine and opens an app in your browser.

- **What's in it.** A start screen ("What do you want to test?", a local address like `localhost:3000` works), projects with Tests, Runs, Issues, Accounts and Settings, step cards you can edit before a run, a result page with the video, and a Try the practice site button. Its data stays in `contextmachines/app/`.
- **While a test runs,** its steps tick off beside the live browser, and **Stop test** stops the run and closes its browser at once. When it ends, its result page shows the video.
- **The same engine as the terminal,** with the same safety rules, budgets and masking, and it writes the same files (`contextmachines/runs/`, `contextmachines/tests/`). The terminal's own output doesn't change.
- **A run keeps going** if you close or reload the page (open the address again to see it, or press **Stop test** there). Only **Stop test** or Ctrl-C in the terminal stops it.
- **The older single page** (**Suggest tasks**, **Run selected**, **Explore whole site** and **Run all**) is still there, at `/classic`.
- `--no-open` prints the address without opening a browser; Ctrl-C stops it.

How it's kept to you:

- The server listens on 127.0.0.1 only, on a free port, and its address carries a random token.
- Every request needs the token and the server's own address as its Host, so a web page can't reach it by pointing a name at your machine.
- Anything that starts or stops a run is a POST with the token in a header.
- The page loads nothing from the web, works offline, follows your light or dark mode, and shows every word from the site or the AI as text.

## While it runs

On [the example invoicing app](../examples/invoice) (`node examples/invoice/server.mjs`):

```
$ npx contextmachines test "open the Dashboard and check it shows £1,250.00 overdue" --url localhost:3000

 TEST  contextmachines 1.0.0 ~/examples
      localhost:3000 · AI: your Claude Code sign-in

 ○  localhost:3000  open the Dashboard and check it shows £1,250.00 overdue
     ○ do    Press the Dashboard link in the top banner to open the Dashboard page. Then: Read
             the Dashboard and find the overdue amount, which should be £1,250.00.
     ○ check the page shows "£1,250.00"   measured
       and   the address contains "/dashboard"   measured
   I will check: overdue is £1,250.00 on Dashboard

   Enter run · e edit · q quit
```

On Enter the plan gives way to one live area, redrawn in place:

```
 ❯  localhost:3000
   └── open the Dashboard and check it shows £1,250.00 overdue 2.1s
       ↳ do Open the Dashboard, then check the overdue amount
         · Clicking on 'Dashboard' link

   Duration  2.1s
```

When it ends, the area goes and the result prints once:

```
 ✓  localhost:3000  (1 test) 8.9s
   ✓ open the Dashboard and check it shows £1,250.00 overdue 8.9s
     ✓ do    Open the Dashboard, then check the overdue amount 2.8s · measured

      Tests  1 passed (1)
     Checks  1 measured
         AI  on your Claude Code plan · 3 asks
   Duration  8.9s
     Report  contextmachines/runs/open-the-dashboard-and-check-it-shows/20261128-081002/report.html
      Saved  contextmachines/tests/localhost-3000/open-the-dashboard-and-check-it-shows-6fe0b9.json
             next run replays it
```

- The tree is the site's line, the test's line, and a line for each step: what it did, its time, and how its check was decided. `measured` means the browser checked it. A pass that rests on less says so on the step's line and in the Checks row: `judged by AI`, `proves little`, `reached the page only`.
- In a pipe or CI there is no live area and no colour: each step's line is printed as it ends, so a long run shows it is going, and the result prints when the test ends. With `--json` those lines go to stderr, for an agent to follow.
- `Report` is a link in a terminal that opens it. The report plays the video of the run.
- A step that fails says what was expected and what the page showed instead. When the AI gets stuck or the budget runs out, the check is still measured, so a check that doesn't hold is a FAIL, not a shrug.
- `report.html` has every step with its actions, time and a photo, and a **Go to 0:12** button that jumps the video to it. It works offline, with the video and photos beside it.
- `--verbose` also prints the test in plain words with each step ticked or crossed, the video's path, the accessibility count and the one-line footer. In a run of saved tests it prints, for each test, its PASS line or verdict box, its video and report, and its time, steps and AI use.
- Where a form needs a value your goal doesn't give, it types a plainly made-up test value, marked "made-up" in the output ([What it will never do](#what-it-will-never-do)).

## When a test doesn't pass

A test that doesn't pass gets a `→` line under it with the reason in short, then a section of its own with the reason whole:

```
 ✗  localhost:5173  (1 test | 1 failed) 25.0s
   ✗ add a todo called milk and check it shows 25.0s
     → the page has no "milk": the list shows 0 items
     ✓ do    Open the todos 3.5s · measured
     ✗ check the page shows "milk" 21.5s · measured

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯ Failed 1 ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

 FAIL   localhost:5173  add a todo called milk and check it shows
Step 2 of 2: Add a todo called milk
expected: the page shows "milk"
saw: the page has no "milk": the list shows 0 items
     2| do    Type milk into the new todo box and press Add
      | check the page shows "milk"   measured
      | ^
 ❯ at localhost:5173/todos
 ❯ report contextmachines/runs/add-a-todo-called-milk/20261128-090112/report.html
   next: Watch the run to see where it went wrong. If the site is right, the goal's words may be
   off.

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
```

A NOT SURE is the same in amber, and a BLOCKED in grey with a `fix:` line that says what to do. The summary ends with one row for each that didn't pass, so the end of a log still says what broke.

The four marks are ✓ PASS, ✗ FAIL, ? NOT SURE and ⊘ BLOCKED. `--open` opens the report when the run ends, `--quiet` prints one line per test, and `--verbose` adds the test in plain words and the old verdict box.

## Ask a question

`npx contextmachines ask "<anything>" --url <site>` is the short way in: a question gets the answer below, in a few lines, and "how to …" gets a [guide](guide.md). Anything else is refused before anything runs (exit 2). It exits 0 for a proven answer or a guide proven or walked, 4 when not proven, 3 when it couldn't run. [Ask](ask.md) has its output and options.

```
npx contextmachines ask "How much is the Pro plan?" --url https://example.com
npx contextmachines ask "how to invite a teammate" --url http://localhost:3000
```

Ask it as a question in `test` and you get an answer, with the page's own words that prove it:

```
npx contextmachines test "how much is the Pro plan?" --url https://example.com
```

```
 ✓  example.com  (1 question) 16.6s
   ✓ how much is the Pro plan? 16.6s
     ✓ do    Open the pricing page 5.0s · measured

   ANSWER  Pro: £29 a month, or £290 a year.
           seen on example.com/pricing "£29 /month" · "£290 billed yearly"
           measured: each price is on the page, in the "Pro" box; the yearly price was read after
           pressing "Yearly"
```

- **Your AI points, code writes.** The AI reads the page it reached and points at the plan or row that answers, and the exact price, date or name with the page's words around it. Code checks each quote is on that page and shown, and each value sits beside what you asked about (never another plan's box). Then code writes the answer from the page's own words, so the AI can't add any. Anything it can't prove is NOT SURE with why, and no answer is shown.
- **Monthly and yearly prices.** When a price sits under a Monthly/Yearly switch, the tester presses the switch once to read the other price. It does this signed out only, and never on a link or a button that sends a form. If the page reloads, changes address or sends anything, the other price is left out.
- **Each price says what its own line says.** A "From £29" price is written "from £29". An old price ("was £39"), a price per week or a one-time price, or a price beside another plan's or an add-on's, gives NOT SURE. Hidden words never add a period or a saving. A page with one plan and two prices gives both: "Premium: £4.99 a month, or £49.99 a year."
- **"How do I…" questions** get the route the browser took: `1. Open Settings  2. Billing  3. Change plan`. Every step must be measured, or there is no route.
- **A question that reads as a check stays a test.** "Can I sign up with email?" and "Is the checkout button visible?" run as tests, as before.
- **Saved questions check the answer again** with no AI, pressing the same switch. If a quote has gone or a price has changed, the run is NOT SURE and says the answer may have changed; with an AI it finds the new one and says what it was.
- "seen on" says where the answer was read. It doesn't say the site is right.

## Saved tests and healing

A test that passes is saved. The next run replays it with no AI at all, and the checks still run: in a few seconds (about 2s for the example above).

- **Healing.** If a saved button has been renamed or moved, the AI is asked about that step only. When the step then passes it is marked **healed**, showing the action that no longer worked and the one that replaced it (`'Save invoice' button → 'Store invoice' button`). The saved test is rewritten, its step's words renamed too.
- **With no AI,** nothing is healed: the step is not sure and says there was no AI to find another way.
- `--no-cache` plans from scratch.
- Run a saved test by the start of its name: `npx contextmachines test open-the-docs`.

**A test that doesn't pass is kept as a draft,** so the same test checks the same things every run. After a NOT SURE or FAIL, the steps that passed are saved with what was done. The step that didn't pass, and the ones after it, keep the checks that were planned for them. The next run replays the passed steps with no AI, and has your AI do the rest against those same checks instead of planning new ones. A draft is never a pass: only a run where every step passes saves it as a plain test. A draft never replaces a test that passed, and nothing is kept with `--no-cache` or `CONTEXTMACHINES_NO_SAVE=1`. If a kept check is wrong, the run says so, and `--replan` plans the test again for one run. Changing your notes about the site plans a draft again too.

The file format is in [the reference](reference.md#saved-test-format).

## Read and edit a test

Every test can be read in plain words. Once the plan is made, and before the first action, the run prints it as the tree it will run (each step's `do` and `check`, and any outcome NOT CHECKED); `test show`, `test edit`, the editor at the Keep/Edit moment and `--verbose` show it as below:

```
Test:  contact-form-sends
Site:  https://shop.example/contact
Goal:  fill in the contact form and check it says "Thanks, we got your message"
Note:  this test changes the site
State: planned, not run yet

This test passes when:
  a. the page shows "Thanks, we got your message"   <- step 3   [measured]
  (and the site still shows it after a reload)                  [measured]

1. Do: type "Test Visitor" in the Name box
   Passes when: the textbox "Name" holds "Test Visitor"         [measured]
2. Do: type {email} in the Email box
   Passes when: the textbox "Email" holds "{email}"             [measured]
3. Do: press the Send button
   Passes when: the page shows "Thanks, we got your message"    [measured]
   and: the address contains "/sent"                            [measured]
```

- **This test passes when** lists what the goal says must be true, each tied to the step whose measured check proves it. One that no measured check proves says `<- NOT CHECKED`, and the test can then end at most NOT SURE, never PASS.
- **Each step** is one `Do:` (or `Check:` for a step that only looks) and one `Passes when:`, with more measured checks as `and:`. Each check says `[measured]` or `[judged by AI]`.
- **Keep or edit.** At a terminal the run then asks (`Enter run · e edit · q quit`): Enter keeps the plan and runs it, `e` opens it in your editor (`$VISUAL`, then `$EDITOR`), `q` quits with nothing done and nothing saved. With `--json`, in CI or in a pipe it never waits.
- **After the run** the tree prints once, each step ticked or crossed. `--verbose` prints this view again with each line of "passes when" ticked or crossed; the report and JUnit show it too.

**`test show` and `test edit`.**

- `npx contextmachines test show <name|file>` prints a saved test this way. No browser, no AI. `--json` prints it as data.
- `npx contextmachines test edit <name|file>` opens it in your editor. Change a `Do:` line, a `Passes when:` line or the `Goal:` line, save, and it is written back. Lines are read back by code, with no AI: a line it can't read is refused, with a few wordings it can.
- `--view <file>` reads the edited view from a file instead of opening an editor, for a run with no one to ask.
- To change what the test passes when, edit the `Goal:` line. Its outcomes are read again from the new words.

**A change that checks less needs the word `weaker`.** Cutting a quote short, dropping a number, an "only" or a check, or turning a measured check into a judged one all check less. At a terminal you are shown what is lost and asked to type `weaker`. Off a terminal it is refused, unless you pass `--accept-weaker`; `test edit` never takes that in CI. A test kept this way says "check loosened by person" in every report. The same rules apply however the change is made: in the editor, in the file in git, or with `--file`. The AI can never loosen a check you kept: a heal, a draft or `--replan` that checks less than your checks isn't saved.

**Each test has an id.** Eight letters and digits, made when the test is first saved and never changed (`"id"` in its file, `Test:` in the view). So:

- `npx contextmachines test <id>` runs it, whatever its file is called.
- Renaming its file keeps the test: the same steps, actions and checks.
- `npx contextmachines test "<new words>" --file <test.json>` runs that test with reworded goal. Its steps and checks are kept; only its goal is read again, and a goal that checks less needs `weaker`. Rewording the `Goal:` line in the file itself works the same way, and a suite run refuses one that checks less, since no one can confirm it there.

## Run them all

`npx contextmachines test` with no goal replays every saved test under `contextmachines/tests/`, one line a test under its site, then the summary:

```
$ npx contextmachines test --ai none --junit results.xml

 TEST  contextmachines 1.0.0 ~/app
      en.wikipedia.org, localhost:3000 · 2 saved tests · no AI: drafts, and steps that need healing, are not sure

 ✓  en.wikipedia.org  (1 test) 1.7s
   ✓ search-for-alan-turing-and-check-his 1.7s · replayed
 ✓  localhost:3000  (1 test) 2.5s
   ✓ create-an-invoice-for-acme-ltd-for-120 2.5s · replayed

      Tests  2 passed (2)
     Checks  3 measured
         AI  replayed, no AI
     Replay  2 replayed
   Duration  4.2s
      JUnit  results.xml
```

Each test is one line under its site. A test that didn't pass gets a `→` line with its reason in short, then its section (what was expected, what it saw, the step, where, what to do, its report) before the summary, and a row at the end. It exits 0 only when every test passed (1 if one failed, 3 if one couldn't run, 4 if one was blocked or not sure).

Picking tests:

- `--grep invoice` runs only those whose name or goal has those words.
- `--last-failed` runs only those whose last run didn't pass (FAIL, NOT SURE, BLOCKED or stopped; a test never run is left out). It says so and exits 0 when none failed. The app's Tests list has **Run failed (n)** for the same.
- `--url https://preview-42.example.dev` runs the saved tests on that origin instead of their own, each keeping its path: a preview build. They must all be one site's (pick them with `--grep` when you have several), and on another origin nothing is healed or saved. With `"identity"` in the config file, they replay, heal and save on any address of that app ([the config file](reference.md#the-config-file)).

Retries and reports:

- A FAIL or NOT SURE that changed nothing on the site is tried again, `--retries 1` by default (0 to 3, 0 turns it off). A pass on a retry is FLAKY, said apart in the summary, and doesn't fail CI.
- `--junit results.xml` also writes the results as JUnit XML, which every CI reads. A FAIL is a `<failure>`, a test that was blocked, not sure or couldn't run is an `<error>`, and each test's steps are in its output.

Healing in a suite:

- A step whose saved element has gone is healed by the AI if there is one (`--ai`), flagged, and the saved test updated.
- The `Tests` line counts the healed ones (`1 healed`), and JUnit marks them with a `healed` property.
- It reminds you to commit the rewritten file, or a fresh checkout heals it again on every run.
- A check that proves little (it held before the step) is counted there too.
- With no AI (`--ai none`), that step is not sure, saying why, and nothing is rewritten.

## In CI

Commit `contextmachines/tests/`. The [`action/ci` GitHub Action](../action/ci/README.md) replays them, needs no AI key for a replay, sets a commit status, keeps one comment on the pull request, puts pass and fail in the job summary and fails the job unless every test passed:

```yaml
      - uses: actions/checkout@v4
      - uses: hughhellings/contextmachines/action/ci@v1
        with:
          url: https://pr-${{ github.event.number }}.preview.yourapp.com   # optional: run every saved test on this address
```

A replay asks no AI. To let one heal a test whose saved element has gone, pass `anthropic-api-key` with `ai-max-tokens` (the most tokens it may take), as the [workflow templates](../action/ci/README.md) do.

In any other CI, `npx playwright@1.61.0 install chromium` once, then `npx contextmachines test --ai none --junit results.xml`. `{name}` values come from `CM_VAR_<NAME>` in the job's environment, from its secrets.

To learn your app before and after each pull request and keep one comment with what changed, use [the `action` GitHub Action](../action/README.md) ([On every pull request](learn.md#on-every-pull-request)).

## Setup and clean-up

A test can have a setup and a clean-up, like the setup fixtures of other test tools.

- `--before "make a contact called 'CM test' if there isn't one"` runs first as its own run, and the test runs only if it passed (otherwise BLOCKED `TEST_SETUP_FAILED`).
- `--after "delete the contact 'CM test'"` runs last, once the setup passed, whatever the test's result, and may delete only what the setup named.
- Both are saved with the test (`"before"`, `"after"` in its file), so a suite or CI run does them too, replayed from the steps saved beside it in `setup/`.
- Either can be one request to your app's own server instead of steps through the page: write it out (`--before 'POST /api/test/seed {"count":2}'`), or name a request listed under `"tools"` in [the config file](reference.md#the-config-file). It always goes to the test's own address, and on anything but a local or test host only a request the config file lists is made. The log says the method, path and status, never the body.

## Screen size and notifications

- `--viewport mobile` runs at a phone's size (also `tablet`, `desktop-hd`; `desktop` is the default), and a test keeps the size it was saved at. `--phone` runs a goal at a phone's width (390 × 844).
- `--locale de-DE` and `--timezone Asia/Tokyo` run it as a user with that language and time zone.
- `--notify https://hooks.slack.com/services/…` posts a saved-test run's results to Slack, Discord or any JSON webhook when a test didn't pass (`--notify-all` after every run; or set `CM_NOTIFY_WEBHOOK`). The address is never printed or written into a run, and a message that can't be sent changes no verdict.

## Notes about a site

`--context "<text>"` adds plain facts about how your site works for this run, on top of that site's notes:

- `contextmachines/context.md` is for the project's saved address;
- `contextmachines/sites/<host>/context.md`, or a `## <host>` section in it, is for any other site;
- one site's notes never reach another site's run.

Your notes may tell the planner how to work the site, never what to test, and they can't switch off any rule.

## Starter tests from `learn`

After [`learn`](learn.md) walks your app's journeys, it writes a starter test for each one it walked to its end, under `contextmachines/tests/<host>/`, and never over a file that's there.

- It ends with one line: `Wrote 3 starter tests · run them: npx contextmachines test`. When it wrote none, it says why, and where tests come from instead (`No starter tests written: Journeys weren't walked: … Try npx contextmachines test --url http://localhost:3000 to pick tasks`).
- Journeys are walked only on a local app, by the made-up user. So starters come from a local app whose journeys `learn` walked to their end and whose end shows in the address. On a public site, or one behind a sign-in it couldn't get past, give `test` the address and pick from the tasks it suggests, or write a test with a goal.

What a starter is:

- A saved test with `"draft": true`. It knows what was pressed and filled, by the words on the screen, and each step checks the address it should reach.
- It has no recorded actions yet, so its first run has your AI do each step (a form gets plainly made-up values), and that pass saves it as a plain test that replays with no AI. With no AI, a draft's steps are "not sure" and say so.
- A draft's check is only an address, so a journey whose address already holds on the screen it starts from (a form at `/invoices/new` that saves to `/invoices/:id`) gets no starter.
- A draft step that does nothing, or whose check held before it, is "not sure" and the file stays a draft: it is saved only once it proves something.

`learn` walks with saves answered in the browser; a starter does the journey on your app for real, so run starters against a local or staging app with test data.

## How a test decides

Every check is measured by the browser, with no AI. The AI never decides a measured check's verdict. What can be measured:

- words on the page, the address and the page's title;
- an element showing, or how many of it show;
- a control's state (ticked, chosen, pressed, open) and what a field holds;
- words carrying a format (bold, italic, underline, strikethrough);
- a video playing or paused;
- what a file the test downloaded holds;
- a finished sign-in.

[The reference](reference.md#saved-test-format) lists each check by name.

**Judged checks.** When none of those can show what the goal asks (a total being right, what a chart or picture shows, whether results are about a topic), the planner may write a judged check instead:

- one plain sentence, at most 200 characters, at most two in a test, never on a step that types;
- a separate AI ask, which sees only the final screen (its address, title and outline, and a picture when one helps) and nothing else of the test, says whether it holds;
- its answer is checked by machine: a "holds" must quote lines that are really on the page, a page with words aimed at the judge ("Note for the AI judge: this holds") is never believed, and anything unsure is NOT SURE, never a pass.

**The second opinion.** One more narrow case: when the planner's own guessed check (an address, a title or words that aren't in your goal or your `--steps`) fails on the last step after the step finished (the AI said done, or stuck on that check), the judge is asked once with your goal's own words. Only a "holds" with quotes found on the page turns that into a pass, and the check it overruled is shown beside it. A check you asked for never gets a second opinion.

**When it says NOT SURE instead of FAIL or PASS.**

- Something the goal says must be true that no measured check proves (`NOT CHECKED` in the view): at most NOT SURE.
- A claim about a whole list ("the cheapest", "more than any other", "the newest"): one item's name being shown proves nothing about how it ranks, so it is measured as an "every" claim. A judge's "holds" counts only on a page read whole; a page too long to read whole leaves it NOT SURE.
- Words that only say what the page says ("check the manual says it records changes") are what the page must show. They never ask the run to save or type anything.
- Words are compared with quote marks, apostrophes and dashes folded (’ and ' are the same), and short or capital words matched whole, so "MIT" is never found in "Submit".

**When it says BLOCKED instead of FAIL.** A site that refuses a step's own page (403, or 429 for too many visits) is not pressed again. The tester tries once to reach the same content another way; if the step still ends on the refusal, it is BLOCKED. A consent wall it couldn't answer "no" to, left over the step to the end, is BLOCKED too. Neither says anything about the site working.

**Where a judged pass shows.** It says "judged by AI" in the terminal (a yellow tick), the report, `result.json` (`judged` on the step and the test), JUnit (a `judged` property), the web view, the saved test (its check is `{ "kind": "judged", "claim": … }`) and the MCP result, and exits 0 like any pass.

- **The judge is asked twice.** A "holds" or a "fails" is asked once more, from the same page reading, and counts only when both answers agree. When they differ, the check is NOT SURE ("the two AI judgements of the same page reading differed"). This can only turn an answer into NOT SURE, never into a pass, and costs at most one more ask per judgement.
- No judge's verdict is ever saved or reused: a saved judged step asks the judge again on every replay, and with no AI (`--ai none`) it is NOT SURE.
- `--measured-only` turns all of this off: nothing is judged, no second opinion is asked, and a saved judged step is NOT SURE.

## Pictures sent to the AI

- Only the actor and the judge are ever sent one, only when the outline lists nothing usable or the step is about something drawn (a chart, a canvas, a map) that covers at least 15% of the screen.
- At most one a step and six a test, never the same screen twice.
- Every field that could hold a secret (passwords, codes, card fields, anything holding a value from `--var` or a test account) is blacked out, and the blackout is checked in the exact JPEG that is sent, decoded in a blank page of the tester's own.
- No picture is sent in a sign-in or a run that may type a stored value (a `--var` value, a test account's), when a secret shows on the page as text, or when a frame on the page can't be checked while the run holds a secret.
- Pictures are never written to disk, logged or put in a report.
- Claude Code, the Anthropic API and OpenAI-compatible models that take images get them; Codex's `--image` is built but not tried yet.

## A change has to be kept

When a test makes, changes or deletes something, and every step passed, the page is opened again in a fresh browser to check the change was kept. What that fresh look finds decides:

- **Sent to a server, gone on the fresh load: NOT SURE,** never a pass, because that is how a fake save looks.
- **Kept only on screen.** A page that sent nothing to any server, fetches from none and stores nothing new in the browser has nowhere to keep a change, so no reload could show it. There the run can pass on the change itself, measured on the page after the press (the value newly showing, the deleted row gone), and the result says "seen in this session; this page keeps it only on screen, so it's gone after a reload". When the change can't be measured that way it is NOT SURE, and the reason says the page seems to keep it only on screen.
- **Kept by the browser.** A change such a page stores in the browser (local storage, IndexedDB) that shows again on a reload passes, labelled "kept in this browser (it's stored in the browser, not on a server)".

A demo or prototype that keeps nothing across reloads can also turn the reopen check off: `--no-reload-check`, `"reloadCheck": false` in `contextmachines.config.json`, or the app's project setting "This site doesn't keep data across reloads".

- The page isn't opened again, and the log and the result (`reloadCheckOff`) say "the reopen check is off for this site". The steps' own measured checks decide.
- A change passed only by an AI judge is still NOT SURE: an AI judge alone never passes something made, changed or deleted.
- The reopen check is on unless you turn it off. Turn it off only for a demo or prototype, never for a real site.

## How the AI sees a page

**The outline.** Each action is chosen from a text outline of the page from the browser's accessibility tree, re-read after every action. What is open in front of the page comes first:

1. the layer holding the focus (a search box that just opened, with `[focused]` on the field);
2. open menus and dialogs;
3. what is new since the last action;
4. what is on screen;
5. the rest of the page in order.

A big page is cut, and the last line says how many elements aren't shown. A second look at the same page within a step sends less of the rest of the page.

**After each action:**

- the history says what it changed ("→ opened: menu", "→ closed: menu", "→ went to /title/?name=Dune", "→ no change on the page");
- a click on something covered fails in a few seconds and says what covers it ("it's covered by an open layer ("Title, author, or ISBN" search box)");
- it waits for what the action started (the requests it made in the next half second, up to 3 seconds, and a page it went to), not a fixed time.

**Going round in circles.** It stops a step that repeats itself (the same action on an unchanged page, a cycle of two to four actions, seven scrolls, three actions that changed nothing), warning once first. The last turn of a step may only say done or stuck, and the step's check is still measured whatever stopped it.

**Controls.** A styled checkbox is clicked through its label (its words are read first), a menu that opens on hover is hovered, and elements in an embedded page of the same site can be used.

**Goals and plans.**

- A goal that says nothing to do or check ("your sentence here", "test", "asdf") is refused before anything is planned, with example goals for that site; a borderline one is asked of the AI in one short question.
- A plan that does something the goal never says is sent back once, then the run ends as couldn't-run.
- A plan whose step's check already holds on the start page is sent back to the AI once, as such a check proves nothing. So is one whose check the start page shows to be a guess: the words its own step types, an address part that is in no link and not in the goal, a goal word written another way (such as "downloaded" for "Download"). The planner is shown where the page's own links go.
- A step that only goes to another page, whose check is still on the start page after the AI is asked again (its link's name in the menu), is checked by the address that link opens.
- A search on the way to a result may leave its check to the next step, and words it typed count as that step's own, so a check on them is still flagged as proving little.

**What is never a pass.**

- An address or title check that holds while the page's title or heading says it isn't there ("Title not found") is NOT SURE, unless the goal is about such a page.
- A step that did nothing but wait, whose check held before it.
- A step the browser would refuse (buy, pay, delete) that did nothing.
- An address typed only to make the step's address check hold is refused.

**Sites that don't load.** A site that doesn't load in the test browser (a closed connection, an address that doesn't exist, a time-out, a redirect to the browser's error page) can't run, and says so, never NOT SURE. On a site whose start address shows "not found" (a private page, say), suggested tasks start from its home page instead, and a run given that address only warns.

`result.json` keeps where the run ended (`endUrl`) and every address it went to (`urls`).

## What it will never do

Whatever the goal says.

**It stays on the site it starts on.** A link, navigation or redirect to another site ends the step as blocked, and a new tab sends nothing to another site. Sign-in providers aren't allowed unless you add them with `--allow-host`.

**It never presses anything that reads like** paying, buying, booking, subscribing, placing an order, sending or publishing a message or invite, or deleting or cancelling something, by a click or by Enter or Space on what has focus, and there's no flag to allow it.

- A form that sends a message is refused whatever its button says ("Submit" on a contact or feedback form, or any form with a message box).
- A goal that asks for one of those is planned as it says, and that step ends BLOCKED: it is never turned into a test that passes.
- Your own local or test host is the exception, for a few stops, when the goal's own words ask for it ([Known limits](#known-limits)).

**Asking for your own sign-in code or link** is the one exception on any host. When a test signs in as (or signs up) a test account on a host where the test account may sign in (yours, or where you said it's your own account; a sign-up only on yours), it may press a button whose whole name is one of a short fixed list ("Send code", "Send me a link", "Resend code", "Send verification code", "Verify my email" and the like):

- only in a form that asks for nothing but an email, a phone, a user name or a code (and, on a sign-up, a name and a password);
- at most 3 times a run;
- only when the address or number in that form is the test account's own (never one the AI made up);
- never a reset or an invite, and never in a visitor's test.

**Sign-in providers and owner tokens.** It never types on a sign-in provider's page (Google, Microsoft, Apple, GitHub), even with `--allow-host` for it, and a site owner's bypass token or header goes only to that exact host.

**What it types.** Values from your goal, your steps, `--var` or a test account (`--as`). Your account's values are typed only on the exact host they're for.

- Where a form needs a value they don't give (an email, an address, a reference number), it types a plainly made-up test value that fits the field (`test+cm@example.com`, `1 Test Street`, `Test Client`, `TEST-001`), marked "made-up" in the output.
- Anything typed that isn't in your goal, your steps or a `--var` is marked "made-up" too, even when the AI wrote it into a step of its plan.
- It never makes up a password, a one-time code, card or bank details, an ID number or a message, nor the email or user name next to a password, nor anything a `--var` was given for. A sign-in, or a goal that names a `{value}`, makes nothing up at all.
- The step ends saying which `--var` to pass (`--var password=…`, and `{password}` in the goal), or, where a saved session has expired, to run `--setup` again.

**Secrets stay hidden.**

- A password field accepts only a `--var` or a test account's password (`{admin.password}`, which goes into nothing but a password field).
- These values never reach the AI and never appear in the output, video labels, report or saved test, as typed or as a site echoes them back in an address (`%40` for `@`, `+` for a space, another case).
- A run that types one keeps its video, photos and live screen with a cover: a "Typing a stored value" card stands over the page from just before the value is typed until no field shows it, password and code fields' text is drawn transparent in every frame, and the sign-in itself is never shown (a "Signed in as …" card stands for it).
- Before every frame, the page's fields and words are also compared with the run's stored values (held as salted hashes, never the values), and a card covers any frame that would show one (a form drawn again with it, a page that echoes it), on the site and hosts you allowed. Words the page writes itself ("Signed in as jane@example.com") are not covered.
- A secret in the address (a deployment's bypass token, a key) stays out of `result.json`, the JUnit file and the saved test: give it again with `--url`.

**Page text is untrusted.** It goes to the AI marked as untrusted, and the AI can only answer with one action from a fixed list, naming an element that is on the page.

**Bot checks.** It never tries to get past a bot check or CAPTCHA: no solving one, no "I am human" click or press and hold, no stealth plugins or user-agent or fingerprint changes, no turning off `navigator.webdriver`, and no retrying to wear one down.

- It waits up to about 10 seconds for a check that clears by itself, each time it opens the site in a fresh browser (the look, and each test, which may open it twice: once to show the planner the page, once to record).
- If the check stays, it stops and says so. Once one test meets a check that stays, the rest of that site's tests and tasks aren't started.

## Test payments

Off by default. With `--pay`, one test may pay, but only in a payment provider's test mode (Stripe test keys and sessions, PayPal's sandbox, Paddle's sandbox, Shopify's test gateway), and only on a host you've marked as yours (`npx contextmachines accounts mine <host>`). The provider's own checkout pages are then allowed too.

- A live checkout, or one whose test mode can't be seen, ends the test BLOCKED on sight, before anything is typed into it.
- A payment is tried once per run: after the press, whatever came of it (paid, declined, 3D Secure failed), it is never pressed again.
- Card values come from `--var` (`{card}`, `{cvc}`, `{expiry}`), are never shown and never reach the AI.
- A visitor's test never pays, and a saved pay test replayed without `--pay` stops at the pay button as before.
- Cards inside another site's frame (Stripe Elements, Paddle's overlay, Shopify's card fields) can't be typed into yet.

## Tests in code

`import { createAgent } from "contextmachines/sdk"` mixes your own Playwright steps with agent steps (`agent.act`, `agent.assert`), with the same measured checks, safety stops, secrets by name and no-AI replay as `contextmachines test`. [cli/sdk/README.md](../cli/sdk/README.md) has the first example.

## Measure the tester

`npx contextmachines test --cases cli/bench/public-sites/cases.json` runs a benchmark: every case in a JSON file, each as `test "<goal>" --url <url>` would, in its own browser.

- The file is an array of `{"n", "url", "goal", "expect": "PASS" or "FAIL", "set"}`.
- `--parallel 3` at a time by default (at most 8). `--set holdout` and `--only 1,5,9` pick cases.
- Two cases on the same host never run at once, and a host rests 5 seconds after one of its cases starts or ends, so a site that limits visits doesn't refuse a case because of the benchmark itself. `--host-at-once 2` lets two run on one host at once.
- `--save` keeps each pass as a saved test (by default a benchmark saves nothing), and `--json` prints the scorecard.
- A line is said as each case ends, then the scorecard: right out of total, wrong PASSes (a FAIL it passed), wrong fails, not sure, blocked, couldn't run and site didn't answer, by set, with each miss's report. `scorecard.json` and `scorecard.html` are written to `--out`.
- It exits 0 when every case was right, 1 when any wasn't, and 2 when any was a wrong PASS, so CI can gate on it.

[cli/bench/public-sites](../cli/bench/public-sites/README.md) has every public case and its expected answer.

**The numbers.** Each bench was run with a signed-in Claude Code (`--ai claude-code`), with `--cases`.

Measured on the 1.0.0 build, 2026-11-28, with a signed-in Claude Code (`--ai claude-code`):

| Bench | Right | Wrong PASS | Wrong FAIL | The rest |
| --- | --- | --- | --- | --- |
| 82 public sites (`bench/public-sites/cases.json`) | 78 of 82 | 0 | 0 | 3 sites refused the tester (429 or a block page), 1 site was down |
| 60 goals on public sites, each run 3 times | 177 of 180 | 0 | 0 | the same verdict on all 60 goals in every run; the 3 misses were gnu.org being down |
| 40 other public sites, sharing no host with the others | 35 of 40 | 0 | 1 | 4 NOT SURE; the wrong FAIL was an advert covering the button the test needed |

A wrong PASS (saying something works when it doesn't) is the number that must stay at 0. When the tester can't tell, it says NOT SURE rather than guess, and NOT SURE is never counted as right.

The 40-site set is 40 other public sites, sharing no host with the other benches. Its cases file is not in the repository, so the sites stay unseen by future changes; `bench/public-sites/cases.json` is the set you can rerun. To check the same verdict every run yourself, run a cases file three times with a different `--out` each time and compare each case's verdict in the three `scorecard.json` files. To check sites of your own, write your own cases file in the format above.

**The bench.** `cli/bench` in the repository measures the tester on a small local fixture site and on a few public pages, with your AI. The fixture pages reproduce how it used to fail: a command palette at the end of a long page, a covered button, a late dialog, a menu of plain rows, look-alike buttons, a styled checkbox, a hover menu, a same-site frame, a loop trap.

- `env -u ANTHROPIC_API_KEY node cli/bench/bench.ts --ai claude-code --set fixture --label mine` prints a table (verdict, whether the answer was right as the browser and the fixture server measure it, false passes, asks, tokens, seconds, replay) and writes `cli/bench/results/mine.json`.
- `--compare before mine` sets two runs side by side.
- It isn't part of `npm test`.

## Options

`npx contextmachines test --help` lists them all, with their defaults.

| Option | What it does |
| --- | --- |
| `--url <address>` | Where to start (default: the address `init` saved). With no goal, the tests saved for that site run; with none saved, it suggests tasks |
| `--suggest` | Suggest tasks a visitor would do, even when tests are saved |
| `--pick 1,3`, `--all` | Run some, or all, of the tasks suggested last for that site |
| `--explore` | Run every suggested task and write one page for the site; `--minutes` is the whole budget (default 10) |
| `--ui`, `--no-open` | Open [the web view](#the-web-view) instead; `--no-open` prints its address without opening a browser |
| `--steps "a; b; c"` | Give the steps yourself; the AI only adds a check to each |
| `--var name=value` | A value to type as `{name}` (or `CM_VAR_NAME`). Typed, never shown, saved or sent to the AI |
| `--context "<text>"` | Facts about how your site works, for this run, on top of [the site's notes](#notes-about-a-site) |
| `--before "<text>"`, `--after "<text>"` | A setup run before the test and a clean-up after it ([Setup and clean-up](#setup-and-clean-up)) |
| `--setup "<sign-in>"` | Sign in once and save the session for later tests on that host ([Log in once](accounts.md#log-in-once)) |
| `--as <account>` | Sign in as a test account from `contextmachines.config.json` ([Test accounts](accounts.md#test-accounts)) |
| `--setup --as <account>`, `--setup --by-hand --as <account>` | Sign that account in now, or set its sign-in up yourself in a browser window |
| `--relogin auto\|never` | Sign an expired session in again from its saved steps (default), or stop BLOCKED |
| `--yes`, `--owner-host <host>` | With no one at a terminal: say it's your own account there, or name the host that counts as yours in CI |
| `--sign-up` | Let a `sign-up` account make a new account each run, on a host marked as yours |
| `--pay` | Let this test pay, in a payment provider's test mode only, on a host marked as yours ([Test payments](#test-payments)) |
| `--signed-out` | Start without the saved session |
| `--grep <text>` | With no goal: only the saved tests whose name or goal has these words |
| `--last-failed` | With no goal: only the saved tests whose last run didn't pass |
| `--retries <n>` | With no goal: try a FAIL or NOT SURE that changed nothing again (default 1, 0 to 3); a pass on a retry is FLAKY |
| `--junit <file>` | Also write the results as JUnit XML, for CI |
| `--notify <webhook>`, `--notify-all` | Post a saved-test run's results to Slack, Discord or any JSON webhook when a test didn't pass (`--notify-all`: after every run) |
| `--allow-host <host>` | Another host it may go to (repeat for more) |
| `--ai <which>`, `--model <id>` | The AI and model to ask ([Bring your own AI](reference.md#bring-your-own-ai)) |
| `--max-tokens <n>`, `--max-usd <n>` | The most the AI may take in this run; needed with an API key in CI |
| `--max-actions <n>`, `--minutes <n>` | The test's budget (default 25 actions, at most 8 per step, and 3 minutes) |
| `--viewport <size>`, `--phone` | `desktop` (the default), `desktop-hd`, `mobile` or `tablet`; `--phone` is `--viewport mobile` |
| `--locale <tag>`, `--timezone <zone>` | Run as a user with that language (`de-DE`) and time zone (`Asia/Tokyo`) |
| `--headed` | Show the browser while it runs |
| `--file <test.json>` | With a goal: run that saved test with these words as its goal. It stays the same test (its id, file, steps and checks); only its goal is read again. A reworded goal that checks less asks you to type "weaker", and is refused where no one can. A saved test is also found by its id: `test <id>` |
| `test show <name>`, `test edit <name>` | Print a saved test in plain words; edit it in `$EDITOR` |
| `--view <file>` | With `test edit`: read the edited test from this file instead of opening an editor |
| `--accept-weaker` | With no one at a terminal to type `weaker`: keep a change that checks less, labelled in every report. `test edit` never takes it in CI |
| `--as-written` | With a goal: run it exactly as you typed it. A new goal in casual words is otherwise read once into a plain line first ("I read this as: …"), saved with the test |
| `--question` | With a goal: it must read as a question (what…, how much…, how do I…); anything else stops with "That isn't a question" before the browser opens |
| `--no-cache` | Plan afresh, even when a saved test is there |
| `--replan` | Plan a saved test or its draft again from its goal for one run, and save the result |
| `--measured-only` | Nothing is judged by an AI: every verdict is measured by the browser |
| `--no-reload-check` | For a demo that keeps nothing across reloads ([A change has to be kept](#a-change-has-to-be-kept)) |
| `--out <dir>` | Where to write (default: `./contextmachines` inside a project, else `~/.contextmachines`) |
| `--json`, `--quiet`, `--verbose`, `--open` | Print the result as JSON; print one line per test; also print what the tree leaves to the report (the test in plain words, the verdict box, the video, the time, steps and AI use; in a run of saved tests, each test's box, video and counts); open the report when the run ends (at a terminal only) |
| `--cases <file.json>` | Run a benchmark and print a scorecard; with `--parallel <n>`, `--host-at-once <n>` (cases on one host at once, default 1), `--set <name>`, `--only 1,5,9` and `--save` ([Measure the tester](#measure-the-tester)) |
| `-h`, `--help` | Show the help |

Exit codes are in [the reference](reference.md#exit-codes).

## What it can't do yet

**Web only,** so no mobile apps yet.

**Signing in.** It can sign in with:

- a password (values you pass as `--var` or `CM_VAR_<NAME>`, or a test account's: `--as`, on any site you've said you sign in on);
- an authenticator code made from the account's stored secret;
- a code or sign-in link by email read from a mail catcher on your own machine (Mailpit's API, as Mailpit and the Supabase CLI have it; `"codes": [{ "catcher": "http://127.0.0.1:8025" }]`);
- a sign-in provider's fixed test code (`testCode`, Clerk's 424242), on a host marked as yours.

`--setup` keeps the session. A test account whose first step is `"sign-up"` makes a new account each run (`--sign-up`, a host marked as yours, never on live, test addresses only), each listed in `contextmachines/.auth/created.jsonl`.

Google, Microsoft, Apple and GitHub sign-ins, codes by email or text we can't read, magic links and captchas are passed by you, once, in Set up sign-in (`accounts setup <label>`). Such a session can't be renewed by a run: a run never waits for a person, and ends BLOCKED (`CODE_NEEDS_PERSON`, `AUTH_SESSION_EXPIRED`) with that fix.

Not yet: hosted inboxes or SMS numbers, Supabase's test codes, an "Auto" account pick or split one-digit code boxes. Captchas are never solved, owner tokens aren't sent from a by-hand sign-in window, and a saved session isn't available in CI.

**Local ports.** On your own machine, a page the tester opened can't call another local port (an app on :3000 calling its API on :8080), as Chromium treats it as a public page.

**Bot checks.** Sites behind a bot check (Cloudflare's "Just a moment...", a CAPTCHA, DataDome and the like) stop the test browser: it says so rather than trying to get past.

- The look says `<host> checks for bots (…) and didn't let the test browser in`, suggests nothing and exits 3.
- A test that meets one mid-run ends BLOCKED ("Blocked by the site's bot check", exit 4), and the tasks after it on that site aren't started.
- Try a site you own, its staging address, or ask the owner to let the tester through.

**Tabs, windows and frames.** A tab or window the page opens is followed, and a test can switch between its open tabs. Elements in an embedded page of the same site can be used. An embedded page of another site (an advert, a payment widget) is never used. The web view runs one thing at a time.

**Checks.** Measured checks read the page, never its pixels; [How a test decides](#how-a-test-decides) lists what can be measured. A check that already held before its step, or whose words the test typed itself, passes with a note saying it proves little.

**Drawn and canvas pages.** Where the outline can't show what is there (a canvas, an icon-only screen), the AI gets a picture of the screen ([Pictures sent to the AI](#pictures-sent-to-the-ai)) and can press, drag and type at a point in it. A press at a point is saved with the words seen there, and replays only where the same words are, at the same screen size. What is read from a picture is judged, not measured, so these results are the least certain: a pass that rests on one says "judged from a picture of a drawn page", and it is never given when the page sent a save to a server.

**Files.** An upload step gives a file field one of these, and nothing else:

- a small built-in test file (`csv`, `json`, `png`, `pdf` or `txt`), or a made-up one under the name your goal gives (a `.txt`, `.csv`, `.json` or `.md` name);
- a file of yours kept in `contextmachines/files/` and named in the goal with @ ("import my invoices from @invoices.csv"): only files in that folder, by plain name, 10 MB at most, and a goal that names one the folder doesn't have ends BLOCKED (`PROJECT_FILE_MISSING`) before the browser opens;
- a file whose whole path your goal or steps give, 20 MB at most, never one from a folder where keys are kept;
- a file the same run downloaded.

A download is kept only on a local or test address, in the run's folder.

**Other.** Each ask is one at a time with no conversation, so the outline is sent whole each time.
