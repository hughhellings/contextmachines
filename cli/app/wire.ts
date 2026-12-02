/**
 * The app inside `contextmachines ui`: the data API (projects, tests, runs, issues, schedules,
 * settings, export), the engine's plan-first runs, Discovery and Set up sign-in, wired to ui-server's
 * one job queue. ui-server keeps its token, Host and Origin checks in front of every route here, and
 * stays the only place a browser starts (one at a time).
 *
 * Kept out of ui-server.ts on purpose, so the server's own diff stays small: ui-server hands this
 * module an AppHost (its emit, its job runner, its browser launch) and calls back after each run.
 *
 * Engine events (app log, protection) are wired here by their contracts.ts names: runExtras()
 * passes `onLog` and `onProtection` to runTest. A run never waits for a person: the only wait for
 * one is "Set up sign-in" under Accounts, before the runs (the HandOver waiter below).
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { OUT_DIRS } from "./data/projects.ts";
import { chromium, type Browser } from "playwright";
import { readSaved, type SavedTest } from "../../packages/scanner/src/tester/cache.ts";
import type { RunOptions, RunOutcome } from "../../packages/scanner/src/tester/run.ts";
import { screencast, type Screencast } from "../../packages/scanner/src/tester/screencast.ts";
import { browserInstallHint } from "../../packages/scanner/src/tester/record.ts";
import type { SignInCode, StepResult, TestResult } from "../../packages/scanner/src/tester/types.ts";
import type { ViewportName } from "../../packages/scanner/src/tester/viewport.ts";
import { isMine, markSetupOk, setupAllowed, setupOkWords, signInAllowed, SESSION_MAX_AGE_MS, sessionAge, sessionPathFor } from "../accounts.ts";
import { timedAi, type AskTiming } from "../ai.ts";
import { publicUrl } from "../report.ts";
import { aiBrain, newRunDir, writeRun } from "../test-command.ts";
import { notesProblem, notesTextFor } from "../knowledge.ts";
import { suggestTasks } from "../test-tasks.ts";
import { lookAt } from "../../packages/scanner/src/tester/look.ts";
import { BotWalled } from "../../packages/scanner/src/tester/botwall.ts";
import type { AccountSummary, AppLogEntry, Environment, Project, ExploreFinding, PlanStep, PracticeSite, ProtectionFinding, RunSource, SetupState, TestDef } from "./contracts.ts";
import { createDataApi, type StartExploreRequest, type StartRunRequest } from "./data/api.ts";
import type { ScheduledJob } from "./data/schedule.ts";
import { DataError } from "./data/util.ts";
import { draftSetup } from "./setup-draft.ts";
import { goalSignsIn, namedIn, NOT_SIGNING_IN, pickAccount, quietAccount, type PickableAccount } from "./pick-account.ts";
import { splitSignIn } from "../../packages/scanner/src/tester/signedin.ts";
import { edgeProbing, explore, exploreSummary, type ExploreRun } from "../../packages/scanner/src/tester/explore.ts";
import { planTest, runPlan, savedFromCards, type PlannedRun } from "../../packages/scanner/src/tester/plan.ts";
import { HandOver } from "../../packages/scanner/src/tester/handover.ts";
import { lastDidntPass } from "../last-failed.ts";
import { isOff } from "./data/tests.ts";
import { sendNotify, shouldNotify, type NotifyTest } from "../webhook.ts";

/** What an app run adds to ui-server's run item. */
export interface AppItemFields {
  /** Step cards to run (plan first): run as they are, switched-off ones "skipped". */
  cards?: PlanStep[];
  /** The test's saved file, for the cards' saved clicks (an edited card has none). */
  previous?: SavedTest;
  /** Every enabled card has saved clicks: a replay that needs no AI. */
  replayable?: boolean;
  testId?: string;
  envId?: string;
  source?: RunSource;
  /** Filled by the run: which card each run step was. */
  planRun?: PlannedRun;
  /** Filled by the run: the cards' saved clicks were stale, so the test was planned again from its goal. */
  replanned?: true;
  /** Not run, and why (no one there to pick its account): ends BLOCKED with this reason and code, written as a run. */
  blocked?: { reason: string; code: SignInCode };
  /**
   * A test's setup step (as a test framework's fixtures): "before" makes what the test needs, "after" removes it.
   * `key` ties it to its test; `of` is the test's goal. Never saved as a test of its own.
   */
  fixture?: { role: "before" | "after"; key: string; of: string; /** An After's setup words: what it may remove (act.ts setupNames). */ made?: string };
  /** The test runs only if the Before with this key passed; its AI is told what that setup did. */
  needsSetup?: { key: string; words: string };
  /** In a group with a setup: the group's Before must have passed (its key and words), as needsSetup is the test's own. */
  groupSetup?: { key: string; words: string };
  /** In a group that stops at the first failure: its name. A test after one that didn't pass isn't run. */
  stopOnFail?: string;
  /** The test's own Before and After words, kept in its saved file (cache.ts before/after). */
  setup?: { before?: string; after?: string };
  /** The screen size it runs at (viewport.ts): the editor's pick for this run, else the test's own; desktop when neither. */
  viewport?: ViewportName;
}

/** One test to run, as ui-server's run() takes it. */
export interface AppItem extends AppItemFields {
  goal: string;
  url: string;
  as?: string;
  file?: string;
  saved?: SavedTest;
  visitor?: boolean;
}

interface HostJob {
  abort: AbortController;
  browser?: Browser;
  done: Promise<void>;
}

/** What ui-server gives the app. */
export interface AppHost {
  outDir: string;
  projectDir: string;
  ai: import("../ai.ts").Ai | undefined;
  vars: Record<string, string>;
  mask: (s: string) => string;
  allowHosts: string[];
  headed: boolean;
  /** `ui --measured-only`: no check is judged by an AI, so none is planned either. */
  measuredOnly?: boolean;
  emit(e: Record<string, unknown> & { type: string }): void;
  busy(): boolean;
  stop(): Promise<boolean>;
  /** ui-server's run(): starts the job, synchronously sets it busy. */
  run(items: AppItem[], o: { noAi?: boolean }): void;
  /** ui-server's begin(): a job of its own (plan, Discovery), one at a time with the rest. */
  begin(kind: "suggest" | "run", work: (j: HostJob) => Promise<void>): HostJob;
  launch(headed: boolean): Promise<Browser>;
  /** Open /events streams: "Set up sign-in" waits for Done only while an app page is open. */
  viewers(): number;
  /** A live test's run folder, for /files. */
  runDirs: Map<string, string>;
  fileUrl(id: string, name: string): string;
  nextId(): string;
  /** Accounts panel view for an address (labels and state, never a value). */
  accountsView(site: string): { ok: boolean; host?: string; accounts?: { label: string; first: string; whenToUse?: string; set: { password?: boolean } }[] };
  /** Account changes (mine, save, secret), as the accounts panel sends them: [status, body]. */
  accountsChange?(what: "mine" | "signin-ok" | "setup" | "save" | "secret", body: Record<string, unknown>): [number, unknown];
}

