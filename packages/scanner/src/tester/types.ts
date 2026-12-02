/**
 * The agentic tester's words: a plan of steps, each with a check the browser measures; the one action
 * the AI may ask for at a time; and what each step and the whole test came to. No browser and no AI
 * here: the loop (run.ts) is handed its planner and its actor as functions.
 */
import type { A11yResult } from "./a11y.ts";
import type { ViewportName } from "./viewport.ts";
import type { GoalCard } from "./goalspec-types.ts";

/** A price limit a claim gives ("under £20"): how each price compares with `value`, in the currency `currency` (its sign). */
export interface PriceBound {
  op: "<" | "<=" | ">" | ">=";
  value: number;
  currency: string;
}

/** What a step must leave true, measured by the browser (check.ts). The AI never decides pass or fail of a measured check; a judged one is labelled. */
export type Check =
  /**
   * `inView`: the words must show inside the window, not only on the page (a goal that brings them into view; measured.ts).
   * `mended`: the tester wrote it in place of a FACT question plan's check (answer.ts mendGuessedChecks): its miss shows
   * nothing about the site. Kept in a saved test, never read from a plan.
   */
  | { kind: "text_visible"; text: string; inView?: boolean; mended?: true }
  | { kind: "url_contains"; text: string; mended?: true }
  /** `count`: exactly this many of that role and name show (every match counted, name whole, case aside): "three Delete buttons". */
  | { kind: "element_visible"; role: string; name: string; inView?: boolean; count?: number; /** With count: the items are the only ones in their list ("only pears is listed"), set from the words (count-items.ts markOnly). */ only?: boolean; /** Only an element of this very role holds it: never words on screen standing for one (check.ts). */ ownRole?: true }
  | { kind: "title_contains"; text: string }
  /**
   * A control's state, measured: the element by role and name (or, with no name, every one of that role
   * showing) is ticked, chosen, pressed or open, read from the DOM (checked, aria-checked, aria-selected,
   * aria-pressed, aria-expanded, a select's chosen option), never from the AI.
   */
  | { kind: "element_state"; role: string; name: string; state: ElementState; /** With no name: at least this many of the role must show in the state ("both" = 2); without it, every one showing. */ count?: number }
  /**
   * What a field holds now, measured: the text box, combobox, spin button or search box by role and name
   * has this value (its input value, or a select's chosen option), case and spaces aside. Page text never
   * shows a field's value, so this is how a date picked or a value filled in is read.
   */
  | { kind: "field_value"; role: string; name: string; value: string }
  /** The sign-in form is gone: no password field shows. What a sign-in (test --setup) checks when its goal names nothing to check. */
  | { kind: "password_gone" }
  /**
   * Signed in, measured (never judged): no password field and no code field shows, the page says
   * nothing like "check your email" or "wrong password", and the account's own signed-in check holds
   * (`text` visible, or the address contains `url`). `left`: the sign-in page's path, which the address
   * must have left (only when the run started on it). What a test account's sign-in ends with.
   */
  | { kind: "signed_in"; text?: string; url?: string; left?: string }
  /** The page's main video is playing: its time moves on while it is watched, and it isn't paused. */
  | { kind: "video_playing" }
  /** The page's main video is paused: it has played (its time isn't 0) and its time stands still. */
  | { kind: "video_paused" }
  /**
   * Judged, not measured: an AI that sees only the final screen decides whether `claim` holds (one
   * plain sentence, at most 200 characters). Only where no measured check can show it (a total being
   * right, what a chart draws). Its pass is always labelled "judged by AI", and its verdict never kept.
   */
  | { kind: "judged"; claim: string }
  /** A file this run downloaded holds these words (read from the file itself: a CSV, JSON, text or PDF). */
  | { kind: "download_contains"; text: string }
  /**
   * Exactly these words carry this format on the page (bold, italic, underline or strikethrough), measured
   * in its DOM: every letter of them formatted, the words right beside them not. Inside an editor when one holds them.
   */
  | { kind: "text_formatted"; text: string; format: string }
  /**
   * A claim about every item of a list or table, measured (items.ts): "every" shown item shows `text` (whole
   * words), shows a price (`price`), or has a shown control `role` named `name`; "only": every item shows
   * `text`, or its only controls are that one; "none": no shown item does. At least one item must show. The
   * list is the one the items match most, or the one named `within` (its label, caption or heading).
   */
  | {
      kind: "every_item";
      mode: "every" | "only" | "none";
      text?: string;
      price?: true;
      role?: string;
      name?: string;
      within?: string;
      /** The claim's subject noun ("invoice"): a list labelled by it is the one the claim is about (quantify.ts). */
      about?: string;
      /** The scope the goal names ("Orders" in "in the Orders table"): a list labelled by it is the one meant. */
      scope?: string;
      /** Built from the goal's own words (not the plan's check): one that can't be settled leaves the verdict as it was. */
      soft?: true;
      /** The claim names no list ("every plan"): only a list or set of cards labelled by its subject or scope is read. */
      named?: true;
      /**
       * A price limit from the goal's own words ("under £20": op "<", value 20, currency "£"), with `price`: every item's
       * shown price must meet it, read by code (items.ts). Never taken from the planner's text (quantify.ts priceBound).
       */
      bound?: PriceBound;
    }
  | { kind: "none" };

export const CHECK_KINDS = ["text_visible", "url_contains", "element_visible", "element_state", "field_value", "title_contains", "password_gone", "signed_in", "video_playing", "video_paused", "judged", "download_contains", "text_formatted", "every_item", "none"] as const;

/** The states an element_state check measures. */
export const ELEMENT_STATES = ["checked", "unchecked", "selected", "pressed", "expanded", "collapsed", "disabled", "enabled"] as const;
export type ElementState = (typeof ELEMENT_STATES)[number];

