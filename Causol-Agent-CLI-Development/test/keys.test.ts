import assert from "node:assert/strict";
import { test } from "node:test";

import { looksLikeKey, sanitizeKey } from "../src/application/byok.ts";

const KEY = `sk-${"a".repeat(32)}`;

test("plain keys pass through untouched", () => {
  assert.equal(sanitizeKey(KEY), KEY);
});

test("bracketed-paste markers are stripped", () => {
  assert.equal(sanitizeKey(`\u001b[200~${KEY}\u001b[201~`), KEY);
});

test("quotes copied along with the key are stripped", () => {
  assert.equal(sanitizeKey(`"${KEY}"`), KEY);
  assert.equal(sanitizeKey(`'${KEY}'`), KEY);
});

test("a pasted Bearer prefix and line breaks are removed", () => {
  assert.equal(sanitizeKey(`Bearer ${KEY}`), KEY);
  assert.equal(sanitizeKey(`${KEY.slice(0, 20)}\n${KEY.slice(20)}`), KEY);
  assert.equal(sanitizeKey(`  ${KEY}  \r\n`), KEY);
});

test("looksLikeKey rejects short or malformed values", () => {
  assert.equal(looksLikeKey(KEY), true);
  assert.equal(looksLikeKey("sk-short"), false);
  assert.equal(looksLikeKey("not-a-key-at-all-but-long-enough"), false);
  assert.equal(looksLikeKey(""), false);
});
