/**
 * A re-plan may not step down. When a plan is asked again (a check that already held on the start page,
 * a plan the rules refused, a check that guessed) or mended by the tester (repairPlan), the new plan may
 * not check a goal's own token (a quoted string, a number, an amount of money, a quantifier such as
 * "only", "every" or "exactly") with a weaker kind of check than the plan before it did, nor stop
 * checking it at all. Kinds rank, strongest first:
 *
 *   quantified/count (6) > value (5) > text (4) > state (3) > title/url (2) > judged (1) > none (0)
 *
 * The tokens come from the goal sentence by code (goalTokens), never from the planner's words, so every
 * wording of a goal is held to the same tokens. A token the earlier plan checked at a higher rank gets
 * that earlier check back (the stricter of both, keepRank). It only ever puts back a check the planner
 * itself wrote for this goal: a check is never invented and never made looser. Pure, no page.
 */
import type { Check, PlannedStep } from "./types.ts";

/** How strong a kind of check is at measuring the goal's claim. Higher is stricter. */
export const RANK = { none: 0, judged: 1, address: 2, state: 3, text: 4, value: 5, quantified: 6 } as const;

/** A check that counts: how many of something show (a count), or every one of a role in a state (element_state with no name). */
export function quantified(c: Check): boolean {
  return ((c.kind === "element_visible" || c.kind === "element_state") && c.count !== undefined) || (c.kind === "element_state" && !c.name);
}

/** The rank of a check's kind (RANK). Pure. */
export function checkRank(c: Check): number {
  if (quantified(c)) return RANK.quantified;
  switch (c.kind) {
    case "field_value":
    case "text_formatted":
    case "download_contains":
      return RANK.value;
    case "text_visible":
    case "element_visible":
      return RANK.text;
    case "element_state":
    case "video_playing":
    case "video_paused":
    case "password_gone":
    case "signed_in":
      return RANK.state;
    case "url_contains":
    case "title_contains":
      return RANK.address;
    case "judged":
      return RANK.judged;
    default:
      return RANK.none;
  }
}

/** One thing the goal sentence itself gives to check. */
export interface GoalToken {
  kind: "quoted" | "money" | "number" | "quantifier";
  /** As the goal writes it. */
  text: string;
}

/** Words that say how many: a check of them must count (quantified), or be judged with the word in its claim. */
const QUANTIFIERS = /(?:^|[^\p{L}])(every|all|each|only|exactly|none|both|at least|at most|no more than|no fewer than)(?![\p{L}])/giu;
const MONEY = /[$€£¥]\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:USD|EUR|GBP|€|£)(?![\p{L}])/gu;
const NUMBER = /(?<![\p{L}\d.,])\d+(?:,\d{3})*(?:\.\d+)?(?![\p{L}\d])/gu;
/** Quoted strings: double quotes, curly quotes, and single quotes that open after a space (never an apostrophe). */
const QUOTED = /"([^"]{1,200})"|“([^”]{1,200})”|‘([^’]{1,200})’|(?:^|(?<=[\s(:]))'([^']{1,200})'(?=[\s.,;:!?)]|$)/gu;

/**
 * The tokens of a goal sentence, by code: its quoted strings, amounts of money, numbers, and quantifier
 * words. A quantifier counts only written in lower case, or as a sentence's first word ("It's Only the
 * Himalayas" names a book), and never inside quotes. Numbers inside a quoted string or an amount are that
 * token's, not separate ones. Deduplicated, in order. Pure.
 */