/** The roles a field_value check reads a value from. */
export const FIELD_ROLES = ["textbox", "combobox", "spinbutton", "searchbox"] as const;

/** The formats a text_formatted check measures. */
export const TEXT_FORMATS = ["bold", "italic", "underline", "strikethrough"] as const;

/** Checks with nothing to say but their kind. */
export const BARE_CHECKS = ["none", "password_gone", "video_playing", "video_paused"] as const;

/**
 * What kind of step the planner says a step is (steplabel.ts): it only ever adds to what the step's words
 * and the browser require, never lowers it. A step without one is held to its words alone, as before.
 */
export const STEP_LABELS = ["look", "press", "fill", "fill-and-save", "download"] as const;
export type StepLabel = (typeof STEP_LABELS)[number];

export interface PlannedStep {
  /** A few words for the checklist: "Open the docs". */
  title: string;
  /** What to do, for the actor: "Click the Docs link in the header". */
  intent: string;
  check: Check;
  /** The card's kind, when the plan came from the app's cards (shown live; the AI's own plans have none). */
  kind?: "act" | "assert" | "login";
  /**
   * More measured checks the step must also meet, each measured on the page the step ends on and
   * against the page as the step began (held before it: proves little): the checks of the step it was
   * folded from (run.ts foldLooks), so "act; then look" and "act and look" are judged the same. The step
   * fails when any of them fails. Never a judged check.
   */
  also?: Check[];
  /** The planner's typed label for the step (steplabel.ts): adds needs, never removes one. None in tests saved before labels. */
  does?: StepLabel;
}

/** The one thing the actor may ask for next. A ref names an element of the latest snapshot ("e12"). */
export type Action =
  | { type: "click"; ref: string; /** Said with a press again after a fill nudge (fill.ts): why the fields stay empty. */ why?: string; /** Keys held down for the click (a Shift-click that extends a selection). */ mods?: Modifier[] }
  /** The pointer moved over it, nothing pressed: a menu that opens only on hover. */
  | { type: "hover"; ref: string; /** With no number (a menu's name drawn as plain words, which only hover opens): its words, exactly as the page shows them. */ text?: string }
  | { type: "fill"; ref: string; value: string }
  | { type: "select"; ref: string; value: string }
  /** Typed into what has keyboard focus (a search box a shortcut or a click just opened): no ref. */
  | { type: "type"; value: string }
  | { type: "press"; key: string; why?: string }
  /** With a ref: scrolls that box (a list or panel that scrolls by itself), not the page. */
  | { type: "scroll"; direction: "up" | "down"; ref?: string }
  | { type: "navigate"; url: string }
  /** The browser waits for the page to change and settle; with text, until those words show; with a ref, until that element is enabled. Bounded. */
  | { type: "wait"; ms: number; text?: string; ref?: string }
  // More verbs, each through the same site guard and buy/post gate as a click.
  /** The browser's Back: to the page before, on the same site only. */
  | { type: "back" }
  /** With `text`: those words selected inside it (a word in an editor, before its Bold button), as a double-click or a drag across them would. */
  | { type: "dblclick"; ref: string; mods?: Modifier[]; text?: string }
  /** A right-click: a site's own context menu. */
  | { type: "rightclick"; ref: string; mods?: Modifier[] }
  /** Pressed and held (pointer down, `ms` waited, pointer up), for a long-press menu or action. */
  | { type: "long_press"; ref: string; ms?: number }
  /** A checkbox, radio or switch set on (check) or off (uncheck): nothing done when it already is. */
  | { type: "check"; ref: string }
  | { type: "uncheck"; ref: string }
  /**
   * Scrolls until these words of the page show: nothing pressed. Words not on the page yet are
   * scrolled for, as a person scrolls an endless list or one that draws only the rows in view; with a
   * ref, the list that element is in.
   */
  | { type: "scroll_to"; text: string; ref?: string }
  // The widget verbs (widgets.ts), each through the same site guard and deny list as a click.
  /** A file given to a file field, its "Browse" button or a drop zone: a built-in sample (csv, json, png, pdf, txt, auto) or a file path the person's own words give. */
  | { type: "upload"; ref: string; value: string }
  /**
   * That element (by its ref, or with no ref by its words, `text`) dragged onto `to`: another ref, or
   * the words of where it goes (a column's name), as drop places rarely have a number.
   */
  | { type: "drag"; ref: string; to: string; text?: string }
  /** That element dragged by "x,y" pixels (right and down; negative: left and up). */
  | { type: "drag_at"; ref: string; value: string }
  /** A slider set to a number. */
  | { type: "slide"; ref: string; value: string }
  /** Tab n (from 1) shown: a window the page opened, or the first again. */
  | { type: "switch_tab"; value: string }
  /** A link or button pressed that downloads a file, and the file read. */
  | { type: "download"; ref: string }
  /** A press at a point of the picture (CSS pixels of the screen), for what is only drawn (a canvas, a chart, a map): only in a step that had a picture. `what`: the words the AI sees drawn there, checked by the same deny rules as a button's. */
  | { type: "click_at"; x: number; y: number; what: string; press?: PointPress; by?: string }
  | { type: "done" }
  | { type: "stuck"; why: string };

export const ACTION_TYPES = ["click", "hover", "fill", "select", "type", "press", "scroll", "navigate", "wait", "back", "dblclick", "rightclick", "check", "uncheck", "scroll_to", "upload", "drag", "drag_at", "slide", "switch_tab", "download", "click_at", "long_press", "done", "stuck"] as const;

/** Widget verbs that act on an element by its ref and take a value (or, for drag, a second ref). */
export const WIDGET_VERBS = ["upload", "drag", "drag_at", "slide", "download"] as const;

/** Verbs that act on an element by its ref, as click does. */
export const POINTER_VERBS = ["click", "hover", "dblclick", "rightclick", "check", "uncheck", "long_press"] as const;

