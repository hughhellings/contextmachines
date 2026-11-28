# The packages

Five packages are the CLI's engine: they hold everything `cli/` and `action/` run. None is published on npm: the CLI's build bundles them into one file.

| Package | What it is |
| --- | --- |
| `scanner/` | The learner. It drives the browser over a site, answers every save itself, presses buttons, fills forms, photographs screens and records findings. |
| `snippet/` | The script the learner puts in each page. It reads a page's structure, normalises addresses and redacts values. |
| `understanding/` | Turns what the learner saw into screens, actions and journeys (`src/learn/`, `src/features/`), and holds the AI's reading of them. |
| `schemas/` | The shape of everything the snippet records, checked wherever it's read. |
| `rules-core/` | The expressions behind a site's rules, and the shape of a field, shared by the snippet and the understanding. |

## Parts that are more general than the CLI needs

Some of what these packages export is more general than the CLI needs today, so the CLI doesn't use all of it yet.

- **The snippet can send what it records to an address** (`transport.ts`), and has code for deciding and guiding (`decide.ts`, `guide.ts`). The learner runs the whole script, so that what it reads is what the script really collects, points it at an address that doesn't exist (`.invalid`) and catches what it sends inside the browser. Nothing leaves your machine.
- **The site learner is written to hold more than one site** (`understanding/src/learn/learner.ts`). The CLI only ever has one.
- **`understanding/src/guidance/` holds more than the CLI uses.** The CLI reaches a few of its rules, such as which pages aren't part of the product, and the rest of each file comes with them.
- **`scanner` and `understanding` are separate packages.** The first needs a browser. The second works from recorded events alone.

To find where something is in the CLI's own code, start at the table in [CONTRIBUTING.md](../CONTRIBUTING.md).
