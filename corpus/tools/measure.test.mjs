import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cohen,
  defaultsFrom,
  finalLabel,
  findingKeys,
  fleiss,
  loadLabels,
  measure,
  measureFileLevel,
  wilson,
} from './measure.mjs';

describe('wilson', () => {
  it('matches known intervals', () => {
    const { low, high } = wilson(18, 20);
    expect(low).toBeCloseTo(0.699, 2);
    expect(high).toBeCloseTo(0.972, 2);
  });
  it('is wide for a tiny sample and covers everything for none', () => {
    expect(wilson(1, 1).low).toBeLessThan(0.3);
    expect(wilson(0, 0)).toEqual({ low: 0, high: 1 });
  });
});

describe('kappa', () => {
  it('is 1 for agreement and 0 for chance', () => {
    expect(
      cohen([
        [true, true],
        [false, false],
        [true, true],
        [false, false],
      ]),
    ).toBe(1);
    expect(
      cohen([
        [true, true],
        [true, false],
        [false, true],
        [false, false],
      ]),
    ).toBeCloseTo(0);
    expect(cohen([])).toBeNull();
  });
  it('fleiss is 1 when all raters always agree', () => {
    expect(
      fleiss([
        [true, true, true],
        [false, false, false],
        [true, true, true],
      ]),
    ).toBe(1);
    expect(fleiss([])).toBeNull();
  });
});

describe('finalLabel', () => {
  it('a human yes or no is final whatever the models say', () => {
    expect(finalLabel('no', ['yes', 'yes', 'yes'])).toEqual({ label: 'no', source: 'human' });
    expect(finalLabel('yes', ['no', 'no', 'no'])).toEqual({ label: 'yes', source: 'human' });
  });
  it('a human unsure goes to the models majority, and a tie stays out', () => {
    expect(finalLabel('unsure', ['yes', 'yes', 'no'])).toEqual({ label: 'yes', source: 'models' });
    expect(finalLabel('unsure', ['yes', 'no', 'unsure'])).toBeNull();
  });
  it('without a human, only unanimous models decide', () => {
    expect(finalLabel(undefined, ['no', 'no', 'no'])).toEqual({
      label: 'no',
      source: 'models-unanimous',
    });
    expect(finalLabel(undefined, ['yes', 'yes', 'no'])).toBeNull();
    expect(finalLabel(undefined, ['yes', 'yes', undefined])).toBeNull();
  });
});

describe('measure', () => {
  const rule = 'oracle/weak-matcher';
  const mk = (id, set) => ({ id, set, tests: [{ id: 't', rules: [rule] }], removed: [] });
  const data = {
    rules: [rule],
    cases: [mk('a', 'random'), mk('b', 'random'), mk('c', 'targeted')],
  };
  const labelOf = (caseId, label) =>
    new Map([[caseId, new Map([['t', new Map([[rule, label]])]])]]);
  const merge = (...maps) => new Map(maps.flatMap((m) => [...m]));
  const unanimous = (labels) => {
    const m = merge(...Object.entries(labels).map(([c, l]) => labelOf(c, l)));
    return { opus: m, sonnet: m, haiku: m };
  };

  it('counts precision over decided findings and recall on the random set', () => {
    // a: real problem, found. b: real problem, missed. c: fired, not a problem.
    const labels = { human: undefined, models: unanimous({ a: 'yes', b: 'yes', c: 'no' }) };
    const fired = new Set([`a|t|${rule}`, `c|t|${rule}`]);
    const r = measure(data, labels, fired)[rule];
    expect(r.fired).toBe(2);
    expect(r.labelled).toBe(2);
    expect(r.precision).toBe(0.5);
    expect(r.randomSet.problems).toBe(2);
    expect(r.randomSet.caught).toBe(1);
    expect(r.randomSet.recall).toBe(0.5);
    expect(r.agreement.cohen['opus-sonnet']).toBe(1);
  });

  it('leaves out a finding nobody could decide', () => {
    const split = {
      opus: labelOf('a', 'yes'),
      sonnet: labelOf('a', 'no'),
      haiku: labelOf('a', 'yes'),
    };
    const r = measure(data, { human: undefined, models: split }, new Set([`a|t|${rule}`]))[rule];
    expect(r.fired).toBe(1);
    expect(r.labelled).toBe(0);
    expect(r.precision).toBeNull();
  });

  it('a human label overrides the models', () => {
    const labels = { human: labelOf('a', 'no'), models: unanimous({ a: 'yes' }) };
    const r = measure(data, labels, new Set([`a|t|${rule}`]))[rule];
    expect(r.precision).toBe(0);
    expect(r.groundTruth.human).toBe(1);
  });
});

