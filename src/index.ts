#!/usr/bin/env node
/**
 * Process entry point. Its only job is to pick an adapter and hand over argv;
 * any logic that lives here would be unreachable from tests or a future server.
 */
import { runCli } from "./adapters/cli/index.ts";

await runCli(process.argv);
