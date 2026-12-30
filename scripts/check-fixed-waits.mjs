// Fails when a unit spec gains a fixed wait (Issue #230): a sleep passes on an
// idle machine and fails on a busy one. Each spec may hold at most the number
// of waits in fixed-waits-baseline.json, none if it is not listed, and the
// baseline must match the real count so it only ever goes down.
// Usage: node scripts/check-fixed-waits.mjs [--lower]
//   --lower  lower the baseline to the real counts; never raises it
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const BASELINE = 'scripts/fixed-waits-baseline.json';

function parse(file) {
  return ts.createSourceFile(file, readFileSync(file, 'utf-8'), ts.ScriptTarget.Latest, true);
}

function visit(node, callback) {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

function isTimerCall(node) {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  return (ts.isPropertyAccessExpression(callee) ? callee.name : callee).text === 'setTimeout';
}

// `new Promise((resolve) => setTimeout(resolve, ms))`, or the awaited timer
// from node:timers/promises.
function isSleep(node) {
  if (isTimerCall(node)) return ts.isAwaitExpression(node.parent);
  if (!ts.isNewExpression(node) || node.expression.getText() !== 'Promise') return false;
  let hasTimer = false;
  visit(node, (inner) => (hasTimer ||= isTimerCall(inner)));
  return hasTimer;
}

// The name of the closest named function around a node, if any. A callback
// (a test body, a mock) has no name, so what it waits for counts in place.
function enclosingFunctionName(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isFunctionDeclaration(parent)) return parent.name?.text;
    const isFunctionValue = ts.isArrowFunction(parent) || ts.isFunctionExpression(parent);
    if (isFunctionValue && ts.isVariableDeclaration(parent.parent)) return parent.parent.name.text;
  }
  return undefined;
}

// A sleep helper is a named function that sleeps, directly or through another
// helper. Its calls count as waits; the sleep inside it does not.
function findWaits(source, sharedHelpers = new Set()) {
  const sleeps = [];
  const calls = [];
  const helpers = new Set();
  visit(source, (node) => {
    if (isSleep(node)) sleeps.push(node);
    else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) calls.push(node);
    else if (ts.isImportSpecifier(node)) {
      const imported = (node.propertyName ?? node.name).text;
      const isRenamedTimer = imported === 'setTimeout' && node.propertyName;
      if (sharedHelpers.has(imported) || isRenamedTimer) helpers.add(node.name.text);
    }
  });
  let waits;
  let known;
  do {
    known = helpers.size;
    waits = [...sleeps, ...calls.filter((call) => helpers.has(call.expression.text))];
    for (const wait of waits) {
      const name = enclosingFunctionName(wait);
      if (name) helpers.add(name);
    }
  } while (helpers.size > known);
  return { helpers, count: waits.filter((wait) => !enclosingFunctionName(wait)).length };
}

const files = globSync('src/**/*.ts').map((file) => file.replaceAll('\\', '/')).sort();
const sources = new Map(files.map((file) => [file, parse(file)]));
const sharedHelpers = new Set(
  files
    .filter((file) => !file.endsWith('.spec.ts'))
    .flatMap((file) => [...findWaits(sources.get(file)).helpers]),
);
const counts = new Map(
  files
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => [file, findWaits(sources.get(file), sharedHelpers).count]),
);

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf-8')) : {};
const over = [...counts].filter(([file, count]) => count > (baseline[file] ?? 0));
const stale = Object.keys(baseline).filter((file) => (counts.get(file) ?? 0) < baseline[file]);

for (const [file, count] of over) {
  console.error(
    `${file}: ${count} fixed waits, ${baseline[file] ?? 0} allowed. ` +
      'Do not sleep in a spec: poll the expected result with `await vi.waitFor(() => expect(...))`.',
  );
}

if (stale.length > 0 && process.argv.includes('--lower')) {
  for (const file of stale) {
    const count = counts.get(file) ?? 0;
    if (count > 0) baseline[file] = count;
    else delete baseline[file];
  }
  writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + '\n');
  console.log(`Lowered the baseline of ${stale.length} file(s) in ${BASELINE}.`);
} else {
  for (const file of stale) {
    console.error(
      `${file}: ${counts.get(file) ?? 0} fixed waits, but the baseline says ${baseline[file]}. ` +
        'Lower it with `npm run check:waits -- --lower`.',
    );
  }
  if (stale.length > 0) process.exitCode = 1;
}
if (over.length > 0) process.exitCode = 1;
