import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { DeepSeekProvider, LlmError } from "../src/core/llm/deepseek.ts";

/**
 * Reproduces the failure seen in the wild: the server sends headers and then
 * never finishes the stream. Without a watchdog the CLI hangs forever.
 */
test("a stalled stream is aborted by the watchdog instead of hanging", async () => {
  const server = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n');
    // deliberately never end the response
    void request;
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const provider = new DeepSeekProvider({
    apiKey: "sk-test-not-real",
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: 600,
    maxRetries: 0,
  });

  const started = Date.now();
  const started2 = started;
  try {
    await assert.rejects(
      () =>
        provider.complete(
          { model: "deepseek-flash", messages: [{ role: "user", content: "ping" }] },
          { onDelta: () => {} },
        ),
      (error: unknown) => error instanceof LlmError && error.code === "E_TIMEOUT",
    );
    const elapsed = Date.now() - started2;
    assert.ok(elapsed < 5_000, `expected a fast failure, took ${elapsed}ms`);
  } finally {
    server.close();
  }
});
