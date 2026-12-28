// Spec §15: recording, importing, the usage section, and that nothing but names reaches disk
// or output. Planted secrets use the CANARY marker.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { run } from '../src/main.js';
import type { DocsReport } from '../src/report.js';
import { SETTINGS } from '../src/usage/hooks.js';

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'crashdummy-docs-usage-')));
  made.push(dir);
  return dir;
};

const skill = (name: string) =>
  `---\nname: ${name}\ndescription: Use when you need to ${name} the thing carefully.\n---\n\nBody.\n`;

const FILES: Record<string, string> = {
  'CLAUDE.md': '# Project\n\nSee [deploy](docs/deploy.md) and [old](docs/old.md).\n',
  'docs/deploy.md': '# Deploy\n',
  'docs/old.md': '# Old\n',
  '.claude/skills/ship/SKILL.md': skill('ship'),
  '.claude/skills/ship/notes.md': '# Notes\n',
  '.claude/skills/stale/SKILL.md': skill('stale'),
  '.claude/commands/tidy.md': '---\ndescription: Tidy up.\n---\n\nTidy.\n',
  '.claude/agents/reviewer.md':
    '---\nname: code-reviewer\ndescription: Reviews code.\n---\n\nReview.\n',
  '.cursor/rules/x.mdc': '---\ndescription: A cursor rule.\n---\nRule.\n',
  '.env': 'TOKEN=CANARY-env\n',
};

