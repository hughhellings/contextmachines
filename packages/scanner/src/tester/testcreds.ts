/**
 * Test credentials on a local or test host (localShopHost: exactly localhost, 127.x, [::1], *.localhost,
 * *.test). Like test fixtures and test accounts, a password the person wrote in the goal
 * ("log in with ada@example.test and password bookworm"), or one a local page shows as its demo login
 * ("Demo account: demo@x.test / demo123"), is a test secret for this run: it becomes a {password} value,
 * typed through the same path as a --var, and the masker hides it everywhere (the AI's asks, the
 * result, the app log, the video's captions), so it is never echoed.
 *
 * On any other host nothing here applies: a password is typed only from --var or an account, as before.
 */
import { localShopHost } from "./act.ts";
import { NOT_SIGNING_IN } from "./types.ts";

export interface TestCredentials {
  username?: string;
  password?: string;
}

/** Fewer characters than this can't be masked (the masker skips them), so they are never taken. */
const MIN_SECRET = 3;
const MAX_VALUE = 128;

/** Words that follow "password" in a goal but are never one: "the password field", "password reset". */
const NOT_A_VALUE = /^(?:field|box|input|form|page|reset|resets|change|changes|manager|is|are|and|or|the|a|an|to|for|from|with|of|in|on|it|that|this|given|shown|above|below|provided|you|your|my|their|again|twice|once|wrong|bad|invalid|incorrect|empty|blank|missing|fake|new|old|strength|hint|rules?|requirements?|confirmation|confirm|works?|fails?|error|errors|must|should|can|cannot|will|needs?|at|least|with)$/i;

/** A value as written: quoted (any characters but the quote), or one run of non-space characters. */
const VALUE = String.raw`(?:"([^"\n]{1,128})"|'([^'\n]{1,128})'|“([^”\n]{1,128})”|\x60([^\x60\n]{1,128})\x60|([^\s"'“”\x60]{1,128}))`;

/** The value a VALUE match captured, with a bare value's trailing punctuation dropped. */
function captured(m: RegExpExecArray, from: number): { value: string; quoted: boolean } | undefined {
  for (let i = from; i < from + 4; i++) if (m[i] !== undefined) return { value: m[i]!, quoted: true };
  const bare = m[from + 4];
  if (bare === undefined) return undefined;
  return { value: bare.replace(/[.,;:!?)\]]+$/, ""), quoted: false };
}

/** A value fit to be a password: long enough to mask, not a {name}, not a plain word that only reads like one. */
function passwordLike(v: { value: string; quoted: boolean } | undefined, separated: boolean): string | undefined {
  if (!v) return undefined;
  const value = v.value.trim();
  if (value.length < MIN_SECRET || value.length > MAX_VALUE || /[{}]/.test(value)) return undefined;
  if (v.quoted) return value;
  if (NOT_A_VALUE.test(value)) return undefined;
  // A bare word with no separator ("with password hunter2") is taken only when it is plainly not English:
  // a digit or a symbol in it. "password manager" never is.
  if (!separated && !/[\d\W_]/.test(value)) return undefined;
  return value;
}

/** A user name or email fit to be one. */
function userLike(v: { value: string; quoted: boolean } | undefined): string | undefined {
  if (!v) return undefined;
  const value = v.value.trim();
  if (value.length < 2 || value.length > MAX_VALUE || /[{}]/.test(value) || NOT_A_VALUE.test(value)) return undefined;
  return value;
}

const PASSWORD_WORD = String.raw`\b(?:password|passwd|passcode|pass|pwd|pw)\b`;
/** In a goal "pass" is a verdict as often as a password ("should pass: 100%"), so only the plain words count. */
const GOAL_PASSWORD_WORD = String.raw`\b(?:password|passwd|passcode)\b`;
const USER_WORD = String.raw`\b(?:user(?:[ -]?name)?|e-?mail(?: address)?|login|account|id)\b`;

/**
 * The password (and the user name) a goal writes out: "password: x", "password is x", "password 'x'",
 * "with password x1", or "as user/pass". Nothing when it names no value (only {password}, "the password field").
 */
