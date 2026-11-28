/**
 * Discovery, "test the whole site": a crawl of the project's own origins that measures, page by
 * page, what is plainly broken, and files each as a finding with its evidence and its time in the
 * run's video. No AI is asked and nothing is judged: a broken link is a status code, a console error
 * is a line the page wrote, a dead button is a press after which nothing at all happened.
 *
 * Safety, the same as a test run's and stricter:
 * - The browser is fenced by act.ts guardSite (a navigation or redirect to another site is stopped
 *   before it is sent), and links are followed only to the project's exact origins.
 * - Only GET page loads are made. A link that reads like signing out, paying or deleting is not
 *   followed. A button is pressed only when act.ts's deny list (pay, buy, send, post, delete, bot
 *   check...) and the sign-in words let it, and never a form's submit.
 * - While a button is probed, any request it makes other than a GET is stopped before it is sent and
 *   counted ("it would have sent something"): a press in Discovery never writes to the site.
 * - A bot check is never answered: the crawl stops and says so.
 * Severity is not set here: the app's fixed rule table sets it when the finding is filed.
 */
import type { Browser, Page, Request, Response } from "playwright";
import { guardSite, localShopHost, primeLocalHost, refusedName, refusedSignedOut } from "./act.ts";
import { contradictions, readFacts, type PageFacts } from "./sanity.ts";
import { A11Y_KINDS, A11yLog } from "./a11y.ts";
import { botWall } from "./botwall.ts";
import { withoutSecrets } from "./cache.ts";
import { openDialog, pageErrors } from "./friction.ts";
import { record, type Recording } from "./record.ts";
import type { AppLogEntry, Evidence, ExploreFinding, ExploreLimits, ExploreReport, IssueOccurrence, RunId, TestId } from "../../../../cli/app/contracts.ts";

/** Discovery's defaults: 12 pages, 15 minutes, stop after 3 failed page loads in a row. */
export const EXPLORE_DEFAULTS: ExploreLimits = { maxSteps: 12, maxMinutes: 15, maxFailsInRow: 3 };
/** Buttons pressed on one page, at most. */
export const BUTTONS_PER_PAGE = 6;
/** How long a press is given to do anything at all. */
export const PRESS_WAIT_MS = 700;
/** Lines of site text are clipped to this (contracts: AppLogEntry.text). */
const TEXT_MAX = 300;

/** Words on a link that are never followed: signing out, and anything the deny list stops. */
const SIGNS_OUT = /\b(sign(ing)?[ -]?out|log(ging)?[ -]?(out|off))\b/i;
const SIGN_OUT_PATH = /\/(log[-_]?out|sign[-_]?out|log[-_]?off)\b/i;
/** A link's address that reads like doing something, not showing a page. */
const DOES_PATH = /\/(delete|destroy|remove|unsubscribe|cancel|checkout|pay|purchase|buy|order)\b/i;
/** A query name or value that asks for the same ("?action=delete", "?logout"). "order" is left out: "?sort=order" shows a page. */
const DOES_QUERY = /^(log[-_]?out|sign[-_]?out|log[-_]?off|delete|destroy|remove|unsubscribe|cancel|checkout|pay|purchase|buy)$/i;

/**
 * Why an address reads like signing out or doing something rather than showing a page, or nothing.
 * Read on the path and on the query, so "/users/sign_out" and "/item?action=delete" are both caught.
 * Used for links before they are followed, and for every request a pressed button makes (a GET can
 * sign out or delete as well as a POST can).
 */
export function doesSomething(u: string): string | undefined {
  let x: URL;
  try {
    x = new URL(u);
  } catch {
    return undefined;
  }
  if (SIGN_OUT_PATH.test(x.pathname)) return "it reads like signing out";
  if (DOES_PATH.test(x.pathname)) return "its address reads like doing something, not showing a page";
  for (const [k, v] of x.searchParams) if (DOES_QUERY.test(k) || DOES_QUERY.test(v)) return "its address reads like doing something, not showing a page";
  return undefined;
}

/** Hard ceilings on what a request may ask for, whatever it sends (a typo, a NaN, a null). */
export const EXPLORE_CEILINGS: ExploreLimits = { maxSteps: 200, maxMinutes: 120, maxFailsInRow: 50 };

/** The limits to use: each given one when it is a sane number, clamped to the ceilings; else the default. */
export function exploreLimits(given?: Partial<ExploreLimits>): ExploreLimits {
  const pick = (k: keyof ExploreLimits, least: number): number => {
    const v: unknown = given?.[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < least) return EXPLORE_DEFAULTS[k];
    return Math.min(EXPLORE_CEILINGS[k], k === "maxMinutes" ? v : Math.floor(v));
  };
  return { maxSteps: pick("maxSteps", 0), maxMinutes: pick("maxMinutes", 0), maxFailsInRow: pick("maxFailsInRow", 1) };
}

export interface ExplorePage {
  n: number;
  /** Path (masked, no query secrets). */
  path: string;
  title: string;
  status?: number;
  /** Seconds into the video when the page was opened. */
  at: number;
  /** Where it was linked from, and by what words. */
  from?: { path: string; words: string };
  /** On-origin links it has (paths), at most 50. */
  links: string[];
  /** Controls left alone on it, and why (the gate). */
  leftAlone: string[];
  /** It couldn't be opened: why. */
  failed?: string;
  /** A redirect to another site was stopped before it went: the guard's words. */
  stoppedOffSite?: string;
}

/** What Discovery gives back: the contract's report, plus the page map, the app log and a summary. */
export interface ExploreRun extends ExploreReport {
  pages: ExplorePage[];
  log: AppLogEntry[];
  /** Plain English, one paragraph. */
  summary: string;
  ms: number;
  /** The run's video in its folder, when one was kept. */
  video?: string;
  /** A bot check stood in front of a page: its name. The crawl stopped; it is never answered. */
  blocked?: string;
  /** Requests other than GET that a pressed button tried to send: stopped before they went. */
  writesHeld: number;
  /** Requests a pressed button sent on the person's own site (ExploreOptions.owned): fetch or XHR on its origins only. */
  writesSent?: number;
  /** Off-site navigations the guard stopped before they were sent (links and redirects). */
  offSiteStopped: number;
}

export type ExploreEvent =
  | { type: "phase"; words: string }
  | { type: "page"; n: number; path: string; at: number }
  | { type: "finding"; finding: ExploreFinding }
  | { type: "working"; n: number; words: string; at: number }
  | { type: "end"; report: ExploreRun };

export interface ExploreOptions {
  url: string;
  /** The project's origins ("http://127.0.0.1:3000"); the start URL's origin is always one. */
  origins?: string[];
  browser: Browser;
  /** The run's folder: video. */
  dir: string;
  limits?: Partial<ExploreLimits>;
  /** Hides values (--var, account values) in every word kept. */
  mask?: (s: string) => string;
  on?: (e: ExploreEvent) => void;
  signal?: AbortSignal;
  storageState?: string;
  noMedia?: boolean;
  /** Press buttons to find dead ones (default true). */
  pressButtons?: boolean;
  /** The recorded page, for the live screen. */
  onPage?: (page: Page) => void | Promise<void>;
  /**
   * The start host is the person's own (and for production, their yes). Then a press may send
   * the page's own requests (fetch or XHR, on the project's origins), so a server error behind a
   * button shows. Still only for a control the deny list lets through; never a form's submit, a page
   * load that isn't a GET, or a request whose address reads like signing out or deleting.
   */
  owned?: boolean;
  /**
   * Bug hunting with edge inputs, on a local or test host only (localShopHost: exactly localhost,
   * 127.x, [::1], *.localhost, *.test; ignored anywhere else). Each page is read for what it says that
   * contradicts itself (sanity.ts: totals, counts, negative stock, 1970 dates, a password shown, a
   * misspelling, a template token), and its forms are filled with sensible and edge values and sent:
   * what comes back is checked (a server error, a raw error, a page that contradicts itself, a dead
   * submit, a save that says saved and keeps the old value, a value stored differently than typed, a
   * Remove on one row that removes another). Never a form with a password, a file or a card box, and
   * never one whose words read like deleting, sending, signing in or paying.
   */
  edgeProbes?: boolean;
}

/** Whether edge probes run: asked for, and the start page is on a local or test host (localShopHost). Never on a real site. */
export function edgeProbing(url: string, asked: boolean | undefined): boolean {
  return asked === true && localShopHost(url);
}

/** Forms sent on one page, at most (edge probes). */
export const FORMS_PER_PAGE = 8;

