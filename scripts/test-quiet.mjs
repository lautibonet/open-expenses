// Runs `ng test` once with plain output for agents and logs: no colour codes,
// the dots reporter (failures and a summary only), no bundle listing, no watch.
// Usage: node scripts/test-quiet.mjs [spec path ...]
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const specs = process.argv.slice(2).flatMap((spec) => ['--include', spec]);
// The builder has no option to hide its table of bundles (one line per spec).
const bundleRow = /^((Initial|Lazy) chunk files|\S+\.(js|css)|\s+)\s*\|/;

const child = spawn(
  process.execPath,
  ['node_modules/@angular/cli/bin/ng.js', 'test', '--watch=false', '--reporters=dot', ...specs],
  {
    stdio: ['inherit', 'pipe', 'inherit'],
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  },
);
createInterface({ input: child.stdout }).on('line', (line) => {
  if (!bundleRow.test(line)) console.log(line);
});
child.on('close', (status) => {
  process.exitCode = status ?? 1;
});
