/**
 * Retries for app runs, and the FLAKY verdict. A test that fails and then passes on a retry is
 * FLAKY (amber), never PASS: a person must see that it didn't hold the first time. Only a FAIL or a
 * NOT SURE is tried again, and only when the run can't have changed anything that matters:
 * - never a run that may have committed (a step that sends, saves, pays, posts, signs up or deletes,
 *   by its words or its actions' labels, once it was reached): doing it twice could do it twice;
 * - never a payment, whatever happened;
 * - never BLOCKED (a bot check, a safety gate, a missing login: a retry can't change those), never a
 *   run you stopped, never a sign-in the site refused (a retry is another submit).
 */
import type { TestResult } from "./types.ts";
import type { AppVerdict } from "../../../../cli/app/contracts.ts";

/** Retries after the first attempt, by default. */
export const DEFAULT_RETRIES = 1;

/** Words that mean a step may have committed something. */
const COMMITS = /\b(submit|send|sent|save|saved|post|publish|create|add(ed)? to|place (the |an |my )?order|order|checkout|check out|pay|payment|purchase|buy|book|reserve|subscribe|sign(ing)? ?up|register|delete|remove|cancel|transfer|confirm|upload|invite|reply|comment|update|change|edit|rename|apply|approve|accept|reject|decline|archive|share|vote|like|follow|star|join|enrol|enroll|claim|redeem|reset|import|deploy|move|assign|mark (as|all)|toggle|enable|disable|turn (on|off)|press(ing)? enter)\b/i;
/** Words that mean money. A payment is never repeated, whatever happened. */
const MONEY = /\b(pay|payment|purchase|buy|checkout|check out|card|billing|order|subscribe|donat(e|ion)|transfer|top up|add funds)\b/i;

export interface Attempt {
  result: TestResult;
  ms: number;
}

export interface RetryOutcome {
  verdict: AppVerdict;
  /** Every attempt, in order: the last one is what the result screen shows by default. */
  attempts: Attempt[];
  /** Why no (more) retries were made, when one wasn't. */
  noRetry?: string;
  /** For FLAKY: which attempt passed (1-based). */
  passedOn?: number;
}

/** Why this result must not be run again, or nothing when it may. */
export function noRetryWhy(r: TestResult): string | undefined {
  if (r.verdict === "pass") return "it passed";
  if (r.verdict === "blocked") return "it was BLOCKED: a retry can't change a bot check, a safety stop or a missing login";
  if (r.stopped === "stopped by you") return "you stopped it";
  if (r.botWall) return "a bot check stood in front of the site";
  if (r.code) return `the sign-in ended with ${r.code}: another try is another submit`;
  for (const s of r.steps) if (s.verdict !== "skipped" && MONEY.test(`${s.title} ${s.intent}`)) return `step ${s.n} reads like paying: a payment is never repeated`;
  const reached = r.steps.filter((s) => s.verdict !== "skipped" && (s.actions.length > 0 || s.verdict !== "not_sure"));
  for (const s of reached) {
    const done = s.actions.filter((a) => !a.error && !a.blocked).map((a) => a.label);
    const words = `${s.title} ${s.intent}`;
    if (MONEY.test(words) || done.some((l) => MONEY.test(l))) return `step ${s.n} reads like paying: a payment is never repeated`;
    if (s.actions.some((a) => a.blocked)) return `step ${s.n} met a safety stop`;
    // Words alone are not enough: the step must have done something.
    if (done.length && (COMMITS.test(words) || done.some((l) => COMMITS.test(l)))) return `step ${s.n} may have committed something ("${(done.find((l) => COMMITS.test(l)) ?? s.title).slice(0, 60)}"): doing it again could do it twice`;
  }
  return undefined;
}

/**
 * Runs `once` up to 1 + retries times. PASS only when the first attempt passed. A later pass after a
 * fail is FLAKY. When no attempt passed, a measured FAIL in any attempt stands: a retry that ends NOT
 * SURE or BLOCKED never softens it. Otherwise the verdict is the last attempt's.
 */