/** The keys that may be held for a click, a double-click or a right-click (Playwright's names). */
export const MODIFIERS = ["Alt", "Control", "ControlOrMeta", "Meta", "Shift"] as const;
export type Modifier = (typeof MODIFIERS)[number];

/** How long a long press holds by default, and the bounds of one asked for. */
export const LONG_PRESS_MS = 800;
export const LONG_PRESS_MIN_MS = 200;
export const LONG_PRESS_MAX_MS = 5000;

/** A long press's hold, from what was asked (missing or 0: the default), kept in bounds. */
export function holdMs(ms: unknown): number {
  const n = typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? Math.round(ms) : LONG_PRESS_MS;
  return Math.min(LONG_PRESS_MAX_MS, Math.max(LONG_PRESS_MIN_MS, n));
}

/**
 * Keys to hold for a click, from words like "Shift", "Control+Shift", "ctrl", "cmd" (each once,
 * in a fixed order); undefined when any part isn't one of them, [] when there are none.
 */
export function modifiersFrom(words: unknown): Modifier[] | undefined {
  if (Array.isArray(words)) words = words.join("+");
  if (typeof words !== "string") return words === undefined ? [] : undefined;
  const parts = words.split(/[+,\s]+/).map((p) => p.trim().toLowerCase()).filter(Boolean);
  const alias: Record<string, Modifier> = { alt: "Alt", option: "Alt", opt: "Alt", control: "Control", ctrl: "Control", meta: "Meta", cmd: "Meta", command: "Meta", controlormeta: "ControlOrMeta", shift: "Shift" };
  const got = new Set<Modifier>();
  for (const p of parts) {
    const m = alias[p];
    if (!m) return undefined;
    got.add(m);
  }
  return MODIFIERS.filter((m) => got.has(m));
}

/**
 * An element as it can be found again on another run: by its role and accessible name, the nth of
 * those. A plain clickable row has role "item" (its name is its words). The rest is optional, and
 * only used by saved tests with matching rules 2 (cache.ts): what it is inside, a link's address or
 * its words when role and name alone won't find it, its test id, and how many matched when it was saved.
 */
export interface Target {
  /** An ARIA role, or "item" (a plain row of words), or "box" (a drawn box with no role and no name: found again by `near`, `nth` and `of` among such boxes, never by role). */
  role: string;
  name: string;
  nth: number;
  /** The nearest named element (or open widget) it is inside: an item is looked for there. */
  within?: { role: string; name: string };
  /** A link's own address (same site, nothing secret in it), for one hidden from roles or with no name. */
  href?: string;
  /** Its first visible words (masked), for one with neither a name nor an address. */
  text?: string;
  /** Where it sits, when several share its role and name: the heading it is under ("h:Invoice B") or its row's other words ("r:…"). */
  near?: string;
  /** Its data-testid (or data-test, data-qa): when saved, it must match exactly one element. */
  testid?: string;
  /** How many matched its role and name when it was saved: a different count now means it can't be told which is meant. */
  of?: number;
  /** It is inside an embedded page of the same site: that frame's path (no query, masked), and which of the frames with that path. */
  frame?: { path: string; nth: number };
}

/** An action as it was done, kept for replay: its element by role and name, never a ref, a snapshot or a typed secret. */
export type CachedAction =
  | { type: "click"; target: Target; /** Keys held for it. */ mods?: Modifier[]; /** The press a guide stopped before (a send, an invite, a delete): found and shown on replay, never pressed; the run stops there. */ stop?: true; /** That stop was refused as a form's send to the site's owners (act.ts FORM_SEND): its replay says so again. */ sends?: true }
  | { type: "hover"; target: Target }
  | { type: "fill"; target: Target; value: string; /** A plainly fake test value the browser made up (the actor said "auto"). */ madeUp?: true }
  | { type: "select"; target: Target; value: string; madeUp?: true }
  /** Typed into what had focus: `into` is that element when it could be named, focused again on replay; without it, whatever has focus then. */
  | { type: "type"; value: string; into?: Target; madeUp?: true }
  | { type: "press"; key: string }
  | { type: "scroll"; direction: "up" | "down"; /** The box scrolled, when not the page. */ target?: Target }
  | { type: "navigate"; url: string }
  | { type: "wait"; ms: number }
  | { type: "back" }
  | { type: "dblclick" | "rightclick" | "check" | "uncheck"; target: Target; /** Keys held for a double-click or right-click. */ mods?: Modifier[]; /** dblclick: the words selected inside it. */ text?: string }
  /** Pressed and held for `ms`. */
  | { type: "long_press"; target: Target; ms: number }
  | { type: "scroll_to"; text: string; /** The list scrolled, when not the page. */ target?: Target }
  | { type: "upload"; target: Target; value: string }
  /** What is dragged (its element, or its words) and where it is dropped (an element, or words). */
  | { type: "drag"; target?: Target; from?: string; to?: Target; onto?: string }
  | { type: "drag_at"; target: Target; value: string }
  | { type: "slide"; target: Target; value: string }
  | { type: "switch_tab"; value: string }
  | { type: "download"; target: Target }
  /** A press at a point, with the words of what was there (replayed only where the same words are, at the same screen size). `what`: the words the AI saw drawn there; `vw`/`vh`: the screen's size. */
  | { type: "click_at"; x: number; y: number; name: string; what?: string; vw?: number; vh?: number; press?: PointPress; by?: string };

/**
 * How a point of the picture is pressed (click_at): a left click when unset; "right", a right-click (a
 * context menu); "double", a double click; "drag", pressed there and dragged by `by` ("x,y" pixels);
 * "hover", the pointer moved there and nothing pressed (a caption or a menu shown only on hover).
 * The actor asks for them as rightclick_at, dblclick_at, drag_at and hover_at with a point.
 */
export type PointPress = "right" | "double" | "drag" | "hover";

