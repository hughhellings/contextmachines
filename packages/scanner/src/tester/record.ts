/**
 * The browser for one test, recording: a video of the whole run, where each step began in it, and a
 * photo at each step's end. Chromium is started the way the learner starts it (scan.ts): sandboxed
 * where it can be, and the command handles its own signals.
 */
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { chromium, type Browser, type BrowserContext, type ElementHandle, type Locator, type Page } from "playwright";

/** A browser session as Playwright keeps it (cookies, origins). */
export type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
import { withoutSecrets } from "./cache.ts";
import { Cover } from "./cover.ts";
import { maskOptions, type SecretFields } from "./maskshot.ts";
import { personalScreenshot, type PersonalOptions } from "./personal-mask.ts";
import { seeShadowRoots } from "./shadow.ts";
import { CouldNotRun, type ActionRecord } from "./types.ts";

/** Removes a scratch folder, never failing the run: on Windows the browser can still hold the video file for a moment after it closes (EPERM, EBUSY), so it retries briefly, then leaves it. */
export function tidyAway(dir: string, rm: typeof rmSync = rmSync): void {
  try {
    rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* A leftover scratch folder is harmless; a crashed run is not. */
  }
}

export const VIDEO_FILE = "run.webm";
export const SIZE = { width: 1280, height: 800 };
/** A phone's width (an iPhone 14's 390 × 844 points): the page lays itself out as on a phone, and the video is that size. */
export const PHONE = { width: 390, height: 844 };

/** The browser's language and time zone, as a person's own browser would have them (Playwright's `locale`, `timezoneId`). */
export interface Place {
  /** A BCP 47 language tag: "de-DE", "ar-EG". The page's Intl, navigator.language and Accept-Language follow it. */
  locale?: string;
  /** An IANA time zone: "Europe/Berlin". The page's Date and Intl follow it. */
  timezone?: string;
}

/** A browser context's options for a place (none when unset: the machine's own). */
export function placeOptions(p: Place = {}): { locale?: string; timezoneId?: string } {
  return { ...(p.locale ? { locale: p.locale } : {}), ...(p.timezone ? { timezoneId: p.timezone } : {}) };
}

/**
 * A browser context's size options: one said to be touch (viewport.ts: a phone or a tablet), or a narrow
 * one (under 600 px) when it doesn't say, gets touch and the mobile layout.
 */
export function sizeOptions(size: { width: number; height: number; touch?: boolean } = SIZE): { viewport: { width: number; height: number }; isMobile?: true; hasTouch?: true } {
  const touch = size.touch ?? size.width < 600;
  return { viewport: { width: size.width, height: size.height }, ...(touch ? { isMobile: true as const, hasTouch: true as const } : {}) };
}

export interface Recording {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  /**
   * The cover (cover.ts) of a run that keeps a video and has stored values: secure fields' text is masked
   * in every frame, and a card stands over the page while a stored value is typed or shows. None in a run
   * that keeps no media, or has no stored value.
   */
  cover?: Cover;
  /** Seconds since the video began. */
  at(): number;
  /** A photo of the page now, saved as `file` in the run's folder; its name, or nothing when it couldn't be taken. */
  shot(file: string): Promise<string | undefined>;
  /**
   * The same, with personal data painted over too (personal-mask.ts personalScreenshot), for a guide. It
   * fails closed: when the page can't be masked, no file is written and nothing is returned.
   */
  personalShot(file: string, personal: PersonalOptions): Promise<string | undefined>;
  /** Photos are of the tab `shown()` gives (a window the page opened, while it is shown); the video stays the first tab's. */
  follow(shown: () => Page): void;
  /** Saves the browser's session (cookies, local storage) to `path`, readable by its owner only. Never printed. */
  saveState(path: string): Promise<void>;
  /** Ends the recording: the video saved beside the photos, its file name returned when there is one. */
  finish(): Promise<string | undefined>;
}

/**
 * The browser download for the Playwright this runs with, pinned to its version: a bare `npx playwright`
 * may fetch another version, whose browser this one can't use.
 */
export function browserInstallHint(): string {
  try {
    return `npx playwright@${(createRequire(import.meta.url)("playwright/package.json") as { version: string }).version} install chromium`;
  } catch {
    return "npx playwright install chromium";
  }
}

