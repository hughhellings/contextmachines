# Safety and privacy

**What `test` will never do, whatever the goal says.** It stays on the site it starts on. It never presses anything that reads like paying, buying, booking, subscribing, sending, publishing or deleting, and there's no flag to allow it on a real site: that step ends BLOCKED. On your own local or test host (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`, `*.test`) a few of those stops are lifted when the goal asks. It never makes up a password, a code or card details, and it never tries to get past a bot check or CAPTCHA. [What it will never do](test.md#what-it-will-never-do) has every rule.

**`learn` is read-only.** Every request goes through one rule first: it goes out only if it can be shown to be a read. Saves are answered in the browser unless you pass `--create`, and risky buttons aren't pressed. A GET that writes behind an innocent name can't be told from a read, so use a test account or staging when signed in ([How it stays read-only](learn.md#how-it-stays-read-only)).

**No telemetry.** Context Machines collects nothing about you or your runs, and there is no account. The only connections it makes are:

- **the site you point it at**, through the browser, including whatever that site's pages load themselves (scripts, fonts, images), and any other host you allow with `--allow-host`;
- **the AI it uses**, if any: the one you set with `init` or `--ai`, otherwise the first you already have, and none with `--ai none` (with `--ai ollama` it stays on your machine). What it sends is in [What the AI sees](reference.md#bring-your-own-ai);
- **a webhook you set** with `--notify` (or `CM_NOTIFY_WEBHOOK`), which gets a saved-test run's results;
- **Playwright's browser download**, once, when you say yes to it in `init`, `learn`, `test`, `ui` or `accounts setup`, or run `npx playwright@1.61.0 install chromium`.

A signed-in Claude Code or Codex is its own program, with its own settings for what it reports to its maker; Context Machines starts it with only the question.

**Security.** What it guarantees, and what it doesn't:

- With `--login` or `--session` it acts as that account. Values typed into forms by `learn` are test values, never yours, and no field's value is sent to the AI.
- Source code goes to your AI only on a yes. `.env` files, paths that name a secret and files holding anything shaped like one stay here. That check goes by shape, so it can't catch everything: a plain-word password in a comment or a key split into parts can still go.
- A stand-in user reaches no server: only your dev server's files leave that browser. That holds for the journeys, the one pass that presses.
- A `PRODUCT.md` you edited is never overwritten: that run's goes in `PRODUCT.new.md` beside it.
- The site's own JavaScript runs in the browser as it would for any visitor, inside the browser's own sandbox. If that sandbox can't start (a container without user namespaces), it warns once and runs without it. Point it at sites you'd visit.
- Secrets in the address you give it (a user name and password, a bypass token) are left out of everything it writes and prints, and out of the Action's comment.
- A saved sign-in (`.session.json`) is a live credential: it is written readable only by you (on Windows, with its folder's permissions) and kept out of git by the output folder's `.gitignore`. Don't share it. So are the sessions `test` saves in `.auth/` ([Accounts and sign-in](accounts.md)).

Report a vulnerability privately: [SECURITY.md](../SECURITY.md).

## How it decides PASS

- Each step passes only when its check holds, measured by the browser: words on the page, the address, the title, an element, a control's state or what a field holds.
- The AI plans the steps and picks each click. It never decides a measured check.
- When no measured check fits (a total being right, what a chart shows), a separate AI that sees only the final screen may judge it, and the result says "judged by AI" wherever it is shown. `--measured-only` turns that off.
- A judged check counts only when the AI judge says the same thing twice. When the two answers differ, it is NOT SURE.
- Each thing the goal says must be true (a quote, a number, an outcome) is tied to a measured check. One that nothing measures shows as NOT CHECKED, and the test can end at most NOT SURE.
- When it can't tell, the answer is NOT SURE, never a pass. [How a test decides](test.md#how-a-test-decides) has the details.
