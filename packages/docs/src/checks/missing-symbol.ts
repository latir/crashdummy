/**
 * `stale/missing-symbol` (spec §6, CD-31): an inline-code identifier that clearly names a code
 * symbol, is nowhere in the JS/TS code, and is tied to the repo's own code: a near miss of a
 * name the repo exports (`loadConfig` when `parseConfig` is exported: a renamed or removed API),
 * or named on the same line as a JS/TS file that does not declare it.
 *
 * Everything else is silent: a name that is merely absent is far more often a library API, a
 * name from another language or code the tool cannot see than a stale reference.
 *
 * "Nowhere in the code" is textual and errs towards silence: the name as a whole word on any
 * line of a source file that is not a comment line (strings count). Parsing is only needed to
 * confirm a near-miss export or a tied file, so a name in the comments of every file costs one
 * regex pass, not a parse per file.
 */
import { isNode, parseFile } from '@crashdummy/shared';
import { posix } from 'node:path';
import { exportsOf } from '../exports.js';
import type { AgentFile, Finding } from '../report.js';
import { estimateTokens } from '../tokens.js';
import type { Check, CheckContext } from './context.js';
import { symbolCandidates, type SymbolCandidate } from './symbols.js';

export const MISSING_SYMBOL = 'stale/missing-symbol';

/** JS/TS source files, `.d.ts` included: indexed for exports and identifiers. */
const SOURCE = /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;
/** Component files whose script the parser cannot read: searched as text only. */
const COMPONENT = /\.(?:vue|svelte|astro)$/;
/** Agent files whose text is markdown (the same set discovery reads references from). */
const MARKDOWN = /\.(?:md|mdc|markdown)$|(?:^|\/)\.(?:cursorrules|windsurfrules)$/i;
/** AST nodes that carry an identifier name. */
const NAME_NODES = new Set(['Identifier', 'JSXIdentifier', 'PrivateIdentifier']);
/** A line that is only comment: `// x`, `/* x`, ` * x` (JSDoc), `<!-- x`. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|<!--)/;
/** A Unicode escape, which may spell an identifier (`load\u0043onfig`). */
const ESCAPE = /\\u\{([0-9A-Fa-f]+)\}|\\u([0-9A-Fa-f]{4})/g;
/**
 * Names after `export` at the start of a line, in a declaration (`export async function x`,
 * `export const x`) or a list (`export { a, b as c }`). A textual shortlist only: each near miss
 * is confirmed by parsing its file. Comment lines never match.
 */
const EXPORT_TEXT =
  /^[ \t]*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|class|const\s+enum|const|let|var|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)|^[ \t]*export\s+(?:type\s+)?\{([^}]*)\}/gm;
/**
 * Files parsed at most per missing name to confirm a near miss. A shortlisted export that is not
 * real (in a string, say) costs a parse; past this many, the name stays silent.
 */
const MAX_CONFIRM_PARSES = 8;

/** Dependencies the check needs beyond its context. */
export interface MissingSymbolOptions {
  /** Every file discovery walked under the root (`walk(root, options)`), root-relative. */
  paths: readonly string[];
}