export async function launch(headed = false): Promise<Browser> {
  const signals = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, headless: !headed };
  try {
    return await chromium.launch({ ...signals, chromiumSandbox: true }).catch(() => chromium.launch({ ...signals, chromiumSandbox: false }));
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    throw new CouldNotRun(/Executable doesn't exist|install/i.test(said) ? `the browser isn't installed (${browserInstallHint()})` : `the browser didn't start: ${said.split("\n")[0]}`);
  }
}

/** A saved session with its IndexedDB larger than this keeps cookies and local storage only. */
export const STATE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Saves a context's session (cookies, local storage, and IndexedDB, where some sign-ins keep their
 * tokens) to `path`: owner-only from the start, as it is as good as a password while it lasts, and
 * written whole or not at all (a temporary file renamed over it), so a reader never sees half of one.
 * A session whose IndexedDB makes it larger than 5 MB is saved without it. Never printed.
 */
export async function saveContextState(context: BrowserContext, path: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let state = JSON.stringify(await context.storageState({ indexedDB: true }).catch(() => context.storageState()));
  if (Buffer.byteLength(state) > STATE_MAX_BYTES) state = JSON.stringify(await context.storageState());
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, state, { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
}

export interface RecordOptions {
  /** A saved browser session (test --setup's) to start signed in with: a file of Playwright's storageState, or the state itself. */
  storageState?: string | StorageState;
  /** No video and no photos: a sign-in run, whose screens are never shown (a card says who it signs in as instead). */
  noMedia?: boolean;
  /** Fields a secret was typed into, painted over in every photo with the secure fields (maskshot.ts). */
  fields?: SecretFields;
  /** The page's size (PHONE for a phone, or a viewport.ts preset); the video is recorded at it. Default SIZE. */
  viewport?: { width: number; height: number; touch?: boolean };
  /** The browser's language and time zone. */
  place?: Place;
  /**
   * The cover (cover.ts): a run with stored values to keep out of its frames (signed in, an account's
   * values, a --var). Its script goes into every page of the context; a run with none gets nothing added.
   */
  cover?: boolean;
  /** The hosts the cover's guard looks for stored values on (the run's site, hosts it was allowed). */
  coverHosts?: readonly string[];
  /**
   * A page drawn the moment the tab opens, before anything else is set up (a run signed in as an account:
   * the card saying so). The video starts at the first frame the browser sends, so its first frame is this,
   * never a blank tab, however slow the machine.
   */
  openingCard?: string;
}

/** A fresh context of `b`, recording into `dir`. Whoever started the browser closes it. */
export async function record(dir: string, b: Browser, o: RecordOptions = {}): Promise<Recording> {
  mkdirSync(dir, { recursive: true });
  const videoDir = join(dir, ".video");
  tidyAway(videoDir);
  const context = await b.newContext({
    ...sizeOptions(o.viewport),
    ...placeOptions(o.place),
    ...(o.noMedia ? {} : { recordVideo: { dir: videoDir, size: { width: (o.viewport ?? SIZE).width, height: (o.viewport ?? SIZE).height } } }),
    ...(o.storageState ? { storageState: o.storageState } : {}),
    // A file the site gives is downloaded (to the browser's own temp folder, gone when the run ends)
    // and read for its words (widgets.ts Downloads); only the site's own addresses get past the guard.
    acceptDownloads: true,
    serviceWorkers: "block",
  });
  // Nothing asks for the camera, a location or notifications here: refused without a prompt.
  await context.clearPermissions();
  // A closed shadow root is read like an open one (shadow.ts).
  await seeShadowRoots(context);
  const page = await context.newPage();
  if (o.openingCard) {
    await page.setContent(o.openingCard).catch(() => {});
    // Waited until the card has been painted (two frames drawn), so nothing set up after it can come before its first frame.
    // Bounded: a page that never draws (a hidden or throttled window) must not hold the run up.
    let paintTimer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))).catch(() => {}),
      new Promise<void>((r) => {
        paintTimer = setTimeout(r, 1000);
        paintTimer.unref?.();
      }),
    ]);
    if (paintTimer) clearTimeout(paintTimer);
  }
  const cover = o.noMedia || !o.cover ? undefined : await Cover.attach(page, { ...(o.fields ? { fields: o.fields } : {}), hosts: o.coverHosts ?? [] });
  const begun = Date.now();
  let shown = () => page;
  return {
    browser: b,
    context,
    page,
    ...(cover ? { cover } : {}),
    at: () => Math.max(0, (Date.now() - begun) / 1000),
    async shot(file) {
      if (o.noMedia) return undefined;
      try {
        const now = shown();
        await now.screenshot({ path: join(dir, file), type: "jpeg", quality: 70, timeout: 10_000, ...maskOptions(now, o.fields) });
        return file;
      } catch {
        return undefined;
      }
    },
    async personalShot(file, personal) {
      if (o.noMedia) return undefined;
      try {
        const taken = await personalScreenshot(shown(), personal, { type: "jpeg", quality: 70, timeout: 10_000 }, o.fields);
        if (!taken.ok) return undefined;
        writeFileSync(join(dir, file), taken.image);
        return file;
      } catch {
        return undefined;
      }
    },
    follow(get) {
      shown = () => {
        const p = get();
        return p.isClosed() ? page : p;
      };
    },
    async saveState(path) {
      await saveContextState(context, path);
    },
    async finish() {
      const video = page.video();
      await context.close().catch(() => {});
      let saved: string | undefined;
      if (video) {
        try {
          const path = await video.path();
          renameSync(path, join(dir, VIDEO_FILE));
          saved = VIDEO_FILE;
        } catch {
          saved = undefined;
        }
      }
      tidyAway(videoDir);
      return saved;
    },
  };
}

