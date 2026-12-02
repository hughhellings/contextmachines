/**
 * Whether a step's check holds, measured in the browser with no AI: words visible on the page, the
 * address, an element by role and name, or the title. It waits a little (up to 5s) for a page still
 * settling, then says what was expected and what was there instead.
 */
import type { Frame, Page } from "playwright";
import { withoutSecrets } from "./cache.ts";
import { deepText } from "./shadow.ts";
import { textInView } from "./measured.ts";
import { countByOwnText, ITEM_ROLES, itemFacts, nativeOptionShown, wordsIn, type ItemFact } from "./count-items.ts";
import type { Check } from "./types.ts";
import { downloadHolds, downloadsOf } from "./widgets.ts";
import { itemsHold, type ItemsArg } from "./items.ts";
import { didYouMean, fold, foldLower, leadingWordsQuery, nameQuery, nearMiss, textHas, wholeNameQuery, wordsSource } from "./fold.ts";

export const CHECK_WAIT_MS = 5000;

/** Words as checks compare them: quote and dash shapes alike, spaces run together, case aside (fold.ts). */
const norm = foldLower;

/** Words too common to make a line the nearest. */
const NEAR_SKIP = new Set(["the", "and", "for", "with", "this", "that", "are", "was", "you", "your", "from", "has", "have", "its", "not", "but", "all", "our"]);
/**
 * The page's line (or sentence) sharing the most words with what was looked for ("born 1950" → "Born 23 June 1912
 * Maida Vale, London"), cut to 100 characters, or nothing when no line shares a word of three letters or a number. Pure.
 */
export function nearestLine(text: string, want: string): string | undefined {
  const wordsOf = (t: string) => new Set((t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => (w.length >= 3 && !NEAR_SKIP.has(w)) || /\p{N}/u.test(w)));
  const wanted = wordsOf(want);
  if (!wanted.size) return undefined;
  let best: { line: string; shared: number } | undefined;
  for (const raw of text.split(/\n+|(?<=[.!?])\s+/).slice(0, 4000)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const shared = [...wordsOf(line)].filter((w) => wanted.has(w)).length;
    if (shared && (!best || shared > best.shared)) best = { line, shared };
  }
  if (!best) return undefined;
  return best.line.length > 100 ? `${best.line.slice(0, 99)}…` : best.line;
}

/**
 * A text check whose words aren't on the page, though a run of its words a letter off is (fold.ts nearMiss).
 * Words the goal itself gives may be a typo of what the page says: NOT SURE, asking which was meant, never a
 * guess either way. Words only the check gives (the planner's) simply aren't there: a FAIL that says what is. Pure.
 */
export function nearMissed(want: string, near: string, goal = ""): { ok: false; found: string; unsure?: true; near?: true } {
  if (textHas(goal, want)) return { ok: false, unsure: true, near: true, found: `the page says "${near}", close to "${want}" as the goal writes it: ${didYouMean(near)}` };
  return { ok: false, found: `"${want}" isn't on the page; it says "${near}", close to it` };
}

/** The check in words: what a reader expects. */
export function expected(check: Check): string {
  switch (check.kind) {
    case "text_visible":
      return check.inView ? `"${check.text}" shows inside the window (in view)` : `the page shows "${check.text}"`;
    case "url_contains":
      return `the address contains "${check.text}"`;
    case "element_visible":
      if (check.count) return `exactly ${check.count} ${check.count === 1 ? check.role : roles(check.role)} named "${check.name}" ${check.count === 1 ? "is" : "are"} visible${check.only ? ", and nothing else in their list" : ""}`;
      return `a ${check.role}${check.name ? ` named "${check.name}"` : ""} is ${check.inView ? "in view (inside the window)" : "visible"}`;
    case "element_state":
      // Which option is chosen: the guessed role kept (the check reads back the same), never claimed as how it is drawn.
      if (chosenAnyRole(check)) return `"${check.name}" is ${STATE_WORDS.selected}, as ${/^[aeiou]/.test(check.role) ? "an" : "a"} ${check.role} or any control showing it chosen`;
      return check.name ? `the ${check.role} "${check.name}" is ${STATE_WORDS[check.state] ?? check.state}` : check.count ? `at least ${check.count} ${check.count === 1 ? check.role : roles(check.role)} showing ${check.count === 1 ? "is" : "are"} ${STATE_WORDS[check.state] ?? check.state}` : `every ${check.role} showing is ${STATE_WORDS[check.state] ?? check.state}`;
    case "field_value":
      return `the ${check.role}${check.name ? ` "${check.name}"` : ""} holds "${check.value}"`;
    case "title_contains":
      return `the title contains "${check.text}"`;
    case "password_gone":
      return "the sign-in form is gone (no password field shows)";
    case "signed_in":
      return `signed in: no password or code field shows${check.left ? `, the address has left ${check.left}` : ""}${check.text ? `, and the page shows "${check.text}"` : check.url ? `, and the address contains "${check.url}"` : ""}`;
    case "video_playing":
      return "the page's video is playing (its time moves on)";
    case "video_paused":
      return "the page's video is paused (it has played, and its time stands still)";
    case "judged":
      return `an AI judges: "${check.claim}"`;
    case "download_contains":
      return `a file downloaded in this run holds "${check.text}"`;
    case "text_formatted":
      return `exactly "${check.text}" is ${check.format} on the page`;
    case "every_item":
      return everyItemWords(check);
    case "none":
      return "nothing to measure (a step on the way)";
  }
}

/** What itemsHold is asked for an every_item check (items.ts): only the fields it has, a limit only with a price, for "every". */
export function itemsArgOf(check: Extract<Check, { kind: "every_item" }>): ItemsArg {
  const { mode, text, price, role, name, within, about, scope, soft, named, bound } = check;
  return { mode, ...(text ? { text } : {}), ...(price ? { price } : {}), ...(price && bound && mode === "every" ? { bound } : {}), ...(role ? { role } : {}), ...(name ? { name } : {}), ...(within ? { within } : {}), ...(about ? { about } : {}), ...(scope ? { scope } : {}), ...(soft ? { soft } : {}), ...(named ? { named } : {}) };
}

/** An every_item check in words: "every item in the list shows \"longterm\"", "every row's only control is the link \"edit\"". */
export function everyItemWords(check: Extract<Check, { kind: "every_item" }>): string {
  const where = check.within ? `in "${check.within}"` : "in the list or table";
  const limit = check.bound && check.mode === "every" ? ` ${check.bound.op === "<" ? "under" : check.bound.op === "<=" ? "at most" : check.bound.op === ">" ? "over" : "at least"} ${check.bound.currency}${check.bound.value}` : "";
  const what = check.role ? `the ${check.role} "${check.name}"` : check.price ? `a price${limit}` : `"${check.text}"`;
  if (check.mode === "none") return `no item ${where} shows ${what}`;
  if (check.mode === "only" && check.role) return `every item ${where} offers only ${what}, and no other control`;
  return `every item ${where} ${check.role ? "has" : "shows"} ${what} (at least one item, each read by its own shown words)`;
}

export interface Verified {
  ok: boolean;
  expected: string;
  found: string;
  /** It couldn't be measured honestly (too many elements to read each one): NOT SURE, never a FAIL or a PASS. */
  unsure?: true;
  /** The named field is gone after the page switched language, and another of its role shows (fieldVanished): unsure, and a second opinion may look. */
  vanished?: true;
  /** The goal's own words are a letter off what the page says (nearMissed): unsure, said as a likely typo. */
  near?: true;
}

/** The page's main video now: the largest one showing, in the page itself. */
export interface VideoState {
  time: number;
  paused: boolean;
  ended: boolean;
}

/** Runs in the page: the largest visible <video>'s time and state, or null when none shows. Self-contained. */
function mainVideo(): VideoState | null {
  let best: HTMLVideoElement | undefined;
  let area = 0;
  for (const v of document.querySelectorAll("video")) {
    const r = v.getBoundingClientRect();
    const a = r.width * r.height;
    if (r.width >= 50 && r.height >= 30 && a > area) {
      best = v;
      area = a;
    }
  }
  return best ? { time: best.currentTime, paused: best.paused, ended: best.ended } : null;
}

/** How long a video is watched to tell playing from paused. */
export const VIDEO_WATCH_MS = 1500;

/**
 * Whether a video is playing or paused, measured: two readings of the main video's time, a moment
 * apart. Playing: its time moved on and it isn't paused. Paused: it is paused, has played (time past
 * 0), and its time stood still. Exported for tests: it takes the two readings.
 */
export function videoVerdict(kind: "video_playing" | "video_paused", a: VideoState | null, b: VideoState | null): { ok: boolean; found: string } {
  if (!a || !b) return { ok: false, found: "there's no video showing on the page" };
  const moved = b.time - a.time;
  const at = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const state = `${b.paused ? "paused" : b.ended ? "ended" : "not paused"}, its time ${moved > 0.05 ? `went from ${at(a.time)} to ${at(b.time)}` : `stayed at ${at(b.time)}`}`;
  if (kind === "video_playing") return { ok: moved >= 0.3 && !b.paused, found: `the video is ${state}` };
  // Paused, not stalled: a video waiting for data stands still too, but isn't paused.
  return { ok: b.paused && moved < 0.05 && b.time > 0, found: `the video is ${state}` };
}

/** Words a page shows when a sign-in hasn't finished (or didn't work): a code or a link to wait for, a wrong password, a lock. */
export const NOT_SIGNED_IN = /\b(check your (e-?mail|inbox|phone)|we('ve| have)? (just )?sent (you )?(a|an|the) (code|link|e-?mail|message|text)|enter (the |your |a )?(\d-digit |six-digit )?(code|verification code|confirmation code|security code|one[- ]time (pass)?code|authentication code|2fa code)|verify (it's|it is) you|wrong (email|e-mail|username|user name|password)|incorrect (email|e-mail|username|password)|invalid (email|e-mail|username|password|credentials|login)|(password|email) (is )?(incorrect|wrong|invalid)|(sign[- ]?in|log[- ]?in|login|authentication) (failed|was unsuccessful|unsuccessful|error)|(don't|do not|didn't|did not) match (our records|any account)|(account|user) (is )?(locked|blocked|suspended)|too many (attempts|tries|sign-in attempts))\b/i;

/**
 * Words a page shows when the site asks to confirm a new device or that it's really you, by email or
 * another device, with no code to type (DEVICE_CHECK): a run never waits for that, and never sends the
 * sign-in again (each send could mail the person again).
 */
export const DEVICE_CHECK_WORDS = /\b(new (device|browser|location) (detected|sign[- ]?in|login|log[- ]?in)|unrecogni[sz]ed (device|browser)|confirm (it'?s|it is) (really )?you|verify (it'?s|it is) (really )?you|(confirm|approve|verify) (this|your) (sign[- ]?in|login|log[- ]?in)|(confirm|verify) (this|your) (device|browser)|device (verification|approval|confirmation)|we (sent|emailed) you an? (e-?mail|link|message) to (confirm|approve|verify))\b/i;

/** Words that say it is the sign-in asking (it's you, an email sent to confirm): enough on any page. */
const DEVICE_CHECK_STRONG = /\b(confirm|verify) (it'?s|it is) (really )?you\b|\bwe (sent|emailed) you an? (e-?mail|link|message) to (confirm|approve|verify)\b|\bdevice (verification|approval|confirmation)\b/i;

/**
 * A new-device check on this page, measured: its words, only while the page is still the sign-in's
 * ("it's you", an email sent to confirm, "check your email", or an address on the sign-in's way), never a
 * signed-in page that talks about devices ("Add new device", "Approve this device" in a settings list).
 */
export function deviceCheckIn(text: string, url: string): string | undefined {
  const words = DEVICE_CHECK_WORDS.exec(text)?.[0];
  if (!words) return undefined;
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {
    // no address: the words alone decide
  }
  const onTheWay = /\/(log-?in|sign-?in|signon|auth|verify|verification|confirm|device|challenge|2fa|mfa|checkpoint)\b/i.test(path);
  return DEVICE_CHECK_STRONG.test(text) || NOT_SIGNED_IN.test(text) || onTheWay ? words : undefined;
}

/** Runs in the page (each frame): what tells a signed-in page from a half-way one. Self-contained. */
function signInState(): { password: number; code: number; providers: number; text: string } {
  const shown = (e: Element) => (e as HTMLElement).offsetParent !== null || (e as HTMLElement).getClientRects().length > 0;
  // Into open shadow roots too: a sign-in form may be a web component.
  const all = (sel: string): Element[] => {
    const out: Element[] = [];
    const walk = (root: Document | ShadowRoot, depth: number) => {
      out.push(...root.querySelectorAll(sel));
      if (depth > 4) return;
      for (const el of root.querySelectorAll("*")) if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
    };
    walk(document, 0);
    return out;
  };
  const fields = (all("input") as HTMLInputElement[]).filter(shown);
  const password = fields.filter((e) => e.type === "password").length;
  const said = (e: HTMLInputElement) => [e.name, e.id, e.getAttribute("autocomplete"), e.getAttribute("aria-label"), e.placeholder, ...[...(e.labels ?? [])].map((l) => l.textContent)].join(" ").toLowerCase();
  const texty = (e: HTMLInputElement) => /^(text|tel|number|)$/.test(e.type);
  let code = fields.filter((e) => e.getAttribute("autocomplete") === "one-time-code" || (texty(e) && /\b(otp|one[- ]?time|verification|confirmation code|2fa|mfa|totp|auth(entication)? code|security code|sign-in code|login code|digit \d)\b/.test(said(e)))).length;
  // A code split into one-digit boxes (four or more), whatever they are called.
  if (fields.filter((e) => texty(e) && e.maxLength === 1).length >= 4) code++;
  // Only a provider's buttons ("Continue with Google"): a sign-in page, not a signed-in one.
  const providers = all("button, a, [role=button]").filter((e) => shown(e) && /^(continue|sign in|log in|login|sign up) with (google|github|microsoft|apple|facebook|gitlab|linkedin|x|twitter|sso|saml|okta|email)$/i.test((e.textContent ?? "").replace(/\s+/g, " ").trim())).length;
  return { password, code, providers, text: (document.body?.innerText ?? "").slice(0, 20_000) };
}

/** The sign-in state of the page and every frame in it (a sign-in form in an iframe is still a sign-in form). */
async function signInStateAll(page: Page): Promise<{ password: number; code: number; providers: number; text: string }> {
  const s = await page.evaluate(signInState);
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const f = await frame.evaluate(signInState).catch(() => undefined);
    if (!f) continue;
    s.password += f.password;
    s.code += f.code;
    s.providers += f.providers;
  }
  return s;
}

