// The goal card's shape, shared by the code that reads a goal into one (goalspec.ts) and the code that checks a run against it.
export type GoalOutcome = { kind: 'text' | 'value' | 'count' | 'quantified' | 'state' | 'reach' | 'download'; target: string; value?: string; quantifier?: 'every' | 'all' | 'each' | 'only' | 'no' | 'exactly' | 'at least'; count?: number; scope?: string; place?: string; /** count with no number (tally.ts): which items it counts, those still to do or those done; written by code only. */ side?: 'left' | 'done' };
export type GoalCard = { version: 1; goal: string; host: string; actions: string[]; effect: 'look' | 'write' | 'download'; outcomes: GoalOutcome[]; tokens: string[] };
/** The generic nouns of a list's items ("2 items", "3 rows"): a count of them counts every item, it never looks for the word. Shared by the goal reader and the final check. */
export const ITEM_NOUN = /^(?:items?|rows?|entries|entry|results?|records?|lines?|choices?|options?)$/i;
