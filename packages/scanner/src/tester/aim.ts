/**
 * A press on a drawn screen (click_at) aimed somewhere else than the same drawn label was pressed
 * before in this step: on a keypad painted on a canvas, "5" pressed at one key and then, ten presses on,
 * at the key below it. The picture and the page agree (CSS pixels, the ruler on the picture); the AI's
 * reading of a point drifts. So the second aim at a label already pressed elsewhere is said back once,
 * with the point it was pressed at, before anything is pressed: the AI presses there, or gives its new
 * point again (a keypad that shuffles its keys, a drawing that moved) and that one is pressed.
 *
 * Only a plain or double press of the same words, with nothing between that moves the screen (a scroll,
 * a drag, another page). Never a verdict: it only asks again.
 *
 * No AI, no page: plain functions.
 */
import type { CachedAction } from "./types.ts";

/** Farther than this (CSS px, on either axis) from where the same label was pressed: said back. */
export const AIM_DRIFT_PX = 24;

/** The kinds of action after which a drawn label may sit elsewhere: positions before them aren't compared. */
const MOVES = new Set(["scroll", "scroll_to", "navigate", "back", "drag", "drag_at", "switch_tab", "slide"]);

const norm = (s: string | undefined) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Why this point press should be checked first, or nothing. `warned` holds the aims already said back
 * in this step (each said once: the same answer again is pressed).
 */
export function aimDrift(action: { type: string; x?: unknown; y?: unknown; what?: unknown; press?: unknown }, done: readonly CachedAction[], warned: Set<string>): string | undefined {
  if (action.type !== "click_at" || (action.press !== undefined && action.press !== "double")) return undefined;
  const x = Number(action.x);
  const y = Number(action.y);
  const what = norm(typeof action.what === "string" ? action.what : "");
  if (!what || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  for (let i = done.length - 1; i >= 0; i--) {
    const d = done[i]!;
    if (MOVES.has(d.type)) return undefined;
    if (d.type !== "click_at" || (d.press !== undefined && d.press !== "double")) continue;
    if (norm(d.what) !== what) continue;
    const dx = Math.abs(d.x - x);
    const dy = Math.abs(d.y - y);
    if (dx <= AIM_DRIFT_PX && dy <= AIM_DRIFT_PX) return undefined;
    const key = `${what}\u0000${Math.round(x)},${Math.round(y)}`;
    if (warned.has(key)) return undefined;
    warned.add(key);
    return `Not pressed yet: you pressed '${String(action.what).slice(0, 40)}' at (${Math.round(d.x)}, ${Math.round(d.y)}) earlier in this step, and now aim at (${Math.round(x)}, ${Math.round(y)}), ${Math.round(Math.max(dx, dy))} px away. Read the picture again: if '${String(action.what).slice(0, 40)}' is still drawn where you pressed it, press it there; if it has moved, give the new point again and it is pressed.`;
  }
  return undefined;
}