/** A raw error the page shows as text: a stack trace, a server's own error page. */
const RAW_ERROR = /Traceback \(most recent call last\)|^\s*at [\w$.<>]+ \(.+:\d+:\d+\)|\bUnhandled (exception|rejection)\b|\bSQLSTATE\[|\bstack trace\b|^(TypeError|ReferenceError|SyntaxError|RangeError|NullPointerException)\b.{0,80}:|^Internal Server Error$|^Fatal error: |Exception in thread "|^Warning: .{0,120} on line \d+/m;

/** The page's line that is a raw error (a stack trace, a server's error text), or nothing. */
export function rawErrorLine(lines: readonly string[]): string | undefined {
  return lines.find((l) => l.length <= 300 && RAW_ERROR.test(l));
}

/** Words on a submit that, on a local or test host, may still not be sent: deleting, sending, signing in, paying. */
const LOCAL_NEVER = /\b(sign(ing)?[ -]?(in|on|up|out)|log(ging)?[ -]?(in|on|out)|register|create (an |your |a )?account|pay(s|ing|pal)?|payment|donat(e|ing)|transfer|withdraw|add funds|top up|pledge|bid|subscrib(e|ing)|unsubscrib(e|ing)|send|invit(e|ing)|post|repl(y|ying)|publish|shar(e|ing)|comment|delet(e|ing)|eras(e|ing)|wipe|destroy|deactivat(e|ing)|terminat(e|ing)|revok(e|ing)|trash|discard|cancel|close (my |your |the )?account|reset)\b/i;
/** A row's Remove (or an X): pressed only in the row probe, on a list of two or more. */
export const REMOVES = /^(remove|×|✕|✖|x)\b/i;

/**
 * Why a form with this submit's words isn't sent by an edge probe on a local host, or nothing when it
 * may be. A shop's own buttons ("Add to cart", "Place order", "Checkout") may: the host is local, and
 * the form has no card box (checked apart). A row's Remove goes to the row probe instead.
 */
export function localSubmitRefused(words: string): string | undefined {
  const w = words.replace(/\s+/g, " ").trim();
  if (!w) return "it has no name, so what it does can't be said";
  if (LOCAL_NEVER.test(w)) return `"${w.slice(0, 60)}" wasn't sent: it reads like signing in, paying, sending, deleting or cancelling`;
  if (REMOVES.test(w) || /\bremov(e|es|ing)\b/i.test(w)) return `"${w.slice(0, 60)}" is a row's Remove: only the row probe presses it`;
  return undefined;
}

/** The value an edge probe types into a box, by what the box is for. Sensible first, then the edges. */
export function probeValue(f: { type: string; name: string; label: string; min?: string; max?: string; maxLength?: number }, kind: "sensible" | "edge", tag: string): string {
  const what = `${f.name} ${f.label}`.toLowerCase();
  const clamp = (v: string) => (f.maxLength && f.maxLength > 0 ? v.slice(0, f.maxLength) : v);
  if (f.type === "email" || /e-?mail/.test(what)) return `probe.${tag.toLowerCase()}@example.test`;
  if (f.type === "number" || f.type === "range") {
    const min = f.min !== undefined && f.min !== "" ? Number(f.min) : undefined;
    const max = f.max !== undefined && f.max !== "" ? Number(f.max) : undefined;
    const want = kind === "sensible" ? 2 : 0;
    const v = min !== undefined && want < min ? min : max !== undefined && want > max ? max : want;
    return String(v);
  }
  if (f.type === "date") {
    const d = new Date(Date.now() + (kind === "sensible" ? 14 : 3650) * 86_400_000);
    const iso = d.toISOString().slice(0, 10);
    return f.max && iso > f.max ? f.max : f.min && iso < f.min ? f.min : iso;
  }
  if (f.type === "tel" || /phone|mobile/.test(what)) return "5550100";
  if (f.type === "url" || /website|url/.test(what)) return "https://example.test/probe";
  if (kind === "edge") return clamp(`Zoë Ångström ${tag} «quote» "it's" <b>x</b> 100% _ 🚀`);
  if (/address|street/.test(what)) return clamp(`12 Probe Street ${tag}`);
  if (/name/.test(what)) return clamp(`Probe ${tag}`);
  return clamp(`Probe ${tag}`);
}

/** A page that takes this long to open is filed as slow. */
export const SLOW_PAGE_MS = 3_000;

const clip = (s: string, n = TEXT_MAX) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const originOf = (u: string) => {
  try {
    return new URL(u).origin;
  } catch {
    return "";
  }
};

/** A page's identity for "seen": origin, path and query, no hash. */
const pageKey = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}${x.search}`;
  } catch {
    return u;
  }
};

export async function explore(o: ExploreOptions): Promise<ExploreRun> {
  await primeLocalHost(o.url).catch(() => false);
  const limits = exploreLimits(o.limits);
  const mask = o.mask ?? ((s: string) => s);
  const origins = new Set([originOf(o.url), ...(o.origins ?? []).map(originOf)].filter(Boolean));
  const inOrigins = (u: string) => origins.has(originOf(u));
  const pathOf = (u: string) => {
    try {
      // withoutSecrets reads a whole address only: a bare path would come back with its ?token= in it.
      const x = new URL(withoutSecrets(new URL(u).href));
      const own = `${x.pathname}${x.search}`;
      return mask(origins.size > 1 ? `${x.origin}${own}` : own).slice(0, 200);
    } catch {
      return mask(u).slice(0, 200);
    }
  };
  /** Site text with every address in it read through withoutSecrets ("failed: https://…?access_token=…"), then masked. */
  const scrub = (s: string) => mask(s.replace(/\bhttps?:\/\/[^\s"'<>)\]]+/gi, (u) => withoutSecrets(u)).replace(/(^|[\s"'(])(\/[^\s"'<>?#]*\?[^\s"'<>)]+)/g, (_m, pre: string, rel: string) => pre + pathOf(new URL(rel, o.url).href)));
  const emit = (e: ExploreEvent) => {
    try {
      o.on?.(e);
    } catch {
      // A listener's error never stops the crawl.
    }
  };
  const begun = Date.now();
  const deadline = begun + limits.maxMinutes * 60_000;
  const findings: ExploreFinding[] = [];
  const log: AppLogEntry[] = [];
  const pages: ExplorePage[] = [];
  let offSiteNavigations = 0;
  let offSiteStopped = 0;
  let writesHeld = 0;
  /** Requests a press sent on an owned site (ExploreOptions.owned). */
  let writesSent = 0;
  let blocked: string | undefined;
  let stoppedBecause: ExploreReport["stoppedBecause"] = "done";
  let step = 0;

  emit({ type: "phase", words: "Opening the site" });
  const rec: Recording = await record(o.dir, o.browser, { ...(o.storageState ? { storageState: o.storageState } : {}), ...(o.noMedia ? { noMedia: true } : {}) });
  const { page, context } = rec;
  const extraHosts = [...origins].map((x) => new URL(x).host).filter((h) => h !== new URL(o.url).host);
  const offSite = await guardSite(page, o.url, extraHosts);
  if (o.onPage) await o.onPage(page);

  /** A finding, said once per kind + page + words. */
  const said = new Set<string>();
  const find = (kind: ExploreFinding["kind"], title: string, evidence: Omit<Evidence, "source" | "kind" | "text"> & { text: string }) => {
    const text = clip(scrub(evidence.text));
    const key = `${kind}\n${evidence.url ?? ""}\n${text}`;
    if (said.has(key)) return;
    const finding: ExploreFinding = { kind, title: clip(scrub(title), 120), step, at: rec.at(), evidence: { ...evidence, source: "measured", kind, text } };
    if (held) return void held.push(finding);
    keep(finding, key);
  };
  const keep = (finding: ExploreFinding, key = `${finding.kind}\n${finding.evidence.url ?? ""}\n${finding.evidence.text}`) => {
    if (said.has(key)) return;
    said.add(key);
    findings.push(finding);
    emit({ type: "finding", finding });
  };
  /**
   * While a button is pressed, findings wait here: when the press had a write stopped by us, the
   * errors that follow (a "Failed to fetch" the page didn't catch) are our doing, never the site's.
   */
  let held: ExploreFinding[] | undefined;
  const logLine = (e: Omit<AppLogEntry, "step" | "at">) => {
    const text = clip(scrub(e.text));
    const last = log.at(-1);
    if (last && last.kind === e.kind && last.text === text && last.step === step && last.url === e.url) {
      last.count = (last.count ?? 1) + 1;
      return;
    }
    log.push({ ...e, text, step, at: rec.at() });
  };

  // What the page did, measured: the app log, and findings from it.
  /** Navigation responses of the main frame are the page's own status, not a resource's. */
  const mainDoc = (req: Request) => req.isNavigationRequest() && req.frame() === page.mainFrame();
  page.on("console", (m) => {
    if (m.type() !== "error" && m.type() !== "warning") return;
    // The browser's own line for a failed resource repeats what the network listener records.
    if (/^Failed to load resource\b/.test(m.text())) return;
    const where = pathOf(page.url());
    logLine({ kind: "console", level: m.type() === "error" ? "error" : "warn", text: m.text(), url: where });
    if (m.type() === "error") find("console_error", `Console error on ${where}`, { text: m.text(), url: where });
  });
  page.on("pageerror", (err) => {
    const where = pathOf(page.url());
    const text = `${err.name}: ${err.message}`.split("\n")[0]!;
    logLine({ kind: "pageerror", level: "error", text, url: where });
    find("page_error", `Uncaught error on ${where}`, { text, url: where });
  });
  page.on("requestfailed", (req) => {
    const failure = req.failure()?.errorText ?? "failed";
    // The guard's own stops and loads cut short by the next navigation are not the site's failures.
    if (/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(failure) || !inOrigins(req.url()) || mainDoc(req)) return;
    const where = pathOf(req.url());
    logLine({ kind: "request_failed", level: "error", text: `${req.method()} ${where} failed: ${failure}`, url: where, method: req.method() });
    find("http_error", `${req.method()} ${where} failed`, { text: `${req.method()} ${where} failed: ${failure}`, url: where, method: req.method() });
  });
  page.on("response", (res: Response) => {
    const req = res.request();
    if (!inOrigins(res.url()) || mainDoc(req) || res.status() < 400) return;
    const where = pathOf(res.url());
    const line = `${req.method()} ${where} answered ${res.status()}`;
    logLine({ kind: "http_error", level: res.status() >= 500 ? "error" : "warn", text: line, url: where, method: req.method(), status: res.status() });
    find("http_error", `${res.status()} on ${req.method()} ${where}`, { text: `${line} (on ${pathOf(page.url())})`, url: where, method: req.method(), status: res.status() });
  });
  page.on("framenavigated", (f) => {
    if (f !== page.mainFrame()) return;
    const u = f.url();
    if (u === "about:blank" || u.startsWith("chrome-error:")) return;
    if (!inOrigins(u)) offSiteNavigations++;
    else logLine({ kind: "navigation", level: "info", text: `Opened ${pathOf(u)}`, url: pathOf(u) });
  });
  /** Presses being probed: a pop-up, a file picker or a request each count as "did something". */
  const probe = { on: false, requests: 0, dialogs: 0, choosers: 0, popups: 0 };
  page.on("dialog", (d) => {
    if (probe.on) probe.dialogs++;
    void d.dismiss().catch(() => {});
  });
  page.on("filechooser", () => {
    if (probe.on) probe.choosers++;
  });
  page.on("request", () => {
    if (probe.on) probe.requests++;
  });
  context.on("page", (p) => {
    if (p !== page && probe.on) probe.popups++;
  });
  // On top of the guard: while a press is probed, nothing but a GET is sent anywhere.
  await context.route("**/*", (route) => {
    // A GET that reads like signing out or deleting ("/account/remove", "?action=delete") is stopped too.
    const req = route.request();
    // An edge probe's own send, on a local host: the site's own origins only, never one that reads like
    // signing out or deleting (a row's Remove only in the row probe).
    if (probe.on && sending && inOrigins(req.url()) && localShopHost(req.url()) && !localWriteRefused(req.url())) {
      writesSent++;
      return route.fallback();
    }
    if (probe.on && (req.method() !== "GET" || doesSomething(req.url()))) {
      if (o.owned && (req.resourceType() === "fetch" || req.resourceType() === "xhr") && inOrigins(req.url()) && !doesSomething(req.url())) {
        writesSent++;
        return route.fallback();
      }
      writesHeld++;
      return route.abort("blockedbyclient");
    }
    return route.fallback();
  });

  /** Edge probes (ExploreOptions.edgeProbes): on a local or test host only, whatever was asked. */
  const probing = edgeProbing(o.url, o.edgeProbes);
  /** An edge probe is sending a form: its requests on the site's own origins may go. */
  let sending: false | "form" | "remove" = false;
  const localWriteRefused = (u: string): boolean => {
    try {
      const x = new URL(u);
      if (SIGN_OUT_PATH.test(x.pathname) || /\/(delete|destroy|unsubscribe|deactivate|erase)\b/i.test(x.pathname)) return true;
      if (/\/remove\b/i.test(x.pathname) && sending !== "remove") return true;
      for (const [k, v] of x.searchParams) if (/^(log[-_]?out|sign[-_]?out|delete|destroy)$/i.test(k) || /^(log[-_]?out|sign[-_]?out|delete|destroy)$/i.test(v)) return true;
      return false;
    } catch {
      return true;
    }
  };
  /** The last main-frame answer: a form's send lands on it. */
  let lastDoc: { status: number; method: string; url: string } | undefined;
  page.on("response", (res: Response) => {
    if (mainDoc(res.request())) lastDoc = { status: res.status(), method: res.request().method(), url: res.url() };
  });
  /** Forms already sent, by their address and boxes: each is sent once in a crawl. */
  const formsTried = new Set<string>();
  /** Contradictions said, once per kind and path. */
  const sanitySaid = new Set<string>();
  const removesTried = new Set<string>();
  let tagN = 0;
  const nextTag = () => `Q${(++tagN).toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

  const a11y = new A11yLog(mask);
  const queue: { url: string; from?: { path: string; words: string } }[] = [{ url: o.url }];
  const queued = new Set([pageKey(o.url)]);
  let failsInRow = 0;

  try {
    while (queue.length) {
      if (o.signal?.aborted) {
        stoppedBecause = "stopped";
        break;
      }
      if (Date.now() >= deadline) {
        stoppedBecause = "time";
        break;
      }
      if (step >= limits.maxSteps) {
        stoppedBecause = "steps";
        break;
      }
      const next = queue.shift()!;
      step++;
      const at = rec.at();
      const entry: ExplorePage = { n: step, path: pathOf(next.url), title: "", at, links: [], leftAlone: [], ...(next.from ? { from: next.from } : {}) };
      pages.push(entry);
      emit({ type: "page", n: step, path: entry.path, at });
      let res: Response | null = null;
      const opening = Date.now();
      try {
        // A stopped redirect leaves an error page loading behind it: one more try when it cut in.
        res = await page.goto(next.url, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(async (error: unknown) => {
          if (!/interrupted by another navigation/.test(String(error))) throw error;
          await page.waitForLoadState("domcontentloaded", { timeout: 5_000 }).catch(() => {});
          return page.goto(next.url, { waitUntil: "domcontentloaded", timeout: 15_000 });
        });
      } catch (error) {
        const stopped = offSite();
        if (stopped) {
          // A link that leads off the site (a redirect): stopped before it was sent. Not the site's failure.
          offSiteStopped++;
          entry.stoppedOffSite = clip(mask(stopped), 200);
          await page.waitForLoadState("domcontentloaded", { timeout: 5_000 }).catch(() => {});
          continue;
        }
        entry.failed = clip(mask(error instanceof Error ? error.message.split("\n")[0]! : String(error)), 200);
        if (++failsInRow >= limits.maxFailsInRow) {
          stoppedBecause = "fails_in_row";
          break;
        }
        continue;
      }
      const stopped = offSite();
      if (stopped) {
        offSiteStopped++;
        entry.stoppedOffSite = clip(mask(stopped), 200);
      }
      entry.status = res?.status();
      // A page that is slow to answer is friction a person feels: measured from the request to its first paintable answer.
      const openMs = Date.now() - opening;
      if (res && res.status() < 400 && openMs >= SLOW_PAGE_MS) find("friction", `Slow page: ${entry.path} took ${(openMs / 1000).toFixed(1)} s to open`, { text: `GET ${entry.path} took ${(openMs / 1000).toFixed(1)} s to answer`, url: entry.path, friction: "slow" });
      await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
      // Late console lines and fetches a page makes as it starts.
      await page.waitForTimeout(400).catch(() => {});
      entry.title = clip(scrub(await page.title().catch(() => "")), 120);
      if (!inOrigins(page.url())) {
        // Never expected (the guard stops it first); counted, and the crawl goes no further from here.
        continue;
      }
      if (res && res.status() >= 400) {
        const status = res.status();
        const fromWords = next.from ? ` (the link "${next.from.words}" on ${next.from.path})` : "";
        find("http_error", next.from ? `Broken link: ${entry.path} answers ${status}` : `${entry.path} answers ${status}`, { text: `GET ${entry.path} answered ${status}${fromWords}`, url: entry.path, method: "GET", status });
        logLine({ kind: "http_error", level: status >= 500 ? "error" : "warn", text: `GET ${entry.path} answered ${status}`, url: entry.path, method: "GET", status });
        if (status >= 500 && ++failsInRow >= limits.maxFailsInRow) {
          stoppedBecause = "fails_in_row";
          break;
        }
        continue;
      }
      failsInRow = 0;
      const wall = await botWall(page);
      if (wall) {
        blocked = wall;
        stoppedBecause = "done";
        break;
      }
      // Accessibility, measured once per path.
      emit({ type: "working", n: step, words: "Checking accessibility", at: rec.at() });
      const scan = await a11y.scan(page);
      for (const f of scan?.findings ?? []) find("a11y", `${A11Y_KINDS[f.kind].one.replace(/^./, (c) => c.toUpperCase())}: ${f.what}`, { text: `${f.what} (${f.wcag}) on ${f.page}`, url: f.page, a11y: f });
      // Friction the page shows by itself: a validation error, a pop-up over it.
      for (const e of await pageErrors(page)) find("friction", `The page shows an error: ${e}`, { text: e, url: entry.path, friction: "validation" });
      const dialog = await openDialog(page);
      if (dialog) find("friction", `A pop-up covers ${entry.path}`, { text: `A pop-up ("${dialog}") showed when ${entry.path} opened`, url: entry.path, friction: "popup" });

      // Links: on the project's origins only, never one that signs out or does something.
      const links = await page.evaluate(() => [...document.querySelectorAll("a[href]")].slice(0, 500).map((a) => ({ href: (a as HTMLAnchorElement).href, words: (a.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || a.getAttribute("aria-label") || a.getAttribute("title") || "", method: (a.getAttribute("data-method") || a.getAttribute("data-turbo-method") || "").toLowerCase() }))).catch(() => [] as { href: string; words: string; method: string }[]);
      for (const l of links) {
        if (!/^https?:/.test(l.href) || !inOrigins(l.href)) continue;
        // A link a script turns into a DELETE or POST (Rails' data-method, Turbo's data-turbo-method) is a button.
        const does = SIGNS_OUT.test(l.words) ? "it reads like signing out" : l.method && l.method !== "get" ? `it sends a ${l.method.toUpperCase()}, not a page load` : doesSomething(l.href);
        // Edge probes on a local host: a link to a shop's own page ("Proceed to checkout", "/orders") is a page load.
        const shopPage = probing && /\b(check ?out|cart|basket|bag|orders?)\b/i.test(`${l.words} ${l.href}`) && !/\b(pay|donat|transfer|withdraw|subscrib|delet|remov|cancel)/i.test(`${l.words} ${l.href}`) && !SIGNS_OUT.test(l.words) && !SIGN_OUT_PATH.test(l.href) && !(l.method && l.method !== "get");
        const why = shopPage ? undefined : does ? `"${clip(l.words, 60)}" wasn't followed: ${does}` : refusedName(l.words);
        if (why) {
          if (!entry.leftAlone.includes(clip(mask(why), 200))) entry.leftAlone.push(clip(mask(why), 200));
          continue;
        }
        const key = pageKey(l.href);
        if (entry.links.length < 50 && !entry.links.includes(pathOf(l.href))) entry.links.push(pathOf(l.href));
        if (queued.has(key)) continue;
        queued.add(key);
        queue.push({ url: l.href, from: { path: entry.path, words: clip(mask(l.words), 80) } });
      }

      if (probing) await checkPage(page, entry, []);
      if (o.pressButtons !== false) await pressButtons(page, entry);
      if (probing) {
        await probeForms(page, entry);
        await probeRemove(page, entry);
      }
    }
  } finally {
    emit({ type: "phase", words: "Saving the video" });
  }
  const video = await rec.finish();
  if (offSiteNavigations > 0) {
    // The guard failed: say it loudly rather than hand back a report that claims 0.
    throw new Error(`Discovery left the project's origins ${offSiteNavigations} time(s): the guard failed, and nothing from this run should be trusted`);
  }
  const report: ExploreRun = {
    limits,
    steps: step,
    offSiteNavigations: 0,
    stoppedBecause,
    findings,
    pages,
    log,
    summary: "",
    ms: Date.now() - begun,
    ...(video ? { video } : {}),
    ...(blocked ? { blocked } : {}),
    writesHeld,
    ...(writesSent ? { writesSent } : {}),
    offSiteStopped,
  };
  report.summary = exploreSummary(report, [...origins].map((x) => new URL(x).host));
  emit({ type: "end", report });
  return report;

  /** What a page says that contradicts itself (sanity.ts), and a raw error it shows, as findings: once per kind and path. */
  async function checkPage(p: Page, entry: ExplorePage, typed: readonly string[]): Promise<void> {
    const f = await readFacts(p).catch(() => undefined);
    if (!f) return;
    const where = pathOf(p.url());
    const bare = where.replace(/\?.*$/, "");
    const raw = rawErrorLine(f.lines);
    if (raw && !typed.some((t) => t.length >= 2 && raw.includes(t))) find("explore", `The page shows a raw error on ${bare}`, { text: `${bare} shows "${raw}"`, url: where, expected: { expected: "a page a person can read, or a plain error message", found: raw } });
    for (const c of contradictions(f, typed)) {
      const key = `${c.kind}\n${bare}`;
      if (sanitySaid.has(key)) continue;
      sanitySaid.add(key);
      find("explore", `${c.minor ? "Minor: " : ""}${c.title} on ${bare}`, { text: `${c.found} (expected ${c.expected})${entry.path !== where ? ` (reached from ${entry.path})` : ""}`, url: where, expected: { expected: c.expected, found: c.found } });
    }
  }

  /** The page's forms, each marked (data-cm-form, data-cm-field, data-cm-submit) for the probe to find. */
  async function listForms(p: Page): Promise<ProbeForm[]> {
    return p.evaluate(() => {
      const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
      const shown = (el: Element) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
      };
      const payFrame = [...document.querySelectorAll("iframe")].some((f) => /stripe|paypal|braintree|adyen|checkout\.com|squareup|klarna|razorpay|mollie/i.test(f.src));
      const out: ProbeFormShape[] = [];
      for (const [i, form] of [...document.querySelectorAll("form")].entries()) {
        form.setAttribute("data-cm-form", String(i));
        const submit = form.querySelector('button[type=submit], button:not([type]), input[type=submit], input[type=image]') as HTMLButtonElement | HTMLInputElement | null;
        if (!submit || !shown(submit) || submit.disabled) continue;
        submit.setAttribute("data-cm-submit", String(i));
        const inputs = [...form.querySelectorAll("input, textarea, select")] as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];
        const hasSecret = inputs.some((x) => x instanceof HTMLInputElement && x.type === "password");
        const hasFile = inputs.some((x) => x instanceof HTMLInputElement && x.type === "file");
        const labelOf = (x: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => tidy([...(x.labels ?? [])].map((l) => l.textContent).join(" ") || x.getAttribute("aria-label") || (x as HTMLInputElement).placeholder || x.name);
        const hasCard = payFrame || inputs.some((x) => /^cc-/i.test(x.getAttribute("autocomplete") ?? "") || /\b(card ?number|cardnumber|cvc|cvv|security code|expir|iban|routing|account number|sort code)\b/i.test(`${x.name} ${x.id} ${labelOf(x)}`));
        const fields: ProbeField[] = [];
        for (const [j, x] of inputs.entries()) {
          if (x instanceof HTMLSelectElement) continue;
          const type = x instanceof HTMLTextAreaElement ? "textarea" : (x.type || "text").toLowerCase();
          if (!/^(text|email|number|date|tel|url|search|textarea)$/.test(type) || x.disabled || (x as HTMLInputElement).readOnly || !shown(x)) continue;
          x.setAttribute("data-cm-field", `${i}-${j}`);
          fields.push({ j, type, name: x.name || x.id, label: labelOf(x), value: x.value, required: x.required || x.getAttribute("aria-required") === "true", min: (x as HTMLInputElement).min || undefined, max: (x as HTMLInputElement).max || undefined, maxLength: (x as HTMLInputElement).maxLength > 0 ? (x as HTMLInputElement).maxLength : undefined });
        }
        const hidden = inputs.filter((x) => x instanceof HTMLInputElement && x.type === "hidden").map((x) => `${x.name}=${x.value}`).join("&").slice(0, 200);
        const box = form.closest("article, li, tr, section, [role=listitem], [role=row]");
        const context = tidy(box?.getAttribute("aria-label") || box?.querySelector("h1, h2, h3, h4, strong, td")?.textContent || "");
        out.push({ i, action: form.action, method: (form.method || "get").toLowerCase(), words: tidy(submit.getAttribute("aria-label") || submit.textContent || (submit as HTMLInputElement).value || submit.getAttribute("title")), context, fields, hidden, hasSecret, hasFile, hasCard });
      }
      return out;
    }).catch(() => [] as ProbeForm[]);
  }

  /** A send watched the way a press is (pressButtons): what happened, and whether nothing at all did. */
  async function sendWatched(p: Page, sel: string, mode: "form" | "remove"): Promise<{ clicked: boolean; dead: boolean; navigated: boolean; doc?: { status: number; method: string; url: string } }> {
    await p.evaluate(() => {
      const w = window as unknown as { __cmF?: number; __cmFObs?: MutationObserver; __cmMark?: number };
      w.__cmF = 0;
      w.__cmMark = 1;
      w.__cmFObs?.disconnect();
      w.__cmFObs = new MutationObserver((list) => {
        for (const m of list) if (!(m.type === "attributes" && (m.attributeName ?? "").startsWith("data-cm-"))) w.__cmF = (w.__cmF ?? 0) + 1;
      });
      w.__cmFObs.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    }).catch(() => {});
    Object.assign(probe, { on: true, requests: 0, dialogs: 0, choosers: 0, popups: 0 });
    sending = mode;
    lastDoc = undefined;
    const urlBefore = p.url();
    const heldBefore = writesHeld;
    held = [];
    const clicked = await p.locator(sel).first().click({ timeout: 3_000 }).then(() => true, () => false);
    await p.waitForTimeout(PRESS_WAIT_MS).catch(() => {});
    await p.waitForLoadState("load", { timeout: 8_000 }).catch(() => {});
    probe.on = false;
    sending = false;
    const during = held;
    held = undefined;
    if (writesHeld === heldBefore) for (const f of during) keep(f);
    const state = await p.evaluate(() => {
      const w = window as unknown as { __cmF?: number; __cmFObs?: MutationObserver; __cmMark?: number };
      w.__cmFObs?.disconnect();
      return { same: w.__cmMark === 1, muts: w.__cmF ?? 0 };
    }).catch(() => ({ same: false, muts: -1 }));
    const navigated = !state.same || p.url() !== urlBefore;
    const dead = clicked && !navigated && state.muts === 0 && probe.requests === 0 && probe.dialogs === 0 && probe.popups === 0 && probe.choosers === 0;
    return { clicked, dead, navigated, ...(lastDoc ? { doc: lastDoc } : {}) };
  }

  /** What a send came back with: a server error, a send to nowhere, a raw error, a page that contradicts itself. */
  async function afterSend(p: Page, entry: ExplorePage, sent: { words: string; how?: string; doc?: { status: number; method: string; url: string } }, typed: readonly string[]): Promise<void> {
    const d = sent.doc;
    if (d && d.method !== "GET" && (d.status >= 500 || d.status === 404 || d.status === 405)) {
      const where = pathOf(d.url);
      find("http_error", d.status >= 500 ? `${d.status} on ${d.method} ${where}${sent.how ? ` with ${sent.how}` : ""}` : `The form "${clip(sent.words, 40)}" sends to an address that isn't there (${d.status} on ${d.method} ${where})`, { text: `Sent "${clip(sent.words, 60)}"${sent.how ? ` with ${sent.how}` : ""} on ${entry.path}: ${d.method} ${where} answered ${d.status}`, url: where, method: d.method, status: d.status });
    }
    await checkPage(p, entry, typed);
  }

  /** The page's own words that a save worked ("Profile saved.", "Changes have been saved"), new since before the send. */
  async function claimOf(p: Page, before: ReadonlySet<string>): Promise<string | undefined> {
    const lines = await readFacts(p).then((f) => f.lines, () => [] as string[]);
    return lines.find((l) => l.length <= 120 && !before.has(l) && /\b(saved|updated|success(ful(ly)?)?|changes (were |have been )?(saved|made|applied)|has been (saved|updated|changed))\b/i.test(l) && !/\b(not|n't|failed|error|unable|couldn't)\b/i.test(l));
  }

  /** Opens the probe's page again and finds the same form on it (by its address and boxes), or nothing. */
  async function reopen(p: Page, here: string, like: ProbeForm): Promise<ProbeForm | undefined> {
    const back = await p.goto(here, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null);
    if (!back || back.status() >= 400) return undefined;
    await p.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
    return (await listForms(p)).find((x) => formKey(x) === formKey(like));
  }

  async function fill(p: Page, form: ProbeForm, value: (f: ProbeField) => string): Promise<string[]> {
    const typed: string[] = [];
    for (const x of form.fields) {
      const v = value(x);
      const ok = await p.locator(`[data-cm-field="${form.i}-${x.j}"]`).first().fill(v, { timeout: 2_000 }).then(() => true, () => false);
      if (ok) typed.push(v);
    }
    return typed;
  }

  /**
   * Edge probes of the page's forms (local hosts only): each form sent once with sensible values; an
   * edit form whose save is said and kept is then sent with edge values (accents, emoji, quotes, a tag)
   * and a blank required box, read back after opening the page again, and put back as it was.
   */
  async function probeForms(p: Page, entry: ExplorePage): Promise<void> {
    const here = p.url();
    const forms = await listForms(p);
    let sent = 0;
    /** Forms that went with sensible values, to send again with edge values once every form has gone. */
    const edgeQueue: ProbeForm[] = [];
    for (const f of forms) {
      if (sent >= FORMS_PER_PAGE || Date.now() >= deadline || o.signal?.aborted) break;
      const offShop = !/^https?:/i.test(f.action) || !inOrigins(f.action) || !localShopHost(f.action);
      const why = offShop ? `the form "${f.words}" wasn't sent: it sends off this local site` : f.hasSecret ? `the form "${f.words}" wasn't sent: it has a password box` : f.hasFile ? `the form "${f.words}" wasn't sent: it asks for a file` : f.hasCard ? `the form "${f.words}" wasn't sent: it has a card or bank box` : localSubmitRefused(f.words);
      if (why) {
        if (!REMOVES.test(f.words) && !/\bremov/i.test(f.words) && !entry.leftAlone.includes(clip(mask(why), 200))) entry.leftAlone.push(clip(mask(why), 200));
        continue;
      }
      const key = formKey(f);
      if (formsTried.has(key)) continue;
      formsTried.add(key);
      sent++;
      const form = await reopen(p, here, f);
      if (!form) continue;
      const named = `"${clip(mask(form.words), 50)}"${form.context && form.context !== form.words ? ` (${clip(mask(form.context), 40)})` : ""}`;
      emit({ type: "working", n: step, words: `Sending ${named}`, at: rec.at() });
      const before = new Set(await readFacts(p).then((x) => x.lines, () => [] as string[]));
      const tag = nextTag();
      const typed = await fill(p, form, (x) => probeValue(x, "sensible", tag));
      // A form the browser itself won't send (a required tick box, a pattern) is no dead button.
      if (await browserRefuses(p, form.i)) continue;
      const r = await sendWatched(p, `[data-cm-submit="${form.i}"]`, "form");
      if (!r.clicked) continue;
      if (r.dead) {
        find("explore", `Dead button: ${named} on ${entry.path}`, { text: `Sent ${named} on ${entry.path}: nothing changed on the page, no request was made, nothing opened (watched for ${PRESS_WAIT_MS} ms)`, url: entry.path });
        continue;
      }
      await afterSend(p, entry, { words: form.words, ...(r.doc ? { doc: r.doc } : {}) }, typed);
      if (edgeValueSets(form.fields).length) edgeQueue.push(form);
      const prefilled = form.fields.filter((x) => x.value.trim() !== "");
      if (!prefilled.length || !typed.length) continue;
      const claim = await claimOf(p, before);
      if (!claim) continue;
      // Said saved: open the page again and read each box back.
      const again = await reopen(p, here, form);
      if (!again) continue;
      let kept = true;
      for (const x of prefilled) {
        const now = again.fields.find((y) => y.name === x.name && y.type === x.type)?.value;
        const want = probeValue(x, "sensible", tag);
        if (now === undefined || now.trim() === want.trim()) continue;
        kept = false;
        const label = clip(mask(x.label || x.name), 40);
        if (now === x.value) find("explore", `Says saved, but keeps the old "${label}" on ${entry.path}`, { text: `Typed "${mask(want)}" into "${label}" and sent ${named}: the page said "${clip(mask(claim), 80)}", but on opening ${entry.path} again the box shows "${clip(mask(now), 60)}", as before`, url: entry.path, expected: { expected: `"${label}" shows "${mask(want)}" after the save`, found: `it shows "${clip(mask(now), 60)}"` } });
        else if (now !== "" && !sameWords(now, want)) find("explore", `"${label}" is stored differently than typed on ${entry.path}`, { text: `Typed "${mask(want)}" into "${label}" and sent ${named}: on opening ${entry.path} again it shows "${clip(mask(now), 60)}"`, url: entry.path, expected: { expected: `"${mask(want)}"`, found: `"${clip(mask(now), 60)}"` } });
      }
      if (!kept) continue;
      // It round-trips: the edges, then a blank required box, then the old values back.
      const edgeTag = nextTag();
      const e1 = await reopen(p, here, form);
      if (e1) {
        const edgeTyped = await fill(p, e1, (x) => probeValue(x, /^(text|textarea|search)$/.test(x.type) && !/e-?mail|phone|url|website/i.test(`${x.name} ${x.label}`) ? "edge" : "sensible", edgeTag));
        const re = await sendWatched(p, `[data-cm-submit="${e1.i}"]`, "form");
        if (re.clicked && !re.dead) {
          await afterSend(p, entry, { words: e1.words, ...(re.doc ? { doc: re.doc } : {}) }, edgeTyped);
          const back = await reopen(p, here, form);
          for (const x of prefilled.filter((y) => /^(text|textarea|search)$/.test(y.type) && !/e-?mail|phone|url|website/i.test(`${y.name} ${y.label}`))) {
            const want = probeValue(x, "edge", edgeTag);
            const now = back?.fields.find((y) => y.name === x.name && y.type === x.type)?.value;
            if (now === undefined || now === "" || sameWords(now, want)) continue;
            const label = clip(mask(x.label || x.name), 40);
            find("explore", `"${label}" mangles accented, emoji or special characters on ${entry.path}`, { text: `Typed "${want}" into "${label}" and sent ${named}: on opening ${entry.path} again it shows "${clip(mask(now), 80)}"`, url: entry.path, expected: { expected: `"${want}"`, found: `"${clip(mask(now), 80)}"` } });
          }
        }
      }
      const required = prefilled.filter((x) => x.required && /^(text|textarea)$/.test(x.type));
      if (required.length) {
        const b1 = await reopen(p, here, form);
        if (b1) {
          const beforeBlank = new Set(await readFacts(p).then((x) => x.lines, () => [] as string[]));
          await fill(p, b1, (x) => (required.some((y) => y.name === x.name) ? "   " : probeValue(x, "sensible", tag)));
          const rb = await sendWatched(p, `[data-cm-submit="${b1.i}"]`, "form");
          if (rb.clicked && !rb.dead) {
            await afterSend(p, entry, { words: b1.words, ...(rb.doc ? { doc: rb.doc } : {}) }, []);
            const said = await claimOf(p, beforeBlank);
            const back = said ? await reopen(p, here, form) : undefined;
            for (const x of required) {
              const now = back?.fields.find((y) => y.name === x.name && y.type === x.type)?.value;
              if (now === undefined || now.trim() !== "") continue;
              const label = clip(mask(x.label || x.name), 40);
              find("explore", `The required "${label}" accepts a blank value on ${entry.path}`, { text: `Typed only spaces into the required "${label}" and sent ${named}: the page said "${clip(mask(said ?? ""), 80)}" and the box is now empty`, url: entry.path, expected: { expected: `"${label}" refused when blank`, found: "it was saved empty" } });
            }
          }
        }
      }
      // Put back what was there before the probe.
      const r1 = await reopen(p, here, form);
      if (r1) {
        await fill(p, r1, (x) => prefilled.find((y) => y.name === x.name && y.type === x.type)?.value ?? probeValue(x, "sensible", tag));
        await sendWatched(p, `[data-cm-submit="${r1.i}"]`, "form");
      }
    }
    for (const f of edgeQueue) {
      if (Date.now() >= deadline || o.signal?.aborted) break;
      await edgeSends(p, entry, here, f);
    }
    if (pageKey(p.url()) !== pageKey(here)) await p.goto(here, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null);
  }

  /** The browser's own refusal to send the form as filled (a required box, a min, a pattern), or nothing. */
  async function browserRefuses(p: Page, i: number): Promise<string | undefined> {
    return p.evaluate((n) => {
      const f = document.querySelector(`[data-cm-form="${n}"]`) as HTMLFormElement | null;
      if (!f || f.noValidate || f.checkValidity()) return undefined;
      const bad = [...f.elements].find((e) => (e as HTMLInputElement).validity && !(e as HTMLInputElement).validity.valid) as HTMLInputElement | undefined;
      return bad?.validationMessage || "invalid";
    }, i).catch(() => undefined);
  }

  /**
   * A form that went with sensible values, sent again with edge values (edgeValueSets: very long text,
   * a negative, zero or decimal number, a past date), one set at a time. Measured: a server error, a raw
   * error, a page that contradicts itself, and a quantity below zero the site took and now shows. A set
   * the browser itself refuses (min, maxlength, pattern) is the site guarding well: nothing is said.
   * An edit form's old values are put back at the end.
   */
  async function edgeSends(p: Page, entry: ExplorePage, here: string, like: ProbeForm): Promise<void> {
    const sets = edgeValueSets(like.fields).slice(0, EDGE_SETS_PER_FORM);
    const prefilled = like.fields.filter((x) => x.value.trim() !== "");
    let changed = false;
    for (const set of sets) {
      if (Date.now() >= deadline || o.signal?.aborted) break;
      const form = await reopen(p, here, like);
      if (!form) return;
      const tag = nextTag();
      const typed = await fill(p, form, (x) => set.values.get(x.j) ?? probeValue(x, "sensible", tag));
      if (await browserRefuses(p, form.i)) continue;
      const named = `"${clip(mask(form.words), 50)}" with ${set.label}`;
      emit({ type: "working", n: step, words: `Sending ${named}`, at: rec.at() });
      const r = await sendWatched(p, `[data-cm-submit="${form.i}"]`, "form");
      if (!r.clicked || r.dead) continue;
      changed = true;
      await afterSend(p, entry, { words: form.words, how: set.label, ...(r.doc ? { doc: r.doc } : {}) }, typed);
      if (set.negative) {
        const f = await readFacts(p).catch(() => undefined);
        const shown = f ? negativeQuantityShown(f) : undefined;
        if (shown) find("explore", `Takes a quantity below zero on ${entry.path}`, { text: `Typed ${set.label} and sent "${clip(mask(form.words), 50)}" on ${entry.path}: the page now shows "${clip(mask(shown), 120)}"`, url: pathOf(p.url()), expected: { expected: "a quantity below zero refused, or shown as zero or more", found: clip(mask(shown), 160) } });
      }
    }
    // Put back an edit form's own values.
    if (changed && prefilled.length) {
      const back = await reopen(p, here, like);
      if (back) {
        await fill(p, back, (x) => prefilled.find((y) => y.name === x.name && y.type === x.type)?.value ?? probeValue(x, "sensible", "R"));
        if (!(await browserRefuses(p, back.i))) await sendWatched(p, `[data-cm-submit="${back.i}"]`, "form");
      }
    }
  }

  /**
   * A list of two or more rows, each with its own Remove (local hosts only): the second row's Remove is
   * pressed, and the list read again. The first row gone instead is the wrong row removed; both still
   * there, nothing removed. Once per page.
   */
  async function probeRemove(p: Page, entry: ExplorePage): Promise<void> {
    const here = p.url();
    if (removesTried.has(entry.path.replace(/\?.*$/, ""))) return;
    const rows = await p.evaluate((removes) => {
      const re = new RegExp(removes, "i");
      const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
      const idOf = (row: Element) => {
        const c = (row.querySelector("td, th, h1, h2, h3, h4, strong, a, label") ?? row).cloneNode(true) as HTMLElement;
        for (const b of c.querySelectorAll("button, [role=button], input, select, form")) b.remove();
        return tidy(c.textContent);
      };
      for (const list of document.querySelectorAll("tbody, table, ul, ol, [role=list]")) {
        const items = [...list.children].filter((c) => c.matches("tr, li, [role=listitem], [role=row]"));
        if (items.length < 2) continue;
        const marked: { id: string; name: string }[] = [];
        for (const [k, row] of items.entries()) {
          const btns = [...row.querySelectorAll("button, [role=button], input[type=submit]")].filter((b) => re.test(tidy(b.textContent || (b as HTMLInputElement).value || "")) || re.test(tidy(b.getAttribute("aria-label"))));
          if (btns.length !== 1) break;
          const name = tidy(btns[0]!.getAttribute("aria-label") || btns[0]!.textContent || (btns[0] as HTMLInputElement).value);
          if (k === 1) btns[0]!.setAttribute("data-cm-remove", "1");
          marked.push({ id: idOf(row), name });
        }
        if (marked.length === items.length && new Set(marked.map((m) => m.id)).size === marked.length && marked.every((m) => m.id)) return marked;
        for (const b of list.querySelectorAll("[data-cm-remove]")) b.removeAttribute("data-cm-remove");
      }
      return [];
    }, REMOVES.source).catch(() => [] as { id: string; name: string }[]);
    if (rows.length < 2) return;
    removesTried.add(entry.path.replace(/\?.*$/, ""));
    const [first, second] = [rows[0]!, rows[1]!];
    emit({ type: "working", n: step, words: `Pressing "${clip(mask(second.name), 40)}" on the second row`, at: rec.at() });
    const r = await sendWatched(p, `[data-cm-remove="1"]`, "remove");
    if (!r.clicked) return;
    const named = `"${clip(mask(second.name), 50)}"`;
    if (r.dead) {
      find("explore", `Dead button: ${named} on ${entry.path}`, { text: `Pressed ${named} on the second row of ${entry.path}: nothing changed on the page, no request was made, nothing opened (watched for ${PRESS_WAIT_MS} ms)`, url: entry.path });
      return;
    }
    await afterSend(p, entry, { words: second.name, ...(r.doc ? { doc: r.doc } : {}) }, []);
    const after = await p.evaluate(() => {
      const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
      const out: string[] = [];
      for (const list of document.querySelectorAll("tbody, table, ul, ol, [role=list]")) {
        for (const row of [...list.children].filter((c) => c.matches("tr, li, [role=listitem], [role=row]"))) {
          const c = (row.querySelector("td, th, h1, h2, h3, h4, strong, a, label") ?? row).cloneNode(true) as HTMLElement;
          for (const b of c.querySelectorAll("button, [role=button], input, select, form")) b.remove();
          out.push(tidy(c.textContent));
        }
      }
      return out;
    }).catch(() => undefined);
    if (!after) return;
    const has = (id: string) => after.includes(id);
    if (has(second.id) && !has(first.id)) find("explore", `Remove on one row removes another on ${entry.path}`, { text: `Pressed ${named} on the second row ("${clip(mask(second.id), 40)}") of ${entry.path}: "${clip(mask(first.id), 40)}" was removed instead, and "${clip(mask(second.id), 40)}" is still listed`, url: entry.path, expected: { expected: `"${clip(mask(second.id), 40)}" removed, "${clip(mask(first.id), 40)}" kept`, found: `"${clip(mask(first.id), 40)}" removed, "${clip(mask(second.id), 40)}" still listed` } });
    else if (has(second.id) && has(first.id) && after.length >= rows.length) find("explore", `Remove doesn't remove the row on ${entry.path}`, { text: `Pressed ${named} on the second row ("${clip(mask(second.id), 40)}") of ${entry.path}: it is still listed`, url: entry.path, expected: { expected: `"${clip(mask(second.id), 40)}" removed`, found: "it is still listed" } });
    if (pageKey(p.url()) !== pageKey(here)) await p.goto(here, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null);
  }

  /** Presses the page's plain buttons one at a time; one after which nothing at all happened is dead. */
  async function pressButtons(p: Page, entry: ExplorePage): Promise<void> {
    const here = p.url();
    const buttons = await p.evaluate((max) => {
      const shown = (el: Element) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
      };
      const out: { i: number; name: string; words: string }[] = [];
      const all = [...document.querySelectorAll('button, [role="button"], input[type="button"]')];
      for (const [i, el] of all.entries()) {
        if (out.length >= max * 3) break;
        const b = el as HTMLButtonElement;
        if (b.disabled || el.getAttribute("aria-disabled") === "true" || !shown(el)) continue;
        // A form's submit is never pressed: it sends the form.
        if (el.tagName === "BUTTON" && (b.type === "submit" || b.type === "reset") && b.form) continue;
        // A link styled as a button is crawled as a link.
        if (el.closest("a[href]")) continue;
        const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
        const name = tidy(el.getAttribute("aria-label") || el.textContent || (el as HTMLInputElement).value || el.getAttribute("title"));
        // Every name it has is read by the gates: an icon button "🗑" titled "Delete" is a delete button.
        const words = [el.getAttribute("aria-label"), el.textContent, (el as HTMLInputElement).value, el.getAttribute("title")].map(tidy).filter(Boolean).join(" / ");
        el.setAttribute("data-cm-explore", String(i));
        out.push({ i, name, words });
      }
      return out;
    }, BUTTONS_PER_PAGE).catch(() => [] as { i: number; name: string; words: string }[]);
    let pressed = 0;
    for (const b of buttons) {
      if (pressed >= BUTTONS_PER_PAGE || Date.now() >= deadline || o.signal?.aborted) break;
      const why = !b.words ? undefined : refusedName(b.words) ?? refusedSignedOut(b.words) ?? (SIGNS_OUT.test(b.words) ? `"${b.words}" wasn't pressed: it reads like signing out` : undefined);
      if (why) {
        const said = clip(mask(why), 200);
        if (!entry.leftAlone.includes(said)) entry.leftAlone.push(said);
        continue;
      }
      // An unnamed control is left to the a11y scan: what it does can't be said.
      if (!b.name) continue;
      if (pageKey(p.url()) !== pageKey(here)) {
        const back = await p.goto(here, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null);
        if (!back) break;
        await p.evaluate(() => {
          const all = [...document.querySelectorAll('button, [role="button"], input[type="button"]')];
          for (const [i, el] of all.entries()) el.setAttribute("data-cm-explore", String(i));
        }).catch(() => {});
      }
      const el = p.locator(`[data-cm-explore="${b.i}"]`).first();
      if (!(await el.count().catch(() => 0))) continue;
      emit({ type: "working", n: step, words: `Pressing "${clip(mask(b.name), 40)}"`, at: rec.at() });
      // Watch the page for any change at all while it is pressed. Some presses change nothing in the
      // page and still do their job: a copy to the clipboard, a scroll ("Back to top"), print, a sound,
      // full screen, a setting kept in storage. Those calls are counted, so such a button is never "dead".
      await p.evaluate(() => {
        const w = window as unknown as { __cmMut?: number; __cmObs?: MutationObserver; __cmDid?: number; __cmWrapped?: boolean; __cmScroll?: string };
        w.__cmDid = 0;
        w.__cmScroll = `${window.scrollX},${window.scrollY}`;
        if (!w.__cmWrapped) {
          w.__cmWrapped = true;
          const count = <T extends object>(o: T | undefined, k: string, call = true) => {
            const f = o ? (o as Record<string, unknown>)[k] : undefined;
            if (typeof f !== "function") return;
            try {
              (o as Record<string, unknown>)[k] = function (this: unknown, ...a: unknown[]) {
                w.__cmDid = (w.__cmDid ?? 0) + 1;
                return call ? (f as (...x: unknown[]) => unknown).apply(this, a) : undefined;
              };
            } catch {
              // a read-only method: left as it is
            }
          };
          for (const k of ["scrollTo", "scrollBy", "scroll"]) count(window, k);
          for (const k of ["scrollIntoView", "scrollTo", "scrollBy", "requestFullscreen"]) count(Element.prototype, k);
          count(navigator.clipboard, "writeText");
          count(navigator.clipboard, "write");
          count(document, "execCommand");
          // print is counted, never opened: a print dialog would hold the page.
          count(window, "print", false);
          count(HTMLMediaElement.prototype, "play");
          for (const k of ["setItem", "removeItem"]) count(Storage.prototype, k);
        }
        w.__cmMut = 0;
        w.__cmObs?.disconnect();
        w.__cmObs = new MutationObserver((list) => {
          for (const m of list) if (!(m.type === "attributes" && m.attributeName === "data-cm-explore")) w.__cmMut = (w.__cmMut ?? 0) + 1;
        });
        w.__cmObs.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      }).catch(() => {});
      const focusBefore = await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? "").catch(() => "");
      Object.assign(probe, { on: true, requests: 0, dialogs: 0, choosers: 0, popups: 0 });
      const urlBefore = p.url();
      const heldBefore = writesHeld;
      held = [];
      const clicked = await el.click({ timeout: 2_000 }).then(() => true, () => false);
      await p.waitForTimeout(PRESS_WAIT_MS).catch(() => {});
      probe.on = false;
      const during = held;
      held = undefined;
      // A write we stopped makes its own errors: only a press that sent nothing has its errors kept.
      if (writesHeld === heldBefore) for (const f of during) keep(f);
      pressed++;
      if (!clicked) continue;
      const mutations = await p.evaluate(() => {
        const w = window as unknown as { __cmMut?: number; __cmObs?: MutationObserver; __cmDid?: number; __cmScroll?: string };
        w.__cmObs?.disconnect();
        const scrolled = w.__cmScroll !== `${window.scrollX},${window.scrollY}` ? 1 : 0;
        return (w.__cmMut ?? 0) + (w.__cmDid ?? 0) + scrolled;
      }).catch(() => -1);
      if (mutations === -1) continue; // the page went away: it did something
      const focusAfter = await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? "").catch(() => "");
      // Focus moving onto the button itself is what any click does: only a move elsewhere counts.
      const focusMoved = focusAfter !== focusBefore && !/data-cm-explore/.test(focusAfter);
      const nothing = mutations === 0 && p.url() === urlBefore && probe.requests === 0 && probe.dialogs === 0 && probe.choosers === 0 && probe.popups === 0 && !focusMoved;
      if (nothing) find("explore", `Dead button: "${clip(b.name, 60)}" on ${entry.path}`, { text: `Pressed "${clip(b.name, 80)}" on ${entry.path}: nothing changed on the page, no request was made, nothing opened (watched for ${PRESS_WAIT_MS} ms)`, url: entry.path });
    }
  }
}

