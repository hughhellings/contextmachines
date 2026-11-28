/**
 * A cookie or consent wall, answered "no" with no AI, before a visitor's test starts. Big sites put
 * one in front of everything: a banner on the page, or a whole page of its own on a host made for it
 * (consent.<site>, or the owner's shared consent host). Only a control that reads like rejecting or
 * keeping to what is needed is pressed; one that accepts is never.
 */
import type { Frame, Page } from "playwright";
import { refusedName, refusedSignedOut, siteOf } from "./act.ts";

/**
 * A consent host: its first label is "consent" (consent.youtube.com, consent.google.com). The test
 * may be sent to one when it opens its first page, and only then: see guardSite's `consent`.
 */
export const CONSENT_HOST = /^consent\.[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/** Whether an address is on a consent host (any site's): what the page now shows is a consent page. */
export function onConsentHost(address: string): boolean {
  try {
    return CONSENT_HOST.test(new URL(address).hostname);
  } catch {
    return false;
  }
}

/**
 * The consent hosts another site may send its first visit to, and the sites that do: Google's, for
 * YouTube and Google's own. Any other consent host counts only when it is the site's own
 * (consent.youtube.com for www.youtube.com).
 */
export const SHARED_CONSENT_HOSTS: Record<string, RegExp> = {
  "consent.google.com": /^(youtube\.com|google\.[a-z]{2,3}(\.[a-z]{2})?)$/,
};

/**
 * Whether a test that starts at `start` may be sent to this consent host while its first page opens:
 * a consent host of the start's own registrable domain, or one listed in SHARED_CONSENT_HOSTS for it.
 * "consent.<anything>" is not enough: consent.evil.example is another site.
 */
export function consentHostFor(address: string, start: string): boolean {
  try {
    const host = new URL(address).hostname.toLowerCase();
    if (!CONSENT_HOST.test(host)) return false;
    const site = siteOf(new URL(start).hostname);
    if (siteOf(host) === site) return true;
    return SHARED_CONSENT_HOSTS[host]?.test(site) ?? false;
  } catch {
    return false;
  }
}

/**
 * A control's words that refuse what isn't needed: "Reject all", "Reject the use of cookies…",
 * "Decline", "Necessary cookies only", "Continue without accepting", "Don't allow", "Do not consent". The whole name, and short: never
 * one that accepts or allows, and never one that says no and then does something else ("Reject and
 * subscribe", "Decline and delete my account").
 */
const REJECTS = /^(reject|decline|refuse|deny|disagree)( all| everything| optional| additional| non-?essential| all cookies| cookies| optional cookies| additional cookies| non-?essential cookies| the use of cookies( and other data)?( for the purposes described)?)?$|^(use |allow )?(only )?(strictly )?(necessary|essential|required)( cookies)?( only)?$|^(necessary|essential) cookies only$|^continue without (accepting|agreeing)( to cookies)?$|^(no,? thanks|i do not accept|do not accept)$|^(don['’]?t|do not) allow( all)?( cookies)?$|^(i )?(don['’]?t|do not) (consent|agree)$/i;
/** What a control that rejects may also look for in a frame: found by its start, then held to REJECTS whole. */
const REJECTS_START = /^(reject|decline|refuse|deny|disagree|use only|only|strictly|necessary|essential|required|allow only|continue without|no,? thanks|i do not accept|do not accept|don['’]?t allow|do not allow|(i )?(don['’]?t|do not) (consent|agree))\b/i;
/** Words that say yes somewhere in a control's name ("Reject optional, accept all"): never pressed. */
const ACCEPTS = /\b(accept all|agree and|(?<!(don['’]?t|do not) )allow all|i agree|i accept)\b/i;

/** Whether a control with these words rejects consent, and never accepts it. */
export function rejectsConsent(name: string): boolean {
  const words = name.replace(/\s+/g, " ").trim();
  if (!words || words.length > 90) return false;
  // Whatever it seems to say, a name the deny list refuses is never pressed.
  if (refusedName(words) || refusedSignedOut(words)) return false;
  return !/^(accept|agree|allow all|ok\b|got it)/i.test(words) && REJECTS.test(words) && !ACCEPTS.test(words);
}

/** Runs in a frame: whether it shows words a consent wall uses. Self-contained. */
function readsLikeConsent(): boolean {
  const words = (document.body?.innerText ?? "").slice(0, 20_000).toLowerCase();
  return /\bcookies?\b|\bconsent\b|\bprivacy (choices|settings|preferences)\b|before you continue/.test(words);
}

/** The first visible control in a frame whose name rejects consent. */
async function rejectIn(frame: Frame): Promise<{ click(): Promise<void>; name: string } | undefined> {
  if (!(await frame.evaluate(readsLikeConsent).catch(() => false))) return undefined;
  for (const role of ["button", "link"] as const) {
    const all = frame.getByRole(role, { name: REJECTS_START });
    const count = Math.min(await all.count().catch(() => 0), 8);
    for (let i = 0; i < count; i++) {
      const el = all.nth(i);
      if (!(await el.isVisible().catch(() => false))) continue;
      const name = ((await el.getAttribute("aria-label").catch(() => null)) || (await el.innerText({ timeout: 1000 }).catch(() => "")) || "").replace(/\s+/g, " ").trim();
      if (!rejectsConsent(name)) continue;
      return { name, click: () => el.click({ timeout: 8000 }) };
    }
  }
  return undefined;
}

/**
 * A control that opens a wall's second layer, where each use of the person's data is chosen one by one:
 * "Manage options", "Cookie settings", "Customise", "More options". The whole name, and short.
 */
const MANAGES = /^(manage|customi[sz]e|change|adjust|edit|review|set)( (my|your))?( (cookies?|privacy|consent|data|tracking))?( (options|preferences|settings|choices|purposes|cookies))?$|^((cookies?|privacy|consent|tracking|data) (options|preferences|settings|choices)|more options|let me choose|options|settings|preferences)$/i;
/** What a second-layer control is looked for by in a frame: found by its start, then held to MANAGES whole. */
const MANAGES_START = /^(manage|customi[sz]e|change|adjust|edit|review|set|cookies?|privacy|consent|tracking|data|more options|let me choose|options|settings|preferences)\b/i;
/**
 * A second layer's control that keeps the choices as they stand: "Confirm choices", "Save preferences",
 * "Allow selection". It names what it keeps (never a bare "Save", "Confirm" or "Save and exit"). Pressed only
 * once every choice in the layer reads off.
 */
const KEEPS = /^(confirm|save|apply)( (my|your|the|current))? (choices?|selections?|preferences|settings|consent choices|privacy choices)( and (exit|close|continue|leave))?$|^(allow|accept) (my |the |current )?selection$/i;
const KEEPS_START = /^(confirm|save|apply|allow (my |the |current )?selection|accept (my |the |current )?selection)\b/i;

/** Whether a control with these words opens a consent wall's second layer, and never accepts. */
export function managesConsent(name: string): boolean {
  const words = name.replace(/\s+/g, " ").trim();
  if (!words || words.length > 60 || refusedName(words) || refusedSignedOut(words)) return false;
  return MANAGES.test(words) && !ACCEPTS.test(words) && !/\b(accept|agree|allow all)\b/i.test(words);
}

/** Whether a control with these words keeps a second layer's choices as they stand ("Confirm choices"), and never accepts all. */
export function keepsChoices(name: string): boolean {
  const words = name.replace(/\s+/g, " ").trim();
  if (!words || words.length > 60 || refusedName(words) || refusedSignedOut(words)) return false;
  return KEEPS.test(words) && !ACCEPTS.test(words);
}

/** One choice in a second layer, as read in the page: on, off, or unreadable (null). */
export interface LayerToggle {
  on: boolean | null;
  disabled: boolean;
  /** Its words: its label, or the row it sits in, short. */
  words: string;
}

/** A choice that is always on and can't be changed, as the law allows: the strictly needed cookies. */
const ALWAYS_NEEDED = /\b(strictly necessary|necessary|essential|required)\b|\balways (active|on|enabled)\b/i;
/** A choice whose "on" may mean the opposite of yes ("Object to legitimate interest"): never read as a plain yes or no. */
const INVERTED = /\bobject(s|ing|ion)?\b/i;
/** A layer's words that name uses by "legitimate interest", which a site may switch on without asking. */
const LEGIT_INTEREST = /\blegitimate interests?\b/i;

/**
 * Whether a second layer's choices, as read, may be kept: every one reads off, but one that can't be
 * changed and says it is strictly needed. No choice that can be changed read at all (they are drawn so none
 * can be read, or sit on a tab not open), any choice that can't be read, that reads like an objection (its "on" may mean no), or
 * that is on and can't be turned off: the layer is left alone. So is one whose words (`layerWords`) name
 * uses by legitimate interest when no choice read is about them: those may stay on where they can't be seen. Pure.
 */
export function layerAllOff(toggles: readonly LayerToggle[], layerWords = ""): { ok: true } | { ok: false; why: string } {
  // Only the locked "strictly necessary" one read: the real choices are drawn where no reader can tell them.
  if (!toggles.some((t) => !(t.disabled && ALWAYS_NEEDED.test(t.words)))) return { ok: false, why: "no choice in the layer that can be changed could be read as on or off" };
  if (LEGIT_INTEREST.test(layerWords) && !toggles.some((t) => LEGIT_INTEREST.test(t.words))) return { ok: false, why: "the layer names uses by legitimate interest, and no choice read is about them" };
  for (const t of toggles) {
    if (t.on === null) return { ok: false, why: `a choice ("${t.words.slice(0, 40)}") can't be read as on or off` };
    if (INVERTED.test(t.words)) return { ok: false, why: `a choice ("${t.words.slice(0, 40)}") reads like an objection, whose on may mean no` };
    if (!t.on) continue;
    if (t.disabled && ALWAYS_NEEDED.test(t.words)) continue;
    return { ok: false, why: `a choice ("${t.words.slice(0, 40)}") is still on` };
  }
  return { ok: true };
}

/**
 * Runs in the page, on the control that keeps the choices: the layer it belongs to (an open dialog, a
 * box named for consent, cookies or privacy; in a frame of its own, the frame's whole page), and its
 * choices. With `off`, each enabled choice that reads on is pressed once first (turned off, never on).
 * Nothing when no layer can be told. Self-contained.
 */
function layerChoices(el: Element, a: { off: boolean; whole: boolean }): { toggles: LayerToggle[]; words: string } | null {
  const named = /consent|cookie|privacy|cmp|gdpr|tcf/i;
  let layer: Element | null = el.closest("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]");
  if (!layer) for (let x = el.parentElement; x && x !== document.body; x = x.parentElement) if (named.test(`${x.id} ${x.getAttribute("class") ?? ""}`)) layer = x;
  if (!layer && a.whole) layer = document.body;
  if (!layer) return null;
  const all = [...layer.querySelectorAll("input[type=checkbox], [role=switch], [role=checkbox]")];
  const read = (t: Element): boolean | null => {
    if (t instanceof HTMLInputElement) return t.checked;
    const v = t.getAttribute("aria-checked");
    return v === "true" ? true : v === "false" ? false : null;
  };
  const wordsOf = (t: Element) => {
    const own = [t.getAttribute("aria-label") ?? "", ...[...((t as HTMLInputElement).labels ?? [])].map((l) => l.textContent ?? ""), ...(t.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? "")].join(" ");
    const row = t.closest("li, tr, label, [role=listitem], [role=row]") ?? t.parentElement?.parentElement ?? t.parentElement;
    return `${own} ${row?.textContent ?? ""}`.replace(/\s+/g, " ").trim().slice(0, 160);
  };
  const disabledOf = (t: Element) => (t as HTMLInputElement).disabled === true || t.getAttribute("aria-disabled") === "true";
  // An objection's switch ("Object to legitimate interest") is never pressed: turning it off would withdraw the objection.
  if (a.off) for (const t of all) if (read(t) === true && !disabledOf(t) && !/\bobject(s|ing|ion)?\b/i.test(wordsOf(t))) (t as HTMLElement).click();
  return { toggles: all.map((t) => ({ on: read(t), disabled: disabledOf(t), words: wordsOf(t) })), words: ((layer as HTMLElement).innerText ?? layer.textContent ?? "").replace(/\s+/g, " ").slice(0, 20_000) };
}

/**
 * Runs in the page: whether a control sits in a consent layer: an open dialog, or a box named for consent,
 * cookies or privacy, that reads like a consent wall and offers a choice (two controls or more); in a frame
 * of its own (`framed`), a short page that reads like one. Self-contained.
 */
function inConsentLayer(el: Element, framed: boolean): boolean {
  const reads = (t: string) => /\bcookies?\b|\bconsent\b|\bprivacy (choices|settings|preferences)\b|\byour data\b|\bpartners\b/i.test(t);
  const named = /consent|cookie|privacy|cmp|gdpr|tcf/i;
  for (let x = el.parentElement; x && x !== document.body; x = x.parentElement) {
    const layer = x.matches("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]") || named.test(`${x.id} ${x.getAttribute("class") ?? ""}`);
    // A wall offers a choice: two controls or more. A lone floating "Cookie settings" tab is no wall.
    const choices = [...x.querySelectorAll("button, a[href], [role=button], input[type=button], input[type=submit]")].filter((c) => (c as HTMLElement).getClientRects().length > 0).length;
    if (layer && choices >= 2 && reads((x.textContent ?? "").slice(0, 8000))) return true;
  }
  const all = ((document.body as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ");
  return framed && all.length <= 6000 && reads(all);
}

/** The first visible control in a frame, of a role, found by `start` and held whole to `fits`. */
async function controlIn(frame: Frame, start: RegExp, fits: (name: string) => boolean): Promise<{ el: ReturnType<Frame["getByRole"]>; name: string } | undefined> {
  for (const role of ["button", "link"] as const) {
    const all = frame.getByRole(role, { name: start });
    const count = Math.min(await all.count().catch(() => 0), 8);
    for (let i = 0; i < count; i++) {
      const el = all.nth(i);
      if (!(await el.isVisible().catch(() => false))) continue;
      const name = ((await el.getAttribute("aria-label").catch(() => null)) || (await el.innerText({ timeout: 1000 }).catch(() => "")) || "").replace(/\s+/g, " ").trim();
      if (fits(name)) return { el, name };
    }
  }
  return undefined;
}

/**
 * A wall with no "no" on its first layer, but a control to manage the choices: that layer is opened, and
 * answered there. A "no" it shows is pressed; else its choices are turned off (never on), read again, and
 * only when every one reads off is the control that keeps them pressed ("Confirm choices"). Never "Accept
 * all". A choice that can't be read, or stays on: the wall is left as it is. What was pressed, or nothing.
 */
async function declineInLayer(page: Page, frame: Frame): Promise<string | undefined> {
  if (!(await frame.evaluate(readsLikeConsent).catch(() => false))) return undefined;
  const manage = await controlIn(frame, MANAGES_START, managesConsent);
  if (!manage) {
    // The second layer is open already (a press opened it, or the site drew it first): no control to manage the
    // choices, but one that keeps them, inside the wall itself. Answered there by the same rule: every choice off,
    // read again, and only then kept.
    const keep = await controlIn(frame, KEEPS_START, keepsChoices);
    if (!keep || !(await keep.el.evaluate(inConsentLayer, frame !== page.mainFrame()).catch(() => false))) return undefined;
    const kept = await keepAllOff(page, [frame]);
    return kept ? `${kept} with every choice off` : undefined;
  }
  // Only a control of the wall itself: a site's own "Settings" link beside a footer that mentions cookies is never pressed.
  const ofWall = await manage.el.evaluate(inConsentLayer, frame !== page.mainFrame()).catch(() => false);
  if (!ofWall) return undefined;
  if (!(await manage.el.click({ timeout: 8000 }).then(() => true, () => false))) return undefined;
  await page.waitForTimeout(800);
  // The second layer may be drawn in the same frame, or in another of the page's.
  for (const f of [frame, ...page.frames().filter((x) => x !== frame)]) {
    const no = await rejectIn(f);
    if (no && (await no.click().then(() => true, () => false))) return `${manage.name}, then ${no.name}`;
  }
  const kept = await keepAllOff(page, [frame, ...page.frames().filter((x) => x !== frame)]);
  return kept ? `${manage.name}, then ${kept} with every choice off` : undefined;
}

/**
 * In the first of `frames` that shows a control keeping the choices ("Confirm choices"): every choice turned off
 * (only those on and changeable), read again, and only when every one reads off is that control pressed. Its name,
 * or nothing (a choice that can't be read, or stays on: the wall is left as it is).
 */
async function keepAllOff(page: Page, frames: readonly Frame[]): Promise<string | undefined> {
  for (const f of frames) {
    const keep = await controlIn(f, KEEPS_START, keepsChoices);
    if (!keep) continue;
    const handle = await keep.el.elementHandle({ timeout: 2000 }).catch(() => null);
    if (!handle) return undefined;
    const whole = f !== page.mainFrame();
    const first = await handle.evaluate(layerChoices, { off: false, whole }).catch(() => null);
    if (!first || !first.toggles.length) return undefined;
    // Turned off (only those on and changeable), then read again once the page has had a moment to redraw.
    if (first.toggles.some((t) => t.on === true && !t.disabled)) {
      await handle.evaluate(layerChoices, { off: true, whole }).catch(() => null);
      await page.waitForTimeout(400);
    }
    const now = await handle.evaluate(layerChoices, { off: false, whole }).catch(() => null);
    if (!now || !layerAllOff(now.toggles, now.words).ok) return undefined;
    if (!(await keep.el.click({ timeout: 8000 }).then(() => true, () => false))) return undefined;
    return keep.name;
  }
  return undefined;
}

/**
 * Answers a consent wall "no", if one shows: on the page itself, or in one of its frames (many walls
 * are a frame of their own). Waits a little for one to appear, as most are drawn after the page.
 * A wall with no "no" of its own is answered on its second layer (declineInLayer), once.
 * Returns what was pressed ("Reject all"), or nothing when there was no wall.
 */
export async function rejectConsent(page: Page, { waitMs = 3000, goneMs = 12_000 }: { waitMs?: number; goneMs?: number } = {}): Promise<string | undefined> {
  const until = Date.now() + waitMs;
  do {
    for (const frame of [page.mainFrame(), ...page.frames().filter((f) => f !== page.mainFrame())]) {
      const found = await rejectIn(frame);
      if (!found) continue;
      const before = page.url();
      const clicked = await found.click().then(() => true, () => false);
      if (!clicked) continue;
      // A wall on a page of its own sends the browser back to the site: wait for that to land.
      if (onConsentHost(before)) await page.waitForURL((u) => !onConsentHost(u.href), { timeout: 15_000 }).catch(() => {});
      // A wall on the page says "Saving your choice" for a while, and may load the page again: answered
      // only once no wall shows, so the test's first look isn't of the wall going away.
      const gone = Date.now() + goneMs;
      while (Date.now() < gone) {
        await page.waitForTimeout(400);
        await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
        if (!(await wallShows(page))) break;
      }
      await page.waitForTimeout(300);
      return found.name;
    }
    if (Date.now() >= until) break;
    await page.waitForTimeout(400);
  } while (Date.now() < until);
  // No "no" on any first layer: its second layer, once, in the frame that reads like a wall.
  for (const frame of [page.mainFrame(), ...page.frames().filter((f) => f !== page.mainFrame())]) {
    const said = await declineInLayer(page, frame).catch(() => undefined);
    if (!said) continue;
    await settleAfter(page, goneMs);
    return said;
  }
  return undefined;
}

/** After a wall was answered: waits until no wall shows (or `goneMs` passes), as the wall may save and load the page again. */
async function settleAfter(page: Page, goneMs: number): Promise<void> {
  const gone = Date.now() + goneMs;
  while (Date.now() < gone) {
    await page.waitForTimeout(400);
    await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
    if (!(await wallShows(page))) break;
  }
  await page.waitForTimeout(300);
}

/** Whether a consent wall still shows: a reject control visible in the page or a frame, or an open dialog that reads like one. */
export async function wallShows(page: Page): Promise<boolean> {
  for (const frame of page.frames()) if (await rejectIn(frame).catch(() => undefined)) return true;
  return page.evaluate(() => {
    for (const el of document.querySelectorAll("dialog[open], [role=dialog], [aria-modal=true]")) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (!r.width || !r.height || st.display === "none" || st.visibility === "hidden") continue;
      if (/\bcookies?\b|\bconsent\b|before you continue|saving your choice/i.test((el.textContent ?? "").slice(0, 5000))) return true;
    }
    return false;
  }).catch(() => false);
}