/**
 * The words of a "confirm it's a new device" page, measured with no AI: shown with no password field and
 * no code field to type into (a page with a code field is a code to type, not this). Nothing when it isn't one.
 */
export async function deviceCheckOn(page: Page): Promise<string | undefined> {
  const s = await signInStateAll(page).catch(() => undefined);
  if (!s || s.password || s.code) return undefined;
  return deviceCheckIn(s.text, page.url());
}

/**
 * A page asking for a sign-in code sent to the person, measured with no AI: "sms" when it says the code
 * was texted (a text, SMS, a phone), "code" for any other code field, nothing when there's no code field
 * to fill or it is an authenticator's.
 */
export async function codePageOn(page: Page): Promise<"sms" | "code" | undefined> {
  const s = await signInStateAll(page).catch(() => undefined);
  // An authenticator's code is made on this machine (totp), never a code sent to the person.
  if (!s?.code || /\bauthenticator\b|\bauthentication app\b/i.test(s.text)) return undefined;
  return /\b(text(ed)?( message)?|sms|phone( number)?|mobile)\b/i.test(s.text) ? "sms" : "code";
}


async function signedIn(page: Page, check: Extract<Check, { kind: "signed_in" }>): Promise<{ ok: boolean; found: string }> {
  const s = await signInStateAll(page);
  // Said as evidence: never a token the address carries (a magic link's, a callback's).
  const url = withoutSecrets(page.url());
  if (s.password) return { ok: false, found: `a password field still shows, at ${url}` };
  if (s.code) return { ok: false, found: `a code field shows (the sign-in isn't finished), at ${url}` };
  if (s.providers) return { ok: false, found: `the page offers to sign in with a provider ("Continue with …"), at ${url}` };
  const half = NOT_SIGNED_IN.exec(s.text);
  const device = deviceCheckIn(s.text, url);
  if (device) return { ok: false, found: `the site asks to confirm a new device ("${half ? half[0] : device}"), at ${url}` };
  if (half) return { ok: false, found: `the page says "${half[0]}", at ${url}` };
  if (check.left) {
    let path = "";
    try {
      path = new URL(url).pathname;
    } catch {
      // not an address
    }
    if (path.replace(/\/+$/, "") === check.left.replace(/\/+$/, "")) return { ok: false, found: `the address is still the sign-in page (${url})` };
  }
  if (check.text && !norm(s.text).includes(norm(check.text))) return { ok: false, found: `the page doesn't show "${check.text}", at ${url}` };
  if (check.url && !norm(url).includes(norm(check.url))) return { ok: false, found: `the address is ${url}` };
  return { ok: true, found: "" };
}

/** The page's embedded frames a person can see now (the frame element on screen, not tiny), at most 8. */
async function shownFrames(page: Page): Promise<Frame[]> {
  const out: Frame[] = [];
  for (const f of page.frames()) {
    if (f === page.mainFrame() || out.length >= 8) continue;
    const box = await f.frameElement().then((e) => e.boundingBox()).catch(() => null);
    if (box && box.width >= 40 && box.height >= 40) out.push(f);
  }
  return out;
}

/**
 * Runs in the page: whether one drawn element's own words hold these words whole (fold.ts wordsSource's pattern,
 * made outside). The page's text runs side-by-side controls together ("Say hello" beside "Delete account" reads
 * "Say helloDelete account"), where whole words would miss them; an element read alone starts and ends at its own
 * edges. Never what a field or editable box holds (the test may have typed it), nor an element holding one (a
 * wrapper's words hold what was typed inside it), a script or a list's options. Self-contained.
 */
export function wordsInOne(arg: { source: string; flags: string }): boolean {
  // fold.ts fold, carried here: this runs in the page.
  const fold = (t: string) => t.replace(/[\u00B2\u00B3\u00B9\u2070-\u209F]/g, " ").replace(/\p{Co}/gu, " ").normalize("NFKC").replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
  const re = new RegExp(arg.source, arg.flags);
  /** Where the test may have typed. */
  const TYPED = "textarea,[contenteditable]:not([contenteditable=false])";
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el.closest(`script,style,template,noscript,select,${TYPED}`) || el.querySelector(TYPED)) continue;
    // The words anywhere inside it first (cheap), then as it is drawn.
    if (!re.test(fold(el.textContent ?? ""))) continue;
    if (!(el as HTMLElement).getClientRects().length || getComputedStyle(el).visibility === "hidden") continue;
    if (re.test(fold((el as HTMLElement).innerText ?? ""))) return true;
  }
  return false;
}

/**
 * Runs in the page: whether an element on screen (wholly inside the viewport, shown, not hidden from assistive
 * tech, not a form field's value) has these exact words as all of its own words, case and spaces aside.
 * Its tag, or "" when none. Self-contained. Whole words only: a sentence that holds the name never counts.
 */
export function wordsOnScreen(name: string): string {
  // fold.ts foldLower, carried here: this runs in the page.
  const fold = (t: string) => t.replace(/[\u00B2\u00B3\u00B9\u2070-\u209F]/g, " ").replace(/\p{Co}/gu, " ").normalize("NFKC").replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
  const want = fold(name);
  if (!want) return "";
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el instanceof HTMLScriptElement || el instanceof HTMLStyleElement || el.closest("script,style,template,noscript,textarea,select,[aria-hidden=true],[hidden],[inert]")) continue;
    const words = fold((el as HTMLElement).innerText ?? el.textContent ?? "");
    if (words !== want) continue;
    // The innermost element with those words: its children don't all say them.
    if (Array.from(el.children).some((c) => fold((c as HTMLElement).innerText ?? "") === want)) continue;
    const st = getComputedStyle(el);
    if (st.visibility !== "visible" || st.display === "none" || Number(st.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    // Wholly on screen, as a person would read it: half a row at the bottom edge isn't in view yet.
    if (r.width < 1 || r.height < 1 || r.top < -1 || r.left < -1 || r.bottom > vh + 1 || r.right > vw + 1) continue;
    return el.tagName.toLowerCase();
  }
  return "";
}

/**
 * Runs in the page: whether exactly these words carry a format (bold, italic, underline, strikethrough),
 * measured in the DOM, as an editor's own check reads it. Inside the page's editors (contenteditable) when
 * one holds the words, else the page. Every letter of the words must be formatted (a <b>/<strong>, a font
 * weight of 600 or more, an <i>/<em> or italic style, a text decoration on it or an ancestor), the letters
 * right beside them (in the same editor, or block) not: "release approved" all bold isn't "approved" bold.
 * A word in a heading or button that is bold by itself never counts as its neighbours are bold too.
 * "" when it holds, else what was found. Self-contained.
 */
export function formattedWords(arg: { text: string; format: string }): string {
  const want = arg.text.replace(/\s+/g, "").toLowerCase();
  if (!want) return "no words to look for";
  const fmt = arg.format;
  const has = (el: Element | null): boolean => {
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (fmt === "bold") return Number(st.fontWeight) >= 600 || /^(bold|bolder)$/.test(st.fontWeight);
      if (fmt === "italic") return st.fontStyle === "italic" || st.fontStyle.startsWith("oblique");
      const line = st.textDecorationLine || st.textDecoration;
      if (fmt === "underline" && /underline/.test(line)) return true;
      if (fmt === "strikethrough" && /line-through/.test(line)) return true;
      if (getComputedStyle(e).display !== "inline" && e.matches("p,div,li,td,th,section,article,body,[contenteditable]")) return false;
    }
    return false;
  };
  const shown = (el: Element | null) => {
    if (!el) return false;
    if (el.closest("script,style,template,noscript,[hidden],[aria-hidden=true]")) return false;
    const st = getComputedStyle(el);
    return st.display !== "none" && st.visibility !== "hidden";
  };
  const chars = (root: Element) => {
    const out: { c: string; f: boolean }[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!shown(el)) continue;
      const f = has(el);
      for (const c of n.textContent ?? "") if (/\S/.test(c)) out.push({ c: c.toLowerCase(), f });
    }
    return out;
  };
  const editors = Array.from(document.querySelectorAll("[contenteditable]:not([contenteditable=false])")).filter((e) => !e.parentElement?.closest("[contenteditable]:not([contenteditable=false])"));
  const holding = editors.filter((e) => (e.textContent ?? "").replace(/\s+/g, "").toLowerCase().includes(want));
  const roots: Element[] = holding.length ? holding : Array.from(document.body?.querySelectorAll("p,li,td,th,dd,h1,h2,h3,h4,h5,h6,div,span") ?? []).filter((e) => (e.textContent ?? "").replace(/\s+/g, "").toLowerCase().includes(want) && !Array.from(e.children).some((c) => (c.textContent ?? "").replace(/\s+/g, "").toLowerCase().includes(want)));
  if (!roots.length) return `the page doesn't show "${arg.text}"`;
  for (const root of roots.slice(0, 20)) {
    const cs = chars(root);
    const flat = cs.map((x) => x.c).join("");
    for (let at = flat.indexOf(want); at >= 0; at = flat.indexOf(want, at + 1)) {
      const inside = cs.slice(at, at + want.length).every((x) => x.f);
      const before = at > 0 ? cs[at - 1]!.f : false;
      const after = at + want.length < cs.length ? cs[at + want.length]!.f : false;
      if (inside && !before && !after) return "";
    }
  }
  return `"${arg.text}" isn't ${fmt} on its own there (the words beside it are formatted the same, or it isn't formatted)`;
}

/**
 * Runs in the page: the words show in the page's text only inside controls a person still presses or
 * fills (a button, a link, a field, its label: "Submit payment" for a check on "payment"), never in
 * other text. A control's label is an invitation to act, not what an action led to, so a check that
 * holds only there is no early end of a step (run.ts: the AI is asked whether it is done). False when
 * the words are in other text, or nowhere in the text at all. Self-contained.
 */
export function onlyOnControls(text: string): boolean {
  const fold = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
  const want = fold(text);
  if (!want || !document.body) return false;
  const CONTROLS = "button,a[href],[role=button],[role=link],[role=menuitem],[role=tab],[role=option],input,select,textarea,label,option,summary";
  const on: string[] = [];
  const off: string[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement;
    if (!el || el.closest("script,style,template,noscript")) continue;
    (el.closest(CONTROLS) ? on : off).push(node.textContent ?? "");
  }
  for (const el of Array.from(document.querySelectorAll("input[type=submit],input[type=button]"))) on.push((el as HTMLInputElement).value ?? "");
  return !fold(off.join(" ")).includes(want) && fold(on.join(" ")).includes(want);
}

/** Roles a person presses, which a page may draw as another of them, or as a plain tile. */
const CONTROL_ROLES = new Set(["button", "link", "menuitem", "menuitemradio", "menuitemcheckbox", "tab", "option", "item"]);

/**
 * Runs in the page: an element on screen whose own words (its CSS ::before/::after content counted, as a
 * screen shows it) begin with the name, word for word, and are short (at most 4 words, 40 letters): a
 * control named in other words than a check's role ("Confirm ship", a plain tile, for a Confirm button).
 * Never a heading or a paragraph, a form field, or words hidden from assistive tech. Its tag, or "". Self-contained.
 */
export function nameStartsOnScreen(name: string): string {
  // fold.ts foldLower, carried here: this runs in the page.
  const fold = (t: string) => t.replace(/[\u00B2\u00B3\u00B9\u2070-\u209F]/g, " ").replace(/\p{Co}/gu, " ").normalize("NFKC").replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
  const want = fold(name);
  if (!want) return "";
  const pseudo = (el: Element, which: "::before" | "::after") => {
    const c = getComputedStyle(el, which).content;
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(c ?? "");
    return m ? m[1]!.replace(/\\(.)/g, "$1") : "";
  };
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el.closest("script,style,template,noscript,textarea,select,input,label,legend,dt,th,caption,figcaption,h1,h2,h3,h4,h5,h6,p,[role=heading],[aria-hidden=true],[hidden],[inert]")) continue;
    if (Array.from(el.children).some((c) => fold((c as HTMLElement).innerText ?? "") !== "" || pseudo(c, "::before") || pseudo(c, "::after"))) continue;
    const words = fold(`${pseudo(el, "::before")} ${(el as HTMLElement).innerText ?? el.textContent ?? ""} ${pseudo(el, "::after")}`);
    if (!words || words.length > 40 || words.split(" ").length > 4) continue;
    if (words !== want && !words.startsWith(`${want} `)) continue;
    const st = getComputedStyle(el);
    if (st.visibility !== "visible" || st.display === "none" || Number(st.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.top < -1 || r.left < -1 || r.bottom > vh + 1 || r.right > vw + 1) continue;
    return el.tagName.toLowerCase();
  }
  return "";
}

