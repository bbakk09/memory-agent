import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { OpenAiEmbeddingClient } from "../src/core/llm/embeddings.ts";
import { cosineSimilarity } from "../src/core/memory/rank.ts";

test("embedding client posts a batch and restores response order by index", async () => {
  let received: { model?: string; input?: string[] } = {};
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      received = JSON.parse(body) as { model?: string; input?: string[] };
      response.writeHead(200, { "Content-Type": "application/json" });
      // Deliberately out of order: index 1 before index 0.
      response.end(
        JSON.stringify({
          data: [
            { index: 1, embedding: [0, 1] },
            { index: 0, embedding: [1, 0] },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const client = new OpenAiEmbeddingClient({
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: "sk-test-not-real-000000000000",
    model: "text-embedding-3-small",
  });

  try {
    const vectors = await client.embed(["first", "second"]);
    assert.deepEqual(vectors, [
      [1, 0],
      [0, 1],
    ]);
    assert.equal(received.model, "text-embedding-3-small");
    assert.deepEqual(received.input, ["first", "second"]);
  } finally {
    server.close();
  }
});

test("embedding client rejects a mismatched response count", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const client = new OpenAiEmbeddingClient({
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: "sk-test-not-real-000000000000",
  });

  try {
    await assert.rejects(() => client.embed(["a", "b"]), /数量不匹配/);
  } finally {
    server.close();
  }
});

test("cosineSimilarity handles identical, orthogonal and degenerate vectors", () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([0, 0], [1, 0]), 0);
});
