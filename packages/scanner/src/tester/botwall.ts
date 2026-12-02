/**
 * A bot check in front of a site: Cloudflare's "Just a moment...", a CAPTCHA, DataDome, Akamai,
 * DDoS-Guard, HUMAN's "Press & Hold". Found with no AI, from strong signals only, so a normal page is
 * never taken for one: a page that is mostly the challenge, not one that mentions the word captcha or
 * carries a small reCAPTCHA badge beside its own content.
 *
 * THE RULE (hard, no exceptions): Context Machines never tries to get past a bot check or CAPTCHA.
 * - No solving it, no clicking "I am human", no pressing and holding.
 * - No stealth plugins, no user-agent or fingerprint changes, no turning off navigator.webdriver.
 * - No retry loops meant to wear the check down.
 * It may wait a short time (about 10s in all, BOT_WALL_WAIT_MS) for a check that clears by itself
 * with no input, as some do. If the check is still there, it stops and says so honestly. A guard
 * test (cli/botwall.test.ts) fails if evasion of any kind is added to the tester.
 */
import type { Page } from "playwright";
import { isLocalHost } from "./inbox.ts";
import { CouldNotRun } from "./types.ts";

/** How long, in all, a run waits for a bot check to clear by itself. Never input, only time. */
export const BOT_WALL_WAIT_MS = 10_000;

export const CLOUDFLARE = "Cloudflare's bot check";
export const A_CAPTCHA = "a CAPTCHA";
export const THE_SITES = "the site's bot check";

/** What every place that shows a run stopped by one says: the terminal, report.html, the explore page, the web view. */
export const BLOCKED_BY_WALL = "Blocked by the site's bot check";

/** Why a task wasn't started: an earlier one on the same site met the wall. */
export const WALL_NOT_RUN = "the site's bot check stopped the browser";

/** The step's reason when a check stayed. */
export function wallReason(check: string): string {
  // Named once: "the site's bot check stopped…", or "the site's bot check (Akamai's bot check) stopped…".
  const which = check === THE_SITES ? "" : ` (${check})`;
  return `the site's bot check${which} stopped the browser; Context Machines doesn't get past bot checks`;
}

/** The one message when the look at a site met a wall that stayed. */
export function botWallWords(host: string, check: string): string {
  return `${host} checks for bots (${check}) and didn't let the test browser in. Context Machines doesn't get past bot checks. Try a site you own, its staging address, or ask the owner to let the tester through.`;
}

/** The look met a bot check that stayed: nothing is suggested and nothing runs. Exit 3, "couldn't run". */
export class BotWalled extends CouldNotRun {
  override name = "BotWalled";
  readonly host: string;
  readonly check: string;
  /** A photo of the wall (JPEG), when one could be taken. */
  readonly shot?: Buffer;
  /** The start page was a block page that answered this status (startBlock), not a check: the message says so. */
  readonly blockPage?: number;
  constructor(host: string, check: string, shot?: Buffer, blockPage?: number) {
    super(blockPage ? blockPageWords(host, blockPage) : botWallWords(host, check));
    this.host = host;
    this.check = check;
    if (shot) this.shot = shot;
    if (blockPage) this.blockPage = blockPage;
  }
}

/**
 * A block page at the start: the first page, as opened, answered 403 with a few words and nothing of a site
 * around them (no fields, no menus, hardly a link or a button, nothing drawn in a shadow root or a frame,
 * nothing a script is still drawing), nothing about signing in (in its words or where its links go), and a
 * sign that it blocks bots: its words say so ("blocked", "bot", "detected", a reference to quote) or the
 * answer carries a bot service's own headers. That is the site refusing the test browser, not a login the
 * run could know (access.ts's basic-auth and Vercel cases are read before this) and not a page of the
 * site's own: a bare "403 Forbidden" or "Access denied" (a server's stock page, wrong file permissions) is
 * the site's own error, which the run goes on to test. A 401 is never one (it asks for a sign-in), nor a
 * page on a local or test host (the app's own guard). Never got past: the run ends there.
 */
