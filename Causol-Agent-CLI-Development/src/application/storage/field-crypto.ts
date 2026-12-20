/**
 * Field-level encryption for SQLite text columns.
 *
 * Uses the same 32-byte master key as the key vault (AES-256-GCM), but keeps
 * each value self-describing with a prefix, so a database can hold a mix of
 * plaintext (rows written before enabling encryption) and encrypted values.
 * No new dependency: `node:crypto` only.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const ENCRYPTED_PREFIX = "c:v1:";

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function isEncryptedField(value: string): boolean {
  return value.startsWith(ENCRYPTED_PREFIX);
}

export function encryptField(plain: string, key: Buffer): string {
  if (key.length !== 32) throw new Error("encryption key must be exactly 32 bytes");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${ENCRYPTED_PREFIX}${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

export function decryptField(value: string, key: Buffer): string {
  if (!isEncryptedField(value)) return value;
  const raw = Buffer.from(value.slice(ENCRYPTED_PREFIX.length), "base64");
  if (raw.length < IV_BYTES + TAG_BYTES) {
    throw new Error("stored value is truncated or corrupt");
  }
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const body = raw.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("could not decrypt stored value (wrong master key?)");
  }
}