/** `text` with identifier escapes decoded, so `load\u0043onfig` is seen as `loadConfig`. */
function decodeEscapes(text: string): string {
  if (!text.includes('\\u')) return text;
  return text.replace(ESCAPE, (raw, braced: string | undefined, four: string | undefined) => {
    const code = parseInt(braced ?? four!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
  });
}

const escapeRegExp = (s: string) => s.replace(/[$]/g, '\\$&');

/**
 * The names among `names` that occur as a whole word on a non-comment line of some file in
 * `texts`. One regex pass per file; stops once every name is found. Linear: line starts are
 * tracked forward, never searched backwards.
 */
function foundInText(texts: Iterable<string>, names: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  if (names.size === 0) return found;
  const pattern = [...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  const word = new RegExp(`(?<![\\w$])(?:${pattern})(?![\\w$])`, 'g');
  for (const raw of texts) {
    const text = decodeEscapes(raw);
    let lineStart = 0;
    let lineEnd = -1;
    let comment = false;
    for (const m of text.matchAll(word)) {
      if (found.has(m[0])) continue;
      if (m.index > lineEnd) {
        lineStart = text.lastIndexOf('\n', m.index) + 1;
        lineEnd = text.indexOf('\n', m.index);
        if (lineEnd === -1) lineEnd = text.length;
        comment = COMMENT_LINE.test(text.slice(lineStart, Math.min(lineEnd, lineStart + 200)));
      }
      if (!comment && found.add(m[0]).size === names.size) return found;
    }
  }
  return found;
}

/** The names `program` exports or holds as an identifier anywhere. */
function namesIn(program: unknown): Set<string> {
  const hit = new Set<string>();
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      for (const v of value) if (typeof v === 'object' && v !== null) stack.push(v);
      continue;
    }
    if (!isNode(value)) continue;
    if (NAME_NODES.has(value.type) && typeof value['name'] === 'string') hit.add(value['name']);
    for (const key in value) {
      const v = value[key];
      if (typeof v === 'object' && v !== null) stack.push(v);
    }
  }
  if (isNode(program)) for (const name of exportsOf(program)) hit.add(name);
  return hit;
}

/** The words of a camelCase or PascalCase name: `getHTTPResponse` → get, HTTP, Response. */
function words(name: string): string[] {
  return name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[_$]+/g) ?? [];
}

/**
 * Whether `a[ai..ae)` and `b[bi..be)` are at most `k` edits apart (insert, delete, substitute,
 * swap neighbours). Common ends are stripped first, so the first remaining characters differ and
 * one edit must start there: at most 4^k branches, each linear.
 */
function withinEdits(
  a: string,
  ai: number,
  ae: number,
  b: string,
  bi: number,
  be: number,
  k: number,
): boolean {
  while (ai < ae && bi < be && a.charCodeAt(ai) === b.charCodeAt(bi)) {
    ai++;
    bi++;
  }
  while (ae > ai && be > bi && a.charCodeAt(ae - 1) === b.charCodeAt(be - 1)) {
    ae--;
    be--;
  }
  const la = ae - ai;
  const lb = be - bi;
  if (la === 0 || lb === 0) return Math.max(la, lb) <= k;
  if (k === 0 || Math.abs(la - lb) > k) return false;
  return (
    withinEdits(a, ai + 1, ae, b, bi + 1, be, k - 1) ||
    withinEdits(a, ai + 1, ae, b, bi, be, k - 1) ||
    withinEdits(a, ai, ae, b, bi + 1, be, k - 1) ||
    (la >= 2 &&
      lb >= 2 &&
      a[ai] === b[bi + 1] &&
      a[ai + 1] === b[bi] &&
      withinEdits(a, ai + 2, ae, b, bi + 2, be, k - 1))
  );
}

/** The edit distance of `a` and `b` when it is 1 to `max`, else undefined. */
function smallEdit(a: string, b: string, max: number): number | undefined {
  if (Math.abs(a.length - b.length) > max) return undefined;
  for (let k = 1; k <= max; k++) if (withinEdits(a, 0, a.length, b, 0, b.length, k)) return k;
  return undefined;
}

/** The characters of `s` as bits (code mod 32): a lower bound for `smallEdit`, never wrong. */
function charMask(s: string): number {
  let m = 0;
  for (let i = 0; i < s.length; i++) m |= 1 << (s.charCodeAt(i) & 31);
  return m;
}

function popcount(x: number): number {
  let n = 0;
  for (; x !== 0; x &= x - 1) n++;
  return n;
}

const isUpper = (s: string) => s[0] !== s[0]!.toLowerCase();

/**
 * A ranker for near misses of the missing name `name`: how close an exported name is (lower is
 * closer), or undefined when it is not a near miss (spec §6):
 *
 * - a typo or inflection: the shorter name has at least 7 characters and the edit distance is 1,
 *   or at least 12 characters and the distance is 2 (`loadConfig` / `loadConfigs`);
 * - a renamed leading word: the same number of words (two or more), the same words after the
 *   first, at least 6 characters of them, a different first word that is not the React hook
 *   prefix `use`, and the same case of the first letter (`loadConfig` / `parseConfig`).
 */
