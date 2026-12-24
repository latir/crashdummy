import { describe, expect, test } from 'vitest';
import { decodeEscapes, foundInText } from '../src/checks/presence.js';
import { GROWTH_TIMEOUT, expectLinear } from './helpers/growth.js';

/**
 * The presence search as it was before CD-44: one alternation regex per text, kept here as the
 * reference the trigram search must agree with on every input.
 */
function regexFound(texts: Iterable<string>, names: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  if (names.size === 0) return found;
  const pattern = [...names]
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
    .map((s) => s.replace(/[$]/g, '\\$&'))
    .join('|');
  const word = new RegExp(`(?<![\\w$])(?:${pattern})(?![\\w$])`, 'g');
  for (const raw of texts) {
    const text = decodeEscapes(raw);
    for (const m of text.matchAll(word)) {
      const lineStart = text.lastIndexOf('\n', m.index) + 1;
      let lineEnd = text.indexOf('\n', m.index);
      if (lineEnd === -1) lineEnd = text.length;
      const line = text.slice(lineStart, Math.min(lineEnd, lineStart + 200));
      if (!/^\s*(?:\/\/|\/\*|\*|<!--)/.test(line)) found.add(m[0]);
    }
  }
  return found;
}

const sorted = (s: Set<string>) => [...s].sort();

/** Both searches agree on `texts` and `names`, and give `expected` when it is passed. */
function agree(texts: string[], names: string[], expected?: string[]): void {
  const set = new Set(names);
  const actual = sorted(foundInText(texts, set));
  expect(actual).toEqual(sorted(regexFound(texts, set)));
  if (expected) expect(actual).toEqual([...expected].sort());
}

