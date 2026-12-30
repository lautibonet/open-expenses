import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const script = resolve(process.cwd(), 'scripts/check-fixed-waits.mjs');
const baselinePath = 'scripts/fixed-waits-baseline.json';

const helper = 'const flush = () => new Promise<void>((r) => setTimeout(r, 10));\n';
const inlineWait = 'await new Promise((r) => setTimeout(r, 10));\n';

// Issue #230: the check is driven the way npm and CI drive it, as a command
// run from a project root.
describe('fixed-wait check', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'fixed-waits-'));
    write('src/empty.spec.ts', '');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function write(path: string, content: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }

  function setBaseline(baseline: Record<string, number>): void {
    write(baselinePath, JSON.stringify(baseline));
  }

  function check(...args: string[]): { status: number | null; output: string } {
    const { status, stdout, stderr } = spawnSync('node', [script, ...args], {
      cwd: root,
      encoding: 'utf-8',
    });
    return { status, output: stdout + stderr };
  }

  it('allows no fixed wait in a spec without a baseline, and points to vi.waitFor', () => {
    setBaseline({});
    write('src/a.spec.ts', inlineWait);
    const { status, output } = check();
    expect(status).toBe(1);
    expect(output).toContain('src/a.spec.ts');
    expect(output).toContain('vi.waitFor');
  });

  it('counts each call to a sleep helper, not its definition', () => {
    setBaseline({ 'src/a.spec.ts': 2 });
    write('src/a.spec.ts', `${helper}await flush();\nawait flush();\n`);
    expect(check().status).toBe(0);
    write('src/a.spec.ts', `${helper}await flush();\nawait flush();\nawait flush();\n`);
    expect(check().status).toBe(1);
  });

  it.each([
    ['a function declaration', 'function nap(ms = 5) { return new Promise((r) => setTimeout(r, ms)); }\nawait nap();'],
    ['an async function', 'async function nap() { await new Promise((r) => setTimeout(r, 5)); }\nawait nap();'],
    ['a block-bodied executor', 'await new Promise<void>((r) => { setTimeout(() => r(), 5); });'],
    ['window.setTimeout', 'await new Promise((r) => window.setTimeout(r, 5));'],
    [
      'a renamed promise timer',
      "import { setTimeout as nap } from 'node:timers/promises';\nawait nap(5);",
    ],
    ['the promise timer', "import { setTimeout } from 'node:timers/promises';\nawait setTimeout(5);"],
  ])('counts a wait written with %s', (_name, source) => {
    write('src/a.spec.ts', source);
    setBaseline({});
    expect(check().status).toBe(1);
    setBaseline({ 'src/a.spec.ts': 1 });
    expect(check().status).toBe(0);
  });

  it('counts each call to a helper that sleeps among other steps, also through another helper', () => {
    const settle = 'async function settle() { await flush(); render(); }\n';
    write('src/a.spec.ts', `${helper}${settle}await settle();\nawait settle();\n`);
    setBaseline({ 'src/a.spec.ts': 1 });
    expect(check().status).toBe(1);
    setBaseline({ 'src/a.spec.ts': 2 });
    expect(check().status).toBe(0);
  });

  it('counts calls to a sleep helper imported from another file', () => {
    setBaseline({});
    write('src/testing.ts', `export ${helper}`);
    write('src/a.spec.ts', "import { flush as settle } from './testing';\nawait settle();\n");
    expect(check().status).toBe(1);
  });

  it('ignores polling, comments, strings and timers that nothing waits on', () => {
    setBaseline({});
    write(
      'src/a.spec.ts',
      `// ${inlineWait}const text = "setTimeout(r, 10)";\nsetTimeout(() => emit(), 5);\nawait vi.waitFor(() => expect(1).toBe(1));\n`,
    );
    expect(check().status).toBe(0);
  });

  it('asks for a baseline higher than the real count to be lowered', () => {
    setBaseline({ 'src/a.spec.ts': 2, 'src/deleted.spec.ts': 1 });
    write('src/a.spec.ts', inlineWait);
    const { status, output } = check();
    expect(status).toBe(1);
    expect(output).toContain('src/a.spec.ts');
    expect(output).toContain('src/deleted.spec.ts');
    expect(output).toContain('--lower');
  });

  it('lowers the baseline on request, and never raises it', () => {
    setBaseline({ 'src/a.spec.ts': 2, 'src/b.spec.ts': 1, 'src/deleted.spec.ts': 1 });
    write('src/a.spec.ts', inlineWait);
    write('src/b.spec.ts', inlineWait + inlineWait);
    expect(check('--lower').status).toBe(1);
    expect(JSON.parse(readFileSync(join(root, baselinePath), 'utf-8'))).toEqual({
      'src/a.spec.ts': 1,
      'src/b.spec.ts': 1,
    });
  });
});