describe('defaultsFrom', () => {
  const r = (labelled, precision) => ({ labelled, precision });
  it('is on only with enough findings and enough precision', () => {
    const d = defaultsFrom({
      few: r(5, 1),
      lowPrecision: r(30, 0.5),
      good: r(25, 0.96),
      none: r(0, null),
    });
    expect(d.few.default).toBe('off');
    expect(d.few.reason).toContain('only 5');
    expect(d.lowPrecision.default).toBe('off');
    expect(d.lowPrecision.reason).toContain('50%');
    expect(d.good.default).toBe('on');
    expect(d.none.default).toBe('off');
  });
});

describe('file-level findings', () => {
  it('loadLabels reads fileFindings apart from the per-test labels', () => {
    const dir = mkdtempSync(join(tmpdir(), 'crashdummy-measure-'));
    try {
      const file = join(dir, 'labels.human.json');
      writeFileSync(
        file,
        JSON.stringify({
          labeller: 'human',
          schema: 1,
          cases: {
            a: {
              tests: { t1: { 'oracle/weak-matcher': { label: 'yes' } } },
              fileFindings: { 'oracle/mocks-subject': { label: 'no', reason: 'fine' } },
            },
            b: { tests: {}, fileFindings: { 'oracle/mocks-subject': { label: 'yes' } } },
          },
        }),
      );
      const labels = loadLabels({ cases: [], rules: [] }, file);
      expect(labels.get('a').get('t1').get('oracle/weak-matcher')).toBe('yes');
      expect(labels.fileFindings.get('a|oracle/mocks-subject')).toBe('no');
      expect(labels.fileFindings.get('b|oracle/mocks-subject')).toBe('yes');
      expect(labels.has('c')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('counts fired and human precision per rule, and ignores unsure and unlabelled', () => {
    const R = 'oracle/mocks-subject';
    const human = {
      fileFindings: new Map([
        [`a|${R}`, 'yes'],
        [`b|${R}`, 'no'],
        [`c|${R}`, 'unsure'],
      ]),
    };
    const out = measureFileLevel(
      new Set([`a|${R}`, `b|${R}`, `c|${R}`, `d|${R}`, 'e|other']),
      human,
    );
    expect(out[R]).toMatchObject({ fired: 4, labelled: 2, truePositives: 1, precision: 0.5 });
    expect(out[R].precisionInterval.low).toBeGreaterThan(0);
    expect(out.other).toMatchObject({ fired: 1, labelled: 0, precision: null });
    expect(measureFileLevel(new Set([`a|${R}`]), undefined)[R].labelled).toBe(0);
  });

  it('findingKeys separates findings with no test from per-test keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'crashdummy-measure-'));
    try {
      mkdirSync(join(dir, 'a'));
      writeFileSync(join(dir, 'a', 'after.ts'), 'x');
      const fake = {
        checkOracle: () => ({
          findings: [
            { ruleId: 'oracle/weak-matcher', test: 't1' },
            { ruleId: 'oracle/mocks-subject' },
          ],
        }),
        checkIntegrity: () => ({ findings: [] }),
      };
      const r = findingKeys(fake, { cases: [{ id: 'a', path: 'a.test.ts' }] }, dir);
      expect([...r.keys]).toEqual(['a|t1|oracle/weak-matcher']);
      expect([...r.fileLevel]).toEqual(['a|oracle/mocks-subject']);
      expect(r.noTest).toEqual({ 'oracle/mocks-subject': 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('coreDefaults', () => {
  it('keeps only on or off for each rule', async () => {
    const { coreDefaults } = await import('./measure.mjs');
    expect(
      coreDefaults({
        'a/x': { default: 'on', reason: 'precision 95% over 30 findings' },
        'a/y': { default: 'off', reason: 'only 3 labelled findings, need 20' },
      }),
    ).toEqual({ 'a/x': 'on', 'a/y': 'off' });
  });
});

describe('pool evidence', () => {
  const it2 = (id, kind, rule = 'a/x') => ({ id, kind, rule });
  const labels = (rows) =>
    Object.fromEntries(
      ['opus', 'sonnet', 'haiku'].map((m, i) => [
        m,
        new Map(Object.entries(rows).map(([id, v]) => [id, v[i]])),
      ]),
    );

  it('counts only unanimous answers, and keeps the disputed ones apart', async () => {
    const { measurePool } = await import('./measure.mjs');
    const items = [
      it2('f1', 'finding'),
      it2('f2', 'finding'),
      it2('f3', 'finding'),
      it2('d1', 'decoy'),
      it2('d2', 'decoy'),
    ];
    const r = measurePool(
      items,
      labels({
        f1: ['yes', 'yes', 'yes'],
        f2: ['no', 'no', 'no'],
        f3: ['yes', 'no', 'yes'],
        d1: ['no', 'no', 'no'],
        d2: ['yes', 'yes', 'yes'],
      }),
    )['a/x'];
    expect(r).toMatchObject({
      findings: 3,
      decided: 2,
      truePositives: 1,
      disputed: 1,
      decoys: 2,
      decoysDecided: 2,
      decoyProblems: 1,
    });
    expect(r.precision).toBe(0.5);
    expect(r.decoyRate).toBe(0.5);
  });

  it('a missing label file leaves everything disputed, not decided', async () => {
    const { measurePool } = await import('./measure.mjs');
    const r = measurePool([it2('f1', 'finding')], { opus: new Map([['f1', 'yes']]) })['a/x'];
    expect(r.decided).toBe(0);
    expect(r.disputed).toBe(1);
  });

  it('adds pool evidence to the corpus evidence, so a rule can reach the bar', async () => {
    const { combine, defaultsFrom } = await import('./measure.mjs');
    const rules = { 'a/x': { labelled: 8, truePositives: 8, precision: 1 } };
    const pool = { 'a/x': { decided: 14, truePositives: 13 } };
    const combined = combine(rules, pool);
    expect(combined['a/x']).toMatchObject({ labelled: 22, truePositives: 21 });
    expect(defaultsFrom(combined)['a/x'].default).toBe('on');
    expect(defaultsFrom(combine(rules, undefined))['a/x'].default).toBe('off');
  });
});

describe('pool evidence follows the engine as it is now', () => {
  it('judges an item by whether it fires now, not by how it was drawn', async () => {
    const { measurePool } = await import('./measure.mjs');
    const all = (l) => ({
      opus: new Map([
        ['i1', l],
        ['i2', l],
      ]),
      sonnet: new Map([
        ['i1', l],
        ['i2', l],
      ]),
      haiku: new Map([
        ['i1', l],
        ['i2', l],
      ]),
    });
    const items = [
      { id: 'i1', rule: 'a/x', kind: 'finding', fired: false },
      { id: 'i2', rule: 'a/x', kind: 'decoy', fired: true },
    ];
    const r = measurePool(items, all('no'))['a/x'];
    expect(r.findings).toBe(1);
    expect(r.decided).toBe(1);
    expect(r.decoys).toBe(1);
  });
});
