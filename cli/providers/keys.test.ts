/**
 * No key in any error or log: servers that echo the key back in every way they could, for every
 * provider, with console and stderr watched. And the registry: which env names, which errors.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fakeServer, noteSleeps, type Fake } from "./fake-server.ts";
import { PROVIDER_NAMES, providerFor, PROVIDERS, type ProviderName } from "./index.ts";
import { ollamaBase } from "./ollama.ts";
import { scrub } from "./scrub.ts";

const servers: Fake[] = [];
async function serve(...args: Parameters<typeof fakeServer>) {
  const s = await fakeServer(...args);
  servers.push(s);
  return s;
}
after(() => Promise.all(servers.map((s) => s.close())));

/** Keys of each real shape, plus one of no known shape (only the exact-value scrub can catch it). */
const KEYS: Record<ProviderName, string> = {
  anthropic: "sk-ant-api03-LEAKCHECK0123456789abcdefghij",
  openai: "sk-proj-LEAKCHECK0123456789abcdefghij",
  google: "AIzaLEAKCHECK0123456789abcdefghijklmn",
  gateway: "vck_LEAKCHECK0123456789abcdefghij",
  openrouter: "sk-or-v1-LEAKCHECK0123456789abcdefghij",
  ollama: "ollamaLEAKCHECK0123456789abcdef",
  "openai-compatible": "plainLEAKCHECK0123456789abcdef",
};
const SCHEMA = { type: "object" };

/** Everything a server could echo: the auth headers it got, in the body, in a header, as JSON and as text. */
function echo(status: number) {
  return (seen: { headers: Record<string, unknown>; path: string }) => {
    const got = String(seen.headers.authorization ?? seen.headers["x-api-key"] ?? seen.headers["x-goog-api-key"] ?? "");
    const bare = got.replace(/^Bearer /, "");
    return { status, json: { error: { message: `Invalid key ${bare} (header was "${got}") at ${seen.path}?key=${bare}` } }, headers: { "x-echo": bare } };
  };
}

function envFor(name: ProviderName, url: string): NodeJS.ProcessEnv {
  const spec = PROVIDERS[name];
  const env: NodeJS.ProcessEnv = { [spec.keys[0]!]: KEYS[name] };
  // Every provider pointed at the fake server: by its base env, or (hosted ones) by the test's base below.
  if ("baseEnv" in spec && spec.baseEnv) env[spec.baseEnv] = name === "openai-compatible" ? `${url}/v1` : url;
  return env;
}

/** Watches console and stderr while `work` runs. */
async function watched(work: () => Promise<void>): Promise<string> {
  const said: string[] = [];
  const keep = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug, write: process.stderr.write, out: process.stdout.write };
  for (const m of ["log", "error", "warn", "info", "debug"] as const) console[m] = (...a: unknown[]) => void said.push(a.map(String).join(" "));
  process.stderr.write = ((c: unknown) => (said.push(String(c)), true)) as typeof process.stderr.write;
  try {
    await work();
  } finally {
    Object.assign(console, { log: keep.log, error: keep.error, warn: keep.warn, info: keep.info, debug: keep.debug });
    process.stderr.write = keep.write;
  }
  return said.join("\n");
}

for (const name of PROVIDER_NAMES) {
  test(`${name}: a server echoing the key back (401, then 500s until retries run out) leaves no key in the error, its stack or any log`, async () => {
    for (const status of [401, 500]) {
      const s = await serve(echo(status));
      const t = noteSleeps();
      const { main } = providerFor(name, { model: "m", env: envFor(name, s.url), call: { ...t, retries: 2 } });
      // Hosted providers have no base env: reach the fake server through the spec's base.
      const ai = "baseEnv" in PROVIDERS[name] ? main : providerForBase(name, s.url, t);
      let caught: unknown;
      const logs = await watched(async () => {
        try {
          await ai.ask("s", "q", SCHEMA);
        } catch (e) {
          caught = e;
        }
      });
      assert.ok(caught instanceof Error, "it failed");
      const all = `${caught.message}\n${caught.stack}\n${JSON.stringify(caught)}\n${String((caught as { cause?: unknown }).cause ?? "")}\n${logs}`;
      assert.ok(!all.includes(KEYS[name]), `no key in: ${all}`);
      assert.ok(!all.includes(KEYS[name].slice(4, 20)), "no part of the key either");
      assert.match(caught.message, new RegExp(`said ${status}: Invalid key \\[key hidden\\]`));
      assert.ok(s.seen.length >= 1, "the server was really asked (the key really went, in a header)");
    }
  });
}

/** A hosted provider built against the fake server: the same adapter providerFor makes, at a test base. */
function providerForBase(name: ProviderName, url: string, t: ReturnType<typeof noteSleeps>) {
  const original = PROVIDERS[name].base;
  (PROVIDERS[name] as { base: string }).base = name === "google" ? `${url}/v1beta` : url;
  try {
    return providerFor(name, { model: "m", env: { [PROVIDERS[name].keys[0]!]: KEYS[name] }, call: { ...t, retries: 2 } }).main;
  } finally {
    (PROVIDERS[name] as { base: string }).base = original;
  }
}

