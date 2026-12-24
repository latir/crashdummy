import { describe, expect, test } from 'vitest';
import {
  findImports,
  findMarkdownLinks,
  markdownLinkTargets,
  mdcTarget,
  proseLines,
} from '../src/references.js';
import { GROWTH_TIMEOUT, expectLinear } from './helpers/growth.js';

describe('code is blanked out', () => {
  test('memoized per text and mode, frozen (CD-44)', () => {
    const text = 'a `x` b\n```\n@f\n```';
    const plain = proseLines(text);
    expect(proseLines(text)).toBe(plain);
    expect(proseLines(`${text}`.slice(0))).toBe(plain);
    expect(Object.isFrozen(plain)).toBe(true);
    const marked = proseLines(text, true);
    expect(marked).not.toBe(plain);
    expect(proseLines(text, true)).toBe(marked);
    expect(plain).toEqual(['a     b', '', '', '']);
    expect(marked).toEqual(['a \0 \0 b', '', '', '']);
  });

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

describe('fences inside blockquotes', () => {
  test('mask their content for imports and links, nested prefixes too', () => {
    const text = [
      '> ~~~md',
      '> @hidden.md [h](hidden.md)',
      '> ~~~',
      '> > ```',
      '> > @deep.md',
      '> > ```',
      '> @shown.md [s](shown.md)',
    ].join('\n');
    expect(findImports(text)).toEqual([['shown.md']]);
    expect(findMarkdownLinks(text)).toEqual(['shown.md']);
  });

  test('a blockquoted fence ends with its blockquote', () => {
    expect(findImports('> ```\n> @in.md\n@out.md')).toEqual([['out.md']]);
  });
});

describe('code spans follow CommonMark', () => {
  test('a backslash-escaped backtick is not an opener', () => {
    const text = 'a \\` b `[private](private.md)` [public](public.md)';
    expect(findMarkdownLinks(text)).toEqual(['public.md']);
    expect(proseLines('x \\`` @a.md` @b.md')[0]).toBe(`x \\\`${' '.repeat(8)} @b.md`);
  });

  test('backslashes inside an open span stay literal', () => {
    expect(proseLines('`a\\` @shown.md')[0]).toBe(`${' '.repeat(4)} @shown.md`);
  });

  test('10,000 code spans are masked in linear time', { timeout: GROWTH_TIMEOUT }, () => {
    const links = (n: number) => `${'`a` '.repeat(n)}[l](x.md) ${'``b`` '.repeat(n)}`;
    const imports = (n: number) => `${'``a`` '.repeat(n)}\` @y.md`;
    expect(findMarkdownLinks(links(10_000))).toEqual(['x.md']);
    expect(findImports(imports(10_000))).toEqual([['y.md']]);
    expectLinear((n) => {
      const text = links(n);
      return () => findMarkdownLinks(text);
    }, 1000);
    expectLinear((n) => {
      const text = imports(n);
      return () => findImports(text);
    }, 1000);
  });
});

describe('link destinations', () => {
  test('angle brackets allow spaces; balanced parentheses are kept', () => {
    const text = [
      '[a](<docs/team guide.md>) [b](docs/guide(v2).md) [c](<x y.md> "T")',
      '[d](a(b(c)).md) [e](unbalanced(.md [f](esc\\_aped.md)',
    ].join('\n');
    expect(findMarkdownLinks(text)).toEqual([
      'docs/team guide.md',
      'docs/guide(v2).md',
      'x y.md',
      'a(b(c)).md',
      'esc_aped.md',
    ]);
  });
});

describe('reference-style links', () => {
  test('full, collapsed and shortcut forms resolve against definitions', () => {
    const text = [
      'See [Architecture][arch], [Style][] and [Guide].',
      '[Missing][nope] [not a link] [Site][web]',
      '',
      '[ARCH]: docs/architecture.md',
      '[style]: <docs/style guide.md> "Style"',
      '[guide]: ./guide.md#part',
      '[web]: https://x.dev/a.md',
      '[arch]: second-definition-ignored.md',
    ].join('\n');
    expect(findMarkdownLinks(text)).toEqual([
      'docs/architecture.md',
      'docs/style guide.md',
      './guide.md',
    ]);
  });

  test('escaped brackets and footnotes are not references', () => {
    const text = ['\\[a] [^n] [b]', '', '[a]: a.md', '[^n]: n.md', '[b]: b.md'].join('\n');
    expect(findMarkdownLinks(text)).toEqual(['b.md']);
  });

  test('definitions and references in code are ignored', () => {
    const text = ['`[a][x]`', '```', '[y]: hidden.md', '```', '[y] [x]', '[x]: x.md'].join('\n');
    expect(findMarkdownLinks(text)).toEqual(['x.md']);
  });
});

describe('a link needs its opening bracket', () => {
  test('a `](` without an unescaped `[` is not a link', () => {
    const text = 'not-a-link](ghost.md) \\[private](private.md) \\\\\\[odd](odd.md) [ok](ok.md)';
    expect(findMarkdownLinks(text)).toEqual(['ok.md']);
  });

  test('nested brackets in link text, escapes in it, and images', () => {
    const text = [
      '[a [b] c](nested.md) [x \\] y](escaped.md) ![shot](image.md) ![a](i.png)',
      '![outer [inner](inner.md)](outer.md) [out [in](in.md)](not-a-link.md)',
    ].join('\n');
    expect(findMarkdownLinks(text)).toEqual([
      'nested.md',
      'escaped.md',
      'image.md',
      'inner.md',
      'outer.md',
      'in.md',
    ]);
  });

  test(
    '10,000 `](` and unclosed destinations are scanned in linear time',
    { timeout: GROWTH_TIMEOUT },
    () => {
      const lines = (n: number) => [
        `${'](x.md) '.repeat(n)}[l](a.md)`,
        '[a](<'.repeat(n),
        '[a](x('.repeat(n),
        '[a](x "'.repeat(n),
        `${'[a]('.repeat(n)}[l](b.md)`,
        `${'[[[['.repeat(n)}[l](c.md)`,
      ];
      expect(findMarkdownLinks(lines(10_000).join('\n'))).toEqual(['a.md', 'b.md', 'c.md']);
      for (let k = 0; k < 6; k++) {
        expectLinear((n) => {
          const line = lines(n)[k]!;
          return () => findMarkdownLinks(line);
        }, 1000);
      }
    },
  );
});

describe('escapes count backslashes', () => {
  test('an even run of backslashes leaves the bracket unescaped', () => {
    const text = ['\\\\[Guide] and \\\\[x](x.md)', '', '[Guide]: guide.md'].join('\n');
    expect(findMarkdownLinks(text)).toEqual(['guide.md', 'x.md']);
  });

  test('an odd run escapes it', () => {
    const text = ['\\\\\\[Guide] \\[Guide]', '', '[Guide]: guide.md'].join('\n');
    expect(findMarkdownLinks(text)).toEqual([]);
  });
});

describe('Cursor mdc: links (CD-37)', () => {
  test('an mdc: destination is a root-relative repo path, without anchor or query, decoded', () => {
    expect(mdcTarget('mdc:ai/references/repo.md')).toBe('ai/references/repo.md');
    expect(mdcTarget('MDC:./docs/a%2Db.md#top')).toBe('docs/a-b.md');
    expect(mdcTarget('mdc:docs/a.md?raw')).toBe('docs/a.md');
    expect(mdcTarget('mdc:src/')).toBe('src');
    expect(mdcTarget('mdc:a/../b.md')).toBe('b.md');
  });

  test.each([
    'docs/a.md',
    'https://x.dev/a.md',
    'mdc:',
    'mdc:#x',
    'mdc:/abs.md',
    'mdc:../out.md',
    'mdc:a/../..',
  ])('%j is not an mdc: repo path', (dest) => expect(mdcTarget(dest)).toBeNull());

  test('one read gives relative links and the .md targets of mdc: links apart', () => {
    const text =
      '[a](a.md) [r](mdc:docs/r.md) [c](mdc:src/x.ts)\n[d]: mdc:docs/d.md\n[d]\n`[n](mdc:n.md)`';
    expect(markdownLinkTargets(text)).toEqual({
      relative: ['a.md'],
      mdc: ['docs/r.md', 'docs/d.md'],
    });
    expect(findMarkdownLinks(text)).toEqual(['a.md']);
  });
});