function repo(): string {
  const dir = temp();
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

interface Session {
  root: string;
  store: string;
  run(argv: string[], stdin?: string, day?: string): Promise<{ code: number; out: string }>;
  log(): string;
}

function session(root = repo()): Session {
  const store = temp();
  return {
    root,
    store,
    async run(argv, stdin = '', day = '2026-03-31') {
      let out = '';
      const code = await run(argv, {
        cwd: root,
        git: () => null,
        env: { CRASHDUMMY_DOCS_USAGE_DIR: store },
        now: () => new Date(`${day}T12:00:00Z`),
        stdin: () => stdin,
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
      });
      return { code, out };
    },
    log: () =>
      readdirSync(store)
        .map((f) => readFileSync(join(store, f), 'utf8'))
        .join(''),
  };
}

const read = (root: string, path: string) =>
  JSON.stringify({
    hook_event_name: 'PreToolUse',
    cwd: root,
    session_id: 'CANARY-session',
    transcript_path: '/CANARY/transcript.jsonl',
    tool_name: 'Read',
    tool_input: { file_path: join(root, path), limit: 'CANARY-extra' },
  });
const tool = (root: string, name: string, input: object) =>
  JSON.stringify({ hook_event_name: 'PreToolUse', cwd: root, tool_name: name, tool_input: input });
const typed = (root: string, command: string) =>
  JSON.stringify({
    hook_event_name: 'UserPromptExpansion',
    cwd: root,
    expansion_type: 'slash_command',
    command_name: command,
    command_args: 'CANARY-args',
    prompt: `/${command} CANARY-prompt`,
  });
const names = (log: string) =>
  log
    .trim()
    .split('\n')
    .map((l) => (JSON.parse(l) as { file: string }).file);

describe('record', () => {
  test('logs the path, date and tool of each kind of open, and nothing else', async () => {
    const s = session();
    for (const input of [
      read(s.root, 'docs/deploy.md'),
      tool(s.root, 'Skill', { skill: 'ship', args: 'CANARY-skill-args' }),
      tool(s.root, 'Agent', { subagent_type: 'code-reviewer', prompt: 'CANARY-agent' }),
      typed(s.root, 'tidy'),
      read(s.root, 'docs/deploy.md'),
    ]) {
      expect(await s.run(['record'], input)).toEqual({ code: 0, out: '' });
    }
    expect(names(s.log())).toEqual([
      'docs/deploy.md',
      '.claude/skills/ship/SKILL.md',
      '.claude/agents/reviewer.md',
      '.claude/commands/tidy.md',
    ]);
    expect(JSON.parse(s.log().split('\n')[0]!)).toEqual({
      v: 1,
      file: 'docs/deploy.md',
      date: '2026-03-31',
      harness: 'claude-code',
    });
    expect(s.log()).not.toContain('CANARY');
  });

  test.each([
    ['a file the audit does not know', (r: string) => read(r, '.env')],
    ['a path outside the repository', (r: string) => read(r, '../CANARY.md')],
    ['a file that loads by itself', (r: string) => read(r, 'CLAUDE.md')],
    ['another tool’s rule', (r: string) => read(r, '.cursor/rules/x.mdc')],
    ['a plugin skill', (r: string) => tool(r, 'Skill', { skill: 'plugin:ship' })],
    ['an unknown command', (r: string) => typed(r, 'CANARY-command')],
    ['a shell command', (r: string) => tool(r, 'Bash', { command: 'cat docs/deploy.md' })],
    ['input that is not JSON', () => '{"prompt": CANARY'],
  ])('ignores %s, silently', async (_, input) => {
    const s = session();
    expect(await s.run(['record'], input(s.root))).toEqual({ code: 0, out: '' });
    expect(readdirSync(s.store)).toEqual([]);
  });

  test('a link into the repository records the same file', async () => {
    const s = session();
    const link = join(temp(), 'link');
    symlinkSync(s.root, link);
    await s.run(['record'], read(link, 'docs/deploy.md'));
    expect(names(s.log())).toEqual(['docs/deploy.md']);
  });

  test('a skill read through the folder behind a link counts', async () => {
    const root = repo();
    mkdirSync(join(root, 'skills'));
    renameSync(join(root, '.claude/skills/ship'), join(root, 'skills/ship'));
    rmSync(join(root, '.claude/skills'), { recursive: true });
    symlinkSync('../skills', join(root, '.claude/skills'));
    const s = session(root);
    await s.run(['record'], read(root, 'skills/ship/notes.md'));
    expect(names(s.log())).toEqual(['.claude/skills/ship/notes.md']);
  });

  test('a linked subagent and a nested skill without a name are found', async () => {
    const root = repo();
    symlinkSync('reviewer.md', join(root, '.claude/agents/alias.md'));
    mkdirSync(join(root, 'apps/api/.claude/skills/seed'), { recursive: true });
    writeFileSync(
      join(root, 'apps/api/.claude/skills/seed/SKILL.md'),
      '---\ndescription: Seeds.\n---\nBody.\n',
    );
    const s = session(root);
    await s.run(['record'], tool(root, 'Agent', { subagent_type: 'code-reviewer' }));
    await s.run(['record'], tool(root, 'Skill', { skill: 'seed' }));
    expect(names(s.log())).toEqual([
      '.claude/agents/alias.md',
      'apps/api/.claude/skills/seed/SKILL.md',
    ]);
  });

  test('a read in a git worktree of the project counts, in the same log', async () => {
    const root = repo();
    const git = (...args: string[]) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'x');
    const tree = join(root, '.claude/worktrees/w');
    expect(git('worktree', 'add', '-q', tree).status).toBe(0);
    const s = session(root);
    await run(['record'], {
      cwd: root,
      env: { CRASHDUMMY_DOCS_USAGE_DIR: s.store, CLAUDE_PROJECT_DIR: root },
      stdin: () => read(tree, 'docs/deploy.md'),
      stdout: () => {},
      stderr: () => {},
    });
    expect(names(s.log())).toEqual(['docs/deploy.md']);
  });

  test('a subagent goes by its declared name, not its file name', async () => {
    const s = session();
    await s.run(['record'], tool(s.root, 'Agent', { subagent_type: 'reviewer' }));
    expect(readdirSync(s.store)).toEqual([]);
  });

  test('stays silent when stdin cannot be read', async () => {
    let out = '';
    const code = await run(['record'], {
      cwd: repo(),
      stdin: () => {
        throw new Error('CANARY');
      },
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
    });
    expect([code, out]).toEqual([0, '']);
  });

  test('refuses a log inside the repository', async () => {
    const root = repo();
    let out = '';
    const code = await run(['record'], {
      cwd: root,
      git: () => null,
      env: { CRASHDUMMY_DOCS_USAGE_DIR: join(root, 'logs') },
      stdin: () => read(root, 'docs/deploy.md'),
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
    });
    expect([code, out, existsSync(join(root, 'logs'))]).toEqual([0, '', false]);
  });

  test.skipIf(process.platform === 'win32')('the log is private to its owner', async () => {
    const s = session();
    await s.run(['record'], read(s.root, 'docs/deploy.md'));
    const [file] = readdirSync(s.store);
    expect(statSync(join(s.store, file!)).mode & 0o077).toBe(0);
  });
});

