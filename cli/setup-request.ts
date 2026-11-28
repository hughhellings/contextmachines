/**
 * Test data set up through the app's own server (project tools such as seed_expenses, reset_expenses):
 * a Before or After step that is one HTTP request (method, path, JSON body) instead of words for the
 * tester to do through the page. A step is a request when
 *   - its words are one, written out: `POST /api/seed {"count":2}`, or
 *   - its words name tools the person's own project file declares (contextmachines.config.json "tools"),
 *   - or a goal's leading clauses say so ("reset all expenses, seed exactly 2 expenses, then …"),
 *     matched against those tools, or (on a local host only) against the endpoints the site documents
 *     itself (an OpenAPI file it serves).
 * Always the test URL's own origin. On any host but a local or test one (localShopHost) only a request
 * the project file declares. The log says the method, path and status, never the body.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { localShopHost, primeLocalHost } from "../packages/scanner/src/tester/act.ts";
import { CONFIG_FILE } from "./init.ts";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";

export type SetupMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export const SETUP_METHODS: readonly SetupMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/** One request to the app's own server. `declared`: the person's own project file declares it. */
export interface SetupRequest {
  method: SetupMethod;
  path: string;
  body?: unknown;
  declared?: boolean;
}

/** A named request the project declares (or the site documents): its body may hold "{name}" slots. */
export interface ProjectTool {
  name: string;
  method: SetupMethod;
  path: string;
  description?: string;
  body?: unknown;
  /** From the project file (true) or the site's own API document (false). */
  declared: boolean;
  /** The one site (an origin, like http://127.0.0.1:4310) a declared tool is for: one config may serve several apps. */
  site?: string;
}

export interface SetupRequestOutcome {
  ok: boolean;
  status?: number;
  /** "POST /api/seed → 200": what the log says (never the body). */
  line: string;
  why?: string;
}

const METHOD = new RegExp(`^(${SETUP_METHODS.join("|")})$`, "i");

/** A Before/After written as one request: `POST /api/seed {"count":2}`. Anything else isn't one. */
export function parseRequestWords(words: string): SetupRequest | undefined {
  const m = /^\s*(GET|POST|PUT|PATCH|DELETE)\s+(\/(?!\/)\S*)(?:\s+([\s\S]+?))?\s*$/i.exec(words);
  if (!m) return undefined;
  const out: SetupRequest = { method: m[1]!.toUpperCase() as SetupMethod, path: m[2]! };
  if (m[3] !== undefined) {
    try {
      out.body = JSON.parse(m[3]);
    } catch {
      return undefined;
    }
  }
  return out;
}

/** The request as words again (for the saved test and the list): body included, as the person wrote it. */
export const requestWords = (r: SetupRequest) => `${r.method} ${r.path}${r.body === undefined ? "" : ` ${JSON.stringify(r.body)}`}`;

/** The project file's declared tools (contextmachines.config.json "tools"); bad entries are left out. */
export function toolsFromConfig(raw: unknown): ProjectTool[] {
  if (!Array.isArray(raw)) return [];
  const out: ProjectTool[] = [];
  for (const t of raw.slice(0, 50)) {
    if (!t || typeof t !== "object") continue;
    const { name, method, path, description, body, site } = t as Record<string, unknown>;
    if (typeof name !== "string" || !/^[A-Za-z][\w-]{0,63}$/.test(name)) continue;
    if (typeof method !== "string" || !METHOD.test(method)) continue;
    if (typeof path !== "string" || !/^\/(?!\/)/.test(path)) continue;
    // A tool for one site ("site": "http://127.0.0.1:4310"): a site that isn't an address leaves the tool out, never for every site.
    let origin: string | undefined;
    if (site !== undefined) {
      try {
        origin = typeof site === "string" && /^https?:\/\//i.test(site) ? new URL(site).origin : undefined;
      } catch {
        origin = undefined;
      }
      if (!origin) continue;
    }
    out.push({ name, method: method.toUpperCase() as SetupMethod, path, ...(typeof description === "string" ? { description: description.slice(0, 300) } : {}), ...(body !== undefined ? { body } : {}), declared: true, ...(origin ? { site: origin } : {}) });
  }
  return out;
}