export function goalTokens(goal: string): GoalToken[] {
  const out: GoalToken[] = [];
  const seen = new Set<string>();
  const add = (kind: GoalToken["kind"], text: string) => {
    const key = `${kind}:${kind === "quoted" ? norm(text) : text.toLowerCase()}`;
    if (!text.trim() || seen.has(key)) return;
    seen.add(key);
    out.push({ kind, text: text.trim() });
  };
  let rest = goal;
  for (const m of goal.matchAll(QUOTED)) {
    add("quoted", m[1] ?? m[2] ?? m[3] ?? m[4] ?? "");
    rest = rest.replace(m[0], " ".repeat(m[0].length));
  }
  for (const m of rest.matchAll(MONEY)) {
    add("money", m[0]);
    rest = rest.replace(m[0], " ".repeat(m[0].length));
  }
  for (const m of rest.matchAll(NUMBER)) add("number", m[0]);
  for (const m of rest.matchAll(QUANTIFIERS)) {
    const word = m[1]!;
    const at = (m.index ?? 0) + m[0].indexOf(word);
    const before = rest.slice(0, at);
    const sentenceStart = /(^|[.!?:;]\s*)$/.test(before);
    const said = goal.slice(at, at + word.length);
    if (said !== said.toLowerCase() && !sentenceStart) continue;
    add("quantifier", word.toLowerCase());
  }
  return out;
}

/** Lower case, letters and digits only, single spaces: "It's  Only-the Himalayas" → "it s only the himalayas". */
function norm(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/(?<!\d)\.|\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();
}

/** The words a check names: its text, its element's name, its value, its claim. */
function checkWords(c: Check): string {
  switch (c.kind) {
    case "text_visible":
    case "url_contains":
    case "title_contains":
    case "download_contains":
    case "text_formatted":
      return c.text;
    case "element_visible":
    case "element_state":
      return c.name ?? "";
    case "field_value":
      return `${c.name} ${c.value}`;
    case "judged":
      return c.claim;
    case "signed_in":
      return `${c.text ?? ""} ${c.url ?? ""}`;
    default:
      return "";
  }
}

const hasWords = (hay: string, needle: string) => needle !== "" && ` ${hay} `.includes(` ${needle} `);

/** Whether a check checks a goal token, at its own rank. A judged check checks one only by naming it in its claim. Pure. */
export function covers(c: Check, t: GoalToken): boolean {
  const words = norm(checkWords(c));
  if (t.kind === "quantifier") return quantified(c) || (c.kind === "judged" && hasWords(words, norm(t.text)));
  if (t.kind === "number") {
    if ((c.kind === "element_visible" || c.kind === "element_state") && c.count !== undefined && String(c.count) === t.text.replace(/,/g, "")) return true;
    return hasWords(words, norm(t.text));
  }
  if (t.kind === "money") return hasWords(words, norm(t.text.replace(/[$€£¥]|USD|EUR|GBP/g, "")));
  return hasWords(words, norm(t.text));
}

/** The strongest rank at which a plan checks a token (0 when no step does), and the step that does. */
function best(steps: readonly PlannedStep[], t: GoalToken): { rank: number; i: number } {
  let out: { rank: number; i: number } = { rank: RANK.none, i: -1 };
  for (const [i, s] of steps.entries()) {
    if (!covers(s.check, t)) continue;
    const r = checkRank(s.check);
    if (r > out.rank) out = { rank: r, i };
  }
  return out;
}

/** A token checked more weakly by the new plan than by the one before it. */
export interface RankDrop {
  token: GoalToken;
  before: { rank: number; i: number; check: Check };
  after: { rank: number; i: number };
}

/** Every goal token the new plan checks more weakly than the plan before it did (or not at all). Pure. */
export function rankDrops(before: readonly PlannedStep[], after: readonly PlannedStep[], goal: string): RankDrop[] {
  const out: RankDrop[] = [];
  for (const t of goalTokens(goal)) {
    const b = best(before, t);
    if (b.i < 0 || b.rank <= RANK.none) continue;
    const a = best(after, t);
    if (a.rank < b.rank) out.push({ token: t, before: { ...b, check: before[b.i]!.check }, after: a });
  }
  return out;
}

const wordSet = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length >= 3));

/**
 * The step of the new plan that should carry an earlier check back: the one that checks the token now
 * (more weakly), else the one whose check or words share most with the earlier check, else the step as
 * far from the end as the earlier one was (the goal's claim is most often the last step's).
 */
