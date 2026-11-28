/**
 * A project's test account, used without --as (as a config file's "credentials" go to the agent):
 * when contextmachines.config.json declares accounts and a goal on a local or test host signs in or meets
 * a password gate it names ("sign in", "log in", "the given credentials", "as admin", "the admin panel"),
 * the matching account's username and password become this run's {username} (or {email}) and {password},
 * masked like every secret. Which account:
 *   1. the one the goal names ("as admin", "the admin account / panel / password");
 *   2. else, for a goal that signs in, the one account declared for this site ("site": its origin);
 *   3. else the only account the config has (one with no "site", or this site's).
 * Never on any other host (there an account signs in only with --as, after the person says it's theirs),
 * never for a goal about a wrong or missing password ("the password, which you were not given"), signing
 * out, a sign-up, a page that should ask you to sign in, or the password box itself (a masked stored
 * password would make a box that shows it look hidden), and never over a value the run already has.
 */
import { localShopHost } from "../packages/scanner/src/tester/act.ts";
import { goalNeverSignsIn, wrongPasswordGoal } from "../packages/scanner/src/tester/testcreds.ts";
import { NOT_SIGNING_IN } from "../packages/scanner/src/tester/types.ts";
import { fieldValue, type Account, type AccountsConfig, type SecretStore } from "./accounts.ts";

/** A goal that makes a new account: an existing one is never typed for it. */
const SIGNS_UP = /\b(?:sign(?:s|ing)?[ -]?up|register(?:s|ing)?|create (?:an? |a new )?account|new account)\b/i;
/** A goal that checks a page asks you to sign in: signing in first would hide the very thing it checks. */
const ASKS_TO_SIGN_IN = /\b(?:requires?|needs?|asks? (?:you )?(?:to|for)|prompts? (?:you )?(?:to|for)|is (?:gated|locked|protected)|behind)\b[^.;]{0,30}\b(?:sign|log)[ -]?in\b/i;

/**
 * A goal about the password box itself ("check the password field hides what you type"): a stored password
 * is masked in every snapshot, so a box that shows it would look hidden. A made-up value is typed instead.
 */
const ABOUT_PASSWORD_BOX = /\bpass(?:word|code)\s+(?:field|box|input|text ?box)\b|\b(?:show|hide|reveal|mask|toggle|see)(?:s|ing)?\b[^.;]{0,30}\bpass(?:word|code)\b|\bpass(?:word|code)\b[^.;]{0,40}\b(?:hidden|hides|masked|visible|shown|dots|bullets|strength|rules|requirements)\b/i;

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/** Whether the goal names this account: "as admin", "as the admin", "the admin account / user / password / panel / gate". */
export function goalNamesAccount(goal: string, label: string): boolean {
  const l = escaped(label);
  return new RegExp(`\\bas\\s+(?:the\\s+|an?\\s+)?${l}\\b(?![-@.]\\w)`, "i").test(goal) || new RegExp(`\\b${l}(?:'s)?\\s+(?:account|user|credentials?|password|passcode|log[ -]?in|sign[ -]?in|panel|area|gate|section|page)\\b`, "i").test(goal);
}

/** Why a goal never gets a config account automatically, or undefined when it may. */
export function noAutoAccount(goal: string): string | undefined {
  if (NOT_SIGNING_IN.test(goal)) return "the goal is about being signed out or a sign-in meant to fail";
  if (wrongPasswordGoal(goal)) return "the goal says its password is wrong or wasn't given";
  if (SIGNS_UP.test(goal)) return "the goal signs up a new account";
  if (ASKS_TO_SIGN_IN.test(goal)) return "the goal checks that a page asks you to sign in";
  if (ABOUT_PASSWORD_BOX.test(goal)) return "the goal checks the password box itself";
  return undefined;
}

/**
 * The project's account for this goal on this url, with no --as: by the rules above, or undefined.
 * Only accounts that sign in with a password, and only ones for this site (or for any site).
 */
export function configAccountFor(config: AccountsConfig, goal: string, url: string): Account | undefined {
  if (!localShopHost(url) || noAutoAccount(goal)) return undefined;
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return undefined;
  }
  const all = [...config.accounts.values()];
  const usable = all.filter((a) => a.first === "password" && a.password !== undefined && a.username !== undefined && (!a.site || a.site === origin));
  const named = usable.filter((a) => goalNamesAccount(goal, a.label));
  if (named.length === 1) return named[0];
  // Two named, or one named that isn't for this site ("as admin" where only ada signs in): never another account.
  if (named.length > 1 || all.some((a) => goalNamesAccount(goal, a.label))) return undefined;
  if (goalNeverSignsIn(goal)) return undefined;
  const forSite = usable.filter((a) => a.site === origin);
  if (forSite.length === 1) return forSite[0];
  if (forSite.length > 1) return undefined;
  return all.length === 1 && usable.length === 1 ? usable[0] : undefined;
}

/** The goal's words that name the values, added once: the plan types the placeholders, never the values. */
export const accountValuesWords = (userName: string) => `(the test account to sign in with: {${userName}} and {password})`;

/**
 * Takes the matched account's values as this run's {username} or {email} and {password} (masked, the
 * password as a secret), and adds words naming them to the goal. A run that already has a password, a
 * username or an email (--var, the goal's own) is left as it is. A goal that already names them (a
 * replay of a saved test) only gets its values again.
 */
export function takeConfigAccount(o: { config: AccountsConfig; goal: string; url: string; vars: Record<string, string>; store: SecretStore; env?: NodeJS.ProcessEnv; mask?: { add: (name: string, value: string, secret?: boolean) => void } }): { goal: string; label?: string } {
  const { vars } = o;
  if (Object.keys(vars).some((n) => /pass|^e-?mail$|^user(?:name)?$/i.test(n))) return { goal: o.goal };
  const account = configAccountFor(o.config, o.goal, o.url);
  if (!account) return { goal: o.goal };
  let host: string;
  try {
    host = new URL(o.url).host;
  } catch {
    return { goal: o.goal };
  }
  const opts = { host, store: o.store, ...(o.env ? { env: o.env } : {}) };
  const username = fieldValue(account, "username", opts);
  const password = fieldValue(account, "password", opts);
  if (!username || !password) return { goal: o.goal };
  const userName = /@/.test(username) ? "email" : "username";
  vars[userName] = username;
  vars.password = password;
  o.mask?.add(userName, username, false);
  o.mask?.add("password", password, true);
  const named = o.goal.includes("{password}") && o.goal.includes(`{${userName}}`);
  return { goal: named ? o.goal : `${o.goal.replace(/[.\s]+$/, "")} ${accountValuesWords(userName)}`, label: account.label };
}
