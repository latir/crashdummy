import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Check, CheckContext } from '../src/checks/context.js';
import {
  MISSING_SYMBOL,
  createMissingSymbol,
  exportedNames,
  nearMiss,
} from '../src/checks/missing-symbol.js';
import { symbolCandidates } from '../src/checks/symbols.js';
import { walk, type GitRunner } from '../src/discover.js';
import { listExports } from '../src/exports.js';
import { run } from '../src/main.js';
import { estimateTokens } from '../src/tokens.js';
import type { AgentFile, DocsReport, LoadType } from '../src/report.js';
import { materialize, readExpected } from './helpers/fixtures.js';
import { GROWTH_TIMEOUT, expectLinear } from './helpers/growth.js';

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

  test('only valid, unescaped inline links tie a path', () => {
    // Copilot round 2 on PR #32: the link reader of references.ts decides.
    expect(symbolCandidates('`startServer()` \\[x](src/server.ts) [y](src/a.ts')).toEqual([
      { name: 'startServer', line: 1, paths: [] },
    ]);
    expect(symbolCandidates('`startServer()` [x](<src/server.ts> "t")')[0]!.paths).toEqual([
      'src/server.ts',
    ]);
  });

  test(
    'a line with many names and many paths shares one path array',
    { timeout: GROWTH_TIMEOUT },
    () => {
      // Copilot round 2 on PR #32: copying the paths per name was quadratic.
      const lineOf = (n: number) =>
        Array.from({ length: n }, (_, i) => `\`nameXy${i}\``).join(' ') +
        ' ' +
        Array.from({ length: n }, (_, i) => `\`src/f${i}.ts\``).join(' ');
      const found = symbolCandidates(lineOf(5000));
      expect(found).toHaveLength(5000);
      expect(found[0]!.paths).toHaveLength(5000);
      expect(found[4999]!.paths).toBe(found[0]!.paths);
      expectLinear((n) => {
        const line = lineOf(n);
        return () => symbolCandidates(line);
      }, 1000);
    },
  );

  test('linear on long input', { timeout: GROWTH_TIMEOUT }, () => {
    expect(symbolCandidates('`fooBar` '.repeat(20000))).toHaveLength(20000);
    expectLinear((n) => {
      const text = '`fooBar` '.repeat(n);
      return () => symbolCandidates(text);
    }, 2000);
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
  test('a renamed leading verb, or one or two edits inside a long enough name', () => {
    expect(nearMiss('loadConfig', 'parseConfig')).toBe(3);
    expect(nearMiss('laodConfig', 'loadConfig')).toBe(1); // swapped neighbours
    expect(nearMiss('ParsedFile', 'ParseFile')).toBe(1);
    expect(nearMiss('loadConfg', 'loadConfig')).toBe(1);
    expect(nearMiss('getUsersById', 'getUserById')).toBe(1); // inside, not at the end
    expect(nearMiss('getUsrProfle', 'getUserProfile')).toBe(2);
    expect(nearMiss('getHTTPResponse', 'readHTTPResponse')).toBe(3);
  });

  test('a renamed first word must be an action verb on both sides', () => {
    // Verifier round 2 (nm/n3): noun prefixes are "use ours, not theirs", not renames.
    expect(nearMiss('HttpClient', 'ApiClient')).toBeUndefined();
    expect(nearMiss('BrowserRouter', 'AppRouter')).toBeUndefined();
    expect(nearMiss('SessionProvider', 'AuthProvider')).toBeUndefined();
    expect(nearMiss('profileSchema', 'userSchema')).toBeUndefined();
    expect(nearMiss('defineConfig', 'loadConfig')).toBeUndefined(); // `define` is not listed
    expect(nearMiss('loadSettings', 'userSettings')).toBeUndefined(); // one side only
  });

  test('a trailing s, es or digit, or an edit at either end, is not a typo', () => {
    // Verifier round 2 (nm/n1): library names one edit from a repo export.
    for (const [a, b] of [
      ['parseArgs', 'parseArg'],
      ['readFile', 'readFiles'],
      ['forwardRef', 'forwardRefs'],
      ['useAuth0', 'useAuth'],
      ['defineConfig', 'defineConfigs'],
      ['PrismaClient', 'PrismaClients'],
      ['getStaticPaths', 'getStaticPaths2'],
      ['renderToString', 'renderToString2'],
      ['loadConfig', 'loadConfigs'],
      ['createUserSession', 'createUserSessions'],
      ['fetchUsers', 'fetchUser'],
      ['getUserProfile', 'getUsersProfiles'],
      ['IUserService', 'UserService'],
      ['Xloadconfig', 'loadconfig'],
    ]) {
      expect([a, b, nearMiss(a!, b!)]).toEqual([a, b, undefined]);
    }
  });

  test('not a near miss', () => {
    expect(nearMiss('loadConfig', 'loadConfig')).toBeUndefined(); // the same name
    expect(nearMiss('useForm', 'createForm')).toBeUndefined(); // a hook is another kind
    expect(nearMiss('useQuery', 'runQuery')).toBeUndefined();
    expect(nearMiss('createRoot', 'findRoot')).toBeUndefined(); // shared tail under 6
    expect(nearMiss('render', 'renders')).toBeUndefined(); // under 7 characters
    expect(nearMiss('fetchMock', 'fetchBook')).toBeUndefined(); // 2 edits on 9 characters
    expect(nearMiss('getUserName', 'getUsersNames')).toBeUndefined(); // 2 edits under 12
    expect(nearMiss('LoadConfig', 'parseConfig')).toBeUndefined(); // `Load` is no listed verb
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
      tokens: estimateTokens(files[agentPath] ?? ''),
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
      'src/a.ts': 'export function parseConfig() {}\nexport const laodConfig = 1;',
      'src/b.ts': 'const x = 1;\nexport { x as readConfig };',
    });
    expect(check(ctx)[0]!.message).toContain('did you mean `laodConfig`');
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

  // CD-41 dogfood: igniter-js "Open `src/igniter.router.ts` and register the new
  // `productsController`" (a generated example); packmind "`{Entity}Service` (e.g.,
  // `StandardService`, `RuleService`)" (a naming example, near miss of `RulesService`).
  test('a name to create, or an example after e.g., is silent', () => {
    expect(
      refs({
        'AGENTS.md': [
          'Open `src/router.ts` and register the new `productsController`.',
          'Naming: `{Entity}Service` (e.g., `StandardService`, `RuleService`).',
          'Open `src/router.ts` and register `usersController`.',
          'Use `RuleService` here.',
        ].join('\n'),
        'src/router.ts': 'export const router = {};\n',
        'src/rules.ts': 'export class RulesService {}\n',
      }),
    ).toEqual(['usersController', 'RuleService']);
  });

  // PR #48 review: only creation and examples silence a symbol; a verb inside a code span
  // (`src/new.ts`) is not prose, and "`x` exists" is a claim to check.
  test('a verb inside a span, or a claim that a name exists, does not silence it', () => {
    expect(
      refs({
        'AGENTS.md': [
          'Use `src/new.ts` and call `productsController`.',
          'In `src/router.ts`, `usersController` exists.',
        ].join('\n'),
        'src/new.ts': 'export const x = 1;\n',
        'src/router.ts': 'export const router = {};\n',
      }),
    ).toEqual(['productsController', 'usersController']);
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
        'AGENTS.md': '`readConfig` `writeConfig` `saveConfig` `loadConfig`',
        'src/a.ts': CONFIG,
        'src/x.ts.fixture': 'export const readConfig = 1;',
        'node_modules/p/index.js': 'export const writeConfig = 1;',
        'test/fixtures/x.ts': 'export const saveConfig = 1;',
        'tool.py': 'loadConfig = 1',
      }),
    ).toEqual(['readConfig', 'writeConfig', 'saveConfig', 'loadConfig']);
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

  test('"use ours, not theirs" lines are silent', () => {
    // Verifier round 2 (nm/n3): nouns before the shared words, or the export named on the line.
    expect(
      refs({
        'AGENTS.md': [
          '- Use our `ApiClient`; never construct an `HttpClient` or `AxiosInstance` directly.',
          '- Routing goes through `AppRouter`, not `BrowserRouter`.',
          '- Wrap pages in `AuthProvider` (we removed `SessionProvider`).',
          '- Validate with `userSchema`, not `profileSchema`.',
          '- Call parseConfig, never `loadConfig`.',
        ].join('\n'),
        'src/api.ts':
          'export class ApiClient {}\nexport function AppRouter() {}\nexport function AuthProvider() {}\nexport const userSchema = 1;\n' +
          CONFIG,
      }),
    ).toEqual([]);
  });

  test("library names one edit from the repo's exports are silent", () => {
    // Verifier round 2 (nm/n1).
    expect(
      refs({
        'AGENTS.md':
          '`useAuth0` `parseArgs` `readFile` `fetchUsers` `forwardRef` `defineConfig()` `loadSetting()` `renderToString()` `PrismaClient` `ApolloClient` `QueryClient` `UserProfileCards` `getStaticPaths`',
        'src/a.ts':
          [
            'useAuth',
            'parseArg',
            'readFiles',
            'fetchUser',
            'forwardRefs',
            'defineConfigs',
            'loadSettings',
            'renderToString2',
            'TestClient',
            'UserProfileCard',
            'getStaticPaths2',
          ]
            .map((n) => `export function ${n}() {}\n`)
            .join('') + 'export class PrismaClients {}\n',
      }),
    ).toEqual([]);
  });

  test('a named file whose exports are opaque is unknown: silent', () => {
    // Verifier round 2 (nm/n2).
    const { ctx, check } = setup({
      'AGENTS.md': [
        '`useGetUserQuery` lives in `src/utils.ts`.',
        '`libHelper` is re-exported from `src/lib.ts`.',
        '`defaultHandler` is the default export of `src/def.ts`.',
        '`eqHelper()` comes from `src/eq.ts`.',
        '`cjsThing()` from `src/cjs.cjs`.',
        '`starThing()` from `src/star.js`.',
        '`exprThing()` from `src/expr.ts`.',
        '`declaredThing` in `src/t.d.ts`.',
        '`otherHelper()` from `src/obj.cjs`.',
        '`nsHelper()` from `src/ns.ts`.',
      ].join('\n'),
      'src/utils.ts': "export * from './gen/api';",
      'src/lib.ts': "export * from 'lib';",
      'src/def.ts': 'export default function () {}',
      'src/eq.ts': "export = require('lib2');",
      'src/cjs.cjs': "module.exports = require('lib3');",
      'src/star.js': 'tslib_1.__exportStar(require("./x"), exports);',
      'src/expr.ts': 'export default defineThing({});',
      'src/t.d.ts': 'export declare const x: number;',
      'src/obj.cjs': 'module.exports = { a };\nmodule.exports.helper = 1;',
      'src/ns.ts': "export * as ns from 'lib';",
    });
    expect(check(ctx).map((f) => [f.line, f.ref])).toEqual([
      [8, 'declaredThing'],
      [9, 'otherHelper'],
      [10, 'nsHelper'],
    ]);
  });

  test('a named file that holds the name silences a near miss elsewhere', () => {
    // Copilot round 2 on PR #32: `build/` is skipped by the walk, but it was named.
    expect(
      refs({
        'AGENTS.md': '`loadConfig()` is in `build/config.ts`.',
        'build/config.ts': 'export function loadConfig() {}',
        'src/a.ts': CONFIG,
      }),
    ).toEqual([]);
  });

  test('a named path whose real target is outside the root is never read', () => {
    // Copilot round 2 on PR #32: symlinked files and parent directories are resolved first.
    const { ctx, reads, check } = setup({
      'AGENTS.md': '`startServer()` in `linked.ts`; `stopServer()` in `dir/server.ts`.',
      'src/a.ts': 'export const a = 1;',
    });
    const outside = mkdtempSync(join(tmpdir(), 'crashdummy-docs-outside-'));
    dirs.push(outside);
    writeFileSync(join(outside, 'x.ts'), 'export const b = 1;');
    writeFileSync(join(outside, 'server.ts'), 'export const c = 1;');
    symlinkSync(join(outside, 'x.ts'), join(ctx.root, 'linked.ts'));
    symlinkSync(outside, join(ctx.root, 'dir'));
    expect(check(ctx)).toEqual([]);
    expect(reads).not.toContain('linked.ts');
    expect(reads).not.toContain('dir/server.ts');
  });

  test('unterminated export lists are scanned once', { timeout: GROWTH_TIMEOUT }, () => {
    // Copilot round 2 on PR #32: `[^}]*` rescanned the rest of the file per list.
    expect(exportedNames('export {\n'.repeat(50000))).toEqual([]);
    expect(exportedNames('export { a, b as c,\n type D }\nexport {')).toEqual(['a', 'c', 'D']);
    expectLinear((n) => {
      const text = 'export {\n'.repeat(n);
      return () => exportedNames(text);
    }, 5000);
  });

  test('the export scanner finds exactly what the line-start regex finds', () => {
    // CD-34: exportedNames jumps from `export` to `export` instead of trying every position.
    // Reference: the original multiline regex over the whole text, with the same list rule.
    const reference = (text: string): string[] => {
      const re =
        /^[ \t]*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|class|const\s+enum|const|let|var|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)|^[ \t]*export\s+(?:type\s+)?(\{)/gm;
      const out: string[] = [];
      for (const m of text.matchAll(re)) {
        if (m[1] !== undefined) out.push(m[1]);
        else {
          const open = m.index + m[0].length;
          const close = text.indexOf('}', open);
          if (close === -1) continue;
          for (const part of text.slice(open, close).split(',')) {
            const n = part
              .trim()
              .replace(/^type\s+/, '')
              .split(/\s+as\s+/)
              .pop()!
              .trim();
            if (/^[A-Za-z_$][\w$]*$/.test(n)) out.push(n);
          }
        }
      }
      return out;
    };
    const cases = [
      'export const a = 1;\r\nexport function b() {}\rexport class C {}',
      '\t  export async function d() {} export let e export var f',
      'const x = 1; export const notAtLineStart = 2;\n// export const commented\n',
      'export\nconst g = 1\nexport\n\nexport type H = 1',
      'export export const i = 1\nexport default\nexport const j = 1',
      'export { k, l as m,\n type N }\nexport type { O }\nexport {\n',
      'exports.p = 1\nexported q\nexport declare abstract class R {}',
      'export default function* s() {}\nexport const enum T {}\nexport namespace U {}',
    ];
    // Deterministic fuzz: random lines from the pieces above and some noise.
    const pieces = ['export', ' ', '\t', '\n', '\r\n', ' ', 'const', 'v', '{', '}', ',', 'as', 'x'];
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    for (let k = 0; k < 300; k++) {
      let text = '';
      for (let j = 0; j < 40; j++) text += pieces[rand(pieces.length)]! + (rand(3) ? ' ' : '');
      cases.push(text);
    }
    for (const text of cases) expect(exportedNames(text)).toEqual(reference(text));
  });

  test('reporting is linear: many findings on one long line', { timeout: GROWTH_TIMEOUT }, () => {
    // Copilot review on PR #32: line lengths are counted once, not per finding.
    const many = (n: number) =>
      setup({
        'AGENTS.md': '`loadConfig` '.repeat(n),
        'src/a.ts': CONFIG,
      });
    const { ctx, check } = many(20000);
    expect(check(ctx)).toHaveLength(20000);
    expectLinear((n) => {
      const { ctx, check } = many(n);
      return () => check(ctx);
    }, 2000);
  });

  test(
    'the textual search is linear: a long comment line full of the name',
    { timeout: GROWTH_TIMEOUT },
    () => {
      const long = (n: number) =>
        setup({
          'AGENTS.md': '`loadConfig`',
          'src/a.ts': CONFIG + '// ' + 'loadConfig '.repeat(n),
        });
      const { ctx, check } = long(200000);
      expect(check(ctx)).toHaveLength(1);
      expectLinear((n) => {
        const { ctx, check } = long(n);
        return () => check(ctx);
      }, 20000);
    },
  );
  test('the search regex is rebuilt only when the names left have halved', () => {
    // Copilot round 1 on PR #36: rebuilding after every file that found a name built one regex
    // per file, each over all the names left: quadratic in the names.
    const n = 1000;
    const files: Record<string, string> = {
      'AGENTS.md': Array.from({ length: n }, (_, i) => `\`nameXy${i}\` in \`src/f${i}.ts\`.`).join(
        '\n',
      ),
    };
    for (let i = 0; i < n; i++) files[`src/f${i}.ts`] = `const nameXy${i} = 1;\n`;
    const { ctx, check } = setup(files);
    const Native = globalThis.RegExp;
    let builds = 0;
    globalThis.RegExp = new Proxy(Native, {
      construct(target, args: [string, string?]) {
        if (String(args[0]).startsWith('(?<![\\w$])(?:')) builds++;
        return Reflect.construct(target, args) as RegExp;
      },
    });
    try {
      expect(check(ctx)).toEqual([]); // every name is found in its file
    } finally {
      globalThis.RegExp = Native;
    }
    expect(builds).toBeGreaterThan(0);
    expect(builds).toBeLessThanOrEqual(Math.ceil(Math.log2(n)) + 1);
  });

  test('near-miss ranking is linear when many present names share a key with many exports', () => {
    // Copilot round 2 on PR #36: ranking before the presence search ranked every exported name
    // against every documented name sharing its first and last character and length, so a
    // correct doc of n such exports cost n² rankings. Now ranking up front has a linear budget
    // and the rest waits for the presence search, which finds every name here.
    const corpus = (n: number, missing: string[] = []) => {
      const names = Array.from(
        { length: n },
        (_, i) => `apiThing${String(i).padStart(4, '0')}Type`,
      );
      const work = { ranks: 0 };
      const root = mkdtempSync(join(tmpdir(), 'crashdummy-docs-symbol-'));
      dirs.push(root);
      const doc = [...names, ...missing].map((x) => `- \`${x}\``).join('\n');
      writeFileSync(join(root, 'AGENTS.md'), doc);
      mkdirSync(join(root, 'src'));
      writeFileSync(
        join(root, 'src/api.ts'),
        names.map((x) => `export type ${x} = number;`).join('\n'),
      );
      const ctx: CheckContext = {
        root,
        files: [
          { path: 'AGENTS.md', harnesses: ['agents-md'], load: 'always', bytes: 0, tokens: 1 },
        ],
        read: (p) => readFileSync(join(root, p), 'utf8'),
      };
      const check = createMissingSymbol({ paths: walk(root, { git: () => null }), work });
      return { findings: check(ctx), work };
    };
    for (const n of [100, 800]) {
      const { findings, work } = corpus(n);
      expect(findings).toEqual([]);
      // 8 per name and per gated export (n each): 16n, where ranking all pairs is n².
      expect(work.ranks).toBeLessThanOrEqual(16 * n);
    }
    // A missing name past the budget is ranked after the search, and its near miss still found.
    const { findings, work } = corpus(800, ['apiThing00x5Type']);
    expect(findings.map((f) => f.ref)).toEqual(['apiThing00x5Type']);
    expect(findings[0]!.message).toContain('did you mean `apiThing0005Type`');
    expect(work.ranks).toBeLessThanOrEqual(17 * 801);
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
      'src/a.ts': 'export function parseConfig() {}\nexport const loadSettings = 1;',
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
