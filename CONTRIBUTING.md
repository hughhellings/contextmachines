# Contributing

Thanks for looking. This is how to run it from source, where things live, and the two rules that matter most here: every finding must be provable, and a fix fixes the technology, not one site.

## Set up

The published package runs on Node 22 or newer (CI tries 22, 24 and 26). To develop, use Node 22.18 or newer (CI uses 26): it runs the TypeScript sources directly, so there is no build step until you package it.

```bash
git clone https://github.com/hughhellings/contextmachines.git
cd contextmachines
npm install
npm run build:snippet            # the browser snippet the learner reads pages with
npx playwright install chromium
```

Rebuild the snippet whenever you change `packages/snippet`.

## Run it

```bash
node examples/invoice/server.mjs &                                    # a small app to learn, at localhost:3000
node cli/contextmachines.ts learn http://localhost:3000 --out /tmp/cm --minutes 1
node cli/contextmachines.ts test "create an invoice for Acme Ltd for 120 and check it opens as a draft" --url localhost:3000/invoices/new
node cli/contextmachines.ts diff before/map.json after/map.json
```

Set an AI key (or be signed in to Claude Code or Codex) to get the AI reading; `--ai none` runs without one. `node examples/invoice/server.mjs --changed` serves the same app after a change, for trying `diff`.

To build the package that goes to npm (one bundled file, the snippet and a `package.json`, in `cli/dist`):

```bash
npm run build -- --version x.y.z
```

## Test

```bash
npm run typecheck                       # tsc --noEmit -p .
npm test                                # every test
npx vitest run --project scanner        # one project
node --test cli/report.test.ts          # one of the CLI's own tests
npm run check                           # typecheck, snippet build, tests and the package build
```

The vitest projects are named after their folders in `packages/`. The `scanner` tests drive a real browser against a small local site (`packages/scanner/test/fixture-site.ts`) that records every request it receives, so a test can prove what never reached it. The CLI's, the app's (`cli/app/`) and the Action's tests use `node:test`; many drive a real browser against local fixture pages they serve themselves, and none needs a network, an AI or a secret.

## Where things are

| Path | What it is |
| --- | --- |
| `cli/contextmachines.ts` | The command: arguments, help, exit codes, running the learner and the understanding, the terminal output, and `diff` |
| `cli/test-command.ts` | `test` and `ui`: the goal and its options, the AI's plan and steps, the terminal output, the report, the video and the saved test |
| `cli/start-command.ts` | The guided start (`npx contextmachines` with nothing after it): the site, the AI, the tasks to pick, and the workflow it can write |
| `cli/doctor.ts` | `doctor`: whether this machine is ready, checked without starting anything |
| `cli/mcp.ts`, `cli/mcp-tools.ts`, `cli/agent-setup.ts` | `mcp`: the tester as an MCP server, its tools, and how `init` adds it to a coding agent's settings |
| `cli/accounts.ts`, `cli/accounts-command.ts` | Test accounts: where their secrets live (never in the config), hosts marked as yours, and the `accounts` command |
| `cli/app/` | The local app `ui` opens: its data and API (`app/data/`), its screens (`app/ui/`), and what it drives (`app/engine/`: exploring a site, planning a test as steps, the sign-in hand-over and masking) |
| `packages/scanner/src/tester/` | The tester's engine: a run (`run.ts`), acting on the page and the safety stops (`act.ts`), the page outline the AI reads (`observe.ts`), measured checks and the proof a save was kept (`proof.ts`), the AI judge (`judge.ts`), waiting and recovering (`waitfor.ts`, `recover.ts`), and the recording (`record.ts`) |
| `cli/understand.ts` | The understanding, run on this machine: what the learner saw, turned into screens, actions, journeys and the AI reading |
| `cli/report.ts` | What it writes: `PRODUCT.md`, `map.json`, `report.html`, and the `diff` markdown |
| `cli/predictions.ts` | "Might trip people up": predictions from plain rules over the map |
| `cli/ai.ts` | Bring your own AI: picks one (`pickAi`) and asks it the question; the signed-in coding agents (`claudeCode`, `codex`) are here |
| `cli/providers/` | The AIs reached with a key: one table of them (`index.ts`), a file per wire format, retries (`http.ts`), keeping keys out of errors (`scrub.ts`) and the spend cap (`spend.ts`) |
| `cli/sdk/` | Tests in code: the same engine from your own test files ([its README](cli/sdk/README.md)) |
| `cli/bench/` | Measures the tester on local fixture sites and on public pages (`bench/public-sites/`) |
| `cli/init.ts` | The guided setup, and `cli/wordmark.ts`, the mark it opens with |
| `cli/project.ts` | What a folder is: which app, how it starts, how people sign in, whether it's running |
| `cli/repo.ts` | The only code that reads a repository: what may go to the AI |
| `cli/code-map.ts` | The code read: claims from the source, each checked against a line of it, kept apart as read, not seen |
| `cli/build.mjs` | Bundles the CLI with esbuild for npm |
| `action/` | The product-diff GitHub Action: learns before and after, keeps one comment on the pull request |
| `action/ci/` | The saved-tests GitHub Action: replays them on a pull request or a preview, sets a commit status and keeps one comment; its workflow templates are in `workflows/` |
| `packages/scanner/src/scan.ts` | The learner: drives the browser, stops every save, presses buttons, fills forms, photographs screens, records issues |
| `packages/understanding/` | The understanding the CLI uses: the site learner (`src/learn/`), features and the AI reading (`src/features/`) |
| `packages/snippet/` | The browser snippet: reads page structure, normalises addresses and redacts values. The learner runs the real one. |
| `packages/schemas/`, `packages/rules-core/` | Shared contracts for what the snippet records |
| `docs/` | The documentation beyond the README: `test`, `learn`, accounts and sign-in, coding agents, safety and privacy, and the reference |
| `examples/` | The invoice app with a run's output, and the Action's workflow |
| `skills/contextmachines/` | The skill coding agents install with `npx skills add hughhellings/contextmachines` |

