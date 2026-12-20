#!/usr/bin/env node
/**
 * Structural boundary check — the CI enforcement of the project's core rule:
 *
 *   src/core/**  must stay UI-agnostic and IO-free.
 *
 * We do not use ESLint here on purpose: typescript-eslint does not support
 * TypeScript 7 yet, and a 40-line script that greps imports is both dependency-
 * free and easier to explain in a design review than a 300-line ESLint config.
 *
 * Run: node scripts/check-boundaries.mjs
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CORE_DIR = join(ROOT, "src", "core");

/** Packages / modules a core file may never import. */
const FORBIDDEN_SPECIFIERS = [
  "chalk",
  "ora",
  "commander",
  "cli-table3",
  "@clack/prompts",
  "node:readline",
  "node:readline/promises",
  "node:process",
];

/** Layers a core file may never import from. */
const FORBIDDEN_LAYER_SEGMENTS = ["/adapters/", "/application/"];

/** Source patterns that mean "core is talking to the user directly". */
const FORBIDDEN_PATTERNS = [
  { re: /process\.stdout/, why: "core emits AgentEvents; adapters print" },
  { re: /process\.stderr/, why: "core emits AgentEvents; adapters print" },
  { re: /process\.stdin/, why: "core never reads the terminal" },
  { re: /\bconsole\.(log|error|warn|info|debug)\s*\(/, why: "core never logs to the console" },
];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.m?ts$/.test(entry)) out.push(full);
  }
  return out;
}

function importSpecifiers(source) {
  const specs = [];
  const staticRe = /\bfrom\s+["']([^"']+)["']/g;
  const dynamicRe = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [staticRe, dynamicRe]) {
    let m;
    while ((m = re.exec(source)) !== null) specs.push({ spec: m[1], index: m.index });
  }
  return specs;
}

function lineOf(source, index) {
  return source.slice(0, index).split("\n").length;
}

const violations = [];
const files = walk(CORE_DIR);

for (const file of files) {
  const source = readFileSync(file, "utf8");
  const rel = relative(ROOT, file).replace(/\\/g, "/");

  for (const { spec, index } of importSpecifiers(source)) {
    const bare = spec.replace(/^node:/, "node:");
    if (FORBIDDEN_SPECIFIERS.includes(bare)) {
      violations.push({
        file: rel,
        line: lineOf(source, index),
        message: `imports "${spec}" — core must stay terminal-agnostic`,
      });
    }
    const normalized = spec.replace(/\\/g, "/");
    if (FORBIDDEN_LAYER_SEGMENTS.some((seg) => normalized.includes(seg))) {
      violations.push({
        file: rel,
        line: lineOf(source, index),
        message: `imports "${spec}" — core must not depend on adapters/application`,
      });
    }
  }

  for (const { re, why } of FORBIDDEN_PATTERNS) {
    const m = re.exec(source);
    if (m) {
      violations.push({ file: rel, line: lineOf(source, m.index), message: `matches ${re} — ${why}` });
    }
  }
}

if (violations.length > 0) {
  console.error(`\nBoundary check failed: ${violations.length} violation(s) in src/core\n`);
  for (const v of violations) console.error(`  ${v.file}:${v.line}  ${v.message}`);
  console.error("");
  process.exit(1);
}

console.log(`Boundary check passed (${files.length} core file(s), zero UI/IO coupling).`);