function nearMissTo(name: string): (exported: string, exportedMask?: number) => number | undefined {
  const own = words(name);
  const tail = own.length >= 2 && own[0] !== 'use' ? own.slice(1).join('') : '';
  const mask = charMask(name);
  return (exported, exportedMask = charMask(exported)) => {
    if (exported === name) return undefined;
    const shorter = Math.min(name.length, exported.length);
    if (shorter >= 7 && Math.abs(name.length - exported.length) <= 2) {
      const max = shorter >= 12 ? 2 : 1;
      // Each edit adds or removes at most two characters from the set of characters used.
      if (popcount(mask ^ exportedMask) <= 2 * max) {
        const d = smallEdit(name, exported, max);
        if (d !== undefined) return d;
      }
    }
    if (tail.length < 6 || !exported.endsWith(tail)) return undefined;
    const other = words(exported);
    if (other.length !== own.length || other.slice(1).join('') !== tail) return undefined;
    if (other[0] === own[0] || other[0] === 'use') return undefined;
    return isUpper(name) === isUpper(exported) ? 3 : undefined;
  };
}

/** `nearMissTo(name)(exported)`. */
export function nearMiss(name: string, exported: string): number | undefined {
  return nearMissTo(name)(exported);
}

/** `path` from the agent file `from`, then from the root; root-relative or null if outside. */
function resolvePaths(from: string, path: string): string[] {
  return [posix.join(posix.dirname(from), path), posix.normalize(path)].filter(
    (p, i, all) =>
      p !== '..' && !p.startsWith('../') && !posix.isAbsolute(p) && all.indexOf(p) === i,
  );
}

/** Characters as code points, the unit of the token estimate (spec §5). */
function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/**
 * Dead tokens per line (spec §8): the line's share of the file's tokens, line break included,
 * when the whole file is always loaded; 0 otherwise or for an empty file. Line lengths are
 * counted once, so any number of findings costs one pass over the file.
 */
function lineDeadTokens(file: AgentFile, text: string): (line: number) => number {
  if (file.load !== 'always') return () => 0;
  const total = codePoints(text);
  if (total === 0) return () => 0;
  const tokens = estimateTokens(text);
  const lines = text.split('\n');
  const chars = lines.map((l, i) => codePoints(l) + (i < lines.length - 1 ? 1 : 0));
  return (line) => Math.round((tokens * (chars[line - 1] ?? 0)) / total);
}

interface Occurrence extends SymbolCandidate {
  file: AgentFile;
  dead: (line: number) => number;
}

/** The check, over discovery's walk of the root. */
export function createMissingSymbol(options: MissingSymbolOptions): Check {
  return (ctx) => {
    const occurrences: Occurrence[] = ctx.files
      .filter((f) => MARKDOWN.test(f.path))
      .flatMap((file) => {
        const text = ctx.read(file.path);
        if (text.includes('\0')) return [];
        const candidates = symbolCandidates(text);
        if (candidates.length === 0) return [];
        const dead = lineDeadTokens(file, text);
        return candidates.map((c) => ({ ...c, file, dead }));
      });
    if (occurrences.length === 0) return [];
    const sources = options.paths.filter((p) => SOURCE.test(p));
    // No JS/TS code: nothing can be said (a Go or Python repo would flag every symbol).
    if (sources.length === 0) return [];

    const names = new Set(occurrences.map((o) => o.name));
    const searched = [...sources, ...options.paths.filter((p) => COMPONENT.test(p))];
    const found = foundInText(
      (function* () {
        for (const p of searched) yield ctx.read(p);
      })(),
      names,
    );
    const missing = new Set([...names].filter((n) => !found.has(n)));
    if (missing.size === 0) return [];

    const near = nearMisses(ctx, sources, missing);
    const namesOf = fileNames(ctx);
    const findings: Finding[] = [];
    for (const o of occurrences) {
      if (!missing.has(o.name)) continue;
      const hit = near.get(o.name);
      let message: string | undefined;
      if (hit) {
        message = `\`${o.name}\` is not in the JS/TS code; did you mean \`${hit.name}\` (exported by \`${hit.path}\`)?`;
      } else {
        // Each path as written: the first resolution that is a parseable file decides.
        const path = o.paths
          .map((p) => resolvePaths(o.file.path, p).find((r) => namesOf(r) !== null))
          .find((r) => r !== undefined && !namesOf(r)!.has(o.name));
        if (path !== undefined) {
          message = `\`${o.name}\` is not declared in \`${path}\`, nor anywhere else in the JS/TS code.`;
        }
      }
      if (message === undefined) continue;
      findings.push({
        rule: MISSING_SYMBOL,
        severity: 'warn',
        file: o.file.path,
        line: o.line,
        message,
        ref: o.name,
        deadTokens: o.dead(o.line),
      });
    }
    return findings;
  };
}

