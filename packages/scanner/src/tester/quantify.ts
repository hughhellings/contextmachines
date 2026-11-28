/**
 * Quantified claims ("every release is marked longterm", "every row offers only an edit link", "only pears
 * is listed", "no dish is sold out"): which clause of a goal is one, and the measured every_item check that
 * holds it. Code-derived from the goal's own words and the plan's own check, never from the AI: it may only
 * make a verdict stricter (a FAIL quoting the item that breaks it, or the measure a PASS needs), never relax one.
 * Pure: no browser, no AI.
 */
import { inReported } from "./reported.ts";
import type { Check, PriceBound } from "./types.ts";

/** Words that make a clause about every item, or only some. */
const QUANT = /\b(every|all|each|only|none|no)\b/i;
/** A quantifier that is a count or a phrase, not a claim about every item ("only one", "not only", "at all", "only if"). */
const NOT_QUANT = /\b(?:not only|at all|all (?:the way|right|in all)|only (?:one|two|three|four|five|six|seven|eight|nine|ten|\d+|if|when|after|before|once|then|just))\b|\bno\s+(?:longer|more|matter|one|need|problem)\b/gi;
/** Words for the items of a list or table. */
const LIST_NOUN = /\b(lists?|listed|listings?|tables?|rows?|columns?|items?|entries|entry|results?|records?|cards?|tiles?)\b/i;
/** A scope the claim names: "in the Orders table", "on the results page", "of the list" (its name: "Orders", or none). */
const SCOPE_PHRASE = /\b(?:in|on|under|within|inside|from|of|across)\s+(?:the|this|that|its|their|your|my|our|each)\s+((?:[\p{L}\p{N}'’-]+\s+){0,3}?)(?:tables?|lists?|sections?|columns?|panels?|grids?|results|page|tab|feed|area|box|view|screen)\b/iu;
/** Where a goal's check clause starts. */
const VERIFY = /\b(?:check(?:s|ing)?|verify|verifies|confirm(?:s|ing)?|make sure|ensure|see (?:that|if|whether)|assert)\b\s*(?:that\s+)?/gi;
/** Words of a claim that are never its predicate. */
const FILLER = new Set("the a an of in on at to is are be was were it its this that these those there their and or with by for from as listed list lists table tables row rows column columns item items entry entries result results shown show shows showing displayed display marked mark says say has have offer offers offered one any every all each only none no not still now page".split(" "));

export interface QuantClause {
  clause: string;
  mode: "every" | "only" | "none";
}

/** Words, lower case, letters and digits, a plural's "s" dropped. */
const wordsOf = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));

/**
 * The goal's check clause: from its last verify verb (or its start) to the sentence's end, spaces collapsed.
 * `reported`: every quantifier word in it lies inside a reported claim (reported.ts: "it lists the rule that each
 * value in Rust has an owner"), which is words the page says, checked as text, never a claim about every item.
 */
function checkClause(goal: string): { clause: string; reported: boolean } {
  const one = goal.replace(/\s+/g, " ").trim();
  const starts = [...one.matchAll(VERIFY)].map((m) => m.index! + m[0].length);
  const from = starts.length ? starts.at(-1)! : 0;
  const rest = one.slice(from);
  const base = from + (rest.length - rest.trimStart().length);
  const clause = rest.split(/[.;!?](?=\s|$)/)[0]!.trim();
  const words = [...clause.matchAll(/\b(?:every|all|each|only|none|no)\b/gi)];
  return { clause, reported: words.length > 0 && words.every((m) => inReported(one, base + m.index!)) };
}

/**
 * The goal's quantified check clause about a list or table, or nothing: the clause from its last verify
 * verb (or the whole goal when it has none) to the sentence's end, holding every/all/each/only/no(ne) and a
 * word for a list's items. "only" when it says only; "none" for no/none; else "every". Pure.
 */
export function quantClause(goal: string): QuantClause | undefined {
  const { clause, reported } = checkClause(goal);
  if (reported) return undefined;
  const plain = clause.replace(NOT_QUANT, " ");
  if (!QUANT.test(plain) || !LIST_NOUN.test(plain)) return undefined;
  const mode = /\bonly\b/i.test(plain) ? "only" : /\b(no|none)\b/i.test(plain) && !/\b(every|all|each)\b/i.test(plain) ? "none" : "every";
  return { clause, mode };
}

/**
 * The words of a clause that may be its predicate: after "only" when it says only ("only vegetarian dishes",
 * "only an edit link"), else after the quantifier and its subject noun ("every release listed is marked
 * longterm" gives "listed is marked longterm", never "release": that every item is a release proves nothing). Pure.
 */
export function predicateWords(q: QuantClause): Set<string> {
  // The list the claim names is where, never what ("every order in the Orders table is Paid": "orders" isn't the predicate).
  const c = q.clause.replace(NOT_QUANT, " ").replace(SCOPE_PHRASE, " ");
  const m = q.mode === "only" ? /\bonly\b/i.exec(c) : /\b(every|all|each|none|no)\b(?:\s+of)?(?:\s+(?:the|these|those|its|their))?/i.exec(c);
  if (!m) return new Set();
  const after = wordsOf(c.slice(m.index + m[0].length));
  // "every" and "no": the first word after the quantifier is the subject ("every tea", "no dish").
  const rest = q.mode === "only" ? after : after.slice(1);
  return new Set(rest.filter((w) => !FILLER.has(w)));
}

const CURRENCY_ONLY = /^\s*[£$€¥₹]\s*$/;
const AMOUNT = /^\s*(?:[£$€¥₹]\s?\d[\d,.]*|\d[\d,.]*\s?[£$€¥₹])\s*$/;
const PRICE_WORDS = /\b(prices?|priced|costs?|fees?|amounts?)\b/i;
const CONTROL_ROLES = new Set(["link", "button", "menuitem", "tab", "checkbox", "switch", "radio"]);

/** Whether a predicate's words are all the claim's own predicate words (not its subject, not words it doesn't say). */
const fromClaim = (words: string, q: QuantClause) => {
  const want = predicateWords(q);
  const got = wordsOf(words).filter((w) => !FILLER.has(w));
  return got.length > 0 && got.every((w) => want.has(w));
};

/**
 * The every_item check a quantified clause gets from a step's check: its words or control as the predicate, measured
 * on every item. Only when the predicate is the claim's own ("longterm" in "every release is marked longterm"; a
 * currency sign or amount for "shows a price"), never the subject or a value the goal doesn't give. Pure.
 */
export function universalFrom(q: QuantClause, check: Check): Extract<Check, { kind: "every_item" }> | undefined {
  if (q.mode === "none") return undefined;
  if (check.kind === "text_visible") {
    if ((CURRENCY_ONLY.test(check.text) || AMOUNT.test(check.text)) && PRICE_WORDS.test(q.clause)) return { kind: "every_item", mode: q.mode, price: true };
    return fromClaim(check.text, q) ? { kind: "every_item", mode: q.mode, text: check.text } : undefined;
  }
  if (check.kind === "element_visible" && check.name) {
    if (!fromClaim(check.name, q)) return undefined;
    const role = check.role.toLowerCase();
    if (CONTROL_ROLES.has(role)) return { kind: "every_item", mode: q.mode, role, name: check.name };
    if (role === "listitem" || role === "row" || role === "cell" || role === "gridcell") return { kind: "every_item", mode: q.mode, text: check.name };
  }
  return undefined;
}

/**
 * The measured check a goal's quantified claim needs and the plan didn't give, or nothing: when the goal has a
 * quantified clause about a list or table, no step's check is already an every_item check, and the plan's last
 * check of what the page shows can be read as one (universalFrom). Pure.
 */
export function forcedUniversal(goal: string, checks: readonly Check[]): Extract<Check, { kind: "every_item" }> | undefined {
  if (checks.some((c) => c.kind === "every_item")) return undefined;
  const strict = quantClause(goal);
  const last = [...checks].reverse().find((c) => c.kind === "text_visible" || c.kind === "element_visible");
  // A price limit the goal gives ("every book shown costs under £20"): measured on every item's shown price against
  // the goal's own number. Strict only when the plan's check was a price and the goal names a list; else soft and,
  // with no list word, read only on a list its subject names (as for any claim built from the goal's words).
  const claim = boundClaim(goal);
  if (claim) {
    const fromPlan = last ? boundedUniversal(goal, last) : undefined;
    const planned = fromPlan && fromPlan !== last && fromPlan.kind === "every_item";
    const m: Extract<Check, { kind: "every_item" }> = planned ? (fromPlan as Extract<Check, { kind: "every_item" }>) : { kind: "every_item", mode: "every", price: true, bound: claim.bound, ...boundPlace(claim.clause) };
    return { ...m, ...(planned && strict ? {} : { soft: true as const }), ...(strict ? {} : { named: true as const }) };
  }
  const q = strict ?? looseQuantClause(goal);
  if (!q) return undefined;
  let m = last ? universalFrom(q, last) : undefined;
  // The plan's check isn't the claim's predicate ("no order is Failed" checked by "Delivered" showing): the goal's own
  // predicate, measured softly (no item showing it at all, or no list to tell, leaves the verdict as it was).
  if (!m) {
    const p = goalPredicate(q);
    if (p) m = { kind: "every_item", mode: q.mode, ...(p.price ? { price: true as const } : { text: p.text }), soft: true };
  }
  if (!m) return undefined;
  const about = subjectOf(q);
  const scope = scopeOf(q);
  return { ...m, ...(about ? { about } : {}), ...(scope ? { scope } : {}), ...(strict ? {} : { soft: true as const, named: true as const }) };
}

/** Words for a claim's subject that are a list's items in general, not a thing ("every item", "each result"): no subject. */
const GENERIC_SUBJECT = new Set("one ones thing things item items entry entries row rows result results record records card cards tile tiles listing listings option options element elements".split(" "));
/** Where a claim's subject ends: its place, a verb, a relative word. */
const SUBJECT_END = /^(?:in|on|under|within|inside|from|of|across|listed|shown|displayed|is|are|was|were|has|have|had|shows?|includes?|says?|displays?|offers?|contains?|mentions?|reads?|carr(?:y|ies)|costs?|that|which|who|with|must|should|can|will|does|do)$/i;
/** A word's singular: "curries" is "curry", "boxes" "box", "plans" "plan". */
const singular = (w: string) => {
  const x = w.toLowerCase();
  if (x.length > 4 && x.endsWith("ies")) return `${x.slice(0, -3)}y`;
  if (x.length > 4 && /(?:ches|shes|xes|sses|zes)$/.test(x)) return x.slice(0, -2);
  if (x.length > 3 && x.endsWith("s") && !x.endsWith("ss")) return x.slice(0, -1);
  return x;
};

/** The claim's subject noun, singular ("invoice" in "every open invoice in the table is Paid"), or nothing for "only" or a generic word. Pure. */
export function subjectOf(q: QuantClause): string | undefined {
  if (q.mode === "only") return undefined;
  const c = q.clause.replace(NOT_QUANT, " ");
  const m = /\b(?:every|all|each|none|no)\b(?:\s+of)?(?:\s+(?:the|these|those|its|their|your|my|our))?\s+(.*)$/i.exec(c);
  if (!m) return undefined;
  const ws = m[1]!.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, "")).filter(Boolean);
  const head: string[] = [];
  for (const w of ws) {
    if (SUBJECT_END.test(w)) break;
    head.push(w);
    if (head.length > 3) return undefined;
  }
  const last = head.at(-1);
  if (!last || !/^[\p{L}][\p{L}'-]*$/u.test(last)) return undefined;
  const one = singular(last.replace(/'s$|’s$/, ""));
  return GENERIC_SUBJECT.has(one) || GENERIC_SUBJECT.has(last.toLowerCase()) || FILLER.has(one) ? undefined : one;
}

/** The name of the list the claim names ("Orders" in "in the Orders table"), or nothing ("in the table"). Pure. */
export function scopeOf(q: QuantClause): string | undefined {
  const m = SCOPE_PHRASE.exec(q.clause);
  const name = m?.[1]?.trim();
  return name && !/^(?:same|whole|main|first|last|new|current|top)$/i.test(name) ? name : undefined;
}

/** Predicates that say how an item is drawn or whether it works, never words it shows ("is listed", "is visible", "works"). */
const NOT_SHOWN = /^(?:listed|shown|visible|displayed|present|there|here|correct|right|ok|okay|fine|valid|working|enabled|disabled|clickable|readable|loaded|filled(?: in)?|complete|same|different|unique|empty|blank|selected|checked|ticked|highlighted|bold|aligned|sorted|accessible|labelled|labeled)$/i;
/** The words a claim says each item shows: "Paid" in "every invoice is marked Paid", "Priority support" in "every plan includes Priority support". Pure. */
export function goalPredicate(q: QuantClause): { text: string; price?: true } | undefined {
  if (q.mode === "only") return undefined;
  const c = q.clause.replace(NOT_QUANT, " ").replace(SCOPE_PHRASE, " ").replace(/\s+/g, " ").trim();
  const quoted = /["“”'‘]([^"“”‘’]{1,60})["“”’]/.exec(c);
  const m = /\b(?:is|are)\s+(?:(?:marked|labelled|labeled|tagged|flagged|shown|listed|set|displayed)\s+(?:as\s+)?)?(.+)$/i.exec(c) ?? /\b(?:includes?|shows?|says?|has|have|displays?|offers?|contains?|mentions?|reads?|carr(?:y|ies))\s+(.+)$/i.exec(c);
  if (!m) return undefined;
  let p = (quoted && m[1]!.includes(quoted[0]) ? quoted[1]! : m[1]!).replace(/[.!?,;:]+$/, "").trim();
  p = p.replace(/^(?:a|an|the|its|their)\s+/i, "");
  const words = p.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 4 || /^(?:not|never|no|none|un)$/i.test(words[0]!) || NOT_SHOWN.test(p)) return undefined;
  if (/\b(?:and|or|but|then|if|when|after|before)\b/i.test(p)) return undefined;
  if (PRICE_WORDS.test(p) && words.length <= 2) return { text: p, price: true };
  return { text: p };
}

/**
 * A quantified claim with no word for a list ("every plan includes Priority support", "each seat shows a price"):
 * one only when it has a subject and words each item shows. Its measure reads only a list or set of cards labelled
 * by the subject (forcedUniversal's `named`), softly: one that breaks it is NOT SURE (run.ts), never a FAIL. Never
 * "only", never a claim quantClause already reads. Pure.
 */
export function looseQuantClause(goal: string): QuantClause | undefined {
  if (quantClause(goal)) return undefined;
  const { clause, reported } = checkClause(goal);
  if (reported) return undefined;
  const plain = clause.replace(NOT_QUANT, " ");
  if (!/\b(?:every|all|each|none|no)\b/i.test(plain) || /\bonly\b/i.test(plain)) return undefined;
  // The quantifier starts the claim's subject ("every plan", "no seat"), not a phrase inside its predicate ("shows no error").
  if (!/^(?:that\s+)?(?:every|all|each|none|no)\b/i.test(plain.trim())) return undefined;
  const q: QuantClause = { clause, mode: /^(?:that\s+)?(?:no|none)\b/i.test(plain.trim()) ? "none" : "every" };
  return subjectOf(q) && goalPredicate(q) ? q : undefined;
}

/**
 * Whether an every_item check measures the goal's quantified claim: its mode is the claim's (an "only" claim
 * needs "only" when it is about controls; "none" needs "none") and its predicate is the claim's own words. Pure.
 */
export function universalMeasures(goal: string, check: Check): boolean {
  if (check.kind !== "every_item") return false;
  // A price limit the goal gives: only a price check carrying that same limit measures it.
  const claim = boundClaim(goal);
  if (claim) return check.mode === "every" && check.price === true && !check.role && sameBound(check.bound, claim.bound);
  const q = quantClause(goal) ?? looseQuantClause(goal);
  if (!q) return false;
  if (q.mode === "none" ? check.mode !== "none" : check.mode === "none") return false;
  if (q.mode === "only" && check.role && check.mode !== "only") return false;
  // A claim with a price limit ("costs under £20") is never measured by a price merely showing, nor by its words.
  if (LIMIT_WORDS.test(q.clause.replace(SCOPE_PHRASE, " ")) && (check.price || PRICE_WORDS.test(q.clause))) return false;
  if (check.price) return PRICE_WORDS.test(q.clause);
  const words = check.role ? check.name ?? "" : check.text ?? "";
  return fromClaim(words, q);
}

/** Words or a number that set a limit in a claim ("under", "at most", "£20"): a price merely showing never measures it. */
const LIMIT_WORDS = /\d|\b(?:under|below|over|above|less|more|least|most|cheaper|dearer|between|up\s+to|lower|higher|exceed\w*|max(?:imum)?|min(?:imum)?)\b/i;
/** A limit word before the amount, longest first ("no more than" before "more than"). */
const BOUND_OPS: readonly [RegExp, PriceBound["op"]][] = [
  [/^(?:no|not)\s+more\s+than$/i, "<="],
  [/^(?:no|not)\s+less\s+than$/i, ">="],
  [/^(?:less|lower|cheaper)\s+than$|^(?:under|below)$/i, "<"],
  [/^at\s+most$|^up\s+to$/i, "<="],
  [/^(?:more|higher|dearer)\s+than$|^(?:over|above)$/i, ">"],
  [/^at\s+least$/i, ">="],
];
const OP_WORDS = "(?:no|not)\\s+(?:more|less)\\s+than|(?:less|lower|cheaper|more|higher|dearer)\\s+than|under|below|over|above|at\\s+most|at\\s+least|up\\s+to";
/** A limit word after the amount ("£20 or less"). */
const TAIL_OPS: readonly [RegExp, PriceBound["op"]][] = [
  [/^or\s+(?:less|under|below|lower|cheaper)$/i, "<="],
  [/^or\s+(?:more|over|above|higher)$/i, ">="],
];
const SIGN = "[£$€¥₹]";
const AMOUNT_PART = `(?:(${SIGN})\\s?(\\d[\\d,.]*)|(\\d[\\d,.]*)\\s?(${SIGN}))`;
/** An amount with no currency sign ("at least 20"): a limit only after a word for what each item costs (PLAIN_BE). */
const BARE_PART = `(\\d[\\d,.]*)`;
/** The claim ends in its limit: "<subject and verb> [limit word] <amount> [or less] [each]". */
const BOUND_END = new RegExp(`^(.*?)\\s+(?:(${OP_WORDS})\\s+)?${AMOUNT_PART}(?:\\s+(or\\s+(?:less|under|below|lower|cheaper|more|over|above|higher)))?(?:\\s+each)?\\s*$`, "i");
/** The same claim ending in a bare number ("every course costs at least 20"), read only after a cost verb (PLAIN_BE). */
const BARE_END = new RegExp(`^(.*?)\\s+(?:(${OP_WORDS})\\s+)?${BARE_PART}(?:\\s+(or\\s+(?:less|under|below|lower|cheaper|more|over|above|higher)))?(?:\\s+each)?\\s*$`, "i");
/**
 * A bare "is"/"are" before the limit ("every course is at least 20"): with no currency sign that number could be
 * anything (hours, seats, an age), so only a verb that names each item's cost or price ("costs", "is priced at",
 * "sells for", "has a price of", "price is") makes a bare number a limit.
 */
const PLAIN_BE = /^(?:is|are)$/i;
/** The verb right before the limit: the claim is about each item's price ("costs", "is priced at", "are"). */
const PRICE_VERB = /\b(?:costs?|(?:is|are)(?:\s+(?:priced|sold|selling|offered|listed|going|available)(?:\s+(?:at|for))?)?|priced(?:\s+at)?|sells?\s+for|sold\s+for|retails?\s+(?:at|for)|(?:has|have|shows?|displays?|carr(?:y|ies))\s+(?:a\s+)?price(?:\s+of)?|price\s+is|prices\s+are)$/i;
/** Words that make the claim about something else than each item's price limit, or turn it round. */
const NOT_A_LIMIT = /\b(?:not|never|no|none|nor|only|and|or|but|if|when|whenever|unless|except|without|then|than|off|save|saves|saving|discount\w*|cashback|delivery|shipping|postage|fee|fees|per)\b|n['’]t\b|\d|[£$€¥₹%]/i;
/** An amount as a number: "20", "5.99", "1,299", "1,299.00"; an unclear one ("1.299,00", "2,50", "1.299") is none. */
const amountOf = (raw: string): number | undefined => {
  if (/^\d+(?:\.\d{1,2})?$/.test(raw)) return Number(raw);
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(raw)) return Number(raw.replace(/,/g, ""));
  return undefined;
};

/**
 * The goal's price limit on every item ("every book shown costs under £20", "check all plans are £10 or less"), with the
 * clause it is in: from the last verify verb to the sentence's end, about every/all/each item (never "only", "no",
 * a count), ending in a limit word and a money amount with its currency sign, or a bare number after a verb for what
 * each item costs ("every course costs at least 20": currency "", read only from a Price or Cost column, or an Amount column of money).
 * Nothing for an amount with a unit after it ("under 20 minutes"), a bare number after a plain "is", a discount or fee ("£20 off", "save £20"), two limits, a negation, or a limit that isn't the
 * claim's end ("every order over £20 ships free"). Pure.
 */
export function boundClaim(goal: string): { bound: PriceBound; clause: string } | undefined {
  const { clause, reported } = checkClause(goal);
  if (reported) return undefined;
  const signed = BOUND_END.exec(clause);
  const bareM = signed ? null : BARE_END.exec(clause);
  const m = signed ?? (bareM ? [bareM[0], bareM[1], bareM[2], undefined, bareM[3], undefined, undefined, bareM[4]] : null);
  if (!m) return undefined;
  const [, head, opWords, signA, numA, numB, signB, tail] = m;
  if (!opWords === !tail) return undefined;
  const op = opWords ? BOUND_OPS.find(([r]) => r.test(opWords.replace(/\s+/g, " ")))?.[1] : TAIL_OPS.find(([r]) => r.test(tail!.replace(/\s+/g, " ")))?.[1];
  const value = amountOf((numA ?? numB)!);
  if (!op || value === undefined) return undefined;
  const q = /^(?:that\s+)?(every|all|each)\b(?:\s+of)?(?:\s+(?:the|these|those|its|their|your|my|our))?\s+(.+)$/i.exec(head!.trim());
  if (!q) return undefined;
  const verb = PRICE_VERB.exec(q[2]!);
  if (!verb) return undefined;
  // A bare number is a limit only after a word for what each item costs ("costs", "is priced at"), never a bare "is".
  if (!signed && PLAIN_BE.test(verb[0].trim())) return undefined;
  const subject = q[2]!.slice(0, verb.index).trim();
  const words = subject.split(/\s+/).filter(Boolean);
  // A subject of a few words, saying nothing that turns the limit round or makes it about something else.
  if (words.length > 8 || NOT_A_LIMIT.test(subject)) return undefined;
  // A verb with no subject ("all costs under £20") is fine only when the quantifier's own word is the items ("all are").
  if (!words.length && !/^(?:are|cost)$/i.test(verb[0])) return undefined;
  // A bare number has no currency (""): it is read only from a table's own Price or Cost column, or an Amount column of money (items.ts).
  return { bound: { op, value, currency: signed ? (signA ?? signB)! : "" }, clause };
}

/** The goal's price limit on every item, or nothing (boundClaim). Pure. */
export function priceBound(goal: string): PriceBound | undefined {
  return boundClaim(goal)?.bound;
}

/** Whether two price limits are the same: the same comparison, number and currency. Pure. */
export function sameBound(a: PriceBound | undefined, b: PriceBound | undefined): boolean {
  return !!a && !!b && a.op === b.op && a.value === b.value && a.currency === b.currency;
}

/** The subject and named list of a limit's clause ("book" in "every book shown costs under £20"). */
const boundPlace = (clause: string) => {
  const q: QuantClause = { clause, mode: "every" };
  const about = subjectOf(q);
  const scope = scopeOf(q);
  return { ...(about ? { about } : {}), ...(scope ? { scope } : {}) };
};

/**
 * A check's words that only stand for a price: a currency sign, an amount ("£1", "£19.99"), a limit ("under £20"), or
 * "price". `bare`: the goal's limit has no currency, so a bare limit or number ("at least 20", "30") stands in too.
 */
const priceStandIn = (t: string | undefined, bare = false) => {
  if (t === undefined) return false;
  const x = t.replace(/\s+/g, " ").trim();
  if (CURRENCY_ONLY.test(x) || AMOUNT.test(x)) return true;
  if (/^(?:a\s+)?(?:prices?|costs?)$/i.test(x)) return true;
  if (bare && new RegExp(`^(?:(?:${OP_WORDS})\\s+)?${BARE_PART}(?:\\s+or\\s+(?:less|under|below|more|over|above))?$`, "i").test(x)) return true;
  return new RegExp(`^(?:(?:${OP_WORDS})\\s+)?${AMOUNT_PART}(?:\\s+or\\s+(?:less|under|below|more|over|above))?$`, "i").test(x);
};

/**
 * A check that stands for the goal's price limit by a price's look ("£1" for "under £20": the planner's schema has no
 * way to compare numbers), rewritten to measure that limit: every item's shown price, against the goal's own number
 * (never the planner's). Only an every_item "every" check (or a text check) whose words are only a price stand-in;
 * any other check, or a goal with no limit, is given back as it is. Pure.
 */
export function boundedUniversal(goal: string, check: Check): Check {
  const claim = boundClaim(goal);
  if (!claim) return check;
  if (check.kind === "every_item") {
    if (check.mode !== "every" || check.role || check.name || !(check.price || priceStandIn(check.text, claim.bound.currency === ""))) return check;
    const { text: _text, soft: _soft, ...rest } = check;
    return { ...rest, ...boundPlace(claim.clause), price: true, bound: claim.bound };
  }
  if (check.kind === "text_visible" && priceStandIn(check.text, claim.bound.currency === "")) return { kind: "every_item", mode: "every", price: true, bound: claim.bound, ...boundPlace(claim.clause) };
  return check;
}
