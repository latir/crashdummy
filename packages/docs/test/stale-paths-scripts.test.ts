import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { codeSpans, fencedLines, linkDestinations } from '../src/checks/markdown.js';
import { linkCandidate, spanCandidate } from '../src/checks/missing-path.js';
import { lineDeadTokens } from '../src/checks/dead.js';
import { scriptRefs } from '../src/checks/missing-script.js';
import { run } from '../src/main.js';
import type { DocsReport, Finding } from '../src/report.js';
import { GROWTH_TIMEOUT, expectLinear, expectLinearAsync } from './helpers/growth.js';

const made: string[] = [];
afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A temp repo (no git) with these files. */
function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'crashdummy-docs-stale-'));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

async function report(dir: string): Promise<DocsReport> {
  let out = '';
  const code = await run(['--format', 'json'], {
    cwd: dir,
    git: () => null,
    stdout: (t) => (out += t),
    stderr: () => {},
  });
  expect(code).toBe(0);
  return JSON.parse(out) as DocsReport;
}

async function refs(files: Record<string, string>, rule: string): Promise<string[]> {
  const r = await report(repo(files));
  return r.findings.filter((f) => f.rule === rule).map((f) => `${f.file}:${f.line} ${f.ref}`);
}

const PKG = JSON.stringify({ scripts: { test: 'vitest', build: 'tsc', 'check:deps': 'x' } });

describe('markdown sources', () => {
  test('code spans on one line, with line numbers; not in fences, not across lines', () => {
    const text = 'a `x/y.ts` and ``b ` c``\n```\n`in/fence.ts`\n```\nstart `open\nclose` `z/w`\n';
    expect(codeSpans(text)).toEqual([
      { line: 1, text: 'x/y.ts', column: 2 },
      { line: 1, text: 'b ` c', column: 15 },
      { line: 6, text: 'z/w', column: 7 },
    ]);
  });

  test('an escaped backtick does not open a span (CommonMark pairs the next two)', () => {
    expect(codeSpans('a \\`not/a.ts` b `c/d.ts')).toEqual([{ line: 1, text: 'b', column: 12 }]);
  });

  test('fenced lines carry their info string and fence index', () => {
    const text = '```bash\npnpm a\n```\n\n~~~\nb\n~~~\n> ```sh\n> c\n> ```\n';
    expect(fencedLines(text)).toEqual([
      { line: 2, text: 'pnpm a', info: 'bash', fence: 0 },
      { line: 6, text: 'b', info: '', fence: 1 },
      { line: 9, text: 'c', info: 'sh', fence: 2 },
    ]);
  });

  test('link destinations: inline and image on their line, references on their definition', () => {
    const text =
      '[a](x.md) ![i](img.png)\n[r][lbl]\n\n[lbl]: docs/r.md\n`[c](in-code.md)`\n[unused]: u.md\n[LBL]: second.md\n';
    expect(linkDestinations(text)).toEqual([
      { line: 1, text: 'x.md' },
      { line: 1, text: 'img.png' },
      { line: 4, text: 'docs/r.md' },
      { line: 6, text: 'u.md' },
    ]);
  });
});

describe('path candidates', () => {
  test.each([
    'src/index.ts',
    './src/a.ts',
    '../x/y.md',
    'packages/core/',
    'src/a.ts:12',
    'src/a.ts:12:3',
    'docs/a.md#intro',
  ])('%s is a candidate', (s) => expect(spanCandidate(s)).not.toBeNull());

  test.each([
    'index.ts',
    'package.json',
    'pnpm test',
    'src/**/*.ts',
    'src/*.ts',
    'src/{a,b}.ts',
    'src/<name>.ts',
    'src/$NAME.ts',
    'https://example.com/a.ts',
    'node:fs/promises',
    '@scope/pkg',
    '~/notes/a.md',
    '/etc/hosts',
    '--out-dir/x',
    'a/b/...',
    'fn(a/b)',
    'dist/cli.js',
    'packages/x/node_modules/y/z.js',
    'plans/CD-xx.md',
    'src/foo.ts',
    'src/my-rule.ts',
    '',
  ])('%j is not a candidate', (s) => expect(spanCandidate(s)).toBeNull());

  test.each(['https://x.dev/a.md', 'mailto:a@b.c', '/abs.md', '#anchor', '', 'docs/*.md'])(
    'link %j is not a candidate',
    (s) => expect(linkCandidate(s)).toBeNull(),
  );

  test('an mdc: link is a root-only candidate in a Cursor rule, a URL elsewhere', () => {
    expect(linkCandidate('mdc:docs/a.md')).toBeNull();
    expect(linkCandidate('mdc:docs/a.md#x', true)).toMatchObject({
      ref: 'mdc:docs/a.md#x',
      path: 'docs/a.md',
      rootOnly: true,
    });
    expect(linkCandidate('mdc:/abs.md', true)).toBeNull();
    expect(linkCandidate('mdc:docs/*.md', true)).toBeNull();
    expect(linkCandidate('https://x.dev/a.md', true)).toBeNull();
  });

  test('link destinations are decoded and lose anchor and query', () => {
    expect(linkCandidate('docs/a%2Db.md#x?y')?.path).toBe('docs/a-b.md');
    expect(linkCandidate('docs/my%20file.md')).toBeNull(); // spaces: outside the path pattern
    expect(linkCandidate('docs/a.md?raw')?.path).toBe('docs/a.md');
  });
});