test("a connection error to a base URL never prints a key either", async () => {
  const gone = await fakeServer([{}]);
  await gone.close();
  const { main } = providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: `${gone.url}/v1`, OPENAI_API_KEY: KEYS["openai-compatible"] } });
  await assert.rejects(main.ask("s", "q", SCHEMA), (e: Error) => !`${e.message}${e.stack}`.includes(KEYS["openai-compatible"]));
});

test("scrub: exact values, and key shapes it was never told about", () => {
  assert.equal(scrub("got abcdefgh12345678 here", ["abcdefgh12345678"]), "got [key hidden] here");
  assert.equal(scrub("Authorization: Bearer xyz.abc-123"), "Authorization: [key hidden]");
  assert.equal(scrub("bad sk-proj-AAAAAAAAAAAAAAAA and AIzaSyBBBBBBBBBBBBBBBBBBBBBBBB"), "bad [key hidden] and [key hidden]");
  assert.equal(scrub("https://x.test/v1?alt=json&key=secretvalue&y=1"), "https://x.test/v1?alt=json&key=[key hidden]&y=1");
  assert.equal(scrub('{"x-api-key":"whatever123"}'), '{"x-api-key":"[key hidden]"}');
  // Short words are left alone: a 3-letter "key" can't be told from the sentence around it.
  assert.equal(scrub("model gpt-5 not found", ["abc"]), "model gpt-5 not found");
});

test("a missing key names the env names to set, never a value", () => {
  assert.throws(() => providerFor("openai", { env: {} }), /^Error: --ai openai needs OPENAI_API_KEY set to your key$/);
  assert.throws(() => providerFor("google", { env: { OPENAI_API_KEY: "sk-xxxxxxxxxxxxxxxx" } }), /^Error: --ai google needs GEMINI_API_KEY or GOOGLE_API_KEY set to your key$/);
  assert.throws(() => providerFor("openrouter", { env: { OPENROUTER_API_KEY: "   " } }), /needs OPENROUTER_API_KEY/);
});

test("the first env name set wins (GEMINI_API_KEY before GOOGLE_API_KEY); a light model unless --model names one", async () => {
  const s = await serve([{ json: { candidates: [{ content: { parts: [{ text: "{}" }] } }] } }]);
  const original = PROVIDERS.google.base;
  (PROVIDERS.google as { base: string }).base = s.url;
  try {
    const pick = providerFor("google", { env: { GEMINI_API_KEY: "AIzaFIRSTFIRSTFIRSTFIRSTFIRST1234", GOOGLE_API_KEY: "AIzaSECONDSECONDSECONDSECOND1234" } });
    assert.equal(pick.main.model, PROVIDERS.google.model);
    assert.equal(pick.light?.model, PROVIDERS.google.light);
    await pick.main.ask("s", "q", SCHEMA);
    assert.equal(s.seen[0]!.headers["x-goog-api-key"], "AIzaFIRSTFIRSTFIRSTFIRSTFIRST1234");
    assert.equal(providerFor("google", { model: "gemini-3-pro", env: { GOOGLE_API_KEY: "AIzaSECONDSECONDSECONDSECOND1234" } }).light, undefined);
  } finally {
    (PROVIDERS.google as { base: string }).base = original;
  }
});

test("openai-compatible needs a base URL and --model; a key in the URL is refused without printing it", () => {
  assert.throws(() => providerFor("openai-compatible", { model: "m", env: {} }), /needs OPENAI_BASE_URL/);
  assert.throws(() => providerFor("openai-compatible", { env: { OPENAI_BASE_URL: "http://localhost:1234/v1" } }), /needs --model/);
  assert.throws(() => providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: "not a url" } }), /isn't an address/);
  assert.throws(() => providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: "ftp://x/v1" } }), /must start with http/);
  assert.throws(
    () => providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: "http://localhost:1234/v1?api_key=SECRETSECRET99" } }),
    (e: Error) => /must not hold a key/.test(e.message) && !e.message.includes("SECRETSECRET99"),
  );
  const { main } = providerFor("openai-compatible", { model: "qwen", env: { OPENAI_BASE_URL: "http://localhost:1234/v1/" } });
  assert.equal(main.via, "localhost:1234");
});

test("ollama: no key needed, OLLAMA_HOST read as Ollama reads it", () => {
  assert.equal(providerFor("ollama", { env: {} }).main.via, "Ollama on this machine");
  assert.equal(providerFor("ollama", { env: {} }).main.model, "llama3.1");
  assert.equal(ollamaBase(undefined), "http://localhost:11434");
  assert.equal(ollamaBase("0.0.0.0:11434"), "http://localhost:11434");
  assert.equal(ollamaBase("127.0.0.1"), "http://127.0.0.1:11434");
  assert.equal(ollamaBase("http://gpu-box:9000/"), "http://gpu-box:9000");
  assert.equal(providerFor("ollama", { env: { OLLAMA_HOST: "gpu-box:9000" } }).main.via, "Ollama at gpu-box:9000");
});

test("every provider has a wire, a via and key env names; hosted ones need a key", () => {
  for (const name of PROVIDER_NAMES) {
    const p = PROVIDERS[name];
    assert.ok(p.wire, name);
    assert.ok(p.keys.length > 0, name);
    if (!["ollama", "openai-compatible"].includes(name)) assert.equal(p.needsKey, true, name);
  }
});
