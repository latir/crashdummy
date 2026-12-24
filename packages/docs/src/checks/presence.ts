/**
 * The presence search of `stale/missing-symbol` (spec §6): which names occur as a whole word on
 * a non-comment line of some source text. Split out in CD-44, which replaced one big alternation
 * regex with a sampled trigram filter that gives the same answers several times faster.
 */

/** A line that is only comment: `// x`, `/* x`, ` * x` (JSDoc), `<!-- x`. */
export const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|<!--)/;
/** A Unicode escape, which may spell an identifier (`load\u0043onfig`). */
const ESCAPE = /\\u\{([0-9A-Fa-f]+)\}|\\u([0-9A-Fa-f]{4})/g;
/** What a name must be: ASCII word characters, as `symbolCandidates` gives them. */
const NAME = /^[\w$]+$/;
/** Names this long or longer are found by sampled trigrams; shorter ones by `indexOf`. */
const SAMPLED = 6;
/** Up to this many short names, each is found with `indexOf`; past it, by one token pass. */
const MAX_INDEXOF = 4;
/** Names per trigram verified one by one; past it, the word token around the hit is looked up. */
const MAX_BUCKET = 4;

/** `text` with identifier escapes decoded, so `load\u0043onfig` is seen as `loadConfig`. */
export function decodeEscapes(text: string): string {
  if (!text.includes('\\u')) return text;
  return text.replace(ESCAPE, (raw, braced: string | undefined, four: string | undefined) => {
    const code = parseInt(braced ?? four!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
  });
}

/** `[\w$]` for a UTF-16 code unit, as the regex `\w` reads it without the `u` flag. */
function isWord(c: number): boolean {
  return (
    (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36
  );
}

/** The key of the three ASCII characters ending at `e`, or -1 when one is not ASCII. */
function trigramAt(text: string, e: number): number {
  const a = text.charCodeAt(e - 2);
  const b = text.charCodeAt(e - 1);
  const c = text.charCodeAt(e);
  return (a | b | c) > 127 ? -1 : (a << 14) | (b << 7) | c;
}

/**
 * The names among `names` that occur as a whole word (not next to `[\w$]`) on a non-comment
 * line (`COMMENT_LINE`) of some text in `texts`, Unicode escapes decoded. Stops once every name
 * is found. Names must be ASCII word characters (`[\w$]+`).
 *
 * Same answers as one regex `(?<![\w$])(?:a|b|…)(?![\w$])` over each text (CD-34), which it
 * replaced (CD-44): such a regex scans every position at a few nanoseconds a character, and on a
 * large monorepo the last names are found only near the end of the sources. Because a name is all
 * word characters, a whole-word occurrence is a whole word token, so occurrences of two names
 * never overlap and each name can be looked for on its own.
 *
 * A name of `SAMPLED` or more characters is found by trigrams. With `m` the shortest such name
 * still sought, an occurrence of length `len >= m` holds the trigrams ending at `len - 2 >= m - 2`
 * consecutive positions, so one of the positions `2, 2 + (m - 2), 2 + 2(m - 2), …` falls inside
 * it. Only the trigrams ending there are looked up in the names' trigram table; a hit is verified
 * against each name holding the trigram, or, past `MAX_BUCKET` of them, by looking the word token
 * around it up in `names`, once per token.
 * Shorter names are found with `indexOf`, or, past `MAX_INDEXOF` of them, by one pass over the
 * word tokens. Every candidate passes the same word boundary and comment-line tests as the regex
 * did. Linear in the texts whatever the names (`work.checks` counts the candidates, for tests),
 * and the trigram table is rebuilt only when the names sought halve (`work.builds` counts the
 * builds, `work.inserts` the table insertions); when the shortest name sought grows, only the
 * sampling stride does.
 */
export function foundInText(
  texts: Iterable<string>,
  names: ReadonlySet<string>,
  work?: { builds: number; checks?: number; inserts?: number },
): Set<string> {
  const found = new Set<string>();
  if (names.size === 0) return found;
  let maxLength = 0;
  for (const name of names) {
    if (!NAME.test(name)) throw new Error(`not an identifier: ${JSON.stringify(name)}`);
    maxLength = Math.max(maxLength, name.length);
  }
  const check = work?.checks !== undefined ? () => work.checks!++ : () => {};
  const grams = new Uint8Array(1 << 21); // trigram key → 1 when some sampled name holds it
  let table = new Map<number, (string | number)[]>(); // trigram key → name, offset, name, offset …
  let short: string[] = [];
  let step = 0; // 0: no sampled name left
  let minLength = 0;
  let sought = 0; // the names the tables were built from
  const build = () => {
    if (work) work.builds++;
    grams.fill(0);
    table = new Map();
    short = [];
    minLength = Infinity;
    sought = 0;
    for (const name of names) {
      if (found.has(name)) continue;
      sought++;
      if (name.length < SAMPLED) {
        short.push(name);
        continue;
      }
      minLength = Math.min(minLength, name.length);
      for (let e = 2; e < name.length; e++) {
        const key = trigramAt(name, e);
        if (work?.inserts !== undefined) work.inserts++;
        grams[key] = 1;
        const list = table.get(key);
        if (list) list.push(name, e - 2);
        else table.set(key, [name, e - 2]);
      }
    }
    step = minLength === Infinity ? 0 : minLength - 2;
  };
  build();
  // The sampled names, shortest first, and the first that may be unfound: the shortest name
  // still sought is found in amortized constant time.
  const byLength = [...names]
    .filter((x) => x.length >= SAMPLED)
    .sort((a, b) => a.length - b.length);
  let next = 0;

  for (const raw of texts) {
    const text = decodeEscapes(raw);
    const n = text.length;
    // The line of the last candidate and whether it is a comment line, as the regex pass had it.
    let lineStart = 0;
    let lineEnd = -1;
    let comment = false;
    const counts = (at: number, length: number): boolean => {
      if (at > 0 && isWord(text.charCodeAt(at - 1))) return false;
      if (at + length < n && isWord(text.charCodeAt(at + length))) return false;
      if (at < lineStart || at > lineEnd) {
        lineStart = text.lastIndexOf('\n', at) + 1;
        lineEnd = text.indexOf('\n', at);
        if (lineEnd === -1) lineEnd = n;
        comment = COMMENT_LINE.test(text.slice(lineStart, Math.min(lineEnd, lineStart + 200)));
      }
      return !comment;
    };
    /** The word token `[start, end)` of `text`, if it is a sought name: found when it counts. */
    const token = (start: number, end: number) => {
      check();
      const length = end - start;
      if (length > maxLength) return;
      const word = text.slice(start, end);
      if (names.has(word) && !found.has(word) && counts(start, length)) found.add(word);
    };
    const before = found.size;
    if (short.length <= MAX_INDEXOF) {
      for (const name of short) {
        if (found.has(name)) continue;
        for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
          check();
          if (counts(at, name.length)) {
            found.add(name);
            break;
          }
        }
      }
    } else {
      // Many short names: one pass over the word tokens, each looked up once (Copilot round 1
      // on PR #54: one `indexOf` pass per name is names × text).
      for (let i = 0; i < n;) {
        if (!isWord(text.charCodeAt(i))) {
          i++;
          continue;
        }
        const start = i;
        while (i < n && isWord(text.charCodeAt(i))) i++;
        if (i - start < SAMPLED) token(start, i);
      }
    }
    if (found.size === names.size) return found;
    if (step > 0) {
      // A sampled trigram that some name holds is all word characters, so any occurrence of a
      // sought name through it is the whole word token around it. A small bucket is verified
      // name by name; a large one (Copilot round 1 on PR #54: numbered names share every
      // trigram of their stem, names × text) by looking the token up once, and the samples
      // inside that token are skipped. Each character is scanned at most once by token lookups.
      let tokenEnd = 0;
      for (let e = 2; e < n; e += step) {
        if (e < tokenEnd) continue;
        const key = trigramAt(text, e);
        if (key === -1 || grams[key] === 0) continue;
        const list = table.get(key)!;
        if (list.length <= 2 * MAX_BUCKET) {
          for (let i = 0; i < list.length; i += 2) {
            check();
            const name = list[i] as string;
            if (found.has(name)) continue;
            const at = e - 2 - (list[i + 1] as number);
            if (at >= 0 && text.startsWith(name, at) && counts(at, name.length)) found.add(name);
          }
        } else {
          let start = e - 2;
          while (start > tokenEnd && isWord(text.charCodeAt(start - 1))) start--;
          let end = e + 1;
          while (end < n && isWord(text.charCodeAt(end))) end++;
          tokenEnd = end;
          if (end - start >= SAMPLED) token(start, end);
        }
        if (found.size === names.size) return found;
      }
    }
    if (found.size === before) continue;
    const left = names.size - found.size;
    while (next < byLength.length && found.has(byLength[next]!)) next++;
    const shortest = next < byLength.length ? byLength[next]!.length : Infinity;
    if (left <= sought / 2) build();
    else if (shortest > minLength) {
      // Only the stride grows: the table keeps the found names, which are skipped (Copilot
      // round 2 on PR #54: rebuilding here after every text was cubic in the names).
      minLength = shortest;
      step = shortest === Infinity ? 0 : shortest - 2;
    }
  }
  return found;
}