function receiver(before: readonly PlannedStep[], after: readonly PlannedStep[], d: RankDrop): number {
  if (d.after.i >= 0) return d.after.i;
  // Words of the earlier check shared with a step's check count double those shared with its title; a tie goes to the later step.
  const want = wordSet(checkWords(d.before.check));
  let bestI = -1;
  let bestN = 0;
  for (const [i, s] of after.entries()) {
    const inCheck = wordSet(checkWords(s.check));
    const inTitle = wordSet(`${s.title} ${s.intent}`);
    const n = [...want].reduce((sum, w) => sum + (inCheck.has(w) ? 2 : 0) + (inTitle.has(w) ? 1 : 0), 0);
    if (n > 0 && n >= bestN) {
      bestN = n;
      bestI = i;
    }
  }
  if (bestI >= 0) return bestI;
  const fromEnd = before.length - 1 - d.before.i;
  return Math.max(0, after.length - 1 - fromEnd);
}

/** What keepRank did. */
export interface KeptRank {
  steps: PlannedStep[];
  /** One line per check put back, for the person ("kept step 4's check (...) for the goal's "only""). */
  kept: string[];
  /** Tokens still checked more weakly after putting checks back (two drops wanting one step): the caller must not let this pass. */
  left: RankDrop[];
}

/** How a token is said in a line for the person. */
export const tokenSaid = (t: GoalToken) => `"${t.text}"`;

/**
 * The new plan with every check it traded down put back: for each goal token the plan before checked
 * more strongly, the earlier check replaces the receiving step's check, when that one is weaker (the
 * stricter of both). A step's check that is itself stronger is never replaced; what is still traded
 * down then is in `left`. Never changes a plan that drops nothing. Pure.
 */
export function keepRank(before: readonly PlannedStep[], after: readonly PlannedStep[], goal: string): KeptRank {
  const steps = after.map((s) => ({ ...s }));
  const kept: string[] = [];
  for (const d of rankDrops(before, steps, goal)) {
    // An earlier put-back may already have covered this token.
    if (best(steps, d.token).rank >= d.before.rank) continue;
    const i = receiver(before, steps, d);
    const s = steps[i];
    if (!s || checkRank(s.check) >= d.before.rank) continue;
    // The receiving step's own check must not be the strongest check of another token it would lose.
    const losing = goalTokens(goal).some((t) => t !== d.token && covers(s.check, t) && !covers(d.before.check, t) && best(steps.filter((_, k) => k !== i), t).rank < checkRank(s.check));
    if (losing) continue;
    steps[i] = { ...s, check: d.before.check };
    kept.push(`step ${i + 1} keeps the earlier plan's check for the goal's ${tokenSaid(d.token)} (a ${kindSaid(d.before.check)} check; ${d.after.i < 0 ? "the new plan didn't check it" : `the new plan's was only a ${kindSaid(after[d.after.i]!.check)} one`})`);
  }
  return { steps, kept, left: rankDrops(before, steps, goal) };
}

/** A check's rank in a word or two. */
export function kindSaid(c: Check): string {
  const r = checkRank(c);
  return r === RANK.quantified ? "count" : r === RANK.value ? "value" : r === RANK.text ? "text" : r === RANK.state ? "state" : r === RANK.address ? (c.kind === "title_contains" ? "title" : "address") : r === RANK.judged ? "judged" : "no";
}

/** Why a run can't pass when a step-down couldn't be undone. */
export function dropSaid(drops: readonly RankDrop[]): string {
  return drops.map((d) => `the goal's ${tokenSaid(d.token)} was checked by a ${kindSaid(d.before.check)} check, and the plan asked again checks it ${d.after.i < 0 ? "not at all" : `only by a weaker ${RANK_WORD[d.after.rank] ?? ""} check`}`).join("; ");
}
const RANK_WORD: Record<number, string> = { 0: "no", 1: "judged", 2: "address or title", 3: "state", 4: "text", 5: "value", 6: "count" };

/**
 * keepRank for planChecked: the new plan with its traded-down checks put back, when the plan so made
 * still keeps to the plan rules (`problem`); else the new plan as it was, every drop in `left`. Pure.
 */
export function noStepDown(before: readonly PlannedStep[], after: readonly PlannedStep[], goal: string, problem: (steps: readonly PlannedStep[]) => string | undefined): KeptRank {
  const r = keepRank(before, after, goal);
  if (r.kept.length && problem(r.steps)) return { steps: [...after], kept: [], left: rankDrops(before, after, goal) };
  return r;
}
