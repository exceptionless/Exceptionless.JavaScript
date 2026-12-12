#!/usr/bin/env node
// Stamps the computed build version over the "3.0.0-dev" placeholder in the
// core configuration, the root and workspace package.json files, and
// package-lock.json. Used by CI before `npm ci`; uses only Node built-ins.
//
// Usage: node scripts/set-version.mjs <version>

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER = "3.0.0-dev";
const VERSION_PATTERN = /^\d+\.\d+\.\d+\S*$/;

const version = process.argv[2];
if (!version || !VERSION_PATTERN.test(version)) {
  console.error(`Usage: node scripts/set-version.mjs <version> (got: ${version ?? "nothing"})`);
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootPackage = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

function workspaceDirs(patterns) {
  return patterns.flatMap((pattern) => {
    if (!pattern.endsWith("/*")) {
      return [pattern];
    }

    const parent = pattern.slice(0, -2);
    return readdirSync(join(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}`);
  });
}

const files = [
  "packages/core/src/configuration/Configuration.ts",
  "package.json",
  "package-lock.json",
  ...workspaceDirs(rootPackage.workspaces ?? [])
    .map((dir) => `${dir}/package.json`)
    .filter((file) => existsSync(join(root, file)))
];

let total = 0;
for (const file of files) {
  const path = join(root, file);
  const content = readFileSync(path, "utf8");
  const parts = content.split(PLACEHOLDER);
  if (parts.length === 1) {
    continue;
  }

  writeFileSync(path, parts.join(version));
  total += parts.length - 1;
  console.log(`${file}: ${parts.length - 1} replacement(s)`);
}

if (total === 0) {
  console.error(`No "${PLACEHOLDER}" placeholders found; nothing was versioned.`);
  process.exit(1);
}

console.log(`Set version ${version} (${total} replacement(s) in total).`);
