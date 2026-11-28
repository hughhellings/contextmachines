/**
 * An in-memory stand-in for the data layer's Handlers, for the shell's own tests and screenshots. It
 * follows the contract's shapes and rules (labels only for accounts, 4,000-character instructions,
 * schedules with AI "none", no GET starts work). It never runs a browser or asks an AI.
 */
import { checkTrackers } from "../../data/tracker.ts";
import type { AccountSummary, AppSchedule, AppSettings, EnvKind, Environment, Group, Handlers, Issue, IssueStatus, Project, RunRecord, RunSummary, SetupState, TestDef } from "../../contracts.ts";

export interface FakeState {
  setup: SetupState;
  projects: Project[];
  tests: TestDef[];
  runs: RunRecord[];
  issues: Issue[];
  accounts: Record<string, AccountSummary[]>;
  groups: Group[];
  schedules: AppSchedule[];
  /** Project files by project id (names and sizes; the bytes as the page sent them, base64). */
  files: Record<string, { name: string; bytes: number; data: string }[]>;
  settings: AppSettings;
  /** Each project's webhook address as the page sent it (never sent back: the project shows its host only). */
  hooks: Record<string, string>;
  /** Projects a test message was sent for. */
  hookTests: string[];
  /** POSTs that would start work, as asked: the test reads these. */
  started: { route: string; body: unknown }[];
  busy: boolean;
}

let n = 0;
const id = (p: string) => `${p}_${(++n).toString(16).padStart(12, "0")}`;
const iso = (minsAgo: number, now = Date.now()) => new Date(now - minsAgo * 60_000).toISOString();

export function kindOf(url: string): EnvKind {
  const h = new URL(url).hostname;
  if (h === "localhost" || /^127\./.test(h) || /\.(localhost|test)$/.test(h)) return "local";
  if (/(^|\.)(staging|dev|qa|preview)[.-]/.test(h)) return "staging";
  return "production";
}

function newProject(url: string, kind: EnvKind, name?: string): Project {
  const u = new URL(url);
  const env: Environment = { id: id("env"), name: kind === "local" ? "Local" : kind === "staging" ? "Staging" : "Production", url: u.toString(), kind, owned: kind === "local", signInOk: kind === "local", default: true };
  const at = new Date().toISOString();
  return { id: id("prj"), name: name || u.host, url: env.url, envs: [env], ai: "claude-code", dir: "/tmp/fake/" + u.host, createdAt: at, updatedAt: at };
}

