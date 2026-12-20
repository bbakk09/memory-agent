/**
 * Opens the memory database, honouring the optional at-rest encryption.
 *
 * Encryption is sticky: once a database carries `meta.encryption = 1` (set by
 * `causol memory encrypt` or by `CAUSOL_ENCRYPT_AT_REST=1`), every open loads
 * the master key and decrypts fields. The key is the same one the vault uses.
 */
import { tryResolveEmbeddingClient } from "../embeddings.ts";
import { SqliteMemory } from "./memory-store.ts";
import type { AgentPaths } from "./paths.ts";
import { loadOrCreateMasterKeySync, readMasterKeySync, resolvePaths } from "./paths.ts";

export function openMemory(
  sessionId: string,
  paths: AgentPaths = resolvePaths(),
): SqliteMemory {
  const embedder = tryResolveEmbeddingClient();
  const probe = SqliteMemory.open(paths.memoryDbFile, sessionId);
  const envWantsEncryption = process.env["CAUSOL_ENCRYPT_AT_REST"] === "1";

  if (!probe.encryptionEnabled()) {
    if (!envWantsEncryption) return probe;
    probe.close();
    const key = loadOrCreateMasterKeySync(paths.masterKeyFile);
    const store = SqliteMemory.open(paths.memoryDbFile, sessionId, {
      encryptionKey: key,
      ...(embedder === undefined ? {} : { embedder }),
    });
    store.setEncryptionEnabled(true);
    return store;
  }

  probe.close();
  const key = readMasterKeySync(paths.masterKeyFile);
  if (key === null) {
    throw new Error(
      "该记忆库已启用加密，但找不到 master key（master.key）。" +
        "请恢复 `agent` 配置目录下的 master.key，或删除记忆库后重建。",
    );
  }
  return SqliteMemory.open(paths.memoryDbFile, sessionId, {
    encryptionKey: key,
    ...(embedder === undefined ? {} : { embedder }),
  });
}
