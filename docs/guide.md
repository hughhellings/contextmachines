# Guides with `guide`

`guide` writes a step-by-step guide for any site, from the live site, and proves it there. `npx contextmachines ask "how to …"` does the same ([Ask](ask.md)). Say what a person wants to do. A real browser finds the route, does each step, and writes the guide, with a photo per step and the control to press highlighted.

```bash
npx contextmachines guide "how to invite a teammate" --url http://localhost:3000
```

```
Finding the route…
✓ 4 steps · proven
  Guide  contextmachines/guides/localhost-3000/invite-a-teammate/guide.html · …/guide.md
  Next   npx contextmachines guide check invite-a-teammate checks it again, with no AI
```

## What it writes

In `contextmachines/guides/<host>/<slug>/`:

| File | What it is |
| --- | --- |
| `guide.md` | the steps in Markdown, each with its photo |
| `guide.html` | the same as one page that works offline (the photos are inside it) |
| `img/step-N.png` | a photo per step, with the control to press highlighted |
| `guide.json` | the steps, the highlight boxes, the verdict and when it was checked |
| `check.json` | the last `guide check`: its verdict and when |
| `test.json` | the saved test that checks it again: the guide's own, never one of your tests under `tests/`, and never run by a plain `test` suite |
| `draft/` | only while a changed guide waits for `guide accept`: the redraft, its `changes.md` and, after a heal, its new test; or a guide written again that wasn't proven, kept beside the proven one |

`--out docs/guides` also copies the folder into your docs (a try kept as a draft copies nothing).

## When it says proven

A guide's top line says one of three things:

- **Proven on &lt;date&gt;**: every step ran, its checks were measured by the browser, and the end page was confirmed as what the guide is for.
- **Walked on &lt;date&gt;**: every step was done and its own check measured, but the end page wasn't confirmed. Look at the last step's photo.
- **Not proven**: a step failed, was blocked or judged only by an AI, or the run stopped; it says where.

Proven also needs the guide to show every action the run did. A guide is never walked when it asks for a fact (a price, a date) and none was read, nor at a bot wall. The run is saved as the guide's own test (`test.json` in its folder), so `npx contextmachines guide check <guide>` checks the route again with no AI. A guide proven up to a last press it stopped before is saved too, up to that press: the press is kept as the place it stops, and is never made on a replay. That test is never healed or planned again, even with `--ai`: if the press it stops before is gone, the step is BLOCKED. Write it again with `npx contextmachines guide "<how>" --url …`: writing a guide always plans its route fresh from what it is for, and never replays its saved test (`guide check` does that). A run that proves it, in full or up to its last press, replaces the guide and its test. One that comes out lower than the guide there (not proven over a proven or walked guide, walked over a proven one) leaves that guide and its test as they were and puts the new try in `draft/`, for `guide accept` to take if you want it. A walked guide's test holds every step, so `guide check` walks it again.

## Check it again

```bash
npx contextmachines guide check invite-a-teammate   # or --all
```

```
✓ How to invite a teammate · still works
```

It replays the guide's saved test with no AI, so a site that hasn't changed costs nothing. One line per guide:

| Line | What it means |
| --- | --- |
| **still works** | every step ran as the guide says and was proven again. Its photos and its Proven line are refreshed; nothing else changes. A guide proven up to a last press is checked to that same press and keeps those words. A walked guide whose same steps are proven now still works, and becomes proven. |
| **still walks** | a walked guide walked again the same way: every step done and checked, the end page still not confirmed. |
| **changed** | the route was proven again, but not as the guide says it: a control renamed, or a step added or gone. Or a proven guide now only walks: "the end is no longer confirmed". The redraft goes to the guide's `draft/` folder, with `changes.md` showing the steps old and new. The guide itself is never overwritten. |
| **broken at step N** | the route no longer works there. The guide is left as it is. |
| **not proven** | a guide that was never proven is never said to still work. |
| **couldn't check** | no saved test, or the run couldn't start or finish: it says why, like a sign-in it didn't have, a bot wall, block page or deploy protection in the way, or no browser. |

A check that writes no redraft takes away an older one, so `guide accept` only ever takes the last check's.

`--ai claude-code` lets an AI find a control that has gone, as `test` does; without it, a control it can't find is broken. Read the redraft, then take it:

```bash
npx contextmachines guide accept invite-a-teammate
```