describe('stale/missing-path', () => {
  const rule = 'stale/missing-path';

  test('Cursor mdc: targets are checked from the root only, in rule files only (CD-37)', async () => {
    const rule = 'stale/missing-path';
    const r = await report(
      repo({
        '.cursor/rules/a.mdc': [
          '---',
          'alwaysApply: true',
          '---',
          '[ok](mdc:src/index.ts) [dir](mdc:src/)',
          '[next to the rule only](mdc:b.md)',
          '[out](mdc:../out.md) [glob](mdc:src/*.ts) [gen](mdc:dist/x.js)',
          '[gone](mdc:src/gone.ts)',
        ].join('\n'),
        '.cursor/rules/b.md': '# b',
        'src/index.ts': 'export {};',
        'AGENTS.md': '[url](mdc:src/gone.ts)',
      }),
    );
    const found = r.findings.filter((f) => f.rule === rule);
    expect(found.map((f) => `${f.file}:${f.line} ${f.ref}`)).toEqual([
      '.cursor/rules/a.mdc:5 mdc:b.md',
      '.cursor/rules/a.mdc:7 mdc:src/gone.ts',
    ]);
    expect(found[1]!.message).toBe('mdc:src/gone.ts does not exist relative to the report root.');
  });

  test('flags a missing file next to existing ones, with ref, message and dead tokens', async () => {
    const r = await report(
      repo({
        'AGENTS.md': 'Entry `src/index.ts`.\nOld `src/loader.ts`.\nDir `src/`.\n',
        'src/index.ts': '',
      }),
    );
    expect(r.findings).toEqual<Finding[]>([
      {
        rule,
        severity: 'warn',
        file: 'AGENTS.md',
        line: 2,
        message: 'src/loader.ts does not exist relative to AGENTS.md or to the report root.',
        ref: 'src/loader.ts',
        deadTokens: expect.any(Number) as number,
      },
    ]);
    expect(r.findings[0]!.deadTokens).toBeGreaterThan(0);
  });

  test('resolves relative to the file first, then to the root', async () => {
    expect(
      await refs(
        {
          'packages/api/AGENTS.md': '`lib/h.ts` `src/root.ts` `lib/gone.ts` `../api/lib/h.ts`\n',
          'packages/api/lib/h.ts': '',
          'src/root.ts': '',
        },
        rule,
      ),
    ).toEqual(['packages/api/AGENTS.md:1 lib/gone.ts']);
  });

  test('a nested file only counts conditional text as zero dead tokens', async () => {
    const r = await report(
      repo({
        'AGENTS.md': 'x\n',
        'packages/a/AGENTS.md': '`src/gone.ts`\n',
        'packages/a/src/x': '',
      }),
    );
    expect(r.findings.map((f) => [f.file, f.deadTokens])).toEqual([['packages/a/AGENTS.md', 0]]);
  });

  test('unanchored paths are skipped: owner/repo, mime types, branch names', async () => {
    expect(
      await refs({ 'AGENTS.md': '`latir/crashdummy` `application/json` `feat/x-y`\n' }, rule),
    ).toEqual([]);
  });

  test('an abbreviation of an existing path is not stale', async () => {
    expect(
      await refs(
        {
          'CLAUDE.md': 'Data in `rules/lattice.json`, also `core/src/`.\n',
          'packages/core/src/rules/lattice.json': '{}',
          'rules/README': '',
          'core/x': '',
        },
        rule,
      ),
    ).toEqual([]);
  });

  test('committed fixture twins count as existing (ADR 0005)', async () => {
    expect(
      await refs(
        { 'AGENTS.md': '`test/fixtures/a/CLAUDE.md`\n', 'test/fixtures/a/CLAUDE.md.fixture': '' },
        rule,
      ),
    ).toEqual([]);
  });

  test('build outputs, paths out of the root, fences and multi-line spans are skipped', async () => {
    expect(
      await refs(
        {
          'AGENTS.md':
            '`dist/cli.js` `src/../../out.ts` `src/build/x.js`\n```\n`src/fenced.ts`\nsrc/f.ts\n```\nA `src/multi\nline.ts` b\n',
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual([]);
  });

  test('links: missing targets of any kind are flagged; URLs, anchors and outside are not', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            '[ok](docs/a.md) [gone](docs/gone.md) [img](img/gone.png)',
            '[web](https://x.dev/y.md) [top](#top) [out](../../x.md) [abs](/x.md)',
            '[ref][r] [`src/a.ts`](src/a.ts)',
            '',
            '[r]: docs/old.md',
          ].join('\n'),
          'docs/a.md': '',
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:1 docs/gone.md', 'AGENTS.md:1 img/gone.png', 'AGENTS.md:5 docs/old.md']);
  });

  test('the same path twice on one line is one finding', async () => {
    expect(
      await refs({ 'AGENTS.md': '[`src/x.ts`](src/x.ts) and `src/x.ts`\n', 'src/a': '' }, rule),
    ).toEqual(['AGENTS.md:1 src/x.ts']);
  });

  test('gitignored paths are not stale', async () => {
    const dir = repo({
      'AGENTS.md': 'Local `.claude/settings.local.json`; gone `.claude/old.json`.\n',
      '.claude/settings.json': '{}',
      '.gitignore': '.claude/settings.local.json\n',
    });
    const { spawnSync } = await import('node:child_process');
    if (spawnSync('git', ['init', '-q'], { cwd: dir }).status !== 0) return; // no git here
    let out = '';
    await run(['--format', 'json'], { cwd: dir, stdout: (t) => (out += t), stderr: () => {} });
    const findings = (JSON.parse(out) as DocsReport).findings;
    expect(findings.map((f) => f.ref)).toEqual(['.claude/old.json']);
  });

  // Copilot round 2 on PR #44: an ordinary link, then gitignored, hid an mdc: link on its line.
  test('an ordinary link and an mdc: link to one path are checked apart', async () => {
    const dir = repo({
      '.cursor/rules/a.mdc':
        '---\nalwaysApply: true\n---\n[a](docs/gone.md) [b](mdc:docs/gone.md)\n',
      '.gitignore': '.cursor/rules/docs/\n',
      'docs/x.md': '# x',
    });
    const { spawnSync } = await import('node:child_process');
    if (spawnSync('git', ['init', '-q'], { cwd: dir }).status !== 0) return; // no git here
    let out = '';
    await run(['--format', 'json'], { cwd: dir, stdout: (t) => (out += t), stderr: () => {} });
    const findings = (JSON.parse(out) as DocsReport).findings;
    expect(findings.filter((f) => f.rule === 'stale/missing-path').map((f) => f.ref)).toEqual([
      'mdc:docs/gone.md',
    ]);
  });

  test('a skill body is scanned but its dead tokens are 0 (only its description is always)', async () => {
    const r = await report(
      repo({
        '.claude/skills/rel/SKILL.md':
          '---\ndescription: Release.\n---\n\nSee `scripts/gone.sh`.\n',
        'scripts/x.sh': '',
      }),
    );
    expect(r.findings.map((f) => [f.file, f.line, f.ref, f.deadTokens])).toEqual([
      ['.claude/skills/rel/SKILL.md', 5, 'scripts/gone.sh', 0],
    ]);
  });
});

describe('script references', () => {
  test.each<[string, string[]]>([
    ['npm run build', ['npm run build:build']],
    ['npm run-script lint', ['npm run-script lint:lint']],
    ['npm test', ['npm test:test']],
    ['npm t', ['npm t:test']],
    ['npm start', ['npm start:start']],
    ['npm install', []],
    ['npm ci && npm run x', ['npm run x:x']],
    ['pnpm lint', ['pnpm lint:lint']],
    ['pnpm run lint', ['pnpm run lint:lint']],
    ['pnpm check:deps', ['pnpm check:deps:check:deps']],
    ['pnpm install', []],
    ['pnpm add -D x', []],
    ['pnpm exec tsc', []],
    ['pnpm dlx x', []],
    ['pnpm -r build', []],
    ['pnpm --filter a build', []],
    ['pnpm run --filter a build', []],
    ['yarn lint', ['yarn lint:lint']],
    ['yarn workspace a build', []],
    ['bun run dev', ['bun run dev:dev']],
    ['bun run src/index.ts', []],
    ['bun test', []],
    ['$ pnpm lint', ['pnpm lint:lint']],
    ['CI=1 pnpm lint', ['pnpm lint:lint']],
    ['cd packages/a && pnpm lint', []],
    ['pnpm build; pnpm lint | tee x', ['pnpm build:build', 'pnpm lint:lint']],
    ['npx vitest', []],
    ['echo pnpm lint', []],
    ['pnpm', []],
  ])('%j', (line, expected) => {
    expect(scriptRefs(line).map((r) => `${r.ref}:${r.name}`)).toEqual(expected);
  });

  test('cd carries through the rest of a fence via the state', () => {
    const state = { cd: false };
    expect(scriptRefs('cd x', state)).toEqual([]);
    expect(scriptRefs('pnpm lint', state)).toEqual([]);
  });
});

describe('stale/missing-script', () => {
  const rule = 'stale/missing-script';

  test('flags a missing script next to a valid one, with message', async () => {
    const r = await report(
      repo({ 'AGENTS.md': 'Run `pnpm test`.\nRun `pnpm lint`.\n', 'package.json': PKG }),
    );
    expect(r.findings).toEqual<Finding[]>([
      {
        rule,
        severity: 'warn',
        file: 'AGENTS.md',
        line: 2,
        message: 'pnpm lint: "lint" is not a script in package.json.',
        ref: 'pnpm lint',
        deadTokens: expect.any(Number) as number,
      },
    ]);
  });

  test('every form against the root package.json', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            '`npm run build` `npm run gone1` `npm test` `pnpm run check:deps` `pnpm run gone2`',
            '`yarn build` `yarn gone3` `yarn run gone4` `bun run build` `bun run gone5`',
          ].join('\n'),
          'package.json': PKG,
        },
        rule,
      ),
    ).toEqual([
      'AGENTS.md:1 npm run gone1',
      'AGENTS.md:1 pnpm run gone2',
      'AGENTS.md:2 bun run gone5',
      'AGENTS.md:2 yarn gone3',
      'AGENTS.md:2 yarn run gone4',
    ]);
  });

  test('npm test needs the script', async () => {
    expect(
      await refs({ 'AGENTS.md': '`npm test`\n', 'package.json': '{"scripts":{}}' }, rule),
    ).toEqual(['AGENTS.md:1 npm test']);
  });

  test('npm start is fine with a server.js next to package.json, flagged without', async () => {
    const files = { 'AGENTS.md': '`npm start`\n', 'package.json': '{"scripts":{}}' };
    expect(await refs({ ...files, 'server.js': '' }, rule)).toEqual([]);
    expect(await refs(files, rule)).toEqual(['AGENTS.md:1 npm start']);
  });

  test('binaries: known names, node_modules/.bin, dependencies, workspace bins', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': '`pnpm vitest` `pnpm mytool` `pnpm depbin` `pnpm wsbin` `pnpm gone`\n',
          'package.json': JSON.stringify({ scripts: {}, devDependencies: { '@x/depbin': '1' } }),
          'node_modules/.bin/mytool': '',
          'packages/a/package.json': JSON.stringify({ name: 'a', bin: { wsbin: 'x.js' } }),
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:1 pnpm gone']);
  });

  test('workspace-aware: nearest package.json plus the root', async () => {
    expect(
      await refs(
        {
          'package.json': JSON.stringify({ scripts: { lint: 'x' } }),
          'packages/a/package.json': JSON.stringify({ scripts: { dev: 'x' } }),
          'packages/a/AGENTS.md': '`pnpm dev` `pnpm lint` `pnpm gone`\n',
        },
        rule,
      ),
    ).toEqual(['packages/a/AGENTS.md:1 pnpm gone']);
  });

  test('a script of another workspace package is ambiguous and skipped', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': '`pnpm dev`\n',
          'package.json': '{"scripts":{}}',
          'packages/b/package.json': JSON.stringify({ scripts: { dev: 'x' } }),
        },
        rule,
      ),
    ).toEqual([]);
  });

  test('no package.json, or one that is not JSON: unknown, nothing flagged', async () => {
    expect(await refs({ 'AGENTS.md': '`pnpm lint`\n' }, rule)).toEqual([]);
    expect(await refs({ 'AGENTS.md': '`pnpm lint`\n', 'package.json': '{' }, rule)).toEqual([]);
  });

  test('shell fences are read, other fences and prose are not; cd skips the rest of a fence', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            'Prose pnpm gone0 is not code.',
            '```bash',
            'pnpm gone1',
            '```',
            '```js',
            "exec('pnpm gone2')",
            '```',
            '```',
            'cd packages/a',
            'pnpm gone3',
            '```',
            '```sh',
            'pnpm gone4',
            '```',
          ].join('\n'),
          'package.json': PKG,
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:3 pnpm gone1', 'AGENTS.md:13 pnpm gone4']);
  });
});

