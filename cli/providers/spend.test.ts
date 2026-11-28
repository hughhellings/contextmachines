/**
 * The spend guard (spend.ts), and what the providers' docs say: the default models, the
 * "developer" role on OpenAI's own API, and which providers count as paid. No real API is called.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Ai, AiAnswer } from "../ai.ts";
import { fakeServer, type Fake } from "./fake-server.ts";
import { onThisMachine, providerFor, PROVIDERS } from "./index.ts";
import { CAP_REACHED, guardSpend, readCap, unattended, withCap } from "./spend.ts";

const servers: Fake[] = [];
after(() => Promise.all(servers.map((s) => s.close())));
const SCHEMA = { type: "object" };

/** A stand-in AI that answers with the usage it's given, counting its asks. */
function fakeAi(o: { via?: string; paid?: boolean; usage?: AiAnswer["usage"] | null; costUsd?: number; light?: boolean } = {}): Ai & { asked: number } {
  const ai = {
    model: "m",
    via: o.via ?? "OpenAI API",
    asked: 0,
    ...(o.paid === false ? {} : { paid: true as const }),
    async ask() {
      ai.asked++;
      const usage = o.usage === null ? undefined : (o.usage ?? { input: 600, cacheRead: 0, cacheWrite: 0, output: 400 });
      return { text: "{}", ...(usage ? { usage } : {}), ...(o.costUsd !== undefined ? { costUsd: o.costUsd } : {}) };
    },
  };
  if (o.light) Object.assign(ai, { light: { model: "small", ask: ai.ask } });
  return ai;
}

test("unattended: CI or CONTEXTMACHINES_UNATTENDED, not CI=false", () => {
  assert.equal(unattended({}), false);
  assert.equal(unattended({ CI: "true" }), true);
  assert.equal(unattended({ CI: "1" }), true);
  assert.equal(unattended({ CI: "false" }), false);
  assert.equal(unattended({ CI: "0" }), false);
  assert.equal(unattended({ CONTEXTMACHINES_UNATTENDED: "1" }), true);
});

test("readCap: flags win over the environment; a bad value is a sentence, never no cap", () => {
  assert.deepEqual(readCap({}, {}), {});
  assert.deepEqual(readCap({}, { CONTEXTMACHINES_MAX_TOKENS: "200000", CONTEXTMACHINES_MAX_USD: "$2.50" }), { maxTokens: 200000, maxUsd: 2.5 });
  assert.deepEqual(readCap({ maxTokens: "1_000" }, { CONTEXTMACHINES_MAX_TOKENS: "5" }), { maxTokens: 1000 });
  assert.throws(() => readCap({ maxTokens: "lots" }, {}), /--max-tokens takes a whole number/);
  assert.throws(() => readCap({ maxTokens: "0" }, {}), /--max-tokens/);
  assert.throws(() => readCap({}, { CONTEXTMACHINES_MAX_USD: "-1" }), /CONTEXTMACHINES_MAX_USD takes dollars/);
});

test("an unattended run on a paid AI with no cap is refused before anything is asked", () => {
  const ai = fakeAi();
  const said = guardSpend(ai, {}, { unattended: true });
  assert.ok("refuse" in said);
  assert.match(said.refuse, /OpenAI API bills per token and no one is watching this run.*--max-tokens 200000.*--ai none/);
  assert.equal(ai.asked, 0);
});

test("no cap needed: a watched run, an AI on this machine or a plan, or no AI", () => {
  const paid = fakeAi();
  assert.equal((guardSpend(paid, {}, { unattended: false }) as { ai: Ai }).ai, paid);
  const local = fakeAi({ paid: false, via: "Ollama on this machine" });
  assert.equal((guardSpend(local, {}, { unattended: true }) as { ai: Ai }).ai, local);
  assert.deepEqual(guardSpend(undefined, {}, { unattended: true }), { ai: undefined });
});

