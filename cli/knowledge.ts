/**
 * "What the tester should know about this site", on disk: one plain Markdown file per project,
 * contextmachines/context.md, next to tests/ and runs/,
 * never under .auth/. The app's box and the terminal read and write the same file; `--context "<text>"`
 * adds to it for one run. Refused, never cut: over 4,000 characters, or anything that looks like a
 * password, key or token, or holds one of the project's stored values (notes.ts notesProblem).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostSlug } from "../packages/scanner/src/tester/cache.ts";
import { NOTES_MAX, NOTES_NAME, notesProblem, tidyNotes } from "../packages/scanner/src/tester/notes.ts";

export { NOTES_MAX, NOTES_NAME, notesProblem };

/** The file's name in the project's contextmachines folder. */
export const CONTEXT_FILE = "context.md";

/** Where a project's notes live: <out dir>/context.md (the out dir is ./contextmachines by default). */
export const contextPathFor = (outDir: string) => join(outDir, CONTEXT_FILE);

/** Said after a NOT SURE or BLOCKED run: the run's reason, then where to tell the tester. */
export const NOTES_NUDGE = "Tell the tester about this site";

/** The notes in the file (tidied), or "" when there is none. */
export function readContextFile(outDir: string): string {
  const file = contextPathFor(outDir);
  if (!existsSync(file)) return "";
  try {
    return tidyNotes(readFileSync(file, "utf8"));
  } catch {
    return "";
  }
}

/** The folder of per-site notes in the project's contextmachines folder: sites/<host>/context.md. */
export const SITES_DIR = "sites";

/** Where one site's own notes live: <out dir>/sites/<host>/context.md ("localhost:3000" is "localhost-3000"). */
export const hostNotesPathFor = (outDir: string, url: string) => join(outDir, SITES_DIR, hostSlug(url), CONTEXT_FILE);

/** A "## <host>" heading in context.md: a host name with a dot, a port, or localhost ("## shop.example.com"). */
const HOST_HEADING = /^##\s+(?:notes for\s+)?`?((?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?|localhost(?::\d+)?|[\d.]+:\d+)`?\s*:?\s*$/i;

/**
 * context.md split by site: the text before any "## <host>" heading is the project's own (for its saved
 * address), and each "## <host>" section is that host's alone. Other headings ("## Orders") stay in their section.
 */
export function notesSections(text: string): { general: string; hosts: Map<string, string> } {
  const hosts = new Map<string, string[]>();
  const general: string[] = [];
  let into = general;
  for (const line of text.split("\n")) {
    const m = HOST_HEADING.exec(line.trim());
    if (m) {
      const host = m[1]!.toLowerCase();
      if (!hosts.has(host)) hosts.set(host, []);
      into = hosts.get(host)!;
      continue;
    }
    into.push(line);
  }
  return { general: tidyNotes(general.join("\n")), hosts: new Map([...hosts].map(([h, l]) => [h, tidyNotes(l.join("\n"))])) };
}

/**
 * context.md's text as one site of the project gets it: the general part (the project's own addresses'),
 * and that site's "## <host>" section; no other host's section.
 */
export function notesTextFor(text: string, url: string): string {
  const { general, hosts } = notesSections(tidyNotes(text));
  const host = hostOf(url);
  const section = hosts.get(host) ?? hosts.get(host.replace(/:\d+$/, "")) ?? "";
  return [general, section].filter(Boolean).join("\n\n");
}

/** Where a run is, for its notes: its address, and the project's own addresses (contextmachines.config.json "url"). */
export interface NotesSite {
  url: string;
  /** The project's own saved addresses: the folder-wide notes (context.md before any "## <host>") are theirs. */
  home: readonly string[];
  /** A saved test of the project's own app (its identity), at home on any of its addresses. */
  homeByIdentity?: boolean;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
};

/** Whether `url` is one of the project's own addresses (same host, port included). */
export const atProjectHome = (url: string, home: readonly string[]) => Boolean(hostOf(url)) && home.some((h) => hostOf(h) === hostOf(url));

/**
 * The notes that belong to this site, and nothing of any other's: its own file (sites/<host>/context.md),
 * its "## <host>" section of context.md, and context.md's general part only when the site is one of the
 * project's own saved addresses (an old file, written before notes were kept per site, belongs to that
 * address). `skipped`: said once when context.md had notes this site doesn't get, with where its own go.
 */
