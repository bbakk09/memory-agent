import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { DeepSeekProvider, LlmError } from "../src/core/llm/deepseek.ts";

/**
 * A server that sends a valid chunk and then goes silent without closing the
 * connection. The total timeout may be far away; the idle watchdog must fire.
 */
test("a silent socket is aborted by the idle watchdog", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n');
    // then stay silent, socket open
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const provider = new DeepSeekProvider({
    apiKey: "sk-test-not-real",
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: 10_000,
    idleTimeoutMs: 400,
    maxRetries: 0,
  });

  const started = Date.now();
  try {
    await assert.rejects(
      () =>
        provider.complete(
          { model: "deepseek-flash", messages: [{ role: "user", content: "ping" }] },
          { onDelta: () => {} },
        ),
      (error: unknown) => error instanceof LlmError && error.code === "E_IDLE_TIMEOUT",
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 5_000, `expected the idle watchdog to fire fast, took ${elapsed}ms`);
  } finally {
    server.close();
  }
});

test("reasoning tokens are reported through onProgress", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write('data: {"choices":[{"delta":{"reasoning_content":"让我想想"}}]}\n\n');
    response.write('data: {"choices":[{"delta":{"content":"{}"}}]}\n\n');
    response.write("data: [DONE]\n\n");
    response.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const provider = new DeepSeekProvider({
    apiKey: "sk-test-not-real",
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: 5_000,
    maxRetries: 0,
  });

  const seen: { reasoningChars: number; contentChars: number }[] = [];
  try {
    const result = await provider.complete(
      { model: "deepseek-flash", messages: [{ role: "user", content: "ping" }] },
      { onDelta: () => {}, onProgress: (info) => seen.push(info) },
    );
    assert.equal(result.content, "{}");
    assert.ok(seen.length > 0, "expected progress callbacks");
    assert.ok(
      seen.some((info) => info.reasoningChars > 0),
      "reasoning tokens should be counted even though they are not content",
    );
  } finally {
    server.close();
  }
});