export interface StartMarks {
  /** The current document's HTTP status. */
  status: number;
  /** Its visible words, squeezed and cut, and how long they were. */
  text: string;
  length: number;
  links: number;
  fields: number;
  /** Buttons a person can see. */
  controls: number;
  /** A site's own frame: a header, menus, a footer. */
  chrome: number;
  /** The first answer asked for a login of its own kind (a WWW-Authenticate header). */
  asksLogin?: boolean;
  /** Where its links and forms go (path and query), for a way in its words don't say. */
  targets?: string[];
  /** Open shadow roots and frames on the page: what they hold isn't read, so the page may be more than it seems. */
  hidden?: number;
  /** The page changed while it was watched: a script is still drawing it. */
  drawing?: boolean;
  /** The answer carries a bot or firewall service's own headers (botServiceAnswered). */
  botService?: boolean;
}

/** At most this many visible characters on a block page. */
export const BLOCK_PAGE_CHARS = 600;
/** How long a page that looks like a block page may take to finish loading before it is read again. */
export const START_SETTLE_MS = 3_000;
/** How long it is then watched for a script still drawing it. */
export const START_WATCH_MS = 1_200;
/** At most this long for one read of the page. */
const READ_MS = 5_000;
/**
 * Words of a page about signing in or an account, in a few languages: a page that says them is the site's
 * own, never a block page. Latin-script words with word edges; the rest (no word edges there) below.
 */
const ACCOUNT_WORDS =
  /\b(sign(ed|ing)?[\s-]?(in|on|up)|log(ged|ging)?[\s-]?(in|on)|login|signin|accounts?|members? only|subscri\w+|password|authenticat\w*|re-?authenticat\w*|sso|single sign[\s-]?on|session (has |is )?(expired|timed out|ended)|anmelden|anmeldung|einloggen|melden sie sich|connexion|connectez[\s-]vous|se connecter|identifiez[\s-]vous|iniciar sesi[oó]n|inicia sesi[oó]n|inicie sesi[oó]n|accedi|iniciar sess[aã]o|fa[cç]a login|inloggen|aanmelden|zaloguj|logowanie|giri[sş] yap)\b/i;
