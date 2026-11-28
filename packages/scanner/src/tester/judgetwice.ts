/**
 * A judged verdict counts only when the AI judge gives it twice. The same AI, asked the same question about
 * the same page reading (the same outline, the same picture, the same notes), can answer differently from
 * one ask to the next: on one run "holds", on its replay "not sure". So a judgement that decides something
 * ("holds" or "fails", once checked by machine: judge.ts judgedOutcome) is asked once more, from that same
 * reading, and checked by machine the same way. Only when both say the same is it the verdict; when they
 * differ the check is NOT SURE, with a reason saying the two judgements differed. Never a lift: this can only
 * turn a "holds" or a "fails" into "not sure", never anything into a "holds".
 *
 * Cost stays bounded: a first "not sure" is never asked again here (one ask), so at most one extra ask per
 * judgement, and only for AI judgements (never the planner or the actor).
 */
import type { JudgedOutcome, JudgedVerdict } from "./judge.ts";

/** How a disagreement starts: never "the AI judge wasn't sure", so no second look with a picture is asked for it (judge.ts secondLookWanted). */
export const JUDGEMENTS_DIFFERED = "the two AI judgements of the same page reading differed";

/**
 * How a disagreement of a "holds" and a "not sure" starts: no more than a "not sure" (neither said it fails),
 * so the run treats it as it treats a first "not sure" (judgeOnlyUnsure), and the verdict never hangs on the
 * order the answers came in. A disagreement with a "fails" in it starts JUDGEMENTS_DIFFERED alone.
 */
export const HOLDS_THEN_UNSURE = `${JUDGEMENTS_DIFFERED} (one said it holds, one wasn't sure)`;

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The first of: a "not sure", a holds-and-not-sure disagreement, or any other disagreement (one with a "fails"). */
const JUDGE_WORDS = `(the AI judge wasn't sure\\b|${reEsc(HOLDS_THEN_UNSURE)}|${reEsc(JUDGEMENTS_DIFFERED)})`;
const JUDGE_AT_START = new RegExp(`^${JUDGE_WORDS}`);
const JUDGE_AFTER = new RegExp(`(?:^|; )${JUDGE_WORDS}`);

/**
 * Whether a check's reason says only that the AI judge wasn't sure (never that it said fails): a first "not
 * sure", or a "holds" and a "not sure" from the same reading (HOLDS_THEN_UNSURE); never a disagreement with a
 * "fails" in it. At the start of the reason, or, with `afterSemicolon`, also after a "; " (words put before it). Pure.
 */
export function judgeOnlyUnsure(reason: string | undefined, afterSemicolon = false): boolean {
  // The first such words decide: a disagreement with a "fails" in it says what each judgement said after its
  // start, and words inside that (a judgement's own "…; the AI judge wasn't sure") never make it a "not sure".
  const m = (afterSemicolon ? JUDGE_AFTER : JUDGE_AT_START).exec(reason ?? "");
  return !!m && m[1] !== JUDGEMENTS_DIFFERED;
}

/**
 * What the AI judge said, for "the AI judge alone wasn't sure: …": a disagreement as said in full (from its
 * start, never cut inside what each judgement said); otherwise without the words before it and the "the AI
 * judge wasn't sure:" itself. Pure.
 */
export function unsureSaid(reason: string): string {
  const m = JUDGE_AFTER.exec(reason);
  if (m && m[1] !== "the AI judge wasn't sure") return reason.slice(m.index + (m[0].startsWith("; ") ? 2 : 0));
  return reason.replace(/^(.*?; )?the AI judge wasn't sure:?\s*/, "");
}

/** At most this much of each judgement's own reason is said in a disagreement. */
export const DIFFERED_REASON_CHARS = 240;

const VERDICT_WORDS: Record<JudgedVerdict, string> = { holds: "it holds", fails: "it doesn't hold", not_sure: "not sure" };

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, "")}…`;
};

/** Whether a checked judgement decides anything, so it must be given twice to count. */
export const decides = (out: JudgedOutcome): boolean => out.verdict === "holds" || out.verdict === "fails";

/**
 * The verdict of two checked judgements of the same reading: the first, when both say the same; otherwise
 * "not sure", saying what each said. Pure.
 */
export function agreedOutcome(first: JudgedOutcome, second: JudgedOutcome): JudgedOutcome {
  if (first.verdict === second.verdict) return first;
  const onlyUnsure = (first.verdict === "holds" && second.verdict === "not_sure") || (first.verdict === "not_sure" && second.verdict === "holds");
  return {
    verdict: "not_sure",
    reason: `${onlyUnsure ? HOLDS_THEN_UNSURE : JUDGEMENTS_DIFFERED}: the first said ${VERDICT_WORDS[first.verdict]} (${clip(first.reason, DIFFERED_REASON_CHARS)}), the second said ${VERDICT_WORDS[second.verdict]} (${clip(second.reason, DIFFERED_REASON_CHARS)}), so neither is taken`,
  };
}

export interface TwiceResult<A> {
  /** The verdict that counts: the first judgement when the second agreed, or when the first decided nothing; "not sure" otherwise. */
  out: JudgedOutcome;
  /** The first answer, as said (for what callers read from it: its quotes). */
  answer: A;
  /** How many times the judge was asked here: 1 when the first was not sure, 2 otherwise. */
  asks: 1 | 2;
}

/**
 * The first judgement, confirmed by a second ask of the same question when it decides something. `ask` must
 * send exactly what the first ask sent (the same reading); `check` is the same machine check. A second ask
 * that fails to answer is "not sure", never the first judgement alone.
 */
export async function confirmJudged<A>(first: { answer: A; out: JudgedOutcome }, ask: () => Promise<A>, check: (answer: A) => JudgedOutcome): Promise<TwiceResult<A>> {
  if (!decides(first.out)) return { out: first.out, answer: first.answer, asks: 1 };
  let second: JudgedOutcome;
  try {
    second = check(await ask());
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { out: { verdict: "not_sure", reason: `the AI judge was asked a second time on the same page reading, to confirm its first judgement (${VERDICT_WORDS[first.out.verdict]}), and didn't answer: ${clip(why, DIFFERED_REASON_CHARS)}` }, answer: first.answer, asks: 2 };
  }
  return { out: agreedOutcome(first.out, second), answer: first.answer, asks: 2 };
}

/** Ask, check, and confirm when it decides something (confirmJudged). An error on the first ask is the caller's, as before. */
export async function judgedTwice<A>(ask: () => Promise<A>, check: (answer: A) => JudgedOutcome): Promise<TwiceResult<A>> {
  const answer = await ask();
  return confirmJudged({ answer, out: check(answer) }, ask, check);
}