export async function runWithRetries(once: (attempt: number) => Promise<TestResult>, o: { retries?: number; signal?: AbortSignal } = {}): Promise<RetryOutcome> {
  const retries = Math.max(0, o.retries ?? DEFAULT_RETRIES);
  const attempts: Attempt[] = [];
  for (let k = 1; k <= 1 + retries; k++) {
    const t0 = Date.now();
    const result = await once(k);
    attempts.push({ result, ms: Date.now() - t0 });
    if (result.verdict === "pass") return k === 1 ? { verdict: "pass", attempts } : { verdict: "flaky", attempts, passedOn: k };
    const why = noRetryWhy(result);
    if (why) return { verdict: worst(attempts), attempts, ...(k <= retries ? { noRetry: why } : {}) };
    if (o.signal?.aborted) return { verdict: worst(attempts), attempts, noRetry: "you stopped it" };
  }
  return { verdict: worst(attempts), attempts };
}

/** No attempt passed: FAIL if any attempt measured one, else the last attempt's verdict. */
function worst(attempts: readonly Attempt[]): AppVerdict {
  return attempts.some((a) => a.result.verdict === "fail") ? "fail" : attempts.at(-1)!.result.verdict;
}

/** The pill's words for an app verdict: FLAKY is amber and says it, never "PASS". */
export function verdictWords(v: AppVerdict): { label: string; tone: "pass" | "fail" | "warn" | "muted" } {
  switch (v) {
    case "pass":
      return { label: "PASS", tone: "pass" };
    case "fail":
      return { label: "FAIL", tone: "fail" };
    case "flaky":
      return { label: "FLAKY", tone: "warn" };
    case "blocked":
      return { label: "BLOCKED", tone: "muted" };
    default:
      return { label: "NOT SURE", tone: "warn" };
  }
}

// ---------------------------------------------------------------------------------------------
// A live step that keeps working until its checks show (run.ts): what the actor is told when a check it needs doesn't
// hold yet, the guard on words learned from that, and the saved test kept to what made the step hold. All pure.

/** How many times one live step's actor is told a check it needs doesn't hold yet. Fixed in code: never more by run. */
export const LIVE_RETRIES = 2;

export interface RetryState {
  /** Retries told so far in this step. */
  told: number;
  /** Actions the step has used, and its budget. */
  own: number;
  maxPerStep: number;
  /** "done": the actor said done and the step's check didn't hold; "also": the step's check holds and another it carries doesn't. */
  lead: "done" | "also";
  expected: string;
  found: string;
  /** The page's outline is the same as at the last told failure (or as the step began, for the first). */
  same: boolean;
}

/**
 * What the actor is told when a check it needs doesn't hold, or nothing when no retry is left: at most LIVE_RETRIES
 * in a step, and only with a turn left after this one (own < maxPerStep - 1), so a retry only ever spends the step's
 * own budget. The same words every time for the same state. Pure.
 */
export function retryTold(s: RetryState): string | undefined {
  if (s.told >= LIVE_RETRIES || s.own >= s.maxPerStep - 1) return undefined;
  const head = s.lead === "done" ? `You said done, but the check didn't hold: expected ${s.expected}; found ${s.found}.` : `The step's check now holds, but its other check doesn't: expected ${s.expected}; found ${s.found}.`;
  return [
    head,
    "The page as it is now is in this turn's snapshot.",
    ...(s.same ? ["Your last action changed nothing on the page, so it didn't land: try another way."] : []),
    "If the step pressed or ticked the wrong thing, put it back first. Never tick or press other items to make a count come out. Never type the expected words yourself: typed words never count. Say stuck if the site won't do it.",
  ].join(" ");
}

const echoNorm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const holdsEcho = (hay: string, needle: string) => needle.length > 0 && ` ${hay} `.includes(` ${needle} `);

/**
 * A value typed after the actor was told a check's words (`typedAfter`) that holds those words, or that they hold
 * (normalised, at least 3 characters each), and that isn't the step's own (`own`: its title and intent, the goal, the
 * given values, what it typed before it was told). Such words became page text only because the step typed them:
 * they never count for the check. Pure.
 */