export type StepVerdict = "passed" | "failed" | "blocked" | "not_sure" | "skipped";
export type TestVerdict = "pass" | "fail" | "blocked" | "not_sure";

/** One thing done inside a step, as a person would say it: "Clicking on 'Docs' link". */
export interface SubAction {
  label: string;
  /** Seconds into the video. */
  at: number;
  /** It was tried and didn't work: why (the step goes on). */
  error?: string;
  /** Replayed from the saved test, with no AI asked. */
  cached?: true;
  /** A safety stop: it was not done. */
  blocked?: true;
  /** What a guide needs about it (a click, fill, select, press or open that worked): where it was on screen, and its photo. */
  record?: ActionRecord;
}

/** What a guide needs about one action: what was pressed or filled, where it was on screen, and its photo. */
export interface ActionRecord {
  kind: "click" | "fill" | "select" | "press" | "open";
  /** The element as a person names it: its role and accessible name ("button", "Invite"). Absent for "open". */
  target?: { role: string; name: string };
  /** What was typed or chosen, as the placeholder the run shows ("{email}", "{password}") or the literal option for a select. Never a secret's value. */
  value?: string;
  /** The element's box in CSS pixels of the viewport photo, read after scroll-into-view, just before the press. Absent when it couldn't be read. */
  box?: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
  url: string;
  title: string;
  /** The photo taken just before the press (viewport, already masked as today), relative to the run folder: "action-3-1.jpg". */
  shot?: string;
}

export interface StepResult {
  n: number;
  title: string;
  intent: string;
  check: Check;
  verdict: StepVerdict;
  /** Why it wasn't passed, in one sentence. */
  reason?: string;
  /** For a failed check: what was expected, and what the page had instead. */
  evidence?: {
    expected: string;
    found: string;
    /** What the tester saw that the check alone doesn't say ("the page shows 11 results"), whole: for printing beside expected/found, never parsed out of the reason. */
    why?: string;
  };
  actions: SubAction[];
  ms: number;
  /** Seconds into the video where the step began. */
  at: number;
  /** The photo at the step's end, a file name in the run's folder. */
  screenshot?: string;
  /** Nothing changed since this step's photo: the same one is shown. */
  sameShotAs?: number;
  /** It passed, but its check proves little: why (it held before the step, or the test typed its words itself). */
  weak?: string;
  /**
   * It passed with nothing left to do: an earlier step of this run did its work (done-early.ts), and its check came
   * to hold after that step, measured, and wasn't on the page when the test began. A note beside the step, never
   * weak by itself, and never parsed: any doubt it carries is in `weak`.
   */
  doneBy?: string;
  /**
   * The goal's claim about every item of a list or table, measured on the page where the run ended by an
   * every_item check the engine built from the goal's words and this step's check (quantify.ts), and not
   * already true before the run's last action: what it measured, and what it found.
   */
  everyItem?: { expected: string; found: string };
  /**
   * No save was pressed, the site saved the typing by itself: "saved by itself as you typed
   * (checking it stuck)" while the run goes on, then what opening the page again showed. Only a strong
   * fresh-load proof of this step's own values keeps it passed; anything else makes it NOT SURE.
   */
  autosaved?: string;
  /** A saved action's element wasn't there, so the AI found another way: what was, and what is now. Never silent. */
  /**
   * `finished`: nothing saved was missing, but the saved actions stopped short of what the step says
   * (recorded under older rules): `from` says what was left, and the AI did `to` to finish it.
   */
  healed?: { from: string[]; to: string[]; finished?: true };
  /** Every action came from the saved test. */
  replayed?: true;
  /** Values it won't make up that the step needed (a password, a card): the --var names to pass. */
  needs?: string[];
  /**
   * An AI judged this step, not the browser: its check is a judged one ("check"), or the planner's own
   * guessed check didn't hold and the judge was asked once with the goal's words ("second opinion").
   * Shown as "judged by AI" wherever the step is shown. `overruled`: the planned check that didn't hold.
   */
  judged?: { by: "check" | "second opinion"; reason: string; image: boolean; overruled?: string };
  /**
   * A step that saves: what the forms it sent showed at the press (fill.ts): fields a real user would
   * fill, how many had a value, and the labels left empty (never a value). `kept`: the actor's one line
   * for leaving them empty after it was asked.
   */
  fill?: { shown: number; filled: number; empty: string[]; kept?: string; status?: string[] };
  /** A BLOCKED step's group, when the engine measured it (a protection that stood in the way: "bot_wall"). */
  blockedGroup?: import("../../../../cli/app/contracts.ts").BlockedGroup;
}

/**
 * Where a new user might get stuck, as the run met it: facts the browser measured, never an AI's
 * opinion. A pop-up that had to be closed, a step that took many actions or a second try, a control
 * with no name that had to be used, a validation error the page showed, a step that waited long, a
 * bot check that stood in front of the site and didn't let the browser in.
 */
export type FrictionKind = "popup" | "many_actions" | "retry" | "unnamed_control" | "validation" | "slow" | "bot_check";

export interface Friction {
  kind: FrictionKind;
  /** The step it was met in. */
  step: number;
  /** What happened, in one plain sentence, with --var values masked: "Closed a pop-up ('Cookies') with 'Reject all'". */
  says: string;
}

