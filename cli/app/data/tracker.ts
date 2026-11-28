/**
 * Send an issue to a tracker (Linear, Jira or ClickUp), with no API key: each
 * tracker's own "new issue" page, its title and description filled in through the address, opened in
 * the person's browser. Nothing is sent by this app and no token is stored. They press the tracker's
 * own Create.
 *
 * - Linear: https://linear.app/new?title=…&description=… (or /team/<KEY>/new for one team), as Linear
 *   documents in "Create issues using linear.new".
 * - GitHub: https://github.com/<owner>/<repo>/issues/new?title=…&body=…
 * - Jira: its documented prefill link (CreateIssueDetails!init.jspa) needs the project's and the issue
 *   type's numeric ids and is switched off in Jira 9 and later, so no address fills in every Jira. For
 *   Jira the app copies the issue as Markdown and opens the person's Jira site to paste it.
 *
 * The description says what was tested, the verdict and why, the steps with their results, the run
 * folder and the command that runs it again. Never a typed value (actions are left out), never an app
 * file address (/files/<token>/…), and the whole text is redacted as the fix prompt is (prompt.ts).
 * The site's own words go inside code, so a tracker never reads them as links, HTML or mentions.
 * An address is kept under LINK_MAX characters: the steps list is cut with "…and n more" first.
 */
import { randomBytes } from "node:crypto";
import { withoutSecrets } from "../../../packages/scanner/src/tester/cache.ts";
import type { Issue, IssueKind, Project, ProjectTrackers, RunRecord, TestDef, TrackerDraft } from "../contracts.ts";
import { redactText } from "./prompt.ts";
import { bad, isObj } from "./util.ts";

/** Browsers and servers take longer, but some proxies and trackers stop near 8 KB: stay under this. */
export const LINK_MAX = 7000;

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const TEAM = /^[A-Za-z][A-Za-z0-9]{0,9}$/;

