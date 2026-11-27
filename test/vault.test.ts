import assert from "node:assert/strict";
import { test } from "node:test";

import { KeyVault, maskKey, VaultError } from "../src/core/byok/vault.ts";

function memoryStore() {
  let value: string | null = null;
  return {
    read: async () => value,
    write: async (data: string) => {
      value = data;
    },
    raw: () => value,
  };
}

const KEY = Buffer.alloc(32, 7);

test("stores and retrieves a key without keeping plaintext on disk", async () => {
  const store = memoryStore();
  const vault = new KeyVault(store, KEY);

  await vault.set("deepseek", "sk-abcdefghijklmnopqrstuvwxyz");
  const onDisk = store.raw();

  assert.ok(onDisk !== null);
  assert.doesNotMatch(onDisk, /sk-abcdefghij/, "plaintext key must never be written");
  assert.equal(await vault.get("deepseek"), "sk-abcdefghijklmnopqrstuvwxyz");
});

test("set replaces an existing provider entry instead of duplicating it", async () => {
  const store = memoryStore();
  const vault = new KeyVault(store, KEY);

  await vault.set("deepseek", "sk-first-key-0000000000");
  await vault.set("deepseek", "sk-second-key-111111111");

  const entries = await vault.list();
  assert.equal(entries.length, 1);
  assert.equal(await vault.get("deepseek"), "sk-second-key-111111111");
});

test("remove reports whether anything was deleted", async () => {
  const store = memoryStore();
  const vault = new KeyVault(store, KEY);

  await vault.set("deepseek", "sk-some-key-00000000000");
  assert.equal(await vault.remove("deepseek"), true);
  assert.equal(await vault.remove("deepseek"), false);
  assert.equal(await vault.get("deepseek"), null);
});

test("a different master key cannot decrypt the vault", async () => {
  const store = memoryStore();
  await new KeyVault(store, KEY).set("deepseek", "sk-secret-value-0000000");

  const other = new KeyVault(store, Buffer.alloc(32, 9));
  await assert.rejects(() => other.get("deepseek"), VaultError);
});

test("corrupt vault files are refused rather than silently overwritten", async () => {
  let value: string | null = "{not json";
  const store = {
    read: async () => value,
    write: async (data: string) => {
      value = data;
    },
  };
  const vault = new KeyVault(store, KEY);

  await assert.rejects(() => vault.list(), VaultError);
});

test("maskKey never leaks the middle of a key", () => {
  const masked = maskKey("sk-1234567890abcdefghij");
  assert.match(masked, /^sk-123\.\.\.ghij$/);
  assert.equal(maskKey("short"), "****");
});
