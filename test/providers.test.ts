import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { LlmError, OpenAiCompatibleProvider } from "../src/core/llm/openai-compat.ts";
import { baseUrlFor, modelFor, providerRoutes } from "../src/application/providers.ts";

test("OpenAI-compatible provider calls /models and /chat/completions under the base URL", async () => {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(request.url ?? "");
    if (request.url === "/v1/models") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "gpt-4o-mini" }, { id: "gpt-4o" }] }));
      return;
    }
    if (request.url === "/v1/chat/completions") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          choices: [{ message: { content: "{\"ok\":true}" } }],
          usage: { prompt_tokens: 5, completion_tokens: 3 },
        }),
      );
      return;
    }
    response.writeHead(404);
    response.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const provider = new OpenAiCompatibleProvider({
    id: "openai",
    apiKey: "sk-test-not-real-000000000000",
    baseUrl: `http://127.0.0.1:${port}/v1`,
    timeoutMs: 5_000,
    maxRetries: 0,
  });

  try {
    const models = await provider.verify();
    assert.deepEqual(models, ["gpt-4o-mini", "gpt-4o"]);

    const result = await provider.complete({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "ping" }],
    });
    assert.equal(result.content, "{\"ok\":true}");
    assert.equal(result.usage.inputTokens, 5);
    assert.deepEqual(seen, ["/v1/models", "/v1/chat/completions"]);
  } finally {
    server.close();
  }
});

test("an empty key or base URL is rejected before any request", () => {
  assert.throws(
    () => new OpenAiCompatibleProvider({ id: "x", apiKey: "", baseUrl: "http://x" }),
    (error: unknown) => error instanceof LlmError && error.code === "E_NO_KEY",
  );
  assert.throws(
    () => new OpenAiCompatibleProvider({ id: "x", apiKey: "sk-1", baseUrl: "  " }),
    (error: unknown) => error instanceof LlmError && error.code === "E_NO_BASE_URL",
  );
});

test("provider profiles pick tier models and base URLs", () => {
  assert.deepEqual(providerRoutes("deepseek"), {
    1: { provider: "deepseek", model: "deepseek-flash" },
    2: { provider: "deepseek", model: "deepseek-flash" },
    3: { provider: "deepseek", model: "deepseek-v4-pro" },
  });
  assert.deepEqual(providerRoutes("openai"), {
    1: { provider: "openai", model: "gpt-4o-mini" },
    2: { provider: "openai", model: "gpt-4o-mini" },
    3: { provider: "openai", model: "gpt-4o" },
  });
  assert.equal(modelFor("openai", 3), "gpt-4o");

  assert.equal(baseUrlFor("deepseek"), "https://api.deepseek.com");
  assert.equal(baseUrlFor("openai"), "https://api.openai.com/v1");
  assert.throws(() => baseUrlFor("custom"), /CAUSOL_BASE_URL/);
});
