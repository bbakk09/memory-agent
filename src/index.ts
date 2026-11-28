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

const { runCli } = await import("./adapters/cli/index.ts");

await runCli(process.argv);