/**
 * Runs in the page: whether the words show in what a rendered element draws with CSS content (its
 * ::before, its own text and its ::after, read together, as the screen shows them): a label drawn by
 * the style sheet on an empty div. Only an element that is rendered and visible now, with a quoted
 * string as its content: the words sitting in a style sheet's source (always in the DOM) never count,
 * nor content on an element not drawn. Self-contained.
 */
export function cssWordsShown(arg: { source: string; flags: string }): boolean {
  // fold.ts fold, carried here: this runs in the page.
  const fold = (t: string) => t.replace(/[\u00B2\u00B3\u00B9\u2070-\u209F]/g, " ").replace(/\p{Co}/gu, " ").normalize("NFKC").replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
  // Whole words by fold.ts wordsSource's pattern, made outside and carried in.
  const re = new RegExp(arg.source, arg.flags);
  const has = (t: string) => re.test(fold(t));
  const pseudo = (el: Element, which: "::before" | "::after") => {
    const st = getComputedStyle(el, which);
    if (st.display === "none" || st.visibility === "hidden") return "";
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(st.content ?? "");
    return m ? m[1]!.replace(/\\(.)/g, "$1") : "";
  };
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el.closest("script,style,template,noscript,head,[hidden]")) continue;
    const before = pseudo(el, "::before");
    const after = pseudo(el, "::after");
    if (!before && !after) continue;
    const st = getComputedStyle(el);
    if (st.visibility !== "visible" || st.display === "none" || Number(st.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (has(`${before} ${(el as HTMLElement).innerText ?? ""} ${after}`)) return true;
  }
  return false;
}

/** A role said for more than one ("checkboxes"). */
export const roles = (role: string) => `${role}${/(x|s|ch|sh)$/.test(role) ? "es" : "s"}`;

/** The state words of an element_state check, as a reader says them. */
export const STATE_WORDS: Record<string, string> = { checked: "ticked", unchecked: "not ticked", selected: "selected", pressed: "pressed", expanded: "open (expanded)", collapsed: "closed (collapsed)", disabled: "disabled (greyed out)", enabled: "enabled (usable)" };

/** The most elements of a role a state or value check reads one by one; more than this is NOT SURE, never a guess. */
export const MAX_READ = 200;

/**
 * Runs in the page on elements of a role: what each one's state is now, read from the DOM, and whether it
 * is `state`. A native checkbox or radio by its `checked` (a part-ticked one is neither), else aria-checked;
 * selected by an <option>'s `selected`, else aria-selected, else the ticked state, else aria-pressed (an
 * option chosen in a tab list, a radio group or a toggle-button switch alike); aria-pressed; <details>/<summary> open, else aria-expanded;
 * disabled by the browser's own :disabled (a disabled fieldset's too) or aria-disabled on it or a box around it.
 * An element that says nothing of that state is never in it, nor out of it. `shown`: a person can see it,
 * a label of it, or the list it is chosen in. With `beside`, only the elements with no name of their own
 * whose words written right beside them, on their line, are those (the text after it up to the next
 * element that isn't inline text, else the text before it: "<input type=checkbox> Email me<br>"). Every
 * element is read (the caller refuses more than MAX_READ). Self-contained.
 */
export function statesOf(els: Element[], a: { state: string; beside?: string }): { ok: boolean; now: string; shown: boolean }[] {
  const stateOf = (el: Element, state: string): { ok: boolean; now: string; shown: boolean } => {
    const seen = (e: Element | null | undefined): boolean => {
      if (!e) return false;
      const st = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      return st.visibility !== "hidden" && st.display !== "none" && r.width >= 1 && r.height >= 1;
    };
    const input = el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio") ? el : undefined;
    const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? Array.from(el.labels ?? []) : [];
    const shown = seen(el) || labels.some(seen) || (el instanceof HTMLOptionElement && seen(el.closest("select")));
    const aria = (a: string) => el.getAttribute(a);
    if (state === "checked" || state === "unchecked") {
      const now = input ? (input.indeterminate ? "mixed" : input.checked ? "true" : "false") : aria("aria-checked");
      const said = now === "true" ? "ticked" : now === "false" ? "not ticked" : now === "mixed" ? "part ticked" : "says nothing of being ticked";
      return { ok: now === (state === "checked" ? "true" : "false"), now: said, shown };
    }
    if (state === "selected") {
      // Chosen by whichever state the control carries: an <option>'s selected, else aria-selected (a tab, an
      // option), else a radio's, checkbox's or switch's ticked state, else a toggle button's aria-pressed.
      const ticked = input ? (input.indeterminate ? "mixed" : String(input.checked)) : aria("aria-checked");
      const now = el instanceof HTMLOptionElement ? String(el.selected) : (aria("aria-selected") ?? ticked ?? aria("aria-pressed"));
      return { ok: now === "true", now: now === "true" ? "selected" : now === "false" ? "not selected" : now === "mixed" ? "part selected" : "says nothing of being selected", shown };
    }
    if (state === "pressed") {
      const now = aria("aria-pressed");
      return { ok: now === "true", now: now === "true" ? "pressed" : now === "false" ? "not pressed" : now === "mixed" ? "part pressed" : "says nothing of being pressed", shown };
    }
    if (state === "expanded" || state === "collapsed") {
      const details = el instanceof HTMLDetailsElement ? el : el.tagName === "SUMMARY" && el.parentElement instanceof HTMLDetailsElement ? el.parentElement : undefined;
      const now = details ? String(details.open) : aria("aria-expanded");
      return { ok: now === (state === "expanded" ? "true" : "false"), now: now === "true" ? "open (expanded)" : now === "false" ? "closed (collapsed)" : "says nothing of being open or closed", shown };
    }
    if (state === "disabled" || state === "enabled") {
      const off = el.matches(":disabled") || el.closest("[aria-disabled=true]") !== null;
      return { ok: off === (state === "disabled"), now: off ? "disabled (greyed out)" : "enabled (usable)", shown };
    }
    return { ok: false, now: `has no state "${state}"`, shown };
  };
  const wordsBeside = (el: Element): string => {
    const fold = (t: string) => t.replace(/\s+/g, " ").trim();
    if (el.getAttribute("aria-label")?.trim() || el.getAttribute("aria-labelledby")?.trim() || el.getAttribute("title")?.trim() || fold(el.textContent ?? "")) return "";
    if ((el instanceof HTMLInputElement || el instanceof HTMLSelectElement) && (el.labels?.length ?? 0) > 0) return "";
    const INLINE = /^(B|I|EM|STRONG|SPAN|SMALL|U|S|MARK|CODE|ABBR|SUB|SUP)$/;
    const along = (next: boolean): string => {
      const words: string[] = [];
      for (let n = next ? el.nextSibling : el.previousSibling; n; n = next ? n.nextSibling : n.previousSibling) {
        if (n.nodeType === Node.TEXT_NODE) words.push(n.textContent ?? "");
        else if (n.nodeType === Node.ELEMENT_NODE && INLINE.test((n as Element).tagName)) words.push((n as Element).textContent ?? "");
        else if (n.nodeType === Node.ELEMENT_NODE) break;
      }
      return fold((next ? words : words.reverse()).join(""));
    };
    return along(true) || along(false);
  };
  const fold = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
  return els.filter((el) => a.beside === undefined || fold(wordsBeside(el)) === a.beside).map((el) => stateOf(el, a.state));
}

/**
 * Runs in the page on elements of a role (combobox, listbox): the value each one showing now shows as
 * chosen. A <select>'s chosen options, a text box's value, else the chosen option of the list it controls
 * while that list is closed (an open list marks the option under the pointer), else its own words when
 * it holds no options. Never an option merely listed. Self-contained.
 */