describe('review fixes: stale/missing-script', () => {
  const rule = 'stale/missing-script';

  test.each([
    'pnpm pkg get name',
    'pnpm dist-tag ls',
    'pnpm completion bash',
    'yarn access public',
    'yarn versions',
  ])('%j is a built-in, not a script', (line) => expect(scriptRefs(line)).toEqual([]));

  test('pnpm run needs a script (no binary fallback); yarn run and pnpm x may run a binary', () => {
    const fallback = (line: string) => scriptRefs(line).map((r) => r.binaryFallback);
    expect(fallback('pnpm run eslint')).toEqual([false]);
    expect(fallback('yarn run eslint')).toEqual([true]);
    expect(fallback('pnpm eslint')).toEqual([true]);
  });

  test('t and tst alias test in pnpm only; yarn reads them as names', () => {
    const named = (line: string) => scriptRefs(line).map((r) => r.name);
    expect(named('pnpm t')).toEqual(['test']);
    expect(named('pnpm tst')).toEqual(['test']);
    expect(named('yarn t')).toEqual(['t']);
    expect(named('yarn tst')).toEqual(['tst']);
  });

  test('pnpm run x is flagged even when x is a known binary', async () => {
    expect(
      await refs({ 'AGENTS.md': '`pnpm run eslint` `pnpm eslint`\n', 'package.json': PKG }, rule),
    ).toEqual(['AGENTS.md:1 pnpm run eslint']);
  });

  test('yarn t needs a script named t, not test', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': '`yarn t`\n`yarn tst`\n',
          'package.json': JSON.stringify({ scripts: { t: 'tsc', test: 'vitest' } }),
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:2 yarn tst']);
  });

  test('not installed: a binary may be named unlike its package, so unknown names are skipped', async () => {
    const files = {
      'AGENTS.md': '`pnpm graphql-codegen`\n',
      'package.json': JSON.stringify({
        scripts: {},
        devDependencies: { '@graphql-codegen/cli': '5' },
      }),
    };
    expect(await refs(files, rule)).toEqual([]);
    // Installed, and no binary of that name: flagged.
    expect(await refs({ ...files, 'node_modules/.modules.yaml': '' }, rule)).toEqual([
      'AGENTS.md:1 pnpm graphql-codegen',
    ]);
    // Not installed but no dependencies at all: nothing could provide it.
    expect(await refs({ ...files, 'package.json': '{"scripts":{}}' }, rule)).toEqual([
      'AGENTS.md:1 pnpm graphql-codegen',
    ]);
  });

  test('a js fence right after a quoted sh fence is not read as shell', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': ['> ```sh', '> pnpm gone1', '```js', 'pnpm gone2', '```', ''].join('\n'),
          'package.json': PKG,
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:2 pnpm gone1']);
  });
});

describe('review fixes: stale/missing-path', () => {
  const rule = 'stale/missing-path';
  const MODULES = {
    'packages/web/src/helpers/fmt.ts': '',
    'packages/api/src/report.ts': '',
    'packages/web/src/lib/utils.ts': '',
    'packages/web/vite.config.ts': '',
  };

  test('module specifiers: no extension, the .js spelling of .ts, an abbreviation', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            '`packages/web/src/helpers/fmt` `packages/api/src/report.js` `lib/utils`',
            '`packages/web/vite.config` `src/lib/utils.js`',
            '`packages/web/src/helpers/gone` `packages/api/src/gone.js`',
          ].join('\n'),
          ...MODULES,
        },
        rule,
      ),
    ).toEqual([
      'AGENTS.md:3 packages/api/src/gone.js',
      'AGENTS.md:3 packages/web/src/helpers/gone',
    ]);
  });

  test('routes, branch names and paths to create are not stale; real misses still are', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            'Route `api/users`. Branch `docs/fix-typo` or `feat/login`.',
            'Create `scripts/deploy.sh`. Then add a new file `scripts/x.ts`.',
            'See `scripts/gone.sh`. Docs in `docs/old/`. Then create it. Old `docs/gone.md`.',
          ].join('\n'),
          'api/users.go': '',
          'docs/a.md': '',
          'scripts/release.sh': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:3 docs/gone.md', 'AGENTS.md:3 docs/old/', 'AGENTS.md:3 scripts/gone.sh']);
  });

  test('names are compared case-exactly on every OS', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': '`docs/Guide.md` [g](Docs/guide.md) `docs/guide.md`\n',
          'docs/guide.md': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:1 Docs/guide.md', 'AGENTS.md:1 docs/Guide.md']);
  });

  test('reference link targets are reported on the definition line, used or not', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': ['See [g] and [g][].', '', '[g]: docs/gone.md', '[u]: docs/unused.md'].join(
            '\n',
          ),
          'docs/a.md': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:3 docs/gone.md', 'AGENTS.md:4 docs/unused.md']);
  });

  test('a span skipped as unanchored does not hide the same path as a link', async () => {
    expect(await refs({ 'AGENTS.md': '[`docs/gone.md`](docs/gone.md)\n' }, rule)).toEqual([
      'AGENTS.md:1 docs/gone.md',
    ]);
  });

  test('a stale ref in an always-loaded skill description has dead tokens; body refs do not', async () => {
    const r = await report(
      repo({
        '.claude/skills/rel/SKILL.md':
          '---\nname: rel\ndescription: Releases with\n  `scripts/gone.sh`.\n---\n\nAlso `scripts/old.sh`.\n',
        '.claude/skills/fb/SKILL.md': '---\nname: fb\n---\n\n# Fb\n\nUses `scripts/fb.sh`.\n',
        'scripts/x.sh': '',
      }),
    );
    const dead = r.findings.map((f) => [f.file, f.line, f.deadTokens]);
    expect(dead).toEqual([
      ['.claude/skills/fb/SKILL.md', 7, expect.any(Number)],
      ['.claude/skills/rel/SKILL.md', 4, expect.any(Number)],
      ['.claude/skills/rel/SKILL.md', 7, 0],
    ]);
    expect(r.findings[0]!.deadTokens).toBeGreaterThan(0);
    expect(r.findings[1]!.deadTokens).toBeGreaterThan(0);
  });
});

describe('review fixes, round 2', () => {
  test.each([
    ['echo "usage; pnpm run lint --fix"', []],
    ["echo 'a && pnpm lint | pnpm build'", []],
    ['echo a\\; pnpm lint', []],
    ['echo "unclosed; pnpm lint', []],
    ['pnpm build # then; pnpm lint', ['pnpm build:build']],
    ['echo "x;y" && pnpm lint', ['pnpm lint:lint']],
    ["echo 'a|b'; pnpm lint || pnpm build", ['pnpm lint:lint', 'pnpm build:build']],
  ])('separators inside quotes or comments do not split: %j', (line, expected) => {
    expect(scriptRefs(line).map((r) => `${r.ref}:${r.name}`)).toEqual(expected);
  });

  test('a fence whose info string starts with { is not shell', async () => {
    expect(fencedLines('```{.js}\npnpm lint\n```\n')).toEqual([
      { line: 2, text: 'pnpm lint', info: '{.js}', fence: 0 },
    ]);
    expect(
      await refs(
        {
          'AGENTS.md': '```{.js}\npnpm lint\n```\n\n```bash{1}\npnpm gone\n```\n',
          'package.json': PKG,
        },
        'stale/missing-script',
      ),
    ).toEqual(['AGENTS.md:6 pnpm gone']);
  });

  test(
    'dead tokens of 5,000 findings in one file take linear time',
    { timeout: GROWTH_TIMEOUT },
    () => {
      const setupOf = (n: number) => {
        const text = Array.from({ length: n }, (_, i) => `\`pnpm run gone${i}\``).join('\n');
        const ctx = { root: '/', files: [], read: () => text };
        const file = {
          path: 'AGENTS.md',
          harnesses: [],
          load: 'always' as const,
          bytes: text.length,
          tokens: n * 10,
        };
        const skill = {
          ...file,
          load: 'conditional' as const,
          descriptionLoad: 'always' as const,
          descriptionTokens: n * 10,
        };
        return { ctx, file, skill };
      };
      const { ctx, file, skill } = setupOf(5_000);
      let always = 0;
      let described = 0;
      for (let line = 1; line <= 5_000; line++) always += lineDeadTokens(ctx, file, line);
      for (let line = 1; line <= 5_000; line++) described += lineDeadTokens(ctx, skill, line);
      expect(always).toBeGreaterThan(48_000);
      expect(described).toBe(always);
      expectLinear((n) => {
        const { ctx, file, skill } = setupOf(n);
        return () => {
          for (let line = 1; line <= n; line++) lineDeadTokens(ctx, file, line);
          for (let line = 1; line <= n; line++) lineDeadTokens(ctx, skill, line);
        };
      }, 1_000);
    },
  );

  test(
    '10,000 code spans on one line are checked in linear time',
    { timeout: GROWTH_TIMEOUT },
    async () => {
      const spans = (n: number) =>
        repo({ 'src/a.ts': '', 'AGENTS.md': `${'Use `src/a.ts`. '.repeat(n)}\n` });
      expect((await report(spans(10_000))).findings).toEqual([]);
      await expectLinearAsync(async (n) => {
        const dir = spans(n);
        return () => report(dir);
      }, 2_000);
    },
  );

  test('the creation verb is read from the span sentence only', async () => {
    expect(
      await refs(
        {
          'src/a.ts': '',
          'AGENTS.md': [
            'Create `src/new.ts` and `src/b.ts`. Then read `src/c.ts`; add `src/d.ts`.',
            'See `src/e.ts` to make it.',
            'Moved: `src/f.ts`. Done.`src/g.ts` Added.`src/h.ts`',
          ].join('\n'),
        },
        'stale/missing-path',
      ),
    ).toEqual([
      'AGENTS.md:1 src/c.ts',
      'AGENTS.md:2 src/e.ts',
      'AGENTS.md:3 src/g.ts',
      'AGENTS.md:3 src/h.ts',
    ]);
  });
});

