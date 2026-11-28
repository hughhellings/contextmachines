/** Retries, backoff, Retry-After, time limits and the stop: the shared POST (http.ts), through a real adapter. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fakeServer, noteSleeps, type Fake } from "./fake-server.ts";
import { postJson, retryAfterMs, RETRY_STATUS, STOPPED } from "./http.ts";
import { openAiChat } from "./openai.ts";

const SCHEMA = { type: "object" };
const OK = { json: { choices: [{ message: { content: "{}" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } } };
const servers: Fake[] = [];
async function serve(...args: Parameters<typeof fakeServer>) {
  const s = await fakeServer(...args);
  servers.push(s);
  return s;
}
after(() => Promise.all(servers.map((s) => s.close())));
const chat = (url: string, call: object) => openAiChat({ base: url, key: "sk-retry-0123456789abcdef", model: "m", via: "OpenAI API" }, call);

test("429 then 200: one retry, waiting what Retry-After asked", async () => {
  const s = await serve([{ status: 429, json: { error: { message: "Rate limit reached" } }, headers: { "retry-after": "2" } }, OK]);
  const t = noteSleeps();
  const a = await chat(s.url, { ...t }).ask("s", "q", SCHEMA);
  assert.equal(a.text, "{}");
  assert.equal(s.seen.length, 2);
  assert.deepEqual(t.waits, [2000]);
});

test("500, 502, 503 then 200: retried with exponential backoff (jitter between half and all of it)", async () => {
  const s = await serve([{ status: 500 }, { status: 502 }, { status: 503 }, OK]);
  const t = noteSleeps();
  await chat(s.url, { ...t, baseDelayMs: 1000, random: () => 1 }).ask("s", "q", SCHEMA);
  assert.deepEqual(t.waits, [1000, 2000, 4000]);
  const u = noteSleeps();
  const s2 = await serve([{ status: 500 }, OK]);
  await chat(s2.url, { ...u, baseDelayMs: 1000, random: () => 0 }).ask("s", "q", SCHEMA);
  assert.deepEqual(u.waits, [500]);
});

test("the retries run out: the last status and sentence, and how many tries", async () => {
  const s = await serve([{ status: 429, json: { error: { message: "Rate limit reached for gpt-5" } } }]);
  const t = noteSleeps();
  // The words keep "429", so ai.ts's withLight still passes a slow-down on rather than asking the bigger model.
  await assert.rejects(chat(s.url, { ...t, retries: 2 }).ask("s", "q", SCHEMA), (e: Error & { status?: number }) => {
    assert.equal(e.message, "OpenAI API said 429: Rate limit reached for gpt-5 (after 3 tries)");
    assert.equal(e.status, 429);
    return true;
  });
  assert.equal(s.seen.length, 3);
});

test("400, 401, 403, 404, 413, 422 are never retried", async () => {
  for (const status of [401, 403, 404, 413, 422]) {
    const s = await serve([{ status, json: { error: { message: `no ${status}` } } }]);
    const t = noteSleeps();
    await assert.rejects(chat(s.url, { ...t }).ask("s", "q", SCHEMA), new RegExp(`said ${status}: no ${status}`));
    assert.equal(s.seen.length, 1, `${status} sent once`);
    assert.equal(t.waits.length, 0);
  }
  for (const status of [400, 401, 403, 404, 413, 422]) assert.equal(RETRY_STATUS(status), false);
  for (const status of [408, 409, 429, 500, 502, 503, 504, 529]) assert.equal(RETRY_STATUS(status), true);
});

test("a Retry-After longer than the most it waits fails now, saying so", async () => {
  const s = await serve([{ status: 429, json: { error: { message: "slow down" } }, headers: { "retry-after": "3600" } }]);
  const t = noteSleeps();
  await assert.rejects(chat(s.url, { ...t, maxDelayMs: 30_000 }).ask("s", "q", SCHEMA), /said 429: slow down \(it asked to wait 3600s, longer than 30s\)/);
  assert.deepEqual(t.waits, []);
});

test("Retry-After as seconds or an HTTP date", () => {
  assert.equal(retryAfterMs("1.5"), 1500);
  assert.equal(retryAfterMs(new Date(10_000).toUTCString(), 4_000), 6_000);
  assert.equal(retryAfterMs("soon"), undefined);
  assert.equal(retryAfterMs(null), undefined);
});

test("a dropped connection is retried; the answer after it is used", async () => {
  const s = await serve(["drop", OK]);
  const t = noteSleeps();
  const a = await chat(s.url, { ...t }).ask("s", "q", SCHEMA);
  assert.equal(a.text, "{}");
  assert.equal(t.waits.length, 1);
});

test("a server that never answers fails after the time limit, with the limit in the words", async () => {
  const s = await serve(["hang"]);
  const began = Date.now();
  await assert.rejects(chat(s.url, { timeoutMs: 300, retries: 0 }).ask("s", "q", SCHEMA), /^\w*Error: OpenAI API didn't answer in 0\.3s$/);
  assert.ok(Date.now() - began < 3000);
});

test("the stop ends a backoff wait at once, with ai.ts's stopped words", async () => {
  const s = await serve([{ status: 503 }]);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 50);
  const began = Date.now();
  await assert.rejects(chat(s.url, { signal: () => stop.signal, baseDelayMs: 60_000, maxDelayMs: 120_000, random: () => 1 }).ask("s", "q", SCHEMA), new RegExp(`^\\w*Error: ${STOPPED}$`));
  assert.ok(Date.now() - began < 3000, "the 60s wait was cut short");
});

test("the stop ends an attempt in flight", async () => {
  const s = await serve(["hang"]);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 50);
  await assert.rejects(postJson({ url: s.url, headers: {}, body: {}, via: "X", secrets: [] }, { signal: () => stop.signal }), new RegExp(STOPPED));
});
