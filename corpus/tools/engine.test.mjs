import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as core from '../../packages/core/src/index.js';
import {
  INTEGRITY_POLICY,
  caseFindings,
  corpusFindings,
  findingTests,
  readCase,
} from './engine.mjs';

// The imported file does not exist anywhere: a corpus case never has its source tree.
const BEFORE = `import { gone } from './no-such-source-file';
test('a', () => { expect(gone()).toBe(1); });
test('b', () => { expect(gone()).toBe(2); });
`;
const AFTER = `import { gone } from './no-such-source-file';
test('a', () => { expect(gone()).toBe(1); });
`;
const PATH = 'src/thing.test.ts';

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crashdummy-engine-'));
  mkdirSync(join(dir, 'c1'));
  writeFileSync(join(dir, 'c1', 'before.ts'), BEFORE);
  writeFileSync(join(dir, 'c1', 'after.ts'), AFTER);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('engine policy', () => {
  it('reports a removed test even though the imported source does not exist locally', () => {
    const findings = caseFindings(core, PATH, { before: BEFORE, after: AFTER });
    expect(findings.map((f) => f.ruleId)).toContain('integrity/test-removed');
  });

  it('is what the bare engine call would miss (the bug this module prevents)', () => {
    const bare = core
      .checkIntegrity([{ path: PATH, kind: 'modified', before: BEFORE, after: AFTER }], {
        cwd: INTEGRITY_POLICY.cwd,
      })
      .findings.map((f) => f.ruleId);
    expect(bare).not.toContain('integrity/test-removed');
  });

  it('reads a case from disk and runs the same policy over a whole corpus', () => {
    expect(readCase(dir, 'c1')).toEqual({ before: BEFORE, after: AFTER });
    const all = corpusFindings(core, { cases: [{ id: 'c1', path: PATH }] }, dir);
    expect(all.map((x) => [x.case, x.finding.ruleId])).toContainEqual([
      'c1',
      'integrity/test-removed',
    ]);
  });

  it('a case with no before file only gets oracle findings', () => {
    rmSync(join(dir, 'c1', 'before.ts'));
    expect(readCase(dir, 'c1').before).toBeUndefined();
    const ids = caseFindings(core, PATH, readCase(dir, 'c1')).map((f) => f.ruleId);
    expect(ids.some((r) => r.startsWith('integrity/'))).toBe(false);
  });

  it('findingTests prefers tests, then test, else nothing', () => {
    expect(findingTests({ tests: ['a'], test: 'b' })).toEqual(['a']);
    expect(findingTests({ test: 'b' })).toEqual(['b']);
    expect(findingTests({ tests: [] })).toEqual([]);
    expect(findingTests({})).toEqual([]);
  });

  it('an empty test id is a test, not a file-level finding', () => {
    expect(findingTests({ test: '' })).toEqual(['']);
    expect(findingTests({ tests: [''] })).toEqual(['']);
  });
});