export interface AppOptions {
  /** Start the practice site with the app, for "Try the practice site". */
  practice?: () => Promise<PracticeSite>;
  /** A Mac notification on a failed run. Absent: none. */
  notify?: (title: string, body: string) => void;
  /** The fetch a webhook message is sent with (tests pass their own; default: the global fetch). */
  fetch?: typeof fetch;
}

/** A check that only holds on the sign-in page itself ("address contains /login", "page shows Sign in"). */
function signInPageCheck(c: PlanStep["check"]): boolean {
  const SIGN_IN = /\b(?:log|sign)[ _-]?(?:in|on)\b|^\/?(?:login|signin|auth)\b/i;
  if (c.kind === "url_contains" || c.kind === "title_contains" || c.kind === "text_visible") return SIGN_IN.test(c.text);
  if (c.kind === "element_visible") return SIGN_IN.test(c.name);
  return false;
}

/**
 * A test whose login card signs in as an account is signed in by the app before step 1. So the
 * steps before that card (opening the sign-in page) are passed over, and the card itself says it is
 * signed in already: it goes into the app and types nothing. Without an account, the cards as they are.
 */
export function signedInFirst(cards: PlanStep[], as: string | undefined): { cards: PlanStep[]; signInWords?: (label: string) => string; skipped: Set<number> } {
  const skipped = new Set<number>();
  let first = as ? cards.findIndex((c) => c.enabled && c.kind === "login" && c.accountLabel === as) : -1;
  if (first < 0) return { cards, skipped };
  // A planner often writes the sign-in as two or more Login cards ("Open the sign in page", then
  // "Sign in"). The app has signed in already, so all but the last of that run are passed over too:
  // a card checking "address contains /login" could never hold once signed in.
  const isLogin = (c: PlanStep | undefined) => Boolean(c && c.kind === "login" && (!c.accountLabel || c.accountLabel === as));
  let last = first;
  for (let j = first + 1; j < cards.length; j++) {
    if (!cards[j]!.enabled) continue;
    if (!isLogin(cards[j])) break;
    last = j;
  }
  first = last;
  // A Login card that signs in and does more ("Sign in and open Settings"): the app signs in, and the rest
  // runs as a card of its own, with the card's real check (a judged one of what it did when its check only
  // said "signed in"). Never a step about being signed out or a sign-in meant to fail (splitSignIn).
  const mixed = splitSignIn(cards[first]!);
  if (mixed) {
    const c = cards[first]!;
    const rest = mixed.unchecked ? { ...mixed.rest, check: { kind: "judged", claim: `The page shows this was done: ${mixed.rest.title}`.slice(0, 200) } as const } : mixed.rest;
    const after: PlanStep = { ...c, id: `${c.id}-after`, title: rest.title, intent: rest.intent, check: rest.check, kind: "act", checkMode: rest.check.kind === "judged" ? "judged" : "measured" };
    delete (after as Partial<PlanStep>).accountLabel;
    cards = [...cards.slice(0, first), { ...c, title: mixed.signIn.title, intent: "Sign in", check: mixed.signIn.check }, after, ...cards.slice(first + 1)];
  }
  const out = cards.map((c, i) => {
    // The card the app signed in for checks the session: a sign-in page check could never hold now, and an
    // address guess ("address contains dashboard", when the app lands on /app) is the later cards' to check.
    // Never a card about being signed out or a sign-in meant to fail.
    if (i === first && (signInPageCheck(c.check) || c.check.kind === "url_contains") && !NOT_SIGNING_IN.test(`${c.title} ${c.intent}`)) return { ...c, check: { kind: "signed_in" } as const };
    if (i >= first || !c.enabled) return c;
    skipped.add(i);
    return { ...c, enabled: false };
  });
  return { cards: out, skipped, signInWords: (label) => `You are already signed in as ${label}: go into the signed-in part of the app (the sign-in page or link takes you there now). Type nothing.` };
}

/**
 * A run that couldn't start because nothing said which account to sign in as (a group, a schedule, a
 * saved test with no one to ask): BLOCKED, its login card saying why, the rest not run. Written like any run.
 */
export function blockedResult(t: Pick<AppItem, "goal" | "url" | "cards" | "blocked">, startedAt = new Date().toISOString()): TestResult {
  const why = t.blocked?.reason ?? "it couldn't start";
  const cards = (t.cards ?? []).filter((c) => c.enabled);
  let said = false;
  const steps: StepResult[] = (cards.length ? cards : [{ title: t.goal, intent: t.goal, check: { kind: "none" }, kind: "login" } as Pick<PlanStep, "title" | "intent" | "check" | "kind">]).map((c, i) => {
    const here = !said && c.kind === "login";
    if (here) said = true;
    return { n: i + 1, title: c.title, intent: c.intent, check: c.check, verdict: here ? "blocked" : "skipped", ...(here ? { reason: why, code: t.blocked?.code } : { reason: said ? "not run: the sign-in before it ended BLOCKED" : "not run: the test couldn't start" }), actions: [], ms: 0, at: 0 } as StepResult;
  });
  if (!said && steps[0]) Object.assign(steps[0], { verdict: "blocked", reason: why });
  return { goal: t.goal, url: t.url, verdict: "blocked", steps, passed: 0, ms: 0, startedAt, actions: 0, friction: [], ...(t.blocked ? { code: t.blocked.code } : {}) };
}

/** The start of the 409 a run with a setup gets before the once-per-site yes (the page asks, then POST /api/setup-ok). */
export const SETUP_NOT_CONFIRMED = "SETUP_NOT_CONFIRMED";

/** Words for the checklist when no AI is set up for this session. */
export const NO_AI_WORDS = "No AI is set up for this session, so saved tests replay but new tests can't be planned.";
export const NEEDS_AI = "New tests need an AI: sign in to Claude Code (run `claude`) or Codex (run `codex`) once in a terminal, then stop the app (Ctrl+C) and run `contextmachines ui` again.";

/**
 * A Mac notification, safe from injection: the title and words are passed to osascript as
 * arguments, never put inside the script's text.
 */