const ACCOUNT_SCRIPT_WORDS = /войти|вход в|ログイン|サインイン|登录|登入|登錄|로그인/i;
/** Where a way to sign in goes: a link or a form whose path or query names it. */
const ACCOUNT_PATH = /(^|[/?#&=._-])(log[-_]?in|log[-_]?on|sign[-_]?in|sign[-_]?on|sign[-_]?up|auth|authn?|authenticate|authorize|sso|saml|oauth2?|oidc|openid|account|accounts|session|sessions|connexion|anmelden)([/?#&=._-]|$)/i;
/**
 * Words a block page uses to say why: it blocks bots, it saw something it didn't like, or it gives a
 * reference to quote. A server's stock "403 Forbidden" and a site's "Only admins can see this" say none.
 */
const BLOCK_SIGN =
  /\b(blocked|blocking|bots?|robots?|automated|automation|suspicious|unusual (traffic|activity|requests?)|detected|firewall|waf|countermeasures?|crawl(er|ers|ing)|scrap(er|ers|ing)|ddos|security (check|service|system|reasons?|polic(y|ies)|rules?)|ray id)\b/i;
const STATUS_NAMES: Record<number, string> = { 401: "Unauthorized", 403: "Forbidden" };

/**
 * Whether an answer's headers are a bot or firewall service's own, set on what it answered itself rather
 * than on every page it passes along (a cf-ray or "server: cloudflare" is on all of a site's pages behind
 * Cloudflare, its own 403s too, so neither counts). Pure.
 */
export function botServiceAnswered(headers: Record<string, string>): boolean {
  const h = (k: string) => headers[k] ?? headers[k.toLowerCase()];
  if (h("cf-mitigated")) return true;
  if (h("x-datadome") || h("x-dd-b") || h("x-datadome-cid")) return true;
  if (h("x-sucuri-block")) return true;
  if (h("x-amzn-waf-action")) return true;
  if (/^akamaighost$/i.test((h("server") ?? "").trim())) return true;
  return false;
}

/** Whether what the start page shows is a block page (see StartMarks). Pure. */
export function isStartBlock(m: StartMarks): boolean {
  if (m.status !== 403) return false;
  if (m.asksLogin || m.drawing || (m.hidden ?? 0) > 0) return false;
  if (m.length > BLOCK_PAGE_CHARS || m.links > 2 || m.fields > 0 || m.controls > 2 || m.chrome > 0) return false;
  if (ACCOUNT_WORDS.test(m.text) || ACCOUNT_SCRIPT_WORDS.test(m.text)) return false;
  if ((m.targets ?? []).some((t) => ACCOUNT_PATH.test(t))) return false;
  return Boolean(m.botService) || BLOCK_SIGN.test(m.text) || BLOCK_REFERENCE.test(m.text);
}

/**
 * A goal about being kept out ("check a viewer can't open the admin page", "make sure guests shouldn't see
 * the billing page", "the report isn't visible to viewers"): a refused start page is what it means to see,
 * never a block page. Pure.
 */
export function goalAboutNoAccess(goal: string): boolean {
  return (
    /\b(can['’]?t|cannot|can not|unable to|shouldn['’]?t|should not|mustn['’]?t|must not|may not|isn['’]?t allowed to|is not allowed to|aren['’]?t allowed to|are not allowed to|not be able to|isn['’]?t able to|no longer able to|has no access|have no access|without access)\b[^.;]{0,40}?\b(open|see|view|access|reach|get (in|to|into)|visit|load|enter|use)\b/i.test(goal) ||
    /\b(isn['’]?t|is not|aren['’]?t|are not|never|not) (visible|shown|available|accessible|reachable)\b/i.test(goal) ||
    /\b(redirect(s|ed)?|sent|kept|bounced) (away|out|elsewhere|back)\b|\bredirect(s|ed)? to (the )?(log|sign)[\s-]?in\b/i.test(goal)
  );
}

/** The name a block page goes by where a wall's name is said ("Blocked by the site's bot check (a 403 block page)"). */
export function blockPageName(status: number): string {
  return `a ${status} block page`;
}

/** Whether a wall's name is a block page's (blockPageName). */
export function isBlockPageName(name: string | undefined): boolean {
  return /^a \d{3} block page$/.test(name ?? "");
}

/** What to do about a block page at the start: the last sentence of blockPageWords. Names no host. */
export function blockPageNext(owned = false): string {
  return owned
    ? "This site is yours: set a bypass token for it (a Vercel bypass secret, a Cloudflare Access service token, or a header your firewall lets through) with npx contextmachines accounts site."
    : "Try a site you own, its staging address, or ask the owner to let the tester through.";
}

/** The one message for a block page at the start: what the site did, that it isn't got past, and what to do. */
export function blockPageWords(host: string, status: number, owned = false): string {
  const said = `${status}${STATUS_NAMES[status] ? ` ${STATUS_NAMES[status]}` : ""}`;
  return `${host} refused the test browser at its first page (it answered ${said}) and showed only a block page; Context Machines doesn't get past that. ${blockPageNext(owned)}`;
}

/** Runs in the page: starts watching it for a script still drawing (readStartMarks reads and stops the watch). Self-contained. */
function watchStart(): void {
  const w = window as unknown as { __cmStartWatch?: { n: number; o: MutationObserver } };
  w.__cmStartWatch?.o.disconnect();
  const watch = { n: 0, o: new MutationObserver((records) => (watch.n += records.length)) };
  watch.o.observe(document, { childList: true, subtree: true, characterData: true });
  w.__cmStartWatch = watch;
}

/**
 * Runs in the page: what the start page shows, for isStartBlock. When watchStart ran first (`watched`), any
 * node added, removed or changed since (or another document loaded) says a script is still drawing, and the
 * watch stops. Self-contained.
 */
function readStartMarks(watched = false): Omit<StartMarks, "asksLogin" | "botService"> {
  const w = window as unknown as { __cmStartWatch?: { n: number; o: MutationObserver } };
  const watch = w.__cmStartWatch;
  if (watch) {
    watch.o.disconnect();
    delete w.__cmStartWatch;
  }
  // Watched, and the watch is gone: another document has loaded since, which is a page still changing too.
  const changes = watch ? watch.n + watch.o.takeRecords().length : watched ? 1 : 0;
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const nav = performance.getEntriesByType("navigation")[0] as (PerformanceEntry & { responseStatus?: number }) | undefined;
  const text = ((document.body as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ").trim();
  const count = (sel: string) => [...document.querySelectorAll(sel)].filter(shown).length;
  const where = (u: string) => {
    try {
      const x = new URL(u, location.href);
      return `${x.pathname}${x.search}${x.hash}`;
    } catch {
      return u;
    }
  };
  const targets = [
    ...[...document.querySelectorAll("a[href], area[href]")].map((a) => a.getAttribute("href") ?? ""),
    ...[...document.querySelectorAll("form")].map((f) => f.getAttribute("action") ?? ""),
    ...[...document.querySelectorAll("[formaction]")].map((b) => b.getAttribute("formaction") ?? ""),
    ...[...document.querySelectorAll("meta[http-equiv=refresh i]")].map((m) => (m.getAttribute("content") ?? "").replace(/^[^;]*;\s*url\s*=\s*/i, "")),
  ]
    .filter(Boolean)
    .slice(0, 50)
    .map(where);
  const hidden = [...document.querySelectorAll("*")].filter((e) => e.shadowRoot).length + [...document.querySelectorAll("iframe, frame, object, embed")].filter(shown).length;
  return {
    status: nav?.responseStatus ?? 0,
    text: text.slice(0, 1000),
    length: text.length,
    links: count("a[href]"),
    fields: count("input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select, [contenteditable=true]"),
    controls: count("button, [role=button], input[type=submit], input[type=button]"),
    chrome: count("header, nav, footer, [role=banner], [role=navigation], [role=contentinfo], [role=menubar]"),
    targets,
    hidden,
    drawing: changes > 0,
  };
}

/** Whether two addresses are the same document (the hash aside). */
const sameDocument = (a: string, b: string) => a.split("#")[0] === b.split("#")[0];

/**
 * The status a block page at the start answered (403), or nothing when the page isn't one. Read from the
 * page as it is now (a check that cleared has loaded the site since), and, when it looks like one, read
 * again once it has loaded (at most START_SETTLE_MS) and been watched a moment (START_WATCH_MS), so an app
 * still drawing itself over a 403 shell is never one. `answer` is the first document's answer, when the
 * opener kept it, for its status and headers, used only while the page still shows that address. Never on
 * a local or test host: a 403 there is the app's own. Never touches the page: it only reads it and waits.
 */
export async function startBlock(
  page: Page,
  answer?: { status(): number; headers(): Record<string, string>; url(): string } | null,
  o: { settleMs?: number; watchMs?: number } = {},
): Promise<number | undefined> {
  let hostname = "";
  try {
    hostname = new URL(page.url()).hostname;
  } catch {
    return undefined;
  }
  if (!hostname || isLocalHost(hostname)) return undefined;
  // Each read is bounded: a page that never answers (a box open, a hung script) is never one.
  const bounded = async <T>(p: Promise<T>): Promise<T | undefined> => {
    let timer: Parameters<typeof clearTimeout>[0];
    try {
      return await Promise.race([p.catch(() => undefined), new Promise<undefined>((ok) => (timer = setTimeout(ok, READ_MS)))]);
    } finally {
      clearTimeout(timer);
    }
  };
  const marks = async (watchMs: number): Promise<StartMarks | undefined> => {
    if (watchMs > 0) {
      await bounded(page.evaluate(watchStart));
      // Waited here, not in the page: the page's own timers may be held.
      await new Promise((ok) => setTimeout(ok, watchMs));
    }
    const m = await bounded(page.evaluate(readStartMarks, watchMs > 0));
    if (!m) return undefined;
    // The first answer speaks for the page only while the page still shows its address (not a page a script swapped in).
    const same = Boolean(answer && sameDocument(answer.url(), page.url()));
    const status = m.status || (same ? answer!.status() : 0);
    const headers = same && answer!.status() === status ? answer!.headers() : {};
    return { ...m, status, asksLogin: Boolean(headers["www-authenticate"]), botService: botServiceAnswered(headers) };
  };
  const first = await marks(0);
  if (!first || !isStartBlock(first)) return undefined;
  await bounded(page.waitForLoadState("load", { timeout: Math.max(1, o.settleMs ?? START_SETTLE_MS) }));
  const settled = await marks(o.watchMs ?? START_WATCH_MS);
  return settled && isStartBlock(settled) ? settled.status : undefined;
}

/**
 * Titles the challenge pages use. Each counts when the title is that alone (and its `needs` holds),
 * or when it only starts so and `partly` holds: by default, a page that is mostly the challenge.
 */
const TITLES: { re: RegExp; exact: RegExp; name: (m: Marks) => string; needs?: (m: Marks) => boolean; partly?: (m: Marks) => boolean }[] = [
  // "Just a moment of calm" is a blog post: only the bare title, or the title with Cloudflare's challenge script.
  { re: /^just a moment\b/i, exact: /^just a moment\s*(\.{3}|…)?$/i, name: () => CLOUDFLARE, partly: (m) => m.cfChallenge },
  { re: /^attention required!?\s*\|\s*cloudflare/i, exact: /^attention required!?\s*\|\s*cloudflare$/i, name: () => CLOUDFLARE },
  { re: /^checking your browser\b/i, exact: /^checking your browser( before accessing\b.*)?\s*(\.{3}|…)?$/i, name: (m) => (m.cloudflare ? CLOUDFLARE : m.ddosGuard ? "DDoS-Guard's bot check" : THE_SITES) },
  // "Access denied" alone is a plain 403 of the site's own: only with the bot service's own marks.
  { re: /^access denied\b/i, exact: /^access denied$/i, name: (m) => (m.akamai ? "Akamai's bot check" : CLOUDFLARE), needs: (m) => m.cloudflare || m.akamai },
  // DDoS-Guard's own page is titled that alone; a page that only names it (a review, the vendor's home) is not one.
  { re: /ddos-guard/i, exact: /^ddos-guard$/i, name: () => "DDoS-Guard's bot check", partly: (m) => m.ddosGuard && mostlyChallenge(m) },
];

/**
 * Words a challenge page shows. They count only on a page that is mostly the challenge and has no
 * fields of its own: a sign-in or contact form that says "Please verify you are human" beside a small
 * box is a normal page.
 */
const TEXTS = /\bperforming security verification\b|\bverify(ing)? (that )?you are (a )?human\b|\bchecking if the site connection is secure\b|\bplease complete the security check\b|\bneeds to review the security of your connection\b/i;
/** A block page's own words, and the reference such pages give to quote to support. */
const ACCESS_BLOCKED = /\baccess (is )?denied\b|\byou (don'?t|do not) have permission to access\b|\brequest (was )?blocked\b/i;
const BLOCK_REFERENCE = /\bref(erence)?\.?\s*(#|no\.?|number|id|code)|#\d{1,3}\.[0-9a-f]{6,}\.\d{6,}|\berrors\.edgesuite\.net\b|\bincident id\b|\bsupport id\b/i;
/** HUMAN's (PerimeterX's) "Press & Hold": only with its own marks, as "press and hold the button to talk" is a normal page. */
const PRESS_HOLD = /\bpress (&|and) hold\b/i;

/**
 * Words on a control that belong to a bot check: "Verify you are human", "I'm not a robot", "Press &
 * Hold". Never pressed (act.ts refuses them), whether or not the page was found to be a wall.
 */
export const CHALLENGE_CONTROL = /\bverify(ing)? (that )?(you are|you'?re|i am|i'?m) (a )?human\b|\b(i am|i'?m|you are|you'?re)( not a (ro)?bot| (a )?human)\b|\bnot a (ro)?bot\b|\bpress\s*&\s*hold\b|\bpress and hold (to )?(confirm|verify|prove|continue)\b|\bconfirm (that )?you('| a)?re (a )?human\b/i;
/** Why such a control wasn't pressed: the end of act.ts's refusal, which run.ts reads to end the step as a wall. */
export const CHALLENGE_REFUSED = "it belongs to a bot check, and Context Machines doesn't get past bot checks";
/** The wall's name when it was only known by its control. */
export const A_CHALLENGE = "a challenge on the page";

/** Frames the challenge services draw in, and what each is called. */
const FRAMES: { re: RegExp; name: string }[] = [
  { re: /^https?:\/\/challenges\.cloudflare\.com\//i, name: CLOUDFLARE },
  { re: /^https?:\/\/([\w-]+\.)*hcaptcha\.com\//i, name: A_CAPTCHA },
  { re: /^https?:\/\/(www\.)?(google|recaptcha)\.(com|net)\/recaptcha\//i, name: A_CAPTCHA },
  { re: /^https?:\/\/([\w-]+\.)*captcha-delivery\.com\//i, name: "DataDome's bot check" },
];

/**
 * A title or main heading that asks the visitor to prove they are human ("Human Verification", "Verify you
 * are human", "Are you a robot?"): the whole of it, but for the site's name after a separator.
 */
const HUMAN_HEADING = /^(human verification|(please )?verify (that )?you('re| are) (a )?human|are you (a )?(human|robot)\??|(one more|quick) step: verify you('re| are) human)\s*(\.|…|\.{3}|!)?$/i;
/**
 * A title or main heading that names a check without asking to prove anything ("Security check", "Bot
 * check"): a help or tool page may be called that, so it counts only beside the check's own control or an
 * address that says where to go once it is passed.
 */
const CHECK_HEADING = /^(security|bot|human) check\s*(\.|…|\.{3}|!)?$/i;
/** What the page's main region (its <main>, or the box its main heading sits in, short of the header and footer) holds. */
interface Region {
  text: string;
  length: number;
  fields: number;
  /** A control in it whose words belong to a bot check (CHALLENGE_CONTROL), or a challenge frame. */
  challenge: boolean;
}

interface Marks {
  /** The first visible h1's words. */
  h1: string;
  /** The page's main region, when one can be told. */
  region: Region | null;
  /** The address carries where to go once a check is passed. */
  returnTo: boolean;
  /** The page's visible words, squeezed, cut to a few thousand. */
  text: string;
  length: number;
  links: number;
  /** Fields of the page's own (a challenge's live in its frame). */
  fields: number;
  cloudflare: boolean;
  /** Cloudflare's challenge script itself, not only its name. */
  cfChallenge: boolean;
  akamai: boolean;
  /** HUMAN's (PerimeterX's) challenge. */
  perimeterX: boolean;
  ddosGuard: boolean;
}

/** Runs in the page: what it shows and whose marks it carries. Self-contained. */
function readMarks(): Marks {
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const text = ((document.body as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ").trim();
  const html = document.documentElement.outerHTML.slice(0, 300_000);
  const isField = (x: Element) => x.matches("input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select");
  const h1 = [...document.querySelectorAll("h1")].find(shown) ?? null;
  // The main region: <main>, else the box the main heading sits in, grown until the next box would hold the
  // header, the menus or the footer. Never the whole page.
  const chrome = "header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]";
  let box: Element | null = [...document.querySelectorAll("main, [role=main]")].find(shown) ?? null;
  if (!box && h1) {
    box = h1;
    while (box.parentElement && box.parentElement !== document.body && box.parentElement !== document.documentElement && !box.parentElement.querySelector(chrome)) box = box.parentElement;
    if (box === h1) box = h1.parentElement && h1.parentElement !== document.body ? h1.parentElement : null;
  }
  const challengeWords = /\bverify(ing)? (that )?(you are|you'?re|i am|i'?m) (a )?human\b|\b(i am|i'?m|you are|you'?re)( not a (ro)?bot| (a )?human)\b|\bnot a (ro)?bot\b|\bpress\s*&\s*hold\b|\bpress and hold (to )?(confirm|verify|prove|continue)\b|\bconfirm (that )?you('| a)?re (a )?human\b/i;
  const region = box
    ? (() => {
        const words = ((box as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
        const controls = [...box.querySelectorAll("button, a[href], [role=button], input[type=submit], input[type=button], label")].filter(shown);
        const said = (x: Element) => `${x.getAttribute("aria-label") ?? ""} ${(x as HTMLElement).innerText ?? ""} ${(x as HTMLInputElement).value ?? ""}`;
        return {
          text: words.slice(0, 4000),
          length: words.length,
          fields: [...box.querySelectorAll("input, textarea, select")].filter((x) => isField(x) && shown(x)).length,
          challenge: controls.some((x) => challengeWords.test(said(x))) || [...box.querySelectorAll("iframe")].some((f) => /challenges\.cloudflare\.com|hcaptcha\.com|\/recaptcha\/|captcha-delivery\.com/i.test(f.getAttribute("src") ?? "")),
        };
      })()
    : null;
  return {
    h1: ((h1 as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    region,
    returnTo: /[?&](next|return|returnto|return_to|returnurl|redirect|redirect_uri|redirect_to|continue|dest|destination)=/i.test(location.search),
    text: text.slice(0, 4000),
    length: text.length,
    links: [...document.querySelectorAll("a[href]")].filter(shown).length,
    fields: [...document.querySelectorAll("input:not([type=hidden]), textarea, select")].filter(shown).length,
    cloudflare: /cdn-cgi\/challenge-platform|_cf_chl_opt|\bcf-chl-|challenges\.cloudflare\.com/i.test(html) || /\bray id\b|\bcloudflare\b/i.test(text),
    cfChallenge: /cdn-cgi\/challenge-platform|_cf_chl_opt/i.test(html),
    akamai: /\bakamai\b|edgesuite\.net/i.test(html) || /\breference #\s*[\d.a-f]+/i.test(text),
    perimeterX: /px-captcha|_pxhd|_pxAppId|perimeterx|px-cdn\.net|pxchk\.net/i.test(html) || /\breference id\b/i.test(text),
    // Its check script, not its name: a page's title is in the HTML too.
    ddosGuard: /\.well-known\/ddos-guard|check\.ddos-guard\.net|ddos-guard\.net\/(js|check)|__ddg\d/i.test(html),
  };
}

/** Runs in the page: whether a frame's element can be seen (not hidden, not see-through, up its ancestors). */
function shownFrame(el: Element): boolean {
  if (getComputedStyle(el).visibility !== "visible") return false;
  for (let e: Element | null = el; e; e = e.parentElement) {
    const st = getComputedStyle(e);
    if (st.display === "none" || Number(st.opacity) < 0.1) return false;
  }
  return true;
}

/** Whether the page is mostly the challenge: few words and few links, as a challenge page has. */
const mostlyChallenge = (m: Marks) => m.length <= 1500 && m.links <= 8;
/** Whether the page has nothing of its own beside a frame: barely any words, no links to speak of, no fields. */
const bare = (m: Marks) => m.length <= 600 && m.links <= 3 && m.fields === 0;

/** The page's title less the site's name after a separator ("Human Verification | Example Library"). */
const titleOnly = (title: string) => title.split(/\s+[|·–—-]\s+/)[0]!.trim();

/**
 * Whether a page is a site's own human check, read from its main region (readMarks): see botWall. The
 * region must be short (at most 1500 characters) with no fields of its own. Pure.
 */
export function ownSiteCheck(title: string, m: Pick<Marks, "h1" | "region" | "returnTo">): boolean {
  const r = m.region;
  if (!r || r.length > 1500 || r.fields > 0) return false;
  if (HUMAN_HEADING.test(titleOnly(title)) || HUMAN_HEADING.test(m.h1)) return true;
  if ((CHECK_HEADING.test(titleOnly(title)) || CHECK_HEADING.test(m.h1)) && (r.challenge || m.returnTo)) return true;
  return TEXTS.test(r.text) && (r.challenge || m.returnTo);
}

/**
 * The bot check the page shows now, by a short name a person reads ("Cloudflare's bot check",
 * "a CAPTCHA", "the site's bot check"), or nothing. Never touches the page: it only reads it.
 */
export async function botWall(page: Page): Promise<string | undefined> {
  const marks = await page.evaluate(readMarks).catch(() => undefined);
  if (!marks) return undefined;
  const title = (await page.title().catch(() => "")).replace(/\s+/g, " ").trim();
  for (const t of TITLES) {
    if (!t.re.test(title)) continue;
    if (t.needs && !t.needs(marks)) continue;
    if (t.exact.test(title) || (t.partly ?? mostlyChallenge)(marks)) return t.name(marks);
  }
  // The challenge's words, on a page that is mostly them and has no fields of its own.
  if (mostlyChallenge(marks) && marks.fields === 0) {
    if (TEXTS.test(marks.text)) return marks.cloudflare ? CLOUDFLARE : THE_SITES;
    if (PRESS_HOLD.test(marks.text) && marks.perimeterX) return "HUMAN's bot check";
    // A bot-protection block page: "Access denied" with the edge service's reference to quote ("Reference
    // #18.2f…", "reference number"), on a page that is little else. A site's own plain "Access denied" (no
    // reference) stays a normal page, as the title rule above says.
    if (ACCESS_BLOCKED.test(marks.text) && BLOCK_REFERENCE.test(marks.text)) return marks.akamai ? "Akamai's bot check" : THE_SITES;
  }
  // A check of the site's own, drawn inside its usual header and footer (so the page as a whole is long):
  // read from its main region alone. A title or main heading that asks to prove you are human, over a short
  // region with no fields; or a short region with no fields that is the challenge's words and its control
  // (or an address that says where to go once it is passed). An article about such checks is long, and a
  // sign-in form has fields: neither is a wall.
  const wall = ownSiteCheck(title, marks);
  if (wall) return marks.cloudflare ? CLOUDFLARE : THE_SITES;
  const view = page.viewportSize() ?? { width: 1280, height: 800 };
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const kind = FRAMES.find((f) => f.re.test(frame.url()));
    if (!kind) continue;
    // A badge or a box inside a form beside the page's own content is not a wall; a frame that
    // covers much of the window, or one on a page with nothing else, is. Only what is seen counts: an
    // invisible CAPTCHA parks its challenge frame hidden or off screen until it's needed.
    const handle = await frame.frameElement().catch(() => null);
    if (!handle) continue;
    const seen = await handle.evaluate(shownFrame).catch(() => false);
    const box = seen ? await handle.boundingBox().catch(() => null) : null;
    if (!box) continue;
    const w = Math.max(0, Math.min(box.x + box.width, view.width) - Math.max(box.x, 0));
    const h = Math.max(0, Math.min(box.y + box.height, view.height) - Math.max(box.y, 0));
    if (w * h < 100) continue;
    if (w * h >= 0.4 * view.width * view.height || bare(marks)) return kind.name;
  }
  return undefined;
}

/**
 * Waits for a bot check to clear by itself, out of one budget (BOT_WALL_WAIT_MS) for each browser
 * context that opens the site: the page is read again every half second, and nothing is ever pressed
 * or typed. A context's cookies (a check's clearance among them) go with it, so a new one starts afresh.
 */
export class WallWatch {
  private leftMs: number;
  constructor(ms: number = BOT_WALL_WAIT_MS) {
    this.leftMs = Math.max(0, ms);
  }

  /** The check still standing once what's left of the wait is used, or nothing (there was none, or it cleared). */
  async stands(page: Page): Promise<string | undefined> {
    let found = await botWall(page);
    if (!found) return undefined;
    const until = Date.now() + this.leftMs;
    while (Date.now() < until) {
      const ok = await page.waitForTimeout(Math.min(500, Math.max(0, until - Date.now()))).then(() => true, () => false);
      if (!ok) break;
      const now = await botWall(page);
      if (now) {
        found = now;
        continue;
      }
      // Gone, or the page is between loads (a check that clears loads the page again): read once more when it has loaded.
      // Never past the budget (a timeout of 0 would mean no limit at all).
      const left = until - Date.now();
      if (left > 0) await page.waitForLoadState("domcontentloaded", { timeout: Math.max(1, left) }).catch(() => {});
      const after = await botWall(page);
      if (!after) {
        this.leftMs = Math.max(0, until - Date.now());
        return undefined;
      }
      found = after;
    }
    this.leftMs = 0;
    return found;
  }
}
