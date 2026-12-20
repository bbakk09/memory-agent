#!/usr/bin/env node
/**
 * Process entry point. Its only job is to gate the runtime, pick an adapter, and
 * hand over argv; any logic that lives here would be unreachable from tests.
 */
import { checkNodeVersion } from "./adapters/cli/preflight.ts";

const versionError = checkNodeVersion(process.versions.node);
if (versionError !== null) {
  process.stderr.write(versionError);
  process.exit(1);
}

// Must happen before any renderer module is imported: chalk decides whether the
// terminal supports colour at import time, and it honours the NO_COLOR standard.
if (process.argv.includes("--no-color") && process.env["NO_COLOR"] === undefined) {
  process.env["NO_COLOR"] = "1";
}

const { runCli } = await import("./adapters/cli/index.ts");

try {
  await runCli(process.argv);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`✖ ${message}\n`);
  if (process.env["CAUSOL_DEBUG"] === "1" && error instanceof Error && error.stack !== undefined) {
    process.stderr.write(`${error.stack}\n`);
  }
  process.exitCode = 2;
}