test("a dollar cap alone is refused where the provider says no price; kept on OpenRouter", () => {
  const said = guardSpend(fakeAi({ via: "Google Gemini API" }), { maxUsd: 1 }, { unattended: true });
  assert.ok("refuse" in said && /doesn't say what an answer costs.*--max-tokens/.test(said.refuse));
  assert.ok("ai" in guardSpend(fakeAi({ via: "OpenRouter" }), { maxUsd: 1 }, { unattended: true }));
});

test("a token cap is kept: the ask after the cap fails with a sentence and never reaches the AI", async () => {
  const ai = fakeAi({ light: true });
  const capped = withCap(ai, { maxTokens: 2500 });
  await capped.ask("s", "q", SCHEMA);
  await capped.light!.ask("s", "q", SCHEMA); // the light model shares the count
  await capped.ask("s", "q", SCHEMA);
  assert.equal(ai.asked, 3);
  await assert.rejects(capped.ask("s", "q", SCHEMA), (e: Error) => e.message.startsWith(CAP_REACHED) && /3000 of 2500 tokens/.test(e.message));
  await assert.rejects(capped.light!.ask("s", "q", SCHEMA), new RegExp(CAP_REACHED));
  assert.equal(ai.asked, 3);
});

test("an answer that says no tokens counts its size, so a silent provider can't run past the cap", async () => {
  const ai = fakeAi({ usage: null });
  const capped = withCap(ai, { maxTokens: 100 });
  await capped.ask("s".repeat(300), "q", SCHEMA);
  await assert.rejects(capped.ask("s", "q", SCHEMA), new RegExp(CAP_REACHED));
  assert.equal(ai.asked, 1);
});

test("a dollar cap counts the price the provider said", async () => {
  const ai = fakeAi({ via: "OpenRouter", costUsd: 0.4 });
  const capped = withCap(ai, { maxUsd: 1 });
  for (let i = 0; i < 3; i++) await capped.ask("s", "q", SCHEMA);
  await assert.rejects(capped.ask("s", "q", SCHEMA), /\$1\.2000 of \$1/);
  assert.equal(ai.asked, 3);
});

test("asks in flight count against the cap before they answer", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const ai: Ai = { model: "m", via: "OpenAI API", paid: true, async ask() { await gate; return { text: "{}", usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 0 } }; } };
  const capped = withCap(ai, { maxTokens: 400 });
  const first = capped.ask("s".repeat(1500), "q", SCHEMA); // expected ~500 tokens until it answers
  await assert.rejects(capped.ask("s", "q", SCHEMA), new RegExp(CAP_REACHED));
  release();
  await first;
  await capped.ask("s", "q", SCHEMA); // it said 10: room again
});

test("paid: every hosted provider; a server on this machine is not", () => {
  const env = { ANTHROPIC_API_KEY: "k".repeat(20), OPENAI_API_KEY: "k".repeat(20), GEMINI_API_KEY: "k".repeat(20), AI_GATEWAY_API_KEY: "k".repeat(20), OPENROUTER_API_KEY: "k".repeat(20) };
  for (const name of ["anthropic", "openai", "google", "gateway", "openrouter"] as const) assert.equal(providerFor(name, { env }).paid, true, name);
  assert.equal(providerFor("ollama", { env: {} }).paid, false);
  assert.equal(providerFor("ollama", { env: { OLLAMA_HOST: "gpu-box:11434" } }).paid, true);
  assert.equal(providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: "http://127.0.0.1:1234/v1" } }).paid, false);
  assert.equal(providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: "https://llm.example.com/v1" } }).paid, true);
  assert.equal(onThisMachine("http://[::1]:8080"), true);
  assert.equal(onThisMachine("http://app.localhost"), true);
});

test("default models as the providers list them on 2026-11-17 (gateway and OpenRouter ids use a dot)", () => {
  assert.deepEqual([PROVIDERS.openai.model, PROVIDERS.openai.light], ["gpt-6.1-sol", "gpt-6.1-terra"]);
  assert.deepEqual([PROVIDERS.google.model, PROVIDERS.google.light], ["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
  for (const p of [PROVIDERS.gateway, PROVIDERS.openrouter]) assert.deepEqual([p.model, p.light], ["anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5"]);
});

test("OpenAI's own API gets the instructions as a developer message; other OpenAI-style servers as system", async () => {
  const s = await fakeServer([{ json: { choices: [{ message: { content: "{}" } }] } }]);
  servers.push(s);
  const original = PROVIDERS.openai.base;
  (PROVIDERS.openai as { base: string }).base = s.url;
  try {
    await providerFor("openai", { env: { OPENAI_API_KEY: "sk-proj-TESTTESTTESTTESTTEST" } }).main.ask("sys", "q", SCHEMA);
    await providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: s.url } }).main.ask("sys", "q", SCHEMA);
  } finally {
    (PROVIDERS.openai as { base: string }).base = original;
  }
  assert.equal(s.seen[0]!.body.messages[0].role, "developer");
  assert.equal(s.seen[0]!.body.model, "gpt-6.1-sol");
  assert.equal(s.seen[1]!.body.messages[0].role, "system");
});

