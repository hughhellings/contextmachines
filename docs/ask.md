# Ask a site with `ask`

`ask` is the short way in. Point it at any website and ask how something works or how to do something:

```bash
npx contextmachines ask "How much is the Pro plan?" --url https://yourapp.com
npx contextmachines ask "how to invite a teammate" --url http://localhost:3000
```

- **A question** gets an answer only when the page's own words prove it, with the report that shows where.
- **"How to …"** (also "how do I …", "how can I …" and "show me how to …") gets a step-by-step [guide](guide.md), written from the live site and proven there.
- **Anything else** is refused before anything runs, saying how to ask (exit 2).

The words are sorted by code, the same way every time, with no AI. A real browser does the rest, signed out unless `--as`, under the same safety rules as `test`.

## A question

```
✓ ANSWER  Pro: £29 a month, or £290 a year.
  Seen   yourapp.com/pricing "£29 /month"
  Report contextmachines/runs/how-much-is-the-pro-plan/20261202-091500/report.html
  Next   npx contextmachines ask "How much is the Pro plan?" --url https://yourapp.com, to ask again
```

Or, when it can't prove one:

```
? NOT SURE  Couldn't find the answer on the page it reached
  Report contextmachines/runs/how-much-is-the-pro-plan/20261202-091500/report.html
  Next   see why in contextmachines/runs/how-much-is-the-pro-plan/20261202-091500/report.html
```

- **Your AI points, code writes.** The AI points at the part of the page that answers. Code checks each quote is on that page, shown, and beside what you asked about (never another plan's box), then writes the answer from the page's own words, so the AI can't add any.
- **Casual words** ("pro price?") are read once into a plain question, and that line is shown before the run.
- **"Seen"** says where the answer was read. It doesn't say the site is right.
- A question is run as `test --question` runs it, and saved, so asking again checks the answer with no AI. [Ask a question](test.md#ask-a-question) has the detail: prices under a Monthly/Yearly switch, and how a saved answer is checked again.

## How to do something

"How to …" goes to `guide`, with its usual lines:

```
✓ 4 steps · proven
  Guide  contextmachines/guides/localhost-3000/invite-a-teammate/guide.html · …/guide.md
  Next   npx contextmachines guide check invite-a-teammate checks it again, with no AI
```

## Proven, Walked, Not proven

| Level | A question | A how-to |
| --- | --- | --- |
| **Proven** | `✓ ANSWER`: every quote was found on the page | every step ran, was measured by the browser, and the end page was confirmed (or proven up to a last press it stopped before) |
| **Walked** | | every step was done and measured, but the end page wasn't confirmed |
| **Not proven** | `? NOT SURE`, or the run's FAIL or BLOCKED, with why; no answer is shown | a step failed, was blocked or judged only by an AI |

A run that passes but carries no answer the page proves is not proven too.

## Options

| Option | What it does |
| --- | --- |
| `--url <address>` | the site to ask (default: the address `init` saved) |
| `--as <account>` | sign in as a test account from `contextmachines.config.json` first; without it, signed out ([Accounts](accounts.md)) |
| `--dir <dir>` | where tests, runs and guides go |
| `--ai`, `--model`, `--headed`, `--minutes` | as for `test` |
| `--yes` | with `--as`: say yes to signing in on this host, with no one at a terminal to ask |
| `--json` | the answer or the guide, its verdict and its paths as JSON: `kind` is `answer` or `guide`, with `ok`, `exit` and `verdict` |

## Exit codes

| Code | What it means |
| --- | --- |
| `0` | a proven answer, or a guide proven (in full or up to a last press it stopped before) or walked |
| `2` | something typed wrong, or words that are neither a question nor how to do something |
| `3` | it couldn't run: no browser, no AI, or the site didn't load |
| `4` | not proven: no answer the page proves, or a guide that isn't proven or walked |
| `130` | stopped with Ctrl-C |

## From a coding agent

The MCP server's `ask_site` is the same answers engine for a question, and `write_guide` writes a guide ([Coding agents and MCP](agents.md)).
