import { describe, expect, test } from 'vitest';
import { applyEdit, buildSession, offerFix } from './session';

describe('infer return type', () => {
  test('offers the type for a plain function', () => {
    const session = buildSession('fun f() = 1');
    expect(offerFix(session, 'f')).toContain('Int');
  });

  test('refuses when the written type would collide with a declared one', () => {
    const session = buildSession('fun g(z) = z');
    const action = offerFix(session, 'g');
    expect(action.disabled).toBe(true);
    expect(applyEdit(session, action)).toBeUndefined();
  });

  test('keeps the diagnostics clean', () => {
    const session = buildSession('fun h() = 2');
    expect(session.diagnostics).toEqual([]);
  });
});