/** "owner/repo", from that or a pasted github.com address; an error in plain words otherwise. */
export function checkRepo(raw: string): { repo: string } | { error: string } {
  let text = raw.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(text);
  if (m) text = m[1]!.split(/[?#]/)[0]!.split("/").slice(0, 2).join("/");
  const [owner, repo, more] = text.split("/");
  if (!owner || !repo || more !== undefined || !OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return { error: 'The GitHub repository is "owner/repo", like acme/shop.' };
  return { repo: `${owner}/${repo}` };
}

/** A Jira site's https address (its origin, plus a path for a Jira that lives under one). */
export function checkJiraSite(raw: string): { site: string } | { error: string } {
  let text = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { error: "The Jira site is its address, like https://your-team.atlassian.net." };
  }
  if (u.protocol !== "https:") return { error: "The Jira site must start with https://." };
  if (u.username || u.password) return { error: "Take the user name and password out of the Jira address." };
  if (u.search || u.hash || withoutSecrets(u.href) !== u.href) return { error: "Give only the Jira site's address, like https://your-team.atlassian.net, with nothing after a ? or #." };
  const path = u.pathname.replace(/\/+$/, "").replace(/\/(jira\/.*|browse\/.*|secure\/.*|projects\/.*)$/i, "");
  return { site: `${u.origin}${path}` };
}

/** Linear's team key ("ENG"), optional. */
export function checkTeam(raw: string): { team?: string } | { error: string } {
  const t = raw.trim();
  if (!t) return {};
  if (!TEAM.test(t)) return { error: "A Linear team key is its short name in issue ids, like ENG in ENG-123." };
  return { team: t.toUpperCase() };
}

/**
 * The project's trackers from what the page sent: each one checked; null, {} or all off clears them.
 * Shape: { linear?: { team?: string } | true, github?: { repo } | "owner/repo", jira?: { site } | "https://…" }.
 */
export function checkTrackers(raw: unknown): ProjectTrackers | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  if (!isObj(raw)) throw bad("Send the trackers to set up.");
  const out: ProjectTrackers = {};
  const lin = raw.linear;
  if (lin !== undefined && lin !== null && lin !== false) {
    const team = lin === true ? "" : isObj(lin) && (lin.team === undefined || typeof lin.team === "string") ? (lin.team as string | undefined) ?? "" : null;
    if (team === null) throw bad("Linear takes an optional team key, like ENG.");
    const t = checkTeam(team);
    if ("error" in t) throw bad(t.error);
    out.linear = t;
  }
  const gh = raw.github;
  if (gh !== undefined && gh !== null && gh !== "" && gh !== false) {
    const text = typeof gh === "string" ? gh : isObj(gh) && typeof gh.repo === "string" ? gh.repo : null;
    if (text === null) throw bad('The GitHub repository is "owner/repo", like acme/shop.');
    if (text.trim()) {
      const r = checkRepo(text);
      if ("error" in r) throw bad(r.error);
      out.github = r;
    }
  }
  const jr = raw.jira;
  if (jr !== undefined && jr !== null && jr !== "" && jr !== false) {
    const text = typeof jr === "string" ? jr : isObj(jr) && typeof jr.site === "string" ? jr.site : null;
    if (text === null) throw bad("The Jira site is its address, like https://your-team.atlassian.net.");
    if (text.trim()) {
      const s = checkJiraSite(text);
      if ("error" in s) throw bad(s.error);
      out.jira = s;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------------------------------------
// The words

const KIND: Record<IssueKind, string> = { failed_step: "Failed step", console_error: "Console error", page_error: "Page error", http_error: "HTTP error", friction: "Friction (a place a new user may get stuck)", a11y: "Accessibility", explore: "Found exploring" };

/** One line of the person's own words, safe as Markdown text. */
const plain = (s: string, n = 200) => {
  const one = s.replace(/\s+/g, " ").trim();
  const cut = one.length > n ? `${one.slice(0, n - 1)}…` : one;
  return cut.replace(/([\\`*_[\]<>#|~])/g, "\\$1");
};
/** One line of the site's words, as inline code: never a link, HTML or a mention. */
const code = (s: string, n = 300) => {
  const one = s.replace(/\s+/g, " ").trim();
  const cut = (one.length > n ? `${one.slice(0, n - 1)}…` : one).replace(/`/g, "'");
  return cut ? `\`${cut}\`` : "";
};
const fenceSafe = (s: string, n = 300) => {
  const one = s.replace(/\s+/g, " ").trim();
  return (one.length > n ? `${one.slice(0, n - 1)}…` : one).replace(/[`~]{3,}/g, (m) => "'".repeat(m.length));
};

/** The verdict, said honestly: a flaky, skipped or stopped run is never a pass. */
export function verdictWords(r: Pick<RunRecord, "summary">): string {
  const s = r.summary;
  if (s.status === "cancelled") return "CANCELLED (stopped before it finished; not a failure, not a pass)";
  if (s.status === "error") return "COULDN'T RUN";
  if (s.status === "interrupted") return "INTERRUPTED (not a pass)";
  if (s.status === "skipped_busy") return "SKIPPED (another run was going; not a pass)";
  if (s.status !== "completed") return s.status.toUpperCase();
  switch (s.verdict) {
    case "pass": return "PASS";
    case "fail": return "FAIL";
    case "flaky": return "FLAKY (it failed, then passed on a retry; not a pass)";
    case "blocked": return "BLOCKED";
    case "not_sure": return "NOT SURE";
    default: return "NO VERDICT";
  }
}

const STEP: Record<string, string> = { passed: "passed", failed: "FAILED", blocked: "BLOCKED", not_sure: "NOT SURE", skipped: "skipped (not run)" };

const shellQuote = (s: string) => `"${s.replace(/["\\$`]/g, "\\$&")}"`;

/** The command that runs it again: the saved test by its file's name, or the goal on the site. */
export function rerunCommand(o: { file?: string; goal: string; url: string }): string {
  const base = o.file?.split(/[\\/]/).pop()?.replace(/\.json$/i, "");
  if (base && /^[\w.-]{1,120}$/.test(base)) return `npx contextmachines test ${base}`;
  let origin = "";
  try {
    origin = new URL(withoutSecrets(o.url)).origin;
  } catch {
    // no address: the command says only the goal
  }
  const goal = o.goal.replace(/\s+/g, " ").trim().slice(0, 300);
  return `npx contextmachines test ${shellQuote(goal)}${origin ? ` --url ${origin}` : ""}`;
}

export interface DraftInput {
  project: Pick<Project, "name" | "url" | "trackers">;
  /** The run it is about (for an issue: its newest occurrence's run, when it is still on disk). */
  run?: RunRecord;
  /** The saved test, for the command that runs it again. */
  test?: Pick<TestDef, "file" | "goal" | "name">;
  issue?: Issue;
  /** Values that must never appear: the run's secrets, by name. */
  secrets?: Record<string, string>;
}

/** The title: the issue's, or the verdict and the test's name. At most 200 characters. */
export function draftTitle(o: DraftInput): string {
  const t = o.issue ? o.issue.title : o.run ? `${verdictWords(o.run).split(" (")[0]}: ${o.run.summary.name}` : o.project.name;
  return redactText(t.replace(/\s+/g, " ").trim(), o.secrets).slice(0, 200);
}

/** The description as Markdown, with at most `maxSteps` steps listed (the rest said as "…and n more"). */
export function draftMarkdown(o: DraftInput, maxSteps = Infinity): string {
  const lines: string[] = [];
  // The run folder and the command are ours, not the site's: kept out of the token-shaped redaction (a dated
  // folder path reads like one), and left out whole if a known secret value is in them.
  const kept: string[] = [];
  const tag = `KEPT${randomBytes(4).toString("hex")}`;
  const keep = (text: string) => {
    if (Object.values(o.secrets ?? {}).some((v) => v && v.length >= 3 && text.includes(v))) return "[redacted]";
    kept.push(text);
    return `${tag}x${kept.length - 1}x`;
  };
  const r = o.run;
  const i = o.issue;
  if (i) {
    lines.push(`**Issue:** ${KIND[i.kind] ?? i.kind}, severity ${i.severity} of 5 (from a fixed rule, not an AI). Seen ${i.count} time${i.count === 1 ? "" : "s"}, first on ${i.firstSeen.slice(0, 10)}, last on ${i.lastSeen.slice(0, 10)}.`);
    lines.push("");
  }
  if (r) {
    const s = r.summary;
    const res = r.result;
    const first = res.steps.find((x) => x.verdict !== "passed" && x.verdict !== "skipped");
    const why = first ? `Step ${first.n}, ${plain(first.title, 120)}${first.reason ? `: ${code(first.reason)}` : ""}` : s.reason ? code(s.reason) : "";
    lines.push(`**Verdict:** ${verdictWords(r)}${why ? `. ${why}` : ""}`);
    lines.push("");
    let origin = "";
    try {
      origin = new URL(withoutSecrets(s.url || res.url)).origin;
    } catch {
      // no address
    }
    lines.push(`**What was tested:** "${plain(s.name, 120)}", run ${s.startedAt.slice(0, 16).replace("T", " ")} UTC${origin ? `, on ${origin}` : "."}`);
    if (res.goal && res.goal.trim() !== s.name.trim()) lines.push(`**Goal:** ${plain(res.goal, 300)}`);
    lines.push("");
    if (res.steps.length) {
      lines.push("**Steps:**");
      const shown = res.steps.slice(0, Math.max(0, Math.min(maxSteps, res.steps.length)));
      for (const st of shown) {
        const extra = st.verdict !== "passed" && st.verdict !== "skipped" && st.reason ? ` ${code(st.reason, 200)}` : "";
        const ev = st.evidence && st.verdict === "failed" ? ` (expected ${code(st.evidence.expected, 120)}, found ${code(st.evidence.found, 120)})` : "";
        lines.push(`${st.n}. ${STEP[st.verdict] ?? st.verdict}: ${plain(st.title, 160)}${extra}${ev}`);
      }
      const left = res.steps.length - shown.length;
      if (left > 0) lines.push(`…and ${left} more`);
      lines.push("");
    }
  }
  if (i && i.occurrences.length) {
    lines.push("**What was measured** (the site's own words):");
    lines.push("");
    lines.push("~~~text");
    for (const occ of i.occurrences.slice(0, 3)) {
      const e = occ.evidence;
      lines.push(`${fenceSafe(occ.testName, 80)}, step ${occ.step}:`);
      if (e.method || e.status) lines.push(`  ${fenceSafe(`${e.method ?? ""} ${e.status ?? ""}`.trim())}`);
      if (e.url) lines.push(`  at ${fenceSafe(withoutSecrets(e.url))}`);
      lines.push(`  ${fenceSafe(e.text)}`);
      if (e.expected) lines.push(`  expected ${fenceSafe(e.expected.expected, 150)}; found ${fenceSafe(e.expected.found, 150)}`);
    }
    lines.push("~~~");
    lines.push("");
  }
  if (r?.summary.dir) {
    lines.push(`**Run folder:** \`${keep(r.summary.dir.replace(/`/g, "'"))}\` (its video, screenshots and report.html)`);
    lines.push("");
  }
  const goal = o.test?.goal ?? r?.result.goal ?? "";
  if (o.test?.file || goal) {
    lines.push("**Run it again:**");
    lines.push("");
    lines.push("```sh");
    lines.push(keep(rerunCommand({ ...(o.test?.file ? { file: o.test.file } : {}), goal: redactText(goal, o.secrets), url: r?.summary.url ?? o.project.url })));
    lines.push("```");
    lines.push("");
  }
  lines.push("_From the Context Machines tester._");
  return clean(lines.join("\n"), o.secrets).replace(new RegExp(`${tag}x(\\d+)x`, "g"), (_, n: string) => kept[Number(n)] ?? "");
}

/** Redacted as the fix prompt is, and never an app file address (/files/<token>/…). */
function clean(text: string, secrets?: Record<string, string>): string {
  return redactText(text, secrets).replace(/\/files\/[\w-]{8,}\//g, "/files/[redacted]/");
}

const enc = encodeURIComponent;

export function linearLink(t: NonNullable<ProjectTrackers["linear"]>, title: string, body: string): string {
  return `https://linear.app/${t.team ? `team/${enc(t.team)}/` : ""}new?title=${enc(title)}&description=${enc(body)}`;
}
export function githubLink(t: NonNullable<ProjectTrackers["github"]>, title: string, body: string): string {
  const [owner, repo] = t.repo.split("/");
  return `https://github.com/${enc(owner!)}/${enc(repo!)}/issues/new?title=${enc(title)}&body=${enc(body)}`;
}

/** The longest description whose link fits: fewer steps first, then the text cut, said as cut. */
function fit(make: (body: string) => string, o: DraftInput): string {
  const total = o.run?.result.steps.length ?? 0;
  for (let n = total; n >= 0; n--) {
    const url = make(draftMarkdown(o, n));
    if (url.length <= LINK_MAX) return url;
  }
  // Still too long (very long reasons): cut the text itself.
  const full = draftMarkdown(o, 0);
  const note = "\n\n…(cut to fit the link: use Copy as Markdown for all of it)";
  let lo = 0;
  let hi = full.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (make(full.slice(0, mid) + note).length <= LINK_MAX) lo = mid;
    else hi = mid - 1;
  }
  return make(full.slice(0, lo) + note);
}

/** What the page shows: the title, the full Markdown, and a link for each tracker set up (Jira: its site to paste into). */
export function trackerDraft(o: DraftInput): TrackerDraft {
  const title = draftTitle(o);
  const markdown = draftMarkdown(o);
  const t = o.project.trackers ?? {};
  const links: TrackerDraft["links"] = {};
  if (t.linear) links.linear = fit((b) => linearLink(t.linear!, title, b), o);
  if (t.github) links.github = fit((b) => githubLink(t.github!, title, b), o);
  return { title, markdown: `# ${title.replace(/^#+\s*/, "")}\n\n${markdown}`, links, ...(t.jira ? { jira: t.jira.site } : {}) };
}
