# Your first 5 minutes

This page walks you through the first run on the small invoicing app that ships in this repository. You will ask it a question and get a proven answer, have it write a guide, then break the app and see the guide's check catch it.

**Trying your own site instead?** Run `npx contextmachines` in a terminal and type its address at the first question. Everything below works the same there.

You need Node 22 or newer, a clone of this repository, and an AI: a signed-in Claude Code or Codex, or an API key ([Bring your own AI](reference.md#bring-your-own-ai)). The browser downloads once, after asking.

## 1. Start the example app

From the root of your clone:

```bash
node examples/invoice/server.mjs
```

It prints `Tally at http://localhost:3000`. Leave it running and use a second terminal for the rest. To use another port, run `PORT=3001 node examples/invoice/server.mjs`.

The app has no dependencies and stores nothing. [examples/invoice](../examples/invoice) says more about it.

## 2. The first run

```bash
npx contextmachines
```

One question a line, a safe default, Enter moves on:

1. **Which site?** Type `localhost:3000`. It checks the page loads.
2. **Which AI should do the work?** What it found on this machine, a signed-in Claude Code or Codex first. With only one, it's said, not asked.
3. **What do you want to know or do on localhost:3000?** A box to type in, with up to three suggestions under it: a question a visitor would ask first, then how to do something they'd do. ↑/↓ moves the marker, and Enter on an empty box takes it. Or type your own.

```
◆  What do you want to know or do on localhost:3000?
│  Ask a question, or say how to do something
│  › How much is overdue?
│    How to create an invoice
│    How many invoices are overdue?
│  ↑/↓ to pick one, or type your own · Enter to ask
└
```

The suggestions are written by your AI from what is on the page, so yours may differ. Press Enter on the question. It shows the plan, then runs it as a signed-out visitor:

```
◇  What do you want to know or do on localhost:3000?
│  How much is overdue?
│
│  Running it as a signed-out visitor · AI: Claude Code
│  Plan
│    1. Open the Dashboard and read the overdue amount
│   ✓ How much is overdue? 9.2s · saved
│   ANSWER  £1,250.00
│           seen on localhost:3000/dashboard "£1,250.00"
│           measured: the quote is on the page, in the same box as what was asked about
│    Report    contextmachines/runs/…/report.html
│
│  Saved: npx contextmachines test runs it again with no AI
│
└  Next: npx contextmachines ask "How much is overdue?" --url http://localhost:3000, to ask again
```

- **ANSWER** is shown only when code found the page's own words for it, beside what you asked about. When it can't, you get `? NOT SURE` and why, never a guess.
- **Report** is one HTML page with each step, a photo of the page and the video of the run.
- In a project folder (your clone is one), it then asks **Let your coding agent use this?** For the example, choose None: nothing is written.

## 3. Ask it again, from the command line

`ask` takes a question or how to do something, in one line:

```bash
npx contextmachines ask "How much is overdue?" --url localhost:3000
```

```
✓ ANSWER  £1,250.00
  Seen   localhost:3000/dashboard "£1,250.00"
  Report contextmachines/runs/how-much-is-overdue/20261202-091500/report.html
  Next   npx contextmachines ask "How much is overdue?" --url http://localhost:3000, to ask again
```

It exits 0 for a proven answer and 4 when there is none, so a script can tell. [Ask](ask.md) has the rest.

## 4. Get a guide

Ask how to do something and you get a step-by-step guide, written from the live site:

```bash
npx contextmachines ask "how to add a new client" --url localhost:3000
```

```
✓ 3 steps · proven
  Guide  contextmachines/guides/localhost-3000/add-a-new-client/guide.html · …/guide.md
  Next   npx contextmachines guide check add-a-new-client checks it again, with no AI
```

Open `guide.html`: each step has a photo with the control to press highlighted. The guide's top line says one of three things:

- **Proven**: every step ran, its check was measured by the browser, and the end page was confirmed.
- **Walked**: every step was done and measured, but the end page wasn't confirmed. Look at the last photo.
- **Not proven**: a step failed or was blocked, and it says where.

A last press that can't be taken back (send, delete, pay) is shown highlighted and never pressed.

## 5. Break the app, and check the guide

Open `examples/invoice/index.html` and change the menu link's words `Clients` to `Customers`. The app reads the page when it starts, so stop it (Ctrl+C) and start it again:

```bash
node examples/invoice/server.mjs
```

Check the guide:

```bash
npx contextmachines guide check add-a-new-client
```

It replays the guide's saved test with no AI. The link it presses is gone, so it says the guide is broken at that step and exits 1. The guide itself is left as it was. With `--ai claude-code`, an AI may find the renamed link: then it says **changed**, puts a redraft in the guide's `draft/` folder, and `npx contextmachines guide accept add-a-new-client` takes it.

Undo the edit (`git checkout examples/invoice/index.html`), restart the app, and check again:

```
✓ How to add a new client · still works
```

## 6. Next steps

- **Your own site.** Run `npx contextmachines` in your app's folder. After the first result it offers to let your coding agent use it.
- **From your coding agent.** The MCP server gives it `ask_site`, `write_guide` and `check_guide` ([Coding agents and MCP](agents.md)).
- **Keep guides true in CI.** Commit `contextmachines/guides/` and check them after every deploy ([Keep guides true in CI](guide.md#keep-guides-true-in-ci)).
- **Test what should work.** `npx contextmachines test "<what should work>" --url <your address>` gives PASS or FAIL, measured by the browser ([Testing with test](test.md)).
