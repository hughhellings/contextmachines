/**
 * Each wire format's request, as its public docs give it (doc URLs at the top of each adapter), checked
 * field by field on a fake server, with its canned answer read back into ai.ts's answer shape.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { anthropicMessages, ANTHROPIC_VERSION } from "./anthropic.ts";
import { fakeServer, noteSleeps, type Fake } from "./fake-server.ts";
import { geminiGenerate } from "./gemini.ts";
import { ollamaChat } from "./ollama.ts";
import { openAiChat } from "./openai.ts";
import type { AskImage } from "./types.ts";

const KEY = "sk-test-" + "0123456789abcdefWIRE";
const SCHEMA = { type: "object", properties: { action: { type: "string" } }, required: ["action"], additionalProperties: false };
const PNG: AskImage = { mimeType: "image/png", base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==" };
const JPG: AskImage = { mimeType: "image/jpeg", base64: "/9j/4AAQSkZJRgABAQ==" };
const fast = () => ({ ...noteSleeps(), retries: 3, timeoutMs: 5000 });

const servers: Fake[] = [];
async function serve(...args: Parameters<typeof fakeServer>) {
  const s = await fakeServer(...args);
  servers.push(s);
  return s;
}
after(() => Promise.all(servers.map((s) => s.close())));

// ---------- OpenAI Chat Completions (OpenAI, OpenRouter, Vercel AI Gateway, any compatible server) ----------

const chatReply = (content: string, usage?: object, model = "gpt-5-2026-01-01") => ({ json: { id: "c1", object: "chat.completion", model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], ...(usage ? { usage } : {}) } });

test("openai: POST /chat/completions with Bearer key, system + user messages and a json_schema response_format", async () => {
  const s = await serve([chatReply('{"action":"click"}', { prompt_tokens: 1200, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 1000 } })]);
  const ai = openAiChat({ base: `${s.url}/v1`, key: KEY, model: "gpt-5", via: "OpenAI API" }, fast());
  const answer = await ai.ask("You test websites.", "What next?", SCHEMA);
  const [r] = s.seen;
  assert.equal(r!.method, "POST");
  assert.equal(r!.path, "/v1/chat/completions");
  assert.equal(r!.headers.authorization, `Bearer ${KEY}`);
  assert.equal(r!.headers["content-type"], "application/json");
  assert.deepEqual(r!.body, {
    model: "gpt-5",
    messages: [{ role: "system", content: "You test websites." }, { role: "user", content: "What next?" }],
    response_format: { type: "json_schema", json_schema: { name: "answer", schema: SCHEMA } },
  });
  assert.equal(answer.text, '{"action":"click"}');
  // Prompt tokens include the cached ones: counted apart, as ai.ts's compatibleUsage does.
  assert.deepEqual(answer.usage, { input: 200, cacheRead: 1000, cacheWrite: 0, output: 40, model: "gpt-5-2026-01-01" });
});

test("openai: pictures go as image_url parts with data URLs, after the text", async () => {
  const s = await serve([chatReply("{}")]);
  await openAiChat({ base: s.url, key: KEY, model: "gpt-5", via: "OpenAI API" }, fast()).ask("sys", "Look.", SCHEMA, [PNG, JPG]);
  assert.deepEqual(s.seen[0]!.body.messages[1], {
    role: "user",
    content: [
      { type: "text", text: "Look." },
      { type: "image_url", image_url: { url: `data:image/png;base64,${PNG.base64}` } },
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${JPG.base64}` } },
    ],
  });
});

test("openai: a server that rejects json_schema (400) is asked again with json_object and the schema in the question", async () => {
  const s = await serve([{ status: 400, json: { error: { message: "response_format json_schema not supported" } } }, chatReply('{"action":"x"}')]);
  const answer = await openAiChat({ base: s.url, key: "", model: "local", via: "localhost" }, fast()).ask("sys", "Q", SCHEMA);
  assert.equal(s.seen.length, 2);
  assert.deepEqual(s.seen[1]!.body.response_format, { type: "json_object" });
  assert.match(s.seen[1]!.body.messages[1].content, /^Q\n\nAnswer with JSON only, following this JSON Schema:\n\{"type":"object"/);
  // No key: no authorization header at all.
  assert.equal(s.seen[0]!.headers.authorization, undefined);
  assert.equal(answer.text, '{"action":"x"}');
});

test("openrouter: usage.cost is read as dollars, and cache writes count apart", async () => {
  const s = await serve([chatReply("{}", { prompt_tokens: 500, completion_tokens: 10, cost: 0.0042, prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 50 } }, "anthropic/claude-sonnet-5-5")]);
  const a = await openAiChat({ base: `${s.url}/api/v1`, key: "sk-or-v1-" + "abcdefabcdef12345678", model: "anthropic/claude-sonnet-5-5", via: "OpenRouter" }, fast()).ask("s", "q", SCHEMA);
  assert.equal(s.seen[0]!.path, "/api/v1/chat/completions");
  assert.deepEqual(a.usage, { input: 350, cacheRead: 100, cacheWrite: 50, output: 10, costUsd: 0.0042, model: "anthropic/claude-sonnet-5-5" });
  assert.equal(a.costUsd, 0.0042);
});

test("openai: a refusal or an empty answer says why", async () => {
  const s = await serve([{ json: { choices: [{ message: { content: null, refusal: "I can't help with that." }, finish_reason: "stop" }] } }, { json: { choices: [{ message: { content: "" }, finish_reason: "length" }] } }]);
  const ai = openAiChat({ base: s.url, key: KEY, model: "gpt-5", via: "OpenAI API" }, fast());
  await assert.rejects(ai.ask("s", "q", SCHEMA), /OpenAI API gave no answer: it refused \(I can't help with that\.\)/);
  await assert.rejects(ai.ask("s", "q", SCHEMA), /OpenAI API gave no answer \(length\)/);
});

test("openai: a 404 says to check the model; a proxy's HTML page says it isn't JSON", async () => {
  const s = await serve([{ status: 404, json: { error: { message: "The model `gpt-9` does not exist" } } }, { text: "<html>gateway</html>" }]);
  const ai = openAiChat({ base: s.url, key: KEY, model: "gpt-9", via: "OpenAI API" }, fast());
  await assert.rejects(ai.ask("s", "q", SCHEMA), /^\w*Error: OpenAI API said 404: The model `gpt-9` does not exist \(is the model right\? set --model\)$/);
  await assert.rejects(ai.ask("s", "q", SCHEMA), /answered with something that isn't JSON: <html>gateway<\/html>/);
});

// ---------- Anthropic Messages ----------

test("anthropic: POST /v1/messages with x-api-key, anthropic-version, system, max_tokens and output_config.format", async () => {
  const s = await serve([{ json: { id: "m1", type: "message", model: "claude-opus-5-5-20261101", content: [{ type: "text", text: '{"action":"y"}' }], stop_reason: "end_turn", usage: { input_tokens: 30, cache_read_input_tokens: 900, cache_creation_input_tokens: 70, output_tokens: 12 } } }]);
  const a = await anthropicMessages({ base: s.url, key: "sk-ant-api03-ABCDEFGHIJKLMNOP", model: "claude-opus-5-5" }, fast()).ask("sys", "Q", SCHEMA);
  const r = s.seen[0]!;
  assert.equal(r.path, "/v1/messages");
  assert.equal(r.headers["x-api-key"], "sk-ant-api03-ABCDEFGHIJKLMNOP");
  assert.equal(r.headers["anthropic-version"], ANTHROPIC_VERSION);
  assert.equal(r.headers.authorization, undefined);
  assert.deepEqual(r.body, { model: "claude-opus-5-5", max_tokens: 16000, system: "sys", output_config: { format: { type: "json_schema", schema: SCHEMA } }, messages: [{ role: "user", content: "Q" }] });
  assert.equal(a.text, '{"action":"y"}');
  assert.deepEqual(a.usage, { input: 30, cacheRead: 900, cacheWrite: 70, output: 12, model: "claude-opus-5-5-20261101" });
});

test("anthropic: pictures go first as base64 image blocks, then the question", async () => {
  const s = await serve([{ json: { content: [{ type: "text", text: "{}" }], usage: { input_tokens: 1, output_tokens: 1 } } }]);
  await anthropicMessages({ base: s.url, key: "sk-ant-api03-ABCDEFGHIJKLMNOP", model: "m" }, fast()).ask("s", "Look.", SCHEMA, [PNG]);
  assert.deepEqual(s.seen[0]!.body.messages, [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG.base64 } }, { type: "text", text: "Look." }] }]);
});

test("anthropic: 529 overloaded is retried; an answer with no text says its stop reason", async () => {
  const s = await serve([{ status: 529, json: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } }, { json: { content: [], stop_reason: "refusal" } }]);
  const t = fast();
  await assert.rejects(anthropicMessages({ base: s.url, key: "sk-ant-api03-ABCDEFGHIJKLMNOP", model: "m" }, t).ask("s", "q", SCHEMA), /Anthropic API gave no answer \(refusal\)/);
  assert.equal(s.seen.length, 2);
  assert.equal(t.waits.length, 1);
});

// ---------- Google Gemini generateContent ----------

test("gemini: POST /v1beta/models/<model>:generateContent, key in x-goog-api-key (never the address), systemInstruction and responseJsonSchema", async () => {
  const s = await serve([{ json: { candidates: [{ content: { role: "model", parts: [{ text: '{"action":' }, { text: '"z"}' }] }, finishReason: "STOP" }], modelVersion: "gemini-2.5-pro-002", usageMetadata: { promptTokenCount: 800, cachedContentTokenCount: 300, candidatesTokenCount: 20, thoughtsTokenCount: 15, totalTokenCount: 835 } } }]);
  const key = "AIzaSyTESTTESTTESTTESTTESTTESTTEST12";
  const a = await geminiGenerate({ base: `${s.url}/v1beta`, key, model: "gemini-2.5-pro" }, fast()).ask("sys", "Q", SCHEMA);
  const r = s.seen[0]!;
  assert.equal(r.path, "/v1beta/models/gemini-2.5-pro:generateContent");
  assert.ok(!r.path.includes(key));
  assert.equal(r.headers["x-goog-api-key"], key);
  assert.deepEqual(r.body, {
    systemInstruction: { parts: [{ text: "sys" }] },
    contents: [{ role: "user", parts: [{ text: "Q" }] }],
    generationConfig: { responseMimeType: "application/json", responseJsonSchema: SCHEMA },
  });
  assert.equal(a.text, '{"action":"z"}');
  // Thinking is billed as output; cached prompt tokens counted apart.
  assert.deepEqual(a.usage, { input: 500, cacheRead: 300, cacheWrite: 0, output: 35, model: "gemini-2.5-pro-002" });
});

test("gemini: pictures go as inlineData parts after the text; thought parts are not the answer", async () => {
  const s = await serve([{ json: { candidates: [{ content: { parts: [{ text: "thinking…", thought: true }, { text: "{}" }] } }] } }]);
  const a = await geminiGenerate({ base: s.url, key: "AIzaSyTESTTESTTESTTESTTESTTESTTEST12", model: "gemini-2.5-flash" }, fast()).ask("s", "Look.", SCHEMA, [PNG]);
  assert.deepEqual(s.seen[0]!.body.contents[0].parts, [{ text: "Look." }, { inlineData: { mimeType: "image/png", data: PNG.base64 } }]);
  assert.equal(a.text, "{}");
  assert.equal(a.usage, undefined);
});

test("gemini: a 400 on the schema retries with JSON only; a blocked question says so", async () => {
  const s = await serve([{ status: 400, json: { error: { code: 400, message: "Invalid JSON payload", status: "INVALID_ARGUMENT" } } }, { json: { promptFeedback: { blockReason: "SAFETY" } } }]);
  const ai = geminiGenerate({ base: s.url, key: "AIzaSyTESTTESTTESTTESTTESTTESTTEST12", model: "gemini-2.5-pro" }, fast());
  await assert.rejects(ai.ask("s", "Q", SCHEMA), /Google Gemini API refused the question \(SAFETY\)/);
  assert.deepEqual(s.seen[1]!.body.generationConfig, { responseMimeType: "application/json" });
  assert.match(s.seen[1]!.body.contents[0].parts[0].text, /^Q\n\nAnswer with JSON only/);
});

test("gemini: its error body ([{error:{message}}] or {error:{message}}) gives the sentence", async () => {
  const s = await serve([{ status: 403, json: [{ error: { code: 403, message: "Method doesn't allow unregistered callers.", status: "PERMISSION_DENIED" } }] }]);
  await assert.rejects(geminiGenerate({ base: s.url, key: "AIzaSyTESTTESTTESTTESTTESTTESTTEST12", model: "g" }, fast()).ask("s", "q", SCHEMA), /^\w*Error: Google Gemini API said 403: Method doesn't allow unregistered callers\.$/);
  assert.equal(s.seen.length, 1);
});

// ---------- Ollama /api/chat ----------

test("ollama: POST /api/chat with stream false, the schema as format, no auth header, and its usage counts", async () => {
  const s = await serve([{ json: { model: "llama3.1", created_at: "2026-11-17T00:00:00Z", message: { role: "assistant", content: '{"action":"o"}' }, done: true, done_reason: "stop", prompt_eval_count: 61, eval_count: 9 } }]);
  const a = await ollamaChat({ base: s.url, model: "llama3.1" }, fast()).ask("sys", "Q", SCHEMA);
  const r = s.seen[0]!;
  assert.equal(r.path, "/api/chat");
  assert.equal(r.headers.authorization, undefined);
  assert.deepEqual(r.body, { model: "llama3.1", messages: [{ role: "system", content: "sys" }, { role: "user", content: "Q" }], stream: false, format: SCHEMA });
  assert.deepEqual(a.usage, { input: 61, cacheRead: 0, cacheWrite: 0, output: 9, model: "llama3.1" });
});

test("ollama: pictures go as the user message's images, bare base64", async () => {
  const s = await serve([{ json: { message: { content: "{}" }, done: true } }]);
  await ollamaChat({ base: s.url, model: "llava" }, fast()).ask("s", "Look.", SCHEMA, [PNG, JPG]);
  assert.deepEqual(s.seen[0]!.body.messages[1], { role: "user", content: "Look.", images: [PNG.base64, JPG.base64] });
});

test("ollama: a model that isn't pulled says how to pull it; a server that isn't running says to start it", async () => {
  const s = await serve([{ status: 404, json: { error: "model 'qwen9' not found" } }]);
  await assert.rejects(ollamaChat({ base: s.url, model: "qwen9" }, fast()).ask("s", "q", SCHEMA), /Ollama on this machine said 404: model 'qwen9' not found \(is the model pulled\? ollama pull qwen9\)/);
  const gone = await fakeServer([{}]);
  const dead = gone.url;
  await gone.close();
  const t = fast();
  await assert.rejects(ollamaChat({ base: dead, model: "llama3.1" }, t).ask("s", "q", SCHEMA), /couldn't reach Ollama on this machine at http:\/\/127\.0\.0\.1:\d+: ECONNREFUSED; is it running\? \(ollama serve\)/);
  // Nothing is there: no retries.
  assert.equal(t.waits.length, 0);
});