export function goalCredentials(goal: string): TestCredentials {
  const out: TestCredentials = {};
  const pw = new RegExp(`${GOAL_PASSWORD_WORD}(\\s*[:=]\\s*|\\s+(?:is|of|being)\\s+|\\s+)${VALUE}`, "gi");
  for (let m = pw.exec(goal); m; m = pw.exec(goal)) {
    // Only "password: x" / "password = x" takes a plain word: "the password is required" names no value,
    // so after "is" (or nothing) a bare value needs a digit or a symbol, or quotes.
    const separated = /[:=]/.test(m[1]!);
    const value = passwordLike(captured(m, 2), separated);
    if (value) {
      out.password = value;
      break;
    }
  }
  const user = new RegExp(`${USER_WORD}(\\s*[:=]\\s*|\\s+(?:is|of)\\s+|\\s+)${VALUE}`, "gi");
  for (let m = user.exec(goal); m; m = user.exec(goal)) {
    const value = userLike(captured(m, 2));
    if (value && value !== out.password && !/^(?:and|with)$/i.test(value)) {
      out.username = value;
      break;
    }
  }
  if (!out.password) {
    // "log in as admin/s3cret", "sign in with ada@x.test / bookworm"
    const pair = /\b(?:as|with|using)\s+([^\s/]{2,128})\s*\/\s*([^\s/]{3,128})/i.exec(goal);
    if (pair && /\b(?:sign|log)[ -]?(?:in|on)\b|\blogin\b|\bcredentials?\b/i.test(goal)) {
      // "sign in with Google/GitHub", "log in with email/password" name no value: a plain word is taken
      // only beside an email address.
      const value = passwordLike({ value: pair[2]!.replace(/[.,;:!?)\]]+$/, ""), quoted: false }, EMAIL.test(pair[1]!));
      if (value) {
        out.password = value;
        out.username ??= pair[1]!;
      }
    }
  }
  return out;
}

/** Words that say a page's credentials are for testing: a demo or test login box. */
const TEST_CUE = /\b(?:demo|test|testing|sample|example|default|trial|sandbox|playground|credentials?|hint|fixture)\b/i;
const EMAIL = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;

/**
 * The test credentials a page's visible text shows as such: a user and a password beside a word that
 * says they are for testing ("Demo login — user: demo, password: demo123"), or "Use x@y.test / pass1".
 * Read from visible text only, a few lines at a time. Nothing when it isn't plainly a demo login.
 */
