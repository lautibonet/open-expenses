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

function unwrap(node) {
  while (node && (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node))) {
    node = node.expression;
  }
  return node;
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

// The sleep that is a function's whole body, if that is all it does.
function onlySleep(fn) {
  if (!fn?.body) return null;
  let result = fn.body;
  if (ts.isBlock(result)) {
    if (result.statements.length !== 1) return null;
    result = result.statements[0].expression;
  }
  result = unwrap(result);
  return result && isSleep(result) ? result : null;
}

// The sleep helpers a file defines: name -> the sleep inside each definition.
function sleepHelpers(source) {
  const helpers = new Map();
  visit(source, (node) => {
    const fn = ts.isFunctionDeclaration(node)
      ? node
      : ts.isVariableDeclaration(node) &&
          node.initializer &&
          (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
        ? node.initializer
        : null;
    const sleep = onlySleep(fn);
    if (sleep && node.name) helpers.set(node.name.text, [...(helpers.get(node.name.text) ?? []), sleep]);
  });
  return helpers;
}

function countFixedWaits(source, sharedHelpers) {
  const helpers = sleepHelpers(source);
  const names = new Set(helpers.keys());
  const definitions = new Set([...helpers.values()].flat());
  let count = 0;
  visit(source, (node) => {
    if (ts.isImportSpecifier(node) && sharedHelpers.has((node.propertyName ?? node.name).text)) {
      names.add(node.name.text);
    }
    if (isSleep(node) && !definitions.has(node)) count++;
    if (ts.isCallExpression(node) && names.has(node.expression.text)) count++;
  });
  return count;
}

const files = globSync('src/**/*.ts').map((file) => file.replaceAll('\\', '/')).sort();
const sources = new Map(files.map((file) => [file, parse(file)]));
const sharedHelpers = new Set(
  files
    .filter((file) => !file.endsWith('.spec.ts'))
    .flatMap((file) => [...sleepHelpers(sources.get(file)).keys()]),
);
const counts = new Map(
  files
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => [file, countFixedWaits(sources.get(file), sharedHelpers)]),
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
