import { describe, expect, it } from 'vitest';
import { ORDER, REQUIRED, buildQueue, fileKey, itemId, loadReasons } from './review-queue.mjs';

const W = 'oracle/weak-matcher';
const M = 'integrity/matcher-weakened';
const mk = (id, rules) => ({
  id,
  set: 'random',
  tests: [{ id: `${id}-t`, title: `${id} title`, rules }],
  removed: [],
});
const labelMap = (entries) => {
  const out = new Map();
  for (const [c, t, r, l] of entries) {
    if (!out.has(c)) out.set(c, new Map());
    if (!out.get(c).has(t)) out.get(c).set(t, new Map());
    out.get(c).get(t).set(r, l);
  }
  return out;
};
const all = (entries) => ({
  opus: labelMap(entries),
  sonnet: labelMap(entries),
  haiku: labelMap(entries),
});
const split = (c, r, labels) => ({
  opus: labelMap([[c, `${c}-t`, r, labels[0]]]),
  sonnet: labelMap([[c, `${c}-t`, r, labels[1]]]),
  haiku: labelMap([[c, `${c}-t`, r, labels[2]]]),
});
const key = (c, r) => `${c}|${c}-t|${r}`;

describe('buildQueue', () => {
  it('takes every integrity finding, whatever the models said', () => {
    const data = { cases: [mk('a', [M])] };
    const q = buildQueue({
      data,
      fired: new Map([[key('a', M), 'got weaker']]),
      round1: all([['a', 'a-t', M, 'no']]),
      round2: all([['a', 'a-t', M, 'no']]),
    });
    expect(q).toHaveLength(1);
    expect(q[0].why).toContain('integrity');
    expect(q[0].required).toBe(true);
    expect(q[0].engine).toBe('got weaker');
  });

  it('queues every file-level finding with test null, ranked after integrity, no model votes', () => {
    const data = { cases: [mk('a', [M]), mk('b', [W])] };
    const q = buildQueue({
      data,
      fired: new Map([[key('a', M), 'got weaker']]),
      fileLevel: [
        { case: 'b', rule: 'oracle/mocks-subject', message: 'mocks the module it tests' },
        { case: 'a', rule: 'integrity/file-moved', message: 'file diagnostic' },
      ],
      round1: all([]),
      round2: all([]),
    });
    expect(ORDER.indexOf('file-level')).toBe(ORDER.indexOf('integrity') + 1);
    expect(REQUIRED).toContain('file-level');
    expect(q.map((i) => i.why[0])).toEqual(['integrity', 'file-level', 'file-level']);
    const f = q.find((i) => i.case === 'b');
    expect(f).toMatchObject({
      test: null,
      rule: 'oracle/mocks-subject',
      why: ['file-level'],
      required: true,
      engine: 'mocks the module it tests',
      votes: {},
      reasons: {},
      id: itemId(fileKey('b', 'oracle/mocks-subject')),
    });
    expect(new Set(q.map((i) => i.id)).size).toBe(q.length);
  });

  it('puts a split oracle finding in contested and a unanimous no in disputed', () => {
    const data = { cases: [mk('a', [W]), mk('b', [W])] };
    const q = buildQueue({
      data,
      fired: new Map([
        [key('a', W), 'x'],
        [key('b', W), 'y'],
      ]),
      round1: { opus: labelMap([]), sonnet: labelMap([]), haiku: labelMap([]) },
      round2: {
        opus: labelMap([
          ['a', 'a-t', W, 'yes'],
          ['b', 'b-t', W, 'no'],
        ]),
        sonnet: labelMap([
          ['a', 'a-t', W, 'no'],
          ['b', 'b-t', W, 'no'],
        ]),
        haiku: labelMap([
          ['a', 'a-t', W, 'no'],
          ['b', 'b-t', W, 'no'],
        ]),
      },
    });
    expect(q.find((i) => i.case === 'a').why).toEqual(['contested']);
    expect(q.find((i) => i.case === 'b').why).toEqual(['disputed']);
  });

  it('flags a problem a model saw that the engine missed, and a majority that flipped', () => {
    const data = { cases: [mk('a', [W]), mk('b', [W])] };
    const q = buildQueue({
      data,
      fired: new Map(),
      round1: all([
        ['a', 'a-t', W, 'no'],
        ['b', 'b-t', W, 'yes'],
      ]),
      round2: {
        opus: labelMap([
          ['a', 'a-t', W, 'yes'],
          ['b', 'b-t', W, 'no'],
        ]),
        sonnet: labelMap([
          ['a', 'a-t', W, 'no'],
          ['b', 'b-t', W, 'no'],
        ]),
        haiku: labelMap([
          ['a', 'a-t', W, 'no'],
          ['b', 'b-t', W, 'no'],
        ]),
      },
    });
    expect(q.find((i) => i.case === 'a').why).toEqual(['missed']);
    expect(q.find((i) => i.case === 'b').why).toEqual(['flipped']);
  });

  it('samples audits with a seed, caps them, and keeps them out of the required part', () => {
    const cases = Array.from({ length: 60 }, (_, i) => mk(`c${i}`, [W]));
    const clear = all(cases.map((c) => [c.id, `${c.id}-t`, W, 'no']));
    const args = { data: { cases }, fired: new Map(), round1: clear, round2: clear };
    const q = buildQueue(args);
    expect(q.filter((i) => i.why.includes('audit-clear'))).toHaveLength(20);
    expect(q.every((i) => !i.required)).toBe(true);
    expect(buildQueue(args).map((i) => i.id)).toEqual(q.map((i) => i.id));
    expect(buildQueue({ ...args, seed: 'other' }).map((i) => i.id)).not.toEqual(q.map((i) => i.id));
  });

  it('orders required items before audits and gives each item a stable id', () => {
    const cases = [mk('a', [M]), ...Array.from({ length: 30 }, (_, i) => mk(`c${i}`, [W]))];
    const clear = all(cases.slice(1).map((c) => [c.id, `${c.id}-t`, W, 'no']));
    const q = buildQueue({
      data: { cases },
      fired: new Map([[key('a', M), 'x']]),
      round1: clear,
      round2: clear,
    });
    expect(q[0].case).toBe('a');
    expect(q[0].id).toBe(itemId(key('a', M)));
    expect(q[0].id).toHaveLength(10);
  });

  it('attaches the one-line reasons models gave', () => {
    const data = { cases: [mk('a', [W])] };
    const reasons = {
      opus: new Map([[key('a', W), 'only checks it exists']]),
      sonnet: new Map(),
      haiku: new Map(),
    };
    const q = buildQueue({
      data,
      fired: new Map(),
      round1: all([]),
      round2: split('a', W, ['yes', 'no', 'no']),
      reasons,
    });
    expect(q[0].reasons).toEqual({ opus: 'only checks it exists' });
  });
});

