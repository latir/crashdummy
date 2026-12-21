import { describe, expect, it } from 'vitest';
import { formatItem, validatePoolLabels } from './pool-labels.mjs';

const item = (over = {}) => ({
  id: 'p1',
  rule: 'oracle/weak-matcher',
  repo: 'o/r',
  path: 'a.test.ts',
  framework: 'vitest',
  side: 'after',
  test: {
    title: 't',
    line: 10,
    endLine: 11,
    source: "it('t', () => {\n});",
    context: {
      helpers: [{ name: 'h', source: 'function h() {}' }],
      imports: [{ name: 'x', from: './x.js' }],
    },
  },
  file: 'whole file',
  ...over,
});

describe('formatItem', () => {
  it('shows the rule, numbered test lines, helpers and imports', () => {
    const text = formatItem(item(), 3);
    expect(text).toContain('ITEM 3  id p1');
    expect(text).toContain('RULE oracle/weak-matcher');
    expect(text).toContain('   10  it(');
    expect(text).toContain('HELPER in this file: h');
    expect(text).toContain('x from ./x.js');
    expect(text).not.toContain('WHOLE FILE');
    expect(formatItem(item(), 3, { file: true })).toContain('WHOLE FILE');
  });

  it('shows the diff for an integrity item, and says when a test was removed', () => {
    const text = formatItem(
      item({ rule: 'integrity/test-removed', side: 'before', hunks: '@@ -1 +1 @@\n-a\n+b' }),
      1,
    );
    expect(text).toContain('CHANGE around this test');
    expect(text).toContain('-a');
    expect(text).toContain('not in the new one');
  });

  it('never prints whether the item is a finding or a decoy', () => {
    expect(formatItem({ ...item(), kind: 'finding', message: 'secret' }, 1)).not.toMatch(
      /finding|decoy|secret/i,
    );
  });
});

describe('validatePoolLabels', () => {
  const items = [item({ id: 'a' }), item({ id: 'b' })];
  it('accepts a complete file and counts what is left', () => {
    const r = validatePoolLabels(items, { labeller: 'x', items: { a: { label: 'no' } } });
    expect(r.errors).toEqual([]);
    expect(r.missing).toEqual(['b']);
    expect(r.labelled).toBe(1);
  });
  it('wants a reason for yes and unsure, a known label and a known item', () => {
    const r = validatePoolLabels(items, {
      labeller: 'x',
      items: { a: { label: 'yes' }, b: { label: 'maybe' }, z: { label: 'no' } },
    });
    expect(r.errors.join('\n')).toContain('a: yes needs a reason');
    expect(r.errors.join('\n')).toContain('b: label must be');
    expect(r.errors.join('\n')).toContain('unknown item z');
  });
});