export function seedState(o: { ai?: boolean; empty?: boolean; now?: number } = {}): FakeState {
  const now = o.now ?? Date.now();
  const s: FakeState = {
    setup: {
      ai: o.ai === false ? { via: null, ready: false, words: "Neither Claude Code nor Codex is signed in on this computer." } : { via: "Claude Code", ready: true, words: "Signed in. New tests use your plan: $0 extra." },
      browser: { ready: true, words: "Chromium is installed." },
      practiceUrl: "http://127.0.0.1:4310/",
    },
    projects: [], tests: [], runs: [], issues: [], accounts: {}, groups: [], schedules: [], files: {}, hooks: {}, hookTests: [],
    settings: { notifyOnFail: true, confirmProduction: true },
    started: [], busy: false,
  };
  if (o.empty) return s;
  const shop = newProject("http://127.0.0.1:4310/", "local", "Practice shop");
  shop.envs.push({ id: id("env"), name: "Staging", url: "https://staging.shop.example/", kind: "staging", owned: false, signInOk: false });
  const docs = newProject("https://docs.example.com/", "production", "Docs site");
  s.projects.push(shop, docs);
  const mk = (name: string, steps: number): TestDef => ({
    id: id("tst"), projectId: shop.id, name, goal: name, origin: "describe", createdAt: iso(3000, now), updatedAt: iso(60, now),
    steps: Array.from({ length: steps }, (_, i) => ({ id: "s" + (i + 1), title: "Step " + (i + 1), intent: "do step " + (i + 1), check: { kind: "none" }, kind: "act", checkMode: "measured", enabled: true }) as TestDef["steps"][number]),
  });
  const login = mk("Login works", 3);
  const checkout = mk("Checkout in test mode", 5);
  const search = mk("Search finds a product", 4);
  s.tests.push(login, checkout, search);
  const run = (t: TestDef, mins: number, extra: Partial<RunSummary>): RunRecord => {
    const summary: RunSummary = { id: id("run"), projectId: shop.id, testId: t.id, name: t.name, url: shop.url, status: "completed", source: "manual", startedAt: iso(mins, now), ms: 12_000, steps: t.steps.length, passed: t.steps.length, replay: true, aiAsks: 0, dir: "contextmachines/runs/x", ...extra };
    return {
      summary,
      result: {
        goal: t.goal, url: shop.url, verdict: summary.verdict === "flaky" || !summary.verdict ? "not_sure" : summary.verdict, passed: summary.passed, ms: summary.ms || 0, startedAt: summary.startedAt, actions: 3, friction: [],
        steps: t.steps.map((st, i) => ({ n: i + 1, title: st.title, intent: st.intent, check: st.check, verdict: i < summary.passed ? "passed" : "failed", reason: i < summary.passed ? undefined : summary.reason, actions: [], ms: 1000, at: i * 3 })),
      },
    };
  };
  s.runs.push(
    run(login, 2, { verdict: "pass" }),
    run(checkout, 40, { verdict: "fail", passed: 2, reason: "Expected \"Order placed\", found \"Payment failed\"", replay: false, aiAsks: 3, ms: 48_000 }),
    run(search, 60 * 26, { verdict: "flaky", passed: 4, reason: "Passed on the second try" }),
    run(login, 60 * 30, { verdict: "blocked", blockedGroup: "bot_wall", reason: "Cloudflare's bot check stayed in the way", passed: 0 }),
    run(checkout, 60 * 50, { status: "cancelled", verdict: undefined, passed: 1, reason: "Stopped by you" }),
    run(search, 60 * 72, { verdict: "pass", judged: true, source: "scheduled" }),
    run(search, 60 * 80, { verdict: "not_sure", passed: 3, reason: "The check named words the page never showed" }),
  );
  login.last = s.runs[0]!.summary;
  login.passRate = 1;
  checkout.last = s.runs[1]!.summary;
  checkout.passRate = 0.5;
  s.issues.push(
    { id: id("iss"), projectId: shop.id, key: "http_error POST /api/cart 500", kind: "http_error", title: "500 on POST /api/cart", severity: 4, status: "open", firstSeen: iso(300, now), lastSeen: iso(40, now), count: 3, occurrences: [] },
    { id: id("iss"), projectId: shop.id, key: "friction continue covered", kind: "friction", title: "\"Continue\" is covered by the cookie banner", severity: 2, status: "open", firstSeen: iso(2000, now), lastSeen: iso(1500, now), count: 1, occurrences: [] },
    { id: id("iss"), projectId: shop.id, key: "console x", kind: "console_error", title: "TypeError: cart is undefined", severity: 3, status: "resolved", firstSeen: iso(5000, now), lastSeen: iso(4000, now), count: 2, occurrences: [] },
  );
  s.accounts[shop.id] = [
    { label: "demo", host: "127.0.0.1:4310", firstStep: "password", session: { ageMs: 25 * 60_000, fresh: true } },
    { label: "admin", host: "127.0.0.1:4310", firstStep: "email-code", problem: "No password stored" },
  ];
  s.groups.push({ id: id("grp"), projectId: shop.id, name: "Smoke", testIds: [login.id, search.id] });
  s.schedules.push({ id: id("sch"), projectId: shop.id, preset: "weekdays", cron: "0 9 * * 1-5", timeZone: "Europe/London", target: { all: true }, ai: "none", enabled: true, createdAt: iso(5000, now), lastFired: iso(600, now) });
  return s;
}

const ok = <T extends object>(body: T, status = 200) => ({ status, body: { ok: true as const, ...body } });
const err = (error: string, status = 400, extra: { busy?: boolean } = {}) => ({ status, body: { ok: false as const, error, ...extra } });