export function notesForSite(outDir: string, site: NotesSite): { notes: string; skipped?: string } {
  const host = hostOf(site.url);
  let own = "";
  try {
    const file = hostNotesPathFor(outDir, site.url);
    if (existsSync(file)) own = tidyNotes(readFileSync(file, "utf8"));
  } catch {
    own = "";
  }
  const { general, hosts } = notesSections(readContextFile(outDir));
  const hostname = host.replace(/:\d+$/, "");
  const section = hosts.get(host) ?? (host === hostname ? undefined : hosts.get(hostname)) ?? "";
  const home = site.homeByIdentity || atProjectHome(site.url, site.home);
  const notes = [home ? general : "", section, own].filter(Boolean).join("\n\n");
  if (home || !general) return { notes };
  const whose = site.home.length ? `they're for ${[...new Set(site.home.map(hostOf).filter(Boolean))].join(", ")}` : "the project has no saved address they belong to";
  return { notes, skipped: `Your notes in ${contextPathFor(outDir)} weren't used for ${host}: ${whose}. Notes for ${host} go in ${hostNotesPathFor(outDir, site.url)}.` };
}

/**
 * Where a rule for this site goes: context.md at the project's own address (its general part is that
 * address's), else the site's own file (sites/<host>/context.md), since context.md's general part isn't read there.
 */
export const notesPathForSite = (outDir: string, site: NotesSite) => (site.homeByIdentity || atProjectHome(site.url, site.home) ? contextPathFor(outDir) : hostNotesPathFor(outDir, site.url));

/**
 * The notes for a run: the file's, then `extra` (--context) after them. Refused with why when too long
 * or holding a secret (`values`: the project's own stored values, never shown). With `site`, only the notes
 * that belong to that site (notesForSite): one site's notes never reach another site's run.
 */
export function siteNotesFor(outDir: string, extra?: string, values: readonly string[] = [], site?: NotesSite): { notes?: string; problem?: string; skipped?: string } {
  const scoped = site ? notesForSite(outDir, site) : { notes: readContextFile(outDir) };
  const notes = [scoped.notes, tidyNotes(extra)].filter(Boolean).join("\n\n");
  const skipped = "skipped" in scoped && scoped.skipped ? { skipped: scoped.skipped } : {};
  if (!notes) return skipped;
  const problem = notesProblem(notes, values);
  const where = site && existsSync(hostNotesPathFor(outDir, site.url)) ? `${contextPathFor(outDir)} or ${hostNotesPathFor(outDir, site.url)}` : contextPathFor(outDir);
  if (problem) return { problem: extra ? `${problem} (${where} and --context together)` : `${problem} (${where})` };
  return { notes, ...skipped };
}

/**
 * Saves notes for one site only, in its own file (sites/<host>/context.md): where notes the tester writes
 * itself go, so they never reach another site's run. Refused, never cut, as writeContextFile.
 */
export function writeHostNotes(outDir: string, url: string, text: string, values: readonly string[] = []): string {
  const t = tidyNotes(text);
  const file = hostNotesPathFor(outDir, url);
  if (!t) {
    rmSync(file, { force: true });
    return "";
  }
  const problem = notesProblem(t, values);
  if (problem) throw new Error(problem);
  mkdirSync(join(outDir, SITES_DIR, hostSlug(url)), { recursive: true });
  writeFileSync(file, `${t}\n`);
  return t;
}

/**
 * The stored secrets the notes are checked against besides --var values: the signing-in account's own
 * password and authenticator secret (from wherever they are kept: the Keychain, an env var), and every
 * configured account's password held in an env var. Never shown, never a code made when typed.
 */
export function accountSecrets(o: { use?: { resolver: { names(): string[]; get(name: string): string | undefined } }; accounts?: Iterable<{ password?: unknown; totp?: unknown }>; env?: NodeJS.ProcessEnv } = {}): string[] {
  const env = o.env ?? process.env;
  const out: string[] = [];
  if (o.use) for (const n of o.use.resolver.names()) if (/\.(password|totp)$/.test(n)) {
    try {
      const v = o.use.resolver.get(n);
      if (v) out.push(v);
    } catch {
      /* a value that can't be read now isn't one the notes can hold */
    }
  }
  for (const a of o.accounts ?? []) for (const ref of [a.password, a.totp]) {
    if (typeof ref === "string") out.push(ref);
    const name = ref && typeof ref === "object" && "env" in ref ? (ref as { env?: unknown }).env : undefined;
    const v = typeof name === "string" ? env[name] : undefined;
    if (v) out.push(v);
  }
  return out;
}