/** The tools that apply to a test on `url`: those for every site, and those whose "site" is its origin. */
export function toolsForUrl(tools: readonly ProjectTool[], url: string | undefined): ProjectTool[] {
  let origin: string | undefined;
  try {
    origin = url ? new URL(url).origin : undefined;
  } catch {
    origin = undefined;
  }
  return tools.filter((t) => !t.site || t.site === origin);
}

/** The tools the project file in `dir` declares; none when there's no file or it can't be read. */
export function readProjectTools(dir: string = process.cwd(), url?: string): ProjectTool[] {
  try {
    const tools = toolsFromConfig((JSON.parse(readFileSync(join(dir, CONFIG_FILE), "utf8")) as { tools?: unknown }).tools);
    return url === undefined ? tools : toolsForUrl(tools, url);
  } catch {
    return [];
  }
}

/** The endpoints an OpenAPI document lists, as tools (not declared): fixed paths only, numbers in a JSON body as slots. */
export function toolsFromOpenApi(doc: unknown): ProjectTool[] {
  const paths = (doc as { paths?: unknown } | null)?.paths;
  if (!paths || typeof paths !== "object") return [];
  const out: ProjectTool[] = [];
  for (const [path, ops] of Object.entries(paths as Record<string, unknown>)) {
    if (!/^\/(?!\/)[^{}\s]*$/.test(path) || !ops || typeof ops !== "object") continue;
    for (const [m, op] of Object.entries(ops as Record<string, unknown>)) {
      if (!METHOD.test(m) || !op || typeof op !== "object") continue;
      const o = op as { operationId?: unknown; summary?: unknown; description?: unknown; requestBody?: { content?: Record<string, { schema?: { properties?: Record<string, { type?: string }> } }> } };
      const name = typeof o.operationId === "string" ? o.operationId : typeof o.summary === "string" ? o.summary : "";
      if (!name.trim()) continue;
      const props = o.requestBody?.content?.["application/json"]?.schema?.properties ?? {};
      const slots = Object.entries(props).filter(([, p]) => p?.type === "integer" || p?.type === "number").map(([k]) => k);
      const description = [o.summary, o.description].filter((s): s is string => typeof s === "string").join(" ").slice(0, 300);
      out.push({ name: name.slice(0, 64), method: m.toUpperCase() as SetupMethod, path, ...(description ? { description } : {}), ...(slots.length ? { body: Object.fromEntries(slots.map((k) => [k, `{${k}}`])) } : {}), declared: false });
    }
  }
  return out.slice(0, 100);
}

/** Where a site documents its own API. */
export const API_DOC_PATHS = ["/openapi.json", "/api/openapi.json", "/swagger.json", "/.well-known/openapi.json"];

/** The endpoints a local site documents itself (never fetched on any other host). */
export async function documentedTools(testUrl: string, fetcher: typeof fetch = fetch): Promise<ProjectTool[]> {
  if (!(await primeLocalHost(testUrl))) return [];
  const origin = new URL(testUrl).origin;
  for (const p of API_DOC_PATHS) {
    try {
      const res = await fetcher(origin + p, { redirect: "manual", signal: AbortSignal.timeout(3000) });
      if (!res.ok || !/json/i.test(res.headers.get("content-type") ?? "")) continue;
      const tools = toolsFromOpenApi(await res.json());
      if (tools.length) return tools;
    } catch {
      // not there: the next place
    }
  }
  return [];
}

