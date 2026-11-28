# Public-site benchmark

82 checks on public websites that need no login, each with the answer a careful person would give. They are here so anyone can see what the tester was measured on, and run the same checks themselves.

- **original** (20) and **fresh** (32): the first 52 cases, written and run while the tester was being improved.
- **holdout** (30): written afterwards, on sites and pages the first 52 don't use.

About a quarter of the cases expect FAIL: their goal makes a claim the page contradicts ("check it says he was born in 1950"). Those are the ones that catch a tester that passes too easily.

## Format

`cases.json` is a JSON array, one object per case:

| Field | What it is |
| --- | --- |
| `n` | The case number, 1 to 82 |
| `set` | `original`, `fresh` or `holdout` |
| `url` | The public page the test starts on |
| `goal` | The one-sentence goal, exactly as given to `npx contextmachines test` |
| `expect` | The right answer: `PASS` or `FAIL` |
| `truth` | (holdout cases) What the page actually showed when the case was written, so a reader can tell why `expect` is what it is |

## Running them all

```bash
npx contextmachines test --cases cli/bench/public-sites/cases.json
```

Each case runs as `test "<goal>" --url <url>` would, in its own browser, 3 at a time (`--parallel 8` at most). Two cases on the same host never run at once, and a host rests a few seconds after one of its cases starts or ends, so a site that limits visits doesn't refuse the next case because of the benchmark's own scheduling. `--host-at-once 2` lets two run on one host at once, which is quicker when many cases share a host that doesn't limit visits. `--set holdout` runs one set and `--only 1,5,9` (or `2-4`) the cases named; the run flags (`--ai`, `--model`, `--minutes`…) go to every case. A line is printed as each case ends:

```
✓  12  right  PASS  (expected PASS)  31s  demoqa.com · Choose Green…
✗   7  WRONG PASS  (expected FAIL)  44s  books.toscrape.com · Open the Travel category…
·   5  NOT SURE  (expected PASS)  58s  gov.uk · Search for renew a passport…
```

then the scorecard (right/total, wrong passes, wrong fails, not sure, blocked, couldn't run, site didn't answer, median and total time, by set, and each miss with its report), written to `scorecard.json` and `scorecard.html` in `--out` (default `./contextmachines`). Nothing is saved as a test unless `--save` is given. `--json` prints the scorecard. Exit 0: every case right; 1: a case wasn't; 2: a wrong PASS.

Any file of the same shape works: write your own cases for your own site.

## Running a case

```bash
npx contextmachines test "<goal>" --url "<url>" --json
```

`--json` prints the result as one object; its `verdict` is `pass`, `fail`, `not_sure` or `blocked`.

## Scoring

- **Right**: the verdict matches `expect`.
- **False pass**: `pass` where `expect` is `FAIL`. This is the number that must stay at 0.
- **NOT SURE** or **BLOCKED** is never counted as right, and never as a false pass.

Measured on the 1.0.0 build, 2026-11-28, with `--ai claude-code`: 78 of 82 right, 0 false passes, 0 wrong fails, 0 NOT SURE. Of the other 4, 3 sites refused the tester (429 or a block page) and 1 was down.

## Things to know

- These are live websites. Pages change: a version number, a release table or a price can move after a case was written, and the `truth` line shows what was there then. A case whose page has changed should be fixed or dropped, not argued with.
- The tester holds back on real sites: it never presses a Remove or Delete button there, so a case that asks for one may end NOT SURE or BLOCKED.
- Each case takes about 30 seconds and uses your AI.
