/**
 * Scrubbing and guards, one test each: keys cut in half by a length limit, server words that were
 * never scrubbed, a bad OLLAMA_HOST, and the localhost guard every test file runs under.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { anthropicMessages } from "./anthropic.ts";
import { fakeServer, noteSleeps, offHost, type Canned, type Fake } from "./fake-server.ts";
import { geminiGenerate } from "./gemini.ts";
import { sentence } from "./http.ts";
import { providerFor } from "./index.ts";
import { ollamaBase, ollamaChat } from "./ollama.ts";
import { openAiChat } from "./openai.ts";

/** A key of no known shape: only the exact-value scrub can catch it, so a cut piece of it would get through. */
const KEY = "vck_PLAINSHAPE" + "0123456789abcdefXYZ";
const SCHEMA = { type: "object" };
const servers: Fake[] = [];
async function serve(replies: Canned[]) {
  const s = await fakeServer(replies);
  servers.push(s);
  return s;
}
after(() => Promise.all(servers.map((s) => s.close())));

/** No 6-character piece of the key anywhere in the text. */
function noPiece(text: string) {
  for (let i = 0; i + 6 <= KEY.length; i++) assert.ok(!text.includes(KEY.slice(i, i + 6)), `piece "${KEY.slice(i, i + 6)}" in: ${text}`);
}
const failure = (p: Promise<unknown>) => p.then(() => assert.fail("it should have failed"), (e: Error) => `${e.message}\n${e.stack}`);

test("a key that the 160-character cut would split is scrubbed before the cut (refusal, retried status, non-JSON body)", async () => {
  const near = `${"x".repeat(150)} ${KEY}`;
  for (const reply of [{ status: 401, json: { error: { message: near } } }, { status: 503, json: { error: { message: near } } }, { text: `<html>${"y".repeat(60)}${KEY}</html>` }] as Canned[]) {
    const s = await serve([reply]);
    noPiece(await failure(openAiChat({ base: s.url, key: KEY, model: "m", via: "V" }, { ...noteSleeps(), retries: 1 }).ask("s", "q", SCHEMA)));
  }
  const cut = sentence(JSON.stringify({ error: { message: near } }), [KEY]);
  assert.equal(cut.length, 160);
  assert.ok(cut.startsWith(`${"x".repeat(150)} [key hid`), cut);
  noPiece(cut);
});

test("an OpenAI refusal holding the key is scrubbed before its 120-character cut", async () => {
  const s = await serve([{ json: { choices: [{ message: { content: null, refusal: `${"r".repeat(110)}${KEY}` } }] } }]);
  noPiece(await failure(openAiChat({ base: s.url, key: KEY, model: "m", via: "V" }, noteSleeps()).ask("s", "q", SCHEMA)));
});

test("words the server chose in a stop, block or finish reason are scrubbed (Anthropic, Gemini, Ollama)", async () => {
  const a = await serve([{ json: { content: [], stop_reason: `echo ${KEY}` } }]);
  noPiece(await failure(anthropicMessages({ base: a.url, key: KEY, model: "m" }, noteSleeps()).ask("s", "q", SCHEMA)));
  const g = await serve([{ json: { promptFeedback: { blockReason: `echo ${KEY}` } } }, { json: { candidates: [{ content: { parts: [] }, finishReason: `echo ${KEY}` }] } }]);
  const gemini = geminiGenerate({ base: g.url, key: KEY, model: "m" }, noteSleeps());
  noPiece(await failure(gemini.ask("s", "q", SCHEMA)));
  noPiece(await failure(gemini.ask("s", "q", SCHEMA)));
  const o = await serve([{ json: { message: { content: "" }, done_reason: `echo ${KEY}` } }]);
  noPiece(await failure(ollamaChat({ base: o.url, model: "m", key: KEY }, noteSleeps()).ask("s", "q", SCHEMA)));
});

test("the re-scrubbed error keeps its status (withLight and callers read it)", async () => {
  const s = await serve([{ status: 401, json: { error: { message: `bad ${KEY}` } } }]);
  const e = await openAiChat({ base: s.url, key: KEY, model: "m", via: "V" }, noteSleeps()).ask("s", "q", SCHEMA).catch((x: Error & { status?: number }) => x);
  assert.equal((e as { status?: number }).status, 401);
  assert.equal((e as Error).message, "V said 401: bad [key hidden]");
});

test("a bad OLLAMA_HOST is a clear sentence that doesn't print the value", () => {
  assert.throws(() => ollamaBase("http://bad host SECRETVALUE:1"), (e: Error) => /^OLLAMA_HOST isn't an address/.test(e.message) && !e.message.includes("SECRETVALUE"));
  assert.throws(() => providerFor("ollama", { env: { OLLAMA_HOST: "ftp://box" } }), /OLLAMA_HOST must be an http/);
  assert.equal(ollamaBase("https://box.example"), "https://box.example");
});

test("the localhost guard refuses any other host, and a refused one fails the whole test file", async () => {
  // In this process: refused before it leaves, and noted (then un-noted, so this file still passes).
  await assert.rejects(fetch("https://api.openai.com/v1/chat/completions"), /test guard: https:\/\/api\.openai\.com is not localhost/);
  assert.deepEqual(offHost.splice(0), ["https://api.openai.com"]);
  // A file whose test swallows the refusal still fails at exit (and the same file without the off-host fetch passes).
  // Inside this folder (the test writes nowhere else), removed after.
  const dir = mkdtempSync(fileURLToPath(new URL(".guard-", import.meta.url)));
  try {
    const helper = fileURLToPath(new URL("./fake-server.ts", import.meta.url));
    const file = join(dir, "swallow.test.ts");
    writeFileSync(file, `import ${JSON.stringify(helper)};\nimport { test } from "node:test";\ntest("swallows", async () => { await fetch("https://example.com/").catch(() => {}); });\n`);
    // Run as a plain script (node:test still runs it), outside this runner's context so it isn't skipped as nested.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const run = spawnSync(process.execPath, [file], { encoding: "utf8", timeout: 30_000, env });
    assert.notEqual(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout + run.stderr, /test guard: tried to reach https:\/\/example\.com/);
    const control = join(dir, "control.test.ts");
    writeFileSync(control, `import ${JSON.stringify(helper)};\nimport { test } from "node:test";\ntest("nothing off-host", () => {});\n`);
    const ok = spawnSync(process.execPath, [control], { encoding: "utf8", timeout: 30_000, env });
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
