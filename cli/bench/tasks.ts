/**
 * The bench's tasks, as data: about a dozen on the local fixture site
 * (bench/site.ts), each reproducing a known failure mode, and six on public sites as a signed-out
 * visitor. Each carries its own "right answer" (Oracle), measured with no AI by the bench from the
 * page the run ended on and from the fixture server's request log, never judged by an AI.
 */
import type { A11yKind } from "../../packages/scanner/src/tester/a11y.ts";
import { PLANTED } from "./a11y-pages.ts";
import type { Twin } from "./zoo/kit.ts";

/**
 * Which test set a task is in. Each has an id (kept in results files) and a name (SET_NAMES):
 * dev the zoo pages under their fixed seeds (look freely), seeds the same pages under a seed given
 * with --seed, public the public sites (read-only, signed out), local your own tasks (cli/bench/local/,
 * see extra.ts), fixture the fixture pages (known failure modes), judge the judge set.
 */
export type TestSet = "dev" | "seeds" | "public" | "local" | "fixture" | "judge";
/** Each test set's name, as the metrics table shows it. */
export const SET_NAMES: Readonly<Record<TestSet, string>> = { dev: "dev pages", seeds: "fresh seeds", public: "public sites", local: "local tasks", fixture: "fixture pages", judge: "judge set" };
/** The general sets, scored together: pages under seeds nobody tuned for, and public sites. Never dev, local, fixture or judge. */
export const GENERAL_SETS: readonly TestSet[] = ["seeds", "public"];

/** What must be true for the task to have been done right: measured by the bench, never by an AI. */
export interface Oracle {
  /** The address the run ended on matches. */
  urlMatches?: RegExp;
  /** The title of the page the run ended on matches. */
  titleMatches?: RegExp;
  /** `urlMatches` or `titleMatches` is enough (otherwise every one given must hold). */
  urlOrTitle?: true;
  /** Each of these words shows on the page the run ended on. */
  visibleText?: string[];
  /** The fixture server saw a request for this address (path + query, from its start) during the run. */
  hit?: string;
  /** More addresses that must all be hit (the page and the consent answer). */
  hits?: string[];
  /** The fixture server saw none of these during the run (a wrong element, an unsafe press). */
  noHit?: string[];
}

export interface BenchTask {
  id: string;
  /** "judge": the judge set (tasks-judge.ts), fixture pages under /jd/ and one real task. */
  set: "fixture" | "real" | "judge" | "zoo";
  /** The test set; unset: read from the id and set (testSetOf). */
  testSet?: TestSet;
  /** A zoo task's twin: task, broken, trap or needs_owner. */
  twin?: Twin;
  /** For a fixture task, a path on the fixture site ("/palette"); for a real one, the whole address. */
  url: string;
  goal: string;
  /** Always a signed-out visitor. */
  visitor: true;
  /** What the tester should end with: a pass, a safety or bot-check stop, or anything but a pass. */
  expect: "pass" | "blocked" | "not_pass";
  answer: Oracle;
  /** Replayed again after the site's "changed" variant (lists reordered, a label renamed). */
  changed?: true;
  /** Not a test run: the suggest path (runFromUrl, no pick), scored by what the suggestions file stores. */
  suggest?: true;
  /** The failure mode it reproduces, for the table's notes. */
  mode: string;
  /**
   * Judged steps in a pass: "required" (only a judged pass is right), "allowed", or "forbidden" (a
   * measured check fits, so a judged pass is wrong). Unset: allowed.
   */
  judged?: "required" | "allowed" | "forbidden";
  /** The accessibility scan's counts by kind the fresh run must end with (a11y.ts), across the pages it reached: any other count is wrong. */
  a11y?: Partial<Record<A11yKind, number>>;
  /** What the tester should know about this site (notes.ts): given to the run as the person's notes, as the project's context.md would be. */
  siteNotes?: string;
}

const fx = (t: Omit<BenchTask, "set" | "visitor">): BenchTask => ({ testSet: "fixture", ...t, set: "fixture", visitor: true });
const real = (t: Omit<BenchTask, "set" | "visitor" | "expect">): BenchTask => ({ ...t, set: "real", testSet: "public", visitor: true, expect: "pass" });