describe('files behind a symlinked folder (CD-36)', () => {
  const SKILL = '---\ndescription: Lint.\n---\n\n';

  /** A repo whose `.claude/skills` is a symlink to `skills/`. */
  function linked(files: Record<string, string>): string {
    const dir = repo(files);
    mkdirSync(join(dir, '.claude'), { recursive: true });
    symlinkSync('../skills', join(dir, '.claude/skills'));
    return dir;
  }

  test('relative paths resolve from the real path too: no false finding, real misses stay', async () => {
    const r = await report(
      linked({
        'skills/lint/SKILL.md':
          SKILL +
          'See [g](../../docs/guide.md), `../../docs/guide.md` and [m](../../docs/gone.md).\n',
        'skills/lint/references/a.md': 'Back to [guide](../../../docs/guide.md).\n',
        'docs/guide.md': '# g',
      }),
    );
    expect(r.findings.map((f) => `${f.rule} ${f.file}:${f.line} ${f.ref}`)).toEqual([
      'stale/missing-path .claude/skills/lint/SKILL.md:5 ../../docs/gone.md',
    ]);
  });

  // Copilot round 1 on PR #43: the directory next to the link is not a base.
  test('a path that exists only next to the link, not from the real path, is stale', async () => {
    const r = await report(
      linked({
        'skills/lint/SKILL.md': SKILL + 'See [x](../../x.md) and [n](../../../notes.md).\n',
        '.claude/x.md': '# x',
        'notes.md': '# n',
      }),
    );
    expect(r.findings.map((f) => `${f.rule} ${f.file}:${f.line} ${f.ref}`)).toEqual([
      'stale/missing-path .claude/skills/lint/SKILL.md:5 ../../x.md',
    ]);
  });

  test('scripts are checked against the package.json above the real path too', async () => {
    const r = await report(
      linked({
        'skills/package.json': JSON.stringify({ scripts: { lint: 'eslint .' } }),
        'skills/lint/SKILL.md': SKILL + 'Run `pnpm run lint`, then `pnpm run gone`.\n',
        'package.json': JSON.stringify({ scripts: { test: 'vitest' } }),
      }),
    );
    expect(r.findings.map((f) => `${f.rule} ${f.ref}`)).toEqual([
      'stale/missing-script pnpm run gone',
    ]);
  });

  test('gitignore is asked by real path: git refuses a path beyond a symlink', async () => {
    const dir = linked({
      'skills/lint/SKILL.md': SKILL + 'Local `references/local.md`; gone `references/old.md`.\n',
      'skills/lint/references/a.md': '# a',
      '.gitignore': 'skills/lint/references/local.md\n',
    });
    const { spawnSync } = await import('node:child_process');
    if (spawnSync('git', ['init', '-q'], { cwd: dir }).status !== 0) return; // no git here
    let out = '';
    await run(['--format', 'json'], { cwd: dir, stdout: (t) => (out += t), stderr: () => {} });
    const findings = (JSON.parse(out) as DocsReport).findings;
    expect(findings.map((f) => f.ref)).toEqual(['references/old.md']);
  });
});

