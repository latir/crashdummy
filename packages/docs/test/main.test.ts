import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { highTokens } from '../src/tokens.js';
import { run } from '../src/main.js';
import { emptyReport, type DocsReport } from '../src/report.js';
import { materialize } from './helpers/fixtures.js';

let empty: string;
beforeAll(() => {
  empty = mkdtempSync(join(tmpdir(), 'crashdummy-docs-empty-'));
});
afterAll(() => rmSync(empty, { recursive: true, force: true }));

async function exec(argv: string[], cwd = empty) {
  let out = '';
  let err = '';
  const code = await run(argv, {
    cwd,
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
  });
  return { code, out, err };
}

describe('empty folder', () => {
  test('json is the empty report, versioned and stable', async () => {
    const { code, out } = await exec(['--format', 'json']);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual(emptyReport('.'));
    expect(JSON.parse(out)).toMatchObject({ version: 1, score: null, files: [], findings: [] });
    // same input, same bytes: json output has to diff cleanly
    expect((await exec(['--format', 'json'])).out).toBe(out);
  });

  test('pretty says nothing was found and the score is unknown, not 0', async () => {
    const { code, out } = await exec([]);
    expect(code).toBe(0);
    expect(out).toContain('no agent-facing files found');
    expect(out).toContain('score          n/a');
  });

  test('agent is one plain line', async () => {
    const { code, out } = await exec(['--format', 'agent']);
    expect(code).toBe(0);
    expect(out.trim().split('\n')).toHaveLength(1);
    expect(out.includes('\u001b')).toBe(false);
  });

  test('path is an argument and defaults to the current directory', async () => {
    const parent = join(empty, '..');
    const { code, out } = await exec([empty.split('/').pop()!, '--format', 'json'], parent);
    expect(code).toBe(0);
    expect(JSON.parse(out).root).toBe(empty.split('/').pop());
  });
});

describe('usage errors exit 3', () => {
  test('unknown format', async () => {
    const { code, err } = await exec(['--format', 'sarif']);
    expect(code).toBe(3);
    expect(err).toContain('unknown format "sarif"');
  });

  test('missing path', async () => {
    const { code, err } = await exec(['nope']);
    expect(code).toBe(3);
    expect(err).toContain('not a directory: nope');
  });

  test('unknown flag', async () => {
    expect((await exec(['--wat'])).code).toBe(3);
  });
});

test('--help and --version exit 0', async () => {
  const help = await exec(['--help']);
  expect(help.code).toBe(0);
  expect(help.out).toContain('never edits or deletes');
  const v = await exec(['--version']);
  expect(v.code).toBe(0);
  expect(v.out.trim()).toMatch(/^\d+\.\d+\.\d+/);
});

describe('a repo with agent files', () => {
  test('every format reports the discovered files and the new totals', async () => {
    const dir = materialize('mixed-harness');
    const json = JSON.parse((await exec(['--format', 'json'], dir)).out) as DocsReport;
    expect(json.files).toHaveLength(8);
    expect(json.score).toBe(100);
    const { alwaysLoadedTokens, conditionalTokens, onDemandTokens, deadTokens } = json.totals;
    expect(alwaysLoadedTokens).toBeGreaterThan(0);
    expect(conditionalTokens).toBeGreaterThan(0);
    expect(onDemandTokens).toBeGreaterThan(0);
    expect(deadTokens).toBe(0);

    const pretty = (await exec([], dir)).out;
    expect(pretty).toContain('8 agent-facing files');
    expect(pretty).toContain(
      `always loaded  ~${alwaysLoadedTokens}-${highTokens(alwaysLoadedTokens)} tokens`,
    );
    expect(pretty).toContain(
      `conditional    ~${conditionalTokens}-${highTokens(conditionalTokens)} tokens`,
    );
    expect(pretty).toContain(
      `on demand      ~${onDemandTokens}-${highTokens(onDemandTokens)} tokens`,
    );
    expect(pretty).toContain('dead           ~0 tokens');

    const agent = (await exec(['--format', 'agent'], dir)).out;
    expect(agent.trim().split('\n')).toHaveLength(1);
    expect(agent).toContain(
      `~${alwaysLoadedTokens}-${highTokens(alwaysLoadedTokens)} always-loaded tokens`,
    );
    expect(agent).toContain(`~${conditionalTokens}-${highTokens(conditionalTokens)} conditional`);
  });
});
