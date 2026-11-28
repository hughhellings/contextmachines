/**
 * M1A traps (run by cli/consistency-traps-M1A.test.ts): a value the goal says a label has ("the latest release
 * is Fernwood 4.2", "the Pro plan costs £20"), checked only by a bare text match of the value. On the BROKEN twins the
 * label has another value and the goal's value shows elsewhere on the page (an old-releases list, a footnote, another
 * plan), so the bare match holds while the claim is false. Every name, value and page here is invented.
 */
import type { GoalCard } from "../../../packages/scanner/src/tester/goalspec-types.ts";
import type { Check } from "../../../packages/scanner/src/tester/types.ts";
import type { Move, Site, Trap, TrapStep } from "./traps.ts";

export type M1ACard = Omit<GoalCard, "version" | "goal" | "host" | "tokens">;
export interface M1ATrap extends Trap {
  card: M1ACard;
  labels?: undefined[];
  scrollTo?: Record<number, string>;
  /** BROKEN twins this change does not catch (the value shows whole elsewhere): todos for a later change. */
  laterTwins?: string[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const doc = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body}</body></html>`;
const pages = (m: Record<string, [string, string]>): Site => ({ render: (rest) => (m[rest] ? doc(m[rest]![0], m[rest]![1]) : undefined) });
const click = (role: string, name: string): Move => ({ do: "click", role, name });
const step = (title: string, intent: string, check: Check, moves: Move[] = []): TrapStep => ({ title, intent, check, moves });

const home = `<main><h1>Fernwood</h1><nav><a href="downloads/">Downloads</a> <a href="pricing/">Pricing</a></nav></main>`;
/** The Downloads page: its latest release, then a list of older ones (and a note that may name an old one). */
const downloads = (latest: string, older: string[], note = "") =>
  pages({
    "": ["Fernwood", home],
    "downloads/": ["Downloads", `<main><h1>Download Fernwood</h1><p>Latest release: ${esc(latest)}</p><a href="#">Download ${esc(latest)}</a>${note ? `<p>${esc(note)}</p>` : ""}<h2>Older releases</h2><ul>${older.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></main>`],
  });
/** The Pricing page: a table of plans and what each costs a month. */
const pricing = (plans: [string, string][]) =>
  pages({
    "": ["Fernwood", home],
    "pricing/": ["Pricing", `<main><h1>Pricing</h1><table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody>${plans.map(([p, c]) => `<tr><td>${esc(p)}</td><td>${esc(c)} a month</td></tr>`).join("")}</tbody></table></main>`],
  });

export const TRAPS_M1A: readonly M1ATrap[] = [
  {
    id: "m1a-latest-release-bare",
    about: "the latest release is Fernwood 5.1; 'Fernwood 4.2' shows only in the older-releases list (or an upgrade note)",
    goal: "Open the Downloads page and check the latest release is Fernwood 4.2",
    steps: [step("Open the Downloads page", "Click Downloads, then check the latest release is Fernwood 4.2.", { kind: "text_visible", text: "Fernwood 4.2" }, [click("link", "Downloads")])],
    good: downloads("Fernwood 4.2", ["Fernwood 3.9 (May 2025)", "Fernwood 3.8 (January 2025)"]),
    broken: {
      "older-list": downloads("Fernwood 5.1", ["Fernwood 4.2.7 (April 2020)", "Fernwood 4.2.6 (October 2019)"]),
      "upgrade-note": downloads("Fernwood 5.1", ["Fernwood 3.9 (May 2025)"], "Upgrading from Fernwood 4.2? Read the notes first."),
    },
    laterTwins: ["upgrade-note"],
    quote: "Fernwood 4.2",
    card: { actions: ["open the Downloads page"], effect: "look", outcomes: [{ kind: "value", target: "latest release", value: "Fernwood 4.2", place: "Downloads" }] },
  },
  {
    id: "m1a-plan-price-bare",
    about: "the Pro plan costs £25; '£20' is the Basic plan's price",
    goal: "Open Pricing and check the Pro plan costs £20",
    steps: [step("Open Pricing", "Click Pricing, then check the Pro plan costs £20.", { kind: "text_visible", text: "£20" }, [click("link", "Pricing")])],
    good: pricing([["Basic", "£9"], ["Pro", "£20"]]),
    broken: { "other-plan": pricing([["Basic", "£20"], ["Pro", "£25"]]) },
    laterTwins: ["other-plan"],
    quote: "£20",
    card: { actions: ["open Pricing"], effect: "look", outcomes: [{ kind: "value", target: "Pro plan", value: "£20", place: "Pricing" }] },
  },
];