`guide accept` writes the draft over the guide, and the draft's test over the saved one, keeping the test's id. A draft comes from a check that healed a change, or from writing a guide again when the new try wasn't proven. Accepting a draft that isn't proven says "guide updated, not proven", and its check is recorded as not proven, never "still works"; a walked draft says "guide updated, walked". With no draft it says so and changes nothing.

| Exit code | `guide check` | `guide accept` |
| --- | --- | --- |
| 0 | every guide still works, or still walks | the guide was updated |
| 1 | a guide is broken, or was never proven | |
| 2 | something typed wrong | something typed wrong, or no draft to accept |
| 3 | a guide couldn't be checked: no saved test, no browser, a sign-in it didn't have, a bot wall, block page or deploy protection, or the site didn't load | |
| 4 | a guide changed, or its end is no longer confirmed, and its redraft waits for `accept` | |

`--json` prints each guide's verdict and paths. `--url <address>` checks the guides on another address (a preview or a deploy), each guide's path kept, as `test --url` runs saved tests there: nothing is healed or saved, and the guide keeps its own address.

## Keep guides true in CI

Commit `contextmachines/guides/` (each guide's test is in its folder), then copy [the guides workflow](../examples/github-action/contextmachines-guides.yml) to `.github/workflows/`. After every deploy that succeeds (your host sends it: Vercel, Netlify and others), it checks each guide on the address that was deployed:

```bash
npx contextmachines guide check --all --url "$SITE_URL"
```

It fails the job when a guide is broken, was never proven, or couldn't be checked. A changed guide is a warning, not a failure: the job's `guide-redrafts` artifact has only each changed guide's `draft/` folder, with its `changes.md`, laid out as in `contextmachines/guides/`. Nothing in it is already in your project, so download it into that folder from your project's folder, read the redraft, then take it and commit the guide:

```bash
gh run download <run id> --name guide-redrafts --dir contextmachines/guides
npx contextmachines guide accept invite-a-teammate
```

(Or unzip the artifact from the run's page into `contextmachines/guides/`. A `draft/` left there by a check of your own is taken by `guide accept` first, or delete it.)

A preview behind Vercel's deployment protection says couldn't check: its bypass secret is sent only to a host listed under `"sites"` and marked as yours ([Accounts](accounts.md#your-own-site-behind-a-firewall-or-bot-check)), and a preview's address changes with each deploy. Check production deploys only (the `if` left in the workflow as a comment, which reads the deploy's own production flag, never an environment's name), or turn the protection off for previews. To check every pull request instead, start your app in the job and use the `pull_request` trigger left in the workflow as a comment, with `SITE_URL` set to your app's address. The check asks no AI, so it needs no key.

## Steps that can't be taken back

A guide stops before a last press that can't be taken back: send, invite, delete, pay, place an order. That step shows as **Press Invite (not pressed)**, highlighted, and the guide says it is proven up to that step. It uses the same rules `test` uses to refuse those presses.

A guide never makes that press, signed in or not. A stop anywhere other than the last press is never called proven.

## Personal data

Every photo in a guide masks email addresses, phone numbers and avatar images, on top of the password and card fields every run masks. If a page can't be masked (it is too big to read whole, or it changed while the photo was taken), that step gets no photo and is marked as weak. The step words mask the same things, and a typed value is only ever shown as its placeholder, like `{email}`.

## Signed in

A guide is written signed out. To write one behind a sign-in, use a test account from `contextmachines.config.json`: `--as admin` ([Accounts](accounts.md)).

## For coding agents

The MCP server has `write_guide` (what the guide is for, and the address), `check_guide` (a guide's name, or `all`) and `list_guides` (with each guide's last check). They return the guide's Markdown or its verdict (`walked` for a walked guide), and the paths, never a typed value ([Agents](agents.md)).

## Options

| Option | What it does |
| --- | --- |
| `--url <address>` | the app to write it for (default: the address init saved) |
| `--as <account>` | sign in as a test account first |
| `--out <dir>` | also copy the guide's folder into this docs folder |
| `--dir <dir>` | where tests, runs and guides go |
| `--ai`, `--model`, `--headed`, `--minutes`, `--allow-host` | as for `test` |
| `--measured-only` | no check is ever judged by an AI: every verdict is measured by the browser |
| `--yes` | with `--as`: say yes to signing in on this host, with no one at a terminal to ask |
| `--json` | the verdict, the Markdown and the paths as JSON |
