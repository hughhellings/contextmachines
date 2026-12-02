/**
 * The goal card for a run (packages/scanner/src/tester/goalspec.ts): read once, kept, shown before the run as
 * "I will check: …", saved with the test, and handed to the run as `goalCard`. It decides no verdict here.
 * Where it comes from, first that fits:
 *   1. the saved test's own card, read under these card rules, for this host and this goal's wording;
 *   2. the card cache (<out>/.goal-cards.json, git-ignored), by normalised sentence + host + card rules;
 *   3. one ask of the AI, when this run plans (a fresh run, a re-plan): never on a replay, which stays AI-free;
 *   4. the card built by code from the goal's tokens.
 * Only an AI-made card is cached, so a later planning run still asks.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CARD_RULES_VERSION, cacheCard, cachedCard, cardByCode, cardLine, cardQuestion, GOAL_CARD_SCHEMA, GOAL_CARD_SYSTEM, readGoal, reusable, type GoalCard } from "../packages/scanner/src/tester/goalspec.ts";
import type { SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { Ai } from "./ai.ts";

export const CARD_CACHE = ".goal-cards.json";

export type CardSource = "saved" | "cached" | "ai" | "asked again" | "code";

/** The card cache's file in the output folder. */
export const cardCacheFor = (outDir: string) => join(outDir, CARD_CACHE);

/** An AI's JSON answer, a ```json fence around it aside. */
export function parseJson(text: string): unknown {
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
}

/** The output folder's .gitignore leaves `name` out (only adds a line): a cache kept only for reuse. */
export function ignoreInOut(outDir: string, name: string): void {
  try {
    mkdirSync(outDir, { recursive: true });
    const file = join(outDir, ".gitignore");
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (text.split(/\r?\n/).some((l) => l.trim().replace(/^\//, "") === name)) return;
    appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}${name}\n`);
  } catch {
    // a folder that can't be written: the cache is only for reuse
  }
}

/** The output folder's .gitignore leaves the card cache out (only adds a line). */
export const ignoreCardCache = (outDir: string) => ignoreInOut(outDir, CARD_CACHE);

/** The AI's one ask for a card: the goal alone, never the page. */
export const cardAsk = (ai: Pick<Ai, "ask">, goal: string) => async (problem?: string) => parseJson((await ai.ask(GOAL_CARD_SYSTEM, cardQuestion(goal, problem), GOAL_CARD_SCHEMA)).text);

/**
 * The card for this run. `plans`: the run will ask the AI to plan (so one more ask for the card is fine);
 * `cacheFile`: undefined to neither read nor write a cache.
 */
export async function goalCardFor(o: { goal: string; url: string; ai?: Pick<Ai, "ask">; plans: boolean; saved?: Pick<SavedTest, "goalCard" | "goalCardRules">; cacheFile?: string }): Promise<{ card: GoalCard; source: CardSource }> {
  const host = new URL(o.url).host;
  const own = o.saved?.goalCardRules === CARD_RULES_VERSION ? reusable(o.saved.goalCard, o.goal, host) : undefined;
  if (own) return { card: own, source: "saved" };
  const kept = o.cacheFile ? cachedCard(o.cacheFile, o.goal, host) : undefined;
  if (kept) return { card: kept, source: "cached" };
  if (!o.plans || !o.ai) return { card: cardByCode(o.goal, host), source: "code" };
  const read = await readGoal(o.goal, host, cardAsk(o.ai, o.goal));
  if (o.cacheFile && read.how !== "code") {
    try {
      cacheCard(o.cacheFile, read.card);
    } catch {
      // the cache is only for reuse
    }
  }
  return { card: read.card, source: read.how };
}

/** The line shown before the run. */
export const cardShown = (card: GoalCard) => cardLine(card);