test("the CLI refuses `test` in CI with an API key and no cap (exit 2), before any browser or ask", () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-spend-"));
  try {
    const cli = join(import.meta.dirname, "..", "contextmachines.ts");
    const env: NodeJS.ProcessEnv = { ...process.env, CI: "true", OPENAI_API_KEY: "sk-proj-TESTTESTTESTTESTTEST", NO_COLOR: "1" };
    delete env.CONTEXTMACHINES_MAX_TOKENS;
    const r = spawnSync(process.execPath, [cli, "test", "open the docs", "--url", "http://127.0.0.1:9/", "--ai", "openai", "--out", dir], { env, encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /OpenAI API bills per token and no one is watching this run/);
    assert.doesNotMatch(r.stderr + r.stdout, /TESTTESTTEST/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("review: a dollar cap alone stops at the first answer with no price, never runs on uncounted", async () => {
  const ai = fakeAi({ via: "OpenRouter" }); // says tokens, no price
  const capped = withCap(ai, { maxUsd: 1 });
  await capped.ask("s", "q", SCHEMA);
  await assert.rejects(capped.ask("s", "q", SCHEMA), (e: Error) => e.message.startsWith(CAP_REACHED) && /no price/.test(e.message));
  assert.equal(ai.asked, 1);
  // With a token cap as well, the tokens keep it.
  const both = withCap(fakeAi({ via: "OpenRouter" }), { maxUsd: 1, maxTokens: 100_000 });
  for (let i = 0; i < 3; i++) await both.ask("s", "q", SCHEMA);
});

test("review: a host that only starts with 127. is not this machine", () => {
  assert.equal(onThisMachine("http://127.0.0.1.nip.io/v1"), false);
  assert.equal(onThisMachine("http://127.5.6.7:1234/v1"), true);
  assert.equal(providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: "http://127.0.0.1.nip.io/v1" } }).paid, true);
});

test("review: the SDK's brain is refused in CI with an API key and no cap; a cap lets it through", async () => {
  const { pickAgentBrain } = await import("../sdk/brain.ts");
  const names = ["CI", "CONTEXTMACHINES_UNATTENDED", "CONTEXTMACHINES_MAX_TOKENS", "CONTEXTMACHINES_MAX_USD", "OPENAI_API_KEY", "OPENAI_BASE_URL"] as const;
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  try {
    for (const n of names) delete process.env[n];
    process.env.CI = "true";
    process.env.OPENAI_API_KEY = "sk-test-" + "x".repeat(20);
    assert.throws(() => pickAgentBrain("openai"), (e: Error) => /no one is watching/.test(e.message) && !e.message.includes("sk-test-"));
    process.env.CONTEXTMACHINES_MAX_TOKENS = "1000";
    assert.ok(pickAgentBrain("openai"));
  } finally {
    for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n];
  }
});

test("a failed ask that says no usage (a timeout, a dropped connection) still counts its guess against the cap", async () => {
  let calls = 0;
  const ai = { via: "Anthropic API", model: "m", paid: true, async ask(): Promise<AiAnswer> { calls++; throw new Error("The operation was aborted due to timeout"); } } as unknown as Ai;
  const capped = withCap(ai, { maxTokens: 1000 });
  const big = "x".repeat(2400); // each ask's own guess is about 800 tokens
  const errors: string[] = [];
  for (let i = 0; i < 6; i++) await capped.ask("s", big, SCHEMA).catch((e: Error) => errors.push(e.message));
  assert.ok(calls <= 2, `${calls} asks of ~800 tokens went out under a 1000-token cap`);
  assert.ok(errors.some((e) => e.startsWith(CAP_REACHED)), "the cap never stopped the asks");
});