export interface TestResult {
  /** The goal card the run was given (goalspec.ts), kept with the result so a wrong card is visible. */
  goalCard?: GoalCard;
  goal: string;
  /** The goal as the person typed it, when `goal` is the plain line it was read into (goalline.ts). */
  typedGoal?: string;
  /** How the typed goal was read (cli/goal-line.ts): its line and where it came from, or why it ran as typed. */
  readAs?: { line: string; kind: "question" | "howto" | "find" | "guide"; /** A guide's line: the page it ends on. */ page?: string; from: "ai" | "cached" | "saved" } | { asTyped: true; why: string };
  url: string;
  verdict: TestVerdict;
  steps: StepResult[];
  passed: number;
  ms: number;
  startedAt: string;
  /** The run's video, a file name in its folder, when one was recorded. */
  video?: string;
  /** What the video shows of stored values, said plainly: boxes as dots, where the sign-in is, what a card stands in for. */
  videoNote?: string;
  /** The sign-in's own video (sign-in.webm), in the run's folder, for a run that signed in just before it began. */
  signInVideo?: string;
  /** Actions taken, all steps together. */
  actions: number;
  /** Replayed from a saved test. */
  replay?: boolean;
  /** Something stopped the whole test early (a budget, the clock). */
  stopped?: string;
  /** Where a new user might get stuck: what the run met on the way (empty when nothing). */
  friction: Friction[];
  /** The accessibility scan of the same-site pages it reached (a11y.ts): measured with no AI. */
  accessibility?: A11yResult;
  /** A bot check stood in front of the site and stayed: its name ("Cloudflare's bot check"). The test is BLOCKED, never a FAIL. */
  botWall?: string;
  /** The address the run ended on (masked, without secrets). */
  endUrl?: string;
  /** Every address the page went to, in order, with seconds into the video (masked, without secrets). */
  urls?: { t: number; url: string }[];
  /**
   * What a PASS rests on, from the evidence that decided it (never the planner's check kinds): "measured"
   * by the browser; "judged" by an AI (a step's judge, or the goal judge standing in for a check that held
   * before its step); "reached": only a page was reached, measured as the one meant, with nothing on it
   * checked; "weak": checks held, but all they measured was a label or the test's own typing (passNote). A distinct kind, so CI and pinning can refuse a reach-only pass. Only on a PASS.
   */
  passKind?: "measured" | "judged" | "reached" | "weak";
  /** The goal card's final check on the end page (outcome.ts): held, not held (the PASS became NOT SURE) or couldn't be measured, with why. */
  cardCheck?: { status: "held" | "not_held" | "unmeasured"; why: string };
  /** For a "reached" PASS: how it reads ("reached the page; the goal named nothing to check on it"). */
  reached?: string;
  /**
   * A guide's run (RunOptions.guide) where every step's own check held and only the check of the end page against the
   * goal fell short: why, as said. Set only where that one check lowers it (run.ts endLowered): a reach-only pass that
   * named nothing to check, a reach whose end page its main heading doesn't name, or a look-only goal's card outcome
   * not holding there. Never when anything lowered it after; whether a guide is walked is guide-writer.ts walkedOf's.
   */
  endUnconfirmed?: string;
  /**
   * For a "weak" PASS (no AI decided it, yet what was measured shows little: only a label such as "Price:",
   * or only a value the test typed itself that no fresh load showed kept): why, in plain words.
   */
  passNote?: string;
  /** What the run noticed on a page that decided no verdict (a value the site may never have filled in, away from what was checked): notes, never a FAIL. */
  pageNotes?: string[];
  /** The run pressed a delete control because the goal's own words ask for that delete (act.ts goalRemoveAllows): said plainly, never a verdict. */
  deleteNote?: string;
  /** Step labels the run ignored as lower than the step's words, the goal or what the browser did (steplabel.ts): plan notes, never a verdict. */
  labelNotes?: string[];
  /** The start address showed "not found" (a 404, or a title or heading that says so): said, never acted on, in a run given its address. */
  startWarning?: string;
  /** The page's size the run used, when one was set (viewport.ts): its preset's name, width and height. */
  viewport?: { width: number; height: number; name?: ViewportName };
  /** Why a sign-in couldn't go on, as a code a pipeline can act on: the site refused the password, or the guard stopped more tries. */
  code?: SignInCode;
  /** How many passed steps an AI judged rather than the browser measured: said beside the verdict wherever it is shown. */
  judged?: number;
  /**
   * The goal judge (run.ts): once every step passed, a separate AI looked at the final page (text only,
   * no picture) and the browser's record of what was done, and said whether the goal was achieved.
   * "fails" made the test NOT SURE with its reason; "holds" or "not_sure" left the pass as it was.
   */
  goalJudge?: { verdict: "holds" | "fails" | "not_sure"; reason: string };
  /**
   * The measured proof that a write was kept (proof.ts): held, failed (the run is then NOT SURE)
   * or unmeasured, with what was looked for, where, and the counts before the save and after a fresh load.
   */
  proof?: import("./proof.ts").WriteProof;
  /**
   * The project says its site doesn't keep data across reloads (a demo or prototype), so the reopen check
   * above wasn't done: this says so in plain words. The steps' own checks decided; a judged-only write is NOT SURE.
   */
  reloadCheckOff?: string;
  /**
   * A PASS whose change was never shown kept after a fresh load (the reload proof ran and didn't hold: a
   * page that keeps it only on screen, or a goal that only looks or sets): said beside the verdict (reload-note.ts).
   */
  notReloaded?: string;
  /**
   * A saved test recorded under older rules whose saved steps couldn't do what they say (stale.ts):
   * it was planned again from its goal under today's rules, and this says why, in plain words.
   */
  replanned?: string;
  /** A person saved or ran it with a check that checks less than before (typed "weaker"): "check loosened by person", said in every report. */
  loosened?: string;
  /** Pictures of the screen sent to the AI in this run (fields that could hold a secret blacked out): a count, never the pictures. */
  pictures?: number;
  /** What the page did (console, page errors, failed requests, 4xx/5xx, navigations), masked and redacted. Site text: show as text only. */
  log?: import("../../../../cli/app/contracts.ts").AppLogEntry[];
  /** The protections the run met (captchas, challenge pages, host protection), named; the setup line only for an owned host. */
  protection?: import("../../../../cli/app/contracts.ts").ProtectionFinding[];
  /** The person's notes about the site that this run was given (notes.ts): their length and SHA-256 only, never their words. */
  siteNotes?: { chars: number; sha256: string };
  /** Recovery tries after a refusal the site explained (recover.ts): which step, the page's words, the control, what it was and became. */
  recoveries?: { step: number; refusal: string; control: string; from?: string; options: string[]; to?: string }[];
  /** Only in runs from before "Set up sign-in" existed (a person passed a check or typed a code mid-run): read, never made now. */
  handovers?: import("../../../../cli/app/contracts.ts").HandOverRecord[];
  /** A question's answer, proven on the page by code (answer.ts): only on a PASS. Site words: show as text only. */
  answer?: Answer;
  /** How a question goal was read (answer.ts questionOf): on every question run. */
  question?: { kind: "fact" | "howto"; subject: string[]; qualifier?: string; period?: Period };
  /** Why a question got no answer, on a NOT SURE (masked; quoted site words only when they are the reason). */
  answerMiss?: string;
  /** What a give/show/find-me goal ended on, read by code off the end page (found.ts): only on a PASS. Site words: show as text only. */
  found?: Found;
}

