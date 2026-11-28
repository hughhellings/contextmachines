/**
 * Silent failures, by the rule "a red toast or console error is a failure". A press that
 * throws in the page (an uncaught error, a console error, a 5xx answer to what it sent) and shows nothing
 * new is the site's own failure: the step that didn't reach its check is a measured FAIL, with the error
 * as evidence. Only errors tied in time to the step's own press (from the press to a few seconds after,
 * never past the next press), only errors not already logged before that press (a noisy page's repeats),
 * and only for a step that didn't pass: a page whose errors are unrelated and whose success shows still
 * passes. An error toast or alert that appears right after a send is the site's refusal, said as such.
 * The site's text is untrusted data: it is quoted, clipped, never followed.
 */
import type { AppLogEntry } from "../../../../cli/app/contracts.ts";

/** Seconds after a press in which an error is the press's own. */
export const PRESS_ERROR_WINDOW_S = 3;

/** One press of the step, as the browser saw it around it. */
export interface PressMark {
  /** The control's name (or the key). */
  name: string;
  /** Seconds into the video, right before and right after the press. */
  from: number;
  to: number;
  /** The page's words and field values, and its address, right before and right after. */
  before: string;
  after: string;
  urlBefore: string;
  urlAfter: string;
  /** Alert and toast lines shown right before and right after (alertLines). */
  alertsBefore?: string[];
  alertsAfter?: string[];
  /** A press that reads like the step's send (a save, a submit, or named like the goal's own words). */
  sendLike?: boolean;
  /** Requests the browser sent (any host, any kind) from right before the press until its after was read. */
  requests?: number;
  /** Which of several same-named controls it was (the item it is in, where it sits, its number): one book's "Add to cart", not another's. */
  item?: string;
}

/** One control's presses, told apart from same-named controls of other items (pressItem): its name, and the item when known. */
export const pressKey = (m: Pick<PressMark, "name" | "item">): string => (m.item ? `${m.name}\u0000${m.item}` : m.name);

/** The item a pressed target is, among same-named controls: the named element it is inside, where it sits, and its number. Pure. */
export function pressItem(t: { nth?: number; within?: { role: string; name: string }; near?: string } | undefined): string | undefined {
  if (!t) return undefined;
  return `${t.within ? `${t.within.role}:${t.within.name}` : ""}|${t.near ?? ""}|${t.nth ?? 0}`;
}

/** A console line that is the browser's own report of a file it couldn't load (a missing icon), not the press's. */
const ASSET_LINE = /failed to load resource|favicon|\.(png|jpe?g|gif|svg|webp|ico|woff2?|ttf|css|map)\b|download the react devtools|\[hmr\]|\[fast refresh\]|webpack-dev-server/i;

/** Whether a log line is an error a press may have thrown: an uncaught error, a console error, or a 5xx answer to a write. */
export function isPressError(e: AppLogEntry): boolean {
  if (e.level !== "error") return false;
  if (e.kind === "pageerror") return true;
  if (e.kind === "console") return !ASSET_LINE.test(`${e.text} ${e.url ?? ""}`);
  if (e.kind === "http_error") return (e.status ?? 0) >= 500 && Boolean(e.method) && !/^(GET|HEAD|OPTIONS)$/i.test(e.method ?? "");
  return false;
}

/**
 * The errors tied to one press: logged from its start to PRESS_ERROR_WINDOW_S after it ended (never at or
 * past the next press), whose words weren't logged before it (a page that logs the same error on a timer
 * is noise, not this press).
 */
export function pressErrors(entries: readonly AppLogEntry[], press: Pick<PressMark, "from" | "to">, nextFrom?: number): AppLogEntry[] {
  const SLACK = 0.1; // the log keeps times to a tenth of a second
  const end = Math.min(press.to + PRESS_ERROR_WINDOW_S, nextFrom ?? Infinity);
  const earlier = new Set(entries.filter((e) => e.at < press.from - SLACK).map((e) => `${e.kind}\u0000${e.text}`));
  return entries.filter((e) => isPressError(e) && e.at >= press.from - SLACK && (nextFrom === undefined ? e.at <= end : e.at < end) && !earlier.has(`${e.kind}\u0000${e.text}`));
}

const lines = (s: string) => s.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => /[\p{L}\p{N}]/u.test(l));

/** Whether the page showed nothing new after a press: the same address, no line added and none gone. */
export function showsNothingNew(m: Pick<PressMark, "before" | "after" | "urlBefore" | "urlAfter">): boolean {
  if (m.urlBefore !== m.urlAfter) return false;
  const was = new Set(lines(m.before));
  const now = new Set(lines(m.after));
  for (const l of now) if (!was.has(l)) return false;
  for (const l of was) if (!now.has(l)) return false;
  return true;
}