/** The verbs that make test data, not the flow under test: only these leading clauses are setup. */
const SETUP_VERB = /\b(seed|seeds|seeded|reset|resets|clear|clears|wipe|wipes|empty|empties|populate|populates|prepare|prepares|preload|truncate|purge)\b/i;
/** A clause that says it goes through the API, or names the tool exactly: setup whatever its verb. */
const VIA_API = /\b(?:via|through|using|with|by)\s+(?:the\s+)?(?:test\s+|app'?s?\s+|project'?s?\s+)?(?:api|endpoint|tool)\b/i;
/** Clearing verbs, and making ones: a goal that only clears and then checks is testing the clearing. */
const CLEARING = /\b(reset|resets|clear|clears|wipe|wipes|empty|empties|truncate|purge)\b/i;
const SEEDING = /\b(seed|seeds|seeded|populate|populates|preload|add|create|make)\b/i;
/** The rest of a goal that only looks (no step of its own to do). */
const CHECK_ONLY = /^(?:and\s+)?(?:check|verify|confirm|see|expect|assert|make sure|ensure)\b(?![^,;]*(?:,|;|\bthen\b))/i;
const STOP = new Set(["the", "a", "an", "all", "every", "of", "to", "api", "test", "via", "and"]);
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, an: 1 };

const stem = (w: string) => w.toLowerCase().replace(/ies$/, "y").replace(/s$/, "").replace(/e$/, "");
const wordsOf = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
const nameTokens = (name: string) => wordsOf(name).map((w) => w.toLowerCase()).filter((w) => !STOP.has(w)).map(stem);

/** A goal's clauses, split on commas, semicolons and "then" outside quotes, each with where it starts. */
export function clausesOf(goal: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let start = 0;
  let quote = "";
  const push = (end: number, next: number) => {
    const raw = goal.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    if (raw.trim()) out.push({ text: raw.trim(), at: start + lead });
    start = next;
  };
  for (let i = 0; i < goal.length; i++) {
    const ch = goal[i]!;
    if (quote) {
      if (ch === quote || (quote === "“" && ch === "”")) quote = "";
      continue;
    }
    if (ch === '"' || ch === "“" || (ch === "'" && !/\w/.test(goal[i - 1] ?? ""))) {
      quote = ch;
      continue;
    }
    if (ch === "," || ch === ";") {
      const after = /^\s*(?:and\s+)?(?:then\s+)?/i.exec(goal.slice(i + 1))![0].length;
      push(i, i + 1 + after);
      i += after;
      continue;
    }
    const then = /^\s+(?:and\s+)?then\s+/i.exec(goal.slice(i));
    if (then && /\s/.test(ch)) {
      push(i, i + then[0].length);
      i += then[0].length - 1;
    }
  }
  push(goal.length, goal.length);
  return out;
}

/** The numbers a clause says, in order ("exactly 2", "four"). */
const numbersOf = (clause: string) => wordsOf(clause).flatMap((w) => (/^\d{1,6}$/.test(w) ? [Number(w)] : w.toLowerCase() in NUMBER_WORDS && !/^an?$/i.test(w) ? [NUMBER_WORDS[w.toLowerCase()]!] : []));

/** A tool's body with its "{slot}" values filled from the clause's numbers, or undefined when one can't be. */
function fillBody(body: unknown, numbers: number[]): { body?: unknown; ok: boolean } {
  if (body === undefined) return { ok: true };
  const slots: string[] = [];
  const text = JSON.stringify(body);
  for (const m of text.matchAll(/"\{([A-Za-z_]\w*)\}"|\{([A-Za-z_]\w*)\}/g)) slots.push(m[1] ?? m[2]!);
  const names = [...new Set(slots)];
  if (!names.length) return { body, ok: true };
  if (names.length !== numbers.length) return { ok: false };
  let filled = text;
  names.forEach((n, i) => {
    filled = filled.split(`"{${n}}"`).join(String(numbers[i])).split(`{${n}}`).join(String(numbers[i]));
  });
  try {
    return { body: JSON.parse(filled), ok: true };
  } catch {
    return { ok: false };
  }
}

