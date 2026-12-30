// Runs the Playwright suite once with plain output for agents and logs. The
// html reporter is off, so nothing serves a report or waits after a failure.
// Runs chromium and firefox, as `npm run e2e` does, unless --project is given.
// Usage: node scripts/e2e-quiet.mjs [spec path | playwright flag ...]
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const choosesProject = args.some((arg) => /^--project(=|$)/.test(arg));
const projects = choosesProject ? [] : ['--project=chromium', '--project=firefox'];
/* Playwright's CLI is run directly, not through npx and a shell, so a flag
   value with spaces (`-g "edits a card"`) stays one argument. */
/* FORCE_COLOR=0 alone turns colour off: with NO_COLOR also set, every worker
   prints a Node warning about the two. */
const { NO_COLOR, ...env } = process.env;
const { status } = spawnSync(
  process.execPath,
  ['node_modules/@playwright/test/cli.js', 'test', '--reporter=line', ...projects, ...args],
  { stdio: 'inherit', env: { ...env, FORCE_COLOR: '0' } },
);
process.exit(status ?? 1);
