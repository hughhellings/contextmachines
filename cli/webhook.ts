/**
 * Results to a team channel (such as Slack or Discord): one webhook address, a short
 * message at the end of a scheduled run, a group run, Run all or a saved-test suite in the terminal.
 *
 * The address is a secret (anyone who has it can post to the channel): it is never printed in full,
 * never written into a run folder or a result, and the page only ever sees its host. The message holds
 * the project's name, the counts, each test that didn't pass with its one-line reason (already masked
 * in the result) and its local run folder: never a typed value, a token, the app's address or page text.
 *
 * Sent with fetch and a short timeout. A message that can't be sent is said once and changes nothing
 * else: not a verdict, not an exit code.
 */
import { redact } from "./report.ts";

export type HookKind = "slack" | "discord" | "json";
/** "failures": only when a test didn't pass (or wasn't run); "every": after every such run. */
export type NotifyWhen = "failures" | "every";
export const NOTIFY_WHENS: readonly NotifyWhen[] = ["failures", "every"];
export const NOTIFY_TIMEOUT_MS = 5000;
/** The most tests listed by name in one message; the rest are counted. */
export const NOTIFY_LIST_MAX = 15;

/** One test's end, as the message tells it. */
export interface NotifyTest {
  name: string;
  verdict: "pass" | "fail" | "not_sure" | "blocked" | "flaky" | "stopped" | "couldnt_run" | "not_run";
  /** One line, masked already (a result's reason); masked and cut again here. */
  reason?: string;
  /** The run's local folder ("contextmachines/runs/…"): a path on the person's computer, no link. */
  folder?: string;
}

export interface NotifyReport {
  /** The project's name. */
  project: string;
  /** What ran: "Scheduled run", "Group Checkout", "Run all", "Saved tests". */
  what: string;
  tests: NotifyTest[];
  /** Turned off, so not run: counted apart, never as a pass or a failure. */
  off?: number;
}

const LOOPBACK = /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])$/i;
const SLACK = /^hooks\.slack(?:-gov)?\.com$/i;
const DISCORD = /^(?:(?:ptb|canary)\.)?discord(?:app)?\.com$/i;

/** A webhook address checked: https (http only to this computer, a relay), no user:pass, and its kind. */
export function checkWebhook(raw: unknown): { url: string; kind: HookKind } | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Give the webhook's address, like https://hooks.slack.com/services/…" };
  const text = raw.trim();
  if (text.length > 2000) return { error: "That webhook address is too long." };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { error: "That isn't a web address: paste the webhook's whole address, starting https://" };
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK.test(u.hostname))) return { error: "A webhook address must start with https://" };
  if (u.username || u.password) return { error: "Take the user name and password out of the webhook address." };
  return { url: u.href, kind: kindOfHook(u) };
}

export function kindOfHook(u: URL | string): HookKind {
  const url = typeof u === "string" ? new URL(u) : u;
  if (SLACK.test(url.hostname)) return "slack";
  if (DISCORD.test(url.hostname) && url.pathname.startsWith("/api/webhooks/")) return "discord";
  return "json";
}

/** All of a webhook address that may be shown: its host. */
export function hookHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "the webhook";
  }
}

const didntPass = (t: NotifyTest) => t.verdict !== "pass";

/** Whether this run's message goes: every run, or only one where a test didn't pass. A run of nothing never does. */
export function shouldNotify(r: NotifyReport, when: NotifyWhen): boolean {
  if (!r.tests.length) return false;
  return when === "every" || r.tests.some(didntPass);
}

export function notifyCounts(r: NotifyReport) {
  const n = (v: NotifyTest["verdict"]) => r.tests.filter((t) => t.verdict === v).length;
  return { passed: n("pass"), failed: n("fail"), notSure: n("not_sure"), blocked: n("blocked"), flaky: n("flaky"), stopped: n("stopped"), couldNot: n("couldnt_run"), notRun: n("not_run"), ...(r.off ? { off: r.off } : {}) };
}

