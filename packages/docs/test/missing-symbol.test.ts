import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { CheckContext } from '../src/checks/context.js';
import { MISSING_SYMBOL, missingSymbol } from '../src/checks/missing-symbol.js';
import { symbolCandidates } from '../src/checks/symbols.js';
import { listExports } from '../src/exports.js';
import { run } from '../src/main.js';
import type { AgentFile, DocsReport, LoadType } from '../src/report.js';
import { materialize, readExpected } from './helpers/fixtures.js';

async function report(dir: string): Promise<DocsReport> {
  let out = '';
  const code = await run(['--format', 'json'], {
    cwd: dir,
    stdout: (t) => (out += t),
    stderr: () => {},
  });
  expect(code).toBe(0);
  return JSON.parse(out) as DocsReport;
}

describe('fixtures', () => {
  test.each(['stale', 'clean', 'duplicated', 'empty', 'mixed-harness'])(
    '%s reports exactly the expected stale/missing-symbol findings',
    async (name) => {
      const expected = readExpected(name).findings.filter((f) => f.rule === MISSING_SYMBOL);
      const found = (await report(materialize(name))).findings.filter(
        (f) => f.rule === MISSING_SYMBOL,
      );
      expect(found.map((f) => ({ rule: f.rule, file: f.file, line: f.line }))).toEqual(
        expected.map((f) => ({ rule: f.rule, file: f.file, line: f.line })),
      );
      for (const [i, f] of found.entries()) expect(f.ref).toBe(expected[i]!.text);
    },
  );

  test('the stale finding is a warning with a message and dead tokens', async () => {
    const [f] = (await report(materialize('stale'))).findings.filter(
      (f) => f.rule === MISSING_SYMBOL,
    );
    expect(f).toMatchObject({ severity: 'warn', file: 'AGENTS.md', line: 8, ref: 'loadConfig' });
    expect(f!.message).toContain('`loadConfig`');
    expect(f!.deadTokens).toBeGreaterThan(0);
  });

  test('json is byte-identical across runs', async () => {
    const dir = materialize('stale');
    const once = JSON.stringify(await report(dir));
    expect(JSON.stringify(await report(dir))).toBe(once);
  });
});