/** A question's answer (answer.ts): every word backed by the page the run ended on. */
export interface Answer {
  kind: "fact" | "howto";
  /** fact: written by code from proven page words (answer.ts writeAnswer); howto: "1. Open Settings  2. Billing  3. Change plan". Masked. */
  text: string;
  /** fact: the verified quotes; howto: the last step's check words. Site text, untrusted. */
  quotes: { text: string; url: string }[];
  /** The end page (masked, no secrets). */
  url: string;
  route?: string[];
  /** fact: the page's own name of the item the answer is in. */
  item?: string;
  /** fact: the AI's item as the page draws it, to find it again on a replay. */
  box?: AnswerBox;
  /** fact: what the text was written from (for --json, MCP, saving). */
  parts?: AnswerPart[];
  /** fact: the switch pressed for a second reading ("Yearly"), as the page writes it. */
  pressed?: string;
  /** fact: why the other billing period couldn't be read after pressing the switch (the answer gives the shown one only). */
  unread?: string;
  /** A replay found every saved quote again just now (no AI). */
  checkedAgain?: true;
  /** A replay with an AI found a new answer after the saved one changed: the old quote. */
  changedFrom?: string;
}

/** What a give/show/find-me goal ended on, read by code off the end page (found.ts): on the result only on a PASS. */
export interface Found {
  /** "Found: "<title>" by <owner>: <address>. Latest: <how>.", written by code from the page's own words. Masked. */
  text: string;
  /** The page's own title for it. Site text, untrusted. */
  title: string;
  /** The end page (masked, no secrets). */
  url: string;
  /** Who it is by, as the page says. Site text, untrusted. */
  owner?: string;
  /** Where the owner was read: the page's structured data, its author tag, or the byline by its heading. */
  ownerFrom?: "structured data" | "author tag" | "byline";
  /** How "latest" was proven, when the goal asked for it. */
  latest?: string;
}

/** What the answer ask is given: the question and the end page's numbered view, masked (answer.ts). */
export interface AnswerInput {
  question: string;
  url: string;
  title: string;
  /** The end page as numbered pieces (observe with `pluck`), masked. */
  view: string;
  notes?: string;
  /** The one repair round: the reply that couldn't be used, and the one problem with it. */
  fix?: { reply: AnswerReply; problem: string };
}

/** A billing period, as a price's line or the page's Monthly/Yearly switch names it. */
export type Period = "month" | "year";

/** The kinds of value an answer part can be. */
export const ANSWER_PART_KINDS = ["money", "date", "duration", "number", "percent", "text"] as const;

/** One proven value of a FACT answer and what code read beside it on the page (answer.ts partFrom); the answer's text is written from these. */
export interface AnswerPart {
  /** The value as the page writes it: the whole page match of its kind ("£29", "£29-£49", "January 15, 2001", "John Roe"). */
  value: string;
  kind: (typeof ANSWER_PART_KINDS)[number];
  /** The proven quote it came from (shown in "Seen on"): the drawn line of the copy code wrote. */
  quote: string;
  /** The raw words of that line's element, to find it again on a replay (the drawn line may lose hidden parts). */
  find?: string;
  /** What the price is per, from its own line ("/mo": month); a line that only says how it is billed gives that. */
  rate?: Period;
  /** How it is billed, from its own line ("billed annually") or, if the line doesn't say, from the selected switch. */
  billing?: Period;
  /** Who it is per, from its own line ("per seat"). */
  per?: string;
  /** A price's own line says it is the least or the most ("From £29", "up to £49"). */
  bound?: "from" | "up to";
  /** A date's label: the quote's word just before it ("founded in"), or its row's label ("launched"). */
  label?: string;
  /** The switch pressed before this part was read ("Yearly Save 53%"); absent for the first reading. */
  pressed?: string;
  /** A saving code found in the switch's name or the price's own line ("save 53%"). */
  saving?: string;
}

/** The box a FACT answer's item is, as the page draws it: its own name and its tag, to find it again on a replay. */
export interface AnswerBox {
  name: string;
  tag: string;
}

/** Why the AI found no answer, from a fixed list: no sentence of the AI's ever reaches a reason. */
export const ANSWER_MISSING = ["not_on_page", "only_in_picture", "page_cut", "behind_sign_in", "still_loading", "none"] as const;
/** What a pointed piece holds. */
export const PIECE_WHATS = ["amount", "period", "name", "role", "title", "link", "owner", "date", "number", "percent", "duration", "says"] as const;

/** One piece the AI points at: its number in the view, what it holds, and which of its values when it holds several. */
export interface PickedValue {
  ref: string;
  what: (typeof PIECE_WHATS)[number];
  /** Empty unless the piece holds more than one value of its kind: then the one meant, as the piece shows it. */
  which: string;
}