/** One line of text from a run, safe to post: masked again, no control characters, one line, cut. */
function line(text: string | undefined, max: number): string {
  // eslint-disable-next-line no-control-regex
  const one = redact(String(text ?? "")).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

const VERDICT_WORDS: Record<NotifyTest["verdict"], string> = { pass: "PASS", fail: "FAIL", not_sure: "NOT SURE", blocked: "BLOCKED", flaky: "FLAKY", stopped: "STOPPED", couldnt_run: "COULDN'T RUN", not_run: "NOT RUN" };

/** "3 passed · 1 failed · 0 not sure · 0 blocked · 0 flaky", plus the others when there are some. */
export function countsLine(r: NotifyReport): string {
  const c = notifyCounts(r);
  const parts = [`${c.passed} passed`, `${c.failed} failed`, `${c.notSure} not sure`, `${c.blocked} blocked`, `${c.flaky} flaky`];
  if (c.stopped) parts.push(`${c.stopped} stopped`);
  if (c.couldNot) parts.push(`${c.couldNot} couldn't run`);
  if (c.notRun) parts.push(`${c.notRun} not run`);
  if (c.off) parts.push(`${c.off} turned off`);
  return parts.join(" · ");
}

/** The message as plain lines: a title, the counts, and each test that didn't pass. */
export function notifyLines(r: NotifyReport): { title: string; counts: string; tests: string[]; more: number } {
  const bad = r.tests.filter(didntPass);
  const shown = bad.slice(0, NOTIFY_LIST_MAX);
  const verdictOf = (t: NotifyTest) => VERDICT_WORDS[t.verdict];
  return {
    title: `${line(r.project, 80)} · ${line(r.what, 120)}${!r.tests.length ? "" : bad.length ? `: ${bad.length} of ${r.tests.length} didn't pass` : `: all ${r.tests.length} passed`}`,
    counts: countsLine(r),
    tests: shown.map((t) => `${verdictOf(t)} ${line(t.name, 100)}${t.reason ? `: ${line(t.reason, 200)}` : ""}${t.folder ? ` (${line(t.folder, 160)})` : ""}`),
    more: bad.length - shown.length,
  };
}

/** Slack's own escaping: & < > only, so a reason can't turn into a link or an @channel. */
const slackSafe = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The body to POST for this kind of webhook. */
export function notifyPayload(kind: HookKind, r: NotifyReport): Record<string, unknown> {
  const m = notifyLines(r);
  const listed = [...m.tests, ...(m.more > 0 ? [`and ${m.more} more`] : [])];
  if (kind === "slack") {
    const text = [`*${slackSafe(m.title)}*`, slackSafe(m.counts), ...listed.map((t) => `• ${slackSafe(t)}`)].join("\n");
    return { text, unfurl_links: false, unfurl_media: false };
  }
  if (kind === "discord") {
    // Discord takes 2,000 characters: the tests that fit, then how many more.
    let content = `**${m.title}**\n${m.counts}`;
    let i = 0;
    for (; i < m.tests.length; i++) {
      const next = `\n- ${m.tests[i]}`;
      if (content.length + next.length > 1950) break;
      content += next;
    }
    const left = m.tests.length - i + m.more;
    if (left > 0) content += `\n- and ${left} more`;
    // No @everyone, @here, role or user ping from a test's name or reason.
    return { content, username: "Context Machines", allowed_mentions: { parse: [] } };
  }
  const bad = r.tests.filter(didntPass).slice(0, 100);
  return {
    source: "contextmachines",
    project: line(r.project, 80),
    what: line(r.what, 80),
    counts: notifyCounts(r),
    summary: m.counts,
    failed: bad.map((t) => ({ name: line(t.name, 100), verdict: t.verdict, ...(t.reason ? { reason: line(t.reason, 200) } : {}), ...(t.folder ? { folder: line(t.folder, 160) } : {}) })),
    text: [m.title, m.counts, ...listed].join("\n"),
  };
}

export type SendResult = { ok: true; host: string } | { ok: false; host: string; words: string };

/**
 * POSTs the message. Never throws, never follows a redirect, gives up after the timeout. The words of a
 * failure name the host only, never the address.
 */
export async function sendNotify(url: string, r: NotifyReport, o: { kind?: HookKind; timeoutMs?: number; fetch?: typeof fetch } = {}): Promise<SendResult> {
  const host = hookHost(url);
  const checked = checkWebhook(url);
  if ("error" in checked) return { ok: false, host, words: `The results weren't sent: ${checked.error}` };
  const kind = o.kind ?? checked.kind;
  const ms = o.timeoutMs ?? NOTIFY_TIMEOUT_MS;
  try {
    const res = await (o.fetch ?? fetch)(checked.url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "contextmachines" },
      body: JSON.stringify(notifyPayload(kind, r)),
      redirect: "error",
      signal: AbortSignal.timeout(ms),
    });
    await res.arrayBuffer().catch(() => undefined);
    if (res.status >= 200 && res.status < 300) return { ok: true, host };
    return { ok: false, host, words: `The results weren't sent to ${host}: it answered ${res.status}${res.status === 404 || res.status === 403 ? " (the webhook may have been removed: make a new one and save it again)" : ""}.` };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { ok: false, host, words: timedOut ? `The results weren't sent to ${host}: it didn't answer within ${Math.round(ms / 1000)} s.` : `The results weren't sent: ${host} couldn't be reached.` };
  }
}

/** A sample run, for "Send a test message": says it is a test, lists nothing that happened. */
export function testMessage(project: string): NotifyReport {
  return { project, what: "a test message from Context Machines: no tests were run. Results of scheduled runs, group runs and Run all come here", tests: [] };
}
