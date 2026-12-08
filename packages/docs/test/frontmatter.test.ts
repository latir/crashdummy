import { describe, expect, test } from 'vitest';
import { frontmatterBlock, hasKey, readFrontmatter } from '../src/frontmatter.js';

const fm = (body: string) => readFrontmatter(`---\n${body}\n---\n\n# Body\n`);

describe('frontmatter reader', () => {
  test('no frontmatter, or an unclosed block, reads as empty', () => {
    expect(readFrontmatter('# Title\n\nkey: value\n')).toEqual({});
    expect(readFrontmatter('---\nkey: value\n')).toEqual({});
    expect(readFrontmatter('')).toEqual({});
    expect(frontmatterBlock('text\n---\na: b\n---\n')).toBeNull();
  });

  test('plain scalars and booleans', () => {
    expect(fm('description: Commit message style\nalwaysApply: true\nother: false')).toEqual({
      description: 'Commit message style',
      alwaysApply: true,
      other: false,
    });
    expect(fm('disable-model-invocation: True')).toEqual({ 'disable-model-invocation': true });
  });

  test('quoted strings keep their text and are never booleans', () => {
    expect(fm(`globs: "**/*.ts"\nname: 'it''s'\nflag: "true"\nesc: "a\\"b"`)).toEqual({
      globs: '**/*.ts',
      name: "it's",
      flag: 'true',
      esc: 'a"b',
    });
  });

  test('unquoted globs, colons in values and trailing comments', () => {
    expect(fm('globs: **/*.ts, src/**\ntrigger: always_on # comment\nurl: https://x.y/z')).toEqual({
      globs: '**/*.ts, src/**',
      trigger: 'always_on',
      url: 'https://x.y/z',
    });
  });

  test('inline and block string lists', () => {
    expect(fm('paths: ["src/**/*.ts", lib/*.js]')).toEqual({ paths: ['src/**/*.ts', 'lib/*.js'] });
    expect(fm('paths:\n  - "src/**/*.ts"\n  - lib/*.js\nnext: x')).toEqual({
      paths: ['src/**/*.ts', 'lib/*.js'],
      next: 'x',
    });
    expect(fm('paths:\n- a\n- b')).toEqual({ paths: ['a', 'b'] });
    expect(fm('paths: []')).toEqual({ paths: [] });
  });

  test('comment-only lines between a key and its block list do not end the list', () => {
    expect(fm('globs:\n# TypeScript files\n  - src/**/*.ts\n# more\n- lib/*.ts\nnext: x')).toEqual({
      globs: ['src/**/*.ts', 'lib/*.ts'],
      next: 'x',
    });
    expect(fm('globs:\n# nothing here\nnext: x')).toEqual({ globs: '', next: 'x' });
  });

  test('a # inside a quoted inline list item is not a comment', () => {
    expect(fm('applyTo: ["src # notes/**", "**"] # real comment')).toEqual({
      applyTo: ['src # notes/**', '**'],
    });
    expect(fm(`a: ['it''s # x', "say \\"# y\\"", plain] # c`)).toEqual({
      a: ["it's # x", 'say "# y"', 'plain'],
    });
    expect(fm('b: [x, y] # c, d')).toEqual({ b: ['x', 'y'] });
  });

  test('an empty value is an empty string', () => {
    expect(fm('globs:\nalwaysApply: false')).toEqual({ globs: '', alwaysApply: false });
  });

  test('block scalars and folded plain scalars', () => {
    expect(fm('description: >\n  Cut a release.\n  Use when asked.\nname: r')).toEqual({
      description: 'Cut a release. Use when asked.\n',
      name: 'r',
    });
    expect(fm('description: |-\n  line one\n  line two')).toEqual({
      description: 'line one\nline two',
    });
    expect(fm('description: Cut a release\n  when asked')).toEqual({
      description: 'Cut a release when asked',
    });
  });

  test('nested maps are skipped, other keys still read', () => {
    expect(fm('metadata:\n  owner: x\n  team: y\nname: r')).toEqual({ name: 'r' });
  });

  test('a skipped nested map still counts as a written key; the last repeat wins', () => {
    const parsed = fm('metadata:\n  owner: x\nname: r');
    expect(hasKey(parsed, 'metadata')).toBe(true);
    expect(hasKey(parsed, 'name')).toBe(true);
    expect(hasKey(parsed, 'other')).toBe(false);
    expect(fm('a: 1\na:\n  k: v')).toEqual({});
    expect(hasKey(fm('a: 1\na:\n  k: v'), 'a')).toBe(true);
    const readAgain = fm('a:\n  k: v\na: 2');
    expect(readAgain).toEqual({ a: '2' });
    expect(hasKey(readAgain, 'a')).toBe(true);
  });

  test('comments on plain-scalar continuation lines are dropped, not in block scalars', () => {
    expect(fm('alwaysApply: true\n  # always on, see docs\nnext: x')).toEqual({
      alwaysApply: true,
      next: 'x',
    });
    expect(fm('disable-model-invocation: true\n    # manual only')).toEqual({
      'disable-model-invocation': true,
    });
    expect(fm('description: Cut a release\n  when asked # trailing\n  # whole line')).toEqual({
      description: 'Cut a release when asked',
    });
    expect(fm('description: |\n  keep # this\n  # and this')).toEqual({
      description: 'keep # this\n# and this\n',
    });
  });

  test('escaped quotes do not end a quoted scalar', () => {
    expect(fm(`description: 'It''s # important' # note`)).toEqual({
      description: "It's # important",
    });
    expect(fm(`description: "say \\"hi # there\\"" # note`)).toEqual({
      description: 'say "hi # there"',
    });
    expect(fm(`paths: ['it''s, here', "a\\", b"]`)).toEqual({ paths: ["it's, here", 'a", b'] });
  });

  test('CRLF line endings and a byte order mark', () => {
    expect(readFrontmatter('﻿---\r\nalwaysApply: true\r\nglobs: "*.ts"\r\n---\r\nbody')).toEqual({
      alwaysApply: true,
      globs: '*.ts',
    });
  });
});
