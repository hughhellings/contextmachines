/**
 * The agentic tester's loop: a goal in, a checklist of steps out, each passed only when the browser
 * measures its check. The AI is handed in (TesterBrain): it plans the steps and picks one action at a
 * time from a numbered snapshot, and is never asked whether a step passed. Every action goes through
 * act.ts's safety rules. A saved test replays with no AI at all; where a saved element has gone, the
 * AI is asked for that step only and the step says it was healed.
 */
import type { GoalCard } from "./goalspec-types.ts";
import { cardByCode, effectFloor } from "./goalspec.ts";
import { showPlanFirst } from "./view.ts";
import { editedPlanProblem, personSaveMark } from "./viewedit.ts";
import { capCard, capVerdict, LOOSENED_LABEL, notChecked } from "./viewguard.ts";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Frame, Locator, Page, Response } from "playwright";
import { accessRefusal, type AccessRefusal, type OwnerAccess } from "./access.ts";
import { actingActions, ANCHOR_ARG, anchorFacts, bareValueClaim, cardChecksPage, GRAMMAR_WORDS, cardMeasured, hasValue, cardNotHeld, OutcomeWatch, translatedOnly, type CardGate } from "./outcome.ts";
import { act, declinesDialog, guardSite, labelOf, localDialogAnswer, locate, locateLive, locateSaved, onSite, refusedName, reopensConsent, acceptsConsent, refusedOnOwnAccount, refusedPlace, refusedSignedOut, removeAllowed, removingOnly, goalRemoves, goalRemoveAllows, goalRemoveConfirm, type GoalRemove, RULES, siteOf, type ActContext, type ErrorKind, type Outcome, hoverWords, primeLocalHost } from "./act.ts";
import { A_CHALLENGE, blockPageName, blockPageWords, botWall, CHALLENGE_REFUSED, goalAboutNoAccess, startBlock, wallReason, WallWatch } from "./botwall.ts";
import type { SavedStep, SavedTest } from "./cache.ts";
import { draftOf, type DraftPlanStep } from "./draft.ts";
import { checkFrom, PLAN_RULES, withoutSecrets } from "./cache.ts";
import { answerAbout, ANSWER_FRAMES, answerGate, echoesQuestion, howtoAnswer, mendGuessedChecks, PERIOD_ADJ, pressPeriod, questionOf, questionPlanProblem, routeOf, savedAnswerOf, saysNothingOfSite, trimQuestionCard } from "./answer.ts";
import { onConsentHost, rejectConsent, rejectsConsent, wallShows } from "./consent.ts";
import { aimAtNamedControl, asksOffered, dropdownCheckProblem, offeringDropdown, onlyDropdownOffers, lacksWords, mayHoldWords, namedDropdowns, namedOffers, namedOptionsLack, optionChoiceProblem, otherDropdownProblem, ownerIs, stepDropdown, stepValueCheck } from "./dropdown.ts";
import { consentBlockedReason, consentStoodInWay, expiredPage, goalAboutRefusal, pressRouteKey, REFUSED_STATUS, refusedRouteProblem, refusedWords, samePressRefused, watchRefusals } from "./declined.ts";
import { echoedAfterTold, LIVE_RETRIES, moreTogglesAfterTold, retryTold, togglesChanged, withoutUndoneToggles, type ToggleSnap } from "./retry.ts";
import { bridgeAsk, bridgeReason, itemsBridgeEligible } from "./itemsbridge.ts";
import { itemsHold } from "./items.ts";
import { alertLine, CHECK_WAIT_MS, dropdownsOn, checkMayScroll, codePageOn, deviceCheckOn, expected, itemsArgOf, onlyOnControls, ownAlerts, SEVERAL_DROPDOWNS, verify, type Verified, type VerifyOpts } from "./check.ts";
import { blocksWith, contextsWith, freshAgain, freshDoneBlock } from "./fresh.ts";
import { ANSWER_VIEW_CHARS, changeOf, observe, optionsListedUnder, ownerAddress, PLAN_SNAPSHOT_CHARS, SNAPSHOT_CHARS, type Snapshot, type SnapTarget } from "./observe.ts";
import { A11yLog } from "./a11y.ts";
import { FrictionLog, closesPopup, interactionsOf, openDialog, pageErrors, unnamedControl } from "./friction.ts";
import { actionPhotos, launch, placeOptions, record, SIZE, sizeOptions, type Place, type Recording, type StorageState } from "./record.ts";
import { deepText, seeShadowRoots } from "./shadow.ts";
import { viewportOf, type Viewport } from "./viewport.ts";
import { liveOnSight } from "./paygate.ts";
import { checkoutOf, providerOf } from "./paymode.ts";
import { payModeOf } from "./paysurface.ts";
import { fillPlaceholders, isPasswordName, makeMasker, placeholderNames, secretName, splitName, usesPlaceholder, type Fresh, type Masker, type Resolver } from "./placeholders.ts";
import { fieldFacts, madeUpValue, refusedMadeUp, requiredEmpty, varHint, type MadeUpRules } from "./values.ts";
import { attachAppLog, cleanUrl, type AppLog } from "./applog.ts";
import { goalNeverSignsIn, guessCantPass, passwordGateHint, passwordGateNeeded, passwordStuckWords, refusedOnPurpose, SHOWN_NAMES, shownCredentialsLine, takeShownCredentialsFresh, takeShownCredentialsOn } from "./testcreds.ts";
import { detectProtection, guardedSend, humanCheck, probePage, protectionEnd, unsolvedWidget, WIDGET_KINDS } from "./detect-botwall.ts";
import { maskOptions, SecretFields, SECURE_FIELDS } from "./maskshot.ts";
import { SIGN_IN_OWN_VIDEO, SIGN_IN_SAVED, signedInCard, TYPING_CARD, VIDEO_CARD, VIDEO_DOTS, VIDEO_STILL_SHOWS } from "./cover.ts";
import { failedLine, networkWatch, pageSignature, POLL_MS, SETTLED_AGAIN_MS, SETTLED_WAIT_MS, VERDICT_WORDS, waitForChange, waitWords, WAIT_MAX_MS } from "./waitfor.ts";
import { asideProblem, createsRecord, fillRecordOf, forAnotherPurpose, formFields, formKey, joinRecords, namedIn, newNudge, nudge, pressCandidate, sendsOn, shownFields, type FillRecord, type FormScan } from "./fill.ts";
import { goalPressWords, namesOtherPress, padEntered, padEnteredNote, padOnPage, pressKindAsked, saysNotDone, stepPressWords, withoutAskedItem } from "./intent.ts";
import { controlMoreNeeds, controlOnlyDownload, downloadControlOf, goalAsksForFile, nameHoldsControl, namesControl, namesLabel, scrollsToLook, shownAlready, widgetNavPress } from "./intent.ts";
import { boundedUniversal, forcedUniversal, looseQuantClause, quantClause, universalMeasures } from "./quantify.ts";
import { holdsStems, rankingStems, rankingWords, wholeListClaim } from "./wholelist.ts";
import { labelActs, labelNotes, strictestNeeds } from "./steplabel.ts";
import { AUTOSAVED_LABEL, COMMIT_CONTROL, fieldLeftOnPage, gives, goalAsks, goalJudgeClaim, measuredNothing, nothingWorked, unmeasuredGoalClaim, intentNeeds, intentShortfall, looksOnly, namesDone, newConfirmations, PICK_COMMIT, pickedOnly, saveControlOnPage, savePress, sendName, shortfallProblem, withoutChoices, withoutSignIn, type AutosaveSeen, type IntentNeeds, codeTypedInBoxes, savesRecord, changeConfirmations, shownWords, typedLeft, commitsEach, uncommittedIn, withShownSaves, sameFormSubmits, anyItemGoal, anotherItemProblem, particularFiles, triedOf, saysToOrder, CHECK_WORDS, doingUncovered, goalDoings, clauseDone, saysToDo } from "./intent.ts";
import type { AppLogEntry, ProtectionFinding } from "../../../../cli/app/contracts.ts";
import { ACTION_TYPES, LONG_PRESS_MAX_MS, LONG_PRESS_MS, MODIFIERS, modifiersFrom, CouldNotRun, NOT_SIGNING_IN, POINTER_VERBS, WIDGET_VERBS, type Action, type Answer, type CachedAction, type Found, type Period, type Check, type ImageInput, type JudgeInput, type PlannedStep, type StartPage, type StepResult, type SubAction, type Target, type TesterBrain, type TestEvent, type TestResult, type TestVerdict } from "./types.ts";
import { navChecksOffStart, planOffGoal } from "./goalcheck.ts";
import { afterSignIn } from "./signedin.ts";
import { measuredPlanChecks } from "./measured.ts";
import { countSaysClause, nativeOptionShown } from "./count-items.ts";
import { foldLower, textHas, wholeNameQuery } from "./fold.ts";
import { backProblem, LOST_CONFIRM_MS, lostReason, movesOnly, ownPressLost, sameView, seekInsteadOfScroll, viewOf, type ViewPrint } from "./steady.ts";
import { fenceNotes, notesDigest, notesRecord, tidyNotes } from "./notes.ts";
import { recallFor } from "./recall.ts";
import { aimDrift } from "./aim.ts";
import { recoveryPick, choicesIn, MAX_RECOVERIES, optionProblem, recoveryFor, refusalIn, tryLine, type Choice, type Recovery } from "./recover.ts";
import { echoOnly, noReloadBlock, notReloadedNote, setOnlyNoReloadBlock, ECHO_NOT_SAVE, NOT_RELOADED } from "./reload-note.ts";
import { actOf, LIST_ADD, listLinks, listsByButtons, readFields, proofPlan, proveWrite, safeToReopen, readPlain, urlKey, WriteWatch, type ProofAct, type Reading, type WriteProof, keptNow, pageOnlyFacts, pageOnlyProof, notPageOnly, stampFirstAction, watchLoadReads, pageOnlySeen, pageOnlySavedLine, wizardDoneSeen, PAGE_ONLY_SEEN, readSaid, BROWSER_KEPT, VIEW_ONLY_SEEN, sentNothing, viewOnlyGoal, setOnlyGoal, savePressed, saveControlShown, SET_ONLY_SEEN, keptByReload, reloadCounts, baselines, watchSockets, onlyMoved, readBare, lastDoing, waitForLateSave, pageOnlyMayPass, checkedProofPlans, refusedWrite, refusedOwnWrite, backgroundRefusal, changesRecord } from "./proof.ts";
import { foundOf, itemAskOf, readItem, readList, type ListRead } from "./found.ts";
import { doingPart, judgeLiftBlocked } from "./judgelift.ts";
import { confirmJudged, HOLDS_THEN_UNSURE, judgedTwice, judgeOnlyUnsure, unsureSaid } from "./judgetwice.ts";
import { answerDialog, dialogNote, Downloads, downloadsOf, lessTypingSetAfter, measuredHeld, Tabs, typingTaintsCheck } from "./widgets.ts";
import { DONE_EARLY_KINDS, doneEarlyBy, firstHeldAfter, type StepDid } from "./done-early.ts";
import { isLocalHost } from "./inbox.ts";
import { fileMentions, listProjectFiles, missingProjectFiles, projectFileMissingWords } from "./files.ts";
import { brokenValueFinding, brokenValueNote, brokenValueWhy, CHECKS_LISTED, CHECKS_VALUE, LOADING_WAIT_MS, listedStillLoading, loadingLine, onlyLoading, stillLoadingWhy } from "./defects.ts";
import { kindsAsked, pageContradictions, type Contradiction } from "./sanity.ts";
import { plainAiWords } from "./plainwords.ts";
import { dropSaid, noStepDown, rankDrops } from "./replanrank.ts";
import { NO_MARKS, refusalMarksOnPage, refusalNewlyMarked, watchInvalid } from "./refusal.ts";
import { aimedAtJudge, cleanClaim, claimProblem, DRAWN, failPageQuote, isMeasurableJudged, judgedOutcome, newPageQuote, TYPES_WORDS, SAVES, withoutFieldValues, goalQuotes, judgedPlanProblem, MAX_JUDGED_STEPS, MEASURABLE_HINT, secondOpinionClaim, secondOpinionChecked, secondOpinionWanted, browserBoxClause, type JudgedOutcome, successShift, pageErrorLine, secondLookWanted, refusalOnlyGoal, expectsRefusal, drawnTextWanted, drawnTextClaim, drawnTextRead, DRAWN_PICTURE_JUDGED, drawnPictureLabel, unaskedCheckMissed, judgeAnswerFrom } from "./judge.ts";
import { alertLines, deadPress, filledPasswordShown, namedLikeGoal, newRefusals, pageState, sentOutsideOtherPresses, silentFailure, typedPasswordIn, type PressMark, pressItem, pressOf as marksPress } from "./silent.ts";
import { blindFacts, blindPage, DRAWN_SHARE, drawnShare, GRID_PX, maskedShot, NO_PICTURE_SECRET, PICTURES_BLIND_MAX, PICTURES_FALLBACK_MAX, PICTURES_PER_TEST, screenHash, ShotDesk } from "./shot.ts";

/** The run's drags (onto a place, or by pixels), and how many the browser measured landing in their box. */
export class MoveTally {
  moved = 0;
  landed = 0;
  /** Something typed, picked, uploaded or set in the run too: a record made, which a drop's landing can't vouch for. */
  wrote = false;
  count(o: { done: Pick<CachedAction, "type">; landed?: boolean }): void {
    if (/^(fill|select|type|upload|slide|check|uncheck)$/.test(o.done.type)) this.wrote = true;
    if (!movedThings([o.done])) return;
    this.moved++;
    if (o.landed) this.landed++;
  }
  /** At least one drag, every one measured landing (a drag by pixels never is), and nothing else written. */
  allLanded(): boolean {
    return !this.wrote && this.moved > 0 && this.landed === this.moved;
  }
}

/** Whether these actions moved something with the pointer (a drag onto a place, or by pixels). */
export function movedThings(actions: readonly Pick<CachedAction, "type">[]): boolean {
  return actions.some((a) => a.type === "drag" || a.type === "drag_at");
}

/** A control named like a save, never "Continue" or "Next" (which only go through a wizard): what clears a refusal the page showed. */
const SAVE_WORD = /\b(save|submit|add|create|confirm|record|place|publish|post|send|update)\b/i;

export const DEFAULTS = { maxActions: 25, maxPerStep: 8, minutes: 3, maxSteps: 8 } as const;

/** How many times a step's budget its first fills of distinct fields give back: a form of 30 fields is filled in whole, never without end. */
export const FORM_TURNS = 4;
/** How many times a step's budget presses that visibly changed the screen may give back (screenTurnBack). */
export const SCREEN_TURNS = 2;
/** The most notes a run keeps about what it noticed on a page that decided no verdict. */
const PAGE_NOTES_MAX = 3;
/** How many of the lists shown before presses a find that asks for the latest keeps (found.ts latestOf): the newest ones. */
const LIST_READS_KEPT = 20;
/** The presses whose turn a change of the screen's look gives back. */
const SCREEN_PRESSES: ReadonlySet<string> = new Set(["click", "dblclick", "long_press", "click_at"]);

/**
 * Whether a press gives its turn back: it was a press (a click, or one at a point of the picture), the
 * next look saw a change, and the screen's look (screenHash) before and after differ. Measured, no AI;
 * only ever more turns, never a check or a pass.
 */
export function screenTurnBack(type: string, result: string, before: string | undefined, after: string | undefined): boolean {
  return SCREEN_PRESSES.has(type) && result === "changed" && Boolean(before) && Boolean(after) && before !== after;
}

/**
 * How many presses that changed the page (a date picker stepped a month, a stepper counted up, a
 * custom list opened) give their turn back in a step that fills a form: twice the step's budget, as one
 * hostile date picker can take a dozen. Each must change the page, and the loop guard stops repeats that don't.
 */
export const WIDGET_TURNS = 2;
export const widgetTurnBudget = (maxPerStep: number) => maxPerStep * WIDGET_TURNS;

/** Why a draft's step done for the first time is NOT SURE: it did nothing, or its check proves nothing. */
export function draftProvesNothing(didSomething: boolean, weak: string | undefined, check: string, mask: (s: string) => string = (s) => s): string {
  const why = weak ? `its check (${check}) proves nothing: ${weak.replace(/, so it proves little$/, "").replace(/^its check /, "it ")}` : "its check measured only what was there before it, so it proves nothing";
  return mask(`this step ${didSomething ? "ran, but" : "did nothing, and"} ${why}; the draft is kept: change this step's check to something that only shows once the step is done (like a confirmation message), and run it again`);
}

/**
 * An address check on a step on the way, failed only because the tab shown is a window the page
 * opened and wrote itself (window.open then document.write: its address stays about:blank, it has no
 * address of its own). The check can't be measured there, which is no failure of the site: the step goes
 * on, said as weak, and the next steps' checks decide. Never the last step (a window that should have
 * gone somewhere and stayed blank is the FAIL it is), never the first tab, never another kind of check.
 */
export function blankWindowAddress(o: { kind: string; last: boolean; keptWindow: boolean; shownUrl: string; check: string }): string | undefined {
  if (o.kind !== "url_contains" || o.last || !o.keptWindow || o.shownUrl !== "about:blank") return undefined;
  return `its check (${o.check}) is of the address, and the tab shown is a window the page opened and wrote itself (about:blank: it has no address of its own), so it can't be measured there: the next steps' checks decide`;
}

/** Why a draft's step can't run with no AI: it has never been done, so there is nothing to replay. */
/** What is left of a replayed step whose saved actions all ran but whose check didn't hold after them, for the AI. */
export const replayMissed = (v: { expected: string; found: string }): string => `its saved actions ran, but its check (${v.expected}) didn't hold after them (${v.found})`;

/** Why a draft whose steps all passed on replay is still NOT SURE with no AI: it never passed its end checks. */
export const DRAFT_END_NO_AI = "this is a draft test that hasn't passed yet, and there's no AI (--ai) to ask the checks at its end that a draft must pass once: run it once with an AI, and its pass is saved for replay";

export const DRAFT_NO_AI = "this step of a draft test hasn't been done yet, and there's no AI to do it (--ai): run the draft once with an AI, and its pass is saved for replay";

/** How long a visitor's check waits for a big public site to settle (ads, players, late drawing). */
export const VISITOR_CHECK_WAIT_MS = 10_000;

/** Waits in a row the actor may ask for: one more ends the step. */
const MAX_WAITS = 2;
/** Times a live step's actor is told a check it needs doesn't hold yet: LIVE_RETRIES (retry.ts), a fixed cap in code, spent from the step's own budget. */
const LIVE_RETRY_CAP = LIVE_RETRIES;
/** Waits in one step at most, those the page answered counted too. */
const MAX_WAITS_IN_STEP = 6;
/** A wait the page answered goes on until the page holds still this long (at most maxMs more): the actor sees a finished page. */
const WAIT_SETTLE = { stableMs: 800, maxMs: 5_000 } as const;
/** The rest of the page sent again on a second look in a step, at the same address, in characters. */
export const REST_AGAIN_CHARS = 4000;

export interface RunOptions {
  goal: string;
  url: string;
  /** The goal read once into a card (goalspec.ts): what the run must show at the end. Carried, not yet read by any verdict rule. */
  goalCard?: GoalCard;
  /**
   * Called once the plan is final and the page is open, before the first action (the planned view; view.ts).
   * It gets a deep copy. It may hand back a plan a person edited at the Keep/Edit moment (viewedit.ts
   * keepOrEditPlanned, where the edit guards ran): the run then uses that plan, after its own last check
   * (editedPlanProblem) and the same plan rules every plan gets. Its checks are then the person's
   * (personChecks): an outcome of the goal no measured line holds ends the run at most NOT SURE.
   */
  beforeFirstAction?: (plan: (PlannedStep & { actions?: CachedAction[] })[], o: { replay: boolean }) => Promise<void | { plan?: (PlannedStep & { actions?: CachedAction[]; assert?: true })[]; loosened?: true }>;
  /** Plans and acts. Without one, only a saved test can run, and a step that needs healing ends not sure. */
  brain?: TesterBrain;
  /** A saved test to replay. */
  saved?: SavedTest;
  /**
   * This run plans afresh because a saved test of this goal was recorded under older rules and couldn't
   * do what it says (staleSteps): why, in a person's words. The live view and the result say so. runTest
   * sets it itself when it is given such a saved test and an AI; the app's cards (runPlan) set it too.
   */
  replanned?: string;
  /**
   * The saved test's cards have ones the person wrote that aren't in `saved` (a card switched off, Login
   * cards for more than one account): it is never planned again from its goal over them (runPlan).
   */
  ownedCards?: true;
  /** The project's app name: a saved test of that app is at home on this address (healed and saved). */
  identity?: string;
  /** Steps the person gave (--steps): the planner keeps them and only adds checks. */
  given?: string[];
  /** The run's folder: video, photos. */
  dir: string;
  headed?: boolean;
  /** A browser to use instead of starting one (tests share one). */
  browser?: Browser;
  maxActions?: number;
  maxPerStep?: number;
  minutes?: number;
  allowHosts?: string[];
  vars?: Record<string, string>;
  on?: (event: TestEvent) => void;
  /** How long a check waits for the page to settle (default 5s). */
  checkWaitMs?: number;
  /** A saved browser session to start signed in with (test --setup's file, or an account's), for the first look and the run. */
  storageState?: string;
  /**
   * The account the run starts signed in as (with `storageState` and `secrets`: the app signed in first). The
   * planner is told, and plans nothing that opens, fills or submits the sign-in form (signedin.ts). Unset:
   * the label is read from the account's value names ({demo.password} → demo).
   */
  signedInAs?: string;
  /**
   * A test account's values ({admin.username}, {admin.password}), asked for by name. The AI is told
   * only the names; every value is added to the masker before the first look, so none reaches it.
   */
  secrets?: Resolver;
  /** The masker to use (and tell new values to), shared with whoever shows the run's words. Made from `vars` when not given. */
  masker?: Masker;
  /**
   * After a full pass of a test that didn't sign out, the session is written back here: a site
   * that rotates its refresh token on every use keeps working on the next test.
   */
  writeBackTo?: string;
  /**
   * The sign-in guard shared by every run of a suite (hard rule 8): how many sign-in submits each
   * account has had, and the accounts whose password the site has said is wrong. One rejected
   * password stops that account; at most 3 submits per account in any case.
   */
  signInGuard?: SignInGuard;
  /** The sign-in page's path for this account: a signed-in test that lands back on it has lost its session. */
  signInPath?: string;
  /** On a full pass, save the browser's session here (owner-only): what test --setup is for. */
  saveStateTo?: string;
  /** No video and no photos (a sign-in run: its screens would show what was typed). A test that types a --var value never keeps any either. */
  noMedia?: boolean;
  /**
   * Make up no values at all (test --setup): a sign-in is typed only from what it was given. A goal or
   * steps that use a {name} make nothing up either.
   */
  noMadeUp?: boolean;
  /**
   * What to say when a step needed a password nobody gave and this host has a saved session (or had
   * one): the session is missing or expired, and --setup signs in again. Said instead of the --var hint.
   */
  signInHint?: string;
  /** Find nothing again with the AI, and save nothing: the test runs somewhere other than its own address (--url in a suite). */
  noHeal?: boolean;
  /**
   * A visitor's test (a task suggested for a site): a consent wall is answered "no" as the site opens
   * (consent.<site> allowed only then), nothing that signs in is pressed, and a big public site gets
   * longer waits. Saved with the test, so a replay is done the same way.
   */
  visitor?: boolean;
  /** A test's After: the names of what its setup made, which a delete-like control may be pressed for (act.ts removeAllowed). */
  mayRemove?: readonly string[];
  /**
   * On a local address only (localhost, 127.0.0.1, [::1], *.localhost, *.test: act.ts localShopHost), where
   * nothing real can be bought, Buy, Checkout and Place order may be pressed (act.ts localShopAllows); the
   * step's action says so. Never in a visitor's test, nor in a run that may pay (--pay has its own gate).
   */
  localShop?: boolean;
  /**
   * A guide's run (cli/guide-command.ts). Each action's photo is masked for personal data too
   * (personal-mask.ts), and a photo that can't be masked isn't kept (no photo, the step weak). A press the
   * deny list refuses gets its record, so the guide shows the control it stopped before (D3a); the goal's
   * own deletes and the local-address presses stay refused.
   */
  guide?: true;
  /**
   * Handed the recorded page as soon as it exists, before the site opens (the web view's live screen).
   * `noMedia`: this run keeps no video or photos (a sign-in run), so nothing of its screen may be shown
   * either. A run that may type a stored value keeps both, `covered`: its frames show the cover's card
   * while a stored value is typed or shows (cover.ts).
   */
  onPage?: (page: Page, info: { noMedia: boolean; fields?: SecretFields; /** The page has the cover (cover.ts): its frames never show a stored value. */ covered?: boolean }) => void | Promise<void>;
  /** The cover's card went up (a stored value is being typed) or came down: for the live screen's words. */
  onCover?: (e: { up: true; words: string } | { up: false }) => void;
  /**
   * The video of this run's sign-in (a run of its own just before, by ensureSession), with its boxes as
   * dots: copied into this run's folder as sign-in.webm, beside the run's own video.
   */
  signInVideo?: string;
  /** Stop: no further action is taken, and the step running ends not sure ("stopped by you"). Whoever aborts also closes the browser for a hard stop. */
  signal?: AbortSignal;
  /** How long, in all, the run waits for a bot check to clear by itself (BOT_WALL_WAIT_MS; tests make it short). */
  wallWaitMs?: number;
  /** The longest one "wait" lasts while the browser watches the page for a change (WAIT_MAX_MS; tests make it short). */
  waitMaxMs?: number;
  /**
   * This run signs in as (or signs up) a test account on `host`, a host where the person may sign
   * in (owned, or acknowledged), so a "send code / send link" button may be pressed there (at most 3 times). Ignored for a
   * visitor's test. `signUp`: its form may also ask for a name and a password.
   */
  codeSends?: { host: string; signUp?: boolean };
  /**
   * The exact hosts (port included) a test account's values may be typed on: the account's own, and
   * hosts marked as the person's or where they said it's their own account. With `secrets` and no list,
   * only the start host (failing closed: a caller that forgets gets the strict rule).
   */
  accountHosts?: string[];
  /** Signed in with the person's own account on a host that isn't marked as theirs (only acknowledged): see act.ts refusedOnOwnAccount. */
  notOwned?: boolean;
  /**
   * This run may pay, in a provider's test mode only, on these hosts the person marked as theirs
   * (accounts' owned hosts). Never set for a visitor's test. Unset: the deny list stands as it is.
   */
  payments?: { owned: readonly string[]; /** Shared by every run of one test (a sign-in again runs it twice): one final pay press in all. */ finalPresses?: { n: number } };
  /**
   * What the owner of the start site issued for it (a bypass secret, a service token, a basic-auth
   * login, a header of their own, a Clerk Testing Token), sent only to its exact host by guardSite.
   * Every value in it is masked from everything shown.
   */
  owner?: OwnerAccess;
  /** The start host is marked as the person's own: a bot check that stays there says which owner token to set (ACCESS_TOKEN_REQUIRED). */
  ownedHost?: boolean;
  /**
   * A sign-in window the page opens on a host allowed for it (the provider's, given with
   * --allow-host) is left to finish and answer its opener, not closed. Nothing is done or typed in it.
   */
  keepPopups?: boolean;
  /** Hosts treated as a sign-in provider's beside the listed ones (a test's fake provider): nothing is typed there. */
  providerHosts?: string[];
  /** No check is judged by an AI: none is planned, no second opinion is asked, and a saved judged step is not sure. */
  measuredOnly?: boolean;
  /**
   * The project says its site doesn't keep data across reloads (a demo or prototype): the reopen check
   * (proof.ts, a fresh load) is skipped and the run says so (RELOAD_CHECK_OFF). The steps' own checks decide
   * as with no proof, and a write passed by an AI judge alone is still NOT SURE: this never adds a pass.
   */
  noReloadCheck?: boolean;
  /**
   * Steps (by their place in `saved.steps`, from 0) whose check the person wrote or edited (the app's
   * cards): a check you asked for never gets a second opinion. A saved Assert step never does either.
   */
  ownChecks?: readonly number[];
  /** Each protection the run meets, named, as it is found. */
  onProtection?: (f: ProtectionFinding) => void;
  /** Each new app-log line as it happens (site text: show it as text only). */
  onLog?: (e: AppLogEntry) => void;
  /** The page's size, for the first look and the run (a viewport.ts preset, or PHONE for a phone's width). Default SIZE. Said in the result. */
  viewport?: Viewport;
  /**
   * The person's notes about how the site works (notes.ts: "What the tester should know about this
   * site"): masked, fenced and given to the planner, the actor and both judges after their own rules,
   * changing none. Only their length and digest are recorded; a saved test passed with other notes is
   * planned again. The caller refuses notes that hold a secret (notesProblem) before they get here.
   */
  siteNotes?: string;
  /**
   * A guide written again in the same project: its proven guide's route, fenced (knownroute.ts fenceRoute), to the
   * planner only, after the notes, so the same guide takes the same route. Masked like every other word; it
   * changes no rule and no check, and nothing is replayed from it.
   */
  knownRoute?: string;
  /** The browser's language and time zone (a de-DE or Arabic user, a user in Tokyo). Default: the machine's. */
  place?: Place;
  /**
   * The project's files folder (contextmachines/files/, files.ts): an upload of "@expenses.csv" gives that
   * file, and nothing else from disk. A goal or step naming an "@file" it doesn't have is BLOCKED
   * PROJECT_FILE_MISSING before the browser opens.
   */
  projectFiles?: string;
}

/** What a stopped run says. */
export const STOPPED_BY_YOU = "stopped by you";

/** Shared by the runs of one suite: sign-in submits per account, and accounts the site said no to. */
export interface SignInGuard {
  submits: Map<string, number>;
  rejected: Set<string>;
  /** Accounts whose sign-in met "confirm it's a new device": not sent again in this run or suite (each send could mail the person). */
  deviceCheck?: Set<string>;
}

/** Sign-in submits one account may have in a run or a suite, whatever happens. */
export const MAX_SIGN_IN_SUBMITS = 3;

export const newSignInGuard = (): SignInGuard => ({ submits: new Map(), rejected: new Set(), deviceCheck: new Set() });

/** Words a page says when a password was refused or the account is now locked. */
export const CREDENTIAL_REFUSED = /\b(wrong (email|e-mail|username|user name|password|credentials)|incorrect (email|e-mail|username|password|credentials)|invalid (email|e-mail|username|password|credentials|login)|(password|email|e-mail|credentials) (is |are |was |were )?(incorrect|wrong|invalid|not right)|(doesn'?t|does not|didn'?t|did not) match|(account|user) (is |has been )?(locked|blocked|suspended)|too many (failed )?(attempts|tries|sign-in attempts))\b/i;

export interface RunOutcome {
  result: TestResult;
  /**
   * A test started with a saved session found itself signed out (it was sent to the sign-in page, or
   * a step needed a password): the session has expired. Whoever ran it may sign in again (with no AI)
   * and run the test once more, from step 1.
   */
  sessionExpired?: true;
  /** What to save for the next run: only after a full pass that wasn't a plain replay. */
  save?: Omit<SavedTest, "version" | "savedAt">;
  /**
   * What to keep after a finished NOT SURE or FAIL (draft.ts draftOf): the steps that passed with what was
   * done, the rest with their planned checks and nothing done. Never a pass; never over a plain saved test.
   */
  draft?: Omit<SavedTest, "version" | "savedAt">;
  /**
   * A guide's run that stopped before its last press (RunOptions.guide): its steps up to that press, the press saved
   * as a stop (CachedAction stop), found and shown on replay and never made. Never with `save` or `draft`.
   */
  upToStop?: Omit<SavedTest, "version" | "savedAt">;
  /**
   * A guide's NOT SURE whose end alone is unconfirmed (TestResult.endUnconfirmed): every step as it was done, so a
   * replay walks it whole and checks the end page again. Its draft may be there too; whoever saves this decides.
   */
  walk?: Omit<SavedTest, "version" | "savedAt">;
}

/**
 * Hides --var values (and, told more mid-run, account values and codes) wherever they show: each
 * becomes its {name}, in every form a site may echo it (placeholders.ts). Longest first, so one inside
 * another doesn't leave a piece. A value of one or two characters is no secret, and hiding it would
 * break every word it is part of.
 */
export function masker(vars: Record<string, string> = {}): Masker {
  return makeMasker(vars);
}

/** A step that quietly does less than the goal: the browser, not the planner, decides what is refused. */
const SOFTENED = /\b(without (actually )?(clicking|pressing|sending|submitting|saving|deleting|paying|confirming)|stop(ping)? (just )?(before|short of)|do(n't| not) (actually )?(click|press|send|submit|pay|delete|confirm)|avoid (clicking|pressing|sending|submitting)|instead of (clicking|pressing|sending|submitting)|(only )?(locate|find) (the|a) .{0,40}\b(button|control) (but|and) (not|don't))/i;
/**
 * A step that does less than the goal ("type a password without submitting"): only when the goal asks
 * for something that sends, keeps or may be refused. A goal that only looks ("check the sign-in password
 * field hides what you type") may be planned without sending anything.
 */
export function softensGoal(goal: string, words: string): boolean {
  if (!SOFTENED.test(words)) return false;
  const g = asNounBook(goal);
  return Boolean(refusedName(g)) || KEEPS.test(g) || /\b(submit|send|save|pay|delete|confirm|click|press|buy|order|place|publish|post|book|checks? ?out|remove|register|sign ?up)/i.test(g);
}
/** A step that changes something on the page: it needs a check that shows it worked. */
const DOES = /\b(fill|type|search for|submit|save|send|sign in|log in|create|add|upload)\b/i;
/** Keeps or sends something: a step that does this always needs its own check. */
const KEEPS = /\b(fill|submit|save|send|sign in|log in|create|add|upload)\b/i;
/** A search on the way to a result (typed, then a result chosen) may leave its check to the next step. */
const onTheWay = (words: string) => /\bsearch/i.test(words) && !KEEPS.test(words);
/** A press that may lead to the next page of a wizard (its turn given back once for each new address). */
const POINTER_TURNS: ReadonlySet<string> = new Set(["click", "dblclick", "press", "long_press"]);
/**
 * A step's words without the names of the controls it presses: "Click the \"Add expenses\" button" opens
 * something, it doesn't add anything. Quoted names, the words between "the" and "button", "link",
 * "tab", "card", "tile", "menu", "dialog", "form", "page", "panel" or "options", and the "add" of "open
 * Add expenses", are left out of what the step is read as doing, unless the name itself sends something
 * ("the Save button" still saves) or does something ("Add to cart", "Add member", "Fill in"). An
 * "Add …" name is only left out when the step says it opens or goes somewhere.
 */
const SENDING_NAME = /\b(save|submit|send|create|post|publish|confirm|sign[ -]?(in|up)|log[ -]?in|register|upload)\b/i;
/** A name that does something itself ("Add to cart", "Add member", "Fill in", "Type your name"): never left out. */
const DOING_NAME = /\b(fill|type|enter|put|join|invite|cart|basket|bag|member|comment|reply|vote|follow|subscribe|buy|order|pay|book|reserve)\b/i;
/** The step says it opens or goes to something: only then is an "Add …" name read as a place ("Open Add expenses"). */
const OPENS = /\b(open(?:s|ing)?|go(?:es|ing)? to|navigate to|start(?:s|ing)?|begin(?:s|ning)?)\b/i;
export const withoutControlNames = (words: string) => {
  const opens = OPENS.test(words.replace(/["“”][^"“”]{1,60}["“”]|‘[^‘’]{1,60}’/g, " "));
  const keep = (name: string) => (SENDING_NAME.test(name) || DOING_NAME.test(name) || (/\badd\b/i.test(name) && !opens) ? name : " ");
  return words
    .replace(/["“”][^"“”]{1,60}["“”]|‘[^‘’]{1,60}’/g, keep)
    .replace(/\b(?:the|its|a)\s+((?:[\w&+'’-]+\s+){1,4})(?=(?:button|link|tab|card|tile|menu|dialog|form|page|panel|options?)\b)/gi, (all, name: string) => all.replace(name, keep(name)))
    // "Open Add expenses", "go to the add expense page": what is opened, not what is done.
    .replace(/\b(open(?:s|ing)?|go(?:es|ing)? to|navigate to)\s+(the\s+|an?\s+)?add\b/gi, "$1 $2");
};

/**
 * A goal that says what the person wants to buy or book, and asks to find, show or search for it ("I am
 * wanting to buy a duffel bag. Are you able to find me one?", "I'd like to book a table, show me what's
 * free on Friday"): the test is finding it, so the plan needn't press buy. The browser still refuses to
 * pay, book or order if a step tries. "Buy the blue mug", with no find, still plans the buy.
 */
const WANTS_TO = /\b(want(s|ed|ing)?|would like|'d like|looking|planning|hoping|thinking (about|of)|need(s|ing)?|keen)\s+(to\s+)?(buy(ing)?|purchas(e|ing)|order(ing)?|book(ing)?|get(ting)?|rent(ing)?)\b/i;
const ASKS_TO_FIND = /\b(find|show|search|look (for|up)|locate|see|browse|compare|recommend|point me|help me find|is there|are there|do you have|have you got)\b/i;
export function onlyFindsWhatTheyWant(goal: string): boolean {
  return WANTS_TO.test(goal) && ASKS_TO_FIND.test(goal);
}

/** How long reading a link's address before it is pressed may take, in ms. */
const LINK_READ_MS = 1000;

/** The address a link target goes to: a saved target's own, else read off the element itself; nothing when it can't be read. */
async function linkAddress(page: Page, target: Target & { ref?: string }): Promise<string | undefined> {
  const href = target.href ?? (await locate(page, target).then((el) => el.first().evaluate((e) => (e.closest("a[href]") as HTMLAnchorElement | null)?.href ?? "", undefined, { timeout: LINK_READ_MS })).catch(() => ""));
  return href && URL.canParse(href, page.url()) ? new URL(href, page.url()).href : undefined;
}

/**
 * A goal that only looks, as the refused-write rule reads it: one that only looks or checks (viewOnlyGoal), or a
 * question or a find (`asks`) whose own words (effectFloor) and goal card both say it only looks. Never one whose
 * save the proof watches for (`proofOn`). Pure.
 */
export function lookOnly(goal: string, o: { proofOn: boolean; asks: boolean; card?: GoalCard["effect"] }): boolean {
  if (o.proofOn) return false;
  return viewOnlyGoal(goal) || (o.asks && effectFloor(goal) === "look" && (o.card ?? "look") === "look");
}

/** What the actor is told for a click on a native select whose options the outline lists (optionsListedUnder). */
export const nativeSelectWords = (ref: string) =>
  `${ref} is a native dropdown (a <select>): its options are listed under it in the outline, and they count as shown while it is closed, so they can be read and checked without opening it (a click opens a list drawn outside the page). To choose one, use select with ${ref} and the option's label; to check what it offers, say done`;

/**
 * How a step's check may read what a dropdown offers (check.ts VerifyOpts.offers): only when its words ask what
 * is offered (dropdown.ts asksOffered), and an option there is one dropdown's only when the dropdown those words
 * name (offeringDropdown) was read alone and offers it. Nothing when the words are about anything else.
 */
export function offersFor(page: Page, stepWords: string, goal: string, labels: readonly string[]): VerifyOpts["offers"] | undefined {
  if (!asksOffered(stepWords, goal)) return undefined;
  const control = offeringDropdown(stepWords, goal, labels);
  return {
    named: async (value: string) =>
      control ? (await namedOffers(page, control, value).catch(() => ({ is: "unknown" as const }))).is === "yes" : (await onlyDropdownOffers(page, stepWords, value)) || (await onlyDropdownOffers(page, goal, value)),
  };
}

/**
 * A passed check of an option shown (element_visible, role option), when the step's words (else the goal's,
 * naming just one) name the dropdown it is in: that dropdown's own options must hold it (dropdown.ts
 * namedOffers), for an option a native select offers. Its options read whole without it: FAIL, saying what it
 * offers; read in part, or the named dropdown not found as one control on a page with several: NOT SURE. Nothing
 * when it offers the option, nothing names a dropdown, or the option is a drawn list's (as it always was).
 */
export async function namedDropdownOffers(page: Page, check: Check, stepWords: string, goal: string, labels: readonly string[]): Promise<Pick<StepResult, "verdict" | "reason" | "evidence"> | undefined> {
  if (check.kind !== "element_visible" || check.role !== "option" || !check.name.trim()) return undefined;
  // Only an option a native select offers (shown while closed, count-items.ts): a drawn list's option shown is as it always was.
  if (!(await page.getByRole("option", { name: wholeNameQuery(check.name) }).evaluateAll(nativeOptionShown).catch(() => [] as boolean[])).some(Boolean)) return undefined;
  const own = namedDropdowns(stepWords, labels);
  const theirs = namedDropdowns(goal, labels);
  const control = own[0] ?? (theirs.length === 1 ? theirs[0] : undefined);
  if (!control) return theirs.length > 1 ? { verdict: "not_sure", reason: `the goal names ${theirs.length} dropdowns, and the check doesn't say which one offers "${check.name}"` } : undefined;
  const r = await namedOffers(page, control, check.name).catch(() => ({ is: "unknown" as const }));
  if (r.is === "yes") return undefined;
  if (r.is === "no" && r.complete) {
    const offers = `${r.options.slice(0, 8).map((x) => `"${clip(x, 40)}"`).join(", ")}${r.options.length > 8 ? ` and ${r.options.length - 8} more` : ""}`;
    const found = `the "${control}" dropdown has no "${check.name}" option (an option of that name shows in another dropdown): it offers ${offers}`;
    return { verdict: "failed", reason: found, evidence: { expected: `the "${control}" dropdown offers "${check.name}"`, found } };
  }
  if (r.is === "no") return { verdict: "not_sure", reason: mayHoldWords(control, check.name) };
  // The named one not found as one control, on a page with one dropdown: the option is that one's.
  if ((await dropdownsOn(page)).list.length < 2) return undefined;
  return { verdict: "not_sure", reason: `an option "${check.name}" shows, but the "${control}" dropdown the words name couldn't be read as one control, so whether it is that one's can't be told` };
}

/**
 * What's wrong with a plan, or nothing. The last step must measure something; a step that measures
 * nothing must be followed by one that does, and may only move about. And the plan must be the
 * goal's: a step that does less than the goal says ("find the Send button without clicking it") is
 * refused, so a goal that asks for something unsafe is planned as it is and stopped by the browser,
 * never turned into a harmless test that passes.
 */
export function planProblem(steps: readonly PlannedStep[], goal = "", o: { measuredOnly?: boolean; given?: readonly string[]; judgedWhereMeasurable?: true; dropdowns?: readonly string[] } = {}): string | undefined {
  if (!steps.length) return "there are no steps";
  if (steps.length > DEFAULTS.maxSteps) return `there are ${steps.length} steps; at most ${DEFAULTS.maxSteps}`;
  for (const [i, s] of steps.entries()) {
    if (!s.title?.trim() || !s.intent?.trim()) return `step ${i + 1} needs a title and an intent`;
    if (!checkFrom(s.check)) return `step ${i + 1}'s check isn't one of text_visible, url_contains, element_visible, element_state, field_value, title_contains, video_playing, video_paused, download_contains, text_formatted, ${o.measuredOnly ? "" : "judged, "}none (with its text, role and name, or claim)`;
    // A download check only where the goal's own words ask for a file (goalAsksForFile): a goal that names a
    // Download button, link or page to see would otherwise be failed on a file it never asked for.
    if (wantsFileUnasked(s, goal, o.given)) return `step ${i + 1}'s download check asks for a file, and the goal names a download button, link or page to see, not a file to get: check that the control shows (element_visible with its role and its name as the page gives it, holding all the goal says of it, as a version number), or a page it names by its address or heading, and don't press it`;
    const more = controlMoreUnmeasured(s, goal);
    if (more) return `step ${i + 1}'s check of the ${more.name} ${more.noun} leaves out what the goal says more of it ("${clip(more.more, 60)}"): give the control's name as the page shows it, holding that too${more.digit ? " (its version number, so a number is in the name)" : ""}`;
    if (softensGoal(goal, `${s.title} ${s.intent}`)) return `step ${i + 1} does less than the goal ("${s.intent.slice(0, 80)}"): plan exactly what the goal says; anything unsafe is stopped by the browser and reported`;
    if (s.check.kind === "element_visible" && !s.check.name.trim()) return `step ${i + 1}'s element_visible check needs the element's name`;
    // A name-less element_state needs every one of the role showing; a goal or step naming how many ("both", "3") must say so in count.
    if (s.check.kind === "element_state" && !s.check.name) {
      const asked = countAsked(`${s.title} ${s.intent}`) ?? countAsked(goal);
      // "all"/"every"/"each": no count, so every one showing must be in the state (a count would pass on some of them).
      if (asked === "all" && s.check.count !== undefined) return `step ${i + 1}'s element_state check has no name and the goal asks about all of them: leave count out, so every one showing must be in that state`;
      if (asked !== undefined && asked !== "all" && s.check.count !== asked) return `step ${i + 1}'s element_state check has no name and the goal asks about ${asked} of them: give count ${asked}, so fewer showing in that state can't pass`;
    }
    if (s.check.kind === "none" && DOES.test(withoutChoices(withoutControlNames(`${s.title} ${s.intent}`))) && !onTheWay(`${s.title} ${s.intent}`) && !typedThenLooked(steps, i) && !lookedAfter(steps, i)) return `step ${i + 1} fills in or submits something, so it needs a real check that shows it worked: what the page shows once it is saved (a message, the new entry in its list, its own page)${o.measuredOnly ? "" : "; when you can't see what that will say, a judged check about it"}`;
    if (s.check.kind === "none" && (i === steps.length - 1 || steps[i + 1]!.check.kind === "none")) {
      return i === steps.length - 1 ? "the last step must have a real check" : `step ${i + 1} has no check, so step ${i + 2} must have one`;
    }
  }
  // A member question's plan never names the person (questionPlanProblem): its checks are the answer gate's, not a name's.
  const part = questionOf(goal)?.member ? undefined : partNameCheck(steps, goal);
  if (part) return `step ${part.i + 1}'s ${PART_NAME} ("${part.part}" of "${part.name}"): anyone else called "${part.part}" would pass it; check the whole name, "${part.name}"`;
  // Judged checks (judge.ts): at most 2, a plain claim about the page, never on a step that types, none with --measured-only.
  const judged = judgedPlanProblem(steps, { ...o, goal, ranks: wholeListGoal(goal) });
  if (judged) return judged;
  const where = addressOnlyCheck(steps, goal, o);
  if (where) return where;
  // The thing a find asks to be handed is read, never done ("give me the latest post" posts nothing: intent.ts withoutAskedItem).
  const asked = onlyFindsWhatTheyWant(goal) ? undefined : refusedName(withoutAskedItem(asNounBook(goal)));
  if (asked &&!steps.some((s) => refusedName(`${s.title} ${s.intent}`) || namesRefusedOf(goal, `${s.title} ${s.intent}`))) {
    return `the goal asks for something that may be refused (${asked.replace(/^.*? wasn't pressed: /, "")}): keep that step, as the goal says it; the browser stops it safely and reports it`;
  }
  const ranked = wholeListUnjudged(steps, goal, o);
  if (ranked) return ranked;
  // A choice checked by its option being listed: a dropdown lists it whether or not it is chosen (dropdown.ts).
  const listed = optionChoiceProblem(steps, goal);
  if (listed) return listed;
  // A choice in a named dropdown checked by naming the value: any dropdown showing it would pass (dropdown.ts).
  return dropdownCheckProblem(steps, goal, o.dropdowns);
}

/**
 * A name of two words or more a goal gives: quoted, or capitalised words in a row that don't start a sentence
 * ("Theo Rivers" in "Check Theo Rivers is listed"). Letters only: "Python 3.12" is a version, not a name.
 */
const NAME_RUN = /(?<=[^.!?\s]\s+|[,:;]\s*)\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)+/gu;
/** Words right before a name that make it a person's ("named", "by", "meet"). */
const PERSON_BEFORE = /\b(?:named|called|by|listed|meet|author|presenter|member|person)\s+$/i;
/** Words right after a name that make it a person's ("… is listed", "… works for them", "… is on the team"). */
const PERSON_AFTER = /^\s+(?:(?:is|are|was|were)\s+(?:still\s+|currently\s+)?(?:listed|named|employed|working|a\s+member|on\s+the\s+(?:team|staff|board))|works?|worked)\b/i;
/** A step's words that press or open a control by its name ("Click Account Settings"): that name is a label, not a person's. */
const PRESSES_NAME = (name: string) => new RegExp(`\\b(?:click|press|tap|open|go\\s+to|select|choose)\\b[^.]{0,20}${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
/** The start of partNameCheck's words, for repairPlan. */
const PART_NAME = "check names only part of a name the goal gives";

/**
 * The names of two words or more a goal gives of a person, as it writes them: quoted, or capitalised words in a row
 * (NAME_RUN) with a person's words beside them ("named Theo Rivers", "Theo Rivers is listed"). Never a label of the
 * site's ("Go to Account Settings", "the Pro Plan costs £29"), which the page may show in part. Pure.
 */
export function fullNames(goal: string): string[] {
  const quoted = goalQuotes(goal).filter((q) => /^\p{L}[\p{L}'-]*(?:\s+\p{L}[\p{L}'-]*)+$/u.test(q.trim()));
  const runs = [...goal.matchAll(NAME_RUN)].filter((m) => PERSON_BEFORE.test(goal.slice(0, m.index)) || PERSON_AFTER.test(goal.slice(m.index + m[0].length)));
  return [...new Set([...quoted, ...runs.map((m) => m[0])])];
}

/** The names a goal gives of a person (fullNames) that no step presses or opens by name: a control's label is no person. Pure. */
const personNames = (steps: readonly PlannedStep[], goal: string) => fullNames(goal).filter((n) => !steps.some((s) => PRESSES_NAME(n).test(`${s.title} ${s.intent}`)));

/** The name of `names` a check's words are only part of ("Rivers" of "Theo Rivers"), or nothing. Pure. */
const namePartOf = (names: readonly string[], text: string) => names.find((n) => textHas(n, text) && !textHas(text, n));

/**
 * The first text check that holds only part of a name the goal gives of a person ("Rivers" or "Theo" for "Theo
 * Rivers", personNames): anyone else of that name would pass it. The step, the check's words, the whole name.
 * A check with other words around the name's part ("Welcome, Theo") is not about the name alone. Pure.
 */
export function partNameCheck(steps: readonly PlannedStep[], goal: string): { i: number; part: string; name: string } | undefined {
  const names = personNames(steps, goal);
  for (const [i, s] of steps.entries()) {
    for (const c of [s.check, ...(s.also ?? [])]) {
      if (c.kind !== "text_visible") continue;
      const name = namePartOf(names, c.text);
      if (name) return { i, part: c.text, name };
    }
  }
  return undefined;
}

/** The plan with every text check that holds only part of a name the goal gives (partNameCheck) checking the whole name. Pure. */
export function wholeNameChecks(steps: readonly PlannedStep[], goal: string): PlannedStep[] {
  const names = personNames(steps, goal);
  const whole = (c: Check): Check => {
    const name = c.kind === "text_visible" ? namePartOf(names, c.text) : undefined;
    return name && c.kind === "text_visible" ? { ...c, text: name } : c;
  };
  return steps.map((s) => ({ ...s, check: whole(s.check), ...(s.also ? { also: s.also.map(whole) } : {}) }));
}

/** The start of wholeListUnjudged's words, for repairPlan. */
const WHOLE_LIST_UNJUDGED = "the goal's claim compares an item with the rest of the list or ranks it";
/**
 * A goal clause that compares or ranks ("check The King's Speech won more awards than any other film", "the cheapest
 * tablet is X") with no judged check in the plan that compares or ranks too: a check of the item's name (text_visible,
 * element_visible) only shows it is there, never how it ranks. Nothing with --measured-only (the end gate leaves the
 * claim NOT SURE), or when the tester can't add that judged look itself (judgedWholeList), so a plan is never refused
 * for want of a step it couldn't add. Pure.
 */
export function wholeListUnjudged(steps: readonly PlannedStep[], goal: string, o: { measuredOnly?: boolean } = {}): string | undefined {
  if (o.measuredOnly || !goal.trim()) return undefined;
  const clause = uncoveredRankings(steps, goal)[0];
  if (!clause) return undefined;
  if (!judgedWholeList(steps, goal)) return undefined;
  return `${WHOLE_LIST_UNJUDGED} ("${clip(clause, 80)}"), and a check of the item's name or words (text_visible, element_visible) only shows it is there, never how it ranks: keep those checks, and add a judged check of that claim, as the goal says it, on a step that only looks`;
}
/**
 * The plan with the goal's comparing or ranking claim judged on the tester's own look step after it (LOOK_STEP), every
 * planned check kept; nothing when the plan is at its step limit or the claim can't be a judged claim. Pure.
 */
export function judgedWholeList(steps: readonly PlannedStep[], goal: string): PlannedStep[] | undefined {
  const clauses = uncoveredRankings(steps, goal);
  if (!clauses.length || steps.length + clauses.length > DEFAULTS.maxSteps) return undefined;
  if (steps.filter((s) => s.check.kind === "judged").length + clauses.length > MAX_JUDGED_STEPS) return undefined;
  const looks: PlannedStep[] = [];
  for (const clause of clauses) {
    const bare = clause.replace(new RegExp(`^\\s*(?:${VERBS})\\s+(?:that\\s+|whether\\s+|if\\s+)?`, "i"), "").trim();
    const raw = bare && withSubject(bare, goal);
    const claim = raw && (cleanClaim(raw) ?? raw);
    if (!claim || claimProblem(claim) || !wholeListClaim(claim) || !judgedCovers(clause)(claim)) return undefined;
    looks.push({ title: LOOK_STEP.title, intent: LOOK_STEP.intent, check: { kind: "judged", claim } });
  }
  return [...steps, ...looks];
}
/** The goal's comparing or ranking check clauses (wholeListClaim) that no planned judged check is about (judgedCovers), in order. Pure. */
function uncoveredRankings(steps: readonly PlannedStep[], goal: string): string[] {
  const judged = steps.flatMap((s) => [s.check, ...(s.also ?? [])]).flatMap((c) => (c.kind === "judged" ? [c.claim] : []));
  return goalClaims(goal)
    .map((c) => c.clause)
    .filter((c) => wholeListClaim(c, goal) && !judged.some(judgedCovers(c)));
}

/**
 * A step that gets a file (a download_contains check, as its own or folded in, or labelled download) while
 * the goal's own words, and the steps the person gave, ask for none (goalspec.ts goalAsksForFile). Nothing
 * for no goal at all (nothing to read it by). Pure.
 */
export function wantsFileUnasked(s: PlannedStep, goal: string, given?: readonly string[]): boolean {
  if (!goal.trim()) return false;
  const gets = s.check.kind === "download_contains" || (s.also ?? []).some((c) => c.kind === "download_contains") || s.does === "download";
  return gets && !goalAsksForFile([goal, ...(given ?? [])].join(". "));
}

/**
 * A step's check that names the download control a goal only names to see (intent.ts controlOnlyDownload), and
 * leaves out what the goal says more of it ("download Python button with version number", checked as link
 * "Download Python"): a page whose control has no version would pass it. Its name (or text) must hold that too
 * (nameHoldsControl: a number for a version, the words of a label). Nothing when the goal says nothing more,
 * says something a name can't measure (the card's end gate then keeps the file owed: NOT SURE), or the check
 * doesn't name the control. Pure.
 */
/** The roles a check of a download control is made with (outcome.ts CONTROL_SEEN_ROLES). */
const CONTROL_CHECK_ROLES = /^(?:button|link|tab|menuitem|option)$/i;
export function controlMoreUnmeasured(s: PlannedStep, goal: string): { name: string; noun: string; more: string; digit: boolean } | undefined {
  const c = goal.trim() ? controlOnlyDownload(goal) : undefined;
  const need = c && c.more ? controlMoreNeeds(c) : undefined;
  if (!c || !need || (!need.digit && !need.words)) return undefined;
  // Only a look at a control (the card's end gate counts no other: controlsSeenBy, outcome.ts seenControl); words
  // on the way to it (a heading "Download Widget") are no check of the control, so never sent back for it.
  const named = [s.check, ...(s.also ?? [])].flatMap((k) => ((k.kind === "element_visible" || k.kind === "element_state") && k.name && CONTROL_CHECK_ROLES.test(k.role ?? "") ? [k.name] : []));
  const short = named.find((n) => (namesControl(c, n) || (need.words ? namesLabel(need.words, n) : false)) && !nameHoldsControl(c, n));
  return short === undefined ? undefined : { name: c.name, noun: c.noun, more: c.more, digit: Boolean(need.digit) };
}

/**
 * The controls the steps' own checks saw (outcome.ts GateInput controlsSeen): a passed element_visible or
 * element_state check with a name, not judged, and not loosened (weak only by having held before its step).
 */
export function controlsSeenBy(steps: readonly StepResult[]): { role: string; name: string }[] {
  return steps.flatMap((s) => {
    if (s.verdict !== "passed" || s.judged || (s.weak && !/^its check already held before the (?:step|test)\b/.test(s.weak))) return [];
    return [s.check].flatMap((k) => ((k.kind === "element_visible" || k.kind === "element_state") && k.name ? [{ role: k.role, name: k.name }] : []));
  });
}

/**
 * The controls seen (controlsSeenBy) that the end page still shows as usable: one of that role and name, visible,
 * not disabled (its own :disabled, or aria-disabled on it or a box around it). A greyed-out Download button is
 * no control the goal names to see. What can't be read is left out (the card's download then stays owed).
 */
async function usableControls(page: Page, seen: { role: string; name: string }[]): Promise<{ role: string; name: string }[]> {
  const kept: { role: string; name: string }[] = [];
  for (const c of seen) {
    const live = await page
      .getByRole(c.role as Parameters<Page["getByRole"]>[0], { name: c.name })
      .filter({ visible: true })
      .evaluateAll((els) => els.some((el) => !el.matches(":disabled") && el.closest("[aria-disabled=true]") === null))
      .catch(() => false);
    if (live) kept.push(c);
  }
  return kept;
}

/**
 * The words a goal names a download or export control by, as it says them: "the Download Reports link on
 * the Help page" gives "Download Reports"; "a button to download the Gizmo app" or "the link for
 * downloading Gizmo" give "download the Gizmo app" and "download Gizmo". Nothing when the goal names no
 * such control with words of its own. Pure.
 */
export function namedDownloadControl(goal: string): string | undefined {
  return downloadControlOf(goal)?.name;
}

/**
 * A step that would get a file the goal never asked for (wantsFileUnasked), turned into a look at the
 * control the goal names: an element_visible check of that role (from the goal's own noun: button, link,
 * tab) and the goal's own words for it, measured on an element of that very role (ownRole: words in a
 * heading or paragraph never stand for it). A download label and any folded-in download check are taken
 * off, and its intent says not to press it. Nothing (the run ends, "the plan wasn't usable") when the goal
 * names no such control, names no one role for it, or says anything more of it ("with ...", "that ...",
 * a word before it): that more is a claim this look would not measure, so it is never dropped. Pure.
 */
export function lookAtNamedDownload(s: PlannedStep, goal: string): PlannedStep | undefined {
  const c = downloadControlOf(goal);
  if (!c || !c.role || !c.bare) return undefined;
  const also = (s.also ?? []).filter((k) => k.kind !== "download_contains");
  const { does, also: _also, ...rest } = s;
  const check: Check = s.check.kind === "download_contains" ? { kind: "element_visible", role: c.role, name: c.name, ownRole: true } : s.check;
  return { ...rest, title: `See the ${c.name} ${c.noun}`, intent: `Look for the ${c.name} ${c.noun} the goal names; don't press it`, check, ...(also.length ? { also } : {}), ...(does && does !== "download" ? { does } : {}) };
}

/** A goal that asks to check what a page shows ("check it is in the cart", "verify the first is still there"). */
const CHECKS_SHOWN = /\b(check|checks|verify|confirm|make sure|ensure)\s+(that\s+|whether\s+|if\s+)?(it|they|both|each|every|all|the\s+[^,.;]{1,40}?|[\p{Lu}][\p{L}\d-]*(\s+[\p{Lu}][\p{L}\d-]*){0,3})\s+(is|are)\s+(now\s+|still\s+|no longer\s+|not\s+)?(in|on|listed|shown|there|visible|added|gone|removed|saved|kept)\b/iu;

/**
 * The last step's check is only the address or title while the goal asks to check what a page shows
 * ("add Dune to the cart and check it is in the cart", checked by url_contains "/cart"): the cart page
 * opens whether or not the item got in, so it proves nothing the goal asked. Sent back to the planner.
 */
export function addressOnlyCheck(steps: readonly PlannedStep[], goal: string, o: { measuredOnly?: boolean } = {}): string | undefined {
  const last = steps.at(-1);
  if (!last || (last.check.kind !== "url_contains" && last.check.kind !== "title_contains")) return undefined;
  const said = goalClauses(goal).flatMap((c) => (CHECKS_SHOWN.exec(c) && !aboutAddress(c) ? [CHECKS_SHOWN.exec(c)![0]] : []))[0] ?? verifyClause(goal);
  if (!said) return undefined;
  return `the last step's check (${last.check.kind} "${clip(last.check.text, 40)}") only shows which page is open, and the goal asks to check what it shows ("${clip(said, 60)}"): that page opens whether or not it worked. Check the thing itself on the page: its name or entry (text_visible, element_visible)${o.measuredOnly ? "" : ", or, when you can't know its exact words, a judged check of the goal's claim on a step that only looks"}`;
}

/**
 * A goal's clause that asks to check something about what a page shows, with any predicate ("check every
 * quote shown is by the author", "verify the total equals $42", "make sure each result contains the word",
 * "Every item shown should be by her."): the first such clause, or nothing. Not a clause about the address,
 * the page's title or where a link leads ("check the link goes to the pricing page", "verify you are on the
 * checkout page"), nor ticking a box ("check the box that says Remember me") or checking out. Each clause of
 * the goal is judged on its own (goalClauses), so an address clause never exempts a content clause. Pure.
 */
export function verifyClause(goal: string): string | undefined {
  return verifyClauses(goal)[0];
}
/** Every clause of the goal that asks to check what a page shows (verifyClause), in order. Pure. */
export function verifyClauses(goal: string): string[] {
  return goalClauses(goal).flatMap((c) => {
    const v = claimOf(c);
    return v ? [v.clause] : [];
  });
}
/** A clause's claim: the words from the verb (or quantifier) to the clause's end. */
function claimOf(clause: string): { clause: string } | undefined {
  const m = VERIFY_CLAUSE.exec(clause) ?? (VERIFY_START.test(clause) ? null : CLAIM_SENTENCE.exec(clause));
  if (!m) return undefined;
  const said = m[0].trim();
  const subject = m[2] ?? "";
  // Which page is open is no claim, read as goalAsksToCheck reads it (onPagePlace): a place carrying content
  // ("you are on the checkout page showing £20") keeps its claim.
  const on = onPagePlace(said);
  if (on.dirty) return TICKED.test(subject) ? undefined : { clause: said };
  if (aboutAddress(said) || ON_A_PAGE.test(said) || on.place !== undefined || TICKED.test(subject)) return undefined;
  return { clause: said };
}
const VERBS = "check|checks|checking|verify|verifies|verifying|confirm|confirms|confirming|make sure|making sure|ensure|ensures|ensuring|assert";
/** Predicate verbs: what a subject is said to be, show or hold. */
const PREDICATE = "is|are|was|were|has|have|costs?|shows?|contains?|says?|equals?|reads?|displays?|matches?|lists?|includes?|mentions?|belongs?\\s+to|appears?|should(?:n't)?(?:\\s+not)?\\s+(?:be|show|only|contain|list|include|say|read|have|display|appear|match|mention|belong)|only\\s+(?:shows?|lists?|contains?|has|have|includes?|displays?)";
/** A verify verb, its subject (at most 80 characters, inside one clause) and a predicate verb: the rest of the clause after it. */
const VERIFY_CLAUSE = new RegExp(`\\b(${VERBS})\\s+(?!out\\b|in\\b|off\\b)(?:that\\s+|whether\\s+|if\\s+)?([^.;!?]{1,80}?)\\s+(${PREDICATE})\\b(?:[^.;!?]|\\.(?=\\d))*`, "i");
const VERIFY_START = new RegExp(`\\b(${VERBS})\\b`, "i");
/** A claim said on its own, with no verify verb: a quantifier, a subject and a predicate ("Every item shown should be by her"). */
const CLAIM_SENTENCE = new RegExp(`^\\s*(?:(?:and|then|so|also)\\s+)?()(?=(?:every|all|each|none|only)\\b)((?:every|all|each|none|only)\\b[^.;!?]{0,80}?)\\s+(${PREDICATE})\\b(?:[^.;!?]|\\.(?=\\d))*`, "i");
/** Where a goal's words start another clause after " and ": a verify verb, or a new subject that has its own predicate. */
const NEXT_VERB = new RegExp(`^(?:also\\s+|then\\s+)?(?:${VERBS})\\b`, "i");
const NEXT_SUBJECT = { test: (words: string) => SUBJECT_WORD.test(words) && PREDICATE_WORD.test(words.slice(0, 120).replace(/^\S+\s*/, "")) };
/** Words after " and " that say where the run ends up, a clause of their own ("... and you land on the tag page"). */
const NEXT_PLACE = /^(?:also\s+|then\s+)?(?:(?:you|it|they|we|i)\s+(?:now\s+)?(?:(?:land|lands|landed|end up|ends up|are|is|am|get|gets)\s+on|go(?:es)?\s+to)|the\s+page\s+is)\b/i;
/** A new subject's first word: a determiner or pronoun, or a name (capital letter, case kept). */
const SUBJECT_WORD = /^(?:(?:[Tt]he|[Ee]very|[Aa]ll|[Ee]ach|[Nn]o|[Nn]one|[Oo]nly|[Ii]ts?|[Tt]hey|[Tt]heir|[Tt]his|[Tt]hat|[Tt]hese|[Tt]hose|[Tt]here|[Yy]our?)\b|\p{Lu})/u;
/**
 * A goal cut into its clauses: at ";", a sentence's end, ", then", and " and " before a verify verb or a
 * new subject with its own predicate. A clause split off a verify clause keeps its verb ("verify you land on
 * the tag page and every item is by her" gives "verify every item is by her"). Pure.
 */
export function goalClauses(goal: string): string[] {
  const out: string[] = [];
  for (const sentence of goal.replace(/\s+/g, " ").split(/;|[.!?](?=\s|$)|,\s*then\b/i)) {
    let rest = sentence.trim();
    let verb = VERIFY_START.exec(rest)?.[1];
    while (rest) {
      let cut = -1;
      for (const m of rest.matchAll(/,?\s+and\s+/gi)) {
        const after = rest.slice(m.index! + m[0].length);
        const head = rest.slice(0, m.index!).trim();
        if (NEXT_VERB.test(after) || ((NEXT_SUBJECT.test(after.split(/,?\s+and\s+/i)[0]!) || NEXT_PLACE.test(after)) && headDone(head))) {
          cut = m.index!;
          if (head) out.push(head);
          const next = after.trim();
          const own = VERIFY_START.exec(next)?.[1];
          rest = own || !verb ? next : `${verb} ${next}`;
          verb = own ?? verb;
          break;
        }
      }
      if (cut < 0) {
        out.push(rest);
        break;
      }
    }
  }
  return out.filter(Boolean);
}
/**
 * Whether the words before " and " are a clause of their own, so a new subject after it starts another
 * one: an action ("filter by blue"), or a verify clause that has its predicate or is about the address
 * ("verify you land on the tag page"). Not "check Dune" in "check Dune and Emma are listed".
 */
const headDone = (head: string) => !VERIFY_START.test(head) || PREDICATE_WORD.test(head.replace(VERIFY_START, "")) || aboutAddress(head) || ON_A_PAGE.test(head) || onPagePlace(head).place !== undefined;
const PREDICATE_WORD: RegExp = new RegExp(`\\b(?:${PREDICATE})\\b`, "i");
/** A clause about the address or the page's own title, not a title shown on it ("every product title contains X" is content). */
const aboutAddress = (clause: string) => ADDRESS_WORDS.test(clause) || PAGE_TITLE.test(clause);
const ADDRESS_WORDS = /\b(url|web address|address bar|redirect(s|ed)?|lands? on|goes to|leads to|takes (you|me) to|navigates? to|opens?)\b|\baddress\s+(is|contains|starts with|ends with|reads)\s+["'“]?(\/|https?:)/i;
const PAGE_TITLE = new RegExp(`\\b(page|tab|window|browser|document)('s)?\\s+title\\b|\\btitle\\s+(bar|of\\s+the\\s+(page|tab|window))\\b|\\b(${VERBS})\\s+(that\\s+)?(the\\s+)?title\\b(?!\\s+of\\b)`, "i");
/** A clause about which page is open ("you are on the checkout page", "it is at the login screen"). */
const ON_A_PAGE = /\b(is|are|am)\s+(now\s+|still\s+)?(on|at)\s+(the\s+|a\s+|an\s+)?[^,.;]{0,40}\b(page|screen|site|view|step)\b/i;
/** The words that say which page is open: "is on/at", "ends up on/at", "arrives at", "gets to" (and "lands on", only to read its place). */
const ON_VERB = "(?:is|are|am)\\s+(?:now\\s+|still\\s+)?(?:on|at)|end(?:s|ed)?\\s+up\\s+(?:on|at)|arrive[sd]?\\s+at|gets?\\s+to|land(?:s|ed)?\\s+on";
/** A whole clause that only says which page is open: an optional verify verb, a subject, ON_VERB and a page, screen, site, view or step. */
const ON_PAGE_WORDING = new RegExp(`^(?:(?:${VERBS}|see)\\s+)?(?:that\\s+|whether\\s+|if\\s+)?(?:you|i|we|the\\s+(?:visitor|user|shopper|customer|browser|test|run))\\s+(?:now\\s+|then\\s+)?(${ON_VERB})\\s+((?:the\\s+|a\\s+|an\\s+)?.{1,60}?\\b(?:page|screen|site|view|step))\\b(.*)$`, "i");
/**
 * A clause that only asks which page a person (never "it" or "they": an item) has open ("check you end up on the Opening Hours page", "verify you are on the
 * checkout page", "confirm you arrive at the help page"): its place ("the Opening Hours page"), or nothing. Never
 * "lands on" (an address wording, read apart: aboutAddress). A new action or an address clause after it is its own
 * ("..., then click Buy", "... and that the URL contains /docs"). `dirty` says the wording matched but its place
 * carries content (PLACE_CONTENT: "the checkout page showing £20", "the 404 page") or other words follow it ("the
 * orders page with 3 orders", "the cart page, then the total is £5"): then it asks about the page. A place with
 * other words that aren't content ("the Log in page", "the Shop All page", "What's New") is neither: nothing. Pure.
 */
export function onPagePlace(clause: string): { place?: string; dirty?: true } {
  const m = ON_PAGE_WORDING.exec(clause.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, ""));
  if (!m) return {};
  const place = m[2]!.trim();
  const words = place.replace(/\b(?:page|screen|site|view|step)$/i, "");
  const tail = placeTail(m[3]!);
  if (PLACE_CONTENT.test(words) || tail) return { dirty: true };
  if (NOT_A_PLACE.test(words)) return {};
  return /^land/i.test(m[1]!) ? {} : { place };
}
/** Content in a place's own words: a predicate, "with", "showing", "that"..., a number, a quote or an amount. */
const PLACE_CONTENT = new RegExp(`\\b(?:with|without|showing|listing|containing|displaying|saying|that|which|whose|where|${PREDICATE})\\b|["“”‘\\d£$€¥%]`, "i");
/**
 * The words after a place that are not a clause of their own: none when they start a verify verb or an address clause
 * ("..., and that the URL contains /docs"), or a new action ("..., then click Buy", "and click Help"): an action word
 * followed by a space and its object, never by a hyphen ("pick-up times", "add-ons", "sign-up", "log-in" are nouns),
 * with no predicate, number, amount or quote after it ("and select items are on sale", "then click Pro and the price
 * is £5" say what the page shows). What is left is content after the place. Pure.
 */
function placeTail(rest: string): string {
  if (PLACE_TAIL_CHECK.test(rest)) return "";
  const a = PLACE_TAIL_ACTION.exec(rest);
  if (a && !TAIL_CLAIM.test(a[1]!)) return "";
  return rest.trim();
}
const PLACE_TAIL_CHECK = new RegExp(`^(?:,\\s*|\\s+)(?:(?:and\\s+)?then\\s+|and\\s+)?(?:(?:also\\s+)?(?:${VERBS})\\b(?![-\u2010\u2011])|(?:that\\s+)?(?:the\\s+)?(?:url|web address|address)\\b)`, "i");
const PLACE_TAIL_ACTION = new RegExp(`^(?:,\\s*|\\s+)(?:(?:and\\s+)?then\\s+|and\\s+)?(?:click|tap|press|open|go|select|choose|pick|add|type|enter|fill|submit|scroll|sign|log)(?=\\s+[^\\s\\-\u2010\u2011])(.*)$`, "i");
/** A predicate, a number, an amount or a quote: words after an action that say what the page shows. */
const TAIL_CLAIM = new RegExp(`\\b(?:${PREDICATE})\\b|["“”\\d£$€¥%]`, "i");
/** A subject that is a box to tick, not something shown. */
const TICKED = /\b(check)?box(es)?\b|\b(toggle|radio)\b/i;
/** A claim about every item, or only some ("every result is by X", "only blue items show", "none is sold out"). */
const QUANTIFIED = /\b(every|all|each|only|none|no)\b/i;

/**
 * The goal's verify clause no passing check measured, or nothing: the first verify clause when no check
 * measured anything the page shows (contentMeasured); else a quantified one ("every result is by X",
 * "only", "none", "no") when no fresh step's check is judged: a text check, even one naming the claim's
 * value (a filter page's own header), never proves "every", so the end judge decides. Pure.
 */
export function unmeasuredClause(goal: string, steps: readonly { verdict: string; weak?: string; check: Check; everyItem?: unknown }[]): string | undefined {
  // A clause a passing check's own words say word for word ("check it lists the rule that each value in Rust has an
  // owner", on "Each value in Rust has an owner" found) was measured. On a goal that changes nothing, a check that
  // already held before (the page showed it from the start) measured it too: the claim is only about what it shows.
  const readOnly = !goalAsks(goal).changes;
  // The goal's claim about every item of a list, measured item by item (every_item): the engine's own measure at the
  // end (everyItem), or a step's every_item check of the claim's own words that didn't hold before (on a goal that
  // changes nothing, before the test is fine).
  const everyMeasured = steps.some((s) => s.verdict === "passed" && (s.everyItem !== undefined || (s.check.kind === "every_item" && universalMeasures(goal, s.check) && (!s.weak || (readOnly && HELD_BEFORE_WEAK.test(s.weak))))));
  const quantDone = (clause: string) => everyMeasured && QUANTIFIED.test(clause) && (quantClause(clause) ?? looseQuantClause(clause)) !== undefined;
  const claims = goalClaims(goal).filter((c) => !quantDone(c.clause) && !steps.some((s) => s.verdict === "passed" && (!s.weak || (readOnly && HELD_BEFORE_WEAK.test(s.weak))) && saysClause(c.clause, s.check, goal)));
  if (!claims.length) return undefined;
  if (!contentMeasured(steps) && !everyMeasured) return claims[0]!.clause;
  // A clause about every item needs some fresh judged check; one that compares or ranks needs a judged check that
  // compares or ranks too (a judged "the 2010 films are listed" says nothing of which won most).
  // Each such clause needs its own: a judged "the Lenovo is the cheapest" says nothing of which is newest. A reported
  // ranking ("says that it is the fastest") too, when no text found says it: the page's words must compare.
  return claims.find((c) => (QUANTIFIED.test(c.clause) && !judgedMeasured(steps)) || (rankingWords(c.clause) && !judgedMeasured(steps, judgedCovers(c.clause))))?.clause;
}
/** Words a comparing clause has that say nothing of what it is about or by which measure (rankingStems reads that). */
const COMPARE_FILLER = new Set("than other others rest else anyone anybody anything everyone everybody everything more most less least fewer fewest".split(" "));
/**
 * Whether a judged claim is about a comparing or ranking clause: it compares or ranks too, by the clause's own measure
 * (rankingStems: "the most awards" for "more awards than any other", never "the most nominations"... nor "the newest"
 * for "the cheapest"), and holds at least half of the clause's other words ("The King's Speech", "film", "tablet"), so
 * a ranking of something else never stands in for it. Pure.
 */
export const judgedCovers = (clause: string) => {
  const stems = rankingStems(clause);
  const keys = claimKeys(clause).filter((k) => !COMPARE_FILLER.has(k));
  const names = clauseNames(clause);
  const negated = NOT_WORDS.test(clause);
  const clauseKeys = new Set(claimKeys(clause));
  const pointed = POINTED.test(clause.replace(LEAD_VERIFY, ""));
  // The clause's subject's own words name its item too, in any case ("the orbit slate is the cheapest tablet").
  if (!pointed) for (const k of subjectNames(clause)) if (!names.includes(k)) names.push(k);
  return (claim: string): boolean => {
    if (!rankingWords(claim) || !holdsStems(claim, stems)) return false;
    // "the Lenovo is not the cheapest" holding says the clause fails; it never measures it.
    if (NOT_WORDS.test(claim) !== negated) return false;
    const have = new Set(claimKeys(claim));
    // The item the clause ranks, by its name ("Lenovo", "The King's Speech", "2010"): a judged "the Samsung is the
    // cheapest tablet", or "the cheapest tablet is listed", says nothing of whether the Lenovo is.
    if (!names.every((k) => have.has(k))) return false;
    // A judged claim that names an item the clause doesn't ("the Samsung ..." for "the lenovo is the cheapest") is about
    // that item; a clause said of "it" or "they" points at the goal's own name, which the claim may give.
    if (!pointed && capitalNames(claim).some((k) => !clauseKeys.has(k))) return false;
    return keys.filter((k) => have.has(k)).length * 2 >= keys.length;
  };
};
/** A negation in a claim: "not", "never", "isn't", "no longer". */
const NOT_WORDS = /\b(?:not|never|no\s+longer)\b|n['’]t\b/i;
/**
 * The names a clause gives (claimKeys of its words with a capital anywhere, and its numbers): what it is about
 * ("lenovo", "ipad", "king", "speech", "2010"), never its ranking words ("Cheapest"), a verify verb, or a small word
 * that only starts a sentence ("The", "Nothing", "No"). The first word counts too ("Lenovo is the cheapest tablet"). Pure.
 */
function clauseNames(clause: string): string[] {
  const tokens = clause.replace(LEAD_VERIFY, "").trim().split(/\s+/).filter((w) => /\p{Lu}/u.test(w) || /\d/.test(w)).filter((w) => !SENTENCE_START.test(w.replace(/^["“‘']+/, "")));
  return [...new Set(claimKeys(tokens.join(" ")).filter((k) => !COMPARE_FILLER.has(k) && !rankingStems(k).length && !VERIFY_START.test(k)))];
}
/** The words of a clause's subject, before its verb ("the orbit slate" in "check the orbit slate is the cheapest"), as clauseNames reads names. */
function subjectNames(clause: string): string[] {
  const m = SUBJECT_VERB.exec(clause.replace(LEAD_VERIFY, ""));
  if (!m) return [];
  return [...new Set(claimKeys(m[1]!).filter((k) => !COMPARE_FILLER.has(k) && !rankingStems(k).length && !VERIFY_START.test(k)))];
}
const SUBJECT_VERB = /^(.{1,80}?)\s+(?:is|are|was|were|has|have|had|won|wins|costs?|sells?|sold|beats?|scored?|scores|ranks?|ranked|came|comes|rated)\b/i;
/** The capitalised names a claim gives (clauseNames without its numbers). */
const capitalNames = (claim: string) => clauseNames(claim.replace(/\S*\d\S*/g, " "));
/** A clause said of "it", "they", "this" or "that": its item is named elsewhere in the goal. */
const POINTED = /^\s*(?:it|its|they|their|them|this|that|these|those|he|she|his|her)\b/i;
/** A clause's leading verify verb and "that". */
const LEAD_VERIFY = new RegExp(`^\\s*(?:(?:${VERBS})\\s+)?(?:that\\s+|whether\\s+|if\\s+)?`, "i");
/** Small words that start a sentence and name nothing. */
const SENTENCE_START = /^(?:the|a|an|no|nothing|none|nobody|every|each|all|only|this|that|these|those|it|its|they|their|there|which|what|who|our|your|my|some|any|most|check|verify|confirm|ensure|make)\b/i;
/**
 * The goal's claims about what a page shows (claimOf), and each check clause that compares or ranks (wholeListClaim:
 * "check The King's Speech won more awards than any other film") whose verb isn't a predicate word claimOf reads. Pure.
 */
export function goalClaims(goal: string): { clause: string }[] {
  const out: { clause: string }[] = [];
  for (const c of goalClauses(goal)) {
    const v = claimOf(c);
    if (v) out.push(v);
    else if (VERIFY_START.test(c) && !aboutAddress(c) && !TICKED.test(c) && !onlyReaches(c) && rankingWords(c)) out.push({ clause: c });
  }
  return out;
}
/**
 * A check clause whose words after its verify verb only ask that a place can be reached ("make sure a visitor can get to
 * the place where you download the latest Snake"): "latest" there names the place, it claims nothing about a list.
 */
const onlyReaches = (clause: string) => {
  const m = VERIFY_START.exec(clause);
  return Boolean(m && asksOnlyToReach(clause.slice(m.index + m[0].length)));
};
/**
 * A claim about the whole list: about every item, or only some (QUANTIFIED), or one that compares its item with the rest
 * or ranks it (wholeListClaim: "more than any other", "the cheapest"). One item's name found never measures it. Pure.
 */
export const aboutWholeList = (clause: string, goal?: string) => QUANTIFIED.test(clause) || wholeListClaim(clause, goal);
/** Whether one of the goal's check clauses compares its item with the rest or ranks it (wholeListClaim). Pure. */
export const wholeListGoal = (goal: string) => goalClaims(goal).some((c) => wholeListClaim(c.clause, goal));
/** A step's weak note for a check that already held before it (not one on the test's own typing). */
const HELD_BEFORE_WEAK = /^its check already held before the (?:step|test)\b/;
/** Words for a word-for-word match: lower case, letters and digits, a plural's "s" dropped ("replaces" = "replace"). */
const matchWords = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
/**
 * Whether a check's own words (a text found, an element's name) say the clause word for word: at least four words
 * of it, in order, in the clause; for a clause about every item or only some, the span holds its "every"/"each"
 * too ("is by Ada Lane" never says "every item shown is by Ada Lane"). Pure.
 */
export function saysClause(clause: string, check: Check, _goal?: string): boolean {
  // An item count that measured the clause's own number (count-items.ts): "pears is listed exactly once".
  if (countSaysClause(clause, check)) return true;
  const text = check.kind === "text_visible" ? check.text : check.kind === "element_visible" ? (check.name ?? "") : "";
  // A clause that compares or ranks ("won more awards than any other film"), reported words too ("says that it won more
  // than any other"): only a text that compares or ranks as well can say it ("The King's Speech" is four words of it, and
  // says nothing of how it ranks).
  if (rankingWords(clause) && !rankingWords(text)) return false;
  const t = matchWords(text);
  const c = matchWords(clause);
  if (t.length < 4 || t.length > c.length) return false;
  const quant = c.map((w, i) => (QUANTIFIED.test(w) ? i : -1)).filter((i) => i >= 0);
  for (let i = 0; i + t.length <= c.length; i++) {
    if (!t.every((w, k) => c[i + k] === w)) continue;
    if (!quant.length || quant.some((q) => q >= i && q < i + t.length)) return true;
  }
  return false;
}
/**
 * Whether a passing, fresh step has a judged check: the only step check that can hold a quantified claim
 * ("every result is by X"). One text found on the page never proves "every", whatever its words.
 */
const judgedMeasured = (steps: readonly { verdict: string; weak?: string; check: Check }[], about?: (claim: string) => boolean) => steps.some((s) => s.verdict === "passed" && !s.weak && s.check.kind === "judged" && (!about || about(s.check.claim)));

/** Check kinds that only say which page is open, or nothing: every other kind measures something on it. */
const ADDRESS_ONLY_KINDS = new Set(["url_contains", "title_contains", "none"]);
/** How many planned steps have a check that measures what the page shows (not only its address or title). Pure. */
export const contentChecks = (steps: readonly { check: { kind: string } }[]) => steps.filter((s) => !ADDRESS_ONLY_KINDS.has(s.check.kind)).length;

/** Words of a goal that name something to check on a page ("check", "shows", "with its price", a number). */
const NAMES_A_CHECK = /\b(check\w*|verif\w*|confirm\w*|make sure|ensure\w*|assert\w*|see (?:that|if|whether)|shows?|showing|says|lists?|listed|displays?|contains?|includes?|mentions?|tells?|reads?|with|has|have|named|called|price\w*|totals?|counts?|every|all|only|none|no)\b|\d/i;

/**
 * Whether the goal names nothing to check on the page it reaches ("open the about page", "go to the
 * blog"): no clause that checks, no quoted value, no number, no word about what a page shows. Pure.
 */
export function goalNamesNothing(goal: string): boolean {
  return verifyClauses(goal).length === 0 && goalQuotes(goal).length === 0 && !NAMES_A_CHECK.test(goal);
}

/**
 * A run whose every step passed only on where it ended (its address, its title, or no check at all), with
 * no AI judging any step and nothing kept measured: all it shows is that a page was reached. Pure.
 */
export function reachOnly(steps: readonly Pick<StepResult, "verdict" | "check" | "judged">[], o: { proofHeld: boolean }): boolean {
  return steps.length > 0 && !o.proofHeld && steps.every((s) => s.verdict === "passed" && ADDRESS_ONLY_KINDS.has(s.check.kind) && !s.judged);
}

const REACH_COMMON = new Set(["the", "and", "for", "you", "your", "our", "its", "his", "her", "their", "this", "that", "with", "from", "into", "onto", "page", "pages", "open", "opens", "go", "goes", "visit", "click", "tap", "press", "find", "navigate", "get", "gets", "take", "takes", "then", "site", "website", "link", "button", "menu", "tab", "section", "home", "main", "there", "can", "able", "want", "need", "please", "just", "let", "lets", "see", "look"]);
const reachWords = (s: string) => (s.toLowerCase().match(/\p{L}[\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !REACH_COMMON.has(w));
/** Two words that are one ("pricing", "price"; "docs", "documentation" is not): the shorter is the other's start, or they share 5 letters. */
const sameWord = (a: string, b: string) => {
  const [x, y] = a.length <= b.length ? [a, b] : [b, a];
  return y.startsWith(x) && x.length >= 3 ? x.length >= Math.min(4, y.length) || x === y : x.length >= 5 && y.startsWith(x.slice(0, 5));
};

/**
 * Whether reaching a page is measured as reaching a real page ("reached is measured"): where the run ENDED
 * is what counts. Not when it says it is missing; not when it ended back on the address it began on (a
 * page that bounced back, a link that went nowhere: having passed through another page proves nothing),
 * nor on that address with a query added while it shows just what the start page showed (startSig, endSig:
 * "?from=account" bounced; "?lang=de" shows another page); not when the page answered a server error (5xx)
 * or refused access (401, 403); not when its main text says it failed or refused access (errorLine); not
 * when its main text says only that it is loading; not a page with no words. Why not, in plain words, or
 * nothing when it holds. `anchored`: the end address's #fragment points to a shown section named by what was
 * pressed or the goal (anchorFacts): a jump there to a new fragment is no bounce back (every other guard stands).
 * Pure: the page's facts are read by the caller.
 */
/** What the reach guards read on the page a reach-only run ended on (reachVerdict). */
export interface ReachFacts {
  start: string;
  end: string;
  title: string;
  /** The main heading (h1, else h2). */
  heading: string;
  /** Every shown heading of the main text, of any level. */
  headings?: readonly string[];
  text: number;
  mainLines: readonly string[];
  status?: number;
  missing?: string;
  wentBack?: boolean;
  startSig?: string;
  endSig?: string;
  busy?: boolean;
  controls?: readonly string[];
  anchored?: boolean;
  /** A sign-in wall the goal doesn't sign in at (signInWall): whether it shows a password box. */
  wall?: { password: boolean };
  /** The page names a sibling of what was pressed or quoted (reachContradicts). */
  contra?: { shown: string; asked: string };
  pressed: readonly string[];
}
/** The goal card's say on a reach-only run's end page (reachVerdict). */
export interface ReachCard {
  has: boolean;
  status?: CardGate["status"];
  /** Held and measured (and not undone by an action shown to have done nothing): its words. */
  held?: string;
  /** Every outcome is a reach found by a heading naming it, in both readings (CardGate.byName). */
  byName?: boolean;
  /** The card names something to check on the page, not only a reach (cardChecksPage). */
  checksPage?: boolean;
}
/** `end`: only the end page against the goal fell short, the page itself sound (TestResult.endUnconfirmed). */
export type ReachVerdict = { verdict: "not_sure"; why: string; wall?: true; end?: true } | { verdict: "measured"; reason: string } | { verdict: "reached"; reached: string } | { verdict: "judged" };
/**
 * The verdict of a run whose every step passed only on where it ended, from what the end page shows (facts), the goal
 * card, the goal and the goal judge: NOT SURE (or BLOCKED at a sign-in wall, `wall`) when reaching it isn't shown (a
 * bounce back, a server error, an error or loading page, a wall, a sibling's page, a goal that asks to check
 * something nothing measured, a reach asked by its wording alone that the card doesn't name); a measured pass when
 * the card's outcome measured the end page with no judge: what the goal asks to check there, or, for a goal that asks
 * only to be on that page, a reach found by a heading naming it (the same page, the same verdict, as a heading
 * check); the judge's own pass when its "holds" stands; else a reach-only pass, said as such. A NOT SURE marked `end`
 * is one where nothing but naming the end page fell short (a guide's main heading, a reach's wording): never a page
 * problem, a wall, a sibling's page, a fact, or a check the goal asks for that nothing measured. Pure.
 */
export function reachVerdict(f: ReachFacts | undefined, card: ReachCard, goal: string, judge: { holds: boolean }, o: { guide?: boolean } = {}): ReachVerdict {
  if (!f) return { verdict: "not_sure", why: "the page it reached couldn't be read" };
  const cardChecked = Boolean(card.held) && card.has && Boolean(card.checksPage);
  // The goal asks only to be on (or able to reach) that page, and the card found it there by a heading naming it.
  const onPage = Boolean(card.held) && card.has && Boolean(card.byName) && !card.checksPage && reachWordingPlaces(goal).length > 0;
  const problem = reachProblem({ start: f.start, end: f.end, text: f.text, mainLines: f.mainLines, ...(f.status !== undefined ? { status: f.status } : {}), ...(f.missing ? { missing: f.missing } : {}), ...(f.wentBack ? { wentBack: f.wentBack } : {}), ...(f.startSig ? { startSig: f.startSig } : {}), ...(f.endSig ? { endSig: f.endSig } : {}), heading: f.heading, busy: Boolean(f.busy), controls: f.controls ?? [], ...(f.anchored ? { anchored: f.anchored } : {}) });
  if (problem) return { verdict: "not_sure", why: problem };
  if (f.wall) return { verdict: "not_sure", wall: true, why: `the page it reached asks to sign in (it shows ${f.wall.password ? "a password box" : "a sign-in form"}), and the goal doesn't sign in` };
  if (f.contra) return { verdict: "not_sure", why: `the page it reached is named "${clip(f.contra.shown, 60)}", not "${clip(f.contra.asked, 60)}"` };
  // A guide's end page is that page's own, by its main heading (guideEndUnnamed): never stood on by a judge or a card.
  const fact = o.guide ? guideFactUnread(goal) : undefined;
  if (fact) return { verdict: "not_sure", why: fact };
  const guideEnd = o.guide ? guideEndUnnamed(goal, f.heading) : undefined;
  if (guideEnd) return { verdict: "not_sure", why: guideEnd, end: true };
  if (judge.holds) return { verdict: "judged" };
  if (!cardChecked && goalAsksToCheck(goal)) return { verdict: "not_sure", why: `the goal asks to check something on the page ("${clip(goal, 100)}"), and no step measured anything on it` };
  const wording = reachWordingProblem(goal, { hasCard: card.has, ...(card.status ? { card: card.status } : {}), measured: Boolean(card.held), byName: Boolean(card.byName), checked: cardChecked, title: f.title, heading: f.heading });
  if (wording) return { verdict: "not_sure", why: wording, end: true };
  if (cardChecked || onPage) return { verdict: "measured", reason: cardMeasured(card.held!) };
  const named = card.byName || reachNamed({ title: f.title, heading: [f.heading, ...(f.headings ?? [])].join(" "), pressed: f.pressed, goal });
  return { verdict: "reached", reached: named ? REACHED_NOTHING_NAMED : `${REACHED_NOTHING_NAMED}; ${REACHED_UNNAMED}` };
}

/**
 * The places a goal asks only to reach, by its wording (reachWordingPlaces) or by a goal card whose every outcome is a
 * reach (its targets): what a reach goal's end page must be, whatever check kind the plan chose for it. Pure.
 */
export function reachGoalPlaces(goal: string, card?: Pick<GoalCard, "outcomes">): string[] {
  const byCard = card?.outcomes.length && card.outcomes.every((x) => x.kind === "reach") ? card.outcomes.map((x) => x.target) : [];
  return [...new Set([...reachWordingPlaces(goal), ...byCard])];
}
/** A goal that names an error or a failure itself ("check you end up on the 404 page", "the error page"): an error line there is what it asks to see. */
const ERROR_ASKED = /\b(?:errors?|fail\w*|went wrong|unavailable|denied|forbidden|unauthori[sz]ed|not found|404|5\d\d|maintenance|outage|offline)\b/i;
/**
 * Whether the goal asks to see an error: in what it asks to check (its verify-verb parts, each to its sentence's end,
 * and the places it asks to reach), never in what it does first ("Retry the failed payment and check you end up on
 * the Orders page", "Turn off offline mode and ..."). A goal with no verify verb is read whole. Pure.
 */
export const errorAsked = (goal: string) => {
  const parts = [...goal.matchAll(VERIFY_PARTS())].map((m) => m[0]);
  const asked = parts.length ? [...parts, ...reachWordingPlaces(goal)].join(" . ") : goal;
  return ERROR_ASKED.test(asked) || expectsRefusal(goal);
};
/**
 * A quote of a judge's that names a place (the Opening Hours page): every word of its own (reachWords, never "page",
 * "the", "home") is a word of the quote. A place with no word of its own is named by no quote. Pure.
 */
export function quoteNamesPlace(quote: string, place: string): boolean {
  const own = reachWords(place);
  const said = reachWords(quote);
  return own.length > 0 && own.every((w) => said.some((q) => sameWord(w, q)));
}
/**
 * Why an AI judge's "holds" can't overrule a measured miss of a reach goal's check (an address that doesn't
 * contain what was asked, a heading not shown), or nothing when it may: never on a page the measured guards read
 * as no reach (`problem`: back where it began, a server error, an error line, a missing or loading page); else only
 * when one of its quotes names a place the goal asks to reach. Pure.
 */
export function judgedReachProblem(o: { places: readonly string[]; quotes: readonly string[]; problem?: string }): string | undefined {
  if (!o.places.length) return undefined;
  if (o.problem) return `the measured page says it wasn't reached: ${o.problem}`;
  if (o.quotes.some((q) => o.places.some((p) => quoteNamesPlace(q, p)))) return undefined;
  return `none of its quotes names ${o.places.map((p) => `"${clip(p, 60)}"`).join(" or ")}, the place the goal asks to reach`;
}

export function reachProblem(f: { start: string; end: string; text: number; missing?: string; status?: number; mainLines?: readonly string[]; wentBack?: boolean; startSig?: string; endSig?: string; heading?: string; busy?: boolean; controls?: readonly string[]; anchored?: boolean; /** A plan that checked what the page shows (a heading): back on its first address is a bounce only when it also shows the same as when the test began (a page that draws its views at one address moved on). */ bounceNeedsSig?: boolean }): string | undefined {
  // A directory's index document is the directory's own page ("/shop/index.html" is "/shop/").
  const addr = (u: string, query: boolean) => {
    const noHash = u.replace(/#.*$/, "");
    const q = query ? (/\?.*$/.exec(noHash)?.[0] ?? "") : "";
    return `${noHash.replace(/\?.*$/, "").replace(/\/index\.(?:html?|php)$/i, "/").replace(/\/+$/, "")}${q}`.replace(/\/+$/, "");
  };
  const strip = (u: string) => addr(u, true);
  const bare = (u: string) => addr(u, false);
  if (f.missing) return `the page it reached says "${clip(f.missing, 60)}"`;
  // A jump to a new, named section of the page (anchored): the run moved somewhere the goal names, not back.
  const frag = (u: string) => /#(.*)$/.exec(u)?.[1] ?? "";
  const jumped = Boolean(f.anchored) && frag(f.end) !== "" && frag(f.end) !== frag(f.start);
  // Back where it began is the goal's own end when the goal asks to go back and the run's last action was the
  // browser's back (wentBack): the return was this run's doing, not the page bouncing it.
  const sameShown = Boolean(f.startSig && f.endSig && sigSame(f.startSig, f.endSig));
  if (strip(f.start) === strip(f.end) && !f.wentBack && !jumped && (!f.bounceNeedsSig || sameShown)) return "the test ended on the page it began on";
  if (bare(f.start) === bare(f.end) && !f.wentBack && !jumped && f.startSig && f.endSig && sigSame(f.startSig, f.endSig)) return "the test ended on the page it began on (only a query was added to its address, and it shows the same as when the test began)";
  if (f.status !== undefined && f.status >= 500) return `the page it reached answered ${f.status} (a server error)`;
  if (f.status === 401 || f.status === 403) return `the page it reached answered ${f.status} (access refused)`;
  if (f.text === 0) return "the page it reached shows no words";
  const lines = (f.mainLines ?? []).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const err = errorLine(lines, f.heading !== undefined ? { heading: f.heading } : {});
  if (err) return `the page it reached says "${clip(err, 80)}"`;
  if (lines.length && lines.every((l) => onlyLoading(l))) return `the page it reached still shows only "${clip(lines[0]!, 60)}"`;
  const shell = loadingShell(lines, { busy: Boolean(f.busy), controls: f.controls ?? [] });
  if (shell) return `the page it reached still shows only "${clip(shell, 60)}" (beside a loading indicator and its controls)`;
  return undefined;
}

/** What the reach guards read on the page the run ended on: its title, main heading and headings, main lines, the landing document's status, a loading indicator and its controls. */
export const endPageFacts = (page: Page) =>
  page
    .evaluate(() => {
      const h = document.querySelector("main h1, h1") ?? document.querySelector("main h2, h2");
      const nav = performance.getEntriesByType("navigation")[0] as (PerformanceEntry & { responseStatus?: number }) | undefined;
      const root = document.querySelector("main, [role=main]") ?? document.body;
      const lines = (el: Element | null | undefined) => ((el as HTMLElement | null)?.innerText ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
      // The main text without the header, menus, footer and side panels drawn inside it.
      const asides = new Set([...root.querySelectorAll("nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary]")].flatMap((e) => lines(e)));
      return {
        title: document.title.replace(/\s+/g, " ").trim(),
        heading: (h?.textContent ?? "").replace(/\s+/g, " ").trim(),
        // Every shown heading of the main text, of any level (a page whose own heading is an h3), for reachNamed only.
        headings: [...root.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].filter((e) => (e as HTMLElement).getClientRects().length > 0 && !e.closest("nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary]")).map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 12),
        text: (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().length,
        mainLines: lines(root).filter((l) => !asides.has(l)).slice(0, 40),
        status: nav?.responseStatus ?? 0,
        doc: nav?.name ?? "",
        // A loading indicator shown in the main content, and the names of its controls (a shell's Cancel).
        busy: [...root.querySelectorAll("[role=progressbar], progress, [aria-busy=true]")].some((e) => (e as HTMLElement).getClientRects().length > 0) || root.getAttribute("aria-busy") === "true",
        controls: [...root.querySelectorAll("a[href], button, [role=button], [role=link], input[type=submit], input[type=button]")].map((e) => ((e as HTMLElement).innerText || (e as HTMLInputElement).value || e.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 100),
      };
    })
    .catch(() => undefined);

/**
 * The reach guards (reachProblem) read on the page as it is now, for a run that began on `start`: why it isn't a
 * reach, or nothing. A goal that names an error itself (errorAsked) is read for a bounce, a missing or empty page
 * only, never for its error line or status. `bounceNeedsSig`: as reachProblem's.
 */
export async function reachProblemOn(page: Page, o: { start: string; addr: (u: string) => string; startSig?: string; goal: string; bounceNeedsSig?: boolean; wentBack?: boolean }): Promise<string | undefined> {
  const facts = await endPageFacts(page);
  if (!facts) return undefined;
  const errorsOk = errorAsked(o.goal);
  const missing = errorsOk ? undefined : (errorPageNow(page) ?? (await brokenLanding(page, o.start)));
  const status = !errorsOk && facts.doc.replace(/#.*$/, "") === page.url().replace(/#.*$/, "") ? facts.status : undefined;
  const endSig = await pageSig(page);
  return reachProblem({ start: o.addr(o.start), end: o.addr(page.url()), text: facts.text, mainLines: errorsOk ? [] : facts.mainLines, ...(status ? { status } : {}), ...(missing ? { missing } : {}), ...(o.startSig ? { startSig: o.startSig } : {}), ...(endSig ? { endSig } : {}), heading: facts.heading, busy: facts.busy, controls: facts.controls, ...(o.bounceNeedsSig ? { bounceNeedsSig: true } : {}), ...(o.wentBack ? { wentBack: true } : {}) });
}

/** The lowest status that is a server error. */
const SERVER_ERROR_STATUS = 500;

/**
 * What says the page now open is an error page, as a visitor reads it: a failed load or a missing page, a server
 * error status for this very page, or a line of its main text that says the site failed ("Something went wrong").
 * Nothing on a working page, or for a goal that asks for an error itself (errorAsked).
 */
export async function errorPageSays(page: Page, o: { start: string; goal: string }): Promise<string | undefined> {
  if (errorAsked(o.goal)) return undefined;
  const missing = errorPageNow(page) ?? (await brokenLanding(page, o.start));
  if (missing) return missing;
  const facts = await endPageFacts(page);
  if (!facts) return undefined;
  if (facts.doc.replace(/#.*$/, "") === page.url().replace(/#.*$/, "") && facts.status >= SERVER_ERROR_STATUS) return `it answered ${facts.status}`;
  return errorLine(facts.mainLines, { heading: facts.heading });
}

/** Two reads of what a page shows (pageSig) are the same page: every run of digits (a clock, a counter) is read as one. Pure. */
export const sigSame = (a: string, b: string) => {
  const norm = (s: string) => s.replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  return norm(a) === norm(b);
};
/** A line that only gives the reader a hint, not content ("Tip: press ? to see keyboard shortcuts"). */
const HINT_LINE = /^(?:tip|hint|pro tip|did you know|note)\b\s*[:!?-]/i;
/**
 * The loading line of a page whose main content is still a loading shell: a loading indicator is shown (a
 * progressbar, an aria-busy region), a line says only that it is loading (onlyLoading), and every other line
 * is a control's own name (Cancel, Retry) or a hint, nothing of its own. Or nothing. Pure.
 */
export function loadingShell(mainLines: readonly string[], o: { busy: boolean; controls: readonly string[] }): string | undefined {
  if (!o.busy) return undefined;
  const lines = mainLines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const controls = new Set(o.controls.map((c) => c.replace(/\s+/g, " ").trim().toLowerCase()));
  const loading = lines.find((l) => onlyLoading(l));
  if (!loading) return undefined;
  return lines.every((l) => onlyLoading(l) || controls.has(l.toLowerCase()) || (HINT_LINE.test(l) && l.length <= 120)) ? loading : undefined;
}

/** A page's own words that it refuses access ("Access denied", "You don't have permission to view this page"). */
export const ACCESS_DENIED = /\b(access (?:is )?denied|permission denied|you (?:don['’]t|do not) have (?:the )?(?:permission|access|rights?)\b|you(?:['’]re| are) not (?:allowed|authori[sz]ed|permitted)|not authori[sz]ed to (?:view|see|access|open)|403 forbidden|^forbidden$|401 unauthori[sz]ed|^unauthori[sz]ed$)/i;
/** A line about a failure in the past or one that may happen, not this page failing now ("Resolved", "3 Nov:", "If something went wrong"). */
const NOT_NOW = /^(?:if|when|whenever|in case|should|what to do|what happens)\b|\b(?:resolved|fixed|restored|recovered|ago|yesterday|last (?:week|month|night|year)|past incidents?|incident history)\b|\b\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/i;
/** Words that say a failure is now ("Sorry", "right now", "please try again"). */
const NOW = /^(?:sorry|oops|uh[- ]?oh|error)\b|\b(?:right now|at the moment|currently|please (?:try again|refresh|reload)|try again later)\b/i;
/**
 * The line of a page's main text that says the page itself failed or refused access, or nothing: an error or
 * access line (SERVER_ERROR, ACCESS_DENIED) among its first three lines, or on a short page (400 characters or
 * fewer) anywhere, or on any page when it says the failure is now ("Sorry, we couldn't load prices right
 * now"); never a past incident or a condition ("3 Nov: Search unavailable for 5 minutes. Resolved.", "If
 * something went wrong with your order, write to us"). Pure.
 */
export function errorLine(mainLines: readonly string[], o: { heading?: string } = {}): string | undefined {
  const lines = mainLines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const short = lines.join(" ").length <= 400;
  // Words quoted inside a longer line are talked about, not said ('Fixing "Something went wrong" when uploading').
  const unquoted = (l: string) => {
    const rest = l.replace(/“[^”]*”|"[^"]*"|‘[^’]*’|«[^»]*»/g, " ").replace(/\s+/g, " ").trim();
    return /\p{L}{3,}/u.test(rest) ? rest : l;
  };
  const says = (l: string) => {
    const u = unlisted(unquoted(l));
    return (SERVER_ERROR.test(u) || ACCESS_DENIED.test(u)) && !NOT_NOW.test(u);
  };
  // A bare HTTP status name ("403 Forbidden", "Unauthorized") is also the title of a page about that status: it
  // counts only on a page with nothing substantive beside its error lines (a refusing status is read apart).
  const others = lines.filter((l) => !says(l)).join(" ").length;
  const statusName = (l: string) => STATUS_NAME.test(unquoted(l));
  const counts = (l: string) => !statusName(l) || others <= 160;
  const heading = o.heading?.replace(/\s+/g, " ").trim();
  return lines.find((l, i) => says(l) && counts(l) && (short || i < 3 || NOW.test(l) || (heading !== undefined && heading.length > 0 && l === heading)));
}
/**
 * A line without the error words it only names as items of an example or a list: a bracket that starts "e.g.",
 * "for example", "for instance" or "such as", or holds three or more comma items of which at least two name no
 * error (a list of kinds: "(e.g. Success, Redirection, Client Error, Server Error)"), and the rest of a clause
 * after "such as", "e.g.", "for example" or "including" when it is a comma list ("errors such as server error,
 * timeouts and bad gateway"). A page talking about errors, not one failing: what is left is read. Never a bracket
 * that holds an HTTP error status ("(500, Internal Server Error, request abc)") or restates the error ("i.e."),
 * never a line that says the failure is now (NOW: "Oops (...)", "... right now"), and never when what is left says
 * something failed ("Checkout is unavailable, including: server error, timeout"): the line stays as it is. A line
 * that is all list stays as it is too. Pure.
 */
export function unlisted(line: string): string {
  if (NOW.test(line)) return line;
  const kept = (inner: string) => /\b[45]\d\d\b/.test(inner) || NOW.test(inner.replace(/^[\s(]+/, ""));
  const kinds = (inner: string) => inner.split(",").filter((item) => !ERRORISH.test(item)).length >= 2;
  const rest = line
    .replace(/\(\s*(?:e\.\s?g\.?|for example|for instance|such as)[^()]*\)/gi, (whole) => (kept(whole) ? whole : " "))
    .replace(/\([^()]*,[^(),]*,[^()]*\)/g, (whole) => (kept(whole) || !kinds(whole.slice(1, -1)) ? whole : " "))
    .replace(/\b(?:such as|e\.\s?g\.?|for example|for instance|including)\s*:?\s*([^.;!?()]*)/gi, (whole, list: string) => (list.includes(",") && !kept(list) ? " " : whole))
    .replace(/\s+/g, " ")
    .trim();
  if (FAILED_WORDS.test(rest)) return line;
  // What is left must be words of its own, more than a head noun ("Errors such as Server Error, Gateway Timeout").
  return /\p{L}{3,}/u.test(rest) && rest.split(/\s+/).length > 2 ? rest : line;
}
/** An item that names an error or a failure ("Server Error", "timeout", "access denied"). */
const ERRORISH = /\b(?:errors?|fail\w*|time-?outs?|timed out|unavailable|denied|forbidden|unauthori[sz]ed|bad gateway|went wrong|crash\w*|down)\b/i;
/** Words that say something failed or can't be done, left beside a list ("Checkout is unavailable, including: ..."). */
const FAILED_WORDS = /\b(?:failed|fails|failing|unavailable|went wrong|gone wrong|goes wrong|going wrong|problems?|issues?|snags?|hiccups?|glitch(?:es)?|trouble|broke|broken|breaks|crash(?:ed|es|ing)?|outage|couldn['’]t|could not|can['’]t|cannot|unable|is down|are down|not working|(?:hit|hits|ran into|run into|running into|encountered|encountering|experienced|experiencing|occurred|happened)\b)\b/i;
/** A line that is only an HTTP status's own name ("403 Forbidden", "HTTP 401 Unauthorized", "Forbidden"). */
const STATUS_NAME = /^(?:(?:http\s*(?:error\s*)?)?[45]\d\d\s*[-:–]?\s*)?(?:forbidden|unauthori[sz]ed|internal server error|bad gateway|service unavailable|gateway time-?out)\.?$/i;

/** A money amount: a currency sign or code by a number ("£20", "$5.99", "20 EUR"). Its sign and value, both read. */
const AMOUNT = /([£$€¥₹])\s?(\d{1,3}(?:[,\s]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?!\d)|\b(\d{1,3}(?:[,\s]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s?(GBP|USD|EUR|JPY|INR)\b/gi;
const SIGN_OF: Record<string, string> = { GBP: "£", USD: "$", EUR: "€", JPY: "¥", INR: "₹" };
const amountsIn = (t: string) => [...t.matchAll(AMOUNT)].map((m) => ({ at: m.index!, shown: m[0]!.trim(), sign: m[1] ?? SIGN_OF[m[6]!.toUpperCase()]!, cents: Math.round(Number(`${(m[2] ?? m[4]!).replace(/[,\s]/g, "")}.${m[3] ?? m[5] ?? "0"}`) * 100) }));
/**
 * The first money amount the goal names that the page's text shows nowhere with the same sign and value
 * ("£20" against "£20.00" is shown; against "£25" it isn't), or undefined when every one is shown or the goal
 * names none. Pure.
 */
export function goalAmountMissing(goal: string, pageText: string): string | undefined {
  const shown = amountsIn(pageText);
  // An amount the goal compares against ("under £50", "at least $10") is a bound, not a value to be shown.
  const bound = (a: { at: number }) => /(?:\b(?:under|over|below|above|less\s+than|more\s+than|fewer\s+than|greater\s+than|at\s+(?:least|most)|up\s+to|within|max(?:imum)?|min(?:imum)?|no\s+more\s+than|not\s+more\s+than|between|and|from|to|or)|[<>≤≥])\s*$/i.test(goal.slice(0, a.at));
  return amountsIn(goal).find((a) => !bound(a) && !shown.some((b) => b.sign === a.sign && b.cents === a.cents))?.shown;
}

/** A scroll that found its words on screen only covered, or only in a line telling the reader to scroll or find them (shownAlready says no): a failed try. */
const hintOnly = (error: string | undefined) => /^'.+?' is already on screen \(in '/.test(error ?? "") && !shownAlready(error);

/** A goal that asks to come back to where it was ("go back to the list", "return to the start page"). */
const GOES_BACK = /\b(?:go(?:es|ing)?|come|navigate|head) back\b|\breturn(?:s|ing)? to\b|\bback to the\b/i;

/** A page's own words that it failed to serve ("Something went wrong", "Internal server error", "Service unavailable"). */
export const SERVER_ERROR = /\b(something went wrong|something's gone wrong|internal server error|server error|service (?:is )?(?:temporarily )?unavailable|bad gateway|gateway time-?out|an (?:unexpected )?error (?:has )?occurred|application error|we(?:'|’)re having (?:some )?trouble|failed to load|could not load|couldn['’]t load|unable to load)\b/i;

/**
 * Whether the page reached is named by what the goal or the run's last presses named: its title or main
 * heading shares a word with them. Without it, a reach-only pass says so in its words. Pure.
 */
export function reachNamed(f: { title: string; heading: string; pressed: readonly string[]; goal: string }): boolean {
  const named = [...reachWords(f.goal), ...f.pressed.flatMap(reachWords)];
  const shown = reachWords(`${f.title} ${f.heading}`);
  return named.some((w) => shown.some((v) => sameWord(w, v)));
}

/**
 * Whether a run's jump to the end address's #fragment is no bounce back (reachProblem's `anchored`). The anchor
 * (anchorFacts: a shown section, outside side regions and the banner) is never the page's own title; the goal
 * names it: a press whose every word is both the heading's and the goal's, or a goal word the heading shows
 * (reachNamed, the goal alone: a press the goal never named names nothing); what was pressed or quoted names no
 * sibling (reachContradicts on the anchor's heading); and something else backs it (`backed`: a judge's "holds" or
 * a measured card hold), since the DOM's reading of the anchor alone may only lower, never lift. Pure.
 */
export function anchorJump(f: { anchor: { heading: string; isTitle: boolean } | undefined; pressed: readonly string[]; goal: string; backed: boolean }): boolean {
  const a = f.anchor;
  if (!a || a.isTitle || !f.backed) return false;
  const rawOf = (x: string): string[] => x.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const head = rawOf(a.heading);
  const goal = rawOf(f.goal);
  const named = f.pressed.some((p) => rawOf(p).length > 0 && rawOf(p).every((w) => head.includes(w) && goal.includes(w))) || reachNamed({ title: "", heading: a.heading, pressed: [], goal: f.goal });
  return named && !reachContradicts({ title: "", heading: a.heading, pressed: f.pressed, goal: f.goal });
}

/** Words of a press's name that say what to do, not which thing ("Switch to", "Read more about", "View all"). */
const ACTION_WORDS = new Set(["switch", "change", "show", "view", "read", "more", "learn", "about", "all", "details", "detail", "continue", "next", "previous", "prev", "back", "start", "started", "try", "buy", "add", "select", "choose", "use", "explore", "discover", "browse", "now", "new", "here", "sign", "log", "free", "today", "go", "open", "visit", "shop", "order", "book", "get", "see", "full", "latest", "top", "best", "info", "information"]);
const nameWords = (s: string) => reachWords(s).filter((w) => !ACTION_WORDS.has(w));
/**
 * The page reached names a sibling of what was pressed (or quoted in the goal), and nothing shown holds every
 * word of the name. A sibling is measured where it can be: another control on the page the press was made on
 * (siblings), sharing a word with the name ("Blue mug" beside "Red mug"), whose every word the page reached
 * shows ("Red ceramic mug"). Then a page named by no sibling ("Gift cards" opening "Gift vouchers", a synonym)
 * is no contradiction: absence is unmeasured. With no siblings read (a name only quoted in the goal), a part
 * of the title or heading as many words long that swaps exactly one word of the name is one ("Blue mug",
 * "Red mug"). A mere absence (the page names nothing of it: "Deutsch" opening "Willkommen") never is.
 * What the page names, and what was asked, or nothing. Pure.
 */
export function reachContradicts(f: { title: string; heading: string; pressed: readonly string[]; goal: string; siblings?: readonly string[] }): { shown: string; asked: string } | undefined {
  const asked = [...f.pressed, ...goalQuotes(f.goal)].filter((n) => nameWords(n).length >= 2);
  const parts = (s: string) => s.split(/\s+[-|·•—–:]\s+/).map((p) => p.trim()).filter(Boolean);
  const shown = [...new Set([...parts(f.heading), ...parts(f.title)])];
  const whole = `${f.heading} ${f.title}`;
  const holds = (words: readonly string[], inWords: readonly string[]) => words.every((w) => inWords.some((v) => sameWord(w, v)));
  for (const name of asked) {
    const want = nameWords(name);
    // Every word of the name shown somewhere in the title or heading: it names it.
    if (holds(want, nameWords(whole))) continue;
    if (f.siblings) {
      const sibs = f.siblings.map((x) => ({ x, w: nameWords(x) })).filter((sb) => sb.w.length >= 1 && !holds(sb.w, want) && sb.w.some((w) => want.some((v) => sameWord(w, v))));
      for (const s of shown) {
        const have = nameWords(s);
        if (sibs.some((sb) => holds(sb.w, have))) return { shown: s, asked: name };
      }
      continue;
    }
    for (const s of shown) {
      const have = nameWords(s);
      if (have.length !== want.length) continue;
      // A sibling's name: the same words in the same places but for exactly one ("Blue mug", "Red mug").
      const differ = want.filter((w, i) => !sameWord(w, have[i]!)).length;
      if (differ === 1) return { shown: s, asked: name };
    }
  }
  return undefined;
}

/**
 * Whether the goal asks to check something on the page it reaches ("check it greets the member by name",
 * "confirm the total shows"): a verify clause, or a verify verb whose words aren't about the address or
 * title only. Then reaching a page is never its whole proof. Pure.
 */
export function goalAsksToCheck(goal: string): boolean {
  if (verifyClauses(goal).length) return true;
  for (const m of goal.matchAll(new RegExp(`\\b(${VERBS}|see (?:that|if|whether))\\b([^.;!?]*)`, "gi"))) {
    // Which page is open, and nothing about what it shows ("check you end up on the Opening Hours page"): a reach,
    // as claimOf reads it. Its place carrying content ("land on the orders page with 3 orders") asks about the page,
    // whatever its address words.
    const on = onPagePlace(`${m[1]}${m[2]}`);
    if (on.dirty) return true;
    if (on.place !== undefined) {
      // Another sentence or part that says what the page shows ("... the Pickup page. Pickup times are 9 to 5").
      if (claimOutside(goal)) return true;
      continue;
    }
    if (!aboutAddress(`${m[1]}${m[2]}`) && !asksOnlyToReach(m[2] ?? "")) return true;
  }
  return false;
}
/** The verify-verb parts of a goal, each to its sentence's end. */
const VERIFY_PARTS = () => new RegExp(`\\b(${VERBS}|see (?:that|if|whether))\\b([^.;!?]*)`, "gi");
/** An action that starts a part of a goal ("click the link", "then add 2 items"): what it does, not a claim. */
const ACTION_START = /^(?:(?:and|then|first|next|now|so)\s+)*(?:click|tap|press|open|go|select|choose|pick|add|type|enter|fill|submit|scroll|sign|log|search|visit|navigate|follow|filter|sort|remove|delete|use|switch|start|wait|hover|close|accept|dismiss|upload|buy|book|order|follow|to)(?=\s+[^\s\-\u2010\u2011])/i;
/**
 * Whether the goal, outside its verify-verb parts, says what a page shows: a sentence, a ";" part or a comma or "and"
 * part that isn't an action and holds a predicate, a number, an amount or a quote ("Pickup times are 9 to 5", "it is
 * open on Sundays", "Pro costs £10"). Then "end up on the X page" is never the goal's whole ask. Pure.
 */
export function claimOutside(goal: string): boolean {
  const rest = goal.replace(VERIFY_PARTS(), " . ");
  return rest.split(/[.;!?:,]|\band\b|\bbut\b/i).some((part) => {
    const p = part.trim();
    return p.length > 0 && !ACTION_START.test(p) && TAIL_CLAIM.test(p);
  });
}
/** Who a reach is said of ("a visitor can get to ...", "you can reach ..."). */
const REACH_WHO = "(?:a\\s+|any\\s+|the\\s+)?(?:visitors?|someone|anyone|anybody|people|users?|customers?|shoppers?|readers?|members?|guests?|you|i|we|they)";
/** Can, or is able to. */
const REACH_CAN = "(?:can|could|will\\s+be\\s+able\\s+to|(?:is|are|am)\\s+able\\s+to)";
/** The move to a place: get to, go to, make it to, find the way to, reach, access, visit, land on, end up on. */
const REACH_MOVE = "(?:(?:get|go|navigate|click\\s+through|make\\s+it|make\\s+(?:their|your|my|our|his|her)\\s+way|find\\s+(?:their|your|my|our|his|her|the)\\s+way)\\s+(?:back\\s+)?to|reach|access|visit|land\\s+on|end\\s+up\\s+(?:on|at)|arrive\\s+at)";
/** Whom a control's press brings somewhere ("the link gets me to ...", "it brings you to ..."). */
const REACH_WHOM = "(?:you|me|us|them|him|her|visitors?|users?|people|someone|customers?|shoppers?)";
/** A control (short, no comma) that gets, brings, takes or sends someone to a place. */
const REACH_CONTROL = `[^,]{1,60}?\\s+(?:gets|brings|takes|sends|leads|will\\s+(?:get|bring|take|send|lead))\\s+${REACH_WHOM}\\s+(?:back\\s+)?to`;
const REACH_HEAD = new RegExp(`^(?:that\\s+|whether\\s+|if\\s+)?(?:${REACH_WHO}\\s+${REACH_CAN}\\s+${REACH_MOVE}|${REACH_CONTROL})\\s+(.+)$`, "i");
/**
 * Words that never stand in a reach-only place: another clause (" and ", "then", "but", "also", a comma), a
 * predicate (is, shows, lists...), content asked for ("with", "showing", "see", "find", "that", "which", a
 * quantifier, "not"), a check of its own, a quote, a number or an amount, in digits or in words. Also how or from
 * where it is reached ("in two clicks", "within 3 steps", "quickly", "from any product page", "under a minute"):
 * a claim about the way there that a reach never measures.
 */
const NOT_A_PLACE = new RegExp(`\\b(?:and|then|but|so|also|plus|with|without|showing|see|sees|seeing|find|finds|that|which|who|whose|not|no|only|every|all|each|any|some|many|most|few|in|within|under|over|from|via|by|before|after|less|fewer|more|than|quick|quickly|easily|easy|fast|faster|directly|straight|instantly|soon|always|ever|never|once|twice|one|two|three|four|five|six|seven|eight|nine|ten|single|clicks?|taps?|steps?|seconds?|minutes?|tries|attempts?|${PREDICATE}|${VERBS})\\b|[,:"'“”‘’\\d£$€¥%]`, "i");
/** A predicate or a second clause in a reach's subject ("the link that is blue brings me to ..."). */
const SUBJECT_CLAIM = new RegExp(`\\b(?:and|then|that|which|${PREDICATE})\\b`, "i");
/**
 * Whether the words after a verify verb ask only that a place can be reached, and nothing about what it shows:
 * "a visitor can get to the place where you download the latest release", "you can reach the pricing page",
 * "the Help link gets me to the help centre". Never when the place's words carry a clause, a predicate,
 * content ("with", "showing", "that ..."), a quote or a number: those ask to check the page. Pure.
 */
export function asksOnlyToReach(words: string): boolean {
  return reachPlaceOf(words) !== undefined;
}
/** The place a reach-only wording names ("the place where you download the latest release"), or nothing (asksOnlyToReach). Pure. */
function reachPlaceOf(words: string): string | undefined {
  const said = words.replace(/\s+/g, " ").trim();
  const m = REACH_HEAD.exec(said);
  if (!m) return undefined;
  const place = m[1]!.trim();
  const head = said.slice(0, said.length - m[1]!.length).replace(/\b(?:is|are|am)\s+able\s+to\b/gi, "");
  if (SUBJECT_CLAIM.test(head)) return undefined;
  return place.length > 0 && place.length <= 80 && !NOT_A_PLACE.test(place) ? place : undefined;
}
/**
 * The places a goal asks only to be able to reach ("make sure a visitor can get to the pricing page"): the
 * verify clauses goalAsksToCheck lets pass on a reach because of their wording alone. Such a reach must name
 * the place too (reachWordingProblem): the wording is all that set it apart from a check on the page. Pure.
 */
export function reachWordingPlaces(goal: string): string[] {
  return reachWordings(goal).map((w) => w.place);
}
/** The reach-only places (reachWordingPlaces), each marked when its wording only says which page is open (onPagePlace). */
function reachWordings(goal: string): { place: string; onPage: boolean }[] {
  if (verifyClauses(goal).length) return [];
  const out: { place: string; onPage: boolean }[] = [];
  for (const m of goal.matchAll(new RegExp(`\\b(${VERBS}|see (?:that|if|whether))\\b([^.;!?]*)`, "gi"))) {
    const on = onPagePlace(`${m[1]}${m[2]}`);
    if (on.dirty) return [];
    if (on.place !== undefined) {
      if (claimOutside(goal)) return [];
      out.push({ place: on.place, onPage: true });
      continue;
    }
    if (aboutAddress(`${m[1]}${m[2]}`)) continue;
    const place = reachPlaceOf(m[2] ?? "");
    if (place === undefined) return [];
    out.push({ place, onPage: false });
  }
  return out;
}
/**
 * Why a reach-only pass of a goal that asks only to be able to reach a place (reachWordingPlaces) doesn't
 * stand, or nothing: its goal card's reach outcome must be found on the end page by name (held). With no card
 * it never stands: a word or two of the place in the title or heading can be any page of the site (its name)
 * or another item's page, so the goal is NOT SURE, as any goal that asks about its end page without a measure.
 * A goal that only asks which page is open ("check you end up on the Opening Hours page") is that page only when
 * the card's reach is held, measured and found by a heading naming it (`measured`, `byName`): a title, a split or
 * a hold before the run's actions is no measure of which page is open; a held, measured card that also measured
 * what the page shows (`checked`) stands, as the same card does under a heading check. Pure.
 */
export function reachWordingProblem(goal: string, f: { card?: CardGate["status"]; hasCard: boolean; measured?: boolean; byName?: boolean; checked?: boolean; title: string; heading: string }): string | undefined {
  const places = reachWordings(goal);
  if (!places.length) return undefined;
  const onPage = places.find((p) => p.onPage);
  if (onPage) {
    // A held, measured card that also checked what the page shows (`checked`: cardChecksPage) stands as on a heading check.
    if (f.hasCard && f.card === "held" && f.measured && (f.byName || f.checked)) return undefined;
    return `the goal asks to be on ${clip(onPage.place, 80)}, and ${!f.hasCard ? "with no goal card nothing names it on the page reached" : f.card !== "held" ? "the page reached doesn't name it (the goal's own outcome isn't found there by name)" : "the goal's own outcome isn't measured there by a heading naming it"}`;
  }
  if (f.hasCard && f.card === "held") return undefined;
  return `the goal asks whether ${clip(places[0]!.place, 80)} can be reached, and ${f.hasCard ? "the page reached doesn't name it (the goal's own outcome isn't found there by name)" : "with no goal card nothing names it on the page reached"}`;
}

/**
 * Things read off a page (a price, hours, a date, a number, what something supports), as a guide's end compares words
 * (lower case, accents and one plural "s" off). A guide's goal that asks for one ends on the fact, never on a page.
 */
const FACT_WORDS: ReadonlySet<string> = new Set(
  `price pricing cost fee charge rate tariff hours opening closing time date day deadline schedule timetable
  number phone email address location distance size weight height width length capacity dimension rating
  status availability available stock support supported compatible compatibility requirement count total amount
  salary age population temperature weather duration speed limit author owner founder ceo answer value`
    .split(/\s+/)
    .map((w) => factWord(w)),
);
/** A word as FACT_WORDS holds it: lower case, accents off, one plural "s" off. Pure. */
function factWord(w: string): string {
  const k = foldLower(w).replace(/['’]s$|['’]$/u, "");
  return k.length > 3 ? k.replace(/s$/, "") : k;
}
/**
 * A goal that asks a question ("does zephyr …", "what is …", "how long …"; never "how to"), or says to find something
 * out. A fact word on its own isn't one: "turn on the weekly email report" names a setting, not an email to read.
 */
const FACT_ASK = /^\s*(?:does|do|did|is|are|was|were|can|could|will|would|has|have|had|should|what|when|who|whom|whose|where|which|why|whether)\b|^\s*how\s+(?!to\b)|\bfind\s+out\b/i;
/** Words after a fact word that make it a place's name ("the support page"). */
const PLACE_AFTER = new Set(["page", "pages", "section", "tab", "settings", "form", "center", "centre", "portal", "menu"]);
/** Question words a read verb can ask with ("find when …", "find how many …"). */
const QUESTION_AFTER = new Set(["when", "who", "whom", "whose", "where", "which", "whether", "what", "why", "how", "if"]);
/** Words that ask to read something ("find the price", "check the opening hours"). */
const READ_VERBS = new Set(["find", "get", "see", "check", "know", "read", "show", "look", "tell", "learn"]);
/** Words between a read verb and what it reads: "find the current price", "check your next renewal date". */
const READ_FILLER = new Set(["the", "a", "an", "your", "my", "its", "their", "our", "this", "that", "up", "current", "latest", "next", "today", "todays"]);

/**
 * The word a guide's goal asks a fact with ("price", "whether"), or nothing when it only asks for a page. A guide that
 * asks a fact is never read for a page to end on (goalline.ts guideEndProblem), and is never proven by the page it
 * reached alone (reachVerdict's `guide`). Pure.
 */
export function guideAsksFact(goal: string): string | undefined {
  const ask = FACT_ASK.exec(goal);
  if (ask) return ask[0].trim().toLowerCase();
  const words = foldLower(goal).match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
  for (let i = 0; i < words.length; i++) {
    // "find when the sale ends", "find who maintains it", "find how many downloads": a question read off the page.
    if (READ_VERBS.has(words[i]!) && QUESTION_AFTER.has(words[i + 1] ?? "") && !(words[i + 1] === "how" && words[i + 2] === "to")) return words[i + 1];
    const w = factWord(words[i]!);
    if (!FACT_WORDS.has(w)) continue;
    const next = words[i + 1];
    // "the support page", "the status tab": a place named after the word, not the fact itself.
    if (next !== undefined && PLACE_AFTER.has(next)) continue;
    // "the price of zephyr", "opening hours for the library": the fact of something.
    if (next === "of" || next === "for" || next === "at") return w;
    // "zephyr's price": a possessive just before.
    if (/['’]s$/u.test(words[i - 1] ?? "") || /['’]s$/u.test(words[i - 2] ?? "")) return w;
    // "find the current price", "check the opening hours": a read verb just before, past small words.
    let k = i - 1;
    let gap = 0;
    while (k >= 0 && gap < 3 && (READ_FILLER.has(words[k]!) || FACT_WORDS.has(factWord(words[k]!)))) (k--, gap++);
    if (k >= 0 && READ_VERBS.has(words[k]!)) return w;
  }
  return undefined;
}

/** A heading's or a place's words as a guide's end compares them: lower case, small words off, one plural "s" off. */
const endWords = (s: string): Set<string> => new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !GRAMMAR_WORDS.includes(w)).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w)));

/**
 * Why a guide's run didn't end on the page its goal asks to end up on (a guide's line, goalline.ts guideLine: "…, and
 * check you end up on the zephyr page."), or nothing: the page's main heading must name that page and nothing more,
 * its words the place's words (its "page" aside), no more and no fewer. A heading that holds the name among other
 * words ('Results for "zephyr"', "Zephyr Pro") may be a list of results or another item's page, so a guide is never
 * proven there. Only ever lowers: a goal with no such wording gives nothing. Pure.
 */
export function guideEndUnnamed(goal: string, heading: string): string | undefined {
  const shown = endWords(heading);
  const names = (place: string) => {
    const want = [...endWords(place)].filter((w) => w !== "page");
    return want.length > 0 && want.length === shown.size && want.every((w) => shown.has(w));
  };
  const place = reachWordings(goal).find((p) => p.onPage && !names(p.place))?.place;
  if (place === undefined) return undefined;
  return heading ? `the page's main heading ("${clip(heading, 60)}") doesn't name ${clip(place, 80)} alone` : `the page has no main heading that names ${clip(place, 80)}`;
}

/**
 * Why a guide that asks for a fact isn't proven by the page it reached, or nothing: the right item's own page may not
 * show the price or say whether it supports something, so only the fact read off the page proves such a guide, never
 * the reach. Only ever lowers. Pure.
 */
export function guideFactUnread(goal: string): string | undefined {
  const fact = guideAsksFact(goal);
  return fact ? `the goal asks for a fact ("${fact}"), and reaching a page doesn't show it` : undefined;
}

/**
 * Whether a guide's goal only looks, so its end page alone falling short can leave it walked (TestResult.endUnconfirmed):
 * it asks nothing made, changed or kept (goalAsks of its doing part), and its goal card names no action. A goal that
 * changes something is never walked: its every step may hold by address on a form that never saved. Pure.
 */
export function guideOnlyLooks(goal: string, card?: Pick<GoalCard, "actions">): boolean {
  return !goalAsks(doingPart(goal)).changes && !(card && actingActions(card).filter((a) => !SEARCH_ACTION.test(a)).length);
}
/** A card's action that only searches for or looks something up ("search for the rails gem"): it changes nothing kept. */
const SEARCH_ACTION = /^\s*(?:(?:please|then|first|now|and)\s+)*(?:search|look\s+up|find)\b/i;

/** A goal that is about signing in or reaching a sign-in page itself ("open the login page", "sign in"). */
const SIGN_IN_GOAL = /\b(sign|log)[ -]?(in|on|up)\b|\blog ?in\b|\bregister\b|\bcreate (?:an )?account\b|\bpassword\b|\bauthenticat\w*/i;
/** Whether a goal is about signing in, so a sign-in page reached is what it asked for. Pure. */
export const goalAboutSignIn = (goal: string) => SIGN_IN_GOAL.test(goal);
/** What a page shows that a sign-in wall is read from (signInWall), measured on the page. */
export interface WallFacts {
  /** A visible password box. */
  password: boolean;
  /** A password box's own words say it sets a new one ("Change password", "New password", autocomplete new-password). */
  changePassword: boolean;
  /** The title, a main heading or a button says to sign in, log in, sign up or make an account. */
  signWords: boolean;
  /** The title or a main heading says to sign in or log in ("Sign in to continue"), not to sign up for news. */
  signHead: boolean;
  /** A visible box for an email address or a user name in the main content (not a menu or footer). */
  emailBox: boolean;
  /** How many characters the main content holds. */
  mainChars: number;
  /** A visible box for a message (a textarea) in the main content: a contact form's. */
  messageBox?: boolean;
  /** A button in the main content says to sign in, log in, go on (Continue, Next) or send a sign-in code or link. */
  signButton?: boolean;
}
/**
 * Whether the page reached is a sign-in wall the goal didn't ask for: a password box, unless the page only sets
 * a new password (a settings page's "Change password" form) and says nothing of signing in; or an email-first
 * sign-in step with no password box yet ("Sign in to continue", an email box, Continue) on a short page.
 * Never when the goal is about signing in. Pure.
 */
export function signInWall(f: WallFacts, goal: string): boolean {
  if (goalAboutSignIn(goal)) return false;
  if (f.password) return f.signWords || !f.changePassword;
  // An email box beside a message box, with no password box and no button to sign in or go on, is a contact
  // form ("Can't log in? Contact us"), not a sign-in step.
  if (f.messageBox && f.signButton === false) return false;
  return f.emailBox && f.signHead && f.mainChars <= 600;
}
/** Read in the page: the facts signInWall needs. */
const wallFactsIn = () => {
  const vis = (e: Element) => (e as HTMLElement).getClientRects().length > 0;
  const off = (e: Element) => Boolean(e.closest("nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary]"));
  const words = (e: Element) => `${(e as HTMLElement).innerText ?? e.textContent ?? ""} ${e.getAttribute("aria-label") ?? ""} ${(e as HTMLInputElement).value && /^(submit|button)$/i.test((e as HTMLInputElement).type) ? (e as HTMLInputElement).value : ""}`.replace(/\s+/g, " ").trim();
  const SIGN = /\b(?:sign|log)[ -]?(?:in|on|up)\b|\blogin\b|\bcreate (?:an |your |a )?account\b|\bregister\b/i;
  const SIGN_IN = /\b(?:sign|log)[ -]?(?:in|on)\b|\blogin\b/i;
  const NEW_PW = /\b(?:change|update|reset|new|set|choose|confirm)\b[^.]{0,24}\bpassword\b|\bpassword\b[^.]{0,12}\b(?:again|confirm\w*)\b/i;
  const heads = [...document.querySelectorAll("h1, h2, legend, [role=heading]")].filter((e) => vis(e) && !off(e)).map(words);
  const buttons = [...document.querySelectorAll("button, input[type=submit], input[type=button], [role=button]")].filter((e) => vis(e) && !off(e)).map(words);
  const pws = [...document.querySelectorAll("input[type=password]")].filter(vis) as HTMLInputElement[];
  const labelOf = (i: HTMLInputElement) => `${[...(i.labels ?? [])].map(words).join(" ")} ${i.getAttribute("aria-label") ?? ""} ${i.placeholder ?? ""} ${i.name ?? ""}`;
  const changePassword = pws.length > 0 && (pws.every((i) => /new-password/i.test(i.autocomplete) || NEW_PW.test(labelOf(i))) || [...heads, ...buttons].some((w) => NEW_PW.test(w)));
  const emailBox = [...document.querySelectorAll("input")].some((i) => vis(i) && !off(i) && (i.type === "email" || /\b(?:email|username)\b/i.test(i.autocomplete) || /e-?mail|user ?name|login/i.test(`${i.name} ${i.id} ${labelOf(i)}`)));
  const root = document.querySelector("main, [role=main]") ?? document.body;
  return {
    password: pws.length > 0,
    changePassword,
    signWords: [document.title, ...heads, ...buttons].some((w) => SIGN.test(w)),
    signHead: [document.title, ...heads].some((w) => SIGN_IN.test(w)),
    emailBox,
    mainChars: ((root as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim().length,
    messageBox: [...document.querySelectorAll("textarea, [contenteditable=true][role=textbox]")].some((e) => vis(e) && !off(e)),
    signButton: buttons.some((w) => /\b(?:sign|log)[ -]?(?:in|on)\b|\blogin\b|\bcontinue\b|\bnext\b|\b(?:send|email|get)\b[^.]{0,12}\b(?:code|link)\b/i.test(w)),
  };
};
/** The page's wall facts (wallFactsIn), or nothing when it can't be read. */
export async function wallFactsOn(page: Page): Promise<WallFacts | undefined> {
  const main = await page.evaluate(wallFactsIn).catch(() => undefined);
  if (!main) return undefined;
  // A sign-in form drawn in a same-origin frame (an iframe holding the form) is the page's too: its facts are
  // read in the frame, when the frame itself is shown in the main content (not a menu, a footer or a side
  // panel) and the page around it holds little of its own. A cross-origin frame can't be read (no frameElement).
  const inFrame = () => {
    const fe = window.frameElement as HTMLElement | null;
    if (!fe || !fe.getClientRects().length || fe.closest("nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary]")) return null;
    return true;
  };
  let facts: WallFacts = main;
  for (const f of page.frames()) {
    if (f === page.mainFrame() || main.mainChars > 600) continue;
    const shown = await f.evaluate(inFrame).catch(() => null);
    if (!shown) continue;
    const w = await f.evaluate(wallFactsIn).catch(() => undefined);
    if (!w || (!w.password && !w.emailBox)) continue;
    facts = {
      password: facts.password || w.password,
      // A new password only when every part with a password box only sets a new one.
      changePassword: (facts.password ? facts.changePassword : true) && (w.password ? w.changePassword : true) && (facts.password || w.password),
      signWords: facts.signWords || w.signWords,
      signHead: facts.signHead || w.signHead,
      emailBox: facts.emailBox || w.emailBox,
      mainChars: facts.mainChars,
      messageBox: Boolean(facts.messageBox || w.messageBox),
      signButton: Boolean(facts.signButton || w.signButton),
    };
  }
  return facts;
}

/** What a page shows, in short (its title and main text): two reads of the same page give the same. */
export const pageSig = (page: Page): Promise<string | undefined> =>
  page
    .evaluate(() => `${document.title}\n${((document.querySelector("main, [role=main]") ?? document.body) as HTMLElement | null)?.innerText ?? ""}`.replace(/\s+/g, " ").trim().slice(0, 4000))
    .then((t) => t || undefined, () => undefined);
/** The names of the visible links, buttons, tabs and menu items on the page (at most 200). */
export const controlNames = (page: Page): Promise<string[]> =>
  page
    .evaluate(() =>
      [...document.querySelectorAll("a[href], button, [role=button], [role=link], [role=tab], [role=menuitem], [role=option]")]
        .filter((e) => (e as HTMLElement).getClientRects().length > 0)
        .map((e) => `${(e as HTMLElement).innerText || e.getAttribute("aria-label") || ""}`.replace(/\s+/g, " ").trim())
        .filter((t) => t && t.length <= 80)
        .slice(0, 200),
    )
    .catch(() => [] as string[]);

/** Words that name a kind of value, not a value ("Price", "Total", "Date"): a check on one alone found the label. */
const VALUE_NOUNS = /^(price|prices|total|totals|subtotal|cost|costs|amount|balance|fee|fees|tax|vat|date|dates|time|name|email|phone|address|quantity|qty|count|number|status|score|rating|size|weight|order|reference|ref|id|due|arrives?|delivery|shipping|discount|value)$/;
/** Whether a check's text is only a label: it ends in a colon ("Price:"), or every word names a kind of value ("Total price"). Pure. */
export function labelOnly(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t || /\d/.test(t.replace(/:\s*$/, ""))) return false;
  if (/[:：]\s*$/.test(t) && t.split(" ").length <= 4) return true;
  const words = t.toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.length > 0 && words.length <= 3 && words.every((w) => VALUE_NOUNS.test(w));
}
/**
 * Why a PASS measured too little to be called "measured", or nothing: every passing step whose check
 * measured the page (not its address, not judged) found only a label (labelOnly), or only a value this
 * run typed itself while nothing showed it kept after a fresh load (the page may only echo it). Pure.
 */
export function thinMeasure(steps: readonly Pick<StepResult, "verdict" | "check" | "judged">[], o: { typed: readonly string[]; kept: boolean }): string | undefined {
  const measured = steps.filter((s) => s.verdict === "passed" && !s.judged && !ADDRESS_ONLY_KINDS.has(s.check.kind));
  if (!measured.length) return undefined;
  const textOf = (c: Check) => (c.kind === "text_visible" ? c.text : "name" in c && typeof c.name === "string" ? c.name : "");
  const typed = o.typed.map((v) => v.replace(/\s+/g, " ").trim().toLowerCase()).filter((v) => v.length >= 3);
  const echo = (t: string) => !o.kept && typed.some((v) => t.toLowerCase().includes(v));
  const kinds = measured.map((s) => {
    const t = textOf(s.check).replace(/\s+/g, " ").trim();
    return !t ? undefined : labelOnly(t) ? "label" : echo(t) ? "echo" : undefined;
  });
  if (!kinds.every(Boolean)) return undefined;
  return kinds.includes("label") && kinds.includes("echo")
    ? "what its checks found was only a label and a value the test typed itself, which no fresh load showed kept"
    : kinds.includes("label")
      ? "what its checks found was only a label, not the value beside it"
      : "what its checks found was only a value the test typed itself, which no fresh load showed kept (the page may only show it back)";
}

/** A PASS that only reached a page, said as such (never "measured" alone). */
export const REACHED_NOTHING_NAMED = "reached the page; the goal named nothing to check on it";
export const REACHED_ADDRESS_ONLY = "reached the page; only where it ended was checked, nothing on it";
/** How long a reach-only run's end page that says only it is loading is waited on before that is NOT SURE. */
export const REACH_LOADING_WAIT_MS = 5_000;
/** Said after a reach-only pass's words when the page's title and main heading name nothing the goal or the press named. */
export const REACHED_UNNAMED = "its title and main heading don't name what the goal or the press named";
/**
 * Whether some step that passed measured what the page shows: a check that isn't the address or title,
 * that didn't hold already before it (weak). Pure.
 */
export const contentMeasured = (steps: readonly { verdict: string; weak?: string; check: { kind: string } }[]) => steps.some((s) => s.verdict === "passed" && (!s.weak || (s.check.kind === "download_contains" && s.weak === PAGE_MADE_FILE)) && !ADDRESS_ONLY_KINDS.has(s.check.kind));
/**
 * A download check's pass on a file the page made itself: weak for what the server keeps, yet the file's
 * own words were read, so it measures a claim about the file ("check the downloaded file lists X").
 */
export const PAGE_MADE_FILE = "the page made the file itself (the server didn't send it), so it proves only what the page shows";
/** Said when a judge's "holds" of a claim that compares or ranks came from a page too long to show whole. */
export const WHOLE_LIST_CUT = "the claim compares the item with the rest of the list, and the page was too long to show whole, so an item not shown may break it";
/** Whether an outline the judge reads was cut for want of room: a "holds" over every item shown can't be trusted then. */
export const outlineCut = (outline: string, hidden = 0) => elementsCut(outline, hidden) || /\bmore lines? of this page's words (is|are) not shown\b|\bshown only in part\b/.test(outline);
/**
 * Whether an outline left out elements a person can use (or was cut short): the cut that may hide what makes a
 * claim hold, so a judge's "fails" on it is no FAIL (judgedFailClaim). Lines of words left out or shown in part
 * (a judge's look, outlineCut) gate a "holds" only: a quoted "fails" on them stands as it did before they were said.
 */
export const elementsCut = (outline: string, hidden = 0) => hidden > 0 || /\bmore elements? (on this page )?(is |are )?not shown\b|\bcut short\b/.test(outline);

/** Words that say nothing of which line of a page a claim is about, for judgeTerms: kinds of thing and generic labels. */
const TERM_FILLER = new Set("name names named first last value values number numbers text label labels item items entry entries thing things section part called".split(" "));
/** At most this many words of a claim go to the judge's look (judgeTerms). */
const JUDGE_TERMS_MAX = 12;

/**
 * The words an end judge's look keeps the page's lines about (observe's `about`), most telling first: with a goal
 * card, its outcomes' values, then their targets whole, then the targets' own words; with none (or none to read),
 * the goal's quoted values, the names it gives, then the content words of its claim clauses. Never a word of
 * what the test typed (`typed`): the test's own typing is never the page's words about the claim. The same words
 * for the same goal and card every time. Pure.
 */
export function judgeTerms(goal: string, card: Pick<GoalCard, "outcomes"> | undefined, typed: readonly string[] = []): string[] {
  const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const wordsOf = (s: string) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*[\p{L}\p{N}]|[\p{L}\p{N}]/gu) ?? [];
  const telling = (w: string) => (w.length >= 3 || /\d/.test(w)) && !CLAIM_FILLER.has(fold(w)) && !TERM_FILLER.has(fold(w)) && !GRAMMAR_WORDS.includes(fold(w));
  const typedWords = new Set(typed.flatMap((v) => wordsOf(v).map(fold)));
  const typedWhole = new Set(typed.map(fold).filter(Boolean));
  const own = (t: string) => typedWhole.has(fold(t)) || (wordsOf(t).length > 0 && wordsOf(t).every((w) => typedWords.has(fold(w))));
  const out: string[] = [];
  const push = (t: string | undefined) => {
    const v = (t ?? "").replace(/\s+/g, " ").trim();
    if (!v || v.length > 80 || own(v) || out.some((o) => fold(o) === fold(v))) return;
    if (!wordsOf(v).some(telling)) return;
    out.push(v);
  };
  const outcomes = (card?.outcomes ?? []).filter((o) => o.kind !== "download");
  for (const o of outcomes) push(o.value);
  for (const o of outcomes) push(o.target);
  for (const o of outcomes) for (const w of wordsOf(o.target)) if (telling(w)) push(w);
  if (!out.length) {
    for (const q of goalQuotes(goal)) push(q);
    for (const n of goalNamed(goal)) push(goal.match(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"))?.[0] ?? n);
    for (const c of verifyClauses(goal).length ? verifyClauses(goal) : [goal]) for (const w of wordsOf(c)) if (telling(w)) push(w);
  }
  return out.slice(0, JUDGE_TERMS_MAX);
}

/** Whether a claim is about every item of a list, or only some ("every book costs under £20", "none is sold out"). Pure. */
export const quantifiedClaim = (claim: string) => QUANTIFIED.test(claim);
/** A claim that something isn't there or isn't so ("the page does not show an error", "it is no longer listed", "without ads"). */
const NEGATED = /\b(not|never|no longer|without|none|no|nothing|nowhere|neither|nor|cannot)\b|n't\b|n’t\b/i;
/**
 * Whether a claim can't be held on part of a page (claimSnippets): one about every item or only some
 * (quantifiedClaim), or one that something isn't there or isn't so, which any line not shown could break. Pure.
 */
export const needsWholePage = (claim: string) => QUANTIFIED.test(claim) || wholeListClaim(claim) || NEGATED.test(claim);

/** Words of a claim that say nothing of what it is about (verbs of checking, predicates, small words). */
const CLAIM_FILLER = new Set("check checks checking verify verifies confirm confirms make sure ensure that whether if the a an its it is are was were be been has have had shows show shown showing says say said lists list listed page pages displays display displayed contains contain with or and of for to in on at as by there this these those then also includes include appear appears visible every all each only none no not any some still now".split(" "));

/** The words a claim is about, folded ("license", "mit", "2.7", "£20"), for finding the page's lines about it. Pure. */
export function claimKeys(claim: string): string[] {
  const words = claim.toLowerCase().replace(/["“”‘’']/g, " ").split(/[^\p{L}\p{N}£$€.%-]+/u).map((w) => w.replace(/^[.-]+|[.-]+$/g, "")).filter((w) => w && !CLAIM_FILLER.has(w) && (w.length >= 3 || /\d/.test(w)));
  // A plural's stem finds its singular too ("stories" finds "story", "points" finds "point").
  return [...new Set(words.map((w) => (/\d/.test(w) ? w : w.replace(/ies$/, "y").replace(/(?<=[^s])s$/, ""))))];
}

/** A key word found in a line at a word's start (claimKeys). */
const keyIn = (key: string, line: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "iu").test(line);

/** Capitalised words that don't start the goal: names it gives ("Dune", "Python 2.7" is caught by its key words). */
const NAMED_WORDS = /(?<=\S\s+)(\p{Lu}[\p{L}\d'-]*(?:\s+\p{Lu}[\p{L}\d'-]*){0,3})/gu;
/** The most lines of a page's start (its title and heading, what the page is about) claimSnippets keeps. */
const SNIPPET_HEAD_LINES = 5;

/**
 * The things a goal names that a claim may point at with "it", "they" or "its": its quoted values, and its
 * capitalised words that don't start it ("Search for Dune and check it is listed": "Dune"), folded. Pure.
 */
export function goalNamed(goal: string): string[] {
  const quoted = goalQuotes(goal).map((q) => q.toLowerCase());
  const names = [...goal.matchAll(NAMED_WORDS)].map((m) => m[1]!.toLowerCase()).filter((n) => !CLAIM_FILLER.has(n) && n.length >= 2);
  return [...new Set([...quoted, ...names])];
}

/**
 * The page's own lines about a claim, for an AI judge when the whole page didn't fit (outlineCut): the
 * page's first lines (its title and heading), and every line with one of the claim's key words or a thing
 * the goal names (goalNamed, so the lines naming the claim's subject come too), with the line either side,
 * in page order, at most `max` characters. Nothing when no line names a claim key word, or when the page
 * (anywhere, not only the lines picked) has words aimed at the judge: such a page is never judged on part of itself. Pure.
 */
export function claimSnippets(text: string, claim: string, max = 4000, goal = ""): string | undefined {
  const r = claimSnippetsWhy(text, claim, max, goal);
  return "parts" in r ? r.parts : undefined;
}

/** claimSnippets, or why there are none: so a NOT SURE can say what stopped the targeted look. Pure. */
export function claimSnippetsWhy(text: string, claim: string, max = 4000, goal = ""): { parts: string } | { why: string } {
  const keys = claimKeys(claim);
  if (!keys.length) return { why: "the claim names no words to find its lines by" };
  const named = goalNamed(goal).filter((n) => !keys.includes(n));
  const lines = text.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  // Words aimed at the judge anywhere on the page, not only in the lines picked: never judged on part of itself.
  if (aimedAtJudge(lines.join("\n"))) return { why: "the page has words aimed at the judge" };
  // The lines kept, most telling first: the claim's own lines, then their neighbours, then lines naming only the
  // goal's names (and theirs), then the page's head. Over `max`, the last of those are the ones left out, so a claim
  // line late in the page (shadow text is read after the light page) is never the part cut. Printed in page order.
  const claimLines: number[] = [];
  const namedLines: number[] = [];
  lines.forEach((l, i) => {
    if (keys.some((k) => keyIn(k, l))) claimLines.push(i);
    else if (named.some((k) => keyIn(k, l))) namedLines.push(i);
  });
  if (!claimLines.length) return { why: "no line of the page names the claim's words" };
  const near = (at: number[]) => at.flatMap((i) => [i - 1, i + 1]).filter((j) => j >= 0 && j < lines.length);
  const order = [...claimLines, ...near(claimLines), ...namedLines, ...near(namedLines), ...lines.slice(0, SNIPPET_HEAD_LINES).map((_, i) => i)];
  const all = [...new Set(order)];
  if (aimedAtJudge(all.sort((a, b) => a - b).map((i) => clip(lines[i]!, 300)).join("\n"))) return { why: "the page has words aimed at the judge" };
  const keep = new Set<number>();
  let size = 0;
  for (const i of order) {
    if (keep.has(i)) continue;
    const l = clip(lines[i]!, 300);
    if (size + l.length + 1 > max) continue;
    keep.add(i);
    size += l.length + 1;
  }
  const out = [...keep].sort((a, b) => a - b).map((i) => clip(lines[i]!, 300));
  return out.length ? { parts: out.join("\n") } : { why: "no line of the page about the claim fit" };
}

/** HTTP statuses a site answers when it limits how often it is visited (429 Too Many Requests, and 419 as some send it). */
const RATE_LIMITED = new Set([419, 429]);
/** A clause that moves or sets a control to a value ("Move the slider to 75", "drag the volume to 30"). */
const MOVES_TO = /^(?:move|set|drag|slide|adjust|change|put|turn|bring)\b/i;
/**
 * The goal's clauses that ask to do something and that no done action carried out (doingUncovered), less one
 * that moves or sets a slider or range control to a value when an action of the run gave a slider that very
 * value (a fill or a slide of "75" into a slider is "Move the slider to 75"). Pure.
 */
export function doingLeft(goal: string, acts: readonly CachedAction[]): string[] {
  return doingUncovered(goal, acts).filter((c) => {
    if (!MOVES_TO.test(c.trim())) return true;
    return !acts.some((a) => {
      if (a.type !== "fill" && a.type !== "slide" && a.type !== "type") return false;
      const t = a.type === "type" ? a.into : a.target;
      const value = String(a.value ?? "").trim();
      if (!t || t.role !== "slider" || !/\d/.test(value)) return false;
      return new RegExp(String.raw`(?:^|[^\p{L}\p{N}.])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\p{N}]|[.,]\d)`, "u").test(c);
    });
  });
}

/** The start of a reason that carries the AI's own words when it stopped short of finishing the step (NOT SURE, BLOCKED). */
export const STUCK_SAID = "the tester couldn't go on: ";
/** The same words on a FAIL: the step's check was measured and didn't hold, so they are what the tester saw, not a malfunction. */
export const SAW_SAID = "what the tester saw: ";
/** A stuck reason (this run's wording or an older saved one) at the start of a reason. */
const STUCK_START = /^(?:the tester couldn't go on|the AI was stuck): /;
/** The AI's words, said as what the tester saw: for a step whose measured check didn't hold. Pure. */
export const sawWhy = (why: string) => why.replace(STUCK_START, SAW_SAID);
/** The AI's stuck words as a site owner reads them: no element numbers or outline marks, no closing stop (more may follow). Pure. */
export const stuckWhy = (said: string) => `${STUCK_SAID}${plainAiWords(said).replace(/[.\s]+$/, "")}`;

/** Words in a look step's own stuck message that say it couldn't get at the page, not that the page says otherwise. */
const COULD_NOT_LOOK = /\b(?:can(?:no|')?t|could(?:n'?t| not)|unable to|no way to)\s+(?:find|locate|see|press|click|tap|type|reach|open|scroll|load|get|read|tell)\b|\b(?:still loading|not loaded|sign(?:ed)?[ -]?in|log(?:ged)?[ -]?in|captcha|bot check|blocked|error page|not found)\b/i;
/** A step title that starts by looking or checking ("Check the latest release", "Count the Delete buttons"). */
const LOOK_TITLE = new RegExp(String.raw`^(?:${CHECK_WORDS}|count|read|look|review|see|view|inspect|note|examine|compare|scan)\b`, "i");

/**
 * The last step only looks at the goal's own claim ("Check latest release version", for "check it says the
 * latest release is Python 2.7"), did nothing, and ended NOT SURE: the actor said stuck because the page
 * says otherwise, or its check held before it so it proved nothing. Every step before it passed. Then the
 * goal judge may look at the end page, and only its "fails" counts (the goal's FAIL, with its evidence).
 * Never a step that did or tried anything, or whose stuck message says it couldn't get at the page. Pure.
 */
export function unsureLookOnClaim(goal: string, steps: readonly Pick<StepResult, "verdict" | "title" | "intent" | "actions" | "reason">[]): { k: number; claim: string; quoteNeeded?: true } | undefined {
  const claim = verifyClause(goal);
  const k = steps.length - 1;
  const last = steps[k];
  // A step folded from a press and a look (foldLooks: "Open Downloads, then check the latest release"): its look
  // part is a look step of its own for this rule, whatever the press before it in the same step did.
  const folded = last ? foldedLook(last) : undefined;
  const s = last && folded ? { ...last, ...folded, actions: [] } : last;
  if (!claim || !s || s.verdict !== "not_sure" || !steps.slice(0, k).every((t) => t.verdict === "passed")) return undefined;
  if (s.actions.length) return pressedThenSawOtherwise(claim, k, s);
  const reason = s.reason ?? "";
  const stuck = STUCK_START.exec(reason);
  if (!stuck && !/^nothing was done in this step, and its check\b/.test(reason)) return undefined;
  if (stuck && COULD_NOT_LOOK.test(reason.slice(stuck[0].length).split(/; (?:its check|the step wasn't finished)\b/)[0]!)) return undefined;
  if (!LOOK_TITLE.test(s.title.trim()) && !looksOnly(s.title, s.intent)) return undefined;
  const words = `${s.title} ${s.intent}`;
  return claimKeys(claim).some((w) => keyIn(w, words)) ? { k, claim } : undefined;
}

/**
 * unsureLookOnClaim's sibling: the last step pressed something on the way to the claim (opened a row's
 * details), every one of its actions worked, every step before it passed, and it ended stuck, NOT SURE (but
 * not because, in the actor's own words, it couldn't get at the page). How the actor words what it saw
 * doesn't matter: the goal judge may look at the end page, and only its "fails" that quotes the page's own
 * words counts (quoteNeeded), as the goal's FAIL. Pure.
 */
function pressedThenSawOtherwise(claim: string, k: number, s: Pick<StepResult, "title" | "intent" | "actions" | "reason">): { k: number; claim: string; quoteNeeded: true } | undefined {
  if (s.actions.some((a) => a.error || a.blocked)) return undefined;
  const stuck = STUCK_START.exec(s.reason ?? "");
  if (!stuck) return undefined;
  const said = (s.reason ?? "").slice(stuck[0].length).split(/; (?:its check|the step wasn't finished)\b/)[0]!;
  if (COULD_NOT_LOOK.test(said)) return undefined;
  const words = `${s.title} ${s.intent}`;
  return claimKeys(claim).some((w) => keyIn(w, words)) ? { k, claim, quoteNeeded: true } : undefined;
}

/**
 * A step that only looks (looksOnly), or a look folded onto the doing before it (foldedLook) whose doing was
 * done (`didSome`: at least one action of the step worked). Pure.
 */
export function lookStep(s: Pick<StepResult, "title" | "intent">, didSome: boolean): boolean {
  if (looksOnly(s.title, s.intent)) return true;
  const look = foldedLook(s);
  return Boolean(look && didSome && looksOnly(look.title, look.intent));
}

/** The look part of a step folded from two (foldLooks writes "<title>, then <look>" and "<intent> Then: <look's intent>"), or nothing. Pure. */
export function foldedLook(s: Pick<StepResult, "title" | "intent">): { title: string; intent: string } | undefined {
  const t = /,\s+then\s+(.+)$/i.exec(s.title.trim());
  const i = /\sThen:\s+(.+)$/.exec(s.intent.trim());
  return t && i ? { title: t[1]!, intent: i[1]! } : undefined;
}

/**
 * How many more times a step that asks for one thing done n times ("click Add Element three times") must do
 * it: n less the times it did that one action (the same type on the same control: its data-testid or link
 * address when it has one, else its role and its name without digits, so "Like 12" and "Like 13" are one
 * control). Nothing when it asks for no repeats, did them all, or can't be told: two controls of one role
 * whose names differ ("Star" then "Unstar" may be one control that renamed itself), so it never blocks the
 * early end or asks for one more press on a guess. Pure.
 */
export function repeatsLeft(asked: number | undefined, done: readonly CachedAction[]): number | undefined {
  if (!asked) return undefined;
  const counts = new Map<string, number>();
  const perRole = new Map<string, Set<string>>();
  for (const a of done) {
    if (a.type === "wait") continue;
    const t = "target" in a ? a.target : undefined;
    const name = (t?.name ?? "").toLowerCase().replace(/[\d()[\]#,.+-]+/g, " ").replace(/\s+/g, " ").trim();
    const id = t?.testid ? `id:${t.testid}` : t?.href ? `href:${t.href}` : t ? `${t.role}|${name}` : a.type === "press" ? a.key : "";
    const role = `${a.type}|${t?.role ?? ""}`;
    const key = `${role}|${id}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    perRole.set(role, (perRole.get(role) ?? new Set()).add(id));
  }
  if ([...perRole.values()].some((ids) => ids.size > 1)) return undefined;
  const most = Math.max(0, ...counts.values());
  return most < asked ? asked - most : undefined;
}

/**
 * Whether a press would go past the repeats a step asks for: the step asks for one action n times
 * (repeatsAsked), and the AI asks for that same action (its type, on a control of the same role and the same
 * name, digits aside, as repeatsLeft counts it) when it was already done n times. Only a click, double click
 * or long press on an element of the look; nothing when no repeats were asked or it can't be told. Pure.
 */
export function repeatsDone(asked: number | undefined, done: readonly CachedAction[], action: unknown, snap: Pick<Snapshot, "refs">): boolean {
  if (!asked || !action || typeof action !== "object") return false;
  const a = action as { type?: unknown; ref?: unknown };
  if ((a.type !== "click" && a.type !== "dblclick" && a.type !== "long_press") || typeof a.ref !== "string") return false;
  const t = snap.refs.get(a.ref);
  if (!t) return false;
  const bare = (n: string | undefined) => (n ?? "").toLowerCase().replace(/[\d()[\]#,.+-]+/g, " ").replace(/\s+/g, " ").trim();
  const name = bare(t.name);
  if (!name) return false;
  const same = done.filter((d) => d.type === a.type && "target" in d && d.target && d.target.role === t.role && bare(d.target.name) === name).length;
  return same >= asked;
}

/**
 * A goal's "book" that is a thing, not booking: after a word that counts or points at it ("one book",
 * "every book", "the book's page"), it is read as "item", so a bookshop goal ("add one book to the cart")
 * isn't taken as asking to book something. "Book a table", "book now" are left as they are.
 */
export function asNounBook(goal: string): string {
  return goal.replace(/\b(a|an|the|one|two|three|four|five|\d+|every|each|any|this|that|some|first|second|third|last|another|other|different|same|your|my|its|their|cheapest|new)(\s+[\p{L}-]+)?\s+book\b(?!\s+(a|an|the|my|your|now|it|them|one|tickets?|rooms?|tables?|seats?|flights?|appointments?|slots?)\b)/giu, (m) => m.replace(/book$/i, "item"));
}

/**
 * A step that types words (and keeps nothing) may leave its check to the step after it when that step
 * only looks and has a judged check: the judged check is put on a step that only looks, as the judged
 * rule asks, and the judge never takes what the run typed as the site's words (judge.ts judgedOutcome).
 */
export function typedThenLooked(steps: readonly PlannedStep[], i: number): boolean {
  const s = steps[i];
  const next = steps[i + 1];
  if (!s || !next || next.check.kind !== "judged") return false;
  // The look-only step repairPlan made for this step's judged check: the judged check is where the rule
  // wants it, and what this step saves still has to pass every write rule at the end.
  if (next.title === LOOK_STEP.title && next.intent === LOOK_STEP.intent) return true;
  const words = withoutChoices(withoutControlNames(`${s.title} ${s.intent}`));
  const nextWords = `${next.title} ${next.intent}`;
  return TYPES_WORDS.test(words) && !KEEPS.test(words) && !DOES.test(withoutChoices(withoutControlNames(nextWords))) && !TYPES_WORDS.test(nextWords) && !SAVES.test(nextWords);
}

/**
 * Whether a step's words name what the goal asks that may be refused, in another form of the goal's own
 * word: the goal says "book", the step "Confirm the booking"; "delete", "the deleted row". Only a goal
 * word that is refused by itself is taken, its stem at least 4 letters, so a step only counts when it
 * keeps that very thing.
 */
export function namesRefusedOf(goal: string, words: string): boolean {
  const stems = (goal.toLowerCase().match(/\p{L}{4,}/gu) ?? [])
    .filter((w) => refusedName(w))
    .map((w) => ({ st: w.replace(/(ing|ed|es|e|s)$/, ""), e: /e$/.test(w) }))
    .filter((w) => w.st.length >= 4);
  if (!stems.length) return false;
  // Only the word's own inflections ("booking", "deletion", "removal", "cancelled"), never another word
  // that starts the same ("bookmark", "postal"); and only as what the step does: after a verb that carries
  // it out ("Confirm the booking", "Complete the deletion"), never a page or link named after it ("Open the booking page").
  const lower = words.toLowerCase();
  return stems.some(({ st, e }) => {
    const last = st.slice(-1);
    const form = `${st}(?:s|es|e|ed|d|ing|ings|ion|ions|ment|ments|${last}?(?:ed|ing|ation|ations)${e ? "|al|als" : ""})?`;
    return new RegExp(`\\b(?:confirm|complete|make|submit|finish|finali[sz]e|place|carry out|go ahead with|proceed with)\\b(?:\\W+\\p{L}+){0,3}?\\W+${form}\\b`, "u").test(lower);
  });
}

/** The look-only step a judged check is moved to, off a step that types (repairPlan). */
export const LOOK_STEP = { title: "Look at the result", intent: "Only look at the page as the step before left it, and read what it now shows." } as const;

/**
 * A step with no check followed by the tester's own look-only step (LOOK_STEP) with a judged check: the
 * judged check repairPlan moved off it, so that check is this step's, judged on the page it left (the
 * judge is given everything the run typed, judge.ts judgedOutcome). Only that exact step counts. Pure.
 */
export function lookedAfter(steps: readonly PlannedStep[], i: number): boolean {
  const s = steps[i];
  const next = steps[i + 1];
  return Boolean(s && next && s.check.kind === "none" && next.check.kind === "judged" && next.title === LOOK_STEP.title && next.intent === LOOK_STEP.intent);
}

/**
 * A plan the planner was asked twice to mend and still breaks a rule, mended by the tester itself where
 * that can be done honestly, or nothing. Each mend only moves or joins what the planner wrote, or takes
 * out words that only ask something of the judge; no check is made easier and none is made up:
 * - a judged check on a step that types is moved onto a new step after it that only looks;
 * - a claim's clauses that only ask the judge something ("Say it holds.") are taken out;
 * - a doing step with no check is joined onto the step after it (joinUnchecked).
 * The mended plan must then break no rule at all. `mended`: what was done, one line each.
 */
export function repairPlan(steps: readonly PlannedStep[], goal = "", o: Parameters<typeof planProblem>[2] = {}): { steps: PlannedStep[]; mended: string[] } | undefined {
  let plan = steps.map((s) => ({ ...s }));
  const mended: string[] = [];
  let rules = o;
  /** The claims the planner itself wrote (or the tester only cleaned), and the tester's own write claims. */
  const own = new Set(steps.flatMap((s) => (s.check.kind === "judged" ? [s.check.claim] : [])));
  for (let k = 0; k < 8; k++) {
    const problem = planProblem(plan, goal, rules);
    if (!problem) return mended.length ? { steps: plan, mended } : undefined;
    const typing = /^step (\d+) types words and has a judged check\b/.exec(problem);
    const talks = /^step (\d+): a judged check's claim must say what the page shows\b/.exec(problem);
    if (typing) {
      const i = Number(typing[1]) - 1;
      const s = plan[i];
      if (!s || s.check.kind !== "judged") return undefined;
      // At the step limit: the step after it that only looks, with no check of its own, takes the judged check instead.
      const next = plan[i + 1];
      const into = plan.length < DEFAULTS.maxSteps ? 0 : next && next.check.kind === "none" && looksOnly(next.title, next.intent) ? 1 : -1;
      if (into < 0) return undefined;
      plan = [...plan.slice(0, i), { ...s, check: { kind: "none" } }, { title: LOOK_STEP.title, intent: LOOK_STEP.intent, check: s.check }, ...plan.slice(i + 1 + into)];
      mended.push(`step ${i + 1}'s judged check was moved onto a step after it that only looks`);
    } else if (talks) {
      const i = Number(talks[1]) - 1;
      const s = plan[i];
      const claim = s?.check.kind === "judged" ? cleanClaim(s.check.claim) : undefined;
      if (!s || !claim) return undefined;
      own.add(claim);
      plan = plan.map((t, j) => (j === i ? { ...t, check: { kind: "judged", claim } } : t));
      mended.push(`step ${i + 1}'s claim had words asking the judge something taken out`);
    } else if (/^step \d+ does less than the goal\b/.test(problem)) {
      const i = Number(/^step (\d+)/.exec(problem)![1]) - 1;
      const looked = unsoftenedLook(plan, i, goal);
      const before = looked ? undefined : unsoftenedBefore(plan, i, goal);
      if (!looked && !before) return undefined;
      plan = plan.map((t, j) => (j === i ? (looked ?? before)! : t));
      mended.push(looked ? `step ${i + 1} only looks, so its words about not pressing were taken out (another step does what the goal asks)` : `step ${i + 1}'s words about not pressing yet were taken out (a later step does what they held back)`);
    } else if (/fills in or submits something, so it needs a real check\b|has no check, so step \d+ must have one/.test(problem)) {
      const joined = joinUnchecked(plan) ?? joinUncheckedRun(plan);
      if (joined) {
        plan = joined;
        mended.push("a step with no check was joined onto the next one");
      } else {
        // Nothing after it to join: a step that sends something gets the judged check the rule asks for,
        // about what the page shows after it (writeChecked); an AI judge alone never passes a write.
        const n = Number((/so step (\d+) must have one/.exec(problem) ?? /^step (\d+)/.exec(problem))![1]) - 1;
        const claimed = writeChecked(plan, n);
        if (!claimed) return undefined;
        own.add((claimed[n]!.check as Extract<Check, { kind: "judged" }>).claim);
        plan = claimed;
        mended.push(`step ${n + 1} sends something and had no check: it was given a judged check that the page shows it worked`);
      }
    } else if (problem.includes(PART_NAME)) {
      // The planner, asked again, still checks part of a name the goal gives: the whole name, as the goal writes it.
      const part = partNameCheck(plan, goal);
      plan = wholeNameChecks(plan, goal);
      if (part) mended.push(`step ${part.i + 1}'s check of "${part.part}", part of a name the goal gives, checks the whole name "${part.name}" instead`);
    } else if (problem.startsWith(WHOLE_LIST_UNJUDGED)) {
      // The planner, asked again, still checks a comparing or ranking claim only by an item's name: the claim, as the
      // goal says it, is judged on the tester's look step after the plan, every planned check kept.
      const judged = judgedWholeList(plan, goal);
      if (!judged) return undefined;
      for (const s of judged.slice(plan.length)) own.add((s.check as Extract<Check, { kind: "judged" }>).claim);
      plan = judged;
      mended.push("the goal's claim compares or ranks, which a name check never measures, so it is judged by AI on a step that only looks");
    } else if (problem === "the last step must have a real check" && plan.length > 1) {
      // The last step only looks and has no check, and the step before has a judged check: that check
      // is moved onto the tester's look step in its place (looking changes nothing, so it is judged on the same page).
      const i = plan.length - 2;
      const s = plan[i]!;
      const last = plan[i + 1]!;
      if (s.check.kind !== "judged" || last.check.kind !== "none" || !looksOnly(last.title, last.intent)) return undefined;
      plan = [...plan.slice(0, i), { ...s, check: { kind: "none" } }, { title: LOOK_STEP.title, intent: LOOK_STEP.intent, check: s.check }];
      mended.push(`step ${i + 1}'s judged check was moved onto the last step, which only looks`);
    } else if (/^the last step's check \((?:url_contains|title_contains) /.test(problem) && !rules.measuredOnly) {
      // The last check only says which page is open and the goal asks what it shows: the goal's own claim is
      // judged on the last step that only looks, or on the tester's look step after it.
      const looked = judgedLastLook(plan, goal);
      if (!looked) return undefined;
      own.add((looked.at(-1)!.check as Extract<Check, { kind: "judged" }>).claim);
      plan = looked;
      mended.push("the last step's check only said which page was open, so the goal's claim is judged by AI on the page instead");
    } else if (isMeasurableJudged(problem) && !rules.judgedWhereMeasurable && plan.every((s) => s.check.kind !== "judged" || own.has(s.check.claim))) {
      // The planner, asked twice, still judges a step the goal could measure: kept and judged by AI, as
      // planChecked keeps such a plan (every rule about a judged pass still holds). Only the planner's own
      // claims (or the tester's write claims) are looked past; nothing else is.
      rules = { ...rules, judgedWhereMeasurable: true };
      mended.push("a check the goal could measure is judged by AI instead");
    } else if (/^step \d+'s download check asks for a file\b/.test(problem)) {
      // The planner, asked again, still gets a file the goal never asked for: the control the goal names is
      // checked as shown (its role and the goal's own words, on an element of that role) and not pressed. A goal
      // that names no such control, or says more of it than that it shows: nothing is mended (lookAtNamedDownload).
      const i = Number(/^step (\d+)/.exec(problem)![1]) - 1;
      const looked = plan[i] && lookAtNamedDownload(plan[i]!, goal);
      if (!looked) return undefined;
      plan = plan.map((t, j) => (j === i ? looked : t));
      mended.push(`step ${i + 1} would have downloaded a file the goal never asked for: the control it names is checked as shown instead, and not pressed`);
    } else if (/^step \d+'s check names ".*?" on a \w+, which any dropdown showing/.test(problem)) {
      // A choice checked by naming its value: aimed at the dropdown the step names (what that control holds).
      const aimed = plan.map((s) => aimAtNamedControl(s, goal, rules.dropdowns));
      if (aimed.every((s, j) => s.check === plan[j]!.check)) return undefined;
      plan = aimed;
      mended.push("a check that named the chosen value now reads what the named dropdown holds");
    } else return undefined;
  }
  return undefined;
}

/**
 * A plan whose last check is only the address or title while the goal asks what the page shows
 * (addressOnlyCheck), mended: the goal's own claim, as it says it ("the page shows a weather forecast for
 * Manchester"), becomes a judged check on the last step when it only looks, or on the tester's look step
 * (LOOK_STEP) after it. Nothing when the claim isn't a plain one or there is no room for a step. Pure.
 */
export function judgedLastLook(steps: readonly PlannedStep[], goal: string): PlannedStep[] | undefined {
  const last = steps.at(-1);
  if (!last || (last.check.kind !== "url_contains" && last.check.kind !== "title_contains")) return undefined;
  const said = verifyClause(goal);
  const bare = said?.replace(/^\s*(?:check|checks|checking|verify|verifies|confirm|confirms|make sure|ensure|ensures|assert)\s+(?:that\s+|whether\s+|if\s+)?/i, "").trim();
  const raw = bare && withSubject(bare, goal);
  const claim = raw && (cleanClaim(raw) ?? raw);
  if (!claim || claimProblem(claim)) return undefined;
  const check: Check = { kind: "judged", claim };
  if (looksOnly(last.title, last.intent)) return [...steps.slice(0, -1), { ...last, check }];
  if (steps.length >= DEFAULTS.maxSteps) return undefined;
  return [...steps, { title: LOOK_STEP.title, intent: LOOK_STEP.intent, check }];
}

/**
 * A claim's subject that only points at something ("it is listed", "they are shown", "its license is MIT"):
 * the only step claim whose judge is told the goal (for what "it" means). Every other step judge sees the claim alone.
 */
const PRONOUN_SUBJECT = /^(?:it's|its|it|this|that|they|their|them|both|these|those|he|she|his|her)\b/i;
/**
 * A predicate that only says the thing is there ("is listed", "is in the results", "appears", "is added to
 * the cart"): the one kind where "it" can be read as the goal's named thing. Any other ("shows a total",
 * "says Welcome back", "costs £5", "its total is £12") may be about the page, the cart or the view.
 */
const PRESENCE_PREDICATE = /^\s*(?:(?:is|are|was|has been|have been)\s+)?(?:(?:not|no longer|still|now|also)\s+)?(?:listed|shown|visible|displayed|present|added|included|there|in\s+the\s+\S+|on\s+the\s+(?:page|list|screen)|appears?|exists?|shows?\s+up|turns?\s+up)\b(?:\s+(?:in|on|to|into|at)\s+(?:the|your|my)\s+[\p{L}\p{N} -]{1,30})?\s*[.!]?\s*$/iu;
/**
 * A claim whose subject only points at something, given the one thing the goal names instead ("it is
 * listed" for "Search for Dune and check it is listed": "Dune is listed"). Only when the claim says that
 * thing is there (PRESENCE_PREDICATE); "it shows a total of £12" or "its total is £12" may mean the cart.
 * Nothing when the goal names no one thing, or the subject points at several ("they", "both"): a judge
 * would hold it on anything listed. Pure.
 */
export function withSubject(claim: string, goal: string): string | undefined {
  const m = PRONOUN_SUBJECT.exec(claim);
  if (!m) return claim;
  const word = m[0].toLowerCase();
  if (!/^(?:it|it's|this|that)$/.test(word)) return undefined;
  const rest = claim.slice(m[0].length);
  if (!PRESENCE_PREDICATE.test(rest)) return undefined;
  const quoted = goalQuotes(goal);
  const names = [...new Set([...goal.matchAll(NAMED_WORDS)].map((x) => x[1]!))].filter((n) => !claim.includes(n));
  const one = quoted.length === 1 ? `"${quoted[0]}"` : !quoted.length && names.length === 1 ? names[0] : undefined;
  if (!one) return undefined;
  return word === "it's" ? `${one} is${rest}` : `${one}${rest}`;
}

/**
 * The judged claim a step that sends something is given when it has no check and nothing after it has
 * one (repairPlan): built from the step's own intent, with every quoted or {named} value left out, so
 * the goal's typed values are never what it asks to see. A plain claim about the page after the step.
 */
export function writeClaim(s: Pick<PlannedStep, "title" | "intent">): string {
  const did = s.intent.replace(/["“”][^"“”]*["“”]|‘[^‘’]*’|\{[^{}]*\}/g, "…").replace(/\s+/g, " ").trim().replace(/[.;,:\s]+$/, "");
  const plain = "The page shows this step's form was sent and it worked (a confirmation, the new entry, or the page it leads to), and no error message";
  const built = `After this step (${clip(did, 90)}), the page shows it worked: a confirmation, the new entry, or the page it leads to, and no error message`;
  return did && !claimProblem(built) ? built : plain;
}

/** Words that send or keep something themselves (not "add bold", "add to cart"): writeChecked. */
const SENDS = /\b(submit|save|send|sign[ -]?in|log[ -]?in|create|upload|post|publish|register|place (?:the |an? |your )?order|check ?out)\b/i;
/**
 * repairPlan: a step with no check that sends something (a form submitted, a save: needsOf submit),
 * given writeClaim as its judged check, or nothing. Only a write: the end-of-run proof then holds
 * it, and a write passed by an AI judge alone is NOT SURE, so this never adds a pass by itself. Pure.
 */
export function writeChecked(steps: readonly PlannedStep[], i: number): PlannedStep[] | undefined {
  const s = steps[i];
  if (!s || s.check.kind !== "none" || !needsOf(s).submit || !SENDS.test(`${s.title} ${s.intent}`)) return undefined;
  return steps.map((t, j) => (j === i ? { ...t, check: { kind: "judged", claim: writeClaim(t) } } : t));
}

/** The softening words of a step and what follows them up to the next clause ("without clicking anything"). */
const SOFTENED_CLAUSE = new RegExp(`[,;]?\\s*(?:and\\s+|but\\s+)?(?:${SOFTENED.source})[^,.;]*?(?=\\s+(?:and|then)\\b|[,.;]|$)`, "gi");
/** The verbs a softened step holds back, by family: a step elsewhere in the plan must do one of them. */
const HELD_BACK: readonly (readonly [RegExp, RegExp])[] = [
  [/\b(click|press|tap)/i, /\b(click|press|tap|hit)/i],
  [/\bsend/i, /\bsend/i],
  [/\bsubmit/i, /\bsubmit/i],
  [/\bsav/i, /\bsave/i],
  [/\bdelet/i, /\b(delete|remove)/i],
  [/\bpay/i, /\bpay/i],
  [/\bconfirm/i, /\bconfirm/i],
];
/** A title that says to do something itself (not only look). */
const TITLE_DOES = /\b(press|click|tap|submit|send|save|pay|delete|remove|buy|order|place|enter|type|fill|add|create|open|go|choose|select|pick)\b/i;

/**
 * repairPlan: a step refused as doing less than the goal (softensGoal) that only looks once its words
 * about not pressing are taken out ("Look at the keypad's display without clicking anything, and confirm
 * it shows the code"): looking never presses anything, so those words take nothing away from the plan,
 * as long as another step of it does what they hold back (a step that clicks, sends, saves…). The step
 * with those words taken out, or nothing: a step that does something, one that still softens, or a
 * plan where no other step does the held-back thing ("Look at the Send button without clicking it"
 * as the only mention of sending) is never mended. Pure.
 */
export function unsoftenedLook(steps: readonly PlannedStep[], i: number, goal: string): PlannedStep | undefined {
  const s = steps[i];
  if (!s) return undefined;
  const held = `${s.title} ${s.intent}`.match(new RegExp(SOFTENED.source, "gi")) ?? [];
  if (!held.length) return undefined;
  const strip = (t: string) => t.replace(SOFTENED_CLAUSE, "").replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1").trim();
  const title = strip(s.title);
  const intent = strip(s.intent);
  if (!title || !intent || SOFTENED.test(`${title} ${intent}`) || softensGoal(goal, `${title} ${intent}`)) return undefined;
  if (!(looksOnly(title, intent) || (looksOnly("", intent) && !TITLE_DOES.test(title)))) return undefined;
  const others = steps.filter((_, j) => j !== i).map((t) => `${t.title} ${t.intent}`);
  for (const h of held) {
    const family = HELD_BACK.find(([verb]) => verb.test(h));
    const doneElsewhere = family ? others.some((w) => family[1].test(w)) : others.some((w, k) => !looksOnly(steps.filter((_, j) => j !== i)[k]!.title, w));
    if (!doneElsewhere) return undefined;
  }
  return { ...s, title, intent };
}

/** Words of a held-back clause that name nothing in particular ("without clicking anything"). */
const VAGUE = new Set(["the", "a", "an", "any", "anything", "it", "them", "yet", "button", "key", "control", "actually", "just", "or", "and", "this", "that", "on", "in", "of", "to"]);

/**
 * repairPlan: a step that does something, refused as doing less than the goal only for words that hold
 * back a press for later ("Enter the code without pressing OK", and a later step presses OK): the words
 * are taken out, since the plan still does what they held back. Each held-back verb must be done by a
 * LATER step that does not soften itself, and when the words name what is held back ("OK", "the Send
 * button"), that later step must name it too. Nothing otherwise: a plan whose only mention of sending is
 * "Type hello without sending it" is never mended. Pure.
 */
export function unsoftenedBefore(steps: readonly PlannedStep[], i: number, goal: string): PlannedStep | undefined {
  const s = steps[i];
  if (!s) return undefined;
  const clauses = `${s.title} ${s.intent}`.match(SOFTENED_CLAUSE) ?? [];
  const held = `${s.title} ${s.intent}`.match(new RegExp(SOFTENED.source, "gi")) ?? [];
  if (!held.length || !clauses.length) return undefined;
  const strip = (t: string) => t.replace(SOFTENED_CLAUSE, "").replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1").trim();
  const title = strip(s.title);
  const intent = strip(s.intent);
  if (!title || !intent || SOFTENED.test(`${title} ${intent}`) || softensGoal(goal, `${title} ${intent}`)) return undefined;
  const later = steps.slice(i + 1).map((t) => `${t.title} ${t.intent}`).filter((w) => !SOFTENED.test(w));
  for (const c of clauses) {
    const family = HELD_BACK.find(([verb]) => verb.test(c));
    if (!family) return undefined;
    const named = (c.replace(new RegExp(SOFTENED.source, "i"), " ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !VAGUE.has(w));
    const done = later.some((w) => family[1].test(w) && (!named.length || named.some((n) => new RegExp(`\\b${n.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&")}\\b`, "i").test(w))));
    if (!done) return undefined;
  }
  return { ...s, title, intent };
}

/**
 * repairPlan: a doing step with no check, followed by steps with no check either and then one with a
 * check ("Reset all expenses", "Seed 2 expenses", "Reload the page", checked by its total): the whole
 * run of them joined into one step that does them all, with that last step's check. At most 4 steps
 * joined; nothing when there is none to join (joinUnchecked takes the plain case of two). Pure.
 */
export function joinUncheckedRun(steps: readonly PlannedStep[]): PlannedStep[] | undefined {
  const out: PlannedStep[] = [];
  let joined = false;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    const k = steps.findIndex((t, j) => j > i && t.check.kind !== "none");
    if (s.check.kind === "none" && k > i + 1 && k - i <= 3 && DOES.test(withoutChoices(withoutControlNames(`${s.title} ${s.intent}`)))) {
      const run = steps.slice(i, k + 1);
      const last = steps[k]!;
      out.push({ ...last, title: run.map((t, j) => (j ? `${t.title.charAt(0).toLowerCase()}${t.title.slice(1)}` : t.title)).join(", then "), intent: run.map((t, j) => `${j ? "Then: " : ""}${t.intent.trim().replace(/[.;,]?$/, ".")}`).join(" ") });
      i = k;
      joined = true;
    } else out.push(s);
  }
  return joined ? out : undefined;
}

/**
 * A step whose check waits for a control to show ("a button named Confirm is visible") that pressed that
 * very control itself ("Confirm ship"): it went past its check, which can't hold any more. The name of
 * the control pressed, when the next step has a measured check (the page after it is what that shows),
 * or nothing. Only a name of 3 letters or more, the whole of one word-run in the other. Pure.
 */
export function wentPastCheck(check: Check, next: Check, pressed: readonly Pick<Target, "name" | "text">[]): string | undefined {
  if (check.kind !== "element_visible" || !EARLY_CHECKS.has(next.kind)) return undefined;
  const want = check.name.replace(/\s+/g, " ").trim().toLowerCase();
  if (want.length < 3) return undefined;
  const words = (t: string) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const hit = pressed.find((p) => [p.name, p.text].some((n) => n && n.trim().length >= 3 && (words(n).includes(words(want)) || words(want).includes(words(n)))));
  return hit ? (hit.name || hit.text || "").trim() : undefined;
}

/**
 * A text check whose words are, whole word for word, in the name of a control this step pressed ("Pro plan"
 * checked after pressing "Confirm Pro plan"): the check waited for the step's own control's words, which
 * a flow takes away with that very press (the screen it was on is replaced). Such a check not holding
 * shows nothing went wrong: the pressed name, or nothing. Never a pass by itself. Pure.
 */
export function checkWasPressedName(check: Check, pressed: readonly Pick<Target, "name" | "text">[]): string | undefined {
  if (check.kind !== "text_visible") return undefined;
  const words = (t: string) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}$€£%.,]+/gu, " ").trim()} `;
  const want = words(check.text);
  if (want.trim().length < 3) return undefined;
  const hit = pressed.find((p) => [p.name, p.text].some((n) => n && words(n).includes(want)));
  return hit ? (hit.name || hit.text || "").trim() : undefined;
}

/** Runs in the page: a text box, text area or editable area (open shadow roots too) holds these words. Self-contained. */
export function typedWordsInBox(words: string): boolean {
  const want = words.replace(/\s+/g, " ").trim().toLowerCase();
  if (!want) return false;
  const roots: (Document | ShadowRoot)[] = [document];
  for (let k = 0; k < roots.length && k < 50; k++) for (const el of Array.from(roots[k]!.querySelectorAll("*"))) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const root of roots) {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('input, textarea, [contenteditable]:not([contenteditable="false"])'))) {
      const said = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.innerText;
      if ((said ?? "").replace(/\s+/g, " ").trim().toLowerCase().includes(want)) return true;
    }
  }
  return false;
}

/** A goal about where a link goes: its address check is the goal's own, never a guess to measure another way. */
const ASKS_WHERE = /\b(url|address|redirect(s|ed)?|lands? on|goes to|leads to|takes (you|me) to|ends? up (on|at))\b|\/[\w-]/i;

/**
 * An address check's words that come only from the name of a link the step pressed ("doc", from the
 * "Documentation" link): that link, or nothing. Never when the goal is about where a link goes (an
 * address, "goes to", "redirects"), or when the words are in a quoted part of the goal: those are the
 * goal's own check. Pure.
 */
export function addressFromLinkName(text: string, goal: string, pressed: readonly Pick<Target, "role" | "name" | "text" | "href">[]): Pick<Target, "role" | "name" | "text" | "href"> | undefined {
  const t = text.replace(/\s+/g, " ").trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  if (t.length < 2 || ASKS_WHERE.test(goal)) return undefined;
  const quoted = goal.match(/["“”'‘’][^"“”'‘’]{1,80}["“”'‘’]/g) ?? [];
  if (quoted.some((q) => q.toLowerCase().includes(t) && /[/.]/.test(q))) return undefined;
  return [...pressed].reverse().find((p) => p.role === "link" && `${p.name ?? ""} ${p.text ?? ""}`.toLowerCase().includes(t) && !(p.href ?? "").toLowerCase().includes(t));
}

/** The address now is where the pressed link says it goes, when its address was kept; any address when it wasn't. Pure. */
export function linkLedThere(link: Pick<Target, "href">, now: string): boolean {
  if (!link.href) return true;
  try {
    const want = new URL(link.href, now);
    const got = new URL(now);
    return want.pathname.replace(/\/+$/, "") === got.pathname.replace(/\/+$/, "") && (!want.host || want.host === got.host);
  } catch {
    return false;
  }
}

/** Said on an action the local-shop rule let through (act.ts localShopAllows). */
export function localShopNote(url: string): string {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* the address as it is */
  }
  return `pressed on ${host}, a local address where nothing real can be bought: buy and order presses are allowed only there`;
}

/** Said on an action the local-address rule for the other stops let through (act.ts localAskAllows). */
export function localAskNote(url: string): string {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* the address as it is */
  }
  return `pressed on ${host}, a local test address, because the goal asks for it: allowed only on a local address`;
}

/** The checks measured after every action, so a step that already passed needs no "done" asked of the AI. */
export const EARLY_CHECKS: ReadonlySet<Check["kind"]> = new Set(["text_visible", "url_contains", "element_visible", "element_state", "field_value", "title_contains"]);

/**
 * The next queued action, when it may be done without asking: nothing came up since (`hold`), the
 * page is still the one it was asked on (only a "done" outlives going elsewhere: the browser measures
 * it), and its element is in this look. Otherwise nothing, and the queue is dropped.
 */
export function queuedNext(queue: readonly Action[], askedAt: string, snap: Pick<Snapshot, "refs" | "url">, hold: boolean, asked: { refs?: Snapshot["refs"]; measured?: boolean } = {}): Action | undefined {
  const first = queue[0];
  if (!first || hold) return undefined;
  // A "done" given before the AI saw what the actions did is only taken when the browser measures it.
  if (first.type === "done" && asked.measured === false) return undefined;
  if (snap.url !== askedAt && first.type !== "done") return undefined;
  if (first.type === "stuck") return undefined;
  // A point press is never done from the queue: its point is in a picture of the screen before the
  // actions ahead of it changed it.
  if (first.type === "click_at") return undefined;
  const asRef = "ref" in first ? first.ref : undefined;
  // Its element drawn again since (a form redrawn on the last key): the one with the same role and
  // name in this look, when it was the only one then and is the only one now.
  const redrawnRef = asRef && !snap.refs.has(asRef) ? sameIn(asked.refs?.get(asRef), snap.refs) : undefined;
  const next = redrawnRef ? ({ ...first, ref: redrawnRef } as Action) : first;
  if (actionProblem(next, snap)) return undefined;
  // The same number on a page that reloaded at the same address may be another element: its role and name must be the same.
  const was = asRef ? asked.refs?.get(asRef) : undefined;
  const now = "ref" in next && next.ref ? snap.refs.get(next.ref) : undefined;
  if (was && now && (was.role !== now.role || was.name !== now.name)) return undefined;
  return next;
}

/** The number now of an element named in an earlier look, by its role and name, when it was and is the only one with them, with the same around it. */
export function sameIn(was: SnapTarget | undefined, refs: Snapshot["refs"]): string | undefined {
  if (!was || was.same !== 1 || !was.name.trim() || was.frame || !was.around) return undefined;
  const now = [...refs.values()].filter((t) => t.role === was.role && t.name === was.name && !t.frame);
  // The same around it too: "Approve" drawn in another record's row is another button.
  return now.length === 1 && now[0]!.same === 1 && now[0]!.around === was.around ? now[0]!.ref : undefined;
}

/** A step whose words say to empty a field ("clear the Full name", "leave the email blank"): a fill with "" is how. */
export function clearsField(words: string): boolean {
  return /\b(?:clear(?:s|ed|ing)?|empt(?:y|ies|ied|ying)|blank|erase[sd]?|wipe[sd]?|delete the (?:text|contents?|value)|remove the (?:text|contents?|value))\b/i.test(words);
}

/** Why an action the AI gave can't be used on this snapshot, or nothing. `clears`: the step says to empty a field, so fill takes "". */
export function actionProblem(action: unknown, snap: Pick<Snapshot, "refs">, clears = false): string | undefined {
  const a = action as Record<string, unknown> | null;
  if (!a || typeof a !== "object" || !(ACTION_TYPES as readonly string[]).includes(String(a.type))) return `the action must be one of ${ACTION_TYPES.join(", ")}`;
  const pointer = (POINTER_VERBS as readonly string[]).includes(String(a.type));
  // A hover by the words a menu's name shows, when it has no number: found on the page as it acts (act.ts).
  if (hoverWords(a, snap.refs)) return undefined;
  if (pointer || a.type === "fill" || a.type === "select" || (a.type === "scroll" && typeof a.ref === "string" && a.ref)) {
    if (typeof a.ref !== "string" || !snap.refs.has(a.ref)) return `"${String(a.ref ?? "")}" isn't an element on the page now: use a number from the latest snapshot, like e12`;
    if (a.type === "scroll") return undefined;
    if (!pointer && (typeof a.value !== "string" || !a.value) && !(clears && a.type === "fill" && a.value === "")) return `${a.type} needs a value${a.type === "fill" ? " (a field is emptied with value \"\" only when the step says to clear it)" : ""}`;
    if (!pointer && snap.refs.get(a.ref)?.role === "item") return `${a.ref} is an item, a row of words: an item can only be clicked or hovered over`;
    if (!pointer && snap.refs.get(a.ref)?.role === "box") return `${a.ref} is a box, a drawn area with no words: it can only be clicked, right-clicked, double-clicked or hovered over`;
  }
  // Keys held for a click, and how long a long press holds.
  if (a.mods !== undefined && (!(a.type === "click" || a.type === "dblclick" || a.type === "rightclick") || !Array.isArray(a.mods) || !a.mods.length || modifiersFrom(a.mods)?.length !== a.mods.length)) return `keys are held only for click, dblclick or rightclick, as key: ${MODIFIERS.join(", ")}, or several joined with + (Control+Shift)`;
  if (a.type === "long_press" && a.ms !== undefined && (typeof a.ms !== "number" || !Number.isFinite(a.ms) || a.ms < 0 || a.ms > LONG_PRESS_MAX_MS)) return `long_press holds for ms, at most ${LONG_PRESS_MAX_MS} (0 for the usual ${LONG_PRESS_MS})`;
  if (a.type === "type" && (typeof a.value !== "string" || !a.value)) return "type needs a value: the words to type into what has focus";
  if (a.type === "press" && (typeof a.key !== "string" || !a.key)) return "press needs a key";
  if (a.type === "navigate" && (typeof a.url !== "string" || !a.url)) return "navigate needs a url";
  if (a.type === "scroll_to" && (typeof a.text !== "string" || !a.text.trim())) return "scroll_to needs text: words the page shows";
  if (a.type === "scroll_to" && typeof a.ref === "string" && a.ref && !snap.refs.has(a.ref)) return `"${a.ref}" isn't an element on the page now: give scroll_to the number of an element in the list to scroll, or no ref for the page`;
  // The widget verbs.
  if ((WIDGET_VERBS as readonly string[]).includes(String(a.type))) {
    const byText = a.type === "drag" && !a.ref && typeof a.text === "string" && a.text.trim();
    if (!byText && (typeof a.ref !== "string" || !snap.refs.has(a.ref))) return `"${String(a.ref ?? "")}" isn't an element on the page now: use a number from the latest snapshot, like e12${a.type === "drag" ? ", or no ref and its words in text" : ""}`;
    if (a.type === "drag" && (typeof a.to !== "string" || !a.to.trim() || (/^e\d+$/.test(a.to.trim()) && !snap.refs.has(a.to.trim())))) return `drag needs "to": the number of the element to drop it on, or the words of where it goes (a column's name)`;
    if ((a.type === "slide" || a.type === "drag_at" || a.type === "upload") && (typeof a.value !== "string" || !a.value.trim())) return a.type === "slide" ? "slide needs a value: the number to set it to" : a.type === "drag_at" ? "drag_at needs a value: \"x,y\", the pixels to drag it by" : "upload needs a value: csv, json, png, pdf or txt (a built-in test file), auto, a project file the goal names (@expenses.csv), or a file path the goal gives";
  }
  if (a.type === "switch_tab" && (typeof a.value !== "string" || !/^\s*\d{1,2}\s*$/.test(a.value))) return "switch_tab needs a value: the tab's number, like 1";
  if (a.type === "click_at" && (typeof a.x !== "number" || typeof a.y !== "number" || !Number.isFinite(a.x) || !Number.isFinite(a.y))) return "click_at needs x and y: a point in the picture";
  if (a.type === "click_at" && (typeof a.what !== "string" || !a.what.trim())) return "click_at needs what: the words drawn at that point (or what the picture shows there), as you see them";
  return undefined;
}

/** A press kind a step asks for (pressKindAsked). */
export type PressKind = "right" | "double" | "hover";

/** The press kind one action makes: a right-click, a double-click or a hover, by number or at a point; nothing for any other. Pure. */
export function pressKindOf(a: Action | CachedAction): PressKind | undefined {
  const press = a.type === "click_at" ? (a as { press?: unknown }).press : undefined;
  if (a.type === "rightclick" || press === "right") return "right";
  if (a.type === "dblclick" || press === "double") return "double";
  if (a.type === "hover" || press === "hover") return "hover";
  return undefined;
}

/** The press kinds these done actions made: a right-click, a double-click, a hover (by number or at a point). Pure. */
export function pressKindsDone(done: readonly Pick<CachedAction, "type">[]): Set<PressKind> {
  const out = new Set<PressKind>();
  for (const a of done) {
    const kind = pressKindOf(a as CachedAction);
    if (kind) out.add(kind);
  }
  return out;
}

/**
 * Whether the step's asked press (a right-click, a double-click, a hover) was never done though it was tried: every
 * try of it in the step was refused or didn't work (`missed`, counted by the run: a refused or failed press of that
 * kind, or a press of another kind said back), and none of the step's done actions is of that kind. Then the step's
 * check not holding says nothing about the site: NOT SURE, never FAIL, whatever the actor's words. A step that did
 * the asked press keeps the check's verdict; one that never tried it (the thing isn't on the page) too. Pure.
 */
export function askedKindUndone(o: { asked: PressKind | undefined; done: readonly CachedAction[]; missed: number }): boolean {
  return Boolean(o.asked) && o.missed > 0 && !pressKindsDone(o.done).has(o.asked!);
}

/**
 * Whether a failed try of the asked press counts as one the tester couldn't do (askedKindUndone), rather than
 * the thing not being on the page. An error that only says nothing was found ("stale": no such words, the
 * element gone) counts only when the look did show it under those words (a picture named "User Avatar" that
 * a hover by words can't reach): a missing "Help" link is the site's FAIL, never the tester's NOT SURE.
 * Covered, hidden, ambiguous and other errors always count. Pure.
 */
export function kindMissCounts(o: { kind?: ErrorKind; words?: string; look: string }): boolean {
  if (o.kind !== "stale") return true;
  const w = norm(o.words ?? "");
  return w.length > 0 && norm(o.look).includes(w);
}

/**
 * Whether the step's own other press was done and worked (a step "hover over Account and click Sign out"
 * that clicked Sign out): its check not holding then says something about the site, whatever happened to
 * the hover. Any done press that isn't of the asked kind (a click, a point click, a key press). Pure.
 */
export function otherPressDone(done: readonly CachedAction[], asked: PressKind): boolean {
  return done.some((d) => /^(click|click_at|dblclick|rightclick|long_press|check|uncheck|select)$/.test(d.type) && pressKindOf(d) !== asked && (d as { press?: unknown }).press !== "hover");
}

const KIND_WORDS: Record<PressKind, string> = { right: "a right-click", double: "a double-click", hover: "a hover" };

/**
 * Why this answer is not the press the step asks for, or nothing: before the asked kind has been done once in
 * the step, a press of another kind is said back, nothing pressed (a left click on a right-click step's box). Once
 * it was done, anything goes (a right-click that opens a menu, then a click on its item). Keys, scrolls, waits and
 * looks are never refused. A step that names another press too (`mixed`: "open the Files page and right-click
 * report.pdf") needs its plain clicks: only a guessed point of the wrong kind is said back. Pure.
 */
export function wrongPress(action: Action, asked: PressKind | undefined, doneKinds: ReadonlySet<PressKind>, mixed = false): string | undefined {
  if (!asked || doneKinds.has(asked)) return undefined;
  if (mixed && action.type !== "click_at") return undefined;
  const a = action as { type: string; ref?: unknown; press?: unknown };
  const ref = typeof a.ref === "string" && a.ref ? a.ref : "{ref}";
  const was = a.type === "click_at" ? (a.press === "right" ? "a right-click at a point" : a.press === "double" ? "a double-click at a point" : a.press === "drag" ? "a drag at a point" : a.press === "hover" ? "a hover at a point" : "a plain click at a point") : a.type === "click" ? "a plain click" : a.type === "dblclick" ? "a double-click" : a.type === "rightclick" ? "a right-click" : a.type === "long_press" ? "a long press" : a.type;
  const use = asked === "right" ? `Use rightclick ${ref}, or rightclick_at {x, y, what} on a point of the picture.` : asked === "double" ? `Use dblclick ${ref}, or dblclick_at {x, y, what} on a point of the picture.` : `Use hover ${ref}, or hover_at {x, y, what} on a point of the picture (it moves the pointer there and presses nothing).`;
  const say = `This step asks for ${KIND_WORDS[asked]}, and that was ${was}. ${use} If it can't be done that way, say stuck.`;
  const point = a.type === "click_at" ? (a.press === undefined ? undefined : String(a.press)) : undefined;
  if (asked === "right") {
    if (a.type === "click" || a.type === "dblclick" || a.type === "long_press") return say;
    if (a.type === "click_at" && point !== "right") return say;
  }
  if (asked === "double") {
    if (a.type === "click" || a.type === "rightclick" || a.type === "long_press") return say;
    if (a.type === "click_at" && point !== "double") return say;
  }
  if (asked === "hover" && (a.type === "click" || a.type === "dblclick" || a.type === "rightclick" || a.type === "long_press" || (a.type === "click_at" && point !== "hover"))) return say;
  return undefined;
}

/** The NOT SURE reason when the actor's answers kept pressing another way than the step asks. Pure. */
export function unusableKind(asked: PressKind): string {
  return `the tester couldn't do the step's ${KIND_WORDS[asked].replace(/^an? /, "")}: the AI kept pressing another way than the step asks, so its check not holding says nothing about the site. Running it again often helps`;
}

/** What the actor is told with the picture that comes after it said stuck: the point verb of the press the step asks for, never a plain click for a right-click step. Pure. */
export function stuckPicturePrompt(asked: PressKind | undefined): string {
  const verb = asked === "right" ? "rightclick_at {x, y, what} right-clicks a point of it" : asked === "double" ? "dblclick_at {x, y, what} double-clicks a point of it" : asked === "hover" ? "hover_at {x, y, what} moves the pointer to a point of it and presses nothing" : "click_at {x, y, what} presses a point of it";
  return `You said stuck. A picture of the screen comes with the page now: if what you need is drawn there (on a canvas, a map, a chart or a picture) with no number in the snapshot, use it (${verb}); if it isn't there either, say stuck again.`;
}

/**
 * Words in the actor's stuck message that blame the tester's own tools (no number for it, no picture), never the
 * page: "has no numbered element", "can't right-click it with a number or a point". Words about the page ("there is
 * no Delete button") never match.
 */
export const CANT_ACT = /\bno numbered (?:element|item|control|target|box|ref)s?\b|\b(?:has|have|had|gets?|got|with|without) no (?:number|ref)\b(?!\s+of\b)|\bno (?:picture|screenshot|image) of the screen\b|\bcan(?:no|')?t (?:right-click|double-click|hover|press|click|tap|target|reach)\b[^.]{0,40}\b(?:with|by) (?:a |its )?(?:number|point|ref)\b/i;

/**
 * Whether the step couldn't do the press it asks for, so its check not holding says nothing about the site: the step
 * asks for a kind of press (a right-click, a double-click, a hover), nothing of that kind was done, and the actor
 * said its tools couldn't (CANT_ACT), or the step ended because its answers kept pressing the wrong way
 * (`guardEnded`). A step that asks for no kind keeps its FAIL: a control the page lacks is the site's. Pure.
 */
export function couldNotAct(o: { asked: PressKind | undefined; done: readonly CachedAction[]; why: string; guardEnded?: boolean }): boolean {
  if (!o.asked || pressKindsDone(o.done).has(o.asked)) return false;
  return Boolean(o.guardEnded) || CANT_ACT.test(o.why);
}

/** How many times a step's AI is asked again on a fresh look after naming a number the look didn't have. */
export const MAX_REF_MISSES = 3;

/** What actionProblem says of a number (or a ref that is no number) the look doesn't have. */
const NOT_ON_PAGE = /isn't an element on the page now/;

/**
 * The NOT SURE reason when the AI's answers couldn't be used: its correction (written for the AI, about
 * snapshot numbers) stays with the AI; the site owner gets a fixed plain reason and what to do. Pure.
 */
export function unusableAnswers(problem: string): string {
  const missed = NOT_ON_PAGE.test(problem) || /number of an element/.test(problem);
  return missed
    ? "the AI's answers couldn't be used: it kept pointing at controls that weren't on the page, so the step couldn't be done. Running it again often helps; if it keeps happening, describe the control in the goal by the words on it (for example \"the Last Name column header\")"
    : "the AI's answers couldn't be used: it kept choosing actions this page couldn't take, so the step couldn't be done. Running it again often helps; if it keeps happening, say more plainly in the goal what to press or type";
}

/**
 * The page's own form of a check's word, when the check is a guess from the goal: one or two words, all
 * in the goal (any form) but not quoted there, and the page (its own words, never a field's value) shows
 * the same word in another form, singular or plural ("Notes" → "Your note"). The page's line, or nothing.
 */
export function guessedWordForm(check: string, goal: string, page: string): string | undefined {
  const words = check.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  if (!words.length || words.length > 2 || check.trim().split(/\s+/).length > 2) return undefined;
  const quoted = [...goal.matchAll(/["“'‘]([^"”'’]{2,})["”'’]/g)].map((m) => m[1]!.toLowerCase()).join(" | ");
  if (quoted.includes(check.trim().toLowerCase())) return undefined;
  const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(ses|xes|ches|shes)$/, (m) => m.slice(0, -2)).replace(/s$/, "");
  const goalStems = new Set((goal.toLowerCase().match(/\p{L}{3,}/gu) ?? []).map(stem));
  if (!words.every((w) => goalStems.has(stem(w)))) return undefined;
  const forms = (w: string) => { const b = stem(w); return [b, `${b}s`, `${b}es`, b.endsWith("y") ? `${b.slice(0, -1)}ies` : ""].filter(Boolean); };
  const re = new RegExp(words.map((w) => `\\b(${forms(w).join("|")})\\b`).join("\\W+"), "i");
  const exact = new RegExp(`\\b${check.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  for (const line of page.split("\n")) {
    const l = line.replace(/^\s*-?\s*(\[[a-z]*\d+\]\s*)?/i, "").trim();
    if (l && re.test(l) && !exact.test(l)) return l.slice(0, 80);
  }
  return undefined;
}

/** Small words a guessed status sentence may have or leave out ("is in done", "is now done"). */
const LINK_WORDS = new Set(["is", "are", "was", "were", "be", "been", "in", "into", "on", "at", "to", "now", "the", "a", "an", "has", "have", "of"]);

/**
 * The page's own line that says a guessed check's sentence in slightly other small words: every word of
 * the check that isn't a small one (LINK_WORDS) stands in the line in the same order, with only small
 * words between them, and no other word ("Design review is in done" → "Design review is done"; never
 * "Design review is not done"). At least two such words, a check of three words or more, never one the
 * goal quotes, never a line the step began with (`before`, the page's text then), never the exact check.
 * The page's line, or nothing. Measured, no AI.
 */
export function nearWording(check: string, goal: string, page: string, before: string): string | undefined {
  const tokens = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const want = tokens(check);
  const content = want.filter((w) => !LINK_WORDS.has(w));
  if (want.length < 3 || content.length < 1) return undefined;
  const squeezeT = (t: string) => tokens(t).join(" ");
  const quoted = [...goal.matchAll(/["“'‘]([^"”'’]{2,})["”'’]/g)].map((m) => squeezeT(m[1]!));
  if (quoted.some((q) => q.includes(want.join(" ")))) return undefined;
  const was = new Set(before.split("\n").map(squeezeT).filter(Boolean));
  for (const raw of page.split("\n")) {
    const line = raw.trim();
    const t = tokens(line);
    if (!t.length || line.length > 200 || was.has(t.join(" ")) || ` ${t.join(" ")} `.includes(` ${want.join(" ")} `)) continue;
    if (content.length === 1) {
      if (oneWordStatus(want, t, goal)) return line.slice(0, 120);
      continue;
    }
    for (let s = 0; s < t.length; s++) {
      if (t[s] !== content[0]) continue;
      let k = 0;
      let e = s;
      for (; e < t.length && k < content.length; e++) {
        if (t[e] === content[k]) k++;
        else if (!LINK_WORDS.has(t[e]!)) break;
      }
      if (k === content.length) return line.slice(0, 120);
    }
  }
  return undefined;
}

/**
 * Why a step's words would be refused (refusedName), unless the step only scrolls to something and looks
 * there (scrollsToLook: "Scroll to the reviews and read each rating and comment"): a look that names a
 * refused thing ("comment") presses nothing. Pure.
 */
export function refusedUnlessLooking(title: string, intent: string, words: string): string | undefined {
  return scrollsToLook(title, intent) ? undefined : refusedName(words);
}

/** A step's end passed by the judge's second opinion on a planned check that failed (not by a measure). Pure. */
export function secondOpinionPass(end: { verdict: string; judged?: { by: string; overruled?: string } } | undefined): boolean {
  return end?.verdict === "passed" && end.judged?.by === "second opinion" && Boolean(end.judged.overruled);
}

/**
 * A guessed status with one word that isn't a small one ("is in done"): the line ends in that word after
 * small words of the check ("Design review is done"), and every other word before them is the goal's
 * (the thing the goal moves). Short lines only (at most 8 words); never "is not done". Pure.
 */
export function oneWordStatus(want: readonly string[], t: readonly string[], goal: string): boolean {
  const content = want.filter((w) => !LINK_WORDS.has(w));
  if (content.length !== 1 || t.length > 8 || t.at(-1) !== content[0]) return false;
  let k = t.length - 2;
  while (k >= 0 && LINK_WORDS.has(t[k]!) && want.includes(t[k]!)) k--;
  if (k === t.length - 2 || k < 0) return false;
  const goalWords = new Set(goal.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return t.slice(0, k + 1).every((w) => goalWords.has(w) || LINK_WORDS.has(w));
}

/**
 * An address check the planner guessed from the name of a link the step opens ("docs" for "open the Docs
 * link"): one word, in the goal or step only as words (never an address, a path or "url"), on a step that
 * says it opens, clicks or follows a link. Where that link really goes isn't known from its name.
 */
export function guessedLinkAddress(text: string, goal: string, stepText: string): boolean {
  const w = text.replace(/^\/+|\/+$/g, "").toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,29}$/.test(w)) return false;
  if (/\b(url|address|path|route|domain)\b|\/[a-z0-9]/i.test(goal)) return false;
  const words: string[] = `${goal} ${stepText}`.toLowerCase().match(/[a-z0-9-]+/g) ?? [];
  if (!words.includes(w)) return false;
  return /\b(open|opens|click|clicks|follow|follows|press|tap|visit)\b/i.test(stepText) && /\blinks?\b/i.test(`${goal} ${stepText}`);
}

const withoutHash = (u: string) => u.replace(/#.*$/, "");
const pathOfUrl = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}`;
  } catch {
    return u;
  }
};

/** Whether a link's name is the one a guessed address word came from ("Documentation" for "docs"). */
export function linkNameFits(name: string, word: string): boolean {
  const w = word.replace(/^\/+|\/+$/g, "").toLowerCase();
  const head = w.slice(0, Math.max(3, w.length - 1));
  return (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).some((n) => n === w || n.startsWith(head));
}

/** A goal that asks to see things listed ("check your orders are listed", "shows the invoices"). */
const LISTED_GOAL = /\b(list(s|ed|ing)?|are (shown|displayed|visible)|shows? (the|all|your|my)|display(s|ed)? (the|all|your|my))\b/i;

/** The number an action named that the look doesn't have (an element's ref), or nothing. */
export function missingRef(action: unknown, snap: Pick<Snapshot, "refs">): string | undefined {
  const a = action as Record<string, unknown> | null;
  if (!a || typeof a !== "object") return undefined;
  for (const k of ["ref", "to"] as const) {
    const r = typeof a[k] === "string" ? (a[k] as string).trim() : "";
    if (/^(f\d+)?e\d+$/.test(r) && !snap.refs.has(r)) return r;
  }
  return undefined;
}

/**
 * What the AI is told when it named a number the look didn't have: the page was looked at again, what that
 * number was in an earlier look (when it was one), and a number from this look to show the shape.
 */
export function refMissProblem(ref: string, was: Pick<SnapTarget, "role" | "name"> | undefined, snap: Pick<Snapshot, "refs">): string {
  const example = [...snap.refs.keys()].find((r) => r !== ref);
  const before = was ? ` It was ${was.role}${was.name ? ` "${clip(was.name, 60)}"` : ""} in an earlier look: the page has drawn it again since, under a new number (or it has gone).` : " Only the [numbers] shown in the look can be used: a line with no number can't be pressed by number.";
  return `${ref ? `"${ref}" isn't an element on the page now.` : "That action needs the number of an element on the page, and gave none."}${before} The page has just been looked at again: use a number from this latest snapshot${example ? `, like ${example}` : ""}. If what you need has no number in it, try another way or say stuck.${ref ? "" : NO_NUMBER_POINT}`;
}

/** Said to an answer that gave no number at all: what is only drawn (a canvas) is pressed at its point. */
export const NO_NUMBER_POINT = " If it is only drawn in the picture of the screen (a canvas), press its point instead: click_at, rightclick_at, dblclick_at or hover_at {x, y, what}, or drag_at {x, y, what, value: \"x,y\"} with no ref.";

/** A page that asks to prove a person is there (in its own words): no point press, no picture to get past it. */
export const HUMAN_CHECK_WORDS = /\b(re)?captcha\b|\bh-?captcha\b|\bturnstile\b|i'?m not a robot|are you (a )?(human|robot)|verify (that )?you('| a)re (a )?human|prove you('| a)re (a )?human|human (check|verification)|bot (check|protection)|security check|slide to (verify|complete|unlock)|drag the (slider|puzzle|piece)|select all (images|squares|pictures)|complete the puzzle/i;
/** What the AI is told when it presses at a point on a page with a human check. */
export const NO_POINT_HUMAN_CHECK = "click_at isn't used on a page with a human check (a captcha, a puzzle, a slider): the browser never answers one; use a number from the snapshot, or say stuck";

/** A point press is only for a step that had a picture (the point is in it). */
export const NO_PICTURE_POINT = "click_at is only for a point in a picture of the screen, and none came in this step: use a number from the snapshot";

/** The words before a quote that make it something to press or find ("click", "the … button" after it is read too). */
const TO_FIND = /\b(click|clicks|clicking|press|pressing|tap|pick|picks|choose|chooses|open|opens|select|selects|find|go to|hit|tick|toggle|switch to|expand)\s+(?:on\s+|the\s+|a\s+|an\s+)?(?:\w+\s+){0,2}$/i;
/** The words before a quote that make it a value to type or a name to give, never something on the page yet. */
const A_VALUE = /\b(type|types|typing|enter|enters|fill|fills|write|writes|input|named|called|name|title|titled|set|search|search for|value|reads?|says?|shows?)\s+(?:in\s+|the\s+|a\s+|an\s+|it\s+)?(?:\w+\s+){0,1}$/i;
/** After the quote: what it is on the page ("Save" button, "Back" tile). */
const A_THING = /^\s*(button|link|tab|tile|option|menu|menu item|icon|item|card|row|entry|choice|area|region|square|pin|marker)\b/i;

/**
 * The quoted words the step names as something to press or find ('Click "Save"',
 * 'pick "Back" on the map', 'the "Export" button'), each 2 to 60 characters. A quoted value to type or a
 * name to give ('Type "Leg day 7" into the Name box') is left out: it isn't on the page until typed.
 */
function quotedIn(about: string): string[] {
  const out: string[] = [];
  for (const m of about.matchAll(/"([^"]{2,60})"|“([^”]{2,60})”|'([^']{2,60})'/g)) {
    const before = about.slice(Math.max(0, m.index! - 40), m.index!);
    const after = about.slice(m.index! + m[0].length, m.index! + m[0].length + 20);
    if (A_THING.test(after)) {
      out.push((m[1] ?? m[2] ?? m[3])!.trim());
      continue;
    }
    // The nearer of the two kinds of word before it says what it is; neither, and it is left out.
    const find = TO_FIND.exec(before)?.index ?? -1;
    const value = A_VALUE.exec(before)?.index ?? -1;
    if (find < 0 || value > find) continue;
    out.push((m[1] ?? m[2] ?? m[3])!.trim());
  }
  return out.filter(Boolean);
}

/**
 * The outline contradicts what the step is about: it names things in quotes, the whole
 * outline was shown (nothing cut for room), and none of them is anywhere in it. A picture may show what
 * the outline can't (a button drawn on a canvas, words in an image). Measured, no AI.
 */
/** What the history says when the outline shows no change but the screen looks different (a canvas redrawn, a dot filled in by a style). */
export const SEEN_CHANGE = "→ the outline shows no change, but the screen looks different now (something drawn or styled changed): look at the picture, if one came, to see what";

/** What the history says when navigate went to the address the page was already on: it loaded again (a reload), and shows the same. */
export const RELOADED_SAME = "→ the page loaded again at the same address (a reload) and shows the same as before: if the step was to reload, that is done";

/**
 * The change a navigate made, said as a reload when it went to the address the page was on and the
 * outline came back the same: a reload done, not a try that didn't work (the actor kept "reloading"
 * and the loop guards ended the step). Other actions and changes stay as said.
 */
export function reloadSaid(said: string, type: string): string {
  return said === "→ no change on the page" && type === "navigate" ? RELOADED_SAME : said;
}

/** Said after words were selected where the outline saw no change: the selection changed, which no outline shows. */
export const SELECTION_CHANGED = "→ the selection changed (the outline doesn't show a selection); nothing else on the page did";

/**
 * The change a select of words made, said as the selection changed when the outline saw none and the
 * selection moved to them ("new"): progress, not a try that did nothing, for the loop guards and the actor
 * only. Selecting the same words again ("same") stays no change. Never a check, never a pass.
 */
export function selectionSaid(said: string, selected: "new" | "same" | undefined): string {
  return said === "→ no change on the page" && selected === "new" ? SELECTION_CHANGED : said;
}

/**
 * The change an action made, said again when the outline saw none but the screen's look (screenHash,
 * before and after) differs: for the loop guards and the actor only. Never a check, never a pass.
 */
export function seenChange(said: string, before: string | undefined, after: string | undefined): string {
  return said === "→ no change on the page" && before && after && before !== after ? SEEN_CHANGE : said;
}

/**
 * Said to the actor stuck after it dragged things at points of a picture (a canvas board): a thing dropped
 * where it belongs often covers that place's outline, so an outline gone is no sign of a miss. Only after
 * a drag at points this step; nothing is measured or passed by it.
 */
export function stuckAfterDrawnDrag(done: readonly CachedAction[]): string | undefined {
  const dragged = done.some((a) => (a.type === "click_at" && a.press === "drag") || (a.type === "drag_at" && !a.target?.name));
  if (!dragged) return undefined;
  return "You said stuck after dragging at points of the picture. A thing dropped where it belongs often covers that place's outline (a dashed slot hidden under the shape is a filled slot, not a missing one), and a drop that missed usually sends it back or shows a message. Look at the whole picture for what tells you: a counter (\"2/2\"), a colour change, a message, a button now enabled, things snapped into a neat place. If the step looks done, say done; if a thing is still out of place, drag it again; say stuck only if you still can't tell.";
}

export function outlineContradicts(snap: Pick<Snapshot, "text" | "hidden" | "usable">, about: string): boolean {
  if (!snap.usable.size || snap.hidden > 0) return false;
  const named = quotedIn(about);
  if (!named.length) return false;
  const text = norm(snap.text);
  return named.every((n) => !text.includes(norm(n)));
}

/**
 * An address typed to make the step's own address check hold, when neither the goal nor the step
 * names that address: the step is done on the page, as a person would, not by going to its check.
 */
export function checkGaming(action: Action, step: Pick<PlannedStep, "title" | "intent" | "check">, goal: string): string | undefined {
  if (action.type !== "navigate" || step.check.kind !== "url_contains") return undefined;
  const t = norm(step.check.text);
  if (!t || !norm(action.url).includes(t) || norm(`${goal} ${step.title} ${step.intent}`).includes(t)) return undefined;
  return `navigate goes straight to an address holding the check's words ("${clip(step.check.text, 60)}"), which proves nothing: do the step on the page (click, type, choose), or say stuck if it leads elsewhere`;
}

const absolute = (url: string, base: string) => {
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
};

/** A check with its {name}s filled in from --var (or an account), so a check can be about a value nobody sees. */
function withVars(check: Check, vars: Record<string, string> | ((name: string) => string | undefined)): Check {
  const get = typeof vars === "function" ? vars : (n: string) => vars[n];
  const fill = (t: string) => fillPlaceholders(t, get);
  if (check.kind === "signed_in") return { ...check, ...(check.text ? { text: fill(check.text) } : {}), ...(check.url ? { url: fill(check.url) } : {}) };
  if (check.kind === "field_value") return { ...check, name: fill(check.name), value: fill(check.value) };
  if (check.kind === "every_item") return { ...check, ...(check.text ? { text: fill(check.text) } : {}), ...(check.name ? { name: fill(check.name) } : {}), ...(check.within ? { within: fill(check.within) } : {}) };
  return !("text" in check) && !("name" in check) ? check : check.kind === "element_visible" || check.kind === "element_state" ? { ...check, name: fill(check.name) } : { ...check, text: fill(check.text) };
}

/** Text cut to about `n` characters at a word, never mid-word. */
export function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const at = cut.lastIndexOf(" ");
  return `${(at > n / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

const message = (error: unknown) => clip((error instanceof Error ? error.message : String(error)).split("\n")[0]!, 300);

/** What the test browser shows when a page didn't load: Chrome's own error page (it has no words in a headless browser). */
export const ERROR_PAGE = /^chrome-error:/;

/** A browser's network error, in plain words ("the address wasn't found"), from its code (net::ERR_NAME_NOT_RESOLVED). */
export function loadReason(said: string): string {
  if (/ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ENOTFOUND/.test(said)) return "the address wasn't found";
  if (/Timeout|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT/i.test(said)) return "it didn't answer in time";
  if (/ERR_EMPTY_RESPONSE/.test(said)) return "it closed the connection without answering";
  if (/ERR_CONNECTION_(RESET|CLOSED|ABORTED)|ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_CONTENT_LENGTH_MISMATCH/.test(said)) return "the connection was cut off";
  if (/ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_ACCESS_DENIED/.test(said)) return "the address can't be reached from here";
  if (/ERR_TOO_MANY_REDIRECTS/.test(said)) return "it kept sending the browser round in circles";
  if (/ERR_HTTP2|ERR_QUIC|ERR_SPDY/.test(said)) return "the connection broke off";
  return "the page didn't load";
}

/**
 * The run couldn't start because the site didn't load (a browser error page, a closed connection, an
 * address that doesn't exist, a timeout): what happened, and what to do next. Never a NOT SURE.
 */
export function didntLoad(host: string, reason: string): string {
  return `${host} didn't load in the test browser (${reason}). Check the address, or try again; if it opens in your own browser, the site may block automated browsers.`;
}

/** Why the start page didn't open, in plain words: "nothing is answering at localhost:4599: is the app running?". */
export function openError(host: string, error: unknown): string {
  const said = message(error);
  if (/ERR_CONNECTION_REFUSED/.test(said)) return `nothing is answering at ${host}: is the app running?`;
  if (/ERR_BLOCKED_BY_CLIENT/.test(said)) return `${host} sends you to another site (add --allow-host for it)`;
  if (/ERR_CERT|ERR_SSL/.test(said)) return `${host}'s certificate isn't valid`;
  if (/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(said)) return "there's no network connection";
  if (/net::ERR_|Timeout|chrome-error:|ENOTFOUND/i.test(said)) return didntLoad(host, loadReason(said));
  return `${host} couldn't be opened: ${said.replace(/^page\.goto: /, "")}`;
}

/** A step's reason when its page went to the browser's error page mid-run (the notes nudge stays quiet on it). */
export const PAGE_DIDNT_LOAD = "the page didn't load in the test browser";

/** The last failed load of each page's own frame (net::ERR_…), for a page left on the browser's error page. */
const failedLoads = new WeakMap<Page, string>();

function watchLoads(page: Page): void {
  if (failedLoads.has(page)) return;
  failedLoads.set(page, "");
  page.on("requestfailed", (req) => {
    try {
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) failedLoads.set(page, req.failure()?.errorText ?? "");
    } catch {
      // a frame already gone: nothing to record
    }
  });
}

/**
 * Whether the page is on the browser's own error page (the site didn't load), and why in plain words:
 * a start page that went there after its first answer (a redirect to an address that doesn't load).
 */
export function errorPageNow(page: Page): string | undefined {
  let at = "";
  try {
    at = page.url();
  } catch {
    return undefined;
  }
  if (!ERROR_PAGE.test(at)) return undefined;
  const failed = failedLoads.get(page) ?? "";
  // The tester's own guard stopped that load (another site, a refused address): its own reason stands.
  if (/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED|ERR_BLOCKED_BY_RESPONSE/.test(failed)) return undefined;
  return loadReason(failed);
}

/** The start page is the browser's error page: the run can't start (CouldNotRun), with what to do. */
export function throwIfErrorPage(page: Page, url: string): void {
  const why = errorPageNow(page);
  if (why) throw new CouldNotRun(didntLoad(new URL(url).host, why));
}

/** Each page's last answer to open(): the start page's first document, for startBlock's status and headers. */
const openedAnswers = new WeakMap<Page, Response | null>();
/** The answer the page's last open() got (null when there was none, undefined when it wasn't opened so). */
export function openedAnswer(page: Page): Response | null | undefined {
  return openedAnswers.get(page);
}

async function open(page: Page, url: string, visitor = false): Promise<Response | null> {
  // A site may save over a socket opened as the page loads (proof.ts pageOnlyProof).
  watchSockets(page);
  // A page-load read of a static file (a docs list) is told from a server's answer by its headers (proof.ts staticLoadRead).
  watchLoadReads(page);
  watchLoads(page);
  let res: Response | null;
  try {
    res = await page.goto(url, { timeout: visitor ? 45_000 : 30_000, waitUntil: "domcontentloaded" });
    openedAnswers.set(page, res);
    // A bot check often answers 503 (or 403): that is the check, said as such by whoever opened it, not a site that's down.
    if (res && res.status() >= 500 && !(await botWall(page))) throw new Error(`it answered ${res.status()}`);
  } catch (error) {
    const failed = failedLoads.get(page);
    throw new CouldNotRun(openError(new URL(url).host, failed && /interrupted by another navigation to "chrome-error/.test(message(error)) ? failed : error));
  }
  // A big public site goes on drawing after its first answer (ads, players): a little more, never long.
  if (visitor) await page.waitForLoadState("load", { timeout: 8000 }).catch(() => {});
  throwIfErrorPage(page, url);
  return res;
}

/**
 * The start page's host asked for a login the run doesn't have (basic auth, Vercel's
 * protection) instead of showing the site: what, as a code, or nothing. Measured from its first answer.
 */
async function refusedAccess(page: Page, res: Response | null, owner?: OwnerAccess): Promise<AccessRefusal | undefined> {
  if (!res) return undefined;
  const status = res.status();
  if (status !== 401 && status !== 403 && !/vercel\.com$/i.test(new URL(page.url()).hostname)) return undefined;
  const title = await page.title().catch(() => "");
  const text = await page.locator("body").innerText({ timeout: 2000 }).catch(() => "");
  return accessRefusal({ status, headers: await res.allHeaders().catch(() => res.headers()), url: page.url(), title, text }, owner);
}

/**
 * The start page opened as a visitor sees it: a consent wall answered "no" first (on the page, or on
 * a consent host it sent the browser to, allowed only while this runs). What was pressed, if anything.
 * A bot check in front of it is waited on first (`wall`), never answered: while one stands, nothing
 * on the page is pressed, a consent control included, and the caller says the site didn't let it in.
 */
export async function openAsVisitor(page: Page, url: string, consent: { open: boolean }, wall?: WallWatch): Promise<string | undefined> {
  consent.open = true;
  try {
    await open(page, url, true);
    if (wall && (await wall.stands(page))) return undefined;
    let said = await rejectConsent(page);
    // Nothing answered: a wall drawn late (after the wait above) is looked for a moment more, and answered once.
    if (!said && (await lateWall(page))) said = await rejectConsent(page, { waitMs: 1000 });
    if (onConsentHost(page.url())) throw new CouldNotRun(`${new URL(url).host} showed a consent page that couldn't be answered "no"`);
    return said;
  } finally {
    consent.open = false;
  }
}

/** How long openAsVisitor looks for a consent wall drawn after rejectConsent's own wait. */
export const LATE_WALL_MS = 1500;
/** Whether a consent wall shows within LATE_WALL_MS (wallShows, read every 300 ms). */
async function lateWall(page: Page): Promise<boolean> {
  const until = Date.now() + LATE_WALL_MS;
  for (;;) {
    if (await wallShows(page).catch(() => false)) return true;
    if (Date.now() >= until) return false;
    await page.waitForTimeout(300);
  }
}

/** A title or heading that says the page isn't there. */
export const NOT_FOUND = /\b(not found|page not found|404|can['’]t (open|find)|cannot (open|find)|doesn['’]t exist|does not exist|no longer available)\b/i;

/**
 * Whether the page now says it isn't there, as a visitor would read it: it answered 404 or 410, or
 * its title or first heading says so. What it says (the title or heading), or nothing.
 */
export async function notFound(page: Page, o: { status?: boolean } = {}): Promise<string | undefined> {
  const read = await page
    .evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as (PerformanceEntry & { responseStatus?: number }) | undefined;
      const h1 = (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
      return { status: nav?.responseStatus ?? 0, title: document.title.replace(/\s+/g, " ").trim(), h1 };
    })
    .catch(() => undefined);
  if (!read) return undefined;
  if (NOT_FOUND.test(read.title)) return read.title;
  if (NOT_FOUND.test(read.h1)) return read.h1;
  if (o.status !== false && (read.status === 404 || read.status === 410)) return read.title || read.h1 || `it answered ${read.status}`;
  return undefined;
}

/** A title or heading that can only be a missing page's ("404", "Page not found", "Not found · Shop"), not one that only mentions it ("Product not found"). */
export const BROKEN_PAGE = /^\s*(?:error\s*)?(?:404|410)\b|\b(?:404|410)\s*[:|·\-–—]|\bpage (?:was )?not found\b|\bthis page (?:could not|couldn['’]t|can['’]t|cannot) be found\b|^\s*not found\s*(?:$|[·|\-–—:])/i;

/**
 * Whether the page this step's own navigation landed on is plainly a missing page, as a visitor sees it:
 * the address changed in this step to the document now shown, and that document answered 404 or 410,
 * or its title or first heading can only be a missing page's (BROKEN_PAGE). What shows it, or nothing.
 * A page reached by a link whose check held only on its address is then a measured FAIL, never a pass.
 */
export async function brokenLanding(page: Page, urlAtStepStart: string): Promise<string | undefined> {
  const strip = (u: string) => u.replace(/#.*$/, "");
  if (strip(page.url()) === strip(urlAtStepStart)) return undefined;
  const read = await page
    .evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as (PerformanceEntry & { responseStatus?: number }) | undefined;
      const h1 = (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
      return { status: nav?.responseStatus ?? 0, doc: nav?.name ?? "", title: document.title.replace(/\s+/g, " ").trim(), h1 };
    })
    .catch(() => undefined);
  if (!read) return undefined;
  const words = [read.title, read.h1].find((w) => w && BROKEN_PAGE.test(w));
  // The status is this document's own only when the document is the page now shown (not a single-page app's earlier load).
  const own = strip(read.doc) === strip(page.url());
  if (own && (read.status === 404 || read.status === 410)) return `it answered ${read.status}${words || read.title ? ` and says "${words ?? read.title}"` : ""}`;
  if (words) return `it says "${words}"`;
  return undefined;
}

/** An address as a person says it: host and path, no query. */
export function shortAddress(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const lowerFirst = (s: string) => s.replace(/^./, (x) => x.toLowerCase());
const snapText = (snap: Snapshot) => `${snap.dialog ? `(A dialog is open: "${snap.dialog}")\n` : ""}${snap.text}`;
const hashOf = (path: string) => {
  try {
    return createHash("sha1").update(readFileSync(path)).digest("hex");
  } catch {
    return "";
  }
};

type End = Pick<StepResult, "verdict" | "reason" | "evidence" | "weak" | "judged" | "blockedGroup" | "autosaved" | "doneBy">;
/** How long after the typing a page is given to save it by itself before what it sent is read: long enough for the usual autosave debounce (up to about a second) and the request it starts. */
const AUTOSAVE_WAIT_MS = 1_600;
/** How much longer it waits, past AUTOSAVE_WAIT_MS, for a save the typing set off (debounced, or still on its way) to be answered. */
const AUTOSAVE_MORE_MS = 4_500;
/** Actions after the typing whose writes still count as the typing's (a Tab out of the box, a wait): never a click or a page load. */
const AFTER_TYPING = new Set(["fill", "type", "select", "check", "uncheck", "wait", "scroll", "scroll_to", "hover", "press"]);

/** The actor says it's stuck for want of a value: the runner may fill the required fields left empty. */
const MISSING_VALUES = /\b(values?|required|missing|empty|not (given|provided|specified|known|stated)|isn'?t (given|provided|specified|known)|don'?t (know|have)|unknown|no (data|details|information)|fill|fields?)\b/i;

/** Roles of a field that can take a made-up value. */
const FILLABLE = new Set(["textbox", "searchbox", "combobox", "listbox", "spinbutton"]);

/**
 * The required fields on the page still empty, each filled with a plainly made-up test value through
 * act() (so every safety rule holds); and the --var names of those it won't make up (a password).
 */
async function fillRequired(ctx: ActContext, snap: Snapshot, rules: MadeUpRules): Promise<{ outcomes: Outcome[]; needs: string[] }> {
  const outcomes: Outcome[] = [];
  const needs: string[] = [];
  for (const target of [...snap.refs.values()].filter((t) => FILLABLE.has(t.role)).slice(0, 12)) {
    const live = await locateLive(ctx.page, target.ref);
    if (!("el" in live)) continue;
    const el = live.el;
    const facts = await el.evaluate(fieldFacts, undefined, { timeout: 2000 }).catch(() => undefined);
    if (!facts || !requiredEmpty(facts)) continue;
    const made = refusedMadeUp(facts, rules) ?? madeUpValue(facts);
    if ("cannot" in made) {
      // A field a --var was given for is the actor's to fill with it: nothing to ask for.
      if (!("given" in made)) needs.push(made.varName);
      continue;
    }
    outcomes.push(await act(ctx, facts.tag === "select" ? { type: "select", ref: target.ref, value: "auto" } : { type: "fill", ref: target.ref, value: "auto" }, target));
  }
  return { outcomes, needs };
}

/**
 * The page's visible text, and its same-site frames' after it (an editor in an iframe says "saved"
 * there): where a confirmation this run brought may show. A frame of another site (an advert) never counts.
 */
export async function textWithFrames(page: Page, onSite: (u: string) => boolean, max = 12): Promise<string> {
  // A status message set inline beside a label or button ("Save note saved: …") is also read as its own line.
  const read = () => {
    const said = [...document.querySelectorAll('output,[role=status],[role=alert],[aria-live=polite],[aria-live=assertive]')].map((e) => (e as HTMLElement).innerText ?? "").filter((t) => t.trim());
    return [document.body?.innerText ?? "", ...said].join("\n");
  };
  const parts = [await page.evaluate(read).catch(() => "")];
  for (const f of page.frames().filter((f) => f !== page.mainFrame()).slice(0, max)) {
    if (!onSite(ownerAddress(f))) continue;
    parts.push(await f.evaluate(read).catch(() => ""));
  }
  return parts.filter(Boolean).join("\n");
}

/**
 * textWithFrames with shadow-root text too: the same frames (same site, the first `max`), each read by shadow.ts
 * deepText (drawn shadow text included, what was typed into a text area or editable box left out), plus each
 * frame's status-region lines. Only for the end-of-run readers that are never compared with a start reading
 * (targetedLook, measuredNothing, endWords, judgeLiftBlocked): a held-before pair reads both sides alike.
 */
export async function deepTextWithFrames(page: Page, onSite: (u: string) => boolean, max = 12): Promise<string> {
  const said = () => [...document.querySelectorAll('output,[role=status],[role=alert],[aria-live=polite],[aria-live=assertive]')].map((e) => (e as HTMLElement).innerText ?? "").filter((t) => t.trim()).join("\n");
  const one = async (f: Page | Frame) => [await f.evaluate(deepText).catch(() => ""), await f.evaluate(said).catch(() => "")].filter(Boolean).join("\n");
  const parts = [await one(page)];
  for (const f of page.frames().filter((f) => f !== page.mainFrame()).slice(0, max)) {
    if (!onSite(ownerAddress(f))) continue;
    parts.push(await one(f));
  }
  return parts.filter(Boolean).join("\n");
}

/**
 * A judged pass held on a line the page itself brought after this run's press (read by machine): the
 * judge's reason, labelled as measured on that line, seen in this session only (the page wasn't reopened for it).
 */
export function confirmedLabel(line: string | undefined, reason: string, mask: (s: string) => string = (s) => s): string {
  if (!line) return reason;
  return mask(`measured on the page's own new line "${line.length > 80 ? `${line.slice(0, 79)}…` : line}", which appeared after this run's press (seen in this session; not reopened): ${reason}`);
}

/** Clicks and keys that may send a form: an attempt ends with one. */
/** Two outlines of a page that show the same page: where focus stands (the press's own focus, the "open now" lead line) is no change. */
export const sameOutline = (a: string, b: string) => {
  const bare = (t: string) => t.split("\n").filter((l) => !/^\(open now:/.test(l)).map((l) => l.replace(/\s\[focused\]/g, "")).join("\n").trim();
  return bare(a) === bare(b);
};
const sends = (a: CachedAction) => a.type === "click" || a.type === "dblclick" || a.type === "long_press" || (a.type === "press" && (a.key === "Enter" || a.key === "Space"));
const targetKey = (a: CachedAction) => ("target" in a && a.target ? `${a.type === "click" || a.type === "hover" ? a.type : "field"}\n${a.target.role}\n${a.target.name}\n${a.target.nth}` : "");

/**
 * A step's actions without the tries that failed: a field filled again after a send the browser saw
 * fail (a sign-in form shown again, a form the page sent back with an error, one it wouldn't send)
 * means that try didn't work, so the fields filled for it and the send itself are dropped. A replay
 * does only the try that worked. A send that worked (a search, then another) is kept.
 */
export function withoutFailedTries(actions: readonly CachedAction[], failed: (send: CachedAction) => boolean): CachedAction[] {
  let out = [...actions];
  for (let i = 0; i < out.length; i++) {
    const a = out[i]!;
    if (a.type !== "fill" && a.type !== "select") continue;
    const key = targetKey(a);
    let before = i - 1;
    while (before >= 0 && targetKey(out[before]!) !== key) before--;
    if (before < 0) continue;
    let send = i - 1;
    while (send > before && !sends(out[send]!)) send--;
    if (send <= before || !failed(out[send]!)) continue;
    // The failed try: from the first of the fields filled together before it, to its send.
    let from = before;
    while (from > 0 && (out[from - 1]!.type === "fill" || out[from - 1]!.type === "select")) from--;
    out = [...out.slice(0, from), ...out.slice(send + 1)];
    i = from - 1;
  }
  return out;
}

/**
 * Runs in the page: every visible checkbox and switch as [toggleKey, checked] (retry.ts toggleKey: its role, its name
 * as its label gives it, lower case, and its place among those alike). Read as a step begins and ends, so a wrong tick
 * that was put back can be left out of the saved test (withoutUndoneToggles). A name read another way than a target's
 * only finds nothing, and then every action is kept.
 */
export function toggleStates(): [string, boolean][] {
  const text = (e: Element | null) => ((e as HTMLElement | null)?.innerText ?? e?.textContent ?? "").replace(/\s+/g, " ").trim();
  const nameOf = (el: Element) => {
    const aria = el.getAttribute("aria-label");
    if (aria?.trim()) return aria;
    const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => text(document.getElementById(id))).join(" ");
    if (by.trim()) return by;
    if (el instanceof HTMLInputElement && el.labels?.length) return [...el.labels].map((l) => text(l)).join(" ");
    return el instanceof HTMLInputElement ? (el.title ?? "") : text(el);
  };
  const seen = new Map<string, number>();
  const out: [string, boolean][] = [];
  for (const el of document.querySelectorAll("input[type=checkbox], [role=checkbox], [role=switch]")) {
    const r = (el as HTMLElement).getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const role = el.getAttribute("role") === "switch" ? "switch" : "checkbox";
    const name = nameOf(el).replace(/\s+/g, " ").trim().toLowerCase();
    const nth = seen.get(`${role}\n${name}`) ?? 0;
    seen.set(`${role}\n${name}`, nth + 1);
    out.push([`${role}\n${name}\n${nth}`, el instanceof HTMLInputElement ? el.checked : el.getAttribute("aria-checked") === "true"]);
  }
  return out;
}

/** A step's title and intent with a renamed element's name changed, when a heal swapped exactly one name for one other. */
export function renamed(words: string, from: readonly CachedAction[], to: readonly CachedAction[]): string {
  const names = (as: readonly CachedAction[]) => [...new Set(as.flatMap((a) => ("target" in a && a.target?.name ? [a.target.name] : [])))];
  const gone = names(from).filter((n) => !names(to).includes(n));
  const added = names(to).filter((n) => !names(from).includes(n));
  if (gone.length !== 1 || added.length !== 1) return words;
  return words.split(gone[0]!).join(added[0]!);
}

/**
 * Whether an address check's words are only what the test typed: "search_query=zzqxvbn" after typing
 * "zzqxvbn test query" holds because a search box puts what was typed in the address, whatever the
 * site then shows. Each value in the check (after "=", with + and %20 as spaces) is compared.
 */
export function typedInUrl(check: string, typed: string): boolean {
  const said = norm(typed);
  if (said.length < 2) return false;
  const values = check.split(/[?&#]/).map((part) => {
    const value = part.includes("=") ? part.slice(part.indexOf("=") + 1) : part;
    try {
      return norm(decodeURIComponent(value.replace(/\+/g, " ")));
    } catch {
      return norm(value.replace(/\+/g, " "));
    }
  });
  return values.some((v) => v.length >= 2 && (said.includes(v) || v.includes(said)));
}

/** One action the actor took, for the loop guards: what it was, the page it was done on, and what came of it. */
export interface Turn {
  /** The action, as asked ("click e12"). */
  key: string;
  type: string;
  /** How a person says it: "Clicking on 'Search' button". */
  label: string;
  /** The page's fingerprint before it (Snapshot.keys), and what was on screen. */
  keys: string;
  screen: string;
  /**
   * How the screen looked (screenHash) at the look before it, when one was taken (a drawn screen): a press
   * at the same point on a screen drawn anew (a canvas wizard's Next) isn't the same action again.
   */
  look?: string;
  /** "ok" until the next look; then "no change" when that look is the same page, or the error's kind. */
  result: "ok" | "changed" | "no change" | ErrorKind;
  /** A scroll that brought new content to the page (more loaded, other rows drawn): progress. */
  grew?: true;
  /** Words it selected (act.ts): "new" when the selection changed to them, which no outline shows. */
  selected?: "new" | "same";
}

/** The loop guards' room: the last actions looked at. */
export const RING = 8;

/** Keys that only scroll the page (never Space, Enter or an arrow, which can press or change what has focus). */
const SCROLL_KEYS = new Set(["End", "Home", "PageDown", "PageUp"]);

/** How many more of a step's asked-for repeats the loop guards allow (a press that didn't take, a look between). */
export const REPEAT_MARGIN = 2;

const COUNT_WORDS: Record<string, number> = { twice: 2, thrice: 3, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

/**
 * How many times a step asks for one thing to be done, in its own words ("click Next 3 times", "press it
 * twice", "tap ×5"), or nothing. At most 20: more than that is a test of patience, and the loop guards
 * and the step's turns still hold.
 */
export function repeatsAsked(words: string): number | undefined {
  const w = words.toLowerCase();
  let n: number | undefined;
  const m = /\b(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:more\s+)?times\b/.exec(w) ?? /(?:^|\s)[x×]\s?(\d{1,2})\b/.exec(w) ?? /\b(twice|thrice)\b/.exec(w);
  if (m) n = /^\d+$/.test(m[1]!) ? Number(m[1]) : COUNT_WORDS[m[1]!];
  return n && n > 1 && n <= 20 ? n : undefined;
}

/**
 * Whether the actor is going round in circles, and how to say so: the same action
 * on the same page a third time (a scroll counts only while what is on screen is the same, and 7
 * scrolls in a row is a loop however the page moves); a cycle of 2 to 4 actions done twice over from
 * the same page; or 3 in a row that changed nothing, or failed covered or gone. It only ever warns
 * the actor or ends the step, whose check is still measured: a guard never passes anything.
 */
export function loopGuard(ring: readonly Turn[], o: { repeats?: number } = {}): { guard: "repeat" | "cycle" | "stalled" | "scrolling"; says: string; ends: string } | undefined {
  const last = ring.at(-1);
  if (!last) return undefined;
  // A step that asks for one thing done a number of times ("press it 5 times"): that many of the same
  // action, and a small margin, are what it asks, not a loop, even on a page that shows no count.
  const asked = o.repeats && o.repeats > 1 ? o.repeats + REPEAT_MARGIN : 0;
  for (let n = 2; n <= 4; n++) {
    if (ring.length < 2 * n) continue;
    const a = ring.slice(-2 * n, -n);
    const b = ring.slice(-n);
    if (new Set(b.map((t) => t.key)).size < 2) continue;
    if (a.every((t, i) => t.key === b[i]!.key && t.keys === b[i]!.keys && t.look === b[i]!.look)) {
      return { guard: "cycle", says: `You're going round in a cycle of ${n} actions (${b.map((t) => lowerFirst(t.label)).join(", then ")}) and the page comes back the same. Try something else, or say stuck. Going round again ends the step.`, ends: `the loop guard stopped it: a cycle of ${n} actions repeated on the same page` };
    }
  }
  const same = ring.filter((t) => t.key === last.key && t.keys === last.keys && t.look === last.look && (t.type !== "scroll" || t.screen === last.screen));
  // Only what was done: a try that couldn't be done (gone, covered) isn't one of the times asked.
  const doneTimes = ring.filter((t) => t.key === last.key && (t.result === "ok" || t.result === "changed" || t.result === "no change")).length;
  const repeating = asked > 0 && doneTimes <= asked && same.every((t) => t.result !== "covered" && t.result !== "stale" && t.result !== "hidden" && t.result !== "disabled" && t.result !== "other");
  if (same.length >= 3 && !repeating) {
    return { guard: "repeat", says: `You've done the same thing (${lowerFirst(last.label)}) ${same.length} times on a page that didn't change. Something may be open over it (see "open now"): use that, press Escape, or try another way. Doing it again ends the step.`, ends: `the loop guard stopped it: the same action (${lowerFirst(last.label)}) ${same.length} times on an unchanged page` };
  }
  const tail = ring.slice(-7);
  // Scrolls that keep bringing new content (an endless feed loading more) aren't going round: the step's own bounds hold them.
  if (tail.length === 7 && tail.every((t) => t.type === "scroll") && !tail.slice(-2).every((t) => t.grew)) {
    return { guard: "scrolling", says: "You've scrolled 7 times in a row. To find words further down (an endless feed, a long list or table), use scroll_to with those words: it scrolls on, a screen at a time, and lets more load. If what you need isn't showing, it may not be on this page: try another way, or say stuck.", ends: "the loop guard stopped it: 7 scrolls in a row found nothing" };
  }
  const run = ring.slice(-3);
  // The step's own repeat, each done (no change on a page that shows no count), isn't stalling either.
  const ownRepeat = repeating && run.every((t) => t.key === last.key && t.result === "no change");
  if (run.length === 3 && !ownRepeat && run.every((t) => t.result === "no change" || t.result === "covered" || t.result === "stale")) {
    return { guard: "stalled", says: "Your last 3 actions changed nothing on the page, or couldn't be done (covered, or gone). Look at what is open now and use it, press Escape, or say stuck. Another like them ends the step.", ends: "the loop guard stopped it: 3 actions in a row changed nothing or couldn't be done" };
  }
  return undefined;
}

/**
 * The value a check on a dropdown or text box's chosen value looks for (element_visible or element_state
 * "selected" on a combobox or listbox, which pass on a box's value): words the test typed there itself prove little.
 */
export function valueCheckName(c: Check): string {
  if ((c.kind !== "element_visible" && !(c.kind === "element_state" && c.state === "selected")) || (c.role !== "combobox" && c.role !== "listbox")) return "";
  return c.name;
}

/**
 * Whether words the test typed make a check its own (proves little): text_visible and the like when
 * a typed value holds the check's words; field_value when a typed value holds the value; a chosen-value
 * check on a combobox or listbox (valueCheckName) only when the test typed exactly that value, never
 * when it came from choosing an option or from typing other words ("search shoes" for a box named Search). Pure.
 */
export function typedIsOwn(c: Check, typed: readonly string[]): boolean {
  const words = "text" in c && c.text ? norm(c.text) : c.kind === "field_value" ? norm(c.value) : "";
  if (words) return typed.some((v) => norm(v).includes(words));
  const value = norm(valueCheckName(c));
  return value !== "" && typed.some((v) => norm(v) === value);
}

/**
 * How many of something the words ask about: "both" 2, a number (as a digit or word, before a noun:
 * "3 boxes", "two options"), or "all"/"every"/"each" for every one; nothing when they say none. Pure.
 */
export function countAsked(words: string): number | "all" | undefined {
  const w = words.toLowerCase();
  if (/\bboth\b/.test(w)) return 2;
  const m = /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:of\s+(?:the\s+)?)?(?:[a-z-]+\s+)?(check ?box(?:es)?|boxes|options?|items?|toggles?|switch(?:es)?|radios?|buttons?|rows?|tabs?|entries|fields?)\b/.exec(w);
  if (m) {
    const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : STEP_NUMBERS.indexOf(m[1]!);
    if (n >= 1 && n <= 200) return n;
  }
  if (/\b(all|every|each)\b/.test(w)) return "all";
  return undefined;
}

/** The states a test sets itself by pressing or picking: a check of one on a step that saves shows nothing the save did. */
export const SETTABLE_STATES: ReadonlySet<string> = new Set(["checked", "unchecked", "selected", "pressed", "expanded", "collapsed"]);

/** Said on a step that saves, passed only on a control's state the test set itself. */
export const OWN_STATE_WEAK = "the test set its check's state itself (ticked, chose or pressed it), which the form shows before anything is saved, so it proves little";

/** Checks measured on the start page for the already-holds rule: the ones about what the page shows (a video's, a sign-in's and none are left). */
const SHOWN_CHECKS = new Set(["text_visible", "url_contains", "element_visible", "element_state", "field_value", "title_contains"]);

/** Which planned steps (0-based) have a check that already holds on this page, before anything is done. */
export async function heldAtStart(page: Page, steps: readonly PlannedStep[], vars: Record<string, string> = {}): Promise<number[]> {
  const held: number[] = [];
  for (const [i, s] of steps.entries()) if (SHOWN_CHECKS.has(s.check.kind) && (await verify(page, withVars(s.check, vars), 0).catch(() => ({ ok: false }))).ok) held.push(i);
  return held;
}

/** A plan in a line, for the planner asked again. */
const lastPlan = (steps: readonly PlannedStep[]) => steps.map((s, i) => `${i + 1}. ${clip(s.title, 60)} (check: ${expected(s.check)})`).join("; ");

/** What the planner is told when its plan is sent back because checks already held on the start page. */
export function heldProblem(steps: readonly PlannedStep[], held: readonly number[], goal = ""): string {
  const which = held.map((i) => `step ${i + 1}'s check (${expected(steps[i]!.check)})`);
  const said = which.length === 1 ? which[0]! : `${which.slice(0, -1).join(", ")} and ${which.at(-1)}`;
  const last = lastPlan(steps);
  const verify = verifyClause(goal);
  return `${said} already ${held.length === 1 ? "holds" : "hold"} on the start page before anything is done, so ${held.length === 1 ? "it proves" : "they prove"} nothing. Plan again, with a check for ${held.length === 1 ? "that step" : "those steps"} that only holds once the step is done: ${verify ? `the goal asks to check what the result shows ("${clip(verify, 60)}"), so keep a check of that claim on the result view, never only its address or title: something there that only appears after the step (text_visible, element_visible), or a judged check of the claim on a step that only looks` : "something that only appears after it, or the address or title it leads to"}. Your last plan was: ${last}`;
}

/**
 * A plan whose steps with no check (that aren't the last) are each joined onto the step after them:
 * one step that does both, with that step's check. Nothing when there is none to join, or when the step
 * after has no check either (it would leave a doing step unmeasured).
 */
export function joinUnchecked(steps: readonly PlannedStep[]): PlannedStep[] | undefined {
  const out: PlannedStep[] = [];
  let joined = false;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    const next = steps[i + 1];
    if (s.check.kind === "none" && next && next.check.kind !== "none" && DOES.test(withoutChoices(withoutControlNames(`${s.title} ${s.intent}`)))) {
      out.push({ ...next, title: `${s.title}, then ${next.title.charAt(0).toLowerCase()}${next.title.slice(1)}`, intent: `${s.intent.trim().replace(/[.;,]?$/, ".")} Then: ${next.intent.trim()}` });
      i++;
      joined = true;
    } else out.push(s);
  }
  return joined ? out : undefined;
}

/** The checks a fold may carry: measured on what the page shows now (never judged, a file, a sign-in or a video). */
const FOLD_CHECKS: ReadonlySet<string> = new Set(["text_visible", "url_contains", "element_visible", "element_state", "field_value", "title_contains"]);
/** A leading place a sentence names before it says what to look at ("On the product page, read …"). */
const PLACE_LEAD = /^(?:on|in|at|within|from|under|inside)\s+(?:the|this|that|its|their|each|every|a|an|your|my)\b[^,.;:!?]{1,80},\s*/i;
/** Two checks that are the same check, field for field. Pure. */
export function sameCheck(a: Check, b: Check): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

/**
 * A planned step that only looks: every sentence of it starts with a looking or checking verb (looksOnly,
 * or LOOK_TITLE's "confirm", "verify", "make sure"), after a place it names, and nothing in it says to do
 * anything (press, open, type, save, order, book…). Its words are all there is to go on before the run;
 * the run still measures what was done. Pure.
 */
export function onlyLooks(s: Pick<PlannedStep, "title" | "intent">, goal = ""): boolean {
  const all = `${s.title.trim()}. ${s.intent.trim()}`;
  const needs = intentNeeds(s.title, s.intent);
  // Never a step whose words fill in, submit, order, sign in, or name what the browser refuses (delete, buy…):
  // a thing ("the book's price") is read as a thing first.
  if (needs.fill || needs.submit || saysToOrder(all) || SIGNS_IN.test(all) || CONFIRMS_DOING.test(all) || refusedName(asNounBook(all)) || (goal && namesRefusedOf(asNounBook(goal), asNounBook(all)))) return false;
  const sentences = all.split(/[.;!?]+(?=\s|$)|\n+/).map((c) => c.trim()).filter(Boolean);
  if (sentences.some((c) => CHECK_DOES.test(c.slice(PLACE_LEAD.exec(c)?.[0].length ?? 0)))) return false;
  if (looksOnly(s.title, s.intent)) return true;
  const words = withoutChoices(withoutControlNames(all));
  if (TYPES_WORDS.test(words) || SAVES.test(words)) return false;
  const bare = words.split(/[.;!?]+(?=\s|$)|\n+/).map((c) => c.trim()).filter(Boolean);
  return (
    bare.length > 0 &&
    bare.every((c) => {
      const look = c.slice(PLACE_LEAD.exec(c)?.[0].length ?? 0);
      const verb = LOOK_TITLE.exec(look);
      // "Check out", "check off", "check the terms checkbox": a doing in a looking verb's words.
      if (!verb || CHECK_DOES.test(look)) return false;
      return !saysToDo(look.slice(verb[0].length).replace(/^\s+/, " "));
    })
  );
}
/** "Confirm the deletion", "confirm your order": confirming a doing, not checking what a page shows ("confirm the order total is £5"). */
const CONFIRMS_DOING = /\b(?:confirm|complete|finish|finali[sz]e|approve|accept)(?:s|ing)?\s+(?:the\s+|your\s+|my\s+|this\s+|that\s+)?(?:deletion|removal|order|booking|reservation|purchase|payment|cancell?ation|subscription|transfer|submission|changes?|action|request|sign[ -]?up|registration)\b(?!['’]s|\s+(?:is|are|was|were|shows?|reads?|says?|appears?|page|number|total|details?|message|reference|id|status|summary|date|price|amount)\b)/i;
/** "Check" that does something: out, in, off, mark, or a box, toggle, switch or radio to tick. */
const CHECK_DOES = /^check(?:s|ing)?\s+(?:out|in|off|mark)\b|^check(?:s|ing)?\b[^.;]{0,40}?\b(?:check ?box(?:es)?|box(?:es)?|toggles?|switch(?:es)?|radios?)\b/i;

/**
 * A step a look may be folded into: one that only presses or looks. Never a step that types, fills in,
 * submits or saves (needsOf), signs in, orders, books, buys or deletes (refusedName), or whose check is not
 * a measured one of what the page shows: folding a look into a write would measure the look's check in the
 * same breath as the save (an optimistic row still on screen), so that is never done. Pure.
 */
export function foldsInto(s: PlannedStep): boolean {
  if (s.kind || (s as SavedStep).assert || (s as SavedStep).actions) return false;
  if (s.check.kind !== "none" && !FOLD_CHECKS.has(s.check.kind)) return false;
  const words = `${s.title.trim()}. ${s.intent.trim()}`;
  const needs = needsOf(s);
  if (needs.fill || needs.submit || needs.savesFile) return false;
  return !(SIGNS_IN.test(words) || TYPES_WORDS.test(words) || SAVES.test(words) || KEEPS.test(words) || saysToOrder(words) || refusedName(asNounBook(words)));
}

/**
 * One plan shape: a last step that only looks (onlyLooks), with a measured check, is folded into the step
 * before it when that step presses something and writes nothing (foldsInto; never another look), so "open it; then check the price" and "open
 * it and check the price" run and are judged the same. The folded step does both steps' words; its check is
 * the look's, and the step before's check is kept as one it must also meet (PlannedStep.also), unless it is
 * the very same check (only a duplicate inside the folded pair is dropped). Held before is measured on the
 * page as the folded step begins, before the step before's actions. No check is removed or made easier, and a
 * fold that would break a plan rule isn't made. Repeated while the new last step only looks. Pure.
 */
export function foldLooks(steps: readonly PlannedStep[], goal = "", o: Parameters<typeof planProblem>[2] = {}): { steps: PlannedStep[]; folded: number } {
  let plan = [...steps];
  let folded = 0;
  while (plan.length >= 2) {
    const last = plan.at(-1)!;
    const prev = plan.at(-2)!;
    // Only into a step that does something: two looks are left as they are (each is read as a look on its own).
    if (last.kind || (last as SavedStep).actions || last.also?.length || !FOLD_CHECKS.has(last.check.kind) || !onlyLooks(last, goal) || !foldsInto(prev) || onlyLooks(prev, goal) || scrollsToLook(prev.title, prev.intent)) break;
    const kept = [...(prev.also ?? []), ...(prev.check.kind === "none" ? [] : [prev.check])];
    const also = kept.filter((c, k) => !sameCheck(c, last.check) && kept.findIndex((d) => sameCheck(c, d)) === k);
    const merged: PlannedStep = {
      title: `${prev.title.trim()}, then ${last.title.trim().charAt(0).toLowerCase()}${last.title.trim().slice(1)}`,
      intent: `${prev.intent.trim().replace(/[.;,]?$/, ".")} Then: ${last.intent.trim()}`,
      check: last.check,
      ...(also.length ? { also } : {}),
    };
    const next = [...plan.slice(0, -2), merged];
    if (planProblem(next, goal, o)) break;
    plan = next;
    folded++;
  }
  return { steps: plan, folded };
}

/** The values a goal's claim turns on: the card's outcome values, else the goal's own read by code, else its quoted words. */
export function claimValues(goal: string, card?: Pick<GoalCard, "outcomes">): string[] {
  const of = (c?: Pick<GoalCard, "outcomes">) => (c?.outcomes ?? []).map((oc) => oc.value?.trim() ?? "").filter(Boolean);
  const fromCard = of(card);
  if (fromCard.length) return fromCard;
  const byCode = of(cardByCode(goal, ""));
  return byCode.length ? byCode : goalQuotes(goal);
}

/**
 * Every value the claim turns on is a word under 4 letters, with no digit ("B", "A", "on"): a judged check of those
 * can only quote words that short, which the judge's quote rule sets aside (judge.ts), so it can only end NOT SURE.
 * A value with a digit ("75", "$25", "6.12") is never short here: the judge accepts a number the claim names shown
 * beside its label (judge.ts shortQuoteInContext), so its judged check is kept.
 */
export function shortClaimOnly(goal: string, card?: Pick<GoalCard, "outcomes">): boolean {
  const values = claimValues(goal, card);
  return values.length > 0 && values.every((v) => !/\p{N}/u.test(v) && (v.match(/\p{L}/gu) ?? []).length < 4);
}

/** Why a plan kept judged on short values only is asked for once more (planChecked). */
export const SHORT_CLAIM_ASK = "a judged check here can only quote words under 4 letters, which prove nothing: check the goal's own values as text, in the order the goal says they show";

/**
 * One plan, checked before anything runs. A plan the rules refuse (planProblem: a judged check where the
 * goal names what to measure, too many steps...) is sent back once with the reason, and only a second
 * refusal ends the run; except a second plan whose only fault is a judged check where the goal names
 * what to measure: that one is kept and run, its check judged by AI. A step's check that already holds on the start page proves nothing, and
 * checks the start page shows to be guesses: the plan is sent back once for those too, measured on the
 * page the planner saw. That ask only ever replaces the plan: a second one that is unusable, or no
 * answer, leaves the first, whose step is then flagged weak. At most 3 plan asks in all.
 * `heldAgain: false` (the app's Generate): only a refused plan is sent back.
 */
export async function planChecked(ask: (problem?: string) => Promise<PlannedStep[]>, page: Page, o: { goal: string; given?: readonly string[]; measuredOnly?: boolean; vars: Record<string, string>; known: KnownAtStart; mask: (s: string) => string; onAgain?: (words: string) => void; heldAgain?: false; /** The person's notes about the site: a plan may take how from them, never what (goalcheck.ts planOffGoal). */ notes?: string; /** A re-plan or mend that checks a goal token more weakly and couldn't be undone (replanrank.ts): the run may not pass on it. */ onRankDrop?: (why: string) => void; /** The goal's card: its outcome values tell whether a judged check could only quote short words (shortClaimOnly). */ card?: Pick<GoalCard, "outcomes"> }): Promise<PlannedStep[]> {
  // The names of the dropdowns on the page planned on: a goal naming one in any case ("in the select value dropdown") is read by them.
  const dropdowns = (await dropdownsOn(page)).list.map((d) => d.label).filter(Boolean);
  const rules = { ...(o.measuredOnly ? { measuredOnly: true } : {}), ...(o.given ? { given: o.given } : {}), ...(dropdowns.length ? { dropdowns } : {}) };
  const asked = async (problem?: string) => {
    try {
      return await ask(problem);
    } catch (error) {
      throw new CouldNotRun(`the AI couldn't plan the test: ${o.mask(message(error))}`);
    }
  };
  let steps = await asked();
  let asks = 1;
  // Notes say how, never what: a plan about something the goal never says (a task from the notes) is
  // sent back once with why, and one that still is ends the run (it would test what nobody asked).
  if (!o.given) {
    const off = planOffGoal(steps, o.goal, o.notes);
    if (off) {
      o.onAgain?.("Planning again: the plan didn't do what the goal says");
      const again = await asked(o.mask(`Your plan can't be used: ${off}. Your last plan was: ${lastPlan(steps)}`));
      asks++;
      const still = planOffGoal(again, o.goal, o.notes);
      if (still) throw new CouldNotRun(`the AI's plan didn't do what the goal says (${o.mask(still)}). Say the goal in more words: what to do on the site, and what it should show`);
      steps = again;
    }
  }
  /** The plans before the last, for repairPlan; and whether the judged-where-measurable rule was looked past. */
  const plans: PlannedStep[][] = [];
  let lenientUsed = false;
  /** The plan kept was one whose judged check the goal could measure: a plan asked again later is held to the same rules. */
  let lenientKept = false;
  /** A re-plan or mend may not step down (replanrank.ts): the earlier plan's stronger checks of the goal's tokens are put back. */
  const noDown = (before: readonly PlannedStep[], after: PlannedStep[], r: Parameters<typeof planProblem>[2]): PlannedStep[] => {
    const k = noStepDown(before, after, o.goal, (p) => planProblem(p, o.goal, r));
    if (k.kept.length) o.onAgain?.(`Kept the earlier check: ${k.kept.join("; ")}`);
    if (k.left.length) o.onRankDrop?.(dropSaid(k.left));
    return k.steps;
  };
  const problem = planProblem(steps, o.goal, rules);
  if (problem) {
    o.onAgain?.("Adjusting the plan: one step couldn't be checked fairly as planned");
    plans.push(steps);
    steps = noDown(plans.at(-1)!, await asked(o.mask(`Your plan can't be used: ${problem}. Plan again, keeping to that rule.${isMeasurableJudged(problem) ? ` ${MEASURABLE_HINT}.` : ""} Your last plan was: ${lastPlan(steps)}`)), rules);
    let still = planProblem(steps, o.goal, rules);
    // A step with no check that reads as doing something, before a step that has one: it is joined onto
    // that step (both done, the next step's check kept), never left without a check of its own.
    const joined = still ? joinUnchecked(steps) : undefined;
    if (still && joined && !planProblem(joined, o.goal, rules)) {
      o.onAgain?.("Adjusting the plan: a step with no check of its own was joined onto the next one");
      steps = joined;
      still = undefined;
    }
    // Asked again, the planner still judges a step where the goal names what to measure: the plan is
    // kept and run rather than the run ending. That check stays judged by AI (labelled so everywhere),
    // and every rule about a judged pass still holds (a write passed by the judge alone is not sure).
    // Only that one rule is looked past: anything else still wrong ends the run.
    // A plan that, that rule looked past, breaks another one is asked for once more, with that rule's
    // words: a third and last plan ask, which leaves out the start-page ask below.
    if (still && isMeasurableJudged(still)) {
      const lenient = { ...rules, judgedWhereMeasurable: true as const };
      const keep = (plan: PlannedStep[]) => {
        lenientKept = true;
        o.onAgain?.("Kept the plan: one check the goal could measure will be judged by AI from the page instead");
        steps = plan;
        still = undefined;
      };
      const other = planProblem(steps, o.goal, lenient);
      const keepable = !other ? steps : joined && !planProblem(joined, o.goal, lenient) ? joined : undefined;
      if (keepable && shortClaimOnly(o.goal, o.card)) {
        // Every value the claim turns on is under 4 letters: kept judged, it could only end NOT SURE. The third
        // and last ask is spent on a measured check of those values; a plan that is still judged is kept as before.
        o.onAgain?.("Adjusting the plan: a judged check of words this short can't show anything");
        plans.push(steps);
        const third = noDown(plans.at(-1)!, await asked(o.mask(`Your plan can't be used: ${SHORT_CLAIM_ASK}. Plan again, keeping to that rule. Your last plan was: ${lastPlan(steps)}`)), rules);
        // That plan is the last ask, so the start-page ask below is skipped: its checks are held to that ask's rules
        // here instead. A short check that already holds on the start page, or words the goal didn't give, proves
        // nothing: the judged plan is kept, which can only end NOT SURE.
        const thirdWeak = async () => o.heldAgain !== false && ((await heldAtStart(page, third, o.vars)).length > 0 || checkGuesses(third, o.goal, o.known).length > 0);
        if (!planProblem(third, o.goal, rules) && (await thirdWeak())) {
          o.onAgain?.("Kept the plan: the measured check of words this short already held on the start page, or used words the goal didn't give");
          keep(keepable);
        } else if (!planProblem(third, o.goal, rules)) {
          steps = third;
          still = undefined;
        } else if (!planProblem(third, o.goal, lenient)) keep(third);
        else keep(keepable);
        asks = 3;
      } else if (!other) keep(steps);
      else if (joined && !planProblem(joined, o.goal, lenient)) keep(joined);
      else {
        o.onAgain?.("Adjusting the plan: one step couldn't be checked fairly as planned");
        lenientUsed = true;
        plans.push(steps);
        const third = noDown(plans.at(-1)!, await asked(o.mask(`Your plan can't be used: ${other}. Plan again, keeping to that rule. Your last plan was: ${lastPlan(steps)}`)), lenient);
        const left = planProblem(third, o.goal, lenient);
        if (!left) keep(third);
        else {
          still = left;
          steps = third;
        }
        asks = 3;
      }
    }
    // Still breaking a rule: mended by the tester where that can be done honestly (repairPlan), the
    // last plan first, then the ones before it; only a plan nothing mends ends the run.
    if (still) {
      const lenient = lenientUsed ? { ...rules, judgedWhereMeasurable: true as const } : rules;
      for (const plan of [steps, ...[...plans].reverse()]) {
        const fixed = repairPlan(plan, o.goal, lenient);
        if (!fixed) continue;
        o.onAgain?.(`Kept the plan, mended: ${fixed.mended.join("; ")}`);
        steps = noDown(plan, fixed.steps, lenient);
        still = undefined;
        break;
      }
    }
    if (still) throw new CouldNotRun(`the AI's plan wasn't usable: ${o.mask(still)}`);
  }
  // A question's plan (answer.ts): no judged check, no check that guesses the answer. Sent back once with why;
  // one that still guesses is mended with no second ask, since a FACT verdict rests on the answer gate, not on it.
  const q = questionOf(o.goal);
  const asksWhy = q && questionPlanProblem(steps, q, o.goal);
  if (q && asksWhy) {
    o.onAgain?.("Adjusting the plan: a question's check guessed the answer");
    const again = await asked(o.mask(`Your plan can't be used: ${asksWhy}. Plan again, keeping to that rule. Your last plan was: ${lastPlan(steps)}`));
    asks++;
    if (!planProblem(again, o.goal, rules)) steps = again;
    const mended = mendGuessedChecks(steps, q, o.goal);
    if (mended.mended.length) o.onAgain?.(`Kept the plan, mended: ${mended.mended.join("; ")}`);
    steps = mended.steps;
  }
  steps = placeValueChecks(steps, o.goal);
  // The app's planner (heldAgain: false) shows those on the cards instead (lintPlan), with no second ask,
  // and its cards stay as planned (each card's own check, as the person sees and edits it).
  // One plan shape (foldLooks), after every ask and mend: a last step that only looks is folded into the step before.
  // A question's plan asked again later keeps the question's rules: a check that guesses the answer is mended again.
  const shaped = (plan: PlannedStep[]) => {
    const kept = q ? mendGuessedChecks(plan, q, o.goal) : { steps: plan, mended: [] };
    if (kept.mended.length) o.onAgain?.(`Kept the plan, mended: ${kept.mended.join("; ")}`);
    return o.heldAgain === false ? kept.steps : foldLooks(kept.steps, o.goal, lenientKept || lenientUsed ? { ...rules, judgedWhereMeasurable: true as const } : rules).steps;
  };
  if (o.heldAgain === false || asks >= 3) return shaped(steps);
  const held = await heldAtStart(page, steps, o.vars);
  const guesses = checkGuesses(steps, o.goal, o.known);
  if (held.length || guesses.length) {
    o.onAgain?.(held.length ? "Adjusting the plan: one step's check was already true on the start page, so it wouldn't prove anything" : "Adjusting the plan: one step's check used words the goal didn't give");
    const said = [held.length ? heldProblem(steps, held, o.goal) : "", guesses.length ? `${guesses.join(". ")}.${held.length ? "" : ` Your last plan was: ${lastPlan(steps)}`}` : ""].filter(Boolean).join(" Also: ");
    const again = await ask(o.mask(said)).catch(() => undefined);
    const againRules = lenientKept ? { ...rules, judgedWhereMeasurable: true as const } : rules;
    if (again && !planProblem(again, o.goal, againRules) && !replanDropsMore(steps, again, o.goal) && !planOffGoal(again, o.goal, o.notes)) {
      // A plan asked again over a check that held (or guessed) may not trade a goal token's check down:
      // its weaker checks get the first plan's back; one that can't be mended so leaves the first plan.
      const k = noStepDown(steps, placeValueChecks(again, o.goal), o.goal, (p) => planProblem(p, o.goal, againRules));
      if (!k.left.length) {
        if (k.kept.length) o.onAgain?.(`Kept the earlier check: ${k.kept.join("; ")}`);
        steps = k.steps;
      } else o.onAgain?.(`Kept the first plan: the plan asked again checked the goal less strictly (${dropSaid(k.left)})`);
    }
    // A step that only goes to another page whose check still holds here (its link's name in the menu): checked by the address that link opens instead.
    const heldNow = await heldAtStart(page, steps, o.vars);
    if (heldNow.length) {
      const nav = await navChecksOffStart(page, steps, heldNow);
      if (nav.mended.length) {
        o.onAgain?.(`Kept the plan, mended: ${nav.mended.join("; ")}`);
        steps = nav.steps;
      }
    }
  }
  return shaped(steps);
}

/** Words of a goal that name a place on the page that is not a control (where a value it states is shown). */
const VALUE_PLACE = /\b(summary|table|panel|section|sidebar|list|row|region|receipt|invoice|header|footer)\b/i;
/** A value a goal states: an amount of money, a percentage, or a decimal number. */
const STATED_VALUE = /[$€£¥]\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?%|\d[\d,]*\.\d+/g;

/**
 * A check on a control whose name carries a value the goal states, in words the goal never says ("Pay
 * $42.00" for "check the order summary total is $42.00"), where the goal names another place for it (a
 * summary, a table, a panel) and no button or link at all: the planner tied the goal's value to a control
 * the goal never names. It is measured as the goal says it instead: the value shown on the page
 * (text_visible). A goal that names the control ("the Pay button says $42.00") or no place ("the order
 * total is $42.00") keeps its check. Only ever swaps the control for the goal's own value. Pure.
 */
export function placeValueChecks(steps: readonly PlannedStep[], goal: string): PlannedStep[] {
  if (!VALUE_PLACE.test(goal) || /\b(button|link|tab|menu)\b/i.test(goal)) return [...steps];
  const goalWords = new Set(goal.toLowerCase().match(/\p{L}+/gu) ?? []);
  return steps.map((s) => {
    const c = s.check;
    if (c.kind !== "element_visible" || !["button", "link", "menuitem", "tab"].includes(c.role) || !c.name) return s;
    const value = (c.name.match(STATED_VALUE) ?? []).map((v) => v.trim()).find((v) => goal.includes(v));
    if (!value) return s;
    const extra = (c.name.replace(value, " ").toLowerCase().match(/\p{L}{2,}/gu) ?? []).filter((w) => !goalWords.has(w));
    if (!extra.length) return s;
    return { ...s, check: { kind: "text_visible", text: value } };
  });
}

/**
 * The plan asked again over a held or guessed check drops what the first one kept: the goal asks for
 * something saved or made, the first plan has a step that saves it and the second has none ("Enter the
 * workspace name", checked by the next wizard page, and nothing more). Such an answer is never taken:
 * the first plan stays, its guessed check flagged as it would be. Nor one with fewer checks of what the
 * page shows (contentChecks) when the goal asks to check what it shows (verifyClause). Pure.
 */
export function replanDropsMore(first: readonly PlannedStep[], again: readonly PlannedStep[], goal: string): boolean {
  return (planDropsSave(again, goal) && !planDropsSave(first, goal)) || (verifyClause(goal) !== undefined && contentChecks(again) < contentChecks(first));
}

/** What the planner could know on the start page: every word in it (hidden ones too) and every address it links to. */
export interface KnownAtStart {
  text: string;
  addresses: string;
  /** The first part of the addresses the page's own links go to, most common first ("/products/"), for the planner. */
  paths: string[];
}

/** Read on the start page for checkGuesses: its words (with what its snapshot names) and its link addresses. */
export async function knownAtStart(page: Page, snapshot: string): Promise<KnownAtStart> {
  const k = await page
    .evaluate(() => ({ text: (document.body?.textContent ?? "").slice(0, 400_000), hrefs: [...document.querySelectorAll("a[href]")].slice(0, 5000).map((a) => a.getAttribute("href") ?? "").join(" ") }))
    .catch(() => ({ text: "", hrefs: "" }));
  const counts = new Map<string, number>();
  const here = page.url();
  for (const href of k.hrefs.split(" ")) {
    try {
      const u = new URL(href, here);
      if (u.origin !== new URL(here).origin) continue;
      const first = u.pathname.split("/").filter(Boolean)[0];
      if (!first || first.length > 40) continue;
      const part = `/${first}${u.pathname.length > first.length + 1 ? "/" : ""}`;
      counts.set(part, (counts.get(part) ?? 0) + 1);
    } catch {
      // not an address
    }
  }
  const paths = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([p]) => p);
  return { text: norm(`${k.text} ${snapshot} ${await page.title().catch(() => "")}`), addresses: norm(`${here} ${k.hrefs}`), paths };
}

const wordsIn = (s: string) => norm(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
/** A word without its plain endings ("manually" → "manual", "invoices" → "invoice"). */
const stem = (w: string) => w.replace(/(ally|ly|ies|es|s|ed|ing)$/, "") || w;
/** Words that say a save happened: a check made of them is the outcome, not the form. */
const OUTCOME_WORDS = /\b(saved|added|created|submitted|sent|posted|published|success|successful(ly)?|thank(s| you)|confirmed|done|recorded|updated|complete(d)?)\b/i;

/** The phrases a step's intent says it types: quoted after "type", "enter", "fill" or "search for", or the word right after. */
export function typedBy(intent: string): string[] {
  const out: string[] = [];
  const verb = /\b(?:type|types|typing|enter|enters|fill(?:s)?(?: in)?|search(?:es)? for|look(?:s)? up)\s+(?:in\s+)?(?:"([^"]+)"|“([^”]+)”|'([^']+)'|([^"“”',.;:]+))/gi;
  for (const m of intent.matchAll(verb)) {
    // Unquoted: the first word, and the capitalised ones after it ("Alan Turing into the box").
    const bare = m[4]?.trim().split(/\s+/) ?? [];
    const upTo = bare.findIndex((w, k) => k > 0 && !/^[A-Z0-9]/.test(w));
    const said = (m[1] ?? m[2] ?? m[3] ?? bare.slice(0, upTo < 0 ? bare.length : upTo).join(" ")).trim();
    if (said && !/^(the|a|an|it|its|into|in|your|their|this|that)$/i.test(said)) out.push(said);
  }
  return out;
}

/**
 * What is wrong with a plan's checks that the start page can tell, measured with no AI: a check on
 * the words its own step types (a search box and its address show them whatever the site does), an
 * address part the planner can't have seen (not in the goal, the start address or any link on the
 * page), or words that are the goal's in a form the site may never write ("downloaded" for "Download").
 * It only ever sends a plan back once, like a check that already holds: no check is relaxed.
 */
export function checkGuesses(steps: readonly PlannedStep[], goal: string, known: KnownAtStart): string[] {
  const out: string[] = [];
  const g = norm(goal);
  const goalWords = wordsIn(goal).filter((w) => w.length >= 4);
  for (const [i, s] of steps.entries()) {
    const c = s.check;
    if (c.kind === "signed_in" || c.kind === "every_item" || (!("text" in c) && c.kind !== "element_visible" && c.kind !== "element_state" && c.kind !== "field_value")) continue;
    // A save step checked by the state it sets itself (the box it ticks, the option it picks): sent back, whatever its name.
    if (c.kind === "element_state" && checksOwnWords(s)) {
      out.push(`step ${i + 1}'s check (${expected(c)}) is a state the step sets itself before it saves (the box it ticks, the option it picks): the form shows that before anything is saved, so it proves nothing. Check what shows once it is saved: a success message, the new entry in its list, or its own page`);
      continue;
    }
    if (c.kind === "element_state") continue;
    const text = "text" in c ? c.text : c.kind === "field_value" ? c.value : c.name;
    const t = norm(text);
    if (!t) continue;
    const said = `step ${i + 1}'s check (${expected(c)})`;
    // A step that saves, checked by a word of its own (the option it picks, the form, the button): the
    // form shows that before anything is saved ("Draft" on a form whose heading already says "New draft").
    if (checksOwnWords(s)) {
      out.push(`${said} is the step's own words (the option it picks, the form or the button): the form shows them before anything is saved, so it proves nothing. Check what shows once it is saved: a success message, the new entry in its list, or its own page${c.kind === "text_visible" ? "; or a judged check about that" : ""}`);
      continue;
    }
    const typed = typedBy(s.intent);
    // The last step's check must prove the goal: when the goal's only word for the result is what
    // is typed, it stays (and the run flags it as proving little) rather than become a guess.
    if (i < steps.length - 1 && typed.some((v) => norm(v).includes(t) || (c.kind === "url_contains" && typedInUrl(text, v)))) {
      out.push(`${said} is the words the step types itself: a search box, and often the address and title, show them whatever the site does. A search on the way to a result may have check none, with the next step checking what the result shows`);
      continue;
    }
    if (c.kind === "url_contains") {
      const fromGoal = g.includes(t) || wordsIn(text).every((w) => g.includes(w));
      if (!fromGoal && !known.addresses.includes(t)) out.push(`${said} is an address part that isn't in the goal, the start address or any link on the page: a guess about a page you haven't seen. Use a word of the goal, or an address part a link in the snapshot shows`);
      continue;
    }
    // A check on a delete control named only by the goal's word, on a step on the way, that the page
    // hasn't shown ("Open the item", checked by a "Delete" button nobody saw): a guess, sent back once.
    if (i < steps.length - 1 && (c.kind === "text_visible" || (c.kind === "element_visible" && CONTROL_ROLES.test(c.role))) && removingOnly(text) && g.includes(t) && !known.text.includes(t)) {
      out.push(`${said} is a control named only by the goal's own word ("${text}"), which the page hasn't shown: the goal's verb is not a control name you have seen, and ${DELETE_NEVER}. Give that step check none, and let the next step's check show what it led to`);
      continue;
    }
    if (g.includes(t) || known.text.includes(t)) continue;
    const variant = wordsIn(text).find((w) => !g.includes(w) && !known.text.includes(w) && goalWords.some((gw) => gw !== w && (w.startsWith(gw.slice(0, Math.max(4, gw.length - 2))) || gw.startsWith(w.slice(0, Math.max(4, w.length - 2))))));
    if (variant) out.push(`${said} writes the goal's word in a form ("${variant}") that isn't on the page or in the goal: the site may write it differently. Use the goal's own words, words on the page, or the address or title`);
  }
  // The goal asks to add or save something and no step fills it in and saves it (the planner dropped
  // the save: "Open add invoice" alone, checked by the page it opens). Sent back once; if it stays, the
  // run can't pass on its checks alone (the goal judge must confirm it).
  if (planDropsSave(steps, goal)) out.push(`the goal asks for something to be added or saved, and no step fills it in and saves it: plan that as one step (made-up test values where the goal gives none, then its save or add button pressed), checked by what shows once it is saved`);
  const partWay = endsPartWay(steps, goal);
  if (partWay) out.push(partWay);
  return out;
}

const STEP_ORDINALS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
const STEP_NUMBERS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/**
 * The plan's last step is checked by the flow's own progress line part-way ("Step 2 of 5"): the plan
 * stops on a page before the flow's last one (a five-step wizard planned as its first page only), so its
 * checks can't show the goal done. Said for the planner (sent back once; a plan asked again that is no
 * better leaves the first). Never when the goal itself asks to reach that step ("go to step 2", "the
 * second step"). Pure.
 */
export function endsPartWay(steps: readonly PlannedStep[], goal: string): string | undefined {
  const c = steps.at(-1)?.check;
  if (!c || (c.kind !== "text_visible" && c.kind !== "element_visible")) return undefined;
  const text = c.kind === "text_visible" ? c.text : (c.name ?? "");
  const m = /\bstep\s+(\d{1,2})\s*(?:of|\/)\s*(\d{1,2})\b/i.exec(text);
  if (!m) return undefined;
  const k = Number(m[1]);
  const total = Number(m[2]);
  if (!(k >= 1 && k < total)) return undefined;
  const g = goal.toLowerCase();
  const names = [String(k), STEP_NUMBERS[k], STEP_ORDINALS[k]].filter((w): w is string => Boolean(w));
  const asked = names.some((w) => new RegExp(`\\b(?:step|page|stage|screen)\\s+${w}\\b|\\b${w}\\s+(?:step|page|stage|screen)\\b`).test(g));
  if (asked) return undefined;
  return `the last step's check (${expected(c)}) is the flow's own progress line part-way (step ${k} of ${total}): the plan stops before the flow's last page, so its checks can't show the goal done. Plan every page through to the last one and its finish or submit press, checked by what shows once it is finished`;
}

/** Said wherever a delete control matters (act.ts removeAllowed is the one exception). */
export const DELETE_NEVER = "this tester never presses delete unless the test's own setup made the thing, or the goal's own words name that delete";

/**
 * The deletes this run may press because the goal's own words ask for them (act.ts goalRemoves): none in
 * a visitor's test, nor with the person's own account on a site that isn't theirs.
 */
export function goalRemoveAsks(o: { goal: string; visitor?: boolean; secrets?: unknown; notOwned?: boolean }): GoalRemove[] {
  return o.visitor || (o.secrets && o.notOwned) ? [] : goalRemoves(o.goal);
}

/** Said in the run's log and its result when a delete was pressed because the goal asked for it. */
export function goalDeleteNote(name: string): string {
  return `pressed a delete control ("${name}") because the goal's own words ask for that delete`;
}

/** Roles of a control a person presses (an element_visible check on one). */
const CONTROL_ROLES = /^(button|link|menuitem|menuitemcheckbox|menuitemradio|option|tab|switch|checkbox|radio|combobox)$/i;
/** A judged claim about a control, not about what a page says. */
const CONTROL_WORDS = /\b(button|link|menu ?item|option|icon|control)s?\b/i;
/** A step led by one of these only looks ("Check the Delete button is disabled"): it presses nothing. */
const LOOKS_ONLY = /^(check|verify|confirm|see|look|ensure|assert|make sure|expect|observe|inspect|view|read|note|find|is|are)\b/i;

/**
 * Whether a step's own words lead to pressing a delete control: led by the delete verb ("Delete the
 * item", "Remove it"), or saying to press one ("Open its menu and press Delete"). Never a step that only
 * looks, or a delete word that trips another rule too (paying, sending).
 */
export function pressesDelete(s: { title: string; intent: string }): boolean {
  return [s.title, s.intent].some((said) => {
    const w = said.replace(/\s+/g, " ").trim().replace(/^((then|now|and|next|finally|first)\b[\s,]*)+/i, "");
    if (!w || LOOKS_ONLY.test(w)) return false;
    if (removingOnly(/^\S+/.exec(w)?.[0] ?? "")) return true;
    return [...w.matchAll(/\b(press|click|tap|hit|choose|select|use)\s+(?:on\s+)?(?:the\s+|its\s+|a\s+|an\s+)?["'\u201c]?([^\s"'\u201d.,;]+(?:\s+[^\s"'\u201d.,;]+){0,2})/gi)].some((m) => removingOnly(m[2]!));
  });
}

/** The words of a check on a delete control (an element_visible on a control, or a judged claim about one), or nothing. */
export function deleteControlCheck(c: PlannedStep["check"]): string | undefined {
  if (c.kind === "element_visible") return CONTROL_ROLES.test(c.role) && removingOnly(c.name) ? c.name : undefined;
  if (c.kind === "judged") return CONTROL_WORDS.test(c.claim) && removingOnly(c.claim) ? c.claim : undefined;
  return undefined;
}

/**
 * A check that didn't hold, on a delete control that this step (or the next, which
 * it leads straight to) means to press, which the tester never presses unless the test's own setup made
 * the thing: BLOCKED, never FAIL, as no ending could have shown deleting works. Not for a step that only
 * looks ("check the Delete button is disabled" keeps its FAIL), a control an After may press
 * (removeAllowed), or the run's own typed words.
 */
export function deleteCheckBlocked(steps: readonly { title: string; intent: string }[], i: number, check: PlannedStep["check"], o: { mayRemove?: readonly string[]; typed?: readonly string[]; goalRemove?: readonly GoalRemove[] } = {}): "own" | "next" | false {
  const words = deleteControlCheck(check);
  const s = steps[i];
  if (!words || !s) return false;
  if (removeAllowed(words, o.mayRemove, `${s.title} ${s.intent}`)) return false;
  // A delete the goal's own words ask for is pressed (act.ts goalRemoveAllows): the step that presses it is
  // measured as any other; a step on the way, checked by it, is still NOT SURE (it may be in a row's menu).
  if (goalRemoveAllows(check.kind === "element_visible" ? check.name : words, o.goalRemove)) return !pressesDelete(s) && steps[i + 1] && pressesDelete(steps[i + 1]!) ? "next" : false;
  // Only for the run's own typed words (an item it named "Remove me"): not a delete control.
  const rest = (o.typed ?? []).filter((v) => v.trim().length >= 3).reduce((x, v) => x.split(v.trim()).join(" ").split(v.trim().toLowerCase()).join(" "), words);
  if (!removingOnly(rest)) return false;
  if (pressesDelete(s)) return "own";
  // Only the next step presses it: this step only looks, and a delete control missing where it should be
  // can be a real bug (a permission lost), so it is never BLOCKED; but it may be elsewhere on the site
  // (a row's menu, the item's own page), which the tester can't settle without pressing: NOT SURE.
  const next = steps[i + 1];
  return next && pressesDelete(next) ? "next" : false;
}

/**
 * A step that saves, checked by words of its own (the option it picks, the form, the button): the form
 * shows them before anything is saved ("Draft" on a form whose heading already says "New draft"). checkGuesses sends
 * such a plan back; a saved test with one was recorded under older rules (staleSteps).
 */
export function checksOwnWords(s: PlannedStep): boolean {
  const c = s.check;
  if (!needsOf(s).submit) return false;
  // A control's state the step can set itself (ticked, chosen, pressed, opened): whatever it is named, the form shows it before the save.
  if (c.kind === "element_state") return SETTABLE_STATES.has(c.state);
  if (c.kind !== "text_visible" && c.kind !== "element_visible" && c.kind !== "field_value") return false;
  const text = c.kind === "text_visible" ? c.text : c.kind === "field_value" ? c.value : c.name;
  if (!norm(text) || OUTCOME_WORDS.test(text)) return false;
  const own = new Set(wordsIn(`${s.title} ${s.intent}`).map(stem));
  const words = wordsIn(text).filter((w) => w.length >= 3);
  return words.length > 0 && words.every((w) => own.has(stem(w)));
}

/** A {name} anywhere in these words: the test types a --var value. */
const usesVar = usesPlaceholder;

/** A stored value's name that is who the account is, not a secret: shown by a signed-in page's own words. */
const IDENTITY_NAME = /(^|\.)(username|user|email|login|name|phone)$/i;

/** How long a signed-in run's video shows its "Signed in as …" card before the site opens. */
export const SIGNED_IN_CARD_MS = 1200;

/**
 * An action that types (or opens) a stored value: a {name} in what it types or the address it opens,
 * or any value the masker hides typed as itself. The cover's card is up while it is done.
 */
export function typesStored(action: { type: string; value?: string; url?: string }, known: readonly (readonly [string, string])[] = []): boolean {
  const said = action.type === "fill" || action.type === "type" ? (action.value ?? "") : action.type === "navigate" ? (action.url ?? "") : "";
  if (!said) return false;
  return usesVar(said) || known.some(([, v]) => v.length >= 3 && said.includes(v));
}

/**
 * An action that types more than a username or an email: a password, a code, a key or a --var (by its
 * {name}, or typed as itself). While it is typed, any change in the page's own words puts the card up.
 */
export function typesSecret(action: { type: string; value?: string; url?: string }, known: readonly (readonly [string, string])[] = []): boolean {
  const said = action.type === "fill" || action.type === "type" ? (action.value ?? "") : action.type === "navigate" ? (action.url ?? "") : "";
  if (!said) return false;
  if (placeholderNames(said).some((n) => !IDENTITY_NAME.test(n))) return true;
  return known.some(([name, v]) => v.length >= 3 && !IDENTITY_NAME.test(name) && said.includes(v));
}

/** The sign-in's own video, in a signed-in run's folder. */
export const SIGN_IN_VIDEO_FILE = "sign-in.webm";

/** What the result says about a video with stored values in it: boxes as dots, where the sign-in is, what a card stands in for. */
export function videoNote(n: { signedIn?: boolean; signInVideo?: boolean; masked?: number; carded?: number }): string {
  const parts: string[] = [];
  if (n.signedIn) parts.push(n.signInVideo ? `${SIGN_IN_OWN_VIDEO} (${SIGN_IN_VIDEO_FILE}); this one opens on a card saying who it's signed in as.` : `${SIGN_IN_SAVED}, so there is no sign-in to show: the video opens on a card saying who it's signed in as.`);
  if (n.masked) parts.push(VIDEO_DOTS);
  if (n.carded) parts.push(`A card stands in for ${n.carded === 1 ? "the stored value" : `${n.carded} stored values`} typed where the box couldn't be masked first.`);
  parts.push(VIDEO_CARD, VIDEO_STILL_SHOWS);
  return parts.join(" ");
}

/**
 * Whether a step's check already holds right before a slide. The box typed into is blurred first (and
 * the page given a moment) so a readout that only updates on change or blur shows the typing's effect now,
 * not after the slide takes focus. A check that couldn't be measured counts as held (the typing isn't forgiven).
 */
export async function heldBeforeSlide(page: Page, check: Check): Promise<boolean> {
  await page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (a && a !== document.body && typeof a.blur === "function") a.blur();
  }).catch(() => {});
  await page.waitForTimeout(150).catch(() => {});
  return measuredHeld(await verify(page, check, 0).catch(() => undefined));
}

export async function runTest(o: RunOptions): Promise<RunOutcome> {
  // A *.localhost or *.test start address is looked up before any local loosening may hold for it (act.ts localShopHost).
  await primeLocalHost(o.url).catch(() => false);
  // A visitor's saved test replays as a visitor.
  if (o.saved?.visitor && !o.visitor) o = { ...o, visitor: true };
  // A guide stops before its last irreversible press (D3): no local-address buy or order either.
  if (o.guide && o.localShop) o = { ...o, localShop: false };
  // A saved test replays at its own screen size (viewport.ts), unless this run was given one.
  if (o.saved?.viewport && !o.viewport) o = { ...o, viewport: viewportOf(o.saved.viewport) };
  // A saved test recorded under older rules whose steps can't do what they say (or whose save is checked
  // by its own words) isn't replayed into a NOT SURE: with an AI it is planned again from its goal, once,
  // under today's rules (every check of a fresh plan, the account as before). Not on another address
  // (--url in a suite: nothing there is healed or saved), and never over steps the person wrote (their
  // Assert steps and own checks: a plan from the goal knows nothing of them, so it would drop them).
  // The person's notes, as the saved test's identity keeps them: a digest of their masked words (notes.ts).
  const notesId = notesDigest(o.siteNotes ? (o.masker ?? masker(o.vars ?? {}))(tidyNotes(o.siteNotes)) : undefined);
  // A saved test that stops before a guide's last press (holdsStop) is never healed and never planned again, in any
  // run: an AI finding "the control that has gone", or a plan from the goal, could press what the stop keeps unpressed.
  const stopHeld = holdsStop(o.saved);
  const re = o.saved ? replanOf(o.saved, { ...(o.ownChecks ? { ownChecks: o.ownChecks } : {}), ...(o.ownedCards ? { owned: true } : {}), ai: Boolean(o.brain) && !stopHeld, ...(o.noHeal ? { noHeal: true } : {}), notes: notesId }) : undefined;
  const stale = re?.stale;
  if (o.saved && re?.why) {
    const { saved: _stale, ownChecks: _own, ownedCards: _cards, ...fresh } = o;
    o = { ...fresh, replanned: re.why };
  }
  /** Goal tokens a re-plan or mend checked more weakly than the plan before it, which couldn't be undone (replanrank.ts): such a run can't pass. */
  const rankHeld: string[] = [];
  /** The stale saved steps of a replay that wasn't planned again (no AI, another address, or steps the person wrote), by place. */
  const staleAt = new Map((o.saved && stale ? stale.steps : []).map((x) => [x.i, x.why]));
  const staleSays = staleFix({ ai: Boolean(o.brain), ...(o.noHeal ? { noHeal: true } : {}), owned: Boolean(re?.owned) });
  // A visitor is signed out: a saved session (test --setup's) is never loaded into a visitor's test,
  // whoever asked, so its clicks can't act on the person's own account.
  if (o.visitor && o.storageState) {
    const { storageState: _signedIn, ...signedOut } = o;
    o = signedOut;
  }
  // Project files (files.ts): an "@file" the goal or its steps name that the folder doesn't have is
  // BLOCKED PROJECT_FILE_MISSING before anything is opened, never a guess or a sample.
  const fileWords = [o.goal, ...(o.given ?? []), ...(o.saved?.steps ?? []).flatMap((s) => [s.title, s.intent])].join("\n");
  const missingFiles = missingProjectFiles(o.projectFiles, fileWords);
  if (missingFiles.length) {
    const why = projectFileMissingWords(missingFiles);
    const step: StepResult = { n: 1, title: o.goal, intent: o.goal, check: { kind: "none" }, verdict: "blocked", reason: why, actions: [], ms: 0, at: 0 } as StepResult;
    o.on?.({ type: "stepEnd", step });
    return { result: { goal: o.goal, url: o.url, verdict: "blocked", code: "PROJECT_FILE_MISSING", steps: [step], passed: 0, ms: 0, startedAt: new Date().toISOString(), actions: 0, friction: [] } as TestResult };
  }
  /** The project files the actor is told of (names only): only when the goal or its steps name an "@file". */
  const filesTold = fileMentions(fileWords, listProjectFiles(o.projectFiles).map((f) => f.name)).length ? listProjectFiles(o.projectFiles).map((f) => f.name).slice(0, 50) : [];
  if (o.payments && o.visitor) throw new CouldNotRun("a visitor's test never pays: payments are only for a test of a site marked as yours");
  /** The run's pay state (one final pay press per run), or nothing when it may not pay. */
  const pay = o.payments && !o.visitor ? { owned: o.payments.owned, finalPresses: o.payments.finalPresses ?? { n: 0 } } : undefined;
  const maxActions = o.maxActions ?? DEFAULTS.maxActions;
  const maxPerStep = o.maxPerStep ?? DEFAULTS.maxPerStep;
  const allowHosts = o.allowHosts ?? [];
  // A copy: test credentials a page shows (testcreds.ts) are this run's alone, never the caller's.
  const vars = { ...(o.vars ?? {}) };
  const mask = o.masker ?? masker(vars);
  if (o.masker) for (const [name, value] of Object.entries(vars)) mask.add(name, value);
  /** The accessibility scan: each same-site page the run reaches, once, measured with no AI (a11y.ts). Read only. */
  const a11y = new A11yLog(mask);
  /** Scans the page as it is now, unless it is another site's or a bot check stands in front of it. Never throws. */
  const scanA11y = async (p: Page) => {
    if (walled || !sameSite(p.url())) return;
    await a11y.scan(p).catch(() => undefined);
  };
  // Every account value is known to the masker before anything is looked at, so the first look, the
  // plan and every ask after it see {admin.username}, never the value.
  const secretNames = o.secrets ? o.secrets.names().filter((n) => o.secrets!.has(n)) : [];
  for (const name of secretNames) {
    const value = o.secrets!.peek?.(name) ?? o.secrets!.get(name);
    if (value) mask.add(name, value, true);
  }
  // The owner's tokens are never shown either, in any form.
  for (const value of o.owner?.values ?? []) mask.add("site.access", value, true);
  // Card values are test numbers, but never shown either (the masker knows secrets by name only).
  if (pay) for (const n of ["card", "cvc", "expiry"]) if (vars[n]) mask.add(n, vars[n], true);
  /** A value by its placeholder, at type time: a --var, or an account's (told to the masker first). */
  const lookup = (name: string): string | undefined => {
    if (name in vars) return vars[name];
    const value = o.secrets?.has(name) ? o.secrets.get(name) : undefined;
    if (value) mask.add(name, value, true);
    return value;
  };
  const guard = o.signInGuard ?? newSignInGuard();
  /** The person's notes as every ask sees them: masked now, every value known (notes.ts). */
  const notes = o.siteNotes && tidyNotes(o.siteNotes) ? mask(tidyNotes(o.siteNotes)) : undefined;
  const planNotes = [notes ? fenceNotes(notes, "plan") : "", o.knownRoute ? mask(o.knownRoute) : ""].filter(Boolean).join("\n\n") || undefined;
  /** Recovery tries after a refusal the site explained, the whole run's (recover.ts). */
  const recoveries: NonNullable<TestResult["recoveries"]> = [];
  /** The choice controls (selects, radio groups) the run's looks showed, by label, as last seen: the form may be a page or a step back when the site refuses it (recover.ts). */
  const choices = new Map<string, Choice>();
  /** The names the AI may write as {name}: never a value. */
  const typeNames = [...Object.keys(vars), ...secretNames.filter((n) => !(n in vars))];
  /** Each step's last stepEnd sent, as JSON: an end-of-run relabel that changes nothing about it isn't sent again (a second, identical row). */
  const ended = new Map<number, string>();
  const emit = (e: TestEvent) => {
    if (e.type === "stepEnd") {
      const said = JSON.stringify(e.step);
      if (ended.get(e.step.n) === said) return;
      ended.set(e.step.n, said);
    } else if (e.type === "step") ended.delete(e.n);
    o.on?.(e);
  };
  const begun = Date.now();
  let deadline = begun + (o.minutes ?? DEFAULTS.minutes) * 60_000;
  const browser = o.browser ?? (await launch(o.headed ?? false));
  /** An embedded page's address on the test's site: only then are its elements offered. */
  const sameSite = (u: string) => onSite(u, o.url, allowHosts);
  /** Every address the recorded page went to, and the last: where the run ended. */
  const urls: { t: number; url: string }[] = [];
  let endUrl: string | undefined;
  let startWarning: string | undefined;
  /** What the run noticed on a page that didn't decide any verdict (a value never filled in, away from what was checked). */
  const pageNotes: string[] = [];
  /** Every value the run typed, kept for the PASS's kind (a check that found only the test's own typing). */
  let typedAll: string[] = [];
  /** The plan as it ran, for its label notes (steplabel.ts). */
  let labelPlan: readonly PlannedStep[] = [];
  /** Where the run began, once the start page opened: a reach-only pass must have moved from it. */
  let startedOn = "";
  /** What the start page showed when the run began (pageSig): a bounce back with a query added shows the same. */
  let startSig: string | undefined;
  /** The names of the controls on the page each click was made on (the press's siblings), in order. */
  const pressSiblings: string[][] = [];
  /** The goal card's outcomes, read on the start page and before each action (outcome.ts), and its final check. */
  /** How the goal reads as a question (answer.ts): a FACT is answered from the end page, a HOW-TO by its route. */
  const question = questionOf(o.goal);
  /** A goal that asks to be given, shown or found one thing (found.ts): the item it ends on is read by code. */
  const itemAsk = question ? undefined : itemAskOf(o.goal);
  /** The lists shown right before each press, for a find that asks for the latest: the one it was opened from proves it. */
  const listReads: ListRead[] = [];
  /** What a find ended on, proven on the end page (found.ts): on the result only when the verdict is still PASS. */
  let found: Found | undefined;
  /** A FACT question's card keeps no outcome that invents a value: its "not held" would read like an answer. */
  const trimmed = question?.kind === "fact" && o.goalCard ? trimQuestionCard(o.goalCard, o.goal) : undefined;
  const outcomeWatch = o.goalCard ? new OutcomeWatch(trimmed?.card ?? o.goalCard, { guide: o.guide }) : undefined;
  let cardGate: CardGate | undefined;
  /** The card's held outcome stands in for a judge's look at the goal's claim (measured, and nothing says otherwise). */
  let cardStandsIn = false;
  /** The run passed only on reaching a page (reachOnly), and how its goal reads: kept for the result's kind. */
  let reached: string | undefined;
  /**
   * A guide's last step said NOT SURE only by the check of the end page against the goal (TestResult.endUnconfirmed):
   * that step as it was said, and why. It stands only while that same step is still the last, nothing lowered after it.
   */
  let endLowered: { step: StepResult; why: string } | undefined;
  const addressOf = (u: string) => mask(withoutSecrets(u));
  let rec: Recording | undefined;
  /** The first look's session at its end, carried into the recorded run (a rotated token). */
  let lookState: StorageState | undefined;
  /** The test found itself signed out of the session it started with. */
  let sessionExpired = false;
  /** A sign-in code for the result: the site refused the account's password, or the guard stopped it. */
  let signInCode: TestResult["code"];
  /** When this run last asked the site to send a code or link: messages before it are never read. */
  let lastCodeSend = begun;
  const steps: StepResult[] = [];
  /** Judged steps on the way the AI judge was only unsure about, that the run went on past (never a pass). */
  const wentOn = new WeakSet<StepResult>();
  /** The names of the dropdowns seen on the pages of this run (dropdownsOn): a goal naming one in any case is read by them (dropdown.ts). */
  const dropdownNames = new Set<string>();
  /** Steps failed on a defect a hunting goal found on the way (huntedOn): the run went on, and the verdict is FAIL. */
  const foundOnWay = new WeakSet<StepResult>();
  /** Steps passed only for now because the site saved their typing by itself (by place in `steps`), and their proof actions' numbers. */
  /** Each step's span of proof numbers (its first action's to its last's): where a check's text came from (checkedProofPlans). */
  const spanAt = new Map<number, { from: number; to: number }>();
  const autosavedAt = new Map<number, { from: number; to: number; /** Passed for now on the AI judge's doubt, not a save by itself: its reason. */ unsure?: string }>();
  const kept: SavedStep[] = [];
  /** A guide's run: the press it stopped before (act.ts Outcome stop), by the step it was met in. */
  let stopPress: { n: number; press: Extract<CachedAction, { type: "click" }> } | undefined;
  /** The plan as the run used it (its checks measured and aimed): what a draft keeps for the steps that didn't pass. */
  let planUsed: DraftPlanStep[] = [];
  /** The person edited the plan at the Keep/Edit moment (beforeFirstAction): its checks are theirs. */
  let planEdited = false;
  /**
   * The plan the person edited was the saved test's own (a replay): the edit guards compared it with the file's
   * checks. An edit of a new plan (--replan, --no-cache, a test planned again) was compared only with that plan,
   * so its save is still held to the file's checks (cache.ts writeSaved).
   */
  let editedFromFile = false;
  /** A check the person loosened (typed "weaker"), this run or when the test was saved: every report says so. */
  let checksLoosened = o.saved?.loosened === true;
  let actions = 0;
  let stopped: string | undefined;
  let replay = false;
  /** A question's answer, proven on the end page (answer.ts): on the result only when the verdict is still PASS. */
  let proven: { answer: Answer; period?: Period; fresh: boolean } | undefined;
  /** Why a question got no answer: the NOT SURE's headline. */
  let answerMiss: string | undefined;
  /** A draft the tester wrote itself (draft.ts): its pending steps are done as a fresh run's are, under the same rules. */
  const engineDraft = o.saved?.draft === true && o.saved.pendingFrom !== undefined;
  let healedAny = false;
  /** A draft's step was done for the first time (it had nothing to replay): a pass saves what was done. */
  let draftDone = false;
  let video: string | undefined;
  /** The recorded page's cover (cover.ts): undefined in a run that keeps no media. */
  let cover: Recording["cover"];
  /** Stored values typed under the cover's card (the mask couldn't be seen first). */
  let typedCovered = 0;
  /** Stored values typed into boxes masked as dots, the page in view. */
  let typedMasked = 0;
  /** The sign-in's own video, copied beside this run's (sign-in.webm). */
  let signInVideo: string | undefined;
  /** The card is up, as the caller was told (onCover). */
  let cardUp = false;
  /** The action being done types a stored value (the cover is armed, or its card up, for it). */
  let typingNow = false;
  /** The card taken away when nothing typed shows any more (cover.ts), the caller told once. */
  let cardChecks = Promise.resolve();
  const cardDown = (): Promise<void> => (cardChecks = cardChecks.then(async () => {
    if (!cover?.active || !(await cover.release())) return;
    if (cardUp) o.onCover?.({ up: false });
    cardUp = false;
  }));
  /** Where a new user might get stuck: what the run met, each said once. */
  const friction = new FrictionLog();
  /** The fields a secret was typed into, painted over in every picture with the secure fields. */
  const secretFields = new SecretFields();
  /** The protections met (each kind once per page). A run never waits for a person: a check that stands ends it BLOCKED. */
  const protections: ProtectionFinding[] = [];
  /** What the recorded page did. */
  let appLog: AppLog | undefined;
  /** The step running now, for what happens outside an action (a browser alert). */
  let current = 0;
  /** The step during which a browser confirm or prompt was last cancelled because the goal or step asks for that (0: none). */
  let declinedBoxAt = 0;
  /** The name of the control being pressed now (a browser confirm right after it may be about it), and what boxes said. */
  let pressedNow: string | undefined;
  /** The press the local-shop rule let through in the action now running (a browser box it brings may then say yes to its order). */
  let localShopPressed: () => string | undefined = () => undefined;
  /** Browser prompts answered with a value so far (act.ts localDialogAnswer). */
  let promptsTyped = 0;
  const dialogNotes: string[] = [];
  /** The deletes the goal's own words ask for (goalRemoveAsks), and the ones this run pressed for them, said in its result. */
  // A guide stops before its last irreversible press (D3): the goal's own deletes aren't let through.
  const goalRemove = o.guide ? [] : goalRemoveAsks(o);
  const goalDeletes: string[] = [];
  /** Browser boxes raised after the running step's own action began, with the step they came in (a text check may count an alert's words as shown). */
  const stepBoxes: { step: number; type: string; message: string }[] = [];
  /** The step whose action is running or has run (0: none yet): a box before it is the page's own, not the step's. */
  let actedIn = 0;
  /** Browser boxes (alert, confirm, prompt) the run's dialog handler answered, all told (a wait ends on one; a judged claim's count of them is measured). */
  let boxesRaised = 0;
  // A bot check is waited on (out of one short budget for each browser context: the first look's,
  // then the recorded one's), never answered. One that stays ends the step it's met in BLOCKED, and
  // the steps after it don't run.
  let watch = new WallWatch(o.wallWaitMs);
  let walled: string | undefined;
  const metWall = (check: string, step: number): End => {
    walled = check;
    friction.add("bot_check", step, `A bot check stood in front of the site (${check}) and didn't let the test browser in`);
    // On a host the person owns: the fix is an owner token, never getting past the check.
    if (o.ownedHost) {
      signInCode = "ACCESS_TOKEN_REQUIRED";
      return { verdict: "blocked", reason: `ACCESS_TOKEN_REQUIRED: ${wallReason(check)}. ${o.owner?.kinds.tokens ? "The owner token set for this site didn't let it through: check it is this deployment's" : "This site is yours: set a bypass token for it (a Vercel bypass secret, a Cloudflare Access service token, or a header your firewall lets through) with npx contextmachines accounts site"}` };
    }
    return { verdict: "blocked", reason: wallReason(check) };
  };
  /**
   * The start page was a block page (botwall.ts startBlock): the site refused the test browser. BLOCKED in the
   * bot_wall group, said plainly: never a sign-in, never a rule to write in the notes. Nothing gets past it.
   */
  const metBlockPage = (status: number, at: string, step: number): End => {
    const host = (() => {
      try {
        return new URL(at).host;
      } catch {
        return new URL(o.url).host;
      }
    })();
    walled = blockPageName(status);
    friction.add("bot_check", step, `${host} refused the test browser at its first page (it answered ${status}) and showed only a block page`);
    if (o.ownedHost) signInCode = "ACCESS_TOKEN_REQUIRED";
    const words = blockPageWords(host, status, Boolean(o.ownedHost));
    return { verdict: "blocked", reason: mask(o.ownedHost ? `ACCESS_TOKEN_REQUIRED: ${words}` : words), blockedGroup: "bot_wall" };
  };
  /** The site asked for a login the run doesn't have (basic auth, Vercel's protection): BLOCKED with its code. */
  const metRefusal = (r: AccessRefusal): End => {
    signInCode = r.code;
    const fix = r.code === "AUTH_BASIC_REQUIRED" ? "set the site's basic-auth login with npx contextmachines accounts site basic" : "set the deployment's bypass secret (Protection Bypass for Automation) with npx contextmachines accounts site vercel, or CM_SITE_VERCEL_BYPASS";
    return { verdict: "blocked", reason: `${r.code}: ${r.why}: ${o.ownedHost ? fix : "it is sent only to a host you've marked as yours (npx contextmachines accounts mine <host>)"}` };
  };
  /** A sign-in plans no judged check, and --measured-only none at all. */
  const measuredOnly = Boolean(o.measuredOnly || o.saveStateTo);
  /**
   * The account this run starts signed in as, when the app signed in first (a session and the account's
   * values): its planner plans nothing that signs in (signedin.ts). Never a sign-in run itself (saveStateTo),
   * a visitor's, or a goal about being signed out or a sign-in meant to fail.
   */
  const signedInAs = o.storageState && o.secrets && !o.saveStateTo && !o.visitor && !NOT_SIGNING_IN.test(o.goal) ? (o.signedInAs ?? o.secrets.names().map((n) => n.split(".")[0]!).find(Boolean) ?? "the test account") : undefined;
  /** Where pictures for the AI are made and checked (shot.ts): our own blank page, made on first use. */
  let desk: ShotDesk | undefined;
  /** Pictures sent to the AI in this run, and the screens they showed. */
  let pictures = 0;
  /** This step's actions so far (its `done`): a step that dragged something is judged with a picture. */
  let stepDone: readonly CachedAction[] = [];
  /** The run's drags, and how many the browser measured landing where they were dropped. */
  const moves = new MoveTally();
  const picturedScreens = new Set<string>();
  /** The run keeps no pictures (a sign-in, a test that types a value): none goes to the AI either. */
  let mediaOff = Boolean(o.noMedia);
  /** The judge has been asked for a second opinion in this test (at most once). */
  let secondAsked = false;
  /** Documents the site refused (403, 419, 429) that this run's own presses loaded, by address, and the presses that led there (declined.ts). */
  let refusals: ReturnType<typeof watchRefusals> | undefined;
  const refusedDocs = new Map<string, number>();
  const refusedPresses = new Map<string, number>();
  /** The actor was told once to reach refused content another way. */
  let routeTold = false;
  /** The goal asks about a refusal itself ("check it says Access denied"): a refused page is what it means to see, never a route to go around. */
  const refusalAsked = expectsRefusal(o.goal) || goalAboutRefusal(o.goal);
  /**
   * The start page's block-page rule (botwall.ts startBlock) is off for a goal about a refusal or about being
   * kept out ("check a viewer can't open the admin page"), and for a run that carries a session or an account:
   * a refused page there is the app's answer to that account, a result to test, not the site refusing the browser.
   */
  const blockRuleOff = refusalAsked || goalAboutNoAccess(o.goal) || Boolean(o.storageState || o.secrets || signedInAs);
  /** The page's language and address as the first step began (check.ts VerifyOpts.since). */
  let stepsBegan: { lang: string; url: string } | undefined;
  /** The page's outline as the first step began, kept only when the last step checks a field (8b's second opinion). */
  let begunOutline: string | undefined;
  /** The goal judge's word, once every step passed. */
  let goalJudge: TestResult["goalJudge"];
  /** Where the goal judge's "holds" is what passes this run (judgelift.ts): the gate near the end decides whether it may. */
  let judgeLift: string | undefined;
  /** The measured proof that a write was kept (proof.ts). */
  let writeProof: WriteProof | undefined;
  /** The project turned the reopen check off (o.noReloadCheck), and a write's proof was skipped: why, in words. */
  let reloadCheckOff: string | undefined;
  /** A check standing now: botwall.ts's, waited on, or a site's own picture check (it never clears by itself). */
  const standsNow = async (page: Page): Promise<string | undefined> => (await watch.stands(page)) ?? (await humanCheck(page));
  let namedAt = "";
  /** What protects the page, named (the setup line only for a host the person owns), each kind once per page. */
  const named = async (page: Page, step: number, at: number, response?: Response | null): Promise<ProtectionFinding[]> => {
    namedAt = page.url();
    const fs = detectProtection(await probePage(page, { mask, ...(response ? { response } : {}) }), Boolean(o.ownedHost), { clerkToken: Boolean(o.owner?.clerk), step, at });
    for (const f of fs) {
      // Each kind once per page. A widget probed before it drew (the start page, read at once) can be filed as
      // not blocking; a later probe that finds it blocking replaces that entry, so the stronger reading wins.
      const was = protections.findIndex((x) => x.kind === f.kind && x.page === f.page);
      if (was >= 0) {
        if (f.blocking && !protections[was]!.blocking) {
          protections[was] = f;
          o.onProtection?.(f);
        }
        continue;
      }
      if (protections.length >= 50) continue;
      protections.push(f);
      o.onProtection?.(f);
    }
    return fs;
  };
  const stood = (name: string, step: number) => {
    walled = name;
    friction.add("bot_check", step, `A bot check stood in front of the site (${name}) and didn't let the test browser in`);
  };
  /** A check that stood, with no person to pass it: BLOCKED, named, with its setup line on a host the person owns. */
  const metCheck = (check: string, step: number, findings: readonly ProtectionFinding[]): End => {
    const pe = protectionEnd(findings);
    if (pe && WIDGET_KINDS.includes(pe.finding.kind)) {
      stood(pe.finding.name, step);
      return { verdict: "blocked", reason: mask(pe.reason), blockedGroup: "bot_wall" };
    }
    const wall = metWall(check, step);
    const setup = pe?.finding.owned && pe.finding.setup ? ` Setup: ${pe.finding.setup}` : "";
    return { ...wall, reason: mask(`${wall.reason}${setup}`), blockedGroup: "bot_wall" };
  };
  /** A sign-in window kept open on a host allowed for it, in a run that asks for that. */
  const keepPopup = o.keepPopups ? (u: string) => !onSite(u, o.url, []) && onSite(u, o.url, allowHosts) : undefined;
  const guardWith = (consent: { open: boolean }) => ({ consent: () => consent.open, ...(o.owner ? { owner: o.owner } : {}), ...(keepPopup ? { keepPopup } : {}), ...(pay ? { alsoAllow: (u: string) => Boolean(providerOf(u)) } : {}) });
  try {
   body: {
    // The plan: the saved one, or the AI's (checked by machine, asked again once if it's not usable).
    let plan: (PlannedStep & { actions?: CachedAction[] })[];
    emit({ type: "phase", words: "Opening the site" });
    if (o.saved) {
      plan = o.saved.steps;
      replay = true;
    } else {
      if (!o.brain) throw new CouldNotRun("there's no AI to plan the steps");
      // A first look, not recorded: the planner sees the page the test starts on (and plans no step
      // to open it), and the video starts with the test's first action, not a page waiting on the AI.
      let start: StartPage | undefined;
      /** The plan, made while the first look's page is still open (its checks are measured there). */
      let planned: PlannedStep[] | undefined;
      /** A bot check that stayed in front of the start page: nothing is planned (no AI is asked), and the test is BLOCKED. */
      let wallAtLook: { check: string; shot?: string; ms: number; block?: { status: number; at: string } } | undefined;
      /** The site asked for a login the run doesn't have before it showed. */
      let refusedAtLook: AccessRefusal | undefined;
      /** What stood at the first look, named. */
      let lookFindings: ProtectionFinding[] = [];
      const look = await browser.newContext({ ...sizeOptions(o.viewport ?? SIZE), ...placeOptions(o.place), acceptDownloads: false, serviceWorkers: "block", ...(o.storageState ? { storageState: o.storageState } : {}) });
      await seeShadowRoots(look);
      const keepLookState = async () => {
        if (o.storageState) lookState = await look.storageState({ indexedDB: true }).catch(() => undefined);
      };
      try {
        const page = await look.newPage();
        const consent = { open: false };
        await guardSite(page, o.url, allowHosts, guardWith(consent));
        const t0 = Date.now();
        let first: Response | null = null;
        if (o.visitor) await openAsVisitor(page, o.url, consent, watch);
        else first = await open(page, o.url);
        refusedAtLook = await refusedAccess(page, first, o.owner);
        // What stands is named. Nobody is asked to get past it: the run ends BLOCKED.
        if (refusedAtLook) await named(page, 1, 0, first);
        const standing = refusedAtLook ? undefined : await standsNow(page);
        // A block page at the start (a short 403 that says it blocks bots, and nothing of a site): the site refused
        // the test browser. Not for a goal about a refusal or being kept out, nor a run with a session or an account.
        const block = refusedAtLook || standing || blockRuleOff ? undefined : await startBlock(page, openedAnswer(page));
        const wall = standing ?? (block ? blockPageName(block) : undefined);
        if (wall) lookFindings = await named(page, 1, 0, first);
        if (refusedAtLook) {
          // Nothing to plan on: no AI is asked.
        } else if (wall) {
          // The photo of the wall is kept, as a step's would be (unless the run keeps none).
          let shot: string | undefined;
          if (!o.noMedia && !(typeNames.length && usesVar([o.goal, ...(o.given ?? [])].join("\n")))) {
            mkdirSync(o.dir, { recursive: true });
            shot = await page.screenshot({ path: join(o.dir, "step-1.jpg"), type: "jpeg", quality: 70, timeout: 10_000, ...maskOptions(page) }).then(() => "step-1.jpg", () => undefined);
          }
          wallAtLook = { check: wall, ms: Date.now() - t0, ...(shot ? { shot } : {}), ...(block ? { block: { status: block, at: page.url() } } : {}) };
        } else {
          // On a local or test host only: a demo login box's credentials become {email}/{password}, masked before the first look.
          const shownTaken = !o.visitor && !o.secrets && !o.storageState ? await takeShownCredentialsOn(page, o.url, o.goal, vars, mask) : [];
          for (const n of shownTaken) if (!typeNames.includes(n)) typeNames.push(n);
          const planWords = shownTaken.length ? [planNotes, shownCredentialsLine(shownTaken)].filter(Boolean).join("\n\n") : planNotes;
          // A start page that went on to the browser's error page (a redirect that didn't load): nothing to plan on.
          // Its load, and a moment more for a page that sends the browser on as it opens (the look isn't recorded).
          await page.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(250);
          throwIfErrorPage(page, o.url);
          const snap = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite });
          throwIfErrorPage(page, o.url);
          const known = await knownAtStart(page, snapText(snap));
          start = { url: snap.url, title: snap.title, snapshot: snapText(snap), ...(known.paths.length ? { addresses: known.paths.map((p) => mask(withoutSecrets(p))) } : {}), ...(signedInAs ? { signedInAs } : {}) };
          emit({ type: "phase", words: o.replanned ? (o.replanned === NOTES_CHANGED ? NOTES_REPLANNING : REPLANNING) : "Planning the steps" });
          const brain = o.brain;
          planned = await planChecked((problem) => (planWords ? brain.plan(o.goal, o.url, o.given, start, problem, planWords) : brain.plan(o.goal, o.url, o.given, start, problem)), page, { goal: o.goal, ...(o.given ? { given: o.given } : {}), measuredOnly, vars, known, mask, ...(notes ? { notes } : {}), onAgain: (words) => emit({ type: "phase", words }), onRankDrop: (why) => rankHeld.push(why), ...(o.goalCard ? { card: o.goalCard } : {}) });
          // A run as an account starts signed in already (the app signed in first): the planner was told, and as
          // a guard no step opens, fills or submits the sign-in form; a step that signed in and did more keeps the rest.
          if (planned && signedInAs) {
            let after = afterSignIn(planned, o.goal, signedInAs, { measuredOnly });
            if (after.problem) {
              // Asked once more for a real check of what comes after; an unusable answer leaves the guard's plan.
              emit({ type: "phase", words: "Planning again: the run is already signed in" });
              const again = await brain.plan(o.goal, o.url, o.given, start, mask(`${after.problem}. Your last plan was: ${planned.map((s, i) => `${i + 1}. ${clip(s.title, 60)} (check: ${expected(s.check)})`).join("; ")}`), ...(planNotes ? [planNotes] : [])).catch(() => undefined);
              const next = again && !planProblem(again, o.goal, { measuredOnly, ...(o.given ? { given: o.given } : {}) }) ? afterSignIn(again, o.goal, signedInAs, { measuredOnly }) : undefined;
              // Nor one that checks a goal token more weakly than the plan before it (replanrank.ts).
              if (next && !next.problem && !rankDrops(planned, next.steps, o.goal).length) after = next;
            }
            planned = after.steps;
            if (after.changed.length) emit({ type: "phase", words: mask(`Already signed in as ${signedInAs}: ${after.changed.length === 1 ? after.changed[0]! : `${after.changed.length} planned steps changed (${after.changed.join("; ")})`}`) });
          }
        }
      } finally {
        await keepLookState();
        await look.close().catch(() => {});
      }
      if (wallAtLook || !start || !planned) {
        const check = wallAtLook?.check ?? "the site's bot check";
        const only: PlannedStep = { title: "Open the site", intent: `Open ${mask(o.url)}`, check: { kind: "none" } };
        emit({ type: "planned", steps: [only], replay: false });
        emit({ type: "step", n: 1 });
        const step: StepResult = { n: 1, ...only, ...(refusedAtLook ? metRefusal(refusedAtLook) : wallAtLook?.block ? metBlockPage(wallAtLook.block.status, wallAtLook.block.at, 1) : metCheck(check, 1, lookFindings)), ...(signInCode ? { code: signInCode } : {}), actions: [], ms: wallAtLook?.ms ?? 0, at: 0, ...(wallAtLook?.shot ? { screenshot: wallAtLook.shot } : {}) };
        steps.push(step);
        emit({ type: "stepEnd", step });
        break body;
      }
      plan = planned;
    }
    // Checks that measure what the goal asks (measured.ts): "into view" inside the window, a sign-in as signed in.
    plan = measuredPlanChecks(plan, o.goal);
    // A test that may type a stored value (an account's, a --var) keeps its video, photos and live
    // screen, with the cover (cover.ts): secure fields' text is masked in every frame, and a card stands
    // over the page from just before a stored value is typed until no field shows it. The AI's pictures
    // keep the old rule: a run with a stored value to type sends none (shot.ts).
    // The actor is told every name it may type, so the plan's words can't say it won't type one.
    // A replay that types a page's demo login ({email}, {password}) takes it again, on a local or test host only (testcreds.ts).
    if (o.saved && !o.visitor && !o.secrets && !o.storageState && placeholderNames(JSON.stringify(plan)).some((n) => SHOWN_NAMES.includes(n) && !(n in vars))) {
      for (const n of await takeShownCredentialsFresh(browser, o.url, o.goal, vars, mask)) if (!typeNames.includes(n)) typeNames.push(n);
    }
    const typesVar = secretNames.length > 0 || (typeNames.length > 0 && (!o.saved || usesVar(JSON.stringify([o.goal, o.given ?? [], plan]))));
    if (typesVar) mediaOff = true;
    // The session the first look ended with: a site that rotates its token on every use has already
    // replaced the saved one, which would now be refused as reused.
    const session = lookState ?? o.storageState;
    // The cover only where there is something to keep out of the frames: a visitor's run with no stored value gets no script.
    const covers = Boolean(signedInAs || session || typeNames.length || secretNames.length || mask.every().length);
    const coverHosts = [siteOf(new URL(o.url).hostname), ...allowHosts, ...(o.accountHosts ?? [])];
    // A run that starts signed in as an account: the video opens on a card saying so, as the sign-in
    // itself was never recorded (it ran with no screen). The card is the tab's very first page (record.ts
    // openingCard), so even a slow machine's first frame is the card, not a blank tab.
    if (o.signInVideo && signedInAs && existsSync(o.signInVideo)) {
      try {
        mkdirSync(o.dir, { recursive: true });
        copyFileSync(o.signInVideo, join(o.dir, SIGN_IN_VIDEO_FILE));
        signInVideo = SIGN_IN_VIDEO_FILE;
      } catch {
        signInVideo = undefined;
      }
    }
    const openingCard = covers && !o.noMedia && signedInAs ? signedInCard(mask(signedInAs), signInVideo ? SIGN_IN_OWN_VIDEO : SIGN_IN_SAVED) : undefined;
    rec = await record(o.dir, browser, { ...(openingCard ? { openingCard } : {}), ...(session ? { storageState: session } : {}), ...(o.noMedia ? { noMedia: true } : {}), fields: secretFields, ...(o.viewport ? { viewport: o.viewport } : {}), ...(o.place ? { place: o.place } : {}), ...(covers ? { cover: true, coverHosts } : {}) });
    // The run's tabs. Without a cover, a window the page opens on the site (window.open) is kept
    // and shown, and `page` stands for whichever tab is shown; with one (stored values to hide), every
    // window is followed in the first tab as before, as only the first tab is covered.
    const tabs = new Tabs(rec.page);
    const keepTabs = !rec.cover;
    const page = keepTabs ? tabs.page : rec.page;
    if (keepTabs) rec.follow(() => tabs.active);
    // Every file the run's pages download, read for its words (download_contains).
    const downloads = new Downloads(rec.context);
    // A site on this machine only: each file taken is kept in the run's own folder, so the run may upload it back.
    if (isLocalHost(new URL(o.url).hostname)) downloads.keepIn = join(o.dir, "downloads");
    // A file is taken only for a step that checks one (this one or one to come), or a download action.
    downloads.want = () => plan.slice(Math.max(0, current - 1)).some((s) => s.check.kind === "download_contains");
    // When the run last sent something to the site (a save, not a page read), from any tab.
    let siteWriteAt = 0;
    /** Every request the browser sent, to any host: a press that sent none (deadPress) did nothing. */
    let requestsSent = 0;
    rec.context.on("request", (r) => {
      requestsSent++;
      try {
        if (r.method() !== "GET" && r.method() !== "HEAD" && r.method() !== "OPTIONS" && sameSite(r.url())) siteWriteAt = Date.now();
      } catch {
        // an address that can't be read isn't the site's
      }
    });
    const recording = rec;
    cover = rec.cover;
    // The guard (cover.ts) covers any frame whose fields or words show a stored value: a password, a code,
    // a key, a --var; never a username or an email, which a signed-in page shows in its header all the time.
    // In a box, every stored value is dots (the username and email too).
    cover?.holdFor(() => mask.every().filter(([name]) => !IDENTITY_NAME.test(name)).map(([, v]) => v), () => mask.every().map(([, v]) => v));
    await cover?.sync();
    // The app log, from the first address on, each line tied to its step and the video's time.
    appLog = attachAppLog(page, { step: () => current, at: () => recording.at(), mask, ...(o.onLog ? { onEntry: o.onLog } : {}) });
    refusals = watchRefusals(page);
    // What is loading: a wait on a page with nothing loading ends after a few seconds (waitfor.ts).
    const network = networkWatch(page, { own: sameSite });
    // A window the page opened is listened on too: its console, failed requests and loads join the
    // app log, and a wait counts what it is still loading. (`page.on` binds to the tab shown when called.)
    if (keepTabs) tabs.each((p) => {
      appLog?.add?.(p);
      network.add(p);
    });
    // Where the page went, as the video shows it: the address bar after a reload, and where the run ended.
    page.on("framenavigated", (f) => {
      if (f !== page.mainFrame() || !/^https?:/.test(f.url())) return;
      const at = addressOf(f.url());
      endUrl = at;
      if (urls.at(-1)?.url !== at && urls.length < 200) urls.push({ t: recording.at(), url: at });
    });
    if (o.onPage) await o.onPage(page, { noMedia: Boolean(o.noMedia), fields: secretFields, ...(cover ? { covered: true } : {}) });
    // The signed-in card (drawn when the tab opened, above) is drawn again now everything is set up, so the
    // live screen shows its own card too, and stays for SIGNED_IN_CARD_MS.
    if (cover && signedInAs) {
      await page.setContent(openingCard ?? signedInCard(mask(signedInAs), signInVideo ? SIGN_IN_OWN_VIDEO : SIGN_IN_SAVED)).catch(() => {});
      await page.waitForTimeout(SIGNED_IN_CARD_MS).catch(() => {});
    }
    // A browser alert, confirm or prompt is answered and noted: a person had to answer it. A confirm
    // is read, and said yes to only when it asks for what the step does and its words pass the deny
    // list (widgets.ts answerDialog); everything else is dismissed (as Playwright would). The actor is told.
    const onDialog = (d: import("playwright").Dialog) => {
      const step = plan[Math.max(0, current - 1)];
      // On a local address whose goal asks for it, the box is answered yes (act.ts localDialogAnswer).
      // The goal or step asks for the box to be cancelled ("cancel the confirm box"): it is, on any host (act.ts declinesDialog).
      const declined: { accept: boolean; why: string; text?: string } | undefined = declinesDialog(d.type(), `${o.goal}. ${step ? `${step.title}. ${step.intent}` : ""}`) ? { accept: false, why: "the goal asks for it to be cancelled" } : undefined;
      const localAnswer = declined ?? (o.localShop && !o.visitor && !(o.secrets && o.notOwned) ? localDialogAnswer(d.type(), d.message(), { url: d.page()?.url() ?? page.url(), goal: o.goal, step: step ? `${step.title}. ${step.intent}` : "", localShop: !o.payments && Boolean(localShopPressed()) }) : undefined);
      // A confirm that asks for the delete the goal's own words ask for, on any host (act.ts goalRemoveConfirm).
      const local = localAnswer ?? (d.type() === "confirm" && goalRemoveConfirm(d.message(), goalRemove) ? { accept: true, why: "it asks for the delete the goal's own words ask for" } : undefined);
      if (declined) declinedBoxAt = Math.max(1, current);
      const a = local ?? answerDialog(d.type(), d.message(), { step: step ? `${step.title}. ${step.intent}` : "", goal: o.goal, ...(pressedNow ? { pressed: pressedNow } : {}), denied: (w) => refusedName(w) ?? refusedPlace(w) ?? (o.visitor ? refusedSignedOut(w) : undefined) ?? (o.secrets && o.notOwned && !o.visitor ? refusedOnOwnAccount(w) : undefined) });
      const said = dialogNote(d, a, clip);
      if (actedIn === current && current > 0) stepBoxes.push({ step: current, type: d.type(), message: mask(d.message()) });
      friction.add("popup", Math.max(1, current), mask(said.charAt(0).toUpperCase() + said.slice(1)));
      dialogNotes.push(mask(said));
      boxesRaised++;
      if (a.accept && a.text !== undefined && d.type() === "prompt") promptsTyped++;
      void (a.accept ? d.accept(a.text) : d.dismiss()).catch(() => {});
    };
    page.on("dialog", onDialog);
    tabs.onNew = (p) => p.on("dialog", onDialog);
    const consent = { open: false };
    const offSite = await guardSite(rec.page, o.url, allowHosts, { ...guardWith(consent), ...(keepTabs ? { tabs } : {}) });
    // A fresh context: the first look's cookies (a check's clearance among them) went with it, so a
    // check that cleared by itself there may stand again here, and is given its own short wait.
    watch = new WallWatch(o.wallWaitMs);
    // Every run watches what its presses send: whether a step wrote is told by the browser (a write, a GET a
    // press sent, a socket frame, a refused save), not only by the goal's words ("Claim desk 4" says no save).
    // Watched from before the first page loads: what the page sends by itself as it loads is never a press's.
    const writes = new WriteWatch(page, sameSite, { loading: true });
    let opened: Response | null = null;
    if (o.visitor) {
      const rejected = await openAsVisitor(page, o.url, consent, watch);
      if (rejected) friction.add("popup", 1, mask(`A consent wall stood in front of the site: answered with '${clip(rejected, 60)}'`));
    } else opened = await open(page, o.url);
    const refusedAtOpen = await refusedAccess(page, opened, o.owner);
    startedOn = page.url();
    // A replay presses its first saved control as soon as it is attached, where a fresh run's AI takes seconds
    // first: the page's own load is waited for (as the first look does), so a press isn't lost to a script not yet run.
    if (replay) {
      await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(250);
    }
    startSig = await pageSig(page);
    await outcomeWatch?.atStart(page);
    // A choice in a named dropdown whose check names only the value (a saved test, or a plan let through):
    // measured on that dropdown alone, so another dropdown showing the value can never pass it.
    for (const d of (await dropdownsOn(page)).list) if (d.label) dropdownNames.add(d.label);
    plan = plan.map((s) => aimAtNamedControl(s, o.goal, [...dropdownNames]));
    emit({ type: "planned", steps: plan.map(({ title, intent, check }) => ({ title, intent, check })), replay });
    // The plan as it will run, shown before the first action (view.ts: the planned view, then Keep/Edit).
    // Never ends the run (an error in it is swallowed), and the time it takes is given back to the run's clock.
    if (o.beforeFirstAction) {
      const shown = await showPlanFirst(o.beforeFirstAction, plan, { replay });
      deadline += shown.ms;
      const back = shown.back as { plan?: (PlannedStep & { actions?: CachedAction[]; assert?: true })[]; loosened?: true } | undefined;
      // A plan the person edited (and the guards let through): the run uses it, with the same plan rules as any plan.
      // One that fails the run's own last check is never used: the plan stays as it was.
      if (back?.plan && !editedPlanProblem(back.plan)) {
        plan = measuredPlanChecks(back.plan, o.goal).map((s) => aimAtNamedControl(s, o.goal, [...dropdownNames]));
        planEdited = true;
        editedFromFile = replay && o.saved !== undefined;
        if (back.loosened) checksLoosened = true;
        emit({ type: "planned", steps: plan.map(({ title, intent, check }) => ({ title, intent, check })), replay });
      }
    }
    labelPlan = plan;
    planUsed = plan;
    // Said before the run, once: a step that presses delete (and isn't an After's, for what its setup made) is stopped there.
    if (plan.some((s) => pressesDelete(s)) && goalRemove.length) emit({ type: "phase", words: "Note: the goal's own words ask to delete something, so this run may press a delete control whose words fit the goal's (any other delete stays refused)" });
    else if (plan.some((s) => pressesDelete(s) && !removeAllowed(`${s.title} ${s.intent}`, o.mayRemove))) emit({ type: "phase", words: `Note: ${DELETE_NEVER}, so this run can at best end BLOCKED at the delete control. To test a delete, make the thing first in the test's setup (--before in the terminal, or Before in the app), so the test deletes only what it made` });
    // A start address that shows "not found": said once, never acted on, as the 404 may be the bug the test is about.
    const gone = await notFound(page);
    if (gone) startWarning = mask(`${shortAddress(page.url())} shows "${clip(gone, 60)}" when it opens`);
    // A bot check in front of the start page (a replay meets it here; a fresh run, in its first look,
    // unless it came up since): the first step is BLOCKED with the wall's photo, and nothing more runs.
    // The start page's protections are named, blocking or not (a test key is said as such).
    const startFindings = await named(page, 1, recording.at(), opened);
    const standingAtOpen = refusedAtOpen ? "" : await standsNow(page);
    // A block page at the start (a replay meets it here): BLOCKED as at the first look, never for a goal about a refusal.
    const blockAtOpen = refusedAtOpen || standingAtOpen || blockRuleOff ? undefined : await startBlock(page, openedAnswer(page));
    const wallAtOpen = standingAtOpen || (blockAtOpen ? blockPageName(blockAtOpen) : "");
    const openEnd: End | undefined = blockAtOpen ? metBlockPage(blockAtOpen, page.url(), 1) : wallAtOpen ? metCheck(wallAtOpen, 1, startFindings) : undefined;
    if (wallAtOpen || refusedAtOpen) {
      for (const [i, planned] of plan.entries()) {
        const n = i + 1;
        const base = { n, title: mask(planned.title), intent: mask(planned.intent), check: planned.check };
        if (i === 0) {
          emit({ type: "step", n });
          const shot = await recording.shot("step-1.jpg");
          const step: StepResult = { ...base, ...(refusedAtOpen ? metRefusal(refusedAtOpen) : openEnd!), ...(signInCode ? { code: signInCode } : {}), actions: [], ms: 0, at: recording.at(), ...(shot ? { screenshot: shot } : {}) };
          steps.push(step);
          emit({ type: "stepEnd", step });
        } else {
          const skipped: StepResult = { ...base, verdict: "skipped", actions: [], ms: 0, at: recording.at() };
          steps.push(skipped);
          emit({ type: "stepEnd", step: skipped });
        }
      }
      break body;
    }
    // The start page went on to the browser's error page (it sent the browser somewhere that didn't load): the run can't start.
    throwIfErrorPage(page, o.url);
    // The start page, as it opened: scanned before anything is done on it.
    if (!gone) await scanA11y(page);
    const given = [o.goal, ...(o.given ?? []), ...plan.map((s) => s.intent)].join("\n");
    // A sign-in, or a goal that names its values, makes nothing up: a made-up email beside a real password is a failed sign-in.
    const madeUp: MadeUpRules = { none: Boolean(o.noMadeUp) || usesVar([o.goal, ...(o.given ?? [])].join("\n")), varNames: typeNames };
    const fromPerson = [o.goal, ...(o.given ?? [])].join("\n");
    // A saved test's targets are found by the matching rules it was saved under; one saved before they had a number, as it always was.
    const rules = o.saved ? o.saved.rules : RULES;
    /** Codes and links made when typed ({admin.totp}, {admin.email_code}): only messages after the last "send code" press, or the run's start. */
    // A code sent to the person's own inbox or phone is never waited for: the step ends BLOCKED
    // CODE_NEEDS_PERSON (SMS_CODE_NEEDED for a text), and "Set up sign-in" under Accounts is the fix.
    const accountHost = new URL(o.url).host;
    const fresh = o.secrets?.fresh ? (name: string, on?: string) => o.secrets!.fresh!(name, { since: lastCodeSend, mask, allowedHosts: [new URL(o.url).host, ...allowHosts], host: accountHost, ...(on ? { typedOn: on } : {}), ...(o.signal ? { signal: o.signal } : {}) }) : undefined;
    const ctx: ActContext = {
      page, start: o.url, allowHosts, values: { vars, resolve: lookup, given, madeUp, fromPerson, ...(fresh ? { fresh } : {}), ...(o.noMedia || cover ? {} : { recording: true }) }, mask, offSite,
      ...(o.visitor ? { visitor: true } : {}), ...(o.ownedHost ? { ownedHost: true } : {}), ...(o.mayRemove?.length ? { mayRemove: o.mayRemove } : {}), ...(rules ? { rules } : {}),
      // A delete the goal's own words ask for, on any host (act.ts goalRemoveAllows).
      ...(goalRemove.length ? { goalRemove: { asks: goalRemove } } : {}),
      ...(/\b(cookies?|consent|privacy|gdpr|tracking)\b/i.test(o.goal) ? { aboutCookies: true } : {}),
      // The values this run types, so a control it then meets by that name ("Buy milk", its own to-do) isn't read as paying.
      typed: [],
      ...(o.localShop && !o.visitor ? { localShop: {} } : {}),
      // The same local-address rule for a delete or a "send code" the goal itself asks for (act.ts localAskAllows).
      ...(o.localShop && !o.visitor && !(o.secrets && o.notOwned) ? { localAsk: { goal: o.goal } } : {}),
      ...(o.codeSends && !o.visitor ? { codeSends: { host: o.codeSends.host, ...(o.codeSends.signUp ? { signUp: true } : {}), count: { n: 0 } } } : {}),
      // An account's values go only to its exact hosts: the start host alone when the caller named none.
      ...(o.secrets ? { accountHosts: (o.accountHosts?.length ? o.accountHosts : [accountHost]).map((h) => h.toLowerCase()), accountNames: new Set(o.secrets.names()) } : {}),
      // The person's own account on a site that isn't theirs: no votes, ratings, reports, carts or security changes either.
      ...(o.secrets && o.notOwned && !o.visitor ? { notOwned: true } : {}),
      // Just before the first key of a stored value: any code made for it joins the guard, and the box it
      // goes into is read back as dots (the page may have drawn it again since the mask was armed); not, the card.
      ...(cover ? { beforeKey: async (el: Locator) => {
        if (!cover || !typingNow) return true;
        await cover.sync();
        if (cover.active || (await cover.maskedAt(el))) return true;
        if (!(await cover.show(TYPING_CARD))) return false;
        if (typedMasked > 0) typedMasked--;
        typedCovered++;
        if (!cardUp) o.onCover?.({ up: true, words: TYPING_CARD });
        cardUp = true;
        return true;
      } } : {}),
      ...(o.providerHosts?.length ? { providerHosts: o.providerHosts } : {}),
      ...(o.projectFiles ? { projectFiles: o.projectFiles } : {}),
      secretFields,
      ...(pay ? { pay } : {}),
      ...(o.saved && new URL(o.saved.url).origin !== new URL(o.url).origin ? { savedOrigin: new URL(o.saved.url).origin } : {}),
      ...(keepTabs ? { tabs } : {}),
      // Each action's record for a guide (act.ts takeRecord), its photo beside the step photos: "action-<step>-<k>.jpg".
      ...(o.noMedia ? {} : { photos: actionPhotos(o.dir, (file) => (o.guide ? recording.personalShot(file, {}) : recording.shot(file)), () => current) }),
      // A guide's run: a refused press keeps its record (D3a).
      ...(o.guide ? { stopShown: true } : {}),
    };
    localShopPressed = () => ctx.localShop?.used;
    /** The last look: what is new since is shown first in the next. */
    let lastSnap: Snapshot | undefined;
    /** The address of the page the AI was last asked about (any step): a next look there sends less of the rest. */
    let askedOn: string | undefined;
    let lastShot: { file: string; hash: string; n: number } | undefined;
    // Each check as the page is before anything is done: a step that only looks proves little when
    // what it looks for was there from the start (a link in the menu on every page).
    const atStart: boolean[] = [];
    /** The engine's every_item measure of the goal's quantified claim (quantify.ts), as each step began: one true before the run's last action shows nothing the run did. */
    const everyAt: boolean[] = [];
    /** Steps with steps still to come that did nothing on a held check while a goal clause was undone (provedNothing): settled at the end. */
    const owedLater: { n: number; check: Check }[] = [];
    for (const s of plan) atStart.push(s.check.kind !== "none" && s.check.kind !== "judged" && (await verify(page, withVars(s.check, lookup), 0)).ok);
    /**
     * Done early (done-early.ts): for each step whose check didn't hold as the test began, the step after whose end
     * it was first measured holding (and held at every step's end since), or -1 when that can't be told (unsure, it
     * held after a step that didn't pass, or it stopped holding again). Read at timeout 0 after each step: never waits, never acts.
     */
    const firstHeld: (number | undefined)[] = plan.map(() => undefined);
    /** What each step did, as recorded at its end (by index): what a later step done early leans on. `all`: every action, tries that failed too; `slid`: its slides that made its check hold. */
    const stepDid: (StepDid & { all: readonly CachedAction[]; slid: ReadonlySet<CachedAction> })[] = [];
    /** A folded step's extra checks (PlannedStep.also) as the page was before anything was done, by the check: one an earlier step of this run made hold is measured, not held before. */
    const alsoAtStart = new Map<string, boolean>();
    for (const s of plan) for (const c of s.also ?? []) if (c.kind !== "none" && c.kind !== "judged") alsoAtStart.set(JSON.stringify(withVars(c, lookup)), (await verify(page, withVars(c, lookup), 0).catch(() => ({ ok: true }))).ok);
    /** The page's text as the test began: a confirmation shown later ("Order confirmed") is this run's doing. */
    const startText = await textWithFrames(page, sameSite);
    /** A step of this run so far pressed something (a click, Enter): what a later confirmation can come of. */
    let pressedInRun = false;
    /** The page's text as the step just before began: a confirmation it already had isn't the step before's doing. */
    let prevStepStart = "";
    /** The step before went past its check by pressing the control it waited for, and this step's check held then (wentPastCheck): its line. */
    let wentPast: { i: number; why: string } | undefined;
    /**
     * The steps passed on a confirmation line read by machine (newConfirmations) that an earlier step's
     * press brought, judged or not: measured, so an AI judge alone isn't what passed them.
     */
    const confirmedAt = new Set<number>();
    /** The judged steps whose pass quoted the page's own words that appeared after a press of this run (newPageQuote), with that quote. */
    const seenAt = new Map<number, string>();
    /** The judged steps passed on a picture of a drawn page (a canvas) that the step's own presses changed (judge.ts drawn). */
    const drawnAt = new Set<number>();
    /** Refusal-only runs' judged steps whose refusal was measured by machine (refusal.ts), with what showed it. */
    const refusedAt = new Map<number, string>();
    /** Actions a page's change comes of (a press, a pick, a file given), never typing: words a live preview echoes as it is typed are there before the press. */
    const SEEN_AFTER = /^(click|dblclick|rightclick|long_press|press|click_at|select|check|uncheck|upload|drag|drag_at|slide)$/;
    /**
     * Proof of a save (proof.ts): a run whose goal makes, changes or deletes something (or a step that saves)
     * keeps, from its first action, what each action gave and the page's plain text right before each
     * action: the "before" is fixed before any press. And the write requests each press caused, as
     * support. At the end, a fresh load must show the change kept; the AI judge alone never passes it.
     */
    // A goal that only asks to see the page refuse something keeps nothing: no reload proof is looked
    // for (a refused value is meant not to be kept); its judged steps rest on a refusal line measured instead.
    const refusalOnly = refusalOnlyGoal(o.goal);
    const recordWrite = !refusalOnly && (goalAsks(o.goal).changes || plan.some((s) => needsOf(s).submit));
    const proofOn = recordWrite || LIST_ADD.test(o.goal);
    const proofActs: ProofAct[] = [];
    const readings: Reading[] = [];
    let listsRead = false;
    /** Every same-site link the run's pages showed (address → words): a list page linked only from a page before the form. */
    const seenLinks = new Map<string, string>();
    /** The goal's lists reached by a nav button (listsByButtons): looked at again after the save. */
    const navLists = new Set<string>();
    /** The words lists are looked for by: the goal, and the title of the step that first fills or saves. */
    let listsAbout = o.goal;
    const linksOn = async (p: Page) => {
      const found = await p.$$eval("a[href]", (as) => as.map((a) => ({ text: (a.textContent ?? "").trim(), href: (a as HTMLAnchorElement).href })).slice(0, 400)).catch(() => [] as { text: string; href: string }[]);
      for (const l of found) if (seenLinks.size < 600 && sameSite(l.href) && !seenLinks.has(l.href)) seenLinks.set(l.href, l.text);
      return [...seenLinks].map(([href, text]) => ({ href, text }));
    };
    let proofSeq = 0;
    let lastActionAt = Date.now();
    writes.loaded();
    /** What the browser kept right before the run's first action (proof.ts keptNow): a page that keeps nothing is told by it. */
    let keptAtStart: string | undefined;
    // A save sent from another tab (a window the page opened) is a write of this run too.
    if (keepTabs) tabs.each((p) => writes.add(p));

    /**
     * A masked picture of the screen for the AI (section 5.1), or nothing: only when the outline lists
     * nothing usable, or `about` is about something drawn and a canvas, svg or image covers 15% of the
     * screen; never in a run that keeps no pictures; at most 6 a test; never the same picture twice to
     * the actor (what a canvas draws isn't in the outline, so the picture itself is compared). The
     * judge's one look is never cut for a picture the actor had.
     */
    const pictureFor = async (snap: Snapshot, about: string, n: number, who: "actor" | "judge", afterPoint = false, /** The judge's second look, after the outline alone left it unsure: within the usual 6. */ secondLook = false): Promise<ImageInput | undefined> => {
      if (!o.brain?.sees || mediaOff || cover?.active) return undefined;
      // A screen the outline can't show (a canvas, an aria-hidden part on top, pictures with no words):
      // a picture with every ask, within PICTURES_BLIND_MAX, the same screen again too (each ask is on its own).
      const blind = await blindNow(about);
      if (pictures >= (blind ? PICTURES_BLIND_MAX : PICTURES_FALLBACK_MAX)) return undefined;
      const empty = snap.usable.size === 0;
      // Past the usual 6, a picture only when the outline is empty or contradicts the step.
      const contradicts = !empty && outlineContradicts(snap, about);
      if (!blind && pictures >= PICTURES_PER_TEST && !empty && !contradicts) return undefined;
      // After a point press, what it drew (never in the outline) is pictured once, within the 6.
      if (!blind && !empty && !contradicts && !afterPoint && !secondLook && !(DRAWN.test(about) && (await page.evaluate(drawnShare).catch(() => 0)) >= DRAWN_SHARE)) return undefined;
      desk ??= new ShotDesk(browser);
      const shot = await maskedShot(page, { mask, anySecret: mask.every().length > 0, desk, fields: secretFields, ...(who === "actor" ? { grid: GRID_PX } : {}) });
      if ("none" in shot) {
        if (shot.none.startsWith(NO_PICTURE_SECRET)) emit({ type: "working", n, words: NO_PICTURE_SECRET, at: recording.at() });
        return undefined;
      }
      const seen = createHash("sha1").update(shot.jpeg).digest("hex");
      if (who === "actor" && !blind && picturedScreens.has(seen)) return undefined;
      pictures++;
      // Only what the actor was shown: a screen the judge saw is still new to the actor.
      if (who === "actor") picturedScreens.add(seen);
      return { mime: "image/jpeg", data: shot.jpeg, ...(who === "actor" ? { grid: GRID_PX } : {}) };
    };
    /** Whether the outline can't show what `about` needs on the screen now (shot.ts blindPage). */
    const blindNow = async (about: string): Promise<boolean> => {
      const facts = await page.evaluate(blindFacts).catch(() => undefined);
      return facts ? blindPage(facts, about) : false;
    };
    /**
     * One claim judged on the screen as it is now, by a separate AI that sees only this page (judge.ts),
     * its answer checked by machine. Never a pass without quotes found on the page.
     */
    const judgeNow = async (claim: string, n: number, typed: readonly string[] = [], before?: string, more: { /** The browser's labels of what this step did (judge.ts stepRecordNote). */ did?: readonly string[]; /** A second look, with a picture: a holds must quote the outline too. */ second?: boolean; /** Lines saying something was just done, brought by an earlier step's press. */ finished?: readonly string[]; /** The page's text when this step began. */ stepStart?: string; /** The goal's words, for a second opinion on a guessed check. */ goal?: string; /** The page's text before the press this step's change came of (newPageQuote). */ seenSince?: string; /** How the screen looked as the step began (screenHash): a picture quote may be new only on a screen that changed since. */ stepHash?: string; /** A second opinion on the goal: the page's words when the test began (judge.ts beganNote). */ began?: string; /** The values the claim checks (judge.ts secondOpinionChecked): a "fails" is not sure only when one is typed text. */ checked?: readonly string[] } = {}): Promise<JudgedOutcome & { image: boolean; /** The page's line saying it is still loading, when the judge saw one. */ loading?: string; /** A quote of the page's own words that appeared after the press (newPageQuote). */ seen?: string; /** A holds' quotes, as the judge gave them (judgedOutcome found them on the page). */ quotes?: string[] }> => {
      if (measuredOnly) return { verdict: "not_sure", reason: "this step's check is judged by AI, and judged checks are off for this run (--measured-only)", image: false };
      if (!o.brain?.judge) return { verdict: "not_sure", reason: "this step's check is judged by AI, and there's no AI to judge it", image: false };
      emit({ type: "working", n, words: mask(`Asking an AI to judge: "${clip(claim, 80)}"`), at: recording.at() });
      await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(800);
      const snap = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite });
      // Alerts this step's own action raised are what a person saw too (never a confirm or prompt, nor one
      // repeating what the test typed, check.ts ownAlerts): the judge reads them, said as alerts, beside the page.
      const alertsSaid = ownAlerts(stepBoxes.filter((b) => b.step === n), typed).map((b) => alertLine(b.message));
      const outline = alertsSaid.length ? `${snapText(snap)}\n${alertsSaid.join("\n")}` : snapText(snap);
      // Where a dragged thing now sits (which box, which column) is what an outline often can't show.
      const image = await pictureFor(snap, claim, n, "judge", movedThings([...carried, ...stepDone]), more.second);
      // A second look is only worth asking with a picture: without one, it would see what the first saw.
      if (more.second && !image) return { verdict: "not_sure", reason: "no picture could be taken for a second look", image: false };
      let answer: unknown;
      // One reading of the page, sent as is to each ask (judgetwice.ts: a deciding judgement is asked twice from it).
      const judgeInput: JudgeInput = { claim: mask(claim), url: snap.url, title: snap.title, outline, ...(PRONOUN_SUBJECT.test(cleanClaim(claim) ?? claim) ? { goal: mask(o.goal) } : {}), ...(image ? { image } : {}), ...(more.did?.length ? { did: more.did.map(mask) } : {}), ...(notes ? { notes } : {}), ...(more.began ? { began: mask(more.began) } : {}) };
      const judge = o.brain.judge.bind(o.brain);
      try {
        answer = await judge(judgeInput);
      } catch (error) {
        return { verdict: "not_sure", reason: mask(`the AI judge didn't answer: ${message(error)}`), image: Boolean(image) };
      }
      // The confirmation lines this step brought (read by machine): neither there when the test began nor when the step did.
      // Read in the page's same-site frames too (a note saved inside an iframe); a step that pressed something also counts a line naming its change beside a value it gave ("Saved profile for <typed name>").
      const nowText = more.stepStart === undefined ? "" : await textWithFrames(page, sameSite);
      const fresh = more.stepStart === undefined ? [] : [...carried, ...stepDone].some(sends) ? changeConfirmations(nowText, `${startText}\n${more.stepStart}`, typed) : newConfirmations(nowText, `${startText}\n${more.stepStart}`);
      const hashNow = more.stepHash && image ? await screenHash(page) : undefined;
      const screenChanged = hashNow ? hashNow !== more.stepHash : undefined;
      // A drawn screen (a canvas the outline can't read), its look changed by the step: words only drawn count as the picture's.
      const drawnPage = screenChanged === true ? await blindNow(claim) : false;
      const checkAnswer = (a: unknown) => judgedOutcome(a, outline, Boolean(image), { ...(drawnPage ? { drawnPage } : {}), typed, own: goalQuotes(o.goal), claim, ...(more.checked ? { checked: more.checked } : {}), ...(before !== undefined ? { before } : {}), ...(more.finished?.length ? { finished: more.finished } : {}), ...(fresh.length ? { fresh } : {}), ...(more.goal !== undefined ? { goal: more.goal } : {}), ...(more.second ? { needsPageQuote: true } : {}), ...(screenChanged !== undefined ? { screenChanged } : {}) });
      // A judgement that decides (holds or fails) counts only when a second ask of the same reading agrees; else not sure.
      const { out: said } = await confirmJudged({ answer, out: checkAnswer(answer) }, () => judge(judgeInput), checkAnswer);
      // A claim that compares or ranks ("X won more than any other", "the cheapest is Y") held on a page too long to
      // show whole: a line not shown may hold the item that beats it, so its "holds" is no measure. NOT SURE.
      const out: typeof said = said.verdict === "holds" && wholeListClaim(claim) && outlineCut(outline, snap.hidden) ? { verdict: "not_sure", reason: `${WHOLE_LIST_CUT}: ${said.reason}` } : said;
      const loading = out.verdict === "not_sure" ? loadingLine(outline) : undefined;
      // A held pass quoting the page's own words that appeared after the press (not typed, not there before).
      const seen = out.verdict === "holds" && more.seenSince !== undefined ? newPageQuote(answer, { now: nowText || (await textWithFrames(page, sameSite)), before: more.seenSince, typed, goal: o.goal }) : undefined;
      return { verdict: out.verdict, reason: mask(out.reason), image: Boolean(image), ...(out.drawn ? { drawn: true as const } : {}), ...(loading ? { loading } : {}), ...(out.earlier ? { earlier: out.earlier } : {}), ...(out.confirms ? { confirms: out.confirms } : {}), ...(seen ? { seen } : {}), ...(out.verdict === "holds" ? { quotes: judgeAnswerFrom(answer)?.evidence ?? [] } : {}) };
    };

    /** What the steps just before this one did when they had no check: theirs is this step's to prove. */
    let carried: CachedAction[] = [];
    /** Every value the run has typed, in any step, with when its step began: a file the page made itself holding one shows nothing saved. */
    const typedInRun: { value: string; at: number }[] = [];
    /** Steps (by n) that passed weakly and whose actions left the page as it was: same address, same text (judgelift.ts). */
    const unchangedAt = new Set<number>();
    // What the goal asks to sanity-check (sanity.ts kindsAsked): each page a step opens is read for it as it
    // loads, so a confirmation page passed through on the way ("Place order", then "View your orders") counts.
    const goalKinds = kindsAsked(o.goal);
    /** A goal that asks for every defect ("report every bug you find"): a contradiction found on the way doesn't end the run. */
    const huntsAll = goalKinds.size >= 9;
    /** Contradictions a step was already failed on, so a later step that opens the same page isn't failed on it again. */
    const saidC = new Set<string>();
    const cKey = (c: Contradiction) => `${c.kind}\n${c.title}`;
    let seenInStep: { c: Contradiction; path: string } | undefined;
    let liveTyped = (): string[] => typedInRun.map((t) => t.value);
    if (goalKinds.size) {
      page.on("load", () => {
        if (offSite()) return;
        const at = page.url();
        void pageContradictions(page, liveTyped()).then((cs) => {
          const c = cs.find((x) => goalKinds.has(x.kind) && !saidC.has(cKey(x)));
          if (c && !seenInStep) seenInStep = { c, path: (() => { try { return new URL(at).pathname; } catch { return at; } })() };
        }, () => {});
      });
    }
    // The page the run starts on counts as opened by the first step ("Welcome, {{userName}}" on the home page it leaves).
    const startC = goalKinds.size && !offSite() ? (await pageContradictions(page, [])).find((x) => goalKinds.has(x.kind)) : undefined;
    const startPath = (() => { try { return new URL(page.url()).pathname; } catch { return ""; } })();
    /** Every control seen or used in the run's earlier steps (the named-control guard counts a menu opened a step before). */
    let runSeen: { role: string; name: string }[] = [];
    /** The words earlier looks showed (recall.ts): a brief on a wizard's first screen, carried to the screens that ask for it. */
    let recall: string[] = [];
    for (const [i, planned] of plan.entries()) {
      const n = i + 1;
      seenInStep = i === 0 && startC ? { c: startC, path: startPath } : undefined;
      const base = { n, title: mask(planned.title), intent: mask(planned.intent), check: planned.check };
      if (steps.some((s) => s.verdict !== "passed" && !wentOn.has(s))) {
        const skipped: StepResult = { ...base, verdict: "skipped", actions: [], ms: 0, at: recording.at() };
        steps.push(skipped);
        emit({ type: "stepEnd", step: skipped });
        continue;
      }
      if (o.signal?.aborted) {
        stopped = STOPPED_BY_YOU;
        const notRun: StepResult = { ...base, verdict: "not_sure", reason: STOPPED_BY_YOU, actions: [], ms: 0, at: recording.at() };
        steps.push(notRun);
        emit({ type: "stepEnd", step: notRun });
        continue;
      }
      emit({ type: "step", n });
      current = n;
      const t0 = Date.now();
      // A signed-in test that finds itself on the sign-in page has lost its session: nothing more
      // is done or asked, so whoever ran it can sign in again with no AI and run it once more.
      // (A test that starts on the sign-in page itself is left to do its steps.)
      if (o.storageState && shortAddress(page.url()) !== shortAddress(o.url) && !plan.slice(0, i).some((s) => SIGNS_OUT.test(`${s.title} ${s.intent}`)) && (await signedOutNow(page, o.signInPath))) {
        sessionExpired = true;
        const gone: StepResult = { ...base, verdict: "not_sure", reason: mask(`the saved session has expired: the site sent the test to sign in (${shortAddress(page.url())})`), actions: [], ms: 0, at: recording.at() };
        steps.push(gone);
        emit({ type: "stepEnd", step: gone });
        continue;
      }
      const at = recording.at();
      const subs: SubAction[] = [];
      const done: CachedAction[] = [];
      stepDone = done;
      /** The press kind this step asks for (a right-click, a double-click, a hover): the actor's other presses are said back until it is done. The goal's own press words too (never what its check waits for) when this is its only step. */
      const pressWords = `${stepPressWords(planned.title)}. ${stepPressWords(planned.intent)}${plan.length === 1 ? `. ${goalPressWords(o.goal)}` : ""}`;
      const askedKind = pressKindAsked(pressWords);
      /** The step names another press too: its plain clicks go through, only a guessed point of the wrong kind is said back. */
      const mixedKind = askedKind ? namesOtherPress(pressWords, askedKind) : false;
      /** Tries of the asked press in this step that were refused or didn't work (and presses of another kind said back): askedKindUndone. */
      let kindMissed = 0;
      /** How many actions the step had done at its last such miss: a press of the step's other kind done after it (mixedKind) settles the check. */
      let missedAt = 0;
      let end: End | undefined;
      /** This step failed on a defect a hunting goal found on the way: the run goes on. */
      let huntedOn = false;
      let healed: StepResult["healed"];
      /** The saved actions that didn't work (the missing one and those after it), and where the AI's own began in `done`. */
      let healFrom: CachedAction[] | undefined;
      let healStart = 0;
      /** Values it won't make up that this step needed: the --var names to pass. */
      const needs = new Set<string>();
      /** Actions that worked since the last value it wouldn't make up: one that went on past it wasn't stopped by it. */
      let sinceNeed = 0;
      /** A password wanted where a session was saved: the session is gone, and --setup is the way back, not a --var. */
      const sessionGone = () => Boolean(o.signInHint) && needs.has("password");
      const needWords = () => (sessionGone() ? o.signInHint! : `it needs values it won't make up: ${varHint([...needs])}`);
      const note = (sub: SubAction) => {
        subs.push(sub);
        emit({ type: "action", n, action: sub });
      };
      const stoppedBefore = (label: string, cached?: true, record?: SubAction["record"]) => note({ label: `Stopped before ${lowerFirst(label)}`, at: recording.at(), blocked: true, ...(cached ? { cached } : {}), ...(record ? { record } : {}) });
      /** Time spent waiting on the page in this step, not on the AI. */
      let waitedMs = 0;
      /** The first action that didn't work the first time, in a person's words. */
      let retried: string | undefined;
      /** Sends the browser saw fail: the form wasn't sent, the page showed an error, or the sign-in form is still there. */
      const failedSends = new WeakSet<CachedAction>();
      /** Each press of this step, with the page right before and after it (silent.ts): a press that threw and showed nothing new. */
      const pressMarks: PressMark[] = [];
      /** The requests sent before each press (requestsSent): a dead control sent nothing from its first press on. */
      const sentBefore = new Map<PressMark, number>();
      /** Presses whose control showed other words than its accessible name (a lying label): the words shown, which a person reads as what was pressed. */
      const shownAs = new Map<CachedAction, string>();
      /** The form each action's field or control is in (act.ts Outcome.form): a click on the typed form's submit control is its save. */
      const formOf = new Map<CachedAction, { key: string; submits: boolean }>();
      /** A press on one of several same-named controls (one item's "Add to cart") that changed nothing and sent nothing, in a goal that takes any item: said once to the actor (anotherItemProblem). */
      let otherItem: string | undefined;
      let otherItemSaid = false;
      /** An upload this step gave the tester's own built-in sample files. */
      let sampleUpload = false;
      /**
       * Intent coverage (intent.ts): what the step's words say must be done (type values, save or
       * submit). Not for a person's Assert step or a sign-in step (its check is the session); a step that
       * signs in and does more ("Sign in and add an invoice") is held to the rest of its words.
       */
      const wants: IntentNeeds = needsOf(planned);
      /** The AI judge's doubt, when this step passed only for now on it: the end's fresh load settles it. */
      let unsureWhy: string | undefined;
      /**
       * A step that saves, judged by an AI: the page as the step began, so a judge's quotes that were all
       * there already (a row an earlier run left, typed with the same made-up values) pass nothing.
       */
      const judgedBefore = wants.submit && !measuredOnly && o.brain?.judge && (planned.check.kind === "judged" || i === plan.length - 1) ? await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText).catch(() => undefined) : undefined;
      /** The last step's page as it began: what a guessed check's second opinion holds the page's change to. */
      const lastBefore = judgedBefore ?? (i === plan.length - 1 && !measuredOnly && o.brain?.judge && !planned.actions ? await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText).catch(() => undefined) : undefined);
      /** Presses the browser tried in this step that didn't work (for "never pressed 'Save'"). */
      const triedFailed: CachedAction[] = [];
      /**
       * The first save-like press after the step's last typing, in a step that saves: its name, whether
       * the check already held just before it, the action, and how many values had been given then (a
       * value typed after it starts again). A "Close" or "Back to invoices" after a save that worked
       * doesn't replace it.
       */
      let lastSend: { name: string; held: boolean; action: CachedAction; given: number } | undefined;
      /** A press in a search box or search form was made in this step (a search, not a save). */
      let searched = false;
      /** An earlier send of this step after which its check came to hold (it didn't before it, it did before the next send). */
      let madeHoldBy: string | undefined;
      /** Presses in this step that read like a save (savePress), done: a refusal stands only until the next one. */
      let savesPressed = 0;
      const givenSoFar = () => done.filter((a) => gives(a)).length;
      /** What the step's intent still needs that its actions don't show, or nothing. */
      // A browser prompt answered with the step's value (act.ts localDialogAnswer) is typing and its OK the submit,
      // only when nothing was typed into the page itself in this step (then the usual check stands).
      const promptsBefore = promptsTyped;
      const shortfall = () => (promptsTyped > promptsBefore && !done.some((a) => gives(a)) ? undefined : intentShortfall(wants, withShownSaves(done.filter((a) => !failedSends.has(a)), shownAs), [...triedFailed, ...done.filter((a) => failedSends.has(a))], undefined, { formSubmits: sameFormSubmits(done.filter((a) => !failedSends.has(a)), formOf) }));
      /** The proof's number of this step's first action: its own typed values are proved from here. */
      const seqFrom = proofSeq;
      /**
       * What the page did after this step's last typing (intent.ts AutosaveSeen), read once it had a
       * moment to save: a write to the site itself tied to the typing, and any save-like control left to
       * press. Never a pass: it only lets the step wait for its own fresh-load proof.
       */
      const autosaveSeen = async (): Promise<AutosaveSeen | undefined> => {
        if (!wants.submit) return undefined;
        const mine = proofActs.filter((a) => a.seq >= seqFrom);
        const lastTyped = [...mine].reverse().find((a) => (a.type === "fill" || a.type === "type") && !/^(combobox|searchbox)$/i.test(a.role ?? ""));
        if (!lastTyped) return undefined;
        const wait = lastActionAt + AUTOSAVE_WAIT_MS - Date.now();
        if (wait > 0) await page.waitForTimeout(wait).catch(() => {});
        const seqs = new Set(mine.filter((a) => a.seq === lastTyped.seq || (a.seq > lastTyped.seq && AFTER_TYPING.has(a.type) && !(a.type === "press" && /enter/i.test(a.key ?? "")))).map((a) => a.seq));
        const ok = (w: { seq: number; failed?: string; status?: number }) => seqs.has(w.seq) && !w.failed && w.status !== undefined && w.status >= 200 && w.status < 400;
        // A save held back a moment after the typing (debounced), or still on its way to a database
        // service: waited for, a little longer, until one tied to the typing is answered, or the time is up.
        const settled = () => writes.list.some(ok) || writes.elsewhere.some(ok);
        for (const until = Date.now() + AUTOSAVE_MORE_MS; !settled() && Date.now() < until && !o.signal?.aborted; ) await page.waitForTimeout(250).catch(() => {});
        const wrote = writes.list.some(ok);
        if (!wrote) {
          const away = writes.elsewhere.find(ok)?.host;
          if (!away) return { wrote: false };
          const saveControl = await page.evaluate(saveControlOnPage, COMMIT_CONTROL).catch(() => "a control the page couldn't be read for");
          return { wrote: false, elsewhere: away, ...(saveControl ? { saveControl } : {}) };
        }
        // Read after the wait, anywhere on the page: a Save that shows only once the form is dirty counts.
        const saveControl = await page.evaluate(saveControlOnPage, COMMIT_CONTROL).catch(() => "a control the page couldn't be read for");
        return { wrote, ...(saveControl ? { saveControl } : {}) };
      };
      /** The shortfall, with what the page did after the typing: `autosaved` when it saved by itself. */
      const shortNow = async () => {
        earlyBy = undefined;
        // Finished by the step before (its press brought the confirmation this step's check is on): nothing left to do here.
        if (finishedBy) return undefined;
        const s = shortfall();
        // Done early: an earlier step of this run did what this step's words ask for, and its check came to hold
        // after that step, measured (done-early.ts). Never a save tried and failed (a tried shortfall stays).
        if (s && !s.tried && (await doneEarly())) return undefined;
        if (!s || s.tried || !wants.submit) return s;
        // Only picked, nothing typed (a file chosen, a box ticked, an option chosen), and the page has no
        // control left to send the pick with (no Save, Submit, Upload, Continue…): the page took it at once.
        if (pickedOnly(done.filter((a) => !failedSends.has(a))) && (await page.evaluate(saveControlOnPage, PICK_COMMIT).catch(() => "a control the page couldn't be read for")) === "") return undefined;
        // Nothing typed, but this step's own press brought a confirmation ("Order confirmed", read by machine:
        // on the page neither when the test nor the step began) and the page has no field left to fill: "fill in
        // every field it shows" had none to fill (a one-press buy). Any field still showing keeps the shortfall.
        // A done line this step's press brought in a new place (freshDone: another card's "Order confirmed") counts too,
        // as does the confirmation line a judged pass of this step was measured on (confirmedLine: brought by its own press).
        if (!done.some((a) => a.type === "fill" || a.type === "type") && done.some((a) => sends(a) && !failedSends.has(a)) && ((freshDone !== undefined && namesDone(freshDone)) || (confirmedLine !== undefined && namesDone(confirmedLine)) || newConfirmations(await page.evaluate(() => document.body?.innerText ?? "").catch(() => ""), `${startText}\n${stepStartText}`).some(namesDone)) && (await page.evaluate(fieldLeftOnPage).catch(() => "a field the page couldn't be read for")) === "") return undefined;
        // A code typed back one character a box, with nothing like a save left on the page to press, on a
        // step whose check didn't hold before it: the page sent the code by itself, as such boxes do.
        if (!heldBefore && codeTypedInBoxes(done.filter((a) => !failedSends.has(a))) && (await page.evaluate(saveControlOnPage, COMMIT_CONTROL).catch(() => "a control the page couldn't be read for")) === "") return undefined;
        const seen = await autosaveSeen();
        return (seen && intentShortfall(wants, withShownSaves(done.filter((a) => !failedSends.has(a)), shownAs), [...triedFailed, ...done.filter((a) => failedSends.has(a))], seen, { formSubmits: sameFormSubmits(done.filter((a) => !failedSends.has(a)), formOf) })) || s;
      };
      /** The line an earlier step's press brought that this step's check is on: the step was finished by the one before it. */
      let finishedBy: string | undefined;
      /** The earlier step that did this step's work (doneEarly), as the last shortNow found it, with the label it carries. */
      let earlyBy: { by: number; weak?: string } | undefined;
      /**
       * Whether an earlier step of this run did this step's work (done-early.ts): judged as the one step the two would
       * have been. Only on this step's own measured check, held now, never changed during the run (a second opinion's
       * claim, the goal's bound), and never a person's own check or an Assert step. Sets earlyBy.
       */
      const doneEarly = async (): Promise<boolean> => {
        if (wentPast?.i === i || judgedClaim !== undefined || base.check !== planned.check || !DONE_EARLY_KINDS.has(planned.check.kind)) return false;
        const now = await verify(page, check, 0).catch(() => undefined);
        if (!now?.ok || now.unsure) return false;
        // Every value typed in the run so far, in any field: less a typing that a slide after it set again (as passedEnd reads it).
        const words = "text" in planned.check && planned.check.text ? norm(planned.check.text) : "";
        const acts = [...stepDid.flatMap((d) => (d ? d.all : [])), ...done];
        const slid = (a: CachedAction) => slidToCheck.has(a) || stepDid.some((d) => d?.slid.has(a));
        const typed = (words ? lessTypingSetAfter(acts, words, slid) : acts).flatMap((a) => ((a.type === "fill" || a.type === "type") && !("target" in a && a.target && a.target.role === "slider") ? [a.value] : []));
        const r = doneEarlyBy({ i, check: planned.check, wants, atStart, firstHeld, heldBefore, steps: stepDid, doneHere: withShownSaves(done.filter((a) => !failedSends.has(a)), shownAs), typed, goal: o.goal, words: `${planned.title}. ${planned.intent}`, own: Boolean((planned as SavedStep).assert || o.ownChecks?.includes(i)) });
        earlyBy = r;
        return r !== undefined;
      };
      /** The AI was told once that the intent isn't done yet. */
      let toldShort = false;
      /** Told once that nothing it tried worked, on a check that held before the step (said done again: provedNothing decides). */
      let toldNothing = false;
      /** The actor was told once, said done, that the step's asked-for repeats weren't all done (repeatsLeft). */
      let toldRepeats = false;
      let toldTyped = false;
      /** The actor was told once that a fill would replace a value this step typed and never added (uncommittedIn). */
      let toldUncommitted = false;
      /** The dropdown this step chooses in, when its words (or the goal's) name one, and the value it is to hold (dropdown.ts). */
      for (const d of (await dropdownsOn(page)).list) if (d.label) dropdownNames.add(d.label);
      const stepControl = stepDropdown(planned, o.goal, [...dropdownNames]);
      const stepValue = !stepControl ? undefined : planned.check.kind === "field_value" ? planned.check.value : (stepValueCheck(planned, stepControl, o.goal)?.value ?? (planned.check.kind === "text_visible" ? planned.check.text : undefined));
      /** How many times this step's actor was told it chose in another dropdown than the step names. */
      let otherDropdownTold = 0;
      /**
       * Fill the form like a real user (fill.ts): the forms this step held a press for, what each form
       * showed at its last press that went through (by formKey), the actor's line for what it left
       * empty, and the scan taken for the nudge (reused by the press right after it).
       */
      const fillNudge = newNudge();
      const fillPages = new Map<string, FillRecord>();
      let fillHeld = false;
      let fillKept: string | undefined;
      let preScan: { action: unknown; scan: FormScan } | undefined;
      /** The form a press is in, read in the page (never a value said anywhere: only labels and whether each is empty). */
      const scanFor = async (action: Parameters<typeof act>[1]): Promise<FormScan | undefined> => {
        const where = action.type === "press" ? { el: page.locator(":focus") } : "ref" in action && action.ref ? await locateLive(page, action.ref) : "target" in action && action.target ? await locateSaved(page, action.target, rules) : undefined;
        if (!where || !("el" in where)) return undefined;
        return where.el.first().evaluate(formFields, undefined, { timeout: 2000 }).catch(() => undefined);
      };
      /** The press as fill.ts reads it: its type, its key or its control's role and name. */
      const pressOf = (type: string, key: string | undefined, target: { role?: string; name?: string } | undefined) => ({ type, ...(type === "press" ? { key } : {}), ...(target ? { target } : {}) });
      /** A press that sends the form it is in on: a save, the form's own submit button, Enter in a one-line box (fill.ts). */
      const sendsForm = (scan: FormScan, pa: ReturnType<typeof pressOf>) => sendsOn(scan, pa) || (pa.type !== "press" && savePress(pa));
      /** A press the browser would refuse anyway (pay, place an order, delete, a dialog that removes something; a visitor's sign-up): never held to fill more first. */
      const refusedAnyway = (name: string, scan: FormScan) => refusedName(name) ?? (scan.dialog ? refusedName(scan.dialog) : undefined) ?? (ctx.notOwned ? refusedOnOwnAccount(name) : undefined) ?? (ctx.visitor ? refusedSignedOut(name) : undefined);
      /** The step makes a new record (not an edit of one): the only step the nudge holds a press in. */
      const createsHere = createsRecord(`${planned.title}. ${planned.intent}`);
      /** Boxes for another purpose (a search, a finder, a code) the actor was told once to leave empty in this step, by label. */
      const asideHeld = new Set<string>();
      /** A typing of the check's own words was held once in this step (the step sets them another way). */
      let taintHeld = false;
      /** Slides done in this step whose check did not hold just before them (so the slide, not earlier typing, made it hold). */
      const slidToCheck = new Set<CachedAction>();
      /** The site refused an account's password just now, or the sign-in guard stopped another try: the step ends here. */
      let refusedEnd: End | undefined;
      /** An account whose password was typed in this step and not yet sent. */
      let passwordFor: string | undefined;
      /** Something other than a stored value was typed since the last send (a username typed as itself). */
      let typedOwn = false;
      /** This step typed an account's stored or made value (a sign-in step), and whether one was its authenticator code. */
      let typedAccount = false;
      let typedTotp = false;
      let typedPassword = false;
      /** A captcha box stood in front of a send in this step. */
      let heldEnd: End | undefined;
      /**
       * A press (or Enter) that would send a form whose captcha box no one has passed: nothing is
       * pressed, and the step is BLOCKED with the provider named. Read only: the box itself is never touched.
       */
      const widgetHolds = async (action: Parameters<typeof act>[1], target?: Parameters<typeof act>[2]): Promise<Outcome | undefined> => {
        // A double-click is two clicks: held as one is (it could send the form past the box twice over).
        if (!(action.type === "click" || action.type === "dblclick" || action.type === "long_press" || (action.type === "press" && (action.key === "Enter" || action.key === "Space")))) return undefined;
        const where = action.type === "press" ? { el: page.locator(":focus") } : "ref" in action ? await locateLive(page, action.ref) : "target" in action ? await locateSaved(page, action.target, rules) : undefined;
        if (!where || !("el" in where) || !(await guardedSend(where.el.first()))) return undefined;
        const h = await widgetStands();
        if (!h) return undefined;
        heldEnd = h;
        const name = target?.name ?? ("target" in action ? action.target.name : "");
        return { blocked: heldEnd.reason ?? "a check stood in the way", label: action.type === "press" ? `Pressing ${action.key}` : `Clicking on '${clip(mask(name), 60)}'` };
      };
      /**
       * A captcha box on the page that blocks and that no one has passed: the step's BLOCKED end, named.
       * Nothing when there is none.
       */
      const widgetStands = async (): Promise<End | undefined> => {
        const fs = await named(page, n, recording.at());
        const f = fs.find((x) => x.blocking && WIDGET_KINDS.includes(x.kind));
        if (!f || !(await unsolvedWidget(page))) return undefined;
        return metCheck(f.name, n, fs);
      };
      /**
       * act(), with what it met noted for "where a new user might get stuck": the dialog it closed,
       * the nameless control it used, the errors the page showed after it, how long it waited.
       */
      const tracked = async (action: Parameters<typeof act>[1], target?: Parameters<typeof act>[2], to?: Parameters<typeof act>[3]): Promise<Outcome> => {
        // Hard rule 8: a password the site said no to is never typed again, and no account gets more
        // than 3 sign-in submits, so a test can't lock an account out.
        if ((action.type === "fill" || action.type === "type") && action.value) {
          const pw = placeholderNames(action.value).find(isPasswordName);
          const who = pw ? (splitName(pw).label ?? pw) : undefined;
          if (who && guard.rejected.has(who)) {
            signInCode = "AUTH_CREDENTIAL_INVALID";
            return { blocked: `AUTH_CREDENTIAL_INVALID: ${who}'s password was already refused by the site in this run, so it isn't typed again (that could lock the account)`, label: `Typing ${who}'s password` };
          }
          if (who && guard.deviceCheck?.has(who)) {
            signInCode = "DEVICE_CHECK";
            return { blocked: `DEVICE_CHECK: ${who}'s sign-in already met a "confirm it's a new device" page in this run, so it isn't sent again (each send could mail the person)`, label: `Typing ${who}'s password` };
          }
        }
        const pressing = ((action.type === "click" || action.type === "dblclick" || action.type === "long_press") && /^(button|link|menuitem|item)$/.test(target?.role ?? ("target" in action ? action.target.role : "button"))) || (action.type === "press" && action.key === "Enter");
        if (pressing && passwordFor && (guard.submits.get(passwordFor) ?? 0) >= MAX_SIGN_IN_SUBMITS) {
          signInCode = "AUTH_ACCOUNT_LOCKED_OUT";
          return { blocked: `AUTH_ACCOUNT_LOCKED_OUT: ${passwordFor} has had ${MAX_SIGN_IN_SUBMITS} sign-in tries already, the most a run or a suite allows, so it isn't sent again`, label: `Sending ${passwordFor}'s sign-in` };
        }
        const closing = action.type === "click" || (action.type === "press" && action.key === "Escape");
        const dialog = closing ? await openDialog(page) : undefined;
        const looks = action.type === "click" || action.type === "press" || action.type === "fill" || action.type === "select" || action.type === "type";
        const before = looks ? await pageErrors(page) : [];
        const urlBefore = page.url();
        const t = Date.now();
        const sendsBefore = ctx.codeSends?.count.n ?? 0;
        // A live checkout (or a provider's page whose test mode can't be seen) ends the run BLOCKED
        // on sight, before anything is typed into it, before and after every action.
        const liveNow = async () => (pay ? liveOnSight((await payModeOf(page).catch(() => undefined)) ?? { mode: "unknown", providers: [], sightings: [], mayPay: false, reason: "the checkout couldn't be read" }, Boolean(checkoutOf(page.url()))) : undefined);
        const liveBefore = await liveNow();
        if (liveBefore) return { blocked: liveBefore, label: "Going on at the checkout" };
        const held = await widgetHolds(action, target);
        if (held) return held;
        // A step that saves: the check is measured right before each press after its typing, so a check
        // that already held then (the form's own words) is known to prove nothing the save did.
        const pressName = action.type === "press" ? `${action.key}` : (target?.name ?? ("target" in action ? (action.target as { name?: string }).name : "") ?? "");
        // Only a press that reads like a save (Enter in a field, or "Save invoice", "Add", "OK"): a click on a
        // suggestion, a toggle or "Upload file" after the typing isn't the save (intent.ts savePress).
        const pressTarget = action.type === "press" ? undefined : (target ?? ("target" in action ? (action.target as { role?: string; name?: string }) : undefined));
        // What the form this press sends shows, right before it is pressed: kept on the step (fill.ts).
        const fillPress = pressOf(action.type, action.type === "press" ? action.key : undefined, pressTarget);
        const fillRead = wants.submit && !o.saveStateTo && pressCandidate(fillPress) ? (preScan?.action === action ? preScan.scan : await scanFor(action)) : undefined;
        // Enter (or a press) in a search box or search form sends a search, never a save.
        if (fillRead?.search && savePress({ type: action.type, ...(action.type === "press" ? { key: action.key } : {}), ...(pressTarget ? { target: pressTarget } : {}) })) searched = true;
        const isSend = wants.submit && !fillRead?.search && savePress({ type: action.type, ...(action.type === "press" ? { key: action.key } : {}), ...(pressTarget ? { target: pressTarget } : {}) }) && (!wants.fill || done.some((a) => gives(a))) && !(lastSend && lastSend.given === givenSoFar());
        const fillScan = fillRead && !fillRead.signIn && !fillRead.search && sendsForm(fillRead, fillPress) ? fillRead : undefined;
        preScan = undefined;
        const heldPreSend = isSend && EARLY_CHECKS.has(planned.check.kind) ? (await verify(page, withVars(planned.check, lookup), 0).catch(() => ({ ok: false }))).ok : false;
        // The page's plain text right before this action, and the write requests it causes.
        const proofAt = proofSeq++;
        if ((proofOn || refusalOnly) && readings.length < 80) {
          if (!readings.length) {
            keptAtStart = await keptNow(page).catch(() => undefined);
            // The moment of the first action, and the lists then on the page (proof.ts staticLoadRead, freshRows).
            await stampFirstAction(page).catch(() => {});
          }
          readings.push({ seq: proofAt, url: urlKey(page.url()), text: await readPlain(page), fields: await readFields(page), said: await readSaid(page), bare: await readBare(page) });
          await linksOn(page);
        }
        // Before the run first types into a form it will save (or saves), the site's own lists of what the goal makes (the start page,
        // links named like it: "add an invoice" → "Invoices") are read once in a background tab, a plain page
        // load, so the proof can tell a row this save added from one an earlier run left.
        if (proofOn && !o.noReloadCheck && !listsRead && wants.submit && (isSend || action.type === "fill" || action.type === "type" || action.type === "select")) {
          listsRead = true;
          const links = await linksOn(page);
          const here = urlKey(page.url());
          // What the lists are named after: the goal's things, and the step's own title ("Add a test invoice"),
          // as a goal may not name what its steps make ("test the hard things for a new user").
          listsAbout = `${planned.title} ${o.goal}`;
          const lists = [...new Set([o.url, ...listLinks(listsAbout, links.filter((l) => sameSite(l.href)))].map(urlKey))].filter((u) => u !== here && safeToReopen(u, sameSite)).slice(0, 3);
          // A separate browser with the run's cookies (the run's own context closes new tabs).
          // With IndexedDB: a site that keeps its sign-in there is otherwise signed out in the copy.
          const state = lists.length ? await page.context().storageState({ indexedDB: true }).catch(() => page.context().storageState()).catch(() => undefined) : undefined;
          const ctx = lists.length ? await browser.newContext({ ...(state ? { storageState: state } : {}), viewport: page.viewportSize() ?? undefined, serviceWorkers: "block", acceptDownloads: false }).catch(() => undefined) : undefined;
          for (const u of ctx ? lists : []) {
            const tab = await ctx!.newPage().catch(() => undefined);
            if (!tab) break;
            try {
              await tab.goto(u, { waitUntil: "load", timeout: 8000 });
              await tab.waitForTimeout(400);
              // A sign-in form shown while the page checks the session: waited out, a little.
              for (let i = 0; i < 12 && (await tab.locator("input[type=password]").evaluateAll((els) => els.some((e) => (e as HTMLElement).getClientRects().length > 0)).catch(() => false)); i++) await tab.waitForTimeout(300);
              if (readings.length < 80) readings.push({ seq: proofAt, url: urlKey(tab.url()), text: await readPlain(tab) });
            } catch { /* not read: the proof treats it as first seen after the save */ }
            await tab.close().catch(() => {});
          }
          // A list reached by a nav button, not a link (a single-page app's sidebar): its address is learnt here.
          const navCtx = ctx ?? (await browser.newContext({ ...(state ? { storageState: state } : { storageState: await page.context().storageState({ indexedDB: true }).catch(() => undefined) }), viewport: page.viewportSize() ?? undefined, serviceWorkers: "block", acceptDownloads: false }).catch(() => undefined));
          // Always looked for (a link named like the goal's thing may be one that acts, never opened again).
          if (navCtx) {
            const said = (words: string) => emit({ type: "working", n, words: mask(`Finding the site's list: ${words}`), at: recording.at() });
            for (const l of await listsByButtons(navCtx, o.url, listsAbout, sameSite, 2, said).catch((e: unknown) => (said(`couldn't look (${message(e)})`), []))) {
              navLists.add(l.url);
              if (readings.length < 80) readings.push({ seq: proofAt, url: l.url, text: l.text });
            }
          }
          if (navCtx !== ctx) await navCtx?.close().catch(() => {});
          await ctx?.close().catch(() => {});
        }
        // A press on a link: an address change to the link's own address with no page load is its new view (WriteWatch.views).
        writes.begin(proofAt, action.type === "click" && pressTarget?.role === "link" ? await linkAddress(page, pressTarget as Target & { ref?: string }) : undefined);
        if (itemAsk?.latest) {
          if (listReads.length >= LIST_READS_KEPT) listReads.shift();
          listReads.push(await readList(page));
        }
        // A stored value (an account's, a --var, a code) typed in a run that keeps a video: every text box
        // is masked as dots, seen painted in every frame, before the first key, and the box it goes into
        // stays dots. Where that can't be seen (a frame that can't be read, a box the mask doesn't reach),
        // the card goes up instead, drawn, and stays until no field shows it. Neither: not typed.
        const typing = Boolean(cover) && typesStored(action as { type: string; value?: string; url?: string }, mask.every());
        typingNow = typing;
        if (cover && typing) {
          if (await cover.arm(typesSecret(action as { type: string; value?: string; url?: string }, mask.every()))) typedMasked++;
          else {
            if (!(await cover.show(TYPING_CARD))) {
              await cover.disarm();
              return { error: "a stored value isn't typed now: its box couldn't be masked or the screen covered first (the video would show it)", label: "Typing a stored value" };
            }
            typedCovered++;
            if (!cardUp) o.onCover?.({ up: true, words: TYPING_CARD });
            cardUp = true;
          }
        }
        // The guard knows every value the run holds now (a code read from an email joins them).
        if (cover && !typing) await cover.sync();
        // The card comes down only once the action is over and the page has settled (act waits for it),
        // never while a press is still sending the form: the next page may draw the value again.
        pressedNow = action.type === "press" ? undefined : (target?.name ?? ("target" in action ? (action.target as { name?: string }).name : undefined));
        dialogNotes.length = 0;
        tabs.takeNotes();
        const markFrom = pressing ? { sent: requestsSent, at: recording.at(), state: await page.evaluate(pageState).catch(() => ""), alerts: await page.evaluate(alertLines).catch(() => [] as string[]), url: page.url() } : undefined;
        actedIn = current;
        const cardBefore = await outcomeWatch?.before(page);
        if (action.type === "click") {
          const names = await controlNames(page);
          if (names.length) pressSiblings.push(names);
        }
        let outcome = await act(ctx, action, target, to).finally(async () => {
          writes.end();
          lastActionAt = Date.now();
          // The field just typed into is kept by the element itself, whatever found it, and stays dots.
          if (typing) await cover?.markTyped();
          if (typing) await cover?.disarm();
          typingNow = false;
          pressedNow = undefined;
          await cardDown();
        });
        // The local-shop rule let a buy or order press through: said in the run's log, on the action itself.
        if (ctx.localShop?.used && !("blocked" in outcome)) outcome = { ...outcome, label: `${outcome.label} (${localShopNote(page.url())})` };
        else if (ctx.localAsk?.used && !("blocked" in outcome)) outcome = { ...outcome, label: `${outcome.label} (${localAskNote(page.url())})` };
        else if (ctx.goalRemove?.used && !("blocked" in outcome)) {
          outcome = { ...outcome, label: `${outcome.label} (${goalDeleteNote(ctx.goalRemove.used)})` };
          if (!goalDeletes.includes(ctx.goalRemove.used)) goalDeletes.push(ctx.goalRemove.used);
        }
        if ((proofOn || refusalOnly) && "done" in outcome) proofActs.push(actOf(proofAt, outcome.done));
        if ("done" in outcome) await outcomeWatch?.did(cardBefore, page);
        // What a browser box asked and how it was answered, and a window opened or closed, said to the actor.
        const told = [...dialogNotes.splice(0), ...tabs.takeNotes()];
        if (told.length && "done" in outcome) outcome = { ...outcome, note: [outcome.note, ...told].filter(Boolean).join("; ") };
        else if (told.length && "error" in outcome) outcome = { ...outcome, error: `${outcome.error}; ${told.join("; ")}` };
        const liveAfter = "done" in outcome ? await liveNow() : undefined;
        if (liveAfter) {
          // BLOCKED, so the action's record (and its photo) is never kept.
          if ("done" in outcome && outcome.record?.shot) ctx.photos?.drop(outcome.record.shot);
          return { blocked: liveAfter, label: outcome.label };
        }
        // A "send code" press: a code or link is read only from messages after it.
        if ((ctx.codeSends?.count.n ?? 0) > sendsBefore) lastCodeSend = t;
        // Only what the page took to answer (act measures it: what the action started, a page it went
        // to, a wait asked for), never the tool's own time: an action that failed waited on its timeout.
        if ("done" in outcome) waitedMs += outcome.settledMs ?? Date.now() - t;
        // A value it wouldn't type is the test's want, not the site's: only what the page did counts.
        if ("error" in outcome && !outcome.needs && !/^didn't (type|make up)|^didn't click: .*leads off the site|isn't one it presses/.test(outcome.error)) retried ??= `${lowerFirst(outcome.label)} didn't work the first time`;
        if (!("done" in outcome)) {
          // A press that didn't work (not one refused or held): "it tried to press 'Save' and couldn't".
          const t = target ?? ("target" in action ? (action.target as { role: string; name: string; nth: number }) : undefined);
          if ("error" in outcome && t && (action.type === "click" || action.type === "dblclick") && sendName(t.name) && (!wants.fill || done.some((a) => gives(a)))) triedFailed.push({ type: action.type, target: t } as CachedAction);
          return outcome;
        }
        const d = outcome.done;
        const shows = shownWords(outcome.label);
        if (shows) shownAs.set(d, shows);
        if (outcome.form) formOf.set(d, outcome.form);
        if (d.type === "upload" && /\(a built-in test file\)/.test(outcome.note ?? "")) sampleUpload = true;
        if (fillScan) fillPages.set(formKey(fillScan), fillRecordOf(fillScan, mask));
        // (a "Continue" or "Next" back through a wizard isn't a save: only one named like a save, or Enter)
        if (savePress(d) && (d.type === "press" || SAVE_WORD.test("target" in d ? (d.target?.name ?? "") : ""))) savesPressed++;
        if (isSend) {
          // A send of this step pressed while its check didn't hold yet: what the check holds after it may be that save's work.
          if (lastSend && !lastSend.held && heldPreSend && !failedSends.has(lastSend.action)) madeHoldBy ??= lastSend.name;
          lastSend = { name: clip(mask(pressName), 60), held: heldPreSend, action: d, given: givenSoFar() };
        }
        const unnamed = unnamedControl(d);
        if (unnamed) friction.add("unnamed_control", n, `Had to use ${unnamed} with no accessible name`);
        if (d.type === "click" && closesPopup(d.target.name, dialog)) friction.add("popup", n, mask(`Closed a pop-up${dialog ? ` ('${dialog}')` : ""} with '${d.target.name.slice(0, 40)}'`));
        if (d.type === "press" && dialog && !(await openDialog(page))) friction.add("popup", n, mask(`Closed a pop-up ('${dialog}') with Escape`));
        if (outcome.note && /^the form wasn't sent/.test(outcome.note)) friction.add("validation", n, `The form wasn't sent: ${outcome.note.replace(/^the form wasn't sent: /, "")}`);
        const newErrors = looks ? (await pageErrors(page)).filter((e) => !before.includes(e)) : [];
        if (markFrom) {
          const mark: PressMark = { name: mask(pressName || "a control"), from: markFrom.at, to: recording.at(), before: markFrom.state, after: await page.evaluate(pageState).catch(() => markFrom.state), urlBefore: markFrom.url, urlAfter: page.url(), alertsBefore: markFrom.alerts, alertsAfter: await page.evaluate(alertLines).catch(() => markFrom.alerts) };
          mark.sendLike = savePress(d) || namedLikeGoal(pressName, `${o.goal} ${planned.title} ${planned.intent}`);
          mark.requests = requestsSent - markFrom.sent;
          if (d.type === "click" || d.type === "dblclick") mark.item = pressItem(d.target);
          sentBefore.set(mark, markFrom.sent);
          pressMarks.push(mark);
          // One item's control among several of the same name ("Add to cart" on each book) that did nothing at all, in a goal that takes any item: the actor is told to try another item.
          if (!otherItemSaid && !otherItem && d.type === "click" && mark.requests === 0 && mark.before === mark.after && mark.urlBefore === mark.urlAfter && anyItemGoal(o.goal) && (await page.getByRole(d.target.role as Parameters<Page["getByRole"]>[0], { name: d.target.name, exact: true }).count().catch(() => 0)) > 1) otherItem = mask(anotherItemProblem(d.target.name));
          // An error toast or alert that came up right after a send is the site's refusal (not only a form's own alert).
          if (mark.sendLike && sends(d)) for (const said of newRefusals(mark)) if (!newErrors.includes(said)) newErrors.push(mask(said));
        }
        for (const said of newErrors) friction.add("validation", n, mask(`The page showed an error: ${said}`));
        if (sends(d) && (/^the form wasn't sent/.test(outcome.note ?? "") || newErrors.length || (page.url() === urlBefore && (await page.locator("input[type=password]:visible").count().catch(() => 0)) > 0 && (typedPasswordIn(done as { type: string; value?: string; target?: { name?: string } }[], (v) => placeholderNames(v).some(isPasswordName)) || (await page.evaluate(filledPasswordShown).catch(() => true)))))) failedSends.add(d);
        if (d.type === "fill" || d.type === "type") {
          for (const name of placeholderNames(d.value)) {
            const { label, field } = splitName(name);
            if (label) typedAccount = true;
            if (label && field === "totp") typedTotp = true;
            if (label && isPasswordName(name)) typedPassword = true;
          }
          const pw = placeholderNames(d.value).find(isPasswordName);
          if (pw) passwordFor = splitName(pw).label ?? pw;
          // A value typed as itself (not a stored one) beside the password: a refusal may be that value's fault.
          else if (!usesPlaceholder(d.value)) typedOwn = true;
        }
        // A sign-in is sent by a button (or a link acting as one), or Enter: not by a click into a field.
        const sentSignIn = ((d.type === "click" || d.type === "dblclick" || d.type === "long_press") && /^(button|link|menuitem|item)$/.test(d.target.role)) || (d.type === "press" && d.key === "Enter");
        if (sentSignIn && passwordFor && !/^the form wasn't sent/.test(outcome.note ?? "")) {
          // A sign-in was sent: counted, and the page read for a refusal (measured, no AI).
          const who = passwordFor;
          const ownWords = typedOwn;
          passwordFor = undefined;
          typedOwn = false;
          guard.submits.set(who, (guard.submits.get(who) ?? 0) + 1);
          const words = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
          const refused = CREDENTIAL_REFUSED.exec(words);
          // Refused with only stored values typed: the stored credential is wrong, and isn't tried again.
          // Not a password wrong on purpose ({wrong.password}): that refusal is what the goal asks to see.
          if (refused && !ownWords && !refusedOnPurpose(who, vars)) {
            guard.rejected.add(who);
            const locked = /locked|blocked|suspended|too many/i.test(refused[0]);
            signInCode = locked ? "AUTH_ACCOUNT_LOCKED_OUT" : "AUTH_CREDENTIAL_INVALID";
            refusedEnd = {
              verdict: "blocked",
              reason: mask(`${signInCode}: the site said "${refused[0]}" after ${who}'s sign-in was sent, so it isn't tried again this run (more tries could lock the account). ${locked ? "Unlock the account, or use another test account." : `Check ${who}'s stored password, then sign in again.`}`),
            };
          } else if (!refused) {
            // "We sent you an email to confirm it's you", with nothing to type: a new-device check. No one is
            // waited for, and the sign-in isn't sent again (each send could mail the person again).
            const device = await deviceCheckOn(page);
            if (device) {
              (guard.deviceCheck ??= new Set()).add(who);
              signInCode = "DEVICE_CHECK";
              refusedEnd = { verdict: "blocked", reason: mask(`DEVICE_CHECK: the site said "${device}" after ${who}'s sign-in was sent: it asks to confirm a new device, which a run never waits for, so it isn't sent again`), blockedGroup: "credentials" };
            }
          }
        }
        if (sentSignIn) typedOwn = false;
        return outcome;
      };

      // The goal's price limit ("every book shown costs under £20") on the step that measures the goal's claim about every
      // item (the plan's last every_item check): a price stand-in there ("£1") is measured as that limit (quantify.ts).
      if (i === plan.map((p) => p.check.kind).lastIndexOf("every_item")) base.check = boundedUniversal(o.goal, planned.check);
      // The check, measured before anything is done: one that already holds proves little, and says so.
      /** What this step's words let its checks read of what a dropdown offers (offersFor): every measure of its checks takes it. */
      const stepOffers = () => offersFor(page, `${planned.title}. ${planned.intent}`, o.goal, [...dropdownNames]);
      /** The verify options for this step's own checks: what a dropdown offers, read as its words allow. */
      const here = (): VerifyOpts => {
        const offers = stepOffers();
        return { goal: o.goal, ...(offers ? { offers } : {}) };
      };
      const check = withVars(base.check, lookup);
      const heldBefore = planned.check.kind !== "none" && planned.check.kind !== "judged" && (await verify(page, check, 0, here())).ok;
      const everyCheck = forcedUniversal(o.goal, plan.map((p) => p.check));
      if (everyCheck) everyAt[i] = (await verify(page, withVars(everyCheck, lookup), 0)).ok;
      /** The checks it must also meet (a step folded from two, foldLooks), measured as it began: one that already held proves little. */
      const alsoChecks = (planned.also ?? []).filter((c) => c.kind !== "none" && c.kind !== "judged").map((c) => withVars(c, lookup));
      const alsoHeld: boolean[] = [];
      for (const c of alsoChecks) alsoHeld.push((await verify(page, c, 0, here()).catch(() => ({ ok: false }))).ok);
      /** The step's tick boxes and switches as it began (toggleStates), for a saved test without a wrong tick put back. */
      const togglesBefore = await page.evaluate(toggleStates).catch(() => undefined);
      /** A live step's retries (retry.ts retryTold): how many were told, and the step's actions done when the first was. */
      let retriesTold = 0;
      let toldAt: number | undefined;
      /** The toggles changed since the step began, read at each retry told (retry.ts moreTogglesAfterTold). */
      const toggledAtTells: Set<string>[] = [];
      /** Every tick box and switch right before and after each toggle click the step made (retry.ts withoutUndoneToggles). */
      const toggleSnaps = new Map<CachedAction, ToggleSnap>();
      const togglesNow = () => page.evaluate(toggleStates).then((t) => JSON.stringify(t), () => undefined);
      /**
       * The page's lines as the step began that say something was just done ("Order confirmed", "Voucher
       * verified") and weren't there when the test began, after an earlier step of this run pressed
       * something: the step before may already have done this step's work (its press placed the order).
       */
      const stepStartText = await textWithFrames(page, sameSite);
      // A refusal-only goal: the page's error marks as the step began, and the browser's own validation watched from here (refusal.ts).
      if (refusalOnly) await page.evaluate(watchInvalid).catch(() => {});
      const marksAtStart = refusalOnly ? await page.evaluate(refusalMarksOnPage).catch(() => NO_MARKS) : NO_MARKS;
      /** How the screen looked as the step began (a hash, never sent), on a screen the outline can't show: a judge's picture quote may be new only when it changed. */
      const stepStartHash = (await blindNow(`${planned.title} ${planned.intent}`)) ? await screenHash(page) : undefined;
      const doneEarlier = pressedInRun ? changeConfirmations(stepStartText, `${startText}\n${prevStepStart}`, typedInRun.map((t) => t.value)) : [];
      /** Where each of those lines stood as the step began (the card or row around it), for a press of this step that brings one again elsewhere. */
      const doneEarlierAt = (planned.check.kind === "judged" || (heldBefore && check.kind === "text_visible")) && doneEarlier.length ? await Promise.all(doneEarlier.slice(0, 6).map((l) => page.evaluate(contextsWith, l).catch(() => [] as string[]))) : [];
      /** The address as the step began. */
      const urlAtStepStart = page.url();
      // The page's language and address as the first step began: a field named then may be named otherwise after a language switch.
      stepsBegan ??= await page.evaluate(() => ({ lang: document.documentElement.lang || "", url: location.href })).catch(() => undefined);
      // The page's outline then too, when the last step checks a field: a second opinion on a field gone after a
      // language switch may quote only words the page didn't show before the switch.
      if (i === 0 && plan.at(-1)?.check.kind === "field_value" && o.brain?.judge && !measuredOnly) begunOutline = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText).catch(() => undefined);
      /** Ends this step's check gave for a named field gone after a language switch (check.ts fieldVanished): a second opinion may look at those alone. */
      const vanishedEnds = new WeakSet<End>();
      /** A press of this step loaded a page the site refused (declined.ts): the step went another way after it. */
      let refusedHere = false;
      /** Words checked that held as the step began: the blocks they stood in then (fresh.ts), and the new done block this step brought them in. */
      const blocksBefore = heldBefore && check.kind === "text_visible" ? await page.evaluate(blocksWith, check.text).catch(() => [] as string[]) : [];
      let freshDone: string | undefined;
      /** A judged pass whose quote is on a confirmation line this step brought, read by machine: measured as a text check of it would be. */
      let confirmedLine: string | undefined;
      /** A judged pass's quote of the page's own words that appeared after this step's press (or, for a step that only looked, the step before's). */
      let seenQuote: string | undefined;
      /** The step's judged pass rested on a picture of a drawn page its own presses changed (judge.ts DRAWN_PICTURE_JUDGED). */
      let drawnJudged = false;
      /** The page's visible text right before the run's last press, pick or upload so far (what this step's change came of), when it was read. */
      const seenSince = () => {
        const press = [...proofActs].reverse().find((a) => SEEN_AFTER.test(a.type));
        return press ? readings.find((r) => r.seq === press.seq)?.said : undefined;
      };
      /** The step's check is on such a line: the step before finished it (set when that decides the step). */
      /** This step gave no value and pressed nothing (only waited, scrolled, looked): its work can't be its own to fail. */
      const quietStep = () => !done.some((a) => gives(a) || sends(a));
      const heldOnDone = () => (heldBefore && check.kind === "text_visible" && norm(check.text).length >= 3 && namesDone(check.text) ? doneEarlier.find((l) => norm(l).includes(norm(check.text))) : undefined);
      /** This step was passed by a second opinion: its saved check is the judged claim, never the guess it overruled. */
      let judgedClaim: string | undefined;
      // The step's asked press (a hover, a right-click, a double-click) was tried and never done, every try refused or
      // failed: its check not holding says nothing about the site, whatever the actor said. NOT SURE, never FAIL.
      const kindUndoneEnd = (v: Verified, why?: string): End | undefined => {
        if (!askedKind || !askedKindUndone({ asked: askedKind, done: done.filter((d) => !failedSends.has(d)), missed: kindMissed })) return undefined;
        // A step that names another press too, and did it after its last miss (the menu item clicked anyway): the check is the site's.
        if (mixedKind && otherPressDone(done.slice(missedAt).filter((d) => !failedSends.has(d)), askedKind)) return undefined;
        const what = KIND_WORDS[askedKind].replace(/^an? /, "");
        return { verdict: "not_sure", reason: mask(`the tester couldn't do the step's ${what} (every try of it was refused or didn't work${why ? `; ${clip(sawWhy(why), 200)}` : ""}), so its check (${v.expected}) not holding says nothing about the site`), evidence: { expected: mask(v.expected), found: mask(v.found), ...(why ? { why: mask(clip(sawWhy(why), 200)) } : {}) } };
      };
      // Every try of the step's press was covered by a consent wall the tester only answers "no", and the wall still
      // stood at its last try: the check not holding says nothing about the site. BLOCKED, never FAIL (declined.ts).
      const consentEnd = (v: Verified): End | undefined => {
        const cover = ctx.aboutCookies ? undefined : consentStoodInWay(subs);
        return cover ? { verdict: "blocked", blockedGroup: "safety_gate", reason: mask(consentBlockedReason(v.expected, cover)), evidence: { expected: mask(v.expected), found: mask(v.found) } } : undefined;
      };
      // A FACT question's check that shows nothing about the site (saysNothingOfSite: "year" for a yearly price, or one
      // the tester wrote in place of the plan's): its miss is NOT SURE, never FAIL; the answer is read from the page or
      // there is none. One that ends on an error page is the site's FAIL, said when the run ends.
      const questionEchoEnd = (v: Verified): End | undefined => {
        const missed = question ? [check, ...alsoChecks].find((c) => expected(c) === v.expected && saysNothingOfSite(c, question)) : undefined;
        if (!missed) return undefined;
        const why = echoesQuestion(missed, question!) ? "only says the question's own words back" : "was written by the tester in place of the plan's";
        return { verdict: "not_sure", reason: mask(`its check (${v.expected}) ${why}, so its miss shows nothing about the site, and no answer was read`), evidence: { expected: mask(v.expected), found: mask(v.found) } };
      };
      const failedEnd = (v: Verified, why?: string): End => {
        if (v.unsure) {
          // A field gone after a language switch, on a step whose asked press was never done: that is why, said as such, and no second opinion.
          const undone = v.vanished ? kindUndoneEnd(v, why) : undefined;
          if (undone) return undone;
          // The goal's own words a letter off the page's: a likely typo, said as such.
          if (v.near) return { verdict: "not_sure", reason: mask(v.found), evidence: { expected: mask(v.expected), found: mask(v.found) } };
          const e: End = { verdict: "not_sure", reason: mask(`its check couldn't be measured honestly: ${v.found}`) };
          if (v.vanished) vanishedEnds.add(e);
          return e;
        }
        return kindUndoneEnd(v, why) ?? consentEnd(v) ?? questionEchoEnd(v) ?? ({ verdict: "failed", reason: mask(`the check didn't hold: expected ${v.expected}, but it doesn't${why ? ` (${sawWhy(why)})` : ""}`), evidence: { expected: mask(v.expected), found: mask(v.found), ...(why ? { why: mask(sawWhy(why)) } : {}) } });
      };
      /**
       * A step that did nothing but wait, whose check already held before it, measured nothing it did:
       * that is never a pass, whoever says done (a "Buy" step on a page that already shows its check's words).
       * Nor is one whose intent the browser would refuse (buy, pay, delete…) that did nothing at all.
       */
      const provedNothing = (): string | undefined => {
        // A draft's first run says it its own way, below.
        // (A draft the tester wrote itself has its pending steps held as a fresh run's are: by this rule.)
        if (!heldBefore || done.some((a) => a.type !== "wait") || (replay && !planned.actions && !engineDraft)) return undefined;
        // A step that asks to cancel the browser's confirm box, which was cancelled as it opened (in this step or
        // on the step before's press): that answer was the step's action, done by the browser's own dialog handler.
        if (!done.length && cancelledBoxStep(declinedBoxAt, n, `${planned.title}. ${planned.intent}`)) return undefined;
        // Action coverage: a step that did nothing proves only what the goal asks to look at. A goal clause that
        // asks to do something ("buy it", "archive the Welcome message", "press \"Load forecast\"") that no
        // earlier step of this run carried out (clauseDone, from the GOAL's words and the browser's record)
        // leaves this step's held check showing nothing done: NOT SURE, in every mode, whatever an AI judge says
        // of the page. Before any "the step before finished it": a confirmation an earlier press brought (an old
        // "Order confirmed" on the page a link opened) is not the doing this goal asks for.
        // A step meant to do something whose every try failed (a press or a typing that didn't happen): its
        // check holding shows nothing it did. Tries that only look (a scroll, a hover, a wait) are no doing,
        // but a scroll that found its words only in a hint to scroll or find them (or covered) is a failed try.
        const tried = nothingWorked(triedOf(subs, planned.title, planned.intent).filter((t) => !/^(?:Scrolling|Hovering|Waiting|Going)\b/.test(t.label) || hintOnly(t.error)));
        const triedWhy = tried ? mask(`nothing this step tried worked (${tried}), and its check (${expected(check)}) already held before it, so it shows nothing the step did`) : undefined;
        // A step with planned steps still to come only owes the clause if no step of the whole run does it
        // (owedLater, settled when the run ends): a look before the doing ("read the code, then enter it") is no gap.
        const owed = doingLeft(o.goal, kept.flatMap((k) => k.actions ?? []));
        if (owed.length && i < plan.length - 1) owedLater.push({ n, check });
        else if (owed.length) return triedWhy ?? mask(`nothing was done in this step${done.length ? " but waiting" : ""}, and its check (${expected(check)}) already held before it, so it proves nothing: the goal asks to "${clip(owed[0]!, 60)}", and no step before it did that`);
        // Its check is on a confirmation the step before brought ("Order confirmed" after its "Buy now"): not nothing.
        const on = heldOnDone();
        if (on) {
          finishedBy = on;
          return undefined;
        }
        // The step before pressed the control its own check waited for, and this step's check held then, measured: its work.
        if (wentPast?.i === i && !done.length) {
          finishedBy = wentPast.why;
          return undefined;
        }
        // A step that pressed, typed and chose nothing is a look, whatever its words say ("Confirm the price" is
        // "Verify the price"): what it did decides, never which words the planner picked. Danger words (buy,
        // delete, book) are tested only on a control about to be pressed (act.ts), never on the step's prose.
        // A step whose every try failed (triedWhy, above) shows nothing it did.
        return triedWhy;
      };
      const passedEnd = (): End => {
        const nothing = provedNothing();
        if (nothing) return { verdict: "not_sure", reason: nothing };
        // Its words held as the step began, but this step's own press brought them in a new block saying it was done (fresh.ts).
        if (freshDone && heldBefore && done.some((a) => sends(a) && !failedSends.has(a))) return { verdict: "passed" };
        const words = "text" in planned.check && planned.check.text ? norm(planned.check.text) : "";
        // A check on words the test itself typed or went to holds without the site doing anything.
        // Words typed by a step on the way with no check of its own (a search) count as this step's too.
        // Typing the check's number that a slide after it set again (its read-back reached it) isn't the test's own words.
        // Never for a judged check (its screenshot still shows the typed value), nor a check that held before the slide.
        const acts = !words || planned.check.kind === "url_contains" || planned.check.kind === "judged" ? [...carried, ...done] : lessTypingSetAfter([...carried, ...done], words, (a) => slidToCheck.has(a as CachedAction));
        // A value given to a slider (a range control) has no words of its own on the page: words that show it are the page's answer.
        const typedNow = acts.flatMap((a) => ((a.type === "fill" || a.type === "type") && !("target" in a && a.target && "role" in a.target && a.target.role === "slider") ? [a.value] : []));
        const own = typedIsOwn(planned.check, typedNow) || (words !== "" && acts.some((a) => ((a.type === "fill" || a.type === "type") && planned.check.kind === "url_contains" && typedInUrl(planned.check.text, a.value)) || (a.type === "navigate" && planned.check.kind === "url_contains" && norm(a.url).includes(words))));
        // A step that saves, checked only by a control's state it set itself (the box it ticked, the option it chose): proves little.
        // A new block this step's own press brought, saying it was done (fresh.ts), is the save's own proof.
        const ownState = wants.submit && planned.check.kind === "element_state" && SETTABLE_STATES.has(planned.check.state) && done.length > 0 && !(freshDone && namesDone(freshDone) && done.some((a) => sends(a) && !failedSends.has(a)));
        // A step that did something must change what its check sees; one that only looks, what the test began with.
        const weak = (planned as SavedStep).assert && !done.length ? undefined : (done.length ? heldBefore : atStart[i]) ? `its check already held before ${done.length ? "the step" : "the test"}, so it proves little` : own ? "the test typed its check's words itself, so it proves little" : ownState ? OWN_STATE_WEAK : undefined;
        // A step that saves or submits, checked by something that already showed before it pressed save
        // (the form's own words, a wizard's subtitle): that shows nothing the save did. Decision 4.
        // Only a step that gave nothing and pressed nothing itself: one whose own typing or press may have
        // failed can't lean on the step before's confirmation (a second message sent, checked on the first's "sent").
        if (!finishedBy && heldBefore && wants.submit && EARLY_CHECKS.has(planned.check.kind) && done.length && quietStep()) finishedBy = heldOnDone();
        if (finishedBy && wentPast?.i === i && finishedBy === wentPast.why) return { verdict: "passed", weak: mask(`the step before already finished it: ${finishedBy}`) };
        if (finishedBy) return { verdict: "passed", weak: mask(`the step before already finished it: "${clip(finishedBy, 80)}" showed after its press, and wasn't on the page when the test began`) };
        // A step that adds several entries ('type "apples", Enter, then "pears", Enter') on a check an earlier save of
        // its own made hold (it didn't hold when the step began): that check shows the first save, not the last. A
        // step on the way goes on, said as weak; the later steps' checks decide. Never the last step.
        if (wants.submit && EARLY_CHECKS.has(planned.check.kind) && done.length && !heldBefore && lastSend?.held && madeHoldBy && i < plan.length - 1 && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !shortfall()) {
          return { verdict: "passed", weak: mask(`its check (${expected(check)}) came to hold after an earlier save in this step ('${madeHoldBy}'), so it shows that save, not '${lastSend.name}': the next steps' checks decide`) };
        }
        // A step whose only press was a search (Enter in a search box) saved nothing: its check is read like any other step's.
        if (wants.submit && EARLY_CHECKS.has(planned.check.kind) && done.length && (lastSend?.held || (heldBefore && !(searched && !lastSend)))) {
          const when = lastSend?.held ? `before '${lastSend.name}' was pressed` : "when the step began";
          return { verdict: "not_sure", reason: mask(`its check (${expected(check)}) was already true ${when}, so it can't show the save worked: a check on something that only shows after saving (a message, the new entry in its list) would settle it`) };
        }
        // A file the page built itself (a blob: or data: address, not sent by the server) is the
        // page's own words: one holding words the test typed shows nothing was saved. NOT SURE.
        if (planned.check.kind === "download_contains") {
          const file = downloadsOf(page)?.holding(planned.check.text);
          const has = (t: string) => norm(t).length >= 3 && (norm(t).includes(words) || words.includes(norm(t)));
          const typedAt = [...typedInRun, ...typedHere().map((value) => ({ value, at: t0 }))].filter((t) => has(t.value)).map((t) => t.at);
          // Typed by the test, and nothing was ever sent to the site after: the page's own memory.
          if (file?.fromPage && typedAt.length && !(siteWriteAt > Math.min(...typedAt))) return { verdict: "not_sure", reason: mask(`the file (${file.name}) was made by the page itself, not sent by the server, and it holds words the test typed, with nothing sent to the site after they were typed: it shows what the page holds, not that anything was saved`) };
          if (file?.fromPage && !weak) return { verdict: "passed", weak: PAGE_MADE_FILE };
        }
        return { verdict: "passed", ...(weak ? { weak } : {}) };
      };
      // The AI gave up, or the budget ran out: the check is still measured. It not holding is a
      // measured FAIL, with its evidence; only what can't be measured stays "not sure".
      const giveUp = async (why: string, /** The actor's own stuck words, when it said stuck. */ said?: string): Promise<End> => {
        // A check on a delete control the step means to press, which this tester never presses (unless
        // the test's own setup made the thing): not finding it can't be the site's FAIL, the run ends BLOCKED.
        const deleteCheck = deleteCheckBlocked(plan, i, check, { ...(o.mayRemove ? { mayRemove: o.mayRemove } : {}), goalRemove, typed: [...typedInRun.map((t) => t.value), ...typedHere()] });
        const goalDelete = deleteCheck === "next" && goalRemoveAllows(check.kind === "element_visible" ? check.name : (deleteControlCheck(check) ?? ""), goalRemove);
        const deleteEnd = (found: string): End => deleteCheck === "next" ? { verdict: "not_sure", reason: mask(goalDelete ? `${why}; its check (${expected(check)}) is on the delete control the next step would press (the goal's own words ask for that delete): it may be elsewhere on the site, in a row's menu or the item's own page, which this step can't settle` : `${why}; its check (${expected(check)}) is on the delete control the next step would press, and ${DELETE_NEVER}: it may be elsewhere on the site, which can't be settled without pressing it`), evidence: { expected: mask(expected(check)), found: mask(found) } } : ({ verdict: "blocked", blockedGroup: "safety_gate", reason: mask(`${why}; its check (${expected(check)}) is on a delete control, and ${DELETE_NEVER}, so the best this run could end is BLOCKED at it: the tester couldn't find where the site shows it`), evidence: { expected: mask(expected(check)), found: mask(found) } });
        // A judged check is still asked once (never for want of a value): only a plain "fails" counts, a FAIL with its reason.
        if (planned.check.kind === "judged" && !needs.size && !offSite() && !o.signal?.aborted) {
          const j = await judgeNow(planned.check.claim, n, [...typedInRun.map((t) => t.value), ...typedHere()], judgedBefore);
          if (j.verdict === "fails") return deleteCheck ? deleteEnd(j.reason) : { verdict: "failed", reason: mask(`${sawWhy(why)}; and the AI judge said the claim doesn't hold: "${planned.check.claim}"`), evidence: { expected: mask(planned.check.claim), found: j.reason } };
        }
        if (planned.check.kind === "none" || planned.check.kind === "judged") return { verdict: "not_sure", reason: mask(why) };
        const v = await verify(page, check, 0, { ...here(), ...(stepsBegan ? { since: stepsBegan } : {}) });
        // Its measured check holds, and all that's missing is a save press the page didn't need (it
        // saved the typing by itself): giving up doesn't skip the proof. Only a provisional pass, which the
        // fresh-load proof of this step's own values must settle; no judge's word is in it.
        if (v.ok && !needs.size && !o.signal?.aborted && !offSite() && (await shortNow())?.autosaved) return passedEnd();
        if (v.ok) return { verdict: "not_sure", reason: mask(`${why.replace(/[.\s]+$/, "")}; the step wasn't finished, and its own check (${expected(check)}) passing alone proves nothing`) };
        if (deleteCheck) return deleteEnd(v.found);
        // The actor said its tools couldn't press what the step needs (no number for it, no picture), and nothing of
        // the press asked for was done: the check not holding says nothing about the site. NOT SURE, never FAIL.
        if (said !== undefined && (!v.unsure || v.vanished) && couldNotAct({ asked: askedKind, done: done.filter((d) => !failedSends.has(d)), why: said })) {
          const what = askedKind ? KIND_WORDS[askedKind].replace(/^an? /, "") : "action";
          const saw = plainAiWords(said).replace(/[.\s]+$/, "");
          return { verdict: "not_sure", reason: mask(`the tester couldn't do the step's ${what} (${clip(saw, 200)}), so its check (${expected(check)}) not holding says nothing about the site`), evidence: { expected: mask(v.expected), found: mask(v.found), why: mask(clip(saw, 200)) } };
        }
        return failedEnd(v, why);
      };
      /** A bot check the page shows now, waited on; one that stays ends the step BLOCKED. */
      const wallNow = async (): Promise<End | undefined> => {
        const check = await standsNow(page);
        if (!check) {
          // A new page's protections are named as the run meets them, blocking or not.
          if (page.url() !== namedAt) await named(page, n, recording.at());
          return undefined;
        }
        const fs = await named(page, n, recording.at());
        return metCheck(check, n, fs);
      };
      /** A safety stop: a bot check's own control ("Press & Hold") that wasn't pressed is the wall, said as such. */
      const blockedBy = (why: string): End => {
        if (heldEnd) return heldEnd;
        if (why.endsWith(CHALLENGE_REFUSED)) return metWall(A_CHALLENGE, n);
        // A code or link that couldn't be had: no message while the inbox answered is the app's
        // FAIL; an inbox that didn't answer is BLOCKED; a message whose code isn't certain, not sure.
        const code = /^(CODE_NOT_RECEIVED|CODE_SOURCE_UNAVAILABLE|CODE_NOT_SURE|CODE_NEEDS_PERSON|SMS_CODE_NEEDED|TEST_CODE_NOT_ALLOWED): /.exec(why)?.[1] as Fresh extends infer F ? (F extends { code: infer C } ? C : never) : never;
        if (code) {
          signInCode = code;
          // A code that went to the person's own inbox or phone (a text too): no one is waited for, so BLOCKED, never a pass.
          if (code === "CODE_NEEDS_PERSON" || code === "SMS_CODE_NEEDED" || code === "TEST_CODE_NOT_ALLOWED") return { verdict: "blocked", reason: mask(why), blockedGroup: "credentials" };
          return { verdict: code === "CODE_NOT_RECEIVED" ? "failed" : code === "CODE_NOT_SURE" ? "not_sure" : "blocked", reason: mask(why) };
        }
        // A control the safety gate kept from being pressed (act.ts: "… wasn't pressed: it reads like deleting …"): its group, measured.
        return { verdict: "blocked", reason: mask(why), ...(/\bwasn't pressed: /.test(why) ? { blockedGroup: "safety_gate" as const } : {}) };
      };
      /**
       * A check the step also carries, measured as its own check is: what a dropdown offers read only as the step's
       * words allow (stepOffers), and an option held to the dropdown they name (namedDropdownOffers).
       */
      const alsoVerify = async (c: Check): Promise<Verified> => {
        const offers = stepOffers();
        const v = await verify(page, c, o.checkWaitMs ?? (o.visitor ? VISITOR_CHECK_WAIT_MS : undefined), { typed: typedHere(), goal: o.goal, ...(offers ? { offers } : {}) });
        if (!v.ok && !(offers && v.unsure && v.found === SEVERAL_DROPDOWNS)) return v;
        const off = await namedDropdownOffers(page, c, `${planned.title}. ${planned.intent}`, o.goal, [...dropdownNames]);
        if (!off) return v;
        if (off.verdict === "not_sure" && !v.ok) return v;
        return { ok: false, expected: v.expected, found: off.evidence?.found ?? off.reason ?? "", ...(off.verdict === "not_sure" ? { unsure: true as const } : {}) };
      };
      /** What this step (and the steps on the way it carries) typed: a judge's quote of only these proves nothing. */
      const typedHere = () => [...carried, ...done].flatMap((a) => (a.type === "fill" || a.type === "type" ? [a.value] : []));
      liveTyped = () => [...typedInRun.map((t) => t.value), ...typedHere()];
      /**
       * The first of the checks the step also carries that doesn't hold now, or nothing: each given the same wait as the
       * after-loop guard (verify returns at once on one that holds), so a check that settles a moment later is no miss.
       */
      const alsoMiss = async (): Promise<{ c: Check; v: Verified } | undefined> => {
        for (const c of alsoChecks) {
          const v = await alsoVerify(c).catch(() => ({ ok: false, expected: expected(c), found: "it couldn't be measured" }) as Verified);
          if (!v.ok) return { c, v };
        }
        return undefined;
      };
      /**
       * retry.ts echoedAfterTold: a check that holds only on words this step typed after a retry told it them (a new
       * todo named "2 items left"): NOT SURE, never passed. Its own words (title, intent, goal, given values, what it
       * typed before it was told) are no echo.
       */
      const echoEnd = (): End | undefined => {
        if (toldAt === undefined) return undefined;
        const values = (as: readonly CachedAction[]) => as.flatMap((a) => (a.type === "fill" || a.type === "type" ? [a.value] : []));
        const after = values(done.slice(toldAt));
        if (!after.length) return undefined;
        const own = [planned.title, planned.intent, o.goal, ...(o.given ?? []), ...values([...carried, ...done.slice(0, toldAt)])];
        for (const c of [check, ...alsoChecks]) {
          const want = c.kind === "text_visible" ? c.text : c.kind === "element_visible" ? c.name : c.kind === "field_value" ? c.value : undefined;
          if (want && echoedAfterTold(after, want, own)) return { verdict: "not_sure", reason: mask(`its check (${expected(c)}) holds only on words this step typed after it was told them, which never count`) };
        }
        return undefined;
      };
      /**
       * A text check on a screen drawn on a canvas, that pressed at points of it (judge.ts drawnTextWanted):
       * its words are only drawn, so a picture is judged for them. Only a "holds" whose own words repeat
       * the check's exactly is a pass, labelled judged; anything else leaves the measured result as it was.
       */
      const drawnTextLook = async (): Promise<End | undefined> => {
        if (check.kind !== "text_visible" || o.signal?.aborted || offSite() || !stepStartHash) return undefined;
        const text = check.text;
        const typed = [...typedInRun.map((t) => t.value), ...typedHere()];
        const inText = await page.evaluate((w) => (document.body?.innerText ?? "").toLowerCase().replace(/\s+/g, " ").includes(w.toLowerCase().replace(/\s+/g, " ")), text).catch(() => true);
        const hashNow = await screenHash(page);
        const c = { kind: check.kind, text, inText, blind: await blindNow(`${planned.title} ${planned.intent}`), pressedAt: done.some((a) => a.type === "click_at" && a.press !== "hover" && !failedSends.has(a)), screenChanged: hashNow ? hashNow !== stepStartHash : undefined, typed };
        if (!drawnTextWanted(c)) return undefined;
        const j = await judgeNow(drawnTextClaim(text), n, typed, judgedBefore, { stepStart: stepStartText, stepHash: stepStartHash });
        if (j.verdict !== "holds" || !j.image || !drawnTextRead(j.reason, text)) return undefined;
        const p = passedEnd();
        if (p.verdict !== "passed") return undefined;
        return { ...p, judged: { by: "check", reason: mask(`"${clip(text, 60)}" is drawn on a canvas, not page text, so an AI judge read it in a picture: ${j.reason}`), image: true } };
      };
      const measure = async (): Promise<End | Verified> => {
        const off = offSite();
        if (off) return { verdict: "blocked", reason: mask(off) };
        const wall = await wallNow();
        if (wall) return wall;
        if (planned.check.kind === "judged") {
          // Judged, not measured: one ask of the judge, its pass always labelled. It is told what this step
          // did (the browser's own record), never as evidence: its quotes must still be the page's words.
          // A clause about how many browser boxes came up (alert, confirm, prompt) is measured by the browser's own
          // count of the boxes it answered, never judged (no page shows it): the judge is asked the rest.
          const boxes = browserBoxClause(planned.check.claim);
          const counted = boxes && boxesRaised >= 1 ? boxCountEnd(boxes, boxesRaised) : undefined;
          if (counted) return { verdict: counted.verdict, reason: mask(counted.reason), ...(counted.verdict === "failed" ? { evidence: { expected: mask(planned.check.claim), found: mask(counted.reason) } } : {}) };
          const claimNow = boxes && boxesRaised >= 1 ? boxes.rest : planned.check.claim;
          const did = done.map((a) => labelOf(a, mask));
          // The finished-earlier lines the judge may lean on: a quiet step's, or those a press of this step
          // (one that typed nothing) brought again in a new place, measured (fresh.ts freshAgain).
          const pressedAgain = !quietStep() && !done.some((a) => gives(a)) && done.some((a) => sends(a) && !failedSends.has(a));
          const finished = quietStep() ? doneEarlier : pressedAgain && doneEarlierAt.length ? freshAgain(doneEarlier.slice(0, 6), doneEarlierAt, await Promise.all(doneEarlier.slice(0, 6).map((l) => page.evaluate(contextsWith, l).catch(() => [] as string[])))) : [];
          let j = await judgeNow(claimNow, n, [...typedInRun.map((t) => t.value), ...typedHere()], judgedBefore, { did, ...(finished.length ? { finished } : {}), stepStart: stepStartText, ...(stepStartHash ? { stepHash: stepStartHash } : {}), ...(seenSince() !== undefined ? { seenSince: seenSince()! } : {}) });
          if (j.verdict === "fails") {
            // The page may still be finishing what the step started (a total worked out, a list
            // loading), as a measured check is waited on: a page that changes within the check's wait
            // is judged once more. One that doesn't change keeps its "fails".
            const w = await waitForChange({ signature: pageSignature(page), everyMs: 250, maxMs: o.checkWaitMs ?? (o.visitor ? VISITOR_CHECK_WAIT_MS : CHECK_WAIT_MS), ...(o.signal ? { signal: o.signal } : {}) });
            if (w.end === "changed") j = await judgeNow(claimNow, n, [...typedInRun.map((t) => t.value), ...typedHere()], judgedBefore, { did, ...(finished.length ? { finished } : {}), stepStart: stepStartText, ...(stepStartHash ? { stepHash: stepStartHash } : {}), ...(seenSince() !== undefined ? { seenSince: seenSince()! } : {}) });
          }
          // Unsure on a page still saying it is loading: waited on (bounded), and judged once more once it isn't.
          if (j.verdict === "not_sure" && j.loading) {
            const t = Date.now();
            let gone = false;
            while (!gone && Date.now() - t < LOADING_WAIT_MS && !o.signal?.aborted) {
              await page.waitForTimeout(500);
              gone = !loadingLine(await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText, () => j.loading!));
            }
            if (gone) j = await judgeNow(claimNow, n, [...typedInRun.map((t) => t.value), ...typedHere()], judgedBefore, { did, ...(finished.length ? { finished } : {}), stepStart: stepStartText, ...(stepStartHash ? { stepHash: stepStartHash } : {}), ...(seenSince() !== undefined ? { seenSince: seenSince()! } : {}) });
          }
          // Still unsure on the outline alone (no picture went): one second look with a picture of the
          // screen. Only its "holds" with quotes of the page's own words is taken; anything else keeps the first doubt.
          if (secondLookWanted(j)) {
            const again = await judgeNow(claimNow, n, [...typedInRun.map((t) => t.value), ...typedHere()], judgedBefore, { did, second: true, ...(finished.length ? { finished } : {}), stepStart: stepStartText, ...(stepStartHash ? { stepHash: stepStartHash } : {}), ...(seenSince() !== undefined ? { seenSince: seenSince()! } : {}) });
            if (again.verdict === "holds") j = again;
          }
          // Held only on a confirmation the step before brought: finished by it, said so (weak).
          // One this step's own press brought again in a new place is this step's own confirmation, measured.
          if (j.verdict === "holds" && j.earlier && !quietStep()) confirmedLine = j.earlier;
          else if (j.verdict === "holds" && j.earlier) finishedBy = j.earlier;
          if (j.verdict === "holds" && j.confirms) confirmedLine = j.confirms;
          if (j.verdict === "holds" && j.seen) seenQuote = j.seen;
          if (j.verdict === "holds" && j.drawn) drawnJudged = true;
          const boxSaid = claimNow !== planned.check.claim ? ` (measured, not judged: the browser answered ${boxesRaised} box${boxesRaised === 1 ? "" : "es"} the page raised, as the check asks)` : "";
          if (j.verdict === "holds") return { ...passedEnd(), judged: { by: "check", reason: `${confirmedLabel(confirmedLine ?? finishedBy, j.reason, mask)}${boxSaid}`, image: j.image } };
          if (j.verdict === "fails") return { verdict: "failed", reason: mask(`the AI judge said the claim doesn't hold: "${claimNow}"`), evidence: { expected: mask(claimNow), found: j.reason } };
          return { verdict: "not_sure", reason: j.reason };
        }
        emit({ type: "working", n, words: mask(`Checking ${expected(check)}`), at: recording.at() });
        const t = Date.now();
        const offers = stepOffers();
        const v = await verify(page, check, o.checkWaitMs ?? (o.visitor ? VISITOR_CHECK_WAIT_MS : undefined), { boxes: stepBoxes.filter((b) => b.step === n), typed: typedHere(), scroll: checkMayScroll(`${planned.title}. ${planned.intent}`), goal: o.goal, ...(offers ? { offers } : {}), ...(stepsBegan ? { since: stepsBegan } : {}) });
        // A check that held after a wait waited on the page; one that never held waited on its own timeout.
        if (v.ok) waitedMs += Date.now() - t;
        // An option shown that the words say a named dropdown offers: it must be that dropdown's own (another
        // dropdown listing it proves nothing about the named one). Read from that control alone; nothing pressed.
        // So too an option held NOT SURE as offered by one of several dropdowns: the one named may say FAIL.
        if (v.ok || (offers && v.unsure && v.found === SEVERAL_DROPDOWNS)) {
          const offered = await namedDropdownOffers(page, check, `${planned.title}. ${planned.intent}`, o.goal, [...dropdownNames]);
          if (offered) return { verdict: offered.verdict, reason: mask(offered.reason ?? ""), ...(offered.evidence ? { evidence: { expected: mask(offered.evidence.expected), found: mask(offered.evidence.found) } } : {}) };
        }
        // Words a drawn screen shows (a keypad's display painted on a canvas) are never page text: judged on a picture.
        if (!v.ok) {
          const drawnEnd = await drawnTextLook();
          if (drawnEnd) return drawnEnd;
        }
        // An address or title that holds on a page saying it isn't there ("Product not found") proves
        // nothing the goal asked: not sure, never a pass (unless the goal is about such a page).
        if (v.ok && (planned.check.kind === "url_contains" || planned.check.kind === "title_contains") && !NOT_FOUND.test(`${o.goal} ${planned.check.text}`)) {
          // Said in its title or heading (a bare 404 status, as a form posted to a stub, isn't enough).
          const gone = await notFound(page, { status: false });
          // The step's own navigation landed on a missing page (it answered 404, or says "Page not found"): a measured FAIL.
          const broken = gone ? await brokenLanding(page, urlAtStepStart) : undefined;
          if (broken) return { verdict: "failed", reason: mask(`the step went to ${shortAddress(page.url())}, and that page isn't there: ${clip(broken, 100)}`), evidence: { expected: mask(`the page the step leads to (${expected(check)})`), found: mask(`a missing page: ${clip(broken, 100)}`) } };
          if (gone) return { verdict: "not_sure", reason: mask(`its check holds (${expected(check)}), but the page says "${clip(gone, 80)}"`) };
        }
        freshDone = v.ok && heldBefore && check.kind === "text_visible" && blocksBefore.length ? freshDoneBlock(blocksBefore, await page.evaluate(blocksWith, check.text).catch(() => [] as string[]), check.text, [...typedInRun.map((t) => t.value), ...typedHere()]) : undefined;
        // Its words are on a confirmation the step before brought ("Order confirmed"), and this step's own
        // press (one that typed nothing) brought that line again in a new place (another card's "Order
        // confirmed"): this step's own confirmation, measured, as for a judged check (fresh.ts freshAgain).
        if (v.ok && !freshDone && heldBefore && check.kind === "text_visible" && doneEarlierAt.length && !done.some((a) => gives(a)) && done.some((a) => sends(a) && !failedSends.has(a))) {
          const on = heldOnDone();
          const k = on ? doneEarlier.indexOf(on) : -1;
          if (on && k >= 0 && k < doneEarlierAt.length && freshAgain([on], [doneEarlierAt[k]!], [await page.evaluate(contextsWith, on).catch(() => [] as string[])]).length) freshDone = on;
        }
        return v.ok ? passedEnd() : v;
      };

      /**
       * The planner's own guessed check on the last step didn't hold, though the step's actions
       * finished (the actor said done, or stuck on that check). The judge is asked once, with the goal's
       * words; only a "holds" with quotes found on the page passes it, labelled, with the check it overruled.
       */
      const secondLook = async (failed: End): Promise<End> => {
        // An address check whose words the planner took from the name of the link this step pressed
        // ("doc" for the Docs link, which goes to /about): measured instead as the address having changed
        // from where the step began, to a page of the site that isn't a not-found one. Labelled weak.
        // The step pressed the very control its check waits for ("Confirm ship", checked by a Confirm button
        // showing): it went past its check. The next step's measured check, holding now and not when the
        // test began, is what it led to.
        const nextStep = plan[i + 1];
        const pastBy = failed.verdict === "failed" && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && nextStep && !o.ownChecks?.includes(i + 1) ? wentPastCheck(planned.check, nextStep.check, done.flatMap((a) => (POINTER_TURNS.has(a.type) && "target" in a && a.target && !failedSends.has(a) ? [a.target] : []))) : undefined;
        if (pastBy && nextStep && !atStart[i + 1] && (await verify(page, withVars(nextStep.check, lookup), 0)).ok) {
          wentPast = { i: i + 1, why: `it pressed "${clip(pastBy, 40)}" itself, and this step's check (${expected(withVars(nextStep.check, lookup))}) held right after` };
          return { verdict: "passed", weak: mask(`it went past its check (${expected(check)}): it pressed "${clip(pastBy, 40)}" itself, the control the check waits for; the next step's check (${expected(withVars(nextStep.check, lookup))}) holds now`) };
        }
        if (failed.verdict === "failed" && planned.check.kind === "url_contains" && !(planned as SavedStep).assert && !o.ownChecks?.includes(i)) {
          const link = addressFromLinkName(planned.check.text, o.goal, done.flatMap((a) => (a.type === "click" && "target" in a && a.target ? [a.target] : [])));
          const now = page.url();
          const at = (u: string) => u.replace(/#.*$/, "");
          if (link && at(now) !== at(urlAtStepStart) && sameSite(now) && linkLedThere(link, now) && !(await notFound(page, { status: false }))) {
            return { verdict: "passed", weak: mask(`its check (the address contains "${planned.check.text}") was a guess from the name of the link it pressed ("${clip(link.name || link.text || "", 40)}"): measured instead, the address changed from ${shortAddress(urlAtStepStart)} to ${shortAddress(now)}`) };
          }
        }
        // A check on words this step typed into the page itself: the test's own typing never counts as the
        // page's words, so it could never hold. Where a box or editor holds them, nothing was measured: NOT SURE, never a FAIL.
        // Only a step that types and sends nothing: words still in the box after a save that should have shown them stay its FAIL.
        if (failed.verdict === "failed" && planned.check.kind === "text_visible" && !wants.submit && typedHere().some((v) => norm(v).includes(norm(check.kind === "text_visible" ? check.text : ""))) && (await page.evaluate(typedWordsInBox, check.kind === "text_visible" ? check.text : "").catch(() => false))) {
          // A step on the way (not the last, not the person's own check): the words are in the box, measured, so
          // the typing took; the later steps' checks decide what it did, as for words typed in an earlier step.
          if (i < plan.length - 1 && !(planned as SavedStep).assert && !o.ownChecks?.includes(i)) return { verdict: "passed", weak: mask(`its check (${expected(check)}) is the words this step typed itself, which never count as the page's own words; they are in the box it typed into (measured), so the next steps' checks decide`) };
          return { verdict: "not_sure", reason: mask(`its check (${expected(check)}) is the words this step typed itself, which never count as the page's own words, so it couldn't show anything; they are in the box it typed into`), ...(failed.evidence ? { evidence: failed.evidence } : {}) };
        }
        // A guessed check on something the goal never names, on a step whose typed goal values now show: NOT SURE, never a FAIL.
        // The last step's guess still gets its second opinion first.
        if (failed.verdict === "failed" && planned.check.kind === "text_visible" && wants.submit && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !(i === plan.length - 1 && o.brain?.judge && !secondAsked)) {
          const shownVals = unaskedCheckMissed(planned.check.text, o.goal, typedHere(), stepStartText, await textWithFrames(page, sameSite).catch(() => ""), o.given ?? []);
          if (shownVals) return { verdict: "not_sure", reason: mask(`its check (${expected(check)}) was a guess at something the goal never names, and it didn't hold; what this step typed from the goal ("${shownVals.join('", "')}") shows on the page now, so the guess may be what was wrong, not the site`), ...(failed.evidence ? { evidence: failed.evidence } : {}) };
        }
        // A named field gone after the page switched language (check.ts fieldVanished), on the last step, which only
        // looks (lookStep: a step that asks to pick, type or press never gets this, unless it is a look folded onto
        // the doing before it and that doing was done) and whose every try worked. The judge is asked once
        // with the goal's words. Only its "holds", quoting the page's own words that it didn't show as the steps began
        // (before the switch), passes it, labelled as a second opinion; anything else stays NOT SURE. Never the
        // person's own check, and never a step whose press changed nothing on the page.
        if (failed.verdict === "not_sure" && vanishedEnds.has(failed) && planned.check.kind === "field_value" && i === plan.length - 1 && !secondAsked && o.brain?.judge && !measuredOnly && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !planned.actions && !healFrom && begunOutline !== undefined && lookStep(planned, done.filter((d) => !failedSends.has(d)).length > 0) && !subs.some((x) => x.blocked || x.error) && !done.some((d) => failedSends.has(d)) && !shortfall() && !offSite()) {
          const claim = secondOpinionClaim(o.goal);
          if (claimProblem(claim)) return failed;
          if (lastBefore !== undefined && done.some(sends)) {
            const now = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText, () => undefined);
            if (now !== undefined && sameOutline(now, lastBefore)) return { ...failed, reason: mask(`${failed.reason ?? "its check couldn't be measured"}; the step's press changed nothing on the page, so no AI was asked`) };
          }
          secondAsked = true;
          const typed = [...typedInRun.map((t) => t.value), ...typedHere()];
          // The goal's own words ("Polski") quoted alone prove nothing, nor words the page showed before the switch.
          const j = await judgeNow(claim, n, typed, begunOutline, { goal: o.goal, began: startText, did: done.map((a) => labelOf(a, mask)) });
          if (j.verdict !== "holds") return { ...failed, reason: mask(`${failed.reason ?? "its check couldn't be measured"}. An AI judge also looked: ${j.reason}`) };
          judgedClaim = claim;
          if (j.seen) seenQuote = j.seen;
          return { verdict: "passed", judged: { by: "second opinion", reason: j.reason, image: j.image, overruled: `the planned check couldn't be measured: ${expected(check)} (the field's label changed with the page's language)` } };
        }
        if (failed.verdict !== "failed" || !failed.evidence || secondAsked || !o.brain?.judge) return failed;
        // The person's own check (an Assert step, or a card they edited) is never overruled.
        if ((planned as SavedStep).assert || o.ownChecks?.includes(i)) return failed;
        const asked = { check: planned.check, last: i === plan.length - 1, failedOnCheck: true, ownActions: !planned.actions && !healFrom && !subs.some((x) => x.blocked), measuredOnly, goal: o.goal, ...(o.given ? { given: o.given } : {}) };
        const typed = [...typedInRun.map((t) => t.value), ...typedHere()];
        /** A check guessed from the goal's own words ("complete"), on a page that changed to say it went through ("Gift card sent"). */
        let shift: string | undefined;
        /** A drawn screen (a canvas) whose check's words the goal only describes ("an error"): the judge's picture shows it. */
        let drawn = false;
        if (!secondOpinionWanted(asked)) drawn = !offSite() && secondOpinionWanted({ ...asked, drawnPage: true }) && (await blindNow(`${planned.title} ${planned.intent}`));
        if (!drawn && !secondOpinionWanted(asked)) {
          if (lastBefore === undefined || offSite() || !secondOpinionWanted({ ...asked, goalWordGuess: true })) return failed;
          const now = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText, () => "");
          // A clear error on the page stays the FAIL it measured.
          if (pageErrorLine(now, lastBefore)) return failed;
          shift = successShift(lastBefore, now, typed);
          if (!shift) return failed;
        }
        // Action coverage: this step pressed the control that does what the goal asks ("confirm it" by Confirm,
        // clauseDone), its check didn't hold, and the page is just as it was when the step began (same address,
        // same outline, its states included): the press did nothing, measured. A judge sees the page, never
        // what the press did, so it isn't asked to overrule the check.
        if (lastBefore !== undefined && done.some((a) => sends(a) && !failedSends.has(a)) && goalDoings(o.goal).some((c) => clauseDone(c, done)) && page.url().replace(/#.*$/, "") === urlAtStepStart.replace(/#.*$/, "")) {
          const now = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText, () => undefined);
          if (now !== undefined && sameOutline(now, lastBefore)) return { ...failed, reason: mask(`${failed.reason ?? "its check didn't hold"}; the press that does what the goal asks changed nothing on the page, so no AI was asked to overrule it`) };
        }
        secondAsked = true;
        const claim = secondOpinionClaim(o.goal);
        // The claim quotes the whole goal, the words typed to get there included: only the values it checks say
        // whether a "fails" is about typed text (the card's outcome values and this check's own words, all of them).
        const c = check as { text?: unknown; name?: unknown; value?: unknown };
        const checkWords = [c.text, c.name, c.value].filter((w): w is string => typeof w === "string");
        const checked = secondOpinionChecked((o.goalCard ?? cardByCode(o.goal, "")).outcomes, checkWords);
        // The goal-words case: quotes must be the page's own words (not the goal's, not the typing), new since the step began.
        // The page's words when the test began go with it: the goal may point at what the page asked for then ("the date the page requires").
        // The step's own record goes with it (judge.ts stepRecordNote): a flow that ends on a bare message
        // ("Plan activated") after the press on the very choice ("Confirm Pro plan") is the site's answer to that press.
        const did = done.map((a) => labelOf(a, mask));
        const j = shift ? await judgeNow(claim, n, typed, lastBefore, { goal: o.goal, began: startText, did, checked, ...(seenSince() !== undefined ? { seenSince: seenSince()! } : {}) }) : await judgeNow(claim, n, typed, judgedBefore, { began: startText, did, checked, ...(drawn && stepStartHash ? { stepHash: stepStartHash } : {}), ...(seenSince() !== undefined ? { seenSince: seenSince()! } : {}) });
        // A guessed check missed and the page changed to say something like success: only the judge's "not_sure" is NOT SURE.
        // A judge "fails" agrees with the measured miss: that stays a FAIL, saying what the page changed to.
        if (j.verdict === "fails" && shift) return { ...failed, reason: mask(`${(failed.reason ?? "its check didn't hold").replace(/\.+$/, "")}. The page also changed to show "${clip(shift, 80)}", and an AI judge looked and agreed it doesn't hold${j.reason && !/^the AI judge said the claim doesn't hold$/.test(j.reason) ? `: ${j.reason}` : ""}`) };
        if (j.verdict === "not_sure" && shift) return { verdict: "not_sure", reason: mask(`its check (${failed.evidence.expected}) was a guess from the goal's words and didn't hold, but the page changed to say "${clip(shift, 80)}": an AI judge looked and couldn't confirm the goal from the page (${j.reason})`), evidence: failed.evidence };
        // On a drawn screen, the check's words were never the page's to show: only the judge's "fails" is a FAIL.
        if (j.verdict !== "holds" && drawn && j.verdict !== "fails") return { verdict: "not_sure", reason: mask(`its check (${failed.evidence.expected}) only describes what to see, on a screen drawn on a canvas the outline can't read, and an AI judge that looked at a picture couldn't confirm the goal (${j.reason})`), evidence: failed.evidence };
        // The check's words were the name of the control this step pressed, gone with the screen that press
        // replaced: its not holding shows nothing wrong. Only the judge's "fails" is a FAIL; else NOT SURE, never a pass.
        const ownName = j.verdict === "not_sure" && !(await verify(page, check, 0, here()).catch(() => ({ ok: false }))).ok ? checkWasPressedName(check, done.flatMap((a) => (POINTER_TURNS.has(a.type) && "target" in a && a.target && !failedSends.has(a) ? [a.target] : []))) : undefined;
        if (ownName) return { verdict: "not_sure", reason: mask(`its check (${failed.evidence.expected}) is words of the control this step pressed ("${clip(ownName, 40)}"), which went with the screen that press replaced, and an AI judge couldn't confirm the goal from the page (${j.reason})`), evidence: failed.evidence };
        // "the AI judge wasn't sure: …" said once: "An AI judge also looked and wasn't sure: …"; a "fails", as agreeing.
        // A reach goal (end up on, get to, a card of reaches) whose check measured a miss: the judge's holds never
        // overrules it on a page the reach guards read as no reach (back where it began, an error line, a server
        // error), nor unless one of its quotes names the place the goal asks to reach (judgedReachProblem).
        if (j.verdict === "holds") {
          const places = reachGoalPlaces(o.goal, o.goalCard);
          const refused = places.length ? judgedReachProblem({ places, quotes: j.quotes ?? [], problem: await reachProblemOn(page, { start: startedOn, addr: addressOf, ...(startSig ? { startSig } : {}), goal: o.goal, wentBack: GOES_BACK.test(o.goal) && [...kept.flatMap((k) => k.actions ?? []), ...done].at(-1)?.type === "back" }) }) : undefined;
          if (refused) return { ...failed, reason: mask(`${(failed.reason ?? "its check didn't hold").replace(/\.+$/, "")}. An AI judge said the goal holds, but a judge can't overrule a measured miss here: ${refused}`) };
        }
        if (j.verdict !== "holds") return { ...failed, reason: `${failed.reason ?? ""}. ${j.verdict === "fails" ? `An AI judge also looked and agreed it doesn't hold${j.reason && !/^the AI judge said the claim doesn't hold$/.test(j.reason) ? `: ${j.reason}` : ""}` : /^the AI judge /.test(j.reason) ? `An AI judge also looked and ${j.reason.replace(/^the AI judge /, "")}` : `An AI judge also looked: ${j.reason}`}` };
        judgedClaim = claim;
        if (j.seen) seenQuote = j.seen;
        if (j.drawn) drawnJudged = true;
        return { verdict: "passed", judged: { by: "second opinion", reason: j.reason, image: j.image, overruled: `the planned check didn't hold: ${failed.evidence.expected} (${failed.evidence.found})` } };
      };

      // Replay: each saved action as it was; a missing element hands the rest of the step to the AI.
      let needAi = !planned.actions;
      /** The saved actions all worked but stop short of what the step says: what is left, for the AI (or the reason with none). */
      let unfinished: string | undefined;
      /** A saved element that has gone, or a saved action that no longer worked, in a person's words. */
      let missing: string | undefined;
      const heal = !o.noHeal && Boolean(o.brain) && !stopHeld;
      if (planned.actions) {
        for (const [k, saved] of planned.actions.entries()) {
          if (o.signal?.aborted) {
            stopped = STOPPED_BY_YOU;
            end = { verdict: "not_sure", reason: STOPPED_BY_YOU };
            break;
          }
          const target = "target" in saved ? saved.target : undefined;
          if (target) {
            const looked = Date.now();
            // Found again by its saved identity, waited for a little; one that more (or fewer) now match
            // than when it was saved is never clicked by its place alone: it is healed, or not sure.
            let why = "";
            let found = false;
            while (!found) {
              const r = await locateSaved(page, target, rules);
              if ("el" in r) found = await r.el.first().waitFor({ state: "attached", timeout: Math.max(250, 3000 - (Date.now() - looked)) }).then(() => true, () => false);
              else why = r.ambiguous ? r.missing : "";
              if (found || Date.now() - looked >= 3000) break;
              await page.waitForTimeout(250);
            }
            // Waiting for an element that has gone is the test's, not the page's.
            if (found) waitedMs += Date.now() - looked;
            if (!found && o.storageState && (await signedOutNow(page, o.signInPath))) {
              // Gone because the session is: not healed (that would ask the AI to sign in), said as expired.
              sessionExpired = true;
              end = { verdict: "not_sure", reason: mask(`the saved session has expired: the site sent the test to sign in (${shortAddress(page.url())})`) };
              break;
            }
            // The press a guide stops before, gone or no longer one control: BLOCKED, never healed (an AI is never asked).
            if (!found && saved.type === "click" && saved.stop) {
              end = { verdict: "blocked", reason: mask(`${STOP_GONE}: ${labelOf(saved, mask)}${why ? ` (${why})` : ""}; ${WRITE_GUIDE_AGAIN}`) };
              break;
            }
            if (!found) {
              missing = `${labelOf(saved, mask)}${why ? ` (${mask(why)})` : ""}`;
              emit({ type: "healing", n, missing, ai: heal });
              healFrom = planned.actions.slice(k);
              healStart = done.length;
              needAi = true;
              break;
            }
          }
          // A saved save pressed while the form says it isn't complete ("1 of 2 lines filled") with fields a real
          // user would fill still empty (recorded before the nudge): the rest of the step is handed to the
          // AI once, as for a saved element that has gone, so the record is made whole. With no AI, it replays.
          if (heal && wants.submit && !o.saveStateTo && (saved.type === "click" || saved.type === "dblclick" || saved.type === "press")) {
            const pa = pressOf(saved.type, saved.type === "press" ? saved.key : undefined, "target" in saved ? saved.target : undefined);
            const scan = pressCandidate(pa) ? await scanFor(saved) : undefined;
            if (scan) preScan = { action: saved, scan };
            const left = scan && scan.status.length && !scan.signIn && !scan.search && sendsForm(scan, pa) && !refusedAnyway(pa.type === "press" ? String(pa.key) : (pa.target?.name ?? ""), scan) ? shownFields(scan).empty.length : 0;
            if (scan && left) {
              preScan = undefined;
              missing = mask(`the rest of the record: the form still said "${clip(scan.status[0]!, 60)}" with ${left} field${left === 1 ? "" : "s"} a real user would fill still empty at its save`);
              emit({ type: "healing", n, missing, ai: heal, unfinished: true });
              healFrom = planned.actions.slice(k);
              healStart = done.length;
              needAi = true;
              break;
            }
          }
          const outcome = await tracked(saved);
          actions++;
          if ("blocked" in outcome) {
            stoppedBefore(outcome.label, true, outcome.record);
            if (outcome.stop) stopPress = { n, press: outcome.stop };
            end = blockedBy(outcome.blocked);
            break;
          }
          if ("error" in outcome) {
            note({ label: outcome.label, at: recording.at(), error: mask(outcome.error), cached: true });
            if (saved.type === "click" && saved.stop) {
              end = { verdict: "blocked", reason: mask(`${STOP_GONE}: ${outcome.label}; ${WRITE_GUIDE_AGAIN}`) };
              break;
            }
            missing = outcome.label;
            healFrom = planned.actions.slice(k);
            healStart = done.length;
            emit({ type: "healing", n, missing: outcome.label, ai: heal });
            needAi = true;
            break;
          }
          note({ label: outcome.label, at: recording.at(), cached: true, ...(outcome.record ? { record: outcome.record } : {}) });
          done.push(outcome.done);
          moves.count(outcome);
          if (refusedEnd) {
            end = refusedEnd;
            break;
          }
          const wall = await wallNow();
          if (wall) {
            end = wall;
            break;
          }
        }
        // Every saved action worked, but they stop short of what the step says (recorded under older
        // rules: "fill in… and save" with only a click on "New invoice"): the rest of the step is handed to
        // the AI, as for a saved element that has gone, never ended with nothing more tried. It can still
        // only pass under every rule a fresh step has (values typed, a save pressed, the check after it).
        const short = !end && !needAi ? await shortNow() : undefined;
        if (short && !short.tried && !short.autosaved) {
          unfinished = short.why;
          missing = `what is left of this step (${short.why.replace(/^its intent/, "its words")})`;
          emit({ type: "healing", n, missing, ai: heal, unfinished: true });
          healFrom = [];
          healStart = done.length;
          needAi = true;
        }
        if (!end && !needAi) {
          const m = await measure();
          // Every saved action ran, but the step's measured check doesn't hold after them (a press made before
          // the page's script was ready, a page that moved on): the rest of the
          // step is handed to the AI once, under every rule a fresh step has, and the same measured check decides.
          // With no AI, or not healing, it fails as before. A judged check is never handed off.
          if (!("verdict" in m) && !m.unsure && heal && planned.check.kind !== "judged") {
            unfinished = replayMissed(m);
            missing = "what this step's saved actions were for (its check didn't hold after them)";
            emit({ type: "healing", n, missing, ai: heal, unfinished: true });
            healFrom = [];
            healStart = done.length;
            needAi = true;
          } else end = "verdict" in m ? m : failedEnd(m);
        }
      }

      // An Assert card not run before: measured first, where the step before left the page. When it
      // holds, nothing is asked of the AI; when it doesn't, the AI is asked as for any draft step.
      if (!end && needAi && (planned as SavedStep).assert && !planned.actions && !offSite() && (await verify(page, check, Math.min(o.checkWaitMs ?? 3000, 3000), here())).ok) {
        const m = await measure();
        if ("verdict" in m) end = m;
      }
      /** What the AI's looks in this step numbered, kept past its loop for the end-of-step checks. */
      let aiSeen: SnapTarget[] | undefined;
      /** The words drawn on this step's seen controls where they differ from the name ([shows "Docs"] on a link named "Documentation"). */
      let aiShows: { role: string; name: string }[] = [];
      // Fresh (or healing): one action at a time, chosen by the AI from what is on the page now.
      if (!end && needAi) {
        if (!o.brain || (o.noHeal && planned.actions) || stopHeld) {
          end = stopHeld && o.brain
            ? { verdict: "not_sure", reason: mask(`${unfinished ? `its saved actions worked, but the step didn't do all it says: ${unfinished}` : !planned.actions ? "this step has no saved actions" : `can't find ${missing ?? "a saved element"}`}; ${STOP_NOT_HEALED}`) }
            : unfinished
            ? { verdict: "not_sure", reason: mask(`its saved actions worked, but the step didn't do all it says: ${unfinished}; ${o.noHeal && o.brain ? "a test run on another address (--url) isn't healed or planned again" : staleAt.has(i) ? staleSays : "an AI is needed to finish it (run it with --ai)"}`) }
            : { verdict: "not_sure", reason: !planned.actions ? DRAFT_NO_AI : o.noHeal ? `can't find ${missing ?? "a saved element"}; a test run on another address (--url) isn't healed` : `can't find ${missing ?? "a saved element"}; no AI to find another way (--ai)` };
        }
        const history: string[] = [];
        /** Point presses said back for drifting from where their label was pressed (aim.ts). */
        const aimWarned = new Set<string>();
        /** Looks taken in this step, for the second look's shorter rest of the page. */
        let looks = 0;
        // Finishing a step whose saved actions stopped short: the AI is told first what is left to do.
        let problem: string | undefined = unfinished ? mask(shortfallProblem(unfinished)) : undefined;
        let unusable = 0;
        /** Answers that named a number the look didn't have: each is asked again on a fresh look, a few times a step. */
        let refMisses = 0;
        /** What the last such answer was told, for a step that ends having done nothing else. */
        let missWhy = "";
        /** Every element an earlier look in this step numbered, for what a number the AI named again was. */
        const seenRefs = new Map<string, SnapTarget>();
        aiSeen = [];
        /** The page's outline as the AI loop began, and at the last retry told (retryTold's "didn't land"). */
        const outlineNow = () => observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText, () => "");
        const startOutline = planned.check.kind !== "judged" && planned.check.kind !== "none" ? await outlineNow() : "";
        let toldOutline: string | undefined;
        /** Tells the actor once more what didn't hold, when a retry is left (retryTold): true when told. */
        const tellRetry = async (lead: "done" | "also", exp: string, found: string): Promise<boolean> => {
          if (retriesTold >= LIVE_RETRY_CAP || own >= maxPerStep - 1) return false;
          const now = await outlineNow();
          const said = retryTold({ told: retriesTold, own, maxPerStep, lead, expected: exp, found, same: sameOutline(now, toldOutline ?? startOutline) });
          if (!said) return false;
          retriesTold++;
          toldAt ??= done.length;
          const nowToggles = togglesBefore ? await page.evaluate(toggleStates).catch(() => undefined) : undefined;
          if (togglesBefore && nowToggles) toggledAtTells.push(togglesChanged(new Map(togglesBefore), new Map(nowToggles)));
          toldOutline = now;
          problem = mask(said);
          return true;
        };
        /** steady.ts: the action of this step after which a check that held before it stopped holding, and what was found then. */
        let lostAfter: { label: string; found: string; own: boolean; back?: boolean } | undefined;
        let toldBack = false;
        /** steady.ts: the check came back with no press (a slow load finishing): the rule stays out of this step. */
        let lostOff = false;
        /** steady.ts: what the page showed when the step began (only read when its check held then). */
        const startView: ViewPrint | undefined = heldBefore && EARLY_CHECKS.has(planned.check.kind) ? await viewOf(page) : undefined;
        /** steady.ts: a plain scroll was turned into a scroll_to for the check's words (once a step). */
        let sought = false;
        let own = 0;
        /**
         * A long form: each field filled for the first time in the step gives its turn back (and its
         * place in the run's actions), up to FORM_TURNS times the step's budget: a step that fills in
         * every field a form shows (fill.ts) isn't cut short by the form's size. Each is a distinct field
         * filled once, so it can't run away.
         */
        const filledFields = new Set<string>();
        let formTurns = 0;
        /** A wizard: each address the step reaches for the first time by a press gives that turn back too, up to the step's budget again. */
        const reached = new Set<string>([mask(withoutSecrets(page.url()))]);
        let pageTurns = 0;
        /** Presses that changed the page in a step that fills a form (a date picker stepped, a stepper, a custom list opened): each gives its turn back, up to the step's budget again. */
        let widgetTurns = 0;
        /** Presses that changed how the screen looks (screenTurnBack): each gives its turn back, up to SCREEN_TURNS times the step's budget. */
        let screenTurns = 0;
        let waits = 0;
        /** Waits asked for in this step: the first on a settled page is cut short sooner than a later one. */
        let stepWaits = 0;
        /** A wait in this step that the page answered (it changed or what was waited for came). */
        let waitChanged = false;
        /** The last wait was answered by the page: the next one is cut as a first one is (the page had settled). */
        let lastWaitAnswered = false;
        /** The page's signature when the AI last looked. */
        let seenSig: string | undefined;
        /** Required fields were filled with made-up values once, when the AI was stuck on missing values. */
        let autoFilled = false;
        /** The last refusal the page showed in this step (a role=alert's words), and this step's recovery tries. */
        let stepRefusal: string | undefined;
        /** savesPressed when stepRefusal was last seen: a save pressed after it, with no refusal on the next look, clears it. */
        let refusalAtSave = 0;
        const tries: Recovery[] = [];
        /**
         * After the actor gives up (stuck, or a done whose check didn't hold) on a form the site refused for a
         * reason it explained: one more bounded try with another option the form offers, or BLOCKED with
         * SEED_DATA_MISSING when it has none, or nothing (the step ends as before). Never a pass.
         */
        const recover = (): ReturnType<typeof recoveryFor> => {
          if (actions >= maxActions) return undefined;
          const plan = recoveryFor({ alerts: stepRefusal ? [stepRefusal] : [], choices, submitted: Boolean(lastSend) || done.some((a) => savePress(a)), tried: tries, goal: mask(o.goal), ...(notes ? { notes } : {}), ...(o.ownedHost ? { ownedHost: true } : {}), ...(lastSend ? { sendName: lastSend.name } : {}), max: MAX_RECOVERIES });
          if (plan?.kind === "try" && !plan.again) {
            tries.push(plan.recovery);
            const { reminded: _r, ...kept } = plan.recovery;
            recoveries.push({ step: n, ...kept });
            history.push(tryLine(plan.recovery, tries.length, MAX_RECOVERIES));
            // Room to go back, change it and save again (each try at most 4 turns; the run's budget still holds).
            own = Math.max(0, own - 4);
            note({ label: mask(`The site refused it: trying another '${plan.recovery.control}' (try ${tries.length} of ${MAX_RECOVERIES})`), at: recording.at() });
            emit({ type: "working", n, words: mask(`The site refused the form: trying another '${plan.recovery.control}'`), at: recording.at() });
          }
          return plan;
        };
        /** The last actions, for the loop guards; the one just done, said with what it changed at the next look. */
        const ring: Turn[] = [];
        /** How many times the step asks for one thing to be done (its title and intent), for the loop guards. */
        const stepRepeats = repeatsAsked(`${base.title} ${base.intent}`);
        let pending: { at: number; turn: Turn } | undefined;
        /** Guards that have warned the actor once in this step: the next time ends it. */
        const warned = new Set<string>();
        /** The actor has had its one picture in this step. */
        let picturedStep = false;
        /** The screen's look at the latest look of this step, when it was taken (screenHash). */
        let lookHash: string | undefined;
        /** A picture came with the latest ask (each ask is on its own: the AI sees a picture only with the ask it came with), so a point press (click_at) from that answer is in it. */
        let pointOk = false;
        /** A point press just worked: what it drew shows only in a picture, so the next ask may have one more. */
        let pointAgain = false;
        /** The AI said stuck once in this step and was shown a picture for it: never twice. */
        let stuckPictured = false;
        /** The actor was told once, stuck after dragging at points, how a filled slot looks (stuckAfterDrawnDrag). */
        let toldDrawnDrag = false;
        /** The actor was told once which controls it hadn't pressed yet, when it said stuck before typing. */
        let toldUntried = false;
        /** A picture taken for the next ask. */
        let forcedImage: ImageInput | undefined;
        /** The actions the AI said come next (`then`), and the address it was looking at when it said so. */
        let queue: Action[] = [];
        let queuedAt = "";
        let queuedRefs: Snapshot["refs"] | undefined;
        while (!end) {
          if (o.signal?.aborted) {
            stopped = STOPPED_BY_YOU;
            end = { verdict: "not_sure", reason: STOPPED_BY_YOU };
            break;
          }
          if (Date.now() > deadline) {
            stopped = `the ${o.minutes ?? DEFAULTS.minutes}-minute limit was reached`;
            end = await giveUp(`stopped: ${stopped}`);
            break;
          }
          if (actions >= maxActions) {
            stopped = `all ${maxActions} actions were used`;
            end = await giveUp(`stopped: ${stopped} (--max-actions)`);
            break;
          }
          if (own >= maxPerStep) {
            end = await giveUp(`${maxPerStep} actions weren't enough to finish this step`);
            break;
          }
          emit({ type: "working", n, words: "Capturing page snapshot", at: recording.at() });
          const before = lastSnap;
          // A second look in the step at the same page sends less of the rest of it (what is open, new
          // and on screen is chosen as ever): only what is shown can be used, and the cut is said.
          // So does the first look of a step on the page the AI was last asked about, in the step before.
          // Unless that earlier look cut form fields: then the step's first look has the full room.
          const again = (looks > 0 || (askedOn === mask(withoutSecrets(page.url())) && !before?.cutFields?.length)) && before !== undefined && before.url === mask(withoutSecrets(page.url()));
          // The text boxes the step names (or has filled) are shown whatever the room.
          const snap = await observe(page, mask, lastSnap, SNAPSHOT_CHARS, { onSite: sameSite, keepFor: `${base.title} ${base.intent}`, ...(again ? { restCap: REST_AGAIN_CHARS } : {}) });
          // The page as the AI saw it: a wait it asks for ends at once if the page changed since (waitfor.ts).
          seenSig = await pageSignature(page)().catch(() => undefined);
          looks++;
          lastSnap = snap;
          // How the screen looks (a hash, never sent), on a screen the outline can't show or one of plain
          // clickable items: a drawn or styled change then isn't taken for "no change" (seenChange).
          const hashBefore = lookHash;
          lookHash = (await blindNow(`${base.title} ${base.intent}`)) || [...snap.refs.values()].some((r) => r.role === "item") ? await screenHash(page) : undefined;
          for (const [r, t] of snap.refs) seenRefs.set(r, t);
          // Every look's controls, by role and name: a number drawn again under another name keeps the first one's too.
          aiSeen = keepSeen(aiSeen, snap.refs.values());
          aiShows = keepSeenNamed(aiShows, shownNames(snap.text));
          for (const c of choicesIn(snap.text)) choices.set(c.label, c);
          // The site's refusal stands while the page shows it, and after the actor goes a page back to change
          // the form; once a save is pressed again and the next look shows no refusal, it took: never a
          // second try (and a second save) after a save that worked.
          const refusedNow = refusalIn(snap.alerts);
          if (refusedNow) {
            stepRefusal = refusedNow;
            refusalAtSave = savesPressed;
          } else if (stepRefusal && savesPressed > refusalAtSave) stepRefusal = undefined;
          // A try's new value, as the form shows it after the actor changed it.
          const lastTry = tries.at(-1);
          if (lastTry && lastTry.to === undefined) {
            const now = choices.get(lastTry.control)?.selected;
            if (now && now !== lastTry.from) {
              lastTry.to = now;
              const rec = recoveries.at(-1);
              if (rec) rec.to = now;
            }
          }
          // What the last action changed, said after it in the history, and what the guards count.
          if (pending) {
            if (pending.turn.result === "ok" && before) {
              const unchanged = changeOf(before, snap);
              // A scroll that moved what is on screen (a list scrolled inside the page) did something, though
              // the page holds what it held: said so, and not counted as a try that changed nothing.
              const scrolled = unchanged === "→ no change on the page" && (pending.turn.type === "scroll" || pending.turn.type === "scroll_to") && before.screen !== snap.screen;
              const said = scrolled ? "→ it scrolled: what is on screen changed; nothing else did" : pending.turn.type === "scroll" || pending.turn.type === "scroll_to" ? unchanged : selectionSaid(reloadSaid(seenChange(unchanged, hashBefore, lookHash), pending.turn.type), pending.turn.selected);
              history[pending.at] = `${history[pending.at]} ${said}`;
              // A press of a keypad's key that did something: what the record says is keyed in so far, for a pad whose dots don't say (padEntered).
              const keyed = said !== "→ no change on the page" && POINTER_TURNS.has(pending.turn.type) && padOnPage([...snap.refs.values()].map((r) => r.name)) ? padEntered(done) : undefined;
              if (keyed !== undefined) history[pending.at] = `${history[pending.at]} ${padEnteredNote(keyed)}`;
              // New content a scroll brought (a feed that loaded more, rows drawn in their place) is progress, not a loop.
              const isScroll = pending.turn.type === "scroll" || pending.turn.type === "scroll_to";
              const loaded = isScroll && ((unchanged !== "→ no change on the page" && !unchanged.startsWith("→ went to ")) || /new content loaded/.test(history[pending.at] ?? ""));
              if (loaded) pending.turn.grew = true;
              pending.turn.result = said === "→ no change on the page" && !loaded ? "no change" : "changed";
              if (said.startsWith("→ went to ") && POINTER_TURNS.has(pending.turn.type) && !reached.has(snap.url) && pageTurns < maxPerStep) {
                reached.add(snap.url);
                own--;
                pageTurns++;
              } else if ((wants.fill || widgetNavPress(pending.turn.label)) && pending.turn.result === "changed" && !said.startsWith("→ went to ") && POINTER_TURNS.has(pending.turn.type) && widgetTurns < widgetTurnBudget(maxPerStep) && own > 0) {
                own--;
                // The run's count too: a long form's pickers (a five-step wizard) aren't cut short by the run's budget; still at most the step's budget again per step.
                actions--;
                widgetTurns++;
              } else if (screenTurnBack(pending.turn.type, pending.turn.result, hashBefore, lookHash) && screenTurns < maxPerStep * SCREEN_TURNS && own > 0) {
                // A press that changed how the screen looks (a key of a drawn keypad, a wizard's next
                // screen drawn on a canvas): its turn back, so a step of many presses isn't cut short
                // while each one does something. A press that changes nothing gets none.
                own--;
                actions--;
                screenTurns++;
              }
            }
            // A queued try that didn't work (an error, no change, or only focus on the control pressed): the
            // rest of the queue is dropped and the AI asked, so the stop-after-tries guard (which reads the
            // history when it is asked) counts each try, as with one action an ask.
            if (failedLine(history[pending.at] ?? "")) queue = [];
            const fired = loopGuard(ring, { repeats: stepRepeats });
            pending = undefined;
            if (fired && warned.has(fired.guard)) {
              // A step that only scrolls (a positioning step: nothing pressed or typed), going round on a page
              // that already shows what its measured check looks for: a "done" the AI didn't say, as a wait's
              // is (passedEnd still flags a check that proves little). With no check, only on the way to a
              // step after it, whose own check decides. Never a judged check. Anything else ends as before.
              const onlyScrolled = done.length > 0 && done.every((a) => a.type === "scroll" || a.type === "scroll_to" || (a.type === "press" && SCROLL_KEYS.has(a.key)));
              const measurable = planned.check.kind === "none" ? i < plan.length - 1 : planned.check.kind !== "judged";
              if (onlyScrolled && measurable && (planned.check.kind === "none" || (await verify(page, check, 0, here())).ok)) {
                const m = await measure();
                if ("verdict" in m && m.verdict === "passed") {
                  note({ label: planned.check.kind === "none" ? "The AI kept scrolling: this step only scrolls, so the next step goes on" : "The AI kept scrolling, but the check already holds", at: recording.at() });
                  end = m;
                  break;
                }
              }
              // The planner's guessed check on the last step, going round on it: the same one second
              // opinion as a "done" or "stuck" gets (fx-dupes: it kept going back off the right page).
              end = await secondLook(await giveUp(fired.ends));
              // A step that only scrolled, stopped on an address check: scrolling never changes the address, so the
              // check was out of this step's reach. Its not holding is the test's own shortfall, not the site's: NOT SURE.
              if (end.verdict === "failed" && onlyScrolled && planned.check.kind === "url_contains" && !/agreed it doesn't hold/.test(end.reason ?? "")) {
                end = { verdict: "not_sure", reason: mask(`the tester kept scrolling until it was stopped, and its check (${expected(check)}) can't come to hold by scrolling, which is all this step did, so whether the page has what the step looks for wasn't measured`), ...(end.evidence ? { evidence: end.evidence } : {}) };
              }
              break;
            }
            if (fired) {
              warned.add(fired.guard);
              problem = problem ? `${problem} ${fired.says}` : fired.says;
            }
          }
          if (otherItem && !otherItemSaid) {
            otherItemSaid = true;
            problem = problem ? `${problem} ${otherItem}` : otherItem;
            otherItem = undefined;
          }
          // The wind-down: the last turns are said, and the very last may only conclude.
          // (A budget of 1 or 2, a test's, has no room for one.)
          const turnsLeft = maxPerStep >= 3 ? maxPerStep - own : Infinity;
          const lastTurn = turnsLeft <= 1;
          if (turnsLeft === 2) problem = `${problem ? `${problem} ` : ""}You have 2 turns left in this step: one more action, then you must say done or stuck.`;
          if (lastTurn) problem = `${problem ? `${problem} ` : ""}This is your last turn in this step: say done if its intent is achieved, or stuck. Any other action ends the step.`;
          let action: Action;
          // The next of the actions the AI gave last time, without asking again, when nothing has
          // come up since (a problem, a guard, the wind-down), the page is where it was, and it still
          // fits this look. Otherwise what is left of them is dropped and the AI is asked.
          const next = queuedNext(queue, queuedAt, snap, Boolean(problem) || turnsLeft <= 2, { refs: queuedRefs, measured: planned.check.kind !== "none" && planned.check.kind !== "judged" });
          queue = next ? queue.slice(1) : [];
          if (next) {
            action = next;
            emit({ type: "working", n, words: "Doing the next action the AI gave", at: recording.at() });
          } else {
            emit({ type: "working", n, words: "Asking the AI for the next action", at: recording.at() });
            try {
              // Every word here is masked: no --var value reaches the AI, not even in what went wrong.
              // A picture only when the outline can't show what the step needs (a chart, a canvas), at most one a
              // step, and on a page it can act on from the outline, only once the step has done something:
              // what the action drew is what the outline can't show ("→ no change on the page").
              const about = `${planned.title} ${planned.intent} ${planned.check.kind === "judged" ? planned.check.claim : ""}`;
              // An outline that contradicts the step is pictured on its first look too.
              // A screen the outline can't show (shot.ts blindPage): a picture with every ask, the first look too.
              const blindAsk = await blindNow(about);
              const image = forcedImage ?? (pointAgain ? await pictureFor(snap, about, n, "actor", true) : undefined) ?? (!blindAsk && (forcedImage || pointAgain || picturedStep || (looks === 1 && snap.usable.size > 0 && !outlineContradicts(snap, about))) ? undefined : await pictureFor(snap, about, n, "actor"));
              pointAgain = false;
              forcedImage = undefined;
              if (image) picturedStep = true;
              pointOk = Boolean(image);
              const recalled = recallFor(recall, snapText(snap));
              recall = recalled.memory;
              const input = { goal: mask(o.goal), step: { title: base.title, intent: base.intent, check: planned.check }, n, of: plan.length, url: snap.url, title: snap.title, snapshot: snapText(snap), history, ...(recalled.earlier ? { earlier: recalled.earlier } : {}), vars: o.noMedia || typesVar ? typeNames : [], ...(problem ? { problem: mask(problem) } : {}), ...(image ? { image } : {}), ...(o.place ? { place: o.place } : {}), ...(notes ? { notes } : {}), ...(filesTold.length ? { files: filesTold } : {}) };
              const many = o.brain!.decideMany ? await o.brain!.decideMany(input) : [await o.brain!.decide(input)];
              action = many[0]!;
              // Nothing is queued after a point press, nor is a point press queued: each is asked with its own picture.
              queue = action.type === "click_at" ? [] : many.slice(1);
              const pointAt = queue.findIndex((a) => a.type === "click_at");
              if (pointAt >= 0) queue = queue.slice(0, pointAt);
              queuedAt = snap.url;
              queuedRefs = snap.refs;
              askedOn = snap.url;
            } catch (error) {
              end = { verdict: "not_sure", reason: `the AI didn't answer: ${mask(message(error))}` };
              break;
            }
          }
          problem = undefined;
          // The step asks for one press n times ("click Add Element twice") and that press was done n times:
          // one more does more than the step says (to make a count check hold), so the step ends here and its
          // check is measured as the page is. Never a pass of its own: the check still decides.
          if (repeatsDone(stepRepeats, done, action, snap)) action = { type: "done" };
          if (lastTurn && action?.type !== "done" && action?.type !== "stuck") {
            end = await giveUp(`${maxPerStep} actions weren't enough to finish this step (its last turn didn't conclude)`);
            break;
          }
          // (An address off the site is left to the browser's own block, which says so.)
          const kindSaid = wrongPress(action, askedKind, pressKindsDone(done.filter((d) => !failedSends.has(d))), mixedKind);
          problem = actionProblem(action, snap, clearsField(`${planned.title} ${planned.intent}`)) ?? (action.type === "click_at" && !pointOk ? NO_PICTURE_POINT : undefined) ?? kindSaid ?? (action.type === "navigate" && !sameSite(absolute(action.url, page.url())) ? undefined : checkGaming(action, planned, o.goal));
          // The step chooses in a named dropdown, and this answer chooses in another one (another <select>, an
          // option of another list, typing into another combobox): said back, nothing chosen. Told twice and
          // the named dropdown's own options don't hold the value: FAIL, saying what it offers instead.
          if (!problem && stepControl && "ref" in action && typeof action.ref === "string") {
            const t = snap.refs.get(action.ref);
            const chooses = t && (action.type === "select" || (action.type === "click" && t.role === "option") || (action.type === "fill" && t.role === "combobox"));
            const live = chooses ? await locateLive(page, action.ref) : undefined;
            const who = live && "el" in live ? await ownerIs(page, live.el, stepControl) : undefined;
            if (who?.is === "other") {
              const lack = ++otherDropdownTold >= 2 && stepValue ? await namedOptionsLack(page, stepControl, stepValue) : undefined;
              if (lack?.complete) {
                end = { verdict: "failed", reason: mask(lacksWords(stepControl, stepValue!, lack.options)) };
                break;
              }
              problem = mask(otherDropdownProblem(stepControl, who.words));
            }
          }
          // A click that would open a native select whose options the outline already lists under it: a closed
          // select's options are what it offers and are read as shown, and its popup is drawn outside the page
          // (no click reaches into it). Said back, nothing pressed: check them, or choose one with select.
          if (!problem && action.type === "click" && typeof action.ref === "string" && snap.refs.get(action.ref)?.role === "combobox" && optionsListedUnder(snap.text, action.ref) > 0) {
            const live = await locateLive(page, action.ref);
            const native = live && "el" in live ? await live.el.evaluate((e) => e instanceof HTMLSelectElement && !e.multiple && e.size <= 1).catch(() => false) : false;
            if (native) problem = mask(nativeSelectWords(action.ref));
          }
          // A new value filled into a box that still holds one this step typed and never added (no Enter, no
          // click since), in a step that adds each value on its own: the fill would replace it, so it is said
          // back once, nothing filled. A box emptied by its own add (the usual list) is never held back.
          if (!problem && !toldUncommitted && action.type === "fill" && typeof action.ref === "string" && snap.refs.get(action.ref)) {
            const held = uncommittedIn(`${planned.title}. ${planned.intent}`, done, { type: "fill", target: snap.refs.get(action.ref)!, value: String(action.value ?? "") });
            if (held) {
              toldUncommitted = true;
              problem = mask(`That box still holds "${held}", typed in this step and not added yet: filling "${String(action.value ?? "")}" now would replace it. Press Enter (or the box's add or save control) first so "${held}" is added, then type the next value.`);
            }
          }
          // Never a point press on a page with a human check (a captcha box, a puzzle, a slider): it
          // could answer it. Read only; the check itself is never touched.
          if (!problem && action.type === "click_at") {
            const fs = await named(page, n, recording.at()).catch(() => [] as ProtectionFinding[]);
            const w = fs.find((x) => WIDGET_KINDS.includes(x.kind) || x.kind === "unknown_captcha");
            if (w || HUMAN_CHECK_WORDS.test(snap.text)) problem = `${NO_POINT_HUMAN_CHECK}${w ? ` (${w.name})` : ""}`;
          }
          // A drawn label aimed at far from where it was pressed before in this step: said back once, nothing pressed.
          if (!problem && action.type === "click_at") {
            const drift = aimDrift(action, done, aimWarned);
            if (drift) {
              problem = drift;
              continue;
            }
          }
          // Once the site has refused the form in this step, a recovery never picks an option that costs money
          // ("Upgrade to add more" opens a paywall) or creates something the goal and the person's notes don't ask for.
          if (!problem && (stepRefusal || tries.length)) {
            // A select's value, or a click on a radio button or a list's option (a custom listbox): the same rule.
            const picked = action.type === "select" ? String(action.value ?? "") : action.type === "click" ? (() => {
              const el = snap.refs.get(action.ref);
              return el && /^(option|radio|menuitemradio|menuitem|treeitem|tab)$/.test(el.role) ? el.name : undefined;
            })() : undefined;
            if (picked) problem = optionProblem(picked, { goal: mask(o.goal), ...(notes ? { notes } : {}) });
          }
          if (problem) {
            // A try of the asked press refused (or a press of another kind said back): counted for askedKindUndone.
            // A number the look didn't have is never counted: nothing of the page was tried (a made-up ref for a missing thing).
            if (askedKind && (problem === kindSaid || (pressKindOf(action) === askedKind && missingRef(action, snap) === undefined && !NOT_ON_PAGE.test(problem)))) {
              kindMissed++;
              missedAt = done.length;
            }
            // A number the look didn't have (the page drew itself again since, a frame or a menu changed it, or
            // the line had none): the page is looked at afresh and the AI asked again, a few times a step, before
            // it counts as an answer that couldn't be used. Never a verdict: nothing is done on it.
            const missing = missingRef(action, snap) ?? (NOT_ON_PAGE.test(problem) ? String((action as { ref?: unknown }).ref ?? "") : undefined);
            if (missing !== undefined && refMisses < MAX_REF_MISSES) {
              refMisses++;
              missWhy = problem;
              problem = refMissProblem(missing, seenRefs.get(missing), snap);
              continue;
            }
            if (++unusable >= 2) {
              // Its answers kept pressing another way than the step asks: the step's press couldn't be done, NOT SURE.
              const wrongKind = askedKind && wrongPress(action, askedKind, pressKindsDone(done.filter((d) => !failedSends.has(d))), mixedKind);
              end = { verdict: "not_sure", reason: wrongKind ? unusableKind(askedKind) : unusableAnswers(problem) };
            }
            continue;
          }
          if (action.type === "stuck") {
            // Stuck for want of a value the goal didn't give: the required fields left empty get plainly
            // made-up test values, once, and the AI goes on. A password or a card is never made up.
            if (!autoFilled && MISSING_VALUES.test(String(action.why ?? "")) && actions < maxActions) {
              autoFilled = true;
              const filled = await fillRequired(ctx, snap, madeUp);
              for (const n of filled.needs) needs.add(n);
              if (filled.needs.length) sinceNeed = 0;
              const did: string[] = [];
              for (const outcome of filled.outcomes) {
                actions++;
                if ("blocked" in outcome) {
                  stoppedBefore(outcome.label);
                  end = blockedBy(outcome.blocked);
                  break;
                }
                if ("error" in outcome) {
                  if (outcome.needs) {
                    needs.add(outcome.needs);
                    sinceNeed = 0;
                  }
                  note({ label: outcome.label, at: recording.at(), error: mask(outcome.error) });
                  continue;
                }
                // (the made-up fills of the same form don't count as going on past what it wouldn't make up)
                note({ label: outcome.label, at: recording.at(), ...(outcome.record ? { record: outcome.record } : {}) });
                done.push(outcome.done);
                if (proofOn || refusalOnly) proofActs.push(actOf(proofSeq++, outcome.done));
                did.push(outcome.label);
              }
              if (end) break;
              if (did.length) {
                history.push(...did);
                problem = `You said stuck (${clip(mask(String(action.why ?? "")), 120)}). The browser filled the required empty fields with made-up test values: ${did.join("; ")}. Carry on with the step.`;
                continue;
              }
            }
            // Stuck in front of a captcha box no one has passed: that box is why, said as BLOCKED with its name.
            const boxed = await widgetStands();
            if (boxed) {
              end = boxed;
              break;
            }
            // Stuck after the site refused the form for a reason it explained: another option of the form, or SEED_DATA_MISSING.
            const rec = recover();
            // Told once already and still not changed (the AI took the option left for one it saw refused):
            // the tester chooses it itself, when the control is on this page, and the AI goes on to save.
            const pick = rec?.kind === "try" && rec.again ? recoveryPick(rec.recovery, snap.refs) : undefined;
            if (pick) {
              queue = [{ type: "select", ref: pick.ref, value: pick.value } as Action];
              queuedAt = snap.url;
              queuedRefs = snap.refs;
              history.push(mask(`(the browser: '${pick.value}' hadn't been tried in '${rec!.kind === "try" ? rec!.recovery.control : ""}' yet, so the tester chose it itself: continue and save again with it, and don't change it back)`));
              continue;
            }
            if (rec?.kind === "try") {
              problem = mask(`You said stuck (${clip(mask(String(action.why ?? "")), 120)}). ${rec.says}`);
              continue;
            }
            if (rec?.kind === "seed") {
              signInCode ??= "SEED_DATA_MISSING";
              end = { verdict: "blocked", blockedGroup: "setup", reason: mask(rec.reason) };
              break;
            }
            // Stuck on a step that types, before typing anything: the box to edit is often one press away
            // (an "Edit" button, a link to the full page). Told once which controls here it hasn't pressed.
            // Not when the loop guard itself ended the step: 5 tries already failed, so asking again only
            // hands the guard the same answer.
            if ((wants.fill || wants.submit) && typedHere().length === 0 && !needs.size && !toldUntried && own < maxPerStep - 1 && String(action.why ?? "") !== VERDICT_WORDS) {
              const pressed = done.flatMap((a) => ("target" in a && a.target?.name ? [a.target.name] : []));
              const untried = untriedControls(snap.refs, pressed);
              if (untried.length) {
                toldUntried = true;
                problem = mask(`You said stuck, and nothing was typed yet. The box to edit is often one press away: an "Edit" or pencil button, or a link or button that opens the full form or page. Controls here you haven't pressed: ${untried.map((u) => `[${u.ref}] ${u.role} "${u.name}"`).join(", ")}. Press the one most likely to lead to where the step types; say stuck again only if none can.`);
                continue;
              }
            }
            // Stuck where the outline doesn't show what the step needs (a choice drawn on a
            // canvas, words in a picture): one picture of the screen, once a step, and the AI is asked again.
            if (!needs.size && !pointOk && !stuckPictured && own < maxPerStep - 1 && !HUMAN_CHECK_WORDS.test(`${String(action.why ?? "")}\n${snap.text}`)) {
              stuckPictured = true;
              const about = `${planned.title} ${planned.intent}`;
              forcedImage = await pictureFor(snap, about, n, "actor", true);
              if (forcedImage) {
                problem = stuckPicturePrompt(askedKind);
                continue;
              }
            }
            // Stuck after its own drags at points of a drawn screen, unsure where things landed: told once how a
            // drop that took often looks, and asked again. Only words: the step's check still decides.
            const draggedAt = !toldDrawnDrag && own < maxPerStep - 1 ? stuckAfterDrawnDrag(done) : undefined;
            if (draggedAt) {
              toldDrawnDrag = true;
              problem = draggedAt;
              continue;
            }
            const why = stuckWhy(clip(mask(String(action.why ?? "")), 300));
            // Stuck at a sign-in with no account to sign in as (the AI never reached a form, so no password was
            // asked for): the site isn't at fault, the run had no account. BLOCKED, saying to add one, never FAIL.
            // Only when the page itself offers a sign-in (a "Log in" control or a password box), measured.
            if (!needs.size && !o.secrets && !o.storageState && signInStuckWords(String(action.why ?? "")) && (await signInOffered(page))) {
              signInCode ??= "AUTH_ACCOUNT_NEEDED";
              end = { verdict: "blocked", blockedGroup: "credentials", reason: mask(`${accountNeeded(["email", "password"], o.url).replace("this step signs in", "this step needs a signed-in account")} (where it stopped: ${why})`) };
              break;
            }
            // Stuck at a password box the goal never asked to get past (an admin gate on the way to a reset),
            // with no password given: the run had nothing to type, the site isn't at fault. BLOCKED, never FAIL.
            if (!needs.size && !o.secrets && !o.storageState && goalNeverSignsIn(o.goal) && passwordStuckWords(String(action.why ?? "")) && (await signInOffered(page))) {
              signInCode ??= "VALUE_NEEDED";
              end = { verdict: "blocked", blockedGroup: "credentials", reason: mask(`${passwordGateNeeded()} (where it stopped: ${why})`) };
              break;
            }
            // Stuck choosing in a named dropdown whose own options, read on the page, don't hold the value: FAIL,
            // saying what it offers (a person sees the value isn't there). Options that can't be read: NOT SURE as before.
            const lacks = stepControl && stepValue && !needs.size ? await namedOptionsLack(page, stepControl, stepValue) : undefined;
            if (lacks?.complete) {
              end = { verdict: "failed", reason: mask(`${lacksWords(stepControl!, stepValue!, lacks.options)} (${why})`) };
              break;
            }
            // Its list draws only some of what it offers (it filters, scrolls or loads more): the value not seen proves nothing.
            if (lacks) {
              end = { verdict: "not_sure", reason: mask(`${mayHoldWords(stepControl!, stepValue!)} (${why})`) };
              break;
            }
            end = await giveUp(needs.size ? `${why}; ${needWords()}` : why, needs.size ? undefined : String(action.why ?? ""));
            // Stuck because the planner's guessed check can't hold on the page the step reached (a
            // catalogue page where a product page was guessed): the same one second opinion. Never when it was stuck for a value it needs.
            if (!needs.size) end = await secondLook(end);
            break;
          }
          if (action.type === "done") {
            const m = await measure();
            const failedTry = "verdict" in m && (m.verdict === "passed" || m.verdict === "not_sure") && heldBefore && !toldNothing && own < maxPerStep - 1 && !done.some((a) => a.type !== "wait") && !(looksOnly(planned.title, planned.intent) && !labelActs(planned.does)) ? nothingWorked(triedOf(subs, planned.title, planned.intent)) : undefined;
            // The step asks for one thing done n times and the actor did it fewer times: told once how many are left.
            const left = "verdict" in m && !toldRepeats && own < maxPerStep - 1 ? repeatsLeft(stepRepeats, done) : undefined;
            // The step's words quote values to type ('type "apples" …, then type "pears"') and one wasn't typed yet: told once.
            const untyped = "verdict" in m && !toldTyped && !left && own < maxPerStep - 1 ? typedLeft(`${planned.title}. ${planned.intent}`, done) : [];
            if (untyped.length && !failedTry) {
              toldTyped = true;
              const adds = commitsEach(`${planned.title}. ${planned.intent}`);
              problem = mask(`You said done, but the step says to ${adds ? "add" : "type"} ${untyped.map((v) => `"${v}"`).join(" and ")}, and that wasn't ${adds ? "typed and added (Enter pressed, or the add control pressed, after it)" : "typed"} yet in this step. ${adds ? `Type ${untyped.length === 1 ? "it" : "each, one at a time,"} and press Enter (or the add control) after each` : `Type ${untyped.length === 1 ? "it" : "each"} (press Enter after each if that's how this box adds one)`}, then say done; say stuck if it can't be ${adds ? "added" : "typed"}.`);
              continue;
            }
            if (left && !failedTry) {
              toldRepeats = true;
              problem = mask(`You said done, but the step asks for it ${stepRepeats} times and it was done ${stepRepeats! - left} time${stepRepeats! - left === 1 ? "" : "s"} so far. Do it ${left} more time${left === 1 ? "" : "s"} (one action each), then say done; say stuck if it can't be done again.`);
              continue;
            }
            if (failedTry) {
              toldNothing = true;
              problem = mask(`You said done, but nothing you tried in this step worked (${failedTry}), and its check (${expected(check)}) already held before the step, so it shows nothing the step did. Do what the step says (press a control by its number in the snapshot), or say stuck if you can't.`);
              continue;
            }
            // The check holds, but the step's intent isn't done (nothing typed, or no save after the
            // typing): the AI is told once what is left. Said again, the step ends (the guard after the loop).
            const short0 = "verdict" in m && m.verdict === "passed" && !toldShort && own < maxPerStep - 1 ? shortfall() : undefined;
            // The site saved the typing by itself, with no save-like control left: no "press save now";
            // the step waits for its own fresh-load proof (the guard after the loop labels it).
            const short = short0 && !short0.tried ? await shortNow() : short0;
            if (short && !short.autosaved && !short.elsewhere) {
              toldShort = true;
              problem = mask(shortfallProblem(short.why));
              continue;
            }
            if (!("verdict" in m)) {
              const rec = recover();
              if (rec?.kind === "try") {
                problem = mask(`You said done, but the check didn't hold: expected ${m.expected}; found ${m.found}. ${rec.says}`);
                continue;
              }
              if (rec?.kind === "seed") {
                signInCode ??= "SEED_DATA_MISSING";
                end = { verdict: "blocked", blockedGroup: "setup", reason: mask(rec.reason) };
                continue;
              }
            }
            // steady.ts: held before the step, taken away by its own action, and back only after more: the
            // actor is sent back once to the page the step is about. Said done again, it is taken as before.
            // Only when a later press brought it back and the page is the view the step began on (same address,
            // nearly the same words): a slow load that finished, or another view that shows it, is not going back.
            const backHere = "verdict" in m && m.verdict === "passed" && !!lostAfter?.back && !lostOff && sameView(startView, await viewOf(page));
            if (backHere && lostAfter && !toldBack && own < maxPerStep - 1) {
              toldBack = true;
              problem = mask(backProblem(expected(check), lostAfter.label, lostAfter.found));
              continue;
            }
            // steady.ts: said done again there, and the press that took it away was the step's own: the view it
            // opened was measured and didn't show the check. FAIL, with what was found there (never a pass).
            if (backHere && lostAfter?.own && toldBack) {
              end = { verdict: "failed", reason: mask(lostReason(expected(check), lostAfter.label)), evidence: { expected: mask(expected(check)), found: mask(lostAfter.found) } };
              continue;
            }
            if ("verdict" in m) {
              // Passed: every check the step carries is measured before done is taken; one that doesn't hold is told
              // while a retry is left (the after-loop guard fails it otherwise). Words typed after a retry never count.
              if (m.verdict === "passed") {
                const miss = await alsoMiss();
                if (miss && (await tellRetry("also", expected(miss.c), miss.v.found))) continue;
                end = (!miss && echoEnd()) || m;
              } else end = m;
            } else if (await tellRetry("done", m.expected, m.found)) {
              // Said done too soon, maybe: told what was measured, at most LIVE_RETRIES times. It still can't make the check pass.
            } else end = await secondLook(failedEnd(m));
            continue;
          }
          if (action.type === "wait") {
            if (waits >= MAX_WAITS || stepWaits >= MAX_WAITS_IN_STEP) {
              // Waiting on a page that already shows what the step checks for is a "done" the AI
              // didn't say: the measured check decides, and passedEnd still flags one that proves little.
              if (planned.check.kind !== "none" && (await verify(page, check, 0, here())).ok) {
                note({ label: "The AI kept waiting, but the check already holds", at: recording.at() });
                end = passedEnd();
                break;
              }
              // A step that only waits, with no check, on the way to a step after it, whose page changed
              // while it waited (it finished loading): it did what it was for, and the next step's own
              // check decides, as a step that only scrolls. Never the last step, never a measured check.
              if (planned.check.kind === "none" && i < plan.length - 1 && waitChanged && done.length > 0 && done.every((a) => a.type === "wait")) {
                const m = await measure();
                if ("verdict" in m && m.verdict === "passed") {
                  note({ label: "The AI kept waiting: the page finished loading and this step only waits, so the next step goes on", at: recording.at() });
                  end = m;
                  break;
                }
              }
              // A judged check: the judge looks once, as for a "done" the AI didn't say (a box the browser answered
              // while the AI waited for it, say). Only its "holds" with the page's own quotes passes; else as before.
              if (judgeOnWaitCap(planned.check.kind, done.map((a) => a.type), Boolean(o.brain?.judge) && !measuredOnly)) {
                const m = await measure();
                if ("verdict" in m && m.verdict === "passed") {
                  note({ label: "The AI kept waiting: the step's judged check was looked at", at: recording.at() });
                  end = m;
                  break;
                }
              }
              end = await giveUp(`the AI kept waiting and nothing came of it`);
              break;
            }
            waits++;
            // waitFor: the browser waits, reading the page every 3 s with no AI, and asks the AI again
            // only when the page changed, the step's check holds, or the wait is used up.
            emit({ type: "working", n, words: "Waiting for the page to change", at: recording.at() });
            const maxMs = Math.max(1, Math.min(o.waitMaxMs ?? WAIT_MAX_MS, deadline - Date.now()));
            // What the actor waits for, when it says: words that show, or an element of the look enabled.
            const forText = typeof action.text === "string" ? action.text.replace(/\s+/g, " ").trim() : "";
            const forRef = typeof action.ref === "string" && snap.refs.has(action.ref) ? action.ref : "";
            const until = forText ? async () => (await page.getByText(forText).filter({ visible: true }).count().catch(() => 0)) > 0
              : forRef ? async () => page.locator(`aria-ref=${forRef}`).isEnabled({ timeout: 300 }).catch(() => false)
              : undefined;
            // A browser box (alert, confirm, prompt) the browser answered since the last action, or while waiting, ends
            // the wait and is told: the AI can't see such a box, and may be waiting for one already answered.
            const boxesFrom = boxesRaised;
            const boxesBefore = dialogNotes.splice(0);
            const boxCame = async () => boxesRaised > boxesFrom || (until ? await until() : false);
            const w: Awaited<ReturnType<typeof waitForChange>> = boxesBefore.length ? { end: "appeared", polls: 0, ms: 0 } : await waitForChange({ signature: pageSignature(page), ...(planned.check.kind !== "none" ? { holds: async () => (await verify(page, check, 0, here())).ok } : {}), ...(o.signal ? { signal: o.signal } : {}), maxMs, everyMs: Math.min(until ? 500 : POLL_MS, maxMs), quiet: network.quiet, settledMs: stepWaits++ && !lastWaitAnswered ? SETTLED_AGAIN_MS : SETTLED_WAIT_MS, ...(seenSig ? { seen: seenSig } : {}), until: boxCame, settle: WAIT_SETTLE });
            const boxesTold = [...boxesBefore, ...dialogNotes.splice(0)];
            // A wait the page answered (it changed, or what was waited for came) is progress: not one of the waits that came to nothing.
            lastWaitAnswered = w.end === "changed" || w.end === "appeared";
            if (lastWaitAnswered) {
              waitChanged = true;
              waits--;
            }
            const waited: CachedAction = { type: "wait", ms: Math.min(w.ms, WAIT_MAX_MS) };
            const label = labelOf(waited, mask);
            note({ label, at: recording.at() });
            done.push(waited);
            // Said as any action is: what the page did by the next look is added to it ("→ no change on the page").
            history.push(forText || forRef ? `${label} for ${forText ? `'${clip(mask(forText), 60)}'` : `${forRef} to be enabled`}` : label);
            const turn: Turn = { key: "wait", type: "wait", label, keys: snap.keys, screen: snap.screen, result: "ok" };
            ring.push(turn);
            if (ring.length > Math.max(RING, (stepRepeats ?? 0) + REPEAT_MARGIN + 1)) ring.shift();
            pending = { at: history.length - 1, turn };
            if (w.end === "timeout" || w.end === "appeared") problem = waitWords(w);
            if (boxesTold.length) problem = boxWaitWords(boxesTold);
            continue;
          } else waits = 0;
          // Going back off the page the last step's own action led to, because the planner's guessed
          // check didn't hold there: the second opinion looks at that page first (once). Only a "holds"
          // with quotes from the page passes; otherwise the actor goes back as it asked.
          if (action.type === "back" && i === plan.length - 1 && done.length > 0 && !secondAsked && planned.check.kind !== "none") {
            // Read as every other end of the step reads it (a field gone after a language switch is unsure), so the actor's move doesn't change the verdict.
            const v = await verify(page, check, 0, { ...here(), ...(stepsBegan ? { since: stepsBegan } : {}) });
            if (!v.ok && !offSite() && !(await standsNow(page))) {
              const e = await secondLook(failedEnd(v));
              if (e.verdict === "passed") {
                end = e;
                break;
              }
            }
          }
          // steady.ts: a plain scroll down, again, for a check's words that don't show yet: the browser scrolls
          // on until they do (an endless feed), as one scroll_to. Nothing is pressed; the check still decides.
          if (action.type === "scroll" && !sought && EARLY_CHECKS.has(planned.check.kind)) {
            // A check that held before the step (a hint naming what to find) says nothing of the scrolling: sought too.
            const words = seekInsteadOfScroll(action, check, done, action.direction === "up" || (!heldBefore && (await verify(page, check, 0, here())).ok));
            if (words) {
              sought = true;
              history.push(mask(`(Scrolling on until '${clip(words, 60)}' shows, as the step's check looks for it, instead of one screen more)`));
              action = { type: "scroll_to", text: words, ...(action.ref ? { ref: action.ref } : {}) };
            }
          }
          // Typing goes to what has focus: the element the look said had it, when it has a number (so it is saved).
          const numbered = "ref" in action && action.ref ? snap.refs.get(action.ref) : action.type === "type" && snap.focusRef ? snap.refs.get(snap.focusRef) : undefined;
          // With the look it was chosen from: a list re-drawn in another order since is still that look (act.ts refind).
          const target = numbered ? { ...numbered, look: snap.keys } : undefined;
          // A drag named by words has no element of the snapshot (its words go on as they are).
          // The same element named again is the same action, whatever number it had.
          const key = target ? `${action.type}\n${target.role}\n${target.name}\n${target.nth}\n${"value" in action ? action.value : ""}` : JSON.stringify(action);
          // Fill like a real user (fill.ts): in a step that makes a record, typing into a box for another
          // purpose (a search, a "nearest …" finder, a code, one whose note says it isn't part of the record)
          // that the goal and step don't name is held once, and the actor is told to leave it. Never a verdict.
          if (action.type === "fill" && target && wants.submit && createsHere && !o.saveStateTo) {
            const me = (await scanFor(action))?.fields.find((f) => f.self);
            const label = me?.label || target.name;
            if (me && forAnotherPurpose(me) && !asideHeld.has(label.toLowerCase()) && !namedIn(label, `${o.goal} ${planned.title} ${planned.intent}`)) {
              asideHeld.add(label.toLowerCase());
              queue = [];
              history.push(mask(`Didn't type into '${clip(label, 60)}': a box for another purpose than this record`));
              problem = mask(asideProblem(label));
              continue;
            }
          }
          // Typing the step's own check words into a plain box, in a step that sets them another way (a slider,
          // a drag, arrow keys) and never says to type: held once, and the actor told to use that way.
          if ((action.type === "fill" || action.type === "type") && target && !taintHeld) {
            const way = typingTaintsCheck(`${planned.title}. ${planned.intent}`, action.value, "text" in planned.check ? planned.check.text : undefined, target.role);
            if (way) {
              taintHeld = true;
              queue = [];
              history.push(mask(`Didn't type '${clip(action.value, 40)}' into '${clip(target.name || target.role, 60)}': this step sets it another way (${way})`));
              problem = mask(`Don't type '${clip(action.value, 40)}' into that box: this step says to set it another way (${way}), and typing the check's own words (${expected(check)}) would make the check hold by itself, which proves nothing. Use the control the step names (a slider: slide it to the number; arrow keys: press them on it; a drag: drag it), then let the page show the value.`);
              continue;
            }
          }
          // Fill the form like a real user (fill.ts): right before a press that sends the form on, in a step
          // that saves, a form still showing empty fields a real user would fill holds the press once (per
          // form, at most MAX_FILL_HOLDS a step) and the actor is told which. Never a verdict, never a press.
          const fillPress = pressOf(action.type, action.type === "press" ? action.key : undefined, target);
          const fillRead = wants.submit && !o.saveStateTo && pressCandidate(fillPress) ? await scanFor(action) : undefined;
          if (fillRead) preScan = { action, scan: fillRead };
          if (fillRead && sendsForm(fillRead, fillPress)) {
            const scan = fillRead;
            const pressName = action.type === "press" ? action.key : (target?.name ?? "");
            // Held only in a step that makes a new record (an edit isn't filled out beyond its goal), and
            // never before a press the browser would refuse anyway (pay, place an order, delete…).
            const held = createsHere && !refusedAnyway(pressName, scan) ? nudge(fillNudge, scan, pressName, mask) : undefined;
            if (held) {
              fillHeld = true;
              queue = [];
              preScan = undefined;
              history.push(mask(`Held '${clip(pressName, 60)}' once: the form still shows ${held.empty.length} empty field${held.empty.length === 1 ? "" : "s"}`));
              emit({ type: "working", n, words: mask(`Holding '${clip(pressName, 60)}': ${held.empty.length} field${held.empty.length === 1 ? "" : "s"} shown still empty`), at: recording.at() });
              problem = held.says;
              continue;
            }
            const why = "why" in action && typeof action.why === "string" ? action.why.trim() : "";
            // Pressed again after a hold: the actor's one line, or plainly that it gave none (the report says so).
            if (fillHeld && (why || shownFields(scan).empty.length)) fillKept = why ? mask(clip(why, 200)) : (fillKept ?? "no reason given");
          }
          // A drag's second element, where it is dropped.
          const dropOn = action.type === "drag" && /^e\d+$/.test(action.to) ? snap.refs.get(action.to) : undefined;
          // Whether the check already held right before a slide (then typing, not the slider, made it hold).
          const heldPreSlide = action.type === "slide" && planned.check.kind !== "none" && planned.check.kind !== "judged" && planned.check.kind !== "url_contains" ? await heldBeforeSlide(page, check) : true;
          // A press that led to a page the site refused (403, 429) is never sent again in this run, nor that page
          // loaded again: the actor is told to reach the content another way (declined.ts).
          const routeKey = refusalAsked ? undefined : pressRouteKey(action, target, page.url());
          const againStatus = (routeKey ? refusedPresses.get(routeKey) : undefined) ?? (action.type === "navigate" && !refusalAsked ? refusedDocs.get(withoutHash(absolute(action.url, page.url()))) : undefined);
          if (againStatus !== undefined) {
            queue = [];
            // A turn spent, as any refused press is: an actor that keeps asking for it runs out of turns.
            actions++;
            own++;
            const label = target?.name ? `Pressing '${clip(target.name, 60)}' again` : action.type === "navigate" ? "Opening the refused page again" : `Pressing ${action.type === "press" ? action.key : "it"} again`;
            note({ label: mask(label), at: recording.at(), error: samePressRefused(againStatus) });
            history.push(mask(`${label}: ${samePressRefused(againStatus)}`));
            problem = samePressRefused(againStatus);
            continue;
          }
          const toggleClick = action.type === "click" && /^(?:checkbox|switch)$/i.test(target?.role ?? "");
          const toggledBefore = toggleClick ? await togglesNow() : undefined;
          const pressedAt = Date.now();
          const outcome = await tracked(action, target, dropOn);
          // The page this action loaded was refused by the site: noted, the same press never sent again, its
          // Retry-After honoured (held to a short cap), and the actor told once to take another route.
          const pageRefused = "blocked" in outcome || refusalAsked ? undefined : refusals?.since(pressedAt);
          // A 419 that says the form's session ran out is the page expiring, not the route refused.
          const routeRefused = pageRefused?.status === 419 && expiredPage(await page.evaluate(() => document.body?.innerText ?? "").catch(() => "")) ? undefined : pageRefused;
          if (routeRefused) {
            refusedHere = true;
            refusedDocs.set(withoutHash(routeRefused.url), routeRefused.status);
            if (routeKey) refusedPresses.set(routeKey, routeRefused.status);
            if (routeRefused.waitMs) await page.waitForTimeout(routeRefused.waitMs);
            if (!routeTold) {
              routeTold = true;
              queue = [];
              const told = refusedRouteProblem(routeRefused.status, "label" in outcome ? outcome.label : "the last action");
              problem = problem ? `${problem} ${told}` : told;
            }
          }
          if (toggleClick && "done" in outcome) toggleSnaps.set(outcome.done, { before: toggledBefore, after: await togglesNow() });
          actions++;
          own++;
          if (action.type === "click_at" && "done" in outcome) pointAgain = true;
          if (!("error" in outcome) && !("blocked" in outcome) && (action.type === "fill" || action.type === "select") && target && formTurns < maxPerStep * FORM_TURNS) {
            const field = `${target.role}\n${target.name}\n${target.nth}`;
            if (!filledFields.has(field)) {
              filledFields.add(field);
              own--;
              // Past the step's own budget, the run's count gives the field back too.
              if (formTurns >= maxPerStep) actions--;
              formTurns++;
            }
          }
          if ("blocked" in outcome) {
            stoppedBefore(outcome.label, undefined, outcome.record);
            if (outcome.stop) stopPress = { n, press: outcome.stop };
            end = blockedBy(outcome.blocked);
            break;
          }
          const turn: Turn = { key, type: action.type, label: outcome.label, keys: snap.keys, screen: snap.screen, ...(lookHash ? { look: lookHash } : {}), result: "error" in outcome ? (outcome.kind ?? "other") : "ok", ...("done" in outcome && outcome.selected ? { selected: outcome.selected } : {}) };
          ring.push(turn);
          if (ring.length > Math.max(RING, (stepRepeats ?? 0) + REPEAT_MARGIN + 1)) ring.shift();
          if ("error" in outcome) {
            queue = [];
            // A press of the asked kind that didn't work: counted for askedKindUndone.
            // Only "not found" (no such words, the element gone) when the look shows no such thing: the site lacks it.
            if (askedKind && pressKindOf(action) === askedKind && kindMissCounts({ kind: outcome.kind, words: hoverWords(action, snap.refs) ?? target?.name, look: snap.text })) {
              kindMissed++;
              missedAt = done.length;
            }
            if (outcome.needs) {
              needs.add(outcome.needs);
              sinceNeed = 0;
            }
            note({ label: outcome.label, at: recording.at(), error: mask(outcome.error) });
            history.push(`${outcome.label}: didn't work (${mask(outcome.error)})${passwordGateHint(o.goal, outcome.needs)}`);
          } else {
            sinceNeed++;
            note({ label: outcome.label, at: recording.at(), ...(outcome.record ? { record: outcome.record } : {}) });
            history.push(outcome.note ? `${outcome.label}: ${outcome.note}` : outcome.label);
            done.push(outcome.done);
            if (action.type === "slide" && !heldPreSlide) slidToCheck.add(outcome.done);
            moves.count(outcome);
          }
          pending = { at: history.length - 1, turn };
          if (refusedEnd) {
            end = refusedEnd;
            break;
          }
          // After any action: a bot check that came up is waited on, never answered; one that stays ends the step.
          const wall = await wallNow();
          if (wall) {
            end = wall;
            break;
          }
          // A check this action made hold ends the step passed, with no AI asked to say done. Only a
          // plain check that didn't hold before the step, and only a pass that proves something (not weak).
          // (A wait never reaches here: the wait branch above continues the loop.)
          // Words that show only on a control still to press or fill ("Submit payment" for "payment"): the page
          // asks for more, so the AI says whether the step is done (check.ts onlyOnControls).
          if (!("error" in outcome) && !heldBefore && EARLY_CHECKS.has(planned.check.kind) && !shortfall() && !repeatsLeft(stepRepeats, done) && !typedLeft(`${planned.title}. ${planned.intent}`, done).length && (await verify(page, check, 0, here())).ok && !(check.kind === "text_visible" && (await page.evaluate(onlyOnControls, check.text).catch(() => false)))) {
            const m = await measure();
            if ("verdict" in m && m.verdict === "passed" && !m.weak) {
              // Ended early only when every check the step carries holds too; one that doesn't is told while a retry
              // is left, else the step goes on to the actor's done or stuck (the after-loop guard decides, as before).
              const miss = await alsoMiss();
              if (!miss) {
                end = echoEnd() ?? m;
                break;
              }
              await tellRetry("also", expected(miss.c), miss.v.found);
            }
          }
          // A step on the way that opens a link, checked on an address or title word the planner guessed from the link's
          // name ("docs"): the link's own press took the tab to another page of the site, not one that says it
          // isn't there. Measured: the address changed away from where the step began. Said as weak: the next
          // steps' checks decide. Never the last step, the person's own check, or a page that says not found.
          if (!("error" in outcome) && !heldBefore && (planned.check.kind === "url_contains" || planned.check.kind === "title_contains") && i < plan.length - 1 && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && outcome.done.type === "click" && "target" in outcome.done && outcome.done.target?.role === "link" && linkNameFits(outcome.done.target.name ?? "", planned.check.text) && guessedLinkAddress(planned.check.text, o.goal, `${planned.title} ${planned.intent}`) && sameSite(page.url()) && withoutHash(page.url()) !== withoutHash(urlAtStepStart) && !(await verify(page, check, 0, here())).ok && !(await notFound(page))) {
            end = { verdict: "passed", weak: mask(`the link went to ${pathOfUrl(page.url())}, not ${planned.check.kind === "title_contains" ? "a page titled with" : "an address with"} "${planned.check.text}" (the planned check was a guess from the link's name): the address changed away from ${pathOfUrl(urlAtStepStart)}, measured; the next steps' checks decide`) };
            break;
          }
          // steady.ts: a check that held before the step and doesn't after this action of it, noted (the first time).
          // Only an action that can open another view (a press, a choice, typing): never a scroll or a hover.
          if (!("error" in outcome) && heldBefore && !lostAfter && EARLY_CHECKS.has(planned.check.kind) && !movesOnly(outcome.done, SCROLL_KEYS)) {
            // Gone for a moment while the page re-draws is not taken away: it must stay gone a little while.
            const v = (await verify(page, check, 0, here())).ok ? undefined : await verify(page, check, LOST_CONFIRM_MS, here());
            if (v && !v.ok) lostAfter = { label: outcome.label, found: v.found, own: ownPressLost(target?.name, planned, namedIn) };
          } else if (!("error" in outcome) && lostAfter && !lostAfter.back && !lostOff && (await verify(page, check, 0, here())).ok) {
            // Back after a later action: by a press (the actor went somewhere), or by itself (a scroll, a wait: the
            // view the step opened finished loading, so it was never taken away).
            if (movesOnly(outcome.done, SCROLL_KEYS)) lostOff = true;
            else lostAfter.back = true;
          }
        }
        // The AI named only numbers the page didn't have and then said done, with nothing done in the step:
        // it never did the step, so a check that doesn't hold says nothing about the site. NOT SURE, never FAIL.
        if (refMisses > 0 && !done.length && end?.verdict === "failed" && missWhy) end = { verdict: "not_sure", reason: unusableAnswers(missWhy) };
      }

      // Intent coverage: a step whose words say to type values and save can't pass on a check that held
      // before that was done (one click on the way made it hold). A save-like press that was tried and
      // couldn't be pressed is a FAIL that says so; otherwise NOT SURE. Never a pass.
      // A draft's step done for the first time must have done something its check can see: one that
      // did nothing, or whose check held before it, would be saved as a test that proves nothing.
      // (A sign-in step in a run that started signed in is passed by the session: its check held before it by design.)
      // A draft the tester wrote itself after a NOT SURE or FAIL (pendingFrom) is held as a fresh run is, by the rules above.
      if (replay && !planned.actions && !engineDraft && !(planned as SavedStep).assert && !(o.storageState && planned.check.kind === "signed_in") && end?.verdict === "passed" && (!done.length || end.weak)) {
        end = { verdict: "not_sure", reason: draftProvesNothing(done.length > 0, end.weak, expected(check), mask) };
      }
      // The site refused where this step's press led, and the step went another way (the unfiltered list, site
      // search): a check that already held as the step began proves nothing the refused press was meant to bring
      // (a filter that was never applied). NOT SURE, never a pass. A check that holds only after the new route is its own.
      if (end?.verdict === "passed" && refusedHere && heldBefore) {
        end = { verdict: "not_sure", reason: mask(`the site refused the page a press of this step led to, so the step went another way; its check (${expected(check)}) already held as the step began, so it can't show that what the refused press was for was done`) };
      }
      // A save's check that held right before the save was pressed and not after it was about the form,
      // not what the save shows: the page moved on, which is no failure of the site. NOT SURE, never FAIL.
      // A save the browser saw fail (the form wasn't sent, an error showed) stays the FAIL it is.
      if (end?.verdict === "failed" && end.evidence && wants.submit && lastSend?.held && !failedSends.has(lastSend.action) && !shortfall()) {
        end = { verdict: "not_sure", reason: mask(`its check (${expected(check)}) held before '${lastSend.name}' was pressed and not after: it was about the form, not what the save shows, so it can't tell whether the save worked`), evidence: end.evidence };
      }
      // A step on the way (not the last) checked for words the test typed in an earlier step ("the new
      // name" on a wizard's next page) that its page doesn't show: the check was put on the wrong step
      // (they show once a later step saves). A check of the test's own typing proves little either way, so
      // it doesn't fail the step: the step goes on, said as weak, and the later steps' checks decide.
      // Never a step that saves or sent anything, one that typed those words itself, or the person's own check,
      // and never once anything was sent to the site after those words were typed: then they were saved, and
      // a page that doesn't show them is the bug a FAIL is for (a real wizard holds them in its form only).
      // A check for a value an earlier step typed (a reload-and-look step), failed only because the page
      // shows it inside its edit box (a notes box keeps the saved text in itself), on a page loaded fresh
      // during this step, with nothing typed in it: the site sent the value back. Passed weak; the end's
      // fresh-load proof in a new browser (no copy of its own) decides, as for any saved value.
      if (end?.verdict === "failed" && end.evidence && planned.check.kind === "text_visible" && typedHere().length === 0 && proofOn && !o.noReloadCheck) {
        const want = planned.check.text;
        if (typedInRun.some((t) => norm(t.value).includes(norm(want)))) {
          const loadedAt = await page.evaluate(() => performance.timeOrigin).catch(() => 0);
          if (loadedAt > t0 && (await fieldShows(page, want))) end = { verdict: "passed", weak: mask(`"${want}" shows in its box on a page loaded fresh in this step, typed by no one here (the site sent it back): opening the page again in a new browser at the end decides`) };
        }
      }
      if (end?.verdict === "failed" && end.evidence && i < plan.length - 1 && planned.check.kind === "text_visible" && !wants.submit && !SAVES.test(`${planned.title} ${planned.intent}`) && siteWriteAt < t0 && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !shortfall()) {
        const words = norm(planned.check.text);
        if (words.length >= 3 && typedInRun.some((t) => norm(t.value).includes(words) && siteWriteAt < t.at) && !typedHere().some((v) => norm(v).includes(words))) {
          end = { verdict: "passed", weak: mask(`its check (${expected(check)}) is words the test typed in an earlier step, and this step's page doesn't show them yet: a check of the test's own typing proves little either way, so the next steps' checks decide`) };
        }
      }
      // A step on the way (not the last) whose check is a word the planner took from the goal, not quoted
      // there ("notes" in "change its notes"), on a page it hadn't seen: the page shows another form of the
      // same word ("Your note" for "Notes"). The check was a guess at the page's wording, not something the
      // site got wrong: the step goes on, said as weak, and the later steps' checks decide (a page with no
      // such thing at all fails those). Never the last step, one that saves, or the person's own check.
      if (end?.verdict === "failed" && end.evidence && i < plan.length - 1 && planned.check.kind === "text_visible" && !wants.submit && !SAVES.test(`${planned.title} ${planned.intent}`) && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !shortfall()) {
        const seen = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText, () => "");
        const form = guessedWordForm(planned.check.text, o.goal, withoutFieldValues(seen));
        if (form) end = { verdict: "passed", weak: mask(`its check (${expected(check)}) was a guess at the page's wording from the goal's words, and the page shows "${form}", another form of it: the next steps' checks decide`) };
      }
      // A guessed sentence check ("Design review is in done") that failed, where a line this step brought says
      // the same in other small words ("Design review is done"): the planner's guess at the wording, not the
      // site's fault. Passed, measured on the page's own new line. Never the person's own check, a quoted one or a save.
      if (end?.verdict === "failed" && end.evidence && planned.check.kind === "text_visible" && !wants.submit && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !shortfall() && !offSite()) {
        const line = nearWording(planned.check.text, o.goal, await textWithFrames(page, sameSite), stepStartText);
        if (line) end = { verdict: "passed", reason: mask(`measured on the page's own new line "${line}": the planned check (${expected(check)}) was a guess at its wording`) };
      }
      // The same guessed sentence check, passed instead by a second opinion (the judge asked once the guess
      // failed): the page's own new line measures what the judge said, so the pass rests on the browser, not
      // the judge alone, whichever way the judge answered. Same rules as above; nothing new can pass here.
      if (secondOpinionPass(end) && planned.check.kind === "text_visible" && !wants.submit && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !shortfall() && !offSite()) {
        const line = nearWording(planned.check.text, o.goal, await textWithFrames(page, sameSite), stepStartText);
        if (line) {
          end = { verdict: "passed", reason: mask(`measured on the page's own new line "${line}": the planned check (${expected(check)}) was a guess at its wording`) };
          judgedClaim = undefined;
          seenQuote = undefined;
          drawnJudged = false;
        }
      }
      // An address check on a step on the way, failed only because the tab shown is a blank window the page wrote itself.
      if (end?.verdict === "failed" && end.evidence && keepTabs && !replay && !(planned as SavedStep).assert && !o.ownChecks?.includes(i) && !shortfall()) {
        const blank = blankWindowAddress({ kind: planned.check.kind, last: i >= plan.length - 1, keptWindow: tabs.active !== tabs.first && !tabs.active.isClosed(), shownUrl: page.url(), check: expected(check) });
        if (blank) end = { verdict: "passed", weak: mask(blank) };
      }
      // A step that didn't pass, whose own press threw in the page (an uncaught error, a console error,
      // a 5xx answer to what it sent) and showed nothing new, or brought up an error alert: the site failed
      // silently, a measured FAIL with the error as evidence. A FAIL already found keeps its own evidence
      // and gains the error's words. Never a step that passed (a noisy page whose success shows passes), and
      // never one stopped by you or by an expired session.
      if ((end?.verdict === "failed" || end?.verdict === "not_sure") && appLog && pressMarks.length && !stopped && !sessionExpired && !o.signal?.aborted) {
        // The whole log, not only this step's: a noisy page's error logged in an earlier step is no press's own.
        const silent = silentFailure(appLog.entries(), pressMarks);
        if (silent?.measured) end = { verdict: "failed", reason: mask(silent.reason), evidence: { expected: end.evidence?.expected ?? mask(expected(check)), found: mask(silent.found) } };
        else if (silent && end.verdict === "failed") end = { ...end, reason: mask(`${end.reason ?? "its check didn't hold"}; ${silent.reason}`) };
      }
      // A step that didn't pass, whose own send-like control was pressed and retried and did nothing at all
      // (the page the same, the address the same, no alert, not one request sent from its first press to the
      // step's end): a dead control, a measured FAIL. Never a step that typed (a form that stays quiet on a
      // missing value), never one that passed, never one stopped by you, a block or a value it needs.
      if ((end?.verdict === "not_sure" || end?.verdict === "failed") && !wants.fill && !needs.size && !stopped && !sessionExpired && !o.signal?.aborted && !offSite()) {
        const dead = deadPress(pressMarks);
        const first = dead ? pressMarks.find((p) => marksPress(p, dead.key)) : undefined;
        // A control drawn as switched off (aria-disabled) does nothing by design: not dead.
        const offByDesign = dead ? await page.evaluate((name) => [...document.querySelectorAll("[aria-disabled=true]")].some((e) => (e.getAttribute("aria-label") || (e as HTMLElement).innerText || "").replace(/\s+/g, " ").trim() === name), dead.press).catch(() => true) : true;
        if (dead && first && !offByDesign && sentBefore.has(first) && sentOutsideOtherPresses(requestsSent, sentBefore.get(first)!, first, pressMarks, dead.key) === 0 && (await page.evaluate(pageState).catch(() => "")) === first.before) end = { verdict: "failed", reason: mask(dead.reason), evidence: { expected: mask(`pressing '${dead.press}' does something (${expected(check)})`), found: mask(dead.found) } };
      }
      // A step folded from two (foldLooks) must meet every check it carries: each one the step before had is
      // measured on the page the step ends on, and its failing fails the step, as it failed the step it was.
      // One that held as the step began proves little (said so); on a step that did nothing, it proves nothing.
      // Never for a stop, a block or a value it needs; a step that already failed keeps its own reason.
      if (alsoChecks.length && end && (end.verdict === "passed" || end.verdict === "not_sure") && end.reason !== STOPPED_BY_YOU && !needs.size && !o.signal?.aborted && !offSite()) {
        for (const c of alsoChecks) {
          const v = await alsoVerify(c);
          if (!v.ok) {
            end = failedEnd(v);
            break;
          }
        }
        // An extra check that held as the step began proves nothing of a step that did nothing only when it also
        // held before the run's first action (a tab selected by default) while the goal still asks for something
        // no step did, or when this step's own words ask to change it; one an earlier step of this run made
        // hold (the search that opened the article) was measured there. One held from the start is weak.
        const heldOne = alsoChecks.find((_c, k) => alsoHeld[k]);
        const fromStart = (c: Check) => alsoAtStart.get(JSON.stringify(c)) ?? true;
        if (end.verdict === "passed" && heldOne) {
          if (!done.some((a) => a.type !== "wait")) {
            const owedNow = doingLeft(o.goal, kept.flatMap((k) => k.actions ?? []));
            const asksChange = goalAsks(`${planned.title}. ${planned.intent}`).changes;
            const started = alsoChecks.find((c, k) => alsoHeld[k] && fromStart(c));
            if (asksChange || (started && owedNow.length)) end = { verdict: "not_sure", reason: mask(`nothing was done in this step, and its check (${expected(started ?? heldOne)}) already held before it, so it proves nothing`) };
            else if (started && !end.weak) end = { ...end, weak: "its check already held before the test, so it proves little" };
          } else if (!end.weak) end = { ...end, weak: "its check already held before the step, so it proves little" };
        }
      }
      // Words this step typed after a retry told it them never count (retry.ts echoedAfterTold), whatever ended the loop.
      if (end?.verdict === "passed") end = echoEnd() ?? end;
      // After a retry was told, a pass on more changed tick boxes than the step had then may rest on another item's tick
      // (a second row ticked so a wrong counter comes out): NOT SURE, never passed (retry.ts moreTogglesAfterTold).
      if (end?.verdict === "passed" && retriesTold > 0 && togglesBefore && toggledAtTells.length) {
        const endToggles = await page.evaluate(toggleStates).catch(() => undefined);
        const more = endToggles ? moreTogglesAfterTold(toggledAtTells, togglesChanged(new Map(togglesBefore), new Map(endToggles))) : undefined;
        if (more) end = { verdict: "not_sure", reason: mask(more) };
      }
      // The goal speaks of particular files it doesn't name ("attach both files"), and the step gave the field
      // the tester's own sample files: what it shows proves the field takes some file, not the goal's ones.
      const filesMeant = sampleUpload && end?.verdict === "passed" ? particularFiles(o.goal) : undefined;
      if (filesMeant) end = { verdict: "not_sure", reason: mask(`the goal speaks of particular files ("${filesMeant}") and names none, and none was given, so the tester gave the field its own sample files: that shows the field takes a file, not that it takes the goal's. Name the files in the goal (or the step), or keep them in the project, to test them`) };
      // A step that typed and saves, whose judged check the AI judge was only unsure about: the reason
      // says what the browser measured of the save, so it reads as what to do, not only the judge's doubt.
      if (end?.verdict === "not_sure" && planned.check.kind === "judged" && wants.submit && judgeOnlyUnsure(end.reason)) {
        const seen = await autosaveSeen();
        // Said only of a step that saves (a record kept): a code verified or a coupon applied keeps nothing to see sent.
        const said = !savesRecord(`${planned.title} ${planned.intent}`, o.goal) ? undefined : seen?.wrote ? undefined : seen?.elsewhere ? `the page sent the typing to another address (${seen.elsewhere}), not the site's own, and this tester doesn't prove saves it only sees go elsewhere yet` : seen ? "no save was seen sent to the site after the typing" : undefined;
        if (said) end = { ...end, reason: mask(`${said}; ${end.reason}`) };
        // A step on the way (later steps to run, a reload check among them, say) that typed something:
        // passed for now, and settled only by a strong fresh-load proof of its own typed values at the end,
        // as the last step's would be. Never for a judge's "fails", and never with no proof (the reopen check off).
        if (i < plan.length - 1 && typedHere().length > 0 && !o.noReloadCheck && proofOn) {
          unsureWhy = end.reason;
          end = { verdict: "passed", autosaved: mask(UNSURE_PROVISIONAL) };
        }
      }
      // The goal names the control to use ("archive it using the Archive button") and this step asks for
      // it, but no control by that name was on the page in any look of this step: a check that held
      // through other controls (a checkbox ticked for "archive") shows the test did something else, not
      // what was asked. FAIL, saying so. Only the AI's own steps (a replay has no looks), and only a name
      // the person wrote (capitalised or quoted), never one the planner guessed.
      const usedHere = done.flatMap((a) => ("target" in a && a.target?.name ? [{ role: a.target.role, name: a.target.name }] : []));
      if (end?.verdict === "passed" && aiSeen?.length) {
        // The controls this step's own actions used count as seen too (a hovered menu, a pressed button),
        // every control seen or used in the run's earlier steps (a menu opened a step before), and the words
        // a pressed control showed beside its name (an aria-label "Documentation" on a link that shows "Docs").
        const shown = subs.flatMap((x) => (x.error || x.blocked ? [] : [...x.label.matchAll(/\(it shows "([^"]{1,60})"\)/g)].map((m) => ({ role: "", name: m[1]! }))));
        const missing = namedControlMissing(o.goal, `${planned.title} ${planned.intent}`, [...runSeen, ...aiSeen, ...usedHere, ...shown, ...aiShows], usedHere);
        if (missing) {
          const used = [...new Set(done.flatMap((a) => ("target" in a && a.target?.name ? [`'${a.target.name}'`] : [])))].slice(0, 4).join(", ");
          end = { verdict: "failed", reason: mask(`the goal asks for the ${missing.label}, but there was no control by that name on the page in this step${used ? `: the check held through other controls (${used})` : ""}, which isn't what was asked`) };
        }
      }
      runSeen = keepSeenNamed(runSeen, [...(aiSeen ?? []), ...usedHere, ...aiShows, ...subs.flatMap((x) => (x.error || x.blocked ? [] : [...x.label.matchAll(/\(it shows "([^"]{1,60})"\)/g)].map((m) => ({ role: "", name: m[1]! }))))]);
      if (end?.verdict === "passed" && unsureWhy === undefined) {
        const short = await shortNow();
        // Saved by itself as it was typed: passed for now, labelled, and settled only by the fresh-load proof of its own values.
        if (short?.autosaved) end = { ...end, autosaved: AUTOSAVED_LABEL };
        // Saved by itself to another host (a database service): the same rule as a save to the site, now that
        // the end's fresh load in a new browser (with no copy of its own) can show it kept. Passed only for now.
        else if (short?.elsewhere && proofOn && !o.noReloadCheck) end = { ...end, autosaved: mask(`${AUTOSAVED_LABEL.replace("as you typed", "as you typed, to another address")}`) };
        else if (short) end = short.tried ? { verdict: "failed", reason: mask(`the step didn't do what it says: ${short.why}`) } : { verdict: "not_sure", reason: mask(`its check held, but the step didn't do all it says: ${short.why}, so the check proves nothing`) };
        // Done early by an earlier step: passed, said beside the step, with the label that step's pass (or an echo the goal names) carries.
        else if (earlyBy) end = { ...end, doneBy: mask(`step ${earlyBy.by + 1} did it: ${expected(check)} came to hold after it, and wasn't on the page when the test began`), ...(earlyBy.weak && !end.weak ? { weak: mask(earlyBy.weak) } : {}) };
      }
      // A page that shows its own bug (defects.ts), measured: a value the site never filled in on the line
      // the step checks ("{{firstName}}", "Arrives by undefined") is a FAIL, whatever the check said; a page
      // still showing only that it is loading after a bounded wait is a FAIL where the step checks something
      // is listed (never a step that saves; never for a stop, a block or a value it needs). Never a pass.
      if (end && (end.verdict === "passed" || end.verdict === "not_sure") && end.reason !== STOPPED_BY_YOU && !needs.size && !o.signal?.aborted && !offSite()) {
        const stepWords = `${planned.title} ${planned.intent} ${planned.check.kind === "judged" ? planned.check.claim : "text" in planned.check ? (planned.check.text ?? "") : ""}`;
        const listed = end.verdict === "not_sure" && !wants.submit && CHECKS_LISTED.test(`${stepWords} ${o.goal}`);
        // A pass on the last step while the page still says it is loading the very thing the goal asks to
        // see listed ("check your orders are listed", "Loading your orders...", the check held on the tab's
        // heading): the list never came, so the pass shows nothing. The loading line must name a word of the
        // goal's, so a side panel still loading elsewhere never fails a list that shows.
        const goalWords = new Set((o.goal.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !/^(check|that|this|your|page|shows?|listed|lists?|there|with|open|click|make|sure|tab)$/.test(w)));
        const ties = (line: string | undefined) => Boolean(line && (line.toLowerCase().match(/\p{L}{4,}/gu) ?? []).some((w) => goalWords.has(w)));
        const listedPass = end.verdict === "passed" && i === plan.length - 1 && !wants.submit && LISTED_GOAL.test(o.goal);
        // The same on a last step left NOT SURE (the loop guard stopped it while its check held on the tab's
        // heading): the list the goal asks to see is still loading, measured, so a FAIL after the wait; if it
        // finishes loading, the step stays as it was (an unfinished step is never passed here).
        const listedUnsure = (line: string | undefined) => listedStillLoading({ verdict: end!.verdict, last: i === plan.length - 1, submits: wants.submit, listedGoal: LISTED_GOAL.test(o.goal), goal: o.goal, line });
        // A step that only reads the line ("Read the order greeting") of a goal that checks its value ("check the
        // greeting uses a real first name"): the goal's words say what is checked, so they count too.
        // Only the goal's checking word is added, never its other words: what the line is tied to stays the step's own.
        const valueWords = !CHECKS_VALUE.test(stepWords) && CHECKS_VALUE.test(o.goal) ? `${stepWords} ${o.goal.match(CHECKS_VALUE)![0]}` : stepWords;
        if (CHECKS_VALUE.test(valueWords) || listed || listedPass) {
          const read = () => observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, { onSite: sameSite }).then(snapText, () => "");
          let seen = await read();
          // Scoped to what the check matched ("same row, not same node"): its text or element's name; with no
          // element (an address, a title, a judged claim), tied to the goal's own words, never the planner's.
          const targets = "text" in check && (check.kind === "text_visible") ? [check.text] : "name" in check && check.name ? [check.name] : [];
          const finding = brokenValueFinding(seen, valueWords, [...typedInRun.map((t) => t.value), ...typedHere()], { targets, goal: o.goal });
          const broken = finding?.fails ? finding.line : undefined;
          if (finding && !finding.fails && pageNotes.length < PAGE_NOTES_MAX && !pageNotes.includes(mask(brokenValueNote(finding.line)))) pageNotes.push(mask(brokenValueNote(finding.line)));
          if (broken) end = { verdict: "failed", reason: mask(brokenValueWhy(broken)), evidence: { expected: mask(`${expected(check)}, with real values`), found: mask(broken) } };
          else if ((listed && loadingLine(seen) && !(planned.check.kind !== "none" && planned.check.kind !== "judged" && (await verify(page, check, 0, here())).ok)) || (listedPass && ties(loadingLine(seen))) || listedUnsure(loadingLine(seen))) {
            // Only where its own check held (the case before it never re-measures): a check that failed while loading is re-measured as before.
            const keepIfLoaded = listedUnsure(loadingLine(seen)) && planned.check.kind !== "none" && planned.check.kind !== "judged" && (await verify(page, check, 0, here())).ok;
            const t = Date.now();
            while (Date.now() - t < LOADING_WAIT_MS && loadingLine(seen) && !o.signal?.aborted) {
              await page.waitForTimeout(1000);
              seen = await read();
            }
            const still = loadingLine(seen);
            if (still && !o.signal?.aborted) end = { verdict: "failed", reason: mask(stillLoadingWhy(still, Date.now() - t)), evidence: { expected: mask(expected(check)), found: mask(`the page still shows "${still}"`) } };
            else if (!still && !o.signal?.aborted && !keepIfLoaded) {
              // It finished loading within the wait: the check is measured (or judged) once more, on the loaded page.
              const m = await measure();
              const again: End = "verdict" in m ? m : failedEnd(m);
              if (again.verdict !== "passed" || !shortfall()) end = again;
            }
          }
        }
      }
      // A page that contradicts itself (sanity.ts), measured: a total that isn't the sum of its lines, a count
      // that isn't the rows listed, a stock below zero, a 1970 date, a password box that shows what is typed,
      // a misspelling. Only a kind the goal's own words ask about ("check the cart total equals the line
      // totals"), on the page now or one the step opened on the way, never built from a value the test
      // typed. Only ever a FAIL, never a pass.
      if (end && (end.verdict === "passed" || end.verdict === "not_sure") && end.reason !== STOPPED_BY_YOU && !needs.size && !o.signal?.aborted && !offSite() && goalKinds.size) {
        const now = (await pageContradictions(page, [...typedInRun.map((t) => t.value), ...typedHere()])).find((x) => goalKinds.has(x.kind) && !saidC.has(cKey(x)));
        const seen = now ? { c: now, path: "" } : seenInStep;
        // A goal that hunts every defect goes on past the one it found, so a later step can find more.
        if (seen && huntsAll) huntedOn = true;
        if (seen) saidC.add(cKey(seen.c));
        // One met on the way as well as one on the page now: both said, the first as the evidence.
        const also = seen && seenInStep && seenInStep.c !== seen.c && !saidC.has(cKey(seenInStep.c)) ? seenInStep : undefined;
        if (also) saidC.add(cKey(also.c));
        if (seen) end = { verdict: "failed", reason: mask(`the page contradicts itself: ${seen.c.title}${seen.path ? ` (on ${seen.path}, opened during this step)` : ""}${also ? `; and ${also.c.title}${also.path ? ` (on ${also.path})` : ""}` : ""}`), evidence: { expected: mask(seen.c.expected), found: mask(seen.c.found) } };
      }
      // A stale saved step (recorded under older rules) that couldn't be planned again and didn't pass: says what would fix it.
      if (staleAt.has(i) && end && end.verdict === "not_sure" && end.reason !== STOPPED_BY_YOU && !end.reason?.includes("recorded under older rules")) end = { ...end, reason: `${end.reason ?? "it didn't finish"}; ${staleSays}` };
      // Healed only when it worked: the saved actions that didn't, and what the AI did instead.
      if (healFrom && end?.verdict === "passed") {
        const to = done.slice(healStart);
        healed = unfinished ? { from: [mask(unfinished)], to: to.map((a) => labelOf(a, mask)), finished: true } : { from: healFrom.map((a) => labelOf(a, mask)), to: to.map((a) => labelOf(a, mask)) };
      }

      // The page as the step left it, scanned once per path (a replay too: no AI is needed).
      if (end?.verdict !== "blocked") await scanA11y(page);
      // The photo at the step's end; the same as the last one (nothing changed) is shown once. A stored
      // value that still shows keeps the card up, and the photo is of the card.
      await cardDown();
      let shot = await recording.shot(`step-${n}.jpg`);
      let sameShotAs: number | undefined;
      if (shot) {
        const hash = hashOf(join(o.dir, shot));
        if (lastShot && hash && hash === lastShot.hash) {
          rmSync(join(o.dir, shot), { force: true });
          shot = lastShot.file;
          sameShotAs = lastShot.n;
        } else lastShot = { file: shot, hash, n };
      }
      // A step that ended on a page asking for a code the account can't have (it went to the person's own
      // inbox or phone, and no run waits for a person): BLOCKED with its code, measured on the page, whatever
      // the AI said. A code by text is SMS_CODE_NEEDED; one by email, CODE_NEEDS_PERSON. Never a FAIL of the site.
      // Only on a sign-in step (it typed one of the account's values, or wanted its password), and never after
      // the step typed its own authenticator code: a code page then is the site refusing that code (a FAIL or
      // NOT SURE stands), and a code field later in a signed-in test is the site's own feature, not a sign-in.
      // A run that started signed in (a saved session) has signed in already: only a step that typed the password again counts.
      const signInStep = o.storageState ? typedPassword : typedAccount || needs.has("password") || needs.has("username") || /\b(sign|log)[ -]?(in|on)\b|\blogin\b/i.test(`${planned.title} ${planned.intent}`);
      if (end && end.verdict !== "passed" && end.verdict !== "blocked" && !signInCode && signInStep && !typedTotp && (o.secrets as { byPerson?: boolean } | undefined)?.byPerson) {
        const asked = await codePageOn(page);
        const label = o.secrets!.names()[0]?.split(".")[0] ?? "the account";
        if (asked) {
          signInCode = asked === "sms" ? "SMS_CODE_NEEDED" : "CODE_NEEDS_PERSON";
          end = { verdict: "blocked", blockedGroup: "credentials", reason: mask(`${signInCode}: the page asks for a ${asked === "sms" ? "code texted to a phone" : "code sent to your own inbox"} for ${label}, which Context Machines can't read and a run never waits for: none was guessed`) };
        }
      }
      // A test that started signed in and was sent back to sign in has lost its session: said, so
      // whoever ran it can sign in again with no AI and run it once more.
      if (o.storageState && end && end.verdict !== "passed" && !signInCode && (needs.has("password") || (await signedOutNow(page, o.signInPath)))) sessionExpired = true;
      // A step that didn't pass for want of a value it won't make up is BLOCKED, never FAIL: the site
      // isn't broken, the run had nothing to type. A sign-in says to add an account (AUTH_ACCOUNT_NEEDED);
      // anything else, which --var to pass (VALUE_NEEDED). A saved session that's gone keeps its own words.
      // Only when the missing value is why it stopped: a sign-in with no account to sign in as (it can't go on
      // without the password), or anything else where nothing worked after the value it wouldn't make up.
      // A run that had an account (its values, or its session) is never told to add one: its own words stand.
      // A password box the goal never asked to get past (goalNeverSignsIn: an admin gate the plan met on the
      // way): no account was asked for, so the password is a value it wasn't given (VALUE_NEEDED), still BLOCKED.
      const gate = needs.has("password") && !needs.has("username") && !needs.has("email") && goalNeverSignsIn(o.goal);
      const signIn = !gate && (needs.has("password") || needs.has("username") || (needs.has("email") && /\b(sign|log)[ -]?(in|on)\b|\blogin\b/i.test(`${planned.title} ${planned.intent}`)));
      const stoppedByNeed = signIn || gate ? !o.secrets && !o.storageState : sinceNeed === 0;
      if (needs.size && stoppedByNeed && end && end.verdict !== "passed" && end.verdict !== "blocked" && !sessionGone()) {
        const code = signIn ? "AUTH_ACCOUNT_NEEDED" : "VALUE_NEEDED";
        signInCode ??= code;
        const why = signIn ? accountNeeded([...needs], o.url) : gate ? passwordGateNeeded() : `VALUE_NEEDED: it needs values it won't make up, so it stopped (the site isn't at fault): ${varHint([...needs])}`;
        end = { verdict: "blocked", reason: mask(`${why}${end.reason && !/--var|--setup/.test(end.reason) ? ` (where it stopped: ${end.reason})` : ""}`), blockedGroup: signIn || gate ? "credentials" : "setup", ...(end.evidence ? { evidence: end.evidence } : {}) };
      } else if (needs.size && end && end.verdict !== "passed" && !/--var|--setup/.test(end.reason ?? "")) end = { ...end, reason: `${end.reason ?? "it didn't finish"}; ${needWords()}` };
      const fillRec = joinRecords(fillPages.values(), fillKept);
      const step: StepResult = {
        ...base,
        ...end!,
        ...(fillRec ? { fill: fillRec } : {}),
        ...(needs.size && !sessionGone() ? { needs: [...needs] } : {}),
        actions: subs,
        ms: Date.now() - t0,
        at,
        ...(shot ? { screenshot: shot } : {}),
        ...(sameShotAs ? { sameShotAs } : {}),
        ...(healed ? { healed } : {}),
        ...(planned.actions && !healFrom ? { replayed: true as const } : {}),
      };
      if (healed) healedAny = true;
      if (replay && !planned.actions && done.length) draftDone = true;
      friction.stepEnd(n, { actions: subs.filter((sub) => !sub.blocked).length, interactions: interactionsOf(done), ...(retried ? { retried: mask(retried) } : {}), waitedMs });
      if (step.verdict !== "passed") delete step.autosaved;
      // A step left on the browser's own error page (the next page didn't load): said as that, never as a rule of the site.
      const loadFailed = step.verdict === "not_sure" || step.verdict === "blocked" ? errorPageNow(page) : undefined;
      if (loadFailed) step.reason = mask(`${PAGE_DIDNT_LOAD} (${loadFailed}), so this step couldn't be checked: try again; if the site opens in your own browser, it may block automated browsers`);
      if (step.verdict === "passed" && step.weak && done.length && page.url() === urlAtStepStart && (await textWithFrames(page, sameSite).catch(() => undefined)) === stepStartText) unchangedAt.add(step.n);
      steps.push(step);
      // A hunting goal goes on past any FAIL (its verdict is FAIL already), so a later step can find more.
      if ((huntedOn || (huntsAll && step.reason !== STOPPED_BY_YOU && !o.signal?.aborted)) && step.verdict === "failed") {
        wentOn.add(step);
        foundOnWay.add(step);
      }
      // ...and past a step it couldn't finish: that step still counts (NOT SURE or BLOCKED) when nothing failed.
      else if (huntsAll && (step.verdict === "not_sure" || step.verdict === "blocked") && step.reason !== STOPPED_BY_YOU && !o.signal?.aborted && !needs.size) wentOn.add(step);
      spanAt.set(steps.length - 1, { from: seqFrom, to: proofSeq - 1 });
      if (step.autosaved) autosavedAt.set(steps.length - 1, { from: seqFrom, to: proofSeq - 1, ...(unsureWhy !== undefined ? { unsure: unsureWhy } : {}) });
      // A judged step on the way that the AI judge was only unsure about, after its own actions all worked:
      // the run goes on, so a later step can still find a bug (a FAIL). It never passes: the run stays NOT SURE otherwise.
      if (step.verdict === "not_sure" && planned.check.kind === "judged" && i < plan.length - 1 && (/^the AI judge (wasn't sure|quoted|said it holds but)|^the AI judge's (quote|only evidence)/.test(step.reason ?? "") || (step.reason ?? "").startsWith(HOLDS_THEN_UNSURE)) && !needs.size && done.length > 0 && !subs.some((x) => x.error || x.blocked) && !o.signal?.aborted) wentOn.add(step);
      // What a replay does: the try that worked. A heal that renamed one element renames it in the step's words too.
      // After a retry: a tick box or switch put back (clicked an even number of times, the same as the step began) is
      // left out too, so the replay does only what made the step hold (retry.ts withoutUndoneToggles).
      const togglesAfter = retriesTold > 0 && togglesBefore ? await page.evaluate(toggleStates).catch(() => undefined) : undefined;
      const keptActions = withoutUndoneToggles(withoutFailedTries(done, (a) => failedSends.has(a)), togglesBefore && togglesAfter ? new Map(togglesBefore) : undefined, togglesAfter ? new Map(togglesAfter) : undefined, (a) => toggleSnaps.get(a));
      const words = (w: string) => (healFrom && healed ? renamed(w, healFrom, done.slice(healStart)) : w);
      kept.push({ title: words(planned.title), intent: words(planned.intent), check: judgedClaim ? { kind: "judged", claim: judgedClaim } : planned.check, ...(planned.also?.length ? { also: planned.also } : {}), actions: keptActions, ...((planned as SavedStep).assert && !keptActions.length ? { assert: true as const } : {}), ...(planned.does ? { does: planned.does } : {}) });
      carried = planned.check.kind === "none" ? [...carried, ...done] : [];
      for (const a of done) if (a.type === "fill" || a.type === "type") typedInRun.push({ value: a.value, at: t0 });
      // Done early: what this step did, and each later step's check as this step ended (read only, at timeout 0).
      stepDid[i] = { done: withShownSaves(keptActions.filter((a) => !failedSends.has(a)), shownAs), all: [...done], slid: new Set(slidToCheck), verdict: step.verdict, ...(step.weak ?? step.autosaved ? { weak: step.weak ?? step.autosaved } : {}), ...(step.judged ? { judged: true } : {}), check: planned.check, ...(freshDone && namesDone(freshDone) && done.some((a) => sends(a) && !failedSends.has(a)) ? { doneShown: true } : {}) };
      for (let j = i + 1; j < plan.length && !o.signal?.aborted; j++) {
        if (atStart[j] !== false || firstHeld[j] === -1 || !DONE_EARLY_KINDS.has(plan[j]!.check.kind)) continue;
        // Only a step whose words ask for something can be done early: the rest are never read (no delay before them).
        if (!intentShortfall(needsOf(plan[j]!), [], [])) {
          firstHeld[j] = -1;
          continue;
        }
        const v = await verify(page, withVars(plan[j]!.check, lookup), 0).catch(() => undefined);
        firstHeld[j] = firstHeldAfter(firstHeld[j], v, step.verdict === "passed", i);
      }
      // Only the step just before's press counts: the confirmation must have come in that step.
      pressedInRun = done.some((a) => sends(a));
      prevStepStart = stepStartText;
      if ((finishedBy || confirmedLine) && step.verdict === "passed") confirmedAt.add(steps.length - 1);
      if (seenQuote && step.verdict === "passed" && step.judged) seenAt.set(steps.length - 1, seenQuote);
      if (drawnJudged && step.verdict === "passed" && step.judged) drawnAt.add(steps.length - 1);
      // A judged refusal with no quote saying so, measured by machine instead: the browser's own validation, a
      // line the page marks as an error, or red newly painted on a canvas, each new since the step began.
      if (refusalOnly && step.verdict === "passed" && step.judged && !saysNotDone(seenQuote ?? "")) {
        const marked = refusalNewlyMarked(marksAtStart, await page.evaluate(refusalMarksOnPage).catch(() => NO_MARKS), typedInRun.map((t) => t.value));
        if (marked) refusedAt.set(steps.length - 1, marked);
      }
      emit({ type: "stepEnd", step });
    }
    // The goal judge: every step passed in a run whose goal asks for something to be added, saved or
    // changed, so a separate AI (the judge, never the actor) looks once at the final page as text (never
    // a picture: the run may have typed stored values) with the browser's own record of what was done,
    // and says whether that was done. Its "fails" makes the test NOT SURE with its reason; it never makes
    // anything a pass. Goals that only open, find or look are left to their measured checks (asked there,
    // the judge read "in the embedded help panel" as a failure when Help rightly opened as its own page).
    // Not for a replay that changed nothing (it passed this judge when it was saved), a sign-in (--setup),
    // --measured-only, a run with no judge, or one whose last step the judge already passed here.
    // A plan with no step that saves what the goal asks to add (the planner dropped it) can't pass on its
    // checks alone: only the judge's "holds" keeps that pass; anything else, or no judge, is NOT SURE.
    // Never a draft, whatever ran: a draft's checks were never all passed by these judges (a pending sign-in step
    // passed by the session does nothing, so draftDone stays false), and its pass is saved as a plain test.
    const replayedOnly = replay && !healedAny && !draftDone && !o.saved?.draft;
    /** The last step said NOT SURE, with why (only ever from a pass: nothing here passes anything). Returns that step. */
    const notSure = (why: string): StepResult => {
      const last = steps.at(-1)!;
      const said: StepResult = { ...last, verdict: "not_sure", reason: mask(why) };
      steps[steps.length - 1] = said;
      emit({ type: "stepEnd", step: said });
      return said;
    };
    // The goal's claim about every item of a list or table ("every release is marked longterm", "only pears is
    // listed"), which the plan checked only by one item being there: the engine measures it on every item of the
    // list where the run ended (quantify.ts, items.ts), in every mode (an AI judge, none, a replay). An item that
    // breaks it is the goal's FAIL, quoting that item. Holding, it measures the claim only when it was measured
    // not holding as the run's last action began (or nothing was done at all). A list it
    // can't tell is left to the rules below: this only ever makes a verdict stricter, or gives the measure a PASS needs.
    const everyEnd = steps.length > 0 && steps.every((s) => s.verdict === "passed") && !o.signal?.aborted ? forcedUniversal(o.goal, steps.map((s) => s.check)) : undefined;
    if (everyEnd) {
      const last = steps.at(-1)!;
      const claim = (quantClause(o.goal) ?? looseQuantClause(o.goal))?.clause ?? o.goal;
      const v = await verify(page, withVars(everyEnd, lookup), Math.min(o.checkWaitMs ?? CHECK_WAIT_MS, 2000)).catch(() => undefined);
      const lastActed = steps.map((s, k) => (s.actions.some((a) => !a.error && !a.blocked) ? k : -1)).reduce((x, y) => Math.max(x, y), -1);
      // Nothing done in the run: the measure is of the page as it is (a step that had to do something and did
      // nothing is held by its own rules, provedNothing, and never reaches here as passed).
      const stale = lastActed >= 0 && everyAt[lastActed] !== false;
      if (v && !v.ok && !v.unsure && everyEnd.named) {
        // A claim with no word for a list ("every plan includes X"), measured on the cards its subject names: which items
        // the goal means is the engine's reading, so an item that breaks it is NOT SURE, quoting that item, never a FAIL.
        notSure(`the goal's claim is about every item ("${clip(claim, 80)}"), and measured on the items its subject names, it doesn't hold: ${v.found}`);
      } else if (v && !v.ok && !v.unsure) {
        const failed: StepResult = { ...last, verdict: "failed", reason: mask(`its check held, but the goal's claim is about every item ("${clip(claim, 80)}"), and measured on every item it doesn't hold: ${v.found}`), evidence: { expected: mask(v.expected), found: mask(v.found) } };
        steps[steps.length - 1] = failed;
        emit({ type: "stepEnd", step: failed });
      } else if ((!v || v.unsure) && everyEnd.soft) {
        // A measure the engine built from the goal's own words (not the plan's check) that can't be settled: the
        // verdict stays as the run's own rules give it (as before this measure existed); it never lowers or lifts it.
      } else if (!v || v.unsure) {
        // The plan's own check names what every item must show, and which list it is can't be told (no list or table,
        // two that disagree, too many items): one item found never proves every one, and no AI judge's word stands in for it.
        notSure(`the goal's claim is about every item ("${clip(claim, 80)}"), and its check (${expected(last.check)}) shows only that one item has it; measured on every item, it couldn't be settled: ${v?.found ?? "the page couldn't be read"}`);
      } else if (v.ok && !stale) {
        const said: StepResult = { ...last, everyItem: { expected: mask(v.expected), found: mask(v.found) } };
        steps[steps.length - 1] = said;
        emit({ type: "stepEnd", step: said });
      }
    }
    // Proof of a save: every step passed in a run that makes, changes or deletes something. What it typed
    // or picked (fixed before the press) must show kept after a fresh load of the page; a proof that
    // failed is NOT SURE, never a pass, and the AI judge is not asked then. A write passed by the AI
    // judge alone (a judged check, a second opinion) with no measured proof is NOT SURE too.
    // The last step's judged check that the AI judge was only unsure about (never one it said fails): a
    // measured proof that the change was kept (a strong one) decides it, as the browser outranks the judge.
    /** Whether step j's kept actions gave a value (typed, picked): unknown when the kept steps don't line up. */
    const gaveIn = (j: number) => kept.length !== steps.length || (kept[j]?.actions ?? []).some((a) => gives(a));
    const unsureLast = steps.length > 0 && steps.slice(0, -1).every((s) => s.verdict === "passed") && steps.at(-1)!.verdict === "not_sure" && steps.at(-1)!.check.kind === "judged" && (judgeOnlyUnsure(steps.at(-1)!.reason, true) || typedEchoOnly(steps.at(-1)!.reason)) ? steps.at(-1)! : undefined;
    // A refusal-only goal: every judged pass must rest on a line saying it was refused that this run's
    // press newly brought to the page (newPageQuote, measured by machine); else NOT SURE, never a pass.
    // A re-plan traded a goal token's check down and it couldn't be put back (replanrank.ts): the plan before measured it more strictly, so no pass.
    if (rankHeld.length && steps.length > 0 && steps.every((x) => x.verdict === "passed") && !o.signal?.aborted) notSure(`the plan was asked again and checks the goal less strictly than the plan before it: ${rankHeld.join("; ")}`);
    // A draft the tester kept after a NOT SURE or FAIL never passed its end checks (an AI judge's among them):
    // replayed with no AI, which can't ask them, it never passes. Its steps that need doing are NOT SURE already
    // (DRAFT_NO_AI); this is the draft whose steps all have something saved (every step passed and the run still
    // ended NOT SURE, or its pending steps are Assert checks).
    if (engineDraft && !o.brain && steps.length > 0 && steps.every((x) => x.verdict === "passed") && !o.signal?.aborted) notSure(DRAFT_END_NO_AI);
    if (refusalOnly && steps.length > 0 && steps.every((x) => x.verdict === "passed") && !o.signal?.aborted && !refusalMeasured(steps, seenAt, refusedAt)) notSure("only an AI judge passed this, and no new line saying it was refused was measured on the page after the press");
    if (proofOn && o.noReloadCheck && steps.length > 0 && (steps.every((s) => s.verdict === "passed") || (unsureLast && recordWrite)) && !o.signal?.aborted) {
      // The project's setting: this site doesn't keep data across reloads, so the page isn't opened again.
      // The steps' own checks decide, as with no proof; a write passed by the AI judge alone stays NOT SURE.
      reloadCheckOff = RELOAD_CHECK_OFF;
      emit({ type: "phase", words: `Not opening the page again: ${RELOAD_CHECK_OFF}` });
      if (unsureLast) {
        const kept: StepResult = { ...unsureLast, reason: mask(`${unsureLast.reason ?? "the AI judge wasn't sure"}; and ${RELOAD_CHECK_OFF}`) };
        steps[steps.length - 1] = kept;
        emit({ type: "stepEnd", step: kept });
      } else if (recordWrite && steps.some((s, k) => s.judged && !confirmedAt.has(k) && !lookedBeforeMeasured(steps, k, (j) => confirmedAt.has(j), gaveIn))) notSure(`only an AI judge passed this, and an AI judge alone can't pass something made, changed or deleted: it has to be measured, and ${RELOAD_CHECK_OFF}`);
    } else if (proofOn && steps.length > 0 && (steps.every((s) => s.verdict === "passed") || (unsureLast && recordWrite)) && !o.signal?.aborted) {
      emit({ type: "working", n: steps.at(-1)!.n, words: "Opening the page again to check the change was kept", at: recording.at() });
      const links = await linksOn(page);
      const listPages = [...navLists, o.url, ...listLinks(listsAbout, links.filter((l) => sameSite(l.href)))];
      // A save the page holds back after the last typing or press (a debounce): waited for, a bounded time, before the change is looked for again.
      if (recordWrite) await waitForLateSave(writes, { lastSeq: lastDoing(proofActs), lastActionAt, page, ...(o.signal ? { signal: o.signal } : {}) });
      writeProof = await proveWrite({ listPages, goal: o.goal, acts: proofActs, readings, requests: writes.list, navigations: writes.navs, endUrl: page.url(), endText: await readPlain(page), lastActionAt, browser, from: page.context(), onSite: sameSite, viewport: page.viewportSize() }).catch((error: unknown) => ({ status: "unmeasured" as const, kind: "none" as const, why: `the change couldn't be looked for again: ${message(error)}` }));
      // A page that keeps nothing anywhere (no write, no fetch, no socket, nothing new in the browser): said so, with what to do; never a pass by itself.
      const onlyFacts = await pageOnlyFacts(page, writes, keptAtStart).catch(() => undefined);
      if (onlyFacts) writeProof = pageOnlyProof(writeProof, { plan: proofPlan(o.goal, proofActs), facts: onlyFacts, readings, acts: proofActs });
      // For diagnosis only: why the page wasn't read as keeping the change only on screen, and what it fetched.
      const elsewhereWhy = onlyFacts ? notPageOnly(onlyFacts) : undefined;
      if (onlyFacts && elsewhereWhy) writeProof = { ...writeProof, keptElsewhere: { reason: elsewhereWhy, ...(onlyFacts.talks.length ? { talks: onlyFacts.talks.slice(0, 10).map((u) => cleanUrl(u, (x) => mask(x))) } : {}), ...(onlyFacts.staticReads?.length ? { staticReads: onlyFacts.staticReads.slice(0, 10).map((u) => cleanUrl(u, (x) => mask(x))) } : {}) } };
      // Kept by the browser itself (local storage, IndexedDB, this tab's session storage), on a page that sent
      // nothing to any server and talks to none: a change a fresh look didn't find (session storage isn't
      // carried there) is looked for once on a plain reload in the run's own browser, in a new tab. Every value
      // the run gave must show more often than on any page read before the change: then it passes, labelled as
      // kept in this browser. A page that sent a save, fetched, or kept a socket never gets here: a server save
      // a reload shows gone stays as it was. A held proof on such a page is labelled the same way.
      let browserKept = false;
      const keptPlan = proofPlan(o.goal, proofActs);
      if (onlyFacts && sentNothing(onlyFacts) && onlyFacts.storageChanged && keptPlan.kind === "persists") {
        if (writeProof.status === "held") browserKept = true;
        else if (writeProof.status === "failed") {
          const values = keptPlan.values.filter((v) => v.trim());
          const was = new Map<string, number>();
          for (const m of baselines(readings, values, keptPlan.since).values()) for (const [v, n] of m) was.set(v, Math.max(was.get(v) ?? 0, n));
          const counts = readings.some((r) => r.seq <= keptPlan.since) ? await reloadCounts(browser, page, page.url(), values, sameSite).catch(() => undefined) : undefined;
          if (counts && keptByReload(values, was, counts)) {
            browserKept = true;
            writeProof = { status: "held", kind: "persists", strength: "strong", why: `${values.map((v) => `"${v}"`).join(", ")} showed again on a plain reload in this browser: ${BROWSER_KEPT}` };
          }
        }
      }
      // A goal that never asks for anything to be made or kept (it sets or picks something and looks at the
      // result), on a page that sent no save anywhere (no write, no press loaded a page, no socket): no save
      // was asked for or made, so a fresh look not finding the change isn't a failed save. The steps' own
      // measured checks decide, labelled so. A step passed by an AI judge alone still needs its measure; a line on the end page saying something failed or isn't done keeps NOT SURE.
      // Wave 2: an echo of typed words is never a save, and a pass with no reload proof needs a run that talked to nobody (reload-note.ts).
      const echoed = echoOnly({ proof: writeProof, facts: onlyFacts, plan: keptPlan, acts: proofActs });
      const noReload = noReloadBlock({ goal: o.goal, facts: onlyFacts, acts: proofActs });
      if (echoed) writeProof = { ...writeProof, why: `${writeProof.why}; "${echoed.join('", "')}" ${ECHO_NOT_SAVE}` };
      const viewOnly = !noReload && !browserKept && writeProof.status === "failed" && viewOnlyGoal(o.goal) && Boolean(onlyFacts && !onlyFacts.writes && !onlyFacts.navs && !onlyFacts.sockets.length && onlyFacts.lines && !onlyFacts.lines.some((l) => saysNotDone(l))) && steps.every((s, k) => !s.judged || confirmedAt.has(k));
      // A goal that only sets a field's value and looks at it (never asks for it kept): when nothing save-like was
      // pressed and the page sent no write and loaded no page, the steps' own measured checks decide (the field's
      // value is the outcome), labelled so. A save pressed, a write sent, or a judged step not measured keeps the proof.
      // Only here: a read the page sent to another site, carrying none of the run's values, isn't the change kept (reload-note.ts setOnlyNoReloadBlock).
      const setOnlyNoReload = setOnlyNoReloadBlock({ goal: o.goal, facts: onlyFacts, acts: proofActs, own: (u) => sameSite(u) || onSite(u, page.url(), allowHosts) });
      const setOnly = !setOnlyNoReload && !browserKept && !viewOnly && writeProof.status === "failed" && setOnlyGoal(o.goal) && !savePressed(proofActs) && Boolean(onlyFacts && !onlyFacts.writes && !onlyFacts.navs && !onlyFacts.sockets.length && !(onlyFacts.lines ?? []).some((l) => saysNotDone(l))) && steps.every((s, k) => !s.judged || confirmedAt.has(k)) && steps.at(-1)?.check.kind !== "none" && !(await saveControlShown(page));
      // On such a page, the change itself measured on the page after the press counts, seen in this session only.
      const seenAny = onlyFacts && !echoed && !noReload && pageOnlyMayPass(o.goal) ? (pageOnlySeen(writeProof, { plan: proofPlan(o.goal, proofActs), facts: onlyFacts, readings, acts: proofActs }) ?? wizardDoneSeen(writeProof, { plan: proofPlan(o.goal, proofActs), facts: onlyFacts, readings, acts: proofActs })) : undefined;
      // A page that fetched only static files as it loaded (pageOnlyStatic): its list add counts only when every step's own check measured it:
      // no unsure last judge to lift, no step passed by a judge alone that nothing measured, and a last step whose check didn't already hold before it.
      const staticOk = Boolean(writeProof.pageOnlyStatic) && !unsureLast && steps.every((s, k) => !s.judged || confirmedAt.has(k)) && !steps.at(-1)?.weak;
      const seenOnly = seenAny && (writeProof.pageOnly || staticOk) ? seenAny : undefined;
      if (seenOnly && writeProof.pageOnly) writeProof = { ...writeProof, pageOnly: { ...writeProof.pageOnly, seen: mask(seenOnly) } };
      // Marked static, so nothing that relaxes a rule for a page-only proof (judged steps seen on the page, a lifted judge) reads it as one.
      else if (seenOnly && staticOk) writeProof = { ...writeProof, pageOnly: { seen: mask(seenOnly), static: true } };
      writeProof = { ...writeProof, why: mask(writeProof.why), ...(writeProof.seen ? { seen: writeProof.seen.map((x) => ({ ...x, value: mask(x.value), url: mask(x.url) })) } : {}) };
      /** A judged step passed on the page's own words that appeared after a press, on a page that keeps the change only on screen. */
      const seenJudged = (k: number) => Boolean(writeProof?.pageOnly && !writeProof.pageOnly.static && (seenAt.has(k) || drawnAt.has(k)));
      if (unsureLast) {
        if (writeProof.status === "held" && writeProof.strength === "strong") {
          const proven: StepResult = { ...unsureLast, verdict: "passed", reason: mask(`measured, not judged: ${writeProof.why} (the AI judge alone wasn't sure: ${unsureSaid(unsureLast.reason ?? "")})`) };
          steps[steps.length - 1] = proven;
          emit({ type: "stepEnd", step: proven });
        } else if (seenOnly && writeProof.pageOnly && !writeProof.pageOnly.static && onlyFacts && !typedEchoOnly(unsureLast.reason) && pageOnlySavedLine(writeProof, { plan: proofPlan(o.goal, proofActs), facts: onlyFacts, readings, acts: proofActs })) {
          // The judge was unsure, but the page's own new line after the press says the change was made, naming a
          // value the run gave ("Saved profile for Ada Lovelace"), on a page that keeps the change only on screen:
          // measured on that line, labelled so. Never on a page that sent a save (a reload decides those).
          const line = pageOnlySavedLine(writeProof, { plan: proofPlan(o.goal, proofActs), facts: onlyFacts, readings, acts: proofActs })!;
          const proven: StepResult = { ...unsureLast, verdict: "passed", reason: mask(`measured on the page's own new line "${clip(line, 80)}", which appeared after this run's press, and ${seenOnly} (${PAGE_ONLY_SEEN}; the AI judge alone wasn't sure)`) };
          steps[steps.length - 1] = proven;
          emit({ type: "stepEnd", step: proven });
        } else if (seenOnly && writeProof.pageOnly && !writeProof.pageOnly.static && typedEchoOnly(unsureLast.reason)) {
          // The judge quoted only the typed value, and the browser measured that value newly shown outside
          // any box after the press, on a page that keeps the change only on screen: measured, labelled so.
          const proven: StepResult = { ...unsureLast, verdict: "passed", reason: mask(`measured, ${seenOnly} (${PAGE_ONLY_SEEN})`) };
          steps[steps.length - 1] = proven;
          emit({ type: "stepEnd", step: proven });
        } else {
          const kept: StepResult = { ...unsureLast, reason: mask(`${unsureLast.reason ?? "the AI judge wasn't sure"}; and opening the page again didn't settle it: ${writeProof.why}`) };
          steps[steps.length - 1] = kept;
          emit({ type: "stepEnd", step: kept });
        }
      } else if ((viewOnly || setOnly) && !seenOnly && steps.every((s) => s.verdict === "passed")) {
        const last = steps.at(-1)!;
        const said: StepResult = { ...last, reason: mask(`measured by the steps' own checks (${viewOnly ? VIEW_ONLY_SEEN : SET_ONLY_SEEN})`) };
        steps[steps.length - 1] = said;
        emit({ type: "stepEnd", step: said });
      } else if (writeProof.status === "failed" && !seenOnly) notSure(`every step's check held, but opening the page again didn't confirm the change was kept: ${writeProof.why}.${refusedWrite(writes) ? "" : ` ${RELOAD_CHECK_HINT}`}`);
      // Every value it typed was copied from the page (a code it shows): no record of the run's own was written, so the judged pass of what the page said back stands.
      // A change that is only things moved (nothing typed to count), each drop measured by the browser
      // landing in its box: the judge's pass of where they are stands, as a measured check's does.
      else if (recordWrite && !seenOnly && steps.some((s, k) => s.judged && !confirmedAt.has(k) && !seenJudged(k) && !lookedBeforeMeasured(steps, k, (j) => confirmedAt.has(j) || seenJudged(j), gaveIn)) && !(writeProof.status === "held" && writeProof.strength === "strong") && !writeProof.copiedOnly && !(writeProof.kind === "none" && moves.allLanded() && onlyMoved(o.goal, proofActs))) notSure(`only an AI judge passed this, and an AI judge alone can't pass something made, changed or deleted: it has to be measured, and ${writeProof.status === "held" ? `${writeProof.why}, which a row left by an earlier run could explain too` : writeProof.why}`);
      if (browserKept && writeProof.status === "held" && steps.every((s) => s.verdict === "passed")) {
        const last = steps.at(-1)!;
        const said: StepResult = { ...last, reason: mask(last.reason ? `${last.reason} (${BROWSER_KEPT})` : `measured, ${BROWSER_KEPT}`) };
        steps[steps.length - 1] = said;
        emit({ type: "stepEnd", step: said });
      }
      // Passed on what this session's page itself showed, never on a reload: said so on the steps it rests on.
      if (!unsureLast && writeProof.pageOnly && steps.every((s) => s.verdict === "passed")) {
        if (seenOnly) {
          const last = steps.at(-1)!;
          const said: StepResult = { ...last, reason: mask(`measured, ${seenOnly} (${PAGE_ONLY_SEEN})`) };
          steps[steps.length - 1] = said;
          emit({ type: "stepEnd", step: said });
        } else {
          for (const [k, quote] of seenAt) {
            const s = steps[k];
            if (!s?.judged || confirmedAt.has(k)) continue;
            const said: StepResult = { ...s, judged: { ...s.judged, reason: mask(`measured on the page's own new words "${quote.length > 80 ? `${quote.slice(0, 79)}…` : quote}", which appeared after this run's press (${PAGE_ONLY_SEEN}): ${s.judged.reason}`) } };
            steps[k] = said;
            emit({ type: "stepEnd", step: said });
          }
          // A drawn page (a canvas) the step's own presses changed, judged on its picture: labelled so, never measured.
          for (const k of drawnAt) {
            const s = steps[k];
            if (!s?.judged || confirmedAt.has(k) || seenAt.has(k)) continue;
            const said: StepResult = { ...s, judged: { ...s.judged, reason: mask(drawnPictureLabel(s.judged.reason, PAGE_ONLY_SEEN)) } };
            steps[k] = said;
            emit({ type: "stepEnd", step: said });
          }
        }
      }
      // A goal that adds, saves or changes something, with nothing typed or quoted for the fresh load to find
      // (an "Add to cart" press, a task ticked), on a page that sent no write (no POST, PUT, PATCH or DELETE, no
      // socket frame, none shaped like analytics either) and keeps nothing new in the browser: the only sign of
      // the change is the page showing it in this session (a GET may store nothing). What the steps' own checks
      // measured after their presses (a text, a box's state) must show again on a fresh load in a new browser
      // (a strong proof: a text more often than on the page read before the press); else NOT SURE, never a
      // pass. On a page that talks to no server (and for a goal that only changes a record, it marks, ticks,
      // stars…, only there), the run is held to it only by the state of a box or switch its checks measured,
      // and only where the fresh load shows that very control in another state (the page draws that record from the server, so it's no demo that keeps
      // nothing); a demo's own in-session rows are left to the page-only rule. Whatever the run had (a goal
      // card, a judge, a replay): it only lowers, and never sets the run's proof, so nothing else is lifted by
      // it. A page that keeps the change only on screen and was seen so (seenOnly, the approved page-only rule)
      // is left to that rule.
      const asksKept = goalAsks(o.goal).saves || LIST_ADD.test(o.goal);
      // A changed record with nothing asked kept: only on a page that talks to no server (a page that fetches is left as it was).
      const quiet = Boolean(onlyFacts && sentNothing(onlyFacts));
      const changes = asksKept || (changesRecord(o.goal) && quiet);
      // A press that loaded a page from the server (a form sent by GET), with no script GET of its own: the page
      // shown after it is the server's answer, not the page drawing the change itself, so it is left as it was.
      // Not for a goal that asks for something added or kept where the run typed nothing (an "Add to basket"
      // form sent by GET): then that GET is the write itself, the answer page only what the server said back, and
      // a fresh load of the page decides it, live or replayed alike. A form the run typed into is left as it was.
      const serverPage = Boolean(onlyFacts?.navs) && !onlyFacts?.pressReads && !(asksKept && !typedInRun.some((t) => t.value.trim()));
      // A write the server answered ok is no proof the change was kept (a server may answer ok and keep nothing):
      // a box or switch the steps measured ticked or set, on a goal that changes a record, is read again on a
      // fresh load all the same. Only that control's state is looked for (toggleOnly), never a text the page drew.
      const toggleOnly = Boolean(onlyFacts?.writes) && changesRecord(o.goal);
      if (!unsureLast && !seenOnly && (changes || toggleOnly) && !serverPage && onlyFacts && (!onlyFacts.writes || toggleOnly) && !onlyFacts.shapedSends && !onlyFacts.refused?.length && !onlyFacts.storageChanged && writeProof.status === "unmeasured" && writeProof.kind === "none" && !writeProof.copiedOnly && !onlyMoved(o.goal, proofActs) && steps.every((s) => s.verdict === "passed")) {
        const checks = steps.flatMap((s, k): Parameters<typeof checkedProofPlans>[0][number][] => {
          const span = spanAt.get(k);
          if (s.weak || !span) return [];
          if (s.check.kind === "text_visible") return [{ text: s.check.text, ...span }];
          if (s.check.kind === "element_state" && s.check.name && /^(checked|unchecked|pressed)$/.test(s.check.state)) return [{ name: s.check.name, on: s.check.state !== "unchecked", ...span }];
          return [];
        });
        // On a page that talks to no server, only a box's or switch's state is looked for (a text a demo drew is gone after any reload).
        const plans = checkedProofPlans(checks, proofActs).filter((p) => !(quiet || onlyFacts.writes) || p.kind === "toggle").slice(0, 3);
        const sent = onlyFacts.writes ? "the server answered the press's write ok, which is no proof it kept the change" : onlyFacts.pressReads || onlyFacts.navs ? "the press sent only a read (a GET), which may store nothing" : "the press sent nothing to any server";
        let gap: string | undefined;
        const held: string[] = [];
        // Nothing the steps' checks found can be looked for again (only the page's own words for the press, a
        // judged check, or nothing a press brought): unmeasured, so the run stands as its other rules give it.
        if (plans.length) {
          emit({ type: "working", n: steps.at(-1)!.n, words: "Opening the page again to check what the steps' checks found was kept", at: recording.at() });
          for (const plan of plans) {
            const p = await proveWrite({ plan, listPages, goal: o.goal, acts: proofActs, readings, requests: writes.list, navigations: writes.navs, endUrl: page.url(), endText: await readPlain(page), lastActionAt, browser, from: page.context(), onSite: sameSite, viewport: page.viewportSize() }).catch((error: unknown) => ({ status: "unmeasured" as const, kind: "none" as const, why: `the change couldn't be looked for again: ${message(error)}` }));
            if (p.status === "held" && p.strength === "strong") held.push(p.why);
            // On a page that talks to no server, a control a fresh load doesn't show is a demo's own row: left to the page-only rule.
            // After a write answered ok, only a fresh load showing the control in its old state lowers.
            else if ((quiet || onlyFacts.writes) && p.status !== "failed") continue;
            else {
              gap = p.status === "held" ? `${p.why}, which a row left by an earlier run could explain too` : p.status === "failed" && quiet ? `${p.why}: the page draws it from the server, but nothing was sent to keep the change` : p.status === "failed" && onlyFacts.writes ? `${p.why}: the server answered the write ok, but a fresh load shows the change wasn't kept` : p.why;
              break;
            }
          }
        }
        if (gap) notSure(`every step's check held, but the goal asks for something to be ${asksKept ? "added or kept" : "changed"}, and the only sign of it is the page showing it in this session: ${sent}, the browser keeps nothing new, and ${gap}. ${RELOAD_CHECK_HINT}`);
        else if (held.length) {
          const last = steps.at(-1)!;
          const said: StepResult = { ...last, reason: mask(`${last.reason ? `${last.reason}; ` : ""}kept: ${held.join("; ")}`) };
          steps[steps.length - 1] = said;
          emit({ type: "stepEnd", step: said });
        }
      }
    }
    // A write a press sent that the server refused (4xx, 5xx, an error body), told by the browser whatever the
    // goal's words ("Claim desk 4" says no save): the change may not have been kept, so never a pass, even with
    // nothing typed. Not when a fresh load proved the change kept. On a goal that only looks (lookOnly), only a
    // write the press itself sent then counts; the site's own background requests are a note. Only lowers.
    if (steps.length > 0 && steps.every((s) => s.verdict === "passed") && !o.signal?.aborted && !(writeProof?.status === "held" && writeProof.strength === "strong")) {
      const looks = lookOnly(o.goal, { proofOn, asks: Boolean(question || itemAsk), card: o.goalCard?.effect });
      const refused = looks ? refusedOwnWrite(writes) : refusedWrite(writes);
      const background = looks && !refused ? backgroundRefusal(writes) : undefined;
      if (refused) notSure(`every step's check held, but ${refused}, so the change may not have been kept`);
      else if (background && pageNotes.length < PAGE_NOTES_MAX) pageNotes.push(mask(background));
    }
    // A step passed on a picture of a drawn page its own presses changed: always said so.
    for (const k of drawnAt) {
      const s = steps[k];
      if (!s?.judged || s.verdict !== "passed" || s.judged.reason.startsWith(DRAWN_PICTURE_JUDGED)) continue;
      const said: StepResult = { ...s, judged: { ...s.judged, reason: mask(drawnPictureLabel(s.judged.reason)) } };
      steps[k] = said;
      emit({ type: "stepEnd", step: said });
    }
    // A step passed only because the site saved its typing by itself stays passed only on a strong
    // fresh-load proof of THAT step's own typed values (never the last group's alone). Unmeasured, weak, the
    // reopen check off, a stopped run, or a later step that didn't pass (the proof never runs then): the
    // step is NOT SURE, and so is the run. A judge's word never settles it.
    for (const [k, span] of autosavedAt) {
      const s = steps[k];
      if (!s || s.verdict !== "passed" || !s.autosaved) continue;
      let why: string | undefined;
      let kept: string | undefined;
      if (o.signal?.aborted) why = "the run was stopped before the page could be opened again";
      else if (!steps.every((x) => x.verdict === "passed")) why = "a later step didn't pass, so the page was never opened again to check";
      else if (o.noReloadCheck) why = RELOAD_CHECK_OFF;
      else {
        const acts = proofActs.filter((a) => a.seq >= span.from && a.seq <= span.to);
        const mine = proofPlan("", acts);
        const whole = proofPlan(o.goal, proofActs);
        const same = writeProof && mine.kind === "persists" && whole.kind === "persists" && mine.since === whole.since && mine.press === whole.press && mine.values.join("\n") === whole.values.join("\n");
        let p: WriteProof;
        if (same) p = writeProof!;
        else {
          emit({ type: "working", n: s.n, words: `Opening the page again to check what step ${s.n} saved as it was typed`, at: recording.at() });
          const links = await linksOn(page);
          const listPages = [...navLists, o.url, ...listLinks(listsAbout, links.filter((l) => sameSite(l.href)))];
          p = await proveWrite({ listPages, goal: "", acts, readings, requests: writes.list, navigations: writes.navs, endUrl: page.url(), endText: await readPlain(page), lastActionAt, browser, from: page.context(), onSite: sameSite, viewport: page.viewportSize() }).catch((error: unknown) => ({ status: "unmeasured" as const, kind: "none" as const, why: `the change couldn't be looked for again: ${message(error)}` }));
        }
        if (p.status === "held" && p.strength === "strong") kept = p.why;
        else why = p.status === "held" ? `${p.why}, which a value left by an earlier run could explain too` : p.why;
      }
      const { autosaved: _was, ...rest } = s;
      const now: StepResult = span.unsure !== undefined
        ? kept ? { ...rest, reason: mask(`measured, not judged: ${kept} (the AI judge alone wasn't sure: ${unsureSaid(span.unsure)})`) } : { ...rest, verdict: "not_sure", reason: mask(`${span.unsure}; and opening the page again didn't settle it: ${why}`) }
        : kept ? { ...s, autosaved: mask(`saved by itself as you typed, and kept: ${kept}`) } : { ...rest, verdict: "not_sure", reason: mask(`the site seemed to save this as you typed, but opening the page again didn't show it was kept: ${why}`) };
      steps[k] = now;
      emit({ type: "stepEnd", step: now });
    }
    // The end judge's looks keep the page's lines about the goal's claim (observe's `about`): the card's values and
    // targets, or the goal's own words, never what the test typed. The actor's looks never get them.
    // Every fill or type the run did, a failed try's too (its words may have gone in all the same).
    const judgeTyped = typedInRun.map((t) => mask(t.value));
    const aboutTerms = judgeTerms(mask(o.goal), o.goalCard ? { outcomes: o.goalCard.outcomes.map((oc) => ({ ...oc, target: mask(oc.target), ...(oc.value !== undefined ? { value: mask(oc.value) } : {}) })) } : undefined, judgeTyped);
    const judgeLook = { onSite: sameSite, keepFor: aboutTerms.join(" "), about: aboutTerms };
    /** Whether a targeted look's "holds" already passed the goal's claim: no second targeted look is asked for it. */
    let targetedHeld = false;
    /** Why the last targeted look wasn't asked (claimSnippetsWhy), for the NOT SURE it leaves: nothing when it was. */
    let lookSkip: string | undefined;
    /**
     * The judge's second look at only the page's own lines about the claim (claimSnippets), when the page was too
     * long to show whole: with the goal, the browser's record of what each step did, and a picture of the screen,
     * so what the claim's words point at is never lost. Only for a claim part of a page can hold (needsWholePage):
     * never "every", "only", "none", nor one that something isn't there ("the page does not show an error"), which
     * a line not shown could break. Never without the picture, and never on a page with words aimed at the judge.
     */
    const targetedLook = async (claim: string, judgeClaim = claim): Promise<JudgedOutcome | undefined> => {
      lookSkip = undefined;
      if (!o.brain?.judge || measuredOnly) return undefined;
      if (needsWholePage(claim)) {
        lookSkip = "the claim is about every item, only some, or something not there, which part of a page can't show";
        return undefined;
      }
      const snipped = claimSnippetsWhy(mask(await deepTextWithFrames(page, sameSite).catch(() => "")), claim, 4000, o.goal);
      if (!("parts" in snipped)) {
        lookSkip = snipped.why;
        return undefined;
      }
      const parts = snipped.parts;
      desk ??= new ShotDesk(browser);
      const shot = await maskedShot(page, { mask, anySecret: mask.every().length > 0, desk, fields: secretFields }).catch(() => ({ none: "no picture" }));
      if ("none" in shot) {
        lookSkip = "no picture of the screen could be taken";
        return undefined;
      }
      pictures++;
      const record = steps.map((s) => `Step ${s.n} "${s.title}": ${s.actions.filter((a) => !a.blocked).map((a) => `${a.label}${a.error ? " (didn't work)" : ""}`).join("; ") || "nothing done"}`);
      emit({ type: "working", n: steps.at(-1)!.n, words: "Asking an AI again, on the page's own lines about the claim", at: recording.at() });
      try {
        // The judge is asked the claim it replaces, as strict (judgeClaim); the lines are picked by its words (claim).
        const judgeInput: JudgeInput = { claim: mask(judgeClaim), url: mask(page.url()), title: mask(await page.title().catch(() => "")), outline: parts, goal: mask(o.goal), did: record.map(mask), image: { mime: "image/jpeg", data: shot.jpeg } };
        const judge = o.brain.judge.bind(o.brain);
        // A holds must quote the page's own lines too, never the picture alone; asked twice from this one reading when it decides (judgetwice.ts).
        return (await judgedTwice(() => judge(judgeInput), (a) => judgedOutcome(a, parts, true, { needsPageQuote: true, typed: judgeTyped, own: goalQuotes(o.goal), claim: o.goal }))).out;
      } catch (error) {
        lookSkip = `the AI judge didn't answer: ${message(error)}`;
        return undefined;
      }
    };
    /** What a NOT SURE says when the targeted look above wasn't asked: why (never changes a verdict). */
    const lookSkipped = () => (lookSkip ? ` (no look at only its lines about the claim: ${lookSkip})` : "");
    /** The last step passed on the targeted look's "holds": labelled judged by AI, with why the whole page couldn't be. */
    const passTargeted = (why: string, t: JudgedOutcome) => {
      judgeLift ??= "the targeted look's holds on a page too long to show whole";
      const said: StepResult = { ...steps.at(-1)!, verdict: "passed", judged: { by: "check", reason: mask(`${why}, so only its lines about the goal's claim were read: ${t.reason}`), image: false } };
      steps[steps.length - 1] = said;
      emit({ type: "stepEnd", step: said });
    };
    const TOO_LONG = "the page was too long to show whole";
    const allPassed = steps.length > 0 && steps.every((s) => s.verdict === "passed");
    /** Whether the goal judge's outline above was cut for want of room (outlineCut): its "holds" can't vouch for "every" then. */
    let judgeCut = false;
    /** Whether that outline left out elements (elementsCut): only then is its quoted "fails" no FAIL. */
    let judgeElementsCut = false;
    const dropped = allPassed && !replayedOnly && planDropsSave(plan, o.goal);
    const asks = goalAsks(o.goal);
    if (allPassed && !replayedOnly && !o.signal?.aborted && (dropped || (asks.changes && !steps.at(-1)?.judged))) {
      const last = steps.at(-1)!;
      const droppedWhy = "the goal asks for something to be added or saved, and no step of the plan filled it in and saved it";
      if (o.brain?.judge && !measuredOnly) {
        emit({ type: "working", n: last.n, words: "Asking an AI whether the goal was achieved", at: recording.at() });
        await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
        const snap = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, judgeLook).catch(() => undefined);
        let verdict: JudgedOutcome = { verdict: "not_sure", reason: "the page couldn't be read for the AI judge" };
        /** The judge's "fails", backed by a quote of the page's own words (failPageQuote), or nothing. */
        let failQuoted: string | undefined;
        if (snap) {
          const outline = snapText(snap);
          judgeCut = outlineCut(outline, snap.hidden);
          judgeElementsCut = elementsCut(outline, snap.hidden);
          const record = steps.map((s) => `Step ${s.n} "${s.title}": ${s.actions.filter((a) => !a.blocked).map((a) => `${a.label}${a.error ? " (didn't work)" : ""}`).join("; ") || "nothing done"}`);
          const typed = kept.flatMap((k) => (k.actions ?? []).flatMap((a) => (a.type === "fill" || a.type === "type" ? [a.value] : [])));
          try {
            // Asked twice from this one reading when it decides (judgetwice.ts): only an agreed holds or fails counts.
            const judgeInput: JudgeInput = { claim: goalJudgeClaim(mask(o.goal)), url: snap.url, title: snap.title, outline, done: record.map(mask), ...(notes ? { notes } : {}) };
            const judge = o.brain.judge.bind(o.brain);
            const { answer, out: agreed } = await judgedTwice(() => judge(judgeInput), (a) => judgedOutcome(a, outline, false, { typed, own: goalQuotes(o.goal), claim: o.goal }));
            verdict = agreed;
            if (verdict.verdict === "fails") failQuoted = failPageQuote(answer, outline, typed);
          } catch (error) {
            verdict = { verdict: "not_sure", reason: `the AI judge didn't answer: ${message(error)}` };
          }
        }
        goalJudge = { verdict: verdict.verdict, reason: mask(verdict.reason) };
        const failClaim = verdict.verdict === "fails" ? judgedFailClaim(o.goal, steps, { quote: failQuoted, cut: judgeElementsCut }) : undefined;
        if (failClaim) {
          const failed: StepResult = { ...last, verdict: "failed", reason: mask(`every step's check held, but the goal asks to check what the page shows ("${clip(failClaim, 80)}"), and an AI judge that looked at where the test ended says it doesn't hold, quoting the page ("${clip(failQuoted!, 80)}"): ${verdict.reason}`), evidence: { expected: mask(o.goal), found: mask(verdict.reason) } };
          steps[steps.length - 1] = failed;
          emit({ type: "stepEnd", step: failed });
        } else if (verdict.verdict === "fails") notSure(`every step's check held, but an AI judge that looked at where the test ended says the goal wasn't achieved: ${verdict.reason}`);
        else if (dropped && verdict.verdict !== "holds") notSure(`${droppedWhy}, and the AI judge couldn't confirm it was done: ${verdict.reason}`);
        // A plan with no saving step, passed by the judge's "holds" alone: never a pass of a write without a measured proof.
        else if (dropped && !(writeProof?.status === "held" && writeProof.strength === "strong") && !(writeProof?.pageOnly?.seen && !writeProof.pageOnly.static)) notSure(`${droppedWhy}, and only the AI judge said it was done: an AI judge alone can't pass something made or changed${writeProof ? ` (${writeProof.why})` : ""}`);
        // The last step's check held before it did anything (weak), and the judge couldn't confirm the goal:
        // nothing measured shows the change the goal asks for. NOT SURE, never a pass. A strong fresh-load
        // proof of the change (a new browser, no copy of its own) is that measure: then the judge's doubt doesn't stand.
        else if (last.weak && verdict.verdict !== "holds" && !(writeProof?.status === "held" && writeProof.strength === "strong") && !(writeProof?.pageOnly?.seen && !writeProof.pageOnly.static)) notSure(`the last step's check (${expected(last.check)}) already held before the step, so it shows nothing the step did, and the AI judge couldn't confirm the goal: ${verdict.reason}`);
        else if (verdict.verdict === "holds" && (dropped || last.weak)) judgeLift ??= "the goal judge's holds over a last step whose check proves little";
      } else if (dropped) notSure(`${droppedWhy}, so its checks can't show it was done`);
    }
    // A last step that saves, passed only on a control's state the test set itself (the box it ticked, the option
    // it chose): the form shows that whether or not the save worked. Only a strong fresh-load proof of the change
    // or the goal judge's "holds" keeps the pass; otherwise NOT SURE, never a pass.
    const lastNow = steps.at(-1);
    const ownStateLast = lastNow && steps.every((s) => s.verdict === "passed") && !o.signal?.aborted && (lastNow.weak === OWN_STATE_WEAK || lastNow.weak === mask(OWN_STATE_WEAK)) && !(writeProof?.status === "held" && writeProof.strength === "strong");
    if (ownStateLast && goalJudge?.verdict === "holds") judgeLift ??= "the goal judge's holds over a save checked by a state the test set itself";
    if (ownStateLast && goalJudge?.verdict !== "holds") notSure(`the last step saves, and its check (${expected(lastNow.check)}) is a state the test set itself, which the form shows before anything is saved; nothing measured shows the save worked${writeProof ? ` (${writeProof.why})` : ""}`);
    // Every step passed on a check that held from the start, and nothing done in the run worked: what the
    // goal names (reviews, a refusal) was never measured, only the page being there. It passes only on the goal
    // judge's "holds" of the goal's outcome, whole and about the right thing; its "fails" is the goal's FAIL.
    // (Not when the goal's claim about every item was measured item by item at the end: that measured it.)
    // On a look-only card, a value its label holds on the end page counts as measured (measuredNothing), never with
    // no judge left to ask: only while a claim no step measured is still there for the judge below (unmeasuredClause).
    const nothingMeasured = measuredNothing(steps, goalQuotes(o.goal)) && (o.goalCard?.effect !== "look" || unmeasuredClause(o.goal, steps) === undefined || measuredNothing(steps, goalQuotes(o.goal), o.goalCard, mask(await deepTextWithFrames(page, sameSite).catch(() => ""))));
    if (!goalJudge && !replayedOnly && !o.signal?.aborted && o.brain?.judge && !measuredOnly && !steps.some((s) => s.everyItem || (s.verdict === "passed" && s.check.kind === "every_item" && universalMeasures(o.goal, s.check))) && nothingMeasured) {
      const last = steps.at(-1)!;
      emit({ type: "working", n: last.n, words: "Asking an AI whether what the goal names is really on the page", at: recording.at() });
      const snap = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, judgeLook).catch(() => undefined);
      let verdict: JudgedOutcome = { verdict: "not_sure", reason: "the page couldn't be read for the AI judge" };
      if (snap) {
        const outline = snapText(snap);
        judgeCut = outlineCut(outline, snap.hidden);
        const claim = unmeasuredGoalClaim(mask(o.goal));
        try {
          // Asked twice from this one reading when it decides (judgetwice.ts): only an agreed holds or fails counts.
          const judgeInput: JudgeInput = { claim, url: snap.url, title: snap.title, outline, done: steps.map((s) => mask(`Step ${s.n} "${s.title}": nothing done that worked`)), ...(notes ? { notes } : {}) };
          const judge = o.brain.judge.bind(o.brain);
          const { out: agreed } = await judgedTwice(() => judge(judgeInput), (a) => judgedOutcome(a, outline, false, { typed: [], own: goalQuotes(o.goal), claim: o.goal }));
          verdict = agreed;
        } catch (error) {
          verdict = { verdict: "not_sure", reason: `the AI judge didn't answer: ${message(error)}` };
        }
      }
      const said = `every step's check already held when the test began and nothing done worked, so nothing measured what the goal names`;
      // The judge alone wasn't sure, on a page too long to show whole: one targeted look at the page's own lines about
      // the goal's claim (never a claim about every item, or that something isn't there), whose holds must quote them.
      const lookClaim = verifyClauses(o.goal).join("; ") || o.goal;
      // Asked as strictly as the judge it follows: whole, working and about the right thing (unmeasuredGoalClaim).
      const looked = verdict.verdict === "not_sure" && judgeCut && judgeOnlyUnsure(verdict.reason) && !needsWholePage(o.goal) ? await targetedLook(lookClaim, unmeasuredGoalClaim(mask(o.goal))) : undefined;
      goalJudge = looked?.verdict === "holds" ? { verdict: "holds", reason: mask(looked.reason) } : { verdict: verdict.verdict, reason: mask(verdict.reason) };
      if (looked?.verdict === "holds") {
        targetedHeld = true;
        passTargeted(`${said}, and ${TOO_LONG}`, looked);
      } else if (verdict.verdict === "fails") {
        const failed: StepResult = { ...last, verdict: "failed", reason: mask(`${said}, and an AI judge that looked at the page says the goal doesn't hold: ${verdict.reason}`), evidence: { expected: mask(o.goal), found: mask(verdict.reason) } };
        steps[steps.length - 1] = failed;
        emit({ type: "stepEnd", step: failed });
      } else if (verdict.verdict !== "holds") notSure(`${said}, and the AI judge couldn't confirm it: ${verdict.reason}${looked ? ` (shown only the page's lines about the claim, it said: ${looked.reason})` : ""}`);
      else judgeLift ??= "the goal judge's holds where nothing measured worked";
    }
    // The goal asks to check something about what a page shows ("check every result is by X"), every
    // step passed, and no check measured what a page shows (only the address or title, or a check that
    // held before its step): the claim was never measured. The goal judge looks once at the end page: its
    // "fails" is the goal's FAIL; its "holds" passes only on an outline it read whole (a cut one may hide
    // the item that breaks "every"); anything else, or no judge, is NOT SURE. Never a pass on the address alone.
    // Also when the clause is about every item, or only some ("every result is by X"), and no step's check is
    // judged or names the claim's key value (unmeasuredClause). An earlier goal judge's "holds" on a cut
    // outline is held to the same rule: NOT SURE.
    // The goal card's final check, measured by code on the end page (outcome.ts): it can stand in for a judge's
    // look at the goal's claim below, and it can only make a PASS stricter (the final gate after these rules):
    // only on clear contrary evidence; what it can't find or read is unmeasured, and the steps' verdict stands.
    // A count it can't find a list for stands on a step's own count of the items (stepCounted), never on nothing.
    if (outcomeWatch && !o.signal?.aborted && steps.length > 0 && steps.every((s) => s.verdict === "passed"))
      cardGate = await outcomeWatch.gate(page, {
        write: recordWrite || Boolean(writeProof) || (proofOn && writes.list.length > 0),
        keptProof: (writeProof?.status === "held" && writeProof.strength === "strong") || Boolean(o.noReloadCheck),
        downloaded: steps.some((s) => s.verdict === "passed" && s.check.kind === "download_contains"),
        stepCounted: steps.some((s) => s.verdict === "passed" && !s.weak && !s.judged && (s.check.kind === "every_item" || ((s.check.kind === "element_visible" || s.check.kind === "element_state") && s.check.count !== undefined))),
        reachOnly: reachWordingPlaces(o.goal).length > 0,
        controlsSeen: await usableControls(page, controlsSeenBy(steps)),
      });
    // A goal whose actions change something, where a step that acted passed only on a check that already held before
    // it: nothing measured shows that action did anything, so the outcome on the end page (a status a timer may have
    // set as well) is no measure of it. It stands, unmeasured: it neither lowers nor stands in for a judge.
    const actedUnshown = Boolean(o.goalCard && actingActions(o.goalCard).length) && steps.some((s) => s.actions.some((a) => !a.blocked) && Boolean(s.weak && /already held before the (?:step|test)\b/.test(s.weak)));
    // A goal that compares or ranks ("the cheapest tablet is X", "won more than any other"): the card reads one item's
    // value, never how it ranks against the rest, so its hold never stands in for the claim (nor relabels a judged pass).
    const cardHeld = cardGate?.status === "held" && cardGate.measured && !actedUnshown && !wholeListGoal(o.goal) ? cardGate.why : undefined;
    cardStandsIn = Boolean(cardHeld);
    const endPassed = !o.signal?.aborted && steps.length > 0 && steps.every((s) => s.verdict === "passed");
    // The goal names a label's value ("the latest release is Python 2.7"), the card couldn't read that label, and the
    // only checks that found the value found it bare and inside a longer value ("Python 2.7.18" in an old-releases
    // list): the clause is unmeasured.
    // With no card, the code's own reading of the goal names the label and value.
    const endWords = endPassed && !cardHeld ? await deepTextWithFrames(page, sameSite).catch(() => undefined) : undefined;
    const bare = endWords !== undefined ? bareValueClaim(o.goalCard ?? cardByCode(o.goal, ""), steps, (w) => hasValue(endWords, w)) : undefined;
    const bareClause = !bare ? undefined : (verifyClauses(o.goal).find((c) => hasValue(c, bare.value!)) ?? `${bare.target} is ${bare.value}`);
    const verifySaid = endPassed ? (unmeasuredClause(o.goal, steps) ?? bareClause) : undefined;
    // A check of what the page shows that already held before its step measured nothing: said so, not listed as if it were the claim's.
    const heldAlready = contentMeasured(steps) ? [] : steps.filter((s) => s.weak && !ADDRESS_ONLY_KINDS.has(s.check.kind));
    const verifyWhy = verifySaid && `the goal asks to check what the page shows ("${clip(verifySaid, 80)}"), and no step's check measured it (${heldAlready.length ? `${heldAlready.map((s) => expected(s.check)).join(", ")} already held before ${heldAlready.length === 1 ? "its step" : "their steps"}, so ${heldAlready.length === 1 ? "it shows" : "they show"} nothing the test did` : `only ${steps.map((s) => expected(s.check)).join(", ")}`})`;
    if (goalJudge?.verdict === "holds" && judgeCut && verifyWhy && !targetedHeld) {
      const t = await targetedLook(verifySaid!);
      if (t?.verdict === "holds") passTargeted(TOO_LONG, t);
      else notSure(`${verifyWhy}; the AI judge says the goal holds, but the page was too long to show it whole, so something not shown may break it${t ? ` (shown only its lines about the claim, it said: ${t.reason})` : lookSkipped()}`);
    }
    // The measured every-item bridge (itemsbridge.ts): a look-only goal whose plan checked every item of the list for
    // its own word ("ago" for "points or ages shown"). Asked only after the whole-page goal judge, shown the whole goal
    // and the page, said it holds on a page too long to show whole, and the targeted look didn't hold (nor said it
    // fails): code measures every item again on the end page, and the AI is asked only whether showing that word is
    // what the clause asks of each item, on a fixed sample of the items, twice. Its holds passes the step labelled
    // judged; anything else leaves the NOT SURE as it was. It never replaces the goal judge: only the cut's doubt.
    let bridged = false;
    const tryBridge = async (clause: string): Promise<boolean> => {
      if (replayedOnly || o.signal?.aborted || !o.brain?.judge || measuredOnly) return false;
      const at = itemsBridgeEligible(o.goal, clause, steps, goalClaims(o.goal).length);
      if (at === undefined) return false;
      const bstep = steps[at]!;
      const bcheck = bstep.check;
      if (bcheck.kind !== "every_item") return false;
      const measuredEnd = await page.evaluate(itemsHold, itemsArgOf(bcheck)).catch(() => undefined);
      const title = mask(await page.title().catch(() => ""));
      const ask = bridgeAsk(mask(clause), bcheck, measuredEnd, title);
      if (!("claim" in ask) || !measuredEnd) return false;
      emit({ type: "working", n: bstep.n, words: "Asking an AI what the words every item shows mean for the goal", at: recording.at() });
      try {
        const outline = mask(ask.outline);
        const judgeInput: JudgeInput = { claim: mask(ask.claim), url: mask(page.url()), title, outline, goal: mask(o.goal) };
        const judge = o.brain.judge.bind(o.brain);
        // Asked twice from this one reading (judgetwice.ts); a holds must quote a sample item (judgedOutcome).
        const { out } = await judgedTwice(() => judge(judgeInput), (a) => judgedOutcome(a, outline, false, { typed: judgeTyped, own: goalQuotes(o.goal), claim: o.goal }));
        if (out.verdict !== "holds") return false;
        judgeLift ??= "the goal judge's holds on a page too long to show whole, with every item of its list measured by code";
        const said: StepResult = { ...bstep, verdict: "passed", judged: { by: "check", reason: mask(bridgeReason(bcheck, measuredEnd, out.reason)), image: false } };
        steps[at] = said;
        emit({ type: "stepEnd", step: said });
        bridged = true;
        return true;
      } catch {
        // No answer: the NOT SURE stands, as before.
        return false;
      }
    };
    if (!goalJudge && verifySaid && verifyWhy) {
      const last = steps.at(-1)!;
      const said = verifyWhy;
      if (o.brain?.judge && !measuredOnly) {
        emit({ type: "working", n: last.n, words: "Asking an AI whether what the goal asks to check holds on the page", at: recording.at() });
        await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
        const snap = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, judgeLook).catch(() => undefined);
        let verdict: JudgedOutcome = { verdict: "not_sure", reason: "the page couldn't be read for the AI judge" };
        let cut = false;
        if (snap) {
          const outline = snapText(snap);
          cut = outlineCut(outline, snap.hidden);
          const record = steps.map((s) => `Step ${s.n} "${s.title}": ${s.actions.filter((a) => !a.blocked).map((a) => `${a.label}${a.error ? " (didn't work)" : ""}`).join("; ") || "nothing done"}`);
          try {
            // Asked twice from this one reading when it decides (judgetwice.ts): only an agreed holds or fails counts.
            const judgeInput: JudgeInput = { claim: goalJudgeClaim(mask(o.goal)), url: snap.url, title: snap.title, outline, done: record.map(mask), ...(notes ? { notes } : {}) };
            const judge = o.brain.judge.bind(o.brain);
            const { out: agreed } = await judgedTwice(() => judge(judgeInput), (a) => judgedOutcome(a, outline, false, { typed: [], own: goalQuotes(o.goal), claim: o.goal }));
            verdict = agreed;
          } catch (error) {
            verdict = { verdict: "not_sure", reason: `the AI judge didn't answer: ${message(error)}` };
          }
        }
        // The judge alone wasn't sure, on a page too long to show whole: one targeted look, as above (a holds must quote the page).
        const looked = verdict.verdict === "not_sure" && cut && judgeOnlyUnsure(verdict.reason) && !needsWholePage(o.goal) ? await targetedLook(verifySaid) : undefined;
        goalJudge = looked?.verdict === "holds" ? { verdict: "holds", reason: mask(looked.reason) } : { verdict: verdict.verdict, reason: mask(verdict.reason) };
        if (looked?.verdict === "holds") {
          targetedHeld = true;
          passTargeted(`${said}, and ${TOO_LONG}`, looked);
        } else if (verdict.verdict === "fails") {
          const failed: StepResult = { ...last, verdict: "failed", reason: mask(`${said}, and an AI judge that looked at the page says it doesn't hold: ${verdict.reason}`), evidence: { expected: mask(o.goal), found: mask(verdict.reason) } };
          steps[steps.length - 1] = failed;
          emit({ type: "stepEnd", step: failed });
        } else if (verdict.verdict !== "holds") notSure(`${said}, and the AI judge couldn't confirm it: ${verdict.reason}${looked ? ` (shown only the page's lines about the claim, it said: ${looked.reason})` : ""}`);
        else if (cut) {
          // A "holds" on a page cut short: one more look on its lines about the claim. A page with words aimed
          // at the judge never gets one (claimSnippets): it is never passed on AI judgment.
          const t = await targetedLook(verifySaid);
          if (t?.verdict === "holds") passTargeted(TOO_LONG, t);
          else if (t?.verdict === "fails" || !(await tryBridge(verifySaid))) notSure(`${said}; the AI judge says it holds, but the page was too long to show it whole, so something not shown may break it${t ? ` (shown only its lines about the claim, it said: ${t.reason})` : lookSkipped()}`);
        } else judgeLift ??= "the goal judge's holds of a claim no step measured";
      } else if (cardHeld) {
        // No judge, and the goal card's outcome measured the claim on the end page: a measured pass.
        const measured: StepResult = { ...last, reason: mask(cardMeasured(cardHeld)) };
        steps[steps.length - 1] = measured;
        emit({ type: "stepEnd", step: measured });
      } else notSure(`${said}, and no AI judge was there to look at the page`);
    } else if (goalJudge && goalJudge.verdict !== "holds" && verifySaid && verifyWhy && !(writeProof?.status === "held" && writeProof.strength === "strong")) {
      // The goal judge looked earlier (a goal that changes something) and couldn't confirm it: its doubt is no
      // "holds", so the claim no step measured stays unmeasured, as with no judge. A strong fresh-load proof is a measure.
      notSure(`${verifyWhy}, and the AI judge couldn't confirm it: ${goalJudge.reason}`);
    }
    // Action coverage at the end: the goal asks to do something ("press \"Load forecast\"", "buy it"), and every
    // step that did it (clauseDone, from the goal's words and the browser's record) passed on a check that
    // already held before that step, with nothing measured after it: the value was there before the action
    // (on the start page, or an old "Order confirmed"), so nothing shows the action did anything. NOT SURE in
    // every mode, whatever an AI judge says of the page (it sees the page, never what the press did). A strong
    // fresh-load proof of the change is that measure.
    const owedAtEnd = !o.signal?.aborted && steps.length > 0 && steps.every((s) => s.verdict === "passed") && !(writeProof?.status === "held" && writeProof.strength === "strong") && !(writeProof?.pageOnly?.seen && !writeProof.pageOnly.static) ? goalDoings(o.goal) : [];
    // The engine's every-item measure of the goal's claim (everyItem, quantify.ts) is a measure after the action
    // when it was measured NOT holding as that step began (everyAt) and holding at the end: the step's own check
    // held before, but the claim about every item didn't, so the action is shown to have changed the page.
    const everyShown = steps.some((s) => s.everyItem !== undefined);
    const heldEarly = (s: StepResult, k: number) => Boolean(s.weak && /already held before the (?:step|test)\b/.test(s.weak)) && !(everyShown && everyAt[k] === false);
    const unshown = owedAtEnd.find((c) => {
      const by = steps.flatMap((_, k) => (clauseDone(c, kept[k]?.actions ?? []) ? [k] : []));
      return by.length > 0 && by.every((k) => heldEarly(steps[k]!, k)) && steps.slice(by.at(-1)! + 1).every((s) => s.weak || ADDRESS_ONLY_KINDS.has(s.check.kind));
    });
    if (unshown) {
      const k = steps.map((s, j) => (heldEarly(s, j) && clauseDone(unshown, kept[j]?.actions ?? []) ? j : -1)).reduce((a, b) => Math.max(a, b), 0);
      notSure(`the goal asks to "${clip(unshown, 60)}", and the check of the step that did it (${expected(steps[k]!.check)}) already held before that step, so nothing measured shows it did anything${goalJudge?.verdict === "holds" ? "; an AI judge says the page holds, but it sees the page, not what the action did" : ""}`);
    }
    // A step on the way did nothing on a check that held before it while a goal clause was still undone: when no
    // step of the whole run carried that clause out either, the run never did what the goal asks. NOT SURE.
    const stillOwed = owedLater.length && !o.signal?.aborted && steps.length > 0 && steps.every((s) => s.verdict === "passed") ? doingLeft(o.goal, kept.flatMap((k) => k.actions ?? [])) : [];
    if (stillOwed.length) notSure(`nothing was done in step ${owedLater[0]!.n}, and its check (${expected(owedLater[0]!.check)}) already held before it, so it proves nothing: the goal asks to "${clip(stillOwed[0]!, 60)}", and no step of the run did that`);
    // A claim no step's check measured, passed only on the goal judge's "holds": never shown as a measured
    // pass. The last step says it was judged by AI, so the run's summary counts it as judged.
    const judgedLast = steps.at(-1);
    // A bridged step (tryBridge) already says what the AI judged and what code measured: the last step isn't relabelled.
    if (verifySaid && goalJudge?.verdict === "holds" && judgedLast && !judgedLast.judged && !bridged && steps.every((s) => s.verdict === "passed") && !cardHeld) {
      const said: StepResult = { ...judgedLast, judged: { by: "check", reason: mask(`no step's check measured what the goal asks to check ("${clip(verifySaid, 80)}"); an AI judge looked at where the test ended and says it holds: ${goalJudge.reason}`), image: false } };
      steps[steps.length - 1] = said;
      emit({ type: "stepEnd", step: said });
    }
    // An amount of money the goal names ("check the Pro plan costs £20") that the end page shows nowhere, by
    // value, in a run passed on an AI's word: the judge's "holds" can't stand against the page, measured. NOT SURE.
    if (!o.signal?.aborted && steps.length > 0 && steps.every((s) => s.verdict === "passed") && (goalJudge?.verdict === "holds" || steps.some((s) => s.judged))) {
      const text = await page.evaluate(() => document.body?.innerText ?? "").catch(() => undefined);
      const gone = text === undefined ? undefined : goalAmountMissing(o.goal, text);
      if (gone) notSure(`the goal names ${gone}, and the page where the test ended shows that amount nowhere: an AI judge's word can't pass it`);
    }
    // The last step only looked at the goal's claim, did nothing and ended NOT SURE (stuck because the page says
    // otherwise, or its check proved nothing): the goal judge looks at the end page once, and only its "fails"
    // counts, as the goal's FAIL with its evidence. Its "holds" or doubt leaves the step NOT SURE: never a pass.
    const lookUnsure = !goalJudge && !replayedOnly && !o.signal?.aborted && o.brain?.judge && !measuredOnly && steps.length === plan.length ? unsureLookOnClaim(o.goal, steps) : undefined;
    if (lookUnsure && o.brain?.judge) {
      const last = steps[lookUnsure.k]!;
      emit({ type: "working", n: last.n, words: "Asking an AI whether the page shows what the goal asks to check", at: recording.at() });
      await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
      const snap = await observe(page, mask, undefined, PLAN_SNAPSHOT_CHARS, judgeLook).catch(() => undefined);
      if (snap) {
        const outline = snapText(snap);
        const record = steps.map((s) => `Step ${s.n} "${s.title}": ${s.actions.filter((a) => !a.blocked).map((a) => `${a.label}${a.error ? " (didn't work)" : ""}`).join("; ") || "nothing done"}`);
        let verdict: JudgedOutcome;
        try {
          // Asked twice from this one reading when it decides (judgetwice.ts): only an agreed holds or fails counts.
          const judgeInput: JudgeInput = { claim: goalJudgeClaim(mask(o.goal)), url: snap.url, title: snap.title, outline, done: record.map(mask), ...(notes ? { notes } : {}) };
          const judge = o.brain.judge.bind(o.brain);
          const { answer, out: agreed } = await judgedTwice(() => judge(judgeInput), (a) => judgedOutcome(a, outline, false, { typed: [], own: goalQuotes(o.goal), claim: o.goal }));
          verdict = agreed;
          // A step that pressed on the way: its "fails" counts only quoting the page's own words.
          if (verdict.verdict === "fails" && lookUnsure.quoteNeeded) {
            const quote = failPageQuote(answer, outline, []);
            if (quote) verdict = { ...verdict, reason: `${verdict.reason} (the page says "${clip(quote, 80)}")` };
            else verdict = { verdict: "not_sure", reason: `the AI judge said it doesn't hold, quoting nothing the page says: ${verdict.reason}` };
          }
        } catch (error) {
          verdict = { verdict: "not_sure", reason: `the AI judge didn't answer: ${message(error)}` };
        }
        goalJudge = { verdict: verdict.verdict, reason: mask(verdict.reason) };
        if (verdict.verdict === "fails") {
          const lead = lookUnsure.quoteNeeded ? `every action of this step worked on the way to what the goal asks to check ("${clip(lookUnsure.claim, 80)}")` : `this step only looks at what the goal asks to check ("${clip(lookUnsure.claim, 80)}")`;
          const failed: StepResult = { ...last, verdict: "failed", reason: mask(`${lead}, and ${last.reason ? sawWhy(last.reason) : "it ended not sure"}; an AI judge that looked at the page says it doesn't hold: ${verdict.reason}`), evidence: { expected: mask(lookUnsure.claim), found: mask(verdict.reason) } };
          steps[lookUnsure.k] = failed;
          emit({ type: "stepEnd", step: failed });
        }
      }
    }
    // Every step passed only on where it ended (an address, a title, no check): the run shows only that a
    // page was reached, so reaching it is measured ("reached is measured"), on the page it ENDED on: not
    // back where it began, not missing, not a server error, not a sign-in wall, not still loading, not a
    // page naming a sibling of what was pressed. Even then a PASS only when the goal named nothing to check
    // on that page: otherwise what it asks wasn't measured, so NOT SURE. Never a pass otherwise. A pass that
    // stands is its own kind ("reached"), unless the goal card measured it (reachVerdict): what the goal asks
    // to check there, or, for a goal that asks only to be on that page, a reach found by a heading naming it:
    // then "measured", as a heading check of the same page.
    if (!o.signal?.aborted && reachOnly(steps, { proofHeld: writeProof?.status === "held" }) && goalJudge?.verdict === "holds") judgeLift ??= "the goal judge's holds where every step passed only on where it ended";
    // The reach guards (a bounce back, a server error or refusal, an error or loading page, a sign-in wall, a
    // sibling's page) run whatever an AI judge or a goal card said: each is measured on the page itself, and a
    // judge's "holds" or a card's outcome matched on the title can't stand against it. Only the "nothing on it
    // was checked" rule is left to the judge's look.
    const judgeHeldReach = goalJudge?.verdict === "holds";
    if (!o.signal?.aborted && reachOnly(steps, { proofHeld: writeProof?.status === "held" })) {
      const read = () => endPageFacts(page);
      let facts = await read();
      // A page still saying only that it is loading is given a bounded wait to finish first.
      for (let t = Date.now(); facts && facts.mainLines.length && (facts.mainLines.every(onlyLoading) || loadingShell(facts.mainLines, facts)) && Date.now() - t < REACH_LOADING_WAIT_MS; ) {
        await page.waitForTimeout(500);
        facts = await read();
      }
      const missing = facts ? (errorPageNow(page) ?? (await brokenLanding(page, startedOn))) : undefined;
      const pressed = steps.flatMap((s) => s.actions.filter((a) => !a.error && !a.blocked).map((a) => (/"([^"]{1,80})"|'([^']{1,80})'/.exec(a.label) ?? [])[1] ?? (/"([^"]{1,80})"|'([^']{1,80})'/.exec(a.label) ?? [])[2] ?? "")).filter(Boolean).slice(-3);
      // The landing document's own status only (not a single-page app's earlier load).
      const status = facts && facts.doc.replace(/#.*$/, "") === page.url().replace(/#.*$/, "") ? facts.status : undefined;
      const siblings = pressSiblings.length ? [...new Set(pressSiblings.slice(-3).flat())] : undefined;
      const contra = facts ? reachContradicts({ title: facts.title, heading: facts.heading, pressed, goal: o.goal, ...(siblings ? { siblings } : {}) }) : undefined;
      const wallFacts = facts ? await wallFactsOn(page) : undefined;
      const wall = Boolean(wallFacts) && signInWall(wallFacts!, o.goal);
      const endSig = facts ? await pageSig(page) : undefined;
      /** The goal asks to go back, and the run's last action that worked was the browser's back. */
      const lastDone = steps.flatMap((s) => s.actions).filter((a) => !a.error && !a.blocked).at(-1);
      const wentBack = GOES_BACK.test(o.goal) && kept.flatMap((k) => k.actions ?? []).at(-1)?.type === "back" && Boolean(lastDone);
      // The end address's #fragment points to a shown section the goal names, and a judge or a measured card hold
      // backs it: a jump there is no bounce back (reachProblem's `anchored`, anchorJump).
      const anchor = facts ? await page.evaluate(anchorFacts, ANCHOR_ARG).catch(() => undefined) : undefined;
      const anchored = anchorJump({ anchor, pressed, goal: o.goal, backed: judgeHeldReach || Boolean(cardHeld) });
      // A measured card hold of what the page shows (both readings, not on the start page, not a same-document jump)
      // is the "something checked" a goal that asks to check needs.
      const decided = reachVerdict(
        facts
          ? { start: addressOf(startedOn), end: addressOf(page.url()), title: facts.title, heading: facts.heading, headings: facts.headings, text: facts.text, mainLines: facts.mainLines, ...(status ? { status } : {}), ...(missing ? { missing } : {}), ...(wentBack ? { wentBack } : {}), ...(startSig ? { startSig } : {}), ...(endSig ? { endSig } : {}), busy: facts.busy, controls: facts.controls, ...(anchored ? { anchored } : {}), ...(wall ? { wall: { password: wallFacts!.password } } : {}), ...(contra ? { contra } : {}), pressed }
          : undefined,
        { has: Boolean(o.goalCard), ...(cardGate ? { status: cardGate.status } : {}), ...(cardHeld ? { held: cardHeld } : {}), byName: cardGate?.status === "held" && Boolean(cardGate.byName), checksPage: Boolean(o.goalCard) && cardChecksPage(o.goalCard!) },
        o.goal,
        { holds: judgeHeldReach },
        o.guide ? { guide: true } : {},
      );
      if (decided.verdict === "not_sure") {
        const why = decided.why;
        const last = steps.at(-1)!;
        const checked = steps.map((s) => (s.check.kind === "none" ? "no check" : expected(s.check))).join(", ");
        // A sign-in wall with no account to sign in as: the run had no account, the site isn't at fault (BLOCKED, as when the actor stops at one).
        const blocked = Boolean(decided.wall) && !o.secrets && !o.storageState;
        if (blocked) signInCode ??= "AUTH_ACCOUNT_NEEDED";
        const said: StepResult = blocked
          ? { ...last, verdict: "blocked", blockedGroup: "credentials", reason: mask(`every step passed only on where the test ended (${checked}), and ${why}: ${accountNeeded(["email", "password"], o.url).replace("this step signs in", "this page needs a signed-in account")}`) }
          : { ...last, verdict: "not_sure", reason: mask(`every step passed only on where the test ended (${checked}), and reaching it isn't shown: ${why}`) };
        steps[steps.length - 1] = said;
        emit({ type: "stepEnd", step: said });
        // Only naming the end page fell short (reachVerdict `end`), on a guide: its steps walked, its end unconfirmed.
        if (o.guide && decided.end && !blocked && guideOnlyLooks(o.goal, o.goalCard)) endLowered = { step: said, why };
      } else if (decided.verdict === "measured") {
        // No judge, and the goal card's outcome measured the end page: what the goal asks to check there, or, for a
        // goal that asks only to be on that page, the page itself by a heading naming it. A measured pass.
        const measured: StepResult = { ...steps.at(-1)!, reason: mask(decided.reason) };
        steps[steps.length - 1] = measured;
        emit({ type: "stepEnd", step: measured });
      } else if (decided.verdict === "reached") reached = decided.reached;
    } else if (!o.signal?.aborted && steps.length > 0 && steps.every((s) => s.verdict === "passed") && reachGoalPlaces(o.goal, o.goalCard).length > 0) {
      // A reach goal whose plan checked what the page shows (a heading named as the place, its text): the same
      // reach guards run on the end page as for an address plan, so the same page gets the same verdict whichever
      // check the planner chose. A heading of the right name over "Something went wrong", a server error, or back on
      // the page it began on showing what it showed then, is no reach. Only ever NOT SURE, never a pass.
      const problem = await reachProblemOn(page, { start: startedOn, addr: addressOf, ...(startSig ? { startSig } : {}), goal: o.goal, bounceNeedsSig: true, wentBack: GOES_BACK.test(o.goal) && kept.flatMap((k) => k.actions ?? []).at(-1)?.type === "back" });
      // A guide's end page, whatever check the planner chose: the page's own by its main heading (guideEndUnnamed).
      const fact = !problem && o.guide ? guideFactUnread(o.goal) : undefined;
      const guideEnd = !problem && !fact && o.guide ? guideEndUnnamed(o.goal, (await endPageFacts(page))?.heading ?? "") : undefined;
      const why = problem ?? fact ?? guideEnd;
      const said = why ? notSure(`every step passed (${steps.map((s) => (s.check.kind === "none" ? "no check" : expected(s.check))).join(", ")}), but reaching the page the goal asks for isn't shown: ${why}`) : undefined;
      // Only the guide's end page unnamed by its main heading: its steps walked, its end unconfirmed.
      if (said && guideEnd && why === guideEnd && guideOnlyLooks(o.goal, o.goalCard)) endLowered = { step: said, why: guideEnd };
    }
    // A FACT question whose last step's check shows nothing about the site (saysNothingOfSite: it said the question back,
    // or the tester wrote it), passed or NOT SURE, on a page that reads as an error page ("Something went wrong", a
    // server error, a missing page): the site failed to show the answer. FAIL, as a check of the page's own would.
    const last = steps.at(-1);
    if (question?.kind === "fact" && !o.signal?.aborted && !stopped && last && (last.verdict === "passed" || last.verdict === "not_sure") && steps.slice(0, -1).every((s) => s.verdict === "passed") && saysNothingOfSite(last.check, question)) {
      const broken = await errorPageSays(page, { start: startedOn, goal: o.goal });
      if (broken) {
        const said: StepResult = { ...last, verdict: "failed", reason: mask(`the page it reached is an error page: it says "${clip(broken, 80)}"`), evidence: { expected: mask(`the page the question's answer is on (${expected(last.check)})`), found: mask(`an error page: ${clip(broken, 80)}`) } };
        steps[steps.length - 1] = said;
        emit({ type: "stepEnd", step: said });
      }
    }
    // A last step whose check didn't hold on a sign-in wall the goal never asked to get past (the Docs link
    // opens "Sign in to continue"), with no account to sign in as: the run had no account, so what the step
    // checks couldn't be reached; the site isn't shown at fault. BLOCKED, as at any sign-in wall, never FAIL.
    // Not where the run was told how its saved session went missing (signInHint): its own words say what to do.
    const lastStep = steps.at(-1);
    if (!o.signal?.aborted && !o.secrets && !o.storageState && !o.signInHint && lastStep?.verdict === "failed" && steps.slice(0, -1).every((s) => s.verdict === "passed") && /^the check didn't hold\b/.test(lastStep.reason ?? "")) {
      const wf = await wallFactsOn(page);
      if (wf && signInWall(wf, o.goal)) {
        signInCode ??= "AUTH_ACCOUNT_NEEDED";
        const said: StepResult = { ...lastStep, verdict: "blocked", blockedGroup: "credentials", reason: mask(`${lastStep.reason}, on a page that asks to sign in (it shows ${wf.password ? "a password box" : "a sign-in form"}), and the goal doesn't sign in: ${accountNeeded(["email", "password"], o.url).replace("this step signs in", "this page needs a signed-in account")}`) };
        steps[steps.length - 1] = said;
        emit({ type: "stepEnd", step: said });
      }
    }
    typedAll = typedInRun.map((t) => t.value);
    // A step's check that held before it is the step's to show only when it held before the run's first action
    // too, or the step's own words ask to change it: one an earlier step of this run made hold was measured there.
    const heldFromStart = (st: StepResult) => {
      const k = steps.indexOf(st);
      return k < 0 || atStart[k] !== false || goalAsks(`${st.title}. ${st.intent}`).changes || Boolean(plan[k]?.also?.length);
    };
    // The gate: a pass that rests on an AI judge's "holds" (judgeLift, or a judged check) stands only beside a
    // measure; on a check that held before its step, a dead action, an echo or a named value the page lacks, NOT SURE.
    // It runs on the steps as the judge passed them, before a goal card's held outcome may relabel a judged step
    // as measured: a card can't take away the judge's word the pass rests on before the gate has weighed it.
    if (!o.signal?.aborted && steps.length && steps.every((s) => s.verdict === "passed") && (judgeLift || steps.some((s) => s.judged))) {
      const blocked = judgeLiftBlocked(steps, { proof: writeProof, goal: o.goal, endText: await deepTextWithFrames(page, sameSite).catch(() => undefined), typed: typedInRun.map((t) => t.value), goalLevel: Boolean(judgeLift), changes: goalAsks(doingPart(o.goal)).changes, unchanged: (s) => unchangedAt.has((s as StepResult).n) && heldFromStart(s as StepResult) });
      if (blocked) notSure(`only an AI judge's word passes this, and ${blocked}: a judge can lower a verdict, never stand in for a measure`);
    }
    // The goal card's final gate: every step passed, and the end page plainly contradicts the outcome the card
    // names (another value, another item's page, a value never filled in, or it held before the run's actions
    // changed anything): NOT SURE, never a pass. What the card can't find or read is unmeasured: nothing changes.
    // Where it held and was measured, a last step passed on an AI judge's word is measured by it instead.
    if (cardGate && !o.signal?.aborted && steps.length > 0 && steps.every((s) => s.verdict === "passed")) {
      const last = steps.at(-1)!;
      const translated = translatedOnly(cardGate, steps.some((s) => Boolean(s.judged) || s.check.kind === "judged"));
      if (cardGate.status === "not_held") {
        const said = notSure(cardNotHeld(cardGate.why));
        // A guide whose goal only looks (it asks nothing made, changed or kept, and its card names no action): the end
        // page not showing the card's outcome is its end unconfirmed. A goal that changes something is never walked so:
        // its outcome not holding may be the change not made.
        if (o.guide && guideOnlyLooks(o.goal, o.goalCard)) endLowered = { step: said, why: cardGate.why };
      }
      else if (translated) notSure(translated);
      else if (cardHeld && last.judged) {
        const { judged: _judged, ...rest } = last;
        const measured: StepResult = { ...rest, reason: mask(`${cardMeasured(cardHeld)} (an AI judge also said it holds: ${clip(last.judged.reason, 120)})`) };
        steps[steps.length - 1] = measured;
        emit({ type: "stepEnd", step: measured });
      }
    }
    // A FACT question's answer (answer.ts answerGate): every step passed, so the page that answers it is still open.
    // The AI points at the numbered pieces of a fresh view that hold the item and its values; code reads and proves each
    // on this page and writes the answer, or the run is NOT SURE. A replay proves the saved parts again with no AI.
    // Signed out only, the answer may press the page's Monthly/Yearly switch once to read the other price. Only ever
    // lowers a verdict, never raises one.
    if (question?.kind === "fact" && !o.signal?.aborted && !stopped && steps.length > 0 && steps.every((s) => s.verdict === "passed")) {
      emit({ type: "working", n: steps.at(-1)!.n, words: replay && o.saved?.answer ? "Checking the saved answer is still on the page" : "Reading the answer off the page", at: recording.at() });
      const frames = [page, ...page.frames().filter((f) => f !== page.mainFrame() && sameSite(ownerAddress(f))).slice(0, ANSWER_FRAMES)];
      const answerOf = o.brain?.answer?.bind(o.brain);
      const got = await answerGate(question, {
        mask,
        text: mask(await deepTextWithFrames(page, sameSite).catch(() => "")),
        frames,
        goal: o.goal,
        typed: typedInRun.map((t) => t.value),
        judged: Boolean(judgeLift) || steps.some((s) => Boolean(s.judged) || s.check.kind === "judged"),
        url: addressOf(page.url()),
        title: await page.title().catch(() => ""),
        replay,
        ...(o.saved?.answer ? { saved: o.saved.answer } : {}),
        ...(answerOf ? { ask: answerOf } : {}),
        ...(notes ? { notes } : {}),
        look: async () => {
          const view = await observe(page, mask, undefined, ANSWER_VIEW_CHARS, { onSite: sameSite, pluck: true, about: answerAbout(question) }).catch(() => undefined);
          return view?.pieces ? { text: view.text, refs: view.refs, pieces: view.pieces, ...(view.itemsCut ? { itemsCut: view.itemsCut } : {}) } : undefined;
        },
        ...(!o.storageState && !o.secrets
          ? {
              press: (period: Period, name?: string) => pressPeriod(page, period, { sameSite, ...(name ? { name } : {}), onPress: (pressing) => emit({ type: "working", n: steps.at(-1)!.n, words: mask(`Pressing "${pressing}" to read the ${PERIOD_ADJ[period]} price`), at: recording.at() }) }),
              reread: async () => mask(await deepTextWithFrames(page, sameSite).catch(() => "")),
            }
          : {}),
      });
      if ("miss" in got) {
        answerMiss = mask(got.miss);
        notSure(got.says);
      } else proven = got;
    }
    // A find's item (found.ts): code reads the end page's own title, address and owner, and the list it was opened
    // from. A named owner the page doesn't give, or a "latest" no sort or date proves, is NOT SURE, saying which.
    // Only ever lowers a verdict, never raises one.
    if (itemAsk && !o.signal?.aborted && !stopped && steps.length > 0 && steps.every((s) => s.verdict === "passed")) {
      emit({ type: "working", n: steps.at(-1)!.n, words: "Reading what it found off the page", at: recording.at() });
      const got = foundOf(itemAsk, { ...(await readItem(page)), url: addressOf(page.url()) }, listReads);
      if (got.unsure) notSure(got.unsure);
      else if (got.found) found = { ...got.found, text: mask(got.found.text), title: mask(got.found.title), ...(got.found.owner ? { owner: mask(got.found.owner) } : {}) };
    }
    // The page the run ended on answered "too many requests" (HTTP 429, or the 419 some sites send for it): the
    // site refused this visit, so a step that ended NOT SURE or FAIL there measured the refusal, not the page.
    // BLOCKED, saying so (try again later). Only the last step, only on the landing document's own status.
    const badAt = steps.findIndex((s) => s.verdict !== "passed");
    const endBad = badAt >= 0 ? steps[badAt] : undefined;
    const endStatus = () =>
      page
        .evaluate(() => {
          const nav = performance.getEntriesByType("navigation")[0] as (PerformanceEntry & { responseStatus?: number }) | undefined;
          const status = nav && nav.name.replace(/#.*$/, "") === location.href.replace(/#.*$/, "") ? (nav.responseStatus ?? 0) : 0;
          // 419 is also a form's expired session ("Page Expired", a CSRF token): that is the site's own answer, not a limit.
          return status === 419 && /\b(?:page expired|session (?:has )?expired|csrf|token mismatch)\b/i.test(document.body?.innerText ?? "") ? 0 : status;
        })
        .catch(() => 0);
    /** A 403 on a page this run's own press opened is the site refusing that route (declined.ts), not an answer about it. */
    const routeRefused = (status: number) => RATE_LIMITED.has(status) || (REFUSED_STATUS.has(status) && refusedDocs.has(withoutHash(page.url())));
    if (!o.signal?.aborted && endBad && (endBad.verdict === "not_sure" || endBad.verdict === "failed") && steps.slice(badAt + 1).every((s) => s.verdict === "skipped")) {
      const limited = await endStatus();
      if (routeRefused(limited)) {
        const why = RATE_LIMITED.has(limited) ? `the site refused this visit: the page answered ${refusedWords(limited)}, so what the step checks couldn't be seen; try again later` : `the site refused this route: the page the run's own press opened answered ${refusedWords(limited)}, and no other way to the same content was taken, so what the step checks couldn't be seen`;
        const said: StepResult = { ...endBad, verdict: "blocked", blockedGroup: "bot_wall", reason: mask(`${why} (${endBad.reason ?? "it didn't pass"})`) };
        steps[badAt] = said;
        emit({ type: "stepEnd", step: said });
      }
    } else if (!o.signal?.aborted && steps.length && steps.every((s) => s.verdict === "passed") && refusedDocs.size) {
      // Every step passed, but the run ended on a page the site refused (its own press opened it): what the
      // checks read there is the refusal page, not the content. BLOCKED, never a pass.
      const limited = await endStatus();
      if (refusedDocs.has(withoutHash(page.url())) && REFUSED_STATUS.has(limited)) {
        const last = steps.at(-1)!;
        const said: StepResult = { ...last, verdict: "blocked", blockedGroup: "bot_wall", reason: mask(`the site refused the page the test ended on (it answered ${refusedWords(limited)}), so its checks read the refusal, not the content`) };
        steps[steps.length - 1] = said;
        emit({ type: "stepEnd", step: said });
      }
    }
    writes.stop();
    // The bench only (CM_END_TEXT names a file): the final page's text, every frame and open shadow root,
    // so a score can check the page's own success line, not only the verdict. Never in a normal run.
    if (process.env.CM_END_TEXT) await writeEndText(page, process.env.CM_END_TEXT, secretsOnly(mask)).catch(() => {});
    // A replay of a saved test whose plan never saves what its goal asks to add (saved under older
    // rules, before the goal judge): it passed no judge when it was saved, so its checks alone can't pass it now.
    if (allPassed && replayedOnly && o.saved && stale?.dropsSave && !o.signal?.aborted) {
      const last = steps.at(-1)!;
      const said: StepResult = { ...last, verdict: "not_sure", reason: mask(`the goal asks for something to be added or saved, and no saved step fills it in and saves it, so its checks can't show it was done; ${o.brain || o.noHeal ? staleSays : "this saved test was recorded under older rules, and an AI is needed to plan it again (run it with --ai)"}`) };
      steps[steps.length - 1] = said;
      emit({ type: "stepEnd", step: said });
    }
    // A sign-in that passed: its session is kept for the tests after it (never printed, owner-only).
    if (o.saveStateTo && steps.length && steps.every((s) => s.verdict === "passed")) await recording.saveState(o.saveStateTo);
    // A test that passed and didn't sign out hands its session back: a rotated token is kept.
    else if (o.writeBackTo && o.storageState && steps.length && steps.every((s) => s.verdict === "passed") && !plan.some((s) => SIGNS_OUT.test(`${s.title} ${s.intent}`))) await recording.saveState(o.writeBackTo).catch(() => {});
   }
  } finally {
    appLog?.stop();
    refusals?.stop();
    // The video is only written once the browser's context closes: whatever happened above.
    video = rec ? await rec.finish() : undefined;
    await desk?.close();
    if (!o.browser) await browser.close().catch(() => {});
  }
  // A password the goal says wasn't given, guessed once: whatever the steps said, the goal's aim wasn't reached.
  if (steps.length && steps.every((s) => s.verdict === "passed") && guessCantPass(o.goal, o.vars ?? {})) {
    const last = steps[steps.length - 1]!;
    steps[steps.length - 1] = { ...last, verdict: "failed", reason: "the goal says its password wasn't given, and the one guess allowed didn't get past it: what the goal asks for wasn't reached" };
  }
  // A step that passed on a check naming the chosen value, not the dropdown its words name: it didn't measure
  // that control (another dropdown showing the value passes it), so it is never a pass, nor saved as one.
  for (const [k, st] of steps.entries()) {
    const control = st.verdict === "passed" && st.check ? stepDropdown(st, o.goal, [...dropdownNames]) : undefined;
    const v = control ? stepValueCheck({ title: st.title, intent: st.intent, check: st.check! }, control, o.goal) : undefined;
    if (control && v) steps[k] = { ...st, verdict: "not_sure", reason: mask(`its check named "${v.value}", not the "${control}" dropdown the step names, so it didn't measure that control`) };
  }
  // Checks a person kept or edited (viewedit.ts): an outcome of the goal that no measured line holds word for
  // word is NOT CHECKED, so the run ends at most NOT SURE (capVerdict only ever lowers a PASS). Measured only, a
  // PASS that rests on a person's judged line is NOT SURE too. A run given no card (a suite, the app) caps against
  // the saved test's or the goal's own read by code (capCard), never none.
  const personChecks = planEdited || o.saved?.checksBy === "person";
  if (personChecks && steps.length && steps.every((s) => s.verdict === "passed")) {
    const lines = planUsed.length ? planUsed : steps;
    const capped = capVerdict("pass", { notChecked: notChecked(capCard(o.goal, o.url, o.goalCard, o.saved), lines).length, personJudged: lines.filter((s) => s.check.kind === "judged").length, measuredOnly });
    if (capped.verdict !== "pass") {
      const last = steps[steps.length - 1]!;
      steps[steps.length - 1] = { ...last, verdict: "not_sure", reason: mask(`${capped.why}, so it can't pass on these checks; add a measured line that holds the goal's words, or run with the goal's own plan`) };
    }
  }
  // A HOW-TO question's answer is the route the browser took (answer.ts routeOf), every step measured; a step that
  // doesn't show it got there is no route, NOT SURE. And a question is never a PASS without a proven answer.
  if (question && steps.length && steps.every((s) => s.verdict === "passed")) {
    const lower = (why: string) => {
      const last = steps[steps.length - 1]!;
      steps[steps.length - 1] = { ...last, verdict: "not_sure", reason: mask(why) };
    };
    if (question.kind === "howto") {
      const r = routeOf(steps, question);
      if (r.why !== undefined) {
        answerMiss = mask(`Couldn't show the way: ${r.why}`);
        lower(answerMiss);
      } else {
        const answer = howtoAnswer(r.route.map(mask), mask(r.see), endUrl ?? addressOf(o.url));
        const same = replay && o.saved?.answer?.text === answer.text;
        proven = { answer: same ? { ...answer, checkedAgain: true } : answer, fresh: !same };
      }
    } else if (!proven) {
      answerMiss ??= "no answer was proven on the page";
      lower(answerMiss);
    }
  }
  // A guide that asks for a fact (guideFactUnread) is proven only by an answer read off the page (answer.ts), never by
  // any page reached, check held or route shown, whatever the plan's shape: with no fact read, any pass is NOT SURE.
  const factUnread = o.guide && proven?.answer.kind !== "fact" && guideFactUnread(o.goal) ? "the guide asks for a fact, and no answer to it was read" : undefined;
  if (factUnread && steps.length && steps.every((s) => s.verdict === "passed")) {
    const last = steps[steps.length - 1]!;
    steps[steps.length - 1] = { ...last, verdict: "not_sure", reason: mask(factUnread) };
    answerMiss ??= factUnread;
  }
  // A judged step the judge was unsure about that the run went on past: a later step's FAIL is the verdict.
  const first = steps.find((s) => foundOnWay.has(s)) ?? steps.find((s) => s.verdict !== "passed" && !wentOn.has(s)) ?? steps.find((s) => s.verdict !== "passed");
  const verdict: TestVerdict = !first ? (factUnread ? "not_sure" : "pass") : first.verdict === "failed" ? "fail" : first.verdict === "blocked" ? "blocked" : "not_sure";
  // The kind of evidence the PASS rests on, from what decided it, never from the planner's check kinds:
  // "reached" (only a page reached, said so), "judged" (an AI judge's "holds" is what passed a step, or
  // the goal judge's "holds" stood in for a check that held before its step), else "measured".
  const strongProof = writeProof?.status === "held" && writeProof.strength === "strong";
  const cardMeasuredIt = cardStandsIn;
  const judgeDecided = ((goalJudge?.verdict === "holds" && steps.some((s) => s.verdict === "passed" && s.weak)) || Boolean(judgeLift)) && !strongProof && !cardMeasuredIt;
  // "measured" only when something measured shows the outcome: never when every check that measured the
  // page found only a label ("Price:") or, on a run that wrote something, a value it typed itself that no
  // fresh load showed kept (a search's own query on its results page is not a write).
  // A goal card outcome measured on the end page is what shows the outcome (outcome.ts): not a thin measure.
  const thin = verdict === "pass" ? thinMeasure(steps, { typed: writeProof ? typedAll : [], kept: writeProof?.status === "held" }) : undefined;
  // A question's proven answer was measured on the end page by code (its quotes, values, block and period), or its
  // route by every step's measured check: measured, whatever its steps' own checks were (held at start, a page reached).
  const answered = verdict === "pass" && proven ? proven : undefined;
  const passKind: TestResult["passKind"] = verdict !== "pass" ? undefined : answered ? "measured" : steps.some((s) => s.verdict === "passed" && s.judged) || judgeDecided ? "judged" : reached && !cardMeasuredIt && steps.every((s) => s.verdict === "passed" && ADDRESS_ONLY_KINDS.has(s.check.kind)) ? "reached" : thin && !cardMeasuredIt ? "weak" : "measured";
  // A guide's end unconfirmed, and nothing else short (TestResult.endUnconfirmed): a reach-only pass whose page the goal
  // named nothing to check on, or a NOT SURE said only by the end page's check, its step still the last as it was said,
  // every step before it passed. Never for a run that stopped, met a wall, was cut off, or asks a fact it didn't read.
  // A goal that changes something is never walked (guideOnlyLooks): its steps may hold by address on a form that never saved.
  const endOnly = o.guide && guideOnlyLooks(o.goal, o.goalCard) && !stopped && !walled && !factUnread && !o.signal?.aborted && steps.length > 0;
  const endUnconfirmed = !endOnly
    ? undefined
    : passKind === "reached" && reached === REACHED_NOTHING_NAMED
    ? reached
    : verdict === "not_sure" && endLowered && steps.at(-1) === endLowered.step && steps.slice(0, -1).every((s) => s.verdict === "passed")
    ? mask(endLowered.why)
    : undefined;
  const result: TestResult = {
    goal: mask(o.goal),
    url: mask(o.url),
    verdict,
    steps,
    passed: steps.filter((s) => s.verdict === "passed").length,
    ms: Date.now() - begun,
    startedAt: new Date(begun).toISOString(),
    ...(video ? { video } : {}),
    ...(video && signInVideo ? { signInVideo } : {}),
    ...(video && (signedInAs || typedCovered || typedMasked) ? { videoNote: videoNote({ signedIn: Boolean(signedInAs), signInVideo: Boolean(signInVideo), masked: typedMasked, carded: typedCovered }) } : {}),
    actions,
    ...(replay ? { replay: true } : {}),
    ...(stopped ? { stopped } : {}),
    friction: friction.all,
    ...(walled ? { botWall: walled } : {}),
    ...(endUrl ? { endUrl } : {}),
    ...(urls.length ? { urls } : {}),
    ...(startWarning ? { startWarning } : {}),
    ...(pageNotes.length ? { pageNotes } : {}),
    ...(goalDeletes.length ? { deleteNote: mask(`${goalDeletes.map((n) => `"${n}"`).join(", ")}: ${goalDeletes.length === 1 ? "a delete control was" : "delete controls were"} pressed because the goal's own words ask for that delete`) } : {}),
    ...runLabelNotes(labelPlan, o.goal, kept),
    ...(passKind ? { passKind } : {}),
    ...(cardGate ? { cardCheck: { status: cardGate.status, why: mask(cardGate.why) } } : {}),
    ...(passKind === "reached" && reached ? { reached } : {}),
    ...(endUnconfirmed ? { endUnconfirmed } : {}),
    ...(passKind === "weak" && thin ? { passNote: mask(thin) } : {}),
    ...(o.viewport ? { viewport: { width: o.viewport.width, height: o.viewport.height, ...(o.viewport.name ? { name: o.viewport.name } : {}) } } : {}),
    ...(steps.some((s) => s.verdict === "passed" && s.judged) ? { judged: steps.filter((s) => s.verdict === "passed" && s.judged).length } : {}),
    ...(pictures ? { pictures } : {}),
    ...(goalJudge ? { goalJudge } : {}),
    ...(writeProof ? { proof: writeProof } : {}),
    ...(reloadCheckOff ? { reloadCheckOff } : {}),
    ...(notReloadedNote({ pass: verdict === "pass", proofRan: Boolean(writeProof), proof: writeProof, reloadCheckOff: Boolean(reloadCheckOff) }) ? { notReloaded: NOT_RELOADED } : {}),
    ...(o.replanned ? { replanned: mask(o.replanned === NOTES_CHANGED ? NOTES_REPLANNED : `${REPLANNED}. Why: ${o.replanned}.`) } : {}),
    ...(notes ? { siteNotes: notesRecord(notes)! } : {}),
    ...(recoveries.length ? { recoveries } : {}),
    ...(signInCode ? { code: signInCode } : {}),
    accessibility: a11y.result(),
    ...(appLog?.entries().length ? { log: appLog.entries() } : {}),
    ...(protections.length ? { protection: protections } : {}),
    ...(checksLoosened ? { loosened: LOOSENED_LABEL } : {}),
    ...(question ? { question: { kind: question.kind, subject: question.subject, ...(question.qualifier ? { qualifier: question.qualifier } : {}), ...(question.period ? { period: question.period } : {}) } } : {}),
    ...(answered ? { answer: answered.answer } : {}),
    ...(answerMiss && verdict !== "pass" ? { answerMiss } : {}),
    ...(verdict === "pass" && found ? { found } : {}),
  };
  // A draft that passed is saved as a plain test, whatever it took: its first pass is what clears it.
  // A run on another address (--url in a suite) saves nothing: its test is the one at its own address.
  // A plan the person edited is saved as theirs (cache.ts writeSaved keeps the mark; the edit guards ran when it was made).
  const personSave = personSaveMark({ edited: planEdited, fromFile: editedFromFile, loosened: checksLoosened });
  // A question keeps its proven answer, so a replay checks it again; a replay that found a new one saves that.
  const savedAnswer = answered && question ? { answer: savedAnswerOf(answered.answer, question, answered.period) } : {};
  const save = verdict === "pass" && !o.noHeal && (!replay || healedAny || draftDone || o.saved?.draft || planEdited || Boolean(answered?.fresh)) ? { goal: o.goal, url: o.url, steps: kept, rules: RULES, planRules: PLAN_RULES, ...(o.visitor ? { visitor: true as const } : {}), ...(o.identity ? { identity: o.identity } : {}), ...(notesId ? { notes: notesId } : {}), ...personSave, ...savedAnswer } : undefined;
  // A finished NOT SURE or FAIL keeps a draft (draft.ts): the steps that passed with what was done, the rest with the
  // checks planned for them, so the next run does the same checks instead of planning new ones. Never after a run
  // that couldn't finish (stopped, out of time or actions, a lost session, a step BLOCKED), with no AI (nothing new was
  // done, and a starter draft stays as learn wrote it), on another address, or
  // one whose plan was asked again and checks the goal less strictly than the plan before it (rankHeld: a replay
  // never fills that, so its NOT SURE would be lost and the weaker plan could pass).
  const draftSteps = (verdict === "not_sure" || verdict === "fail") && Boolean(o.brain) && !o.noHeal && !stopped && !o.signal?.aborted && !sessionExpired && !rankHeld.length && !steps.some((s) => s.verdict === "blocked")
    ? draftOf({ verdict, steps, kept, plan: planUsed, onWay: steps.flatMap((s, i) => (wentOn.has(s) || foundOnWay.has(s) ? [i] : [])) })
    : undefined;
  // A starter draft (learn's, its checks not planned by this tester) stays one: it never takes the tester's own mark.
  const engineMark = !o.saved?.draft || engineDraft;
  const draft = draftSteps ? { goal: o.goal, url: o.url, steps: draftSteps.steps, rules: RULES, planRules: PLAN_RULES, draft: true as const, ...personSave, ...(engineMark && !planEdited ? { pendingFrom: draftSteps.pendingFrom } : {}), ...(o.visitor ? { visitor: true as const } : {}), ...(o.identity ? { identity: o.identity } : {}), ...(notesId ? { notes: notesId } : {}) } : undefined;
  // A guide's run that stopped before its last press, and only there (every step before it passed, the press the last
  // step's last action, met and shown): its steps up to that press, the press kept as the stop a replay never makes.
  // Whoever saves it decides it is the guide's last press (guide-writer.ts finalStop). Not after a plain replay, and
  // never for a guide that asks for a fact with none read (factUnread): the steps up to a press never show a fact.
  const lastStep = steps.at(-1);
  const stopAction = lastStep?.actions.at(-1);
  const upToStop = o.guide && !factUnread && verdict === "blocked" && !o.noHeal && !stopped && !o.signal?.aborted && !walled && stopPress && lastStep?.n === stopPress.n && stopAction?.blocked && stopAction.record && kept.length === steps.length && steps.slice(0, -1).every((s) => s.verdict === "passed") && (!replay || healedAny || draftDone || planEdited)
    ? { goal: o.goal, url: o.url, steps: kept.map((s, k) => (k === kept.length - 1 ? { ...s, actions: [...(s.actions ?? []), stopPress!.press] } : s)), rules: RULES, planRules: PLAN_RULES, ...(o.visitor ? { visitor: true as const } : {}), ...(o.identity ? { identity: o.identity } : {}), ...(notesId ? { notes: notesId } : {}), ...personSave }
    : undefined;
  // A guide's NOT SURE whose end alone is unconfirmed (endUnconfirmed): every step as it was done, so guide check replays
  // it whole with no AI, and the end page's check runs on it again. Whoever saves it decides it is walked
  // (guide-writer.ts walkedOf). Not after a plain replay; never a pass's save, nor where a step didn't run.
  const walk = endUnconfirmed && verdict === "not_sure" && !o.noHeal && kept.length === steps.length && (!replay || healedAny || draftDone || planEdited)
    ? { goal: o.goal, url: o.url, steps: kept, rules: RULES, planRules: PLAN_RULES, ...(o.visitor ? { visitor: true as const } : {}), ...(o.identity ? { identity: o.identity } : {}), ...(notesId ? { notes: notesId } : {}), ...personSave }
    : undefined;
  return { result, ...(save ? { save } : {}), ...(draft ? { draft } : {}), ...(upToStop ? { upToStop } : {}), ...(walk ? { walk } : {}), ...(sessionExpired && verdict !== "pass" ? { sessionExpired: true as const } : {}) };
}

/**
 * AUTH_ACCOUNT_NEEDED's words: the step signs in and no account was given, so it couldn't sign in (it
 * never makes up a password or a sign-in name). The fix in the app's words and the terminal's. Names only, never a value.
 */
export function accountNeeded(needs: readonly string[], url: string): string {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // the address as given
  }
  return `AUTH_ACCOUNT_NEEDED: this step signs in, and no account was given to sign in as, so it couldn't sign in (it never makes up a password or the name an account signs in with; the site isn't at fault). Add an account under Accounts and confirm it's your own account on ${host}, then run it again (in a terminal: add one to "accounts" in contextmachines.config.json and run with --as <label>, or ${varHint(needs)})`;
}



/** A step that signs in: its check is the session's (intent coverage leaves it to the sign-in's own rules). */
const SIGNS_IN = /\b(sign|log)[ -]?(in|on)\b|\blogin\b/i;

/**
 * Intent coverage (intent.ts): what a step's words say must be done (type values, save or submit).
 * Nothing for a person's Assert step or a sign-in step (its check is the session); a step that signs in
 * and does more ("Sign in and add an invoice") is held to the rest of its words.
 */
export function needsOf(s: PlannedStep): IntentNeeds {
  // The planner's typed label only adds (steplabel.ts): the strictest of the words and the label.
  return (s as SavedStep).assert || s.check.kind === "signed_in" ? wordNeedsOf(s) : strictestNeeds(wordNeedsOf(s), s.does);
}

/** needsOf from the step's words alone, as before labels: what a plan-level rule (planDropsSave) reads, so a label can't satisfy it. */
export function wordNeedsOf(s: PlannedStep): IntentNeeds {
  if ((s as SavedStep).assert || s.check.kind === "signed_in") return { fill: false, submit: false };
  return SIGNS_IN.test(`${s.title} ${s.intent}`) ? intentNeeds("", withoutSignIn(`${s.title}. ${s.intent}`)) : intentNeeds(s.title, s.intent);
}

/**
 * The goal's own check clause that the end judge's "fails" makes the goal's FAIL, or nothing (NOT SURE then):
 * only when the goal asks to check what the page shows (verifyClause), the judge quoted the page's own words
 * for it (failPageQuote), the outline it read was whole (a cut one may hide what makes it hold), and no step's
 * exact count (element_visible with count) measured it held, which the judge's word never overrules. Pure.
 */
export function judgedFailClaim(goal: string, steps: readonly { check: Check }[], o: { quote?: string | undefined; cut?: boolean }): string | undefined {
  const claim = verifyClause(goal);
  if (!claim || !o.quote || o.cut) return undefined;
  if (steps.some((s) => s.check.kind === "element_visible" && s.check.count)) return undefined;
  return claim;
}

/** The run's label notes (steplabel.ts): labels it ignored as lower than the words, the goal or what was done. Plan notes only. */
export function runLabelNotes(plan: readonly PlannedStep[], goal: string, kept: readonly SavedStep[]): { labelNotes?: string[] } {
  if (!plan.some((s) => s.does)) return {};
  const notes = labelNotes(plan.map((s, i) => ({ title: s.title, does: s.does, words: wordNeedsOf(s), done: kept[i]?.actions })), goalAsks(goal).changes);
  return notes.length ? { labelNotes: notes } : {};
}

/** The goal asks for something to be added, saved, created or sent, and no step of the plan saves anything. */
export function planDropsSave(steps: readonly PlannedStep[], goal: string): boolean {
  return goalAsks(goal).saves && !steps.some((s) => wordNeedsOf(s).submit);
}

/** A saved step that can't do what it says under today's rules: its place (from 0), and why, in a person's words. */
export interface StaleStep {
  i: number;
  why: string;
}

/** What the result says when a saved test was planned again (staleSteps). */
/** Said in the log and the result when the project's "doesn't keep data across reloads" setting skipped the reopen check. */
/** What to do when a site isn't meant to keep data across reloads (a demo): said on the NOT SURE the reopen check gave. */
export const RELOAD_CHECK_HINT = "If this site isn't meant to keep data across reloads (a demo), run it with --no-reload-check, or set \"reloadCheck\": false in contextmachines.config.json";
export const RELOAD_CHECK_OFF = "the reopen check is off for this site: its project says it doesn't keep data across reloads (a demo or prototype), so the change wasn't looked for again after a fresh load";
export const REPLANNED ="This saved test was recorded under older rules and didn't do what it says, so it was planned again from its goal under today's rules";

/** What the live view says while it is planned again. */
export const REPLANNING = "Planning again under today's rules: this saved test was recorded under older rules and didn't do what it says";

/** What a stale saved step says when there is no AI to do it again. */
export const STALE_NEEDS_AI = "this saved test was recorded under older rules, and an AI is needed to do this step again (run it with --ai)";

/** What a stale saved step says on another address (--url in a suite: nothing there is healed or saved). */
export const STALE_OTHER_ADDRESS = "this saved test was recorded under older rules, and a test run on another address (--url) isn't planned again";

/** What a stale saved test with steps the person wrote says: it is never planned again over them. */
export const STALE_OWNED = "this saved test was recorded under older rules, and it has steps you wrote (an Assert check, or a step you edited or switched off), so it isn't planned again from its goal over them: plan it again in the editor";

/**
 * A saved test recorded under weaker rules, read with no AI and no page: the steps whose saved actions
 * can't do what their own words say (intent coverage: "fill in… and save" with only a click on "New
 * invoice"), the steps that save checked by their own words ("Draft": checkGuesses refuses that plan
 * today), and whether the goal asks to add something no step saves (planDropsSave). A step with nothing
 * saved yet (a draft's, or a card the person edited), an Assert step, and the steps in `skip` (the
 * person's own checks) are left out. A test that passed under today's planning rules (planRules) is
 * never stale: what it saved passed intent coverage, the pre-save check and the goal judge. Such a test
 * must not just replay and end NOT SURE: with an AI it is planned again from its goal; with none, its
 * steps say an AI is needed.
 */
export function staleSteps(test: Pick<SavedTest, "goal" | "steps" | "planRules">, o: { skip?: readonly number[] } = {}): { steps: StaleStep[]; dropsSave: boolean; any: boolean } {
  if ((test.planRules ?? 0) >= PLAN_RULES) return { steps: [], dropsSave: false, any: false };
  const steps: StaleStep[] = [];
  for (const [i, s] of test.steps.entries()) {
    if (!s.actions || s.assert || o.skip?.includes(i)) continue;
    const short = intentShortfall(needsOf(s), s.actions, []);
    if (short) steps.push({ i, why: `step ${i + 1} ("${clip(s.title, 60)}") only has saved clicks that don't do what it says (${short.why.replace(/^its intent says/, "it says")})` });
    else if (checksOwnWords(s)) steps.push({ i, why: `step ${i + 1} ("${clip(s.title, 60)}") saves something, but its check (${expected(s.check)}) is the step's own words, which the form shows before anything is saved` });
  }
  // Only a test that was saved as done (every step has its actions): a draft's steps are the AI's to do anyway.
  const dropsSave = test.steps.every((s) => s.actions) && planDropsSave(test.steps, test.goal);
  return { steps, dropsSave, any: steps.length > 0 || dropsSave };
}

/** Why a stale saved test was planned again, in a person's words: the first stale step's reason. */
export function staleWhy(stale: ReturnType<typeof staleSteps>): string {
  return stale.steps[0]?.why ?? "the goal asks for something to be added or saved, and no saved step fills it in and saves it";
}

/**
 * Whether a saved test is planned again from its goal in this run, and if not, why not: it is stale
 * (staleSteps), an AI is there, it isn't on another address (noHeal), and it has no step the person
 * wrote (`owned`: an Assert step, one of their own checks, or, for the app's cards, a card they edited or
 * switched off). A plan from the goal knows nothing of those, so it is never put over them: such a test
 * replays, its stale steps finished by the AI where they can be, and says how to fix it.
 */
export function replanOf(saved: Pick<SavedTest, "goal" | "steps" | "planRules" | "notes" | "draft" | "pendingFrom" | "checksBy">, o: { ownChecks?: readonly number[]; owned?: boolean; ai: boolean; noHeal?: boolean; notes?: string }): { stale: ReturnType<typeof staleSteps>; owned: boolean; why?: string } {
  const stale = staleSteps(saved, { ...(o.ownChecks ? { skip: o.ownChecks } : {}) });
  // Checks a person kept or edited (viewedit.ts) are theirs: a plan from the goal is never put over them.
  const owned = Boolean(o.owned) || saved.steps.some((s) => s.assert) || Boolean(o.ownChecks?.length) || saved.checksBy === "person";
  const able = o.ai && !o.noHeal && !owned;
  if (stale.any && able) return { stale, owned, why: staleWhy(stale) };
  // A draft the tester wrote itself (draft.ts) keeps the checks it planned: planned again once its planning
  // rules are older than this code's, as nothing in it passed them all.
  const engineDraft = saved.draft === true && saved.pendingFrom !== undefined;
  if (engineDraft && able && (saved.planRules ?? 0) < PLAN_RULES) return { stale, owned, why: DRAFT_RULES_CHANGED };
  // The person's notes about the site changed since it passed (or it passed with none and has some now):
  // planned again from its goal, so the notes are planned with ("an invoice needs a due date"). Never a
  // starter draft (its steps are the AI's to do anyway, with the notes), and never over steps the person wrote.
  // A draft the tester wrote is planned again too: the notes are how a person corrects its kept checks.
  const notesChanged = o.notes !== undefined && (engineDraft || (!saved.draft && saved.steps.every((s) => s.actions))) && (saved.notes ?? "") !== o.notes;
  return { stale, owned, ...(notesChanged && able ? { why: NOTES_CHANGED } : {}) };
}

/** Whether a saved test holds a guide's stop (CachedAction stop): the press it stops before, never made. */
export function holdsStop(saved: Pick<SavedTest, "steps"> | undefined): boolean {
  return Boolean(saved?.steps.some((s) => s.actions?.some((a) => a.type === "click" && a.stop)));
}

/** A replay's BLOCKED when the press a guide stops before can't be found as one control: never healed. */
export const STOP_GONE = "the final press it stops before is gone";

/** How to get past a stop test that no longer fits the site: writing the guide plans its route fresh (guide-command.ts). */
export const WRITE_GUIDE_AGAIN = 'write it again with: npx contextmachines guide "<how>" --url …';

/** Why a step of a saved test that holds a guide's stop wasn't finished by an AI. */
export const STOP_NOT_HEALED = `a test that stops before a guide's last press is never healed or planned again, so an AI can never press it: ${WRITE_GUIDE_AGAIN}`;

/** replanOf's reason when a draft the tester wrote was planned under older planning rules. */
export const DRAFT_RULES_CHANGED = "this draft's checks were planned under older planning rules";

/** replanOf's reason when the person's notes about the site changed since the saved test passed. */
export const NOTES_CHANGED = "your notes about this site changed since this test was saved";

/** What the result says when a saved test was planned again because the notes changed. */
export const NOTES_REPLANNED = "This saved test was planned again from its goal because your notes about this site (What the tester should know about this site) changed since it was saved";

/** What the live view says while it is planned again for the notes. */
export const NOTES_REPLANNING = "Planning again: your notes about this site changed since this test was saved";

/** What a stale saved step that wasn't planned again adds to its NOT SURE: what would fix it. */
export function staleFix(o: { ai: boolean; noHeal?: boolean; owned: boolean }): string {
  return o.noHeal && o.ai ? STALE_OTHER_ADDRESS : o.owned && o.ai ? STALE_OWNED : STALE_NEEDS_AI;
}

/**
 * The AI's stuck words say it can't go on without signing in ("the only route in is Log in, which needs an
 * account sign-in I can't do"). Both a sign-in word and a word that it's needed or can't be done.
 */
export function signInStuckWords(why: string): boolean {
  return /\b(sign(ed|ing)?|log(ged|ging)?)[ -]?in\b|\blogin\b|\bauthenticat/i.test(why)
    && /\b(account|credentials?|password|needs?|must|requires?|required|can'?t|cannot|unable|no way|redirects?|behind|gated|only)\b/i.test(why);
}

/** The page offers a sign-in now: a visible "Log in" / "Sign in" link or button, or a password box. Measured, no AI. */
export async function signInOffered(page: Page): Promise<boolean> {
  const name = /^\s*(log|sign)[ -]?(in|on)\b|^\s*login\b/i;
  const control = page.getByRole("link", { name }).or(page.getByRole("button", { name })).filter({ visible: true });
  if ((await control.count().catch(() => 0)) > 0) return true;
  return (await page.locator("input[type=password]:visible").count().catch(() => 0)) > 0;
}

/** Whether a visible text field (an input, a text area, an editable box) holds these words. Measured, no AI. */
export async function fieldShows(page: Page, words: string): Promise<boolean> {
  const want = words.replace(/\s+/g, " ").trim().toLowerCase();
  if (!want) return false;
  return page.evaluate((w) => {
    const els = document.querySelectorAll<HTMLElement>("input, textarea, [contenteditable=''], [contenteditable=true], [role=textbox]");
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const v = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.innerText;
      if ((v ?? "").replace(/\s+/g, " ").trim().toLowerCase().includes(w)) return true;
    }
    return false;
  }, want).catch(() => false);
}

/** Names that never lead to a box to edit: closing, moving between records, leaving, cookies. */
const NOT_A_WAY_IN = /^(close|cancel|back|next|previous|prev|dismiss|done|ok|×|x|sign out|log out|logout|help|menu|more|search|skip to( main)? content|(log|sign)[ -]?(in|on|up)|login|register|create (an )?account)\b/i;

/**
 * The buttons, links, tabs and menu items in a look the actor hasn't pressed in this step, by name, once
 * each: never one the deny list refuses, a cookie bar's, or one that only closes or moves on. At most 12.
 */
export function untriedControls(refs: ReadonlyMap<string, { role: string; name: string }>, pressed: readonly string[]): { ref: string; role: string; name: string }[] {
  const seen = new Set(pressed.map((n) => n.replace(/\s+/g, " ").trim().toLowerCase()));
  const out: { ref: string; role: string; name: string }[] = [];
  for (const [ref, t] of refs) {
    if (!/^(button|link|tab|menuitem)$/.test(t.role)) continue;
    const name = (t.name ?? "").replace(/\s+/g, " ").trim();
    const key = name.toLowerCase();
    if (name.length < 2 || name.length > 60 || seen.has(key) || NOT_A_WAY_IN.test(name) || refusedName(name) || reopensConsent(name) || acceptsConsent(name) || rejectsConsent(name) || /\bcookies?\b/i.test(name)) continue;
    seen.add(key);
    out.push({ ref, role: t.role, name });
    if (out.length >= 12) break;
  }
  return out;
}

/** A save step the AI judge was unsure of, on the way: passed only until the end's fresh load settles it. */
export const UNSURE_PROVISIONAL = "the AI judge wasn't sure it saved: passed for now, until opening the page again at the end shows what it typed was kept";

/** A step that signs out: its test gets its own copy of the session and never writes it back. */
export const SIGNS_OUT = /\b(sign(ing)?[ -]?out|log(ging)?[ -]?(out|off))\b/i;

/**
 * Whether the page is a sign-in page now: the account's sign-in page, or a password field showing on
 * an address that reads like one (/login, /sign-in, /auth…). Measured, no AI.
 */
export async function signedOutNow(page: Page, signInPath?: string): Promise<boolean> {
  let path = "";
  try {
    path = new URL(page.url()).pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
  if (signInPath && path === signInPath.replace(/\/+$/, "")) return true;
  const password = await page.locator("input[type=password]:visible").count().catch(() => 0);
  return password > 0 && /(log|sign)[-_]?(in|on)|\bauth|session|account\/login/i.test(path);
}

/** The controls seen so far in a step with a look's added, once each by role and name (never by number:
 * a number drawn again under another name would lose the first). At most 2000. */
export function keepSeen(prev: readonly SnapTarget[] | undefined, refs: Iterable<SnapTarget>): SnapTarget[] {
  const out = [...(prev ?? [])];
  const keys = new Set(out.map((t) => `${t.role}\n${t.name ?? ""}`));
  for (const t of refs) {
    const k = `${t.role}\n${t.name ?? ""}`;
    if (keys.has(k) || out.length >= 2000) continue;
    keys.add(k);
    out.push(t);
  }
  return out;
}

/**
 * Whether a step whose own words ask to cancel a browser confirm or prompt had it done for it: one was
 * cancelled on those words in this step (`n`) or on the step before's press (`declinedAt`, 0 for none). Pure.
 */
export function cancelledBoxStep(declinedAt: number, n: number, words: string): boolean {
  return declinedAt > 0 && (declinedAt === n || declinedAt === n - 1) && declinesDialog("confirm", words);
}

/**
 * A judged step that did nothing (it only looked: "Check the keypad display") passed before a later
 * step whose pass was measured on the page's own new words after its press (`measured`): the change the
 * goal asks for rests on that later step, so this look's judged pass is not "an AI judge alone passing a
 * write". The look keeps its "judged by AI" label. Never the last step, nor one that acted, nor one after
 * a step that gave a value (`gave`: typed or picked), whose look may be the only sight of what was kept. Pure.
 */
export function lookedBeforeMeasured(steps: readonly { judged?: unknown; actions: readonly unknown[]; verdict: string }[], k: number, measured: (j: number) => boolean, gave: (j: number) => boolean = () => true): boolean {
  const s = steps[k];
  if (!s?.judged || s.actions.length > 0) return false;
  for (let j = 0; j < k; j++) if (gave(j)) return false;
  return steps.some((t, j) => j > k && t.verdict === "passed" && t.actions.length > 0 && measured(j));
}

/** A refusal-only run's judged steps each rest on a measured new refusal line (seenAt's quote, saying it failed or was refused). Pure. */
export function refusalMeasured(steps: readonly { judged?: unknown }[], seenAt: ReadonlyMap<number, string>, refusedAt: ReadonlyMap<number, string> = new Map()): boolean {
  return steps.every((x, k) => !x.judged || saysNotDone(seenAt.get(k) ?? "") || refusedAt.has(k));
}

/** The AI judge's quote was only what the test typed (judge.ts): not evidence, but a measure of the page may settle it. */
export function typedEchoOnly(reason: string | undefined): boolean {
  return /^the AI judge quoted only words the test typed itself\b/.test(reason ?? "");
}

/** keepSeen for plain role-and-name controls, once each, at most 2000 (the run's controls across steps). */
export function keepSeenNamed(prev: readonly { role: string; name: string }[], more: Iterable<{ role: string; name?: string }>): { role: string; name: string }[] {
  const out = [...prev];
  const keys = new Set(out.map((t) => `${t.role}\n${t.name}`));
  for (const t of more) {
    const k = `${t.role}\n${t.name ?? ""}`;
    if (!t.name || keys.has(k) || out.length >= 2000) continue;
    keys.add(k);
    out.push({ role: t.role, name: t.name });
  }
  return out;
}

/**
 * The words a look's controls show where they differ from their accessible names (the snapshot's
 * [shows "Docs"] beside a link named "Documentation"): a control a person names by what it shows is
 * one seen on the page. Pure.
 */
export function shownNames(snapText: string): { role: string; name: string }[] {
  const out: { role: string; name: string }[] = [];
  for (const line of snapText.split("\n")) {
    const m = /^\s*-\s*'?([a-z]+)\b.*\[shows "([^"]{1,80})"\]/.exec(line);
    if (m && out.length < 500) out.push({ role: m[1]!, name: m[2]! });
  }
  return out;
}

/** A control the person names in the goal ("using the Archive button", 'press "Send now"') that this
 * step's own words also ask for, when no control seen in the step has that name: what the step was
 * asked to use isn't there. Capitalised or quoted names only (a label, not "the save button"). */
export function namedControlMissing(goal: string, stepText: string, seen: readonly { role: string; name: string }[], used: readonly { role: string; name: string }[] = []): { name: string; label: string } | undefined {
  const KIND = "(button|link|tab|menu item|menu|option|icon|toggle|switch|checkbox)";
  const found: { name: string; kind: string }[] = [];
  for (const re of [new RegExp(`["\u201c']([^"\u201d']{2,40})["\u201d']\\s+${KIND}\\b`, "g"), new RegExp(`\\bthe\\s+([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*){0,2})\\s+${KIND}\\b`, "g")]) {
    for (const m of goal.matchAll(re)) found.push({ name: m[1]!.trim(), kind: m[2]! });
  }
  const norm = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
  const step = norm(stepText);
  const names = seen.map((t) => norm(t.name ?? "")).filter(Boolean);
  for (const f of found) {
    const want = norm(f.name);
    if (want.length < 2 || !step.includes(want)) continue;
    if (names.some((n) => n.includes(want))) continue;
    // A menu named in the goal ("Redeem voucher under the Account menu") counts as opened when one of
    // its items the goal also names was used: a menu item, pressed, that the goal names beside the menu.
    if (f.kind === "menu" && used.some((u) => /^(menuitem|menuitemradio|menuitemcheckbox|item|option)$/.test(u.role) && norm(u.name).length >= 3 && norm(goal).includes(norm(u.name)) && !norm(u.name).includes(want))) continue;
    return { name: f.name, label: `"${f.name}" ${f.kind}` };
  }
  return undefined;
}


/**
 * The masker's secret values only (a password, a code, a card, an account's {a.b} values, the owner's
 * tokens), for text that must keep the page's own words: a plain --var (a name, "admin") stays as shown.
 */
export function secretsOnly(mask: Masker): (s: string) => string {
  const only = makeMasker();
  const secret = (name: string) => secretName(name) || isPasswordName(name) || /\b(card|cvc|cvv|expiry)\b/i.test(name);
  for (const [name, value] of mask.every()) if (secret(name)) only.add(name, value, true);
  return keepPlainValues(only, mask.every().filter(([name]) => !secret(name)).map(([, value]) => value));
}

/**
 * A masker that leaves `plain` values (told to the run, not secret: an account's user name) as they
 * are where they show whole, even when one starts a secret ("admin" and the password "admin-pass"):
 * the page saying "Welcome back, admin!" is the user name, not a cut-off piece of the password. A
 * plain value that holds a secret is never kept (it would show the secret). A secret's whole value,
 * or a longer cut-off piece of it, is still masked.
 */
export function keepPlainValues(secrets: Masker, plain: readonly string[]): (s: string) => string {
  const told = secrets.every().map(([, v]) => v.toLowerCase());
  const keep = [...new Set(plain)].filter((v) => v.trim().length >= 3 && !told.some((t) => v.toLowerCase().includes(t)));
  if (!keep.length) return secrets;
  const both = makeMasker();
  for (const [name, value] of secrets.every()) both.add(name, value, true);
  keep.forEach((v, i) => both.add(`kept${i}`, v, false));
  return (s: string) => both(s).replace(/\{(kept(\d+))(?: or kept\d+)*\}/g, (_, _name: string, i: string) => keep[Number(i)]!);
}

/** The text of every frame, open shadow roots and form values included, written to `file` (the bench's ground truth). Password and secret fields' values, and the run's secret values, are masked. */
export async function writeEndText(page: Page, file: string, mask: (s: string) => string = (s) => s): Promise<void> {
  const parts: string[] = [];
  for (const f of page.frames()) {
    const t = await f.evaluate((secure) => {
      const out: string[] = [];
      const walk = (n: Node) => {
        if (n.nodeType === 3) { const v = (n.textContent ?? "").trim(); if (v) out.push(v); return; }
        // A password, card, code or other secret field's value is never written (as maskshot.ts paints it over).
        if (n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement) { if (n.value) out.push(n.matches(secure) ? "••••" : n.value); }
        const el = n as Element;
        if (el.shadowRoot) walk(el.shadowRoot);
        for (const c of Array.from(n.childNodes)) walk(c);
      };
      if (document.body) walk(document.body);
      // The page's text as rendered too: a sentence split by inline tags (<strong>, <em>, <code>) reads whole there.
      if (document.body?.innerText) out.push(document.body.innerText);
      return out.join("\n");
    }, SECURE_FIELDS.filter((x) => x.startsWith("input")).join(", ")).catch(() => "");
    if (t) parts.push(mask(t));
  }
  writeFileSync(file, parts.join("\n---\n"));
}

/**
 * Whether a step whose AI kept waiting (the wait cap reached) has its judged check looked at once, as a
 * "done" the AI didn't say: only a judged check, with a judge, on a step that did something besides
 * waiting (a step that only waited is left to the rules for that). Pure.
 */
export function judgeOnWaitCap(kind: string, done: readonly string[], judging: boolean): boolean {
  return kind === "judged" && judging && done.some((t) => t !== "wait");
}

/** What the AI is told when a browser box was answered since its last action or during its wait: it can't see such boxes. Pure. */
export function boxWaitWords(notes: readonly string[]): string {
  return `While you waited, the browser answered a box the page raised (you can't see these boxes): ${notes.join("; ")}. Don't wait for it again: look at the page now, and say done if the step is achieved.`;
}

/**
 * A judged claim's count of browser boxes (judge.ts browserBoxClause) against the number the run's dialog
 * handler answered: more than it allows is a measured FAIL; fewer than it asks is NOT SURE; within it,
 * nothing (the rest of the claim is judged). Pure.
 */
export function boxCountEnd(asked: { least: number; most: number }, raised: number): { verdict: "failed" | "not_sure"; reason: string } | undefined {
  if (raised > asked.most) return { verdict: "failed", reason: `the browser answered ${raised} boxes the page raised (alert, confirm or prompt), and the check allows at most ${asked.most}` };
  if (raised < asked.least) return { verdict: "not_sure", reason: `the check asks for ${asked.least} box the page raises (alert, confirm or prompt), and the browser answered ${raised}` };
  return undefined;
}
