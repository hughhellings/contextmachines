/**
 * Drop-in with ai.ts as it is today: an adapter here, through ai.ts's `seeing` (which turns the run's
 * pictures into the provider's), is an AskJson, and ai.ts's own timedAi and withLight take it
 * unchanged, noting its tokens and passing a slow-down on.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { AskJson } from "../../packages/understanding/src/features/describe.ts";
import { seeing, timedAi, withLight, type Ai, type AskTiming } from "../ai.ts";
import { fakeServer, noteSleeps, type Fake } from "./fake-server.ts";
import { providerFor } from "./index.ts";
import { openAiChat } from "./openai.ts";

const servers: Fake[] = [];
after(() => Promise.all(servers.map((s) => s.close())));

test("an adapter is an AskJson and an Ai; timedAi notes its usage as ai.ts's own providers' is", async () => {
  const s = await fakeServer([{ json: { model: "gpt-5", choices: [{ message: { content: "{}" } }], usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 60 } } } }]);
  servers.push(s);
  const adapter = openAiChat({ base: s.url, key: "sk-compat-" + "0123456789abcdef", model: "gpt-5", via: "OpenAI API" }, noteSleeps());
  const asJson: AskJson = seeing(adapter);
  const ai: Ai = seeing(adapter);
  assert.equal(asJson.model, "gpt-5");
  const noted: AskTiming[] = [];
  await timedAi(ai, noted, Date.now()).ask("system words", "q", { type: "object" });
  assert.equal(noted.length, 1);
  assert.deepEqual(noted[0]!.tokens, { input: 40, cacheRead: 60, cacheWrite: 0, output: 5 });
  assert.equal(noted[0]!.model, "gpt-5");
});

test("withLight: the small model's 429 (after its retries) is passed on, not sent to the main model", async () => {
  const small = await fakeServer([{ status: 429, json: { error: { message: "Rate limit reached" } } }]);
  const main = await fakeServer([{ json: { choices: [{ message: { content: "{}" } }] } }]);
  servers.push(small, main);
  const make = (url: string, model: string) => seeing(openAiChat({ base: url, key: "sk-compat-" + "0123456789abcdef", model, via: "OpenAI API" }, { ...noteSleeps(), retries: 1 }));
  const ai = withLight(make(main.url, "gpt-5"), make(small.url, "gpt-5-mini"));
  await assert.rejects(ai.light!.ask("s", "q", {}), /said 429/);
  assert.equal(main.seen.length, 0);
});

test("the words report.test.ts holds for ai.ts's errors come out the same through providerFor", async () => {
  // A closed port, named by its base URL with no dangling colon.
  const closed = providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: "http://127.0.0.1:9/v1" } }).main;
  const said = await closed.ask("s", "q", {}).then(() => "", (e: Error) => e.message);
  assert.match(said, /^couldn't reach 127\.0\.0\.1:9 at http:\/\/127\.0\.0\.1:9\/v1: \S/);
  assert.doesNotMatch(said, /: $|: \)/);
  // A refusal's sentence, out of the braces, under each provider's name.
  const sentence = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";
  const s = await fakeServer([{ status: 400, json: { type: "error", error: { type: "invalid_request_error", message: sentence }, request_id: "req_0" } }]);
  servers.push(s);
  const anthropic = providerFor("anthropic", { env: { ANTHROPIC_API_KEY: "test-not-a-key", ANTHROPIC_BASE_URL: s.url } }).main;
  assert.equal(anthropic.via, "Anthropic API");
  assert.equal(await anthropic.ask("s", "q", {}).then(() => "", (e: Error) => e.message), `Anthropic said 400: ${sentence}`);
  const compatible = providerFor("openai-compatible", { model: "m", env: { OPENAI_BASE_URL: `${s.url}/v1` } }).main;
  assert.equal(await compatible.ask("s", "q", {}).then(() => "", (e: Error) => e.message), `${new URL(s.url).host} said 400: ${sentence}`);
});