Edit the docs at the top of the repository (`README.md`, `CHANGELOG.md`, `PRIVACY.md` and the rest): the copies in `cli/` are generated from them. The README keeps to the quick start and a summary; the detail goes in the pages in `docs/`, and every test option is in the table in `docs/test.md`.

## Adding an AI provider

A provider is an `Ai` (`cli/ai.ts`): a model name, how it's named to the person (`via`), and `ask(system, question, schema)`, which returns the answer as JSON text. The answer is checked against what was seen by the same code whatever AI gave it (`checked` in `packages/understanding/src/features/describe.ts`), so a provider only has to ask.

- **An AI reached with a key** is one row of `PROVIDERS` in `cli/providers/index.ts`: the wire format it speaks, how it's named, the environment variables that hold its key, its address, and the models to start with. A server that speaks the OpenAI chat format needs only that row (`wire: "openai"`).
- **A new wire format** gets its own file in `cli/providers/`, beside `anthropic.ts`, `openai.ts`, `gemini.ts` and `ollama.ts`, and a name in `Wire`.
- **A signed-in coding agent** gets its own function in `cli/ai.ts`, like `claudeCode` and `codex`.
- Then add it to `AI_CHOICES`, decide where it falls in the order `pickAi` tries (signed-in coding agents first, then keys, so a key left in the shell never bills for a run a subscription covers), and add it to the table in `docs/reference.md` (Bring your own AI).

A provider that bills per token is marked `paid`, so a run with no one watching needs a spend cap before it starts (`cli/providers/spend.ts`).

A provider must send only the question: never the person's own settings, tools or connected servers, and never a value from the site.

## Adding a kind of finding

Issues found while exploring are recorded by the learner, in `packages/scanner/src/scan.ts`, as it presses and loads things. The CLI shows them in the terminal, in `PRODUCT.md`, in `map.json` and as new or fixed in `diff`.

A finding must be **provable**: something the browser saw happen, such as a status code, a thrown error, or a press after which nothing on the page or the network changed. Never an opinion about design or wording. If two careful people could disagree about it, it isn't a finding. (A guess about where people may get stuck belongs in `cli/predictions.ts`, labelled as a prediction.)

Every new kind comes with a test in `packages/scanner/test/` against the fixture site that has both:

- **the real thing**, which it must report, and
- **traps**: things that look like it but aren't, which it must not report. For "does nothing", a button that opens a menu, one whose only effect is a request, one that changes the page a moment later. For "request fails", a 404 the page expects, or an error on another address.

A kind that fires on a trap doesn't ship. A false alarm costs more trust than a missed issue.

## Fixing the technology, not one site

When it gets a site wrong, the fix is a general rule, not a special case:

1. **Write down the principle** the fix implements, in a plain-English comment beside it.
2. **Show it holds beyond one site:** at least two real sites that behave that way, or a well-known web pattern. Say which in the pull request.
3. **No site-specific hosts, words or selectors** in the code. A test fixture may imitate a site; the product code may not name one.
4. **Add the trap test** that would have caught the mistake, and keep the old traps passing.

If a test fails, the question is what the product does wrong, not how to make the test pass.

## Style

Match the code around you: its names, how much it comments, and comments in plain English that say why. No new dependencies unless there's no other way. Anything it prints or writes goes through the same helpers (`safe()` for terminal text, `redact()` for addresses, `cell()` in the Action's markdown), because the site's text is untrusted.

## Issues

Search first: someone may have reported it. A good report has:

- the command you ran, and the output of `npx contextmachines --version`
- your Node version (`node --version`) and operating system
- whether the site is public, so we can run it ourselves (the fastest way to a fix)
- what it printed, with **anything private redacted**: output holds the site's own text, addresses and screen names

A wrong or missed finding has its own form. Security problems go to [SECURITY.md](SECURITY.md), never to a public issue.

## Pull requests

Keep them small and say what changed for the person running it. `npm run check` should pass. If you changed what the CLI prints or writes, paste a before and after. Add a line to the top (next-version) section of `CHANGELOG.md` for anything a user would notice.

## Releases

A maintainer releases by giving the top (next-version) section of `CHANGELOG.md` its `## x.y.z - <date>` heading with the real date, setting `action/version.txt` and `action/ci/version.txt` to the same version, and pushing a `vx.y.z` tag. The release workflow checks the tag against both, builds and packs that version, tries the packed package on the example app, publishes it to npm with Trusted Publishing (the npm package's trusted publisher must be set to this repository's `release.yml`), makes the GitHub release from the CHANGELOG section, and moves the Action's tag. That tag follows the major (`v1` moves to 1.0.1, 1.1.0…; 2.0.0 starts `v2` and leaves `v1` alone); it only ever moves forward, and a pre-release moves none.

## License

Context Machines is licensed under Apache-2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)). Contributions are accepted under the same license (inbound = outbound, as section 5 of the license says): by opening a pull request you agree your contribution is licensed under Apache-2.0. There is no CLA to sign.

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).