/** The AI's pointers: numbers in the view, never words; code reads, proves and writes the answer (answer.ts). */
export interface AnswerReply {
  found: boolean;
  missing: (typeof ANSWER_MISSING)[number];
  /** The number of the card, row, column or section that holds the answer; "" when none. */
  item: string;
  /** 0..MAX_VALUES pieces that hold the answer's values. */
  values: PickedValue[];
  /** For a yes/no question only: what the page says; "none" otherwise. */
  yesno: "yes" | "no" | "none";
}

/**
 * Sign-in and site-access codes, each with a one-line fix. Each is BLOCKED but
 * CODE_NOT_RECEIVED, a FAIL: the inbox answered the whole time and the app sent nothing (likely an
 * app bug); and CODE_NOT_SURE, not sure: a message came, but its code or link wasn't certain.
 * The last three are about getting onto a site the person owns at all: it asked for a basic-auth
 * login, for a Vercel login, or showed a bot check, and no owner token for it was set.
 * CODE_NEEDS_PERSON: the site sent a code or link to the person's own inbox, which a run never waits
 * for ("Set up sign-in" under Accounts, once, with the person there, is the fix). SMS_CODE_NEEDED:
 * the same for a code by text. DEVICE_CHECK: the site asked to confirm a new device ("check your email
 * to confirm it's you"). TEST_CODE_NOT_ALLOWED: a sign-in provider's test code (Clerk's 424242) is set
 * for an account, and the host isn't marked as yours, so it is never typed there. BOT_CHECK_NEEDS_PERSON:
 * a captcha or bot check stood in front of signing in on a host that isn't yours (on yours it is
 * ACCESS_TOKEN_REQUIRED): never solved by code, so a person passes it once in "Set up sign-in". SIGN_IN_NOT_CONFIRMED: no one said this is their own account on that host.
 * AUTH_ACCOUNT_NEEDED: a step signs in and no account was given to sign in as (it never makes one up);
 * ACCOUNT_NOT_CHOSEN: the project has several accounts and nothing said which; VALUE_NEEDED: a step
 * needs a value it won't make up (a card, a message). All three BLOCKED: the site isn't broken.
 * SEED_DATA_MISSING: the site refused a save for a reason it explained (a closed billing period takes no new
 * invoices), and the form had no other choice it may use (recover.ts): BLOCKED, the fix is to add what the
 * site needs or say which to use in the person's notes (the usual name for it among AI testers).
 * PROJECT_FILE_MISSING: the goal or a step names a project file ("@expenses.csv") that isn't in
 * contextmachines/files/ (files.ts): BLOCKED before anything is opened.
 */
export type SignInCode = "AUTH_CREDENTIAL_INVALID" | "AUTH_ACCOUNT_LOCKED_OUT" | "AUTH_CREDENTIAL_UNAVAILABLE" | "AUTH_SESSION_EXPIRED" | "CODE_NOT_RECEIVED" | "CODE_SOURCE_UNAVAILABLE" | "CODE_NOT_SURE" | "SIGNUP_NOT_ALLOWED" | "AUTH_BASIC_REQUIRED" | "VERCEL_BYPASS_REQUIRED" | "ACCESS_TOKEN_REQUIRED" | "CODE_NEEDS_PERSON" | "SIGN_IN_NOT_CONFIRMED" | "AUTH_ACCOUNT_NEEDED" | "ACCOUNT_NOT_CHOSEN" | "VALUE_NEEDED" | "SMS_CODE_NEEDED" | "DEVICE_CHECK" | "TEST_CODE_NOT_ALLOWED" | "BOT_CHECK_NEEDS_PERSON" | "SEED_DATA_MISSING" | "TEST_SETUP_FAILED" | "PROJECT_FILE_MISSING";

/** The sign-in codes, in a list. */
export const SIGN_IN_CODES: readonly SignInCode[] = ["AUTH_CREDENTIAL_INVALID", "AUTH_ACCOUNT_LOCKED_OUT", "AUTH_CREDENTIAL_UNAVAILABLE", "AUTH_SESSION_EXPIRED", "CODE_NOT_RECEIVED", "CODE_SOURCE_UNAVAILABLE", "CODE_NOT_SURE", "SIGNUP_NOT_ALLOWED", "AUTH_BASIC_REQUIRED", "VERCEL_BYPASS_REQUIRED", "ACCESS_TOKEN_REQUIRED", "CODE_NEEDS_PERSON", "SIGN_IN_NOT_CONFIRMED", "AUTH_ACCOUNT_NEEDED", "ACCOUNT_NOT_CHOSEN", "VALUE_NEEDED", "SMS_CODE_NEEDED", "DEVICE_CHECK", "TEST_CODE_NOT_ALLOWED", "BOT_CHECK_NEEDS_PERSON", "SEED_DATA_MISSING"];

/** What the actor is told for one decision. Page text is the site's, never instructions. */
export interface DecideInput {
  goal: string;
  step: PlannedStep;
  n: number;
  of: number;
  url: string;
  title: string;
  /** The page as numbered lines ("[e12] button \"Search\""), with any --var values masked. */
  snapshot: string;
  /** What was done in this step so far, and what came of it. */
  history: string[];
  /** The names of the values it may type as {name}: never their values. */
  vars: string[];
  /** Why the last answer couldn't be used, or that the check didn't hold yet. */
  problem?: string;
  /** A picture of the screen, fields that could hold a secret blacked out and checked so (shot.ts): only when the outline can't show what the step needs. */
  image?: ImageInput;
  /** The person's notes about the site (notes.ts), masked: put after the actor's rules, fenced, changing none of them. */
  notes?: string;
  /** The browser's language and time zone, when the run set them (--locale, --timezone). */
  place?: { locale?: string; timezone?: string };
  /** The project's files an upload may give, by name ("expenses.csv"): only when the goal or its steps name an "@file". */
  files?: string[];
  /** Words earlier screens of the run showed that this one doesn't (recall.ts), masked and untrusted: for recall only. */
  earlier?: string;
}

