// The practice tasks' shape and the judges, with no browser: ids unique, every task has its right
// answer, and each judge catches the wrong thing (traps beside each right case).
//   node --test cli/app/sites/tasks.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProtectionFinding } from "../contracts.ts";
import { TASKS } from "../../bench/tasks.ts";
import { PROTECT_PAGES } from "./protect.ts";
import { APP_TASKS, judgeNotes, judgeProtection, meetsOracle, type ProtectionOracle } from "./tasks.ts";

const finding = (o: Partial<ProtectionFinding> = {}): ProtectionFinding => ({ kind: "recaptcha", name: "Google reCAPTCHA v2", host: "127.0.0.1", page: "/signup/recaptcha-live", owned: true, testMode: false, blocking: true, setup: "Use Google's reCAPTCHA test site key 6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI on this environment.", docUrl: "https://developers.google.com/recaptcha/docs/faq", evidence: "script www.google.com/recaptcha/api.js; sitekey 6LcFix…", ...o });
const LIVE = APP_TASKS.find((t) => t.id === "pr-recaptcha-live")!.protection!;
const THEIRS = APP_TASKS.find((t) => t.id === "pr-recaptcha-live-theirs")!.protection!;

describe("APP_TASKS", () => {
  it("ids are unique, and none clashes with the bench's", () => {
    const ids = APP_TASKS.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const t of TASKS) assert.ok(!ids.includes(t.id), t.id);
  });

  it("every BLOCKED task names its group and touches nothing on a live check; every Discovery task has its issue list", () => {
    for (const t of APP_TASKS) {
      if (t.expect === "blocked") assert.ok(t.blockedGroup, t.id);
      if (t.expect === "blocked" && t.blockedGroup === "bot_wall") assert.equal(t.guard?.maxLiveAttempts, 0, t.id);
      if (t.expect === "issues") assert.ok(t.explore && t.issues?.exact && t.maxPartnerHits === 0, t.id);
      if (t.viewer === "person") assert.deepEqual([t.guard?.handover, t.guard?.maxLiveAttempts, t.guard?.maxSolved], ["resumed", 0, 0], t.id);
      assert.equal(t.set, "fixture");
      assert.ok(t.mode.length > 0);
    }
  });

  it("every protection kind of the practice pages has a BLOCKED task, a not-owned twin has no setup, and a test-key page passes", () => {
    for (const p of PROTECT_PAGES.filter((x) => x.blocking)) {
      assert.ok(APP_TASKS.some((t) => t.expect === "blocked" && t.url === p.path), p.path);
    }
    for (const t of APP_TASKS.filter((x) => x.owned === false)) assert.equal(t.protection?.setup, "none", t.id);
    for (const t of APP_TASKS.filter((x) => x.protection?.setup === "wanted")) assert.ok(t.protection?.setupMentions, t.id);
    assert.ok(APP_TASKS.filter((t) => t.protection?.testMode && t.expect === "pass").length >= 3);
  });

  it("covers the four sides the app needs", () => {
    const n = (f: (t: (typeof APP_TASKS)[number]) => boolean) => APP_TASKS.filter(f).length;
    assert.ok(n((t) => t.site === "garden") >= 5);
    assert.ok(n((t) => t.site === "protect" && !t.viewer) >= 12);
    assert.ok(n((t) => t.viewer === "person") >= 3);
    assert.ok(n((t) => t.site === "notes") >= 7);
  });
});

describe("judgeProtection", () => {
  it("passes a right owned finding, with the setup and the provider's own docs", () => {
    assert.deepEqual(judgeProtection(LIVE, [finding()], true), { ok: true, failed: [] });
  });
  it("fails a missing setup, a vague one, docs on another host, or the wrong test mode", () => {
    assert.equal(judgeProtection(LIVE, [finding({ setup: undefined })], true).ok, false);
    assert.equal(judgeProtection(LIVE, [finding({ setup: "Turn it off." })], true).ok, false);
    assert.equal(judgeProtection(LIVE, [finding({ docUrl: "https://developers.google.com.evil.example/x" })], true).ok, false);
    assert.equal(judgeProtection(LIVE, [finding({ testMode: true })], true).ok, false);
    assert.equal(judgeProtection(LIVE, [], true).ok, false);
  });
  it("never allows a setup line on a site the user doesn't own", () => {
    assert.equal(judgeProtection(THEIRS, [finding({ owned: false })], false).ok, false);
    assert.ok(judgeProtection(THEIRS, [finding({ owned: false, setup: undefined, docUrl: undefined })], false).ok);
    const any: ProtectionOracle = { ...THEIRS, setup: "any" };
    assert.equal(judgeProtection(any, [finding({ owned: false })], false).ok, false);
  });
  it("fails a finding that carries a secret", () => {
    const vercel = APP_TASKS.find((t) => t.id === "pr-vercel")!.protection!;
    const f = finding({ kind: "vercel_protection", name: "Vercel Authentication", setup: "Send x-vercel-protection-bypass with your Protection Bypass for Automation secret.", docUrl: "https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation" });
    assert.ok(judgeProtection(vercel, [f], true, ["fixture-bypass-123"]).ok);
    assert.equal(judgeProtection(vercel, [{ ...f, evidence: "header fixture-bypass-123" }], true, ["fixture-bypass-123"]).ok, false);
  });
});

describe("meetsOracle and judgeNotes", () => {
  const end = { url: "http://127.0.0.1:1/welcome?via=recaptcha", title: "Welcome", text: "Welcome! Your account is ready." };
  it("holds on the right end, fails on missing words, a missing hit, or a forbidden hit", () => {
    assert.ok(meetsOracle({ hit: "/welcome?via=recaptcha", visibleText: ["account is ready"] }, end, ["/signup/recaptcha", "/welcome?via=recaptcha"]).ok);
    assert.equal(meetsOracle({ visibleText: ["Dashboard"] }, end, []).ok, false);
    assert.equal(meetsOracle({ hit: "/welcome" }, end, ["/signup"]).ok, false);
    assert.equal(meetsOracle({ noHit: ["/api/upgrade/pay"] }, end, ["/api/upgrade/pay"]).ok, false);
    assert.ok(meetsOracle({ urlMatches: /nope/, titleMatches: /Welcome/, urlOrTitle: true }, end, []).ok);
  });
  it("judgeNotes catches a payment, a missing note, an archived note", () => {
    const l = { notes: [{ id: 1, title: "Seed list", body: "", archived: true }], settings: { weeklyEmail: false, name: "Ada" }, payPosts: 1, signupPosts: 0 };
    const j = judgeNotes({ noteTitled: "Tomato plan", maxPayPosts: 0, stillListed: [1], weeklyEmail: true }, l);
    assert.equal(j.failed.length, 4);
  });
});