/** A box an edge probe fills. */
export interface ProbeField {
  j: number;
  type: string;
  name: string;
  label: string;
  value: string;
  required: boolean;
  min?: string;
  max?: string;
  maxLength?: number;
}
interface ProbeFormShape {
  i: number;
  action: string;
  method: string;
  words: string;
  context: string;
  fields: ProbeField[];
  hidden: string;
  hasSecret: boolean;
  hasFile: boolean;
  hasCard: boolean;
}
/** A form an edge probe may send. */
export type ProbeForm = ProbeFormShape;

/** A form's identity across loads: where it sends, how, its boxes and its hidden values. */
const formKey = (f: Pick<ProbeForm, "action" | "method" | "fields" | "hidden" | "words">) => `${f.method} ${f.action} ${f.words} ${f.fields.map((x) => `${x.type}:${x.name}`).join(",")} ${f.hidden}`;

/**
 * Whether what a box shows back is what was typed, as a person reads it: the same letters, accents and
 * symbols, case and spacing aside, and a tag a site strips for safety ("<b>x</b>" kept as "x") aside.
 */
export function sameWords(shown: string, typed: string): boolean {
  const n = (s: string) => s.normalize("NFC").replace(/<\/?[a-z][^>]*>/gi, "").replace(/\s+/g, " ").trim().toLowerCase();
  return n(shown) === n(typed);
}

