import { describe, expect, test } from 'vitest';
import { parseConfig } from '../src/config.js';
import { ConfigError } from '../src/errors.js';
import { integrityRules } from '../src/rules/integrity/index.js';
import { oracleRules } from '../src/rules/oracle/index.js';
import { offRules, ruleDefaults } from '../src/rules/defaults.js';
import { explainRule } from '../src/report/explain.js';
import { score } from '../src/score/index.js';
import type { ChangedFile } from '../src/types.js';

describe('offRules', () => {
  const defaults = { 'a/measured': 'on', 'a/unmeasured': 'off' } as const;

  test('a rule that ships off is off, and a rule that ships on is on', () => {
    expect([...offRules(undefined, defaults)]).toEqual(['a/unmeasured']);
  });

  test('the config can turn an off rule on', () => {
    expect([...offRules({ 'a/unmeasured': 'on' }, defaults)]).toEqual([]);
  });

  test('the config can turn an on rule off', () => {
    expect([...offRules({ 'a/measured': 'off' }, defaults)].sort()).toEqual([
      'a/measured',
      'a/unmeasured',
    ]);
  });

  test('a rule that is not listed is on, and a penalty setting does not change that', () => {
    expect([...offRules({ 'b/other': { penalty: 3 } }, defaults)]).toEqual(['a/unmeasured']);
  });
});

describe('the shipped defaults', () => {
  test('every rule is listed, so a new rule cannot ship unmeasured by accident', () => {
    const ids = [...oracleRules, ...integrityRules].map((r) => r.id).sort();
    expect(Object.keys(ruleDefaults).sort()).toEqual(expect.arrayContaining(ids));
    for (const id of ids) expect(['on', 'off'], id).toContain(ruleDefaults[id]);
  });

  test('every listed rule is a real rule', () => {
    const ids = new Set([...oracleRules, ...integrityRules].map((r) => r.id));
    for (const id of Object.keys(ruleDefaults)) expect(ids.has(id), id).toBe(true);
  });
});

describe('config "on"', () => {
  test('is accepted, and anything else still names the key', () => {
    expect(parseConfig({ rules: { 'oracle/weak-matcher': 'on' } }).rules).toEqual({
      'oracle/weak-matcher': 'on',
    });
    expect(() => parseConfig({ rules: { 'oracle/weak-matcher': 'yes' } })).toThrow(ConfigError);
    expect(() => parseConfig({ rules: { 'oracle/weak-matcher': 'yes' } })).toThrow(/"on", "off"/);
  });
});

describe('score with defaults', () => {
  const file: ChangedFile = {
    path: 'a.test.ts',
    kind: 'added',
    after: `import { test } from 'vitest';\ntest('x', () => { f(); });\n`,
  };
  const ruleIds = async (opts: Parameters<typeof score>[1]) =>
    (await score([file], opts)).files.flatMap((f) => f.findings.map((x) => x.ruleId));

  test('a rule that ships off reports nothing', async () => {
    expect(await ruleIds({ defaults: { 'oracle/no-assertion': 'off' } })).not.toContain(
      'oracle/no-assertion',
    );
  });

  test('the config turns it on', async () => {
    expect(
      await ruleIds({
        defaults: { 'oracle/no-assertion': 'off' },
        rules: { 'oracle/no-assertion': 'on' },
      }),
    ).toContain('oracle/no-assertion');
  });

  test('a rule that ships on reports', async () => {
    expect(await ruleIds({ defaults: { 'oracle/no-assertion': 'on' } })).toContain(
      'oracle/no-assertion',
    );
  });

  test('an integrity rule that ships off is dropped too', async () => {
    const change: ChangedFile = {
      path: 'a.test.ts',
      kind: 'modified',
      before: `import { test, expect } from 'vitest';\ntest('x', () => { expect(1).toBe(1); });\n`,
      after: `import { test, expect } from 'vitest';\ntest.skip('x', () => { expect(1).toBe(1); });\n`,
    };
    const ids = async (defaults: Record<string, 'on' | 'off'>) =>
      (await score([change], { defaults })).files.flatMap((f) => f.findings.map((x) => x.ruleId));
    expect(await ids({ 'integrity/modifier-added': 'on' })).toContain('integrity/modifier-added');
    expect(await ids({ 'integrity/modifier-added': 'off' })).not.toContain(
      'integrity/modifier-added',
    );
  });
});

describe('explain', () => {
  test('says when a rule ships off and how to turn it on', () => {
    const text = explainRule('oracle/no-assertion') ?? '';
    if (ruleDefaults['oracle/no-assertion'] === 'off') {
      expect(text).toContain('Off by default');
      expect(text).toContain('"oracle/no-assertion": "on"');
    } else {
      expect(text).not.toContain('Off by default');
    }
  });
});
