/**
 * Reported claims: the words a goal says the page says ("check it says that no value has two owners", "it lists
 * the rule that each value in Rust has an owner"). A quantifier word inside one is part of the words to find, never
 * a claim about every item of a list: the goal's own wording says the claim is about what the page says.
 *
 * Read by code from the goal's words only, the same on every run. A reported claim needs "that" after a speech verb
 * ("says that", "states that") or after a showing verb and a statement noun ("lists the rule that", "has a note
 * saying that"); its subject is never quantified ("every review says that…" is about each review), and a check
 * lead ("confirm that…") is never its verb. "shows that" alone is no report: it is how items are given as evidence.
 * The claim must follow a check lead in the same clause (words a run types, "type a note that says that…", are no
 * report), its subject is never negated ("never says that", "doesn't have a note that": the page must not say it) nor
 * under "for each …", a plural statement noun reports only with "saying" ("the notes that all say Shipped" is about the
 * notes), and it ends where a new quantified claim starts ("…, and every item shows Free delivery").
 * Pure: no imports from the card or quantifier readers (they read this).
 */

export interface ReportedClause {
  /** The reported words, as the goal writes them ("each value in Rust has an owner"). */
  content: string;
  /** Where `content` starts and ends in the goal (character offsets). */
  start: number;
  end: number;
  /** Where its subject starts (after the check lead): "the Returns section" in "check the Returns section says that…". */
  subjectStart: number;
  /** The first quantifier word inside it, lower case. */
  quantifier: "every" | "all" | "each" | "no" | "only";
}