/** The one tool a clause asks for: every word of its name is in the clause (or the clause names it exactly). */
export function toolForClause(clause: string, tools: readonly ProjectTool[]): SetupRequest | undefined {
  const said = new Set(wordsOf(clause).map(stem));
  const viaApi = VIA_API.test(clause);
  // Named exactly: only a name of two words or more ("reset_expenses"); a one-word name ("reset") is just a word.
  const exact = tools.filter((t) => nameTokens(t.name).length >= 2 && new RegExp(`(?:^|[^\\w-])${t.name.replace(/[-]/g, "\\-")}(?:$|[^\\w-])`).test(clause));
  const setupish = SETUP_VERB.test(clause) || viaApi;
  const fits = exact.length ? exact : setupish ? tools.filter((t) => {
    const want = nameTokens(t.name);
    // An endpoint the site only documents (not the person's declaration), or a one-word name, needs "via the API".
    if ((!t.declared || want.length < 2) && !viaApi) return false;
    return want.length > 0 && want.every((w) => said.has(w));
  }) : [];
  // The most specific name wins ("reset_expenses" over "reset"); two equally good ones is no answer.
  const best = [...fits].sort((a, b) => nameTokens(b.name).length - nameTokens(a.name).length);
  if (!best.length || (best[1] && nameTokens(best[1].name).length === nameTokens(best[0]!.name).length && !exact.length)) return undefined;
  const tool = best[0]!;
  const filled = fillBody(tool.body, numbersOf(clause.replace(new RegExp(tool.name, "g"), " ")));
  if (!filled.ok) return undefined;
  return { method: tool.method, path: tool.path, ...(filled.body !== undefined ? { body: filled.body } : {}), declared: tool.declared };
}

/**
 * The goal's leading setup clauses as requests, and the rest of the goal (in its own words) for the tester.
 * Nothing when the first clause isn't one, or nothing would be left to test through the page.
 */
export function goalSetupRequests(goal: string, tools: readonly ProjectTool[]): { requests: { words: string; request: SetupRequest }[]; rest: string } | undefined {
  if (!tools.length) return undefined;
  const clauses = clausesOf(goal);
  const requests: { words: string; request: SetupRequest }[] = [];
  for (const c of clauses) {
    const request = toolForClause(c.text, tools);
    if (!request) break;
    requests.push({ words: c.text, request });
  }
  if (!requests.length || requests.length === clauses.length) return undefined;
  const rest = goal.slice(clauses[requests.length]!.at).trim();
  // "clear the cart, then check it's empty": the clearing is what's tested, not setup (unless it says via the API).
  if (CHECK_ONLY.test(rest) && requests.every((r) => CLEARING.test(r.words) && !SEEDING.test(r.words) && !VIA_API.test(r.words))) return undefined;
  return rest ? { requests, rest } : undefined;
}

/** Whether a goal starts with words that might be setup through the API (worth looking for documented endpoints). */
export const mightSetUp = (goal: string) => Boolean(clausesOf(goal)[0] && (SETUP_VERB.test(clausesOf(goal)[0]!.text) || VIA_API.test(clausesOf(goal)[0]!.text)));

/** Why this request may not be sent from this test, or undefined when it may. */
export function requestRefusal(testUrl: string, r: SetupRequest): string | undefined {
  let base: URL;
  try {
    base = new URL(testUrl);
  } catch {
    return "the test's address isn't one";
  }
  if (!/^\/(?!\/)/.test(r.path)) return `${r.method} ${r.path}: a setup request is a path on the test's own site (starting with /)`;
  let to: URL;
  try {
    to = new URL(r.path, base.origin);
  } catch {
    return `${r.method} ${r.path} isn't a path`;
  }
  if (to.origin !== base.origin) return `${r.method} ${r.path} leaves ${base.host}: a setup request goes only to the test's own site`;
  if (!localShopHost(testUrl) && !r.declared) return `${r.method} ${to.pathname}: on ${base.host} (not a local or test host) a setup request is sent only when your project file (${CONFIG_FILE} "tools") declares it`;
  return undefined;
}

/**
 * A write (anything but GET) sent to a host that isn't local or a test one: only ever a request the
 * project file declares (requestRefusal), and the log says so, with the host, every time it's sent.
 */
export function offsiteWrite(testUrl: string, r: SetupRequest): string {
  if (r.method === "GET" || localShopHost(testUrl)) return "";
  return ` (declared in ${CONFIG_FILE}; a ${r.method} sent to ${new URL(testUrl).host}, not a local or test host)`;
}