export function macNotify(title: string, body: string, run: typeof execFile = execFile): void {
  if (process.platform !== "darwin" && run === execFile) return;
  run("osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title.slice(0, 120), body.slice(0, 240)], () => {});
}

/** A Discovery run as a test result, so history, the result screen and issues read it like any run. */
export function exploreResult(r: ExploreRun, url: string, startedAt: string): TestResult {
  const steps: StepResult[] = r.pages.map((p, i) => ({
    n: i + 1,
    title: `Open ${p.path}`,
    intent: p.from ? `Follow "${p.from.words}" from ${p.from.path}` : "Open the start page",
    check: { kind: "none" },
    verdict: p.failed || p.stoppedOffSite ? "failed" : "passed",
    ...(p.failed ? { reason: p.failed } : p.stoppedOffSite ? { reason: p.stoppedOffSite } : {}),
    actions: [],
    ms: 0,
    at: p.at,
  }));
  // A finding fails the page it was found on, said in its words: never a FAIL with every step ticked green.
  for (const f of r.findings) {
    const s = steps.find((x) => x.n === f.step) ?? steps.at(-1);
    if (!s) continue;
    s.reason = (s.verdict === "passed" ? `found: ${f.title}` : `${s.reason ? `${s.reason}; ` : ""}${f.title}`).slice(0, 300);
    s.verdict = "failed";
  }
  const failed = r.findings.length > 0 || steps.some((s) => s.verdict === "failed");
  return {
    goal: "Explore the site and find bugs",
    url,
    // A crawl you stopped, or one that opened no page, measured too little to PASS: NOT SURE (history shows a stop as cancelled).
    verdict: r.blocked ? "blocked" : failed ? "fail" : r.stoppedBecause === "stopped" || !steps.length ? "not_sure" : "pass",
    steps,
    passed: steps.filter((s) => s.verdict === "passed").length,
    ms: r.ms,
    startedAt,
    ...(r.video ? { video: r.video } : {}),
    actions: r.pages.length,
    friction: [],
    ...(r.blocked ? { botWall: r.blocked } : {}),
    ...(r.stoppedBecause === "stopped" ? { stopped: "stopped by you" } : {}),
  };
}

export function createApp(host: AppHost, opts: AppOptions = {}) {
  let practice: PracticeSite | undefined;
  if (opts.practice) opts.practice().then((p) => (practice = p), () => {});

  // One "Set up sign-in" waiter per server (Done / Give up for the window on the person's computer).
  const handOver = new HandOver({ viewers: () => host.viewers(), emit: (e) => host.emit(e as never) });

  const browserReady = (): SetupState["browser"] => {
    try {
      const path = chromium.executablePath();
      return existsSync(path) ? { ready: true, words: "Chromium is installed." } : { ready: false, words: `Chromium isn't installed yet: run \`${browserInstallHint()}\`.` };
    } catch {
      return { ready: false, words: `Chromium isn't installed yet: run \`${browserInstallHint()}\`.` };
    }
  };

  /** The run items for a test (its cards, and its saved file's clicks). */
  const itemForTest = (project: { dir: string; defaultAccount?: string }, env: Environment, test: TestDef, source: RunSource, steps?: PlanStep[], askNow = false): AppItem => {
    const file = test.file ? join(project.dir, test.file) : undefined;
    let previous: SavedTest | undefined;
    if (file && existsSync(file)) {
      try {
        previous = readSaved(file);
      } catch {
        // planned afresh for the steps with no clicks
      }
    }
    const cards = steps ?? test.steps;
    return { ...cardsItem(cards, env, test.goal, previous, project, askNow, test.account), ...(file ? { file } : {}), testId: test.id, envId: env.id, source, ...(test.viewport ? { viewport: test.viewport } : {}) };
  };

  /** The accounts that may sign in on an environment (owned, or confirmed as your own): labels and "when to use" only. */
  const accountsOn = (env: Environment): PickableAccount[] => {
    if (!env.owned && !env.signInOk) return [];
    const v = host.accountsView(env.url);
    return v.ok && v.accounts ? v.accounts.map((a) => ({ label: a.label, ...(a.whenToUse ? { whenToUse: a.whenToUse } : {}) })) : [];
  };

  /**
   * Each enabled Login card signs in as the account that fits (every project account is
   * there for every test): its own, the one the goal names, the default, the only one, or the one the
   * goal's words match. Several and nothing said which: `ask` (the editor asks; a run with no one there
   * ends BLOCKED ACCOUNT_NOT_CHOSEN). No account at all: the cards as they are (the engine ends a sign-in
   * that needs values BLOCKED AUTH_ACCOUNT_NEEDED).
   */
  const withAccounts = (cards: PlanStep[], env: Environment, goal: string, project?: Pick<Project, "defaultAccount">): { cards: PlanStep[]; ask?: string } => {
    if (!cards.some((c) => c.enabled && c.kind === "login")) return { cards };
    const accounts = accountsOn(env);
    if (!accounts.length) return { cards };
    let ask: string | undefined;
    const labels = new Set(accounts.map((a) => a.label));
    const out = cards.map((c) => {
      if (!c.enabled || c.kind !== "login") return c;
      // A Login card with no account that is about a sign-in meant to fail, or being signed out, or that types
      // its own values ({bad.password}): a negative test, left as it is, never signed in for.
      if (!c.accountLabel && (NOT_SIGNING_IN.test(`${c.title} ${c.intent}`) || [...`${c.title} ${c.intent}`.matchAll(/\{([\w-]+)(?:\.[\w-]+)?\}/g)].some((m) => !labels.has(m[1]!)))) return c;
      const pick = pickAccount({ goal, ...(c.accountLabel ? { step: c.accountLabel } : {}), ...(project?.defaultAccount ? { defaultAccount: project.defaultAccount } : {}), accounts });
      if ("label" in pick) return pick.label === c.accountLabel ? c : { ...c, accountLabel: pick.label };
      if ("ask" in pick) ask ??= pick.ask;
      return c;
    });
    return { cards: out, ...(ask ? { ask } : {}) };
  };

  /**
   * The account a test with no Login card signs in as before step 1: its own (a test saved from a run that
   * signed in first: TestDef.account, or its file's `as`), else, for a goal that signs in (goalSignsIn, as
   * the goal path picks), the account that fits (pickAccount). A test saved before its account was kept
   * ("sign in and open reports", saved as only "Open the reports page") so signs in again, never running
   * signed out into the sign-in page. Never for a goal about being signed out or a sign-in meant to fail.
   */
  const testAccount = (env: Environment, goal: string, own: string | undefined, project?: Pick<Project, "defaultAccount">): { label?: string; ask?: string } => {
    if (NOT_SIGNING_IN.test(goal)) return {};
    const accounts = accountsOn(env);
    // Its own account and none here at all (deleted since, or none added on this address): said, never run signed out.
    if (!accounts.length) return own ? { ask: `This test signs in as ${own}, and there's no ${own} account on this address. Add ${own} under Accounts, or run it on the address it was saved on.` } : {};
    // A saved test replays as it was saved: one saved signed out isn't signed in behind the person's back.
    if (!own && !goalSignsIn(goal) && !namedIn(goal, accounts)) return {};
    const pick = pickAccount({ goal, ...(own ? { step: own } : {}), ...(project?.defaultAccount ? { defaultAccount: project.defaultAccount } : {}), accounts });
    if ("label" in pick) return { label: pick.label };
    if ("ask" in pick) return { ask: own ? `This test signs in as ${own}, and there's no ${own} account on this address (it has ${accounts.map((a) => a.label).join(", ")}). Add ${own} under Accounts, or run it on the address it was saved on.` : pick.ask };
    return {};
  };

  const cardsItem = (given: PlanStep[], env: Environment, goal: string, previous?: SavedTest, project?: Pick<Project, "defaultAccount">, askNow = false, account?: string): AppItem => {
    const withAcc = withAccounts(given, env, goal, project);
    const cards = withAcc.cards;
    let ask = withAcc.ask;
    const plan = savedFromCards(cards, { goal, url: env.url, ...(previous ? { previous } : {}) });
    // Login cards sign in as their account (labels only; the values are resolved later). Only where accounts may sign in.
    const login = cards.find((c) => c.enabled && c.kind === "login" && c.accountLabel);
    let as = login?.accountLabel;
    // No Login card at all: the test's own account, or the one its goal signs in as, signs in first. A Login
    // card switched off is the person's say that it runs signed out: never signed in for behind their back.
    if (!as && !cards.some((c) => c.kind === "login")) {
      const own = testAccount(env, goal, account ?? (previous?.visitor ? undefined : previous?.as), project);
      as = own.label;
      ask ??= own.ask;
    }
    if (ask && askNow) throw new DataError(409, ask);
    return { goal, url: env.url, cards, ...(previous ? { previous } : {}), replayable: !plan.test.draft, envId: env.id, ...(as ? { as } : {}), ...(ask ? { blocked: { reason: `ACCOUNT_NOT_CHOSEN: ${ask}`, code: "ACCOUNT_NOT_CHOSEN" as const } } : {}) };
  };

  /** A login card runs only where accounts may sign in: owned, or the person said it's their own account. */
  const refuseLoginWithoutOk = (cards: PlanStep[] | undefined, env: Environment, account?: string) => {
    if (!env.owned && !env.signInOk && (account || cards?.some((c) => c.enabled && c.kind === "login"))) throw new DataError(409, `A login step signs in only where you've said it's your own account, and you haven't for ${new URL(env.url).host}. Confirm it under Accounts, or switch the login step off.`);
  };

  /**
   * A test's setup (as a test framework's fixtures): its Before runs first as its own run, the test only if that passed
   * (else BLOCKED TEST_SETUP_FAILED), and its After last. The editor's words for this run, else the saved test's.
   */
  const withSetup = (items: AppItem[], r: StartRunRequest): AppItem[] => {
    const out: AppItem[] = [];
    for (const [i, it] of items.entries()) {
      let saved: TestDef | undefined;
      if (!r.setup && it.testId) {
        try {
          saved = data.tests.get(it.testId).test;
        } catch {
          saved = undefined;
        }
      }
      const before = (r.setup ?? saved)?.before?.trim();
      const after = (r.setup ?? saved)?.after?.trim();
      if ((!before && !after) || it.blocked) {
        out.push(it);
        continue;
      }
      const key = `setup${i + 1}`;
      // The setup signs in as the test does: its account, or its Login card's.
      const as = it.as ?? it.cards?.find((c) => c.enabled && c.kind === "login" && c.accountLabel)?.accountLabel;
      // The setup runs at the test's screen size too: what it makes is made the way the test sees the site.
      const base = { url: it.url, ...(as ? { as } : {}), ...(it.envId ? { envId: it.envId } : {}), ...(it.source ? { source: it.source } : {}), ...(it.viewport ? { viewport: it.viewport } : {}) };
      if (before) out.push({ ...base, goal: before, fixture: { role: "before", key, of: it.goal } });
      // The test's own saved file keeps its setup's words, so the terminal and CI run it too.
      out.push({ ...it, ...(before ? { needsSetup: { key, words: before } } : {}), setup: { ...(before ? { before } : {}), ...(after ? { after } : {}) } });
      if (after) out.push({ ...base, goal: after, fixture: { role: "after", key, of: it.goal, ...(before ? { made: before } : {}) } });
    }
    return out;
  };

  const startRun = async (r: StartRunRequest, noAi = false): Promise<string> => {
    const source = r.source;
    let items: AppItem[];
    if (r.test) {
      refuseLoginWithoutOk(r.steps ?? r.test.steps, r.env, r.test.account);
      // Run from the editor (its steps sent): an account it can't pick is asked there. A saved test run from a list: BLOCKED.
      items = [itemForTest(r.project, r.env, r.test, source, r.steps, Boolean(r.steps))];
    } else if (r.steps) {
      refuseLoginWithoutOk(r.steps, r.env);
      items = [{ ...cardsItem(r.steps, r.env, r.goal ?? r.steps.find((s) => s.enabled)?.title ?? "A test", undefined, r.project, true), source }];
    } else if (r.groupId) {
      const group = data.store.groups(r.project.id).find((g) => g.id === r.groupId);
      const tests = (group?.testIds ?? []).flatMap((id) => {
        try {
          return [data.tests.get(id).test];
        } catch {
          return [];
        }
      });
      if (!tests.length) throw new DataError(400, "That group has no tests yet.");
      // A turned-off test is left out of the group's run (the API says how many).
      const on = tests.filter((t) => !isOff(t));
      if (!on.length) throw new DataError(400, "Every test in that group is turned off: turn one on to run the group.");
      tests.splice(0, tests.length, ...on);
      for (const t of tests) refuseLoginWithoutOk(t.steps, r.env, t.account);
      items = withSetup(tests.map((t) => ({ ...itemForTest(r.project, r.env, t, source), ...(group!.stopOnFail ? { stopOnFail: group!.name } : {}) })), r);
      // The group's own setup (a prep test, as other tools have), around every test's: once first, once last.
      const gb = group!.before?.trim();
      const ga = group!.after?.trim();
      if (gb || ga) {
        const base = { url: r.env.url, envId: r.env.id, ...(source ? { source } : {}) };
        const of = `the group ${group!.name}`;
        items = [
          ...(gb ? [{ ...base, goal: gb, fixture: { role: "before" as const, key: "group", of } }] : []),
          ...items.map((it) => (gb ? { ...it, groupSetup: { key: "group", words: gb } } : it)),
          ...(ga ? [{ ...base, goal: ga, fixture: { role: "after" as const, key: "group", of, ...(gb ? { made: gb } : {}) } }] : []),
        ];
      }
      notifyOn(r.project, `group ${group!.name}`);
      return startItems(items, noAi, true);
    } else if (r.all) {
      // "Run all": every test in the project, each signing in as its account (no one to ask: BLOCKED).
      const every = data.tests.list(r.project.id);
      if (!every.length) throw new DataError(400, "This project has no tests yet.");
      // A turned-off test is left out (the API says how many); it still runs on its own.
      const tests = every.filter((t) => !isOff(t));
      if (!tests.length) throw new DataError(400, "Every test here is turned off: turn one on, or run one on its own.");
      for (const t of tests) refuseLoginWithoutOk(t.steps, r.env, t.account);
      items = tests.map((t) => itemForTest(r.project, r.env, t, source));
      notifyOn(r.project, "Run all");
    } else if (r.failed) {
      // "Run failed": the tests whose last run didn't pass (FAIL, NOT SURE, BLOCKED, stopped); never run: left out.
      const failed = data.tests.list(r.project.id).filter((t) => lastDidntPass(t.last));
      if (!failed.length) throw new DataError(400, "No test's last run failed: there is nothing to run again.");
      // A turned-off test is left out, as from Run all.
      const tests = failed.filter((t) => !isOff(t));
      if (!tests.length) throw new DataError(400, "Every test whose last run failed is turned off: turn one on, or run one on its own.");
      for (const t of tests) refuseLoginWithoutOk(t.steps, r.env, t.account);
      items = tests.map((t) => itemForTest(r.project, r.env, t, source));
      notifyOn(r.project, "Run failed");
    } else if (r.goal) {
      // Run straight from the goal: a goal that signs in signs in as the account that fits first (the
      // engine then starts signed in), never typing values it would have to make up.
      const goal = r.goal.slice(0, 500);
      const accounts = accountsOn(r.env);
      let as: string | undefined;
      // Not a goal about being signed out, a sign-in meant to fail, or only a visit to the sign-in page.
      if (accounts.length && (goalSignsIn(goal) || (namedIn(goal, accounts) && !NOT_SIGNING_IN.test(goal)))) {
        const pick = pickAccount({ goal, ...(r.project.defaultAccount ? { defaultAccount: r.project.defaultAccount } : {}), accounts });
        if ("ask" in pick) throw new DataError(409, pick.ask);
        if ("label" in pick) as = pick.label;
      } else {
        // A goal quiet about signing in ("add a recipe") runs as the account that's clear, so a site behind a
        // sign-in is tested signed in instead of the tester meeting its sign-in page with no account to use.
        as = quietAccount({ goal, ...(r.project.defaultAccount ? { defaultAccount: r.project.defaultAccount } : {}), accounts });
      }
      items = [{ goal, url: r.env.url, envId: r.env.id, source, ...(as ? { as } : {}) }];
    } else throw new DataError(400, "Say what to run.");
    // The editor's screen size, for this one run (Run all and groups run each test at its own).
    if (r.viewport && !r.all && !r.failed) items = items.map((it) => ({ ...it, viewport: r.viewport! }));
    return startItems(withSetup(items, r), noAi, Boolean(r.all || r.failed));
  };

  /**
   * Results to a team channel: the job being started (a schedule, a group, Run all, Run failed) is told to
   * the project's webhook when it ends. A single test run from the app isn't: someone is watching it.
   */
  let notifyJob: { projectId: string; project: string; what: string; tests: NotifyTest[]; /** Which live test each entry is: a retry replaces its earlier try, never adds one. */ ids?: string[] } | undefined;
  let notifyNext: typeof notifyJob;
  const notifyOn = (project: { id: string; name: string }, what: string) => {
    notifyNext = data.store.hooks.get(project.id) ? { projectId: project.id, project: project.name, what, tests: [] } : undefined;
  };

  /** Starts a job's items: a setup only after the once-per-site yes on an address not marked yours. */
  const startItems = (items: AppItem[], noAi: boolean, notify = false): string => {
    const told = notify ? notifyNext : undefined;
    notifyNext = undefined;
    // A setup makes things; on an address not marked yours, only after the once-per-site yes.
    const siteHost = new URL(items[0]!.url).host;
    if (items.some((it) => it.fixture) && !setupAllowed(host.outDir, siteHost)) throw new DataError(409, `${SETUP_NOT_CONFIRMED}: ${setupOkWords(siteHost)}`);
    if (host.busy()) throw new DataError(409, "A test is running: stop it first, or wait for it to end.");
    notifyJob = told;
    host.run(items, { noAi });
    // The run's own id comes with its `run` event once it is written; until then the job runs live on #/p/:pid/live.
    return `run_pending_${host.nextId()}`;
  };

  /** Schedules: the scheduler calls this only when nothing runs; saved steps only, no AI, every gate on. */
  const startScheduled = (job: ScheduledJob): string | undefined => {
    const project = data.store.project(job.projectId);
    const env = data.store.envFor(project.id, job.envId);
    const all = data.tests.list(project.id);
    const tests = "group" in job.target ? (data.store.groups(project.id).find((g) => g.id === (job.target as { group: string }).group)?.testIds ?? []).map((id) => all.find((t) => t.id === id)).filter((t): t is TestDef => Boolean(t)) : "test" in job.target ? all.filter((t) => t.id === (job.target as { test: string }).test) : all;
    if (!tests.length) throw new Error("This schedule has no tests to run.");
    // A turned-off test is never run by a schedule, even one made for that test alone.
    const on = tests.filter((t) => !isOff(t));
    if (!on.length) throw new Error(tests.length === 1 ? "This schedule's test is turned off: it wasn't run." : "Every test this schedule runs is turned off: none was run.");
    tests.splice(0, tests.length, ...on);
    // No run waits for a person: a sign-in that needs a code no one can read ends BLOCKED CODE_NEEDS_PERSON, never PASS.
    const items = tests.filter((t) => env.owned || env.signInOk || !t.account && !t.steps.some((s) => s.enabled && s.kind === "login")).map((t) => itemForTest(project, env, t, "scheduled"));
    if (!items.length) throw new Error("Every test here signs in, and you haven't said you sign in on this address.");
    const what = "group" in job.target ? `scheduled run of group ${data.store.groups(project.id).find((g) => g.id === (job.target as { group: string }).group)?.name ?? ""}`.trim() : "test" in job.target ? `scheduled run of ${tests[0]?.name ?? "a test"}` : "scheduled run of every test";
    notifyOn(project, what);
    notifyJob = notifyNext;
    notifyNext = undefined;
    host.run(items, { noAi: true });
    return undefined;
  };

  const plan = async (r: { project: { instructions?: string; context?: string }; env: Environment; goal: string }): Promise<PlanStep[]> => {
    if (!host.ai) throw new DataError(400, NEEDS_AI);
    if (host.busy()) throw new DataError(409, "A test is running: stop it first, or wait for it to end.");
    let out: Awaited<ReturnType<typeof planTest>> | undefined;
    let failed: string | undefined;
    const ai = host.ai;
    const j = host.begin("suggest", async (job) => {
      try {
        host.emit({ type: "phase", words: "Looking at the site to plan the steps" });
        job.browser = await host.launch(host.headed);
        const noted: AskTiming[] = [];
        // The notes as a run takes them: checked again here (a context.md edited by hand or pulled from git may be
        // over the limit or hold a secret), refused whole with why, never cut.
        // The project's notes as this environment gets them: no other host's "## <host>" section (knowledge.ts).
        const forEnv = r.project.context ? notesTextFor(r.project.context, r.env.url) : "";
        const notesWrong = forEnv ? notesProblem(forEnv, Object.values(host.vars)) : undefined;
        if (notesWrong) host.emit({ type: "phase", words: `Your notes about this site weren't used: ${notesWrong}` });
        const siteNotes = notesWrong || !forEnv ? undefined : forEnv;
        out = await planTest({ goal: r.goal, url: r.env.url, brain: aiBrain(timedAi(ai, noted, Date.now()), Object.keys(host.vars), host.measuredOnly ? { measuredOnly: true } : {}), browser: job.browser, allowHosts: host.allowHosts, vars: host.vars, mask: host.mask, ...(host.measuredOnly ? { measuredOnly: true } : {}), ...(r.project.instructions ? { instructions: r.project.instructions } : {}), ...(siteNotes ? { siteNotes } : {}) });
      } catch (error) {
        failed = job.abort.signal.aborted ? "Stopped." : host.mask(error instanceof Error ? error.message.split("\n")[0]! : String(error));
      }
    });
    await j.done;
    if (failed) throw new DataError(400, failed.replace(/^\w/, (c) => c.toUpperCase()));
    if (!out) throw new DataError(400, "Nothing was planned.");
    if (out.blocked) throw new DataError(400, `${out.blocked} stands in front of the start page, so nothing was planned. Context Machines never answers a bot check.`);
    return out.steps;
  };

  /** "Suggest tests": one look at the site (lookAt) and one AI ask (suggestTasks), as the terminal's --suggest. */
  const suggest = async (r: { env: Environment; goals: string[] }): Promise<{ goal: string; area: string }[]> => {
    if (!host.ai) throw new DataError(400, NEEDS_AI);
    if (host.busy()) throw new DataError(409, "A test is running: stop it first, or wait for it to end.");
    let tasks: { goal: string; area: string }[] = [];
    let failed: string | undefined;
    const ai = host.ai;
    const j = host.begin("suggest", async (job) => {
      try {
        host.emit({ type: "phase", words: "Looking at the site" });
        job.browser = await host.launch(host.headed);
        const look = await lookAt(r.env.url, { browser: job.browser, allowHosts: host.allowHosts });
        host.emit({ type: "phase", words: "Asking the AI for tests" });
        tasks = await suggestTasks(timedAi(ai, [], Date.now()), look, r.goals);
      } catch (error) {
        failed = job.abort.signal.aborted ? "Stopped." : error instanceof BotWalled ? (error.blockPage ? host.mask(error.message) : `${error.check} stands in front of the site, so nothing was suggested. Context Machines never answers a bot check.`) : host.mask(error instanceof Error ? error.message.split("\n")[0]! : String(error));
      }
    });
    await j.done;
    if (failed) throw new DataError(400, failed.replace(/^\w/, (c) => c.toUpperCase()));
    if (!tasks.length) throw new DataError(400, "The AI suggested no test a signed-out visitor can do safely here: describe one instead.");
    return tasks.map((t) => ({ goal: host.mask(t.goal), area: host.mask(t.area) }));
  };

  /** Discovery: one crawl job on the chosen environment's origin only; findings filed as issues. */
  const startExplore = async (r: StartExploreRequest): Promise<string> => {
    if (host.busy()) throw new DataError(409, "A test is running: stop it first, or wait for it to end.");
    const url = r.env.url;
    host.begin("run", async (j) => {
      const jobId = `j${host.nextId()}`;
      const id = `r${host.nextId()}`;
      const goal = "Explore the site and find bugs";
      const startedAt = new Date().toISOString();
      host.emit({ type: "job", id: jobId, explore: true, tests: [{ id, goal, url: publicUrl(url), area: "", replay: false }] });
      j.browser = await host.launch(host.headed);
      const { runsDir, runDir } = newRunDir(host.outDir, goal);
      host.runDirs.set(id, runDir);
      host.emit({ type: "test", id, at: Date.now(), safety: edgeProbing(url, true) ? "Signed out, on this local address only: it opens pages, presses buttons, and fills and sends the site's own forms with test values to find bugs. A sign-in, a payment, a message or a delete is never sent." : "Signed out, on this address only: it opens pages and presses buttons that only show things. Anything that would send, pay, post or delete is stopped before it goes." });
      let cast: Screencast | undefined;
      let report: ExploreRun;
      try {
        report = await explore({
          url, origins: [url], browser: j.browser, dir: runDir, limits: r.limits, mask: host.mask, signal: j.abort.signal,
          // Bug hunting with edge inputs: explore.ts runs it on a local or test host only, never on a real site.
          edgeProbes: true,
          onPage: async (page) => {
            cast = await screencast(page, (f) => host.emit({ type: "frame", id, jpeg: f.jpeg, url: publicUrl(host.mask(f.url)) || host.mask(f.url) }));
          },
          // The live screen has no step list for a crawl (pages are found as it goes): it shows each page and
          // finding as the phase line, and the full page list once the result comes.
          on: (e) => {
            const words = e.type === "phase" ? e.words : e.type === "page" ? `Page ${e.n}: ${e.path}` : e.type === "working" ? e.words : e.type === "finding" ? `Found: ${e.finding.title}` : "";
            if (words) host.emit({ type: "ev", id, e: { type: "phase", words } });
          },
        });
      } finally {
        await cast?.stop();
      }
      const result = exploreResult(report, url, startedAt);
      const summary = exploreSummary(report, [new URL(url).host]);
      writeRun(runsDir, runDir, result, { tokens: "no AI", totals: undefined });
      host.emit({ type: "result", id, result: { ...result, url: publicUrl(result.url) }, ...(result.video ? { video: host.fileUrl(id, result.video) } : {}), report: host.fileUrl(id, "report.html"), shots: {}, stepUrls: {}, folder: relative(process.cwd(), runDir) || runDir, tokens: "no AI", summary });
      written(id, runDir, { source: "explore", envId: r.env.id, findings: report.findings, log: report.log });
      host.emit({ type: "jobEnd", id: jobId, ms: report.ms, summary, counts: { [result.verdict]: 1 }, replay: false, sites: 1, stuck: [] });
    });
    return `run_pending_${host.nextId()}`;
  };

  // `ui --out <dir>`: the project in the folder the server started in has its runs there.
  OUT_DIRS.set(resolve(host.projectDir), host.outDir);
  const data = createDataApi({
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    dataDir: join(host.outDir, "app"),
    defaultDir: host.projectDir,
    // Owned is read live from accounts.ts, never trusted from the page or the file.
    isOwned: (outDir, hostName) => isMine(outDir, hostName),
    // Accounts may sign in: owned, or the person said it's their own account there (signin-ok.json). Never "owned".
    isSignInOk: (outDir, hostName) => signInAllowed(outDir, hostName),
    // The once-per-site yes for a test's setup (setup-ok.json), said in the app.
    setupOk: (env) => markSetupOk(host.outDir, new URL(env.url).host),
    // A draft of the setup from the site's refusal; the editor shows it, nothing runs by itself.
    draftSetup: async (goal, refusal) => {
      if (!host.ai) throw new DataError(400, NEEDS_AI);
      try {
        return await draftSetup(timedAi(host.ai, [], Date.now()), goal, host.mask(refusal));
      } catch (error) {
        throw new DataError(400, host.mask(error instanceof Error ? error.message.split("\n")[0]! : String(error)).replace(/^\w/, (c) => c.toUpperCase()));
      }
    },
    secrets: () => ({ ...host.vars }),
    accounts: (p, env) => {
      const url = env?.url ?? p.url;
      const v = host.accountsView(url);
      if (!v.ok || !v.accounts) return [];
      return v.accounts.map((a): AccountSummary => {
        const age = sessionAge(sessionPathFor(host.outDir, url, a.label));
        return { label: a.label, host: v.host ?? "", firstStep: a.first, ...(a.whenToUse ? { whenToUse: a.whenToUse } : {}), ...(age === undefined ? {} : { session: { ageMs: age, fresh: age < SESSION_MAX_AGE_MS } }), ...(a.first === "password" && !a.set.password ? { problem: "No password stored" } : {}) };
      });
    },
    setup: async () => ({
      ai: host.ai ? { via: host.ai.via, ready: true, words: `Using ${host.ai.via}.` } : { via: null, ready: false, words: NO_AI_WORDS },
      browser: browserReady(),
      ...(practice ? { practiceUrl: practice.url } : {}),
    }),
    plan: (r) => plan(r),
    suggest: (r) => suggest(r),
    own: (r) => {
      if (!host.accountsChange) throw new DataError(501, "Marking a site as yours isn't wired into this server yet.");
      const [status, body] = host.accountsChange("mine", { url: r.env.url, yes: true });
      if (status !== 200) throw new DataError(status, String((body as { error?: string }).error ?? "It couldn't be marked as yours."));
    },
    signInSetup: (r) => {
      if (!host.accountsChange) throw new DataError(501, "Set up sign-in isn't wired into this server yet.");
      const [status, body] = host.accountsChange("setup", { url: r.env.url, label: r.label });
      if (status !== 200) throw new DataError(status, String((body as { error?: string }).error ?? "It couldn't start."));
    },
    signInOk: (r) => {
      if (!host.accountsChange) throw new DataError(501, "Confirming your own account isn't wired into this server yet.");
      const [status, body] = host.accountsChange("signin-ok", { url: r.env.url, yes: true });
      if (status !== 200) throw new DataError(status, String((body as { error?: string }).error ?? "It couldn't be confirmed."));
    },
    saveAccount: (r) => {
      if (!host.accountsChange) throw new DataError(501, "Adding an account isn't wired into this server yet.");
      const said = (x: [number, unknown]) => {
        if (x[0] !== 200) throw new DataError(x[0], String((x[1] as { error?: string }).error ?? "It couldn't be saved."));
      };
      said(host.accountsChange("save", { url: r.env.url, label: r.label, first: "password", ...(r.username ? { username: r.username } : {}) }));
      if (r.password) said(host.accountsChange("secret", { url: r.env.url, label: r.label, field: "password", value: r.password }));
    },
    startRun: (r) => startRun(r),
    explore: (r) => startExplore(r),
    stop: () => host.stop(),
    // "Set up sign-in": the person's Done or Give up for the window on their computer. Nothing else.
    handover: {
      done: async (id) => {
        if (!handOver.done(id).ok) throw new DataError(409, "That sign-in setup is no longer waiting for you.");
      },
      cancel: async (id) => {
        if (!handOver.cancel(id).ok) throw new DataError(409, "That sign-in setup is no longer waiting for you.");
      },
    },
    runner: { busy: () => host.busy(), start: (j) => startScheduled(j) },
    // The data layer's `run` event carries the app run id as its id; ui-server sends its own with the live test id (written()).
    emit: (e) => {
      if (e.type !== "run") host.emit(e as never);
    },
  });

  /** After a run's result.json is written: index it, file its issues, keep the cards' clicks, tell the page. */
  const written = (liveId: string, runDir: string, meta: { source?: RunSource; testId?: string; envId?: string; plan?: PlanStep[]; findings?: ExploreFinding[]; log?: AppLogEntry[]; aiAsks?: number; verdict?: "flaky" }) => {
    // A saved test's run is titled with the test's name, as the Tests list shows it, not its goal.
    let name: string | undefined;
    try {
      name = meta.testId ? data.tests.get(meta.testId).test.name : undefined;
    } catch {
      name = undefined;
    }
    try {
      const { summary } = data.onRunWritten(runDir, { source: meta.source ?? "manual", ...(name ? { name } : {}), ...(meta.testId ? { testId: meta.testId } : {}), ...(meta.envId ? { envId: meta.envId } : {}), ...(meta.plan ? { plan: meta.plan } : {}), ...(meta.findings ? { findings: meta.findings } : {}), ...(meta.log?.length ? { log: meta.log } : {}), ...(meta.aiAsks !== undefined ? { aiAsks: meta.aiAsks } : {}), ...(meta.verdict ? { verdict: meta.verdict } : {}) });
      if (!summary) return undefined;
      host.emit({ type: "run", id: liveId, summary });
      if (summary.verdict === "fail" && opts.notify && data.store.settings().notifyOnFail) opts.notify("A test failed", `${summary.name}: ${summary.reason ?? "it failed"}`);
      return summary;
    } catch {
      // The run is on disk either way; the app's index catches up on its next read.
      return undefined;
    }
  };

  return {
    data,
    handOver,
    /** ui-server's run(), for an item with cards: runs them as they are (runPlan), the result with every card. */
    runCards(t: AppItem) {
      return async (o: RunOptions): Promise<RunOutcome> => {
        const { saved: _saved, ...rest } = o;
        const { cards, signInWords, skipped } = signedInFirst(t.cards!, t.as);
        const out = await runPlan({ ...rest, cards, ...(signInWords ? { signInWords } : {}), ...(t.previous ? { previous: t.previous } : {}) });
        t.planRun = out.plan;
        // The steps before the login card weren't switched off by the person: they were passed by signing in first.
        // (A test planned again from its goal shows the new plan's steps: no card was skipped in it.)
        const shown = skipped.size && !out.replanned ? { ...out.shown, steps: out.shown.steps.map((st, i) => (skipped.has(i) ? { ...st, reason: `not run: the test signed in as ${t.as} before it started` } : st)) } : out.shown;
        if (out.replanned) t.replanned = true;
        const { shown: _shown, plan: _plan, replanned: _replanned, ...outcome } = out;
        return { ...outcome, result: shown };
      };
    },
    /**
     * Extra run options by their engine names (onLog, onProtection). A run never waits for a
     * person: a check, a code or a link ends it BLOCKED, whoever is watching, as a schedule's would.
     */
    runExtras(liveId: string, t: AppItem): object {
      // The project's "doesn't keep data across reloads" setting (a demo or prototype): its runs skip the reopen check.
      const noReload = Boolean(t.envId && data.store.projects().some((p) => p.noReloadCheck && p.envs.some((e) => e.id === t.envId)));
      return {
        ...(noReload ? { noReloadCheck: true } : {}),
        // Masks its lines; masked again here (--var values) before they reach the page or the replay.
        onLog: (entry: AppLogEntry) => host.emit({ type: "log", id: liveId, entry: { ...entry, text: host.mask(String(entry.text ?? "")), ...(entry.url ? { url: host.mask(entry.url) } : {}) } }),
        onProtection: (finding: ProtectionFinding) => host.emit({ type: "protection", id: liveId, finding }),
      };
    },
    /** After writeRun in ui-server's job loop. */
    afterRun(liveId: string, t: AppItem, runDir: string, result: TestResult, save: RunOutcome["save"], aiAsks?: number, extra?: { flaky?: boolean }) {
      // A test planned again from its goal (its saved clicks were recorded under older rules and couldn't do
      // what its cards say) that passed: its cards become the new plan's steps, with their clicks, so the
      // next run replays them with no AI. Its name and the account it signs in as are kept.
      if (t.testId && t.replanned && save && result.verdict === "pass") {
        try {
          data.tests.takePlan(t.testId, save.steps, save.planRules, undefined, save.notes);
        } catch {
          // a learned test (not held by the app) has its new steps in its own file, already written
        }
      } else if (t.testId && t.planRun && save && result.verdict === "pass") {
      // A pass keeps the cards' new clicks with the test (by card id), so the next run replays them.
        const byCard: Record<string, unknown[]> = {};
        for (const [k, cardIndex] of t.planRun.order.entries()) {
          const card = t.cards?.[cardIndex];
          const actions = save.steps[k]?.actions;
          if (card && actions) byCard[card.id] = actions;
        }
        try {
          data.tests.takeActions(t.testId, byCard);
        } catch {
          // a learned test (not held by the app) keeps its clicks in its own file, already written
        }
      }
      const log = (result as TestResult & { log?: AppLogEntry[] }).log;
      const summary = written(liveId, runDir, { ...(t.source ? { source: t.source } : {}), ...(t.testId ? { testId: t.testId } : {}), ...(t.envId ? { envId: t.envId } : {}), ...(t.cards && !t.replanned ? { plan: t.cards } : {}), ...(log ? { log } : {}), ...(aiAsks !== undefined ? { aiAsks } : {}), ...(extra?.flaky ? { verdict: "flaky" as const } : {}) });
      // A setup's own run isn't a test of its own: the test it was for says BLOCKED TEST_SETUP_FAILED when it didn't pass.
      if (notifyJob && !t.fixture) {
        const verdict: NotifyTest["verdict"] = summary ? (summary.status === "cancelled" ? "stopped" : (summary.verdict ?? "couldnt_run")) : result.verdict;
        const entry: NotifyTest = { name: summary?.name ?? t.goal.slice(0, 80), verdict, ...(summary?.reason ? { reason: summary.reason } : {}), ...(summary?.dir ? { folder: summary.dir } : { folder: relative(host.projectDir, runDir) || runDir }) };
        const ids = (notifyJob.ids ??= []);
        const key = `${liveId}\u0000${t.goal}`;
        const at = ids.indexOf(key);
        if (at >= 0) notifyJob.tests[at] = entry;
        else {
          ids[notifyJob.tests.length] = key;
          notifyJob.tests.push(entry);
        }
      }
    },
    /**
     * After ui-server's job ends (its jobEnd): the project's webhook is told, when the job was one to tell
     * (a schedule, a group, Run all, Run failed) and its "when" says so. Tests not run (stopped, a bot
     * check, a group that stops at the first failure) are counted as not run. Never waits, never throws:
     * a message that couldn't be sent is said once on the page, and changes no verdict.
     */
    jobEnded(o: { notRun?: { name: string; why: string }[]; couldNot?: { name: string; why: string }[] } = {}): Promise<void> {
      const j = notifyJob;
      notifyJob = undefined;
      if (!j) return Promise.resolve();
      for (const t of o.couldNot ?? []) j.tests.push({ name: t.name.slice(0, 80), verdict: "couldnt_run", reason: t.why });
      for (const t of o.notRun ?? []) j.tests.push({ name: t.name.slice(0, 80), verdict: "not_run", reason: t.why });
      const hook = data.store.hooks.get(j.projectId);
      if (!hook || !shouldNotify({ project: j.project, what: j.what, tests: j.tests }, hook.when)) return Promise.resolve();
      const what = j.what.charAt(0).toUpperCase() + j.what.slice(1);
      return sendNotify(hook.url, { project: j.project, what, tests: j.tests }, opts.fetch ? { fetch: opts.fetch } : {}).then((r) => {
        if (!r.ok) host.emit({ type: "notify", projectId: j.projectId, sent: false, host: r.host, words: r.words, at: Date.now() });
      }, () => undefined);
    },
    /** The folder of an app run id (run_…), for /files/<token>/<runId>/<name>. */
    dirOf(runId: string): string | undefined {
      if (!/^run_[0-9a-f]{12}$/.test(runId)) return undefined;
      try {
        return data.history.locate(runId).dir;
      } catch {
        return undefined;
      }
    },
    start() {
      data.scheduler.start();
    },
    async close() {
      data.scheduler.stop();
      await practice?.close().catch(() => {});
    },
  };
}

export type App = ReturnType<typeof createApp>;
