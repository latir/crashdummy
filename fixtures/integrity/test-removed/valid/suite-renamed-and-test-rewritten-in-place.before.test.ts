import { describe, expect, test } from 'vitest';
import { buildOptions, frames } from './options';

describe('buildOptions', () => {
  test('lists every take of a frame', () => {
    const options = buildOptions(frames());
    expect(options).toHaveLength(3);
  });

  test('uses the frame name when there is a single take', () => {
    const options = buildOptions(frames({ takes: 1 }));
    expect(options[0].label).toBe('Frame 1');
  });

  test('skips frames with no picture', () => {
    const options = buildOptions(frames({ empty: true }));
    expect(options).toEqual([]);
  });
});