export function echoedAfterTold(typedAfter: readonly string[], want: string, own: readonly string[]): boolean {
  const w = echoNorm(want);
  if (w.length < 3) return false;
  const mine = own.map(echoNorm);
  return typedAfter.some((v) => {
    const t = echoNorm(v);
    if (t.length < 3 || !(holdsEcho(t, w) || holdsEcho(w, t))) return false;
    return !mine.some((m) => holdsEcho(m, t));
  });
}

/** A toggle's key: its role (checkbox or switch), name and place among those alike; nothing for any other target. */
export function toggleKey(t: { role: string; name: string; nth: number } | undefined): string | undefined {
  if (!t || !/^(?:checkbox|switch)$/i.test(t.role)) return undefined;
  return `${t.role.toLowerCase()}\n${t.name.replace(/\s+/g, " ").trim().toLowerCase()}\n${t.nth}`;
}

/** The page's tick boxes and switches read right before a toggle click and right after it (toggleStates, as one string each). */
export interface ToggleSnap {
  before?: string;
  after?: string;
}

/**
 * A step's kept actions without the presses on a toggle that provably put itself back. Clicks on one checkbox or switch
 * (toggleKey) are taken in pairs, in order (1st and 2nd, 3rd and 4th); a pair is dropped only when every tick box and
 * switch on the page read right after its second click is the same as right before its first (`around`), and that
 * toggle's state is the same at the step's end as at its start (`before`, `after`). A list that moves ticked rows, or
 * any other tick in between, keeps every click. States that couldn't be read keep every action, and a step is never
 * left with nothing but waits when it clicked a toggle. Pure.
 */
export function withoutUndoneToggles<A extends { type: string; target?: { role: string; name: string; nth: number } }>(actions: readonly A[], before: ReadonlyMap<string, boolean> | undefined, after: ReadonlyMap<string, boolean> | undefined, around?: (a: A) => ToggleSnap | undefined): A[] {
  if (!before || !after || !around) return [...actions];
  const byKey = new Map<string, A[]>();
  for (const a of actions) {
    const k = a.type === "click" ? toggleKey(a.target) : undefined;
    if (k) byKey.set(k, [...(byKey.get(k) ?? []), a]);
  }
  const drop = new Set<A>();
  for (const [k, clicks] of byKey) {
    if (!before.has(k) || !after.has(k) || before.get(k) !== after.get(k)) continue;
    for (let j = 0; j + 1 < clicks.length; j += 2) {
      const first = around(clicks[j]!)?.before;
      const second = around(clicks[j + 1]!)?.after;
      if (first !== undefined && second !== undefined && first === second) {
        drop.add(clicks[j]!);
        drop.add(clicks[j + 1]!);
      }
    }
  }
  if (!drop.size) return [...actions];
  const out = actions.filter((a) => !drop.has(a));
  return out.some((a) => a.type !== "wait") ? out : [...actions];
}

/** The toggles (toggleKey) whose state differs between two reads of toggleStates: one that is in only one read counts. Pure. */
export function togglesChanged(from: ReadonlyMap<string, boolean>, to: ReadonlyMap<string, boolean>): Set<string> {
  const out = new Set<string>();
  for (const [k, v] of to) if (from.get(k) !== v) out.add(k);
  for (const k of from.keys()) if (!to.has(k)) out.add(k);
  return out;
}

/**
 * A live step that passed after a retry was told, and changed more tick boxes and switches since it began than it had
 * when a retry was told and it had already changed some (`atTells`: the changed set at each tell): the check may hold
 * on another item's tick (a second row ticked to make a wrong counter come out), not the goal's. The reason it is
 * NOT SURE, or nothing. A tell where nothing had changed yet (the first tick didn't land) sets no bound. Pure.
 */
export function moreTogglesAfterTold(atTells: readonly ReadonlySet<string>[], atEnd: ReadonlySet<string>): string | undefined {
  const bound = atTells.filter((s) => s.size > 0);
  if (!bound.length) return undefined;
  const least = Math.min(...bound.map((s) => s.size));
  if (atEnd.size <= least) return undefined;
  return `after it was told the check, the step changed more tick boxes than it had before (${least} then, ${atEnd.size} at the end), so the check may hold on another item's tick, not the goal's`;
}
