import { describe, expect, test } from 'vitest';
import {
  AGENT_MAX_LINES,
  REPORT_FORMATS,
  capLines,
  painter,
  stableJson,
  useColor,
} from '../src/index.js';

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

describe('stableJson', () => {
  test('keeps key order and a two-space indent', () => {
    expect(stableJson({ b: 1, a: [2] })).toBe('{\n  "b": 1,\n  "a": [\n    2\n  ]\n}');
  });

  test('throws when the value has no JSON form, instead of returning undefined', () => {
    for (const value of [undefined, () => 1, Symbol('x'), { toJSON: () => undefined }]) {
      expect(() => stableJson(value)).toThrow(TypeError);
    }
  });
});

describe('capLines', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
  const more = (hidden: number) => `${hidden} more`;

  test('leaves a report within the cap unchanged', () => {
    expect(capLines(lines(AGENT_MAX_LINES), more)).toEqual(lines(AGENT_MAX_LINES));
  });

  test('cuts a long report to the cap, ending with what was hidden', () => {
    const out = capLines(lines(30), more);
    expect(out).toHaveLength(AGENT_MAX_LINES);
    expect(out[AGENT_MAX_LINES - 2]).toBe('line 24');
    expect(out.at(-1)).toBe('6 more');
  });

  test('takes a smaller cap', () => {
    expect(capLines(lines(5), more, 3)).toEqual(['line 1', 'line 2', '3 more']);
  });

  test('a cap of one keeps only the summary line', () => {
    expect(capLines(lines(5), more, 1)).toEqual(['5 more']);
  });

  test('rejects a cap that is not a positive integer', () => {
    for (const max of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => capLines(lines(5), more, max), String(max)).toThrow(RangeError);
    }
    // even when the input already fits
    expect(() => capLines([], more, 0)).toThrow(RangeError);
  });
});

test('the formats both CLIs accept', () => {
  expect(REPORT_FORMATS).toEqual(['pretty', 'agent', 'json']);
});
