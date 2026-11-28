# Your first 5 minutes

This page walks you through one test on the small invoicing app that ships in this repository. You will see a PASS, break the app, and see a FAIL.

**Testing your own app instead?** Run `npx contextmachines init` in its folder: it asks for your site and your AI, runs your first tests, then offers to set the project up for your coding agent. Or let your coding agent do it, with the prompt in [Set up with your coding agent](../README.md#set-up-with-your-coding-agent).

You need Node 22 or newer, a clone of this repository, and an AI: a signed-in Claude Code or Codex, or an API key ([Bring your own AI](reference.md#bring-your-own-ai)). The browser downloads once, after asking.

## 1. Start the example app

From the root of your clone:

```bash
node examples/invoice/server.mjs
```

It prints `Tally at http://localhost:3000`. Leave it running and use a second terminal for the rest. To use another port, run `PORT=3001 node examples/invoice/server.mjs`.

The app has no dependencies and stores nothing. [examples/invoice](../examples/invoice) says more about it.

## 2. Run one test in plain words

Say what should work, in one sentence:

```bash
npx contextmachines test "open the Dashboard and check it shows £1,250.00 overdue" --url localhost:3000
```

It plans the steps, shows them, then runs them in a real browser:

```
  contextmachines · localhost:3000 · AI: your Claude Code sign-in
  open the Dashboard and check it shows £1,250.00 overdue
  I will check: overdue is £1,250.00 on Dashboard

  Test:  open-the-dashboard-and-check-it-shows-6fe0b9
  Site:  http://localhost:3000/
  Goal:  open the Dashboard and check it shows £1,250.00 overdue
  State: planned, not run yet

  This test passes when:
    a. overdue is £1,250.00 on Dashboard   <- step 1              [measured]

  1. Do: Press the Dashboard link in the top banner to open the Dashboard page. Then: Read the Dashboard and find the overdue amount, which should be £1,250.00.
     Passes when: the page shows "£1,250.00"                      [measured]
     and: the address contains "/dashboard"                       [measured]

  ✓ 1  Open the Dashboard, then check the overdue amount               2.8s

  Test:  open-the-dashboard-and-check-it-shows-6fe0b9
  Site:  http://localhost:3000/
  Goal:  open the Dashboard and check it shows £1,250.00 overdue
  State: ran: PASS

  This test passes when:
  ✓ a. overdue is £1,250.00 on Dashboard   <- step 1              [measured]
    ✓ goal's end check: held ("overdue" shows "£1,250.00" on the "Dashboard" page)

  ✓ 1. Do: Press the Dashboard link in the top banner to open the Dashboard page. Then: Read the Dashboard and find the overdue amount, which should be £1,250.00.
       Passes when: the page shows "£1,250.00"                    [measured]
       and: the address contains "/dashboard"                     [measured]

  ✓ PASS  the page shows "£1,250.00"  · measured
  Ended on  http://localhost:3000/dashboard

  ▶ Watch it  contextmachines/runs/open-the-dashboard-and-check-it-shows/20261128-081002/run.webm
    Report    contextmachines/runs/open-the-dashboard-and-check-it-shows/20261128-081002/report.html
    Saved     contextmachines/tests/localhost-3000/open-the-dashboard-and-check-it-shows-6fe0b9.json · next run replays it
  Accessibility: no accessibility issues found on 2 pages
  8.9s · 1 of 1 step · on your Claude Code plan
```

## 3. Read the result

- **PASS, measured.** `measured` means the browser checked it, not the AI: the page really shows "£1,250.00" and the address really contains "/dashboard". A PASS always rests on a measured check.
- **This test passes when** lists what your goal says must be true, and which step proves each part.
- **Watch it** is a video of the run. Open it to see what the tester did.
- **Report** is one HTML page with each step, what was checked, and a photo of the page.
- **Saved** is the test as a file in `contextmachines/tests/`. The next run replays it with no AI, so it is fast and gives the same answer every time. You can read and edit it ([Read and edit a test](test.md#read-and-edit-a-test)).

## 4. Break the app on purpose

Open `examples/invoice/index.html` and change `£1,250.00` to `£1,520.00`. It appears twice: in the Overdue card and on invoice INV-1042. Change both.

The app reads the page when it starts, so stop it (Ctrl+C) and start it again:

```bash
node examples/invoice/server.mjs
```

Run the same test again:

```bash
npx contextmachines test "open the Dashboard and check it shows £1,250.00 overdue" --url localhost:3000
```

It replays the saved test. The check no longer holds, so it asks the AI to try to finish the step. The AI can't make the page show the right amount either, so the test fails:

```
  contextmachines · localhost:3000 · replay
  open the Dashboard and check it shows £1,250.00 overdue
  I will check: overdue is £1,250.00 on Dashboard

  Opening the site…
  Test:  open-the-dashboard-and-check-it-shows-6fe0b9  id a93b660d
  Site:  http://localhost:3000/
  Goal:  open the Dashboard and check it shows £1,250.00 overdue
  State: saved, replaying now

  This test passes when:
    a. overdue is £1,250.00 on Dashboard   <- step 1              [measured]

  1. Do: Press the Dashboard link in the top banner to open the Dashboard page. Then: Read the Dashboard and find the overdue amount, which should be £1,250.00.
     Passes when: the page shows "£1,250.00"                      [measured]
     and: the address contains "/dashboard"                       [measured]

  ✗ 1  Open the Dashboard, then check overdue amount shown             12.7s
       Clicking on 'Dashboard' link
       the saved actions stopped short: what this step's saved actions were for
       (its check didn't hold after them): asking the AI to finish it

  Test:  open-the-dashboard-and-check-it-shows-6fe0b9
  Site:  http://localhost:3000/
  Goal:  open the Dashboard and check it shows £1,250.00 overdue
  State: ran: FAIL

  This test passes when:
  ✗ a. overdue is £1,250.00 on Dashboard   <- step 1              [measured]

  ✗ 1. Do: Press the Dashboard link in the top banner to open the Dashboard page. Then: Read the Dashboard and find the overdue amount, which should be £1,250.00.
       Passes when: the page shows "£1,250.00"                    [measured]
       and: the address contains "/dashboard"                     [measured]

  ────────────────────────────────────────────────────────────────────────
   FAIL      Step 1 of 1: Open the Dashboard, then check overdue amount shown
   Expected  the page shows "£1,250.00"
   Saw       "£1,250.00" isn't anywhere on the page; the nearest words on it: "£1,520.00"; what the tester saw: The Dashboard is open and shows Overdue as £1,520.00 (2 invoices), not £1,250.00, so the step's check is not met and I can't change the data to make it show
   Where     localhost:3000/dashboard
   Next      Watch the run to see where it went wrong. If the site is right, the goal's words may be off.
  ────────────────────────────────────────────────────────────────────────
  Ended on  http://localhost:3000/dashboard

  ▶ Watch it  contextmachines/runs/open-the-dashboard-and-check-it-shows/20261128-101708/run.webm
    Report    contextmachines/runs/open-the-dashboard-and-check-it-shows/20261128-101708/report.html
    Saved     contextmachines/tests/localhost-3000/open-the-dashboard-and-check-it-shows-6fe0b9.json · replayed (--no-cache to plan afresh)
  Accessibility: no accessibility issues found on 2 pages
  13.6s · 0 of 1 step · on your Claude Code plan
```

The box says what was expected, what was on the page instead, and where. It exits 1, so a script or CI job stops here. A failed run never replaces the saved test that passed.

Undo the edit (`git checkout examples/invoice/index.html`) and restart the app.

## 5. NOT SURE and BLOCKED

**NOT SURE** means the tester could not measure that the goal was done, so it won't call it a pass. A save that isn't kept after a reload is one example. It is a real answer, not an error: watch the run, then make the goal more precise or check by hand.

**BLOCKED** means something stood in the way: no account, a bot check, or the safety stop before paying, sending, posting or deleting on a real site. The result says what stopped it and what to do next.

[When a test doesn't pass](test.md#when-a-test-doesnt-pass) and [How a test decides](test.md#how-a-test-decides) have the details.

## 6. Run all saved tests

With no goal, `test` replays every saved test in `contextmachines/tests/`:

```bash
npx contextmachines test
```

```
  contextmachines · 1 saved test · contextmachines/tests · AI for drafts and healing: your Claude Code sign-in

  ✓ PASS     open-the-dashboard-and-check-it-shows-6fe0b9 · localhost:3000 · 1/1 steps · 1.7s · replayed, no AI

  Tests  1 passed · 0 failed · 0 not sure · 1.8s · no AI
```

[Run them all](test.md#run-them-all) has the options, such as running only the ones that failed last time.

## 7. Next steps

- **Your own site.** Run `npx contextmachines init` in your app's folder for the guided setup, or `npx contextmachines test "<goal>" --url <your address>`. [Testing with test](test.md) covers it in depth, and [Accounts and sign-in](accounts.md) covers pages behind a login.
- **From your coding agent.** The last question of `npx contextmachines init` adds the skill and the MCP server for your agent, after listing every file. `init --yes` does it without asking. [Coding agents and MCP](agents.md) has the details.
- **In CI.** Commit `contextmachines/tests/` and replay them on every pull request, with no AI needed. [In CI](test.md#in-ci) shows how.
