import { describe, expect, test } from 'vitest';
import { frontmatterBlock, readFrontmatter } from '../src/frontmatter.js';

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

  test('CRLF line endings and a byte order mark', () => {
    expect(readFrontmatter('﻿---\r\nalwaysApply: true\r\nglobs: "*.ts"\r\n---\r\nbody')).toEqual({
      alwaysApply: true,
      globs: '*.ts',
    });
  });
});