describe('loadReasons', () => {
  it('returns nothing for a missing file', () => {
    expect(loadReasons('/nope/missing.json').size).toBe(0);
  });
});

describe('buildQueue in disagreements mode', () => {
  const W = 'oracle/weak-matcher';
  const M = 'integrity/matcher-weakened';
  const mk = (id, rules) => ({
    id,
    set: 'random',
    tests: [{ id: `${id}-t`, title: `${id} title`, rules }],
    removed: [],
  });
  const lm = (entries) => {
    const out = new Map();
    for (const [c, t, r, l] of entries) {
      if (!out.has(c)) out.set(c, new Map());
      if (!out.get(c).has(t)) out.get(c).set(t, new Map());
      out.get(c).get(t).set(r, l);
    }
    return out;
  };
  const same = (c, r, l) => ({
    opus: lm([[c, `${c}-t`, r, l]]),
    sonnet: lm([[c, `${c}-t`, r, l]]),
    haiku: lm([[c, `${c}-t`, r, l]]),
  });
  const merge = (...sets) =>
    Object.fromEntries(
      ['opus', 'sonnet', 'haiku'].map((m) => [m, lm(sets.flatMap((s) => entriesOf(s[m])))]),
    );
  const entriesOf = (map) =>
    [...map].flatMap(([c, ts]) =>
      [...ts].flatMap(([t, rs]) => [...rs].map(([r, l]) => [c, t, r, l])),
    );
  const key = (c, r) => `${c}|${c}-t|${r}`;

  it('takes only what the models did not settle, and leaves unanimous answers alone', () => {
    const data = { cases: [mk('split', [W]), mk('agreed', [W]), mk('flip', [W])] };
    const round2 = {
      opus: lm([
        ['split', 'split-t', W, 'yes'],
        ['agreed', 'agreed-t', W, 'no'],
        ['flip', 'flip-t', W, 'no'],
      ]),
      sonnet: lm([
        ['split', 'split-t', W, 'no'],
        ['agreed', 'agreed-t', W, 'no'],
        ['flip', 'flip-t', W, 'no'],
      ]),
      haiku: lm([
        ['split', 'split-t', W, 'no'],
        ['agreed', 'agreed-t', W, 'no'],
        ['flip', 'flip-t', W, 'no'],
      ]),
    };
    const round1 = merge(same('split', W, 'no'), same('agreed', W, 'no'), same('flip', W, 'yes'));
    const q = buildQueue({ data, fired: new Map(), round1, round2, mode: 'disagreements' });
    expect(q.map((i) => [i.case, i.why])).toEqual([
      ['split', ['disagreement']],
      ['flip', ['flipped']],
    ]);
    expect(q.every((i) => i.required)).toBe(true);
  });

  it('adds a seeded spot check of findings the models all call fine, integrity and oracle apart', () => {
    const cases = [
      ...Array.from({ length: 12 }, (_, i) => mk(`i${i}`, [M])),
      ...Array.from({ length: 12 }, (_, i) => mk(`o${i}`, [W])),
    ];
    const data = { cases };
    const no = merge(...cases.map((c) => same(c.id, c.tests[0].rules[0], 'no')));
    const fired = new Map(cases.map((c) => [key(c.id, c.tests[0].rules[0]), 'x']));
    const args = { data, fired, round1: no, round2: no, mode: 'disagreements' };
    const q = buildQueue(args);
    expect(q.filter((i) => i.rule === M)).toHaveLength(8);
    expect(q.filter((i) => i.rule === W)).toHaveLength(4);
    expect(q.every((i) => i.why[0] === 'calibration')).toBe(true);
    expect(buildQueue(args).map((i) => i.id)).toEqual(q.map((i) => i.id));
  });

  it('still lists file-level findings', () => {
    const data = { cases: [mk('a', [W])] };
    const none = same('a', W, 'no');
    const q = buildQueue({
      data,
      fired: new Map(),
      fileLevel: [{ case: 'a', rule: 'oracle/mocks-subject', message: 'm' }],
      round1: none,
      round2: none,
      mode: 'disagreements',
    });
    expect(q.map((i) => i.why)).toEqual([['file-level']]);
  });
});

describe('disagreements mode ignores no-against-unsure', () => {
  it('needs a model to have said yes', () => {
    const W = 'oracle/weak-matcher';
    const data = {
      cases: [
        { id: 'a', set: 'random', tests: [{ id: 'a-t', title: 't', rules: [W] }], removed: [] },
      ],
    };
    const mapOf = (l) => new Map([['a', new Map([['a-t', new Map([[W, l]])]])]]);
    const round2 = { opus: mapOf('unsure'), sonnet: mapOf('no'), haiku: mapOf('no') };
    const round1 = { opus: mapOf('no'), sonnet: mapOf('no'), haiku: mapOf('no') };
    expect(buildQueue({ data, fired: new Map(), round1, round2, mode: 'disagreements' })).toEqual(
      [],
    );
  });
});