describe('foundInText (the presence search)', () => {
  test('whole words only: not inside a longer word, on either side', () => {
    agree(['const xcn = cnx + getFooBar + _cn + cn$ + cn1;'], ['cn', 'getFoo', 'loadConfig'], []);
    agree(
      ['call(cn); getFoo(); loadConfig()'],
      ['cn', 'getFoo', 'loadConfig'],
      ['cn', 'getFoo', 'loadConfig'],
    );
    agree(['abcloadConfig loadConfigx 1loadConfig loadConfig2'], ['loadConfig'], []);
  });

  test('$ and _ are word characters, in names and around them', () => {
    agree(
      ['$store.x; a$b(); _private; __proto'],
      ['$store', 'a$b', '_private', 'proto'],
      ['$store', 'a$b', '_private'],
    );
    agree(['x$store $storex _$store'], ['$store'], []);
    agree(['const $$ = 1; $_$ = $$'], ['$$', '$_$'], ['$$', '$_$']);
  });

  test('non-ASCII letters are not word characters, as for the regex', () => {
    agree(['cnü loadConfigé éloadConfig'], ['cn', 'loadConfig'], ['cn', 'loadConfig']);
    agree(['日本loadConfig日本 // x'], ['loadConfig'], ['loadConfig']);
    agree(['😀parseConfig😀'], ['parseConfig'], ['parseConfig']);
  });

  test('comment lines do not count; code after a comment line does', () => {
    agree(
      ['// loadConfig\n/* cn */\n * readFile\n<!-- getFoo -->'],
      ['loadConfig', 'cn', 'readFile', 'getFoo'],
      [],
    );
    agree(['  // loadConfig\nx = loadConfig'], ['loadConfig'], ['loadConfig']);
    agree(['f(); // loadConfig'], ['loadConfig'], ['loadConfig']);
    agree(['\r\n// loadConfig\r\nloadConfig\r\n'], ['loadConfig'], ['loadConfig']);
  });

  test('at the very start and end of a text, and in short texts', () => {
    agree(['loadConfig'], ['loadConfig'], ['loadConfig']);
    agree(['x', 'cn', 'ab', ''], ['cn', 'ab', 'abc'], ['ab', 'cn']);
    agree(['a loadConfig'], ['loadConfig'], ['loadConfig']);
  });

  test('Unicode escapes spell names', () => {
    agree(['load\\u0043onfig()', '\\u{63}n'], ['loadConfig', 'cn'], ['cn', 'loadConfig']);
  });

  test('names that share trigrams, prefixes and suffixes', () => {
    const names = ['loadConfig', 'loadConfigs', 'reloadConfig', 'Config', 'loadConf', 'onfig'];
    agree(['loadConfigs reloadConfig'], names, ['loadConfigs', 'reloadConfig']);
    agree(['Config onfig loadConf'], names, ['Config', 'loadConf', 'onfig']);
    agree(
      ['aaaaaaaaaaaa aaaaaaa aaaaaa'],
      ['aaaaaa', 'aaaaaaa', 'aaaaaaaa'],
      ['aaaaaa', 'aaaaaaa'],
    );
  });

  test('a name found only in the last text, after others were found', () => {
    const texts = [
      'cn',
      'getFooBar()',
      ...Array.from({ length: 50 }, (_, i) => `x${i}`),
      'z = infrastructureStatusResponseSchema',
    ];
    agree(
      texts,
      ['cn', 'getFooBar', 'infrastructureStatusResponseSchema'],
      ['cn', 'getFooBar', 'infrastructureStatusResponseSchema'],
    );
  });

  test('random texts and names: the same answers as the regex', () => {
    // A small deterministic generator: texts from a narrow alphabet so names occur often, in and
    // out of words, on comment and code lines.
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const alphabet = 'abcAB_$1 \n/*.()é';
    const word = (min: number, max: number) => {
      const chars = 'abcAB_$';
      let s = '';
      for (let i = min + rand(max - min + 1); i > 0; i--) s += chars[rand(chars.length)];
      return s;
    };
    for (let round = 0; round < 300; round++) {
      const names = Array.from({ length: 1 + rand(8) }, () => word(1, 9));
      const texts = Array.from({ length: 1 + rand(4) }, () => {
        let t = '';
        for (let i = rand(200); i > 0; i--) {
          t += rand(4) === 0 ? names[rand(names.length)] : alphabet[rand(alphabet.length)];
        }
        return t;
      });
      agree(texts, names);
    }
  });

  test('the table is rebuilt only when the names halve', () => {
    // Copilot round 1 on PR #36: rebuilding after every text that found a name, each time over
    // all the names left, was quadratic in the names. Here each text finds one name.
    const n = 1000;
    const names = new Set(Array.from({ length: n }, (_, i) => `nameXy${i}`));
    const texts = [...names].map((x) => `const ${x} = 1;\n`);
    const work = { builds: 0 };
    expect(foundInText(texts, names, work).size).toBe(n);
    // One initial build and one per halving.
    expect(work.builds).toBeLessThanOrEqual(1 + Math.ceil(Math.log2(n)));
  });

  test('a crowded trigram bucket: the token lookup finds the same names as the regex', () => {
    const names = Array.from({ length: 20 }, (_, i) => `loadConfig${i}`);
    agree(
      [
        'x = loadConfig3 + loadConfig12x + xloadConfig4;\n// loadConfig5\nloadConfigs(); loadConfig7',
        'loadConfig19',
        'é loadConfig0é $loadConfig1 loadConfig2$',
      ],
      names,
      ['loadConfig0', 'loadConfig19', 'loadConfig3', 'loadConfig7'],
    );
  });

  test('work stays linear in the text when many sought names share trigrams', () => {
    // Copilot round 1 on PR #54: numbered names share every trigram of their stem, so each
    // sampled position that hits the stem looked at every name: names × text. The candidates
    // checked per text must not grow with the number of names.
    const checksFor = (count: number) => {
      const names = new Set(
        Array.from({ length: count }, (_, i) => `loadConfig${String(i).padStart(6, '0')}`),
      );
      const work = { builds: 0, checks: 0 };
      foundInText(['loadConfigs();\n'.repeat(2000)], names, work);
      return work.checks;
    };
    const few = checksFor(10);
    const many = checksFor(1000);
    expect(many).toBeLessThanOrEqual(Math.max(few, 1) * 2);
  });

  test('many short names: work stays linear in the text', () => {
    // Every string over {a, b} of 2 to 5 letters, searched in one long word over {a, b}: each
    // name is a substring everywhere and a whole word nowhere.
    const all: string[] = [];
    for (let len = 2; len <= 5; len++) {
      for (let k = 0; k < 2 ** len; k++)
        all.push(k.toString(2).padStart(len, '0').replace(/0/g, 'a').replace(/1/g, 'b'));
    }
    let word = '';
    for (let i = 0; i < 4000; i++) word += 'ab'[(i * 7 + (i >> 3)) % 2];
    const checksFor = (count: number) => {
      const work = { builds: 0, checks: 0 };
      expect(foundInText([`${word}\n`], new Set(all.slice(0, count)), work).size).toBe(0);
      return work.checks;
    };
    expect(checksFor(all.length)).toBeLessThanOrEqual(Math.max(checksFor(6), 1) * 2);
  });

  test('table insertions stay linear when names are found in increasing length', () => {
    // Copilot round 2 on PR #54: each text finds the shortest name left, so the shortest length
    // grows after every text; rebuilding the table each time was cubic in the names.
    const n = 300;
    const names = Array.from({ length: n }, (_, i) => `n${'x'.repeat(i + 5)}`);
    const trigrams = names.reduce((sum, x) => sum + x.length - 2, 0);
    const work = { builds: 0, inserts: 0 };
    expect(
      foundInText(
        names.map((x) => `${x};`),
        new Set(names),
        work,
      ).size,
    ).toBe(n);
    // The first build, then rebuilds only on halving: at most twice the first build in total.
    expect(work.inserts).toBeLessThanOrEqual(3 * trigrams);
  });

  test('a name that is not an identifier is refused', () => {
    expect(() => foundInText(['a.b'], new Set(['a.b']))).toThrow(/not an identifier/);
  });

  test('linear in the text', { timeout: GROWTH_TIMEOUT }, () => {
    expectLinear((n) => {
      const text = 'const loadConfigs = reloadConfig(x) // loadConfig\n'.repeat(n);
      const names = new Set(['loadConfig', 'cn', 'missingName']);
      return () => foundInText([text], names);
    }, 200);
  });

  test('linear in the names', { timeout: GROWTH_TIMEOUT }, () => {
    expectLinear((n) => {
      const names = new Set(Array.from({ length: n }, (_, i) => `name${i}Thing`));
      const texts = Array.from({ length: n }, (_, i) => `x(name${i}Thing)`);
      return () => foundInText(texts, names);
    }, 100);
  });
});
