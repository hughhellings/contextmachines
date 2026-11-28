# Accounts and sign-in

How `test` signs in: once with `--setup`, or as a test account you describe in `contextmachines.config.json`. A sign-in that can't happen ends BLOCKED with [a code and its fix](#sign-in-codes), never a FAIL of your test.

- [Log in once](#log-in-once)
- [Test accounts](#test-accounts)
- [Set up sign-in by hand](#set-up-sign-in-by-hand)
- [Your own site behind a firewall or bot check](#your-own-site-behind-a-firewall-or-bot-check)
- [Managing accounts](#managing-accounts)
- [Signing in on a site that isn't yours](#signing-in-on-a-site-that-isnt-yours)
- [Sign-in codes](#sign-in-codes)

## Log in once

A test behind a sign-in starts signed in after one `--setup`:

```bash
npx contextmachines test --setup "log in with {email} and {password}" --url localhost:3000/login --var email=me@example.com --var password="$PW"
```

**How it signs in.** Like any test, typing only what it was given: nothing is made up in a sign-in, and an email or user name next to a password is never a made-up one. Unless the goal says what to check (`… and check it says Signed in as`), it passes only when it is really signed in: no password or code field shows, and the page says nothing like "check your email", "enter your code" or "wrong password".

**What it saves.** On a PASS it saves the browser's session (cookies and storage) to `contextmachines/.auth/<host>.json`:

- owner-only (mode 600), git-ignored (the line is added to `contextmachines/.gitignore`, and `init` adds `contextmachines/.auth/` to yours), and never printed;
- every test on that host after it, one or the whole suite, starts signed in; `--signed-out` starts without it;
- the sign-in's steps are kept beside the session (`.auth/<host>.setup.json`), so the next `--setup` replays them with no AI.

**Values.** They come only from `--var` or the environment as `CM_VAR_<NAME>` (`CM_VAR_PASSWORD` is `{password}`), and a `{name}` nobody gave stops the run before it starts. They are masked everywhere. The sign-in run keeps its video and photos like any run: every box a value is typed into is drawn as dots (seen painted before the first key, and kept as dots after), so the page shows and the values don't.

Use a test account: the session is as good as the password while it lasts. When it expires, a test that lands on the sign-in form says so and to run `--setup` again.

## Test accounts

Describe your test accounts in `contextmachines.config.json`, with no secret in it (it is safe to commit), mark the host as yours once, store each secret, and run a test `--as` an account:

```json
{
  "accounts": {
    "admin": {
      "first": "password",
      "username": "admin@example.test",
      "password": { "keychain": true },
      "totp": { "keychain": true },
      "signInPage": "/login",
      "signedIn": { "text": "Sign out" },
      "whenToUse": "Has billing access",
      "howToSignIn": "Open the account menu, then sign in"
    },
    "member": { "first": "email-code", "username": "member@example.test", "codes": [{ "catcher": "http://127.0.0.1:8025" }], "signedIn": { "url": "/app" } },
    "new-user": { "first": "sign-up", "codes": [{ "catcher": "http://127.0.0.1:8025" }], "signUpDomain": "example.test" },
    "google-user": { "first": "by-hand", "signedIn": { "text": "Sign out" } }
  },
  "sites": {
    "staging.example.com": {
      "vercelBypass": { "env": "CM_SITE_VERCEL_BYPASS" },
      "header": { "name": "x-qa-bypass", "value": { "keychain": true } },
      "marker": true
    }
  },
  "environments": { "live": { "url": "https://example.com", "signUps": false } }
}
```

```bash
npx contextmachines accounts sign-in staging.example.com          # once: "it's my own account there"
npx contextmachines accounts secret admin password --url staging.example.com
npx contextmachines test "open billing" --url https://staging.example.com --as admin
```

**Whose site it is.** `accounts sign-in <host>` says you sign in with your own account there: an account may then sign in on any site. `accounts mine <host>` says the site is yours, and is only needed for sign-ups, test payments and site access. See [Signing in on a site that isn't yours](#signing-in-on-a-site-that-isnt-yours).

**The keys of an account:**

- `first` is how it signs in: `password`, `email-code`, `magic-link`, `sms-code`, `sign-up` or `by-hand` (`provider-token` is read, and said to be coming).
- A secret field (`password`, `totp`) is `{ "keychain": true }` (macOS Keychain, or an owner-only file elsewhere) or `{ "env": "CM_…" }`, never a plain string. A `username` may be plain only if it is a test address. `CM_ACCOUNT_<LABEL>_PASSWORD` (and `_USERNAME`, `_TOTP`) set them in CI.
- `signedIn` is what shows only when signed in: a sign-in counts only when the browser measures it.
- `signInPage` is the sign-in page's path, like `/login`.
- `whenToUse` says what the account is for, so the AI can pick one when no account is named. `howToSignIn` is the sign-in in words, as `--setup` takes it. The AI reads both, so neither ever holds a secret.
- `codes` names a mail catcher on your machine for codes and links by email (`{ "catcher": "http://127.0.0.1:8025" }`), or a sign-in provider's fixed test code (`{ "testCode": "424242" }`, as Clerk's test mode takes for `+clerk_test` addresses). A test code is used only on a host marked as yours, and refused before the browser opens anywhere else (`TEST_CODE_NOT_ALLOWED`).
- `signUpDomain` is a test domain for sign-ups.
- `"environments"` names your deployments, such as live. A sign-up never runs on live unless that environment says `"signUps": true`.

**What the AI sees.** Only `{admin.username}`, `{admin.password}`, `{admin.totp}`: your values are typed by the browser and masked out of everything.

**Sessions.**

- Each account keeps its own session. An expired one is signed in again from its saved steps with no AI (`--relogin auto`, the default; `--relogin never` stops BLOCKED).
- `--setup --as admin` signs it in now.
- `--sign-up` lets a `sign-up` account make a new account each run (never on live unless that environment says `"signUps": true`).
- `--owner-host <host>` names the host that counts as yours in CI.
- `--yes` says yes to "it's my own account" on that host when there's no one at a terminal to ask (on a CI runner that keeps its output folder, it stays said).

## Set up sign-in by hand

**A run never waits for a person.** What needs one is done once, before the runs, in **Set up sign-in**: under Accounts in the app, or `npx contextmachines accounts setup <label> --url <site>` (the same as `test --setup --by-hand --as <label>`).

1. It opens a real browser window on your computer, where you sign in yourself: type the code from your email or phone, open the magic link, solve a captcha, sign in with Google.
2. Press Done (Enter in the terminal). The signed-in check is measured, and only then is the session saved, with only your app's own cookies and storage.
3. Runs on this computer (in the app, the terminal or a schedule) reuse it with no one there. The saved session is git-ignored, so it never reaches CI. One whose session is missing or no longer works ends BLOCKED with the fix "Set up sign-in".

Nothing of the window is streamed or recorded.

**Google, Microsoft, Apple and GitHub sign-ins are never automated.** Nothing is ever typed on their pages: you sign in there yourself, in Set up sign-in. Use a dedicated test account, never a personal one: the window shows it is automated (that is never hidden), and Google may refuse it. A test as an account may follow a "Continue with …" handoff to a provider you allow with `--allow-host`, and a sign-in window the page opens there is left to answer the page, with nothing typed in it.

## Your own site behind a firewall or bot check

`"sites"` lists what the owner of a host issued for it. Each value is sent only to that exact host (never a subdomain, another `vercel.app` host or a site it redirects to), and only once you've marked it as yours.

| Key | What it is |
| --- | --- |
| `vercelBypass` | Vercel's Protection Bypass for Automation |
| `cfAccess` | `{ "id", "secret" }`, a Cloudflare Access service token |
| `basic` | `{ "username", "password" }`, a basic-auth login |
| `header` | `{ "name": "x-…", "value" }`, one header your firewall lets through: its value 16 characters or more, and never a name that says who or where the browser is |
| `clerk` | `{ "publishableKey", "secretKey" }`: a Clerk Testing Token, made with a `sk_test_` key only and sent as a query parameter to `/v1/` on your Clerk Frontend API, the one place outside your host anything goes |
| `marker` | adds `X-Contextmachines-Test: <this project's value>` |

**A marker header only labels test traffic. Never use it to let traffic past a firewall: anyone can send it.**

Store each value with `npx contextmachines accounts site vercel|cf-id|cf-secret|basic|basic-username|header|clerk --url <site>`, or with `CM_SITE_VERCEL_BYPASS`, `CM_SITE_CF_ID`, `CM_SITE_CF_SECRET`, `CM_SITE_BASIC_USERNAME`, `CM_SITE_BASIC_PASSWORD`, `CM_SITE_HEADER`, `CM_SITE_CLERK_SECRET_KEY`.

It still never gets past a bot check itself: one that stays is BLOCKED.

## Managing accounts

- `npx contextmachines accounts` lists the accounts, what is set (never a value) and each session's age.
- `accounts created` lists the accounts sign-up tests made.
- `accounts forget admin` deletes a session (`--all`: its steps and secrets too).

In the app (`npx contextmachines ui`), **Accounts** does the same: say it's your own account there (or mark the site as yours), add an account with its password (stored, never shown again), and open **Set up sign-in**. The older single page at `/classic` has it as **Test accounts** beside the Website box, with the **Account** a goal or the ticked tasks run as.

## Signing in on a site that isn't yours

An account can sign in on any site, once you say it's your own account there: `npx contextmachines accounts sign-in <host>` (or `test --as` asks once at a terminal; in the app, Accounts asks when you save one). The words are: "I'm signing in with my own account on `<host>`. The tester still won't post, pay, send or delete there." That is kept on this machine in `.auth/signin-ok.json`, apart from `.auth/owned.json`: it never makes the site yours.

- Allowed there: signing in with a password, an authenticator code made from the account's stored secret, and asking for your own sign-in code or link (at most 3 times a run).
- Not allowed there: sign-ups, test payments, site access values, and anything the tester never does anywhere (buying, posting, sending, deleting). With your own account on someone else's site it also doesn't vote, rate, report, apply, join a waitlist, add to a cart or change the account's password, email or two-factor settings.
- Your account's values are typed only on the exact host they're for (port included). A sign-in that goes to another host of the same site (an auth server, another port) types nothing there until you say that host is where you sign in too. On a site that isn't yours, they're never typed on another site at all, whatever you've said about it: saying "my own account" on one site never lets another site's password go there.
- A code by email or text from a site we can't read needs a person, and no run waits for one: it ends BLOCKED (`CODE_NEEDS_PERSON`, or `SMS_CODE_NEEDED` for a text) before the browser opens, so no code is sent that no one can type. Never PASS. The fix is **Set up sign-in** once (above); on your own app, a mail catcher or the sign-in provider's test code needs no one at all.
- The session Set up sign-in saved is reused with no one there while it still works (checked against the account's `signedIn` words; with none, for up to 24 hours). A schedule signs in again by itself with a password or an authenticator code, every day the session runs out.
- Use an account you're allowed to automate: some sites' terms forbid it. `accounts forget <label> --all` removes its session, steps and stored values; `accounts sign-in <host> --remove` takes back what you said.

A sign-in that can't happen ends BLOCKED (exit 4) with a code and its fix, never a FAIL of your test. In the app it is a run like any other: saved in Runs history with its verdict, code and fix, and the later steps shown as not run.

## Sign-in codes

| Code | What happened |
|---|---|
| `AUTH_CREDENTIAL_INVALID` | the site said the password is wrong (it is never typed again in that run or suite) |
| `AUTH_ACCOUNT_LOCKED_OUT` | the account is locked, or has had its 3 sign-in tries |
| `AUTH_CREDENTIAL_UNAVAILABLE` | no value is set for its username or password |
| `AUTH_SESSION_EXPIRED` | its session expired and couldn't be renewed by a run (`--relogin never`, or it needs a person): Set up sign-in again |
| `CODE_NOT_RECEIVED` | a FAIL: the mail catcher answered the whole time and no code came (likely an app bug) |
| `CODE_SOURCE_UNAVAILABLE` | no code could be read: no catcher set, or it didn't answer |
| `CODE_NOT_SURE` | not sure: a message came, but which code or link wasn't certain, so none was typed |
| `CODE_NEEDS_PERSON` | the site sent a code or link to your own inbox, which we can't read and a run never waits for: Set up sign-in once (or a mail catcher, or the provider's test code) |
| `SMS_CODE_NEEDED` | the site texted a code: use a QA account that doesn't sign in by text, or the provider's test mode (`testCode`); or Set up sign-in once |
| `DEVICE_CHECK` | the site asked to confirm a new device ("check your email to confirm it's you"); the sign-in isn't sent again: use a QA account with this turned off, a mail catcher or the provider's test mode; or Set up sign-in once |
| `TEST_CODE_NOT_ALLOWED` | the account has a provider test code and the host isn't marked as yours: refused before the browser opens |
| `BOT_CHECK_NEEDS_PERSON` | a captcha or bot check stood in front of signing in on a host that isn't yours (never solved by code): Set up sign-in once and pass it there yourself |
| `SIGN_IN_NOT_CONFIRMED` | you haven't said it's your own account on that host: `npx contextmachines accounts sign-in <host>` |
| `AUTH_ACCOUNT_NEEDED` | the test signs in and there was no account to sign in as (or no account by that name): add one under Accounts |
| `ACCOUNT_NOT_CHOSEN` | the project has several accounts and nothing said which: say "as <label>", pick one on the Login step, or set a default |
| `VALUE_NEEDED` | a step needs a value it won't make up (a card, a message): pass it with `--var` |
| `SEED_DATA_MISSING` | the site refused a save for a reason it explained (a closed accounting period takes no new invoices) and the form had no other choice the tester may use: add what the site needs, or say which to use in `contextmachines/context.md` (What the tester should know about this site) |
| `SIGNUP_NOT_ALLOWED` | a sign-up without `--sign-up`, on a host not marked yours, or on live |
| `AUTH_BASIC_REQUIRED` | the site asks for a basic-auth login and none is set |
| `VERCEL_BYPASS_REQUIRED` | the site is behind Vercel's protection and no bypass secret is set |
| `ACCESS_TOKEN_REQUIRED` | a bot check stands in front of your own site and no owner token for it is set (a Clerk Testing Token, a bypass header, Vercel's bypass) |
