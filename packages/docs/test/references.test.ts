import { describe, expect, test } from 'vitest';
import { findImports, findMarkdownLinks, proseLines } from '../src/references.js';

describe('code is blanked out', () => {
  test('fences and code spans, line numbers kept', () => {
    const text = 'a `@x` b\n```\n@y\n```\n~~~~md\n@z\n~~~~\nafter';
    const lines = proseLines(text);
    expect(lines).toHaveLength(8);
    expect(lines[0]).toBe('a      b');
    expect(lines.slice(1, 7).every((l) => l === '')).toBe(true);
    expect(lines[7]).toBe('after');
  });

  test('double-backtick spans and unclosed backticks', () => {
    expect(proseLines('x ``a ` @b`` @c')[0]).toBe(`x ${' '.repeat(10)} @c`);
    expect(proseLines('a ` @b')[0]).toBe('a ` @b');
  });

  test('code spans across line breaks are blanked, line numbers kept', () => {
    const text = 'a `x\n@hidden.md [l](h.md)\ny` @shown.md\n``b\nc ` @in.md``\nz';
    const lines = proseLines(text);
    expect(lines).toEqual([
      'a   ',
      ' '.repeat(20),
      '   @shown.md',
      ' '.repeat(3),
      ' '.repeat(12),
      'z',
    ]);
    expect(findImports(text)).toEqual([['shown.md']]);
    expect(findMarkdownLinks(text)).toEqual([]);
  });

  test('a span does not cross a blank line or a fence; unmatched runs stay literal', () => {
    expect(proseLines('a `x\n\ny` @b')).toEqual(['a `x', '', 'y` @b']);
    expect(proseLines('a `x\n```\n@f\n```\ny` @b')).toEqual(['a `x', '', '', '', 'y` @b']);
    expect(proseLines('a ``x` @b\n` @c')).toEqual(['a ``x    ', '  @c']);
  });

  test('a fence closes only on the same character and at least its length', () => {
    expect(proseLines('````\n```\n@in\n````\n@out')).toEqual(['', '', '', '', '@out']);
  });
});

describe('@path imports', () => {
  test('at line start or after whitespace, not in e-mails or code', () => {
    const text = [
      'See @README.md and @docs/style.md.',
      '@AGENTS.md',
      'mail me@example.com',
      'Run `@not/this.md`',
      '```',
      '@nor/this.md',
      '```',
    ].join('\n');
    expect(findImports(text)).toEqual([
      ['README.md'],
      ['docs/style.md.', 'docs/style.md'],
      ['AGENTS.md'],
    ]);
  });
});

describe('markdown links', () => {
  test('relative .md targets, anchors dropped', () => {
    const text = [
      'See [arch](docs/architecture.md) and [x](./a/b.md#part).',
      '[up](../outside.md) [site](https://x.dev/a.md) [abs](/root.md) [img](a.png)',
      '[angle](<f.md>) [titled](c.md "Title") [enc](d%20e.md)',
      '`[code](skip.md)`',
    ].join('\n');
    expect(findMarkdownLinks(text)).toEqual([
      'docs/architecture.md',
      './a/b.md',
      '../outside.md',
      'f.md',
      'c.md',
      'd e.md',
    ]);
  });
});