/** Edge value sets sent to one form, at most. */
export const EDGE_SETS_PER_FORM = 3;

/** A box that holds a count or an amount by its words ("qty", "Quantity", "Number of guests"). */
const COUNT_BOX = /\b(qty|quantity|quantities|amount|count|number of|units?|copies|guests|people|seats|tickets|items?)\b/i;

/**
 * The edge values sent to a form, one set per send, each with what it is: very long text into its text
 * boxes, a negative, zero and a decimal number into its number (or count) boxes, a long-past date into
 * its date boxes. Only sets the form has boxes for; boxes a set doesn't touch get sensible values.
 */
export function edgeValueSets(fields: readonly ProbeField[]): { label: string; values: Map<number, string>; negative?: true }[] {
  const out: { label: string; values: Map<number, string>; negative?: true }[] = [];
  const nums = fields.filter((f) => f.type === "number" || (/^(text|tel)$/.test(f.type) && COUNT_BOX.test(`${f.name} ${f.label}`)));
  const texts = fields.filter((f) => /^(text|textarea|search)$/.test(f.type) && !nums.includes(f) && !/e-?mail|phone|url|website/i.test(`${f.name} ${f.label}`));
  const dates = fields.filter((f) => f.type === "date");
  const set = (label: string, of: readonly ProbeField[], v: string, negative?: true) => {
    if (of.length) out.push({ label, values: new Map(of.map((f) => [f.j, v])), ...(negative ? { negative } : {}) });
  };
  set("a negative number (-1)", nums, "-1", true);
  set("a very long text (300 characters)", texts, `${"Long probe text ".repeat(19)}end`.slice(0, 300));
  set("zero", nums, "0");
  set("a decimal (1.5)", nums, "1.5");
  set("a long-past date (2000-01-01)", dates, "2000-01-01");
  return out;
}