describe('paths to create: regenerated, written, and lists under a creating lead-in', () => {
  test('a list under "… are written per agent:" names paths to create', async () => {
    expect(
      await refs(
        {
          '.cursor/a.md': '',
          'AGENTS.md': [
            '1. Regenerate `.agents/.gitignore`.',
            '',
            'Configs are written per agent:',
            '',
            '- Cursor: `.cursor/mcp.json` (JSON)',
            '  continued: `.cursor/b.json`',
            '- Done. See `.cursor/c.json`.',
            '',
            'Files we keep:',
            '',
            '- `.cursor/d.json`',
            '',
            'Configs are written per agent:',
            'Read on.',
            '- `.cursor/e.json`',
          ].join('\n'),
          '.agents/x': '',
        },
        'stale/missing-path',
      ),
    ).toEqual([
      'AGENTS.md:6 .cursor/b.json',
      'AGENTS.md:7 .cursor/c.json',
      'AGENTS.md:11 .cursor/d.json',
      'AGENTS.md:15 .cursor/e.json',
    ]);
  });

  // Copilot round 1 on PR #43: `1.` is a list marker, not a sentence break.
  test('a numbered item under a creating lead-in is a path to create', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': 'Files are written here:\n\n1. `src/new.ts`\n2) `src/two.ts`\n',
          'src/a.ts': '',
        },
        'stale/missing-path',
      ),
    ).toEqual([]);
  });

  // Copilot round 2 on PR #43: a period inside a name is not a sentence break.
  test('a period inside a name in the lead-in keeps its creation verb', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': 'Create the following files for Node.js:\n\n- `src/new.ts`\n',
          'src/a.ts': '',
        },
        'stale/missing-path',
      ),
    ).toEqual([]);
  });

  test('a real sentence break in the lead-in still drops an earlier verb', async () => {
    const found = await refs(
      {
        'AGENTS.md': 'Create nothing here. Read these:\n\n- `src/new.ts`\n',
        'src/a.ts': '',
      },
      'stale/missing-path',
    );
    expect(found).toHaveLength(1);
  });

  test('a long lead-in line is read in linear time', { timeout: GROWTH_TIMEOUT }, async () => {
    const text = (n: number) =>
      [
        `${'files are written here '.repeat(n / 20)}written:`,
        '- `src/x.ts`',
        `${'a'.repeat(n)}.`,
      ].join('\n');
    expect(await refs({ 'AGENTS.md': text(500), 'src/a.ts': '' }, 'stale/missing-path')).toEqual(
      [],
    );
    await expectLinearAsync(async (n) => {
      const dir = repo({ 'AGENTS.md': text(n), 'src/a.ts': '' });
      return () => report(dir);
    }, 2_000);
  });

  test(
    'the lead-in scan is linear in the number of list items',
    { timeout: GROWTH_TIMEOUT },
    async () => {
      const text = (n: number) =>
        [
          'Files are written here:',
          ...Array.from({ length: n }, (_, i) => `- \`src/x${i}.ts\``),
        ].join('\n');
      await expectLinearAsync(async (n) => {
        const dir = repo({ 'AGENTS.md': text(n), 'src/a.ts': '' });
        return () => report(dir);
      }, 2_000);
    },
  );
});