const line = (date: string, open: object) =>
  JSON.stringify({ v: 1, ...open, date, harness: 'claude-code' });

describe('import and the usage report', () => {
  const report = async (s: Session) =>
    JSON.parse((await s.run(['--usage', '--format', 'json'])).out) as DocsReport;

  test('import keeps known names only and never echoes a line', async () => {
    const s = session();
    const input = [
      line('2026-03-01', { skill: 'ship' }),
      line('2026-03-01', { file: 'docs/CANARY.md' }),
      line('2027-01-01', { file: 'docs/old.md' }),
      '{CANARY not json',
      line('2026-03-02', { file: 'docs/deploy.md', prompt: 'CANARY' }),
    ].join('\n');
    const { out } = await s.run(['import'], input);
    expect(out).toContain('Imported 2 of 5 lines (0 already recorded, 3 not a tracked');
    expect((await s.run(['import'], input)).out).toContain('Imported 0 of 5 lines (2 already');
    expect(out + s.log()).not.toContain('CANARY');
  });

  test('without --usage the report has no usage and ignores the log', async () => {
    const s = session();
    const before = (await s.run(['--format', 'json'])).out;
    await s.run(['import'], line('2026-03-01', { skill: 'ship' }));
    expect((await s.run(['--format', 'json'])).out).toBe(before);
    expect(JSON.parse(before)).not.toHaveProperty('usage');
  });

  test('nothing recorded: no score, and every trackable thing is listed', async () => {
    const { usage } = await report(session());
    expect(usage).toMatchObject({ since: null, days: 0, score: null, unusedTokens: null });
    expect(usage!.unopened).toEqual([
      '.claude/agents/reviewer.md',
      '.claude/commands/tidy.md',
      '.claude/skills/ship/SKILL.md',
      '.claude/skills/stale/SKILL.md',
      'docs/deploy.md',
      'docs/old.md',
    ]);
  });

  test('13 days of history gives no second score, 14 does', async () => {
    const short = session();
    await short.run(['import'], line('2026-03-19', { skill: 'ship' }));
    expect((await report(short)).usage).toMatchObject({ days: 13, score: null });

    const s = session();
    // A supporting file counts for its skill; an open before the window does not count.
    await s.run(
      ['import'],
      [
        line('2026-03-18', { file: '.claude/skills/ship/notes.md' }),
        line('2026-03-01', { file: 'docs/old.md' }),
        line('2026-03-02', { file: 'docs/deploy.md' }),
      ].join('\n'),
    );
    const { usage, score, totals } = await report(s);
    expect(usage).toMatchObject({ since: '2026-03-01', days: 31 });
    expect(usage!.opened).toEqual([
      { file: '.claude/skills/ship/SKILL.md', last: '2026-03-18' },
      { file: 'docs/deploy.md', last: '2026-03-02' },
    ]);
    expect(usage!.unopened).toContain('docs/old.md');
    expect(score).toBe(100);
    expect(totals.deadTokens).toBe(0);
    expect(usage!.unusedTokens).toBeGreaterThan(0);
    expect(usage!.score).toBeLessThan(100);
  });

  test('before anything is recorded, what is not recorded is already listed', async () => {
    const s = session();
    expect((await s.run(['--usage'])).out).toContain('not recorded       docs/old.md');
    expect((await s.run(['--usage', '--format', 'agent'])).out).toContain('docs/old.md');
  });

  test('stale lines too small to round to a token keep the second score at or below the first', async () => {
    const s = session();
    const gone = Array.from({ length: 40 }, (_, i) => `\`a/${i}.md\``).join('\n');
    writeFileSync(
      join(s.root, '.claude/skills/stale/SKILL.md'),
      `---\ndescription: |\n  ${gone.replaceAll('\n', '\n  ')}\n---\n`,
    );
    await s.run(['import'], line('2026-03-01', { skill: 'stale' }));
    const { usage, score } = await report(s);
    expect(usage!.score).toBeLessThanOrEqual(score!);
  });

  test('a subfolder report counts an open made through a link above it', async () => {
    const root = repo();
    mkdirSync(join(root, 'apps/web/.claude/skills/w'), { recursive: true });
    writeFileSync(join(root, 'apps/web/.claude/skills/w/SKILL.md'), skill('w'));
    symlinkSync('apps/web/.claude/skills/w', join(root, '.claude/skills/w'));
    const s = session(root);
    const git = (args: readonly string[]) =>
      args[0] === 'rev-parse' ? `${root}\n${root}/.git\n` : null;
    let out = '';
    const io = {
      cwd: root,
      git,
      env: { CRASHDUMMY_DOCS_USAGE_DIR: s.store },
      now: () => new Date('2026-03-31T12:00:00Z'),
      stdout: (t: string) => (out += t),
      stderr: () => {},
    };
    mkdirSync(join(root, '.git'));
    await run(['record'], { ...io, stdin: () => tool(root, 'Skill', { skill: 'w' }) });
    await run(['apps/web', '--usage', '--format', 'json'], io);
    expect((JSON.parse(out) as DocsReport).usage!.opened).toEqual([
      { file: '.claude/skills/w/SKILL.md', last: '2026-03-31' },
    ]);
  });

  test('pretty and agent say what is not recorded without advising deletion', async () => {
    const s = session();
    await s.run(['import'], line('2026-03-01', { skill: 'ship' }));
    const pretty = (await s.run(['--usage'])).out;
    expect(pretty).toContain('Usage: Claude Code on this machine');
    expect(pretty).toContain('do not delete on this alone');
    const agent = (await s.run(['--usage', '--format', 'agent'])).out;
    expect(agent).toContain('.claude/skills/stale/SKILL.md');
    expect(agent).not.toMatch(/Remove/);
  });
});

