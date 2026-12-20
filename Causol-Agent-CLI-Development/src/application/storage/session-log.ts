/**
 * Session logs: one JSONL file per run, containing the exact event stream.
 *
 * Two reasons this exists:
 *  1. `causol replay` can re-render a real session with zero tokens — the demo
 *     backup for when the network or the API key misbehaves on stage.
 *  2. `causol cost report` and the eval harness read these files instead of
 *     re-deriving numbers from console output.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { readdir, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { EventEnvelope } from "../../core/events.ts";

/**
 * Defence in depth: nothing should ever put a key into an event, but if a model
 * echoes one back or an error message embeds it, the log on disk must not keep
 * it. Redaction happens at write time, so an already-written session is untouched.
 */
const SECRET_PATTERN = /sk-[A-Za-z0-9_-]{16,}/g;

export function redactSecrets(line: string): string {
  return line.replace(SECRET_PATTERN, "sk-***REDACTED***");
}

export interface SessionLog {
  sessionId: string;
  file: string;
  append(envelope: EventEnvelope): Promise<void>;
  close(): Promise<void>;
}

export async function openSessionLog(sessionsDir: string, sessionId: string): Promise<SessionLog> {
  const file = join(sessionsDir, `${sessionId}.jsonl`);
  await mkdir(dirname(file), { recursive: true });

  return {
    sessionId,
    file,
    async append(envelope) {
      const line = redactSecrets(JSON.stringify(envelope));
      await appendFile(file, `${line}\n`, "utf8");
    },
    async close() {
      // nothing to flush: appendFile is awaited per event, which is slower than a
      // write stream but guarantees a half-finished run is still readable.
    },
  };
}

export interface ReadSession {
  sessionId: string;
  envelopes: EventEnvelope[];
}

export async function readSession(sessionsDir: string, sessionId: string): Promise<ReadSession> {
  const file = join(sessionsDir, `${sessionId}.jsonl`);
  const raw = await readFile(file, "utf8");
  const envelopes: EventEnvelope[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    envelopes.push(JSON.parse(trimmed) as EventEnvelope);
  }
  return { sessionId, envelopes };
}

/** Deletes session logs last modified before `cutoffMs`; returns how many matched. */
export async function purgeSessions(
  sessionsDir: string,
  cutoffMs: number,
  dryRun = false,
): Promise<number> {
  let files: string[];
  try {
    files = await readdir(sessionsDir);
  } catch {
    return 0;
  }

  let count = 0;
  for (const file of files) {
    if (!file.endsWith(".jsonl")) continue;
    const full = join(sessionsDir, file);
    try {
      const info = await stat(full);
      if (info.mtimeMs < cutoffMs) {
        count += 1;
        if (!dryRun) await unlink(full);
      }
    } catch {
      // a file removed concurrently is not an error for purge
    }
  }
  return count;
}