/** Where the photos of a run's actions go (act.ts ActContext.photos): saved in the run's folder by name. */
export interface ActionPhotos {
  /** The next photo's file name: "action-3-1.jpg" (step 3, its first photo). */
  name(): string;
  /** A photo of the page now, masked as every photo is (Recording.shot); its name, or nothing when it couldn't be taken. */
  shot(file: string): Promise<string | undefined>;
  /** Removes the photo of an action that then didn't work. */
  drop(file: string): void;
}

/** A run's action photos: "action-<step>-<k>.jpg" in `dir`, k counted from 1 in each step, taken by `shot` (Recording.shot). */
export function actionPhotos(dir: string, shot: (file: string) => Promise<string | undefined>, step: () => number): ActionPhotos {
  let at = -1;
  let k = 0;
  return {
    name() {
      if (step() !== at) {
        at = step();
        k = 0;
      }
      return `action-${at}-${++k}.jpg`;
    },
    shot,
    drop(file) {
      tidyAway(join(dir, file));
    },
  };
}

/** A box rounded to a hundredth of a pixel, or nothing when it has no size or lies wholly outside the viewport. */
export function boxInView(box: { x: number; y: number; width: number; height: number } | null | undefined, viewport: { width: number; height: number }): ActionRecord["box"] {
  if (!box || !(box.width > 0) || !(box.height > 0)) return undefined;
  if (box.x >= viewport.width || box.y >= viewport.height || box.x + box.width <= 0 || box.y + box.height <= 0) return undefined;
  const r = (n: number) => Math.round(n * 100) / 100;
  return { x: r(box.x), y: r(box.y), width: r(box.width), height: r(box.height) };
}

/**
 * One action's record (ActionRecord), made just before the press: its element scrolled into view and
 * given two frames to settle, then its box read in the viewport's CSS pixels (an element in an embedded
 * page too: Playwright gives it relative to the top page), the page's size, address and title, and a
 * photo. Never fails the action: what can't be read is left out. `what` comes already masked; the
 * address (a token in it dropped) and title are masked here.
 */
export async function recordAction(page: Page, el: Locator | ElementHandle<Element> | undefined, what: Pick<ActionRecord, "kind" | "target" | "value">, o: { mask: (s: string) => string; photos?: ActionPhotos; url?: string }): Promise<ActionRecord> {
  if (el) {
    await el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
    await settleFrames(page);
  }
  const viewport = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })).catch(() => SIZE));
  const read = !el ? undefined : "first" in el ? el.boundingBox({ timeout: 1000 }) : el.boundingBox();
  const box = read ? boxInView(await read.catch(() => null), viewport) : undefined;
  const title = await page.title().catch(() => "");
  const file = o.photos?.name();
  const shot = file ? await o.photos!.shot(file) : undefined;
  return { ...what, ...(box ? { box } : {}), viewport, url: o.mask(o.url ?? withoutSecrets(page.url())), title: o.mask(title), ...(shot ? { shot } : {}) };
}

/** Two animation frames, bounded: a page that never draws (a hidden window) doesn't hold the action up. */
async function settleFrames(page: Page): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))).catch(() => {}),
    new Promise<void>((r) => {
      timer = setTimeout(r, 500);
      timer.unref?.();
    }),
  ]);
  if (timer) clearTimeout(timer);
}
