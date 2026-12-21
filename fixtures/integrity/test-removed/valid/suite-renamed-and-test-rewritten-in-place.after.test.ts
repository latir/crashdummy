import { describe, expect, test } from 'vitest';
import { buildOptions, frames } from './options';

describe('buildOptions (one option per frame)', () => {
  test('lists every take of a frame', () => {
    const options = buildOptions(frames());
    expect(options).toHaveLength(3);
  });

  test('falls back to the first picture when none is primary', () => {
    const options = buildOptions(frames({ primary: false }));
    expect(options[0].picture).toBe('first.png');
  });

  test('skips frames with no picture', () => {
    const options = buildOptions(frames({ empty: true }));
    expect(options).toEqual([]);
  });
});
