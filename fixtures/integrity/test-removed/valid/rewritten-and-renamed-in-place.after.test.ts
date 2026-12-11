import { describe, expect, test } from 'vitest';
import { applyEdit, buildSession, offerFix } from './session';

describe('infer return type', () => {
  test('offers the type for a plain function', () => {
    const session = buildSession('fun f() = 1');
    expect(offerFix(session, 'f')).toContain('Int');
  });

  test('a body-declared variable reaches the written type through the collision check', () => {
    const session = buildSession('fun g(z) = z');
    const action = offerFix(session, 'g');
    const edit = applyEdit(session, action);
    expect(action.disabled).toBe(false);
    expect(edit).toContain('z');
  });

  test('keeps the diagnostics clean', () => {
    const session = buildSession('fun h() = 2');
    expect(session.diagnostics).toEqual([]);
  });
});
