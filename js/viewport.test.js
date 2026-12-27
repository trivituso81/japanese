#!/usr/bin/env node
/**
 * Assert the live shell uses a pinch-zoom-friendly viewport tag.
 * Run: node js/viewport.test.js
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failed = 0;
function eq(label, got, want) {
  if (String(got) !== String(want)) {
    failed += 1;
    console.error(`FAIL ${label}\n  got  ${got}\n  want ${want}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

const WANT = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">';
const index = readFileSync(join(root, "index.html"), "utf8");
const match = index.match(/<meta name="viewport" content="[^"]+">/);
eq("index.html viewport", match && match[0], WANT);
eq("viewport-fit=cover", /viewport-fit=cover/.test(index), true);
eq("maximum-scale=1", /maximum-scale=1/.test(index), true);

const japanese = readFileSync(join(root, "japanese.html"), "utf8");
eq("japanese.html viewport", /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/.test(japanese), true);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