export function valuesShown(els: Element[]): string[] {
  const fold = (t: string) => t.replace(/\s+/g, " ").trim();
  const seen = (e: Element) => {
    const st = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return st.visibility !== "hidden" && st.display !== "none" && r.width >= 1 && r.height >= 1;
  };
  const out: string[] = [];
  for (const el of els.slice(0, 200)) {
    if (!seen(el)) continue;
    if (el instanceof HTMLSelectElement) {
      for (const o of Array.from(el.selectedOptions)) out.push(fold(o.label || o.text));
      continue;
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      // A custom dropdown's input stays empty: its chosen value is drawn in the box beside it (faceOf).
      out.push(fold(el.value) || (el.getAttribute("role") === "combobox" ? faceValue(el, faceOf(el)) : ""));
      continue;
    }
    if (el.getAttribute("aria-expanded") !== "true") {
      for (const id of `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.split(/\s+/).filter(Boolean)) {
        for (const o of Array.from(document.getElementById(id)?.querySelectorAll("[role=option][aria-selected=true]") ?? [])) out.push(fold(o.textContent ?? ""));
      }
    }
    // An ARIA listbox shows its selected options as chosen (aria-selected), each by its accessible name.
    if (el.getAttribute("role") === "listbox") {
      for (const o of Array.from(el.querySelectorAll("[role=option][aria-selected=true]"))) if (o.closest("[role=listbox]") === el) out.push(fold(o.getAttribute("aria-label") || (o as HTMLElement).innerText || o.textContent || ""));
      continue;
    }
    const inner = el.querySelector("input,textarea");
    if (inner instanceof HTMLInputElement || inner instanceof HTMLTextAreaElement) out.push(fold(inner.value) || faceValue(el, faceOf(el)));
    else if (!el.querySelector("[role=option],[role=listbox],option,li")) out.push(fold((el as HTMLElement).innerText ?? el.textContent ?? ""));
  }
  return out.filter(Boolean);
}

/** Runs in the page: whether an option of an open list shows (a list's entries are not a chosen value). Self-contained. */
export function openOptionShown(): boolean {
  for (const el of Array.from(document.querySelectorAll("[role=option],[role=listbox],datalist option"))) {
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (st.visibility !== "hidden" && st.display !== "none" && r.width >= 1 && r.height >= 1) return true;
  }
  return false;
}

/**
 * Runs in the page: the box a person sees for a selection control. A custom dropdown's input sits inside a
 * box that also draws its placeholder ("Select...") or its chosen value: the highest wrapper around it that
 * holds no other control and no list, stays about one line tall, and has no words to its left or above it
 * (those are a label's). A native <select>, or a field with a label beside it, is its own box. The words
 * inside the box are the control's own (placeholder, value), never its name. Self-contained.
 */
export function faceOf(el: Element): Element {
  const OTHER = "input:not([type=hidden]),select,textarea,button:not([aria-hidden=true]):not([tabindex='-1']),[role=combobox],[role=listbox],[role=option],option,[role=textbox],[role=checkbox],[role=radio]";
  const quiet = (n: Node) => {
    const p = n.parentElement;
    if (!p || p.closest("script,style,template,noscript,[aria-live],[role=log],[role=status],[aria-hidden=true]")) return true;
    const r = p.getBoundingClientRect();
    return r.width <= 1 || r.height <= 1;
  };
  let f: Element = el;
  for (let up = el.parentElement, d = 0; up && up !== document.body && d < 7; up = up.parentElement, d++) {
    if (Array.from(up.querySelectorAll(OTHER)).some((c) => c !== el && !el.contains(c) && !c.contains(el))) break;
    const fr = f.getBoundingClientRect();
    const ur = up.getBoundingClientRect();
    if (ur.height > Math.max(fr.height, 24) * 1.3 + 8) break;
    let side = false;
    const w = document.createTreeWalker(up, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n && !side; n = w.nextNode()) {
      if (f.contains(n) || !(n.textContent ?? "").trim() || quiet(n)) continue;
      const rg = document.createRange();
      rg.selectNodeContents(n);
      const tr = rg.getBoundingClientRect();
      if (tr.width < 1 || tr.height < 1) continue;
      if (tr.right <= fr.left + 2 || tr.bottom <= fr.top + 2) side = true;
    }
    if (side) break;
    f = up;
  }
  return f;
}

/**
 * Runs in the page: the words a person reads in a selection control's box that aren't typed or a
 * placeholder: a custom dropdown's chosen value(s), drawn beside its (empty) input. "" when none. Self-contained.
 */
export function faceValue(el: Element, face: Element): string {
  if (face === el) return "";
  const out: string[] = [];
  const w = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const p = n.parentElement;
    const t = (n.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!t || !p || el.contains(n)) continue;
    if (p.closest("script,style,template,noscript,[aria-live],[role=log],[role=status],[aria-hidden=true],[role=listbox],[role=option],[id*=placeholder i],[class*=placeholder i]")) continue;
    const r = p.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    out.push(t);
  }
  return out.join(", ");
}

/**
 * Runs in the page: the words a person reads as a selection control's name: its <label>, aria-label or
 * aria-labelledby words, else the nearest words before its box (faceOf), never past another control and
 * never the box's own placeholder or value. Uses faceOf. Self-contained with it.
 */
export function labelOf(el: Element): string {
  const fold = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
  const CONTROL = "input:not([type=hidden]),select,textarea,button,[role=combobox],[role=listbox],[role=textbox],[role=checkbox],[role=radio],[role=slider],[role=spinbutton]";
  const labels = el instanceof HTMLSelectElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? Array.from(el.labels ?? []).map((l) => fold(l.textContent)) : [];
  const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => fold(document.getElementById(id)?.textContent)).join(" ");
  const said = labels.find(Boolean) || fold(el.getAttribute("aria-label")) || fold(by);
  if (said) return said.slice(0, 80);
  let cur: Element | null = faceOf(el);
  for (let depth = 0; cur && depth < 5 && cur !== document.body; depth++, cur = cur.parentElement) {
    for (let n = cur.previousSibling; n; n = n.previousSibling) {
      if (n.nodeType === Node.TEXT_NODE) {
        const t = fold(n.textContent);
        if (t) return t.slice(0, 80);
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const e = n as Element;
      if (e.matches(CONTROL) || e.querySelector(CONTROL)) return "";
      if (e.matches("script,style,template,noscript,[aria-live],[role=log],[role=status],[aria-hidden=true]")) continue;
      const st = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      if (st.display === "none" || st.visibility === "hidden" || r.width < 1 || r.height < 1) continue;
      const t = fold((e as HTMLElement).innerText ?? e.textContent);
      if (t) return t.slice(0, 80);
    }
  }
  return "";
}

/** The page helpers above, as source to put in front of a function run in the page that calls them. */
export const FACE_KIT = `const faceOf = ${faceOf.toString()}; const faceValue = ${faceValue.toString()}; const labelOf = ${labelOf.toString()};`;

/** A function run in the page on elements, with the face helpers (faceOf, faceValue, labelOf) it may call. */
export function withFace<A, R>(fn: (els: Element[], a: A) => R): (els: Element[], a: A) => R {
  return new Function("els", "a", `${FACE_KIT} return (${fn.toString()})(els, a);`) as (els: Element[], a: A) => R;
}

/** One selection control on the page as a person sees it: its name, what it shows as chosen, the options it lists now. */
export type Dropdown = { label: string; values: string[]; options: string[] };

/**
 * Runs in the page (with FACE_KIT): every selection control showing: a <select>, a combobox, a listbox no
 * combobox or select owns. A site search box is not one, nor a native <select> a custom one hides (drawn
 * under 4 pixels), nor a list inside the box of a combobox. With `words` (fold.ts wordsSource's pattern, made
 * outside), also whether those words show whole on the page outside every dropdown's box and lists (a value
 * only a dropdown shows is a dropdown's). Uses faceOf, faceValue, labelOf.
 */
export function dropdownsShown(_els: Element[], a: { words?: { source: string; flags: string } }): { list: Dropdown[]; outside: boolean } {
  const fold = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
  const all = Array.from(document.querySelectorAll("select,[role=combobox],[role=listbox],button[aria-haspopup=listbox],button[aria-haspopup=menu][aria-expanded],button[aria-haspopup=true][aria-expanded]"));
  const idsOf = (e: Element) => `${e.getAttribute("aria-controls") ?? ""} ${e.getAttribute("aria-owns") ?? ""}`.split(/\s+/).filter(Boolean);
  const controlled = new Set(all.flatMap(idsOf));
  const owned = (l: Element) => {
    if (l.closest("select") || (l.id && controlled.has(l.id))) return true;
    for (let up = l.parentElement, d = 0; up && d < 6; up = up.parentElement, d++) {
      const boxes = Array.from(up.querySelectorAll("select,[role=combobox],button[aria-haspopup=listbox],button[aria-haspopup=menu][aria-expanded],button[aria-haspopup=true][aria-expanded]")).filter((b) => !l.contains(b));
      if (boxes.length === 1) return true;
      if (boxes.length > 1) return false;
    }
    return false;
  };
  const shown = (e: Element) => {
    const st = getComputedStyle(e);
    const r = faceOf(e).getBoundingClientRect();
    return st.display !== "none" && st.visibility !== "hidden" && r.width >= 4 && r.height >= 4;
  };
  let kept = all.filter((e) => !e.matches("[type=search],[role=searchbox]") && !e.closest("[role=search],search") && !(e.matches("[role=listbox]") && owned(e)) && shown(e));
  kept = kept.filter((e) => !kept.some((o) => o !== e && e.contains(o)));
  const optionsIn = (root: Element | null | undefined) => Array.from(root?.querySelectorAll("[role=option],option") ?? []).map((o) => fold(o.textContent)).filter(Boolean);
  const list = kept.map((el) => {
    const values: string[] = [];
    const options: string[] = [];
    if (el instanceof HTMLSelectElement) {
      for (const o of Array.from(el.selectedOptions)) values.push(fold(o.label || o.text));
      for (const o of Array.from(el.options)) options.push(fold(o.label || o.text));
    } else {
      if (el instanceof HTMLInputElement) values.push(fold(el.value) || faceValue(el, faceOf(el)));
      else {
        const inner = el.querySelector("input");
        values.push(inner ? fold(inner.value) || faceValue(el, faceOf(el)) : el.matches("[role=listbox]") ? "" : faceValue(el, faceOf(el)) || (el.querySelector("[role=option],option") ? "" : fold((el as HTMLElement).innerText)));
      }
      for (const id of idsOf(el)) options.push(...optionsIn(document.getElementById(id)));
      if (el.matches("[role=listbox]")) options.push(...optionsIn(el));
      for (const r of [el, ...idsOf(el).map((id) => document.getElementById(id))]) for (const o of Array.from(r?.querySelectorAll("[role=option][aria-selected=true]") ?? [])) values.push(fold(o.textContent));
    }
    return { label: labelOf(el), values: [...new Set(values.filter(Boolean))], options: [...new Set(options)] };
  });
  let outside = true;
  if (a.words) {
    const faces = kept.map((e) => faceOf(e));
    const words: string[] = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const p = n.parentElement;
      if (!p || p.closest("script,style,template,noscript,select,option,[role=option],[role=listbox],[aria-live],[role=log],[role=status],[hidden],[aria-hidden=true]") || faces.some((f) => f.contains(n))) continue;
      words.push(n.textContent ?? "");
    }
    outside = new RegExp(a.words.source, a.words.flags).test(fold(words.join(" ")));
  }
  return { list, outside };
}

/** Every selection control showing on the page (dropdownsShown), and whether `text` shows outside them all, as whole words. */
export async function dropdownsOn(page: Page, text?: string): Promise<{ list: Dropdown[]; outside: boolean }> {
  try {
    return await page.locator("html").evaluateAll(withFace(dropdownsShown), { ...(text ? { words: wordsSource(fold(text)) } : {}) });
  } catch {
    return { list: [], outside: true };
  }
}

/** The words a check that names several dropdowns' value, not one of them, ends NOT SURE with. */
export const SEVERAL_DROPDOWNS = "several dropdowns on the page; the check doesn't say which one";

/**
 * A check that reads a selection by its VALUE, not by a control (a combobox, listbox or option named by
 * the value, a combobox field_value with no name, page words that only a dropdown shows): on a page with
 * several dropdowns it can't tell which one holds the value, so its pass is NOT SURE. One dropdown: as it was.
 * Measured on the page, no goal words read.
 */
async function valueOnlyOnSeveral(page: Page, check: Check, opts: VerifyOpts = {}): Promise<string | undefined> {
  const listRoles = /^(combobox|listbox)$/;
  let value = "";
  let named = false;
  if (check.kind === "element_state" || check.kind === "element_visible") {
    if (check.role === "option" && check.name) value = check.name;
    else if (listRoles.test(check.role)) {
      if (!check.name) {
        if (check.kind !== "element_state" || check.state !== "selected") return undefined;
      } else {
        value = check.name;
        named = true;
      }
    } else return undefined;
  } else if (check.kind === "field_value") {
    if (!listRoles.test(check.role) || check.name) return undefined;
    value = check.value;
  } else if (check.kind === "text_visible") value = check.text;
  else return undefined;
  const on = await dropdownsOn(page, check.kind === "text_visible" ? value : undefined);
  if (on.list.length < 2) return undefined;
  const want = norm(value);
  const held = !want || on.list.some((d) => [...d.values, ...d.options].some((v) => check.kind === "text_visible" ? textHas(v, value) : norm(v) === want));
  if (!held) return undefined;
  if (check.kind === "text_visible" && on.outside) return undefined;
  // What a native select offers (an option shown, not one chosen): only when a dropdown the step's words name was
  // read alone and offers it (opts.offers.named) is it that one's. Offered by just one dropdown the words don't
  // name ("the departure list" on a page of "Leaving from" and "Going to"), which one is meant can't be told.
  if (check.kind === "element_visible" && check.role === "option" && opts.offers?.named && (await page.getByRole("option", { name: wholeNameQuery(value) }).evaluateAll(nativeOptionShown).catch(() => [] as boolean[])).some(Boolean) && (await opts.offers.named(value).catch(() => false))) return undefined;
  if (named) {
    // The name is a control's own (its label, or the words around it): that control was measured.
    if (on.list.some((d) => norm(d.label) === want)) return undefined;
    const role = (check as { role: string }).role as Parameters<Page["getByRole"]>[0];
    if ((await page.getByRole(role, { name: value, exact: true }).count().catch(() => 0)) > 0) return undefined;
    const ctx = await byContext(page.getByRole(role, { includeHidden: true }), value, () => [1], undefined);
    if (ctx.got.length) return undefined;
  }
  return SEVERAL_DROPDOWNS;
}

/** Whether a combobox or listbox on the page (or a frame shown) now shows this exact value as chosen, case and spaces aside. */
async function valueShownIs(page: Page, role: string, name: string): Promise<boolean> {
  const want = norm(name);
  if (!want) return false;
  for (const f of [page.mainFrame(), ...(await shownFrames(page))]) {
    const values = await f.getByRole(role as Parameters<Page["getByRole"]>[0]).evaluateAll(withFace(valuesShown), undefined).catch(() => [] as string[]);
    if (values.some((v) => norm(v) === want)) return true;
  }
  return false;
}

/**
 * Runs in the page on elements of a role: which of them a person would call `name` from the words around
 * them, when none has it as its accessible name. Per element, its own words (its labels, a <label> right
 * beside it not tied to another field, placeholder, title, aria-describedby text, aria-label), else the
 * nearest words before it in the same container (never past another form control, which would own them),
 * else the words of the row or list item it sits in when that row holds no other element of the role.
 * Matching is the whole words, case, spaces and a trailing ":" or "*" aside: "Number" is never "Number of
 * guests". With no element named that way, and exactly one of the role showing with no own words, which the
 * name is written on the page as a caption (an element's whole words, not a control), that one (`only`).
 * Self-contained.
 */
export function namedByContext(els: Element[], name: string): { i: number[]; how: string; only?: boolean } {
  const fold = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim().toLowerCase().replace(/\s*[:*]+$/, "").trim();
  const want = fold(name);
  if (!want) return { i: [], how: "" };
  const words = (e: Element) => fold((e as HTMLElement).innerText ?? e.textContent ?? "");
  const seen = (e: Element) => {
    const st = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return st.visibility !== "hidden" && st.display !== "none" && r.width >= 1 && r.height >= 1;
  };
  const CONTROL = "input:not([type=hidden]),select,textarea,button,[role=checkbox],[role=radio],[role=switch],[role=textbox],[role=spinbutton],[role=combobox],[role=slider],[contenteditable=true]";
  const isBox = (e: Element | null | undefined) => Boolean(e && (e.matches("input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]")));
  const isCtl = (e: Element | null | undefined): e is Element => Boolean(e && e.matches(CONTROL));
  /**
   * The one control a flat <label> (no for=, no control inside) beside controls names: a checkbox or
   * radio right before it (a label after a box), else the control right after it, unless a text field
   * before it makes that next one a box (ambiguous). A text field BEFORE a flat label never owns it: the
   * label is the next field's, even when that field sits wrapped or elsewhere. Never both sides.
   */
  const labelOwner = (l: Element): Element | null => {
    if (l instanceof HTMLLabelElement && l.htmlFor) return document.getElementById(l.htmlFor);
    const prev = isCtl(l.previousElementSibling) ? l.previousElementSibling : null;
    const next = isCtl(l.nextElementSibling) ? l.nextElementSibling : null;
    if (prev && isBox(prev)) return prev;
    if (!next || (prev && isBox(next))) return null;
    return next;
  };
  /** Whether an element is, or sits inside, a flat <label> (no for=, no control inside) that `ctl` doesn't own by labelOwner. */
  const unownedFlatLabel = (e: Element, ctl: Element): boolean => {
    const l = e.closest("label");
    if (!l) return false;
    // A label tied (for=) to another element, or wrapping another control, is that one's.
    const tied = (l as HTMLLabelElement).htmlFor ? (l as HTMLLabelElement).control : l.querySelector(CONTROL);
    if ((l as HTMLLabelElement).htmlFor || l.querySelector(CONTROL)) return tied !== ctl;
    return labelOwner(l) !== ctl;
  };
  /** Whether a node's nearest element before it (blank text aside) is a checkbox or radio: words right after a box are that box's. */
  const afterBox = (n: Node): boolean => {
    let p = n.previousSibling;
    while (p && ((p.nodeType === Node.TEXT_NODE && !fold(p.textContent)) || p.nodeType === Node.COMMENT_NODE)) p = p.previousSibling;
    return p?.nodeType === Node.ELEMENT_NODE && isBox(p as Element);
  };
  const own = (el: Element): string[] => {
    const out: string[] = [];
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) for (const l of Array.from(el.labels ?? [])) out.push(words(l));
    for (const sib of [el.nextElementSibling, el.previousElementSibling]) {
      if (sib instanceof HTMLLabelElement && !sib.htmlFor && !sib.querySelector(CONTROL) && labelOwner(sib) === el) out.push(words(sib));
    }
    for (const at of ["placeholder", "title", "aria-label"]) out.push(fold(el.getAttribute(at)));
    for (const id of (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)) {
      const d = document.getElementById(id);
      if (d) out.push(words(d));
    }
    return out.filter(Boolean);
  };
  const before = (el: Element): string => {
    // A selection control's own box (its placeholder, its chosen value) is never its name: read before the box.
    let cur: Element | null = el.matches("select,[role=combobox],[role=listbox]") ? faceOf(el) : el;
    for (let depth = 0; cur && depth < 5 && cur !== document.body; depth++, cur = cur.parentElement) {
      for (let n = cur.previousSibling; n; n = n.previousSibling) {
        if (n.nodeType === Node.TEXT_NODE) {
          const t = fold(n.textContent);
          if (t) return afterBox(n) ? "" : t;
          continue;
        }
        if (n.nodeType !== Node.ELEMENT_NODE) continue;
        const e = n as Element;
        if (e.matches(CONTROL) || e.querySelector(CONTROL)) return "";
        if (e.matches("script,style,template,noscript,[aria-live],[role=log],[role=status]") || !seen(e)) continue;
        const t = words(e);
        // Words that belong to another control (its label, or the words right after a box) are that one's.
        if (t) return afterBox(e) || (e instanceof HTMLLabelElement && (e.htmlFor ? e.htmlFor !== el.id : labelOwner(e) !== null && labelOwner(e) !== el)) ? "" : t;
      }
    }
    return "";
  };
  const row = (el: Element): string => {
    const r = el.closest("li,tr,[role=row],[role=listitem],[role=option],[role=treeitem]");
    if (!r || els.filter((o) => r.contains(o)).length !== 1) return "";
    return words(r);
  };
  const hit: number[] = [];
  let how = "";
  els.forEach((el, i) => {
    if (own(el).includes(want)) {
      hit.push(i);
      how ||= "the words labelling it";
    } else if (before(el) === want) {
      hit.push(i);
      how ||= "the words written just before it";
    } else if (row(el) === want) {
      hit.push(i);
      how ||= "the row it sits in";
    }
  });
  if (hit.length) return { i: hit, how };
  const shown = els.map((el, i) => [el, i] as const).filter(([el]) => seen(el));
  if (shown.length !== 1 || own(shown[0]![0]).length) return { i: [], how: "" };
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (el.closest("script,style,template,noscript,[aria-hidden=true],[hidden]") || el.closest(`a,button,${CONTROL},[role=button],[role=link],[role=tab],[role=menuitem]`)) continue;
    if (words(el) !== want || Array.from(el.children).some((c) => words(c) === want) || !seen(el)) continue;
    // The caption comes before the control, with no other form control between them (it would be that one's).
    const ctl = shown[0]![0];
    if (!(el.compareDocumentPosition(ctl) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    // A flat label belongs to the control its siblings give it (labelOwner); one with no owner names nothing here.
    if (unownedFlatLabel(el, ctl)) continue;
    const between = Array.from(document.querySelectorAll(CONTROL)).some((c) => c !== ctl && !c.contains(ctl) && !ctl.contains(c) && el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING && c.compareDocumentPosition(ctl) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (between) continue;
    return { i: [shown[0]![1]], how: `the only one showing, with "${name.trim()}" written before it on the page`, only: true };
  }
  return { i: [], how: "" };
}

/** The elements of `loc` a person would call `name` (namedByContext), each read by `read` in the page, and how they were found. */
async function byContext<T, A>(loc: ReturnType<Page["getByRole"]>, name: string, read: (els: Element[], arg: A) => T[], arg: A): Promise<{ got: T[]; how: string }> {
  const n = await loc.count().catch(() => 0);
  if (!n || n > MAX_READ) return { got: [], how: "" };
  // One read in the page: the naming and the reading see the same elements, so a list re-drawn between
  // two reads can never pair one control's name with another's state or value.
  const both = new Function("els", "arg", `${FACE_KIT} const named = (${namedByContext.toString()})(els, arg.name); if (!named.i.length) return { got: [], how: "" }; const all = (${read.toString()})(els, arg.arg); return { got: named.i.map((i) => all[i]).filter((x) => x !== undefined), how: named.how };`) as (els: Element[], arg: { name: string; arg: unknown }) => { got: T[]; how: string };
  return loc.evaluateAll(both, { name, arg: arg as unknown }).catch(() => ({ got: [] as T[], how: "" }));
}

/** A pass found by the words around a control, said so ("resolved by context"). */
const byContextNote = (label: string, how: string) => `resolved by context: the ${label} was found by ${how}`;

/**
 * The roles of the controls that show an option as the chosen one: a tab (aria-selected), a toggle button
 * (aria-pressed), a radio, checkbox or switch (ticked), an option (selected), a menu item of a radio or
 * checkbox menu. A segmented control or billing switch is drawn as any of them.
 */
export const CHOSEN_ROLES = ["tab", "button", "radio", "checkbox", "switch", "option", "menuitemradio", "menuitemcheckbox"] as const;

/**
 * Whether an element_state check is about which option is chosen ("Yearly is selected"), so the role it
 * names is only how the planner guessed the option is drawn: selected, by name, on a role of CHOSEN_ROLES.
 * A dropdown's chosen value (combobox, listbox) keeps its own reading. Pure.
 */
export function chosenAnyRole(check: Extract<Check, { kind: "element_state" }>): boolean {
  return check.state === "selected" && Boolean(check.name) && (CHOSEN_ROLES as readonly string[]).includes(check.role);
}

/** An option's label is a few words: its name and at most these more ("Yearly Save 53%", "Yearly, 2 months free"). A longer run is a sentence, never an option drawn alike. */
export const OPTION_EXTRA_WORDS = 3;

/** How many boxes up from a control its set of options may sit when no group role holds them (a toggle pair's row; a radio's label, then its row). */
export const OPTION_SET_HOPS = 2;

/**
 * Runs in the page on controls named as an option: whether each sits in a set of options to choose between. A
 * radio group, tab list, toolbar, group, menu, list box, fieldset or select around it, else a box at most `hops`
 * up, holds another control a person could choose instead. A lone "Yearly report" toggle or filter tick box is in
 * no set. Self-contained.
 */
export function inOptionSet(els: Element[], a: { hops: number }): boolean[] {
  const CONTROL = "button,input[type=radio],input[type=checkbox],input[type=button],input[type=submit],option,[role=button],[role=tab],[role=radio],[role=checkbox],[role=switch],[role=option],[role=menuitemradio],[role=menuitemcheckbox]";
  const SET = "[role=radiogroup],[role=tablist],[role=toolbar],[role=group],[role=listbox],[role=menu],[role=menubar],fieldset,select,datalist";
  const drawn = (e: Element) => e instanceof HTMLOptionElement || (e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden");
  const another = (box: Element, el: Element) => Array.from(box.querySelectorAll(CONTROL)).some((c) => c !== el && !c.contains(el) && !el.contains(c) && drawn(c));
  return els.map((el) => {
    const set = el.closest(SET);
    if (set && another(set, el)) return true;
    let box = el.parentElement;
    for (let k = 0; box && k < a.hops; k++, box = box.parentElement) if (another(box, el)) return true;
    return false;
  });
}

/**
 * Runs in the page on every control named as an option: the first element drawn whose own words begin with the
 * name as whole words (`source`, fold.ts leadingWordsQuery) in at most `maxWords` words, though it is none of
 * those controls, inside one, around one, nor a label of one: a link, a plain box or a button with no chosen
 * state of its own, drawn as the option ("Yearly" as a link beside a pressed "Yearly" filter). Null when none is.
 * Never a field, a list's options or a script. Self-contained.
 */
export function lookalikeOf(els: Element[], a: { source: string; flags: string; first: string; maxWords: number }): string | null {
  const fold = (t: string) => t.replace(/\s+/g, " ").trim();
  const re = new RegExp(a.source, a.flags);
  // A control's own words: itself, its <label>s, and what its aria-labelledby names.
  const own: Element[] = [...els];
  for (const el of els) {
    if (el instanceof HTMLInputElement && el.labels) own.push(...Array.from(el.labels));
    for (const id of (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean)) {
      const l = document.getElementById(id);
      if (l) own.push(l);
    }
  }
  const ours = (e: Element) => own.some((o) => o === e || o.contains(e) || e.contains(o));
  for (const e of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (e instanceof HTMLInputElement || e.closest("script,style,template,noscript,select,datalist,textarea,[contenteditable]:not([contenteditable=false])")) continue;
    // The name's first word anywhere inside it first (cheap), then its words as drawn.
    if (!fold(e.textContent ?? "").toLowerCase().includes(a.first) || ours(e)) continue;
    if (!e.getClientRects().length || getComputedStyle(e).visibility === "hidden") continue;
    const words = fold((e as HTMLElement).innerText ?? "");
    if (words && words.split(" ").length <= a.maxWords && re.test(words)) return words;
  }
  return null;
}

/**
 * Whether the option `name` is the chosen one ("Yearly is selected"), measured on every role of CHOSEN_ROLES
 * together, whatever role the planner guessed: the controls showing whose names are the name or begin with it
 * as whole words ("Yearly" and "Yearly Save 53%", never "Pay yearly"), each read by its own chosen state
 * (statesOf "selected"). Every one must show it chosen: one not chosen, or only styled as chosen, is a FAIL, so
 * a pressed "Yearly" filter never passes beside the billing switch's unpressed "Yearly Save 53%". A chosen one
 * is still NOT SURE when another control holding the name's words says it isn't chosen ("Billed yearly", not
 * pressed), when an element drawn named alike has no chosen state (lookalikeOf: a link, a plain box), or
 * when a chosen one stands alone, in no set of options (inOptionSet: a "Yearly report" toggle). Undefined when no
 * control of those roles is named that way; NOT SURE past MAX_READ or when the page can't be read.
 */
export async function optionChosen(page: Page, name: string, guessed?: string): Promise<{ ok: boolean; found: string; unsure?: true } | undefined> {
  type Seen = { ok: boolean; now: string; role: string; inSet: boolean };
  const query = leadingWordsQuery(name);
  const unread = { ok: false, unsure: true as const, found: `the controls named "${name}" couldn't be read` };
  const anywhere = wordsSource(fold(name));
  const seen: Seen[] = [];
  let lookalike: string | null = null;
  // A control holding the name's words elsewhere in its name that says it isn't chosen ("Billed yearly", not pressed).
  let offAlike = false;
  const tooMany = (n: number, role: string) => ({ ok: false, unsure: true as const, found: `the page has ${n} elements of the role ${role} named "${name}", too many to read each one (at most ${MAX_READ})` });
  for (const f of [page.mainFrame(), ...(await shownFrames(page))]) {
    const named = CHOSEN_ROLES.map((role) => ({ role, loc: f.getByRole(role, { name: query, includeHidden: true }) }));
    for (const { role, loc } of named) {
      const n = await loc.count().catch(() => -1);
      if (n < 0) return unread;
      if (n > MAX_READ) return tooMany(n, role);
      if (!n) continue;
      const nows = await loc.evaluateAll(statesOf, { state: "selected" }).catch(() => undefined);
      const sets = await loc.evaluateAll(inOptionSet, { hops: OPTION_SET_HOPS }).catch(() => undefined);
      if (!nows || !sets || sets.length !== nows.length) return unread;
      nows.forEach((x, k) => x.shown && seen.push({ ok: x.ok, now: x.now, role, inSet: sets[k]! }));
    }
    for (const role of CHOSEN_ROLES) {
      const loc = f.getByRole(role, { name: new RegExp(anywhere.source, anywhere.flags), includeHidden: true });
      const n = await loc.count().catch(() => -1);
      if (n < 0) return unread;
      if (n > MAX_READ) return tooMany(n, role);
      if (!n) continue;
      const nows = await loc.evaluateAll(statesOf, { state: "selected" }).catch(() => undefined);
      if (!nows) return unread;
      offAlike ||= nows.some((x) => x.shown && (x.now === "not selected" || x.now === "part selected"));
    }
    const all = named.map((x) => x.loc).reduce((a, b) => a.or(b));
    const first = foldLower(name).split(/[^\p{L}\p{N}]+/u).find(Boolean) ?? "";
    const alike = await all.evaluateAll(lookalikeOf, { source: query.source, flags: query.flags, first, maxWords: fold(name).split(" ").length + OPTION_EXTRA_WORDS }).catch(() => undefined);
    if (alike === undefined) return unread;
    lookalike ??= alike;
  }
  if (!seen.length) return undefined;
  const roleNames = [...new Set(seen.map((x) => x.role))].join(" and ");
  // "a button", "an option": the roles as a reader says them.
  const drawn = `${/^[aeiou]/.test(roleNames) ? "an" : "a"} ${roleNames}`;
  const as = guessed && roleNames !== guessed ? `, not ${/^[aeiou]/.test(guessed) ? "an" : "a"} ${guessed},` : "";
  const off = seen.filter((x) => !x.ok);
  if (off.length === 1 && seen.length === 1) return { ok: false, found: `"${name}" is drawn as ${drawn}${as} and it ${off[0]!.now.startsWith("says") ? off[0]!.now : `is ${off[0]!.now}`}` };
  if (off.length) return { ok: false, found: `${off.length} of the ${seen.length} controls named "${name}" (${roleNames}) aren't ${STATE_WORDS.selected} (${[...new Set(off.map((x) => x.now))].join(", ")}), so which one is the option asked about can't be told` };
  if (offAlike) return { ok: false, unsure: true, found: `"${name}" shows ${STATE_WORDS.selected} as ${drawn}, but another control whose name holds "${name}" says it isn't ${STATE_WORDS.selected} (an option named alike), so which one is the option asked about can't be told` };
  if (lookalike) return { ok: false, unsure: true, found: `"${name}" shows ${STATE_WORDS.selected} as ${drawn}, but "${lookalike}" is on the page too with no chosen state of its own (a link or plain text drawn as an option), so which one is the option asked about can't be told` };
  if (seen.some((x) => !x.inSet)) return { ok: false, unsure: true, found: `"${name}" shows ${STATE_WORDS.selected} as ${drawn}, but stands alone, in no set of options to choose between, so it may be another control named alike (a filter, a report)` };
  return { ok: true, found: as ? `resolved by its own state: "${name}" is drawn as ${drawn}${as} and shows it ${STATE_WORDS.selected}` : "" };
}

/**
 * An element_state check, measured: the elements of the role with that name (exact names first), or
 * with none of their own the words written beside them; with no name, every one of the role showing.
 * At least one must show, and every one showing must be in the state. A combobox or listbox "selected"
 * holds when one shows the name as its chosen value. Which option is chosen (chosenAnyRole) is measured by
 * optionChosen alone, never by the role's looser readings ("Pay yearly", the words beside a control). A named
 * checkbox or switch, checked or unchecked, is read on both roles (TICK_TWINS).
 */
async function stateHolds(page: Page, check: Extract<Check, { kind: "element_state" }>): Promise<{ ok: boolean; found: string; unsure?: true }> {
  const label = check.name ? `${check.role} "${check.name}"` : `${check.role}`;
  // Which option is chosen ("Yearly is selected"): on every role together, by leading-words names only (optionChosen).
  if (chosenAnyRole(check)) return (await optionChosen(page, check.name, check.role)) ?? { ok: false, found: `nothing named "${check.name}" shows as a ${CHOSEN_ROLES.join(", ")}` };
  if (check.state === "selected" && (check.role === "combobox" || check.role === "listbox") && check.name) {
    if (await valueShownIs(page, check.role, check.name)) return { ok: true, found: "" };
  }
  const none = { ok: false, found: `there's no ${label} showing on the page` };
  // Ticked or not, a named checkbox and a switch are one kind of control (<input type=checkbox role=switch>): the
  // other role is read too. Named as both, which one is meant can't be told; drawn only as the other, its state decides.
  const twin = check.name && (check.state === "checked" || check.state === "unchecked") ? TICK_TWINS[check.role] : undefined;
  const own = await stateOfRole(page, check, check.role);
  if (!twin) return own ?? none;
  const other = await stateOfRole(page, check, twin);
  if (own && other) return { ok: false, unsure: true, found: `"${check.name}" is drawn as a ${check.role} and as a ${twin} too, so which one is meant can't be told` };
  if (!other) return own ?? none;
  if (!other.ok) return other;
  return { ok: true, found: `resolved by its own state: "${check.name}" is drawn as a ${twin}, not a ${check.role}, and shows it ${STATE_WORDS[check.state] ?? check.state}${other.found ? ` (${other.found})` : ""}` };
}

/** Checked or unchecked, a checkbox and a switch are the same kind of control: a tick that is on or off. */
const TICK_TWINS: Record<string, string> = { checkbox: "switch", switch: "checkbox" };

/**
 * stateHolds on one role: the elements of the role with the check's name (exact names first), or with none of
 * their own the words written beside them; with no name, every one of the role showing. Nothing of the role
 * showing: undefined.
 */
async function stateOfRole(page: Page, check: Extract<Check, { kind: "element_state" }>, roleName: string): Promise<{ ok: boolean; found: string; unsure?: true } | undefined> {
  const role = roleName as Parameters<Page["getByRole"]>[0];
  const label = check.name ? `${roleName} "${check.name}"` : `${roleName}`;
  type Now = { ok: boolean; now: string; shown: boolean };
  // Every element is read, never the first few: past MAX_READ, the check can't be honest (NOT SURE).
  let tooMany = 0;
  const read = async (loc: ReturnType<Page["getByRole"]>, beside?: string): Promise<Now[]> => {
    const n = await loc.count();
    if (n > MAX_READ) {
      tooMany = Math.max(tooMany, n);
      return [];
    }
    return loc.evaluateAll(statesOf, { state: check.state, ...(beside === undefined ? {} : { beside }) });
  };
  for (const f of [page.mainFrame(), ...(await shownFrames(page))]) {
    let nows: Now[] = [];
    let how = "";
    if (check.name) {
      nows = (await read(f.getByRole(role, { name: nameQuery(check.name, true), exact: true, includeHidden: true })).catch(() => [])).filter((n) => n.shown);
      if (!nows.length) nows = (await read(f.getByRole(role, { name: nameQuery(check.name), includeHidden: true })).catch(() => [])).filter((n) => n.shown);
      if (!nows.length) nows = (await read(f.getByRole(role, { includeHidden: true }), norm(check.name)).catch(() => [])).filter((n) => n.shown);
      // No accessible name says it: the words a person reads around the control (namedByContext).
      if (!nows.length && !tooMany) {
        const c = await byContext(f.getByRole(role, { includeHidden: true }), check.name, statesOf, { state: check.state });
        nows = c.got.filter((n) => n.shown);
        how = nows.length ? c.how : "";
      }
    } else nows = (await read(f.getByRole(role, { includeHidden: true })).catch(() => [])).filter((n) => n.shown);
    if (tooMany) return { ok: false, unsure: true, found: `the page has ${tooMany} elements of the role ${roleName}, too many to read each one (at most ${MAX_READ})` };
    if (!nows.length) continue;
    const off = nows.filter((n) => !n.ok);
    // A count asked with no name ("both"): at least that many showing are in the state; fewer is a FAIL.
    if (check.count && !check.name) {
      const on = nows.length - off.length;
      if (on >= check.count) return { ok: true, found: "" };
      return { ok: false, found: `${on} of the ${nows.length} ${roles(roleName)} showing ${on === 1 ? "is" : "are"} ${STATE_WORDS[check.state] ?? check.state}, and ${check.count} must be` };
    }
    if (!off.length) return { ok: true, found: how ? byContextNote(label, how) : "" };
    // More than one control found by the words around it, some in the state and some not: which one the name means can't be told.
    if (how && nows.length > 1 && off.length < nows.length) return { ok: false, unsure: true, found: `${nows.length} ${roles(roleName)} were found by ${how} for "${check.name}", and only some are ${STATE_WORDS[check.state] ?? check.state}: which one is meant can't be told` };
    if (nows.length === 1) return { ok: false, found: `the ${label}${how ? ` (${byContextNote(label, how).replace(/^resolved by context: the .*? was /, "")})` : ""} is ${off[0]!.now}` };
    return { ok: false, found: `${off.length} of the ${nows.length} ${check.name ? `${roles(roleName)} named "${check.name}"` : `${roles(roleName)} showing`} aren't ${STATE_WORDS[check.state] ?? check.state} (${[...new Set(off.map((n) => n.now))].join(", ")})` };
  }
  return undefined;
}

/**
 * Runs in the page on fields of a role: what each one holds now and whether a person can see it. A
 * <select>'s chosen options, an input's or text area's value, a box's own inner input, else the chosen
 * option of the closed list it controls, else its own words when it holds no options. Self-contained.
 */
export function fieldValues(els: Element[]): { value: string; shown: boolean }[] {
  const fold = (t: string) => t.replace(/\s+/g, " ").trim();
  const seen = (e: Element | null | undefined): boolean => {
    if (!e) return false;
    const st = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return st.visibility !== "hidden" && st.display !== "none" && r.width >= 1 && r.height >= 1;
  };
  return els.map((el) => {
    const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? Array.from(el.labels ?? []) : [];
    const shown = seen(el) || labels.some(seen);
    if (el instanceof HTMLSelectElement) return { value: Array.from(el.selectedOptions).map((o) => fold(o.label || o.text)).join(", "), shown };
    // A custom dropdown's input stays empty: its chosen value is drawn in the box beside it (faceOf).
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return { value: fold(el.value) || (el.getAttribute("role") === "combobox" ? faceValue(el, faceOf(el)) : ""), shown };
    const inner = el.querySelector("input,textarea");
    if (inner instanceof HTMLInputElement || inner instanceof HTMLTextAreaElement) return { value: fold(inner.value) || (el.getAttribute("role") === "combobox" ? faceValue(el, faceOf(el)) : ""), shown };
    if (el.getAttribute("aria-expanded") !== "true") {
      for (const id of `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.split(/\s+/).filter(Boolean)) {
        const o = document.getElementById(id)?.querySelector("[role=option][aria-selected=true]");
        if (o) return { value: fold(o.textContent ?? ""), shown };
      }
    }
    // An ARIA listbox (not a <select>): what it holds is its selected options, by aria-selected (or an
    // <option>'s own selected), each by its accessible name. None selected: it holds nothing.
    if (el.getAttribute("role") === "listbox") {
      const own = Array.from(el.querySelectorAll("[role=option],option")).filter((o) => o.closest("[role=listbox]") === el);
      const picked = own.filter((o) => o.getAttribute("aria-selected") === "true" || (o instanceof HTMLOptionElement && o.selected && o.getAttribute("aria-selected") !== "false"));
      return { value: picked.map((o) => fold(o.getAttribute("aria-label") || (o as HTMLElement).innerText || o.textContent || "")).join(", "), shown };
    }
    if (el.querySelector("[role=option],[role=listbox],option,li")) return { value: "", shown };
    return { value: fold((el as HTMLElement).innerText ?? el.textContent ?? ""), shown };
  });
}

/** A date written y-m-d or a/b/y, as its numbers: [year, a, b], or nothing. */
function dateParts(t: string): [number, number, number] | undefined {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (iso) return [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  const slash = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  return slash ? [Number(slash[3]), Number(slash[1]), Number(slash[2])] : undefined;
}

/**
 * Whether a field's value is the one wanted: the same words, case and spaces aside, or the same date
 * written two ways. A date box holds "2025-03-15" for "03/15/2025"; a day and month that could be read
 * either way round ("03/04/2025" against "2025-04-03") never match across the two forms. Pure.
 */
export function sameFieldValue(have: string, want: string): boolean {
  const h = norm(have);
  const w = norm(want);
  if (!w) return false;
  if (h === w) return true;
  const a = dateParts(h);
  const b = dateParts(w);
  if (!a || !b || a[0] !== b[0]) return false;
  const isoH = /^\d{4}-/.test(h);
  const isoW = /^\d{4}-/.test(w);
  // Both written the same way: the same numbers in the same order ("3/5/2025" is "03/05/2025").
  if (isoH === isoW) return a[1] === b[1] && a[2] === b[2];
  // One y-m-d, one a/b/y: month/day ("03/15/2025") or day/month ("15/03/2025"), only when it can't be both.
  const [iso, other] = isoH ? [a, b] : [b, a];
  const md = other[1] === iso[1] && other[2] === iso[2];
  const dm = other[2] === iso[1] && other[1] === iso[2];
  const either = other[1] <= 12 && other[2] <= 12 && other[1] !== other[2];
  return (md || dm) && !either;
}

/** A field_value check, measured: the field by role and name (exact names first; with none, any of the role) holds the value now. */
async function fieldHolds(page: Page, check: Extract<Check, { kind: "field_value" }>, twin = false): Promise<{ ok: boolean; found: string; unsure?: true }> {
  const r = await fieldHoldsAs(page, check);
  // A list of options named so, drawn as the other of the two list roles (an ARIA listbox the plan called a
  // combobox, or a combobox it called a listbox), when the role asked for shows no such field at all: that list
  // is the field, read by what it shows as chosen (a listbox's aria-selected options). Never both lists mixed.
  const other = check.role === "combobox" ? "listbox" : check.role === "listbox" ? "combobox" : "";
  if (twin || r.ok || r.unsure || !other || !check.name || !r.found.startsWith("there's no ")) return r;
  const t = await fieldHolds(page, { ...check, role: other }, true);
  return t.found.startsWith("there's no ") ? r : t;
}
async function fieldHoldsAs(page: Page, check: Extract<Check, { kind: "field_value" }>): Promise<{ ok: boolean; found: string; unsure?: true }> {
  const role = check.role as Parameters<Page["getByRole"]>[0];
  const label = `${check.role}${check.name ? ` "${check.name}"` : ""}`;
  const held: string[] = [];
  let how = "";
  for (const f of [page.mainFrame(), ...(await shownFrames(page))]) {
    const locs = check.name ? [f.getByRole(role, { name: nameQuery(check.name, true), exact: true, includeHidden: true }), f.getByRole(role, { name: nameQuery(check.name), includeHidden: true })] : [f.getByRole(role, { includeHidden: true })];
    for (const loc of locs) {
      const n = await loc.count().catch(() => 0);
      if (n > MAX_READ) return { ok: false, unsure: true, found: `the page has ${n} elements of the role ${check.role}, too many to read each one (at most ${MAX_READ})` };
      const vals = (await loc.evaluateAll(withFace(fieldValues), undefined).catch(() => [] as { value: string; shown: boolean }[])).filter((v) => v.shown);
      if (!vals.length) continue;
      if (vals.some((v) => sameFieldValue(v.value, check.value))) return { ok: true, found: "" };
      held.push(...vals.map((v) => v.value));
      break;
    }
    // No accessible name says it: the words a person reads around the field (namedByContext).
    if (check.name && !held.length) {
      const c = await byContext(f.getByRole(role, { includeHidden: true }), check.name, fieldValues, undefined);
      const vals = c.got.filter((v) => v.shown);
      // Every field found by the words around it must hold the value; only some holding it can't tell which one is meant (NOT SURE).
      if (vals.length && vals.every((v) => sameFieldValue(v.value, check.value))) return { ok: true, found: byContextNote(label, c.how) };
      if (vals.some((v) => sameFieldValue(v.value, check.value))) return { ok: false, unsure: true, found: `${vals.length} fields were found by ${c.how} for "${check.name}", and only some hold "${check.value}": which one is meant can't be told` };
      if (vals.length) {
        held.push(...vals.map((v) => v.value));
        how = c.how;
      }
    }
  }
  if (!held.length) return { ok: false, found: `there's no ${label} showing on the page` };
  const said = [...new Set(held)].slice(0, 3).map((v) => (v ? `"${v.length > 60 ? `${v.slice(0, 59)}…` : v}"` : "nothing"));
  return { ok: false, found: `the ${label}${how ? ` (found by ${how})` : ""} holds ${said.join(", ")}` };
}

/**
 * Runs in the page: the innermost shown element holding these words, light DOM and open shadow roots
 * alike (a web component's code block), as `textInView` reads them. With `scroll`, it is first scrolled to
 * the middle of the window, as a person would scroll to it. In the window now and not covered (what is
 * drawn at its middle is it or inside it): "in". On the page but not so: "page". Else "". Self-contained.
 */
export function textInViewDeep(a: { text: string; scroll?: boolean; source?: string; flags?: string }): "in" | "page" | "" {
  const want = a.text.replace(/\s+/g, " ").trim().toLowerCase();
  if (!want) return "";
  // With a pattern (fold.ts wordsSource, made outside), the words must stand whole: "MIT" is never in "Submit".
  const re = a.source ? new RegExp(a.source, a.flags ?? "iu") : undefined;
  const holds = (t: string) => (re ? re.test(t) : t.includes(want));
  const said = (el: Element) => ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const found: Element[] = [];
  let roots = 0;
  const visit = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (el.shadowRoot && roots++ < 300) visit(el.shadowRoot);
      if (el.closest("script,style,template,noscript,textarea,select,[aria-hidden=true],[hidden],[inert]")) continue;
      if (!holds(said(el)) || Array.from(el.children).some((c) => holds(said(c)))) continue;
      const st = getComputedStyle(el);
      if (st.visibility !== "visible" || st.display === "none" || Number(st.opacity) === 0) continue;
      if (Array.from(el.getClientRects()).some((r) => r.width >= 1 && r.height >= 1)) found.push(el);
    }
  };
  visit(document);
  if (!found.length) return "";
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const inView = (el: Element) => Array.from(el.getClientRects()).some((r) => r.width >= 1 && r.height >= 1 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw);
  if (!a.scroll) return found.some(inView) ? "in" : "page";
  const el = found.find(inView) ?? found[0]!;
  if (!inView(el)) el.scrollIntoView({ block: "center", inline: "nearest" });
  const r = el.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
  const y = Math.min(Math.max(r.top + Math.min(r.height, 40) / 2, 0), vh - 1);
  let hit: Element | null = document.elementFromPoint(x, y);
  for (let i = 0; hit?.shadowRoot && i < 20; i++) {
    const inner: Element | null = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return inView(el) && hit && (hit === el || el.contains(hit)) ? "in" : "page";
}

/** Words saying a check is about the first screen as it loads: never scrolled to by the check. */
const NO_SCROLL = /\b(?:without (?:any )?scroll(?:ing)?|before (?:any )?scroll(?:ing)?|above the fold|no scroll(?:ing)?|on (?:page )?load)\b/i;

/**
 * Whether a step's in-view check may scroll its words into view first, as a person reading would: only a
 * step whose own action is scrolling (never one that clicks, follows or presses something meant
 * to bring them into view: the page must do that itself), and never one about the first screen ("without
 * scrolling", "above the fold"). Pure.
 */
export function checkMayScroll(stepWords: string): boolean {
  if (NO_SCROLL.test(stepWords)) return false;
  if (/\b(?:click|press|tap|follow|select|choose|open|jump|anchor|link|button|back to top)\b/i.test(stepWords)) return false;
  return /\bscroll(?:s|ed|ing)?\b/i.test(stepWords);
}

/**
 * The alerts this step's own action raised that may count as the site's words: never a confirm or a
 * prompt, and never one whose message holds something the step typed ("You entered: <typed>"), the same
 * own-words rule as the page's text: a test could make its check hold by typing the words itself.
 */
export function ownAlerts<B extends { type: string; message: string }>(boxes: readonly B[] | undefined, typed: readonly string[] = []): B[] {
  const mine = typed.map((t) => norm(t)).filter((t) => t.length >= 2);
  return (boxes ?? []).filter((x) => x.type === "alert" && !mine.some((t) => norm(x.message).includes(t)));
}

/** What a browser box (alert) this step's own action raised said, when it holds the words and none of the step's typing: "" when none does. */
export function boxSaid(boxes: readonly { type: string; message: string }[] | undefined, text: string, typed: readonly string[] = []): string {
  const want = norm(text);
  if (!want) return "";
  if (typed.some((t) => norm(t).length >= 2 && norm(t).includes(want))) return "";
  const b = ownAlerts(boxes, typed).find((x) => textHas(x.message, text));
  return b ? alertLine(b.message) : "";
}

/** How an alert's words are said, to a person and to the AI judge. */
export const alertLine = (message: string) => `a browser alert said "${message.replace(/\s+/g, " ").trim().slice(0, 120)}"`;

/** What a check may use beyond the page now: browser boxes this step's action raised (and what it typed, which never counts), and whether it may scroll its words into view. */
export type VerifyOpts = {
  boxes?: readonly { type: string; message: string }[];
  typed?: readonly string[];
  scroll?: boolean;
  /**
   * The step's words ask what a dropdown offers (run.ts offersAsked): only then does an option a closed native
   * select lists count as shown, since it is listed whether or not it is chosen. `named`: whether a dropdown
   * those words name was read alone and offers the value; on a page with several dropdowns, only that makes an
   * option offered there one dropdown's (else NOT SURE).
   */
  offers?: { named?: (value: string) => Promise<boolean> };
  /** The page's language and address when the run's steps began: a field named before a language switch may be named otherwise after it. */
  since?: { lang: string; url: string };
  /** The test's goal: a text check of its own words that the page writes a letter off is NOT SURE, never FAIL (nearMissed). */
  goal?: string;
};

/** A language tag ("en", "pt-BR", "zh_hans"). */
const LOCALE = /^[a-z]{2,3}(?:[-_][a-z]{2,4})?$/i;
const primary = (tag: string) => tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";
/**
 * The two-letter language codes (ISO 639-1). An address part counts as a locale only when it is one of
 * these, alone or with a region ("pt-br", "en_GB"): never any short word ("faq", "app", "new", "go").
 */
const LANGUAGE_CODES = new Set(
  "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(" "),
);
/** An address part that names a language: a two-letter code, alone or with a region. Its code, or "". */
const localePart = (part: string): string => {
  const m = /^([a-z]{2})(?:[-_]([a-z]{2}|[a-z]{4}))?$/i.exec(part);
  return m && LANGUAGE_CODES.has(m[1]!.toLowerCase()) ? part.toLowerCase().replace(/_/g, "-") : "";
};

/**
 * Whether the page switched language between two readings. When both pages say their language (<html
 * lang>), that alone decides: the same primary tag is no switch, whatever the address did. Only when one
 * doesn't say is the address read: its first path part or its first name part, each a language code on
 * both sides ("/en/…" to "/pl/…", "en.site" to "pl.site" under the same name), or a lang, hl, locale or
 * language parameter going from one language to another. How, in words ("en → pl"), or nothing. Pure.
 */
export function languageSwitched(a: { lang: string; url: string }, b: { lang: string; url: string }): string | undefined {
  const la = primary(a.lang);
  const lb = primary(b.lang);
  if (la && lb && LOCALE.test(a.lang.trim()) && LOCALE.test(b.lang.trim())) return la !== lb ? `${la} → ${lb}` : undefined;
  try {
    const ua = new URL(a.url);
    const ub = new URL(b.url);
    const seg = (u: URL) => localePart(u.pathname.split("/").filter(Boolean)[0] ?? "");
    const sa = seg(ua);
    const sb = seg(ub);
    if (sa && sb && sa !== sb) return `${sa} → ${sb}`;
    const sub = (u: URL) => (u.hostname.split(".").length > 2 ? localePart(u.hostname.split(".")[0] ?? "") : "");
    const ha = sub(ua);
    const hb = sub(ub);
    if (ha && hb && ha !== hb && ua.hostname.split(".").slice(1).join(".") === ub.hostname.split(".").slice(1).join(".")) return `${ha} → ${hb}`;
    for (const k of ["lang", "hl", "locale", "language"]) {
      const qa = localePart(ua.searchParams.get(k) ?? "");
      const qb = localePart(ub.searchParams.get(k) ?? "");
      if (qa && qb && qa !== qb) return `${qa} → ${qb}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * A field_value check whose named field is missing entirely, on a page that switched language since the
 * steps began, while another field of the same role shows: its label may only be translated ("Select
 * language" became "Wybierz język"). Unsure (vanished), never a FAIL or a PASS: what that other field holds
 * is never read as the named one's. Missing with no switch, or with no other field of its role: as measured.
 */
async function fieldVanished(page: Page, check: Extract<Check, { kind: "field_value" }>, since: { lang: string; url: string }, r: { ok: boolean; found: string }): Promise<{ ok: boolean; found: string; unsure?: true; vanished?: true }> {
  const now = await page.evaluate(() => ({ lang: document.documentElement.lang || "", url: location.href })).catch(() => undefined);
  const switched = now ? languageSwitched(since, now) : undefined;
  if (!switched) return r;
  const others = await page
    .getByRole(check.role as Parameters<Page["getByRole"]>[0])
    .evaluateAll((els) =>
      els
        .filter((e) => {
          const b = e.getBoundingClientRect();
          const st = getComputedStyle(e);
          return b.width > 0 && b.height > 0 && st.visibility !== "hidden" && st.display !== "none";
        })
        .map((e) => (e.getAttribute("aria-label") || [...((e as HTMLInputElement).labels ?? [])].map((l) => l.textContent ?? "").join(" ") || e.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 40)),
    )
    .catch(() => [] as string[]);
  if (!others.length) return r;
  const named = others.filter(Boolean).slice(0, 2).map((n) => `"${n}"`).join(", ");
  return { ok: false, unsure: true, vanished: true, found: `${r.found}; the page switched language since the steps began (${switched}), and it shows another ${check.role}${named ? ` (${named})` : ""}, so the label may only be translated` };
}

async function once(page: Page, check: Check, opts: VerifyOpts = {}): Promise<{ ok: boolean; found: string; unsure?: true; vanished?: true; near?: true }> {
  switch (check.kind) {
    case "video_playing":
    case "video_paused": {
      const a = await page.evaluate(mainVideo);
      await page.waitForTimeout(VIDEO_WATCH_MS);
      const b = await page.evaluate(mainVideo);
      return videoVerdict(check.kind, a, b);
    }
    case "none":
      return { ok: true, found: "" };
    // Never measured: the run asks the AI judge (run.ts), and nothing here may pass it.
    case "judged":
      return { ok: false, found: "this check is judged by an AI, not measured by the browser" };
    case "signed_in":
      return signedIn(page, check);
    // Read from the file the site gave, never from the page: a download still arriving is waited for.
    case "download_contains": {
      const d = downloadsOf(page);
      if (!d) return { ok: false, found: "this run doesn't watch downloads" };
      await d.settled();
      return downloadHolds(d.list, check.text);
    }
    case "password_gone": {
      const shown = await page.locator("input[type=password]").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null || (e as HTMLElement).getClientRects().length > 0).length).catch(() => 0);
      return { ok: shown === 0, found: `a password field still shows, at ${withoutSecrets(page.url())}` };
    }
    case "url_contains": {
      const url = page.url();
      let decoded = url;
      try {
        decoded = decodeURIComponent(url);
      } catch {
        // an address that isn't encoded as it says: read as it is
      }
      return { ok: norm(decoded).includes(norm(check.text)) || norm(url).includes(norm(check.text)), found: `the address is ${withoutSecrets(url)}` };
    }
    case "title_contains": {
      const title = await page.title();
      return { ok: norm(title).includes(norm(check.text)), found: `the title is "${title}"` };
    }
    case "text_formatted": {
      const found = await page.evaluate(formattedWords, { text: check.text, format: check.format }).catch((e: unknown) => `it couldn't be measured: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      return { ok: found === "", found };
    }
    case "text_visible": {
      // A goal that brings the words into view: they must show inside the window now (measured.ts).
      // Only as whole words, case aside (fold.ts textHas): "MIT" never in "Submit", "Theo River" never in "Theo Rivers".
      const whole = wordsSource(fold(check.text));
      if (check.inView) {
        if (await page.evaluate(textInView, { text: check.text, ...whole }).catch(() => false)) return { ok: true, found: "" };
        // Words inside a web component (an open shadow root) show in the window too; a step that scrolls
        // or reads (checkMayScroll) brings its best match into view first, as a person would.
        const deep = await page.evaluate(textInViewDeep, { text: check.text, ...whole, ...(opts.scroll ? { scroll: true } : {}) }).catch(() => "" as const);
        if (deep === "in") return { ok: true, found: opts.scroll ? `"${check.text}" was scrolled into view and shows inside the window` : "" };
        const box = boxSaid(opts.boxes, check.text, opts.typed);
        if (box) return { ok: true, found: box };
        return { ok: false, found: `"${check.text}" isn't inside the window (it may be on the page, out of view)` };
      }
      // The page's own words: what anyone typed into it (a comment box, an editor) doesn't count, or
      // a test could make its check hold by typing the words itself.
      // Shadow roots' words count too (a web component's list, a design system's toast).
      const text = await page.evaluate(deepText).catch(() => "");
      if (textHas(text, check.text)) return { ok: true, found: "" };
      // What a person sees includes an embedded frame on screen (a provider's checkout or 3-D Secure challenge).
      for (const f of await shownFrames(page)) {
        const inner = await f.evaluate(deepText).catch(() => "");
        if (textHas(inner, check.text)) return { ok: true, found: "" };
      }
      // Side-by-side controls run together in the page's text: an element read alone (wordsInOne).
      for (const f of [page.mainFrame(), ...(await shownFrames(page))]) if (await f.evaluate(wordsInOne, whole).catch(() => false)) return { ok: true, found: "" };
      // Words a page draws with CSS content (::before/::after on an empty div) are on screen though no DOM text holds them.
      if (await page.evaluate(cssWordsShown, whole).catch(() => false)) return { ok: true, found: "" };
      // A browser alert this step's own action raised said them: shown, though never page text.
      const box = boxSaid(opts.boxes, check.text, opts.typed);
      if (box) return { ok: true, found: box };
      const all = text.replace(/\s+/g, " ").trim();
      if (!all) return { ok: false, found: "the page shows no text" };
      // Words a letter off the page's (a typo): said, and never a pass.
      const off = nearMiss(text, check.text);
      if (off) return nearMissed(check.text, off, opts.goal);
      // A short page is said whole; a long one not by its opening words (menus, boilerplate): that the words aren't there, and its nearest line, if any.
      if (all.length <= 160) return { ok: false, found: `"${check.text}" isn't on the page, which shows only "${all}"` };
      const near = nearestLine(text, check.text);
      return { ok: false, found: `"${check.text}" isn't anywhere on the page${near ? `; the nearest words on it: "${near}"` : ""}` };
    }
    case "element_state":
      return stateHolds(page, check);
    case "field_value": {
      const r = await fieldHolds(page, check);
      if (r.ok || r.unsure || !opts.since || !check.name || !r.found.startsWith("there's no ")) return r;
      return fieldVanished(page, check, opts.since, r);
    }
    // Every item of the list or table the claim is about, read in the page (items.ts): a scope it can't tell is NOT SURE.
    case "every_item": {
      const r = await page.evaluate(itemsHold, itemsArgOf(check));
      return r.ok ? { ok: true, found: r.found } : { ok: false, found: r.found, ...(r.unsure ? { unsure: true as const } : {}) };
    }
    case "element_visible": {
      const role = check.role as Parameters<Page["getByRole"]>[0];
      // Quote and dash shapes alike in the name (fold.ts): a heading written with ’ is the one asked for with '.
      const want = check.name ? page.getByRole(role, { name: nameQuery(check.name) }) : page.getByRole(role);
      if (check.count && check.name) return countShown(page, { role: check.role, name: check.name, count: check.count, ...(check.only ? { only: true } : {}) });
      const count = await want.count().catch(() => 0);
      if (check.inView) {
        // Inside the window now (measured.ts): some part of a shown one within it, frames aside.
        const [vw, vh] = await page.evaluate(() => [window.innerWidth, window.innerHeight] as const).catch(() => [0, 0] as const);
        for (let i = 0; i < Math.min(count, 10); i++) {
          const b = (await want.nth(i).isVisible().catch(() => false)) ? await want.nth(i).boundingBox().catch(() => null) : null;
          if (b && b.width >= 1 && b.height >= 1 && b.y + b.height > 0 && b.x + b.width > 0 && b.y < vh && b.x < vw) return { ok: true, found: "" };
        }
        if (check.name && !check.ownRole && (await page.evaluate(textInView, check.name).catch(() => false)) && (await page.getByRole(role, { name: nameQuery(check.name), includeHidden: true }).count().catch(() => 1)) === 0) return { ok: true, found: "" };
        return { ok: false, found: `no ${check.role}${check.name ? ` named "${check.name}"` : ""} is inside the window (it may be on the page, out of view)` };
      }
      for (let i = 0; i < Math.min(count, 10); i++) if (await want.nth(i).isVisible().catch(() => false)) return { ok: true, found: "" };
      // An option of a native select that is shown: what it offers, though a closed select paints none (count-items.ts nativeOptionShown).
      // Only for words about what is offered (opts.offers), and only an option of that whole name ("M" is never "Small").
      const nativeOption = check.role === "option" && !!check.name && !!opts.offers;
      if (nativeOption && (await page.getByRole("option", { name: wholeNameQuery(check.name) }).evaluateAll(nativeOptionShown).catch(() => [] as boolean[])).some(Boolean)) return { ok: true, found: "" };
      for (const f of await shownFrames(page)) {
        const inFrame = check.name ? f.getByRole(role, { name: nameQuery(check.name) }) : f.getByRole(role);
        const n = await inFrame.count().catch(() => 0);
        for (let i = 0; i < Math.min(n, 10); i++) if (await inFrame.nth(i).isVisible().catch(() => false)) return { ok: true, found: "" };
        if (nativeOption && (await f.getByRole("option", { name: wholeNameQuery(check.name) }).evaluateAll(nativeOptionShown).catch(() => [] as boolean[])).some(Boolean)) return { ok: true, found: "" };
      }
      // A combobox or listbox named by the value it shows as chosen (a select's chosen option, a box's value): never an option only listed.
      if (check.name && (check.role === "combobox" || check.role === "listbox") && (await valueShownIs(page, check.role, check.name))) return { ok: true, found: "" };
      // A page that gives no element that role with that name at all, even hidden (menus of plain divs,
      // suggestions as bare <li>s, a <p>, which never takes a name from its words): an element on screen
      // whose whole words are the name stands for it (wordsOnScreen). A real one that is hidden stays a FAIL.
      // A list's entries showing (an open dropdown) never stand for a combobox or listbox named by its chosen value.
      const listRole = check.role === "combobox" || check.role === "listbox";
      // With ownRole (a control the goal names by its role, run.ts lookAtNamedDownload), only that role counts.
      if (check.name && !check.ownRole && (await page.getByRole(role, { name: nameQuery(check.name), includeHidden: true }).count().catch(() => 1)) === 0 && !(listRole && (await page.evaluate(openOptionShown).catch(() => true)))) {
        const at = await page.evaluate(wordsOnScreen, check.name).catch(() => "");
        if (at) return { ok: true, found: "" };
        // The name said by a control of another role, or a plain tile ("Confirm ship" for a Confirm button).
        if (CONTROL_ROLES.has(check.role) && (await page.evaluate(nameStartsOnScreen, check.name).catch(() => ""))) return { ok: true, found: "" };
      }
      const names = await page.getByRole(role).evaluateAll((els) => els.slice(0, 200).map((e) => (e.getAttribute("aria-label") || e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200)).filter(Boolean)).catch(() => [] as string[]);
      const others = closestNames(names, check.name ?? "");
      return { ok: false, found: others.length ? `the ${check.role}s visible are ${others.map((o) => `"${o}"`).join(", ")}` : `there's no ${check.role} on the page` };
    }
  }
}

/** The words of a text as a set to compare ("11 results." → "11", "results"): letters and digits, lower case. */
const wordSet = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 2 || /\d/.test(w)));
/** How many of the wanted words a text has. */
const shared = (s: string, want: Set<string>) => [...wordSet(s)].filter((w) => want.has(w)).length;
/** A text cut to at most max characters at a word's end, with "…" when cut. */
export function cutAtWord(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const head = one.slice(0, max);
  const space = head.lastIndexOf(" ");
  return `${(space >= max * 0.5 ? head.slice(0, space) : head).replace(/[\s,;:(]+$/, "")}…`;
}

/**
 * The part of a page's text nearest the words a check wanted, for a FAIL's "found": the line sharing
 * most of their words, with the lines around it up to max characters ("Designed by Guido van Rossum"),
 * not the page's opening menus or cookie banner. The page's start when no line shares a word. Only what
 * is shown changes: the check was measured already. Pure.
 */
export function nearestText(text: string, want: string, max = 160): string {
  const lines = text.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!lines.length) return "";
  const words = wordSet(want);
  let best = -1;
  let score = 0;
  lines.forEach((l, i) => {
    const n = shared(l, words);
    if (n > score) [best, score] = [i, n];
  });
  if (best < 0) return cutAtWord(lines.join(" "), max);
  // The line itself, then its neighbours (the label above a value, the value after a label) while they fit.
  let from = best;
  let to = best;
  let size = lines[best]!.length;
  for (;;) {
    const next = to + 1 < lines.length && size + lines[to + 1]!.length + 1 <= max ? to + 1 : -1;
    const prev = from > 0 && size + lines[from - 1]!.length + 1 <= max ? from - 1 : -1;
    if (next < 0 && prev < 0) break;
    if (prev >= 0 && (next < 0 || to - best > best - from)) {
      from = prev;
      size += lines[prev]!.length + 1;
    } else {
      to = next;
      size += lines[next]!.length + 1;
    }
  }
  const shown = cutAtWord(lines.slice(from, to + 1).join(" "), max);
  return `${from > 0 ? "…" : ""}${shown}${to < lines.length - 1 && !shown.endsWith("…") ? "…" : ""}`;
}

/** The names of a role's elements nearest the name a check wanted (the most shared words first, page order kept for ties), at most k, each cut at a word's end. Pure. */
export function closestNames(names: readonly string[], want: string, k = 5, max = 40): string[] {
  const words = wordSet(want);
  const seen = new Set<string>();
  const ranked = names
    .map((n, i) => ({ n: cutAtWord(n, max), i, score: shared(n, words) }))
    .filter((x) => x.n && !seen.has(x.n) && Boolean(seen.add(x.n)))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, k);
  return ranked.map((x) => x.n);
}

