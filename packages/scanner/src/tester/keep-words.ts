// What a goal's own words say about keeping or changing a record: pure, no page code, so a goal reader
// (goalspec.ts) and the saved-test reader (cache.ts) never reach the browser modules. proof.ts re-exports these.

/** Words of a goal that ask for a change to be kept: saved, stored, persisted, still there after a reload. */
const SAYS_KEEP = /\b(?:sav(?:e|es|ed|ing)|keep(?:s|ing)?|kept|persist\w*|stor(?:e|es|ed|ing)|remember\w*|reload\w*|refresh\w*|reopen\w*|re-open\w*|still\s+(?:there|shows?|listed)|come\s+back)\b/i;

/** The goal says, in its own words, that something must be saved or kept (never inferred from "add" alone). Pure. */
export function saysKeep(goal: string): boolean {
  return SAYS_KEEP.test(goal);
}

/** Verbs that change a record the site keeps (a name changed, a row deleted, a plan cancelled, a switch turned on). */
export const CHANGES_RECORD = /\b(?:add|change|update|edit|rename|delete|remove|archive|upload|subscribe|unsubscribe|invite|book|cancel|assign|attach|enable|disable|toggle|mark|star|favou?rite|pin|move|drag|reorder|approve|reject|publish|pay|order|buy|purchase|join|follow|like|vote|rate|review|reply|comment|share|import|apply|activate|deactivate|reset)(?:s|es|ing|ed|d|red|ped)?\b|\bturn(?:s|ed|ing)?\s+(?:it\s+|them\s+)?(?:on|off)\b|\bset\s+up\b/i;


/** The goal names a verb that changes a record the site keeps (CHANGES_RECORD). Pure. */
export const changesRecord = (goal: string): boolean => CHANGES_RECORD.test(goal);