export function fakeHandlers(s: FakeState): Handlers {
  const project = (pid: string) => s.projects.find((p) => p.id === pid);
  const start = (route: string, body: unknown) => {
    if (s.busy) return err("A test is running. Wait for it or stop it first.", 409, { busy: true });
    s.started.push({ route, body });
    return ok({ runId: id("run") }, 202);
  };
  return {
    "GET /api/setup": async () => ok(s.setup),
    "GET /api/projects": async () => ok({ projects: s.projects }),
    "POST /api/projects": async (_p, b) => {
      let u: URL;
      try { u = new URL(String(b && b.url)); } catch { return err("That isn't a website address."); }
      if (u.protocol !== "http:" && u.protocol !== "https:") return err("Only http and https addresses.");
      if (u.username || u.password) return err("No user name or password in the address.");
      const p = newProject(u.toString(), b.kind || kindOf(u.toString()), b.name);
      s.projects.push(p);
      s.accounts[p.id] = [];
      return ok({ project: p }, 201);
    },
    "GET /api/projects/:id": async (p) => { const x = project(p.id); return x ? ok({ project: x }) : err("No such project.", 404); },
    "POST /api/projects/:id": async (p, b) => {
      const x = project(p.id);
      if (!x) return err("No such project.", 404);
      if (b.instructions !== undefined && b.instructions.length > 4000) return err("Agent instructions can be 4,000 characters at most.");
      if (b.context !== undefined && b.context.length > 4000) return err("What the tester should know about this site can be at most 4,000 characters.");
      if (b.context !== undefined && /\b(password|passwd|pwd|secret|token|api[ _-]?key)\b\s*[:=]\s*\S{4,}/i.test(b.context)) return err("These notes look like they hold a password, key or token. Passwords, keys and tokens never go here: keep them under Accounts.");
      if (b.context !== undefined && !b.context.trim()) { delete x.context; delete b.context; }
      if (b.trackers !== undefined) {
        // The data layer's own check (owner/repo, an https Jira site, a Linear team key).
        try { const t = checkTrackers(b.trackers); if (t) x.trackers = t; else delete x.trackers; } catch (e) { return err(e instanceof Error ? e.message : String(e)); }
        delete b.trackers;
      }
      if (b.envs) {
        if (!b.envs.length) return err("A project needs at least one environment.");
        if (b.envs.filter((e) => e.default).length !== 1) return err("Exactly one environment is the default.");
        // owned is the server's ownership check: what the page sends is not trusted.
        b.envs = b.envs.map((e) => ({ ...e, owned: x.envs.find((o) => o.id === e.id)?.owned ?? kindOf(e.url) === "local", signInOk: x.envs.find((o) => o.id === e.id)?.signInOk ?? kindOf(e.url) === "local" }));
      }
      Object.assign(x, b, { updatedAt: new Date().toISOString() });
      // As the data layer: "" clears the default account.
      if (b.defaultAccount === "") delete x.defaultAccount;
      if (b.noReloadCheck === false) delete x.noReloadCheck;
      const def = x.envs.find((e) => e.default);
      if (def) x.url = def.url;
      return ok({ project: x });
    },
    "POST /api/projects/:id/delete": async (p) => { s.projects = s.projects.filter((x) => x.id !== p.id); return ok({}); },
    "GET /api/projects/:id/tests": async (p) => ok({ tests: s.tests.filter((t) => t.projectId === p.id) }),
    "GET /api/projects/:id/runs": async (p) => ok({ runs: s.runs.filter((r) => r.summary.projectId === p.id).map((r) => r.summary), skipped: [] }),
    "GET /api/runs/:id": async (p) => { const r = s.runs.find((x) => x.summary.id === p.id); return r ? ok({ run: r }) : err("No such run.", 404); },
    "POST /api/runs": async (_p, b) => start("POST /api/runs", b),
    "POST /api/explore": async (_p, b) => {
      const x = project(b.projectId);
      const env = x && (x.envs.find((e) => e.id === b.envId) || x.envs.find((e) => e.default));
      if (env && env.kind === "production" && s.settings.confirmProduction && !b.confirmedProduction) return err("Exploring a production site needs one confirm.", 409);
      return start("POST /api/explore", b);
    },
    "POST /api/stop": async () => ok({ stopped: false }),
    "GET /api/projects/:id/issues": async (p) => {
      const list = s.issues.filter((i) => i.projectId === p.id);
      const counts: Record<IssueStatus, number> = { open: 0, resolved: 0, false_positive: 0 };
      for (const i of list) counts[i.status]++;
      return ok({ issues: list, counts });
    },
    "GET /api/projects/:id/accounts": async (p) => ok({ accounts: s.accounts[p.id] || [] }),
    "POST /api/projects/:id/signin-ok": async (p, b) => {
      const x = project(p.id);
      if (!x) return err("No such project.", 404);
      if (b.yes !== true) return err("Say yes to confirm it's your own account there.", 403);
      const env = x.envs.find((e) => e.id === b.envId);
      if (!env) return err("No such environment.", 404);
      env.signInOk = true;
      return ok({ project: x });
    },
    "GET /api/projects/:id/files": async (p) => ok({ files: (s.files[p.id] ?? []).map((f) => ({ name: f.name, bytes: f.bytes })) }),
    "POST /api/projects/:id/files": async (p, b) => {
      const name = String(b.name).split(/[\\/]/).pop()!.replace(/[^A-Za-z0-9 ._-]/g, "-");
      const list = (s.files[p.id] ??= []).filter((f) => f.name !== name);
      list.push({ name, bytes: Math.floor((String(b.data).length * 3) / 4), data: String(b.data) });
      s.files[p.id] = list.sort((x, y) => x.name.localeCompare(y.name));
      return ok({ files: s.files[p.id]!.map((f) => ({ name: f.name, bytes: f.bytes })), name }, 201);
    },
    "POST /api/projects/:id/files/delete": async (p, b) => {
      s.files[p.id] = (s.files[p.id] ?? []).filter((f) => f.name !== b.name);
      return ok({ files: s.files[p.id]!.map((f) => ({ name: f.name, bytes: f.bytes })) });
    },
    "POST /api/projects/:id/notify": async (p, b) => {
      const x = project(p.id);
      if (!x) return err("No such project.", 404);
      if (b.url === null || b.url === "") { delete s.hooks[p.id]; delete x.notify; return ok({ project: x }); }
      if (b.url === undefined) {
        if (!x.notify) return err("Save a webhook address first.");
        if (b.when) x.notify = { ...x.notify, when: b.when };
        return ok({ project: x });
      }
      let u: URL;
      try { u = new URL(String(b.url)); } catch { return err("That isn't a web address: paste the webhook's whole address, starting https://"); }
      if (u.protocol !== "https:") return err("A webhook address must start with https://");
      s.hooks[p.id] = u.href;
      x.notify = { host: u.host, kind: u.hostname === "hooks.slack.com" ? "slack" : u.hostname === "discord.com" ? "discord" : "json", when: b.when ?? x.notify?.when ?? "failures" };
      return ok({ project: x });
    },
    "POST /api/projects/:id/notify/test": async (p) => {
      const x = project(p.id);
      if (!x || !x.notify) return err("Save a webhook address first.");
      s.hookTests.push(p.id);
      return ok({ host: x.notify.host });
    },
    "GET /api/projects/:id/groups": async (p) => ok({ groups: s.groups.filter((g) => g.projectId === p.id) }),
    "GET /api/projects/:id/schedules": async (p) => ok({ schedules: s.schedules.filter((x) => x.projectId === p.id) }),
    "POST /api/projects/:id/schedules": async (p, b) => {
      const preset = b.preset;
      const cron = preset === "hourly" ? "0 * * * *" : preset === "daily" ? "0 9 * * *" : preset === "weekdays" ? "0 9 * * 1-5" : String(b.cron || "");
      if (cron.trim().split(/\s+/).length !== 5) return err("A cron line has 5 parts.");
      try { new Intl.DateTimeFormat("en", { timeZone: b.timeZone }); } catch { return err("Unknown time zone: " + b.timeZone); }
      const sc: AppSchedule = { id: id("sch"), projectId: p.id, preset, cron, timeZone: b.timeZone, target: b.target, envId: b.envId, ai: "none", enabled: b.enabled, createdAt: new Date().toISOString() };
      s.schedules.push(sc);
      return ok({ schedule: sc }, 201);
    },
    "POST /api/schedules/:id/delete": async (p) => { s.schedules = s.schedules.filter((x) => x.id !== p.id); return ok({}); },
    "GET /api/settings": async () => ok({ settings: s.settings }),
    "POST /api/settings": async (_p, b) => {
      if (typeof b.notifyOnFail === "boolean") s.settings.notifyOnFail = b.notifyOnFail;
      if (typeof b.confirmProduction === "boolean") s.settings.confirmProduction = b.confirmProduction;
      return ok({ settings: s.settings });
    },
  };
}
