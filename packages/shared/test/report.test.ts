import { describe, expect, test } from 'vitest';
import { REPORT_FORMATS, painter, stableJson, useColor } from '../src/index.js';

describe('useColor', () => {
  test('colour only on a TTY without NO_COLOR', () => {
    expect(useColor({ isTTY: true }, {})).toBe(true);
    expect(useColor({ isTTY: false }, {})).toBe(false);
    expect(useColor({}, {})).toBe(false);
    expect(useColor({ isTTY: true }, { NO_COLOR: '1' })).toBe(false);
  });

  test('an empty NO_COLOR does not turn colour off (no-color.org)', () => {
    expect(useColor({ isTTY: true }, { NO_COLOR: '' })).toBe(true);
  });
});

describe('painter', () => {
  test('wraps text in ANSI codes when colour is on', () => {
    const c = painter(true);
    expect(c.red('x')).toBe('\u001b[31mx\u001b[39m');
    expect(c.bold('x')).toBe('\u001b[1mx\u001b[22m');
  });

  test('returns text unchanged when colour is off', () => {
    const c = painter(false);
    for (const style of [c.bold, c.dim, c.red, c.yellow, c.green]) expect(style('x')).toBe('x');
  });
});

test('stableJson keeps key order and a two-space indent', () => {
  expect(stableJson({ b: 1, a: [2] })).toBe('{\n  "b": 1,\n  "a": [\n    2\n  ]\n}');
});

test('the formats both CLIs accept', () => {
  expect(REPORT_FORMATS).toEqual(['pretty', 'agent', 'json']);
});
