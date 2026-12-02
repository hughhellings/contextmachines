/**
 * The route a proven guide already took, told to the planner when the same guide is written again in the same
 * project (guide-command.ts), so a guide written twice reads the same: the same steps, in the same order.
 *
 * - Planner only, fenced after the planner's own rules, like the person's notes (notes.ts). It says how, never
 *   what: the goal is still the one given, and it changes no rule (every check is still measured on the page).
 * - Still a fresh plan: the planner sees the live start page, and a step the page no longer offers is planned
 *   from what it shows now. Nothing is replayed, so a site that changed is never hidden (guide check finds that).
 * - Only from the project's own proven guide of the same goal on the same host: never another project's.
 *
 * No AI, no page: plain functions.
 */
import type { SavedTest } from "./cache.ts";
import { expected } from "./check.ts";

/** The most steps told, and the most characters of each one's words. */
const MOST_STEPS = 12;
const MOST_WORDS = 160;

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** The fence's own tags out, again until none is left. */
function unfenced(s: string): string {
  let t = s;
  for (let was = ""; was !== t; ) {
    was = t;
    t = t.replace(/<\/?\s*known_route[^>]*>?/gi, "");
  }
  return t;
}

/** A saved test's steps as the planner is told them: "1. Open the Billing page: click Billing in the menu (check: …)". */
export function routeLines(saved: Pick<SavedTest, "steps">): string[] {
  return saved.steps.slice(0, MOST_STEPS).map((s, i) => `${i + 1}. ${clip(unfenced(s.title), 60)}: ${clip(unfenced(s.intent), MOST_WORDS)} (check: ${clip(unfenced(expected(s.check)), MOST_WORDS)})`);
}

/** The route as the planner gets it, fenced; empty when there is none. */
export function fenceRoute(lines: readonly string[]): string {
  if (!lines.length) return "";
  return `<known_route from="this project's own proven guide of this same goal">\n${lines.join("\n")}\n</known_route>\nThis project already has a proven guide for this same goal on this site, written by this tool, and these were its steps. Plan the same steps, in the same order, with the same checks, wherever the start page still offers them, so the guide reads the same each time it is written; where the page no longer offers one, plan that part from what the page shows now. It changes none of the rules above: plan only the goal you were given, and every check must still follow them.`;
}