const SPEECH = String.raw`says|said|states|stated|mentions|mentioned|explains|explained|notes|noted|claims|claimed|declares|declared|warns|warned|reads|teaches|tells\s+(?:me|you|us|readers|users|visitors|the\s+reader)`;
const SHOWING = String.raw`lists|listed|shows|shown|displays|includes|contains|gives|has|have|carries|prints|quotes|spells\s+out|states|says|mentions|explains|names`;
const STATEMENT = String.raw`rule|line|sentence|statement|note|text|message|wording|fact|point|principle|claim|warning|tip|definition|requirement|guidance|policy|condition|notice|quote|phrase|reminder|disclaimer|guarantee|promise`;
/** The plural statement nouns: "the notes that all say Shipped" is about the notes, so a plural reports only with "saying". */
const STATEMENTS = String.raw`rules|lines|sentences|statements|notes|texts|messages|wordings|facts|points|principles|claims|warnings|tips|definitions|requirements|policies|conditions|notices|quotes|phrases|reminders|disclaimers|guarantees|promises`;
const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}'’-]*`;
/** "says that", "tells me that". */
const SPOKEN = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${SPEECH})\s+that\s+`, "giu");
/** "lists the rule that", "has a note saying that", "shows the warning that says that". */
const SHOWN = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${SHOWING})\s+(?:the|a|an|this|its)\s+(?:${WORD}\s+){0,2}?(?:(?:${STATEMENT})\s+(?:(?:saying|stating|that\s+says)\s+)?|(?:${STATEMENTS})\s+(?:saying|stating|that\s+say)\s+)that\s+`,
  "giu",
);
/** The words that start a check: never the reporting verb, and where a claim's subject starts. */
const CHECK_LEAD = /(?<![\p{L}\p{N}])(?:check|verify|confirm|ensure|make\s+sure|see|expect|assert)(?![\p{L}\p{N}])/giu;
/** A quantified subject ("every review says that…"): a claim about each item, not a report. */
const QUANTIFIED_SUBJECT = /(?<![\p{L}\p{N}])(?:every|all|each|no|only|none)(?![\p{L}\p{N}-])/iu;
/** A negated report ("never says that", "doesn't have a note that", "it is not true that the page says that"): no report. */
const NEGATED = /(?<![\p{L}\p{N}])(?:not|never|no\s+longer|cannot|without|nor)(?![\p{L}\p{N}])|n['’]t(?![\p{L}\p{N}])/iu;
/**
 * A subject ending in a showing verb and a noun phrase ("the list shows the", "it has a delivery") or in a bare
 * determiner ("check the notes that…"): the speech verb after it is a noun ("notes", "claims", "quotes").
 */
const SPOKEN_AS_NOUN = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?:${SHOWING})\s+(?:the|a|an|this|its|these|those|their|our|your|some|any)\s+(?:${WORD}\s+){0,2}|(?:the|a|an|these|those|its|their)\s+)$`, "iu");
/** A claim about each of several things ("for each product, check it says that…"): each one's, not one report. */
const FOR_EACH = /(?<![\p{L}\p{N}])for\s+(?:each|every|all)(?![\p{L}\p{N}])/iu;
/** An action between the check lead and the verb ("check X and type a note that says that…"): the claim is typed. */
const CUT = /(?<![\p{L}\p{N}])(?:and|then)(?![\p{L}\p{N}])/iu;
/** The quantifier words a reported claim can hold ("exactly" and "at least" are counts, read by the count rules). */
const QUANTIFIER = /(?<![\p{L}\p{N}])(every|all|each|no|only)(?![\p{L}\p{N}-])/giu;
/**
 * Where the reported words end: a sentence's end, a new instruction after "and" or "then", or a new quantified claim
 * after "and", "but" or "while" ("…ship free, and every item shows Free delivery": that one is about every item).
 */
const CONTENT_END =
  /[.;!](?=\s|$)|\?\s*$|,?\s+(?:and|then)\s+(?=(?:check|verify|confirm|ensure|make\s+sure|see|expect|assert|open|click|press|go|visit|then)(?![\p{L}\p{N}]))|,?\s+(?:and|but|while)\s+(?=(?:every|all|each|no|only)\s+(?!(?:one|a|an|\d)(?![\p{L}\p{N}]))[\p{L}\p{N}])/iu;
/** A quoted span: its words are a quote's, never the clause's quantifier. */
const QUOTED = /"[^"\n]{1,200}"|“[^”\n]{1,200}”|‘[^’\n]{1,200}’|(?<![\p{L}\p{N}])'[^'\n]{1,200}'(?![\p{L}\p{N}])/gu;

/** A capitalised word inside a sentence ("It's Only the Himalayas"): a name's, not a quantifier. */
function nameWord(text: string, at: number, word: string): boolean {
  if (!/^\p{Lu}/u.test(word) || (word.length > 1 && word === word.toUpperCase())) return false;
  const before = text.slice(0, at).replace(/\s+$/, "");
  return before.length > 0 && !/[.!?;:"(\[“‘>]$/.test(before);
}

const CACHE = new Map<string, ReportedClause[]>();

/** The goal's reported claims holding a quantifier word, in goal order. Pure (memoised). */
export function reportedClauses(goal: string): ReportedClause[] {
  const hit = CACHE.get(goal);
  if (hit) return hit;
  const r = readReported(goal);
  if (CACHE.size > 200) CACHE.clear();
  CACHE.set(goal, r);
  return r;
}

/** Whether character offset `at` of the goal lies inside one of its reported claims. Pure. */
export function inReported(goal: string, at: number): boolean {
  return reportedClauses(goal).some((r) => at >= r.start && at < r.end);
}

function readReported(goal: string): ReportedClause[] {
  // Quotes masked (same length), so a verb or a stop inside one is never read.
  let masked = goal;
  for (const m of goal.matchAll(QUOTED)) masked = masked.slice(0, m.index!) + m[0].replace(/[^\n]/g, "x") + masked.slice(m.index! + m[0].length);
  const leads = [...masked.matchAll(SPOKEN), ...masked.matchAll(SHOWN)].sort((a, b) => a.index! - b.index! || b[0].length - a[0].length);
  const out: ReportedClause[] = [];
  let past = 0;
  for (const m of leads) {
    const verbAt = m.index!;
    const start = verbAt + m[0].length;
    if (verbAt < past) continue;
    // The subject: from the last check lead to the verb, in the same clause, never quantified or negated. With no
    // check lead before it the claim is in an action ("type a note that says that…"): what the run types, no report.
    const before = masked.slice(0, verbAt);
    const checks = [...before.matchAll(CHECK_LEAD)];
    if (!checks.length) continue;
    const sentence = Math.max(before.search(/[^.;!?]*$/u), 0);
    const clause = Math.max(before.search(/[^.;!?,]*$/u), 0);
    const from = checks.at(-1)!.index! + checks.at(-1)![0].length;
    if (from < clause) continue;
    const subject = masked.slice(from, verbAt);
    if (QUANTIFIED_SUBJECT.test(subject) || NEGATED.test(subject) || CUT.test(subject)) continue;
    // "shows the notes that all say…": the speech verb is a noun the showing verb names, only a report as SHOWN reads it.
    if (SPOKEN_AS_NOUN.test(subject)) continue;
    if (FOR_EACH.test(masked.slice(sentence, verbAt))) continue;
    const stop = CONTENT_END.exec(masked.slice(start));
    let end = stop ? start + stop.index : goal.length;
    while (end > start && /[\s,]/.test(goal[end - 1]!)) end--;
    if (end <= start) continue;
    const q = [...masked.slice(start, end).matchAll(QUANTIFIER)].find((x) => !nameWord(masked, start + x.index!, x[0]));
    if (!q) continue;
    out.push({ content: goal.slice(start, end), start, end, subjectStart: from + (subject.length - subject.trimStart().length), quantifier: q[1]!.toLowerCase() as ReportedClause["quantifier"] });
    past = end;
  }
  return out;
}