/** A name matched whole, case and spaces aside, quote and dash shapes alike (fold.ts): "Delete" never counts "Delete all". */
export function wholeName(name: string): RegExp {
  return wholeNameQuery(name);
}

/**
 * An exact count, measured: every element of the role whose name is the check's, whole (wholeName), that
 * shows on the page or in a frame on screen. Exactly the count holds; more or fewer is a FAIL that says how many.
 * Items with no name of their own (list items, rows: count-items.ts) found 0 by name are counted again by
 * each item's own visible words; 0 there while the words show elsewhere is NOT SURE, never a PASS. With
 * `only`, the items must be all of their list.
 */
async function countShown(page: Page, check: { role: string; name: string; count: number; only?: boolean }): Promise<{ ok: boolean; found: string; unsure?: true }> {
  const role = check.role as Parameters<Page["getByRole"]>[0];
  const roots: (Page | Frame)[] = [page, ...(await shownFrames(page))];
  const boxed = (k: number) => (f: ItemFact): ItemFact => ({ ...f, box: f.box ? `${k}:${f.box}` : "" });
  let on = 0;
  const named: ItemFact[] = [];
  for (const [k, root] of roots.entries()) {
    const all = root.getByRole(role, { name: wholeName(check.name) });
    const n = Math.min(await all.count().catch(() => 0), 500);
    // A native select's options count as shown while the select is (count-items.ts nativeOptionShown), each once.
    const native = check.role === "option" && n ? await all.evaluateAll(nativeOptionShown).catch(() => [] as boolean[]) : [];
    let here = 0;
    for (let i = 0; i < n; i++) if (native[i] || (await all.nth(i).isVisible().catch(() => false))) here++;
    on += here;
    if (check.only && here) named.push(...(await all.evaluateAll(itemFacts).catch(() => [] as ItemFact[])).filter((f) => f.shown).map(boxed(k)));
  }
  const byItems = ITEM_ROLES.has(check.role) && (on === 0 || check.only);
  const items: ItemFact[] = [];
  if (byItems) for (const [k, root] of roots.entries()) items.push(...(await root.getByRole(role).evaluateAll(itemFacts).catch(() => [] as ItemFact[])).map(boxed(k)));
  if (on === 0 && byItems) {
    let wordsShown = false;
    for (const root of roots) if (!wordsShown) wordsShown = wordsIn(await root.evaluate(deepText).catch(() => ""), check.name);
    const r = countByOwnText(items, { ...check, wordsShown });
    return r.how === "unsure" ? { ok: false, unsure: true, found: r.found } : { ok: r.ok, found: r.ok ? "" : r.found };
  }
  if (on !== check.count) return { ok: false, found: `${on} ${on === 1 ? check.role : roles(check.role)} named "${check.name}" ${on === 1 ? "is" : "are"} visible, and exactly ${check.count} must be` };
  if (check.only && byItems) {
    // Named ones: they must be all of one list, and that list shows nothing else.
    const boxes = new Set(named.map((f) => f.box));
    const box = named[0]?.box ?? "";
    if (named.length !== on || boxes.size !== 1 || !box) return { ok: false, unsure: true, found: `the ${roles(check.role)} named "${check.name}" aren't all in one list, so whether only ${on === 1 ? "it shows" : "they show"} in theirs couldn't be measured` };
    const group = named[0]?.group ?? "";
    const inList = items.filter((f) => f.shown && !f.head && (f.box === box || (group !== "" && f.group === group)));
    if (inList.length !== on) return { ok: false, found: `the list shows ${inList.length} ${roles(check.role)}, not only "${check.name}": ${inList.slice(0, 6).map((f) => `"${f.text.slice(0, 40)}"`).join(", ")}` };
  }
  return { ok: true, found: "" };
}

/** The check, tried until it holds or `waitMs` has gone. */
export async function verify(page: Page, check: Check, waitMs = CHECK_WAIT_MS, opts: VerifyOpts = {}): Promise<Verified> {
  const until = Date.now() + waitMs;
  let last: { ok: boolean; found: string; unsure?: true; vanished?: true; near?: true } = { ok: false, found: "" };
  do {
    last = await once(page, check, opts).catch((error: unknown) => ({ ok: false, found: `it couldn't be measured: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}` }));
    if (last.ok || Date.now() >= until) break;
    await page.waitForTimeout(250);
  } while (Date.now() < until);
  // A pass read from a value, not a control, on a page with several dropdowns: which one holds it can't be told.
  if (last.ok) {
    const several = await valueOnlyOnSeveral(page, check, opts).catch(() => undefined);
    if (several) last = { ok: false, unsure: true, found: several };
  }
  return { ok: last.ok, expected: expected(check), found: last.found, ...(!last.ok && last.unsure ? { unsure: true as const } : {}), ...(!last.ok && last.unsure && last.vanished ? { vanished: true as const } : {}), ...(!last.ok && last.unsure && last.near ? { near: true as const } : {}) };
}