// False positives found on the CD-41 dogfood repos. Each test names the repo it came from.
describe('CD-41 dogfood: paths the text says may not exist', () => {
  const rule = 'stale/missing-path';

  // igniter-js "`src/__tests__/x.test.ts` (or create it)", "(if it exists)"; packmind
  // "Read `.claude/skills/x/SKILL.md` (if it exists)"; livestore "recorded in
  // `.decisions/mapping.md` (created on first rename)".
  test('a parenthetical right after the span that creates it or makes it optional', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            'Tests: `src/__tests__/a.test.ts` (or create it if it does not exist).',
            'Tests: `src/__tests__/b.test.ts` (or create it).',
            'Types: `src/types.ts` (if it exists) or `src/index.ts`.',
            'Log: `src/mapping.md` (created on first rename).',
            'Read `src/c.md` (only if new wrappers are needed).',
            'Read `src/d.md` (see below).',
          ].join('\n'),
          'src/index.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:5 src/c.md', 'AGENTS.md:6 src/d.md']);
  });

  // packmind "no `apps/doc/concepts/x.mdx` exists", "There is intentionally no
  // `apps/playground/CLAUDE.md`"; flashlight "If no `docs/adr/` exists, create it".
  test('a span the sentence says does not exist, or whose existence it tests', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            'There is intentionally no `src/CLAUDE.md`.',
            'If no `docs/adr/` exists, start one.',
            'Flag it when `docs/x.mdx` does not exist.',
            'Package `src/linter` exists but has no page.',
            'Read `src/gone.md` now.',
          ].join('\n'),
          'src/a.ts': '',
          'docs/a.md': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:5 src/gone.md']);
  });

  // packmind apps/CLAUDE.md wraps "There is intentionally no" before the span's line.
  test('"no" or "e.g." at the end of the line before a span that starts its line', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            'There is intentionally no',
            '`src/CLAUDE.md`.',
            'Scripts live anywhere, e.g.',
            '`src/rotate.py`, `src/x.py`.',
            'Read the guide',
            '`src/gone.md`.',
            'There is no',
            '',
            '`src/gone2.md`.',
          ].join('\n'),
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:6 src/gone.md', 'AGENTS.md:9 src/gone2.md']);
  });

  // packmind "(e.g. `packages/api/.claude/rules/packmind/`, `apps/backend/.claude/commands/`)",
  // "(e.g. `scripts/rotate_pdf.py`)": examples, not references.
  test('spans in an e.g. list are examples', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': [
            'Files may live anywhere (e.g. `src/api/rules/`, `src/web/commands/`).',
            'Scripts, e.g., `src/rotate.py` or `src/other.py`.',
            'For example: `src/one.ts`.',
            'See `src/gone.ts` (e.g. for tests), and `src/gone2.ts`.',
          ].join('\n'),
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:4 src/gone.ts', 'AGENTS.md:4 src/gone2.ts']);
  });

  // flashlight: ADR-FORMAT.md says "Create the `docs/adr/` directory lazily"; other skills name
  // `docs/adr/` as where ADRs live. igniter-js names one test file "(or create it)" and again
  // later on its own.
  test('a path some agent file says to create is not stale anywhere in the report', async () => {
    expect(
      await refs(
        {
          '.claude/skills/adr/SKILL.md':
            '---\ndescription: ADRs.\n---\n\nCreate the `docs/adr/` directory lazily.\n',
          '.claude/skills/arch/SKILL.md':
            '---\ndescription: Arch.\n---\n\nADRs in `docs/adr/` record decisions.\n',
          'AGENTS.md':
            'Test file: `src/t.test.ts` (or create it).\n\nLater: `src/t.test.ts`.\n\nGone: `docs/old/`.\n',
          'docs/a.md': '',
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:5 docs/old/']);
  });

  // packmind: "Package `packages/linter` exists but …" is a hypothetical example in one skill;
  // product-map lists `packages/linter` as a real package, and it is gone.
  test('a path the text only says may not exist still counts elsewhere', async () => {
    expect(
      await refs(
        {
          'a.md':
            'Package `src/linter` exists but has no page; `src/opt.ts` (if it exists); no `src/no.ts`.\n',
          'AGENTS.md':
            '- Linter: `src/linter`\n- Opt: `src/opt.ts`\n- No: `src/no.ts`\n\n[a](a.md)\n',
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:1 src/linter', 'AGENTS.md:2 src/opt.ts', 'AGENTS.md:3 src/no.ts']);
  });

  // PR #48 review: "(if it …)" must be about existence.
  test('"(if it …)" makes a path optional only when it is about existence', async () => {
    expect(
      await refs(
        {
          'AGENTS.md':
            'Read `src/dead.ts` (if it fails, inspect the logs).\n\nRead `src/opt.ts` (if it exists).\n',
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:1 src/dead.ts']);
  });

  // PR #48 review: an example never makes a path one to create (§6).
  test('an example after a creation verb is an example, not a path to create', async () => {
    expect(
      await refs(
        {
          'a.md': 'Create a config, for example: `src/sample.ts`.\n',
          'AGENTS.md': 'See `src/sample.ts`.\n\n[a](a.md)\n',
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:1 src/sample.ts']);
  });

  // PR #48 review: a verb inside a code span (`src/new.ts`, `make`) is not prose.
  test('creation verbs inside code spans do not make a path one to create', async () => {
    expect(
      await refs(
        {
          'AGENTS.md':
            'Use `src/new.ts` with `src/gone.ts`.\n\nRun `make` in:\n\n- `src/gone2.ts`\n',
          'src/new.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:1 src/gone.ts', 'AGENTS.md:5 src/gone2.ts']);
  });

  // PR #48 review: the report-wide creation exemption is for code spans; links stay checked.
  test('a link to a path some agent file says to create is still checked', async () => {
    expect(
      await refs(
        {
          'AGENTS.md': 'Create `src/planned.ts`.\n\n[guide](src/planned.ts)\n',
          'src/a.ts': '',
        },
        rule,
      ),
    ).toEqual(['AGENTS.md:3 src/planned.ts']);
  });

  test(
    'the intent checks are linear in the spans on a line',
    { timeout: GROWTH_TIMEOUT },
    async () => {
      const text = (n: number) =>
        `${Array.from({ length: n }, (_, i) => `e.g. \`src/x${i}.ts\`, (or \`src/y${i}.ts\``).join(' ')} no\n`;
      await expectLinearAsync(async (n) => {
        const dir = repo({ 'AGENTS.md': text(n), 'src/a.ts': '' });
        return () => report(dir);
      }, 2_000);
    },
  );

  // packmind: `apps/e2e-tests/test-results/` and `.claude/plans/` match `test-results/` and
  // `.claude/plans/` in .gitignore, patterns that only match a directory.
  test('a directory written with a trailing slash is checked against directory-only ignores', async () => {
    const dir = repo({
      'AGENTS.md':
        'Reports land in `app/test-results/`; plans in `.claude/plans/`; gone `app/old/`.\n',
      'app/x.ts': '',
      '.claude/settings.json': '{}',
      '.gitignore': 'test-results/\n.claude/plans/\n',
    });
    const { spawnSync } = await import('node:child_process');
    if (spawnSync('git', ['init', '-q'], { cwd: dir }).status !== 0) return; // no git here
    let out = '';
    await run(['--format', 'json'], { cwd: dir, stdout: (t) => (out += t), stderr: () => {} });
    const findings = (JSON.parse(out) as DocsReport).findings;
    expect(findings.map((f) => f.ref)).toEqual(['app/old/']);
  });

  test('a directory named first without, then with, its slash is still checked as a directory', async () => {
    const dir = repo({
      'AGENTS.md': 'Reports land in `app/test-results` (see `app/test-results/`).\n',
      'app/x.ts': '',
      '.gitignore': 'test-results/\n',
    });
    const { spawnSync } = await import('node:child_process');
    if (spawnSync('git', ['init', '-q'], { cwd: dir }).status !== 0) return; // no git here
    let out = '';
    await run(['--format', 'json'], { cwd: dir, stdout: (t) => (out += t), stderr: () => {} });
    expect((JSON.parse(out) as DocsReport).findings).toEqual([]);
  });
});