/**
 * For each missing name, its closest near miss among the names the repo exports, with the file
 * that exports it. Exports are shortlisted from the text and confirmed by parsing; a file with a
 * syntax error confirms nothing.
 */
function nearMisses(
  ctx: CheckContext,
  sources: readonly string[],
  missing: ReadonlySet<string>,
): Map<string, { name: string; path: string }> {
  // name → [rank, exported name, files that seem to export it]
  const shortlist = new Map<string, Map<string, { rank: number; paths: string[] }>>();
  const rankers = [...missing].map((name) => [name, nearMissTo(name)] as const);
  for (const path of sources) {
    const text = ctx.read(path);
    if (!text.includes('export')) continue;
    for (const m of text.matchAll(EXPORT_TEXT)) {
      const exported = m[1] !== undefined ? [m[1]] : listNames(m[2]!);
      for (const e of exported) {
        const eMask = charMask(e);
        for (const [name, rankOf] of rankers) {
          const rank = rankOf(e, eMask);
          if (rank === undefined) continue;
          let byName = shortlist.get(name);
          if (!byName) shortlist.set(name, (byName = new Map()));
          const entry = byName.get(e);
          if (!entry) byName.set(e, { rank, paths: [path] });
          else if (!entry.paths.includes(path)) entry.paths.push(path);
        }
      }
    }
  }
  const parsed = new Map<string, Set<string> | null>();
  const exportsIn = (path: string): Set<string> | null => {
    let out = parsed.get(path);
    if (out === undefined) {
      const file = parseFile(path, ctx.read(path));
      out =
        file.errors.length > 0 || !isNode(file.program) ? null : new Set(exportsOf(file.program));
      parsed.set(path, out);
    }
    return out;
  };
  const result = new Map<string, { name: string; path: string }>();
  for (const [name, byName] of shortlist) {
    const ranked = [...byName].sort(
      ([a, x], [b, y]) => x.rank - y.rank || (a < b ? -1 : a > b ? 1 : 0),
    );
    let tries = 0;
    outer: for (const [e, { paths }] of ranked) {
      for (const path of paths) {
        if (++tries > MAX_CONFIRM_PARSES) break outer;
        if (exportsIn(path)?.has(e)) {
          result.set(name, { name: e, path });
          break outer;
        }
      }
    }
  }
  return result;
}

/** The exported names of an `export { a, b as c, type D }` list. */
function listNames(list: string): string[] {
  return list
    .split(',')
    .map((s) =>
      s
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
        .pop()!
        .trim(),
    )
    .filter((s) => /^[A-Za-z_$][\w$]*$/.test(s));
}

/**
 * The names a file declares, exports or uses, or null when it cannot be read or does not parse
 * (then it ties nothing). Read even when the walk skips it (a `build/` folder): it was named.
 */
function fileNames(ctx: CheckContext): (path: string) => Set<string> | null {
  const cache = new Map<string, Set<string> | null>();
  return (path) => {
    let names = cache.get(path);
    if (names === undefined) {
      names = null;
      try {
        const file = parseFile(path, ctx.read(path));
        if (file.errors.length === 0) names = namesIn(file.program);
      } catch {
        // missing, a directory, or unreadable
      }
      cache.set(path, names);
    }
    return names;
  };
}