/** Saves the notes (an empty text removes the file). Throws with a person's words when they can't be saved. */
export function writeContextFile(outDir: string, text: string, values: readonly string[] = []): string {
  const t = tidyNotes(text);
  const file = contextPathFor(outDir);
  if (!t) {
    rmSync(file, { force: true });
    return "";
  }
  const problem = notesProblem(t, values);
  if (problem) throw new Error(problem);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(file, `${t}\n`);
  return t;
}

/** A reason no note about the site could have helped: it didn't load, ran out of time, or the AI failed. */
const NOT_A_RULE = /didn't load|did not load|chrome-error|\bnet::|ERR_[A-Z_]{3,}|error page|couldn't be opened|nothing is answering|wasn't found|didn't answer in time|timed? ?out|ran out of time|out of time|time limit|minutes? (?:limit|ran out)|took too long|no network|certificate|the AI (?:couldn't|didn't answer|gave no|failed|said nothing|returned)|AI's answer|answered 5\d\d|\b5\d\d\b.*(?:error|answer)|max(?:imum)? actions|--max-actions|loop guard/i;

/** A reason where a rule of the site may be what stopped it: the page refused, asked for, required or said something. */
const SITE_RULE = /refus|reject|not allowed|isn't allowed|wasn't allowed|required|requires|needs?\b|must\b|invalid|isn't valid|not valid|wasn't accepted|didn't accept|won't|can't be|cannot be|couldn't be saved|wasn't saved|nothing was saved|didn't save|error message|said|says|showed? (?:an?|the) (?:error|warning|message)|warn|only (?:allows|accepts)|at least|at most|too (?:long|short|many|few)|already (?:exists|taken|used)|disabled|greyed|no option|stuck|SEED_DATA_MISSING|didn't finish|didn't work/i;

/** A reason as the nudge quotes it: no code in front, quotes made single, cut at a sentence's end (never mid-word). */
function quoted(reason: string, max = 180): string {
  const t = reason.replace(/\s+/g, " ").trim().replace(/^[A-Z][A-Z_]+:\s*/, "").replace(/"/g, "'");
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (end > 40) return cut.slice(0, end + 1);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > 40 ? space : max)}…`;
}

/**
 * The nudge after a run that didn't pass: where the notes go, and its reason quoted. A SEED_DATA_MISSING
 * says first that the site needs the thing added (notes can't make one), then that the notes can name one
 * that exists. Nothing for a pass or a FAIL, a bot check, a sign-in code or a stop.
 */
export function notesNudge(result: { verdict: string; steps: { verdict: string; reason?: string }[] }, where: string): string | undefined {
  if (result.verdict !== "not_sure" && result.verdict !== "blocked") return undefined;
  const reason = result.steps.find((s) => s.verdict !== "passed" && s.verdict !== "skipped")?.reason ?? "";
  // A bot check, a sign-in code, a stop by the person: notes can't help those.
  if (/\b(bot check|captcha|CODE_|SMS_|AUTH_|SESSION|stopped by you|DEVICE_CHECK|BOT_CHECK)/i.test(reason)) return undefined;
  // Nor a site that refused the test browser at its first page with a block page (botwall.ts blockPageWords).
  if (/\brefused the test browser\b|\bACCESS_TOKEN_REQUIRED\b/.test(reason)) return undefined;
  // Nor a page that didn't load, a timeout, the browser's error page, or the AI that couldn't answer: no rule of the site did that.
  if (NOT_A_RULE.test(reason)) return undefined;
  if (/^SEED_DATA_MISSING\b/.test(reason)) return `${NOTES_NUDGE}: the site had nothing the form could use, so add it on the site first (the line above says what); if it has one already, name it in ${where}, in plain words, and run it again.`;
  // Only where a rule of the site plausibly stopped it: the page refused, asked for, or said something.
  if (!SITE_RULE.test(reason)) return undefined;
  const why = quoted(reason);
  return `${NOTES_NUDGE}: if it got stuck on a rule of your site${why ? ` (${why})` : ""}, write the rule in ${where}, in plain words, and run it again.`;
}