test('hooks prints settings that call record', async () => {
  const s = session();
  expect((await s.run(['hooks'])).out).toContain('crashdummy-docs record');
  expect(SETTINGS.hooks.PreToolUse[0]!.hooks[0]!.async).toBe(true);
  expect(readdirSync(s.store)).toEqual([]);
});

test('the history script prints only names and dates', () => {
  const real = repo();
  // Sessions started through a link are filed, and logged, under the link's path.
  const root = join(temp(), 'link');
  symlinkSync(real, root);
  const long = `_a${'b'.repeat(100)}`;
  const config = temp();
  const folder = (path: string) => join(config, 'projects', path.replace(/[^a-zA-Z0-9]/g, '-'));
  const at = (cwd: string, type: string, content: unknown) =>
    JSON.stringify({ type, cwd, timestamp: '2026-03-05T10:00:00Z', message: { content } });
  const use = (name: string, input: object) => ({ type: 'tool_use', name, input });
  mkdirSync(folder(root), { recursive: true });
  mkdirSync(folder(`${root}-2`), { recursive: true });
  writeFileSync(
    join(folder(root), 'a.jsonl'),
    [
      at(root, 'user', 'CANARY please read my secrets'),
      at(root, 'assistant', [
        { type: 'text', text: 'CANARY' },
        use('Read', { file_path: join(root, 'docs/deploy.md') }),
        use('Read', { file_path: join(root, '.env') }),
        use('Read', { file_path: join(root, '.claude/worktrees/w/docs/old.md') }),
        use('Read', { file_path: '/elsewhere/CANARY.md' }),
        use('Bash', { command: 'echo CANARY' }),
        use('Skill', { skill: 'ship', args: 'CANARY' }),
        use('Agent', { subagent_type: 'code-reviewer', prompt: 'CANARY' }),
        use('Agent', { subagent_type: long }),
      ]),
      at(root, 'user', '<command-name>/tidy</command-name><command-args>CANARY</command-args>'),
      at(root, 'user', 'pasted: <command-name>/CANARY</command-name>'),
      'CANARY not json',
    ].join('\n'),
  );
  writeFileSync(
    join(folder(`${root}-2`), 'b.jsonl'),
    at(`${root}-2`, 'assistant', [use('Skill', { skill: 'CANARY-sibling' })]),
  );
  const script = fileURLToPath(new URL('../scripts/claude-code-history.mjs', import.meta.url));
  const r = spawnSync('node', [script, root], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CONFIG_DIR: config },
  });
  expect(r.status).toBe(0);
  expect(r.stdout + r.stderr).not.toContain('CANARY');
  const date = '2026-03-05';
  expect(r.stdout.trim().split('\n').sort()).toEqual(
    [
      { agent: long },
      { agent: 'code-reviewer' },
      { file: 'docs/deploy.md' },
      { file: 'docs/old.md' },
      { skill: 'ship' },
      { skill: 'tidy' },
    ]
      .map((open) => line(date, open))
      .sort(),
  );
});
