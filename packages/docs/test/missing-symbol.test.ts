import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Check, CheckContext } from '../src/checks/context.js';
import { MISSING_SYMBOL, createMissingSymbol, nearMiss } from '../src/checks/missing-symbol.js';
import { symbolCandidates } from '../src/checks/symbols.js';
import { walk, type GitRunner } from '../src/discover.js';
import { listExports } from '../src/exports.js';
import { run } from '../src/main.js';
import type { AgentFile, DocsReport, LoadType } from '../src/report.js';
import { materialize, readExpected } from './helpers/fixtures.js';

async function report(dir: string, git?: GitRunner): Promise<DocsReport> {
  let out = '';
  const code = await run(['--format', 'json'], {
    cwd: dir,
    ...(git ? { git } : {}),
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

  test('the stale finding is a warning that names the near miss, with dead tokens', async () => {
    const [f] = (await report(materialize('stale'))).findings.filter(
      (f) => f.rule === MISSING_SYMBOL,
    );
    expect(f).toMatchObject({ severity: 'warn', file: 'AGENTS.md', line: 8, ref: 'loadConfig' });
    expect(f!.message).toBe(
      '`loadConfig` is not in the JS/TS code; did you mean `parseConfig` (exported by `src/index.ts`)?',
    );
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
      { name: 'loadConfig', line: 2, paths: [] },
      { name: 'ParsedFile', line: 2, paths: [] },
      { name: 'run', line: 3, paths: [] },
      { name: 'handle', line: 3, paths: [] },
    ]);
  });

  test('words, single humps, members, paths, flags and constants are not symbols', () => {
    expect(
      names(
        '`config` `Config` `vi.mock()` `src/index.ts` `--format` `snake_case` `NO_COLOR` `parseURL` `ChangedFile[]` `Map<K>` `a b` `f(g())` `x-y`',
      ),
    ).toEqual([]);
  });

  test('snake_case calls are never candidates', () => {
    expect(names('`get_user()` `GET_USER()` `load_config(x)` `_private()`')).toEqual(['_private']);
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
    expect(symbolCandidates(text)).toEqual([{ name: 'bazQux', line: 6, paths: [] }]);
  });

  test('backticks inside a double-backtick span are content, not delimiters', () => {
    // Copilot review on PR #32: only real single-backtick spans on one line are read.
    expect(names('Write ``a `loadConfig` b`` here.')).toEqual([]);
    expect(names('Write ``a `loadConfig`\nb`` here.')).toEqual([]);
    expect(names('Write ``x`` and `loadConfig`.')).toEqual(['loadConfig']);
  });

  test('the closing run of one span and the opener of the next do not pair up', () => {
    expect(names('`a`fooBar`b`')).toEqual([]);
  });

  test('JS/TS paths on the same line, from code spans and links', () => {
    expect(
      symbolCandidates(
        'Call `loadConfig()` in `src/config.ts`, see [x](./lib/a.mjs#L3) and [y](docs/a.md) `README.md`.\n`otherName`',
      ),
    ).toEqual([
      { name: 'loadConfig', line: 1, paths: ['src/config.ts', './lib/a.mjs'] },
      { name: 'otherName', line: 2, paths: [] },
    ]);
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

describe('nearMiss', () => {
  test('a renamed leading word, or one or two edits on a long enough name', () => {
    expect(nearMiss('loadConfig', 'parseConfig')).toBe(3);
    expect(nearMiss('loadConfig', 'loadConfigs')).toBe(1);
    expect(nearMiss('laodConfig', 'loadConfig')).toBe(1); // swapped neighbours
    expect(nearMiss('ParsedFile', 'ParseFile')).toBe(1);
    expect(nearMiss('createUserSession', 'createUserSessions')).toBe(1);
    expect(nearMiss('getUserProfile', 'getUsersProfiles')).toBe(2);
    expect(nearMiss('getHTTPResponse', 'readHTTPResponse')).toBe(3);
  });

  test('not a near miss', () => {
    expect(nearMiss('loadConfig', 'loadConfig')).toBeUndefined(); // the same name
    expect(nearMiss('useForm', 'createForm')).toBeUndefined(); // a hook is another kind
    expect(nearMiss('useQuery', 'runQuery')).toBeUndefined();
    expect(nearMiss('createRoot', 'findRoot')).toBeUndefined(); // shared tail under 6
    expect(nearMiss('render', 'renders')).toBeUndefined(); // under 7 characters
    expect(nearMiss('fetchMock', 'fetchBook')).toBeUndefined(); // 2 edits on 9 characters
    expect(nearMiss('getUserName', 'getUsersNames')).toBeUndefined(); // 2 edits under 12
    expect(nearMiss('LoadConfig', 'parseConfig')).toBeUndefined(); // case of the first letter
    expect(nearMiss('getServerSideProps', 'getStaticProps')).toBeUndefined();
    expect(nearMiss('loadUserConfig', 'parseConfig')).toBeUndefined(); // word counts differ
  });
});

describe('missing-symbol check', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  /** A temp root with `files`, and a context whose agent file is `AGENTS.md` at `load`. */
  function setup(
    files: Record<string, string>,
    load: LoadType = 'always',
    agentPath = 'AGENTS.md',
  ): { ctx: CheckContext; reads: string[]; check: Check } {
    const root = mkdtempSync(join(tmpdir(), 'crashdummy-docs-symbol-'));
    dirs.push(root);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    const reads: string[] = [];
    const agent: AgentFile = {
      path: agentPath,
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
    return { ctx, reads, check: createMissingSymbol({ paths: walk(root, { git: () => null }) }) };
  }
  const refs = (files: Record<string, string>) => {
    const { ctx, check } = setup(files);
    return check(ctx).map((f) => f.ref);
  };
  const CONFIG = 'export function parseConfig() {}\n';

  test('a near miss of an export is flagged, with the export and its file', () => {
    const { ctx, check } = setup({
      'AGENTS.md': '# T\n\nCall `loadConfig()`.\nAgain `loadConfig`.\n',
      'src/config.ts': CONFIG,
    });
    const found = check(ctx);
    expect(found.map((f) => [f.line, f.ref, f.rule, f.severity])).toEqual([
      [3, 'loadConfig', MISSING_SYMBOL, 'warn'],
      [4, 'loadConfig', MISSING_SYMBOL, 'warn'],
    ]);
    expect(found[0]!.message).toBe(
      '`loadConfig` is not in the JS/TS code; did you mean `parseConfig` (exported by `src/config.ts`)?',
    );
  });

  test('the closest export wins', () => {
    const { ctx, check } = setup({
      'AGENTS.md': '`loadConfig`',
      'src/a.ts': 'export function parseConfig() {}\nexport const loadConfigs = 1;',
      'src/b.ts': 'const x = 1;\nexport { x as readConfig };',
    });
    expect(check(ctx)[0]!.message).toContain('did you mean `loadConfigs`');
  });

  test('a missing name with no near miss and no tied file is silent', () => {
    // The verifier's library and other-language names (PR #32), in a repo with real exports.
    const docs = [
      '`useQuery` `useForm` `fetchMock` `debounce()` `readFileSync()` `execSync()` `forwardRef`',
      '`getServerSideProps` `createRoot()` `render()` `cn()` `defineConfig()` `onClick` `className`',
      '`useGetUserQuery` `vueHelper()` `buildBundle()` `NewServer()` `ListenAndServe()` `goneName`',
    ].join('\n');
    expect(
      refs({
        'AGENTS.md': docs,
        'src/a.ts': 'export function useWidgetState() {}\nexport class Store {}\n',
        'src/build/index.ts': 'export function buildBundle() {}',
        'src/Comp.vue': '<script setup lang="ts">\nexport function vueHelper() {}\n</script>',
      }),
    ).toEqual([]);
  });

  test('the near miss must be exported: a local function or a comment is not enough', () => {
    expect(
      refs({
        'AGENTS.md': '`loadConfig` `loadSettings`',
        'src/a.ts': 'function parseConfig() {}\n// export function parseSettings() {}\n',
      }),
    ).toEqual([]);
  });

  test('a shortlisted export that the parse does not confirm, or a syntax error, is silent', () => {
    expect(
      refs({
        'AGENTS.md': '`loadConfig` `loadSettings`',
        'src/a.ts': 'export const t = `\nexport function parseConfig() {}\n`;',
        'src/b.ts': 'export function parseSettings( {',
      }),
    ).toEqual([]);
  });

  test('used anywhere in the code means known: identifiers, strings, component files', () => {
    expect(
      refs({
        'AGENTS.md': '`loadConfig` `readConfig` `writeConfig` `dumpConfig` `pushConfig`',
        'src/a.ts': CONFIG + 'const x = loadConfig;\nconst s = "readConfig";\nobj.writeConfig();',
        'src/b.svelte': '<script>\n  import { dumpConfig } from "./x";\n</script>',
        'src/c.ts': 'const o = { pushConfig: 1 }; // trailing',
      }),
    ).toEqual([]);
  });

  test('a name only in comment lines is missing', () => {
    expect(
      refs({
        'AGENTS.md': '`loadConfig`',
        'src/a.ts': CONFIG + '// loadConfig was removed\n/**\n * loadConfig: gone\n */',
      }),
    ).toEqual(['loadConfig']);
  });

  test('a Unicode-escaped identifier counts as the name', () => {
    // Copilot review on PR #32: the textual search decodes identifier escapes first.
    const bs = '\\';
    expect(
      refs({
        'AGENTS.md': '`loadConfig` `readConfig`',
        'src/a.ts': `${CONFIG}export function load${bs}u0043onfig() {}\nconst r${bs}u{65}adConfig = 1;`,
      }),
    ).toEqual([]);
  });

  test('a longer name that contains the candidate does not make it known', () => {
    expect(
      refs({
        'AGENTS.md': '`loadConfig`',
        'src/a.ts': CONFIG + 'export const loadConfigFile = 1; export const $loadConfig = 2;',
      }),
    ).toEqual(['loadConfig']);
  });

  test('tied to a file: a JS/TS path on the same line that parses and lacks the name', () => {
    const { ctx, check } = setup({
      'AGENTS.md': [
        '`startServer()` lives in `src/server.ts`.',
        'See [the router](src/router.ts) for `routeTable`.',
        '`buildBundle()` is in `src/build/index.ts`.',
        '`brokenName()` is in `src/broken.ts`.',
        '`ghostName()` is in `src/ghost.ts`.',
        '`plainName()` has no path.',
      ].join('\n'),
      'src/server.ts': 'export function listen() {}',
      'src/router.ts': 'export const routes = [];',
      'src/build/index.ts': 'export function buildBundle() {}',
      'src/broken.ts': 'export function x( {',
    });
    const found = check(ctx);
    expect(found.map((f) => [f.line, f.ref])).toEqual([
      [1, 'startServer'],
      [2, 'routeTable'],
    ]);
    expect(found[0]!.message).toBe(
      '`startServer` is not declared in `src/server.ts`, nor anywhere else in the JS/TS code.',
    );
  });

  test('a tied path resolves from the agent file first, then from the root', () => {
    const files = {
      'pkg/AGENTS.md': '`startServer()` is in `src/server.ts`.',
      'pkg/src/server.ts': 'export function serve() {}',
      'src/server.ts': 'export function listen() {}',
    };
    const near = setup(files, 'always', 'pkg/AGENTS.md');
    expect(near.check(near.ctx).map((f) => f.message)).toEqual([
      '`startServer` is not declared in `pkg/src/server.ts`, nor anywhere else in the JS/TS code.',
    ]);
    const { 'pkg/src/server.ts': _, ...rootOnly } = files;
    const far = setup(rootOnly, 'always', 'pkg/AGENTS.md');
    expect(far.check(far.ctx).map((f) => f.message)).toEqual([
      '`startServer` is not declared in `src/server.ts`, nor anywhere else in the JS/TS code.',
    ]);
  });

  test('a tied path never leaves the root', () => {
    expect(
      refs({ 'AGENTS.md': '`startServer()` in `../x.ts`', 'x.ts': 'export const a = 1;' }),
    ).toEqual([]);
  });

  test('fixture files, skipped directories and non-JS files are not indexed', () => {
    expect(
      refs({
        'AGENTS.md': '`readConfigs` `writeConfigs` `pushConfigs` `dumpConfigs`',
        'src/a.ts':
          'export const readConfig = 1;\nexport const writeConfig = 2;\nexport const pushConfig = 3;\nexport const dumpConfig = 4;',
        'src/x.ts.fixture': 'export const readConfigs = 1;',
        'node_modules/p/index.js': 'export const writeConfigs = 1;',
        'test/fixtures/x.ts': 'export const pushConfigs = 1;',
        'tool.py': 'dumpConfigs = 1',
      }),
    ).toEqual(['readConfigs', 'writeConfigs', 'pushConfigs', 'dumpConfigs']);
  });

  test('no JS/TS source under the root: nothing is reported', () => {
    expect(refs({ 'AGENTS.md': '`loadConfig` in `src/a.ts`', 'main.py': 'x = 1' })).toEqual([]);
  });

  test('no candidates: no source file is read', () => {
    const { ctx, reads, check } = setup({ 'AGENTS.md': 'Run `pnpm test`.', 'src/a.ts': CONFIG });
    expect(check(ctx)).toEqual([]);
    expect(reads).toEqual(['AGENTS.md']);
  });

  test('dead tokens: the line share of an always-loaded file, 0 otherwise', () => {
    const text = '# T\n\nCall `loadConfig()`.\n';
    const files = { 'AGENTS.md': text, 'src/a.ts': CONFIG };
    // 26 characters, 7 tokens; line 3 is 21 characters with its line break.
    const dead = (load: LoadType) => {
      const { ctx, check } = setup(files, load);
      return check(ctx)[0]!.deadTokens;
    };
    expect(dead('always')).toBe(Math.round((7 * 21) / 26));
    expect(dead('conditional')).toBe(0);
    expect(dead('on-demand')).toBe(0);
  });

  test('reporting is linear: many findings on one long line', () => {
    // Copilot review on PR #32: line lengths are counted once, not per finding.
    const { ctx, check } = setup({
      'AGENTS.md': '`loadConfig` '.repeat(20000),
      'src/a.ts': CONFIG,
    });
    const t = performance.now();
    expect(check(ctx)).toHaveLength(20000);
    expect(performance.now() - t).toBeLessThan(1000);
  });

  test('the textual search is linear: a long comment line full of the name', () => {
    const { ctx, check } = setup({
      'AGENTS.md': '`loadConfig`',
      'src/a.ts': CONFIG + '// ' + 'loadConfig '.repeat(200000),
    });
    const t = performance.now();
    expect(check(ctx)).toHaveLength(1);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe('through the CLI', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  function tree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'crashdummy-docs-symbol-cli-'));
    dirs.push(root);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  }

  test('the check honours the injected git runner, and the tree is walked once', async () => {
    // Copilot review on PR #32: one walk, shared by discovery and the check.
    const root = tree({
      'AGENTS.md': 'Call `loadConfig`.',
      'src/config.ts': 'export function parseConfig() {}',
      'gen/legacy.ts': 'export function loadConfig() {}',
    });
    const calls: string[][] = [];
    const ignoring: GitRunner = (args) => (calls.push([...args]), 'gen/\0');
    expect((await report(root, ignoring)).findings.map((f) => f.ref)).toEqual(['loadConfig']);
    expect(calls.filter((a) => a.includes('ls-files'))).toHaveLength(1);
    expect((await report(root, () => null)).findings).toEqual([]);
  });

  test('findings are sorted and json is byte-identical across runs', async () => {
    const root = tree({
      'AGENTS.md': '`loadConfig`\n`readSettings`',
      'CLAUDE.md': '`loadConfig`',
      'src/a.ts': 'export function parseConfig() {}\nexport const readSetting = 1;',
    });
    const once = await report(root, () => null);
    expect(once.findings.map((f) => [f.file, f.line, f.ref])).toEqual([
      ['AGENTS.md', 1, 'loadConfig'],
      ['AGENTS.md', 2, 'readSettings'],
      ['CLAUDE.md', 1, 'loadConfig'],
    ]);
    expect(JSON.stringify(await report(root, () => null))).toBe(JSON.stringify(once));
  });
});
