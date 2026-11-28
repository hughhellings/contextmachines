/**
 * Screen sizes a test runs at, as presets: a test keeps its own (cache.ts SavedTest
 * `viewport`), the terminal takes `--viewport <name>` and the app's test editor a select. One table,
 * used by the CLI, the app and the engine. Mobile and tablet run with touch and the mobile layout
 * (record.ts sizeOptions), as `--phone` always has. The size is set when the browser opens and never
 * changes during a run.
 */

export const VIEWPORT_NAMES = ["desktop", "desktop-hd", "mobile", "tablet"] as const;
export type ViewportName = (typeof VIEWPORT_NAMES)[number];

/** A page's size for a run: its preset's name, and touch with the mobile layout for a phone or a tablet. */
export interface Viewport {
  width: number;
  height: number;
  touch?: boolean;
  name?: ViewportName;
}

export const VIEWPORTS: Readonly<Record<ViewportName, Readonly<{ width: number; height: number; touch: boolean; label: string }>>> = {
  desktop: { width: 1280, height: 800, touch: false, label: "Desktop" },
  "desktop-hd": { width: 1920, height: 1080, touch: false, label: "Desktop HD" },
  mobile: { width: 390, height: 844, touch: true, label: "Mobile" },
  tablet: { width: 768, height: 1024, touch: true, label: "Tablet" },
};

/** The size a run gets with no preset said. */
export const DEFAULT_VIEWPORT: ViewportName = "desktop";

/** A preset's name, as typed or as saved; undefined when it isn't one (case and spaces don't matter). */
export function viewportName(raw: unknown): ViewportName | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  return (VIEWPORT_NAMES as readonly string[]).includes(v) ? (v as ViewportName) : undefined;
}

/** The page size for a preset, as the engine takes it (RunOptions.viewport). */
export function viewportOf(name: ViewportName): Viewport {
  const p = VIEWPORTS[name];
  return { width: p.width, height: p.height, ...(p.touch ? { touch: true } : {}), name };
}

/** How a size is said to a person: "Tablet 768 × 1024". */
export function viewportWords(v: Pick<Viewport, "width" | "height" | "name">): string {
  return `${v.name ? `${VIEWPORTS[v.name].label} ` : ""}${v.width} × ${v.height}`;
}

/** The terminal's "doesn't take that" line for --viewport. */
export const VIEWPORT_CHOICES = VIEWPORT_NAMES.map((n) => `${n} (${VIEWPORTS[n].width} × ${VIEWPORTS[n].height})`).join(", ");

/**
 * The terminal's size flags: `--viewport <name>`, or `--phone` (kept: it is `--viewport mobile`).
 * Nothing said: no name (a saved test then runs at its own size, a new one at desktop).
 */
export function viewportFromFlags(flags: { viewport?: unknown; phone?: unknown }): { name?: ViewportName } | { error: string } {
  if (flags.viewport === undefined) return flags.phone === true ? { name: "mobile" } : {};
  const name = viewportName(flags.viewport);
  if (!name) return { error: `--viewport takes ${VIEWPORT_CHOICES}${typeof flags.viewport === "string" && flags.viewport.trim() ? `, not "${flags.viewport.trim().slice(0, 40)}"` : ""}.` };
  if (flags.phone === true && name !== "mobile") return { error: `--phone is --viewport mobile: it doesn't go with --viewport ${name}. Pick one.` };
  return { name };
}