describe('symbolCandidates', () => {
  const names = (text: string) => symbolCandidates(text).map((c) => c.name);

  test('camelCase, PascalCase with two humps and calls, with their line', () => {
    expect(
      symbolCandidates('a\nCall `loadConfig` and `ParsedFile`.\n`run()` or `handle(ctx)`'),
    ).toEqual([
      { name: 'loadConfig', line: 2 },
      { name: 'ParsedFile', line: 2 },
      { name: 'run', line: 3 },
      { name: 'handle', line: 3 },
    ]);
  });

  test('words, single humps, members, paths, flags and constants are not symbols', () => {
    expect(
      names(
        '`config` `Config` `vi.mock()` `src/index.ts` `--format` `snake_case` `NO_COLOR` `parseURL` `ChangedFile[]` `Map<K>` `a b` `f(g())` `x-y`',
      ),
    ).toEqual([]);
  });

  test('keywords, globals, test globals, TS utility types and product names are skipped', () => {
    expect(
      names(
        '`import()` `require()` `super()` `fetch()` `structuredClone()` `AbortController` `describe()` `beforeEach` `ReturnType` `TypeScript` `JavaScript` `GitHub` `iPhone` `localStorage` `HTMLElement`',
      ),
    ).toEqual([]);
  });

  test('test-runner, Testing Library and React APIs are skipped; look-alike helpers are not', () => {
    expect(
      names(
        '`toBeCalledWith` `toHaveBeenCalledTimes` `toMatchTypeOf` `toThrow()` `requireActual` `restoreMocks` `mockResolvedValue` `getByRole` `findAllByText` `useEffect` `toCamelCase` `useSession`',
      ),
    ).toEqual(['toCamelCase', 'useSession']);
  });

  test('code in fences, escaped backticks and spans crossing lines are not read', () => {
    const text = [
      '```ts',
      'const `fooBar` = 1;',
      '```',
      'Escaped \\`fooBar\\` is prose.',
      'A span `starts',
      'here` then `bazQux`.',
    ].join('\n');
    expect(symbolCandidates(text)).toEqual([{ name: 'bazQux', line: 6 }]);
  });

  test('the closing run of one span and the opener of the next do not pair up', () => {
    expect(names('`a`fooBar`b`')).toEqual([]);
  });

  test('linear on long input', () => {
    const text = '`fooBar` '.repeat(20000);
    const t = performance.now();
    expect(symbolCandidates(text)).toHaveLength(20000);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

test('listExports keeps its behaviour after the exportsOf split', () => {
  expect(listExports('a.ts', 'export const a = 1; export type B = 1; export default 1;')).toEqual([
    'B',
    'a',
    'default',
  ]);
  expect(listExports('a.ts', 'export const = ;')).toBeUndefined();
});

describe('missingSymbol', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  /** A temp root with `files`, and a context whose agent file is `AGENTS.md` at `load`. */
  function setup(
    files: Record<string, string>,
    load: LoadType = 'always',
  ): { ctx: CheckContext; reads: string[] } {
    const root = mkdtempSync(join(tmpdir(), 'crashdummy-docs-symbol-'));
    dirs.push(root);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    const reads: string[] = [];
    const agent: AgentFile = {
      path: 'AGENTS.md',
      harnesses: ['agents-md'],
      load,
      bytes: 0,
      tokens: 0,
    };
    const ctx: CheckContext = {
      root,
      files: [agent],
      read: (p) => {
        reads.push(p);
        return readFileSync(join(root, p), 'utf8');
      },
    };
    return { ctx, reads };
  }
  const refs = (ctx: CheckContext) => missingSymbol(ctx).map((f) => f.ref);

  test('exports, imports, references, property keys and JSX names all count as known', () => {
    const { ctx } = setup({
      'AGENTS.md':
        '`exportedFn` `renamedOut` `SomeType` `readFileSync()` `handle(ctx)` `localHelper` `MyButton` `goneName`',
      'src/a.ts': [
        "import { readFileSync } from 'node:fs';",
        'export function exportedFn() { return localHelper(); }',
        'const inner = 1; export { inner as renamedOut };',
        'export type SomeType = string;',
        'export const rule = { handle(ctx) { return ctx; } };',
        'function localHelper() { return readFileSync; }',
      ].join('\n'),
      'src/b.tsx': 'export const x = <MyButton />;',
    });
    expect(refs(ctx)).toEqual(['goneName']);
  });

  test('a name only in a comment or a string is missing', () => {
    const { ctx } = setup({
      'AGENTS.md': 'Use `oldLoader` and `otherOld`.',
      'src/a.ts': "// oldLoader was removed\nexport const s = 'otherOld';",
    });
    expect(refs(ctx)).toEqual(['oldLoader', 'otherOld']);
  });

  test('a file with a syntax error that contains the name makes it unknown', () => {
    const { ctx } = setup({
      'AGENTS.md': '`brokenThing` `goneName`',
      'src/a.ts': 'export const brokenThing = ;',
      'src/b.ts': 'export const ok = 1;',
    });
    expect(refs(ctx)).toEqual(['goneName']);
  });

  test('fixture files, skipped directories and non-JS files are not indexed', () => {
    const { ctx } = setup({
      'AGENTS.md': '`inFixture` `inModules` `inFixturesDir` `inPython` `inDist`',
      'src/real.ts': 'export const real = 1;',
      'src/a.ts.fixture': 'export const inFixture = 1;',
      'node_modules/p/index.js': 'export const inModules = 1;',
      'test/fixtures/x.ts': 'export const inFixturesDir = 1;',
      'dist/x.js': 'export const inDist = 1;',
      'tool.py': 'inPython = 1',
    });
    expect(refs(ctx)).toEqual(['inFixture', 'inModules', 'inFixturesDir', 'inPython', 'inDist']);
  });

  test('every JS/TS extension is indexed', () => {
    const exts = ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'd.ts'];
    const files: Record<string, string> = {
      'AGENTS.md': exts.map((_, i) => `\`symbolNo${i}\``).join(' '),
    };
    exts.forEach((e, i) => (files[`src/f${i}.${e}`] = `export const symbolNo${i} = 1;`));
    expect(refs(setup(files).ctx)).toEqual([]);
  });

  test('no JS/TS source under the root: nothing is reported', () => {
    const { ctx } = setup({ 'AGENTS.md': '`goneName`', 'main.py': 'x = 1' });
    expect(missingSymbol(ctx)).toEqual([]);
  });

  test('no candidates: no source file is read', () => {
    const { ctx, reads } = setup({
      'AGENTS.md': 'Run `pnpm test`.',
      'src/a.ts': 'export const a = 1;',
    });
    expect(missingSymbol(ctx)).toEqual([]);
    expect(reads).toEqual(['AGENTS.md']);
  });

  test('a longer name that contains the candidate does not make it known', () => {
    const { ctx } = setup({
      'AGENTS.md': '`fooBar` `bazQux`',
      'src/a.ts': 'export const fooBarBaz = 1; export const $bazQux = 2;',
    });
    expect(refs(ctx)).toEqual(['fooBar', 'bazQux']);
  });

  test('one finding per occurrence, with line, ref and message', () => {
    const { ctx } = setup({
      'AGENTS.md': '# T\n\nCall `goneName()`.\nAgain `goneName`.\n',
      'src/a.ts': 'export const a = 1;',
    });
    const found = missingSymbol(ctx);
    expect(found.map((f) => [f.line, f.ref, f.rule, f.severity])).toEqual([
      [3, 'goneName', MISSING_SYMBOL, 'warn'],
      [4, 'goneName', MISSING_SYMBOL, 'warn'],
    ]);
    expect(found[0]!.message).toBe(
      '`goneName` looks like a code symbol, but no JS/TS file under the root exports or uses it.',
    );
  });

  test('dead tokens: the line share of an always-loaded file, 0 otherwise', () => {
    const text = '# T\n\nCall `goneName()`.\n';
    const files = { 'AGENTS.md': text, 'src/a.ts': 'export const a = 1;' };
    // 24 characters, 6 tokens; line 3 is 19 characters with its line break.
    expect(missingSymbol(setup(files).ctx)[0]!.deadTokens).toBe(Math.round((6 * 19) / 24));
    expect(missingSymbol(setup(files, 'conditional').ctx)[0]!.deadTokens).toBe(0);
    expect(missingSymbol(setup(files, 'on-demand').ctx)[0]!.deadTokens).toBe(0);
  });
});