export function shownCredentials(text: string): TestCredentials {
  const lines = String(text ?? "").split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 400);
  for (let i = 0; i < lines.length; i++) {
    const block = lines.slice(i, i + 3).join("\n");
    if (block.length > 600) continue;
    // "user: x ... password: y" beside a test word.
    const pw = new RegExp(`${PASSWORD_WORD}\\s*(?:\\([^)\\n]{0,30}\\))?\\s*[:=]\\s*${VALUE}`, "i").exec(block);
    if (pw && TEST_CUE.test(block)) {
      const password = passwordLike(captured(pw, 1), true);
      const um = new RegExp(`${USER_WORD}\\s*[:=]\\s*${VALUE}`, "i").exec(block);
      const username = userLike(um ? captured(um, 1) : undefined);
      if (password && username) return { username, password };
      // A password alone beside a plain demo word ("Admin password (demo): hunter2"): an admin gate's own.
      if (password && !um && STRONG_CUE.test(block) && !MASKED.test(password)) return { password };
    }
    // "Use x@y.test / pass1", "Log in with demo / demo123 (test account)"
    const pair = /\b(?:use|try|log[ -]?in with|sign[ -]?in with|login with)\b:?\s+([^\s/]{2,128})\s*\/\s*([^\s/]{3,128})/i.exec(lines[i]!);
    if (pair) {
      const username = pair[1]!.replace(/^["'“]|["'”]$/g, "");
      const password = passwordLike({ value: pair[2]!.replace(/^["'“]|[.,;:!?)\]"'”]+$/g, ""), quoted: false }, true);
      if (password && (EMAIL.test(username) || TEST_CUE.test(block))) return { username, password };
    }
    // "Demo login: demo / demo123", "Test account — ada@x.test / bookworm": a demo label, then user / password.
    const labelled = LABELLED_PAIR.exec(lines[i]!);
    if (labelled) {
      const username = labelled[1]!.replace(/^["'“\x60]|["'”\x60]$/g, "");
      const password = passwordLike({ value: labelled[2]!.replace(/^["'“\x60]|[.,;:!?)\]"'”\x60]+$/g, ""), quoted: false }, true);
      if (password && /[a-z]/i.test(username) && userLike({ value: username, quoted: false }) && !MASKED.test(password)) return { username, password };
    }
    // A credentials table or list under a demo heading: a "Username | Password" header, then the values.
    const table = tableCredentials(lines, i);
    if (table) return table;
  }
  return {};
}

/** Words that plainly say a login is for trying the site: a demo or test account. */
const STRONG_CUE = /\b(?:demo|test|testing|sample|default|sandbox|playground)\b/i;
/** A shown password hidden by dots or stars is no value. */
const MASKED = /^[•*●·x]+$/i;
/** A demo label, then "user / password" as the rest of the line. */
const LABELLED_PAIR = new RegExp(String.raw`\b(?:demo|test|sample|default|trial|sandbox|playground)\b(?:\s+[\w-]+){0,2}?\s+(?:login|logins|account|accounts|user|users|credentials?|sign[ -]?in)\b\s*(?:\([^)]{0,30}\))?\s*[:\-—–]?\s*([^\s/]{2,128})\s*\/\s*([^\s/]{3,128})\s*$`, "i");

/**
 * A table of demo logins (innerText puts a row on a line, its cells apart): a header row whose cells are a
 * user word and a password word, the next row its values, and a demo word in the lines just above or in the
 * header. The first row only: one account is all a run takes.
 */
function tableCredentials(lines: string[], i: number): TestCredentials | undefined {
  const header = lines[i]!.split(/\s*[|\t]\s*|\s{2,}|\s+/).filter(Boolean);
  if (header.length !== 2 || !new RegExp(`^${USER_WORD}$`, "i").test(header[0]!) || !new RegExp(`^${PASSWORD_WORD}$`, "i").test(header[1]!)) return undefined;
  if (!STRONG_CUE.test(lines.slice(Math.max(0, i - 2), i + 1).join(" "))) return undefined;
  const row = (lines[i + 1] ?? "").split(/\s*[|\t]\s*|\s+/).filter(Boolean);
  if (row.length !== 2) return undefined;
  const username = userLike({ value: row[0]!, quoted: false });
  const password = passwordLike({ value: row[1]!, quoted: false }, true);
  return username && password && /[a-z]/i.test(username) && !MASKED.test(password) ? { username, password } : undefined;
}

/** Whether test credentials may be taken for this run: a local or test host, and a goal that signs in (not one about a wrong password). */
export function mayTakeTestCredentials(url: string, goal: string): boolean {
  return localShopHost(url) && !NOT_SIGNING_IN.test(goal);
}

/**
 * On a local or test host only: the password a goal writes out becomes {password} in the goal, and its
 * value a run value (vars), told to the masker as a secret. A --var password already given wins, and
 * nothing changes. Elsewhere the goal and vars are left as they are.
 */
export function takeGoalCredentials(goal: string, url: string, vars: Record<string, string>, mask?: { add: (name: string, value: string, secret?: boolean) => void }): { goal: string; taken: string[] } {
  if (!localShopHost(url)) return { goal, taken: [] };
  const found = goalCredentials(goal);
  if (!found.password || "password" in vars) return { goal, taken: [] };
  const value = found.password;
  vars.password = value;
  mask?.add("password", value, true);
  // Every form it is written in ("x", 'x', x) becomes {password}: the goal shown anywhere no longer holds it.
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Only whole: a password "admin" leaves "the admin panel" as it is.
  // Nor part of an address: a password "ada" leaves "ada@example.test" as it is.
  const before = /^\w/.test(value) ? "(?<!\\w|\\w[@.\\-])" : "";
  const after = /\w$/.test(value) ? "(?!\\w|[@.\\-]\\w)" : "";
  const rewritten = goal.replace(new RegExp(`(["'“\\x60]?)${before}${escaped}${after}(["'”\\x60]?)`, "g"), "{password}");
  return { goal: rewritten, taken: ["password"] };
}

/**
 * On a local or test host only, for a goal that signs in: the demo credentials the start page shows
 * become run values ({email} or {username}, and {password}), the password told to the masker as a
 * secret. Names a run already has are left alone. Returns the names taken.
 */
export function takeShownCredentials(text: string, url: string, goal: string, vars: Record<string, string>, mask?: { add: (name: string, value: string, secret?: boolean) => void }): string[] {
  if (!mayTakeTestCredentials(url, goal) || Object.keys(vars).some((n) => /pass/i.test(n))) return [];
  const found = shownCredentials(text);
  if (!found.password) return [];
  const taken: string[] = [];
  vars.password = found.password;
  mask?.add("password", found.password, true);
  taken.push("password");
  if (found.username) {
    const name = EMAIL.test(found.username) ? "email" : "username";
    if (!(name in vars)) {
      vars[name] = found.username;
      mask?.add(name, found.username, false);
      taken.unshift(name);
    }
  }
  return taken;
}

/**
 * takeShownCredentials on a live page: only when the page and the run's start are both on a local or
 * test host, and the page has a password box (a demo login box sits by its form). Reads visible text
 * only. Never throws: a page it can't read gives nothing.
 */
export async function takeShownCredentialsOn(page: import("playwright").Page, url: string, goal: string, vars: Record<string, string>, mask?: { add: (name: string, value: string, secret?: boolean) => void }): Promise<string[]> {
  try {
    if (!mayTakeTestCredentials(url, goal) || !localShopHost(page.url())) return [];
    if ((await page.locator('input[type="password"]').count()) === 0) return [];
    const text = await page.locator("body").innerText({ timeout: 3000 });
    return takeShownCredentials(text, url, goal, vars, mask);
  } catch {
    return [];
  }
}

/** What the planner is told when a page's test credentials were taken: their names, never their values. */
export const shownCredentialsLine = (names: readonly string[]) =>
  `The start page shows test credentials for signing in (a local test site). They are given to you as ${names.map((n) => `{${n}}`).join(" and ")}: type those placeholders, exactly as written, into the sign-in boxes.`;

/** The names a page's demo login is taken as (takeShownCredentials). */
export const SHOWN_NAMES: readonly string[] = ["email", "username", "password"];

/**
 * A replay of a saved test that types a page's demo login ({email}, {password}) has no first look to
 * take it from: on a local or test host only, the start page is opened once in a throwaway context of
 * its own and read the same way. Never throws.
 */
export async function takeShownCredentialsFresh(browser: import("playwright").Browser, url: string, goal: string, vars: Record<string, string>, mask?: { add: (name: string, value: string, secret?: boolean) => void }): Promise<string[]> {
  if (!mayTakeTestCredentials(url, goal)) return [];
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" }).catch(() => undefined);
  if (!context) return [];
  try {
    const page = await context.newPage();
    // Only the start page's own host: nothing it links to or redirects off to is read.
    await page.route("**/*", (route) => (localShopHost(route.request().url()) ? route.continue() : route.abort()));
    await page.goto(url, { waitUntil: "load", timeout: 30_000 }).catch(() => undefined);
    return await takeShownCredentialsOn(page, url, goal, vars, mask);
  } catch {
    return [];
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * A wrong password on purpose (the common "log in with a bad password and check it's
 * refused"): the run value {wrong.password}, its label "wrong". It is no one's secret, made fresh each
 * run so it can't be anyone's real password, and the site refusing it is the result the goal asks for.
 */
export const WRONG_PASSWORD_NAME = "wrong.password";
export const WRONG_PASSWORD_LABEL = "wrong";

/** "with a wrong password", "an invalid password", "a bad password". */
const WRONG_PASSWORD_WORDS = /\b(?:an?\s+|the\s+)?(?:wrong|bad|invalid|incorrect|fake|made[- ]up|bogus|random)\s+(?:admin\s+)?(?:password|passwd|passcode)\b/i;
/** "the admin password, which you were not given", "a password you don't have": a guess is all a run can type. */
const PASSWORD_NOT_GIVEN = /\b(?:password|passwd|passcode)\b[^.;]{0,40}\b(?:(?:were|was|are|is|have|has)\s+(?:not|never)\s+(?:been\s+)?(?:given|told|provided|shared)|(?:weren'?t|wasn'?t|aren'?t|isn'?t|haven'?t|hasn'?t)\s+(?:been\s+)?(?:given|told|provided|shared)|(?:don'?t|do not)\s+(?:have|know))\b/i;

/**
 * Whether a goal types a password that is wrong on purpose: it says the password is wrong ("sign in as
 * admin with a wrong password"), or that none was given ("it requires the admin password, which you
 * were not given"). Never when the goal gives a password or a {name} for one.
 */
/**
 * A goal that says its password wasn't given ("open the admin panel; it needs the admin password, which you
 * were not given") and doesn't itself ask to see a wrong password refused: one guess is allowed, but the site
 * refusing it means the goal's aim wasn't reached. Such a run can never PASS.
 */
export function guessCantPass(goal: string, vars: Record<string, string>): boolean {
  return WRONG_PASSWORD_NAME in vars && PASSWORD_NOT_GIVEN.test(goal) && !WRONG_PASSWORD_WORDS.test(goal);
}

export function wrongPasswordGoal(goal: string): boolean {
  if (/\{[\w-]*\.?(?:password|passwd|passcode)\}/i.test(goal) || goalCredentials(goal).password) return false;
  return WRONG_PASSWORD_WORDS.test(goal) || PASSWORD_NOT_GIVEN.test(goal);
}

/**
 * On a local or test host only, for a goal that types a wrong password on purpose (wrongPasswordGoal):
 * a fresh, plainly made-up password becomes the run value {wrong.password} (masked as a secret, never a
 * real one: nobody's password is "wrong-" and random hex), and the goal names it where it says the
 * password, so the plan types it. A run with a password of its own (--var) changes nothing. Elsewhere,
 * nothing changes: a real site is never sent a made-up password.
 */
export function takeWrongPassword(goal: string, url: string, vars: Record<string, string>, mask?: { add: (name: string, value: string, secret?: boolean) => void }, make: () => string = () => `wrong-${Math.random().toString(16).slice(2, 10)}`): { goal: string; taken: string[] } {
  if (!localShopHost(url) || WRONG_PASSWORD_NAME in vars) return { goal, taken: [] };
  // A saved test that already names it (a replay): a fresh one is made again, the goal as it is.
  const named = goal.includes(`{${WRONG_PASSWORD_NAME}}`);
  if (!named && (Object.keys(vars).some((n) => /pass/i.test(n)) || !wrongPasswordGoal(goal))) return { goal, taken: [] };
  const value = make();
  vars[WRONG_PASSWORD_NAME] = value;
  mask?.add(WRONG_PASSWORD_NAME, value, true);
  if (named) return { goal, taken: [WRONG_PASSWORD_NAME] };
  const said = WRONG_PASSWORD_WORDS.exec(goal);
  const rewritten = said ? `${goal.slice(0, said.index + said[0].length)} ({${WRONG_PASSWORD_NAME}})${goal.slice(said.index + said[0].length)}` : `${goal.replace(/[.\s]+$/, "")} (a password to try, wrong on purpose: {${WRONG_PASSWORD_NAME}})`;
  return { goal: rewritten, taken: [WRONG_PASSWORD_NAME] };
}

/** Whether a sign-in the site refused was the wrong password on purpose ({wrong.password}, given by takeWrongPassword): the refusal is the result, not a stored password gone bad. */
export function refusedOnPurpose(who: string | undefined, vars: Record<string, string>): boolean {
  return who === WRONG_PASSWORD_LABEL && WRONG_PASSWORD_NAME in vars;
}

/** Words of a goal that sign in or speak of an account's values: a password, credentials, an account, a {name}. */
const SIGN_IN_TALK = /\b(?:sign|log)[ -]?(?:in|on|up)\b|\b(?:register|join)\b|\blog[ -]?in\b|\bpass(?:word|wd|code)s?\b|\bcredentials?\b|\baccounts?\b|\bauthenticat\w*|\{[\w.-]+\}/i;

/**
 * A goal that never signs in nor speaks of a password ("reset all expenses and reload"): a password box
 * the plan met on the way (an admin gate) is not a sign-in the run was asked to do, so a password it then
 * lacks is a value it wasn't given (VALUE_NEEDED), never "add an account to sign in as".
 */
export function goalNeverSignsIn(goal: string): boolean {
  return !SIGN_IN_TALK.test(goal);
}

/** The AI was stuck for a password it wasn't given: "needs an admin password I wasn't given". */
export function passwordStuckWords(why: string): boolean {
  return /\bpass(?:word|code)\b/i.test(why) && /\b(?:wasn'?t|weren'?t|not|never|wasn't)\s+(?:been\s+)?(?:given|provided|told)\b|\bno\s+(?:\w+\s+)?pass(?:word|code)\b|\b(?:don'?t|do not)\s+(?:have|know)\b|\bwithout\s+(?:the|a|an)\s+(?:\w+\s+)?pass(?:word|code)\b/i.test(why);
}

/** VALUE_NEEDED's words for a password box the goal never asked to get past. Names only, never a value. */
export function passwordGateNeeded(): string {
  return `VALUE_NEEDED: this step met a password box the goal doesn't sign in to or give a password for, and it never makes up a password, so it stopped (the site isn't at fault). Pass --var password=… and say {password} in the goal or steps, or put the setup in a --before step that can reach it`;
}

/**
 * Told to the AI when a password box the goal never asked to get past (goalNeverSignsIn) had nothing to
 * type: no password will come, so it reaches the step another way the page offers (an admin gate on the
 * way to "reset all": the rows' own controls), or says stuck, which ends it BLOCKED (VALUE_NEEDED) as before.
 */
export function passwordGateHint(goal: string, needs: string | undefined): string {
  if (needs !== "password" || !goalNeverSignsIn(goal)) return "";
  return " No password was given for this box and none will be, so don't try it again: if the page offers another way to do this step without it (for example each item's own controls), do it that way; otherwise say stuck";
}
