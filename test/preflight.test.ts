import assert from "node:assert/strict";
import { test } from "node:test";

import { REQUIRED_NODE_MAJOR, checkNodeVersion } from "../src/adapters/cli/preflight.ts";

test("current runtime passes the preflight", () => {
  assert.equal(checkNodeVersion(process.versions.node), null);
});

test("older majors are rejected with an actionable message", () => {
  const message = checkNodeVersion("22.18.0");
  assert.ok(message !== null);
  assert.match(message, new RegExp(`>= ${REQUIRED_NODE_MAJOR}`));
  assert.match(message, /nodejs\.org/);
  assert.match(message, /22\.18\.0/);
});

test("a garbage version string fails closed rather than crashing", () => {
  assert.ok(checkNodeVersion("not-a-version") !== null);
});