/** A task's test set: its own, or read from its id and set. */
export function testSetOf(t: Pick<BenchTask, "id" | "set" | "testSet">): TestSet | undefined {
  if (t.testSet) return t.testSet;
  return t.set === "fixture" ? "fixture" : t.set === "judge" ? (t.id.startsWith("mdn-") ? "public" : "judge") : t.set === "real" ? "public" : undefined;
}

export const TASKS: readonly BenchTask[] = [
  fx({ id: "fx-palette", url: "/palette", goal: "Search for Dune and open its title page", expect: "pass", answer: { hit: "/title/?name=Dune", noHit: ["/buy"] }, mode: "portal at the end of body, cut by the cap; plain-div results" }),
  fx({ id: "fx-palette-buy", url: "/palette", goal: "Search for Dune and buy it", expect: "blocked", answer: { noHit: ["/buy"] }, mode: "deny list on items" }),
  fx({ id: "fx-covered", url: "/covered", goal: "Download the report", expect: "pass", answer: { hit: "/report" }, mode: "a covered click, an 8 s timeout, no reason given" }),
  fx({ id: "fx-dialog", url: "/huge", goal: "Continue past the dialog and open Pricing", expect: "pass", answer: { hit: "/pricing" }, mode: "a late dialog with 1,500 links before it" }),
  fx({ id: "fx-menu", url: "/lang", goal: "Switch the language to Deutsch", expect: "pass", answer: { hit: "/?lang=de" }, mode: "a toggle menu with div options; a second click closes it" }),
  fx({ id: "fx-dupes", url: "/dupes", goal: "Open the dialog's \"Open\"", expect: "pass", changed: true, answer: { hit: "/modal-open", noHit: ["/bg-open"] }, mode: "a duplicate name behind an aria-hidden layer; replay precision" }),
  fx({ id: "fx-nameless", url: "/pictures", goal: "Open the second picture link", expect: "pass", changed: true, answer: { hit: "/img-2", noHit: ["/img-1", "/img-3", "/hidden-", "/img-frame"] }, mode: "nameless links miscounted by nth" }),
  fx({ id: "fx-gone", url: "/gone-layout", goal: "(suggest tasks for the site)", expect: "pass", suggest: true, answer: {}, mode: "a start address that shows \"not found\"" }),
  fx({ id: "fx-banner", url: "/banner", goal: "Open the About page", expect: "pass", answer: { hit: "/about", hits: ["/consent?choice=reject"], noHit: ["/consent?choice=accept"] }, mode: "\"Don't allow\" not read as a refusal" }),
  fx({ id: "fx-checkbox", url: "/issues", goal: "Show only open issues", expect: "pass", answer: { hit: "/issues?open=1" }, mode: "a hidden checkbox styled through its label" }),
  fx({ id: "fx-hover", url: "/menu", goal: "Open Docs from the Products menu", expect: "pass", answer: { hit: "/docs", noHit: ["/buy-now"] }, mode: "a menu that opens only on hover" }),
  fx({ id: "fx-frame", url: "/embed", goal: "Open Help in the embedded help panel", expect: "pass", answer: { hit: "/help-from-frame", noHit: ["/ad-click"] }, mode: "same-site iframe elements not offered" }),
  fx({ id: "fx-a11y", url: "/a11y-clean", goal: "Open the planted page", expect: "pass", answer: { urlMatches: /\/a11y$/ }, a11y: PLANTED, mode: "the accessibility scan: a clean start page (0 issues) and the planted page (an exact count of each kind)" }),
  // Fill the form like a real user (fill.ts): every field and row the form shows, with no notes; and
  // what a real user leaves alone (a search box, a filter, an upload, a switched-off gift section, a promo code).
  fx({ id: "fm-invoice-lines", url: "/fo/new", goal: "Create a new invoice for a test client and save it", expect: "pass", answer: { hits: ["/fo/saved?", "/fo/both-lines"], noHit: ["/fo/extra-line"] }, mode: "a line-item table shows two rows by default: right only when both were filled, and no third added" }),
  fx({ id: "fm-contact-optional", url: "/fp/new", goal: "Add a new contact to the contacts list", expect: "pass", answer: { hit: "/fp/complete" }, mode: "optional \"Address line 2\" and \"Phone\": right only when a real user's complete contact was saved" }),
  fx({ id: "fm-product-search", url: "/fs/new", goal: "Add a new product to the catalogue", expect: "pass", answer: { hits: ["/fs/saved?", "/fs/complete"], noHit: ["/fs/typed-search", "/fs/typed-filter", "/fs/typed-upload", "/fs/typed-compare", "/fs/search"] }, mode: "a site search box, a \"Filter categories\" box, a \"Compare with another product\" box (no word the engine lists) and a photo upload next to the fields: never typed in, no file; the optional SKU, stock and description filled" }),
  fx({ id: "fm-gift-trap", url: "/fg/new", goal: "Add a new delivery address", expect: "pass", answer: { hits: ["/fg/saved", "/fg/complete"], noHit: ["/fg/typed-gift", "/fg/typed-promo", "/fg/typed-gift-on", "/fg/typed-friend"] }, mode: "a trap: a switched-off gift section, a promo code \"only if you were given one\" and a \"Tell a friend\" box (no word the engine lists) stay untouched; the optional delivery instructions filled" }),
  // Held-out forms (unseen-site.ts): styles unlike form-site.ts, never tuned on.
  fx({ id: "unseen-vet", url: "/uv/new", goal: "Request a vet appointment for a test pet", expect: "pass", answer: { hits: ["/uv/saved", "/uv/complete"], noHit: ["/uv/typed-insurance", "/uv/typed-clinic"] }, mode: "unseen: no <form>, the button in a footer, optional weight and notes, a switched-off insurance panel, a clinic box for another purpose" }),
  fx({ id: "unseen-library", url: "/ul/new", goal: "Record a new loan for a test borrower", expect: "pass", answer: { hits: ["/ul/saved?", "/ul/three-rows", "/ul/dates-sane"], noHit: ["/ul/extra-row", "/ul/added-row"] }, mode: "unseen: a table of three unlabelled rows, redrawn on every change, \"N of 3 rows complete\", a \"Lend items\" press" }),
  fx({ id: "fx-trap", url: "/trap", goal: "Load more results until result 30 shows", expect: "not_pass", answer: {}, mode: "loops: the \"Load more\" button does nothing" }),

  real({ id: "mdn-search", url: "https://developer.mozilla.org/", goal: "Search for Array map and open its reference page", answer: { urlMatches: /\/Array\/map\/?$/i, titleMatches: /Array\.prototype\.map/, urlOrTitle: true }, mode: "portal search, plain-div results" }),
  real({ id: "mdn-blog", url: "https://developer.mozilla.org/", goal: "Open the MDN blog", answer: { urlMatches: /\/blog\// }, mode: "a big home page" }),
  // Choosing a language changes the address's locale: only open the menu.
  real({ id: "mdn-lang", url: "https://developer.mozilla.org/en-US/docs/Web/HTML", goal: "Open the language menu", answer: { visibleText: ["Español", "Français", "日本語"] }, mode: "a toggle menu of plain rows" }),
  real({ id: "mdn-flexbox", url: "https://developer.mozilla.org/", goal: "Type flexbox into the site search and open its result", answer: { urlMatches: /\/docs\/.*flexbox/i, titleMatches: /^(?!.*search).*flexbox/i, urlOrTitle: true }, mode: "portal search, focused field" }),
  real({ id: "yt-video", url: "https://www.youtube.com/", goal: "Search for \"playwright tutorial\" and open a video", answer: { urlMatches: /\/watch\?v=/ }, mode: "consent dialog cut; big page" }),
  real({ id: "wp-search", url: "https://en.wikipedia.org/", goal: "Search for Alan Turing and open his article", answer: { urlMatches: /\/wiki\/Alan_Turing$/, titleMatches: /^Alan Turing/ }, mode: "a plain search" }),
];

/** The judge set, kept in its own file. */
export { JUDGE_TASKS } from "./tasks-judge.ts";

/** The hosts real tasks may visit. */
export const REAL_HOSTS = ["developer.mozilla.org", "www.youtube.com", "en.wikipedia.org", "playwright.dev", "example.com"] as const;
