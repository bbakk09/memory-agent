/**
 * BYOK key vault.
 *
 * Core holds only the crypto and the record shape — no filesystem, no
 * environment lookups. Storage arrives as a `BlobStore`, which keeps this layer
 * testable with an in-memory fake and keeps "core has no IO" honest.
 *
 * Threat model (stated plainly, not oversold): AES-256-GCM with a master key
 * stored next to the vault and protected by filesystem ACLs. This defeats
 * "someone reads your files" and "you accidentally commit the key", not an
 * attacker who already has your Windows user token.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface BlobStore {
  read(): Promise<string | null>;
  write(data: string): Promise<void>;
}

export interface VaultEntry {
  provider: string;
  /** base64(iv | authTag | ciphertext) */
  cipher: string;
  createdAt: string;
}

export interface VaultFile {
  version: 1;
  entries: VaultEntry[];
}

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultError";
  }
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Never show a key in full: `sk-abcd...wxyz` is enough to recognise it. */
export function maskKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return "****";
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export class KeyVault {
  private readonly store: BlobStore;
  private readonly masterKey: Buffer;

  constructor(store: BlobStore, masterKey: Buffer) {
    if (masterKey.length !== 32) {
      throw new VaultError("master key must be exactly 32 bytes");
    }
    this.store = store;
    this.masterKey = masterKey;
  }

  private async load(): Promise<VaultFile> {
    const raw = await this.store.read();
    if (raw === null || raw.trim().length === 0) {
      return { version: 1, entries: [] };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new VaultError("vault file is not valid JSON — refusing to touch it");
    }
    const record = parsed as Partial<VaultFile>;
    if (record.version !== 1 || !Array.isArray(record.entries)) {
      throw new VaultError("vault file has an unknown shape — refusing to touch it");
    }
    return { version: 1, entries: record.entries as VaultEntry[] };
  }

  private async save(file: VaultFile): Promise<void> {
    await this.store.write(`${JSON.stringify(file, null, 2)}\n`);
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.masterKey, iv);
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }

  private decrypt(payload: string): string {
    const raw = Buffer.from(payload, "base64");
    if (raw.length < IV_BYTES + TAG_BYTES) {
      throw new VaultError("stored key is truncated or corrupt");
    }
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const body = raw.subarray(IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv("aes-256-gcm", this.masterKey, iv);
    decipher.setAuthTag(tag);
    try {
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
    } catch {
      throw new VaultError("could not decrypt stored key (wrong master key?)");
    }
  }

  async list(): Promise<{ provider: string; createdAt: string }[]> {
    const file = await this.load();
    return file.entries.map((entry) => ({ provider: entry.provider, createdAt: entry.createdAt }));
  }

  async get(provider: string): Promise<string | null> {
    const file = await this.load();
    const entry = file.entries.find((candidate) => candidate.provider === provider);
    if (entry === undefined) return null;
    return this.decrypt(entry.cipher);
  }

  async set(provider: string, apiKey: string): Promise<void> {
    const file = await this.load();
    const entry: VaultEntry = {
      provider,
      cipher: this.encrypt(apiKey.trim()),
      createdAt: new Date().toISOString(),
    };
    const next = file.entries.filter((candidate) => candidate.provider !== provider);
    next.push(entry);
    await this.save({ version: 1, entries: next });
  }

  async remove(provider: string): Promise<boolean> {
    const file = await this.load();
    const next = file.entries.filter((candidate) => candidate.provider !== provider);
    if (next.length === file.entries.length) return false;
    await this.save({ version: 1, entries: next });
    return true;
  }
}