/** The path as logged: no query string (it may hold a token). */
const shownPath = (path: string) => path.replace(/[?#].*$/, (q) => (q ? "?…" : ""));

/** Sends one setup request to the test's own site and says how it went (method, path, status; never the body). */
export async function runSetupRequest(testUrl: string, r: SetupRequest, fetcher: typeof fetch = fetch, timeoutMs = 15_000): Promise<SetupRequestOutcome> {
  const said = `${r.method} ${shownPath(r.path)}`;
  // A *.test or *.localhost name is local only once it is found to resolve to this machine or a private network.
  await primeLocalHost(testUrl).catch(() => false);
  const refused = requestRefusal(testUrl, r);
  if (refused) return { ok: false, line: `${said} not sent`, why: refused };
  const to = new URL(r.path, new URL(testUrl).origin).href;
  try {
    const res = await fetcher(to, {
      method: r.method,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json, text/plain, */*", ...(r.body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(r.body !== undefined && r.method !== "GET" ? { body: JSON.stringify(r.body) } : {}),
    });
    await res.arrayBuffer().catch(() => undefined);
    const ok = res.status >= 200 && res.status < 300;
    return { ok, status: res.status, line: `${said} → ${res.status}${offsiteWrite(testUrl, r)}`, ...(ok ? {} : { why: `${said} answered ${res.status}` }) };
  } catch (error) {
    const why = error instanceof Error && error.name === "TimeoutError" ? `no answer in ${Math.round(timeoutMs / 1000)}s` : "the site couldn't be reached";
    return { ok: false, line: `${said} failed`, why: `${said}: ${why}` };
  }
}

/** A Before or After step's words as requests: one written out, or tools the project declares (every clause one). */
export function requestsOfWords(words: string, tools: readonly ProjectTool[]): SetupRequest[] | undefined {
  const mark = (r: SetupRequest): SetupRequest => ({ ...r, declared: tools.some((t) => t.declared && t.method === r.method && t.path === r.path.replace(/[?#].*$/, "")) });
  const one = parseRequestWords(words);
  if (one) return [mark(one)];
  // Several written out, one per line or after "; " ("POST /api/reset; POST /api/seed {\"count\":2}").
  const parts = words.split(/\s*(?:\n|;)\s*(?=(?:GET|POST|PUT|PATCH|DELETE)\s+\/)/i);
  if (parts.length > 1) {
    const many = parts.map(parseRequestWords);
    if (many.every(Boolean)) return (many as SetupRequest[]).map(mark);
  }
  const clauses = clausesOf(words);
  const reqs = clauses.map((c) => toolForClause(c.text, tools));
  return reqs.length && reqs.every(Boolean) ? (reqs as SetupRequest[]) : undefined;
}

/** Sends the requests in order, stopping at the first that doesn't succeed. */
export async function runSetupRequests(testUrl: string, reqs: readonly SetupRequest[], fetcher: typeof fetch = fetch): Promise<{ ok: boolean; outcomes: SetupRequestOutcome[] }> {
  const outcomes: SetupRequestOutcome[] = [];
  for (const r of reqs) {
    const o = await runSetupRequest(testUrl, r, fetcher);
    outcomes.push(o);
    if (!o.ok) return { ok: false, outcomes };
  }
  return { ok: true, outcomes };
}

/** The run a setup step that was requests writes: PASS when each succeeded, else BLOCKED TEST_SETUP_FAILED (as setupBlockedResult). */
export function setupRequestResult(goal: string, url: string, done: { ok: boolean; outcomes: SetupRequestOutcome[] }, ms = 0, startedAt = new Date().toISOString()): TestResult {
  const said = done.outcomes.map((o) => o.line).join("; ");
  const last = done.outcomes.at(-1);
  const reason = done.ok ? `Sent to the site's own server: ${said}.` : `TEST_SETUP_FAILED: ${last?.why ?? said}.`;
  return { goal, url, verdict: done.ok ? "pass" : "blocked", ...(done.ok ? {} : { code: "TEST_SETUP_FAILED" }), steps: [{ n: 1, title: goal, intent: goal, check: { kind: "none" }, verdict: done.ok ? "pass" : "blocked", reason, actions: [], ms, at: 0 }], passed: done.ok ? 1 : 0, ms, startedAt, actions: 0, friction: [] } as unknown as TestResult;
}