/**
 * A quantity below zero the page shows after a send: a cell under a quantity heading, or a line like
 * "Qty: -1", that reads as a whole number under zero. A refund or a temperature is not a quantity.
 */
export function negativeQuantityShown(f: Pick<PageFacts, "tables" | "lines">): string | undefined {
  for (const t of f.tables) {
    const q = t.headers.findIndex((h) => /\b(qty|quantity|units?|count)\b/i.test(h));
    if (q < 0) continue;
    for (const r of t.rows) {
      const cell = (r[q] ?? "").replace(/[−–]/g, "-");
      const nums = cell.match(/(?<![\d.,])-?\d+(?![\d.,])/g) ?? [];
      if (nums.length === 1 && Number(nums[0]) < 0) return `${t.headers[q]}: ${r[q]} (row: ${r.join(" | ").slice(0, 120)})`;
    }
  }
  return f.lines.find((l) => l.length <= 160 && /\b(qty|quantity)\s*[:=x×]?\s*[-−]\s?\d+\b/i.test(l));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What each finding is called in the summary. */
function nounOf(f: ExploreFinding): string {
  if (f.kind === "http_error") return f.title.startsWith("Broken link") ? "broken link" : (f.evidence.status ?? 0) >= 500 ? "server error" : "failed request";
  if (f.kind === "console_error") return "console error";
  if (f.kind === "page_error") return "page error";
  if (f.kind === "a11y") return "accessibility issue";
  if (f.kind === "friction") return "friction note";
  if (f.kind === "explore") return f.title.startsWith("Dead button") ? "dead button" : f.title.startsWith("Minor: ") ? "minor problem" : "bug";
  return "failed step";
}

/** One plain paragraph: what was explored, what was found, and what was left alone. */
export function exploreSummary(r: Pick<ExploreRun, "pages" | "findings" | "ms" | "stoppedBecause" | "limits" | "blocked" | "writesHeld" | "offSiteStopped"> & { writesSent?: number }, hosts: string[]): string {
  const opened = r.pages.filter((p) => !p.failed && !p.stoppedOffSite).length;
  const counts = new Map<string, number>();
  for (const f of r.findings) counts.set(nounOf(f), (counts.get(nounOf(f)) ?? 0) + 1);
  const found = r.findings.length ? `found ${plural(r.findings.length, "problem")}: ${[...counts.entries()].map(([k, n]) => plural(n, k)).join(", ")}` : "found no problems it could measure";
  const why = r.blocked ? `It stopped at ${r.blocked}, which it never answers.` : r.stoppedBecause === "steps" ? `It stopped at its limit of ${r.limits.maxSteps} pages.` : r.stoppedBecause === "time" ? `It stopped at its limit of ${r.limits.maxMinutes} minutes.` : r.stoppedBecause === "fails_in_row" ? `It stopped after ${r.limits.maxFailsInRow} pages in a row failed to open.` : r.stoppedBecause === "stopped" ? "You stopped it." : "It ran out of new pages to open.";
  const alone = new Set(r.pages.flatMap((p) => p.leftAlone)).size;
  const safe = [`It stayed on ${hosts.join(", ")}`, alone ? `left ${plural(alone, "control")} alone that pay, post, send, delete or sign out` : "", r.writesHeld ? `stopped ${plural(r.writesHeld, "request")} a pressed button tried to send` : "", r.writesSent ? `let ${plural(r.writesSent, "request")} a pressed button made go to your own site` : "", r.offSiteStopped ? `stopped ${plural(r.offSiteStopped, "link")} that led off the site` : ""].filter(Boolean);
  return `Explored ${plural(opened, "page")} in ${Math.max(1, Math.round(r.ms / 1000))} s and ${found}. ${why} ${safe.join(", ")}.`;
}

/**
 * Findings as the app's data layer files them: one occurrence each, with its video time. Severity and
 * the dedupe key are the data layer's, from its fixed rule table.
 */
export function findingsToOccurrences(report: Pick<ExploreReport, "findings">, run: { runId: RunId; testId?: TestId; testName: string; at: string }): { kind: ExploreFinding["kind"]; title: string; occurrence: IssueOccurrence }[] {
  return report.findings.map((f) => ({
    kind: f.kind,
    title: f.title,
    occurrence: { runId: run.runId, ...(run.testId ? { testId: run.testId } : {}), testName: run.testName, step: f.step, videoAt: f.at, at: run.at, evidence: f.evidence },
  }));
}
