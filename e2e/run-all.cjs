'use strict';

/*
 * Runs Lamca's desktop checks (every *.e2e.cjs file here), one file after another.
 * Build first (npm run e2e does). On Linux without a screen, run it under xvfb-run.
 *
 *   npm run e2e               every file
 *   npm run e2e -- saving     only files whose name contains "saving"
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const filters = process.argv.slice(2);
const files = fs
  .readdirSync(__dirname)
  .filter((file) => file.endsWith('.e2e.cjs'))
  .filter((file) => filters.length === 0 || filters.some((f) => file.includes(f)))
  .sort();

// Each file takes about a minute. One that runs far longer is stuck, so stop it.
const FILE_TIMEOUT_MS = 5 * 60_000;

const failed = [];
for (const file of files) {
  console.log(`\n=== ${file} ===`);
  const result = spawnSync(process.execPath, [path.join(__dirname, file)], {
    stdio: 'inherit',
    timeout: FILE_TIMEOUT_MS,
  });
  if (result.error?.code === 'ETIMEDOUT') console.log(`${file} was stopped after 5 minutes.`);
  if (result.status !== 0) failed.push(file);
}
console.log(
  failed.length > 0
    ? `\nFailed: ${failed.join(', ')}`
    : `\nAll ${files.length} desktop check files passed.`
);
process.exit(failed.length > 0 || files.length === 0 ? 1 : 0);
