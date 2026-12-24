import { rmSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { run } from '../src/main.js';
import { createTimer, noTimer } from '../src/timing.js';
import { materialize } from './helpers/fixtures.js';

describe('phase timer (CD-35)', () => {
  test('a nested phase is subtracted from its parent: phases add up to the run', () => {
    let clock = 0;
    const timer = createTimer(() => clock);
    timer.phase('check', () => {
      clock += 5;
      timer.phase('read', () => (clock += 3));
      timer.phase('read', () => (clock += 2));
      clock += 1;
    });
    expect(timer.phases()).toEqual({ check: { ms: 6, calls: 1 }, read: { ms: 5, calls: 2 } });
  });

  test('a phase that throws is still timed, and the error passes through', () => {
    let clock = 0;
    const timer = createTimer(() => clock);
    expect(() =>
      timer.phase('outer', () =>
        timer.phase('inner', () => {
          clock += 4;
          throw new Error('boom');
        }),
      ),
    ).toThrow('boom');
    expect(timer.phases()).toEqual({ outer: { ms: 0, calls: 1 }, inner: { ms: 4, calls: 1 } });
  });

  test('the no-op timer runs each phase and records nothing', () => {
    expect(noTimer.phase('x', () => 42)).toBe(42);
    expect(noTimer.phases()).toEqual({});
  });
});

describe('timing in the CLI (CD-35)', () => {
  async function exec(dir: string, timing: boolean) {
    let out = '';
    let err = '';
    const code = await run(['--format', 'json'], {
      cwd: dir,
      timing,
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
    });
    return { code, out, err };
  }

  test('one JSON line of phases on stderr; the report is byte-identical', async () => {
    const dir = materialize('stale');
    try {
      const off = await exec(dir, false);
      const on = await exec(dir, true);
      expect(off.err).toBe('');
      expect(on.code).toBe(0);
      expect(on.out).toBe(off.out);
      const lines = on.err.trim().split('\n');
      expect(lines).toHaveLength(1);
      const { timing } = JSON.parse(lines[0]!) as {
        timing: { totalMs: number; agentFiles: number; phases: Record<string, unknown> };
      };
      expect(timing.agentFiles).toBe((JSON.parse(off.out) as { files: unknown[] }).files.length);
      expect(Object.keys(timing.phases)).toEqual(
        expect.arrayContaining([
          'walk',
          'discovery',
          'stale/missing-path',
          'stale/missing-script',
          'duplicate/section',
          'stale/missing-symbol',
          'score',
          'format',
        ]),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