/** A picture sent to the AI: a JPEG, in memory only (never written, logged or reported). */
export interface ImageInput {
  mime: "image/jpeg";
  data: Buffer;
  /** A faint pixel ruler is drawn on it every this many CSS px, numbered on the top and left edges (the actor's pictures). */
  grid?: number;
}

/** What the judge is told: one claim and the final screen, nothing else of the test (judge.ts). */
export interface JudgeInput {
  claim: string;
  url: string;
  title: string;
  /** The page as numbered lines, masked. Untrusted. */
  outline: string;
  image?: ImageInput;
  /**
   * The goal judge only: the browser's own record of what the test did, a line a step ("Step 2 'Save an
   * invoice': Clicking on 'New invoice' button"), masked. Never the actor's account of what it did.
   */
  done?: string[];
  /** A step's judged check only: the browser's own labels of what this step did, masked. A record, never evidence. */
  did?: string[];
  /** The person's notes about the site (notes.ts), masked: they may make "done" stricter, never looser. */
  notes?: string;
  /** A step's judged check only: the test's goal, masked, for what the claim's words point at ("it is listed"). Never evidence. */
  goal?: string;
  /**
   * A second opinion on the goal only: the page's own words when the test began, masked (judge.ts
   * beganNote), for what the goal points at there ("the exact date the page requires"). Never evidence.
   */
  began?: string;
}

/** The judge's answer, before the machine checks it (judgedOutcome). */
export interface JudgeAnswer {
  reasoning: string;
  evidence: string[];
  verdict: "holds" | "fails" | "not_sure";
}

/** The page the test starts on, as the planner sees it before planning: the browser is already there. */
export interface StartPage {
  url: string;
  title: string;
  /** Numbered lines, as the actor reads them, with any --var values masked. Untrusted. */
  snapshot: string;
  /** Where the page's own links go: the first part of each address, most common first ("/products/"). Untrusted. */
  addresses?: string[];
  /** The run starts signed in as this account (the app signed in first): the planner plans nothing that signs in (signedin.ts). */
  signedInAs?: string;
}

/** Planner and actor, handed in by whoever runs the test (the CLI asks an AI; tests script them). */
export interface TesterBrain {
  /**
   * `problem`: why the last plan is sent back (a step's check already held on the start page, so it
   * proves nothing): asked once, and only ever to plan again, never to pass or fail anything.
   * `instructions`: the project's agent instructions, fenced as notes (plan.ts fenceInstructions); the planner's only, no gate reads them.
   */
  plan(goal: string, url: string, given?: string[], start?: StartPage, problem?: string, instructions?: string): Promise<PlannedStep[]>;
  decide(input: DecideInput): Promise<Action>;
  /** A separate ask (never the actor's): whether one claim holds on the final screen. Missing: judged checks are not sure. */
  judge?(input: JudgeInput): Promise<JudgeAnswer>;
  /** The AI takes pictures of the screen. */
  sees?: boolean;
  /**
   * The next action and up to 3 more after it, on the same page (open the search, type, press
   * Enter). Optional: a brain without it is asked one action at a time. Each one after the first is
   * done only once the browser has looked again: dropped when one before it failed, the page went
   * elsewhere, its element is gone, or the step's check already holds.
   */
  decideMany?(input: DecideInput): Promise<Action[]>;
  /** A question's answer read off the end page (answer.ts): only ever proposed; code checks every word before it is shown. */
  answer?(input: AnswerInput): Promise<AnswerReply>;
}

/** Something about the run that should be shown as it happens. */
export type TestEvent =
  | { type: "phase"; words: string }
  | { type: "planned"; steps: PlannedStep[]; replay: boolean }
  | { type: "step"; n: number }
  | { type: "action"; n: number; action: SubAction }
  /** A saved element has gone: `ai` says whether the AI is asked to find another way (with none, the step is not sure). */
  | { type: "healing"; n: number; missing: string; ai: boolean; /** Nothing saved is missing: the saved actions stopped short of what the step says, and `missing` is what is left. */ unfinished?: true }
  /** What the run is doing now inside a step, between actions: "Capturing page snapshot", "Asking the AI for the next action". Shown by the web view; the terminal leaves it. */
  | { type: "working"; n: number; words: string; /** Seconds into the video when it began. */ at?: number }
  | { type: "stepEnd"; step: StepResult };

/** The run couldn't happen: no browser, the site didn't answer. Exit 3, not a failed test. */
export class CouldNotRun extends Error {
  override name = "CouldNotRun";
}

/**
 * Words that say a goal or step is about being signed out, or a sign-in meant to fail: it must not be
 * run signed in as an account, nor have its check turned into "signed in".
 */
export const NOT_SIGNING_IN = /\b(?:sign(?:ed|s|ing)?[ -]?out|log(?:ged|s|ging)?[ -]?(?:out|off)|not (?:signed|logged)[ -]?in|without (?:signing|logging)[ -]?in|(?:wrong|bad|invalid|incorrect|unknown|empty|blank|missing|fake) (?:password|e-?mail|username|credentials|details|log[ -]?in|sign[ -]?in)|(?:password|e-?mail|username|credentials) (?:is |are )?(?:wrong|invalid|incorrect)|(?:sign|log)[ -]?in (?:fails?|failed|failing|errors?|is (?:rejected|refused|denied))|redirect(?:s|ed)? (?:you )?(?:back )?to (?:the )?(?:log|sign)[ -]?in|(?:sends?|takes?|bounces?|goes|kicks?) (?:you )?(?:back )?to (?:the )?(?:log|sign)[ -]?in|as an? (?:visitor|guest|anonymous)|anonymous(?:ly)?|logged-out)\b|\{bad\.|\{wrong\./i;