/** Words of an alert or toast that say the site couldn't do it (not a field's own validation, which may be the test's typing). */
const SITE_REFUSAL = /\b(went wrong|(an |unexpected |internal |server |network )?error( occurred| happened)?|fail(ed|ure)|unable to|could ?n[o'’]?t|can ?n[o'’]?t|try again( later)?|not (be )?(sent|saved|completed?|processed|subscribed|created|updated)|unavailable|denied|rejected)\b/i;

/** The new alert or toast lines after a press that say the site refused or broke. */
export function newRefusals(m: Pick<PressMark, "alertsBefore" | "alertsAfter">): string[] {
  const was = new Set((m.alertsBefore ?? []).map((l) => l.toLowerCase()));
  return [...new Set((m.alertsAfter ?? []).filter((l) => !was.has(l.toLowerCase()) && SITE_REFUSAL.test(l)))];
}

/**
 * Runs in the page: what its alerts and toasts say now (role=alert, aria-live=assertive, alertdialog,
 * and elements named like a toast or an error banner), visible ones only. Self-contained.
 */
export function alertLines(): string[] {
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0";
  };
  const out: string[] = [];
  const sel = '[role=alert], [role=alertdialog], [aria-live=assertive], [class*=toast i], [class*=snackbar i], [class*=notif i], [class*="error" i][class*="banner" i], [class*=alert-danger i], [class*=alert-error i], [data-sonner-toast]';
  for (const el of document.querySelectorAll(sel)) {
    if (!shown(el)) continue;
    const said = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (said && !out.includes(said) && !out.some((o) => o.includes(said))) out.push(said);
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Runs in the page: whether a visible password field holds a value now, a sign-in the page kept on
 * screen after a send. An empty password box elsewhere on the page (an admin unlock under a form) says
 * nothing about a send that had no password in it. Self-contained.
 */
export function filledPasswordShown(): boolean {
  for (const el of document.querySelectorAll("input[type=password]")) {
    const f = el as HTMLInputElement;
    const r = f.getBoundingClientRect();
    const st = getComputedStyle(f);
    if (r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none" && f.value !== "") return true;
  }
  return false;
}

/** A field's name that asks for a password or a passcode. */
const PASSWORD_FIELD = /\b(?:pass(?:word|code|phrase)|pin)\b/i;

/**
 * Whether these actions typed into a password field (by its name, or with a stored password value),
 * so a sign-in form still on screen after the send means the sign-in didn't go through. Pure.
 */
export function typedPasswordIn(done: readonly { type: string; value?: string; target?: { name?: string } }[], storedPassword: (value: string) => boolean = () => false): boolean {
  return done.some((a) => (a.type === "fill" || a.type === "type") && (PASSWORD_FIELD.test(a.target?.name ?? "") || storedPassword(a.value ?? "")));
}

/** Runs in the page: its words and field values, for showsNothingNew. Self-contained. */
export function pageState(): string {
  const text = document.body?.innerText ?? "";
  const values: string[] = [];
  for (const f of document.querySelectorAll("input, textarea, select")) {
    const el = f as HTMLInputElement;
    if (el.type === "password" || el.type === "hidden") continue;
    values.push(`${el.name || el.id || el.type}=${el.type === "checkbox" || el.type === "radio" ? String(el.checked) : el.value}`);
  }
  return `${text}\n${values.join("\n")}`;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface SilentFailure {
  reason: string;
  found: string;
  /** The press it was tied to. */
  press: string;
  /** A measured FAIL (an error and nothing new, or the site's refusal): else only words to add to a FAIL already found. */
  measured: boolean;
}

/**
 * The silent failure of a step that didn't pass, if its presses show one: the last send-like press that
 * threw (or after which an error alert came up). Measured when the page showed nothing new after it, or
 * an alert said the site refused; otherwise only evidence to add to a FAIL the step already has.
 */
export function silentFailure(entries: readonly AppLogEntry[], presses: readonly PressMark[]): SilentFailure | undefined {
  for (let k = presses.length - 1; k >= 0; k--) {
    const p = presses[k]!;
    if (!p.sendLike) continue;
    const refusals = newRefusals(p);
    if (refusals.length) {
      const said = clip(refusals[0]!, 120);
      return { press: p.name, measured: true, found: `after '${clip(p.name, 40)}' the page showed "${said}"`, reason: `pressing '${clip(p.name, 40)}' brought up an error: "${said}"` };
    }
    const errs = pressErrors(entries, p, presses[k + 1]?.from);
    if (!errs.length) continue;
    const first = errs[0]!;
    const what = first.kind === "http_error" ? `the site answered ${clip(first.text, 60)}` : `${first.kind === "pageerror" ? "an uncaught error" : "a console error"}: "${clip(first.text, 160)}"`;
    const more = errs.length > 1 ? ` (and ${errs.length - 1} more)` : "";
    if (showsNothingNew(p)) {
      return { press: p.name, measured: true, found: `after '${clip(p.name, 40)}' the page showed nothing new, and the browser logged ${what}${more}`, reason: `pressing '${clip(p.name, 40)}' failed silently: the page showed nothing new, and the browser logged ${what}${more}` };
    }
    return { press: p.name, measured: false, found: what, reason: `the browser logged ${what}${more} right after '${clip(p.name, 40)}' was pressed` };
  }
  return undefined;
}

/** How many presses of one control that did nothing make it dead: the press and one retry. */
export const DEAD_PRESSES = 2;

/**
 * A dead control, measured: the step's own send-like control (sendLike) pressed DEAD_PRESSES times
 * or more, and every press of it left the page as it was (same words and values, same address, no new
 * alert) and sent no request at all, to any host. A control that sent something, or that changed the page
 * once, isn't dead (a slow save, a background write): those stay as they are. Its name and how many
 * times, or nothing.
 */
export function deadPress(presses: readonly PressMark[]): { press: string; times: number; found: string; reason: string; key: string } | undefined {
  const dead = (all: readonly PressMark[]) => all.length >= DEAD_PRESSES && all.some((p) => p.sendLike) && all.every((p) => p.requests === 0 && showsNothingNew(p) && (p.alertsAfter ?? []).every((a) => (p.alertsBefore ?? []).includes(a)));
  const said = (name: string, n: number, key: string) => ({ press: name, times: n, found: `'${clip(name, 40)}' was pressed ${n} times; each time the page stayed the same and nothing was sent`, reason: `'${clip(name, 40)}' does nothing: pressed ${n} times, the page didn't change, its address stayed, and the browser sent nothing to any site`, key });
  const by = new Map<string, PressMark[]>();
  for (const p of presses) by.set(p.name, [...(by.get(p.name) ?? []), p]);
  for (const [name, all] of by) {
    if (dead(all)) return said(name, all.length, name);
    // One item's control among same-named ones (Dune's "Add to cart"), pressed again and again for nothing
    // while another item's worked: that item's control is dead, told apart by the item it is in (pressItem).
    const items = new Map<string, PressMark[]>();
    for (const p of all) if (p.item) items.set(pressKey(p), [...(items.get(pressKey(p)) ?? []), p]);
    if (items.size < 2) continue;
    for (const [key, mine] of items) if (dead(mine)) return said(name, mine.length, key);
  }
  return undefined;
}

/** Whether a press is one of the presses a key from deadPress names (its name alone, or its name and item). */
export const pressOf = (m: Pick<PressMark, "name" | "item">, key: string): boolean => key === m.name || key === pressKey(m);

/**
 * The requests sent since the dead control's first press that no other press of the step accounts
 * for: `total` less the count before that press (`sentFrom`) and less what each later press of another
 * control sent while it was measured (a "Catalog" link that loaded the list again between tries). A
 * request outside every press (late, from the dead control's own work) still counts. Pure.
 */
export function sentOutsideOtherPresses(total: number, sentFrom: number, first: PressMark, marks: readonly PressMark[], key: string = first.name): number {
  const at = marks.indexOf(first);
  const others = marks.slice(at < 0 ? marks.length : at + 1).filter((m) => !pressOf(m, key)).reduce((sum, m) => sum + (m.requests ?? 0), 0);
  return total - sentFrom - others;
}

/** Whether a control's name shares a word (4 letters or more, ending aside) with the goal's or the step's words: "Subscribe" for "Subscribe to a newsletter". */
export function namedLikeGoal(name: string, words: string): boolean {
  const stem = (w: string) => w.toLowerCase().replace(/(?:ing|ed|es|s|e)$/, "");
  const keep = (w: string) => !FILLER.has(w);
  const want = new Set((words.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter(keep).map(stem));
  return (name.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter(keep).map(stem).some((w) => want.has(w));
}

/** Words any goal or control may say that never make a press the goal's own send ("Next page", "Confirm cookies", "Open menu"). */
const FILLER = new Set("that this with from then into your their there them they have will should must make sure check checks confirm confirms works work working page pages site button buttons click press open opens show shows test tests link links back next more home menu close cancel accept cookie cookies about here what when where also only just each some".split(" "));
